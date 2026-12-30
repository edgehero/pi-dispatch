import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_ITEM_ROWS, ROADMAP_ITEM_WORDS, itemHistory, ordinal, roadmapItemRefs } from "../src/console/panels/roadmap-item.mjs";
import { ROADMAP_ITEM_LOG_ROWS } from "../src/roadmap-view.mjs";
import { readPortfolioEvidence } from "../src/read-model.mjs";
import { PORTFOLIO_EVIDENCE_KEY } from "@edgehero/pi-dispatch/portfolio-evidence";
import { ROADMAP_LOG_MAX } from "@edgehero/pi-dispatch/roadmap-store";

// Issue #1363: one roadmap item's own page, the WorkRoadmapItemCalm card (#1720), at `/projects/<id>/roadmap/<item>`.

const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
const DAY = 86_400_000;
const R = (n) => `github:acme/web#${n}`;
const iso = (ms) => new Date(ms).toISOString();
const fact = (ref, extra = {}) => ({ ref, member: ref.split(/[#!]/)[0], kind: ref.includes("!") ? "pr" : "issue", draft: false, updatedAt: NOW - 3_600_000, blockedBy: [], blocks: [], parent: null, children: [], closes: [], ...extra });
const LANES = { now: [R(1)], next: [R(2), R(3), R(4)], later: [R(5)], notPlanned: [{ ref: R(6), why: "nobody asked" }] };

function data({ lanes = LANES, items = null, done = [], log = [], pins = {}, proposal = null, work = { record: { item: R(3), spentMicros: 1_870_000, runs: [{ runId: "gh-1" }, { runId: "gh-2" }] } }, cost = null, members = ["github:acme/web"], projects = [], titles = { [R(3)]: "Clear error for expired keys" }, cut = false, why = { [R(3)]: "the flow's own words" }, dependsOn = {}, placed = null, asks = [] } = {}) {
  const all = items ?? ["now", "next", "later", "notPlanned"].flatMap((l) => lanes[l].map((e) => (l === "notPlanned" ? e.ref : e))).map((r) => fact(r));
  return {
    now: NOW,
    snapshot: { projects: { projects: [{ id: "web", members, roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }, ...projects] }, triggers: { triggers: [] }, parked: [] },
    roadmap: { current: { id: "0123456789abcdef", at: iso(NOW - 3_600_000), roadmap: { version: 1, project: "web", lanes, why, forecast: {}, dependsOn }, ...(placed === null ? {} : { placed }) }, proposal, pins, last: null, log, facts: { at: iso(NOW - 3_600_000), cut, repos: members.map((member) => ({ member, state: "read", done: "read" })), items: all, done }, asks },
    roadmapItem: { work, cost },
    roadmapTitles: { titles },
  };
}
async function page(item, d, { role = "operator", readOnly = false, id = "web" } = {}) {
  const parsed = parsePageQuery("project-roadmap-item", new URLSearchParams({ id, item }));
  assert.ok(parsed.query, parsed.refusal);
  const own = role === "operator" ? d : { ...d, roadmapTitles: undefined };
  const got = await renderPage("project-roadmap-item", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: own, readOnly, theme: null, maxStreams: 4 });
  return { status: got.status, html: String(got.html) };
}
const panel = (html, id) => {
  const at = html.indexOf(`<section id="${id}" data-panel>`);
  assert.ok(at >= 0, `${id} is drawn`);
  return html.slice(at, html.indexOf("</section>", at));
};
/** What a line of The rest of it opens. */
const fold = (html, id) => {
  const at = html.indexOf(`id="${id}"`);
  assert.ok(at >= 0, `${id} is drawn`);
  return html.slice(at, html.indexOf("</div></details></li>", at));
};
const text = (fragment) => fragment.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the page draws the card's six panels in its order, under its project's Roadmap tab, with the way to its task", async () => {
  const { html } = await page(R(3), data());
  const items = [fact(R(1), { children: [R(3)] }), fact(R(3), { parent: R(1) })];
  const { html: whole } = await page(R(3), data({ items }));
  const at = ["p-wric-where", "p-wric-chain", "p-wric-cost", "p-wric-parts", "p-wric-way", "p-wric-rest"].map((id) => whole.indexOf(`<section id="${id}" data-panel>`));
  assert.ok(at.every((n, i) => n > 0 && (i === 0 || n > at[i - 1])), "each panel, in the card's order");
  assert.match(html, /<nav class="wf-crumbs" aria-label="Where you are"><a href="\/projects">Projects<\/a> <span aria-hidden="true">\/<\/span> <a href="\/projects\/web">web<\/a> <span aria-hidden="true">\/<\/span> <a href="\/projects\/web\/roadmap">Roadmap<\/a> <span aria-hidden="true">\/<\/span> <span aria-current="page">web#3<\/span><\/nav>/);
  assert.match(html, /<h1>Clear error for expired keys<\/h1>/, "an operator's title");
  assert.match(html, /<a href="\/projects\/web\/roadmap" aria-current="page">/, "the Roadmap tab stays marked");
  assert.match(html, /<a class="btn" href="\/tasks\/github%3Aacme%2Fweb%233">.*Open the task<\/a>/);
  assert.match(html, /<span class="code">web#3<\/span>, in Next on web's roadmap/);
  // A viewer reads no title, in the head either.
  assert.match((await page(R(3), data(), { role: "viewer" })).html, /<h1>web#3<\/h1>/);
  // A project projects.json does not name is the page's 404, as the tab's.
  assert.equal((await page(R(3), data(), { id: "api" })).status, 404);
});

test("where it stands: its place in its lane, the flow's reason an operator's, who put it in its lane and when, its pin and what holds it", async () => {
  const log = [
    { at: iso(NOW - 3_600_000), outcome: "applied", kind: "person-move", ref: R(3), from: "next", to: "next", writer: { kind: "person", by: "alice" } },
    { at: iso(NOW - 2 * DAY), outcome: "applied", applied: 1, changes: [{ ref: R(3), from: "later", to: "next", kind: "next-later", outcome: "applied" }], writer: { kind: "roadmap-job", jobId: "manual:roadmap-web:1" } },
  ];
  const d = data({ log, pins: { [R(3)]: "next" } });
  const whole = (await page(R(3), d)).html, op = text(panel(whole, "p-wric-where")), facts = text(fold(whole, "wri-facts"));
  assert.match(op, /Now 1 of 2 Next second of 3 Later 1 /, "each lane, and how full Now is");
  assert.match(panel(whole, "p-wric-where"), /<li class="rli-me"><b>Next<\/b><span aria-hidden="true"><i><\/i><i class="rli-on"><\/i><i><\/i><\/span>/, "its own box dark, in its place");
  assert.match(op, /Why there: the flow's own words/);
  assert.match(facts, /Lane Next, second of 3/);
  assert.match(facts, /Why there the flow's reason: the flow's own words/);
  assert.match(facts, /Put there the flow's update, run manual:roadmap-web:1 , 2026-10-06 15:39 UTC/, "the newest row that moved it into its lane, not the reorder after it");
  assert.match(facts, /Pinned yes, to Next, by you/);
  const theirPage = (await page(R(3), d, { role: "viewer" })).html, viewer = text(fold(theirPage, "wri-facts"));
  assert.doesNotMatch(text(theirPage), /the flow's own words|Why there/, "a reason is an operator's");
  assert.match(viewer, /Pinned yes, to Next, by a person/);
  // A lane longer than its boxes keeps this one among them, and says where it stands.
  const many = Array.from({ length: 30 }, (_, n) => R(100 + n));
  const last = panel((await page(R(129), data({ lanes: { now: [R(1), R(2)], next: many, later: [], notPlanned: [] } }))).html, "p-wric-where");
  assert.match(last, /<li class="rli-me"><b>Next<\/b><span aria-hidden="true">(?:<i><\/i>){9}<i class="rli-on"><\/i><\/span><small>30th of 30<\/small>/);
  assert.match(text(last), /Now 2 of 2, full/);
  assert.match(text(panel((await page(R(6), data())).html, "p-wric-where")), /It is Not planned, first of 1\./);
  // A request on it reads as the tab's Waiting for you reads it, to each role.
  const proposal = { at: iso(NOW - 3_600_000), jobId: "j", requests: [{ kind: "into-now", ref: R(3), from: "next", to: "now", why: "the flow's own words" }] };
  const asked = (role) => page(R(3), data({ proposal }), { role }).then((p) => text(panel(p.html, "p-wric-where")));
  assert.match(await asked("operator"), /Waits for you: Approve moving web#3 into Now; the flow may not move an item into Now alone\. Answer it on the roadmap/);
  const theirs = await asked("viewer");
  assert.match(theirs, /Waits for a person: Approve moving web#3 into Now;[\s\S]*See it on the roadmap/);
  assert.doesNotMatch(theirs, /Waits for you|Answer it/);
  // An item of Now the log no longer names says who placed it.
  const now = text(fold((await page(R(1), data({ placed: { [R(1)]: "job" } }))).html, "wri-facts"));
  assert.match(now, new RegExp(`Put there by a job; when is not in the log's newest ${ROADMAP_LOG_MAX} rows`));
  assert.match(now, /Lane Now, first of 1/);
  assert.deepEqual([1, 2, 3, 10, 11, 12, 13, 21, 22, 23, 101, 112].map(ordinal), ["first", "second", "third", "tenth", "11th", "12th", "13th", "21st", "22nd", "23rd", "101st", "112th"]);
});

test("Pin here and the Move menu are the tab's actions, previewed in the slot: each move only where it moves the item, and none for a viewer or a read-only console", async () => {
  const item = panel((await page(R(2), data())).html, "p-wric-where");
  assert.match(item, /<form class="act" data-action="roadmap-pin" autocomplete="off"><input type="hidden" name="project" value="web"><input type="hidden" name="ref" value="github:acme\/web#2">/);
  assert.doesNotMatch(item, /data-board-menu|data-at-once/, "no move applies at once here: each is previewed and confirmed, with its Undo");
  const moves = [...item.matchAll(/data-action="roadmap-move"[\s\S]*?<\/button>/g)].map((m) => text(m[0]).trim());
  assert.deepEqual(moves.map((m) => m.replace(/^.*?(To .*)$/, "$1")), ["To the bottom", "To Now", "To Later", "To Not planned"], "the first of Next has no To the top, and no To Next");
  assert.match(panel((await page(R(4), data({ pins: { [R(4)]: "next" } }))).html, "p-wric-where"), /data-action="roadmap-unpin"[\s\S]*?Unpin<\/button>/);
  for (const [role, readOnly] of [["viewer", false], ["operator", true]]) {
    const html = (await page(R(2), data(), { role, readOnly })).html;
    assert.doesNotMatch(html.slice(html.indexOf('<section id="p-wric-where"'), html.indexOf("Previewing")), /data-action=/, `${role}${readOnly ? ", read-only" : ""}: no form`);
  }
});

test("an item no lane holds: added to Now, Next or Later where the last read holds it open, by its reference where it does not, with what was asked of the host about it", async () => {
  const items = [...["now", "next", "later"].flatMap((l) => LANES[l]), R(6)].map((r) => fact(r)).concat(fact(R(9)));
  const open = panel((await page(R(9), data({ items }))).html, "p-wric-where");
  assert.match(text(open), /Not on the roadmap\. It is open in the last read of the forge, and no lane holds it\./);
  for (const lane of ["now", "next", "later"]) assert.match(open, new RegExp(`<input type="hidden" name="ref" value="github:acme/web#9"><input type="hidden" name="lane" value="${lane}">`));
  const asks = [{ v: 1, id: "0000000000000001", kind: "add", ref: R(44), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", at: iso(NOW - 60_000), state: "pending" }];
  const unread = panel((await page(R(44), data({ items, asks }))).html, "p-wric-where");
  assert.match(text(unread), /Not on the roadmap, and the last read does not hold it\./);
  assert.match(unread, /<input id="wri-add-item" class="input input--code" name="item" value="github:acme\/web#44"/, "the Add box, its reference in it, its fields named apart from the one below");
  assert.match(text(unread), /being added Being added: web#44 to Next/);
  // A project that keeps no roadmap says so, and draws nothing of one.
  const none = data();
  none.snapshot.projects.projects[0].roadmap = { mode: "off" };
  none.roadmap = { current: null, proposal: null, pins: {}, last: null, log: [], facts: null, asks: [] };
  const empty = (await page(R(3), none)).html;
  assert.match(text(panel(empty, "p-wric-where")), /No roadmap kept yet\. web keeps no roadmap/);
  assert.ok(!empty.includes('id="wri-off"'), "no work on no lane of a roadmap that is not kept");
  // An item of none of its repositories is said, never added.
  assert.match(text(panel((await page("github:acme/other#3", data())).html, "p-wric-where")), /No item of this project\./);
  // Closed in the last 14 days: how and when.
  const done = [{ ref: R(26), member: "github:acme/web", kind: "issue", createdAt: NOW - 30 * DAY, closedAt: NOW - 2 * DAY, reason: "not-planned", entered: NOW - 8 * DAY }];
  const closed = text(panel((await page(R(26), data({ done }))).html, "p-wric-where"));
  assert.match(closed, /closed: not planned 2026-10-06 15:39 UTC \. It was on the roadmap from 2026-09-30 15:39 UTC/);
});

test("its parent and parts: where each stands, counted closed only where the read was whole, another project's linked there, and what each forge gives", async () => {
  const items = [fact(R(1), { children: [R(2), R(3), R(50), "github:acme/sdk#4"] }), fact(R(2), { parent: R(1) }), fact(R(3), { parent: R(1), children: [R(51)] }), fact(R(4)), fact(R(5)), fact(R(6))];
  const projects = [{ id: "sdk", members: ["github:acme/sdk"] }];
  const drawn = (await page(R(3), data({ items, projects }))).html, parts = fold(drawn, "wri-parts"), shown = panel(drawn, "p-wric-parts");
  assert.match(text(parts), /Parent: web#1 2 of 4 parts open in the last read; in Now/, "sdk#4 is another project's, which this read cannot say closed");
  assert.match(text(parts), /web#3 Clear error for expired keys this item/);
  assert.match(parts, /<a class="link code" href="\/projects\/sdk\/roadmap\/github%3Aacme%2Fsdk%234"/, "another project's part links to that project's page of it");
  assert.match(text(parts), /of project sdk, not read here/);
  assert.match(text(parts), /Its own parts, 1 of 1 part closed/);
  assert.match(text(parts), /Read from GitHub: its parent issue and sub-issues/);
  assert.match(text(shown), /A part of web#1 2 of 4 parts open in the last read Clear error for expired keys this one web#2 in Next github:acme\/sdk#4 of project sdk, not read here web#50 closed Its own parts 1 of 1 part closed web#51 closed/, "this one first, then what is open");
  assert.match(shown, /<p class="ptd"><span aria-hidden="true"><i class="on"><\/i><\/span><b>1 of 1 part closed/, "a mark a part, where each can be told");
  assert.doesNotMatch(shown, /<p class="ptd"><span aria-hidden="true">(?:<i><\/i>|<i class="on"><\/i>){4}/, "and none where one cannot");
  // Every part this project's: counted closed where the read was whole, open where it stopped short, claiming none closed.
  const own = items.map((i) => (i.ref === R(1) ? { ...i, children: [R(2), R(3), R(50)] } : i));
  assert.match(text(fold((await page(R(3), data({ items: own }))).html, "wri-parts")), /Parent: web#1 1 of 3 parts closed; in Now/);
  const cut = text(fold((await page(R(3), data({ items: own, cut: true }))).html, "wri-parts"));
  assert.match(cut, /2 of 3 parts open in the last read/);
  assert.match(cut, /not in the last read, which stopped short/);
  // Forgejo keeps none.
  const fj = (n) => `forgejo:acme/web#${n}`;
  const forgejo = data({ members: ["forgejo:acme/web"], lanes: { now: [], next: [fj(1)], later: [], notPlanned: [] }, items: [fact(fj(1))] });
  assert.match(text(fold((await page(fj(1), forgejo)).html, "wri-parts")), /Forgejo keeps no parent or parts of an issue, so none is read\./);
  assert.ok(!(await page(fj(1), forgejo)).html.includes('<section id="p-wric-parts" data-panel><div'), "no card of no parts");
});

test("what it waits on and what waits on it: the forge's links across repositories whole, and the flow's order both ways", async () => {
  const items = [fact(R(1)), fact(R(2), { blockedBy: ["github:acme/lib#5", R(1)], blocks: [R(4)], linksUnread: true }), fact(R(3)), fact(R(4)), fact(R(5)), fact(R(6))];
  const drawn = (await page(R(2), data({ items, dependsOn: { [R(2)]: [R(5)], [R(4)]: [R(2)] } }))).html, deps = text(fold(drawn, "wri-links")), chain = panel(drawn, "p-wric-chain");
  assert.match(text(chain), /github:acme\/lib#5 not read: a repository no project holds web#1 in Now web#5 in Later web#2 this one web#4 in Next Its (?:&quot;|")blocked by(?:&quot;|") links could not be read whole/, "a task both name stands once");
  assert.match(chain, /<li class="chn-me"><a aria-current="page"><b>web#2</);
  assert.match(chain, /<a href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb%234"><b>web#4</);
  assert.match(deps, /Comes after web#5 in Later: the flow's order/);
  assert.match(deps, /Blocked by github:acme\/lib#5 not read: a repository no project holds: the forge's link/, "a blocker outside the project is named, not dropped");
  assert.match(deps, /Blocked by web#1 in Now: the forge's link/);
  assert.match(deps, /Holds up web#4 in Next: the forge's link/);
  assert.match(deps, /Comes before web#4 in Next: the flow's order/);
  assert.match(deps, /could not be read whole/);
  assert.match(deps, new RegExp(ROADMAP_ITEM_WORDS.depsNote));
  assert.match(text(panel((await page(R(4), data())).html, "p-wric-chain")), new RegExp(ROADMAP_ITEM_WORDS.depsNone));
  // Unread is never none: an item the last read does not hold, on a lane still.
  const gone = text(panel((await page(R(4), data({ items: [fact(R(1))] }))).html, "p-wric-chain"));
  assert.match(gone, /what the forge links it to is not known/);
  assert.doesNotMatch(gone, new RegExp(ROADMAP_ITEM_WORDS.depsNone));
  // More than three on a side: the rest is a count.
  const six = [fact(R(2), { blocks: [R(1), R(3), R(4), R(5), R(6)] })];
  assert.match(text(panel((await page(R(2), data({ items: six }))).html, "p-wric-chain")), /and 2 more/);
});

test("what it may cost: the project's measured median to its 80th percentile, in part or not known with why, beside what was spent on the item so far", async () => {
  const evidence = (itemCost, why = null) => ({ at: iso(NOW - 9 * 3_600_000), jobId: null, triggerId: "portfolio", projects: { web: { roadmap: null, roadmapWhy: "off", itemCost, ...(why ? { itemCostWhy: why } : {}) } } });
  const cost = (d) => page(R(3), d).then((p) => text(panel(p.html, "p-wric-cost")));
  const measured = await cost(data({ cost: evidence({ items: 11, medianMicros: 600_000, p80Micros: 1_500_000, medianDays: 2, p80Days: 6, complete: true }) }));
  assert.match(measured, /What it may take 2 days of work \$0\.60 to \$1\.50 As 11 tasks of web that closed in 90 days: half took that or less, 8 in 10 at most 6 days\. So far: \$1\.87 , across 2 runs Nothing starts it by itself before it is in Now\./);
  assert.doesNotMatch(measured, /not read/i);
  assert.match(await cost(data({ cost: evidence({ items: 7, medianMicros: 1, p80Micros: 2, medianDays: 1, p80Days: 1, complete: false }) })), /1 day of work[\s\S]*As 7 tasks[\s\S]*Some of those days, or of their runs, were not read\./);
  const credited = { items: 5, medianMicros: 600_000, p80Micros: 1_500_000, medianDays: 2, p80Days: 6, complete: true };
  assert.match(await cost(data({ cost: evidence({ ...credited, creditItems: 2 }) })), /2 more tasks used the credit a plan includes, so they are not in these numbers/);
  assert.doesNotMatch(await cost(data({ cost: evidence(credited) })), /credit a plan/);
  assert.match(await cost(data({ cost: evidence(null, "too-few-items") })), /Not known What a task here takes is not known: under 5 items closed/);
  assert.match(await cost(data({ cost: null })), /not known: no portfolio snapshot has measured it/);
  assert.match(await cost(data({ cost: { newer: true } })), /measured by a newer pi-dispatch/);
  assert.match(await cost(data({ cost: { unread: true } })), /the last snapshot could not be read/);
  assert.match(await cost(data({ work: { none: true, item: R(3) } })), /So far: \$0\.00 , pi-dispatch has run nothing on it/);
  assert.match(await cost(data({ work: { unread: true } })), /So far: not known, its work record could not be read/);
});

test("a proposal applied whole names no item: its applier put the item there, from the proposal the flow's update made before it", async () => {
  const apply = (by, at) => ({ at: iso(at), outcome: "applied", kind: "apply-proposal", applied: 2, pinned: 0, writer: { kind: "person", by } });
  const proposed = (changes, at) => ({ at: iso(at), outcome: "proposed", changes, writer: { kind: "roadmap-job", jobId: "j1" } });
  const log = [apply("alice", NOW - 1000), proposed([{ ref: R(3), from: "later", to: "next", kind: "next-later", outcome: "proposed" }, { ref: R(4), from: "next", to: "later", outcome: "proposed" }], NOW - 2000)];
  assert.deepEqual(itemHistory(log, R(3)).map((l) => [l.title, l.extra, l.row.writer.by ?? l.row.writer.kind]), [
    ["Later to Next", "the flow's proposal, applied whole", "alice"],
    ["Later to Next", "proposed, for you to apply whole", "roadmap-job"],
  ]);
  assert.match(text(fold((await page(R(3), data({ log }))).html, "wri-facts")), /Put there by alice, applying the flow's proposal, 2026-10-08 15:39 UTC/);
  // An apply takes the newest proposal before it: an older one was another apply's, or none's, and a proposal no apply took is
  // only proposed.
  const older = [apply("bob", NOW - 1000), proposed([{ ref: R(9), from: "later", to: "next", outcome: "proposed" }], NOW - 2000), proposed([{ ref: R(3), from: "later", to: "next", outcome: "proposed" }], NOW - 3000)];
  assert.deepEqual(itemHistory(older, R(3)).map((l) => l.extra), ["proposed, for you to apply whole"]);
  assert.match(text(fold((await page(R(3), data({ log: older }))).html, "wri-facts")), new RegExp(`Put there not in the log's newest ${ROADMAP_LOG_MAX} rows`));
  assert.deepEqual(itemHistory(log, R(3), { who: "a person" })[1].extra, "proposed, for a person to apply whole", "a viewer reads whom it waits for as a person");
});

test("no council settles a roadmap's request (issue #1241): a tile says so where the project's council has roadmap in its mandate, and none where it could not", async () => {
  const tile = (council, over = {}) => {
    const d = data();
    if (council !== null) d.snapshot.projects.projects[0].council = council;
    return page(R(3), d, over).then((p) => text(fold(p.html, "wri-facts")));
  };
  assert.match(await tile({ mode: "shadow", mandate: { classes: ["roadmap", "question"] } }), /Yours to settle web's council has roadmap in its mandate and only records what it would choose on a request here\. No council settles one, also where it decides other requests: a person does\./);
  assert.match(await tile({ mode: "advise", mandate: { classes: ["roadmap"] } }), /and advises on a request here\./);
  assert.match(await tile({ mode: "decide", mandate: { classes: ["roadmap"] } }), /and only records what it would choose on a request here\. No council settles one/);
  assert.match(await tile({ mode: "shadow", mandate: { classes: ["roadmap"] } }, { role: "viewer" }), /A person's to settle web's council/);
  for (const council of [null, { mode: "off", mandate: { classes: ["roadmap"] } }, { mode: "shadow", mandate: { classes: ["question"] } }, { mode: "shadow" }]) assert.doesNotMatch(await tile(council), /No council settles one/, JSON.stringify(council));
});

test("its history: each change of it the log holds, newest first, by whom, and what the flow only asked for or could not make", async () => {
  const log = [
    { at: iso(NOW - 1000), outcome: "applied", changes: [{ ref: R(3), from: "next", to: "now", kind: "into-now", outcome: "request" }, { ref: R(4), from: "next", to: "later", outcome: "applied" }], writer: { kind: "roadmap-job", jobId: "j1" } },
    { at: iso(NOW - 2000), outcome: "applied", kind: "person-move", ref: R(3), from: "later", to: "next", writer: { kind: "agent", by: "bot" } },
    { at: iso(NOW - 3000), outcome: "applied", changes: [{ ref: R(3), from: "next", to: "later", outcome: "pinned" }, { ref: R(3), from: "next", to: "later", outcome: "clamped" }], writer: { kind: "roadmap-job", jobId: "j0" } },
    { at: iso(NOW - 4000), outcome: "applied", kind: "person-move", ref: R(3), from: null, to: "next", ask: "make", writer: { kind: "person", by: "ops" } },
    { at: iso(NOW - 5000), outcome: "applied", kind: "apply-request", ref: R(4), from: "next", to: "now", writer: { kind: "person", by: "ops" } },
  ];
  assert.deepEqual(itemHistory(log, R(3)).map((l) => [l.title, l.extra, l.icon]), [
    ["Next to Now", "asked of you: it was not the flow's to make alone", "parked"],
    ["Later to Next", null, "info"],
    ["Next to Later", "not made: it is pinned", "minus"],
    ["Next to Later", "not made: the update had moved as many items as it may", "minus"],
    ["Made and added to Next", null, "info"],
  ]);
  const html = (await page(R(3), data({ log }))).html, history = text(panel(html, "p-wric-way"));
  assert.match(history, /What happened 15:39 UTC \? Next to Now The flow's update : asked of you: it was not the flow's to make alone/);
  assert.match(history, /By agent bot/);
  assert.match(history, /1 older/);
  assert.match(panel(html, "p-wric-way"), /<a class="link" href="\/run\?id=j1">The flow's update<\/a>/, "its run is a press away");
  assert.match(text(fold(html, "wri-changes")), /Made and added to Next By ops/);
  assert.doesNotMatch(html, /The update that moved it/, "no update moved it: people and an agent did");
  const moved = { at: iso(NOW - 500), outcome: "applied", changes: [{ ref: R(3), from: "later", to: "next", outcome: "applied" }], writer: { kind: "roadmap-job", jobId: "j9" } };
  assert.match((await page(R(3), data({ log: [moved, ...log] }))).html, /<a href="\/run\?id=j9">(?:(?!<\/a>)[\s\S])*The update that moved it/);
  const last = data({ log: [moved, ...log] });
  last.roadmap.last = { jobId: "j9", at: moved.at, outcome: "applied" };
  assert.match((await page(R(3), last)).html, /<a href="\/projects\/web\/roadmap\/update">(?:(?!<\/a>)[\s\S])*The update that moved it/, "the last one has its own page");
  // A viewer reads whom a request waits for as a person, as the tab says it.
  const theirs = text(panel((await page(R(3), data({ log }), { role: "viewer" })).html, "p-wric-way"));
  assert.match(theirs, /asked of a person: it was not the flow(?:'|&#39;)s to make alone/);
  assert.doesNotMatch(theirs, /asked of you/);
  // A long history is cut at its rows, and says how many are older.
  const many = Array.from({ length: ROADMAP_ITEM_ROWS + 3 }, (_, i) => ({ ...log[1], at: iso(NOW - i * 1000) }));
  assert.match(text(fold((await page(R(3), data({ log: many }))).html, "wri-changes")), /and 3 older/);
  assert.match(text(panel((await page(R(3), data())).html, "p-wric-way")), /No change to it in the roadmap's log\./);
});

test("not on the roadmap: the project's other open items on no lane, each to its own page, and the tab's forms an operator's", async () => {
  const items = [...["now", "next", "later"].flatMap((l) => LANES[l]), R(6)].map((r) => fact(r)).concat(fact(R(9)), fact("github:acme/web!10", { draft: true }));
  const off = fold((await page(R(9), data({ items, members: ["github:acme/web", "azure:acme/web/web"] }))).html, "wri-off");
  assert.doesNotMatch(off, /github%3Aacme%2Fweb%239/, "the item itself is not listed again");
  assert.match(off, /<a class="btn btn--sm" href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb!10">.*Add to a lane<\/a>/);
  assert.match(text(off), /a draft pull request, changed 1h ago/);
  assert.match(off, /data-action="roadmap-add"/);
  assert.match(off, /data-action="roadmap-make"/);
  assert.match(off, /<option value="" selected>As the item says<\/option>/, "which repository a bare #n is of");
  assert.match(text(off), /Azure DevOps is not tested yet/);
  assert.match(text(off), /the Assistant or an agent only proposes one, which a person confirms/);
  const viewer = fold((await page(R(9), data({ items }), { role: "viewer" })).html, "wri-off");
  assert.doesNotMatch(viewer, /data-action=|Add to a lane/, "a viewer reads the list alone");
  // What was asked for another task stands open under the lines, since the press that asked it draws the page anew.
  const asks = [{ v: 1, id: "0000000000000001", kind: "add", ref: R(44), member: "github:acme/web", lane: "next", position: null, above: null, below: null, by: "ops", role: "person", at: iso(NOW - 60_000), state: "pending" }];
  const rest = panel((await page(R(3), data({ items, asks }))).html, "p-wric-rest");
  assert.match(text(rest), /Being added: web#44 to Next/);
  assert.doesNotMatch(text(fold(rest, "wri-off")), /Being added/);
  assert.doesNotMatch(text(panel((await page(R(3), data({ items, asks }))).html, "p-wric-where")), /Being added/);
});

test("each item on the Roadmap tab links to its own page: on its lane and in the timeline's table", async () => {
  const d = data();
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline"));
  const html = String((await renderPage("project-roadmap", { query: parsed.query, session: { name: "ops", role: "operator" }, data: d, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(html, /<a class="rg-i" draggable="false" href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb%233" title="github:acme\/web#3">/);
  assert.match(html, /<a class="link" href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb%233" title="github:acme\/web#3">[^<]+<\/a>/);
});

test("its load: the roadmap with its log whole, the item's work record and its project's measured cost, and an operator's titles of what it draws", async () => {
  const asked = { read: [], work: [], evidence: 0, titles: [] };
  const d = data();
  const deps = {
    fleet: { snapshot: async () => d.snapshot, workTitles: async (refs) => (asked.titles.push(refs), { titles: {} }) },
    roadmap: { read: async (id, opts) => (asked.read.push([id, opts]), d.roadmap) },
    work: { ofItem: async (item) => (asked.work.push(item), { none: true, item }) },
    portfolioEvidence: async () => (asked.evidence++, null),
    now: () => NOW,
  };
  const query = parsePageQuery("project-roadmap-item", new URLSearchParams({ id: "web", item: "github:Acme/Web#3" })).query;
  const got = await loadPageData("project-roadmap-item", query, deps, { role: "operator" });
  assert.equal(ROADMAP_ITEM_LOG_ROWS, ROADMAP_LOG_MAX);
  assert.deepEqual(asked.read, [["web", { logRows: ROADMAP_LOG_MAX }]], "every row the log keeps");
  assert.deepEqual(asked.work, ["github:acme/web#3"], "the work record, by the item as a task's page names it");
  assert.equal(asked.evidence, 1);
  assert.deepEqual(got.roadmapItem, { work: { none: true, item: "github:acme/web#3" }, cost: null, start: null });
  assert.deepEqual(asked.titles, [roadmapItemRefs(d.roadmap, "github:Acme/Web#3")]);
  // The fleet chat's copy of the page reads no title; a viewer's neither.
  for (const who of [{ role: "operator", chat: true }, { role: "viewer" }]) {
    asked.titles.length = 0;
    await loadPageData("project-roadmap-item", query, deps, who);
    assert.deepEqual(asked.titles, [], JSON.stringify(who));
  }
  // The tab reads its ten rows, as it did.
  asked.read.length = 0;
  await loadPageData("project-roadmap", parsePageQuery("project-roadmap", new URLSearchParams("id=web")).query, deps, { role: "operator" });
  assert.deepEqual(asked.read, [["web", undefined]]);
});

test("the references its titles are read for: the item, its parent and its parts, its links both ways and the open items no lane holds, each once", () => {
  const read = data({ items: [fact(R(1), { children: [R(2), R(3)] }), fact(R(3), { parent: R(1), children: [R(7)], blockedBy: ["github:acme/lib#5"], blocks: [R(4)] }), fact(R(8))], dependsOn: { [R(3)]: [R(5)], [R(6)]: [R(3)] } }).roadmap;
  assert.deepEqual(roadmapItemRefs(read, R(3)), [R(3), R(1), R(2), R(7), "github:acme/lib#5", R(4), R(5), R(6), R(8)]);
  assert.deepEqual(roadmapItemRefs({ unreadable: "timeout" }, R(3)), [R(3)]);
});

test("its project's measured cost is read from alloc:snapshot alone, through the worker's own reader", async () => {
  const keys = [];
  const redis = { get: async (key) => (keys.push(key), JSON.stringify({ v: 1, at: "2026-10-08T06:00:00.000Z", jobId: null, triggerId: null, projects: { web: { roadmap: null, roadmapWhy: "off", itemCost: { items: 5, medianMicros: 1, p80Micros: 2, medianDays: 1, p80Days: 2, complete: true, title: "never read" } } } })) };
  const got = await readPortfolioEvidence({ redis });
  assert.deepEqual(keys, [PORTFOLIO_EVIDENCE_KEY]);
  assert.deepEqual(got.projects.web.itemCost, { items: 5, medianMicros: 1, p80Micros: 2, medianDays: 1, p80Days: 2, complete: true }, "rebuilt from its named fields");
  assert.equal(await readPortfolioEvidence({ redis: { get: async () => null } }), null);
  assert.deepEqual(await readPortfolioEvidence({ redis: { get: async () => JSON.stringify({ v: 9 }) } }), { newer: true });
});

test("no page says that an item starts by itself once it is in Now, whatever the roadmap's mode (#1720)", async () => {
  for (const mode of ["advise", "keep", "drive"]) {
    const d = data();
    d.snapshot.projects.projects[0].roadmap.mode = mode;
    const cost = text(panel((await page(R(3), d)).html, "p-wric-cost"));
    assert.match(cost, /Nothing starts it by itself before it is in Now\./, mode);
    assert.doesNotMatch(cost, /[Ii]t starts/, mode);
    // In Now and blocked: nothing starts it the moment that closes.
    const held = data();
    held.snapshot.projects.projects[0].roadmap.mode = mode;
    held.roadmap.facts.items.find((i) => i.ref === R(1)).blockedBy = [R(3)];
    const blocked = text(panel((await page(R(1), held)).html, "p-wric-cost"));
    assert.match(blocked, /Nothing starts it by itself before what blocks it closes\./, mode);
    assert.doesNotMatch(blocked, /[Ii]t starts/, mode);
  }
});

test("when an item starts is said from what the flow may do alone and from who put it in Now (#1363)", async () => {
  const with_ = (d, roadmap, over = {}) => { Object.assign(d.snapshot.projects.projects[0].roadmap, roadmap); Object.assign(d.roadmap.current, over); return d; };
  const starts = async (item, d) => text(fold((await page(item, d)).html, "wri-facts"));
  const wide = { alone: ["reorder", "into-now", "out-of-now"] };
  assert.match(await starts(R(3), data()), /once it is in Now: a person moves it there, and the flow only asks to/);
  assert.match(await starts(R(3), with_(data(), wide)), /once it is in Now: a person or the flow's own update moves it there, and drive starts none the flow put there/);
  // In Now: drive is named only for one it may start.
  const may = /not started yet: a person, its automation or drive starts it/;
  const leaves = /not started yet: a person or its automation starts it; drive leaves it until it is pinned to Now, or moved into it from another lane/;
  for (const [placer, words] of [["person", may], ["agent", may], ["job", may], ["resident", may], ["roadmap-job", leaves], ["unknown", leaves]]) assert.match(await starts(R(1), with_(data(), wide, { placed: { [R(1)]: placer } })), words, placer);
  assert.match(await starts(R(1), with_(data({ pins: { [R(1)]: "now" } }), wide, { placed: { [R(1)]: "roadmap-job" } })), may, "a pin says it");
  assert.match(await starts(R(1), data()), may, "an old roadmap, the switch off");
  assert.match(await starts(R(1), with_(data(), wide)), leaves, "and on");
});

test("Start it stands on the page of an item that nothing started, by the rule of a task's own page, and its load asks for nobody else (#1724)", async () => {
  const start = { project: "web", known: true, pull: false, lane: "now", waitsOn: [], triggersUnread: false, off: false, offers: [{ key: `1.${"a".repeat(64)}`, name: "Fix web issues", models: "with models from Strong", labels: ["pi:fix"] }], last: { ask: null } };
  const at = (more) => { const d = data({ work: { none: true, item: "github:acme/web#3" } }); d.roadmapItem.start = { ...start, ...more }; return d; };
  const { html } = await page(R(3), at());
  assert.match(html, /Fix web issues<\/b> takes it, with models from Strong/);
  assert.match(html, /data-action="task-start"[^]*name="item" value="github:acme\/web#3"[^]*Start it/);
  assert.match((await page(R(3), at({ offers: [] }))).html, /No automation takes an issue of this repository/);
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) assert.doesNotMatch((await page(R(3), at(), opts)).html, /task-start|pi:fix/);
  const asked = [];
  const load = (who, work, d = data()) => loadPageData("project-roadmap-item", parsePageQuery("project-roadmap-item", new URLSearchParams({ id: "web", item: "github:Acme/Web#3" })).query, {
    fleet: { snapshot: async () => d.snapshot, workTitles: async () => ({ titles: {} }) }, roadmap: { read: async () => d.roadmap }, now: () => NOW,
    work: { ofItem: async () => work }, taskStart: async (item, opts) => (asked.push([item, opts.offers]), start),
  }, who);
  assert.equal((await load({ role: "operator" }, { none: true })).roadmapItem.start, start);
  await load({ role: "viewer" }, { none: true });
  assert.deepEqual(asked, [["github:acme/web#3", true], ["github:acme/web#3", false]], "which automations take it is an operator's to read");
  for (const [who, work] of [[{ role: "agent" }, { none: true }], [{ role: "operator", chat: true }, { none: true }], [{ role: "operator" }, { record: { runs: [{ runId: "gh-1" }] } }], [{ role: "operator" }, { unread: true }]]) assert.equal((await load(who, work)).roadmapItem.start, null);
  assert.equal(asked.length, 2);
});
