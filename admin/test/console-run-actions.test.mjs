import assert from "node:assert/strict";
import { test } from "node:test";
import { forkArchiveFact } from "@edgehero/pi-dispatch/fork-job";
import { estimateReserve } from "@edgehero/pi-dispatch/reserve-estimate";
import { STEER_MAX_MESSAGES } from "@edgehero/pi-dispatch/steer-inbox";
import { dataUnread, noNextRun } from "../src/console/panels/common.mjs";
import { reserveText } from "../src/console/reserve-words.mjs";
import { FORK_NOT_SAVED, FORK_WHY, MESSAGE_WHY, forkOffer, runActionsPanel, runChat, runInbox, runQuestion } from "../src/console/panels/run-actions.mjs";
import { goesOnRefusal, steerNotTaken } from "../src/job-actions.mjs";
import { LIVE_WORLDS, liveData, livePanels, liveProgress } from "./helpers/run-live-goldens.mjs";

// Issue #1360, the WorkRunActions card: what its panels draw of each answer their planners give. That the page and the planners
// agree over real state is console-run-actions.integration.test.mjs's; here each answer is put in by hand, every one of them.

const NOW = Date.parse("2026-12-24T09:00:00Z");
const RECORD = Object.freeze({ jobId: "gh-4c2e", kind: "github", target: "acme/web#516", outcome: "completed", reason: null, exitCode: 0, startedAt: new Date(NOW - 3_600_000).toISOString(), endedAt: new Date(NOW - 60_000).toISOString() });
const CHECK = Object.freeze({ ok: true, kind: "forge", model: null, pool: null, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false }, fork: { model: "anthropic/claude-sonnet-5-5", models: null, listed: true, reserve: { slots: 1, dollarsMicros: 2_000_000, capMicros: 2_000_000, zeroRated: false } } });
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
  const planner = ["fork-target-unsupported", "fork-pool-not-allowed", "fork-replicas-unsupported", "fork-await-input-unsupported", "fork-trigger-changed", "fork-trigger-unavailable", "openshell-fork-unsupported", "fork-reserve-invalid"];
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
    // Whether it still goes on: a read of the queue that failed refuses nothing, and is said.
    [{ chat: { unreachable: true } }, true, "every role"], [{ chat: { state: "unknown", jobState: "unknown" } }, true],
    // Nothing starts from these, and why is said, so nothing else is.
    [{ run: { record: { ...RECORD, purpose: "council" } }, rerunCheck: { unreachable: true } }, false],
    [{ run: { record: { ...RECORD, reason: "recovery-enqueued" } }, chat: { state: "active", mode: "live", activeJobId: "gh-4c2e.r1" }, rerunCheck: { unreachable: true } }, false],
    [{ run: { record: { ...RECORD, kind: "local", target: "local:ops#15" } }, rerunCheck: { unreachable: true } }, false],
  ];
  for (const [data, unread, whose = "operator"] of states) {
    const at = JSON.stringify(data);
    assert.equal(draw(data).includes("Whether this run can go again or be forked could not be read"), unread, at);
    assert.equal(draw(data, { readOnly: true }).includes("could not be read"), unread, `${at}: read-only`);
    assert.deepEqual(["operator", "viewer", "agent"].map((role) => dataUnread(view(data).data, "run", role)), [unread, whose !== "operator", whose !== "operator"], at);
  }
});

test("a viewer's and a read-only console's Actions hold no form", () => {
  assert.equal(draw({}, { role: "viewer" }), "");
  const page = draw({}, { readOnly: true });
  assert.ok(!page.includes("data-action") && page.includes("This console is read-only, so it sends nothing."));
});

test("a run that still goes on, or is a council, offers neither, and one sentence of its planner says why", async () => {
  const goesOn = { ...RECORD, reason: "recovery-enqueued" };
  const states = [
    [{ chat: { jobState: "active" } }, "gh-4c2e is at work again"],
    [{ chat: { jobState: "delayed" } }, "gh-4c2e is in line again"],
    [{ run: { record: goesOn }, chat: { jobState: "failed", activeJobId: "gh-4c2e.r1" } }, "gh-4c2e goes on as gh-4c2e.r1, which is at work"],
    [{ run: { record: goesOn }, chat: { jobState: "failed", queuedJobId: "gh-4c2e.r1" } }, "gh-4c2e goes on as gh-4c2e.r1, which is in line"],
    [{ run: { record: { ...RECORD, purpose: "council" } } }, "gh-4c2e is a project&#39;s council"],
  ];
  for (const [data, words] of states) {
    const page = draw(data);
    assert.ok(page.includes(`<b>Run again and Fork</b><p>${words}`), `${words}: ${page}`);
    assert.deepEqual([page.includes("data-action"), page.split('class="stt"').length - 1], [false, 1], words);
    assert.equal(forkOffer(data.run?.record ?? RECORD, view(data)).ok, false, `${words}: no link leads to a form`);
  }
  // Its recovery ended, or nobody knows of one: it can go again. A read that failed refuses nothing.
  for (const chat of [{ jobState: "failed" }, { jobState: "failed", activeJobId: goesOn.jobId }, { unreachable: true }, { jobState: "unknown" }]) assert.equal(noNextRun(view({ run: { record: goesOn }, chat }).data), null, JSON.stringify(chat));
  assert.equal(goesOnRefusal(RECORD, null), null);
  for (const [id, words] of [["working-again", "is at work again"], ["queued-again", "is in line again"], ["waits-machine", "waits for its machine and runs once more by itself"]]) {
    const panels = await livePanels(LIVE_WORLDS[id](), "operator");
    assert.ok(panels["p-actions"].includes(words), id);
    assert.doesNotMatch(Object.values(panels).join(""), /data-action="(?:rerun|run-fork)"/, id);
  }
});

test("a run that waits for its machine offers its Cancel to an operator alone, and once a person cancelled it is over and can go again (#1422)", async () => {
  const world = (chat) => ({ ...LIVE_WORLDS["waits-machine"](), state: { found: true, state: "failed", ...chat } });
  const all = async (w, role, more) => Object.values(await livePanels(w, role, more)).join("");
  // Its record says it as well, where the queue or its row could not be read.
  for (const chat of [{ machineWait: "waits" }, { machineWait: "unread" }, {}, { state: "unknown" }, { found: null, state: null }]) {
    const page = await livePanels(world(chat), "operator");
    assert.match(page["p-wr-acts"], /data-action="cancel-queued"/, JSON.stringify(chat));
    assert.ok(page["p-wrl-state"].includes("Waits for its machine") && page["p-wr-outcome"] === "", JSON.stringify(chat));
  }
  // The queue was read and says otherwise: the record is one of before. It ran again on another machine, its job was removed, or it is at work.
  for (const chat of [{ machineWait: "none" }, { state: "completed" }, { found: false, state: null }, { state: "active" }, { state: "waiting" }]) {
    const page = await all(world(chat), "operator");
    assert.ok(!page.includes("Waits for its machine"), JSON.stringify(chat));
    if (!["active", "waiting"].includes(chat.state)) assert.doesNotMatch(page, /data-action="cancel-queued"/, JSON.stringify(chat));
  }
  assert.doesNotMatch(await all(world({ machineWait: "waits" }), "viewer"), /data-action/);
  assert.doesNotMatch(await all(world({ machineWait: "waits" }), "operator", { readOnly: true }), /data-action/);
  // Its machine may be away for days, and writes the end only once it is back: the run is over by the person's own word.
  const over = await livePanels(world({ machineWait: "cancelled" }), "operator");
  assert.ok(over["p-wr-outcome"] !== "" && !Object.values(over).join("").includes("Waits for its machine"));
  assert.doesNotMatch(Object.values(over).join(""), /data-action="cancel-queued"/);
  const { data } = await liveData(world({ machineWait: "cancelled" }), "operator");
  assert.equal(noNextRun(data), null);
});

test("a later try that works is a run that goes on also where the queue could not be read, and a run that waits for a person has not ended", () => {
  const at = (over, data = {}) => ({ chat: { unreachable: true }, progress: liveProgress({ startedAt: NOW - 30_000, updatedAt: NOW, ...over }), ...data });
  const page = draw(at({}));
  assert.ok(page.includes("<b>Run again and Fork</b><p>A later try of gh-4c2e began and has not said that it ended"), page);
  assert.ok(!page.includes("data-action"));
  // It ended, or began before this one's end; and a queue that answered is not overruled by a key a dead worker left.
  for (const data of [at({ ended: true, outcome: "completed" }), at({ startedAt: NOW - 540_000 }), at({}, { chat: { state: "finished", mode: "none", jobState: "failed" } })]) assert.equal(noNextRun(view(data).data), null, JSON.stringify(data));
  // What it waits for is a decision, so it is not said to have ended.
  for (const reason of ["awaiting-approval", "awaiting-input"]) {
    const asks = draw({ run: { record: { ...RECORD, reason } }, rerunCheck: { refusal: "gh-4c2e cannot" } });
    assert.deepEqual([asks.includes("It has ended"), asks.includes("Not offered for a re-run")], [false, true], reason);
  }
});

test("Reserves says what the preview will, whatever the run may be billed on", () => {
  const plan = { provider: "claude", model: "m", models: ["claude/m"], maxCostUsd: "1.5" };
  const pool = { modelSelection: { strategy: "random", candidates: ["openrouter/a", "claude/m"] }, maxCostUsd: "1.5" };
  for (const reserve of [estimateReserve({ ...plan, maxCostUsd: "0" }, {}), estimateReserve(plan, { notional: new Set(["claude"]) }), estimateReserve(pool, { notional: new Set(["claude"]) }), estimateReserve({ maxCostUsd: "none" }, {}), estimateReserve({}, {}), estimateReserve(plan, {})]) {
    const page = draw({ rerunCheck: { ...CHECK, reserve, fork: { ...CHECK.fork, reserve: null } } });
    const [rerun, fork] = page.split('id="p-wra-fork"');
    assert.ok(rerun.includes(`<dt>Reserves</dt><dd><span>${escaped(reserveText(reserve))}</span></dd>`), `${JSON.stringify(reserve)}: ${reserveText(reserve)}`);
    assert.ok(fork.includes("<dt>Reserves</dt><dd><span>The preview says what it holds.</span></dd>"));
  }
  assert.match(draw({ rerunCheck: { ...CHECK, reserve: { slots: 1, dollarsMicros: 0, zeroRated: true } } }), /\$0\.00: every model it may call is zero-rated\./);
});

test("a fork whose own model its automation no longer lists asks for one, and any other leaves the fields empty", () => {
  const field = (page, name) => new RegExp(`<input id="fork-${name}"[^>]*>`).exec(page)[0];
  const gone = draw({ rerunCheck: { ...CHECK, fork: { model: "anthropic/old", models: ["anthropic/new"], listed: false, reserve: null } } });
  assert.ok(gone.includes("Its automation no longer lists anthropic/old. Pick one: anthropic/new."));
  for (const name of ["provider", "model"]) {
    assert.ok(/ required/.test(field(gone, name)) && !/placeholder/.test(field(gone, name)), field(gone, name));
    assert.ok(!/ required/.test(field(draw({}), name)) && /placeholder/.test(field(draw({}), name)));
  }
});

test("why a run is not offered is a card only where something is not offered, and no lone line that it takes no message", () => {
  assert.ok(!draw({}).includes("p-wra-states"));
  const page = draw({ forkPoints: { refusal: "fork-source-missing" } });
  assert.ok(page.includes("<b>No message</b>") && page.includes("<b>No session to fork</b>"));
});

test("an agent's Inbox says its messages are not listed, and never that they could not be read", () => {
  const inbox = { found: true, state: "active", steer: true, open: true, entries: null };
  const said = (role) => String(runInbox(view({ inbox }, { role })));
  assert.ok(said("agent").includes("Its messages are not listed for an agent.") && !said("agent").includes("could not be read"));
  assert.ok(said("viewer").includes("could not be read"));
});

test("a set of questions stands in the answer only where one was sent, and its cue only while it is asked", () => {
  const id = "7c".repeat(32), set = [{ name: "Key", question: "Which key?" }];
  const drawn = (state) => String(runQuestion(view({ run: { record: { ...RECORD, reason: "awaiting-input", question: { id, generation: 1, role: "ask", mode: "resume", cue: "decision" } } }, chat: { state: "finished", mode: "none" }, question: { question: { id, state, mode: "resume", cue: "decision", cueWords: "Awaiting your decision", options: "free-text", askCount: 1, generation: 1, askedRunId: RECORD.jobId, runs: [RECORD.jobId], set, answer: ["answered", "claimed"].includes(state) ? { at: NOW, actorKind: "operator" } : null, closed: null } } })));
  for (const [state, words] of [["open", "not answered yet"], ["answered", "in the answer"], ["claimed", "in the answer"], ["withdrawn", "not answered"], ["expired", "not answered"], ["superseded", "not answered"]]) {
    assert.ok(drawn(state).includes(`<td>${words}</td>`), `${state}: ${drawn(state)}`);
    assert.equal(drawn(state).includes("Awaiting your decision"), state === "open", state);
  }
});
