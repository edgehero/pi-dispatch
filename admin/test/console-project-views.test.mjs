import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_SOURCES, PROJECT_VIEW_SOURCE_IDS, judgeProjectView } from "@edgehero/pi-dispatch/project-view";
import { actionNamed } from "../src/console/actions.mjs";
import { hrefOf, projectViewsAddressOf } from "../src/console/addresses.mjs";
import { parsePageQuery, returnPathOf } from "../src/console/pages.mjs";
import { PROPOSALS_DRAWN, PROJECT_VIEWS_WORDS as W, viewsWanted } from "../src/console/panels/project-views.mjs";
import { isViewForm, specFromForm, VIEW_FORM_FIELDS, VIEW_FORM_FIRST, viewFormKey, viewFormOf, viewIdFrom } from "../src/console/project-view-form.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { VIEW_SPECS } from "./helpers/project-view-goldens.mjs";
import { BROKEN, drawViews, MANY_VIEWS, PROPOSAL, VIEWS } from "./helpers/project-views-page-goldens.mjs";

// Issue #1328: a project's Views page, drawn from what the page's own loader reads, and the form New view and Change share.
const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`<section id="${id}"`); assert.ok(at >= 0, id); const next = page.indexOf('<section id="p-', at + 10); return page.slice(at, next < 0 ? page.indexOf("</main>", at) : next); };
const drawn = (page, id) => !page.includes(`<section id="${id}" data-panel></section>`);
const page = async (opts) => { const got = await drawViews(opts); assert.equal(got.status, 200); return got; };
const forms = (html, action) => [...html.matchAll(new RegExp(`<form[^>]*data-action="${action}"[^]*?</form>`, "g"))].map((m) => m[0]);
const hidden = (form) => Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const SHAPES = ["p-wv-view", "p-wv-matrix", "p-wv-timeline", "p-wv-board", "p-wv-counts", "p-wv-resident"];
const held = (id) => VIEWS.views.find((v) => v.id === id);

/** What a browser sends of the New view form: `bodyOf` reads its hidden fields, its boxes, its lists and what is ticked. */
function sentBy(form) {
  const body = hidden(form);
  for (const m of form.matchAll(/<input (?![^>]*type="(?:hidden|checkbox)")[^>]*name="([^"]+)"[^>]*>/g)) body[m[1]] = /value="([^"]*)"/.exec(m[0])?.[1] ?? "";
  for (const m of form.matchAll(/<textarea[^>]*name="([^"]+)"[^>]*>([^<]*)<\/textarea>/g)) body[m[1]] = m[2].replace(/^\n/, "");
  for (const m of form.matchAll(/<select[^>]*name="([^"]+)"[^>]*>([^]*?)<\/select>/g)) body[m[1]] = /<option value="([^"]*)" selected/.exec(m[2])?.[1] ?? /<option value="([^"]*)"/.exec(m[2])?.[1];
  for (const m of form.matchAll(/data-in-list="([^"]+)"[^>]*value="([^"]*)"( checked)?/g)) { body[m[1]] ??= []; if (m[3]) body[m[1]].push(m[2]); }
  return Object.fromEntries(Object.entries(body).filter(([, v]) => v !== "" && !(Array.isArray(v) && v.length === 0)));
}

test("the page draws one view, in the panel of its shape, and with none named the one the project opens with", async () => {
  for (const [view, id, name] of [[null, "p-wv-view", "Exports migration"], ["lag", "p-wv-matrix", "lag"], ["task-time", "p-wv-timeline", "task-time"], ["in-review-by-repo", "p-wv-board", "Work by repository"], ["lanes", "p-wv-counts", "lanes"], ["its-page", "p-wv-resident", "its-page"], ["work-board", "p-wv-board", "The work board"]]) {
    const { html } = await page({ query: view === null ? "" : `&view=${view}` });
    assert.deepEqual(SHAPES.filter((s) => drawn(html, s)), [id], view ?? "the default");
    assert.ok(textOf(panel(html, id)).startsWith(name), textOf(panel(html, id)).slice(0, 80));
    const tab = /<a href="([^"]*)" aria-current="page"/.exec(html.slice(html.indexOf('aria-label="Project views"')))[1];
    assert.equal(tab, hrefOf("project-views", { id: "web", view: view ?? "task-table" }).replaceAll("&", "&amp;"), "its own tab is the one marked");
  }
});

test("Change, Delete and Open the project with it stand where they can be done, and where they cannot the page says why", async () => {
  const shape = async (view, opts = {}) => panel((await page({ query: `&view=${view}`, ...opts })).html, "p-wv-shape");
  const own = await shape("lag");
  assert.deepEqual(hidden(forms(own, "project-view-delete")[0]), { project: "web", view: "lag", digest: held("lag").digest });
  assert.deepEqual(hidden(forms(own, "project-view-default")[0]), { project: "web", view: "lag" });
  assert.ok(own.includes(`form=${viewFormKey("work", "matrix")}#p-wv-form`));
  const board = await shape("work-board");
  assert.ok(textOf(board).includes(W.builtIn) && forms(board, "project-view-delete").length === 0 && !/form=/.test(board));
  assert.equal(forms(board, "project-view-default").length, 1);
  const file = await shape("runs-by-outcome");
  assert.ok(textOf(file).includes(W.file) && forms(file, "project-view-delete").length === 0);
  const chosen = await shape("task-table");
  assert.ok(forms(chosen, "project-view-default").length === 0 && textOf(chosen).includes("The project opens with this view."));
  // Not known which one it opens with: no button that would act on it.
  const lost = (await page({ views: null })).html;
  assert.doesNotMatch(lost, /data-action="project-view-/);
  assert.ok(textOf(panel(lost, "p-wv-form")).includes(W.formUnread));
  assert.doesNotMatch(textOf(panel(lost, "p-wv-all")), /The project opens with it\. A project/);
});

test("New view's form has the source's own fields and no other, for every source and shape", async () => {
  for (const source of PROJECT_VIEW_SOURCE_IDS) {
    for (const layout of PROJECT_VIEW_SOURCES[source].layouts) {
      const form = forms((await page({ query: `&form=${source}.${layout}` })).html, "project-view-set")[0];
      const names = new Set([...form.matchAll(/ name="([^"]+)"/g)].map((m) => m[1]));
      const filters = [...names].filter((n) => n.startsWith("filter_")).map((n) => n.slice(7));
      assert.deepEqual(filters.sort(), Object.keys(PROJECT_VIEW_SOURCES[source].filter).sort(), `${source}.${layout}`);
      assert.deepEqual([...form.matchAll(/data-in-list="columns"[^>]*value="([^"]*)"/g)].map((m) => m[1]), layout === "table" ? Object.keys(PROJECT_VIEW_SOURCES[source].columns) : [], `${source}.${layout}`);
      for (const n of names) assert.ok(n === "project" || n === "digest" || VIEW_FORM_FIELDS.includes(n), `${n} is a field the action takes`);
      assert.doesNotMatch(form, /milestone|labels?"/);
      // As it stands, with a name written and the one name it needs, it is a view the one validator takes.
      const body = { ...sentBy(form), title: "Mine", ...(PROJECT_VIEW_SOURCES[source].needs ? { filter_resident: "triage" } : {}), ...(layout === "custom" ? { pageOf: "triage", pageName: "deps.html" } : {}) };
      assert.ok(isViewForm(body));
      const judged = judgeProjectView(specFromForm(body));
      assert.equal(judged.ok, true, `${source}.${layout}: ${judged.field} ${judged.rule}`);
      assert.deepEqual([judged.view.id, judged.view.source, judged.view.layout], ["mine", source, layout]);
    }
  }
});

test("Change sends back the very view where nothing was changed, its columns' order and labels and its filter kept", async () => {
  for (const { id, spec } of VIEWS.views.filter((v) => v.spec !== null && v.by?.kind !== "repository")) {
    const form = forms((await page({ query: `&view=${id}&form=${viewFormKey(spec.source, spec.layout)}` })).html, "project-view-set")[0];
    const body = sentBy(form);
    assert.equal(body.digest, held(id).digest);
    const judged = judgeProjectView(specFromForm(body, spec));
    assert.deepEqual(judged.view, spec, id);
  }
  const { spec } = held("task-table");
  const body = { source: "work", layout: "table", view: "task-table", title: "Exports migration", columns: ["title", "item", "lane"] };
  assert.deepEqual(specFromForm(body, spec).columns, [{ field: "item", label: "Which task" }, "title", "lane"], "the kept ones in their order with their label, the new one last");
  const two = { ...spec, filter: { lane: ["you", "work"], repository: ["acme/web"] } };
  assert.deepEqual(specFromForm({ ...body, filter_lane: ["work", "you"], filter_repository: "acme/web\r\n" }, two).filter, { lane: ["work", "you"], repository: ["acme/web"] });
});

test("what the form sends is previewed and refused in words: a view that changed since, a name taken, a field left out", async () => {
  const set = actionNamed("project-view-set");
  const state = { ...VIEWS };
  const ctx = { session: { name: "ops", role: "operator" }, a: { paths: { projectsFile: "p.json" }, rm: { readProjects: () => ({ projects: [{ id: "web", members: ["github:acme/web"] }] }) }, projectViews: { read: async () => state } } };
  const body = { project: "web", source: "work", layout: "table", title: "Exports migration", view: "task-table", digest: held("task-table").digest, columns: ["item", "title"] };
  const out = await set.preview(body, ctx);
  assert.equal(out.payload.spec.id, "task-table");
  assert.deepEqual(out.payload.spec.columns, [{ field: "item", label: "Which task" }, "title"]);
  assert.match((await set.preview({ ...body, digest: "0".repeat(16) }, ctx)).refusal, /changed or went since this page was drawn/);
  assert.match((await set.preview({ ...body, view: undefined, digest: undefined, title: "lag" }, ctx)).refusal, /has a view called lag/);
  assert.match((await set.preview({ ...body, view: "gone-now", digest: "0".repeat(16) }, ctx)).refusal, /changed or went/);
  assert.match((await set.preview({ project: "web", source: "resident", layout: "table", title: "x" }, ctx)).refusal, /resident/);
  assert.match((await set.preview({ project: "web", source: "work", layout: "table", title: "" }, ctx)).refusal, /id/);
  // A field of no source is not taken at all.
  assert.ok(!set.fields.includes("filter_milestone") && set.fields.includes("filter_lane"));
});

test("a proposal says who asks and what adopting would replace; the first ones are drawn, each other opens alone", async () => {
  const { html } = await page();
  const list = panel(html, "p-wv-proposed");
  assert.equal(list.match(/<li class="vw-prop">/g).length, 3);
  assert.match(textOf(list), /made by run gh-77c1,.*made through the Assistant,.*made by triage,/);
  assert.match(textOf(list), /The project has a view called lag: adopting this one replaces it\./);
  assert.equal(list.match(/See it drawn/g).length, 3 - PROPOSALS_DRAWN);
  const adopt = forms(list, "project-view-adopt").map(hidden);
  assert.deepEqual(adopt.map((f) => f.replace ?? null), [null, "yes", "yes"]);
  assert.deepEqual(adopt[0], { project: "web", proposal: PROPOSAL.key, digest: PROPOSAL.digest });
  assert.equal(forms(list, "project-view-dismiss").length, 3);
  const alone = (await page({ query: `&proposal=${"c".repeat(16)}` })).html;
  assert.ok(textOf(panel(alone, "p-wv-view")).includes("own words and numbers") && !drawn(alone, "p-wv-proposed"));
  assert.ok(textOf(panel((await page({ query: `&proposal=${"f".repeat(16)}` })).html, "p-wv-view")).includes(W.proposalGone));
  assert.equal(viewsWanted(MANY_VIEWS, {}).length, 1 + PROPOSALS_DRAWN, "twenty that wait are not twenty reads");
});

test("a view this release cannot read stands in its place with Delete, and takes no page down", async () => {
  const { html } = await page();
  const row = panel(html, "p-wv-all").split("<li>").find((l) => l.includes("<b>weekly</b>"));
  assert.match(textOf(row), /This release cannot draw this view: its layout must be one of board, table, timeline, matrix, counts\. ?It is kept as it is/);
  assert.deepEqual(hidden(forms(row, "project-view-delete")[0]), { project: "web", view: "weekly", digest: BROKEN.digest });
  const alone = await page({ query: "&view=weekly" });
  assert.ok(textOf(panel(alone.html, "p-wv-view")).includes("cannot draw this view") && forms(panel(alone.html, "p-wv-shape"), "project-view-delete").length === 1);
  const form = (await page({ query: "&view=weekly&form=work.table" })).html;
  assert.equal(forms(form, "project-view-set").length, 0);
});

test("a viewer and an agent's token read ids and shapes: no title, label, name of a person or presses, in the page's data neither", async () => {
  const words = ["Exports migration", "Which part of the migration lags", "Which task", "made by sam", "adopted by sam", "Two support issues wait"];
  for (const role of ["viewer", "agent"]) {
    for (const query of ["", "&view=lag", "&view=its-page", `&proposal=${PROPOSAL.key}`, `&form=${VIEW_FORM_FIRST}`]) {
      const got = await page({ role, query });
      for (const w of words) {
        assert.ok(!got.html.includes(w), `${role}${query}: ${w}`);
        if (!w.includes(" by ")) assert.ok(!JSON.stringify(got.data).includes(w), `${role}${query}, its data: ${w}`);
      }
      assert.doesNotMatch(got.html, /data-action="project-view-/, `${role}${query}`);
    }
  }
  // The operator's own page has them, so the list above is of words that are there to leave out.
  const own = (await page()).html + (await page({ query: "&view=its-page" })).html;
  for (const w of words) assert.ok(own.includes(w), w);
});

test("a console that takes no change draws the views and the proposals with nothing to press", async () => {
  const { html } = await page({ readOnly: true });
  assert.doesNotMatch(html, /data-action="project-view-|form=work/);
  assert.ok(!drawn(html, "p-wv-form") && drawn(html, "p-wv-proposed"));
});

test("an address of before, a view or a proposal on the Overview, opens the page it is on now", () => {
  const at = (qs) => projectViewsAddressOf(new URLSearchParams(qs));
  assert.equal(at("id=web&view=lag"), "/projects/web/views?view=lag");
  assert.equal(at(`id=web&proposal=${PROPOSAL.key}`), `/projects/web/views?proposal=${PROPOSAL.key}`);
  assert.equal(at("id=web"), null);
  assert.equal(at("id=web&id=api&view=lag"), null);
  assert.equal(returnPathOf("/projects/web?view=lag"), "/projects/web/views?view=lag", "a sign-in returns there too");
  const parsed = (qs) => parsePageQuery("project-views", new URLSearchParams(qs));
  assert.deepEqual(parsed("id=web&view=lag&form=work.matrix").query, { id: "web", view: "lag", form: "work.matrix" });
  assert.match(parsed("id=web&form=work.pie").refusal, /form must be/);
  assert.match(parsed("id=web&form=spend.timeline").refusal, /form must be/);
  assert.match(parsed(`id=web&view=lag&proposal=${PROPOSAL.key}`).refusal, /proposal must be/);
  assert.equal(viewFormOf("work.table.more"), null);
});

test("a view's id is made of its name, and a name with no letter in it makes none", () => {
  assert.equal(viewIdFrom("Exports migration!"), "exports-migration");
  assert.equal(viewIdFrom("Überblick, Q4"), "uberblick-q4");
  assert.equal(viewIdFrom("x".repeat(31) + " y"), "x".repeat(31));
  assert.equal(viewIdFrom("日本語"), "");
});

test("a title is text: escaped where it is drawn and where it is edited", async () => {
  const evil = '"><img src=x onerror=alert(1)>';
  const v = held("task-table");
  const views = { ...VIEWS, views: [{ ...v, spec: { ...v.spec, title: evil } }] };
  for (const query of ["", "&view=task-table&form=work.table"]) assert.ok(!(await page({ views, query })).html.includes("<img"), query);
  assert.ok(VIEW_SPECS.work.length > 0);
});

/** `run` with a layout: a timeline's box 716 px wide at 100, today's line `line` px into its drawing, less what the box is scrolled. */
async function laidOut(line, run) {
  const proto = Object.getPrototypeOf(parseDocument("<!doctype html><html><body><p></p></body></html>").querySelector("p"));
  proto.getBoundingClientRect = function () {
    const box = this.hasAttribute("data-at-today") ? this : this.closest("[data-at-today]");
    return this === box ? { left: 100, right: 816, width: 716 } : { left: 100 + line - (box?.scrollLeft ?? 0) };
  };
  try { return await run(); } finally { delete proto.getBoundingClientRect; }
}

test("a timeline opens with today in sight, on the page and in the Assistant's answer, and stays where it is when today already is", async () => {
  const { html } = await page({ query: "&view=task-time" });
  const drawnAt = Number(/<line class="gt-today" x1="([0-9.]+)"/.exec(html)[1]);
  assert.match(html, /<div class="gt-wrap" role="region" data-at-today tabindex="0" aria-label="[^"]+"/, "a named region, whose place an update of the page keeps");
  const box = (w) => w.document.querySelector("[data-at-today]");
  for (const [line, left] of [[drawnAt, drawnAt > 676 ? Math.round(drawnAt - 358) : 0], [800, 442], [400, 0]]) {
    await laidOut(line, () => assert.equal(box(runConsoleScript(CONSOLE_SCRIPT, html, { url: "/projects/web/views?view=task-time" })).scrollLeft ?? 0, left, `today at ${line}`));
  }
  await laidOut(800, async () => {
    const w = runConsoleScript(CONSOLE_SCRIPT, '<!doctype html><html><body><main><div class="as-card" data-chat-view="t" data-chat-view-of="web"></div></main></body></html>', { url: "/chat" });
    w.window.piDispatchProposedView(w.document.querySelector("[data-chat-view]"));
    await w.fetch.open("/api/chat/view?project=web&view=t").answer(200, { html: panel(html, "p-wv-timeline") });
    assert.equal(box(w).scrollLeft, 442);
  });
});
