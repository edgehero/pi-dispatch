import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PAGES, renderPage } from "../src/console/pages.mjs";
import { LIVE_DEFAULTS } from "../src/console/live.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { askHref, needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { NEEDS_ROWS, needHref, needKeyOf, needsPanel, needsReads, queueOf } from "../src/console/panels/needs.mjs";
import { parkedCheckRows } from "../src/console/panels/parked.mjs";
import { taskWay } from "../src/console/panels/task.mjs";
import { navParkedCount } from "../src/console/shell.mjs";
import { answerLimitsOf } from "../src/read-model.mjs";
import { makeRoadmapService, ROADMAP_NOW_KEEP_MS } from "../src/roadmap-view.mjs";
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { roadmapAskOf, roadmapRequestId } from "@edgehero/pi-dispatch/roadmap-request";
import { FLAGGED_WORDS, NEEDS_NOW, MANY_ASKED, drawNeeds, flaggedRoadmaps, manySnapshot, needsData, needsFleet, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { CHECKS, MOVED, TASK_IMAGES, drawTasks, tasksData, tasksFleet } from "./helpers/task-goldens.mjs";
import { APPROVAL_LOST_SAYS, APPROVAL_LOST_SHORT, APPROVAL_LOST_TITLE, APPROVAL_MOVED_SAYS, APPROVAL_MOVED_SHORT, APPROVAL_MOVED_TITLE, NEED_GROUPS, needGroupOf, needItemHtml } from "../src/console/needs-you.mjs";
import { APPROVAL_JOB_GONE } from "../src/job-actions.mjs";
import { panelInner } from "./helpers/panel-of.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Tasks > Needs you (issue #1706, the WorkTasksCalm card) at the address the Parked page had: one queue of everything a person
// can clear beside the one that is open, in Home's order, a page at a time, with nothing a role may not read, and what it stands
// on said where a read failed. Over the canned fleet the goldens draw (`helpers/needs-goldens.mjs`), at a fixed instant.

const MIN = 60_000;
const NOW = NEEDS_NOW;
const text = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
/** The queue with the open request, as it is read shut: what its ? opens is a definition, held in `console-page-parts.test.mjs`. */
const listOf = (page) => panelInner(page, "p-wtc-you").replace(/<details class="wf-tip".*?<\/details>/s, "");
/** The queue's lines, in its order, and the one that is open, in full. */
const rowsOf = (page) => listOf(page).split("</nav>")[0].match(/<li(?: class="qi-1")?><a class="qi[^]*?<\/li>/g) ?? [];
const openOf = (page) => /<article class="rq[^]*?<\/article>/.exec(listOf(page))?.[0] ?? "";
/** The page with the item `it` of `snapshot` open. */
const opened = (snapshot, match, opts = {}) => { const it = itemsOf(snapshot).find(match); assert.ok(it, "the item is in the queue"); return drawNeeds({ snapshot, ...opts, query: `pick=${needKeyOf(it)}` }).then(openOf); };
const itemsOf = (snapshot, over) => queueOf(viewOf(snapshot, over)).items;
const job = (jobId) => (it) => it.jobId === jobId;
const viewOf = (snapshot, over = {}) => ({ page: "parked", role: "operator", readOnly: false, query: {}, env: {}, now: NOW, pages: PAGES, ...over, data: { snapshot, ...(over.data ?? {}) } });
const kinds = (snapshot, over) => itemsOf(snapshot, over).map((it) => it.kind);

// ---- the list ------------------------------------------------------------------------------------------------------------------

test("one list, most urgent first: every item Home would draw, in the same order, with what the board's lane raises among them", async () => {
  const s = await needsSnapshot();
  const items = itemsOf(s);
  assert.deepEqual(items.map((it) => [it.kind, it.ref]), [
    ["question", "api#131"], ["approval", "web#415"], ["roadmap", "api's roadmap"], ["failed", "gh-7c21"], ["resident", "ops-desk"], ["question", "docs#88"], ["setup", "billing#260"], ["subscription-sign-in", "claude-team"], ["resident-question", "inbox-desk"],
  ], "the nine things the card draws, each once");
  const rank = (it) => ({ blocking: 0, high: 1 })[it.prio] ?? 2;
  for (const [i, it] of items.entries()) if (i > 0) {
    const before = items[i - 1];
    assert.ok(rank(before) < rank(it) || (rank(before) === rank(it) && (before.at ?? Infinity) <= (it.at ?? Infinity)), `${before.ref} before ${it.ref}`);
  }
  // Home's are the first of these: one to answer, two as lines, and the rest a number (issue #1706).
  const home = String(homeYou(viewOf(s, { page: "overview" })));
  assert.deepEqual([...new Set([...home.matchAll(/pick=([0-9a-f]{12})/g)].map((m) => m[1]))], items.filter((it) => !["failed", "resident", "subscription-sign-in"].includes(it.kind)).slice(0, 3).map(needKeyOf));
  assert.match(home, /All 9 on Tasks/);
});

test("what the lanes raise itself is a row of each kind, and a failed job whose task the setup refused is one row, the job's", async () => {
  assert.deepEqual([...new Set(kinds(await raisedSnapshot()))].sort(), ["checks-failed", "conflict", "doctor", "follow-ups-stopped", "merge-left", "setup", "subscription-used", "task-end", "wait-unclear"]);
  const s = await needsSnapshot();
  const refused = itemsOf(s).find((it) => it.kind === "setup");
  const failedJob = { jobId: refused.runId, queue: "pi-jobs", endedAt: NOW - MIN, attemptsMade: 1, attempts: 1, reason: "egress-proxy-stopped", hasRecord: true, target: "acme/billing#260", outcome: "failed", supersededBy: null };
  const both = { ...s, failed: { rows: [failedJob], more: 0 } };
  const items = itemsOf(both);
  assert.equal(items.filter((it) => it.kind === "setup").length, 0, "the refusal is not listed beside its job");
  const [row] = items.filter((it) => it.jobId === failedJob.jobId);
  assert.equal(row.kind, "failed");
  const html = await opened(both, job(failedJob.jobId));
  assert.match(html, /data-action="retry-failed"/, "its way on");
  assert.match(text(html), /egress|proxy/, "and why its task stopped");
  // The run's other lane facts stand: only the one whose job is listed gives way.
  assert.ok(itemsOf({ ...both, failed: { rows: [{ ...failedJob, jobId: "gh-other" }], more: 0 } }).some((it) => it.kind === "setup"));
});

test("every line says what it is, whose and how long, and opens it; what one button settles has its button on its line", async () => {
  for (const snapshot of [await needsSnapshot(), await raisedSnapshot()]) {
    const page = await drawNeeds({ snapshot });
    const rows = rowsOf(page);
    assert.equal(rows.length, itemsOf(snapshot).length);
    const [attention, press] = [rows.filter((r) => !r.startsWith('<li class="qi-1">')), rows.filter((r) => r.startsWith('<li class="qi-1">'))];
    assert.ok(attention.length > 0 && press.length > 0);
    for (const row of rows) {
      assert.match(row, /<a class="qi(?: qi--on)?" href="\/parked\?pick=[0-9a-f]{12}#need"/);
      assert.match(row, /<span class="mk mk--(?:ask|decide|fix)" role="img" aria-label="[^"]+"/);
      assert.ok(text(/<b>([^]*?)<\/b>/.exec(row)[1]) !== "", row);
    }
    for (const row of attention) assert.ok(/<time datetime=/.test(row) && !/<form|class="btn/.test(row), row);
    for (const row of press) assert.match(row, /<div class="qi-b"><(?:a class="btn|form class="act")/, "one way on");
    // Each opens with what a person can do about it.
    for (const it of itemsOf(snapshot)) assert.match(await opened(snapshot, (other) => needKeyOf(other) === needKeyOf(it)), /<(?:a class="btn|form class="act)/, it.kind);
    assert.ok((listOf(page).match(/btn--(?:answer|primary)\b/g) ?? []).length <= 1, "one solid button");
  }
});

test("the actions a line and an open request post are the console's own, with the fields each reads, and the preview opens above them", async () => {
  const s = await needsSnapshot();
  const page = await drawNeeds({ snapshot: s });
  assert.match(listOf(page), /^<div class="nq" data-slot-above>/);
  const whole = [listOf(page), ...await Promise.all(itemsOf(s).map((it) => opened(s, (other) => needKeyOf(other) === needKeyOf(it))))].join("");
  const forms = whole.match(/<form class="act[^]*?<\/form>/g);
  assert.ok(new Set(forms.map((form) => /data-action="([^"]+)"/.exec(form)[1])).size >= 3);
  for (const form of forms) {
    const action = ACTIONS.find((a) => a.name === /data-action="([^"]+)"/.exec(form)[1]);
    assert.ok(action, form);
    // A choice is named by what it sends (`data-key`), since the radios of one form share a name of their own.
    const names = [...form.matchAll(/<(?:input|textarea|select)\b[^>]*>/g)].map(([tag]) => (/type="radio"/.test(tag) ? / data-key="([^"]+)"/.exec(tag)?.[1] : / name="([^"]+)"/.exec(tag)?.[1])).filter((name) => name !== undefined);
    for (const name of names) assert.ok(action.fields.includes(name), `${action.name}: ${name}`);
  }
  // An approval's amount is named where the planner's check read it, and never made up.
  assert.match(text(await opened(s, job("gh-7b21"))), /Approve \$8\.00/);
  const unnamed = text(await opened(s, job("gh-7b21"), { fleet: needsFleet(s, { checks: { "gh-7b21": { ok: true } } }) }));
  assert.ok(!/Approve \$/.test(unnamed) && /Approve/.test(unnamed));
});

// ---- a page at a time ----------------------------------------------------------------------------------------------------------

test("past twenty the queue is a page at a time, and an address past the end is the last page", async () => {
  const s = await manySnapshot();
  const of = (part) => queueOf(viewOf(s, { query: part === undefined ? {} : { part } }));
  assert.deepEqual([of().shown.length, of(2).shown.length, of(99).part, of().parts], [NEEDS_ROWS, MANY_ASKED - NEEDS_ROWS, 2, 2]);
  assert.equal(new Set([...of().shown, ...of(2).shown].map(needKeyOf)).size, MANY_ASKED, "every one is on a page");
  const first = listOf(await drawNeeds({ snapshot: s }));
  assert.match(first, new RegExp(`<h2>Needs you</h2><b>${MANY_ASKED}</b>`), "the number is of them all");
  assert.match(first, /<a class="btn[^>]*href="\/parked\?part=2">/, "the next page");
  const last = listOf(await drawNeeds({ snapshot: s, query: "part=2" }));
  assert.match(last, /<a class="btn[^>]*href="\/parked">/, "the way back is the page's own address");
  assert.equal((last.match(/<article class="rq/g) ?? []).length, 1, "and the first of that page is open");
});

test("a load reads the words of the lines its page draws and the check of the request it opens, and of no others", async () => {
  const s = await manySnapshot();
  const asked = { texts: null, checks: [] };
  const fleet = needsFleet(s, { over: { requestTexts: async (ids) => ((asked.texts = ids), { texts: {} }), parkedAnswerCheck: async (id) => (asked.checks.push(id), { ok: true }) } });
  await needsData({ snapshot: s, fleet, query: "part=2" });
  const got = queueOf(viewOf(s, { query: { part: 2 } }));
  assert.deepEqual(asked.checks, [got.picked.request.jobId], "whether it can be answered is asked of the one that is open");
  assert.equal(asked.texts.questions.length, got.shown.length);
  assert.deepEqual(asked.texts.approvals, []);
  assert.ok(needsReads(s, {}, NOW).questions.length <= NEEDS_ROWS);
  // The fleet chat reads the page to name every request, so its load checks the first ones of them all, whatever the page.
  const chat = [];
  await needsData({ snapshot: s, fleet: { ...fleet, parkedAnswerCheck: async (id) => (chat.push(id), { ok: true }) }, chat: true, query: "part=2" });
  assert.deepEqual(chat.slice().sort(), parkedCheckRows(s).map((p) => p.jobId).sort());
});

test("a line cuts a request's words and the open one has them whole; an update of the list stays small", async () => {
  const s = await manySnapshot();
  const long = `${"W".repeat(400)}.`;
  const texts = Object.fromEntries(s.parked.map((p) => [p.question.id, { text: long, request: { blocks: [] } }]));
  const page = await drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts }) });
  for (const row of rowsOf(page)) assert.ok(!row.includes("W".repeat(200)), row);
  assert.ok(openOf(page).includes("W".repeat(400)));
  // Words that escape six-fold, on every line: one live event of the list stays far from the stream's buffer, which a panel
  // past it is cut from and sent again for ever.
  const quotes = Object.fromEntries(s.parked.map((p) => [p.question.id, { text: '"'.repeat(4000), request: { blocks: [] } }]));
  const event = Buffer.byteLength(`data: ${JSON.stringify({ id: "p-wtc-you", html: listOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: quotes }) })) })}\n\n`);
  assert.ok(event < LIVE_DEFAULTS.maxBufferBytes / 8, `${event} bytes`);
});

// ---- what each role reads ------------------------------------------------------------------------------------------------------

test("a viewer, an agent and a live load's viewer read marks, references, kinds, priority, counts and waits: no title, no words, no form", async () => {
  const s = await needsSnapshot();
  const secrets = ["Per API key, or per account", "Raise this task's limit", "Which site should host", "Support issue 88", "it is on the launch path", "docs or the main site", "$8.00", "Export limit"];
  const operator = text(rowsOf(await drawNeeds({ snapshot: s })).join("") + await opened(s, job("gh-2f6a")));
  assert.ok(secrets.slice(0, 4).every((x) => operator.includes(x)), operator);
  for (const role of ["viewer", "agent"]) {
    const page = await drawNeeds({ snapshot: s, role });
    const said = text(page.slice(page.indexOf("<main"), page.indexOf("</main>")));
    for (const secret of secrets) assert.ok(!said.includes(secret), `${role}: ${secret}`);
    assert.ok(!listOf(page).includes("<form") && !listOf(page).includes('class="btn'), `${role}: nothing to press`);
    assert.equal(rowsOf(page).length, rowsOf(await drawNeeds({ snapshot: s })).length, `${role}: the same rows`);
    // A subscription's wait is a row of each; an agent reads that it is one, and never which.
    for (const { id } of s.subscriptionAuth.connections) assert.equal(listOf(page).includes(id), role !== "agent" && operator.includes(id), `${role}: ${id}`);
    for (const word of ["Question, api#131", "Blocking", "holds up 2 tasks", "Only an operator sees the rest"]) assert.ok(said.includes(word), `${role}: ${word}`);
    assert.doesNotMatch(text(listOf(page)), /\byour?\b/i, `${role}: nothing here is theirs to do`);
  }
  // Its load never asked the store for a word.
  const asked = [];
  const fleet = needsFleet(s, { over: Object.fromEntries(["requestTexts", "questionChoices", "parkedAnswerCheck", "approvalChoices"].map((name) => [name, async () => (asked.push(name), { ok: true })])) });
  const roadmap = { waiting: async (_ids, opts) => (asked.push(`roadmap ${JSON.stringify(opts ?? {})}`), { rows: [] }) };
  for (const role of ["viewer", "agent"]) {
    const { data } = await needsData({ snapshot: s, fleet, roadmap, role });
    assert.deepEqual(asked, [], role);
    assert.ok(!JSON.stringify([data.requestTexts ?? null, data.roadmapWaiting ?? null]).includes("why"), role);
  }
  // A live load names no role, for an operator's tab may draw it: it reads, and a viewer's tab draws none of it.
  const live = await needsData({ snapshot: s, live: true });
  assert.ok(JSON.stringify(live.data.requestTexts).includes("Per API key, or per account"));
  const shared = text(String(needsPanel({ ...viewOf(s, { role: "viewer" }), data: live.data })).replace(/<details class="wf-tip".*?<\/details>/s, ""));
  for (const secret of secrets) assert.ok(!shared.includes(secret), `a viewer's tab of a live load: ${secret}`);
});

test("a console that takes no change keeps each ask and says why there is nothing to press: no form, no choice and no suggestion", async () => {
  const s = await needsSnapshot();
  // Whatever the load held: one whose checks said ok draws no form here either.
  const { data } = await needsData({ snapshot: s });
  const readOnly = { fleet: needsFleet(s), readOnly: true };
  for (const drawn of [listOf(await drawNeeds({ snapshot: s, ...readOnly })), await opened(s, job("gh-7b21"), readOnly), String(needsPanel({ ...viewOf(s, { readOnly: true }), data }))]) {
    assert.ok(!drawn.includes("<form") && !drawn.includes("data-action") && !/>(?:Answer|Approve(?! a change)[^<]*|Decline|Retry|Resume)</.test(drawn), drawn);
    assert.match(text(drawn), /This console is read-only: the choices are made on one that takes changes\./);
    for (const word of ["pi suggests", "Per account<"]) assert.ok(!drawn.includes(word), word);
  }
  const page = await drawNeeds({ snapshot: s, ...readOnly });
  assert.match(text(listOf(page)), /Per API key, or per account/);
  assert.match(rowsOf(page).join(""), /Open the run<\/a>/, "a failed job can still be looked at");
  assert.match(await opened(s, (it) => it.kind === "resident-question", readOnly), /href="\/automation\/residents\/inbox-desk/, "and an automation's question, on its page");
});

test("a request says when it cannot be answered here, and is never a button that would refuse", async () => {
  const s = await needsSnapshot();
  const draw = (checks, id) => opened(s, job(id), { fleet: needsFleet(s, { checks }) });
  const refused = { "gh-2f6a": { refusal: "answer on the forge instead" }, "gh-7b21": { refusal: "its data has expired" } };
  for (const [id, says] of [["gh-2f6a", "Answer on the forge instead."], ["gh-7b21", "Its data has expired."]]) {
    const open = await draw(refused, id);
    assert.ok(/cannot be (?:answered|decided) here/.test(text(open)) && text(open).includes(says), `${id}: ${text(open)}`);
    assert.ok(!open.includes("<form"), id);
  }
  assert.match(text(await draw({ "gh-7b21": { unreachable: true } }, "gh-7b21")), /could not be (?:read|checked)/, "one that was not read says so, and its preview judges it again");
});

test("a fresh question whose record was not read can be looked at and not answered, for every role", async () => {
  const s = await needsSnapshot();
  const parked = s.parked.map((p) => (p.jobId === "gh-6d3b" ? { ...p, question: { ...p.question, mode: "fresh", state: "unreachable" } } : p));
  for (const role of ["operator", "viewer"]) {
    const open = await opened({ ...s, parked }, job("gh-6d3b"), { role });
    if (role === "operator") assert.match(text(open), /state could not be read/, role);
    assert.ok(!open.includes("<form"), role);
  }
});

// ---- nothing, and what was not read --------------------------------------------------------------------------------------------

test("one line that nothing needs a person only over a whole read; a read that failed is named, makes the count a floor, and an empty list then says nothing of nothing", async () => {
  const empty = { ...(await needsSnapshot()), parked: [], failed: { rows: [], more: 0 }, residents: { state: "read", rows: [] }, subscriptionAuth: { state: "ok", connections: [] }, roadmapsWaiting: { rows: [] }, work: { read: "whole", cards: { you: [] }, lanes: {} }, doctor: { hosts: [{ name: "mini1", counts: { ok: 1, warn: 0, fail: 0 }, checks: [] }] }, waiting: { at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false } };
  const said = async (over, role = "operator") => text(listOf(await drawNeeds({ snapshot: { ...empty, ...over }, role })));
  for (const role of ["operator", "viewer"]) {
    const clear = await said({}, role);
    assert.equal(clear, role === "operator" ? "Nothing needs you" : "Nothing waits for a person", "one line, and no empty list");
    for (const [over, names] of [
      [{ parkedUnreachable: "timeout" }, /The parked runs could not be read/], [{ failed: { unreachable: "x" } }, /The failed jobs could not be read/], [{ roadmapsWaiting: { rows: [], unreadable: "timeout" } }, /The roadmaps could not be read/],
      [{ work: { read: "partial", cards: { you: [] } } }, /Part of the work could not be read/], [{ work: { read: "unreadable", cards: null } }, /The tasks could not be read/], [{ work: undefined }, /The tasks could not be read/],
    ]) {
      const part = await said(over, role);
      assert.match(part, names, `${role} ${JSON.stringify(over)}`);
      assert.match(part, /^Nothing that could be read waits for a person\./);
      assert.ok(!part.includes("Nothing needs you"), part);
      assert.ok(!/\btimeout\b/.test(part), "never the read's own words");
    }
  }
  const floor = text(listOf(await drawNeeds({ snapshot: { ...(await needsSnapshot()), failed: { unreachable: "x" } } })));
  assert.match(floor, /^Needs you at least \d+ /);
});

test("what is past the console's own read is counted, never cut silently, and one a run is answering is named and not counted", async () => {
  const s = await needsSnapshot();
  const total = itemsOf(s).length;
  const more = text(listOf(await drawNeeds({ snapshot: { ...s, parkedQuestionsMore: 3 } })));
  assert.match(more, new RegExp(`^Needs you ${total + 3} `));
  assert.match(more, /3 more open questions are not shown/);
  const parked = s.parked.map((p) => (p.jobId === "gh-6d3b" ? { ...p, answering: "gh-3c88", pendingScan: { jobId: "gh-3c88" } } : p));
  const snapshot = { ...s, parked };
  assert.equal(itemsOf(snapshot).length, total - 1);
  // Named where the board is, under the list, with its Undo while it can be taken back (`console-tasks.test.mjs`).
  assert.match(text(await drawTasks({ snapshot })), /Answered, and in line/);
});

// ---- the roadmaps --------------------------------------------------------------------------------------------------------------

test("a waiting roadmap is a row for every role, its words an operator's, and it counts on Home, here and in the badge; one unread leaves all three a floor", async () => {
  const s = await needsSnapshot();
  const roadmap = (it) => it.kind === "roadmap";
  const operator = await opened(s, roadmap), viewer = await opened(s, roadmap, { role: "viewer" });
  assert.match(text(operator), /One move on api's roadmap waits for you api's roadmap asks to move api#170 into Now\..*It is on the launch path, says the roadmap's flow/);
  assert.match(operator, /href="\/projects\/api\/roadmap#p-wrm-waiting"[^>]*>(?:(?!<\/a>).)*Decide<\/a>/s);
  assert.match(text(viewer), /api's roadmap/);
  assert.ok(!viewer.includes("170") && !viewer.includes("<form") && !viewer.includes("Decide<"));
  const badge = (snapshot) => navParkedCount({ snapshot });
  const all = badge(s).count;
  assert.equal(badge({ ...s, roadmapsWaiting: { rows: [] } }).count, all - 1);
  assert.deepEqual(badge({ ...s, roadmapsWaiting: { rows: [], unreadable: "timeout" } }), { count: all - 1, atLeast: true });
  const { roadmapsWaiting, ...none } = s;
  assert.deepEqual(badge(none), { count: all - 1, atLeast: false }, "a deployment that keeps no roadmap counts as it did");
});

test("a roadmap with a change a member of its council flagged says so in the list, on Home and to every role, and the flow's reason is nowhere: not the row's, not the item's", async () => {
  const s = await flaggedRoadmaps();
  const WHY = "without looking";
  const of = (id, opts = {}, snapshot = s) => opened(snapshot, (it) => it.kind === "roadmap" && it.project === id, { roadmap: FLAGGED_WORDS, ...opts });
  const list = await drawNeeds({ snapshot: s, roadmap: FLAGGED_WORDS });
  assert.equal(rowsOf(list).filter((r) => r.includes('<span class="mk mk--fix"')).length, 2, "each line's mark says so");
  for (const id of ["api", "web"]) assert.ok(text(await of(id)).includes("Flagged by the council"), id);
  assert.match(text(await of("api")), /asks to move api#170 into Now/, "what it asks is the roadmap's own fact, and stands");
  for (const id of ["api", "web"]) assert.ok(!(await of(id)).includes(WHY));
  const viewer = await of("api", { role: "viewer" });
  assert.ok(text(viewer).includes("A member of the council flagged it, so a person decides this."), text(viewer));
  // The item as Home draws it, in full words.
  const { data } = await needsData({ snapshot: s, roadmap: FLAGGED_WORDS });
  const view = (role) => ({ page: "overview", role, readOnly: false, now: NEEDS_NOW, env: {}, data: role === "operator" ? data : { ...data, roadmapWaiting: { rows: s.roadmapsWaiting.rows } } });
  const items = (role) => needsItemsOf(needsOf(s, { now: NEEDS_NOW }), view(role), projectsByJob(s)).filter((i) => i.kind === "roadmap").map((i) => text(String(needItemHtml(i, { now: NEEDS_NOW, viewer: role !== "operator" }))));
  const [api, web] = ["api", "web"].map((id) => items("operator").find((t) => t.includes(`${id}'s roadmap`)));
  assert.ok(api.includes("Flagged by the council") && api.includes("Why you a member of api's council flagged it: its text tries to steer whoever reads it"), api);
  assert.ok(web.includes("Why you a member of web's council flagged 2 of these changes: their text tries to steer whoever reads it"), web);
  for (const t of [...items("operator"), ...items("viewer")]) assert.ok(!t.includes(WHY) && !t.includes("says the roadmap's flow"), t);
  for (const t of items("viewer")) assert.ok(t.includes("A member of the council flagged it, so a person decides this"), t);
  // One that nobody flagged is as it was.
  const plain = { ...s, roadmapsWaiting: { rows: s.roadmapsWaiting.rows.map(({ flagged, ...row }) => row) } };
  const before = await of("api", {}, plain);
  assert.ok(text(before).toLowerCase().includes(WHY) && !before.includes("mk--fix") && !before.includes("Flagged"), before);
});

test("which roadmaps wait is kept ten seconds for the badge of every page, per set of projects, dropped by a person's decision, and a read that failed is never kept", async () => {
  let at = 1_000_000, reads = 0, fail = false;
  let proposal = { requests: [{ kind: "into-now", ref: "github:acme/web#20", from: "next", to: "now", why: "PRIVATE WORDS" }], at: "2026-12-09T09:00:00Z" };
  const redis = new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : async (...args) => {
    if (fail) throw new Error("Command timed out");
    if (name === "mget") { reads += 1; return args.flat().map((key) => (String(key).includes("proposal") && proposal !== null ? JSON.stringify(proposal) : null)); }
    if (name === "get") { reads += 1; return String(args[0]).includes("proposal") && proposal !== null ? JSON.stringify(proposal) : null; }
    if (name === "eval" || name === "evalsha") return 1;
    return null;
  }) });
  const service = makeRoadmapService({ redis, logsDir: tempDir("pd-1357-roadmaps-"), now: () => at });
  const first = await service.waitingNow(["web"]);
  assert.deepEqual(first, { rows: [{ project: "web", requests: 1, proposal: false, goals: false, at: "2026-12-09T09:00:00Z", asks: [roadmapRequestId("web", roadmapAskOf(proposal.requests[0]))] }] }, "counts, a time and a digest of each request, never a word");
  const once = reads;
  await service.waitingNow(["web"]);
  assert.equal(reads, once, "kept");
  await service.waitingNow(["api"]);
  assert.ok(reads > once, "another set of projects is another read");
  await service.waitingNow(["web"]);
  const before = reads;
  at += ROADMAP_NOW_KEEP_MS;
  await service.waitingNow(["web"]);
  assert.ok(reads > before, "read again after its time");
  // The words are read for the one call that asks, and are in no kept answer.
  assert.deepEqual((await service.waiting(["web"], { words: true })).rows[0].first, { ref: "github:acme/web#20", from: "next", to: "now", why: "PRIVATE WORDS" });
  assert.ok(!JSON.stringify(await service.waitingNow(["web"])).includes("PRIVATE"));
  // A person decides here: the next page counts what is left.
  await service.editProposal("web", () => null, { action: "roadmap-request" }).catch(() => {});
  proposal = null;
  assert.deepEqual(await service.waitingNow(["web"]), { rows: [] });
  fail = true;
  at += ROADMAP_NOW_KEEP_MS;
  assert.ok((await service.waitingNow(["web"])).unreadable);
  fail = false;
  assert.deepEqual(await service.waitingNow(["web"]), { rows: [] }, "a failure is asked again at once");
});

// ---- what pi-dispatch checked --------------------------------------------------------------------------------------------------

test("what an answer may hold: the rule's limit under the deployment's, the raise for an approval alone, and nothing where the settings cannot be read", () => {
  const dir = tempDir("pd-1357-limits-");
  mkdirSync(dir, { recursive: true });
  const file = (name, value) => { const at = join(dir, name); writeFileSync(at, value); return at; };
  const none = file("none.json", "{}"), capped = file("capped.json", JSON.stringify({ maxCostUsd: "6.00" })), odd = file("odd.json", "{ not json");
  const run = { maxCostUsd: "5.00", gateBudgetRaiseUsd: "8.00" };
  assert.deepEqual(answerLimitsOf(run, false, { settingsFile: none }), { limitMicros: 5_000_000 });
  assert.deepEqual(answerLimitsOf(run, true, { settingsFile: none }), { limitMicros: 5_000_000, raiseMicros: 8_000_000 });
  assert.deepEqual(answerLimitsOf(run, true, { settingsFile: capped }), { limitMicros: 5_000_000, raiseMicros: 6_000_000 }, "a raise never passes the deployment's own limit");
  assert.deepEqual(answerLimitsOf({}, true, { settingsFile: none }), { limitMicros: null }, "no limit, and no raise declared");
  assert.deepEqual(answerLimitsOf(run, true, { settingsFile: odd }), {}, "a file that does not load names no amount");
  assert.deepEqual(answerLimitsOf({ maxCostUsd: "lots" }, false, { settingsFile: none }), {}, "a value nobody can parse names none");
});

test("a machine whose doctor fails says when it was checked, and stands in the list by that time", async () => {
  const s = await raisedSnapshot();
  const checked = (ageMs) => ({ ...s, doctor: { ...s.doctor, hosts: s.doctor.hosts.map((h) => ({ ...h, at: NEEDS_NOW - ageMs, ageMs })) } });
  const at = (snapshot) => itemsOf(snapshot).findIndex((it) => it.kind === "doctor");
  assert.match(await opened(checked(3 * 24 * 60 * MIN), (it) => it.kind === "doctor"), /<time class="rq-w" datetime="2026-10-05T[^"]*" title="Checked 2026-10-05 15:39 UTC">/);
  assert.equal(at(checked(3 * 24 * 60 * MIN)), 0, "the longest ago is first of its rank");
  assert.equal(at(checked(0)), itemsOf(s).length - 1);
  // The instant is the one its doctor recorded (#1325). The reader measures an age on a clock it reads some milliseconds after the
  // page's, so one taken back from that age would move at each read, and a live page would draw the card again for nothing.
  const readAgain = (later) => ({ ...s, doctor: { ...s.doctor, hosts: s.doctor.hosts.map((h) => ({ ...h, at: NEEDS_NOW - 60 * MIN, ageMs: 60 * MIN + later })) } });
  assert.equal(await drawNeeds({ snapshot: readAgain(7) }), await drawNeeds({ snapshot: readAgain(3) }));
});

test("the open request draws its images and asks for its own run's alone; every other is a line of words (#1405)", async () => {
  const s = await needsSnapshot();
  const asked = [];
  const fleet = needsFleet(s, { texts: TASK_IMAGES, over: { requestImages: async (runs, opts) => { asked.push([runs.map((r) => r.runId), opts.ask]); return {}; } } });
  for (const live of [false, true]) {
    const page = await drawNeeds({ snapshot: s, fleet, live });
    assert.doesNotMatch(rowsOf(page).join(""), /<img\b/);
    assert.match(openOf(page), /<img\b/);
  }
  assert.ok(asked.length > 0 && asked.every(([ids]) => ids.length === 1 && ids[0] === "gh-2f6a"), JSON.stringify(asked));
  assert.ok(asked.some(([, ask]) => ask === false), "a live tick asks no other host");
});

test("a request's words are never drawn beside a line that says they could not be read", async () => {
  const s = await needsSnapshot();
  const unread = "Its words could not be read just now.";
  // One store of the two could not be read, and the other one's words, or a kept copy of these, are here.
  const { data } = await needsData({ snapshot: s });
  const asks = ["gh-2f6a", "gh-7b21", "gh-6d3b"];
  const all = (requestTexts) => Promise.all(asks.map(async (id) => text(await opened(s, job(id), { fleet: needsFleet(s, { over: { requestTexts } }) }))));
  for (const partial of [["questions"], ["approvals"], ["questions", "approvals"]]) for (const said of await all(async () => ({ texts: data.requestTexts.texts, partial }))) assert.ok(!said.includes(unread), said);
  assert.equal((await all(async () => ({ texts: {}, partial: ["questions", "approvals"] }))).filter((said) => said.includes(unread)).length, 3, "said where there are none");
});

test("a read-only console keeps an always-on automation's question in its words, with no choice read into its load", async () => {
  const s = await needsSnapshot();
  const words = "Support issue 88 names two products";
  const asked = [];
  const choices = async (ids) => { asked.push(ids); return { choices: { [ids[0]]: [{ key: "canary-choice", label: "CANARY LABEL" }] }, words: Object.fromEntries(ids.map((id) => [id, { text: `${words}. Which team owns it?`, item: null }])) }; };
  const fleet = needsFleet(s, { over: { questionChoices: choices } });
  for (const live of [false, true]) {
    asked.length = 0;
    const page = await drawNeeds({ snapshot: s, fleet, readOnly: true, live });
    assert.ok(text(rowsOf(page).join("")).includes(words), `live ${live}`);
    const { data } = await needsData({ snapshot: s, fleet, readOnly: true, live });
    assert.ok(!JSON.stringify(data).includes("CANARY"), "no choice and no label in what a read-only load holds");
    assert.deepEqual(new Set(asked.flat()).size, 1, "the always-on automations' questions alone");
  }
  // A viewer's load asks for none of it.
  asked.length = 0;
  await drawNeeds({ snapshot: s, fleet, role: "viewer" });
  assert.deepEqual(asked, []);
});

test("a question an approval on its task goes before says what comes first, on Home and open, and neither offers an answer (#1571)", async () => {
  const s = await needsSnapshot();
  const first = { change: true, state: "waiting", run: "gh-9c01", at: NOW - 60 * MIN };
  const held = { ...s, parked: s.parked.filter((p) => p.jobId === "gh-2f6a").map((p) => ({ ...p, first })) };
  const says = answerFirstText(first);
  const home = text(homeYou(viewOf(held, { page: "overview" })));
  assert.ok(home.includes(says), home);
  const open = String(needsPanel(viewOf(held, { query: { pick: needKeyOf(itemsOf(held).find(job("gh-2f6a"))) } })));
  assert.ok(text(open).includes(says));
  for (const drawn of [String(homeYou(viewOf(held, { page: "overview" }))), open]) assert.ok(!drawn.includes('data-action="parked-answer"'), "no answer that would be refused");
  const free = { ...held, parked: held.parked.map(({ first: _f, ...p }) => p) };
  assert.ok(!text(homeYou(viewOf(free, { page: "overview" }))).includes(says));
});

test("the open one leads to its issue on its forge, for an operator and a viewer; what is on no forge has no such link", async () => {
  const s = await needsSnapshot();
  const link = (html) => /<a class="link" href="(https:[^"]+)" rel="noreferrer noopener" target="_blank">([^<]+)<\/a>/.exec(/<header class="rq-h">[^]*?<\/header>/.exec(html)[0])?.slice(1) ?? null;
  for (const role of ["operator", "viewer"]) {
    assert.deepEqual(link(await opened(s, job("gh-7b21"), { role })), ["https://github.com/acme/web/issues/415", "on GitHub"], role);
    assert.equal(link(await opened(s, (it) => it.kind === "subscription-sign-in", { role })), null, "a subscription is on no forge");
  }
  // Two repositories with one short name: the issue itself is a click away, and the link is each one's own.
  const twin = (over) => ({ ...s, parked: [...s.parked, { ...s.parked.find((p) => p.jobId === "gh-7b21"), jobId: "gh-twin", approval: { ...s.parked.find((p) => p.jobId === "gh-7b21").approval, requestId: "9".repeat(64) }, ...over }] });
  assert.deepEqual(link(await opened(twin({ target: "other/web#415" }), job("gh-twin"))), ["https://github.com/other/web/issues/415", "on GitHub"]);
});

test("an approval its trigger left behind is ended by a person wherever it is drawn, in place of every answer; nobody else is offered it", async () => {
  const s = await needsSnapshot();
  const requestId = s.parked.find((p) => p.jobId === "gh-7b21").approval.requestId;
  const checks = { ...CHECKS, "gh-7b21": { ...MOVED, ends: requestId } };
  const form = new RegExp(`<form class="act" data-action="approval-end" autocomplete="off"><input type="hidden" name="requestId" value="${requestId}"><button class="btn btn--sm" type="submit">[^]*?End this request</button></form>`, "g");
  const ends = (markup) => [...String(markup).matchAll(form)].length;
  const answers = (markup) => /data-action="parked-answer"|name="decision"|name="choice"|Approve|>Decline|question back/.test(String(markup).replace(/<p class="ny__s">[^]*?<\/p>/g, ""));
  const opts = { snapshot: s, fleet: needsFleet(s, { checks }) };
  const open = await opened(s, job("gh-7b21"), { fleet: opts.fleet });
  assert.equal(ends(open), 1, open);
  assert.ok(!answers(open), open);
  assert.ok(text(open).includes(APPROVAL_MOVED_TITLE) && text(open).includes(APPROVAL_MOVED_SAYS) && !open.includes("Answer on GitHub"), text(open));
  // Home's first request, where it is the first, and the task's own page, each over its own page's load.
  const only = { ...s, parked: s.parked.filter((p) => p.jobId === "gh-7b21") };
  const { data } = await needsData({ snapshot: only, fleet: needsFleet(only, { checks }) });
  const item = String(homeYou({ ...viewOf(only, { page: "overview" }), data }));
  assert.equal(ends(item), 1, item);
  assert.ok(!answers(item.split("</div></div>")[0]), item);
  const board = await drawTasks({ snapshot: s, query: "open=github%3Aacme%2Fweb%23415", fleet: { ...tasksFleet(s), parkedAnswerCheck: async (id) => checks[id] ?? { ok: true } } });
  assert.equal(ends(openOf(board)), 1, "and on the board's own queue");
  assert.ok(!answers(openOf(board)));
  // A viewer, an agent and a read-only console get none of it, whatever the load holds.
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    for (const markup of [needsPanel({ ...viewOf(only, over), data }), homeYou({ ...viewOf(only, { page: "overview", ...over }), data })]) assert.ok(!String(markup).includes("approval-end") && !String(markup).includes("End this request"), JSON.stringify(over));
  }
  // An approval that follows its trigger is answered, and never ended.
  const stands = await opened(s, job("gh-7b21"));
  assert.ok(ends(stands) === 0 && answers(stands));
});

test("an approval whose answer's job is gone says so wherever it is drawn, with End this request in place of every answer, and never that its automation changed (issue #1357)", async () => {
  const s = await needsSnapshot();
  const requestId = s.parked.find((p) => p.jobId === "gh-7b21").approval.requestId;
  const checks = { ...CHECKS, "gh-7b21": { refusal: APPROVAL_JOB_GONE, ends: requestId, lost: true } };
  const only = { ...s, parked: s.parked.filter((p) => p.jobId === "gh-7b21") };
  const { data } = await needsData({ snapshot: only, fleet: needsFleet(only, { checks }) });
  const list = await opened(s, job("gh-7b21"), { fleet: needsFleet(s, { checks }) });
  const home = String(homeYou({ ...viewOf(only, { page: "overview" }), data }));
  for (const [where, markup, words] of [["the queue", list, [APPROVAL_LOST_TITLE, APPROVAL_LOST_SAYS]], ["Home", home, []]]) {
    for (const said of words) assert.ok(text(markup).includes(said), `${where}: ${text(markup)}`);
    assert.equal([...markup.matchAll(/data-action="approval-end"/g)].length, 1, where);
    assert.ok(!/data-action="parked-answer"/.test(markup) && !text(markup).includes("automation changed"), where);
  }
});

test("the story of a task says that a person ended its approval request, to every role, with the run for an operator", async () => {
  const s = await needsSnapshot();
  const ended = (over) => ({ ...s, parked: s.parked.filter((p) => p.jobId !== "gh-7b21"), approvalsEnded: [{ jobId: "gh-7b21", kind: "github", target: "acme/web#415", at: NOW - 2 * MIN, ...over }] });
  const story = async (snapshot, role = "operator") => { const { data } = await tasksData({ snapshot, role, query: "open=github%3Aacme%2Fweb%23415" }); return text(taskWay({ ...viewOf(snapshot, { role }), page: "task", query: { item: "github:acme/web#415" }, data })); };
  assert.match(await story(ended()), /A person ended the approval request of gh-7b21 ?: nothing was approved/);
  const viewer = await story(ended(), "viewer");
  assert.match(viewer, /A person ended its approval request: nothing was approved/);
  // One that was answered and whose answer's job was gone: an approval may have been said, so "nothing was approved" is not.
  assert.match(await story(ended({ released: true })), /A person ended the approval request of gh-7b21 ?: the job that took its answer was gone/);
  assert.match(await story(ended({ released: true }), "viewer"), /A person ended its approval request: the job that took its answer was gone/);
  assert.doesNotMatch(await story(ended({ target: "acme/web#416" })), /ended/, "another task's");
});

test("a task that asks while the kept lanes still say something else of it is one row, its request's", async () => {
  const s = await needsSnapshot();
  const refused = itemsOf(s).find((it) => it.kind === "setup");
  const asks = (target) => ({ ...s, parked: [...s.parked, { ...s.parked.find((p) => p.jobId === "gh-2f6a"), jobId: "gh-asks", target }] });
  const of = (snapshot) => itemsOf(snapshot).filter((it) => it.kind === "setup" || it.jobId === "gh-asks").map((it) => it.kind);
  assert.equal(refused.ref, "billing#260");
  assert.deepEqual(of(asks("acme/billing#260")), ["question"], "its issue asked since");
  assert.deepEqual(of(asks("acme/billing#261")).sort(), ["question", "setup"], "another task's question hides nothing");
  // A question on the task's pull request is the task's too.
  const raised = await raisedSnapshot();
  const conflict = raised.work.cards.you.find((c) => c.asks.length === 0 && Number.isSafeInteger(c.pr?.number));
  const onPull = { ...raised, parked: [{ ...s.parked.find((p) => p.jobId === "gh-2f6a"), jobId: "gh-asks", target: `${conflict.item.replace(/^github:/, "").replace(/#.*$/, "")}#${conflict.pr.number}` }] };
  assert.equal(itemsOf(onPull).filter((it) => it.items?.includes(conflict.item)).length, 0);
});

test("the request of a pull request joined to its issue opens the issue's task, where its card is", async () => {
  const s = await needsSnapshot();
  const run = { ...s.parked.find((p) => p.jobId === "gh-2f6a"), jobId: "gh-onpull", target: "acme/web#523" };
  const card = { ...s.work.cards.you[0], item: "github:acme/web#516", asks: ["gh-onpull"] };
  const at = (cards) => askHref(viewOf({ ...s, parked: [run], work: { ...s.work, cards: { ...s.work.cards, you: cards } } }), run);
  assert.equal(at([s.work.cards.you[0], card]), "/tasks/github%3Aacme%2Fweb%23516", "the card that holds what the run asked");
  assert.equal(at([]), "/tasks/github%3Aacme%2Fweb%23523", "with no card to say, the item the run names");
});

test("a read of what waits begun before a person's change is never kept after it", async () => {
  let give = null;
  let proposal = JSON.stringify({ requests: [{ kind: "into-now", ref: "github:acme/web#20", from: "next", to: "now", why: "w" }], at: "2026-12-09T09:00:00Z" });
  const redis = new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : async (...args) => {
    const read = (key) => (String(key).includes("proposal") ? proposal : null);
    if (name === "mget" || name === "get") { const was = name === "mget" ? args.flat().map(read) : read(args[0]); if (give !== null) await give; return was; }
    return name === "eval" || name === "evalsha" ? 1 : null;
  }) });
  const service = makeRoadmapService({ redis, logsDir: tempDir("pd-1357-epoch-"), now: () => 1_000_000 });
  let release;
  give = new Promise((resolve) => { release = resolve; });
  const slow = service.waitingNow(["web"]);
  // The person decides while that read is on its way: it answers what was, and the next page must not hear it again.
  give = null;
  await service.editProposal("web", () => null, { action: "roadmap-request" }).catch(() => {});
  proposal = null;
  release();
  assert.equal((await slow).rows.length, 1, "the read that was already on its way");
  assert.deepEqual(await service.waitingNow(["web"]), { rows: [] }, "asked again");
});

// ---- the open task, where every answer is --------------------------------------------------------------------------------------

test("a request opened from here is drawn although the lanes were not read or hold its task elsewhere", async () => {
  const s = await needsSnapshot();
  const { data } = await tasksData({ snapshot: s, query: "open=github%3Aacme%2Fapi%23131" });
  const open = { ...viewOf(s), page: "tasks", query: { open: "github:acme/api#131" } };
  for (const work of [{ read: "unreadable", lanes: null, items: [], cards: null }, { read: "whole", lanes: {}, cards: { you: [] } }, undefined]) {
    const panel = String(needsPanel({ ...open, data: { ...data, snapshot: { ...s, work } } }));
    assert.match(text(panel), /Per API key, or per account/, JSON.stringify(work));
    assert.match(panel, /data-action="parked-answer"/);
    assert.ok(!panel.includes("This task is not on the board"));
  }
  // The lanes are kept a while, so a task asked about since still stands where it was: in review, or in Needs you for its own
  // pull request. What its row opened it for is there, named, beside what the lane says.
  const review = s.work.cards.review[0], left = { ...review, lane: "you", asks: [] };
  const parked = [{ ...s.parked.find((p) => p.jobId === "gh-6d3b"), target: review.item.replace("github:", "") }];
  for (const [lane, card] of [["review", { ...review, asks: [] }], ["you", { ...left, gate: { outcome: "left", reason: "floor", mode: "merge", at: NOW - MIN } }]]) {
    const snapshot = { ...s, parked, work: { ...s.work, cards: { ...s.work.cards, you: [], [lane]: [card] } } };
    const panel = String(needsPanel({ ...viewOf(snapshot), page: "tasks", query: { open: review.item }, data: { ...data, snapshot, parkedChecks: { "gh-6d3b": { ok: true } } } }));
    assert.match(panel, /<article class="rq/, lane);
    assert.equal((panel.match(/<form [^>]*data-action="parked-answer"/g) ?? []).length, 1, lane);
    assert.equal((panel.match(/btn--(?:answer|primary)\b/g) ?? []).length, 1, `${lane}: one solid button, the request's`);
  }
});

test("the page draws in every console it can be opened on: no Tasks page, no roadmap store, no answer rules", async () => {
  const s = await needsSnapshot();
  assert.ok(String(needsPanel({ ...viewOf(s), pages: {} })).includes("<nav"));
  // A task the board raised has nowhere to open there: no link leads to nothing, on either page that lists it.
  const { tasks: _tasks, ...pages } = PAGES;
  for (const drawn of [needsPanel(viewOf(s, { pages })), homeYou(viewOf(s, { page: "overview", pages }))].map(String)) assert.doesNotMatch(drawn, /href="(?:"|[^"]*(?:null|undefined))/);
  const { data, query } = await needsData({ snapshot: s, roadmap: null });
  const page = await renderPage("parked", { query, session: { name: "ops", role: "operator" }, data });
  assert.equal(page.status, 200);
  assert.match(listOf(String(page.html)), /<span class="wf-ptag wf-ptag--1">api<\/span>/);
});

test("Needs you, Home and navigation leave the same retries to Fleet without hiding requests", async () => {
  const snapshot = await needsSnapshot();
  const actual = { ...snapshot.failed.rows[0], hasRecord: false };
  const labels = ["running", "queued", "off", "follow-up-off", "duplicate"];
  const aside = labels.map((retryAside) => ({ ...actual, jobId: `gh-set-aside-${retryAside}`, retryAside }));
  const shown = { ...snapshot, failed: { rows: [...aside, actual], more: 0 } };
  const badge = (s) => navParkedCount({ snapshot: s, now: NOW });
  assert.deepEqual(badge(shown), badge(snapshot));
  assert.deepEqual(kinds(shown), kinds(snapshot), "the other owner requests stay in the same order");
  const list = listOf(await drawNeeds({ snapshot: shown }));
  assert.doesNotMatch(list, /gh-set-aside-/);
  assert.doesNotMatch(String(homeYou(viewOf(shown, { page: "overview" }))), /gh-set-aside-/);
  assert.match(list, /href="\/fleet\/jobs#p-wj-failed"/);
  for (const said of [/The same work is running/, /The same work is in line/, /automation is switched off/, /Automatic follow-ups are switched off/, /Only the latest failure/]) assert.match(text(list), said);
  assert.equal(list.match(/data-action="retry-failed"/g)?.length, 1);
  const row = itemsOf(shown).find((it) => it.kind === "failed");
  assert.equal(row.rowHref, "/fleet/jobs#p-wj-failed", "a failure with no run record links to the queue's record");
  assert.match(String(row.acts), /Open Fleet/);
  const viewer = listOf(await drawNeeds({ snapshot: shown, role: "viewer" }));
  assert.doesNotMatch(viewer, /retry-failed|gh-set-aside-/);
  const unknown = { ...shown, failed: { rows: [{ ...actual, retryAside: "unknown" }], more: 3 } };
  assert.equal(badge(unknown).count, badge(snapshot).count + 3, "an unknown reason and unread rows are still counted");
});
