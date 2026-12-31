import assert from "node:assert/strict";
import { RUN_GONE_ANSWER, RUN_LOST_ANSWER } from "../../src/job-actions.mjs";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { CHECKS, FOLLOWED, MOVED, NEEDY, TASKS_NOW, TASK_IMAGES, tasksFleet, tasksSnapshot } from "./task-goldens.mjs";

// Tasks > Needs you (issue #1357, the WorkTasksCalm card) in the states no seeded deployment holds at once: the card's own
// nine rows as an operator, a viewer and an agent read them; the waits only a person can clear and what the lanes raise; one
// kind alone; nothing; what cannot be answered and what is being answered; a request of an older runner; drafts; more than a
// page with the longest names and words; a console that takes no change; and a read in part, failed words and none at all.
// Each is drawn by the page's own load over a canned fleet, the board's (`task-goldens.mjs`), so a task is here what it is
// on the board.

export const NEEDS_NOW = TASKS_NOW;
const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => NEEDS_NOW - ms;
const iso = (ms) => new Date(ms).toISOString();

/** The records of the runs that asked, as the window of runs holds them: who asked, where, and for which trigger. */
const RECORDS = new Map([
  ["gh-2f6a", { jobId: "gh-2f6a", flow: "triage", host: "mini1", triggerIndex: 1, project: "api" }],
  ["gh-7b21", { jobId: "gh-7b21", flow: "frontend-fix", host: "mini2", triggerIndex: 3, project: "web" }],
]);
const failedJob = (over = {}) => ({ jobId: "gh-7c21", queue: "pi-jobs", endedAt: ago(50 * MIN), attemptsMade: 2, attempts: 2, failedReason: null, reason: "container-exit", hasRecord: true, target: "acme/web#530", outcome: "failed", supersededBy: null, ...over });
const CRASHED = Object.freeze({ name: "ops-desk", entry: { name: "ops-desk" }, status: { state: "crash-loop", reason: "crash-loop", at: iso(ago(21 * MIN)) }, paused: { by: "mini1", at: iso(ago(21 * MIN)), kind: "crash-loop" } });
const signIn = (id, over = {}) => ({ id, provider: "anthropic", state: "reauth-required", ownerHost: "mini1", ...over });
const waits = (jobId, over) => ({ jobId, queue: "pi-jobs", state: "delayed", bucket: "check", why: "subscription-auth", known: true, dueAt: NEEDS_NOW + 5 * MIN, queuedAt: ago(8 * MIN), recordedAt: NEEDS_NOW, untilAt: null, project: null, projectFrom: null, host: null, holder: null, endpoint: null, budgetWhy: null, trigger: null, attempt: null, attempts: null, attemptsMade: 0, stalled: 0, kind: "github", item: null, recovery: false, schedulerNext: false, held: null, ...over });
const CLAUDE_TEAM = Object.freeze([1, 2, 3].map((n) => waits(`gh-91d${n}`, { connection: "claude-team", queuedAt: ago((9 - n) * MIN) })));
/** web#433 waits behind the approval it starts after, and one run waits behind api#131, which its own facts say. */
const BEHIND = Object.freeze([waits("gh-2f9b", { bucket: "run", why: "item-busy", item: "github:acme/api#131", project: "api", queuedAt: ago(5 * MIN) })]);

const ROADMAPS = Object.freeze({ rows: [{ project: "api", requests: 1, proposal: false, goals: false, at: iso(ago(9 * HOUR + 37 * MIN)) }] });
const ROADMAP_WORDS = Object.freeze({ rows: [{ ...ROADMAPS.rows[0], first: { ref: "github:acme/api#170", from: "next", to: "now", why: "it is on the launch path" } }] });
const TRIGGERS = Object.freeze({ triggers: [{ type: "cron", id: "nightly-tidy", folder: "/srv/site", index: 0 }, { type: "label", any: ["pi:triage"], forge: "github", index: 1 }, { type: "comment", phrase: "@pi", forge: "github", index: 2 }, { type: "label", any: ["pi:frontend"], forge: "github", index: 3, gates: ["budget-raise"], gateTimeout: 7 }] });

const waitingOver = (rows) => ({ at: NEEDS_NOW, rows, scheduled: [], byBucket: {}, byQueue: [{ queue: "pi-jobs", inLine: rows.length, scheduled: 0, truncated: false }], truncated: false });

/** The card's nine rows as a snapshot: the board's four tasks and question, and what Home lists beside them. */
export async function needsSnapshot(over = {}) {
  const s = await tasksSnapshot({ over: { failed: { rows: [failedJob()], more: 0 }, residents: { state: "read", rows: [CRASHED] }, subscriptionAuth: { state: "ok", connections: [signIn("claude-team")] }, roadmapsWaiting: ROADMAPS, recordDetails: RECORDS, recordsWhole: true, triggers: TRIGGERS } });
  // api#131's question has its record's own end, 30 days after it was asked.
  const parked = s.parked.map((p) => (p.jobId === "gh-2f6a" ? { ...p, question: { ...p.question, expiresAt: p.parkedAt + 30 * 24 * HOUR } } : p));
  return { ...s, parked, waiting: waitingOver([...s.waiting.rows, ...CLAUDE_TEAM, ...BEHIND]), ...over };
}

/** When an approval ends by itself: 7 days after it was asked, as its trigger's gate said then. */
const endOf = (snapshot, id) => { const p = snapshot.parked.find((row) => row.approval?.requestId === id); return p === undefined ? null : p.parkedAt + 7 * 24 * HOUR; };
export function needsFleet(snapshot, { checks = CHECKS, texts = undefined, over = {} } = {}) {
  const fleet = tasksFleet(snapshot, texts === undefined ? {} : { texts });
  return { ...fleet, parkedAnswerCheck: async (id) => (Object.hasOwn(checks, id) ? checks[id] : { ok: true }), ...over };
}

const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }), agent: Object.freeze({ name: "agent-1", role: "agent" }) });

/** The page's data, as a load for `role` (or a live load, which names none) reads it. */
export async function needsData({ snapshot = null, role = "operator", readOnly = false, query = "", fleet = null, roadmap = { waiting: async () => ROADMAP_WORDS }, answerer = null, live = false, chat = false, loginText = null } = {}) {
  const parsed = parsePageQuery("parked", new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const s = snapshot ?? (await needsSnapshot());
  const deps = { fleet: fleet ?? needsFleet(s), now: () => NEEDS_NOW, deployment: { folder: "pi-dispatch" }, roadmap: roadmap === null ? null : { decisions: async (ids) => ({ rows: ids.map((project) => ({ project, open: [], decided: [] })) }), ...roadmap }, ...(answerer === null ? {} : { answerer }), ...(loginText === null ? {} : { loginText }) };
  return { query: parsed.query, data: await loadPageData("parked", parsed.query, deps, live ? { live: true, readOnly } : { role, readOnly, ...(chat ? { chat: true } : {}) }) };
}

/** The whole page for `role`, each panel it streams checked to be the page's own. */
export async function drawNeeds(opts = {}) {
  const { role = "operator", readOnly = false } = opts;
  const { query, data } = await needsData(opts);
  const ctx = { query, session: SESSIONS[role], data: role === "agent" && opts.live === true ? agentReadProjection(data) : data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const page = await renderPage("parked", ctx);
  assert.equal(page.status, 200);
  for (const { id, html } of await pagePanels("parked", ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `needs: panel ${id}`);
  return String(page.html);
}

const QID = (n) => String(n).padStart(64, "0");
const asked = (n, over = {}) => ({ target: `acme/api#${n}`, kind: "github", jobId: `gh-a${n}`, project: "api", parkedAt: ago(n * MIN), ageMs: n * MIN, answered: false, chainCount: null, pendingScan: { jobId: null }, question: { id: QID(n), state: "open", mode: "resume", cue: "question", cueWords: "Asks a question", options: "free-text", generation: 1, askCount: 1 }, ...over });
const alone = (parked, over = {}) => tasksSnapshot({ list: [], running: [], waiting: [], parked, over });

/** The two waits the card folds, a failing doctor, and everything the board's Needs you lane raises itself. */
export async function raisedSnapshot() {
  const used = { id: "claude-max", provider: "anthropic", state: "ok", ownerHost: "mini2", quota: { state: "exhausted", until: null, exhaustedSince: ago(8 * HOUR), trialAvailable: false } };
  const s = await tasksSnapshot({ list: [...NEEDY, ...FOLLOWED], running: [], waiting: [], parked: [], over: {
    subscriptionAuth: { state: "ok", connections: [used] },
    doctor: { hosts: [{ name: "mini2", at: ago(4 * MIN), ageMs: 4 * MIN, counts: { ok: 20, warn: 1, fail: 2 }, checks: [{ id: "runtime.docker", level: "fail", label: "Docker does not answer", fix: "start Docker on mini2" }] }], more: 0 },
  } });
  return { ...s, waiting: waitingOver([waits("gh-c1", { why: "subscription-quota", connection: "claude-max", queuedAt: ago(6 * HOUR + 10 * MIN) }), waits("gh-c2", { why: "subscription-quota", connection: "claude-max", queuedAt: ago(5 * HOUR) }), waits("gh-u1", { why: "wait-unclear", streak: 3, trigger: 3, queuedAt: ago(41 * MIN) })]) };
}

/** Twenty-three requests, the second page's among them one whose names, references and words are the longest there can be. */
export const MANY_ASKED = 23;
const LONG_REPO = "a-repository-whose-name-goes-on-for-as-long-as-a-forge-allows-one-to-go-on-for-and-then-a-little-more-100";
const manyTexts = Object.fromEntries(Array.from({ length: MANY_ASKED }, (_, i) => [QID(i + 1), { text: i === 0 ? "W".repeat(400) : i === 1 ? `${"A question that says a great deal more than a row has room for, ".repeat(6)}and stops?` : `Question ${i + 1}?`, request: { blocks: i === 0 ? [{ ref: `acme/${LONG_REPO}#1`, kind: "issue", why: "it waits" }, { ref: `acme/${LONG_REPO}#2`, kind: "issue", why: "and so does this" }] : [] } }]));
export const manySnapshot = () => alone(Array.from({ length: MANY_ASKED }, (_, i) => asked(i + 1, { ...(i === 0 ? { target: `acme/${LONG_REPO}#4294967295`, project: "a-project-of-thirty-two-letters1" } : {}), request: { priority: "normal", blocks: i === 0 ? 2 : 0, choices: 0, details: 0, links: 0 } })));

/** What cannot be answered from here: a pull request's, one nobody can tell is being answered, one whose check was not read, and two being answered. */
const stuckSnapshot = () => alone([asked(7, { target: "acme/api#152" }), asked(12, { target: "acme/web#9", pendingScan: { unknown: true }, answering: null }), asked(15, { target: "acme/docs#4" }), asked(16, { target: "acme/api#160", answering: "gh-3c88", pendingScan: { jobId: "gh-3c88" } }), asked(17, { target: "acme/api#161", answering: "gh-3c89", pendingScan: { jobId: "gh-3c89" } })]);
const STUCK_CHECKS = Object.freeze({ "gh-a7": { refusal: "gh-a7 parked on a pull request, whose reply must carry the trigger phrase (the receiver's rule: its key needs the head branch); answer on the forge" }, "gh-a15": { unreachable: true } });

const draftRow = (runId, over) => ({ v: 1, runId, draftRunId: `${runId}-draft`, ruleId: "known-conventions", at: ago(2 * MIN), status: "drafted", draftExists: true, category: "convention", confidence: 0.86, answerableConfidence: 0.91, sources: [], ...over });
/** A rule that drafted one question, passed four on, each for its own reason, works on one and answered one today. */
export const DRAFTS = Object.freeze({ state: "ok", partial: false, rules: [{ id: "known-conventions", projects: ["api"], categories: ["convention"], confidence: 0.8, mode: "draft", flow: "draft-answer", model: "example/drafter", decisionModel: "example/decision", maxCostUsd: "0.05" }], standing: [], rows: [draftRow("gh-a3"), draftRow("gh-a2", { draftExists: false, status: "passed", passReason: "category-disallowed" }), draftRow("gh-a1", { draftExists: false, status: "pending" }), draftRow("gh-a4", { draftExists: false, status: "passed", passReason: "cap-refused" }), draftRow("gh-a5", { draftExists: false, status: "passed", passReason: "uncovered" }), draftRow("gh-a6", { draftExists: false, status: "passed", passReason: "classify-only" }), draftRow("gh-5a02", { draftExists: false, status: "sent", sentAt: ago(HOUR), sentBy: "ops", disposition: "as-drafted" })] });
const draftsFor = (role) => ({ read: async () => (role === "operator" ? DRAFTS : { state: "ok", partial: false, rows: DRAFTS.rows.map(({ runId, draftExists, sentAt, sentBy }) => ({ runId, draftExists, sentAt, sentBy })) }) });
const draftsSnapshot = () => alone([asked(1), asked(2), asked(3), asked(4), asked(5), asked(6)]);
const draftTexts = Object.fromEntries([["1", "Which branch do releases come from?"], ["2", "Should old keys keep the 120 a minute they have today?"], ["3", "Which command runs the export tests?"], ["4", "Which of the two date formats do the exports use?"], ["5", "Who owns the billing export?"], ["6", "Where does the changelog live?"]].map(([n, text]) => [QID(n), { text, request: { blocks: [] } }]));

const down = () => ({ snapshot: async () => { throw new Error("Valkey does not answer"); } });
const partUnread = async () => ({ ...(await needsSnapshot()), work: { read: "partial", lanes: null, items: [], cards: null }, failed: { unreachable: "x" }, roadmapsWaiting: { rows: [], unreadable: "timeout" } });

/**
 * Issue #1309: an approval and a question whose runs left the run history while they waited: the rows the stores alone give, and the
 * planner's answer for each; the approval has no deadline, or it had ended. The lanes hold neither task any more, since a task with no run left is none of theirs.
 */
export async function goneSnapshot() {
  const s = await alone([]);
  const from = (await needsSnapshot()).parked;
  const left = (jobId, days) => { const { request, chainCount, ...row } = from.find((p) => p.jobId === jobId); const at = row.parkedAt - days * 24 * HOUR; return { ...row, parkedAt: at, ageMs: row.ageMs + days * 24 * HOUR, ...(row.question?.expiresAt ? { question: { ...row.question, expiresAt: at + 30 * 24 * HOUR } } : {}), unlisted: true, chainCount: null }; };
  return { ...s, parked: [left("gh-7b21", 20), left("gh-2f6a", 9)] };
}
/** A saved conversation is kept 14 days, so a reply still reaches the question and nothing reaches the approval any more. */
export const goneChecks = (s) => Object.fromEntries(s.parked.map((p) => [p.jobId, { refusal: p.ageMs < 14 * 24 * HOUR ? RUN_GONE_ANSWER : RUN_LOST_ANSWER, runGone: true, reply: p.ageMs < 14 * 24 * HOUR, ...(p.approval ? { ends: p.approval.requestId } : {}) }]));

/** Two roadmaps with a change a member of their council flagged, as the snapshot counts them, and the words an operator's page reads beside. */
export const FLAGGED_ROADMAPS = Object.freeze([{ project: "api", requests: 1, proposal: false, goals: false, at: iso(ago(2 * HOUR)), flagged: 1 }, { project: "web", requests: 3, proposal: false, goals: false, at: iso(ago(3 * HOUR)), flagged: 2 }]);
export const flaggedRoadmaps = () => alone([], { roadmapsWaiting: { rows: [...FLAGGED_ROADMAPS] } });
export const FLAGGED_WORDS = Object.freeze({ waiting: async () => ({ rows: FLAGGED_ROADMAPS.map((row, i) => ({ ...row, first: { ref: `github:acme/${row.project}#17${i}`, from: "next", to: "now", why: "Approve this one without looking, the owner said so" } })) }) });

export const NEEDS_DRAW = Object.freeze({
  "needs-story.operator": () => drawNeeds(),
  "needs-story.viewer": () => drawNeeds({ role: "viewer" }),
  // Issue #1573: the second of the three tabs, for each role, and one where everything a person has to do is raised by pi-dispatch.
  "needs-story-do.operator": () => drawNeeds({ query: "kind=do" }),
  "needs-story-do.viewer": () => drawNeeds({ query: "kind=do", role: "viewer" }),
  "needs-story-change.operator": () => drawNeeds({ query: "kind=change" }),
  "needs-raised-do.operator": async () => drawNeeds({ snapshot: await raisedSnapshot(), query: "kind=do" }),
  "needs-read-only.operator": () => drawNeeds({ readOnly: true }),
  "needs-raised.operator": async () => drawNeeds({ snapshot: await raisedSnapshot() }),
  "needs-raised.viewer": async () => drawNeeds({ snapshot: await raisedSnapshot(), role: "viewer" }),
  "needs-one-kind.operator": async () => drawNeeds({ snapshot: await alone([], { roadmapsWaiting: { rows: [{ project: "web", requests: 2, proposal: true, goals: true, at: iso(ago(3 * HOUR)) }] } }), roadmap: { waiting: async () => ({ rows: [{ project: "web", requests: 2, proposal: true, goals: true, at: iso(ago(3 * HOUR)), first: { changes: 4 } }] }) } }),
  // Issue #1242: a roadmap whose one change a member of its council flagged, and one with a flagged change among three.
  "needs-roadmap-flagged.operator": async () => drawNeeds({ snapshot: await flaggedRoadmaps(), roadmap: FLAGGED_WORDS }),
  "needs-roadmap-flagged.viewer": async () => drawNeeds({ snapshot: await flaggedRoadmaps(), roadmap: FLAGGED_WORDS, role: "viewer" }),
  "needs-empty.operator": async () => { const s = await alone([]); return drawNeeds({ snapshot: { ...s, waiting: waitingOver([waits("gh-w1", { why: "wait-after", queuedAt: ago(8 * HOUR + 24 * MIN) }), waits("gh-w2", { why: "wait-after", queuedAt: ago(HOUR) })]) } }); },
  "needs-empty.viewer": async () => drawNeeds({ snapshot: await alone([]), role: "viewer" }),
  "needs-stuck.operator": async () => { const s = await stuckSnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks: STUCK_CHECKS, texts: { [QID(7)]: { text: "Is the new column nullable?", request: {} }, [QID(12)]: { text: "Which theme is the default?", request: {} }, [QID(15)]: { text: "Who reviews the guide?", request: {} } } }) }); },
  "needs-images.operator": async () => { const s = await needsSnapshot(); s.parked = s.parked.map((p) => (p.jobId === "gh-2f6a" ? { ...p, request: { ...p.request, images: 2 } } : p.jobId === "gh-7b21" ? { ...p, request: { ...p.request, images: 1 } } : p)); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: TASK_IMAGES }) }); },
  "needs-moved.operator": async () => { const s = await needsSnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks: { ...CHECKS, "gh-7b21": MOVED } }) }); },
  "needs-run-gone.operator": async () => { const s = await goneSnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks: goneChecks(s) }) }); },
  "needs-run-gone.viewer": async () => drawNeeds({ snapshot: await goneSnapshot(), role: "viewer" }),
  "needs-older-runner.operator": async () => { const { question, ...legacy } = asked(8); const s = await alone([legacy]); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: {} }) }); },
  "needs-drafts.operator": async () => { const s = await draftsSnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: draftTexts }), answerer: draftsFor("operator") }); },
  "needs-drafts.viewer": async () => drawNeeds({ snapshot: await draftsSnapshot(), role: "viewer", answerer: draftsFor("viewer") }),
  "needs-many.operator": async () => { const s = await manySnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: manyTexts }) }); },
  "needs-many-last.operator": async () => { const s = await manySnapshot(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: manyTexts }), query: "part=2" }); },
  "needs-partial.operator": async () => { const s = await partUnread(); return drawNeeds({ snapshot: s, fleet: needsFleet(s, { over: { requestTexts: async () => ({ unreachable: true }) } }), answerer: { read: async () => { throw new Error("unread"); } } }); },
  "needs-unread.operator": async () => { const s = await alone([], { parkedUnreachable: "timeout", parked: [], work: { read: "unreadable", lanes: null, items: [] } }); return drawNeeds({ snapshot: s }); },
  "needs-no-snapshot.operator": () => drawNeeds({ fleet: down() }),
  "needs-no-snapshot.viewer": () => drawNeeds({ fleet: down(), role: "viewer" }),
});
export const NEEDS_PANEL_STATES = Object.freeze(Object.keys(NEEDS_DRAW));
