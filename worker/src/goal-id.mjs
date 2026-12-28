/** What a goal's id looks like (issue #1674, `INT-GOALS`), in a file that imports nothing: a roadmap's judge reads it, which the goals themselves are built on. */

/** `g` one made on the pages, `f` one from projects.json, `p` one from a plan. */
export const GOAL_ID_RE = /^(?:g[0-9a-f]{12}|f[0-9a-f]{12}|p[0-9a-f]{16})$/;
export const isGoalId = (v) => typeof v === "string" && GOAL_ID_RE.test(v);
