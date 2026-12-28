import assert from "node:assert/strict";
import { test } from "node:test";
import { makePassedService, NEEDS_PASSED_KEY, parsePassed, PASSED_KEPT_MS } from "../src/needs-passed.mjs";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { passedText } from "../src/console/panels/needs.mjs";
import { PASS_ACTION, PASS_WORDS } from "../src/console/pass-actions.mjs";
import { ASK, drawTask, gh, only } from "./helpers/task-page-goldens.mjs";

/**
 * Issue #1706, "Pass it to someone" on the WorkTaskCalm card: a name beside a request that waits. It gives no rights, so what is held here
 * is who may write it, that two people do not write over each other, and that nobody but an operator reads a name.
 */

const NOW = 1_800_000_000_000;
const TOKENS = { file: { tokens: [{ name: "sam", role: "operator" }, { name: "ops", role: "operator" }, { name: "watcher", role: "viewer" }, { name: "agent-1", role: "agent" }] } };

/** Valkey's hash commands and the one script, over a Map. */
function fakeRedis(rows = {}) {
  const hash = new Map(Object.entries(rows));
  return {
    hash, ttl: null,
    async hgetall(key) { assert.equal(key, NEEDS_PASSED_KEY); return Object.fromEntries(hash); },
    async eval(_script, _n, key, id, was, next, ttl, ...old) {
      assert.equal(key, NEEDS_PASSED_KEY);
      if ((hash.get(id) ?? "") !== was) return "changed";
      if (next === "") hash.delete(id); else hash.set(id, next);
      for (const field of old) hash.delete(field);
      this.ttl = Number(ttl);
      return "ok";
    },
  };
}
const service = (redis, over = {}) => makePassedService({ redis, readTokens: () => TOKENS, now: () => NOW, ...over });

test("the people a request can go to are the console's operators, and a file that cannot be read names nobody", async () => {
  assert.deepEqual(await service(fakeRedis()).read(), { rows: {}, people: ["ops", "sam"] });
  assert.deepEqual(service(fakeRedis(), { readTokens: () => ({ refusal: "unreadable" }) }).people(), []);
  assert.deepEqual(service(fakeRedis(), { readTokens: () => { throw new Error("EACCES"); } }).people(), []);
  assert.deepEqual(await service({ hgetall: async () => { throw Object.assign(new Error("x"), { code: "ECONNREFUSED" }); } }).read(), { unread: "ECONNREFUSED" });
});

test("a pass is written against what the preview read, and drops what is long over", async () => {
  const redis = fakeRedis({ old: JSON.stringify({ v: 1, to: "sam", by: "ops", at: NOW - PASSED_KEPT_MS - 1 }), odd: "{" });
  const s = service(redis);
  assert.equal(await s.pass("q-1", { to: "sam", by: "ops", was: null }), "ok");
  assert.deepEqual((await s.read()).rows, { "q-1": { to: "sam", by: "ops", at: NOW } });
  assert.deepEqual([[...redis.hash.keys()], redis.ttl], [["q-1"], PASSED_KEPT_MS]);
  assert.equal(await s.pass("q-1", { to: "ops", by: "sam", was: null }), "changed", "someone else had passed it on");
  assert.equal(await s.pass("q-1", { to: null, by: "sam", was: { to: "sam", by: "ops", at: NOW } }), "ok");
  assert.deepEqual((await s.read()).rows, {});
});

test("a stored value of another shape names nobody", () => {
  for (const bad of ["", "{", "null", "[]", '{"v":2,"to":"sam","by":"ops","at":1}', '{"v":1,"to":"Sam B","by":"ops","at":1}', '{"v":1,"to":"sam","by":"ops","at":0}', '{"v":1,"to":"sam","by":"ops"}']) assert.equal(parsePassed(bad), null, bad);
});

const action = ACTIONS.find((a) => a.name === PASS_ACTION);
const PARKED = [{ jobId: "gh-1", reason: "awaiting-input", target: "acme/web#12", question: { id: "q-1" } }, { jobId: "gh-2", reason: "awaiting-approval", target: "acme/web#13", approval: { requestId: "a-1" } }];
const ctxOf = (redis, over = {}) => ({ session: { name: "ops", role: "operator" }, a: { passed: service(redis), fleet: { snapshot: async () => ({ parked: PARKED }) } }, ...over });

test("a person passes a question or an approval on, the preview says what it does not do, and its Undo puts the name of before back", async () => {
  const redis = fakeRedis();
  const out = await action.preview({ id: "q-1", to: "sam" }, ctxOf(redis));
  assert.equal(out.target, "acme/web#12");
  assert.deepEqual(out.summary, ["Pass this request to sam", "Every operator reads the name beside it, and any of them can still answer it", "Nobody gets a message, and nothing changes on the forge"]);
  assert.deepEqual(await action.apply(out, ctxOf(redis)), { ok: true });
  assert.deepEqual(action.rules?.inverse?.(out) ?? action.inverse(out), { action: PASS_ACTION, body: { id: "q-1", to: "" } });
  const again = await action.preview({ id: "q-1", to: "ops" }, ctxOf(redis));
  assert.deepEqual(again.summary.slice(0, 2), ["Take this request yourself", "sam has it now, from ops"]);
  assert.equal((await action.preview({ id: "a-1", to: "sam" }, ctxOf(redis))).target, "acme/web#13");
  assert.equal((await action.preview({ id: "q-1", to: "sam" }, ctxOf(redis))).unchanged, "sam has this request already.");
  await service(redis).pass("q-1", { to: null, by: "sam", was: { to: "sam", by: "ops", at: NOW } });
  assert.deepEqual(await action.apply(again, ctxOf(redis)), { invalid: PASS_WORDS.changed }, "it changed hands since the preview");
  const over = ctxOf(redis);
  over.a.fleet = { snapshot: async () => ({ parked: [] }) };
  assert.deepEqual(await action.apply(again, over), { invalid: PASS_WORDS.over }, "and it was answered since");
  over.a.fleet = { snapshot: async () => ({ parked: [], parkedUnreachable: "timeout" }) };
  assert.deepEqual(await action.apply(again, over), { invalid: PASS_WORDS.changed }, "a list that could not be read says nothing of that: the pass itself is judged");
  assert.deepEqual([(await action.preview({ id: "q-1", to: "sam" }, over)).refusal, (await action.preview({ id: "q-1", to: "sam" }, over)).status], [PASS_WORDS.unreadList, 503]);
});

test("it goes only to someone who can answer it, and only while it waits", async () => {
  const redis = fakeRedis();
  const said = async (body, ctx = ctxOf(redis)) => { const got = await action.preview(body, ctx); return [got.status, got.refusal]; };
  for (const to of ["watcher", "agent-1", "nobody"]) assert.deepEqual(await said({ id: "q-1", to }), [400, `${to} can't sign in here as an operator, so they could not answer it. Nothing was changed.`]);
  assert.equal((await said({ id: "q-1", to: "Sam B" }))[0], 400);
  assert.equal((await said({ id: "", to: "sam" }))[0], 400);
  assert.deepEqual(await said({ id: "q-9", to: "sam" }), [404, PASS_WORDS.over]);
  assert.equal((await action.preview({ id: "q-1", to: "" }, ctxOf(redis))).unchanged, "Nobody has this request, so there is nothing to take back.");
  const down = ctxOf({ hgetall: async () => { throw new Error("x"); } });
  assert.deepEqual(await said({ id: "q-1", to: "sam" }, down), [503, PASS_WORDS.unread]);
  assert.equal(redis.hash.size, 0);
});

test("it is a person's alone, and no kept page may ask for it", () => {
  assert.equal(ACTION_AGENT_POLICIES[PASS_ACTION].mode, "person");
  assert.ok(PAGE_UNASKABLE.includes(PASS_ACTION));
});

test("a task's page offers it in the rest of it, names who has it to an operator alone, and not where nobody else could answer", async () => {
  const at = (rows, people = ["ops", "sam"]) => ({ beside: { passed: { read: async () => ({ rows, people }) } } });
  const page = (opts) => drawTask(gh("api", 131), { ...only(ASK), ...opts });
  const open = await page(at({}));
  assert.match(open, /<b>Pass it to someone<\/b><\/span><\/summary>/);
  assert.match(open, /data-action="request-pass"[^>]*><input type="hidden" name="id" value="[^"]+">.*?<option value="ops"|<option>ops<\/option><option>sam<\/option>/);
  const id = /data-action="request-pass"[^>]*><input type="hidden" name="id" value="([^"]+)">/.exec(open)[1];
  const has = { [id]: { to: "sam", by: "ops", at: NOW } };
  const held = await page(at(has));
  assert.ok(held.includes("<small>sam has it, from ops</small>") && held.includes('<option value="">Nobody: whoever comes first</option>'));
  assert.ok(!(await page(at({}, ["ops"]))).includes("Pass it to someone"), "one operator has nobody to pass it to");
  assert.ok(!(await page({ beside: { passed: { read: async () => ({ unread: "error" }) } } })).includes("Pass it to someone"));
  for (const role of ["viewer", "agent"]) assert.ok(!(await page({ ...at(has), role })).includes("sam"), role);
  assert.ok(!(await page({ ...at(has), readOnly: true })).includes('data-action="request-pass"'), "a read-only console changes nothing");
});

test("who has a request is in an operator's load alone, and in no list, chat or agent's copy", async () => {
  const load = (session) => loadPageData("parked", {}, { fleet: { snapshot: async () => ({ parked: PARKED }) }, passed: { read: async () => ({ rows: { "q-1": { to: "sam", by: "ops", at: NOW } }, people: ["ops", "sam"] }) }, now: () => NOW }, session);
  assert.equal((await load({ role: "operator" })).passed?.rows["q-1"].to, "sam");
  for (const session of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) assert.equal((await load(session)).passed, undefined, JSON.stringify(session));
  const it = { request: { jobId: "gh-1", reason: "awaiting-input", question: { id: "q-1" } } };
  const data = { passed: { rows: { "q-1": { to: "sam", by: "ops", at: NOW } } } };
  assert.deepEqual(["operator", "viewer", "agent"].map((role) => passedText({ role, data }, it)), ["passed to sam", null, null]);
  assert.equal("passed" in agentReadProjection(data), false);
});
