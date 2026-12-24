import assert from "node:assert/strict";
import { test } from "node:test";
import { PAUSE_LIVE_STATES } from "@edgehero/pi-dispatch/question-pause";
import { dataUnread } from "../src/console/panels/common.mjs";
import { PAUSED_WORDS, runStateOf } from "../src/console/panels/run-live.mjs";
import { MESSAGE_WHY } from "../src/console/panels/run-actions.mjs";
import { PAUSE_WORDS, pauseStandsAs, runPauseOf } from "../src/console/pause-part.mjs";
import { LIFE_STATES, PAUSE_STATE_OF } from "../src/console/run-states.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { LIVE_ID, LIVE_WORLDS, PAUSED_Q, atWork, endedAsking, liveData, livePanels, pauseOf, pausedQuestion, pausedRun, recovering, stopped } from "./helpers/run-live-goldens.mjs";

/**
 * Issue #1567 on the run page (#1360, the WorkRunLive card's `p-wrl-state`): a run whose sandbox waits for an answer has no record and
 * its job reads active, so nothing but its worker's word tells it from one at work. Each page here is loaded by the page's own reads.
 */
const LIVE = ["paused", "paused-turn", "paused-line", "paused-lock", "paused-asleep", "paused-sent", "paused-ending", "waking"];
const WORDS = [/Keep the old date format/, /ISO 8601/, /Keep it, off by default/, /both scripts would break/];
const text = (panels, id) => cardText(panels[id] ?? "").replace(/\s+/g, " ").trim();
const all = (panels) => Object.values(panels).join("\n");
const actions = (markup) => [...markup.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
const loud = (over = {}) => pausedRun(pauseOf(), { fleet: { ...over } });

test("each way a sandbox waits is a state of its own, and its title, its line and its badge say one word", async () => {
  // Every word the worker has for one that waits is drawn as a state.
  for (const state of PAUSE_LIVE_STATES) assert.ok(Object.hasOwn(PAUSE_STATE_OF, state), state);
  assert.deepEqual(Object.values(PAUSE_STATE_OF).sort(), [...LIVE].sort());
  const says = { paused: PAUSE_WORDS.paused, "paused-turn": PAUSE_WORDS.turn, "paused-line": PAUSE_WORDS.fleet, "paused-lock": "It holds staging-stack, and 2 jobs wait for it.", "paused-asleep": PAUSE_WORDS.asleep, "paused-sent": PAUSE_WORDS.sent, "paused-ending": PAUSE_WORDS.ending, waking: "The default branch got 3 commits while it waited." };
  for (const role of ["operator", "viewer"]) for (const id of LIVE) {
    const panels = await livePanels(LIVE_WORLDS[id](), role), card = panels["p-wrl-state"], title = LIFE_STATES[id].title;
    assert.ok(text(panels, "p-wrl-state").includes(says[id]), `${role}, ${id}: ${text(panels, "p-wrl-state")}`);
    assert.equal(cardText(/<h2>([\s\S]*?)<\/h2>/.exec(card)[1]).trim(), title, `${role}, ${id}`);
    assert.equal(cardText(/class="wq-pill[^"]*">([\s\S]*?)<\/span>/.exec(card)[1]).trim(), title, `${role}, ${id}: the line's own word`);
    assert.equal(cardText(/<span class="badge[^"]*">([\s\S]*?)<\/span>/.exec(panels["p-headline"])[1]).trim(), title, `${role}, ${id}: the badge`);
  }
});

test("a run whose sandbox waits is never said to be at work, live, silent or finished", async () => {
  for (const id of LIVE.filter((x) => x !== "waking")) {
    // Its worker writes the progress on while nothing in it moves, or its last write is old: neither says anything of the run.
    for (const updatedAt of [NOW - 9_000, NOW - 11 * 60_000]) {
      const made = LIVE_WORLDS[id](), before = made.fleet.progress;
      const panels = await livePanels({ ...made, fleet: { ...made.fleet, progress: async () => ({ ...(await before()), updatedAt }) } });
      const said = [text(panels, "p-headline"), text(panels, "p-wrl-state"), text(panels, "p-wrl-progress"), text(panels, "p-transcript"), text(panels, "p-workspace")].join(" | ");
      assert.doesNotMatch(said, /No sign of life|gave no sign|Working|as they happen|\bLive\b|steer/i, `${id}: ${said}`);
      assert.match(text(panels, "p-wrl-progress"), /^Progress until it paused/);
      assert.ok(text(panels, "p-transcript").startsWith("Transcript"), id);
    }
  }
  // The call it asked by is as old as when it paused, and its last word no later than that, however long it has waited.
  const progress = text(await livePanels(LIVE_WORLDS.paused()), "p-wrl-progress");
  assert.match(progress, /Now ask_person open 2s when it paused/);
  assert.match(progress, /Last word 26m ago/);
  assert.doesNotMatch(progress, /, now\b/, "no step is the one it is on");
});

test("a question closed with no answer is never called answered, however its sandbox waits, and offers nothing to do about it", async () => {
  for (const state of ["withdrawn", "closed", "expired", "superseded"]) for (const at of PAUSE_LIVE_STATES.filter((x) => x !== "waking")) for (const role of ["operator", "viewer"]) {
    const panels = await livePanels(pausedRun(pauseOf({ state: at }), { question: pausedQuestion({ state }) }), role);
    const said = [text(panels, "p-headline"), text(panels, "p-wrl-state")].join(" | ");
    assert.match(said, /Closing.*Its question is closed/, `${state}, ${at}, ${role}: ${said}`);
    assert.doesNotMatch(said, /Answered|goes on with|answer was sent|stays open|wakes/, `${state}, ${at}, ${role}: ${said}`);
    assert.doesNotMatch(all(panels), /data-action="question-/, `${state}, ${at}, ${role}`);
  }
  for (const state of ["answered", "claimed"]) assert.match(text(await livePanels(pausedRun(pauseOf(), { question: pausedQuestion({ state }) })), "p-wrl-state"), /Answered/, state);
});

test("the request stands on the page, whole and answered there, with the page's one solid button", async () => {
  const panels = await livePanels(LIVE_WORLDS.paused());
  for (const words of WORDS) assert.match(text(panels, "p-question"), words);
  assert.match(text(panels, "p-question"), /pi goes on in the same sandbox, from where it stopped/);
  assert.match(panels["p-question"], /data-action="question-answer"/);
  assert.match(panels["p-question"], new RegExp(`name="questionId" value="${PAUSED_Q}"`));
  assert.deepEqual(actions(panels["p-wrl-state"]).sort(), ["question-free", "question-keep"]);
  assert.equal(all(panels).match(/btn--(?:primary|answer)\b/g)?.length, 1);
  // Its line stands once: in the state's card, and not under the request again.
  assert.equal(all(panels).split(PAUSE_WORDS.paused).length - 1, 1);
  // Where the question cannot be read, its task takes the answer.
  const lost = pausedRun(pauseOf(), { fleet: { question: async () => ({ unreachable: "timeout" }) } }), unread = await livePanels(lost);
  assert.equal(dataUnread((await liveData(lost)).data, "run", "operator"), true, "and the pill goes by it");
  const gone = pausedRun(pauseOf(), { fleet: { question: async () => ({ question: null }) } });
  assert.match(text(await livePanels(gone), "p-wrl-state"), /What it asked is not on this page\..*Open its task/);
  assert.equal(dataUnread((await liveData(gone)).data, "run", "operator"), false);
  assert.equal(unread["p-question"], "");
  assert.match(text(unread, "p-wrl-state"), /What it asked could not be read here\..*Open its task/);
  assert.match(unread["p-wrl-state"], /href="\/tasks\/[^"]*520"/);
  // Once it was answered there is no second form, and the page says what became of the answer.
  const sent = await livePanels(LIVE_WORLDS["paused-sent"]());
  assert.doesNotMatch(sent["p-question"], /data-action="question-answer"/);
  assert.match(text(sent, "p-question"), /Its answer.*gh-2f6b/);
});

test("a viewer reads the state and its time, and no word of the question, no button and no form; a read-only console offers none either", async () => {
  for (const id of LIVE) {
    const viewer = await livePanels(LIVE_WORLDS[id](), "viewer"), said = all(viewer);
    for (const words of WORDS) assert.doesNotMatch(cardText(said), words, id);
    assert.deepEqual(actions(said), [], id);
    assert.doesNotMatch(said.replace(/<nav[\s\S]*?<\/nav>/g, ""), /<form/, id);
    assert.equal(viewer["p-question"], "", id);
    assert.doesNotMatch(viewer["p-wrl-state"], /Cancel ends this run|When you send/i, id);
    assert.deepEqual(actions(all(await livePanels(LIVE_WORLDS[id](), "operator", { readOnly: true }))), [], `read-only, ${id}`);
  }
  assert.match(text(await livePanels(LIVE_WORLDS.paused(), "viewer"), "p-wrl-state"), /pi keeps its place for 23h 34m .*It wakes when it is answered\./);
});

test("nothing is offered that nobody in the sandbox would read, and Cancel is there and says what it does", async () => {
  const panels = await livePanels(LIVE_WORLDS.paused());
  assert.equal(panels["p-chat"], "", "no Message pi");
  assert.ok(!actions(all(panels)).includes("steer"));
  assert.ok(text(panels, "p-inbox").includes(MESSAGE_WHY.paused[1]));
  assert.ok(text(panels, "p-workspace").includes(PAUSED_WORDS.shell));
  assert.deepEqual(actions(panels["p-wr-acts"]), ["cancel-active"]);
  assert.ok(text(panels, "p-wrl-state").includes(PAUSED_WORDS.cancel));
  // As soon as pi goes on, it reads one again.
  const woken = await livePanels(pausedRun(pauseOf({ state: "woken", live: false }), { question: pausedQuestion({ state: "claimed" }) }));
  assert.ok(actions(woken["p-chat"]).includes("steer"));
  assert.match(text(woken, "p-wrl-state"), /pi goes on with your answer/);
});

test("a wait of an earlier ask, of another run, or of a job that ended is not this run's", async () => {
  const works = async (world, role = "operator") => { const { query, data } = await liveData(world, role); return runStateOf({ query, data, role, now: data.now, env: {} })?.id; };
  assert.equal(await works(pausedRun()), "paused");
  // It asked again since: until its worker says so of that one, the old word says nothing.
  const again = pausedRun(pauseOf(), { question: pausedQuestion({ generation: 2 }) });
  assert.equal(await works(again), "working");
  const drawn = all(await livePanels(again));
  assert.doesNotMatch(cardText(drawn), /pi keeps its place/);
  assert.ok(!actions(drawn).some((a) => a.startsWith("question-")));
  assert.equal(await works(pausedRun(pauseOf({ runId: "gh-another" }))), "working");
  // A run of the same item asked it again: the wait is this run's, and the request is the other's to draw.
  const other = await livePanels(pausedRun(pauseOf(), { question: pausedQuestion({ askedRunId: "gh-another" }) }));
  assert.equal(other["p-question"], "");
  // Its job is over: a word of up to a minute ago says nothing of it.
  assert.equal(await works(pausedRun(pauseOf(), { state: { found: true, state: "completed" }, fleet: { progress: async () => null, transcriptMeta: async () => ({ exists: false }), runLiveFacts: async () => null } })), "ended-unread");
  assert.equal(runPauseOf({ questionPauses: { of: LIVE_ID, byRun: { [LIVE_ID]: pauseOf() } }, chat: { jobState: "completed" }, run: { record: null } }), null);
});

test("whether it waits not read is said, never that it is at work, and it is a mark of the page", async () => {
  const unread = loud({ questionPause: { ofRun: async () => ({ unread: true }), read: async () => ({ unread: true }) } });
  for (const role of ["operator", "viewer"]) {
    const { data } = await liveData(unread, role);
    assert.equal(dataUnread(data, "run", role), true, role);
    assert.ok(text(await livePanels(unread, role), "p-wrl-state").includes(PAUSE_WORDS.unread), role);
  }
  const { data } = await liveData(pausedRun());
  assert.equal(dataUnread(data, "run", "operator"), false, "a wait that was read is no mark");
  // None that waits: the page of a run at work says nothing of it.
  const none = await livePanels(atWork({ fleet: { questionPause: { ofRun: async () => ({ pause: null }) } } }));
  assert.equal(none["p-wrl-state"], "");
});

test("a run that ended asking says under its request why its sandbox closed, or why it never waited in one", async () => {
  const said = async (state, why, role = "operator") => text(await livePanels(endedAsking(state, why), role), "p-question");
  assert.match(await said("closed", "time"), /Time is over Your question stays open The sandbox is closed\. Your answer starts a new run/);
  assert.match(await said("closed", "memory"), /Closed Your question stays open The sandbox is closed\. A job needed the memory it held\./);
  assert.match(await said("none", "image"), /Not paused Its run ended as it asked Its job image is from before/);
  assert.equal(await said("closed", "time", "viewer"), "", "a viewer's page of it holds no request");
  const panels = await livePanels(endedAsking("closed", "time"));
  // Its question stands once, in its own card: the Chat's place, where a saved conversation's stands, draws none of it, for both roles.
  for (const role of ["operator", "viewer"]) {
    const drawn = Object.values(await livePanels(endedAsking("closed", "time"), role)).join("");
    assert.equal(drawn.split('id="p-wra-question"').length - 1, 1, role);
    assert.equal(drawn.split('data-action="question-answer"').length - 1 <= 1, true, `${role}: one box to answer in`);
  }
  assert.deepEqual(actions(panels["p-question"]).filter((a) => /keep|free/.test(a)), [], "there is nothing left to keep");
});

test("a recovery that waits: its own page is asked by the run's id and takes the answer, and the lost attempt's page points to it", async () => {
  const id = `${LIVE_ID}.r1`, seen = [];
  const question = pausedQuestion({ askedRunId: id });
  const reads = { questionPause: { ofRun: async (run) => { seen.push(run); return { pause: run === LIVE_ID ? pauseOf() : null }; } } };
  const own = await livePanels(pausedRun(pauseOf(), { id, question, state: { found: true, state: "active" }, fleet: reads }));
  assert.deepEqual([...new Set(seen)], [LIVE_ID], "the worker's word is by the run");
  assert.match(text(own, "p-headline"), /Paused/);
  assert.match(own["p-question"], /data-action="question-answer"/);
  const lost = await livePanels(recovering({ fleet: { ...reads, question: async () => ({ question }) } }));
  assert.match(text(lost, "p-wrl-state"), /^Recovering .*It wakes when it is answered\./);
  assert.ok(text(lost, "p-wrl-state").includes(PAUSE_WORDS.paused));
  assert.deepEqual(actions(lost["p-wrl-state"]), []);
  assert.equal(lost["p-question"], "");
  assert.match(lost["p-wrl-state"], new RegExp(`Open ${id.replaceAll(".", "\\.")}`));
});

test("at work again beside an earlier try's record: the try that waits is the page's state, not that record's", async () => {
  const world = pausedRun(pauseOf(), { record: stopped({ outcome: "failed", reason: "container-infra-exit" }) });
  const panels = await livePanels(world);
  assert.match(text(panels, "p-headline"), /Paused/);
  assert.match(panels["p-question"], /data-action="question-answer"/);
  assert.doesNotMatch(text(panels, "p-wrl-state"), /earlier try|Working again/);
});

test("a council that let it go on and a sandbox that waits are both said", async () => {
  const c = { id: "c".repeat(64), project: "web", members: [{}, {}, {}], person: null };
  const world = pausedRun(), { query, data } = await liveData(world);
  const { runState } = await import("../src/console/panels/run-live.mjs");
  const card = cardText(String(runState({ query, data: { ...data, runCouncil: c }, role: "operator", now: data.now, env: {} })));
  assert.match(card, /web's council let it go on/);
  assert.ok(card.includes(PAUSE_WORDS.paused));
});

test("how a wait stands is one rule: held for no other job, answered and not taken, or the worker's own state", () => {
  assert.equal(pauseStandsAs(pauseOf()), "paused");
  assert.equal(pauseStandsAs(pauseOf(), { answered: true }), "sent");
  assert.equal(pauseStandsAs(pauseOf(), { answered: true, held: true }), "line");
  assert.equal(pauseStandsAs(pauseOf({ state: "turn", hold: "restart" })), "line");
  assert.equal(pauseStandsAs(pauseOf({ state: "turn" }), { answered: true }), "turn");
});

test("an open page changes in place as it pauses, is answered and goes on: the same panels, drawn anew", async () => {
  const { RUN_VIEWER_PANELS } = await import("../src/console/pages.mjs");
  const works = await livePanels(atWork()), waits = await livePanels(LIVE_WORLDS.paused()), wakes = await livePanels(LIVE_WORLDS.waking());
  assert.deepEqual([Object.keys(waits), Object.keys(wakes)], [Object.keys(works), Object.keys(works)]);
  const moved = (a, b) => Object.keys(a).filter((id) => a[id] !== b[id]);
  // Each of them says something else of a run that waits, so an open page has to be sent each.
  for (const id of ["p-headline", "p-wrl-state", "p-question", "p-wrl-progress", "p-transcript", "p-chat", "p-inbox", "p-workspace"]) assert.ok(moved(works, waits).includes(id), id);
  for (const id of ["p-headline", "p-wrl-state", "p-question"]) assert.ok(moved(waits, wakes).includes(id), `waking: ${id}`);
  const woken = await livePanels(pausedRun(pauseOf({ state: "woken", live: false }), { question: pausedQuestion({ state: "claimed" }) }));
  for (const id of ["p-headline", "p-wrl-state", "p-wrl-progress", "p-transcript", "p-chat", "p-workspace"]) assert.ok(moved(wakes, woken).includes(id), `woken: ${id}`);
  for (const id of ["p-wrl-state", "p-wrl-progress", "p-transcript"]) assert.ok(RUN_VIEWER_PANELS.includes(id), `${id} is sent to a viewer too`);
});
