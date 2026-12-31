import assert from "node:assert/strict";
import { test } from "node:test";
import { OLD_PANEL_ANCHORS } from "../src/console/addresses.mjs";
import * as ui from "../src/console/kit.mjs";
import { runWorkspace, runWorkspaceState } from "../src/console/panels/run-live.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { laterTryWorks } from "../src/read-model.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { drawEnded, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { LIVE_ID, LIVE_WORLDS, asked, atWork, inLine, liveData, liveFacts, livePanels, liveProgress, pauseOf, pausedQuestion, pausedRun, recovering, refused, refusedRecord, stopped } from "./helpers/run-live-goldens.mjs";
import { flush, runConsoleScript } from "./helpers/script-dom.mjs";

/**
 * Issue #1360, the WorkRunLiveCalm card: what the page of a run that has not ended says and to whom, over the page's own load. The
 * states themselves are `console-run-states.test.mjs`'s, and the change into the ended run's page is `console-run-ended.test.mjs`'s.
 */
const NOTE = "WORDS-PI-WROTE", PHASE = "PHASE-PI-NAMED", TITLE = "Sort exports by date", MODEL_TEXT = "ASKED-IN-PIS-WORDS";
const all = (panels) => Object.values(panels).join("\n");
const page = (world, role = "operator") => drawEnded({ role, ...world });

test("a viewer reads steps, counts and times in every state, and none of pi's words, no title, no cost, no form and no workspace", async () => {
  for (const [id, world] of Object.entries(LIVE_WORLDS)) {
    const made = world();
    const progress = liveProgress({ note: NOTE, phases: [PHASE, PHASE], phase: { index: 0, done: 1, total: 3 }, skillSteps: null });
    const loud = ["working", "working-again", "quiet"].includes(id) ? { ...made, fleet: { ...made.fleet, progress: async () => progress, inbox: async () => ({ found: true, steer: true, state: "active", open: true, entries: [{ id: "a1b2c3d4e5f60718293a4b5c6d7e8f90", mode: "steer", source: "console", state: "delivered", at: 1, bytes: 57, text: MODEL_TEXT }] }) } } : made;
    const panels = await livePanels(loud, "viewer");
    // What the task cost is This work's to say, by its own rule (#1309); the attempt's own cost is an operator's.
    const said = all({ ...panels, "p-wr-work": cardText(panels["p-wr-work"]).replace(/Spent on it \$[\d.]+ across/, "") });
    for (const words of [NOTE, PHASE, TITLE, MODEL_TEXT]) assert.ok(!said.includes(words), `${id}: ${words}`);
    assert.doesNotMatch(said, /<form|data-action=|\$\d|data-transcript-status|pi-dispatch chat gh-/, id);
    for (const none of ["p-workspace", "p-actions", "p-recovery", "p-wr-could", "p-question"]) assert.equal(panels[none], "", `${id}: ${none}`);
    assert.match(cardText(panels["p-viewer"]), /Signed in as a viewer/, id);
    if (id === "working") {
      assert.match(cardText(panels["p-wrl-progress"]), /18 of 120.*31, 1 failed.*bash 34s/s);
      const operator = all(await livePanels(loud));
      for (const words of [NOTE, PHASE, TITLE]) assert.ok(operator.includes(words), `an operator reads ${words}`);
    }
  }
});

test("a read-only console keeps every fact and offers nothing that changes one", async () => {
  for (const [id, world] of Object.entries(LIVE_WORLDS)) {
    const said = all(await livePanels(world(), "operator", { readOnly: true }));
    assert.doesNotMatch(said, /data-action="(?!host-doctor)/, id);
  }
});

test("markup and control characters in what pi or the queue wrote are drawn as text", async () => {
  const bad = "<img src=x onerror=alert(1)>";
  const world = atWork({ fleet: { progress: async () => liveProgress({ note: bad, phases: [bad], phase: { index: 0, done: null, total: null }, skillSteps: null }), runLiveFacts: async () => liveFacts({ flow: bad, model: bad, host: bad, project: bad }) } });
  const markup = await page(world);
  assert.ok(!markup.includes("<img src=x"), "no element is made of it");
  assert.ok(markup.includes("&lt;img src=x onerror=alert(1)&gt;"));
});

test("a run that moved: at work again on another machine it is that machine's, never the earlier try's record's", async () => {
  const again = (facts) => livePanels(atWork({ record: stopped({ outcome: "failed", reason: "container-infra-exit" }), fleet: { runLiveFacts: async () => facts } }));
  const moved = await again(liveFacts({ host: "mini2" }));
  assert.match(cardText(moved["p-wrl-state"]), /This try works on mini2\./);
  assert.match(cardText(moved["p-transcript"]), /streamed from mini2/);
  // Where the job does not say, no machine is named for it.
  const unknown = await again(null);
  assert.doesNotMatch(cardText(unknown["p-wrl-state"]), /This try works on/);
  assert.match(cardText(unknown["p-transcript"]), /streamed from its worker/);
});

test("a recovery shows each attempt's cost once and adds none up", async () => {
  const world = recovering();
  const spent = (cost) => ({ tokens: { ...world.record.tokens, cost }, usage: { v: 1, models: [{ ...world.record.usage.models[0], cost }] } });
  const lost = { ...world.record, ...spent(0.41) };
  const live = await livePanels({ ...world, record: lost });
  assert.equal((cardText(live["p-recovery"]).match(/\$0\.41/g) ?? []).length, 1);
  assert.match(cardText(live["p-recovery"]), /cost said when it ends/);
  const id = `${LIVE_ID}.r1`;
  const after = endedRecord({ jobId: id, target: lost.target, recoveryOf: LIVE_ID, recovered: { from: "live", n: 1, fromAttempt: 1, checkpointSeq: 3, orphans: 0, replayed: 0, interrupted: 0, notStarted: 0 }, ...spent(0.32) });
  const done = await livePanels({ id, record: after, records: { [LIVE_ID]: lost } }), text = cardText(done["p-recovery"]);
  assert.deepEqual([(text.match(/\$0\.41/g) ?? []).length, (text.match(/\$0\.32/g) ?? []).length], [1, 1], text);
  assert.ok(!cardText(all(done)).includes("$0.73"), "two attempts settle on their own: no sum is made");
});

test("what is not known is said to be not known: who started it, its machine, its limit and the same reason's count", async () => {
  const bare = cardText((await livePanels(atWork({ fleet: { runLiveFacts: async () => liveFacts({ triggerIndex: null, host: null, maxTurns: null, model: null, provider: null }) } })))["p-wrl-facts"]);
  assert.match(bare, /Started by not known until it ends.*Machine not known.*Model not known.*Limit its deployment's, not known here/s);
  assert.match(cardText((await livePanels(LIVE_WORLDS.working()))["p-wrl-facts"]), /Spent \$0\.42 of at most \$5\.00 so far/);
  const none = await livePanels(refused({ record: refusedRecord({ triggerIndex: null }), fleet: { snapshot: async () => { throw new Error("ECONNREFUSED"); }, runsWindow: async () => { throw new Error("ECONNREFUSED"); } } }));
  assert.match(cardText(none["p-wrl-facts"]), /Started by not recorded/);
  const why = cardText(none["p-wrl-refused"]);
  assert.match(why, /in the last 24 hours: could not be read/);
  assert.match(why, /Its queue could not be read.*Its doctor could not be read/s);
  // A run that never started opened no workspace, read nothing and spent nothing.
  for (const id of ["p-workspace", "p-wr-could", "p-wr-props"]) assert.equal(none[id], "", id);
});

test("nothing of the run's raw output is on a page that has not ended, nor offered there", async () => {
  let asked = 0;
  const runLog = { state: () => { asked += 1; return { state: "here" }; } };
  for (const [id, world] of Object.entries(LIVE_WORLDS)) assert.doesNotMatch(await page({ ...world(), runLog }), /data-run-log(?![\w-])|\/api\/run-log/, id);
  assert.equal(asked, 0, "and the folder is not even looked in");
  assert.match(await page({ id: LIVE_ID, record: endedRecord({ jobId: LIVE_ID }), runLog }), /data-run-log(?![\w-])/, "an ended run offers it");
});

test("Cancel stands in the head only where there is a job of this id to stop, and its preview opens under the head", async () => {
  const cancel = async (world, over = {}) => /data-action="(cancel-[a-z]+)"[^>]*data-slot-to="p-viewer"/.exec((await livePanels(world, "operator", over))["p-wr-acts"])?.[1] ?? null;
  assert.equal(await cancel(LIVE_WORLDS.working()), "cancel-active");
  assert.equal(await cancel(LIVE_WORLDS.queued()), "cancel-queued");
  // One that started before, stalled or is a schedule's next run is not taken by the plan, so it is not offered.
  for (const over of [{ attemptsMade: 1 }, { stalled: 1 }, { recovery: true }, { schedulerNext: true }]) assert.equal(await cancel(inLine({ bucket: "slot", why: "host-slot", ...over })), null, JSON.stringify(over));
  for (const id of ["refused", "asks", "answered", "untold", "recovering"]) assert.equal(await cancel(LIVE_WORLDS[id]()), null, id);
  assert.equal(await cancel(LIVE_WORLDS.working(), { readOnly: true }), null);
  assert.throws(() => ui.actForm({ action: "cancel-active", label: "Cancel", slotTo: "p-x\" onclick=" }), RangeError);
});

test("a request leads the page the moment the run asks, and steps back when it is answered: the live page's order is a reload's", async () => {
  const order = (w) => [...w.document.querySelector(".calm").children].filter((el) => el.innerHTML !== "").map((el) => el.id || el.className);
  const open = async (world) => runConsoleScript(CONSOLE_SCRIPT, await page(world), { url: `/run?id=${LIVE_ID}` });
  const w = await open(LIVE_WORLDS.working());
  const [stream] = w.EventSource.streams;
  stream.emit("open");
  for (const [id, first] of [["asks", "p-chat"], ["being-answered", "p-wrl-state"], ["asks", "p-chat"], ["answered", "p-wrl-state"]]) {
    const panels = await livePanels(LIVE_WORLDS[id]());
    assert.equal(panels["p-wrl-state"] === "", first === "p-chat", `${id}: the request says what it waits for, or the state line does, never both`);
    for (const [panel, markup] of Object.entries(panels)) stream.emit("panel", { id: panel, html: markup });
    await flush();
    const now = order(w);
    assert.equal(now[0], first, id);
    assert.deepEqual(now, order(await open(LIVE_WORLDS[id]())), id);
  }
});

test("an old link to a part of the run page lands on the part that says it now, live or ended", async () => {
  const land = async (hash, world, role) => { const w = runConsoleScript(CONSOLE_SCRIPT, await page(world, role), { url: `/run?id=${LIVE_ID}#${hash}` }); return w.location.hash.slice(1); };
  const ended = () => ({ id: LIVE_ID, record: endedRecord({ jobId: LIVE_ID }) });
  assert.equal(await land("p-progress", LIVE_WORLDS.working()), "p-wrl-progress");
  assert.equal(await land("p-progress", ended()), "p-wr-did");
  assert.equal(await land("p-why", LIVE_WORLDS.refused()), "p-wrl-refused");
  assert.equal(await land("p-run", LIVE_WORLDS.working()), "p-wrl-facts");
  assert.equal(await land("p-run", ended()), "p-wr-props");
  const drawn = new Set(Object.keys(await livePanels(LIVE_WORLDS.working())));
  // The old parts of other pages, which name more than one place too.
  const others = /^p-(?:w?zt|wo|wrs2|wah|wa1|wmg|wae|wlg|wsu|wfl|wt|wri|wre|wrec|wau|wse|wps)-/;
  for (const [from, to] of Object.entries(OLD_PANEL_ANCHORS)) if (Array.isArray(to) && !others.test(from)) for (const id of to) assert.ok(drawn.has(id), `${from}: ${id} is a panel of the run page`);
});

test("a try whose progress key has ended marks no step as the one it is on, for either role", async () => {
  for (const role of ["operator", "viewer"]) {
    const ended = (await livePanels(LIVE_WORLDS["again-ended"](), role))["p-wrl-progress"];
    assert.match(ended, /its record is on its way/);
    assert.ok(!ended.includes('aria-current="step"'), role);
    assert.match((await livePanels(LIVE_WORLDS.working(), role))["p-wrl-progress"], /aria-current="step"/, "the control: a run at work marks it");
  }
});

test("a refused run's viewer is told why it was refused, and the banner does not say otherwise", async () => {
  const viewer = await livePanels(refused(), "viewer");
  assert.notEqual(viewer["p-wrl-refused"], "");
  assert.match(cardText(viewer["p-viewer"]), /Why it did not start is shown to you too\./);
  assert.doesNotMatch(cardText(viewer["p-viewer"]), /failure reasons/);
  assert.match(cardText((await livePanels(LIVE_WORLDS.working(), "viewer"))["p-viewer"]), /failure reasons/, "the control");
  // Where a record is drawn, its outcome and reason stand at the side for this reader: the banner does not say they are kept from them.
  for (const [id, world] of Object.entries(LIVE_WORLDS)) {
    const p = await livePanels(world(), "viewer");
    if (/Outcome|Reason/.test(cardText(p["p-wr-props"] ?? ""))) assert.doesNotMatch(cardText(p["p-viewer"]), /failure reasons/, id);
  }
  assert.match(cardText((await livePanels(LIVE_WORLDS["working-again"](), "viewer"))["p-wr-props"]), /container-infra-exit/, "the control: such a page is among them");
});

const UNREAD = async () => { throw new Error("ECONNREFUSED"); };
const FAILED = { outcome: "failed", reason: "container-infra-exit" };
const iso = (ms) => new Date(ms).toISOString();
/** A key nobody wrote for 11 minutes, of a try that began after the records here ended (24 minutes ago). */
const silent = (over = {}) => liveProgress({ updatedAt: NOW - 11 * 60_000, startedAt: NOW - 20 * 60_000, ...over });

test("a later try at work is known without the queue: the workspace is that run's, and offers nothing to reproduce", async () => {
  // The queue throws; the progress key began after the record here ended.
  const world = () => atWork({ record: stopped(FAILED), fleet: { jobStatus: UNREAD } });
  const { data } = await liveData(world());
  assert.equal(data.chat.unreachable, true);
  assert.equal(laterTryWorks(data), true);
  const panels = await livePanels(world());
  assert.match(cardText(panels["p-wrl-state"]), /Working again/);
  assert.match(cardText(panels["p-workspace"]), /Opens when it ends\./);
  assert.doesNotMatch(cardText(panels["p-workspace"]), /Reproduce it|Open in Terminal|Found something/);
  // One that has ended, one that began before the record's end, and a run with no record are no later try at work; a silent one is.
  const says = (progress, more = {}) => laterTryWorks({ ...data, progress, ...more });
  assert.deepEqual([says(liveProgress({ ended: true, outcome: "completed" })), says(liveProgress({ startedAt: NOW - 30 * 60_000 })), says(null), says({ unreachable: true }), says(liveProgress(), { run: { missing: true } }), laterTryWorks(null)], [false, false, false, false, false, false]);
  assert.equal(says(liveProgress({ updatedAt: NOW - 13 * 60_000 })), true);
  for (const endedAt of [null, undefined, "x"]) assert.equal(says(liveProgress(), { run: { record: { ...data.run.record, endedAt } } }), false, "a record with no end tells of no later try");
  // A recovery's own key, where the queue does not name the recovery.
  const unread = (key) => recovering({ fleet: { jobStatus: UNREAD, progressOfRun: async () => ({ progress: key, continues: true, continuesAs: null }) } });
  const lost = (await liveData(unread(liveProgress({ startedAt: NOW - 8 * 60_000 })))).data;
  assert.deepEqual([lost.chat.unreachable, laterTryWorks(lost)], [true, true]);
  assert.match(cardText((await livePanels(unread(liveProgress({ startedAt: NOW - 8 * 60_000 }))))["p-workspace"]), /Opens when it ends\./);
  assert.equal(laterTryWorks((await liveData(unread(silent({ startedAt: NOW - 38 * 60_000 })))).data), false, "the lost attempt's own last word is no try at work");
});

test("a recovery that is over, whatever the lost attempt's key still says, is an ended run's page with its workspace", async () => {
  // The lost attempt never said its end; its recovery was refused before it wrote, and the queue holds neither any more.
  const over = recovering({ state: { found: true, state: "failed" }, fleet: { progressOfRun: async () => ({ progress: silent({ startedAt: NOW - 38 * 60_000 }), continues: true, continuesAs: null }) } });
  delete over.state.continuesAs;
  const panels = await livePanels(over);
  assert.equal(panels["p-wrl-state"], "");
  assert.notEqual(panels["p-wr-outcome"], "");
  assert.doesNotMatch(cardText(panels["p-workspace"]), /Opens when it ends/);
});

test("a recovery whose machine's clock is behind the lost one's still shows its steps, and its silence", async () => {
  const at = (key) => recovering({ fleet: { runLiveFacts: async () => liveFacts({ host: "mini2", queuedAt: iso(NOW - 25 * 60_000), startedAt: iso(NOW - 25 * 60_000) }), progressOfRun: async (id) => ({ progress: id === LIVE_ID ? null : key, continues: id === LIVE_ID, continuesAs: id === LIVE_ID ? `${LIVE_ID}.r1` : null }) } });
  const live = await livePanels(at(liveProgress({ startedAt: NOW - 25 * 60_000 + 200 })));
  assert.match(cardText(live["p-wrl-progress"]), /is at work\./);
  const quiet = await livePanels(at(silent({ startedAt: NOW - 25 * 60_000 + 200 })));
  assert.match(cardText(quiet["p-wrl-state"]), /No sign of life/);
  const lost = await livePanels(at(silent({ startedAt: NOW - 38 * 60_000 })));
  assert.doesNotMatch(cardText(lost["p-wrl-progress"]), /is at work\.|gave/, "the lost attempt's own key is never the recovery's");
});

test("the workspace speaks of steering only where a message can be sent, and says each purpose only of the run it is true of", async () => {
  const text = async (world) => cardText((await livePanels(world))["p-workspace"]);
  // `run.steer` is off unless its automation sets it, so a run at work can be one that takes no message (issue #1360, the last review).
  for (const [box, takes] of [[{ steer: true }, true], [{ steer: false }, false]]) {
    const { query, data } = await liveData(LIVE_WORLDS.working());
    const drawn = String(runWorkspace({ role: "operator", now: data.now, env: {}, query, data: { ...data, chat: { ...data.chat, mode: "live" }, inbox: { found: true, state: "active", open: true, entries: [], ...box } } }));
    assert.match(drawn, /Opens when it ends\./);
    assert.equal(/steer it/.test(drawn), takes, drawn);
    assert.equal(/Steer this run/.test(drawn), takes, drawn);
  }
  const line = await text(LIVE_WORLDS["recovery-queued"]());
  assert.match(line, /Opens when it ends\./);
  assert.doesNotMatch(line, /steer|running/i);
  const purpose = { asks: "Look before you answer.", "asks-approval": "Look before you decide.", answered: "Look at what it left.", "being-answered": "Look at what it left.", "again-ended": "Look at what it left.", "queued-again": "Reproduce it.", "waits-machine": "Reproduce it." };
  for (const [id, title] of Object.entries(purpose)) assert.ok((await text(LIVE_WORLDS[id]())).includes(title), `${id}: ${await text(LIVE_WORLDS[id]())}`);
  const over = (record, data = {}) => runWorkspaceState({ role: "operator", now: NOW, query: { id: LIVE_ID }, data: { run: { record }, chat: { jobState: "completed", mode: "fork" }, ...data } }).title;
  assert.equal(over(stopped()), "Try it before you merge.");
  assert.equal(over(stopped(), { mergeGate: { outcome: "would-merge", pullRequest: 512 } }), "Try it before you merge.");
  assert.equal(over(stopped(), { mergeGate: { outcome: "merged", pullRequest: 512 } }), "Look at what it left.", "the merge gate merged it");
  assert.equal(over(stopped({ outcome: "policy", reason: "operator-cancel" })), "Look at what it left.", "stopped by a person, it did not complete");
});

test("a run in line again links no fork: its form is not on that page", async () => {
  const points = { ok: true, entries: [{ id: "1a2b3c4d", positions: ["at"], type: "message", role: "user" }] };
  const drawn = async (id) => { const { query, data } = await liveData(LIVE_WORLDS[id]()); return String(runWorkspace({ role: "operator", now: data.now, env: {}, query, data: { ...data, forkPoints: points, rerunCheck: { ok: true } } })); };
  for (const id of ["queued-again", "waits-machine"]) assert.doesNotMatch(await drawn(id), /#run-fork|Fork unavailable/, id);
  assert.match(await drawn("asks"), /href="#run-fork"/, "the control");
});

test("Recovery says that none was needed only of a run that completed on its first attempt", async () => {
  const on = { runTrigger: async () => ({ index: 0, name: "Fix frontend issues", type: "label", any: ["pi:frontend"], flow: "frontend-fix", recover: true }) };
  const said = async (world) => cardText((await livePanels({ ...world, fleet: { ...world.fleet, ...on } }))["p-recovery"]);
  const none = "None was needed", first = { jobId: LIVE_ID, attempt: 1 };
  assert.match(await said({ id: LIVE_ID, record: endedRecord(first) }), /None was needed: this run finished on its first attempt\./);
  for (const over of [{ outcome: "failed", reason: "timeout" }, { attempt: 2 }, { attempt: null }, { stalledRepick: true }, { outcome: "policy", reason: "operator-cancel" }]) {
    const text = await said({ id: LIVE_ID, record: endedRecord({ ...first, ...over }) });
    assert.match(text, /No recovery is on record\./, JSON.stringify(over));
    assert.ok(!text.includes(none), JSON.stringify(over));
  }
  for (const id of ["asks", "asks-approval", "answered", "queue-unread", "queued-again", "waits-machine", "working-again", "again-ended"]) {
    const text = await said(LIVE_WORLDS[id]());
    assert.match(text, /No recovery is on record\./, id);
    assert.ok(!text.includes(none), id);
  }
  // An armed run records its checkpoints, also none, and that alone is no recovery: nothing is listed, and no call of its transcript stands under it.
  const armed = await livePanels({ id: LIVE_ID, record: endedRecord({ ...first, checkpoints: { written: 0, failed: 0, skipped: 0 } }), fleet: on });
  assert.match(cardText(armed["p-recovery"]), /None was needed: this run finished on its first attempt\./);
  assert.doesNotMatch(armed["p-recovery"], /data-recovery-tools|wf-att/);
  // A run at work has no record, and nothing is said of a recovery yet.
  assert.equal(await said(LIVE_WORLDS.working()), "");
});

test("no sentence of a recovery says that a machine was lost: the record holds a fault of the infrastructure, and no more", async () => {
  for (const id of ["recovering", "recovery-queued"]) for (const role of ["operator", "viewer"]) assert.doesNotMatch(cardText(all(await livePanels(LIVE_WORLDS[id](), role))), /host was lost|machine was lost/i, `${role}, ${id}`);
});

test("a recovery that went silent has no sign of life, by its state, its progress and its line, and is never said to be at work", async () => {
  const world = recovering();
  const read = world.fleet.progressOfRun;
  const quiet = { ...world, fleet: { ...world.fleet, progressOfRun: async (id) => (id === LIVE_ID ? read(id) : { progress: silent() }) } };
  for (const role of ["operator", "viewer"]) {
    const panels = await livePanels(quiet, role), state = cardText(panels["p-wrl-state"]);
    assert.match(state, /No sign of life/, role);
    assert.match(state, /No update for 11 min; the worker may be gone: the recovery this run goes on as, gh-8d14\.r1/, role);
    assert.match(panels["p-wrl-state"], /href="[^"]*\/run\?id=gh-8d14\.r1"/);
    assert.match(cardText(panels["p-wrl-state"]), /Open Fleet/);
    assert.match(cardText(panels["p-headline"]), /No sign of life/);
    assert.match(cardText(panels["p-wrl-progress"]), /The recovery, gh-8d14\.r1 ?, gave no update for 11 min/);
    assert.doesNotMatch(cardText(all(panels)), /is at work\.|at work, on|Recovery running/, role);
  }
  assert.match(cardText((await livePanels(quiet))["p-recovery"]), /gh-8d14\.r1 no sign of life/);
  // While the recovery waits, the run's key holds the lost attempt's last word: that is no recovery at work, and none gone silent.
  const own = silent({ startedAt: NOW - 38 * 60_000, updatedAt: NOW - 30 * 60_000 }), waits = recovering({ queued: true });
  for (const world of [waits, recovering()]) {
    const panels = await livePanels({ ...world, fleet: { ...world.fleet, progressOfRun: async () => ({ progress: own, continues: true, continuesAs: `${LIVE_ID}.r1` }) } });
    assert.match(cardText(panels["p-wrl-state"]), world === waits ? /Recovery in line/ : /Recovering/);
    assert.doesNotMatch(cardText(all(panels)), /No sign of life|is at work\./);
  }
  assert.match(cardText(all(await livePanels(recovering()))), /is at work\..*Recovery running.*at work, on mini1/s, "the control");
});

test("about when a run is done is said of one that goes on and never waited: not of one whose worker is silent, nor of one that a person held up (issue #1699)", async () => {
  const fleet = LIVE_WORLDS.working().fleet, times = { runTimes: fleet.runTimes };
  const now = async (world) => cardText((await livePanels(world))["p-wrlc-now"]);
  assert.match(await now(atWork({ fleet: times })), /^Done in about /);
  assert.doesNotMatch(await now(atWork({ fleet: { ...times, progress: async () => liveProgress({ updatedAt: NOW - 11 * 60_000 }) } })), /Done in/, "silent for 11 minutes");
  assert.doesNotMatch(await now(pausedRun(pauseOf({ state: "woken", live: false }), { question: pausedQuestion({ state: "claimed" }), fleet: { ...times, progress: async () => liveProgress() } })), /Done in/, "what it waited is not known here");
});

test("a run at work again that went silent has no sign of life either", async () => {
  // Its later try began after the record here ended, and wrote nothing for 11 minutes.
  const panels = await livePanels(atWork({ record: stopped(FAILED), fleet: { progress: async () => liveProgress({ updatedAt: NOW - 11 * 60_000 }) } }));
  assert.match(cardText(panels["p-wrl-state"]), /No sign of life No update for 11 min/);
  assert.match(cardText(panels["p-headline"]), /No sign of life/);
  assert.doesNotMatch(cardText(all(panels)), /Working again/);
});

test("the run a recovery went on as is listed once, also when it has a record already", async () => {
  const world = recovering(), id = `${LIVE_ID}.r1`;
  const record = endedRecord({ jobId: id, target: world.record.target, recoveryOf: LIVE_ID, recovered: { from: "live", n: 1, fromAttempt: 1, checkpointSeq: 3, orphans: 0, replayed: 0, interrupted: 0, notStarted: 0 } });
  const card = (await livePanels({ ...world, records: { [id]: record } }))["p-recovery"];
  const rows = [...card.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => cardText(m[0])).filter((row) => row.includes(id));
  assert.equal(rows.length, 1, rows.join(" | "));
  assert.equal([...(await livePanels(world))["p-recovery"].matchAll(/<li>[\s\S]*?<\/li>/g)].filter((m) => cardText(m[0]).includes(id)).length, 1, "the control: with no record yet, once too");
});

test("one page says one outcome: the transcript of a last try is how that try ended, and a stopped one is not said to stream", async () => {
  const again = await livePanels(LIVE_WORLDS["again-ended"]());
  assert.match(cardText(again["p-wrl-progress"]), /ended \(completed\)/);
  assert.match(cardText(again["p-transcript"]), /It has ended \(completed\)/);
  assert.match(cardText((await livePanels(LIVE_WORLDS.asks()))["p-transcript"]), /It has ended \(awaiting input\)/, "a run that asked is said by its record, whose reason the stream does not hold");
  const cut = recovering({ fleet: { transcriptMeta: async () => ({ exists: true, ended: false, outcome: null, length: 12, lastId: "1-0" }) } });
  const text = cardText((await livePanels(cut))["p-transcript"]);
  assert.match(text, /It has no end entry\./);
  assert.doesNotMatch(text, /as they happen/);
});

test("an approval is never said to be over, in every state of it and for both roles", async () => {
  const record = stopped({ reason: "awaiting-approval", approval: { requestId: "a".repeat(64), action: "budget-raise" }, session: { resumed: false, reason: "absent", bytes: 41_200 } });
  const states = {
    "nobody came since": {}, "a run in line on its item": { fleet: { pendingAnswer: async () => ({ jobId: "gh-2f6b" }) } }, "a later run on its item": { later: "gh-2f6b" },
    "the runs could not be read": { fleet: { runsPage: UNREAD } }, "too many jobs to look through": { fleet: { pendingAnswer: async () => ({ unknown: true, tooMany: true }) } }, "the queue could not be read": { fleet: { jobStatus: UNREAD } },
  };
  for (const role of ["operator", "viewer"]) for (const [what, over] of Object.entries(states)) for (const readOnly of [false, true]) {
    const panels = await livePanels(asked({ record, ...over }), role, { readOnly }), at = `${role}, ${what}, ${readOnly}`;
    const { "p-actions": _, ...page } = panels, text = cardText(all(page));
    assert.doesNotMatch(text, /This run is finished|It waits for an approval|Awaiting approval web|Your answer starts/, at);
    assert.equal(panels["p-chat"], "", at);
    if (what === "the queue could not be read") { assert.match(text, /Whether this run still works or waits is not known/, at); assert.match(cardText(panels["p-headline"]), /Asked a person/, at); continue; }
    const state = cardText(panels["p-wrl-state"]);
    assert.match(state, /It asked for an approval.*Whether it was decided since is on its task/, at);
    assert.equal(/Another run on the same item came after it: gh-2f6b/.test(state), JSON.stringify(over).includes("later") || what.includes("in line"), at);
    if (role === "operator") assert.match(cardText(panels["p-workspace"]), state.includes("Another run") ? /Look at what it left\./ : /Look before you decide\./, at);
  }
});

test("where the page cannot tell whether a request still waits, its badge says that it asked and no more", async () => {
  for (const id of ["asks-unknown", "asks-too-many", "queue-unread"]) {
    const head = cardText((await livePanels(LIVE_WORLDS[id]()))["p-headline"]);
    assert.match(head, /Asked a person/, id);
    assert.doesNotMatch(head, /Awaiting/, id);
  }
  assert.match(cardText((await livePanels(LIVE_WORLDS.asks()))["p-headline"]), /Awaiting input/, "the control: the queue and the question say that it waits");
});

test("a run in line has spent nothing on its first try, and one that started before is not said to be new", async () => {
  const drawn = (over) => livePanels(inLine({ bucket: "retry", why: "retry", ...over }));
  const first = await drawn({});
  assert.match(cardText(first["p-wrl-facts"]), /Started not yet.*Spent nothing yet/s);
  assert.match(cardText(first["p-wrl-state"]), /It has not started yet\./);
  for (const over of [{ attemptsMade: 1 }, { stalled: 1 }]) {
    const panels = await drawn(over), at = JSON.stringify(over);
    assert.match(cardText(panels["p-wrl-facts"]), /Started an earlier try did.*Spent not known here/s, at);
    assert.match(cardText(panels["p-wrl-state"]), /An earlier try of this run started, and its record is not here\./, at);
    assert.doesNotMatch(cardText(all(panels)), /It has not started yet|nothing yet/, at);
  }
});

test("a run refused for a model its sign-in does not offer names it: its own by its record, else what its automation names now, else the reason alone (#1359, #1361)", async () => {
  const said = async (over, triggers) => {
    const world = refused({ record: refusedRecord({ reason: "auth-model-not-offered", ...over }) });
    if (triggers) world.fleet = { ...world.fleet, snapshot: async () => ({ ...await refused().fleet.snapshot(), triggers: { count: triggers.length, triggers } }) };
    return (await livePanels(world))["p-wrl-refused"];
  };
  const own = await said({ provider: "openai", model: "gpt-5-nano", modelRole: "editor" });
  assert.match(cardText(own), /The model it does not offer: openai\/gpt-5-nano\s*\. It came from the role editor\s*\./);
  assert.match(own, /href="\/spend\/models#p-wpls-roles">editor<\/a>/);
  const listed = await said({ provider: "openrouter", model: "deepseek/deepseek-v3.2", triggerIndex: 0 }, [{ index: 0, models: ["openrouter/deepseek/deepseek-v3.2", "openai/gpt-5-nano"], fallbackModels: ["openai/gpt-5-nano"] }]);
  assert.match(cardText(listed), /Its automation names a model now that a sign-in does not offer: openai\/gpt-5-nano\s*\./);
  for (const text of [await said({ provider: "openrouter", model: "deepseek/deepseek-v3.2" }), await said({ reason: "egress-proxy-missing", provider: "openai", model: "gpt-5-nano" })]) assert.doesNotMatch(cardText(text), /does not offer:/);
});

test("a link to the chat of a page that has none lands on its state, which says why", async () => {
  const land = async (world) => runConsoleScript(CONSOLE_SCRIPT, await page(world), { url: `/run?id=${LIVE_ID}#p-chat` }).location.hash;
  for (const id of ["answered", "being-answered", "asks-approval", "asks-todo", "asks-unknown", "asks-too-many", "queue-unread", "queued"]) assert.equal(await land(LIVE_WORLDS[id]()), "#p-wrl-state", id);
  assert.equal(await land(LIVE_WORLDS.refused()), "#p-wrl-refused");
  for (const id of ["working", "asks"]) assert.equal(await land(LIVE_WORLDS[id]()), "#p-chat", `${id}: it has one`);
  assert.equal(await land({ id: LIVE_ID, record: endedRecord({ jobId: LIVE_ID }) }), "#p-wr-did");
});

test("a page open on an ended run keeps its transcript behind its line, and brings it to the front once the run goes to work again", async () => {
  const over = (more = {}) => ({ id: LIVE_ID, record: endedRecord({ jobId: LIVE_ID, ...FAILED, ...more }), fleet: { transcriptMeta: async () => ({ exists: true, ended: true, outcome: "failed", length: 9, lastId: "9-0" }) } });
  const w = runConsoleScript(CONSOLE_SCRIPT, await page(over()), { url: `/run?id=${LIVE_ID}` });
  const head = w.document.getElementById("p-transcript"), [stream] = w.EventSource.streams;
  stream.emit("open");
  const behind = () => head.innerHTML.includes("data-tx-over");
  const { RUN_CSS } = await import("../src/console/run-css.mjs");
  assert.ok(RUN_CSS.includes(".run-did:has([data-tx-over]):not(:has(#transcript:target), :has(> #p-chat > .held)) { display: none; }"), "the mark is what the stylesheet hides it by, until its link is followed");
  assert.equal(behind(), true, "an ended run's");
  const send = async (world) => { for (const [id, html] of Object.entries(await livePanels(world))) stream.emit("panel", { id, html }); await flush(); };
  await send(over({ turns: 3 }));
  assert.equal(behind(), true, "an update of an ended run brings nothing forward");
  await send(LIVE_WORLDS["working-again"]());
  assert.equal(behind(), false);
});
