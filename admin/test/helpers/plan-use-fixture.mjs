/** What a machine keeps of each plan it has (issue #1746), on the four logins of `loginsFixture`: the WorkPlanUse card's own afternoon. */
const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const limit = (window, usedPercent, resetAt, more = {}) => ({ window, scope: "account", name: null, usedPercent, resetAt, state: usedPercent >= 100 ? "exhausted" : "available", ...more });
const kept = (more = {}) => ({ reading: null, failedAt: null, full: null, runs7d: null, runsToday: null, workedAt: null, ...more });

/** A `change` of `loginsFixture`: Claude with a limit of one family, ChatGPT with its runs and no number, Google with its month and each model's part. */
export function plansUsed(s, { row, now }) {
  const read = now - 9 * MINUTE + 5 * MINUTE;
  Object.assign(row("claude-team").quota, { state: "available", until: null });
  row("claude-team").use = kept({ reading: { observedAt: read, windows: [limit("five-hour", 38, now + 80 * MINUTE), limit("seven-day", 61, now + 5 * DAY), limit("seven-day", 84, now + 5 * DAY, { scope: "scoped", name: "Fable" })], models: [] }, runs7d: 48, runsToday: 2, workedAt: now - 12 * MINUTE });
  row("claude-own").use = kept({ reading: { observedAt: now - 3 * HOUR, windows: [limit("five-hour", 22, now + 30 * MINUTE), limit("seven-day", 18, now + 2 * DAY)], models: [] }, runs7d: 3, runsToday: 0 });
  row("chatgpt-main").use = kept({ full: { from: now - 5 * DAY, until: now - 5 * DAY + 2 * HOUR, to: now - 5 * DAY + 2 * HOUR }, runs7d: 53, runsToday: 9, workedAt: now - 4 * MINUTE });
  row("ultra-main").use = kept({ reading: { observedAt: read, windows: [limit("monthly", 44, now + 14 * DAY)], models: [{ id: "gemini-4-neon", usedPercent: 70 }, { id: "gemini-3.5-flash-lite", usedPercent: 30 }] }, runs7d: 15, runsToday: 3 });
}
/** ChatGPT refused a run, and nobody knows until when. */
export const chatgptFull = (s, tools) => {
  plansUsed(s, tools);
  const { row, now } = tools;
  Object.assign(row("chatgpt-main").quota, { state: "exhausted", until: null, observedAt: now - 2 * HOUR, blockedUnknownReset: true, retestAt: now + 4 * HOUR });
  row("chatgpt-main").use.full = { from: now - 2 * HOUR, until: null, to: null };
};
/**
 * Each way a number is not there: a limit without one, one under a name nobody here knows and one past its reset on a login that is signed out; a read
 * that failed after the last number; no run on ChatGPT yet; and an answer of Google that says nothing.
 */
export const plansStates = (s, tools) => {
  plansUsed(s, tools);
  const { row, now } = tools;
  const team = row("claude-team").use.reading;
  team.windows = [{ ...limit("five-hour", null, null), state: "unknown" }, limit("seven-day", 61, now + 5 * DAY), limit("other", 30, now + 2 * DAY, { scope: "scoped", name: "Night models" })];
  row("claude-team").use.failedAt = now - 2 * MINUTE;
  Object.assign(row("claude-own"), { state: "disconnected" }); row("claude-own").use.reading.windows[0].resetAt = now - HOUR;
  row("chatgpt-main").use = kept({ runs7d: 0, runsToday: 0 });
  row("ultra-main").use = kept({ reading: { observedAt: now - MINUTE, windows: [], models: [] } });
};
/**
 * Antigravity where its limits are not shown (issue #1841): on mini1 and nobody turned it on, on mini2 with a path that is wrong, or (`silent`) without an answer.
 * `only` is the first alone.
 */
export const agentsOff = ({ only = false, silent = false } = {}) => (s, tools) => {
  plansUsed(s, tools);
  const { now } = tools, said = (more) => ({ antigravity: { overage: "unknown", reading: null, askedAt: null, failedAt: null, ...more } }), failed = { state: "failed", askedAt: now - 4 * MINUTE, failedAt: now - 4 * MINUTE };
  s.agentUse = { mini1: said({ state: "off", path: "/Users/me/.local/bin/agy" }), ...(only ? {} : {
    mini2: said(silent ? { ...failed, why: "no-answer", path: "/usr/local/bin/agy" } : { ...failed, why: "not-there", path: "/opt/agy", found: "/home/me/My Tools/agy" }),
  }) };
};

/**
 * Antigravity on the machines that have it (issue #1778), apart from the logins: read and near a limit on mini1, an answer nobody can read on mini2, whose credits are on, and
 * nobody signed in on one that is off. `states` false is an answer nobody can read, and `unused` what 1.6.6 answered on Google AI Ultra with nothing used.
 */
export const agentsUsed = ({ states = true, unused = false } = {}) => (s, tools) => {
  plansUsed(s, tools);
  const { now } = tools, said = (more) => ({ antigravity: { state: "signed-in", overage: "unknown", reading: null, askedAt: now - 4 * MINUTE, failedAt: null, ...more } });
  const windows = [["five-hour", 82, now + 2 * HOUR], ["seven-day", 35, now + 3 * DAY]].map(([window, usedPercent, resetAt]) => limit(window, usedPercent, resetAt, { scope: "scoped", name: "Gemini models" }));
  const fresh = ["Gemini Models", "Claude and GPT models"].flatMap((name) => ["seven-day", "five-hour"].map((window) => limit(window, 0, null, { scope: "scoped", name })));
  s.agentUse = unused ? { mini1: said({ reading: { observedAt: now - 4 * MINUTE, windows: fresh, models: [] } }) } : !states ? { mini1: said({ failedAt: now - 4 * MINUTE }) } : {
    mini1: said({ overage: "off", reading: { observedAt: now - 4 * MINUTE, windows, models: [] } }), mini2: said({ overage: "on", failedAt: now - 4 * MINUTE }), mini9: said({ state: "signed-out", askedAt: now - 2 * DAY }),
  };
};

/**
 * The sign-in of a machine's jobs (issue #1896): read on mini1, whose own program nobody turned on, and being asked on mini2. `own` is a machine whose program answers for its own sign-in beside it, and
 * `state` one machine alone that stands so.
 */
export const agentJobsUsed = ({ own = false, state = null } = {}) => (s, tools) => {
  agentsUsed()(s, tools);
  const { now } = tools, said = (more) => ({ state: "signed-in", since: now - HOUR, reading: null, askedAt: now - 4 * MINUTE, failedAt: null, ...more });
  const reading = { observedAt: now - 4 * MINUTE, windows: [["five-hour", 12, now + 2 * HOUR], ["seven-day", 4, now + 3 * DAY]].map(([window, usedPercent, resetAt]) => limit(window, usedPercent, resetAt, { scope: "scoped", name: "Gemini Models" })), models: [] };
  const off = { state: "off", overage: "unknown", reading: null, askedAt: null, failedAt: null, path: "/Users/me/.local/bin/agy" };
  s.agentUse = state !== null ? { mini1: { antigravityJobs: said({ reading, ...state }) } } : own ? { mini1: { antigravity: s.agentUse.mini1.antigravity, antigravityJobs: said({ reading }) } } : {
    mini1: { antigravity: off, antigravityJobs: said({ reading }) }, mini2: { antigravityJobs: said({ askedAt: null }) },
  };
};
