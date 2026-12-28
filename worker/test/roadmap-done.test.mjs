import assert from "node:assert/strict";
import { test } from "node:test";
import { ROADMAP_DONE_DAYS, ROADMAP_DONE_MAX, ROADMAP_DONE_REASONS, ROADMAP_ITEMS_MAX, readersOverOneRequest, readRoadmapItems } from "../src/roadmap-items.mjs";
import { DONE_ISSUES_PAGE, DONE_PULLS_PAGE, DONE_QUERY, githubRoadmapDoneReader } from "../src/roadmap-items-github.mjs";
import { gitlabRoadmapDoneReader } from "../src/roadmap-items-gitlab.mjs";
import { forgejoRoadmapDoneReader } from "../src/roadmap-items-forgejo.mjs";
import { azureRoadmapDoneReader } from "../src/roadmap-items-azure.mjs";
import { keepRoadmapFacts, roadmapFactsOf } from "../src/roadmap-collect.mjs";
import { buildRoadmapSnapshot } from "../src/roadmap-snapshot.mjs";
import { emptyRoadmap } from "../src/roadmap-plan.mjs";

// The owner's question of 7 Dec: "why can't I see what is already done in the gantt timeline?" Beside a project's open
// items, what each repository closed in the last 14 days, from the forge's own closed lists, one bounded page each;
// and the facts keep it, with when the roadmap first held each item. Every forge is faked: no test reaches a network.

const DAY = 86_400_000;
const NOW = Date.UTC(2026, 11, 7, 12);
const now = () => NOW;
const iso = (ms) => new Date(ms).toISOString();
const R = (n) => `github:acme/web#${n}`;
const open = (n) => ({ kind: "issue", number: n });

test("a read's done items: references and closed words, the window, never an open item, newest first, and each repository's state", async () => {
  const readers = { github: async () => ({ items: [open(1), open(2)] }), gitlab: async () => ({ items: [] }), forgejo: async () => ({ items: [] }) };
  const done = {
    github: async (repo, { since, limit }) => {
      assert.equal(since, NOW - ROADMAP_DONE_DAYS * DAY, "the window opens 14 days back");
      assert.equal(limit, ROADMAP_DONE_MAX);
      return { items: [
        { kind: "issue", number: 3, createdAt: iso(NOW - 30 * DAY), closedAt: iso(NOW - 2 * DAY), reason: "completed" },
        { kind: "pr", number: 4, createdAt: iso(NOW - 5 * DAY), closedAt: iso(NOW - DAY), reason: "merged" },
        { kind: "issue", number: 5, closedAt: iso(NOW - 3 * DAY), reason: "not-planned" },
        { kind: "issue", number: 6, closedAt: iso(NOW - 15 * DAY), reason: "completed" },
        { kind: "issue", number: 2, closedAt: iso(NOW - DAY), reason: "completed" },
        { kind: "issue", number: 7, closedAt: iso(NOW - DAY), reason: "wontfix" },
        { kind: "issue", number: 8, reason: "completed" },
        { kind: "issue", number: 3, closedAt: iso(NOW - 2 * DAY), reason: "completed" },
      ] };
    },
    gitlab: async () => { throw Object.assign(new Error("x"), { status: 502 }); },
  };
  const got = await readRoadmapItems({ members: ["github:acme/web", "gitlab:acme/ops", "forgejo:acme/docs"], readerFor: (k) => readers[k], doneReaderFor: (k) => done[k] ?? null, now });
  assert.deepEqual(got.items.map((i) => i.ref), [R(1), R(2)], "the open items as they were read");
  assert.deepEqual(got.done.map((d) => [d.ref, d.kind, d.reason]), [[R(4), "pr", "merged"], [R(3), "issue", "completed"], [R(5), "issue", "not-planned"]], "newest first; past the window, reopened (#2), an unknown reason and no close time are not done");
  assert.equal(got.done[1].createdAt, NOW - 30 * DAY);
  assert.equal(got.done[2].createdAt, null);
  for (const d of got.done) assert.deepEqual(Object.keys(d).sort(), ["closedAt", "createdAt", "kind", "member", "reason", "ref"], "no title, author or text");
  assert.deepEqual(got.repos.map((r) => [r.member, r.state, r.done]), [["github:acme/web", "read", "read"], ["gitlab:acme/ops", "read", "unread"], ["forgejo:acme/docs", "read", "no-reader"]]);
  assert.equal(got.cut, false, "a done read that fails never makes the open read short");
  assert.equal(got.doneCut, false, "nor is a failed done read a bound: its row says unread, and the page says so in its own words");
  // Without a done reader the read is as it was.
  const plain = await readRoadmapItems({ members: ["github:acme/web"], readerFor: (k) => readers[k] });
  assert.equal(plain.done, undefined);
  assert.deepEqual(plain.repos, [{ member: "github:acme/web", state: "read", count: 2 }]);
});

test("the bounds hold: at most 50 done items a project, the most recently closed, and the open items' own bound untouched", async () => {
  const many = (base) => async () => ({ items: Array.from({ length: ROADMAP_DONE_MAX }, (_, i) => ({ kind: "issue", number: base + i, closedAt: iso(NOW - (base + i) * 60_000), reason: "completed" })) });
  const openMany = async (repo, { limit }) => ({ items: Array.from({ length: Math.min(limit, 250) }, (_, i) => open(1000 + i)), cut: limit < 250 });
  const got = await readRoadmapItems({ members: ["github:acme/a", "github:acme/b"], readerFor: () => openMany, doneReaderFor: () => (repo, o) => many(repo === "acme/a" ? 1 : 100)(repo, o), now });
  assert.equal(got.items.length, ROADMAP_ITEMS_MAX, "the open budget is the open items' alone");
  assert.equal(got.done.length, ROADMAP_DONE_MAX);
  assert.ok(got.done.every((d, i) => i === 0 || got.done[i - 1].closedAt >= d.closedAt), "newest first");
  assert.equal(got.done[0].ref, "github:acme/a#1", "the most recently closed kept");
  assert.equal(got.doneCut, true, "and the rest said cut");
  // A reader that answers more than it was asked for is held to the bound.
  const flood = await readRoadmapItems({ members: ["github:acme/a"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => async () => ({ items: Array.from({ length: 500 }, (_, i) => ({ kind: "pr", number: i + 1, closedAt: iso(NOW - 1000), reason: "merged" })) }), now });
  assert.equal(flood.done.length, ROADMAP_DONE_MAX);
});

test("GitHub: one query for the closed issues and the merged or closed pull requests; how each was closed", async () => {
  const asked = [];
  const request = async (route, { query, variables }) => {
    asked.push([route, query, variables]);
    return { data: { data: { repository: {
      issues: { pageInfo: { hasNextPage: false }, nodes: [
        { number: 1, createdAt: "2026-11-01T00:00:00Z", closedAt: "2026-12-05T00:00:00Z", stateReason: "COMPLETED" },
        { number: 2, closedAt: "2026-12-05T00:00:00Z", stateReason: "NOT_PLANNED" },
        { number: 3, closedAt: "2026-12-05T00:00:00Z", stateReason: "DUPLICATE" },
        { number: 4, closedAt: "2026-12-05T00:00:00Z", stateReason: null },
      ] },
      pullRequests: { pageInfo: { hasNextPage: false }, nodes: [
        { number: 9, createdAt: "2026-12-01T00:00:00Z", closedAt: "2026-12-06T00:00:01Z", merged: true, mergedAt: "2026-12-06T00:00:00Z" },
        { number: 10, closedAt: "2026-12-06T00:00:00Z", merged: false, mergedAt: null },
      ] },
    } } } };
  };
  const got = await githubRoadmapDoneReader({ request })("acme/web", { since: NOW - 14 * DAY, limit: 50 });
  assert.equal(asked.length, 1, "one call a repository");
  assert.equal(asked[0][0], "POST /graphql");
  assert.equal(asked[0][1], DONE_QUERY);
  assert.deepEqual(asked[0][2], { owner: "acme", name: "web", since: iso(NOW - 14 * DAY), first: 50 });
  assert.deepEqual(got.items.map((i) => [i.kind, i.number, i.reason]), [["issue", 1, "completed"], ["issue", 2, "not-planned"], ["issue", 3, "not-planned"], ["issue", 4, "closed"], ["pr", 9, "merged"], ["pr", 10, "not-planned"]]);
  assert.equal(got.items[4].closedAt, "2026-12-06T00:00:00Z", "a merged pull request ends when it merged");
  assert.equal(got.cut, false);
  for (const field of ["issues(states: CLOSED", "filterBy: { since: $since }", "stateReason", "pullRequests(states: [MERGED, CLOSED]", "mergedAt"]) assert.ok(DONE_QUERY.includes(field), field);
  assert.doesNotMatch(DONE_QUERY, /\btitle\b|\bbody\b|\bauthor\b/, "no text and no author");
  await assert.rejects(githubRoadmapDoneReader({ request: async () => ({ data: { errors: [{}], data: null } }) })("acme/web", { since: 0, limit: 50 }), "an answer with no data is unread");
  const capped = [];
  await githubRoadmapDoneReader({ request: async (r, o) => (capped.push(o.variables.first), { data: { data: { repository: { issues: { nodes: [] }, pullRequests: { nodes: [] } } } } }) })("acme/web", { since: 0, limit: 5000 });
  assert.deepEqual(capped, [ROADMAP_DONE_MAX], "never more than the bound a page");
});

test("GitLab, Forgejo and Azure DevOps: their closed lists, each bounded, and how each forge says what was done", async () => {
  const gl = [];
  const gitlab = await gitlabRoadmapDoneReader({ request: async (m, path) => {
    gl.push(path);
    if (path.includes("/issues?")) return [{ iid: 1, created_at: "2026-11-01T00:00:00Z", closed_at: "2026-12-05T00:00:00Z", title: "secret" }];
    if (path.includes("state=merged")) return [{ iid: 2, merged_at: "2026-12-06T00:00:00Z", closed_at: null }];
    return [{ iid: 3, closed_at: "2026-12-06T00:00:00Z" }];
  } })("acme/sub/web", { since: NOW - 14 * DAY, limit: 50 });
  const p = `/projects/${encodeURIComponent("acme/sub/web")}`;
  const after = encodeURIComponent(iso(NOW - 14 * DAY));
  assert.deepEqual(gl, [`${p}/issues?state=closed&updated_after=${after}&order_by=updated_at&sort=desc&per_page=50&page=1`, `${p}/merge_requests?state=merged&updated_after=${after}&order_by=updated_at&sort=desc&per_page=50&page=1`, `${p}/merge_requests?state=closed&updated_after=${after}&order_by=updated_at&sort=desc&per_page=50&page=1`]);
  assert.deepEqual(gitlab.items.map((i) => [i.kind, i.number, i.reason, i.closedAt]), [["issue", 1, "closed", "2026-12-05T00:00:00Z"], ["pr", 2, "merged", "2026-12-06T00:00:00Z"], ["pr", 3, "not-planned", "2026-12-06T00:00:00Z"]]);
  const viaRead = await readRoadmapItems({ members: ["gitlab:acme/sub/web"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => gitlabRoadmapDoneReader({ request: async (m, path) => (path.includes("/issues?") ? [{ iid: 1, closed_at: "2026-12-05T00:00:00Z" }] : path.includes("merged") ? [{ iid: 2, merged_at: "2026-12-06T00:00:00Z" }] : []) }), now });
  assert.deepEqual(viaRead.done.map((d) => d.ref), ["gitlab:acme/sub/web!2", "gitlab:acme/sub/web#1"], "a merge request is !, an issue #");

  const fj = [];
  const forgejo = await forgejoRoadmapDoneReader({ request: async (m, path) => {
    fj.push(path);
    if (!path.endsWith("page=1")) return [];
    if (path.includes("/issues?")) return [{ number: 1, created_at: "2026-11-01T00:00:00Z", closed_at: "2026-12-05T00:00:00Z", updated_at: "2026-12-05T00:00:00Z" }];
    return [{ number: 2, merged: true, merged_at: "2026-12-06T00:00:00Z", closed_at: "2026-12-06T00:00:00Z", updated_at: "2026-12-06T00:00:00Z" }, { number: 3, merged: false, closed_at: "2026-12-06T00:00:00Z", updated_at: "2026-12-06T00:00:00Z" }];
  } })("acme/web", { since: NOW - 14 * DAY, limit: 50 });
  assert.deepEqual(fj, [`/repos/acme/web/issues?state=closed&type=issues&since=${after}&limit=50&page=1`, `/repos/acme/web/issues?state=closed&type=issues&since=${after}&limit=50&page=2`, "/repos/acme/web/pulls?state=closed&sort=recentupdate&limit=50&page=1", "/repos/acme/web/pulls?state=closed&sort=recentupdate&limit=50&page=2"], "each list until an empty page: the instance's own page size proves nothing");
  assert.deepEqual(forgejo.items.map((i) => [i.kind, i.number, i.reason]), [["issue", 1, "closed"], ["pr", 2, "merged"], ["pr", 3, "not-planned"]]);
  await assert.rejects(forgejoRoadmapDoneReader({ request: async () => ({ message: "no" }) })("acme/web", { since: 0, limit: 50 }));

  const az = [];
  const request = async (m, path, body) => {
    az.push([m, path, body?.query ?? null]);
    if (path.includes("/wiql")) return { workItems: [{ id: 77 }, { id: 78 }] };
    if (path.includes("/workitems")) return { value: [
      { id: 77, fields: { "System.State": "Done", "System.CreatedDate": "2026-11-01T00:00:00Z", "Microsoft.VSTS.Common.ClosedDate": "2026-12-05T00:00:00Z", "System.Title": "secret" } },
      { id: 78, fields: { "System.State": "Removed", "Microsoft.VSTS.Common.StateChangeDate": "2026-12-04T00:00:00Z" } },
    ] };
    if (path.includes("status=completed")) return { value: [{ pullRequestId: 5, creationDate: "2026-12-01T00:00:00Z", closedDate: "2026-12-06T00:00:00Z" }] };
    return { value: [{ pullRequestId: 6, closedDate: "2026-12-06T00:00:00Z" }] };
  };
  const azure = await readRoadmapItems({ members: ["azure:proj/web", "azure:proj/api"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => azureRoadmapDoneReader({ request }), now });
  assert.deepEqual(azure.done.map((d) => [d.ref, d.reason]), [["azure:proj/web!5", "merged"], ["azure:proj/web!6", "not-planned"], ["azure:proj/api!5", "merged"], ["azure:proj/api!6", "not-planned"], ["azure:proj#77", "completed"], ["azure:proj#78", "not-planned"]], "a work item Removed was not planned; a pull request completed merged, abandoned not planned");
  assert.equal(az.filter(([, path]) => path.includes("/wiql")).length, 1, "the project's work items read once, by its first member");
  const wiql = az.find(([, path]) => path.includes("/wiql"));
  assert.match(wiql[2], /\[System\.State\] IN \('Closed', 'Done', 'Removed', 'Resolved', 'Completed'\) AND \[System\.ChangedDate\] >= @today - 14/);
  assert.match(az.find(([, path]) => path.includes("/workitems"))[1], /fields=System\.State,System\.CreatedDate,System\.ChangedDate,Microsoft\.VSTS\.Common\.ClosedDate,Microsoft\.VSTS\.Common\.StateChangeDate&errorPolicy=omit/);
  assert.doesNotMatch(az.find(([, path]) => path.includes("/workitems"))[1], /System\.Title|\$expand/, "no title is asked for");
});

test("the facts keep when the roadmap first held each item, and what was done with it, carried while a repository does not answer and gone after 14 days", () => {
  const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [R(2)], later: [], notPlanned: [{ ref: R(3), why: "x" }] } };
  const read = (items, done, doneState = "read") => ({ items: items.map((n) => ({ ref: R(n), member: "github:acme/web", kind: "issue" })), repos: [{ member: "github:acme/web", state: "read", count: items.length, done: doneState }], done, cut: false });
  // The first facts: what is on Now or Next entered now; Not planned and no lane, not yet.
  const first = roadmapFactsOf(read([1, 2, 3, 4], []), NOW - 10 * DAY, { roadmap });
  assert.deepEqual(first.items.map((i) => [i.ref, i.entered]), [[R(1), NOW - 10 * DAY], [R(2), NOW - 10 * DAY], [R(3), null], [R(4), null]]);
  // Later: #4 joins Later, #1 and #2 keep their entry, #1 is closed (completed), #2 is closed as not planned.
  const later = { ...roadmap, lanes: { ...roadmap.lanes, later: [R(4)] } };
  const second = roadmapFactsOf(read([3, 4], [{ ref: R(1), member: "github:acme/web", kind: "issue", createdAt: NOW - 40 * DAY, closedAt: NOW - 2 * DAY, reason: "completed" }, { ref: R(2), member: "github:acme/web", kind: "issue", createdAt: null, closedAt: NOW - DAY, reason: "not-planned" }]), NOW - DAY, { previous: first, roadmap: later });
  assert.deepEqual(second.items.map((i) => [i.ref, i.entered]), [[R(3), null], [R(4), NOW - DAY]]);
  assert.deepEqual(second.done.map((d) => [d.ref, d.reason, d.entered, d.createdAt]), [[R(2), "not-planned", NOW - 10 * DAY, null], [R(1), "completed", NOW - 10 * DAY, NOW - 40 * DAY]], "each done item with the entry its open item had");
  assert.deepEqual(second.repos[0], { member: "github:acme/web", state: "read", done: "read" });
  // The repository's done read does not answer: the last facts' done items are kept, with their entries.
  const third = roadmapFactsOf(read([3, 4], undefined, "unread"), NOW, { previous: second, roadmap: later });
  assert.deepEqual(third.done.map((d) => [d.ref, d.entered]), [[R(2), NOW - 10 * DAY], [R(1), NOW - 10 * DAY]]);
  // Read again and no longer listed (reopened, say): gone. And once past 14 days, gone whatever answered.
  assert.deepEqual(roadmapFactsOf(read([3, 4], []), NOW, { previous: second, roadmap: later }).done, []);
  assert.deepEqual(roadmapFactsOf(read([3, 4], undefined, "unread"), NOW + 13 * DAY, { previous: second, roadmap: later }).done.map((d) => d.ref), [R(2)], "#2 closed 14 days ago stays; #1, 15 days ago, goes");
  assert.deepEqual(roadmapFactsOf(read([3, 4], undefined, "unread"), NOW + 13 * DAY + 1, { previous: second, roadmap: later }).done, []);
  // Reopened: an open item is never done, whatever the last facts said.
  assert.deepEqual(roadmapFactsOf(read([1, 3, 4], undefined, "unread"), NOW, { previous: second, roadmap: later }).done.map((d) => d.ref), [R(2)]);
  // Facts an earlier release wrote (no entry, no done): an item on a lane enters now, and nothing is done yet.
  const older = { at: iso(NOW), cut: false, repos: [], items: [{ ref: R(1), kind: "issue" }] };
  const fromOlder = roadmapFactsOf(read([1], undefined, "unread"), NOW, { previous: older, roadmap });
  assert.deepEqual([fromOlder.items[0].entered, fromOlder.done], [NOW, []]);
  // Bounded, whatever the last facts held.
  const flood = { ...second, done: Array.from({ length: 80 }, (_, i) => ({ ref: R(100 + i), member: "github:acme/web", kind: "pr", closedAt: NOW - i * 60_000, reason: "merged" })) };
  assert.equal(roadmapFactsOf(read([3], undefined, "unread"), NOW, { previous: flood, roadmap }).done.length, ROADMAP_DONE_MAX);
  for (const d of second.done) assert.ok(ROADMAP_DONE_REASONS.includes(d.reason));
});

test("keepRoadmapFacts reads the facts it replaces and the roadmap in force when its caller did not, and keeps the facts when either read fails", async () => {
  const kept = [];
  const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1)], next: [], later: [], notPlanned: [] } };
  const store = { items: async () => ({ items: [{ ref: R(1), entered: NOW - 5 * DAY }] }), current: async () => ({ id: "x", roadmap }), setItems: async (p, facts) => kept.push(facts) };
  await keepRoadmapFacts(store, "web", { items: [{ ref: R(1), kind: "issue" }, { ref: R(2), kind: "issue" }], repos: [] }, NOW);
  assert.deepEqual(kept[0].items.map((i) => i.entered), [NOW - 5 * DAY, null]);
  const broken = { items: async () => { throw new Error("down"); }, current: async () => { throw new Error("down"); }, setItems: async (p, facts) => kept.push(facts) };
  await keepRoadmapFacts(broken, "web", { items: [{ ref: R(1), kind: "issue" }], repos: [] }, NOW);
  assert.deepEqual(kept[1].items.map((i) => i.entered), [null], "kept, with no entry carried");
});

test("the job's snapshot holds no done item: its bound and its fields are as they were", () => {
  const read = { items: [{ ref: R(1), kind: "issue", blockedBy: [], blocks: [], parent: null, children: [], closes: [] }], repos: [{ member: "github:acme/web", state: "read", done: "read" }], done: [{ ref: R(9), member: "github:acme/web", kind: "issue", closedAt: NOW, reason: "completed" }], cut: false };
  const got = buildRoadmapSnapshot({ project: "web", settings: { mode: "keep", nowLimit: 2, movesPerUpdate: 3 }, current: null, read });
  const body = JSON.parse(got.body);
  assert.deepEqual(body.items.map((i) => i.ref), [R(1)]);
  assert.ok(!got.body.includes(R(9)) && !("done" in body), "what was done stays the console's");
  assert.deepEqual(body.repos, [{ member: "github:acme/web", state: "read" }]);
});

test("each repository keeps its most recently closed, whatever order its reader's lists came in, and says cut when its bound took some", async () => {
  // Issues first, as the readers list them: 50 closed five to ten days ago, then 10 pull requests merged yesterday.
  const reader = async () => ({ items: [
    ...Array.from({ length: ROADMAP_DONE_MAX }, (_, i) => ({ kind: "issue", number: 1 + i, closedAt: iso(NOW - 5 * DAY - i * 2 * 3_600_000), reason: "completed" })),
    ...Array.from({ length: 10 }, (_, i) => ({ kind: "pr", number: 500 + i, closedAt: iso(NOW - DAY - i * 60_000), reason: "merged" })),
  ], cut: false });
  const got = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => reader, now });
  assert.equal(got.done.length, ROADMAP_DONE_MAX);
  assert.equal(got.done.filter((d) => d.kind === "pr").length, 10, "yesterday's ten merged pull requests are kept");
  assert.equal(got.doneCut, true);
  assert.equal(got.repos[0].doneCut, true, "and its row says its bound took some");
});

test("a done read that fails is not a bound: its repository's row says unread and nothing says cut", async () => {
  const got = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => async () => ({ items: [open(1)] }), doneReaderFor: () => async () => { throw Object.assign(new Error("timeout"), { status: null }); }, now });
  assert.equal(got.repos[0].done, "unread");
  assert.equal(got.doneCut, false);
  assert.equal(got.cut, false, "nor is the open read cut");
});

test("Azure DevOps: its pull requests are asked for the window alone, so a full batch is a real cut and a long history none", async () => {
  const prs = (closedDate) => Array.from({ length: ROADMAP_DONE_MAX + 1 }, (_, i) => ({ pullRequestId: i + 1, closedDate }));
  const asked = [];
  // As Azure answers `searchCriteria.queryTimeRangeType=closed` with `minTime`: the pull requests closed since then alone.
  const answer = (closedDate) => async (_m, path) => {
    asked.push(path);
    if (path.includes("/wiql")) return { workItems: [] };
    const min = Date.parse(decodeURIComponent(/searchCriteria\.minTime=([^&]+)/.exec(path)?.[1] ?? ""));
    return { value: path.includes("status=completed") ? prs(closedDate).filter((pr) => !(Date.parse(pr.closedDate) < min)) : [] };
  };
  const reading = (closedDate) => readRoadmapItems({ members: ["azure:proj/web"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => azureRoadmapDoneReader({ request: answer(closedDate) }), now });
  const old = await reading(iso(NOW - 60 * DAY));
  assert.deepEqual([old.done.length, old.doneCut], [0, false], "a long history closed outside the window is not a cut");
  const recent = await reading(iso(NOW - DAY));
  assert.deepEqual([recent.done.length, recent.doneCut], [ROADMAP_DONE_MAX, true]);
  const window = `searchCriteria.queryTimeRangeType=closed&searchCriteria.minTime=${encodeURIComponent(iso(NOW - 14 * DAY))}`;
  for (const status of ["completed", "abandoned"]) assert.ok(asked.some((path) => path.includes(`/repositories/web/pullrequests?searchCriteria.status=${status}&${window}&$top=51`)), `${status} pull requests closed in the window alone`);
});

test("an incomplete read keeps each unseen item's entry, so one slow repository never restarts the lane entries it holds", () => {
  const roadmap = { ...emptyRoadmap("web"), lanes: { now: [R(1), "github:acme/api#2"], next: [], later: [], notPlanned: [] } };
  const item = (ref, member) => ({ ref, member, kind: "issue" });
  const both = { items: [item(R(1), "github:acme/web"), item("github:acme/api#2", "github:acme/api")], repos: [{ member: "github:acme/web", state: "read", count: 1, done: "read" }, { member: "github:acme/api", state: "read", count: 1, done: "read" }], done: [], cut: false };
  const t0 = roadmapFactsOf(both, NOW - 6 * DAY, { roadmap });
  // api is not read at t0 + 5 days: its item is not in the read, its entry is held.
  const partial = { ...both, items: [item(R(1), "github:acme/web")], repos: [both.repos[0], { member: "github:acme/api", state: "unread", status: null, done: "unread" }] };
  const t5 = roadmapFactsOf(partial, NOW - DAY, { previous: t0, roadmap });
  assert.deepEqual(t5.enteredHeld, [{ ref: "github:acme/api#2", member: "github:acme/api", entered: NOW - 6 * DAY }]);
  const t6 = roadmapFactsOf(both, NOW, { previous: t5, roadmap });
  assert.deepEqual(t6.items.map((i) => [i.ref, i.entered]), [[R(1), NOW - 6 * DAY], ["github:acme/api#2", NOW - 6 * DAY]], "back in the read, it keeps the day it entered");
  assert.equal(Object.hasOwn(t6, "enteredHeld"), false, "nothing held once every repository is read");
  // Read in full and no longer listed (closed): its entry rides its done item, and nothing is held for it.
  const closed = { ...both, items: [item(R(1), "github:acme/web")], done: [{ ref: "github:acme/api#2", member: "github:acme/api", kind: "issue", createdAt: null, closedAt: NOW - 3_600_000, reason: "completed" }] };
  const t7 = roadmapFactsOf(closed, NOW, { previous: t5, roadmap });
  assert.equal(Object.hasOwn(t7, "enteredHeld"), false);
  assert.deepEqual(t7.done.map((d) => [d.ref, d.entered]), [["github:acme/api#2", NOW - 6 * DAY]], "a closed item's bar starts where it entered, though the read before missed it");
});

test("a closed list in the order of last change is read until it leaves the window: an old pull request changed today hides none merged this week (GitHub, Forgejo)", async () => {
  const at = (days) => NOW - days * DAY;
  // Thirty merged today, one closed months ago and commented on an hour ago, ten merged 5 to 9 days ago and untouched
  // since, five from before the window: in the order GitHub and Forgejo list them, the last change first.
  const pulls = [
    ...Array.from({ length: 30 }, (_, i) => ({ number: 1000 + i, closedAt: at(0.5), merged: true, mergedAt: at(0.5), updatedAt: at(0) - i * 60_000 })),
    { number: 12, closedAt: at(120), merged: false, updatedAt: at(1 / 24) },
    ...Array.from({ length: 10 }, (_, i) => ({ number: 900 + i, closedAt: at(5 + (i % 5)), merged: true, mergedAt: at(5 + (i % 5)), updatedAt: at(5 + (i % 5)) })),
    ...Array.from({ length: 5 }, (_, i) => ({ number: 800 + i, closedAt: at(30 + i), merged: true, mergedAt: at(30 + i), updatedAt: at(30 + i) })),
  ].sort((a, b) => b.updatedAt - a.updatedAt);
  const page = (after, first) => {
    const from = after === null || after === undefined ? 0 : Number(after);
    const nodes = pulls.slice(from, from + first);
    return { pageInfo: { hasNextPage: from + first < pulls.length, endCursor: String(from + first) }, nodes: nodes.map((p) => ({ ...p, closedAt: iso(p.closedAt), mergedAt: p.mergedAt ? iso(p.mergedAt) : null, updatedAt: iso(p.updatedAt) })) };
  };
  const asked = [];
  const request = async (route, { query, variables }) => {
    asked.push(query === DONE_QUERY ? "first" : query === DONE_PULLS_PAGE ? `pulls after ${variables.after}` : query === DONE_ISSUES_PAGE ? "issues" : "?");
    const repository = { ...(query !== DONE_PULLS_PAGE && { issues: { pageInfo: { hasNextPage: false }, nodes: [] } }), ...(query !== DONE_ISSUES_PAGE && { pullRequests: page(variables.after, variables.first) }) };
    return { data: { data: { repository } } };
  };
  const got = await githubRoadmapDoneReader({ request })("acme/web", { since: NOW - 14 * DAY, limit: 20 });
  assert.deepEqual(asked, ["first", "pulls after 20", "pulls after 40"], "on while a page ends inside the window, and no further");
  assert.equal(got.cut, false);
  const read = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => githubRoadmapDoneReader({ request }), now });
  assert.equal(read.done.filter((d) => /#9\d\d$/.test(d.ref)).length, 10, "every one merged 5 to 9 days ago is there");
  assert.equal(read.done.length, 40, "the old one changed today is not: it closed before the window");
  assert.equal(read.doneCut, false);
  // Past ROADMAP_DONE_PAGES pages still inside the window: cut, and said so.
  const tight = await githubRoadmapDoneReader({ request })("acme/web", { since: NOW - 40 * DAY, limit: 10 });
  assert.equal(tight.cut, true);
  // A page that says there is more but names no cursor cannot be followed: cut.
  const noCursor = await githubRoadmapDoneReader({ request: async () => ({ data: { data: { repository: { issues: { pageInfo: {}, nodes: [] }, pullRequests: { pageInfo: { hasNextPage: true }, nodes: [{ number: 1, closedAt: iso(at(1)), merged: true, updatedAt: iso(at(0)) }] } } } } }) })("acme/web", { since: NOW - 14 * DAY, limit: 50 });
  assert.equal(noCursor.cut, true);

  // Forgejo, the same list a page of 20: read until a page ends before the window (or comes back empty).
  const fjAsked = [];
  const fj = async (method, path) => {
    fjAsked.push(path.replace(/^.*\?/, ""));
    if (path.includes("/issues?")) return [];
    const n = Number(/page=(\d+)/.exec(path)[1]);
    return pulls.slice((n - 1) * 20, n * 20).map((p) => ({ number: p.number, closed_at: iso(p.closedAt), merged: p.merged, merged_at: p.mergedAt ? iso(p.mergedAt) : null, updated_at: iso(p.updatedAt) }));
  };
  const viaForgejo = await readRoadmapItems({ members: ["forgejo:acme/web"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => async (repo, o) => forgejoRoadmapDoneReader({ request: fj })(repo, { ...o, limit: 20 }), now });
  assert.equal(viaForgejo.done.filter((d) => /#9\d\d$/.test(d.ref)).length, 10);
  assert.equal(viaForgejo.doneCut, false);
  assert.deepEqual(fjAsked.filter((q) => q.startsWith("state=closed&sort")), ["state=closed&sort=recentupdate&limit=20&page=1", "state=closed&sort=recentupdate&limit=20&page=2", "state=closed&sort=recentupdate&limit=20&page=3"]);
  const fjTight = await forgejoRoadmapDoneReader({ request: fj })("acme/web", { since: NOW - 40 * DAY, limit: 10 });
  assert.equal(fjTight.cut, true, "past the page bound, cut");
});

test("every repository's done read at once, within one deadline: a forge that hangs leaves its own unread, never the read", async () => {
  // A barrier only all three passing together opens: read one after another, it never would.
  let started = 0;
  let open;
  const together = new Promise((resolve) => { open = resolve; });
  const reader = async (repo) => {
    started += 1;
    if (started === 3) open();
    await together;
    return { items: [{ kind: "issue", number: 1, closedAt: iso(NOW - DAY), reason: "completed" }] };
  };
  const got = await readRoadmapItems({ members: ["github:acme/a", "github:acme/b", "github:acme/c"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => reader, now, doneDeadlineMs: 5_000 });
  assert.deepEqual(got.repos.map((r) => r.done), ["read", "read", "read"]);
  assert.deepEqual(got.done.map((d) => d.ref), ["github:acme/a#1", "github:acme/b#1", "github:acme/c#1"], "merged in the members' order");
  // One that never answers: past the deadline its repository is unread and the others are kept.
  const hang = await readRoadmapItems({ members: ["github:acme/a", "github:acme/slow"], readerFor: () => async () => ({ items: [] }), doneReaderFor: () => async (repo) => (repo === "acme/slow" ? new Promise(() => {}) : { items: [{ kind: "pr", number: 2, closedAt: iso(NOW - DAY), reason: "merged" }] }), now, doneDeadlineMs: 30 });
  assert.deepEqual(hang.repos.map((r) => [r.member, r.done]), [["github:acme/a", "read"], ["github:acme/slow", "unread"]]);
  assert.deepEqual(hang.done.map((d) => d.ref), ["github:acme/a#2"]);
  assert.equal(hang.doneCut, false, "a repository that did not answer is its row's unread, never a bound");
  assert.equal(hang.cut, false, "the open read is whole");
});

test("one request a repository a read: the done read takes the one its open read made, so one token is minted, never two", async () => {
  const minted = [];
  const requestFor = async (kind, repo) => {
    minted.push(`${kind}:${repo}`);
    return async () => ({ data: { data: { repository: { issues: { pageInfo: {}, nodes: [] }, pullRequests: { pageInfo: {}, nodes: [] } } } } });
  };
  const open = ({ request }) => async () => { await request("POST /graphql", {}); return { items: [] }; };
  const done = ({ request }) => async () => { await request("POST /graphql", {}); return { items: [] }; };
  const readers = readersOverOneRequest({ requestFor, readers: { github: open, gitlab: open }, doneReaders: { github: done }, serves: (kind) => kind !== "forgejo" });
  const got = await readRoadmapItems({ members: ["github:acme/a", "github:acme/b", "gitlab:acme/c", "forgejo:acme/d"], ...readers, now });
  assert.deepEqual(minted, ["github:acme/a", "github:acme/b", "gitlab:acme/c"], "one each, open and done together");
  assert.deepEqual(got.repos.map((r) => [r.state, r.done]), [["read", "read"], ["read", "read"], ["read", "no-reader"], ["no-reader", undefined]]);
  // A request that cannot be made leaves its repository unread, as before.
  const failing = readersOverOneRequest({ requestFor: async () => { throw Object.assign(new Error("no auth"), { status: 401 }); }, readers: { github: open }, doneReaders: { github: done } });
  const unread = await readRoadmapItems({ members: ["github:acme/a"], ...failing, now });
  assert.deepEqual(unread.repos, [{ member: "github:acme/a", state: "unread", status: 401 }]);
});

test("every GitHub query uses each variable it declares: GitHub refuses one that does not (variableNotUsed), and the repository's whole read would be unread", async () => {
	const github = await import("../src/roadmap-items-github.mjs");
	const queries = Object.entries(github).filter(([name, value]) => typeof value === "string" && /QUERY$|_PAGE$/.test(name) && value.trimStart().startsWith("query("));
	assert.ok(queries.length >= 6, `the module's queries were found (${queries.map(([n]) => n).join(", ")})`);
	for (const [name, text] of queries) {
		const head = text.slice(0, text.indexOf("{"));
		const body = text.slice(text.indexOf("{"));
		for (const [, variable] of head.matchAll(/\$([A-Za-z]+):/g)) assert.match(body, new RegExp(`\\$${variable}\\b`), `${name} declares $${variable} and never uses it`);
	}
});
