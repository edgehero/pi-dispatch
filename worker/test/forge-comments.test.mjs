import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAzureHost } from "../src/azure-host.mjs";
import { FORGE_COMMENT_PAGES_MAX, FORGE_COMMENTS_MAX, linkPage } from "../src/forge-comments.mjs";
import { makeForgejoHost } from "../src/forgejo-host.mjs";
import { makeGitHubHost } from "../src/github-host.mjs";
import { makeGitLabHost } from "../src/gitlab-host.mjs";

// Issue #1263: each forge host's one-item `readComments`, the newest 20 of an item's comments, oldest first, against a
// stub of that forge's API: no request leaves the process. GitHub and Forgejo page by `Link`, GitLab by `X-Next-Page`
// with its notes newest first, Azure DevOps a work item's newest first and a pull request's threads whole.

const range = (from, to) => (from <= to ? Array.from({ length: to - from + 1 }, (_, i) => from + i) : Array.from({ length: from - to + 1 }, (_, i) => from - i));
const at = (n) => new Date(Date.UTC(2026, 11, 1) + n * 60_000).toISOString();
const json = (body, headers = {}) => ({ ok: true, status: 200, json: async () => body, headers: new Headers(headers) });

test("linkPage reads a page number off a Link header by its rel, and nothing a forge did not write (#1263)", () => {
	const link = '<https://api.github.com/repositories/1/issues/2/comments?per_page=100&page=2>; rel="next", <https://api.github.com/repositories/1/issues/2/comments?per_page=100&page=7>; rel="last"';
	assert.equal(linkPage(link, "last"), 7);
	assert.equal(linkPage(link, "next"), 2);
	assert.equal(linkPage(link, "prev"), null);
	assert.equal(linkPage('<https://x/y?page=3>; rel="prev last"', "last"), 3, "a rel list");
	assert.equal(linkPage('<https://x/y?pages=3>; rel="last"', "last"), null);
	assert.equal(linkPage(null, "last"), null);
	assert.equal(linkPage("x".repeat(5000), "last"), null);
});

test("GitHub: the newest 20 by Link paging, the last page and the one before it when short, oldest first, the login and the time (#1263)", async () => {
	const all = range(1, 230).map((n) => ({ id: n, user: { login: `u${n}` }, created_at: at(n), body: `c${n}` }));
	const calls = [];
	const octokitFor = (token) => ({
		request: async (route, params) => {
			calls.push({ route, params, token });
			assert.equal(route, "GET /repos/{owner}/{repo}/issues/{issue_number}/comments");
			const page = params.page;
			const data = all.slice((page - 1) * params.per_page, page * params.per_page);
			return { data, headers: { link: `<https://api.github.com/x?per_page=100&page=${page + 1}>; rel="next", <https://api.github.com/x?per_page=100&page=3>; rel="last"` } };
		},
	});
	const host = makeGitHubHost({ log: () => {}, octokitFor });
	const { comments: got, older } = await host.readComments("acme/api", { type: "pull_request", number: 12 }, "tok");
	assert.deepEqual(calls.map((c) => c.params.page), [1, 3], "page 3 holds 30: enough");
	assert.equal(older, 210, "the older ones left out, counted from the full pages before the last");
	assert.equal(got.length, FORGE_COMMENTS_MAX);
	assert.deepEqual(got[0], { author: "u211", at: at(211), body: "c211" });
	assert.deepEqual(got.at(-1), { author: "u230", at: at(230), body: "c230" });
	assert.equal(calls[0].params.issue_number, 12, "a pull request's conversation on the issue route");
	// A short last page: the one before it is read too.
	const short = range(1, 205).map((n) => ({ id: n, user: { login: `u${n}` }, created_at: at(n), body: `c${n}` }));
	const pages = [];
	const host2 = makeGitHubHost({ log: () => {}, octokitFor: () => ({ request: async (_r, p) => (pages.push(p.page), { data: short.slice((p.page - 1) * 100, p.page * 100), headers: { link: '<https://api.github.com/x?page=3>; rel="last"' } }) }) });
	const { comments: got2, older: older2 } = await host2.readComments("acme/api", { type: "issue", number: 1 }, "tok");
	assert.deepEqual(pages, [1, 3, 2]);
	assert.deepEqual(got2.map((c) => c.body), range(186, 205).map((n) => `c${n}`));
	assert.equal(older2, 185);
	// One page, no Link: that page.
	const host3 = makeGitHubHost({ log: () => {}, octokitFor: () => ({ request: async () => ({ data: [{ user: null, created_at: "nope", body: null }], headers: {} }) }) });
	assert.deepEqual(await host3.readComments("acme/api", { type: "issue", number: 1 }, "tok"), { comments: [{ author: "", at: null, body: "" }], older: 0 });
	// A 404 is the forge's, with its status.
	const host4 = makeGitHubHost({ log: () => {}, octokitFor: () => ({ request: async () => { throw Object.assign(new Error("Not Found"), { status: 404 }); } }) });
	await assert.rejects(host4.readComments("acme/api", { type: "issue", number: 1 }, "tok"), (e) => e.status === 404);
});

test("Forgejo: Link paging where its answer pages, the whole list where it does not (#1263)", async () => {
	const all = range(1, 75).map((n) => ({ user: { login: `f${n}` }, created_at: at(n), body: `b${n}` }));
	const urls = [];
	const paged = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: async (url) => {
		urls.push(url);
		const page = Number(new URL(url).searchParams.get("page") ?? "1");
		return json(all.slice((page - 1) * 30, page * 30), { link: '<https://fj.test/api/v1/repos/acme/api/issues/9/comments?page=3>; rel="last"' });
	} });
	const { comments: got, older } = await paged.readComments("acme/api", { type: "issue", number: 9 }, "tok");
	assert.deepEqual(urls, ["https://fj.test/api/v1/repos/acme/api/issues/9/comments", "https://fj.test/api/v1/repos/acme/api/issues/9/comments?page=3", "https://fj.test/api/v1/repos/acme/api/issues/9/comments?page=2"]);
	assert.deepEqual(got.map((c) => c.body), range(56, 75).map((n) => `b${n}`));
	assert.equal(older, 55, "counted from the first page's length where it gives no total");
	// Its `X-Total-Count`, where it gives one, is the count.
	const told = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: async (url) => {
		const page = Number(new URL(url).searchParams.get("page") ?? "1");
		return json(all.slice((page - 1) * 30, page * 30), { link: '<https://fj.test/x?page=3>; rel="last"', "x-total-count": "80" });
	} });
	assert.equal((await told.readComments("acme/api", { type: "issue", number: 9 }, "tok")).older, 60);
	const whole = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: async () => json(all) });
	const wholeRead = await whole.readComments("acme/api", { type: "pull_request", number: 9 }, "tok");
	assert.deepEqual(wholeRead.comments.map((c) => c.author), range(56, 75).map((n) => `f${n}`));
	assert.equal(wholeRead.older, 55);
	const gone = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: async () => ({ ok: false, status: 404, json: async () => ({}), headers: new Headers() }) });
	await assert.rejects(gone.readComments("acme/api", { type: "issue", number: 9 }, "tok"), (e) => e.status === 404);
});

test("GitLab: notes newest first, people's comments only, X-Next-Page followed while fewer than 20, at most three pages, then oldest first (#1263)", async () => {
	const urls = [];
	const note = (n, system = false) => ({ id: n, system, author: { username: `g${n}` }, created_at: at(n), body: `n${n}` });
	// Page 1: 15 notes, 10 of them system; page 2: 30 people's notes; page 3 never needed.
	const pages = { 1: range(100, 86).map((n) => note(n, n % 3 !== 0)), 2: range(85, 56).map((n) => note(n)), 3: range(55, 1).map((n) => note(n)) };
	const host = makeGitLabHost({ apiUrl: "https://gl.test", fetchFn: async (url) => {
		urls.push(url);
		const page = Number(new URL(url).searchParams.get("page"));
		return json(pages[page], page < 3 ? { "x-next-page": String(page + 1) } : {});
	} });
	const { comments: got, older } = await host.readComments({ repo: "group/sub/proj", byPath: true }, { type: "pull_request", number: 4 }, "glpat-x");
	assert.equal(urls.length, 2);
	assert.equal(older, null, "a page left unread may hold more: GitLab has not said how many");
	const first = new URL(urls[0]);
	assert.equal(first.pathname, "/api/v4/projects/group%2Fsub%2Fproj/merge_requests/4/notes", "a reviewed path, encoded once; a merge request's notes");
	assert.deepEqual(Object.fromEntries(first.searchParams), { activity_filter: "only_comments", sort: "desc", order_by: "created_at", per_page: "100", page: "1" });
	assert.equal(got.length, FORGE_COMMENTS_MAX);
	assert.ok(got.every((c) => !["g100", "g98"].includes(c.author)), "system notes skipped");
	const ordered = got.map((c) => Number(c.author.slice(1)));
	assert.deepEqual([...ordered].sort((a, b) => a - b), ordered, "oldest first");
	// Never past three pages, however many it says follow.
	let asked = 0;
	const endless = makeGitLabHost({ apiUrl: "https://gl.test", fetchFn: async () => (asked++, json([note(1, true)], { "x-next-page": "2" })) });
	assert.deepEqual(await endless.readComments(7, { type: "issue", number: 1 }, "t"), { comments: [], older: null });
	assert.equal(asked, FORGE_COMMENT_PAGES_MAX);
	// Every page read: the people's comments past the 20 are counted.
	const one = makeGitLabHost({ apiUrl: "https://gl.test", fetchFn: async () => json([...range(25, 1).map((n) => note(n)), note(99, true)]) });
	const exact = await one.readComments(7, { type: "issue", number: 1 }, "t");
	assert.equal(exact.comments.length, FORGE_COMMENTS_MAX);
	assert.equal(exact.older, 5);
});

test("Azure DevOps: a work item's newest comments in one page, deleted ones left out; a pull request's threads, people's comments only, the newest 20 by when each was published (#1263)", async () => {
	const urls = [];
	const comments = range(1, 25).map((n) => ({ text: `<p>w${n}</p>`, createdBy: { displayName: `A ${n}` }, createdDate: at(n), isDeleted: n === 25 }));
	const host = makeAzureHost({ orgUrl: "https://dev.azure.com/acme", fetchFn: async (url) => {
		urls.push(url);
		if (url.includes("/_apis/wit/workItems/")) return json({ count: 25, comments: [...comments].reverse() });
		if (url.includes("/_apis/git/repositories/web?")) return json({ id: "repo-guid" });
		if (url.includes("/threads?")) return json({ value: [
			{ comments: range(1, 15).map((n) => ({ author: { displayName: `P ${n}` }, content: `t${n}`, publishedDate: at(n), commentType: "text" })) },
			{ isDeleted: true, comments: [{ author: { displayName: "gone" }, content: "x", publishedDate: at(99), commentType: "text" }] },
			{ comments: [...range(16, 30).map((n) => ({ author: { displayName: `P ${n}` }, content: `t${n}`, publishedDate: at(n), commentType: "text" })), { author: { displayName: "Azure" }, content: "voted", publishedDate: at(100), commentType: "system" }] },
		] });
		throw new Error(`unrouted ${url}`);
	} });
	const ref = { repo: "proj/web", azure: { project: "proj", repository: "web" } };
	const { comments: work, older } = await host.readComments(ref, { type: "issue", number: 31 }, "pat");
	assert.equal(older, 4, "the live ones past the 20 on its one page");
	assert.ok(urls[0].startsWith("https://dev.azure.com/acme/proj/_apis/wit/workItems/31/comments?$top=20&order=desc&api-version=7.1-preview.4"), urls[0]);
	assert.equal(work.length, FORGE_COMMENTS_MAX);
	assert.deepEqual(work.map((c) => c.body), range(5, 24).map((n) => `<p>w${n}</p>`), "the deleted one left out, the newest 20 oldest first");
	assert.equal(work[0].author, "A 5");
	const { comments: pr, older: prOlder } = await host.readComments(ref, { type: "pull_request", number: 8 }, "pat");
	assert.ok(urls.some((u) => u.includes("/_apis/git/repositories/repo-guid/pullRequests/8/threads?api-version=7.1")));
	assert.deepEqual(pr.map((c) => c.body), range(11, 30).map((n) => `t${n}`), "no system comment, no deleted thread");
	assert.equal(prOlder, 10);
	// Its `totalCount` says what the page did not hold; a continuation with no count says some, not how many.
	const counted = makeAzureHost({ orgUrl: "https://dev.azure.com/acme", fetchFn: async () => json({ totalCount: 40, comments: [...comments].reverse() }) });
	assert.equal((await counted.readComments(ref, { type: "issue", number: 31 }, "pat")).older, 19);
	const continued = makeAzureHost({ orgUrl: "https://dev.azure.com/acme", fetchFn: async () => json({ continuationToken: "abc", comments: [...comments].reverse() }) });
	assert.equal((await continued.readComments(ref, { type: "issue", number: 31 }, "pat")).older, null);
});

test("a comment says who wrote it and when it was last changed, where its forge does: each forge's own names for them (#1240)", async () => {
	const changed = at(9);
	const read = async (host, ref, target) => (await host.readComments(ref, target, "t")).comments.map(({ body: _body, author: _author, ...rest }) => rest);
	const issue = { type: "issue", number: 1 };
	const gh = (rows) => makeGitHubHost({ log: () => {}, octokitFor: () => ({ request: async () => ({ data: rows, headers: {} }) }) });
	const row = (over) => ({ user: { login: "pi", id: 41 }, created_at: at(1), updated_at: at(1), body: "b", ...over });
	assert.deepEqual(await read(gh([row(), row({ updated_at: changed }), row({ user: null, updated_at: "nope" })]), "acme/api", issue), [{ at: at(1), by: "41" }, { at: at(1), by: "41", editedAt: changed }, { at: at(1) }], "one never changed says nothing");
	assert.deepEqual(await read(makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: async () => json([row({ updated_at: changed })]) }), "acme/api", issue), [{ at: at(1), by: "41", editedAt: changed }]);
	assert.deepEqual(await read(makeGitLabHost({ apiUrl: "https://gl.test", fetchFn: async () => json([{ author: { username: "pi", id: 41 }, created_at: at(1), updated_at: changed, body: "b" }]) }), 7, issue), [{ at: at(1), by: "41", editedAt: changed }]);
	const azure = makeAzureHost({ orgUrl: "https://dev.azure.com/acme", fetchFn: async (url) => {
		if (url.includes("/workItems/")) return json({ comments: [{ text: "b", createdBy: { displayName: "pi", id: "9f-GUID" }, createdDate: at(1), modifiedDate: changed }] });
		if (url.includes("/repositories/web?")) return json({ id: "r" });
		return json({ value: [{ comments: [{ author: { displayName: "pi", id: "9f-GUID" }, content: "b", commentType: "text", publishedDate: at(1), lastContentUpdatedDate: changed, lastUpdatedDate: at(20) }, { author: { displayName: "pi" }, content: "b", commentType: "text", publishedDate: at(2), lastUpdatedDate: changed }] }] });
	} });
	const ref = { repo: "proj/web", azure: { project: "proj", repository: "web" } };
	assert.deepEqual(await read(azure, ref, issue), [{ at: at(1), by: "9f-GUID", editedAt: changed }]);
	assert.deepEqual(await read(azure, ref, { type: "pull_request", number: 8 }), [{ at: at(1), by: "9f-GUID", editedAt: changed }, { at: at(2), editedAt: changed }]);
});
