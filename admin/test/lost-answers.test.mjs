// Issue #1614: how a console write through a store that keeps its client's error to itself is told, and that no action file answers
// "nothing was changed" at a place nobody looked at. The held-back answers themselves are lost-answers.valkey.test.mjs's.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { trackedWrite, writeUnanswered } from "../src/job-actions.mjs";
import { dropKept, keepNow } from "../src/console/project-keep.mjs";
import { DECISION_ACTIONS } from "../src/console/decision-actions.mjs";
import { FOLLOW_UP_ASK_ACTIONS } from "../src/console/follow-up-ask-actions.mjs";
import { TASK_DRAFT_ACTIONS } from "../src/console/task-draft-actions.mjs";
import { emptyWorkRecord } from "@edgehero/pi-dispatch/work-record";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { finishDigest } from "@edgehero/pi-dispatch/finish-line";

const lost = () => Object.assign(new Error("Command timed out"), { valkeyMayStillRun: true });
const refused = () => new Error("OOM command not allowed when used memory > 'maxmemory'.");
const throwing = (make) => async () => { throw make(); };
/** A store as worker/src/work-record.mjs is one: it reads, writes, and answers `{ error }` for whatever its client did. */
const store = (redis) => async () => {
  try {
    await redis.get("k");
    await redis.eval("s", 1, "k");
    return { dropped: true };
  } catch (error) {
    return { error: error.code ?? "valkey" };
  }
};

test("a store's write may stand only where it was sent and not answered: never where Valkey refused it, where its read was lost, or where the store itself said no (#1614)", async () => {
  const ok = async () => "1";
  const run = (redis) => trackedWrite(redis, (client) => store(client)());
  assert.deepEqual(await run({ get: ok, eval: ok }), { dropped: true });
  assert.deepEqual(await run({ get: ok, eval: throwing(lost) }), { error: "valkey", mayStand: true });
  assert.deepEqual(await run({ get: ok, eval: throwing(refused) }), { error: "valkey" }, "refused, or never sent");
  assert.deepEqual(await run({ get: throwing(lost), eval: ok }), { error: "valkey" }, "only a read was sent");
  // A race was lost to another write: Valkey answered, and the store wrote nothing.
  for (const error of ["newer", "contended", "moved"]) assert.deepEqual(await trackedWrite({ eval: ok }, async (client) => (await client.eval("s"), { error })), { error });
  // A store that throws: the same mark, on what it threw.
  const thrown = async (make, code) => trackedWrite({ eval: throwing(() => Object.assign(make(), code ? { code } : {})) }, (client) => client.eval("s")).then(() => assert.fail("it threw"), (error) => error.mayStand === true);
  assert.deepEqual([await thrown(lost), await thrown(refused), await thrown(lost, "contended")], [true, false, false]);
  const said = { what: "The answer", done: "taken off", asked: "taking it off", next: "Look again." };
  assert.deepEqual(writeUnanswered({ error: "x", mayStand: true }, said), { invalid: "The answer may or may not have been taken off: taking it off was asked for and Valkey did not answer. Look again.", partial: true });
  assert.deepEqual([writeUnanswered({ error: "x" }, said), writeUnanswered(undefined, said)], [{ unreachable: true }, { unreachable: true }]);
});

test("an answer kept for a whole project, and one taken back, say it where Valkey did not answer: it may or may not be kept there (#1614)", async () => {
  const ctx = (got) => ({ a: { fleet: { settledAnswers: { keepForProject: async () => got, dropForProject: async () => got } } } });
  const keep = { project: "web", entries: [], item: null, replaces: [] };
  const kept = { project: "web", ids: ["x"] };
  assert.equal(await keepNow(keep, ctx({ error: "valkey", mayStand: true })), "Valkey did not answer keeping it for project web, so it may or may not be kept there: look in the project's Settings");
  assert.equal(await keepNow(keep, ctx({ error: "valkey" })), "it is not kept for project web: its list could not be written");
  assert.equal(await dropKept(kept, ctx({ error: "valkey", mayStand: true })), "Valkey did not answer taking it off project web, so it may or may not be kept there: look in the project's Settings");
  assert.equal(await dropKept(kept, ctx({ error: "valkey" })), "project web still keeps it: take it off in the project's Settings");
});

test("One more round with your own lines says each half for what it is: lines that a newer release wrote, and a round that may or may not have been asked for (#1614)", async () => {
  const head = "a".repeat(40);
  const record = { item: "github:acme/web#7", pr: { state: "open", ours: true, number: 8, head }, followUps: { v: 1, off: null, again: null, sent: [], state: { word: "stopped", why: "follow-up-cap", at: 1 } } };
  const press = (set, ended) => FOLLOW_UP_ASK_ACTIONS.find((a) => a.name === "task-end").apply({ payload: { item: record.item, choice: "own", pullRequest: 8, head, lines: ["x"], was: finishDigest(null) } }, {
    fs: { readFileSync: () => { throw new Error("no file"); } }, a: { paths: {}, rm: {}, fleet: { finishLine: { set: async () => set }, followUpAsks: { read: async () => ({ record }), end: async () => ended } } },
  });
  assert.match((await press({ error: "newer" })).invalid, /newer release/i);
  assert.deepEqual(await press({ error: "valkey" }), { unreachable: true });
  const unsure = await press({ set: true }, { ok: false, why: "unsure" });
  assert.deepEqual([unsure.partial, unsure.invalid], [true, "Done means is set to your lines. Valkey did not answer for all of this, so it may or may not stand. Look at the task again before you press once more."]);
  const never = await press({ set: true }, { ok: false, why: "unreachable" });
  assert.deepEqual([never.partial, never.invalid], [true, "Done means is set to your lines, and the last round was not asked for. Valkey did not answer."]);
});

test("a changed decision whose old answer stayed, and whose new one could not be taken back either, may have changed what runs are told (#1614)", async () => {
  const press = async (answers) => {
    const asked = [];
    const settledAnswers = { keepGoalAnswer: async () => ({ settled: [] }), dropForProject: async (_p, [id]) => (asked.push(id), answers.shift()) };
    const roadmap = { decide: async (_p, { settle }) => { const got = await settle({ add: { id: "new" }, drop: { id: "old" } }); return got.error === undefined ? { outcome: "applied", entry: { at: 1 } } : { outcome: "unkept", error: got.error }; } };
    const out = await DECISION_ACTIONS.find((a) => a.name === "decision-answer").apply({ payload: { project: "web", decision: "D1", digest: "d", answer: "Yes", way: "choice", took: [], replaces: [] } }, { now: () => 1, session: { name: "ops" }, a: { roadmap, rm: { readProjects: () => ({ projects: [{ id: "web", roadmap: { mode: "keep" } }] }) }, paths: {}, fleet: { settledAnswers } } });
    return [asked, out];
  };
  assert.deepEqual(await press([{ dropped: true }]), [["old"], { ok: true, at: 1 }]);
  assert.deepEqual(await press([{ error: "valkey" }, { dropped: true }]), [["old", "new"], { invalid: "The project's settled answers could not be written, so nothing was changed. Try again." }]);
  const [asked, out] = await press([{ error: "valkey" }, { error: "valkey" }]);
  assert.deepEqual([asked, out.partial], [["old", "new"], true]);
  assert.match(out.invalid, /its runs may or may not get another answer/);
});

test("a follow-up button whose write Valkey refused, or that never left, changed nothing, and one that was not answered may have (#1614)", async () => {
  const item = "github:acme/web#7";
  const text = JSON.stringify({ ...emptyWorkRecord(item, 1), gen: 1, type: "issue", itemState: "open", followUps: { v: 1, off: null, again: null, sent: [], state: null } });
  const press = async (make) => {
    const client = new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : name === "get" ? async () => text : name === "eval" ? throwing(make) : name === "on" || name === "disconnect" || name === "quit" ? () => {} : async () => null) });
    const reader = createFleetReader({ valkeyUrl: "redis://127.0.0.1:1", logsDir: tempDir("pd-1614-") }, { redisFn: () => client });
    try { return (await reader.followUpAsks.stop({ item })).why; } finally { await reader.dispose(); }
  };
  assert.deepEqual([await press(refused), await press(lost)], ["unreachable", "unsure"]);
});

test("a draft whose job never left says that the words are kept where their end was not answered either (#1614)", async () => {
  const press = (ended) => TASK_DRAFT_ACTIONS.find((a) => a.name === "task-draft").apply({ payload: { fields: {}, again: null, folder: false } }, {
    session: { name: "ops" }, a: { paths: {}, rm: { enqueueTaskDraft: async () => ({ unreachable: true }) }, taskDrafts: { add: async () => ({ outcome: "added", draft: { id: "0".repeat(16) } }), unqueued: async () => ended } },
  });
  assert.deepEqual(await press({}), { unreachable: true });
  assert.deepEqual(await press({ unreadable: "error" }), { invalid: "Valkey stopped answering: your words are kept, and no draft of them is on its way. Nothing is spent. Ask with the same words and you are shown the one there is: after 10 minutes its page lets you ask again", partial: true });
});

/**
 * Every place an action file answers `{ unreachable: true }`, which a confirm says as "nothing was changed": how many each file has, and
 * why each is true there. A new one fails here until somebody has asked what was sent before it.
 */
const SAYS_NOTHING = {
  // `funnelResult` and the bulk's: what a funnel of job-actions.mjs says it did not send. A listed cancel says "may not have been". A chat card's claim comes before its write. The rest are re-reads before one.
  "actions.mjs": 10,
  "follow-up-ask-actions.mjs": 3, // the record's re-read; lines that `mayStand` did not mark; an ask that never left (`askFollowUps`)
  "pause-actions.mjs": 1, // the re-read of the pause
  "pool-check-actions.mjs": 1, // a queue that did not connect, or an add its client refused
  "task-draft-actions.mjs": 1, // an add that never left, its record taken back
  "fault-actions.mjs": 1, // the confirm's own read of the fault, before its one write
  "file-form-actions.mjs": 1, // the preview's read of the split
  "parts-draft-actions.mjs": 1, // an add that never left, its record taken back
  "plan-draft-actions.mjs": 1, // the same of a draft of a goal's tasks (issue #1707)
  "steps-draft-actions.mjs": 1, // and of the steps of a To do (issue #1743)
  "done-tell-actions.mjs": 1, // the confirm's own read of the task (issue #1724), before its one write
  "start-elsewhere-actions.mjs": 1, // the confirm plans anew over what is there now (issue #1734), before its claim and its add
  "goals-draft-actions.mjs": 1, // the same of a look at the goals (issue #1674)
  "fix-draft-actions.mjs": 1, // the stop's own read of the draft (issue #1314), before its one write; a write left unanswered says "may or may not be stopped"
};
test("no action file answers that nothing was changed at a place this list does not know (#1614)", () => {
  const dir = new URL("../src/console/", import.meta.url);
  const found = {};
  for (const name of readdirSync(dir).filter((f) => f.endsWith("actions.mjs"))) {
    const n = readFileSync(new URL(name, dir), "utf8").split("\n").filter((line) => !/^\s*(?:\/\/|\*|\/\*)/.test(line)).join("\n").split("unreachable: true").length - 1;
    if (n > 0) found[name] = n;
  }
  assert.deepEqual(found, SAYS_NOTHING, "a store's `{ error }` is `writeUnanswered`'s to say (job-actions.mjs): it knows whether the write was sent");
});
