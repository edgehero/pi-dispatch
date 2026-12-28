import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { roadmapModel } from "../src/console/panels/roadmap.mjs";

// Issue #1363: the Roadmap tab as the WorkRoadmap card draws it: each item's lane badge from its task's lane and what it cost so
// far, an operator's titles of the items pi-dispatch worked on (read for an operator's page alone), and What changed's Undo on the
// newest line of an item still where that change put it.

const NOW = Date.UTC(2026, 9, 8, 12);
const R = (n) => `github:acme/web#${n}`;
const card = (n, extra = {}) => ({ item: R(n), project: "web", ...extra });
function data({ work = null, titles = undefined, log = [], lanes = { now: [R(1), R(2)], next: [R(3)], later: [R(4)], notPlanned: [] } } = {}) {
  return {
    now: NOW,
    snapshot: { projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", goals: null, nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, triggers: { triggers: [] }, parked: [], ...(work === null ? {} : { work: { cards: work } }) },
    roadmap: { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: "web", lanes, why: { [R(3)]: "the flow's own words" }, forecast: {}, dependsOn: {} } }, proposal: null, pins: {}, last: null, log, facts: null },
    ...(titles === undefined ? {} : { roadmapTitles: titles }),
  };
}
async function page(d, { role = "operator", readOnly = false } = {}) {
  const parsed = parsePageQuery("project-roadmap", new URLSearchParams("id=web&view=timeline"));
  return String((await renderPage("project-roadmap", { query: parsed.query, session: { name: role === "operator" ? "ops" : "watcher", role }, data: d, readOnly, theme: null, maxStreams: 4 })).html);
}
const itemOf = (html, ref) => {
  // Issue #1674: the item's mark and title link to its own page; on the timeline's tab the rows stand beside it.
  const at = html.indexOf(`<a class="rg-i" draggable="false" href="/projects/web/roadmap/${encodeURIComponent(ref)}" title="${ref}">`);
  assert.ok(at > 0, `${ref} is drawn`);
  return html.slice(at, html.indexOf("</li>", at));
};

test("each item's lane badge is its task's lane, as Home names it, and pi-dispatch's facts say what it cost so far, for every role", async () => {
  const work = { review: [card(1, { spentMicros: 420_000 })], merge: [card(2)], line: [], work: [], you: [], done: [] };
  for (const role of ["operator", "viewer"]) {
    const html = await page(data({ work }), { role });
    assert.match(itemOf(html, R(1)), /<span class="badge tone-attention"><svg class="ic" aria-hidden="true"><use href="#i-pr"><\/use><\/svg>In review<\/span>/, role);
    assert.match(itemOf(html, R(1)), /<span title="\$0\.42">\$0\.42<\/span> spent/, `${role}: what it cost so far`);
    assert.match(itemOf(html, R(2)), />Ready to merge<\/span>/, role);
    assert.match(itemOf(html, R(3)), /<span class="badge tone-idle"><svg class="ic" aria-hidden="true"><use href="#i-clock"><\/use><\/svg>Not started<\/span>/, `${role}: no task of it yet`);
    assert.doesNotMatch(itemOf(html, R(2)), /spent/, `${role}: nothing spent, nothing said`);
  }
});

test("a title is an operator's, read for an operator's page alone and never for the Assistant's copy of it", async () => {
  const titles = { titles: { [R(1)]: "Export filters <in the API>", [R(3)]: "Rate limit docs page" } };
  const op = await page(data({ titles }));
  assert.match(itemOf(op, R(1)), /<span>Export filters &lt;in the API&gt;<\/span><\/a>/, "escaped, in place of the reference");
  assert.match(op, /<text class="gt-ttl"[^>]*>Export filters &lt;in the API&gt;<\/text>/, "and beside its row on the timeline");
  const viewer = await page(data({ titles }), { role: "viewer" });
  assert.doesNotMatch(viewer, /Export filters|Rate limit docs page/, "a viewer's page draws none, whatever data it is handed");
  // The read: an operator's load asks for the lanes' items; a viewer's, an agent's and the fleet chat's ask nothing.
  const asked = [];
  const roadmap = data().roadmap;
  const deps = { now: () => NOW, fleet: { snapshot: async () => data().snapshot, workTitles: async (items) => (asked.push(items), titles) }, roadmap: { read: async () => roadmap } };
  const load = (who) => loadPageData("project-roadmap", parsePageQuery("project-roadmap", new URLSearchParams("id=web")).query, deps, who);
  assert.deepEqual((await load({ role: "operator" })).roadmapTitles, titles);
  assert.deepEqual(asked, [[R(1), R(2), R(3), R(4)]], "every item of the lanes, once");
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) assert.equal((await load(who)).roadmapTitles, undefined, JSON.stringify(who));
  assert.equal(asked.length, 1, "never for anyone else");
  // And the page's model holds none for a viewer, whatever its data holds, so no part of the page can draw one.
  assert.deepEqual(roadmapModel({ query: { id: "web" }, role: "viewer", data: data({ titles }), now: NOW }).titles, {});
  assert.deepEqual(roadmapModel({ query: { id: "web" }, role: "operator", data: data({ titles }), now: NOW }).titles, titles.titles);
});

test("What changed: a line a change, newest first, and Undo on the newest line of an item still where that change put it", async () => {
  const log = [
    { at: "2026-10-08T11:00:00.000Z", outcome: "applied", kind: "person-move", ref: R(3), from: "now", to: "next", writer: { kind: "person", by: "alice" } },
    { at: "2026-10-08T10:00:00.000Z", outcome: "applied", applied: 2, clamped: 0, requests: 1, changes: [{ ref: R(3), from: "later", to: "now", kind: "next-later", outcome: "applied" }, { ref: R(4), from: "next", to: "later", kind: "next-later", outcome: "applied" }, { ref: R(2), from: "now", to: "later", kind: "out-of-now", outcome: "applied" }, { ref: R(9), from: "next", to: "now", kind: "into-now", outcome: "request" }], writer: { kind: "roadmap-job", jobId: "manual:roadmap-web:1" } },
  ];
  const html = await page(data({ log }));
  const panel = html.slice(html.indexOf('<section id="p-wrm-changed"'), html.indexOf("</section>", html.indexOf('<section id="p-wrm-changed"')));
  const lines = panel.split("<li>").slice(1);
  assert.deepEqual(lines.map((l) => /<b>([^<]+)<\/b>/.exec(l)[1]), ["web#3 Now to Next", "web#3 Later to Now", "web#4 Next to Later", "web#2 Now to Later", "web#9 Next to Now"]);
  assert.match(lines[0], /<small>alice, <time/, "who and when");
  assert.match(lines[0], /<input type="hidden" name="ref" value="github:acme\/web#3"><input type="hidden" name="lane" value="now"><input type="hidden" name="back" value="true" data-type="json"><button class="btn btn--sm btn--ghost" type="submit">Undo<\/button>/, "the newest, back where it was");
  assert.doesNotMatch(lines[1], /Undo/, "an older line of the same item has none");
  assert.match(lines[2], /<small>applied; the flow, run <a[^>]*>manual:roadmap-web:1<\/a>, <time[^]*name="lane" value="next"[^]*>Undo</, "an update's change still standing");
  assert.doesNotMatch(lines[3], /Undo/, "#2 stands in Now again, not where that change put it: nothing to undo");
  assert.match(lines[4], /<small>waits for you; the flow/, "a request: what became of it, no Undo");
  assert.doesNotMatch(lines[4], /Undo/);
  assert.match(lines[0], /; the flow&#39;s own words<\/small>/, "an operator reads the flow's reason for where it stands");
  for (const opts of [{ role: "viewer" }, { readOnly: true }]) {
    const other = await page(data({ log }), opts);
    const p = other.slice(other.indexOf('<section id="p-wrm-changed"'), other.indexOf("</section>", other.indexOf('<section id="p-wrm-changed"')));
    assert.doesNotMatch(p, /Undo|data-action/, JSON.stringify(opts));
    if (opts.role === "viewer") assert.doesNotMatch(p, /the flow&#39;s own words/, "a viewer reads no reason");
  }
});
