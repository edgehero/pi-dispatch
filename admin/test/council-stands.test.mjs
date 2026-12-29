import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { request } from "node:http";
import { after, test } from "node:test";
import { councilId, COUNCIL_KEPT_MS, councilRecordOf, makeCouncilStore } from "@edgehero/pi-dispatch/council-record";
import { COUNCIL_LINE_MS, COUNCIL_OVERDUE_MS, agentCouncil, councilHas, councilIdOfRow, councilKindWord, councilStands, makeCouncilReads } from "../src/council-view.mjs";
import { STOPPED, chosenHtml, councilCameText, councilFactHtml, councilFold, councilOutcomeText, councilViewerText, councilWhy, minutesText, noClassText, standsText, votedText } from "../src/console/council-part.mjs";
import { createConsoleServer } from "../src/console/server.mjs";
import * as sessionsModule from "../src/console/sessions.mjs";
import { planCouncilTakeOver, takeCouncil } from "../src/job-actions.mjs";
import { fakeCouncilRedis } from "../../worker/test/helpers/council-redis.mjs";
import { API_COUNCIL, CARD, CARD_VOTES, COUNCIL_NOW as NOW, PRODUCT, drawCouncil, ended, hex, opened, parkedOf, VOTING, WAITING, WOULD } from "./helpers/council-goldens.mjs";
import { councilWorld, drawWith } from "./helpers/council-requests.mjs";

// Issue #1240 (REQ-PROJECT-COUNCIL, INT-COUNCIL-RECORD): where a council stands, one answer for every page: whose turn its request
// is when the clocks differ, its worker is gone, a person took it, or its record is damaged or a later release's.

const MIN = 60_000;
const text = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");
const panel = (html, id) => text(new RegExp(`<section id="${id}" data-panel>(.*?)</section>`, "s").exec(html)?.[1] ?? "");
/** A council that votes, its end `over` past; and one that waits. */
const votes = (over = {}) => ({ ...VOTING().record, ...over });
const dead = () => votes({ deadlineAt: NOW - COUNCIL_OVERDUE_MS - 1, startedAt: NOW - COUNCIL_OVERDUE_MS - 5 * MIN - 1 });

// ---- whose turn it is ----------------------------------------------------------------------------------------------------------------

test("a council has a request while it votes or was asked a moment ago, and never because two clocks differ or its record says no end", () => {
  const waits = WAITING().record;
  const cases = {
    "votes, inside its end": [votes(), "voting"],
    "votes, past its end and not yet given up": [votes({ deadlineAt: NOW - COUNCIL_OVERDUE_MS }), "voting"],
    "votes, its worker gone": [votes({ deadlineAt: NOW - COUNCIL_OVERDUE_MS - 1 }), "overdue"],
    "votes, with no end": [votes({ deadlineAt: null }), "overdue"],
    "votes, its end not there at all": [votes({ deadlineAt: undefined }), "overdue"],
    "votes, and began later than now, while the request was its own": [votes({ startedAt: NOW + MIN + 1, deadlineAt: NOW + 9 * MIN }), "unclear", true],
    "votes, and began later than now, long after it was asked": [votes({ startedAt: NOW + 30 * MIN, deadlineAt: NOW + 35 * MIN }), "unclear"],
    "votes, and began in its last minute in line": [votes({ at: NOW - 10 * MIN, startedAt: NOW - MIN, deadlineAt: NOW + 4 * MIN }), "voting", false],
    "votes, and began a moment before that": [votes({ at: NOW - 10 * MIN, startedAt: NOW - MIN - 1, deadlineAt: NOW + 4 * MIN }), "voting"],
    "votes, and does not say when it began": [votes({ startedAt: null }), "voting", false],
    "votes, and began a moment later than now": [votes({ startedAt: NOW + MIN, deadlineAt: NOW + 9 * MIN }), "voting"],
    "votes, and was asked later than now": [votes({ at: NOW + MIN + 1, startedAt: NOW + 2 * MIN }), "unclear"],
    "waits": [waits, "waiting"],
    "waits, its last moment": [{ ...waits, at: NOW - COUNCIL_LINE_MS + 1 }, "waiting"],
    "waits too long": [{ ...waits, at: NOW - COUNCIL_LINE_MS }, "late"],
    "waits, asked later than now": [{ ...waits, at: NOW + MIN + 1 }, "unclear"],
    "is taken over": [votes({ taken: { at: NOW } }), "taken"],
    "is decided": [votes({ person: { by: "person", at: NOW } }), "decided"],
    "is over": [CARD().record, "finished"],
    "is in a state nobody knows": [votes({ state: "adjourned" }), null],
    "is a later release's": [{ newer: true, id: "x" }, null],
  };
  for (const [what, [record, stands, has = ["voting", "waiting"].includes(stands)]] of Object.entries(cases)) {
    assert.equal(councilStands(record, NOW), stands, what);
    assert.equal(councilHas(record, NOW), has, what);
  }
  for (const record of [null, undefined]) assert.equal(councilHas(record, NOW), false);
});

test("how long it has it is told by Valkey's clock: a console an hour behind the worker, or an hour ahead, gives the request back when the council's minutes are over", async () => {
  const HOUR = 60 * MIN;
  const [waiting, second] = [opened({ name: "waits", at: NOW }), { ...opened({ name: "votes", at: NOW }), state: "voting", startedAt: NOW, deadlineAt: NOW + 5 * MIN, voted: 1 }];
  /** What the console says when `passed` went by since the worker wrote both, its own clock `off` from the worker's. */
  const after = async (passed, off, { blind = false } = {}) => {
    const redis = fakeCouncilRedis();
    const store = makeCouncilStore({ redis, now: () => NOW });
    for (const r of [waiting, second]) { assert.equal(await store.open(r, CARD().text), true); redis.lives.set(`council:r:${r.id}`, COUNCIL_KEPT_MS - passed); }
    if (blind) redis.pttl = async () => { throw new Error("ETIMEDOUT"); };
    const now = () => NOW + passed + off;
    const got = await makeCouncilReads({ redis, now }).ofRows([waiting, second].map(parkedOf));
    return [waiting, second].map((r) => councilHas(got.get(r.id), now()));
  };
  for (const off of [0, -HOUR, HOUR, 10 * MIN]) {
    assert.deepEqual(await after(9 * MIN, off), [true, true], `9 minutes on, ${off / MIN} off`);
    assert.deepEqual(await after(11 * MIN, off), [false, true], `11 minutes on, ${off / MIN} off`);
    assert.deepEqual(await after(21 * MIN, off), [false, false], `21 minutes on, ${off / MIN} off`);
  }
  // Without Valkey's own count a record from later than now is not believed: the request is the person's.
  assert.deepEqual(await after(MIN, -HOUR, { blind: true }), [false, false]);
  assert.deepEqual(await after(MIN, 0, { blind: true }), [true, true]);
});

test("a request once given back to the person never hides again, whenever its votes begin, whatever the voting worker's clock says and though that worker dies", () => {
  // A worker an hour ahead of the one that asked, dead after its first vote: until its end was "past", the request came back and hid again.
  const hour = votes({ at: NOW, startedAt: NOW + 60 * MIN, deadlineAt: NOW + 65 * MIN });
  for (const t of [0, 30, 59, 60, 70, 80, 81, 200]) assert.equal(councilHas(hour, NOW + t * MIN), false, `${t} minutes on`);
  const longest = [];
  for (const ahead of [-60, -1, 0, 1, 2, 5, 8, 9, 10, 30, 60, 600]) {
    for (const starts of [0, 2, 8, 9, 10, 12, 40]) {
      const had = [];
      for (let t = 0; t <= starts + Math.max(0, ahead) + 40; t += 0.5) {
        const startedAt = NOW + (starts + ahead) * MIN;
        const record = t < starts ? { ...WAITING().record, at: NOW } : votes({ at: NOW, startedAt, deadlineAt: startedAt + 5 * MIN });
        had.push(councilHas(record, NOW + t * MIN));
        assert.equal(councilHas(agentCouncil(record), NOW + t * MIN), had.at(-1), "and an agent's copy says the same");
      }
      const given = had.indexOf(false);
      assert.ok(given >= 0 && !had.slice(given).includes(true), `its clock ${ahead} minutes ahead, its votes begun after ${starts}: ${had.map(Number).join("")}`);
      longest.push(given / 2);
    }
  }
  // Begun eight minutes after it was asked, five minutes of its own and fifteen past them: the first look after that.
  assert.equal(Math.max(...longest), 28.5, "no council of five minutes has it longer");
});

test("an agent's copy and a page's own council carry the same clock, so each says the same of one request", async () => {
  const redis = fakeCouncilRedis();
  const record = { ...WAITING().record, at: NOW };
  await makeCouncilStore({ redis, now: () => NOW }).open(record, CARD().text);
  redis.lives.set(`council:r:${record.id}`, COUNCIL_KEPT_MS - 11 * MIN);
  const reads = makeCouncilReads({ redis, now: () => NOW - 60 * MIN });
  for (const got of [(await reads.one("api", record.id)).council, (await reads.ofProject("api")).rows[0], agentCouncil((await reads.one("api", record.id)).council)]) assert.equal(councilStands(got, NOW - 60 * MIN), "late");
});

// ---- what each page says of it --------------------------------------------------------------------------------------------------------

test("one whose worker is gone, or whose request a person took, votes nowhere: no page says so, and none runs its clock", () => {
  const taken = votes({ taken: { at: NOW } });
  const decided = votes({ person: { by: "person", at: NOW, choice: null, ended: null, agreed: null } });
  for (const [record, title, fact, viewer, why] of [
    [dead(), "It did not finish in its time", "did not finish in its time, so it went to a person", "The council did not finish in its time, so a person decides this.", "api's council did not finish in its time"],
    [taken, "A person took it over", "a person took it over", "A person took this over from the council.", "a person took it over from api's council"],
    [decided, "It was decided while it looked", "it was decided first", "It was decided while the council looked at it.", "it was decided while api's council looked at it"],
  ]) {
    assert.deepEqual([standsText(record, NOW), councilOutcomeText(record, NOW), councilViewerText(record, NOW), councilWhy(record, { now: NOW })], [title, fact, viewer, why]);
    assert.equal(councilFactHtml(record, NOW), `3 members, 2 rounds: ${title.toLowerCase()}`);
    for (const said of [standsText(record, NOW), councilOutcomeText(record, NOW), councilViewerText(record, NOW), councilFactHtml(record, NOW), votedText(record, NOW)]) assert.doesNotMatch(String(said), /votes|voting| of 5m/i, String(said));
  }
  // An agent's copy of them, which names no member, says the same.
  assert.equal(councilOutcomeText(agentCouncil(dead()), NOW), "did not finish in its time, so it went to a person");
  assert.equal(councilViewerText(agentCouncil(taken), NOW), "A person took this over from the council.");
  assert.equal(standsText(agentCouncil(votes()), NOW), "It votes now");
  assert.deepEqual([standsText(agentCouncil(decided), NOW), councilViewerText(agentCouncil(decided), NOW)], ["It was decided while it looked", "It was decided while the council looked at it."], "and never that it votes now");
  assert.deepEqual([agentCouncil({ ...decided, person: { ...decided.person, choice: "per-key" } }).person, agentCouncil(votes({ person: { by: null, at: null, ended: "expired" } })).person, councilStands(agentCouncil(decided), NOW)], [{ at: NOW }, { at: null }, "decided"], "when it was decided, and never which choice, who or how it ended");
  // A vote that runs over says that, and one whose times nobody here can read says no time.
  assert.equal(votedText(votes({ startedAt: NOW - 6 * MIN, deadlineAt: NOW - MIN }), NOW), "Round 1: 2 of 3 voted, past its 5 minutes");
  assert.equal(votedText(votes({ startedAt: NOW + 5 * MIN, deadlineAt: NOW + 9 * MIN }), NOW), "Round 1: 2 of 3 voted");
  assert.equal(standsText(votes({ startedAt: NOW + 5 * MIN, deadlineAt: NOW + 9 * MIN }), NOW), "Round 1: 2 of 3 voted");
  assert.equal(standsText({ ...WAITING().record, at: NOW - COUNCIL_LINE_MS }, NOW), "It waits for its turn", "late for its turn, and still in line");
  // A record that does not say how long it may take: no page writes that it is null.
  assert.equal(votedText(votes({ minutes: null }), NOW), "Round 1: 2 of 3 voted, 40s");
  assert.deepEqual([minutesText(votes({ minutes: null })), minutesText(votes()), STOPPED.time(votes({ minutes: null }))], ["minutes not known", "5 minutes", "A model gave no answer in its time."]);
  // What a later release wrote says nothing here: never that it has not started.
  assert.equal(councilViewerText({ newer: true, id: null }, NOW), null);
});

test("on a task's story an operator reads that it came to them with what its council made of it, and where nobody decides it any more, no more than that", () => {
  const said = (over) => councilCameText({ ...CARD().record, ...over }, NOW);
  for (const [word, words] of [["split", "The council split; it came to you"], ["advised", "The council advises; it came to you"], ["floor", "The council may not decide this; it came to you"], ["cap-reached", "The council did not run; it came to you"], ["taken-over", "A person took this over from the council"]]) assert.equal(said({ outcomes: [word] }), words);
  assert.equal(councilCameText({ newer: true, id: null }, NOW), "The council ended");
});

test("its own page with its worker gone: the request is the person's, the one solid button answers it, and the table says who never voted", async () => {
  const html = await drawCouncil({ councils: [{ ...VOTING(), record: dead() }] });
  const now = panel(html, "p-wcoc-out");
  assert.ok(now.includes("It did not finish in its time. Its worker never ended it, so the request is yours now. Round 1: 2 of 3 voted, and they were never counted. Answer api#131 Decide now"), now);
  assert.match(html, /<a class="btn btn--answer btn--sm" href="[^"]*api%23131"><svg.*?<\/svg>Answer api#131<\/a>/s);
  assert.ok(panel(html, "p-wcoc-why").includes("Its worker never ended it, so the seven conditions were never looked at."), "and nothing says it still counts");
  const said = panel(html, "p-wcoc-votes");
  assert.ok(said.includes("Risk claude-opus-5-5 It voted.") && said.includes("Cost claude-haiku-5-5 It never voted."), said);
  assert.ok(said.includes("cost claude-haiku-5-5 never voted never voted") && !said.includes("votes now") && !said.includes("once the votes are in"), said);
  assert.ok(panel(await drawCouncil({ councils: [{ ...VOTING(), record: dead() }], role: "viewer" }), "p-wcoc-out").includes("so the request is a person's now."));
});

test("while the council has the request its page offers Decide now, and answering is no solid button; once it is the person's, it is", async () => {
  const button = (html) => /<a class="btn([^"]*)" href="[^"]*api%23131"><svg[^>]*><use[^>]*><\/use><\/svg>Answer api#131<\/a>/.exec(html)?.[1];
  assert.deepEqual([button(await drawCouncil({ councils: [VOTING()] })), button(await drawCouncil({ councils: [WAITING()] })), button(await drawCouncil())], [" btn--sm", " btn--sm", " btn--answer btn--sm"]);
  const late = WAITING();
  assert.equal(button(await drawCouncil({ councils: [{ ...late, record: { ...late.record, at: NOW - COUNCIL_LINE_MS } }] })), " btn--answer btn--sm");
});

test("a task whose council a person took over, and a viewer's facts of it, say that and run no clock", async () => {
  const world = await councilWorld({ over: { "gh-5401": { taken: { at: Date.UTC(2026, 11, 13, 15, 38, 0) } } } });
  const item = "item=github%3Aacme%2Fweb%23540";
  for (const [role, words] of [["operator", "Council 3 members, 2 rounds: a person took it over"], ["viewer", "a person took it over"]]) {
    const html = text((await drawWith("task", item, { world, role })).html);
    assert.ok(html.includes(words), `${role}: ${words}`);
    assert.doesNotMatch(html, /votes now|votes on it now|0s of 5m/, role);
  }
  assert.ok(text((await drawWith("task", item, { world })).html).includes("A person took it over from web's council."));
});

test("the fold and the table of who has voted say what came of a council that counts no votes: taken over before it began, stopped, or its worker gone", async () => {
  const fold = (record) => { const { sub, body } = councilFold(record, { now: NOW }); return text(`${sub}. ${body}`); };
  assert.ok(fold(dead()).includes("the council · did not finish in its time. It did not finish in its time. No vote came of it that this page can show."), fold(dead()));
  assert.ok(fold({ ...WAITING().record, taken: { at: NOW } }).includes("the council · a person took it over. No member was asked yet."));
  assert.ok(fold(votes()).includes("the council · votes now. Round 1: 2 of 3 voted, 40s of 5m. What each chose shows once the votes are counted."), fold(votes()));
  const table = async (over) => panel(await drawCouncil({ councils: [{ ...VOTING(), record: votes(over) }] }), "p-wcoc-votes");
  for (const over of [{ taken: { at: NOW } }, { person: { by: "person", at: NOW, choice: null, ended: null, agreed: null } }]) assert.ok((await table(over)).includes("cost claude-haiku-5-5 stopped stopped"), await table(over));
  assert.ok((await table({})).includes("cost claude-haiku-5-5 votes now waits"));
});

test("how the votes stand is said in words a person uses: the side that led, counted, and who chose otherwise; on a tie both sides alike", () => {
  const of = (choices, roles = ["risk", "maintainer", "cost", "customer", "security"]) => {
    const record = ended({ ...VOTING().record, rounds: 1, members: roles.slice(0, choices.length).map((role) => ({ role, model: "a/b" })) }, { votes: choices.map(([choice, sure = "likely"], member) => ({ ...CARD_VOTES[0], member, round: 1, choice, sure, enough: true, flagged: false })), classed: PRODUCT });
    return text(chosenHtml(record, (key) => ({ key: "Per API key", account: "Per account", both: "Both" })[key])).trim();
  };
  const [A, B, C] = [["key"], ["account"], ["both"]];
  for (const [votesIn, words] of [
    [[A, ["account", "unsure"], A], "2 of 3 chose Per API key; the maintainer chose Per account, unsure"],
    [[B, A, A], "2 of 3 chose Per API key; the risk member chose Per account"],
    [[A, B, A, ["person"], B], "2 of 5 chose Per API key; 2 of 5 chose Per account; the customer left it to a person"],
    [[A, B], "the risk member chose Per API key; the maintainer chose Per account"],
    [[A, B, C], "the risk member chose Per API key; the maintainer chose Per account; the cost member chose Both"],
    [[A, A, A, B, B], "3 of 5 chose Per API key; the customer and the security member chose Per account"],
    [[A, ["key", "unsure"], A], "3 of 3 chose Per API key, the maintainer unsure"],
    [[["key", "unsure"], ["key", "unsure"], B], "2 of 3 chose Per API key, all unsure; the cost member chose Per account"],
    [[["person"], ["person"], ["person"]], "every vote leaves it to a person"],
  ]) assert.equal(of(votesIn).replace(/ ([,;])/g, "$1"), words);
});

// ---- what a record does not say ------------------------------------------------------------------------------------------------------

test("why a request has no class is not known where its record does not say it, and is never guessed", () => {
  const { record } = CARD();
  const whole = { ...record, classed: null, read: { ...record.read, classed: "whole" } };
  assert.equal(noClassText({ ...whole, asked: null }), "why is not known: its record does not say whether a decision model was asked");
  assert.equal(noClassText({ ...whole, asked: false }), "the project names no decision model its council can ask");
  assert.equal(noClassText({ ...whole, asked: true }), "the decision model left a reading without an answer");
  assert.equal(noClassText({ ...record, read: null }), "why is not known", "it started, and what it read is not there");
  assert.equal(noClassText({ ...WAITING().record, read: null }), "its council never started");
  const { asked, ...older } = whole;
  assert.equal(typeof asked, "boolean");
  assert.equal(councilRecordOf(older).asked, null, "an older build's record reads as one that does not say");
});

test("a request is named by what it is: a roadmap's is no question, and one nobody here knows is its own word", () => {
  assert.deepEqual(["approval", "question", "roadmap", "ballot", undefined].map(councilKindWord), ["Approval", "Question", "Roadmap", "ballot", "Request"]);
  assert.equal(councilIdOfRow({ roadmap: { requestId: hex("a move") } }), councilId({ kind: "roadmap", id: hex("a move") }), "the worker's own name for that request's council (#1242)");
});

test("a project's settings count its records off the one reader, and the list its council page asked for is not read twice but by an act that says what runs now", async () => {
  const redis = fakeCouncilRedis();
  const store = makeCouncilStore({ redis, now: () => NOW });
  const damaged = opened({ name: "damaged" });
  for (const { record, text: words } of [CARD(), WOULD(), { record: damaged, text: CARD().text }]) assert.equal(await store.open(record, words), true);
  redis.strings.set(`council:r:${damaged.id}`, JSON.stringify({ ...damaged, rounds: 9 }));
  const decision = { at: NOW - MIN, kind: "question", class: "convention", gate: null, choice: "per-key", label: "Per API key", by: "person", who: "d".repeat(64), ask: "Per key?", said: "", runId: "gh-1" };
  redis.zsets.set("council:d:api", new Map([[JSON.stringify(decision), decision.at]]));
  let lists = 0;
  const counted = new Proxy(redis, { get: (t, key) => (key === "zrevrange" || key === "zrange" ? (...a) => { if (String(a[0]).startsWith("council:p:")) lists += 1; return t[key](...a); } : t[key]) });
  const reads = makeCouncilReads({ redis: counted, now: () => NOW });
  const page = await reads.ofProject("api");
  const got = await reads.settingsOf("api", null, { texts: true });
  assert.deepEqual([got.councils, got.unreadable, got.decisions, got.running], [2, 1, 1, 0]);
  assert.deepEqual([page.rows.length, page.unreadable, lists], [2, 1, 1]);
  reads.forget();
  await reads.settingsOf("api", null);
  assert.equal(lists, 2, "until a person took one over or decided it");
  await reads.settingsOf("api", null, { fresh: true });
  assert.equal(lists, 3, "and an act that says which councils wait or vote now asks now");
});

// ---- one record that cannot be read --------------------------------------------------------------------------------------------------

const closers = [];
after(async () => { for (const close of closers) await close(); });

test("served over HTTP, a project's list and its waiting requests hold every council but the one that is damaged or a later release's, and that one's own page says which", async () => {
  const sha256 = (s) => createHash("sha256").update(s).digest("hex");
  const redis = fakeCouncilRedis();
  const now = () => NOW;
  const store = makeCouncilStore({ redis, now });
  const [good, newer, damaged] = [WOULD(), { ...CARD(), record: opened({ name: "newer", item: "github:acme/api#140" }) }, { ...CARD(), record: opened({ name: "damaged", item: "github:acme/api#141" }) }];
  for (const { record, text: words } of [good, newer, damaged]) assert.equal(await store.open(record, words), true);
  const write = (id, record) => redis.strings.set(`council:r:${id}`, JSON.stringify(record));
  write(newer.record.id, { ...newer.record, v: 3, quorum: 2 });
  write(damaged.record.id, { ...damaged.record, state: "voting", startedAt: NOW, deadlineAt: NOW + MIN, mandate: { classes: "product" } });
  const councils = makeCouncilReads({ redis, now });
  const parked = [good, newer, damaged].map(({ record }) => parkedOf(record));
  const read = await councils.ofRows(parked);
  assert.equal(councilStands(read.get(good.record.id), NOW), "finished", "one that is damaged takes none of the others with it");
  assert.deepEqual([councilHas(read.get(newer.record.id), NOW), read.has(damaged.record.id)], [false, false]);

  const snapshot = { projects: { projects: [{ id: "api", members: ["github:acme/api"], council: API_COUNCIL }] }, triggers: { triggers: [] }, parked, active: [], hostBudgets: [], queue: { workers: 1, counts: {} }, failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 } };
  const TOKENS = { operator: `pdc_${"o".repeat(43)}`, viewer: `pdc_${"v".repeat(43)}`, agent: `pdc_${"a".repeat(43)}` };
  const file = { version: 1, generation: 0, tokens: Object.entries(TOKENS).map(([role, token]) => ({ name: `${role}-1`, role, sha256: sha256(token), createdAt: "2026-10-01T00:00:00.000Z" })) };
  const server = createConsoleServer({
    config: { allowedHosts: [], readOnly: false, maxMs: 12 * 3600_000 }, now, audit: { append: (row) => row },
    sessions: sessionsModule.makeSessionStore({ now }), cookies: sessionsModule, tickets: { issue: () => ({ ticket: "t" }), redeem: () => ({ refusal: "no" }) },
    readTokens: () => ({ file }), findToken: (f, presented) => f.tokens.find((e) => e.sha256 === sha256(presented)) ?? null,
    consumeLoginCode: () => ({ refusal: "unknown" }), writePauseWindows: () => ({ ok: true }),
    pageDeps: { env: {}, now, deployment: { folder: "pi-dispatch" }, fleet: { snapshot: async () => snapshot, councils, runById: async () => ({ missing: true }) } },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => { server.closeAllConnections?.(); await new Promise((resolve) => server.close(resolve)); });
  const { port } = server.address();
  const send = ({ method = "GET", path, headers = {}, body }) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, ...headers }, setHost: false }, (res) => {
      let said = "";
      res.setEncoding("utf8").on("data", (c) => { said += c; }).on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: said })).on("error", reject);
    });
    req.on("error", reject);
    req.end(body);
  });
  for (const [role, token] of Object.entries(TOKENS)) {
    const login = await send({ method: "POST", path: "/login", headers: { origin: `http://127.0.0.1:${port}`, "content-type": "application/json" }, body: JSON.stringify({ token }) });
    assert.equal(login.status, 200, login.text);
    const cookie = login.headers["set-cookie"][0].split(";")[0];
    const list = await send({ path: "/projects/api/council", headers: { cookie } });
    assert.equal(list.status, 200, role);
    const said = panel(list.text, "p-wcoc-list");
    assert.ok(said.includes("2 councils are not shown: a newer release wrote them, or their records are damaged."), `${role}: ${said}`);
    assert.ok(said.includes(role === "agent" ? "would-settle" : "api#118 Approval,"), `${role}: ${said}`);
    for (const [id, words] of [[newer.record.id, "newer release"], [damaged.record.id, "not"], [good.record.id, "api"]]) {
      const own = await send({ path: `/projects/api/council?run=${id}`, headers: { cookie } });
      assert.ok(own.status < 500 && own.text.includes(words), `${role}: ${own.status}`);
    }
  }
});

// ---- Decide now ----------------------------------------------------------------------------------------------------------------------

test("Decide now's plan says whose worker is gone, and one in a mode this build does not know is refused as that with nothing written", async () => {
  const at = async (record, left = null) => {
    const redis = fakeCouncilRedis();
    redis.disconnect = () => {};
    const store = makeCouncilStore({ redis, now: () => NOW });
    assert.equal(await store.open(record, CARD().text), true);
    if (left !== null) redis.lives.set(`council:r:${record.id}`, COUNCIL_KEPT_MS - left);
    const args = { url: "redis://127.0.0.1:1/0", redisFn: () => redis, now: () => NOW };
    return { store, plan: () => planCouncilTakeOver({ ...args, council: record.id }), take: (plan) => takeCouncil(plan, args) };
  };
  assert.equal((await (await at(votes())).plan()).plan.overdue, false);
  assert.equal((await (await at(dead())).plan()).plan.overdue, true);
  // The same record, read by a console an hour ahead of its worker: Valkey says it was written a minute ago.
  const hour = votes({ at: NOW - 60 * MIN, startedAt: NOW - 60 * MIN, deadlineAt: NOW - 55 * MIN });
  assert.deepEqual([(await (await at(hour)).plan()).plan.overdue, (await (await at(hour, MIN)).plan()).plan.overdue], [true, false]);
  const later = votes({ mode: "a-later-mode" });
  const world = await at(later);
  assert.match((await world.plan()).refusal, /^a newer release runs this council in a mode this console does not know, .*answer the request itself\. Nothing was changed$/);
  const plan = { ...(await (await at(votes())).plan()).plan, council: later.id };
  assert.deepEqual(await world.take(plan), { invalid: (await world.plan()).refusal }, "and never as a write nobody confirmed");
  assert.equal((await world.store.read(later.id)).taken, null);
});
