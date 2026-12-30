import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ROADMAP_KEEP_MODES, changeLines } from "../src/console/panels/roadmap-tab.mjs";
import { roadmapChangeWords } from "../src/console/panels/roadmap-update.mjs";
import { shortRefOf } from "../src/console/roadmap-status.mjs";
import { GANTT_LEGEND } from "../src/console/panels/roadmap-gantt.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { ROADMAP_CSS } from "../src/console/goals-css.mjs";

// Issues #1289 and #1291, and since #1363 the WorkRoadmap card: the Roadmap tab as the cards draw it. Each mark in the tone the cards give it (blocked yellow
// with the chain, an open pull request and closed on the forge green, a pin grey with the flag), the same on a project's
// Overview, Home and the Timelines, with a legend under the chart; references short by one rule, the server's, whole in
// their titles, forms and tables; the board across the page's width; and an item's Move folded behind a small control.

const NOW = Date.UTC(2026, 9, 8, 12);
/** The page's own rules (issue #1674), each `selector{declarations}`. */
const PAGE = ROADMAP_CSS.replaceAll(" { ", "{");
const panel = (html, id) => { const at = html.indexOf(`<section id="${id}"`); return html.slice(at, html.indexOf("</section>", at)); };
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
/** Issue #1363: every project's timeline, as the server draws it (the WorkTimelineCalm card's chart). */
const fleetSvgOf = (html) => /<svg class="gt" id="wtl-gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
/** Each row's reference as the drawing labels it, by its whole reference (its title). */
const labelsOf = (svg) => Object.fromEntries([...svg.matchAll(/<text class="gt-ref" x="10" y="[\d.]+"><title>([^<]+)<\/title>([^<]+)<\/text>/g)].map((m) => [m[1], m[2]]));
/** The item `ref`, from its `<li>` to the next item or the end of its lane (issue #1674, the WorkRoadmapCalm card's rows). */
const itemOf = (html, ref) => {
  // Issue #1363: each item's reference links to its own page.
  const at = html.indexOf(`<a class="rg-i" draggable="false" href="/projects/web/roadmap/${encodeURIComponent(ref)}" title="${ref}">`);
  assert.ok(at > 0, `${ref} is drawn`);
  const next = [html.indexOf('<li class="rm-item', at), html.indexOf("</ul>", at)].filter((i) => i > 0);
  return html.slice(html.lastIndexOf('<li class="rm-item', at), Math.min(...next));
};
/** pi-dispatch's facts under an item: its line after the shield. */
const factsOf = (one) => /<p class="wf-sys__l"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-shield"><\/use><\/svg><span class="sr">pi-dispatch's facts: <\/span>(.*?)<\/p>/.exec(one)?.[1] ?? "";

test("the lanes: what an item is a part of on the forge and its parts still open, on any forge (#1301)", async () => {
  const G = (n) => `gitlab:acme/web#${n}`;
  const roadmap = { version: 1, project: "web", lanes: { now: [G(1)], next: [G(4), G(6)], later: [G(8)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
  const gl = (ref, extra = {}) => ({ ...item(ref, extra), member: "gitlab:acme/web" });
  // #1 holds tasks #4 and #7 (open) and #5 (closed: the read holds it no more); #6's parent is another repository's
  // issue the read does not hold; #8 holds six open parts, of which four are named.
  const many = [10, 11, 12, 13, 14, 15];
  const facts = { at: "2026-10-08T10:00:00.000Z", cut: false, repos: [{ member: "gitlab:acme/web", state: "read", done: "read" }], items: [gl(G(1), { children: [G(4), G(5), G(7)] }), gl(G(4), { parent: G(1) }), gl(G(6), { parent: "gitlab:acme/api#2" }), gl(G(7), { parent: G(1) }), gl(G(8), { children: many.map(G) }), ...many.map((n) => gl(G(n)))] };
  const d = data({ members: ["gitlab:acme/web"], roadmap, facts });
  for (const role of ["operator", "viewer"]) {
    const html = await page("project-roadmap", "id=web", d, { role });
    const one = factsOf(itemOf(html, G(1)));
    assert.match(one, /parts <span class="code" title="gitlab:acme\/web#4">web#4<\/span>, <span class="code" title="gitlab:acme\/web#7">web#7<\/span>/, `${role}: its open parts, short, whole in their titles`);
    assert.doesNotMatch(one, /web#5/, "a closed part is not named");
    assert.doesNotMatch(one, /part of/, "it is a part of nothing");
    assert.match(factsOf(itemOf(html, G(4))), /part of <span class="code" title="gitlab:acme\/web#1">web#1<\/span>/);
    assert.match(factsOf(itemOf(html, G(6))), /part of <span class="code">gitlab:acme\/api#2<\/span>/, "a parent the read does not hold is still named, whole as a reference of no member is");
    const eight = factsOf(itemOf(html, G(8)));
    assert.equal((/parts (.*?)(?:; |$)/.exec(eight)?.[1].match(/class="code"/g) ?? []).length, 4, "at most four, as every line");
  }
  // An item with neither draws no such words: the read of #1254's facts with no hierarchy changes nothing.
  const plain = await page("project-roadmap", "id=web", data());
  assert.doesNotMatch(plain, /part of <span|parts <span/);
});

test("the lanes: each reference short with the whole one in its title, each item's lane badge, and every mark with its glyph and words", async () => {
  const html = await page("project-roadmap", "id=web", data());
  assert.match(html, /<a class="rg-i" draggable="false" href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb%231" title="github:acme\/web#1"><i class="gl-m gl-m--line tone-attention" role="img" aria-label="In review" title="In review">.*?<\/i><span>web#1<\/span><\/a>/);
  const one = itemOf(html, R(1));
  assert.match(one, /<span class="wf-tag" title="github:acme\/web!9"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-pr"><\/use><\/svg>pull request web!9 open<\/span>/, "an open pull request that closes it: the pr glyph, short, whole in its title");
  assert.match(one, /<span class="badge tone-attention"><svg class="ic" aria-hidden="true"><use href="#i-pr"><\/use><\/svg>In review<\/span>/, "its lane badge: In review, as Home's lane says it");
  const two = itemOf(html, R(2));
  assert.match(two, /<span class="wf-tag" title="github:acme\/web#1"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chain"><\/use><\/svg>blocked by web#1<\/span>/, "blocked: the chain and what blocks it");
  assert.match(two, /<span class="badge tone-idle"><svg class="ic" aria-hidden="true"><use href="#i-clock"><\/use><\/svg>Blocked<\/span>/, "the card's badge for one blocked");
  assert.doesNotMatch(html, /tone-failed/);
  assert.match(itemOf(html, R(3)), /<span class="badge tone-ok"><svg class="ic" aria-hidden="true"><use href="#i-done"><\/use><\/svg>Done<\/span>/, "closed on the forge: done");
  assert.match(itemOf(html, R(5)), /<span class="wf-tag"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-flag"><\/use><\/svg>pinned by you<\/span>/, "a pin: the flag, an operator's as theirs");
  assert.match(itemOf(html, R(5)), /Not started<\/span>/, "an item nothing holds has not started");
  assert.match(await page("project-roadmap", "id=web", data(), { role: "viewer" }), /<use href="#i-flag"><\/use><\/svg>pinned by a person<\/span>/, "a viewer reads a person's");
  // What it depends on and what depends on it: short, in pi-dispatch's facts.
  assert.match(factsOf(itemOf(html, R(3))), /depends on <span class="code" title="github:acme\/web#2">web#2<\/span>/);
  assert.match(factsOf(two), /needed by <span class="code" title="github:acme\/web#3">web#3<\/span>/);
  // The timeline's table keeps the whole reference in its title and says what each is doing, for a viewer and a phone too.
  const timeline = await page("project-roadmap", "id=web&view=timeline", data(), { role: "viewer" });
  const table = timeline.slice(timeline.indexOf("<table"));
  // Issue #1363: each the way to its item's own page.
  assert.match(table, /<a class="link" href="\/projects\/web\/roadmap\/github%3Aacme%2Fweb%235" title="github:acme\/web#5">[^<]+<\/a><\/td><td data-l="Lane">\w+, pinned<\/td>/);
  assert.match(table, /title="github:acme\/web#3">[^<]+<\/a><\/td><td data-l="Lane">[^<]+<\/td><td data-l="Now">closed on the forge<\/td>/);
  assert.match(table, /<td[^>]*>blocked<\/td>/);
});

test("the item reads first: Move and Pin fold behind a small Move under it, with the whole reference in the form; a viewer and a read-only console get none", async () => {
  const html = await page("project-roadmap", "id=web", data());
  const two = itemOf(html, R(2));
  assert.match(two, /<details class="wf-fold rm-move"><summary><svg class="ic ic--sm" aria-hidden="true"><use href="#i-chev-r"><\/use><\/svg><b class="sr">Move github:acme\/web#2<\/b><\/summary><div class="wf-fold__b"><span class="tk__acts">[\s\S]*?<\/span><p class="wf-sys__l">[\s\S]*?<div class="tk__acts" data-board-menu><form class="act" data-action="roadmap-move"/, "folded under the item, its whole reference said to a screen reader");
  // Issue #1294: the fold holds the Move menu (the first of Next: Down, To the bottom, and each other lane), each button a
  // form that names the whole reference.
  assert.deepEqual([...two.matchAll(/data-action="roadmap-move"[^]*?<button[^>]*>([^<]+)<\/button>/g)].map((b) => b[1]), ["Down", "To the bottom", "To Now", "To Later", "To Not planned"]);
  assert.match(two, /<input type="hidden" name="ref" value="github:acme\/web#2"><input type="hidden" name="lane" value="next"><input type="hidden" name="below" value="github:acme\/web#3">/, "the form names the whole reference");
  assert.match(two, /data-action="roadmap-pin"[\s\S]*<\/div><noscript><p class="wf-sys__l">Moving and pinning need JavaScript, as every change on the console does\.<\/p><\/noscript><\/div><\/details><\/li>$/, "Pin in the same row, inside the fold, and the sentence a browser without script reads");
  assert.equal((html.match(/<details class="wf-fold rm-move">/g) ?? []).length, 5, "one per item, what else is known of it");
  assert.equal((html.match(/<div class="tk__acts" data-board-menu>/g) ?? []).length, 4, "with a menu for each open one (Now, Next, Later and Not planned), none for the item closed on the forge");
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const other = await page("project-roadmap", "id=web", data(), opts);
    assert.match(itemOf(other, R(2)), /<b class="sr">More about github:acme\/web#2<\/b>/, "what is known of it, and nothing to press");
    assert.doesNotMatch(other, /data-board-menu|data-action="(?:roadmap-(?:move|pin|unpin)|goal-place)"/, JSON.stringify(opts));
  }
  // A long reference or title wraps inside its lane, the mark beside it, and the fold is drawn only when it is open.
  for (const rule of [/a\.rg-i\{[^}]*min-width: 0;/, /\.rg-i > span\{[^}]*overflow-wrap: anywhere;/, /\.rm-move\[open\]::details-content\{/]) assert.match(PAGE, rule);
});

test("the WorkRoadmapCalm card's layout: the rows, what pi suggests beside what changed, the rest of it, then each part only while the address names it; the timeline alone on its tab", async () => {
  const html = await page("project-roadmap", "id=web", data());
  assert.match(html, /<section id="p-wrc-road" data-panel>[\s\S]*?<div class="wf-cols wf-cols--even rg-two"><div class="wf-stack"><section id="p-wrc-tip" data-panel>[\s\S]*?<section id="p-wrc-changed" data-panel>[\s\S]*?<section id="p-wrc-rest" data-panel>[\s\S]*?<div class="rg-part"><section id="p-wrc-more" data-panel>/);
  const parts = html.slice(html.indexOf('<div class="rg-part">'));
  assert.deepEqual([...parts.matchAll(/<section id="([a-z-]+)" data-panel>/g)].map((m) => m[1]), ["p-wrc-more", "p-wrm-waiting", "p-wrm-decisions", "p-wrm-plan", "p-wrm-changed", "p-wrm-keep", "p-wrm-timeline", "p-wptc-chart", "p-wptc-you", "p-wptc-rest", "p-wptc-table"]);
  for (const id of ["p-wptc-chart", "p-wptc-you", "p-wptc-rest", "p-wptc-table"]) assert.ok(parts.includes(`<section id="${id}" data-panel></section>`), `${id}: the timeline's own cards draw nothing beside the lanes`);
  assert.match(PAGE, /\.rg-part > section:not\(:target\):not\(:has\(:target\)\):not\(\[data-part-open\]\)\{display: none;?\s*\}/, "a part is drawn while the address names it, or something in it, and stays when an update takes that away");
  // Each line of The rest of it that opens a part names one the page has.
  const rest = panel(html, "p-wrc-rest");
  for (const [, id] of rest.matchAll(/<a href="#([a-z-]+)"/g)) assert.ok(parts.includes(`<section id="${id}"`), id);
  assert.match(parts, /<section id="p-wrm-timeline" data-panel><div class="wf-card">[\s\S]*?<a class="link" href="\/projects\/web\/roadmap\?view=timeline">Open it<\/a>/, "a link from before finds the way to the timeline");
  const first = await page("project-roadmap", "id=web&view=timeline", data());
  assert.deepEqual([...first.matchAll(/<section id="(p-w(?:r|pt)[a-z-]+)" data-panel>/g)].map((m) => m[1]), ["p-wptc-chart", "p-wptc-you", "p-wptc-rest", "p-wrm-timeline", "p-wptc-table", "p-wrc-road", "p-wrc-tip", "p-wrc-changed", "p-wrc-rest", "p-wrc-more", "p-wrm-waiting", "p-wrm-decisions", "p-wrm-plan", "p-wrm-changed", "p-wrm-keep"]);
  assert.match(first, /<\/nav>\s*<section id="p-wptc-chart" data-panel>[\s\S]*?<section id="p-wptc-rest" data-panel>[\s\S]*?<\/section><div class="rg-part"><section id="p-wrm-timeline"/, "the timeline's cards on its tab, and each other part where a link names it");
  assert.match(PAGE, /@media \(max-width: 760px\) ?\{[\s\S]*\.rg-c--0\{display: none;?\s*\}/, "an empty lane takes no room on a phone");
});

test("the repository filter shortens its names as the references do, whole in their titles", async () => {
  const html = await page("project-roadmap", "id=web", data({ members: ["github:acme/web", LONG_MEMBER] }));
  assert.match(html, /<div class="seg" role="group" aria-label="Repositories"><a href="\/projects\/web\/roadmap" aria-current="page">Every repository<\/a><a href="\/projects\/web\/roadmap\?repo=github%3Aacme%2Fweb"><span title="github:acme\/web">acme\/web<\/span><\/a>/);
  assert.match(html, /<span title="github:northwind-platform\/checkout-api">northwind-platform\/checkout-api<\/span>/);
  assert.match(html, /title="github:acme\/web#2"><i [^>]*>.*?<\/i><span>acme\/web#2<\/span><\/a>/, "one forge, two owners: the owner stays");
});

test("the timeline is the server's: each row its short reference, whole in its title, its bar in the card's marks, a legend under it, and no seed for a script", async () => {
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, later: [R(5), `${LONG_MEMBER}#7`] } };
  const facts = { ...FACTS, items: [...FACTS.items, item(`${LONG_MEMBER}#7`, { member: LONG_MEMBER })], done: [{ ref: R(8), member: "github:acme/web", kind: "issue", createdAt: NOW - 5 * 86_400_000, closedAt: NOW - 86_400_000, reason: "completed", entered: null }] };
  const d = data({ members: ["github:acme/web", LONG_MEMBER], roadmap, facts });
  const html = await page("project-roadmap", "id=web&view=timeline", d);
  const svg = /<svg class="gt"[\s\S]*?<\/svg>/.exec(html)?.[0] ?? "";
  assert.ok(svg, "the timeline is drawn in the page");
  assert.doesNotMatch(html, /data-roadmap-seed/, "nothing is left for a script to draw");
  assert.match(svg, /<text class="gt-ref" x="10" y="[\d.]+"><title>github:acme\/web#1<\/title>acme\/web#1<\/text>/);
  assert.match(svg, /<title>github:northwind-platform\/checkout-api#7<\/title>northwind-platform\/checkout-api#7<\/text>/);
  assert.match(svg, /<text class="gt-note gt-note--now"[^>]*>pull request acme\/web!9 open<\/text>/, "the pull request that closes it, short");
  assert.match(svg, /<rect class="gt-b gt-b--blocked"[^>]* fill="url\(#wrm-gt-hatch\)"\/>/, "blocked, hatched");
  assert.match(svg, /<text class="gt-note gt-note--blocked"[^>]*>blocked by acme\/web#1<\/text>/);
  assert.match(svg, /<rect class="gt-b gt-b--fin"[^>]*\/><text class="gt-note gt-note--fin"[^>]*>✓ done 7 Oct<\/text>/, "the done bar, solid, with its check and its day");
  assert.match(svg, /<path class="gt-dep" d="M[\d.]+,[\d.]+ H[\d.]+ V[\d.]+ H[\d.]+" marker-end="url\(#wrm-gt-arr\)"\/>/, "what blocks #2 on the forge, solid");
  assert.match(svg, /<path class="gt-dep gt-dep--flow gt-dep--stuck" d="[^"]+" marker-end="url\(#wrm-gt-arr2\)"\/>/, "what the flow says #3 waits on, dashed, and from #2, which is blocked, in the attention tone");
  assert.doesNotMatch(svg, /style=/);
  const viewer = await page("project-roadmap", "id=web&view=timeline", d, { role: "viewer" });
  assert.match(viewer, /<text class="gt-note gt-note--plan"[^>]*>pinned by a person<\/text>/, "a pin is a person's to a viewer");
  // The legend: every mark the timeline draws, in the card's words, each swatch a rule of bundle.css.
  const legend = /<p class="rm-legend gt-legend">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
  for (const [key, words] of GANTT_LEGEND) {
    // Issue #1363: the two marks of a goal stand in the legend only where one is drawn.
    if (key === "crit" || key === "ms") {
      assert.ok(!legend.includes(words), `${key}: no goal is drawn here`);
      continue;
    }
    assert.ok(legend.includes(`<span><i class="gt-k gt-k--${key}"></i>${words}</span>`), key);
    assert.match(PULSE_CSS, new RegExp(`\\.gt-k--${key} \\{`), `${key}'s swatch is drawn`);
  }
  // The range: the whole roadmap, or two weeks from a week before today.
  assert.match(html, /<div class="seg" role="group" aria-label="Range"><a href="\/projects\/web\/roadmap\?view=timeline&amp;range=2w">2 weeks<\/a><a href="\/projects\/web\/roadmap\?view=timeline" aria-current="page">The whole roadmap<\/a><\/div>/);
  const two = await page("project-roadmap", "id=web&view=timeline&range=2w", d);
  assert.match(two, /aria-current="page">2 weeks<\/a>/);
  const weeks = [.../<text class="gt-wk"[^>]*>([^<]+)</g[Symbol.matchAll](/<svg class="gt"[\s\S]*?<\/svg>/.exec(two)[0])].map((w) => w[1]);
  assert.deepEqual(weeks, ["28 Sep", "5 Oct", "12 Oct", "19 Oct"], "whole weeks from the Monday a week before today (a Thursday) to the end of the week two weeks after it");
});

test("every project's timeline draws each reference by the server's one rule, a done bar solid, and the legend under it", async () => {
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, later: [R(5), `${LONG_MEMBER}#7`] } };
  const facts = { ...FACTS, items: [...FACTS.items, item(`${LONG_MEMBER}#7`, { member: LONG_MEMBER })], done: [{ ref: R(8), member: "github:acme/web", kind: "issue", createdAt: NOW - 5 * 86_400_000, closedAt: NOW - 86_400_000, reason: "completed", entered: null }] };
  const d = data({ members: ["github:acme/web", LONG_MEMBER], roadmap, facts });
  const fleet = (role = "operator") => page("projects-timeline", "", { now: NOW, snapshot: d.snapshot, roadmaps: { rows: [{ project: "web", read: d.roadmap }] } }, { role });
  const html = await fleet();
  const svg = fleetSvgOf(html);
  const labels = labelsOf(svg);
  assert.equal(labels[R(1)], "acme/web#1");
  assert.equal(labels[`${LONG_MEMBER}#7`], "northwind-platform/checkout-api#7");
  assert.equal(labels[R(8)], "acme/web#8", "a done row too");
  assert.match(svg, /<text class="gt-note gt-note--now"[^>]*>pull request acme\/web!9 open<\/text>/, "the pull request its note names");
  assert.match(svg, /<text class="gt-note gt-note--blocked"[^>]*>blocked by acme\/web#1<\/text>/, "what blocks it");
  assert.match(svg, /<text class="gt-note gt-note--plan"[^>]*>pinned by you<\/text>/);
  assert.match(fleetSvgOf(await fleet("viewer")), /<text class="gt-note gt-note--plan"[^>]*>pinned by a person<\/text>/);
  // A done bar and an item closed on the forge: solid in the ok tone, never faded.
  assert.match(svg, /<rect class="gt-b gt-b--fin"/);
  assert.match(PULSE_CSS, /\.gt-b--fin \{[^}]*fill: var\(--ok\)/);
  // The legend: every mark the chart draws, drawn by the server as classes and words (the CSP takes no style attribute).
  const legend = /<p class="rm-legend gt-legend">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "";
  assert.doesNotMatch(legend, /style=/);
  for (const [key, words] of GANTT_LEGEND) {
    // Issue #1363: the two marks of a goal stand in the legend only where one is drawn.
    if (key === "crit" || key === "ms") {
      assert.ok(!legend.includes(words), `${key}: no goal is drawn here`);
      continue;
    }
    assert.ok(legend.includes(`<span><i class="gt-k gt-k--${key}"></i>${words}</span>`), key);
    assert.match(PULSE_CSS, new RegExp(`\\.gt-k--${key} \\{`), `${key}'s swatch is drawn`);
  }
  // A reference is never cut where the drawing has room for it: the title gives way first.
  assert.doesNotMatch(svg, /<text class="gt-ref"[^>]*><title>[^<]+<\/title>[^<]*…<\/text>/);
});

test("the same tones and references on a project's Overview and the fleet's timeline", async () => {
  const home = await page("project-home", "id=web", { ...data(), waiting: null });
  const next = (h) => h.slice(h.indexOf('id="p-wprc-next"'), h.indexOf("</section>", h.indexOf('id="p-wprc-next"')));
  // Next has each open item with the Roadmap's own mark and what holds it up, its reference short.
  assert.match(next(home), /web#2<\/span><small>blocked by web#1<\/small>/);
  const roadmap = { ...ROADMAP, lanes: { ...ROADMAP.lanes, next: [R(5)] } };
  assert.match(next(await page("project-home", "id=web", { ...data({ roadmap }), waiting: null })), /aria-label="Not started"[^>]*><svg[^]*?<\/i><span>web#5<\/span><small>not started<\/small>/);
  // The fleet's timeline: each project's rows labelled by its own members.
  const fleet = labelsOf(fleetSvgOf(await page("projects-timeline", "", { now: NOW, snapshot: data().snapshot, roadmaps: { rows: [{ project: "web", read: data().roadmap }] } })));
  assert.equal(fleet[R(1)], "web#1");
});

test("a viewer is never called the person a roadmap waits for: every viewer's drawing of a roadmap, a list and a timeline says a person", () => {
  const root = new URL("./fixtures/console/", import.meta.url);
  const files = ["", "panels/"].flatMap((dir) => readdirSync(new URL(dir, root)).filter((name) => /^(?:project-roadmap|roadmap|lists|projects-(?:timeline|lists)).*\.viewer\.html$/.test(name)).map((name) => dir + name));
  assert.ok(files.length > 20, String(files.length));
  // What is not said of a person who decides: the page's name, the crumbs, what the page's own script does, and the lines for viewers.
  const allowed = [/ class="[^"]*"/g, / id="p-[^"]*"/g, /Needs you/g, /Where you are/g, /Updates paused while you edit[^<]*/g, /It shows when you are done here/g, /Your session ended[^<]*/g, /You (?:see|read) [^<]*/gi];
  for (const file of files) {
    const html = readFileSync(new URL(file, root), "utf8").replace(/<(script|style)\b[\s\S]*?<\/\1>/g, "");
    const at = html.indexOf("<main");
    const left = allowed.reduce((text, one) => text.replace(one, ""), at < 0 ? html : html.slice(at, html.indexOf("</main>")));
    assert.deepEqual([...left.matchAll(/[^<>"]*\b(?:you|yours?)\b[^<>"]*/gi)].map((m) => m[0].trim()), [], file);
  }
  // The words no drawing above holds, to each reader.
  const said = (you) => JSON.stringify([ROADMAP_KEEP_MODES.map(([, , what]) => what(you)), roadmapChangeWords(you), changeLines({ short: String, you }, { kind: "update", requests: 1 }).map((l) => l.title), changeLines({ short: String, you }, { kind: "update", changes: [{ ref: "x", from: "next", to: "now", outcome: "request" }] }).map((l) => l.extra)]);
  assert.doesNotMatch(said("a person"), /\byou/);
  assert.equal(said("you").match(/\byou\b/g).length, 6);
});
