import { TRIAL_AGENTS, TRIAL_PROBE_NAMES } from "@edgehero/pi-dispatch/agent-trial-record";

/** The probes that said no on Antigravity 1.6.5 in the job image (30 December 2026). */
const NO = Object.freeze(["cost", "loaded", "steering", "signIn", "hidden"]);
/** A kept trial as `readTrials` gives it. */
export const agentTrial = (over = {}) => ({ v: 1, agent: "antigravity", version: TRIAL_AGENTS.antigravity.version, host: "mini1", at: 1_000, ms: 12_000, image: "a".repeat(12), probes: Object.fromEntries(TRIAL_PROBE_NAMES.map((name) => [name, { ok: !NO.includes(name), saw: name === "skills" ? { given: 31, listed: 31 } : {} }])), ...over });
