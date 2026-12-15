import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTriggersDocument, triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { watchRuleDigest } from "@edgehero/pi-dispatch/watch-contract";
import { parseAzureSubset } from "../src/azure-subset.mjs";
import { loadReceiverConfig, reloadTriggers } from "../src/config.mjs";
import { filter } from "../src/filter.mjs";
import { filterAzure } from "../src/filter-azure.mjs";
import { filterForgejo } from "../src/filter-forgejo.mjs";
import { filterGitLab } from "../src/filter-gitlab.mjs";
import { parseForgejoSubset } from "../src/forgejo-subset.mjs";
import { parseGitLabSubset } from "../src/gitlab-subset.mjs";
import { matchingLocalEvents } from "../src/local-event-listeners.mjs";
import { parseSubset } from "../src/receiver.mjs";
import { fallbackJobOf } from "../src/steer.mjs";
import { groupTriggers } from "../src/trigger-groups.mjs";
import { ingestWatchFinding } from "../src/watch.mjs";

// Issue #1359: an automation that is switched off starts nothing on any forge. What still comes in is a reply to a run that
// already waits on the issue, which only the forge's comment rule carries, and the wake of a dated job whose label came off.

const PARKED = "pi-awaiting-input";
const BLOCKS = { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } };
const textOf = (triggers) => { const doc = { ...BLOCKS, triggers }; const version = triggersFileVersionFor(doc); return JSON.stringify({ ...(version > 1 && { version }), ...doc }); };
const groups = (triggers) => { const doc = parseTriggersDocument(textOf(triggers), "/t.json"); return groupTriggers(doc.triggers, { watchSources: doc.watchSources }); };
const off = (entry) => ({ ...entry, off: true });
const comment = (kind, run = {}) => ({ on: { type: "comment", phrase: "@pi" }, run: { kind, flow: "planner", resume: true, ...(kind === "azure" && { repository: "web" }), ...run } });
const label = (kind, run = {}) => ({ on: { type: "label", any: ["pi:triage"] }, run: { kind, flow: "triage", ...(kind === "azure" && { repository: "web" }), ...run } });

/** Each forge's comment on issue 7 and its label put on, through its own projection and filter. */
const FORGES = {
	github: {
		comment: (g, body, labels = [], pull = false) => filter("issue_comment", parseSubset({ action: "created", sender: { id: 5 }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", body: "B", labels: labels.map((name) => ({ name })), ...(pull && { pull_request: { url: "u" } }) }, comment: { body, author_association: "OWNER" } }), { triggers: g }, 999, "d-1"),
		label: (g) => filter("issues", parseSubset({ action: "labeled", sender: { id: 5 }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", body: "B", labels: [{ name: "pi:triage" }] }, label: { name: "pi:triage" } }), { triggers: g }, 999, "d-1"),
	},
	gitlab: {
		comment: (g, body, labels = [], pull = false) => filterGitLab(parseGitLabSubset({ object_kind: "note", user: { id: 5, username: "dev" }, project: { id: 42, path_with_namespace: "acme/web", default_branch: "main" }, object_attributes: { note: body, noteable_type: pull ? "MergeRequest" : "Issue", action: "create" }, [pull ? "merge_request" : "issue"]: { iid: 7, title: "T", description: "B", labels: labels.map((title) => ({ title })) } }), g.gitlab, g.knownFlows, 999, true, "d-1"),
		label: (g) => filterGitLab(parseGitLabSubset({ object_kind: "issue", user: { id: 5 }, project: { id: 42, path_with_namespace: "acme/web" }, object_attributes: { iid: 7, action: "update", title: "T" }, labels: [{ title: "pi:triage" }], changes: { labels: { previous: [], current: [{ title: "pi:triage" }] } } }), g.gitlab, g.knownFlows, 999, true, "d-1"),
	},
	forgejo: {
		comment: (g, body, labels = [], pull = false) => filterForgejo("issue_comment", parseForgejoSubset({ action: "created", sender: { id: 5, login: "dev" }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", body: "B", labels: labels.map((name) => ({ name })) }, comment: { body }, is_pull: pull }), g.forgejo, g.knownFlows, 999, true, "d-1"),
		label: (g) => filterForgejo("issues", parseForgejoSubset({ action: "label_updated", sender: { id: 5 }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", labels: [{ name: "pi:triage" }] } }), g.forgejo, g.knownFlows, 999, true, "d-1"),
	},
	azure: {
		comment: (g, body, labels = [], pull = false) => filterAzure(parseAzureSubset(pull ? { id: "d-1", eventType: "ms.vss-code.git-pullrequest-comment-event", resourceContainers: { project: { id: "p" } }, resource: { comment: { content: body, author: { id: "dev" } }, pullRequest: { pullRequestId: 7, title: "T", description: "B", repository: { id: "r", name: "web", project: { name: "acme" } } } } } : { id: "d-1", eventType: "workitem.commented", resourceContainers: { project: { id: "p" } }, resource: { workItemId: 7, fields: { "System.ChangedBy": { newValue: "Dev <dev@example.com>" }, "System.History": { newValue: body } }, revision: { fields: { "System.TeamProject": "acme", "System.Title": "T", "System.Tags": labels.join("; "), "System.History": body, "System.ChangedBy": "Dev <dev@example.com>" } } } }), g.azure, g.knownFlows, { id: "self", email: "bot@example.com" }, true, "d-1"),
		label: (g) => filterAzure(parseAzureSubset({ id: "d-1", eventType: "workitem.created", resourceContainers: { project: { id: "p" } }, resource: { id: 7, fields: { "System.TeamProject": "acme", "System.Title": "T", "System.Tags": "pi:triage", "System.ChangedBy": "Dev <dev@example.com>" } } }), g.azure, g.knownFlows, { id: "self", email: "bot@example.com" }, true, "d-1"),
	},
};

for (const [kind, forge] of Object.entries(FORGES)) {
	test(`${kind}: a label starts nothing while its automation is off, and the next rule for it starts`, () => {
		const on = forge.label(groups([label(kind)]));
		assert.equal(on.enqueue, true, JSON.stringify(on));
		assert.equal(forge.label(groups([off(label(kind))])).enqueue, false);
		const next = forge.label(groups([off(label(kind)), label(kind, { flow: "fix" })]));
		assert.deepEqual([next.job.flow, next.job.trigger.matched.index], ["fix", 1], "the row after it keeps its number");
	});

	test(`${kind}: while the comment automation is off a comment goes on with what was begun and starts nothing`, () => {
		const on = groups([comment(kind)]);
		const switched = groups([off(comment(kind))]);
		// With the phrase, on an issue and on a pull request: a reply, with everything else the job had while it was on.
		for (const pull of [false, true]) {
			const [was, is] = [on, switched].map((g) => forge.comment(g, "@pi option B", [], pull));
			assert.equal(was.enqueue, true, JSON.stringify(was));
			assert.equal(was.job.target.type, pull ? "pull_request" : "issue");
			assert.equal(was.job.parkedReply, undefined);
			assert.deepEqual(is, { ...was, job: { ...was.job, parkedReply: true } }, "which the worker never starts as a run of its own");
		}
		// Without it: the very reply the forge's marker routes while the automation is on, and no other.
		assert.deepEqual(forge.comment(switched, "option B", [PARKED]), forge.comment(on, "option B", [PARKED]));
		assert.deepEqual(forge.comment(switched, "option B"), forge.comment(on, "option B"));
		assert.equal(forge.comment(switched, "option B").enqueue, false);
		// One that keeps no session asks afresh: its answer carries the phrase. One sandbox's worth, however many would race.
		for (const run of [{ resume: undefined, awaitInput: true }, { resume: undefined, replicas: 3 }, { resume: undefined, flow: undefined, command: "tidy" }]) {
			const reply = forge.comment(groups([off(comment(kind, run))]), "@pi option B");
			assert.deepEqual([reply.enqueue, reply.job.parkedReply, reply.job.replicas], [true, true, undefined], JSON.stringify(run));
			assert.equal(forge.comment(groups([off(comment(kind, run))]), "option B", [PARKED]).enqueue, false);
		}
		// Where its comments steer, the receiver offers one to the live run first, and what it keeps behind it is the reply.
		const steered = forge.comment(groups([off(comment(kind, { steer: true }))]), "@pi also rename the helper");
		assert.deepEqual([steered.job.steerMode, steered.job.parkedReply], ["steer", true]);
		assert.equal(fallbackJobOf(steered.job, kind).parkedReply, true);
		// A date asks for a later start, and nothing starts: what is said beside it is said now.
		const dated = "@pi after 2030-01-02T03:04:05Z";
		assert.notEqual(forge.comment(on, dated).job.deferredStart, undefined);
		assert.equal(forge.comment(switched, dated).job.deferredStart, undefined);
	});
}

test("a comment cannot summon the flow of an automation that is off", () => {
	const asked = (triggers) => FORGES.github.comment(groups(triggers), "@pi triage").job.flow;
	assert.deepEqual([asked([label("github"), comment("github")]), asked([off(label("github")), comment("github")])], ["triage", "planner"]);
});

test("the label of an automation that is off still wakes a dated job when it comes off its item", () => {
	const unlabeled = (triggers) => filter("issues", parseSubset({ action: "unlabeled", sender: { id: 5 }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", labels: [] }, label: { name: "pi:triage" } }), { triggers: groups(triggers) }, 999, "d-1");
	assert.deepEqual(unlabeled([off(label("github"))]).wakes, unlabeled([label("github")]).wakes);
	assert.equal(unlabeled([off(label("github"))]).wakes.length, 1);
});

test("a local listener and a watch rule that are off take no event in", async () => {
	const listener = { on: { type: "issue", forge: "github", id: "tidy", action: ["closed"] }, run: { kind: "local", folder: "/srv/ops", command: "tidy", worker: "mini1" } };
	const closed = { action: "closed", sender: { id: 5 }, repository: { full_name: "acme/web" }, issue: { number: 7, title: "T", labels: [] } };
	const woken = (triggers) => matchingLocalEvents({ kind: "github", event: "issues", subset: parseSubset(closed), triggers: groups(triggers), selfId: 999, authorized: true, deliveryId: "d-1" }).length;
	assert.deepEqual([woken([listener]), woken([off(listener)])], [1, 0]);
	const rule = { on: { type: "watch", id: "disk", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/ops", flow: "triage", task: "Look", maxCostUsd: "0.40" } };
	const taken = async (triggers) => {
		const digests = [];
		const store = { ingest: async ({ finding }) => { digests.push(finding.policyDigest); return { status: "suppressed" }; } };
		const finding = { fields: { service: "checkout" }, severity: "error", count: 1, firstSeen: "2026-12-01T00:00:00Z", lastSeen: "2026-12-01T00:00:00Z", samples: [] };
		const { status } = await ingestWatchFinding({ cfg: { triggers: groups(triggers) }, store, enqueue: () => assert.fail("nothing is due"), source: "prod", finding, delivery: "w-1" });
		return [status, digests];
	};
	const digest = watchRuleDigest(parseTriggersDocument(textOf([rule]), "/t.json").triggers[0]);
	assert.deepEqual(await taken([rule]), ["suppressed", [digest]]);
	assert.deepEqual(await taken([{ ...rule, name: "Disk" }]), ["suppressed", [digest]], "the worker, of any release, finds the same rule under a name");
	assert.deepEqual(await taken([off(rule)]), ["unmatched", []]);
});

test("a deployment whose last GitHub automation is off still serves GitHub, so switching it on needs no restart", () => {
	const of = (triggers, env) => loadReceiverConfig(env, { fileExists: () => true, readFile: () => textOf(triggers), command: "serve" });
	const env = { WEBHOOK_SECRET: "shh", WATCH_SECRET: "w" };
	const cfg = of([off(label("github"))], env);
	assert.equal(cfg.servesGithub, true);
	assert.equal(FORGES.github.label(cfg.triggers).enqueue, false);
	assert.throws(() => of([off(label("github"))], { WATCH_SECRET: "w" }), /WEBHOOK_SECRET is required/);
	assert.deepEqual(reloadTriggers(env, cfg, { fileExists: () => true, readFile: () => textOf([label("github")]) }), { ok: true });
	assert.equal(FORGES.github.label(cfg.triggers).enqueue, true);
	// A receiver that came up without GitHub says so when a rule could match, and not while the only one is off.
	const bare = of([], { WATCH_SECRET: "w" });
	assert.deepEqual(reloadTriggers(env, bare, { fileExists: () => true, readFile: () => textOf([off(label("github"))]) }), { ok: true });
	assert.deepEqual(reloadTriggers(env, bare, { fileExists: () => true, readFile: () => textOf([label("github")]) }), { ok: true, githubUnserved: 1 });
});
