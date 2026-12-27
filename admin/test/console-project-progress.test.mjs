import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { PART_MOVES, PROJECT_PROGRESS_WORDS as W, picturesShown } from "../src/console/panels/project-progress.mjs";
import { partsNowCounts, progressCounts, progressShown } from "../src/progress-view.mjs";
import { drawProjectPage, PAGES_NOW, projectDeps, PROJECTS } from "./helpers/project-page-goldens.mjs";
import { BROKEN, drawHomeParts, drawProgress } from "./helpers/project-progress-goldens.mjs";
import { PROGRESS_OF, progressWorld } from "./helpers/progress-world.mjs";

/** A project's Progress tab, and the same parts in short on Overview, Projects and Home (issue #1668, `REQ-PROJECT-PROGRESS`), each over the console's own load. */
const panel = (html, id) => { const from = html.indexOf(`id="${id}" data-panel`); assert.ok(from > 0, id); const to = html.indexOf('data-panel', from + 40); return html.slice(from, to === -1 ? undefined : html.lastIndexOf("<", to)); };
const drawn = (html, id) => !new RegExp(`id="${id}" data-panel></`).test(html);
const textOf = (html) => html.replace(/^[^>]*>/, "").replace(/<svg\b[^]*?<\/svg>/g, " ").replace(/<[^>]*>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const said = async (id, opts = {}) => textOf(panel((await drawProgress(opts)).html, id));
const WEB = PROGRESS_OF.web.parts;
const PRESSES = /data-action="(?:part-save|part-remove|part-mark|project-repair)"|data-week-photo=/;

test("the count of parts that work is one count: the same on Progress, the project's Overview, Projects and Home, for every reader and every state", async () => {
  const lines = (web) => ({ lines: { web, api: { keys: "4444444444", orders: "3444444444", webhooks: "1223444444", "rate-limits": "0000112223", exports: "0012222222" }, billing: { plans: "4444444444", payments: "3444444444", invoices: "0011222222", exports: "0000000111" } } });
  const all = { "sign-in": "4444444444", orders: "3333333333", search: "0000000000", checkout: "4444444444", exports: "1111111111", invoices: "2222222222" };
  for (const [parts, count] of [[{}, "4 of 6 parts work"], [{ lines: { ...lines(null).lines, ...BROKEN } }, "3 of 6 parts work"], [lines(all), "3 of 6 parts work"], [lines({ ...all, "sign-in": "000000000x", checkout: "0000000000" }), "1 of 6 parts work"]]) {
    for (const role of ["operator", "viewer", "agent"]) {
      const progress = textOf((await drawProgress({ role, parts })).html);
      const overview = textOf(panel((await drawProjectPage("project-home", { query: "id=web", role, parts })).html, "p-wp-progress"));
      const list = textOf(panel((await drawProjectPage("projects", { role, parts })).html, "p-wps-grid"));
      const home = textOf(panel(await drawHomeParts({ role, parts }), "p-wh-progress"));
      for (const [where, words] of Object.entries({ progress, overview, home, list })) assert.ok(words.includes(count), `${role}, ${where}: ${count}`);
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
      const own = html.slice(html.indexOf('id="p-wpg-now"'));
      const held = JSON.stringify([data.partWeeks, data.partsNow, agentReadProjection(data).partWeeks]);
      for (const word of secrets) assert.ok(!own.includes(word) && !held.includes(word), `${role}, ${where}: ${word}`);
      assert.doesNotMatch(html, PRESSES);
      for (const id of ["p-wpg-week", "p-wpg-parts", "p-wpg-pic"]) assert.ok(!drawn(html, id), `${role}, ${where}: ${id}`);
    }
    const short = [["Overview", await drawProjectPage("project-home", { query: "id=web", role, parts: marked }), "p-wp-progress"], ["Projects", await drawProjectPage("projects", { role, parts: marked }), "p-wps-grid"], ["Home", { html: await drawHomeParts({ role, parts: marked }), data: {} }, "p-wh-progress"]];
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
  const broke = await said("p-wpg-week", { query: "&week=2026-09-14" });
  assert.match(broke, /^The week of 14 Sep .*Checkout broke\. 8 of 14 tasks were repair\. Broke Checkout, on 15 Sep The test of main failed: paying with a saved card\. Merged before it: web#498\./);
  assert.match(await said("p-wpg-week"), /^The week of 28 Sep .*Fixed Checkout works again since 29 Sep With web#503, in the second round\./);
  assert.match(await said("p-wpg-week", { query: "&week=2026-10-05" }), /^This week/);
  const { html } = await drawProgress({ query: "&week=2026-09-14" });
  assert.match(panel(html, "p-wpg-weeks"), /href="\/projects\/web\/progress\?week=2026-09-14[^"]*" aria-current="date"/);
  assert.match(panel(html, "p-wpg-week"), /href="[^"]*week=2026-09-07[^"]*"[^]*href="[^"]*week=2026-09-21/);
  assert.match(await said("p-wpg-week", { query: "&week=2020-01-06" }), /It is not one of the weeks that are kept/);
});

test("weeks before the parts were named are not known, and neither they nor a gap is ever drawn as Not started or a zero", async () => {
  const lines = { web: { "sign-in": "-----23444", orders: "-----12344", search: "------0000", checkout: "-----00000", exports: "-------011", invoices: "--------00" } };
  const { data } = await drawProgress({ role: "viewer", parts: { lines, gone: [6], newer: [8] } });
  assert.deepEqual(data.partWeeks.weeks.map((w) => w.state), ["before", "before", "before", "before", "before", "ready", "unknown", "ready", "unread", "ready"]);
  const rows = textOf(panel((await drawProgress({ role: "viewer", parts: { lines, gone: [6], newer: [8] } })).html, "p-wpg-weeks"));
  assert.doesNotMatch(rows, /0 of \d+ parts work .*0 of/, "only a week that is known has a count");
  const { html } = await drawProgress({ parts: { lines, gone: [6], newer: [8] } });
  assert.match(textOf(panel(html, "p-wpg-weeks")), /That is a gap, and says nothing of what worked/);
  assert.match(panel(html, "p-wpg-weeks"), /aria-label="Week of 14 Sep: not known"/);
  for (const [query, words] of [["&week=2026-08-10", W.weekNone.before], ["&week=2026-09-14", W.weekNone.unknown], ["&week=2026-09-28", W.weekNone.unread]]) assert.ok((await said("p-wpg-week", { query, parts: { lines, gone: [6], newer: [8] } })).includes(words), query);
});

test("a Valkey that does not answer says not known on all four pages, never none and never a number", async () => {
  const parts = { down: true };
  for (const role of ["operator", "viewer"]) {
    const { html } = await drawProgress({ role, parts });
    assert.match(textOf(html), /what works is not known/);
    assert.ok(textOf(panel(html, "p-wpg-now")).includes(W.unread));
    for (const page of [panel((await drawProjectPage("project-home", { query: "id=web", role, parts })).html, "p-wp-progress"), panel((await drawProjectPage("projects", { role, parts })).html, "p-wps-grid"), panel(await drawHomeParts({ role, parts }), "p-wh-progress")]) {
      assert.match(textOf(page), /not known|could not be read/);
      assert.doesNotMatch(textOf(page), /\d of \d+ parts?/);
    }
  }
});

test("a project without parts offers to name them, to who may, and Home has no line for it", async () => {
  const none = await drawProgress({ id: "docs" });
  assert.match(textOf(panel(none.html, "p-wpg-now")), /No parts yet\. Name 5 to 10 parts of this project, and see them move week by week\. Name the parts/);
  assert.match(none.html, /href="\/projects\/docs\/progress\?open=add#p-wpg-parts"/);
  assert.ok(textOf(panel((await drawProgress({ id: "docs", role: "viewer" })).html, "p-wpg-now")).includes(W.noneReader));
  assert.doesNotMatch((await drawProgress({ id: "docs", role: "viewer" })).html, /open=add/);
  const home = panel(await drawHomeParts(), "p-wh-progress");
  assert.match(home, /projects\/web\/progress/);
  assert.doesNotMatch(home, /projects\/(?:docs|ops)\/progress/);
  assert.ok(!drawn(await drawHomeParts({ projects: PROJECTS.map(({ progress: _progress, ...p }) => p) }), "p-wh-progress"), "no project has any: no card at all");
});

test("Home names the project with a broken part first", async () => {
  const order = (html) => [...panel(html, "p-wh-progress").matchAll(/\/projects\/([a-z]+)\/progress/g)].map((m) => m[1]);
  const lines = { api: { keys: "4444444444", orders: "3444444444", webhooks: "1223444444", "rate-limits": "0000112223", exports: "0012222222" }, billing: { plans: "444444444x", payments: "3444444444", invoices: "0011222222", exports: "0000000111" }, web: { "sign-in": "2344444444", orders: "1223444444", search: "0012344444", checkout: "0122344444", exports: "0001122222", invoices: "0000011122" } };
  assert.equal(order(await drawHomeParts({ parts: { lines } }))[0], "billing");
});

test("why no part moves by itself is said: nothing tests main, or its job image is from before parts; and with files alone, what that means", async () => {
  assert.match(await said("p-wpg-now", { test: null }), /No automation tests main here.*Set up a test/);
  assert.doesNotMatch(await said("p-wpg-now"), /No automation tests main|job image/);
  assert.match(await said("p-wpg-now", { test: null, readOnly: true }), /No automation tests main here/);
  assert.doesNotMatch(panel((await drawProgress({ test: null, readOnly: true })).html, "p-wpg-now"), /automations\/new|Set up a test/);
  assert.ok((await said("p-wpg-parts", { query: "&open=add" })).includes(W.files));
});

test("a part a person marked says who did, offers to take it back, and is not drawn as proven after weeks", async () => {
  const opts = { test: null, query: "&open=part&of=exports", parts: { marked: { exports: { by: "sam", at: PAGES_NOW - 60 * 86_400_000 + 25 * 86_400_000 } } } };
  const { html } = await drawProgress(opts);
  const row = textOf(panel(html, "p-wpg-weeks")).match(/Exports [^]*?Invoices/)[0];
  assert.match(row, /Works sam marked it/);
  assert.doesNotMatch(row, /Proven/);
  assert.match(textOf(panel(html, "p-wpg-parts")), /Take the mark back/);
  assert.match(textOf(panel((await drawProgress({ query: "&open=part&of=exports" })).html, "p-wpg-parts")), /Mark as working/);
});

test("a console that takes no change, a viewer and an agent get nothing to press; an operator gets a form whose fields are the action's", async () => {
  for (const opts of [{ readOnly: true, query: "&open=add" }, { readOnly: true, query: "&open=part&of=checkout" }, { role: "viewer" }, { role: "agent" }]) assert.doesNotMatch((await drawProgress(opts)).html, PRESSES);
  const parts = panel((await drawProgress({ query: "&open=part&of=checkout" })).html, "p-wpg-parts");
  assert.match(parts, /<form class="act" data-action="part-save"[^]*name="project" value="web"[^]*name="part" value="checkout"[^]*name="name"[^>]*value="Checkout"/);
  assert.ok((await said("p-wpg-parts", { query: "&open=part&of=gone" })).includes(W.gone));
});

test("a week's picture is an image of this console's own address, and one whose machine is away or that was never kept is a frame with its words", async () => {
  const { html } = await drawProgress();
  const pictures = [...html.matchAll(/<img class="pg-pic" src="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(pictures.length >= 4 && pictures.every((src) => src.startsWith("/")), pictures.join(" "));
  assert.match(textOf(panel((await drawProgress({ parts: { host: "mini9" } })).html, "p-wpg-now")), /mini9 keeps this picture, and does not answer now/);
  assert.doesNotMatch((await drawProgress({ parts: { host: "mini9" } })).html, /<img class="pg-pic"/);
  assert.match(await said("p-wpg-week"), /The last picture of that week\. No picture/);
  assert.match(await said("p-wpg-pic", { parts: { pictures: [], waits: true } }), /none yet.*A photo waits for a worker/);
  // One for each quarter of the weeks that are over, the newest of it, and this week's; an older one is never shown as this week's.
  const weeks = Array.from({ length: 10 }, (_, i) => ({ week: `w${i}`, state: "ready", picture: [1, 2, 5].includes(i) ? {} : null }));
  assert.deepEqual(picturesShown(weeks).map((w) => [w.week, w.picture !== null]), [["w2", true], ["w5", true], ["w8", false], ["w9", false]]);
});

test("a part that broke and works again in one week works now, on all four pages and for every reader, and its week says that it broke", async () => {
  const back = [{ k: "failed", at: PAGES_NOW - 3_600_000, run: "m1", line: "pay" }, { k: "passed", at: PAGES_NOW - 60_000, run: "m2" }];
  const parts = { more: { "sign-in": back }, lines: { web: { "sign-in": "4444444444", checkout: "4444444444", exports: "1111111111", search: "0000000000", orders: "3333333333", invoices: "2222222222" } } };
  for (const role of ["operator", "viewer"]) {
    const { html, data } = await drawProgress({ role, parts });
    assert.equal(data.partWeeks.weeks.at(-1).counts.broke, 1, role);
    assert.equal(data.partWeeks.stands.broke, undefined);
    if (role === "viewer") assert.match(textOf(panel(html, "p-wpg-weeks")), /1 broke, [^.]*1 that broke works again/);
    const overview = await drawProjectPage("project-home", { query: "id=web", role, parts });
    const list = await drawProjectPage("projects", { role, parts });
    if (role === "viewer") for (const [where, words] of [["now", textOf(panel(html, "p-wpg-now"))], ["overview", textOf(panel(overview.html, "p-wp-progress"))]]) assert.doesNotMatch(words, /broke/, where);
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
  const text = await said("p-wpg-week", { parts: { short: ["earlier-runs-gone", "tasks-unread", "costs-unknown", "plans-unread"] } });
  assert.match(text, /More tasks may have finished: runs from before it are gone, and a task of theirs may have finished in it; what became of a task could not be read\./);
  assert.doesNotMatch(text, /cost|plans file/);
  for (const short of [[], ["plans-unread"]]) assert.doesNotMatch(await said("p-wpg-week", { parts: { short } }), /More tasks may/);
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
