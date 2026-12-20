import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { askerRunDigest, entryQuestionDigest } from "@edgehero/pi-dispatch/pickup-file-gates";
import { parseTriggers, TRIGGERS_FILE_VERSION } from "@edgehero/pi-dispatch/triggers";
import { countOpenQuestions, readTriggerSkew } from "../src/read-model.mjs";

/**
 * Issue #1140: the trigger skew read asks the worker's question check between the pool check and the skew check, as the
 * worker's pickup does. A continuation whose asker the file changed is named `question-policy-changed`; an answer the
 * question check binds ends there and is no row, whatever a later check would say; a question job the store cannot say
 * anything of makes the read incomplete. And the read only reads: a live-Valkey run leaves every key as it found it.
 */

const AT = Date.UTC(2026, 10, 29, 12);
const POOL = ["openai/gpt-a", "google/gemini-b"];
const ASKER = { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review", awaitInput: true } };
const COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } };
const POOLED_ASKER = { on: { type: "pull_request", action: ["reopened"] }, run: { kind: "github", flow: "plan", awaitInput: true, models: [...POOL], modelSelection: { strategy: "random", candidates: [...POOL] } } };
const LIVE = [ASKER, COMMENT, POOLED_ASKER];
const LIVE_DIGEST = entryQuestionDigest(ASKER);
const withRun = (index, run) => LIVE.map((entry, i) => (i === index ? { ...entry, run: { ...entry.run, ...run } } : entry));
const fileFs = (triggers) => ({ readFileSync: () => JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }) });

const QID = "a".repeat(64);
const CONTINUATION_ID = "gh-question-aaaaaaaaaaaa-1";
const record = (over = {}) => ({ id: QID, state: "answered", mode: "fresh", options: "approve-decline", generation: 1, askedAt: AT, openedAt: AT, triggerIndex: 0, configDigest: LIVE_DIGEST, answer: { decisionId: "gh-c-answer", continuation: CONTINUATION_ID }, ...over });
/** A question store's three reads over `records` by id, and an item's open ones (`open`). */
const storeOf = ({ records = {}, open = [] } = {}) => ({
  read: async (id) => (records[id] === undefined ? { ok: true, record: null } : records[id]?.newer ? { ok: true, newer: true, record: null } : { ok: true, record: records[id] }),
  answeredBy: async () => ({ ok: true, record: null }),
  openOnItem: async () => ({ ok: true, records: open }),
});
const continuation = (over = {}) => ({ kind: "github", repo: "acme/web", target: { type: "pull_request", number: 7 }, flow: "review", awaitInput: true, trigger: { deliveryId: "question-aaaaaaaaaaaa-1", matched: { index: 0, type: "pull_request" } }, questionContinuation: { id: QID, generation: 1 }, body: "PRIVATE BODY", ...over });
const reply = (body = "@pi /approve") => ({ kind: "github", repo: "acme/web", target: { type: "pull_request", number: 7 }, flow: "fix", trigger: { event: "issue_comment", deliveryId: "c-1", sender: { id: 42 }, matched: { index: 1, type: "comment", phrase: "@pi" }, comment: { body } } });
/** One read of `jobs` (`{ [jobId]: { data, timestamp? } }`) as jobs in line of trigger `index`. */
const read = (fs, jobs, { index = 0, ...opts } = {}) => readTriggerSkew({ index, waiting: { rows: Object.keys(jobs).map((jobId) => ({ queue: "pi-jobs", jobId })) }, triggersPath: "/t", fs, allowedModels: null, lookupJob: async (_q, id) => jobs[id], ...opts });

test("a continuation whose asker's flow the file changed is named by the question check's reason, and nothing else of it leaves the read", async () => {
  const store = storeOf({ records: { [QID]: record() } });
  const changed = await read(fileFs(withRun(0, { flow: "triage" })), { [CONTINUATION_ID]: { data: continuation(), timestamp: AT + 1 } }, { questionStore: store });
  // Queued under the flow the file no longer holds: not this entry's as it stands (issue #1359 row 4), so a Delete keeps it.
  assert.deepEqual(changed, { rows: [{ jobId: CONTINUATION_ID, queue: "pi-jobs", reason: "question-policy-changed" }], queued: [{ jobId: CONTINUATION_ID, queue: "pi-jobs", own: false }], incomplete: false });
  assert.doesNotMatch(JSON.stringify(changed), /PRIVATE|review|triage/);
  // The control: the file as it stands keeps the asker, so the continuation claims its record and runs.
  assert.deepEqual((await read(fileFs(LIVE), { [CONTINUATION_ID]: { data: continuation() } }, { questionStore: store })).rows, []);
  // A record the operator or an earlier change already withdrew for its policy is refused so under any file.
  const withdrawn = storeOf({ records: { [QID]: record({ state: "withdrawn", closed: { cause: "policy", at: AT } }) } });
  assert.deepEqual((await read(fileFs(LIVE), { [CONTINUATION_ID]: { data: continuation() } }, { questionStore: withdrawn })).rows, [{ jobId: CONTINUATION_ID, queue: "pi-jobs", reason: "question-policy-changed" }]);
});

test("the queue job's id names the continuation, as the worker passes it: under another id the record is not its own, and the worker ends it superseded", async () => {
  const store = storeOf({ records: { [QID]: record() } });
  const fs = fileFs(withRun(0, { flow: "triage" }));
  const got = await read(fs, { "gh-not-the-continuation": { data: continuation() } }, { questionStore: store });
  assert.deepEqual([got.rows, got.queued.length, got.incomplete], [[], 1, false]);
});

test("an answer the question check binds ends there: never named trigger-skew for a field the edit adds, and it binds only what opened before it was queued", async () => {
  const open = [record({ state: "open", answer: undefined, openedAt: AT })];
  const fs = fileFs(withRun(1, { maxCostUsd: 2 }));
  const answer = await read(fs, { "gh-c-1": { data: reply(), timestamp: AT + 60_000 } }, { index: 1, questionStore: storeOf({ open }) });
  assert.deepEqual(answer, { rows: [], queued: [{ jobId: "gh-c-1", queue: "pi-jobs" }], incomplete: false });
  // Queued before the question opened, the same comment answers nothing, runs as a comment would, and the skew check names it.
  const early = await read(fs, { "gh-c-1": { data: reply(), timestamp: AT - 60_000 } }, { index: 1, questionStore: storeOf({ open }) });
  assert.deepEqual(early.rows, [{ jobId: "gh-c-1", queue: "pi-jobs", field: "maxCostUsd" }]);
  // So is a comment that decides nothing on an approve-or-decline question.
  const other = await read(fs, { "gh-c-1": { data: reply("@pi also fix the typo"), timestamp: AT + 60_000 } }, { index: 1, questionStore: storeOf({ open }) });
  assert.deepEqual(other.rows, [{ jobId: "gh-c-1", queue: "pi-jobs", field: "maxCostUsd" }]);
});

test("a question job nothing can be said of names no job and makes the read incomplete: no store, a store that does not answer, a newer record", async () => {
  const fs = fileFs(withRun(0, { flow: "triage" }));
  const jobs = { [CONTINUATION_ID]: { data: continuation() } };
  for (const [label, questionStore] of [["no store", null], ["no answer", { read: async () => ({ error: "ECONNRESET" }), answeredBy: async () => ({ error: "ECONNRESET" }), openOnItem: async () => ({ error: "ECONNRESET" }) }], ["newer", storeOf({ records: { [QID]: { newer: true } } })], ["hung", { read: () => new Promise(() => {}), answeredBy: () => new Promise(() => {}), openOnItem: () => new Promise(() => {}) }]]) {
    // The read's own bound is an unref'd timer, as a console's is: this one holds the test's event loop open past it.
    const open = setTimeout(() => {}, 1000);
    const got = await read(fs, jobs, { questionStore, timeoutMs: 50 });
    clearTimeout(open);
    assert.deepEqual([got.rows, got.queued.length, got.incomplete], [[], 1, true], label);
  }
});

test("a console answer names its question and no trigger, so it is no trigger's job in line", async () => {
  const answer = { ...reply(), trigger: { deliveryId: "console-1", comment: { body: "/approve" } }, questionAnswer: { id: QID, generation: 1 }, console: { by: "ops" } };
  assert.deepEqual(await read(fileFs(LIVE), { "gh-console-1": { data: answer } }, { questionStore: storeOf() }), { rows: [], queued: [], incomplete: false });
});

test("a pooled continuation whose asker's pool and flow both changed is named once, by the pool check the model selection asks first", async () => {
  const pooled = continuation({ flow: "plan", models: [...POOL], modelSelection: { strategy: "random", candidates: [...POOL] }, trigger: { deliveryId: "question-aaaaaaaaaaaa-1", matched: { index: 2, type: "pull_request" } } });
  const store = storeOf({ records: { [QID]: record({ triggerIndex: 2, configDigest: entryQuestionDigest(POOLED_ASKER) }) } });
  const fs = fileFs(withRun(2, { flow: "triage", modelSelection: { strategy: "random", candidates: [POOL[0]] } }));
  assert.deepEqual((await read(fs, { [CONTINUATION_ID]: { data: pooled } }, { index: 2, questionStore: store })).rows, [{ jobId: CONTINUATION_ID, queue: "pi-jobs", reason: "model-selection-policy-changed" }]);
  // The asker stops asking and keeps its pool: the question check's reason.
  const unasked = fileFs(LIVE.map((entry, i) => (i === 2 ? { ...entry, run: { ...entry.run, awaitInput: undefined } } : entry)));
  assert.deepEqual((await read(unasked, { [CONTINUATION_ID]: { data: pooled } }, { index: 2, questionStore: store })).rows, [{ jobId: CONTINUATION_ID, queue: "pi-jobs", reason: "question-policy-changed" }]);
});

/** A store's `openIds` and `readMany` over `records`, the index holding `total`. */
// The skills' open index holds `records`; the residents' own index (issue #1166) none.
const indexOf = (records, total = records.length) => ({ async zrevrange(key, start, stop) { return key.endsWith("open:resident") ? [] : records.slice(start, stop + 1).map((r) => r.id); }, async zcard(key) { return key.endsWith("open:resident") ? 0 : total; }, async mget(...keys) { return keys.map((key) => JSON.stringify(records.find((r) => key.endsWith(r.id)) ?? null)); }, async get() { return null; } });
const stored = (n, over = {}) => ({ version: 1, id: String(n).padStart(64, "0"), state: "open", mode: "fresh", kind: "github", repo: "acme/web", target: { type: "pull_request", number: n }, flow: "review", key: "owner-decision", cue: "owner-decision", options: "approve-decline", generation: 1, askCount: 1, askedRunId: `gh-ask-${n}`, askedAt: AT, expiresAt: AT + 1, runs: [], text: "Q?", triggerIndex: 0, configDigest: LIVE_DIGEST, continueJobJson: "{}", ...over });

test("the open questions a digest covers are counted by trigger and digest, a cut index is a floor, and a read that fails is never a count of none", async () => {
  const records = [stored(1), stored(2), stored(3, { triggerIndex: 1 }), stored(4, { configDigest: "b".repeat(64) }), stored(5, { state: "answered" })];
  assert.deepEqual(await countOpenQuestions({ redis: indexOf(records), index: 0, configDigest: LIVE_DIGEST }), { count: 2, complete: true });
  assert.deepEqual(await countOpenQuestions({ redis: indexOf(records, 250), index: 0, configDigest: LIVE_DIGEST }), { count: 2, complete: false }, "the index holds more than the read took");
  assert.deepEqual(await countOpenQuestions({ redis: indexOf([...records, { id: "9".repeat(64), version: 99 }]), index: 0, configDigest: LIVE_DIGEST }), { count: 2, complete: false }, "a newer release's record is not counted as none");
  assert.deepEqual(await countOpenQuestions({ redis: indexOf([...records, { id: "8".repeat(64), version: 1 }]), index: 0, configDigest: LIVE_DIGEST }), { unreachable: true }, "a record this build cannot read");
  assert.deepEqual(await countOpenQuestions({ redis: { ...indexOf(records), async zrevrange() { throw new Error("ECONNRESET"); } }, index: 0, configDigest: LIVE_DIGEST }), { unreachable: true });
  assert.deepEqual(await countOpenQuestions({ redis: indexOf(records), index: 0, configDigest: null }), { unreachable: true });
  // Issue #1470: with the file's entries a question is its rule's wherever that stands, and never that of one that took its place.
  const asks = (over = {}) => ({ on: { type: "pull_request", action: ["opened"], ...over }, run: { kind: "github", flow: "review", awaitInput: true } });
  const matched = { index: 0, type: "pull_request", action: "opened" };
  const told = [stored(6, { askedRunId: "gh-ask", asker: { flow: "review", matched, run: askerRunDigest(asks()), askedRunId: "gh-ask" } })];
  const count = (index, ...entries) => countOpenQuestions({ redis: indexOf(told), index, configDigest: LIVE_DIGEST, entries });
  const other = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } };
  assert.deepEqual([(await count(0, asks())).count, (await count(0, other, asks())).count, (await count(1, other, asks())).count, (await count(0, asks({ action: ["synchronize"] }))).count], [1, 0, 1, 0]);
  // Issue #1359: and of one that is switched off, as the loader answers it, so an edit of it says what it withdraws.
  const load = (...triggers) => parseTriggers(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }), "/t");
  assert.equal((await count(1, ...load(other, { ...asks(), off: true }))).count, 1);
  // Beside its replacement it keeps its own question, and the replacement has none.
  const dearer = { ...asks(), run: { ...asks().run, maxCostUsd: "80" } };
  assert.deepEqual([(await count(0, ...load(dearer, { ...asks(), off: true }))).count, (await count(1, ...load(dearer, { ...asks(), off: true }))).count], [0, 1]);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("trigger skew question tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the read-only proof needs real Valkey";

test("the skew read and the open-question count only read: every key of the store, its bytes and its expiry, are as they were", { skip }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { makeQuestionStore } = await import("@edgehero/pi-dispatch/question-record");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const prefix = `run:question-readonly-${randomBytes(6).toString("hex")}:`;
  const keysNow = async () => {
    const found = [];
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}*`, "COUNT", 500);
      found.push(...keys);
      cursor = next;
    } while (cursor !== "0");
    return found.sort();
  };
  const snapshot = async () => Promise.all((await keysNow()).map(async (key) => [key, (await redis.dumpBuffer(key))?.toString("hex"), await redis.call("PEXPIRETIME", key), Math.sign(await redis.pttl(key))]));
  try {
    const store = makeQuestionStore({ redis, now: () => AT, prefix });
    const repo = `acme/readonly-${randomBytes(4).toString("hex")}`;
    const ask = async (number, options = "approve-decline") => {
      const got = await store.publish({ kind: "github", repo, target: { type: "pull_request", number }, flow: "review", key: "owner-decision", cue: options === "free-text" ? "information" : "owner-decision", options, mode: "fresh", runId: `gh-ask-${number}`, at: AT, text: "Q?", triggerIndex: 0, configDigest: LIVE_DIGEST, continueJob: { kind: "github" }, queue: "pi-jobs" });
      assert.ok(got.ok, JSON.stringify(got));
      return got.record;
    };
    const asked = await ask(7);
    const answered = await store.answer({ id: asked.id, generation: 1, decisionId: "gh-c-answer", actor: { kind: "forge", id: "x" }, decision: "approved", text: "/approve", continuation: CONTINUATION_ID });
    assert.ok(answered.ok, JSON.stringify(answered));
    await ask(8, "free-text");
    await ask(9);
    const before = await snapshot();
    assert.ok(before.length >= 5, JSON.stringify(before.map(([key]) => key)));
    const jobs = {
      [CONTINUATION_ID]: { data: continuation({ repo, questionContinuation: { id: asked.id, generation: 1 } }), timestamp: AT + 1 },
      "gh-c-8": { data: { ...reply("@pi use the staging bucket"), repo, target: { type: "pull_request", number: 8 }, trigger: { ...reply("@pi use the staging bucket").trigger, deliveryId: "c-8" } }, timestamp: AT + 60_000 },
      "gh-c-9": { data: { ...reply("@pi also fix the typo"), repo, target: { type: "pull_request", number: 9 }, trigger: { ...reply("@pi also fix the typo").trigger, deliveryId: "c-9" } }, timestamp: AT + 60_000 },
    };
    const fs = fileFs(withRun(0, { flow: "triage" }));
    const asker = await read(fs, jobs, { questionStore: store });
    assert.deepEqual(asker.rows, [{ jobId: CONTINUATION_ID, queue: "pi-jobs", reason: "question-policy-changed" }], "the continuation, whose record the worker would withdraw");
    const commenter = await read(fileFs(withRun(1, { maxCostUsd: 2 })), jobs, { index: 1, questionStore: store });
    assert.deepEqual(commenter.rows, [{ jobId: "gh-c-9", queue: "pi-jobs", field: "maxCostUsd" }], "the answer is bound, the comment that decides nothing is refused");
    assert.deepEqual(await countOpenQuestions({ redis, index: 0, configDigest: LIVE_DIGEST, prefix }), { count: 2, complete: true });
    assert.deepEqual(await snapshot(), before);
  } finally {
    const keys = await keysNow();
    if (keys.length) await redis.del(...keys);
    await redis.quit();
  }
});
