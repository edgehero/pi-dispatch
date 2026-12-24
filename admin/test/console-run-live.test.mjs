import assert from "node:assert/strict";
import { test } from "node:test";
import { OLD_PANEL_ANCHORS } from "../src/console/addresses.mjs";
import * as ui from "../src/console/kit.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { drawEnded, endedRecord } from "./helpers/run-ended-goldens.mjs";
import { LIVE_ID, LIVE_WORLDS, atWork, inLine, liveFacts, livePanels, liveProgress, recovering, refused, refusedRecord, stopped } from "./helpers/run-live-goldens.mjs";
import { flush, runConsoleScript } from "./helpers/script-dom.mjs";

/**
 * Issue #1360, the WorkRunLive card: what the page of a run that has not ended says and to whom, over the page's own load. The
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
  assert.match(cardText((await livePanels(LIVE_WORLDS.working()))["p-wrl-facts"]), /Spent said when it ends/, "a run at work has spent something, and nobody knows what");
  const none = await livePanels(refused({ record: refusedRecord({ triggerIndex: null }), fleet: { snapshot: async () => { throw new Error("ECONNREFUSED"); }, runsWindow: async () => { throw new Error("ECONNREFUSED"); } } }));
  assert.match(cardText(none["p-wrl-facts"]), /Started by its record names no automation/);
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
  const order = (w) => [...w.document.querySelector(".run-main").children].map((el) => el.id || el.className);
  const open = async (world) => runConsoleScript(CONSOLE_SCRIPT, await page(world), { url: `/run?id=${LIVE_ID}` });
  const w = await open(LIVE_WORLDS.working());
  const [stream] = w.EventSource.streams;
  stream.emit("open");
  for (const [id, first] of [["asks", "p-chat"], ["being-answered", "p-wr-outcome"], ["asks", "p-chat"], ["answered", "p-wr-outcome"]]) {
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
  for (const [from, to] of Object.entries(OLD_PANEL_ANCHORS)) if (Array.isArray(to)) for (const id of to) assert.ok(drawn.has(id), `${from}: ${id} is a panel of the run page`);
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
});
