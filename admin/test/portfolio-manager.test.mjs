import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makePortfolioManager, prioritiesStart } from "../src/portfolio-manager.mjs";
import * as readModel from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { OWN_PRIORITIES_PATH, main as report } from "../../examples/portfolio-manager/.pi/skills/portfolio-manager/report.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the portfolio manager set up from Spend: its flow, its project, its floor and its schedule, each judged before
// anything is written, and nothing that can start until the last of them is there.

const PRIORITIES = "# Priorities\n\n## web\n\n- Goal this month: ship checkout.";
const ENVELOPE = { version: 1, window: "week", totalUsd: 100, floorsUsd: { web: 20, _other: 10 }, defaultWeights: { web: 3, _other: 1 } };
const json = (path, value) => nodeFs.writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const read = (path) => (nodeFs.existsSync(path) ? nodeFs.readFileSync(path, "utf8") : null);

function deployment({ envelope = ENVELOPE, projects = [{ id: "web", members: ["github:acme/web"] }], triggers = [], settings = { maxCostUsd: "2" }, fs = nodeFs, versions } = {}) {
  const dir = tempDir("portfolio-manager-");
  const folder = join(dir, "portfolio");
  nodeFs.mkdirSync(join(folder, ".git"), { recursive: true });
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), envelopeFile: join(dir, "envelope.json"), scopedLimitsPath: join(dir, "limits.json"), settingsFile: join(dir, "settings.json"), valkeyUrl: "redis://x" };
  json(paths.triggersPath, { triggers });
  json(paths.projectsFile, { version: 1, projects });
  if (envelope) json(paths.envelopeFile, envelope);
  json(paths.settingsFile, settings);
  const redis = { store: new Map(), set: async (k, v) => { const was = redis.store.get(k) ?? null; redis.store.set(k, v); return was; }, get: async (k) => redis.store.get(k) ?? null, eval: async () => 1, disconnect() {}, on() {} };
  const rm = { ...readModel, writeEnvelope: (args) => (redis.down ? Promise.reject(Object.assign(new Error("down"), { valkeyNotSent: true })) : readModel.writeEnvelope({ ...args, redisFn: () => redis })) };
  const manager = makePortfolioManager({ rm, plans, paths, env: {}, fs, versions });
  const all = () => Object.fromEntries([paths.triggersPath, paths.projectsFile, paths.envelopeFile, ...["SKILL.md", "report.mjs", "priorities.md"].map((f) => join(dir, "portfolio-manager/skills/portfolio-manager", f))].map((p) => [p.slice(dir.length + 1), read(p)]));
  return { dir, folder, paths, manager, redis, rm, all, body: { folder, floorUsd: "5", priorities: PRIORITIES } };
}

test("a set-up writes the flow with the person's priorities, a project, its floor and a schedule the worker loads", async () => {
  const d = deployment();
  const before = d.all();
  const p = d.manager.plan({ ...d.body, channel: "github", repo: "acme/web", issue: "7", secret: "op://ops/report/token" });
  assert.equal(p.refusal, undefined);
  assert.deepEqual(d.all(), before, "a plan writes nothing");
  assert.deepEqual([p.project, p.floorMicros, p.capMicros, p.steps.map((s) => s.step)], ["ops", 5_000_000, 2_000_000, ["flow", "project", "envelope", "schedule"]]);
  assert.deepEqual(await d.manager.write({ ...d.body, channel: "github", repo: "acme/web", issue: "7", secret: "op://ops/report/token" }, p.digest), { ok: true });
  assert.deepEqual(readModel.readProjects({ projectsPath: d.paths.projectsFile }).projects.map((x) => [x.id, x.members]), [["web", ["github:acme/web"]], ["ops", [d.folder]]]);
  const envelope = JSON.parse(read(d.paths.envelopeFile));
  assert.deepEqual([envelope.floorsUsd, envelope.defaultWeights, envelope.delegation], [{ web: 20, _other: 10, ops: 5 }, { web: 3, _other: 1, ops: 1 }, { enabled: true, writers: ["operator-session", "portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 }]);
  // The worker's own loader reads the schedule, and finds the skill the folder holds.
  const [t] = parseTriggersDocument(read(d.paths.triggersPath), d.paths.triggersPath).triggers;
  assert.deepEqual([t.on.id, t.on.pattern, t.run.portfolio, t.run.folder, t.run.flow, t.run.secrets], ["portfolio-manager", "0 6 * * 1", true, d.folder, "portfolio-manager", { REPORT_GH_TOKEN: "op://ops/report/token" }]);
  const skill = join(t.run.skillsDir, t.run.flow);
  assert.equal(read(join(skill, "priorities.md")), `---\nreport-repo: acme/web\nreport-issue: 7\n---\n\n${PRIORITIES}\n`);
  assert.equal(read(join(skill, "SKILL.md")), nodeFs.readFileSync(new URL("../../examples/portfolio-manager/.pi/skills/portfolio-manager/SKILL.md", import.meta.url), "utf8"));
  // A second set-up is refused, since a manager is there.
  assert.match(d.manager.plan(d.body).refusal, /writes the budget split already/);
});

test("the report reads the priorities beside itself first, then the workspace's own", async () => {
  const seen = [];
  const asked = (own) => (path) => { seen.push(path); if (path === OWN_PRIORITIES_PATH && !own) throw Object.assign(new Error("no"), { code: "ENOENT" }); return "---\nreport-repo: acme/web\nreport-issue: 7\n---\n"; };
  for (const [own, want] of [[true, [OWN_PRIORITIES_PATH]], [false, [OWN_PRIORITIES_PATH, "/workspace/priorities.md"]]]) {
    seen.length = 0;
    assert.equal(await report([], { env: {}, readFile: asked(own), out: () => {} }), 0);
    assert.deepEqual(seen.filter((p) => String(p).endsWith("priorities.md")), want);
  }
});

test("a folder in a project already is paid from that project, and a higher floor is kept", async () => {
  const d = deployment();
  json(d.paths.projectsFile, { version: 1, projects: [{ id: "web", members: ["github:acme/web", d.folder] }] });
  const p = d.manager.plan(d.body);
  assert.deepEqual([p.project, p.floorMicros, p.floorKept, p.steps.map((s) => s.step)], ["web", 20_000_000, true, ["flow", "envelope", "schedule"]]);
  assert.match(d.manager.plan({ ...d.body, project: "ops" }).refusal, /is in the project web already/);
});

test("what it cannot do is refused before anything is written", () => {
  const d = deployment();
  const no = (body, re, on = d) => { const before = on.all(); assert.match(on.manager.plan({ ...on.body, ...body }).refusal ?? "", re); assert.deepEqual(on.all(), before); };
  no({ folder: "portfolio" }, /whole path/);
  no({ folder: join(d.dir, "nowhere") }, /is not there/);
  no({ folder: d.dir }, /not a git repository/);
  no({ floorUsd: "0" }, /amount in dollars/);
  no({ floorUsd: "a lot" }, /amount in dollars/);
  no({ priorities: " " }, /Say what matters/);
  no({ priorities: "---\nreport-repo: x/y\n---" }, /fields of its own/);
  no({ channel: "github", repo: "acme/web", issue: "0", secret: "op://x" }, /owner\/name and its number/);
  no({ channel: "webhook" }, /reference your secret resolver reads/);
  for (const secret of ["ghp_abcdef", "https://hooks.example/x"]) no({ channel: "webhook", secret }, /That is the secret itself/);
  no({ project: "Ops!" }, /small letters/);
  no({ floorUsd: "80" }, /^The envelope would refuse it: [^/]*\. Nothing was changed\.$/);
  no({}, /could not be read. Set the week's money/, deployment({ envelope: null }));
  no({}, /portfolio-manager is there already and writes no split/, deployment({ triggers: [{ on: { type: "cron", id: "portfolio-manager", pattern: "0 1 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "x", task: "t" } }] }));
  const torn = deployment();
  nodeFs.writeFileSync(torn.paths.triggersPath, "{ torn");
  no({}, /triggers file could not be read/, torn);
  const unset = deployment();
  const none = makePortfolioManager({ rm: unset.rm, plans, paths: { ...unset.paths, envelopeFile: null }, env: {} });
  assert.match(none.plan(unset.body).refusal, /PI_ENVELOPE_FILE/);
});

test("a set-up that stops half way says what is written, leaves no schedule, and is finished by setting it up again", async () => {
  const d = deployment();
  d.redis.down = true;
  const p = d.manager.plan(d.body);
  const got = await d.manager.write(d.body, p.digest);
  assert.equal(got.partial, true);
  assert.match(got.invalid, /Valkey could not be reached.*Written so far: its flow and your priorities.*a new project ops.*It has no schedule, so nothing starts/);
  assert.deepEqual(JSON.parse(read(d.paths.triggersPath)).triggers, []);
  d.redis.down = false;
  const again = d.manager.plan(d.body);
  assert.deepEqual(again.steps.map((s) => s.step), ["flow", "envelope", "schedule"], "the project is there already");
  assert.deepEqual(await d.manager.write(d.body, again.digest), { ok: true });
  assert.equal(parseTriggersDocument(read(d.paths.triggersPath), d.paths.triggersPath).triggers.length, 1);
});

test("a file that changed after the preview stops the write whole", async () => {
  const d = deployment();
  const p = d.manager.plan(d.body);
  json(d.paths.projectsFile, { version: 1, projects: [{ id: "web", members: ["github:acme/web", "github:acme/new"] }] });
  const before = d.all();
  assert.match((await d.manager.write(d.body, p.digest)).invalid, /changed since this preview/);
  assert.deepEqual(d.all(), before);
});

test("the split is removed only while no machine names an envelope, and only the split a preview read", async () => {
  const { paths } = deployment();
  const w = { split: { plan: "{\"v\":1}", expected: "abc" }, read: { hosts: [{ name: "ada", fpEnvelope: "none" }, { name: "old" }] } };
  const removed = [];
  const rm = { readRawSplit: async () => { if (w.down) throw new Error("no"); return w.split; }, readHosts: async () => w.read, removeRawSplit: async ({ split }) => { removed.push(split); return { ok: true }; } };
  const off = makePortfolioManager({ rm, plans, paths: { ...paths, envelopeFile: null } });
  assert.deepEqual(await off.readSplit(), { state: "remove", split: w.split, silent: ["old"], machines: 2 });
  assert.match((await makePortfolioManager({ rm, plans, paths }).readSplit()).why, /this machine still names an envelope/);
  for (const read of [{ hosts: null }, { hosts: [], incomplete: true }, { hosts: [], unreachable: "x" }]) {
    w.read = read;
    assert.deepEqual([(await off.readSplit()).state, (await off.readSplit()).unread], ["refused", true], "a list that was not read whole never removes");
  }
  w.read = { hosts: [{ name: "ada", fpEnvelope: "none" }, { name: "bob", fpEnvelope: "e".repeat(64) }] };
  assert.match((await off.readSplit()).why, /^bob still names an envelope/);
  w.read = { hosts: [] };
  w.down = true;
  assert.equal((await off.readSplit()).unread, true);
  w.down = false;
  w.split = { plan: null, expected: "abc" };
  assert.equal((await off.readSplit()).state, "remove", "a digest left behind is removed too");
  w.split = { plan: null, expected: null };
  assert.deepEqual(await off.readSplit(), { state: "none" });
  assert.deepEqual(removed, []);
});

test("the removal in Valkey takes both keys, or neither where one moved", { skip: !process.env.VALKEY_TEST_URL }, async () => {
  const url = process.env.VALKEY_TEST_URL.replace(/(:\d+)(\/\d+)?$/, "$1/0");
  const prefix = `pm-test-${process.pid}`;
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const redis = makeRedisClient(url);
  const keys = { plan: `${prefix}:plan`, expected: `${prefix}:envelope:expected` };
  try {
    await redis.set(keys.plan, "p1");
    await redis.set(keys.expected, "e1");
    const split = await readModel.readRawSplit({ url, prefix });
    assert.deepEqual(split, { plan: "p1", expected: "e1" });
    await redis.set(keys.plan, "p2");
    assert.match((await readModel.removeRawSplit({ url, split, prefix })).invalid, /changed since this preview/);
    assert.deepEqual([await redis.get(keys.plan), await redis.get(keys.expected)], ["p2", "e1"]);
    assert.deepEqual(await readModel.removeRawSplit({ url, split: { plan: "p2", expected: "e1" }, prefix }), { ok: true });
    assert.deepEqual([await redis.get(keys.plan), await redis.get(keys.expected)], [null, null]);
  } finally {
    await redis.del(keys.plan, keys.expected);
    redis.disconnect();
  }
});

test("the form's first text has a section for each project of the envelope", () => {
  assert.match(prioritiesStart(["web", "_other"]), /^# Priorities\n\n## web\n[\s\S]*Minimum weight: 1\n\n## _other\n/);
});
