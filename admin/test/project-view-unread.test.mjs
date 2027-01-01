import assert from "node:assert/strict";
import { test } from "node:test";
import { PROJECT_VIEW_KEPT_NAME, PROJECT_VIEW_SOURCES, judgeProjectView, projectViewNames, projectViewWithoutText } from "@edgehero/pi-dispatch/project-view";
import { projectViewDigest, projectViewProposalsOf, projectViewsOf } from "@edgehero/pi-dispatch/project-view-store";
import { agentReadProjection } from "../src/agent-read.mjs";
import { PAGES } from "../src/console/pages.mjs";
import { projectViewCard, projectViewFilesHtml, projectViewProposals, projectViewsSaid, viewShapeHtml } from "../src/console/project-view-draw.mjs";
import { loadProjectViews } from "../src/console/project-view-page.mjs";
import { projectViewModel, spendKey } from "../src/console/project-view-sources.mjs";
import { projectViewsPage } from "../src/project-views.mjs";
import { RUNS, VIEWS_NOW, VIEW_SPECS, run, spec, viewDeps } from "./helpers/project-view-goldens.mjs";

// Issue #1328, `INT-PROJECT-VIEW`: a stored row this release cannot read is said on its page and takes nothing else down, for each kind of row
// and each reader; and the one place a view's author writes beside its title, a filter's names, is an operator's to read where the project has no such name.

const text = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&#34;|&quot;/g, '"').replace(/\s+/g, " ").trim();
const at = new Date(VIEWS_NOW - 3_600_000).toISOString();
const by = { kind: "job", name: "gh-77c1" };
const WORD = "ceo-leaves-in-may";
const good = { id: "good", layout: "counts", source: "work" };
/** Each way a kept spec can be one this release does not take. */
const ODD = Object.freeze([{ id: "odd", layout: "hologram", source: "work" }, { id: "odd", layout: "table", source: "work", filter: { [WORD]: "x" } }, { id: "Odd Name", layout: "table", source: "work" }, 5, null]);

const stored = (over = {}) => ({
  views: JSON.stringify({ v: 1, views: { good: { spec: good, by, at }, odd: { spec: ODD[1], by, at }, "Its Name": { spec: good, by, at } }, default: "odd", repository: { repository: "github:acme/web", by, at } }),
  proposals: JSON.stringify({ v: 1, list: [...ODD.map((s, i) => ({ key: String(i).repeat(16), spec: s, by, at })), { key: "f".repeat(16), spec: { ...good, id: "fine" }, by, at: "yesterday" }, { key: "e".repeat(16), spec: { ...good, id: "fine" }, by, at }, "text"] }),
  files: { v: 1, state: "read", repository: "github:acme/web", commit: "4e1a9c2".padEnd(40, "0"), at, committedAt: at, views: [{ id: "from-file", spec: { ...good, id: "from-file" } }, { id: "odd-file", spec: { ...ODD[1], id: "odd-file" } }, { id: "Its File", spec: good }], refused: [{ file: "later.json", why: "a-later-word" }], more: 0 },
  ...over,
});
/** A page's own load of those rows for one reader, live or not, and the view it draws from. */
async function pageOf(role, rows = stored(), { live = false, readOnly = false, deps: more = {} } = {}) {
  const deps = { ...(await viewDeps(more)), projectViews: { read: async () => projectViewsPage({ ...projectViewsOf(rows.views), proposals: projectViewProposalsOf(rows.proposals, VIEWS_NOW) }, rows.files) } };
  const got = await loadProjectViews(deps, { project: "web", who: live ? { live: true } : { role }, now: VIEWS_NOW, snapshot: deps.snapshot, wanted: (s) => [...(s.views ?? []), ...(s.proposals ?? [])].map((v) => v.spec) });
  const data = { snapshot: deps.snapshot, ...got, now: VIEWS_NOW };
  return { role, data: role === "agent" ? agentReadProjection(data) : data, now: VIEWS_NOW, query: { id: "web" }, pages: PAGES, readOnly, env: {} };
}
const READERS = [["operator", false], ["viewer", false], ["agent", false], ["operator", true], ["viewer", true], ["agent", true]];

test("a view, a proposal and a repository's file this release cannot read are each said to every reader, beside the ones it can", async () => {
  for (const [role, live] of READERS) {
    const v = await pageOf(role, stored(), { live });
    const who = `${role}${live ? ", live" : ""}`;
    const state = v.data.projectViews;
    // A view: said in its place, and never an empty one.
    assert.deepEqual(state.views.map((e) => [e.id, e.spec === null]), [["good", false], ["odd", true], ["from-file", false]], who);
    const card = text(projectViewCard(state.views[1], v));
    assert.match(card, /^odd .*This release cannot draw this view/, who);
    assert.doesNotMatch(card, /Nothing to show/);
    assert.match(text(projectViewsSaid(state)), /This release cannot draw the view this project opens with, odd, so this is the built-in board\..*1 more view is kept that this release cannot name/, who);
    assert.doesNotMatch(text(projectViewsSaid(state)), /no longer there/, `${who}: it is there`);
    // The proposals: every one a line of its own, whose only act is to take it off, and a person's alone.
    const props = String(projectViewProposals(state, v));
    const rows = props.split('<li class="vw-prop">').slice(1);
    assert.equal(rows.length, ODD.length + 2, `${who}: none is left out`);
    const [odd, fine] = [rows.filter((r) => r.includes("cannot draw this view")), rows.filter((r) => !r.includes("cannot draw this view"))];
    assert.deepEqual([odd.length, fine.length], [ODD.length, 2], who);
    for (const r of odd) {
      assert.equal((r.match(/<form/g) ?? []).length, role === "operator" ? 1 : 0, who);
      assert.equal(r.includes("project-view-dismiss"), role === "operator", who);
      assert.ok(!r.includes("project-view-adopt"), who);
    }
    for (const r of fine) assert.equal(r.includes("project-view-adopt"), role === "operator", who);
    assert.match(text(props), /7 wait.*since when is not known.*1 more proposal is kept that this release cannot read/, who);
    // A repository's files: named with why, and one whose reason another release wrote.
    const files = text(projectViewFilesHtml(state, v));
    assert.match(files, /from-file .*odd-file\.json is no view it does not pass the check.*A file is no view.*later\.json is no view why is not known/, who);
    // What is wrong with one repeats its author's word, which is an operator's to read.
    for (const drawn of [card, text(props), files]) assert.equal(drawn.includes(WORD), role === "operator", who);
    if (role !== "operator" && !live) assert.ok(!JSON.stringify(state).includes(WORD), who);
  }
});

test("on a console that takes no changes an unreadable proposal has no button either", async () => {
  const v = await pageOf("operator", stored(), { readOnly: true });
  assert.doesNotMatch(String(projectViewProposals(v.data.projectViews, v)), /<form|<button/);
});

test("proposals of which none has a key are not none", async () => {
  const v = await pageOf("viewer", stored({ proposals: JSON.stringify({ v: 1, list: ["text", 5] }) }));
  const drawn = text(projectViewProposals(v.data.projectViews, v));
  assert.match(drawn, /2 more proposals are kept that this release cannot read/);
  assert.doesNotMatch(drawn, /none now/);
});

test("every name a filter may hold is an operator's to read unless the project has it, on the page, in its links and in the data itself", async () => {
  const words = { repository: "the admin password is hunter2", repo: "the admin password is hunter2", trigger: "CEO leaves in May", flow: WORD, model: WORD, host: WORD, backend: WORD, reason: WORD, followUp: WORD, resident: WORD };
  const known = { repository: "github:acme/web", repo: "acme/web", trigger: "nightly-tidy", flow: "fix", model: "claude-opus-5", host: "mini2", backend: "local", reason: "container-infra-exit", resident: "triage" };
  const names = [];
  for (const [source, row] of Object.entries(PROJECT_VIEW_SOURCES)) for (const [field, rule] of Object.entries(row.filter)) {
    if (rule.closed === true) continue;
    assert.ok(Object.hasOwn(words, field), `${source}.${field} takes a name, so it is tried here`);
    names.push([source, field]);
  }
  assert.ok(names.length >= 12);
  const views = Object.fromEntries(names.flatMap(([source, field], i) => [[`w${i}`, source === "runs" && field === "trigger" ? WORD : words[field]], ...(known[field] && !(source === "work" && field === "flow") ? [[`k${i}`, known[field]]] : [])].map(([id, value]) => [id, { spec: { id, layout: "table", source, ...(source === "spend" ? { groupBy: "flow" } : {}), filter: { [field]: value } }, by, at }])));
  // Twelve views are what a project keeps, so they are read a dozen at a time.
  const all = Object.entries(views);
  for (let from = 0; from < all.length; from += 12) {
    const rows = stored({ views: JSON.stringify({ v: 1, views: Object.fromEntries(all.slice(from, from + 12)), default: null, repository: null }), proposals: null, files: null });
    const deps = { runs: [...RUNS, run(40, { outcome: "failed", reason: "container-infra-exit" })] };
    const operator = await pageOf("operator", rows, { deps });
    for (const [role, live] of READERS.slice(1).filter(([r]) => r !== "operator")) {
      const v = await pageOf(role, rows, { live, deps });
      const mine = v.data.projectViews.views;
      assert.equal(mine.length, Math.min(12, all.length - from));
      for (const [i, e] of mine.entries()) {
        const own = operator.data.projectViews.views[i];
        const [[field, value]] = projectViewNames(own.spec);
        const who = `${own.spec.source}.${field} to ${role}${live ? ", live" : ""}`;
        const drawn = `${projectViewCard(e, v)}${viewShapeHtml(e.spec, v)}`;
        const told = [drawn, decodeURIComponent(drawn.replace(/\+/g, " ").replace(/%(?![0-9a-f]{2})/gi, "%25"))].some((d) => d.includes(value));
        assert.equal(told, e.id.startsWith("k"), who);
        if (e.id.startsWith("w")) assert.match(text(viewShapeHtml(e.spec, v)), /a name an operator reads/, who);
        if (!live || role === "agent") assert.equal(JSON.stringify([e, v.data.viewReads]).includes(value), e.id.startsWith("k"), `${who}: in its data`);
        // The rows are the ones an operator reads: a name nobody has matches nothing for either. An agent reads no repository of what was delivered.
        if (own.spec.source !== "resident") { const [x, y] = [projectViewModel(e.spec, v), projectViewModel(own.spec, operator)]; const held = role === "agent" && own.spec.source === "outcomes" && field === "repository"; assert.deepEqual([x.state, x.total], held ? ["withheld", 0] : [y.state, y.total], who); if (own.spec.source === "spend" && e.id.startsWith("k")) assert.ok(x.total > 0, who); }
        assert.ok(`${projectViewCard(own, operator)}${viewShapeHtml(own.spec, operator)}`.includes(value), `${who}: an operator reads it`);
      }
    }
  }
});

test("a name another project's automation has is an operator's to read, as one nobody has is: a project has the names of the automations that can start its work", async () => {
  const projects = { projects: [{ id: "web", members: ["github:acme/web", "azure:acme/shop/Store", "/srv/web"] }, { id: "deal", members: ["gitlab:acme/deal", "/srv/deal"] }] };
  const rows = [
    ["own-folder", { type: "cron", folder: "/srv/web/" }], ["own-repository", { type: "cron", forge: "github", repository: "Acme/Web" }], ["own-forge", { type: "label", any: ["pi"], forge: "github" }], ["own-azure", { type: "label", any: ["pi"], forge: "azure", repository: "store" }], ["own-azure-comments", { type: "comment", phrase: "/pi", forge: "azure", repository: "deal" }],
    ["their-folder", { type: "cron", folder: "/srv/deal" }], ["their-repository", { type: "cron", forge: "github", repository: "acme/deal" }], ["their-forge", { type: "label", any: ["pi"], forge: "gitlab" }], ["their-azure", { type: "label", any: ["pi"], forge: "azure", repository: "deal" }], ["no-place", { type: "watch" }],
  ];
  const triggers = { triggers: rows.map(([name, t], index) => ({ ...t, index, id: `${name}-id`, name: `${name}-name`, flow: `${name}-flow`, model: `${name}-model` })) };
  for (const [field, tail] of [["trigger", "id"], ["trigger", "name"], ["flow", "flow"], ["model", "model"]]) {
    const views = Object.fromEntries(rows.map(([name]) => [name, { spec: { id: name, layout: "table", source: "runs", filter: { [field]: `${name}-${tail}` } }, by, at }]));
    const page = (role) => pageOf(role, stored({ views: JSON.stringify({ v: 1, views, default: null, repository: null }), proposals: null, files: null }), { deps: { snapshot: { projects, triggers } } });
    for (const role of ["viewer", "agent"]) {
      const kept = (await page(role)).data.projectViews.views;
      assert.deepEqual(kept.map((e) => [e.id, [e.spec.filter[field]].flat()[0]]), rows.map(([name]) => [name, name.startsWith("own-") ? `${name}-${tail}` : PROJECT_VIEW_KEPT_NAME]), `${field} by ${tail}, to ${role}`);
    }
    assert.ok((await page("operator")).data.projectViews.views.every((e) => [e.spec.filter[field]].flat()[0] === `${e.id}-${tail}`), `${field}: an operator reads each`);
  }
});

test("a view without its author's words is a view still: a kept name passes every rule, once, and copies to itself", () => {
  for (const [source, row] of Object.entries(PROJECT_VIEW_SOURCES)) for (const [field, rule] of Object.entries(row.filter)) if (rule.closed !== true) assert.equal(rule.ok(PROJECT_VIEW_KEPT_NAME), true, `${source}.${field}`);
  const s = spec("a", { layout: "table", source: "work", title: "T", filter: { lane: ["you", "work"], flow: ["one", "two", "fix"] } });
  const cut = projectViewWithoutText(s, (field, v) => v === "fix");
  assert.deepEqual(cut.filter, { lane: ["you", "work"], flow: [PROJECT_VIEW_KEPT_NAME, "fix"] });
  assert.equal(judgeProjectView(cut).ok, true);
  assert.deepEqual(projectViewWithoutText(cut, (field, v) => v === "fix"), cut);
  assert.notEqual(projectViewDigest(cut), projectViewDigest(s));
  assert.equal(spendKey({ layout: "counts", groupBy: "flow" }), spendKey({ layout: "counts", groupBy: "flow", filter: undefined }));
});

test("a model no automation names is told where a run used it, for runs and for spend alike", async () => {
  const runs = [run(1, { model: "acme/special-7", provider: "acme", tokens: { cost: 2, metered: true }, usage: { models: [{ provider: "acme", model: "acme/special-7", calls: 1, input: 1, output: 1, cacheRead: 0, cacheWrite: 0, total: 2, cost: 2 }] } })];
  const views = Object.fromEntries(["runs", "spend"].map((source) => [source, { spec: { id: source, layout: "counts", source, groupBy: "flow", filter: { model: "acme/special-7" } }, by, at }]));
  for (const role of ["viewer", "agent"]) {
    const v = await pageOf(role, stored({ views: JSON.stringify({ v: 1, views, default: null, repository: null }), proposals: null, files: null }), { deps: { runs, spend: runs } });
    for (const e of v.data.projectViews.views) {
      assert.match(text(viewShapeHtml(e.spec, v)), /Model: acme\/special-7/, `${role} ${e.id}`);
      assert.match(text(projectViewCard(e, v)), e.id === "runs" ? /triage 1/ : /triage \$2\.00 1 run/, `${role} ${e.id}`);
    }
  }
});

test("a folder that once was chosen is never a path on a page", async () => {
  const v = await pageOf("viewer", stored());
  const state = { ...v.data.projectViews, repository: "/Users/sam/Secret Client/web", files: { ...v.data.projectViews.files, state: "unread", why: "failed" } };
  const drawn = text(projectViewFilesHtml(state, { ...v, data: { ...v.data, projectViews: state } }));
  assert.match(drawn, /web could not be read/);
  assert.doesNotMatch(drawn, /Secret|Users/);
  assert.equal(projectViewsOf(JSON.stringify({ v: 1, views: {}, default: null, repository: { repository: "/Users/sam/Secret Client/web", by, at } })).repository, null, "nor does it leave the store");
  assert.ok(VIEW_SPECS.work.length > 0);
});

test("a reason this release has no words for is not told to an agent, whose runs do not carry it either", () => {
  const names = { reason: ["container-infra-exit", "ceo-leaves-in-may"], flow: ["fix"] };
  assert.deepEqual(agentReadProjection({ viewReads: { names } }).viewReads.names, { reason: ["container-infra-exit"], flow: ["fix"] });
});
