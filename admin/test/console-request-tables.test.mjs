import assert from "node:assert/strict";
import { test } from "node:test";
import { requestTableText } from "@edgehero/pi-dispatch/request-contract";
import { html } from "../src/console/html.mjs";
import { needItemHtml, needsYouImageRuns } from "../src/console/needs-you.mjs";
import { needCalmHtml } from "../src/console/needs-calm.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { needsItemsOf, needsOf, projectsByJob } from "../src/console/panels/overview.mjs";
import { residentNeedsYou } from "../src/console/panels/resident-page.mjs";
import { questionSetForm } from "../src/console/question-set-part.mjs";
import { requestTableHtml, tableFacts, withTableLinks } from "../src/console/request-table.mjs";
import { tasksSnapshot } from "./helpers/task-goldens.mjs";
import { drawTask, gh, taskFleet } from "./helpers/task-page-goldens.mjs";

/**
 * Issue #1704: a table in a request, and what an always-on automation shows with its question. The worker's own table text stands beside each
 * table here, as it does in a record, so that a page that forgets the table is seen to say it twice or in the wrong way.
 */
const NOW = Date.UTC(2026, 11, 28, 9, 0);
const textOf = (markup) => String(markup).replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").trim();
const QID = "a".repeat(64);
const DIGEST = "d".repeat(64);
const ASK = `${QID}.${DIGEST.slice(0, 16)}`;
const TABLE = Object.freeze({ columns: ["Issue", "It went to", "Runs", "Its run", "Fixed", "How it stands"], rows: [
  [{ item: "github:acme/web#531" }, "web", 3, { job: "gh-2f6a" }, { time: "2026-12-28T08:00:00Z" }, { status: "ok", text: "fixed" }],
  [{ item: "github:other/thing#9" }, "<img src=x onerror=alert(1)>", 0, { job: "gh-none" }, "", { status: "failed" }],
] });
const detail = (table = TABLE, title = "Where the last two went") => ({ title, body: requestTableText(table), table });
const PROJECTS = [{ id: "web", members: ["github:acme/web"] }];
const links = { projects: PROJECTS, runs: new Set(["gh-2f6a"]), env: {} };

test("each cell of a table is drawn as what it is, and as text whatever stands in it", () => {
  const [d] = withTableLinks([detail()], links);
  const out = String(requestTableHtml(d.table, { label: d.title, now: NOW }));
  assert.match(out, /^<div class="rqt-w" role="region" aria-label="Where the last two went" tabindex="0"><table class="rqt"><thead><tr>(<th scope="col">[^<]+<\/th>){6}<\/tr><\/thead><tbody>/);
  assert.match(out, /<a [^>]*href="https:\/\/github\.com\/acme\/web\/issues\/531"[^>]*>web#531/, "an issue of a project is a link by its short name");
  assert.match(out, /<td><a class="link code" href="[^"]*gh-2f6a">gh-2f6a<\/a><\/td>/);
  assert.match(out, /<td>3<\/td>/);
  assert.match(out, /<time [^>]*datetime="2026-12-28T08:00:00\.000Z"/);
  assert.match(out, /tone-ok">[^]*?fixed<\/span>/);
  assert.match(out, /tone-failed">[^]*?failed<\/span>/, "a status with no text says its own word");
  assert.ok(out.includes("&lt;img src=x onerror=alert(1)&gt;") && !out.includes("<img"));
  // One this console does not know is named whole, and leads nowhere; nor does a run it did not read.
  assert.match(out, /<span class="code">other\/thing#9<\/span>/);
  assert.match(out, /<span class="code">gh-none<\/span>/);
  assert.equal(requestTableHtml(undefined, { label: "x" }), null, "a detail of an earlier release has none");
  assert.equal(requestTableHtml({ columns: ["a"] }, { label: "x" }), null);
});

test("an item is a link where the request is about its repository or a project has it, never because a request says so", () => {
  const href = (item, over) => withTableLinks([detail({ columns: ["a"], rows: [[{ item }]] })], { ...links, ...over })[0].table.rows[0][0].href;
  assert.equal(href("github:acme/web#1", { projects: null }), null, "projects that were not read say nothing");
  assert.equal(href("github:acme/web#1", { projects: null, own: "github:Acme/Web#77" }), "https://github.com/acme/web/issues/1");
  assert.equal(href("gitlab:acme/web#1", { projects: null, own: "github:acme/web#77" }), null, "the same name on another forge is another repository");
  assert.equal(href("gitlab:acme/web#1", { projects: null, own: "gitlab:acme/web#77" }), null, "a forge whose address is not set");
  const plain = [{ title: "Now", body: "Words." }];
  assert.equal(withTableLinks(plain, links), plain, "a request with no table is left as it is");
  const facts = tableFacts({ env: { a: 1 }, data: { snapshot: { projects: { projects: PROJECTS }, runs: [{ jobId: "gh-1" }], runsDay: { runs: [{ jobId: "gh-2" }] } } } }, "github:a/b#1");
  assert.deepEqual([facts.own, facts.projects, [...facts.runs].sort(), facts.env], ["github:a/b#1", PROJECTS, ["gh-1", "gh-2"], { a: 1 }]);
  assert.deepEqual([...tableFacts({}).runs], []);
});

const ITEM = Object.freeze({ kind: "question", project: "web", at: NOW - 60_000, ref: "acme/web#131", title: "Needs a decision", lead: "Where do the next ones go?", quote: true, request: { question: { id: QID } }, why: "w" });
const once = (out, said) => assert.equal(out.split(said).length, 2, `${said}: once`);

test("a request draws its table in place of the same words as text: on its page, in a row's fold and in each question of a set", () => {
  const details = withTableLinks([detail(), { title: "Now", body: "It counts\nper key." }], links);
  for (const out of [
    String(needCalmHtml({ ...ITEM, more: { details } }, { now: NOW })), String(needItemHtml({ ...ITEM, more: { details, now: NOW } }, { now: NOW })),
    String(questionSetForm([{ key: "q", name: "Q", question: "Which?", choices: [{ key: "a", label: "A" }], details }], { action: "x", hidden: [], id: "s", now: NOW })),
  ]) {
    once(out, '<table class="rqt">');
    once(out, "<th scope=\"col\">It went to</th>");
    once(out, "https://github.com/acme/web/issues/531");
    once(out, "other/thing#9");
    assert.ok(!out.includes(String(html`${detail().body.split("\n")[0]}`)), "the worker's plain lines are for readers without tables");
    assert.match(out, /It counts\s*(?:<br>)?per key\./, "and a detail in words is words");
  }
  const viewer = String(needCalmHtml({ ...ITEM, more: { details } }, { now: NOW, viewer: true })) + needItemHtml({ ...ITEM, more: { details } }, { now: NOW, viewer: true });
  assert.doesNotMatch(viewer, /rqt|It went to|acme\/web#531|other\/thing/);
});

/** What the always-on automation "planner" asks, as a load leaves it: a question, or a To do with its steps. */
function asked({ request, todo = null, role = "operator", requestImages = {}, item = null, over = {} }) {
  const question = { id: QID, state: "open", resident: "planner", runs: [], mode: "page", cue: todo ? "action" : "owner-decision", cueWords: todo ? "To do" : "Awaiting owner decision", options: todo ? "todo" : "free-text", ...(todo ? { todo: { steps: 2, ticked: 0 } } : {}), askCount: 1, generation: 1, askedRunId: DIGEST, askedAt: NOW - 60_000, firstAskedAt: NOW - 60_000, expiresAt: NOW + 9e9 };
  const parked = [{ target: null, kind: null, jobId: null, resident: "planner", questionId: QID, project: null, parkedAt: NOW - 60_000, ageMs: 60_000, answered: false, chainCount: null, question, request: { priority: "normal", blocks: 0, choices: 0, details: 1, links: 0 } }];
  const snapshot = { parked, projects: { projects: PROJECTS }, runs: [] };
  return { role, now: NOW, readOnly: false, pages: PAGES, env: {}, query: { name: "planner" }, session: { name: "ops", role }, data: { snapshot, requestImages, questionChoices: role === "operator" ? { choices: {}, words: { [QID]: { text: "Is the board right?", item, request, ...(todo ? { todo } : {}) } } } : null, ...over } };
}
const picture = (over = {}) => ({ file: "ask-board.png", caption: "The board this morning", size: 59_392, ...over });
const REQUEST = Object.freeze({ imagesHost: "mini2", details: [{ title: "How it looks", body: "The board.", images: [picture()] }, detail()] });
const itemOf = (view) => needsItemsOf(needsOf(view.data.snapshot, { now: NOW, held: true }), view, projectsByJob(view.data.snapshot))[0];

test("an always-on automation's question draws its picture from its own copy, and its table, wherever it is asked", () => {
  const view = asked({ request: REQUEST });
  for (const out of [String(residentNeedsYou(view)), String(needCalmHtml(itemOf(view), { now: NOW }))]) {
    once(out, `src="/api/artifact?ask=${ASK}&amp;name=ask-board.png&amp;host=mini2"`);
    once(out, "The board this morning<span>ask-board.png · 58 KB</span>");
    once(out, '<table class="rqt">');
    assert.match(textOf(out), /The pictures are files planner made, shown as they are: no secret was taken out of them\./);
    assert.doesNotMatch(out, /the run|kept by/, "it has no run");
  }
  assert.deepEqual(needsYouImageRuns(view.data.snapshot, view.data.questionChoices.words), [{ ask: ASK, host: "mini2" }]);
  // The item the question names is one its table may link.
  assert.match(String(residentNeedsYou(asked({ request: { details: [detail({ columns: ["a"], rows: [[{ item: "github:acme/docs#4" }]] })] }, item: "github:acme/docs#9" }))), /href="https:\/\/github\.com\/acme\/docs\/issues\/4"/);
  for (const role of ["viewer", "agent"]) assert.doesNotMatch(String(residentNeedsYou(asked({ request: REQUEST, role }))), /ask-board|The board|rqt|api\/artifact/, role);
});

test("what an automation's picture cannot show is said in its place, in words that fit it, and its question still takes an answer", () => {
  const said = (image, kept) => {
    const out = String(residentNeedsYou(asked({ request: { ...REQUEST, details: [{ title: "How it looks", body: "The board.", images: [picture(image)] }] }, requestImages: kept ? { [ASK]: kept } : {} })));
    assert.ok(!out.includes("<img") && out.includes("The board this morning"), "its caption stays");
    assert.match(out, /data-action="question-answer"/);
    return textOf(out.slice(out.indexOf("<figure"), out.indexOf("</figure>")));
  };
  for (const [held, words] of [["size", "larger than one picture may be (maxFileMb of its entry's pages, or PI_ARTIFACTS_MAX_FILE_MB)"], ["full", "the pictures of its open questions are as many as its machine keeps"], ["leaks", "the file holds one of its secrets"], ["not-kept", "its machine could not read this file, or keep a copy, when it asked"], ["off", "The machine it runs on keeps none"], ["svg", "an SVG is not an image"], ["not-image", "not an image pi-dispatch draws"]]) assert.ok(said({ held, size: undefined }).includes(words), held);
  assert.match(said({}, { state: "removed" }), /No longer kept on its machine\./);
  assert.match(said({}, { state: "kept", files: {} }), /No longer kept on its machine\./);
  assert.match(said({}, { state: "away", host: "mini2" }), /Kept on mini2, which is not running now/);
  // One whose name held a secret is named nowhere, and counted.
  const unnamed = textOf(residentNeedsYou(asked({ request: { details: [{ title: "How it looks", body: "The board." }], held: { secrets: 0, links: 0, images: { secret: 1 } } } })));
  assert.match(unnamed, /1 image held back, and not named here: its name holds a secret\./);
  assert.match(unnamed, /Held back: 1 image: 1 had a secret in its name\./);
});

test("the issue an automation's question is about shows it with its picture and its table on its own page, for an operator alone", async () => {
  const item = gh("api", 140);
  const question = { id: QID, state: "open", mode: "page", resident: "planner", cue: "input", cueWords: "Awaiting input", options: "free-text", generation: 1, askCount: 1, askedRunId: DIGEST, askedAt: 1 };
  const parked = [{ target: null, kind: null, jobId: null, resident: "planner", questionId: QID, project: null, parkedAt: 1, ageMs: 1, answered: false, chainCount: null, answering: false, question, request: { priority: "normal", blocks: 0, choices: 0, details: 2, links: 0, images: 1 } }];
  const snapshot = await tasksSnapshot({ parked, questions: [{ id: QID, item, since: 1, project: "api" }] });
  const asked = [];
  const fleet = (s) => taskFleet(s, { over: {
    questionChoices: async (ids) => ({ choices: {}, words: ids.includes(QID) ? { [QID]: { text: "Is the board right?", item, request: REQUEST } } : {} }),
    requestImages: async (runs) => { asked.push(...runs); return { [ASK]: { state: "kept", files: { "ask-board.png": { type: "image/png", size: 59_392 } } } }; },
  } });
  const out = await drawTask(item, { snapshot, fleet });
  once(out, `src="/api/artifact?ask=${ASK}&amp;name=ask-board.png&amp;host=mini2"`);
  once(out, '<table class="rqt">');
  assert.match(out, /Is the board right\?/);
  assert.deepEqual(asked, [{ ask: ASK, host: "mini2" }]);
  assert.doesNotMatch(await drawTask(item, { snapshot, fleet, role: "viewer" }), /ask-board|The board this morning|class="rqt"|api\/artifact|Is the board right/);
});

test("a To do says what it is about, then its picture, its steps and its table, in that order", () => {
  const todo = { steps: [{ text: "Open the board", done: false }, { text: "Compare it with the table", done: false }], report: {} };
  const out = String(residentNeedsYou(asked({ request: REQUEST, todo })));
  const at = ["Is the board right?", "ask-board.png", "Compare it with the table", '<table class="rqt">'].map((what) => out.indexOf(what));
  assert.ok(at.every((n) => n > 0), String(at));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});
