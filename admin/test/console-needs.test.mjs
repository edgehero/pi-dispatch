import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PAGES, renderPage } from "../src/console/pages.mjs";
import { LIVE_DEFAULTS } from "../src/console/live.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { homeYou } from "../src/console/panels/home.mjs";
import { askHref, needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { NEEDS_ROWS, NEEDS_WORDS, NEED_STATES, needsChecked, needsHow, needsList, needsPageOf, needsReads, needsStates } from "../src/console/panels/needs.mjs";
import { parkedCheckRows } from "../src/console/panels/parked.mjs";
import { tasksBoard, taskPanel } from "../src/console/panels/tasks.mjs";
import { navParkedCount } from "../src/console/shell.mjs";
import { answerLimitsOf } from "../src/read-model.mjs";
import { makeRoadmapService, ROADMAP_NOW_KEEP_MS } from "../src/roadmap-view.mjs";
import { roadmapAskOf, roadmapRequestId } from "@edgehero/pi-dispatch/roadmap-request";
import { FLAGGED_WORDS, NEEDS_NOW, MANY_ASKED, drawNeeds, flaggedRoadmaps, manySnapshot, needsData, needsFleet, needsSnapshot, raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { CHECKS, MOVED, TASK_IMAGES, tasksData, tasksFleet } from "./helpers/task-goldens.mjs";
import { APPROVAL_LOST_SAYS, APPROVAL_LOST_SHORT, APPROVAL_LOST_TITLE, APPROVAL_MOVED_SAYS, APPROVAL_MOVED_SHORT, APPROVAL_MOVED_TITLE, NEED_GROUPS, needGroupOf, needItemHtml } from "../src/console/needs-you.mjs";
import { APPROVAL_JOB_GONE } from "../src/job-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Tasks > Needs you (issue #1357, the WorkRequests card) at the address the Parked page had: one list of everything a person
// can clear, in Home's order, a page at a time, with nothing a role may not read, and what it stands on said where a read
// failed. Over the canned fleet the goldens draw (`helpers/needs-goldens.mjs`), at a fixed instant.

const MIN = 60_000;
const NOW = NEEDS_NOW;
const text = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const panelOf = (page, id) => { const at = page.indexOf(`id="${id}" data-panel`); assert.ok(at > 0, id); return page.slice(at, page.indexOf("</section>", at)); };
/** The list's panel as it is read shut: what its ? opens is a definition, held in `console-page-parts.test.mjs`. */
const listOf = (page) => panelOf(page, "p-wrq-needs").replace(/<details class="wf-tip".*?<\/details>/s, "");
const rowsOf = (page) => listOf(page).match(/<tr data-slot-here>[^]*?<\/tr>/g) ?? [];
/** The rows of all three tabs (issue #1573), in the tabs' order. */
const everyRow = async (opts = {}) => (await Promise.all(Object.keys(NEED_GROUPS).map((kind) => drawNeeds({ ...opts, query: `kind=${kind}` })))).flatMap(rowsOf);
const viewOf = (snapshot, over = {}) => ({ page: "parked", role: "operator", readOnly: false, query: {}, env: {}, now: NOW, pages: PAGES, ...over, data: { snapshot, ...(over.data ?? {}) } });
const kinds = (snapshot, over) => needsPageOf(viewOf(snapshot, over)).items.map((it) => it.kind);

// ---- the list ------------------------------------------------------------------------------------------------------------------

test("one list, most urgent first: every item Home would draw, in the same order, with what the board's lane raises among them", async () => {
  const s = await needsSnapshot();
  const items = needsPageOf(viewOf(s)).items;
  assert.deepEqual(items.map((it) => [it.kind, it.ref]), [
    ["question", "api#131"], ["approval", "web#415"], ["roadmap", "api's roadmap"], ["failed", "gh-7c21"], ["resident", "ops-desk"], ["question", "docs#88"], ["setup", "billing#260"], ["subscription-sign-in", "claude-team"], ["resident-question", "inbox-desk"],
  ], "the nine things the card draws, each once");
  const rank = (it) => ({ blocking: 0, high: 1 })[it.prio] ?? 2;
  for (const [i, it] of items.entries()) if (i > 0) {
    const before = items[i - 1];
    assert.ok(rank(before) < rank(it) || (rank(before) === rank(it) && (before.at ?? Infinity) <= (it.at ?? Infinity)), `${before.ref} before ${it.ref}`);
  }
  // Home's five are the first of the tab's own, in this order, and each is in one tab alone (issue #1573).
  for (const kind of Object.keys(NEED_GROUPS)) {
    const own = items.filter((it) => needGroupOf(it) === kind);
    const home = text(homeYou(viewOf(s, { page: "overview", query: { kind } })));
    const at = own.slice(0, 5).map((it) => home.indexOf(it.ref));
    assert.ok(at.every((x, i) => x >= 0 && (i === 0 || x > at[i - 1])), `${kind}: ${at}`);
    for (const it of items.filter((other) => needGroupOf(other) !== kind)) assert.ok(!home.includes(it.ref), `${it.ref} is not in ${kind}`);
  }
});

test("what the lanes raise itself is a row of each kind, and a failed job whose task the setup refused is one row, the job's", async () => {
  assert.deepEqual([...new Set(kinds(await raisedSnapshot()))].sort(), ["checks-failed", "conflict", "doctor", "follow-ups-stopped", "merge-left", "setup", "subscription-used", "task-end", "wait-unclear"]);
  const s = await needsSnapshot();
  const refused = needsPageOf(viewOf(s)).items.find((it) => it.kind === "setup");
  const job = { jobId: refused.runId, queue: "pi-jobs", endedAt: NOW - MIN, attemptsMade: 1, attempts: 1, reason: "egress-proxy-stopped", hasRecord: true, target: "acme/billing#260", outcome: "failed", supersededBy: null };
  const both = { ...s, failed: { rows: [job], more: 0 } };
  const items = needsPageOf(viewOf(both)).items;
  assert.equal(items.filter((it) => it.kind === "setup").length, 0, "the refusal is not listed beside its job");
  const [row] = items.filter((it) => it.jobId === job.jobId);
  assert.equal(row.kind, "failed");
  const page = await drawNeeds({ snapshot: both, query: "kind=do" });
  const html = rowsOf(page).find((r) => r.includes(job.jobId));
  assert.match(html, /data-action="retry-failed"/, "its way on");
  assert.match(text(html), /egress|proxy/, "and why its task stopped");
  // The run's other lane facts stand: only the one whose job is listed gives way.
  assert.ok(needsPageOf(viewOf({ ...both, failed: { rows: [{ ...job, jobId: "gh-other" }], more: 0 } })).items.some((it) => it.kind === "setup"));
});

test("every row says what it is, how urgent, what it holds up and how long, and for an operator has its one way on", async () => {
  for (const snapshot of [await needsSnapshot(), await raisedSnapshot()]) {
    const rows = await everyRow({ snapshot });
    assert.equal(rows.length, needsPageOf(viewOf(snapshot)).items.length);
    for (const row of rows) {
      const cells = row.match(/<td[^>]*>[^]*?<\/td>/g);
      assert.equal(cells.length, 6, row);
      assert.match(cells[0], /<span class="mk mk--(?:ask|decide|fix)" role="img" aria-label="[^"]+"/);
      assert.match(cells[1], /<(?:a class="link" href|b)/, "its reference");
      assert.match(text(cells[2]), /^(?:blocking|high|normal|low)$/);
      assert.ok(text(cells[3]) !== "" && text(cells[4]) !== "", row);
      assert.match(cells[5], /<(?:a class="btn|form class="act")/, "a way on");
    }
    for (const kind of Object.keys(NEED_GROUPS)) assert.ok((listOf(await drawNeeds({ snapshot, query: `kind=${kind}` })).match(/btn--(?:answer|primary)\b/g) ?? []).length <= 1, "one solid button a card");
  }
});

test("the actions a row posts are the console's own, with the fields each reads, and the preview opens above the table", async () => {
  const page = await drawNeeds();
  assert.match(listOf(page), /<div class="wt-wrap" role="region" aria-label="[^"]+" tabindex="0" data-slot-above>/);
  const forms = (await everyRow()).join("").match(/<form class="act"[^]*?<\/form>/g);
  assert.ok(forms.length >= 4);
  for (const form of forms) {
    const action = ACTIONS.find((a) => a.name === /data-action="([^"]+)"/.exec(form)[1]);
    assert.ok(action, form);
    for (const [, name] of form.matchAll(/\sname="([^"]+)"/g)) assert.ok(action.fields.includes(name), `${action.name}: ${name}`);
  }
  // An approval's amount is named where the planner's check read it, and never made up.
  assert.match(text(listOf(page)), /Raise the limit from \$5\.00 to \$8\.00 for one run/);
  const s = await needsSnapshot();
  const unnamed = text(listOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks: { "gh-7b21": { ok: true } } }) })));
  assert.match(unnamed, /Approval for budget-raise/);
  assert.ok(!/Approve \$/.test(unnamed) && /Approve/.test(unnamed));
});

// ---- a page at a time ----------------------------------------------------------------------------------------------------------

test("past twenty rows the list is a page at a time, saying which of how many, and an address past the end is the last page", async () => {
  const s = await manySnapshot();
  const of = (part) => needsPageOf(viewOf(s, { query: part === undefined ? {} : { part } }));
  assert.deepEqual([of().shown.length, of(2).shown.length, of(2).from, of(99).part], [NEEDS_ROWS, MANY_ASKED - NEEDS_ROWS, NEEDS_ROWS, 2]);
  assert.equal(new Set([...of().shown, ...of(2).shown].map((it) => it.ref + it.refTitle)).size, MANY_ASKED, "every one is on a page");
  const first = listOf(await drawNeeds({ snapshot: s }));
  assert.match(text(first), /1 to 20 of 23/);
  assert.match(first, /href="\/parked\?kind=decide&amp;part=2"/, "the next page of this tab");
  const last = listOf(await drawNeeds({ snapshot: s, query: "part=2" }));
  assert.match(text(last), /21 to 23 of 23/);
  assert.match(last, /<a class="btn[^>]*href="\/parked\?kind=decide">/, "the way back is the tab's own address");
  assert.ok(!last.includes("btn--answer"), "one solid button, on the most urgent row");
});

test("a load reads the words and the checks of the rows its page draws and of the request it checks, and of no others", async () => {
  const s = await manySnapshot();
  const asked = { texts: null, checks: [] };
  const fleet = needsFleet(s, { over: { requestTexts: async (ids) => ((asked.texts = ids), { texts: {} }), parkedAnswerCheck: async (id) => (asked.checks.push(id), { ok: true }) } });
  await needsData({ snapshot: s, fleet, query: "part=2" });
  const drawn = needsPageOf(viewOf(s, { query: { part: 2 } })).shown.map((it) => it.request.jobId);
  const top = needsPageOf(viewOf(s)).items[0].request.jobId;
  assert.deepEqual(asked.checks.slice().sort(), [...drawn, top].sort());
  assert.equal(asked.texts.questions.length, drawn.length + 1);
  assert.deepEqual(asked.texts.approvals, []);
  assert.ok(needsReads(s, {}, NOW).runs.size <= NEEDS_ROWS);
  // The fleet chat reads the page to name every request, so its load checks the first ones of them all, whatever the page.
  const chat = [];
  await needsData({ snapshot: s, fleet: { ...fleet, parkedAnswerCheck: async (id) => (chat.push(id), { ok: true }) }, chat: true, query: "part=2" });
  assert.deepEqual(chat.slice().sort(), parkedCheckRows(s).map((p) => p.jobId).sort());
});

test("a row cuts a request's words and its task has them whole; a name of any length stays in its cell", async () => {
  const s = await manySnapshot();
  const long = "W".repeat(400);
  const texts = Object.fromEntries(s.parked.map((p) => [p.question.id, { text: long, request: { blocks: [] } }]));
  const page = listOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts }) }));
  assert.ok(page.includes(`“${"W".repeat(NEEDS_WORDS)}…”`) && !page.includes("W".repeat(NEEDS_WORDS + 1)));
  const open = String(taskPanel({ ...viewOf(s, { page: "tasks", query: { open: `github:${s.parked[2].target}` }, data: { requestTexts: { texts } } }) }));
  assert.ok(open.includes(long));
  // Words that escape six-fold, on every row: one live event of the list stays far from the stream's buffer, which a panel
  // past it is cut from and sent again for ever.
  const quotes = Object.fromEntries(s.parked.map((p) => [p.question.id, { text: '"'.repeat(4000), request: { blocks: [] } }]));
  const event = Buffer.byteLength(`data: ${JSON.stringify({ id: "p-wrq-needs", html: listOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { texts: quotes }) })) })}\n\n`);
  assert.ok(event < LIVE_DEFAULTS.maxBufferBytes / 8, `${event} bytes`);
});

// ---- what each role reads ------------------------------------------------------------------------------------------------------

test("a viewer, an agent and a live load's viewer read marks, references, kinds, priority, counts and waits: no title, no words, no form", async () => {
  const s = await needsSnapshot();
  const secrets = ["Per API key, or per account", "Raise this task's limit", "Which site should host", "Support issue 88", "it is on the launch path", "docs or the main site", "$8.00", "Export limit"];
  const operator = text(listOf(await drawNeeds({ snapshot: s })));
  assert.ok(secrets.slice(0, 5).every((x) => operator.includes(x)), operator);
  for (const role of ["viewer", "agent"]) {
    const page = await drawNeeds({ snapshot: s, role });
    const said = text(page.slice(page.indexOf("<main"), page.indexOf("</main>")));
    for (const secret of secrets) assert.ok(!said.includes(secret), `${role}: ${secret}`);
    assert.ok(!listOf(page).includes("<form") && !listOf(page).includes('class="btn'), `${role}: nothing to press`);
    assert.equal(rowsOf(page).length, rowsOf(await drawNeeds({ snapshot: s })).length, `${role}: the same rows`);
    // A subscription's wait is a row of each; an agent reads that it is one, and never which.
    for (const { id } of s.subscriptionAuth.connections) assert.equal(listOf(page).includes(id), role !== "agent" && operator.includes(id), `${role}: ${id}`);
    for (const word of ["api#131", "Question", "blocking", "2 items", "An operator decides each of these"]) assert.ok(said.includes(word), `${role}: ${word}`);
    assert.doesNotMatch(text(listOf(page)).replace("Needs you, most urgent first", ""), /\byour?\b/i, `${role}: nothing here is theirs to do`);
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
  const shared = text(needsList({ ...viewOf(s, { role: "viewer" }), data: live.data }));
  for (const secret of secrets) assert.ok(!shared.includes(secret), `a viewer's tab of a live load: ${secret}`);
});

test("a console that takes no change keeps each ask and says why there is nothing to press: no form, no choice and no suggestion", async () => {
  const page = await drawNeeds({ readOnly: true });
  const list = listOf(page);
  // Whatever the load held: one whose checks said ok draws no form here either.
  const s = await needsSnapshot();
  const { data } = await needsData({ snapshot: s });
  for (const drawn of [list, String(needsList({ ...viewOf(s, { readOnly: true }), data }))]) {
    assert.ok(!drawn.includes("<form") && !drawn.includes("data-action") && !/>(?:Answer|Approve(?! a change)[^<]*|Decline|Retry|Resume)</.test(drawn), drawn);
    for (const ref of ["api%23131", "web%23415"]) assert.match(drawn, new RegExp(`<a class="btn btn--sm" href="/tasks/github%3Aacme%2F${ref}">(?:(?!</a>).)*Open</a>`), "the way to read it stays");
    assert.match(drawn, /<a class="btn btn--sm" href="\/automation\/residents\/inbox-desk">(?:(?!<\/a>).)*Open its page<\/a>/, "and to an automation's question, on its page");
  }
  assert.match(text(list), /Per API key, or per account/);
  assert.match(text(list), /This console is read-only: the choices are made on one that takes changes\./);
  assert.ok(!text(panelOf(page, "p-wrq-checked")).includes("Answering holds"), "what an answer holds is for the one who may give it");
  for (const word of ["pi suggests", "Per account<"]) assert.ok(!list.includes(word), word);
});

test("a request says when it cannot be answered here, and is never a button that would refuse", async () => {
  const s = await needsSnapshot();
  const draw = async (checks) => rowsOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks }) }));
  const row = (rows, ref) => rows.find((r) => r.includes(`>${ref}</a>`));
  const refused = await draw({ "gh-2f6a": { refusal: "answer on the forge instead" }, "gh-7b21": { refusal: "its data has expired" } });
  for (const ref of ["api#131", "web#415"]) {
    assert.match(text(row(refused, ref)), /It cannot be answered here: its task says why\./, ref);
    assert.ok(!row(refused, ref).includes("<form") && !/>(?:Answer|Approve[^<]*)</.test(row(refused, ref)) && />Open</.test(row(refused, ref)), ref);
    assert.ok(!row(refused, ref).includes("forge instead"), "its sentence is on its task, whole");
  }
  const unread = await draw({ "gh-7b21": { unreachable: true } });
  assert.ok(!row(unread, "web#415").includes("<form"), "an approval's buttons wait for the check");
});

test("a fresh question whose record was not read can be looked at and not answered, for every role", async () => {
  const s = await needsSnapshot();
  const parked = s.parked.map((p) => (p.jobId === "gh-6d3b" ? { ...p, question: { ...p.question, mode: "fresh", state: "unreachable" } } : p));
  for (const role of ["operator", "viewer"]) {
    const row = rowsOf(await drawNeeds({ snapshot: { ...s, parked }, role })).find((r) => r.includes(">docs#88</a>"));
    assert.match(text(row), /Its question's state could not be read, so it may be answered already\./, role);
    assert.ok(!/>Answer</.test(row), role);
  }
});

// ---- nothing, and what was not read --------------------------------------------------------------------------------------------

test("All clear only over a whole read; a read that failed is named, makes the count a floor, and an empty list then says nothing of nothing", async () => {
  const empty = { ...(await needsSnapshot()), parked: [], failed: { rows: [], more: 0 }, residents: { state: "read", rows: [] }, subscriptionAuth: { state: "ok", connections: [] }, roadmapsWaiting: { rows: [] }, work: { read: "whole", cards: { you: [] }, lanes: {} }, doctor: { hosts: [{ name: "mini1", counts: { ok: 1, warn: 0, fail: 0 }, checks: [] }] }, waiting: { at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false } };
  const said = async (over, role = "operator") => text(listOf(await drawNeeds({ snapshot: { ...empty, ...over }, role })));
  for (const role of ["operator", "viewer"]) {
    const clear = await said({}, role);
    assert.match(clear, /most urgent first 0 /, clear);
    assert.match(clear, /Nothing needs you All clear\. Nothing waits for a person\./, role);
    for (const [over, names] of [
      [{ parkedUnreachable: "timeout" }, /The parked runs could not be read/], [{ failed: { unreachable: "x" } }, /The failed jobs could not be read/], [{ roadmapsWaiting: { rows: [], unreadable: "timeout" } }, /The roadmaps could not be read/],
      [{ work: { read: "partial", cards: { you: [] } } }, /Part of the work could not be read/], [{ work: { read: "unreadable", cards: null } }, /The tasks could not be read/], [{ work: undefined }, /The tasks could not be read/],
    ]) {
      const part = await said(over, role);
      assert.match(part, names, `${role} ${JSON.stringify(over)}`);
      assert.match(part, /most urgent first not known Nothing that could be read waits for a person\./);
      assert.ok(!part.includes("All clear") && !part.includes("Nothing needs you"), part);
      assert.ok(!/\btimeout\b/.test(part), "never the read's own words");
    }
  }
  const floor = text(listOf(await drawNeeds({ snapshot: { ...(await needsSnapshot()), failed: { unreachable: "x" } } })));
  assert.match(floor, /most urgent first at least \d+ /);
});

test("what is past the console's own read is counted, never cut silently, and one a run is answering is named and not counted", async () => {
  const s = await needsSnapshot();
  const total = needsPageOf(viewOf(s)).items.length;
  const more = text(listOf(await drawNeeds({ snapshot: { ...s, parkedQuestionsMore: 3 } })));
  assert.match(more, new RegExp(`most urgent first ${total + 3} `));
  assert.match(more, /3 more open questions are not shown/);
  const parked = s.parked.map((p) => (p.jobId === "gh-6d3b" ? { ...p, answering: "gh-3c88", pendingScan: { jobId: "gh-3c88" } } : p));
  const page = await drawNeeds({ snapshot: { ...s, parked } });
  assert.equal((await everyRow({ snapshot: { ...s, parked } })).length, total - 1);
  assert.match(listOf(page), /Being answered now: <a class="link" href="\/tasks\/github%3Aacme%2Fdocs%2388">docs#88<\/a> by <a class="link code" href="\/run\?id=gh-3c88">gh-3c88<\/a>\./);
});

// ---- the roadmaps --------------------------------------------------------------------------------------------------------------

test("a waiting roadmap is a row for every role, its words an operator's, and it counts on Home, here and in the badge; one unread leaves all three a floor", async () => {
  const s = await needsSnapshot();
  const row = (page) => rowsOf(page).find((r) => r.includes("/projects/api/roadmap#p-wrm-waiting"));
  const operator = row(await drawNeeds({ snapshot: s })), viewer = row(await drawNeeds({ snapshot: s, role: "viewer" }));
  assert.match(text(operator), /Move api#170 from Next to Now.*it is on the launch path|api#170.*launch path/);
  assert.match(operator, />Decide</);
  assert.match(text(viewer), /api's roadmap It waits with 1 request Roadmap/);
  assert.ok(!viewer.includes("170") && !viewer.includes("btn"));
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
  const of = (page, id) => rowsOf(page).find((r) => r.includes(`/projects/${id}/roadmap#p-wrm-waiting`));
  const MARK = '<span class="mk mk--fix" aria-hidden="true">';
  const list = await drawNeeds({ snapshot: s, roadmap: FLAGGED_WORDS });
  for (const id of ["api", "web"]) assert.ok(of(list, id).includes(MARK) && text(of(list, id)).includes("Flagged by the council"), text(of(list, id)));
  assert.match(text(of(list, "api")), /Move api#170 into Now/, "what it asks is the roadmap's own fact, and stands");
  assert.ok(!list.includes(WHY));
  const viewer = await drawNeeds({ snapshot: s, roadmap: FLAGGED_WORDS, role: "viewer" });
  assert.ok(of(viewer, "api").includes(MARK) && text(of(viewer, "api")).includes("A member of the council flagged it, so a person decides this.") && !viewer.includes(">Flagged by the council<"));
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
  const before = of(await drawNeeds({ snapshot: plain, roadmap: FLAGGED_WORDS }), "api");
  assert.ok(before.includes(WHY) && !before.includes(MARK) && !before.includes("Flagged"));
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

test("Checked by pi-dispatch is of the most urgent question or approval: who asked, what waits behind it, what an answer holds, its end, and what was held back", async () => {
  const s = await needsSnapshot();
  const { data } = await needsData({ snapshot: s });
  const view = (over = {}) => ({ ...viewOf(s), ...over, data });
  const op = text(needsChecked(view()));
  assert.match(op, /^Checked by pi-dispatch, on api#131/);
  assert.match(op, /by gh-2f6a ?, triage on mini1/);
  assert.match(op, /1 run on api#131: gh-2f9b/);
  assert.match(op, /30 days after it was asked/);
  assert.match(op, /Answering holds/);
  for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!text(needsChecked(view(over))).includes("Answering holds"));
  assert.ok(!text(needsChecked(view({ role: "viewer" }))).includes("Held back"), "what its words held is an operator's");
  // With only an approval left, its end is its own request's, whatever its trigger says now or whichever stands at its place.
  const approvals = { ...s, parked: s.parked.filter((p) => p.reason === "awaiting-approval") };
  const [asking] = approvals.parked;
  const ends = async (over = {}, snapshot = approvals) => { const got = await needsData({ snapshot, fleet: needsFleet(snapshot, { over }) }); return /Expires (.*?)(?: Held back| Each part)/.exec(text(needsChecked({ ...viewOf(snapshot), data: got.data })))[1]; };
  assert.equal(await ends(), "15 Oct 15:27 UTC , when it is declined by itself");
  assert.equal(await ends({}, { ...approvals, triggers: { triggers: [] } }), "15 Oct 15:27 UTC , when it is declined by itself", "a trigger gone or changed since moves nothing");
  let asked = null;
  assert.equal(await ends({ approvalEnds: async (ids) => ((asked = ids), { ends: { [asking.approval.requestId]: null } }) }), "never by itself: it was asked with no deadline");
  assert.deepEqual(asked, [asking.approval.requestId], "read for the one request the panel is about");
  for (const lost of [{ approvalEnds: async () => ({ unreachable: true }) }, { approvalEnds: async () => ({ ends: {} }) }, { approvalEnds: undefined }]) assert.equal(await ends(lost), "not known: its request was not read here");
  // Every role reads when it ends: a time and no word.
  const viewer = await needsData({ snapshot: approvals, role: "viewer" });
  assert.match(text(needsChecked({ ...viewOf(approvals, { role: "viewer" }), data: viewer.data })), /Expires 15 Oct 15:27 UTC/);
  // A waiting read that was cut says at least, and one that failed says so.
  assert.match(text(needsChecked({ ...view(), data: { ...data, snapshot: { ...s, waiting: { unreachable: "x" } } } })), /not known: the waiting jobs could not be read/);
});

test("Checked says an answer holds nothing where none can be given here, and what is not known is said", async () => {
  const s = await needsSnapshot();
  const holds = async (check, over = (p) => p) => {
    const snapshot = { ...s, parked: s.parked.map((p) => (p.jobId === "gh-2f6a" ? over(p) : p)) };
    const { data } = await needsData({ snapshot, fleet: needsFleet(snapshot, { checks: { "gh-2f6a": check } }) });
    return /Answering holds (.*?) Expires/.exec(text(needsChecked({ ...viewOf(snapshot), data })))[1];
  };
  assert.equal(await holds({ ok: true, limitMicros: 1_000_000 }), "1 job slot and up to $1.00 , its limit");
  assert.equal(await holds({ refusal: "its trigger is gone; nothing was queued" }), "nothing: it cannot be answered here, and its task says why");
  const unread = "not known: whether it can be answered here was not read";
  assert.equal(await holds({ unreachable: true }), unread);
  assert.equal(await holds({ ok: true, limitMicros: 1_000_000 }, (p) => ({ ...p, pendingScan: { unknown: true }, answering: null })), unread);
  // A fresh question is answered on its record, which no check of a run is read for.
  const fresh = (state) => (p) => ({ ...p, question: { ...p.question, mode: "fresh", state } });
  assert.equal(await holds(undefined, fresh("open")), "1 job slot; its preview says how much money");
  assert.equal(await holds(undefined, fresh(null)), unread);
});

test("an agent's copy of the waiting jobs names no item, so what waits behind a request is not known there, never nothing", async () => {
  const s = await needsSnapshot();
  const { data } = await needsData({ snapshot: s, role: "agent" });
  const own = text(needsChecked({ ...viewOf(s, { role: "agent" }), data }));
  assert.match(own, /Waiting behind it not known here: the waiting jobs' items are not in this copy/);
  assert.doesNotMatch(own, /nothing on|1 run on/);
  // With nothing waiting anywhere there is nothing to leave out.
  const idle = { ...s, waiting: { ...s.waiting, rows: [] } };
  const got = await needsData({ snapshot: idle, role: "agent" });
  assert.match(text(needsChecked({ ...viewOf(idle, { role: "agent" }), data: got.data })), /Waiting behind it nothing on api#131/);
});

test("a machine whose doctor fails says when it was checked, and stands in the list by that time", async () => {
  const s = await raisedSnapshot();
  const checked = (ageMs) => ({ ...s, doctor: { ...s.doctor, hosts: s.doctor.hosts.map((h) => ({ ...h, at: NEEDS_NOW - ageMs, ageMs })) } });
  const at = (snapshot) => needsPageOf(viewOf(snapshot)).items.findIndex((it) => it.kind === "doctor");
  const row = (await everyRow({ snapshot: checked(3 * 24 * 60 * MIN) })).find((r) => r.includes("Docker"));
  assert.match(row, /checked <time datetime="2026-10-05T[^"]*" title="Checked 2026-10-05 15:39 UTC">Mon 15:39 UTC<\/time>/);
  assert.equal(at(checked(3 * 24 * 60 * MIN)), 0, "the longest ago is first of its rank");
  assert.equal(at(checked(0)), needsPageOf(viewOf(s)).items.length - 1);
  // The instant is the one its doctor recorded (#1325). The reader measures an age on a clock it reads some milliseconds after the
  // page's, so one taken back from that age would move at each read, and a live page would draw the card again for nothing.
  const readAgain = (later) => ({ ...s, doctor: { ...s.doctor, hosts: s.doctor.hosts.map((h) => ({ ...h, at: NEEDS_NOW - 60 * MIN, ageMs: 60 * MIN + later })) } });
  assert.equal(await drawNeeds({ snapshot: readAgain(7) }), await drawNeeds({ snapshot: readAgain(3) }));
});

test("a request with images is a row of its words: the list draws no image and asks no machine for one, and Checked says what was held back (#1405)", async () => {
  const s = await needsSnapshot();
  let asked = 0;
  const fleet = needsFleet(s, { texts: TASK_IMAGES, over: { requestImages: async () => { asked += 1; return {}; } } });
  for (const live of [false, true]) {
    const page = await drawNeeds({ snapshot: s, fleet, live });
    assert.ok(text(rowsOf(page).find((r) => r.includes(">api#131<"))).includes("“"), "its words");
    assert.doesNotMatch(page, /<img\b/);
  }
  assert.equal(asked, 0);
  const { data } = await needsData({ snapshot: s, fleet });
  const held = /Held back (.*?) Each part/.exec(text(needsChecked({ ...viewOf(s), data })))[1];
  assert.equal(held, "no secrets found; 1 image: 1 is an SVG; 3 links kept, never fetched");
});

test("a request's words are never drawn beside a line that says they could not be read", async () => {
  const s = await needsSnapshot();
  const unread = "Its words could not be read just now.";
  // One store of the two could not be read, and the other one's words, or a kept copy of these, are here.
  const rows = async (requestTexts) => rowsOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { over: { requestTexts } }) }));
  const { data } = await needsData({ snapshot: s });
  for (const partial of [["questions"], ["approvals"], ["questions", "approvals"]]) {
    const all = await rows(async () => ({ texts: data.requestTexts.texts, partial }));
    assert.ok(all.some((r) => r.includes("“")), "its words are drawn");
    for (const r of all) assert.ok(!(r.includes("“") && text(r).includes(unread)), text(r));
  }
  const none = await rows(async () => ({ texts: {}, partial: ["questions", "approvals"] }));
  assert.equal(none.filter((r) => text(r).includes(unread)).length, 3, "said where there are none");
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
    assert.ok(text(rowsOf(page).find((r) => r.includes("inbox-desk"))).includes(words), `live ${live}`);
    const { data } = await needsData({ snapshot: s, fleet, readOnly: true, live });
    assert.ok(!JSON.stringify(data).includes("CANARY"), "no choice and no label in what a read-only load holds");
    assert.deepEqual(new Set(asked.flat()).size, 1, "the always-on automations' questions alone");
  }
  // A viewer's load asks for none of it.
  asked.length = 0;
  await drawNeeds({ snapshot: s, fleet, role: "viewer" });
  assert.deepEqual(asked, []);
});

test("each row leads to its issue on its forge, for an operator and a viewer, and names the repository whole where two share its short name", async () => {
  const s = await needsSnapshot();
  const link = (r) => /<small><a class="link" href="([^"]+)" rel="noreferrer noopener" target="_blank">([^<]+)<\/a><\/small>/.exec(r)?.slice(1) ?? null;
  for (const role of ["operator", "viewer"]) {
    const rows = await everyRow({ snapshot: s, role });
    assert.deepEqual(link(rows.find((r) => r.includes(">web#415<"))), ["https://github.com/acme/web/issues/415", "On GitHub"], role);
    assert.deepEqual(link(rows.find((r) => r.includes(">billing#260<"))), ["https://github.com/acme/billing/issues/260", "On GitHub"], `${role}: what the board raises too`);
    assert.equal(link(rows.find((r) => r.includes("claude-team"))), null, "a subscription is on no forge");
  }
  const twin = (over) => ({ ...s, parked: [...s.parked, { ...s.parked.find((p) => p.jobId === "gh-7b21"), jobId: "gh-twin", ...over }] });
  const pair = async (over) => rowsOf(await drawNeeds({ snapshot: twin(over), role: "viewer" })).filter((r) => r.includes(">web#415<")).map((r) => link(r)?.[1] ?? text(/<small>(?!.*<small>)([^<]*)<\/small>/.exec(r)?.[1] ?? "")).sort();
  assert.deepEqual(await pair({ target: "other/web#415" }), ["acme/web#415 on GitHub", "other/web#415 on GitHub"]);
  // A forge this deployment has no address for has no link, and is still named where the name alone would mislead.
  assert.deepEqual(await pair({ kind: "gitlab" }), ["acme/web#415 on GitHub", "acme/web#415 on GitLab"]);
});

test("an approval says that its named choices are on its task too, to the person who may choose", async () => {
  const s = await needsSnapshot();
  const row = async (opts = {}) => text(rowsOf(await drawNeeds({ snapshot: s, ...opts })).find((r) => r.includes(">web#415<")));
  const named = "Its task has its named choices too.";
  const { data } = await needsData({ snapshot: s });
  const id = s.parked.find((p) => p.jobId === "gh-7b21").approval.requestId;
  const texts = (choices) => ({ ...data.requestTexts.texts, [id]: { summary: "Raise it?", request: { choices } } });
  const withChoices = (choices) => needsFleet(s, { texts: texts(choices) });
  assert.ok((await row({ fleet: withChoices([{ key: "ship", label: "Ship what works" }]) })).includes(named));
  assert.ok(!(await row({ fleet: withChoices([]) })).includes(named));
  for (const opts of [{ readOnly: true }, { role: "viewer" }]) assert.ok(!(await row({ ...opts, fleet: withChoices([{ key: "ship", label: "Ship what works" }]) })).includes("named choices"));
});

test("an approval its trigger left behind is ended by a person wherever it is drawn, in place of every answer; nobody else is offered it", async () => {
  const s = await needsSnapshot();
  const requestId = s.parked.find((p) => p.jobId === "gh-7b21").approval.requestId;
  const checks = { ...CHECKS, "gh-7b21": { ...MOVED, ends: requestId } };
  const form = new RegExp(`<form class="act" data-action="approval-end" autocomplete="off"><input type="hidden" name="requestId" value="${requestId}"><button class="btn btn--sm" type="submit">[^]*?End this request</button></form>`, "g");
  const ends = (markup) => [...String(markup).matchAll(form)].length;
  const answers = (markup) => /data-action="parked-answer"|name="decision"|name="choice"|Approve|>Decline|question back/.test(String(markup).replace(/<p class="ny__s">[^]*?<\/p>/g, ""));
  const opts = { snapshot: s, fleet: needsFleet(s, { checks }) };
  // The list's row: what stands in its way, and the one button.
  const row = rowsOf(await drawNeeds(opts)).find((r) => r.includes(">web#415<"));
  assert.equal(ends(row), 1, row);
  assert.ok(!answers(row), row);
  assert.ok(text(row).includes(APPROVAL_MOVED_SHORT) && !text(row).includes("its task says why"), text(row));
  // Home's item, the board's card and the open task, each over its own page's load.
  const { data } = await needsData(opts);
  const item = String(homeYou({ ...viewOf(s, { page: "overview" }), data })).split('<li class="ny" data-slot-here>').find((li) => li.includes("web#415</a>"));
  assert.equal(ends(item), 1, item);
  assert.ok(!answers(item) && text(item).includes(APPROVAL_MOVED_SHORT), item);
  const open = "open=github%3Aacme%2Fweb%23415";
  const task = await tasksData({ snapshot: s, query: open, fleet: { ...tasksFleet(s), parkedAnswerCheck: async (id) => checks[id] ?? { ok: true } } });
  const board = { ...viewOf(s), page: "tasks", query: { open: "github:acme/web#415" }, data: task.data };
  const card = String(tasksBoard(board)).match(/<article class="tk ny[^]*?<\/article>/g).find((a) => a.includes("web#415"));
  assert.equal(ends(card), 1, card);
  assert.ok(!answers(card), card);
  const panel = String(taskPanel(board));
  assert.equal(ends(panel), 1, panel);
  assert.ok(!answers(panel), panel);
  assert.ok(text(panel).includes(APPROVAL_MOVED_TITLE) && text(panel).includes(APPROVAL_MOVED_SAYS) && !panel.includes("Answer on GitHub"), text(panel));
  const said = text(needsChecked({ ...viewOf({ ...s, parked: s.parked.filter((p) => p.jobId === "gh-7b21") }), data: { ...data, snapshot: { ...s, parked: s.parked.filter((p) => p.jobId === "gh-7b21") } } }));
  assert.match(said, /Answering holds nothing: its automation changed or moved since pi asked, so nobody can approve it/);
  // A viewer, an agent and a read-only console get none of it, whatever the load holds.
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) {
    for (const markup of [needsList({ ...viewOf(s, over), data }), homeYou({ ...viewOf(s, { page: "overview", ...over }), data }), tasksBoard({ ...board, ...over }), taskPanel({ ...board, ...over })]) assert.ok(!String(markup).includes("approval-end") && !String(markup).includes("End this request"), JSON.stringify(over));
  }
  // An approval that follows its trigger is answered, and never ended.
  const stands = rowsOf(await drawNeeds({ snapshot: s })).find((r) => r.includes(">web#415<"));
  assert.ok(ends(stands) === 0 && answers(stands));
});

test("an approval whose answer's job is gone says so wherever it is drawn, with End this request in place of every answer, and never that its automation changed (issue #1357)", async () => {
  const s = await needsSnapshot();
  const requestId = s.parked.find((p) => p.jobId === "gh-7b21").approval.requestId;
  const checks = { ...CHECKS, "gh-7b21": { refusal: APPROVAL_JOB_GONE, ends: requestId, lost: true } };
  const { data } = await needsData({ snapshot: s, fleet: needsFleet(s, { checks }) });
  const only = { ...s, parked: s.parked.filter((p) => p.jobId === "gh-7b21") };
  const open = { ...viewOf(s), page: "tasks", query: { open: "github:acme/web#415" }, data: (await tasksData({ snapshot: s, query: "open=github%3Aacme%2Fweb%23415", fleet: { ...tasksFleet(s), parkedAnswerCheck: async (id) => checks[id] ?? { ok: true } } })).data };
  const row = rowsOf(await drawNeeds({ snapshot: s, fleet: needsFleet(s, { checks }) })).find((r) => r.includes(">web#415<"));
  const home = String(homeYou({ ...viewOf(s, { page: "overview" }), data })).split('<li class="ny" data-slot-here>').find((li) => li.includes("web#415</a>"));
  for (const [where, markup, words] of [["the list", row, [APPROVAL_LOST_SHORT]], ["Home", home, [APPROVAL_LOST_SHORT]], ["the open task", String(taskPanel(open)), [APPROVAL_LOST_TITLE, APPROVAL_LOST_SAYS]]]) {
    for (const said of words) assert.ok(text(markup).includes(said), `${where}: ${text(markup)}`);
    assert.equal([...markup.matchAll(/data-action="approval-end"/g)].length, 1, where);
    assert.ok(!/data-action="parked-answer"/.test(markup) && !text(markup).includes("automation changed"), where);
  }
  const checked = text(needsChecked({ ...viewOf(only), data: { ...data, snapshot: only } }));
  assert.match(checked, /Answering holds nothing: the job that took its answer is gone/);
  assert.match(checked, /never by itself: the job that could end it is gone/);
});

test("the story of a task says that a person ended its approval request, to every role, with the run for an operator", async () => {
  const s = await needsSnapshot();
  const ended = (over) => ({ ...s, parked: s.parked.filter((p) => p.jobId !== "gh-7b21"), approvalsEnded: [{ jobId: "gh-7b21", kind: "github", target: "acme/web#415", at: NOW - 2 * MIN, ...over }] });
  const story = async (snapshot, role = "operator") => { const { data } = await tasksData({ snapshot, role, query: "open=github%3Aacme%2Fweb%23415" }); return text(/<ol class="wf-story">[^]*?<\/ol>/.exec(String(taskPanel({ ...viewOf(snapshot, { role }), page: "tasks", query: { open: "github:acme/web#415" }, data })))?.[0] ?? ""); };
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
  const refused = needsPageOf(viewOf(s)).items.find((it) => it.kind === "setup");
  const asks = (target) => ({ ...s, parked: [...s.parked, { ...s.parked.find((p) => p.jobId === "gh-2f6a"), jobId: "gh-asks", target }] });
  const of = (snapshot) => needsPageOf(viewOf(snapshot)).items.filter((it) => it.kind === "setup" || it.jobId === "gh-asks").map((it) => it.kind);
  assert.equal(refused.ref, "billing#260");
  assert.deepEqual(of(asks("acme/billing#260")), ["question"], "its issue asked since");
  assert.deepEqual(of(asks("acme/billing#261")).sort(), ["question", "setup"], "another task's question hides nothing");
  // A question on the task's pull request is the task's too.
  const raised = await raisedSnapshot();
  const conflict = raised.work.cards.you.find((c) => c.asks.length === 0 && Number.isSafeInteger(c.pr?.number));
  const onPull = { ...raised, parked: [{ ...s.parked.find((p) => p.jobId === "gh-2f6a"), jobId: "gh-asks", target: `${conflict.item.replace(/^github:/, "").replace(/#.*$/, "")}#${conflict.pr.number}` }] };
  assert.equal(needsPageOf(viewOf(onPull)).items.filter((it) => it.items?.includes(conflict.item)).length, 0);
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

test("the seventeen states a request can be in, in the card's order, and none of them waits for a later release", () => {
  assert.deepEqual(NEED_STATES.map(([, title]) => title), ["Awaiting a decision", "Awaiting approval", "A To do", "With the council", "Settled by the council", "Back in shadow", "Advised", "Flagged", "Too little context", "The council did not run", "Parts held back", "From an older runner", "Expired", "Withdrawn", "As a viewer", "On a read-only console", "Nothing needs you"]);
  assert.deepEqual(NEED_STATES.filter(([, , said]) => said.includes("waits for #")).map(([, title]) => title), []);
  const drawn = String(needsStates(viewOf(null)));
  assert.equal((drawn.match(/<article class="stt">/g) ?? []).length, 17);
  assert.ok(!drawn.includes("<button") && !drawn.includes("<a "), "nothing to press on a state that is not there");
  // To a viewer they speak of the person who decides, never of the reader.
  for (const role of ["viewer", "agent"]) for (const panel of [needsStates, needsHow]) assert.doesNotMatch(text(panel(viewOf(null, { role }))).replace("Nothing needs you", ""), /\byour?\b/i, `${role} ${panel.name}`);
});

// ---- the open task, where every answer is --------------------------------------------------------------------------------------

test("a request opened from here is drawn although the lanes were not read or hold its task elsewhere", async () => {
  const s = await needsSnapshot();
  const { data } = await tasksData({ snapshot: s, query: "open=github%3Aacme%2Fapi%23131" });
  const open = { ...viewOf(s), page: "tasks", query: { open: "github:acme/api#131" } };
  for (const work of [{ read: "unreadable", lanes: null, items: [], cards: null }, { read: "whole", lanes: {}, cards: { you: [] } }, undefined]) {
    const panel = String(taskPanel({ ...open, data: { ...data, snapshot: { ...s, work } } }));
    assert.match(text(panel), /Per API key, or per account/, JSON.stringify(work));
    assert.match(panel, /data-action="parked-answer"/);
    assert.ok(!panel.includes("This task is not on the board"));
  }
  // The lanes are kept a while, so a task asked about since still stands where it was: in review, or in Needs you for its own
  // pull request. What its row opened it for is there, named, beside what the lane says.
  const review = s.work.cards.review[0], left = { ...review, lane: "you", asks: [] };
  const parked = [{ ...s.parked.find((p) => p.jobId === "gh-6d3b"), target: review.item.replace("github:", "") }];
  for (const [lane, card] of [["review", { ...review, asks: [] }], ["you", { ...left, gate: { outcome: "left", reason: "floor", mode: "merge", at: NOW - MIN } }]]) {
    const snapshot = { ...s, parked, work: { ...s.work, cards: { ...s.work.cards, [lane]: [card] } } };
    const panel = String(taskPanel({ ...viewOf(snapshot), page: "tasks", query: { open: review.item }, data: { ...data, snapshot, parkedChecks: { "gh-6d3b": { ok: true } } } }));
    assert.match(panel, /<span class="ny__kind">Decide · Information needed<\/span>/, lane);
    assert.equal((panel.match(/<form class="act field"[^>]*data-action="parked-answer"/g) ?? []).length, 1, lane);
    assert.equal((panel.match(/btn--(?:answer|primary)\b/g) ?? []).length, 1, `${lane}: one solid button, the request's`);
  }
});

test("the page draws in every console it can be opened on: no Tasks page, no roadmap store, no answer rules", async () => {
  const s = await needsSnapshot();
  const html = String(needsList({ ...viewOf(s), pages: {} }));
  assert.ok(html.includes("api#131"));
  // A task the board raised has nowhere to open there: its reference is text, on both pages that list it, never a link to nothing.
  const { tasks: _tasks, ...pages } = PAGES;
  for (const drawn of [needsList(viewOf(s, { pages, query: { kind: "do" } })), homeYou(viewOf(s, { page: "overview", pages, query: { kind: "do" } }))].map(String)) {
    assert.match(text(drawn), /billing#260/);
    assert.doesNotMatch(drawn, /href="(?:"|[^"]*(?:null|undefined))/);
    assert.doesNotMatch(drawn, /<a[^>]*>\s*billing#260/);
  }
  const { data, query } = await needsData({ snapshot: s, roadmap: null });
  const page = await renderPage("parked", { query, session: { name: "ops", role: "operator" }, data });
  assert.equal(page.status, 200);
  assert.match(text(listOf(String(page.html))), /api's roadmap/);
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
  const home = String(homeYou(viewOf(shown, { page: "overview", query: { kind: "do" } })));
  const list = listOf(await drawNeeds({ snapshot: shown, query: "kind=do" }));
  for (const html of [home, list]) {
    assert.doesNotMatch(html, /gh-set-aside-/);
    assert.match(html, /href="\/fleet\/jobs#p-wj-failed"/);
    assert.match(text(html), /The same work is running/);
    assert.match(text(html), /The same work is in line/);
    assert.match(text(html), /automation is switched off/);
    assert.match(text(html), /Automatic follow-ups are switched off/);
    assert.match(text(html), /Only the latest failure/);
    assert.equal(html.match(/data-action="retry-failed"/g)?.length, 1);
  }
  const row = needsPageOf(viewOf(shown)).items.find((it) => it.kind === "failed");
  assert.equal(row.rowHref, "/fleet/jobs#p-wj-failed", "a failure with no run record links to the queue's record");
  assert.match(String(row.acts), /Open Fleet/);
  const viewer = listOf(await drawNeeds({ snapshot: shown, role: "viewer", query: "kind=do" }));
  assert.doesNotMatch(viewer, /retry-failed|gh-set-aside-/);
  const unknown = { ...shown, failed: { rows: [{ ...actual, retryAside: "unknown" }], more: 3 } };
  assert.equal(badge(unknown).count, badge(snapshot).count + 3, "an unknown reason and unread rows are still counted");
});
