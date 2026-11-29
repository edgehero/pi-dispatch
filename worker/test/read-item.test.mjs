import assert from "node:assert/strict";
import { test } from "node:test";
import { makeAzureHost } from "../src/azure-host.mjs";
import { makeForgejoHost } from "../src/forgejo-host.mjs";
import { makeGitHubHost } from "../src/github-host.mjs";
import { makeGitLabHost } from "../src/gitlab-host.mjs";

// Issue #1126: the one fresh read a dated request makes at its date, per forge, against recorded answers. No network:
// GitHub through an injected octokit, the other three through a stub fetch that answers from a table.

/** A stub fetch answering `routes[url]` (`{ status, body }`), recording each URL it was asked. */
function stubFetch(routes) {
	const asked = [];
	const fetchFn = async (url) => {
		asked.push(url);
		const answer = routes[url];
		if (!answer) return { ok: false, status: 599, json: async () => ({}) };
		return { ok: answer.status >= 200 && answer.status < 300, status: answer.status, json: async () => answer.body };
	};
	return { fetchFn, asked };
}

test("github: labels, title and body from the issue view, which serves a pull request too; a 404 keeps its status", async () => {
	const calls = [];
	const host = makeGitHubHost({ octokitFor: () => ({ request: async (route, params) => {
		calls.push({ route, params });
		if (params.issue_number === 404) throw Object.assign(new Error("Not Found"), { status: 404 });
		return { data: { title: "Fresh", body: null, labels: [{ name: "pi-fix" }, "pi:after:2026-12-01", { color: "red" }] } };
	} }) });
	assert.deepEqual(await host.readItem({ repo: "acme/web" }, { type: "pull_request", number: 7 }, "tok"), { labels: ["pi-fix", "pi:after:2026-12-01"], title: "Fresh", body: "", state: "open" });
	assert.equal(calls[0].route, "GET /repos/{owner}/{repo}/issues/{issue_number}");
	assert.deepEqual(calls[0].params, { owner: "acme", repo: "web", issue_number: 7 });
	await assert.rejects(host.readItem({ repo: "acme/web" }, { type: "issue", number: 404 }, "tok"), (e) => e.status === 404);
});

test("gitlab: the issue or the merge request from its own collection, `labels` as names, `description` as the body", async () => {
	const { fetchFn, asked } = stubFetch({
		"https://gl.test/api/v4/projects/41/issues/5": { status: 200, body: { title: "Issue", description: "text", labels: ["pi-fix", "pi:after:2026-12-01"] } },
		"https://gl.test/api/v4/projects/41/merge_requests/5": { status: 200, body: { title: "MR", description: null, labels: [] } },
		"https://gl.test/api/v4/projects/41/issues/9": { status: 404, body: {} },
		"https://gl.test/api/v4/projects/41/issues/8": { status: 502, body: {} },
	});
	const host = makeGitLabHost({ apiUrl: "https://gl.test", fetchFn });
	assert.deepEqual(await host.readItem({ projectId: 41 }, { type: "issue", number: 5 }, "tok"), { labels: ["pi-fix", "pi:after:2026-12-01"], title: "Issue", body: "text", state: "open" });
	assert.deepEqual(await host.readItem({ projectId: 41 }, { type: "pull_request", number: 5 }, "tok"), { labels: [], title: "MR", body: "", state: "open" });
	await assert.rejects(host.readItem({ projectId: 41 }, { type: "issue", number: 9 }, "tok"), (e) => e.status === 404);
	await assert.rejects(host.readItem({ projectId: 41 }, { type: "issue", number: 8 }, "tok"), (e) => e.status === 502);
	assert.deepEqual(asked.slice(0, 2), ["https://gl.test/api/v4/projects/41/issues/5", "https://gl.test/api/v4/projects/41/merge_requests/5"]);
});

test("forgejo: the issue view for an issue and a pull request alike, labels by name", async () => {
	const { fetchFn } = stubFetch({
		"https://fj.test/api/v1/repos/acme/web/issues/3": { status: 200, body: { title: "T", body: "B", labels: [{ name: "pi:after:2026-12-01T08:00Z" }] } },
		"https://fj.test/api/v1/repos/acme/web/issues/4": { status: 404, body: {} },
	});
	const host = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn });
	assert.deepEqual(await host.readItem({ repo: "acme/web" }, { type: "pull_request", number: 3 }, "tok"), { labels: ["pi:after:2026-12-01T08:00Z"], title: "T", body: "B", state: "open" });
	await assert.rejects(host.readItem({ repo: "acme/web" }, { type: "issue", number: 4 }, "tok"), (e) => e.status === 404);
});

test("azure: a work item's System.Tags split as the receiver splits them; a pull request answers no labels", async () => {
	const { fetchFn, asked } = stubFetch({
		"https://dev.azure.test/org/proj/_apis/wit/workitems/12?fields=System.Tags,System.Title,System.Description&api-version=7.1": { status: 200, body: { fields: { "System.Tags": "pi-fix; pi:after:2026-12-01 ;", "System.Title": "WI", "System.Description": "<p>d</p>" } } },
		"https://dev.azure.test/org/proj/_apis/git/repositories/repo?api-version=7.1": { status: 200, body: { id: "rid" } },
		"https://dev.azure.test/org/proj/_apis/git/repositories/rid/pullrequests/3?api-version=7.1": { status: 200, body: { title: "PR", description: "desc" } },
		"https://dev.azure.test/org/proj/_apis/wit/workitems/13?fields=System.Tags,System.Title,System.Description&api-version=7.1": { status: 404, body: {} },
	});
	const host = makeAzureHost({ orgUrl: "https://dev.azure.test/org", fetchFn });
	const ref = { repo: "proj/repo", azure: { project: "proj", repository: "repo" } };
	assert.deepEqual(await host.readItem(ref, { type: "issue", number: 12 }, "tok"), { labels: ["pi-fix", "pi:after:2026-12-01"], title: "WI", body: "<p>d</p>", state: null });
	assert.deepEqual(await host.readItem(ref, { type: "pull_request", number: 3 }, "tok"), { labels: [], title: "PR", body: "desc", state: "open" });
	await assert.rejects(host.readItem(ref, { type: "issue", number: 13 }, "tok"), (e) => e.status === 404);
	assert.ok(asked.every((url) => url.startsWith("https://dev.azure.test/")));
});

// Issue #917: the same one read says whether the item is open, closed or merged, for the question sweep. Anything a
// forge does not say reads as open, so a question is never closed on a guess.
test("github and forgejo: closed, and merged for a pull request, from the issue view; gitlab and azure from their own words", async () => {
	const answers = { 1: { state: "closed", pull_request: { merged_at: "2026-11-28T10:00:00Z" } }, 2: { state: "closed", pull_request: { merged_at: null } }, 3: { state: "closed" }, 4: { state: "open" }, 5: {} };
	const gh = makeGitHubHost({ octokitFor: () => ({ request: async (_route, params) => ({ data: { title: "t", body: "b", labels: [], ...answers[params.issue_number] } }) }) });
	const ghState = async (number) => (await gh.readItem({ repo: "acme/web" }, { type: "pull_request", number }, "tok")).state;
	assert.deepEqual([await ghState(1), await ghState(2), await ghState(3), await ghState(4), await ghState(5)], ["merged", "closed", "closed", "open", "open"]);

	const { fetchFn: fjFetch } = stubFetch({
		"https://fj.test/api/v1/repos/acme/web/issues/1": { status: 200, body: { state: "closed", pull_request: { merged: true } } },
		"https://fj.test/api/v1/repos/acme/web/issues/2": { status: 200, body: { state: "closed", pull_request: { merged: false } } },
		"https://fj.test/api/v1/repos/acme/web/issues/3": { status: 200, body: { state: "open" } },
	});
	const fj = makeForgejoHost({ apiUrl: "https://fj.test", fetchFn: fjFetch });
	const fjState = async (number) => (await fj.readItem({ repo: "acme/web" }, { type: "pull_request", number }, "tok")).state;
	assert.deepEqual([await fjState(1), await fjState(2), await fjState(3)], ["merged", "closed", "open"]);

	const { fetchFn: glFetch } = stubFetch({
		"https://gl.test/api/v4/projects/41/merge_requests/1": { status: 200, body: { state: "merged" } },
		"https://gl.test/api/v4/projects/41/merge_requests/2": { status: 200, body: { state: "closed" } },
		"https://gl.test/api/v4/projects/41/merge_requests/3": { status: 200, body: { state: "locked" } },
		"https://gl.test/api/v4/projects/41/issues/4": { status: 200, body: { state: "opened" } },
	});
	const gl = makeGitLabHost({ apiUrl: "https://gl.test", fetchFn: glFetch });
	assert.deepEqual([(await gl.readItem({ projectId: 41 }, { type: "pull_request", number: 1 }, "tok")).state, (await gl.readItem({ projectId: 41 }, { type: "pull_request", number: 2 }, "tok")).state, (await gl.readItem({ projectId: 41 }, { type: "pull_request", number: 3 }, "tok")).state, (await gl.readItem({ projectId: 41 }, { type: "issue", number: 4 }, "tok")).state], ["merged", "closed", "open", "open"]);

	const { fetchFn: azFetch } = stubFetch({
		"https://dev.azure.test/org/proj/_apis/git/repositories/repo?api-version=7.1": { status: 200, body: { id: "rid" } },
		"https://dev.azure.test/org/proj/_apis/git/repositories/rid/pullrequests/1?api-version=7.1": { status: 200, body: { status: "completed" } },
		"https://dev.azure.test/org/proj/_apis/git/repositories/rid/pullrequests/2?api-version=7.1": { status: 200, body: { status: "abandoned" } },
		"https://dev.azure.test/org/proj/_apis/git/repositories/rid/pullrequests/3?api-version=7.1": { status: 200, body: { status: "active" } },
	});
	const az = makeAzureHost({ orgUrl: "https://dev.azure.test/org", fetchFn: azFetch });
	const ref = { repo: "proj/repo", azure: { project: "proj", repository: "repo" } };
	assert.deepEqual([(await az.readItem(ref, { type: "pull_request", number: 1 }, "tok")).state, (await az.readItem(ref, { type: "pull_request", number: 2 }, "tok")).state, (await az.readItem(ref, { type: "pull_request", number: 3 }, "tok")).state], ["merged", "closed", "open"]);
});
