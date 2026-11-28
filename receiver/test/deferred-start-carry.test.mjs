import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { filterAzure } from "../src/filter-azure.mjs";
import { filterForgejo } from "../src/filter-forgejo.mjs";
import { filterGitLab } from "../src/filter-gitlab.mjs";
import { filter } from "../src/filter.mjs";
import { parseForgejoSubset } from "../src/forgejo-subset.mjs";
import { parseGitLabSubset } from "../src/gitlab-subset.mjs";
import { makeReceiver, parseSubset } from "../src/receiver.mjs";

/**
 * Issue #1126, dated requests on the receiver. `deferredStart` is carried BY HAND through four filters (like `waitFor`,
 * wait-carry.test.mjs), and a missed site is the worst failure this feature has: a job that runs NOW on one forge and one
 * route, while the label on the item says it should wait. So it is pinned from the source (every build carries it once)
 * and by behaviour on every forge: the label grammar, the comment grammar, the removal wake, and the stale label.
 */

const DEC1 = Date.UTC(2026, 11, 1);
const DATE = "pi:after:2026-12-01";
const FILTERS = ["filter.mjs", "filter-gitlab.mjs", "filter-forgejo.mjs", "filter-azure.mjs"];

test("every filter's job builder carries deferredStart, at job level, exactly once", () => {
	for (const name of FILTERS) {
		const src = readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
		assert.equal(src.match(/resolved\.deferredStart !== undefined \? \{ deferredStart: resolved\.deferredStart \}/g)?.length ?? 0, 1, name);
		assert.equal(src.match(/RegExp\(escape/g)?.length ?? 0, 0, `${name}: the flow override is predicate.mjs's one copy`);
	}
});

// --- GitHub ------------------------------------------------------------------------------------------------------

const ghGroup = { label: [{ index: 0, predicate: { any: ["pi-fix"] }, flow: "fix" }], comment: { index: 1, phrase: "/pi", defaultFlow: "fix", steer: true }, pullRequest: [{ index: 2, actions: new Set(["labeled"]), predicate: { any: ["pi-review"] }, flow: "review" }, { index: 3, actions: new Set(["opened", "synchronize"]), predicate: {}, flow: "review" }], issue: [{ index: 4, actions: new Set(["closed"]), flow: "tidy" }], prClose: [] };
const ghCfg = { triggers: { github: ghGroup, knownFlows: new Set(["fix", "review", "tidy"]) } };
const issueLabeled = (labels, label = labels[0]) => parseSubset({ action: "labeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: label }, issue: { number: 42, title: "T", body: "B", labels: labels.map((name) => ({ name })) } });

test("github: no date label is today's job; one dates it; of several the latest wins; one invalid or a near miss dates it invalid", () => {
	const plain = filter("issues", issueLabeled(["pi-fix"]), ghCfg, 999, "d1");
	assert.equal(plain.enqueue, true);
	assert.equal("deferredStart" in plain.job, false, "an undated job's data is byte-identical");
	assert.deepEqual(filter("issues", issueLabeled(["pi-fix", DATE]), ghCfg, 999, "d2").job.deferredStart, { at: DEC1, source: "label", label: DATE, requires: { any: ["pi-fix"] } }, "the firing rule's selectors ride with the date");
	assert.deepEqual(filter("issues", issueLabeled(["pi-fix", DATE, "pi:after:2026-12-03T08:00Z"]), ghCfg, 999, "d3").job.deferredStart.at, DEC1 + 2 * 86400_000 + 8 * 3600_000);
	for (const bad of ["pi:after:2026-02-31", "PI:After:2026-12-01", "pi-after-2026-12-01"]) {
		const r = filter("issues", issueLabeled(["pi-fix", DATE, bad]), ghCfg, 999, "d4");
		assert.deepEqual(r.job.deferredStart, { invalid: true, source: "label" }, bad);
	}
	const r = filter("issues", issueLabeled(["pi-fix", DATE]), ghCfg, 999, "d5");
	assert.equal(JSON.stringify(r.job.trigger).includes("deferredStart"), false, "never inside `trigger`, which event.json copies");
});

test("github: a pull request's label, auto and review jobs carry its date label; close routes ignore dates", () => {
	const pr = (action, labels) => parseSubset({ action, sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: labels[0] }, pull_request: { number: 9, title: "T", body: "B", author_association: "MEMBER", labels: labels.map((name) => ({ name })), head: { ref: "f", sha: "a".repeat(40), repo: { full_name: "acme/web" } }, base: { ref: "main" } } });
	assert.equal(filter("pull_request", pr("labeled", ["pi-review", DATE]), ghCfg, 999, "p1").job.deferredStart.at, DEC1);
	assert.equal(filter("pull_request", pr("synchronize", [DATE]), ghCfg, 999, "p2").job.deferredStart.at, DEC1);
	const closed = parseSubset({ action: "closed", sender: { id: 7, login: "x" }, repository: { full_name: "acme/web" }, issue: { number: 42, title: "T", body: "B", labels: [{ name: DATE }] } });
	const r = filter("issues", closed, ghCfg, 999, "c1", true);
	assert.equal(r.enqueue, true);
	assert.equal("deferredStart" in r.job, false);
});

test("github: a removed date or job label wakes the item's holds; any other removal is unhandled, and guards 0 and 1 run first", () => {
	const unlabeled = (name, sender = 7, eventName = "issues") => filter(eventName, parseSubset({ action: "unlabeled", sender: { id: sender }, repository: { full_name: "acme/web" }, label: { name }, ...(eventName === "issues" ? { issue: { number: 42, labels: [] } } : { pull_request: { number: 9, labels: [] } }) }), ghCfg, 999, "u1");
	for (const name of [DATE, "pi-fix", "pi-review", "PI:After:x"]) {
		const r = unlabeled(name);
		assert.deepEqual([r.enqueue, r.reason], [false, "deferred-start-wake"], name);
		assert.deepEqual(r.wakes, [{ repo: "acme/web", target: { type: "issue", number: 42 }, trigger: { event: "issues", action: "unlabeled", deliveryId: "u1", sender: { id: 7 } } }]);
	}
	assert.deepEqual(unlabeled(DATE, 7, "pull_request").wakes[0].target, { type: "pull_request", number: 9 });
	assert.deepEqual(unlabeled("bug"), { enqueue: false, reason: "unhandled-event" });
	assert.deepEqual(unlabeled(DATE, 999), { enqueue: false, reason: "self" });
	assert.equal(filter("issues", parseSubset({ action: "unlabeled", sender: {}, repository: { full_name: "acme/web" }, label: { name: DATE }, issue: { number: 42 } }), ghCfg, 999, "u2").reason, "missing-sender-id");
	assert.deepEqual(filter("issues", parseSubset({ action: "unlabeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: DATE }, issue: { number: 42 } }), ghCfg, 999, "u3", undefined, { matchOnly: true }), { enqueue: false, reason: "deferred-start-wake" }, "a local listener sees no wake");
});

test("github: a `labeled` that names a date label the item no longer carries drops with a wake, never a job", () => {
	const stale = issueLabeled(["pi-fix"], DATE);
	const r = filter("issues", stale, ghCfg, 999, "s1");
	assert.deepEqual([r.enqueue, r.reason], [false, "deferred-start-label-gone"]);
	assert.equal(r.wakes.length, 1);
	assert.equal(r.job, undefined);
});

test("github: the comment grammar dates a phrase comment, never steers it, and leaves a command rule's words as data", () => {
	const comment = (body, group = ghGroup) => filter("issue_comment", parseSubset({ action: "created", sender: { id: 7 }, repository: { full_name: "acme/web" }, issue: { number: 42, title: "T", body: "B", labels: [{ name: DATE }] }, comment: { body, author_association: "OWNER" } }), { triggers: { github: group, knownFlows: new Set(["fix", "review"]) } }, 999, "c1");
	const dated = comment("/pi review after 2026-12-02");
	assert.deepEqual(dated.job.deferredStart, { at: DEC1 + 86400_000, source: "comment" }, "its own date, never the item's label");
	assert.equal(dated.job.flow, "review");
	assert.equal("steerMode" in dated.job, false, "a dated comment is never pushed into a running job");
	assert.deepEqual(comment("/pi after 2026-13-01").job.deferredStart, { invalid: true, source: "comment" });
	assert.equal("deferredStart" in comment("/pi after soon").job, false, "`after` before no digit is prose");
	const plain = comment("/pi fix it");
	assert.equal("deferredStart" in plain.job, false, "a comment does not inherit the item's date label");
	assert.equal(plain.job.steerMode, "steer");
	const command = comment("/pi after 2026-12-02", { ...ghGroup, comment: { index: 1, phrase: "/pi", command: "lint" } });
	assert.equal("deferredStart" in command.job, false);
});

// --- GitLab ------------------------------------------------------------------------------------------------------

const glTriggers = { label: [{ index: 0, predicate: { any: ["pi-fix"] }, flow: "fix" }], comment: { index: 1, phrase: "/pi", defaultFlow: "fix" }, pullRequest: [] };
const glUpdate = (previous, current) => parseGitLabSubset({ object_kind: "issue", user: { id: 7 }, project: { id: 41, path_with_namespace: "g/app" }, object_attributes: { iid: 5, title: "T", description: "B", action: "update", labels: current.map((title) => ({ title })) }, changes: { labels: { previous: previous.map((title) => ({ title })), current: current.map((title) => ({ title })) } } });

test("gitlab: a date label added to an item that carries its job label dates that job; an unrelated addition fires nothing", () => {
	const r = filterGitLab(glUpdate(["pi-fix"], ["pi-fix", DATE]), glTriggers, new Set(["fix"]), 999, true, "g1");
	assert.equal(r.enqueue, true);
	assert.deepEqual(r.job.deferredStart, { at: DEC1, source: "label", label: DATE, requires: { any: ["pi-fix"] } });
	assert.equal(filterGitLab(glUpdate(["pi-fix", DATE], ["pi-fix", DATE, "bug"]), glTriggers, new Set(["fix"]), 999, true, "g2").enqueue, false);
	assert.equal(filterGitLab(glUpdate([DATE], [DATE, "pi-fix"]), glTriggers, new Set(["fix"]), 999, true, "g3").job.deferredStart.at, DEC1, "a job label added beside a date");
});

test("gitlab: a removal wakes; a moved date is one update that queues the new date and wakes the old", () => {
	const removed = filterGitLab(glUpdate(["pi-fix", DATE], ["pi-fix"]), glTriggers, new Set(["fix"]), 999, true, "g4");
	assert.deepEqual([removed.enqueue, removed.reason], [false, "no-label-change"]);
	assert.deepEqual(removed.wakes, [{ repo: "g/app", projectId: 41, target: { type: "issue", number: 5 }, trigger: { event: "issue", action: "update", deliveryId: "g4", sender: { id: 7 } } }]);
	const moved = filterGitLab(glUpdate(["pi-fix", DATE], ["pi-fix", "pi:after:2026-12-05"]), glTriggers, new Set(["fix"]), 999, true, "g5");
	assert.equal(moved.enqueue, true);
	assert.equal(moved.job.deferredStart.at, Date.UTC(2026, 11, 5));
	assert.equal(moved.wakes.length, 1);
	assert.equal(filterGitLab(glUpdate(["pi-fix", "bug"], ["pi-fix"]), glTriggers, new Set(["fix"]), 999, true, "g6").wakes, undefined, "an unrelated removal wakes nothing");
	assert.equal(filterGitLab(glUpdate(["pi-fix", DATE], ["pi-fix"]), glTriggers, new Set(["fix"]), 999, false, "g7").wakes, undefined, "behind the access gate");
});

// --- Forgejo -----------------------------------------------------------------------------------------------------

const fjTriggers = { label: [{ index: 0, predicate: { any: ["pi-fix"] }, flow: "fix" }], comment: { index: 1, phrase: "/pi", defaultFlow: "fix" }, pullRequest: [], issue: [], prClose: [] };
const fjIssue = (action, labels) => parseForgejoSubset({ action, sender: { id: 7, login: "x" }, repository: { full_name: "acme/web" }, issue: { number: 3, title: "T", body: "B", labels: labels.map((name) => ({ name })) } });

test("forgejo: every label change wakes, since the payload carries no diff; label_updated also builds the dated job", () => {
	const updated = filterForgejo("issues", fjIssue("label_updated", ["pi-fix", DATE]), fjTriggers, new Set(["fix"]), 999, true, "f1");
	assert.equal(updated.enqueue, true);
	assert.equal(updated.job.deferredStart.at, DEC1);
	assert.deepEqual(updated.wakes, [{ repo: "acme/web", target: { type: "issue", number: 3 }, trigger: { event: "issues", action: "label_updated", deliveryId: "f1", sender: { id: 7 } } }]);
	const cleared = filterForgejo("issues", fjIssue("label_cleared", []), fjTriggers, new Set(["fix"]), 999, true, "f2");
	assert.deepEqual([cleared.enqueue, cleared.reason, cleared.wakes.length], [false, "action-not-actionable", 1]);
	assert.equal(filterForgejo("issues", fjIssue("opened", ["pi-fix"]), fjTriggers, new Set(["fix"]), 999, true, "f3").wakes, undefined, "opening an item wakes nothing");
	assert.equal(filterForgejo("issues", fjIssue("label_cleared", []), fjTriggers, new Set(["fix"]), 999, false, "f4").wakes, undefined, "behind the access gate");
});

// --- Azure -------------------------------------------------------------------------------------------------------

const azTriggers = { label: [{ index: 0, predicate: { any: ["pi-fix"] }, flow: "fix", repository: "repo-a" }, { index: 1, predicate: { any: ["pi-docs"] }, flow: "docs", repository: "repo-b" }], comment: { index: 2, phrase: "/pi", defaultFlow: "fix", repository: "repo-a" }, pullRequest: [] };
const azUpdate = (previous, current) => ({ eventType: "workitem.updated", id: "az-1", actor: { id: "g-7" }, project: { id: "p", name: "proj" }, target: { number: 12, title: "T", body: "B" }, tags: current.map((name) => ({ name })), tagChanges: { previous: previous.map((name) => ({ name })), current: current.map((name) => ({ name })) } });

test("azure: an added date tag matches the whole new set; a removal wakes once per repository a tag rule names", () => {
	const r = filterAzure(azUpdate(["pi-fix"], ["pi-fix", DATE]), azTriggers, new Set(["fix", "docs"]), {}, true, "az-1");
	assert.equal(r.enqueue, true);
	assert.deepEqual(r.job.deferredStart, { at: DEC1, source: "label", label: DATE, requires: { any: ["pi-fix"] } });
	const removed = filterAzure(azUpdate(["pi-fix", DATE], ["pi-fix"]), azTriggers, new Set(["fix", "docs"]), {}, true, "az-2");
	assert.deepEqual([removed.enqueue, removed.reason], [false, "no-label-change"]);
	assert.deepEqual(removed.wakes.map((w) => w.repo), ["proj/repo-a", "proj/repo-b"]);
	assert.deepEqual(removed.wakes[0].target, { type: "issue", number: 12 });
	assert.equal(filterAzure(azUpdate(["pi-fix", "x"], ["pi-fix"]), azTriggers, new Set(["fix"]), {}, true, "az-3").wakes, undefined);
});

// --- The firing rule's selectors, on every label and pull or merge request route -------------------------------------

test("every forge's label and pull or merge request routes carry the date and the firing rule's selectors as `requires`", () => {
	const rule = { all: ["pi-review", "ready"], none: ["wip"] };
	const requires = { all: ["pi-review", "ready"], none: ["wip"] };
	const labels = ["pi-review", "ready", DATE];
	// GitHub: a pull request label rule.
	const ghPr = parseSubset({ action: "labeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: "ready" }, pull_request: { number: 9, title: "T", body: "B", author_association: "MEMBER", labels: labels.map((name) => ({ name })), head: { ref: "f", sha: "a".repeat(40), repo: { full_name: "acme/web" } }, base: { ref: "main" } } });
	const gh = filter("pull_request", ghPr, { triggers: { github: { ...ghGroup, pullRequest: [{ index: 2, actions: new Set(["labeled"]), predicate: rule, flow: "review" }] }, knownFlows: new Set(["review"]) } }, 999, "p9");
	assert.deepEqual(gh.job.deferredStart, { at: DEC1, source: "label", label: DATE, requires }, "github pull request");
	// GitLab: a merge request whose date label was just added matches against the whole current set.
	const glMr = parseGitLabSubset({ object_kind: "merge_request", user: { id: 7 }, project: { id: 41, path_with_namespace: "g/app" }, object_attributes: { iid: 12, title: "MR", description: "D", action: "update", labels: labels.map((title) => ({ title })) }, changes: { labels: { previous: [{ title: "pi-review" }, { title: "ready" }], current: labels.map((title) => ({ title })) } } });
	const gl = filterGitLab(glMr, { ...glTriggers, pullRequest: [{ index: 3, actions: new Set(["update"]), predicate: rule, flow: "review" }] }, new Set(["review"]), 999, true, "g12");
	assert.equal(gl.enqueue, true, "the added date label alone fires the rule its other labels match");
	assert.deepEqual(gl.job.deferredStart, { at: DEC1, source: "label", label: DATE, requires }, "gitlab merge request");
	// Forgejo: a pull request `label_updated`.
	const fjPr = parseForgejoSubset({ action: "label_updated", sender: { id: 7, login: "x" }, repository: { full_name: "acme/web" }, pull_request: { number: 12, title: "PT", body: "PB", labels: labels.map((name) => ({ name })), head: { ref: "f", sha: "abc", repo: { full_name: "acme/web" } }, base: { ref: "main" } } });
	const fj = filterForgejo("pull_request", fjPr, { ...fjTriggers, pullRequest: [{ index: 3, actions: new Set(["label_updated"]), predicate: rule, flow: "review" }] }, new Set(["review"]), 999, true, "f12");
	assert.deepEqual(fj.job.deferredStart, { at: DEC1, source: "label", label: DATE, requires }, "forgejo pull request");
	// The issue label routes and Azure's tags carry it the same way.
	const ghIssue = filter("issues", issueLabeled(labels, "ready"), { triggers: { github: { ...ghGroup, label: [{ index: 0, predicate: rule, flow: "fix" }] }, knownFlows: new Set(["fix"]) } }, 999, "i9");
	assert.deepEqual(ghIssue.job.deferredStart.requires, requires, "github issue");
	const fjIssueJob = filterForgejo("issues", fjIssue("label_updated", labels), { ...fjTriggers, label: [{ index: 0, predicate: rule, flow: "fix" }] }, new Set(["fix"]), 999, true, "f13");
	assert.deepEqual(fjIssueJob.job.deferredStart.requires, requires, "forgejo issue");
	const glIssueJob = filterGitLab(glUpdate(["pi-review", "ready"], labels), { ...glTriggers, label: [{ index: 0, predicate: rule, flow: "fix" }] }, new Set(["fix"]), 999, true, "g13");
	assert.deepEqual(glIssueJob.job.deferredStart.requires, requires, "gitlab issue");
	const az = filterAzure(azUpdate(["pi-review", "ready"], labels), { ...azTriggers, label: [{ index: 0, predicate: rule, flow: "fix", repository: "repo-a" }] }, new Set(["fix"]), {}, true, "az-9");
	assert.deepEqual(az.job.deferredStart.requires, requires, "azure");
	// A rule with no selectors (an action rule) carries none; nothing outside the rule's three lists is carried.
	assert.equal("requires" in filter("pull_request", parseSubset({ action: "synchronize", sender: { id: 7 }, repository: { full_name: "acme/web" }, pull_request: { number: 9, title: "T", body: "B", author_association: "MEMBER", labels: [{ name: DATE }], head: { ref: "f", sha: "a".repeat(40), repo: { full_name: "acme/web" } }, base: { ref: "main" } } }), ghCfg, 999, "p10").job.deferredStart, false);
});

// --- The receiver ------------------------------------------------------------------------------------------------

const SECRET = "test-webhook-secret";
const sign = (raw) => "sha256=" + crypto.createHmac("sha256", SECRET).update(raw).digest("hex");
function mockReq(headers) {
	const req = new EventEmitter();
	Object.assign(req, { method: "POST", headers, destroyed: false, destroy: () => { req.destroyed = true; } });
	return req;
}
function mockRes() {
	return { statusCode: 0, writeHead(status) { this.statusCode = status; return this; }, end(body) { this.body = body; return this; } };
}
async function deliver(handler, event, delivery, payload) {
	const raw = JSON.stringify(payload);
	const req = mockReq({ "content-type": "application/json", "x-hub-signature-256": sign(raw), "x-github-event": event, "x-github-delivery": delivery });
	const res = mockRes();
	const done = handler(req, res);
	req.emit("data", Buffer.from(raw, "utf8"));
	req.emit("end");
	await done;
	return res;
}
const receiverCfg = { webhookSecret: SECRET, servesGithub: true, triggers: { github: ghGroup, knownFlows: new Set(["fix", "review"]) } };

test("the receiver adds the wake notice under the delivery's id with -wake, answers 202 accepted, and 503 when the add fails", async () => {
	const adds = [];
	const queue = { add: async (name, data, opts) => (adds.push({ name, data, opts }), { id: opts.jobId }) };
	const logs = [];
	const handler = makeReceiver({ queue, selfId: 999, cfg: receiverCfg, log: (o) => logs.push(o) });
	const res = await deliver(handler, "issues", "d-un", { action: "unlabeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: DATE }, issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi-fix" }] } });
	assert.equal(res.statusCode, 202);
	assert.deepEqual(JSON.parse(res.body), { status: "accepted" });
	assert.equal(adds.length, 1);
	assert.equal(adds[0].opts.jobId, "gh-d-un-wake");
	assert.equal(adds[0].opts.deduplication, undefined, "a notice holds no window");
	assert.deepEqual(adds[0].data, { kind: "github", repo: "acme/web", target: { type: "issue", number: 42 }, deferredStartWake: { v: 1 }, trigger: { event: "issues", action: "unlabeled", deliveryId: "d-un", sender: { id: 7 } }, dataVersion: 14 });
	assert.ok(logs.some((l) => l.event === "woken" && l.notice === "gh-d-un-wake"));

	const failing = makeReceiver({ queue: { add: async () => { throw new Error("valkey down"); } }, selfId: 999, cfg: receiverCfg, log: () => {} });
	const down = await deliver(failing, "issues", "d-un2", { action: "unlabeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: DATE }, issue: { number: 42 } });
	assert.equal(down.statusCode, 503);
});

test("the receiver enqueues a dated label job under a key of its own: `:after:<ms>` before any replica part", async () => {
	const adds = [];
	const queue = { add: async (name, data, opts) => (adds.push({ name, data, opts }), { id: opts.jobId }) };
	const handler = makeReceiver({ queue, selfId: 999, cfg: receiverCfg, log: () => {} });
	const res = await deliver(handler, "issues", "d-lab", { action: "labeled", sender: { id: 7 }, repository: { full_name: "acme/web" }, label: { name: DATE }, issue: { number: 42, title: "T", body: "B", labels: [{ name: "pi-fix" }, { name: DATE }] } });
	assert.equal(res.statusCode, 202);
	assert.deepEqual(adds[0].data.deferredStart, { at: DEC1, source: "label", label: DATE, requires: { any: ["pi-fix"] } });
	assert.equal(adds[0].data.dataVersion, 14);
	assert.equal(adds[0].opts.deduplication.id, `acme/web#42:fix:after:${DEC1}`);
});
