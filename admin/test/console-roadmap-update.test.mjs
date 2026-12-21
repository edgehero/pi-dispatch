import assert from "node:assert/strict";
import { test } from "node:test";
import { hrefOf, matchPagePath } from "../src/console/addresses.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_CHANGE_WORDS, ROADMAP_PLAN_WORDS, ROADMAP_SNAPSHOT_ITEM_WORDS, ROADMAP_SNAPSHOT_WORDS, UPDATE_ROWS_MAX, roadmapUpdateModel } from "../src/console/panels/roadmap-update.mjs";
import { ROADMAP_CHANGE_OUTCOMES, ROADMAP_PLAN_KEYS } from "@edgehero/pi-dispatch/roadmap-plan";
import { buildRoadmapSnapshot } from "../../worker/src/roadmap-snapshot.mjs";
import { ROADMAP_ITEM_LOG_ROWS } from "../src/roadmap-view.mjs";

// Issue #1363: the newest update of a project's roadmap on its own page, as the WorkRoadmapRun card draws it: each change with its
// reason (an operator's) and result, what the flow read, the checks worker code made, and the roadmap in its other states.

const NOW = Date.UTC(2026, 9, 8, 12);
const AT = "2026-10-08T06:00:00.000Z";
const JOB = `repeat:roadmap-web:${Date.parse(AT)}`;
const R = (n) => `github:acme/web#${n}`;
const lanes = { now: [R(1)], next: [R(2), R(3), R(5)], later: [R(4)], notPlanned: [{ ref: R(9), why: "nobody asked since June" }] };
const roadmap = { version: 1, project: "web", lanes, why: { [R(2)]: "the launch needs exports", [R(4)]: "not on the launch's path" }, forecast: {}, dependsOn: {} };
const item = (n, extra = {}) => ({ ref: R(n), member: "github:acme/web", kind: "issue", draft: false, updatedAt: NOW, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const changes = [
  { ref: R(2), from: "later", to: "next", kind: "next-later", outcome: "applied" },
  { ref: R(4), from: "next", to: "later", kind: "next-later", outcome: "applied" },
  { ref: R(3), from: "next", to: "now", kind: "into-now", outcome: "request" },
  { ref: R(5), from: "later", to: "next", kind: "next-later", outcome: "clamped" },
  { ref: R(6), from: "later", to: "next", kind: "next-later", outcome: "clamped" },
  { ref: R(7), from: "next", to: "later", kind: "next-later", outcome: "pinned" },
];
const row = { at: AT, project: "web", id: "2222222222222222", from: "1111111111111111", writer: { kind: "roadmap-job", jobId: JOB }, outcome: "applied", applied: 2, clamped: true, requests: 1, changes };
const before = { at: "2026-10-07T06:00:00.000Z", project: "web", id: "1111111111111111", from: null, writer: { kind: "roadmap-job", jobId: "repeat:roadmap-web:1" }, outcome: "applied", applied: 0, clamped: 0, requests: 0, changes: [] };
const between = { at: "2026-10-07T12:00:00.000Z", project: "web", id: "1111111111111111", from: "later", to: "next", ref: R(3), kind: "person-move", outcome: "applied", writer: { kind: "person", by: "alice" } };
const proposal = { basis: "2222222222222222", roadmap: null, requests: [{ kind: "into-now", ref: R(3), from: "next", to: "now", why: "it is on the launch path" }], changes: [changes[2]], at: AT, jobId: JOB };
const facts = { at: AT, cut: false, repos: [{ member: "github:acme/web", state: "read", done: "read" }], items: [1, 2, 3, 4, 5, 6, 7, 9].map((n) => item(n, n === 2 ? { blockedBy: [R(1)] } : {})), done: [{ ref: R(8), member: "github:acme/web", kind: "issue", closedAt: Date.parse("2026-10-08T01:00:00.000Z"), reason: "completed" }] };

function read(over = {}) {
  return { current: { id: "2222222222222222", at: AT, roadmap }, proposal, pins: { [R(7)]: "next" }, last: { at: AT, outcome: "applied", reason: null, jobId: JOB, mirror: { ref: R(100), outcome: "written" } }, log: [row, between, before], facts, drive: { journal: [], compared: [] }, ...over };
}
function data({ mode = "keep", r = read(), run = { record: { jobId: JOB, dollars: { settledMicros: 310_000, reservedMicros: 400_000 } } }, active = [], extra = {} } = {}) {
  return {
    now: NOW,
    snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode, goals: "Stable exports.", nowLimit: 2, movesPerUpdate: 2, alone: ["reorder", "next-later", "add-later"] } }] }, triggers: { triggers: [{ index: 3, id: "roadmap-web", type: "cron", roadmap: "web" }] }, parked: [], active },
    roadmap: r,
    ...(run === null ? {} : { roadmapUpdateRun: run }),
    ...extra,
  };
}
async function page(d, { role = "operator", readOnly = false } = {}) {
  const parsed = parsePageQuery("project-roadmap-update", new URLSearchParams("id=web"));
  assert.ok(parsed.query, parsed.refusal);
  const result = await renderPage("project-roadmap-update", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: d, readOnly, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}
const panel = (html, id) => {
  const at = html.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(at >= 0, `${id} is drawn`);
  return html.slice(at, html.indexOf("</section>", at));
};
const rows = (html) => panel(html, "p-wru-changes").split("<tr>").slice(2);
const checks = (html) => panel(html, "p-wru-judge").split("</ul>")[0].split("<li>").slice(1).map((li) => [/#i-([a-z-]+)/.exec(li)[1], /<b>([^<]+)<\/b>/.exec(li)[1]]);
const tile = (html, title) => {
  const p = panel(html, "p-wru-states");
  const at = p.indexOf(`<b>${title}</b>`);
  assert.ok(at > 0, `the tile ${title}`);
  return p.slice(p.lastIndexOf('<article class="stt">', at), p.indexOf("</article>", at));
};

test("its address is under the project's roadmap, and the Roadmap tab's Last update opens it", async () => {
  assert.equal(hrefOf("project-roadmap-update", { id: "web" }), "/projects/web/roadmap/update");
  assert.deepEqual(matchPagePath("/projects/web/roadmap/update"), { name: "project-roadmap-update", key: "id", value: "web" });
  assert.match(parsePageQuery("project-roadmap-update", new URLSearchParams("id=Web!")).refusal, /id must be a project id/);
  assert.match(parsePageQuery("project-roadmap-update", new URLSearchParams("id=web&job=x")).refusal, /takes only id/, "the newest update alone: no other is kept to name");
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web"));
  const tab = String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role: "operator" }, data: data(), readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(tab, /<a class="link" href="\/projects\/web\/roadmap\/update">Last update<\/a>/);
  const html = await page(data());
  assert.match(html, /<h1>An update of web&#39;s roadmap<\/h1>/);
  assert.match(html, /<a href="\/projects\/web">web<\/a> <span aria-hidden="true">\/<\/span> <a href="\/projects\/web\/roadmap">Roadmap<\/a> <span aria-hidden="true">\/<\/span> <span aria-current="page"><time[^>]*>06:00 UTC<\/time> update<\/span>/, "the crumbs name the update by when it ran");
  assert.match(html, /<a class="btn btn--sm" href="\/projects\/web\/roadmap"><svg[^]*?<\/svg>Open the roadmap<\/a><form class="act" data-action="roadmap-update-now"/, "Open the roadmap, then Update now with its paid preview");
  assert.match(html, /<span class="wf-ptag wf-ptag--1">web<\/span> <time[^>]*>06:00 UTC<\/time> · 2 moves applied, 1 waits for you, 3 refused · <span title="\$0\.31">\$0\.31<\/span>/, "the project's tag in its colour, as every card draws it");
});

test("each change: its words, its reason for an operator alone, and its result, a clamped move counted past the limit", async () => {
  const opPage = await page(data());
  // The kit's table, stacked on a phone: each change a block, its Why and its Result labelled under its words.
  assert.match(panel(opPage, "p-wru-changes"), /<table class="tbl tbl--stack tbl--mk" aria-label="Each change, its reason and result">/);
  assert.match(rows(opPage)[0], /<td class="mkc">[^]*<td class="wide" data-l="Change">[^]*<td class="wide" data-l="Why">[^]*<td data-l="Result">/);
  const op = rows(opPage);
  assert.deepEqual(op.map((r) => /<span class="wt__t">([^]*?)<small>|<span class="wt__t">([^<]*)/.exec(r).slice(1).find(Boolean).replace(/<[^>]+>/g, "")), ["web#2 to Next", "web#4 to Later", "web#3 into Now", "web#5 to Next", "web#6 to Next", "web#7 to Later"]);
  assert.match(op[0], /the launch needs exports[^]*tone-ok[^]*Applied/, "applied, with the reason the roadmap keeps for it");
  assert.match(op[2], /mk--decide[^]*it is on the launch path[^]*tone-parked[^]*#i-shield[^]*Waits for you/, "a request, with its own reason");
  assert.match(op[3], /mk--fix[^]*Refused: a 3rd move/, "two moves applied: the first clamped is the third");
  assert.match(op[4], /Refused: a 4th move/);
  assert.match(op[5], /Refused: pinned/);
  const viewer = await page(data(), { role: "viewer" });
  assert.doesNotMatch(panel(viewer, "p-wru-changes"), /launch needs exports|launch path|<th scope="col">Why<\/th>/, "a viewer reads no reason, and no column for one");
  assert.match(panel(viewer, "p-wru-changes"), /Waits for a person[^]*The flow&#39;s reasons are shown to operators\./);
  // And the page's model holds none for a viewer, whatever its data holds, so no part of the page can draw one.
  const model = (role) => roadmapUpdateModel({ query: { id: "web" }, role, data: data(), now: NOW }).changes.map((c) => c.why);
  assert.deepEqual(model("viewer"), [null, null, null, null, null, null]);
  assert.deepEqual(model("operator").slice(0, 3), ["the launch needs exports", "not on the launch's path", "it is on the launch path"]);
  // A request a member of the project's council flagged keeps no reason here either.
  const flagged = await page(data({ extra: { roadmapCouncils: { rows: [{ outcomes: ["flagged"] }] } } }));
  assert.doesNotMatch(rows(flagged)[2], /launch path/, "no reason of a flagged request");
});

test("an advise update waits whole: Apply the proposal and Keep as is, the Roadmap tab's own, for an operator who may change it", async () => {
  const advise = read({ log: [before], last: { at: AT, outcome: "proposed", reason: null, jobId: JOB }, proposal: { basis: "1111111111111111", roadmap: { ...roadmap, why: { [R(3)]: "first in Next" } }, goalsProposal: "Exports first.", changes: [{ ref: R(3), from: "next", to: "now", kind: "into-now", outcome: "proposed" }], at: AT, jobId: JOB } });
  const html = await page(data({ mode: "advise", r: advise }));
  const p = panel(html, "p-wru-changes");
  assert.match(p, /web#3<\/span> into Now[^]*first in Next[^]*Waits for you/, "the plan's own reason");
  assert.match(p, /New goals[^]*Waits for you/);
  assert.match(p, /data-action="roadmap-apply" autocomplete="off"><input type="hidden" name="project" value="web"><button[^>]*>Apply the proposal<\/button>[^]*data-action="roadmap-dismiss"[^]*>Keep as is</);
  assert.match(tile(html, "Advise"), /mk--decide[^]*href="#p-wru-changes">Review and apply</);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch(panel(await page(data({ mode: "advise", r: advise }), opts), "p-wru-changes"), /data-action/, JSON.stringify(opts));
});

test("the checks are the judge's ladder: a refusal fails the check its reason names, and the ones after it were not judged", async () => {
  const kept = checks(await page(data()));
  assert.deepEqual(kept.map(([, t]) => t), ["A plan in the contract&#39;s shape", "Every item exists and is open", "Its basis is the roadmap in force", "Inside its limits", "Nothing moved into Now without a person", "Pinned items stay", "The pinned issue"]);
  assert.deepEqual(kept.map(([i]) => i), ["done", "done", "done", "done", "done", "done", "info"]);
  const judge = panel(await page(data()), "p-wru-judge");
  assert.match(judge, /2 moves between Next and Later, of at most 2; 2 more stayed where they were; the run spent <span title="\$0\.31">\$0\.31<\/span> of the <span title="\$0\.40">\$0\.40<\/span> it held/);
  assert.match(judge, /1 pinned item kept its lane and place/);
  // The store keeps the flow's last report of its pinned issue, which an update that reports none carries over: never "this update's".
  assert.match(judge, /the flow's last report of it: it wrote <span class="code"[^>]*>web#100<\/span>, this update's or an earlier one's; pi-dispatch does not read it back/);
  assert.match(judge, /it named <span class="code">1111111111111111<\/span>, the roadmap in force; <span class="code">2222222222222222<\/span> replaced it/);
  const refused = (reason, record = {}) => page(data({ r: read({ last: { at: AT, outcome: "refused", reason, jobId: JOB }, log: [before], proposal: null }), run: { record: { jobId: JOB, roadmapUpdate: { project: "web", outcome: "refused", reason, ...record } } } }));
  const icons = async (...args) => checks(await refused(...args)).map(([i]) => i);
  assert.deepEqual(await icons("plan-invalid", { field: "lanes.next", rule: "unknown-ref" }), ["done", "failed", "clock", "clock", "clock", "clock", "info"]);
  assert.match(panel(await refused("plan-invalid", { field: "lanes.next", rule: "unknown-ref" }), "p-wru-judge"), /The field lanes\.next broke the unknown-ref rule\./, "the field and the rule, from its run record");
  assert.deepEqual(await icons("plan-invalid", { field: "plan", rule: "unknown-key" }), ["failed", "clock", "clock", "clock", "clock", "clock", "info"]);
  assert.deepEqual(await icons("plan-absent"), ["failed", "clock", "clock", "clock", "clock", "clock", "info"]);
  assert.deepEqual(await icons("plan-stale"), ["done", "done", "failed", "clock", "clock", "clock", "info"]);
  assert.deepEqual(await icons("plan-too-soon"), ["done", "done", "done", "failed", "clock", "clock", "info"]);
  // A refusal outside the ladder says so first, and judges none of the checks.
  const busy = checks(await refused("plan-busy"));
  assert.deepEqual(busy[0], ["attention", "Refused outside the checks: plan-busy"]);
  assert.deepEqual(busy.slice(1).map(([i]) => i), ["clock", "clock", "clock", "clock", "clock", "clock", "info"]);
  // A refused update changes nothing, and says why.
  assert.match(panel(await refused("plan-stale"), "p-wru-changes"), /<b>Refused: plan-stale\.<\/b> The roadmap changed after the update was written against it/);
});

test("what the flow read: the roadmap it named, the forge's read and links, what it may change alone, and what happened since", async () => {
  const p = panel(await page(data()), "p-wru-read");
  assert.match(p, /roadmap <span class="code">1111111111111111<\/span>, its goals, read at <time/);
  assert.match(p, /<b>8 open items and their lanes<\/b> <small>from the forge's read of 1 repository;/);
  assert.match(p, /<b>Dependencies from the forge<\/b> <small>1, from issue links<\/small>/);
  assert.match(p, /<b>What it may change alone<\/b> <small>Next and Later, new items to Later; at most 2 moves<\/small>/);
  assert.match(p, /since <time[^>]*>7 Oct 06:00 UTC<\/time>: 1 item closed on the forge, 1 change by people, agents, jobs or residents/, "the closed item and alice's move between the two updates");
  assert.match(p, /pi-dispatch keeps no update&#39;s snapshot or plan after its job/);
  // A keep update's requests are kept over the roadmap it wrote: their basis is that roadmap's, never the plan's.
  const first = await page(data({ r: read({ log: [{ ...row, from: null }], proposal: { ...proposal, basis: "3333333333333333" } }) }));
  assert.match(panel(first, "p-wru-read"), /<small>no roadmap before it, its goals/);
  assert.match(panel(first, "p-wru-judge"), /it named none, and no roadmap was kept before it/);
  assert.doesNotMatch(first, /3333333333333333/);
});

test("the roadmap in its other states: each one this roadmap is in carries its mark and its act", async () => {
  // An update of the roadmap's own trigger at work.
  const running = await page(data({ r: read({ current: null, last: null, log: [], proposal: null, facts: null }), run: null, active: [{ jobId: "repeat:other:1", startedAt: NOW }, { jobId: `repeat:roadmap-web:${NOW - 70_000}`, startedAt: NOW - 70_000 }] }));
  assert.match(tile(running, "First update running"), /mk--run[^]*href="\/run\?id=repeat%3Aroadmap-web%3A[0-9]+">repeat:roadmap-web:[0-9]+<\/a> has run 1m 10s/);
  assert.match(panel(running, "p-wru-changes"), /Its first update is running\./);
  assert.match(tile(running, "No roadmap yet"), /href="\/projects\/web\/roadmap#wrm-goals">Add a goal</);
  // A refused update: Update now in its tile; the pinned issue not written: Open the update.
  const failed = await page(data({ r: read({ last: { at: AT, outcome: "refused", reason: "plan-invalid", jobId: JOB, mirror: { ref: R(100), outcome: "failed" } }, log: [before], proposal: null }) }));
  assert.match(tile(failed, "An update failed"), /mk--fix[^]*06:00 UTC<\/time>'s update was refused \(plan-invalid\)[^]*data-action="roadmap-update-now"/);
  assert.match(tile(failed, "The pinned issue was not written"), /mk--fix[^]*href="\/run\?id=[^"]+">Open the update</);
  assert.doesNotMatch(tile(await page(data()), "An update failed"), /mk--fix|data-action/, "not in it: no mark, no act");
  // Drive held by the budget split: the run drive started was refused for the project's share.
  const journal = [{ at: AT, jobId: JOB, would: R(1), reason: "next-in-now", start: "started", startedJob: "gh-drive-1" }];
  const held = await page(data({ mode: "drive", r: read({ drive: { journal, compared: [] } }), extra: { roadmapDriveRun: { record: { jobId: "gh-drive-1", outcome: "refused", reason: "allocation-cap" } } } }));
  assert.match(tile(held, "Drive holding on a spent allocation"), /mk--fix[^]*Drive started <span class="code"[^>]*>web#1<\/span> as <a[^>]*>gh-drive-1<\/a>, refused[^]*allocation-cap/);
  const ran = await page(data({ mode: "drive", r: read({ drive: { journal, compared: [] } }), extra: { roadmapDriveRun: { record: { jobId: "gh-drive-1", outcome: "completed" } } } }));
  assert.doesNotMatch(tile(ran, "Drive holding on a spent allocation"), /mk--fix/, "a start that ran holds nothing");
  // Stale and no plan, each its own tile; a viewer's and a read-only console's.
  const stale = await page(data({ r: read({ last: { at: AT, outcome: "refused", reason: "plan-stale", jobId: JOB }, log: [before], proposal: null }) }));
  assert.match(tile(stale, "Stale plan"), /mk--fix/);
  assert.doesNotMatch(tile(stale, "An update failed"), /mk--fix/, "a stale plan is its own state, not a failure");
  assert.match(tile(await page(data(), { role: "viewer" }), "As a viewer"), /You read references/);
  // Clamped carries its mark where this update was clamped, as its clamped rows do, and none where it was not.
  assert.match(tile(await page(data()), "Clamped"), /mk--fix[^]*This update planned more moves/);
  assert.doesNotMatch(tile(await page(data({ r: read({ log: [{ ...row, clamped: 0, changes: changes.filter((c) => c.outcome !== "clamped") }, before] }) })), "Clamped"), /mk--fix/);
  assert.match(tile(await page(data(), { readOnly: true }), "Read-only console"), /This console takes no changes/);
});

test("a kept update whose log row is older than the rows read says so, with its run record's counts, and never that it changed nothing", async () => {
  const html = await page(data({ r: read({ log: [between], proposal: null }), run: { record: { jobId: JOB, roadmapUpdate: { project: "web", outcome: "applied", reason: null, applied: 4, clamped: true, requests: 1 } } } }));
  const p = panel(html, "p-wru-changes");
  assert.match(p, /Its changes are older than the log rows this page reads[^]*Its run record counts 4 applied, clamped, 1 waiting for you\./);
  assert.doesNotMatch(p, /changed nothing/);
});

test("many changes: the table draws twenty and counts the rest", async () => {
  const many = Array.from({ length: 40 }, (_, i) => ({ ref: R(200 + i), from: "later", to: "next", kind: "next-later", outcome: i < 2 ? "applied" : "clamped" }));
  const html = await page(data({ r: read({ log: [{ ...row, changes: many }, before], proposal: null }) }));
  assert.equal(rows(html).length, UPDATE_ROWS_MAX);
  assert.match(panel(html, "p-wru-changes"), /and 20 more changes: 0 applied, 0 waiting for you, 20 refused\.[^]*keeps an update&#39;s first 40 changes/);
});

test("the contract's words are the worker's: the snapshot's keys, the plan's keys and each change's outcome", () => {
  const body = JSON.parse(buildRoadmapSnapshot({ project: "web", settings: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3 }, current: { roadmap }, read: { items: [item(2)], repos: [] } }).body);
  assert.deepEqual(ROADMAP_SNAPSHOT_WORDS.map(([k]) => k), Object.keys(body));
  assert.deepEqual(ROADMAP_SNAPSHOT_ITEM_WORDS.map(([k]) => k), Object.keys(body.items[0]));
  assert.deepEqual(Object.keys(ROADMAP_PLAN_WORDS), [...ROADMAP_PLAN_KEYS]);
  assert.deepEqual(Object.keys(ROADMAP_CHANGE_WORDS), [...ROADMAP_CHANGE_OUTCOMES]);
});

test("its load reads the newest update's run record, and drive's last started run, for every role", async () => {
  const asked = [];
  const journal = [{ at: AT, start: "started", startedJob: "gh-drive-1" }];
  const reads = [];
  const deps = (r) => ({ now: () => NOW, fleet: { snapshot: async () => data().snapshot, runById: async (id) => (asked.push(id), { record: { jobId: id } }) }, roadmap: { read: async (...args) => (reads.push(args), r) } });
  const load = (r, who = { role: "viewer" }) => loadPageData("project-roadmap-update", parsePageQuery("project-roadmap-update", new URLSearchParams("id=web")).query, deps(r), who);
  const got = await load(read({ drive: { journal, compared: [] } }));
  assert.deepEqual(asked, [JOB, "gh-drive-1"]);
  assert.deepEqual(got.roadmapUpdateRun, { record: { jobId: JOB } });
  assert.deepEqual(got.roadmapDriveRun, { record: { jobId: "gh-drive-1" } });
  assert.deepEqual(reads[0], ["web", { logRows: ROADMAP_ITEM_LOG_ROWS }], "the log whole, as an item's page reads it: the update's own row and the one before it");
  // A refused newest update writes no log row: its record is :last's job's, never the kept update's before it.
  asked.length = 0;
  const refused = await load(read({ last: { at: AT, outcome: "refused", reason: "plan-stale", jobId: "repeat:roadmap-web:9" } }));
  assert.deepEqual(asked, ["repeat:roadmap-web:9"], "the newest update's own run, though the log's newest row is another's");
  assert.deepEqual(refused.roadmapUpdateRun, { record: { jobId: "repeat:roadmap-web:9" } });
  // With no :last kept (a store from before it), the newest log row of the flow names the update.
  asked.length = 0;
  await load(read({ last: null }));
  assert.deepEqual(asked, [JOB]);
  asked.length = 0;
  const none = await load(read({ last: null, log: [] }), { role: "operator" });
  assert.deepEqual(asked, [], "no update, no run to read");
  assert.equal(none.roadmapUpdateRun, undefined);
  const failing = { now: () => NOW, fleet: { snapshot: async () => data().snapshot, runById: async () => { throw new Error("down"); } }, roadmap: { read: async () => read() } };
  assert.deepEqual((await loadPageData("project-roadmap-update", { id: "web" }, failing, { role: "operator" })).roadmapUpdateRun, { unreadable: true }, "a record that does not answer is said");
});
