import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGES, pageQueryString, parsePageQuery, returnPathOf } from "../src/console/pages.mjs";
import { SEARCH_MAX, allCards, projectsNamed, resolveSearch, runsTake, searchWords, taskMatcher } from "../src/console/search.mjs";
import { boardOf, cardsToRead } from "../src/console/task-board.mjs";
import { TASK_WORDS } from "../src/console/panels/tasks.mjs";
import { MANY, MANY_TITLES, TASKS_NOW, drawTasks, tasksData, tasksFleet, tasksSnapshot } from "./helpers/task-goldens.mjs";

// The one search (issue #1449): what the top line's words open, and what the board's own search leaves for whom. The route is
// `console-server.test.mjs`'s, the form `console-shell.test.mjs`'s.

const ESC = String.fromCharCode(27);
const gh = (repo, n) => `github:acme/${repo}#${n}`;
const TASKS = await tasksSnapshot();
const fleetOf = (snapshot = TASKS, over = {}) => ({ snapshot: async () => snapshot, runById: async () => ({ missing: true }), workTitles: async () => { throw new Error("a redirect reads no title"); }, ...over });
/** The references of the tasks a page lists, in its order. */
const listed = (page) => [...String(page).matchAll(/<tr><td><div class="tk__top">[^]*?<a[^>]*href="[^"]*?(github%3Aacme%2F[a-z-]+%23\d+)/g)].map((m) => decodeURIComponent(m[1]).replace("github:acme/", ""));
const search = (q, opts = {}) => drawTasks({ query: `view=list&q=${encodeURIComponent(q)}`, ...opts });

test("words are trimmed and one form of each letter; control characters, turned lines and more than 200 are refused, never repeated", () => {
  assert.deepEqual(searchWords("  exports "), { words: "exports" });
  assert.deepEqual(searchWords("cafe\u0301 \u6771\u4eac"), { words: "caf\u00e9 \u6771\u4eac" }, "any language, accents in one form");
  for (const none of ["", "   ", null, undefined, 4, ["a"]]) assert.deepEqual(searchWords(none), { words: null });
  assert.deepEqual(searchWords("\u{1f600}".repeat(SEARCH_MAX / 2)), { words: "\u{1f600}".repeat(SEARCH_MAX / 2) });
  assert.ok(searchWords("\u{1f600}".repeat(SEARCH_MAX / 2 + 1)).refusal, "counted as a field counts them, so that no words one address takes are too long for the other");
  for (const bad of ["x".repeat(SEARCH_MAX + 1), `a${ESC}b`, "a\nb", "a\u0000", "a\u2028b", "a\u202eb", "a\u2066b"]) {
    const { refusal } = searchWords(bad);
    assert.match(refusal, /^q must be words to search for, at most 200 characters/);
    assert.ok(!refusal.includes(bad));
    assert.equal(parsePageQuery("tasks", new URLSearchParams({ q: bad })).refusal, refusal, "the board's own search takes the same");
  }
  assert.deepEqual(parsePageQuery("tasks", "view=list&q=+a+b+&project=api").query, { view: "list", project: "api", q: "a b" });
  assert.equal(pageQueryString("tasks", { view: "list", project: "api", q: "a b" }), "view=list&project=api&q=a+b", "a live page's reconnect keeps it");
  assert.deepEqual(parsePageQuery("tasks", "q=").query, {}, "no words are no search");
  assert.ok(parsePageQuery("tasks", "q=a&q=b").refusal);
});

test("a task is found by its number, whole, its pull request's too, or by its reference; by its title only where titles are handed over", () => {
  const card = { item: gh("web", 520), pr: { number: 531 } };
  const found = (words, titles) => taskMatcher(words, titles)(card);
  for (const words of ["520", "#520", "!520", "531", "web#520", "acme/web#520", "ACME/Web#520", "github:acme/web#520", "web#531"]) assert.equal(found(words), true, words);
  for (const words of ["52", "5200", "0520", "eb#520", "web#52", "other/web#520", "gitlab:acme/web#520", "web", "acme/web", "github", "#", "520 531", "web #520"]) assert.equal(found(words), false, words);
  const titles = { [card.item]: "Date Format for EXPORTS, 100% caf\u00e9" };
  for (const words of ["exports", "FORMAT date", "100%", "cafe\u0301".normalize("NFC"), "for"]) assert.deepEqual([found(words, titles), found(words)], [true, false], words);
  assert.equal(found("exports missing", titles), false, "every word");
  assert.equal(found("toString", Object.create({ [card.item]: "toString" })), false, "an own title alone");
  assert.equal(taskMatcher("15")({ item: "local:ops#15", pr: null }), true, "a task pi-dispatch keeps itself");
  assert.equal(taskMatcher("5")({ item: "gitlab:g/sub/x#9", pr: { number: 5 } }), true, "a merge request");
  assert.equal(taskMatcher("a")({}), false);
});

test("the name of a machine, a venue or one of Fleet's views opens it, after a run, a project and a task of that name (#1361)", async () => {
  const s = { ...TASKS, hostBudgets: [{ name: "Build3" }, { name: "jobs" }] };
  const to = (words, over = {}) => resolveSearch(fleetOf({ ...s, ...over }), words, "viewer");
  assert.deepEqual(await to("build3"), { page: "host", query: { name: "Build3" } }, "whatever the letter case, by its own name");
  for (const [words, page, query] of [["podman", "venues", { name: "podman" }], ["openshell-bind", "venues", { name: "openshell-bind" }], ["Fleet", "fleet", {}], ["machines", "fleet", {}], ["queues", "jobs", {}], ["locks", "locks", {}], ["venues", "venues", {}]]) {
    const got = await to(words);
    assert.deepEqual(got, { page, query }, words);
    assert.ok(parsePageQuery(got.page, new URLSearchParams(got.query)).query, `${words}: a query its page takes`);
  }
  assert.deepEqual(await to("jobs"), { page: "host", query: { name: "jobs" } }, "a machine of that name before the view");
  assert.deepEqual(await to("jobs", { hostBudgets: [] }), { page: "jobs", query: {} });
  assert.deepEqual(await to("podman", { projects: { projects: [{ id: "podman" }] } }), { page: "project-home", query: { id: "podman" } }, "a project before a venue");
  for (const words of ["buil", "constructor", "local jobs"]) assert.deepEqual(await to(words), { page: "tasks", query: { view: "list", q: words } }, words);
});

test("the top line's words open the run of that id, the project of that name, the task that alone has that number, else Tasks as a list", async () => {
  const to = (words, fleet = fleetOf(), role = "viewer") => resolveSearch(fleet, words, role);
  assert.deepEqual(await to("gh-8d14"), { page: "run", query: { id: "gh-8d14" } }, "a run that runs has no record yet");
  assert.ok(TASKS.active.some((r) => r.jobId === "gh-8d14"));
  assert.deepEqual(await to(TASKS.parked[0].jobId), { page: "run", query: { id: TASKS.parked[0].jobId } });
  const ended = fleetOf(TASKS, { runById: async (id) => (id === "gh-ended" ? { record: { jobId: id } } : { missing: true }) });
  assert.deepEqual(await to("gh-ended", ended), { page: "run", query: { id: "gh-ended" } });
  assert.deepEqual(await to("gh-nobody", ended), { page: "tasks", query: { view: "list", q: "gh-nobody" } });
  const called = fleetOf({ ...TASKS, projects: { projects: [{ id: "billing", name: "Invoices and Payments" }, { id: "a", name: "Same" }, { id: "b", name: "Same" }] } });
  assert.deepEqual(await to("invoices and payments", called), { page: "project-home", query: { id: "billing" } }, "by the name a person gave it");
  assert.deepEqual(await to("invoices and payments", called, "agent"), { page: "tasks", query: { view: "list", q: "invoices and payments" } }, "an agent reads no project's name, so none is confirmed to it");
  assert.deepEqual(await to("billing", called, "agent"), { page: "project-home", query: { id: "billing" } });
  assert.deepEqual(await to("same", called), { page: "tasks", query: { view: "list", q: "same" } }, "two of one name: the list, which names both");
  assert.deepEqual([await to("web"), await to("WEB")], Array(2).fill({ page: "project-home", query: { id: "web" } }));
  for (const words of ["520", "#520", "web#520", "acme/web#520"]) assert.deepEqual(await to(words), { page: "task", query: { item: gh("web", 520) } }, words);
  const done = TASKS.work.cards.done[0].item;
  assert.deepEqual(await to(done.split("#")[1]), { page: "task", query: { item: done } }, "one that ended today is on the board too");
  assert.deepEqual(await to("exports"), { page: "tasks", query: { view: "list", q: "exports" } }, "a title opens the list, which says who may read it");
  // Two tasks of one number, and lanes read in part, where another may have it: the list, never a guess.
  const twin = { ...TASKS, work: { ...TASKS.work, cards: { ...TASKS.work.cards, line: [...TASKS.work.cards.line, { ...TASKS.work.cards.line[0], item: gh("docs", 520) }] } } };
  assert.deepEqual(await to("520", fleetOf(twin)), { page: "tasks", query: { view: "list", q: "520" } });
  assert.deepEqual(await to("docs#520", fleetOf(twin)), { page: "task", query: { item: gh("docs", 520) } });
  assert.deepEqual(await to("520", fleetOf({ ...TASKS, work: { ...TASKS.work, read: "partial" } })), { page: "tasks", query: { view: "list", q: "520" } });
  // A number is a task's before a run's or a project's.
  const numbered = fleetOf({ ...TASKS, projects: { projects: [{ id: "520" }, { id: "77" }] } }, { runById: async (id) => ({ record: { jobId: id } }) });
  assert.deepEqual([await to("520", numbered), await to("99", numbered)], [{ page: "task", query: { item: gh("web", 520) } }, { page: "run", query: { id: "99" } }]);
  assert.deepEqual(await to("77", fleetOf({ ...TASKS, projects: { projects: [{ id: "77" }] } })), { page: "project-home", query: { id: "77" } });
  // It asks for the lanes' cards and the jobs in line: a fake that ignores what it is asked would hide a search that finds no task.
  const reads = [];
  await to("520", fleetOf(TASKS, { snapshot: async (opts) => (reads.push(opts), TASKS) }));
  assert.deepEqual(reads, [{ waiting: true, work: "cards" }]);
  // Nothing that fails stops it.
  const down = async () => { throw new Error("down"); };
  for (const fleet of [null, {}, fleetOf(null), { snapshot: down, runById: down }]) assert.deepEqual(await to("web", fleet), { page: "tasks", query: { view: "list", q: "web" } });
  const asked = [];
  await to("two words", { snapshot: async () => null, runById: async (id) => asked.push(id) });
  await to("acme/web#12", { snapshot: async () => null, runById: async (id) => asked.push(id) });
  assert.deepEqual(asked, [], "words that are no run's id are never looked up as one");
});

test("the board's search leaves the tasks found, Done's among them, in the list and in the lanes, and keeps the filters beside it", async () => {
  const page = await search("export");
  const titles = [...page.matchAll(/<b class="tk__t"><a[^>]*>([^<]*)<\/a>/g)].map((m) => m[1]);
  assert.ok(titles.length > 3 && titles.every((t) => /export/i.test(t)), titles.join(" | "));
  assert.ok(titles.includes("Page the export list"), "one that is done");
  assert.ok(!page.includes("Tidy the site folder"));
  const lanes = await drawTasks({ query: "q=export" });
  assert.ok(titles.filter((t) => lanes.includes(t)).length > 3, "Needs you leads with its own words, not its title");
  // The form keeps the view and the filters, every filter keeps the words, and showing everything drops them.
  const narrowed = await drawTasks({ query: "view=list&project=web&who=pi&q=export" });
  assert.match(narrowed, /<form class="wf-search" action="\/search" method="get" role="search" data-narrow-by>[^]*?<input type="search" name="q" placeholder="Search tasks, by number or title"[^>]* value="export">/);
  const row = /<div class="flt">([^]*?)<\/div>/.exec(narrowed)[1];
  const links = [...row.matchAll(/<a[^>]* href="([^"]*)"/g)].map((m) => m[1]);
  assert.ok(links.length > 5 && links.every((href) => href.includes("q=export")), links.join(" "));
  assert.match(narrowed, /<p class="flt-q">[^]*?href="\/tasks\?view=list&amp;project=web&amp;who=pi"/, "the words come off alone");
  const none = await search("zebra");
  assert.match(none, new RegExp(`<b>${TASK_WORDS.searchedTitle}</b><p>${TASK_WORDS.searchedText.replace(/[.]/g, "\\.")} <a class="link" href="/tasks\\?view=list">`));
  assert.ok(!none.includes('<div class="wf-card"></div>'), "no empty card under it");
  // A filter may be what leaves the task out, and titles that could not be read were not searched: neither is said of the board.
  for (const [role, word] of [["operator", "searchedTextIn"], ["viewer", "searchedNumberIn"]]) assert.ok((await drawTasks({ role, query: "view=list&project=web&q=131" })).includes(TASK_WORDS[word]), role);
  const dark = await search("zebra", { fleet: tasksFleet(TASKS, { titles: null }) });
  assert.ok(dark.includes(TASK_WORDS.searchTitlesUnread) && dark.includes(TASK_WORDS.searchedNumber) && !dark.includes(TASK_WORDS.searchedText));
  // Without a search the row has an empty field and no line under it.
  assert.ok(!(await drawTasks({ query: "view=list" })).includes("Search runs for the same words"));
});

test("a viewer and an agent find a task by its number alone: no title is read for them, and the page is the same whether a title has the words", async () => {
  const s = await tasksSnapshot();
  for (const role of ["viewer", "agent"]) {
    const asked = [];
    const fleet = { ...tasksFleet(s), workTitles: async (items) => { asked.push(items); return { titles: {}, openedBy: {} }; } };
    const [has, hasNot] = [await search("exports", { role, fleet }), await search("zebras1", { role, fleet })];
    assert.deepEqual(asked, [], `${role}: no title is asked for`);
    assert.equal(has.replaceAll("exports", "WORDS"), hasNot.replaceAll("zebras1", "WORDS"), `${role}: nothing says a title matched`);
    assert.ok(has.includes(TASK_WORDS.searchedNumber) && has.includes('placeholder="Search tasks, by number"') && !has.includes("title.</p>"));
    assert.deepEqual(listed(await search("520", { role, fleet })), ["web#520"]);
  }
  // A load that several tabs share holds the titles for the operator's; the viewer's page is still drawn by number.
  const shared = await tasksData({ query: "view=list&q=exports", live: true });
  assert.ok(Object.keys(shared.data.workTitles.titles).length > 5);
  const view = (role) => boardOf(shared.data.snapshot, { q: "exports", now: TASKS_NOW, keep: taskMatcher("exports", role === "operator" ? shared.data.workTitles.titles : null) }).total;
  assert.ok(view("operator") > 0 && view("viewer") === 0);
  const drawn = await drawTasks({ role: "viewer", live: true, query: "view=list&q=exports" });
  assert.ok(drawn.includes(TASK_WORDS.searchedNumber) && !/Retry exports|Sort exports/.test(drawn));
});

test("a search reads every task's title, in parts, before the reads of what it leaves; titles not read are said, and the numbers still searched", async () => {
  const s = await tasksSnapshot({ list: MANY, running: [], waiting: [], parked: [] });
  const many = { ...s, work: { ...s.work, cards: { ...s.work.cards, review: Array.from({ length: 1_203 }, (_, i) => ({ ...s.work.cards.review[0], item: gh("web", 10_000 + i) })) } } };
  const parts = [];
  const fleet = { ...tasksFleet(many), workTitles: async (items) => { parts.push(items.length); await new Promise((resolve) => setTimeout(resolve, 5)); return { titles: Object.fromEntries(items.filter((it) => it.endsWith("#11202")).map((it) => [it, "The very last one"])), openedBy: {} }; } };
  assert.deepEqual(listed(await search("very last", { snapshot: many, fleet })), ["web#11202"]);
  assert.ok(parts.length === 3 && parts.every((n) => n <= 500), parts.join(","));
  // One part not read: none are searched, and it says so.
  let calls = 0;
  const lame = { ...fleet, workTitles: async (items) => (++calls === 2 ? { unreachable: true } : fleet.workTitles(items)) };
  const unread = await search("very last", { snapshot: many, fleet: lame });
  assert.ok(unread.includes(TASK_WORDS.searchTitlesUnread) && listed(unread).length === 0);
  assert.deepEqual(listed(await search("520", { fleet: tasksFleet(TASKS, { titles: null }) })), ["web#520"]);
  // A task's limit, progress and words are read for the ones left alone.
  const { data } = await tasksData({ query: "view=list&q=520" });
  const left = cardsToRead(data.snapshot, { q: "520", keep: taskMatcher("520", data.workTitles.titles), now: TASKS_NOW });
  assert.deepEqual(left.map((c) => c.item), [gh("web", 520)]);
  assert.ok(Object.keys(data.activeHolds ?? {}).every((id) => left[0].jobs.includes(id)), "no other running job's hold was asked");
  assert.ok(allCards(null).length === 0 && Object.keys(MANY_TITLES).length > 0);
});

test("the line under the filters: the projects of that name, and Runs only where its own search takes the words", async () => {
  const ids = (snapshot, words) => projectsNamed(snapshot, words).map((p) => p.id);
  assert.deepEqual(ids(TASKS, "b"), ["web", "billing"]);
  const called = { projects: { projects: [{ id: "billing", name: "Invoices <b>" }, { id: "web", name: null }] } };
  assert.deepEqual([ids(called, "invoices"), ids(called, "bill inv"), ids(called, "null")], [["billing"], ["billing"], []]);
  const named = await tasksSnapshot({ over: called });
  assert.ok((await search("invoices", { snapshot: named })).includes('<a class="link" href="/projects/billing">billing</a> (Invoices &lt;b&gt;)'));
  assert.deepEqual([ids(TASKS, "I B"), ids({ projects: { invalid: "x" } }, "b"), ids(null, "b")], [["billing"], [], []]);
  for (const role of ["operator", "viewer"]) assert.match(await search("b", { role }), /<p class="wf-sys__l">Projects: <a class="link" href="\/projects\/web">web<\/a>, <a class="link" href="\/projects\/billing">billing<\/a>\. <a class="link" href="\/runs\?q=b">Search runs for the same words<\/a><\/p>/);
  assert.ok(runsTake("acme/web#12") && !runsTake("caf\u00e9") && !runsTake("why?"));
  assert.ok(!(await search("why?")).includes("Search runs for the same words"), "never a link to a refusal");
  // More than a few names stop at five.
  const crowd = await tasksSnapshot({ over: { projects: { projects: Array.from({ length: 40 }, (_, i) => ({ id: `team-${i}` })) } } });
  assert.equal((await search("team", { snapshot: crowd })).match(/<a class="link" href="\/projects\/team-/g).length, 5);
  assert.ok((await search("team", { snapshot: crowd })).includes('</a> and <a class="link" href="/projects">35 more</a>. <a'), "and says how many it leaves out");
});

test("what is typed is text everywhere it is drawn, and a sign-in on the way brings the search back", async () => {
  const hostile = `"><img src=x onerror=alert(1)>'`;
  for (const role of ["operator", "viewer"]) {
    const page = await search(hostile, { role });
    assert.ok(!page.includes("<img src=x") && page.includes("&lt;img src=x"));
  }
  assert.equal(returnPathOf("/search?q=a+b"), "/search?q=a+b");
  for (const bad of ["//evil.example/search?q=a", "/search/x?q=a", "/search\\?q=a", "/search?q=a#b"]) assert.equal(returnPathOf(bad), null, bad);
  assert.ok(PAGES.search === undefined, "no page of its own");
});

test("one live load for an operator's and a viewer's tab reads for what either draws: a viewer's row is the same whether other titles have the words", async () => {
  // More tasks at work than a lane draws, the one with the number the last of them: by title an operator's page draws ten others.
  const base = await tasksSnapshot();
  const [one] = base.work.cards.work;
  const working = Array.from({ length: 14 }, (_, i) => ({ ...one, item: gh("web", 700 + i), jobs: [`gh-w${i}`] }));
  const s = { ...base, work: { ...base.work, cards: { ...base.work.cards, work: working } } };
  const last = working.at(-1).item;
  const rowsWith = async (title) => {
    const asked = [];
    const fleet = { ...tasksFleet(s), workTitles: async (items) => ({ titles: Object.fromEntries(items.map((item) => [item, item === last ? "Another" : title])), openedBy: {} }), progressOfRuns: async (ids) => (asked.push(...ids), Object.fromEntries(ids.map((id) => [id, { phaseIndex: 2, phaseCount: 3 }]))) };
    const { data } = await tasksData({ snapshot: s, fleet, query: "q=713", live: true });
    return { asked, progress: data.taskProgress["gh-w13"] };
  };
  const [has, hasNot] = [await rowsWith("Ship 713 at last"), await rowsWith("Ship it at last")];
  assert.deepEqual(has.progress, hasNot.progress);
  assert.ok(has.asked.includes("gh-w13") && has.asked.length === 11, "the ten an operator's page draws and the one a viewer's does");
  // A page of one role reads for itself alone.
  const own = [];
  await tasksData({ snapshot: s, fleet: { ...tasksFleet(s), progressOfRuns: async (ids) => (own.push(...ids), {}) }, query: "q=713", role: "viewer" });
  assert.deepEqual(own, ["gh-w13"]);
});

test("the page an Assistant reads looks at no title, and says so in place of saying that none has the words", async () => {
  const { data } = await tasksData({ query: "view=list&q=exports" });
  assert.notEqual(data.workTitles, undefined);
  const { loadPageData, pagePanels } = await import("../src/console/pages.mjs");
  const s = await tasksSnapshot();
  const chat = await loadPageData("tasks", { view: "list", q: "exports" }, { now: () => TASKS_NOW, fleet: { ...tasksFleet(s), workTitles: async () => { throw new Error("no title for a model"); } } }, { role: "operator", chat: true });
  assert.equal(chat.workTitles, undefined);
  const text = (await pagePanels("tasks", { query: { view: "list", q: "exports" }, session: { name: "ops", role: "operator" }, data: chat })).map((p) => p.html).join("");
  assert.ok(text.includes(TASK_WORDS.searchedNumber) && !text.includes(TASK_WORDS.searchedText));
});
