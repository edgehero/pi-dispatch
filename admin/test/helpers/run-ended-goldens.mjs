/**
 * An ended run's page (issue #1360, the WorkRunCalm card): the card's own run and the page's other states, each loaded by the page's
 * own reads over a fleet that answers what the real reader answers, and drawn by the real page. What a reader may not have is
 * therefore left out by the load, as on a console, and not by the sample.
 */
import { RESOURCE_KEYS } from "@edgehero/pi-dispatch/run-history";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { coreRecordOf } from "../../src/read-model.mjs";
import { HOST_LOADS, loadedField, source } from "./loaded-samples.mjs";

const MIN = 60_000;
const HOUR = 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
const ID = "gh-4c2e";
const ITEM = "github:acme/web#516";
const HEAD = "3f2a1c9".padEnd(40, "0");
const TITLE = "Sort exports by date";

/** What a run used, by the names a record has them under: a name the worker does not write is no sample of one (issue #1800). */
export const resourcesOf = (used) => {
  for (const key of Object.keys(used)) if (!RESOURCE_KEYS.includes(key)) throw new Error(`a run's record has no ${key}`);
  return Object.fromEntries(RESOURCE_KEYS.map((key) => [key, used[key] ?? null]));
};

/** The card's run: every part of a record this page draws, as the worker writes it. */
export const endedRecord = (over = {}) => ({
  jobId: ID, kind: "github", target: "acme/web#516", project: "web", host: "mini1", backend: "local", flow: "frontend-fix", provider: "anthropic", model: "claude-sonnet-5-5", modelRole: "strong",
  outcome: "completed", reason: null, exitCode: 0, attempt: 1, turns: 23, maxTurns: 60, triggerIndex: 0, triggerType: "label", parentJobId: null, chainDepth: 0, chainRefused: 0, replica: null, replicas: null, plan: null,
  queuedAt: iso(NOW - 72 * MIN), startedAt: iso(NOW - 70 * MIN), endedAt: iso(NOW - 52 * MIN),
  tokens: { input: 52_110, output: 9_094, total: 61_204, calls: 31, cost: 0.71, rootTotal: 58_900, childTotal: 2_304, otherTotal: 0, turnsWarned: 0, timeWarned: 0, costWarned: 0, costChargedMicros: 710_000 },
  usage: { v: 1, models: [{ provider: "anthropic", model: "claude-sonnet-5-5", calls: 31, input: 52_110, output: 9_094, cacheRead: 48_300, cacheWrite: 6_210, cost: 0.71 }] },
  dollars: { reservedMicros: 2_000_000, settledMicros: 710_000, basis: "metered" },
  mainCredential: { source: "host-env" },
  // Issue #1311: what its container was handed, how its forge token ended, and what the relay counted beside pi's own meter.
  credentials: { model: [{ provider: "anthropic", held: "relay" }], forge: "app", secrets: ["PORTAL_TOKEN"] }, forgeTokenEnd: "revoked",
  relay: { mode: "count", providers: ["anthropic"], calls: 31, failed: 0, unread: 0, unpriced: 0, costMicros: 710_000, meterCalls: 31, meterMicros: 710_000, unmetered: 0 },
  roleChoice: { main: "anthropic/claude-sonnet-5-5", cls: "api", chosen: { strong: "anthropic/claude-sonnet-5-5" }, omitted: ["cheap"] },
  limits: { basis: "activity", idleMinutes: 15, stallMinutes: 10, maxMinutes: null, lastStepAt: iso(NOW - 53 * MIN), lastActivityAt: iso(NOW - 52 * MIN) },
  size: { memMiB: 4_096, cpuCenti: 200, source: "trigger" }, resources: resourcesOf({ memPeak: 1_310 * 1_048_576, oomKills: 0, cpuUsec: 212_400_000, throttledUsec: 0, throttled: 0, pidsPeak: 41, swapPeak: 0, memSomeUsec: 400_000, memFullUsec: 0 }),
  capacity: { slots: 4, memMiB: 16_384, cpuCenti: 800, cpus: 8 }, session: { resumed: true, bytes: 412_000 },
  bundle: { id: "web-prod", variables: ["EXPORT_API_KEY", "NPM_TOKEN", "SENTRY_DSN"], shadowed: ["NPM_TOKEN"] },
  progress: { turns: 23, steps: 19, failed: 1, toolMs: 212_000, longestStepMs: 42_000, phasesDeclared: 5, lastPhaseIndex: 4, tools: { bash: 11, read: 5, edit: 3 } },
  skillSteps: { skill: "frontend-fix", source: "repository", commit: "9c1e2f4".padEnd(40, "0"), reported: true, reached: [0, 1, 2, 3, 4], last: 4, took: [120_000, 240_000, 300_000, 310_000, 110_000], steps: [{ id: "read", name: "Read the issue and the code" }, { id: "reproduce", name: "Reproduce it in a browser" }, { id: "fix", name: "Change the code" }, { id: "check", name: "Run the browser tests", uses: "playwright-check" }, { id: "open-pr", name: "Open the pull request" }] },
  artifacts: { kept: 3, bytes: 518_144, dropped: { size: 1 } },
  loaded: loadedField({ sources: [source("overlay"), source("repository", { skills: 3 }), source("trigger"), source("other")] }),
  ...over,
});

export const endedWork = (over = {}) => ({
  v: 1, item: ITEM, type: "issue", project: "web", spentMicros: 890_000, spentEarlierMicros: 0,
  runs: [
    { runId: "gh-77d0", flow: "frontend-fix", triggerIndex: 1, outcome: "completed", reason: "completed", cause: "comment", endedAt: NOW - 31 * MIN, settledMicros: 180_000, attempts: ["1"], final: true },
    { runId: ID, flow: "frontend-fix", triggerIndex: 0, outcome: "completed", reason: "completed", cause: "start", endedAt: NOW - 52 * MIN, settledMicros: 710_000, attempts: ["1"], final: true },
  ],
  pr: { number: 523, state: "open", draft: false, head: HEAD, baseHash: "b".repeat(16), ours: true, closedAt: null, movedAt: NOW - 52 * MIN }, prs: [],
  checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 }, review: "approved", mergeable: "clean", measured: true,
  gate: null, itemState: "open", look: null, unreadable: false, since: NOW - 60 * MIN, updatedAt: NOW - 4 * MIN, lookedAt: NOW - 4 * MIN, closedAt: null, ...over,
});

const FILES = Object.freeze({
  state: "kept", counts: { kept: 3, bytes: 518_144, dropped: { size: 1 } }, dropped: { size: 1 }, keepUntil: iso(NOW + 14 * 24 * HOUR),
  files: [
    { name: "exports-newest-first.png", size: 188_416, sha256: "a".repeat(64), type: "image/png", scrubbed: false },
    { name: "test-output.txt", size: 12_288, sha256: "b".repeat(64), type: "text/plain", scrubbed: true },
    { name: "exports.har", size: 317_440, sha256: "c".repeat(64), type: "application/octet-stream", scrubbed: false },
  ],
});
const TOOL_LOG = Object.freeze({ failed: 1, calls: [{ tool: "bash", line: "npm test -- exports", error: "1 failed: sorts by created date", at: NOW - 60 * MIN }], skills: [{ name: "frontend-fix", tier: "repository", count: 1 }, { name: "playwright-check", tier: "repository", count: 1 }], skillsReported: true });
/** Issues #1317, #1328: the card's run, told of its project, with two notes and a view proposed, as its record holds it. */
export const KNOWLEDGE_FACTS = Object.freeze({ knowledge: { given: 4, stale: 1, left: 1 }, notes: { proposed: 2, kept: 1, why: "known" }, viewProposal: { project: "web", outcome: "proposed", reason: null, view: "lag" } });
const FINISHED = Object.freeze({ found: true, state: "completed" });

/** What became of the card's run, as a worker keeps it (#1308): it pushed, its pull request is open and its own checks passed. */
export const endedOutcome = (over = {}) => ({
  v: 1, runId: ID, repo: "github:acme/web", kind: "github", branch: "issue", endedAt: iso(NOW - 52 * MIN), before: "b".repeat(40), head: HEAD, change: "pushed", pullRequest: 523, openedAt: iso(NOW - 52 * MIN),
  checks: { state: "passed", passed: 9, failed: 0, pending: 0, at: iso(NOW - 37 * MIN) }, checksEditable: false, review: "none", delivery: "open", mergedAt: null, mergeSeenAt: null, mergeCommit: null, mergedBy: null,
  firstPass: null, after: null, afterChecks: null, revertedAt: null, requests: 6, looks: [{ step: "look-0", at: iso(NOW - 52 * MIN), read: true }, { step: "checks-0", at: iso(NOW - 37 * MIN), read: true }], ...over,
});
/** The same after its pull request was merged as the run left it. */
export const mergedOutcome = (over = {}) => endedOutcome({
  delivery: "merged", mergedAt: iso(NOW - 40 * MIN), mergeSeenAt: iso(NOW - 37 * MIN), mergeCommit: "c".repeat(40), mergedBy: "grant", firstPass: true, after: "watching", review: "approve", ...over,
});
const NO_CHANGE = () => endedOutcome({ head: "b".repeat(40), change: "none", pullRequest: null, openedAt: null, checks: null, checksEditable: null, review: null, delivery: "none" });
const MERGED_WORK = () => endedWork({ pr: { ...endedWork().pr, state: "merged", closedAt: NOW - 40 * MIN } });

/** The page's reads over one run. `over` stands in for a reader; one set to undefined is a console that has none. */
export const endedDeps = ({ record = endedRecord(), work = { record: endedWork() }, outcome = { record: record?.kind === "github" && typeof record.target === "string" ? endedOutcome({ runId: record.jobId }) : null }, state = FINISHED, children = [], records = {}, fleet = {}, ...over } = {}) => ({
  now: () => NOW, env: {}, selfHost: () => "mini1",
  hostLoads: async () => HOST_LOADS,
  work: { ofRun: async () => work },
  runLog: { state: () => ({ state: "here" }) },
  fleet: {
    parkedCount: async () => 0,
    runById: async (id) => (id === record?.jobId ? { record, source: "local" } : records[id] ? { record: records[id], source: "local" } : { missing: true }),
    runsPage: async () => ({ runs: children, mirror: "ok", next: null }),
    jobStatus: async () => state,
    transcriptMeta: async () => ({ exists: false }),
    progress: async () => null,
    toolLog: async () => TOOL_LOG,
    artifacts: async () => (record?.artifacts ? FILES : null),
    runTrigger: async () => ({ index: 0, name: "Fix frontend issues", type: "label", any: ["pi:frontend"], flow: "frontend-fix" }),
    workTitles: async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, TITLE])), openedBy: {} }),
    outcome: { run: async () => outcome, unchanged: async (ids) => new Set(outcome?.record?.change === "none" ? ids.filter((id) => id === record?.jobId) : []) },
    ...fleet,
  },
  ...over,
});

export const SESSIONS = Object.freeze({ operator: { id: "s-ended-operator", name: "ops", role: "operator" }, viewer: { id: "s-ended-viewer", name: "watcher", role: "viewer" }, agent: { id: "s-ended-agent", name: "helper", role: "agent" } });

/** The data the page's load gives `role`, `chat` for one made for the fleet chat. */
export async function endedData({ role = "operator", id = ID, chat = false, ...world } = {}) {
  const parsed = parsePageQuery("run", new URLSearchParams({ id }));
  if (parsed.refusal) throw new Error(parsed.refusal);
  return { query: parsed.query, data: await loadPageData("run", parsed.query, endedDeps(world), { role, ...(chat ? { chat: true } : {}) }) };
}
export async function drawEnded({ role = "operator", readOnly = false, ...world } = {}) {
  const { query, data } = await endedData({ role, ...world });
  return String((await renderPage("run", { session: SESSIONS[role], query, data, readOnly })).html);
}
/** The same page's panels, as the stream sends them: `{ id: html }`. */
export async function endedPanels({ role = "operator", readOnly = false, ...world } = {}) {
  const { query, data } = await endedData({ role, ...world });
  return Object.fromEntries((await pagePanels("run", { session: SESSIONS[role], query, data, readOnly })).map((p) => [p.id, p.html]));
}

const LONG = Object.freeze({ project: "project-with-a-long-name-of-32-ch", host: "a-host-with-a-name-of-sixty-four-characters-that-has-to-break-ok", repo: `acme/${"repository-with-a-long-name-".repeat(3)}x`, id: `gh-${"1b2c3d4e-5f60-4718-9a0b-c1d2e3f4a5b6"}-r2` });
const longRecord = () => endedRecord({
  jobId: LONG.id, target: `${LONG.repo}#1234`, project: LONG.project, host: LONG.host, flow: "f".repeat(64), model: `model-${"x".repeat(80)}`, provider: "openrouter", replica: 2, replicas: 3, chainRefused: 2, parentJobId: `gh-${"parent-".repeat(12)}1`,
  // Issue #1311: a secret of its own and the variables this machine gives every job, as many and as long as they get.
  relay: undefined, credentials: { model: [{ provider: "openrouter", held: "key" }], forge: "gh", secrets: [`TOKEN_${"C".repeat(50)}`], forwarded: [`BUILD_${"D".repeat(50)}`, "SENTRY_DSN"], more: { forwarded: 3 } }, forgeTokenEnd: "not-revocable",
  bundle: { id: `${"b".repeat(32)}`, variables: [`EXPORT_${"A".repeat(50)}`, `NPM_${"B".repeat(50)}`], shadowed: [`NPM_${"B".repeat(50)}`] },
  artifacts: undefined,
});
const EMPTY = () => endedRecord({
  jobId: "manual:tidy:1764903600000", kind: "local", target: "/srv/notes", project: null, triggerIndex: null, triggerType: null, turns: 4, maxTurns: null, tokens: null, usage: null, dollars: null, mainCredential: null, roleChoice: null, modelRole: null,
  limits: null, size: null, resources: null, capacity: null, session: null, bundle: null, progress: null, skillSteps: null, artifacts: null, loaded: null,
});
// Its cost limit ended it: $1.84 of $2.00 used, so the next call could have gone past it, and it opened no pull request.
const FAILED = (over = {}) => endedRecord({
  outcome: "failed", reason: "cost-cap", exitCode: 3, artifacts: null, forgeTokenEnd: "rejected", dollars: { reservedMicros: 2_000_000, settledMicros: 1_840_000, basis: "metered" },
  tokens: { ...endedRecord().tokens, cost: 1.84, costChargedMicros: 1_840_000, costWarned: 1 }, usage: { v: 1, models: [{ ...endedRecord().usage.models[0], cost: 1.84 }] }, ...over,
});
const FAILED_WORK = (reason = "cost-cap") => {
  const [later, first] = endedWork().runs;
  return endedWork({ pr: null, checks: null, review: "none", spentMicros: 2_020_000, runs: [later, { ...first, outcome: reason === "idle" ? "policy" : "failed", reason, settledMicros: 1_840_000 }] });
};
const FAILED_WORK_NONE = () => endedWork({ pr: null, checks: null, review: "none" });
const HUNG = () => ({
  record: FAILED({ outcome: "policy", reason: "idle", exitCode: 2, limits: { ...endedRecord().limits, hung: { tools: ["bash"], openS: 1200, programs: [["cat", "fifo"]] } } }),
  work: { record: FAILED_WORK("idle") }, outcome: { record: NO_CHANGE() },
});
const REFUSED = (over = {}) => endedRecord({
  outcome: "policy", reason: "over-budget", budgetReserved: true, exitCode: null, startedAt: new Date(Date.parse(endedRecord().endedAt) - 1_000).toISOString(), turns: null, tokens: null, usage: null, dollars: null, mainCredential: null, artifacts: null, loaded: null, progress: null, skillSteps: null, resources: null, session: null, bundle: null, ...over,
});
const REFUSED_WORK = (reason = "over-budget") => {
  const [later, first] = endedWork().runs;
  return endedWork({ pr: null, checks: null, review: "none", spentMicros: later.settledMicros, runs: [later, { ...first, outcome: "policy", reason, settledMicros: null }] });
};
const UNREAD = () => { throw new Error("ECONNREFUSED"); };
const BY_HAND = Object.freeze({ kind: "local", triggerIndex: null, triggerType: null, session: { resumed: false, reason: "disabled", bytes: null }, artifacts: null, bundle: null, credentials: undefined, forgeTokenEnd: undefined });

const OTHER_AGENT = () => ({ record: FAILED({ reason: "agent-tool-refused", agent: "antigravity", refusedTools: ["run_command", "write_file"], provider: "google-ai-ultra", model: "gemini-4-neon", planUsed: [{ window: "five-hour", used: 12, after: 40 }, { window: "seven-day", used: 3, after: 21 }], dollars: { basis: "unreserved", settledMicros: 0 }, mainCredential: null, modelRole: null, roleChoice: null, relay: undefined, credentials: { model: [{ provider: "google-ai-ultra", held: "apart" }], forge: "app", secrets: [] }, tokens: { ...endedRecord().tokens, cost: 0, childTotal: 0, rootTotal: 61_204, costChargedMicros: 0 }, usage: { v: 1, models: [{ ...endedRecord().usage.models[0], provider: "google-ai-ultra", model: "gemini-4-neon", cacheWrite: 0, cost: 0 }] } }), work: { record: FAILED_WORK() }, outcome: { record: NO_CHANGE() }, fleet: { rerunCheck: async () => ({ ok: true }) } });

export const RUN_ENDED_DRAW = Object.freeze({
  "run-ended.operator": () => drawEnded(),
  "run-ended.viewer": () => drawEnded({ role: "viewer" }),
  // Issues #1317, #1328: what it was told of its project, and what it proposed for it.
  "run-ended-knowledge.operator": () => drawEnded({ record: endedRecord(KNOWLEDGE_FACTS) }),
  "run-ended-knowledge.viewer": () => drawEnded({ role: "viewer", record: endedRecord(KNOWLEDGE_FACTS) }),
  "run-ended-readonly.operator": () => drawEnded({ readOnly: true }),
  // A run on no task, whose record holds no more than its times.
  "run-ended-empty.operator": () => drawEnded({ id: "manual:tidy:1764903600000", record: EMPTY(), work: { none: true }, outcome: { record: null }, runLog: { state: () => ({ state: "none" }) }, fleet: { runTrigger: async () => null, toolLog: async () => ({ absent: true }) } }),
  // Issue #1655: runs under no automation, a task on a folder's and one from a terminal: neither names one's settings.
  "run-ended-folder-task.operator": () => drawEnded({ id: "folder-task-ops-15-1", record: endedRecord({ jobId: "folder-task-ops-15-1", ...BY_HAND, target: "local:ops#15", project: "ops" }), work: { none: true }, outcome: { record: null }, fleet: { runTrigger: async () => null } }),
  // Issue #1847: a run that went without two helpers: one from its start, one whose sign-in ended while it ran.
  "run-ended-without-helpers.operator": () => drawEnded({ record: endedRecord({ helpersMissing: [{ model: "openai/gpt-5.5", why: "full" }, { model: "google-ai-ultra/gemini-4-neon", why: "ended", at: Date.parse(endedRecord().endedAt) - 60_000 }] }) }),
  "run-ended-by-hand.operator": () => drawEnded({ id: "local-9b1d2c7e", record: endedRecord({ jobId: "local-9b1d2c7e", ...BY_HAND, target: "local:notes", project: null }), work: { none: true }, outcome: { record: null }, fleet: { runTrigger: async () => null } }),
  // Issue #1778: another agent worked on it, and was refused a tool it asked for; and one that was refused for its agent, whose pool has no share for pi.
  "run-ended-other-agent.operator": () => drawEnded(OTHER_AGENT()),
  "run-ended-other-agent.viewer": () => drawEnded({ role: "viewer", ...OTHER_AGENT() }),
  "run-ended-agent-not-allowed.operator": () => drawEnded({ record: REFUSED({ reason: "agent-not-allowed", agent: "antigravity", budgetReserved: false, provider: "google-ai-ultra", model: "gemini-4-neon" }), work: { record: REFUSED_WORK("agent-not-allowed") }, outcome: { record: null }, runLog: { state: () => ({ state: "none" }) }, fleet: { toolLog: async () => ({ absent: true }), rerunCheck: async () => ({ ok: true, pi: false }) } }),
  "run-ended-agent-not-allowed-pi.operator": () => drawEnded({ record: REFUSED({ reason: "agent-not-allowed", agent: "antigravity", budgetReserved: false, provider: "google-ai-ultra", model: "gemini-4-neon" }), work: { record: REFUSED_WORK("agent-not-allowed") }, outcome: { record: null }, runLog: { state: () => ({ state: "none" }) }, fleet: { toolLog: async () => ({ absent: true }), rerunCheck: async () => ({ ok: true }) } }),
  // Every read beside the record's own failed: each part says so.
  "run-ended-unread.operator": () => drawEnded({ work: { unread: true }, outcome: { unread: true }, runLog: { state: () => ({ state: "unread" }) }, fleet: { runsPage: async () => UNREAD(), jobStatus: async () => UNREAD(), transcriptMeta: async () => UNREAD(), toolLog: async () => UNREAD(), artifacts: async () => ({ state: "unreadable", counts: { kept: 3 } }), workTitles: async () => ({ unreachable: true }), runTrigger: async () => null } }),
  "run-ended-long-names.operator": () => drawEnded({ id: LONG.id, record: longRecord(), work: { record: endedWork({ item: `github:${LONG.repo}#1234`, project: LONG.project }) }, runLog: { state: () => ({ state: "elsewhere", host: LONG.host }) }, fleet: { workTitles: async (items) => ({ titles: { [items[0]]: "W".repeat(200) }, openedBy: {} }), toolLog: async () => ({ ...TOOL_LOG, calls: [{ tool: "t".repeat(64), line: "l".repeat(200), error: "e".repeat(400), at: NOW }] }) } }),
  // Issue #1850: its idle limit ended it, and it says what it waited on.
  "run-ended-hung.operator": () => drawEnded(HUNG()),
  "run-ended-went-on.operator": () => drawEnded({ record: endedRecord({ limits: { ...endedRecord().limits, ended: { tools: ["bash"], openS: 1200, programs: [["grep", "fifo"]] } } }) }),
  "run-ended-hung.viewer": () => drawEnded({ role: "viewer", ...HUNG() }),
  // It failed: why, and what to do, stand first; its raw log is on the machine it ran on.
  "run-ended-failed.operator": () => drawEnded({ record: FAILED({ host: "build3" }), work: { record: FAILED_WORK() }, outcome: { record: NO_CHANGE() }, runLog: { state: () => ({ state: "elsewhere", host: "build3" }) } }),
  "run-ended-failed.viewer": () => drawEnded({ role: "viewer", record: FAILED(), work: { record: FAILED_WORK() }, outcome: { record: NO_CHANGE() } }),
  // The day's limit refused it before its container started: nothing was handed to it.
  "run-ended-refused.operator": () => drawEnded({ record: REFUSED(), work: { record: REFUSED_WORK() }, outcome: { record: null }, runLog: { state: () => ({ state: "none" }) }, fleet: { toolLog: async () => ({ absent: true }) } }),
  // Issue #1542: its automation was deleted while it waited, so it never started.
  "run-ended-automation-gone.operator": () => drawEnded({ record: REFUSED({ reason: "automation-gone", budgetReserved: false }), work: { record: REFUSED_WORK("automation-gone") }, outcome: { record: null }, runLog: { state: () => ({ state: "none" }) }, fleet: { toolLog: async () => ({ absent: true }) } }),
  // On OpenShell, its policy, placeholders and a skipped transcript and steering; an earlier attempt's log is here.
  "run-ended-openshell.operator": () => drawEnded({ record: endedRecord({ backend: "openshell", host: "mini2", relay: undefined, credentials: { model: [{ provider: "anthropic", held: "placeholder" }], forge: "app", secrets: ["PORTAL_TOKEN"] }, liveSkipped: "venue-copies", steerSkipped: "venue-copies", openshell: { mode: "copy", providers: 1, placeholders: 2, ruleHosts: ["api.anthropic.com", "github.com"], ruleHostCount: 2 }, secretsProfile: "web-prod", bundle: { id: "web-prod", variables: ["EXPORT_API_KEY", "SENTRY_DSN"], shadowed: [], placeholders: 1, plain: 1, placeholderNames: ["EXPORT_API_KEY"] } }), runLog: { state: () => ({ state: "here", elsewhere: "mini2" }) } }),
  // One that recovered, with a parent, a child and two siblings.
  "run-ended-lineage.operator": () => drawEnded({
    id: "gh-5510-r1", record: endedRecord({ jobId: "gh-5510-r1", parentJobId: "gh-5500", chainDepth: 1, chainRefused: 2, replica: 1, replicas: 3 }),
    records: { "gh-5510-r2": endedRecord({ jobId: "gh-5510-r2", replica: 2, replicas: 3 }), "gh-5510-r3": endedRecord({ jobId: "gh-5510-r3", replica: 3, replicas: 3, outcome: "failed", reason: "timeout" }) },
    children: [endedRecord({ jobId: "gh-5521", parentJobId: "gh-5510-r1" })],
  }),
  // Issue #1308: what became of its work. It left its branch as it was; it was merged as it left it and is watched; it was reverted,
  // after another push, with CI files of its own; nobody follows its forge; a newer release wrote what became of it.
  "run-ended-no-change.operator": () => drawEnded({ record: endedRecord({ artifacts: null, forgeTokenEnd: "revoke-failed", credentials: { model: [{ provider: "anthropic", held: "relay" }], forge: "app", forwarded: ["SENTRY_DSN"] } }), outcome: { record: NO_CHANGE() }, work: { record: FAILED_WORK_NONE() } }),
  "run-ended-merged.viewer": () => drawEnded({ role: "viewer", outcome: { record: mergedOutcome() }, work: { record: MERGED_WORK() } }),
  "run-ended-reverted.operator": () => drawEnded({ outcome: { record: mergedOutcome({ delivery: "moved", firstPass: false, mergedBy: "other", after: "reverted", revertedAt: iso(NOW - 12 * MIN), checksEditable: true, review: "reject" }) }, work: { record: MERGED_WORK() } }),
  "run-ended-not-followed.operator": () => drawEnded({ record: endedRecord({ kind: "gitlab", target: "acme/web#516" }), outcome: { record: null }, work: { none: true } }),
  "run-ended-outcome-newer.viewer": () => drawEnded({ role: "viewer", outcome: { newer: true } }),
  // A record a newer release wrote: its core alone (`run-newer-record.operator` is an operator's).
  "run-ended-newer.viewer": () => drawEnded({ role: "viewer", record: coreRecordOf({ ...endedRecord(), lane: { name: "batch" }, v: 2 }) }),
});
