import assert from "node:assert/strict";
import { test } from "node:test";
import { judgeProjectView } from "@edgehero/pi-dispatch/project-view";
import { actionNamed } from "../src/console/actions.mjs";
import { html } from "../src/console/html.mjs";
import { loadPageData, PAGES } from "../src/console/pages.mjs";
import { CUSTOM_VIEW_WORDS as W } from "../src/console/project-view-custom-draw.mjs";
import { specFromForm } from "../src/console/project-view-form.mjs";
import { drawProjectViewPreview } from "../src/console/project-view-page.mjs";
import { livePanels } from "./helpers/project-page-goldens.mjs";
import { CUSTOM, CUSTOM_VIEWS, drawViews, PAGES_ON, viewsDeps } from "./helpers/project-views-page-goldens.mjs";

// Issue #1329: a page somebody drew, shown as a view of a project: where its frame points, what is posted to it and when neither is drawn.
const page = async (opts) => { const got = await drawViews({ views: CUSTOM_VIEWS, query: "&view=deps", ...opts }); assert.equal(got.status, 200); return got; };
const frameOf = (html) => /<iframe[^>]*>/.exec(html)?.[0] ?? null;
const attr = (tag, name) => new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1]?.replaceAll("&amp;", "&") ?? null;
const box = (html) => { const m = /<div hidden data-view-numbers="([^"]*)"><time datetime="">([^<]*)<\/time><pre>([^<]*)<\/pre><\/div>/.exec(html); return m === null ? null : { key: m[1], at: m[2], numbers: JSON.parse(m[3].replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&amp;", "&")) }; };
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
  assert.equal(frameOf(before["p-wv-custom"]) !== null && before["p-wv-custom"] === after["p-wv-custom"], true);
  assert.notEqual(before["p-wv-numbers"], after["p-wv-numbers"]);
  assert.equal(box(before["p-wv-custom"]), null);
  assert.equal(box(before["p-wv-numbers"]).key, "web/deps");
});

test("operator and viewer get the same numbers, with no title in them; an agent's copy has neither frame nor numbers", async () => {
  const [operator, viewer, agent] = await Promise.all(["operator", "viewer", "agent"].map((role) => page({ role })));
  const numbers = box(operator.html).numbers;
  assert.deepEqual(numbers, box(viewer.html).numbers);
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
  const with_ = await adopt(async (_project, _entry, how) => { asked = how; return html`<p>drawn</p>`; });
  assert.deepEqual([String(with_.diff), said(with_), asked], ["<p>drawn</p>", 0, { words: ["Merge"], kept: false }]);
  for (const none of [null, async () => null, async () => { throw new Error("late"); }]) assert.equal(said(await adopt(none)), 1);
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
