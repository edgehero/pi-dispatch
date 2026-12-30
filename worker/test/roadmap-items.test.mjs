import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ROADMAP_ITEMS_MAX, ROADMAP_LINKS_MAX, closesOfBranch, itemRef, memberRepo, readRoadmapItems } from "../src/roadmap-items.mjs";
import { ISSUES_QUERY, PULLS_QUERY, githubRoadmapReader } from "../src/roadmap-items-github.mjs";
import { HIERARCHY_QUERY, gitlabRoadmapItemReader, gitlabRoadmapReader, makeGitLabRoadmapRequest } from "../src/roadmap-items-gitlab.mjs";
import { forgejoRoadmapReader } from "../src/roadmap-items-forgejo.mjs";
import { azureRoadmapReader } from "../src/roadmap-items-azure.mjs";
import { roadmapFactsOf } from "../src/roadmap-collect.mjs";
import { ROADMAP_WAITS_MAX } from "../src/roadmap-plan.mjs";

// Issue #1254: a project's open items and their links, read on the host from each member's forge. Every forge's
// answers are faked here: no test reaches a network.

const status = (code) => Object.assign(new Error(`answered ${code}`), { status: code });
// The read's clock: it opens the done window (`ROADMAP_DONE_DAYS`), which these reads, with no done reader, never use.
const AT = Date.parse("2026-12-04T00:00:00Z");
const now = () => AT;

test("a reference is the member's spelling, # for an item and ! for a pull request where its numbers are its own", () => {
  assert.equal(itemRef("github", "acme/web", "#", 12), "github:acme/web#12");
  assert.deepEqual(memberRepo("gitlab:acme/sub/web"), { kind: "gitlab", repo: "acme/sub/web" });
  assert.equal(memberRepo("/srv/app"), null, "a folder is no repository");
  assert.equal(memberRepo("bitbucket:acme/web"), null);
});

test("one project's read: each member's items as references, a folder said as such, an unread forge never empty, and the bounds", async () => {
  const readers = {
    github: async (repo, { limit }) => ({ items: [{ kind: "issue", number: 1, title: "x".repeat(400), updatedAt: "2026-12-01T00:00:00Z", author: "ann", blockedBy: [{ number: 2 }, { path: "acme/api", number: 9 }], blocks: Array.from({ length: 30 }, (_, i) => ({ number: 100 + i })) }, { kind: "pr", number: 2, draft: true }].slice(0, limit) }),
    gitlab: async () => { throw status(403); },
  };
  const got = await readRoadmapItems({ members: ["github:acme/web", "/srv/app", "gitlab:acme/ops", "forgejo:acme/docs"], readerFor: (kind) => readers[kind] ?? null , now });
  assert.deepEqual(got.items.map((i) => i.ref), ["github:acme/web#1", "github:acme/web#2"]);
  const [issue, pull] = got.items;
  assert.equal(issue.title.length, 300, "a title is cut");
  assert.equal(issue.updatedAt, Date.parse("2026-12-01T00:00:00Z"));
  assert.deepEqual(issue.blockedBy, ["github:acme/web#2", "github:acme/api#9"], "a link in another repository keeps its path");
  assert.equal(issue.blocks.length, ROADMAP_LINKS_MAX, "a link list is bounded");
  assert.equal(pull.kind, "pr");
  assert.equal(pull.draft, true);
  assert.deepEqual(got.repos, [
    { member: "github:acme/web", state: "read", count: 2 },
    { member: "/srv/app", state: "not-a-repository" },
    { member: "gitlab:acme/ops", state: "unread", status: 403 },
    { member: "forgejo:acme/docs", state: "no-reader" },
  ]);
  assert.equal(got.cut, true, "an unread repository makes the read short");
});

test("the item budget is handed down and kept across members, a repository past the bound is skipped, and one item two members read is kept once", async () => {
  const limits = [];
  const many = (n) => async (repo, { limit }) => (limits.push([repo, limit]), { items: Array.from({ length: Math.min(n, limit) }, (_, i) => ({ kind: "issue", number: i + 1 })), cut: n > limit });
  const got = await readRoadmapItems({ members: ["github:a/one", "github:a/two", "github:a/three"], readerFor: () => many(3), maxItems: 5 , now });
  assert.deepEqual(limits, [["a/one", 5], ["a/two", 2]]);
  assert.equal(got.items.length, 5);
  assert.deepEqual(got.repos.map((r) => r.state), ["read", "read", "skipped"]);
  assert.equal(got.cut, true);
  const repos = await readRoadmapItems({ members: ["github:a/1", "github:a/2", "github:a/3"], readerFor: () => many(1), maxRepos: 2 , now });
  assert.deepEqual(repos.repos.map((r) => r.state), ["read", "read", "skipped"]);
  // Two Azure repositories of one project read the same work item: kept once.
  const shared = async () => ({ items: [{ kind: "issue", path: "proj", number: 7 }] });
  const azure = await readRoadmapItems({ members: ["azure:proj/a", "azure:proj/b"], readerFor: () => shared , now });
  assert.deepEqual(azure.items.map((i) => i.ref), ["azure:proj#7"]);
  // Issue #1310: a repository whose items the project's bound cut short says so on its own row, as drive judges a blocker by it.
  const over = async () => ({ items: Array.from({ length: 4 }, (_, i) => ({ kind: "issue", number: i + 1 })) });
  const trimmed = await readRoadmapItems({ members: ["github:a/one"], readerFor: () => over, maxItems: 3, now });
  assert.deepEqual(trimmed.repos, [{ member: "github:a/one", state: "read", count: 3, cut: true }]);
  // Issue #1688: cut by links alone, it holds every open item and says so; not where the bound cut it short as well.
  const linksOnly = (n) => async () => ({ items: Array.from({ length: n }, (_, i) => ({ kind: "issue", number: i + 1 })), cut: true, itemsCut: false });
  const rows = async (n) => (await readRoadmapItems({ members: ["gitlab:a/one"], readerFor: () => linksOnly(n), maxItems: 3, now })).repos;
  assert.deepEqual([await rows(3), await rows(4)], [[{ member: "gitlab:a/one", state: "read", count: 3, cut: true, itemsWhole: true }], [{ member: "gitlab:a/one", state: "read", count: 3, cut: true }]]);
});

test("GitHub: the issues with their parts and dependencies, and the pull requests with what they close, a page of fifty a call", async () => {
  const calls = [];
  const issue = (n, extra = {}) => ({ number: n, title: `issue ${n}`, updatedAt: "2026-12-02T00:00:00Z", author: { login: "ann" }, parent: null, subIssues: { nodes: [] }, blockedBy: { nodes: [] }, blocking: { nodes: [] }, ...extra });
  const request = async (route, { query, variables }) => {
    calls.push([route, query === ISSUES_QUERY ? "issues" : query === PULLS_QUERY ? "pulls" : "?", variables.after]);
    if (query === ISSUES_QUERY && variables.after === null) return { data: { data: { repository: { issues: { pageInfo: { hasNextPage: true, endCursor: "c1" }, nodes: [issue(1, { parent: { number: 5, repository: { nameWithOwner: "acme/web" } }, blockedBy: { nodes: [{ number: 3, repository: { nameWithOwner: "acme/api" } }] } })] } } } } };
    if (query === ISSUES_QUERY) return { data: { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [issue(2, { blocking: { nodes: [{ number: 1, repository: { nameWithOwner: "acme/web" } }] }, subIssues: { nodes: [{ number: 6, repository: { nameWithOwner: "acme/web" } }] } })] } } } } };
    return { data: { data: { repository: { pullRequests: { pageInfo: { hasNextPage: false }, nodes: [{ number: 8, title: "fix", updatedAt: "2026-12-03T00:00:00Z", isDraft: true, author: { login: "bot" }, closingIssuesReferences: { nodes: [{ number: 1, repository: { nameWithOwner: "acme/web" } }] } }] } } } } };
  };
  const got = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => githubRoadmapReader({ request , now }) });
  assert.deepEqual(calls, [["POST /graphql", "issues", null], ["POST /graphql", "issues", "c1"], ["POST /graphql", "pulls", null]]);
  const byRef = Object.fromEntries(got.items.map((i) => [i.ref, i]));
  assert.equal(byRef["github:acme/web#1"].parent, "github:acme/web#5");
  assert.deepEqual(byRef["github:acme/web#1"].blockedBy, ["github:acme/api#3"]);
  assert.deepEqual(byRef["github:acme/web#2"].blocks, ["github:acme/web#1"]);
  assert.deepEqual(byRef["github:acme/web#2"].children, ["github:acme/web#6"]);
  assert.equal(byRef["github:acme/web#8"].draft, true);
  assert.deepEqual(byRef["github:acme/web#8"].closes, ["github:acme/web#1"]);
  assert.equal(got.cut, false);
  // An answer with errors and no data is an unread repository, never an empty one.
  const broken = await readRoadmapItems({ members: ["github:acme/web"], readerFor: () => githubRoadmapReader({ request: async () => ({ status: 200, data: { errors: [{ message: "x" }], data: null } , now }) }) });
  assert.deepEqual(broken.repos, [{ member: "github:acme/web", state: "unread", status: 200 }]);
  assert.deepEqual(broken.items, []);
});

test("GitLab: issues and merge requests, each issue's blocking links (a related one is no dependency), the link reads bounded", async () => {
  const paths = [];
  const request = async (method, path) => {
    paths.push(path.replace(/\?.*$/, ""));
    if (path.includes("/issues?")) return path.includes("page=1") ? [{ iid: 1, title: "a", updated_at: "2026-12-01T00:00:00Z", author: { username: "ann" } }, { iid: 2, title: "b" }] : [];
    if (path.includes("/merge_requests?")) return path.includes("page=1") ? [{ iid: 3, title: "mr", draft: true, author: { username: "bot" } }] : [];
    if (path.endsWith("/issues/1/links")) return [{ iid: 2, link_type: "is_blocked_by", references: { full: "acme/sub/web#2" } }, { iid: 9, link_type: "blocks", references: { full: "acme/api#9" } }, { iid: 4, link_type: "relates_to", references: { full: "acme/sub/web#4" } }];
    if (path.endsWith("/links")) return [];
    throw status(404);
  };
  const got = await readRoadmapItems({ members: ["gitlab:acme/sub/web"], readerFor: () => gitlabRoadmapReader({ request, linkReads: 1 , now }) });
  assert.deepEqual(got.items.map((i) => i.ref), ["gitlab:acme/sub/web#1", "gitlab:acme/sub/web#2", "gitlab:acme/sub/web!3"]);
  assert.deepEqual(got.items[0].blockedBy, ["gitlab:acme/sub/web#2"]);
  assert.deepEqual(got.items[0].blocks, ["gitlab:acme/api#9"]);
  assert.equal(got.items[2].draft, true);
  assert.ok(paths.includes(`/projects/${encodeURIComponent("acme/sub/web")}/issues/1/links`));
  assert.ok(!paths.some((p) => p.endsWith("/issues/2/links")), "past the link reads' bound, unread");
  assert.equal(got.cut, true, "and the read says so");
  const refused = await readRoadmapItems({ members: ["gitlab:acme/web"], readerFor: () => gitlabRoadmapReader({ request: async () => ({ message: "not a list" , now }) }) });
  assert.equal(refused.repos[0].state, "unread");
});

test("Forgejo: every list read until an empty page, each issue's dependencies both ways", async () => {
  const request = async (method, path) => {
    if (path.includes("/issues?")) return path.includes("page=1&") || path.endsWith("page=1") ? [{ number: 1, title: "a", user: { login: "ann" } }] : path.includes("page=2") ? [{ number: 2, title: "b" }] : [];
    if (path.includes("/pulls?")) return path.includes("page=1") ? [{ number: 5, title: "pr", draft: true, user: { login: "bot" } }] : [];
    if (path.includes("/issues/1/dependencies")) return [{ number: 2, repository: { full_name: "acme/web" } }];
    if (path.includes("/issues/2/blocks")) return [{ number: 1, repository: { full_name: "acme/web" } }];
    return [];
  };
  const got = await readRoadmapItems({ members: ["forgejo:acme/web"], readerFor: () => forgejoRoadmapReader({ request , now }) });
  assert.deepEqual(got.items.map((i) => i.ref), ["forgejo:acme/web#1", "forgejo:acme/web#2", "forgejo:acme/web#5"]);
  assert.deepEqual(got.items[0].blockedBy, ["forgejo:acme/web#2"]);
  assert.deepEqual(got.items[1].blocks, ["forgejo:acme/web#1"]);
  assert.equal(got.items[2].kind, "pr");
  assert.equal(got.cut, false);
});

test("Azure DevOps: the project's open work items with their relations, the repository's active pull requests, and a repository that is not one", async () => {
  const asked = [];
  const request = async (method, path, body) => {
    asked.push([method, path.replace(/\?.*$/, "")]);
    if (path.includes("/_apis/wit/wiql")) return { workItems: [{ id: 77 }, { id: 78 }] };
    if (path.includes("/_apis/wit/workitems")) return { value: [
      { id: 77, fields: { "System.Title": "w", "System.ChangedDate": "2026-12-01T00:00:00Z", "System.CreatedBy": { uniqueName: "ann@x" } }, relations: [{ rel: "System.LinkTypes.Dependency-Reverse", url: "https://dev.azure.com/o/_apis/wit/workItems/78" }, { rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://dev.azure.com/o/_apis/wit/workItems/70" }, { rel: "System.LinkTypes.Related", url: "https://dev.azure.com/o/_apis/wit/workItems/99" }] },
      { id: 78, fields: { "System.Title": "v" }, relations: [{ rel: "System.LinkTypes.Dependency-Forward", url: "https://dev.azure.com/o/_apis/wit/workItems/77" }, { rel: "System.LinkTypes.Hierarchy-Forward", url: "https://dev.azure.com/o/_apis/wit/workItems/80" }] },
    ] };
    if (path.includes("/pullrequests")) return { value: [{ pullRequestId: 5, title: "pr", isDraft: true, createdBy: { uniqueName: "bot@x" } }] };
    throw status(404);
  };
  const got = await readRoadmapItems({ members: ["azure:proj/web"], readerFor: () => azureRoadmapReader({ request , now }) });
  assert.deepEqual(got.items.map((i) => i.ref), ["azure:proj#77", "azure:proj#78", "azure:proj/web!5"]);
  assert.deepEqual(got.items[0].blockedBy, ["azure:proj#78"]);
  assert.equal(got.items[0].parent, "azure:proj#70");
  assert.deepEqual(got.items[1].blocks, ["azure:proj#77"]);
  assert.deepEqual(got.items[1].children, ["azure:proj#80"]);
  assert.equal(got.items[2].draft, true);
  assert.deepEqual(asked.map(([m, p]) => `${m} ${p}`), ["POST /proj/_apis/wit/wiql", "GET /proj/_apis/wit/workitems", "GET /proj/_apis/git/repositories/web/pullrequests"]);
  const odd = await readRoadmapItems({ members: ["azure:just-one-part"], readerFor: () => azureRoadmapReader({ request , now }) });
  assert.deepEqual(odd.repos, [{ member: "azure:just-one-part", state: "unread", status: 404 }]);
});

test("each reader hands on an item's labels as the forge lists them, and none where it lists none (issue #1668)", async () => {
  const once = (path, rows) => (/page=1(?:&|$)/.test(path) ? rows : []);
  const node = (labels) => ({ number: 1, title: "a", ...(labels && { labels: { nodes: labels.map((name) => ({ name })) } }) });
  const readers = {
    github: githubRoadmapReader({ now, request: async (_route, { query }) => ({ data: { data: { repository: query === ISSUES_QUERY ? { issues: { pageInfo: {}, nodes: [node(["Checkout", "bug"])] } } : { pullRequests: { pageInfo: {}, nodes: [{ ...node(["docs"]), number: 2 }] } } } } }) }),
    gitlab: gitlabRoadmapReader({ now, request: async (_method, path) => (path.includes("/issues?") ? once(path, [{ iid: 1, title: "a", labels: ["Checkout", "bug"] }]) : path.includes("/merge_requests?") ? once(path, [{ iid: 2, title: "b", labels: ["docs"] }]) : []) }),
    forgejo: forgejoRoadmapReader({ now, request: async (_method, path) => (path.includes("/issues?") ? once(path, [{ number: 1, title: "a", labels: [{ name: "Checkout" }, { name: "bug" }] }]) : path.includes("/pulls?") ? once(path, [{ number: 2, title: "b", labels: [{ name: "docs" }] }]) : []) }),
    azure: azureRoadmapReader({ now, request: async (_method, path) => (path.includes("wiql") ? { workItems: [{ id: 1 }] } : path.includes("workitems") ? { value: [{ id: 1, fields: { "System.Title": "a", "System.Tags": "Checkout; bug" } }] } : { value: [{ pullRequestId: 2, title: "b" }] }) }),
  };
  for (const [kind, reader] of Object.entries(readers)) {
    const read = await readRoadmapItems({ members: [`${kind}:acme/web`], readerFor: () => reader });
    const kept = roadmapFactsOf(read, AT).items;
    assert.deepEqual(kept.map((i) => i.labels), [["checkout", "bug"], ...(kind === "azure" ? [undefined] : [["docs"]])], kind);
  }
  assert.match(ISSUES_QUERY, /labels\(first: 30\)/);
  assert.match(PULLS_QUERY, /labels\(first: 30\)/);
});

test("each reader asks for open items only, with the filters and fields that make them so", async () => {
  assert.match(ISSUES_QUERY, /issues\(states: OPEN,/);
  assert.match(PULLS_QUERY, /pullRequests\(states: OPEN,/);
  for (const field of ["parent {", "subIssues(first: 20)", "blockedBy(first: 20)", "blocking(first: 20)"]) assert.ok(ISSUES_QUERY.includes(field), field);
  assert.ok(PULLS_QUERY.includes("closingIssuesReferences(first: 20)"));
  const gl = [];
  await gitlabRoadmapReader({ request: async (m, path) => (gl.push(path), path.includes("/links") ? [] : []) })("acme/web", { limit: 5 });
  assert.deepEqual(gl, [`/projects/${encodeURIComponent("acme/web")}/issues?state=opened&order_by=updated_at&sort=desc&per_page=100&page=1`, `/projects/${encodeURIComponent("acme/web")}/merge_requests?state=opened&order_by=updated_at&sort=desc&per_page=100&page=1`]);
  const fj = [];
  await forgejoRoadmapReader({ request: async (m, path) => (fj.push(path), []) })("acme/web", { limit: 5 });
  assert.deepEqual(fj, ["/repos/acme/web/issues?state=open&type=issues&limit=50&page=1", "/repos/acme/web/pulls?state=open&limit=50&page=1", "/repos/acme/web"], "and the repository's own setting, whether its dependencies are on (#1274)");
  const az = [];
  await azureRoadmapReader({ request: async (m, path, body) => (az.push([path, body?.query ?? null]), path.includes("wiql") ? { workItems: [{ id: 1 }] } : { value: [] }) })("proj/web", { limit: 5 });
  assert.equal(az[0][0], "/proj/_apis/wit/wiql?$top=6&api-version=7.1");
  assert.match(az[0][1], /\[System\.State\] NOT IN \('Closed', 'Done', 'Removed', 'Resolved', 'Completed'\)/);
  assert.equal(az[1][0], "/proj/_apis/wit/workitems?ids=1&$expand=relations&errorPolicy=omit&api-version=7.1");
  assert.equal(az[2][0], "/proj/_apis/git/repositories/web/pullrequests?searchCriteria.status=active&$top=6&api-version=7.1", "one more than it keeps, to tell a cut");
});

test("two Azure repositories of one project: the work items read once, each repository's pull requests read", async () => {
  const request = async (method, path) => {
    if (path.includes("/wiql")) return { workItems: Array.from({ length: 4 }, (_, i) => ({ id: i + 1 })) };
    if (path.includes("/workitems")) return { value: [1, 2, 3, 4].map((id) => ({ id, fields: {} })) };
    if (path.includes("/repositories/a/")) return { value: [{ pullRequestId: 10 }] };
    if (path.includes("/repositories/b/")) return { value: [{ pullRequestId: 20 }] };
    throw status(404);
  };
  const got = await readRoadmapItems({ members: ["azure:proj/a", "azure:proj/b"], readerFor: () => azureRoadmapReader({ request , now }), maxItems: 6 });
  assert.deepEqual(got.items.map((i) => i.ref), ["azure:proj#1", "azure:proj#2", "azure:proj#3", "azure:proj#4", "azure:proj/a!10", "azure:proj/b!20"]);
  assert.deepEqual(got.repos.map((r) => [r.member, r.count]), [["azure:proj/a", 5], ["azure:proj/b", 1]]);
  // More open work items than one batch keeps: cut, said so.
  const many = await azureRoadmapReader({ request: async (m, path) => (path.includes("/wiql") ? { workItems: Array.from({ length: 4 }, (_, i) => ({ id: i + 1 })) } : path.includes("/workitems") ? { value: [] } : { value: [] }) })("proj/a", { limit: 3 });
  assert.equal(many.cut, true);
  const exact = await azureRoadmapReader({ request: async (m, path) => (path.includes("/wiql") ? { workItems: [{ id: 1 }, { id: 2 }] } : path.includes("/workitems") ? { value: [{ id: 1, fields: {} }, { id: 2, fields: {} }] } : { value: [] }) })("proj/a", { limit: 3 });
  assert.equal(exact.cut, false, "no more than it kept");
  // Issue #1688: past Azure's 200 items a call the rest are asked for in the next one.
  const sizes = [];
  const wide = await azureRoadmapReader({ request: async (m, path) => {
    if (path.includes("/wiql")) return { workItems: Array.from({ length: Number(/top=(\d+)/.exec(path)[1]) }, (_, i) => ({ id: i + 1 })) };
    const ids = /ids=([\d,]+)/.exec(path)?.[1].split(",").map(Number) ?? null;
    if (ids !== null) sizes.push(ids.length);
    return { value: ids === null ? [] : ids.map((id) => ({ id, fields: {} })) };
  } })("proj/a", { limit: 450 });
  assert.deepEqual([sizes, new Set(wide.items.map((i) => i.number)).size, wide.cut], [[200, 200, 50], 450, true]);
});

test("every forge's pages, and one update's waits, reach the bound of a project's items (#1688)", async () => {
  assert.equal(ROADMAP_WAITS_MAX, ROADMAP_ITEMS_MAX);
  const issues = Array.from({ length: ROADMAP_ITEMS_MAX }, (_, i) => i + 1);
  const slice = (path) => { const [size, page] = [Number(/(?:per_page|limit)=(\d+)/.exec(path)[1]), Number(/[?&]page=(\d+)/.exec(path)[1])]; return issues.slice((page - 1) * size, page * size); };
  const github = async (_route, { query, variables }) => {
    const field = query.includes("pullRequests(") ? "pullRequests" : "issues", from = Number(variables.after ?? 0), size = Number(/first: (\d+), after/.exec(query)[1]);
    const nodes = field === "issues" ? issues.slice(from, from + size).map((number) => ({ number })) : [];
    return { data: { data: { repository: { [field]: { pageInfo: { hasNextPage: field === "issues" && from + size < issues.length, endCursor: String(from + size) }, nodes } } } } };
  };
  const gitlab = async (_m, path) => (path.includes("/issues?") ? slice(path).map((iid) => ({ iid })) : []);
  const forgejo = async (_m, path) => (path.includes("/issues?") ? slice(path).map((number) => ({ number })) : path.includes("?") ? [] : {});
  for (const [name, reader] of Object.entries({ github: githubRoadmapReader({ request: github }), gitlab: gitlabRoadmapReader({ request: gitlab }), forgejo: forgejoRoadmapReader({ request: forgejo }) })) {
    const got = await reader("acme/web", { limit: ROADMAP_ITEMS_MAX });
    assert.deepEqual([got.items.length, got.itemsCut ?? got.cut], [ROADMAP_ITEMS_MAX, false], name);
  }
  // Azure at the bound still asks whether there is a pull request, and an instance of Forgejo that pages by ten is read to its end.
  const azure = (pulls) => azureRoadmapReader({ request: async (_m, path) => (path.includes("/wiql") ? { workItems: issues.map((id) => ({ id })) } : { value: path.includes("/pullrequests") ? pulls : /ids=([\d,]+)/.exec(path)[1].split(",").map((id) => ({ id: Number(id), fields: {} })) }) })("proj/a", { limit: ROADMAP_ITEMS_MAX });
  assert.deepEqual([await azure([]), await azure([{ pullRequestId: 1 }])].map((got) => [got.items.length, got.cut]), [[ROADMAP_ITEMS_MAX, false], [ROADMAP_ITEMS_MAX, true]]);
  const small = await forgejoRoadmapReader({ request: async (_m, path) => (path.includes("/issues?") ? issues.slice((Number(/[?&]page=(\d+)/.exec(path)[1]) - 1) * 10, Number(/[?&]page=(\d+)/.exec(path)[1]) * 10).map((number) => ({ number })) : path.includes("?") ? [] : {}) })("acme/web", { limit: ROADMAP_ITEMS_MAX });
  assert.deepEqual([small.items.length, small.itemsCut], [ROADMAP_ITEMS_MAX, false]);
});

test("a link to the item's own repository in the forge's spelling carries the member's, and one failed link read leaves that issue's links unread", async () => {
  const gh = async () => ({ data: { data: { repository: { issues: { pageInfo: { hasNextPage: false }, nodes: [{ number: 1, blockedBy: { nodes: [{ number: 2, repository: { nameWithOwner: "acme/web" } }] } }, { number: 2 }] }, pullRequests: { pageInfo: { hasNextPage: false }, nodes: [] } } } } });
  const got = await readRoadmapItems({ members: ["github:Acme/Web"], readerFor: () => githubRoadmapReader({ request: gh , now }) });
  assert.deepEqual(got.items.map((i) => i.ref), ["github:Acme/Web#1", "github:Acme/Web#2"]);
  assert.deepEqual(got.items[0].blockedBy, ["github:Acme/Web#2"], "one reference for the link and the item it names");
  // Forgejo with dependencies switched off answers 404 on one issue's read: that issue's links unread, the items kept.
  const request = async (method, path) => {
    if (path.includes("/issues?")) return path.includes("page=1") ? [{ number: 1 }, { number: 2 }] : [];
    if (path.includes("/pulls?")) return [];
    if (path.includes("/issues/1/")) throw status(404);
    if (path.includes("/issues/2/dependencies")) return [{ number: 1, repository: { full_name: "acme/web" } }];
    if (path.includes("/issues/2/blocks")) return { message: "not a list" };
    return [];
  };
  const fj = await readRoadmapItems({ members: ["forgejo:acme/web"], readerFor: () => forgejoRoadmapReader({ request , now }) });
  assert.deepEqual(fj.items.map((i) => [i.ref, i.blockedBy]), [["forgejo:acme/web#1", []], ["forgejo:acme/web#2", []]], "a failed read and a read of no list both leave the links unread");
  assert.equal(fj.repos[0].state, "read");
  assert.equal(fj.cut, true);
  // A reader factory that throws is a forge this host cannot read, never a thrown read; a member of three parts on
  // GitHub is no repository it can read.
  const thrown = await readRoadmapItems({ members: ["github:a/b", "github:a/b/c"], readerFor: (kind) => { if (kind === "github") return githubRoadmapReader({ request: gh , now }); throw new Error("x"); } });
  assert.deepEqual(thrown.repos.map((r) => r.state), ["read", "unread"]);
  const factory = await readRoadmapItems({ members: ["gitlab:a/b"], readerFor: () => { throw new Error("no auth"); } , now });
  assert.deepEqual(factory.repos, [{ member: "gitlab:a/b", state: "no-reader" }]);
});

test("a pull request of pi-dispatch's own closes the issue its branch names, on GitLab, Forgejo and Azure DevOps (#1254, drive)", async () => {
  assert.deepEqual(closesOfBranch("pi/issue-12"), [{ number: 12 }]);
  assert.deepEqual(closesOfBranch("pi/issue-12-r2"), [{ number: 12 }], "a replica's branch");
  assert.deepEqual(closesOfBranch("refs/heads/pi/issue-7", "Fabrikam"), [{ number: 7, path: "Fabrikam" }]);
  for (const other of ["feature/x", "pi/issue-0", "pi/issue-12/x", "pi/issue-", null]) assert.deepEqual(closesOfBranch(other), [], String(other));
  const request = async (method, path) => {
    if (path.includes("/issues?")) return path.includes("page=1") ? [{ iid: 12, title: "a" }] : [];
    if (path.includes("/merge_requests?")) return path.includes("page=1") ? [{ iid: 3, title: "mr", source_branch: "pi/issue-12" }, { iid: 4, title: "other", source_branch: "feature/x" }] : [];
    return [];
  };
  const got = await readRoadmapItems({ members: ["gitlab:acme/web"], readerFor: () => gitlabRoadmapReader({ request , now }) });
  assert.deepEqual(got.items.filter((i) => i.kind === "pr").map((i) => [i.ref, i.closes]), [["gitlab:acme/web!3", ["gitlab:acme/web#12"]], ["gitlab:acme/web!4", []]]);
});

// Issue #1274: what the labs measured on live forges (Forgejo 14.0.5, GitLab CE 19.6.2), each answer as it came.
test("Forgejo: a repository whose dependencies are switched off reads its blocks alone and is not cut; one whose dependency read fails still is", async () => {
  const issues = [{ number: 1, title: "Document exports", updated_at: "2026-12-08T07:47:40Z", user: { login: "human" }, repository: { full_name: "human/docs" } }];
  const asked = [];
  const answer = (setting) => async (m, path) => {
    asked.push(path);
    if (path === "/repos/human/docs") { if (setting === "throws") throw Object.assign(new Error("forgejo GET returned 500"), { status: 500 }); return { full_name: "human/docs", internal_tracker: { enable_time_tracker: false, allow_only_contributors_to_track_time: true, enable_issue_dependencies: setting } }; }
    if (path.startsWith("/repos/human/docs/issues?") && path.endsWith("page=1")) return issues;
    // As 14.0.5 answers with dependencies off: 404 to the dependencies, a list to the blocks.
    if (path.includes("/dependencies")) throw Object.assign(new Error("forgejo GET returned 404"), { status: 404 });
    if (path.includes("/blocks")) return [{ number: 4, repository: { full_name: "human/web" } }];
    return [];
  };
  const off = await forgejoRoadmapReader({ request: answer(false) })("human/docs", { limit: 10 });
  assert.equal(off.cut, false, "dependencies off: nothing it could read is missing");
  assert.deepEqual([off.items[0].blockedBy, off.items[0].blocks], [[], [{ path: "human/web", number: 4 }]], "what it blocks is still read");
  assert.ok(!asked.some((p) => p.includes("/dependencies")), "the dependencies are not asked for");
  const on = await forgejoRoadmapReader({ request: answer(true) })("human/docs", { limit: 10 });
  assert.deepEqual([on.cut, on.itemsCut], [true, false], "dependencies on and their read failing: cut, as before, with every item in it");
  const unknown = await forgejoRoadmapReader({ request: answer("throws") })("human/docs", { limit: 10 });
  assert.equal(unknown.cut, true, "a repository read that fails changes nothing");
});

// Issue #1301: a GitLab task's parent and an issue's tasks, read through the work items API. The lab's answers
// (fixtures/roadmap-lab/gitlab-hierarchy.json, GitLab CE 19.6.2 Free, the jobs' read_api token) replayed through the
// real readers; the ways a hierarchy read fails are faked beside them.
const gitlabLab = JSON.parse(readFileSync(new URL("./fixtures/roadmap-lab/gitlab-hierarchy.json", import.meta.url), "utf8"));

/** A `makeGitLabRoadmapRequest` that answers each recorded call, REST by method and path, GraphQL by its variables. */
function replayGitLab(calls) {
  const sent = [];
  const request = async (method, path) => {
    const call = calls.find((c) => c.method === method && c.path === path);
    if (!call) throw Object.assign(new Error(`no recorded answer for ${method} ${path}`), { status: 599 });
    sent.push(path);
    return call.body;
  };
  request.graphql = async (query, variables) => {
    assert.equal(query, gitlabLab.query, "the query the lab answered");
    const call = calls.find((c) => c.path === "/api/graphql" && JSON.stringify(c.variables) === JSON.stringify(variables));
    if (!call) throw Object.assign(new Error(`no recorded answer for ${JSON.stringify(variables)}`), { status: 599 });
    sent.push(variables);
    return call.body;
  };
  return { request, sent };
}

test("GitLab: a task names its parent and an issue its tasks, read through the work items API (#1301, measured on 19.6.2)", async () => {
  assert.equal(HIERARCHY_QUERY, gitlabLab.query, "the query sent is the one measured: change it and measure again");
  assert.ok(gitlabLab.complexity.score < gitlabLab.complexity.limit, "inside GitLab's query complexity limit");
  const { request, sent } = replayGitLab(gitlabLab.calls);
  const got = await readRoadmapItems({ members: ["gitlab:root/tasks"], readerFor: () => gitlabRoadmapReader({ request }), now });
  const of = Object.fromEntries(got.items.map((i) => [i.ref, [i.parent, i.children]]));
  assert.deepEqual(of, {
    "gitlab:root/tasks#8": [null, []],
    "gitlab:root/tasks#7": ["gitlab:root/web#2", []],
    "gitlab:root/tasks#6": ["gitlab:root/tasks#2", []],
    "gitlab:root/tasks#4": ["gitlab:root/tasks#1", []],
    "gitlab:root/tasks#3": [null, []],
    "gitlab:root/tasks#2": [null, ["gitlab:root/tasks#6"]],
    "gitlab:root/tasks#1": [null, ["gitlab:root/tasks#4", "gitlab:root/tasks#5"]],
  }, "a task's parent in its own project or another's, a moved task under its new parent, an issue's tasks open and closed, and a parent the reader cannot see read as none");
  assert.equal(got.cut, false);
  assert.deepEqual(sent.filter((s) => typeof s === "object"), [{ path: "root/tasks", iids: ["8", "7", "6", "4", "3", "2", "1"] }], "one query for the repository, the issues whose links are read");
  // Read alone, as the list reads it.
  const one = async (n) => (await gitlabRoadmapItemReader({ request })("root/tasks", { number: n, pull: false })).item;
  assert.deepEqual([(await one(4)).parent, (await one(4)).children], [{ path: "root/tasks", number: 1 }, []]);
  assert.deepEqual((await one(1)).children, [{ path: "root/tasks", number: 4 }, { path: "root/tasks", number: 5 }]);
  assert.equal((await one(8)).parent, null);
});

test("GitLab: a hierarchy read that fails leaves the items without one and the read cut; a GitLab with no such field is not cut", async () => {
  const issues = [{ iid: 2, issue_type: "issue", title: "a" }, { iid: 1, issue_type: "task", title: "b" }];
  const rest = async (m, path) => (path.includes("/issues?state=opened") && path.endsWith("page=1") ? issues : []);
  const withGraphql = (graphql) => Object.assign(async (...a) => rest(...a), { graphql });
  const read = (graphql) => gitlabRoadmapReader({ request: withGraphql(graphql) })("acme/web", { limit: 10 });
  const family = (got) => got.items.map((i) => [i.number, i.parent, i.children]);
  const none = [[2, null, []], [1, null, []]];
  const answered = { data: { project: { workItems: { nodes: [
    { iid: "1", widgets: [{}, { parent: { reference: "acme/web#2", workItemType: { name: "Issue" } }, children: { nodes: [] } }] },
    { iid: "2", widgets: [{ parent: { reference: "acme&3", workItemType: { name: "Epic" } }, children: { nodes: [{ reference: "acme/web#1", workItemType: { name: "Task" } }, { reference: "acme/web#9", workItemType: { name: "Epic" } }] } }] },
  ] } } } };
  const ok = await read(async () => answered);
  assert.deepEqual(family(ok), [[2, null, [{ path: "acme/web", number: 1 }]], [1, { path: "acme/web", number: 2 }, []]], "an epic (a group's item, paid tiers) is no project's item and is not kept");
  assert.equal(ok.cut, false);
  for (const [why, graphql] of [
    ["a call that throws", async () => { throw status(502); }],
    ["errors and no data", async () => ({ errors: [{ message: "Internal server error" }] })],
    ["data beside another error", async () => ({ ...answered, errors: [{ message: "Timeout on hierarchy", extensions: { code: "timeout" } }] })],
    ["no project", async () => ({ data: { project: null } })],
    ["no answer", async () => null],
  ]) {
    const got = await read(graphql);
    assert.deepEqual(family(got), none, why);
    assert.equal(got.cut, true, `${why}: cut, as a failed link read is`);
  }
  // As 19.6.2 answers an unknown field: a GitLab without the work items API, read as before and never cut for it.
  const old = await read(async () => ({ errors: [{ message: "Field 'workItems' doesn't exist on type 'Project'", extensions: { code: "undefinedField", typeName: "Project", fieldName: "workItems" } }] }));
  assert.deepEqual([family(old), old.cut], [none, false]);
  // A request with no GraphQL (another caller's) asks nothing more and is not cut.
  const plain = await gitlabRoadmapReader({ request: rest })("acme/web", { limit: 10 });
  assert.deepEqual([family(plain), plain.cut], [none, false]);
  // No issue read: nothing asked.
  let asked = 0;
  await gitlabRoadmapReader({ request: Object.assign(async () => [], { graphql: async () => { asked += 1; return answered; } }) })("acme/web", { limit: 10 });
  assert.equal(asked, 0);
  // One item read alone whose hierarchy read fails is still read, with none.
  const single = Object.assign(async (m, path) => (path.endsWith("/links") ? [] : { iid: 1, state: "opened", updated_at: "2026-12-08T00:00:00Z" }), { graphql: async () => { throw status(500); } });
  assert.deepEqual((await gitlabRoadmapItemReader({ request: single })("acme/web", { number: 1, pull: false })).item.parent, null);
});

test("GitLab: the hierarchy query uses every variable it declares and reads the issues whose links are read, at most a page", async () => {
  const declared = [...HIERARCHY_QUERY.matchAll(/\$(\w+):/g)].map((m) => m[1]);
  assert.deepEqual(declared, ["path", "iids"]);
  for (const name of declared) assert.ok(HIERARCHY_QUERY.split(`$${name}:`).join("").includes(`$${name}`), `$${name} is used`);
  assert.match(HIERARCHY_QUERY, /workItems\(iids: \$iids, first: 100\)/);
  assert.match(HIERARCHY_QUERY, /children\(first: 20\)/);
  const issues = Array.from({ length: 5 }, (_, i) => ({ iid: 5 - i, issue_type: "issue" }));
  const sent = [];
  const request = Object.assign(async (m, path) => (path.includes("/issues?state=opened") && path.endsWith("page=1") ? issues : []), { graphql: async (q, v) => (sent.push(v), { data: { project: { workItems: { nodes: [] } } } }) });
  const got = await gitlabRoadmapReader({ request, linkReads: 3 })("acme/sub/web", { limit: 10 });
  assert.deepEqual(sent, [{ path: "acme/sub/web", iids: ["5", "4", "3"] }], "the project by its whole path, the newest issues up to the link reads' bound");
  assert.deepEqual([got.cut, got.itemsCut], [true, false], "past that bound the read is cut already, by the links");
  const less = await gitlabRoadmapReader({ request })("acme/sub/web", { limit: 4 });
  assert.deepEqual([less.cut, less.itemsCut], [true, true], "and here an issue is left out");
});

test("GitLab: the roadmap's request posts GraphQL to the same GitLab with the same token header, bounded, no redirects, and start.mjs reads through it", async () => {
  const seen = [];
  const fetchFn = async (url, init) => {
    seen.push({ url, method: init.method, headers: init.headers, redirect: init.redirect, signal: init.signal instanceof AbortSignal, body: init.body === undefined ? undefined : JSON.parse(init.body) });
    if (url.includes("/refused")) return new Response("{\"message\":\"secret detail\"}", { status: 401 });
    if (url.endsWith("/api/graphql")) return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
    return new Response("[]", { status: 200 });
  };
  const request = makeGitLabRoadmapRequest({ apiUrl: "https://gl.example/", token: "tok", fetchFn, timeoutMs: 1000 });
  assert.deepEqual(await request("GET", "/projects/1/issues?x=1"), []);
  assert.deepEqual(await request.graphql("query { x }", { a: 1 }), { data: { ok: true } });
  assert.deepEqual(seen.map((s) => [s.method, s.url]), [["GET", "https://gl.example/api/v4/projects/1/issues?x=1"], ["POST", "https://gl.example/api/graphql"]]);
  assert.equal(seen[1].headers["PRIVATE-TOKEN"], "tok");
  assert.equal(seen[1].redirect, "error");
  assert.equal(seen[1].signal, true);
  assert.deepEqual(seen[1].body, { query: "query { x }", variables: { a: 1 } });
  const refused = makeGitLabRoadmapRequest({ apiUrl: "https://gl.example/refused", token: "tok", fetchFn });
  await assert.rejects(refused.graphql("query { x }", {}), (e) => e.status === 401 && !String(e.message).includes("secret"));
  // The open, the done and the one-item reads of start.mjs take this request; the maker keeps the plain one.
  const src = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
  const forge = src.slice(src.indexOf("const forgeRoadmapRequest = async"), src.indexOf("const ROADMAP_READERS ="));
  assert.match(forge, /if \(kind === "gitlab"\) return makeGitLabRoadmapRequest\(\{ apiUrl: config\.gitlab\.apiUrl, token, timeoutMs: ROADMAP_READ_MS \}\);/);
  assert.match(src, /const readRoadmapItemNow = [^\n]*forgeRoadmapRequest\(kind, repo\)/);
});

test("an item's work is asked by every name its record may have: an Azure work item's repositories, and one name for all else (#1724)", async () => {
	const { readByNames, workNamesOf } = await import("../src/roadmap-items.mjs");
	const members = ["azure:Shop/Web", "azure:shop/api", "azure:other/api", "github:shop/web"];
	assert.deepEqual(workNamesOf("azure:Shop#7", members), ["azure:shop#7", "azure:shop/web#7", "azure:shop/api#7"]);
	for (const ref of ["azure:shop/web#7", "azure:shop/web!7", "github:Shop/Web#7", "gitlab:shop/web!7"]) assert.deepEqual(workNamesOf(ref, members), [ref.toLowerCase()]);
	const read = async (name) => (name === "azure:shop/api#7" ? { name } : null);
	assert.deepEqual(await readByNames("azure:Shop#7", members, read), { name: "azure:shop/api#7" });
	assert.equal(await readByNames("azure:shop#8", members, read), null);
	await assert.rejects(readByNames("azure:shop#7", members, async () => { throw new Error("down"); }), /down/, "what was not read is never none");
});
