import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { FORGE_KINDS } from "../src/forges.mjs";
import { filterAzure } from "../../receiver/src/filter-azure.mjs";
import { parseAzureSubset } from "../../receiver/src/azure-subset.mjs";
import { filter } from "../../receiver/src/filter.mjs";
import { filterForgejo } from "../../receiver/src/filter-forgejo.mjs";
import { parseForgejoSubset } from "../../receiver/src/forgejo-subset.mjs";
import { filterGitLab } from "../../receiver/src/filter-gitlab.mjs";
import { parseGitLabSubset } from "../../receiver/src/gitlab-subset.mjs";
import { groupTriggers, withAskedLogins } from "../../receiver/src/trigger-groups.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { itemAddJobFields } from "../src/new-task-taker.mjs";
import { ownLabelStart } from "../src/new-task-job.mjs";
import { azureActorId } from "../src/roadmap-items-azure.mjs";
import { makeAzureRequest } from "../src/merge-gate-azure-reads.mjs";
import { ITEM_CLOSERS, ITEM_LABELERS, ITEM_MAKERS } from "../src/new-task-forges.mjs";
import { FOLLOW_UP_ACTS } from "../src/follow-up.mjs";
import { makeRefused, newItemRef } from "../src/roadmap-asks.mjs";

// Issue #1358 (REQ-NEW-TASK): what a new task writes on each forge, call by call. Forgejo's answers are its own, recorded on
// 2026-12-13 (fixtures/new-task-lab/). Azure DevOps' are as its documented REST API (7.1) says, which no lab has met (#1253).

const lab = JSON.parse(readFileSync(new URL("./fixtures/new-task-lab/forgejo.json", import.meta.url), "utf8"));

/** A request that answers from `answers` in order, each `[method, path, answer | status]`, and refuses any other call. */
function script(answers) {
	const sent = [];
	const left = [...answers];
	const request = async (method, path, body, options) => {
		const [m, p, answer] = left.shift() ?? [];
		assert.deepEqual([method, path], [m, p]);
		sent.push({ body, ...(options && { options }) });
		if (Number.isSafeInteger(answer)) throw Object.assign(new Error("x"), { status: answer });
		return answer;
	};
	return { request, sent, left };
}

test("every forge has a maker and a labeler, and an issue it opened has the reference the board and the roadmap spell", () => {
	assert.deepEqual([Object.keys(ITEM_MAKERS).sort(), Object.keys(ITEM_LABELERS).sort()], [[...FORGE_KINDS].sort(), [...FORGE_KINDS].sort()]);
	assert.deepEqual(["github:acme/web", "gitlab:grp/sub/ui", "forgejo:acme/web", "azure:Proj/repo"].map((m) => newItemRef(m, 5)), ["github:acme/web#5", "gitlab:grp/sub/ui#5", "forgejo:acme/web#5", "azure:Proj#5"]);
	for (const n of [0, -1, 1.5, NaN, undefined]) assert.equal(newItemRef("github:acme/web", n), null);
	assert.equal(newItemRef("/srv/folder", 5), null);
});

test("Forgejo, as it answered: the issue and who opened it, then each label by its id: the repository's, its organisation's, and one made for it", async () => {
	const replay = lab.calls.map((c) => [c.method, c.path, c.status >= 400 ? c.status : c.answer, c.body]);
	const s = script(replay);
	const [words, , , , , created, labels] = replay.map((c) => c[3]);
	const made = await ITEM_MAKERS.forgejo({ request: s.request })("acme/web", words);
	assert.deepEqual(made, { number: 1, actor: "2" });
	assert.deepEqual(s.sent[0].body, words, "the person's words, a mention and a closing word among them, as they typed them");
	const label = ITEM_LABELERS.forgejo({ request: s.request });
	await label("acme/web", 1, ["pi:frontend", "pi:shared", "pi:new"]);
	assert.deepEqual([s.sent[5].body, s.sent[6].body], [created, labels]);
	await label("acme/web", 1, ["pi:frontend"]);
	assert.deepEqual(s.sent.at(-1).body, { labels: [1] }, "a label the repository has asks the organisation nothing");
	s.left.shift();
	for (const [repo, title] of [["acme/none", "x"], ["acme/web", ""]]) await assert.rejects(ITEM_MAKERS.forgejo({ request: s.request })(repo, { title }), (e) => makeRefused(e));
	// The label's event names the account that opened the issue, which is what tells pi-dispatch's own label from a person's.
	const event = lab.events.find((e) => e.action === "label_updated");
	assert.deepEqual([String(event.sender.id), event.number], [made.actor, made.number]);
});

test("Forgejo: a person's own repository has no organisation to ask, and an answer that is no label puts nothing on", async () => {
	const s = script([["GET", "/repos/sam/web/labels?limit=50&page=1", [{ id: 9, name: "x" }, { id: 4, name: "x" }]], ["GET", "/repos/sam/web/labels?limit=50&page=2", []], ["GET", "/orgs/sam/labels?limit=50&page=1", 404], ["POST", "/repos/sam/web/labels", { id: 10 }], ["POST", "/repos/sam/web/issues/3/labels", []]]);
	await ITEM_LABELERS.forgejo({ request: s.request })("sam/web", 3, ["x", "y"]);
	assert.deepEqual(s.sent.at(-1).body, { labels: [4, 10] }, "of two labels of one name the older, which the page shows");
	const none = script([["GET", "/repos/sam/web/labels?limit=50&page=1", []], ["GET", "/orgs/sam/labels?limit=50&page=1", []], ["POST", "/repos/sam/web/labels", {}]]);
	await assert.rejects(ITEM_LABELERS.forgejo({ request: none.request })("sam/web", 3, ["y"]));
	const down = script([["GET", "/repos/sam/web/labels?limit=50&page=1", []], ["GET", "/orgs/sam/labels?limit=50&page=1", 500]]);
	await assert.rejects(ITEM_LABELERS.forgejo({ request: down.request })("sam/web", 3, ["y"]), (e) => e.status === 500, "an organisation that did not answer is not one with no labels");
});

test("GitHub and GitLab: labels by name, and who opened the issue from the forge's answer", async () => {
	const calls = [];
	const github = async (route, params) => (calls.push([route, params]), { data: { number: 530, user: { id: 41 } } });
	assert.deepEqual(await ITEM_MAKERS.github({ request: github })("acme/web", { title: "T", body: "B" }), { number: 530, actor: "41" });
	await ITEM_LABELERS.github({ request: github })("acme/web", 530, ["pi:frontend", "big"]);
	assert.deepEqual(calls, [["POST /repos/{owner}/{repo}/issues", { owner: "acme", repo: "web", title: "T", body: "B" }], ["POST /repos/{owner}/{repo}/issues/{issue_number}/labels", { owner: "acme", repo: "web", issue_number: 530, labels: ["pi:frontend", "big"] }]]);
	const s = script([["POST", "/projects/grp%2Fsub%2Fui/issues", { iid: 7, author: { id: 12 } }], ["PUT", "/projects/grp%2Fsub%2Fui/issues/7", {}]]);
	assert.deepEqual(await ITEM_MAKERS.gitlab({ request: s.request })("grp/sub/ui", { title: "T" }), { number: 7, actor: "12" });
	await ITEM_LABELERS.gitlab({ request: s.request })("grp/sub/ui", 7, ["pi:frontend", "big"]);
	assert.deepEqual(s.sent, [{ body: { title: "T" } }, { body: { add_labels: "pi:frontend,big" } }]);
	// An answer with a number and no author: who opened it is not known, and nothing later rests on a guess.
	assert.deepEqual(await ITEM_MAKERS.github({ request: async () => ({ data: { number: 5 } }) })("acme/web", { title: "T" }), { number: 5 });
	for (const kind of ["github", "forgejo", "azure"]) await assert.rejects(ITEM_MAKERS[kind]({ request: async () => assert.fail("sent") })("not-a-repo", { title: "T" }), (e) => e.notSent === true, kind);
});

test("Azure DevOps, as documented (no lab yet): a Task work item by JSON Patch, the words shown as typed, and its tags kept beside the new one", async () => {
	const s = script([["POST", "/My%20Proj/_apis/wit/workitems/$Task?api-version=7.1", { id: 77, fields: { "System.CreatedBy": { id: "AB-12", uniqueName: "Pi.Bot@example.invalid" } } }], ["GET", "/My%20Proj/_apis/wit/workitems/77?fields=System.Tags&api-version=7.1", { fields: { "System.Tags": "triage; pi:frontend" } }], ["PATCH", "/My%20Proj/_apis/wit/workitems/77?api-version=7.1", {}]]);
	assert.deepEqual(await ITEM_MAKERS.azure({ request: s.request })("My Proj/web", { title: "T <b>", body: "a <script>\"x\" & b\nsecond" }), { number: 77, actor: azureActorId("pi.bot@example.invalid") });
	assert.deepEqual(s.sent[0], { body: [{ op: "add", path: "/fields/System.Title", value: "T <b>" }, { op: "add", path: "/fields/System.Description", value: "a &lt;script&gt;&quot;x&quot; &amp; b<br>second" }], options: { contentType: "application/json-patch+json" } });
	await ITEM_LABELERS.azure({ request: s.request })("My Proj/web", 77, ["pi:frontend", "big"]);
	assert.deepEqual(s.sent[2], { body: [{ op: "add", path: "/fields/System.Tags", value: "triage; pi:frontend; big" }], options: { contentType: "application/json-patch+json" } });
	// The request factory sends that content type, and JSON for everything else.
	const types = [];
	const request = makeAzureRequest({ orgUrl: "https://dev.azure.com/org", token: "t", fetchFn: async (_url, init) => { types.push(init.headers["Content-Type"]); return { ok: true, text: async () => "{}", headers: new Map() }; } });
	await request("POST", "/x", [], { contentType: "application/json-patch+json" });
	await request("POST", "/x", {});
	await request("GET", "/x");
	assert.deepEqual(types, ["application/json-patch+json", "application/json", undefined]);
});

test("Azure DevOps: our own label is told by the account's address, as the event names it, and the address itself is kept nowhere", async () => {
	const make = async (uniqueName) => ITEM_MAKERS.azure({ request: async () => ({ id: 77, fields: { "System.CreatedBy": { displayName: "pi", id: "AB-12", ...(uniqueName !== undefined && { uniqueName }) } } }) })("proj/web", { title: "T" });
	const { actor } = await make("Pi.Bot@example.invalid");
	assert.match(actor, /^azid-[0-9a-f]{16}$/);
	// The receiver's own answer to the label's event, on a deployment whose receiver signs in as another account than the worker.
	const event = (who) => filterAzure(parseAzureSubset({ id: "az-1", eventType: "workitem.updated", resourceContainers: { project: { id: "p" } }, resource: { workItemId: 77, revision: { fields: { "System.TeamProject": "proj", "System.Title": "T", "System.Tags": "pi:frontend" } }, fields: { "System.ChangedBy": { oldValue: "x", newValue: who }, "System.Tags": { oldValue: "", newValue: "pi:frontend" } } } }), { label: [{ index: 0, flow: "fix", repository: "web", predicate: { any: ["pi:frontend"], all: [], none: [] } }] }, new Set(["fix"]), { id: "other", email: "receiver@example.invalid" }, true, "az-1");
	const record = { openedFor: { by: "ops", at: 1, actor, labels: ["pi:frontend"], jobId: "az-console-task-0123456789abcdef" } };
	const ours = event("pi bot <pi.bot@example.invalid>");
	assert.equal(ours.enqueue, true, JSON.stringify(ours));
	assert.equal(ownLabelStart(ours.job, record), true);
	assert.equal(ownLabelStart(event("Ann <ann@example.invalid>").job, record), false, "a person's label starts a run as ever");
	assert.ok(!JSON.stringify(record).includes("example.invalid"));
	for (const none of [undefined, "", "pi bot", "vstfs:///Framework/IdentityDomain/1"]) assert.equal((await make(none)).actor, undefined, String(none));
});

// Issue #1568 (REQ-TASK-ROUNDS): a task a person closed. Its documented calls, which no lab has made.
test("a task is closed on the forges whose follow-ups are sent: its pull request first, unmerged, then its issue as not planned", async () => {
	assert.deepEqual(Object.keys(ITEM_CLOSERS).sort(), Object.keys(FOLLOW_UP_ACTS).filter((kind) => FOLLOW_UP_ACTS[kind]).sort());
	const calls = [];
	await ITEM_CLOSERS.github({ request: async (route, params) => void calls.push([route, params]) })("acme/web", { number: 12, pullRequest: 40 });
	assert.deepEqual(calls, [
		["PATCH /repos/{owner}/{repo}/pulls/{pull_number}", { owner: "acme", repo: "web", pull_number: 40, state: "closed" }],
		["PATCH /repos/{owner}/{repo}/issues/{issue_number}", { owner: "acme", repo: "web", issue_number: 12, state: "closed", state_reason: "not_planned" }],
	]);
	const s = script([["PATCH", "/repos/acme/web/pulls/40", {}], ["PATCH", "/repos/acme/web/issues/12", {}]]);
	await ITEM_CLOSERS.forgejo({ request: s.request })("acme/web", { number: 12, pullRequest: 40 });
	assert.deepEqual([s.sent.map((c) => c.body), s.left.length], [[{ state: "closed" }, { state: "closed" }], 0]);
	const g = script([["PUT", "/projects/acme%2Fsub%2Fweb/merge_requests/40", {}], ["PUT", "/projects/acme%2Fsub%2Fweb/issues/12", {}]]);
	await ITEM_CLOSERS.gitlab({ request: g.request })("acme/sub/web", { number: 12, pullRequest: 40 });
	assert.deepEqual([g.sent.map((c) => c.body), g.left.length], [[{ state_event: "close" }, { state_event: "close" }], 0]);
	const no = script([["PATCH", "/repos/acme/web/pulls/40", 403]]);
	await assert.rejects(ITEM_CLOSERS.forgejo({ request: no.request })("acme/web", { number: 12, pullRequest: 40 }), (error) => error.status === 403, "a refusal of the first asks nothing more");
});

// Issue #1698 (REQ-SAME-TASK): words added to an issue start the run a comment with the automation's phrase would start there, or none. The receiver's own
// answer to such a comment is the measure, on every forge: whatever a comment automation may set has to be on both, or the console's run is another one.
test("Add this to it queues the job the receiver makes for a comment, but for the comment itself", () => {
	const basis = { flow: "fix", maxTurns: 40, maxCostUsd: "2.00", provider: "anthropic", model: "claude-sonnet-5-5", thinkingLevel: "high", image: "pi-job:5.6.1", progress: true, statusComment: true, excludeTools: ["bash"], instructions: "Keep it small." };
	// A run that goes on where it was takes no secret, so each half is asked by itself.
	const halves = [{ ...basis, packages: true, resume: true, awaitInput: true, recover: true, steer: true }, { ...basis, secrets: { NPM_TOKEN: "op://web/npm/token" }, secretsProfile: "web" }];
	const heard = {
		github: (t) => filter("issue_comment", { action: "created", sender: { id: 7 }, repository: { full_name: "acme/web" }, issue: { number: 42, title: "T", body: "B", pull_request: false }, comment: { author_association: "OWNER", body: "@pi go" } }, { triggers: t, associations: ["OWNER"] }, 1, "d-1"),
		forgejo: (t) => filterForgejo("issue_comment", parseForgejoSubset({ action: "created", sender: { id: 7, login: "dev" }, repository: { full_name: "acme/web", owner: { login: "acme" } }, issue: { number: 42, title: "T", body: "B", labels: [] }, comment: { body: "@pi go", user: { id: 7 } }, is_pull: false }), t.forgejo, t.knownFlows, 1, true, "d-1"),
		gitlab: (t) => filterGitLab(parseGitLabSubset({ object_kind: "note", user: { id: 7, username: "dev" }, project: { id: 9, path_with_namespace: "acme/web" }, object_attributes: { action: "create", note: "@pi go", noteable_type: "Issue" }, issue: { iid: 42, title: "T", description: "B", labels: [] } }), t.gitlab, t.knownFlows, 1, true, "d-1"),
		azure: (t) => filterAzure(parseAzureSubset({ id: "d-1", eventType: "workitem.commented", resourceContainers: { project: { id: "p" } }, resource: { id: 42, fields: { "System.TeamProject": "acme", "System.Title": "T", "System.Description": "B", "System.History": "@pi go", "System.ChangedBy": "Dev <dev@example.invalid>" } } }), t.azure, t.knownFlows, { id: "1", email: "pi@example.invalid" }, true, "d-1"),
	};
	assert.deepEqual(Object.keys(heard).sort(), [...FORGE_KINDS].sort(), "every forge");
	for (const [kind, hear] of Object.entries(heard)) for (const settings of halves) {
		const entry = { name: "On a comment", on: { type: "comment", phrase: "@pi" }, run: { kind, ...settings, ...(kind === "azure" && { repository: "web" }) } };
		const parsed = parseTriggersDocument(JSON.stringify({ version: triggersFileVersionFor({ triggers: [entry] }), triggers: [entry] }), "/etc/pi/triggers.json");
		const groups = groupTriggers(parsed.triggers);
		const verdict = hear(groups);
		assert.equal(verdict.enqueue, true, `${kind}: ${JSON.stringify(verdict)}`);
		const theirs = withAskedLogins(groups, verdict.job);
		const scope = { kind, repo: theirs.repo, ...(theirs.projectId !== undefined && { projectId: theirs.projectId }), ...(theirs.azure !== undefined && { azure: theirs.azure }) };
		const ours = itemAddJobFields({ ask: { id: "0123456789abcdef", body: "It also does this on a phone.", automation: { index: 0 } }, base: entry, scope, number: 42, item: { title: "T", body: "B" } });
		assert.equal(ours.target.body, "B\n\n## Added to it later\n\nIt also does this on a phone.", kind);
		// What it may lack: the comment, who wrote it and how it steers a run at work. Its own delivery is another one.
		const { steerMode, trigger: { comment, sender, deliveryId, ...trigger }, target, ...rest } = theirs;
		assert.ok(comment !== undefined && sender !== undefined && deliveryId === "d-1", kind);
		const { trigger: { sender: none, deliveryId: own, ...oursTrigger }, target: oursTarget, ...oursRest } = ours;
		assert.deepEqual({ ...oursRest, trigger: oursTrigger, target: { ...oursTarget, body: target.body } }, { ...rest, trigger, target }, kind);
		assert.deepEqual([none, own.startsWith("console-")], [{}, true], kind);
	}
});
