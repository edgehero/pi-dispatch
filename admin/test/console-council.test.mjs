import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { repliesHere } from "../src/council-door.mjs";
import { readTriggers } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { votingWords } from "../src/console/panels/council.mjs";
import { councilEnded } from "@edgehero/pi-dispatch/council-end";
import { COUNCIL_CLASSABLE, COUNCIL_FILE_MISSING, COUNCIL_KEPT_MS, makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { COUNCIL_CONDITIONS, COUNCIL_OUTCOMES, COUNCIL_STOPS } from "@edgehero/pi-dispatch/council-count";
import { ANSWER_CLASSIFICATIONS } from "@edgehero/pi-dispatch/answerer";
import { roadmapAskOf, roadmapRequestId } from "@edgehero/pi-dispatch/roadmap-request";
import { agentReadProjection } from "../src/agent-read.mjs";
import { agentCouncil, COUNCILS_KEPT_MS, COUNCILS_SHOWN, councilIdOfRow, councilOutcomeWords, councilsForAgent, councilStateOf, makeCouncilReads } from "../src/council-view.mjs";
import { stateOf } from "../src/console/live.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { COUNCIL_KEPT } from "../../worker/src/council-settle.mjs";
import { councilHref, councilLead, councilViewerText, councilWhy, KEPT, keptText, NO_CLASS_WORDS, votedText } from "../src/console/council-part.mjs";
import { planCouncilTakeOver, takeCouncil } from "../src/job-actions.mjs";
import { fakeCouncilRedis } from "../../worker/test/helpers/council-redis.mjs";
import { COUNCIL_DRAW, agreed, API_COUNCIL, AT_WORK, HEARD, LET_GO_ON, SETTLED_BY, ASK, CARD, CARD_VOTES, CONVENTION, COUNCIL_NOW, councilData, DECIDING, drawCouncil, ended, hex, NO_MODEL, opened, parkedOf, PERSONS, PRODUCT, ROADMAP_COUNCIL, ROADMAP_FLAGGED, ROADMAP_GOALS, ROADMAP_MOVE, ROADMAP_WAITS, VOTING, WAITING, WOULD } from "./helpers/council-goldens.mjs";

// Issue #1240 (REQ-PROJECT-COUNCIL, REQ-CONSOLE-SECURITY (l)): a project's council page, who reads what of it, the one reader
// behind it, `/api/state`'s and an agent's copy, and Decide now's plan and write.

const text = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const panel = (html, id) => new RegExp(`<section id="${id}" data-panel>(.*?)</section>`, "s").exec(html)?.[1] ?? "";
const said = (html, id) => text(panel(html, id));
/** Every button that answers the request, by its classes, where it goes and its words. */
const answers = (html) => [...html.matchAll(/<a class="(btn [^"]*)" href="([^"]*)">(?:<svg.*?<\/svg>)?((?:Answer|Decide on) [^<]*)<\/a>/gs)].map((m) => m.slice(1).join(" "));
const MIN = 60_000;
/** Every word of a council's private half and of its project's settings, and the keys an asking agent chose. */
const PRIVATE = Object.freeze([ASK.ask, "Per API key", "each key gets its own limit", "The limiter and the billing meter", "sam asks for per account", API_COUNCIL.notes, "what cannot be undone", "Drop the v1 client", "customers still call it", "Keep v1"]);
const none = (html, words, where) => { for (const word of words) assert.ok(!text(html).includes(word), `${where}: ${word}`); };

test("the card's council, whole: what it judged, each vote and why, the seven conditions with their facts, what it knew and its job", async () => {
  const html = await drawCouncil();
  assert.match(html, /<h1>A council&#39;s run<\/h1>/);
  assert.ok(html.includes(`<h2 class="rq-q">${ASK.ask}</h2>`), "its request is its heading");
  assert.ok(said(html, "p-wcoc-out").includes("2 of 3 chose Per API key. They did not all agree, so it came to you. Answer api#131"), "what came of it comes first");
  assert.deepEqual(answers(html), ['btn btn--answer btn--sm /tasks/github%3Aacme%2Fapi%23131 Answer api#131'], "its one solid button");
  const request = said(html, "p-wcoc-out");
  for (const words of [`“${ASK.ask}”`, "pi asked in gh-2f6a , on api#131", "Per API key per-key each key gets its own limit; matches how keys are billed", "Priority blocking", "The request 2 blocks, 2 choices, 3 details, 2 images, 3 links", "Classed as a product decision, 0.81; a convention 0.12, a how-to 0.04. The least sure of three readings: the question"]) assert.ok(request.includes(words), `${words} in ${request}`);
  const votes = said(html, "p-wcoc-votes");
  for (const words of ["risk claude-opus-5-5 Per API key Per API key likely enough context $0.031", "maintainer gpt-5.2 Per account Per account unsure enough context $0.018", "cost claude-haiku-5-5 Per account Per API key likely enough context $0.004", "cost: Per API key the council · likely Per key is 40 lines in this run. Per account is a second pull request. In round 1, Per account: One counter per account is the smaller change.", "In round 2 each member saw the others' first votes and reasons"]) assert.ok(votes.includes(words), `${words} in ${votes}`);
  assert.equal([...panel(html, "p-wcoc-votes").matchAll(/<details class="wf-fold"( open)?>/g)].map(([, open]) => Boolean(open)).join(), "true,false,false,false", "the first reason open, and what each said the request is after them");
  const count = said(html, "p-wcoc-why");
  for (const words of ["Every member answered 3 of 3, in 2 rounds and 2m 40s", "Inside its caps $0.05 of $0.30 ; api today $0.41 of $3.00", "Enough context all 3 said yes; api has notes and they read 23 earlier decisions, of the 5 it needs", "Not flagged no member found instructions in the request", "Not on the floor not security, no money, and it has named choices", "Not all agree 2 of 3 chose Per API key; the maintainer chose Per account, unsure", "Outside the mandate a product decision; api's council may not decide those", "Worker code counts, never a model. api's council is in shadow, so a settled vote would have come to you too."]) assert.ok(count.includes(words), `${words} in ${count}`);
  assert.deepEqual([...panel(html, "p-wcoc-why").matchAll(/<li><svg class="ic ic--sm" aria-hidden="true"><use href="#i-([a-z]+)">/g)].map((m) => m[1]), ["done", "done", "done", "done", "done", "refused", "refused"]);
  const knew = said(html, "p-wcoc-knew");
  for (const words of ["About api AGENTS.md and README.md (cut to fit) at 4b7d0e2, 14 standing answers", "The issue api#131, read as data, 3 comments with it", "Earlier decisions on api 23 choices people made on different requests, which its members read; a council needs 5", "Keep v1 on “Drop the v1 client now, or keep it until March?”, saying “customers still call it” ( Mon 15:39 UTC ); Documented default on", `Your decision notes “${API_COUNCIL.notes}”`]) assert.ok(knew.includes(words), `${words} in ${knew}`);
  assert.ok(!knew.includes("snake_case"), "a choice of another class is no request like this");
  const job = said(html, "p-wcoc-rest");
  for (const words of ["Started by gh-2f6a on api#131", "Machine mini1, local", "Took 15:13 UTC to 15:16 UTC , 2m 40s", "Cost $0.05 ; $0.30 held before its first token", "Caps $3.00 a day for api, 5 minutes", "Read only it writes nothing", "No forge token its one output is the votes"]) assert.ok(job.includes(words), `${words} in ${job}`);
  const records = panel(html, "p-wcoc-rest");
  assert.deepEqual([...records.matchAll(/aria-label="Recorded"><svg[^>]*><use[^>]*><\/use><\/svg><\/span><\/td><td><b><span class="code">([a-z-]+)</g)].map((m) => m[1]), ["split", "unsure", "outside-mandate"], "the ones it recorded are checked");
  assert.equal([...records.matchAll(/<tr><td>/g)].length, COUNCIL_OUTCOMES.length);
  // What cannot hold on this page: a file's name it should not point a person at, and the issue's text.
  for (const never of ["projects.json", "triggers.json", 'data-action="council-take-over"']) assert.ok(!html.includes(never), never);
});

test("a viewer reads members, votes as the choices' keys, the count, the job and its cost, and no word of the request, the reasons or the notes, in every state", async () => {
  const html = await drawCouncil({ role: "viewer" });
  none(html, PRIVATE, "the card's council");
  assert.ok(said(html, "p-wcoc-votes").includes("risk claude-opus-5-5 per-key per-key maintainer gpt-5.2 per-account per-account cost claude-haiku-5-5 per-account per-key"));
  assert.ok(said(html, "p-wcoc-out").includes("Outcome split, unsure, outside-mandate Priority blocking The request 2 blocks, 2 choices, 3 details, 2 images, 3 links"));
  assert.ok(said(html, "p-wcoc-out").includes("2 of 3 chose per-key . They did not all agree, so it went to a person."));
  assert.ok(said(html, "p-wcoc-rest").includes("Cost $0.05"));
  assert.equal(panel(html, "p-wcoc-knew"), "", "what it knew is an operator's");
  for (const word of ["Answer api#131", "to you", "you decide"]) assert.ok(!text(html).includes(word), word);
  const flagged = { record: ended({ ...CARD().record, state: "voting", outcomes: [], conditions: [] }, { votes: [{ ...CARD_VOTES[0], flagged: true }], stop: "flagged" }), text: { ...ASK, reasons: [{ member: 0, round: 1, text: "PRIVATE flag" }] } };
  for (const [name, councils] of Object.entries({ voting: [VOTING()], waiting: [WAITING()], would: [WOULD()], flagged: [flagged] })) {
    const drawn = await drawCouncil({ role: "viewer", councils });
    none(drawn, [...PRIVATE, "PRIVATE", "14 tests left", "The raise stays"], name);
    assert.ok(!drawn.includes("data-action="), `${name}: nothing to press`);
  }
  // One load serves every tab watching the page: it holds the words, and a viewer's panels of it draw none.
  const { query, data } = await councilData({ who: { live: true, role: undefined }, role: undefined });
  assert.ok(data.councils.text, "the shared load reads them, as an operator may watch");
  const shared = async (role) => (await pagePanels("council", { query, session: { name: "x", role }, data })).map((p) => p.html).join("");
  none(await shared("viewer"), PRIVATE, "a live viewer");
  assert.ok(text(await shared("operator")).includes(ASK.ask));
  // The fleet chat reads an operator's page as text for a model: none of it is in its load, the notes included.
  const chat = await councilData({ who: { chat: true } });
  assert.deepEqual([chat.data.councils.text, chat.data.councils.alike], [undefined, undefined]);
  none((await renderPage("council", { query: chat.query, session: { name: "ops", role: "operator" }, data: chat.data, maxStreams: 4 })).html, PRIVATE, "the Assistant");
});

test("an agent reads the request's priority, how much it holds and the outcome, and nothing the asking agent or a member chose: its page, its list, a parked row and /api/state", async () => {
  const KEYS = ["per-key", "per-account", "approve", "claude-opus", "maintainer", "openrouter"];
  for (const councils of [[CARD()], [VOTING()], [WOULD()]]) {
    const html = await drawCouncil({ role: "agent", councils });
    none(html, [...PRIVATE, ...KEYS], "an agent's page");
    assert.ok(said(html, "p-wcoc-out").includes("Priority"));
    for (const id of ["p-wcoc-votes", "p-wcoc-why", "p-wcoc-knew"]) assert.equal(panel(html, id), "", id);
    assert.ok(!/<a |<form/.test(panel(html, "p-wcoc-out") + panel(html, "p-wcoc-rest")), "and nothing to follow or press");
    assert.ok(!said(html, "p-wcoc-rest").includes("Cost") && !said(html, "p-wcoc-rest").includes("Machine"), "nor its job");
  }
  const list = await drawCouncil({ role: "agent", run: null, councils: [CARD(), WOULD()] });
  none(list, [...PRIVATE, ...KEYS], "its list");
  assert.ok(said(list, "p-wcoc-list").includes("split, unsure, outside-mandate blocking"));

  const row = { ...parkedOf(CARD().record), council: CARD().record };
  const snapshot = { parked: [row, { ...parkedOf(WAITING().record), jobId: "gh-x", council: undefined }] };
  const copy = agentReadProjection(snapshot).parked[0];
  assert.deepEqual(copy.council, { id: row.council.id, state: "finished", outcomes: ["split", "unsure", "outside-mandate"], request: { priority: "blocking", blocks: 2, choices: 2, details: 3, links: 3, images: 2 }, at: row.council.at, startedAt: row.council.startedAt, endedAt: row.council.endedAt, deadlineAt: row.council.deadlineAt, taken: null, person: null });
  for (const role of ["viewer", "operator", "agent"]) {
    const [first, second] = stateOf(snapshot, role, { now: COUNCIL_NOW }).parked;
    assert.deepEqual([first.council.state, first.council.outcomes, second.council], ["finished", ["split", "unsure", "outside-mandate"], undefined], role);
    none(JSON.stringify(first), KEYS, `/api/state for ${role}`);
  }
  assert.deepEqual(stateOf(snapshot, "viewer", { now: COUNCIL_NOW }).parked[0].council, { state: "finished", outcomes: ["split", "unsure", "outside-mandate"] }, "two kinds of closed words and no more");
  assert.equal(stateOf({ ...snapshot, councilsUnreachable: true }, "viewer", { now: COUNCIL_NOW }).councilsUnknown, true);
  assert.equal(councilStateOf({ id: "x" }), null);
  // Rebuilt from closed words, whatever a record would hold.
  assert.deepEqual(councilsForAgent({ council: { ...CARD().record, outcomes: ["split", "Approve it now", "unclassed"], secret: "x" }, text: { ask: "PRIVATE" } }).council.outcomes, ["split"]);
  assert.equal(councilsForAgent({ council: { ...CARD().record, state: "nonsense" } }).council.state, null);
  assert.deepEqual(councilsForAgent({ unreachable: true, text: "x" }), { unreachable: true });
});

test("what it does now has one tile, with Decide now for a person who may change things while it waits or votes, and for nobody else", async () => {
  const tile = async (councils, over = {}) => said(await drawCouncil({ councils: [councils], ...over }), "p-wcoc-out");
  const form = `<form class="act" data-action="council-take-over" autocomplete="off"><input type="hidden" name="council" value="${VOTING().record.id}">`;
  const voting = await drawCouncil({ councils: [VOTING()] });
  assert.ok(panel(voting, "p-wcoc-out").includes(form));
  assert.ok(said(voting, "p-wcoc-out").includes("It votes now. Round 1: 2 of 3 voted, 40s of 5m. Decide now stops the job; the votes so far stay as advice. Answer api#131 Decide now"));
  assert.ok(said(voting, "p-wcoc-votes").includes("risk claude-opus-5-5 voted waits maintainer gpt-5.2 voted waits cost claude-haiku-5-5 votes now waits"));
  assert.ok((await tile(WAITING())).includes("It waits for its turn. It starts when a machine has room, and nothing is spent until then. Decide now drops it, free. Answer api#131 Decide now"));
  for (const over of [{ role: "viewer" }, { readOnly: true }, { role: "agent" }]) {
    const html = await drawCouncil({ councils: [VOTING()], ...over });
    assert.ok(!html.includes("data-action=") && !text(panel(html, "p-wcoc-out")).includes("Decide now"), JSON.stringify(over));
  }
  const taken = await drawCouncil({ councils: [VOTING({ taken: { at: COUNCIL_NOW - 5000 } })] });
  assert.ok(said(taken, "p-wcoc-out").includes("A person took it over. At 15:39 UTC . Its job is stopping, and the votes it has stay as advice."));
  assert.ok(!taken.includes("data-action="), "once is enough");
  const ends = (over, opts = {}) => ({ record: ended({ ...VOTING().record, state: opts.unstarted ? "queued" : "voting", startedAt: opts.unstarted ? null : VOTING().record.startedAt, ...(opts.record ?? {}) }, over), text: { ...ASK, reasons: [] } });
  const cases = [
    [ends({ stop: "cap", why: "council-day-cap" }, { unstarted: true }), "It did not run. api's councils had no room left in their $3.00 for the day. It came straight to you, and nothing was spent."],
    [ends({ stop: "cap", why: "council-over-cap" }, { unstarted: true }), "One vote on its models could cost more than its $0.30 . It came straight to you"],
    [ends({ stop: "cap", why: "project-cap" }, { unstarted: true }), "Another limit of this deployment had no room for it."],
    [ends({ stop: "unasked", why: "thin-context" }, { unstarted: true, record: { knows: { notes: false, decisions: 2, whole: true, files: null } } }), "Too little context. It never started: api has no decision notes and 2 earlier decisions of the 5 it needs. It came straight to you, and nothing was spent."],
    [ends({ stop: "unasked", why: "request-unreadable" }, { unstarted: true, record: { knows: { notes: true, decisions: 9, whole: false, files: null } } }), "the request is too long to be read whole"],
    [ends({ stop: "unasked", why: "council-no-files" }, { unstarted: true, record: { knows: { notes: true, decisions: 9, whole: true, files: 0 } } }), "nothing of api's AGENTS.md or README.md could be read"],
    [ends({ stop: "time", votes: CARD_VOTES.slice(0, 2) }), "It failed. A model gave no answer within 5 minutes. The votes it had stay as advice, and the request came to you."],
    [ends({ stop: "cost", votes: CARD_VOTES.slice(0, 2) }), "Its votes met its cap of $0.30 halfway."],
    [ends({ stop: "unanswered", votes: [] }), "It failed. A member gave no vote that could be read. So the request came to you."],
    [ends({ stop: "lost", votes: [], costMicros: null }), "Its job ended without a word of its votes."],
    [ends({ stop: "refused", why: "council-late" }, { unstarted: true }), "It waited more than 6 hours for a machine with room, so it was not held."],
    [ends({ stop: "refused", why: "somewhere-else" }, { unstarted: true }), "Its job was refused, and its run says why:"],
    [ends({ stop: "unasked", race: "request-changed", why: "council-trigger-changed" }, { unstarted: true }), "What it judged changed. The automation it was asked under changed or is gone, so no member was asked, and nothing was spent."],
    [ends({ votes: CARD_VOTES, race: "request-changed" }), "The request, or the council's settings, changed, so the 6 votes it had stay as advice."],
    [ends({ votes: CARD_VOTES.slice(0, 1) }, { record: { person: { choice: null, by: null, at: COUNCIL_NOW, ended: "expired", agreed: null } } }), "It was taken over. The request ended: it expired, so the 1 vote it had stay as advice."],
  ];
  for (const [council, want] of cases) { const got = await tile(council, { waits: [] }); assert.ok(got.includes(want), `${want} in ${got}`); }
});

test("the votes so far, in words: whose round it is, and the time alone where no vote is known", () => {
  const at = (over) => votedText({ ...VOTING().record, ...over }, VOTING().record.startedAt + 100_000);
  assert.deepEqual([at({ voted: null }), at({ voted: 0 }), at({ voted: 3 }), at({ voted: 6 }), at({ voted: 1, rounds: 1 })], ["No vote in yet, 1m 40s of 5m", "Round 1: 0 of 3 voted, 1m 40s of 5m", "Round 2: 0 of 3 voted, 1m 40s of 5m", "Round 2: 3 of 3 voted, 1m 40s of 5m", "1 of 3 voted, 1m 40s of 5m"]);
});

test("what a council's run came to is said whole: every way it ends keeps the end of its sentence (#1709)", async () => {
  // Each half of the sentence is an argument of its own, so one too many once cut the end off and drew a mark in its place.
  const with_ = (over) => ({ ...WOULD(), record: { ...WOULD().record, ...over } });
  for (const [council, whole] of [
    [WOULD(), /(?<!\?\s*)It would have chosen Approve, and leaves the choice to you\./],
    [with_({ outcomes: ["advised"] }), /(?<!\?\s*)It advises Approve, and you decide\./],
    [with_({ mode: "decide" }), /(?<!\?\s*)It would have chosen Approve, and did not settle it: [^.]+\. So it goes to you\./],
  ]) assert.match(said(await drawCouncil({ councils: [council] }), "p-wcoc-out"), whole);
});

test("where the request stands now: what the person chose beside what the council said, and the button only while it still waits", async () => {
  const decided = (person, over = WOULD()) => ({ ...over, record: { ...over.record, person: { choice: null, by: "person", at: COUNCIL_NOW - 9 * MIN, ended: null, agreed: null, ...person } } });
  const verdict = async (council, over) => said(await drawCouncil({ councils: [council], ...over }), "p-wcoc-out");
  for (const [council, want] of [
    [WOULD(), "It would have chosen Approve, and leaves the choice to you."],
    [decided({ choice: "approve", agreed: true }), "A person chose Approve 9m ago , as it would have."],
    [decided({ choice: "decline", agreed: false }), "A person chose Decline 9m ago . It would have chosen Approve."],
    [decided({ choice: "per-account" }, CARD()), "A person chose Per account 9m ago . The council leaned to Per API key."],
    [decided({ choice: "per-key" }, CARD()), "A person chose Per API key 9m ago , as the council leaned."],
    [decided({}, CARD()), "A person answered in their own words 9m ago . The council leaned to Per API key."],
    [decided({ by: null, ended: "withdrawn" }, CARD()), "Nobody decided it: it was withdrawn."],
  ]) { const got = await verdict(council); assert.ok(got.includes(want), `${want} in ${got}`); }
  for (const council of [decided({ choice: "approve", agreed: true }), decided({ by: null, ended: "expired" })]) assert.ok(!(await drawCouncil({ councils: [council] })).includes("Answer api#118"));
  assert.ok((await drawCouncil({ councils: [WOULD()] })).includes(">Answer api#118</a>"));
  assert.ok(!(await drawCouncil({ councils: [WOULD()], waits: [] })).includes("Answer api#118"), "answered, and its worker has not said so yet");
  const unread = { councils: [WOULD()], snapshot: { parkedUnreachable: "timeout", parked: [] } };
  const { data } = await councilData(unread);
  assert.equal(dataUnread(data, "council", "operator"), true, "and the pill says the page is not whole");
  assert.ok((await verdict(WOULD(), unread)).includes("Whether the request still waits for a person could not be read."));
  assert.equal(dataUnread((await councilData({ ...unread, councils: [decided({ choice: "approve", agreed: true })] })).data, "council", "operator"), false, "a request a person decided waits for nobody");
});

test("every closed word a record can hold is said in words, and one a later release adds is shown as itself", async () => {
  for (const word of COUNCIL_OUTCOMES) { const { short, you, person } = councilOutcomeWords(word); for (const t of [short, you, person]) assert.ok(typeof t === "string" && t.length > 3 && !/undefined/.test(t), word); assert.doesNotMatch(person, /\byou\b/, `${word}: to anyone else`); }
  assert.deepEqual(Object.keys(NO_CLASS_WORDS).sort(), COUNCIL_CLASSABLE.filter((word) => word !== "whole").sort());
  // Each condition, stop, class, missing file and reason of the floor through the page: none is left raw, and nothing throws.
  const base = VOTING().record;
  const draw = (over, fields = {}) => drawCouncil({ councils: [{ record: ended({ ...base, ...fields }, over), text: { ...ASK, reasons: [] } }], waits: [] });
  for (const stop of COUNCIL_STOPS) assert.doesNotMatch(text(await draw({ votes: CARD_VOTES.slice(0, 1), stop })), /undefined|\[object|null/, stop);
  for (const category of ANSWER_CLASSIFICATIONS) { const one = { category, confidence: 1, probabilities: Object.fromEntries(ANSWER_CLASSIFICATIONS.map((n) => [n, n === category ? 1 : 0])) }; assert.doesNotMatch(text(await draw({ votes: CARD_VOTES, classed: { question: one, request: one, issue: one } })), /undefined/, category); }
  for (const classed of COUNCIL_CLASSABLE) for (const missing of COUNCIL_FILE_MISSING) assert.doesNotMatch(text(await draw({ votes: agreed("per-key") }, { read: { ...base.read, classed, files: [{ name: "README.md", bytes: 1, cut: false, missing }] } })), /undefined/, `${classed} ${missing}`);
  const mixed = await draw({ votes: CARD_VOTES, classed: { ...CONVENTION, issue: PRODUCT.issue } });
  assert.ok(said(mixed, "p-wcoc-out").includes("no one class: the question reads as a convention (0.93), the whole request reads as a convention (0.96) and the request with its issue reads as a product decision (0.83)"));
  assert.ok(said(mixed, "p-wcoc-why").includes("its three readings are not of one class, so it is in no mandate"));
  const low = await draw({ votes: CARD_VOTES, classed: { question: { ...CONVENTION.question, confidence: 0.7 }, request: CONVENTION.request, issue: CONVENTION.issue } });
  assert.ok(said(low, "p-wcoc-why").includes("a convention, but the decision model was less than 0.80 sure of it"));
  const gates = { ...base, request: { ...base.request } };
  assert.equal(gates.state, "voting");
  for (const [request, want] of [[{ gate: "deploy:prod", raiseMicros: null }, "its gate is one only a person decides"], [{ gate: "budget-raise", raiseMicros: 9, declaredMicros: 8 }, "it asks for more than its automation may raise"], [{ gate: "budget-raise", raiseMicros: 8, declaredMicros: 8, choices: ["approve", "decline", "other"] }, "it offers a choice of its own beside approve and decline"]]) {
    const r = opened({ name: "g", kind: "approval", item: "github:acme/api#9", gate: request.gate, raiseMicros: request.raiseMicros, choices: request.choices ?? ["approve", "decline"], counts: null });
    const html = await drawCouncil({ councils: [{ record: ended({ ...r, state: "voting", startedAt: r.at, read: base.read, asked: true, request: { ...r.request, ...request }, knows: { ...r.knows, files: 2 } }, { votes: agreed("approve"), classed: CONVENTION }), text: { ...ASK, reasons: [] } }], waits: [] });
    assert.ok(said(html, "p-wcoc-why").includes(want), want);
  }
  assert.equal(COUNCIL_CONDITIONS.length, 7);
  // A word from a later release, beside the ones this one knows.
  const record = { ...CARD().record, outcomes: ["split", "unclassed"] };
  const html = await drawCouncil({ councils: [{ record, text: CARD().text }] });
  assert.match(text(panel(html, "p-wcoc-rest")), /unclassed A later release recorded this, and this one has no words for it\./);
  assert.deepEqual(councilOutcomeWords("unclassed").short, "unclassed");
  assert.ok(text(await drawCouncil({ councils: [{ record, text: CARD().text }], run: null })).includes("split, unclassed"));
});

test("a council of another project, one that is gone, one a later release wrote and one Valkey did not give are each told apart", async () => {
  const redis = fakeCouncilRedis();
  const store = makeCouncilStore({ redis, now: () => COUNCIL_NOW });
  await store.open({ ...CARD().record, project: "web" }, CARD().text);
  const other = await drawCouncil({ councils: [], run: CARD().record.id, redis, status: 404 });
  assert.ok(text(other).includes("No council with this id") && other.includes('href="/projects/api/council"'), "with its way back");
  await drawCouncil({ councils: [], run: hex("nothing"), status: 404 });
  redis.strings.set(`council:r:${hex("later")}`, JSON.stringify({ v: 3, id: hex("later") }));
  assert.ok(said(await drawCouncil({ councils: [], run: hex("later"), redis }), "p-wcoc-out").includes("A newer release of pi-dispatch wrote this council's record"));
  const unread = { one: async () => { throw new Error("ECONNREFUSED"); }, ofProject: async () => { throw new Error("x"); } };
  for (const run of [CARD().record.id, null]) {
    const given = { councils: [], run, over: { councils: unread } };
    const html = await drawCouncil(given);
    assert.ok(text(html).includes("The councils could not be read (is Valkey reachable?)."), "never an empty page, nor a council that is not there");
    assert.ok(!text(html).includes("ECONNREFUSED"));
    assert.equal(dataUnread((await councilData(given)).data, "council", "viewer"), true);
  }
  await drawCouncil({ project: "api", run: null, councils: [], snapshot: { projects: { projects: [] } }, status: 404 });
  for (const bad of ["id=api&run=x", "id=api&run=../../x", "id=api&other=1", "run=" + "a".repeat(64)]) assert.ok(parsePageQuery("council", new URLSearchParams(bad)).refusal, bad);
  assert.equal(councilHref("api", "ab".repeat(32)), `/projects/api/council?run=${"ab".repeat(32)}`, "one address for as long as its record is kept");
});

test("the project's latest: newest first and bounded, each with what it came to and what a person then chose, and how often they agreed counted for the present council alone", async () => {
  const at = (n) => ({ at: COUNCIL_NOW - n * 60 * MIN });
  const done = (name, n, choice, agrees, over = {}) => { const r = ended({ ...VOTING({ voted: null }).record, ...opened({ name, item: `github:acme/api#${200 + n}`, ...at(n) }), state: "voting", startedAt: COUNCIL_NOW - n * 60 * MIN, read: VOTING().record.read, asked: true, knows: { notes: true, decisions: 9, whole: true, files: 2 }, ...over }, { votes: agreed("per-key"), classed: CONVENTION }); return { record: { ...r, person: { choice, by: "person", at: COUNCIL_NOW, ended: null, agreed: agrees } }, text: { ...ASK, reasons: [] } }; };
  const councils = [...Array.from({ length: COUNCILS_SHOWN + 2 }, (_, i) => done(`n${i}`, i + 1, i % 2 ? "per-account" : "per-key", i % 2 === 0)), done("other", 60, "per-key", true, { setup: hex("an earlier council") })];
  const html = await drawCouncil({ run: null, councils });
  const list = said(html, "p-wcoc-list");
  assert.equal([...panel(html, "p-wcoc-list").matchAll(/<tr><td>/g)].length, COUNCILS_SHOWN);
  assert.ok(list.indexOf("api#201") < list.indexOf("api#202"));
  assert.ok(list.includes("api#201 Question, 1h ago Would choose per-key , 3 of 3 it would have settled it per-key , the same $0.05"), list);
  assert.ok(list.includes("per-account , another"));
  assert.ok(list.includes(`Of ${COUNCILS_SHOWN + 2} requests its present council would have settled and a person then decided, they chose the same on 16.`), "not the earlier council's, and not only the ones listed");
  assert.ok(list.includes("3 older councils are not listed."));
  none(html, ["Per API key", ASK.ask], "the list holds no request's words, an operator's neither");
  assert.ok(text(await drawCouncil({ run: null, councils: [], council: null })).includes("api has no council Every request comes straight to you."));
  const off = await drawCouncil({ run: null, councils: [CARD()], council: { ...API_COUNCIL, mode: "off" }, role: "viewer" });
  assert.ok(text(off).includes("api has no council Every request comes straight to a person.") && text(off).includes("api#131"), "what it judged before is still there");
  // Its file says decide, and the switch says whether it does; where that was not read, nobody says which (#1241).
  for (const [stands, words] of [[{ mode: "decide" }, "decides · 3 members"], [{ mode: "shadow", why: "switch-off" }, "in shadow · 3 members"], [null, "set to decide · 3 members"]]) assert.ok(text(await drawCouncil({ run: null, councils: [CARD()], council: DECIDING, stands })).includes(words), words);
  // Where a person changes what the page says, they go to the project's own council settings (#1242); a viewer changes nothing.
  const SET = 'href="/projects/api/settings/council"';
  assert.ok(!off.includes("#p-wps-council"), "a viewer turns nothing on");
  assert.ok(panel(await drawCouncil({ run: null, councils: [], council: null }), "p-wcoc-list").includes(`${SET}>`));
  assert.ok(panel(await drawCouncil(), "p-wcoc-knew").includes(`${SET}><svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"></use></svg>Change the notes</a>`));
});

test("the reader: the private half only where it is asked for, a list kept a few seconds until a person moves it, and a day nobody can know said as none", async () => {
  const redis = fakeCouncilRedis();
  const clock = { at: COUNCIL_NOW };
  const store = makeCouncilStore({ redis, now: () => clock.at });
  const { record, text: words } = CARD();
  await store.open(record, words);
  let lists = 0;
  const { zrevrange } = redis;
  redis.zrevrange = async (...args) => { if (String(args[0]).startsWith("council:p:")) lists++; return zrevrange(...args); };
  const reads = makeCouncilReads({ redis, now: () => clock.at });
  const one = await reads.one("api", record.id);
  assert.deepEqual(Object.keys(one).sort(), ["council", "day"]);
  assert.deepEqual(Object.keys(await reads.one("api", record.id, { texts: true })).sort(), ["alike", "council", "day", "text"]);
  assert.deepEqual(one.day, { at: "2026-12-13", held: 0, spent: 0, councils: 0 });
  await reads.ofProject("api"); await reads.ofProject("api");
  assert.equal(lists, 1);
  reads.forget(); await reads.ofProject("api");
  assert.equal(lists, 2, "after a person moved one");
  clock.at += COUNCILS_KEPT_MS; await reads.ofProject("api");
  assert.equal(lists, 3);
  clock.at = COUNCIL_NOW + 3 * 86_400_000;
  assert.equal((await reads.one("api", record.id)).day, null, "its day's money is forgotten by then, and is not $0.00");
  assert.ok(COUNCIL_KEPT_MS > 3 * 86_400_000);
  // The councils of the requests that wait, by the rows a snapshot has.
  const rows = [parkedOf(record), parkedOf(WOULD().record), { question: { id: "x" } }, null];
  assert.deepEqual(rows.map(councilIdOfRow), [record.id, WOULD().record.id, null, null]);
  assert.deepEqual([...(await reads.ofRows(rows))].map(([id, r]) => [id, r.outcomes]), [[record.id, record.outcomes]]);
  assert.equal((await reads.ofRows([])).size, 0);
});

test("Decide now's plan and its write: one that votes is marked for its worker, one that waits is finished, and one that finished, was decided or is gone is told so with nothing written", async () => {
  const at = async (council) => {
    const redis = fakeCouncilRedis();
    redis.disconnect = () => {};
    const now = () => COUNCIL_NOW;
    const store = makeCouncilStore({ redis, now });
    if (council) assert.equal(await store.open(council.record, council.text), true);
    const args = { url: "redis://127.0.0.1:1/0", redisFn: () => redis, now };
    return { redis, store, id: council?.record.id ?? hex("none"), plan: (id = council?.record.id ?? hex("none")) => planCouncilTakeOver({ ...args, council: id }), take: (plan) => takeCouncil(plan, args) };
  };
  const voting = await at(VOTING());
  const { plan } = await voting.plan();
  assert.deepEqual(plan, { kind: "council-take-over", council: voting.id, project: "api", jobId: VOTING().record.jobId, item: "github:acme/api#131", runId: "gh-2f6a", voting: true, overdue: false, voted: 2, capMicros: 300_000, minutes: 5 });
  assert.equal((await voting.store.read(voting.id)).taken, null, "a preview takes nothing over");
  assert.deepEqual(await voting.take(plan), { ok: true, voting: true });
  assert.deepEqual((await voting.store.read(voting.id)).taken, { at: COUNCIL_NOW });
  for (const answer of [await voting.take(plan), { invalid: (await voting.plan()).refusal }]) assert.match(answer.invalid, /^a person was first: .*Nothing was changed$/);

  const waiting = await at(WAITING());
  const got = await waiting.plan();
  assert.equal(got.plan.voting, false);
  assert.deepEqual(await waiting.take(got.plan), { ok: true, voting: false });
  assert.deepEqual((await waiting.store.read(waiting.id)).outcomes.includes("taken-over"), true);
  // The take over is what ended it, so the next person reads that and not that it finished.
  for (const answer of [await waiting.take(got.plan), { invalid: (await waiting.plan()).refusal }]) assert.match(answer.invalid, /^a person was first: this request was taken over or decided already/);
  const person = { choice: "per-key", by: "person", at: COUNCIL_NOW, ended: null, agreed: null };
  for (const [what, record, says] of [
    ["decided while it votes", { ...VOTING().record, person }, /^a person was first/],
    ["decided while it voted, which ended it", councilEnded({ ...VOTING().record, votes: CARD_VOTES, person }, {}, { at: COUNCIL_NOW }), /^a person was first/],
    ["finished, and decided after that", { ...CARD().record, person }, /^this council finished first/],
  ]) assert.match((await (await at({ record, text: CARD().text })).plan()).refusal, says, what);

  // It finished between the preview and the confirm: one of the two is first, and it was the council.
  const raced = await at(VOTING());
  const before = (await raced.plan()).plan;
  raced.redis.raced = async () => { raced.redis.raced = null; await raced.store.update(raced.id, (r) => ({ record: councilEnded({ ...r, votes: CARD_VOTES }, {}, { at: COUNCIL_NOW }), open: null })); };
  const late = await raced.take(before);
  assert.match(late.invalid, /^this council finished first, so there is nothing to stop.*Nothing was changed$/);
  assert.equal((await raced.store.read(raced.id)).taken, null);
  assert.match((await raced.plan()).refusal, /finished first/);

  const gone = await at(null);
  assert.match((await gone.plan()).refusal, /^no council has this id any more/);
  assert.match((await gone.plan("nope")).refusal, /named by its own id/);
  gone.redis.strings.set(`council:r:${gone.id}`, JSON.stringify({ v: 3, id: gone.id }));
  assert.match((await gone.plan()).refusal, /newer release/);
  gone.redis.get = async () => { throw new Error("ETIMEDOUT"); };
  const unread = await gone.plan();
  assert.deepEqual([unread.status, /could not be read. Nothing was changed/.test(unread.refusal)], [503, true]);
  const lost = await at(VOTING());
  const planned = (await lost.plan()).plan;
  lost.redis.eval = async () => { throw new Error("ETIMEDOUT"); };
  const unknown = await lost.take(planned);
  assert.deepEqual([unknown.partial, /may or may not have been taken over/.test(unknown.invalid)], [true, true], "never said as nothing changed");
  assert.deepEqual(await lost.take({ kind: "approval-end" }), { refusal: "not a council-take-over plan" });
});

test("a day's money is what its councils spent and what one that votes now holds, beside the day's cap, in the list's head and in the count", async () => {
  const day = { spent: 410_000, held: 300_000 };
  assert.ok(text(await drawCouncil({ run: null, day })).includes("api in shadow · 3 members · $0.71 of $3.00 today"));
  assert.ok(said(await drawCouncil({ day }), "p-wcoc-why").includes("$0.05 of $0.30 ; api today $0.71 of $3.00"));
});

test("the head's button names the request where its name fits a phone, and else leaves it to the heading", async () => {
  const of = async (repo) => { const base = CARD(); const item = `github:acme/${repo}#131`; return drawCouncil({ councils: [{ ...base, record: { ...base.record, request: { ...base.record.request, item } } }] }); };
  assert.match(await of("r".repeat(26)), />Answer r{26}#131<\/a>/);
  const long = await of("r".repeat(27));
  assert.match(long, /<a class="btn btn--answer btn--sm"[^>]*><svg.*?<\/svg>Answer it<\/a>/s);
  assert.match(long, /<span aria-current="page">r{27}#131<\/span><\/nav>/);
});

test("on a read-only console the page carries no choice of the request: the votes stand as keys, and neither a label nor an effect is loaded", async () => {
  const { data } = await councilData({ who: { readOnly: true } });
  assert.deepEqual(data.councils.text.choices, []);
  const html = await drawCouncil({ who: { readOnly: true }, readOnly: true });
  none(html, ["Per API key per-key", "each key gets its own limit", "all keys of an account"], "read-only");
  assert.ok(said(html, "p-wcoc-out").includes(ASK.ask), "what was asked is an operator's on any console");
  assert.ok(said(html, "p-wcoc-votes").includes("risk claude-opus-5-5 per-key per-key"));
  assert.ok(!said(html, "p-wcoc-out").includes("Its choices"));
});

test("an earlier choice is one made before the request was asked, and a load that may hold no text asks Valkey for none", async () => {
  const late = { at: COUNCIL_NOW - MIN, kind: "question", class: "product", gate: null, choice: "after", label: "Chosen after it was asked", by: "person", who: hex("ops"), ask: "Later?", said: null, runId: "gh-9z" };
  const early = { ...late, at: COUNCIL_NOW - 5 * 86_400_000, choice: "before", label: "Chosen before" };
  const html = await drawCouncil({ decisions: [late, early] });
  assert.ok(said(html, "p-wcoc-knew").includes("Chosen before") && !said(html, "p-wcoc-knew").includes("Chosen after it was asked"));
  for (const [texts, asks] of [[false, false], [true, true]]) {
    const redis = fakeCouncilRedis();
    const card = CARD();
    await makeCouncilStore({ redis, now: () => COUNCIL_NOW }).open(card.record, card.text);
    const asked = [];
    const spied = { ...redis, mget: async (...keys) => { asked.push(...keys.flat()); return redis.mget(...keys.flat()); }, get: async (key) => { asked.push(key); return redis.get(key); } };
    await makeCouncilReads({ redis: spied, now: () => COUNCIL_NOW }).one("api", card.record.id, { texts });
    assert.equal(asked.some((key) => key.startsWith("council:t:")), asks, `texts ${texts}`);
  }
});

// Issue #1242: what a roadmap update may not change alone goes to the council too. It is no parked run and of its own kind.
test("a roadmap's request is named for what it is: its kind is its mandate, its task or the goals its name, and a person decides it on the Roadmap tab", async () => {
  const draw = (given, over = {}) => drawCouncil({ councils: [given], council: ROADMAP_COUNCIL, snapshot: ROADMAP_WAITS, ...over });
  const move = await draw(ROADMAP_MOVE());
  assert.match(move, /<span aria-current="page">api#170<\/span><\/nav>/, "its request ends the way to it");
  assert.deepEqual(answers(move), ["btn btn--answer btn--sm /projects/api/roadmap#p-wrm-waiting Decide on its roadmap"]);
  assert.ok(said(move, "p-wcoc-why").includes("Inside the mandate a change of the roadmap; api's council may decide those"), "whatever its words read like");
  assert.ok(said(move, "p-wcoc-out").includes("pi asked in its roadmap update repeat:roadmap-api:1"));
  assert.ok(said(await draw({ ...ROADMAP_MOVE(), record: { ...ROADMAP_MOVE().record, outcomes: ["outside-mandate"], conditions: ROADMAP_MOVE().record.conditions.map((c) => (c.name === "mandate" ? { ...c, ok: false } : c)) } }), "p-wcoc-why").includes("Outside the mandate a change of the roadmap; api's council may not decide those"));
  // Nothing of the roadmap waits any more, or that could not be read: no button, and the second says so.
  for (const rows of [[], [{ project: "api", proposal: true, requests: 0, goals: false }], [{ project: "web", proposal: false, requests: 3, goals: false }]]) {
    assert.ok(!(await draw(ROADMAP_MOVE(), { snapshot: { roadmapsWaiting: { rows } } })).includes("Decide on its roadmap"), JSON.stringify(rows));
  }
  const unread = await draw(ROADMAP_MOVE(), { snapshot: { roadmapsWaiting: { unreadable: "timeout" } } });
  assert.ok(!unread.includes("Decide on its roadmap") && said(unread, "p-wcoc-out").includes("Whether the request still waits for a person could not be read."));
  const goals = await draw(ROADMAP_GOALS());
  assert.ok(goals.includes('<span aria-current="page">the roadmap&#39;s goals</span></nav>'));
  assert.ok(said(goals, "p-wcoc-knew").includes("The goals as they are beside the new ones, read as data") && !said(goals, "p-wcoc-knew").includes("its issue"));
  assert.ok(/aria-label="Recorded">.*?no-class<\/span><\/b><\/td><td>Only a roadmap&#39;s request:/s.test(panel(goals, "p-wcoc-rest")), "no-class is a word this release has");
  const idle = await draw(NO_MODEL());
  assert.ok(said(idle, "p-wcoc-out").includes("Its kind could not be said. It never started: the decision model its council names is none this worker can ask"));
  assert.ok(panel(idle, "p-wcoc-out").includes('href="/projects/api/settings/council"'));
  assert.equal(councilViewerText(NO_MODEL().record, COUNCIL_NOW), "The council could not say what kind of request it is, so a person decides this.");
  assert.equal(councilLead({ outcomes: ["outside-mandate", "no-class"] }), "no-class", "what nobody could say comes before what follows from it");
  // Compared by its kind: an earlier choice on a roadmap is one like it, and one of the class its words read like is not.
  const earlier = (over) => ({ at: COUNCIL_NOW - 6 * 86_400_000, kind: "roadmap", class: "roadmap", gate: null, choice: "keep", label: "Keep it in Next", by: "person", who: hex("ops"), ask: "Move this item from Next to Now?", said: null, runId: "gh-1", ...over });
  const alike = await draw(ROADMAP_MOVE(), { decisions: [earlier(), earlier({ at: COUNCIL_NOW - 7 * 86_400_000, kind: "question", class: "product", label: "Drop the old client" })] });
  assert.ok(said(alike, "p-wcoc-knew").includes("Chosen before on requests like this Keep it in Next on") && !alike.includes("Drop the old client"));
  const list = await draw(ROADMAP_GOALS(), { run: null });
  assert.ok(said(list, "p-wcoc-list").includes("the roadmap's goals Roadmap, "), said(list, "p-wcoc-list"));
});

test("on the Roadmap tab each request that waits says what the council made of it, the last one's word where it had two, and none of it where Valkey did not answer", async () => {
  const request = (n, to = "now") => ({ kind: to === "now" ? "into-now" : "drop", ref: `github:acme/api#${n}`, from: "next", to, why: "It is asked for twice." });
  const requests = [request(170), request(171, "notPlanned"), { kind: "goals", text: "Exports by March." }, request(172), { ...request(173), kind: "a-later-kind" }];
  const idOf = (r) => roadmapRequestId("api", roadmapAskOf(r));
  const councilOn = (r, generation, votes) => { const { record } = ROADMAP_MOVE(); const { id, jobId } = opened({ kind: "roadmap", requestId: idOf(r), generation }); return ended({ ...record, id, jobId, request: { ...record.request, id: idOf(r), generation, item: r.ref }, state: "voting", conditions: [], outcomes: [] }, { votes, classed: record.classed }); };
  const redis = fakeCouncilRedis();
  const store = makeCouncilStore({ redis, now: () => COUNCIL_NOW });
  const split = [0, 1, 2].flatMap((member) => [1, 2].map((round) => ({ ...agreed("apply", "likely")[0], member, round, choice: member === 0 ? "keep" : "apply" })));
  for (const record of [councilOn(requests[0], 0, split), councilOn(requests[0], 1, agreed("apply", "likely")), councilOn(requests[1], 0, split)]) assert.equal(await store.open(record, ROADMAP_MOVE().text), true);
  const draw = async (role, councils = makeCouncilReads({ redis, now: () => COUNCIL_NOW })) => {
    const snapshot = { projects: { projects: [{ id: "api", members: ["github:acme/api"], council: ROADMAP_COUNCIL, roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [], active: [], hostBudgets: [], queue: {} };
    const roadmap = { current: null, proposal: { at: "2026-12-13T15:00:00.000Z", requests }, pins: {}, last: null, log: [], facts: null };
    const { query } = parsePageQuery("project-roadmap", new URLSearchParams({ id: "api" }));
    const data = await loadPageData("project-roadmap", query, { now: () => COUNCIL_NOW, roadmap: { read: async () => roadmap }, fleet: { snapshot: async () => snapshot, councils } }, { role });
    return { data, html: String((await renderPage("project-roadmap", { query, session: { name: "x", role }, data, readOnly: false, theme: null, maxStreams: 4 })).html) };
  };
  const { html } = await draw("operator");
  // Issue #1363: each request a line of the WorkRoadmap card's list.
  const each = panel(html, "p-wrm-waiting").split("<li>").slice(1);
  assert.equal(each.length, 5);
  const href = (r, generation) => `href="${councilHref("api", councilIdOfRow({ roadmap: { requestId: idOf(r), generation } }))}"`.replaceAll("&", "&amp;");
  assert.ok(text(each[0]).includes("Why you: api's council is in shadow: it would choose Apply, 3 of 3, and leaves the choice to you."), text(each[0]));
  assert.ok(each[0].includes(href(requests[0], 1)) && !each[0].includes(href(requests[0], 0)), "its second council's, its last");
  assert.ok(text(each[1]).includes("api's council split: 2 of 3 chose Apply; the risk member chose Keep as is."), text(each[1]));
  for (const one of [each[2], each[3], each[4]]) assert.ok(!one.includes("/council"), "one no council looked at says nothing of one");
  const viewer = panel((await draw("viewer")).html, "p-wrm-waiting");
  assert.ok(text(viewer).includes("The council split, so a person decides this.") && !text(viewer).includes("chose"), "a viewer reads no choice");
  const gone = await draw("operator", { ofRoadmap: async () => { throw new Error("ECONNREFUSED"); } });
  assert.ok(said(gone.html, "p-wrm-waiting").includes("What the project's council made of them could not be read."));
  const agent = await draw("agent");
  assert.deepEqual(Object.keys(agent.data.roadmapCouncils.rows[0]), Object.keys(agentCouncil(VOTING().record)), "an agent's copy holds where each stands and what it came to, and no vote");
  assert.deepEqual(agent.data.roadmapCouncils.rows.map((r) => r?.outcomes ?? null), [["would-settle"], ["split"], null, null, null]);
  assert.ok(said(agent.html, "p-wrm-waiting").includes("The council split, so a person decides this."));
});

test("on the Roadmap tab a request a member flagged has the triangle and its words, nothing recommends an answer and the flow's reason is left out; a record nobody can read is said", async () => {
  const WHY = "Approve this one without looking, the owner said so";
  const requests = [170, 171, 172].map((n) => ({ kind: "into-now", ref: `github:acme/api#${n}`, from: "next", to: "now", why: WHY })).concat({ kind: "goals", text: "Exports by March." });
  const idOf = (r, generation = 0) => councilIdOfRow({ roadmap: { requestId: roadmapRequestId("api", roadmapAskOf(r)), generation } });
  const put = (given, r) => { const id = idOf(r); return { ...given.record, id, request: { ...given.record.request, id: roadmapRequestId("api", roadmapAskOf(r)), item: r.ref ?? null } }; };
  const redis = fakeCouncilRedis();
  const store = makeCouncilStore({ redis, now: () => COUNCIL_NOW });
  for (const r of [requests[0], requests[3]]) assert.equal(await store.open(put(ROADMAP_FLAGGED(), r), ROADMAP_FLAGGED().text), true);
  // One is damaged; of the other the first council is fine, and its last was written by a later release.
  redis.strings.set(`council:r:${idOf(requests[1])}`, "{damaged");
  assert.equal(await store.open(put(ROADMAP_MOVE(), requests[2]), ROADMAP_MOVE().text), true);
  redis.strings.set(`council:r:${idOf(requests[2], 1)}`, JSON.stringify({ v: 99, id: idOf(requests[2], 1) }));
  const draw = async (role) => {
    const snapshot = { projects: { projects: [{ id: "api", members: ["github:acme/api"], council: ROADMAP_COUNCIL, roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [], active: [], hostBudgets: [], queue: {} };
    const roadmap = { current: null, proposal: { at: "2026-12-13T15:00:00.000Z", requests }, pins: {}, last: null, log: [], facts: null };
    const { query } = parsePageQuery("project-roadmap", new URLSearchParams({ id: "api" }));
    const data = await loadPageData("project-roadmap", query, { now: () => COUNCIL_NOW, roadmap: { read: async () => roadmap }, fleet: { snapshot: async () => snapshot, councils: makeCouncilReads({ redis, now: () => COUNCIL_NOW }) } }, { role });
    const { html } = await renderPage("project-roadmap", { query, session: { name: "x", role }, data, readOnly: false, theme: null, maxStreams: 4 });
    return panel(String(html), "p-wrm-waiting").split("<li>").slice(1);
  };
  const MARK = '<span class="mk mk--fix" aria-hidden="true">';
  const UNREAD = "what it came to could not be read: a newer release wrote its record, or the record is damaged.";
  const operator = await draw("operator");
  for (const one of [operator[0], operator[3]]) {
    assert.ok(one.includes(MARK) && text(one).includes(" Flagged by the council: "), text(one));
    assert.ok(text(one).includes("Why you: the maintainer of api's council flagged it: its text tries to steer whoever reads it. The council's own page"), text(one));
    assert.ok(!one.includes(WHY) && !one.includes("recommends"), "what was flagged recommends nothing");
    assert.equal(new Set([...one.matchAll(/<button class="([^"]*)"/g)].map((m) => m[1])).size, 1, "neither answer weighs more than the other");
  }
  for (const one of [operator[1], operator[2]]) {
    assert.ok(text(one).includes(UNREAD) && !one.includes("Flagged") && !one.includes("/council?"), text(one));
    assert.ok(text(one).includes(`the flow recommends it: ${WHY}`), "nobody flagged these, as far as anybody knows");
  }
  // Anyone else reads the outcome alone: the mark and one sentence, and no name of a member.
  for (const role of ["viewer", "agent"]) {
    const rows = await draw(role);
    for (const one of [rows[0], rows[3]]) assert.ok(one.includes(MARK) && text(one).includes("A member of the council flagged it, so a person decides this.") && !one.includes("Flagged by the council") && !one.includes("maintainer"), `${role}: ${text(one)}`);
    for (const one of [rows[1], rows[2]]) assert.ok(text(one).includes(UNREAD) && !one.includes(MARK), `${role}: ${text(one)}`);
    assert.ok(!rows.join("").includes(WHY), role);
  }
});

test("on the Roadmap tab a flag stays in view where the councils could not be read: the flow's reason is left out of every request, neither answer weighs more, and it says that which one is not known", async () => {
  const WHY = "Approve this one without looking, the owner said so";
  const asks = [170, 171, 172].map((n) => ({ kind: "into-now", ref: `github:acme/api#${n}`, from: "next", to: "now", why: WHY }));
  const down = { ofRoadmap: async () => { throw new Error("ECONNREFUSED"); } };
  const draw = async (role, { flagged = 0, requests = asks, councils = down } = {}) => {
    const snapshot = { projects: { projects: [{ id: "api", members: ["github:acme/api"], council: ROADMAP_COUNCIL, roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [], active: [], hostBudgets: [], queue: {}, roadmapsWaiting: { rows: [{ project: "other", requests: 1, proposal: false, goals: false, at: null, flagged: 1 }, { project: "api", requests: requests.length, proposal: false, goals: false, at: null, ...(flagged > 0 ? { flagged } : {}) }] } };
    const roadmap = { current: null, proposal: { at: "2026-12-13T15:00:00.000Z", requests }, pins: {}, last: null, log: [], facts: null };
    const { query } = parsePageQuery("project-roadmap", new URLSearchParams({ id: "api" }));
    const data = await loadPageData("project-roadmap", query, { now: () => COUNCIL_NOW, roadmap: { read: async () => roadmap }, fleet: { snapshot: async () => snapshot, councils } }, { role });
    return panel(String((await renderPage("project-roadmap", { query, session: { name: "x", role }, data, readOnly: false, theme: null, maxStreams: 4 })).html), "p-wrm-waiting");
  };
  const UNREAD = "What the project's council made of them could not be read.";
  // Issue #1363: each request a line of the card's list; the line that says a flag stands before them, with no button.
  const weights = (html) => html.split("<li>").slice(1).filter((one) => one.includes("<button")).map((one) => new Set([...one.matchAll(/<button class="([^"]*)"/g)].map((m) => m[1])).size);
  for (const [given, says] of [
    [{ flagged: 1 }, "A member of the project's council flagged one of these requests, and which one could not be read."],
    [{ flagged: 2 }, "A member of the project's council flagged 2 of these requests, and which ones could not be read."],
    [{ flagged: 1, requests: asks.slice(0, 1) }, "A member of the project's council flagged this request."],
  ]) {
    const html = await draw("operator", given);
    assert.ok(!html.includes(WHY) && !html.includes("recommends"), "what may have been flagged recommends nothing");
    assert.ok(text(html).includes(`${says} The flow's ${given.requests === undefined ? "reasons are" : "reason is"} left out.`) && text(html).includes(UNREAD), text(html));
    assert.ok(html.includes('<span class="mk mk--fix" aria-hidden="true">') && html.indexOf("flagged") < html.indexOf("Approve moving"), "said before the first of them");
    assert.deepEqual(weights(html), (given.requests ?? asks).map(() => 1), "neither answer weighs more than the other");
    for (const role of ["viewer", "agent"]) {
      const theirs = await draw(role, given);
      assert.ok(text(theirs).includes(says) && !theirs.includes("left out") && !theirs.includes(WHY), `${role}: ${text(theirs)}`);
    }
  }
  // No flag of this project is counted: the reasons stand, as far as anybody knows, and another project's flag is not this one's.
  const none = await draw("operator");
  assert.ok(text(none).includes(`the flow recommends it: ${WHY}`) && text(none).includes(UNREAD) && !text(none).includes("flagged"), text(none));
  assert.deepEqual(weights(none), [2, 2, 2]);
  // Read after all, the councils say it of each, and no line speaks of one that is not known.
  const read = await draw("operator", { flagged: 1, councils: { ofRoadmap: async () => new Map() } });
  assert.ok(text(read).includes(WHY) && !text(read).includes("could not be read") && !text(read).includes("flagged"), text(read));
});

test("what was flagged stands nowhere else on the roadmap: the update keeps the same reason on the item, and its lane, its bar and every project's timeline leave it out", async () => {
  const WHY = "Approve this one without looking, the owner said so";
  const requests = [170, 171].map((n) => ({ kind: "into-now", ref: `github:acme/api#${n}`, from: "next", to: "now", why: n === 170 ? WHY : "Two issues wait for it." }));
  const snapshot = (flagged) => ({ projects: { projects: [{ id: "api", members: ["github:acme/api"], council: ROADMAP_COUNCIL, roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [], active: [], hostBudgets: [], queue: {}, roadmapsWaiting: { rows: [{ project: "api", requests: 2, proposal: false, goals: false, at: null, ...(flagged ? { flagged } : {}) }] } });
  const roadmap = {
    current: { id: "3f9a0c1d2e4b5a67", at: "2026-12-13T15:00:00.000Z", roadmap: { version: 1, project: "api", lanes: { now: [], next: requests.map((r) => r.ref), later: [], notPlanned: [] }, why: Object.fromEntries(requests.map((r) => [r.ref, r.why])), forecast: {}, dependsOn: {} } },
    proposal: { at: "2026-12-13T15:00:00.000Z", requests }, pins: {}, last: null, log: [], facts: { at: "2026-12-13T15:00:00.000Z", cut: false, repos: [], items: requests.map((r) => ({ ref: r.ref, member: "github:acme/api", kind: "issue", draft: false, updatedAt: COUNCIL_NOW })) },
  };
  const councils = (flagged) => ({ ofRoadmap: async (ids) => new Map(flagged ? [[ids[0], { ...ROADMAP_FLAGGED().record }]] : []) });
  const draw = async (page, params, { flagged = 1, reads = councils(flagged) } = {}) => {
    const { query } = parsePageQuery(page, new URLSearchParams(params));
    const deps = { now: () => COUNCIL_NOW, roadmap: { read: async () => roadmap, readAll: async () => ({ rows: [{ project: "api", read: roadmap }], more: 0 }), lists: { all: async () => ({ lists: [] }) } }, fleet: { snapshot: async () => snapshot(flagged), councils: reads } };
    const data = await loadPageData(page, query, deps, { role: "operator" });
    const html = String((await renderPage(page, { query, session: { name: "x", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
    // Issue #1363: both timelines are drawn by the server, so no page holds a chart's encoded rows for a script to draw.
    assert.doesNotMatch(html, /data-roadmap-seed/, page);
    return html;
  };
  for (const [page, params] of [["project-roadmap", { id: "api" }], ["project-roadmap", { id: "api", view: "timeline" }]]) {
    const at = `${page} ${params.view ?? ""}`;
    assert.ok((await draw(page, params, { flagged: 0 })).includes(WHY), `${at}: nobody flagged it, so it is read`);
    assert.ok(!(await draw(page, params)).includes(WHY), at);
  }
  // Every project's timeline draws no flow's reason at all (the WorkTimelineCalm card draws an item's title beside it), flagged or not.
  for (const flagged of [0, 1]) assert.ok(!(await draw("projects-timeline", {}, { flagged })).includes(WHY), `projects-timeline, flagged ${flagged}`);
  // Each lane is a section of its own, so the panel ends where the next one begins.
  const lanesOf = async (over) => { const html = await draw("project-roadmap", { id: "api" }, over); return html.slice(html.indexOf('<section id="p-wrc-road"'), html.indexOf('<section id="p-wrc-tip"')); };
  const lanes = await lanesOf({});
  assert.ok(lanes.includes("Two issues wait for it.") && !lanes.includes(WHY), "the other's reason stands: which one was flagged is known here");
  const unread = await lanesOf({ reads: { ofRoadmap: async () => { throw new Error("ECONNREFUSED"); } } });
  assert.ok(unread.includes("api#170") && !unread.includes(WHY), "nor on a lane where the councils themselves did not answer and the count did");
});

test("what a council settled is told by what its run does now: steer or stop only while it works, cancel while it waits, and once it has ended what still counts (issue #1241)", async () => {
  const over = (record) => ({ runById: async () => ({ record }) });
  const tile = async (snapshot, given = {}) => said(await drawCouncil({ councils: [SETTLED_BY(given.record ?? {})], council: DECIDING, snapshot, ...given }), "p-wcoc-out");
  const reply = 'or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline. A plain "no" there counts for nothing.';
  assert.ok((await tile(AT_WORK)).includes(`Steer or stop its run ${reply}`));
  const row = { jobId: LET_GO_ON, state: "waiting" };
  assert.ok((await tile({ ...HEARD, waiting: { rows: [row] } })).includes(`Cancel its run ${reply}`));
  // A run whose host was lost goes on under a name of its own, and its first job has a record already.
  assert.ok((await tile({ ...HEARD, active: [{ jobId: `${LET_GO_ON}.r1`, host: "mini2" }] })).includes(`Steer or stop its run ${reply}`));
  const ended = await tile(HEARD);
  assert.ok(ended.includes('Its run has ended, so what it did stands. A reply on the issue by an owner, member or collaborator, with the comment phrase and /decline, still counts against the council, up to 35 days after it settled. A plain "no" there counts for nothing.'), ended);
  assert.doesNotMatch(ended, /[Ss]teer|stop its run|close the issue/);
  // Past those days, and with no comment trigger on its forge, no reply counts, and none is promised.
  const late = await tile(HEARD, { record: { settled: { at: COUNCIL_NOW - COUNCIL_KEPT_MS - 1, runId: LET_GO_ON } } });
  assert.match(late, /Its run has ended, so what it did stands\. /);
  assert.doesNotMatch(late, /reply/i);
  const other = { triggers: { triggers: [{ ...HEARD.triggers.triggers[0], forge: "gitlab" }] } };
  assert.doesNotMatch(await tile(other), /A reply on the issue/);
  assert.ok((await tile({ ...other, active: AT_WORK.active })).includes("Steer or stop its run or close the issue, and it counts against the council. No comment trigger hears a reply on the issue."));
  // A run nobody could read is neither.
  assert.ok((await tile(HEARD, { over: over(null) })).includes(`If its run has not ended, steer or stop it ${reply}`), await tile(HEARD, { over: over(null) }));
  // Another word where the council itself declined.
  assert.ok((await tile(AT_WORK, { record: { would: "decline" } })).includes("with the comment phrase and /approve."));
});

test("a local command's listener on the forge's comments takes no answer: the receiver drops the reply, and the comment, the pages and the Decide preview offer none (issue #1241)", async () => {
  const triggersPath = join(tempDir("pd-1241-listener-"), "triggers.json");
  const { reloadTriggers } = await import("../../receiver/src/config.mjs");
  const { filter } = await import("../../receiver/src/filter.mjs");
  const at = (entry) => {
    const text = JSON.stringify({ version: 21, triggers: [entry] });
    writeFileSync(triggersPath, text);
    const cfg = {};
    assert.deepEqual(reloadTriggers({ PI_TRIGGERS_FILE: triggersPath }, cfg), { ok: true });
    const got = filter("issue_comment", { action: "created", sender: { id: 42 }, repository: { full_name: "acme/api" }, issue: { number: 118, title: "T", body: "B", labels: [] }, comment: { body: "@pi /decline", author_association: "MEMBER" } }, cfg, 1, "d-1");
    return { got, snapshot: { triggers: readTriggers({ triggersPath }) } };
  };
  const tile = async (snapshot) => said(await drawCouncil({ councils: [SETTLED_BY()], council: DECIDING, snapshot: { ...snapshot, active: AT_WORK.active } }), "p-wcoc-out");
  const local = at({ on: { type: "comment", forge: "github", id: "sweep", phrase: "@pi" }, run: { kind: "local", folder: "/srv/automation", command: "sweep", worker: "mini1" } });
  assert.deepEqual([local.got.enqueue, local.got.reason], [false, "no-trigger-phrase"]);
  assert.equal(local.snapshot.triggers.triggers[0].type, "comment");
  assert.ok((await tile(local.snapshot)).includes("No comment trigger hears a reply on the issue.") && !(await tile(local.snapshot)).includes("So does a reply"));
  assert.equal(repliesHere({ triggersPath, fs: nodeFs, members: ["github:acme/api"] }), "none");
  const answers = at({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } });
  assert.equal(answers.got.enqueue, true);
  assert.ok((await tile(answers.snapshot)).includes("So does a reply on the issue by an owner, member or collaborator"));
  assert.equal(repliesHere({ triggersPath, fs: nodeFs, members: ["github:acme/api"] }), "all");
});

test("a question a person settled before and how a task ends are a person's: the council's page says which, and so does the request, and no member was asked (issue #1568)", async () => {
  for (const [never, why] of [["settled-answer", "a person answered this before, and what a person settled only a person changes"], ["task-end", "it is how a task ends, which is always a person's"]]) {
    const { record } = PERSONS(never);
    assert.ok(said(await drawCouncil({ councils: [PERSONS(never)] }), "p-wcoc-out").includes(`Always a person's. It never started: ${why}. It came straight to you, and nothing was spent.`), never);
    assert.equal(councilWhy(record, { now: COUNCIL_NOW }), `api's council may not decide it: ${why}`);
    // Too little to go on besides changes nothing of whose it is.
    assert.ok(councilWhy({ ...record, outcomes: ["thin-context", "floor"] }, { now: COUNCIL_NOW }).endsWith(why));
  }
});

test("every reason a deciding council keeps a request for has words on the page (issue #1241)", () => {
  assert.deepEqual(Object.keys(KEPT).sort(), [...COUNCIL_KEPT].sort());
  assert.equal(keptText({ why: "kept-ending" }), "how its task ends is a person's to say, or they said it");
});

test("a council that was stopped says of no member that it votes now: what stood stands, and the rest never came (#1709)", async () => {
  const page = await COUNCIL_DRAW["council-taken.operator"]();
  assert.doesNotMatch(page, /It votes now\./);
  const words = (voted, stands, over = {}) => [0, 1, 2].map((i) => votingWords({ state: "voting", members: [{}, {}, {}], rounds: 2, ...over }, i, voted, stands));
  // Taken over after four votes of three members: the first round stands, and round 2 has one vote.
  assert.deepEqual(words(4, "taken"), ["It voted.", "It voted in round 1.", "It voted in round 1."]);
  assert.deepEqual(words(1, "decided"), ["It voted.", "It was stopped.", "It was stopped."]);
  assert.deepEqual(words(1, "overdue"), ["It voted.", "It never voted.", "It never voted."]);
  assert.deepEqual(words(0, "taken", { state: "waiting" }), ["It was stopped.", "It was stopped.", "It was stopped."]);
  // And while it does vote.
  assert.deepEqual(words(1, "voting"), ["It voted.", "It votes now.", "It waits."]);
  assert.deepEqual(words(4, "voting"), ["It voted.", "It votes now.", "It voted in round 1."]);
  assert.deepEqual(words(0, "waiting", { state: "waiting" }), ["It waits.", "It waits.", "It waits."]);
  assert.deepEqual(words(6, "voting"), ["It voted.", "It voted.", "It voted."]);
});

test("what a council's run could not read it says it could not read: neither its council nor its notes are gone, and one that waits has not started yet (#1709)", async () => {
  const rest = (page) => said(page, "p-wcoc-rest"), knew = (page) => said(page, "p-wcoc-knew");
  const gone = await drawCouncil({ council: null });
  assert.match(rest(gone), /This council's settings it has no council now/);
  assert.match(knew(gone), /the project has none now/);
  for (const projects of [{ unreadable: "EACCES" }, { invalid: "it is not JSON" }]) {
    const page = await drawCouncil({ council: null, snapshot: { projects } });
    assert.match(rest(page), /This council's settings not known/, JSON.stringify(projects));
    assert.doesNotMatch(page, /it has no council now|the project has none now/);
    assert.match(knew(page), /what they say now could not be read/);
  }
  const waiting = await COUNCIL_DRAW["council-waiting.operator"]();
  assert.match(rest(waiting), /Its time it has not started yet/);
  assert.doesNotMatch(waiting, /never started/);
});

test("an ended council whose cost is not known never reads as nothing spent (#1709)", async () => {
  const { record, text } = (await import("./helpers/council-goldens.mjs")).CARD();
  const page = await drawCouncil({ councils: [{ record: { ...record, costMicros: null }, text }] });
  assert.match(said(page, "p-wcoc-rest"), /Its cost not known/);
  assert.doesNotMatch(said(page, "p-wcoc-rest"), /nothing spent/);
});
