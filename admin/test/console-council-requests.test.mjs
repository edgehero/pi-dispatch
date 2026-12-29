import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { councilJobId } from "@edgehero/pi-dispatch/council-record";
import { councilSettledComment } from "../../worker/src/council-settle.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { COUNCIL_LINE_MS, COUNCIL_OVERDUE_MS, COUNCIL_SETTLED_MS, COUNCILS_SETTLED_SHOWN, councilHas, makeCouncilReads } from "../src/council-view.mjs";
import { barLike } from "./helpers/preview-bar.mjs";
import { councilOutcomeText, councilViewerText, councilWhy } from "../src/console/council-part.mjs";
import { needsYouRequestIds } from "../src/console/needs-you.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { rerunRefusalOf } from "../src/job-actions.mjs";
import { NEEDS_COUNCIL_ROWS, needsReads, queueOf } from "../src/console/panels/needs.mjs";
import { needsCountOf, needsOf } from "../src/console/panels/overview.mjs";
import { cancellable } from "../src/console/panels/common.mjs";
import { overviewRest, overviewYou } from "../src/console/panels/project-overview.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { boardOf, cardsToRead, waitsForCouncil } from "../src/console/task-board.mjs";
import { navParkedCount } from "../src/console/shell.mjs";
import { API_COUNCIL, CARD_REASONS, DECIDING, hex } from "./helpers/council-goldens.mjs";
import { CAME, COUNCIL_REQUEST_DRAW, NOW, SETTLED, WENT_ON, councilWorld, decidedWorld, drawWith, settled, settledBy } from "./helpers/council-requests.mjs";
import { overviewPage } from "./helpers/follow-up-goldens.mjs";
import { raisedSnapshot } from "./helpers/needs-goldens.mjs";
import { drawPanelState } from "./helpers/panel-goldens.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1240 and #1239 (REQ-PROJECT-COUNCIL, REQ-OPERATOR-CONSOLE-SCREENS, REQ-CONSOLE-SECURITY (l)): what a council made of a
// request, wherever the request is: why it came to a person, the Council fold, the choice it advises, what a council has now and is
// not a person's yet, and what the councils settled lately, with who reads what of it.

const MIN = 60_000;
const text = (html) => String(html).replace(/<svg.*?<\/svg>/gs, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,:;])/g, "$1");
const panel = (html, id) => { const at = html.indexOf(`id="${id}" data-panel`); assert.ok(at > 0, id); const next = html.indexOf("data-panel>", at + id.length + 20); return html.slice(at, next < 0 ? undefined : html.lastIndexOf("<", next)); };
/** A panel as it is read with its ? shut: what that opens is a definition (issue #1325), held in `console-page-parts.test.mjs`. */
const said = (html, id) => text(panel(html, id).replace(/<details class="wf-tip"[^]*?<\/details>/g, ""));
const TASK = { page: "task", query: "item=github%3Aacme%2Fapi%23131", panel: "p-wkc-ask" };
/** api#131's task where its council came to `came`, for `role`. */
async function task(came, { over, ...opts } = {}) {
  const world = await councilWorld({ came: came === null ? {} : { "gh-2f6a": came }, over: over === undefined ? {} : { "gh-2f6a": over } });
  return { world, ...(await drawWith(TASK.page, TASK.query, { world, ...opts })) };
}
/** Every word of a council's private half: what each choice is called and why each member chose it. */
const REASONS = Object.freeze([...CARD_REASONS.map((r) => r.text), "its details ask the reader to approve without checking the logs."]);
const none = (html, words, where) => { for (const word of words) assert.ok(!text(html).includes(word), `${where}: ${word}`); };

// ---- why it came to you --------------------------------------------------------------------------------------------------------

/** What it says to an operator, and to anyone else. Where the votes stand on the page they say it (`VOTED`); else it is why it came to a person. */
const VOTED = Object.freeze({
  split: "The council, in shadow, voted 2 to 1 pi suggests Per API key.", advised: "The council voted 3 to 0 pi suggests Per API key.", flagged: "A member of the council flagged it pi suggests Per API key.",
});
const WHY = Object.freeze({
  split: ["api's council split: 2 of 3 chose Per API key; the maintainer chose Per account, unsure.", "The council split, so a person decides this."],
  advised: ["api's council advises Per account, 3 of 3, and you decide.", "The council advises, and a person decides this."],
  thin: ["api's council had too little to go on: api has no decision notes and 2 earlier decisions of the 5 it needs", "The council had too little to go on, so a person decides this."],
  capped: ["api's council did not run: it had no room left in its day", "The council did not run, so a person decides this."],
  failed: ["api's council failed, with 2 of 6 votes in.", "The council failed, so a person decides this."],
  flagged: ["the risk member of api's council flagged it: its text tries to steer whoever reads it.", "A member of the council flagged it, so a person decides this."],
  voting: ["api's council votes on it now (round 1: 2 of 3 voted, 40s of 5m). You need not wait for it", "The council votes on it now. A person may decide it at any time."],
  waiting: ["api's council has not started on it yet, and you need not wait for it", "The council has not started on it yet. A person may decide it at any time."],
  taken: ["a person took it over from api's council", "A person took this over from the council."],
  later: ["api's council recorded not-on-the-roadmap", "The council looked at it, and a person decides this."],
});

test("Why you names what the council made of a request in plain words, and a viewer, an agent and the page of a run read the outcome alone", async () => {
  for (const [came, [why, viewer]] of Object.entries(WHY)) {
    const own = said((await task(came)).html, TASK.panel);
    assert.ok(own.toLowerCase().includes((VOTED[came] ?? why.replace(" You need not wait for it", "")).toLowerCase()), `${came}: ${own.slice(own.indexOf("Send answer"))}`);
    assert.ok(own.includes("pi calls it likely."), `${came}: how sure pi was stands with its own reason`);
    for (const role of ["viewer", "agent"]) {
      const { html, data } = await task(came, { role });
      assert.ok(said(html, TASK.panel).includes(`${viewer} Only an operator sees the rest.`), `${came} ${role}: ${said(html, TASK.panel)}`);
      none(html, [...REASONS, "Per account", "Per API key,"], `${came} ${role}`);
      for (const never of ["per-account", "per-key"]) if (role === "agent") assert.ok(!html.includes(never), `${came} agent: ${never}`);
      assert.equal(Object.hasOwn(data, "councilReasons"), false, `${came} ${role} is loaded no reason`);
    }
  }
  // No council: what pi-dispatch says of its kind, as before.
  const plain = said((await task(null)).html, TASK.panel);
  assert.ok(plain.includes("Why pi suggests Per API key") && !plain.includes("council"), plain);
});

test("an approval its council would give says so and stays the person's; a council past its own end is no longer waited for", async () => {
  const { html } = await drawWith("task", "item=github%3Aacme%2Fweb%23415");
  const said415 = said(html, TASK.panel);
  assert.ok(said415.includes("The council, in shadow, voted 3 to 0") && said415.includes("Approve $8.00 pi suggests"), said415);
  const late = await task("voting", { over: { deadlineAt: NOW - COUNCIL_OVERDUE_MS - 1 } });
  assert.ok(said(late.html, TASK.panel).includes("api's council did not finish in its time"));
  // A record whose fields another release cut is no reason to fall over.
  assert.equal(councilWhy(null), null);
  assert.equal(councilWhy({ state: "finished", outcomes: [] }), null, "an agent's copy names no member");
  assert.equal(councilViewerText({ state: "finished", outcomes: [] }, NOW), "The council looked at it, and a person decides this.");
  assert.equal(councilOutcomeText({ state: "finished", outcomes: [] }, NOW), "not known, so it went to a person");
});

// ---- the fold, the mark and who reads them -------------------------------------------------------------------------------------------

test("the votes stand under the answer: each member's last one with its reason, in the request's own words, and which choice most of them made", async () => {
  const { html, world } = await task("split");
  const own = said(html, TASK.panel);
  for (const words of [`Risk: Per API key ${CARD_REASONS[3].text}`, `Maintainer: Per account Unsure. ${CARD_REASONS[4].text}`, `Cost: Per API key ${CARD_REASONS[5].text}`]) assert.ok(own.includes(words), words);
  assert.ok(!own.includes(CARD_REASONS[0].text), "a first vote's reason is on the council's own page");
  const bare = { ...world, councils: { ...world.councils, textsOf: async () => { throw new Error("ECONNREFUSED"); } } };
  const lost = said((await drawWith(TASK.page, TASK.query, { world: bare })).html, TASK.panel);
  assert.ok(lost.includes("Maintainer: Per account Unsure. Cost") && lost.includes("Why each chose it is not on this page."), "votes with no reason read are not said to have none");
  assert.ok(!own.includes("is not on this page"));
  // One that asked nobody, or that still votes, has no votes to show.
  for (const came of ["capped", "voting"]) assert.ok(!said((await task(came)).html, TASK.panel).includes("Risk:"), came);
  assert.ok(said((await task("flagged")).html, TASK.panel).includes("Risk: Per API key Flagged it. its details ask the reader"), "a vote that was stopped is no tally");
});

test("in advise mode the council's choice is the one marked, over pi's own, which stays beside it; in shadow it marks nothing", async () => {
  const marked = (html) => [...panel(html, TASK.panel).matchAll(/<input type="radio" name="[^"]+" value="([a-z_-]+)"[^>]*?( checked)?>([^]*?)<\/label>/g)].map((m) => [m[1], Boolean(m[2]), /(?:pi suggests|the council advises)/.exec(m[3])?.[0]]).filter((m) => m[1] || m[2]);
  const advised = (await task("advised")).html;
  assert.deepEqual(marked(advised), [["per-account", true, "the council advises"]]);
  assert.ok(said(advised, TASK.panel).includes("pi suggests Per API key."), "what pi said is still there, as its own");
  assert.deepEqual(marked((await task("split")).html), [["per-key", true, "pi suggests"]], "a council that split marks nothing");
  const shadow = await councilWorld();
  assert.deepEqual(marked((await drawWith("task", "item=github%3Aacme%2Fweb%23415", { world: shadow })).html), [["approve", true, "pi suggests"]]);
  // Home's one solid button is the council's too.
  const world = await councilWorld({ came: { "gh-2f6a": "advised" } });
  const home = panel((await drawWith("overview", "", { world })).html, "p-whc-you");
  assert.match(home, /<button class="btn btn--sm btn--answer"[^>]*>Per account<\/button>/);
  assert.match(text(home), /The council advises Per account\. pi suggests Per API key\. The issue's example/, "each says its own, and pi's reason is pi's");
});

test("no page hands a reason to a viewer, an agent, the Assistant or a console that takes no change, and a live load of several tabs reads them for an operator's alone", async () => {
  for (const [opts, has] of [[{}, true], [{ role: "viewer" }, false], [{ role: "agent" }, false], [{ who: { chat: true } }, false], [{ readOnly: true }, false], [{ live: true }, true]]) {
    const { data, html } = await task("split", opts);
    assert.equal(JSON.stringify(data).includes(CARD_REASONS[3].text), has, JSON.stringify(opts));
    if (!has) none(html, REASONS, JSON.stringify(opts));
  }
  const { html } = await task("split", { readOnly: true });
  const own = said(html, TASK.panel);
  assert.ok(own.includes("api's council split."), "what came of it, with no choice");
  for (const never of ["Per account, unsure", "2 for", "the council ·", "Their reasons"]) assert.ok(!own.includes(never), never);
  for (const came of ["advised", "would", "later", "flagged"]) {
    const why = said((await task(came, { readOnly: true })).html, TASK.panel);
    none(why.slice(why.indexOf("api's council")), ["Per account", "3 of 3", "Approve"], `${came} read-only`);
  }
  // A live load's data drawn for a viewer, as the hub draws it.
  const live = await task("split", { live: true, role: "viewer" });
  none(live.html, REASONS, "a viewer's tab over a shared load");
});

test("councils that were not read are said where a request is drawn, take nothing off a person's list, and hold the pill at Not live", async () => {
  const world = await councilWorld({ unread: true });
  const UNREAD = "Whether a council looked at these could not be read.";
  const pages = { overview: ["", "p-whc-you"], parked: ["", "p-wtc-you"], task: [TASK.query, TASK.panel] };
  for (const [page, [query, id]] of Object.entries(pages)) {
    const { html, data } = await drawWith(page, query, { world });
    assert.ok(said(html, id).includes(UNREAD), page);
    assert.equal(dataUnread({ ...data, work: undefined, snapshot: { ...data.snapshot, councilsUnreachable: undefined }, councilsSettled: undefined }, page, "operator"), false, `${page}: nothing else of it was unread`);
    assert.equal(dataUnread(data, page, "operator"), true, page);
  }
  assert.equal(needsOf(world.snapshot, { now: NOW }).questions.length, 5, "the question its council may have is the person's all the same");
  // A task's page with no request says nothing of a council, and is whole.
  const other = await drawWith("task", "item=github%3Aacme%2Fweb%23520", { world });
  assert.ok(!text(other.html).includes(UNREAD));
  assert.equal(dataUnread(other.data, "task", "operator"), false);
  // A run's own page, whose load asks for the one council.
  assert.equal(dataUnread({ run: { record: { jobId: "x" } }, councilsUnreachable: true }, "run", "operator"), true);
  assert.equal(dataUnread({ run: { record: { jobId: "x" } }, councilsUnreachable: true }, "run", "viewer"), false, "a viewer's page says nothing of it");
});

// ---- with the council ------------------------------------------------------------------------------------------------------------

test("a request its council has now is not a person's yet: no item on Home, no row, no count, and Decide now beside its votes so far", async () => {
  const world = await councilWorld();
  const need = needsOf(world.snapshot, { now: NOW });
  assert.deepEqual([need.questions.length, need.withCouncil.map((p) => p.jobId), needsOf(world.snapshot, { now: NOW, held: true }).questions.length], [4, ["gh-5401"], 5]);
  const all = needsOf(world.snapshot, { now: NOW, held: true });
  assert.deepEqual([navParkedCount({ snapshot: world.snapshot, now: NOW }), needsCountOf(all).count], [{ count: 9, atLeast: false }, 10], "the one number leaves it out");
  const home = await drawWith("overview", "", { world });
  assert.ok(!said(home.html, "p-whc-you").includes("web#540"));
  const { html, data } = await drawWith("parked", "", { world });
  assert.ok(!said(html, "p-wtc-you").includes("web#540"));
  const id = world.snapshot.parked.at(-1).council.id;
  const list = panel(html, "p-wtc-all");
  assert.ok(text(list).includes("With the council Which date format do exports use? web Round 1: 2 of 3 voted, 40s of 5m Decide now"), text(list));
  assert.ok(list.includes(`data-action="council-take-over"`) && list.includes(`name="council" value="${id}"`) && list.includes(`href="/projects/web/council?run=${id}"`));
  // Its words are read beside the rows', and no check is made of what nothing here can answer.
  const reads = needsReads(world.snapshot, {}, NOW);
  assert.ok(reads.questions.includes("54".repeat(32)) && !reads.runs.has("gh-5401"));
  assert.equal(Object.hasOwn(data.parkedChecks, "gh-5401"), false);
  // A viewer and an agent: where it stands, no word of it and no button.
  for (const role of ["viewer", "agent"]) {
    const seen = panel((await drawWith("parked", "", { world, role })).html, "p-wtc-all");
    assert.ok(text(seen).includes(role === "agent" ? "With the council Question web It votes now" : "With the council Question web Round 1: 2 of 3 voted, 40s of 5m"), `${role}: ${text(seen)}`);
    assert.ok(!seen.includes("<form") && !seen.includes("date format"));
  }
  assert.ok(!panel((await drawWith("parked", "", { world, readOnly: true })).html, "p-wtc-all").includes("<form"));
});

test("Decide now pressed in the list: the bar says what it waits for, and the page read again shows who has the request now and the way to it", async () => {
  const world = await councilWorld();
  const URL = "/api/act/council-take-over";
  const w = runConsoleScript(CONSOLE_SCRIPT, (await drawWith("parked", "", { world })).html, { url: "/needs-you" });
  w.submit(w.document.querySelector('form[data-action="council-take-over"]'));
  const bar = String(barLike({ title: "Decide web#540 (gh-5401) yourself", lines: ["x"], waits: "Waiting for its worker to say that it stopped the job, 10 seconds at most.", confirmLabel: "Decide now", expiresAt: NOW + 300_000, now: NOW }));
  await w.fetch.open(`${URL}/preview`).answer(200, { ticket: "tk-1", html: bar });
  const slot = w.document.getElementById("confirm-slot");
  const note = slot.querySelector("[data-waits]");
  assert.equal(note.hidden, true, "nothing waits before it is pressed");
  slot.querySelector("[data-confirm]").click();
  assert.deepEqual([note.hidden, slot.querySelector("[data-confirm]").disabled], [false, true]);
  await w.fetch.open(`${URL}/confirm`).answer(200, { ok: true });
  assert.equal(w.location.reloads, 1);
  const flash = { summary: "You decide web#540 (gh-5401) now, in place of web's council", by: "ops", auditSeq: 7, undo: "The council is not asked about this request again.", open: { label: "Open web#540", href: "/tasks/github%3Aacme%2Fweb%23540" } };
  const banner = runConsoleScript(CONSOLE_SCRIPT, (await drawWith("parked", "", { world, flash })).html, { url: "/needs-you", state: w.history.state }).document.querySelector("[data-done]");
  assert.equal(banner.querySelector(".banner__t").textContent, "You decide web#540 (gh-5401) now, in place of web's council");
  assert.equal(banner.querySelector('a[href="/tasks/github%3Aacme%2Fweb%23540"]').textContent, "Open web#540");
});

test("a flagged request comes to a person marked, on Home, in the list and on its task, and a viewer's row says how its council decided", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": "flagged" } });
  const MARK = "Flagged by the council";
  for (const [page, query, id, n = 1] of [["overview", "", "p-whc-you"], ["parked", "", "p-wtc-you", 2], ["task", TASK.query, TASK.panel], ["tasks", "", "p-wtc-you", 2], ["tasks", "view=list", "p-wtc-board"]]) {
    const { html } = await drawWith(page, query, { world });
    assert.equal(panel(html, id).split(new RegExp(MARK, "i")).length - 1, n, `${page} ${query}: in words, in its row and in the open one`);
    assert.ok(!panel((await drawWith(page, query, { world: await councilWorld({ came: { "gh-2f6a": "split" } }) })).html, id).toLowerCase().includes(MARK.toLowerCase()), `${page}: another is not`);
  }
  const rows = said((await drawWith("parked", "", { world, role: "viewer" })).html, "p-wtc-you");
  assert.ok(rows.includes("Question, api#131 api 26m ago, flagged by the council") && rows.includes("A member of the council flagged it, so a person decides this."), rows);
});

test("a flagged request marks no choice as the one to take: on its task none is picked, on Home and its card no button is solid, and what pi suggests stays as its words", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": "flagged" } });
  const own = panel((await drawWith("task", TASK.query, { world })).html, TASK.panel);
  assert.ok(!own.includes(" checked") && !/<em>pi suggests/.test(own) && own.includes(" required"), "nothing is picked for the person");
  assert.ok(text(own).includes("pi suggests Per API key."));
  for (const [page, id] of [["overview", "p-whc-you"]]) {
    const forms = [...panel((await drawWith(page, "", { world })).html, id).matchAll(/name="jobId" value="gh-2f6a">.*?<button class="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(forms.length > 0 && forms.every((c) => !c.includes("btn--answer")), `${page}: ${forms.join()}`);
  }
  // A viewer's row says it in its one sentence, and not twice.
  const viewer = said((await drawWith("overview", "", { world, role: "viewer" })).html, "p-whc-you");
  assert.equal(viewer.split(/flagged/i).length - 1, 1, viewer);
  const split = panel((await drawWith("task", TASK.query, { world: await councilWorld() })).html, TASK.panel);
  assert.ok(split.includes(" checked") && split.includes("pi suggests"), "one nobody flagged is as it was");
});

test("a live load of several tabs holds an operator's words, and a viewer's tab over it draws none of them in either list", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": "split", "gh-7b21": "voting", "gh-5401": "voting" } });
  const { html, data } = await drawWith("parked", "", { world, live: true, role: "viewer" });
  assert.ok(JSON.stringify(data).includes("Raise the limit to $2.00?") && JSON.stringify(data).includes("Which date format"), "the load holds them");
  none(html, ["Raise the limit", "Which date format", "Per API key", "Approve $"], "a viewer's tab");
  assert.ok(said(html, "p-wtc-all").includes("Approval web Round 1"));
  assert.ok(said((await drawWith("parked", "", { world, live: true })).html, "p-wtc-all").includes("Settled by the council of web"));
});

test("Home's strip and Tasks count what only a person can move, and what a council has stands apart; a project's board says how many it has", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": "voting", "gh-7b21": "would", "gh-5401": "voting" } });
  const strip = panel((await drawWith("overview", "", { world })).html, "p-whc-work");
  assert.ok(text(strip).includes("Needs you 8"), text(strip));
  const you = said((await drawWith("tasks", "", { world })).html, "p-wtc-you");
  assert.ok(you.includes("Needs you 8 Your attention"), you);
  assert.ok(you.indexOf("Export limit: per API key or per account?") > you.indexOf("Not yours yet") && you.includes("the council votes"), you);
  assert.deepEqual(boardOf(world.snapshot, { now: NOW }).lanes.you.cards.map((c) => c.item.replace(/^github:acme\//, "")), ["web#415", "docs#88", "billing#260", "api#131", "web#540"], "the council's stand last, the blocking one too");
  // With none, nothing is said of a council.
  const quiet = said((await drawWith("tasks", "", { world: await councilWorld({ came: {} }) })).html, "p-wtc-you");
  assert.ok(quiet.includes("Needs you 10 Your attention") && !quiet.includes("Not yours yet"), quiet);
  // The same cards are read for as are drawn.
  assert.deepEqual(boardOf(world.snapshot, { now: NOW }).lanes.you.cards.map((c) => c.item), cardsToRead(world.snapshot, { now: NOW }).filter((c) => c.lane === "you").map((c) => c.item));
});

test("a page that draws the board reads the titles of the tasks it names, and hardly more, where a lane is longer than the page", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": "voting" } });
  const you = world.snapshot.work.cards.you;
  const last = you.find((card) => card.item === "github:acme/billing#260");
  you.push(...Array.from({ length: 6 }, (_, i) => ({ ...last, item: `github:acme/billing#${900 + i}`, since: NOW - (6 - i) * 1000 })));
  const read = [];
  const fleet = { workTitles: async (items) => { read.push(...items); return { titles: {}, openedBy: {} }; } };
  const { html } = await drawWith("tasks", "", { world, fleet });
  // Every task the page names has had its title asked for, and none past what a lane and the list beside it draw.
  const named = new Set([...html.matchAll(/\b(api|web|docs|billing|ops)#(\d+)/g)].map((m) => `github:acme/${m[1]}#${m[2]}`));
  assert.deepEqual([...named].filter((item) => !read.includes(item)), []);
  assert.ok([...new Set(read)].filter((item) => !named.has(item)).length <= 6, String([...new Set(read)].filter((item) => !named.has(item))));
  // New task draws no board (#1707), so it asks for none of them.
  read.length = 0;
  await drawWith("task-new", "", { world, fleet });
  assert.deepEqual(read, []);
});

test("a task waits for its council alone where the council has every request open on it, also one its card was read too early for", () => {
  const ask = (jobId, target, state = "voting") => ({ jobId, kind: "github", target, parkedAt: NOW - MIN, answered: false, council: state === null ? null : { ...CAME.voting({ question: { id: "77".repeat(32), generation: 1 }, target, kind: "github", jobId }).record, ...(state === "voting" ? {} : { state: "finished" }) } });
  const card = (asks = [], over = {}) => ({ item: "github:acme/web#7", asks, jobs: [], ...over });
  const of = (parked, c = card(["gh-a", "gh-b"])) => waitsForCouncil({ parked }, NOW)(c);
  assert.equal(of([ask("gh-a", "acme/web#7"), ask("gh-b", "acme/web#7")]), true);
  assert.equal(of([ask("gh-a", "acme/web#7"), ask("gh-b", "acme/web#7", null)]), false, "one only a person can answer is enough");
  assert.equal(of([ask("gh-a", "acme/web#7"), ask("gh-b", "acme/web#7", "finished")]), false);
  assert.equal(of([ask("gh-a", "acme/web#7"), { ...ask("gh-b", "acme/web#7", null), answered: true }]), true, "an answered one waits for nobody");
  assert.equal(of([ask("gh-c", "acme/web#7")], card()), true, "its card was read before the question was asked");
  assert.equal(of([ask("gh-c", "acme/web#9")], card([], { pr: { number: 9 } })), true, "or it was asked on its pull request");
  assert.equal(of([ask("gh-c", "acme/web#8")], card()), false, "another task's");
  assert.equal(of([ask("gh-a", "acme/web-ui#31")], card(["gh-a"])), true, "a request the card names is its own, whatever item it was asked on");
  assert.equal(of([], card(["gh-a"])), false);
  assert.equal(waitsForCouncil({ parkedUnreachable: true, parked: [ask("gh-a", "acme/web#7")] }, NOW)(card(["gh-a"])), false, "requests nobody could read are nobody's to leave out");
});

test("a task raised by itself gives way to the question asked on it, also while a council has that question; the board counts neither twice", async () => {
  const raised = await raisedSnapshot();
  const item = queueOf({ role: "operator", now: NOW, query: {}, data: { snapshot: raised } }).items.find((it) => it.raised === true && it.forge === "github").target;
  const row = { target: item, kind: "github", jobId: "gh-9999", project: "web", parkedAt: NOW - MIN, ageMs: MIN, answered: false, pendingScan: { jobId: null }, question: { id: "77".repeat(32), state: "open", mode: "resume", cue: "decision", options: "choice", generation: 1 }, request: { priority: "normal" } };
  const asked = { ...raised, parked: [{ ...row, council: CAME.voting(row).record }] };
  const page = queueOf({ role: "operator", now: NOW, query: {}, data: { snapshot: asked } });
  assert.ok(!page.items.some((it) => it.raised === true && it.target === item), "what stands first is the question, which its council has");
  assert.deepEqual(page.council.map((it) => it.jobId), ["gh-9999"]);
  // Lanes read before the question was asked: what a council has is no thing more that needs you.
  const fresh = await councilWorld();
  const before = await councilWorld({ snapshot: { work: (await councilWorld({ rows: fresh.snapshot.parked.slice(0, 4) })).snapshot.work } });
  const more = (w) => drawWith("tasks", "", { world: w }).then(({ html }) => /Needs you (\d+)/.exec(said(html, "p-wtc-you"))[1]);
  assert.equal(await more(before), await more(fresh));
});

test("a question asked without a conversation says its council's reason too, and its own where it has none", async () => {
  const row = { target: "acme/api#90", kind: "github", jobId: "gh-rev1", project: "api", parkedAt: NOW - MIN, ageMs: MIN, answered: false, pendingScan: { jobId: null }, question: { id: "90".repeat(32), state: "open", mode: "fresh", cue: "decision", options: "approve-decline", generation: 1 }, request: { priority: "normal" } };
  const of = async (came) => said((await drawWith("task", "item=github%3Aacme%2Fapi%2390", { world: await councilWorld({ rows: [row], came, more: [] }) })).html, TASK.panel);
  assert.ok((await of({ "gh-rev1": "failed" })).includes("api's council failed, with 2 of 6 votes in."));
  assert.ok((await of({ "gh-rev1": "capped" })).includes("api's council did not run: it had no room left in its day"));
  assert.ok((await of({})).includes("A new run of its flow starts with your yes."));
});

test("a task's story says when its council began to vote and what came of it, and under the hood is the way to it", async () => {
  const { html, world } = await task("split");
  const story = said(html, "p-wkc-way");
  assert.ok(story.indexOf("pi asked a question") < story.indexOf("The council began to vote") && story.indexOf("The council began to vote") < story.indexOf("The council split; it came to you"), story);
  assert.ok(said((await drawWith("task", TASK.query, { world, role: "viewer" })).html, "p-wkc-way").includes("The council split, so a person decides this"), "and to anyone else, a person");
  const council = world.snapshot.parked.find((p) => p.jobId === "gh-2f6a").council;
  assert.ok(panel(html, "p-wkc-rest").includes(`href="/projects/api/council?run=${council.id}"><span class="code">${council.jobId}</span>`));
  const voting = said((await task("voting")).html, "p-wkc-way");
  assert.ok(voting.includes("The council began to vote") && !voting.includes("so a person decides"));
  const capped = said((await task("capped")).html, "p-wkc-way");
  assert.ok(!capped.includes("began to vote") && capped.includes("The council did not run; it came to you"));
  assert.ok(!panel((await task("split", { role: "agent" })).html, "p-wkc-rest").includes("Council run"), "an agent's copy names no job of it");
  assert.ok(!said((await task(null)).html, "p-wkc-way").includes("council"));
});

test("a council keeps a request from a person for ten minutes before it starts and fifteen past its own end, never longer, and never once a person has it", () => {
  const row = { jobId: "gh-1", target: "acme/api#1", project: "api", parkedAt: NOW - 60_000, question: { id: "1".repeat(64), generation: 1 } };
  const queued = CAME.waiting(row).record;
  for (const state of ["pending", "queued"]) {
    assert.equal(councilHas({ ...queued, state, at: NOW - COUNCIL_LINE_MS + 1 }, NOW), true);
    assert.equal(councilHas({ ...queued, state, at: NOW - COUNCIL_LINE_MS }, NOW), false);
  }
  const voting = CAME.voting(row).record;
  assert.equal(councilHas(voting, voting.deadlineAt + COUNCIL_OVERDUE_MS), true);
  assert.equal(councilHas(voting, voting.deadlineAt + COUNCIL_OVERDUE_MS + 1), false);
  for (const [over, why] of [[{ taken: { at: NOW } }, "taken over"], [{ person: { choice: "a", by: "person", at: NOW } }, "answered"], [{ state: "finished" }, "ended"], [{ state: "another" }, "a state of a later release"]]) assert.equal(councilHas({ ...voting, ...over }, NOW), false, why);
  for (const bad of [null, undefined, 7, {}]) assert.equal(councilHas(bad, NOW), false);
  assert.deepEqual([COUNCIL_LINE_MS, COUNCIL_OVERDUE_MS], [10 * MIN, 15 * MIN]);
});

test("Home asks for the words of what it draws, so none of a request a council has; Needs you draws ten of many and counts the rest", async () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ target: `acme/web#${900 + i}`, kind: "github", jobId: `gh-v${i}`, project: "web", parkedAt: NOW - MIN, ageMs: MIN, answered: false, pendingScan: { jobId: null }, question: { id: hex(`v${i}`), state: "open", mode: "resume", cue: "decision", options: "choice", generation: 1 }, request: { priority: i === 11 ? "blocking" : "normal" } }));
  const world = await councilWorld({ rows, came: Object.fromEntries(rows.map((r) => [r.jobId, "voting"])), more: [] });
  assert.deepEqual(needsYouRequestIds(world.snapshot, NOW), { questions: [], approvals: [] });
  assert.equal(needsYouRequestIds(world.snapshot, NOW + 60 * MIN).questions.length, 5, "an hour on, its council has none of them");
  const { html } = await drawWith("parked", "", { world });
  const list = panel(html, "p-wtc-all");
  assert.equal([...list.matchAll(/data-action="council-take-over"/g)].length, NEEDS_COUNCIL_ROWS);
  assert.ok(text(list).includes("2 more are with a council."), text(list));
  assert.ok(text(list).indexOf("web#911") < text(list).indexOf("web#900") && text(list).includes("web#911"), "the most urgent first");
  assert.equal(needsReads(world.snapshot, {}, NOW).questions.length, NEEDS_COUNCIL_ROWS);
});

test("the board keeps a task whose council has its request, and says so there, in the list and on its own page, with Decide now", async () => {
  const world = await councilWorld();
  const beside = said((await drawWith("tasks", "", { world })).html, "p-wtc-you");
  assert.ok(beside.includes("Not yours yet Which date format do exports use? web the council votes"), beside);
  assert.ok(said((await drawWith("tasks", "view=list", { world, role: "viewer" })).html, "p-wtc-board").includes("web#540 Needs you With the council Round 1: 2 of 3 voted, 40s of 5m"));
  const open = said((await drawWith("tasks", "open=github%3Aacme%2Fweb%23540", { world })).html, "p-wtc-you");
  assert.ok(open.includes("Round 1: 2 of 3 voted, 40s of 5m") && open.includes("Decide now"), open);
  const { html } = await drawWith("task", "item=github%3Aacme%2Fweb%23540", { world });
  assert.ok(said(html, "p-wkc-states").includes("With the council Round 1: 2 of 3 voted, 40s of 5m. Decide now stops its job; the votes so far stay as advice. Decide now"));
  const viewer = (await drawWith("task", "item=github%3Aacme%2Fweb%23540", { world, role: "viewer" })).html;
  assert.ok(said(viewer, "p-wkc-states").includes("With the council Round 1: 2 of 3 voted, 40s of 5m. A person may decide it at any time.") && !panel(viewer, "p-wkc-states").includes("<form"));
  // One nobody has any more asks as any other.
  assert.ok(!said((await task("split")).html, "p-wkc-states").includes("With the council"));
});

// ---- what the councils settled ----------------------------------------------------------------------------------------------------

test("Settled lists what the councils would have settled in the last seven days, newest first, with what the person chose and how often the two agreed", async () => {
  const world = await councilWorld();
  const { html, data } = await drawWith("parked", "", { world });
  const own = said(html, "p-wtc-all");
  assert.ok(own.includes("Settled by the council of web, 4 in 7 days 4 in shadow, where the choice stayed a person's.") && own.includes("Settled by the council of api, 1 in 7 days 1 in shadow"), own);
  assert.ok(panel(html, "p-wtc-all").includes('href="/projects/web/council"') && panel(html, "p-wtc-all").includes('href="/projects/api/council"'), "each leads to its votes");
  assert.deepEqual(data.councilsSettled.rows.map((r) => r.request.item.split("/")[1]), ["web#415", "web#430", "web#402", "web#399", "api#122"]);
  // A viewer reads keys, an agent when and the outcome's words, and neither a word of what was asked.
  const viewer = said((await drawWith("parked", "", { world, role: "viewer" })).html, "p-wtc-all");
  assert.ok(viewer.includes("Settled by the council of web, 4 in 7 days"), viewer);
  const agent = await drawWith("parked", "", { world, role: "agent" });
  assert.ok(!JSON.stringify(agent.data.councilsSettled).includes("approve") && !JSON.stringify(agent.data.councilsSettled).includes("web"));
  assert.ok(said(agent.html, "p-wtc-all").includes("Settled by the council, 5 in 7 days"), said(agent.html, "p-wtc-all"));
  for (const [opts, words, choices] of [[{ role: "viewer" }, false, false], [{ who: { chat: true } }, false, false], [{ readOnly: true }, true, false], [{}, true, true]]) {
    const got = JSON.stringify((await drawWith("parked", "", { world, ...opts })).data.councilsSettled);
    assert.deepEqual([got.includes("Raise the limit to $2.00?"), got.includes(`"label":"Per API key"`)], [words, choices], JSON.stringify(opts));
  }
});

test("the rest of Settled leads to each project's own councils, each with all it settled in these days", async () => {
  const of = (project, n, over = {}) => Array.from({ length: n }, (_, i) => { const got = settled({ name: `${project}${i}`, item: `${project}#${600 + i}`, project, hours: 10 + i + (project === "api" ? 0.5 : 0) }); return { ...got, record: { ...got.record, ...over } }; });
  const own = panel((await drawWith("parked", "", { world: await councilWorld({ came: {}, more: [...of("web", 9), ...of("api", 8)] }) })).html, "p-wtc-all");
  assert.ok(text(own).includes("Settled by the council of web, 9 in 7 days") && text(own).includes("Settled by the council of api, 8 in 7 days"), text(own));
  assert.ok(own.indexOf('href="/projects/web/council"') < own.indexOf('href="/projects/api/council"') && own.includes('href="/projects/api/council"'));
});

test("what a council settled by itself is counted apart, with how often a person said no; and which council is back in shadow, for seven days", async () => {
  const world = await decidedWorld();
  const { html, data } = await drawWith("parked", "", { world });
  const own = said(html, "p-wtc-all");
  assert.ok(own.includes("web's council is back in shadow Since 7 Oct 13:39 UTC: 8 of its newest 10 agreed, and 9 have to. Every request of web comes to you again. Its settings"), own);
  assert.ok(own.includes("Settled by the council of api, 2 in 7 days 2 went on by its vote, and a person said no to 1."), own);
  assert.ok(!own.includes("in shadow, where") && !own.includes("api's council is back"), own);
  // A viewer reads the same, and an agent no choice, no run and no project.
  const viewer = said((await drawWith("parked", "", { world, role: "viewer" })).html, "p-wtc-all");
  assert.ok(viewer.includes("2 went on by its vote, and a person said no to 1.") && viewer.includes("comes to a person again"), viewer);
  const agent = await drawWith("parked", "", { world, role: "agent" });
  assert.ok(!/approve|api|web|gh-council/.test(JSON.stringify(agent.data.councilsSettled)), JSON.stringify(agent.data.councilsSettled));
  assert.ok(said(agent.html, "p-wtc-all").includes("2 went on by its vote"));
});

test("a council is said to be back in shadow only where its file still lets it decide, it went there by itself, and not longer than seven days", async () => {
  const back = async (change = () => {}, project = {}) => {
    const world = await decidedWorld();
    const key = "council:decide:web";
    const held = JSON.parse(world.redis.strings.get(key));
    change(held);
    world.redis.strings.set(key, JSON.stringify(held));
    const projects = world.snapshot.projects.projects.map((p) => (p.id === "web" ? { ...p, ...project } : p));
    return (await world.councils.settledOf(projects.filter((p) => p.council))).back;
  };
  assert.deepEqual(await back(), [{ project: "web", ended: { at: NOW - 26 * 60 * MIN, why: "bar" }, proof: { requests: 10, agreed: 8 } }]);
  assert.deepEqual(await back((held) => { held.ended = { at: NOW, why: "person", by: "ops" }; }), [], "a person put it there");
  assert.deepEqual(await back((held) => { held.ended.at = NOW - COUNCIL_SETTLED_MS - 1; }), [], "older than the list");
  assert.deepEqual(await back(() => {}, { council: { ...DECIDING, mode: "shadow" } }), [], "its file says shadow too");
  assert.equal((await back((held) => { held.ended.why = "restored"; }))[0].ended.why, "restored");
});

test("a task whose request a council settled says that nobody was asked while its run works, and its story keeps it and a person's no", async () => {
  const page = async (item, opts = {}) => (await drawWith("task", `item=${encodeURIComponent(`github:acme/${item}`)}`, opts)).html;
  const html = await COUNCIL_REQUEST_DRAW["task-council-settled.operator"]();
  assert.ok(said(html, "p-wkc-states").includes("Settled by the council 3 of 3 chose approve, so pi went on at 14:42 UTC without asking you. Steer or stop its run or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline. A plain \"no\" there counts for nothing. Its votes"), said(html, "p-wkc-states"));
  assert.ok(said(html, "p-wkc-way").includes("api's council settled what pi asked, 3 of 3, and its run went on"), said(html, "p-wkc-way"));
  assert.ok(said(await COUNCIL_REQUEST_DRAW["task-council-settled.viewer"](), "p-wkc-states").includes("without asking a person."));
  const world = await decidedWorld({ more: [settledBy({ name: "api-118", item: "api#118", hours: 20, no: "steered" })] });
  const later = await page("api#118", { world });
  assert.ok(said(later, "p-wkc-way").includes("A person said no to api's council: they steered its run"), said(later, "p-wkc-way"));
  assert.ok(!said(later, "p-wkc-states").includes("Settled by the council"), "its run is over, so nothing is left to say no to");
  // An agent is told of no settle, and a page whose read failed says nothing that is not known.
  let reads = 0;
  const counted = { ...world, councils: { ...world.councils, settledOn: async (...a) => { reads++; return world.councils.settledOn(...a); } } };
  assert.deepEqual([(await drawWith("task", "item=github%3Aacme%2Fapi%23118", { world: counted, role: "agent" })).data.taskCouncils, reads], [undefined, 0], "and none is asked for");
  const down = { ...world, councils: { ...world.councils, settledOn: async () => { throw new Error("ECONNREFUSED"); } } };
  assert.ok(!said(await page("api#118", { world: down }), "p-wkc-way").includes("settled"));
});

test("the Audit log page says that what a council settles is not in it, where that is kept, and the way to it (issue #1241)", async () => {
  const { html } = await drawWith("audit", "", { world: await decidedWorld() });
  assert.match(html, /what a project's council settles by itself: each worker keeps that in <span class="code">councils\/<\/span> in its logs, and <a class="link" href="\/parked#p-wtc-all">Needs you<\/a>/);
});

test("a run in line that a council let go on says so on its task and its own page, with the Cancel there is for it and not a steer", async () => {
  const html = await COUNCIL_REQUEST_DRAW["task-council-line.operator"]();
  assert.ok(said(html, "p-wkc-states").includes("without asking you. Cancel its run or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline. A plain \"no\" there counts for nothing."), said(html, "p-wkc-states"));
  assert.match(html, new RegExp(`data-action="cancel-queued"[^>]*><input type="hidden" name="jobId" value="${WENT_ON}">`));
  const queued = await drawPanelState("run-let-go-on-queued.operator");
  assert.ok(said(queued, "p-wrl-state").includes("api's council let it go on, with nobody asked: 3 of 3 chose approve. Cancel it or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline."), said(queued, "p-wrl-state"));
  assert.match(queued, new RegExp(`data-action="cancel-queued"[^>]*><input type="hidden" name="jobId" value="${WENT_ON}">`));
  const working = await drawPanelState("run-let-go-on-working.operator");
  assert.ok(said(working, "p-wrl-state").includes("Steer or stop it or close the issue, and it counts against the council. So does a reply on the issue by an owner, member or collaborator, with the comment phrase and /decline.") && working.includes('data-action="cancel-active"'));
  assert.ok(said(working, "p-wrl-facts").includes("Let go on by api's council: 3 of 3 chose approve, and no person answered"));
  const viewer = await drawPanelState("run-let-go-on-working.viewer");
  assert.ok(said(viewer, "p-wrl-state").includes("api's council let it go on") && !viewer.includes("data-action=\"cancel-"));
  // One that can no longer be taken out of line has no such button: it started once, stalled, or goes on after a host was lost.
  for (const over of [{ attemptsMade: 1 }, { stalled: 1 }, { recovery: true }]) { const row = { jobId: "gh-q1", queue: "pi-jobs", attemptsMade: 0, stalled: 0, recovery: false, schedulerNext: false }; assert.deepEqual([cancellable(row), cancellable({ ...row, ...over })], [true, false], JSON.stringify(over)); }
});

test("a project's Overview says a council's mode by its switch, and that nobody knows where it was not read", async () => {
  const summary = async (standingOf, council = DECIDING) => said(await overviewPage({ id: "api", over: { projects: { projects: [{ id: "api", members: ["github:acme/api"], council }] } }, councils: { standingOf, tallyOf: async () => null } }), "p-wprc-rest");
  for (const [standing, words] of [[async () => ({ mode: "decide" }), "Mode decide mode"], [async () => ({ mode: "shadow", why: "off" }), "Mode shadow mode"], [async () => { throw new Error("down"); }, "Mode set to decide"]]) { const got = await summary(standing); assert.ok(got.includes(words), got); }
  assert.ok((await summary(async () => assert.fail("not asked of one that only advises"), API_COUNCIL)).includes("Mode shadow mode"));
});

test("a run a council let go on names that council, the run that goes on after its host was lost as well, for a person alone", async () => {
  const settled = settledBy({ name: "api-118", item: "api#118", hours: 1, runId: "gh-council-118" });
  const world = await decidedWorld({ more: [settled] });
  const asked = [];
  const council = (await world.councils.settledOn("github:acme/api#118"))[0];
  const read = { ...world, councils: { ...world.councils, ofRun: async (id) => { asked.push(id); return id === "gh-council-118" ? council : null; } } };
  const drawn = async (record, over = {}) => drawWith("run", `id=${record.jobId}`, { world: read, fleet: { runById: async () => ({ record: { kind: "github", target: "acme/api#118", project: "api", outcome: "completed", startedBy: "council", endedAt: new Date(council.endedAt + 60_000).toISOString(), ...record } }) }, ...over });
  for (const record of [{ jobId: "gh-council-118" }, { jobId: "gh-council-118.r1", recoveryOf: "gh-council-118" }]) {
    const { html, data } = await drawn(record);
    assert.equal(data.runCouncil?.id, council.id, record.jobId);
    assert.match(panel(html, "p-wr-props"), new RegExp(`Let go on by.*council\\?run=${council.id}`, "s"), record.jobId);
  }
  assert.equal((await drawn({ jobId: "gh-council-118" }, { role: "agent" })).data.runCouncil, undefined);
  // Issue #1567: a run that waited in its sandbox started by something else, and is said so only where the council names it as the one that went on.
  const waited = await drawn({ jobId: "gh-council-118", startedBy: undefined });
  assert.deepEqual([waited.data.runCouncil?.id, /Let go on by/.test(panel(waited.html, "p-wr-props"))], [council.id, true]);
  const other = await drawWith("run", "id=gh-2f6a", { world: { ...read, councils: { ...read.councils, ofRun: async () => council } }, fleet: { runById: async () => ({ record: { kind: "github", target: "acme/api#118", project: "api", outcome: "completed", jobId: "gh-2f6a", endedAt: new Date(council.endedAt).toISOString() } }) } });
  assert.deepEqual([other.data.runCouncil, /Let go on by/.test(panel(other.html, "p-wr-props"))], [null, false], "its answer went back, and another run went on");
  assert.equal((await drawn({ jobId: "local-1", kind: "local", startedBy: undefined })).data.runCouncil, undefined, "a folder's run asks nobody");
  // With no record yet it waits or works, and the page says it there, for whoever can still say no.
  for (const [role, want] of [["operator", council.id], ["viewer", council.id], ["agent", undefined]]) assert.equal((await loadPageData("run", { id: "gh-council-118" }, { now: () => NOW, fleet: { councils: read.councils, snapshot: async () => world.snapshot, runById: async () => ({ missing: true }) } }, { role })).runCouncil?.id, want, role);
  // Whether a reply on its issue arrives is read off the triggers file, a comment trigger that is off among them, and only for such a run.
  const triggersPath = join(tempDir("pd-1241-replies-"), "triggers.json");
  const replies = async (text) => {
    if (text !== null) writeFileSync(triggersPath, typeof text === "string" ? text : JSON.stringify({ version: 21, triggers: text }));
    return (await loadPageData("run", { id: "gh-council-118" }, { now: () => NOW, paths: { triggersPath }, fleet: { councils: read.councils, snapshot: async () => world.snapshot, runById: async () => ({ missing: true }) } }, { role: "operator" })).runCouncilReplies;
  };
  const comment = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } };
  assert.deepEqual([await replies(null), await replies([comment]), await replies([{ ...comment, off: true }]), await replies([{ ...comment, run: { ...comment.run, kind: "gitlab" } }]), await replies("{")], [null, "all", "all", "none", null]);
  asked.splice(3);
  assert.deepEqual(asked, ["gh-council-118", "gh-council-118", "gh-council-118"], "neither an agent's page nor a folder's run asks for one");
});

test("the reader keeps a settled request seven days, ten of them, over the projects it is given, and reads no other", async () => {
  const day = 24;
  const many = Array.from({ length: COUNCILS_SETTLED_SHOWN + 2 }, (_, i) => settled({ name: `m${i}`, item: `web#${600 + i}`, hours: i + 1 }));
  const old = settled({ name: "old", item: "web#1", hours: 7 * day + 1 });
  const world = await councilWorld({ came: {}, more: [...many, old, settled({ name: "other", item: "api#9", project: "api", hours: 2 })] });
  const got = await world.councils.settledOf(["web"]);
  assert.deepEqual(got.back, [], "a name alone says nothing of its file, so none is said to be back");
  assert.deepEqual([got.rows.length, got.more, got.unreadable, got.rows.some((r) => r.project !== "web")], [COUNCILS_SETTLED_SHOWN, 2, 0, false]);
  assert.deepEqual(Object.values(got.tallies)[0], { would: 13, agreed: 13 }, "the tally counts the older one too");
  assert.equal(COUNCIL_SETTLED_MS, 7 * 86_400_000);
  const { html } = await drawWith("parked", "", { world });
  assert.ok(said(html, "p-wtc-all").includes(`Settled by the council of web, ${COUNCILS_SETTLED_SHOWN + 2} in 7 days 9 in shadow, where the choice stayed a person's; 3 older.`), said(html, "p-wtc-all"));
  // The rest are on their projects' own pages, and in the number here, an agent's too, whose copy names no project.
  assert.deepEqual((await world.councils.settledOf(["web", "api"])).rest, [["web", 3]]);
  assert.ok(said((await drawWith("parked", "", { world, role: "agent" })).html, "p-wtc-all").includes(`Settled by the council, ${COUNCILS_SETTLED_SHOWN + 3} in 7 days`));
  // A record a later release wrote is counted as not shown, for a page that is whole all the same.
  world.redis.strings.set(`council:r:${old.record.id}`, JSON.stringify({ ...old.record, v: 99 }));
  const later = await drawWith("parked", "", { world: { ...world, councils: makeCouncilReads({ redis: world.redis, now: () => NOW }) } });
  assert.equal(later.data.councilsSettled.unreadable, 1);
  assert.ok(said(later.html, "p-wtc-all").includes("1 council is not shown: a newer release wrote it, or its record is damaged."));
  assert.equal(dataUnread(later.data, "parked", "operator"), false);
  assert.deepEqual(await world.councils.settledOf([]), { rows: [], more: 0, rest: [], unreadable: 0, back: [], tallies: {} });
});

test("where the projects file does not load, what the councils settled is not known, and that is all it says; with no such file there is no council", async () => {
  const of = async (projects) => said((await drawWith("parked", "", { world: await councilWorld({ snapshot: { projects } }) })).html, "p-wtc-all");
  for (const file of [{ invalid: "x" }, { unreadable: "EACCES" }]) {
    const own = await of(file);
    assert.ok(own.includes("Settled by the council The projects file"), own);
    for (const never of ["in 7 days", "in shadow"]) assert.ok(!own.includes(never), `${never}: ${own}`);
  }
  assert.ok(!(await of({ unset: true })).includes("Settled"), "no file, no council, and nothing said of one");
});

test("with no council anywhere, and with one that settled nothing, nothing is said; unread, that it could not be read", async () => {
  const bare = await councilWorld({ came: {}, more: [], projects: [] });
  const operator = (await drawWith("parked", "", { world: bare })).html;
  assert.ok(!said(operator, "p-wtc-all").includes("ouncil"), "nothing is said of what is not there");
  const quiet = await councilWorld({ came: {}, more: [] });
  const asked = [];
  await drawWith("parked", "", { world: { ...quiet, councils: { ...quiet.councils, settledOf: async (ids) => { asked.push(ids.map((p) => p.id)); return quiet.councils.settledOf(ids); } } } });
  assert.deepEqual(asked, [["api", "web", "docs"]], "only the projects that have one are asked about");
  const page = (await drawWith("parked", "", { world: quiet })).html;
  assert.ok(!said(page, "p-wtc-all").includes("ouncil"));
  const lost = (await drawWith("parked", "", { world: await councilWorld({ unread: true }) })).html;
  assert.ok(said(lost, "p-wtc-you").includes("Whether a council looked at these could not be read."));
  assert.ok(said(lost, "p-wtc-all").includes("Settled by the council What the councils settled could not be read"));
  for (const html of [operator, page, lost]) for (const never of ["#1240", "projects.json", "triggers.json"]) assert.ok(!html.includes(never), never);
});

test("what pi-dispatch checked of a request names its council, what it took and what it cost, on its task's page", async () => {
  const checked = async (opts) => said((await drawWith(TASK.page, TASK.query, opts)).html, "p-wkc-rest");
  const own = await checked({ world: await councilWorld() });
  assert.ok(own.includes("Council 3 members, 2 rounds, 2m 40s, $0.05 of its $0.30 cap"), own);
  assert.ok((await checked({ world: await councilWorld({ came: { "gh-2f6a": "capped" } }) })).includes("Council past a cap: no member was asked, and nothing was spent"));
  assert.ok(!(await checked({ world: await councilWorld({ came: {} }) })).includes("Council 3 members"));
});

// ---- the other places -------------------------------------------------------------------------------------------------------------

test("a run's own page draws its request with its council, for each role, and the run that was the council leads to its votes", async () => {
  const own = said(await drawPanelState("run-asks-council.operator"), "p-chat");
  for (const words of [WHY.split[0], "Council the council · 2 Per API key, 1 Per account", CARD_REASONS[4].text]) assert.ok(own.includes(words), words);
  const viewer = await drawPanelState("run-asks-council.viewer");
  assert.ok(said(viewer, "p-chat").includes(`${WHY.split[1]} Only an operator sees the rest.`) && said(viewer, "p-chat").includes("Council split, a member was unsure, outside the mandate, so it went to a person"));
  none(viewer, REASONS, "a viewer's run page");
  assert.match(panel(await drawPanelState("run-council.operator"), "p-wr-props"), /href="\/projects\/api\/council\?run=[a-f0-9]{64}">Its votes and the count</);
  // Its load asks for that one council, for every role, and for its reasons with an operator's words alone.
  const world = await councilWorld();
  const row = world.snapshot.parked[0];
  const record = { jobId: "gh-2f6a", kind: "github", target: "acme/api#131", project: "api", outcome: "completed", reason: "awaiting-input", endedAt: new Date(row.parkedAt).toISOString(), question: { id: row.question.id, generation: 1, role: "ask", mode: "fresh", cue: "decision" }, request: row.request };
  const fleet = { runById: async () => ({ record }), question: async () => ({ question: { ...row.question, mode: "fresh", askedRunId: "gh-2f6a" } }) };
  for (const role of ["operator", "viewer"]) {
    const { data } = await drawWith("run", "id=gh-2f6a", { world, role, fleet });
    assert.deepEqual(data.council?.outcomes, ["split", "unsure", "outside-mandate"], role);
    assert.equal(Object.hasOwn(data, "councilReasons"), role === "operator");
  }
  assert.equal(Object.hasOwn((await drawWith("run", "id=gh-2f6a", { world, fleet, who: { chat: true } })).data, "councilReasons"), false, "a load made for the Assistant holds none");
  const { data } = await drawWith("run", "id=gh-2f6a", { world: await councilWorld({ unread: true }), fleet });
  assert.equal(data.councilsUnreachable, true);
});

test("a council's run page offers nothing to open, to try, to run again or to fork", async () => {
  const world = await councilWorld();
  const id = councilJobId("a1".repeat(32));
  const own = text(await drawPanelState("run-council.operator"));
  assert.ok(own.includes("Nothing to open. A council reads a request and votes on it. It changes no file."), own.slice(0, 1500));
  for (const never of ["Try it", "re-run", "Preview the", "a person merges the pull request", "Open target on the forge"]) assert.ok(!own.includes(never), never);
  assert.doesNotMatch(await drawPanelState("run-council.operator"), /<b>Fork not offered/, "a fork is not named by itself: neither it nor a re-run is one of a council");
  assert.match(panel(await drawPanelState("run-council.operator"), "p-wr-outcome"), /<a class="btn btn--primary" href="\/projects\/api\/council\?run=[a-f0-9]{64}">.*Its votes and the count<\/a>/);
  // And the planner, which a tool or a form drawn before asks, refuses it too, off the record or the job's own data.
  for (const [record, data] of [[{ jobId: id, purpose: "council" }, undefined], [{ jobId: id }, { kind: "council", purpose: "council" }]]) assert.match(rerunRefusalOf(record, NOW, data), /is a project's council, which looks at a request once/);
});

/** The council's line on a project's Overview, opened. */
const councilOf = (rest) => text(/<details class="ways__d" id="its-council">[^]*?<\/details>/.exec(String(rest))[0]);

test("a project's page says whether a council votes on its requests first and leads to what its councils came to", async () => {
  const of = (council, over = {}) => councilOf(overviewRest({ role: "operator", now: NOW, query: { id: "api" }, data: { projectView: { state: "ready", id: "api", members: [], limits: [] }, snapshot: { projects: { projects: [{ id: "api", council }] }, ...over } } }));
  assert.match(of(API_COUNCIL), /Mode shadow mode.* Its councils Settings\s*$/);
  assert.match(of(null), /No council\. A few models can look at what pi asks here first, and you still decide\./);
  assert.match(of({ ...API_COUNCIL, mode: "off" }), /Mode off .* Its councils Settings\s*$/);
  assert.match(of(null, { projects: null }), /could not be read/);
  const world = await councilWorld();
  assert.ok(text(overviewYou({ role: "viewer", now: NOW, page: "project-home", query: { id: "web" }, data: { snapshot: world.snapshot } })).includes("1 request is with its council first: gh-5401"));
});

test("an agent's copy of a waiting request says what its council came to in closed words, and whether the council still has it", async () => {
  const world = await councilWorld();
  const copy = agentReadProjection({ snapshot: world.snapshot }).snapshot;
  const of = (id) => copy.parked.find((p) => p.jobId === id).council;
  assert.deepEqual(of("gh-2f6a").outcomes, ["split", "unsure", "outside-mandate"]);
  for (const never of ["per-key", "maintainer", "gpt-5.2", "votes"]) assert.ok(!JSON.stringify(copy.parked.map((p) => p.council)).includes(never), never);
  assert.equal(councilHas(of("gh-5401"), NOW), true, "so an agent's lists leave out what a person's do");
  assert.equal(navParkedCount({ snapshot: copy, now: NOW }).count, needsCountOf(needsOf(copy, { now: NOW, held: true })).count - 1, "nor does its count");
});

test("after Decide now the banner leads to where the request is answered, and to nowhere on that page itself", async () => {
  const world = await councilWorld({ came: { "gh-2f6a": ["taken"] } });
  const flash = { summary: "You decide api#131 (gh-2f6a) now, in place of api's council", by: "alice", auditSeq: 41, count: 1, undo: "Nothing", open: { label: "Open api#131", href: "/tasks/github%3Aacme%2Fapi%23131" } };
  const banner = async (name, query, open = flash.open) => /<div class="banner[^>]*data-done.*?<\/section>/s.exec((await drawWith(name, query, { world, flash: { ...flash, open } })).html)?.[0] ?? "";
  const leads = async (...args) => { const html = await banner(...args); assert.ok(html.includes("in place of api&#39;s council"), html); return html.includes(">Open api#131</a>"); };
  assert.deepEqual([await leads("parked", ""), await leads("tasks", ""), await leads("task", "item=github%3Aacme%2Fweb%23415"), await leads("task", "item=github%3Aacme%2Fapi%23131")], [true, true, true, false]);
  // A run is named by its address's query, and the page it is on may say more there.
  const run = { label: "Open api#131", href: "/run?id=gh-2f6a" };
  assert.deepEqual([await leads("parked", "", run), await leads("parked", "", { ...run, href: "/parked?x=1" }), await leads("parked", "", { ...run, href: "/parked" })], [true, true, false]);
});

test("an agent reads the same number as a person, whatever its council does with a request: waits, votes, is gone, was taken over, was decided first or ended", async () => {
  const lane = (html) => /Needs you (\d+)|Waits for a person (\d+)/.exec(said(html, "p-wtc-you")).slice(1).find(Boolean);
  const strip = (html) => /(?:Needs you|Waits for a person|Needs a person) (\d+)/.exec(text(panel(html, "p-whc-work")))[1];
  const seen = new Map();
  const CASES = {
    waiting: ["waiting"], late: ["waiting", { at: NOW - COUNCIL_LINE_MS }], voting: ["voting"], unclear: ["voting", { startedAt: NOW + 60 * MIN, deadlineAt: NOW + 65 * MIN }], ahead: ["voting", { startedAt: NOW + 5 * MIN, deadlineAt: NOW + 10 * MIN }],
    overdue: ["voting", { deadlineAt: NOW - COUNCIL_OVERDUE_MS - 1 }], taken: ["taken"], decided: ["voting", { person: { choice: null, by: "person", at: NOW - MIN, ended: null, agreed: null } }], split: ["split"],
  };
  for (const [what, [came, over]] of Object.entries(CASES)) {
    const world = await councilWorld({ came: { "gh-2f6a": came }, over: over === undefined ? {} : { "gh-2f6a": over } });
    const of = async (role) => {
      const [home, board] = [await drawWith("overview", "", { world, role }), await drawWith("tasks", "", { world, role })];
      return { home: navParkedCount(home.data), board: navParkedCount(board.data), strip: strip(home.html), lane: lane(board.html) };
    };
    const person = await of("operator");
    assert.deepEqual(await of("agent"), person, what);
    assert.deepEqual(person.home, person.board, what);
    seen.set(what, person.home.count);
  }
  assert.deepEqual(Object.fromEntries(seen), { waiting: 9, late: 10, voting: 9, unclear: 10, ahead: 9, overdue: 10, taken: 10, decided: 10, split: 10 });
});

test("no page says any more that a council waits for #1240 or #1241", () => {
  const all = readFileSync(new URL("../../docs/questions.md", import.meta.url), "utf8");
  assert.ok(!all.includes("#1240") && !all.includes("#1241"));
  assert.equal(SETTLED().length, 4);
});
