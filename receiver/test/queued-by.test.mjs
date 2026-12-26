import assert from "node:assert/strict";
import { test } from "node:test";
import { queuedByOf } from "@edgehero/pi-dispatch/trigger-identity";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { filter } from "../src/filter.mjs";
import { parseAzureSubset } from "../src/azure-subset.mjs";
import { filterAzure } from "../src/filter-azure.mjs";
import { filterForgejo } from "../src/filter-forgejo.mjs";
import { parseForgejoSubset } from "../src/forgejo-subset.mjs";
import { filterGitLab } from "../src/filter-gitlab.mjs";
import { parseGitLabSubset } from "../src/gitlab-subset.mjs";
import { fallbackJobOf } from "../src/steer.mjs";
import { groupTriggers } from "../src/trigger-groups.mjs";

// Issue #1542: every job a filter makes says which entry of triggers.json queued it, through the filters' one builder.

const KINDS = ["github", "gitlab", "forgejo", "azure"];
const run = (kind, flow) => ({ kind, flow, ...(kind === "azure" && { repository: "web" }) });
const entries = parseTriggers(JSON.stringify({ triggers: KINDS.flatMap((kind) => [
	{ on: { type: "label", any: ["go"] }, run: run(kind, "fix") }, { on: { type: "comment", phrase: "@pi" }, run: run(kind, "plan") },
]) }), "/t.json");
const cfg = groupTriggers(entries);
const REPO = { full_name: "acme/web" };

test("each forge's rules hold what their jobs say, by the row of the file, off or on, and no other kind's", () => {
	const rows = (group) => Object.keys(group.queuedBy).map(Number);
	assert.deepEqual(KINDS.map((kind) => rows(cfg[kind])), [[0, 1], [2, 3], [4, 5], [6, 7]]);
	const mixed = parseTriggers(JSON.stringify({ version: 21, triggers: [
		{ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "f", task: "t" } },
		{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "plan" }, off: true },
		{ on: { type: "issue", action: ["closed"], number: 4, once: true, disarmed: { at: "t" } }, run: { kind: "github", flow: "deploy" } },
	] }), "/t.json");
	assert.deepEqual(groupTriggers(mixed).github.queuedBy, { 1: queuedByOf(mixed[1]) }, "a comment on what an automation that is off began still says its rule");
});

test("a label's and a comment's job of every forge carry it at job level, and so does one kept for later", () => {
	const github = [
		filter("issues", { action: "labeled", sender: { id: 5 }, label: { name: "go" }, issue: { number: 2, title: "T", body: "B", labels: [{ name: "go" }] }, repository: REPO }, { triggers: cfg }, 999, "d-1", false),
		filter("issue_comment", { action: "created", sender: { id: 5 }, comment: { body: "@pi go", author_association: "OWNER" }, issue: { number: 2, title: "T", body: "B" }, repository: REPO }, { triggers: cfg }, 999, "d-2", false),
	];
	assert.deepEqual(github.map((g) => [g.job?.queuedBy, g.job?.trigger.queuedBy]), [[queuedByOf(entries[0]), undefined], [queuedByOf(entries[1]), undefined]]);
	assert.deepEqual(fallbackJobOf(github[1].job, "github").queuedBy, queuedByOf(entries[1]));
	const said = (r) => [r.job?.queuedBy, r.job?.trigger.queuedBy];
	const GL = { user: { id: 5, username: "dev" }, project: { id: 42, path_with_namespace: "acme/web", default_branch: "main" } };
	const gitlab = (payload) => filterGitLab(parseGitLabSubset({ ...GL, ...payload }), cfg.gitlab, cfg.knownFlows, 999, true, "d-3");
	assert.deepEqual([
		gitlab({ object_kind: "issue", object_attributes: { iid: 5, title: "T", description: "B", action: "update", labels: [{ title: "go" }] }, changes: { labels: { previous: [], current: [{ title: "go" }] } } }),
		gitlab({ object_kind: "note", object_attributes: { action: "create", note: "@pi go", noteable_type: "Issue" }, issue: { iid: 5, title: "T", description: "B", labels: [] } }),
	].map(said), [[queuedByOf(entries[2]), undefined], [queuedByOf(entries[3]), undefined]]);
	const forgejo = (event, payload) => filterForgejo(event, parseForgejoSubset({ sender: { id: 5, login: "a" }, repository: REPO, ...payload }), cfg.forgejo, cfg.knownFlows, 999, true, "d-4");
	assert.deepEqual([
		forgejo("issues", { action: "label_updated", issue: { number: 7, title: "T", body: "B", labels: [{ name: "go" }] } }),
		forgejo("issue_comment", { action: "created", issue: { number: 7, title: "T", body: "B", labels: [] }, comment: { body: "@pi go" } }),
	].map(said), [[queuedByOf(entries[4]), undefined], [queuedByOf(entries[5]), undefined]]);
	const fields = { "System.Title": "T", "System.Description": "B", "System.TeamProject": "Fabrikam" };
	const azure = (eventType, changed, now = fields) => filterAzure(parseAzureSubset({ id: "d", eventType, resourceContainers: { project: { id: "p", baseUrl: "https://dev.azure.com/contoso/" } }, resource: { id: 7, fields: changed, revision: { fields: now } } }), cfg.azure, cfg.knownFlows, { id: "self", email: "pi@example.com" }, true, "d-5");
	const DEV = "Dev Person <dev@example.com>";
	assert.deepEqual([
		azure("workitem.updated", { "System.ChangedBy": { oldValue: "A <a@example.com>", newValue: DEV }, "System.Tags": { oldValue: "", newValue: "go" } }, { ...fields, "System.Tags": "go" }),
		azure("workitem.commented", { "System.ChangedBy": DEV, "System.History": "@pi go" }),
	].map(said), [[queuedByOf(entries[6]), undefined], [queuedByOf(entries[7]), undefined]]);
});
