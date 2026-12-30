/**
 * The other agents that can run a provider's models (issue #1778), by provider: the table a person's choice, a pool and the pages are judged by. A leaf of its own, since the pools'
 * rule (model-ref.mjs) asks it and the agents' own modules ask that one.
 *
 * Only an agent whose maker is that provider, and only where it brings a limit of its own: Google gives Antigravity 5 hours and a week, and apps such as pi a month beside them.
 * `worker/test/model-agents.test.mjs` holds each to the trials' table.
 */
export const MODEL_AGENT_NAMES = Object.freeze({ "google-ai-ultra": Object.freeze(["antigravity"]) });

/** Every agent that can run a model of `provider`, pi first. */
export const agentsOfProvider = (provider) => ["pi", ...(typeof provider === "string" && Object.hasOwn(MODEL_AGENT_NAMES, provider) ? MODEL_AGENT_NAMES[provider] : [])];
