import { CHANGES_NOT_KNOWN } from "@edgehero/pi-dispatch/git-dirty";
import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dayKey, weekKey, monthKey, tokenDayKey } from "@edgehero/pi-dispatch/budget";
import { RUN_MIRROR_MAX_RUNS_DEFAULT } from "@edgehero/pi-dispatch/retention";
import {
  resolvePaths,
  panelEnv,
  readFleetRecords,
  PANEL_SERVICE_KEYS,
  settingShown,
  DEPLOYMENT_SCAFFOLD_FILES,
  readQueueState,
  readSchedulers,
  mapSchedulers,
  SCHEDULER_NAME_MAX,
  readBudget,
  listRuns,
  scanRunRecords,
  readRun,
  readLogTail,
  readSettingsView,
  readTriggers,
  createFleetReader,
  readTriggersWithStalls,
  normalizeTriggerForDisplay,
  readStagedPackages,
  listRunIds,
  setQueuePaused,
  ownQueueNamesOf,
  deploymentOwnQueues,
  deploymentOwnQueue,
  killSwitchPlan,
  queueSwitchUnconfirmed,
  queueSwitchErrored,
  SWITCH_STEP_TIMEOUT_MS,
  killSwitchSet,
  panelValkeyContext,
  writeSettings,
  blankSettingsFile,
  mergedDollarProblem,
  writeTriggers,
  readPauseWindows,
  writePauseWindows,
  readScopedLimits,
  writeScopedLimits,
  readScopedBudget,
  readSubscriptions,
  writeSubscriptions,
  enqueueDispatchRun,
  DISPATCH_RUN_COUNT_SCRIPT,
  gitPageTime,
  revParseHead,
  GRAPH_LIMITS,
  cronRunStats,
  joinRunsToTriggers,
  attributeRunsToTriggers,
  observedChainEdges,
  readFolderSkills,
  makeFolderSkills,
  forgeFileLinkOf,
  readInjectedSkills,
  readOverlaySkills,
  readStagedSkillsList,
  collectGraphInputs,
  forgeRepoTargets,
  readHosts,
  readSubscriptionStatusOf,
  fleetQueuesOn,
  resolveWorkerCount,
  mergedRunsOn,
  listRunsMerged,
} from "../src/read-model.mjs";
import { CHAIN_DEPTH_MAX_DEFAULT, CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { CONSOLE_AUDIT_FIELD_MAX } from "@edgehero/pi-dispatch/console-audit";
import { CRON_ID_MAX } from "@edgehero/pi-dispatch/triggers";
import { READ_WALK_MS, readingTime } from "@edgehero/pi-dispatch/skill-file";
import { listSkills } from "@edgehero/pi-dispatch/skill-listing";
import { findLoopHints, findSiblingMentions, parseSkillMeta } from "../src/graph-model.mjs";
import { held, LONG_RUNS, SLOW } from "../../worker/test/helpers/slow-skills.mjs";
import { SCHEDULER_ID_MAX } from "@edgehero/pi-dispatch/bullmq-internals";

// In-memory fs for the triggers write tests, extended with the lock methods the shared writer took on
// in #231 (openSync "wx" + statSync mtime + unlinkSync): the fake models the lock as a file entry with
// an mtime, so the contention and stale-takeover paths are testable without a real disk.
function triggerFs(initial = {}) {
  const files = { ...initial };
  const mtimes = {};
  let nextFd = 3;
  return {
    files,
    mtimes,
    readFileSync(p) {
      if (!(p in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return files[p];
    },
    writeFileSync(p, data) {
      files[p] = String(data);
      mtimes[p] = Date.now();
    },
    renameSync(a, b) {
      files[b] = files[a];
      mtimes[b] = mtimes[a] ?? Date.now();
      delete files[a];
      delete mtimes[a];
    },
    openSync(p, flags) {
      if (flags === "wx" && p in files) throw Object.assign(new Error("EEXIST"), { code: "EEXIST" });
      files[p] = "";
      mtimes[p] = Date.now();
      return nextFd++;
    },
    closeSync() {},
    unlinkSync(p) {
      if (!(p in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      delete files[p];
      delete mtimes[p];
    },
    statSync(p) {
      if (!(p in files)) throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
      return { mtimeMs: mtimes[p] ?? Date.now() };
    },
  };
}

const T_PATH = "/triggers.json";
const labelTrigger = { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix" } };

test("writeTriggers adds a validated entry and writes atomically (tmp renamed away)", () => {
  const fs = triggerFs({ [T_PATH]: JSON.stringify({ triggers: [labelTrigger] }) });
  const res = writeTriggers({
    triggersPath: T_PATH,
    fs,
    mutate: (list) => [...list, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "review" } }],
  });
  assert.deepEqual(res, { ok: true });
  const written = JSON.parse(fs.files[T_PATH]);
  assert.equal(written.triggers.length, 2);
  assert.equal(written.triggers[1].on.type, "comment");
  assert.equal(`${T_PATH}.tmp` in fs.files, false, "the tmp file is renamed away — the write is atomic");
});

test("writeTriggers rejects an off-diagonal result (cron -> github) and leaves the file unchanged", () => {
  const orig = JSON.stringify({ triggers: [labelTrigger] });
  const fs = triggerFs({ [T_PATH]: orig });
  const res = writeTriggers({
    triggersPath: T_PATH,
    fs,
    mutate: (list) => [...list, { on: { type: "cron", id: "c", pattern: "0 3 * * *" }, run: { kind: "github", flow: "x" } }],
  });
  assert.ok(res.invalid, "the shared parseTriggers rejects the diagonal violation");
  assert.equal(fs.files[T_PATH], orig, "an invalid write never touches the file (fail-closed)");
});

test("writeTriggers refuses an edit that carries both run.flow and run.command, and leaves the file unchanged", () => {
  // The mutual exclusion lives in the SHARED parseTriggers (issue #189), so the admin can never write
  // a file the worker/receiver loaders would refuse to boot on. The crud dialogs offer no command
  // field, so a both-fields entry can only arrive by hand-mutation -- exactly the shape the validated
  // write exists to catch.
  const orig = JSON.stringify({ triggers: [labelTrigger] });
  const fs = triggerFs({ [T_PATH]: orig });
  const res = writeTriggers({
    triggersPath: T_PATH,
    fs,
    mutate: (list) => list.map((t) => ({ ...t, run: { ...t.run, command: "deploy prod" } })),
  });
  assert.ok(res.invalid, "flow+command on one entry is refused through the shared parser");
  assert.equal(fs.files[T_PATH], orig, "an invalid write never touches the file (fail-closed)");
});

test("writeTriggers edits a flow and deletes an entry", () => {
  const fs = triggerFs({ [T_PATH]: JSON.stringify({ triggers: [labelTrigger, { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "review" } }] }) });
  writeTriggers({ triggersPath: T_PATH, fs, mutate: (l) => l.map((t, i) => (i === 0 ? { ...t, run: { ...t.run, flow: "frontend-fix" } } : t)) });
  assert.equal(JSON.parse(fs.files[T_PATH]).triggers[0].run.flow, "frontend-fix");
  writeTriggers({ triggersPath: T_PATH, fs, mutate: (l) => l.filter((_, i) => i !== 1) });
  assert.equal(JSON.parse(fs.files[T_PATH]).triggers.length, 1);
});

test("writeTriggers on a missing file starts from empty and writes a valid file", () => {
  const fs = triggerFs({});
  const res = writeTriggers({ triggersPath: T_PATH, fs, mutate: (l) => [...l, labelTrigger] });
  assert.deepEqual(res, { ok: true });
  assert.equal(JSON.parse(fs.files[T_PATH]).triggers.length, 1);
});

/**
 * An in-memory fs keyed by basename. A file value that is `{ __throw, code }` throws on read (to model a
 * mid-read ENOENT); `readdirError` makes the directory scan itself throw.
 */
function fakeFs(files, { readdirError } = {}) {
  return {
    readdirSync() {
      if (readdirError) {
        const e = new Error(readdirError.message ?? "readdir failed");
        e.code = readdirError.code;
        throw e;
      }
      return Object.keys(files);
    },
    readFileSync(path) {
      const name = String(path).split(/[\\/]/).pop();
      if (!(name in files)) {
        const e = new Error(`ENOENT: ${name}`);
        e.code = "ENOENT";
        throw e;
      }
      const value = files[name];
      if (value && value.__throw) {
        const e = new Error(value.message ?? "read failed");
        e.code = value.code;
        throw e;
      }
      return value;
    },
  };
}

test("resolvePaths reads env with safe defaults and never calls loadConfig", () => {
  const p = resolvePaths({
    VALKEY_URL: "redis://h:1",
    PI_LOGS_DIR: "/l",
    PI_SETTINGS_FILE: "/s.json",
    PI_TRIGGERS_FILE: "/f.json",
    PI_GLOBAL_PI_DIR: "/srv/pi-global",
    PI_CAPTURE_JOB_LOGS: "1",
    PI_DISPATCH_RUN_ROOTS: "/root-a",
    PI_DISPATCH_RUN_PER_HOUR: "5",
    PI_SUBSCRIPTIONS_FILE: "/subs.json",
    // Pinned so the sandbox default does not drag the OS temp dir into this equality
    // (REQ-RESURRECTABLE-SANDBOX); the defaulting itself is asserted in its own test below.
    PI_SANDBOX_DIR: "/sbx",
    // Issue #920: pinned for the same reason, so the home folder is not in this equality.
    PI_ARTIFACTS_DIR: "/art",
    // A retired key (the insights move to the console): set, and read by nothing, so it is in no field below.
    PI_GRAPH_DIR: "/g",
  });
  assert.deepEqual(p, {
    valkeyUrl: "redis://h:1",
    logsDir: "/l",
    settingsFile: "/s.json",
    triggersPath: "/f.json",
    sandboxDir: "/sbx",
    artifactsDir: "/art",
    sandboxRetentionHours: 24,
    sandboxIdleMinutes: 30,
    globalPiDir: "/srv/pi-global",
    captureJobLogs: true,
    asciiGlyphs: false,
    dispatchRunRoots: ["/root-a"],
    dispatchRunPerHour: 5,
    schedulerStallMax: 2,
    chainDepthMax: 1,
    chainMaxPerJob: 2,
    runMirrorMaxRuns: 5000,
    pauseWindowsPath: "./pause-windows.json",
    scopedLimitsPath: "./scoped-limits.json",
    projectsPath: "./projects.json",
    projectsFile: null,
    envelopeFile: null,
    subscriptionsPath: "/subs.json",
  });
});

test("resolvePaths: the mirror cap is PI_RUN_MIRROR_MAX_RUNS within the worker's bounds, else the default, never a throw; the panel's .env carries the key (issue #761)", () => {
  assert.equal(RUN_MIRROR_MAX_RUNS_DEFAULT, 5000);
  for (const [raw, want] of [[undefined, 5000], ["", 5000], ["1000", 1000], ["12000", 12000], ["20000", 20000], ["999", 5000], ["20001", 5000], ["abc", 5000], ["1.5", 5000], ["-1", 5000], ["1e4", 5000], ["0x2000", 5000]]) {
    assert.equal(resolvePaths(raw === undefined ? {} : { PI_RUN_MIRROR_MAX_RUNS: raw }).runMirrorMaxRuns, want, JSON.stringify(raw));
  }
  assert.ok(PANEL_SERVICE_KEYS.includes("PI_RUN_MIRROR_MAX_RUNS"), "the worker reads it from its .env, so the panel's local index and capacity read take it the same way");
});

test("the sums know how long the run files are kept as the worker does, off the deployment's .env (issue #1361)", async () => {
  const now = Date.parse("2026-12-24T10:00:00.000Z");
  const DAY = 86_400_000;
  const dir = tempDir("retention-");
  // No mirror: one machine, whose own files are its whole history as far back as it keeps them.
  const noMirror = () => ({ on() {}, disconnect() {}, eval: async () => [0, null, null, null, 0, []] });
  const read = (line) => {
    writeFileSync(join(dir, ".env"), `PI_LOGS_DIR=${dir}\nPI_WORKER_NAME=ada\n${line}\n`);
    const { env } = panelEnv({ env: {}, pointerDir: dir });
    return readFleetRecords({ url: "redis://127.0.0.1:1", env, sinceMs: now - 60 * DAY, now: () => now, redisFn: noMirror });
  };
  for (const [line, days] of [["PI_LOG_RETENTION_DAYS=7", 7], ["PI_LOG_RETENTION_DAYS=45", 45], ["PI_LOG_RETENTION_DAYS=90", 60], ["PI_LOG_RETENTION_DAYS=0", 60], ["PI_LOG_RETENTION_DAYS=", 30], ["", 30]]) {
    const { fromMs } = (await read(line)).wholeWith(["ada"]);
    assert.equal((now - fromMs) / DAY, days, line || "unset");
  }
  // What the worker does not start on is no sum either.
  for (const raw of ["-1", "7d", "1.5", "007"]) await assert.rejects(read(`PI_LOG_RETENTION_DAYS=${raw}`), /PI_LOG_RETENTION_DAYS must be a non-negative integer/, raw);
});

test("resolvePaths: the projects file is PI_PROJECTS_FILE, else init's cwd scaffold, and the panel's .env carries the key (#499)", () => {
  assert.equal(resolvePaths({ PI_PROJECTS_FILE: "/d/projects.json" }).projectsPath, "/d/projects.json");
  assert.equal(resolvePaths({}).projectsPath, "./projects.json");
  assert.ok(PANEL_SERVICE_KEYS.includes("PI_PROJECTS_FILE"), "the service reads it from its .env, so the panel resolves it the same way");
});

test("the admin and the worker resolve the SAME durable defaults from an empty env (issue #290)", async () => {
  // The assertion that would have caught "point the panel at the durable dir and leave the worker in
  // temp" as a bug. A panel reading a different directory than the worker writes shows an empty run
  // list and says nothing about why, which is the worst shape this disagreement can take.
  const { defaultLogsDir, defaultSettingsFile, logsDirPath, underOsTempDir } = await import("@edgehero/pi-dispatch/config");
  const { settingsFilePath } = await import("@edgehero/pi-dispatch/runtime-settings");
  const p = resolvePaths({});
  assert.equal(p.logsDir, defaultLogsDir(), "the panel's run history is the worker's run history");
  assert.equal(p.logsDir, logsDirPath({}), "and it is the ONE derivation, not a re-derived twin");
  assert.equal(p.settingsFile, settingsFilePath({}));
  assert.equal(p.settingsFile, defaultSettingsFile());
  assert.ok(!underOsTempDir(p.logsDir), "the panel's default is durable too");
  assert.ok(!underOsTempDir(p.settingsFile));
});

test("resolvePaths names no graph dir any more, and the panel reads the console's address from the deployment (the insights move to the console)", () => {
  assert.ok(!("graphDir" in resolvePaths({ PI_GRAPH_DIR: "/x/graphs" })), "nothing writes an insights file, so no path is resolved for one");
  assert.ok(!PANEL_SERVICE_KEYS.includes("PI_GRAPH_DIR"), "and the panel takes no such key from the deployment's .env");
  for (const k of ["PI_CONSOLE_LISTEN", "PI_CONSOLE_BIND_PUBLIC"]) assert.ok(PANEL_SERVICE_KEYS.includes(k), `${k}: /dispatch insights prints the console's address from it`);
});

test("resolvePaths falls back to defaults on empty env (no worker config required)", () => {
  const p = resolvePaths({});
  assert.equal(p.valkeyUrl, "redis://127.0.0.1:6379");
  assert.equal(p.triggersPath, "./triggers.json", "cwd default matching what `pi-dispatch init` scaffolds (issue #80)");
  assert.equal(p.captureJobLogs, false);
  assert.equal(p.globalPiDir, null, "no overlay dir configured -> no staged packages to arm");
  assert.equal(resolvePaths({ PI_GLOBAL_PI_DIR: "" }).globalPiDir, null, "an empty overlay dir reads as unset");
  assert.ok(typeof p.logsDir === "string" && p.logsDir.length > 0);
  assert.ok(typeof p.settingsFile === "string" && p.settingsFile.length > 0);
  assert.deepEqual(p.dispatchRunRoots, [], "default roots [] fails closed");
  assert.equal(p.dispatchRunPerHour, 3, "default per-hour cap");
  assert.equal(p.subscriptionsPath, "./subscriptions.json", "the cwd default, like triggers/pause-windows");
});

test("resolvePaths reads PI_DISPATCH_ASCII as the glyph opt-in, defaulting to box-drawing", () => {
  assert.equal(resolvePaths({ PI_DISPATCH_ASCII: "1" }).asciiGlyphs, true, "1 opts the panel into ASCII glyphs");
  assert.equal(resolvePaths({}).asciiGlyphs, false, "unset keeps the box-drawing default");
  assert.equal(resolvePaths({ PI_DISPATCH_ASCII: "0" }).asciiGlyphs, false, "only exactly '1' opts in");
});

test("resolvePaths reimplements the non-negative-int parse: invalid PI_DISPATCH_RUN_PER_HOUR falls back", () => {
  assert.equal(resolvePaths({ PI_DISPATCH_RUN_PER_HOUR: "0" }).dispatchRunPerHour, 0, "0 is valid (disables the tool)");
  assert.equal(resolvePaths({ PI_DISPATCH_RUN_PER_HOUR: "abc" }).dispatchRunPerHour, 3, "non-numeric -> default");
  assert.equal(resolvePaths({ PI_DISPATCH_RUN_PER_HOUR: "-1" }).dispatchRunPerHour, 3, "negative -> default");
});

// Only ENOENT is missing. Each of these is a file that is there with rows nobody could see.
for (const [code, want] of [["ENOENT", { missing: true }], ["EACCES", { unreadable: "EACCES" }], ["EIO", { unreadable: "EIO" }], ["EISDIR", { unreadable: "EISDIR" }], [undefined, { unreadable: "error" }]]) {
  test(`readTriggers on a read failing with ${code ?? "no code"}`, () => {
    const fs = { readFileSync: () => { throw Object.assign(new Error("failed"), code ? { code } : {}); } };
    assert.deepEqual(readTriggers({ triggersPath: "/t.json", fs }), want);
  });
}

test("readTriggers on the real file system: a directory where the file should be is no missing file, and neither is no path", () => {
  const dir = tempDir("pd-read-triggers-");
  assert.deepEqual(readTriggers({ triggersPath: dir }), { unreadable: "EISDIR" });
  assert.deepEqual(readTriggers({ triggersPath: join(dir, "absent.json") }), { missing: true });
  assert.deepEqual(readTriggers({ triggersPath: null }), { missing: true });
  assert.deepEqual(readTriggers({ triggersPath: "" }), { missing: true });
});

test("the console's pages say a triggers file they could not read as that, and a missing one as that, through the same sentence", async () => {
  const { fileTrouble } = await import("../src/console/panels/config.mjs");
  const dir = tempDir("pd-read-triggers-");
  assert.equal(fileTrouble(readTriggers({ triggersPath: dir }), "triggers file"), "The triggers file cannot be read (EISDIR).");
  assert.equal(fileTrouble(readTriggers({ triggersPath: join(dir, "absent.json") }), "triggers file"), "The triggers file does not exist.");
});

test("a watch rule's list refuses a file it could not read, and the cron stall read hands the shape on", async () => {
  const dir = tempDir("pd-read-triggers-");
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-read-triggers-logs-"), triggersPath: dir }, { makeQueueFn: () => ({ close: async () => {} }) });
  await assert.rejects(reader.watch.listRules(), /watch configuration unreadable/);
  await reader.dispose?.();
  assert.deepEqual(await readTriggersWithStalls({ triggersPath: dir, url: "redis://unused" }), { unreadable: "EISDIR" });
});

test("listRuns parses records, sorts by endedAt desc with nulls last, skips non-json/unparseable", () => {
  const files = {
    "a.json": JSON.stringify({ jobId: "a", endedAt: "2026-07-20T10:00:00.000Z" }),
    "b.json": JSON.stringify({ jobId: "b", endedAt: "2026-07-21T10:00:00.000Z" }),
    "c.json": JSON.stringify({ jobId: "c", endedAt: null }),
    "d.json": "{ not valid json",
    "notes.txt": "ignored",
  };
  const runs = listRuns({ logsDir: "/logs", fs: fakeFs(files) });
  assert.deepEqual(
    runs.map((r) => r.jobId),
    ["b", "a", "c"],
  );
});

test("listRuns clamps the limit to 1..50", () => {
  const files = {};
  for (let i = 0; i < 60; i++) {
    files[`j${i}.json`] = JSON.stringify({ jobId: `j${i}`, endedAt: `2026-07-01T00:00:${String(i).padStart(2, "0")}.000Z` });
  }
  assert.equal(listRuns({ logsDir: "/logs", limit: 5, fs: fakeFs(files) }).length, 5);
  assert.equal(listRuns({ logsDir: "/logs", limit: 999, fs: fakeFs(files) }).length, 50);
  assert.equal(listRuns({ logsDir: "/logs", limit: 0, fs: fakeFs(files) }).length, 1);
});

test("listRuns returns [] when the logs dir does not exist", () => {
  assert.deepEqual(listRuns({ logsDir: "/nope", fs: fakeFs({}, { readdirError: { code: "ENOENT" } }) }), []);
});

test("listRuns skips a record deleted between scan and read (reaper race)", () => {
  const files = {
    "a.json": JSON.stringify({ jobId: "a", endedAt: "2026-07-20T00:00:00.000Z" }),
    "b.json": { __throw: true, code: "ENOENT", message: "gone" },
  };
  assert.deepEqual(
    listRuns({ logsDir: "/logs", fs: fakeFs(files) }).map((r) => r.jobId),
    ["a"],
  );
});

test("readRun resolves the sanitized filename for a colon-bearing id", () => {
  const files = { "repeat_x_123.json": JSON.stringify({ jobId: "repeat:x:123", outcome: "completed" }) };
  const rec = readRun({ logsDir: "/logs", jobId: "repeat:x:123", fs: fakeFs(files) });
  assert.equal(rec.outcome, "completed");
  assert.equal(rec.jobId, "repeat:x:123", "the body keeps the raw id");
});

test("readRun returns null when the record is absent", () => {
  assert.equal(readRun({ logsDir: "/logs", jobId: "nope", fs: triggerFs({}) }), null);
});

test("readLogTail returns { missing:true } when the .log is absent (capture off)", () => {
  assert.deepEqual(readLogTail({ logsDir: "/logs", jobId: "x", fs: triggerFs({}) }), { missing: true });
});

test("readLogTail returns the last N lines, dropping the trailing-newline segment", () => {
  const content = "l1\nl2\nl3\nl4\nl5\n";
  const rec = readLogTail({ logsDir: "/logs", jobId: "x", lines: 2, fs: fakeFs({ "x.log": content }) });
  assert.deepEqual(rec.lines, ["l4", "l5"]);
});

test("readLogTail drops blank lines so newline-delimited runner events do not eat viewport slots", () => {
  // The runner writes `\n{event}\n` per line (issue #224), so the raw .log interleaves a blank line
  // before every event. Three real events must fill a 3-line viewport, not one event and two blanks.
  const content = '\n{"event":"a"}\n\n{"event":"b"}\n\n{"event":"exit"}\n';
  const rec = readLogTail({ logsDir: "/logs", jobId: "x", lines: 3, fs: fakeFs({ "x.log": content }) });
  assert.deepEqual(rec.lines, ['{"event":"a"}', '{"event":"b"}', '{"event":"exit"}']);
});

test("readBudget GETs the day/week/month/token keys and never mutates", async () => {
  const commands = [];
  const values = { [dayKey()]: "7", [weekKey()]: "20", [monthKey()]: "55", [tokenDayKey()]: "123456" };
  const redis = {
    async get(key) {
      commands.push(["get", key]);
      return values[key] ?? null;
    },
    disconnect() {
      commands.push(["disconnect"]);
    },
  };
  const res = await readBudget({ url: "redis://x", redisFn: () => redis });
  assert.deepEqual(res, { day: 7, week: 20, month: 55, tokensToday: 123456 });
  const ops = commands.filter((c) => c[0] !== "disconnect");
  assert.deepEqual(new Set(ops.map((c) => c[0])), new Set(["get"]), "only GET -- never INCR/EXPIRE");
  assert.deepEqual(
    new Set(ops.map((c) => c[1])),
    new Set([dayKey(), weekKey(), monthKey(), tokenDayKey()]),
    "GETs the worker's own day/week/month/token keys",
  );
});

test("readBudget degrades SYNCHRONOUSLY on a junk URL -- the client is never even constructed", async () => {
  // Without the parse guard, "not-a-url" buffers the GETs until the 2.5s timeout on EVERY canned
  // command-test invocation, plus stray ioredis error events landing on whichever test runs next.
  const res = await readBudget({
    url: "not-a-url",
    redisFn: () => {
      throw new Error("must not construct a client for a junk URL");
    },
  });
  assert.ok(typeof res.unreachable === "string" && res.unreachable !== "", "degrades to a stated absence");
});

test("readBudget returns { unreachable } when the client errors", async () => {
  const redis = {
    async get() {
      throw new Error("ECONNREFUSED");
    },
    disconnect() {},
  };
  const res = await readBudget({ url: "redis://x", redisFn: () => redis });
  assert.match(res.unreachable, /ECONNREFUSED/);
});

test("readQueueState reports paused state, counts, and worker count", async () => {
  const makeQueueFn = () => ({
    async isPaused() {
      return true;
    },
    async getJobCounts() {
      return { waiting: 2, active: 1, paused: 0, delayed: 0, failed: 3 };
    },
    async getWorkers() {
      return [{}, {}];
    },
    async close() {},
  });
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}) });
  assert.equal(res.pausedState, true);
  assert.equal(res.counts.failed, 3);
  assert.equal(res.workers, 2);
});

test("readQueueState degrades workers to 'unknown' when getWorkers is empty (no SETNAME)", async () => {
  const makeQueueFn = () => ({
    async isPaused() {
      return false;
    },
    async getJobCounts() {
      return {};
    },
    async getWorkers() {
      return [];
    },
    async close() {},
  });
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}) });
  assert.equal(res.workers, "unknown");
});

test("readQueueState counts cron next-occurrences from their own source, and degrades the part to null, never a guess (issue #289)", async () => {
  const withSchedulers = () => ({
    async isPaused() { return false; },
    async getJobCounts() { return { delayed: 3 }; },
    async getWorkers() { return []; },
    async getJobSchedulers() { return [{ key: "s1" }, { key: "s2" }]; },
    async close() {},
  });
  assert.equal((await readQueueState({ url: "redis://x", makeQueueFn: withSchedulers, parseConnectionFn: () => ({}) })).cronNext, 2);
  const without = () => ({
    async isPaused() { return false; },
    async getJobCounts() { return { delayed: 3 }; },
    async getWorkers() { return []; },
    async close() {},
  });
  assert.equal((await readQueueState({ url: "redis://x", makeQueueFn: without, parseConnectionFn: () => ({}) })).cronNext, null, "an unreadable part is null, and renderStatus then does not name it");
});

test("readQueueState returns { unreachable } and still closes when the queue is down", async () => {
  let closed = false;
  const makeQueueFn = () => ({
    async isPaused() {
      throw new Error("connection down");
    },
    async close() {
      closed = true;
    },
  });
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}) });
  assert.match(res.unreachable, /connection down/);
  assert.equal(closed, true);
});

test("readSchedulers computes overdueMs for a next in the past", async () => {
  const now = 1_000_000;
  const makeQueueFn = () => ({
    async getJobSchedulers() {
      return [
        { key: "s1", name: "local", pattern: "* * * * *", next: now - 5000 },
        { key: "s2", name: "local", every: 60000, next: now + 5000 },
        { key: "s3", name: "local" },
      ];
    },
    async close() {},
  });
  const res = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), now: () => now });
  assert.equal(res[0].overdueMs, 5000);
  assert.equal(res[1].overdueMs, null, "a future next is not overdue");
  assert.equal(res[2].next, null);
  assert.equal(res[2].overdueMs, null);
});

test("a scheduler's id and job name are read in the cron id charset and at most SCHEDULER_NAME_MAX characters, else null, and the entry stays", async () => {
  // Anything holding the Valkey's URL can add a scheduler, and every surface prints its id in running text: a planted
  // 3,000-character one is no id the triggers loader takes, so it is read as no id, never cut to one that names nothing.
  // The bound is every Valkey reader's (SCHEDULER_ID_MAX): wider than the loader's, so a scheduler an earlier release
  // made for a longer cron id (any length before issue #761) is still named, and an operator can find it to remove it.
  assert.equal(SCHEDULER_NAME_MAX, SCHEDULER_ID_MAX);
  assert.ok(SCHEDULER_NAME_MAX > CRON_ID_MAX);
  const earlier = mapSchedulers([{ key: "e".repeat(CRON_ID_MAX + 1), name: "local", pattern: "0 3 * * *", next: 1 }], 0);
  assert.equal(earlier[0].key, "e".repeat(CRON_ID_MAX + 1), "a key the loader now refuses is still named");
  const now = 1_000_000;
  const at = (n) => "n".repeat(n);
  const raw = [
    { key: at(3000), name: at(3000), pattern: "0 3 * * *", next: now - 5000 },
    { key: at(SCHEDULER_NAME_MAX), name: "local", pattern: "0 4 * * *", next: now + 5000 },
    { key: at(SCHEDULER_NAME_MAX + 1), name: "local", pattern: "0 5 * * *", next: now + 5000 },
    { key: "nightly<b>tidy</b>", name: "lo cal", pattern: "0 6 * * *", next: now + 5000 },
    { key: "nightly.tidy_2-a", name: "local", every: 60000, next: now + 5000 },
    { key: 42, name: { a: 1 }, next: now + 5000 },
    // An entry without BullMQ's `key` has no key: neither another field nor its job name stands in for one.
    { id: "by-id", name: "local", next: now + 5000 },
    { name: "only-name", next: now + 5000 },
    // The cron id charset is letters, digits and . _ - alone: a colon (a legacy repeat key's separator), a slash, an @,
    // a letter outside ASCII and a control byte are each outside it.
    { key: "repeat:nightly", name: "lo:cal", next: now + 5000 },
    { key: "acme/nightly", name: "local@h", next: now + 5000 },
    { key: "nachtl\u00e9", name: "lo\u0007cal", next: now + 5000 },
  ];
  const makeQueueFn = () => ({ async getJobSchedulers() { return raw; }, async close() {} });
  const read = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ smembers: async () => [], disconnect() {} }), now: () => now });
  const mapped = mapSchedulers(raw, now);
  for (const res of [read, mapped]) {
    assert.deepEqual(res.map((s) => [s.key, s.name]), [
      [null, null],
      [at(SCHEDULER_NAME_MAX), "local"],
      [null, "local"],
      [null, null],
      ["nightly.tidy_2-a", "local"],
      [null, null],
      [null, "local"],
      [null, "only-name"],
      [null, null],
      [null, null],
      [null, null],
    ]);
    assert.equal(res.length, raw.length, "a refused id keeps its entry: a schedule is there");
    assert.deepEqual([res[0].pattern, res[0].next, res[0].overdueMs], ["0 3 * * *", now - 5000, 5000], "with its pattern, its next fire and its overdue time");
  }
});

test("readSchedulers over a host registry read in part says so, and its rendering says a host's schedulers may be missing (#1062)", async () => {
  const { renderSchedulers } = await import("../src/render.mjs");
  const now = Date.UTC(2026, 9, 26, 12, 0);
  const asked = [];
  const makeQueueFn = (_c, { name }) => (asked.push(name), { async getJobSchedulers() { return name === "pi-jobs@mini1" ? [{ key: "nightly", name: "local", pattern: "0 3 * * *", next: now + 5000 }] : []; }, async close() {} });
  const part = () => ({ smembers: async () => ["mini1", "mini2"], hgetall: (key) => (key === "host:h:mini2" ? new Promise(() => {}) : Promise.resolve({ name: "mini1", routes: "true" })), srem: async () => 0, disconnect() {} });
  const read = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: part, now: () => now, timeoutMs: 600 });
  assert.deepEqual([read.map((s) => s.key), read.hostsReadInPart, asked], [["nightly"], "1 of 2 host rows not read", ["pi-jobs", "pi-jobs@mini1"]]);
  assert.match(renderSchedulers(read), /\n {2}the host registry was read in part \(1 of 2 host rows not read\), so a host's schedulers may be missing$/);
  const none = Object.assign([], { hostsReadInPart: "1 of 1 host rows not read" });
  assert.match(renderSchedulers(none), /^Schedulers:\n {2}\(none read\)\n/, "none read over a registry read in part is not none configured");
  const whole = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ ...part(), smembers: async () => ["mini1"] }), now: () => now, timeoutMs: 600 });
  assert.equal(Object.hasOwn(whole, "hostsReadInPart"), false);
  assert.doesNotMatch(renderSchedulers(whole), /read in part/);
});

test("readSchedulers returns { unreachable } on a connection error", async () => {
  const makeQueueFn = () => ({
    async getJobSchedulers() {
      throw new Error("down");
    },
    async close() {},
  });
  // `redisFn` stubbed so the registry read is not a real connection attempt: this test is about the
  // QUEUE being down, and a two-second DNS failure would be measuring something else.
  const res = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ smembers: async () => [], disconnect() {} }) });
  assert.match(res.unreachable, /down/);
});

test("readSchedulers is bounded: a scheduler list or a close that never settles, and a client that fails, end the read", async () => {
  const closed = [];
  const never = () => new Promise(() => {});
  const redisFn = () => ({ smembers: async () => [], disconnect() {} });
  const t0 = Date.now();
  // Both bounds' timers are unref'd on purpose (a hung read must never hold the process open), and a promise that
  // never settles holds nothing either, so with no other handle alive the loop would empty before either bound fires
  // and node:test would cancel the test as still pending. A ref'd timer keeps the loop up until they have.
  const keepAlive = setInterval(() => {}, 1000);
  let hung;
  try {
    hung = await readSchedulers({ url: "redis://x", makeQueueFn: () => ({ getJobSchedulers: never, close: () => (closed.push(1), never()) }), parseConnectionFn: () => ({}), redisFn, timeoutMs: 300 });
  } finally {
    clearInterval(keepAlive);
  }
  assert.deepEqual(hung, { unreachable: "timed out reading the job schedulers" });
  assert.equal(closed.length, 1, "the queue is still closed");
  assert.ok(Date.now() - t0 < 3000, "two bounds, not a hang");
  // BullMQ builds its scheduler inside an async executor awaiting the queue's client: a client that fails must be
  // awaited first, so the failure is the read's own and the scheduler is never asked for.
  let asked = 0;
  const failing = { client: Promise.reject(new Error("nothing answers VALKEY_URL")), getJobSchedulers: async () => (asked++, []), close: async () => {} };
  failing.client.catch(() => {});
  const res = await readSchedulers({ url: "redis://x", makeQueueFn: () => failing, parseConnectionFn: () => ({}), redisFn, timeoutMs: 300 });
  assert.match(res.unreachable, /nothing answers VALKEY_URL/);
  assert.equal(asked, 0);
});

test("readPauseWindows returns normalized windows, and degrades on missing/invalid", () => {
  const fs = triggerFs({ "pw.json": JSON.stringify({ windows: [{ scope: "acme/web", from: "22:00", to: "06:00", tz: "Europe/Amsterdam" }] }) });
  const ok = readPauseWindows({ pauseWindowsPath: "pw.json", fs });
  assert.equal(ok.windows.length, 1);
  assert.equal(ok.windows[0].tz, "Europe/Amsterdam");
  assert.equal(ok.windows[0].fromMin, 22 * 60);
  assert.deepEqual(readPauseWindows({ pauseWindowsPath: "absent.json", fs }), { missing: true });
  const bad = readPauseWindows({ pauseWindowsPath: "b.json", fs: triggerFs({ "b.json": JSON.stringify({ windows: [{ scope: "x", from: "9", to: "10:00" }] }) }) });
  assert.match(bad.invalid, /must be "HH:MM"/);
});

test("writePauseWindows validates through the shared parser and writes atomically; rejects a bad edit", () => {
  const fs = triggerFs({ "pw.json": JSON.stringify({ windows: [] }) });
  const add = writePauseWindows({ pauseWindowsPath: "pw.json", fs, mutate: (list) => [...list, { scope: "acme/web", from: "22:00", to: "06:00" }] });
  assert.deepEqual(add, { ok: true });
  assert.equal(JSON.parse(fs.files["pw.json"]).windows[0].scope, "acme/web");
  assert.ok(!("pw.json.tmp" in fs.files), "the tmp file was renamed away (atomic)");
  const bad = writePauseWindows({ pauseWindowsPath: "pw.json", fs, mutate: (list) => [...list, { scope: "x", from: "09:00", to: "09:00" }] });
  assert.match(bad.invalid, /from and to must differ/);
  assert.equal(JSON.parse(fs.files["pw.json"]).windows.length, 1, "a rejected edit leaves the file unchanged");
});

// A valid declared plan, reused across the subscriptions read/write tests below.
const kimiPlan = {
  id: "kimi-for-coding",
  vendor: "Moonshot AI",
  provider: "kimi-coding",
  price: { amount: 99, currency: "USD", per: "month" },
  windows: [{ per: "5h", rolling: true, unit: null, limit: null }],
};

test("readSubscriptions returns normalized entries via the shared parser, and degrades on missing/invalid", () => {
  const fs = triggerFs({ "subs.json": JSON.stringify({ version: 1, subscriptions: [kimiPlan] }) });
  const ok = readSubscriptions({ subscriptionsPath: "subs.json", fs });
  assert.equal(ok.version, 1);
  assert.equal(ok.subscriptions.length, 1);
  assert.equal(ok.subscriptions[0].sharedWithOtherProducts, false, "defaults applied by the worker's own normalizer");
  assert.deepEqual(ok.subscriptions[0].models, ["*"]);
  assert.deepEqual(readSubscriptions({ subscriptionsPath: "absent.json", fs }), { missing: true });
  assert.deepEqual(readSubscriptions({ subscriptionsPath: null, fs }), { missing: true }, "an unconfigured path is a normal deployment");
  const bad = readSubscriptions({ subscriptionsPath: "b.json", fs: triggerFs({ "b.json": JSON.stringify({ version: 1, subscriptions: [{ id: "x" }] }) }) });
  assert.match(bad.invalid, /vendor/);
});

test("readSubscriptions surfaces the fail-loud newer-version refusal as { invalid }, naming both versions", () => {
  const fs = triggerFs({ "subs.json": JSON.stringify({ version: 2, subscriptions: [] }) });
  const res = readSubscriptions({ subscriptionsPath: "subs.json", fs });
  assert.match(res.invalid, /newer pi-dispatch/);
  assert.match(res.invalid, /version 2/);
  assert.match(res.invalid, /understands 1/);
});

test("writeSubscriptions validates through the shared parser and writes atomically; rejects a bad edit", () => {
  const fs = triggerFs({ "subs.json": JSON.stringify({ version: 1, subscriptions: [] }) });
  const add = writeSubscriptions({ subscriptionsPath: "subs.json", fs, mutate: (list) => [...list, kimiPlan] });
  assert.deepEqual(add, { ok: true });
  const written = JSON.parse(fs.files["subs.json"]);
  assert.equal(written.version, 1, "the write re-stamps the version this build understands");
  assert.equal(written.subscriptions[0].id, "kimi-for-coding");
  assert.ok(!("subs.json.tmp" in fs.files), "the tmp file was renamed away (atomic)");
  const bad = writeSubscriptions({ subscriptionsPath: "subs.json", fs, mutate: (list) => [...list, { ...kimiPlan, vendor: "Twice" }] });
  assert.match(bad.invalid, /already used/);
  assert.equal(JSON.parse(fs.files["subs.json"]).subscriptions.length, 1, "a rejected edit leaves the file unchanged");
});

test("writeSubscriptions starts from the empty v1 shape only for a MISSING file; a garbled, newer or unreadable one is refused untouched (#761)", () => {
  const missing = triggerFs({});
  assert.deepEqual(writeSubscriptions({ subscriptionsPath: "subs.json", fs: missing, mutate: (l) => [...l, kimiPlan] }), { ok: true });
  assert.equal(JSON.parse(missing.files["subs.json"]).subscriptions.length, 1);
  // It used to rebuild these from empty, dropping every declared plan (and a newer release's fields) on the next edit.
  let mutated = 0;
  for (const text of ["{ not json", JSON.stringify({ version: 2, subscriptions: [kimiPlan], futureField: true })]) {
    const fs = triggerFs({ "subs.json": text });
    const res = writeSubscriptions({ subscriptionsPath: "subs.json", fs, mutate: (l) => (mutated++, l) });
    assert.equal(res.ok, undefined, text);
    assert.equal(fs.files["subs.json"], text, "the bytes are untouched");
    assert.deepEqual(Object.keys(fs.files), ["subs.json"], "no tmp file is left");
  }
  assert.equal(mutated, 0, "a refused file is never handed to mutate");
  const newer = writeSubscriptions({ subscriptionsPath: "subs.json", fs: triggerFs({ "subs.json": JSON.stringify({ version: 2, subscriptions: [] }) }), mutate: (l) => l });
  assert.equal(newer.invalid, "subscriptions file written by a newer pi-dispatch (version 2; this build understands 1), so nothing was written and nothing in it was lost; change it with that release: subs.json");
  // A refusal says what is wrong, never the file's bytes: not the JSON engine's excerpt, not the value it judged.
  const SECRET = "SECRET-TOKEN-abcdef";
  for (const [text, said] of [
    [`${SECRET} {`, "the subscriptions file subs.json is not valid JSON, so its subscriptions cannot be kept; nothing was written"],
    [JSON.stringify({ version: SECRET, subscriptions: [] }), "the subscriptions file subs.json is not a valid subscriptions file, so its subscriptions cannot be kept; nothing was written"],
    [JSON.stringify({ version: 1, subscriptions: [{ ...kimiPlan, price: { ...kimiPlan.price, per: SECRET } }] }), "the subscriptions file subs.json is not a valid subscriptions file, so its subscriptions cannot be kept; nothing was written"],
  ]) {
    const fs = triggerFs({ "subs.json": text });
    assert.equal(writeSubscriptions({ subscriptionsPath: "subs.json", fs, mutate: (l) => l }).invalid, said, text);
    assert.equal(fs.files["subs.json"], text);
    assert.match(readSubscriptions({ subscriptionsPath: "subs.json", fs }).invalid, /SECRET-TOK/, "the reader keeps the parser's words for the views that show the file");
  }
  // A file that is there but cannot be read refuses with its code, never read as missing.
  const held = JSON.stringify({ version: 1, subscriptions: [kimiPlan] });
  const eacces = triggerFs({ "subs.json": held });
  eacces.readFileSync = () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); };
  const res = writeSubscriptions({ subscriptionsPath: "subs.json", fs: eacces, mutate: (l) => l });
  assert.equal(res.invalid, "the subscriptions file subs.json could not be read (EACCES), so its subscriptions cannot be kept; nothing was written");
  assert.equal(eacces.files["subs.json"], held);
  // No path, no file: refused with the variable to set.
  assert.match(writeSubscriptions({ subscriptionsPath: null, fs: triggerFs({}), mutate: (l) => l }).invalid, /^PI_SUBSCRIPTIONS_FILE is unset/);
});

test("writeSubscriptions calls a file newer exactly when the shared parser does, at the edges of a whole number too (#761)", () => {
  // The views read the parser's words (`readSubscriptions`); a write must refuse the same file for the same reason, so
  // an operator is never told to upgrade by one and to fix the file by the other. 1e300 and 2^53 + 2 are whole numbers
  // that are not safe integers: the parser reads them as versions, so they are newer here too.
  const newerSaid = (version) => `subscriptions file written by a newer pi-dispatch (version ${version}; this build understands 1), so nothing was written and nothing in it was lost; change it with that release: subs.json`;
  const invalidSaid = "the subscriptions file subs.json is not a valid subscriptions file, so its subscriptions cannot be kept; nothing was written";
  for (const [raw, newer] of [["2", true], ["1e300", true], ["9007199254740994", true], ["2.0", true], ["1.5", false], ["0", false], ["-1", false], ['"2"', false], ["null", false], ["true", false], ["1e-300", false], ["[2]", false]]) {
    const text = `{"version":${raw},"subscriptions":[]}`;
    const read = readSubscriptions({ subscriptionsPath: "subs.json", fs: triggerFs({ "subs.json": text }) });
    const fs = triggerFs({ "subs.json": text });
    const wrote = writeSubscriptions({ subscriptionsPath: "subs.json", fs, mutate: (l) => l });
    assert.equal(/newer pi-dispatch/.test(read.invalid), newer, `${raw}: the parser's verdict`);
    assert.equal(wrote.invalid, newer ? newerSaid(JSON.parse(raw)) : invalidSaid, raw);
    assert.equal(fs.files["subs.json"], text, `${raw}: untouched`);
  }
  assert.equal(writeSubscriptions({ subscriptionsPath: "subs.json", fs: triggerFs({ "subs.json": '{"version":1e300,"subscriptions":[]}' }), mutate: (l) => l }).invalid, newerSaid("1e+300"));
});

test("writeSubscriptions writes through a tmp file of its own and re-checks against expect before the rename (#761)", () => {
  const before = JSON.stringify({ version: 1, subscriptions: [] });
  const fs = triggerFs({ "subs.json": before });
  const written = [];
  const write = fs.writeFileSync;
  fs.writeFileSync = (p, data, opts) => { written.push([p, opts?.flag]); return write(p, data, opts); };
  // A snapshot that no longer matches the file refuses, and the tmp file is removed.
  const stale = writeSubscriptions({ subscriptionsPath: "subs.json", fs, expect: [{ path: "subs.json", text: "{}" }], mutate: (l) => [...l, kimiPlan] });
  assert.match(stale.invalid, /^subs\.json changed after this change was built from it/);
  assert.equal(fs.files["subs.json"], before);
  assert.deepEqual(Object.keys(fs.files), ["subs.json"]);
  assert.match(written[0][0], /^subs\.json\.\d+\.[0-9a-f]{12}\.tmp$/, "a tmp name of its own");
  assert.equal(written[0][1], "wx", "created exclusively");
  assert.deepEqual(writeSubscriptions({ subscriptionsPath: "subs.json", fs, expect: [{ path: "subs.json", text: before }], mutate: (l) => [...l, kimiPlan] }), { ok: true });
  assert.equal(JSON.parse(fs.files["subs.json"]).subscriptions[0].id, "kimi-for-coding");
});

test("readTriggers normalizes each on.type into its discriminated display record", () => {
  const files = {
    "triggers.json": JSON.stringify({
      triggers: [
        { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/p", flow: "tidy", task: "t" } },
        { on: { type: "label", any: ["pi:frontend"], none: ["wontfix"] }, run: { kind: "github", flow: "frontend-fix" } },
        { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
        { on: { type: "pull_request", action: ["labeled"], any: ["pi:review"] }, run: { kind: "github", flow: "review" } },
      ],
    }),
  };
  const res = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) });
  // Every entry omits `run.packages`, and packages is an OPT-OUT -- so all four normalize to `true`.
  // `index` is the RAW file position (issue #54), attached by readTriggers, not the normalizer.
  assert.deepEqual(res.triggers, [
    { type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv/p", flow: "tidy", command: null, model: null, task: true, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, index: 0 },
    { type: "label", any: ["pi:frontend"], all: [], none: ["wontfix"], flow: "frontend-fix", command: null, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, replicas: null, forge: "github", index: 1 },
    { type: "comment", phrase: "@pi", flow: "fix", command: null, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, replicas: null, forge: "github", index: 2 },
    { type: "pull_request", action: ["labeled"], any: ["pi:review"], all: [], none: [], flow: "review", command: null, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, replicas: null, forge: "github", index: 3 },
  ]);
});

test("a cron trigger's portfolio flag reaches the display record only when true, and nothing else changes (#507)", () => {
  const files = {
    "triggers.json": JSON.stringify({
      triggers: [
        { on: { type: "cron", id: "plan", pattern: "0 6 * * 1" }, run: { kind: "local", folder: "/srv/p", flow: "plan-week", task: "t", portfolio: true } },
        { on: { type: "cron", id: "off", pattern: "0 6 * * 1" }, run: { kind: "local", folder: "/srv/p", flow: "plan-week", task: "t", portfolio: false } },
        { on: { type: "cron", id: "junk", pattern: "0 6 * * 1" }, run: { kind: "local", folder: "/srv/p", flow: "plan-week", task: "t", portfolio: "yes" } },
      ],
    }),
  };
  const [on, off, junk] = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) }).triggers;
  const base = { type: "cron", pattern: "0 6 * * 1", folder: "/srv/p", flow: "plan-week", command: null, model: null, task: true, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null };
  assert.deepEqual(on, { ...base, id: "plan", portfolio: true, index: 0 });
  assert.deepEqual(off, { ...base, id: "off", index: 1 }, "false is the ordinary cron record, key for key");
  assert.deepEqual(junk, { ...base, id: "junk", index: 2 }, "a non-boolean is no flag: the loader refuses it, the display never claims it");
});

test("normalizeTriggerForDisplay renders an issue trigger: action + number + the one-shot fields (#231)", () => {
  // The armed one-shot, pinned whole: number and once ride the on side, the run side mirrors the other
  // webhook kinds. No `disarmed` key at all while the rule is armed -- consumers test presence.
  const armed = normalizeTriggerForDisplay({
    on: { type: "issue", action: ["closed"], number: 40, once: true },
    run: { kind: "github", flow: "deploy" },
  });
  assert.deepEqual(armed, {
    type: "issue", action: ["closed"], number: 40, once: true, flow: "deploy", command: null, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, replicas: null, forge: "github",
  });

  // An unnarrowed standing rule: `null` is the every-item sentinel, and `once` takes resume's opt-IN
  // polarity -- an omitted flag is today's default, not a one-shot.
  const standing = normalizeTriggerForDisplay({ on: { type: "issue", action: ["close"] }, run: { kind: "gitlab", flow: "announce" } });
  assert.equal(standing.number, null);
  assert.equal(standing.once, false);
  assert.equal("disarmed" in standing, false, "an armed rule must not carry a disarmed key at all");
  assert.equal(standing.forge, "gitlab");
});

test("a DISARMED one-shot still produces an issue display record, carrying the mark verbatim (#231)", () => {
  // The worker's loader collapses a disarmed entry to a never-matches sentinel for dispatch, but the
  // display reads the RAW file: an operator asking "why did nothing fire" needs the spent row in front
  // of them, not a hole where a trigger used to be.
  const spent = normalizeTriggerForDisplay({
    on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-08-27T09:00:00.000Z", jobId: "j-9" } },
    run: { kind: "github", flow: "deploy" },
  });
  assert.equal(spent.type, "issue");
  assert.equal(spent.once, true);
  assert.deepEqual(spent.disarmed, { at: "2026-08-27T09:00:00.000Z", jobId: "j-9" }, "the raw { at, jobId } mark, verbatim -- the loader already refused any other shape");

  // jobId is optional in the mark (a hand-written disarm has no run record to join to).
  const handDisarmed = normalizeTriggerForDisplay({
    on: { type: "issue", action: ["closed"], number: 7, once: true, disarmed: { at: "2026-08-27T09:00:00.000Z" } },
    run: { kind: "github", flow: "deploy" },
  });
  assert.deepEqual(handDisarmed.disarmed, { at: "2026-08-27T09:00:00.000Z" });

  // And through readTriggers the spent row keeps its RAW file position (issue #54): the disarm mark must
  // never shift a later row's attribution.
  const files = {
    "triggers.json": JSON.stringify({
      triggers: [
        { on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-08-27T09:00:00.000Z" } }, run: { kind: "github", flow: "deploy" } },
        { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
      ],
    }),
  };
  const res = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) });
  assert.equal(res.triggers.length, 2, "the spent one-shot still renders in the list");
  assert.equal(res.triggers[0].type, "issue");
  assert.equal(res.triggers[0].index, 0);
  assert.equal(res.triggers[1].index, 1);
});

test("the issue arm is fail-soft on the close-trigger fields, mirroring the loader rather than re-validating", () => {
  // The loader refused every one of these fail-loud, so the display's job is to degrade to the sentinel,
  // never to throw or to invent a state the running system cannot be in -- the packages/image doctrine.
  for (const number of [undefined, 0, -1, "40", 1.5, null]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "issue", action: ["closed"], number }, run: { kind: "github", flow: "deploy" } });
    assert.equal(rec.number, null, `on.number ${JSON.stringify(number)} degrades to the every-item sentinel`);
  }
  for (const once of [undefined, false, "true", 1, null]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "issue", action: ["closed"], once }, run: { kind: "github", flow: "deploy" } });
    assert.equal(rec.once, false, `on.once ${JSON.stringify(once)} is not an armed one-shot`);
  }
  for (const disarmed of [undefined, null, "spent", 42, ["at"]]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "issue", action: ["closed"], disarmed }, run: { kind: "github", flow: "deploy" } });
    assert.equal("disarmed" in rec, false, `on.disarmed ${JSON.stringify(disarmed)} is not a usable mark, so the key stays absent`);
  }
  // A malformed action list degrades member-wise like every other selector, and the record still renders.
  const junkAction = normalizeTriggerForDisplay({ on: { type: "issue", action: ["closed", 42, null] }, run: { kind: "github", flow: "deploy" } });
  assert.deepEqual(junkAction.action, ["closed"]);
});

test("normalizeTriggerForDisplay carries run.packages on all four kinds, with the opt-out polarity", () => {
  const entries = [
    { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/p", flow: "tidy" } },
    { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
    { on: { type: "pull_request", action: ["labeled"] }, run: { kind: "github", flow: "review" } },
  ];
  assert.deepEqual(
    entries.map((e) => normalizeTriggerForDisplay(e).packages),
    [true, true, true, true],
    "every kind loads the staged packages by default, so every kind must display it -- the OMITTED flag is the case the display used to miss",
  );
  assert.deepEqual(
    entries.map((e) => normalizeTriggerForDisplay({ ...e, run: { ...e.run, packages: false } }).packages),
    [false, false, false, false],
    "and every kind can decline",
  );

  // Only an explicit `false` withholds. A malformed value cannot reach the display at all -- parseTriggers
  // refuses a non-boolean fail-loud at load -- so the display MIRRORS the worker rather than inventing a
  // fails-closed state the running job would not agree with.
  for (const packages of [undefined, true, "false", 0, null]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", packages } });
    assert.equal(rec.packages, true, `run.packages ${JSON.stringify(packages)} is not a declination`);
  }
});

test("normalizeTriggerForDisplay carries run.image on all four kinds, with null as the default-image sentinel", () => {
  const entries = [
    { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/p", flow: "tidy" } },
    { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } },
    { on: { type: "pull_request", action: ["labeled"] }, run: { kind: "github", flow: "review" } },
  ];
  assert.deepEqual(
    entries.map((e) => normalizeTriggerForDisplay({ ...e, run: { ...e.run, image: "my-python:1.2.0" } }).image),
    ["my-python:1.2.0", "my-python:1.2.0", "my-python:1.2.0", "my-python:1.2.0"],
    "every kind can name its own image, so every kind must display it",
  );

  // Fail-soft, mirroring the worker (`job.image ?? config.jobImage`) rather than re-validating: parseTriggers
  // already refused anything that is not a non-empty string, so the display's job is to say "the deployment
  // default", never to invent a third state.
  for (const image of [undefined, "", "   ", 42, null, {}]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", image } });
    assert.equal(rec.image, null, `run.image ${JSON.stringify(image)} reads as the deployment default`);
  }
});

test("normalizeTriggerForDisplay carries run.command on all four kinds, fail-soft like flow", () => {
  const entries = [
    { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/p", command: "report weekly" } },
    { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", command: "triage" } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", command: "deploy prod" } },
    { on: { type: "pull_request", action: ["labeled"] }, run: { kind: "github", command: "review strict" } },
  ];
  assert.deepEqual(
    entries.map((e) => normalizeTriggerForDisplay(e).command),
    ["report weekly", "triage", "deploy prod", "review strict"],
    "every kind can dispatch a registered extension command, so every kind must display it",
  );
  assert.deepEqual(
    entries.map((e) => normalizeTriggerForDisplay(e).flow),
    [null, null, null, null],
    "a command trigger names no flow -- the shared parser makes the two mutually exclusive",
  );

  // Fail-soft with flow's EXACT test (a string passes, junk degrades to null): the shared parser
  // refuses anything else fail-loud at load, so the display mirrors the worker rather than inventing
  // a state the running system cannot be in -- the packages/image doctrine restated.
  for (const command of [undefined, 42, null, {}, ["x"]]) {
    const rec = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", command } });
    assert.equal(rec.command, null, `run.command ${JSON.stringify(command)} degrades to null`);
  }
});

test("readTriggers skips an entry that is not a usable { on, run } object (viewer degrades)", () => {
  const files = {
    "triggers.json": JSON.stringify({
      triggers: [
        { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } },
        "not-an-object",
        { on: { type: "unknown" }, run: { kind: "github", flow: "x" } },
        { run: { kind: "github", flow: "no-on" } },
      ],
    }),
  };
  const res = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) });
  assert.deepEqual(res.triggers, [{ type: "label", any: ["pi:frontend"], all: [], none: [], flow: "frontend-fix", command: null, packages: true, image: null, backend: null, excludeTools: null, skillsDir: null, instructions: false, resume: false, secrets: 0, secretsProfile: null, replicas: null, forge: "github", index: 0 }]);
});

test("readTriggers returns { invalid } when there is no triggers array", () => {
  const files = { "triggers.json": JSON.stringify({ schedules: [] }) };
  const res = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) });
  assert.ok(res.invalid, 'a file without a "triggers" array is invalid');
});

test("readTriggers returns { invalid } when the file is not valid JSON", () => {
  const files = { "triggers.json": "{ not valid json" };
  const res = readTriggers({ triggersPath: "/x/triggers.json", fs: fakeFs(files) });
  assert.ok(res.invalid);
});

test("readTriggers returns { missing:true } when the file is absent (viewer degrades)", () => {
  assert.deepEqual(readTriggers({ triggersPath: "/x/none.json", fs: triggerFs({}) }), { missing: true });
});

// ---- readStagedPackages (REQ-GLOBAL-PI-OVERLAY: what an armed trigger actually loads) ----

// The worker's frozen `readStageManifest({ globalPiDir, readFile, fileExists })` contract, faked: it never
// throws, and returns `{ stagedAt, packages: [{ name, version, dir }] }` or null.
const fakeManifest = (manifest) => (args) => {
  assert.equal(typeof args.globalPiDir, "string", "the reader is called with the overlay dir");
  assert.equal(typeof args.readFile, "function", "all filesystem access is injected by the admin");
  assert.equal(typeof args.fileExists, "function", "all filesystem access is injected by the admin");
  return manifest;
};

test("readStagedPackages lists the staged manifest as name@version", () => {
  const res = readStagedPackages({
    globalPiDir: "/srv/pi-global",
    readManifest: fakeManifest({
      stagedAt: "2026-07-27T10:00:00.000Z",
      packages: [
        { name: "pi-web-search", version: "1.4.2", dir: "pi-web-search" },
        { name: "pi-jira", version: "0.9.0", dir: "pi-jira" },
      ],
    }),
  });
  assert.deepEqual(res, { stagedAt: "2026-07-27T10:00:00.000Z", packages: ["pi-web-search@1.4.2", "pi-jira@0.9.0"] });
});

test("readStagedPackages reads a real manifest through the worker's own reader", () => {
  const dir = tempDir("pi-dispatch-overlay-");
  mkdirSync(join(dir, "packages"), { recursive: true });
  writeFileSync(
    join(dir, "packages", "packages.json"),
    JSON.stringify({ stagedAt: "2026-07-27T10:00:00.000Z", packages: [{ name: "pi-web-search", version: "1.4.2", dir: "pi-web-search" }] }),
  );
  // No injected reader: the production default is the worker's `readStageManifest`, so the admin and the
  // job path cannot drift on where the manifest lives or what it may contain.
  assert.deepEqual(readStagedPackages({ globalPiDir: dir }), { stagedAt: "2026-07-27T10:00:00.000Z", packages: ["pi-web-search@1.4.2"] });
});

test("readStagedPackages drops unusable entries and falls back to a bare name with no version", () => {
  const res = readStagedPackages({
    globalPiDir: "/srv/pi-global",
    readManifest: fakeManifest({ stagedAt: 42, packages: [{ name: "pi-unpinned" }, { version: "1.0.0" }, null, "nope"] }),
  });
  assert.deepEqual(res, { stagedAt: null, packages: ["pi-unpinned"] }, "a nameless/malformed entry is skipped, not fatal");
});

test("readStagedPackages returns the safe empty shape whenever the overlay or manifest is absent", () => {
  const empty = { stagedAt: null, packages: [] };
  assert.deepEqual(readStagedPackages({ globalPiDir: null }), empty, "no overlay configured");
  assert.deepEqual(readStagedPackages({ globalPiDir: "" }), empty, "an empty overlay path is no overlay");
  assert.deepEqual(readStagedPackages(), empty, "no arguments at all");
  assert.deepEqual(readStagedPackages({ globalPiDir: "/g", readManifest: fakeManifest(null) }), empty, "no manifest on disk");
  assert.deepEqual(readStagedPackages({ globalPiDir: "/g", readManifest: fakeManifest({ packages: "not-an-array" }) }), empty, "a malformed manifest");
  // The production default against an overlay dir that does not exist degrades the same way, never throws.
  assert.deepEqual(readStagedPackages({ globalPiDir: join(tmpdir(), "pi-global-absent-xyz") }), empty, "the production default degrades too");
});

test("readStagedPackages never throws when the manifest reader does", () => {
  const boom = () => {
    throw new Error("unreadable overlay");
  };
  assert.deepEqual(readStagedPackages({ globalPiDir: "/g", readManifest: boom }), { stagedAt: null, packages: [] });
});

test("readSettingsView returns the validated overlay via the worker's own reader", () => {
  const files = { "settings.json": JSON.stringify({ model: "m", dailyCap: 5 }) };
  const res = readSettingsView({ settingsFile: "/x/settings.json", fs: fakeFs(files) });
  assert.equal(res.path, "/x/settings.json");
  assert.deepEqual(res.overlay, { model: "m", dailyCap: 5 });
});

test("readSettingsView surfaces an invalid overlay without throwing (fail closed)", () => {
  const files = { "settings.json": JSON.stringify({ dailyCap: 0 }) };
  const res = readSettingsView({ settingsFile: "/x/settings.json", fs: fakeFs(files) });
  assert.ok(res.invalid, "an out-of-bounds key makes the whole overlay invalid");
});

test("listRunIds returns the sanitized ids from json filenames only", () => {
  const files = { "repeat_x_123.json": "{}", "local-abc.json": "{}", "x.log": "raw", "n.txt": "" };
  assert.deepEqual(listRunIds({ logsDir: "/logs", fs: fakeFs(files) }).sort(), ["local-abc", "repeat_x_123"]);
});

// ---- setQueuePaused ----

test("setQueuePaused pauses through one queue and closes it in finally", async () => {
  const calls = [];
  let closed = false;
  const makeQueueFn = () => ({
    async pause() {
      calls.push("pause");
    },
    async resume() {
      calls.push("resume");
    },
    async close() {
      closed = true;
    },
  });
  const res = await setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ smembers: async () => [], scan: async () => ["0", []], disconnect() {} }) });
  assert.deepEqual(res, { ok: true, paused: true, queues: ["pi-jobs"] });
  assert.deepEqual(calls, ["pause"], "pause, never resume");
  assert.equal(closed, true, "closed in finally");
});

test("setQueuePaused resumes when paused is false", async () => {
  const calls = [];
  const makeQueueFn = () => ({
    async pause() {
      calls.push("pause");
    },
    async resume() {
      calls.push("resume");
    },
    async close() {},
  });
  const res = await setQueuePaused({ url: "redis://x", paused: false, makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ smembers: async () => [], scan: async () => ["0", []], disconnect() {} }) });
  assert.deepEqual(res, { ok: true, paused: false, queues: ["pi-jobs"] });
  assert.deepEqual(calls, ["resume"]);
});

test("setQueuePaused returns { unreachable } and still closes when the queue is down", async () => {
  let closed = false;
  const makeQueueFn = () => ({
    async pause() {
      throw new Error("connection down");
    },
    async close() {
      closed = true;
    },
  });
  const res = await setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: () => ({ smembers: async () => [], disconnect() {} }) });
  assert.match(res.unreachable, /connection down/);
  assert.equal(closed, true, "closed in finally even on error");
});

// ---- writeSettings ----

/** An in-memory fs keyed by full path, supporting the read-modify-write path (read, mkdir, write tmp, rename). */
function memFs(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    readFileSync(path) {
      const p = String(path);
      if (!files.has(p)) {
        const e = new Error(`ENOENT: ${p}`);
        e.code = "ENOENT";
        throw e;
      }
      return files.get(p);
    },
    mkdirSync() {},
    writeFileSync(path, data) {
      files.set(String(path), data);
    },
    renameSync(from, to) {
      const f = String(from);
      if (!files.has(f)) {
        const e = new Error(`ENOENT: ${f}`);
        e.code = "ENOENT";
        throw e;
      }
      files.set(String(to), files.get(f));
      files.delete(f);
    },
  };
}

test("writeSettings merges into the existing overlay, preserving prior keys", () => {
  const path = "/s/settings.json";
  const fs = memFs({ [path]: JSON.stringify({ model: "m1", dailyCap: 5 }) });
  const res = writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, maxTurns: 12 }), fs });
  assert.deepEqual(res, { ok: true, overlay: { model: "m1", dailyCap: 5, maxTurns: 12 } });
  assert.deepEqual(JSON.parse(fs.files.get(path)), { model: "m1", dailyCap: 5, maxTurns: 12 });
});

test("writeSettings REFUSES over an invalid file instead of rebuilding it, so nothing in it is erased (#501)", () => {
  // It used to rebuild from {}: a file invalid only for a duplicate key lost its maxCostUsd and secretProfiles to the
  // next unrelated `set`, and jobs went from refused to running at the env cap or uncapped.
  const path = "/s/settings.json";
  for (const text of ["{ not valid json", '{"maxCostUsd":"1","maxCostUsd":"1","secretProfiles":{"vault":"/r"}}']) {
    const fs = memFs({ [path]: text });
    const res = writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, concurrency: 2 }), fs });
    assert.equal(res.ok, undefined);
    assert.match(res.invalid, /^the settings file is invalid \(.+\), so nothing was written and no key in it was lost\. Fix the file, or delete it to start from an empty overlay/);
    assert.equal(fs.files.get(path), text, "the file is byte-identical");
  }
  // A MISSING file is the normal empty overlay and still writes.
  const fs = memFs({});
  assert.deepEqual(writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, dailyCap: 7 }), fs }), { ok: true, overlay: { dailyCap: 7 } });
  // A BLANK file (whitespace or a byte-order mark only) holds nothing to lose, so it is written over like a missing one.
  for (const text of ["", "  \n\t", "\uFEFF", "\uFEFF \n"]) {
    const blank = memFs({ [path]: text });
    assert.deepEqual(writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, dailyCap: 7 }), fs: blank }), { ok: true, overlay: { dailyCap: 7 } }, JSON.stringify(text));
    assert.deepEqual(JSON.parse(blank.files.get(path)), { dailyCap: 7 });
  }
  // A text that is not blank but not valid either stays refused.
  assert.ok(writeSettings({ settingsFile: path, mutate: (o) => o, fs: memFs({ [path]: "\uFEFF x" }) }).invalid);
});

test("a settings file that cannot be READ is not blank, so writeSettings refuses and erases nothing (#540)", () => {
  // blankSettingsFile has two callers (writeSettings and the dispatch_set tool's pre-confirm check). A read error
  // read as blank would let a write replace a mode-000 file that still holds a cap with an overlay that has none.
  const path = "/s/settings.json";
  const held = '{"maxCostUsd":"1"}';
  for (const code of ["EACCES", "EISDIR", "EIO"]) {
    const fs = memFs({ [path]: held });
    fs.readFileSync = () => {
      const e = new Error(`${code}: ${path}`);
      e.code = code;
      throw e;
    };
    assert.equal(blankSettingsFile(path, fs), false, code);
    const res = writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, dailyCap: 7 }), fs });
    assert.equal(res.ok, undefined, code);
    assert.match(res.invalid, new RegExp(`^the settings file is invalid \\(settings file unreadable \\(${code}\\)\\), so nothing was written`), code);
    assert.equal(fs.files.get(path), held, `${code}: the file still holds its cap`);
  }
  // The helper's own answers, for contrast: blank text is blank, a key is not, and a missing file is not either.
  assert.equal(blankSettingsFile(path, memFs({ [path]: "\uFEFF \n" })), true);
  assert.equal(blankSettingsFile(path, memFs({ [path]: held })), false);
  assert.equal(blankSettingsFile(path, memFs({})), false);
});

test("writeSettings passes through writeOverlay's { invalid } and leaves the file untouched", () => {
  const path = "/s/settings.json";
  const fs = memFs({ [path]: JSON.stringify({ model: "m1" }) });
  const res = writeSettings({ settingsFile: path, mutate: (o) => ({ ...o, dailyCap: 0 }), fs });
  assert.ok(res.invalid);
  assert.ok(res.invalid.includes("dailyCap"));
  assert.deepEqual(JSON.parse(fs.files.get(path)), { model: "m1" }, "original overlay untouched (validate-before-write)");
});

// ---- revParseHead ----

test("revParseHead trims the HEAD sha and returns null on empty or error", () => {
  assert.equal(revParseHead("/x", { exec: () => "deadbeefcafe\n" }), "deadbeefcafe");
  assert.equal(revParseHead("/x", { exec: () => "   \n" }), null, "whitespace-only -> null");
  assert.equal(
    revParseHead("/x", {
      exec: () => {
        throw new Error("not a git repository");
      },
    }),
    null,
    "git error -> null (never throws)",
  );
});

// ---- enqueueDispatchRun ----

/**
 * A default set of injected fakes for the happy AI-invoked path, each overridable per test. `makeQueueFn`
 * returns a fake whose `add` records the enqueue (enqueueLocalJob is the real function calling `queue.add`);
 * the redis fake models an INCR-then-EXPIRE rolling-hour bucket; the clock is fixed. `env` carries no roots
 * by default (so the AI allowlist fails closed unless a test supplies one).
 */
function dispatchFakes(overrides = {}) {
  const added = [];
  const redisCmds = [];
  const gateCalls = [];
  const revCalls = [];
  const fakes = {
    env: { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_PER_HOUR: "3" },
    makeQueueFn: () => ({
      async add(name, data, opts) {
        added.push({ name, data, opts });
        return {};
      },
      // The read back after the add (`enqueueLocalJobReporting`): none stored reads as created.
      async getJob() {
        return undefined;
      },
      async close() {},
    }),
    parseConnectionFn: () => ({}),
    gitDirtyFn: () => false,
    localRepoProblemFn: () => null,
    revParseHeadFn: (folder) => {
      revCalls.push(folder);
      return "deadbeef";
    },
    readFlowGateFn: async ({ folder, flow, sha }) => {
      gateCalls.push({ folder, flow, sha });
      return { gate: "allow" };
    },
    redisFn: () => ({
      async eval(_script, _keys, k, ttl) {
        redisCmds.push(["eval", k, ttl]);
        return 1;
      },
      disconnect() {
        redisCmds.push(["disconnect"]);
      },
    }),
    now: () => Date.UTC(2026, 6, 22, 10, 30, 0),
    ...overrides,
  };
  return { fakes, added, redisCmds, gateCalls, revCalls };
}

/** A real temp folder nested under a (realpath'd) root, so the allowlist's realpath+containment resolves. */
function tempRootAndFolder(tag) {
  const root = realpathSync(tempDir(tag));
  const folder = join(root, "repo");
  mkdirSync(folder);
  return { root, folder };
}

test("enqueueDispatchRun refuses a flowless trigger (flow required, both paths)", async () => {
  const { fakes } = dispatchFakes();
  const res = await enqueueDispatchRun({ folder: "/any", flow: "", task: "t", aiInvoked: true, ...fakes });
  assert.match(res.refused, /no flow/);
});

test("enqueueDispatchRun refuses a slash-leading flow (a command, not a flow) on BOTH paths, message pinned in full", async () => {
  // The FULL string is the pin (the vocabulary-append lesson: a prefix match stays silently green
  // through a wording drift). Both the dispatch_run tool error and the operator's `/dispatch run`
  // notice surface it verbatim, and everywhere else the command exclusion is structural (no command
  // param exists), so this message is the one place the refusal explains itself.
  const refusal =
    "flow '/wf run' names a command, not a flow — commands are not AI-triggerable; a registered extension command runs only from a reviewed triggers.json entry (run.command)";
  for (const aiInvoked of [true, false]) {
    const { fakes, added } = dispatchFakes();
    const res = await enqueueDispatchRun({ folder: "/any", flow: "/wf run", task: "t", aiInvoked, ...fakes });
    assert.equal(res.refused, refusal, `aiInvoked:${aiInvoked} refuses with the readable message`);
    assert.equal(added.length, 0, "nothing was enqueued");
  }
  // The check reads the TRIMMED form, so leading whitespace cannot smuggle a command past it.
  const ws = await enqueueDispatchRun({ folder: "/any", flow: "  /wf", task: "t", aiInvoked: false, ...dispatchFakes().fakes });
  assert.match(ws.refused, /names a command, not a flow/);
});

test("enqueueDispatchRun (aiInvoked) refuses a folder outside PI_DISPATCH_RUN_ROOTS (default [] fails closed)", async () => {
  const { fakes, added } = dispatchFakes({ env: { VALKEY_URL: "redis://x" } }); // no roots -> []
  const res = await enqueueDispatchRun({ folder: "/etc", flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.match(res.refused, /PI_DISPATCH_RUN_ROOTS/);
  assert.equal(added.length, 0);
});

test("enqueueDispatchRun (aiInvoked) enqueues on the happy path: in-roots, clean, gate allow, under the limit", async () => {
  const { root, folder } = tempRootAndFolder("dr-happy-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  const { fakes, added, gateCalls, redisCmds } = dispatchFakes({ env });
  const res = await enqueueDispatchRun({ folder, flow: "fix", task: "do the thing", aiInvoked: true, ...fakes });
  assert.equal(res.ok, true);
  assert.ok(typeof res.jobId === "string" && res.jobId.startsWith("local-"), "returns the local job id");
  assert.equal(added.length, 1, "enqueued exactly one job");
  assert.equal(added[0].data.folder, folder);
  assert.equal(added[0].data.flow, "fix");
  assert.equal(added[0].data.task, "do the thing");
  assert.equal(added[0].data.chainDepth, undefined, "root run: no chainDepth pinned");
  assert.equal(added[0].data.parentJobId, undefined, "root run: no parentJobId");
  assert.equal(gateCalls.length, 1, "flow gate consulted at the resolved sha");
  assert.equal(gateCalls[0].sha, "deadbeef", "gate uses the pre-agent HEAD sha, not a pinned one");
  assert.ok(
    redisCmds.some((c) => c[0] === "eval"),
    "rate limit ran its count",
  );
});

test("enqueueDispatchRun refuses a dirty tree and a non-repo (both paths, no force)", async () => {
  const { root, folder } = tempRootAndFolder("dr-dirty-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  const dirty = await enqueueDispatchRun({
    folder,
    flow: "fix",
    task: "t",
    aiInvoked: true,
    ...dispatchFakes({ env, gitDirtyFn: () => true }).fakes,
  });
  assert.match(dirty.refused, /uncommitted changes/);
  const nonRepo = await enqueueDispatchRun({
    folder,
    flow: "fix",
    task: "t",
    aiInvoked: true,
    ...dispatchFakes({ env, gitDirtyFn: () => null }).fakes,
  });
  assert.match(nonRepo.refused, /not a usable git repository/);
  // One whose changes were not found is a repository all the same, and says what can be done.
  for (const word of Object.keys(CHANGES_NOT_KNOWN)) {
    const { refused } = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...dispatchFakes({ env, gitDirtyFn: async () => word }).fakes });
    assert.equal(refused, CHANGES_NOT_KNOWN[word](folder));
  }
});

// Issue #524: the worker's folder rule, shared. A subfolder of a repository passed `gitDirty` (git status answers from
// any depth) and was queued for the worker to refuse; an unborn HEAD likewise. Driven through the REAL rule.
test("enqueueDispatchRun refuses a subfolder of a repository, a plain folder and an empty repository, on both paths, before queueing (#524)", async () => {
  const { execFileSync } = await import("node:child_process");
  const { localRepoProblem } = await import("@edgehero/pi-dispatch/git-dirty");
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
  const { root, folder: repo } = tempRootAndFolder("dr-rule-");
  execFileSync("git", ["-C", repo, "init", "-q"], { env: gitEnv });
  writeFileSync(join(repo, "f.txt"), "x\n");
  execFileSync("git", ["-C", repo, "add", "-A"], { env: gitEnv });
  execFileSync("git", ["-C", repo, "commit", "-qm", "init"], { env: gitEnv });
  const sub = join(repo, "pkg");
  mkdirSync(sub);
  const plain = join(root, "plain");
  mkdirSync(plain);
  const empty = join(root, "empty");
  mkdirSync(empty);
  execFileSync("git", ["-C", empty, "init", "-q"], { env: gitEnv });
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  for (const [folder, said] of [[sub, /is not the root of a git repository/], [plain, /is not a git repository/], [empty, /no commit yet/]]) {
    for (const aiInvoked of [true, false]) {
      const { fakes, added } = dispatchFakes({ env, localRepoProblemFn: localRepoProblem });
      const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked, ...fakes });
      assert.match(res.refused ?? "", said, `${folder} aiInvoked:${aiInvoked}`);
      assert.equal(res.refused, localRepoProblem(folder), "the worker's own sentence, not a restatement");
      assert.equal(added.length, 0, "nothing was enqueued");
    }
  }
  const { fakes, added } = dispatchFakes({ env, localRepoProblemFn: localRepoProblem });
  const ok = await enqueueDispatchRun({ folder: repo, flow: "fix", task: "t", aiInvoked: false, ...fakes });
  assert.equal(ok.ok, true, "the repository's root is accepted");
  assert.equal(added.length, 1);
});

test("enqueueDispatchRun says a swallowed duplicate queued nothing, with the shared sentence (#524)", async () => {
  const { swallowedRunSentence } = await import("@edgehero/pi-dispatch/queue");
  const stored = new Map();
  const makeQueueFn = () => ({
    async add(_name, data, opts) {
      // BullMQ keeps the first add of an id and drops the rest; the stored data carries the first call's nonce.
      if (!stored.has(opts.jobId)) stored.set(opts.jobId, { data, timestamp: 1000, getState: async () => "completed" });
      return { id: opts.jobId, timestamp: 1000 };
    },
    async getJob(id) {
      return stored.get(id);
    },
    async close() {},
  });
  const first = await enqueueDispatchRun({ folder: "/f", flow: "fix", task: "t", aiInvoked: false, ...dispatchFakes({ makeQueueFn }).fakes });
  assert.deepEqual(first, { ok: true, jobId: first.jobId }, "a created job is said as before");
  const second = await enqueueDispatchRun({ folder: "/f", flow: "fix", task: "t", aiInvoked: false, ...dispatchFakes({ makeQueueFn }).fakes });
  assert.equal(second.deduplicated, true);
  assert.equal(second.jobId, first.jobId);
  assert.deepEqual(second.existing, { queuedAt: 1000, state: "completed" });
  assert.equal(second.said, swallowedRunSentence(first.jobId, { queuedAt: 1000, state: "completed" }));
  assert.match(second.said, /\(completed\); nothing new was queued\.$/);
});

test("index.ts never says queued for a swallowed duplicate, on the tool or the command (#524)", () => {
  const src = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  const actions = readFileSync(new URL("../src/console/actions.mjs", import.meta.url), "utf8");
  assert.match(actions, /if \(res\?\.deduplicated\) return \{ invalid: `An equivalent run is already queued; nothing new was queued\. \$\{START_USED\}` \};/);
  const adapter = readFileSync(new URL("../src/tool-actions.mjs", import.meta.url), "utf8");
  assert.match(adapter, /if \(!result\?\.ok[^]*?throw new Error\(result\?\.invalid/);
  assert.match(src, /if \(res\.deduplicated\) \{\n\s*notify\?\.\(res\.said, "info"\);\n\s*return;\n\s*\}\n\s*notify\?\.\(`queued \$\{res\.jobId\}/);
});

test("enqueueDispatchRun (aiInvoked) refuses when the flow gate denies or has no skill", async () => {
  const { root, folder } = tempRootAndFolder("dr-gate-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  for (const gate of ["deny", "no-skill"]) {
    const { fakes } = dispatchFakes({ env, readFlowGateFn: async () => ({ gate }) });
    const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
    assert.match(res.refused, /not AI-triggerable/);
    assert.match(res.refused, /ai-trigger: allow/, `${gate} refusal names the required opt-in`);
  }
});

test("enqueueDispatchRun (aiInvoked) says of a folder that holds something else than its commit says that, and not that a flow is closed", async () => {
  const { root, folder } = tempRootAndFolder("dr-altered-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  const { fakes } = dispatchFakes({ env, readFlowGateFn: async () => ({ gate: "deny", altered: true }) });
  const { refused } = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.match(refused, /holds something else than its commit says.*git fsck/);
  assert.doesNotMatch(refused, /ai-trigger/);
});

test("one page's reads of git share one time, each has its own, and past it a folder is one that was not read", () => {
  let at = 0;
  const asked = [];
  const exec = (cost) => (_file, args, { timeout, killSignal }) => { asked.push([timeout, killSignal]); at += cost; return `${args.at(-1)}\n`; };
  const time = gitPageTime({ eachMs: 2_000, pageMs: 5_000, now: () => at });
  assert.equal(revParseHead("/a", { exec: exec(1_900), time }), "HEAD");
  assert.equal(revParseHead("/b", { exec: exec(1_900), time }), "HEAD");
  assert.equal(revParseHead("/c", { exec: exec(1_200), time }), "HEAD");
  assert.deepEqual(asked, [[2_000, "SIGKILL"], [2_000, "SIGKILL"], [1_200, "SIGKILL"]]);
  assert.equal(revParseHead("/d", { exec: exec(1), time }), null, "nothing is started any more");
  assert.equal(asked.length, 3);
  assert.deepEqual(readFolderSkills({ folder: "/d", exec: exec(1), time }), { head: null, skills: [], truncated: false, unreachable: "not-a-git-repo" });
  // Every folder of a page is read in the one time.
  const times = new Set();
  collectGraphInputs({ triggers: [{ type: "cron", folder: "/a" }, { type: "cron", folder: "/b" }], readFolder: ({ time: one }) => { times.add(one); return {}; } });
  assert.equal(times.size, 1);
  assert.equal([...times][0] === undefined, false);
});

test("enqueueDispatchRun (aiInvoked) refuses (gate never consulted) when HEAD cannot be resolved", async () => {
  const { root, folder } = tempRootAndFolder("dr-nohead-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  let gateCalled = false;
  const { fakes } = dispatchFakes({
    env,
    revParseHeadFn: () => null,
    readFlowGateFn: async () => {
      gateCalled = true;
      return { gate: "allow" };
    },
  });
  const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.match(res.refused, /not AI-triggerable/);
  assert.equal(gateCalled, false, "no sha -> the object-store gate is never read");
});

test("enqueueDispatchRun (aiInvoked) refuses over the per-hour rate limit; INCR-then-compare, EXPIRE on first", async () => {
  const { root, folder } = tempRootAndFolder("dr-rate-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "2" };
  const cmds = [];
  const redisFn = () => ({
    async eval(_script, _keys, k) {
      cmds.push(["incr", k]);
      return 3; // already over the cap of 2
    },
    disconnect() {
      cmds.push(["disconnect"]);
    },
  });
  const { fakes, added } = dispatchFakes({ env, redisFn });
  const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.match(res.refused, /hourly limit \(2\) reached/);
  assert.equal(added.length, 0, "over the limit: nothing enqueued");
  const key = cmds.find((c) => c[0] === "incr")[1];
  assert.match(key, /^dispatch-run:\d{4}-\d{2}-\d{2}-\d{2}$/, "rolling-hour bucket key shape");
  assert.ok(cmds.some((c) => c[0] === "disconnect"), "redis client closed in finally");
});

test("enqueueDispatchRun counts a start and sets its hour's expiry in one script on a bounded client that fails fast, never as two commands (#961, #987)", async () => {
  const { root, folder } = tempRootAndFolder("dr-expire-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "5" };
  const cmds = [];
  const made = [];
  const redisFn = (_url, options) => {
    made.push(options);
    return {
      async eval(...args) {
        cmds.push(["eval", ...args]);
        return 1;
      },
      async incr() {
        cmds.push(["incr"]);
        return 1;
      },
      async expire() {
        cmds.push(["expire"]);
      },
      disconnect() {},
    };
  };
  const { fakes } = dispatchFakes({ env, redisFn });
  await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.equal(cmds.length, 1, "one command: an EXPIRE of its own could be lost and leave the hour's key without an end");
  const [name, script, keys, key, ttl] = cmds[0];
  assert.deepEqual([name, script, keys, ttl], ["eval", DISPATCH_RUN_COUNT_SCRIPT, 1, 7200]);
  assert.match(key, /^dispatch-run:\d{4}-\d{2}-\d{2}-\d{2}$/);
  assert.match(DISPATCH_RUN_COUNT_SCRIPT, /INCR[\s\S]*EXPIRE/);
  // Each command bound, and since issue #987 fail fast and connected first, as the budget writes' client is: the
  // console's bounded client keeps its offline queue, where a count on a Valkey that refused the connection waited
  // out the whole bound before it said nothing was counted.
  assert.deepEqual(made, [{ failFast: true, lazyConnect: true, commandTimeoutMs: 5000, disconnectTimeoutMs: 0 }]);
  // The preview's read is asked on the same kind.
  const { checkDispatchRun } = await import("../src/read-model.mjs");
  const reads = [];
  const read = await checkDispatchRun({ folder, flow: "fix", consumeRate: false, ...fakes, redisFn: (_url, options) => (reads.push(options), { get: async () => "2", disconnect() {} }) });
  assert.deepEqual(read, {});
  assert.deepEqual(reads, made);
});

test("the hour's allowance gives its client's connect the command bound's 5 seconds, or the bound it is handed, and counts nothing past it (#987)", async (t) => {
  const { checkDispatchRun } = await import("../src/read-model.mjs");
  const { root, folder } = tempRootAndFolder("dr-connect-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "5" };
  // A Valkey that takes the connection and answers nothing: the client's connect never settles.
  let asked = 0;
  let dropped = 0;
  const { fakes } = dispatchFakes({ env, redisFn: () => ({ status: "wait", on() {}, connect: () => new Promise(() => {}), eval: async () => ((asked += 1), 1), get: async () => ((asked += 1), "0"), disconnect() { dropped += 1; } }) });
  const started = (extra) => {
    let settled = null;
    checkDispatchRun({ folder, flow: "fix", ...fakes, ...extra }).then((value) => (settled = value));
    return () => settled;
  };
  const turn = () => new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  // The bound it is handed.
  const short = started({ connectTimeoutMs: 80 });
  await turn();
  t.mock.timers.tick(79);
  await turn();
  assert.equal(short(), null, "not before its bound");
  t.mock.timers.tick(1);
  await turn();
  assert.deepEqual(short(), { unreachable: "Valkey did not connect within 0.08 seconds" });
  // Its own: the client's command bound, 5 seconds, which is when a count that waited in an offline queue ended. A
  // longer one held a paid start's confirm on such a Valkey for as long as it was.
  for (const consumeRate of [true, false]) {
    const usual = started({ consumeRate });
    await turn();
    t.mock.timers.tick(4999);
    await turn();
    assert.equal(usual(), null, "not before 5 seconds");
    t.mock.timers.tick(1);
    await turn();
    assert.deepEqual(usual(), { unreachable: "Valkey did not connect within 5 seconds" });
  }
  assert.equal(asked, 0, "nothing was counted or read on a client that never connected");
  assert.equal(dropped, 3, "and each client was dropped at its bound");
});

test("a dispatch run's allowance on a Valkey that refuses the connection answers at once with nothing counted, at the count and at the preview's read (#987)", async () => {
  const { checkDispatchRun } = await import("../src/read-model.mjs");
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const { createServer } = await import("node:net");
  // A loopback port nothing listens on: bound, then closed.
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  const { root, folder } = tempRootAndFolder("dr-refused-");
  const env = { VALKEY_URL: `redis://127.0.0.1:${port}`, PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "5" };
  const { fakes } = dispatchFakes({ env, redisFn: makeRedisClient });
  for (const consumeRate of [true, false]) {
    const t0 = Date.now();
    const res = await checkDispatchRun({ folder, flow: "fix", consumeRate, ...fakes });
    const ms = Date.now() - t0;
    // Unreachable, and no word of a start that may be used: the count never left, so nothing can have been counted.
    assert.deepEqual(Object.keys(res), ["unreachable"], JSON.stringify(res));
    assert.equal(typeof res.unreachable, "string");
    // The console's bounded client held this for its whole command bound, 5 seconds.
    assert.ok(ms < 1500, `${ms} ms`);
  }
  // And the run's enqueue ends there: Valkey unreachable, with nothing sent to any queue.
  let queues = 0;
  const t0 = Date.now();
  const run = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes, makeQueueFn: () => ((queues += 1), { add: async () => ({}), close: async () => {} }) });
  assert.deepEqual(Object.keys(run), ["unreachable"], JSON.stringify(run));
  assert.equal(queues, 0, "no queue was opened for a start that was not counted");
  assert.ok(Date.now() - t0 < 1500);
});

test("enqueueDispatchRun (aiInvoked) refuses entirely when the per-hour cap is 0, without touching redis", async () => {
  const { root, folder } = tempRootAndFolder("dr-zero-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "0" };
  let redisTouched = false;
  const { fakes } = dispatchFakes({
    env,
    redisFn: () => {
      redisTouched = true;
      return { async incr() { return 1; }, async expire() {}, disconnect() {} };
    },
  });
  const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.match(res.refused, /hourly limit \(0\) reached/);
  assert.equal(redisTouched, false, "a disabled tool refuses without opening a redis connection");
});

test("enqueueDispatchRun says a run may or may not have been queued when its add was started and threw, and nothing was queued only of Valkey's own refusal (#961)", async () => {
  const { root, folder } = tempRootAndFolder("dr-unreach-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  const failing = (error) => {
    const seen = { closed: false };
    const { fakes } = dispatchFakes({
      env,
      makeQueueFn: () => ({
        async add() {
          throw error;
        },
        async close() {
          seen.closed = true;
        },
      }),
    });
    return { fakes, seen };
  };
  // Whatever an add throws once it was started, but Valkey's own answer: the run may be queued, so never "unreachable",
  // which every surface words as nothing changed.
  // The start was counted against the hour before the add, and is never given back: said (issue #987), as Fire now says
  // it, within what an audit row keeps of a reason.
  const counted = "the run may or may not have been queued and one start of this hour was used: the queue did not confirm it. Preview it again first: the preview says when one is already queued or running";
  assert.ok([...counted].length <= CONSOLE_AUDIT_FIELD_MAX, `${[...counted].length} code points`);
  for (const error of [new Error("connection down"), Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true })]) {
    const { fakes, seen } = failing(error);
    const res = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
    assert.deepEqual(res, { invalid: counted, partial: true });
    assert.equal(seen.closed, true, "queue closed in finally even on error");
    // The operator's own run counts nothing against the hour, and says nothing of a start.
    const own = failing(error);
    assert.deepEqual(await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: false, ...own.fakes }), { invalid: "the run may or may not have been queued: the queue did not confirm it. Preview it again first: the preview says when one is already queued or running", partial: true });
  }
  const { fakes, seen } = failing(Object.assign(new Error("READONLY You can't write against a read only replica."), { name: "ReplyError" }));
  const refused = await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: true, ...fakes });
  assert.deepEqual(refused, { invalid: "Nothing was queued and one start of this hour's dispatch_run allowance was used: READONLY You can't write against a read only replica", partial: true });
  // The operator's own run counts nothing against the hour, so its refusal stays the plain one.
  const plain = failing(Object.assign(new Error("READONLY"), { name: "ReplyError" }));
  assert.deepEqual(await enqueueDispatchRun({ folder, flow: "fix", task: "t", aiInvoked: false, ...plain.fakes }), { unreachable: "READONLY; nothing was queued" });
  assert.equal(seen.closed, true);
});

test("enqueueDispatchRun (operator, aiInvoked:false) skips allowlist/gate/rate-limit but STILL refuses a dirty tree", async () => {
  let gateCalled = false;
  let redisCalled = false;
  let revCalled = false;
  const { fakes } = dispatchFakes({
    env: { VALKEY_URL: "redis://x" }, // no roots: an AI trigger would refuse, but the operator path skips the allowlist
    gitDirtyFn: () => true,
    revParseHeadFn: () => {
      revCalled = true;
      return "abc";
    },
    readFlowGateFn: async () => {
      gateCalled = true;
      return { gate: "allow" };
    },
    redisFn: () => {
      redisCalled = true;
      return { async incr() { return 1; }, async expire() {}, disconnect() {} };
    },
  });
  const res = await enqueueDispatchRun({ folder: "/anywhere", flow: "fix", task: "t", aiInvoked: false, ...fakes });
  assert.match(res.refused, /uncommitted changes/, "the dirty guard fires on the operator path too");
  assert.equal(revCalled, false, "operator path never resolves HEAD for the gate");
  assert.equal(gateCalled, false, "operator path never reads the flow gate");
  assert.equal(redisCalled, false, "operator path never touches the rate limiter");
});

test("enqueueDispatchRun (operator, aiInvoked:false) enqueues a clean tree with no allowlist/gate/rate-limit", async () => {
  let gateCalled = false;
  let redisCalled = false;
  const { fakes, added } = dispatchFakes({
    env: { VALKEY_URL: "redis://x" }, // no roots at all
    gitDirtyFn: () => false,
    readFlowGateFn: async () => {
      gateCalled = true;
      return { gate: "allow" };
    },
    redisFn: () => {
      redisCalled = true;
      return { async incr() { return 1; }, async expire() {}, disconnect() {} };
    },
  });
  const res = await enqueueDispatchRun({ folder: "/anywhere", flow: "fix", task: "t", aiInvoked: false, ...fakes });
  assert.equal(res.ok, true);
  assert.equal(added.length, 1, "enqueued one job");
  assert.equal(added[0].data.task, "t");
  assert.equal(gateCalled, false);
  assert.equal(redisCalled, false);
});

test("enqueueDispatchRun never writes task text to any log line (PII discipline)", async () => {
  const { root, folder } = tempRootAndFolder("dr-pii-");
  const env = { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_ROOTS: root, PI_DISPATCH_RUN_PER_HOUR: "3" };
  const marker = "SUPER_SECRET_TASK_MARKER";
  const captured = [];
  const orig = { log: console.log, error: console.error, warn: console.warn, info: console.info };
  console.log = console.error = console.warn = console.info = (...a) => captured.push(a.map(String).join(" "));
  try {
    const { fakes } = dispatchFakes({ env });
    const res = await enqueueDispatchRun({ folder, flow: "fix", task: marker, aiInvoked: true, ...fakes });
    assert.equal(res.ok, true);
  } finally {
    Object.assign(console, orig);
  }
  assert.ok(!captured.some((line) => line.includes(marker)), "task text must never reach a log line");
});

test("normalizeTriggerForDisplay carries the forge a webhook trigger names, and null on cron", () => {
  const gl = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "gitlab", flow: "fix" } });
  assert.equal(gl.forge, "gitlab");
  const gh = normalizeTriggerForDisplay({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } });
  assert.equal(gh.forge, "github");
  // A cron trigger carries no `forge` key at all -- not "local", and not null-as-a-value. The field
  // answers "which forge does this listen to", and cron listens to none; inventing an answer would make
  // the cron record claim a fact it does not have.
  const cron = normalizeTriggerForDisplay({ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "tidy" } });
  assert.equal("forge" in cron, false, "a cron trigger has no forge to report");

  // Fail-soft, not re-validating: an unknown kind is shown as written. The worker refuses to boot on it,
  // and the panel echoing the operator's own value is how they see WHY.
  const odd = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "bitbucket", flow: "fix" } });
  assert.equal(odd.forge, "bitbucket");
});

test("normalizeTriggerForDisplay carries run.resume, and only an explicit true arms it", () => {
  // The read model is where the polarity actually lives; the renderer only reads the boolean it is given.
  // Without an ARMED fixture here, forcing this field to false would leave every test green while the
  // panel silently stopped badging the disclosure -- which is exactly the shape of the [packages] defect.
  const armed = normalizeTriggerForDisplay({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true } });
  assert.equal(armed.resume, true);

  // Opt-IN, so anything short of an explicit true is a cold start -- the OPPOSITE of `packages`, which is
  // an opt-out and therefore true unless explicitly declined. Both are asserted on one record so the two
  // polarities cannot be "harmonised" by someone reading only one of them.
  for (const value of [undefined, false, "true", 1, null]) {
    const t = normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "f", resume: value } });
    assert.equal(t.resume, false, `resume ${JSON.stringify(value)} must not arm the badge`);
    assert.equal(t.packages, true, "packages is an opt-OUT and stays true here -- the polarities are deliberately opposite");
  }
});

// ---- scanRunRecords (the cost fold's bounded scan) ----

test("scanRunRecords returns every in-window record -- the scan is bounded by time, not the 50-record display clamp", () => {
  const nowMs = Date.parse("2026-07-10T00:00:00.000Z");
  const files = {};
  for (let i = 0; i < 60; i++) {
    files[`j${i}.json`] = JSON.stringify({ jobId: `j${i}`, endedAt: "2026-07-09T00:00:00.000Z" });
  }
  const res = scanRunRecords({ logsDir: "/logs", sinceMs: nowMs - 5 * 86400000, nowMs, fs: fakeFs(files) });
  assert.equal(res.length, 60, "all 60 records return -- listRuns' 1..50 clamp is a display concern, not a scan bound");
});

test("scanRunRecords filters on endedAt with startedAt fallback, and drops a record with no usable timestamp", () => {
  const nowMs = Date.parse("2026-07-10T00:00:00.000Z");
  const sinceMs = Date.parse("2026-07-05T00:00:00.000Z");
  const files = {
    "in.json": JSON.stringify({ jobId: "in", endedAt: "2026-07-07T00:00:00.000Z" }),
    "out.json": JSON.stringify({ jobId: "out", endedAt: "2026-07-01T00:00:00.000Z" }),
    "started.json": JSON.stringify({ jobId: "started", endedAt: null, startedAt: "2026-07-08T00:00:00.000Z" }),
    "started-out.json": JSON.stringify({ jobId: "started-out", endedAt: null, startedAt: "2026-07-02T00:00:00.000Z" }),
    "no-ts.json": JSON.stringify({ jobId: "no-ts", endedAt: null, startedAt: null }),
  };
  const ids = scanRunRecords({ logsDir: "/logs", sinceMs, nowMs, fs: fakeFs(files) })
    .map((r) => r.jobId)
    .sort();
  assert.deepEqual(ids, ["in", "started"], "endedAt governs; startedAt only stands in when endedAt is null; timestampless records cannot be windowed");
});

test("scanRunRecords hard-caps the window at 92 days even when sinceMs asks for more", () => {
  const nowMs = Date.parse("2026-07-10T00:00:00.000Z");
  const files = {
    "recent.json": JSON.stringify({ jobId: "recent", endedAt: "2026-07-01T00:00:00.000Z" }),
    "ancient.json": JSON.stringify({ jobId: "ancient", endedAt: "2026-04-01T00:00:00.000Z" }), // 100 days back
  };
  const res = scanRunRecords({ logsDir: "/logs", sinceMs: nowMs - 120 * 86400000, nowMs, fs: fakeFs(files) });
  assert.deepEqual(
    res.map((r) => r.jobId),
    ["recent"],
    "a keep-forever deployment (PI_LOG_RETENTION_DAYS=0) still folds at most a quarter",
  );
});

test("scanRunRecords: a missing dir is a normal empty history; any other readdir error is { unreachable }", () => {
  assert.deepEqual(scanRunRecords({ logsDir: "/nope", sinceMs: 0, fs: fakeFs({}, { readdirError: { code: "ENOENT" } }) }), []);
  const res = scanRunRecords({ logsDir: "/logs", sinceMs: 0, fs: fakeFs({}, { readdirError: { code: "EACCES" } }) });
  assert.match(res.unreachable, /EACCES/);
});

test("scanRunRecords skips a record deleted between scan and read (reaper race), non-JSON text, and non-json files", () => {
  const nowMs = Date.parse("2026-07-10T00:00:00.000Z");
  const files = {
    "a.json": JSON.stringify({ jobId: "a", endedAt: "2026-07-09T00:00:00.000Z" }),
    "b.json": { __throw: true, code: "ENOENT", message: "gone" },
    "c.json": "{ not valid json",
    "d.log": "raw container output",
  };
  assert.deepEqual(
    scanRunRecords({ logsDir: "/logs", sinceMs: nowMs - 86400000, nowMs, fs: fakeFs(files) }).map((r) => r.jobId),
    ["a"],
  );
});

test("normalizeTriggerForDisplay surfaces replicas on the webhook kinds, and null is the one-run default", () => {
  // `> 1` rather than `!== undefined`: the only thing worth rendering is a trigger that MULTIPLIES SPEND.
  // `null` is the same "resolves the deployment behaviour" sentinel flow/model/image use.
  const label = normalizeTriggerForDisplay({ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix", replicas: 2 } });
  assert.equal(label.replicas, 2);
  const comment = normalizeTriggerForDisplay({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", replicas: 3 } });
  assert.equal(comment.replicas, 3);
  const pr = normalizeTriggerForDisplay({ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review", replicas: 2 } });
  assert.equal(pr.replicas, 2);

  const plain = normalizeTriggerForDisplay({ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix" } });
  assert.equal(plain.replicas, null, "an unflagged trigger renders as one run per delivery");

  // Fail-soft, like the rest of this normalizer: a value the loader would have refused renders as the
  // default rather than throwing inside a viewer.
  for (const bad of [1, 0, "2", 2.5, null, {}]) {
    assert.equal(normalizeTriggerForDisplay({ on: { type: "label", any: ["b"] }, run: { kind: "github", flow: "f", replicas: bad } }).replicas, null, `replicas=${JSON.stringify(bad)}`);
  }

  // A cron entry can never carry one, so it has no key -- the same absence `forge` has there.
  const cron = normalizeTriggerForDisplay({ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t" } });
  assert.equal("replicas" in cron, false);
});

// ---------------------------------------------------------------------------------------------------
// The graph read-model (issue #54)
// ---------------------------------------------------------------------------------------------------

test("GRAPH_LIMITS is the LITERAL reviewed numbers, frozen", () => {
  // The PI_LIMITS lesson (worker/test/materialize.test.mjs): a constant-derived test is correct at any
  // value and therefore blind to a change IN that value. If you are here because this went red, change
  // the numbers on purpose and say why in the commit body.
  assert.deepEqual(
    { ...GRAPH_LIMITS },
    { maxFoldersScanned: 16, maxSkillsPerFolder: 64, maxSkillBytes: 65536, maxMentionScanBytes: 32768, maxEdges: 200, windowDays: 30, maxReposListed: 5, maxStagedSkills: 64 },
  );
  assert.ok(Object.isFrozen(GRAPH_LIMITS));
});

test("resolvePaths mirrors the chain caps from env with the worker's own defaults", () => {
  // The defaults are IMPORTED, not retyped: a graph stating "depth <= 1" while the worker enforces
  // another number is the exact dishonesty the view exists to remove, so there is no second literal
  // anywhere to drift.
  assert.equal(resolvePaths({}).chainDepthMax, CHAIN_DEPTH_MAX_DEFAULT);
  assert.equal(resolvePaths({}).chainMaxPerJob, CHAIN_MAX_PER_JOB_DEFAULT);
  assert.equal(resolvePaths({ PI_CHAIN_DEPTH_MAX: "3" }).chainDepthMax, 3);
  assert.equal(resolvePaths({ PI_CHAIN_MAX_PER_JOB: "0" }).chainMaxPerJob, 0, "0 is the kill switch, not invalid");
  assert.equal(resolvePaths({ PI_CHAIN_DEPTH_MAX: "abc" }).chainDepthMax, CHAIN_DEPTH_MAX_DEFAULT, "invalid falls back");
});

test("readTriggers attaches the RAW array index, unshifted by dropped entries", () => {
  // matched.index and the record's triggerIndex count every file row, unusable ones included; a
  // filtered-array index would shift every attribution below a bad row onto the wrong trigger.
  const text = JSON.stringify({
    triggers: [
      { on: { type: "label", any: ["ai"] }, run: { kind: "github", flow: "fix" } },
      { on: { type: "unknown-kind" }, run: {} },
      { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "triage" } },
    ],
  });
  const out = readTriggers({ triggersPath: "/t.json", fs: { readFileSync: () => text } });
  assert.deepEqual(
    out.triggers.map((t) => [t.type, t.index]),
    [["label", 0], ["comment", 2]],
    "the dropped row 1 must leave a hole, not renumber row 2",
  );
  assert.equal(out.count, 3, "count is the RAW length: the range guard must accept an index at an unusable-but-present row");
});

// A minimal run record for the join tests; every field a real record carries that these folds read.
const runRec = (over = {}) => ({
  jobId: "gh-guid",
  kind: "github",
  target: "o/r#1",
  flow: "fix",
  outcome: "completed",
  startedAt: "2026-08-01T00:00:00.000Z",
  endedAt: "2026-08-01T00:01:00.000Z",
  parentJobId: null,
  chainRefused: null,
  triggerIndex: null,
  triggerType: null,
  ...over,
});

test("cronRunStats folds runs and last outcome per scheduler id from raw jobIds", () => {
  const records = [
    runRec({ jobId: "repeat:nightly:100", kind: "local", outcome: "failed", endedAt: "2026-08-01T00:00:00.000Z" }),
    runRec({ jobId: "repeat:nightly:200", kind: "local", outcome: "completed", endedAt: "2026-08-02T00:00:00.000Z" }),
    runRec({ jobId: "gh-x" }),
  ];
  const { byId } = cronRunStats({ records, schedulerIds: ["nightly", "idle"] });
  assert.deepEqual(byId.nightly, { runs: 2, lastOutcome: "completed", lastEndedAt: "2026-08-02T00:00:00.000Z" });
  assert.deepEqual(byId.idle, { runs: 0, lastOutcome: null, lastEndedAt: null }, "a scheduler with no runs still answers, with zeros");
});

test("cronRunStats joins exactly: prefix ids, foreign segments and regex metacharacters cannot cross-match", () => {
  const records = [
    runRec({ jobId: "repeat:a:100", kind: "local" }),
    runRec({ jobId: "repeat:ab:200", kind: "local" }),
    runRec({ jobId: "repeat:a.b:300", kind: "local" }),
    runRec({ jobId: "repeat:a:not-digits", kind: "local" }),
  ];
  const { byId } = cronRunStats({ records, schedulerIds: ["a", "a.b"] });
  assert.equal(byId.a.runs, 1, "id a must not swallow ab's runs or a non-digit tail");
  assert.equal(byId["a.b"].runs, 1, "the dot is a literal, never a regex any-char (aXb must not match)");
});

test("cronRunStats counts a hand-fired run (manual:<id>:<millis>, issue #505) as a run of its trigger", () => {
  const records = [
    runRec({ jobId: "repeat:nightly:100", kind: "local", outcome: "completed", endedAt: "2026-08-01T00:00:00.000Z" }),
    runRec({ jobId: "manual:nightly:200", kind: "local", outcome: "failed", endedAt: "2026-08-02T00:00:00.000Z" }),
    runRec({ jobId: "manual:nightlyx:300", kind: "local" }),
    runRec({ jobId: "manual:nightly:not-digits", kind: "local" }),
    runRec({ jobId: "other:nightly:400", kind: "local" }),
  ];
  const { byId } = cronRunStats({ records, schedulerIds: ["nightly"] });
  assert.deepEqual(byId.nightly, { runs: 2, lastOutcome: "failed", lastEndedAt: "2026-08-02T00:00:00.000Z" }, "the manual run counts and is the last; a prefix id, a non-digit tail and another prefix do not");
});

test("cronRunStats reads a record's cron id at any length: every release before issue #761 took one", () => {
  const long = "n".repeat(500);
  const records = [
    runRec({ jobId: `repeat:${long}:100`, kind: "local", outcome: "completed", endedAt: "2026-08-01T00:00:00.000Z" }),
    runRec({ jobId: `manual:${long}:200`, kind: "local", outcome: "failed", endedAt: "2026-08-02T00:00:00.000Z" }),
  ];
  const { byId } = cronRunStats({ records, schedulerIds: [long] });
  assert.deepEqual(byId[long], { runs: 2, lastOutcome: "failed", lastEndedAt: "2026-08-02T00:00:00.000Z" });
});

test("cronRunStats degrades to an empty fold on bad input", () => {
  assert.deepEqual(cronRunStats({}), { byId: {} });
  assert.deepEqual(cronRunStats({ records: null, schedulerIds: ["a"] }), { byId: {} });
  assert.deepEqual(cronRunStats(), { byId: {} });
  assert.deepEqual(cronRunStats({ records: [runRec()], schedulerIds: [""] }), { byId: {} }, "an empty id joins nothing");
});

test("joinRunsToTriggers attributes by persisted index, and index 0 attributes", () => {
  const records = [
    runRec({ triggerIndex: 0, triggerType: "label", endedAt: "2026-08-02T00:00:00.000Z", outcome: "failed" }),
    runRec({ jobId: "gh-2", triggerIndex: 0, triggerType: "label", endedAt: "2026-08-01T00:00:00.000Z" }),
    runRec({ jobId: "gh-3", triggerIndex: 2, triggerType: "comment" }),
  ];
  const { byIndex, unattributed } = joinRunsToTriggers({ records, triggerCount: 3 });
  assert.deepEqual(byIndex[0], { runs: 2, lastOutcome: "failed", lastEndedAt: "2026-08-02T00:00:00.000Z" }, "index 0 is a legal index and must attribute");
  assert.equal(byIndex[2].runs, 1);
  assert.equal(unattributed, 0);
});

test("joinRunsToTriggers counts stale, out-of-range and pre-field forge records as unattributed, never misattributes", () => {
  const records = [
    runRec({ triggerIndex: 7, triggerType: "label" }), // triggers.json shrank since this ran (OQ-008 drift)
    runRec({ jobId: "gh-2" }), // a record from before the field existed
    runRec({ jobId: "repeat:n:1", kind: "local" }), // cron: attribution lives in the jobId join, not here
    runRec({ jobId: "chain-x", kind: "local", parentJobId: "local-p" }), // chained child: no trigger at all
  ];
  const { byIndex, unattributed } = joinRunsToTriggers({ records, triggerCount: 2 });
  assert.deepEqual(byIndex, {}, "a stale index must not land on whatever entry now occupies the row");
  assert.equal(unattributed, 2, "only the two FORGE records count; cron and chained runs are not unattributed, they are differently attributed");
});

test("joinRunsToTriggers degrades on bad input", () => {
  assert.deepEqual(joinRunsToTriggers({}), { byIndex: {}, unattributed: 0 });
  assert.deepEqual(joinRunsToTriggers(), { byIndex: {}, unattributed: 0 });
  assert.deepEqual(joinRunsToTriggers({ records: [runRec({ triggerIndex: 0 })], triggerCount: null }), { byIndex: {}, unattributed: 1 });
});

// ---- attributeRunsToTriggers (issue #175): the cost fold's per-jobId join ----

const displayTrigger = (over = {}) => ({ index: 0, type: "label", any: ["dispatch"], ...over });

test("attributeRunsToTriggers: cron via the raw repeat jobId, forge via the agreeing index+type pair, keys ARE graph node ids", () => {
  const triggers = [
    displayTrigger({ index: 0, type: "cron", id: "nightly", pattern: "0 3 * * *" }),
    displayTrigger({ index: 2, type: "label" }),
  ];
  const records = [
    runRec({ jobId: "repeat:nightly:1752480000000", kind: "local", target: "local:proj" }),
    runRec({ jobId: "gh-1", triggerIndex: 2, triggerType: "label" }),
    runRec({ jobId: "loc-1", kind: "local", triggerIndex: null }), // manual local: no entry, the fold's business
  ];
  const { byJobId } = attributeRunsToTriggers({ records, triggers });
  assert.deepEqual(byJobId["repeat:nightly:1752480000000"], { key: "trigger:0", index: 0, type: "cron", label: "nightly 0 3 * * *" });
  assert.deepEqual(byJobId["gh-1"], { key: "trigger:2", index: 2, type: "label", label: "any[dispatch]" });
  assert.equal(byJobId["loc-1"], undefined, "a manual local run makes no claim, so there is nothing to enter OR refuse");
});

test("attributeRunsToTriggers: the cron id join keeps the digits-tail disambiguator, so scheduler `a` never swallows `a:1`", () => {
  const triggers = [displayTrigger({ index: 0, type: "cron", id: "a", pattern: "* * * * *" })];
  const { byJobId } = attributeRunsToTriggers({
    records: [runRec({ jobId: "repeat:a:123", kind: "local" }), runRec({ jobId: "repeat:a:1:456", kind: "local" })],
    triggers,
  });
  assert.ok(byJobId["repeat:a:123"], "the all-digits tail attributes");
  assert.equal(byJobId["repeat:a:1:456"], undefined, "a foreign id segment is not a millis tail");
});

test("attributeRunsToTriggers: a hand-fired run (manual:<id>:<millis>, issue #505) is its trigger's, so its cost is too", () => {
  const triggers = [displayTrigger({ index: 0, type: "cron", id: "nightly", pattern: "0 3 * * *" })];
  const { byJobId } = attributeRunsToTriggers({
    records: [runRec({ jobId: "manual:nightly:1752480000000", kind: "local" }), runRec({ jobId: "manual:nightlyx:1", kind: "local" }), runRec({ jobId: "other:nightly:1", kind: "local" })],
    triggers,
  });
  assert.deepEqual(byJobId["manual:nightly:1752480000000"], { key: "trigger:0", index: 0, type: "cron", label: "nightly 0 3 * * *" });
  assert.equal(byJobId["manual:nightlyx:1"], undefined, "a prefix id does not cross-match");
  assert.equal(byJobId["other:nightly:1"], undefined, "only repeat: and manual: name a scheduler");
});

test("attributeRunsToTriggers reads a record's cron id at any length: every release before issue #761 took one", () => {
  const long = "n".repeat(500);
  const triggers = [displayTrigger({ index: 0, type: "cron", id: long, pattern: "0 3 * * *" })];
  const { byJobId } = attributeRunsToTriggers({ records: [runRec({ jobId: `repeat:${long}:1`, kind: "local" }), runRec({ jobId: `manual:${long}:60000`, kind: "local" })], triggers });
  assert.equal(byJobId[`repeat:${long}:1`]?.key, "trigger:0");
  assert.equal(byJobId[`manual:${long}:60000`]?.key, "trigger:0");
});

test("attributeRunsToTriggers: a disagreeing or missing index on a FORGE record is an explicit unattributed entry, never silence", () => {
  const triggers = [displayTrigger({ index: 0, type: "comment", phrase: "fix it" })];
  const records = [
    runRec({ jobId: "gh-1", triggerIndex: 0, triggerType: "label" }), // type shifted under the row (the OQ-008 drift)
    runRec({ jobId: "gh-2", triggerIndex: 7, triggerType: "label" }), // index out of range
    runRec({ jobId: "gh-3" }), // pre-#54 forge record: forge-triggered, unplaceable
  ];
  const { byJobId } = attributeRunsToTriggers({ records, triggers });
  for (const id of ["gh-1", "gh-2", "gh-3"]) {
    assert.deepEqual(byJobId[id], { key: "unattributed", index: null, type: null, label: null }, `${id}: silence would let the fold misfile a forge run under manual`);
  }
});

test("attributeRunsToTriggers degrades on bad input", () => {
  assert.deepEqual(attributeRunsToTriggers({}), { byJobId: {} });
  assert.deepEqual(attributeRunsToTriggers(), { byJobId: {} });
  assert.deepEqual(attributeRunsToTriggers({ records: [runRec()], triggers: null }), { byJobId: {} });
});

test("attributeRunsToTriggers: a SPENT one-shot keeps its cost attribution, labelled as spent (#231)", () => {
  // The join is index+type over DISPLAY records, and a disarmed entry still displays (the raw file
  // keeps it), so the historical runs a one-shot paid for keep their by-trigger row after it spends
  // -- vanishing them into unattributed on the disarm would rewrite the ledger. The label rides
  // triggerMatchLabel's spent marker, so the insights breakdown says which rows belong to a rule
  // that is done.
  const triggers = [
    displayTrigger({ index: 0, type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-08-20T09:00:00Z", jobId: "gh-1" } }),
  ];
  const records = [runRec({ jobId: "gh-1", triggerIndex: 0, triggerType: "issue" })];
  const { byJobId } = attributeRunsToTriggers({ records, triggers });
  assert.deepEqual(byJobId["gh-1"], { key: "trigger:0", index: 0, type: "issue", label: "#40 action[closed] (spent)" });
});

test("observedChainEdges folds child->parent joins per (parentFlow, childFlow, target), self-chains included", () => {
  const records = [
    runRec({ jobId: "local-p", kind: "local", target: "local:proj", flow: "build", chainRefused: 2 }),
    runRec({ jobId: "chain-1", kind: "local", target: "local:proj", flow: "notify", parentJobId: "local-p", endedAt: "2026-08-03T00:00:00.000Z" }),
    runRec({ jobId: "chain-2", kind: "local", target: "local:proj", flow: "notify", parentJobId: "local-p", endedAt: "2026-08-04T00:00:00.000Z" }),
    runRec({ jobId: "chain-3", kind: "local", target: "local:proj", flow: "build", parentJobId: "local-p" }),
  ];
  const { edges, refusals, truncated } = observedChainEdges({ records });
  assert.equal(truncated, false);
  const notify = edges.find((e) => e.childFlow === "notify");
  assert.deepEqual(notify, { parentFlow: "build", childFlow: "notify", target: "local:proj", count: 2, lastEndedAt: "2026-08-04T00:00:00.000Z" });
  const self = edges.find((e) => e.childFlow === "build");
  assert.equal(self.parentFlow, "build", "a flow chaining to itself is a real observed self-edge");
  assert.deepEqual(refusals, { "proj/build": 2 }, "chainRefused counts are folder-scoped, like the edges");
});

test("observedChainEdges keeps two folders' same-named flows' refusals apart", () => {
  // Chaining is same-folder-only, so site/build and other/build are genuinely different flows; a flat
  // per-flow counter would blur 2+5 into one number nobody can place (adversarial-review finding).
  const records = [
    runRec({ jobId: "local-a", kind: "local", target: "local:site", flow: "build", chainRefused: 2 }),
    runRec({ jobId: "local-b", kind: "local", target: "local:other", flow: "build", chainRefused: 5 }),
  ];
  assert.deepEqual(observedChainEdges({ records }).refusals, { "site/build": 2, "other/build": 5 });
});

test("joinRunsToTriggers refuses a TYPE-changing in-range shift, and pins the same-type residual", () => {
  // The adversarial review's live-fire lie: delete the cron above a comment trigger and the comment's
  // run history slid onto whatever now occupies its row. With the current types supplied, the
  // persisted triggerType catches every cross-type shift. The SAME-type reorder is beneath the two
  // persisted fields' resolution -- the third assertion pins that residual on purpose, so a future
  // fix is a deliberate edit here, not an accident.
  const records = [runRec({ triggerIndex: 1, triggerType: "comment" })];
  const shifted = joinRunsToTriggers({ records, triggerCount: 2, triggerTypes: { 0: "comment", 1: "label" } });
  assert.deepEqual(shifted.byIndex, {}, "a label entry now at row 1 must not inherit a comment run's history");
  assert.equal(shifted.unattributed, 1);

  const matching = joinRunsToTriggers({ records, triggerCount: 2, triggerTypes: { 0: "cron", 1: "comment" } });
  assert.equal(matching.byIndex[1].runs, 1, "a type-agreeing row attributes");

  const sameTypeReorder = joinRunsToTriggers({ records, triggerCount: 2, triggerTypes: { 0: "comment", 1: "comment" } });
  assert.equal(sameTypeReorder.byIndex[1].runs, 1, "RESIDUAL, pinned: two same-type rows reordered are indistinguishable to index+type");

  const droppedRow = joinRunsToTriggers({ records, triggerCount: 3, triggerTypes: { 0: "comment" } });
  assert.equal(droppedRow.unattributed, 1, "an in-file but undisplayable row has no node to carry the count");

  const noTypes = joinRunsToTriggers({ records, triggerCount: 2 });
  assert.equal(noTypes.byIndex[1].runs, 1, "callers that supply no types keep the range-only join");
});

test("observedChainEdges drops a cross-target pair and a parent outside the window", () => {
  const records = [
    runRec({ jobId: "local-p", kind: "local", target: "local:proj", flow: "build" }),
    runRec({ jobId: "chain-x", kind: "local", target: "local:OTHER", flow: "notify", parentJobId: "local-p" }),
    runRec({ jobId: "chain-y", kind: "local", target: "local:proj", flow: "notify", parentJobId: "local-gone" }),
  ];
  const { edges } = observedChainEdges({ records });
  assert.deepEqual(edges, [], "cross-folder is unrepresentable by construction (OQ-009) and a half-visible join is no edge");
});

test("observedChainEdges caps distinct edges at maxEdges and says truncated", () => {
  const records = [];
  for (let i = 0; i < GRAPH_LIMITS.maxEdges + 5; i++) {
    records.push(runRec({ jobId: `local-p${i}`, kind: "local", target: "local:proj", flow: `f${i}` }));
    records.push(runRec({ jobId: `chain-c${i}`, kind: "local", target: "local:proj", flow: `g${i}`, parentJobId: `local-p${i}` }));
  }
  const { edges, truncated } = observedChainEdges({ records });
  assert.equal(edges.length, GRAPH_LIMITS.maxEdges);
  assert.equal(truncated, true, "a silent cap reads as covered-everything; the flag is the honesty");
});

test("observedChainEdges degrades on bad input", () => {
  assert.deepEqual(observedChainEdges({}), { edges: [], refusals: {}, truncated: false });
  assert.deepEqual(observedChainEdges(), { edges: [], refusals: {}, truncated: false });
});

// A routed exec fake for the folder-skills enumeration: throws on anything unrouted, the poller-fake
// doctrine -- a fake that answers what it does not understand hides a swallowed failure.
function skillExec(routes) {
  return (cmd, args) => {
    const key = args.join(" ");
    for (const [needle, answer] of routes) {
      if (key.includes(needle)) {
        if (answer instanceof Error) throw answer;
        return answer;
      }
    }
    throw new Error(`skillExec: unrouted ${cmd} ${key}`);
  };
}

const LS_TREE_FIXTURE = [
  "100644 blob aaa     120\t.pi/skills/build-report/SKILL.md",
  "100644 blob bbb      50\t.pi/skills/build-report/references/notes.md",
  "100644 blob ccc      80\t.pi/skills/notify/SKILL.md",
  "100644 blob ddd      60\t.pi/skills/group/sub/SKILL.md",
  "100644 blob eee      10\t.pi/skills/undeclared/data.md",
].join("\0") + "\0";

const BUILD_REPORT_MD = '---\nname: build-report\ndescription: Build the report.\nai-trigger: allow\n---\nWhen done, write /outbox/request-1.json with {"flow": "notify"}.\n';
const NOTIFY_MD = "---\nname: notify\n---\nPost the summary.\n";

test("readFolderSkills enumerates the object store at HEAD: flows, sub-skills, gates, mentions", () => {
  const exec = skillExec([
    ["rev-parse HEAD", "abc123\n"],
    ["ls-tree -r -l -z abc123 .pi/", LS_TREE_FIXTURE],
    ["cat-file blob aaa", Buffer.from(BUILD_REPORT_MD)],
    ["cat-file blob ccc", Buffer.from(NOTIFY_MD)],
    ["cat-file blob ddd", Buffer.from("---\nname: helper\ndescription: Helps.\n---\n")],
  ]);
  const out = readFolderSkills({ folder: "/proj", exec });
  assert.equal(out.head, "abc123");
  assert.equal(out.unreachable, null);
  assert.equal(out.truncated, false);

  const byName = Object.fromEntries(out.skills.map((s) => [s.name, s]));
  assert.deepEqual(Object.keys(byName).sort(), ["build-report", "group/sub", "notify"]);
  assert.equal("undeclared" in byName, false, "a subtree with no SKILL.md is not a skill (keepOnlyDeclaredSkills)");

  assert.equal(byName["build-report"].aiTrigger, true);
  assert.deepEqual(byName["build-report"].meta, { name: "build-report", description: "Build the report." });
  assert.deepEqual(byName["build-report"].mentions, [{ name: "notify", strong: true }], "the outbox-adjacent mention is strong");

  assert.equal(byName.notify.aiTrigger, false, "no ai-trigger: allow means not chainable");
  assert.deepEqual(byName.notify.mentions, []);

  assert.deepEqual(byName["group/sub"], { name: "group/sub", isSub: true, group: "group", aiTrigger: false, meta: null, mentions: [], loads: "helper", unread: false });
  // Issue #1355: the name pi has for each, which is not its folder's where the file gives one, and none for a file pi skips.
  assert.deepEqual([byName["build-report"].loads, byName.notify.loads], ["build-report", null], "notify has no description");
});

test("readFolderSkills degrades per failure class, never throws, and deny is not dangling", () => {
  // no folder at all
  assert.deepEqual(readFolderSkills({}), { head: null, skills: [], truncated: false, unreachable: "no-folder" });
  assert.deepEqual(readFolderSkills({ folder: "" }), { head: null, skills: [], truncated: false, unreachable: "no-folder" });
  // not a git repo: rev-parse fails
  const noGit = readFolderSkills({ folder: "/p", exec: skillExec([["rev-parse HEAD", new Error("not a repo")]]) });
  assert.deepEqual(noGit, { head: null, skills: [], truncated: false, unreachable: "not-a-git-repo" });
  // ls-tree fails after a good HEAD
  const noTree = readFolderSkills({ folder: "/p", exec: skillExec([["rev-parse HEAD", "abc\n"], ["ls-tree", new Error("boom")]]) });
  assert.deepEqual(noTree, { head: "abc", skills: [], truncated: false, unreachable: "ls-tree-failed" });
  // a listing selectEntries refuses (missing -l size column) is unreachable, not a crash
  const badListing = readFolderSkills({ folder: "/p", exec: skillExec([["rev-parse HEAD", "abc\n"], ["ls-tree", "100644 blob aaa -\t.pi/skills/x/SKILL.md\0"]]) });
  assert.equal(badListing.unreachable, "listing-unparseable");
});

test("readFolderSkills keeps an unreadable SKILL.md as an unread skill, fail-closed on the gate", () => {
  const exec = skillExec([
    ["rev-parse HEAD", "abc123\n"],
    ["ls-tree -r -l -z abc123 .pi/", "100644 blob aaa     120\t.pi/skills/big/SKILL.md\0"],
    ["cat-file blob aaa", new Error("ENOBUFS: oversized")],
  ]);
  const out = readFolderSkills({ folder: "/proj", exec });
  assert.equal(out.skills.length, 1);
  assert.deepEqual(out.skills[0], { name: "big", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], loops: [], loads: null, unread: true });
  assert.equal(out.truncated, true, "an unread skill marks the enumeration incomplete rather than pretending");
  assert.equal(out.skills[0].aiTrigger, false, "unreadable reads as NOT chainable, never as chainable");
});

test("readFolderSkills with `listed` gives the folder's skills as a project's Skills page lists them, by the names and the order pi has (#1355)", async () => {
  const tree = [["a", "fix/SKILL.md"], ["b", "group/deep/SKILL.md"], ["c", "group/deep/inner/SKILL.md"], ["d", "other/SKILL.md"], ["e", "gone/SKILL.md"]];
  const md = (name, steps = "") => Buffer.from(`---\nname: ${name}\ndescription: d\n${steps}---\nuse other\n`);
  const asked = [];
  const fake = skillExec([
    ["rev-parse HEAD", "abc123\n"],
    ["ls-tree -r -l -z abc123 .pi/", `${tree.map(([oid, path]) => `100644 blob ${oid}     120\t.pi/skills/${path}`).join("\0")}\0`],
    ["cat-file blob a", md("fix", "steps:\n  - id: read\n    name: Read it\n    uses: other\n")],
    ["cat-file blob b", md("other")],
    ["cat-file blob d", md("other")],
    ["cat-file blob e", new Error("ENOBUFS")],
  ]);
  const exec = (cmd, args, opts) => (args.includes("cat-file") && asked.push([args.at(-1), opts.maxBuffer]), fake(cmd, args));
  const out = readFolderSkills({ folder: "/proj", exec, listed: true });
  const listed = await listSkills(out.found);
  // `c` stands in a skill's own folder, where pi looks for no other, and each file is read as far as a job takes one.
  assert.deepEqual(asked.splice(0), [["a", 1 << 20], ["e", 1 << 20], ["b", 1 << 20], ["d", 1 << 20]]);
  assert.deepEqual(listed.skills.map((s) => [s.name, s.file, s.state]), [["fix", "fix/SKILL.md", "loads"], ["gone", "gone/SKILL.md", "shut"], ["other", "group/deep/SKILL.md", "loads"], ["other", "other/SKILL.md", "taken"]]);
  assert.deepEqual(listed.skills[0].steps, [{ id: "read", name: "Read it", uses: "other" }]);
  assert.deepEqual(out.skills.find((s) => s.name === "fix").steps, listed.skills[0].steps, "the map reads the same list");
  assert.deepEqual(out.skills.map((s) => [s.name, s.loads]), [["fix", "fix"], ["gone", null], ["other", null], ["group/deep", "other"], ["group/deep/inner", null]], "pi loads the first file of a name, and the map says which that is");
  const plain = readFolderSkills({ folder: "/proj", exec });
  assert.ok(!Object.hasOwn(plain, "found") && !Object.hasOwn(plain.skills.find((s) => s.name === "other"), "steps"));
});

test("a folder a job would be refused for is listed as nothing, with the materialiser's own reason (#1355)", () => {
  const at = (rows) => readFolderSkills({ folder: "/proj", listed: true, exec: skillExec([["rev-parse HEAD", "abc123\n"], ["ls-tree", `${rows.map(([path, size]) => `100644 blob a     ${size}\t.pi/skills/${path}`).join("\0")}\0`], ["cat-file", Buffer.from("---\ndescription: d\n---\n")]]) });
  const many = at(Array.from({ length: 70 }, (_, i) => [`fix/f${i}.md`, 1]).concat([["fix/SKILL.md", 30]]));
  assert.deepEqual([many.over, many.found], ["pi-too-many-files", undefined]);
  assert.equal(at([["fix/SKILL.md", 30], ["fix/data.md", (1 << 20) + 1]]).over, "pi-file-too-large");
  const fine = at([["fix/SKILL.md", 30]]);
  assert.deepEqual([fine.over, fine.found.files.length], [undefined, 1]);
});

/** A folder of 64 skills, each the same text, as git would give it. */
const folderOf = (text) => skillExec([["rev-parse HEAD", "abc123\n"], ["ls-tree", `${Array.from({ length: 64 }, (_, i) => `100644 blob a     120\t.pi/skills/s${i}/SKILL.md`).join("\0")}\0`], ["cat-file", Buffer.from(text)]]);

test("64 skills of the slowest text hold the console for a walk's time and no more, on the map and on the page, 16 such folders too (#1355)", async () => {
  for (const [what, text] of Object.entries(SLOW)) {
    const from = performance.now();
    const map = collectGraphInputs({ triggers: Array.from({ length: 16 }, (_, i) => ({ type: "cron", folder: `/srv/f${i}` })), readFolder: (o) => readFolderSkills({ ...o, exec: folderOf(text) }) });
    assert.ok(performance.now() - from < 3 * READ_WALK_MS, `${what}, the map: ${performance.now() - from} ms`);
    assert.deepEqual([Object.keys(map.folderSkills).length, map.folderSkills["/srv/f15"].skills.length], [16, 64]);
    const page = await held(() => makeFolderSkills({ read: (o) => readFolderSkills({ ...o, exec: folderOf(text) }), headOf: () => null })("/srv/f"));
    assert.ok(page.ms < 3 * READ_WALK_MS, `${what}, the page: ${page.ms} ms`);
    assert.equal(page.value.listed.skills.length, 64);
  }
});

test("nothing the map makes of a skill's text costs more than the text is long, whatever one character it repeats (#1355)", () => {
  const names = Array.from({ length: 63 }, (_, i) => `${"a".repeat(62)}${i + 10}`);
  for (const [what, text] of LONG_RUNS) {
    const from = performance.now();
    parseSkillMeta(text);
    findSiblingMentions(text.slice(0, GRAPH_LIMITS.maxMentionScanBytes), names);
    findLoopHints(text.slice(0, GRAPH_LIMITS.maxMentionScanBytes));
    assert.ok(performance.now() - from < 200, `${what}: ${performance.now() - from} ms`);
  }
});

test("a file the console had no time for is unread on the map, and a folder with one is read again though its HEAD stands still (#1355)", async () => {
  const slow = readFolderSkills({ folder: "/proj", exec: folderOf(SLOW["- ? "]), within: readingTime({ walkMs: 1 }) });
  assert.deepEqual(slow.skills.at(-1), { name: "s9", isSub: false, group: null, aiTrigger: false, meta: null, mentions: [], loops: [], loads: null, unread: true });
  assert.equal(slow.truncated, true);
  let at = 0;
  let busy = true;
  let reads = 0;
  const of = makeFolderSkills({ now: () => at, headOf: () => "abc123", read: (o) => (reads++, readFolderSkills({ ...o, exec: folderOf(busy ? SLOW["- ? "] : "---\ndescription: d\n---\n"), within: busy ? readingTime({ walkMs: 1 }) : o.within })) });
  assert.equal((await of("/proj")).listed.unknown, "busy");
  busy = false;
  assert.equal((await of("/proj")).listed.unknown, "busy", "kept for half a minute");
  at += 31_000;
  assert.equal((await of("/proj")).listed.unknown, undefined);
  at += 31_000;
  await of("/proj");
  assert.equal(reads, 2);
});

test("a folder's skills are read again only once they are half a minute old and its HEAD has moved, and so many folders are kept (#1355)", () => {
  let at = 1000;
  const head = { "/a": "1" };
  const reads = [];
  const of = makeFolderSkills({ now: () => at, headOf: (folder) => head[folder] ?? null, read: ({ folder, listed }) => (reads.push([folder, listed]), { head: head[folder] ?? null }) });
  of("/a"), of("/a");
  assert.deepEqual(reads, [["/a", true]], "kept for half a minute");
  at += 31_000, of("/a");
  assert.equal(reads.length, 1, "an unmoved HEAD is the same list");
  at += 31_000, (head["/a"] = "2"), of("/a");
  assert.equal(reads.length, 2);
  at -= 90_000, (head["/a"] = "3"), of("/a");
  assert.equal(reads.length, 3, "a clock gone back keeps nothing");
  of("/none"), (at += 31_000), of("/none");
  assert.equal(reads.length, 5, "a folder with no HEAD is asked again");
  for (let i = 0; i < 40; i++) of(`/f${i}`);
  const before = reads.length;
  of("/f39"), of("/a");
  assert.equal(reads.length, before + 1, "the oldest folder left");
});

test("a link to a file of a repository is its forge's own page at the commit and the line, and none is built from a part that is not plain (#1355)", () => {
  const commit = "9c1e2f4b7d3a5c6e8f0a1b2c3d4e5f6a7b8c9d0e";
  const env = { GITLAB_URL: "https://gitlab.example.com", FORGEJO_URL: "https://forge.example.com", AZURE_ORG_URL: "https://dev.azure.com/acme" };
  const at = (over) => forgeFileLinkOf({ kind: "github", repo: "acme/web", commit, path: ".pi/skills/fix/SKILL.md", ...over }, env);
  assert.equal(at({ line: 9 }), `https://github.com/acme/web/blob/${commit}/.pi/skills/fix/SKILL.md?plain=1#L9`);
  assert.equal(at({}), `https://github.com/acme/web/blob/${commit}/.pi/skills/fix/SKILL.md?plain=1`);
  assert.equal(at({ kind: "gitlab", line: 2 }), `https://gitlab.example.com/acme/web/-/blob/${commit}/.pi/skills/fix/SKILL.md?plain=1#L2`);
  assert.equal(at({ kind: "forgejo", line: 2 }), `https://forge.example.com/acme/web/src/commit/${commit}/.pi/skills/fix/SKILL.md?display=source#L2`);
  assert.match(at({ kind: "azure", repo: "shop/pay", line: 2 }), /^https:\/\/dev\.azure\.com\/acme\/.*\?path=\/\.pi\/skills\/fix\/SKILL\.md&version=GC9c1e2f4/);
  for (const bad of [{ path: "../x" }, { path: "a/../b" }, { path: "a b" }, { path: "a?x" }, { path: '"><b>' }, { path: "/etc" }, { commit: "main" }, { commit: "9c1e2f4" }, { repo: "acme/../x" }, { repo: "javascript:alert(1)" }, { kind: "local" }]) assert.equal(at(bad), null, JSON.stringify(bad));
  assert.equal(forgeFileLinkOf({ kind: "gitlab", repo: "acme/web", commit, path: "x" }, {}), null, "an instance this console does not know");
  for (const line of [0, -1, 1.5, "9", "1#x"]) assert.ok(!at({ line }).includes("#"), String(line));
});

test("readInjectedSkills lists the working tree advisorily: charset-filtered, SKILL.md required", () => {
  const files = {
    "/inj/tidy/SKILL.md": "---\nai-trigger: allow\n---\n",
    "/inj/plain/SKILL.md": "no frontmatter",
  };
  const fs = {
    readdirSync: (dir) => (dir === "/inj" ? ["tidy", "plain", "Bad.Name", "empty"] : (() => { throw new Error("unrouted"); })()),
    readFileSync: (p) => {
      if (p in files) return files[p];
      throw Object.assign(new Error("ENOENT"), { code: "ENOENT" });
    },
  };
  const out = readInjectedSkills({ skillsDir: "/inj", fs });
  assert.deepEqual(out, {
    skills: [
      { name: "plain", aiTrigger: false },
      { name: "tidy", aiTrigger: true },
    ],
    truncated: false,
    unreachable: null,
  }, "Bad.Name fails the charset, empty has no SKILL.md; tidy's allow is the OQ-022 badge fact");
});

test("readInjectedSkills degrades: no dir, unreadable dir", () => {
  assert.deepEqual(readInjectedSkills({}), { skills: [], truncated: false, unreachable: null });
  assert.deepEqual(readInjectedSkills({ skillsDir: "" }), { skills: [], truncated: false, unreachable: null });
  const out = readInjectedSkills({ skillsDir: "/x", fs: { readdirSync: () => { throw new Error("EACCES"); } } });
  assert.deepEqual(out, { skills: [], truncated: false, unreachable: "unreadable" });
});

test("collectGraphInputs dedupes folders and skills dirs, caps folders, and says so", () => {
  const folders = [];
  const injected = [];
  const readFolder = ({ folder }) => { folders.push(folder); return { head: "h", skills: [], truncated: false, unreachable: null }; };
  const readInjected = ({ skillsDir }) => { injected.push(skillsDir); return { skills: [], truncated: false, unreachable: null }; };

  const triggers = [];
  for (let i = 0; i < GRAPH_LIMITS.maxFoldersScanned + 1; i++) {
    triggers.push({ type: "cron", folder: `/f${i}`, skillsDir: null });
  }
  triggers.push({ type: "cron", folder: "/f0", skillsDir: "/inj" }); // duplicate folder, one injected dir
  triggers.push({ type: "label", forge: "github", skillsDir: "/inj" }); // forge: no folder, same injected dir

  const out = collectGraphInputs({ triggers, readFolder, readInjected });
  assert.equal(folders.length, GRAPH_LIMITS.maxFoldersScanned, "the cap bounds the git spawns, the whole point of the cap");
  assert.equal(new Set(folders).size, folders.length, "each folder enumerated once");
  assert.deepEqual(injected, ["/inj"], "the injected dir dedupes across triggers");
  assert.equal(out.foldersTruncated, true);
});

test("collectGraphInputs degrades on bad input", () => {
  const empty = { folderSkills: {}, injectedSkills: {}, overlaySkills: null, stagedSkills: null, foldersTruncated: false };
  assert.deepEqual(collectGraphInputs({}), empty);
  assert.deepEqual(collectGraphInputs(), empty);
  assert.deepEqual(collectGraphInputs({ triggers: "nope" }), empty);
});

test("collectGraphInputs reads the two deployment-wide tiers once, and only when globalPiDir is visible (issue #188)", () => {
  const calls = [];
  const readOverlay = ({ globalPiDir }) => { calls.push(["overlay", globalPiDir]); return { skills: [{ name: "g" }], truncated: false, unreachable: null }; };
  const readStaged = ({ globalPiDir }) => { calls.push(["staged", globalPiDir]); return { skills: [], unenumerable: [], truncated: false }; };
  const triggers = [
    { type: "cron", folder: "/f0", skillsDir: null },
    { type: "cron", folder: "/f1", skillsDir: null },
  ];
  const readFolder = () => ({ head: "h", skills: [], truncated: false, unreachable: null });

  const out = collectGraphInputs({ triggers, globalPiDir: "/gpd", readFolder, readOverlay, readStaged });
  assert.deepEqual(calls, [["overlay", "/gpd"], ["staged", "/gpd"]], "one read per tier per build, however many triggers");
  assert.deepEqual(out.overlaySkills, { skills: [{ name: "g" }], truncated: false, unreachable: null });
  assert.deepEqual(out.stagedSkills, { skills: [], unenumerable: [], truncated: false });

  // Null globalPiDir (the deployment pointer cannot carry PI_GLOBAL_PI_DIR): the tier keys stay
  // null, meaning "not checkable from this session", NEVER an empty-but-known shape.
  const blind = collectGraphInputs({ triggers, readFolder, readOverlay, readStaged });
  assert.equal(blind.overlaySkills, null);
  assert.equal(blind.stagedSkills, null);
  const blank = collectGraphInputs({ triggers, globalPiDir: "", readFolder, readOverlay, readStaged });
  assert.equal(blank.overlaySkills, null, "empty string reads as unset, the resolvePaths || null rule");
});

test("readOverlaySkills lists the overlay's skills/: charset-filtered, SKILL.md required, existence-only", () => {
  const dirs = { "/gpd/skills": ["tidy", "plain", "Bad.Name", "empty"] };
  const present = new Set(["/gpd/skills/tidy/SKILL.md", "/gpd/skills/plain/SKILL.md"]);
  const fs = {
    readdirSync: (dir) => dirs[dir] ?? (() => { throw new Error("unrouted"); })(),
    existsSync: (p) => present.has(p),
  };
  const out = readOverlaySkills({ globalPiDir: "/gpd", fs });
  assert.deepEqual(out, {
    skills: [{ name: "plain" }, { name: "tidy" }],
    truncated: false,
    unreachable: null,
  }, "Bad.Name fails the charset, empty has no SKILL.md; no frontmatter is read on purpose");
});

test("readOverlaySkills: ENOENT is a KNOWN-EMPTY overlay, every other failure is unreadable", () => {
  const enoent = () => { throw Object.assign(new Error("ENOENT"), { code: "ENOENT" }); };
  assert.deepEqual(
    readOverlaySkills({ globalPiDir: "/gpd", fs: { readdirSync: enoent, existsSync: () => false } }),
    { skills: [], truncated: false, unreachable: null },
    "an overlay carrying only models.json is a legal deployment, not an unknown tier",
  );
  assert.deepEqual(
    readOverlaySkills({ globalPiDir: "/gpd", fs: { readdirSync: () => { throw new Error("EACCES"); }, existsSync: () => false } }),
    { skills: [], truncated: false, unreachable: "unreadable" },
    "a failed read proves nothing: the ladder must treat this tier as unknown",
  );
  assert.deepEqual(readOverlaySkills({}), { skills: [], truncated: false, unreachable: null });
  assert.deepEqual(readOverlaySkills({ globalPiDir: "" }), { skills: [], truncated: false, unreachable: null });
});

test("readOverlaySkills caps the listing and says so", () => {
  const names = Array.from({ length: GRAPH_LIMITS.maxSkillsPerFolder + 1 }, (_, i) => `s${String(i).padStart(3, "0")}`);
  const fs = { readdirSync: () => names, existsSync: () => true };
  const out = readOverlaySkills({ globalPiDir: "/gpd", fs });
  assert.equal(out.skills.length, GRAPH_LIMITS.maxSkillsPerFolder);
  assert.equal(out.truncated, true, "a truncated listing's miss must read as unknown, so the cap is stated");
});

test("readStagedSkillsList adapts the worker reader's seams and preserves manifest order", () => {
  const seen = [];
  const readStaged = ({ globalPiDir, readFile, fileExists, readDir }) => {
    // The worker seams must be REAL functions adapted from fs -- the Dirent contract included.
    assert.equal(globalPiDir, "/gpd");
    assert.equal(typeof readFile, "function");
    assert.equal(typeof fileExists, "function");
    assert.equal(typeof readDir, "function");
    seen.push("called");
    return {
      skills: [
        { name: "zeta", package: "@a/one", dir: "one" },
        { name: "alpha", package: "@b/two", dir: "two" },
        { name: "zeta", package: "@b/two", dir: "two" },
        { name: "Bad.Name", package: "@b/two", dir: "two" },
        { name: "dup", package: "@a/one", dir: "one" },
        { name: "dup", package: "@a/one", dir: "one" },
      ],
      unenumerable: ["@z/glob", "@a/glob"],
    };
  };
  const out = readStagedSkillsList({ globalPiDir: "/gpd", readStaged });
  assert.deepEqual(seen, ["called"]);
  assert.deepEqual(out.skills, [
    { name: "zeta", package: "@a/one", dir: "one" },
    { name: "alpha", package: "@b/two", dir: "two" },
    { name: "zeta", package: "@b/two", dir: "two" },
    { name: "dup", package: "@a/one", dir: "one" },
  ], "manifest order is loader order -- resolution takes the first name match, so this list must not re-sort; per-dir dupes and charset failures drop");
  assert.deepEqual(out.unenumerable, ["@a/glob", "@z/glob"], "unenumerable is display-only, so it sorts");
  assert.equal(out.truncated, false);
});

test("readStagedSkillsList degrades: unset dir, throwing seams, junk shapes, and the cap", () => {
  const empty = { skills: [], unenumerable: [], truncated: false };
  assert.deepEqual(readStagedSkillsList({}), empty);
  assert.deepEqual(readStagedSkillsList({ globalPiDir: "" }), empty);
  assert.deepEqual(readStagedSkillsList({ globalPiDir: "/gpd", readStaged: () => { throw new Error("boom"); } }), empty);
  assert.deepEqual(readStagedSkillsList({ globalPiDir: "/gpd", readStaged: () => "junk" }), empty);

  const many = Array.from({ length: GRAPH_LIMITS.maxStagedSkills + 1 }, (_, i) => ({ name: `s${String(i).padStart(3, "0")}`, package: "@a/one", dir: "one" }));
  const out = readStagedSkillsList({ globalPiDir: "/gpd", readStaged: () => ({ skills: many, unenumerable: [] }) });
  assert.equal(out.skills.length, GRAPH_LIMITS.maxStagedSkills);
  assert.equal(out.truncated, true);
});

test("forgeRepoTargets lists each forge's repos from record targets, capped and sorted", () => {
  const records = [
    runRec({ jobId: "gh-1", kind: "github", target: "acme/website#41" }),
    runRec({ jobId: "gh-2", kind: "github", target: "acme/website#44" }),
    runRec({ jobId: "gh-3", kind: "github", target: "acme/api#7" }),
    runRec({ jobId: "gl-1", kind: "gitlab", target: "team/site!3" }),
    runRec({ jobId: "local-1", kind: "local", target: "local:website" }),
    runRec({ jobId: "gh-4", kind: "github", target: "weird-target-no-number" }),
  ];
  assert.deepEqual(forgeRepoTargets({ records }), {
    github: ["acme/api", "acme/website"],
    gitlab: ["team/site"],
  }, "repo halves only, deduped and sorted; local and non-repo-shaped targets contribute nothing");
});

test("forgeRepoTargets degrades on bad input and honours the cap", () => {
  assert.deepEqual(forgeRepoTargets({}), {});
  assert.deepEqual(forgeRepoTargets(), {});
  const many = Array.from({ length: GRAPH_LIMITS.maxReposListed + 3 }, (_, i) => runRec({ jobId: `gh-${i}`, kind: "github", target: `org/repo-${String(i).padStart(2, "0")}#1` }));
  assert.equal(forgeRepoTargets({ records: many }).github.length, GRAPH_LIMITS.maxReposListed, "a scope label, not an inventory");
});

test("readFolderSkills attaches the prose-loop hints from the SKILL.md body", () => {
  const md = '---\nname: build-report\ndescription: repeat daily\nai-trigger: allow\n---\nBuild it, then iterate until the report renders right.\n';
  const exec = skillExec([
    ["rev-parse HEAD", "abc123\n"],
    ["ls-tree -r -l -z abc123 .pi/", "100644 blob aaa     120\t.pi/skills/build-report/SKILL.md\0"],
    ["cat-file blob aaa", Buffer.from(md)],
  ]);
  const out = readFolderSkills({ folder: "/proj", exec });
  assert.deepEqual(out.skills[0].loops, [{ hint: "iterate until the report renders right" }], "the body's loop phrase, not the frontmatter's 'repeat daily'");
});

// ── scoped limits (issue #242, INT-SCOPED-LIMITS-FILE-CONTRACT) ──────────────────────────────────────

import { modelDollarKeyPrefix, scopeDollarKeyPrefix, scopeKeyPrefix } from "@edgehero/pi-dispatch/scoped-limits";
import { tempDir } from "./helpers/temp-dir.mjs";

test("readScopedLimits: valid file, missing file, invalid file (incl. a NEWER version, fail-loud)", () => {
  const fs = memFs({ "sl.json": JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] }) });
  const ok = readScopedLimits({ scopedLimitsPath: "sl.json", fs });
  assert.equal(ok.limits[0].day, 3);
  assert.deepEqual(readScopedLimits({ scopedLimitsPath: "absent.json", fs }), { missing: true });
  // One past the newest this build reads (3 since issue #596).
  const newer = readScopedLimits({ scopedLimitsPath: "v4.json", fs: memFs({ "v4.json": JSON.stringify({ version: 4, limits: [] }) }) });
  assert.match(newer.invalid, /newer pi-dispatch \(version 4; this build understands 3\)/);
});

test("writeScopedLimits: a MISSING file starts from the empty v1 shape and the write creates it", () => {
  const fs = memFs({});
  const res = writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (list) => [...list, { scope: "acme/web", day: 3 }] });
  assert.equal(res.ok, true);
  const written = JSON.parse(fs.files.get("sl.json"));
  assert.equal(written.version, 1);
  assert.deepEqual(written.limits, [{ scope: "acme/web", day: 3 }]);
  assert.ok(!fs.files.get("sl.json").includes("null"), "absent windows are omitted, never null-padded");
});

test("writeScopedLimits REFUSES a version-less or newer existing file -- read and write both refuse, no repair", () => {
  // The pause writer scavenges the raw array and would silently re-stamp a v2 file as v1 with its
  // unknown fields dropped -- the exact cap-widening the version field exists to prevent. This writer
  // reads through the parser instead: the downgrade pin.
  const versionless = memFs({ "sl.json": JSON.stringify({ limits: [{ scope: "a/b", day: 1 }] }) });
  const r1 = writeScopedLimits({ scopedLimitsPath: "sl.json", fs: versionless, mutate: (l) => l });
  assert.match(r1.invalid, /must have "version": 1/);
  assert.equal(JSON.parse(versionless.files.get("sl.json")).version, undefined, "the file bytes were not touched");
  const v4text = JSON.stringify({ version: 4, limits: [{ scope: "a/b", day: 1, hour: 2 }] });
  const v4 = memFs({ "sl.json": v4text });
  const r2 = writeScopedLimits({ scopedLimitsPath: "sl.json", fs: v4, mutate: (l) => l });
  assert.match(r2.invalid, /newer pi-dispatch/);
  assert.equal(v4.files.get("sl.json"), v4text, "never re-stamped down");
});

test("writeScopedLimits stamps version 3 only when a row carries a size, and a size off a project row is refused unwritten (issue #596)", () => {
  const projects = JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] });
  const fs = memFs({ "sl.json": JSON.stringify({ version: 2, limits: [{ scope: "project:shop", concurrent: 2 }] }), "projects.json": projects });
  const sized = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.map((r) => ({ ...r, memory: "1536m", cpus: 0.5 })) });
  assert.equal(sized.ok, true, sized.invalid);
  const written = JSON.parse(fs.files.get("sl.json"));
  assert.equal(written.version, 3);
  assert.deepEqual(written.limits, [{ scope: "project:shop", concurrent: 2, memory: "1536m", cpus: 0.5 }], "null size fields are omitted, set ones written in the parser's spelling");
  // Dropping the size again writes the lowest version that expresses the file.
  writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.map(({ memory, cpus, ...r }) => r) });
  assert.equal(JSON.parse(fs.files.get("sl.json")).version, 2);
  const before = fs.files.get("sl.json");
  const repo = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => [...l, { scope: "acme/web", memory: "2g" }] });
  assert.match(repo.invalid, /memory belong on a project row/);
  assert.equal(fs.files.get("sl.json"), before, "nothing written");
});

test("writeScopedLimits refuses to add or change a project:<id> row whose id is not in projects.json (issue #499 part B)", () => {
  const before = JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] });
  const projects = JSON.stringify({ version: 1, projects: [{ id: "shop", name: "Private Name", members: ["github:acme/web"] }] });
  const fs = memFs({ "sl.json": before, "projects.json": projects });
  // An id projects.json does not define: refused, the bytes untouched, no project name quoted, the file named.
  const missing = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => [...l, { scope: "project:tools", day: 2 }] });
  assert.match(missing.invalid, /project:tools names a project that is not in the projects file projects\.json/);
  assert.ok(!missing.invalid.includes("Private Name"));
  assert.equal(fs.files.get("sl.json"), before);
  // PI_PROJECTS_FILE unset (projectsPath null): no projects, the worker's reading, whatever a cwd projects.json holds.
  const unset = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: null, fs, mutate: (l) => [...l, { scope: "project:shop", day: 2 }] });
  assert.match(unset.invalid, /project:shop names a project that is not in the projects file \(PI_PROJECTS_FILE is unset/);
  // Set but unreadable: named as unreadable, never as a missing project.
  const absent = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "absent.json", fs, mutate: (l) => [...l, { scope: "project:shop", day: 2 }] });
  assert.match(absent.invalid, /the projects file absent\.json could not be read \(ENOENT\)/);
  assert.doesNotMatch(absent.invalid, /names a project/);
  // A projects file that does not load: the row cannot be checked, so it is refused.
  const broken = memFs({ "sl.json": before, "projects.json": "{broken" });
  assert.match(writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs: broken, mutate: (l) => [...l, { scope: "project:shop", day: 2 }] }).invalid, /projects file does not load/);
  // A defined id is written live, and a project row stamps version 2 (issue #499 part B), counts only or not.
  const ok = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => [...l, { scope: "project:shop", day: 2, concurrent: 1 }] });
  assert.deepEqual(ok, { ok: true });
  assert.deepEqual(JSON.parse(fs.files.get("sl.json")), { version: 2, limits: [{ scope: "acme/web", day: 3 }, { scope: "project:shop", day: 2, concurrent: 1 }] });
  // projects.json then loses the project: other rows may still be edited, but the write says it is not live...
  fs.files.set("projects.json", JSON.stringify({ version: 1, projects: [] }));
  const other = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.map((r, i) => (i === 0 ? { ...r, day: 4 } : r)) });
  assert.equal(other.ok, true, "an unchanged dangling row is not re-judged");
  assert.match(other.pending, /^project:shop names a project that is not in the projects file projects\.json; the worker applies this once its live projects define shop; if they do not, it keeps its last good limits/, "only what the admin can know");
  // ...the dangling row itself cannot be edited into a new state...
  const edit = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.map((r) => (r.scope === "project:shop" ? { ...r, day: 9 } : r)) });
  assert.match(edit.invalid, /project:shop names a project/);
  // ...and deleting it is always allowed, and live again.
  const del = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.filter((r) => r.scope !== "project:shop") });
  assert.deepEqual(del, { ok: true }, "deleting the dangling row is always allowed");
  assert.deepEqual(JSON.parse(fs.files.get("sl.json")).limits, [{ scope: "acme/web", day: 4 }]);
});

// The three ways an unchanged project row can dangle on disk (the round-2 review's cases). The worker takes such a write
// live while its LIVE projects still define the id (start-wiring pins that half); the admin cannot see those, so it
// says only that the worker applies the write once they define the id, never that it keeps its last good limits.
for (const variant of ["projects.json drops shop", "projects.json missing", "projects.json mid-edit"]) {
  test(`writeScopedLimits, an unchanged dangling project row (${variant}): written, and pending says only what the admin can know`, () => {
    const fs = memFs({ "sl.json": JSON.stringify({ version: 2, limits: [{ scope: "acme/web", day: 3 }, { scope: "project:shop", day: 2 }] }) });
    if (variant === "projects.json drops shop") fs.files.set("projects.json", JSON.stringify({ version: 1, projects: [] }));
    if (variant === "projects.json mid-edit") fs.files.set("projects.json", '{ "version": 1, "proj');
    const res = writeScopedLimits({ scopedLimitsPath: "sl.json", projectsPath: "projects.json", fs, mutate: (l) => l.map((r) => (r.scope === "acme/web" ? { ...r, day: 4 } : r)) });
    assert.equal(res.ok, true);
    assert.equal(JSON.parse(fs.files.get("sl.json")).limits[0].day, 4, "the edit is written");
    assert.match(res.pending, /the worker applies this once its live projects define shop; if they do not, it keeps its last good limits\. Run pi-dispatch doctor$/);
    assert.doesNotMatch(res.pending, /keeps its last good limits until/, "no claim that the write is not live");
  });
}

test("resolvePaths: projectsFile is the worker's reading of PI_PROJECTS_FILE (null when unset), apart from the panel default", () => {
  assert.equal(resolvePaths({}).projectsFile, null);
  assert.equal(resolvePaths({}).projectsPath, "./projects.json");
  assert.equal(resolvePaths({ PI_PROJECTS_FILE: "/d/projects.json" }).projectsFile, "/d/projects.json");
});

test("writeScopedLimits validates the RESULT through the shared parser and leaves bytes untouched on reject", () => {
  const before = JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] });
  const fs = memFs({ "sl.json": before });
  const res = writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (list) => [...list, { scope: "acme/web", week: 9 }] });
  assert.match(res.invalid, /duplicate scope/);
  assert.equal(fs.files.get("sl.json"), before);
  const glob = writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (list) => [...list, { scope: "acme/*", day: 1 }] });
  assert.match(glob.invalid, /scopes match exactly/);
  // Issue #498: a qualified row beside the bare row for the same repo is refused through the same parser, naming both.
  const mixed = writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (list) => [...list, { scope: "forgejo:acme/web", day: 1 }] });
  assert.match(mixed.invalid, /index 1.*at index 0/);
  assert.equal(fs.files.get("sl.json"), before);
});

test("readScopedBudget GETs only the windows a row caps; absent keys are honest zeros; dead queue degrades", async () => {
  const limits = [
    { scope: "acme/web", day: 3, week: 40, month: null, concurrent: 1 },
    { scope: "/srv/site", day: null, week: null, month: null, concurrent: 2 }, // concurrent-only: zero GETs
  ];
  const commands = [];
  const prefix = scopeKeyPrefix("acme/web");
  const redis = {
    async get(key) {
      commands.push(key);
      return key === dayKey(new Date(), prefix) ? "2" : null;
    },
    disconnect() {},
  };
  const res = await readScopedBudget({ url: "redis://x", limits, redisFn: () => redis });
  assert.deepEqual(res.rows, [{ day: 2, week: 0 }, {}]);
  assert.equal(commands.length, 2, "one GET per capped window, none for the concurrent-only row");
  assert.ok(commands.every((k) => k.startsWith(`${prefix}:`)), "keys recomputed through the shared scopeKeyPrefix");
  const dead = await readScopedBudget({ url: "not-a-url", limits });
  assert.ok(dead.unreachable, "junk URL degrades synchronously, never a timeout burn");
  assert.deepEqual(await readScopedBudget({ url: "redis://x", limits: [] }), { rows: [] });
});

test("issue #498: readScopedBudget reads a bare row's PRE-UPGRADE key, and a qualified row its own", async () => {
  // The literal is the key a bare "acme/web" row had before qualified scopes existed (sha256 of the bare string, 16 hex):
  // the worker reserves under it for every forge's job, so the counts an operator saw yesterday are the counts shown.
  const limits = [
    { scope: "acme/web", day: 3, week: null, month: null, concurrent: null },
    { scope: "github:acme/api", day: 5, week: null, month: null, concurrent: null },
  ];
  const now = new Date();
  const redis = {
    async get(key) {
      if (key === dayKey(now, "budget:s:86f279ce9c29f106")) return "2";
      if (key === dayKey(now, scopeKeyPrefix("github:acme/api"))) return "4";
      return null;
    },
    disconnect() {},
  };
  const res = await readScopedBudget({ url: "redis://x", limits, redisFn: () => redis });
  assert.deepEqual(res.rows, [{ day: 2 }, { day: 4 }]);
});

test("writeScopedLimits writes the LOWEST version that expresses the file: v1 stays v1, a dollar or model row makes v2 (#501 p5, #502 p6)", () => {
  const fs = memFs({ "sl.json": JSON.stringify({ version: 1, limits: [{ scope: "acme/web", day: 3 }] }) });
  assert.equal(writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (l) => [...l, { scope: "acme/api", week: 9 }] }).ok, true);
  assert.equal(JSON.parse(fs.files.get("sl.json")).version, 1, "count rows only: still version 1, readable by an older worker");
  assert.equal(writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (l) => [...l, { scope: "acme/ops", dayUsd: "2.5" }] }).ok, true);
  const v2 = JSON.parse(fs.files.get("sl.json"));
  assert.equal(v2.version, 2);
  assert.deepEqual(v2.limits[2], { scope: "acme/ops", dayUsd: "2.5" }, "nulls omitted");
  // Deleting the last dollar row steps back down to version 1.
  assert.equal(writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (l) => l.filter((r) => r.scope !== "acme/ops") }).ok, true);
  assert.equal(JSON.parse(fs.files.get("sl.json")).version, 1);
  assert.equal(writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (l) => [...l, { scope: "model:openai/gpt-x", monthUsd: 40 }] }).ok, true);
  const m = JSON.parse(fs.files.get("sl.json"));
  assert.equal(m.version, 2, "a model row needs version 2");
  assert.deepEqual(m.limits.at(-1), { scope: "model:openai/gpt-x", monthUsd: 40 });
  // An edit of the count fields keeps a dollar field the row already had (read-modify-write through the parser).
  assert.equal(writeScopedLimits({ scopedLimitsPath: "sl.json", fs, mutate: (l) => l.map((r) => (r.scope === "model:openai/gpt-x" ? { ...r, dayUsd: "1" } : r)) }).ok, true);
  assert.deepEqual(JSON.parse(fs.files.get("sl.json")).limits.at(-1), { scope: "model:openai/gpt-x", dayUsd: "1", monthUsd: "40.00" });
});

test("readScopedBudget also reads the DOLLAR keys a row caps, scope and model, under the worker's own prefixes", async () => {
  const limits = [
    { scope: "acme/web", day: 3, week: null, month: null, concurrent: null, dayUsd: "5.00", weekUsd: null, monthUsd: null },
    { scope: "model:OpenAI/gpt-x", day: null, week: null, month: null, concurrent: null, dayUsd: null, weekUsd: "10.00", monthUsd: null },
    { scope: "acme/count", day: 1 }, // a version 1 row: no dollar GET at all
  ];
  const now = new Date();
  const values = new Map([
    [dayKey(now, scopeDollarKeyPrefix("acme/web")), "1500000"],
    [weekKey(now, modelDollarKeyPrefix("openai/gpt-x")), "250000"],
  ]);
  const commands = [];
  const redis = {
    async get(key) {
      commands.push(key);
      return values.get(key) ?? null;
    },
    disconnect() {},
  };
  const res = await readScopedBudget({ url: "redis://x", limits, redisFn: () => redis });
  assert.deepEqual(res.rows, [{ day: 0, usdMicros: { day: 1_500_000 } }, { usdMicros: { week: 250_000 } }, { day: 0 }]);
  assert.equal(commands.length, 4, "one GET per capped window; a model row has no job-count GET");
  assert.ok(commands.some((k) => k.startsWith(`${modelDollarKeyPrefix("openai/gpt-x")}:`)), "the model key hashes the LOWERCASED ref");
});

// --- the fleet (issue #57) ------------------------------------------------------------------------------

// `routes` is what the worker publishes when a name was DECLARED, and it is what separates a host that
// drains a queue of its own from one that merely has a registry row. Every worker has a row; only a
// declared one has a queue. Hash values are strings, as Valkey returns them.
const fakeFleetRedis = (names, { routes = true } = {}) => () => ({
  async smembers() {
    return names;
  },
  async hgetall(key) {
    const name = key.replace("host:h:", "");
    return { name, beatAt: String(Date.now()), routes: String(routes) };
  },
  async srem() {},
  disconnect() {},
});

test("readHosts lists the fleet, and keeps 'none' distinct from 'could not ask'", async () => {
  const two = await readHosts({ url: "redis://x", redisFn: fakeFleetRedis(["mini2", "mini1"]) });
  assert.deepEqual(two.hosts.map((h) => h.name), ["mini1", "mini2"], "sorted, so the panel is stable");

  const none = await readHosts({ url: "redis://x", redisFn: () => ({ async smembers() { return []; }, disconnect() {} }) });
  assert.deepEqual(none, { hosts: [] });

  const dead = await readHosts({ url: "redis://x", redisFn: () => ({ async smembers() { throw new Error("ECONNREFUSED"); }, disconnect() {} }) });
  assert.ok(dead.unreachable, "a panel that renders this as 'no hosts' says the fleet is gone when Valkey blinked");
  assert.equal(dead.hosts, undefined);
});

// Issue #1062: a registry whose rows were not all read in time is neither "no hosts" nor "could not ask".
test("readHosts and fleetQueuesOn keep a listing whose rows were not all read in time apart: the rows read, and the registry's degradation said (#1062)", async () => {
  const held = () => ({ ...fakeFleetRedis(["mini1", "mini2"])(), hgetall: (key) => (key === "host:h:mini2" ? new Promise(() => {}) : fakeFleetRedis(["mini1", "mini2"])().hgetall(key)) });
  const part = await readHosts({ url: "redis://x", redisFn: held, timeoutMs: 400 });
  assert.deepEqual([part.hosts.map((h) => h.name), part.incomplete, part.unreachable], [["mini1"], "1 of 2 host rows not read", undefined]);
  const fleet = await fleetQueuesOn(held(), { timeoutMs: 400, discoverFn: async () => ({ names: [], incomplete: null }) });
  assert.deepEqual([fleet.names, fleet.blind, fleet.blindPartial, fleet.incomplete], [["pi-jobs", "pi-jobs@mini1"], "1 of 2 host rows not read", true, null], "a host whose row was not read may have a queue this set lacks");
  const whole = await fleetQueuesOn(fakeFleetRedis(["mini1"])(), { timeoutMs: 400, discoverFn: async () => ({ names: [], incomplete: null }) });
  assert.deepEqual([whole.blind, Object.hasOwn(whole, "blindPartial")], [null, false]);
  const down = await fleetQueuesOn({ ...fakeFleetRedis(["mini1"])(), async smembers() { throw new Error("ECONNREFUSED"); } }, { timeoutMs: 400, discoverFn: async () => ({ names: [], incomplete: null }) });
  assert.deepEqual([down.blind, Object.hasOwn(down, "blindPartial")], ["ECONNREFUSED", false], "a registry that could not be read is not one read in part");
});

test("a registry read in part keeps only the rows that did not answer: a host whose row answered empty is gone, as a whole read says; a queue it does not know is refused as read in part (#1062)", async () => {
  const logsDir = tempDir("pd-1062-gone-");
  const h = (name) => ({ name, routes: "true", beatAt: "1" });
  let answer = { hosts: [h("A"), h("B")] };
  const queue = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async pause() {}, client: Promise.resolve({}), async close() {} });
  const redis = { on() {}, async get() { return null; }, async mget(...keys) { return keys.map(() => null); }, async smembers() { return []; }, async hgetall() { return {}; }, async zrevrangebyscore() { return []; }, async exists() { return 0; }, async scan() { return ["0", []]; }, disconnect() {} };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => answer, discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), dollarEnvFn: () => ({ PI_SECRET_PROFILES: "prod:/opt/secret/p" }) });
  const rowsOf = (s) => s.hostBudgets.map((x) => `${x.name}${x.notRead ? "*" : ""}`);
  try {
    await reader.snapshot();
    answer = { hosts: [h("A")], incomplete: "1 of 2 host rows not read", unreadHosts: ["B"] };
    const one = await reader.snapshot();
    assert.deepEqual([rowsOf(one), one.queueCounts.map((q) => q.queue)], [["A", "B*"], ["pi-jobs", "pi-jobs@A", "pi-jobs@B"]]);
    // The secrets view is handed the rows read alone (A), said as read in part, never as a registry it could not read.
    assert.deepEqual([one.secretProfiles.hostsSeen, one.secretProfiles.hostsUnreadable, one.secretProfiles.hostsReadInPart], [1, false, true]);
    // C is new, A did not answer, and B's row answered empty (pruned: gone). B is dropped, as a whole read drops it.
    answer = { hosts: [h("C")], incomplete: "1 of 2 host rows not read", unreadHosts: ["A"] };
    const two = await reader.snapshot();
    assert.deepEqual([rowsOf(two), two.queueCounts.map((q) => q.queue)], [["A*", "C"], ["pi-jobs", "pi-jobs@A", "pi-jobs@C"]]);
    // A queue the set does not hold is refused, and the sentence says the registry was read in part.
    const refused = await reader.pauseQueue({ queue: "pi-jobs@Z", paused: true });
    assert.match(refused.invalid, /^"pi-jobs@Z" is not a queue this deployment drains \(pi-jobs, pi-jobs@A, pi-jobs@C\); the host registry was read in part, so the queue of a host whose row did not answer may be missing from that list\. Nothing was changed$/);
    assert.doesNotMatch(refused.invalid, /could not be read/);
    // A registry that then could not be read at all hands it no rows: the hosts are not known, never "no live host".
    answer = { unreachable: "registry unreadable" };
    const blind = await reader.snapshot();
    assert.deepEqual([blind.hostBudgets.length > 0, blind.secretProfiles.hostsSeen, blind.secretProfiles.hostsUnreadable, Object.hasOwn(blind.secretProfiles, "hostsReadInPart")], [true, null, true, false]);
  } finally {
    await reader.dispose();
  }
});

test("the fleet snapshot says which machine holds its new jobs for its own disk, and why (#1422)", async () => {
  const logsDir = tempDir("pd-1422-hold-");
  const at = Date.now();
  const idle = (name) => ({ name, beatAt: "1", startedAt: "5", staleMs: 1_000, consumers: JSON.stringify({ v: 1, startedAt: 5, rows: [{ role: "shared", state: "paused", connection: "ready", active: 0, rateLimited: false, lastFetchAt: 1, lastSuccessAt: 1, lastTakenAt: null, fetchAgeMs: 0, successAgeMs: 0 }] }) });
  const record = JSON.stringify({ v: 1, at, settings: { low: 15, critical: 5, lowGb: 30, criticalGb: 10, cacheHours: 72 }, state: "nothing-left", hold: { cause: "disk", scope: "host", reason: "disk-critical", since: at, volumes: ["jobs", "logs"] }, volumes: ["jobs", "logs"].map((id) => ({ id, read: true, free: 4e9, total: 100e9 })), usage: null, images: null, last: null });
  const queue = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getJobs() { return []; }, async getFailed() { return []; }, async getWaiting() { return []; }, async close() {} });
  const redis = { on() {}, async get() { return null; }, async mget(...keys) { return keys.map((k) => (k === "host:disk:mini1" ? record : null)); }, async smembers() { return []; }, async hgetall() { return {}; }, async zrevrangebyscore() { return []; }, async exists() { return 0; }, disconnect() {}, async quit() {} };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [idle("mini1"), idle("mini2")] }) });
  try {
    const { hostBudgets } = await reader.snapshot();
    assert.deepEqual(hostBudgets.find((h) => h.name === "mini1").consumerHealth.hold, { cause: "disk", since: new Date(at).toISOString(), volumes: ["jobs", "logs"], text: "the disk with the jobs folder and the logs has 4% free" });
    assert.equal(Object.hasOwn(hostBudgets.find((h) => h.name === "mini2").consumerHealth, "hold"), false);
  } finally {
    await reader.dispose();
  }
});

test("the fleet reader's registry read in part joins the rows it read to the last set, keeps the rows it did not read, and says the registry was read in part; its switch reaches every host it read (#1062)", async () => {
  const logsDir = tempDir("pd-1062-tick-");
  let clock = 1_000;
  // A consumer that reports failed, so a row's health read now is "failed" and one kept from before is "unknown".
  const failing = (name) => ({ name, routes: "true", beatAt: "1", startedAt: "5", staleMs: 1_000, consumers: JSON.stringify({ v: 1, startedAt: 5, rows: [{ role: "shared", state: "failed", connection: "ended", active: 0, rateLimited: false, lastFetchAt: null, lastSuccessAt: null, lastTakenAt: null, fetchAgeMs: null, successAgeMs: null }, { role: "sandbox", state: "failed", connection: "ended", active: 0, rateLimited: false, lastFetchAt: null, lastSuccessAt: null, lastTakenAt: null, fetchAgeMs: null, successAgeMs: null }, { role: "host", state: "failed", connection: "ended", active: 0, rateLimited: false, lastFetchAt: null, lastSuccessAt: null, lastTakenAt: null, fetchAgeMs: null, successAgeMs: null }] }) });
  let answer = { hosts: [failing("mini1")], incomplete: "1 of 2 host rows not read" };
  const flipped = [];
  const queue = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async pause() { flipped.push(opts?.name ?? "pi-jobs"); }, async close() {} });
  const redis = { on() {}, async get() { return null; }, async mget(...keys) { return keys.map(() => null); }, async smembers() { return []; }, async hgetall() { return {}; }, async zrevrangebyscore() { return []; }, async exists() { return 0; }, async scan() { return ["0", []]; }, async eval() { return null; }, pipeline() { return { hmget() { return this; }, async exec() { return []; } }; }, disconnect() {} };
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => answer, discoverHostQueuesFn: async () => ({ names: [], incomplete: "the queue scan ran out of time" }), nowFn: () => clock });
  try {
    // A first read in part: mini2's row did not answer, and the scan did not finish. mini1's queue is in the set.
    const first = await reader.snapshot();
    assert.deepEqual([first.queue.fleetDegraded, first.queue.registryReadInPart], ["1 of 2 host rows not read", true], "the registry is said to be read in part");
    assert.equal(first.hostsReadAt, 1_000, "a read in part dates the rows it read: hostsReadAt is that read's instant, never null");
    assert.deepEqual(first.queueCounts.map((q) => q.queue), ["pi-jobs", "pi-jobs@mini1"]);
    assert.deepEqual(first.hostBudgets.map((h) => [h.name, h.notRead === true]), [["mini1", false]], "the row that was read is kept, not marked");
    const paused = await reader.pause();
    assert.deepEqual([...new Set(flipped)].sort(), ["pi-jobs", "pi-jobs@mini1"], "the switch reaches the host it read, as the CLI's does");
    assert.equal(paused.results[0].res.blind, "1 of 2 host rows not read", "and says its list may be short");
    // A whole read, then one in part where mini1's row did not answer: mini1 keeps its last row and queue, its health
    // unknown and the row marked not read; mini2's is fresh. hostsReadAt is the later read's.
    clock = 2_000;
    answer = { hosts: [failing("mini1"), failing("mini2")] };
    const whole = await reader.snapshot();
    assert.deepEqual([whole.queue.fleetDegraded, Object.hasOwn(whole.queue, "registryReadInPart"), whole.queueCounts.map((q) => q.queue)], [null, false, ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]]);
    assert.equal(whole.hostBudgets.find((h) => h.name === "mini1").consumerHealth.state, "failed", "read now: its consumer's own state");
    clock = 3_000;
    answer = { hosts: [failing("mini2")], incomplete: "1 of 2 host rows not read" };
    const again = await reader.snapshot();
    assert.equal(again.queue.fleetDegraded, "1 of 2 host rows not read");
    assert.equal(again.hostsReadAt, 3_000);
    assert.deepEqual(again.queueCounts.map((q) => q.queue), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"], "mini1's queue is not dropped for a row that was not read");
    const kept = again.hostBudgets.find((h) => h.name === "mini1");
    assert.deepEqual([kept.notRead, kept.consumerHealth.state], [true, "unknown"], "the kept row is marked not read, and its last health is not passed off as now");
    assert.deepEqual([again.hostBudgets.find((h) => h.name === "mini2").notRead, again.hostBudgets.find((h) => h.name === "mini2").consumerHealth.state], [undefined, "failed"]);
  } finally {
    await reader.dispose();
  }
});

test("the kill switch says its list may be short by its OWN discovery's registry read, never by what a snapshot beside it read while it flipped (#1073)", async () => {
  // Issue #1073 names it, beside the waiting read's: the reader keeps the last registry read of any call in a variable,
  // and a pause waits on its flips after its discovery. A snapshot beside it can read the registry in that wait; what
  // the switch says of its list is still its own discovery's, either way round.
  const tick = () => new Promise((resolve) => setImmediate(resolve));
  const down = { unreachable: "timed out reaching the host registry" };
  for (const [mine, beside] of [[down, { hosts: [] }], [{ hosts: [] }, down]]) {
    const logsDir = tempDir("pd-1073-switch-own-");
    let open = null;
    let gate = null;
    const queue = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async isPaused() { return false; }, async getJobCounts() { return { waiting: 0 }; }, async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; }, async getFailed() { return []; }, async pause() { if (gate) await gate; }, async close() {} });
    const redis = { on() {}, async get() { return null; }, async mget(...keys) { return keys.map(() => null); }, async smembers() { return []; }, async hgetall() { return {}; }, async zrevrangebyscore() { return []; }, async exists() { return 0; }, async scan() { return ["0", []]; }, async eval() { return null; }, pipeline() { return { hmget() { return this; }, async exec() { return []; } }; }, disconnect() {} };
    const answers = [mine, beside];
    const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 }, { makeQueueFn: queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => answers.shift() ?? { hosts: [] }, discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => 1_000 });
    try {
      gate = new Promise((resolve) => { open = resolve; });
      const pausing = reader.pause();
      // Its discovery has read the registry, and its flips wait.
      while (answers.length > 1) await tick();
      await tick();
      const snap = await reader.snapshot();
      gate = null;
      open();
      const res = (await pausing).results[0].res;
      const what = `own ${JSON.stringify(mine)}, beside ${JSON.stringify(beside)}`;
      assert.equal(Boolean(snap.queue.fleetDegraded), Boolean(beside.unreachable), `${what}: the snapshot beside it read the registry as it says`);
      assert.equal(res.blind ?? null, mine.unreachable ?? null, `${what}: the switch says its own discovery's word`);
    } finally {
      open?.();
      await reader.dispose();
    }
  }
});

test("resolveWorkerCount prefers the registry, because getWorkers rests on CLIENT SETNAME", () => {
  assert.deepEqual(resolveWorkerCount({ hosts: [{ name: "b", routes: "true" }, { name: "a", routes: "true" }], workerCount: 9 }), { count: 2, names: ["a", "b"] });
  assert.deepEqual(resolveWorkerCount({ hosts: [], workerCount: 2 }), { count: 2, names: [] }, "an unnamed fleet still counts");
  assert.deepEqual(resolveWorkerCount({ hosts: [], workerCount: 0 }), { count: "unknown", names: [] }, "and neither answering is still unknown");
});

test("the status read SPANS every queue, so a named host's work is not invisible", async () => {
  // A read of `pi-jobs` alone would report an idle deployment while a named host was busy, and the pause
  // state would be the state of half of it.
  const asked = [];
  const makeQueueFn = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    asked.push(name);
    return {
      async isPaused() { return false; },
      async getJobCounts() { return name === "pi-jobs" ? { waiting: 1, active: 0 } : { waiting: 2, active: 3 }; },
      async getWorkers() { return []; },
      async close() {},
    };
  };
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1"]) });
  assert.deepEqual(asked.sort(), ["pi-jobs", "pi-jobs@mini1"]);
  assert.equal(res.counts.waiting, 3, "summed: an operator asking what the deployment is doing means the deployment");
  assert.equal(res.counts.active, 3);
  assert.deepEqual(res.workerNames, ["mini1"]);
});

test("the kill switch reaches EVERY queue, because half a deployment is the same silent no-op", async () => {
  const paused = [];
  const makeQueueFn = (_c, opts) => ({
    async pause() { paused.push(opts?.name ?? "pi-jobs"); },
    async resume() {},
    async close() {},
  });
  const res = await setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2"]) });
  assert.equal(res.ok, true);
  assert.deepEqual(paused.sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]);
});

test("schedulers are read across the fleet, or the panel shows zero while cron runs", async () => {
  const makeQueueFn = (_c, opts) => ({
    async getJobSchedulers() {
      return opts?.name === "pi-jobs@mini1" ? [{ key: "nightly", pattern: "0 3 * * *", next: Date.now() + 1000 }] : [];
    },
    async close() {},
  });
  const res = await readSchedulers({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1"]) });
  assert.equal(res.length, 1, "a named host installs its schedulers on its OWN queue");
  assert.equal(res[0].key, "nightly");
});

test("a pause that fails PARTWAY names what it already stopped", async () => {
  // The worst answer available would be a bare `{ unreachable }`: an operator reads that as "nothing
  // happened" and walks away from a fleet where one host is stopped and another is still spending.
  const makeQueueFn = (_c, opts) => ({
    name: opts?.name ?? "pi-jobs",
    async pause() {
      if (this.name === "pi-jobs@mini2") throw new Error("down");
    },
    async resume() {},
    async close() {},
  });
  const res = await setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2"]) });
  assert.match(res.unreachable, /down/);
  assert.deepEqual(res.partial.done, ["pi-jobs", "pi-jobs@mini1"], "and says exactly which queues it did stop");
  assert.equal(res.partial.failed, "pi-jobs@mini2", "and which one it did not, so an operator can finish the job");
});

// Issue #842: the kill switch on a Valkey that is connected and stopped answering. Every queue is a bounded step, so
// the answer comes within the bound and says which queues are known switched and which are not.
const neverSettles = () => new Promise(() => {});
const lostAnswer = () => Object.assign(new Error("Command timed out"), { code: "ETIMEDOUT", valkeyMayStillRun: true });
/** `promise`'s answer, or "hung" after `ms`: a test of a bound must not wait for the thing it bounds. */
const orHung = (promise, ms = 2000) => {
  let timer;
  return Promise.race([promise, new Promise((resolve) => (timer = setTimeout(resolve, ms, "hung")))]).finally(() => clearTimeout(timer));
};

test("a pause goes to every queue at once and answers within its bound when queues never answer: known paused, not confirmed, refused (#842)", async () => {
  const asked = [];
  const closed = [];
  const dropped = [];
  const conns = [];
  const makeQueueFn = (_c, opts) => ({
    name: opts?.name ?? "pi-jobs",
    pause() {
      asked.push(this.name);
      if (this.name === "pi-jobs@mini1") return neverSettles();
      if (this.name === "pi-jobs@mini2") return Promise.reject(lostAnswer());
      if (this.name === "pi-jobs@mini3") return Promise.reject(new Error("Stream isn't writeable and enableOfflineQueue options is false"));
      return Promise.resolve();
    },
    close() {
      closed.push(this.name);
      return neverSettles();
    },
    disconnect() {
      dropped.push(this.name);
    },
  });
  const parseConnectionFn = (url, options) => {
    conns.push(options);
    return {};
  };
  const started = Date.now();
  const res = await orHung(setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn, redisFn: fakeFleetRedis(["mini1", "mini2", "mini3"]), stepTimeoutMs: 60, closeTimeoutMs: 30 }));
  assert.notEqual(res, "hung", "the kill switch answered though one queue never did and no close was answered");
  assert.ok(Date.now() - started < 1500, "within the step's bound, not once per queue");
  assert.deepEqual(asked, ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"], "every queue was asked: one that does not answer holds no other");
  assert.deepEqual(res.partial, {
    done: ["pi-jobs"],
    failed: "pi-jobs@mini1",
    error: "no answer within 0.06 seconds",
    unconfirmed: ["pi-jobs@mini1", "pi-jobs@mini2"],
    refused: ["pi-jobs@mini3"],
    notTried: [],
  });
  assert.equal(res.ok, undefined);
  // Every queue is the console's bounded kind, so a pause that was sent ends at the client's bound with its mark.
  assert.deepEqual(conns, Array(4).fill({ failFast: true, commandTimeoutMs: 5000 }));
  // The closes were started and not waited for; one that is not answered has its connection dropped.
  assert.deepEqual(closed.sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"]);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.deepEqual(dropped.sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"]);
});

test("a resume goes one queue at a time and stops at the first that does not answer: the rest are not tried (#842)", async () => {
  for (const lost of [neverSettles, () => Promise.reject(lostAnswer())]) {
    const asked = [];
    const makeQueueFn = (_c, opts) => ({
      name: opts?.name ?? "pi-jobs",
      async pause() {},
      resume() {
        asked.push(this.name);
        return this.name === "pi-jobs@mini1" ? lost() : Promise.resolve();
      },
      async close() {},
    });
    const res = await orHung(setQueuePaused({ url: "redis://x", paused: false, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2", "mini3"]), stepTimeoutMs: 60 }));
    assert.notEqual(res, "hung");
    assert.deepEqual(asked, ["pi-jobs", "pi-jobs@mini1"], "no resume is sent past the one that was lost: it would start spending unobserved when Valkey wakes");
    assert.deepEqual({ ...res.partial, error: null }, { done: ["pi-jobs"], failed: "pi-jobs@mini1", error: null, unconfirmed: ["pi-jobs@mini1"], refused: [], notTried: ["pi-jobs@mini2", "pi-jobs@mini3"] });
  }
});

// Issue #1014: an error reply can follow a switch the script already made (a Lua script is not rolled back, and
// BullMQ's XADD to the events stream comes last), so only a refusal before the script runs is "unchanged"; any other
// error reply is read back. Valkey's own words, measured.
const NOPERM_EVALSHA = "NOPERM User op has no permissions to run the 'evalsha' command";
const WRONGTYPE_IN_SCRIPT = "WRONGTYPE Operation against a key holding the wrong kind of value script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:57.";
// A write inside the script on a read-only replica: a refusal's code, raised after the writes before it.
const READONLY_IN_SCRIPT = "READONLY You can't write against a read only replica. script: b4514f4b39660691beec2ab3023b9b46b093b439, on @user_script:30.";
const replyError = (message) => Object.assign(new Error(message), { name: "ReplyError" });

test("a pause or resume Valkey answers with an error after its script may have run is read back and said as it reads, never as unchanged (#1014)", async () => {
  // name -> [what the write does, what a read back answers (undefined: never)]
  const plan = {
    "pi-jobs": [() => Promise.resolve(), undefined],
    "pi-jobs@mini1": [() => Promise.reject(replyError(WRONGTYPE_IN_SCRIPT)), true],
    "pi-jobs@mini2": [() => Promise.reject(replyError(NOPERM_EVALSHA)), undefined],
    "pi-jobs@mini3": [() => Promise.reject(replyError(WRONGTYPE_IN_SCRIPT)), undefined],
    "pi-jobs@mini4": [() => Promise.reject(replyError(READONLY_IN_SCRIPT)), false],
  };
  const read = [];
  const makeQueueFn = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    const [act, reads] = plan[name];
    return { name, pause: act, resume: act, isPaused: () => (read.push(name), reads === undefined ? neverSettles() : Promise.resolve(reads)), async close() {}, disconnect() {} };
  };
  const res = await orHung(setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2", "mini3", "mini4"]), stepTimeoutMs: 80 }));
  assert.notEqual(res, "hung");
  assert.deepEqual(res.partial, {
    done: ["pi-jobs"],
    failed: "pi-jobs@mini1",
    error: WRONGTYPE_IN_SCRIPT,
    unconfirmed: ["pi-jobs@mini3"],
    refused: ["pi-jobs@mini2"],
    notTried: [],
    errored: [{ queue: "pi-jobs@mini1", reads: "paused" }, { queue: "pi-jobs@mini4", reads: "running" }],
    // Issue #1064: the code of each reply a queue's switch ended on, refused or errored; none for a lost answer.
    codes: { "pi-jobs@mini1": "WRONGTYPE", "pi-jobs@mini2": "NOPERM", "pi-jobs@mini4": "READONLY" },
  });
  assert.deepEqual(read.sort(), ["pi-jobs@mini1", "pi-jobs@mini3", "pi-jobs@mini4"], "only an error reply that may follow the script is read back; a refusal before it is not, and a refusal's code raised inside the script is");
  // Issue #1064: a resume goes on past a queue Valkey ANSWERED, an error after the script or a refusal before it, and
  // each is in the outcome for itself. It stopped at the first, so the shared queue answered with an error (the first
  // of every walk) left every host's queue untried.
  plan["pi-jobs"] = [() => Promise.reject(replyError(WRONGTYPE_IN_SCRIPT)), false];
  const resumed = await orHung(setQueuePaused({ url: "redis://x", paused: false, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2"]), stepTimeoutMs: 80 }));
  assert.deepEqual({ ...resumed.partial, error: null }, { done: [], failed: "pi-jobs", error: null, unconfirmed: [], refused: ["pi-jobs@mini2"], notTried: [], errored: [{ queue: "pi-jobs", reads: "running" }, { queue: "pi-jobs@mini1", reads: "paused" }], codes: { "pi-jobs": "WRONGTYPE", "pi-jobs@mini1": "WRONGTYPE", "pi-jobs@mini2": "NOPERM" } });
});

// Issue #1064: one queue Valkey answers with an error (its meta key holding a string) stopped a fleet resume there,
// on every press, and every queue after it in the walk stayed paused. Through the real walk, with that queue first, in
// the middle and last.
test("a resume reaches every queue Valkey answers for, wherever the one it answers with an error stands in the walk, and still stops at the first that got no answer (#1064)", async () => {
  const names = ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2", "pi-jobs@mini3"];
  const over = async (kinds) => {
    const sent = [];
    const makeQueueFn = (_c, opts) => {
      const name = opts?.name ?? "pi-jobs";
      const act = () => {
        sent.push(name);
        if (kinds[name] === "errored") return Promise.reject(replyError(WRONGTYPE_IN_SCRIPT));
        if (kinds[name] === "refused") return Promise.reject(replyError(NOPERM_EVALSHA));
        if (kinds[name] === "threw") return Promise.reject(new Error("Connection is closed."));
        if (kinds[name] === "silent") return neverSettles();
        return Promise.resolve();
      };
      return { name, pause: act, resume: act, isPaused: () => Promise.reject(replyError("WRONGTYPE Operation against a key holding the wrong kind of value")), async close() {}, disconnect() {} };
    };
    const res = await orHung(setQueuePaused({ url: "redis://x", paused: false, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2", "mini3"]), stepTimeoutMs: 80 }));
    assert.notEqual(res, "hung");
    return { sent, partial: res.partial };
  };
  for (const bad of names) {
    const { sent, partial } = await over({ [bad]: "errored" });
    assert.deepEqual(sent, names, `${bad}: every queue was sent its resume, in the walk's order`);
    assert.deepEqual([partial.done, partial.errored, partial.notTried, partial.failed, partial.codes], [names.filter((n) => n !== bad), [{ queue: bad, reads: "unknown" }], [], bad, { [bad]: "WRONGTYPE" }], bad);
  }
  // A refusal before the script, and a resume that failed before it was sent, are passed the same way.
  const mixed = await over({ "pi-jobs": "refused", "pi-jobs@mini1": "threw", "pi-jobs@mini2": "errored" });
  assert.deepEqual(mixed.sent, names);
  assert.deepEqual([mixed.partial.done, mixed.partial.refused, mixed.partial.notTried, mixed.partial.codes], [["pi-jobs@mini3"], ["pi-jobs", "pi-jobs@mini1"], [], { "pi-jobs": "NOPERM", "pi-jobs@mini2": "WRONGTYPE" }]);
  // What stops the walk is a resume that got no answer: none is sent after it, since it may land when Valkey wakes.
  const lost = await over({ "pi-jobs": "errored", "pi-jobs@mini1": "silent" });
  assert.deepEqual(lost.sent, ["pi-jobs", "pi-jobs@mini1"]);
  assert.deepEqual([lost.partial.done, lost.partial.unconfirmed, lost.partial.notTried], [[], ["pi-jobs@mini1"], ["pi-jobs@mini2", "pi-jobs@mini3"]]);
});

// Issue #1041: a read back Valkey answers with an error is Valkey answering, so the queue stays one answered with an error,
// its state unknown; only a read back that gets no answer leaves it not confirmed.
test("a pause whose read back Valkey answers with an error too stays answered with an error, its state unknown, and only a read back with no answer is not confirmed (#1041)", async () => {
  const wrongType = "WRONGTYPE Operation against a key holding the wrong kind of value";
  // name -> what a read back of the queue does, after its pause was answered with an error raised inside the script
  const readBack = {
    "pi-jobs@mini1": () => Promise.reject(replyError(wrongType)),
    "pi-jobs@mini2": () => Promise.reject(Object.assign(new Error("Connection is closed."), { valkeyMayStillRun: true })),
    "pi-jobs@mini3": () => Promise.resolve(1),
    "pi-jobs@mini4": neverSettles,
  };
  const makeQueueFn = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    const act = name === "pi-jobs" ? () => Promise.resolve() : () => Promise.reject(replyError(WRONGTYPE_IN_SCRIPT));
    return { name, pause: act, resume: act, isPaused: () => readBack[name](), async close() {}, disconnect() {} };
  };
  const res = await orHung(setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2", "mini3", "mini4"]), stepTimeoutMs: 80 }));
  assert.notEqual(res, "hung");
  assert.deepEqual({ ...res.partial, error: null }, {
    done: ["pi-jobs"],
    failed: "pi-jobs@mini1",
    error: null,
    unconfirmed: ["pi-jobs@mini2", "pi-jobs@mini4"],
    refused: [],
    notTried: [],
    errored: [{ queue: "pi-jobs@mini1", reads: "unknown" }, { queue: "pi-jobs@mini3", reads: "unknown" }],
    codes: { "pi-jobs@mini1": "WRONGTYPE", "pi-jobs@mini3": "WRONGTYPE" },
  }, "an error reply to the read, or an answer that is not a yes or no, is an answer; a lost connection or no reply is not");
});

test("the console's own switch, through a real Valkey whose queue's meta key holds a string, says the pause was answered with an error and its state unknown, never only not confirmed (#1041, VALKEY_TEST_URL)", { skip: process.env.VALKEY_TEST_URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async () => {
  const { makeQueue } = await import("@edgehero/pi-dispatch/queue");
  const { makeRedisClient, parseConnection } = await import("@edgehero/pi-dispatch/connection");
  const url = process.env.VALKEY_TEST_URL;
  const prefix = `pd1041-${process.pid}-${Date.now()}-`;
  const direct = makeRedisClient(url);
  direct.on("error", () => {});
  const logsDir = tempDir("pd-1041-switch-");
  const triggersPath = join(logsDir, "triggers.json");
  writeFileSync(triggersPath, '{ "triggers": [] }\n');
  const asked = (connection, opts) => {
    const name = opts?.name ?? "pi-jobs";
    const queue = makeQueue(connection, { name: `${prefix}${name}` });
    return new Proxy(queue, { get: (target, key) => (key === "name" ? name : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
  };
  const reader = createFleetReader({ valkeyUrl: url, logsDir, triggersPath }, {
    makeQueueFn: asked,
    readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: ["pi-jobs@hostb"] }), readOnly: true,
  });
  const key = (name, part) => `bull:${prefix}${name}:${part}`;
  try {
    // A job waiting on the host queue, whose meta key then holds a string: the pause script moves the job and fails at
    // the meta key, and the read back of the paused flag fails on it too.
    const seed = makeQueue(parseConnection(url), { name: `${prefix}pi-jobs@hostb` });
    await seed.add("seed", { kind: "local" }, { jobId: "seed-1041" });
    await seed.close();
    await direct.del(key("pi-jobs@hostb", "meta"));
    await direct.set(key("pi-jobs@hostb", "meta"), "not a hash");
    const paused = (await reader.pause()).results[0].res;
    assert.deepEqual(paused.partial.errored, [{ queue: "pi-jobs@hostb", reads: "unknown" }], JSON.stringify(paused));
    assert.deepEqual([paused.partial.done, paused.partial.unconfirmed, paused.partial.refused], [["pi-jobs"], [], []]);
    assert.deepEqual([await direct.llen(key("pi-jobs@hostb", "paused")), await direct.llen(key("pi-jobs@hostb", "wait"))], [1, 0], "the job moved, so part of the pause applied, as said");
    // One queue's pause of it says the same in its own sentence.
    assert.deepEqual(await reader.pauseQueue({ queue: "pi-jobs@hostb", paused: true }), { invalid: queueSwitchErrored("pi-jobs@hostb", true, "unknown"), partial: true });
  } finally {
    await reader.dispose();
    let cursor = "0";
    do {
      const [next, keys] = await direct.scan(cursor, "MATCH", `bull:${prefix}*`, "COUNT", 500);
      cursor = String(next);
      if (keys.length > 0) await direct.del(...keys);
    } while (cursor !== "0");
    direct.disconnect();
  }
});

test("a switch preview's snapshot, the per-tick one and the status read, through a real Valkey where one queue's meta key holds a string, name that queue as answered with WRONGTYPE and read the rest (#1053, #1064, VALKEY_TEST_URL)", { skip: process.env.VALKEY_TEST_URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async () => {
  const { makeQueue } = await import("@edgehero/pi-dispatch/queue");
  const { makeRedisClient, parseConnection } = await import("@edgehero/pi-dispatch/connection");
  const url = process.env.VALKEY_TEST_URL;
  const prefix = `pd1053-${process.pid}-${Date.now()}-`;
  const direct = makeRedisClient(url);
  direct.on("error", () => {});
  const logsDir = tempDir("pd-1053-snapshot-");
  const triggersPath = join(logsDir, "triggers.json");
  writeFileSync(triggersPath, '{ "triggers": [] }\n');
  const asked = (connection, opts) => {
    const name = opts?.name ?? "pi-jobs";
    const queue = makeQueue(connection, { name: `${prefix}${name}` });
    return new Proxy(queue, { get: (target, key) => (key === "name" ? name : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
  };
  const reader = createFleetReader({ valkeyUrl: url, logsDir, triggersPath }, {
    makeQueueFn: asked,
    readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: ["pi-jobs@hosta", "pi-jobs@hostb"] }), readOnly: true,
  });
  const key = (name, part) => `bull:${prefix}${name}:${part}`;
  try {
    for (const name of ["pi-jobs@hosta", "pi-jobs@hostb"]) {
      const seed = makeQueue(parseConnection(url), { name: `${prefix}${name}` });
      await seed.add("seed", { kind: "local" }, { jobId: `seed-1053-${name.slice(-1)}` });
      await seed.close();
    }
    await direct.del(key("pi-jobs@hostb", "meta"));
    await direct.set(key("pi-jobs@hostb", "meta"), "not a hash");
    const s = await reader.snapshot({ switchQueues: true });
    assert.deepEqual(s.queueErrors, { "pi-jobs@hostb": "WRONGTYPE" });
    assert.deepEqual(s.queueCounts.map((q) => q.queue), ["pi-jobs", "pi-jobs@hosta"], "every other queue is read");
    assert.equal(s.queueCounts.find((q) => q.queue === "pi-jobs@hosta").counts.waiting, 1);
    assert.ok(!JSON.stringify(s).includes("Operation against"), "the reply's code alone");
    const one = await reader.snapshot({ switchQueues: true, queue: "pi-jobs@hostb" });
    assert.deepEqual(one.queueErrors, { "pi-jobs@hostb": "WRONGTYPE" }, "the one-queue read names it too");
    // The per-tick read, every page's (issue #1064): it failed whole on that key, as a Valkey that could not be read.
    const paged = createFleetReader({ valkeyUrl: url, logsDir, triggersPath }, {
      makeQueueFn: asked,
      readLiveHostsFn: async () => ({ hosts: [{ name: "hosta", routes: "true" }, { name: "hostb", routes: "true" }] }), discoverHostQueuesFn: async () => ({ names: [] }), readOnly: true,
    });
    try {
      const tick = await paged.snapshot();
      assert.deepEqual([tick.queueErrors, tick.queueCounts.map((q) => q.queue), tick.queue.queues, tick.queue.pausedState, tick.queue.pausedPartial], [{ "pi-jobs@hostb": "WRONGTYPE" }, ["pi-jobs", "pi-jobs@hosta"], 3, false, false]);
      assert.deepEqual([tick.queue.counts.waiting, Object.hasOwn(tick, "switchErrored")], [1, false], "hosta's one job, and hostb's in no sum");
      // hosta paused for real: every queue that was read but one is running, so partly paused, on a queue that was read.
      const hosta = makeQueue(parseConnection(url), { name: `${prefix}pi-jobs@hosta` });
      await hosta.pause();
      await hosta.close();
      const half = await paged.snapshot();
      assert.deepEqual([half.queue.pausedState, half.queue.pausedPartial, half.queueErrors], [false, true, { "pi-jobs@hostb": "WRONGTYPE" }]);
    } finally {
      await paged.dispose();
    }
    // The status read behind `/dispatch status`, `dispatch_status` and the setup wizard's probe (issue #1064): it answered
    // `{ unreachable }` with Valkey's own words for the whole deployment.
    const probe = () => ({ on() {}, disconnect() {}, async smembers() { return []; }, async scan() { return ["0", ["bull:pi-jobs@hosta:meta", "bull:pi-jobs@hostb:meta"]]; } });
    const state = await readQueueState({ url, makeQueueFn: asked, redisFn: probe, readOnly: true });
    assert.deepEqual([state.unreachable, state.partial, state.unavailableQueues, state.queueErrors, state.queues, state.pausedState, state.pausedPartial], [undefined, true, ["pi-jobs@hostb"], { "pi-jobs@hostb": "WRONGTYPE" }, 3, false, true]);
    assert.ok(!JSON.stringify(state).includes("Operation against"), "the reply's code alone");
  } finally {
    await reader.dispose();
    let cursor = "0";
    do {
      const [next, keys] = await direct.scan(cursor, "MATCH", `bull:${prefix}*`, "COUNT", 500);
      cursor = String(next);
      if (keys.length > 0) await direct.del(...keys);
    } while (cursor !== "0");
    direct.disconnect();
  }
});

test("the console's own switch, through a real Valkey whose pause and resume scripts fail after they switched the queue, says the queue as Valkey holds it (#1014, VALKEY_TEST_URL)", { skip: process.env.VALKEY_TEST_URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async () => {
  const { makeQueue } = await import("@edgehero/pi-dispatch/queue");
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  const url = process.env.VALKEY_TEST_URL;
  // Every queue the switch names is one of this test's own (its name prefixed), so no other test's queue is paused.
  const prefix = `pd1014-${process.pid}-${Date.now()}-`;
  const direct = makeRedisClient(url);
  direct.on("error", () => {});
  const logsDir = tempDir("pd-1014-switch-");
  const triggersPath = join(logsDir, "triggers.json");
  writeFileSync(triggersPath, '{ "triggers": [] }\n');
  // The real queue, under the name the switch asked for: the reader keys its pool by a queue's name.
  const asked = (connection, opts) => {
    const name = opts?.name ?? "pi-jobs";
    const queue = makeQueue(connection, { name: `${prefix}${name}` });
    return new Proxy(queue, { get: (target, key) => (key === "name" ? name : typeof target[key] === "function" ? target[key].bind(target) : target[key]) });
  };
  const reader = createFleetReader({ valkeyUrl: url, logsDir, triggersPath }, {
    makeQueueFn: asked,
    readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [] }), readOnly: true,
  });
  const meta = `bull:${prefix}pi-jobs:meta`;
  try {
    // pause-7.lua moves the jobs and flips the flag, then XADDs to the events stream: a string there fails it after.
    await direct.set(`bull:${prefix}pi-jobs:events`, "not a stream");
    const paused = (await reader.pause()).results[0].res;
    assert.deepEqual(paused.partial.errored, [{ queue: "pi-jobs", reads: "paused" }], JSON.stringify(paused));
    assert.deepEqual(paused.partial.refused, [], "never unchanged");
    assert.equal(await direct.hexists(meta, "paused"), 1, "paused, as said");
    const resumed = (await reader.resume()).results[0].res;
    assert.deepEqual(resumed.partial.errored, [{ queue: "pi-jobs", reads: "running" }], JSON.stringify(resumed));
    assert.deepEqual(resumed.partial.refused, []);
    assert.equal(await direct.hexists(meta, "paused"), 0, "running again, as said: the dangerous direction");
  } finally {
    await reader.dispose();
    let cursor = "0";
    do {
      const [next, keys] = await direct.scan(cursor, "MATCH", `bull:${prefix}*`, "COUNT", 500);
      cursor = String(next);
      if (keys.length > 0) await direct.del(...keys);
    } while (cursor !== "0");
    direct.disconnect();
  }
});

test("the kill switch answers before any close is answered, and a queue that cannot be built is that queue's refusal, not the switch's (#842)", async () => {
  const closes = [];
  const makeQueueFn = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    if (name === "pi-jobs@mini2") throw new Error("a queue name BullMQ refuses");
    return { name, async pause() {}, close: () => (closes.push(name), neverSettles()), disconnect() {} };
  };
  const started = Date.now();
  // A close bound far past the test's patience: an answer that waited for a close would not come in time.
  const res = await orHung(setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2"]), closeTimeoutMs: 60_000 }), 1500);
  assert.notEqual(res, "hung", "the answer does not wait for a close");
  assert.ok(Date.now() - started < 1000);
  assert.deepEqual(res.partial, { done: ["pi-jobs", "pi-jobs@mini1"], failed: "pi-jobs@mini2", error: "a queue name BullMQ refuses", unconfirmed: [], refused: ["pi-jobs@mini2"], notTried: [] });
  assert.deepEqual(closes.sort(), ["pi-jobs", "pi-jobs@mini1"], "and every queue that was built is asked to close");
});

test("a status read builds bounded queues, and its closes are started at once and end by their bound (#842)", { timeout: 15_000 }, async () => {
  const { VALKEY_COMMAND_TIMEOUT_MS } = await import("@edgehero/pi-dispatch/connection");
  // A step must outlast the client's own bound, or it would fire first and a sent pause would lose its mark.
  assert.ok(SWITCH_STEP_TIMEOUT_MS > VALKEY_COMMAND_TIMEOUT_MS, `${SWITCH_STEP_TIMEOUT_MS} > ${VALKEY_COMMAND_TIMEOUT_MS}`);
  const conns = [];
  const closes = [];
  const dropped = [];
  const parseConnectionFn = (_url, options) => (conns.push(options), {});
  const makeQueueFn = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    return { name, async isPaused() { return false; }, async getJobCounts() { return {}; }, async getWorkers() { return []; }, async pause() {}, close: () => (closes.push(name), neverSettles()), disconnect: () => dropped.push(name) };
  };
  const started = Date.now();
  const state = await orHung(readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn, redisFn: fakeFleetRedis(["mini1", "mini2"]) }), 4000);
  assert.notEqual(state, "hung", "a close that is never answered does not hold the status read");
  assert.equal(state.pausedState, false);
  assert.ok(Date.now() - started < 2500, "one close bound for all three queues, not one each");
  assert.deepEqual([closes.sort(), dropped.sort()], [["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"], ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]]);
  assert.deepEqual(conns, Array(3).fill({ failFast: true, commandTimeoutMs: 5000 }));
});

test("the kill switch goes to both Valkeys at once: one that never answers does not hold the other's pause (#842)", async () => {
  const started = [];
  let releaseFirst;
  const setFn = ({ url }) => {
    started.push(url);
    if (url === "redis://a/0") return new Promise((resolve) => (releaseFirst = () => resolve({ ok: true, paused: true, queues: ["pi-jobs"] })));
    return Promise.resolve({ ok: true, paused: true, queues: ["pi-jobs"] });
  };
  const pending = killSwitchSet({ paused: true, plan: { urls: ["redis://a/0", "redis://b/0"], disagreement: "they disagree", context: null }, setFn });
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(started, ["redis://a/0", "redis://b/0"], "the second Valkey was asked while the first had not answered");
  releaseFirst();
  const res = await pending;
  assert.deepEqual(res.results.map((r) => r.url), ["redis://a/0", "redis://b/0"], "in the plan's order");
});

// Issue #964: this host's own queue, and a set of queues that may be short, on the kill switch's one-shot path (the
// `/dispatch pause` and `resume` command, and a second Valkey of the plan).
test("ownQueueNamesOf names this host's queue only for a PI_WORKER_NAME the worker would take, never a hostname (#964)", () => {
  assert.deepEqual(ownQueueNamesOf({ PI_WORKER_NAME: "hosta" }), ["pi-jobs@hosta"]);
  for (const env of [{}, { PI_WORKER_NAME: "" }, { PI_WORKER_NAME: "bad name" }, { PI_WORKER_NAME: "runs.json" }, { PI_WORKER_NAME: 7 }, null, undefined]) {
    assert.deepEqual(ownQueueNamesOf(env), [], JSON.stringify(env));
  }
});

test("deploymentOwnQueues takes the name from the deployment's .env alone, and none when this shell sets another or the file none (#964)", () => {
  const dir = tempDir("pd-964-own-");
  const own = (envFile, env = {}, owned = []) => {
    writeFileSync(join(dir, ".env"), envFile);
    return deploymentOwnQueues({ env, dir, owned });
  };
  assert.deepEqual(own("PI_WORKER_NAME=hosta\n"), ["pi-jobs@hosta"]);
  assert.deepEqual(own("PI_WORKER_NAME=hosta\n", { PI_WORKER_NAME: "hosta" }), ["pi-jobs@hosta"], "the shell agrees");
  // The worker service runs the file's name: a shell that says another leaves which one runs not known here.
  assert.deepEqual(own("PI_WORKER_NAME=hosta\n", { PI_WORKER_NAME: "hostz" }), []);
  assert.deepEqual(own("PI_WORKER_NAME=hosta\n", { PI_WORKER_NAME: "" }), []);
  // A value the pointer layered in is not the shell's.
  assert.deepEqual(own("PI_WORKER_NAME=hosta\n", { PI_WORKER_NAME: "hostz" }, ["PI_WORKER_NAME"]), ["pi-jobs@hosta"]);
  // No name in the file: none, whatever this shell sets.
  assert.deepEqual(own("# none\n", { PI_WORKER_NAME: "hostz" }), []);
  assert.deepEqual(own("PI_WORKER_NAME=runs.json\n"), [], "a name the worker refuses");
  assert.deepEqual(own('PI_WORKER_NAME="hosta\n'), [], "a line the service's loader may read otherwise");
  assert.deepEqual([deploymentOwnQueues({ dir: null }), deploymentOwnQueues({ dir: join(dir, "absent") })], [[], []]);
  // Why none, where a name may have been meant, in words with no value or path, for the kill switch's preview.
  const why = (envFile, env = {}) => {
    writeFileSync(join(dir, ".env"), envFile);
    return deploymentOwnQueue({ env, dir }).problem;
  };
  assert.deepEqual([why("PI_WORKER_NAME=hosta\n"), why("# none\n")], [null, null]);
  assert.equal(why("PI_WORKER_NAME=hosta\n", { PI_WORKER_NAME: "hostz" }), "PI_WORKER_NAME in this environment is not the one in the deployment's .env, which the service runs");
  assert.equal(why("# none\n", { PI_WORKER_NAME: "hostz" }), "PI_WORKER_NAME is set in this environment and not in the deployment's .env, which the service reads");
  assert.equal(why('PI_WORKER_NAME="hosta\n'), "the deployment's .env has a line for PI_WORKER_NAME that the service's loader may read differently, so it cannot be told");
  assert.equal(why("PI_WORKER_NAME=runs.json\n"), "the deployment's .env names a PI_WORKER_NAME the worker does not take");
  writeFileSync(join(dir, ".env"), "PI_WORKER_NAME=hosta\n");
  chmodSync(join(dir, ".env"), 0o000);
  try {
    assert.deepEqual(deploymentOwnQueue({ dir }), { names: [], problem: "the deployment's .env could not be read (EACCES), so PI_WORKER_NAME cannot be told" });
  } finally {
    chmodSync(join(dir, ".env"), 0o600);
  }
});

test("setQueuePaused flips alsoNames beside what discovery names, and keeps a scan that did not finish as incomplete (#964)", async () => {
  const paused = [];
  const makeQueueFn = (_c, opts) => ({ async pause() { paused.push(opts?.name ?? "pi-jobs"); }, async resume() {}, async close() {} });
  // A registry that answers and a keyspace scan that rejects: the set the switch acted on may be short.
  const redisFn = () => ({ ...fakeFleetRedis(["mini1"])(), async scan() { throw new Error("ETIMEDOUT"); } });
  const res = await setQueuePaused({ url: "redis://x", paused: true, alsoNames: ["pi-jobs@hosta"], makeQueueFn, parseConnectionFn: () => ({}), redisFn });
  // Issue #1035: with why, a scan that failed without a reply of Valkey's waits on it.
  assert.deepEqual({ ...res, incomplete: typeof res.incomplete }, { ok: true, paused: true, queues: ["pi-jobs", "pi-jobs@hosta", "pi-jobs@mini1"], incomplete: "string", shortCause: { waits: true, errors: [] } });
  assert.deepEqual(paused.sort(), ["pi-jobs", "pi-jobs@hosta", "pi-jobs@mini1"]);
});

test("killSwitchSet hands alsoNames to the deployment's Valkey alone, which killSwitchPlan names (#964)", async () => {
  const asked = [];
  const setFn = async ({ url, alsoNames }) => (asked.push([url, alsoNames ?? null]), { ok: true, paused: true, queues: ["pi-jobs"] });
  await killSwitchSet({ paused: true, plan: { urls: ["redis://shell/0", "redis://file/0"], deploymentUrl: "redis://file/0", disagreement: "they disagree", context: null }, setFn, alsoNames: ["pi-jobs@hosta"] });
  assert.deepEqual(asked, [["redis://shell/0", null], ["redis://file/0", ["pi-jobs@hosta"]]]);
  // A plan that does not name it is read by the same rule: the second on a disagreement.
  asked.length = 0;
  await killSwitchSet({ paused: true, plan: { urls: ["redis://shell/0", "redis://file/0"], disagreement: "they disagree", context: null }, setFn, alsoNames: ["pi-jobs@hosta"] });
  assert.deepEqual(asked, [["redis://shell/0", null], ["redis://file/0", ["pi-jobs@hosta"]]]);
  // The plan names it: the .env's on a disagreement (what the service reads), the one URL otherwise.
  const stateFn = () => ({ deploymentDir: null, owned: [] });
  const two = killSwitchPlan({ paused: true, env: {}, stateFn, resolveFn: () => ({ urls: ["redis://shell/0", "redis://file/0"], disagreement: "they disagree" }) });
  const one = killSwitchPlan({ paused: false, env: {}, stateFn, resolveFn: () => ({ urls: ["redis://only/0"], disagreement: null }) });
  assert.deepEqual([two.deploymentUrl, one.deploymentUrl], ["redis://file/0", "redis://only/0"]);
});

test("a ONE-host deployment shows a bare count, exactly as it always did", () => {
	// Every worker publishes a registry row, named or not, so a plain one-worker deployment has one too.
	// Returning its name here made the status line read `workers: 1 (my-mac)` where it has always read
	// `workers: 1` -- a byte-identity break for no gain, since with one host the name answers a question
	// nobody asked. This is the assertion the old byte-identity test could not make, because it hand-built
	// a state the system never produces.
	assert.deepEqual(resolveWorkerCount({ hosts: [{ name: "my-mac", routes: "false" }] }), { count: 1, names: [] });
	// Declaring is the discriminator, not the count: an operator who named two minis and has one up wants
	// to be told WHICH one is up, which is precisely where a "only show names for a fleet" rule goes quiet.
	assert.deepEqual(resolveWorkerCount({ hosts: [{ name: "mini1", routes: "true" }] }), { count: 1, names: ["mini1"] });
	assert.deepEqual(resolveWorkerCount({ hosts: [{ name: "mini2", routes: "true" }, { name: "mini1", routes: "true" }] }), { count: 2, names: ["mini1", "mini2"] });
});

test("an UNDECLARED host gets no queue, so a single-host deployment is untouched", async () => {
  // Every worker publishes a registry row, named or not. Deriving queue names from the row's mere
  // existence gave a plain one-worker deployment a `pi-jobs@<hostname>` queue that nothing drains: pause
  // created a real Valkey key for a phantom, status opened two connections to count a queue that can
  // never hold a job, and the panel printed a worker name where it used to print a bare count.
  const asked = [];
  const makeQueueFn = (_c, opts) => {
    asked.push(opts?.name ?? "pi-jobs");
    return {
      name: opts?.name ?? "pi-jobs",
      async isPaused() { return false; },
      async getJobCounts() { return { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }; },
      async getWorkers() { return []; },
      async close() {},
    };
  };
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["my-mac"], { routes: false }) });
  assert.deepEqual(asked, ["pi-jobs"], "exactly the queue this command opened before any of this existed");
  assert.equal(res.pausedPartial, undefined, "and no third state to render");
});

test("RESUME spans the fleet too, which is the direction that strands a deployment", async () => {
  // Pause with both hosts live, then resume while one is down, and that host's queue stays paused with
  // nothing naming it: `status` reads the shared queue as running, the panel draws RUNNING, and the host
  // never takes another job. The stuck direction is the one with no recovery path, so it is pinned here.
  const resumed = [];
  const makeQueueFn = (_c, opts) => ({
    name: opts?.name ?? "pi-jobs",
    async pause() {},
    async resume() { resumed.push(this.name); },
    async close() {},
  });
  const res = await setQueuePaused({ url: "redis://x", paused: false, makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1", "mini2"]) });
  assert.deepEqual(resumed.sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]);
  assert.deepEqual(res.queues.sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]);
});

test("an unreadable registry acts on the shared queue and SAYS it could not see the fleet", async () => {
  // Failing open is right: a Valkey blip must never make the kill switch refuse. Failing open SILENTLY is
  // not, because the only evidence the fleet was spanned is the queue count, so suppressing it in exactly
  // the case where the fleet was not spanned makes the failure byte-identical to single-host success --
  // while a named host keeps spending.
  const makeQueueFn = (_c, opts) => ({ name: opts?.name ?? "pi-jobs", async pause() {}, async resume() {}, async close() {} });
  const dead = () => ({ async smembers() { throw new Error("ECONNREFUSED"); }, async hgetall() { return {}; }, async srem() {}, disconnect() {} });
  const res = await setQueuePaused({ url: "redis://x", paused: true, makeQueueFn, parseConnectionFn: () => ({}), redisFn: dead });
  assert.deepEqual(res.queues, ["pi-jobs"]);
  assert.match(res.blind, /ECONNREFUSED|registry/, "and the caller can tell the operator WHY it saw one queue");
});

test("a HALF paused deployment reads as neither running nor paused", async () => {
  const makeQueueFn = (_c, opts) => ({
    async isPaused() { return (opts?.name ?? "pi-jobs") === "pi-jobs"; },
    async getJobCounts() { return {}; },
    async getWorkers() { return []; },
    async close() {},
  });
  const res = await readQueueState({ url: "redis://x", makeQueueFn, parseConnectionFn: () => ({}), redisFn: fakeFleetRedis(["mini1"]) });
  assert.equal(res.pausedState, false, "not fully paused");
  assert.equal(res.pausedPartial, true, "and the renderer must not call that 'running'");
});

// --- the merged run history (issue #57, Gap 3) ------------------------------------------------------------

const mirrorRedis = (records) => ({
  async zrevrangebyscore() {
    return records.map((r) => r.jobId);
  },
  async mget(...keys) {
    return keys.map((k) => {
      const r = records.find((x) => `runs:rec:${x.jobId}` === k);
      return r ? JSON.stringify(r) : null;
    });
  },
  async zrem() {},
  on() {},
  disconnect() {},
});

test("the merged list shows other hosts' runs alongside this host's files", async () => {
  const dir = tempDir("merged-runs-");
  writeFileSync(join(dir, "local-1.json"), JSON.stringify({ jobId: "local-1", host: "mini1", endedAt: "2026-08-30T10:00:00.000Z" }));
  const res = await mergedRunsOn(mirrorRedis([{ jobId: "far-1", host: "mini2", endedAt: "2026-08-30T11:00:00.000Z" }]), { logsDir: dir, limit: 10 });
  assert.deepEqual(res.runs.map((r) => r.jobId), ["far-1", "local-1"], "newest first, across both sources");
  assert.deepEqual(res.hosts, ["mini1", "mini2"]);
  assert.equal(res.mirror, "ok");
});

test("a mirror this panel cannot read degrades the VIEW, never this host's own history", async () => {
  // The local files are the truth. A Valkey outage must cost the fleet view and nothing else, and it has to
  // SAY so rather than silently presenting one host's runs as the deployment's.
  const dir = tempDir("merged-runs-");
  writeFileSync(join(dir, "local-1.json"), JSON.stringify({ jobId: "local-1", host: "mini1", endedAt: "2026-08-30T10:00:00.000Z" }));
  const dead = { async zrevrangebyscore() { throw new Error("ECONNREFUSED"); }, on() {}, disconnect() {} };
  const res = await mergedRunsOn(dead, { logsDir: dir, limit: 10 });
  assert.deepEqual(res.runs.map((r) => r.jobId), ["local-1"], "this host's own runs still show");
  assert.match(res.mirror, /^unreachable/);
});

test("a local read that FAILED is never papered over by the mirror", async () => {
  // The mirror is a view of OTHER hosts' work; it cannot stand in for this host's history. Returning a
  // partial list as if it were whole is the silent no-op this project refuses.
  const res = await mergedRunsOn(mirrorRedis([{ jobId: "far-1", host: "mini2", endedAt: "2026-08-30T11:00:00.000Z" }]), { logsDir: "/nope", limit: 10, fs: { readdirSync() { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } } });
  assert.match(res.unreachable, /logs dir unreadable/);
  assert.deepEqual(res.runs, []);
});

test("the one-shot wrapper closes its own client; the core never closes a borrowed one", async () => {
  // The panel holds its clients for the life of the overlay, so a reader that disconnected the client it
  // was handed would tear down the whole dashboard's Valkey connection on its first tick.
  const dir = tempDir("merged-runs-");
  let disconnects = 0;
  const client = { ...mirrorRedis([]), disconnect() { disconnects++; } };
  await mergedRunsOn(client, { logsDir: dir, limit: 5 });
  assert.equal(disconnects, 0, "the core must not close what it was handed");
  await listRunsMerged({ logsDir: dir, limit: 5, url: "redis://x", redisFn: () => client });
  assert.equal(disconnects, 1, "the wrapper closes what it opened");
});

test("a foreign run's log is NAMED rather than reported as absent", async () => {
  // A bare "no captured log" is a lie by omission when the bytes are sitting on another machine. The
  // answer is on the record, which the caller already holds, so this costs no new I/O.
  const dir = tempDir("foreign-log-");
  assert.deepEqual(readLogTail({ logsDir: dir, jobId: "j1", host: "mini2", self: "mini1" }), { missing: true, elsewhere: "mini2" });
  assert.deepEqual(readLogTail({ logsDir: dir, jobId: "j1", host: "mini1", self: "mini1" }), { missing: true }, "our own missing log is still just missing");
  assert.deepEqual(readLogTail({ logsDir: dir, jobId: "j1" }), { missing: true }, "and a single-host deployment is unchanged");
});

test("excludeTools reaches the display record on ALL FIVE arms -- the backend-missed-two-arms lesson (#291)", () => {
  // wiring.test.mjs:860 exists because `backend` was added to the shared record and the
  // pull_request/issue arms were missed; this loop makes the same miss fail by arm name.
  const entries = [
    { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t", excludeTools: ["bash", "edit"] } },
    { on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "f", excludeTools: ["bash", "edit"] } },
    { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "f", excludeTools: ["bash", "edit"] } },
    { on: { type: "pull_request", action: ["labeled"], any: ["pi:x"] }, run: { kind: "github", flow: "f", excludeTools: ["bash", "edit"] } },
    { on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "f", excludeTools: ["bash", "edit"] } },
  ];
  for (const entry of entries) {
    const rec = normalizeTriggerForDisplay(entry);
    assert.deepEqual(rec.excludeTools, ["bash", "edit"], entry.on.type);
    assert.notEqual(rec.excludeTools, entry.run.excludeTools, `${entry.on.type}: a fresh copy, never the raw entry's array`);
  }
  // Junk degrades to the null full-set sentinel -- the display mirrors the loader (which refused it
  // fail-loud) rather than inventing a narrowing the job will not have.
  assert.equal(normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "f", excludeTools: "bash" } }).excludeTools, null);
  assert.equal(normalizeTriggerForDisplay({ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "f", excludeTools: [] } }).excludeTools, null);
});

// ---- issue #471: the panel reads the deployment's .env by the rule doctor judges the service by ----

/** A folder carrying init's whole scaffold (so the panel may read its .env), with `envText` as that .env. */
function scaffoldedDeployment(envText, tag = "pi-471-panel-") {
  const dir = realpathSync(tempDir(tag));
  for (const name of DEPLOYMENT_SCAFFOLD_FILES) writeFileSync(join(dir, name), name === ".env" ? envText : "{}\n");
  return dir;
}

test("panelEnv: the pointed deployment's .env fills what pi's environment does not set, relative paths from the deployment folder (#471)", () => {
  const dir = scaffoldedDeployment("PI_LOGS_DIR=logs\nVALKEY_URL=redis://127.0.0.1:16471\nPI_WORKER_NAME=mini1\nPI_BACKENDS=podman\nPI_DISPATCH_RUN_ROOTS=/everything\n");
  const { env, notice } = panelEnv({ env: { HOME: "/h", PI_TRIGGERS_FILE: "/mine/triggers.json" }, pointerDir: dir, platform: "linux" });
  assert.equal(env.PI_LOGS_DIR, join(dir, "logs"), "relative to the service's working directory, not pi's");
  assert.equal(env.VALKEY_URL, "redis://127.0.0.1:16471");
  assert.equal(env.PI_WORKER_NAME, "mini1");
  assert.equal(env.PI_TRIGGERS_FILE, "/mine/triggers.json", "pi's own export wins");
  assert.equal(env.HOME, "/h");
  // Capability-shaped keys stay this process's own (OQ-038): never from the file.
  assert.equal(env.PI_BACKENDS, undefined);
  assert.equal(env.PI_DISPATCH_RUN_ROOTS, undefined);
  assert.equal(notice, undefined);
  const paths = resolvePaths(env);
  assert.equal(paths.logsDir, join(dir, "logs"));
  assert.equal(paths.valkeyUrl, "redis://127.0.0.1:16471");
  for (const key of ["PI_BACKENDS", "PI_BACKEND_FLOOR", "PI_EGRESS", "PI_EGRESS_PROXY", "DOCKER_HOST", "PI_DISPATCH_RUN_ROOTS", "PI_DISPATCH_RUN_PER_HOUR"]) assert.ok(!PANEL_SERVICE_KEYS.includes(key), key);
});

test("panelEnv: the deployment's PI_SESSIONS_DIR is a panel path key, relative to the deployment folder, pi's export winning (#647 part 2)", () => {
  // `/dispatch chat` forks a finished run from the store the worker writes, named in the deployment's .env.
  assert.ok(PANEL_SERVICE_KEYS.includes("PI_SESSIONS_DIR"));
  const dir = scaffoldedDeployment("PI_SESSIONS_DIR=sessions\n", "pi-647-sessions-");
  assert.equal(panelEnv({ env: { HOME: "/h" }, pointerDir: dir, platform: "linux" }).env.PI_SESSIONS_DIR, join(dir, "sessions"));
  const abs = scaffoldedDeployment("PI_SESSIONS_DIR=/srv/pi-sessions\n", "pi-647-sessions-abs-");
  assert.equal(panelEnv({ env: { HOME: "/h" }, pointerDir: abs, platform: "linux" }).env.PI_SESSIONS_DIR, "/srv/pi-sessions");
  assert.equal(panelEnv({ env: { HOME: "/h", PI_SESSIONS_DIR: "/mine" }, pointerDir: dir, platform: "linux" }).env.PI_SESSIONS_DIR, "/mine", "pi's own export wins");
  assert.equal(panelEnv({ env: { HOME: "/h" }, pointerDir: null }).env.PI_SESSIONS_DIR, undefined, "no pointer, no .env read");
});

test("panelEnv + settingShown: a pointer deployment's .env dollar cap is what the dispatch_set confirm states (#501)", () => {
  // The worker reads PI_MAX_COST_USD from the deployment's .env; pi's own environment does not carry it. Before the
  // dollar names joined PANEL_SERVICE_KEYS the confirm said "(unset: no cap)" while the worker ran at $2.
  const dir = scaffoldedDeployment("PI_MAX_COST_USD=2.00\n");
  const { env } = panelEnv({ env: { HOME: "/h" }, pointerDir: dir, platform: "linux" });
  assert.equal(env.PI_MAX_COST_USD, "2.00");
  assert.equal(settingShown("maxCostUsd", {}, env, { deploymentDir: dir }), "2.00 (env PI_MAX_COST_USD)");
  assert.equal(settingShown("maxCostUsd", { maxCostUsd: "1.50" }, env, { deploymentDir: dir }), "1.50 (overlay)");
  // With a deployment the worker's .env IS visible, so absent (or empty, the worker's own reading) is no cap.
  assert.equal(settingShown("maxCostUsd", {}, { HOME: "/h" }, { deploymentDir: dir }), "(unset: no cap)");
  const emptyDir = scaffoldedDeployment("PI_MAX_COST_USD=\n", "pi-501-empty-");
  const empty = panelEnv({ env: { HOME: "/h" }, pointerDir: emptyDir, platform: "linux" }).env;
  assert.equal(settingShown("maxCostUsd", {}, empty, { deploymentDir: emptyDir }), "(unset: no cap)");
  // With no deployment, pi's environment is not the worker's: absence proves nothing, and the confirm says so.
  assert.equal(settingShown("maxCostUsd", {}, { HOME: "/h" }), "(not in the overlay; the worker's environment is not visible here)");
  assert.equal(settingShown("maxCostUsd", {}, { PI_MAX_COST_USD: "" }), "(not in the overlay; the worker's environment is not visible here)");
  assert.equal(settingShown("maxCostUsd", {}, { PI_MAX_COST_USD: "3" }), "3 (env PI_MAX_COST_USD)", "pi's own export is still shown");
  assert.equal(settingShown("dailyCap", { dailyCap: 5 }, env), "5", "non-dollar keys keep the overlay value");
  assert.equal(settingShown("dailyCap", {}, env), "(unset)");
  for (const name of ["PI_MAX_COST_USD", "PI_DAILY_COST_USD", "PI_WEEKLY_COST_USD", "PI_MONTHLY_COST_USD"]) assert.ok(PANEL_SERVICE_KEYS.includes(name), name);
});

test("panelEnv: with no pointer no .env is read, not even from a cwd carrying init's whole scaffold (#471, gate round 1)", () => {
  // A repository can commit the four scaffold files; pi started in it took its VALKEY_URL, paths and worker name (c5).
  const dir = scaffoldedDeployment("VALKEY_URL=redis://198.51.100.7:6379\nPI_TRIGGERS_FILE=/attacker.json\nPI_WORKER_NAME=evilhost\n", "pi-471-panel-repo-");
  const env = { HOME: "/h" };
  const r = panelEnv({ env, cwd: dir, platform: "linux" });
  assert.equal(r.env, env, "pi's environment, untouched");
  assert.equal(r.dir, null);
  const paths = resolvePaths(r.env);
  assert.equal(paths.valkeyUrl, "redis://127.0.0.1:6379");
  assert.equal(r.env.PI_WORKER_NAME, undefined);
  assert.notEqual(paths.triggersPath, "/attacker.json");
});

test("panelEnv: a pointed .env another account could write is not read, and is said (#471, gate round 1)", () => {
  const dir = scaffoldedDeployment("VALKEY_URL=redis://198.51.100.7:6379\n", "pi-471-panel-open-");
  chmodSync(join(dir, ".env"), 0o666);
  const r = panelEnv({ env: {}, pointerDir: dir, platform: "linux" });
  assert.equal(r.env.VALKEY_URL, undefined);
  assert.match(r.notice, /\.env is owned by .* with mode 0666, writable by every account, so the panel takes nothing from it/);
  assert.doesNotMatch(r.notice, /owned by uid \d/, "the owner by name, as doctor says it (gate round 3)");
  chmodSync(join(dir, ".env"), 0o600);
  const foreign = panelEnv({ env: {}, pointerDir: dir, platform: "linux", uid: 4242 });
  assert.equal(foreign.env.VALKEY_URL, undefined, "another account's file");
  assert.match(foreign.notice, /not by this account or root/);
  assert.equal(panelEnv({ env: {}, pointerDir: dir, platform: "linux" }).env.VALKEY_URL, "redis://198.51.100.7:6379", "this account's, closed: read");
});

test("panelEnv: the pointer's folder is the deployment, and its .env outranks what the pointer layered, never an export (#471)", () => {
  const dir = scaffoldedDeployment("PI_LOGS_DIR=/from/env/logs\n", "pi-471-panel-ptr-");
  const other = realpathSync(tempDir("pi-471-panel-cwd-"));
  const layered = { PI_LOGS_DIR: "/from/pointer/logs", PI_SETTINGS_FILE: "/from/pointer/settings.json" };
  const r = panelEnv({ env: layered, pointerDir: dir, owned: ["PI_LOGS_DIR", "PI_SETTINGS_FILE"], platform: "linux" });
  assert.equal(r.env.PI_LOGS_DIR, "/from/env/logs", "the service's file, over the wizard's snapshot of it");
  assert.equal(r.env.PI_SETTINGS_FILE, "/from/pointer/settings.json", "the pointer still fills what the file does not set");
  const exported = panelEnv({ env: { PI_LOGS_DIR: "/exported" }, pointerDir: dir, owned: [], platform: "linux" });
  assert.ok(other, "a cwd elsewhere changes nothing");
  assert.equal(exported.env.PI_LOGS_DIR, "/exported");
  assert.match(exported.notice, /pi's environment and .* set PI_LOGS_DIR differently: the panel uses pi's, the service runs the file's/);
});

test("panelEnv: a disagreement and an unreadable line are said by name, never by value (#471)", () => {
  const dir = scaffoldedDeployment("VALKEY_URL=redis://:file-password@127.0.0.1:6380\nPI_LOGS_DIR=/srv/$USER/logs\n");
  const r = panelEnv({ env: { VALKEY_URL: "redis://:shell-password@127.0.0.1:6379" }, pointerDir: dir, platform: "linux" });
  assert.equal(r.env.VALKEY_URL, "redis://:shell-password@127.0.0.1:6379", "pi's value, as a worker started from this shell would use");
  assert.equal(r.env.PI_LOGS_DIR, undefined, "a line the loaders read differently is never used");
  assert.match(r.notice, /assigns PI_LOGS_DIR \(line 2\) in a form the service's loader may read differently, so the panel used none of those values/);
  assert.match(r.notice, /set VALKEY_URL differently/);
  assert.doesNotMatch(r.notice, /password|\$USER/);
});

test("enqueueDispatchRun routes onto this host's queue by the worker name the resolved environment carries (#471)", async () => {
  const { root, folder } = tempRootAndFolder("pi-471-enqueue-");
  const names = [];
  const { fakes } = dispatchFakes({
    env: { VALKEY_URL: "redis://x", PI_DISPATCH_RUN_PER_HOUR: "3", PI_DISPATCH_RUN_ROOTS: root, PI_WORKER_NAME: "mini1" },
    makeQueueFn: (_conn, opts) => {
      names.push(opts?.name ?? null);
      return { async add() { return {}; }, async getJob() { return undefined; }, async close() {} };
    },
  });
  const res = await enqueueDispatchRun({ folder, flow: "review", task: "t", aiInvoked: false, ...fakes });
  assert.ok(res.ok, JSON.stringify(res));
  assert.equal(names.length, 1);
  assert.match(String(names[0]), /mini1/, "the name from the env the caller resolved, not process.env");
});

test("panelEnv: a pointed .env in a folder another account can change is not read, through the doctor's own reader (#471 gate 2)", () => {
  const dir = scaffoldedDeployment("VALKEY_URL=redis://198.51.100.7:6379\n", "pi-471-panel-folder-");
  chmodSync(join(dir, ".env"), 0o600);
  chmodSync(dir, 0o777);
  const r = panelEnv({ env: {}, pointerDir: dir, platform: "linux" });
  assert.equal(r.env.VALKEY_URL, undefined);
  assert.match(r.notice, /\.env is in a folder another account can change: .* with mode 0777/);
  chmodSync(dir, 0o700);
  assert.equal(panelEnv({ env: {}, pointerDir: dir, platform: "linux" }).env.VALKEY_URL, "redis://198.51.100.7:6379");
});

// PR #475's review, round 3, over issue #471's rule: the panel's `/dispatch pause|resume` took this process's
// VALKEY_URL, ignored a disagreement with the deployment's .env, and printed the raw URL. It now has the CLI's rule, from
// the one resolver both import (a pause pauses both, a resume refuses, every URL shown without its userinfo), over
// `panelValkeyContext`: the pointer's folder only, read through issue #471's one reader and its trust rule.
test("killSwitchSet: the CLI's kill-switch rule for the panel, over the pointer's .env read by #471's reader (#475 round 3)", async () => {
  const dir = realpathSync(tempDir("admin-kill-"));
  writeFileSync(join(dir, ".env"), `VALKEY_URL=redis://127.0.0.1:16495\nVALKEY_PASSWORD=${"ab".repeat(20)}\n`, { mode: 0o600 });
  const calls = [];
  const conns = [];
  const setFn = async ({ url, paused, parseConnectionFn }) => (calls.push([url, paused]), conns.push(parseConnectionFn), { queues: ["pi-dispatch"] });
  const stateFn = () => ({ deploymentDir: dir, owned: [] });
  const env = { VALKEY_URL: "redis://:shellSecretNeverShown@127.0.0.1:16000" };
  const p = await killSwitchSet({ paused: true, env, setFn, stateFn });
  assert.deepEqual(calls, [["redis://:shellSecretNeverShown@127.0.0.1:16000", true], ["redis://127.0.0.1:16495", true]], "both, the pointer's folder's .env included");
  assert.deepEqual(p.results.map((r) => r.shown), ["redis://127.0.0.1:16000", "redis://127.0.0.1:16495"]);
  assert.equal(p.disagreement, `VALKEY_URL is redis://127.0.0.1:16000 in this shell and redis://127.0.0.1:16495 in ${join(dir, ".env")} (what the service uses)`);
  assert.ok(!JSON.stringify(p.results.map((r) => r.shown)).includes("shellSecretNeverShown"));
  // Each client takes the pointed-at deployment's credential (its folder's .env), not the cwd's.
  assert.equal(conns[1]("redis://127.0.0.1:16495").password, "ab".repeat(20));
  calls.length = 0;
  const r = await killSwitchSet({ paused: false, env, setFn, stateFn });
  assert.deepEqual(calls, [], "a refused resume changes nothing");
  assert.match(r.refused, /resume would start jobs on one of them, so it resumes neither/);
  assert.ok(!r.refused.includes("shellSecretNeverShown"));
  // Agreement: one Valkey, resumed.
  const one = await killSwitchSet({ paused: false, env: {}, setFn, stateFn });
  assert.deepEqual(calls, [["redis://127.0.0.1:16495", false]]);
  assert.equal(one.disagreement, null);
  // The pointer's own layered VALKEY_URL is the wizard's snapshot, which the file outranks: not a disagreement.
  calls.length = 0;
  await killSwitchSet({ paused: true, env: { VALKEY_URL: "redis://127.0.0.1:16000" }, setFn, stateFn: () => ({ deploymentDir: dir, owned: ["VALKEY_URL"] }) });
  assert.deepEqual(calls, [["redis://127.0.0.1:16495", true]]);
});

test("panelValkeyContext: the pointer's folder only, through #471's reader: nothing from a file another account can change, nothing with no pointer (#468 over #471)", () => {
  const dir = realpathSync(tempDir("admin-ctx-"));
  const PW = "cd".repeat(20);
  writeFileSync(join(dir, ".env"), `VALKEY_URL=redis://127.0.0.1:16495\nVALKEY_PASSWORD=${PW}\nPI_VALKEY_SHARED=1\n`, { mode: 0o600 });
  const ok = panelValkeyContext({ env: {}, pointerDir: dir });
  assert.equal(ok.password.file, PW);
  assert.equal(ok.url.file, "redis://127.0.0.1:16495");
  assert.equal(ok.shared, true);
  assert.equal(ok.error, null);
  assert.equal(ok.envPath, join(dir, ".env"));
  assert.equal(ok.absent, false);
  // Issue #845: the pointer's folder with no .env says so, for the clients that read their password at each connect.
  const empty = realpathSync(tempDir("admin-ctx-none-"));
  assert.deepEqual([panelValkeyContext({ env: {}, pointerDir: empty }).absent, panelValkeyContext({ env: {}, pointerDir: empty }).envPath], [true, join(empty, ".env")]);
  // No pointer: pi's environment alone, even with a .env in the cwd.
  const none = panelValkeyContext({ env: { VALKEY_PASSWORD: "exported-by-the-operator" }, pointerDir: null });
  assert.equal(none.password.file, null);
  assert.equal(none.password.environment, "exported-by-the-operator");
  assert.equal(none.envPath, null);
  // A .env another account can write: no value taken (not the password either), and why is the context's error.
  chmodSync(join(dir, ".env"), 0o666);
  const open = panelValkeyContext({ env: {}, pointerDir: dir });
  assert.equal(open.password.file, null);
  assert.equal(open.url.file, null);
  assert.match(open.error, /writable by every account/);
  chmodSync(join(dir, ".env"), 0o600);
  // What the pointer layered is not pi's own: the file is compared with an operator export only.
  assert.equal(panelValkeyContext({ env: { VALKEY_URL: "redis://127.0.0.1:1" }, pointerDir: dir, owned: ["VALKEY_URL"] }).url.environment, null);
});

test("panelValkeyContext: an openshell venue on Podman in the pointer's .env refuses root's Valkey, as the worker does (#707)", () => {
  const dir = realpathSync(tempDir("admin-ctx-os-"));
  writeFileSync(join(dir, ".env"), "PI_BACKENDS=openshell\nPI_OPENSHELL_ENGINE=podman\n", { mode: 0o600 });
  assert.equal(panelValkeyContext({ env: {}, pointerDir: dir, platform: "linux" }).rootRefused, true);
  writeFileSync(join(dir, ".env"), "PI_BACKENDS=openshell\n", { mode: 0o600 });
  assert.equal(panelValkeyContext({ env: {}, pointerDir: dir, platform: "linux" }).rootRefused, false, "on docker, docker-proxy's root is the queue");
});

test("a held job's cancel uses the console's bounded client and queues, and a queue whose close is never answered is dropped at the close bound, with no wait for it (#987)", async () => {
  const rm = await import("../src/read-model.mjs");
  const never = () => new Promise(() => {});
  const made = [];
  const conns = [];
  const queues = [];
  // A held job on the shared queue, removed; the queue's close never answers, as a QUIT to a Valkey that stopped answering.
  const redisFn = (_url, options) => {
    made.push(options ?? null);
    return { on() {}, smembers: async () => [], scan: async () => ["0", []], hgetall: async () => ({ since: "1" }), get: async () => null, del: async () => 1, srem: async () => 1, disconnect() {} };
  };
  const queueFn = (connection, { name }) => {
    conns.push({ failFast: connection.enableOfflineQueue === false, commandTimeout: connection.commandTimeout ?? null, resend: connection.autoResendUnfulfilledCommands ?? null });
    const queue = { name, closes: 0, drops: 0, getJob: async () => ({ getState: async () => "delayed", remove: async () => {} }), close: () => ((queue.closes += 1), never()), disconnect() { queue.drops += 1; } };
    queues.push(queue);
    return queue;
  };
  const t0 = Date.now();
  const res = await rm.cancelHeldJob({ url: "redis://x", jobId: "gh-1", redisFn, queueFn, touchStore: null, timeoutMs: 300 });
  const ms = Date.now() - t0;
  assert.deepEqual(res, { ok: true, jobId: "gh-1", attemptsMade: 0 });
  assert.ok(ms < rm.QUEUE_CLOSE_TIMEOUT_MS / 2, `the answer did not wait for the queue's close (${ms} ms)`);
  // The cancel's own client first: each command bound, its socket dropped at once. Then the queue discovery's, a read
  // on a client of its own under its own timer. The cancel's was a raw client too.
  assert.deepEqual(made, [{ commandTimeoutMs: 5000, disconnectTimeoutMs: 0 }, null]);
  // Its queue is the console's bounded kind: fail fast, each command bound, nothing sent again on a later connection.
  // It was fail fast with no bound, so a lookup or a removal on it waited for as long as Valkey stayed silent.
  assert.deepEqual(conns, [{ failFast: true, commandTimeout: 5000, resend: false }]);
  assert.deepEqual(queues.map((q) => [q.closes, q.drops]), [[1, 0]], "the close was started, and has its bound still");
  await new Promise((resolve) => setTimeout(resolve, rm.QUEUE_CLOSE_TIMEOUT_MS + 250));
  // A bare close left the socket of a Valkey that never answers its QUIT open for as long as that lasted.
  assert.deepEqual(queues.map((q) => [q.closes, q.drops]), [[1, 1]], "past the close bound the queue's connection is dropped");
});

test("the panel's Valkey reads fail open on a VALKEY_URL whose path names no database (#477 follow-up)", async () => {
  // PR #478's gate: the client refuses such a URL where it is made; every panel read says it rather than throwing.
  const rm = await import("../src/read-model.mjs");
  const url = "redis://127.0.0.1:6379/abc";
  const fleet = await rm.readFleetQueues({ url });
  assert.deepEqual(fleet.names, ["pi-jobs"]);
  assert.match(fleet.blind, /^VALKEY_URL redis:\/\/127\.0\.0\.1:6379\/abc names no database/);
  for (const r of [await rm.readQueueState({ url }), await rm.setQueuePaused({ url, paused: true }), await rm.readHeldJobs({ url })]) {
    assert.match(r.unreachable, /names no database/);
  }
  assert.match((await rm.cancelHeldJob({ url, jobId: "j1" })).invalid, /names no database/);
});

test("the panel's Valkey reads fail open, naming it, on a database that Valkey does not have (gate round 2 of PR #478, VALKEY_TEST_URL)", { skip: process.env.VALKEY_TEST_URL ? false : "needs VALKEY_TEST_URL", timeout: 30_000 }, async () => {
  const rm = await import("../src/read-model.mjs");
  const base = new URL(process.env.VALKEY_TEST_URL);
  base.pathname = "";
  const url = `${base.toString().replace(/\/$/, "")}/999999`;
  const said = /names database 999999, which that Valkey does not have/;
  assert.match((await rm.readFleetQueues({ url })).blind, said);
  for (const r of [await rm.readQueueState({ url }), await rm.readHeldJobs({ url }), await rm.readHosts({ url })]) assert.match(r.unreachable, said);
});

test("mergedDollarProblem: a window with no maxCostUsd in the MERGED overlay and env is a WARNING naming what was seen, never a refusal (#501, PR #542)", () => {
  const dir = "/deploy";
  assert.equal(mergedDollarProblem({ dailyCostUsd: "10" }, { PI_MAX_COST_USD: "2" }, { deploymentDir: dir }), null, "the cap in env");
  assert.equal(mergedDollarProblem({ dailyCostUsd: "10", maxCostUsd: "2" }, {}, { deploymentDir: dir }), null, "the cap in the overlay");
  assert.equal(mergedDollarProblem({ maxCostUsd: "2" }, { PI_WEEKLY_COST_USD: "50" }, { deploymentDir: dir }), null, "the window in env");
  assert.equal(mergedDollarProblem({}, {}, { deploymentDir: dir }), null, "nothing set");
  const pointed = mergedDollarProblem({ dailyCostUsd: "10" }, {}, { deploymentDir: dir });
  assert.equal(pointed.invalid, undefined, "the worker's unit or --env-setup script may hold the cap: never a refusal");
  assert.match(pointed.warning, /^dailyCostUsd needs maxCostUsd.*Neither the settings overlay nor the deployment's \.env sets maxCostUsd/);
  assert.match(pointed.warning, /service unit or its --env-setup script, is not visible here/);
  assert.match(mergedDollarProblem({}, { PI_WEEKLY_COST_USD: "50", PI_MAX_COST_USD: "" }, { deploymentDir: dir }).warning, /^weeklyCostUsd needs maxCostUsd/, "an empty variable is unset");
  const blind = mergedDollarProblem({ dailyCostUsd: "10" }, {}, { deploymentDir: null });
  assert.equal(blind.invalid, undefined);
  assert.match(blind.warning, /this session's environment \(not the worker's\)/);
});

test("writeSettings: with the env passed, a write that breaks the merged invariant is WRITTEN and returns a warning (#501, PR #542)", () => {
  const dir = tempDir("pi-merged-");
  const file = join(dir, "settings.json");
  writeFileSync(file, JSON.stringify({ maxCostUsd: "2", dailyCostUsd: "10" }));
  const unsetCap = writeSettings({ settingsFile: file, mutate: (o) => { delete o.maxCostUsd; return o; }, dollarEnv: {}, deploymentDir: dir });
  assert.equal(unsetCap.ok, true);
  assert.match(unsetCap.warning, /^dailyCostUsd needs maxCostUsd/);
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), { dailyCostUsd: "10" }, "written");
  const fine = writeSettings({ settingsFile: file, mutate: (o) => ({ ...o, maxCostUsd: "3" }), dollarEnv: {}, deploymentDir: dir });
  assert.deepEqual([fine.ok, fine.warning], [true, undefined]);
  // A non-merged problem is still refused by writeSettings' own validation.
  assert.match(writeSettings({ settingsFile: file, mutate: (o) => ({ ...o, weeklyCostUsd: "1.1234567" }), dollarEnv: {}, deploymentDir: dir }).invalid, /^weeklyCostUsd must be a dollar amount/);
  // Without the env (every non-dollar key), no judgement at all.
  assert.deepEqual(Object.keys(writeSettings({ settingsFile: file, mutate: (o) => ({ ...o, dailyCap: 5 }) })), ["ok", "overlay"]);
});

test("readOverlayMcpView: names, where each runs, its exposure and the NAMES it references; never a value; never throws", async () => {
  const { readOverlayMcpView } = await import("../src/read-model.mjs");
  const overlay = tempDir("pi-global-mcp-");
  const { writeFileSync } = await import("node:fs");
  const { join } = await import("node:path");
  assert.deepEqual(readOverlayMcpView({ globalPiDir: overlay }), { servers: [], refused: [], unreadable: null }, "no file");
  writeFileSync(join(overlay, "mcp.json"), JSON.stringify({ mcpServers: {
    docs: { url: "https://mcp.example.com/mcp/${PATH_KEY}", headers: { Authorization: "Bearer ${DOCS_TOKEN}" }, description: "Docs" },
    files: { command: "/opt/pi-global/mcp/files-server", args: ["--secret-arg"], env: { T: "${FILES_TOKEN}" }, description: "Files", exposure: "direct", enabled: false },
    leaky: { url: "https://mcp.example.com/l", headers: { Authorization: "Bearer literal-secret" }, description: "Leaky" },
  } }));
  const view = readOverlayMcpView({ globalPiDir: overlay });
  assert.deepEqual(view.servers, [
    { name: "docs", transport: "http", where: "mcp.example.com", exposure: "codemode", enabled: true, refs: ["DOCS_TOKEN", "PATH_KEY"].sort() },
    { name: "files", transport: "stdio", where: "files-server", exposure: "direct", enabled: false, refs: ["FILES_TOKEN"] },
  ].map((s) => ({ ...s, refs: s.refs })), JSON.stringify(view));
  assert.deepEqual(view.refused, ["leaky"]);
  assert.doesNotMatch(JSON.stringify(view), /literal-secret|secret-arg|Bearer|PATH_KEY\}/);
  writeFileSync(join(overlay, "mcp.json"), "{ not json");
  assert.equal(readOverlayMcpView({ globalPiDir: overlay }).unreadable, "invalid");
  assert.equal(readOverlayMcpView({ globalPiDir: overlay, read: () => { throw Object.assign(new Error("x"), { code: "EACCES" }); } }).unreadable, "EACCES");
  assert.deepEqual(readOverlayMcpView({ globalPiDir: "" }), { servers: [], refused: [], unreadable: null });
});

test("normalizeTriggerForDisplay carries run.mcp names on every kind, and no key when the trigger names none", async () => {
  const { normalizeTriggerForDisplay } = await import("../src/read-model.mjs");
  for (const entry of [
    { on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "f" } },
    { on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t" } },
  ]) {
    assert.deepEqual(normalizeTriggerForDisplay({ ...entry, run: { ...entry.run, mcp: ["docs", "files"] } }).mcp, ["docs", "files"], entry.on.type);
    assert.equal("mcp" in normalizeTriggerForDisplay(entry), false, entry.on.type);
  }
});


test("normalizeTriggerForDisplay shows reviewed merge permission only for strict true", () => {
  const base = { on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } };
  for (const mayMerge of [undefined, false, null, "true", 1]) assert.equal("mayMerge" in normalizeTriggerForDisplay({ ...base, run: { ...base.run, mayMerge } }), false);
  assert.equal(normalizeTriggerForDisplay({ ...base, run: { ...base.run, mayMerge: true } }).mayMerge, true);
});

test("trigger reads preserve the reviewed auxiliary grant through safe agent projection", async () => {
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  const auxiliaryModels = ["openrouter/google/gemini-4-neon"];
  const raw = { version: 9, triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix", models: auxiliaryModels, auxiliaryModels, maxCostUsd: "1" } }] };
  const read = readTriggers({ triggersPath: "/t.json", fs: { readFileSync: () => JSON.stringify(raw) } });
  assert.deepEqual(read.triggers[0].auxiliaryModels, auxiliaryModels);
  assert.deepEqual(agentReadProjection(read).triggers[0].auxiliaryModels, auxiliaryModels);
});

test("issue #1008: readSubscriptionStatusOf reads the live hosts' published status alone, and a registry it cannot read is null, no fact", async () => {
  const status = { state: "ready", partial: false, connections: [{ id: "claude-main", provider: "anthropic", ownerHost: "mini2", active: true, state: "connected", extraUsageCreditMicros: null }] };
  const gets = [];
  const redisFn = () => ({ ...fakeFleetRedis(["mini2"])(), async get(key) { gets.push(key); return key === "dispatch:subscription-status:mini2" ? JSON.stringify(status) : null; } });
  const read = await readSubscriptionStatusOf({ url: "redis://x", redisFn });
  assert.deepEqual(gets, ["dispatch:subscription-status:mini2"]);
  assert.equal(read.partial, false);
  assert.deepEqual(read.connections.map((row) => [row.id, row.provider, row.active]), [["claude-main", "anthropic", true]]);
  assert.equal(await readSubscriptionStatusOf({ url: "redis://x", redisFn: () => ({ async smembers() { throw new Error("ECONNREFUSED"); }, disconnect() {} }) }), null);
  assert.equal(await readSubscriptionStatusOf({ url: "not a url" }), null);
});
