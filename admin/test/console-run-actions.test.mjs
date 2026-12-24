import assert from "node:assert/strict";
import { test } from "node:test";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { STEER_MAX_MESSAGES } from "@edgehero/pi-dispatch/steer-inbox";
import { dataUnread } from "../src/console/panels/common.mjs";
import { FORK_NOT_SAVED, FORK_WHY, MESSAGE_WHY, forkOffer, runActionsPanel, runChat, runInbox } from "../src/console/panels/run-actions.mjs";
import { steerNotTaken } from "../src/job-actions.mjs";
import { LIVE_WORLDS, livePanels } from "./helpers/run-live-goldens.mjs";

// Issue #1360, the WorkRunActions card: what its panels draw of each answer their planners give. That the page and the planners
// agree over real state is console-run-actions.integration.test.mjs's; here each answer is put in by hand, every one of them.

const NOW = Date.parse("2026-12-24T09:00:00Z");
const RECORD = Object.freeze({ jobId: "gh-4c2e", kind: "github", target: "acme/web#516", outcome: "completed", reason: null, exitCode: 0, startedAt: new Date(NOW - 3_600_000).toISOString(), endedAt: new Date(NOW - 60_000).toISOString() });
const CHECK = Object.freeze({ ok: true, kind: "forge", model: null, pool: null, limitMicros: 2_000_000, fork: { model: "anthropic/claude-sonnet-5-5", models: null } });
const POINTS = Object.freeze({ ok: true, entries: [{ id: "a1b2c3d4", type: "message", role: "user", positions: ["before"] }] });
const view = (data, over = {}) => ({ page: "run", role: "operator", readOnly: false, query: { id: RECORD.jobId }, env: {}, now: NOW, data: { now: NOW, run: { record: RECORD }, chat: { state: "finished", mode: "fork" }, rerunCheck: CHECK, forkPoints: POINTS, ...data }, ...over });
const draw = (data, over) => String(runActionsPanel(view(data, over)));
const escaped = (text) => text.replace(/&/g, "&amp;").replace(/'/g, "&#39;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
const RERUN = 'data-action="rerun"', FORK = 'data-action="run-fork"';

test("a fork is offered where nothing refuses it, and every refusal takes the form's place with its own words", () => {
  const offered = draw({});
  assert.ok(offered.includes(RERUN) && offered.includes(FORK));
  // Every code the reader of the saved session and the fork's planner can answer (`readForkPoints`, `judgeFork`).
  const reader = ["fork-source-store-unset", "fork-source-missing", "fork-source-base-missing", "fork-source-unavailable", "fork-source-unreadable", "fork-source-corrupt", "fork-source-expired", "openshell-fork-unsupported", "fork-unsafe-extensions"];
  const planner = ["fork-target-unsupported", "fork-replicas-unsupported", "fork-await-input-unsupported", "fork-trigger-changed", "fork-trigger-unavailable", "openshell-fork-unsupported"];
  for (const [codes, data] of [[reader, (refusal) => ({ forkPoints: { refusal } })], [planner, (refusal) => ({ rerunCheck: { ...CHECK, fork: { refusal } } })]]) {
    for (const code of codes) {
      const [title, text] = FORK_WHY[code], page = draw(data(code));
      assert.ok(!page.includes(FORK) && page.includes(RERUN), `${code}: no fork, and the run can go again all the same`);
      assert.ok(page.includes(`<b>${title}</b><p>${escaped(text)}</p>`), `${code}: ${page.slice(-600)}`);
      assert.ok(!page.includes(code), `${code}: words, never the code`);
    }
  }
  assert.deepEqual(Object.keys(FORK_WHY).filter((code) => ![...reader, ...planner, "fork-never-started", "fork-no-point"].includes(code)), [], "each sentence is drawn above, or below");
  // A code of a later release is named, since nothing here can word it.
  assert.match(draw({ forkPoints: { refusal: "fork-source-newer" } }), /<b>Fork not offered<\/b><p>Its saved session cannot be forked \(fork-source-newer\)\.<\/p>/);
  assert.match(draw({ forkPoints: { ok: true, entries: [{ id: "a1b2c3d4", type: "message", positions: [] }] } }), /<b>No point to fork from<\/b>/);
});

test("a fork of a run that cannot go again is refused with the re-run, in its planner's words", () => {
  const page = draw({ rerunCheck: { refusal: "the triggers file does not exist; nothing was queued" } });
  assert.ok(!page.includes("data-action"));
  assert.match(page, /<b>Not offered for a re-run<\/b><p>The triggers file does not exist\.<\/p>/);
  assert.match(page, /<b>Fork not offered<\/b><p>A fork starts as a re-run does\. The triggers file does not exist\.<\/p>/);
});

test("a run that ended before its container started offers no fork, whatever a store holds, and no message", () => {
  const record = { ...RECORD, outcome: "failed", reason: "container-never-started", exitCode: 125 };
  const got = view({ run: { record } });
  assert.deepEqual([forkOffer(record, got).ok, String(runActionsPanel(got)).includes(FORK), String(runActionsPanel(got)).includes("<b>Nothing to fork</b>")], [false, false, true]);
  assert.equal(String(runChat(got)), "");
});

test("why a session was not saved is said in words, for every reason a record can hold", () => {
  for (const [reason, words] of Object.entries(FORK_NOT_SAVED)) {
    assert.equal(forkArchiveFact({ saved: false, reason }).reason, reason, `${reason}: the record's own vocabulary`);
    assert.ok(draw({ run: { record: { ...RECORD, forkSource: { saved: false, reason } } }, forkPoints: { refusal: "fork-source-missing" } }).includes(`Its session was not saved for a fork: ${words}.`), reason);
  }
  for (const reason of ["capacity", "busy", "unsafe-extensions", "base-too-large", "store-full", "store-unreadable", "timeout", "invalid", "immutable", "not-completed", "transcript-unavailable", "checkpoint-unavailable", "unavailable"]) {
    assert.ok(Object.hasOwn(FORK_NOT_SAVED, forkArchiveFact({ saved: false, reason }).reason), reason);
  }
});

test("the message form stands exactly where the message's planner takes one, once on the page, and its reason stands in its place elsewhere", () => {
  const entry = (i) => ({ id: i.toString(16).padStart(32, "0"), mode: "steer", source: "cli", state: "delivered", at: NOW, bytes: 1 });
  let taken = 0, refused = 0;
  for (const state of ["active", "completed", "waiting"]) for (const steer of [true, false]) for (const open of [true, false, null]) for (const continuesAs of [null, "gh-4c2e.r1"]) for (const full of [false, true]) {
    const inbox = { found: true, state, steer, open, ...(continuesAs === null ? {} : { continuesAs }), entries: full ? Array.from({ length: STEER_MAX_MESSAGES }, (_, i) => entry(i)) : [] };
    const why = steerNotTaken({ state, continues: continuesAs !== null, armed: steer, open }) ?? (full ? "full" : null);
    const live = view({ run: { missing: true }, chat: { state: "active", mode: "live" }, inbox });
    const chat = String(runChat(live)), box = String(runInbox(live));
    const forms = `${chat}${box}`.split('data-action="steer"').length - 1, at = JSON.stringify({ state, steer, open, continuesAs, full });
    assert.equal(forms, why === null ? 1 : 0, at);
    if (why === null) { taken += 1; continue; }
    refused += 1;
    assert.ok(why === "unread" ? chat.includes("could not be read") : chat.includes(`<b>${MESSAGE_WHY[why][0]}</b>`), `${at}: ${why}`);
    for (const over of [{ role: "viewer" }, { readOnly: true }]) assert.ok(!`${runChat({ ...live, ...over })}${runInbox({ ...live, ...over })}`.includes("data-action"), at);
  }
  assert.ok(taken >= 4 && refused >= 40, `${taken} taken, ${refused} refused`);
});

test("what Run again and Fork stand on and was not read is said beside them, and the pill is Not live exactly then, for an operator alone", () => {
  const states = [
    [{}, false], [{ rerunCheck: { unreachable: true } }, true], [{ rerunCheck: { refusal: "the folder could not be read", unread: true } }, true], [{ forkPoints: { refusal: "fork-source-unavailable" } }, true], [{ forkPoints: { refusal: "fork-source-unreadable" } }, true],
    [{ forkPoints: { refusal: "fork-source-missing" } }, false], [{ rerunCheck: { refusal: "gh-4c2e ran the command /triage" } }, false],
    // Nothing starts from these, so nothing is said of them.
    [{ run: { record: { ...RECORD, purpose: "council" } }, rerunCheck: { unreachable: true } }, false],
    [{ run: { record: { ...RECORD, reason: "recovery-enqueued" } }, chat: { state: "active", mode: "live", activeJobId: "gh-4c2e.r1" }, rerunCheck: { unreachable: true } }, false],
    [{ run: { record: { ...RECORD, kind: "local", target: "local:ops#15" } }, rerunCheck: { unreachable: true } }, false],
  ];
  for (const [data, unread] of states) {
    const at = JSON.stringify(data);
    assert.equal(draw(data).includes("Whether this run can go again or be forked could not be read"), unread, at);
    assert.equal(draw(data, { readOnly: true }).includes("could not be read"), unread, `${at}: read-only`);
    assert.deepEqual(["operator", "viewer", "agent"].map((role) => dataUnread(view(data).data, "run", role)), [unread, false, false], at);
  }
});

test("a viewer's and a read-only console's Actions hold no form", () => {
  assert.equal(draw({}, { role: "viewer" }), "");
  const page = draw({}, { readOnly: true });
  assert.ok(!page.includes("data-action") && page.includes("This console is read-only, so it sends nothing."));
});

test("a run that goes on under its own id, at work or in line again, offers no Run again and no Fork beside its earlier try's record", async () => {
  for (const id of ["working-again", "queued-again"]) {
    const panels = await livePanels(LIVE_WORLDS[id](), "operator");
    assert.equal(panels["p-actions"], "", id);
    assert.doesNotMatch(Object.values(panels).join(""), /data-action="(?:rerun|run-fork)"/, id);
  }
});
