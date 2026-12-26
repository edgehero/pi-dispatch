/** What an agent may start and change on this machine, and the fresh admission of a start a model asks for (#766). No persona or request rationale is authority. */
import * as nodeFs from "node:fs";
import { delimiter } from "node:path";
import { withinRoots } from "@edgehero/pi-dispatch/secret-profiles";
import { deploymentServiceEnv } from "@edgehero/pi-dispatch/service-env";
import { ALLOWANCE_UNREAD } from "./read-model.mjs";

/** The three limits a person sets on agents (issue #1362, `DES-AGENT-LIMITS`), each a key of this machine's own `.env`. */
export const AGENT_LIMIT_KEYS = Object.freeze(["PI_DISPATCH_RUN_ROOTS", "PI_DISPATCH_RUN_PER_HOUR", "PI_DISPATCH_AGENT_WRITES"]);

const foldersOf = (text) => text.split(delimiter).map((p) => p.trim()).filter(Boolean);
/** What holds of a value nothing says any more: none, but for a number of runs below the 3 that pi's own tool takes where there is none. */
const unset = (key, own) => (key === "PI_DISPATCH_RUN_PER_HOUR" && /^\d+$/.test(own ?? "") && Number(own) < 3 ? own : undefined);
/** The stricter of what the process was given and what the file says, or the one there is. */
function narrower(key, own, file) {
  if (own === undefined || file === undefined) return own ?? file;
  if (key === "PI_DISPATCH_AGENT_WRITES") return own === "1" ? file : own;
  if (key === "PI_DISPATCH_RUN_PER_HOUR") return /^\d+$/.test(own) && /^\d+$/.test(file) ? String(Math.min(Number(own), Number(file))) : /^\d+$/.test(own) ? file : own;
  const [a, b] = [foldersOf(own), foldersOf(file)];
  const both = [...a.filter((p) => withinRoots(p, b)), ...b.filter((p) => withinRoots(p, a))];
  return both.length === 0 ? undefined : [...new Set(both)].join(delimiter);
}

/**
 * A reader of the limits, asked again for every call, so that a person's change counts at once. A value this process was started
 * with wins, as it does for every setting; else the one in the deployment's `.env`, where that file is this account's own and nobody
 * else can write it. A process started FROM that file holds copies of its values, which would outlive a change: a copy is told by
 * being the file's value at the start, and never wins. It cannot be told where the file changed in between, so where both name a limit
 * the narrower one holds. Nor where a file was there at the start and could not be trusted: then what this process was given counts only
 * while the file names that limit too, once it can be read.
 *
 * `dir()` names the deployment, or null where there is none. The pointer names it and can carry none of these keys itself.
 */
export function makeAgentLimits({ env = process.env, dir = () => null, fs = nodeFs, platform = process.platform, uid = process.geteuid?.() } = {}) {
  const fileNow = () => {
    const at = dir();
    if (typeof at !== "string" || at === "") return { read: true, env: {} };
    try { const got = deploymentServiceEnv({ env: {}, dir: at, keys: AGENT_LIMIT_KEYS, fs, platform, uid }); return { read: !got.unreadable && !got.untrusted, env: got.env ?? {} }; } catch { return { read: false, env: {} }; }
  };
  const { read: known, env: first } = fileNow();
  const own = Object.freeze(Object.fromEntries(AGENT_LIMIT_KEYS.filter((key) => typeof env[key] === "string" && env[key] !== first[key]).map((key) => [key, env[key]])));
  return () => {
    const { read, env: file } = fileNow();
    return Object.freeze(Object.fromEntries(AGENT_LIMIT_KEYS.map((key) => [key, !known && read && file[key] === undefined ? unset(key, own[key]) : narrower(key, own[key], file[key])])));
  };
}

export function paidStartEnvironment(env, grantsEnv) {
  const roots = grantsEnv?.PI_DISPATCH_RUN_ROOTS;
  const hourly = grantsEnv?.PI_DISPATCH_RUN_PER_HOUR;
  if (typeof roots !== "string" || !roots.trim() || typeof hourly !== "string" || !/^\d+$/.test(hourly) || !Number.isSafeInteger(Number(hourly))) return { refusal: "Agent starts require explicit PI_DISPATCH_RUN_ROOTS and PI_DISPATCH_RUN_PER_HOUR, set by a person for this machine or given to this process at its start." };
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
