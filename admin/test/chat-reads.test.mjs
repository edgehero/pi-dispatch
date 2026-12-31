import { grantDigestOf } from "../src/grant-digest.mjs";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { CHAT_RECORD_MAX_BYTES, CHAT_MESSAGE_MAX_BYTES } from "../../image/runner/src/fleet-chat.mjs";
import { REQUEST_TIMEOUT_MS, RESPONSE_MAX_BYTES } from "@edgehero/pi-dispatch/console-client";
import { CHAT_IN_KEY, CHAT_OUT_PREFIX, CHAT_TURN_PREFIX } from "@edgehero/pi-dispatch/fleet-chat-relay";
import { PAGE_VIEW_GRACE_MS } from "../src/console/page-deadline.mjs";
import { loadPageData, renderPage, PAGES, pageOfPath, parsePageQuery } from "../src/console/pages.mjs";
import { createFleetReader, normalizeTriggerForDisplay, readParkedRuns } from "../src/read-model.mjs";
import { keyedRedis } from "./helpers/fleet-reader-fakes.mjs";
import { nextHealthState } from "@edgehero/pi-dispatch/health-state";
import { makeHealthReads } from "../src/health-view.mjs";
import { goalsDeps } from "./helpers/goal-reads.mjs";
import { faultOf, faultSnapshot } from "./helpers/fault-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ageText } from "../src/console/panels/common.mjs";
import { CHAT_OUTSIDE_NOTE, CHAT_TOOLS, FLEET_CHAT_INSTRUCTIONS, holdsOutsideText, makeChatService } from "../src/chat-service.mjs";
import { sharedProjectReads } from "../src/project-view.mjs";
import {
  CHAT_DEADLINE_UNREAD, CHAT_READ_DEADLINE_MS, readDeadline,
  CHAT_AUTOMATION_SECTIONS, CHAT_OPERATORS_ONLY, CHAT_PAGE_TEXT_MAX, CHAT_READ_CUT, CHAT_READ_MAX_BYTES, automationForChat, blockRefOf, chatRoleOf, finishAnswer,
  fitAnswer, fleetForChat, holdsUpOf, pageForChat, pageTextOf, parkedForChat, projectsForChat, roadmapsForChat, spendForChat,
} from "../src/chat-reads.mjs";

// Issue #1292, part 2: the fleet chat reads every section of the console, each through the section's own page read for
// the asking person's role (`loadPageData`), so an operator's answer holds what the operator's page holds, a viewer's what
// the viewer's page holds, and an agent's session the agent's copy; no key in any answer; outside text marked; every
// answer within its bound. The pages' real reads and renderers over fake readers, at a fixed instant.

const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);
const H = 3_600_000;
const QA = "a".repeat(64);
const QB = "b".repeat(64);
const QC = "c".repeat(64);
// Token-like values planted where a person or a run could put one: none may reach any answer.
const TOKENS = {
  trigger: `ghp_${"t".repeat(36)}`,
  held: `ghp_${"h".repeat(36)}`,
  project: `ghp_${"p".repeat(36)}`,
  resident: `ghp_${"r".repeat(36)}`,
  audit: `ghp_${"u".repeat(36)}`,
  list: `ghp_${"l".repeat(36)}`,
  words: `sk-ant-${"w".repeat(30)}`,
};

function snapshot({ parked = null } = {}) {
  return {
    readAt: NOW,
    projects: { projects: [{ id: "web", name: "Web app", members: ["github:acme/web"], roadmap: { mode: "keep" } }, { id: "api", name: `API ${TOKENS.project}`, members: ["github:acme/api", "/srv/api-docs"] }] },
    parked: parked ?? [
      { target: "acme/web#12", kind: "github", jobId: "gh-q1", project: "web", parkedAt: NOW - 3 * H, ageMs: 3 * H, answered: false, chainCount: 0, question: { id: QA, state: "open", mode: "resume", options: "text", cue: "input", cueWords: "Awaiting input", askCount: 1 }, request: { priority: "blocking", blocks: 2, choices: 0, details: 0, links: 0 }, pendingScan: { jobId: null } },
      { target: "acme/api#5", kind: "github", jobId: "gh-a1", project: "api", parkedAt: NOW - 5 * H, ageMs: 5 * H, answered: false, chainCount: 0, reason: "awaiting-approval", approval: { requestId: QB, action: "deploy" }, request: { priority: "high", blocks: 1, choices: 1, details: 0, links: 0 }, pendingScan: { jobId: null } },
      { target: null, kind: null, jobId: null, resident: "triage", project: null, parkedAt: NOW - 6 * H, ageMs: 6 * H, answered: false, chainCount: null, question: { id: QC, state: "open", mode: "page", options: "choice", choiceKeys: ["yes", "no"], askCount: 1, generation: 1, cueWords: "Awaiting input" } },
    ],
    roadmapsWaiting: { rows: [{ project: "web", requests: 1, proposal: false, goals: false, at: NOW - 3 * H }] },
    triggers: { triggers: [{ index: 0, type: "cron", id: "nightly", pattern: "0 3 * * *", flow: "triage", task: `use ${TOKENS.trigger}` }, { index: 1, type: "label", forge: "github", flow: "fix", mergeGrant: { mode: "shadow" } }] },
    schedulerStalls: { nightly: 2 },
    schedulerStallMax: 3,
    schedulers: [{ key: "nightly", pattern: "0 3 * * *", next: NOW + H }],
    held: { rows: [{ jobId: "gh-h1", target: "acme/web#7", label: `waits for ${TOKENS.held}`, waitedMs: 60_000, checks: 3 }], more: 0, truncated: false },
    queue: { pausedState: false, counts: { waiting: 1 }, workers: 2 },
    queueCounts: [{ queue: "pi-jobs", paused: false, counts: { waiting: 1, delayed: 0 } }],
    queueErrors: {},
    hostBudgets: [{ name: "mini1", version: "5.6.0", concurrency: "2" }],
    hostsReadAt: NOW,
    doctor: { hosts: [{ name: "mini1", at: NOW, counts: { ok: 3, warn: 1, fail: 1 }, checks: [{ id: "valkey.reach", level: "fail", label: "x" }, { id: "disk.free", level: "warn" }, { id: "fine", level: "ok" }] }] },
    residents: { state: "read", rows: [{ name: "triage", entry: { purpose: "Triage", env: { TOKEN: TOKENS.resident } }, status: null }] },
    waiting: { rows: [{ jobId: "gh-w1", queue: "pi-jobs", project: "web", state: "waiting" }], truncated: false },
  };
}

const roadmapRead = (project) => ({
  current: { id: "0123456789abcdef", at: "2026-12-09T10:00:00Z", roadmap: { version: 1, project, lanes: { now: ["github:acme/web#12"], next: ["github:acme/web#20", "github:acme/web#40"], later: ["github:acme/web#30"], notPlanned: [] }, why: {}, forecast: {}, dependsOn: { "github:acme/web#40": ["github:acme/web#12"] } } },
  proposal: { basis: "0123456789abcdef", at: "2026-12-09T09:00:00Z", roadmap: null, changes: [], requests: [{ kind: "into-now", ref: "github:acme/web#20", from: "next", to: "now" }] },
  pins: { "github:acme/web#12": "now" },
  last: null,
  log: [],
  facts: { at: "2026-12-09T10:00:00Z", cut: false, repos: [], items: [{ ref: "github:acme/web#20", member: "github:acme/web", kind: "issue", blockedBy: ["github:acme/web#12"], blocks: [] }] },
});

function fixture({ parked = null, audit = null, big = false } = {}) {
  const fleet = {
    snapshot: async () => structuredClone(snapshot({ parked })),
    parkedCount: async () => 3,
    questionChoices: async () => ({ choices: { [QC]: [{ key: "yes", label: "Yes, ship it" }, { key: "no", label: "No" }] }, words: { [QC]: { text: `Should I ship the release? ${TOKENS.words}`, item: "github:acme/web#30" } } }),
    approvalChoices: async () => ({ choices: { [QB]: [{ key: "later", label: "Later", effect: "waits a day" }] } }),
    requestBlocks: async () => ({ blocks: { [QA]: [{ ref: "#30", kind: "item", why: "the release needs this first" }] } }),
    residentQuestionItems: async () => ({ items: { [QC]: "github:acme/web#30" } }),
    roadmap: {
      readAll: async (ids) => ({ rows: ids.map((p) => ({ project: p, read: roadmapRead(p) })) }),
      waiting: async (ids) => ({ rows: ids.map((p) => ({ project: p, requests: 1, proposal: false, goals: false, at: "2026-12-09T09:00:00Z" })) }),
      nowOf: async (ids) => ({ rows: ids.map((p) => ({ project: p, now: ["github:acme/web#12"], at: "2026-12-09T10:00:00Z" })) }),
      lists: {
        all: async () => ({ lists: [{ id: "launch", list: { id: "launch", name: `Launch ${TOKENS.list}`, projects: ["web", "api"], goals: "Ship by Friday", nowLimit: 2 }, current: { id: "0123456789abcdef", roadmap: { lanes: { now: ["github:acme/web#12"], next: [], later: [], notPlanned: [] } } } }] }),
        read: async (id) => (id === "launch" ? { list: { id, name: "Launch", projects: ["web", "api"], goals: "Ship by Friday" }, current: { id: "0123456789abcdef", roadmap: { lanes: { now: ["github:acme/web#12"], next: [], later: [], notPlanned: [] } } }, pins: {}, log: [], facts: { items: [{ ref: "github:acme/web#12", project: "web", kind: "issue" }] } } : { list: null }),
      },
    },
    mergeGate: { stopOf: async () => ({ row: null }), journal: async () => ({ decisions: [{ at: "2026-12-09T10:00:00Z", outcome: "would-merge", runId: "gh-9", reason: "shadow" }], counts: { "would-merge": 1 }, total: 1 }) },
  };
  const insights = async (window, opts) => ({
    window,
    view: opts.view,
    budget: { day: { reserved: 1, cap: 5, state: "ok" }, scoped: [{ scope: "github:acme/web", day: { used: 1, cap: 3, state: "ok" } }] },
    settings: { maxCostMicros: 2_000_000 },
    fold: { window: { fromMs: NOW - 30 * 24 * H, toMs: NOW, days: 30 }, byFlow: [{ flow: "fix", flowKey: "fix", runs: 2, tokens: 10, cost: { usd: 0.5, class: "metered", floor: false } }], byModel: [{ provider: "ollama", model: "qwen3:8b", runs: 2, cost: { usd: 0.5, class: "metered" } }], byProject: [{ project: "web", runs: 2 }] },
    allocation: { window: "month", projects: [{ id: "web", allocationMicros: 5_000_000, spentMicros: 1_000_000 }], state: { jobId: "gh-plan", reason: "the plan's own words" } },
    capacity: { hosts: [{ name: "mini1", busyPermille: 300 }] },
  });
  const auditRows = audit ?? [{ seq: 4, at: "2026-12-09T10:00:00Z", actor: { name: "rob", role: "operator" }, action: "trigger-edit", target: `triggers.json with ${TOKENS.audit}`, outcome: "ok" }];
  const pageDeps = {
    fleet,
    now: () => NOW,
    env: {},
    paths: {},
    roadmap: fleet.roadmap,
    mergeGate: fleet.mergeGate,
    insights,
    projectView: async (id) => ({ id, state: "ready", spend: { window: "month", usedMicros: id === "web" ? 1_500_000 : 0, settledMicros: 1_000_000, heldMicros: 500_000, shareMicros: 4_000_000, heldIncomplete: false }, historyIncomplete: false, bundle: null }),
    audit: async ({ limit } = {}) => ({ rows: auditRows.slice(0, limit ?? 50), next: null, positions: auditRows.map((_, i) => `2026-12:${i + 1}`) }),
    auditVerify: async () => ({ ok: true, checkedAt: NOW }),
    ...(big ? { big } : {}),
  };
  return { pages: { loadPageData, renderPage, PAGES, pageOfPath, parsePageQuery }, pageDeps, fleet, readOnly: () => false, starters: { galleryView: () => ({ builtins: [], applied: [] }) } };
}

/** What `role`'s own page at `path` shows, as text. */
async function pageText(path, role, d = fixture()) {
  const at = pageOfPath(new URL(path, "http://x").pathname, new URL(path, "http://x").searchParams);
  const q = parsePageQuery(at.name, at.searchParams).query;
  const data = await loadPageData(at.name, q, d.pageDeps, { role, readOnly: false });
  return pageTextOf((await renderPage(at.name, { data, session: { role, name: "rob" }, query: q, readOnly: false })).html, 1e9).text;
}

// ── Parked ──────────────────────────────────────────────────────────────────────────────────────────────────────────

test("dispatch_parked: Needs you's own order and facts, the same as the viewer's page, and the operator's page the same for an operator", async () => {
  for (const role of ["viewer", "operator"]) {
    const answer = await parkedForChat({}, fixture(), { role });
    const text = await pageText("/parked", role);
    assert.equal(answer.read, true);
    assert.deepEqual(answer.items.map((i) => i.run ?? i.resident), ["gh-q1", "gh-a1", "triage"], role);
    // The page's rows in the same order, each naming its item or who asks, how many tasks it holds up and how long it has waited.
    const order = answer.items.map((i) => text.indexOf(`${i.item && i.kind !== "resident" ? `, ${i.item.split("/")[1]}` : i.resident} `));
    assert.ok(order.every((at, n) => at >= 0 && (n === 0 || at > order[n - 1])), `${role}: the page lists them in the answer's order: ${order}`);
    for (const [n, item] of answer.items.entries()) {
      const row = text.slice(order[n], order[n + 1] ?? text.length);
      assert.match(row, new RegExp(` ${ageText(item.waitedMs).split(" ")[0]} ago`), role);
      assert.ok(item.blocks === 0 || row.includes(`holds up ${item.blocks} task`), `${role}: ${row}`);
    }
    assert.deepEqual(answer.items.map((i) => [i.kind, i.priority, i.blocks]), [["question", "blocking", 2], ["approval", "high", 1], ["resident", "normal", 0]]);
    assert.deepEqual(answer.items.map((i) => i.page), ["/run?id=gh-q1", "/run?id=gh-a1", "/automation/residents/triage"]);
    assert.deepEqual(answer.items[1].approval, { action: "deploy" });
    assert.deepEqual(answer.roadmaps, [{ project: "web", requests: 1, proposal: false, goals: false, page: "/projects/web/roadmap" }]);
    // Issue #1242: how many of its requests a member of its council flagged, a count alone, for every role.
    const d = fixture();
    const was = await d.pageDeps.fleet.snapshot();
    d.pageDeps.fleet.snapshot = async () => ({ ...structuredClone(was), roadmapsWaiting: { rows: [{ ...was.roadmapsWaiting.rows[0], flagged: 1 }] } });
    assert.equal((await parkedForChat({}, d, { role })).roadmaps[0].flagged, 1);
    assert.match(text, /One change on web's roadmap waits for (?:you|a person) web \(\/parked\?pick=\w+#need\)/, `${role}: the roadmap that waits is a row of the same list`);
  }
});

test("dispatch_parked: what its project's council made of a request and whether it has it now, in closed words for every role; councils not read are said", async () => {
  const [voting, came] = [{ id: "c".repeat(64), state: "voting", outcomes: [], at: NOW - 60_000, startedAt: NOW - 30_000, deadlineAt: NOW + H }, { state: "finished", outcomes: ["split", "unsure"], lean: "ship-it", members: [{ role: "risk", model: "a/b" }] }].map((council, i) => ({ ...snapshot().parked[i], council }));
  for (const role of ["viewer", "operator", "agent"]) {
    const answer = await parkedForChat({}, fixture({ parked: [voting, came] }), { role });
    assert.deepEqual(answer.items.map((i) => [i.run, i.council]), [["gh-q1", { state: "voting", outcomes: [], hasIt: true }], ["gh-a1", { state: "finished", outcomes: ["split", "unsure"], hasIt: false }]], role);
    assert.ok(!JSON.stringify(answer).includes("ship-it"));
    assert.equal(Object.hasOwn(answer, "councilsUnread"), false);
  }
  const d = fixture({ parked: [came] });
  const read = d.fleet.snapshot;
  d.fleet.snapshot = async () => ({ ...(await read()), councilsUnreachable: true });
  assert.equal((await parkedForChat({}, d, { role: "viewer" })).councilsUnread, true);
  assert.equal(Object.hasOwn((await parkedForChat({}, fixture(), { role: "viewer" })).items[0], "council"), false, "and nothing where a project has no council");
});

test("dispatch_parked: how many tasks wait for a fault is a count only where the waiting jobs were read whole", async () => {
  const held = faultSnapshot({ faults: [faultOf({ runs: [], tries: [] })], waiting: [] });
  const waits = async (waiting) => {
    const d = fixture(), read = d.fleet.snapshot;
    d.fleet.snapshot = async () => ({ ...(await read()), faults: held.faults, waiting });
    const [{ waits, waitsAtLeast }] = (await parkedForChat({}, d, { role: "viewer" })).faults;
    return [waits, waitsAtLeast];
  };
  assert.deepEqual(await waits({ rows: [], truncated: false }), [0, undefined]);
  for (const waiting of [{ unreachable: true }, { rows: [], truncated: true }, { rows: [], queuesShort: true }]) assert.deepEqual(await waits(waiting), [null, undefined], JSON.stringify(waiting));
  const some = faultSnapshot().waiting;
  assert.equal((await waits({ ...some, truncated: true }))[1], true);
  assert.ok((await waits({ ...some, truncated: true }))[0] > 0);
});

test("dispatch_parked: a question a flow asked again waits since it opened, before an approval that parked after that; its parkedAt stays its run's", async () => {
  // Issue #1461: opened two days ago and asked again by gh-q4 ten minutes ago (`readParkedRuns`' `waitingSince`).
  const [question, approval] = snapshot().parked;
  const again = { ...question, jobId: "gh-q4", parkedAt: NOW - 600_000, waitingSince: NOW - 48 * H, ageMs: 48 * H, request: { priority: "normal", blocks: 0, choices: 0, details: 0, links: 0 } };
  const parked = [{ ...approval, request: { ...approval.request, priority: "normal" } }, again];
  for (const role of ["viewer", "operator", "agent"]) {
    const answer = await parkedForChat({}, fixture({ parked }), { role });
    assert.deepEqual(answer.items.map((i) => [i.run, i.parkedAt, i.waitedMs]), [["gh-q4", NOW - 600_000, 48 * H], ["gh-a1", NOW - 5 * H, 5 * H]], role);
  }
});

test("dispatch_parked: an operator reads what the operator's page shows of a resident's question and a request's choices, and what each says it blocks, all as text from outside; a viewer and an agent read none of it", async () => {
  const operator = await parkedForChat({}, fixture(), { role: "operator" });
  const text = await pageText("/parked", "operator");
  const [q, a, r] = operator.items;
  assert.equal(r.text, `Should I ship the release? ${TOKENS.words}`);
  assert.ok(text.includes("Should I ship the release?"), "the operator's page shows the resident's words");
  assert.deepEqual(r.choices.map((c) => c.text), ["Yes, ship it", "No"]);
  assert.deepEqual(a.choices, [{ key: "later", text: "Later", effect: "waits a day" }]);
  assert.deepEqual(q.blocking, [{ ref: "#30", kind: "item", roadmapRef: "github:acme/web#30", text: "the release needs this first" }]);
  assert.equal(holdsOutsideText(operator), true, "an operator's answer holds text from outside");
  for (const role of ["viewer", "agent"]) {
    const answer = await parkedForChat({}, fixture(), { role });
    for (const item of answer.items) for (const key of ["text", "choices", "blocking"]) assert.equal(item[key], undefined, `${role}: ${key}`);
    assert.equal(holdsOutsideText(answer), false, `${role}: nothing from outside`);
  }
});

test("dispatch_parked: the roadmap items each one holds up: itself, what the forge says it blocks, what the flow says depends on it, and for an operator what its request names", async () => {
  const viewer = await parkedForChat({}, fixture(), { role: "viewer" });
  assert.deepEqual(viewer.items[0].holdsUp, [
    { project: "web", ref: "github:acme/web#12", lane: "now", how: "itself" },
    { project: "web", ref: "github:acme/web#20", lane: "next", how: "blocked" },
    { project: "web", ref: "github:acme/web#40", lane: "next", how: "depends" },
  ]);
  assert.deepEqual(viewer.items[1].holdsUp, [], "an item on no roadmap holds none up");
  assert.deepEqual(viewer.items[2].holdsUp, [], "a resident's question's item is an operator's to read");
  const operator = await parkedForChat({}, fixture(), { role: "operator" });
  assert.deepEqual(operator.items[0].holdsUp.at(-1), { project: "web", ref: "github:acme/web#30", lane: "later", how: "named" });
  assert.deepEqual(operator.items[2].holdsUp, [{ project: "web", ref: "github:acme/web#30", lane: "later", how: "itself" }]);
  // The pure parts.
  assert.equal(blockRefOf("#30", "github", "github:acme/web"), "github:acme/web#30");
  assert.equal(blockRefOf("acme/api#4", "github", "github:acme/web"), "github:acme/api#4");
  assert.equal(blockRefOf("https://github.com/acme/web/pull/9", "github", "github:acme/web"), "github:acme/web#9");
  assert.equal(blockRefOf("https://gitlab.example/g/app/-/merge_requests/3", "gitlab", "gitlab:g/app"), "gitlab:g/app!3");
  assert.equal(blockRefOf("https://github.com/acme/web/actions/runs/1", "github", "github:acme/web"), null);
  assert.equal(holdsUpOf([{ project: "web", roadmap: null }]).size, 0);
});

test("dispatch_parked: an agent's session reads the agent's copy of Parked (its load is the agent projection): runs, projects, items, priority and counts, and no question, which the copy drops", async () => {
  const d = fixture();
  const answer = await parkedForChat({}, d, { role: "agent" });
  const data = await loadPageData("parked", {}, d.pageDeps, { role: "agent" });
  assert.deepEqual(answer.items.map((i) => [i.run, i.project, i.item, i.priority, i.blocks, i.waitedMs]), data.snapshot.parked.map((p) => [p.jobId ?? null, p.project ?? null, p.target ?? null, p.request?.priority ?? "normal", p.request?.blocks ?? 0, p.ageMs]));
  assert.equal(data.snapshot.parked[0].request.priority, "blocking", "the agent's copy keeps a request's priority");
  assert.equal(data.snapshot.parked[0].question, undefined);
  assert.equal(answer.items[0].ask, undefined, "the agent's copy drops a parked row's question whole, so the read names none");
  assert.deepEqual((await parkedForChat({}, d, { role: "viewer" })).items[0].ask, { state: "open", mode: "resume", options: "text", cue: "input", times: 1, expiresAt: null });
  assert.equal(chatRoleOf("fleet-chat"), "viewer", "a role the reads do not know reads as a viewer");
});

test("dispatch_parked: a read that failed is said, never an empty inbox", async () => {
  const d = fixture();
  d.pageDeps.fleet = { ...d.fleet, snapshot: async () => ({ ...snapshot(), parked: [], parkedUnreachable: "the runs could not be read" }) };
  assert.deepEqual(await parkedForChat({}, d, { role: "viewer" }), { read: false, unread: "the parked runs could not be read", page: "/parked" });
  assert.deepEqual(await parkedForChat({}, { ...d, pages: null }, { role: "viewer" }), { unavailable: "this console hands the Assistant no page reads" });
});

test("issue #1356: the fleet reader's requestTexts, an operator's read of the words Needs you draws: this ask's alone, forty of each kind at most (a lane of the board, drawn whole), kept ten seconds, never thrown", async () => {
  const QN = "d".repeat(64);
  const QE = "e".repeat(64);
  const question = (id, request) => JSON.stringify({ version: 1, id, state: "open", mode: "resume", kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, flow: "fix", key: "k", cue: "input", options: "free-text", generation: 1, askCount: 1, askedRunId: "gh-q1", askedAt: NOW - H, firstAskedAt: NOW - H, expiresAt: NOW + 30 * 24 * H, runs: ["gh-q1"], text: "Which limit?", continueJobJson: "{}", sessionKey: "s", host: "mini1", request });
  const keys = {
    [`run:question:q:${QA}`]: question(QA, { askedRunId: "gh-q1", priority: "blocking", summary: "The export limit is 60 a minute." }),
    // Fields an earlier ask left behind are not this ask's (`questionRequestOf`): its words stay, its request does not.
    [`run:question:q:${QN}`]: question(QN, { askedRunId: "gh-older", summary: "old" }),
    [`run:approval:request:${QB}`]: JSON.stringify({ version: 1, state: "pending", requestId: QB, runId: "gh-a1", kind: "github", repo: "acme/api", target: { type: "issue", number: 5 }, action: "deploy", toolCallId: "t1", configDigest: "c1", sessionKey: "s1", host: "mini1", createdAt: NOW - H, summary: "Ship 2.4 to production.", request: { recommendation: { choice: "approve", sure: "likely", why: "tests pass" } } }),
    [`run:approval:request:${QE}`]: JSON.stringify({ version: 1, state: "pending", requestId: QE, runId: "gh-a2", kind: "github", repo: "acme/api", target: { type: "issue", number: 6 }, action: "deploy", toolCallId: "t2", configDigest: "c1", sessionKey: "s2", host: "mini1", createdAt: NOW - H, expiresAt: NOW + 3 * H }),
  };
  let clock = NOW;
  let reads = 0;
  const reader = (redis) => createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1356" }, { makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => clock, readOnly: true });
  const base = keyedRedis(keys);
  const fleet = reader({ ...base, async eval() { return null; }, async mget(...a) { reads += 1; return base.mget(...a); }, async get(key) { reads += 1; return base.get(key); } });
  try {
    const got = await fleet.requestTexts({ questions: [QA, QN, "not-an-id", QC], approvals: [QB, QE] });
    assert.deepEqual(got, { texts: { [QE]: { expiresAt: NOW + 3 * H }, [QA]: { text: "Which limit?", request: { priority: "blocking", summary: "The export limit is 60 a minute." } }, [QN]: { text: "Which limit?" }, [QB]: { summary: "Ship 2.4 to production.", request: { recommendation: { choice: "approve", sure: "likely", why: "tests pass" } }, expiresAt: null } } }, "an approval's end is its own record's, null where it has no deadline (#1357)");
    const once = reads;
    assert.deepEqual(await fleet.requestTexts({ questions: [QA, QN, QC], approvals: [QB, QE] }), got, "kept");
    assert.equal(reads, once, "a second load within ten seconds reads nothing again, a question's or an approval's");
    clock += 10_000;
    await fleet.requestTexts({ questions: [QA] });
    assert.ok(reads > once, "and reads again after them");
    assert.deepEqual(await fleet.requestTexts({}), { texts: {} });
  } finally {
    await fleet.dispose();
  }
  const many = Array.from({ length: 45 }, (_, i) => String(10 + i).repeat(32));
  let asked = null;
  let gets = 0;
  const counting = reader({ ...keyedRedis({}), async eval() { return null; }, async mget(...a) { asked = a.flat().length; return a.flat().map(() => null); }, async get() { gets += 1; return null; } });
  try {
    assert.deepEqual(await counting.requestTexts({ questions: many, approvals: many }), { texts: {} });
    assert.equal(asked, 40, "forty questions at most");
    assert.equal(gets, 40, "forty approvals at most");
  } finally {
    await counting.dispose();
  }
  const down = { ...keyedRedis(keys), async eval() { return null; }, async mget() { throw new Error("ECONNREFUSED"); } };
  const blind = reader(down);
  try {
    assert.deepEqual(await blind.requestTexts({ questions: [QA] }), { unreachable: true });
  } finally {
    await blind.dispose();
  }
  // The approval store answers a failure as `{ error }`, never a throw: unread, and not kept as "no record".
  let failing = true;
  const flaky = { ...keyedRedis(keys), async eval() { return null; }, async get(key) { if (failing) throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); return keyedRedis(keys).get(key); } };
  const shaky = reader(flaky);
  try {
    assert.deepEqual(await shaky.requestTexts({ approvals: [QB] }), { unreachable: true });
    // One store down leaves the other's words: the questions read, the approvals named as not read.
    const mixed = await shaky.requestTexts({ questions: [QA], approvals: [QB] });
    assert.deepEqual([Object.keys(mixed.texts), mixed.partial], [[QA], ["approvals"]]);
    failing = false;
    assert.equal((await shaky.requestTexts({ approvals: [QB] })).texts[QB].summary, "Ship 2.4 to production.", "read again at once, nothing kept from the failure");
  } finally {
    await shaky.dispose();
  }
});

test("the fleet reader's requestBlocks: what each open request says it blocks, this ask's alone, from the question and approval stores; readParkedRuns carries the record's priority and counts", async () => {
  const QN = "d".repeat(64);
  const question = (id, request) => JSON.stringify({ version: 1, id, state: "open", mode: "resume", kind: "github", repo: "acme/web", target: { type: "issue", number: 12 }, flow: "fix", key: "k", cue: "input", options: "free-text", generation: 1, askCount: 1, askedRunId: "gh-q1", askedAt: NOW - H, firstAskedAt: NOW - H, expiresAt: NOW + 30 * 24 * H, runs: ["gh-q1"], text: "PRIVATE", continueJobJson: "{}", sessionKey: "s", host: "mini1", request });
  const keys = {
    [`run:question:q:${QA}`]: question(QA, { askedRunId: "gh-q1", priority: "blocking", blocks: [{ ref: "#30", why: "the release needs it", kind: "item" }] }),
    // Fields an earlier ask left behind are not this ask's (`questionRequestOf`).
    [`run:question:q:${QN}`]: question(QN, { askedRunId: "gh-older", blocks: [{ ref: "#31", why: "old", kind: "item" }] }),
    [`run:approval:request:${QB}`]: JSON.stringify({ version: 1, state: "pending", requestId: QB, runId: "gh-a1", kind: "github", repo: "acme/api", target: { type: "issue", number: 5 }, action: "deploy", toolCallId: "t1", configDigest: "c1", sessionKey: "s1", host: "mini1", createdAt: NOW - H, request: { blocks: [{ ref: "#7", why: "ships after", kind: "item" }] } }),
  };
  const reader = (redis) => createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1292" }, { makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => NOW, readOnly: true });
  const fleet = reader({ ...keyedRedis(keys), async eval() { return null; } });
  try {
    assert.deepEqual(await fleet.requestBlocks({ questions: [QA, QN, "not-an-id"], approvals: [QB] }), { blocks: { [QA]: [{ ref: "#30", kind: "item", why: "the release needs it" }], [QB]: [{ ref: "#7", kind: "item", why: "ships after" }] } });
    assert.deepEqual(await fleet.requestBlocks({}), { blocks: {} });
  } finally {
    await fleet.dispose();
  }
  const down = { ...keyedRedis(keys), async eval() { return null; }, async mget() { throw new Error("ECONNREFUSED"); } };
  const blind = reader(down);
  try {
    assert.deepEqual(await blind.requestBlocks({ questions: [QA] }), { unreachable: true });
  } finally {
    await blind.dispose();
  }
  const record = { jobId: "gh-q9", kind: "github", target: "acme/web#9", outcome: "completed", reason: "awaiting-input", endedAt: new Date(NOW - H).toISOString() };
  const [withRequest] = readParkedRuns({ runs: [{ ...record, request: { priority: "high", blocks: 3, choices: 0, details: 1, links: 0 } }], now: NOW, unansweredOnly: true });
  assert.deepEqual(withRequest.request, { priority: "high", blocks: 3, choices: 0, details: 1, links: 0 });
  const [without] = readParkedRuns({ runs: [record], now: NOW, unansweredOnly: true });
  assert.equal("request" in without, false, "a row of an older runner is as it was");
  const [broken] = readParkedRuns({ runs: [{ ...record, request: { priority: "urgent", blocks: 1 } }], now: NOW, unansweredOnly: true });
  assert.equal("request" in broken, false, "a request outside the record's shape is none");
});

// ── Projects, roadmaps and lists ────────────────────────────────────────────────────────────────────────────────────

test("dispatch_projects: the Projects page's rows (members, parked, in line) and each project's spend against its share, from its own page's read", async () => {
  const answer = await projectsForChat({}, fixture(), { role: "viewer" });
  const text = await pageText("/projects", "viewer");
  assert.deepEqual(answer.projects.map((p) => [p.id, p.members.length, p.parked, p.inLine]), [["web", 1, 1, 1], ["api", 2, 1, 0]]);
  // `parked` is the project's parked runs; the page's line counts everything that needs a person there (#1363), web's roadmap request with them.
  const roadmaps = { web: 1, api: 0 };
  for (const p of answer.projects) assert.match(text, new RegExp(`${p.id} \\(/projects/${p.id}\\)[^\\n]*\\| ${p.parked + roadmaps[p.id]} \\(/parked\\?project=${p.id}\\)`), p.id);
  assert.equal(answer.projects[0].name, "Web app");
  assert.deepEqual(answer.projects[0].spend, { window: "month", usedMicros: 1_500_000, settledMicros: 1_000_000, heldMicros: 500_000, shareMicros: 4_000_000, incomplete: false });
  assert.deepEqual(answer.projects[0].now, ["github:acme/web#12"]);
  assert.deepEqual(answer.projects[0].parkedRuns, ["gh-q1"]);
  assert.deepEqual(answer.noProject, { parked: 1 });
  // An agent's copy names a project by its id and a folder member by its last part, as the agent's own page does.
  const agent = await projectsForChat({}, fixture(), { role: "agent" });
  assert.equal(agent.projects[0].name, undefined);
  assert.deepEqual(agent.projects[1].members, ["github:acme/api", "api-docs"]);
});

test("dispatch_roadmap with no project: every roadmap and every central list at once; with list, that list whole; a list's name for a person, its goals for nobody", async () => {
  const viewer = await roadmapsForChat({}, fixture(), { role: "viewer" });
  assert.deepEqual(viewer.roadmaps.map((r) => [r.project, r.settings.mode, r.roadmap.lanes.now, r.roadmap.waiting]), [["web", "keep", ["github:acme/web#12"], { proposal: false, requests: 1 }]]);
  assert.deepEqual(viewer.lists.map((l) => [l.id, l.list.projects, l.list.nowLimit, l.name]), [["launch", ["web", "api"], 2, "Launch [redacted]"]]);
  assert.equal(JSON.stringify(viewer).includes("Ship by Friday"), false, "a list's goals stay out, as a project's do");
  const agent = await roadmapsForChat({}, fixture(), { role: "agent" });
  assert.equal(agent.lists[0].name, undefined, "an agent's copy names a list by its id");
  const one = await roadmapsForChat({ list: "launch" }, fixture(), { role: "operator" });
  assert.equal(one.name, "Launch");
  assert.deepEqual(one.list.read.current.roadmap.lanes.now, ["github:acme/web#12"]);
  assert.deepEqual(one.list.read.facts.items.map((i) => [i.ref, i.project]), [["github:acme/web#12", "web"]]);
  assert.deepEqual(await roadmapsForChat({ list: "nope" }, fixture(), { role: "operator" }), { refusal: "no list nope" });
  assert.deepEqual(await roadmapsForChat({ list: "Not An Id" }, fixture(), { role: "operator" }), { refusal: "list must be a list id" });
  // Through the tool: a project's own roadmap as before, every roadmap without one.
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_roadmap");
  assert.deepEqual(tool.input.required, undefined);
  assert.ok(Array.isArray((await tool.read({}, fixture(), { role: "viewer" })).roadmaps));
});

test("issue #1674: the Assistant reads each project's goals with their day, state and slack, and the pages of goals; a goal's name for nobody it answers", async () => {
  const goalsFixture = () => {
    const d = fixture();
    const projects = [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep" }, goal: { name: "Billing launch", date: "2026-12-20" } }, { id: "api", members: ["github:acme/api"] }];
    d.pageDeps.goals = goalsDeps({ projects, now: NOW });
    return d;
  };
  const read = await projectsForChat({}, goalsFixture(), { role: "operator" });
  const [web, api] = read.projects;
  assert.equal(web.goals.length, 1);
  assert.match(web.goals[0].id, /^f[0-9a-f]{12}$/);
  assert.deepEqual([web.goals[0].day, web.goals[0].slack.word, web.goals[0].page], ["2026-12-20", "unknown", `/goals/${web.goals[0].id}`]);
  assert.deepEqual(api.goals, []);
  assert.equal((await projectsForChat({}, fixture(), { role: "operator" })).projects[0].goals, null, "goals nobody could read are not known, never none");
  for (const role of ["operator", "viewer", "agent"]) {
    const other = await projectsForChat({}, goalsFixture(), { role });
    assert.equal(other.projects[0].goals[0].day, "2026-12-20", role);
    assert.doesNotMatch(JSON.stringify(other), /Billing launch/, role);
    for (const path of ["/goals", `/goals/${web.goals[0].id}`]) {
      const page = JSON.stringify(await pageForChat({ path }, goalsFixture(), { role }));
      assert.match(page, /20 Dec/, `${role} ${path}`);
      assert.doesNotMatch(page, /Billing launch/, `${role} ${path}`);
    }
  }
  assert.match(FLEET_CHAT_INSTRUCTIONS, /Goals stand on the page \/goals/);
});

// ── Automation, Spend, Fleet ────────────────────────────────────────────────────────────────────────────────────────

test("dispatch_automation: triggers with their stalls, merge grants with their shadow and the stop, held requests, starters; a section it does not know is refused", async () => {
  const triggers = await automationForChat({ section: "triggers" }, fixture(), { role: "viewer" });
  assert.deepEqual(triggers.triggers.map((t) => [t.row, t.type, t.flow, t.stalls ?? null, t.mergeGrant ?? null]), [[1, "cron", "triage", 2, null], [2, "label", "fix", null, "shadow"]]);
  assert.equal(triggers.triggers[0].next, NOW + H);
  // Issue #1359: the display row's own fields. It read two the row does not have, so no schedule and no spent one-shot was said.
  assert.equal(triggers.triggers[0].schedule, "0 3 * * *");
  const spent = fixture();
  spent.pageDeps.fleet.snapshot = async () => ({ ...structuredClone(snapshot({})), triggers: { triggers: [{ index: 0, ...normalizeTriggerForDisplay({ on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-12-01T00:00:00.000Z" } }, run: { kind: "github", flow: "fix" } }) }] } });
  assert.deepEqual((await automationForChat({ section: "triggers" }, spent, { role: "viewer" })).triggers.map((t) => [t.flow, t.disarmed]), [["fix", true]]);
  assert.equal(triggers.triggers[0].page, "/automation/triggers/1");
  const merge = await automationForChat({ section: "merge" }, fixture(), { role: "viewer" });
  assert.deepEqual(merge.grants.map((g) => [g.row, g.mode, g.decisions.counts]), [[2, "shadow", { "would-merge": 1 }]]);
  assert.equal(merge.stopped, false);
  // Issue #1315: what putting a grant back in shadow has to name, so the Assistant can.
  const granted = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", mergeGrant: { paths: ["docs/**"], maxFiles: 3, maxLines: 30, mode: "merge" } } };
  const merging = fixture();
  merging.pageDeps.fleet.snapshot = async () => ({ ...structuredClone(snapshot({})), triggers: { triggers: [{ index: 0, ...normalizeTriggerForDisplay(granted) }] } });
  assert.equal((await automationForChat({ section: "triggers" }, merging, { role: "operator" })).triggers[0].grantDigest, grantDigestOf(granted));
  assert.equal((await automationForChat({ section: "merge" }, merging, { role: "operator" })).grants[0].grantDigest, grantDigestOf(granted));
  const held = await automationForChat({ section: "held" }, fixture(), { role: "operator" });
  assert.deepEqual(held.jobs.map((j) => [j.jobId, j.target, j.waitedMs, j.checks]), [["gh-h1", "acme/web#7", 60_000, 3]]);
  assert.match(held.jobs[0].waitsOn, /^waits for /, "an operator reads what a held job waits on, the Held card's words");
  assert.equal((await automationForChat({ section: "held" }, fixture(), { role: "viewer" })).jobs[0].waitsOn, undefined);
  assert.deepEqual((await automationForChat({ section: "starters" }, fixture(), { role: "viewer" })).starters, []);
  assert.deepEqual(await automationForChat({ section: "nope" }, fixture(), { role: "viewer" }), { refusal: `section is one of ${CHAT_AUTOMATION_SECTIONS.join(", ")}` });
  const all = await automationForChat({}, fixture(), { role: "viewer" });
  assert.deepEqual(Object.keys(all.sections), [...CHAT_AUTOMATION_SECTIONS]);
});

test("dispatch_automation: what never takes effect, and what applies to one trigger's jobs, in the person's role (#1325)", async () => {
  const asked = [];
  const applies = {
    never: (snapshot, role) => (asked.push(["never", role]), { notes: [{ reason: "earlier-rule", rows: [3, 1], title: "An earlier rule always takes it", sentence: "Rule 3 never starts.", setIn: { label: "Rule 3", page: "trigger", query: { index: 2 } } }], untold: [] }),
    of: async (index, snapshot, { role }) => (asked.push(["of", index, role, snapshot !== null]), index !== 0 ? null : { verdict: "holds", first: "pause", later: ["branch"], unread: [], depends: [{ key: "jobs-scope", on: ["repository"] }], without: ["tokens"], repository: null, groups: [{ key: "when", name: "When it may run", word: "held now", state: "holds" }], rows: [{ key: "locks", group: "slots", name: "One at a time with", says: "a lock, free now", state: "clear", bounds: ["locks"], setIn: { label: "Rule 1", page: "trigger", query: { index: 0 } }, ...(role === "operator" ? { own: { locks: ["deploy"], held: [] } } : {}) }, { key: "pause", group: "when", name: "Quiet hours", says: "everything: 00:00 to 06:00 UTC. Quiet now", state: "holds", bounds: ["pause-window"], setIn: { label: "Settings", page: "config" }, until: NOW + H }] }),
  };
  const d = { ...fixture(), applies };
  const got = await automationForChat({ section: "triggers", trigger: 1 }, d, { role: "viewer" });
  assert.deepEqual(got.neverTakesEffect, [{ rows: [3, 1], reason: "earlier-rule", says: "Rule 3 never starts.", page: "/automation/triggers/3" }]);
  assert.deepEqual([got.applies.row, got.applies.verdict, got.applies.first, got.applies.askedWhenItStarts, got.applies.noLimitSet], [1, "holds", "pause", ["branch"], ["tokens"]]);
  assert.deepEqual([got.applies.notRead, got.applies.dependsOn, got.applies.groups], [[], [{ key: "jobs-scope", on: ["repository"] }], ["When it may run: held now"]], "what was not read apart from what an event says");
  assert.deepEqual((await automationForChat({ section: "triggers", trigger: 1 }, d, { role: "operator" })).applies.rows[0].names, ["deploy"], "an operator reads the lock's name");
  asked.splice(2);
  assert.deepEqual(got.applies.rows, [{ key: "locks", name: "One at a time with", says: "a lock, free now", state: "clear", changedIn: "Rule 1" }, { key: "pause", name: "Quiet hours", says: "everything: 00:00 to 06:00 UTC. Quiet now", state: "holds", until: NOW + H, changedIn: "Settings" }]);
  assert.match(got.applies.says, /The live check may differ/);
  assert.deepEqual(asked, [["never", "viewer"], ["of", 0, "viewer", true]]);
  assert.deepEqual((await automationForChat({ section: "triggers", trigger: 9 }, d, { role: "viewer" })).applies, { refusal: "no trigger at row 9 that starts jobs" });
  assert.equal((await automationForChat({ section: "triggers" }, d, { role: "viewer" })).applies, undefined, "only for the one trigger asked about");
  assert.deepEqual(await automationForChat({ section: "triggers", trigger: 0 }, d, { role: "viewer" }), { refusal: "trigger is a row number, 1 for the first" });
  const failed = await automationForChat({ section: "triggers", trigger: 1 }, { ...d, applies: { ...applies, of: async () => { throw new Error("closed"); } } }, { role: "viewer" });
  assert.deepEqual(failed.applies, { unread: "error" });
  assert.equal((await automationForChat({ section: "triggers" }, fixture(), { role: "viewer" })).neverTakesEffect, undefined, "a console that wires no reader says nothing of it");
  const tool = CHAT_TOOLS.find((t) => t.name === "dispatch_automation");
  assert.deepEqual(tool.input.properties.trigger, { type: "integer", minimum: 1 });
});

test("dispatch_automation and dispatch_fleet say what the viewer's Automations and Fleet pages say: the rules and the next fire, the queues' counts and the held job's checks", async () => {
  const triggers = await automationForChat({ section: "triggers" }, fixture(), { role: "viewer" });
  // Issue #1359: the Triggers list is the Automations list, whose rows link each rule by its row as the chat names it.
  const triggersPage = await pageText("/automation", "viewer");
  for (const t of triggers.triggers) assert.ok(triggersPage.includes(`(${t.page})`) && triggersPage.includes(`Rule\n${t.row}\n`), `rule ${t.row} is a row of the list`);
  assert.match(triggersPage, /Next\n/, "the schedule's next start is on the list's line");
  const fleet = await fleetForChat({}, fixture(), { role: "viewer" });
  const held = await automationForChat({ section: "held" }, fixture(), { role: "viewer" });
  const fleetPage = await pageText("/fleet/jobs", "viewer");
  const q = fleet.queues[0];
  assert.ok(fleetPage.includes(`${q.queue} shared by 1 machine | Running | ${q.counts.waiting} |`), "the Queues table's row");
  assert.ok(fleetPage.includes(`${held.jobs[0].jobId} (/run?id=${held.jobs[0].jobId})`) && fleetPage.includes(`${held.jobs[0].checks} of 96 checks`), "Held and delayed: the job and its checks");
});

test("issue #1606: dispatch_spend says what is left of each login's included credit by our count, by id and machine; one login with none adds nothing", async () => {
  const { creditFixture, loginsFixture } = await import("./helpers/logins-fixture.mjs");
  const ask = async (change) => { const d = fixture(); d.pageDeps.fleet = { ...d.pageDeps.fleet, subscriptionAuth: async () => (change === null ? Promise.reject(new Error("ETIMEDOUT")) : loginsFixture(NOW, change).status) }; return spendForChat({}, d, { role: "operator" }); };
  const got = (await ask((s, { row }) => { row("chatgpt-main").credit = creditFixture(NOW, { left: null, spent: null, reserved: null, closed: "count-unknown" }); })).includedCredits;
  const text = JSON.stringify(got);
  assert.deepEqual(got.rows.map((r) => [r.login, r.machine]), [["claude-team", "mini1"], ["claude-own", "mini2"], ["chatgpt-main", "mini1"]]);
  assert.ok(text.includes("61900000") && !/Claude, work|Claude Max|PI_PLAN_CREDIT_KEY/.test(text), text);
  assert.equal(got.rows[2].leftMicros, null, "a count nobody knows is no zero");
  assert.equal(Object.hasOwn(await ask((s) => { s.connections = s.connections.slice(0, 1); s.connections[0].credit = null; }), "includedCredits"), false);
  assert.deepEqual((await ask(null)).includedCredits, { unread: "unread" });
});

test("dispatch_spend: the Spend pages' assemblies for the role through the agent's copy: amounts and closed words, never a plan's reason", async () => {
  const answer = await spendForChat({ range: "7d" }, fixture(), { role: "operator" });
  assert.equal(answer.range, "7d");
  assert.deepEqual(answer.today.budget.day, { reserved: 1, cap: 5, state: "ok" });
  assert.deepEqual(answer.today.budget.scoped[0].day, { used: 1, cap: 3, state: "ok" });
  assert.equal(answer.today.settings.maxCostMicros, 2_000_000);
  assert.deepEqual(answer.split.allocation.projects, [{ id: "web", allocationMicros: 5_000_000, spentMicros: 1_000_000 }]);
  assert.equal(JSON.stringify(answer).includes("the plan's own words"), false);
  assert.deepEqual(answer.breakdown.byFlow.map((f) => [f.flow, f.runs, f.cost.usd]), [["fix", 2, 0.5]]);
  assert.deepEqual(answer.breakdown.byModel.map((m) => [m.provider, m.model]), [["ollama", "qwen3:8b"]]);
  assert.deepEqual(answer.capacity.capacity.hosts, [{ name: "mini1", busyPermille: 300 }]);
  assert.deepEqual(await spendForChat({ range: "1y" }, fixture(), { role: "operator" }), { refusal: "range is one of 24h, 7d, 30d, mtd" });
});

test("dispatch_fleet: hosts, doctor problems by id, queues; the audit log's newest rows for an operator, refused for anyone else", async () => {
  const operator = await fleetForChat({}, fixture(), { role: "operator" });
  assert.deepEqual(operator.hosts.hosts.map((h) => [h.name, h.version, h.doctor.fail]), [["mini1", "5.6.0", 1]]);
  assert.deepEqual(operator.doctor[0].problems, [{ id: "valkey.reach", level: "fail" }, { id: "disk.free", level: "warn" }]);
  assert.deepEqual(operator.queues, [{ queue: "pi-jobs", paused: false, counts: { waiting: 1, delayed: 0 } }]);
  assert.deepEqual(operator.audit.rows.map((r) => [r.seq, r.action, r.outcome, r.by.name]), [[4, "trigger-edit", "ok", "rob"]]);
  for (const role of ["viewer", "agent"]) assert.deepEqual((await fleetForChat({}, fixture(), { role })).audit, { refused: CHAT_OPERATORS_ONLY }, role);
});

// ── The page in view ────────────────────────────────────────────────────────────────────────────────────────────────

test("dispatch_page: what the page shows the person's role, the page a message is about by default; refused for an unknown address, an operator's page for a viewer and a person's page for an agent", async () => {
  const viewer = await pageForChat({}, fixture(), { role: "viewer", about: "/parked" });
  assert.equal(viewer.page, "parked");
  assert.equal(viewer.path, "/parked");
  assert.equal(viewer.text, await pageText("/parked", "viewer"));
  assert.ok(viewer.text.includes("Its task (/tasks/github%3Aacme%2Fweb%2312)"), "a console link keeps its address");
  assert.equal(viewer.text.includes("Should I ship"), false, "a viewer's page shows no resident's words");
  const operator = await pageForChat({ path: "/parked" }, fixture(), { role: "operator", about: "/fleet" });
  assert.ok(operator.text.includes("Should I ship the release?"), "the operator's page does, and a named path wins over the page in view");
  assert.equal(holdsOutsideText(operator), true, "a page's text is text from outside");
  assert.deepEqual(await pageForChat({ path: "/nope" }, fixture(), { role: "operator" }), { refusal: "the console has no page at /nope" });
  assert.deepEqual(await pageForChat({ path: "https://example.com/" }, fixture(), { role: "operator" }), { refusal: "a page is an address of this console, starting with one /" });
  assert.deepEqual(await pageForChat({ path: "/parked?zzz=1" }, fixture(), { role: "operator" }), { refusal: "the parked page takes only project, goal, q, part, kind, pick" });
  assert.deepEqual(await pageForChat({ path: "/settings/audit" }, fixture(), { role: "viewer" }), { refusal: `Audit log is ${CHAT_OPERATORS_ONLY}` });
  assert.deepEqual(await pageForChat({ path: "/settings/access" }, fixture(), { role: "agent" }), { refusal: "Access is a person's page: an agent's session does not open it" });
  assert.match((await pageForChat({}, fixture(), { role: "viewer" })).refusal, /this message is about no page/);
  // An operator's audit page reads, and an agent's session reads the agent's page.
  assert.match((await pageForChat({ path: "/settings/audit" }, fixture(), { role: "operator" })).text, /trigger-edit/);
  assert.equal((await pageForChat({ path: "/parked" }, fixture(), { role: "agent" })).text, await pageText("/parked", "agent"));
});

test("pageTextOf: the page's main as text: blocks on lines, cells apart, console links with their address, nothing hidden, held to its bound", () => {
  const html = `<nav>Nav</nav><main><h1>Title</h1><p>One <b>8</b>jobs, <a href="/run?id=gh-1&amp;x=1">gh-1</a> and <a href="https://example.com/">out</a>.</p><div hidden><p>Not live</p><div>inner</div></div><template><p>later</p></template><table><tr><td>a</td><td>b</td></tr></table><script>alert(1)</script><svg><use href="#i"/></svg><p>&lt;tag&gt; &#x41;&#66;</p></main><aside>dock</aside>`;
  assert.deepEqual(pageTextOf(html), { text: "Title\nOne 8 jobs, gh-1 (/run?id=gh-1&x=1) and out.\na | b\n<tag> AB", cut: false });
  const long = `<main>${Array.from({ length: 10_000 }, (_, i) => `<p>row ${i} of the page</p>`).join("")}</main>`;
  const cut = pageTextOf(long);
  assert.equal(cut.cut, true);
  assert.ok(cut.text.length <= CHAT_PAGE_TEXT_MAX);
});

test("dispatch_automation's watch section: each source, rule and finding the viewer's Watch page shows, picked by name; an agent's copy shows none, as its page does", async () => {
  const d = fixture();
  const store = {
    listRules: async () => [{ id: "errors", source: "sentry", maxPerDay: 5, flow: "triage", mode: "issue", summary: { lastDeliveryAt: NOW - H, capped: 1, suppressed: 2, lastIssueStatus: "active" }, secretHeader: "x" }],
    listFindings: async () => [{ id: "f1", severity: "high", count: 3, status: "open", runId: "gh-w9", samples: ["private sample"] }],
    listSources: async () => [{ id: "sentry", verify: "hmac", maxPerDay: 50 }],
  };
  d.pageDeps.watch = store;
  const viewer = await automationForChat({ section: "watch" }, d, { role: "viewer" });
  const text = await pageText("/automation/watch", "viewer", d);
  assert.deepEqual(viewer.rules.map((r) => [r.id, r.source, r.maxPerDay, r.flow, r.mode, r.lastIssue]), [["errors", "sentry", 5, "triage", "issue", "active"]]);
  // Issue #1711: a rule's line opens it and its findings: its name, then where it comes from and what it does.
  assert.match(text, /errors\s*from sentry, keeps an issue[^\n]*\(\/automation\/watch\?rule=errors#p-wwc-rules\)/, "the page's rule line");
  assert.deepEqual(viewer.sources, [{ id: "sentry", verify: "hmac", maxPerDay: 50, lastDeliveryAt: NOW - H, suppressed: 2, capped: 1 }]);
  assert.ok(text.includes("sent to us, signed with hmac") && text.includes("at most 50 a day"), "the page's source row");
  assert.deepEqual([viewer.selectedRule, viewer.findings], ["errors", [{ id: "f1", severity: "high", count: 3, outcome: "open", run: "gh-w9" }]]);
  assert.equal(JSON.stringify(viewer).includes("private sample") || JSON.stringify(viewer).includes("secretHeader"), false);
  const agent = await automationForChat({ section: "watch" }, d, { role: "agent" });
  assert.deepEqual([agent.rules, agent.sources], [[], []]);
});

test("dispatch_automation's watch section: the health targets with their states for every role, never a probe's path, and a store that did not answer said so (issue #1316)", async () => {
  const d = fixture();
  d.pageDeps.watch = { listRules: async () => [], listFindings: async () => [], listSources: async () => [] };
  const path = join(tempDir("pd-1316-chat-"), "triggers.json");
  const targets = [{ id: "sec", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 }, { id: "cov", measure: "probe", probe: "coverage", min: 85 }];
  writeFileSync(path, JSON.stringify({ version: 24, watchSources: { "web-health": { project: "web", health: { intervalMinutes: 30, targets } } }, triggers: [] }));
  const states = Object.fromEntries([[targets[0], { value: 3 }], [targets[1], { unknown: "probe-timeout" }]].map(([target, measured]) => [target.id, JSON.stringify(nextHealthState(null, target, measured, { now: NOW, intervalMinutes: 30 }))]));
  const redis = { hgetall: async (key) => (key === "health:state:web-health" ? states : {}), get: async () => null, lrange: async () => [] };
  const reads = makeHealthReads({ redis, triggersPath: path, env: () => ({ PI_HEALTH_PROBES: "coverage:/private/place/coverage" }), hosts: () => [{ name: "mini1", caps: ["h:coverage"] }], now: () => NOW });
  d.fleet = { ...d.fleet, health: (options) => reads.read(options) };
  assert.match(JSON.stringify(await reads.read({ role: "operator" })), /private/, "the reader does hand an operator's page the path");
  for (const role of ["operator", "viewer", "agent"]) {
    const { health } = await automationForChat({ section: "watch" }, d, { role });
    assert.deepEqual(health.sources[0].targets.map((t) => [t.id, t.state, t.value, t.unknown?.reason ?? null]), [["sec", "off", 3, null], ["cov", "unknown", null, "probe-timeout"]], role);
    assert.deepEqual([health.sources[0].counts, health.probes], [{ met: 0, off: 1, unknown: 1 }, [{ name: "coverage", hosts: ["mini1"] }]]);
    assert.doesNotMatch(JSON.stringify(health), /private|probePath/, `${role}: a model reads no path`);
  }
  redis.hgetall = async () => { throw new Error("no answer"); };
  assert.deepEqual((await automationForChat({ section: "watch" }, d, { role: "viewer" })).health, { unread: "store-unreadable" });
});

test("dispatch_page refuses a page the role does not open before the page's own read is made", async () => {
  const d = fixture();
  let loads = 0;
  d.pages = { ...d.pages, loadPageData: (...args) => (loads += 1, loadPageData(...args)) };
  assert.match((await pageForChat({ path: "/settings/audit" }, d, { role: "viewer" })).refusal, /operator's page/);
  assert.match((await pageForChat({ path: "/runs/sandboxes" }, d, { role: "agent" })).refusal, /operator's page/);
  for (const path of ["/settings/access", "/chat", "/runs/kept-pages"]) assert.match((await pageForChat({ path }, d, { role: "agent" })).refusal, /person's page/, path);
  assert.equal(loads, 0, "no page read for a page the role does not open");
  await pageForChat({ path: "/parked" }, d, { role: "viewer" });
  assert.equal(loads, 1);
});

test("a token across a text's cut is redacted whole, before the cut: a held job's words and a page's text", async () => {
  const token = `ghp_A1b2C3d4E5f${"6".repeat(25)}`;
  const d = fixture();
  d.pageDeps.fleet = { ...d.fleet, snapshot: async () => ({ ...snapshot(), held: { rows: [{ jobId: "gh-h1", target: "acme/web#7", label: `${"x".repeat(190)} ${token}`, waitedMs: 60_000, checks: 3 }], more: 0, truncated: false } }) };
  const held = finishAnswer(await automationForChat({ section: "held" }, d, { role: "operator" }));
  assert.equal(held.jobs[0].waitsOn.length, 200);
  assert.equal(JSON.stringify(held).includes("ghp_"), false, JSON.stringify(held.jobs[0].waitsOn).slice(-30));
  const cut = pageTextOf(`<main><p>${"y".repeat(90)} ${token}</p><p>more</p></main>`, 100);
  assert.equal(cut.text.includes("ghp_"), false, cut.text);
});

// ── No key, and the bound ───────────────────────────────────────────────────────────────────────────────────────────

test("no read's answer holds a planted key or token: a trigger's task, a held job's words, a project's name, a resident's env, an audit row, a list's name, a resident's question", async () => {
  const d = fixture();
  const answers = [
    await parkedForChat({}, d, { role: "operator" }),
    await projectsForChat({}, d, { role: "operator" }),
    await roadmapsForChat({}, d, { role: "operator" }),
    await automationForChat({}, d, { role: "operator" }),
    await spendForChat({}, d, { role: "operator" }),
    await fleetForChat({}, d, { role: "operator" }),
    ...(await Promise.all(["/parked", "/settings/audit", "/automation/triggers", "/automation/residents/triage", "/projects", "/fleet"].map((path) => pageForChat({ path }, d, { role: "operator" })))),
  ];
  // Several of them do hold the planted text before the tool's last step, which is what this guards.
  assert.ok(answers.some((a) => JSON.stringify(a).includes(TOKENS.words)));
  for (const answer of answers.map((a) => finishAnswer(a))) {
    const text = JSON.stringify(answer);
    for (const [where, token] of Object.entries(TOKENS)) assert.equal(text.includes(token), false, `${where}'s token in ${text.slice(0, 80)}`);
  }
});

test("every answer stays within the bound a tool's answer may take, its longest lists cut first and said; the bound fits the runner's record and the worker's client", async () => {
  assert.equal(CHAT_READ_MAX_BYTES, CHAT_MESSAGE_MAX_BYTES);
  assert.ok(CHAT_READ_MAX_BYTES < CHAT_RECORD_MAX_BYTES - 1024 && CHAT_READ_MAX_BYTES < RESPONSE_MAX_BYTES);
  const many = Array.from({ length: 4000 }, (_, i) => ({ target: `acme/web#${i + 1}`, kind: "github", jobId: `gh-p${i}`, project: "web", parkedAt: NOW - i, ageMs: i, answered: false, chainCount: 0, request: { priority: "low", blocks: 0, choices: 0, details: 0, links: 0 }, pendingScan: { jobId: null } }));
  const answer = finishAnswer(await parkedForChat({}, fixture({ parked: many }), { role: "viewer" }));
  assert.ok(Buffer.byteLength(JSON.stringify(answer)) <= CHAT_READ_MAX_BYTES);
  assert.equal(answer.cut, true);
  assert.equal(answer.cutNote, CHAT_READ_CUT);
  assert.ok(answer.items.length > 100 && answer.items.length < 4000, "as many as fit, never none");
  assert.deepEqual(answer.items[0].run, "gh-p3999", "the list's order kept: the longest waiting first");
  // A list longer than a spread may take is measured by a loop, never `Math.max(...list)`.
  const huge = fitAnswer({ rows: new Array(200_000).fill(1) });
  assert.ok(huge.cut === true && Buffer.byteLength(JSON.stringify(huge)) <= CHAT_READ_MAX_BYTES);
  // A text too long for any list cut to help is cut too; an answer that fits is left as it is.
  assert.ok(Buffer.byteLength(JSON.stringify(fitAnswer({ text: "x".repeat(400_000) }))) <= CHAT_READ_MAX_BYTES);
  assert.deepEqual(fitAnswer({ a: [1, 2] }), { a: [1, 2] });
});

// ── The call's deadline ─────────────────────────────────────────────────────────────────────────────────────────────

const never = () => new Promise(() => {});
// The deadline's own timers hold no process open (a console that stops waits for none); in a test of reads that never
// answer nothing else does, so these timers are the ones the loop waits on.
const heldTimers = { setTimeout: (fn, ms) => ({ id: setTimeout(fn, ms) }), clearTimeout: (h) => clearTimeout(h?.id) };

test("every section read answers within its call's deadline over reads that never answer, saying what it did not read; the deadline sits inside the worker's client bound", { timeout: 30_000 }, async () => {
  assert.ok(CHAT_READ_DEADLINE_MS + 3_000 <= REQUEST_TIMEOUT_MS, "the worker asks the console with its client's bound, not the runner's");
  const DEADLINE = 300;
  // The quicker of up to three: a machine with much to do is late once, a read that waits for more than its deadline each time.
  // `page`: its page does answer, so it gets time of its own (of 300 ms a page has 1 left), and a try that read not even that is late too.
  const pageUnread = (out) => out.read === false || out.unread !== undefined || out.sections?.triggers?.unread !== undefined;
  const timed = async (read, { page = false } = {}) => {
    const deadline = page ? DEADLINE + PAGE_VIEW_GRACE_MS + 250 : DEADLINE;
    const late = (t) => t.over >= 250 || (page && pageUnread(t.out));
    let best = null;
    for (let i = 0; i < 3 && (best === null || late(best)); i++) {
      const at = performance.now();
      const out = await read({ deadline: readDeadline(deadline, { timers: heldTimers }) });
      const ms = performance.now() - at, got = { out, ms, over: ms - deadline };
      if (best === null || !late(got) || ms < best.ms) best = got;
    }
    return best;
  };
  // Reads that never answer, beside a page that does: the roadmaps, a request's blocks, each project's spend, the merge
  // journals and the stop, the audit log.
  const d = fixture();
  d.fleet.roadmap.readAll = never;
  d.fleet.requestBlocks = never;
  d.fleet.mergeGate.journal = never;
  d.fleet.mergeGate.stopOf = never;
  d.pageDeps.projectView = never;
  d.pageDeps.audit = never;
  const [parked, projects, automation, roadmaps, fleet] = await Promise.all([[parkedForChat, "operator"], [projectsForChat, "viewer"], [automationForChat, "viewer"], [roadmapsForChat, "viewer"], [fleetForChat, "operator"]]
    .map(([read, role]) => timed((w) => read({}, d, { role, ...w }), { page: true })));
  assert.ok(parked.over < 250, `Parked took ${parked.ms} ms`);
  assert.equal(parked.out.holdsUpUnread, CHAT_DEADLINE_UNREAD);
  assert.equal(parked.out.items[0].holdsUp, null);
  assert.equal(parked.out.items[0].blockingUnread, CHAT_DEADLINE_UNREAD);
  assert.ok(projects.over < 250, `Projects took ${projects.ms} ms`);
  assert.deepEqual(projects.out.projects.map((p) => p.spend), [{ unread: CHAT_DEADLINE_UNREAD }, { unread: CHAT_DEADLINE_UNREAD }]);
  assert.deepEqual(projects.out.projects.map((p) => p.parked), [1, 1], "what was read is still said");
  assert.ok(automation.over < 250, `Automation took ${automation.ms} ms`);
  assert.equal(automation.out.sections.merge.stopped, CHAT_DEADLINE_UNREAD);
  assert.deepEqual(automation.out.sections.merge.grants[0].decisions, { unread: CHAT_DEADLINE_UNREAD });
  assert.equal(automation.out.sections.triggers.triggers.length, 2);
  assert.ok(roadmaps.over < 250, `Roadmaps took ${roadmaps.ms} ms`);
  assert.equal(roadmaps.out.roadmapsUnread, CHAT_DEADLINE_UNREAD);
  assert.ok(fleet.over < 250, `Fleet took ${fleet.ms} ms`);
  assert.deepEqual(fleet.out.audit, { unread: CHAT_DEADLINE_UNREAD, page: "/settings/audit" });
  // A Valkey frozen under the pages themselves: each page's read ends inside the call's deadline and says so.
  const frozen = fixture();
  frozen.pageDeps.fleet = { ...frozen.fleet, snapshot: never, parkedCount: never };
  frozen.pageDeps.insights = never;
  for (const [name, read] of [["parked", parkedForChat], ["projects", projectsForChat], ["automation", automationForChat], ["spend", spendForChat], ["fleet", fleetForChat], ["roadmaps", roadmapsForChat], ["page", (i, x, w) => pageForChat({ path: "/parked" }, x, w)]]) {
    const got = await timed((w) => read({}, frozen, { role: "operator", ...w }));
    assert.ok(got.ms < DEADLINE + 1_300, `${name} took ${got.ms} ms over a frozen Valkey`);
    assert.ok(/unread|deadline|could not be read|could not read/i.test(JSON.stringify(got.out)), `${name} says what it did not read: ${JSON.stringify(got.out).slice(0, 200)}`);
  }
  // A page whose whole load never answers is the call's deadline's to cut.
  const hung = { ...fixture(), pages: { loadPageData: never, renderPage, PAGES, pageOfPath, parsePageQuery } };
  const page = await timed((w) => pageForChat({ path: "/parked" }, hung, { role: "viewer", ...w }));
  assert.ok(page.ms < DEADLINE + 250);
  assert.deepEqual(page.out, { page: "parked", path: "/parked", title: "Needs you", unread: CHAT_DEADLINE_UNREAD });
});

test("dispatch_projects reads the run history once for every project, all of them together", async () => {
  const d = fixture();
  let pages = 0;
  d.fleet.runsPage = async () => (pages += 1, { runs: [], next: null, mirror: "ok" });
  const handed = [];
  // A project's own read as the console's: the fleet's pages through the shared reads it is handed, else its own.
  d.pageDeps.projectView = async (id, _s, { reads } = {}) => {
    handed.push(reads);
    await new Promise((resolve) => setTimeout(resolve, 100));
    if (reads) await reads.fleetRuns({ sinceMs: 0, nowMs: NOW });
    else pages += 1;
    return { id, state: "ready", spend: { window: "month", usedMicros: 0, settledMicros: 0, heldMicros: 0, shareMicros: 0 } };
  };
  const at = performance.now();
  const answer = await projectsForChat({}, d, { role: "viewer" });
  assert.ok(performance.now() - at < 190, "the projects' reads run together, not one after another");
  assert.equal(answer.projects.every((p) => p.spend.window === "month"), true);
  assert.equal(pages, 1, "one read of the fleet's run history for both projects");
  assert.equal(handed.length, 2);
  assert.ok(handed[0] && handed[0] === handed[1], "every project is handed the same reads");
  const shared = sharedProjectReads({ fleet: d.fleet, projectIds: ["web"] });
  assert.equal(shared.scan({ logsDir: "/nonexistent-pd-1292" }), shared.scan({ logsDir: "/nonexistent-pd-1292" }), "this host's history is scanned once");
});

// ── Through the chat service ────────────────────────────────────────────────────────────────────────────────────────

test("the new reads are offered with their schemas, read-only, within the job image's 96 tools, and the instructions name them", () => {
  const reads = ["dispatch_parked", "dispatch_projects", "dispatch_automation", "dispatch_spend", "dispatch_fleet", "dispatch_page"];
  for (const name of reads) {
    const tool = CHAT_TOOLS.find((t) => t.name === name);
    assert.equal(tool?.kind, "read", name);
    assert.equal(tool.bounded, true, name);
    assert.equal(tool.input.type, "object", name);
    assert.equal(tool.input.additionalProperties, false, name);
    assert.match(FLEET_CHAT_INSTRUCTIONS, new RegExp(name), name);
  }
  assert.match(FLEET_CHAT_INSTRUCTIONS, /dispatch_roadmap \(one project's roadmap, or with no project every roadmap and every central list/);
  assert.match(FLEET_CHAT_INSTRUCTIONS, /"this" means that page, and dispatch_page reads what it shows/);
  assert.ok(CHAT_TOOLS.length <= 96, `the job image takes at most 96 tools; the chat has ${CHAT_TOOLS.length}`);
  assert.deepEqual(CHAT_TOOLS.find((t) => t.name === "dispatch_automation").input.properties.section.enum, [...CHAT_AUTOMATION_SECTIONS]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("chat-reads tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set";
let redis = null;
const people = [];
const turns = [];
after(async () => {
  if (!redis) return;
  for (const p of people) {
    const keys = await redis.keys(`chat:*:${p}*`);
    if (keys.length) await redis.del(...keys);
  }
  for (const t of turns) await redis.del(`${CHAT_TURN_PREFIX}${t}`, `${CHAT_OUT_PREFIX}${t}`);
  await redis.del(CHAT_IN_KEY);
  await redis.quit();
});

async function service() {
  if (!redis) {
    const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
    const live = new URL(url);
    live.pathname = "/0";
    redis = makeRedisClient(live.toString());
    redis.on("error", () => {});
  }
  const d = fixture();
  const deps = { ...d, rm: {}, paths: { valkeyUrl: url }, env: {}, residents: { block: () => ({ entries: {} }), read: async () => ({ residents: [] }) }, audit: { append() {} } };
  return makeChatService({ redis, fleetChat: async () => ({ running: true, state: "running" }), deps, skill: () => null });
}

test("through the chat service: the turn keeps the person's role and the page in view; a viewer's Parked holds nothing from outside, an operator's is marked, every answer redacted and bounded (#1292)", { skip }, async () => {
  const chat = await service();
  const who = `p${randomBytes(5).toString("hex")}`;
  people.push(who);
  const v = await chat.startTurn({ person: who, role: "viewer", text: "what blocks me?", about: { title: "Needs you", path: "/parked" } });
  turns.push(v.turn);
  const row = JSON.parse(await redis.get(`${CHAT_TURN_PREFIX}${v.turn}`));
  assert.deepEqual([row.role, row.about], ["viewer", "/parked"]);
  const parked = await chat.tool({ turn: v.turn, call: "c1", tool: "dispatch_parked", input: {} });
  assert.equal(parked.ok, true);
  assert.equal(parked.value.outside, undefined, "a viewer's Parked holds nothing from outside");
  assert.equal(parked.value.items[0].run, "gh-q1");
  const page = await chat.tool({ turn: v.turn, call: "c2", tool: "dispatch_page", input: {} });
  assert.deepEqual([page.value.outside, page.value.note, page.value.data.path], [true, CHAT_OUTSIDE_NOTE, "/parked"]);
  assert.match((await chat.tool({ turn: v.turn, call: "c3", tool: "dispatch_page", input: { other: 1 } })).error, /other is not one of this tool's inputs/);
  assert.deepEqual((await chat.tool({ turn: v.turn, call: "c4", tool: "dispatch_fleet", input: {} })).value.audit, { refused: CHAT_OPERATORS_ONLY });
  const o = await chat.startTurn({ person: who, text: "and for me?", conv: v.conv });
  turns.push(o.turn);
  assert.equal(JSON.parse(await redis.get(`${CHAT_TURN_PREFIX}${o.turn}`)).role, "operator", "the console's route is an operator's, the default");
  const mine = await chat.tool({ turn: o.turn, call: "c6", tool: "dispatch_parked", input: {} });
  assert.equal(mine.value.outside, true);
  assert.equal(mine.value.data.items[2].text, "Should I ship the release? [redacted]");
  const fleet = await chat.tool({ turn: o.turn, call: "c7", tool: "dispatch_fleet", input: {} });
  assert.match(fleet.value.audit.rows[0].target, /\[redacted\]$/);
  // An answer that cannot be finished is the tool's error answer, never a failed request.
  const odd = makeChatService({ redis, fleetChat: async () => ({ running: true, state: "running" }), deps: {}, tools: [{ name: "dispatch_odd", kind: "read", bounded: true, description: "x", input: { type: "object", properties: {}, additionalProperties: false }, read: async () => ({ get boom() { throw new Error("a value that will not be read"); } }) }] });
  const oddTurn = await odd.startTurn({ person: who, text: "odd", conv: v.conv });
  turns.push(oddTurn.turn);
  assert.deepEqual(await odd.tool({ turn: oddTurn.turn, call: "c9", tool: "dispatch_odd", input: {} }), { ok: false, error: "the read failed: a value that will not be read" });
  // The call's deadline is the service's: a read whose roadmaps never answer says so within it. The page read under it
  // gets the deadline less PAGE_VIEW_GRACE_MS and 250 ms, so the deadline leaves it real time: at 300 ms it had 1 ms,
  // and on a loaded runner the snapshot missed it and the answer read "unread" instead of "deadline".
  const slow = fixture();
  slow.fleet.roadmap.readAll = never;
  const timedChat = makeChatService({ redis, fleetChat: async () => ({ running: true, state: "running" }), deps: { ...slow, readDeadlineMs: 2_000 } });
  const slowTurn = await timedChat.startTurn({ person: who, text: "slow", conv: v.conv });
  turns.push(slowTurn.turn);
  const began = performance.now();
  const answer = await timedChat.tool({ turn: slowTurn.turn, call: "c10", tool: "dispatch_roadmap", input: {} });
  assert.ok(performance.now() - began < 3_000);
  assert.equal(answer.value.roadmapsUnread, CHAT_DEADLINE_UNREAD);
  // A turn kept before the role was stored reads as a viewer.
  await redis.set(`${CHAT_TURN_PREFIX}${o.turn}`, JSON.stringify({ person: who, conv: v.conv, at: NOW }), "PX", 60_000);
  assert.deepEqual((await chat.tool({ turn: o.turn, call: "c8", tool: "dispatch_fleet", input: {} })).value.audit, { refused: CHAT_OPERATORS_ONLY });
});

test("issue #1321: what a person wrote about a machine is on its page for them, and not in the page the Assistant's model reads", async () => {
  const d = fixture();
  const before = d.fleet.snapshot;
  const said = "Under the stairs at Kerkstraat";
  const seen = [];
  d.fleet.snapshot = async (...a) => { const s = { ...(await before(...a)), hostDescriptions: { mini1: said } }; seen.push(s); return s; };
  const pages = await import("../src/console/pages.mjs");
  const { chatPageOf } = await import("../src/chat-reads.mjs");
  // Its own page, and since issue #1361 its card on Fleet.
  for (const path of ["/fleet/host?name=mini1", "/fleet"]) {
    const at = chatPageOf(path, pages);
    const data = await pages.loadPageData(at.name, at.query, d.pageDeps, { role: "operator", name: "rob" });
    const drawn = await pages.renderPage(at.name, { data, session: { role: "operator", name: "rob" }, query: at.query, readOnly: false, theme: null });
    assert.ok(String(drawn.html).includes(said), "the person's own page says it");
    for (const role of ["operator", "viewer", "agent"]) {
      const got = await pageForChat({ path }, d, { role, person: "rob" });
      assert.ok(got.text.includes("mini1"), role);
      assert.doesNotMatch(JSON.stringify(got), /Kerkstraat/, role);
      assert.doesNotMatch(JSON.stringify(await fleetForChat({}, d, { role, person: "rob" })), /Kerkstraat/, role);
    }
  }
  assert.ok(seen.every((s) => s.hostDescriptions.mini1 === said), "the snapshot others read keeps it");
});

test("issue #1356: the Assistant's page read follows the overview's old timeline address to the Timeline page, as a browser's 308 does", async () => {
  const { chatPageOf } = await import("../src/chat-reads.mjs");
  const pages = await import("../src/console/pages.mjs");
  assert.deepEqual(chatPageOf("/?rows=host&zoom=3h", pages), { name: "timeline", query: { rows: "host", zoom: "3h", project: null }, path: "/timeline?rows=host&zoom=3h" });
  assert.equal(chatPageOf("/", pages).name, "overview", "the overview without it is the overview");
  assert.deepEqual(chatPageOf("/projects/web?view=lag", pages), { name: "project-views", query: { id: "web", view: "lag" }, path: "/projects/web/views?view=lag" }, "issue #1328: and a project's view is on its Views page");
  assert.match(chatPageOf("/?rows=queue", pages).refusal, /rows must be one of/, "a refused value is the Timeline page's refusal");
});
