// What a start that goes on with a run holds, where that run was paid by the credit a plan includes (issue #1606): its limit of that credit,
// and nothing in a dollar window. Never a guess: a login pin nobody can read leaves the reserve unknown, not zero and not the cap.
import assert from "node:assert/strict";
import { test } from "node:test";
import { loginPinKey, writeLoginPin } from "@edgehero/pi-dispatch/login-pins";
import { reserveLine } from "@edgehero/pi-dispatch/console-client";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { readCreditLogins } from "../src/console/job-data.mjs";
import { reserveText } from "../src/console/reserve-words.mjs";
import { planQuestionAnswer, planTodoReport } from "../src/job-actions.mjs";

const store = () => { const held = new Map(); return { held, on() {}, disconnect() {}, async get(key) { return held.get(key) ?? null; }, async set(key, value) { held.set(key, value); }, async hgetall() { return {}; }, async smembers() { return []; }, async eval() { throw new Error("no write"); } }; };
const pin = (redis, runId, payers, more = {}) => writeLoginPin(redis, { runId, queuedAt: 1000, logins: { anthropic: "claude-own" }, why: { anthropic: "automation" }, chosen: {}, host: "mini1", payers, ...more });
const CREDIT = { slots: 1, dollarsMicros: 0, capMicros: 5_000_000, zeroRated: false, onCredit: "claude-own" };

test("the credit logins of a list of runs: the login where one paid, none where the plan or a key did, and not read where nobody knows", async () => {
  const redis = store();
  await pin(redis, "gh-credit", { anthropic: "credit" }, { ran: true });
  await pin(redis, "gh-plan", { anthropic: "plan" });
  await pin(redis, "gh-before", null);
  redis.held.set(loginPinKey("gh-broken"), "{");
  redis.held.set(loginPinKey("gh-newer"), JSON.stringify({ v: 2 }));
  const read = (runs, over = {}) => readCreditLogins({ url: "redis://unit", runs, redisFn: () => redis, ...over });
  const got = await read(["gh-credit", "gh-plan", "gh-before", "gh-broken", "gh-newer", "gh-none"].map((runId) => ({ runId, queuedAt: 1000 })));
  assert.deepEqual([...got.values()], [{ login: "claude-own" }, null, null, { unread: true }, { unread: true }, null]);
  assert.equal((await read([{ runId: "gh-credit", queuedAt: 2000 }])).get("gh-credit"), null, "a pin of another job of that id is none of its");
  const down = { on() {}, disconnect() {}, get: async () => { throw new Error("down"); } };
  assert.deepEqual([...(await read([{ runId: "a" }], { redisFn: () => down })).values()], [{ unread: true }]);
  const silent = { on() {}, disconnect() {}, get: () => new Promise(() => {}) };
  const alive = setTimeout(() => {}, 5_000);
  assert.deepEqual([...(await read([{ runId: "a" }], { redisFn: () => silent, timeoutMs: 20 })).values()], [{ unread: true }]);
  clearTimeout(alive);
});

test("the estimate and its words: the credit and never a dollar window, a pool or a drawn model beside it", () => {
  const job = { kind: "github", provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "5" };
  assert.deepEqual(estimateReserve(job, { onCredit: "claude-own", env: {} }), CREDIT);
  assert.deepEqual(estimateReserve({ ...job, modelSelection: { strategy: "random", candidates: ["anthropic/claude-opus-5-5", "openai/gpt-5"] } }, { onCredit: "claude-own", drawn: { provider: "anthropic", model: "claude-opus-5-5" }, env: {} }), CREDIT);
  assert.equal(reserveText(CREDIT), "It holds 1 job slot and up to $5.00 of the included credit of claude-own, the credit it started on, and $0.00 in the dollar windows.");
  assert.equal(reserveLine(CREDIT), "reserve: 1 job slot and up to $5.00 of the included credit of claude-own, and $0.00 in the dollar windows");
  assert.equal(reserveText({ bulk: true, slots: 3, dollarsMicros: 1_500_000, creditMicros: 5_000_000, unknown: 0 }), "Together they hold 3 job slots and $1.50 in each dollar window that applies and up to $5.00 of included credit.");
});

test("an answer and a report go on with the login and the payer of the run that asked, and say so", async () => {
  const T0 = Date.UTC(2026, 11, 22, 12), QID = "c".repeat(64);
  const record = (over) => ({ version: 1, id: QID, state: "open", mode: "fresh", kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, flow: "triage", key: "limit", cue: "decision", options: "free-text", generation: 2, askCount: 2, askedRunId: "gh-ask", askedAt: T0, expiresAt: T0 + 1, runs: ["gh-ask"], text: "Which?", continueJobJson: JSON.stringify({ kind: "github", provider: "anthropic", model: "claude-opus-5-5", maxCostUsd: "5", flow: "triage" }), ...over });
  const answer = async (seed) => {
    const redis = store();
    await seed(redis);
    const plain = redis.get;
    redis.get = async (key) => (String(key).includes(QID) ? JSON.stringify(record()) : plain(key));
    const got = await planQuestionAnswer({ url: "redis://unit", id: QID, generation: 2, by: "ops", text: "This one", redisFn: () => redis, random: () => Buffer.alloc(8, 1), now: () => T0 });
    assert.equal(got.refusal, undefined, got.refusal);
    return got.plan.reserve;
  };
  assert.deepEqual(await answer((redis) => pin(redis, "gh-ask", { anthropic: "credit" })), CREDIT);
  assert.equal((await answer((redis) => pin(redis, "gh-ask", { anthropic: "plan" }))).dollarsMicros, 5_000_000);
  assert.equal((await answer(async () => {})).dollarsMicros, 5_000_000);
  assert.deepEqual(await answer(async (redis) => { redis.held.set(loginPinKey("gh-ask"), "{"); }), { unknown: true });
  assert.equal(typeof planTodoReport, "function");
});
