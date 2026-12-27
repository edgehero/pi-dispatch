import { withOperatorDiagnosis } from "./helpers/tool-diagnosis.mjs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { stripAnsi } from "../src/style.mjs";
import { hostBudgetsOf, readSizeSuggestions } from "../src/read-model.mjs";
import { projectSizing } from "../src/insights-assembly.mjs";
import { projectSizing as projectSizingCard } from "../src/console/panels/project-size.mjs";
import { CPU_REASONS, MEMORY_CAP_MISSING, MEMORY_HELD, MEMORY_REASONS, SIZE_FACTS, coresText, hostCap, suggestSize } from "@edgehero/pi-dispatch/size-suggest";
import { formatCpus, formatMemory } from "@edgehero/pi-dispatch/job-size";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { sizeSuggestionChecks } from "../../worker/src/doctor.mjs";

/**
 * Issue #596, phase 3 (DES-SIZE-SUGGESTIONS): the admin's size suggestion surfaces. The reader over the run records,
 * the PROJECTS view (size, p95 peaks, the suggestion and the exact call), the `dispatch_limit_edit` preview (the
 * project's peaks when a size field is edited) and what `assembleSizingView` gives the console. Every clock is injected; records written to disk are dated relative to the clock the subject reads.
 */
const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const jiti = createJiti(import.meta.url);
const { makeDashboard } = await jiti.import(fileURLToPath(new URL("../src/dashboard.ts", import.meta.url)));
const indexMod = await jiti.import(fileURLToPath(new URL("../src/index.ts", import.meta.url)));

const NOW = Date.UTC(2026, 9, 1, 12, 0, 0);
const MIB = 1024 * 1024;
const MIN = 60 * 1000;
const flush = () => new Promise((resolve) => setImmediate(resolve));
const fakeTui = () => ({ requestRender() {} });

function rec({ i = 0, at = NOW, project = "shop", memMiB = 4096, cpuCenti = 200, peakMiB = 1024, cores = 1, throttle = 0, reason = null } = {}) {
  const end = at - (i + 1) * MIN;
  return {
    jobId: `j-${project}-${i}`,
    project,
    reason,
    startedAt: new Date(end - 10 * MIN).toISOString(),
    endedAt: new Date(end).toISOString(),
    resources: { memPeak: peakMiB * MIB, cpuUsec: Math.round(cores * 10 * MIN * 1000), throttledUsec: Math.round(throttle * 10 * MIN * 1000) },
    size: { memMiB, cpuCenti, source: "project" },
  };
}
/** Records written as files whose mtime is the clock's (`at`), never the wall clock's: the reader prefilters by mtime. */
function logsWith(records, at = NOW) {
  const dir = tempDir("pd-596-sizing-logs-");
  records.forEach((r, i) => {
    writeFileSync(join(dir, `r${i}.json`), JSON.stringify(r));
    utimesSync(join(dir, `r${i}.json`), at / 1000, at / 1000);
  });
  return dir;
}

test("readSizeSuggestions: the worker's suggestion per project, capped per host, with its call and words; an unreadable logs dir says so", () => {
  const logsDir = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 }), ...Array.from({ length: 12 }, (_, i) => rec({ i: 10 + i, project: "ops", peakMiB: 3000 }))]);
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g" }] }), "sl.json");
  const res = readSizeSuggestions({ logsDir, projectIds: ["shop", "ops"], limits, env: {}, hostBudgets: [{ memMiB: 5120, cpuCenti: 800 }], nowMs: NOW, withSeries: true });
  assert.deepEqual([res.projects.shop.memory.suggested, res.projects.shop.memory.reason, res.projects.shop.memory.held, res.projects.shop.memory.wanted, res.skipped], [5120, "oom-killed", "cap", 6144, 0]);
  assert.equal(res.projects.shop.call, 'dispatch_limit_edit {"index":0,"memory":"5g"}');
  assert.equal(res.projects.shop.words.memory, "1 run ended oom-killed (the largest size killed 4g)");
  assert.deepEqual(res.projects.shop.series, [{ at: NOW - MIN, peakMiB: 4096, sizeMiB: 4096, oom: true }]);
  assert.deepEqual([res.projects.ops.memory.reason, res.projects.ops.call], ["fits", null]);
  // no host budget read (the edit preview): a raise names what it wants and offers no call
  const none = readSizeSuggestions({ logsDir, projectIds: ["shop"], limits, nowMs: NOW });
  assert.deepEqual([none.projects.shop.memory.suggested, none.projects.shop.memory.held, none.projects.shop.call, none.projects.shop.series], [null, "no-cap", null, undefined]);
  // a refused deployment size leaves the project out rather than guessing one
  assert.deepEqual(readSizeSuggestions({ logsDir, projectIds: ["shop"], env: { PI_JOB_MEMORY: "4GB" }, nowMs: NOW }).projects, {});
  const file = join(logsDir, "r0.json");
  assert.match(readSizeSuggestions({ logsDir: file, projectIds: ["shop"], nowMs: NOW }).unreachable, /logs dir unreadable/);
  // the worker's bounded reader: a file the clock calls old is not read, and one over the cap is counted
  const old = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })], NOW - 40 * 24 * 60 * MIN);
  assert.equal(readSizeSuggestions({ logsDir: old, projectIds: ["shop"], nowMs: NOW }).projects.shop.runs, 0);
  writeFileSync(join(logsDir, "big.json"), JSON.stringify({ ...rec(), pad: "x".repeat(256 * 1024) }));
  utimesSync(join(logsDir, "big.json"), NOW / 1000, NOW / 1000);
  assert.equal(readSizeSuggestions({ logsDir, projectIds: ["shop"], nowMs: NOW }).skipped, 1);
});

test("hostBudgetsOf: each live host's own budget pair, as published; never merged across hosts", () => {
  assert.deepEqual(hostBudgetsOf([]), []);
  assert.deepEqual(hostBudgetsOf(null), []);
  assert.deepEqual(hostBudgetsOf([{ budgetMemMiB: "8192", budgetCpuCenti: "700" }, { budgetMemMiB: "16384", budgetCpuCenti: "off" }, { name: "a", budgetMemMiB: "", budgetCpuCenti: "junk" }]), [
    { memMiB: 8192, cpuCenti: 700 },
    { memMiB: 16384, cpuCenti: Infinity },
    { memMiB: null, cpuCenti: null },
  ]);
});

// ── the PROJECTS view ─────────────────────────────────────────────────────────────────────────────────

const SNAP = {
  queue: { pausedState: false, counts: { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }, workers: 1 },
  budget: { day: 0, week: 0, month: 0 },
  settings: { path: "/s", overlay: {} },
  runs: [],
  schedulers: [],
  projects: { projects: [{ id: "shop", name: null, members: ["github:acme/web"] }, { id: "ops", name: null, members: ["/srv/ops"] }, { id: "new", name: null, members: ["/srv/new"] }, { id: "big", name: null, members: ["/srv/big"] }, { id: "wide", name: null, members: ["/srv/wide"] }, { id: "a-project-whose-id-is-32-chars-x", name: null, members: ["/srv/long"] }] },
  scopedLimits: { limits: [{ scope: "project:shop", memory: "4g" }, { scope: "project:big", memory: "16g", cpus: 8 }] },
  hostBudgets: [{ name: "mini1", budgetMemMiB: "5120", budgetCpuCenti: "700", usedMemMiB: "0", usedCpuCenti: "0" }],
};

function sizingInfo() {
  const logsDir = logsWith([
    rec({ reason: "oom-killed", peakMiB: 4096 }),
    ...Array.from({ length: 12 }, (_, i) => rec({ i: 10 + i, project: "ops", peakMiB: 3000, cores: 1.5, throttle: 0.5 })),
    rec({ i: 40, project: "new" }),
    ...Array.from({ length: 10 }, (_, i) => rec({ i: 50 + i, project: "big", memMiB: 16384, cpuCenti: 800, peakMiB: 6000, cores: 3 })),
    ...Array.from({ length: 10 }, (_, i) => rec({ i: 70 + i, project: "wide", peakMiB: 1000, cores: 0.3 })),
    ...Array.from({ length: 10 }, (_, i) => rec({ i: 90 + i, project: "a-project-whose-id-is-32-chars-x", peakMiB: 1000, cores: 0.4 })),
  ]);
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: SNAP.scopedLimits.limits }), "sl.json");
  const hostBudgets = hostBudgetsOf(SNAP.hostBudgets);
  return { ...readSizeSuggestions({ logsDir, projectIds: ["shop", "ops", "new", "big", "wide", "a-project-whose-id-is-32-chars-x"], limits, env: {}, hostBudgets, nowMs: NOW }), hostBudgetCount: hostBudgets.length };
}

async function projectsAt(width, sizing = sizingInfo()) {
  const asked = [];
  const deps = { fetchSnapshot: async () => SNAP, pause: async () => {}, resume: async () => {}, dispose: async () => {}, now: () => NOW, projectsInfo: (arg) => (asked.push(arg), { byProject: [], sizing }) };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  comp.handleInput("j");
  const raw = comp.render(width);
  await comp.dispose();
  return { raw, lines: raw.map(stripAnsi), asked };
}
/** A frame row's content: the border and the padding off. */
const content = (l) => l.trim().replace(/^│/, "").replace(/│$/, "").trim();

test("the PROJECTS view shows each project's size, p95 peaks and verdict, then the suggestion, the exact call and any fact", async () => {
  const { lines, asked } = await projectsAt(140);
  const out = lines.map(content).join("\n");
  assert.deepEqual(asked, [{ hosts: SNAP.hostBudgets }], "the seam is handed the registry rows the tick read");
  assert.match(out, /^sizes: p95 of 30 days' runs · capped by 1 host budget$/m);
  assert.match(out, /^(?:› )?shop .*\n4g, 2 CPUs · p95 4g, 1 core · suggest\nmemory 5g \(oom-killed, the most a live host offers\)\ndispatch_limit_edit \{"index":0,"memory":"5g"\}\ngithub:acme\/web$/m);
  assert.match(out, /^ops .*\n4g, 2 CPUs · p95 3000m, 1\.5 cores · fits\nthe median run was held back 50% of its time by this host's\nCPU ceiling/m);
  // neither dimension has enough runs: each says its own count, never memory's alone
  assert.match(out, /^new .*\n4g, 2 CPUs · p95 1g, 1 core\nmemory not enough runs at 4g \(1\), CPUs not enough runs at 2\nCPUs \(1\)\n\/srv\/new$/m);
  // a lowering every live host would still refuse (its 7 CPUs hold the 3.75 the lowering leaves, its 5g budget does
  // not hold 7680m) names the dimension that does not fit, and carries NO call: it would never fit; only that project
  assert.match(out, /^big .*\n16g, 8 CPUs · p95 6000m, 3 cores · suggest\nmemory 7680m \(oversized\); CPUs 3\.75 \(underused\)\nno live host admits it \(memory 7680m is above every live\nhost's budget\)/m);
  assert.doesNotMatch(out, /"index":1/, "no call for a size that never fits");
  assert.equal(lines.filter((l) => /no live host admits it/.test(l)).length, 1);
  assert.doesNotMatch(out, /raise|budget first/i, "never advises growing a host");
  assert.doesNotMatch(out, /over 256 KiB/, "nothing skipped, nothing said");
  const skipped = (await projectsAt(140, { ...sizingInfo(), skipped: 2 })).lines.map(content).join("\n");
  assert.match(skipped, /^sizes: p95 of 30 days' runs · capped by 1 host budget\n2 run records over 256 KiB skipped$/m);
  // no host budget read: a raise wants its size and offers no call
  const bare = { ...sizingInfo(), hostBudgetCount: 0 };
  const shop = readSizeSuggestions({ logsDir: logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })]), projectIds: ["shop"], limits: parseScopedLimits(JSON.stringify({ version: 3, limits: SNAP.scopedLimits.limits }), "sl.json"), hostBudgets: [], nowMs: NOW });
  const none = (await projectsAt(140, { ...bare, projects: { ...bare.projects, shop: shop.projects.shop } })).lines.map(content).join("\n");
  assert.match(none, /^sizes: p95 of 30 days' runs · no host budget read$/m);
  assert.match(none, /^4g, 2 CPUs · p95 4g, 1 core · suggest\nmemory wants 6g \(oom-killed, no host budget read as a\nnumber: no call\)\ngithub:acme\/web$/m);
});

test("the size suggestions say how many of the window's records a newer pi-dispatch wrote, which none of them reads (#761)", async () => {
  // The read the insights page, the PROJECTS view and the edit preview share passes the worker reader's count through.
  const logsDir = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 }), { ...rec({ i: 1, peakMiB: 9000 }), v: 2 }]);
  const paths = { logsDir, scopedLimitsPath: null, projectsFile: null };
  const read = projectSizing(paths, { projectIds: ["shop"], nowMs: NOW, envFn: () => ({}) });
  assert.equal(read.newerSkipped, 1);
  assert.equal(read.projects.shop.runs, 1, "the newer run's peak is not one of the runs read");
  assert.equal(Object.hasOwn(projectSizing({ ...paths, logsDir: logsWith([rec()]) }, { projectIds: ["shop"], nowMs: NOW, envFn: () => ({}) }), "newerSkipped"), false, "absent when there were none");
  // The PROJECTS view says it beside the oversize count, in the worker's words.
  const { lines } = await projectsAt(140, { ...sizingInfo(), skipped: 2, newerSkipped: 3 });
  assert.match(lines.map(content).join("\n"), /^2 run records over 256 KiB skipped\n3 records from a newer pi-dispatch not read$/m);
});

/** True when `text` ends outside every JSON string (an even count of unescaped quotes). */
const outsideString = (text) => (text.replace(/\\./g, "").match(/"/g) ?? []).length % 2 === 0;

test("the PROJECTS view wraps the exact call so it pastes: never clipped, never broken inside a JSON string, at 140, 80, 60 and 47 columns", async () => {
  // a row's edit, a row-less project's add, and the longest project id there is (its scope string alone is 43 columns,
  // the narrowest frame's whole inner width: the indent gives way rather than the string breaking)
  const calls = [
    ["p95 4g, 1 core", 'dispatch_limit_edit {"index":0,"memory":"5g"}'],
    ["p95 1000m, 0.3 cores", 'dispatch_limit_add {"scope":"project:wide","memory":"1280m","cpus":0.5}'],
    ["p95 1000m, 0.4 cores", 'dispatch_limit_add {"scope":"project:a-project-whose-id-is-32-chars-x","memory":"1280m","cpus":0.5}'],
  ];
  let wrapped = 0;
  for (const width of [140, 80, 60, 47]) {
    const { lines } = await projectsAt(width);
    for (const l of lines) assert.ok(l.length <= width, `${width}: a row past the frame: ${l}`);
    const inner = lines[0].trim().length - 4;
    for (const [marker, call] of calls) {
      const at = lines.findIndex((l) => l.includes(marker));
      const body = lines.slice(at + 1).map(content);
      const from = body.findIndex((l) => l.startsWith("dispatch_limit_"));
      const to = body.findIndex((l, i) => i > from && /^join the lines before running it$|^\/srv\/|^github:/.test(l));
      const frags = body.slice(from, to);
      assert.equal(frags.join(""), call, `${width}: the call reads whole, joined with nothing between`);
      for (const f of frags) assert.ok(f.length <= inner, `${width}: a call line past the frame: ${f}`);
      // every break is outside a string: each line but the last ends outside one, on a piece boundary
      for (const f of frags.slice(0, -1)) assert.match(f, /[,{:]$|^dispatch_limit_(?:edit|add)$/, `${width}: ${f}`);
      // between a key and its value only where a whole key and value (with its comma) is wider than the frame
      const widestField = Math.max(...call.slice(call.indexOf("{") + 1).split(",").map((x) => x.length + 1));
      if (widestField <= inner) assert.deepEqual(frags.filter((f) => f.endsWith(":")), [], `${width}: a key split from its value with room for both`);
      let seen = "";
      for (const f of frags) {
        seen += f;
        assert.ok(outsideString(seen), `${width}: a break inside a JSON string after: ${f}`);
      }
      // a call on more than one line is followed by the note to join them, and only then
      if (frags.length > 1) {
        wrapped++;
        assert.equal(body[to], "join the lines before running it", `${width}: the join note under ${call}`);
      } else assert.notEqual(body[to], "join the lines before running it", `${width}: no note under a one-line call`);
    }
  }
  assert.ok(wrapped >= 4, "the narrow frames wrap the calls");
});

test("callPieces breaks only outside a JSON string, after a colon only when asked; an escaped quote does not end a string", async () => {
  const { callPieces } = await jiti.import(fileURLToPath(new URL("../src/dashboard.ts", import.meta.url)));
  assert.deepEqual(callPieces('dispatch_limit_edit {"index":0,"memory":"5g"}'), ["dispatch_limit_edit ", "{", '"index":0,', '"memory":"5g"}']);
  assert.deepEqual(callPieces('x {"a":"b,c:{d","e":1}', true), ["x ", "{", '"a":', '"b,c:{d",', '"e":', "1}"]);
  assert.deepEqual(callPieces('x {"a":"q\\",{","b":2}'), ["x ", "{", '"a":"q\\",{",', '"b":2}']);
});

test("the PROJECTS view says why a raise has no cap (none read, none holds the size, every budget off) and when a size is above the cap", async () => {
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: SNAP.scopedLimits.limits }), "sl.json");
  const logsDir = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })]);
  const shopWith = async (hostBudgets) => {
    const shop = readSizeSuggestions({ logsDir, projectIds: ["shop"], limits, hostBudgets, nowMs: NOW }).projects.shop;
    const base = sizingInfo();
    const out = (await projectsAt(140, { ...base, projects: { ...base.projects, shop } })).lines.map(content).join("\n");
    // the verdict, its wrapped continuation lines joined back with the space they broke at
    return out.match(/^4g, 2 CPUs · p95 4g, 1 core · suggest\n([^]*?)\ngithub:acme\/web$/m)?.[1].replace(/\n/g, " ");
  };
  assert.equal(await shopWith([]), `memory wants 6g (oom-killed, no host budget read as a number: no call)`);
  assert.equal(await shopWith([{ memMiB: 16384, cpuCenti: 100 }]), `memory wants 6g (oom-killed, no live host's budget holds this size: no call)`);
  assert.equal(await shopWith([{ memMiB: Infinity, cpuCenti: Infinity }]), `memory wants 6g (oom-killed, every live host's budget is off: no call)`);
  // a host whose budget is below the size already set: the size is above what it offers, not at it
  assert.equal(await shopWith([{ memMiB: 2048, cpuCenti: 800 }]), "memory stays (oom-killed, already above the most a live host offers)");
  assert.equal(await shopWith([{ memMiB: 4096, cpuCenti: 800 }]), "memory stays (oom-killed, already the largest size a live host offers)");
});

test("readSizeSuggestions caps a raise at the project's hostShare of each live host's budget", () => {
  const logsDir = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })]);
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g", hostShare: 50 }] }), "sl.json");
  const res = readSizeSuggestions({ logsDir, projectIds: ["shop"], limits, hostBudgets: [{ memMiB: 10240, cpuCenti: 800 }], nowMs: NOW });
  assert.deepEqual([res.projects.shop.memory.suggested, res.projects.shop.memory.held, res.projects.shop.call], [5120, "cap", 'dispatch_limit_edit {"index":0,"memory":"5g"}']);
  const whole = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g" }] }), "sl.json");
  assert.equal(readSizeSuggestions({ logsDir, projectIds: ["shop"], limits: whole, hostBudgets: [{ memMiB: 10240, cpuCenti: 800 }], nowMs: NOW }).projects.shop.call, 'dispatch_limit_edit {"index":0,"memory":"6g"}');
});

test("the PROJECTS view says when the sizes could not be read, and draws no size line then", async () => {
  const deps = { fetchSnapshot: async () => SNAP, pause: async () => {}, resume: async () => {}, dispose: async () => {}, now: () => NOW, projectsInfo: () => ({ byProject: [], sizing: { unreachable: "the scoped-limits file does not load" } }) };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  comp.handleInput("j");
  const out = stripAnsi(comp.render(140).join("\n"));
  await comp.dispose();
  assert.match(out, /sizes unreadable \(the scoped-limits file does not load\)/);
  assert.doesNotMatch(out, /4g, 2 CPUs/);
});

// ── the dispatch_limit_edit preview ───────────────────────────────────────────────────────────────────

function registeredTools() {
  const tools = [];
  const pi = new Proxy({}, { get: (_t, k) => (k === "registerTool" ? (t) => tools.push(t) : () => {}) });
  indexMod.default(pi);
  return tools;
}
const toolByName = (name) => withOperatorDiagnosis(registeredTools().find((t) => t.name === name));
function toolCtx() {
  const shown = [];
  return { ctx: { hasUI: true, ui: { confirm: async (title, message) => (shown.push({ title, message }), false) } }, shown };
}

test("dispatch_limit_edit's confirm shows the project's peaks when a size field is edited, and only then", async () => {
  const dir = tempDir("pd-596-preview-");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
  writeFileSync(join(dir, "scoped-limits.json"), JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g" }, { scope: "acme/api", day: 3 }] }));
  const logs = join(dir, "logs");
  mkdirSync(logs);
  // dated relative to the clock the tool reads (the real one), so the record is inside its window on any day.
  const now = Date.now();
  Array.from({ length: 12 }, (_, i) => rec({ i, at: now, peakMiB: 2000, cores: 0.5 })).forEach((r, i) => {
    writeFileSync(join(logs, `r${i}.json`), JSON.stringify(r));
    utimesSync(join(logs, `r${i}.json`), now / 1000, now / 1000); // the reader prefilters by mtime, against that clock
  });
  process.env.PI_PROJECTS_FILE = join(dir, "projects.json");
  process.env.PI_SCOPED_LIMITS_FILE = join(dir, "scoped-limits.json");
  process.env.PI_LOGS_DIR = logs;
  const edit = toolByName("dispatch_limit_edit");
  const sized = toolCtx();
  await edit.execute("id", { index: 0, memory: "3g" }, undefined, undefined, sized.ctx);
  assert.match(sized.shown[0].message, /\nProject shop's runs \(the last 30 days, measured inside the jobs, so advisory\): size now 4g, 2 CPUs; p95 peak 2000m over 12 runs, p95 0\.5 cores used over 12 runs\. They suggest memory 2560m \(oversized: p95 peak 2000m, largest 2000m, over 12 runs\), CPUs 0\.75 \(underused: p95 0\.5 cores used, largest 0\.5 cores, over 12 runs\)\.\nUndo: .+$/);
  const counted = toolCtx();
  await edit.execute("id", { index: 0, day: 4 }, undefined, undefined, counted.ctx);
  assert.doesNotMatch(counted.shown[0].message, /runs \(the last/, "a count edit shows no peaks");
  const repo = toolCtx();
  await edit.execute("id", { index: 1, day: 5 }, undefined, undefined, repo.ctx);
  assert.doesNotMatch(repo.shown[0].message, /runs \(the last/);
  // a row that is not a project's has no note
  assert.equal(indexMod.sizingNote({ logsDir: logs, scopedLimitsPath: join(dir, "nope.json"), projectsFile: join(dir, "projects.json") }, "acme/web", now), "");
});

test("issue #865: an OOM read off disk names the CPU count its tools counted at least, after the verdict, in the reader, the edit preview, the panel and the console's project card", async () => {
  // A killed run recorded on `local` with what its host offered at admission: 18 CPUs and a CPU budget of 17.
  const killed = { ...rec({ reason: "oom-killed", peakMiB: 4096 }), backend: "local", capacity: { slots: 4, memMiB: 15360, cpuCenti: 1700, cpus: 18 } };
  const pointer = "size per-CPU worker pools from PI_JOB_SIZE_CPUS: the killed run's tools counted at least 17 CPUs at a size of 2 CPUs";
  const logsDir = logsWith([killed]);
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g" }] }), "sl.json");
  const res = readSizeSuggestions({ logsDir, projectIds: ["shop"], limits, env: {}, hostBudgets: [{ memMiB: 8192, cpuCenti: 1700 }], nowMs: NOW });
  assert.equal(res.projects.shop.words.memoryCeiling, pointer);
  assert.equal(res.projects.shop.words.memory, "1 run ended oom-killed (the largest size killed 4g)", "a word of its own, so the verdict reads as it did");
  assert.equal(res.projects.shop.call, 'dispatch_limit_edit {"index":0,"memory":"6g"}', "the raise is the same with it");
  // the dispatch_limit_edit confirm: a sentence after the verdict, as the facts are
  const dir = tempDir("pd-865-note-");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
  const paths = { logsDir, scopedLimitsPath: join(dir, "absent.json"), projectsFile: join(dir, "projects.json") };
  assert.ok(indexMod.sizingNote(paths, "project:shop", NOW).endsWith(`(oom-killed: 1 run ended oom-killed (the largest size killed 4g); budget not checked here), CPUs not enough runs at 2 CPUs (1). Size per-CPU worker pools from PI_JOB_SIZE_CPUS: the killed run's tools counted at least 17 CPUs at a size of 2 CPUs.`));
  // the console's project card: its last note, after the verdicts, the facts and a refusal; the exact call's block sits
  // below the notes, as it does for every suggestion
  const card = (sizing, role = "viewer") => String(projectSizingCard({ role, readOnly: false, data: { projectView: { state: "ready", id: "shop", now: NOW, size: { memMiB: 4096, cpuCenti: 200 }, sizing } } }));
  const markup = card(res.projects.shop, "operator");
  const said = `${pointer[0].toUpperCase()}${pointer.slice(1)}`.replace("run's", "run&#39;s");
  assert.ok(markup.includes(said), markup);
  assert.ok(markup.indexOf("Memory: suggest") < markup.indexOf(said), "after the memory verdict");
  // Issue #1293 (PR 7): the call is a form now, Preview this size, still below the notes; no tool call to copy.
  assert.ok(!markup.includes("The exact call") && !markup.includes("dispatch_limit_edit"), "no copy line");
  const refused = { ...res.projects.shop, call: null, words: { ...res.projects.shop.words, memoryFact: "1 of 1 run reached the memory limit while stalled for memory more than 1% of their time", refusal: "memory 6g is above every live host's budget" } };
  const ordered = card(refused);
  const where = ["Memory: suggest", "reached the memory limit", "above every live host", said].map((t) => ordered.indexOf(t));
  assert.ok(where.every((n) => n >= 0) && where.every((n, i) => i === 0 || where[i - 1] < n), `verdict, fact, refusal, then the pointer: ${where}`);
  // the panel's PROJECTS view: a dim line with the facts, under the call
  const panel = (await projectsAt(140, { ...sizingInfo(), projects: { ...sizingInfo().projects, shop: res.projects.shop } })).lines.map(content).join("\n");
  assert.match(panel, /^dispatch_limit_edit \{"index":0,"memory":"6g"\}\nsize per-CPU worker pools from PI_JOB_SIZE_CPUS: the killed\nrun's tools counted at least 17 CPUs at a size of 2 CPUs\ngithub:acme\/web$/m);
  // the same run on OpenShell, whose --cpu is the size, says nothing more anywhere
  const shell = readSizeSuggestions({ logsDir: logsWith([{ ...killed, backend: "openshell" }]), projectIds: ["shop"], limits, env: {}, nowMs: NOW });
  assert.deepEqual([shell.projects.shop.words.memory, shell.projects.shop.words.memoryCeiling], ["1 run ended oom-killed (the largest size killed 4g)", ""]);
});

test("sizingNote names a project with no measured runs, and a limits file that does not load", () => {
  const dir = tempDir("pd-596-note-");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
  writeFileSync(join(dir, "bad.json"), "{nope");
  const paths = { logsDir: join(dir, "logs"), scopedLimitsPath: join(dir, "absent.json"), projectsFile: join(dir, "projects.json") };
  assert.match(indexMod.sizingNote(paths, "project:shop", NOW), /size now 4g, 2 CPUs; p95 peak none over 0 runs, p95 none used over 0 runs\. They suggest memory not enough runs at 4g \(0\), CPUs not enough runs at 2 CPUs \(0\)\.$/);
  assert.equal(indexMod.sizingNote({ ...paths, scopedLimitsPath: join(dir, "bad.json") }, "project:shop", NOW), "\nThe project's runs could not be read (the scoped-limits file does not load).");
  // a raise: no host budget is read in a confirm, so it names what the runs ask for and says the budget was not checked
  const oomLogs = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })]);
  assert.match(indexMod.sizingNote({ ...paths, logsDir: oomLogs }, "project:shop", NOW), /They suggest memory 6g \(oom-killed: 1 run ended oom-killed \(the largest size killed 4g\); budget not checked here\), CPUs not enough runs at 2 CPUs \(1\)\.$/);
  // a fact rides along as a sentence of its own
  const hot = logsWith(Array.from({ length: 10 }, (_, i) => rec({ i, cores: 1, throttle: 0.5 })));
  assert.match(indexMod.sizingNote({ ...paths, logsDir: hot }, "project:shop", NOW), /CPUs fits\. The median run was held back 50% of its time by this host's CPU ceiling \(its CPU budget, shared by every job\), which a job's cpus do not change\.$/);
});

// ── the assembled slice ───────────────────────────────────────────────────────────────────────────────

test("assembleSizingView reads the registry through its seam and caps a raise per host", async () => {
  const dir = tempDir("pd-596-assemble-");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: [{ id: "shop", members: ["github:acme/web"] }] }));
  const logsDir = logsWith([rec({ reason: "oom-killed", peakMiB: 4096 })]);
  const paths = { logsDir, projectsFile: join(dir, "projects.json"), scopedLimitsPath: join(dir, "absent.json"), valkeyUrl: "not-a-url" };
  const rows = [{ name: "mini1", budgetMemMiB: "5120", budgetCpuCenti: "700", usedMemMiB: "0", usedCpuCenti: "0" }, { name: "big1", budgetMemMiB: "16384", budgetCpuCenti: "100", usedMemMiB: "0", usedCpuCenti: "0" }];
  const view = await indexMod.assembleSizingView(paths, NOW, { readHostsFn: async () => ({ hosts: rows }) });
  assert.deepEqual(view.hosts, { rows });
  // big1's 16g is no cap for a 2-CPU job: it offers 1 CPU. mini1's 5g is.
  assert.deepEqual([view.projects.shop.memory.suggested, view.projects.shop.memory.held, view.projects.shop.memory.overBudget, view.projects.shop.series.length, view.windowDays, view.hostBudgetCount], [5120, "cap", false, 1, 30, 2]);
  assert.equal(view.projects.shop.call, 'dispatch_limit_add {"scope":"project:shop","memory":"5g"}');
  const down = await indexMod.assembleSizingView(paths, NOW, { readHostsFn: async () => ({ unreachable: "timed out" }) });
  assert.deepEqual([down.hosts, down.projects.shop.memory.suggested, down.projects.shop.memory.held, down.projects.shop.call], [{ unreachable: "timed out" }, null, "no-cap", null]);
  // Issue #1062: a registry read in part draws the rows that answered, says so, and offers no call: the host a raise
  // would fit on may be one whose row was not read.
  const part = await indexMod.assembleSizingView(paths, NOW, { readHostsFn: async () => ({ hosts: rows.slice(0, 1), incomplete: "1 of 2 host rows not read" }) });
  assert.deepEqual([part.hosts, part.projects.shop.memory.held, part.projects.shop.call], [{ rows: rows.slice(0, 1), readInPart: "1 of 2 host rows not read" }, "no-cap", null]);
  // the real reader on an unparseable URL degrades at once, without a connection
  const real = await indexMod.assembleSizingView(paths, NOW);
  assert.ok(typeof real.hosts.unreachable === "string");
});

test("the panel withholds the call when every live host refuses the pair, even in the dimension it does not suggest", async () => {
  // a memory lowering whose 4 CPUs stay above the project's 40% share of the one host's 8 CPUs: admission refuses it
  const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "4g", cpus: 4, hostShare: 40 }] }), "sl.json");
  const logsDir = logsWith(Array.from({ length: 10 }, (_, i) => rec({ i, cpuCenti: 400, peakMiB: 500, cores: 3.9 })));
  const judged = (hostBudgets) => readSizeSuggestions({ logsDir, projectIds: ["shop"], limits, hostBudgets, nowMs: NOW }).projects.shop;
  const one = judged([{ memMiB: 16384, cpuCenti: 800 }]);
  assert.deepEqual([one.memory.suggested, one.call, one.refusal], [768, null, { memMiB: null, cpuCenti: "share" }]);
  assert.equal(one.words.refusal, "its 4 CPUs are above its hostShare (40%) of every live host's budget");
  // the PROJECTS view says so in the error tone, though neither suggested dimension is above any cap
  assert.deepEqual([one.memory.overBudget, one.cpu.overBudget], [false, false]);
  const base = sizingInfo();
  const view = (await projectsAt(140, { ...base, projects: { ...base.projects, shop: one } })).lines.map(content).join("\n");
  assert.match(view, /^4g, 4 CPUs · p95 500m, 3\.9 cores · suggest\nmemory 768m \(oversized\)\nno live host admits it \(its 4 CPUs are above its hostShare\n\(40%\) of every live host's budget\): a job of it would wait\nfor a host that never comes\ngithub:acme\/web$/m);
  // a second host whose share holds 4 CPUs admits it, and so does a fleet with no integer budget: the call is offered
  for (const hosts of [[{ memMiB: 16384, cpuCenti: 800 }, { memMiB: 16384, cpuCenti: 1600 }], [{ memMiB: Infinity, cpuCenti: Infinity }], [], null]) {
    const s = judged(hosts);
    assert.deepEqual([s.call, s.refusal], ['dispatch_limit_edit {"index":0,"memory":"768m"}', null], JSON.stringify(hosts));
  }
});

test("doctor and the panel offer the call for exactly the same pairs (one rule, one helper)", () => {
  const cases = [];
  for (const [memory, cpus, peakMiB, cores, reason] of [["4g", 4, 500, 3.9, null], ["4g", 10, 500, 9.5, null], ["16g", 2, 6000, 1, null], ["4g", 2, 4096, 1, "oom-killed"], ["4g", 8, 1000, 0.5, null], ["2g", 1, 1800, 0.9, null]]) {
    for (const hostShare of [null, 25, 40, 100]) {
      for (const budget of [{ memMiB: 16384, cpuCenti: 800 }, { memMiB: 4096, cpuCenti: 800 }, { memMiB: 16384, cpuCenti: 300 }, { memMiB: Infinity, cpuCenti: 800 }, { memMiB: Infinity, cpuCenti: Infinity }, { memMiB: null, cpuCenti: null }]) cases.push({ memory, cpus, peakMiB, cores, reason, hostShare, budget });
    }
  }
  let withheld = 0;
  let offered = 0;
  for (const c of cases) {
    const row = { scope: "project:shop", memory: c.memory, cpus: c.cpus, ...(c.hostShare === null ? {} : { hostShare: c.hostShare }) };
    const limits = parseScopedLimits(JSON.stringify({ version: 3, limits: [row] }), "sl.json");
    const memMiB = parseInt(c.memory, 10) * 1024;
    const records = c.reason ? [rec({ memMiB, cpuCenti: c.cpus * 100, peakMiB: c.peakMiB, reason: c.reason })] : Array.from({ length: 10 }, (_, i) => rec({ i, memMiB, cpuCenti: c.cpus * 100, peakMiB: c.peakMiB, cores: c.cores }));
    const panel = readSizeSuggestions({ logsDir: logsWith(records), projectIds: ["shop"], limits, hostBudgets: [c.budget], nowMs: NOW }).projects.shop;
    const [line] = sizeSuggestionChecks({ projects: [{ id: "shop" }], limits, env: {}, records, budget: c.budget, total: { memMiB: 65536, cpuCenti: 3200 }, nowMs: NOW });
    const doctorCall = /dispatch_limit_\w+ \{[^}]*\}/.exec(`${line.label} ${line.fix ?? ""}`)?.[0] ?? null;
    const doctorWithholds = /would never fit this host/.test(line.label);
    // the panel's cap has no runtime totals, so it may suggest a different size; wherever the two suggest the same
    // pair, the one rule must give the same answer on both surfaces
    const mine = suggestSize({ project: "shop", records, current: { memMiB, cpuCenti: c.cpus * 100 }, cap: hostCap(c.budget, { memMiB: 65536, cpuCenti: 3200 }, c.hostShare), now: NOW });
    if (mine.memory.suggested !== panel.memory.suggested || mine.cpu.suggested !== panel.cpu.suggested) continue;
    assert.equal(panel.refusal !== null, doctorWithholds, `${JSON.stringify(c)}: ${line.label} -> ${line.fix}`);
    assert.equal(doctorCall, panel.call, `${JSON.stringify(c)}: ${line.label} -> ${line.fix}`);
    if (doctorWithholds) withheld++;
    else if (panel.call !== null) offered++;
  }
  assert.ok(withheld >= 10 && offered >= 10, `both sides exercised: ${withheld} withheld, ${offered} offered`);
});

test("the PROJECTS view says fits only when both dimensions fit; one still short of runs says so beside the other (#599)", async () => {
  const sizing = sizingInfo();
  const ops = sizing.projects.ops;
  sizing.projects.ops = { ...ops, memory: { ...ops.memory, reason: "fits", suggested: null, held: null }, cpu: { ...ops.cpu, reason: "not-enough-runs", suggested: null, held: null, fact: null, evidence: { ...ops.cpu.evidence, samples: 3, smaller: 0 } }, call: null };
  const out = (await projectsAt(140, sizing)).lines.map(content).join("\n");
  assert.match(out, /^ops .*\n4g, 2 CPUs · p95 3000m, 1\.5 cores(?: · |\n)memory fits, CPUs not enough runs at 2 CPUs \(3\)$/m);
  assert.doesNotMatch(out, /^ops .*\n.* · fits$/m, "never a bare fits while CPUs lack runs");
});
