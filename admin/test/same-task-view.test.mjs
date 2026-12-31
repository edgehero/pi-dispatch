// Looks like one you have, as the console finds and draws it (issue #1698, `DES-SAME-TASK`): over a store of maps, with the forge's half stood in. The
// matching itself is same-task.mjs's, and the question to a machine same-task-asks.mjs's, each with tests of its own.
import { workFactsKey, workTitleKey, workTitlesKey } from "@edgehero/pi-dispatch/work-record";
import assert from "node:assert/strict";
import { test } from "node:test";
import { cameBackKey } from "@edgehero/pi-dispatch/came-back";
import { SAME_TASK_WORDS, agoText, backAnswer, sameTasksAnswer } from "../src/console/panels/same-tasks.mjs";
import { makeSameTaskService, memberIssueOf, nearlySameLines, sameQuestionOf } from "../src/same-task-view.mjs";
import { standsOf } from "@edgehero/pi-dispatch/same-task";

const NOW = Date.UTC(2026, 11, 31, 12);
const DAY = 86_400_000;
const PROJECT = { id: "web", members: ["github:acme/Web", "gitlab:acme/api", "/srv/site"] };
const facts = (over = {}) => ({ v: 1, type: "issue", itemState: "open", pr: null, closedAt: null, ...over });
/** A store with these tasks: `[item, title, facts]`, and what was asked of it. */
function store(tasks) {
  const values = new Map(), lists = new Map(), asked = [];
  for (const [item, title, f] of tasks) {
    values.set(workTitleKey(item), title);
    if (f !== undefined) values.set(workFactsKey(item), JSON.stringify({ item, ...f }));
    const key = workTitlesKey(item.slice(0, item.search(/[#!]/)));
    lists.set(key, [...(lists.get(key) ?? []), item, "1"]);
  }
  return { asked, mget: async (...keys) => { asked.push(...keys); return keys.map((k) => values.get(k) ?? null); }, zrevrange: async (key) => lists.get(key) ?? [] };
}
const EXPORT = ["github:acme/web#498", "Export button makes two files in Safari", facts({ itemState: "closed", closedAt: NOW - 18 * DAY, pr: { number: 503, state: "merged", closedAt: NOW - 18 * DAY } })];
const BUSY = ["github:acme/web#528", "Show progress on the export button in Safari", facts()];
const OTHERS = [["github:acme/web#1", "Dark mode for the settings page", facts()], ["github:acme/web#2", "Upgrade the payment library", facts()], ["gitlab:acme/api#3", "Rate limit the login endpoint", facts()], ["github:acme/web#503", "Export button makes one file in Safari", facts({ type: "pull_request" })]];
const ASKED = { project: PROJECT, repository: "github:acme/Web", title: "The export button makes two files", body: "In Safari a double click on export makes two files.", not: [] };
const quiet = { ask: async () => ({ found: [], unread: [] }) };

test("what pi-dispatch keeps itself is found at once and with no forge: closed ones too, each with what became of it, in the project's own spelling", async () => {
  const redis = store([EXPORT, BUSY, ...OTHERS]);
  const service = makeSameTaskService({ redis, folderTasks: null, asks: { ask: async () => assert.fail("no forge is asked") } });
  const got = await service.look(ASKED);
  assert.deepEqual(got.rows.map((r) => [r.ref, r.state, r.pr]), [["github:acme/Web#498", "fixed", 503], ["github:acme/Web#528", "open", undefined]], "and the pull request that says the same is no task of its own");
  assert.deepEqual([got.unread, got.azure], [[], false]);
  assert.equal(await service.look({ ...ASKED, title: "", body: "Fix it" }), null, "too little was written to say anything");
  // The same title word for word is the same, though no word of it is worth looking for.
  const plain = makeSameTaskService({ redis: store([["github:acme/web#7", "New task: add more", facts()], BUSY]), folderTasks: null, asks: { ask: async () => assert.fail("nothing to ask a forge for") } });
  const twin = await plain.look({ ...ASKED, title: "new task: add more", body: "", forge: true });
  assert.deepEqual(twin.rows.map((r) => [r.ref, r.both.title]), [["github:acme/Web#7", true]]);
  assert.equal(twin.rows[0].lane, undefined);
  assert.equal((await plain.look({ ...ASKED, title: "new task: add more", body: "", forge: true, lanes: async () => ({ "github:acme/web#7": "work" }) })).rows[0].lane, "work", "what runs now stands with it too");
  assert.equal(await plain.look({ ...ASKED, title: "new task: add more", body: "", not: ["github:acme/web#7"] }), null);
  assert.deepEqual((await service.look({ ...ASKED, not: ["github:acme/web#498"] })).rows.map((r) => r.ref), ["github:acme/Web#528"], "Not the same takes one away");
  assert.deepEqual((await service.look({ ...ASKED, title: "Rename the billing package", body: "" })).rows, []);
});

test("a work item of Azure DevOps that pi-dispatch opened is found too, by the name of its project, and stands once", async () => {
  const project = { id: "shop", members: ["azure:Shop/web", "azure:Shop/api", "github:acme/Web"] };
  const asked = { ...ASKED, project, repository: "azure:Shop/web" };
  const closed = facts({ itemState: "closed", closedAt: NOW - DAY, pr: { number: 14, state: "merged", closedAt: NOW - DAY } });
  const of = (rows, over = {}) => makeSameTaskService({ redis: { ...store(rows), ...over }, folderTasks: null, asks: quiet });
  const rows = async (list) => (await of(list).look(asked)).rows.map((r) => [r.ref, r.item, r.state]);
  // What a page then names is one of the project's own (`memberIssueOf`), by the first of its repositories.
  assert.deepEqual(await rows([["azure:shop#12", EXPORT[1], closed]]), [["azure:Shop/web#12", "azure:shop/web#12", "fixed"]]);
  assert.deepEqual(memberIssueOf("azure:Shop/web#12", project)?.ref, "azure:Shop#12");
  // A run on it was noted by the repository it ran in, and that name stays.
  assert.deepEqual(await rows([["azure:shop#12", EXPORT[1], undefined], ["azure:shop/api#12", EXPORT[1], closed]]), [["azure:Shop/api#12", "azure:shop/api#12", "fixed"]]);
  assert.deepEqual((await of([["azure:shop#12", EXPORT[1], closed]]).named(project, ["azure:shop/web#12"])).map((t) => t.ref), ["azure:Shop/web#12"]);
  // And what was tried before is read by both.
  const before = { ref: "azure:Shop#3", title: "Older", at: NOW - 40 * DAY, pr: 4 };
  for (const name of ["azure:shop#12", "azure:shop/web#12"]) {
    const { get } = { get: async (key) => (key === cameBackKey(name) ? JSON.stringify({ v: 1, tried: [before] }) : null) };
    const { tried } = await of([], { get }).cameBack(project, { ref: "azure:Shop/web#12", title: EXPORT[1], at: NOW - DAY, pr: 14 });
    assert.deepEqual(tried.map((t) => t.ref), ["azure:Shop#3", "azure:Shop#12"], name);
  }
});

test("with the forge its word holds, what runs here stands beside it, and a machine gets loose words with no key in them", async () => {
  const redis = store([EXPORT, BUSY, ...OTHERS]);
  const questions = [];
  const both = { files: [], words: ["export", "button"], score: 9 };
  const asks = { ask: async (q) => { questions.push(q); return { found: [{ ref: "github:acme/Web#528", title: "Progress of the export button", state: "open", at: null, both }, { ref: "gitlab:acme/api#77", title: "Export twice", state: "not-planned", at: NOW - 90 * DAY, by: "mona", why: "Nobody asked for it.", both }], unread: [{ member: "gitlab:acme/api", why: "no-answer" }] }; } };
  const service = makeSameTaskService({ redis, folderTasks: null, asks, envOf: () => ({ GITHUB_TOKEN: "hunter2hunter2" }) });
  const got = await service.look({ ...ASKED, body: `${ASKED.body} The export key is hunter2hunter2.`, forge: true, lanes: async () => ({ "github:acme/web#528": "work" }) });
  assert.deepEqual(got.rows.map((r) => [r.ref, r.title, r.lane, r.known]), [["github:acme/Web#528", "Progress of the export button", "work", true], ["gitlab:acme/api#77", "Export twice", undefined, undefined], ["github:acme/Web#498", EXPORT[1], undefined, true]]);
  assert.deepEqual(got.unread, [{ member: "gitlab:acme/api", why: "no-answer" }]);
  assert.deepEqual(questions[0].members, ["github:acme/Web", "gitlab:acme/api"], "a folder has no forge to ask, and the chosen repository is first");
  assert.ok([...questions[0].said.words.keys()].includes("safari") && !JSON.stringify([...questions[0].said.words]).includes("hunter"), "nor any part of a key this deployment has");
  // A key in the title is no word of it either, and of eight repositories five are asked, which is said.
  await service.look({ ...ASKED, title: "The export button takes hunter2hunter2 twice", forge: true });
  assert.ok(!JSON.stringify([...questions.at(-1).said.words, ...questions.at(-1).said.title]).includes("hunter"));
  const many = await service.look({ ...ASKED, project: { id: "web", members: Array.from({ length: 8 }, (_, i) => `github:acme/r${i}`) }, repository: "github:acme/r7", forge: true });
  assert.deepEqual([many.left, questions.at(-1).members.length, questions.at(-1).members[0]], [3, 5, "github:acme/r7"]);
  const azure = await service.look({ ...ASKED, project: { ...PROJECT, members: [...PROJECT.members, "azure:Shop"] }, forge: true });
  assert.deepEqual([azure.azure, questions.at(-1).members], [true, ["github:acme/Web", "gitlab:acme/api"]], "Azure DevOps is named and not asked");
  // What runs now that is not known in time leaves the word out, and the rest stands.
  const late = await service.look({ ...ASKED, forge: true, lanes: () => Promise.reject(new Error("away")) });
  assert.equal(late.rows[0].lane, undefined);
  await assert.rejects(makeSameTaskService({ redis: { zrevrange: async () => { throw new Error("no Valkey"); } }, folderTasks: null, asks: quiet }).look(ASKED));
});

test("how a task stands is said only as far as it is known, and a forge's row and one of a folder are one kind of row", () => {
  assert.deepEqual(standsOf(null), { state: null });
  assert.deepEqual(standsOf(facts({ itemState: null })), { state: null });
  assert.deepEqual(standsOf(facts({ itemState: "closed", closedAt: 5, closedAs: "not-planned" })), { state: "not-planned", at: 5 });
  assert.deepEqual(standsOf(facts({ itemState: "closed", closedAt: 5, closedAs: "completed" })), { state: "closed", at: 5 });
  assert.deepEqual([0, 1, 18, 59, 90, 800].map((d) => agoText(NOW - d * DAY, NOW)), ["today", "yesterday", "18 days ago", "59 days ago", "3 months ago", "2 years ago"]);
});

test("the part names what became of each, why it is there and one thing to do; a title is text, and with nothing found there is nothing", () => {
  const both = { files: [], words: ["export", "button", "safari"], score: 5 };
  const answer = (rows, more = {}) => sameTasksAnswer({ rows, unread: [], azure: false, ...more }, { now: NOW });
  const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").trim();
  const rows = [
    { ref: "github:acme/web#498", item: "github:acme/web#498", title: "Export <b>makes</b> two files", state: "fixed", at: NOW - 18 * DAY, pr: 503, both, known: true },
    { ref: "github:acme/web#528", item: "github:acme/web#528", title: "Show progress", state: "open", lane: "work", both: { files: ["src/export/ExportButton.tsx"], words: ["export"], score: 4 }, known: true },
    { ref: "github:acme/web#77", item: "github:acme/web#77", title: "Export twice", state: "not-planned", at: NOW - 90 * DAY, by: "mona", why: "Nobody asked for it.", both },
  ];
  const got = answer(rows);
  assert.deepEqual([got.refs, got.open], [rows.map((r) => r.ref), ["github:acme/web#528"]]);
  const said = plain(got.html);
  for (const part of ["web#498, fixed 18 days ago in pull request #503. Both say export, button and safari.", "web#528, open, and pi works on it. Both name src/export/ExportButton.tsx.", "web#77, closed as not planned by mona 3 months ago: “Nobody asked for it”. Both say"]) assert.ok(said.includes(part), `${part}\n${said}`);
  assert.ok(got.html.includes("Export &lt;b&gt;makes&lt;/b&gt; two files"));
  assert.equal(got.html.match(/form="wn-add" name="ref" value="github:acme\/web#528"/g)?.length, 1, "words are added to the open one alone");
  assert.equal(said.split(SAME_TASK_WORDS.open).length - 1, 1, "a closed one with no change is opened");
  assert.deepEqual(JSON.parse(/data-nt-back="([^"]*)"/.exec(got.html)[1].replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">")), { ref: "github:acme/web#498", title: "Export <b>makes</b> two files", at: NOW - 18 * DAY, pr: 503 }, "and one that was fixed can have come back");
  assert.equal(got.html.split("data-nt-back=").length - 1, 1);
  assert.match(got.html, /href="\/tasks\/github%3Aacme%2Fweb%23498"/, "one that is known here opens here");
  assert.match(got.html, /<a[^>]*href="https:\/\/github\.com\/acme\/web\/issues\/77"/, "and one that is not on its forge");
  // One of a folder has no forge: it is opened, never commented on.
  const local = answer([{ ref: "local:web#4", item: "local:web#4", title: "Shrink the images", state: "open", both, known: true }]);
  assert.ok(!local.html.includes("wn-add") && plain(local.html).includes("web-4, open. Both say"));
  assert.deepEqual([sameTasksAnswer(null, { now: NOW }), answer([])], Array(2).fill({ html: "", refs: [], open: [] }), "it never says that it looked");
  // A forge that was not asked: said, with what was found and without.
  const away = { unread: [{ member: "github:acme/web", why: "no-host" }, { member: "gitlab:acme/api", why: "no-answer" }] };
  assert.equal(plain(answer([], away).html), "GitHub and GitLab could not be asked, so only the tasks of the last 35 days were looked through.");
  assert.ok(plain(answer(rows, away).html).endsWith("so only the tasks of the last 35 days were looked through."));
  assert.equal(answer([], { unread: [{ member: "github:acme/web", why: "rate" }] }).html, "", "asked enough for now is no fault to read of");
  assert.equal(answer([], { azure: true }).html, "");
  assert.ok(plain(answer(rows, { azure: true }).html).includes("Azure DevOps is not asked yet"));
  assert.equal(plain(answer([], { unread: [{ member: "github:acme/web", why: "low" }] }).html), "GitHub takes few more questions this hour and was not asked, so only the tasks of the last 35 days were looked through.");
  assert.ok(plain(answer(rows, { left: 3 }).html).endsWith("3 repositories of this project were not asked, since 5 are at once: there only the tasks of the last 35 days were looked through."));
  assert.equal(answer([], { left: 3 }).html, "");
  assert.ok(plain(answer([{ ...rows[1], both: { files: [], words: [], title: true, score: 100 } }]).html).includes("and pi works on it. It has the same title."));
  // On a page that says much already it is one line, which holds the same.
  const short = (list, more = {}) => sameTasksAnswer({ rows: list, unread: [], azure: false, ...more }, { now: NOW, short: true });
  const [line, whole] = [short(rows, away), answer(rows, away)];
  assert.match(line.html, /^<section[^>]*id="p-wntc-same"[^>]*><details class="wf-fold"><summary>[^]*<b>Looks like one you have<\/b><span>3 tasks<\/span><\/summary>/);
  assert.deepEqual([line.refs, line.open, line.html.match(/<ul[^]*<\/p>/)[0]], [whole.refs, whole.open, whole.html.match(/<ul[^]*<\/p>/)[0]]);
  assert.ok(line.html.includes("data-nt-not") && short(rows.slice(0, 1)).html.includes("<span>1 task</span>"));
  assert.match(plain(short([], away).html), /^Not every task was looked through GitHub and GitLab could not be asked/);
  assert.equal(short([]).html, "");
});

test("It came back says what was tried, oldest first, and what pi gets now, by how often it came back", () => {
  const plain = (html) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replaceAll("&#39;", "'").replace(/ ([.,:])/g, "$1").trim();
  const A = { ref: "github:acme/web#441", title: "Two <i>downloads</i>", at: Date.UTC(2026, 9, 3), pr: 447, change: "the button waits 1 second" };
  const B = { ref: "github:acme/web#498", title: "Export makes two files", at: Date.UTC(2026, 10, 16), pr: 503 };
  const one = backAnswer([A], { now: NOW }), two = backAnswer([A, B], { now: NOW });
  assert.deepEqual([one.refs, one.open, one.back], [[], [], true]);
  assert.ok(one.html.includes("Two &lt;i&gt;downloads&lt;/i&gt;"), "a title is text");
  assert.equal(plain(two.html), "It came back What was tried 3 Oct web#441: Two &lt;i&gt;downloads&lt;/i&gt; Fixed in #447: the button waits 1 second. 16 Nov web#498: Export makes two files Fixed in #503. Today ? You see it again What pi gets now Came back twice since 3 Oct so pi looks for the cause first Both old tasks and their pull requests as links in the new one One more line under Done when a test fails without the fix Use this Make it without");
  assert.match(plain(one.html), /Came back once since 3 Oct so pi reads first what was changed then The old task and its pull request as links/);
  // Of GitLab by its own mark, one that no pull request is known of, one of a folder, and one whose day nobody knows.
  const more = plain(backAnswer([{ ref: "local:web#4", title: "Shrink the images", at: null }, { ref: "gitlab:acme/api#9", title: "Slow", at: B.at, pr: 12, change: "Cache it." }, { ref: "github:acme/web#7", title: "Again", at: B.at }], { now: NOW }).html);
  for (const part of ["web-4: Shrink the images Applied to the folder.", "Fixed in !12: Cache it.", "web#7: Again Closed by a change.", "Came back 3 times so pi looks", "All 3 old tasks and a pull request"]) assert.ok(more.includes(part), `${part}\n${more}`);
  const used = backAnswer([A, B], { used: true, now: NOW });
  assert.equal(plain(used.html), "It came back Export makes two files Came back twice since 3 Oct. Both old tasks go along, and pi looks for the cause first. Make it without Done when got one line more: a test fails without the fix.");
  assert.match(plain(backAnswer([A], { used: true, now: NOW }).html), /The old task goes along, and pi reads what was changed first/);
  // Where the page says much already, only the one that goes along is a line, and its way back is in it. What was tried stands whole: the person opened it.
  assert.match(backAnswer([A, B], { used: true, short: true, now: NOW }).html, /<details class="wf-fold"><summary data-nt-head>[^]*<b>It came back<\/b><span>goes along<\/span><\/summary>[^]*data-nt-back-off/);
  assert.equal(backAnswer([A, B], { short: true, now: NOW }).html, two.html);
});

test("what one came from itself is read here and never taken from the page, for a task of this project alone", async () => {
  const kept = new Map([[cameBackKey("github:acme/web#498"), JSON.stringify({ v: 1, tried: [{ ref: "github:acme/Web#441", title: "Two downloads", at: 5, pr: 447 }] })]]);
  const redis = { get: async (key) => kept.get(key) ?? null, set: async (key, value) => void kept.set(key, value) };
  const service = makeSameTaskService({ redis, folderTasks: null, asks: quiet, envOf: () => ({ GITHUB_TOKEN: "hunter2hunter2" }) });
  const one = { ref: "github:ACME/web#498", title: "Export makes hunter2hunter2", at: 9, pr: 503 };
  const { tried } = await service.cameBack(PROJECT, one);
  assert.deepEqual(tried.map((t) => [t.ref, t.pr]), [["github:acme/Web#441", 447], ["github:acme/Web#498", 503]], "in the project's own spelling");
  assert.ok(!JSON.stringify(tried).includes("hunter2"));
  assert.equal(await service.noteCameBack("local:web#5", tried), "ok");
  assert.deepEqual((await service.cameBack(PROJECT, { ref: "local:web#5", title: "Export", at: 11 })).tried.map((t) => t.ref), ["github:acme/Web#441", "github:acme/Web#498", "local:web#5"], "a folder's task counts as any other");
  for (const no of [{ ...one, ref: "github:other/x#1" }, { ...one, ref: "local:api#1" }, { ...one, title: "" }, null, "x"]) assert.equal(await service.cameBack(PROJECT, no), null, JSON.stringify(no));
  const away = makeSameTaskService({ redis: { get: async () => { throw Object.assign(new Error("away"), { code: "ECONNREFUSED" }); } }, folderTasks: null, asks: quiet });
  assert.deepEqual(await away.cameBack(PROJECT, one), { error: "ECONNREFUSED" });
  // What a page asks of it is held to closed fields too.
  assert.deepEqual(sameQuestionOf({ project: "web", back: { ...one, more: 1 }, used: true }), { project: "web", repository: undefined, title: "", body: "", not: [], forge: false, short: false, back: one, used: true });
  for (const bad of [{ back: { ...one, pr: "5" } }, { back: "x" }, { back: one, used: "yes" }]) assert.match(sameQuestionOf({ project: "web", ...bad }).refusal, /^back names one task/);
});

test("the pull request of one that is known here is named by its title too, where that is kept", async () => {
  const redis = store([EXPORT, BUSY, ...OTHERS]);
  const service = makeSameTaskService({ redis, folderTasks: null, asks: quiet });
  const [fixed, open] = (await service.look(ASKED)).rows;
  assert.deepEqual([fixed.pr, fixed.change, open.change], [503, "Export button makes one file in Safari", undefined]);
});

test("a page's question is held to its closed fields, and a form's names to the project's own issues", async () => {
  const ok = { project: "web", repository: "github:acme/web", title: "Export", body: "x".repeat(20_000), not: ["github:acme/web#1", "local:web#2"], forge: true };
  assert.deepEqual([sameQuestionOf(ok).body.length, sameQuestionOf(ok).forge, sameQuestionOf({ project: "web" })], [16_384, true, { project: "web", repository: undefined, title: "", body: "", not: [], forge: false, short: false }]);
  for (const bad of [null, [], "x", {}, { ...ok, more: 1 }, { ...ok, title: 5 }, { ...ok, forge: "yes" }, { ...ok, short: 1 }, { ...ok, not: ["../etc"] }, { ...ok, not: Array(21).fill("github:acme/web#1") }, { ...ok, repository: 4 }]) assert.match(sameQuestionOf(bad).refusal ?? "", /Nothing was looked for$/, JSON.stringify(bad)?.slice(0, 80));
  assert.deepEqual(memberIssueOf("GitHub:acme/web#528", PROJECT), { member: "github:acme/Web", ref: "github:acme/Web#528", item: "github:acme/web#528" });
  // A work item of Azure DevOps is its project's there, and kept here by the repository it was made for.
  assert.deepEqual(memberIssueOf("azure:shop/Web#12", { id: "shop", members: ["azure:Shop/web"] }), { member: "azure:Shop/web", ref: "azure:Shop#12", item: "azure:shop/web#12" });
  for (const no of ["github:acme/other#1", "/srv/site#1", "github:acme/Web", "github:acme/Web#0", 5, undefined]) assert.equal(memberIssueOf(no, PROJECT), null, String(no));
  // What Create task's preview says of them: the open ones of this project, by their title as it is kept here.
  const service = makeSameTaskService({ redis: store([EXPORT, BUSY]), folderTasks: null, asks: quiet });
  const lines = (refs) => nearlySameLines(refs, PROJECT, { a: { sameTasks: service } });
  assert.deepEqual(await lines(["github:acme/Web#528", "github:acme/Web#498", "github:other/x#1", "gitlab:acme/api#9"]), [`Nearly the same and open: Web#528, ${BUSY[1]}; api#9`], "a closed one and another project's are left out");
  assert.deepEqual([await lines([]), await lines(undefined), await lines("x")], [[], [], []]);
});
