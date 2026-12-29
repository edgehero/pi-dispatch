import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { makeStartStore, startIdOf } from "@edgehero/pi-dispatch/dispatcher-start-store";
import { agentDispatchers, makeDispatchersService } from "../src/dispatchers-view.mjs";
import { DISPATCHER_ACTIONS } from "../src/console/dispatcher-actions.mjs";
import { NOW as DAY } from "../../launch/fixture-deployment.mjs";
import { automationsList } from "../src/console/panels/automations-calm.mjs";
import { startedWords } from "../src/console/panels/dispatcher-starts.mjs";
import { dispatchersFixture, startsDocument, startsFixture, WORKFLOW_ID } from "./helpers/dispatcher-fixture.mjs";
import { drawDispatchers } from "./helpers/dispatcher-goldens.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { fileFormValueDigest, readFileFormEntries } from "../src/file-form-fields.mjs";

// Issue #1268: what a learning automation may start and proposed, as the console reads it and a person acts on it, over a LIVE Valkey
// (VALKEY_TEST_URL, required in CI) under a prefix of its own.
const URL = process.env.VALKEY_TEST_URL;
const skip = URL ? false : "needs VALKEY_TEST_URL";
const NOW = Date.UTC(2030, 0, 15, 12, 0, 0);
const ID = "release-watch";
const WF = "0".repeat(32);

function fileOf(change = (doc) => doc) {
  const dir = tempDir("pd-1268-view-");
  const path = join(dir, "triggers.json");
  const watch = (id, run = {}) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10 }, run: { kind: "local", mode: "investigate", folder: dir, flow: "triage", task: "Investigate", maxCostUsd: "0.40", ...run } });
  const base = {
    version: 26,
    watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD_SECRET" } },
    triggers: [watch("deploys", { issue: { kind: "github", repo: "acme/web" } }), watch("deep-look"), { name: "upgrade", on: { type: "label", any: ["pi:upgrade"] }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00" } }],
    dispatchers: { [ID]: { purpose: "Follow a deployment.", mode: "workflow", inputs: [{ watchRule: "deploys" }], workflow: { step: { task: "Decide.", model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10" }, wake: { events: ["deploys"] }, starts: [{ watchRule: "deep-look" }, { automation: "upgrade" }], proposes: true, limits: { maxUsdPerWorkflow: "1.00" } } } },
  };
  const put = (doc) => writeFileSync(path, JSON.stringify(doc));
  put(change(base));
  return { path, base, put };
}

async function world(t) {
  const redis = makeRedisClient(URL);
  const prefix = `test1268view:${randomBytes(6).toString("hex")}`;
  t.after(async () => {
    let cursor = "0";
    do { const [next, keys] = await redis.scan(cursor, "MATCH", `${prefix}:*`, "COUNT", 500); cursor = next; for (const key of keys) await redis.del(key); } while (cursor !== "0");
    await redis.quit();
  });
  let clock = NOW;
  const file = fileOf();
  const store = makeStartStore({ redis, now: () => clock, prefix });
  const service = makeDispatchersService({ redis, triggersPath: file.path, now: () => clock, prefix: `${prefix}:d`, workflowPrefix: `${prefix}:wf`, startPrefix: prefix });
  const ctx = { a: { dispatchers: service }, session: { name: "sam", role: "operator" }, now: () => clock };
  const act = (name) => DISPATCHER_ACTIONS.find((a) => a.name === name);
  const digest = async () => (await service.startsRead(ID)).digestOf("upgrade");
  let step = 0;
  return {
    store, service, file, ctx, digest,
    async would(over = {}) {
      clock += 1000;
      step += 1;
      const id = startIdOf({ dispatcherId: ID, wfId: WF, step, name: over.name ?? "upgrade" });
      await store.ask(ID, id, { wf: WF, step, name: "upgrade", kind: "automation", ref: `github:acme/web#${step}` });
      await store.update(ID, id, (r) => ({ ...r, phase: "would", digest: over.digest ?? null, ...over }));
      return id;
    },
    async both(name, body) {
      const preview = await act(name).preview(body, ctx);
      return preview.payload === undefined ? { preview } : { preview, out: await act(name).apply({ payload: preview.payload }, ctx) };
    },
    preview: (name, body) => act(name).preview(body, ctx),
    apply: (name, payload) => act(name).apply({ payload }, ctx),
  };
}

test("issue #1268: the page's facts: what each may start and how it stands, and a viewer and an agent read nobody's name or words", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  const digest = await w.digest();
  const id = await w.would({ digest, mark: { right: true, by: "sam", at: NOW } });
  await w.store.propose(ID, { title: "Look after each release", why: "Errors come late.", pattern: "0 16 * * 1-5", task: "Read the errors.", from: { wf: WF, step: 2 } });
  const { row } = await w.service.one(ID, "operator");
  assert.deepEqual(row.starts.list.map((s) => [s.name, s.kind, s.state, s.capUsd, s.maxPerDay]), [["deep-look", "investigation", "real", "0.40", 4], ["upgrade", "automation", "shadow", "2.00", 4]]);
  assert.deepEqual([row.starts.list[1].labels, row.starts.list[1].issues, row.starts.list[1].bar, row.starts.list[1].index], [["pi:upgrade"], ["deploys"], { compared: 1, same: 1, met: false }, 2]);
  assert.deepEqual([row.starts.recent[0].id, row.starts.recent[0].ref, row.starts.recent[0].mark], [id, "github:acme/web#1", { right: true, by: "sam", at: NOW }]);
  assert.equal(row.proposals[0].title, "Look after each release");
  const viewer = (await w.service.one(ID, "viewer")).row;
  assert.deepEqual([viewer.starts.recent[0].mark.by, viewer.proposals.length, viewer.proposals[0].title, viewer.proposals[0].task], [null, 1, undefined, undefined]);
  const agent = agentDispatchers({ list: null, one: { row } });
  assert.deepEqual([agent.one.row.proposals, agent.one.row.starts.recent[0].mark, agent.one.row.starts.list[1].bar], [1, { right: true, at: NOW }, { compared: 1, same: 1, met: false }]);
  assert.equal(/"sam"|Look after|Read the errors/.test(JSON.stringify(agent)), false);
  assert.equal(JSON.stringify(row).includes(digest), false, "the digest is the server's");
  assert.deepEqual((await w.service.proposed("operator")).rows.map((p) => [p.dispatcher, p.pattern]), [[ID, "0 16 * * 1-5"]]);
  // An automation that is off or whose list lost its Valkey reads as that, never as ready.
  w.file.put({ ...w.file.base, triggers: w.file.base.triggers.map((x) => (x.name === "upgrade" ? { ...x, off: true } : x)) });
  assert.equal((await w.service.one(ID, "operator")).row.starts.list[1].state, "off");
  const dead = makeDispatchersService({ redis: { get: async () => { throw new Error("gone"); }, zrevrange: async () => { throw new Error("gone"); }, hgetall: async () => { throw new Error("gone"); } }, triggersPath: w.file.path });
  assert.equal((await dead.one(ID, "operator")).startsUnavailable, true);
});

test("issue #1268: a person marks a start in shadow, and nine right of the newest ten open the switch, for what was judged and nothing else", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  const digest = await w.digest();
  const ids = [];
  for (let i = 0; i < 10; i += 1) ids.push(await w.would({ digest }));
  assert.match((await w.preview("dispatcher-start-on", { id: ID, name: "upgrade" })).refusal, /No start of it was judged yet; it takes 9 right of the newest 10/);
  for (const [i, id] of ids.entries()) {
    const { preview, out } = await w.both("dispatcher-start-mark", { id: ID, start: id, word: i === 0 ? "wrong" : "right" });
    assert.deepEqual([preview.extra.atOnce, out], [true, { ok: true }]);
  }
  assert.match((await w.preview("dispatcher-start-mark", { id: ID, start: ids[3], word: "right" })).unchanged, /already/);
  assert.equal((await w.preview("dispatcher-start-mark", { id: ID, start: ids[3], word: "wrong" })).payload.was, "right", "its Undo goes back to that");
  const preview = await w.preview("dispatcher-start-on", { id: ID, name: "upgrade" });
  assert.deepEqual([preview.confirmCost, preview.summary[0], preview.summary[1], preview.summary[2]], ["$2.00", "Let release-watch start upgrade", "upgrade changes code: each start is a job of at most $2.00, at most 4 a day, on the issue that deploys keeps for the event", "9 of its last 10 in shadow were right"]);

  // One more wrong word between the preview and the Confirm: the bar is judged again.
  await w.both("dispatcher-start-mark", { id: ID, start: ids[5], word: "wrong" });
  assert.match((await w.apply("dispatcher-start-on", preview.payload)).invalid, /no longer meets its bar/);
  assert.equal(await w.store.switchOf(ID, "upgrade"), null);
  await w.both("dispatcher-start-mark", { id: ID, start: ids[5], word: "right" });
  // Another instruction between the two.
  const step = { ...w.file.base.dispatchers[ID].workflow.step, task: "Fix everything." };
  const moved = { ...w.file.base, dispatchers: { [ID]: { ...w.file.base.dispatchers[ID], workflow: { ...w.file.base.dispatchers[ID].workflow, step } } } };
  w.file.put(moved);
  assert.match((await w.apply("dispatcher-start-on", preview.payload)).invalid, /changed since the preview/);
  assert.match((await w.preview("dispatcher-start-on", { id: ID, name: "upgrade" })).refusal, /No start of it was judged yet/, "the count starts again");
  w.file.put(w.file.base);
  assert.deepEqual(await w.apply("dispatcher-start-on", preview.payload), { ok: true });
  assert.deepEqual([(await w.store.switchOf(ID, "upgrade")).by, (await w.store.switchOf(ID, "upgrade")).digest], ["sam", digest]);
  assert.equal((await w.service.one(ID, "operator")).row.starts.list[1].state, "on");
  // On, and then changed: it is in shadow again without anybody's word.
  w.file.put(moved);
  const back = (await w.service.one(ID, "operator")).row.starts.list[1];
  assert.deepEqual([back.state, back.wasOn, back.bar.compared], ["shadow", true, 0]);
  w.file.put(w.file.base);
  assert.deepEqual((await w.both("dispatcher-start-off", { id: ID, name: "upgrade" })).out, { ok: true });
  assert.match((await w.preview("dispatcher-start-off", { id: ID, name: "upgrade" })).unchanged, /in shadow/);
});

test("issue #1268: what is no such start is refused, and one stop holds every learning automation", { skip, timeout: 60_000 }, async (t) => {
  const w = await world(t);
  for (const [name, body, why] of [
    ["dispatcher-start-on", { id: ID, name: "deep-look" }, /that changes code/],
    ["dispatcher-start-on", { id: ID, name: "other" }, /that changes code/],
    ["dispatcher-start-on", { id: "gone", name: "upgrade" }, /no dispatcher is named/],
    ["dispatcher-start-on", { id: "Bad Name", name: "upgrade" }, /lowercase/],
    ["dispatcher-start-mark", { id: ID, start: "x", word: "right" }, /hex/],
    ["dispatcher-start-mark", { id: ID, start: "a".repeat(32), word: "right" }, /no longer kept/],
    ["dispatcher-proposal-dismiss", { id: ID, proposal: "x" }, /hex/],
  ]) assert.match((await w.preview(name, body)).refusal, why, JSON.stringify(body));
  const id = await w.would({ phase: "started" });
  assert.match((await w.preview("dispatcher-start-mark", { id: ID, start: id, word: "right" })).refusal, /only a start in shadow/);
  assert.match((await w.preview("dispatcher-start-mark", { id: ID, start: id, word: "maybe" })).refusal, /right or wrong/);
  assert.deepEqual((await w.both("dispatcher-starts-stop", {})).out, { ok: true });
  assert.equal((await w.store.stopped()).by, "sam");
  assert.match((await w.preview("dispatcher-starts-stop", {})).unchanged, /already/);
  assert.deepEqual((await w.service.one(ID, "viewer")).row.starts.stopped, { by: null, at: (await w.store.stopped()).at });
  assert.match((await w.preview("dispatcher-starts-resume", {})).summary[1], /Stopped by sam/);
  assert.deepEqual(await w.service.stopStarts(false, "sam", "0".repeat(64)), { gone: true }, "another stop than the one a person saw");
  assert.equal((await w.store.stopped()).by, "sam");
  assert.deepEqual((await w.both("dispatcher-starts-resume", {})).out, { ok: true });
  assert.equal(await w.store.stopped(), null);
  const { id: proposal } = await w.store.propose(ID, { title: "t", why: "w", pattern: "0 6 * * 1", task: "x", from: { wf: WF, step: 1 } });
  assert.deepEqual((await w.both("dispatcher-proposal-dismiss", { id: ID, proposal })).out, { ok: true });
  assert.match((await w.preview("dispatcher-proposal-dismiss", { id: ID, proposal })).unchanged, /no longer waits/);
});

test("issue #1268: the learning form writes the list by its boxes, keeps what it does not draw, and says each new name", () => {
  const { path, base, put } = fileOf();
  const now = () => JSON.parse(readFileSync(path, "utf8")).dispatchers[ID];
  const plan = (name, body) => createFileFormActions({ paths: { triggersPath: path } }).preview(name, { ...body, expectedDigest: fileFormValueDigest(now()) }, { surface: "console", role: "operator" });
  const same = plan("dispatcher-set", { id: ID, mayLook: ["deep-look"], mayStart: ["upgrade"], proposes: "yes", sameFields: "" });
  assert.match(same.unchanged, /already says this/);
  put({ ...base, dispatchers: { [ID]: { ...base.dispatchers[ID], workflow: { ...base.dispatchers[ID].workflow, starts: [{ automation: "upgrade", maxPerDay: 9 }] } } } });
  const was = readFileSync(path, "utf8");
  const more = plan("dispatcher-set", { id: ID, mayLook: ["deep-look"], proposes: "no", sameFields: "service" });
  assert.equal(more.refusal, undefined, more.refusal);
  const text = JSON.parse(more.afterText);
  assert.deepEqual([text.dispatchers[ID].workflow.starts, text.dispatchers[ID].workflow.proposes, text.dispatchers[ID].workflow.wake.sameFields, text.version], [[{ automation: "upgrade", maxPerDay: 9 }, { watchRule: "deep-look" }], undefined, ["service"], 26]);
  assert.ok(more.summary.some((l) => l.endsWith("Starts: a step of release-watch may start the investigation of deep-look, which reads and is paid.")), more.summary.join("\n"));
  assert.ok(more.summary.some((l) => /may ask for upgrade, which changes code, on the issue its watch rule keeps: in shadow until 9 of its last 10/.test(l)));
  const none = plan("dispatcher-set", { id: ID, mayStart: [] });
  assert.equal(Object.hasOwn(JSON.parse(none.afterText).dispatchers[ID].workflow, "starts"), false);
  assert.equal(plan("dispatcher-set", { id: ID, mayLook: ["deploys"] }).field, "mayLook", "a rule it reads itself");
  assert.equal(plan("dispatcher-set", { id: ID, sameFields: "a,b,c,d,e" }).field, "sameFields");
  assert.equal(plan("dispatcher-set", { id: ID, sameFields: "service", wakes: [] }).field, "sameFields");
  assert.match(plan("dispatcher-set", { id: ID, mayStart: ["nope"] }).refusal, /no automation in this file has that name/);
  assert.equal(readFileSync(path, "utf8"), was, "a preview writes nothing");
});

// ---- what the page says, over the fixture's Valkey ----

const text = (html, id) => (new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(html)?.[1] ?? "").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
/** The words of one part that opens in place, by its id. */
const fold = (html, id) => { const i = html.indexOf(`id="${id}"`); return i < 0 ? "" : html.slice(html.indexOf(">", i) + 1, html.indexOf("</details></li>", i)).replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim(); };
const NO_STARTS = ({ starts, proposes, ...rest }) => rest;

test("issue #1268: an agent's page says of the starts what a viewer's says, and is no less sure or more sure than it", async () => {
  const qs = `id=release-watch&wf=${WORKFLOW_ID}`;
  const [viewer, agent] = await Promise.all(["viewer", "agent"].map((role) => drawDispatchers(qs, startsFixture(DAY), { role })));
  const watch = await Promise.all(["viewer", "agent"].map((role) => drawDispatchers("", startsFixture(DAY), { role })));
  for (const [id, [theirs, its]] of Object.entries({ "p-wwl-may": [viewer, agent].map((p) => text(p, "p-wwl-may")), "p-wwl-started": [viewer, agent].map((p) => fold(p, "p-wwl-started")), "p-wwc-sug": watch.map((p) => text(p, "p-wwc-sug")) })) {
    assert.ok(theirs.length > 40, id);
    assert.equal(its, theirs, id);
  }
  // What was judged, what each is on, whose issue it is and what its waits match are all there, so equal is not equally empty.
  assert.match(fold(agent, "p-wwl-started"), /\b(right|wrong)\b/);
  assert.match(fold(agent, "p-wwl-started"), /#\d+/);
  assert.match(text(agent, "p-wwl-may"), /the issue deploys keeps/);
  assert.match(agent.replace(/<[^>]*>/g, " "), /the same service/);
  // Every one of them, read or not: an agent is told what is not known, and nothing of a suggestion where none waits.
  const all = (fixture) => drawDispatchers("", fixture, { role: "agent" });
  assert.equal(text(await all(startsFixture(DAY, { starts: { none: true } })), "p-wwc-sug"), "");
  const down = startsFixture(DAY), read = down.redis.hgetall;
  down.redis.hgetall = async (k) => { if (k.startsWith("dispatcher:start:")) throw new Error("valkey did not answer"); return read(k); };
  const lost = await all(down);
  assert.match(text(lost, "p-wwc-rest"), /What it may start not known/);
  assert.match(text(lost, "p-wwc-sug"), /could not be read/);
});

test("issue #1268: an emptied list hides nothing of what was started before, and a list cut short says so", async () => {
  const qs = `id=release-watch&wf=${WORKFLOW_ID}`;
  const document = startsDocument(NO_STARTS);
  const emptied = startsFixture(DAY);
  const after = await drawDispatchers(qs, dispatchersFixture(DAY, { redis: emptied.redis, document: () => JSON.stringify(document) }), { role: "operator" });
  assert.match(text(after, "p-wwl-may"), /It may start nothing/);
  assert.match(fold(after, "p-wwl-started"), /What it started/);
  assert.match(after.replace(/<[^>]*>/g, " ").replace(/\s+/g, " "), /Jobs it started 1 this week, read-only/);
  assert.match(text(await drawDispatchers(qs, startsFixture(DAY, { document, starts: { none: true } }), { role: "viewer" }), "p-wwl-may"), /An operator can add an automation to it/);
  // The store keeps the last 200: a week that began before the oldest of them is counted from what is left of it.
  const facts = (over) => startedWords({ list: [{ name: "a" }], recent: [], week: { all: 1, reads: 1 }, ...over });
  assert.deepEqual([facts({}), facts({ full: true, weekCut: true }), facts({ week: { all: 0, reads: 0 } }), facts({ week: { all: 0, reads: 0 }, weekCut: true })], ["1 this week, read-only", "at least 1 this week, read-only", "none this week", "none among the last 200 it asked for"]);
});

test("issue #1268: a dispatcher asked for more than the store keeps says that its week and its record are cut", { skip, timeout: 120_000 }, async (t) => {
  const w = await world(t);
  const digest = await w.digest();
  await w.would({ digest, mark: { right: true, by: "sam", at: NOW } });
  for (let i = 0; i < 200; i++) await w.would({ digest, phase: "not", reason: "busy" });
  const { starts } = (await w.service.one(ID, "operator")).row;
  assert.deepEqual([starts.total, starts.full, starts.weekCut, starts.list[1].bar.compared], [200, true, true, 0]);
});

test("issue #1268: the learning form offers what the file would take: rules that start an investigation, and label automations on a forge where a rule keeps an issue", () => {
  const { path, base, put } = fileOf();
  const read = () => { const forms = readFileFormEntries({ triggersPath: path }); return [forms.mayLook, forms.labelAutomations]; };
  assert.deepEqual(read(), [[{ id: "deploys", perRun: "0.40" }, { id: "deep-look", perRun: "0.40" }], ["upgrade"]]);
  // A rule that leaves its mode out starts an investigation.
  put({ ...base, triggers: base.triggers.map((x) => { const { mode: _, ...run } = x.run; return x.on.id === "deep-look" ? { ...x, run } : x; }) });
  assert.deepEqual(read()[0].map((r) => r.id), ["deploys", "deep-look"]);
  put({ ...base, triggers: base.triggers.map((x) => (x.on.id === "deploys" ? { ...x, run: { ...x.run, mode: "issue", issue: { kind: "gitlab", repo: "acme/web" } } } : x)) });
  assert.deepEqual(read(), [[{ id: "deep-look", perRun: "0.40" }], []]);
});

test("issue #1268: Automations says on a learning automation's row what its steps started, or that it is not known", async () => {
  const row = async (fixture) => automationsList({ role: "operator", now: DAY, page: "automation", query: {}, data: { snapshot: { triggers: { triggers: [], path: "triggers.json" }, projects: { projects: [] }, residents: { rows: [] }, hostBudgets: [], schedulers: [], queue: {} }, dispatchers: { list: await fixture.service.list("operator"), one: null } } });
  const words = async (fixture) => String(await row(fixture)).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(await words(startsFixture(DAY)), /Jobs it starts 1 this week, read-only/);
  assert.match(await words(startsFixture(DAY, { document: startsDocument(NO_STARTS), starts: { none: true } })), /Jobs it starts none: a step only reads/);
  const down = startsFixture(DAY), read = down.redis.hgetall;
  down.redis.hgetall = async (k) => { if (k.startsWith("dispatcher:start:")) throw new Error("valkey did not answer"); return read(k); };
  assert.match(await words(down), /Jobs it starts not known/);
  // Its list was emptied since: what it started this week it started.
  const emptied = { redis: startsFixture(DAY).redis, document: () => JSON.stringify(startsDocument(NO_STARTS)) };
  assert.match(await words(dispatchersFixture(DAY, emptied)), /Jobs it starts 1 this week, read-only/);
});
