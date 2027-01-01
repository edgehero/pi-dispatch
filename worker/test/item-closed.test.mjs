import assert from "node:assert/strict";
import { test } from "node:test";
import { deferredStartWakeData } from "../src/deferred-start.mjs";
import { ITEM_CLOSE_SKEW_MS, ITEM_CLOSED_REASON, ITEM_OPEN_FRESH_MS, closedSince, isOnItem, itemClosedExempt, itemEverRead, itemSeen, makeItemClosedCheck } from "../src/item-closed.mjs";
import { ASKED_ENDED, askedKey, makeAskTimes } from "../src/ask-time.mjs";
import { applyLookFacts } from "../src/pr-look.mjs";
import { refusalNetText } from "../src/refusal-net.mjs";
import { ISSUE_ACTIONS, PR_CLOSE_ACTIONS } from "../src/triggers.mjs";
import { datedLeaseKey, leaseKey, makeWaitState, satisfiedKey, startNowKey, startNowValue } from "../src/wait-state.mjs";
import { laneOf } from "../src/work-lanes.mjs";
import { emptyWorkRecord, mergeWorkRun, workFactsOf, workRunOf } from "../src/work-record.mjs";
import { withAskTimes } from "./helpers/ask-redis.mjs";
import { deferRecordOf, withDeferRecords } from "./helpers/defer-redis.mjs";

// Issue #1309 part 4 (DES-ITEM-CLOSED-AT-PICKUP): a waiting job whose issue or pull request closed after it was asked for
// is dropped at pickup, free; a job asked for on a closed item, and every job that is no request, starts as before.

let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`closed item tests are REQUIRED here but bullmq could not import.\n${importError}`);
const skip = mod ? false : `bullmq not installed (node ${process.version} < 22.19.0); CI runs these`;

const NOW = Date.UTC(2026, 11, 13, 12);
const MIN = 60_000;
const DAY = 24 * 3600_000;
const QUEUED = NOW - 30 * MIN;
const CLOSED = NOW - 10 * MIN;

const ISSUE = { type: "issue", number: 12 };
const PULL = { type: "pull_request", number: 40 };
const label = { event: "issues", action: "labeled", deliveryId: "d1", matched: { index: 0, type: "label", label: "pi-fix" } };
const comment = { event: "issue_comment", action: "created", deliveryId: "d2", matched: { index: 1, type: "comment", phrase: "/pi" }, comment: { body: "fix this too" } };
const review = { event: "pull_request_review", action: "submitted", deliveryId: "d3", matched: { index: 2, type: "pull_request", action: "review_submitted" }, review: { state: "changes_requested" } };
const job = (over = {}) => ({ kind: "github", repo: "acme/web", target: ISSUE, flow: "fix", trigger: label, ...over });

/** The check over a stored record and a forge that answers `item` (a throw when it is an Error), counting its reads. */
function checker({ record = null, alias = null, storeError = null, item = { state: "open", closedAt: null }, readItem = null, now = () => NOW, readTimeoutMs, asks = null } = {}) {
	const seen = { reads: 0, asked: [], logs: [] };
	const store = {
		aliasOf: async (pr) => { if (storeError) throw storeError; seen.asked.push(pr); return alias; },
		read: async (ref) => { if (storeError) throw storeError; seen.asked.push(ref); return { record }; },
	};
	const redis = withAskTimes({});
	const check = makeItemClosedCheck({
		store, now, asks: asks ?? makeAskTimes({ redis, now }), log: (event, fields) => seen.logs.push({ event, ...fields }), ...(readTimeoutMs !== undefined ? { readTimeoutMs } : {}),
		readItem: readItem ?? (async () => { seen.reads += 1; if (item instanceof Error) throw item; return item; }),
	});
	return { check, seen, redis };
}
const recordOf = (over = {}) => ({ ...emptyWorkRecord("github:acme/web#12", NOW - DAY), type: "issue", lookedAt: NOW - MIN, etags: { item: 'W/"i"' }, itemState: "open", ...over });
const prOf = (over = {}) => ({ number: 40, state: "open", head: "a".repeat(40), closedAt: null, ...over });
const status = (code) => Object.assign(new Error("forge"), { status: code });
const closedItem = { state: "closed", closedAt: CLOSED };
const AT = { askedAt: QUEUED, jobId: "gh-d1" };

test("issue #1309: a close trigger is never asked, on any forge, and every close word a trigger can carry is one", () => {
	for (const [kind, word] of Object.entries(PR_CLOSE_ACTIONS)) assert.equal(itemClosedExempt(job({ kind, target: PULL, trigger: { deliveryId: "d", matched: { index: 0, type: "pull_request", action: word } } })), "close", `${kind}'s close-only pull request rule`);
	// An issue trigger that gains an action other than a close would be exempt by its type alone in the enqueue's own test,
	// and must be judged here: so every action it has today is held to be a close word.
	for (const [kind, words] of Object.entries(ISSUE_ACTIONS)) for (const word of words) assert.equal(itemClosedExempt(job({ kind, trigger: { deliveryId: "d", matched: { index: 0, type: "issue", action: word, number: 12 } } })), "close", `${kind} issue ${word}`);
	assert.equal(itemClosedExempt(job({ target: PULL, trigger: { deliveryId: "d", matched: { index: 0, type: "pull_request", action: "synchronize" } } })), null, "another pull request action is asked");
});

test("issue #1309: a local close listener's job, and every job on no item, is never asked", () => {
	const closeEvent = { kind: "local", folder: "/repo", command: "deploy", localEvent: { key: "acme", generation: 3 }, trigger: { event: "pull_request", action: "closed", matched: { index: 0, type: "pull_request", action: "closed" } }, target: PULL };
	assert.equal(itemClosedExempt(closeEvent), "no-item", "the local close listener");
	assert.equal(itemClosedExempt({ kind: "github", repo: "acme/web", cron: true, flow: "nightly", trigger: { id: "nightly", pattern: "0 2 * * *" } }), "no-item", "a cron run on a repository");
	assert.equal(itemClosedExempt({ kind: "local", folder: "/repo", flow: "nightly", trigger: { id: "nightly" } }), "no-item", "a local cron run");
	assert.equal(itemClosedExempt({ kind: "local", folder: "/repo", roadmap: { project: "web" }, trigger: { id: "plan" } }), "no-item", "a roadmap job");
	assert.equal(itemClosedExempt({ kind: "local", folder: "/repo", watch: { findingId: "f" } }), "no-item", "a watch");
	assert.equal(itemClosedExempt({ kind: "local", purpose: "dispatcher-decision", dispatcherDecision: {} }), "own", "a dispatcher's decision");
	assert.equal(itemClosedExempt({ kind: "local", purpose: "dispatcher-step", workflowStep: {} }), "own", "a workflow's step");
	// An answer's draft keeps the forge and the item its question was asked on, so only its purpose tells it apart.
	assert.equal(itemClosedExempt(job({ purpose: "answer-draft", answerDraft: { runId: "r", ruleId: "x" } })), "own", "an answer draft");
	assert.equal(itemClosedExempt({ kind: "local", purpose: "merge-review", mergeReview: { subject: { kind: "github", repo: "acme/web", target: PULL } } }), "own", "a merge review");
	assert.equal(itemClosedExempt(job({ target: undefined })), "no-item");
	assert.equal(itemClosedExempt(null), "no-item");
});

test("issue #1309: an answer to a run that asked and a run under way are never asked; every request of its own is, a re-run from the console among them", () => {
	const ref = { id: "a".repeat(64), generation: 1 };
	assert.equal(itemClosedExempt(job({ questionContinuation: ref })), "answer", "a question's continuation");
	assert.equal(itemClosedExempt(job({ questionAnswer: ref, trigger: comment })), "answer", "a question's answer");
	assert.equal(itemClosedExempt(job({ approvalRequestId: "req-1", trigger: comment })), "answer", "an approval's resume");
	assert.equal(itemClosedExempt(job({ approvalRequestId: "req-1", trigger: { ...label, deliveryId: "expiry-req-1" } })), "answer", "what goes on after its deadline");
	assert.equal(itemClosedExempt(job({ parkedReply: true, trigger: comment })), "answer", "a reply to a parked run");
	assert.equal(itemClosedExempt(job({ replyReceivedAt: QUEUED, trigger: comment })), "answer", "a reply held while its run was parking");
	assert.equal(itemClosedExempt(job({ trigger: { ...label, deliveryId: "console-0011223344556677" } })), null, "a re-run is asked as any request is: its queue time is when the person asked");
	assert.equal(itemClosedExempt(job({ recoveryOf: "gh-d1" })), "started", "a recovery of a lost run");
	assert.equal(itemClosedExempt(job(), { attemptsMade: 1 }), "started", "a later attempt, a person's Retry among them");
	for (const trigger of [label, comment, review]) assert.equal(itemClosedExempt(job({ trigger, ...(trigger === review ? { target: PULL } : {}) })), null, "a request of its own is asked");
	assert.equal(itemClosedExempt(job({ startedBy: "roadmap-drive", roadmapDrive: { project: "web", roadmap: "0123456789abcdef" }, trigger: { ...label, deliveryId: "roadmap-drive-web-12-1" } })), null, "a run drive started is asked: the item it chose closed");
});

test("issue #1309: a job asked for before the close is dropped, one asked for after it starts, a few seconds of clock apart counting as after", () => {
	const closed = (closedAt, state = "closed") => ({ state, closedAt });
	assert.deepEqual(closedSince({ state: "open", closedAt: null }, { askedAt: QUEUED }), { ok: true });
	assert.deepEqual(closedSince(closed(CLOSED), { askedAt: QUEUED }), { closed: "closed" });
	assert.deepEqual(closedSince(closed(CLOSED, "merged"), { askedAt: QUEUED }), { closed: "merged" }, "a merge is a close");
	assert.deepEqual(closedSince(closed(CLOSED), { askedAt: CLOSED + 1 }), { ok: true }, "a label or comment after the close");
	assert.deepEqual(closedSince(closed(CLOSED), { askedAt: CLOSED - ITEM_CLOSE_SKEW_MS }), { ok: true }, "a receiver a little behind the forge");
	assert.deepEqual(closedSince(closed(CLOSED), { askedAt: CLOSED - ITEM_CLOSE_SKEW_MS - 1 }), { closed: "closed" });
	assert.deepEqual(closedSince({ state: "gone", closedAt: null }, { askedAt: QUEUED }), { closed: "gone" }, "nobody asks on an item that is not there");
	assert.deepEqual(closedSince(closed(CLOSED), {}), { ok: true, unknown: "ask-time" });
});

test("issue #1309: with no close time, a job is dropped only when a look saw the item open after the job was asked for", () => {
	const noTime = { state: "closed", closedAt: null };
	assert.deepEqual(closedSince(noTime, { askedAt: QUEUED, seen: { state: "open", at: QUEUED } }), { closed: "closed" }, "open then, so it closed after the request");
	assert.deepEqual(closedSince(noTime, { askedAt: QUEUED, seen: { state: "open", at: QUEUED - 1 } }), { ok: true, unknown: "close-time" }, "it may have closed before the request");
	assert.deepEqual(closedSince(noTime, { askedAt: QUEUED, seen: { state: "closed", at: NOW } }), { ok: true, unknown: "close-time" });
	assert.deepEqual(closedSince(noTime, { askedAt: QUEUED }), { ok: true, unknown: "close-time" });
});

test("issue #1309: a record answers only for what its last look read, a joined pull request among them, and remembers that a look ever read the item", () => {
	const at = NOW - MIN;
	assert.deepEqual(itemSeen(recordOf(), ISSUE), { state: "open", at });
	assert.equal(itemSeen(recordOf({ lookedAt: null }), ISSUE), null, "a first run's record was never looked at");
	assert.equal(itemSeen(null, ISSUE), null);
	assert.equal(itemSeen(recordOf({ itemState: null }), ISSUE), null);
	assert.deepEqual(itemSeen(recordOf({ pr: prOf({ state: "merged" }) }), PULL), { state: "merged", at }, "the issue's record, for its own pull request");
	assert.deepEqual(itemSeen(recordOf({ type: "pull_request", pr: prOf() }), PULL), { state: "open", at });
	assert.equal(itemSeen(recordOf({ pr: prOf() }), { type: "pull_request", number: 41 }), null, "another pull request");
	assert.equal(itemSeen(recordOf({ pr: prOf(), unreadable: true }), PULL), null, "the last look could not read it");
	assert.equal(itemSeen(recordOf({ type: "pull_request", pr: prOf({ head: null }) }), PULL), null, "a stand-in no look has read yet");
	// The look's own writer: an issue read that failed keeps the old state under a new `lookedAt`, and drops the ETag.
	const failed = applyLookFacts(recordOf(), { etags: {}, unreadable: false }, NOW);
	assert.deepEqual([failed.itemState, failed.lookedAt], ["open", NOW]);
	assert.equal(itemSeen(failed, ISSUE), null, "so it does not answer");
	assert.equal(itemEverRead(failed, ISSUE), true, "and still proves the credential could see the item");
	assert.equal(itemEverRead(recordOf({ pr: prOf(), unreadable: true }), PULL), true);
	for (const [record, target] of [[null, ISSUE], [recordOf({ itemState: null }), ISSUE], [recordOf({ pr: prOf({ head: null }) }), PULL], [recordOf(), PULL]]) assert.equal(itemEverRead(record, target), false);
});

test("issue #1309: a look in the last five minutes may say open and save the read; only the forge's answer now drops a job", async () => {
	let c = checker({ record: recordOf(), item: closedItem });
	assert.deepEqual([await c.check(job(), AT), c.seen.reads, c.seen.asked], [{ ok: true }, 0, ["github:acme/web#12"]], "open a minute ago");
	c = checker({ record: recordOf({ lookedAt: NOW - ITEM_OPEN_FRESH_MS }), item: closedItem });
	assert.deepEqual([await c.check(job(), AT), c.seen.reads], [{ ok: true }, 0], "five minutes exactly is fresh");
	for (const lookedAt of [NOW - ITEM_OPEN_FRESH_MS - 1, NOW + ITEM_OPEN_FRESH_MS + 1]) {
		c = checker({ record: recordOf({ lookedAt }), item: closedItem });
		assert.deepEqual([await c.check(job(), AT), c.seen.reads], [{ closed: "closed" }, 1], "an older look, or one another host's clock put far ahead");
	}
	// Closed a minute ago says the record; opened again since, says the forge.
	c = checker({ record: recordOf({ itemState: "closed", closedAt: CLOSED }) });
	assert.deepEqual([await c.check(job(), AT), c.seen.reads], [{ ok: true }, 1], "reopened inside the five minutes");
	c = checker({ record: recordOf({ itemState: "closed", closedAt: CLOSED }), item: status(502) });
	assert.deepEqual([await c.check(job(), AT), c.seen.reads], [{ ok: true, unknown: "read-failed" }, 1], "and never on the record's word alone");
	c = checker({ item: { state: "merged", closedAt: CLOSED } });
	assert.deepEqual([await c.check(job({ target: PULL }), AT), c.seen.reads, c.seen.logs], [{ closed: "merged" }, 1, []], "a first job has no record; an answer is no doubt");
	// A pull request joined to its issue is looked up on the issue's record.
	c = checker({ alias: "github:acme/web#12", record: recordOf({ pr: prOf() }) });
	assert.deepEqual([await c.check(job({ target: PULL }), AT), c.seen.reads, c.seen.asked], [{ ok: true }, 0, ["github:acme/web#40", "github:acme/web#12"]]);
	// A store that does not answer costs one read, never the answer.
	c = checker({ storeError: new Error("valkey"), item: closedItem });
	assert.deepEqual([await c.check(job(), AT), c.seen.reads], [{ closed: "closed" }, 1]);
});

test("issue #1309: a job handed back every minute has its item read once in five minutes; another job on the item reads it itself, and a newer look that says closed ends the memory", async () => {
	let at = NOW;
	let item = { state: "open", closedAt: null };
	let reads = 0;
	let record = null;
	const asks = makeAskTimes({ redis: withAskTimes({}), now: () => at });
	const check = makeItemClosedCheck({ store: { aliasOf: async () => null, read: async () => ({ record }) }, asks, now: () => at, readItem: async () => (reads += 1, item) });
	for (let minute = 0; minute <= 5; minute++) { at = NOW + minute * MIN; assert.deepEqual(await check(job(), AT), { ok: true }); }
	assert.equal(reads, 1);
	// Another job on the same item a minute after the first read: the first may be what closed it.
	at = NOW + 4 * MIN;
	item = { state: "merged", closedAt: NOW + 3 * MIN };
	assert.deepEqual([await check(job(), { ...AT, jobId: "gh-d2" }), reads], [{ closed: "merged" }, 2]);
	// The first job's own memory stands against an older look, and gives way to a newer one that says closed.
	record = recordOf({ itemState: "closed", closedAt: NOW - MIN, lookedAt: NOW - 1 });
	assert.deepEqual([await check(job(), AT), reads], [{ ok: true }, 2]);
	record = recordOf({ itemState: "closed", closedAt: NOW + 3 * MIN, lookedAt: NOW + 3.5 * MIN });
	assert.deepEqual([await check(job(), AT), reads], [{ closed: "merged" }, 3]);
	// Past five minutes it is read again, and an answer of closed is never remembered.
	record = null;
	at = NOW + 5 * MIN + 1;
	for (const n of [4, 5]) assert.deepEqual([await check(job(), { ...AT, jobId: "gh-d1" }), reads], [{ closed: "merged" }, n]);
	// A pickup that names no job remembers nothing.
	item = { state: "open", closedAt: null };
	for (const n of [6, 7]) assert.deepEqual([await check(job(), { askedAt: QUEUED }), reads], [{ ok: true }, n]);
});

test("issue #1309: 410 is a deleted item; a 404 is one only where a look read the item before, else it starts as a read that failed", async () => {
	const gone = checker({ item: status(410) });
	assert.deepEqual(await gone.check(job(), AT), { closed: "gone" });
	const unseen = checker({ item: status(404) });
	assert.deepEqual([await unseen.check(job(), AT), unseen.seen.logs], [{ ok: true, unknown: "read-failed" }, [{ event: "item_state_unknown", jobId: "gh-d1", forge: "github", why: "read-failed", status: 404 }]], "a credential that may not see the repository gets the same answer");
	for (const record of [recordOf({ lookedAt: NOW - DAY }), applyLookFacts(recordOf(), { etags: {}, unreadable: true }, NOW)]) {
		const known = checker({ record, item: status(404) });
		assert.deepEqual(await known.check(job(), AT), { closed: "gone" });
	}
});

test("issue #1309: an answer that cannot be had starts the job and says why, with no item, title or value in the line", async () => {
	const line = (why, fields = {}) => [{ event: "item_state_unknown", jobId: "gh-d1", forge: "github", why, ...fields }];
	for (const code of [401, 403, 429, 500, 502]) {
		const c = checker({ item: status(code) });
		assert.deepEqual([await c.check(job(), AT), c.seen.logs], [{ ok: true, unknown: "read-failed" }, line("read-failed", { status: code })]);
	}
	const noHost = checker({ item: new Error("no item reader for this forge") });
	assert.deepEqual([await noHost.check(job(), AT), noHost.seen.logs], [{ ok: true, unknown: "read-failed" }, line("read-failed")]);
	// A forge that never answers holds the pickup for the bound and no longer.
	const hangs = checker({ readItem: () => new Promise(() => {}), readTimeoutMs: 5 });
	assert.deepEqual([await hangs.check(job(), AT), hangs.seen.logs], [{ ok: true, unknown: "read-failed" }, line("read-failed", { timeout: true })]);
	// An Azure DevOps work item's state is null: its closed states are its process template's own words.
	const azure = checker({ item: { state: null, closedAt: null } });
	assert.deepEqual(await azure.check(job({ kind: "azure", repo: "Fabrikam/web" }), AT), { ok: true, unknown: "no-state" });
	assert.deepEqual(azure.seen.logs, [{ event: "item_state_unknown", jobId: "gh-d1", forge: "azure", why: "no-state" }]);
	const noTime = checker({ item: { state: "closed", closedAt: null } });
	assert.deepEqual([await noTime.check(job(), AT), noTime.seen.logs], [{ ok: true, unknown: "close-time" }, line("close-time")]);
	// A stale record is still evidence: a look saw it open after the job was asked for, so it closed after the request.
	const proven = checker({ record: recordOf({ lookedAt: QUEUED + MIN }), item: { state: "closed", closedAt: null } });
	assert.deepEqual(await proven.check(job(), AT), { closed: "closed" });
	// Who joined the job cannot be read, or the drop cannot be written: the job is not dropped.
	const start = async () => { throw new Error("valkey"); };
	for (const asks of [{ start, read: async () => { throw new Error("valkey"); } }, { start, read: async () => ({ raw: "", at: null }), leave: async () => { throw new Error("valkey"); } }]) {
		const c = checker({ asks, item: closedItem });
		assert.deepEqual([await c.check(job(), AT), c.seen.logs], [{ ok: true, unknown: "ask-time" }, line("ask-time")]);
	}
});

test("issue #1309: the latest request that joined a job is the one it is judged by, also when it joins while the job is being dropped", async () => {
	const c = checker({ item: closedItem });
	c.redis.askTimes.set("gh-d1", String(CLOSED + MIN));
	assert.deepEqual([await c.check(job(), AT), c.redis.askTimes.get("gh-d1")], [{ ok: true }, String(CLOSED + MIN)], "asked again after the close");
	c.redis.askTimes.set("gh-d1", String(CLOSED - MIN));
	assert.deepEqual([await c.check(job(), AT), c.redis.askTimes.get("gh-d1")], [{ closed: "closed" }, ASKED_ENDED], "asked again, and still before the close");
	assert.deepEqual(await c.check(job(), AT), { closed: "closed" }, "and a job whose key says so already ends again");
	// The join lands between the read and the drop.
	const redis = withAskTimes({});
	const asks = makeAskTimes({ redis, now: () => NOW });
	let raced = false;
	const racing = checker({ item: closedItem, asks: { start: asks.start, read: asks.read, leave: async (id, raw) => { if (!raced) { raced = true; redis.askTimes.set(id, String(CLOSED + MIN)); } return asks.leave(id, raw); } } });
	assert.deepEqual([await racing.check(job(), AT), redis.askTimes.get("gh-d1")], [{ ok: true }, String(CLOSED + MIN)]);
	// Requests that keep arriving end in a start, never in a loop.
	const never = checker({ item: closedItem, asks: { start: async () => {}, read: async () => ({ raw: "", at: null }), leave: async () => false } });
	assert.deepEqual(await never.check(job(), AT), { ok: true, unknown: "ask-time" });
});

test("issue #1309: a job that starts takes back an `ended` of its own, left by a drop or a join whose answer was lost, on every way to a start", async () => {
	const redis = withAskTimes({});
	const asks = makeAskTimes({ redis, now: () => NOW });
	const lost = checker({ item: closedItem, asks: { ...asks, leave: async (...args) => { await asks.leave(...args); throw new Error("the answer was lost"); } } });
	assert.deepEqual([await lost.check(job(), AT), redis.askTimes.has("gh-d1")], [{ ok: true, unknown: "ask-time" }, false], "the drop ran, its answer did not arrive");
	const starts = [
		["an open item", checker({ asks }), job(), AT],
		["a fresh look", checker({ asks, record: recordOf() }), job(), AT],
		["a failed read", checker({ asks, item: status(502) }), job(), AT],
		["a close trigger", checker({ asks, item: closedItem }), job({ trigger: { deliveryId: "d", matched: { index: 0, type: "issue", action: "closed" } } }), AT],
		["a later attempt", checker({ asks, item: closedItem }), job(), { ...AT, attemptsMade: 1 }],
		["an answer only the processor knows", checker({ asks, item: closedItem }), job({ trigger: comment }), { ...AT, answers: true }],
	];
	for (const [what, c, data, facts] of starts) {
		redis.askTimes.set("gh-d1", ASKED_ENDED);
		assert.equal((await c.check(data, facts)).ok, true, what);
		assert.equal(redis.askTimes.has("gh-d1"), false, what);
	}
	redis.askTimes.set("gh-d1", String(CLOSED + MIN));
	await checker({ asks }).check(job(), AT);
	assert.equal(redis.askTimes.get("gh-d1"), String(CLOSED + MIN), "a time a request left stays");
});

test("issue #1309: an exempt job costs no read", async () => {
	const c = checker({ record: recordOf({ itemState: "closed", closedAt: CLOSED }), item: closedItem });
	for (const data of [job({ trigger: { deliveryId: "d", matched: { index: 0, type: "issue", action: "closed", number: 12 } } }), job({ questionContinuation: { id: "a", generation: 1 } })]) assert.deepEqual(await c.check(data, AT), { ok: true });
	assert.deepEqual([c.seen.reads, c.seen.asked], [0, []]);
	assert.deepEqual([isOnItem(job()), isOnItem({ ...job(), cron: true }), isOnItem({ kind: "local" })], [true, false, false]);
});

// ---- through the real pickup ---------------------------------------------------------------------------------------------

function fakeRedis() {
	const store = new Map();
	const hashes = new Map();
	const sets = new Map();
	const r = { incrCalls: 0 };
	const hash = (k) => (hashes.has(k) ? hashes.get(k) : (hashes.set(k, new Map()), hashes.get(k)));
	r.incr = async () => (r.incrCalls++, 1);
	r.decr = async () => 0;
	r.expire = async () => {};
	r.pexpire = async () => 1;
	r.pttl = async () => -1;
	r.hsetnx = async (k, f, v) => (hash(k).has(f) ? 0 : (hash(k).set(f, v), 1));
	r.hset = async (k, ...kv) => { for (let i = 0; i < kv.length; i += 2) hash(k).set(kv[i], kv[i + 1]); return 1; };
	r.hget = async (k, f) => hashes.get(k)?.get(f) ?? null;
	r.hgetall = async (k) => Object.fromEntries(hashes.get(k) ?? []);
	r.hdel = async (k, f) => (hashes.get(k)?.delete(f), 1);
	r.hincrby = async (k, f, by) => { const next = (Number(hash(k).get(f)) || 0) + by; hash(k).set(f, String(next)); return next; };
	r.sadd = async (k, v) => (sets.set(k, (sets.get(k) ?? new Set()).add(v)), 1);
	r.srem = async (k, v) => (sets.get(k)?.delete(v), 1);
	r.del = async (k) => (store.delete(k), hashes.delete(k), 1);
	r.get = async (k) => store.get(k) ?? null;
	r.set = async (k, v, ...opts) => (opts.includes("NX") && store.has(k) ? null : (store.set(k, v), "OK"));
	return withDeferRecords(r);
}

/** A worker's real pickup over an item the test opens and closes (`forge.item`), recording everything that costs. */
function pickup({ deps = {}, options = {} } = {}) {
	const clock = { at: NOW };
	const forge = { item: { state: "open", closedAt: null, labels: [], title: "t", body: "b" }, reads: 0 };
	const seen = { ops: [], records: [], logs: [], comments: [], released: 0 };
	const redis = fakeRedis();
	const readItem = async () => (forge.reads++, forge.item);
	const log = (event, fields) => seen.logs.push({ event, ...fields });
	const processor = mod.makeProcessor({
		cancelJob: () => {}, stopContainer: () => {}, redis, now: () => clock.at,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		recordRun: (r) => seen.records.push(r), timeoutMs: 100_000, waitState: makeWaitState({ redis, now: () => clock.at }),
		...options,
		deps: {
			now: new Date(NOW), readItem, checkItemClosed: makeItemClosedCheck({ asks: makeAskTimes({ redis, now: () => clock.at }), readItem, now: () => clock.at, log }),
			checkProviderCredential: () => (seen.ops.push("credential"), { ok: true }),
			mintToken: async () => (seen.ops.push("mint"), "tok"),
			isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => (seen.ops.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async () => (seen.ops.push("container"), { code: 0, aborted: false, turns: 3 }),
			cleanup: async () => {}, comment: async (_j, text) => seen.comments.push(text), log, isJobLive: async () => true,
			...deps,
		},
	});
	return { clock, forge, seen, redis, pick: (j) => processor(j, "the-token", new AbortController().signal) };
}
function queued(data, over = {}) {
	const moves = [];
	return { id: "gh-d1", name: data.kind, data, attemptsMade: 0, opts: { attempts: 2 }, deduplicationId: "acme/web#12:fix", timestamp: QUEUED, queueName: "pi-jobs", moves, moveToDelayed: async (ts) => moves.push(ts), updateData: async (d) => { void d; }, removeDeduplicationKey: async () => ((over.released ?? (() => {}))(), true), ...over };
}
const closeNow = (p, state = "closed", closedAt = CLOSED) => { p.forge.item = { ...p.forge.item, state, closedAt }; };
const isDelayed = (e) => e?.name === "DelayedError";

test("issue #1309: a queued job whose issue closed is refused as item-closed: nothing is checked, minted, cloned, reserved or run, nothing is posted, and its window is free", { skip }, async () => {
	const p = pickup();
	closeNow(p);
	let released = 0;
	const result = await p.pick(queued(job(), { released: () => { released += 1; } }));
	assert.deepEqual([result.outcome, result.reason, result.budgetReserved, result.exitCode, result.tokens], ["policy", ITEM_CLOSED_REASON, false, null, null]);
	assert.deepEqual(p.seen.ops, [], "no credential check, mint, clone or container");
	assert.equal(p.redis.incrCalls, 0, "and no reserve");
	assert.deepEqual(p.seen.comments, [], "the item is closed: nothing is posted on it");
	assert.equal(refusalNetText({ data: job(), result }), null);
	assert.deepEqual(p.seen.records.map((r) => [r.result.outcome, r.result.reason]), [["policy", "item-closed"]], "and it is recorded");
	assert.deepEqual(p.seen.logs.filter((l) => l.event.includes("item")), [{ event: "refused_item_closed", state: "closed" }]);
	assert.equal(released, 1, "a label put back after a reopen is not swallowed against this job");
	const merged = pickup();
	closeNow(merged, "merged");
	assert.equal((await merged.pick(queued(job({ target: PULL, trigger: { ...label, event: "pull_request", matched: { index: 2, type: "pull_request", action: "labeled" } } })))).reason, "item-closed", "a merged pull request");
});

test("issue #1309: an open item starts, and so does what was asked on the closed one after its close: a comment, a review, a label", { skip }, async () => {
	const open = pickup();
	assert.equal((await open.pick(queued(job()))).outcome, "completed");
	assert.deepEqual([open.forge.reads, open.seen.ops], [1, ["credential", "mint", "prepare", "container"]], "asked once, before the credential check");
	for (const [what, data] of [["a comment", job({ trigger: comment })], ["a review", job({ target: PULL, trigger: review })], ["a label", job()]]) {
		const p = pickup();
		closeNow(p);
		assert.equal((await p.pick(queued(data, { timestamp: CLOSED + 1000 }))).outcome, "completed", what);
	}
});

test("issue #1309: a check that throws, or is not wired, starts the job", { skip }, async () => {
	for (const checkItemClosed of [async () => { throw new Error("x"); }, undefined]) {
		const p = pickup({ deps: { checkItemClosed } });
		closeNow(p);
		assert.equal((await p.pick(queued(job()))).outcome, "completed");
	}
});

test("issue #1309: a delayed, a dated and a held job meet the close when they are picked up again", { skip }, async (t) => {
	await t.test("delayed by its trigger", async () => {
		const p = pickup();
		const j = queued(job({ waitFor: [{ after: new Date(NOW + DAY).toISOString() }] }));
		await assert.rejects(p.pick(j), isDelayed);
		assert.equal(p.forge.reads, 0, "a hold asks nothing");
		closeNow(p, "closed", NOW + DAY - MIN);
		p.clock.at = NOW + DAY + MIN;
		assert.equal((await p.pick(j)).reason, "item-closed");
		assert.deepEqual(p.seen.ops, []);
	});
	await t.test("dated by a label", async () => {
		const p = pickup();
		const date = "pi:after:2026-12-14";
		p.forge.item.labels = ["pi-fix", date];
		const j = queued(job({ deferredStart: { at: Date.UTC(2026, 11, 14), source: "label", label: date } }));
		await assert.rejects(p.pick(j), isDelayed);
		closeNow(p, "closed", NOW + MIN);
		p.clock.at = Date.UTC(2026, 11, 14) + 1000;
		assert.equal((await p.pick(j)).reason, "item-closed");
		assert.deepEqual([p.seen.ops, p.seen.comments], [[], []]);
	});
	await t.test("held in a pause window", async () => {
		let until = NOW + DAY;
		const p = pickup({ options: { pauseUntil: () => until } });
		const j = queued(job());
		await assert.rejects(p.pick(j), isDelayed);
		closeNow(p, "closed", NOW + MIN);
		until = null;
		p.clock.at = NOW + DAY;
		assert.equal((await p.pick(j)).reason, "item-closed");
	});
});

test("issue #1309: an item that closes while its job runs changes nothing for that job", { skip }, async () => {
	const p = pickup({ deps: { runContainer: async () => { closeNow(p, "closed", NOW); return { code: 0, aborted: false, turns: 3 }; } } });
	assert.equal((await p.pick(queued(job()))).outcome, "completed");
	assert.equal(p.forge.reads, 1, "asked at pickup and never again");
});

test("issue #1309: two jobs wait on one item, the first merges it, and the second is dropped a minute after the item was read open for the first", { skip }, async () => {
	const p = pickup({ deps: { runContainer: async () => { p.seen.ops.push("container"); p.clock.at = NOW + 3 * MIN; closeNow(p, "merged", p.clock.at); return { code: 0, aborted: false, turns: 3 }; } } });
	assert.equal((await p.pick(queued(job(), { id: "gh-a" }))).outcome, "completed");
	p.clock.at = NOW + 4 * MIN;
	assert.equal((await p.pick(queued(job({ flow: "review" }), { id: "gh-b", deduplicationId: "acme/web#12:review" }))).reason, "item-closed");
	assert.deepEqual([p.forge.reads, p.seen.ops.filter((op) => op === "container").length], [2, 1]);
});

test("issue #1309: a re-run, a retry and an approval's decision start on a closed item; notices and merge gate steps end before it", { skip }, async () => {
	const starts = async (j, deps = {}) => {
		const p = pickup({ deps });
		closeNow(p);
		return { result: await p.pick(j), p };
	};
	const rerun = job({ trigger: { ...label, deliveryId: "console-0011223344556677" } });
	assert.equal((await starts(queued(rerun, { timestamp: CLOSED + MIN }))).result.outcome, "completed", "a re-run asked on the closed item");
	assert.equal((await starts(queued(rerun))).result.reason, "item-closed", "a re-run asked before the close and held past it");
	assert.equal((await starts(queued(job(), { attemptsMade: 1 }))).result.outcome, "completed", "a person's Retry comes back as a later attempt");
	const reply = job({ resume: true, trigger: comment });
	assert.equal((await starts(queued(reply), { sessionsDir: "/s", isParked: () => true })).result.outcome, "completed", "a comment with the phrase that answers a parked run");
	assert.equal((await starts(queued(reply), { sessionsDir: "/s" })).result.reason, "item-closed", "the same comment where no run is parked");
	const decided = { before: async () => ({ ok: true, request: { requestId: "r1", sessionKey: "k", resumeJob: {} } }), finish: async () => ({ ok: true }) };
	assert.equal((await starts(queued(reply), { sessionsDir: "/s", approvalRuntime: decided, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "k", resume: true } }) })).result.outcome, "completed", "a decision found at pickup, with no mark on its job");
	const notice = await starts(queued(job({ duplicateOf: "gh-d0", windowEndsAt: NOW })));
	assert.deepEqual([notice.result.reason, notice.p.forge.reads], ["duplicate-request", 0]);
	const wake = await starts(queued(deferredStartWakeData({ kind: "github", repo: "acme/web", target: ISSUE, trigger: { deliveryId: "w" } })));
	assert.deepEqual([wake.result.reason, wake.p.forge.reads], [null, 0]);
	const gate = await starts(queued({ kind: "merge-gate", mergeGate: { step: "check-0", subject: {} } }), { mergeGate: { check: async () => ({ outcome: "waiting" }) } });
	assert.deepEqual([gate.result.mergeGate, gate.p.forge.reads], ["waiting", 0]);
	// Issue #1571: a person's step on a change they were shown is the worker's own work, not a run.
	const steps = [];
	const protectedChanges = { apply: async (ask) => (steps.push(["apply", ask]), { step: "applied" }), takeBack: async (ask) => (steps.push(["take-back", ask]), { refused: "merged" }) };
	const change = async (protectedChange, deps = { protectedChanges }) => { const one = await starts(queued({ kind: "protected-change", protectedChange }), deps); return [one.result.protectedChange, one.result.budgetReserved, one.p.forge.reads]; };
	assert.deepEqual(await change({ step: "apply", requestId: "r", digest: "d", by: "ops" }), ["applied", false, 0]);
	assert.deepEqual(await change({ step: "take-back", requestId: "r", commit: "c", by: "ops" }), ["merged", false, 0]);
	assert.deepEqual(await change({ step: "merge", requestId: "r" }), ["invalid", false, 0]);
	assert.deepEqual(await change({ step: "apply", requestId: "r" }, {}), ["unavailable", false, 0]);
	// Its last try over, the page has to say so: nothing else carries a take back on.
	const gave = [];
	const failing = { apply: async () => { throw new Error("away"); }, takeBack: async () => { throw new Error("away"); }, gaveUp: async (ask) => { gave.push(ask.commit); } };
	for (const [step, attemptsMade] of [["take-back", 4], ["apply", 5], ["take-back", 5]]) await assert.rejects(starts(queued({ kind: "protected-change", protectedChange: { step, requestId: "r", commit: `${step}-${attemptsMade}`, by: "ops" } }, { attemptsMade, opts: { attempts: 6 } }), { protectedChanges: failing }), /away/);
	assert.deepEqual(gave, ["take-back-5"]);
	assert.deepEqual(await change({ step: "apply", requestId: "c", digest: "d", by: "ops" }, { protectedChanges, canaryBusy: async () => true }), ["applied", false, 0], "a canary has the machine to itself, and this starts no container on it");
	assert.deepEqual(steps.splice(2), [["apply", { requestId: "c", digest: "d", by: "ops", watched: false }]]);
	assert.deepEqual(steps, [["apply", { requestId: "r", digest: "d", by: "ops", watched: false }], ["take-back", { requestId: "r", commit: "c", by: "ops" }]]);
	// Issue #1856: the person who pressed sees what its first try, right after the press, came to. A later try, or a press that waited, tells them.
	for (const [timestamp, attemptsMade, watched] of [[NOW, 0, true], [NOW - 59_000, 0, true], [NOW - 60_000, 0, false], [NOW, 1, false]]) {
		await starts(queued({ kind: "protected-change", protectedChange: { step: "apply", requestId: "w", digest: "d", by: "ops" } }, { timestamp, attemptsMade }), { protectedChanges });
		assert.equal(steps.at(-1)[1].watched, watched, `${timestamp - NOW} ${attemptsMade}`);
	}
});

// ---- a request that joined another job (INT-ASK-TIME-KEY) ----------------------------------------------------------------
// Each path the same way: A was asked for before the close and waits; B, asked for after it, ends because A carries both;
// and A then starts. Asked for before the close instead, B changes nothing and A is dropped.

const AFTER = new Date(NOW + DAY).toISOString();
const closesAt = NOW + 60 * MIN;
const idJob = (id, data, over = {}) => queued(data, { id, ...over });
const asked = (p, id) => p.redis.askTimes.get(id) ?? null;
/** Open until `closesAt`, then closed, as the clock says. */
const itemOver = (p) => { const open = p.forge.item; p.forge.item = null; Object.defineProperty(p.forge, "item", { get: () => (p.clock.at < closesAt ? open : { ...open, state: "closed", closedAt: closesAt }) }); };

for (const [when, timestamp, outcome] of [["after the close", closesAt + 10 * MIN, "completed"], ["before the close", closesAt - 10 * MIN, "item-closed"]]) {
	const ends = (result) => result.reason ?? result.outcome;

	test(`issue #1309: a second request ${when}, refused since an older job waits on the same \`after\`: ${outcome}`, { skip }, async () => {
		const p = pickup();
		itemOver(p);
		const a = idJob("gh-a", job({ waitFor: [{ after: AFTER }] }));
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		assert.equal((await p.pick(idJob("gh-b", job({ waitFor: [{ after: AFTER }] }), { timestamp }))).reason, "wait-superseded");
		assert.deepEqual([asked(p, "gh-a"), asked(p, "gh-b")], [String(timestamp), ASKED_ENDED]);
		p.clock.at = NOW + DAY + MIN;
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: a second request ${when}, refused since an older job's check still waits: ${outcome}`, { skip }, async () => {
		let verdict = { verdict: "hold" };
		const p = pickup({ deps: { checkWait: async () => verdict, waitProfileDeclared: () => true } });
		itemOver(p);
		const data = () => job({ waitFor: [{ profile: "jira" }] });
		const a = idJob("gh-a", data());
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		// The holder's lease outlives its next wake by an hour, so it stands while the second request is picked up.
		p.redis.set(leaseKey("acme/web#12:fix#0"), "gh-a");
		assert.equal((await p.pick(idJob("gh-b", data(), { timestamp }))).reason, "wait-superseded");
		assert.equal(asked(p, "gh-a"), String(timestamp));
		verdict = { verdict: "go" };
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: a second request ${when}, refused since an older job's wait just cleared: ${outcome}`, { skip }, async () => {
		const p = pickup();
		itemOver(p);
		p.clock.at = closesAt + 20 * MIN;
		p.redis.set(satisfiedKey("acme/web#12:fix#0"), "gh-a");
		const data = () => job({ waitFor: [{ after: new Date(NOW).toISOString() }] });
		assert.equal((await p.pick(idJob("gh-b", data(), { timestamp }))).reason, "wait-superseded");
		assert.equal(ends(await p.pick(idJob("gh-a", data()))), outcome);
	});

	const date = "pi:after:2026-12-14";
	const at = Date.UTC(2026, 11, 14);
	const datedJob = (id, over = {}) => idJob(id, job({ deferredStart: { at, source: "label", label: date } }), { deduplicationId: `acme/web#12:fix:after:${at}`, ...over });

	test(`issue #1309: the same date asked for again ${when}, a duplicate of the older hold: ${outcome}`, { skip }, async () => {
		const p = pickup();
		p.forge.item.labels = ["pi-fix", date];
		itemOver(p);
		const a = datedJob("gh-a");
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		assert.equal((await p.pick(datedJob("gh-b", { timestamp }))).reason, "deferred-start-duplicate");
		p.clock.at = at + 1000;
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: a dated request made ${when}, joined at its date to an older job still waiting: ${outcome}`, { skip }, async () => {
		const p = pickup({ deps: { liveWindowOwner: async () => "gh-a" } });
		itemOver(p);
		const b = idJob("gh-b", job({ deferredStart: { at, source: "comment" }, trigger: comment }), { timestamp });
		p.clock.at = closesAt + 20 * MIN;
		await assert.rejects(p.pick(b), isDelayed);
		p.clock.at = at + 1000;
		assert.equal((await p.pick(b)).reason, "deferred-start-joined");
		assert.equal(asked(p, "gh-a"), String(timestamp));
		assert.equal(ends(await p.pick(idJob("gh-a", job()))), outcome);
	});

	test(`issue #1309: a job label put on again ${when} while a dated hold waits: ${outcome}`, { skip }, async () => {
		const p = pickup({ deps: { promoteHeld: async () => "promoted" } });
		p.forge.item.labels = ["pi-fix", date];
		itemOver(p);
		const a = datedJob("gh-a");
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		assert.equal((await p.pick(idJob("gh-b", job(), { timestamp }))).reason, "deferred-start-pending");
		p.clock.at = at + 1000;
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: a hold asked for again ${when}, then replaced by a job with a new date: ${outcome}`, { skip }, async () => {
		const p = pickup({ deps: { promoteHeld: async () => "promoted" } });
		const later = at + DAY;
		p.forge.item.labels = ["pi-fix", "pi:after:2026-12-15"];
		itemOver(p);
		const old = datedJob("gh-old");
		await assert.rejects(p.pick(old), isDelayed);
		const a = idJob("gh-a", job({ deferredStart: { at: later, source: "label", label: "pi:after:2026-12-15" } }), { deduplicationId: `acme/web#12:fix:after:${later}` });
		await assert.rejects(p.pick(a), isDelayed);
		// The request came on the old date, whose hold then wakes and ends: what joined it goes on with the new one.
		p.redis.askTimes.set("gh-old", String(timestamp));
		p.clock.at = at + 1000;
		assert.equal((await p.pick(old)).reason, "deferred-start-replaced");
		assert.deepEqual([asked(p, "gh-a"), asked(p, "gh-old")], [String(timestamp), ASKED_ENDED]);
		p.clock.at = later + 1000;
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: Start now pressed ${when}: ${outcome}`, { skip }, async () => {
		const p = pickup();
		p.forge.item.labels = ["pi-fix", date];
		itemOver(p);
		const a = datedJob("gh-a");
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		await p.redis.set(startNowKey("gh-a"), startNowValue({ skip: "date", atMs: timestamp, by: "ops" }));
		assert.equal(ends(await p.pick(a)), outcome);
	});

	test(`issue #1309: Start now pressed ${when}, then held by a named lock for longer than the press is remembered: ${outcome}`, { skip }, async () => {
		let locks = ["deploy"];
		const p = pickup({ options: { findLocks: () => ({ locks }) } });
		p.forge.item.labels = ["pi-fix", date];
		itemOver(p);
		const a = datedJob("gh-a");
		await assert.rejects(p.pick(a), isDelayed);
		p.clock.at = closesAt + 20 * MIN;
		await p.redis.set(startNowKey("gh-a"), startNowValue({ skip: "date", atMs: timestamp, by: "ops" }));
		await assert.rejects(p.pick(a), isDelayed);
		assert.equal(asked(p, "gh-a"), String(timestamp), "the press is on the job itself");
		await p.redis.del(startNowKey("gh-a"));
		locks = [];
		p.clock.at = at + DAY + 1000;
		assert.equal(ends(await p.pick(a)), outcome);
	});
}

test("issue #1309: a request that meets a job already ending, or a Valkey that does not answer, is asked again and never lost", { skip }, async (t) => {
	const superseded = (p, over = {}) => idJob("gh-b", job({ waitFor: [{ after: AFTER }] }), { timestamp: closesAt + 10 * MIN, ...over });
	await t.test("the older job is ending without starting", async () => {
		const p = pickup();
		await p.redis.set(leaseKey("acme/web#12:fix#0"), "gh-a");
		p.redis.askTimes.set("gh-a", ASKED_ENDED);
		const b = superseded(p);
		await assert.rejects(p.pick(b), isDelayed);
		assert.deepEqual([b.moves, deferRecordOf(p.redis, "gh-b").why, p.seen.records.length, asked(p, "gh-b")], [[NOW + mod.SUPERSEDE_RECHECK_MS], "wait-supersede", 0, null]);
		// The older job is gone by then, and the request holds for itself.
		await p.redis.del(leaseKey("acme/web#12:fix#0"));
		await assert.rejects(p.pick(b), isDelayed);
		assert.equal(b.moves.at(-1), NOW + DAY);
	});
	await t.test("the time could not be written", async () => {
		const p = pickup();
		await p.redis.set(leaseKey("acme/web#12:fix#0"), "gh-a");
		p.redis.eval = async () => { throw Object.assign(new Error("down"), { code: "ECONNREFUSED" }); };
		await assert.rejects(p.pick(superseded(p)), isDelayed);
		assert.equal(p.seen.records.length, 0);
		assert.deepEqual(p.seen.logs.filter((l) => l.event === "ask_time_unwritten"), [{ event: "ask_time_unwritten", jobId: "gh-b", code: "ECONNREFUSED" }]);
	});
	await t.test("a dated duplicate of a hold that is ending", async () => {
		const p = pickup();
		const at = Date.UTC(2026, 11, 14);
		await p.redis.set(datedLeaseKey("acme/web#12:fix#0"), `${at} pi-jobs gh-a`);
		p.redis.askTimes.set("gh-a", ASKED_ENDED);
		const b = idJob("gh-b", job({ deferredStart: { at, source: "comment" }, trigger: { ...comment, matched: { index: 0, type: "comment" } } }));
		await assert.rejects(p.pick(b), isDelayed);
		assert.deepEqual([b.moves, p.seen.records.length], [[NOW + mod.SUPERSEDE_RECHECK_MS], 0]);
	});
});

test("issue #1309: a dropped job takes back its own satisfied mark, so a label after a reopen is not refused against it", { skip }, async () => {
	const p = pickup();
	const key = satisfiedKey("acme/web#12:fix#0");
	const data = () => job({ waitFor: [{ after: new Date(NOW + MIN).toISOString() }] });
	const a = idJob("gh-a", data());
	await assert.rejects(p.pick(a), isDelayed);
	closeNow(p, "closed", NOW + 30_000);
	p.clock.at = NOW + 2 * MIN;
	assert.equal((await p.pick(a)).reason, "item-closed");
	assert.equal(await p.redis.get(key), null);
	closeNow(p, "open", null);
	assert.equal((await p.pick(idJob("gh-b", data(), { timestamp: NOW + 2 * MIN }))).outcome, "completed");
	// Only its own: another job's mark stands.
	await p.redis.set(key, "gh-other");
	await makeWaitState({ redis: p.redis }).clearSatisfied("gh-a", { dedupId: "acme/web#12:fix#0" });
	assert.equal(await p.redis.get(key), "gh-other");
	assert.equal(askedKey("gh-a"), "wait:asked:gh-a");
});

test("issue #1309: a dropped job leaves In line: its run is on the record, and the item is Done once the look reads the close", () => {
	const record = { outcome: "policy", reason: ITEM_CLOSED_REASON, flow: "fix", triggerIndex: 0, endedAt: new Date(NOW).toISOString(), attempt: 1, jobId: "gh-d1", tokens: null };
	const fact = workRunOf({ job: { data: job() }, record, final: true, runId: "gh-d1", project: "web" });
	const noted = mergeWorkRun({ ...emptyWorkRecord(fact.item, NOW), type: fact.type }, fact, NOW);
	assert.deepEqual([noted.runs[0].reason, noted.runs[0].settledMicros, noted.runs[0].final], ["item-closed", 0, true]);
	assert.equal(laneOf(workFactsOf(noted), { queued: true }, NOW).lane, "line", "while it waited");
	assert.equal(laneOf(workFactsOf(noted), {}, NOW), null, "picked up and dropped: nothing waits, so it is in no lane");
	const looked = applyLookFacts(noted, { itemState: "closed", closedAt: CLOSED, etags: {} }, NOW);
	assert.deepEqual(laneOf(workFactsOf(looked), {}, NOW), { lane: "done", since: CLOSED });
});
