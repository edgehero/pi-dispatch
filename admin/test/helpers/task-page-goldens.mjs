import assert from "node:assert/strict";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { answererPublicRow } from "../../src/answerer-data.mjs";
import { RUN_GONE_ANSWER, ANSWER_WITHDRAW_REFUSALS, APPROVAL_POLICY_MOVED } from "../../src/job-actions.mjs";
import { loginsFixture } from "./logins-fixture.mjs";
import { goalsDeps } from "./goal-reads.mjs";
import { fableFull } from "./logins-goldens.mjs";
import { LATE, taskTimesOf } from "./task-times-goldens.mjs";
import { FOLLOWED, TASKS_NOW, TASK_GOALS, tasksFleet, tasksSnapshot, waitRow } from "./task-goldens.mjs";

// A task's own page (issue #1357, the WorkTaskCalm card) in every state it draws, over the board's own canned deployment: the
// card's question and approval with the words it draws them with; a drafted answer, offered, opened and not made; a question
// this console cannot answer; an answer in line, taken back, taken by a worker and given through the fleet chat; a question
// asked without a conversation; a task in each other lane, its issue closed while pi works and before it started; one that
// left the board, one nobody knows, a pull request that is another task's; reads that failed; the longest names and text.

const MIN = 60_000;
const HOUR = 60 * MIN;
const ago = (ms) => TASKS_NOW - ms;
export const gh = (repo, n) => `github:acme/${repo}#${n}`;
const Q131 = "a".repeat(64);
const A415 = "b".repeat(64);
const Q152 = "e".repeat(64);
const Q118 = "f".repeat(64);
const Q90 = "9".repeat(64);
const link = (label, url) => ({ label, url });

const parkedRow = (over) => ({ kind: "github", project: "api", answered: false, chainCount: 0, pendingScan: { jobId: null }, answering: false, reason: "awaiting-input", ...over });
export const ASK = Object.freeze(parkedRow({ target: "acme/api#131", jobId: "gh-2f6a", parkedAt: ago(26 * MIN), ageMs: 26 * MIN, question: { id: Q131, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["per-key", "per-account"], generation: 1, askCount: 1 }, request: { priority: "blocking", blocks: 2, choices: 2, details: 3, links: 3 } }));
export const GATE = Object.freeze(parkedRow({ target: "acme/web#415", project: "web", jobId: "gh-7b21", parkedAt: ago(12 * MIN), ageMs: 12 * MIN, reason: "awaiting-approval", approval: { requestId: A415, action: "budget-raise" }, request: { priority: "high", blocks: 1, choices: 1, details: 1, links: 1 } }));
export const DRAFTED = Object.freeze(parkedRow({ target: "acme/api#152", jobId: "gh-6f0d", parkedAt: ago(4 * MIN), ageMs: 4 * MIN, question: { id: Q152, state: "open", mode: "resume", cue: "question", cueWords: "Asks a question", options: "free-text", generation: 1, askCount: 1 }, request: null }));
export const STUCK = Object.freeze(parkedRow({ target: "acme/api#118", jobId: "gh-5e02", parkedAt: ago(90 * MIN), ageMs: 90 * MIN, chainCount: 2, question: { id: Q118, state: "open", mode: "resume", cue: "question", cueWords: "Asks a question", options: "free-text", generation: 1, askCount: 1 }, request: null }));
export const FRESH = Object.freeze(parkedRow({ target: "acme/api#90", jobId: "gh-rev1", parkedAt: ago(2 * HOUR), ageMs: 2 * HOUR, question: { id: Q90, state: "open", mode: "fresh", cue: "owner-decision", cueWords: "Awaiting owner decision", options: "approve-decline", generation: 2, askCount: 2 }, request: { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 } }));

export const ASK_TEXT = Object.freeze({
  text: "Per API key, or per account? The issue mentions both.",
  request: {
    summary: "The export limit is 60 a minute, and the issue asks for it both per key and per account. pi can build either in this run; it needs to know which one you mean.",
    recommendation: { choice: "per-key", sure: "likely", why: "the issue's example counts requests per key, and billing meters per key", change: "one account's keys should share a quota" },
    blocks: [{ ref: "api#140", kind: "issue", why: "its fix waits for the limit" }, { ref: "billing#270", kind: "issue", why: "its meter counts what the limit does" }],
    effects: { "per-key": "Each key gets its own limit; matches how keys are billed.", "per-account": "All keys of an account share one limit; simpler, stricter for teams." },
    details: [
      { title: "What the issue says", body: "Exports are limited to 60 a minute. Some customers hit it with one key, others spread it over several. Should the limit be per key or per account?\n\nlee wrote this on 30 Nov. sam replied the same day: per account, because their team shares keys." },
      { title: "How the limit is counted today", body: "The rate limiter counts requests per API key (src/limits/rate.ts, by keyId). Billing meters exports per key too (src/billing/meter.ts)." },
      { title: "What each choice takes", body: "Per API key: about 40 lines in rate.ts and its tests, in this run.\nPer account: about 40 lines, plus a migration that merges each account's counters, as a second pull request." },
    ],
    links: [link("acme/api#131", "https://github.com/acme/api/issues/131"), link("The rate limiter", "https://github.com/acme/api/blob/main/src/limits/rate.ts"), link("Billing metering", "https://github.com/acme/billing/blob/main/src/meter.ts")],
  },
});
export const TEXTS = Object.freeze({
  [Q131]: ASK_TEXT,
  [A415]: { expiresAt: TASKS_NOW + 72 * HOUR, summary: "Raise this task's limit from $5.00 to $8.00 to finish 14 flaky tests?", request: { recommendation: { choice: "approve", sure: "sure", why: "the 14 tests left fail the same way as the 11 it fixed", change: "the 14 fail for a different reason than the 11" }, blocks: [{ ref: "web#433", kind: "issue", why: "New checkout tests" }], choices: [{ key: "ship-what-works", label: "Ship what works", effect: "Opens the pull request with the 11 fixes and files the rest." }], details: [{ title: "Which tests are left", body: "The 14 left all time out waiting for the checkout frame (checkout.spec.ts, payment.spec.ts). The 11 fixed had the same timeout: the fix waits for the frame to load instead of a fixed 2 seconds." }], links: [link("The flaky test list", "https://github.com/acme/web/issues/415")] } },
  [Q152]: { text: "Which command runs the export tests?" },
  [Q118]: { text: "Should old keys keep the 120 a minute they have today?" },
  [Q90]: { text: "This change moves the login page to the owner-only folder. Merge it?", request: { recommendation: { choice: "approve", sure: "likely", why: "the tests cover it", change: null } } },
});
/** api#131's question with images in its details (issue #1405): two shown, one past its days and one held back; and its file reads. */
export const IMAGES = Object.freeze({
  texts: Object.freeze({ ...TEXTS, [Q131]: { ...ASK_TEXT, request: { ...ASK_TEXT.request, imagesHost: "mini2", held: { secrets: 0, links: 0, images: { svg: 1 } }, details: ASK_TEXT.request.details.map((d, i) => (i === 0 ? { ...d, images: [{ file: "issue-131.png", caption: "api#131: the question and a reply asking for per account", size: 86_016 }, { file: "issue-131-phone.png", caption: "The same reply on a phone", size: 121_856 }] } : i === 1 ? { ...d, images: [{ file: "rate-ts.png", caption: "src/limits/rate.ts, lines 18 to 22: the counter keyed by keyId", size: 41_984 }, { file: "flow.svg", caption: "The limiter, drawn", held: "svg" }] } : d)) } } }),
  kept: Object.freeze({ "gh-2f6a": { state: "kept", files: { "issue-131.png": { type: "image/png", size: 86_016 }, "issue-131-phone.png": { type: "image/png", size: 121_856 } } } }),
});
export const TITLES = Object.freeze({ [gh("api", 131)]: "Export limit: per API key or per account?", [gh("web", 415)]: "Finish the browser tests", [gh("api", 152)]: "Cover the CSV exporter with tests", [gh("api", 118)]: "Rate limits for old keys", [gh("api", 90)]: "Move the login page", [gh("web", 520)]: "Date format for exports", [gh("web", 516)]: "Sort exports by date", [gh("web", 521)]: "Empty state when an export is empty", [gh("api", 157)]: "Page the export list", [gh("ops", 12)]: "Tidy the site folder", [gh("billing", 260)]: "Round refunds to the cent", [gh("web", 704)]: "Retry the upload" });

/** Who opened them, as the looks keep it beside each title. */
export const OPENERS = Object.freeze({ [gh("api", 131)]: "lee", [gh("web", 415)]: "sam", [gh("api", 152)]: "lee", [gh("api", 118)]: "renovate[bot]", [gh("web", 520)]: "sam", [gh("web", 521)]: "sam", [gh("web", 516)]: "lee" });

const runFacts = { "gh-2f6a": { flow: "triage", host: "mini1", triggerIndex: 1 }, "gh-7b21": { flow: "fix", host: "mini2", triggerIndex: 1 }, "gh-6f0d": { flow: "fix", host: "mini2", triggerIndex: 1 }, "gh-5e02": { flow: "fix", host: "mini1", triggerIndex: 1 }, "gh-rev1": { flow: "review", host: "mini1", triggerIndex: 2 } };
const runRecord = (id) => ({ jobId: id, kind: "github", target: "acme/api#131", outcome: "completed", backend: "local", provider: "anthropic", model: "claude-sonnet-5-5", attempt: 1, ...runFacts[id] });
export const run = (runId, over = {}) => ({ runId, flow: "triage", triggerIndex: 1, cause: "start", outcome: "completed", reason: "awaiting-input", final: true, settledMicros: 120_000, endedAt: ago(26 * MIN), ...over });
export const recordOf = (item, project, over = {}) => ({ item, type: "issue", project, runs: [], spentMicros: 0, spentEarlierMicros: 0, pr: null, prs: [], checks: null, review: null, mergeable: null, measured: true, gate: null, followUps: null, itemState: "open", look: null, unreadable: false, since: ago(37 * MIN), lookedAt: ago(6 * MIN), closedAt: null, ...over });
export const RECORDS = Object.freeze({
  [gh("api", 131)]: recordOf(gh("api", 131), "api", { runs: [run("gh-2f6a", { startedAt: ago(37 * MIN), model: "claude-sonnet-5-5" })], spentMicros: 120_000 }),
  [gh("web", 415)]: recordOf(gh("web", 415), "web", { runs: [run("gh-7b21", { flow: "fix", reason: "awaiting-approval", settledMicros: 4_710_000, endedAt: ago(12 * MIN) })], spentMicros: 4_710_000, since: ago(3 * HOUR) }),
  [gh("api", 152)]: recordOf(gh("api", 152), "api", { runs: [run("gh-6f0d", { flow: "fix", settledMicros: 80_000, endedAt: ago(4 * MIN) })], spentMicros: 80_000 }),
  [gh("api", 118)]: recordOf(gh("api", 118), "api", { runs: [run("gh-5e02", { cause: "answer", flow: "fix", endedAt: ago(90 * MIN) }), run("gh-4d00", { cause: "start", flow: "fix", endedAt: ago(26 * HOUR) })], spentMicros: 240_000, since: ago(27 * HOUR) }),
  [gh("web", 520)]: recordOf(gh("web", 520), "web", { runs: [run("gh-7f02", { flow: "fix", outcome: "failed", reason: "container-exit", settledMicros: 310_000, endedAt: ago(52 * MIN) })], spentMicros: 310_000, since: ago(70 * MIN) }),
  [gh("web", 516)]: recordOf(gh("web", 516), "web", { runs: [run("gh-5160", { flow: "fix", reason: null, settledMicros: 710_000, endedAt: ago(2 * HOUR) })], spentMicros: 710_000, pr: { number: 523, state: "open", draft: false, ours: true, closedAt: null, movedAt: ago(52 * MIN) }, checks: { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 }, review: "approved", mergeable: "clean", since: ago(5 * HOUR) }),
  [gh("web", 521)]: recordOf(gh("web", 521), "web", { runs: [run("gh-5210", { flow: "fix", reason: null, settledMicros: 640_000, endedAt: ago(18 * MIN) })], spentMicros: 640_000, pr: { number: 529, state: "open", draft: false, ours: true, closedAt: null, movedAt: ago(18 * MIN) }, checks: { state: "pending", unit: "check", passed: 4, failed: 0, pending: 5 }, review: "none", mergeable: "clean", since: ago(HOUR) }),
});

/** An answer rule's results and one draft, as the answer rules' service hands them to an operator's load. */
const PROBABILITIES = Object.freeze({ convention: 0.86, "how-to": 0.05, decided: 0.03, product: 0.02, security: 0.01, money: 0.01, scope: 0.01, approval: 0, uncovered: 0.01 });
const RULE = Object.freeze({ id: "docs", projects: ["api", "web"], categories: ["convention", "how-to", "decided"], confidence: 0.8, mode: "draft", flow: "draft-answer", model: "anthropic/claude-haiku-5-5", decisionModel: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.05" });
export const draftRow = (over = {}) => ({ runId: "gh-6f0d", ruleId: "docs", draftRunId: "gh-a41c", status: "drafted", draftExists: true, category: "convention", confidence: 0.86, answerableConfidence: 0.91, probabilities: PROBABILITIES, costUsd: 0.004, sources: [], at: ago(2 * MIN), ...over });
const SOURCES = Object.freeze([{ kind: "repository", id: "docs", name: "docs/CONTRIBUTING.md", revision: "4e1a9c2".padEnd(40, "0"), url: "https://github.com/acme/api/blob/main/docs/CONTRIBUTING.md" }, { kind: "reply", id: "109", name: "your answer on api#109", url: "https://github.com/acme/api/issues/109" }, { kind: "standing", id: "export-tests", name: "export tests" }]);
export const DRAFT = Object.freeze({ question: "Which command runs the export tests?", draft: "Run npm run test:export. It uses the fake exporter, so the staging key is not needed.", sources: SOURCES, digest: "c".repeat(64), meta: { ...draftRow(), sources: SOURCES } });
export const answerer = (rows, privateDraft = null) => ({ read: async ({ role }) => (role === "operator" ? { state: "ok", partial: false, rows, rules: [RULE], standing: [], privateDraft } : { state: "ok", partial: false, rows: rows.map(answererPublicRow) }) });

const SESSIONS = Object.freeze({ operator: Object.freeze({ name: "ops", role: "operator" }), viewer: Object.freeze({ name: "watcher", role: "viewer" }), agent: Object.freeze({ name: "agent-1", role: "agent" }) });

/** Issue #1792: what people said on api#131, as a look keeps it, and what the page draws of a task where more or less of it is known. */
export const SAID = Object.freeze({ openedAt: ago(31 * HOUR), say: "Should the limit be per key or per account?", replies: [{ by: "sam", at: ago(29 * HOUR), say: "Per account, please: our team shares keys." }], more: 0 });
export const saidOn = (said) => (s) => taskFleet(s, { over: { itemSaid: async () => said } });

/** The fleet a task's page reads, over `snapshot`; `over` replaces whole reads. */
export function taskFleet(snapshot, { titles = TITLES, openers = OPENERS, texts = TEXTS, checks = {}, live = undefined, over = {} } = {}) {
  return {
    ...tasksFleet(snapshot, { titles, openers, texts, ...(live && { live }) }),
    runById: async (id) => (Object.hasOwn(runFacts, id) ? { record: runRecord(id) } : { missing: true }),
    questionChoices: async (ids) => ({ choices: ids.includes(Q131) ? { [Q131]: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }] } : {}, words: {} }),
    parkedAnswerCheck: async (id) => checks[id] ?? (id === "gh-7b21" ? { ok: true, limitMicros: 5_000_000, raiseMicros: 8_000_000 } : { ok: true, limitMicros: 1_000_000 }),
    answerBackCheck: async () => null,
    transcriptTail: async () => ({ entries: [], length: 0 }),
    itemSaid: async (item) => (item === gh("api", 131) ? SAID : null),
    ...over,
  };
}

/** The page's data for `item`, as a load for `role` reads it. */
export async function taskData(item, { chat = false, snapshot = null, parked = null, role = "operator", readOnly = false, query = "", fleet = null, records = RECORDS, live = undefined, drafts = null, fleetChat = undefined, folderTasks = undefined, findings = null, beside = {} } = {}) {
  const parsed = parsePageQuery("task", new URLSearchParams(`item=${encodeURIComponent(item)}${query === "" ? "" : `&${query}`}`));
  assert.ok(parsed.query, parsed.refusal);
  const s = snapshot ?? (await tasksSnapshot({ parked: parked ?? [ASK, GATE] }));
  const deps = {
    fleet: (fleet ?? ((x) => taskFleet(x)))(s), now: () => TASKS_NOW, deployment: { folder: "pi-dispatch" },
    work: { ofItem: async (i) => (records === "unread" ? { unread: true } : Object.hasOwn(records, i) ? { record: records[i] } : { none: true, item: i }), ...(findings !== null && { findingsMany: typeof findings === "function" ? findings : async () => findings }) },
    roadmap: { placeOf: async (_project, i) => ({ lane: i === gh("web", 520) || i === gh("api", 131) ? "now" : null }) },
    ...(drafts === null ? {} : { answerer: drafts }),
    ...(fleetChat === undefined ? {} : { fleetChat }),
    ...(folderTasks === undefined ? {} : { folderTasks }),
    ...beside,
  };
  return { query: parsed.query, data: await loadPageData("task", parsed.query, deps, live === true ? { live: true, readOnly } : { role, readOnly, ...(chat && { chat: true }) }) };
}

/** The whole page for `role`, each panel it streams checked to be the page's own. */
export async function drawTask(item, opts = {}) {
  const { role = "operator", readOnly = false } = opts;
  const { query, data } = await taskData(item, opts);
  const ctx = { query, session: SESSIONS[role], data: role === "agent" && opts.live === true ? agentReadProjection(data) : data, readOnly, theme: null, flash: null, maxStreams: 4 };
  const page = await renderPage("task", ctx);
  assert.equal(page.status, 200);
  for (const { id, html } of await pagePanels("task", ctx)) assert.ok(String(page.html).includes(`id="${id}" data-panel>${html}</`), `task: panel ${id}`);
  return String(page.html);
}

export const only = (p, over = {}) => ({ parked: [{ ...p, ...over }] });
export const ANSWER_JOB = "gh-console-0123456789abcdef";
/** A request whose answer is in line: the answer's own job waits on the item, as the snapshot's scan of the queues finds it. */
export const inLine = async (over, p = { ...ASK, answering: ANSWER_JOB }) => ({ snapshot: await tasksSnapshot({ parked: [p], waiting: [waitRow({ jobId: ANSWER_JOB, queue: "pi-jobs@mini1", item: `github:${p.target}`, project: p.project, state: "waiting", bucket: "slot", queuedAt: ago(MIN) })] }), fleet: (s) => taskFleet(s, { over: { answerBackCheck: async () => over } }) });
export const PLAN = Object.freeze({ kind: "answer-withdraw", jobId: "gh-console-0123456789abcdef", queue: "pi-jobs@mini1", attemptsMade: 0, stalledCounter: 0, what: "answer", by: "ops", at: ago(MIN), said: Object.freeze({ decision: null, label: "Per API key", words: null }), target: "acme/api#131", drafted: null, waits: true });
/** The same of web#415's approval, and what the reader adds to either: its audit row, and a raise within the deployment's cap. */
export const APPROVED = Object.freeze({ ...PLAN, what: "approval", target: "acme/web#415", said: Object.freeze({ decision: "approved", label: null, words: null, action: "budget-raise", raiseUsd: 8 }) });
const ROW = Object.freeze({ auditSeq: 45 });
/** An answer a worker took: whose it is and what it said, as the planner's refusal names it. */
const TAKEN = Object.freeze({ refusal: ANSWER_WITHDRAW_REFUSALS.taken, why: "taken", answer: Object.freeze({ what: "answer", by: "ops", at: ago(4 * MIN), target: "acme/api#131", said: PLAN.said }), ...ROW });
export const GIVEN_IN_CHAT = Object.freeze({ answeredThrough: async () => ({ run: { by: "ops", at: ago(2 * MIN), decisions: ["gh-console-0123456789abcdef"] }, question: null, questions: {} }) });
/** A line of text as long as a forge or a request lets one be, with nowhere to break. */
const LONG = "W".repeat(140);
const LONG_ITEM = `github:acme/${"a-repository-whose-name-goes-on-".repeat(3)}#1234567`;
const longParked = Object.freeze({ ...ASK, target: LONG_ITEM.slice("github:".length), jobId: `gh-${"1".repeat(60)}` });

/** The planner's check of an approval its trigger left behind: its refusal, and the request a person ends. */
export const MOVED_CHECK = Object.freeze({ refusal: APPROVAL_POLICY_MOVED, ends: A415 });
export const WITH_IMAGES = Object.freeze({ parked: [{ ...ASK, request: { ...ASK.request, images: 3 } }], fleet: (s) => taskFleet(s, { texts: IMAGES.texts, over: { requestImages: async () => IMAGES.kept } }) });

/**
 * Issue #1309: one task whose job's own pull request is red or does not merge, by where its follow-ups stand: the lanes' own facts
 * (`FOLLOWED`), `over` changed, alone on the board, with a request of it where one is `asked`.
 */
export async function followedTask(n, over = {}, { asked = null, ...opts } = {}) {
  const item = gh("web", n);
  const fact = { ...FOLLOWED.find((f) => f.item === item), ...over };
  const parked = asked === null ? [] : [{ ...asked, target: `acme/web#${n}`, project: "web" }];
  const snapshot = await tasksSnapshot({ list: [fact], running: [], waiting: [], parked });
  // The run that opened the pull request and one for each follow-up that went, the newest first, which together cost what the task did.
  const ran = fact.followUp?.ran ?? 0;
  const each = ran === 0 ? 0 : Math.round((fact.spentMicros - 360_000) / ran / 10_000) * 10_000;
  const runs = [...Array.from({ length: ran }, (_, i) => run(`gh-follow-up-${String(n * 10 + ran - i).padStart(32, "0")}`, { flow: "fix", cause: "follow-up", reason: null, settledMicros: each, endedAt: ago((45 + i * 25) * MIN) })), run(`gh-${n}`, { flow: "fix", reason: null, settledMicros: fact.spentMicros - ran * each, endedAt: ago(4 * HOUR) })];
  // Its rounds as the record's view gives them (`workRounds`), oldest first.
  const rounds = runs.filter((r) => r.cause === "follow-up").toReversed().map((r) => ({ cause: fact.followUp.cause, n: fact.followUp.cause === "conflict" ? null : 2, at: r.endedAt, runId: r.runId, micros: r.settledMicros }));
  const record = recordOf(item, "web", { runs, rounds, spentMicros: fact.spentMicros, pr: fact.pr, checks: fact.checks, mergeable: fact.mergeable, followUps: fact.followUp });
  return drawTask(item, { snapshot, records: { [item]: record }, ...opts });
}
const followUpOf = (word, why, over = {}) => ({ followUp: { word, why, cause: "checks", try: 4, of: 3, limit: 6_000_000, ran: 3, ...over } });
const RED_AND_STUCK = Object.freeze({ followUp: null, mergeable: "conflict" });
/** One task pi asks about while its pull request is red and does not merge: what its request's row says beside the ask. */
export const meanwhileSnapshot = () => tasksSnapshot({ list: [{ ...FOLLOWED.find((f) => f.item === gh("web", 704)), ...RED_AND_STUCK }], running: [], waiting: [], parked: [{ ...ASK, target: "acme/web#704", project: "web" }] });

/** Issue #1699: `item` with what a worker measured of it. */
const timed = (item, over, { beside = {}, ...opts } = {}) => drawTask(item, { ...opts, beside: { taskTimes: taskTimesOf(TASKS_NOW, { [item]: over }), ...beside } });
/** Issue #1724: api#160 is planned and nothing started it: what is known of it, and the automation its label would start. */
const START = Object.freeze({ project: "api", known: true, pull: false, lane: "now", waitsOn: [], triggersUnread: false, off: false, last: { ask: null }, offers: [{ key: "a".repeat(16), name: "Fix api issues", models: "with models from Strong", labels: ["pi:fix"] }] });
const plannedTask = (over = {}, opts = {}) => drawTask(gh("api", 160), { records: {}, fleet: (s) => taskFleet(s, { titles: { ...TITLES, [gh("api", 160)]: "Customers can schedule an export" } }), beside: { taskStart: async (_item, { offers }) => { const { offers: list, last, off, triggersUnread, ...rest } = { ...START, ...over }; return offers ? { ...rest, offers: list, last, off, triggersUnread } : rest; } }, ...opts });
/** Issue #1724: api#131 as a person just answered it, with a machine that sends a message and two more requests that wait. */
const answeredTask = async (opts = {}) => drawTask(gh("api", 131), {
  snapshot: await tasksSnapshot({ parked: [{ ...ASK, answering: ANSWER_JOB }, GATE, DRAFTED], waiting: [waitRow({ jobId: ANSWER_JOB, queue: "pi-jobs@mini1", item: gh("api", 131), project: "api", state: "waiting", bucket: "slot", queuedAt: ago(20_000) })] }),
  fleet: (s) => taskFleet(s, { over: { answerBackCheck: async () => ({ plan: PLAN }) } }), beside: { doneAsks: { of: async () => null, ready: async () => true } }, ...opts,
});

/** Issue #1734: the task's machine stopped answering, with its run kept there; `work` changes what became of it. */
export const machineAway = async (opts = {}, work = {}) => {
  const item = gh("api", 163), at = ago(42 * MIN);
  const waiting = [waitRow({ jobId: "gh-a1.r1", queue: "pi-jobs@build3", item, project: "api", state: "waiting", bucket: "slot", queuedAt: ago(41 * MIN) })];
  const snapshot = await tasksSnapshot({ parked: [], waiting, over: { away: { rows: [{ name: "build3", at, ageMs: 42 * MIN, away: true, back: null, work: [{ runId: "gh-a1", jobId: "gh-a1.r1", was: true, what: "kept", item, project: "api", keptAt: ago(43 * MIN), by: null, ...work }] }] } } });
  return drawTask(item, { snapshot, ...opts });
};
/** Issue #1734: a task whose run its machine's end cut short, with nothing kept of it. */
export const machineCut = async (opts = {}, work = {}) => {
  const item = gh("api", 163), at = ago(42 * MIN);
  const snapshot = await tasksSnapshot({ parked: [], waiting: [], over: { away: { rows: [{ name: "build3", at, ageMs: 42 * MIN, away: true, back: null, work: [{ runId: "gh-a1", jobId: "gh-a1", was: true, what: "cut", item, project: "api", keptAt: null, by: null, over: true, ...work }] }] } } });
  return drawTask(item, { snapshot, ...opts });
};
/** Issue #1734: a task that waits for the login its model runs on, with two others behind the same one; `over` changes the wait, `ran` the models that ran here. */
export const waitsForLogin = async (over = {}, { ran = ["qwen/qwen3-coder"], over: more = null, logins = null, ...opts } = {}) => {
  const item = gh("api", 163), out = over.why === "login-signed-out";
  const { status, text } = loginsFixture(TASKS_NOW, (s, { row, now }) => { if (out) row("claude-team").state = "reauth-required"; logins?.(s, { row, now }); });
  const wait = { bucket: "check", known: true, connection: "claude-team", host: "mini1", why: "subscription-quota", resetAt: TASKS_NOW + 80 * MIN, dueAt: TASKS_NOW + 5 * MIN, credit: "not-marked", ...over };
  const waiting = [163, 171, 172].map((n) => waitRow({ jobId: `gh-lw${n}`, item: gh("api", n), project: "api", queuedAt: ago(20 * MIN), ...wait }));
  const runs = ran.map((model, i) => ({ jobId: `gh-ok${i}`, provider: "openrouter", model, exitCode: 0, endedAt: new Date(ago((i + 1) * HOUR)).toISOString(), project: "web" }));
  const snapshot = await tasksSnapshot({ parked: [], running: [], waiting, over: { subscriptionAuth: status } });
  return drawTask(item, { snapshot: { ...snapshot, runs: [...runs, ...(snapshot.runs ?? [])], ...more?.(snapshot) }, beside: { loginText: async () => text }, ...opts });
};
const AGENT_FULL = Object.freeze({ why: "agent-limit", connection: undefined, provider: "google-ai-ultra", model: "gemini-4-neon", credit: undefined });
const SIGNED_OUT = Object.freeze({ why: "login-signed-out", resetAt: null, credit: undefined, giveUpAt: TASKS_NOW + 6 * 24 * HOUR });
export const OTHER_AGENT_TASK = Object.freeze({ records: { [gh("api", 77)]: recordOf(gh("api", 77), "api", { runs: [run("gh-7701", { flow: "fix", cause: "answer", outcome: "failed", reason: "agent-tool-refused", agent: "antigravity", settledMicros: 0, planUsed: [{ window: "five-hour", used: 4 }, { window: "seven-day", used: 1 }], workedMs: 16 * MIN, endedAt: ago(HOUR) }), run("gh-7700", { flow: "fix", reason: null, agent: "antigravity", settledMicros: 0, planUsed: [{ window: "five-hour", used: 8 }, { window: "seven-day", used: 2 }], workedMs: 32 * MIN, endedAt: ago(3 * HOUR) })], since: ago(4 * HOUR) }) } });

/** Two pictures a person added to the task that asks (issue #1697), as the store that keeps them says they are. */
export const CAME = Object.freeze([
  { id: `task-${"5".repeat(32)}`, digest: "5".repeat(64), type: "image/png", width: 460, height: 180, bytes: 21_000, says: "Two files from one double click" },
  { id: `task-${"6".repeat(32)}`, digest: "6".repeat(64), type: "image/jpeg", width: 420, height: 200, bytes: 18_000 },
]);
const withPictures = (got, { role = "operator" } = {}) => drawTask(gh("api", 131), { ...only(ASK), role, fleet: (s) => taskFleet(s, { over: { taskPictures: { listOf: async () => got } } }) });
/** What two suppliers wrote and sent, given to the task that asks (issue #1895), and a board whose machines read and keep such things. */
const GIVEN_FILE = Object.freeze({ id: "1".repeat(32), name: "table.png", shown: "table.png", size: 84_000, sha256: "a".repeat(64), type: "image/png", host: "mini1" });
export const GIVEN_THINGS = Object.freeze([
  { id: "a1".repeat(16), at: ago(3 * HOUR), by: "ops", from: "Parcels", text: "We deliver on Saturday too, before noon.", files: [GIVEN_FILE, { ...GIVEN_FILE, id: "2".repeat(32), name: "delivery-days-2027.xlsx", shown: "delivery days 2027.xlsx", size: 18_400, type: "application/octet-stream", host: "build3" }], runs: ["gh-1", "gh-2"], reads: 2 },
  { id: "b2".repeat(16), at: ago(20 * MIN), by: "sam", from: null, text: "The express price is for the Netherlands alone.", files: [], runs: [], reads: 0 },
]);
export const givenTask = async ({ things = GIVEN_THINGS, hosts = ["mini1", "build3"], ask = null, role = "operator", got = null } = {}) => {
  const s = await tasksSnapshot({ parked: [ASK] });
  const rows = hosts.map((name) => ({ ...(s.hostBudgets ?? []).find((h) => h.name === name), name, given: "keeps" }));
  return drawTask(gh("api", 131), { snapshot: { ...s, hostBudgets: rows }, role, fleet: (x) => taskFleet(x, { over: { given: { listOf: async () => got ?? { things, newer: 0 } }, newTask: { givenOf: async () => ({ asks: ask === null ? [] : [ask] }) } } }) });
};
export const TASK_DRAW = Object.freeze({
  // Issue #1895: what a task was given, to who may see it and to everybody else, with a run that did not start, with a machine that is off, the box of a
  // task that was given nothing, and where the store said nothing.
  "task-given.operator": () => givenTask(),
  "task-given.viewer": () => givenTask({ role: "viewer" }),
  "task-given-unstarted.operator": () => givenTask({ ask: { given: "b2".repeat(16), state: "unstarted", why: "busy", automation: { index: 0 } } }),
  "task-given-away.operator": () => givenTask({ hosts: ["mini1"] }),
  "task-given-none.operator": () => givenTask({ things: [] }),
  "task-given-unread.operator": () => givenTask({ got: { error: "timeout" } }),
  // Issue #1697: what came with the task, for who may see it, for everybody else, and where the store said nothing.
  "task-pictures.operator": () => withPictures({ pictures: CAME }),
  "task-pictures.viewer": () => withPictures({ pictures: CAME }, { role: "viewer" }),
  "task-pictures-unread.operator": () => withPictures({ error: "timeout" }),
  "task-waits-plan.operator": () => waitsForLogin(),
  // Issue #1734: a task that asks, to who looks along where the people are known, with the goals it holds up by their day.
  "task-looks.viewer": () => drawTask(gh("api", 131), { ...only(ASK), role: "viewer", beside: { goals: goalsDeps({ ...TASK_GOALS, holds: TASK_GOALS.holds.map((h) => (h.item === gh("api", 131) ? { ...h, id: Q131 } : h)) }), answerers: () => ({ answer: ["ops", "sam"], by: {} }) } }),
  "task-waits-plan.viewer": () => waitsForLogin({}, { role: "viewer" }),
  "task-waits-plan-models.operator": () => waitsForLogin({}, { ran: ["qwen/qwen3-coder", "deepseek/deepseek-v3.2"] }),
  // Issue #1751: only the limit for Fable is full, and why the plan's credit does not help, with the button that does.
  "task-waits-plan-credit.operator": () => waitsForLogin({ trigger: 0, connection: "claude-own", host: "mini2" }, { ran: [], logins: fableFull }),
  // Issue #1843: it began with another agent, whose plan is full: pi does not take it over by itself.
  "task-waits-agent.operator": () => waitsForLogin(AGENT_FULL),
  "task-waits-agent.viewer": () => waitsForLogin(AGENT_FULL, { role: "viewer" }),
  "task-waits-sign-in.operator": () => waitsForLogin(SIGNED_OUT),
  "task-waits-sign-in.viewer": () => waitsForLogin(SIGNED_OUT, { role: "viewer" }),
  "task-planned.operator": () => plannedTask(),
  "task-planned.viewer": () => plannedTask({}, { role: "viewer" }),
  "task-planned-nobody.operator": () => plannedTask({ offers: [] }),
  "task-answered-next.operator": () => answeredTask(),
  "task-answered-next.viewer": () => answeredTask({ role: "viewer" }),
  "task-machine-away.operator": () => machineAway(),
  "task-machine-away.viewer": () => machineAway({ role: "viewer" }),
  "task-machine-cut.operator": () => machineCut(),
  "task-machine-cut.viewer": () => machineCut({ role: "viewer" }),
  "task-follow-stopped.operator": () => followedTask(704),
  "task-follow-stopped.viewer": () => followedTask(704, {}, { role: "viewer" }),
  "task-follow-read-only.operator": () => followedTask(704, {}, { readOnly: true }),
  "task-follow-asked.operator": () => followedTask(704, followUpOf("stopped", "follow-up-cap", { asked: ago(20_000) })),
  "task-follow-person.operator": () => followedTask(704, followUpOf("stopped", "person")),
  "task-follow-taken.operator": () => followedTask(706),
  "task-follow-held.operator": () => followedTask(702),
  "task-follow-shadow.operator": () => followedTask(707, followUpOf("would", null, { try: 1, ran: 0 })),
  "task-follow-question.operator": () => followedTask(704, RED_AND_STUCK, { asked: ASK }),
  "task-follow-question.viewer": () => followedTask(704, RED_AND_STUCK, { asked: ASK, role: "viewer" }),
  "task-run-gone.operator": () => drawTask(gh("web", 415), { ...only(GATE, { unlisted: true, request: undefined }), records: {}, fleet: (s) => taskFleet(s, { checks: { "gh-7b21": { refusal: RUN_GONE_ANSWER, ends: A415, runGone: true, reply: true } }, over: { runById: async () => ({ missing: true }) } }) }),
  "task-question.operator": () => drawTask(gh("api", 131)),
  // Issue #1792: its story with more replies than are kept, with replies a forge kept back, with none of it read, and a long one.
  "task-said-many.operator": () => drawTask(gh("api", 131), { fleet: saidOn({ ...SAID, more: 7, replies: [SAID.replies[0], { by: null, at: SAID.replies[0].at + HOUR, say: "W".repeat(159) }, { by: "renovate[bot]", at: SAID.replies[0].at + 2 * HOUR, say: null }] }) }),
  "task-said-kept-back.operator": () => drawTask(gh("api", 131), { fleet: saidOn({ ...SAID, say: null, replies: null, more: null }) }),
  "task-said-unread.operator": () => drawTask(gh("api", 131), { fleet: saidOn({ unread: true }) }),
  "task-said-long.operator": () => drawTask(gh("api", 131), { fleet: saidOn({ ...SAID, replies: [1, 2, 3, 4, 5].map((n) => ({ by: "sam", at: SAID.replies[0].at + n * HOUR, say: `Reply ${n}.` })) }), records: { ...RECORDS, [gh("api", 131)]: { ...RECORDS[gh("api", 131)], runs: [...[1, 2, 3].map((n) => run(`gh-0${n}aa`, { cause: "answer", endedAt: ago((n + 1) * HOUR) })), run("gh-2f6a", { startedAt: ago(6 * HOUR), endedAt: ago(5 * HOUR), model: "claude-sonnet-5-5" })] } } }),
  "task-question.viewer": () => drawTask(gh("api", 131), { role: "viewer" }),
  "task-question-read-only.operator": () => drawTask(gh("api", 131), { readOnly: true }),
  // Issue #1405: its images, for an operator alone; a viewer reads how many.
  "task-images.operator": () => drawTask(gh("api", 131), WITH_IMAGES),
  "task-images.viewer": () => drawTask(gh("api", 131), { ...WITH_IMAGES, role: "viewer" }),
  "task-approval.operator": () => drawTask(gh("web", 415)),
  // Its automation changed or moved since pi asked: nothing decides it any more, and a person ends it.
  "task-approval-moved.operator": () => drawTask(gh("web", 415), { fleet: (s) => taskFleet(s, { checks: { "gh-7b21": MOVED_CHECK } }) }),
  "task-approval.viewer": () => drawTask(gh("web", 415), { role: "viewer" }),
  "task-draft.operator": () => drawTask(gh("api", 152), { ...only(DRAFTED), drafts: answerer([draftRow()], DRAFT) }),
  "task-draft-open.operator": () => drawTask(gh("api", 152), { ...only(DRAFTED), drafts: answerer([draftRow()], DRAFT), query: "draft=open" }),
  "task-draft.viewer": () => drawTask(gh("api", 152), { ...only(DRAFTED), role: "viewer", drafts: answerer([draftRow()], DRAFT) }),
  "task-no-draft.operator": () => drawTask(gh("api", 152), { ...only(DRAFTED), drafts: answerer([draftRow({ status: "passed", draftExists: false, passReason: "product-decision", category: "product", confidence: 0.88 })]) }),
  "task-cannot-answer.operator": () => drawTask(gh("api", 118), { ...only(STUCK), fleet: (s) => taskFleet(s, { checks: { "gh-5e02": { refusal: "the queue no longer holds gh-5e02's data (forge jobs are kept 31 days), so the reply cannot be built; answer on the forge instead" } }, over: { transcriptTail: async () => ({ length: 41, entries: [{ kind: "tool-call", at: ago(93 * MIN), text: "grep rate limit docs" }, { kind: "tool-call", at: ago(92 * MIN), text: "read docs/limits.md" }, { kind: "assistant", at: ago(90 * MIN), text: "pi: should old keys keep the 120 a minute they have today?" }] }) } }) }),
  "task-answered.operator": async () => drawTask(gh("api", 131), await inLine({ plan: PLAN, ...ROW })),
  "task-approval-answered.operator": async () => drawTask(gh("web", 415), await inLine({ plan: APPROVED, raiseMicros: 8_000_000, ...ROW }, { ...GATE, answering: ANSWER_JOB })),
  "task-answered-chat.operator": async () => drawTask(gh("api", 131), { ...(await inLine({ plan: PLAN })), fleetChat: GIVEN_IN_CHAT }),
  "task-answer-taken.operator": async () => { const s = await tasksSnapshot({ parked: [{ ...ASK, answering: "gh-console-0123456789abcdef" }], running: [{ jobId: "gh-console-0123456789abcdef", queue: "pi-jobs@mini1", startedAt: ago(MIN), host: "mini1", project: "api", kind: "github", target: "acme/api#131", progress: null }] }); return drawTask(gh("api", 131), { snapshot: s, fleet: (x) => taskFleet(x, { over: { answerBackCheck: async () => TAKEN } }) }); },
  "task-answer-held.operator": async () => drawTask(gh("web", 415), { snapshot: await tasksSnapshot({ parked: [{ ...GATE, answering: ANSWER_JOB }], waiting: [waitRow({ jobId: ANSWER_JOB, queue: "pi-jobs@mini2", item: gh("web", 415), project: "web", bucket: "check", why: "subscription-quota", known: true, connection: "claude-max", provider: "anthropic", untilAt: TASKS_NOW + 40 * MIN, dueAt: TASKS_NOW + 40 * MIN, queuedAt: ago(4 * MIN) })] }), fleet: (s) => taskFleet(s, { over: { answerBackCheck: async () => ({ ...TAKEN, answer: { ...TAKEN.answer, what: "approval", target: "acme/web#415", said: APPROVED.said }, raiseMicros: 8_000_000 }) } }) }),
  "task-answer-late.operator": async () => drawTask(gh("web", 415), await inLine({ ...TAKEN, refusal: ANSWER_WITHDRAW_REFUSALS.late, why: "late", answer: { ...TAKEN.answer, what: "approval", target: "acme/web#415", said: APPROVED.said }, raiseMicros: 8_000_000 }, { ...GATE, answering: ANSWER_JOB })),
  "task-forge-reply.operator": async () => drawTask(gh("api", 131), await inLine({ forge: true })),
  "task-answered.viewer": async () => drawTask(gh("api", 131), { ...(await inLine({ plan: PLAN })), role: "viewer" }),
  "task-draft-sent.viewer": async () => drawTask(gh("api", 152), { ...(await inLine({ plan: PLAN }, { ...DRAFTED, answering: ANSWER_JOB })), role: "viewer", drafts: answerer([draftRow({ status: "sent", draftExists: false, sentBy: "ops", sentAt: ago(2 * MIN) })]) }),
  "task-fresh.operator": () => drawTask(gh("api", 90), { ...only(FRESH) }),
  "task-fresh-answered.operator": async () => drawTask(gh("api", 90), await inLine({ plan: { ...PLAN, what: "question", target: "acme/api#90", questionId: Q90, generation: 2, said: { decision: "declined", label: null, words: "keep it in settings until the new page has tests" } }, ...ROW }, { ...FRESH, answering: ANSWER_JOB })),
  "task-working.operator": () => drawTask(gh("web", 520)),
  "task-working.viewer": () => drawTask(gh("web", 520), { role: "viewer" }),
  "task-closed-working.operator": async () => { const s = await tasksSnapshot({ parked: [] }); const cards = { ...s.work.cards, work: s.work.cards.work.map((c) => (c.item === gh("web", 520) ? { ...c, type: "issue", itemState: "closed" } : c)) }; return drawTask(gh("web", 520), { snapshot: { ...s, work: { ...s.work, cards } } }); },
  "task-dropped.operator": () => drawTask(gh("api", 77), { records: { [gh("api", 77)]: recordOf(gh("api", 77), "api", { runs: [run("gh-7700", { flow: "fix", outcome: "policy", reason: "item-closed", settledMicros: 0, endedAt: ago(26 * HOUR) })], itemState: "closed", closedAt: ago(27 * HOUR), since: ago(26 * HOUR) }) } }),
  "task-in-line.operator": () => drawTask(gh("ops", 12)),
  "task-setup.operator": () => drawTask(gh("billing", 260)),
  // Issue #1699: about when it is done: after an answer, by itself, later than usual, and once a person merges it; with the day its roadmap has for it.
  "task-when.operator": () => timed(gh("api", 131), {}),
  "task-when.viewer": () => timed(gh("api", 131), {}, { role: "viewer" }),
  "task-when-goes.operator": () => timed(gh("web", 520), { worked: 40 * MIN }, { beside: { roadmap: { placeOf: async () => ({ lane: "now", forecast: { start: "2026-10-10", days: 3 } }) } } }),
  "task-when-late.operator": () => timed(gh("web", 520), LATE),
  "task-when-late.viewer": () => timed(gh("web", 520), LATE, { role: "viewer" }),
  "task-review.operator": () => drawTask(gh("web", 521)),
  "task-ready.operator": () => drawTask(gh("web", 516)),
  "task-done.operator": () => drawTask(gh("api", 157)),
  // Issue #1778: another agent worked on it, so a person may let pi go on.
  "task-other-agent.operator": () => drawTask(gh("api", 77), OTHER_AGENT_TASK),
  "task-other-agent.viewer": () => drawTask(gh("api", 77), { ...OTHER_AGENT_TASK, role: "viewer" }),
  "task-unknown.operator": () => drawTask(gh("web", 1)),
  "task-unread.operator": async () => { const s = await tasksSnapshot({ parked: [], partial: true, over: { parkedUnreachable: "timeout" } }); return drawTask(gh("api", 131), { snapshot: s, records: "unread", fleet: (x) => taskFleet(x, { titles: null }) }); },
  "task-long.operator": () => drawTask(LONG_ITEM, { parked: [longParked], records: {}, fleet: (s) => taskFleet(s, { titles: { [LONG_ITEM]: "W".repeat(200) }, texts: { [Q131]: { text: LONG.repeat(4), request: { ...ASK_TEXT.request, summary: LONG.repeat(3), recommendation: { choice: "per-key", sure: "unsure", why: LONG, change: LONG }, effects: { "per-key": LONG, "per-account": LONG }, blocks: [{ ref: `${LONG_ITEM.slice(7)}`, kind: "issue", why: LONG }], details: [{ title: "W".repeat(60), body: `${LONG}\n${LONG}` }], links: [link("W".repeat(60), `https://github.com/acme/${LONG}`)] } } }, over: { questionChoices: async () => ({ choices: { [Q131]: [{ key: "per-key", label: "W".repeat(40) }, { key: "per-account", label: "Per account" }] }, words: {} }) } }) }),
});
export const TASK_PAGE_STATES = Object.freeze(Object.keys(TASK_DRAW));
