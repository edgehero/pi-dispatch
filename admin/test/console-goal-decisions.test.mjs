import assert from "node:assert/strict";
import { test } from "node:test";
import { askedNow, decidedNow, decisionDigest, decisionsOf, decisionsText, openDecisions } from "@edgehero/pi-dispatch/roadmap-decisions";
import { roadmapKeys } from "@edgehero/pi-dispatch/roadmap-store";
import { ACTION_AGENT_POLICIES } from "../src/action-policy.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { parkedForChat } from "../src/chat-reads.mjs";
import { ACTIONS, PAGE_UNASKABLE } from "../src/console/actions.mjs";
import { stateOf } from "../src/console/live.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { decisionsCount, decisionsSentence, decisionsWait } from "../src/console/panels/goal-decisions.mjs";
import { overviewGoal } from "../src/console/panels/project-overview.mjs";
import { decisionsShown, makeRoadmapService } from "../src/roadmap-view.mjs";
import { needKeyOf } from "../src/console/panels/needs.mjs";
import { ASKED, decidedRecord, decisionWorld, drawDecisions, laterRecord, mixedRecord, recordOf, settledOf } from "./helpers/decision-goldens.mjs";
import { NEEDS_NOW, needsFleet } from "./helpers/needs-goldens.mjs";
import { tasksSnapshot } from "./helpers/task-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issues #1573 and #1706: the decisions a goal waits for, in Needs you and on the project's Roadmap: which stands first, who reads what, and that no
// word of them, nor a way to answer, reaches anyone but a person.

const HOUR = 3_600_000;
/** The address of Needs you with billing's decisions open. */
const OPEN = `pick=${needKeyOf({ kind: "goal-decisions", ref: "billing", project: "billing" })}`;
/** The words of an element as markup with nothing folded away for the reader (its ? is a definition). */
const quiet = (html) => html.replace(/<details class="wf-tip"[^]*?<\/details>/g, "");
const textOf = (node) => (node?.nodeType === 3 ? node.data ?? node.textContent : [...(node?.childNodes ?? [])].map(textOf).join(" "));
const text = (html, id) => { const el = parseDocument(html).getElementById(id); return el === null || el === undefined ? null : textOf(el).replace(/\s+/g, " ").trim(); };
const panel = (html, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(html)?.[1] ?? null;
/** Every word of the six (but a date the project's own goals say too) that is the flow's or a person's: none may reach a reader who is no operator. */
const WORDS = [...ASKED.flatMap((d) => [d.question, d.why, ...d.choices.flatMap((c) => [c.label, c.effect])]), "The 12 in the pilot", "Ops until March"].filter((w) => typeof w === "string" && w.length > 9 && w !== "15 January");
const leaked = (value) => { const s = typeof value === "string" ? value.replace(/&#39;/g, "'") : JSON.stringify(value); return WORDS.filter((w) => s.includes(w)); };

test("Needs you has a line for each goal that waits, beside its own number, which opens its decisions: the one that holds up the most first, four in sight", async () => {
  const list = quiet((await drawDecisions({ page: "parked" })).html);
  assert.match(text(list, "p-wtc-you"), /Needs you 9 .*A goal waits .*billing's goal waits for 6 decisions/, "Needs you's own number holds none of them");
  assert.ok(list.includes(`href="/parked?${OPEN}#need"`));
  const { html, data } = await drawDecisions({ page: "parked", query: OPEN });
  const card = /<article class="rq[^]*?<\/article>/.exec(panel(html, "p-wtc-you"))[0];
  assert.deepEqual([...card.matchAll(/class="wq-key wdc-id" title="(D\d)"/g)].map((m) => m[1]), ["D1", "D3", "D2", "D4", "D5", "D6"], "by what each unblocks, then as the roadmap asks them");
  const folded = /<details class="wdc-more">([^]*?)<\/details>/.exec(card)[1];
  assert.deepEqual([...folded.matchAll(/title="(D\d)"/g)].map((m) => m[1]), ["D5", "D6"]);
  assert.match(text((await drawDecisions()).html, "p-headline"), /^billing's goal waits for 6 decisions\. Also needs you: /);
  assert.equal(data.snapshot.goalDecisions.rows[0].open, 6);
  // One suggestion stands picked, and counts only once a person presses Decide: each is a form of its own, for one act.
  const forms = [...card.matchAll(/<form class="act wq-why" data-action="([a-z-]+)"[^]*?<\/form>/g)];
  assert.deepEqual(forms.map((m) => m[1]), Array(6).fill("decision-answer"));
  assert.deepEqual(forms.map((m) => (m[0].match(/ checked/g) ?? []).length), [1, 0, 1, 1, 0, 0], "a decision with no suggestion has nothing picked");
  assert.ok(forms.every((m) => m[0].includes("Starts no run and spends nothing.")));
});

test("the words for one goal, several, none, and a read that failed: never that nothing waits over a decision, never none for not read", async () => {
  // One finished run, so Home is the usual page and not the first run's (#1365).
  const clear = { ...(await tasksSnapshot({ list: [], running: [], waiting: [], parked: [] })), runs: [{ jobId: "gh-1", kind: "github", target: "acme/web#12", project: "web", host: "build3", outcome: "completed", reason: null, startedAt: new Date(NEEDS_NOW - 2 * HOUR).toISOString(), endedAt: new Date(NEEDS_NOW - HOUR).toISOString() }] };
  const on = async (opts) => { const w = await decisionWorld({ snapshot: clear, ...opts }); const html = quiet((await drawDecisions({ world: w })).html); return { head: text(html, "p-headline"), you: text(html, "p-whc-you"), list: text(quiet((await drawDecisions({ page: "parked", world: w })).html), "p-wtc-you") }; };
  const none = await on({ records: { billing: recordOf([]) } });
  assert.match(none.head, /^All clear\./);
  assert.deepEqual([none.you, none.list], ["Nothing needs you", "Nothing needs you"]);
  const one = await on({ records: { billing: recordOf(ASKED.slice(0, 1)) } });
  assert.match(one.head, /^billing's goal waits for 1 decision\. Nothing else needs you/);
  assert.match(one.you, /billing's goal waits for 1 decision .*All on Tasks$/, "the first thing on Home, by its words");
  assert.match(one.list, /A goal waits billing's goal waits for 1 decision/);
  const lost = await on({ unreadable: "timeout" });
  const newer = await on({ records: { billing: null } });
  for (const [got, says] of [[lost, /could not be read/], [newer, /A newer release of pi-dispatch wrote these decisions/]]) for (const where of ["you", "list"]) assert.match(got[where], says, where);
  assert.ok(!/All clear/.test(lost.head));
  for (const got of [one, lost, newer]) for (const where of ["you", "list"]) assert.ok(!/All clear|Nothing needs you/.test(got[where]), got[where]);
  const count = (rows, over = {}) => decisionsCount({ goalDecisions: { rows, ...over } });
  assert.equal(decisionsSentence(count([{ project: "a", open: 2 }, { project: "b", open: 3 }])), "2 goals wait for 5 decisions");
  assert.equal(decisionsSentence(count([{ project: "a", open: 2 }, { project: "b", unread: true }])), "a's goal waits for at least 2 decisions");
  assert.deepEqual([decisionsWait({}), decisionsWait({ goalDecisions: { rows: [] } }), decisionsWait({ goalDecisions: { rows: [{ project: "a", open: 1 }] } }), decisionsWait({ goalDecisions: { rows: [], unreadable: "timeout" } })], [false, false, true, true]);
});

test("the project's Roadmap lists what is open and what was decided, says what an update asks again or no more, and offers each Undo; its goal line names the count", async () => {
  const records = { billing: laterRecord() };
  const page = (await drawDecisions({ page: "project-roadmap", query: "id=billing", records })).html;
  const card = text(page, "p-wrm-decisions");
  assert.match(card, /4 open/);
  assert.match(card, /What changed The partner's contract asks us to charge from February\. It was decided: Free until March, by ops,/);
  assert.match(card, /asked again: it stands above, open/);
  assert.match(card, /Which customers are first\? asked no more/);
  // D4 in other words is a question nobody answered: open, and its old answer stands by its own question.
  assert.match(card, /D4 now asks: Refunds at first: who does them\?/);
  assert.ok(!/Runs no longer get|No job gets|could not be read/.test(card), "and each of them still reaches the project's runs");
  assert.match(card, /from the project's newest 25 settled answers, gone 35 days after the last run/);
  assert.deepEqual([...panel(page, "p-wrm-decisions").matchAll(/data-action="decision-undo"/g)].length, 3);
  assert.match(text(page, "p-wrm-changed"), /Asked no more: Is a trial 14 or 30 days\?/, "what an update left out stands under What changed");
  assert.match(text(page, "p-wrm-waiting"), /No change to this roadmap waits for you\. 4 decisions do/);
  // And on the project's Overview, beside its goal, for every role.
  const { snapshot } = await decisionWorld({ records });
  for (const role of ["operator", "viewer", "agent"]) {
    const view = { role, now: NEEDS_NOW, query: { id: "billing" }, data: { snapshot, now: NEEDS_NOW } };
    assert.match(String(overviewGoal(view)), /<a class="link" href="\/projects\/billing\/roadmap#p-wrm-decisions">Its goal waits for 4 decisions<\/a>/, role);
    assert.ok(!/Its goal waits/.test(String(overviewGoal({ ...view, query: { id: "web" } }))), "and not where it waits for none");
  }
});

test("a viewer, an agent, a read-only console, the fleet chat and /api/state: how many, and never what they ask or a way to answer", async () => {
  const records = { billing: decidedRecord() };
  for (const role of ["viewer", "agent"]) {
    for (const [page, query, id] of [["overview", "", "p-headline"], ["project-roadmap", "id=billing", "p-wrm-decisions"], ["parked", OPEN, "p-wtc-you"]]) {
      const w = await decisionWorld({ records });
      const { html, data } = await drawDecisions({ page, query, role, world: w });
      assert.match(text(html, id), /(?:goal waits for 4 decisions)/, `${role}: ${page}`);
      assert.deepEqual([leaked(html), leaked(data), w.asked], [[], [], []], `${role}: ${page} asks for no word of them`);
      assert.ok(!/decision-answer|decision-undo/.test(html), `${role}: ${page} has nothing to press`);
    }
    // A live load reads the words for an operator's tab; another role's stream draws none of them.
    const live = await drawDecisions({ page: "parked", query: OPEN, role, live: true, world: await decisionWorld({ records }) });
    assert.ok(leaked(live.data).length > 0, "the load holds them");
    assert.deepEqual(leaked(live.html), [], `${role}: the live page does not`);
  }
  // What an agent is handed of a load, key by key, holds the counts alone.
  const { data } = await drawDecisions({ world: await decisionWorld({ records }) });
  const copy = agentReadProjection(data);
  assert.deepEqual([leaked(copy), copy.decisionTitles], [[], undefined]);
  assert.deepEqual(copy.goalDecisions, { rows: [{ project: "billing", open: 4 }] });
  // A console that takes no change: what each asks, and no choice.
  const shut = await drawDecisions({ page: "parked", query: OPEN, readOnly: true, records });
  const article = /<article class="rq[^]*?<\/article>/.exec(panel(shut.html, "p-wtc-you"))[0];
  assert.match(article, /Who answers customers in the first week\?/);
  assert.ok(!/Us, by mail|decision-answer|type="submit"/.test(article));
  assert.ok(!/Yours to decide|Suggested:/.test(article), "and it does not say that nothing is suggested");
  assert.ok(shut.data.goalDecisions.rows[0].open.every((d) => !("choices" in d) && !("suggested" in d)), "nor does the load hold them");
  // The fleet chat's read for a person who is an operator holds no word either: its answer goes to a model.
  const w = await decisionWorld({ records });
  const deps = { fleet: needsFleet(w.snapshot), roadmap: w.roadmap, now: () => NEEDS_NOW, deployment: { folder: "pi-dispatch" } };
  for (const role of ["operator", "viewer", "agent"]) {
    const answer = await parkedForChat({}, { pages: { loadPageData, parsePageQuery }, pageDeps: deps, fleet: deps.fleet, roadmap: w.roadmap, readOnly: () => false }, { role, name: role });
    assert.deepEqual([answer.goalDecisions.rows.map((r) => [r.project, r.open]), leaked(answer)], [[["billing", 4]], []], role);
    const home = await loadPageData("overview", {}, deps, { role, chat: true });
    assert.deepEqual([leaked(home), home.goalDecisions], [[], undefined], `${role}: nor does Home as the chat loads it`);
  }
  assert.deepEqual(w.asked, []);
  const state = stateOf(w.snapshot, "operator", { now: NEEDS_NOW });
  assert.deepEqual([state.goalDecisions.projects.map((p) => [p.project, p.open]), leaked(state)], [[["billing", 4]], []]);
  // Even a snapshot that held the words would hand none of them on.
  const worded = stateOf({ ...w.snapshot, goalDecisions: { rows: [{ project: "billing", open: decidedRecord().list }] } }, "operator", { now: NEEDS_NOW });
  assert.deepEqual(leaked(worded), []);
});

test("the flow's words are text: markup, a link and a line break of an update draw nothing of their own", async () => {
  const evil = [{ id: "D1", question: '<img src=x onerror="a()"> [x](https://evil.test)', why: "</section><script>1</script>", choices: [{ label: '"><b>one</b>' }, { label: "two", effect: "<a href=//evil.test>go</a>" }], suggested: '"><b>one</b>', changed: undefined, unblocks: [] }];
  for (const [page, query, id] of [["parked", OPEN, "p-wtc-you"], ["project-roadmap", "id=billing", "p-wrm-decisions"]]) {
    const { html } = await drawDecisions({ page, query, records: { billing: recordOf(evil.map(({ changed: _c, ...d }) => d)) } });
    const card = panel(html, id);
    assert.ok(!/<img|<script>|<b>one|<a href=\/\/|href="[^"]*evil/.test(card), page);
    assert.ok(card.includes("&lt;img") && card.includes("&lt;script&gt;"), page);
  }
});

test("no act but a person's own: both stand in the console's one table, in no agent's, no page's and no other name for them", () => {
  for (const name of ["decision-answer", "decision-undo"]) {
    const act = ACTIONS.find((a) => a.name === name);
    assert.deepEqual([act.paid, act.bulk, PAGE_UNASKABLE.includes(name)], [false, false, true], name);
    // No tool, no agent token and no council's rule reaches a person's own act.
    assert.deepEqual([ACTION_AGENT_POLICIES[name].mode, ACTION_AGENT_POLICIES[name].tools], ["person", []], name);
  }
});

/** A Valkey of strings and hashes, as far as the store asks it, over `kv`. */
const redisOver = (kv) => new Proxy({}, { get: (_t, name) => (name === "then" ? undefined : async (...args) => (name === "get" ? kv.get(args[0]) ?? null : name === "set" ? (kv.set(args[0], args[1]), "OK") : name === "eval" ? 1 : null)) });

test("the service: the last read decides what an item still unblocks, counts are kept until a person answers, and a record this release cannot read is said", async () => {
  const facts = (over = {}) => ({ at: "2026-10-08T08:00:00.000Z", cut: false, repos: [{ member: "github:acme/billing", state: "read" }], items: [{ ref: "github:acme/billing#266", kind: "issue" }], ...over });
  assert.deepEqual(decisionsShown(recordOf(), facts()).open.map((d) => d.id).slice(0, 2), ["D2", "D1"], "what closed since holds nothing up");
  assert.deepEqual(decisionsShown(recordOf(), facts()).open.find((d) => d.id === "D1").unblocks, []);
  assert.equal(decisionsShown(recordOf(), facts({ cut: true })).open[0].id, "D1", "a read that was cut says nothing of what it left out");
  assert.equal(decisionsShown(recordOf(), null).open[0].id, "D1");
  const kv = new Map([[roadmapKeys("billing").decisions, decisionsText(recordOf())], [roadmapKeys("web").decisions, JSON.stringify({ v: 9 })]]);
  let now = NEEDS_NOW;
  const service = makeRoadmapService({ redis: redisOver(kv), logsDir: null, now: () => now });
  const counts = await service.decisionsNow(["billing", "web", "api"]);
  assert.deepEqual(counts.rows.map((r) => [r.project, r.unread ?? r.open]), [["billing", 6], ["web", true]].concat(counts.rows.length === 3 ? [["api", 0]] : []));
  assert.deepEqual(leaked(counts), [], "counts alone");
  const worded = (await service.decisions(["billing"], { words: true })).rows[0];
  assert.equal(worded.open[0].digest, decisionDigest(worded.open[0]), "each with the digest its answer names");
});

test("a decided one stands while the roadmap asks it in the same words, and comes back in them only for a named change", () => {
  const settled = decidedRecord();
  const again = askedNow(settled, [{ ...ASKED[1], why: "Said otherwise." }], { at: NEEDS_NOW });
  assert.deepEqual(openDecisions(again), []);
  assert.deepEqual(openDecisions(askedNow(settled, [{ ...ASKED[1], changed: "The contract moved." }], { at: NEEDS_NOW })).map((d) => d.id), ["D1"]);
  assert.ok(decisionsOf(decisionsText(decidedNow(recordOf(), recordOf().list[1], { answer: "Free until March", way: "choice", at: NEEDS_NOW, by: "ops" }))).decided.length > 0);
});

test("an open question under the id of a decided one is open in Needs you, on the Roadmap and in the count, with what was decided beside it", async () => {
  // The next update leaves the decided D1 out and numbers the open D3 as D1, a brand new question as D2 and a reworded D4.
  const next = askedNow(decidedRecord(), [{ ...ASKED[2], id: "D1" }, { ...ASKED[4], id: "D0", question: "Who signs the contract?" }, { ...ASKED[3], question: "Refunds at first: who does them?" }], { at: NEEDS_NOW - HOUR });
  const world = await decisionWorld({ records: { billing: next } });
  assert.deepEqual(world.snapshot.goalDecisions.rows.map((r) => r.open), [3], "the count every role reads");
  const home = (await drawDecisions({ world })).html;
  assert.match(text(home, "p-headline"), /billing's goal waits for 3 decisions/);
  for (const [html, id] of [[(await drawDecisions({ page: "parked", query: OPEN, world })).html, "p-wtc-you"], [(await drawDecisions({ page: "project-roadmap", query: "id=billing", world })).html, "p-wrm-decisions"]]) {
    const card = text(html, id);
    assert.equal(panel(html, id).split('data-action="decision-answer"').length - 1, 3, id);
    assert.match(card, /Who answers customers in the first week\?.*It was decided: Free until March, by ops, 4m ago ?\. It was asked then: Charge for exports at launch, or later\?/, id);
    assert.match(card, /It was decided: The 12 in the pilot, by sam, .*It was asked then: Which customers are first\?/, id);
    assert.match(card, /It was decided: Ops until March\. After that in the app\., by ops, .*It was asked then: How do refunds go at first\?/, id);
    assert.ok(!/Asked again/.test(card), `${id}: nobody asked it again`);
  }
  const { data } = await drawDecisions({ page: "project-roadmap", query: "id=billing", world });
  assert.deepEqual(data.goalDecisions.rows[0].left.map((l) => l.id), ["D2", "D5", "D6"], "one that only got another id is not asked no more");
});

test("a decided row says when its answer no longer reaches runs: off the project's list, or held back while the question is open in other words; and says so where that was not read", async () => {
  const on = async (record, settled) => { const { html, data } = await drawDecisions({ page: "project-roadmap", query: "id=billing", records: { billing: record }, settled }); return { card: text(html, "p-wrm-decisions"), reach: Object.fromEntries(data.goalDecisions.rows[0].decided.map((e) => [e.id, e.reaches])) }; };
  const record = decidedRecord();
  assert.deepEqual((await on(record, null)).reach, { D0: true, D1: true, D4: true });
  const pushed = await on(record, { settled: settledOf(record, ["D0"]) });
  assert.deepEqual(pushed.reach, { D0: false, D1: true, D4: true });
  assert.equal(pushed.card.split("Runs no longer get this answer").length - 1, 1);
  assert.match(pushed.card, /Which customers are first\?.*Runs no longer get this answer/);
  assert.deepEqual((await on(record, { settled: settledOf(record).map((e) => (e.id.toLowerCase().startsWith("goal-d1-") ? { ...e, answer: "Another" } : e)) })).reach.D1, false, "another answer under its id is not this one");
  const mixed = await on(mixedRecord(), null);
  assert.deepEqual([mixed.reach.D1, mixed.reach.D4], [false, true]);
  assert.match(mixed.card, /It was decided: Free until March, by ops, 4m ago ?\. Its choices were others then\./);
  assert.match(mixed.card, /No job gets this answer while the roadmap asks the question otherwise/);
  for (const unread of [{ unread: true }, { settled: null }]) {
    const lost = await on(record, unread);
    assert.deepEqual(lost.reach, { D0: null, D1: null, D4: null });
    assert.match(lost.card, /Whether runs still get each of these could not be read\./);
    assert.ok(!/Runs no longer get/.test(lost.card));
  }
});
