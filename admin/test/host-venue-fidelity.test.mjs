import { test } from "node:test";
import { liveJobsOf, parseLiveJobs } from "@edgehero/pi-dispatch/live-jobs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  hostBudget,
  hostJobs,
  hostSandboxes,
  hostCapacity,
  hostDoctor,
  hostRow,
  hostState,
} from "../src/console/panels/host.mjs";
import { HOST_DETAIL_CSS } from "../src/console/host-venue-css.mjs";

const AT = Date.UTC(2026, 9, 29, 12);
const HOUR = 3600000;
const host = (extra = {}) => ({
  name: "build3",
  concurrency: "3",
  staleMs: 1000,
  jobsMore: 0,
  jobs: [
    { id: "gh-run", p: "web", m: 4096, c: 200, at: AT - HOUR },
    { id: "gh-orphan", p: "web", m: 4096, c: 200, at: AT - HOUR, o: true },
  ],
  budgetMemMiB: "16384",
  usedMemMiB: "8192",
  budgetCpuCenti: "800",
  usedCpuCenti: "400",
  budgetSeed: "listed",
  waiters: "1",
  ...extra,
});
const view = (extra = {}) => ({
  now: AT,
  role: "operator",
  readOnly: false,
  query: { name: "build3" },
  data: { snapshot: { hostBudgets: [host()], waiting: { rows: [] } } },
  ...extra,
});
const draw = (fn, v) => String(fn(v)).replace(/\s+/g, " ");
const capacity = () => ({
  window: { fromMs: AT - 2 * HOUR, toMs: AT, bucketMs: HOUR },
  coverage: [],
  hosts: [
    {
      name: "build3",
      slots: 3,
      fromMs: AT - 1.5 * HOUR,
      facts: {
        busy: "50%",
        idle: "50%",
        missing: "50%",
        avg: "1.5",
        peak: 3,
        slots: 3,
        full: "20%",
        wait: "p50 10s, p95 2m (4 runs)",
        memory: "memory 50%",
        cpu: "CPU 50%",
        cpuUsed: "25%",
        projects: ["web 1h"],
      },
      buckets: [0, 1].map((n) => ({
        fromMs: AT - (2 - n) * HOUR,
        coveredMs: HOUR / 2,
        busyMs: HOUR / 4,
        avgMilli: 1500,
        peak: 3,
      })),
    },
  ],
});

test("Host capacity uses six design KPI tiles and a single full-window denominator for busy, idle and missing history", () => {
  const v = view();
  v.data.hostCapacity = capacity();
  const out = draw(hostCapacity, v);
  const tiles = /<div class="hd-kpis">(.*?)<\/div><\/div>/.exec(out)?.[1];
  assert.ok(tiles, "the design's KPI strip is rendered");
  const values = [...tiles.matchAll(/<b>(.*?)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(values, ["25%", "25%", "50%", "1.5", "20%", "2m"]);
  assert.match(out, /busy in the full window/);
  assert.match(out, /where history is known/);
  assert.match(out, /p50 10s/);
});

test("Host chart labels its dated axes, peak ticks, slot ceiling and no-history legend, with coverage on the correct side of a partial bucket", () => {
  const v = view();
  v.data.hostCapacity = capacity();
  const out = draw(hostCapacity, v);
  assert.match(out, /class="hd-chart"/);
  assert.match(out, /class="hd-axis"/);
  assert.equal(
    (out.match(/text class="hd-tick"[^>]*y="143"/g) ?? []).length,
    7,
  );
  assert.match(out, />10-29<\/text>/);
  assert.match(out, /class="hd-peak"/);
  assert.match(out, /class="hd-slotline"/);
  assert.match(out, />3 slots<\/text>/);
  assert.match(out, /rect x="182\.0" y="24" width="150\.0"/);
  assert.match(out, /coverage begins 2026-10-29T10:30/);
  for (const word of [
    "jobs at once, on average",
    "the most at once",
    "no history: neither busy nor idle",
  ])
    assert.ok(out.includes(word), word);
  assert.doesNotMatch(out, /(?:NaN|Infinity)/);
});

test("No-history buckets have no invented zero-load bar or peak, and an unread report remains an explicit absence", () => {
  const v = view();
  v.data.hostCapacity = capacity();
  v.data.hostCapacity.hosts[0].buckets.forEach((b) =>
    Object.assign(b, { coveredMs: 0, busyMs: 0 }),
  );
  const out = draw(hostCapacity, v);
  assert.doesNotMatch(out, /class="hd-bar"/);
  assert.doesNotMatch(out, /class="hd-peak"/);
  assert.match(out, /no history, neither busy nor idle/);
  v.data.hostCapacity = { unreachable: "no report" };
  assert.match(draw(hostCapacity, v), /capacity history could not be read/);
});

test("Host budget uses large slot markers, split design meters, a visible legend and real waiter and runtime facts", () => {
  const v = view();
  v.data.snapshot.hostBudgets = [
    host({
      cpuReserve: [
        { venue: "podman", status: "differs", wantCenti: 800, quotaCenti: 400 },
      ],
    }),
  ];
  v.data.snapshot.waiting.rows = [
    {
      jobId: "gh-budget",
      host: "build3",
      why: "host-budget",
      project: "web",
      budgetWhy: "memory",
      size: { memMiB: 4096, cpuCenti: 200 },
    },
  ];
  const out = draw(hostBudget, v);
  assert.match(out, /class="hd-slots hd-sls"/);
  assert.equal((out.match(/class="hd-bud"/g) ?? []).length, 2);
  assert.match(out, /class="hd-held"/);
  assert.match(out, /fill="url\(#hatch\)"/);
  for (const text of [
    "promised to running jobs",
    "held by an orphaned container",
    "gh-budget",
    "4 GiB and 2 cores",
    "Wanted 8 cores",
    "Observed quota 4 cores",
    "Listed: the worker counted",
  ])
    assert.ok(out.includes(text), text);
  assert.doesNotMatch(out, /&quot;listed&quot;/);
  v.data.snapshot.hostBudgets[0].jobsMore = null;
  const unknown = draw(hostBudget, v);
  assert.match(unknown, /orphan split not known/);
  assert.doesNotMatch(unknown, /class="hd-held"/);
});

test("Host stale warning and Doctor sections use the design hierarchy without inserting alternate-state examples as current facts", () => {
  const v = view();
  v.data.snapshot.hostBudgets[0].staleMs = 180000;
  v.data.snapshot.doctor = {
    hosts: [
      {
        name: "build3",
        ageMs: 3 * HOUR,
        every: 1,
        counts: { fail: 1, warn: 0, ok: 1 },
        checks: [
          {
            id: "docker.1",
            level: "fail",
            label: "Daemon unreachable",
            fix: "Start the runtime",
          },
          { id: "node.1", level: "ok" },
        ],
      },
    ],
  };
  assert.match(draw(hostState, v), /class="hd-state"/);
  const doctor = draw(hostDoctor, v);
  assert.match(doctor, /class="hd-secs"/);
  assert.match(doctor, /class="hd-seckey"/);
  assert.match(doctor, /class="fl-chks"/);
  assert.match(doctor, /aria-label="docker: failing"/);
  assert.match(doctor, /Stale: older than two/);
  assert.match(doctor, /Fix:<\/b> Start the runtime/);
  assert.equal((doctor.match(/data-copy/g) ?? []).length, 1);
});

test("The detail CSS retains design slot, KPI and phone treatments from the existing card source", () => {
  const source = readFileSync(
    new URL("../../design/tools/gen_fleet2.py", import.meta.url),
    "utf8",
  );
  for (const rule of [
    ".hd-sls .sl { width: 22px; height: 22px; }",
    ".hd-kpis { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr));",
    ".hd-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }",
  ]) {
    assert.ok(source.includes(rule));
    assert.ok(HOST_DETAIL_CSS.includes(rule));
  }
});

test("an orphan found during boot names its observation time, never a cancellation or a failed stop", () => {
  const v = view();
  const observedAt = AT - HOUR;
  v.data.snapshot.hostBudgets = [
    host({
      jobs: [
        {
          id: "container:pi-job-left",
          v: "local",
          p: "web",
          m: 4096,
          c: 200,
          o: true,
          at: observedAt,
          s: observedAt,
        },
      ],
    }),
  ];
  for (const render of [hostJobs, hostSandboxes]) {
    const out = draw(render, v);
    assert.match(out, /Found left from before the worker started at <time/);
    assert.match(out, /2026-10-29T11:00:00\.000Z/);
    assert.doesNotMatch(out, /Cancelled|stop did not take/);
    assert.match(out, /still holds/);
  }
  v.data.snapshot.hostBudgets[0].jobs[0].id = "gh-ended";
  assert.match(draw(hostJobs, v), /Cancelled at <time/);
  assert.match(draw(hostSandboxes, v), /Its stop did not take at <time/);
});

test("a digested boot orphan keeps neutral observed wording and its runtime listing fallback", () => {
  const observedAt = AT - HOUR;
  const publication = liveJobsOf({
    budgetEntries: [
      {
        id: `container:pi-job-${"x".repeat(130)}`,
        at: observedAt,
        memMiB: 4096,
        cpuCenti: 200,
        orphan: { venue: "local", since: observedAt },
      },
    ],
  });
  const jobs = parseLiveJobs(publication.jobs).jobs;
  assert.match(
    jobs[0].id,
    /^sha256:/,
    "the actual publisher loses the boot-origin prefix when it hashes a long container name",
  );
  const v = view();
  v.data.snapshot.hostBudgets = [host({ jobs })];
  for (const render of [hostJobs, hostSandboxes]) {
    const out = draw(render, v);
    assert.match(out, /Orphaned hold observed at <time/);
    assert.match(out, /its origin is not known from the published digest/);
    assert.doesNotMatch(
      out,
      /Cancelled|Its stop did not take|Found left from before the worker started/,
    );
    assert.match(out, /still holds/);
  }
  const sandboxes = draw(hostSandboxes, v);
  assert.match(
    sandboxes,
    /<span>docker<\/span> <span>ps<\/span> <span>-a<\/span>/,
  );
  assert.match(sandboxes, /name=pi-job-/);
  assert.doesNotMatch(
    sandboxes,
    /<span>rm<\/span>/,
    "a digest is never used as a guessed container name",
  );
});
