import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { PART_MOVES, PROJECT_PROGRESS_WORDS as W, picturesShown } from "../src/console/panels/project-progress.mjs";
import { partsDraftTile } from "../src/console/panels/parts-draft.mjs";
import { makePartsDraftService, partsDraftShown } from "../src/parts-draft-view.mjs";
import { partsNowCounts, progressCounts, progressShown } from "../src/progress-view.mjs";
import { drawProjectPage, PAGES_NOW, projectDeps, PROJECTS } from "./helpers/project-page-goldens.mjs";
import { BROKEN, DONE, drawProgress, draftOf, PROPOSED } from "./helpers/project-progress-goldens.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { PROGRESS_OF, progressWorld } from "./helpers/progress-world.mjs";

/** A project's Progress tab, and the same parts in short on Overview and Projects (issue #1668, `REQ-PROJECT-PROGRESS`), each over the console's own load. */
const panel = (html, id) => { const from = html.indexOf(`id="${id}" data-panel`); assert.ok(from > 0, id); const to = html.indexOf('data-panel', from + 40); return html.slice(from, to === -1 ? undefined : html.lastIndexOf("<", to)); };
const drawn = (html, id) => !new RegExp(`id="${id}" data-panel></`).test(html);
const textOf = (html) => html.replace(/^[^>]*>/, "").replace(/<svg\b[^]*?<\/svg>/g, " ").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const said = async (id, opts = {}) => textOf(panel((await drawProgress(opts)).html, id));
const WEB = PROGRESS_OF.web.parts;
const PRESSES = /data-action="(?:part-save|part-remove|part-mark|parts-add|parts-draft|parts-draft-stop|project-repair)"|data-week-photo=/;

test("the count of parts that work is one count: the same on Progress, the project's Overview and Projects, for every reader and every state", async () => {
  const lines = (web) => ({ lines: { web, api: { keys: "4444444444", orders: "3444444444", webhooks: "1223444444", "rate-limits": "0000112223", exports: "0012222222" }, billing: { plans: "4444444444", payments: "3444444444", invoices: "0011222222", exports: "0000000111" } } });
  const all = { "sign-in": "4444444444", orders: "3333333333", search: "0000000000", checkout: "4444444444", exports: "1111111111", invoices: "2222222222" };
  for (const [parts, count] of [[{}, "4 of 6 parts work"], [{ lines: { ...lines(null).lines, ...BROKEN } }, "3 of 6 parts work"], [lines(all), "3 of 6 parts work"], [lines({ ...all, "sign-in": "000000000x", checkout: "0000000000" }), "1 of 6 parts work"]]) {
    for (const role of ["operator", "viewer", "agent"]) {
      const progress = textOf((await drawProgress({ role, parts })).html);
      const overview = textOf(panel((await drawProjectPage("project-home", { query: "id=web", role, parts })).html, "p-wprc-works"));
      const list = panel((await drawProjectPage("projects", { role, parts })).html, "p-wpc-list");
      for (const [where, words] of Object.entries({ progress, overview, list })) assert.ok(words.includes(count), `${role}, ${where}: ${count}`);
    }
  }
});

test("a viewer and an agent read how many parts are in each state, and no name, line, label, path, sentence, person or address of a picture is in the page or its data", async () => {
  const secrets = [...WEB.flatMap((p) => [p.name, p.test, p.label, ...(p.files ?? [])]), "saved card", "Deploy web to staging", "screen.png", "/files/", "data-week-picture", "web#498", "web#503", "main-6", "Exports go out", "How do exports", "sam"].filter((x) => x !== undefined && x !== "Orders");
  const marked = { marked: { exports: { by: "sam", at: PAGES_NOW - 86_400_000 } }, decided: [{ question: "How do exports leave the shop?", answer: "Exports go out as a file.", by: "sam", at: PAGES_NOW - 8 * 86_400_000 }] };
  for (const role of ["viewer", "agent"]) {
    const pages = [
      ["Progress", await drawProgress({ role, parts: marked })], ["A year", await drawProgress({ role, parts: marked, query: "&range=year&week=2026-09-14" })], ["a form", await drawProgress({ role, parts: marked, query: "&open=part&of=checkout" })],
    ];
    for (const [where, { html, data }] of pages) {
      const own = html.slice(html.indexOf('id="p-wpgc-now"'));
      const held = JSON.stringify([data.partWeeks, data.partsNow, agentReadProjection(data).partWeeks]);
      for (const word of secrets) assert.ok(!own.includes(word) && !held.includes(word), `${role}, ${where}: ${word}`);
      assert.doesNotMatch(html, PRESSES);
      for (const id of ["p-wpgc-week", "p-wpgc-parts", "p-wpgc-story", "p-wpgc-took", "p-wpgc-looked", "p-wpgc-asked"]) assert.ok(!drawn(html, id), `${role}, ${where}: ${id}`);
    }
    const short = [["Overview", await drawProjectPage("project-home", { query: "id=web", role, parts: marked }), "p-wprc-works"], ["Projects", await drawProjectPage("projects", { role, parts: marked }), "p-wpc-list"]];
    for (const [where, { html, data }, id] of short) {
      const held = JSON.stringify([data.partWeeks, data.partsNow]);
      for (const word of secrets.filter((w) => !["screen.png"].includes(w))) assert.ok(!panel(html, id).includes(word) && !held.includes(word), `${role}, ${where}: ${word}`);
    }
  }
  // What is said is numbers, and a second look at them makes the same.
  const { data } = await drawProgress({ role: "viewer" });
  assert.deepEqual(progressCounts(data.partWeeks), data.partWeeks);
  assert.deepEqual(data.partWeeks.weeks.at(-1).counts, { building: 2, proven: 4 });
  const { data: cards } = await drawProjectPage("projects", { role: "viewer" });
  assert.deepEqual(partsNowCounts(cards.partsNow), cards.partsNow);
  assert.deepEqual(Object.keys(cards.partsNow.projects.web).sort(), ["counts", "work"]);
});

test("the names a person gave the parts are in no snapshot an agent reads", async () => {
  const { data } = await drawProgress({ role: "agent" });
  const held = JSON.stringify(agentReadProjection(data));
  for (const p of WEB) for (const word of [p.test, ...(p.files ?? [])]) if (word !== undefined) assert.ok(!held.includes(word), word);
  // And where an operator's read reaches it all the same, it is cut to the counts.
  const { data: all } = await drawProgress();
  assert.ok(JSON.stringify(all.partWeeks).includes("Checkout"));
  assert.deepEqual(agentReadProjection(all).partWeeks, progressCounts(all.partWeeks));
});

test("a part that broke says when, what failed and what was merged before it; one that works again says with which pull request; and a week by its address opens it", async () => {
  const broke = await said("p-wpgc-week", { query: "&week=2026-09-14" });
  assert.match(broke, /^The week of 14 Sep .*Checkout broke\. 8 of 14 tasks were repair\. Broke Checkout, on 15 Sep The test of main failed: paying with a saved card\. Merged before it: web#498\./);
  assert.match(await said("p-wpgc-week", { query: "&week=2026-09-28" }), /^The week of 28 Sep .*Fixed Checkout works again since 29 Sep With web#503, in the second round\./);
  assert.match(await said("p-wpgc-week", { query: "&week=2026-10-05" }), /^This week/);
  const { html } = await drawProgress({ query: "&week=2026-09-14" });
  assert.match(panel(html, "p-wpgc-weeks"), /href="\/projects\/web\/progress\?week=2026-09-14[^"]*" aria-current="date"/);
  assert.match(panel(html, "p-wpgc-week"), /href="[^"]*week=2026-09-07[^"]*"[^]*href="[^"]*week=2026-09-21/);
  // A week has the page beside the weeks it is one of, and Every week closes it.
  assert.deepEqual(["p-wpgc-now", "p-wpgc-story", "p-wpgc-looked"].map((id) => drawn(html, id)), [false, false, false]);
  assert.match(panel(html, "p-wpgc-week"), /href="\/projects\/web\/progress#p-wpgc-weeks"[^>]*>Every week/);
  assert.match(await said("p-wpgc-week", { query: "&week=2020-01-06" }), /It is not one of the weeks that are kept/);
});

test("the story over the weeks is what broke, was fixed, works or is proven since and was decided, the newest first, and the way to the week it broke in", async () => {
  const story = panel((await drawProgress({ parts: { decided: [{ question: "How do exports leave the shop?", answer: "Exports go out as a file.", by: "sam", at: PAGES_NOW - 8 * 86_400_000 }] } })).html, "p-wpgc-story");
  const text = textOf(story);
  const order = ["Checkout is proven 7 days without a fault.", "Exports go out as a file.", "Checkout broke The test of main failed: paying with a saved card. Merged before it: web#498."].map((words) => text.indexOf(words));
  assert.ok(order.every((at) => at >= 0) && order.every((at, i) => i === 0 || at > order[i - 1]), `${order} in ${text}`);
  assert.match(text, /Checkout works again With web#503, in the second round\./);
  assert.match(story, /href="\/projects\/web\/progress\?week=2026-09-14#p-wpgc-week">The week of 14 Sep/);
  assert.doesNotMatch(text, /being built|planned/i, "a part that only went on is on its line, and no story");
  // Weeks nobody knows are never weeks in which nothing happened.
  const quiet = { web: Object.fromEntries(["sign-in", "orders", "search", "checkout", "exports", "invoices"].map((id) => [id, "0000000000"])) };
  const young = { web: Object.fromEntries(Object.keys(quiet.web).map((id) => [id, "--------00"])) };
  assert.ok((await said("p-wpgc-story", { parts: { lines: young } })).endsWith(W.storyNone), "weeks from before the parts were named are no gap");
  for (const [gone, words] of [[[], W.storyNone], [[6], W.storyPart], [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], W.storyUnknown]]) assert.ok((await said("p-wpgc-story", { parts: { lines: quiet, gone } })).endsWith(words), words);
});

test("weeks before the parts were named are not known, and neither they nor a gap is ever drawn as Not started or a zero", async () => {
  const lines = { web: { "sign-in": "-----23444", orders: "-----12344", search: "------0000", checkout: "-----00000", exports: "-------011", invoices: "--------00" } };
  const { data } = await drawProgress({ role: "viewer", parts: { lines, gone: [6], newer: [8] } });
  assert.deepEqual(data.partWeeks.weeks.map((w) => w.state), ["before", "before", "before", "before", "before", "ready", "unknown", "ready", "unread", "ready"]);
  const rows = textOf(panel((await drawProgress({ role: "viewer", parts: { lines, gone: [6], newer: [8] } })).html, "p-wpgc-weeks"));
  assert.doesNotMatch(rows, /0 of \d+ parts work .*0 of/, "only a week that is known has a count");
  const { html } = await drawProgress({ parts: { lines, gone: [6], newer: [8] } });
  assert.match(textOf(panel(html, "p-wpgc-weeks")), /That is a gap, and says nothing of what worked/);
  assert.match(panel(html, "p-wpgc-took"), /aria-label="Week of 14 Sep: not known"/);
  assert.match(panel(html, "p-wpgc-asked"), /aria-label="Week of 14 Sep: not known"/);
  for (const [query, words] of [["&week=2026-08-10", W.weekNone.before], ["&week=2026-09-14", W.weekNone.unknown], ["&week=2026-09-28", W.weekNone.unread]]) assert.ok((await said("p-wpgc-week", { query, parts: { lines, gone: [6], newer: [8] } })).includes(words), query);
});

test("a Valkey that does not answer says not known on all three pages, never none and never a number", async () => {
  const parts = { down: true };
  for (const role of ["operator", "viewer"]) {
    const { html } = await drawProgress({ role, parts });
    assert.ok(textOf(panel(html, "p-wpgc-now")).includes(W.unread));
    for (const page of [panel((await drawProjectPage("project-home", { query: "id=web", role, parts })).html, "p-wprc-works"), panel((await drawProjectPage("projects", { role, parts })).html, "p-wpc-list")]) {
      assert.match(textOf(page), /not known|could not be read/);
      assert.doesNotMatch(textOf(page), /\d of \d+ parts?/);
    }
  }
});

test("a project without parts offers to name them, to who may", async () => {
  const none = await drawProgress({ id: "docs" });
  assert.match(textOf(panel(none.html, "p-wpgc-now")), /No parts yet\. Name 5 to 10 parts of this project, and see them move week by week\. Name the parts/);
  assert.match(none.html, /href="\/projects\/docs\/progress\?open=add#p-wpgc-parts"/);
  assert.ok(textOf(panel((await drawProgress({ id: "docs", role: "viewer" })).html, "p-wpgc-now")).includes(W.noneReader));
  assert.doesNotMatch((await drawProgress({ id: "docs", role: "viewer" })).html, /open=add/);
});

test("why no part moves by itself is said: nothing tests main, or its job image is from before parts; and with files alone, what that means", async () => {
  assert.match(await said("p-wpgc-now", { test: null }), /No automation tests main here.*Set up a test/);
  assert.doesNotMatch(await said("p-wpgc-now"), /No automation tests main|job image/);
  assert.match(await said("p-wpgc-now", { test: null, readOnly: true }), /No automation tests main here/);
  assert.doesNotMatch(panel((await drawProgress({ test: null, readOnly: true })).html, "p-wpgc-now"), /automations\/new|Set up a test/);
  assert.ok((await said("p-wpgc-parts", { query: "&open=add" })).includes(W.files));
});

test("a part a person marked says who did, offers to take it back, and is not drawn as proven after weeks", async () => {
  const opts = { test: null, query: "&open=part&of=exports", parts: { marked: { exports: { by: "sam", at: PAGES_NOW - 60 * 86_400_000 + 25 * 86_400_000 } } } };
  const { html } = await drawProgress(opts);
  const row = textOf(panel((await drawProgress({ ...opts, query: "" })).html, "p-wpgc-weeks")).match(/Exports [^]*?Invoices/)[0];
  assert.match(row, /Works sam marked it/);
  assert.doesNotMatch(row, /Proven/);
  assert.match(textOf(panel(html, "p-wpgc-parts")), /Take the mark back/);
  assert.match(textOf(panel((await drawProgress({ query: "&open=part&of=exports" })).html, "p-wpgc-parts")), /Mark as working/);
});

test("a console that takes no change, a viewer and an agent get nothing to press; an operator gets a form whose fields are the action's", async () => {
  for (const opts of [{ readOnly: true, query: "&open=add" }, { readOnly: true, query: "&open=part&of=checkout" }, { role: "viewer" }, { role: "agent" }]) assert.doesNotMatch((await drawProgress(opts)).html, PRESSES);
  const parts = panel((await drawProgress({ query: "&open=part&of=checkout" })).html, "p-wpgc-parts");
  assert.match(parts, /<form class="act" data-action="part-save"[^]*name="project" value="web"[^]*name="part" value="checkout"[^]*name="name"[^>]*value="Checkout"/);
  assert.ok((await said("p-wpgc-parts", { query: "&open=part&of=gone" })).includes(W.gone));
});

test("a week's picture is an image of this console's own address, and one whose machine is away or that was never kept is a frame with its words", async () => {
  const { html } = await drawProgress();
  const pictures = [...html.matchAll(/<img class="pg-pic" src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pictures.length >= 4 && pictures.every((src) => src.startsWith("/")), pictures.join(" "));
  assert.match(textOf(panel((await drawProgress({ parts: { host: "mini9" } })).html, "p-wpgc-now")), /This week\. on mini9, which does not answer now/);
  assert.doesNotMatch((await drawProgress({ parts: { host: "mini9" } })).html, /<img class="pg-pic"/);
  assert.match(await said("p-wpgc-week", { query: "&week=2026-09-28" }), /The last picture of that week\. No picture/);
  assert.match(await said("p-wpgc-rest", { parts: { pictures: [], waits: true } }), /none yet.*A photo waits for a worker/);
  // One for each quarter of the weeks that are over, the newest of it; an older one is never shown as this week's.
  const weeks = Array.from({ length: 10 }, (_, i) => ({ week: `w${i}`, state: "ready", picture: [1, 2, 5].includes(i) ? {} : null }));
  assert.deepEqual(picturesShown(weeks).map((w) => [w.week, w.picture !== null]), [["w2", true], ["w5", true], ["w8", false]]);
});

test("a part that broke and works again in one week works now, on all three pages and for every reader, and its week says that it broke", async () => {
  const back = [{ k: "failed", at: PAGES_NOW - 3_600_000, run: "m1", line: "pay" }, { k: "passed", at: PAGES_NOW - 60_000, run: "m2" }];
  const parts = { more: { "sign-in": back }, lines: { web: { "sign-in": "4444444444", checkout: "4444444444", exports: "1111111111", search: "0000000000", orders: "3333333333", invoices: "2222222222" } } };
  for (const role of ["operator", "viewer"]) {
    const { html, data } = await drawProgress({ role, parts });
    assert.equal(data.partWeeks.weeks.at(-1).counts.broke, 1, role);
    assert.equal(data.partWeeks.stands.broke, undefined);
    if (role === "viewer") assert.match(textOf(panel(html, "p-wpgc-weeks")), /1 broke, [^.]*1 that broke works again/);
    const overview = await drawProjectPage("project-home", { query: "id=web", role, parts });
    const list = await drawProjectPage("projects", { role, parts });
    if (role === "viewer") for (const [where, words] of [["now", textOf(panel(html, "p-wpgc-now"))], ["overview", textOf(panel(overview.html, "p-wprc-works"))]]) assert.doesNotMatch(words, /broke/, where);
    assert.deepEqual(list.data.partsNow.projects.web.counts, data.partWeeks.stands, role);
  }
});

test("a week nothing was counted in, but whose parts are known, says what moved and no number of tasks", () => {
  const record = { days: Array(7).fill("x"), runs: 0, tasks: [], finished: { product: 0, upkeep: 0, self: 0, none: 0 }, short: ["days-gone"], progress: { parts: [{ id: "a", name: "Checkout", state: "works", moved: true, done: 0 }], repair: { product: 0, none: 0 }, asked: 0, picture: null, decided: [] } };
  const week = { week: "2026-11-30", fromMs: 1, toMs: 2, record };
  const [shown] = progressShown({ project: "web", zone: "UTC", now: "2026-12-07", named: 0, waits: false, weeks: [week] }, { operator: true }).weeks;
  assert.deepEqual([shown.went, shown.says, shown.moved], [undefined, undefined, "Checkout works"]);
  const [known] = progressShown({ project: "web", zone: "UTC", now: "2026-12-07", named: 0, waits: false, weeks: [{ ...week, record: { ...record, days: [] } }] }, { operator: true }).weeks;
  assert.equal(known.went.all, 0);
});

test("a week whose counts may be short says why in the words of Outcomes, and a cost nobody knows is none of this page's", async () => {
  const text = await said("p-wpgc-week", { query: "&week=2026-09-28", parts: { short: ["earlier-runs-gone", "tasks-unread", "costs-unknown", "plans-unread"] } });
  assert.match(text, /More tasks may have finished: runs from before it are gone, and a task of theirs may have finished in it; what became of a task could not be read\./);
  assert.doesNotMatch(text, /cost|plans file/);
  for (const short of [[], ["plans-unread"]]) assert.doesNotMatch(await said("p-wpgc-week", { query: "&week=2026-09-28", parts: { short } }), /More tasks may/);
});

test("a year is 52 weeks behind its link, with the same count and the same last week", async () => {
  const { data, html } = await drawProgress({ query: "&range=year" });
  assert.equal(data.partWeeks.weeks.length, 52);
  const ten = await drawProgress();
  assert.deepEqual(data.partWeeks.weeks.slice(-10), ten.data.partWeeks.weeks);
  assert.match(html, /aria-current="true"[^>]*>A year|A year<\/a>/);
  assert.equal(ten.data.partWeeks.weeks.length, 10);
});

test("what a person or a repository wrote is text: escaped in the page, in a picture's words and in no address", async () => {
  const evil = `"><img src=x onerror=alert(1)>`;
  const { html } = await drawProgress({ web: { parts: WEB.map((p) => (p.id === "checkout" ? { ...p, name: evil.slice(0, 40), test: evil } : p)) } });
  assert.ok(!html.includes("<img src=x") && html.includes("&lt;img src=x"));
});

test("a page several tabs share and the chat's own read of it are numbers, for an operator too", async () => {
  const chat = await loadPageData("project-progress", { id: "web" }, await projectDeps(), { role: "operator", chat: true });
  assert.deepEqual(progressCounts(chat.partWeeks), chat.partWeeks);
  assert.doesNotMatch(JSON.stringify(chat.partWeeks), /Checkout|says|picture/);
});

test("the address names a week, the range and the form, and nothing else", () => {
  const of = (q) => parsePageQuery("project-progress", new URLSearchParams(q));
  assert.deepEqual(of("id=web&week=2026-09-14&range=year").query, { id: "web", week: "2026-09-14", range: "year" });
  assert.deepEqual(of("id=web&open=part&of=checkout-1a2b3c").query, { id: "web", open: "part", of: "checkout-1a2b3c" });
  for (const bad of ["id=NO", "id=web&week=2026-09-15", "id=web&week=../x", "id=web&range=month", "id=web&open=other", "id=web&open=part", "id=web&of=x", "id=web&open=add&of=x", "id=web&open=part&of=../x"]) assert.ok(of(bad).refusal, bad);
  assert.equal(hrefOf("project-progress", { id: "web", week: "2026-09-14" }), "/projects/web/progress?week=2026-09-14");
});

test("a week an older worker closed keeps its own counts and says it knows no parts, and a store without the read says not known", async () => {
  const project = PROJECTS.find((p) => p.id === "web");
  const service = progressWorld({ now: PAGES_NOW, projects: PROJECTS });
  const got = await service.read(project);
  // A record of before parts: the same week, no `progress` in it.
  const older = { ...got, weeks: got.weeks.map((w, i) => (i === 3 ? { week: w.week, fromMs: w.fromMs, toMs: w.toMs, record: null, why: "unknown" } : w)) };
  const shown = progressShown(older, { operator: true, project });
  assert.deepEqual([shown.weeks[3].state, shown.weeks[4].state], ["unknown", "ready"]);
  assert.deepEqual([progressShown(null, { operator: true, project }).state, progressShown(null, { operator: true, project: { id: "docs" } }).state], ["unread", "none"]);
});

test("the ways a part moves are the page's and the docs', in the same words", () => {
  const docs = readFileSync(new URL("../../docs/progress.md", import.meta.url), "utf8");
  for (const [, words] of PART_MOVES) assert.ok(docs.includes(words), words);
});

test("what pi proposed reaches an operator who may change something and nobody else, on the page or in what was read for it", async () => {
  const words = ["parts-draft", "pi proposes", "an order a person placed", "src/index/**", "claude-sonnet"];
  for (const opts of [{ role: "viewer" }, { role: "agent" }]) for (const query of ["", "&open=proposed"]) {
    const { html, data } = await drawProgress({ ...opts, web: null, query, proposal: { draft: DONE } });
    assert.equal(data.partsDraft, undefined);
    for (const word of words) assert.ok(!html.slice(html.indexOf('id="p-wpgc-now"')).includes(word), `${opts.role}: ${word}`);
  }
  const { data } = await drawProgress({ web: null, proposal: { draft: DONE } });
  assert.ok(JSON.stringify(data.partsDraft).includes("Orders") && !JSON.stringify(agentReadProjection(data)).includes("an order a person placed"));
  // And the panel itself draws it for nobody else, whatever it is handed.
  const project = { id: "web", members: ["github:acme/web"] };
  const drawn = (role) => partsDraftTile({ role, data, query: {}, now: Date.now() }, project);
  assert.ok(String(drawn("operator")).includes("pi proposes parts"));
  assert.deepEqual([drawn("viewer"), drawn("agent")], [null, null]);
  assert.doesNotMatch((await drawProgress({ web: null, readOnly: true, query: "&open=proposed", proposal: { draft: DONE } })).html, PRESSES);
});

test("the button stands where pi could propose something, with its cap, and not where drafts are off, no repository is on a forge or the list is full", async () => {
  const asks = async (opts) => /data-action="parts-draft"/.test((await drawProgress({ proposal: {}, ...opts })).html);
  assert.deepEqual([await asks({ web: null }), await asks({}), await asks({ proposal: undefined })], [true, true, false]);
  assert.match((await drawProgress({ web: null, proposal: {} })).html, /name="project" value="web"[^]*?Let pi propose them, up to \$0\.05</);
  for (const capMicros of [0, null]) assert.equal(await asks({ proposal: { terms: { capMicros, provider: "a", model: "b" } } }), false);
  assert.equal(await asks({ web: null, members: ["/srv/web"] }), false);
  assert.equal(await asks({ web: { parts: Array.from({ length: 10 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, label: "a" })), repair: [] } }), false);
});

test("a proposal fills a form that sends each part's own fields, ticked, and waits for a press; what a model wrote is text there", async () => {
  const hostile = [{ name: '"><img src=x>', test: "</textarea><script>", label: "javascript:alert(1)", files: ["src/</textarea>/**"] }];
  const { html } = await drawProgress({ web: null, query: "&open=proposed", proposal: { draft: { ...DONE, proposed: [...hostile, ...PROPOSED] } } });
  const parts = panel(html, "p-wpgc-parts");
  assert.doesNotMatch(parts, /<img|<script|href="javascript/);
  assert.match(parts, /<form class="act" data-action="parts-add"[^>]*data-lands="\/projects\/web\/progress"/);
  for (const n of [1, 2, 3, 4, 5]) for (const key of ["add", "name", "test", "label", "files"]) assert.ok(parts.includes(`name="${key}${n}"`), `${key}${n}`);
  assert.equal((parts.match(/type="checkbox"[^>]* checked/g) ?? []).length, 5);
  assert.doesNotMatch(parts, /name="repo1"/, "one repository: nothing to pick");
});

test("a proposal goes on being of use for what the project does not have yet; an end that brought nothing goes with the project it was for", () => {
  const project = { id: "web", members: ["github:acme/web"], progress: { parts: [], repair: [] } };
  const now = (over, change = {}) => partsDraftShown(draftOf(project, over), { ...project, ...change });
  const named = { progress: { parts: [{ id: "o", name: "orders", label: "o" }], repair: [] } };
  assert.deepEqual([now(DONE).parts.map((p) => p.name), now(DONE).same], [["Orders", "Search", "Sign in", "Checkout"], true]);
  assert.deepEqual([now(DONE, named).parts.map((p) => p.name), now(DONE, named).same], [["Search", "Sign in", "Checkout"], false]);
  const only = (part) => now(DONE, { progress: { parts: [{ id: "o", ...part }], repair: [] } }).parts.map((p) => p.name).join();
  assert.equal(only({ name: "Buying", label: "orders" }), "Search,Sign in,Checkout", "renamed in the form, known by its label");
  assert.equal(only({ name: "Finding", files: ["docs/**", "src/index/**"] }), "Orders,Sign in,Checkout", "or by one of its paths");
  const far = { ...DONE, proposed: [{ name: "Far", label: "a", repo: "github:acme/web" }] };
  const two = (repo) => now(far, { members: ["github:acme/web", "github:acme/api"], progress: { parts: [{ id: "o", name: "Near", label: "a", repo }], repair: [] } });
  assert.deepEqual([two("github:acme/api")?.parts.length, two("github:acme/web")], [1, null], "the same label in another repository is another part");
  assert.deepEqual(now({ ...DONE, other: true, proposed: [{ name: "Far", label: "a", repo: "github:acme/gone" }] }), null, "a repository that left");
  assert.equal(now(DONE, { progress: { parts: Array.from({ length: 8 }, (_, i) => ({ id: `p${i}`, name: `P${i}`, label: "a" })), repair: [] } }).parts.length, 2, "as many as there is room for");
  assert.equal(now(DONE, { progress: { parts: PROPOSED.map((p, i) => ({ id: `p${i}`, ...p })), repair: [] } }), null);
  const all = { ...project, progress: { parts: PROPOSED.map((p, i) => ({ id: `p${i}`, ...p })), repair: [] } };
  assert.deepEqual([partsDraftShown(draftOf(all, DONE), all).parts, partsDraftShown(draftOf(all, DONE), all).same], [[], true], "nothing new is said, for a press of the same is told that it was asked");
  for (const state of ["failed", "stopped", "expired", "lost"]) assert.deepEqual([now({ state }).state, now({ state }, named)], [state, null]);
  for (const state of ["pending", "running"]) assert.equal(now({ state }, named).state, state, "one that may still spend is always there to stop");
  assert.equal(partsDraftShown(null, project), null);
});

test("a proposal that names nothing new says so with the way to ask again, what was left of one can be asked anew, and an end nobody chose is not called a person's", async () => {
  const { PROJECT_PROGRESS_DRAW: drawn } = await import("./helpers/project-progress-goldens.mjs");
  const known = await drawn["project-progress-proposal-known.operator"]();
  assert.match(known, /pi proposed nothing new[^]*?It cost <span[^>]*>\$0\.01<[^]*?name="again" value="0f1e2d3c4b5a6978"[^]*?Propose others, up to/);
  assert.doesNotMatch(known, /Look at (?:them|it)</);
  assert.doesNotMatch((await drawProgress({ query: "&open=proposed", proposal: { draft: { ...DONE, proposed: PROPOSED.slice(0, 2) } } })).html, /There is no proposal here/);
  const left = await drawn["project-progress-proposal-left.operator"]();
  assert.match(left, /pi proposed more parts[^]*?Propose others, up to/);
  assert.doesNotMatch(left, /name="again"/, "of a project that is another by now, which is another ask");
  const said = async (draft) => (await drawProgress({ web: null, proposal: { draft: { state: "failed", why: "stopped", costMicros: 0, ...draft } } })).html;
  assert.match(await said({ reason: "operator-cancel" }), /It was stopped/);
  for (const reason of ["worker-error", "max-minutes", "oom-killed", null]) assert.match(await said({ reason }), /The proposal did not finish/);
});

test("the page speaks of the proposal that a press would be told of: one that may still spend, else that of the project as it is", async () => {
  const project = { id: "web", members: ["github:acme/web"] };
  const [mine, other] = [draftOf(project, { ...DONE, id: "a".repeat(16) }), draftOf(project, { state: "failed", why: "stopped", other: true, id: "b".repeat(16) })];
  const latest = async (...rows) => (await makePartsDraftService({ drafts: { all: async () => rows } }).latest(project)).draft?.id[0] ?? null;
  assert.deepEqual([await latest(other, mine), await latest(other), await latest({ ...other, state: "running" }, mine), await latest({ ...mine, project: "api" })], ["a", "b", "b", null]);
});

test("while pi is at it the page looks again by itself, and never takes what a person writes", async () => {
  const open = async (draft, query = "", more = {}) => runConsoleScript(CONSOLE_SCRIPT, (await drawProgress({ ...more, query, proposal: { draft } })).html, { url: `/projects/web/progress${query.replace("&", "?")}` });
  for (const [draft, reads] of [[{}, 1], [{ state: "running", startedAt: DONE.startedAt }, 1], [DONE, 0], [{ state: "expired" }, 0]]) {
    const w = await open(draft);
    w.tick(5_000);
    assert.equal(w.location.reloads, reads, draft.state);
  }
  // Over parts that are there the form has the page: nothing on it waits, so nothing takes it away. With none named the tile stands over the form.
  const alone = await open({}, "&open=add");
  alone.tick(5_000);
  assert.equal(alone.location.reloads, 0);
  const w = await open({}, "&open=add", { web: null });
  const two = await runConsoleScript(CONSOLE_SCRIPT, (await drawProgress({ web: null, query: "&open=add", members: ["github:acme/web", "forgejo:acme/pay"], proposal: { draft: {} } })).html, { url: "/projects/web/progress?open=add" });
  const choice = two.document.querySelector("#p-wpgc-parts select[name=repo]");
  choice.value = "forgejo:acme/pay";
  two.tick(5_000);
  assert.equal(two.location.reloads, 0, "nor over a choice");
  choice.value = "";
  two.tick(5_000);
  assert.equal(two.location.reloads, 1);
  const name = w.document.querySelector("#p-wpgc-parts input[name=name]");
  w.type(name, "Orders");
  w.tick(5_000);
  assert.equal(w.location.reloads, 0, "not over a person's words");
  name.value = "";
  w.tick(5_000);
  assert.equal(w.location.reloads, 1);
  // A photo that is chosen for this week, whose box is under The rest of it.
  const photo = await open({});
  photo.document.querySelector("#p-wpgc-rest input[type=file]").value = "C:\\fakepath\\shelf.jpg";
  photo.tick(5_000);
  assert.equal(photo.location.reloads, 0, "nor a chosen photo");
});
