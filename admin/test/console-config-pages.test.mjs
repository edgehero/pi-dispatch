import assert from "node:assert/strict";
import { test } from "node:test";
import { loadPageData, PAGES, pageQueryString, parsePageQuery, renderPage, returnPathOf } from "../src/console/pages.mjs";
import { stateOf } from "../src/console/live.mjs";
import { secretsView } from "../src/secrets-view.mjs";
import { readConnections } from "../src/connections-view.mjs";
import { consoleProjectFixture } from "./helpers/console-project-fixture.mjs";

const AT = Date.UTC(2026, 9, 30, 12);
const snap = () => ({ queue: { counts: {} }, budget: {}, parked: [], runs: [], triggers: { triggers: [] }, settings: { overlay: {} }, projects: { projects: [{ id: "billing", name: "billing", members: ["github:acme/billing"] }] }, hostBudgets: [], doctor: { hosts: [] }, overlayMcp: { servers: [], refused: [] }, stagedPackages: { packages: [] } });
const render = (name, data, { role = "operator", readOnly = false, query = {} } = {}) => renderPage(name, { query, data: { now: AT, ...data }, session: { name: "test", role }, readOnly });

test("new configuration pages are static viewer reads with strict project identity and safe return paths", () => {
  for (const name of ["secrets", "connections", "project"]) {
    assert.equal(PAGES[name].auth, "viewer"); assert.equal(PAGES[name].live, false);
  }
  for (const id of ["billing", "a", "a".repeat(32)]) {
    const query = parsePageQuery("project", `id=${id}`).query;
    assert.deepEqual(query, { id });
    assert.equal(pageQueryString("project", query), `id=${id}`);
    assert.equal(returnPathOf(`/projects/${id}/settings`), `/projects/${id}/settings`);
    // Issue #1259: a sign-in link written before the move returns to the page that moved.
    assert.equal(returnPathOf(`/config/project?id=${id}`), `/projects/${id}/settings`);
  }
  for (const qs of ["", "id=", "id=Billing", "id=../secret", `id=${"a".repeat(33)}`, "id=billing&id=web", "id=billing&extra=secret"]) {
    const result = parsePageQuery("project", qs);
    assert.ok(result.refusal, qs); assert.doesNotMatch(result.refusal, /\.\.\/secret|Billing|extra=secret/);
  }
});

test("page-only readers cost Overview, ordinary pages and state projection nothing", async () => {
  const calls = [];
  const deps = {
    now: () => AT, env: {}, fleet: { snapshot: async (opts) => { calls.push(["snapshot", opts]); return snap(); } },
    secretsView: async () => { calls.push(["secrets"]); return { problems: [] }; },
    connections: async () => { calls.push(["connections"]); return {}; },
    projectView: async (id) => { calls.push(["project", id]); return consoleProjectFixture(AT); },
  };
  await loadPageData("overview", {}, deps);
  stateOf(snap(), "viewer");
  assert.equal(calls.length, 1); assert.equal(calls[0][0], "snapshot");
  for (const name of ["secrets", "connections", "project"]) {
    calls.length = 0;
    await loadPageData(name, name === "project" ? { id: "billing" } : {}, deps);
    assert.deepEqual(calls.map((c) => c[0]), ["snapshot", name]);
  }
});

test("a valid absent project is 404, Projects current in the sidebar; unreadable projects are unavailable", async () => {
  const absent = await render("project", { projectView: { id: "billing", state: "missing" } }, { query: { id: "billing" } });
  assert.equal(absent.status, 404); assert.match(String(absent.html), /Project not found/);
  assert.match(String(absent.html), /<nav class="wf-side"[^>]*>[^]*href="\/projects" aria-current="page"[^]*<\/nav>/);
  assert.doesNotMatch(String(absent.html), /data-action=/);
  const unread = await render("project", { projectView: { id: "billing", state: "unreadable" } }, { query: { id: "billing" } });
  assert.equal(unread.status, 503); assert.doesNotMatch(String(unread.html), /Project not found/);
});

test("project facts and command guidance distinguish viewer, operator and read-only operator", async () => {
  const p = consoleProjectFixture(AT);
  const operator = String((await render("project", { projectView: p }, { query: { id: "billing" } })).html);
  const viewer = String((await render("project", { projectView: p }, { role: "viewer", query: { id: "billing" } })).html);
  const readonly = String((await render("project", { projectView: p }, { readOnly: true, query: { id: "billing" } })).html);
  const money = async (over) => String((await render("project-money", { projectView: p }, { ...over, query: { id: "billing" } })).html);
  const [size, sizeViewer, sizeReadonly] = await Promise.all([money({}), money({ role: "viewer" }), money({ readOnly: true })]);
  for (const page of [size, sizeViewer, sizeReadonly]) assert.match(page, /One job gets/);
  for (const page of [operator, viewer, readonly]) {
    // Issue #1259: a project's settings are a view of its own page, under Projects, its crumbs a way back to every project.
    assert.match(page, /href="\/projects" aria-current="page"/);
    assert.match(page, /<nav class="wf-crumbs" aria-label="Where you are"><a href="\/projects">Projects<\/a>/);
    // Progress and Runs have no mark of their own, as the WorkProjectCalm card draws them.
    assert.deepEqual([...(/<nav class="wf-views" aria-label="Project views">(.*?)<\/nav>/.exec(page)?.[1] ?? "").matchAll(/<a href="([^"]*)"[^>]*>(Progress|Runs)<\/a>/g)].map(([, href, label]) => [label, href]), [["Progress", "/projects/billing/progress"], ["Runs", "/projects/billing/runs"]]);
    assert.deepEqual([...page.matchAll(/<nav class="wf-views" aria-label="Project views">(.*?)<\/nav>/g)].flatMap(([, row]) => [...row.matchAll(/<a href="([^"]*)"( aria-current="page")?><svg class="ic ic--sm" aria-hidden="true"><use href="#i-([a-z]+)"><\/use><\/svg>([^<]*)<\/a>/g)].map(([, href, here, icon, label]) => [label, href, icon, here !== undefined])), [["Overview", "/projects/billing", "home", false], ["Board", "/projects/billing/views?view=work-board", "layers", false], ["Roadmap", "/projects/billing/roadmap", "flag", false], ["Timeline", "/projects/billing/roadmap?view=timeline", "clock", false], ["Knowledge", "/projects/billing/knowledge", "info", false], ["Skills", "/projects/billing/skills", "skill", false], ["Settings", "/projects/billing/settings", "config", true]]);
    assert.match(page, /8 GiB/);
  }
  assert.match(operator, /data-action="limit-edit"/, "the size that would fit, beside what it is about");
  // Issue #1293 (PR 7): its limits are changed here, by forms. Issue #1363: the size's one call is the WorkProjectSettingsCalm card's
  // fold, closed under the press that makes the same change, and the only line to copy on the page. Issue #1709: on the page Money and size.
  assert.match(size, /data-action="limit-add"/);
  const folds = [...size.matchAll(/<details class="wf-fold"><summary>(?:(?!<\/details>).)*The same change as a call(?:(?!<\/details>).)*<\/details>/gs)].map((m) => m[0]);
  assert.equal(folds.length, 1);
  assert.match(folds[0], /dispatch_limit_edit/);
  for (const page of [operator, size.replace(folds[0], "")]) assert.doesNotMatch(page, /data-copy|dispatch_limit_edit \{/);
  for (const page of [viewer, readonly, sizeViewer, sizeReadonly]) assert.doesNotMatch(page, /data-action=|data-copy|dispatch_limit_edit/);
});

test("General holds no form of another section, its sections link to them, and all destination fragments exist", async () => {
  const snapshot = snap();
  const config = String((await render("config", { snapshot })).html);
  for (const action of ["secret-profile-add", "secret-profile-remove", "secret-bundle-add", "secret-bundle-remove"]) assert.ok(!config.includes(`data-action="${action}"`));
  // Issue #1362: triggers, projects, servers and packages have pages of their own; General links to the pages, not to their parts.
  for (const href of ["/automation", "/projects", "/settings/secrets", "/settings/connections"]) assert.ok(config.includes(`href="${href}"`), href);
  const secrets = String((await render("secrets", { snapshot, secrets: secretsView({ snapshot }) })).html);
  const connections = String((await render("connections", { snapshot, connections: await readConnections({ now: AT, snapshot, reads: { environment: () => ({ env: {} }), allowlist: () => [], endpoints: () => [] } }) })).html);
  for (const [href, page] of [["/settings/secrets#p-secret-profiles", secrets], ["/settings/secrets#p-secret-bundles", secrets], ["/settings/connections#p-mcp", connections], ["/settings/connections#p-packages", connections]]) {
    assert.ok(page.includes(`id="${href.split("#")[1]}"`), href);
  }
});
