import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { NAMED_CHECK_IDS } from "@edgehero/pi-dispatch/doctor-results";
import { DOCTOR_FILE_CHECKS, FIRST_RUN_COMMANDS, FIRST_RUN_COMMAND_HINTS, FIRST_RUN_STATES, FIRST_RUN_STEPS, doctorQuote, doctorStale, firstRunCommandHint, firstRunState, stepSentenceText } from "../src/doctor-view.mjs";
import { BEAT_FRESH_MS } from "../src/console/panels.mjs";
import { fileTrouble } from "../src/console/panels/config.mjs";
import { everySetting, pauseWindows } from "../src/console/panels/settings.mjs";
import { html } from "../src/console/html.mjs";
import { fleetMachines } from "../src/console/panels/fleet.mjs";
import { hostDoctor } from "../src/console/panels/host.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { readTriggers } from "../src/read-model.mjs";
import { stripAnsi, visibleLen } from "../src/style.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";

/**
 * The published doctor results on both surfaces (issue #712, `INT-DOCTOR-RESULTS-KEY`): the console's Doctor panel and
 * its "does not load" sentences, and the `/dispatch` panel's HOSTS view. Canned snapshots at a fixed instant; nothing
 * here reads a Valkey or the wall clock.
 */

const AT = Date.UTC(2026, 9, 21, 9, 0, 0);
const H = 3_600_000;
const HOSTILE = "<script>alert(1)</script>\u001b[2J‮";

const ROWS = [
  {
    name: "mini1",
    ageMs: 3 * H,
    at: AT - 3 * H,
    version: "4.3.1",
    openshell: true,
    every: 24,
    by: { uid: 1001, worker: true },
    counts: { ok: 40, warn: 1, fail: 1 },
    checks: [
      { id: "node.1", level: "ok" },
      { id: "valkey.2", level: "warn", label: "another account also listens on <path>", fix: "stop it" },
      { id: "triggers.file", level: "fail", label: `triggers file is refused at load: <path>: ${HOSTILE}`, fix: "fix <path> so it loads" },
    ],
    more: 0,
  },
  { name: "build3", ageMs: 72 * H, at: AT - 72 * H, version: "4.3.0", openshell: false, every: 24, by: { uid: 0, worker: false }, workerRun: { uid: 1001, at: AT - 96 * H }, counts: { ok: 30, warn: 0, fail: 0 }, checks: [{ id: "node.1", level: "ok" }], more: 0 },
  { name: "odd", unreadable: true },
];

const snapshot = (doctor = { hosts: ROWS, more: 0 }, extra = {}) => ({ queue: { counts: {} }, budget: {}, runs: [], hostBudgets: [{ name: "mini1", staleMs: 2000 }, { name: "quiet", staleMs: 2000 }], doctor, ...extra });
/** What a page says of a triggers file it cannot draw. */
const triggersTrouble = (view) => html`<p>${fileTrouble(view.data.snapshot.triggers, "triggers file", view.data.snapshot)}</p>`;
const render = (panel, snap, role = "viewer") => String(panel({ data: { snapshot: snap }, role, now: AT, query: {}, env: {} }));

test("the sentences' check ids are the worker's named ids, so a renamed check cannot silently stop being quoted", () => {
  for (const [what, id] of Object.entries(DOCTOR_FILE_CHECKS)) assert.ok(NAMED_CHECK_IDS.includes(id), `${what} quotes ${id}, which doctor does not name`);
});

test("stale is two of the host's own intervals; an interval of 0 or unknown is never stale", () => {
  assert.equal(doctorStale({ every: 24, ageMs: 48 * H }), false);
  assert.equal(doctorStale({ every: 24, ageMs: 48 * H + 1 }), true);
  assert.equal(doctorStale({ every: 0, ageMs: 900 * H }), false);
  assert.equal(doctorStale({ every: null, ageMs: 900 * H }), false);
});

// Issue #1361: a machine's checks, each with its fix, are on its own page; Fleet's card of it is headed by its first problem.
const onHost = (name, snap, role = "operator") => render((v) => hostDoctor({ ...v, query: { name } }), snap, role).replace(/\s+/g, " ");
const said = (markup) => cardText(cardDocument(markup).source);

test("a machine's Doctor card: its age, counts and problems with fixes, failing first, a stale and a silent machine said", () => {
  const mini1 = onHost("mini1", snapshot());
  assert.match(mini1, /<h2>Doctor<\/h2>/);
  assert.match(said(mini1), /1 failing, 1 warning, 40 passing, 3h ago/);
  assert.match(said(mini1), /It was run by the worker, pi-dispatch 4\.3\.1\./);
  assert.match(mini1, /The openshell venue was judged/);
  assert.ok(mini1.indexOf("triggers.file") < mini1.indexOf("valkey.2"), "failing before warning");
  assert.match(said(mini1), /fix <path> so it loads/, "the failing check keeps its actionable fix despite emphasis markup");
  assert.doesNotMatch(mini1, /node\.1/, "an ok check is never listed");
  const build3 = onHost("build3", snapshot());
  assert.match(build3, /pi-dispatch 4\.3\.0/);
  assert.match(said(build3), /0 failing, 0 warnings?, 30 passing/);
  assert.match(said(build3), /run on the host by uid 0/);
  assert.match(build3, /uid 1001/, "the worker's own run it replaced");
  assert.match(build3, /This result is old\..*older than two of its runs/);
  assert.match(build3, /Every check passed\./);
  assert.match(onHost("odd", snapshot()), /Its published result cannot be read/);
  assert.match(onHost("quiet", snapshot()), /Doctor has not run on quiet/, "a live host that never published is said, never read as healthy");
  assert.ok(mini1.includes("data-copy"), "an operator can copy the doctor command");
  const viewer = said(onHost("mini1", snapshot(), "viewer"));
  assert.match(viewer, /1 failing, 1 warning, 40 passing/);
  assert.match(viewer, /What it found is an operator's to read\./);
  assert.doesNotMatch(viewer, /so it loads|valkey\.2|uid \d/, "a viewer reads that something fails, as on Fleet");
});

test("Fleet heads each machine with what doctor found: its first failing check, one that never published, one it cannot read, and a result of a machine that has gone", () => {
  const fresh = { staleMs: 2000, ttlAgeMs: 2000 };
  const of = (doctor) => snapshot(doctor, { hostBudgets: [{ name: "mini1", ...fresh }, { name: "quiet", ...fresh }, { name: "odd", ...fresh }] });
  const cards = (snap, role) => Object.fromEntries(render(fleetMachines, snap, role).split('<section class="wf-card mc">').slice(1).map((part) => [/name=([a-z0-9]+)"/.exec(part)[1], part]));
  // Each machine alone, since the page has room for a card of each only where there are few.
  const card = (name, role, hosts = ROWS) => cards(snapshot({ hosts, more: 0 }, { hostBudgets: [{ name, ...fresh }] }), role)[name];
  assert.match(card("mini1"), /<span class="mc-s tone-failed">Doctor: 1 failing<\/span>/);
  assert.match(card("quiet"), /<span class="mc-s tone-attention">Doctor has not run<\/span>/);
  assert.match(card("odd"), /<span class="mc-s tone-attention">Doctor&#39;s result cannot be read<\/span>/);
  assert.match(render(fleetMachines, of()), /Doctor results are kept for build3, which is not registered now/);
  // Its counts and its fixes are one press away, on the machine's page; the check's words are an operator's.
  const short = [{ ...ROWS[0], checks: [{ id: "triggers.file", level: "fail", label: "the triggers file does not load", fix: "fix <path> so it loads" }] }];
  assert.match(card("mini1", "operator", short), /tone-failed">the triggers file does not load<\/span>.*href="\/fleet\/host\?name=mini1#p-who-doctor">How to fix it</s);
  assert.match(card("mini1", "viewer", short), /Doctor: 1 failing/);
  assert.doesNotMatch(card("mini1", "viewer", short), /does not load|How to fix it/, "a viewer reads that something fails");
  assert.match(render(fleetMachines, snapshot({ hosts: [], more: 3 })), /3 more doctor results are published and not read here/);
  for (const doctor of [{ unreachable: "timeout" }, null]) {
    const out = render(fleetMachines, of(doctor));
    assert.match(out, /The doctor results could not be read/);
    assert.doesNotMatch(out, /Doctor has not run/);
  }
});

test("a doctor label that is hostile is escaped and its control bytes scrubbed, on both pages", () => {
  // Fleet heads a machine with a label that is short enough, so this one is.
  const short = snapshot({ hosts: [{ ...ROWS[0], checks: [{ id: "triggers.file", level: "fail", label: HOSTILE, fix: "fix it" }] }], more: 0 });
  for (const out of [onHost("mini1", snapshot()), onHost("mini1", short), render(fleetMachines, short, "operator")]) {
    assert.doesNotMatch(out, /<script>/);
    assert.match(out, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(out, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e]/);
  }
});

test("the console shows the published cooldown's model, cause, reset and observation age", () => {
  const label = "Model anthropic/primary is cooling down until 2026-10-21T10:00:00.000Z (quota-exhausted)";
  const row = { ...ROWS[0], checks: [{ id: "models.1", level: "warn", label, fix: "new jobs use only the reviewed fallback list" }], counts: { ok: 1, warn: 1, fail: 0 } };
  const out = onHost("mini1", snapshot({ hosts: [row], more: 0 }));
  assert.match(out, /<time datetime="[^"]+" title="[^"]+">3h ago<\/time>/);
  assert.ok(out.includes(label));
  assert.match(out, /reviewed fallback list/);
});

test("a machine's Doctor card: an unreadable read, and a list past its cap, each say what they are", () => {
  for (const doctor of [{ unreachable: "timeout" }]) assert.match(onHost("mini1", snapshot(doctor)), /doctor results could not be read/);
  const many = { ...ROWS[0], checks: Array.from({ length: 12 }, (_, i) => ({ id: `env.${i + 1}`, level: "warn", label: `w${i}` })), more: 5 };
  assert.match(onHost("mini1", snapshot({ hosts: [many], more: 0 })), /5 more checks not published/, "every one of the 12 published is drawn, and the 5 the record did not list are said");
});

test("a file that does not load quotes the newest published check about it, naming the host; without one, the old pointer", () => {
  const triggersBroken = snapshot(null, { triggers: { invalid: true } });
  const quoted = render(triggersTrouble, { ...triggersBroken, doctor: { hosts: ROWS, more: 0 } });
  assert.match(quoted, /The triggers file does not load\. pi-dispatch doctor on mini1 \(its own copy of the file, 3h 0m ago\) says: triggers file is refused at load: &lt;path&gt;: &lt;script&gt;/);
  assert.match(quoted, /\. Fix: fix &lt;path&gt; so it loads/);
  const newer = { ...ROWS[0], name: "mini2", ageMs: H, checks: [{ id: "triggers.file", level: "fail", label: "newer words" }] };
  assert.match(render(triggersTrouble, { ...triggersBroken, doctor: { hosts: [ROWS[0], newer], more: 0 } }), /doctor on mini2 \(its own copy of the file, 1h 0m ago\) says: newer words<\/p>/, "with no record of this host's, the newest other host's result wins");
  const own = { ...triggersBroken, doctorSelf: "mini1", doctor: { hosts: [ROWS[0], newer], more: 0 } };
  assert.match(render(triggersTrouble, own), /doctor on this host \(mini1, 3h 0m ago\) says: triggers file is refused/, "this host's own record first, though another's is newer");
  const okHere = { ...own, doctor: { hosts: [{ ...ROWS[0], checks: [{ id: "triggers.file", level: "ok" }] }, newer], more: 0 } };
  assert.match(render(triggersTrouble, okHere), /The triggers file does not load; run pi-dispatch doctor for the reason\./, "this host's run saw it load: no other host's failure is quoted");
  assert.match(render(triggersTrouble, { ...own, doctorSelf: "elsewhere" }), /doctor on mini2 \(its own copy/, "a host with no record of its own falls back");
  assert.match(render(triggersTrouble, triggersBroken), /The triggers file does not load; run pi-dispatch doctor for the reason\./);
  assert.match(render(pauseWindows, snapshot(null, { pauseWindows: { invalid: true } })), /The pause-windows file does not load; run pi-dispatch doctor for the reason\./);
  const settingsBroken = snapshot({ hosts: [{ ...ROWS[0], checks: [{ id: "settings.overlay", level: "fail", label: "settings overlay <path> is invalid (duplicate key maxTurns)" }] }], more: 0 }, { settings: { invalid: true } });
  assert.match(render(everySetting, settingsBroken), /The settings overlay does not load\. pi-dispatch doctor on mini1 \(its own copy of the file, 3h 0m ago\) says: settings overlay &lt;path&gt; is invalid \(duplicate key maxTurns\)/);
  assert.equal(doctorQuote(snapshot(), "settings.overlay"), null, "an id nobody published quotes nothing");
  assert.equal(doctorQuote(snapshot({ hosts: [{ ...ROWS[0], checks: [{ id: "settings.overlay", level: "ok" }] }] }), "settings.overlay"), null, "an ok result is not a reason");
});

// ---- the /dispatch panel's HOSTS view ----------------------------------------------------------------------------------

const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const jiti = createJiti(import.meta.url);
const { makeDashboard } = await jiti.import(fileURLToPath(new URL("../src/dashboard.ts", import.meta.url)));
const flush = () => new Promise((resolve) => setImmediate(resolve));
const SGR_THEME = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };

async function openHosts(snap, theme = undefined) {
  const deps = { fetchSnapshot: async () => snap, pause: async () => {}, resume: async () => {}, dispose: async () => {}, now: () => AT, capacityInfo: async () => ({ unreachable: "not in this test" }) };
  const comp = makeDashboard({ paths: {}, done() {}, tui: { requestRender() {} }, intervalMs: 100000, theme, deps });
  await flush();
  comp.handleInput("u");
  await flush();
  return comp;
}
const body = (comp, w) => comp.render(w).map((l) => stripAnsi(l).trim().replace(/^│ ?/, "").replace(/ *│$/, "").trim()).filter(Boolean).join(" ");

test("the HOSTS view: each host's doctor age and counts, its problems with fixes, stale, silent and doctor-only hosts", async () => {
  const comp = await openHosts({ ...snapshot(), hostBudgets: [{ name: "mini1", staleMs: 2000, concurrency: "2" }, { name: "quiet", staleMs: 2000, concurrency: "1" }] });
  const text = body(comp, 140);
  assert.match(text, /doctor 3h ago, run by the worker: 1 failing, 1 warning, 40 passing/);
  assert.match(text, /✗ triggers file is refused at load: <path>: <script>alert\(1\)<\/script>/);
  assert.match(text, /→ fix <path> so it loads/);
  assert.match(text, /⚠ another account also listens on <path> → stop it/);
  assert.ok(text.indexOf("✗ triggers file") < text.indexOf("⚠ another account"), "failing first");
  assert.match(text, /quiet .*doctor: nothing published by this host yet/);
  assert.match(text, /build3 {2}no live row doctor 3d ago, run on the host by uid 0: 0 failing, 0 warnings, 30 passing · stale \(runs every 24h\) · replaced the worker's run/, "a host with a result and no live row is still drawn");
  assert.match(text, /odd {2}no live row doctor: its published result cannot be read/);
  await comp.dispose();
});

test("the HOSTS view: an unreadable doctor read is one line, and a host never reads as unchecked because of it", async () => {
  const comp = await openHosts({ ...snapshot({ unreachable: "timeout" }) });
  const text = body(comp, 140);
  assert.match(text, /doctor results unreadable \(timeout\)/);
  assert.doesNotMatch(text, /nothing published by this host yet/);
  await comp.dispose();
});

test("the HOSTS view's doctor lines fit at 140, 80, 60 and 47, coloured; a hostile label reaches the terminal as text", async () => {
  const long = { ...ROWS[0], name: `a${"b".repeat(70)}`, checks: [{ id: "env.1", level: "fail", label: `${"word ".repeat(60)}${"x".repeat(200)}`, fix: "y".repeat(150) }, { id: "env.2", level: "warn", label: "w2" }, { id: "env.3", level: "warn", label: "w3" }, ...ROWS[0].checks] };
  const comp = await openHosts({ ...snapshot({ hosts: [long, ...ROWS], more: 0 }) }, SGR_THEME);
  for (const w of [140, 80, 60, 47]) {
    const lines = comp.render(w);
    for (const l of lines) assert.ok(visibleLen(l) <= w, `width ${w}: ${JSON.stringify(stripAnsi(l))} is ${visibleLen(l)} columns`);
    const plain = lines.map(stripAnsi).join("\n");
    assert.doesNotMatch(plain, /[\x00-\x09\x0b-\x1f\x7f-\x9f]/, `width ${w}: no control byte survives`);
    assert.doesNotMatch(plain, /‮/, `width ${w}: the override does not reach the terminal`);
  }
  assert.match(body(comp, 140), /\+1 more: the console's Fleet page lists them/, "past four, the rest are counted");
  await comp.dispose();
});

// ---- the read ----------------------------------------------------------------------------------------------------------

test("the fleet reader carries the results on the snapshot, read for the live hosts, at most every 15 s, pruning only when it may write", async () => {
  const { createFleetReader } = await import("../src/read-model.mjs");
  const queue = {
    async isPaused() { return false; }, async getJobCounts() { return { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }; },
    async getWorkers() { return []; }, async getJobSchedulers() { return []; }, async getActive() { return []; },
    async getFailed() { return []; }, async pause() {}, async resume() {}, async close() {},
  };
  const redis = { async get() { return "0"; }, async mget(...k) { return k.map(() => null); }, async hgetall() { return {}; }, async smembers() { return []; }, on() {}, disconnect() {} };
  let clock = AT;
  const reads = [];
  const make = (readOnly) =>
    createFleetReader({ valkeyUrl: "redis://x", logsDir: "/nonexistent/pd-712-logs" }, {
      makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => redis, readOnly, nowFn: () => clock,
      readLiveHostsFn: async () => ({ hosts: [{ name: "mini1", staleMs: 0 }] }), discoverHostQueuesFn: async () => [],
      readDoctorResultsFn: async (_redis, opts) => (reads.push({ names: opts.names, prune: opts.prune, at: opts.now() }), { hosts: [ROWS[0]], more: 0 }),
    });
  const console = make(true);
  const first = await console.snapshot();
  assert.deepEqual(first.doctor, { hosts: [ROWS[0]], more: 0 });
  assert.deepEqual(reads, [{ names: ["mini1"], prune: false, at: AT }], "the console's reader never prunes");
  clock += 14_999;
  await console.snapshot();
  assert.equal(reads.length, 1, "within 15 s the last read is reused");
  clock += 1;
  await console.snapshot();
  assert.equal(reads.length, 2, "and read again after");
  await console.dispose();
  const panel = make(false);
  await panel.snapshot();
  assert.equal(reads[2].prune, true, "the panel's reader prunes the index, as it prunes the registry's");
  await panel.dispose();
});

// ---- the first run (issue #737) ----------------------------------------------------------------------------------------

const M = 60_000;
/** A deployment that has run nothing: no host row, no trigger, no record, and one host's doctor published. */
const firstRun = (over = {}) => ({
  queue: { counts: {}, workers: 0, fleetDegraded: null },
  hostBudgets: [],
  runs: [],
  runsDay: { runs: [], floor: false, partial: false },
  triggers: { triggers: [] },
  doctor: { hosts: [{ name: "build3", at: AT - 2 * M, ageMs: 2 * M, counts: { ok: 1, warn: 1, fail: 1 }, checks: [{ id: "egress.proxy", level: "fail", label: "Egress proxy is not on this host (pi-egress-proxy)." }, { id: "provider.key", level: "warn", label: "Provider key not set" }], more: 0 }], more: 0 },
  ...over,
});
const stepOf = (state, id) => state.steps.find((s) => s.id === id);

test("first run: eight steps in doctor's order, each state a status the kit draws", async () => {
  const { STATUS } = await import("../src/console/kit.mjs");
  assert.deepEqual(FIRST_RUN_STEPS, ["deployment", "queue", "token", "worker", "egress", "provider", "trigger", "forge"]);
  for (const [state, { word, status }] of Object.entries(FIRST_RUN_STATES)) assert.ok(Object.hasOwn(STATUS, status) && /^[A-Z][a-z ]+$/.test(word), state);
  const st = firstRunState(firstRun(), { session: { role: "operator" }, deployment: { folder: "pi-dispatch" } });
  assert.deepEqual(st.steps.map((s) => s.id), FIRST_RUN_STEPS);
  assert.equal(st.total, 8);
  assert.deepEqual(st.steps.map((s) => s.state), ["ready", "ready", "ready", "not-yet", "not-yet", "check", "to-do", "optional"]);
  assert.equal(st.ready, 3);
  assert.equal(st.lead, "The console is up. Two steps stand between this deployment and its first job.");
  assert.equal(st.sub, "Jobs start once a worker runs and its egress proxy is up. This page updates as each step is done.");
  assert.deepEqual(st.doctor, { host: "build3", ageMs: 2 * M, at: AT - 2 * M });
});

test("first run says a triggers file it could not read, and no step reads that as a deployment with no trigger", () => {
  const step = (triggers) => firstRunState(firstRun({ triggers })).steps.find((s) => s.id === "trigger");
  const unread = step({ unreadable: "EACCES" });
  // Not known, never "not yet": that would say a read showed no trigger (issue #962).
  assert.deepEqual([unread.state, unread.unread], ["check", true]);
  assert.deepEqual(unread.sentence, ["The triggers file could not be read here (EACCES), so this cannot say which triggers it holds."]);
  // The forge step with it: whether a trigger needs forge credentials is not known either, never "optional".
  const st = firstRunState(firstRun({ triggers: { unreadable: "EACCES" } }));
  const forge = st.steps.find((s) => s.id === "forge");
  assert.deepEqual([forge.state, forge.unread], ["check", true]);
  assert.deepEqual(forge.sentence, ["The triggers file was not read, so nothing here says whether a trigger needs forge credentials."]);
  assert.equal(st.unknown, 2);
  // The controls: a file that was read keeps what the read showed.
  const none = firstRunState(firstRun({ triggers: { triggers: [] } }));
  assert.equal(none.steps.find((s) => s.id === "trigger").state, "to-do", "a file holding none");
  assert.deepEqual([none.steps.find((s) => s.id === "forge").state, none.steps.find((s) => s.id === "forge").unread], ["optional", undefined]);
  assert.equal(none.unknown, 0);
  const missing = firstRunState(firstRun({ triggers: { missing: true } }));
  assert.deepEqual(missing.steps.filter((s) => ["trigger", "forge"].includes(s.id)).map((s) => [s.state, s.unread]), [["to-do", undefined], ["optional", undefined]], "a file that is not there");
});

test("first run with no snapshot: what Valkey alone says is not known, the trigger step is the files', and it never applies", () => {
  const files = { triggers: { triggers: [{ type: "cron", id: "nightly" }, { type: "label", forge: "github" }] } };
  const st = firstRunState(null, { session: { role: "operator" }, deployment: { folder: "pi-dispatch" }, files });
  assert.equal(st.applies, false);
  assert.deepEqual(st.steps.map((s) => [s.id, s.state, s.unread === true]), [["deployment", "ready", false], ["queue", "not-yet", false], ["token", "ready", false], ["worker", "check", true], ["egress", "check", true], ["provider", "check", true], ["trigger", "ready", false], ["forge", "check", true]]);
  assert.equal(st.ready, 3);
  assert.equal(st.unknown, 4);
  assert.deepEqual(stepOf(st, "trigger").sentence, ["The triggers file holds 2 triggers."]);
  assert.equal(stepSentenceText(stepOf(st, "worker").sentence), "Valkey could not be read, so nothing here says whether a worker runs.");
  assert.equal(st.lead, "The console is up. Four steps could not be read, so what stands between this deployment and its first job is not known.");
  assert.equal(st.sub, "A first job waits until Valkey answers; four steps could not be read, so it may wait for more. This page updates as each step is read.");
  // Cron triggers alone need no forge, whatever was read: that step stays optional.
  assert.equal(stepOf(firstRunState(null, { files: { triggers: { triggers: [{ type: "cron", id: "nightly" }] } } }), "forge").state, "optional");
  // A file the reader could not load says so in its own sentence; no file views at all is not known, never "to do".
  assert.equal(stepOf(firstRunState(null, { files: { triggers: { invalid: true } } }), "trigger").state, "not-yet");
  const bare = stepOf(firstRunState(null), "trigger");
  assert.deepEqual([bare.state, bare.unread], ["check", true]);
  // Nor is the forge step optional there: whether a trigger needs a forge is the unread file's to say.
  const bareForge = stepOf(firstRunState(null), "forge");
  assert.deepEqual([bareForge.state, bareForge.unread], ["check", true]);
  assert.equal(stepSentenceText(bareForge.sentence), "The triggers file was not read, so nothing here says whether a trigger needs forge credentials.");
  assert.equal(firstRunState(null).unknown, 5);
  // A read snapshot is judged from itself alone, and counts nothing as unknown.
  const read = firstRunState(firstRun(), { files });
  assert.equal(read.unknown, 0);
  assert.equal(stepOf(read, "trigger").state, "to-do");
  assert.equal(read.sub, "Jobs start once a worker runs and its egress proxy is up. This page updates as each step is done.");
  // The doctor results alone unread, on a read snapshot: its three steps, and the lines stop saying what jobs wait for.
  const blind = firstRunState(firstRun({ doctor: { unreachable: "timeout" }, triggers: { triggers: [{ type: "label", forge: "github" }] } }));
  assert.deepEqual(blind.steps.filter((s) => s.unread).map((s) => s.id), ["egress", "provider", "forge"]);
  assert.equal(blind.sub, "A first job waits until a worker runs; three steps could not be read, so it may wait for more. This page updates as each step is read.");
});

test("first run applies on a read snapshot until a run is on record, and not where the deployment is in use without one", () => {
  const applies = (snap) => firstRunState(snap).applies;
  assert.equal(applies(firstRun()), true);
  assert.equal(applies(null), false, "a Valkey blink is not a first run");
  assert.equal(applies(firstRun({ runs: [{ jobId: "gh-1" }] })), false, "a run on record");
  assert.equal(applies(firstRun({ runsDay: { runs: [{ jobId: "gh-1" }], floor: false, partial: false } })), false);
  assert.equal(applies(firstRun({ runsDay: null })), false, "an unread day is not an empty one");
  assert.equal(applies(firstRun({ runs: null })), false, "nor an unread list of the newest runs");
  assert.equal(applies(firstRun({ runsDay: { runs: [], floor: false, partial: true } })), false, "nor a partial one");
  assert.equal(applies(firstRun({ hostBudgets: [{ name: "build3", staleMs: 1000 }] })), true, "a host but no trigger");
  assert.equal(applies(firstRun({ triggers: { triggers: [{ type: "cron" }] } })), true, "a trigger but no host");
  assert.equal(applies(firstRun({ hostBudgets: [{ name: "build3", staleMs: 1000 }], triggers: { triggers: [{ type: "cron" }] } })), true, "a host and a trigger: the first task is still to come (#1365)");
  // In use with no run left on record: what waits for a person stays in sight, so Home is not the checklist.
  const both = { hostBudgets: [{ name: "build3", staleMs: 1000 }], triggers: { triggers: [{ type: "cron" }] } };
  const lanes = (over) => ({ work: { lanes: { line: { count: 1 }, work: { count: 1 }, you: { count: 0 }, ...over } } });
  assert.equal(applies(firstRun({ ...both, ...lanes({}) })), true, "a first task on its way");
  for (const used of [lanes({ you: { count: 1 } }), lanes({ done: { count: 1 } }), { parked: [{}] }, { parkedUnreachable: "timeout" }, { goalDecisions: { rows: [{}] } }, { goalDecisions: { rows: [], unreadable: "timeout" } }, { residents: { rows: [{ name: "triage" }] } }]) assert.equal(applies(firstRun({ ...both, ...used })), false, JSON.stringify(used));
  assert.equal(applies(firstRun({ ...both, residents: { rows: [{ name: "pi", fleetChat: true }] } })), true, "the Assistant is no automation of its own");
  // Issue #1651: records expire. One that ran before is no first run with none left, whatever else is there; where that was not read, a
  // new deployment is not claimed. A snapshot that does not say (a worker or a file of before) is judged as it was.
  assert.deepEqual([true, null, false, undefined].map((everRan) => applies(firstRun({ everRan }))), [false, false, true, true]);
  assert.deepEqual([true, null, false].map((everRan) => applies(firstRun({ ...both, everRan }))), [false, false, true]);
  // Every worker gone on a deployment that has run jobs is the overview's "no worker online", never this checklist.
  assert.equal(applies(firstRun({ triggers: { triggers: [{ type: "cron" }] }, runs: [{ jobId: "gh-old" }] })), false);
});

test("first run: the token step reads the session's role only, so a live panel drawn per role never names one session", () => {
  const op = firstRunState(firstRun(), { session: { name: "alice-secret-name", role: "operator" } });
  assert.ok(!JSON.stringify(op).includes("alice-secret-name"));
  assert.equal(stepOf(op, "token").state, "ready");
  assert.deepEqual(stepOf(op, "token").commands, [FIRST_RUN_COMMANDS.token]);
  const viewer = firstRunState(firstRun(), { session: { role: "viewer" } });
  assert.deepEqual(stepOf(viewer, "token").commands, []);
  assert.equal(stepOf(firstRunState(firstRun()), "token").state, "check");
  assert.equal(stepOf(firstRunState(firstRun()), "deployment").state, "check", "no deployment folder said");
  assert.deepEqual(stepOf(firstRunState(firstRun(), { deployment: { folder: "pi-dispatch" } }), "deployment").sentence[1], { code: "pi-dispatch" });
});

test("first run: a worker beats within the console's fresh bound; a registered host that does not is a check", () => {
  const worker = (hosts, workers = 0, fleetDegraded = null) => stepOf(firstRunState(firstRun({ hostBudgets: hosts, queue: { counts: {}, workers, fleetDegraded } })), "worker");
  assert.equal(worker([]).state, "not-yet");
  assert.deepEqual(worker([]).commands, [FIRST_RUN_COMMANDS.service, FIRST_RUN_COMMANDS.worker]);
  assert.equal(worker([{ name: "build3", staleMs: BEAT_FRESH_MS }]).state, "ready");
  // A beat's age is Valkey's where the reader had it: a host whose clock runs behind beats, one Valkey has not refreshed
  // for over a minute does not, whatever their stamps say.
  assert.equal(worker([{ name: "build3", staleMs: 2 * M, ttlAgeMs: 5_000 }]).state, "ready");
  assert.equal(worker([{ name: "build3", staleMs: 5_000, ttlAgeMs: 75_000 }]).state, "check");
  const late = worker([{ name: "build3", staleMs: BEAT_FRESH_MS + 1 }]);
  assert.equal(late.state, "check");
  assert.deepEqual(late.sentence, ["The worker on ", { b: "build3" }, " gave no sign of life for ", { age: BEAT_FRESH_MS + 1 }, "."]);
  assert.equal(worker([], 1).state, "ready", "a worker the queue sees, from before the registry");
  assert.equal(worker([], 0, "registry unreadable").state, "check");
});

test("first run: with no host beating, the worker step names the host that beat last, its age as Valkey measured it", () => {
  const worker = (hosts) => stepOf(firstRunState(firstRun({ hostBudgets: hosts })), "worker");
  // The newest beat among them, not the oldest and not the first row.
  const three = worker([{ name: "old", staleMs: 9 * M, ttlAgeMs: 9 * M }, { name: "new", staleMs: 2 * M, ttlAgeMs: 2 * M }, { name: "mid", staleMs: 5 * M, ttlAgeMs: 5 * M }]);
  assert.equal(three.state, "check");
  assert.deepEqual(three.sentence, ["The worker on ", { b: "new" }, " gave no sign of life for ", { age: 2 * M }, "."]);
  // Where the host's clock and Valkey's disagree, the age is Valkey's measure of the row's last refresh (`beatAgeOf`),
  // and the newest is judged by it too: by its own stamp "skewed" would be the older of the two.
  const skewed = worker([{ name: "skewed", staleMs: 8 * M, ttlAgeMs: 2 * M }, { name: "plain", staleMs: 3 * M, ttlAgeMs: 3 * M }]);
  assert.deepEqual(skewed.sentence, ["The worker on ", { b: "skewed" }, " gave no sign of life for ", { age: 2 * M }, "."]);
  assert.deepEqual(worker([{ name: "build3", staleMs: 5 * M, ttlAgeMs: 2 * M }]).sentence[3], { age: 2 * M });
  // Without Valkey's measure, the host's own stamp.
  assert.deepEqual(worker([{ name: "build3", staleMs: 5 * M, ttlAgeMs: null }]).sentence[3], { age: 5 * M });
});

test("first run: egress and provider take the worst any host published, repeats included; an older doctor is said", () => {
  const rows = (...hosts) => ({ hosts: hosts.map(([name, ageMs, checks]) => ({ name, ageMs, counts: {}, checks, more: 0 })), more: 0 });
  const egressOf = (doctor) => stepOf(firstRunState(firstRun({ doctor })), "egress");
  assert.equal(egressOf(rows(["a", M, [{ id: "egress.proxy", level: "ok" }]])).state, "ready");
  const worst = egressOf(rows(["a", M, [{ id: "egress.proxy", level: "ok" }, { id: "egress.proxy-2", level: "warn", label: "podman: egress proxy is stopping" }]], ["b", 5 * M, [{ id: "egress.proxy", level: "ok" }]]));
  assert.equal(worst.state, "check", "the podman proxy's repeat decides");
  assert.ok(stepSentenceText(worst.sentence).includes("Doctor on a reports a warning: podman: egress proxy is stopping."), "the host whose result judged it");
  assert.deepEqual(worst.commands, [FIRST_RUN_COMMANDS.up]);
  const fail = egressOf(rows(["a", M, [{ id: "egress.proxy", level: "warn", label: "w" }]], ["b", 9 * M, [{ id: "egress.proxy", level: "fail", label: "Egress proxy is not on this host (x)." }]]));
  assert.equal(fail.state, "not-yet");
  assert.ok(stepSentenceText(fail.sentence).startsWith("Doctor on b reports a failing check: Egress proxy is not on this host (x). "), "one period, the label's own dropped");
  const absent = egressOf(rows(["a", M, [{ id: "node.1", level: "ok" }]]));
  assert.equal(absent.state, "check");
  assert.match(stepSentenceText(absent.sentence), /egress may be off there, or its doctor predates the check/);
  // Switched off on purpose, by the word of every worker that beats: nothing to start, and never where one of them has it on or did not say.
  const off = (...settings) => stepOf(firstRunState(firstRun({ doctor: rows(["a", M, [{ id: "node.1", level: "ok" }]]), hostBudgets: settings.map((plainSettings, i) => ({ name: `h${i}`, ttlAgeMs: 1000, plainSettings })) })), "egress");
  assert.equal(off({ PI_EGRESS: false }).state, "optional");
  assert.match(stepSentenceText(off({ PI_EGRESS: false }).sentence), /^The network policy is off on h0, so jobs reach the whole internet and need no proxy\. PI_EGRESS=0 /);
  assert.match(stepSentenceText(off({ PI_EGRESS: false }, { PI_EGRESS: false }).sentence), /off on h0 and 1 more, so/);
  for (const said of [[{ PI_EGRESS: true }], [null], [{ PI_EGRESS: false }, { PI_EGRESS: true }], [{ PI_EGRESS: false }, null]]) assert.equal(off(...said).state, "check", JSON.stringify(said));
  const noProxy = (over) => stepOf(firstRunState({ ...firstRun({ doctor: rows(["a", M, [{ id: "node.1", level: "ok" }]]) }), ...over }), "egress").state;
  const rowsOf = (...hs) => hs.map(([PI_EGRESS, ttlAgeMs], i) => ({ name: `h${i}`, ttlAgeMs, plainSettings: { PI_EGRESS } }));
  assert.equal(noProxy({ hostBudgets: rowsOf([false, 1000], [false, 9e6]) }), "optional");
  assert.equal(noProxy({ hostBudgets: rowsOf([false, 1000], [true, 9e6]) }), "check", "a machine that has it on may come back");
  for (const queue of [{ counts: {}, workers: 0, fleetDegraded: "timeout" }, { counts: {}, workers: 0, fleetDegraded: "part", registryReadInPart: true }]) assert.equal(noProxy({ hostBudgets: rowsOf([false, 1000]), queue }), "check", "rows of a registry nobody read, or not whole");
  assert.equal(egressOf({ hosts: [], more: 0 }).state, "to-do");
  // An unread doctor is no verdict, and not "no result yet" either (issue #844): a check, marked unread, that says not known.
  const unreadEgress = egressOf({ unreachable: "build3.lan" });
  assert.equal(unreadEgress.state, "check");
  assert.equal(unreadEgress.unread, true);
  assert.equal(stepSentenceText(unreadEgress.sentence), "The doctor results could not be read, so nothing here says whether the egress proxy runs.");
  assert.equal(egressOf({ hosts: [], more: 0 }).unread, undefined, "a read that held no result is not unread");
  assert.ok(!JSON.stringify(firstRunState(firstRun({ doctor: { unreachable: "build3.lan" } }))).includes("build3.lan"));
  const providerOf = (doctor) => stepOf(firstRunState(firstRun({ doctor })), "provider");
  assert.equal(providerOf(rows(["a", M, [{ id: "provider.key", level: "ok" }]])).state, "ready");
  assert.equal(providerOf(rows(["a", M, [{ id: "provider.key", level: "fail", label: "no key" }]])).state, "not-yet");
  const old = providerOf(rows(["a", M, [{ id: "provider.1", level: "ok" }, { id: "provider.2", level: "ok" }]]));
  assert.equal(old.state, "check");
  assert.equal(stepSentenceText(old.sentence), "Doctor on a checked the provider but not the key by name: its doctor predates the check.");
  assert.equal(stepSentenceText(providerOf(rows(["a", M, [{ id: "node.1", level: "ok" }]])).sentence), "Doctor on a did not judge the provider key.");
});

test("first run: among results of one level the newest host's judges, and a step that is ready offers no command", () => {
  const rows = (...hosts) => ({ hosts: hosts.map(([name, ageMs, checks]) => ({ name, ageMs, counts: {}, checks, more: 0 })), more: 0 });
  const st = firstRunState(firstRun({ doctor: rows(["old", 9 * M, [{ id: "egress.proxy", level: "ok" }, { id: "provider.key", level: "warn", label: "old words" }]], ["new", M, [{ id: "egress.proxy", level: "ok" }, { id: "provider.key", level: "warn", label: "new words" }]]) }));
  assert.equal(stepSentenceText(stepOf(st, "egress").sentence), "Doctor on new found the egress proxy running, which decides what jobs reach on the internet.");
  assert.ok(stepSentenceText(stepOf(st, "provider").sentence).startsWith("Doctor on new reports a warning: new words. "));
  const ready = firstRunState(firstRun({ doctor: rows(["a", M, [{ id: "egress.proxy", level: "ok" }, { id: "provider.key", level: "ok" }, { id: "github.1", level: "ok" }]]), triggers: { triggers: [{ type: "label", forge: "github" }] } }));
  for (const id of ["egress", "provider", "forge"]) {
    assert.equal(stepOf(ready, id).state, "ready", id);
    assert.deepEqual(stepOf(ready, id).commands, [], `${id}: nothing to run once it is ready`);
  }
});

test("first run: an empty deployment folder is not a found one; an unreadable registry says so in its step, and is no run on record", () => {
  assert.equal(stepOf(firstRunState(firstRun(), { deployment: { folder: "" } }), "deployment").state, "check");
  const blind = firstRun({ triggers: { triggers: [{ type: "cron" }] }, queue: { counts: {}, workers: 0, fleetDegraded: "registry unreadable" } });
  assert.equal(stepOf(firstRunState(blind), "worker").state, "check", "no row read is not no host");
  assert.equal(firstRunState({ ...blind, queue: { counts: {}, workers: 0, fleetDegraded: null } }).applies, true, "a read registry with no row is");
});

test("first run: a check that did not pass is quoted as the check it failed or warned on, never as what doctor says is so", () => {
  const rows = (checks) => ({ hosts: [{ name: "mini1", ageMs: M, counts: {}, checks, more: 0 }], more: 0 });
  const provider = stepOf(firstRunState(firstRun({ doctor: rows([{ id: "provider.key", level: "fail", label: "Provider key set (ANTHROPIC_API_KEY)" }]) })), "provider");
  assert.ok(stepSentenceText(provider.sentence).startsWith("Doctor on mini1 reports a failing check: Provider key set (ANTHROPIC_API_KEY). "));
  const unlabelled = stepOf(firstRunState(firstRun({ doctor: rows([{ id: "egress.proxy", level: "warn" }]) })), "egress");
  assert.ok(stepSentenceText(unlabelled.sentence).startsWith("Doctor on mini1 reports a warning. "));
  for (const st of [provider, unlabelled]) assert.ok(!stepSentenceText(st.sentence).includes(" says"));
});

test("first run: every command with a placeholder has the sentence that fills it", () => {
  for (const [name, argv] of Object.entries(FIRST_RUN_COMMANDS)) {
    const holes = argv.filter((a) => /^<[^>]+>$/.test(a));
    const hint = firstRunCommandHint(argv);
    assert.equal(hint !== null, holes.length > 0, name);
    for (const hole of holes) assert.ok(hint.some((p) => p?.code === hole), `${name}: the hint names ${hole}`);
  }
  assert.ok(FIRST_RUN_COMMAND_HINTS.github.some((p) => p?.code === "--no-webhook"), "and the flag for a deployment with no receiver");
  assert.equal(firstRunCommandHint(["pi-dispatch", "setup", "github", "--webhook-url", "<receiver URL>"]), null, "a copy is no command of the list");
});

test("first run: a step is its id, state, title, sentence and commands; who reads a command is each surface's rule", () => {
  const st = firstRunState(firstRun({ doctor: { hosts: [{ name: "a", ageMs: M, counts: {}, checks: [{ id: "provider.1", level: "ok" }], more: 0 }], more: 0 } }), { session: { role: "operator" } });
  // Issue #849: `host`, the host whose doctor result judged it, only on the egress and provider steps, where a page needs it to send a person to /setup.
  for (const step of st.steps) assert.deepEqual(Object.keys(step), ["id", "state", "title", "sentence", "commands", ...(["egress", "provider"].includes(step.id) || step.host !== undefined && step.id === "worker" ? ["host"] : [])], step.id);
  assert.equal(st.steps.find((step) => step.id === "provider").host, "a");
});

test("first run: the forge step is optional without a forge trigger, else the worst of the github and forges sections", () => {
  const forgeOf = (triggers, checks) => stepOf(firstRunState(firstRun({ triggers: { triggers }, doctor: { hosts: [{ name: "a", ageMs: M, counts: {}, checks, more: 0 }], more: 0 } })), "forge");
  assert.equal(forgeOf([{ type: "cron" }], [{ id: "github.3", level: "fail", label: "x" }]).state, "optional");
  assert.deepEqual(forgeOf([], []).commands, [FIRST_RUN_COMMANDS.github]);
  const label = [{ type: "label", forge: "github" }];
  assert.equal(forgeOf(label, [{ id: "github.1", level: "ok" }, { id: "forges.2", level: "ok" }]).state, "ready");
  assert.equal(forgeOf(label, [{ id: "github.1", level: "ok" }, { id: "forges.2", level: "warn", label: "gitlab token expires soon" }]).state, "check");
  assert.equal(forgeOf(label, [{ id: "github.1", level: "ok" }, { id: "forges.2", level: "warn", label: "WEBHOOK_SECRET is unset" }]).state, "check", "GitHub's receiver is said among the forges");
  const both = [{ id: "github.1", level: "warn", label: "gh is not signed in" }, { id: "forges.2", level: "ok" }];
  assert.equal(forgeOf([{ type: "label", forge: "forgejo" }], both).state, "ready", "GitHub's says nothing to Forgejo");
  assert.equal(forgeOf([{ type: "label", forge: "forgejo" }, { type: "cron", forge: "github" }], both).state, "ready", "nor does a schedule on GitHub ask for it here");
  for (const more of [{ type: "comment", forge: "github" }, { type: "comment" }]) assert.equal(forgeOf([{ type: "label", forge: "forgejo" }, more], both).state, "check", JSON.stringify(more));
  assert.equal(forgeOf(label, [{ id: "github.12-2", level: "fail", label: "no app id" }]).state, "not-yet");
  assert.equal(forgeOf(label, [{ id: "node.1", level: "ok" }]).state, "to-do");
});

test("first run: a file that cannot be read says so to whoever reads it, with the code only where the read holds one", () => {
  const triggersPath = join(tempDir("first-run-"), "triggers.json");
  mkdirSync(triggersPath);
  const read = readTriggers({ triggersPath });
  const said = (triggers) => stepOf(firstRunState(firstRun({ triggers })), "trigger");
  assert.deepEqual(said(read).sentence, ["The triggers file could not be read here (EISDIR), so this cannot say which triggers it holds."]);
  assert.deepEqual([said(read).state, said(read).unread], ["check", true]);
  assert.deepEqual(said(agentReadProjection(read)).sentence, ["The triggers file could not be read here, so this cannot say which triggers it holds."]);
  assert.deepEqual([said(agentReadProjection(read)).state, said(agentReadProjection(read)).unread], ["check", true], "an agent's copy, which asked for a first trigger while the projection dropped the code");
});

test("first run: a trigger file that does not load is not yet; one trigger is ready", () => {
  assert.equal(stepOf(firstRunState(firstRun({ triggers: { invalid: "triggers file is not valid JSON" } })), "trigger").state, "not-yet");
  assert.equal(stepOf(firstRunState(firstRun({ triggers: { missing: true } })), "trigger").state, "to-do");
  assert.deepEqual(stepOf(firstRunState(firstRun({ triggers: { triggers: [{ type: "cron" }] } })), "trigger").sentence, ["The triggers file holds 1 trigger."]);
});

test("first run's commands are the CLIs' own: each is in its usage, and setup github carries what the CLI requires", async () => {
  const { readFileSync } = await import("node:fs");
  const { USAGE } = await import("../src/console/cli.mjs");
  const workerCli = readFileSync(new URL("../../worker/src/cli.mjs", import.meta.url), "utf8");
  const usage = workerCli.slice(workerCli.indexOf("const USAGE = `"), workerCli.indexOf("`;", workerCli.indexOf("const USAGE = `")));
  assert.ok(USAGE.includes("token add --name <name> --role <role>"));
  assert.deepEqual(FIRST_RUN_COMMANDS.token, ["pi-dispatch-console", "token", "add", "--name", "<name>", "--role", "viewer"]);
  assert.match(usage, /pi-dispatch service <render\|install\|/);
  assert.match(usage, /\n {2}pi-dispatch worker {2,}drain the queue/);
  assert.match(usage, /\n {2}pi-dispatch up \[--console\] \[--yes\]/);
  assert.match(usage, /\n {2}pi-dispatch doctor \[--json\] \[--fix\]/);
  assert.match(usage, /pi-dispatch setup github[^]*\(--webhook-url <URL> \| --no-webhook\)/);
  assert.deepEqual(FIRST_RUN_COMMANDS.github.slice(0, 4), ["pi-dispatch", "setup", "github", "--webhook-url"]);
  assert.match(usage, /\/dispatch setup does every step/);
  const panel = readFileSync(new URL("../src/index.ts", import.meta.url), "utf8");
  assert.ok(panel.includes("`/dispatch setup`"), "the pi panel's guided setup");
  assert.deepEqual(FIRST_RUN_COMMANDS.pi, ["/dispatch", "setup"]);
  for (const argv of Object.values(FIRST_RUN_COMMANDS)) assert.ok(Object.isFrozen(argv) && argv.every((a) => typeof a === "string"));
});
