import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_CSS } from "../src/console/roadmap-css.mjs";
import { shortRefOf } from "../src/console/roadmap-status.mjs";
import { ROADMAP_LEGEND } from "../src/console/panels/roadmap.mjs";

// Issues #1289 and #1291: the Roadmap tab as the cards draw it. Each mark in the tone the cards give it (blocked yellow
// with the chain, an open pull request and closed on the forge green, a pin grey with the flag), the same on a project's
// Overview, Home and the Timelines, with a legend under the chart; references short by one rule, the server's, whole in
// their titles, forms and tables; the board across the page's width; and an item's Move folded behind a small control.

const NOW = Date.UTC(2026, 9, 8, 12);
const R = (n) => `github:acme/web#${n}`;
const LONG_MEMBER = "github:northwind-platform/checkout-api";
const ROADMAP = { version: 1, project: "web", lanes: { now: [R(1)], next: [R(2), R(3)], later: [R(5)], notPlanned: [{ ref: R(4), why: "x" }] }, why: {}, forecast: {}, dependsOn: { [R(3)]: [R(2)] } };
const item = (ref, extra = {}) => ({ ref, member: "github:acme/web", kind: "issue", blockedBy: [], blocks: [], closes: [], ...extra });
// #2 is blocked by #1 on the forge, pull request !9 is open and closes #1, #5 is pinned, and #3 was closed on the forge.
const FACTS = { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: "github:acme/web", state: "read", done: "read" }], items: [item(R(1), { blocks: [R(2)] }), item(R(2), { blockedBy: [R(1)] }), item(R(4)), item(R(5)), item("github:acme/web!9", { kind: "pr", closes: [R(1)] })], done: [] };
const data = ({ members = ["github:acme/web"], roadmap = ROADMAP, facts = FACTS } = {}) => ({
  now: NOW,
  snapshot: { projects: { projects: [{ id: "web", members, roadmap: { mode: "keep", nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [] },
  roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap }, proposal: null, pins: { [R(5)]: "later" }, last: null, log: [], facts },
});
async function page(name, qs, d, { role = "operator", readOnly = false } = {}) {
  const parsed = parsePageQuery(name, new URLSearchParams(qs));
  assert.ok(parsed.query, parsed.refusal);
  return String((await renderPage(name, { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: d, readOnly, theme: null, maxStreams: 4 })).html);
}
const seedOf = (html) => JSON.parse(decodeURIComponent(/data-roadmap-seed="([^"]+)"/.exec(html)[1]));
/** The lane item whose first line is `ref`'s, from its `<li>` to the next item or the end of its lane. */
const itemOf = (html, ref) => {
  const at = html.indexOf(`<div class="rm-item__head"><span class="code" title="${ref}">`);
  assert.ok(at > 0, `${ref} is drawn`);
  const next = [html.indexOf('<li class="rm-item', at), html.indexOf("</ol>", at)].filter((i) => i > 0);
  return html.slice(html.lastIndexOf('<li class="rm-item', at), Math.min(...next));
};

test("one rule for a short reference: the forge when the members share one, the owner when they share one, a reference of no member whole", () => {
  const one = ["github:acme/web"];
  assert.equal(shortRefOf("github:acme/web#12", one), "web#12");
  assert.equal(shortRefOf("github:acme/web!40", one), "web!40");
  assert.equal(shortRefOf("github:acme/web", one), "web", "a member's own label, for the repository filter");
  // One forge, two owners: the forge goes, the owners stay.
  const two = ["github:acme/web", LONG_MEMBER];
  assert.equal(shortRefOf("github:acme/web#12", two), "acme/web#12");
  assert.equal(shortRefOf(`${LONG_MEMBER}#1589`, two), "northwind-platform/checkout-api#1589");
  // Two forges, one owner: the owner goes, the forge stays.
  const forges = ["github:acme/billing", "gitlab:acme/billing-ui"];
  assert.equal(shortRefOf("github:acme/billing#41", forges), "github:billing#41");
  assert.equal(shortRefOf("gitlab:acme/billing-ui!12", forges), "gitlab:billing-ui!12");
  // Two forges, two owners: whole.
  assert.equal(shortRefOf("gitlab:team/app#3", ["github:acme/web", "gitlab:team/app"]), "gitlab:team/app#3");
  // A reference of no member keeps its forge and owner, so a short one is never read as another repository's.
  assert.equal(shortRefOf("github:other/web#3", one), "github:other/web#3");
  assert.equal(shortRefOf("github:acme/web-sdk#3", one), "github:acme/web-sdk#3");
  // A GitLab subgroup keeps its owner while the forge stays: `team/app` would read as another repository.
  const nested = ["github:acme/web", "gitlab:acme/team/app"];
  assert.equal(shortRefOf("gitlab:acme/team/app!3", nested), "gitlab:acme/team/app!3");
  assert.equal(shortRefOf("github:acme/web#1", nested), "github:web#1");
  assert.equal(shortRefOf("gitlab:acme/team/app!3", ["gitlab:acme/team/app", "gitlab:acme/other"]), "team/app!3", "one forge: the rest of the path");
  // An Azure work item is its project's; it keeps the project, its one part.
  assert.equal(shortRefOf("azure:proj#77", ["azure:proj/repo"]), "proj#77");
  assert.equal(shortRefOf("azure:proj/repo!5", ["azure:proj/repo"]), "repo!5");
  // Nothing to go by: whole, and never a throw.
  for (const [ref, members] of [["github:acme/web#1", []], ["github:acme/web#1", null], ["not a ref", one], ["local:/srv/x#1", ["local:/srv/x"]]]) assert.equal(shortRefOf(ref, members), ref);
  assert.equal(shortRefOf(null, one), "");
});

test("the lanes: what an item is a part of on the forge and its parts still open, on any forge (#1301)", async () => {
  const G = (n) => `gitlab:acme/web#${n}`;
  const roadmap = { version: 1, project: "web", lanes: { now: [G(1)], next: [G(4), G(6)], later: [G(8)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const gl = (ref, extra = {}) => ({ ...item(ref, extra), member: "gitlab:acme/web" });
  // #1 holds tasks #4 and #7 (open) and #5 (closed: the read holds it no more); #6's parent is another repository's
  // issue the read does not hold; #8 holds six open parts, of which four are named.
  const many = [10, 11, 12, 13, 14, 15];
  const facts = { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: "gitlab:acme/web", state: "read", done: "read" }], items: [gl(G(1), { children: [G(4), G(5), G(7)] }), gl(G(4), { parent: G(1) }), gl(G(6), { parent: "gitlab:acme/api#2" }), gl(G(7), { parent: G(1) }), gl(G(8), { children: many.map(G) }), ...many.map((n) => gl(G(n), { parent: G(8) }))], done: [] };
  const d = data({ members: ["gitlab:acme/web"], roadmap, facts });
  for (const role of ["operator", "viewer"]) {
    const html = await page("project-roadmap", "id=web", d, { role });
    const one = itemOf(html, G(1));
    assert.match(one, /<li>parts <span class="code" title="gitlab:acme\/web#4">web#4<\/span>, <span class="code" title="gitlab:acme\/web#7">web#7<\/span><\/li>/, `${role}: its open parts, short, whole in their titles`);
    assert.doesNotMatch(one, /web#5/, "a closed part is not named");
    assert.doesNotMatch(one, /<li>part of/, "it is a part of nothing");
    assert.match(itemOf(html, G(4)), /<li>part of <span class="code" title="gitlab:acme\/web#1">web#1<\/span><\/li>/);
    assert.match(itemOf(html, G(6)), /<li>part of <span class="code">gitlab:acme\/api#2<\/span><\/li>/, "a parent the read does not hold is still named, whole as a reference of no member is");
    const eight = itemOf(html, G(8));
    assert.equal((eight.match(/<li>parts ([^<]|<span[^>]*>[^<]*<\/span>)*<\/li>/)?.[0].match(/class="code"/g) ?? []).length, 4, "at most four, as every line");
    assert.ok(one.indexOf("<li>parts") < (one.indexOf("<li>depends on") === -1 ? Infinity : one.indexOf("<li>depends on")));
  }
  // An item with neither draws no such line: the read of #1254's facts with no hierarchy changes nothing.
  const plain = await page("project-roadmap", "id=web", data());
  assert.doesNotMatch(plain, /<li>part of|<li>parts /);
});

test("the lanes: each reference short with the whole one in its title, and every mark in the cards' tone with its glyph and words", async () => {
  const html = await page("project-roadmap", "id=web", data());
  assert.match(html, /<span class="code" title="github:acme\/web#1">web#1<\/span>/);
  const one = itemOf(html, R(1));
  assert.match(one, /<span class="chip tone-ok" title="github:acme\/web!9"><svg class="ic" aria-hidden="true"><use href="#i-pr"><\/use><\/svg>pull request web!9 open<\/span>/, "an open pull request that closes it: ok, the pr glyph, short, whole in its title");
  const two = itemOf(html, R(2));
  assert.match(two, /<span class="chip tone-attention" title="github:acme\/web#1"><svg class="ic" aria-hidden="true"><use href="#i-chain"><\/use><\/svg>blocked by web#1<\/span>/, "blocked: attention and the chain, never failed");
  assert.doesNotMatch(html, /chip tone-failed/);
  assert.match(itemOf(html, R(3)), /<span class="chip tone-ok"><svg class="ic" aria-hidden="true"><use href="#i-done"><\/use><\/svg>closed on the forge<\/span>/, "closed on the forge: ok");
  assert.match(itemOf(html, R(5)), /<span class="chip tone-idle"><svg class="ic" aria-hidden="true"><use href="#i-flag"><\/use><\/svg>pinned by you<\/span>/, "a pin: idle and the flag, an operator's as theirs");
  assert.match(await page("project-roadmap", "id=web", data(), { role: "viewer" }), /<use href="#i-flag"><\/use><\/svg>pinned by a person<\/span>/, "a viewer reads a person's");
  // What it depends on and what depends on it: short, on one line each, comma separated.
  assert.match(itemOf(html, R(3)), /<li>depends on <span class="code" title="github:acme\/web#2">web#2<\/span><\/li>/);
  assert.match(two, /<li>needed by <span class="code" title="github:acme\/web#3">web#3<\/span><\/li>/);
  // The table a viewer or a phone gets keeps the whole reference and its words.
  const timeline = await page("project-roadmap", "id=web&view=timeline", data(), { role: "viewer" });
  const table = timeline.slice(timeline.indexOf("<table"));
  assert.match(table, /<span class="code">github:acme\/web#5<\/span> \(pinned\)/);
  assert.match(table, /<span class="code">github:acme\/web#3<\/span> \(closed on the forge\)/);
  assert.match(table, /<td[^>]*>blocked<\/td>/);
});

test("the item reads first: Move and Pin fold behind a small Move, one row when opened, with the whole reference in the form; a viewer and a read-only console get none", async () => {
  const html = await page("project-roadmap", "id=web", data());
  const two = itemOf(html, R(2));
  const head = two.slice(0, two.indexOf('<ul class="rm-deps">'));
  assert.match(head, /<details class="rm-move"><summary>Move<span class="sr"> github:acme\/web#2<\/span><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chev"><\/use><\/svg><\/summary><div class="rm-acts" data-board-menu><form class="act" data-action="roadmap-move"/, "folded at the end of the item's first line");
  // Issue #1294: the fold holds the Move menu (the first of Next: Down, To the bottom, and each other lane) in place of
  // the lane select, each button a form that names the whole reference.
  assert.deepEqual([...head.matchAll(/data-action="roadmap-move"[^]*?<button[^>]*>([^<]+)<\/button>/g)].map((b) => b[1]), ["Down", "To the bottom", "To Now", "To Later", "To Not planned"]);
  assert.match(head, /<input type="hidden" name="ref" value="github:acme\/web#2"><input type="hidden" name="lane" value="next"><input type="hidden" name="below" value="github:acme\/web#3">/, "the form names the whole reference");
  assert.match(head, /data-action="roadmap-pin"[\s\S]*<noscript><p class="muted rm-noscript">Moving and pinning need JavaScript, as every change on the console does\.<\/p><\/noscript><\/div><\/details><\/div>$/, "Pin in the same row, inside the fold, and the sentence a browser without script reads");
  assert.equal((html.match(/<details class="rm-move">/g) ?? []).length, 4, "one per open item (Now, Next, Later and Not planned); none for the item closed on the forge");
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const other = await page("project-roadmap", "id=web", data(), opts);
    assert.doesNotMatch(other, /rm-move|data-action="roadmap-(move|pin|unpin)"/, JSON.stringify(opts));
  }
  // The rules: folded at the end of the first line, opened on a row of its own, and every reference and chip in a lane
  // wraps inside it (`.code` is nowrap for the whole console).
  assert.match(ROADMAP_CSS, /\n\.rm-move\{margin-left:auto;min-width:0\}\n\.rm-move\[open\]\{flex-basis:100%;margin-left:0\}\n\.rm-move:not\(\[open\]\)>\.rm-acts\{display:none\}\n/);
  assert.match(ROADMAP_CSS, /\n\.rm-lanes \.code,\.rm-deps \.code,#p-roadmap-timeline td \.code,#p-projects-timeline td \.code\{white-space:normal;overflow-wrap:anywhere;min-width:0\}\n/);
  assert.match(ROADMAP_CSS, /\n\.rm-lanes \.chip\{[^}]*white-space:normal;overflow-wrap:anywhere\}\n/);
});

test("the board takes the page's width: the lanes or the Timeline in a row of their own, the cards under them in a grid of one column on a phone", async () => {
  const html = await page("project-roadmap", "id=web", data());
  assert.match(html, /<div class="stack rm-board"><section id="p-roadmap-lanes" data-panel>[\s\S]*?<section id="p-roadmap-timeline" data-panel><\/section><\/div><div class="rm-cards"><section id="p-roadmap-waiting" data-panel>/);
  assert.match(html, /<section id="p-roadmap-settings" data-panel>[\s\S]*?<\/section><\/div><div class="stack"><section id="p-roadmap-changes" data-panel>/);
  assert.doesNotMatch(html, /class="cols rm-layout"/, "no side column beside the board");
  assert.match(ROADMAP_CSS, /\n\.rm-cards\{display:grid;grid-template-columns:repeat\(auto-fit,minmax\(min\(100%,300px\),1fr\)\);/, "as many columns as fit, never one wider than the window");
  assert.match(ROADMAP_CSS, /\n\.rm-lanes\{display:grid;grid-template-columns:repeat\(3,minmax\(0,1fr\)\);/, "Now, Next and Later share the row, with no empty track beside them");
  assert.match(ROADMAP_CSS, /@media \(max-width:760px\)\{[^]*\n\.rm-lanes\{grid-template-columns:1fr\}\n/, "one lane under another on a phone");
});

test("the repository filter's pills shorten as the references do, whole in their titles", async () => {
  const html = await page("project-roadmap", "id=web", data({ members: ["github:acme/web", LONG_MEMBER] }));
  assert.match(html, /<a class="fpill" href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fweb&amp;view=lanes"><span title="github:acme\/web">acme\/web<\/span><\/a>/);
  assert.match(html, /<span title="github:northwind-platform\/checkout-api">northwind-platform\/checkout-api<\/span>/);
  assert.match(html, /<span class="code" title="github:acme\/web#2">acme\/web#2<\/span>/, "one forge, two owners: the owner stays");
});

test("the chart draws the server's labels from its seed, never its own, with the done bar solid and a legend under it", async () => {
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, later: [R(5), `${LONG_MEMBER}#7`] } };
  const facts = { ...FACTS, items: [...FACTS.items, item(`${LONG_MEMBER}#7`, { member: LONG_MEMBER })], done: [{ ref: R(8), member: "github:acme/web", kind: "issue", createdAt: NOW - 5 * 86_400_000, closedAt: NOW - 86_400_000, reason: "completed", entered: null }] };
  const html = await page("project-roadmap", "id=web&view=timeline", data({ members: ["github:acme/web", LONG_MEMBER], roadmap, facts }));
  const seed = seedOf(html);
  const of = (ref) => seed.rows.find((r) => r.ref === ref);
  assert.equal(of(R(1)).label, "acme/web#1");
  assert.equal(of(`${LONG_MEMBER}#7`).label, "northwind-platform/checkout-api#7");
  assert.deepEqual(of(R(1)).labels, { "github:acme/web!9": "acme/web!9" }, "the pull request its note may name");
  assert.deepEqual(of(R(2)).labels, { [R(1)]: "acme/web#1" }, "what blocks it");
  assert.equal(of(R(5)).pinnedWho, "you");
  assert.equal(seed.rows.find((r) => r.lane === "done").label, "acme/web#8");
  const viewer = seedOf(await page("project-roadmap", "id=web&view=timeline", data({ members: ["github:acme/web", LONG_MEMBER], roadmap, facts }), { role: "viewer" }));
  assert.equal(viewer.rows.find((r) => r.ref === R(5)).pinnedWho, "a person");
  // The legend: every mark the chart draws, drawn by the server as classes and words (the CSP takes no style attribute),
  // inside the chart's app, so it shows with the chart and never on a phone.
  assert.deepEqual(ROADMAP_LEGEND.map(([, words]) => words), ["done", "being worked", "parked, to today", "waits for a person, after today", "held", "blocked", "forecast", "estimate", "closed: not planned", "depends on (forge)", "depends on (the flow)"]);
  const legend = /<div data-roadmap-app hidden><p class="muted" data-roadmap-status>Drawing the timeline\.<\/p><div data-roadmap-chart><\/div>(<ul class="rm-legend"[^>]*>[\s\S]*?<\/ul>)<\/div><\/div>/.exec(html)?.[1];
  assert.ok(legend, "the legend under the chart, inside its app");
  assert.doesNotMatch(legend, /style=/);
  for (const [key, words] of ROADMAP_LEGEND) {
    assert.ok(legend.includes(`<li><span class="rm-key rm-key--${key}" aria-hidden="true"></span>${words}</li>`), key);
    assert.match(ROADMAP_CSS, new RegExp(`\\.rm-key--${key}[,{]`), `${key}'s swatch is drawn`);
  }
  // The client reads the labels and makes none: the old rule that dropped every forge and owner is gone.
  const source = readFileSync(new URL("../src/console/timeline-client.mjs", import.meta.url), "utf8");
  const mount = source.slice(source.indexOf("const ROADMAP_LANES"), source.indexOf("window.piDispatchRoadmapTimeline"));
  assert.doesNotMatch(mount, /shortRef|\.exec\(ref\)/);
  assert.match(mount, /element\("span", typeof r\.label === "string" \? r\.label : r\.ref, "rm-g-ref"\)/);
  assert.match(mount, /`blocked by \$\{r\.blockedBy\.slice\(0, 2\)\.map\(\(ref\) => labelOf\(r, ref\)\)\.join\(", "\)\}`/);
  assert.match(mount, /`pinned by \$\{r\.pinnedWho\}`/);
  // A done bar and an item closed on the forge: solid in the ok tone with the ok ink, never faded.
  assert.match(ROADMAP_CSS, /\n\.rm-chart \.vis-item\.rm-bar--closed,\.rm-chart \.vis-item\.rm-bar--done\{background:var\(--ok\);border-color:var\(--ok\);border-style:solid\}\n/);
  assert.match(ROADMAP_CSS, /\n\.rm-bar__note--done,\.rm-bar__note--closed\{color:var\(--ok-ink\)/);
  assert.doesNotMatch(ROADMAP_CSS, /opacity:\./, "no bar is faded");
  // The row label never cuts its reference: the reason is cut first.
  assert.match(ROADMAP_CSS, /\n\.rm-g-ref\{flex:none;/);
});

test("the same tones and references on a project's Overview, Home and the fleet's timeline", async () => {
  const home = await page("project-home", "id=web", { ...data(), waiting: null });
  const now = home.slice(home.indexOf('id="p-project-now"'), home.indexOf("</section>", home.indexOf('id="p-project-now"')));
  assert.match(now, /<span class="code" title="github:acme\/web#1">web#1<\/span>/);
  assert.match(now, /<span class="chip tone-ok" title="github:acme\/web!9"><svg class="ic" aria-hidden="true"><use href="#i-pr"><\/use><\/svg>pull request web!9 open<\/span>/);
  assert.doesNotMatch(now, /class="muted">(pinned|blocked|closed)/, "no mark as muted text");
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, now: [R(2), R(5)] } };
  const blocked = await page("project-home", "id=web", { ...data({ roadmap }), waiting: null });
  assert.match(blocked, /<span class="chip tone-attention" title="github:acme\/web#1"><svg class="ic" aria-hidden="true"><use href="#i-chain"><\/use><\/svg>blocked by web#1<\/span>/);
  assert.match(blocked, /<span class="chip tone-idle"><svg class="ic" aria-hidden="true"><use href="#i-flag"><\/use><\/svg>pinned by you<\/span>/);
  // Home: each project's Now short by its own members, read from the snapshot the page holds.
  const overview = await page("overview", "", { snapshot: data().snapshot, waiting: null, roadmapNow: { rows: [{ project: "web", now: [R(1), "github:other/x#2"] }] } });
  assert.match(overview, /<span class="code" title="github:acme\/web#1">web#1<\/span>, <span class="code">github:other\/x#2<\/span>/);
  // The fleet's timeline: each project's rows labelled by its own members.
  const fleet = seedOf(await page("projects-timeline", "", { now: NOW, snapshot: data().snapshot, roadmaps: { rows: [{ project: "web", read: data().roadmap }] } }));
  assert.equal(fleet.rows.find((r) => r.ref === R(1)).label, "web#1");
});
