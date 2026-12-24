import assert from "node:assert/strict";
import { test } from "node:test";
import { needsYouRequestIds } from "../src/console/needs-you.mjs";
import { loadPageData, renderPage } from "../src/console/pages.mjs";
import { homeResidentIds } from "../src/console/panels/home.mjs";
import { drawTasks, tasksFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";

// Issue #1462, the owner's decision of 15 Dec: Home's Needs you drew an always-on automation's question as its cue alone
// ("triage resident asks", "Awaiting input."), since Home's load did not read its words, so five questions of one automation
// were five rows alike. Home now reads them as the board and Needs you read theirs: in the one question read, for the rows it
// draws, an operator's alone (on a read-only console too, without the choices), never a viewer's. Every instant is the test's
// own: each load and page is handed `now`, and nothing reads the wall clock.

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-10-08T15:39:08Z");
const QUERY = { rows: null, zoom: null, project: null };
const id = (c) => c.repeat(64);

/** An always-on automation's open question as a parked row holds it (`readParkedRuns`' resident rows): no words, its cue's. */
const residentRow = (qid, { resident = "triage", agoMs = 12 * MIN, options = "free-text" } = {}) => ({
  target: null, kind: null, jobId: null, resident, questionId: qid, project: null, parkedAt: NOW - agoMs, ageMs: agoMs, answered: false, chainCount: null, answering: false,
  question: { id: qid, state: "open", mode: "page", resident, cue: "input", cueWords: "Awaiting input", options, ...(options === "choice" ? { choiceKeys: ["api", "web"] } : {}), askCount: 1, generation: 1 },
});
/** A run's open choice question on api#131. */
const runChoiceRow = (qid, agoMs) => ({ target: "acme/api#131", kind: "github", jobId: "gh-2f6a", project: "api", parkedAt: NOW - agoMs, ageMs: agoMs, answered: false, chainCount: null, pendingScan: { jobId: null }, question: { id: qid, state: "open", mode: "resume", cue: "decision", cueWords: "Needs a decision", options: "choice", choiceKeys: ["per-key", "per-account"], generation: 1 } });
const snapshotOf = (parked, failed = []) => ({ parked, failed: { rows: failed, more: 0 }, doctor: { hosts: [], more: 0 }, hostBudgets: [], queue: { workers: 1, counts: {} } });

/** What each question asks, by id, as the operator-only read returns it (`questionChoices`' `words`). */
const WORDS = Object.freeze({
  [id("1")]: "New issues about the export page: should I label them for api, or for web?",
  [id("2")]: "Support issue 88 names two products. Which team owns it?",
  [id("3")]: "Should the nightly tidy keep last week's exports?",
  [id("4")]: "Which release does the export rewrite go in?",
  [id("5")]: "May I close web#509 as a duplicate of web#502?",
  [id("6")]: "Should billing's invoices round to the cent?",
  [id("7")]: "Is the changelog on docs or on the web site?",
});

/** A fleet over `snapshot` that records each question read: the words of the ids asked, and a choice's label it may never show. */
function fleetOf(snapshot, { read = null } = {}) {
  const asked = [];
  const fleet = {
    snapshot: async () => snapshot,
    questionChoices: async (ids) => {
      asked.push(ids);
      if (read !== null) return read;
      const words = Object.fromEntries(ids.filter((q) => Object.hasOwn(WORDS, q)).map((q) => [q, { text: WORDS[q], item: null }]));
      return { choices: Object.fromEntries(ids.map((q) => [q, [{ key: "api", label: "CANARY LABEL" }, { key: "web", label: "Web" }]])), words };
    },
  };
  return { fleet, asked };
}

const load = (fleet, who) => loadPageData("overview", QUERY, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, who);
async function draw(data, role, { readOnly = false } = {}) {
  const page = await renderPage("overview", { query: QUERY, session: { name: role === "viewer" ? "sam" : "ops", role }, data, readOnly, theme: null, flash: null, maxStreams: 4 });
  return String(page.html);
}
/** Home's Needs you rows, each as its text, from a page. */
function homeRows(page) {
  const at = page.indexOf('id="p-wh-you"');
  assert.ok(at > 0, "Home draws Needs you");
  const panel = page.slice(at, page.indexOf("</section>", at));
  return [...panel.matchAll(/<li class="ny"[^>]*>([^]*?)<\/li>/g)].map(([, row]) => row);
}
const text = (h) => h.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();

test("an operator's Home quotes an always-on automation's question in its words, with who asked on its page and Answer there", async () => {
  const s = snapshotOf([residentRow(id("1"))]);
  const { fleet, asked } = fleetOf(s);
  const data = await load(fleet, { role: "operator" });
  assert.deepEqual(asked, [[id("1")]], "one read, of the one question Home draws");
  const [row] = homeRows(await draw(data, "operator"));
  assert.match(row, /<b class="ny__t">triage resident asks<\/b><blockquote class="ny__q"><p><span class="ny__body">“New issues about the export page: should I label them for api, or for web\?”<\/span><\/p><footer><span class="wf-pi wf-pi--sm">pi<\/span>triage asked on its page<\/footer><\/blockquote>/);
  assert.equal(text(row).includes("Awaiting input"), false, "its words, not its cue");
  assert.match(row, /href="\/automation\/residents\/triage\?question=1{64}#lp-q-1{12}"[^>]*>[^]*Answer<\/a>/, "Answer opens it on its page");
  assert.equal(row.includes("CANARY"), false, "no choice's label is drawn: a choice is made on its page");
});

test("five questions of one automation are five rows in their own words, not five alike (the owner's case)", async () => {
  const s = snapshotOf([1, 2, 3, 4, 5].map((n) => residentRow(id(String(n)), { agoMs: n * MIN })));
  const { fleet } = fleetOf(s);
  const rows = homeRows(await draw(await load(fleet, { role: "operator" }), "operator"));
  assert.equal(rows.length, 5);
  const said = rows.map((r) => /<blockquote class="ny__q"><p><span class="ny__body">“([^<]*)”<\/span>/.exec(r)?.[1]?.replace(/&#39;/g, "'"));
  assert.deepEqual(said, [5, 4, 3, 2, 1].map((n) => WORDS[id(String(n))]), "the oldest first, each in its words");
  assert.equal(new Set(rows.map(text)).size, 5);
});

test("a viewer's and an agent's Home read none of an always-on automation's words and draw none, even from an operator's shared load", async () => {
  const s = snapshotOf([residentRow(id("1")), residentRow(id("2"), { resident: "inbox-desk", agoMs: 30 * MIN })]);
  const { fleet, asked } = fleetOf(s);
  for (const who of [{ role: "viewer" }, { live: true, role: "viewer" }]) {
    asked.length = 0;
    const data = await load(fleet, who);
    assert.deepEqual(asked, [], `${JSON.stringify(who)}: no read`);
    assert.equal(data.questionChoices, undefined);
  }
  // The fleet chat's read of Home is its operator's, as its read of Needs you is (`REQ-FLEET-CHAT`); a viewer's chat reads none.
  asked.length = 0;
  await load(fleet, { role: "operator", chat: true });
  assert.deepEqual(asked, [[id("2"), id("1")]], "the fleet chat's read for an operator");
  asked.length = 0;
  await load(fleet, { role: "viewer", chat: true });
  assert.deepEqual(asked, [], "and none for a viewer's");
  // An agent's load, plain, live, on a read-only console or for the fleet chat, reads none, and its page draws none of them.
  for (const who of [{ role: "agent" }, { live: true, role: "agent" }, { role: "agent", readOnly: true }, { role: "agent", chat: true }]) {
    asked.length = 0;
    const data = await load(fleet, who);
    assert.deepEqual(asked, [], `${JSON.stringify(who)}: no read`);
    assert.equal(data.questionChoices, undefined, JSON.stringify(who));
  }
  const viewerPage = await draw(await load(fleet, { role: "viewer" }), "viewer");
  // A live load names no role: it reads for every tab, and the hub draws a viewer's tab from it by its role.
  asked.length = 0;
  const shared = await load(fleet, { live: true });
  assert.deepEqual(asked, [[id("2"), id("1")]], "a live load an operator watches reads them once");
  for (const page of [viewerPage, await draw(shared, "viewer"), await draw(shared, "agent")]) {
    const rows = homeRows(page);
    assert.equal(rows.length, 2, "both rows, each its automation, kind and wait");
    for (const row of rows) assert.match(text(row), /Always on asks .* A person decides this\. Only an operator sees the rest\.$/);
    for (const words of Object.values(WORDS)) assert.equal(page.includes(words) || page.includes(words.replace(/'/g, "&#39;")), false, `a viewer never reads: ${words}`);
    assert.equal(page.includes("asked on its page"), false);
  }
});

test("a read-only console's Home keeps the question in its words and drops the choices from its load, as the board and Needs you do", async () => {
  // A choice question, so the store's record holds choices whose labels a read-only console's load may never hold.
  const s = snapshotOf([residentRow(id("1"), { options: "choice" })]);
  const { fleet, asked } = fleetOf(s);
  for (const who of [{ role: "operator", readOnly: true }, { live: true, readOnly: true }]) {
    asked.length = 0;
    const data = await load(fleet, who);
    assert.deepEqual(asked, [[id("1")]], `${JSON.stringify(who)}: the always-on automation's question alone`);
    assert.deepEqual(data.questionChoices.choices, {}, "no choice is kept");
    assert.equal(JSON.stringify(data).includes("CANARY"), false, "and no label anywhere in the load");
    const [row] = homeRows(await draw(data, "operator", { readOnly: true }));
    assert.ok(row.includes(`<span class="ny__body">“${WORDS[id("1")]}”</span>`), "the ask stays");
    assert.ok(text(row).endsWith("This console is read-only: the choices are made on one that takes changes."));
    assert.equal(row.includes("Answer"), false, "no Answer on a console that takes no change");
  }
  // A read-only console's viewer reads none either.
  asked.length = 0;
  await load(fleet, { role: "viewer", readOnly: true });
  assert.deepEqual(asked, []);
});

test("Home's read asks for exactly the always-on automations' questions among the rows it draws, at most five, and none where there are none", async () => {
  const ids = (who, s) => { const { fleet, asked } = fleetOf(s); return load(fleet, who).then(() => asked); };
  // Seven questions of one automation: the five Home draws, the oldest first, and the two past them never.
  const seven = snapshotOf([1, 2, 3, 4, 5, 6, 7].map((n) => residentRow(id(String(n)), { agoMs: n * HOUR })));
  const drawn = [7, 6, 5, 4, 3].map((n) => id(String(n)));
  assert.deepEqual(homeResidentIds(seven, NOW), drawn);
  for (const who of [{ role: "operator" }, { live: true }, { role: "operator", readOnly: true }, { live: true, readOnly: true }]) {
    const asked = await ids(who, seven);
    assert.equal(asked.length, 1, `${JSON.stringify(who)}: one read`);
    assert.deepEqual(asked[0], drawn, `${JSON.stringify(who)}: the five drawn, so a live tick reads no more than five`);
  }
  // Older questions of runs take the five rows of Home's Decide: its row is not drawn, so nothing is read, though it is
  // among the most urgent questions of its own kind (the read REJECTED in `homeResidentIds`). A question with choices too: the choice
  // labels Home reads with their words are a run's alone, as Home draws no button for an always-on automation's question.
  const older = ["a", "b", "c", "d", "e"].map((c, i) => { const row = runChoiceRow(id(c), (i + 1) * DAY); return { ...row, jobId: `gh-q${i}`, target: `acme/web#${i}`, question: { ...row.question, options: "free-text", choiceKeys: undefined } }; });
  for (const options of ["free-text", "choice"]) {
    const pushed = snapshotOf([residentRow(id("1"), { agoMs: 10 * MIN, options }), ...older]);
    assert.deepEqual(homeResidentIds(pushed, NOW), [], options);
    for (const who of [{ role: "operator" }, { live: true }, { role: "operator", readOnly: true }]) assert.deepEqual(await ids(who, pushed), [], `${options}, ${JSON.stringify(who)}: no read for a row Home does not draw`);
    // With one question fewer it is drawn, fifth, and read once.
    assert.deepEqual(await ids({ role: "operator" }, snapshotOf([residentRow(id("1"), { agoMs: 10 * MIN, options }), ...older.slice(1)])), [[id("1")]], options);
  }
  // No always-on automation asks: no read where nothing else needs one either, and a run's choice question alone where it does.
  assert.deepEqual(await ids({ role: "operator" }, snapshotOf([])), []);
  assert.deepEqual(await ids({ role: "operator" }, snapshotOf([{ ...runChoiceRow(id("a"), HOUR), question: { ...runChoiceRow(id("a"), HOUR).question, options: "free-text", choiceKeys: undefined } }])), []);
  assert.deepEqual(await ids({ role: "operator" }, snapshotOf([runChoiceRow(id("a"), HOUR)])), [[id("a")]]);
  // Both kinds in one read, still within the five Home draws.
  const both = await ids({ role: "operator" }, snapshotOf([runChoiceRow(id("a"), 2 * DAY), ...[1, 2, 3, 4, 5, 6].map((n) => residentRow(id(String(n)), { agoMs: n * HOUR }))]));
  assert.deepEqual(both, [[id("a"), id("6"), id("5"), id("4"), id("3")]]);
  // A question being answered now, or answered, is no row of Home's, so it is not read.
  const answering = snapshotOf([{ ...residentRow(id("1")), answering: "gh-console-1" }, { ...residentRow(id("2")), answered: true }]);
  assert.deepEqual(homeResidentIds(answering, NOW), []);
  assert.deepEqual(homeResidentIds(null, NOW), []);
});

test("a read that fails says so on Home's row, beside the cue, and on the board's card by the same part; a viewer reads neither", async () => {
  const s = snapshotOf([residentRow(id("1"))]);
  const { fleet } = fleetOf(s, { read: { unreachable: true } });
  for (const readOnly of [false, true]) {
    const data = await load(fleet, { role: "operator", readOnly });
    const [row] = homeRows(await draw(data, "operator", { readOnly }));
    assert.match(row, /<b class="ny__t">triage resident asks<\/b><p class="ny__lead">Awaiting input\.<\/p><p class="ny__s">Its words could not be read just now\.<\/p>/, `read-only ${readOnly}`);
  }
  // A read that answered without this question's words (its record gone) is no failure: its cue, and nothing said.
  const gone = fleetOf(s, { read: { choices: {}, words: {} } }).fleet;
  const [row] = homeRows(await draw(await load(gone, { role: "operator" }), "operator"));
  assert.match(row, /<p class="ny__lead">Awaiting input\.<\/p>/);
  assert.equal(row.includes("could not be read"), false);
  // A viewer's row draws neither the cue's words nor the read.
  const viewer = homeRows(await draw(await load(fleet, { live: true }), "viewer"))[0];
  assert.equal(viewer.includes("could not be read") || viewer.includes("Awaiting input"), false);
  // The board's lane card, drawn by the same part (`needItemHtml`), says the same of its always-on automation's question.
  const board = await tasksSnapshot();
  const unread = { ...tasksFleet(board), questionChoices: async () => ({ unreachable: true }) };
  const lane = await drawTasks({ snapshot: board, fleet: unread });
  const hint = lane.indexOf("from an automation that is always on");
  assert.ok(hint > 0);
  assert.match(lane.slice(hint, lane.indexOf("</article>", hint)), /<p class="ny__lead">[^<]+<\/p><p class="ny__s">Its words could not be read just now\.<\/p>/);
});

test("issue #1495: an always-on automation's question keeps its line breaks, cut on Home and whole on its task's page", async () => {
  const lines = ["acme/web#509: apply the owner patch on pi/issue-509.", "Priority: high (holds #510 and #511).", "", "What it asks of you:", `- Do: ${"run the export check on the test stack ".repeat(9).trim()}.`, "- Do: post its counts on #509."].join("\n");
  assert.ok([...lines].length > 300, "longer than a card shows");
  const row = { ...residentRow(id("8")), target: "acme/web#509", kind: "github", item: "github:acme/web#509" };
  const fleet = { snapshot: async () => snapshotOf([row]), questionChoices: async (ids) => ({ choices: {}, words: Object.fromEntries(ids.map((q) => [q, { text: lines, item: "github:acme/web#509" }])) }) };
  const [home] = homeRows(await draw(await load(fleet, { role: "operator" }), "operator"));
  const quoted = /<blockquote class="ny__q"><p><span class="ny__body">“([^<]*)”<\/span>/.exec(home)?.[1];
  assert.ok(quoted.startsWith("acme/web#509: apply the owner patch on pi/issue-509.\nPriority: high"), "Home keeps its lines");
  assert.ok(quoted.endsWith("…") && !quoted.includes("\n\n") && [...quoted].length === 300, "cut at 300 characters, and a row spends no line on a blank one");
  // The item Home and its task's page build carries the cut words and the whole ones.
  const data = await load(fleet, { role: "operator" });
  const { needsItemsOf, needsOf } = await import("../src/console/panels/overview.mjs");
  const [item] = needsItemsOf(needsOf(data.snapshot, { now: NOW }), { role: "operator", now: NOW, data, query: {}, env: {} }, new Map());
  const { residentWordsOf } = await import("../src/console/panels/common.mjs");
  assert.deepEqual([item.kind, item.lead, item.leadWhole, item.leadCut], ["resident-question", residentWordsOf(lines).text, lines, true]);
  // Its task's page: the same item in full, its words whole.
  const { needItemHtml } = await import("../src/console/needs-you.mjs");
  const full = String(needItemHtml({ kind: "resident-question", ref: "triage", title: null, lead: quoted, leadWhole: lines, quote: true, by: "triage asked on its page" }, { size: "full", now: NOW }));
  assert.ok(full.includes(`<span class="ny__body">“${lines.replace(/'/g, "&#39;")}”</span>`), "whole, every line");
  const card = String(needItemHtml({ kind: "resident-question", ref: "triage", title: null, lead: quoted, leadWhole: lines, quote: true }, { size: "card", now: NOW }));
  assert.equal(card.includes("post its counts"), false, "a card keeps the cut words");
});

test("issue #1495: quoted words are tidied: no blank line opens or closes them, a run of blank lines is one, and a row or a card spends none of its three lines on one", async () => {
  const { html, quotedLinesOf } = await import("../src/console/html.mjs");
  const { needItemHtml } = await import("../src/console/needs-you.mjs");
  const said = (h) => /<span class="ny__body">“([^]*?)”<\/span>/.exec(String(h))?.[1];
  const item = (lead) => ({ kind: "resident-question", ref: "triage", title: null, lead, quote: true, by: "triage asked on its page" });
  const raw = "\n\n\nShould I label them for api?   \n\n\n\n- one\n- two\n";
  assert.equal(said(needItemHtml(item(raw), { size: "full", now: NOW })), "Should I label them for api?\n\n- one\n- two", "in full: its ends trimmed, one blank line kept");
  for (const size of ["row", "card"]) assert.equal(said(needItemHtml(item(raw), { size, now: NOW })), "Should I label them for api?\n- one\n- two", `${size}: no blank line`);
  assert.equal(said(needItemHtml(item("Per API key, or per account?\n"), { size: "card", now: NOW })), "Per API key, or per account?", "the closing mark stays on the last line");
  assert.equal(String(html`${quotedLinesOf("\n".repeat(4000))}`), "", "a question of blank lines draws none");
});

test("issue #1495: in full, an automation's words are whole only within the panel's share; past it they stay cut with the way to read them whole, so one task of many long questions stays a small live event", async () => {
  const { needItemHtml, wholeWithin } = await import("../src/console/needs-you.mjs");
  const { LIVE_DEFAULTS } = await import("../src/console/live.mjs");
  const { RESIDENT_WORDS_SHOWN, RESIDENT_WORDS_WHOLE, residentWordsOf } = await import("../src/console/panels/common.mjs");
  const text = '"'.repeat(4000);
  const items = Array.from({ length: 100 }, (_, i) => ({ kind: "resident-question", ref: "triage", title: null, lead: residentWordsOf(text).text, leadWhole: text, leadCut: true, wholeHref: `/automation/residents/triage?question=${String(i).padStart(64, "a")}`, quote: true, by: "triage asked on its page" }));
  const drawn = wholeWithin(items).map((it) => String(needItemHtml(it, { size: "full", now: NOW })));
  const whole = drawn.filter((h) => h.includes("&quot;".repeat(4000)));
  assert.ok(whole.length > 0 && whole.length < 100, `${whole.length} whole`);
  const cut = drawn.filter((h) => !h.includes("&quot;".repeat(4000)));
  assert.ok(cut.every((h) => h.includes(`${"&quot;".repeat(RESIDENT_WORDS_SHOWN)}…`) && h.includes(RESIDENT_WORDS_WHOLE)), "past the share, cut with the link to its page");
  const event = Buffer.byteLength(`data: ${JSON.stringify({ id: "p-wt-ask", html: drawn.join("") })}\n\n`);
  assert.ok(event < LIVE_DEFAULTS.maxBufferBytes / 4, `one live event of ${event} bytes, under a quarter of ${LIVE_DEFAULTS.maxBufferBytes}`);
});
test("issue #1495: an always-on automation's request is drawn as a job's: its priority orders it, pi suggests and Blocks on its row, In short and its folds in full, and none of it for a viewer", async () => {
	const request = {
		summary: "Two reports name the export page.",
		priority: "high",
		blocks: [{ ref: "#141", why: "it waits for the same queue", kind: "item" }],
		effects: { api: "A fix job starts on it tonight." },
		recommendation: { choice: "api", sure: "likely", why: "The report has a stack trace." },
		details: [{ title: "The two reports", body: "#140: the export fails.\n#141: the export is slow." }],
		links: [{ label: "The export page", url: "https://example.org/export" }],
	};
	// Its row carries the priority and counts every role reads (`publicQuestion`), the oldest question none.
	const urgent = { ...residentRow(id("1"), { agoMs: 5 * MIN, options: "choice" }), request: { priority: "high", blocks: 1, choices: 2, details: 1, links: 1 } };
	const older = residentRow(id("2"), { agoMs: 50 * MIN });
	const s = snapshotOf([older, urgent]);
	const fleet = { snapshot: async () => s, questionChoices: async (ids) => ({ choices: { [id("1")]: [{ key: "api", label: "Queue for api" }, { key: "web", label: "Queue for web" }] }, words: Object.fromEntries(ids.map((q) => [q, { text: WORDS[q], item: null, ...(q === id("1") ? { request } : {}) }])) }) };
	const data = await load(fleet, { role: "operator" });
	const rows = homeRows(await draw(data, "operator"));
	assert.ok(rows[0].includes(WORDS[id("1")]), "High before the older question");
	assert.match(text(rows[0]), /High/);
	assert.match(text(rows[0]), /pi suggests Queue for api ?, likely: The report has a stack trace/);
	assert.match(text(rows[0]), /Blocks #141 ?: it waits for the same queue/);
	// In full, as its task's page draws it: In short, its details, what each choice does and its links.
	const { needsItemsOf, needsOf } = await import("../src/console/panels/overview.mjs");
	const { needItemHtml } = await import("../src/console/needs-you.mjs");
	const item = needsItemsOf(needsOf(data.snapshot, { now: NOW }), { role: "operator", now: NOW, data, query: {}, env: {} }, new Map()).find((it) => it.request?.questionId === id("1") || it.ref === "triage" && it.prio === "high");
	const full = text(String(needItemHtml(item, { size: "full", now: NOW })));
	for (const part of ["In short", "Two reports name the export page.", "The two reports", "#140: the export fails.", "What each choice does", "Queue for api", "A fix job starts on it tonight.", "Links", "The export page"]) assert.ok(full.includes(part), `${part}: ${full}`);
	// A viewer's Home reads none of it: the words are an operator's, and the priority alone orders its rows.
	const viewer = homeRows(await draw(await load(fleet, { role: "viewer" }), "viewer"));
	for (const word of ["Two reports", "stack trace", "#141", "example.org"]) assert.equal(viewer.join(" ").includes(word), false, word);
});

test("issue #1495: an automation's question on a task is that task's row, as a run's is: its reference, project and title, who asked under its words, and its choices as buttons that open the preview its page opens; none on a read-only console, and a viewer reads neither", async () => {
  const { needsItemsOf, needsOf } = await import("../src/console/panels/overview.mjs");
  const { needItemHtml, onItsTask } = await import("../src/console/needs-you.mjs");
  const qid = id("1");
  const row = { ...residentRow(qid, { options: "choice" }), request: { priority: "high", blocks: 0, choices: 2, details: 0, links: 0 } };
  const snapshot = { ...snapshotOf([row]), work: { read: "whole", lanes: {}, cards: { you: [{ item: "github:acme/api#140", lane: "you", project: "api", asks: [], questions: [qid] }] } } };
  const data = (over = {}) => ({ snapshot, questionChoices: { choices: { [qid]: [{ key: "api", label: "Queue for api" }, { key: "web", label: "Queue for web" }] }, words: { [qid]: { text: WORDS[qid], item: "github:acme/api#140", request: { recommendation: { choice: "web", sure: "likely", why: "It names the page." } } } } }, workTitles: { titles: { "github:acme/api#140": "Export page fails" } }, ...over });
  const itemOf = (view) => needsItemsOf(needsOf(view.data.snapshot, { now: NOW }), view, new Map()).find((it) => it.kind === "resident-question");
  const op = itemOf({ role: "operator", now: NOW, data: data(), query: {}, env: {} });
  assert.deepEqual([op.ref, op.refTitle, op.project, op.title, op.asker], ["api#140", "acme/api#140", "api", "Export page fails", "triage"]);
  assert.match(op.refHref, /^\/tasks\/github%3Aacme%2Fapi%23140/, "its reference opens its task");
  const html = String(needItemHtml(op, { size: "row", now: NOW, solid: true }));
  const forms = [...html.matchAll(/<form class="act" data-action="question-answer"[^>]*>([^]*?)<\/form>/g)].map(([, f]) => f);
  assert.equal(forms.length, 2, "a button a choice");
  assert.ok(forms[0].includes('name="choice" value="web"') && forms[0].includes("btn--answer"), "pi's suggestion first, and solid");
  assert.ok(forms.every((f) => f.includes(`name="questionId" value="${qid}"`) && f.includes('name="generation" value="1"') && f.includes('name="decision" value="choice"')));
  assert.equal(html.includes(">Answer<"), false, "the buttons stand in Answer's place");
  // On its task the task is the subject: the automation that asked is the reference again.
  assert.deepEqual([onItsTask(op).ref, onItsTask(op).refHref], ["triage", op.pageHref]);
  // A read-only console draws the ask and no button; a viewer reads no words, no title and no button.
  const ro = itemOf({ role: "operator", readOnly: true, now: NOW, data: data(), query: {}, env: {} });
  assert.equal(String(needItemHtml(ro, { size: "row", now: NOW })).includes('data-action="question-answer"'), false);
  const viewer = itemOf({ role: "viewer", now: NOW, data: data(), query: {}, env: {} });
  const seen = String(needItemHtml(viewer, { size: "row", now: NOW, viewer: true }));
  for (const word of [WORDS[qid].slice(0, 20), "Export page fails", "Queue for api", "question-answer"]) assert.equal(seen.includes(word), false, word);
  // Approve and Decline where it asks them; free text keeps Answer, which opens its page.
  const free = { ...row, question: { ...row.question, options: "free-text" } };
  const freeItem = needsItemsOf(needsOf({ ...snapshot, parked: [free] }, { now: NOW }), { role: "operator", now: NOW, data: data({ snapshot: { ...snapshot, parked: [free] } }), query: {}, env: {} }, new Map()).find((it) => it.kind === "resident-question");
  assert.equal(freeItem.residentAnswer, null);
  assert.match(String(needItemHtml(freeItem, { size: "row", now: NOW })), />Answer</);
  const gate = { ...row, question: { ...row.question, options: "approve-decline" } };
  const gateItem = needsItemsOf(needsOf({ ...snapshot, parked: [gate] }, { now: NOW }), { role: "operator", now: NOW, data: data({ snapshot: { ...snapshot, parked: [gate] } }), query: {}, env: {} }, new Map()).find((it) => it.kind === "resident-question");
  const gateHtml = String(needItemHtml(gateItem, { size: "row", now: NOW }));
  assert.ok(gateHtml.includes('name="decision" value="approve"') && gateHtml.includes('name="decision" value="decline"'));
});

test("issue #1495: a read-only console keeps an automation's ask and none of its choices: its load drops the request's effects and pi's suggestion, and its page draws neither", async () => {
  const request = { summary: "Two reports.", priority: "high", effects: { api: "A fix job starts." }, recommendation: { choice: "api", sure: "likely", why: "A stack trace." }, details: [{ title: "T", body: "B" }] };
  const s = snapshotOf([residentRow(id("1"), { options: "choice" })]);
  const fleet = { snapshot: async () => s, questionChoices: async (ids) => ({ choices: { [id("1")]: [{ key: "api", label: "Queue for api" }] }, words: Object.fromEntries(ids.map((q) => [q, { text: WORDS[q], item: null, request }])) }) };
  const data = await loadPageData("overview", QUERY, { fleet, now: () => NOW, deployment: { folder: "pi-dispatch" } }, { role: "operator", readOnly: true });
  const kept = data.questionChoices.words[id("1")].request;
  assert.deepEqual(Object.keys(kept).sort(), ["details", "priority", "summary"], "no effect and no suggestion in a read-only load");
  const { pageRequestHtml } = await import("../src/console/needs-you.mjs");
  const ro = text(String(pageRequestHtml(request, { full: false })));
  for (const word of ["pi suggests", "What each choice does", "A fix job starts."]) assert.equal(ro.includes(word), false, word);
  assert.ok(ro.includes("In short") && ro.includes("Two reports."), "the ask's own parts stay");
});

test("issue #1495: a full item's automation request counts toward the panel's share with its words, and past it is left for its page", async () => {
  const { wholeWithin } = await import("../src/console/needs-you.mjs");
  const big = { summary: "s".repeat(7000), details: [{ title: "T", body: "b".repeat(2000) }], links: null };
  const items = Array.from({ length: 40 }, (_, i) => ({ kind: "resident-question", leadWhole: `q${i}`, lead: `q${i}`, wholeHref: `/q${i}`, more: { ...big } }));
  const out = wholeWithin(items);
  const kept = out.filter((it) => it.more !== null).length;
  assert.ok(kept > 0 && kept < 40, `${kept} of 40 keep their request`);
  const past = out[39];
  assert.deepEqual([past.more, past.leadWhole, past.leadCut], [null, null, true], "past the share: no request, its words cut, the way to its page");
  const job = wholeWithin([{ kind: "question", lead: "x", more: { ...big } }]);
  assert.ok(job[0].more !== null, "a run's request is none of this share");
});

test("joined pull request questions keep the real target, evidence and consequences without inventing suggestions", async () => {
  const { needsItemsOf, needsOf } = await import("../src/console/panels/overview.mjs");
  const { needItemHtml, onItsTask } = await import("../src/console/needs-you.mjs");
  const qid = id("1");
  const issue = "github:acme/api#140";
  const target = "github:acme/api#162";
  const read = ({ options = "free-text", role = "operator", item = target, url = "https://example.org/revision", readOnly = false } = {}) => {
    const row = residentRow(qid, { options });
    const card = { item: issue, pr: { number: 162 }, lane: "you", project: "api", asks: [], questions: [qid] };
    const snapshot = { ...snapshotOf([row]), work: { read: "whole", lanes: {}, cards: { you: [card] } } };
    const words = { [qid]: { text: "Which revision governs this change?", item, request: { links: [{ label: "The <revision>", url }] } } };
    const view = { data: { snapshot, questionChoices: { choices: {}, words } }, now: NOW, role, readOnly, query: {}, env: {} };
    const [request] = needsItemsOf(needsOf(snapshot, { now: NOW }), view, new Map());
    const render = (size) => String(needItemHtml(size === "full" ? onItsTask(request) : request, { size, now: NOW, viewer: role === "viewer" }));
    return { card: render("card"), full: render("full") };
  };
  const question = read();
  for (const html of [question.card, question.full]) {
    assert.match(html, /api#162<[^]*Linked task [^]*api#140</);
    assert.match(html, /Information needed/);
    assert.match(html, /Your answer goes to triage\. No run starts/);
    assert.match(html, /The &lt;revision&gt;[^]*example\.org/);
    assert.doesNotMatch(html, /pi has no suggestion|No recommendation supplied/);
  }
  assert.match(read({ options: "approve-decline" }).card, /Decision[^]*No recommendation supplied/);
  assert.doesNotMatch(read({ options: "choice" }).card, /No recommendation supplied/, "unavailable choice labels");
  assert.doesNotMatch(read({ item: "github:other/api#162" }).card, /Linked task|api#162/);
  assert.doesNotMatch(read({ role: "viewer" }).card, /api#162|Linked task|revision|example\.org|Your answer/);
  assert.doesNotMatch(read({ readOnly: true, options: "approve-decline" }).card, /<form|Your decision|No recommendation supplied/);
  const unsafe = read({ url: "javascript:alert(1)" });
  assert.match(unsafe.card, /Evidence link unavailable/);
  assert.doesNotMatch(unsafe.card + unsafe.full, /javascript:/);
});
