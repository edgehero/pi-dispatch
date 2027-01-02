/**
 * What of a machine a new one gets with its line (issue #1762), for the console that packs it and for `join.mjs` that writes it there. A LEAF: the
 * console bundles it, and `join.mjs` reaches everything that starts a worker, the model providers' SDKs with it.
 */

/** What of a machine's `.env` holds for a whole fleet, so a new one gets it: what jobs run on, what they may cost and how long they may take. */
export const JOIN_ENV_KEYS = Object.freeze([
	"PI_PROVIDER", "PI_MODEL", "PI_ALLOWED_MODELS", "PI_MAX_TURNS", "PI_JOB_IDLE_MINUTES", "PI_JOB_STALL_MINUTES", "PI_JOB_MAX_MINUTES",
	"PI_DAILY_CAP", "PI_WEEKLY_CAP", "PI_MONTHLY_CAP", "PI_SOFT_HOLD_PCT", "PI_MAX_TOKENS", "PI_DAILY_TOKEN_CAP", "PI_MAX_COST_USD", "PI_DAILY_COST_USD",
	"PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD", "PI_TASK_DRAFT_COST_USD", "PI_GOALS_LOOK_COST_USD", "PI_QUOTA_RESERVE_PERCENT", "PI_OPTIONAL_MODELS", "PI_MERGE_GATE", "PI_EGRESS",
	"PI_CHAIN_DEPTH_MAX", "PI_CHAIN_MAX_PER_JOB", "PI_DISPATCH_AGENT_WRITES", "PI_DISPATCH_RUN_PER_HOUR", "PI_MODEL_RELAY",
]);
/** The same of the settings file: never a slot count, a label or a path to a script, which are one machine's own. */
export const JOIN_SETTINGS_KEYS = Object.freeze(["model", "provider", "maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "maxTokens", "dailyTokenCap", "softHoldPct", "maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]);
/** The files a new machine gets whole, under the names `init` gives them. */
export const JOIN_FILES = Object.freeze({ triggers: "triggers.json", projects: "projects.json", scopedLimits: "scoped-limits.json", pauseWindows: "pause-windows.json" });
