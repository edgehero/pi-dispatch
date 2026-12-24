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
import { projectGoals } from "../src/console/panels/roadmap.mjs";
import { decisionsShown, makeRoadmapService } from "../src/roadmap-view.mjs";
import { ASKED, decidedRecord, decisionWorld, drawDecisions, laterRecord, recordOf } from "./helpers/decision-goldens.mjs";
import { NEEDS_NOW, needsFleet } from "./helpers/needs-goldens.mjs";
import { tasksSnapshot } from "./helpers/task-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

// Issue #1573: the decisions a goal waits for, on Home and on the project's Roadmap: which stands first, who reads what, and that no
// word of them, nor a way to answer, reaches anyone but a person.

const textOf = (node) => (node?.nodeType === 3 ? node.data ?? node.textContent : [...(node?.childNodes ?? [])].map(textOf).join(" "));
const text = (html, id) => { const el = parseDocument(html).getElementById(id); return el === null || el === undefined ? null : textOf(el).replace(/\s+/g, " ").trim(); };
const panel = (html, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(html)?.[1] ?? null;
/** Every word of the six (but a date the project's own goals say too) that is the flow's or a person's: none may reach a reader who is no operator. */
const WORDS = [...ASKED.flatMap((d) => [d.question, d.why, ...d.choices.flatMap((c) => [c.label, c.effect])]), "The 12 in the pilot", "Ops until March"].filter((w) => typeof w === "string" && w.length > 9 && w !== "15 January");
const leaked = (value) => { const s = typeof value === "string" ? value.replace(/&#39;/g, "'") : JSON.stringify(value); return WORDS.filter((w) => s.includes(w)); };

test("Home draws a goal's decisions above Needs you, the one that holds up the most first, four in sight, and counts them apart", async () => {
  const { html, data } = await drawDecisions();
  assert.ok(html.indexOf('id="p-wh-goal"') > 0 && html.indexOf('id="p-wh-goal"') < html.indexOf('id="p-wh-you"'));
  const card = panel(html, "p-wh-goal");
  assert.deepEqual([...card.matchAll(/class="wq-key wdc-id" title="(D\d)"/g)].map((m) => m[1]), ["D1", "D3", "D2", "D4", "D5", "D6"], "by what each unblocks, then as the roadmap asks them");
  const folded = /<details class="wdc-more">([^]*?)<\/details>/.exec(card)[1];
  assert.deepEqual([...folded.matchAll(/title="(D\d)"/g)].map((m) => m[1]), ["D5", "D6"]);
  assert.match(text(html, "p-headline"), /^billing's goal waits for 6 decisions\. Also needs you: /);
  assert.match(text(html, "p-wh-you"), /9 requests/, "and Needs you's own number holds none of them");
  assert.equal(data.snapshot.goalDecisions.rows[0].open, 6);
  // One suggestion stands picked, and counts only once a person presses Decide: each is a form of its own, for one act.
  const forms = [...card.matchAll(/<form class="act wq-why" data-action="([a-z-]+)"[^]*?<\/form>/g)];
  assert.deepEqual(forms.map((m) => m[1]), Array(6).fill("decision-answer"));
  assert.deepEqual(forms.map((m) => (m[0].match(/ checked/g) ?? []).length), [1, 0, 1, 1, 0, 0], "a decision with no suggestion has nothing picked");
  assert.ok(forms.every((m) => m[0].includes("Starts no run and spends nothing.")));
});

test("Home's words for one goal, several, none, and a read that failed: never all clear over a decision, never none for not read", async () => {
  const clear = await tasksSnapshot({ list: [], running: [], waiting: [], parked: [] });
  const on = async (opts) => { const w = await decisionWorld({ snapshot: clear, ...opts }); const { html } = await drawDecisions({ world: w }); return { head: text(html, "p-headline"), goal: panel(html, "p-wh-goal"), you: text(html, "p-wh-you"), list: text((await drawDecisions({ page: "parked", world: w })).html, "p-wrq-needs") }; };
  const none = await on({ records: { billing: recordOf([]) } });
  assert.match(none.head, /^All clear\./);
  assert.equal(none.goal, "", "no card");
  const one = await on({ records: { billing: recordOf(ASKED.slice(0, 1)) } });
  assert.match(one.head, /^billing's goal waits for 1 decision\. Nothing else needs you/);
  assert.match(one.you, /Nothing else needs you/);
  assert.ok(!/All clear/.test(`${one.head} ${one.you} ${one.list}`), "nowhere");
  assert.match(one.list, /billing's goal waits for 1 decision\. It stands on Home ?, not in this count\./);
  const lost = await on({ unreadable: "timeout" });
  assert.match(lost.goal, /could not be read/);
  assert.ok(!/All clear/.test(lost.head));
  const newer = await on({ records: { billing: null } });
  assert.match(newer.goal, /A newer release of pi-dispatch wrote these decisions/);
  const count = (rows, over = {}) => decisionsCount({ goalDecisions: { rows, ...over } });
  assert.equal(decisionsSentence(count([{ project: "a", open: 2 }, { project: "b", open: 3 }])), "2 goals wait for 5 decisions");
  assert.equal(decisionsSentence(count([{ project: "a", open: 2 }, { project: "b", unread: true }])), "a's goal waits for at least 2 decisions");
  assert.deepEqual([decisionsWait({}), decisionsWait({ goalDecisions: { rows: [] } }), decisionsWait({ goalDecisions: { rows: [{ project: "a", open: 1 }] } }), decisionsWait({ goalDecisions: { rows: [], unreadable: "timeout" } })], [false, false, true, true]);
});

test("the project's Roadmap lists what is open and what was decided, says what an update asks again or no more, and offers each Undo; its goal line names the count", async () => {
  const records = { billing: laterRecord() };
  const page = (await drawDecisions({ page: "project-roadmap", query: "id=billing", records })).html;
  const card = text(page, "p-wrm-decisions");
  assert.match(card, /3 open/);
  assert.match(card, /What changed The partner's contract asks us to charge from February\. It was decided: Free until March, by ops,/);
  assert.match(card, /asked again: it stands above, open/);
  assert.match(card, /Which customers are first\? asked no more/);
  assert.match(card, /The roadmap words it now: Refunds at first: who does them\?/);
  assert.deepEqual([...panel(page, "p-wrm-decisions").matchAll(/data-action="decision-undo"/g)].length, 3);
  assert.match(text(page, "p-wrm-changed"), /Asked no more: Is a trial 14 or 30 days\?/, "what an update left out stands under What changed");
  assert.match(text(page, "p-wrm-waiting"), /No change to this roadmap waits for you\. 3 decisions do/);
  // And on the project's Overview, beside its goal, for every role.
  const { snapshot } = await decisionWorld({ records });
  for (const role of ["operator", "viewer", "agent"]) {
    const view = { role, now: NEEDS_NOW, query: { id: "billing" }, data: { snapshot, now: NEEDS_NOW } };
    assert.match(String(projectGoals(view)), /<a class="link" href="\/projects\/billing\/roadmap#p-wrm-decisions">Its goal waits for 3 decisions<\/a>/, role);
    assert.ok(!/Its goal waits/.test(String(projectGoals({ ...view, query: { id: "web" } }))), "and not where it waits for none");
  }
});

test("a viewer, an agent, a read-only console, the fleet chat and /api/state: how many, and never what they ask or a way to answer", async () => {
  const records = { billing: decidedRecord() };
  for (const role of ["viewer", "agent"]) {
    for (const [page, query, id] of [["overview", "", "p-wh-goal"], ["project-roadmap", "id=billing", "p-wrm-decisions"], ["parked", "", "p-wrq-needs"]]) {
      const w = await decisionWorld({ records });
      const { html, data } = await drawDecisions({ page, query, role, world: w });
      assert.match(text(html, id), /(?:goal waits for 4 decisions)/, `${role}: ${page}`);
      assert.deepEqual([leaked(html), leaked(data), w.asked], [[], [], []], `${role}: ${page} asks for no word of them`);
      assert.ok(!/decision-answer|decision-undo/.test(html), `${role}: ${page} has nothing to press`);
    }
    // A live load reads the words for an operator's tab; another role's stream draws none of them.
    const live = await drawDecisions({ role, live: true, world: await decisionWorld({ records }) });
    assert.ok(leaked(live.data).length > 0, "the load holds them");
    assert.deepEqual(leaked(live.html), [], `${role}: the live page does not`);
  }
  // What an agent is handed of a load, key by key, holds the counts alone.
  const { data } = await drawDecisions({ world: await decisionWorld({ records }) });
  const copy = agentReadProjection(data);
  assert.deepEqual([leaked(copy), copy.decisionTitles], [[], undefined]);
  assert.deepEqual(copy.goalDecisions, { rows: [{ project: "billing", open: 4 }] });
  // A console that takes no change: what each asks, and no choice.
  const shut = await drawDecisions({ readOnly: true, records });
  assert.match(text(shut.html, "p-wh-goal"), /Who answers customers in the first week\?/);
  assert.ok(!/Us, by mail|decision-answer|type="submit"/.test(panel(shut.html, "p-wh-goal")));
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
  for (const [page, query, id] of [["overview", "", "p-wh-goal"], ["project-roadmap", "id=billing", "p-wrm-decisions"]]) {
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

test("an update that asks a decided one in other words leaves its answer standing, and asks it again only for a named change", () => {
  const settled = decidedRecord();
  const again = askedNow(settled, [{ ...ASKED[1], why: "Said otherwise." }], { at: NEEDS_NOW });
  assert.deepEqual(openDecisions(again), []);
  assert.deepEqual(openDecisions(askedNow(settled, [{ ...ASKED[1], changed: "The contract moved." }], { at: NEEDS_NOW })).map((d) => d.id), ["D1"]);
  assert.ok(decisionsOf(decisionsText(decidedNow(recordOf(), recordOf().list[1], { answer: "Free until March", way: "choice", at: NEEDS_NOW, by: "ops" }))).decided.length > 0);
});
