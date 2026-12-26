/** A change that spans repositories on the console (issue #1319): what is read of it, the one card on the board, its words, and where it is named. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { SET_WHY, SET_PARTS_MAX } from "@edgehero/pi-dispatch/work-sets";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { agentReadProjection } from "../src/agent-read.mjs";
import { boardOf, cardsToRead } from "../src/console/task-board.mjs";
import { SET_WORDS, partSay, setName, setSay, setSpent } from "../src/console/set-part.mjs";
import { loadPageData, pagePanels } from "../src/console/pages.mjs";
import { SET_KEPT_MS, setFacts, setOfItem, setProjectsOf, setsOnBoard } from "../src/work-set-view.mjs";
import { SESSIONS } from "./helpers/run-ended-goldens.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";
import { gh, taskFleet } from "./helpers/task-page-goldens.mjs";
import { ITEMS, MEMBERS, PARENT, PARTLY, PARTS, drawAcross, drawBoard, drawPart, markAt, recordAs, setSnapshot, setsService } from "./helpers/work-set-goldens.mjs";

const API = gh("api", 168);
const WEB = gh("web", 527);
const PROJECT = [{ id: "api", members: MEMBERS }];
const read = async (opts) => setFacts(await setsService(opts).read(PROJECT));
const one = async (opts) => (await read(opts)).sets[0];
const words = (set) => set.parts.map((p) => p.word);
const text = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const panel = (html, id) => { const i = html.indexOf(`<section id="${id}" data-panel`); return i < 0 ? "" : text(html.slice(i, html.indexOf("data-panel>", i + 60 + id.length))); };
const board = async (opts) => panel(await drawBoard(opts), "p-wb-board");
const lane = (html, name) => { const i = html.indexOf(`id="lane-${name}"`); return text(html.slice(i, html.indexOf("</section>", i))); };
const PASSED = { state: "passed", unit: "check", passed: 9, failed: 0, pending: 0 };
const BOTH = { web: { checks: PASSED, review: "approved" } };
const MERGED = { pr: { number: 172, state: "merged", draft: false, ours: true, closedAt: TASKS_NOW - 60_000, movedAt: null }, itemState: "closed", closedAt: TASKS_NOW - 60_000 };

test("a project with two repositories on a forge may have one; a folder and one repository make none", () => {
  const s = (projects) => ({ projects: { projects } });
  assert.deepEqual(setProjectsOf(s([{ id: "a", members: ["github:x/y", "/srv/site"] }, { id: "b", members: ["github:x/y", { label: "forgejo:x/z" }] }, { members: MEMBERS }])), [{ id: "b", members: ["github:x/y", "forgejo:x/z"] }]);
  assert.equal(setProjectsOf({ projects: { invalid: "x" } }), null, "unread is not none");
});

test("a set is read from the links, what the gate keeps and each part's record, and no forge is asked", async () => {
  const set = await one();
  assert.deepEqual([set.project, set.id, set.state, set.parts.map((p) => [p.ref, p.word, p.pr])], ["api", PARENT, "open", [[API, "person", 172], [WEB, "checks", 531]]], "the API's part first, which the page's is blocked by");
  assert.deepEqual([set.ready, set.all, set.next], [1, false, API]);
  assert.deepEqual(words(await one({ parts: PARTS(BOTH) })), ["person", "person"]);
  // Marks of the gate keep a part ready for half an hour, and only then does the gate merge them itself.
  const marked = recordAs({ marks: { [API]: markAt(168), [WEB]: markAt(527) } });
  assert.deepEqual([(await one({ records: [marked] })).byGate, (await one({ parts: PARTS(BOTH) })).byGate], [true, false]);
  const old = recordAs({ marks: { [API]: markAt(168), [WEB]: markAt(527, { at: TASKS_NOW - 31 * 60_000 }) } });
  assert.deepEqual(words(await one({ records: [old] })), ["ready", "checks"]);
  // No record of a part: said as that, never as ready.
  assert.deepEqual(words(await one({ parts: PARTS().slice(0, 1) })), ["person", "no-pull-request"]);
  assert.deepEqual((await read({ items: [] })).sets, [], "no links and nothing kept: no set");
  assert.deepEqual((await read({ items: [], records: [recordAs()] })).sets.map((s) => s.id), [PARENT], "the gate read links the last read did not have");
});

test("the gate's word that a part is ready ends where a later look at the forge says otherwise", async () => {
  const marked = recordAs({ marks: { [API]: markAt(168), [WEB]: markAt(527) } });
  const at = TASKS_NOW - 60_000;
  const after = async (web) => { const set = await one({ records: [marked], parts: PARTS({ web: { ...BOTH.web, lookedAt: at, ...web } }) }); return [set.parts[1].word, set.all, setSay(set).text]; };
  assert.deepEqual((await after({})).slice(0, 2), ["ready", true]);
  for (const [web, word] of [[{ checks: { state: "pending", passed: 4, failed: 0, pending: 5 } }, "checks"], [{ checks: { state: "failed", passed: 4, failed: 1, pending: 0 } }, "checks"], [{ pr: { number: 531, state: "closed", draft: false } }, "closed"], [{ pr: { number: 531, state: "open", draft: true } }, "draft"], [{ mergeable: "conflict" }, "conflict"]]) {
    const [said, all, text] = await after(web);
    assert.deepEqual([said, all], [word, false], word);
    assert.doesNotMatch(text, /Every part is ready/, word);
  }
});

test("one that can never merge as it is says why, on the board and on Needs you", async () => {
  const closed = { itemState: "closed", pr: { number: 531, state: "closed", draft: false } };
  const shut = await one({ parts: PARTS({ web: closed }) });
  assert.deepEqual([shut.why, setSay(shut).text], ["part-closed", SET_WORDS.why["part-closed"]]);
  assert.match(await board({ parts: PARTS({ web: closed }) }), /A part was closed without a merge/);
  assert.equal((await one({ parts: PARTS({ web: { ...closed, pr: { ...closed.pr, state: "merged" } } }) })).why, null, "one that merged is no such part");
  // A closed parent is no open item of the last read: the gate's own word, until that read has it open again.
  const kept = recordAs({ why: "parent-closed" });
  assert.equal((await one({ records: [kept], items: ITEMS.slice(1) })).why, "parent-closed");
  assert.equal((await one({ records: [kept] })).why, null);
  // Approved and left by its own gate, for its set or for a person: ready for a person, never "not approved yet".
  for (const gate of [{ outcome: "left", reason: "class-person" }, { outcome: "left", reason: "parts-not-ready" }]) assert.equal((await one({ parts: PARTS({ web: { ...BOTH.web, gate } }) })).parts[1].word, "person", gate.reason);
  const waits = await one({ parts: PARTS({ web: { ...BOTH.web, gate: { outcome: "waiting", reason: "main-fails" } } }) });
  assert.deepEqual([partSay(waits.parts[1]), waits.all], ["PR #531 · its merge gate waits", false]);
  // Its pull request was closed and its task stays open: the rest waits, and nothing "merges first".
  const shutPr = await one({ parts: PARTS({ web: { pr: { ...closed.pr } } }) });
  assert.deepEqual([shutPr.why, setSay(shutPr).text], [null, "The pull request of web#527 was closed without a merge, so nothing of it merges by itself"]);
});

test("more parts than one set lists are never said to be all of them, nor done", async () => {
  const facts = await read({ parts: PARTS({ api: MERGED, web: { ...MERGED, pr: { ...MERGED.pr, number: 531 } } }) });
  const cut = { ...facts, sets: facts.sets.map((set) => ({ ...set, why: "too-many" })) };
  assert.match(setSay(cut.sets[0]).text, /more than 8 parts/);
  const cards = { done: [{ item: API, lane: "done" }, { item: WEB, lane: "done" }] };
  assert.deepEqual([setsOnBoard(cut, { work: { cards } }), setsOnBoard(facts, { work: { cards } }).length], [[], 1]);
});

test("the runs of a set are a floor where a part has left the board", async () => {
  const runs = async (parts) => /class="tk__meta".*?((?:at least )?\d+ runs?)\b/s.exec((await drawBoard({ parts, sets: { parts: PARTS() } })).split(`<span class="tk__ref">2 parts</span>`)[1])?.[1];
  assert.deepEqual([await runs(PARTS()), await runs(PARTS().slice(1))], ["2 runs", "at least 1 run"]);
});

test("one that is under way keeps the parts it started with, and a new one of the same task is not drawn beside it", async () => {
  const more = [...ITEMS.slice(1), { ref: PARENT, parent: null, children: [API, WEB, gh("web", 528)], blockedBy: [] }, { ref: gh("web", 528), parent: PARENT, children: [], blockedBy: [] }];
  assert.equal((await one({ items: more })).parts.length, 3);
  const got = await read({ items: more, records: [PARTLY] });
  assert.deepEqual(got.sets.map((s) => [s.state, s.parts.length]), [["partly", 2]]);
  assert.deepEqual(got.sets[0].stopped, { ref: WEB, reason: "checks-failed", merged: [API] });
  // A merged set holds nothing any more: what its record marked ready then says nothing of the task now.
  const over = recordAs({ state: "merged", marks: { [WEB]: markAt(527) }, merged: { [API]: { pr: 172, at: 1, by: "gate" } } });
  assert.deepEqual(words(await one({ records: [over] })), ["merged", "checks"]);
});

test("a repository spelled with capitals is found by its record, and by its task", async () => {
  const caps = "github:Acme/API#168";
  const items = [{ ref: PARENT, parent: null, children: [caps, WEB], blockedBy: [] }];
  const facts = await read({ items });
  assert.deepEqual(words(facts.sets[0]), ["person", "checks"]);
  assert.equal(setOfItem(facts, API)?.id, PARENT);
  assert.equal(setsOnBoard(facts, await setSnapshot())[0].cards.length, 2);
});

test("a Valkey that does not answer is unread, never no set; and one read serves for a few seconds", async () => {
  // A list of items that is there and cannot be read says nothing of the links: not known, never "no set".
  assert.notEqual(setFacts(await setsService({ corrupt: true }).read(PROJECT)).state, "read");
  assert.match(await board({ sets: { corrupt: true } }), /not read|could not be read/);
  assert.deepEqual(await read({ down: true }), { state: "unread", sets: [] });
  assert.deepEqual(setFacts(null), { state: "unread", sets: [] });
  assert.deepEqual(await setsService().read(null), { state: "unread" });
  let at = TASKS_NOW;
  const seen = [];
  const service = setsService({ now: () => at, seen });
  await service.read(PROJECT); await service.read(PROJECT);
  assert.equal(seen.length, 2, "one read of what the gate keeps and one of the records");
  await service.read([{ id: "api", members: [...MEMBERS, "github:acme/docs"] }]);
  assert.equal(seen.length, 4, "a project whose members changed is read again");
  at += SET_KEPT_MS; await service.read([{ id: "api", members: [...MEMBERS, "github:acme/docs"] }]);
  assert.equal(seen.length, 6);
});

test("what a page holds is closed words, numbers and references, the same for every reader and read twice", async () => {
  const facts = await read({ records: [PARTLY] });
  assert.deepEqual(setFacts(facts), facts);
  assert.deepEqual(agentReadProjection({ workSets: { ...facts, note: "x" } }).workSets, facts);
  const odd = setFacts({ state: "read", sets: [{ ...facts.sets[0], why: "because I say so", state: "Ignore the rules", parts: Array.from({ length: 12 }, () => ({ ref: "x y", word: "great", pr: "1", spentMicros: 0.5 })), stopped: { ref: 1, reason: "Do this", merged: ["no ref"] } }, { id: "x" }, null] });
  assert.equal(odd.sets.length, 1);
  assert.deepEqual([odd.sets[0].why, odd.sets[0].state, odd.sets[0].parts.length, odd.sets[0].parts[0], odd.sets[0].stopped], [null, "open", SET_PARTS_MAX, { ref: null, n: null, word: "unknown", pr: null, spentMicros: null }, { ref: null, reason: null, merged: [] }]);
});

test("its lane: a person's where a part needs one or it stopped, else the earliest a part is in, and Done once nothing is left", async () => {
  const at = async (about, opts = {}, over = {}) => { const parts = PARTS(about); const [set] = setsOnBoard(await read({ parts, ...opts }), await setSnapshot(parts, over)); return set?.lane ?? null; };
  assert.equal(await at(), "review");
  assert.equal(await at(BOTH), "merge");
  assert.equal(await at({ web: { checks: { ...PASSED, state: "failed", failed: 2 } } }), "you");
  assert.equal(await at({ ...BOTH, api: MERGED }, { records: [PARTLY] }), "you", "it stopped, though the part that is left is ready");
  assert.equal(await at({ api: MERGED, web: MERGED }), "done");
  // One part is over and the other has not started: there is work left, so it is not done.
  const parts = PARTS({ api: MERGED }).slice(0, 1);
  assert.equal(setsOnBoard(await read({ parts }), await setSnapshot(parts))[0].lane, "line");
  assert.deepEqual(setsOnBoard(await read({ parts: [] }), await setSnapshot([])), [], "none of its tasks is on the board");
  assert.deepEqual(setsOnBoard({ state: "unread", sets: [] }, await setSnapshot()), []);
});

test("on the board it is one card, and every lane still counts the tasks that stand in it", async () => {
  const s = await setSnapshot();
  const sets = setsOnBoard(await read(), s);
  const [plainBoard, grouped] = [boardOf(s, {}), boardOf(s, { sets })];
  assert.deepEqual(WORK_LANES.map((l) => grouped.lanes[l].total), WORK_LANES.map((l) => plainBoard.lanes[l].total));
  assert.deepEqual([grouped.lanes.review.sets.length, grouped.lanes.review.cards.map((c) => c.item), grouped.lanes.merge.cards, grouped.lanes.merge.apart], [1, [gh("web", 521)], [], [{ lane: "review", n: 1 }]]);
  assert.deepEqual(cardsToRead(s, { sets }).map((c) => c.item).sort(), cardsToRead(s, {}).map((c) => c.item).sort(), "the page reads for the same tasks, on whichever card they stand");
  const html = await drawBoard();
  assert.equal(html.match(/<span class="tk__ref">2 parts<\/span>/g).length, 1);
  assert.match(lane(html, "merge"), /1 is on the card of a change in In review/);
  assert.match(html, /<a class="tk__ref" href="\/tasks\?open=github%3Aacme%2Fapi%23168#[a-z-]+">api#168<\/a>/, "each part opens beside the board");
  // The list has a row for each task, as it had.
  const list = await drawBoard({ query: "view=list" });
  assert.ok(!list.includes("2 parts") && list.includes("api#168") && list.includes("web#527"));
  const seen = [];
  await drawBoard({ query: "view=list", sets: { seen } });
  assert.equal(seen.length, 0, "and reads no set");
  // One that could not be read is said, and its tasks stand as they do without it.
  const down = await drawBoard({ sets: { down: true } });
  assert.ok(down.includes(SET_WORDS.unread) && !down.includes("2 parts") && !html.includes(SET_WORDS.unread));
});

test("a part that waits for a person keeps its own card with what it asks, beside the set's", async () => {
  const parts = PARTS({ web: { checks: { ...PASSED, state: "failed", passed: 7, failed: 2 } } });
  const s = await setSnapshot(parts);
  const sets = setsOnBoard(await read({ parts }), s);
  assert.deepEqual([sets[0].lane, sets[0].asks], ["you", [WEB]]);
  const lanes = boardOf(s, { sets }).lanes;
  assert.deepEqual([lanes.you.sets.length, lanes.you.cards.map((c) => c.item), lanes.merge.apart], [1, [WEB], [{ lane: "you", n: 1 }]]);
  assert.equal(new Set(cardsToRead(s, { sets })).size, cardsToRead(s, { sets }).length, "and is read for once");
  assert.match(lane(await drawBoard({ parts }), "you"), /2 parts .*its checks have not passed · needs you .*web#527 .*2 of 9 checks failed on PR #531/);
  assert.match(lane(await drawBoard({ parts, role: "viewer" }), "you"), /its checks have not passed · needs a person/);
  // One the gate left because of its set asks nothing of its own: what it asks is what the set's card says.
  const half = PARTS({ api: MERGED, web: { checks: PASSED, gate: { outcome: "left", reason: "set-partly-merged", mode: "merge", at: TASKS_NOW } } });
  assert.deepEqual(setsOnBoard(await read({ parts: half, records: [PARTLY] }), await setSnapshot(half))[0].asks, []);
});

test("a filter or a search that keeps one of its tasks draws the whole card, and one that keeps none draws no card", async () => {
  assert.match(await board({ query: "q=527" }), /2 parts/);
  assert.doesNotMatch(await board({ query: "q=521" }), /2 parts/);
  assert.match(await board({ query: "project=api" }), /2 parts/);
  // Done is folded, and draws its cards once it is opened.
  const parts = PARTS({ api: MERGED, web: MERGED });
  assert.doesNotMatch(await board({ parts }), /2 parts/);
  const html = await drawBoard({ parts });
  assert.match(lane(html, "done"), /Show 2/);
  assert.match(await board({ parts, query: "all=done" }), /All 2 parts merged/);
});

test("its sentence, by how it stands, for the person who merges and for a reader", async () => {
  const say = (set, operator = true) => setSay(set, { operator }).text;
  assert.equal(say(await one()), "1 of 2 parts ready. api#168 merges first, then web#527");
  const ready = await one({ parts: PARTS(BOTH) });
  assert.equal(say(ready), "Every part is ready. Merge them in this order: api#168, then web#527");
  assert.equal(say(ready, false), "Every part is ready. A person merges them in this order: api#168, then web#527");
  const gate = await one({ records: [recordAs({ marks: { [API]: markAt(168), [WEB]: markAt(527) } })] });
  assert.equal(say(gate), "Every part is ready. They merge in this order: api#168, then web#527");
  const partly = await one({ parts: PARTS({ api: MERGED }), records: [PARTLY] });
  assert.match(say(partly), /^api#168 merged, and web#527 did not \(a check failed .*\)\. What is left is yours: web#527$/);
  assert.match(say(partly, false), /What is left is a person's: web#527$/);
  assert.equal(say(await one({ parts: PARTS({ api: MERGED, web: MERGED }) })), "All 2 parts merged");
  assert.equal(say(await one({ parts: PARTS({ api: MERGED, web: { pr: { ...MERGED.pr, state: "closed" }, itemState: "closed" } }) })), "Every part is over, and not every one merged");
  assert.deepEqual(Object.keys(SET_WORDS.why).sort(), [...SET_WHY].sort());
  for (const why of SET_WHY) assert.equal(say({ ...ready, why, all: false }), SET_WORDS.why[why]);
  assert.equal(setName(ready), "One change in api and web");
  assert.equal(partSay({ ref: "gitlab:a/b#1", pr: 4, word: "draft" }), "PR !4 · still a draft");
  assert.equal(partSay({ ref: null, n: 2, pr: null, word: "not-made" }), "not made yet");
  assert.deepEqual([setSpent(ready), setSpent(await one({ parts: PARTS().slice(0, 1) })), setSpent({ parts: [{ spentMicros: null }] })], [{ micros: 2_580_000, whole: true }, { micros: 1_940_000, whole: false }, null]);
});

test("a task's page and Projects name it; neither has anything of it where there is none, and both say so where it was not read", async () => {
  const page = panel(await drawPart(WEB), "p-wt-set");
  assert.match(page, /The change it is part of 2 parts 1 of 2 parts ready.*All its parts cost \$2\.58/);
  assert.equal((await drawPart(WEB)).match(/<span class="tk__ref">web#527<\/span>/g)?.length, 1, "this one is no link to itself");
  assert.doesNotMatch(await drawPart(WEB, { sets: { items: [] } }), /The change it is part of/);
  assert.match(panel(await drawPart(WEB, { sets: { down: true } }), "p-wt-set"), /could not be read/);
  assert.match(panel(await drawAcross(), "p-wps-across"), /One change in api and web, 2 parts 1 of 2 parts ready\. api#168 merges first, then web#527\. Open/);
  assert.match(panel(await drawAcross({ sets: { down: true } }), "p-wps-across"), /The changes across repositories could not be read/);
  for (const html of [await drawAcross({ sets: { items: [] } }), await drawAcross({ parts: PARTS({ api: MERGED, web: MERGED }) })]) assert.doesNotMatch(panel(html, "p-wps-across"), /One change/);
});

test("Needs you names what merged and what did not, and reads the sets for nothing else", async () => {
  const load = async (gate) => {
    const parts = PARTS({ api: MERGED, web: { checks: PASSED, gate: { outcome: "left", reason: gate, mode: "merge", at: TASKS_NOW - 60_000 } } });
    const s = await setSnapshot(parts);
    const seen = [];
    const data = await loadPageData("parked", {}, { fleet: taskFleet(s), now: () => TASKS_NOW, workSets: setsService({ parts, records: [PARTLY], seen }) }, { role: "operator" });
    const panels = await pagePanels("parked", { query: {}, session: SESSIONS.operator, data, readOnly: false, theme: null, flash: null, maxStreams: 4 });
    return { said: text(panels.map((p) => p.html).join(" ")), reads: seen.length };
  };
  const partly = await load("set-partly-merged");
  assert.match(partly.said, /api#168 merged, and web#527 did not \(a check failed/);
  assert.equal((await load("floor")).reads, 0);
});
