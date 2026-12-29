import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { lockClaimKey, lockFactsKey, lockQueueKey } from "@edgehero/pi-dispatch/named-locks";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { lockState } from "../src/console/panels/locks.mjs";
import { explainWait, partsText } from "../src/console/wait-words.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { readLocks } from "../src/read-model.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { ASKING, FLEET_CARD_SNAPSHOT, PAUSE_WORDS, drawAsks } from "./helpers/fleet-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1394: the Locks page of Fleet, the read behind it (`readLocks`), an agent's copy of it, a lock's wait in the
// wait words, and One at a time with on a trigger's page.

const MIN = 60_000;
const LOCKS = {
  locks: [
    { name: "billing", triggers: [{ index: 3, type: "label" }], holder: null, holderOdd: false, claimLeftMs: null, waiting: 0, line: [] },
    { name: "web-test-stack", triggers: [{ index: 4, type: "label" }, { index: 12, type: "cron" }], holder: { host: "build3", jobId: "gh-578" }, holderOdd: false, claimLeftMs: 31 * MIN, waiting: 2, line: [{ jobId: "gh-580", madeAt: NOW - 40 * MIN, since: NOW - 38 * MIN }, { jobId: "gh-581", madeAt: NOW - 20 * MIN, since: NOW - 19 * MIN }] },
  ],
  unread: false,
  unreachable: false,
};

async function draw({ role = "operator", locks = LOCKS, snap = FLEET_CARD_SNAPSHOT() } = {}) {
  const parsed = parsePageQuery("locks", "");
  assert.ok(parsed.query, parsed.refusal);
  const data = await loadPageData("locks", parsed.query, { now: () => NOW, fleet: { snapshot: async () => snap, locks: async () => locks, parkedCount: async () => 0 } });
  const result = await renderPage("locks", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly: false, theme: null, maxStreams: 4 });
  assert.equal(result.status, 200);
  return String(result.html);
}
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the page: each lock, the triggers naming it, its holder and claim, and who waits oldest first, for a viewer too", async () => {
  for (const role of ["operator", "viewer"]) {
    const page = text(await draw({ role }));
    assert.match(page, /billing row 4 \(label\) free 0/, role);
    assert.match(page, /web-test-stack row 5 \(label\), row 13 \(cron\) held by gh-578 , on build3 2 /, role);
    assert.match(page, /web-test-stack: who waits .* 1 gh-580 .* 2 gh-581 .* Held now web-test-stack By gh-578 On build3 .* 31m left now/, role);
    assert.match(page, /How a lock is set .*One at a time with/, role);
    assert.match(page, /A lock in every state .*Its machine stopped/, role);
  }
  const html = await draw();
  assert.match(html, /href="\/run\?id=gh-578"/);
  assert.match(html, /href="\/automation\/triggers\/13"/, "a trigger's address is its row, from 1");
  assert.match(html, /id="lock-web-test-stack"/, "a row a lever can point at");
});

test("the states: free, held, its host stopped, kept by a container not confirmed gone, a claim no worker wrote, not known", () => {
  const held = LOCKS.locks[1];
  assert.equal(lockState(LOCKS.locks[0]), "free");
  assert.equal(lockState(held, { beats: "yes" }), "held");
  assert.equal(lockState(held, { beats: "no" }), "host-stopped");
  assert.equal(lockState(held, { beats: null }), "held", "a registry with no row is not judged");
  assert.equal(lockState(held, { beats: "unread" }), "host-unread", "a row that was not read is no machine that stopped");
  assert.equal(lockState({ ...LOCKS.locks[0], claimUnread: true }), "unread", "a claim that was not read is not free");
  assert.equal(lockState(held, { beats: "yes", orphans: new Set(["build3#gh-578"]) }), "kept");
  assert.equal(lockState({ ...held, holder: null, holderOdd: true }), "odd");
  assert.equal(lockState(held, { unreachable: true }), "unknown");
});

test("whether the holder's machine stopped is said only where its row was asked for and is not there", async () => {
  const of = async (change) => {
    const snap = FLEET_CARD_SNAPSHOT();
    change(snap);
    return text(await draw({ snap }));
  };
  const others = (s) => s.hostBudgets.filter((h) => h.name !== "build3");
  const stopped = /its machine stopped/;
  const unknown = /whether its machine still runs is not known: its row was not read/;
  const cases = [
    ["its row is there", () => {}, null],
    ["a whole read has no row of it", (s) => { s.hostBudgets = others(s); }, stopped],
    ["the registry could not be read", (s) => { s.hostBudgets = others(s); s.queue.fleetDegraded = "registry unreadable"; }, unknown],
    ["its row stands as it was last read", (s) => { s.queue.fleetDegraded = "registry unreadable"; }, unknown],
    ["its row alone was not read", (s) => { s.hostBudgets = s.hostBudgets.map((h) => (h.name === "build3" ? { ...h, notRead: true } : h)); s.queue.fleetDegraded = "WRONGTYPE"; s.queue.registryReadInPart = true; }, unknown],
    ["another row was not read, and its own was", (s) => { s.hostBudgets = s.hostBudgets.map((h) => (h.name === "build3" ? h : { ...h, notRead: true })); s.queue.fleetDegraded = "WRONGTYPE"; s.queue.registryReadInPart = true; }, null],
  ];
  for (const [name, change, says] of cases) {
    const page = (await of(change)).split("A lock in every state")[0];
    for (const words of [stopped, unknown]) assert.equal(words.test(page), words === says, `${name}: ${words}`);
  }
});

test("a claim, a count or a line that was not read is said as that, never as free or as nobody", async () => {
  const [billing, stack] = LOCKS.locks;
  const none = { ...stack, holder: null, claimLeftMs: null, waiting: 0, line: [] };
  const page = async (...locks) => text(await draw({ locks: { ...LOCKS, locks } })).split("How a lock is set")[0];
  const claim = await page(billing, { ...none, claimUnread: true });
  assert.match(claim, /Who holds web-test-stack could not be read\./);
  assert.doesNotMatch(claim, /No job holds a lock/);
  const line = await page(billing, { ...none, waiting: null });
  assert.match(line, /web-test-stack .* not read .*Who waits for web-test-stack could not be read\./);
  assert.doesNotMatch(line, /No job waits for/);
  const held = await page(billing, { ...stack, waiting: null, line: [] });
  assert.match(held, /web-test-stack: who waits .*Who waits for it could not be read\./);
  assert.doesNotMatch(held, /No job waits for/);
  assert.match(await page(billing, none), /No job waits for a lock\. .*No job holds a lock\./, "read, and nobody");
});

test("what frees a held lock now is told to who has the button: a viewer reads that an operator can", async () => {
  assert.match(text(await draw()), /Cancel the holder to free the lock now/);
  const viewer = text(await draw({ role: "viewer" }));
  assert.doesNotMatch(viewer, /Cancel the holder to free/);
  assert.match(viewer, /the lock is free\. An operator can cancel the holder/);
});

test("a lock whose job waits for an answer: which question, since when, until when, and Free it now with its preview; a lock given back is free", async () => {
  const of = async (role, words) => String(await drawAsks("locks", { role, words }));
  const heldNow = (html) => /<section id="p-wlc-held"[^]*?<\/section>/.exec(html)[0];
  const operator = heldNow(await of("operator"));
  assert.match(text(operator), /Held now, while its job waits for you .*By gh-c41f .*On mini1 .*Waits for your answer Keep the old &lt;b&gt;webhook&lt;\/b&gt; while .*Asked .*6m ago .*Until .* at most, in 9m/);
  assert.match(operator, /href="\/tasks\/github%3Aacme%2Fweb%2312">Keep the old/, "the way to the question, on its task");
  assert.match(operator, /<form[^>]*data-action="question-free"[^]*?Free it now/);
  const viewer = heldNow(await of("viewer"));
  assert.match(text(viewer), /while its job waits for an answer .*Until .* at most/);
  assert.doesNotMatch(viewer, /data-action|webhook/);
  // Its worker's word names no lock any more: it was given back, so the page draws no question at the lock.
  const words = PAUSE_WORDS();
  words[ASKING] = { ...words[ASKING], state: "paused", lock: null };
  assert.doesNotMatch(text(heldNow(await of("operator", words))), /while its job waits/);
  assert.match(text(heldNow(await of("operator", null))), /could not be read, so until when is not known/, "a word that was not read is said");
});

test("the page says what it could not read, and a file that names no lock says how one is set", async () => {
  assert.match(text(await draw({ locks: { ...LOCKS, unreachable: true } })), /Valkey did not answer .* none starts on a guess/);
  assert.match(text(await draw({ locks: { locks: [], unread: true, unreachable: false } })), /The triggers file could not be read/);
  assert.match(text(await draw({ locks: { locks: [], unread: false, unreachable: false } })), /No automation names a lock\. One at a time with/);
  assert.match(text(await draw({ locks: null })), /The locks were not read for this page/);
});

test("an agent's copy keeps names, rows, run ids, hosts, times and counts, each to its rule, and nothing else", () => {
  const hostile = { locks: [{ ...LOCKS.locks[1], extra: "secret", holder: { host: "build3", jobId: "gh-578", note: "x" }, line: [{ jobId: "gh-580", madeAt: 1, since: 2, label: "x" }, { jobId: "bad id!", madeAt: 1, since: 2 }] }, { name: "Not A Lock", triggers: [] }], unread: false, unreachable: false };
  const got = agentReadProjection(hostile, "locks");
  assert.deepEqual(got, { locks: [{ name: "web-test-stack", triggers: [{ index: 4, type: "label" }, { index: 12, type: "cron" }], holder: { host: "build3", jobId: "gh-578" }, holderOdd: false, claimLeftMs: 31 * MIN, waiting: 2, line: [{ jobId: "gh-580", madeAt: 1, since: 2 }] }], unread: false, unreachable: false });
});

test("a lock's wait in the wait words: the lock to an operator, the kind to anyone else, its holder, place, give-up time and no slot", () => {
  const row = { jobId: "gh-580", why: "lock-busy", known: true, bucket: "run", lock: "web-test-stack", holder: "gh-578", place: 1, giveUpAt: NOW + 82 * MIN, untilAt: NOW + 20_000 };
  const operator = explainWait(row, { role: "operator", now: NOW });
  assert.equal(operator.short, "waiting for a named lock");
  assert.match(partsText(operator.blocker), /^The lock web-test-stack, held by run gh-578; first in line; gives up at .*; it holds no project slot while it waits$/);
  assert.deepEqual(operator.levers.map((l) => [l.page, l.anchor ?? null]), [["run", null], ["locks", "lock-web-test-stack"]]);
  assert.match(partsText(explainWait(row, { role: "viewer", now: NOW }).blocker), /^A named lock, held by run gh-578/);
  assert.match(partsText(explainWait({ ...row, holder: null, place: null }, { role: "operator" }).blocker), /who holds it is not known: the lock store did not answer/);
  assert.match(partsText(explainWait({ ...row, holder: null, place: 3 }, { role: "operator" }).blocker), /free with older jobs ahead; 3rd in line/);
  assert.match(partsText(explainWait({ ...row, lock: null, holder: null, place: null }, { role: "operator" }).blocker), /^A named lock, not known yet: the worker has not yet read its triggers file whole/);
});

test("One at a time with: taking a lock away is said as a widening, an empty box takes them away, adding one narrows", () => {
  const entry = { on: { type: "label", any: ["pi:deploy-check"] }, run: { kind: "github", flow: "deploy", locks: ["web-test-stack"] } };
  const dir = tempDir("pd-1394-form-");
  const triggersPath = join(dir, "triggers.json");
  writeFileSync(triggersPath, triggersFileText([entry], { triggers: [entry] }));
  const forms = createFileFormActions({ paths: { triggersPath, auditLogPath: join(dir, "audit.jsonl") }, now: () => NOW });
  const who = { surface: "console", role: "operator" };
  const body = { index: 0, pageDigest: triggerEntryDigest(entry), key: "locks" };
  const widens = (preview) => (preview.summary ?? []).filter((line) => line.startsWith("This widens what its jobs may do."));
  const removed = forms.preview("trigger-run-set", body, who);
  assert.ok(Array.isArray(removed.summary), JSON.stringify(removed));
  assert.deepEqual(widens(removed), ["This widens what its jobs may do. Overlap: its jobs no longer wait for web-test-stack, so they may run beside another trigger's job that names it."]);
  assert.deepEqual(widens(forms.preview("trigger-run-set", { ...body, value: [] }, who)), widens(removed), "an empty list takes them away too");
  const added = forms.preview("trigger-run-set", { ...body, value: ["web-test-stack", "billing"] }, who);
  assert.ok(Array.isArray(added.summary), JSON.stringify(added));
  assert.deepEqual(widens(added), [], "adding a lock narrows");
  assert.match(forms.preview("trigger-run-set", { ...body, value: ["Bad Name"] }, who).refusal ?? "", /run\.locks\[0\] must be a lock name/);
});

test("issue #1567: a lock given back while a question waits is a box beside the names: the names alone keep it, the box sets it, Undo puts back what stood", () => {
  const dir = tempDir("pd-1567-locks-");
  const triggersPath = join(dir, "triggers.json");
  const entry = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", awaitInput: true, locks: ["stack", { name: "turns", whilePaused: "give-back" }] } };
  writeFileSync(triggersPath, JSON.stringify({ version: 24, triggers: [entry] }));
  const forms = createFileFormActions({ paths: { triggersPath, auditLogPath: join(dir, "audit.jsonl") }, now: () => NOW });
  const who = { surface: "console", role: "operator" };
  const body = { index: 0, pageDigest: triggerEntryDigest(entry), key: "locks" };
  const set = (over) => forms.preview("trigger-run-set", { ...body, ...over }, who);
  const locks = (preview) => JSON.parse(preview.afterText).triggers[0].run.locks;
  const widens = (preview) => preview.summary.filter((line) => line.startsWith("This widens"));
  assert.deepEqual(locks(set({ value: ["turns", "stack", "third"] })), [{ name: "turns", whilePaused: "give-back" }, "stack", "third"], "a form of names alone keeps what the file says of each");
  const both = set({ value: ["stack", "turns"], giveBack: ["stack", "turns"] });
  assert.deepEqual(locks(both), [{ name: "stack", whilePaused: "give-back" }, { name: "turns", whilePaused: "give-back" }]);
  assert.deepEqual(widens(both), ["This widens what its jobs may do. Overlap: while a job of it waits for an answer, another job may take stack. Only for a lock that makes jobs take turns, never for a stack or a device a job may leave half changed."]);
  const none = set({ value: ["stack", "turns"], giveBack: [] });
  assert.deepEqual([locks(none), widens(none)], [["stack", "turns"], []], "emptied, each is kept, which narrows");
  assert.match(set({ value: ["stack"], giveBack: ["turns"] }).refusal, /not one of its locks/);
  assert.match(set({ key: "awaitInput", value: true, giveBack: [] }).refusal, /beside run\.locks/);
  // Undo writes what stood, whichever way the change went.
  for (const preview of [both, none, set({ value: ["third"] })]) {
    const undo = preview.plan.inverse.body;
    const later = JSON.parse(preview.afterText);
    writeFileSync(triggersPath, preview.afterText);
    const back = forms.preview("trigger-run-set", undo, who);
    assert.deepEqual(locks(back), entry.run.locks, JSON.stringify(later.triggers[0].run.locks));
    writeFileSync(triggersPath, JSON.stringify({ version: 24, triggers: [entry] }));
  }
});

test("issue #1567: how long a sandbox waits is a person's, 1 to 24 hours beside a run that asks, and says what stays in the container", () => {
  const dir = tempDir("pd-1567-hours-");
  const triggersPath = join(dir, "triggers.json");
  const forms = createFileFormActions({ paths: { triggersPath, auditLogPath: join(dir, "audit.jsonl") }, now: () => NOW });
  const who = { surface: "console", role: "operator" };
  const set = (run, value) => {
    const entry = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", ...run } };
    writeFileSync(triggersPath, JSON.stringify({ triggers: [entry] }));
    return forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(entry), key: "pauseHours", ...(value === undefined ? {} : { value }) }, who);
  };
  const widens = (preview) => preview.summary.filter((line) => line.startsWith("This widens"));
  assert.match(widens(set({ awaitInput: true }, 4))[0], /with the keys and secrets it was given in it, up to 4 hours, where it was gone at once\. A GitHub App's token and a model relay's end as it pauses\. Nothing runs in it meanwhile\./);
  assert.match(widens(set({ awaitInput: true, pauseHours: 4 }, 24))[0], /up to 24 hours, where it was up to 4\./);
  assert.deepEqual([widens(set({ awaitInput: true, pauseHours: 4 }, 1)), widens(set({ awaitInput: true, pauseHours: 4 }))], [[], []]);
  assert.match(set({}, 4).refusal, /needs run\.awaitInput: true/);
  assert.match(set({ awaitInput: true }, 25).refusal, /from 1 to 24/);
  for (const role of ["viewer", "agent"]) assert.ok(forms.preview("trigger-run-set", { index: 0, pageDigest: "a".repeat(64), key: "pauseHours", value: 4 }, { surface: "console", role }).refusal, role);
});

const url = process.env.VALKEY_TEST_URL;
test("the read: a claim, a count or a line Valkey answers with an error is not read, never free and never nobody", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const redis = makeRedisClient(url);
  const triggersPath = join(tempDir("pd-1361-locks-"), "triggers.json");
  const names = ["a-claim", "b-line", "c-free"].map((n) => `${n}-${Date.now().toString(36)}`);
  writeFileSync(triggersPath, JSON.stringify({ version: 19, triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "x", locks: names } }] }));
  try {
    await redis.hset(lockClaimKey(names[0]), "not", "a claim");
    await redis.set(lockQueueKey(names[1]), "not a line");
    const { locks, unreachable } = await readLocks(redis, { triggersPath });
    assert.equal(unreachable, false);
    assert.deepEqual(locks.map((l) => [l.claimUnread, l.holder, l.holderOdd, l.waiting, l.line, lockState(l)]), [[true, null, false, 0, [], "unread"], [undefined, null, false, null, [], "free"], [undefined, null, false, 0, [], "free"]]);
    const agent = agentReadProjection({ locks, unread: false, unreachable }, "locks");
    assert.deepEqual(agent.locks.map((l) => l.claimUnread), [true, undefined, undefined], "an agent reads it too");
  } finally {
    await redis.del(lockClaimKey(names[0]), lockQueueKey(names[1]));
    await redis.quit().catch(() => {});
  }
});

test("the read: the file's locks, each claim, its time left and its line with when each first met it", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const redis = makeRedisClient(url);
  const dir = tempDir("pd-1394-locks-");
  const triggersPath = join(dir, "triggers.json");
  const name = `t-${Date.now().toString(36)}-console`;
  writeFileSync(triggersPath, JSON.stringify({ version: 19, triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "x", locks: [name] } }] }));
  try {
    await redis.set(lockClaimKey(name), "build3#gh-1/0a1b", "PX", 600_000);
    await redis.zadd(lockQueueKey(name), 2000, "gh-3", 1000, "gh-2");
    await redis.hset(lockFactsKey(name), "gh-2", "1500:1600", "gh-3", "garbage");
    const got = await readLocks(redis, { triggersPath });
    assert.equal(got.unread, false);
    assert.equal(got.unreachable, false);
    const [lock] = got.locks;
    assert.equal(lock.name, name);
    assert.deepEqual(lock.triggers, [{ index: 0, type: "label" }]);
    assert.deepEqual(lock.holder, { host: "build3", jobId: "gh-1" });
    assert.ok(lock.claimLeftMs > 500_000);
    assert.equal(lock.waiting, 2);
    assert.deepEqual(lock.line, [{ jobId: "gh-2", madeAt: 1000, since: 1500 }, { jobId: "gh-3", madeAt: 2000, since: null }]);
    assert.deepEqual(await readLocks(redis, { triggersPath: join(dir, "absent.json") }), { locks: [], unread: true, unreachable: false });
  } finally {
    await redis.del(lockClaimKey(name), lockQueueKey(name), lockFactsKey(name));
    await redis.quit().catch(() => {});
  }
});
