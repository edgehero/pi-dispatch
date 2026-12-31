import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { FOUND_MAKING_MS, finishDigest, finishWith } from "@edgehero/pi-dispatch/finish-line";
import { makeWorkStore } from "../../worker/src/work-record.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { TASK_PAGE_WORDS } from "../src/console/panels/task.mjs";
import { FINISH, FINISH_DRAW, FINISH_ITEM, finishGot } from "./helpers/finish-goldens.mjs";
import { drawTask, gh, taskData, taskFleet } from "./helpers/task-page-goldens.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";
import { panelOf } from "./helpers/panel-of.mjs";

// When a task is done (issue #1568, REQ-FINISH-LINE, the WorkQuestionsCalm card's Done means): who reads which part of it on the task's
// page, what each line and each finding beside them says, and what its box posts.

// Done means stands under the five steps: from its own title.
const part = (page) => { const cut = panelOf(page, "p-wkc-done"); assert.ok(cut !== "", "the page has p-wkc-done"); return cut.slice(Math.max(0, cut.indexOf('<h3 class="dm-h">'))); };
const text = (html) => html.replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
const doneOf = async (state) => part(await FINISH_DRAW[state]());
const reading = (got, item = FINISH_ITEM) => (s) => taskFleet(s, { over: { finishLine: { read: async (asked) => { assert.equal(asked, item); return got; } } } });

test("an operator reads each line as the last review left it, who wrote them, what became an issue of its own, and a box over the lines as they stand", async () => {
  const html = await doneOf("task-finish.operator");
  assert.match(text(html), /^Done means 2 of 3 true \? .*Anything else it finds becomes an issue of its own, .* A key gets 60 exports a minute .* Found later, now an issue of its own Exports of an expired key count too: api#179 \. 2 of 3 were true at its last review, .* pi wrote them from the issue/);
  const rows = [.../<ul class="dm">([^]*?)<\/ul>/.exec(html)[1].matchAll(/<li(?: class="dm--(\w+)")?>([^]*?)<\/li>/g)].map((m) => [m[1] ?? "to", text(m[2]).split(": ")[0]]);
  assert.deepEqual(rows, [["yes", "true"], ["yes", "true"], ["to", "not true yet"]], "the mark is said in words too");
  assert.match(html, /<a class="link" href="https:\/\/github\.com\/acme\/api\/issues\/179"[^>]*>api#179<\/a>/);
  assert.deepEqual([/data-action="([^"]+)"/.exec(html)[1], /name="item" value="([^"]+)"/.exec(html)[1], /name="was" value="([^"]+)"/.exec(html)[1]], ["finish-set", FINISH_ITEM, finishDigest(FINISH)]);
  assert.equal(/<textarea[^>]*data-sends-empty>([^]*?)<\/textarea>/.exec(html)[1], FINISH.lines.join("\n"), "a line for each line, and an emptied box is sent as one");
  const working = text(await doneOf("task-finish-working.operator"));
  assert.doesNotMatch(working, /last review|not yet: |Found later/, "no review judged it yet, and none is claimed");
  assert.match(text(await doneOf("task-finish-all.operator")), /All 3 were true at its last review, .* A person set them, /);
});

test("each finding beside the lines says where its issue is, and one whose worker stopped is not known", async () => {
  const long = text(await doneOf("task-finish-long.operator"));
  assert.match(long, /17 of 20 were true/);
  assert.match(long, /Found later, beside these lines .*The help page still names the old limit: its issue is being opened\. The import has no limit at all: whether its issue was opened is not known, so look on the forge first\. Two tests share one key: the forge did not take its issue \(403\), so open it yourself\./);
  // Issue #1835: one that was open already got it as a comment.
  assert.match(long, /The export asks for a login twice: added to api#166 ?, which was open already\. The day in a file name is a day early: api#171 was open already, and whether it was added there is not known, so look there first\./);
  const joined = { ...FINISH, found: [{ ...FINISH.found[0], joined: true }] };
  assert.match(text(part(await drawTask(FINISH_ITEM, { fleet: reading(finishGot(joined)) }))), /Found later, beside these lines Exports of an expired key count too: added to api#179 ?, which was open already\./, "it is no issue of its own");
  assert.match(long, /The issue's own list\. Change it there, or here\./);
  const at = (ago) => reading(finishGot({ ...FINISH, found: [{ key: "a", line: "x", runId: "r", at: TASKS_NOW - ago, state: "making" }] }));
  for (const [ago, says] of [[FOUND_MAKING_MS, /being opened/], [FOUND_MAKING_MS + 1, /not known/]]) assert.match(text(part(await drawTask(FINISH_ITEM, { fleet: at(ago) }))), says);
});

test("a viewer reads how many and no word of them, a read-only console has no box, and one that could not be read says so", async () => {
  const words = [...FINISH.lines, "expired key", "api#179"];
  const viewer = text(await doneOf("task-finish.viewer"));
  assert.match(viewer, /^Done means 2 of 3 true \? .* 2 of 3 were true at its last review, .*\. An operator reads them\. Rounds/);
  assert.ok(words.every((w) => !viewer.includes(w)));
  const readOnly = await doneOf("task-finish-read-only.operator");
  assert.ok(FINISH.lines.every((w) => text(readOnly).includes(w)));
  assert.doesNotMatch(readOnly, /data-action|<textarea/);
  assert.match(text(await doneOf("task-finish-unread.operator")), /could not be read/);
  for (const [who, holds] of [[{ role: "operator" }, true], [{ role: "viewer" }, false], [{ live: true }, true]]) {
    const { data } = await taskData(FINISH_ITEM, { fleet: reading(finishGot(FINISH)), ...who });
    assert.deepEqual([data.finishLine.count, data.finishLine.found, data.finishLine.judged.open], [3, 1, 1]);
    assert.deepEqual(["finish" in data.finishLine, "digest" in data.finishLine], [holds, holds], JSON.stringify(who));
  }
  assert.equal((await taskData(FINISH_ITEM, { fleet: reading(finishGot(FINISH)), role: "agent" })).data.finishLine, undefined);
  assert.equal(agentReadProjection({ finishLine: { count: 1, finish: FINISH } }).finishLine, undefined, "nor out of a copy that held them");
});

test("where nobody wrote them, a task in work says who will to a person who can; a viewer, a read-only console, a task no lane holds and an older fleet draw nothing", async () => {
  const web = gh("web", 520);
  const none = reading(finishGot(null), web);
  assert.match(text(part(await drawTask(web, { fleet: none }))), /^Done means \? .* Nobody wrote yet when it is done\. The next run that completes does, unless you do\. Write them yourself/);
  for (const opts of [{ fleet: none, role: "viewer" }, { fleet: none, readOnly: true }, {}]) assert.equal((await drawTask(web, opts)).includes(TASK_PAGE_WORDS.doneNone), false, JSON.stringify(Object.keys(opts)));
  const gone = gh("web", 999_001);
  assert.equal((await drawTask(gone, { fleet: reading(finishGot(null), gone) })).includes(TASK_PAGE_WORDS.doneNone), false);
});

test("a person's words, the issue's and pi's are escaped wherever they stand", async () => {
  const hostile = "</textarea><img src=x onerror=1>\"'";
  const page = await drawTask(FINISH_ITEM, { fleet: reading(finishGot({ ...FINISH, lines: [hostile, "b"], judged: { ...FINISH.judged, open: [1] }, found: [{ ...FINISH.found[0], line: hostile }] })) });
  assert.doesNotMatch(page, /<img src=x/);
});

const url = process.env.VALKEY_TEST_URL;
test("on Valkey: the console's own read model reads what a worker kept, and sets a person's lines over those it showed alone", { skip: url ? false : "VALKEY_TEST_URL not set" }, async () => {
  const { makeRedisClient } = await import("../../worker/src/connection.mjs");
  const { createFleetReader } = await import("../src/read-model.mjs");
  const redis = makeRedisClient(url);
  redis.on("error", () => {});
  const reader = (client) => createFleetReader({ valkeyUrl: "redis://unused", logsDir: "/nonexistent-pd-1568" }, { makeQueueFn: () => ({ name: "pi-jobs", async close() {} }), parseConnectionFn: () => ({}), redisFn: () => client, readOnly: true });
  const item = `github:acme/finish-${randomBytes(4).toString("hex")}#1`;
  try {
    const store = makeWorkStore({ redis });
    const { finishLine } = reader(redis);
    assert.deepEqual(await finishLine.read(item), { finish: null, digest: finishDigest(null) });
    await store.changeFinish(item, () => FINISH);
    const got = await finishLine.read(item);
    assert.deepEqual([got.finish, got.digest], [FINISH, finishDigest(FINISH)]);
    assert.deepEqual(await finishLine.set(item, { lines: ["mine"], was: finishDigest(null) }), { set: false }, "others stand by now");
    assert.deepEqual(await finishLine.set(item, { lines: ["mine"], was: got.digest }), { set: true });
    const mine = (await finishLine.read(item)).finish;
    assert.deepEqual([mine.lines, mine.by, mine.judged, mine.found.length], [["mine"], "person", undefined, 1], "no review judged the new lines, and what was found stays");
    await store.changeFinish(item, (current) => finishWith(current, { lines: ["the issue's"], by: "issue", at: 1 }));
    assert.deepEqual((await finishLine.read(item)).finish.lines, ["mine"]);
    assert.deepEqual(await finishLine.set(item, { lines: [], was: finishDigest(mine) }), { set: true });
    assert.deepEqual((await finishLine.read(item)).finish.lines, []);
    const down = reader({ get: async () => { throw new Error("down"); }, on() {}, disconnect() {} });
    assert.deepEqual([await down.finishLine.read(item), (await down.finishLine.set(item, { lines: [], was: "x" })).error], [{ unread: true }, "valkey"]);
  } finally {
    await redis.del(`work:dm:${item}`);
    await redis.quit();
  }
});
