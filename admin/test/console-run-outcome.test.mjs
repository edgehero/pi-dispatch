import assert from "node:assert/strict";
import { mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { REASONS, SESSION_REASON_TEXT, PLAN_REASON_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { approvalConfigDigest } from "@edgehero/pi-dispatch/approval-policy";
import { CHAT_REFUSALS } from "@edgehero/pi-dispatch/chat-mode";
import { loadPageData, pagePanels, panelIds, renderPage } from "../src/console/pages.mjs";
import { refusedBeforeStart } from "../src/console/panels.mjs";
import { RUN_PATH_STATES, parkedAnswerCheckOf, rerunCheckOf, sandboxCheckOf } from "../src/console/run-api.mjs";
import { makeLiveHub } from "../src/console/live.mjs";
import { createFleetReader, fleetQueuesOn, readFleetQueues, RUN_FILE_UNREADABLE, RUN_MIRROR_UNREAD, RUN_PLACES, RUN_RECORD_UNREAD, targetKeyOf } from "../src/read-model.mjs";
import { runUnreadText, runUntoldText } from "../src/console/panels/run-live.mjs";
import { sandboxRetentionOf } from "../src/sandbox-verdict.mjs";
import { APPROVAL_POLICY_MOVED, parkedAnswerRefusalOf, RUN_GONE_AFTER_MS, RUN_GONE_ANSWER, RUN_LOST_ANSWER, RERUN_DATA_KEPT_MS, RERUN_DATA_KEPT_TEXT, RERUN_KEPT_SLACK_MS, rerunRefusalOf } from "../src/job-actions.mjs";
import { FORGE_JOB_RETENTION_MS, LOCAL_JOB_KEPT_FAILED_S } from "@edgehero/pi-dispatch/retention";
import { DOCS_ROOT } from "../src/words.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { runSaid } from "./helpers/run-said.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The run page leads with its outcome and offers only what can work (issue #710, PR 3; REQ-OPERATOR-CONSOLE-SCREENS (c),
// REQ-OPERATOR-CONSOLE-ACTIONS): the outcome banner first, the absent record said once, the panels a refused run never
// had drawn empty, the detail tokens with their catalog sentences, and the sandbox and re-run actions hidden with one
// line where they cannot work.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const iso = (ms) => new Date(ms).toISOString();
const DAY = 24 * 60 * 60 * 1000;

/** A run refused before it started: no tokens, no exit code, and the worker's word that it held no budget slot. */
const REFUSED = { jobId: "gh-r1", kind: "github", target: "acme/web#1", flow: "fix", outcome: "policy", reason: "model-unknown", why: "overlay-link", exitCode: null, tokens: null, budgetReserved: false, backend: "local", startedAt: iso(NOW - 60_000), endedAt: iso(NOW - 59_000) };
/** A completed run on the local venue. */
const COMPLETED = { jobId: "gh-c1", kind: "github", target: "acme/web#2", flow: "fix", outcome: "completed", reason: null, exitCode: 0, tokens: { input: 1, output: 1, total: 2, cost: 0.01 }, budgetReserved: true, backend: "local", startedAt: iso(NOW - 600_000), endedAt: iso(NOW - 300_000), session: { resumed: false, reason: "absent", bytes: 10 }, plan: { outcome: "refused", reason: "plan-stale", planId: null, clamped: false } };

const ctxOf = (role, data, id, readOnly = false) => ({ query: { id }, session: { name: role, role }, data: { now: NOW, env: {}, ...data }, readOnly });
const panelsOf = async (role, data, id) => pagePanels("run", ctxOf(role, data, id));
const joined = (panels) => panels.map((p) => p.html).join("");
const count = (text, needle) => text.split(needle).length - 1;

test("the viewer disclosure precedes the outcome and Workspace, then the run's progress", () => {
  // Issue #917: the Question card sits right under the outcome, which stays the run's own; it draws nothing for a run that
  // touched no question.
  const order = (ids) => panelIds("run").filter((id) => ids.includes(id));
  assert.deepEqual(order(["p-wrl-progress", "p-workspace", "p-question", "p-wrl-state", "p-viewer"]), ["p-viewer", "p-wrl-state", "p-question", "p-wrl-progress", "p-workspace"]);
  // Issue #1713: an open question stands over everything the run did; a settled one is behind its line (`p-wrnc-question`).
  assert.deepEqual(order(["p-wr-did", "p-workspace", "p-question", "p-wr-outcome", "p-viewer"]).slice(0, 3), ["p-viewer", "p-question", "p-wr-outcome"]);
});

test("a refused run: the banner says the outcome word, the catalog's sentence for its why, the next step and the docs link; Progress and Chat draw nothing", async () => {
  const chat = { found: false, jobState: null, state: "finished", mode: "fork", says: null };
  for (const role of ["operator", "viewer"]) {
    const panels = await panelsOf(role, { run: { record: REFUSED, source: "local" }, chat, progress: { absent: true }, transcript: { exists: false } }, REFUSED.jobId);
    const banner = panels.find((p) => p.id === "p-wrl-refused").html;
    assert.match(banner, /<h2>Why it was refused<\/h2>/, role);
    assert.match(panels.find((p) => p.id === "p-headline").html, /badge tone-refused[\s\S]*Refused/, role);
    // `why` picks the catalog's variant (the comment the worker posted), escaped by the template.
    const variant = (await import("@edgehero/pi-dispatch/reason-catalog")).explainReason("model-unknown", { why: "overlay-link" }).sentence;
    assert.notEqual(variant, REASONS["model-unknown"].sentence, "the fixture's why has a variant");
    assert.ok(banner.includes(variant.split("`")[0].replace(/'/g, "&#39;")), `${role}: the why variant`);
    assert.ok(banner.includes("<b>What to do:</b>"), role);
    assert.ok(banner.includes(`href="${DOCS_ROOT}docs/reasons.md#model-unknown" rel="noreferrer noopener" target="_blank"`), `${role}: the docs link`);
    const byId = Object.fromEntries(panels.map((p) => [p.id, p.html]));
    assert.equal(byId["p-wrl-progress"], "", `${role}: no progress for a run that never started`);
    assert.equal(byId["p-chat"], "", `${role}: no chat either`);
    assert.notEqual(byId["p-wrl-facts"], "", "what the record holds stays");
  }
  assert.equal(refusedBeforeStart(REFUSED), true);
  assert.equal(refusedBeforeStart({ ...REFUSED, budgetReserved: true }), false, "a refusal that kept its slot is not one the fold can tell from a spend");
  assert.equal(refusedBeforeStart({ ...REFUSED, outcome: "failed" }), false, "a failure may be retried under the same id");
  // The page has no transcript section for it either, and the banner comes before every other section.
  const page = (await renderPage("run", ctxOf("operator", { run: { record: REFUSED, source: "local" }, chat, transcript: { exists: false } }, REFUSED.jobId))).html;
  assert.match(String(page), /id="p-transcript" data-panel><\/section>/, "unused transcript state is empty; the static box is hidden");
  assert.ok(String(page).indexOf('id="p-wrl-refused"') < String(page).indexOf('id="p-wrl-progress"'));
});

test("a run with no record says why ONCE: not a run id, unknown, queued, running; the record panels are empty", async () => {
  const cases = [
    ["bad id", { run: { invalid: "x" } }, "That is not a run id"],
    ["unknown", { run: { missing: true }, chat: { found: false, jobState: null, state: "unknown", mode: null, says: CHAT_REFUSALS.unknown }, progress: { absent: true }, transcript: { exists: false } }, "It is not in this host&#39;s history or the fleet&#39;s run mirror, and no queue holds it."],
    ["queued", { run: { missing: true }, chat: { found: true, jobState: "waiting", state: "queued", mode: null, says: CHAT_REFUSALS.queued }, progress: { absent: true }, transcript: { exists: false } }, "It has not started yet. Its transcript attaches here once it runs, and its record is written when it ends."],
    ["running", { run: { missing: true }, chat: { found: true, jobState: "active", state: "active", mode: "live", says: null, activeJobId: "gh-x" }, progress: { absent: true }, transcript: { exists: true } }, "are written when it ends."],
  ];
  for (const [name, data, sentence] of cases) {
    for (const role of ["operator", "viewer"]) {
      const panels = await panelsOf(role, data, "gh-x");
      const text = joined(panels);
      // A run at work needs no such line: its progress leads, and the side says what is still to be written.
      if (name !== "running") assert.ok(panels.find((p) => p.id === "p-wrl-state").html.includes(sentence), `${name} ${role}: the state line says it`);
      else assert.deepEqual([panels.find((p) => p.id === "p-wrl-state").html, /<h2>Progress<\/h2>/.test(text)], ["", true]);
      assert.equal(count(text, sentence), name === "running" ? 0 : 1, `${name} ${role}: once`);
      for (const id of ["p-wr-outcome", "p-wr-props", "p-wr-could", "p-wrl-refused", "p-wrl-journey"]) assert.equal(panels.find((p) => p.id === id).html, "", `${name} ${role}: ${id} is empty`);
      assert.ok(!text.includes("Reload to check again"), `${name}: transcript attachment needs no reload`);
      assert.ok(!/No live progress/.test(text) || name === "running", `${name}: the Progress panel does not say it again`);
    }
  }
  // A queued job draws no transcript section (review: its "not started yet" said the banner's sentence again), nor does
  // an unknown one; a running job does. The whole page says "not started" once.
  const pageOf = async (data) => String((await renderPage("run", ctxOf("operator", data, "gh-x"))).html);
  const queued = await pageOf(cases[2][1]);
  assert.ok(queued.includes('id="transcript"'), "queued jobs keep a waiting transcript box for late attachment");
  assert.ok((await pageOf(cases[3][1])).includes('id="transcript"'));
  assert.equal(count(queued, cases[2][2]), 1, "the full banner explanation appears once");
  assert.ok(queued.includes("Its transcript attaches here once it runs"));
  // ...unless its stream exists or could not be read, which the section then says.
  assert.ok((await pageOf({ ...cases[2][1], transcript: { unreachable: true, exists: false } })).includes('id="transcript"'));
  // The tone: a job that exists and has not ended, and one the page cannot show, are said without an outcome's word or colour.
  for (const [name, data] of cases) assert.doesNotMatch(joined(await panelsOf("viewer", data, "gh-x")), /tone-(?:failed|refused|ok|ready)/, name);
});

test("a record that could not be read is said so on the banner, which sentence for which read, for both roles, and never that no such run is known", async () => {
  const base = { jobStatus: async () => ({ found: false, state: null, continuesAs: null, queuedAs: null }), transcriptMeta: async () => ({ exists: false }), progress: async () => ({ absent: true }), runsPage: async () => ({ runs: [], next: null, mirror: "ok" }) };
  const cases = [
    [RUN_FILE_UNREADABLE, async () => ({ unreadable: RUN_FILE_UNREADABLE })],
    [RUN_MIRROR_UNREAD, async () => ({ unreadable: RUN_MIRROR_UNREAD })],
    [RUN_RECORD_UNREAD, async () => { throw new Error("ECONNRESET"); }],
  ];
  assert.equal(runUnreadText(RUN_MIRROR_UNREAD), "The fleet's run mirror could not be read, so this page cannot say what the run did. Reload to try again.");
  for (const [why, runById] of cases) {
    for (const role of ["operator", "viewer"]) {
      const session = { name: "u", role };
      const data = await loadPageData("run", { id: "gh-1" }, { fleet: { ...base, runById } }, session);
      const got = await renderPage("run", { query: { id: "gh-1" }, session, data, readOnly: false, theme: null });
      const html = String(got.html);
      const outcome = html.match(/<section id="p-wrl-state"[\s\S]*?<\/section>/)?.[0] ?? "";
      assert.ok(outcome.includes(runUnreadText(why).replace(/'/g, "&#39;")), `${role}, ${why}: ${outcome.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")}`);
      assert.ok(!/No run with (that|this) id/.test(html), `${role}, ${why}: says no such run`);
      assert.equal(got.status, 503, `${role}, ${why}: a page that cannot say whether the run exists`);
    }
  }
});

test("a run with no record says what it could not read whenever a place is unread: a record read that gave no answer is unread, and only a record both sides said they do not hold, with every place read, is no such run (#737)", async () => {
  const read = { chat: { found: false, jobState: null, state: "unknown", mode: null, says: CHAT_REFUSALS.unknown }, transcript: { exists: false }, progress: { absent: true } };
  const banner = async (data) => (await panelsOf("viewer", data, "gh-x")).find((p) => p.id === "p-wrl-state").html;
  for (const run of [null, {}, { unreadable: 7 }]) {
    const html = await banner({ ...read, run });
    assert.ok(html.includes(runUnreadText(RUN_RECORD_UNREAD).replace(/'/g, "&#39;")), `${JSON.stringify(run)}: ${html}`);
    assert.ok(!/No run with that id/.test(html), `${JSON.stringify(run)}: never no such run`);
  }
  for (const [what, over, unread] of [
    ["the queues not all read", { chat: { unreachable: true } }, [RUN_PLACES.queues]],
    ["the transcript and the progress unread", { transcript: { unreachable: true, exists: false }, progress: { unreachable: true } }, [RUN_PLACES.transcript, RUN_PLACES.progress]],
  ]) {
    const html = await banner({ ...read, run: { missing: true }, ...over });
    assert.ok(html.includes(runUntoldText(unread).replace(/'/g, "&#39;")), `${what}: ${html}`);
  }
  assert.match(await banner({ ...read, run: { missing: true } }), /<h2>No run with that id<\/h2>/);
});

test("a completed run: its word in the success tone, no reason sentence repeated, and the detail tokens with their catalog sentences", async () => {
  const panels = await panelsOf("operator", { run: { record: COMPLETED, source: "local" } }, COMPLETED.jobId);
  // Issue #1360: its word and mark in the head, and an Outcome that says how it ended and no reason there is none for.
  assert.match(panels.find((p) => p.id === "p-headline").html, /mk--ready[\s\S]*completed in 5m/i);
  assert.match(panels.find((p) => p.id === "p-wr-outcome").html, /<h2>Outcome<\/h2><span class="wf-card__sub">Completed: finished in 5m/);
  assert.doesNotMatch(joined(panels), /names no reason/);
  const session = panels.find((p) => p.id === "p-wr-props").html;
  const plain = (t) => t.replace(/`/g, "").replace(/'/g, "&#39;");
  assert.ok(session.includes(`fresh: ${plain(SESSION_REASON_TEXT.absent.sentence)}`), "fresh (absent) with its sentence");
  assert.ok(session.includes(`refused: ${plain(PLAN_REASON_TEXT["plan-stale"].sentence)}`), "the plan reason with its sentence");
  // A token the catalog does not know is kept raw, and says so.
  const odd = await panelsOf("operator", { run: { record: { ...COMPLETED, session: { resumed: false, reason: "newer-token" }, outcome: "failed", reason: "brand-new-reason" }, source: "local" } }, COMPLETED.jobId);
  assert.ok(odd.find((p) => p.id === "p-wr-props").html.includes("fresh: no explanation yet"));
  assert.match(odd.find((p) => p.id === "p-headline").html, /mk--fix[\s\S]*failed in 5m/i);
  assert.match(odd.find((p) => p.id === "p-wr-outcome").html, /Failed: finished in 5m[\s\S]*brand-new-reason, no explanation yet/);
});

test("a parked run: the banner's next step offers the console only where the Chat panel takes the answer (review)", async () => {
  const PARKED = { ...COMPLETED, jobId: "gh-p9", reason: "awaiting-input" };
  const reply = { found: true, jobState: "completed", state: "finished", mode: "reply", says: null };
  const read = async (data, role = "operator") => Object.fromEntries((await panelsOf(role, { run: { record: PARKED, source: "local" }, ...data }, PARKED.jobId)).map((p) => [p.id, p.html]));
  // The answer can be taken here: its form is on the page, and nothing sends the person elsewhere.
  for (const chatAnswer of [{ ok: true }, { unreachable: true }, undefined]) {
    const page = await read({ chat: reply, chatAnswer });
    assert.match(page["p-chat"], /data-action="parked-answer"/, JSON.stringify(chatAnswer));
    assert.doesNotMatch(Object.values(page).join(""), /cannot take the answer/);
  }
  // The planner refuses it here (the queue no longer holds the job's data): the Chat panel says so, and nothing offers the console.
  const gone = { refusal: "the queue no longer holds gh-p9's data (a forge job's data is kept 31 days)" };
  const refused = await read({ chat: reply, chatAnswer: gone });
  assert.ok(Object.values(refused).join("").includes("cannot be answered here"));
  assert.doesNotMatch(Object.values(refused).join(""), /data-action="parked-answer"|answer from the console/);
  // A run no longer waiting for a reply (a later run took the answer): no form either.
  assert.doesNotMatch(Object.values(await read({ chat: { ...reply, mode: "fork" } })).join(""), /data-action="parked-answer"/);
  // A viewer is told that it asks a person, and nothing of which console may take the answer.
  const viewer = await read({ chat: reply, chatAnswer: gone }, "viewer");
  assert.match(cardText(`${viewer["p-wrl-state"]}${viewer["p-chat"]}`), /A person decides this\. Only an operator sees the rest\./);
  assert.ok(!Object.values(viewer).join("").includes("31 days"));
});

test("SECURITY: what the page says of a run is the same for a viewer and an operator but the ways to act, and never carries a job's free-text failedReason", async () => {
  const data = { run: { record: { ...REFUSED, failedReason: "FREE-TEXT <b>secret</b>" }, source: "local" } };
  const of = (role, record = data.run.record) => runSaid({ data: { now: NOW, ...data, run: { record, source: "local" } }, role, now: NOW, query: { id: REFUSED.jobId } });
  const op = of("operator"), viewer = of("viewer");
  for (const text of [REASONS["model-unknown"].next.split("`")[0].replace(/'/g, "&#39;"), "The rule that said no", "Nothing was spent."]) assert.ok(op.includes(text) && viewer.includes(text), text);
  assert.doesNotMatch(viewer, /<form|data-action|data-copy|class="btn/);
  assert.ok(!op.includes("FREE-TEXT"));
  // An unknown token is cut, and escaped.
  const hostile = of("viewer", { ...REFUSED, reason: `<script>${"x".repeat(200)}` });
  assert.ok(!hostile.includes("<script>") && !hostile.includes("&lt;script&gt;"), "a free-text reason is shown to nobody");
  // An outcome word this console does not know is cut the same, at 64 code points (an astral one counts once), and escaped.
  const word = `\u{1F600}${"y".repeat(100)}`;
  const outcome = of("viewer", { ...REFUSED, outcome: `<i>${word}`, reason: null });
  assert.ok(!outcome.includes("<i>") && outcome.includes(`&lt;i&gt;\u{1F600}${"y".repeat(60)}…`) && !outcome.includes("y".repeat(61)), "61 code points of the word after the 3 of <i>, then the ellipsis");
  assert.match(of("viewer", { ...REFUSED, outcome: "rebooted", reason: null }), /Rebooted/, "a short unknown word whole");
  // The viewer sees no action at all.
  const panels = await panelsOf("viewer", { run: { record: COMPLETED, source: "local" } }, COMPLETED.jobId);
  assert.ok(!joined(panels).includes("Actions") && !joined(panels).includes("data-action"));
});

// ---- the actions ---------------------------------------------------------------------------------------------------------

const summaryOf = async (record, data = {}, { role = "operator", readOnly = false } = {}) => (await pagePanels("run", ctxOf(role, { run: { record, source: "local" }, ...data }, record.jobId, readOnly))).find((p) => p.id === "p-actions").html.replace(/<\/?span[^>]*>/g, "");
const workspaceOf = async (record, data = {}, { role = "operator", readOnly = false } = {}) => (await pagePanels("run", ctxOf(role, { run: { record, source: "local" }, ...data }, record.jobId, readOnly))).find((p) => p.id === "p-workspace").html.replace(/<\/?span[^>]*>/g, "");

test("the sandbox action: hidden with a reason for a venue with no shell, a run refused before it started, and a manifest this host refuses; kept otherwise", async () => {
  const cmd = (id) => `<code>pi-dispatch sandbox ${id}</code>`;
  assert.ok((await workspaceOf(COMPLETED)).includes(cmd(COMPLETED.jobId)), "no check read: the selectable command still lets its host decide");
  const os = await workspaceOf({ ...COMPLETED, backend: "openshell" });
  assert.ok(!os.includes("pi-dispatch sandbox") && os.includes("Its openshell venue cannot reopen a sandbox.") && os.includes("fromRun=gh-c1"));
  const refused = await workspaceOf(REFUSED, { sandboxCheck: { retained: true, why: null } });
  assert.equal(refused, "", "its cause says there is no workspace to open");
  const by = async (check) => workspaceOf(COMPLETED, { sandboxCheck: check });
  for (const why of ["swept", "workspace-gone", "past-window"]) {
    const noLongerOpen = await by({ retained: false, why });
    assert.ok(noLongerOpen.includes("fromRun=gh-c1") && noLongerOpen.includes("Prepare from this run"), why);
    assert.ok(!noLongerOpen.includes("pi-dispatch sandbox"), `${why}: no impossible open is offered`);
  }
  assert.ok((await by({ retained: false, why: "retention-off", reason: "retention off" })).includes("Workspace retention is off on its host."));
  for (const keep of [{ retained: true, why: null }, { elsewhere: true }, { unreachable: true }, { retained: false, why: "policy-unreadable", reason: "x" }]) assert.ok((await by(keep)).includes(cmd(COMPLETED.jobId)), JSON.stringify(keep));
});

test("the re-run action: the form only where rerunRefusalOf (the planner's first step) does not refuse; the reason in its place", async () => {
  const form = 'data-action="rerun"';
  assert.ok((await summaryOf(COMPLETED, { rerunCheck: { ok: true } })).includes(form));
  const cmd = "gh-c1 ran the command /triage, and a /command run is not re-run from the console; it runs from its reviewed trigger";
  const refused = await summaryOf(COMPLETED, { rerunCheck: { refusal: cmd } });
  assert.ok(!refused.includes(form) && refused.includes(`<b>Not offered for a re-run</b><p>${cmd}.</p>`));
  // No check (or an unreadable one): the record alone, which can only infer the data gone past its kind's retention.
  const old = { ...COMPLETED, endedAt: iso(NOW - RERUN_DATA_KEPT_MS.forge - RERUN_KEPT_SLACK_MS - 1000) };
  for (const check of [null, { unreachable: true }]) {
    assert.ok((await summaryOf(old, { rerunCheck: check })).includes("The queue no longer holds gh-c1&#39;s data (a forge job&#39;s data is kept 31 days)"), JSON.stringify(check));
    assert.ok((await summaryOf(COMPLETED, { rerunCheck: check })).includes(form), "within the window: the form");
  }
  // A read-only console or a viewer: neither the form nor the sentence.
  for (const opts of [{ readOnly: true }, { role: "viewer" }]) assert.ok(!(await summaryOf(COMPLETED, { rerunCheck: { refusal: cmd } }, opts)).includes("re-run"), JSON.stringify(opts));
});

test("a run of a task pi-dispatch keeps itself offers no re-run and no workspace: Open its task, on the page as from the planner", async () => {
  const own = { ...COMPLETED, jobId: "folder-task-ops-15-2", kind: "local", target: "local:ops#15", flow: "tidy" };
  for (const record of [own, { ...own, outcome: "failed", reason: "timeout", exitCode: 1 }]) {
    const actions = await summaryOf(record, { rerunCheck: { ok: true } });
    assert.ok(!/data-action="rerun"|Not offered for a re-run/.test(actions) && actions.includes('href="/tasks/local%3Aops%2315"') && actions.includes("Open its task"), actions);
    const workspace = await workspaceOf(record, { sandboxCheck: { retained: true, why: null } });
    assert.ok(!/pi-dispatch sandbox|fromRun=|pi-dispatch-open/.test(workspace) && workspace.includes("What it changed waits on its task") && !workspace.includes("retention") && workspace.includes("Open its task"), workspace);
    const banner = (await panelsOf("operator", { run: { record, source: "local" } }, record.jobId)).find((p) => p.id === "p-wr-outcome").html;
    assert.ok(!banner.includes("Try it in its workspace"), "nor a button to one");
  }
  for (const data of [undefined, { kind: "local", folderTask: { item: "local:ops#15", n: 2 } }]) assert.match(rerunRefusalOf(own, NOW, data), /^folder-task-ops-15-2 is a run of ops-15: run it again on that task/);
  assert.equal(rerunRefusalOf({ ...own, jobId: "local-1", target: "/srv/site" }, NOW, undefined), null);
});

test("rerunRefusalOf, table-driven: each cheap refusal, the record-only inference with its slack, and what it leaves to the planner", () => {
  const rec = (over = {}) => ({ jobId: "gh-1", kind: "github", endedAt: iso(NOW - DAY), ...over });
  const forge = { kind: "github", repo: "o/r", target: { type: "issue", number: 1 }, flow: "fix" };
  const rows = [
    ["a bad id", rec({ jobId: "gh <x>" }), forge, "a run id is letters, digits and . _ : -, at most 200 characters"],
    ["data gone (forge)", rec(), null, "the queue no longer holds gh-1's data (a forge job's data is kept 31 days), and the run record cannot rebuild it, so it cannot be re-run from here"],
    ["data gone (local)", rec({ jobId: "local-ab", kind: "local" }), null, "the queue no longer holds local-ab's data (a local job's data is kept 24 hours after it completes and 7 days after it fails), and the run record cannot rebuild it, so it cannot be re-run from here"],
    ["a /command", rec(), { ...forge, flow: undefined, command: "triage" }, "gh-1 ran the command /triage, and a /command run is not re-run from the console; it runs from its reviewed trigger"],
    ["a comment while its automation was off", rec({ outcome: "policy", reason: "automation-off" }), { ...forge, parkedReply: true }, "gh-1 is a comment that came while its automation was switched off, and nothing waited for it; comment again once the automation is on"],
    ["a parked answer", rec(), { ...forge, parkedReply: true }, "gh-1 answered a parked run; answer the parked run again from the parked inbox instead of re-running the answer"],
    ["an unsupported kind", rec({ kind: null }), { kind: "jira" }, "gh-1 is a jira run, which the console cannot re-run"],
    ["a forge run the planner judges", rec(), forge, null],
    ["a local run the planner judges", rec({ jobId: "local-ab", kind: "local" }), { kind: "local", folder: "/x", flow: "f" }, null],
    ["a cron run, rebuilt from its trigger", rec({ jobId: "repeat:nightly:1760500000000", kind: "local" }), null, null],
    ["unread data within the window", rec({ endedAt: iso(NOW - RERUN_DATA_KEPT_MS.forge) }), undefined, null],
    ["unread data within the slack", rec({ endedAt: iso(NOW - RERUN_DATA_KEPT_MS.forge - RERUN_KEPT_SLACK_MS) }), undefined, null],
    ["unread data past it", rec({ endedAt: iso(NOW - RERUN_DATA_KEPT_MS.forge - RERUN_KEPT_SLACK_MS - 1) }), undefined, "the queue no longer holds gh-1's data (a forge job's data is kept 31 days), and the run record cannot rebuild it, so it cannot be re-run from here"],
    ["unread local data past 7 days and the slack", rec({ jobId: "local-ab", kind: "local", endedAt: iso(NOW - RERUN_DATA_KEPT_MS.local - RERUN_KEPT_SLACK_MS - 1) }), undefined, "the queue no longer holds local-ab's data (a local job's data is kept 24 hours after it completes and 7 days after it fails), and the run record cannot rebuild it, so it cannot be re-run from here"],
    // Each window's own edge from inside (review round 1), in LITERAL days so a shortened constant cannot move the
    // fixture with it: a local record within 7 days and a day, and a forge one past that but within 31 days and a day,
    // both offered. Shortening either window refuses one of them.
    ["unread local data within 7 days and a day", rec({ jobId: "local-ab", kind: "local", endedAt: iso(NOW - 8 * DAY) }), undefined, null],
    ["unread forge data past the local window, within 31 days and a day", rec({ endedAt: iso(NOW - 32 * DAY) }), undefined, null],
    // A recovery job (`recoveryOf`) is kept 31 days whatever its kind (recovery-queue.mjs), so a local one is judged by that.
    ["unread local recovery data past 7 days, within 31", rec({ jobId: "local-ab.r1", kind: "local", recoveryOf: "local-ab", endedAt: iso(NOW - 20 * DAY) }), undefined, null],
    ["unread local recovery data within 31 days and a day", rec({ jobId: "local-ab.r1", kind: "local", recoveryOf: "local-ab", endedAt: iso(NOW - 32 * DAY) }), undefined, null],
    ["unread local recovery data past it", rec({ jobId: "local-ab.r1", kind: "local", recoveryOf: "local-ab", endedAt: iso(NOW - RERUN_DATA_KEPT_MS.recovery - RERUN_KEPT_SLACK_MS - 1) }), undefined, "the queue no longer holds local-ab.r1's data (a recovery job's data is kept 31 days), and the run record cannot rebuild it, so it cannot be re-run from here"],
    ["recovery data gone", rec({ jobId: "gh-1.r2", recoveryOf: "gh-1" }), null, "the queue no longer holds gh-1.r2's data (a recovery job's data is kept 31 days), and the run record cannot rebuild it, so it cannot be re-run from here"],
    ["unread data, an unreadable end", rec({ endedAt: "not a date" }), undefined, null],
    ["unread data, a kind with no window", rec({ kind: null, endedAt: iso(NOW - 400 * DAY) }), undefined, null],
    ["unread data never refuses a /command or a parked answer", rec(), undefined, null],
  ];
  for (const [name, record, data, want] of rows) assert.equal(rerunRefusalOf(record, NOW, data), want, name);
});

test("the re-run windows and the sentences that state them are the queue's own retention values, pinned at today's (issue #761)", () => {
  // Derived: the windows ARE the queue's values, so a changed retention cannot leave the console judging by the old one.
  assert.deepEqual(RERUN_DATA_KEPT_MS, { local: LOCAL_JOB_KEPT_FAILED_S * 1000, forge: FORGE_JOB_RETENTION_MS, recovery: FORGE_JOB_RETENTION_MS });
  // Pinned in literal days and words: a changed retention fails here on purpose, so its sentences are read again.
  assert.deepEqual(RERUN_DATA_KEPT_MS, { local: 7 * DAY, forge: 31 * DAY, recovery: 31 * DAY });
  assert.deepEqual(RERUN_DATA_KEPT_TEXT, {
    local: "a local job's data is kept 24 hours after it completes and 7 days after it fails",
    forge: "a forge job's data is kept 31 days",
    recovery: "a recovery job's data is kept 31 days",
  });
  assert.ok(Object.isFrozen(RERUN_DATA_KEPT_MS) && Object.isFrozen(RERUN_DATA_KEPT_TEXT));
  // The parked reply's refusal states the forge one in the same words.
  assert.deepEqual(parkedAnswerRefusalOf({ jobId: "gh-1", data: null }), { refusal: "the queue no longer holds gh-1's data (a forge job's data is kept 31 days), so the reply cannot be built; answer on the forge instead" });
});

// Issue #1144: an approval typed into the console for a gated GitLab merge request a label matched. Its job carries
// `matched.type: "label"` (the receiver's `routeMergeRequest`) while its rule's `on.type` is `pull_request`, and the reply
// was refused as a trigger that no longer declares resumable gates. Each forge's pull request match as its receiver
// writes it, against the same unchanged triggers file.
test("an approval reply for a gated, label-matched GitLab merge request is built from its unchanged trigger, as GitHub's and Forgejo's are (issue #1144)", () => {
  const dir = tempDir("pd-1144-approval-");
  for (const [what, kind, on, matched] of [
    ["GitLab, matched by label", "gitlab", { type: "pull_request", action: ["update"], any: ["pi:ask"] }, { index: 0, type: "label", label: "pi:ask" }],
    ["GitHub", "github", { type: "pull_request", action: ["labeled"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "labeled" }],
    ["Forgejo", "forgejo", { type: "pull_request", action: ["label_updated"], any: ["pi:ask"] }, { index: 0, type: "pull_request", action: "label_updated" }],
  ]) {
    const triggersPath = join(dir, `${kind}.json`);
    const run = { kind, flow: "plan", resume: true, gates: ["deploy:staging"] };
    writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on, run }] }));
    const data = { ...run, repo: "group/proj", target: { type: "pull_request", number: 12 }, trigger: { matched } };
    const said = parkedAnswerRefusalOf({ jobId: `${kind}-1`, data, triggersPath, approval: true });
    assert.equal(said.refusal, undefined, `${what}: ${said.refusal}`);
    assert.deepEqual([said.kind, said.approval, said.rule?.index], [kind, true, 0], what);
  }
});

// Issue #1357: the worker binds a decision to the policy its request was asked under (`approval-policy-changed`), so a console
// that still drew Approve offered today's amount for yesterday's request, and the worker refused it.
test("an approval whose trigger changed its gates, deadline, raise or cap, or whose place another trigger took, is refused here as the worker refuses it (issue #1357)", () => {
  const dir = tempDir("pd-1357-policy-");
  const triggersPath = join(dir, "triggers.json");
  const on = { type: "label", any: ["pi:frontend"] };
  const asked = { kind: "github", flow: "fix", resume: true, gates: ["budget-raise"], gateTimeout: 7, maxCostUsd: 5, gateBudgetRaiseUsd: 8 };
  const data = { ...asked, repo: "acme/web", target: { type: "issue", number: 415 }, trigger: { matched: { index: 0, type: "label", label: "pi:frontend" } } };
  const said = (run, rest = {}) => { writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on, run: { ...asked, ...run } }] })); return parkedAnswerRefusalOf({ jobId: "gh-7b21", data: { ...data, ...rest }, triggersPath, approval: true }); };
  assert.equal(said({}).refusal, undefined, "as it was asked");
  assert.equal(said({ flow: "other", model: "anthropic/claude-x" }).refusal, undefined, "what else a trigger says is no part of the policy");
  for (const [what, run] of [["raise", { gateBudgetRaiseUsd: 20 }], ["deadline", { gateTimeout: undefined }], ["cap", { maxCostUsd: 6 }], ["gates", { gates: ["budget-raise", "deploy:staging"] }]]) {
    assert.equal(said(run).refusal, APPROVAL_POLICY_MOVED, what);
  }
  assert.match(APPROVAL_POLICY_MOVED, /approval-policy-changed.*nothing was queued$/);
});

test("the fleet reader's parkedAnswerCheck says the request's own amounts, refuses one whose policy moved, and answers a gated run's question as a question (issue #1357)", async () => {
  const dir = tempDir("pd-1357-check-");
  const triggersPath = join(dir, "triggers.json");
  const write = (raise) => writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: raise } }] }));
  const data = { kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, flow: "fix", resume: true, gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: 8, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } };
  const reader = readerOn({ jobs: { "gh-7b21": data }, paths: { triggersPath } });
  const record = (reason) => ({ jobId: "gh-7b21", kind: "github", target: "acme/web#415", reason, endedAt: iso(NOW) });
  write(8);
  assert.deepEqual(await reader.parkedAnswerCheck("gh-7b21", { approval: true }), { ok: true, limitMicros: 5_000_000, raiseMicros: 8_000_000 });
  write(20);
  assert.deepEqual(await reader.parkedAnswerCheck("gh-7b21", { approval: true }), { refusal: APPROVAL_POLICY_MOVED }, "never today's $20 for a request asked at $8");
  // The same run's question is answered through the comment trigger, whatever its gates say now.
  assert.deepEqual(await parkedAnswerCheckOf(reader, "gh-7b21", record("awaiting-input"), { now: () => NOW }), { ok: true, limitMicros: 5_000_000 });
  assert.deepEqual(await parkedAnswerCheckOf(readerOn({ jobs: { "gh-7b21": data }, paths: { triggersPath } }), "gh-7b21", record("awaiting-approval"), { now: () => NOW }), { refusal: APPROVAL_POLICY_MOVED });
});

test("the fleet reader's parkedAnswerCheck judges an approval by its own request first: one its trigger left behind names the request a person ends, also where its job is gone (issue #1357)", async () => {
  const dir = tempDir("pd-1357-ends-");
  const triggersPath = join(dir, "triggers.json");
  const policy = { gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: 8 };
  const write = (run) => writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...run } }] }));
  const job = { kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, flow: "fix", resume: true, ...policy, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } };
  const requestId = "7b".repeat(32);
  let request = { version: 1, requestId, runId: "gh-7b21", kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, action: "budget-raise", toolCallId: "call-1", configDigest: approvalConfigDigest(policy), sessionKey: "s", host: "host-1", createdAt: NOW, state: "pending", identity: "x", resumeJob: job };
  let down = false;
  const redis = { on() {}, disconnect() {}, quit: async () => {}, eval: async () => { throw new Error("no write"); }, get: async (key) => { if (down) throw new Error("Command timed out"); return request === null ? null : key.startsWith("run:approval:target:") ? requestId : JSON.stringify(request); } };
  const check = (jobs, lookup = { approval: true, requestId }) => readerOn({ jobs, paths: { triggersPath }, redis }).parkedAnswerCheck("gh-7b21", lookup);
  write(policy);
  assert.deepEqual(await check({ "gh-7b21": job }), { ok: true, limitMicros: 5_000_000, raiseMicros: 8_000_000 });
  assert.match((await check({})).refusal, /no longer holds gh-7b21's data/, "its trigger stands: the forge still decides it, so nothing is offered to end");
  assert.equal((await check({})).ends, undefined);
  for (const [what, run] of [["its raise changed", { ...policy, gateBudgetRaiseUsd: 20 }], ["its gates are gone", { maxCostUsd: 5 }]]) {
    write(run);
    for (const jobs of [{ "gh-7b21": job }, {}]) assert.deepEqual(await check(jobs), { refusal: APPROVAL_POLICY_MOVED, ends: requestId }, what);
  }
  writeFileSync(triggersPath, "{ not json");
  assert.equal((await check({ "gh-7b21": job })).ends, undefined, "a file nobody can judge leaves nothing to end");
  write({ ...policy, gateBudgetRaiseUsd: 20 });
  down = true;
  assert.deepEqual(await check({ "gh-7b21": job }), { unreachable: true });
  down = false;
  request = { ...request, state: "finished", jobId: "x", decision: { decisionId: "r", decision: "declined", actor: { kind: "system", id: "revocation" }, text: "", at: NOW } };
  assert.match((await check({ "gh-7b21": job })).refusal, /no longer pending/);
  // A question of the same run is answered where no approval holds its item, and nobody can say that while they are not read (issue #1571).
  write(policy);
  const question = () => check({ "gh-7b21": job }, { approval: false, requestId: null });
  assert.equal((await question()).ok, true);
  down = true;
  assert.deepEqual(await question(), { unreachable: true });
  down = false;
  request = null;
  assert.equal((await question()).ok, true);
});

test("a request no listed run asked is judged by its run's own record: there it is answered as any other, gone from both sides a person ends it, and one nobody could read, or asked minutes ago, is neither (issue #1309)", async () => {
  const dir = tempDir("pd-1309-left-");
  const logsDir = join(dir, "logs");
  mkdirSync(logsDir);
  const triggersPath = join(dir, "triggers.json");
  const policy = { gates: ["budget-raise"], maxCostUsd: 5, gateBudgetRaiseUsd: 8 };
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", resume: true, ...policy } }] }));
  const job = { kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, flow: "fix", resume: true, ...policy, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } };
  const requestId = "7b".repeat(32);
  const request = { version: 1, requestId, runId: "gh-7b21", kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, action: "budget-raise", toolCallId: "call-1", configDigest: approvalConfigDigest(policy), sessionKey: "s", host: "host-1", createdAt: NOW, state: "pending", identity: "x", resumeJob: job };
  let mirror = async () => null;
  const redis = { on() {}, disconnect() {}, quit: async () => {}, eval: async () => { throw new Error("no write"); }, get: async (key) => (key.startsWith("run:approval:target:") ? requestId : key.startsWith("run:approval:") ? JSON.stringify(request) : mirror(key)) };
  const check = (age, { env = {}, approval = true } = {}) => readerOn({ jobs: { "gh-7b21": job }, paths: { triggersPath, logsDir }, redis, env }).parkedAnswerCheck("gh-7b21", { approval, requestId: approval ? requestId : null, unlisted: true, askedAt: NOW - age });
  // Neither side holds its record: gone, and past the days a saved conversation is kept no reply reaches pi either.
  assert.deepEqual(await check(2 * DAY), { refusal: RUN_GONE_ANSWER, runGone: true, reply: true, ends: requestId });
  assert.deepEqual(await check(20 * DAY), { refusal: RUN_LOST_ANSWER, runGone: true, reply: false, ends: requestId });
  assert.equal((await check(20 * DAY, { env: { PI_SESSIONS_TTL_DAYS: "30" } })).reply, true, "this deployment keeps them longer");
  assert.equal((await check(400 * DAY, { env: { PI_SESSIONS_TTL_DAYS: "0" } })).reply, true, "and 0 keeps them");
  assert.deepEqual(await check(2 * DAY, { approval: false }), { refusal: RUN_GONE_ANSWER, runGone: true, reply: true }, "a question has no request to end: it is withdrawn");
  // Minutes old, or asked at no known time: its record may still be on its way.
  for (const age of [0, 17_000, RUN_GONE_AFTER_MS - 1, Number.NaN]) assert.deepEqual(await check(age), { unreachable: true }, String(age));
  assert.equal((await check(RUN_GONE_AFTER_MS)).runGone, true);
  // A mirror that did not answer, and a file that is there and cannot be read.
  mirror = async () => { throw new Error("Command timed out"); };
  assert.deepEqual(await check(20 * DAY), { unreachable: true });
  mirror = async () => null;
  writeFileSync(join(logsDir, "gh-7b21.json"), "{");
  assert.deepEqual(await check(20 * DAY), { unreachable: true });
  // Its record is there, however many runs came after it: approved or declined here, as ever.
  writeFileSync(join(logsDir, "gh-7b21.json"), JSON.stringify({ jobId: "gh-7b21", kind: "github", target: "acme/web#415", outcome: "completed", reason: "awaiting-approval", approval: { requestId, action: "budget-raise" }, endedAt: iso(NOW - 20 * DAY) }));
  assert.deepEqual(await check(20 * DAY), { ok: true, limitMicros: 5_000_000, raiseMicros: 8_000_000 });
  assert.match((await check(20 * DAY, { approval: false })).refusal, /^Decide the approval that waits on this task first\. Your answer starts a new run/, "a question beside that approval has to wait for it (issue #1571)");
});

// ---- the checks through the fleet reader ---------------------------------------------------------------------------------

/** A fleet reader on fakes: one queue whose jobs are `jobs` (id -> data), no Valkey. */
function readerOn({ jobs = {}, paths = {}, env = {}, getJob, redis: store = null } = {}) {
  const queue = { name: "pi-jobs", getJob: getJob ?? (async (id) => (Object.hasOwn(jobs, id) ? { id, data: jobs[id] } : null)), close: async () => {} };
  const redis = store ?? { on() {}, disconnect() {}, quit: async () => {}, get: async () => null, eval: async () => { throw new Error("no write"); } };
  return createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-710-logs-"), ...paths }, { makeQueueFn: () => queue, parseConnectionFn: () => ({}), redisFn: () => redis, readLiveHostsFn: async () => ({ hosts: [] }), discoverHostQueuesFn: async () => ({ names: [], incomplete: null }), nowFn: () => NOW, dollarEnvFn: () => env, sandboxRetentionFn: sandboxRetentionOf });
}

/** A triggers file that starts flow `fix` on "@pi", and the data of a job it started: what a re-run is judged over (issue #1360). */
const FIX_JOB = Object.freeze({ kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, flow: "fix", trigger: { matched: { index: 0, type: "comment", phrase: "@pi" } } });
function fixTriggers() {
  const triggersPath = join(tempDir("pd-1360-triggers-"), "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }] }));
  return triggersPath;
}

test("the fleet reader's rerunCheck is the planner's judgement over the retained data and the triggers file; the data never leaves it", async () => {
  const reader = readerOn({ paths: { triggersPath: fixTriggers() }, jobs: { "gh-1": { kind: "github", command: "triage", target: { body: "PII-BODY" } }, "gh-2": { ...FIX_JOB, target: { ...FIX_JOB.target, body: "PII-BODY" } } } });
  const got = await reader.rerunCheck("gh-1", { jobId: "gh-1", kind: "github" });
  assert.deepEqual(got, { refusal: "gh-1 ran the command /triage, and a /command run is not re-run from the console; it runs from its reviewed trigger" });
  const two = await reader.rerunCheck("gh-2", { jobId: "gh-2", kind: "github" });
  assert.deepEqual([two.ok, two.kind], [true, "forge"], JSON.stringify(two));
  assert.doesNotMatch(JSON.stringify(two), /PII-BODY/);
  assert.match((await reader.rerunCheck("gh-3", { jobId: "gh-3", kind: "github" })).refusal, /no longer holds gh-3's data/);
  assert.deepEqual(await reader.rerunCheck("gh <x>", null), { refusal: "a run id is letters, digits and . _ : -, at most 200 characters" });
  const broken = readerOn({ getJob: async () => { throw new Error("ECONNREFUSED"); } });
  assert.deepEqual(await broken.rerunCheck("gh-1", { jobId: "gh-1" }), { unreachable: true });
});

/** A retention root holding one run, written the way `retainJobDir` writes it (sandbox-session.test.mjs's). */
function retainedRoot(jobId, extra = {}) {
  const sandboxDir = tempDir("pd-710-sbx-");
  const workspace = join(sandboxDir, jobId, "workspace");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(sandboxDir, jobId, "manifest.json"), JSON.stringify({ jobId, kind: "github", image: "pi-job:latest", workspace, createdAt: iso(NOW - 3_600_000), keepUntil: null, backend: "local", ...extra }));
  return sandboxDir;
}

test("the fleet reader's sandboxCheck is the panel's manifest verdict, read only for a run of this host", async () => {
  const sandboxDir = retainedRoot("gh-1");
  const reader = readerOn({ paths: { sandboxDir, sandboxRetentionHours: 24 }, env: { PI_WORKER_NAME: "mini1" } });
  assert.deepEqual(await reader.sandboxCheck("gh-1", { jobId: "gh-1", host: "mini1" }), { retained: true, why: null, until: NOW + 23 * 3_600_000 });
  assert.deepEqual(await reader.sandboxCheck("gh-1", { jobId: "gh-1", host: "mini2" }), { elsewhere: true }, "another host's manifest is not here");
  assert.equal((await reader.sandboxCheck("gh-9", { jobId: "gh-9", host: "mini1" })).why, "swept");
  const off = readerOn({ paths: { sandboxDir, sandboxRetentionHours: 0 }, env: { PI_WORKER_NAME: "mini1" } });
  assert.equal((await off.sandboxCheck("gh-1", { jobId: "gh-1", host: "mini1" })).why, "retention-off");
  const unwired = createFleetReader({ valkeyUrl: "redis://unused", sandboxDir, sandboxRetentionHours: 24 }, { makeQueueFn: () => ({ name: "pi-jobs" }), parseConnectionFn: () => ({}), redisFn: () => ({ on() {} }), dollarEnvFn: () => ({ PI_WORKER_NAME: "mini1" }) });
  assert.deepEqual(await unwired.sandboxCheck("gh-1", { jobId: "gh-1", host: "mini1" }), { elsewhere: true }, "no verdict wired: cannot tell, the command stays");
  // The verdict is the panel's: the same `reason` readSandboxInfo shows (sandbox-session.test.mjs holds those words).
  const past = sandboxRetentionOf({ sandboxDir, sandboxRetentionHours: 1 }, "gh-1", { now: () => NOW + 3_600_000 });
  assert.deepEqual([past.retained, past.why, past.reason], [false, "past-window", "past its window: open it with the CLI's --pin"]);
});

/** A Valkey stand-in for the registry and the keyspace scan: `members` the registry's set, `metas` the queue meta keys. */
function fleetRedis({ members = [], metas = [], scanThrows = false, smembersThrows = false } = {}) {
  return {
    on() {},
    disconnect() {},
    quit: async () => {},
    smembers: async () => {
      if (smembersThrows) throw new Error("ECONNREFUSED");
      return members;
    },
    scan: async () => {
      if (scanThrows) throw new Error("ECONNREFUSED");
      return ["0", metas];
    },
  };
}

/** A fleet reader whose queues are named, each holding `jobs[name]` (id -> data), over `redis`, the real discovery. */
function namedQueueReader(redis, jobs, paths = {}) {
  const asked = [];
  const queueOf = (name) => ({ name, getJob: async (id) => (asked.push(name), Object.hasOwn(jobs[name] ?? {}, id) ? { id, data: jobs[name][id] } : null), close: async () => {} });
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-710-logs-"), ...paths }, { makeQueueFn: (_c, opts) => queueOf(opts?.name ?? "pi-jobs"), parseConnectionFn: () => ({}), redisFn: () => redis, nowFn: () => NOW, readOnly: true });
  return { reader, asked };
}

test("a short link's queue scan reads the by-id lookup's queues: a host out of the registry, running before waiting on ANY queue, and a set not whole is never none (#882, review of PR #886)", async () => {
  const job = (id) => ({ id, data: { kind: "github", repo: "acme/web", target: { type: "issue", number: 12 } } });
  // Each queue named, holding `byQueue[name][state]`, read by the real pending scan through `getJobs`.
  const readerOf = (redis, byQueue) => createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-882-logs-") }, {
    makeQueueFn: (_c, opts) => {
      const name = opts?.name ?? "pi-jobs";
      return { name, getJob: async () => null, getJobs: async ([state], start, end) => ((byQueue[name] ?? {})[state] ?? []).slice(start, end + 1), close: async () => {} };
    },
    parseConnectionFn: () => ({}), redisFn: () => redis, nowFn: () => NOW, readOnly: true,
  });
  const targets = [{ kind: "github", target: "acme/web#12" }];
  const key = targetKeyOf("github", "acme/web#12");
  // A job waiting on a stopped host's own queue: the registry no longer lists the host, its queue still exists.
  const departed = readerOf(fleetRedis({ members: [], metas: ["bull:pi-jobs@mini2:meta"] }), { "pi-jobs@mini2": { waiting: [job("gh-waiting-mini2")] } });
  const found = await departed.pendingOnTargets(targets, { states: RUN_PATH_STATES });
  assert.equal(found.byKey.get(key), "gh-waiting-mini2", "found as /run?id= finds it, not a 404");
  // A job running on one host's queue is met before one waiting on the shared queue, whichever queue is read first.
  const both = readerOf(fleetRedis({ members: [], metas: ["bull:pi-jobs@mini1:meta"] }), { "pi-jobs": { waiting: [job("gh-waiting-shared")] }, "pi-jobs@mini1": { active: [job("gh-running-mini1")] } });
  assert.equal((await both.pendingOnTargets(targets, { states: RUN_PATH_STATES })).byKey.get(key), "gh-running-mini1");
  // The keyspace scan failed: a miss over a set that is not whole is "cannot tell", never "no run".
  const partial = readerOf(fleetRedis({ members: [], scanThrows: true }), {});
  const miss = await partial.pendingOnTargets(targets, { states: RUN_PATH_STATES });
  assert.ok(miss.unreachable === true || miss.complete === false, `not a whole miss: ${JSON.stringify({ ...miss, byKey: undefined })}`);
});

test("the retained-job read asks the planner's queues: a host out of the registry still has its queue asked (review round 1)", async () => {
  const redis = fleetRedis({ members: [], metas: ["bull:pi-jobs@mini2:meta"] });
  const { reader, asked } = namedQueueReader(redis, { "pi-jobs@mini2": { "gh-1": FIX_JOB } }, { triggersPath: fixTriggers() });
  assert.equal((await reader.rerunCheck("gh-1", { jobId: "gh-1", kind: "github", endedAt: iso(NOW - DAY) })).ok, true, "found on a host the registry no longer lists: no false refusal");
  // The very set the planner opens (`openFleet` is `readFleetQueues`, which is `fleetQueuesOn`).
  const planner = await readFleetQueues({ url: "redis://unused", redisFn: () => redis });
  assert.deepEqual(planner.names, ["pi-jobs", "pi-jobs@mini2"]);
  assert.deepEqual([...new Set(asked)], planner.names, "the page asked exactly the planner's queues");
  assert.deepEqual((await fleetQueuesOn(redis)).names, planner.names);
  // Not held anywhere, every read whole: the data is gone, said.
  assert.match((await reader.rerunCheck("gh-9", { jobId: "gh-9", kind: "github", endedAt: iso(NOW - DAY) })).refusal, /no longer holds gh-9's data/);
});

test("how long the last runs of one automation took: its own completed ones, the newest first, without what they waited for a person (issue #1699)", async () => {
  const logsDir = tempDir("pd-1699-logs-"), MIN = 60_000;
  const kept = (n, took, over = {}) => { const jobId = `gh-old-${n}`, end = NOW - n * 60 * MIN; writeFileSync(join(logsDir, `${jobId}.json`), JSON.stringify({ jobId, kind: "github", target: `acme/web#${n}`, flow: "fix", triggerIndex: 0, triggerType: "comment", outcome: "completed", reason: null, startedAt: iso(end - took * MIN), endedAt: iso(end), ...over })); };
  for (let n = 1; n <= 22; n++) kept(n, n);
  kept(30, 90, { pausedMs: 60 * MIN });
  // None of these is one like it: another automation's, one that failed, one stopped before it began, and the second half of a run that went on.
  kept(0.1, 500, { triggerIndex: 1 }); kept(0.2, 500, { outcome: "failed", reason: "agent" }); kept(0.3, 500, { startedAt: null }); kept(0.4, 500, { recoveryOf: "gh-old-1" });
  const jobs = { "pi-jobs": { "gh-1": FIX_JOB, "gh-2": { ...FIX_JOB, trigger: { matched: { index: 7, type: "comment", phrase: "@pi" } } } } };
  const { reader } = namedQueueReader(fleetRedis({ members: [], metas: [] }), jobs, { triggersPath: fixTriggers(), logsDir });
  assert.deepEqual(await reader.runTimes("gh-1"), Array.from({ length: 20 }, (_, i) => (i + 1) * MIN));
  for (const id of ["gh-2", "gh-9", "gh <x>", null]) assert.deepEqual(await reader.runTimes(id), [], String(id));
  for (let n = 1; n <= 22; n++) unlinkSync(join(logsDir, `gh-old-${n}.json`));
  const again = namedQueueReader(fleetRedis({ members: [], metas: [] }), jobs, { triggersPath: fixTriggers(), logsDir }).reader;
  assert.deepEqual(await again.runTimes("gh-1"), [30 * MIN], "an hour and a half, an hour of which a person was thinking");
  // No history and no queue is no time, and no fault of the page.
  const down = createFleetReader({ valkeyUrl: "redis://unused", triggersPath: fixTriggers() }, { makeQueueFn: () => ({ name: "pi-jobs", getJob: async () => { throw new Error("ECONNREFUSED"); } }), parseConnectionFn: () => ({}), redisFn: () => fleetRedis({}), nowFn: () => NOW });
  assert.deepEqual(await down.runTimes("gh-1"), []);
});

test("what git says of a run's folder is asked on every page load, and reused by a live page's ticks alone (issue #1360)", async () => {
  const jobs = { "pi-jobs": { "local-1": { kind: "local", folder: "/srv/site", flow: "tidy", task: "t" } } };
  const redis = fleetRedis({ members: [], metas: [] });
  let asked = 0, says = false;
  const reader = createFleetReader({ valkeyUrl: "redis://unused", logsDir: tempDir("pd-1360-folder-") }, { makeQueueFn: () => ({ name: "pi-jobs", getJob: async (id) => (jobs["pi-jobs"][id] ? { id, data: jobs["pi-jobs"][id] } : null), close: async () => {} }), parseConnectionFn: () => ({}), redisFn: () => redis, nowFn: () => NOW, readOnly: true, rerunFolderDeps: { localRepoProblemFn: () => null, gitDirtyFn: async () => ((asked += 1), says) } });
  const check = (lookup) => reader.rerunCheck("local-1", { jobId: "local-1", kind: "local", endedAt: iso(NOW - DAY) }, lookup);
  assert.equal((await check()).ok, true);
  says = true;
  assert.equal((await check({ live: true })).ok, true, "a tick reuses it");
  assert.equal(asked, 1);
  const loaded = await check();
  assert.deepEqual([asked, /ncommitted/.test(loaded.refusal), loaded.unread], [2, true, undefined], "a load asks again, and a folder with changes was read");
});

test("a re-run refused for a file that could not be read says so, and one refused for what the file says does not (issue #1360)", async () => {
  const check = (triggersPath) => namedQueueReader(fleetRedis({ members: [], metas: [] }), { "pi-jobs": { "gh-1": FIX_JOB } }, { triggersPath }).reader.rerunCheck("gh-1", { jobId: "gh-1", kind: "github", endedAt: iso(NOW - DAY) });
  // A folder where the file should be: it is there, and no read of it answers.
  const unread = await check(tempDir("pd-1360-no-file-"));
  assert.deepEqual([/could not be read|cannot be read/.test(unread.refusal), unread.unread], [true, true], JSON.stringify(unread));
  const none = join(tempDir("pd-1360-other-"), "triggers.json");
  writeFileSync(none, JSON.stringify({ triggers: [] }));
  const changed = await check(none);
  assert.deepEqual([typeof changed.refusal, changed.unread], ["string", undefined], JSON.stringify(changed));
});

test("a degraded queue list makes not-found unreadable, never a refusal, kept for the window as any answer is", async () => {
  for (const [name, redis] of [["the registry unread", fleetRedis({ smembersThrows: true })], ["the keyspace scan unread", fleetRedis({ scanThrows: true })]]) {
    const { reader } = namedQueueReader(redis, {});
    const record = { jobId: "gh-9", kind: "github", endedAt: iso(NOW - DAY) };
    assert.deepEqual(await reader.rerunCheck("gh-9", record), { unreachable: true }, name);
    assert.deepEqual(await reader.parkedAnswerCheck("gh-9"), { unreachable: true }, name);
    // Through the page's cache: kept for the window as a good answer is (issue #737: a failing Valkey is asked once per
    // window, never once per tick), and the record alone decides meanwhile (the form stays).
    let reads = 0;
    const counting = { rerunCheck: async (...a) => ((reads += 1), reader.rerunCheck(...a)) };
    await rerunCheckOf(counting, "gh-9", record, { now: () => NOW });
    await rerunCheckOf(counting, "gh-9", record, { now: () => NOW + 1 });
    assert.equal(reads, 2, `${name}: a request retries an incomplete queue answer`);
    await rerunCheckOf(counting, "gh-9", record, { now: () => NOW + 15_000 });
    assert.equal(reads, 3, `${name}: read again once its window passed`);
    assert.ok((await summaryOf({ ...COMPLETED, jobId: "gh-9" }, { rerunCheck: { unreachable: true } })).includes('data-action="rerun"'), `${name}: the form, from the record alone`);
  }
  // The planner's discovery reports the scan's state; the kill switch's list shape reads as complete.
  assert.equal((await fleetQueuesOn(fleetRedis({ scanThrows: true }))).incomplete, "ECONNREFUSED");
  assert.equal((await fleetQueuesOn(fleetRedis(), { discoverFn: async () => ["pi-jobs@a"] })).incomplete, null);
});

test("the console never hides the sandbox command on a venue policy it cannot see: a podman run with no PI_BACKENDS (review round 1)", async () => {
  const sandboxDir = retainedRoot("gh-p1", { backend: "podman" });
  // The console's env as it really is: no PI_BACKENDS (not a key it takes from the deployment's .env, OQ-038).
  const reader = readerOn({ paths: { sandboxDir, sandboxRetentionHours: 24 }, env: { PI_WORKER_NAME: "mini1" } });
  const check = await reader.sandboxCheck("gh-p1", { jobId: "gh-p1", host: "mini1", backend: "podman" });
  assert.deepEqual(check, { retained: true, why: null, until: NOW + 23 * 3_600_000 });
  const page = await workspaceOf({ ...COMPLETED, jobId: "gh-p1", backend: "podman" }, { sandboxCheck: check });
  assert.ok(page.includes('<code>pi-dispatch sandbox gh-p1</code>'), "the command, for the opener's shell to decide");
  // The panel's own verdict, with this process's env, still refuses it there: only the console asks with the policy unknown.
  assert.equal(sandboxRetentionOf({ sandboxDir, sandboxRetentionHours: 24 }, "gh-p1", { now: () => NOW, env: {} }).why, "unblessed");
  // Even a venue-policy word that reached the page keeps the command (the backstop).
  for (const why of ["unblessed", "policy-unreadable", "a-word-added-later"]) {
    assert.ok((await workspaceOf({ ...COMPLETED, jobId: "gh-p1", backend: "podman" }, { sandboxCheck: { retained: false, why, reason: "not reopenable here (PI_BACKENDS lacks podman)" } })).includes('<code>pi-dispatch sandbox gh-p1</code>'), why);
  }
  // What is certain still hides it: a venue with no sandbox shell, whatever any shell blesses.
  const shellless = retainedRoot("gh-o1", { backend: "openshell" });
  const o = await readerOn({ paths: { sandboxDir: shellless, sandboxRetentionHours: 24 }, env: { PI_WORKER_NAME: "mini1" } }).sandboxCheck("gh-o1", { jobId: "gh-o1", host: "mini1" });
  assert.equal(o.why, "venue");
});

test("complete action answers are reused for 15 s while a request retries unreadable queue answers", async () => {
  let reads = 0;
  const fleet = { rerunCheck: async () => ((reads += 1), reads === 1 ? { unreachable: true } : { ok: true }), sandboxCheck: async () => ({ retained: true, why: null }) };
  const record = { jobId: "gh-1", endedAt: iso(NOW) };
  assert.deepEqual(await rerunCheckOf(fleet, "gh-1", record, { now: () => NOW }), { unreachable: true });
  assert.deepEqual(await rerunCheckOf(fleet, "gh-1", record, { now: () => NOW + 1 }), { ok: true }, "a request retries an unreadable queue check");
  assert.equal(reads, 2);
  assert.deepEqual(await rerunCheckOf(fleet, "gh-1", record, { now: () => NOW + 15_000 }), { ok: true }, "and read again after it");
  assert.deepEqual(await rerunCheckOf(fleet, "gh-1", record, { now: () => NOW + 25_000 }), { ok: true });
  assert.equal(reads, 3, "the good answer is reused until its window passes");
  await rerunCheckOf(fleet, "gh-1", record, { now: () => NOW + 31_000 });
  assert.equal(reads, 3, "the latest complete answer is still within its window");
  assert.equal(await rerunCheckOf({}, "gh-1", record), null, "no reader: null");
  assert.deepEqual(await sandboxCheckOf(fleet, "gh-1", record, { now: () => NOW }), { retained: true, why: null });
});

test("loadPageData reads the action checks for a run with a record, and skips the sandbox check for a run refused before it started", async () => {
  const asked = [];
  const fleet = (record) => ({
    runById: async () => ({ record, source: "local" }),
    runsPage: async () => ({ runs: [], next: null }),
    rerunCheck: async (id) => (asked.push(["rerun", id]), { ok: true }),
    sandboxCheck: async (id) => (asked.push(["sandbox", id]), { retained: true, why: null }),
  });
  const done = await loadPageData("run", { id: "gh-c7" }, { fleet: fleet({ ...COMPLETED, jobId: "gh-c7" }), now: NOW });
  assert.deepEqual([done.rerunCheck, done.sandboxCheck], [{ ok: true }, { retained: true, why: null }]);
  const refused = await loadPageData("run", { id: "gh-r7" }, { fleet: fleet({ ...REFUSED, jobId: "gh-r7" }), now: NOW });
  assert.deepEqual(refused.rerunCheck, { ok: true });
  assert.equal(refused.sandboxCheck, undefined);
  assert.deepEqual(asked, [["rerun", "gh-c7"], ["sandbox", "gh-c7"], ["rerun", "gh-r7"]]);
});

test("live: a panel that becomes empty is swapped in as empty (its section then hidden), and one that fills is swapped back", async () => {
  // The real panels through the hub: a running job with no record, then its record arrives as a refusal before start.
  let data = { page: "run", now: NOW, env: {}, run: { missing: true }, transcript: { exists: true }, progress: { absent: true }, chat: { found: true, jobState: "active", state: "active", mode: "live", says: null, activeJobId: "gh-r1" } };
  const chunks = [];
  const res = { writableLength: 0, write: (t) => (chunks.push(t), true), end() {}, destroy() {} };
  const FILE = { version: 1, generation: 0, tokens: [] };
  const hub = makeLiveHub({
    loadPageData: async () => data,
    pagePanels,
    peekSession: () => ({ id: "s1" }),
    readTokens: () => ({ file: FILE }),
    now: () => NOW,
    timers: { setInterval: () => ({}), clearInterval() {} },
    log() {},
    random: () => Buffer.from("cafebabe", "hex"),
    pageMinMs: {},
  });
  const events = () => [...chunks.splice(0).join("").matchAll(/event: panel\ndata: (.+)\n\n/g)].map(([, d]) => JSON.parse(d));
  hub.subscribe({ res, sessionId: "s1", session: { name: "rob", role: "operator" }, page: "run", query: { id: "gh-r1" } });
  await hub.tick();
  const first = Object.fromEntries(events().map((e) => [e.id, e.html]));
  assert.equal(first["p-wrl-refused"], "", "no record yet: nothing says it was refused");
  assert.match(first["p-wrl-progress"], /<h2>Progress<\/h2>/);
  data = { ...data, run: { record: REFUSED, source: "local" }, transcript: { exists: false }, chat: { found: false, jobState: null, state: "finished", mode: "fork", says: null } };
  await hub.tick();
  const next = Object.fromEntries(events().map((e) => [e.id, e.html]));
  assert.equal(next["p-wrl-progress"], "", "the progress panel is swapped to empty");
  assert.equal(next["p-chat"], "", "and so is the chat");
  assert.match(next["p-wrl-refused"], /<h2>Why it was refused<\/h2>/, "and its cause fills");
  hub.close?.();
});
