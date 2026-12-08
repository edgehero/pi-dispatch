import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { readRoadmapItem, refParts } from "../src/roadmap-items.mjs";
import { ITEM_QUERY, githubRoadmapItemReader, githubRoadmapMaker } from "../src/roadmap-items-github.mjs";
import { gitlabRoadmapItemReader, gitlabRoadmapMaker } from "../src/roadmap-items-gitlab.mjs";
import { forgejoRoadmapItemReader, forgejoRoadmapMaker } from "../src/roadmap-items-forgejo.mjs";
import { azureRoadmapItemReader } from "../src/roadmap-items-azure.mjs";

// Issue #1294: one item read alone, and one issue made, on each forge. The GitHub, GitLab and Forgejo answers are the
// labs' own, recorded on 2026-12-08 by the real request factories (fixtures/roadmap-lab/, each answer trimmed to the
// fields the readers read); Azure DevOps' are as its API documents them, until its lab runs.

const lab = (name) => JSON.parse(readFileSync(new URL(`./fixtures/roadmap-lab/${name}.json`, import.meta.url), "utf8"));

/** A `makeForgejoRequest` or `makeGitLabRequest` that answers each recorded call: its body, or its status thrown. */
function replay(calls) {
	const sent = [];
	const request = async (method, path, body = undefined) => {
		const call = calls.find((c) => c.method === method && c.path === path);
		if (!call) throw Object.assign(new Error(`no recorded answer for ${method} ${path}`), { status: 599 });
		sent.push({ method, path, ...(body !== undefined && { body }) });
		if (call.status >= 400) throw Object.assign(new Error(`${method} returned ${call.status}`), { status: call.status });
		return call.body;
	};
	return { request, sent };
}

const item = (ref, member, kind, number, extra = {}) => ({ ref, member, kind, number, title: null, draft: false, author: null, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });

test("a reference's parts, and an item read alone that is not the member's", async () => {
	assert.deepEqual(refParts("gitlab:grp/sub/ui!3"), { kind: "gitlab", path: "grp/sub/ui", pull: true, number: 3 });
	assert.deepEqual(refParts("azure:Proj#77"), { kind: "azure", path: "Proj", pull: false, number: 77 });
	assert.equal(refParts("nope:acme/web#1"), null);
	assert.deepEqual(await readRoadmapItem({ member: "github:acme/web", ref: "gitlab:acme/web#1", readerFor: () => async () => ({}) }), { missing: true });
	assert.deepEqual(await readRoadmapItem({ member: "github:acme/web", ref: "github:acme/web#1", readerFor: () => null }), { noReader: true });
	// A reader's item whose reference is another's is no answer for this one.
	assert.deepEqual(await readRoadmapItem({ member: "github:acme/web", ref: "github:acme/web#1", readerFor: () => async () => ({ item: { kind: "issue", number: 2 } }) }), { missing: true });
});

test("Forgejo 14.0.5 as measured: an issue made with the jobs' token, then read alone open, closed, a draft pull request, and one that is not there", async () => {
	const { calls } = lab("forgejo");
	const { request, sent } = replay(calls);
	assert.deepEqual(await forgejoRoadmapMaker({ request })("human/web", { title: "Scratch item", body: "Made by the roadmap's add lab (#1294)." }), { number: 9 });
	assert.deepEqual(sent[0], { method: "POST", path: "/repos/human/web/issues", body: calls[0].sent }, "the body the lab was sent");
	const read = (n) => readRoadmapItem({ member: "forgejo:human/web", ref: `forgejo:human/web#${n}`, readerFor: () => forgejoRoadmapItemReader({ request }) });
	assert.deepEqual(await read(9), { item: item("forgejo:human/web#9", "forgejo:human/web", "issue", 9, { updatedAt: Date.parse("2026-12-08T11:20:59Z") }) });
	assert.deepEqual((await read(1)).item.blockedBy, ["forgejo:human/web#2", "forgejo:human/api#1"], "its dependencies both ways, across repositories");
	assert.deepEqual(await read(3), { closed: true });
	const draft = (await read(6)).item;
	assert.deepEqual([draft.kind, draft.draft, draft.closes], ["pr", true, ["forgejo:human/web#5"]], "a pull request in the issues' sequence, its draft and its pi/issue-5 branch");
	assert.deepEqual(await read(999), { missing: true });
	assert.ok(!sent.some((c) => c.method !== "GET" && c !== sent[0]), "a read writes nothing");
	// A body left out is not sent at all.
	const bare = replay(calls);
	await forgejoRoadmapMaker({ request: bare.request })("human/web", { title: "Scratch item", body: null });
	assert.deepEqual(bare.sent[0].body, { title: "Scratch item" });
	await assert.rejects(forgejoRoadmapMaker({ request })("not-a-repo", { title: "T" }), (e) => e.notSent === true);
});

test("GitLab CE 19.6.2 as measured: an issue made (its iid the number), read alone, a draft merge request, a merged one closed, a 404 missing", async () => {
	const { calls } = lab("gitlab");
	const { request, sent } = replay(calls);
	assert.deepEqual(await gitlabRoadmapMaker({ request })("root/web", { title: "Scratch item", body: "Made by the roadmap's add lab (#1294)." }), { number: 7 });
	assert.deepEqual(sent[0], { method: "POST", path: "/projects/root%2Fweb/issues", body: { title: "Scratch item", description: "Made by the roadmap's add lab (#1294)." } });
	const read = (ref) => readRoadmapItem({ member: "gitlab:root/web", ref, readerFor: () => gitlabRoadmapItemReader({ request }) });
	assert.deepEqual(await read("gitlab:root/web#7"), { item: item("gitlab:root/web#7", "gitlab:root/web", "issue", 7, { updatedAt: Date.parse("2026-12-08T11:21:09.144Z") }) });
	assert.deepEqual(await read("gitlab:root/web#3"), { closed: true });
	assert.deepEqual(await read("gitlab:root/web!1"), { item: item("gitlab:root/web!1", "gitlab:root/web", "pr", 1, { updatedAt: Date.parse("2026-12-08T08:02:33.892Z"), draft: true, closes: ["gitlab:root/web#5"] }) });
	assert.deepEqual(await read("gitlab:root/web!2"), { closed: true }, "merged is not open");
	assert.deepEqual(await read("gitlab:root/web#999"), { missing: true });
});

test("GitHub as measured: an issue made (a 201 with its number), read alone through issueOrPullRequest, closed, a draft pull request, a number that names nothing", async () => {
	const { calls } = lab("github");
	const asked = [];
	const request = async (route, params) => {
		asked.push(route);
		// Matched on the repository as well as the number, so a call for another repository finds no answer.
		const call = route === "POST /graphql" ? calls.find((c) => c.route === route && c.variables.number === params.variables.number && c.variables.owner === params.variables.owner && c.variables.name === params.variables.name) : calls.find((c) => c.route === route);
		assert.ok(call, `${route} was recorded`);
		if (route === "POST /graphql") assert.equal(params.query, ITEM_QUERY);
		else assert.deepEqual({ title: params.title, body: params.body }, call.sent);
		return { status: call.status, data: call.data };
	};
	assert.deepEqual(await githubRoadmapMaker({ request })("acme/lab-web", { title: "Scratch item", body: "Made by the roadmap's add lab (#1294)." }), { number: 12 });
	const member = "github:acme/lab-web";
	const read = (n) => readRoadmapItem({ member, ref: `${member}#${n}`, readerFor: () => githubRoadmapItemReader({ request }) });
	assert.deepEqual(await read(12), { item: item(`${member}#12`, member, "issue", 12, { updatedAt: Date.parse("2026-12-08T11:21:17Z") }) });
	assert.deepEqual((await read(1)).item.blockedBy, ["github:acme/lab-api#1", `${member}#2`]);
	assert.deepEqual(await read(6), { closed: true });
	const pr = (await read(9)).item;
	assert.deepEqual([pr.kind, pr.draft, pr.closes], ["pr", true, [`${member}#4`]]);
	assert.deepEqual(await read(9999), { missing: true }, "a NOT_FOUND error beside the data is no item, not an unread repository");
	// A repository GitHub answers nothing for is unread, never an item that is not there.
	await assert.rejects(githubRoadmapItemReader({ request: async () => ({ status: 200, data: { data: { repository: null }, errors: [{ type: "NOT_FOUND" }] } }) })("acme/web", { number: 1 }));
});

test("Azure DevOps, as documented (no lab yet): a work item read alone with its relations, open or closed, a pull request active or not, a 404", async () => {
	const request = async (method, path) => {
		if (path.includes("/wit/workitems/77")) return { id: 77, fields: { "System.State": "Active", "System.ChangedDate": "2026-12-08T09:00:00Z" }, relations: [{ rel: "System.LinkTypes.Dependency-Reverse", url: "https://dev.azure.com/org/_apis/wit/workItems/70" }, { rel: "System.LinkTypes.Hierarchy-Reverse", url: "https://dev.azure.com/org/_apis/wit/workItems/60" }] };
		if (path.includes("/wit/workitems/78")) return { id: 78, fields: { "System.State": "Done" } };
		if (path.includes("/pullrequests/5")) return { pullRequestId: 5, status: "active", isDraft: false, creationDate: "2026-12-08T09:00:00Z", sourceRefName: "refs/heads/pi/issue-77" };
		if (path.includes("/pullrequests/6")) return { pullRequestId: 6, status: "completed" };
		throw Object.assign(new Error("404"), { status: 404 });
	};
	const read = (ref) => readRoadmapItem({ member: "azure:Proj/repo", ref, readerFor: () => azureRoadmapItemReader({ request }) });
	const w = (await read("azure:Proj#77")).item;
	assert.deepEqual([w.ref, w.blockedBy, w.parent], ["azure:Proj#77", ["azure:Proj#70"], "azure:Proj#60"]);
	assert.deepEqual(await read("azure:Proj#78"), { closed: true });
	assert.deepEqual((await read("azure:Proj/repo!5")).item.closes, ["azure:Proj#77"]);
	assert.deepEqual(await read("azure:Proj/repo!6"), { closed: true });
	assert.deepEqual(await read("azure:Proj#1"), { missing: true });
});
