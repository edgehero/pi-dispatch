import assert from "node:assert/strict";
import crypto from "node:crypto";
import { EventEmitter } from "node:events";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { RECEIVER_DROP_OTHER, RECEIVER_DROP_REASONS, makeLifecycleFeed } from "@edgehero/pi-dispatch/lifecycle-feed";
import { dropTargetOf, makeReceiver } from "../src/receiver.mjs";

// The receiver's half of the job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED`): the drop reasons it logs held
// to the frozen list both ways, the lines each chokepoint writes through an injected feed (admitted per created job,
// deduplicated per swallow, dropped with the verified delivery's item), and no line for a request whose signature did
// not verify. No Valkey: the queue is a recording fake, the feed a recorder or the real writer over a fake fs.

const SRC = new URL("../src/", import.meta.url);
const SECRET = "test-webhook-secret";
const SELF_ID = 999;

/** Source text with comments removed, so a reason a comment mentions is not counted as logged. */
const code = (name) => readFileSync(new URL(name, SRC), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").replace(/\s\/\/ .*$/gm, "");

/** Every string literal on the right of a `reason:` key, ternaries included, in `text`. */
function reasonLiterals(text) {
	const found = new Set();
	for (const m of text.matchAll(/\breason:\s*([^,}\n]+)/g)) for (const lit of m[1].matchAll(/"([a-z0-9-]+)"/g)) found.add(lit[1]);
	return found;
}

test("every reason the receiver and its poller log on a drop is in RECEIVER_DROP_REASONS, and every member is one they log", () => {
	const files = readdirSync(SRC).filter((f) => f.endsWith(".mjs"));
	// Each drop line logs the filter's own verdict, never a literal of its own: the vocabulary is the filters'.
	const dropSites = [];
	for (const f of files) {
		for (const m of code(f).matchAll(/event: "dropped"[^}]*\}/g)) dropSites.push([f, m[0]]);
	}
	assert.ok(dropSites.length >= 6, `the drop sites were found (${dropSites.length})`);
	for (const [f, site] of dropSites) assert.match(site, /reason: result\.reason \}/, `${f}: a drop logs result.reason`);
	// The verdicts: the four filters and the close rule they ask.
	const verdictFiles = files.filter((f) => /^filter(?:-[a-z]+)?\.mjs$/.test(f) || f === "close.mjs");
	assert.deepEqual(verdictFiles.sort(), ["close.mjs", "filter-azure.mjs", "filter-forgejo.mjs", "filter-gitlab.mjs", "filter.mjs"]);
	const logged = new Set();
	for (const f of verdictFiles) for (const r of reasonLiterals(code(f))) logged.add(r);
	assert.deepEqual([...logged].sort(), [...RECEIVER_DROP_REASONS], "both ways: no reason missing from the list, no member nothing logs");
});

test("every drop line in the receiver's arms and the poller is followed by its dropped line in the feed, naming the arm's forge", () => {
	const receiver = code("receiver.mjs");
	const arms = [...receiver.matchAll(/log\?\.\(\{ event: "dropped", delivery, reason: result\.reason \}\);\s*\n\s*feed\?\.write\("dropped", \{ reason: result\.reason, forge: "?([a-z]+)"?, target: (dropTargetOf\("([a-z]+)", subset\)|dropTarget) \}\);/g)];
	assert.equal(arms.length, 5, "four arms and the wake-only drop");
	for (const m of arms) if (m[3]) assert.equal(m[1], m[3], "the target is read with the arm's own forge");
	assert.deepEqual(arms.map((m) => m[1]).sort(), ["azure", "forgejo", "github", "gitlab", "kind"]);
	assert.match(code("poller.mjs"), /ctx\.out\(\{ event: "dropped", delivery: deliveryId, reason: result\.reason \}\);\s*\n\s*ctx\.feed\?\.write\("dropped", \{ reason: result\.reason, forge: "github", target: dropTargetOf\("github", subset\) \}\);/);
});

test("dropTargetOf reads each forge's verified subset with the item's type, and is null where the subset names no repository or number", () => {
	assert.deepEqual(dropTargetOf("github", { repository: { full_name: "acme/web" }, issue: { number: 7 } }), { repo: "github:acme/web", type: "issue", number: 7 });
	assert.deepEqual(dropTargetOf("github", { repository: { full_name: "acme/web" }, issue: { number: 7, pull_request: true } }), { repo: "github:acme/web", type: "pull_request", number: 7 }, "a comment on a pull request");
	assert.deepEqual(dropTargetOf("github", { repository: { full_name: "acme/web" }, issue: { number: 7 }, pull_request: { number: 9 } }), { repo: "github:acme/web", type: "pull_request", number: 9 });
	assert.deepEqual(dropTargetOf("forgejo", { repository: { full_name: "o/r" }, issue: { number: 3 } }), { repo: "forgejo:o/r", type: "issue", number: 3 });
	assert.deepEqual(dropTargetOf("forgejo", { repository: { full_name: "o/r" }, issue: { number: 3 }, isPull: true }), { repo: "forgejo:o/r", type: "pull_request", number: 3 }, "a comment on a Forgejo pull request");
	// A GitLab issue and merge request of one number are two items.
	assert.deepEqual(dropTargetOf("gitlab", { objectKind: "issue", project: { path: "group/sub/proj" }, target: { iid: 5 } }), { repo: "gitlab:group/sub/proj", type: "issue", number: 5 });
	assert.deepEqual(dropTargetOf("gitlab", { objectKind: "merge_request", project: { path: "group/sub/proj" }, target: { iid: 5 } }), { repo: "gitlab:group/sub/proj", type: "pull_request", number: 5 });
	assert.deepEqual(dropTargetOf("gitlab", { objectKind: "note", noteableType: "MergeRequest", project: { path: "g/p" }, target: { iid: 5 } }).type, "pull_request");
	assert.deepEqual(dropTargetOf("gitlab", { objectKind: "note", noteableType: "Issue", project: { path: "g/p" }, target: { iid: 5 } }).type, "issue");
	assert.deepEqual(dropTargetOf("azure", { project: { name: "Proj One" }, repository: { name: "repo" }, target: { number: 31 } }), { repo: "azure:Proj One/repo", type: "pull_request", number: 31 });
	assert.equal(dropTargetOf("azure", { project: { name: "Proj" }, target: { number: 31 } }), null, "a work item: only a tag rule names its repository");
	assert.equal(dropTargetOf("github", { repository: { full_name: "acme/web" } }), null);
	assert.equal(dropTargetOf("github", { repository: {}, issue: { number: 1 } }), null);
	assert.equal(dropTargetOf("github", null), null);
	assert.equal(dropTargetOf("bitbucket", { repository: { full_name: "a/b" }, issue: { number: 1 } }), null);
});

// ---- the GitHub arm through an injected feed ---------------------------------------------------------------------------

const cfg = {
	webhookSecret: SECRET,
	servesGithub: true,
	triggers: {
		github: { label: [{ index: 4, predicate: { any: ["pi:frontend"] }, flow: "frontend-fix", replicas: 2 }], comment: { index: 1, phrase: "@pi", defaultFlow: null }, pullRequest: [] },
		knownFlows: new Set(["frontend-fix"]),
	},
};

function mockReq(headers) {
	const req = new EventEmitter();
	req.method = "POST";
	req.headers = headers;
	req.destroy = () => {};
	return req;
}
function mockRes() {
	return { statusCode: 0, headersSent: false, writeHead(status) { this.statusCode = status; this.headersSent = true; return this; }, end(body) { this.body = body; return this; } };
}
async function deliver(handler, { event = "issues", delivery, payload, signWith = SECRET }) {
	const raw = JSON.stringify(payload);
	const req = mockReq({ "content-type": "application/json", "x-hub-signature-256": `sha256=${crypto.createHmac("sha256", signWith).update(raw).digest("hex")}`, "x-github-event": event, "x-github-delivery": delivery });
	const res = mockRes();
	const done = handler(req, res);
	req.emit("data", Buffer.from(raw));
	req.emit("end");
	await done;
	return res;
}
function recorder() {
	const lines = [];
	return { lines, write: (event, fields) => (lines.push([event, fields]), true) };
}
const labeled = (number, labels = ["pi:frontend"], sender = 1) => ({ action: "labeled", sender: { id: sender }, repository: { full_name: "acme/web" }, issue: { number, title: "Fix the login page", body: "A body", labels: labels.map((name) => ({ name })) } });

test("a delivery that creates jobs writes one admitted line per job, with its id, kind, trigger and target, and no text", async () => {
	const queue = { add: async (_name, _data, opts) => ({ id: opts.jobId }) };
	const feed = recorder();
	const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {}, lifecycleFeed: feed });
	const res = await deliver(handler, { delivery: "d1", payload: labeled(42) });
	assert.equal(res.statusCode, 202);
	const target = { repo: "github:acme/web", type: "issue", number: 42 };
	assert.deepEqual(feed.lines, [
		["admitted", { jobId: "gh-d1-r1", kind: "github", trigger: 4, target, recoveryOf: null }],
		["admitted", { jobId: "gh-d1-r2", kind: "github", trigger: 4, target, recoveryOf: null }],
	]);
	assert.ok(!JSON.stringify(feed.lines).includes("Fix the login"), "no title");
});

test("a swallow writes a deduplicated line naming the surviving job, and no admitted line", async () => {
	// A queue whose add answers another job's id is the window's swallow (`enqueueForgeJob`). The window's end comes from
	// the enqueue's own read of the owner, which a fake queue with no client cannot make, so it is null here; the poller's
	// test drives a number through.
	const queue = { add: async () => ({ id: "gh-earlier" }) };
	const feed = recorder();
	const single = { ...cfg, triggers: { ...cfg.triggers, github: { ...cfg.triggers.github, label: [{ ...cfg.triggers.github.label[0], replicas: undefined }] } } };
	const handler = makeReceiver({ queue, selfId: SELF_ID, cfg: single, log: () => {}, lifecycleFeed: feed });
	assert.equal((await deliver(handler, { delivery: "d2", payload: labeled(42) })).statusCode, 202);
	assert.deepEqual(feed.lines, [["deduplicated", { survivingJobId: "gh-earlier", windowEndsAt: null, trigger: 4, target: { repo: "github:acme/web", type: "issue", number: 42 }, recoveryOf: null }]]);
});

test("a two-replica delivery whose second add fails leaves the first replica queued and admitted: each add's line follows that add", async () => {
	const added = [];
	const queue = {
		add: async (_name, data, opts) => {
			if (added.length === 1) throw Object.assign(new Error("connection lost"), { code: "ECONNRESET" });
			added.push({ data, opts });
			return { id: opts.jobId };
		},
	};
	const feed = recorder();
	const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {}, lifecycleFeed: feed });
	const res = await deliver(handler, { delivery: "d1", payload: labeled(42) });
	assert.equal(res.statusCode, 503, "the delivery is answered as not queued, for the forge to send again");
	assert.deepEqual(added.map((a) => a.opts.jobId), ["gh-d1-r1"], "replica 1 exists");
	assert.deepEqual(feed.lines, [["admitted", { jobId: "gh-d1-r1", kind: "github", trigger: 4, target: { repo: "github:acme/web", type: "issue", number: 42 }, recoveryOf: null }]]);
});

test("a verified delivery the filter drops writes a dropped line with its reason, forge and item; the bot's own carries self", async () => {
	const queue = { add: async () => assert.fail("nothing is queued") };
	const feed = recorder();
	const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {}, lifecycleFeed: feed });
	assert.equal((await deliver(handler, { delivery: "d3", payload: labeled(7, ["unrelated"]) })).statusCode, 204);
	assert.equal((await deliver(handler, { delivery: "d4", payload: labeled(8, ["pi:frontend"], SELF_ID) })).statusCode, 204);
	assert.deepEqual(feed.lines, [
		["dropped", { reason: "no-allowlisted-label", forge: "github", target: { repo: "github:acme/web", type: "issue", number: 7 } }],
		["dropped", { reason: "self", forge: "github", target: { repo: "github:acme/web", type: "issue", number: 8 } }],
	]);
});

test("a request whose signature does not verify writes no line at all: an unauthenticated sender cannot write to the host's disk", async () => {
	const queue = { add: async () => assert.fail("nothing is queued") };
	const feed = recorder();
	const handler = makeReceiver({ queue, selfId: SELF_ID, cfg, log: () => {}, lifecycleFeed: feed });
	const res = await deliver(handler, { delivery: "d5", payload: labeled(9), signWith: "not-the-secret" });
	assert.equal(res.statusCode, 401);
	assert.deepEqual(feed.lines, []);
});

test("through the real writer, a drop's reason outside the list is written as other, and every line is ids and codes", async () => {
	const appended = [];
	const fs = { mkdirSync() {}, appendFileSync: (_path, text) => appended.push(JSON.parse(text)) };
	const feed = makeLifecycleFeed({ logsDir: "/logs", writer: "receiver", host: "edge", fs, now: () => Date.UTC(2026, 10, 29, 12) });
	feed.write("dropped", { reason: "a reason no filter gives", forge: "github", target: null });
	const handler = makeReceiver({ queue: { add: async (_n, _d, opts) => ({ id: opts.jobId }) }, selfId: SELF_ID, cfg, log: () => {}, lifecycleFeed: feed });
	await deliver(handler, { delivery: "d6", payload: labeled(10, ["other-label"]) });
	assert.deepEqual(appended.map((l) => [l.event, l.writer, l.host, l.reason]), [["dropped", "receiver", "edge", RECEIVER_DROP_OTHER], ["dropped", "receiver", "edge", "no-allowlisted-label"]]);
});

test("the feed is optional: a receiver wired with none answers exactly as before", async () => {
	const handler = makeReceiver({ queue: { add: async (_n, _d, opts) => ({ id: opts.jobId }) }, selfId: SELF_ID, cfg, log: () => {} });
	assert.equal((await deliver(handler, { delivery: "d7", payload: labeled(11) })).statusCode, 202);
	assert.equal((await deliver(handler, { delivery: "d8", payload: labeled(12, ["x"]) })).statusCode, 204);
});
