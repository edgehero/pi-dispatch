import assert from "node:assert/strict";
import { test } from "node:test";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { PAGE_PATHS, hrefOf } from "../src/console/addresses.mjs";
import { DONE_TELL_ACTION, DONE_TELL_WORDS } from "../src/console/done-tell-actions.mjs";
import { hrefTo } from "../src/console/panels/overview.mjs";
import { NEED_ANCHOR, needKeyOf } from "../src/console/panels/needs.mjs";
import { needAddressOf } from "@edgehero/pi-dispatch/request-address";
import { drawTask, gh } from "./helpers/task-page-goldens.mjs";

// Issue #1724: Tell me when it is done, on one task's page, and the address a message opens a request by.

const ITEM = "github:acme/api#131";
const action = ACTIONS.find((a) => a.name === DONE_TELL_ACTION);
function ctxOf({ asked = null, ready = true, record = null, unread = false, down = false, folder = null } = {}) {
  const kept = { asked, wrote: [] };
  return {
    kept, session: { name: "ops", role: "operator" },
    a: {
      doneAsks: { of: async () => { if (down) throw new Error("down"); return kept.asked; }, ready: async () => ready, ask: async (item, { by, facts }) => { kept.wrote.push([item, by, facts?.itemState ?? null]); return "ok"; }, forget: async (item) => { kept.wrote.push([item]); return true; } },
      fleet: { followUpAsks: { read: async () => (unread ? { unread: "timeout" } : { record }) } },
      folderTasks: { read: async () => folder },
    },
  };
}
const RECORD = { item: ITEM, itemState: "open", runs: [], pr: { number: 5, state: "open" } };
const DONE = { ...RECORD, itemState: "closed", closedAt: 9, pr: { number: 5, state: "merged", closedAt: 8 } };

test("a person asks to hear of one task, at once and free, and the Undo takes it back", async () => {
  const ctx = ctxOf({ record: RECORD });
  const out = await action.preview({ item: ITEM, on: "on" }, ctx);
  assert.deepEqual([out.target, out.extra, out.summary], [ITEM, { atOnce: true }, ["Send one message when api#131 is done", "Your own script sends it, as it does for what waits for you", "It starts nothing and costs nothing"]]);
  assert.deepEqual(await action.apply(out, ctx), { ok: true });
  const back = (action.rules?.inverse ?? action.inverse)(out);
  assert.deepEqual(back, { action: DONE_TELL_ACTION, body: { item: ITEM, on: "off" } });
  ctx.kept.asked = { by: "ops", at: 1, was: null };
  assert.deepEqual(await action.apply(await action.preview(back.body, ctx), ctx), { ok: true });
  assert.deepEqual(ctx.kept.wrote, [[ITEM, "ops", "open"], [ITEM]]);
  assert.equal(action.paid, false);
});

test("nothing is written for a task that is done, one asked for already, one that cannot be read, or where no machine tells", async () => {
  const said = async (over, body = { item: ITEM, on: "on" }) => { const got = await action.preview(body, ctxOf({ record: RECORD, ...over })); return got.refusal ?? got.unchanged; };
  assert.equal(await said({ record: DONE }), "api#131 is done already.");
  assert.equal(await said({ record: { ...DONE, itemState: "open" } }), undefined, "one somebody opened again has another end to come");
  assert.equal(await said({ record: null }), undefined, "a planned one has no record yet");
  assert.equal(await said({ asked: { by: "sam", at: 1, was: null } }), "sam asked to hear when api#131 is done already.");
  assert.equal(await said({ ready: false }), DONE_TELL_WORDS.silent);
  assert.equal(await said({ unread: true }), DONE_TELL_WORDS.unread);
  assert.equal(await said({ down: true }), DONE_TELL_WORDS.unread);
  assert.equal(await said({}, { item: "Fix it", on: "on" }), "item must name a task, such as github:owner/repo#12");
  assert.equal(await said({}, { item: ITEM, on: "maybe" }), "on must be on or off");
  assert.equal(await said({}, { item: ITEM, on: "off" }), "Nobody asked to hear when api#131 is done.");
  assert.equal(await said({ folder: { newer: true } }, { item: "local:ops#3", on: "on" }), DONE_TELL_WORDS.newer);
  assert.equal(await said({ folder: { task: null } }, { item: "local:ops#3", on: "on" }), "There is no task ops-3.");
  // It ended between the preview and the press.
  const ctx = ctxOf({ record: RECORD }), out = await action.preview({ item: ITEM, on: "on" }, ctx);
  assert.deepEqual(await action.apply(out, ctxOf({ record: DONE })), { invalid: "api#131 is done already." });
  assert.deepEqual(await action.apply(out, ctxOf({ unread: true })), { unreachable: true });
});

test("it is a person's alone, and no kept page may ask for it", () => {
  assert.equal(ACTION_AGENT_POLICIES[DONE_TELL_ACTION].mode, "person");
  assert.ok(PAGE_UNASKABLE.includes(DONE_TELL_ACTION));
});

test("a task's page offers it only where a machine tells, names who asked to an operator alone, and says nothing where it could not be read", async () => {
  const page = (tell, over = {}) => drawTask(gh("api", 131), { beside: { doneAsks: { of: async () => tell.asked ?? null, ready: async () => tell.ready ?? true, ...tell.over } }, ...over });
  const button = /data-action="task-tell"[^>]*data-at-once.*?<input type="hidden" name="on" value="on">.*?Tell me when it is done/s;
  assert.match(await page({}), button);
  const asked = await page({ asked: { by: "sam", at: 1, was: null } });
  assert.match(asked, /sam asked for a message when it is done\./);
  assert.match(asked, /Send no message/);
  const none = /task-tell|asked for a message/;
  assert.doesNotMatch(await page({ ready: false }), none);
  assert.doesNotMatch(await page({ over: { of: async () => { throw new Error("down"); } } }), none);
  for (const over of [{ role: "viewer" }, { role: "agent" }, { role: "agent", live: true }]) assert.doesNotMatch(await page({ asked: { by: "sam", at: 1, was: null } }, over), none);
  assert.doesNotMatch(await page({}, { readOnly: true }), /task-tell/);
  assert.doesNotMatch(JSON.stringify(agentReadProjection({ tell: { asked: { by: "sam", at: 1, was: null }, ready: true } })), /sam/, "who asked is in no copy an agent reads");
});

test("the address a message gives is the console's own: its task at the request, its row in Needs you, its fault", () => {
  const ask = { event: "question", cue: "decision", id: "q-1", jobId: "gh-1" };
  assert.equal(needAddressOf({ ...ask, item: ITEM }), `${hrefTo({ query: {} }, "task", { item: ITEM })}#p-wkc-ask`);
  const row = (request) => needKeyOf({ kind: "question", request });
  assert.equal(needAddressOf(ask), `${PAGE_PATHS.parked}?pick=${row({ jobId: "gh-1", question: { id: "q-1" } })}#${NEED_ANCHOR}`);
  assert.equal(row({ jobId: "gh-1", question: { id: "q-1" } }), needKeyOf({ kind: "approval", request: { jobId: "gh-1", approval: { requestId: "q-1" } } }), "whatever the list calls its kind");
  const fault = "a".repeat(64);
  assert.equal(needAddressOf({ event: "fault", cue: "provider", id: fault, jobId: fault }), hrefOf("fault", { id: fault }));
  assert.equal(needAddressOf({ event: "sign-in", cue: "ended", id: "one", jobId: "claude-team", host: "mini1" }), hrefOf("connections-sign-in", { host: "mini1", connection: "claude-team" }));
  assert.equal(needAddressOf({ event: "sign-in", cue: "ended", id: "one", jobId: "claude-team" }), hrefOf("connections-subscriptions"));
});

test("an Azure work item is done by the record of the repository its run was in, which the board does not name", async () => {
  const item = "azure:fleet#42", asked = [];
  const ctx = ctxOf();
  ctx.a.rm = { readProjects: () => ({ projects: [{ id: "web", members: ["github:acme/web", "azure:Fleet/shop"] }] }) };
  ctx.a.fleet.followUpAsks.read = async (name) => { asked.push(name); return { record: name === "azure:fleet/shop#42" ? { ...DONE, item: name } : null }; };
  assert.match((await action.preview({ item, on: "on" }, ctx)).refusal, /is done already\.$/);
  assert.deepEqual(asked, [item, "azure:fleet/shop#42"]);
});
