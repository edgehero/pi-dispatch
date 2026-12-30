import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeProjectView } from "@edgehero/pi-dispatch/project-view";
import { actionNamed } from "../src/console/actions.mjs";
import { agentProjectViews } from "../src/agent-read.mjs";
import { html } from "../src/console/html.mjs";
import { makeLiveHub } from "../src/console/live.mjs";
import { loadPageData, pagePanels, PAGES } from "../src/console/pages.mjs";
import { CUSTOM_VIEW_WORDS as W } from "../src/console/project-view-custom-draw.mjs";
import { CUSTOM_VIEW_OFF } from "../src/console/project-view-custom.mjs";
import { specFromForm } from "../src/console/project-view-form.mjs";
import { drawProjectViewPreview } from "../src/console/project-view-page.mjs";
import { livePanels } from "./helpers/project-page-goldens.mjs";
import { CUSTOM, CUSTOM_VIEWS, drawViews, PAGES_ON, viewsDeps } from "./helpers/project-views-page-goldens.mjs";

// Issue #1329: a page somebody drew, shown as a view of a project: where its frame points, what is posted to it and when neither is drawn.
const page = async (opts) => { const got = await drawViews({ views: CUSTOM_VIEWS, query: "&view=deps", ...opts }); assert.equal(got.status, 200); return got; };
const frameOf = (html) => /<iframe[^>]*>/.exec(html)?.[0] ?? null;
const attr = (tag, name) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1]?.replaceAll("&amp;", "&") ?? null;
const box = (html) => { const m = /<div hidden data-view-numbers="([^"]*)"><time datetime=""(?: data-time="exact")?>([^<]*)<\/time><pre>([^<]*)<\/pre><\/div>/.exec(html); return m === null ? null : { key: m[1], at: m[2], numbers: JSON.parse(m[3].replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&")) }; };
const run = (over) => ({ projects: { projects: [{ id: "web", members: ["github:acme/web"], ...over }] } });

test("the frame is sealed, points at the page of whoever made the view, and asks as the view it is", async () => {
  const of = async (view) => frameOf((await page({ query: `&view=${view}` })).html);
  const deps = await of("deps");
  assert.deepEqual([attr(deps, "sandbox"), attr(deps, "referrerpolicy"), attr(deps, "data-view-frame"), attr(deps, "data-asked-by"), attr(deps, "src")], ["allow-scripts", "no-referrer", "web/deps", "project=web&view=deps", null]);
  assert.match(attr(deps, "data-src"), /^\/api\/artifact\/frame\?resident=triage&name=deps\.html/);
  const kept = `/api/artifact/frame?project=web&view=release-map&page=${CUSTOM.run.spec.page.sha256}`;
  assert.equal(attr(await of("release-map"), "data-src"), kept, "the copy a person adopted, not the run's file");
  assert.equal(attr(await of("ours"), "data-src"), `/api/artifact/frame?project=web&view=ours&page=${CUSTOM.file.page}`);
});

test("new numbers are drawn in a panel of their own, so the frame's panel never changes with them", async () => {
  const deps = async (over) => livePanels("project-views", "id=web&view=deps", await viewsDeps({ views: CUSTOM_VIEWS, ...over }));
  const before = await deps();
  const after = await deps({ list: [] });
  assert.equal(frameOf(before["p-wvc-view"]) !== null && before["p-wvc-view"] === after["p-wvc-view"], true);
  assert.notEqual(before["p-wvc-numbers"], after["p-wvc-numbers"]);
  // Nor with the time of a read, nor with one that failed: a panel drawn again loads its frame again, and the page would start over.
  const base = await viewsDeps({ views: CUSTOM_VIEWS });
  const later = await livePanels("project-views", "id=web&view=deps", { ...base, now: () => base.now() + 3_600_000 });
  assert.equal(later["p-wvc-view"], before["p-wvc-view"]);
  const unread = await livePanels("project-views", "id=web&view=deps", { ...base, fleet: { ...base.fleet, work: async () => { throw new Error("down"); }, snapshot: async (...args) => ({ ...(await base.fleet.snapshot(...args)), work: null }) } });
  assert.match(unread["p-wvc-numbers"], /could not be read/);
  assert.equal(unread["p-wvc-view"], before["p-wvc-view"]);
  assert.equal(box(before["p-wvc-view"]), null);
  assert.equal(box(before["p-wvc-numbers"]).key, "web/deps");
});

test("operator and viewer get the same numbers, with no title in them; an agent's copy has neither frame nor numbers", async () => {
  const [operator, viewer, agent] = await Promise.all(["operator", "viewer", "agent"].map((role) => page({ role })));
  const numbers = box(operator.html).numbers;
  assert.deepEqual(numbers, box(viewer.html).numbers);
  // The viewer's copy of the view leaves words out, and still opens the same page.
  assert.equal(attr(frameOf(viewer.html), "data-src"), attr(frameOf(operator.html), "data-src"));
  assert.match(attr(frameOf(viewer.html), "data-src"), /name=deps\.html/);
  assert.doesNotMatch(agent.html, /deps\.html/);
  assert.ok(numbers.rows.length > 0 && numbers.rows.every((r) => !("title" in r)));
  assert.equal(frameOf(agent.html) ?? box(agent.html), null);
  // A viewer's page names the view by its id: its title is a person's or a model's words.
  assert.ok(!viewer.html.includes("Dependency upgrade") && frameOf(viewer.html).includes("deps, a page triage drew"));
});

test("each switch that is off, and an automation that is gone, draws no frame and gives no numbers, and says why", async () => {
  const cases = [
    [{ settings: { ...PAGES_ON, scripts: false } }, W.scripts], [{ settings: { ...PAGES_ON, renderHtml: false } }, W.scripts], [{ settings: { ...PAGES_ON, customViews: false } }, W.host],
    [{ snapshot: run({ optOut: ["custom-views"] }) }, W.project], [{ snapshot: { projects: { unreadable: "invalid" } } }, W.noProject],
    [{ snapshot: { residents: { state: "ok", rows: [] } } }, "no always-on automation of this project"], [{ snapshot: { residents: { state: "ok", rows: [{ name: "triage", entry: { project: "api" } }] } } }, "no always-on automation of this project"],
    [{ snapshot: { residents: { state: "unreadable" } } }, "could not be read"],
  ];
  for (const [over, why] of cases) {
    const opened = [];
    const { html } = await page({ ...over, opened });
    assert.equal(frameOf(html) ?? box(html), null, why);
    assert.ok(html.replaceAll("&#39;", "'").includes(why), why);
    assert.deepEqual(opened, [], "and nobody opened it");
  }
});

test("a person's own load of the page counts as an opening, and nothing else does", async () => {
  const opens = async (opts) => { const opened = []; await page({ ...opts, opened }); return opened; };
  assert.deepEqual(await opens({}), ["web/deps"]);
  assert.deepEqual(await opens({ role: "viewer" }), ["web/deps"]);
  assert.deepEqual(await opens({ query: "" }), ["web/deps"], "the view the project opens with");
  for (const [what, opts] of Object.entries({ agent: { role: "agent" }, "a read-only console": { readOnly: true }, "another view": { query: "&view=task-table" }, "a form": { query: "&form=work.custom" } })) assert.deepEqual(await opens(opts), [], what);
  // An open page that refreshes itself, as the live stream loads it for each kind of reader.
  for (const [who, times] of [[{ role: "viewer" }, 1], [{ role: "viewer", live: true }, 0], [{ role: "agent", live: true }, 0], [{ live: true }, 0]]) {
    const opened = [];
    const got = await loadPageData("project-views", { id: "web", view: "deps" }, await viewsDeps({ views: CUSTOM_VIEWS, opened }), { readOnly: false, ...who });
    assert.equal(got.projectViews.views.length > 0, true);
    assert.equal(opened.length, times, JSON.stringify(who));
  }
  // How often is an operator's to read.
  assert.match((await page({})).html, /Opened 12 times\./);
  assert.doesNotMatch((await page({ role: "viewer" })).html, /Opened \d/);
});

test("the preview of Adopt shows the run's own file, still and unable to ask, with the numbers in it and the console's own words pointed out", async () => {
  const deps = await viewsDeps({ views: CUSTOM_VIEWS });
  const entry = { id: "release-map", spec: { ...CUSTOM.run.spec, page: { run: "gh-77c1", name: "map.html", host: "mini2" } }, by: CUSTOM.run.by };
  const html = String(await drawProjectViewPreview(deps, "web", entry, { pages: PAGES, words: ["Approve", "<b>Merge"] }));
  const frame = frameOf(html);
  assert.deepEqual([attr(frame, "data-src"), / data-view-fixed/.test(frame), attr(frame, "data-asked-by"), attr(frame, "sandbox")], ["/api/artifact/frame?id=gh-77c1&name=map.html&host=mini2", true, null, "allow-scripts"]);
  assert.equal(box(html).numbers.source, "runs");
  assert.match(html, /class="vwc__lint"[^]*It says &quot;Approve&quot; and &quot;&lt;b&gt;Merge&quot;/);
  assert.ok(html.includes("Its buttons do nothing here."));
  // A change of a view that keeps its page shows the kept copy: the run's file may be gone by then.
  assert.match(attr(frameOf(String(await drawProjectViewPreview(deps, "web", CUSTOM.run, { pages: PAGES, kept: true }))), "data-src"), /\?project=web&view=release-map&page=5{64}$/);
  const off = String(await drawProjectViewPreview({ ...deps, artifactSettings: () => ({ ...PAGES_ON, scripts: false }) }, "web", entry, { pages: PAGES }));
  assert.equal(frameOf(off), null);
});

test("a proposal shows no frame before that, and Adopt says the page's deciding words once: over the drawing, or in the lines where there is none", async () => {
  const { html: asked_ } = await page({ query: `&proposal=${"e".repeat(16)}` });
  assert.equal(frameOf(asked_) ?? box(asked_), null);
  assert.match(asked_, /a page triage keeps\. Adopt shows it to you/);
  const ctx = (draw) => ({
    session: { name: "ops", role: "operator" },
    a: {
      paths: { projectsFile: "p.json" }, rm: { readProjects: () => ({ projects: [{ id: "web", members: ["github:acme/web"] }] }) }, projectViews: { read: async () => CUSTOM_VIEWS }, artifactSettings: () => PAGES_ON,
      readViewPage: async () => ({ text: "<button>Merge</button>", sha256: "5".repeat(64) }), ...(draw === null ? {} : { drawProjectView: draw }),
    },
  });
  const adopt = (draw) => actionNamed("project-view-adopt").preview({ project: "web", proposal: "e".repeat(16) }, ctx(draw));
  const said = (out) => out.summary.filter((l) => l.startsWith("It says Merge")).length;
  let asked = null;
  const with_ = await adopt(async (_project, _entry, how) => { asked = how; return html`<iframe class="vwc__if"></iframe>`; });
  assert.deepEqual([String(with_.look), said(with_), asked], ['<iframe class="vwc__if"></iframe>', 0, { words: ["Merge"], kept: false }]);
  assert.equal(said(await adopt(null)), 1, "a tool's answer has no drawing");
  // What a person agrees to is the page: one that could not be drawn for them is not asked about, and a view of the console's own parts is.
  for (const none of [async () => null, async () => html`<p>The machines could not be read, so its page is not shown now.</p>`, async () => { throw new Error("late"); }]) assert.match((await adopt(none)).refusal, /the page could not be drawn for you to look at.*nothing was changed; try again/);
  const own = { ...CUSTOM_VIEWS, proposals: CUSTOM_VIEWS.proposals.map((p) => ({ ...p, spec: { id: p.id, layout: "counts", source: "work" } })) };
  const plain = ctx(async () => null); plain.a.projectViews = { read: async () => own };
  assert.equal((await actionNamed("project-view-adopt").preview({ project: "web", proposal: "e".repeat(16) }, plain)).refusal, undefined);
});

test("a proposal offers Adopt only where the press could do more than be refused, and says which switch is off", async () => {
  const proposed = async (opts) => { const got = (await page({ query: `&proposal=${CUSTOM_VIEWS.proposals[0].key}`, ...opts })).html; return /id="p-wvc-view"[^]*?<\/section>/.exec(got)[0]; };
  assert.match(await proposed({}), /data-action="project-view-adopt"/);
  const cases = { scripts: [{ settings: { ...PAGES_ON, scripts: false } }, CUSTOM_VIEW_OFF.scripts], host: [{ settings: { ...PAGES_ON, customViews: false } }, CUSTOM_VIEW_OFF.host], project: [{ snapshot: run({ optOut: ["custom-views"] }) }, CUSTOM_VIEW_OFF.project] };
  for (const [what, [opts, words]] of Object.entries(cases)) {
    const got = (await proposed(opts)).replaceAll("&#39;", "'");
    assert.doesNotMatch(got, /data-action="project-view-adopt"/, what);
    assert.match(got, /data-action="project-view-dismiss"/, what);
    assert.ok(got.includes(words) && got.includes("Until then it cannot be adopted here."), what);
  }
  const viewer = await proposed({ role: "viewer" });
  assert.match(viewer, /An operator is shown it with the project&#39;s numbers before they adopt it\./);
  assert.doesNotMatch(viewer, /Adopt shows it to you|See it drawn/);
});

test("a preview's numbers are its own: under another name than the standing view's, and said to be missing or partial where they are", async () => {
  const deps = await viewsDeps({ views: CUSTOM_VIEWS });
  const [standing] = CUSTOM_VIEWS.views.filter((v) => v.id === "deps");
  const preview = async (more = {}) => String(await drawProjectViewPreview({ ...deps, ...more }, "web", standing, { pages: PAGES }));
  const got = await preview();
  assert.deepEqual([box(got).key, attr(frameOf(got), "data-view-frame")], ["preview:web/deps", "preview:web/deps"]);
  assert.equal(attr(frameOf((await page({})).html), "data-view-frame"), "web/deps");
  assert.match(got, /with the numbers of now/);
  const snapshot = async (...args) => ({ ...(await deps.fleet.snapshot(...args)), work: null });
  const none = await preview({ fleet: { ...deps.fleet, snapshot } });
  assert.notEqual(frameOf(none), null);
  assert.equal(box(none), null);
  assert.match(none, /drawn by triage, without its numbers\.<\/b> This is the page as it would show, but its numbers could not be read now, so it has none here\./);
  assert.doesNotMatch(none, /numbers of now|numbers from pi-dispatch/);
});

test("an agent reads whose page a view shows and never the name its file was given", () => {
  const got = agentProjectViews({ views: CUSTOM_VIEWS.views, proposals: CUSTOM_VIEWS.proposals, names: {} });
  assert.deepEqual(got.proposals[0].spec.page, { resident: "triage" });
  assert.deepEqual([got.views[0].spec.page, got.views.find((v) => v.id === "release-map").spec.page.name], [{ resident: "triage" }, undefined]);
  assert.doesNotMatch(JSON.stringify(got), /\.html/);
});

test("the form keeps the copy a person adopted while the page it names is the same, and none for another file", () => {
  const { spec } = CUSTOM.run;
  const body = { source: "runs", layout: "custom", view: "release-map", title: spec.title, pageBy: "run", pageOf: " gh-77c1 ", pageName: "map.html", pageHost: "", sort: "-started", limit: "50" };
  assert.deepEqual(specFromForm(body, spec).page, spec.page);
  assert.deepEqual(specFromForm({ ...body, pageName: "other.html" }, spec).page, { run: "gh-77c1", name: "other.html" });
  assert.deepEqual(specFromForm({ ...body, pageHost: "mini2" }, spec).page, { run: "gh-77c1", name: "map.html", host: "mini2" });
  assert.deepEqual(specFromForm({ ...body, pageBy: "resident", pageOf: "triage" }, spec).page, { resident: "triage", name: "map.html" });
  assert.equal(judgeProjectView(specFromForm({ ...body, pageOf: "", pageName: "" })).ok, false);
  assert.equal(Object.hasOwn(specFromForm({ ...body, layout: "table" }, spec), "page"), false);
});

test("a change to a work record is in the frame's numbers within 2 s, on Views and on Overview alike", async () => {
  for (const [name, query, panel] of [["project-views", { id: "web", view: "deps" }, "p-wvc-numbers"], ["project-home", { id: "web" }, "p-wprc-numbers"]]) {
    const base = await viewsDeps({ views: { ...CUSTOM_VIEWS, default: "deps" } });
    let clock = base.now(), done = false, kept = null;
    const fleet = { ...base.fleet, // As the reader keeps the lanes: a second for whoever asks so, else fifteen (console-tasks.test.mjs holds the reader to it).
      snapshot: async (opts = {}) => {
        const got = await base.fleet.snapshot(opts);
        if (kept === null || clock >= kept.at + (opts.workQuick === true ? 1000 : 15_000)) kept = { at: clock, work: done ? { ...got.work, cards: {}, items: [] } : got.work };
        return { ...got, work: kept.work };
      } };
    const seen = [];
    const hub = makeLiveHub({
      loadPageData: (page, q, who) => loadPageData(page, q, { ...base, now: () => clock, fleet }, who),
      pagePanels: async (page, ctx) => { const panels = await pagePanels(page, ctx); seen.push(box(String(panels.find((p) => p.id === panel).html))?.numbers.rows.length); return panels; },
      peekSession: (id) => ({ id }), readTokens: () => ({ file: { tokens: [] } }), endedReason: () => null, now: () => clock, log: () => {}, random: () => Buffer.from("cafebabe", "hex"),
      timers: { setTimeout: () => ({ unref() {} }), clearTimeout() {}, setInterval: () => ({ unref() {} }), clearInterval() {} },
    });
    hub.subscribe({ res: { write: () => true, on() {}, once() {}, end() {}, destroy() {}, writableLength: 0 }, sessionId: "s1", session: { name: "ops", role: "operator" }, page: name, query });
    await hub.tick();
    assert.ok(seen.at(-1) > 0, `${name}: ${seen}`);
    done = true;
    for (let i = 0; i < 2; i++) { clock += 1000; await hub.tick(); }
    assert.equal(seen.at(-1), 0, `${name}: ${seen}`);
    hub.close();
  }
});
