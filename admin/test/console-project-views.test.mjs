import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_SOURCES, PROJECT_VIEW_SOURCE_IDS, judgeProjectView } from "@edgehero/pi-dispatch/project-view";
import { actionNamed } from "../src/console/actions.mjs";
import { hrefOf, projectViewsAddressOf } from "../src/console/addresses.mjs";
import { parsePageQuery, renderPage, returnPathOf } from "../src/console/pages.mjs";
import { PROJECT_VIEWS_WORDS as W, VIEW_SHOWN, viewsWanted } from "../src/console/panels/project-views.mjs";
import { VIEW_CUT, VIEW_PREVIEW_LIMIT } from "../src/console/project-view-draw.mjs";
import { isViewForm, specFromForm, VIEW_FORM_FIELDS, VIEW_FORM_FIRST, viewFormKey, viewFormOf, viewIdFrom } from "../src/console/project-view-form.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";
import { VIEW_SPECS } from "./helpers/project-view-goldens.mjs";
import { BROKEN, drawViews, MANY_VIEWS, PROPOSAL, VIEWS, BUSY, BUSY_VIEWS } from "./helpers/project-views-page-goldens.mjs";

// Issue #1328: a project's Views page, drawn from what the page's own loader reads, and the form New view and Change share.
const textOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replaceAll("&quot;", '"').replaceAll("&amp;", "&").replace(/\s+/g, " ").trim();
const panel = (page, id) => { const at = page.indexOf(`<section id="${id}"`); assert.ok(at >= 0, id); const next = page.indexOf('<section id="p-', at + 10); return page.slice(at, next < 0 ? page.indexOf("</main>", at) : next); };
const drawn = (page, id) => !page.includes(`<section id="${id}" data-panel></section>`);
const page = async (opts) => { const got = await drawViews(opts); assert.equal(got.status, 200); return got; };
const forms = (html, action) => [...html.matchAll(new RegExp(`<form[^>]*data-action="${action}"[^]*?</form>`, "g"))].map((m) => m[0]);
const hidden = (form) => Object.fromEntries([...form.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
/** What a line of The rest of it opens. */
const fold = (html, id) => { const at = html.indexOf(`id="${id}"`); assert.ok(at >= 0, `${id} is drawn`); return html.slice(at, html.indexOf("</div></details></li>", at)); };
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

test("the page draws one view, with none named the one the project opens with, and the views beside it with a drawing of their shape", async () => {
  for (const [view, shape, name] of [[null, "wt", "Exports migration"], ["lag", "wt wt--top", "lag"], ["task-time", "gt-wrap", "task-time"], ["in-review-by-repo", "vw-lanes", "Work by repository"], ["lanes", "wf-stats", "lanes"], ["its-page", "vw-own", "its-page"], ["work-board", "vw-lanes", "The work board"]]) {
    const { html } = await page({ query: view === null ? "" : `&view=${view}` });
    const own = panel(html, "p-wvc-view");
    assert.ok(textOf(own).startsWith(name), textOf(own).slice(0, 80));
    assert.ok(own.includes(`class="${shape}`), `${name} as ${shape}`);
    assert.match(html, new RegExp(`<h1>${view === "work-board" ? "Board" : name}</h1>`));
    const tab = /<a href="([^"]*)" aria-current="page"/.exec(html.slice(html.indexOf('aria-label="Project views"')))[1];
    assert.equal(tab, hrefOf("project-views", { id: "web", view: view ?? "task-table" }).replaceAll("&", "&amp;"), "its own tab is the one marked");
    const all = panel(html, "p-wvc-all");
    assert.equal(all.match(/<a class="vws/g).length, 5);
    assert.deepEqual([...all.matchAll(/<a class="vws vws--on" href="([^"]*)" aria-current="true"/g)].map((m) => m[1]), [hrefOf("project-views", { id: "web", view: view ?? "task-table" })], "the open one is among them, once");
    assert.match(all, new RegExp(`<a class="link" href="#wvr-all">All ${VIEWS.views.length + 1}</a>`));
  }
  // A phone draws four of the five, so the open one is always among the first four.
  for (const view of [null, "lag", "task-time", "in-review-by-repo", "lanes", "its-page"]) {
    const all = panel((await page({ query: view === null ? "" : `&view=${view}` })).html, "p-wvc-all");
    assert.ok(all.split("<li>").findIndex((li) => li.includes("vws--on")) <= 4, String(view));
  }
  assert.match(textOf(panel((await page()).html, "p-wvc-all")), /Board built in Exports migration by sam lag through an agent's token/);
  assert.doesNotMatch(textOf(panel((await page({ role: "viewer" })).html, "p-wvc-all")), /sam/);
});

test("the first rows of a view stand open, all of them at an address of their own", async () => {
  const rows = (html) => panel(html, "p-wvc-view").match(/<tr><td>/g).length;
  const first = (await page()).html, all = (await page({ query: "&rows=all" })).html;
  assert.equal(rows(first), 3, "ten columns: three rows");
  assert.ok(rows(all) > 6);
  assert.match(panel(first, "p-wvc-view"), /<a class="cl-more" href="\/projects\/web\/views\?view=task-table&amp;rows=all">All of this view<\/a>/);
  assert.doesNotMatch(panel(all, "p-wvc-view"), /All of this view/);
  // The rows that are left out are said, on the first page as on the whole one.
  assert.match(textOf(panel(first, "p-wvc-view")), new RegExp(`${rows(all) - 3} more match this view\\.`));
  const board = (await page({ query: "&view=in-review-by-repo" })).html;
  assert.equal(panel(board, "p-wvc-view").match(/<article class="tk">/g).length, VIEW_CUT.lane, "two cards of its one lane");
  assert.match(textOf(panel(board, "p-wvc-view")), /And \d+ more All of this view/);
  const parsed = (qs) => parsePageQuery("project-views", new URLSearchParams(qs));
  assert.deepEqual(parsed("id=web&view=lag&rows=all").query, { id: "web", view: "lag", rows: "all" });
  assert.match(parsed("id=web&rows=ten").refusal, /rows must be all/);
  assert.match(parsed("id=web&form=work.table&rows=all").refusal, /rows must be all/);
});

test("a view of a project with a lot in it is drawn short: a board over all its lanes, a matrix's columns, and an always-on automation's page by its lines (issue #1720)", async () => {
  const of = async (opts) => { const open = panel((await page({ ...BUSY, ...opts })).html, "p-wvc-view"); return { open, words: textOf(open), cards: (open.match(/<article class="tk">/g) ?? []).length, lanes: (open.match(/<section class="ln"/g) ?? []).length, more: open.includes(">All of this view</a>") }; };
  const board = await of({ views: BUSY_VIEWS.board });
  assert.deepEqual([board.cards, board.lanes, board.more], [VIEW_CUT.cards, VIEW_CUT.lanes, true]);
  assert.match(board.words, /And 8 more values of Skill with 160 runs\./);
  const all = await of({ views: BUSY_VIEWS.board, query: "&rows=all" });
  assert.deepEqual([all.cards, all.lanes, all.more], [50, 12, false], "what the view itself holds");
  const days = await of({ views: BUSY_VIEWS.days });
  assert.deepEqual([(days.open.match(/<th scope="col"/g) ?? []).length - 1, days.more], [VIEW_CUT.days, true]);
  assert.match(days.words, /2026-10-08 UTC/, "the newest days, today among them");
  assert.match(days.words, /Not drawn: 5 more rows, and 21 more columns\./);
  const its = await of({ query: "&view=its-page" });
  assert.match(its.open, /<a class="cl-more" href="[^"]*rows=all">All of this view<\/a>/);
  assert.ok((its.open.match(/<tr>/g) ?? []).length < 6);
  const whole = await of({ query: "&view=its-page&rows=all" });
  assert.deepEqual([(whole.open.match(/<tr>/g) ?? []).length, (whole.open.match(/<li>/g) ?? []).length, whole.more], [21, 10, false]);
  const numbers = async (query) => { const open = panel((await page({ ...BUSY, views: BUSY_VIEWS.counts, query })).html, "p-wvc-view"); return [(open.match(/<div class="wf-stat"/g) ?? []).length, open.includes(">All of this view</a>")]; };
  assert.deepEqual([await numbers(""), await numbers("&rows=all")], [[VIEW_SHOWN.counts, true], [26, false]]);
  assert.equal(VIEW_SHOWN.counts, 12);
  // Many runs in few groups are all there: nothing is left out, so no link says so.
  const few = (over) => { const v = { ...BUSY_VIEWS.counts.views[0], spec: { id: "days-counted", source: "runs", limit: 50, ...over } }; return { ...BUSY_VIEWS.counts, views: [v] }; };
  for (const over of [{ layout: "counts", groupBy: "outcome" }, { layout: "matrix", rows: "outcome", cols: "repository" }]) assert.equal((await of({ views: few(over) })).more, false, over.layout);
  // The tasks' own lanes all stand, each with a card where it holds one.
  const lanes = panel((await page({ query: "&view=work-board" })).html, "p-wvc-view").split('<section class="ln"').slice(1);
  assert.equal(lanes.length, 6);
  for (const lane of lanes) assert.equal(/<span class="ln__n">0</.test(lane), !lane.includes('<article class="tk">'));
  // A proposal is as short as the view would be, and says so where there is no address that draws all of it.
  const asked = (spec) => ({ ...VIEWS, proposals: [{ ...PROPOSAL, spec }] });
  const proposed = async (spec) => panel((await page({ ...BUSY, views: asked(spec), query: `&proposal=${PROPOSAL.key}` })).html, "p-wvc-view");
  const itsPage = await proposed(VIEW_SPECS.resident[0].spec), table = await proposed(VIEW_SPECS.runs[1].spec);
  assert.match(textOf(itsPage), /These are its first lines\./);
  assert.ok((itsPage.match(/<tr>/g) ?? []).length < 6);
  assert.ok((table.match(/<tr><td>/g) ?? []).length <= VIEW_PREVIEW_LIMIT);
  assert.equal(((await proposed(BUSY_VIEWS.board.views[0].spec)).match(/<article class="tk">/g) ?? []).length, VIEW_CUT.cards);
  const counted = await proposed(BUSY_VIEWS.counts.views[0].spec);
  assert.equal((counted.match(/<div class="wf-stat"/g) ?? []).length, VIEW_PREVIEW_LIMIT);
  // A viewer is told no more of it for its being short.
  assert.doesNotMatch((await of({ role: "viewer", query: "&view=its-page" })).words, /support issues|All of this view/);
});

test("who made a view stands with when, in its shape and among all of them", async () => {
  const { html } = await page();
  assert.match(textOf(fold(html, "wvr-shape")), /Made by sam, [^.]+\./);
  assert.match(fold(html, "wvr-shape"), /Made by sam, <time /);
  assert.match(fold(html, "wvr-all"), /through an agent&#39;s token[^<]*, <time /);
});

test("Change, Delete and Open the project with it stand where they can be done, and where they cannot the page says why", async () => {
  const at = async (view, opts = {}) => (await page({ query: `&view=${view}`, ...opts })).html;
  const own = await at("lag");
  assert.deepEqual(hidden(forms(fold(own, "wvr-delete"), "project-view-delete")[0]), { project: "web", view: "lag", digest: held("lag").digest });
  assert.deepEqual(hidden(forms(fold(own, "wvr-open"), "project-view-default")[0]), { project: "web", view: "lag" });
  assert.match(textOf(panel(own, "p-wvc-rest")), /Open the project with it now it opens with Exports migration/);
  assert.ok(panel(own, "p-wvc-view").includes(`form=${viewFormKey("work", "matrix")}#p-wvc-form`));
  const board = await at("work-board");
  assert.ok(textOf(fold(board, "wvr-shape")).includes(W.builtIn) && !board.includes('id="wvr-delete"') && !/form=/.test(panel(board, "p-wvc-view")));
  assert.equal(forms(fold(board, "wvr-open"), "project-view-default").length, 1);
  const file = await at("runs-by-outcome");
  assert.ok(textOf(fold(file, "wvr-shape")).includes(W.file) && !file.includes('id="wvr-delete"') && !/form=/.test(panel(file, "p-wvc-view")));
  const chosen = await at("task-table");
  assert.ok(!chosen.includes('id="wvr-open"') && textOf(panel(chosen, "p-wvc-rest")).includes("The project opens with this view"));
  // Not known which one it opens with: no button that would act on it.
  const lost = (await page({ views: null })).html;
  assert.doesNotMatch(lost, /data-action="project-view-/);
  assert.match(textOf(panel(lost, "p-wvc-rest")), /The view it opens with which one is not known.*All its views not read.*Views from the repository not read/);
  assert.match(textOf(panel(lost, "p-wvc-all")), /Its own views could not be read\./);
  assert.match(textOf(panel(lost, "p-wvc-new")), /could not be read, so whether one waits is not known/);
  assert.doesNotMatch(textOf(fold(lost, "wvr-all")), /The project opens with it/);
  assert.ok(textOf(panel((await page({ views: null, query: `&form=${VIEW_FORM_FIRST}` })).html, "p-wvc-form")).includes(W.formUnread));
});

test("New view and Change have the page to themselves", async () => {
  for (const query of [`&form=${VIEW_FORM_FIRST}`, "&view=task-table&form=work.table"]) {
    const { html } = await page({ query });
    assert.ok(drawn(html, "p-wvc-form"), query);
    for (const id of ["p-wvc-view", "p-wvc-all", "p-wvc-new", "p-wvc-rest"]) assert.ok(!drawn(html, id), `${query} ${id}`);
    assert.match(html, new RegExp(`<h1>${query.includes("view=") ? W.formChange : W.form}</h1>`));
  }
  assert.ok(!drawn((await page()).html, "p-wvc-form"), "and none is drawn before it is asked for");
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

test("a proposal says who asks and whether it would replace one, and is drawn at its own address, with Adopt and Dismiss", async () => {
  const { html } = await page();
  const list = panel(html, "p-wvc-new");
  assert.match(textOf(list), /^3 views are proposed they show nothing until a person takes one/);
  assert.match(textOf(list), /made by run gh-77c1,.*made through the Assistant,.*made by triage,/);
  assert.equal(list.match(/It would replace the one you have\./g).length, 2);
  assert.equal(list.match(/>Look at it</g).length, 3);
  assert.doesNotMatch(list, /data-action/, "nothing is adopted unseen");
  const alone = (await page({ query: `&proposal=${"b".repeat(16)}` })).html;
  assert.ok(!drawn(alone, "p-wvc-new"));
  const adopt = async (key) => hidden(forms(panel((await page({ query: `&proposal=${key}` })).html, "p-wvc-view"), "project-view-adopt")[0]);
  assert.deepEqual(await adopt(PROPOSAL.key), { project: "web", proposal: PROPOSAL.key, digest: PROPOSAL.digest });
  const keys = VIEWS.proposals.map((p) => p.key);
  assert.deepEqual((await Promise.all(keys.map(adopt))).map((f) => f.replace ?? null), [null, "yes", "yes"]);
  const its = (await page({ query: `&proposal=${keys[2]}` })).html;
  assert.ok(textOf(panel(its, "p-wvc-view")).includes("own words and numbers") && forms(panel(its, "p-wvc-view"), "project-view-dismiss").length === 1);
  assert.ok(textOf(panel((await page({ query: `&proposal=${"f".repeat(16)}` })).html, "p-wvc-view")).includes(W.proposalGone));
  // Past three, the rest under The rest of it; and no proposal is read before it is looked at.
  const many = (await page({ views: MANY_VIEWS })).html;
  assert.equal(panel(many, "p-wvc-new").match(/>Look at it</g).length, 3);
  assert.equal(fold(many, "wvr-new").match(/>Look at it</g).length, MANY_VIEWS.proposals.length);
  assert.equal(viewsWanted(MANY_VIEWS, {}).length, 1, "twenty that wait are not one read more");
  // One this release cannot draw can only be dismissed, and no proposal draws no card.
  const bad = { ...VIEWS, proposals: [{ ...PROPOSAL, spec: null, broken: { field: "layout", rule: "must be known" } }] };
  assert.deepEqual(hidden(forms(panel((await page({ views: bad })).html, "p-wvc-new"), "project-view-dismiss")[0]), { project: "web", proposal: PROPOSAL.key });
  assert.ok(!drawn((await page({ views: { ...VIEWS, proposals: [] } })).html, "p-wvc-new"));
});

test("a view this release cannot read stands in its place with Delete, and takes no page down", async () => {
  const { html } = await page();
  const row = fold(html, "wvr-all").split("<li>").find((l) => l.includes("<b>weekly</b>"));
  assert.match(textOf(row), /This release cannot draw this view: its layout must be one of board, table, timeline, matrix, counts\. ?It is kept as it is/);
  assert.deepEqual(hidden(forms(row, "project-view-delete")[0]), { project: "web", view: "weekly", digest: BROKEN.digest });
  const alone = await page({ query: "&view=weekly" });
  assert.ok(textOf(panel(alone.html, "p-wvc-view")).includes("cannot draw this view") && forms(fold(alone.html, "wvr-delete"), "project-view-delete").length === 1);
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

test("a viewer's page draws no name of a person nor a title, also from an operator's whole load (#1720)", async () => {
  const { data } = await page();
  const { query } = parsePageQuery("project-views", new URLSearchParams("id=web"));
  const draw = async (role) => String((await renderPage("project-views", { query, session: { name: "x", role }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.match(await draw("operator"), /by sam/);
  const seen = await draw("viewer");
  assert.match(textOf(panel(seen, "p-wvc-all")), /by a person/);
  assert.doesNotMatch(seen, /by sam|Exports migration/);
});

test("a console that takes no change draws the views and the proposals with nothing to press", async () => {
  const { html } = await page({ readOnly: true });
  assert.doesNotMatch(html, /data-action="project-view-|form=work/);
  assert.ok(drawn(html, "p-wvc-new"));
  assert.ok(!drawn((await page({ readOnly: true, query: `&form=${VIEW_FORM_FIRST}` })).html, "p-wvc-form"));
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
    await w.fetch.open("/api/chat/view?project=web&view=t").answer(200, { html: panel(html, "p-wvc-view") });
    assert.equal(box(w).scrollLeft, 442);
  });
});
