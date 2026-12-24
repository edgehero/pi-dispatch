import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKEND_NAMES, servesOf, SERVES } from "@edgehero/pi-dispatch/backends";
import { SERVES_TEXT, CUSTODY_TEXT, venueCustody } from "../src/read-model.mjs";
import { phases, noProgress } from "../src/console/kit.mjs";
import { runChat, runEndedProps, runDid } from "../src/console/panels/run.mjs";
import { runActs, runAttempt, runCouldRead, runLiveFacts, runLiveProgress, runRefused, runTranscriptState, runWorkspace } from "../src/console/panels/run-live.mjs";
import { pagePanels, renderPage, loadPageData } from "../src/console/pages.mjs";
import { withoutShellSearch } from "./helpers/shell-search.mjs";

const AT = Date.UTC(2026, 9, 28, 10);
const record = (extra = {}) => ({ jobId: "gh-pulse", outcome: "completed", reason: null, kind: "github", target: "acme/web#42", host: "mini1", backend: "local", flow: "fix", project: "web", startedAt: new Date(AT - 60_000).toISOString(), endedAt: new Date(AT).toISOString(), ...extra });
const view = (data, role = "operator") => ({ role, query: { id: "gh-pulse" }, readOnly: false, env: {}, now: AT, data });

test("phase chapters bound ticks and escape names; no-progress stripes have a text alternative", () => {
  const p = String(phases({ names: ["plan", "<build>", "test"], index: 1, done: 2, total: 4 }));
  assert.equal((p.match(/<i/g) ?? []).length, 4);
  assert.equal((p.match(/class="on"/g) ?? []).length, 2);
  assert.match(p, /is-done/);
  assert.match(p, /aria-current="step"/);
  assert.match(p, /&lt;build&gt;/);
  for (const total of [null, 0, 33, Infinity]) assert.doesNotMatch(String(phases({ names: ["one"], total, done: 1 })), /<i[ >]/);
  assert.match(String(noProgress()), /role="img" aria-label="The worker reports no progress/);
});

test("#739 running without stream and parked expired transcript use truthful location words", () => {
  const live = view({ run: { missing: true }, chat: { state: "active", mode: "live", jobState: "active" }, transcript: { exists: false }, inbox: { found: false } });
  assert.match(String(runTranscriptState(live)), /Waiting for the run/);
  const parked = view({ run: { record: record({ reason: "awaiting-input" }) }, chat: { state: "parked", mode: "reply" }, transcript: { exists: false } });
  const text = String(runChat(parked));
  assert.match(text, /Read the question on the forge: <a [^>]*>acme\/web#42<\/a>\. The live transcript is no longer kept\./);
  assert.doesNotMatch(text, /below|data-run-question/);
  const kept = String(runChat(view({ ...parked.data, transcript: { exists: true } })));
  assert.match(kept, /<div data-run-question><\/div>/);
  assert.doesNotMatch(kept, /agent question text/);
});

test("#739 cancelled before start collapses unused panels; saved sessions alone offer a fork", () => {
  const refused = view({ run: { record: record({ outcome: "policy", reason: "operator-cancel", budgetReserved: false, exitCode: null, tokens: null }) } });
  assert.match(String(runRefused(refused)), /<h2>Cancelled before it started<\/h2>.*Nothing was spent\. It never started, so there is no workspace to open\./s);
  for (const render of [runAttempt, runCouldRead, runWorkspace, runLiveProgress, runTranscriptState]) assert.equal(String(render(refused)), "");
  const fork = (session) => String(runChat(view({ run: { record: record({ session }) }, chat: { state: "finished", mode: "fork" } })));
  assert.match(fork({ resumed: false, reason: "promote-failed", bytes: 22 }), /no saved transcript to fork/);
  assert.doesNotMatch(fork(null), /data-copy/);
  assert.match(fork({ resumed: true, bytes: 2000 }), /data-copy/);
});

test("sandbox words come from every venue's declarations and credential custody; retained deadline is shown", () => {
  for (const backend of BACKEND_NAMES) {
    const out = String(runCouldRead(view({ run: { record: record({ backend }) } })));
    for (const key of SERVES) assert.ok(out.includes(SERVES_TEXT[key][servesOf(backend)[key]].replace(/'/g, "&#39;")), `${backend}: ${key}`);
    assert.ok(out.includes(CUSTODY_TEXT[venueCustody(backend)].replace(/'/g, "&#39;")), backend);
  }
  const kept = String(runWorkspace(view({ run: { record: record() }, sandboxCheck: { retained: true, until: AT + 60_000 } })));
  assert.match(kept, /until <time datetime="2026-10-28T10:01:00.000Z"/);
  assert.match(String(runWorkspace(view({ run: { record: record() }, sandboxCheck: { retained: false, why: "swept" } }))), /swept/);
});

test("a run whose machine lost it says that it waits, and only an operator is offered its cancel (#1422)", () => {
  const v = view({ run: { record: record({ outcome: "failed", reason: "container-detached", hostWait: "runtime-not-answering" }) }, chat: { state: "finished", jobState: "failed" } });
  assert.match(String(runHeadline(v)), /Waits for its machine/);
  assert.match(String(runHeadline(v)), /data-action="cancel-queued"/);
  for (const other of [{ ...v, role: "viewer" }, { ...v, readOnly: true }]) assert.doesNotMatch(String(runHeadline(other)), /data-action/);
  for (const jobState of ["active", "waiting"]) assert.doesNotMatch(String(runHeadline(view({ ...v.data, chat: { jobState } }))), /Waits for its machine|cancel-queued/);
  const ended = String(runHeadline(view({ run: { record: record({ outcome: "failed", reason: "container-detached" }) }, chat: { jobState: "failed" } })));
  assert.doesNotMatch(ended, /Waits for its machine|cancel-queued/);
});

test("title cancel guard, trigger numbering and turn budget use the shared state and record facts", () => {
  const v = view({ activeRun: { target: "acme/web#42", host: "mini1", maxTurns: 40 }, chat: { state: "active", jobState: "active", mode: "live" }, run: { missing: true } });
  assert.match(String(runActs(v)), /data-action="cancel-active"/);
  assert.doesNotMatch(String(runActs({ ...v, role: "viewer" })), /data-action/);
  assert.doesNotMatch(String(runActs({ ...v, readOnly: true })), /data-action/);
  const summary = String(runEndedProps(view({ run: { record: record({ triggerIndex: 0, triggerType: "comment", turns: 14, maxTurns: 40 }) } })));
  assert.match(summary, /row 1/);
  assert.match(summary, /14 of 40/);
});

test("run page has one fixed panel set and static transcript inside the page grid, with long cron IDs", async () => {
  const id = `repeat:${"long-trigger".repeat(10)}:1793181600000`;
  const data = { now: AT, run: { record: record({ jobId: id }) }, chat: { state: "finished", mode: "fork" }, transcript: { exists: false } };
  const ctx = { query: { id }, session: { name: "ops", role: "operator" }, data };
  const got = await renderPage("run", ctx);
  assert.doesNotMatch(String(got.html), /class="legacy"/);
  assert.match(String(got.html), /<span aria-current="page">Attempt repeat:/);
  assert.match(String(got.html), /<section id="p-transcript" data-panel>[\s\S]*?<\/section><details id="transcript"/);
  assert.match(String(got.html), /class="wf-cols wf-cols--task"/);
  const panels = await pagePanels("run", ctx);
  assert.ok(panels.some((p) => p.id === "p-headline"));
  assert.ok(panels.every((p) => !p.html.includes('id="transcript"')));
});

test("running facts are loaded without a record, or beside an earlier try's while the job works again, and no extra queue field is serialized", async () => {
  let called = 0;
  const fleet = { runById: async () => ({ missing: true }), runLiveFacts: async () => { called++; return { target: "acme/web#42", kind: "github", host: "mini1", maxTurns: 40 }; } };
  const data = await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT });
  assert.equal(called, 1);
  assert.equal(data.activeRun.maxTurns, 40);
  fleet.runById = async () => ({ record: record() });
  await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT });
  assert.equal(called, 1);
  fleet.jobStatus = async () => ({ found: true, state: "active" });
  assert.equal((await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT })).activeRun.host, "mini1", "only the job says which machine has it now");
});

test("the viewer page and panel stream render only the viewer card's panels and never private words or actions", async () => {
  const { RUN_VIEWER_PANELS } = await import("../src/console/pages.mjs");
  const progress = { v: 1, turn: 3, steps: 4, failed: 1, interrupted: 0, running: [{ tool: "bash", since: AT - 2000 }], recent: [], phase: { index: 0, done: 1, total: 3 }, phases: ["PRIVATE-PHASE-747"], note: "PRIVATE-NOTE-747", prior: null, startedAt: AT - 60_000, updatedAt: AT, ended: false, outcome: null };
  const data = { now: AT, run: { record: record({ session: { resumed: true }, secretsProfile: "PRIVATE-PROFILE-747", startedAt: new Date(AT - 180_000).toISOString(), endedAt: new Date(AT - 120_000).toISOString(), tokens: { input: 1, output: 2, total: 3, cost: 1 }, resources: { memPeak: 100 } }) }, progress, chat: { state: "active", mode: "live", jobState: "active" }, transcript: { exists: true }, inbox: { found: true, steer: true, state: "active", open: true, entries: [] } };
  const ctx = { query: { id: "gh-pulse" }, session: { name: "view", role: "viewer" }, data };
  const panels = await pagePanels("run", ctx);
  for (const panel of panels) if (!RUN_VIEWER_PANELS.includes(panel.id) && !["p-nav-parked", "p-headline"].includes(panel.id)) assert.equal(panel.html, "", panel.id);
  const payload = panels.map((p) => p.html).join("");
  assert.doesNotMatch(payload, /PRIVATE-PHASE|PRIVATE-NOTE|PRIVATE-PROFILE|data-action|data-copy|<form|<textarea|data-run-question|data-run-tail/);
  assert.match(payload, /Phase 1 of 1: 1 of 3 done/);
  const page = String((await renderPage("run", ctx)).html);
  assert.match(page, /Transcripts are shown to operators only/);
  assert.doesNotMatch(withoutShellSearch(page), /data-transcript data-job|PRIVATE-PHASE|PRIVATE-NOTE|PRIVATE-PROFILE|data-action|data-copy|<form|<textarea/);
});

test("a refusal keeps the static transcript outside swaps but its empty state panel hides the unused box", async () => {
  const { RUN_CSS } = await import("../src/console/run-css.mjs");
  const data = { now: AT, run: { record: record({ outcome: "policy", reason: "operator-cancel", budgetReserved: false, exitCode: null, tokens: null, dollars: null }) } };
  const ctx = { query: { id: "gh-pulse" }, session: { name: "ops", role: "operator" }, data };
  const panels = await pagePanels("run", ctx);
  assert.equal(panels.find((p) => p.id === "p-transcript").html, "");
  const page = String((await renderPage("run", ctx)).html);
  assert.match(page, /<section id="p-transcript" data-panel><\/section><details id="transcript"/);
  assert.match(RUN_CSS, /#p-transcript:empty \+ #transcript, #p-transcript:has\(\[data-tx-none\]\) \+ #transcript \{ display: none; \}/);
});

test("run outcome actions get a full wrapping row so a refused re-run explanation cannot widen a phone", async () => {
  const { RUN_CSS } = await import("../src/console/run-css.mjs");
  assert.match(RUN_CSS, /\.banner__act \{[^}]*grid-column: 1 \/ -1;[^}]*flex-wrap: wrap;/);
  assert.match(RUN_CSS, /\.banner__act \.card__sub \{ flex-basis: 100%; overflow-wrap: anywhere; \}/);
});

test("the table of a run's tool calls has its lines and its room in the card it stands in", async () => {
  const { RUN_CSS } = await import("../src/console/run-css.mjs");
  const progress = { turns: 2, steps: 3, failed: 0, interrupted: 0, toolMs: 9_000, longestStepMs: 4_000, phasesDeclared: 0, tools: { bash: 2, read: 1 } };
  const page = String((await renderPage("run", { query: { id: "gh-pulse" }, session: { name: "ops", role: "operator" }, data: { now: AT, run: { record: record({ progress }) } } })).html);
  assert.match(page, /<div class="wf-card run-did"><section id="p-wr-did"(?:(?!class="card")[^])*?<table class="grid"/, "the table stands in a card of the one layout");
  assert.match(RUN_CSS, /\n:is\(\.card, \.wf-card\) \.grid :is\(th, td\) \{ padding: 8px; border-bottom: 1px solid var\(--line\);/);
});

test("the parked question leads the main column while live steering stands after the transcript", async () => {
  const ctx = (mode) => ({ session: { role: "operator" }, query: { id: "gh-pulse" }, data: { now: AT, run: { record: record({ reason: mode === "reply" ? "awaiting-input" : null }) }, chat: { state: mode === "reply" ? "parked" : "active", mode, jobState: mode === "reply" ? "completed" : "active" }, transcript: { exists: true } } });
  const parked = String((await renderPage("run", ctx("reply"))).html);
  assert.match(parked, /class="wf-stack run-main"><section id="p-chat" data-panel>/);
  assert.equal((parked.match(/id="p-chat"/g) ?? []).length, 1);
  const live = String((await renderPage("run", ctx("live"))).html);
  assert.match(live, /class="wf-stack run-main"><section id="p-wr-outcome" data-panel>/);
  assert.ok(live.indexOf('id="p-chat"') > live.indexOf('id="transcript"'));
});


test("queued jobs claim no sandbox and an unread live venue is unknown rather than a legacy local run", () => {
  const data = { run: { missing: true }, activeRun: { target: "acme/web#42", host: null, backend: null }, chat: { state: "queued", jobState: "waiting" } };
  assert.equal(String(runCouldRead(view(data))), "");
  assert.match(String(runLiveFacts(view(data))), /<dt>Machine<\/dt><dd><span>none yet<\/span>/);
  const running = String(runLiveFacts(view({ ...data, chat: { state: "active", jobState: "active" } })));
  // Absent, not unread (issue #988): the job is at work and has published no venue yet. It said "could not yet be read".
  assert.match(running, /<dt>Venue<\/dt><dd><span>not published yet<\/span>/);
  assert.doesNotMatch(running, /could not/);
  assert.doesNotMatch(running, /local run from before|Kept on|Who holds the credentials/);
});

test("#1201: once the transcript is gone an operator's page lists the failed tool calls kept beside the record, escaped; a viewer's lists none", () => {
  const rec = { jobId: "gh-1201", outcome: "failed", host: "mini", startedAt: "2026-12-03T10:00:00.000Z", endedAt: "2026-12-03T10:05:00.000Z" };
  const toolLog = { failed: 12, calls: [{ tool: "bash", line: "npm test <b>x</b>", error: "FAIL\n<script>alert(1)</script>", at: Date.UTC(2026, 11, 3, 10, 4) }, { tool: "?", line: null, error: null, at: null }] };
  const view = (role, transcript) => ({ role, query: { id: "gh-1201" }, data: { run: { record: rec }, transcript, toolLog: role === "operator" ? toolLog : undefined } });
  // Issue #1360: an ended run's stand in What pi did, folded, whether its transcript is still there or not.
  const gone = String(runDid(view("operator", { exists: false })));
  assert.match(gone, /<b>Failed tool calls\.<\/b> Kept with the run after its transcript: the last 2 of 12\./);
  assert.match(gone, /<p class="tx__line">npm test &lt;b&gt;x&lt;\/b&gt;<\/p>/);
  assert.match(gone, /<pre>FAIL\n&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/pre>/);
  assert.match(gone, /Its error was not kept\./);
  assert.doesNotMatch(gone, /<script>/);
  assert.match(String(runDid(view("operator", { exists: true, ended: true }))), /the last 2 of 12\./);
  assert.doesNotMatch(String(runTranscriptState(view("operator", { exists: true, ended: true }))), /Failed tool calls/, "said once");
  assert.doesNotMatch(`${runDid(view("viewer", { exists: false }))}${runTranscriptState(view("viewer", { exists: false }))}`, /the last 2|npm test/);
  const unread = { role: "operator", query: { id: "gh-1201" }, data: { run: { record: rec }, transcript: { exists: false }, toolLog: { unreachable: true } } };
  assert.match(String(runDid(unread)), /Its failed tool calls could not be read\./);
  const none = { role: "operator", query: { id: "gh-1201" }, data: { run: { record: rec }, transcript: { exists: false }, toolLog: { absent: true } } };
  assert.doesNotMatch(String(runDid(none)), /Kept with the run|could not be read/i);
  // A run that asked keeps the page of a run at work, whose transcript line lists them once the stream is gone.
  const asked = view("operator", { exists: false });
  asked.data.run = { record: { ...rec, outcome: "completed", reason: "awaiting-input" } };
  assert.match(String(runTranscriptState(asked)), /Kept with the run after its transcript: the last 2 of 12\./);
  asked.data.transcript = { exists: true, ended: true };
  assert.doesNotMatch(String(runTranscriptState(asked)), /Failed tool calls/, "while the stream lives, the transcript says it");
});

test("#1201: the run page reads the tool log for an operator alone; a viewer's and an agent's page data never hold it", async () => {
  const asked = [];
  const fleet = { runById: async () => ({ record: record() }), toolLog: async (id) => { asked.push(id); return { failed: 1, calls: [{ tool: "bash", line: "npm test", error: "boom", at: AT }] }; } };
  const op = await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role: "operator" });
  assert.deepEqual(op.toolLog.calls.map((c) => c.line), ["npm test"]);
  assert.deepEqual(asked, ["gh-pulse"]);
  for (const role of ["viewer", "agent"]) {
    const data = await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role });
    assert.equal(Object.hasOwn(data, "toolLog"), false, role);
  }
  assert.equal(asked.length, 1, "never read for them at all");
  fleet.toolLog = async () => { throw new Error("down"); };
  assert.deepEqual((await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role: "operator" })).toolLog, { unreachable: true });
  fleet.toolLog = async () => ({ absent: true });
  assert.deepEqual((await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role: "operator" })).toolLog, { absent: true });
});

test("#1201: the Loaded card's Used line, an operator's: the skills read, the flow marked, none, not known, or not read", async () => {
  const { runLoaded, skillsUsedRow } = await import("../src/console/panels/run.mjs");
  const { dataUnread } = await import("../src/console/panels/common.mjs");
  const log = { failed: 0, calls: [], skills: [{ name: "fix", tier: "repository", count: 2 }, { name: "deploy", tier: "overlay", count: 1 }], skillsReported: true };
  assert.deepEqual(skillsUsedRow(log, "fix").value, [{ code: "fix" }, " from the repository", { b: " (its flow)" }, ", ", { code: "deploy" }, " from the host's overlay"]);
  assert.deepEqual([skillsUsedRow({ ...log, skills: [] }).value, skillsUsedRow({ ...log, skills: [] }).more], ["none", "the agent read no skill's file"]);
  assert.equal(skillsUsedRow({ ...log, skills: [], skillsReported: false }).value, "not known", "an image that says nothing");
  assert.equal(skillsUsedRow({ absent: true }).value, "not known");
  assert.equal(skillsUsedRow({ unreachable: true }).more, "which skills it used could not be read");
  assert.equal(skillsUsedRow(undefined), null, "a page that did not read it draws no line");
  const rec = record();
  const view = (role, toolLog) => ({ role, query: { id: rec.jobId }, data: { run: { record: rec }, toolLog } });
  assert.match(String(runLoaded(view("operator", log))), /Used<\/span><span class="ld-v"><span class="code">fix<\/span> from the repository/);
  assert.doesNotMatch(String(runLoaded(view("viewer", undefined))), />Used</, "a viewer's card keeps its counts");
  assert.doesNotMatch(String(runLoaded(view("viewer", log))), />Used<|test-plan|>fix</, "and draws no Used line even from data that held a log");
  const unread = { role: "operator", query: { id: rec.jobId }, page: "run", data: { run: { record: rec }, transcript: { exists: true }, toolLog: { unreachable: true } } };
  assert.equal(dataUnread(unread.data, "run", "operator"), true, "a Used line that says it could not read marks the page");
  assert.equal(dataUnread(unread.data, "run", "viewer"), false, "a viewer's page never read it");
});

test("#1201: the hub's load of an operator group reads the tool log, by the record; a viewer group's does not; a continued run draws none", async () => {
  const { skillsUsedRow } = await import("../src/console/panels/run.mjs");
  const { runTranscriptState } = await import("../src/console/panels/run-live.mjs");
  const asked = [];
  const rec = record();
  const fleet = { runById: async () => ({ record: rec }), toolLog: async (id, r) => { asked.push([id, r?.jobId ?? null]); return { failed: 1, calls: [{ tool: "bash", line: "npm test", error: "boom", at: AT }], skills: [], skillsReported: true }; } };
  const live = await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { readOnly: false, live: true });
  assert.equal(live.toolLog.calls.length, 1, "an operator group's live load, which names no role");
  assert.deepEqual(asked, [["gh-pulse", rec.jobId]], "read with the run's record");
  await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role: "viewer", readOnly: false, live: true });
  assert.equal(asked.length, 1, "a viewer group's live load never reads it");
  fleet.toolLog = async () => ({ continues: true });
  const continued = await loadPageData("run", { id: "gh-pulse" }, { fleet, now: () => AT }, { role: "operator" });
  assert.deepEqual(continued.toolLog, { continues: true });
  assert.equal(skillsUsedRow(continued.toolLog), null);
  assert.doesNotMatch(String(runTranscriptState({ role: "operator", query: { id: "gh-pulse" }, data: { ...continued, transcript: { exists: false } } })), /Failed tool calls|could not be read/);
});
