import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { BECAUSE_RUN_PAGES, BECAUSE_RUN_PATH_SOURCE, OLD_ADDRESSES, OLD_PAGE_ANCHORS, OLD_PANEL_ANCHORS, OLD_PROJECT_ANCHORS, PAGE_PATHS, dispatchersAddressOf, PROJECT_HOME_ALIAS, RESERVED_PROJECT_IDS, hrefOf, matchPagePath, newAddressOf, pathParamOf, residentMessagesAddressOf } from "../src/console/addresses.mjs";
import { AUTOMATION_ADDRESSES_BEFORE_1534, OLD_AUTOMATION_PANELS } from "./helpers/automation-addresses.mjs";
import { OLD_COUNCIL_PANELS, OLD_PROJECT_PANELS, OPERATORS_PANELS, PROJECT_ADDRESSES_BEFORE_1363 } from "./helpers/project-addresses.mjs";
import { OLD_ROADMAP_PANELS, ROADMAP_ADDRESSES_BEFORE_1556, anchorOf, sentOf } from "./helpers/roadmap-addresses.mjs";
import { RESERVED_PROJECT_IDS as WORKER_RESERVED_PROJECT_IDS } from "@edgehero/pi-dispatch/projects";
import { projectsList, projectsRest } from "../src/console/panels/projects.mjs";
import { PAGES, pageOfPath, parsePageQuery, renderPage, returnPathOf } from "../src/console/pages.mjs";
import { pageHref } from "../src/console/kit.mjs";
import { lookupRoute } from "../src/console/server.mjs";

// Issue #1259: every page at the address of its section, every old address moved for good, every link drawn to one
// this console answers.

/** A subject for each page whose path carries one, as its query takes it. */
const SUBJECTS = Object.freeze({ goal: { id: "g0123456789ab" }, trigger: { index: "2" }, "trigger-tasks": { index: "2" }, "trigger-edit": { index: "2" }, "trigger-merging": { index: "2" }, "trigger-history": { index: "2" }, resident: { name: "triage" }, starter: { name: "dev-team" }, project: { id: "billing" }, "project-council": { id: "billing" }, "project-answers": { id: "billing" }, "project-health": { id: "billing" }, "project-money": { id: "billing" }, "project-kinds": { id: "billing" }, "project-secrets": { id: "billing" }, "project-repositories": { id: "billing" }, task: { item: "github:acme/api#131" } });

/** A query each page needs to open at all, beyond its subject: a kept file names its run and its file. */
const NEEDS = Object.freeze({ ...SUBJECTS, artifact: { id: "gh-1", name: "report.html" }, "watch-board": { rule: "shop-5xx" } });

test("every page takes its path from the address table, and no two pages share one", () => {
  assert.deepEqual(Object.keys(PAGE_PATHS).sort(), Object.keys(PAGES).sort());
  for (const [name, spec] of Object.entries(PAGES)) assert.equal(spec.path, PAGE_PATHS[name], name);
  const paths = Object.values(PAGE_PATHS);
  assert.equal(new Set(paths).size, paths.length);
  // The pages that carry their subject in the path, and nothing else.
  assert.deepEqual(Object.keys(PAGES).filter((name) => pathParamOf(name) !== null).sort(), ["council", "goal", "project", "project-answers", "project-council", "project-health", "project-home", "project-kinds", "project-knowledge", "project-main", "project-money", "project-progress", "project-repositories", "project-roadmap", "project-roadmap-item", "project-roadmap-update", "project-runs", "project-secrets", "project-skills", "project-views", "resident", "resident-edit", "resident-history", "resident-messages", "starter", "task", "trigger", "trigger-edit", "trigger-history", "trigger-merging", "trigger-tasks"]);
});

test("issue #1359: an always-on automation's four views, each its own address, its name the one segment, and the old address still its Overview", () => {
  assert.equal(hrefOf("resident", { name: "triage" }), "/automation/residents/triage");
  assert.equal(hrefOf("resident-messages", { name: "triage", message: "a".repeat(32) }), `/automation/residents/triage/messages?message=${"a".repeat(32)}`);
  assert.equal(hrefOf("resident-history", { name: "triage", segment: 41 }), "/automation/residents/triage/history?segment=41");
  assert.equal(hrefOf("resident-edit", { name: "triage" }), "/automation/residents/triage/edit");
  for (const [path, name] of [["/automation/residents/triage", "resident"], ["/automation/residents/triage/messages", "resident-messages"], ["/automation/residents/triage/history", "resident-history"], ["/automation/residents/triage/edit", "resident-edit"]]) {
    assert.deepEqual(matchPagePath(path), { name, key: "name", value: "triage" }, path);
  }
  assert.equal(matchPagePath("/automation/residents/triage/other"), null, "no fifth view");
  assert.equal(newAddressOf("/fleet/resident", new URLSearchParams({ name: "triage" })), "/automation/residents/triage");
});

test("an automation's tabs (issue #1359) are each under its row, and none is taken for a row of its own", () => {
  for (const [page, tail] of [["trigger-tasks", "/tasks"], ["trigger-edit", "/edit"], ["trigger-merging", "/merging"], ["trigger-history", "/history"]]) {
    assert.equal(hrefOf(page, { index: 1 }), `/automation/triggers/2${tail}`, page);
    assert.deepEqual(matchPagePath(`/automation/triggers/2${tail}`), { name: page, key: "index", value: "1" }, page);
    const opened = pageOfPath(`/automation/triggers/2${tail}`);
    assert.equal(opened.name, page);
    assert.deepEqual(parsePageQuery(page, opened.searchParams).query, { index: 1 }, page);
    // A row that is no row, and a tab under Add a trigger's own address, are refused, never read as another row.
    assert.ok(pageOfPath(`/automation/triggers/0${tail}`).refusal, page);
    assert.ok(pageOfPath(`/automation/triggers/new${tail}`).refusal, page);
  }
  // The Tasks tab's own query: what it shows and how, each refused by its rule; the default is left out of its address.
  assert.deepEqual(parsePageQuery("trigger-tasks", new URLSearchParams("index=1&show=all&as=list")).query, { index: 1, show: "all", as: "list" });
  assert.deepEqual(parsePageQuery("trigger-tasks", new URLSearchParams("index=1&show=open&as=lanes")).query, { index: 1 });
  assert.ok(parsePageQuery("trigger-tasks", new URLSearchParams("index=1&show=done")).refusal);
  assert.ok(parsePageQuery("trigger-tasks", new URLSearchParams("index=1&as=grid")).refusal);
  assert.ok(parsePageQuery("trigger-merging", new URLSearchParams("index=1&show=all")).refusal, "a query a tab does not take is refused");
  // The old address of a trigger's page still moves to its Overview.
  assert.equal(newAddressOf("/config/trigger", new URLSearchParams("index=2")), "/automation/triggers/3");
});

test("a trigger's address is its row number, its index plus one, and reads back as the index", () => {
  assert.equal(hrefOf("trigger", { index: 0 }), "/automation/triggers/1");
  assert.equal(hrefOf("trigger", { index: 2 }), "/automation/triggers/3");
  assert.deepEqual(matchPagePath("/automation/triggers/3"), { name: "trigger", key: "index", value: "2" });
  const page = pageOfPath("/automation/triggers/3");
  assert.equal(page.name, "trigger");
  assert.deepEqual(parsePageQuery("trigger", page.searchParams).query, { index: 2 });
  // The index rule's own form: no sign, no leading zero, at most six digits.
  for (const index of ["-1", "01", "1.5", "x", "", "9999999"]) assert.equal(hrefOf("trigger", { index }), null, index);
});

test("issue #1363: a roadmap item's page carries its project and the item, each one segment, and reads both back", () => {
  const item = "github:acme/web#12";
  assert.equal(hrefOf("project-roadmap-item", { id: "web", item }), "/projects/web/roadmap/github%3Aacme%2Fweb%2312");
  assert.equal(hrefOf("project-roadmap-item", { id: "web", item: "gitlab:acme/web!3" }), "/projects/web/roadmap/gitlab%3Aacme%2Fweb!3");
  assert.equal(hrefOf("project-roadmap-item", { id: "web" }), null, "no item, no address");
  assert.equal(hrefOf("project-roadmap-item", { item }), null, "no project, no address");
  assert.equal(pathParamOf("project-roadmap-item"), "item", "its own subject is the item");
  assert.deepEqual(matchPagePath("/projects/web/roadmap/github%3Aacme%2Fweb%2312"), { name: "project-roadmap-item", key: "item", value: item, within: [["id", "web"]] });
  // The pages one segment shorter keep their own: the tab, and a project's Overview.
  assert.deepEqual(matchPagePath("/projects/web/roadmap"), { name: "project-roadmap", key: "id", value: "web" });
  assert.equal(matchPagePath("/projects/web/roadmap/a/b"), null, "an item is one segment");
  const opened = pageOfPath("/projects/web/roadmap/github%3Aacme%2Fweb%2312");
  assert.equal(opened.name, "project-roadmap-item");
  assert.deepEqual(parsePageQuery("project-roadmap-item", opened.searchParams).query, { id: "web", item });
  assert.match(pageOfPath("/projects/web/roadmap/github%3Aacme%2Fweb%2312", new URLSearchParams("id=api")).refusal, /already names the id/);
  assert.match(pageOfPath("/projects/web/roadmap/github%3Aacme%2Fweb%2312", new URLSearchParams("item=x")).refusal, /already names the item/);
  assert.match(pageOfPath("/projects/%E0/roadmap/github%3Aacme%2Fweb%2312").refusal, /must name the id/);
  // The query's own rule refuses what is no project or no item, never echoing it.
  for (const bad of ["github:acme/api", "#41", "local:ops#15", "<script>#1"]) {
    const refusal = parsePageQuery("project-roadmap-item", new URLSearchParams({ id: "web", item: bad })).refusal;
    assert.ok(refusal, bad);
    assert.ok(!refusal.includes(bad), `${bad} is not echoed`);
  }
  assert.ok(parsePageQuery("project-roadmap-item", new URLSearchParams({ id: "Web!", item })).refusal);
  // The route table answers it, behind the page's own auth.
  const route = lookupRoute("GET", "/projects/web/roadmap/github%3Aacme%2Fweb%2312")?.route;
  assert.equal(route?.page, "project-roadmap-item");
  assert.equal(route?.auth, "viewer");
});

test("a resident, a starter and a project carry their name in the path, encoded, and read it back", () => {
  assert.equal(hrefOf("resident", { name: "triage", question: "q1" }), "/automation/residents/triage?question=q1");
  assert.equal(hrefOf("starter", { name: "dev-team" }), "/automation/starters/dev-team");
  assert.equal(hrefOf("project", { id: "billing" }), "/projects/billing/settings");
  assert.equal(hrefOf("resident", { name: "a b" }), "/automation/residents/a%20b");
  assert.deepEqual(matchPagePath("/automation/residents/a%20b"), { name: "resident", key: "name", value: "a b" });
  for (const [name, subject] of Object.entries(SUBJECTS)) {
    const href = hrefOf(name, subject);
    const page = pageOfPath(new URL(href, "http://x").pathname);
    assert.equal(page.name, name, href);
    assert.ok(parsePageQuery(name, page.searchParams).query, href);
    // No subject: the page's path cannot be written.
    assert.equal(hrefOf(name), null, name);
  }
});

test("a fixed path wins over a pattern, and a subject that is not one, or one the query names again, is refused", () => {
  assert.equal(pageOfPath("/automation/triggers/new").name, "trigger-add");
  assert.equal(lookupRoute("GET", "/automation/triggers/new").route.page, "trigger-add");
  assert.equal(lookupRoute("GET", "/automation/triggers/3").route.page, "trigger");
  assert.equal(lookupRoute("HEAD", "/projects/billing/settings").route.page, "project");
  assert.equal(lookupRoute("GET", "/projects/billing").route.page, "project-home");
  assert.equal(lookupRoute("GET", "/projects/billing/runs").route.page, "project-runs");
  assert.equal(lookupRoute("GET", "/projects/billing/roadmap").route.page, "project-roadmap");
  assert.equal(lookupRoute("GET", "/projects/billing/skills").route.page, "project-skills");
  assert.equal(lookupRoute("GET", "/projects/billing/council").route.page, "council");
  for (const path of ["/automation/triggers/0", "/automation/triggers/01", "/automation/triggers/x"]) assert.ok(pageOfPath(path).refusal, path);
  assert.match(pageOfPath("/automation/triggers/3", new URLSearchParams("index=1")).refusal, /already names the index/);
  assert.match(pageOfPath("/projects/billing/settings", new URLSearchParams("id=web")).refusal, /already names the id/);
  assert.equal(pageOfPath("/automation/residents/a/b"), null, "a name is one segment");
});

test("every old address moves to the page it named, its query kept, and needs the subject a moved page's path carries", () => {
  for (const [old, name] of Object.entries(OLD_ADDRESSES)) {
    const subject = NEEDS[name] ?? {};
    const to = newAddressOf(old, new URLSearchParams(subject));
    assert.ok(to, old);
    const url = new URL(to, "http://x");
    assert.ok(!Object.hasOwn(OLD_ADDRESSES, url.pathname), `${old} moves to a new address`);
    const page = pageOfPath(url.pathname, url.searchParams);
    // Issue #1711: every dispatcher is a part of Watch.
    const opens = name === "dispatchers" ? "watch" : name;
    assert.equal(page.name, opens, old);
    assert.ok(parsePageQuery(opens, page.searchParams).query, old);
    assert.equal(returnPathOf(`${old}?${new URLSearchParams(subject)}`), to.split("#")[0], `${old}: a sign-in's next returns there`);
    if (pathParamOf(name) !== null) assert.equal(newAddressOf(old), null, `${old} with no subject`);
  }
  assert.equal(newAddressOf("/config/trigger", new URLSearchParams("index=2&becauseRun=gh-1")), "/automation/triggers/3?becauseRun=gh-1");
  assert.equal(newAddressOf("/fleet/resident", new URLSearchParams("name=triage&question=q1")), "/automation/residents/triage?question=q1");
  assert.equal(newAddressOf("/insights", new URLSearchParams("range=7d")), "/spend?range=7d");
  assert.equal(newAddressOf("/config/devices"), "/settings/access");
  assert.equal(newAddressOf("/runs"), null, "an address that did not move is no old address");
});

/**
 * Where an address lands by the console's own rules, as the server answers it: an old address by `newAddressOf`, a page's query
 * that moved by the page's own 308 (a resident's `?message=`), else the page itself, its query judged by its parser. Returns the
 * page, the address it answers on and how many redirects it took to get there.
 */
function landOf(address) {
  let url = new URL(address, "http://console.invalid");
  for (let hops = 0; hops < 4; hops += 1) {
    let moved = null;
    if (Object.hasOwn(OLD_ADDRESSES, url.pathname)) moved = newAddressOf(url.pathname, url.searchParams);
    else {
      const page = pageOfPath(url.pathname, url.searchParams);
      assert.ok(page && !page.refusal, `${address}: ${url.pathname}${url.search} is a page (${page?.refusal ?? "none"})`);
      if (page.name === "resident") moved = residentMessagesAddressOf(page.searchParams);
      // Issue #1711: every dispatcher is a part of Watch, named by the redirect itself.
      if (page.name === "dispatchers" && dispatchersAddressOf(page.searchParams) !== null) return { name: "watch", at: dispatchersAddressOf(page.searchParams), hops: hops + 1 };
      if (moved === null) {
        const parsed = parsePageQuery(page.name, page.searchParams);
        assert.ok(parsed.query, `${address}: ${page.name} takes ${url.search || "no query"} (${parsed.refusal})`);
        return { name: page.name, at: `${url.pathname}${url.search}`, hops };
      }
    }
    assert.ok(moved, `${address}: names a subject its page needs`);
    url = new URL(moved, "http://console.invalid");
  }
  assert.fail(`${address}: still moving after four redirects`);
}

// Issue #1359, its last part: every address the Automations section answered on before #1534 built its first page, each with
// the query forms its page took then, lands on its page now, in one redirect at most, and a sign-in's next returns there.
test("every address the Automations section had before #1534, with its old queries, lands on its page in one redirect at most", () => {
  const walked = new Set();
  for (const [address, name] of AUTOMATION_ADDRESSES_BEFORE_1534) {
    const landed = landOf(address);
    assert.equal(landed.name, name, address);
    assert.ok(landed.hops <= 1, `${address}: ${landed.hops} redirects`);
    assert.equal(landOf(returnPathOf(address)).at.split("#")[0], landed.at.split("#")[0], `${address}: a sign-in's next lands where its redirect does`);
    walked.add(new URL(address, "http://x").pathname);
  }
  // Every old address that moved to a page of the section is walked, and every page of the section it had then.
  const SECTION_BEFORE = ["automation", "trigger", "trigger-add", "trigger-check", "watch", "watch-board", "dispatchers", "residents", "resident", "starters", "starter", "automation-map"];
  for (const [old, page] of Object.entries(OLD_ADDRESSES)) if (SECTION_BEFORE.includes(page)) assert.ok(walked.has(old), `${old} is walked`);
  for (const page of SECTION_BEFORE) assert.ok(AUTOMATION_ADDRESSES_BEFORE_1534.some(([, name]) => name === page), `${page} is landed on`);
  // A message drawn whole goes to Messages with the old address in one hop, its question left to the Overview it belongs to.
  assert.equal(newAddressOf("/fleet/resident", new URLSearchParams(`name=triage&message=${"ab".repeat(16)}`)), `/automation/residents/triage/messages?message=${"ab".repeat(16)}`);
  assert.equal(residentMessagesAddressOf(new URLSearchParams(`name=triage&question=${"c".repeat(64)}&message=${"ab".repeat(16)}`)), `/automation/residents/triage/messages?message=${"ab".repeat(16)}`);
  assert.equal(residentMessagesAddressOf(new URLSearchParams("name=triage")), null);
  assert.equal(residentMessagesAddressOf(new URLSearchParams(`name=triage&message=a&message=b`)), null, "two messages are the page's own refusal");
  // Two names are two residents, never the first one's Messages: the old address then has no subject, which is its 400.
  const twoNames = new URLSearchParams(`name=triage&name=labeler&message=${"ab".repeat(16)}`);
  assert.equal(residentMessagesAddressOf(twoNames), null, "two names move nowhere");
  assert.equal(newAddressOf("/fleet/resident", twoNames), null, "and the old address keeps its 400");
  assert.equal(returnPathOf(`/fleet/resident?${twoNames}`), null, "and a sign-in's next is refused");
});

// Issue #1363, its last part: every address the roadmap pages answered on before #1556 drew the first of them from its card,
// each with the query forms its page took then, still opens its page at that address (each kept its address), a sign-in's
// next returns there, and an old panel's anchor names what took its part, which that page draws for every role.
test("every address the roadmap pages had before #1556, with its old queries and anchors, lands on its page", () => {
  const golden = (name, role) => readFileSync(new URL(`./fixtures/console/${name}.${role}.html`, import.meta.url), "utf8");
  for (const [address, name] of ROADMAP_ADDRESSES_BEFORE_1556) {
    const sent = sentOf(address);
    const landed = landOf(sent);
    assert.equal(landed.name, name, address);
    assert.equal(landed.hops, 0, `${address}: still its page's own address`);
    assert.equal(returnPathOf(sent), landed.at, `${address}: a sign-in's next returns there`);
    const anchor = anchorOf(address);
    if (anchor === null) continue;
    assert.ok(anchor.to, `${address}: an old panel's anchor moves`);
    for (const role of ["operator", "viewer"]) {
      const page = golden(name, role);
      assert.ok(page.includes(` id="${anchor.to}"`), `${address}: the ${role}'s page draws ${anchor.to}`);
      assert.ok(!page.includes(` id="${anchor.id}"`), `${address}: and nothing of the old id, which the script would then leave`);
    }
  }
  // Every old panel of the three pages is walked by its anchor, each moves, and nothing else does.
  const walked = new Set(ROADMAP_ADDRESSES_BEFORE_1556.map(([address]) => anchorOf(address)?.id).filter(Boolean));
  assert.deepEqual([...walked].sort(), Object.values(OLD_ROADMAP_PANELS).flat().sort());
  assert.deepEqual(Object.keys(OLD_PANEL_ANCHORS).sort(), [...new Set([...walked, ...Object.values(OLD_PROJECT_PANELS).flatMap(Object.keys), ...Object.keys(OLD_COUNCIL_PANELS), ...Object.values(OLD_AUTOMATION_PANELS).flatMap(Object.keys), ...Object.values(OLD_PANELS_1360).flatMap(Object.keys), ...Object.values(OLD_PANELS_1714).flatMap(Object.keys), ...Object.values(OLD_PANELS_1713).flatMap(Object.keys), ...Object.values(OLD_PANELS_1712).flatMap(Object.keys), ...Object.values(OLD_PANELS_1792).flatMap(Object.keys), "p-question", "zt-counting", "p-wco-list", "p-wrm-goal", "p-wrm-lanes", ...OLD_PANELS_1706, ...OLD_PANELS_1707, ...OLD_PANELS_1708, ...OLD_PANELS_1721, ...OLD_PANELS_1720, ...OLD_PANELS_1719, ...Object.keys(OLD_RUN_PANELS), ...IN_LINE_PANELS.filter((id) => !Object.hasOwn(OLD_RUN_PANELS, id))])].sort(), "and those of #1360, of #1712, of #1713, of #1714 and of the project pages, walked below");
  for (const page of Object.keys(OLD_ROADMAP_PANELS)) assert.ok(ROADMAP_ADDRESSES_BEFORE_1556.some(([address, name]) => name === page && !address.includes("#")), `${page} is landed on`);
  // No old address of OLD_ADDRESSES names a roadmap page: one a later change adds goes in the table above.
  const ROADMAP_PAGES = ["project-roadmap", "project-roadmap-item", "project-roadmap-update", "projects-timeline", "projects-lists"];
  assert.deepEqual(Object.entries(OLD_ADDRESSES).filter(([, page]) => ROADMAP_PAGES.includes(page)), []);
  // The old Roadmap tab's views both open the page, each its own way (the timeline first or the lanes), never a refusal.
  for (const view of ["lanes", "timeline"]) assert.deepEqual(parsePageQuery("project-roadmap", new URLSearchParams(`id=web&view=${view}`)).query, { id: "web", view });
});

// Issue #1363, its last part: every address of the project pages before their cards, with its old queries and every old panel's
// anchor, opens the right page and lands on the panel that took its part, for an operator and for a viewer.
test("every address and panel link the project pages had before #1363 and #1709 lands on its page and on what took its part, for an operator and a viewer", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const drawn = Object.fromEntries(["operator", "viewer"].map((role) => [role, new Map()]));
  const pageOf = (name, role) => {
    // Settings with every panel filled, its money with a login chosen, and a council that voted; each other page's own golden.
    const file = { project: `panels/project-settings.${role}`, "project-money": `panels/project-settings-login.${role}`, council: `panels/council-flagged.${role}` }[name] ?? `${name}.${role}`;
    if (!drawn[role].has(file)) drawn[role].set(file, readFileSync(new URL(`./fixtures/console/${file}.html`, import.meta.url), "utf8"));
    return drawn[role].get(file);
  };
  const walked = new Set();
  for (const [address, name, query] of PROJECT_ADDRESSES_BEFORE_1363) {
    const sent = sentOf(address);
    const landed = landOf(sent);
    assert.equal(landed.name, name, address);
    assert.ok(landed.hops <= 1, `${address}: one redirect at most`);
    assert.equal(landed.hops, address.startsWith("/config/") ? 1 : 0, `${address}: every address under /projects is still its page's own`);
    assert.equal(returnPathOf(sent), landed.at, `${address}: a sign-in's next returns there`);
    const url = new URL(landed.at, "http://console.invalid");
    const read = parsePageQuery(name, pageOfPath(url.pathname, url.searchParams).searchParams).query;
    for (const [key, value] of Object.entries(query)) assert.equal(read[key], value, `${address}: ${key}`);
    if (!address.includes("#")) continue;
    const id = address.slice(address.indexOf("#") + 1);
    // Issue #1709: a part of Settings may stand on a page of its own now, which the script opens in place of this one.
    const [there, to] = name === "project" ? OLD_PROJECT_ANCHORS[id] : [name, { ...OLD_PROJECT_PANELS[name], ...(name === "council" ? OLD_COUNCIL_PANELS : {}) }[id] ?? id];
    walked.add(id);
    for (const role of ["operator", "viewer"]) {
      const where = `${address}, ${role}`;
      // The fragment stays with the browser over a redirect, so the page's script reads it at the new address.
      const w = runConsoleScript(CONSOLE_SCRIPT, pageOf(name, role), { url: `${landed.at}#${id}` });
      if (name !== "project") assert.equal(w.location.hash, `#${to}`, where);
      else assert.deepEqual(w.location.replaced, [`${hrefOf(there, { id: query.id })}#${to}`], where);
      const page = pageOf(there, role);
      assert.match(page, new RegExp(`<section id="${to}" data-panel>`), `${where}: ${to} is on the page`);
      assert.equal(page.includes(`<section id="${to}" data-panel></section>`), role === "viewer" && OPERATORS_PANELS.includes(to), `${where}: ${to} says something`);
      if (to !== id) assert.ok(!pageOf(name, role).includes(` id="${id}"`), `${where}: nothing of the old id`);
    }
  }
  // Every old panel is walked, and each is in the table the script reads.
  for (const [old, to] of [...Object.values(OLD_PROJECT_PANELS).flatMap(Object.entries), ...Object.entries(OLD_COUNCIL_PANELS)]) {
    assert.ok(walked.has(old), old);
    assert.equal(OLD_PANEL_ANCHORS[old], to, old);
  }
  for (const old of Object.keys(OLD_PROJECT_ANCHORS)) assert.ok(walked.has(old), old);
});

test("every old anchor of a project's pages names a part one of those pages draws (#1708)", () => {
  const pages = ["./fixtures/console/", "./fixtures/console/panels/"].map((at) => new URL(at, import.meta.url)).flatMap((dir) => readdirSync(dir).filter((f) => /^project.*\.html$/.test(f)).map((f) => readFileSync(new URL(f, dir), "utf8"))).join("\n");
  for (const old of OLD_PANELS_1708) for (const to of OLD_PANEL_ANCHORS[old].split(" ")) assert.ok(pages.includes(` id="${to}"`), `${old} leads to ${to}`);
});

// Issues #1361 and #1716: the panels Spend's pages had before their cards, and those of the cards before they were calm, by the page that drew each.
const OLD_SPEND_PANELS = Object.freeze({
  insights: ["p-week", "p-today", "p-tokens", "p-avg", "p-over", "p-byflow", "p-bymodel", "p-byproject", "p-sizes", "p-caps", "p-whatif", "p-plan", "p-split", "p-wsp-top", "p-wsp-missing", "p-wsp-days", "p-wsp-plans", "p-wsp-export", "p-wsp-projects", "p-wsp-today", "p-wpc-spend", "p-wpc-order"],
  "insights-budget-split": ["p-env-kpi", "p-alloc-kpi", "p-spent-kpi", "p-plan-kpi", "p-split", "p-split-history", "p-priorities", "p-envelope", "p-plan-reasons", "p-split-counts", "p-split-states", "p-wsv-split", "p-wsv-manager"],
  "insights-capacity": ["p-cap-busy", "p-cap-peak", "p-cap-wait", "p-cap-mem", "p-cap-window", "p-cap-hosts", "p-cap-key", "p-cap-coverage", "p-cap-states", "p-wsv-capacity"],
  "insights-breakdown": ["p-bk-spend", "p-bk-runs", "p-bk-plans", "p-bk-top", "p-daily", "p-daily-flow", "p-breakdown", "p-whatif-flow", "p-plans", "p-money-legend", "p-provenance", "p-bk-states", "p-wsv-breakdown"],
  "models-edit": ["p-wme-states", "p-wme-role", "p-wme-pools", "p-wme-canary", "p-wme-quota", "p-wme-watch"],
});
test("every panel Spend's pages had before their cards is still reached by its anchor: drawn under its own id, or swapped for what took its part", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const moved = new Set();
  for (const [page, ids] of Object.entries(OLD_SPEND_PANELS)) for (const role of ["operator", "viewer"]) {
    const markup = readFileSync(new URL(`./fixtures/console/${page}.${role}.html`, import.meta.url), "utf8");
    for (const id of ids) {
      const hash = runConsoleScript(CONSOLE_SCRIPT, markup, { url: `${PAGE_PATHS[page]}?range=7d#${id}` }).location.hash;
      assert.ok(markup.includes(` id="${hash.slice(1)}"`), `${page}#${id}, ${role}: ${hash} is drawn`);
      assert.notEqual(hash, `#${id}`, `${page}#${id} is drawn no more`);
      moved.add(`${page}#${id}`);
    }
  }
  assert.deepEqual([...moved].sort(), Object.keys(OLD_SPEND_PANELS).flatMap((page) => Object.keys(OLD_PAGE_ANCHORS[PAGE_PATHS[page]]).map((id) => `${page}#${id}`)).sort(), "each anchor of the tables is one of those, and moves");
});

/** Issue #1707: the live panels and the draft of New task, when it was a dialog over the board. */
const OLD_PANELS_1707 = Object.freeze(["p-wn-next", "p-wn-pi", "p-wn-draft"]);
const OLD_PANELS_1708 = ["p-wam-main", ...["goal", "progress", "board", "chains", "delivered", "views", "numbers", "you", "health", "knowledge", "council", "runs", "spend", "settings"].map((id) => `p-wp-${id}`), "p-wps-grid", "p-wps-across", "p-wps-new", ...["now", "weeks", "week", "parts", "pic", "when"].map((id) => `p-wpg-${id}`), ...["answers", "kept", "council", "form", "reconfirm", "proposed"].map((id) => `p-wk-${id}`), ...["list", "bad", "where", "skill"].map((id) => `p-wsk-${id}`)];
/** Set up, Home's first run and the Timeline page before #1721. */
const OLD_PANELS_1721 = Object.freeze([...["list", "services", "model", "first", "viewer", "github", "ask"].map((id) => `p-wsu-${id}`), ...["steps", "new", "lanes", "ask"].map((id) => `p-wfr-${id}`), "p-wrt-chart", "su-github"]);

/** Projects > Lists, Projects > Timeline a roadmap item, an update and a project's views before #1720. */
const OLD_PANELS_1720 = Object.freeze([...["board", "lists", "changed", "who"].map((id) => `p-wl-${id}`), ...["chart", "path", "parked", "blocked"].map((id) => `p-wtl-${id}`), ...["item", "parts", "deps", "cost", "history", "off"].map((id) => `p-wri-${id}`), ...["changes", "read", "judge", "states"].map((id) => `p-wru-${id}`), ...["view", "matrix", "timeline", "board", "counts", "resident", "custom", "shape", "form", "proposed", "all", "repository", "numbers"].map((id) => `p-wv-${id}`)]);

/** The page of one fault before #1719. */
const OLD_PANELS_1719 = Object.freeze(["ask", "night", "well", "tasks", "share", "set", "where", "states"].map((id) => `p-wfl-${id}`));

/** Home, Tasks, Needs you and a task's page before #1706, whose anchors the walk over release 5.8.1 opens, and three that came after it. */
const OLD_PANELS_1706 = Object.freeze([
  ...["flow", "runs", "new", "goal", "you", "work", "next", "suggest", "activity", "pins", "week"].map((id) => `p-wh-${id}`), "p-wb-board", "p-wb-panel",
  ...["needs", "council", "settled", "checked", "how", "states"].map((id) => `p-wrq-${id}`), "p-wtc-chain", ...["ask", "states", "set", "done", "settled", "story", "props", "parts", "journey"].map((id) => `p-wt-${id}`),
]);
/** The panels System, Runs, Runs > Zero touch and a kept page drew before issue #1360, each the id a link named it by, and the one that took its part. */
const OLD_PANELS_1360 = Object.freeze({
  system: { "p-waiting": "p-wsc-queues", "p-active": "p-wsc-machines", "p-caps": "p-wsc-all", "p-waitlists": "p-wsc-queues", "p-hosts": "p-wsc-health" },
  runs: { "p-filters": "p-wrsn-find", "p-summary": "p-wrsn-day", "p-runs": "p-wrsn-all" },
  artifact: { "p-artifact": "p-wkpc-page" },
  sandboxes: { "p-sb-run": "p-wsbc-all", "p-sb-new": "p-wsbc-fresh", "p-sb-open": "p-wsbc-now", "p-sb-kept": "p-wsbc-all", "p-sb-browser": "p-wsbc-how" },
  "zero-touch": { "p-zt-rate": "p-wzc-nums", "p-zt-streak": "p-wzc-nums", "p-zt-wait": "p-wzc-nums", "p-zt-handled": "p-wzc-nums", "p-zt-projects": "p-wzc-projs", "p-zt-causes": "p-wzc-rules", "p-zt-questions": "p-wzc-asks", "p-zt-fixes": "p-wzc-fixed" },
});

/** The panels System and Fleet's pages drew before issue #1714, each with the one that took its part. */
const OLD_PANELS_1714 = Object.freeze({
  system: { "p-ws-state": "p-wsc-now", "p-ws-problems": "p-wsc-look", "p-ws-machines": "p-wsc-health", "p-ws-line": "p-wsc-queues", "p-ws-limits": "p-wsc-all", "p-ws-deeper": "p-wsc-rest", "p-ws-pause": "p-wsc-now" },
  fleet: { "p-wf-state": "p-wfc-state", "p-wf-filter": "p-wfc-filter", "p-wf-machines": "p-wfc-machines", "p-wf-line": "p-wfc-all" },
  jobs: { "p-wj-state": "p-wjc-state", "p-wj-active": "p-wjc-active", "p-wj-queues": "p-wjc-qall", "p-wj-held": "p-wjc-hall", "p-wj-failed": "p-wjc-fall", "p-wj-pause": "p-wjc-pause", "p-wj-sched": "p-wjc-schedall" },
  locks: { "p-wlk-list": "p-wlc-all", "p-wlk-line": "p-wlc-line", "p-wlk-held": "p-wlc-held", "p-wlk-how": "p-wlc-set", "p-wlk-states": "p-wlc-states" },
  venues: { "p-wvn-list": "p-wvc-all", "p-wvn-compare": "p-wvc-compare", "p-wvn-one": "p-wvc-one", "p-wvn-serves": "p-wvc-serves", "p-wvn-floors": "p-wvc-fl", "p-wvn-gateway": "p-wvc-gw" },
  network: { "p-wnet-refused": "p-wnc-all", "p-wnet-suggest": "p-wnc-suggest", "p-wnet-lists": "p-wnc-listall", "p-wnet-edit": "p-wnc-edit", "p-wnet-reach": "p-wnc-rule", "p-wnet-inbound": "p-wnc-inbound", "p-wnet-states": "p-wnc-states" },
});

/** The panels Runs, Outcomes, Zero touch, Kept pages and Sandboxes drew before issue #1713, each with the one that took its part. */
const OLD_PANELS_1713 = Object.freeze({
  runs: { "p-wrs-find": "p-wrsn-find", "p-wrs-list": "p-wrsn-all", "p-wrs-delivered": "p-wrsn-out", "p-wrs-asks": "p-wrsn-asks" },
  outcomes: { "p-wo-numbers": "p-woc-table", "p-wo-states": "p-woc-missed", "p-wo-by": "p-woc-table", "p-wo-list": "p-woc-list", "p-wo-week": "p-woc-week", "p-wo-learn": "p-woc-learned" },
  "zero-touch": { "p-wzt-numbers": "p-wzc-nums", "p-wzt-asks": "p-wzc-asks", "p-wzt-projects": "p-wzc-projs", "p-wzt-fixed": "p-wzc-fixed", "p-wzt-rules": "p-wzc-rules" },
  "kept-pages": { "p-wkl-list": "p-wklc-xtable", "p-wkl-hosts": "p-wklc-xhosts" },
  artifact: { "p-wkp-page": "p-wkpc-page", "p-wkp-ask": "p-wkpc-xask", "p-wkp-side": "p-wkpc-about", "p-wkp-states": "p-wkpc-xstates" },
  sandboxes: { "p-wsb-one": "p-wsbc-one", "p-wsb-kept": "p-wsbc-all", "p-wsb-fresh": "p-wsbc-fresh", "p-wsb-open": "p-wsbc-now", "p-wsb-paused": "p-wsbc-paused", "p-wsb-how": "p-wsbc-how" },
});

/** The panels one starter drew before issue #1792, each with the one that took its part. */
const OLD_PANELS_1792 = Object.freeze({ starter: { "p-wau-readme": "p-wsrc-readme", "p-wau-parts": "p-wsrc-parts", "p-wau-apply": "p-wsrc-where", "p-wau-files": "p-wsrc-files", "p-wau-upgrade": "p-wsrc-up", "p-wau-back": "p-wsrc-back" }, starters: { "p-wau-applied": "p-wstc-yours" }, residents: { "p-wrec-look": "p-waoc-look" } });

/** The panels an always-on automation's Overview, Messages, Edit and History, New always-on automation and Always on drew before issue #1712, each with the one that took its part. */
const OLD_PANELS_1712 = Object.freeze({
  resident: { "p-wrs2-status": "p-wrsc-ask", "p-wrs2-you": "p-wrsc-ask", "p-wrs2-page": "p-wrsc-whole", "p-wrs2-feed": "p-wrsc-week", "p-wrs2-spend": "p-wrsc-week", "p-wrs2-pages": "p-wrsc-kept", "p-wrs2-gets": "p-wrsc-getsall" },
  "resident-messages": { "p-wrs2-messages": "p-wrmc-all", "p-wrs2-reads": "p-wrmc-texts", "p-wrs2-trail": "p-wrmc-told" },
  "resident-history": { "p-wrs2-segments": "p-wrhc-all", "p-wrs2-log": "p-wrhc-log", "p-wrs2-more": "p-wrhc-more", "p-wrs2-delete": "p-wrhc-delete" },
  "resident-edit": { "p-wre-form": "p-wrec-form", "p-wre-change": "p-wrec-change" },
  "resident-new": { "p-wre-add": "p-waon-own" },
  residents: { "p-wre-summary": "p-waoc-all", "p-wre-list": "p-waoc-all", "p-wre-look": "p-waoc-look" },
});

/** The panels a run's page still has and leaves empty while the run is in line, where each drew a line of its own before issue #1360. */
const IN_LINE_PANELS = Object.freeze(["p-chat", "p-transcript", "p-workspace"]);

/** The panels a run's page drew before issue #1360, each with what took its part on an ended run's page, and on that of one at work (null: nothing it draws). */
const OLD_RUN_PANELS = Object.freeze({
  "p-outcome": ["p-wr-outcome", "p-wrl-progress"], "p-why": ["p-wr-outcome", null], "p-host": ["p-wr-props", "p-wrl-facts"], "p-progress": ["p-wr-did", "p-wrl-progress"], "p-chat": ["p-wr-did", null],
  "p-terminal": ["p-wrnc-term", "p-wrl-facts"], "p-tail": ["p-wr-did", "p-transcript"], "p-secrets": ["p-wr-could", "p-wrl-facts"], "p-sandbox": ["p-wr-could", "p-wrl-facts"],
  "p-loaded": ["p-wrnc-loaded", "p-wrl-facts"], "p-cost": ["p-wrnc-money", "p-wrl-facts"], "p-models": ["p-wrnc-money", "p-wrl-facts"], "p-chain": ["p-wrnc-related", "p-wrl-facts"],
  ...Object.fromEntries(["p-record", "p-rest", "p-run", "p-resources", "p-session"].map((id) => [id, ["p-wr-props", "p-wrl-facts"]])),
});

test("issue #1360: a run's old panel anchors land on what took their part on the page its state has, and a part a reader has none of moves nowhere", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const page = (name) => readFileSync(new URL(`./fixtures/console/${name}.html`, import.meta.url), "utf8");
  const lands = (html, id) => runConsoleScript(CONSOLE_SCRIPT, html, { url: `/run?id=gh-4c2e#${id}` }).location.hash;
  const ended = page("panels/run-ended.operator"), live = page("panels/run-live.operator"), refused = page("panels/run-live-refused.operator"), viewer = page("panels/run-ended.viewer");
  for (const [id, [now, atWork]] of Object.entries(OLD_RUN_PANELS)) {
    assert.ok([OLD_PANEL_ANCHORS[id]].flat().includes(now), id);
    assert.ok(ended.includes(`<section id="${now}" data-panel><`), `${id}: ${now} is drawn`);
    assert.equal(lands(ended, id), `#${now}`, id);
    assert.equal(lands(live, id), `#${atWork ?? id}`, `${id}: a run at work`);
    // A viewer's page has no What the agent could read; of its money and its terminal it lands on what that page does say.
    const seen = { "p-wr-could": id, "p-wrnc-money": "p-wr-props", "p-wrnc-term": "p-wr-did" }[now] ?? now;
    assert.equal(lands(viewer, id), `#${seen}`, `${id}: a viewer's page`);
  }
  // Why a run was refused, and its host, were two cards and are one.
  for (const id of ["p-outcome", "p-why", "p-host"]) assert.equal(lands(refused, id), "#p-wrl-refused", id);
  // In line, what it says of its chat, its transcript and its workspace is one line, for both; what a person answers has the terminal's way beside it.
  for (const role of ["operator", "viewer"]) for (const id of IN_LINE_PANELS) assert.equal(lands(page(`panels/run-live-lock.${role}`), id), "#p-wrl-state", `${id}, in line, for the ${role}`);
  for (const id of ["p-transcript", "p-workspace"]) assert.equal(lands(live, id), `#${id}`, `${id}: at work, its own`);
  assert.equal(lands(page("panels/run-asks.operator"), "p-terminal"), "#p-chat");
  assert.equal(lands(page("panels/run-live-refused.operator"), "p-workspace"), "#p-wrl-refused");
  // The links other surfaces wrote: a kept file's comment on the forge, the workspace, and the form that runs it again.
  for (const id of ["p-artifacts", "p-workspace", "p-actions"]) assert.equal(lands(ended, id), `#${id}`);
});

test("issues #1712, #1713 and #1714: each panel these pages drew before lands on what took its part, for an operator and a viewer", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  for (const [name, moved] of [...Object.entries(OLD_PANELS_1714), ...Object.entries(OLD_PANELS_1713), ...Object.entries(OLD_PANELS_1712), ...Object.entries(OLD_PANELS_1792)]) {
    const page = drawnWhole(name);
    for (const [id, now] of Object.entries(moved)) {
      assert.equal([OLD_PANEL_ANCHORS[id]].flat()[0], now, id);
      assert.ok(STORED.panels.get(name).has(now), `${name}: ${now} is drawn`);
      assert.ok(!STORED.panels.get(name).has(id), `${name}: and nothing of ${id}`);
      assert.equal(runConsoleScript(CONSOLE_SCRIPT, page, { url: `${hrefOf(name, NEEDS[name])}#${id}` }).location.hash, `#${now}`, `${name}: ${id}`);
    }
  }
});

test("issue #1360: System, Runs, Zero touch, Sandboxes and a kept page keep their addresses, and each old panel's anchor lands on what took its part; Fleet's own p-active and p-hosts lead to Jobs and Machines (#1361)", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  assert.deepEqual([hrefOf("system"), hrefOf("runs"), hrefOf("zero-touch"), hrefOf("artifact"), hrefOf("kept-pages"), hrefOf("sandboxes")], ["/system", "/runs", "/runs/zero-touch", "/runs/kept", "/runs/kept-pages", "/runs/sandboxes"]);
  for (const [name, moved] of Object.entries(OLD_PANELS_1360)) {
    // Sandboxes is an operator's page: a viewer's answer there holds no panel, old or new.
    for (const role of name === "sandboxes" ? ["operator"] : ["operator", "viewer"]) {
      const page = readFileSync(new URL(`./fixtures/console/${name}.${role}.html`, import.meta.url), "utf8");
      for (const [id, now] of Object.entries(moved)) {
        assert.equal([OLD_PANEL_ANCHORS[id]].flat()[0], now, id);
        assert.ok(page.includes(`<section id="${now}" data-panel>`) && !page.includes(` id="${id}"`), `${name} for ${role}: ${id}`);
        assert.equal(runConsoleScript(CONSOLE_SCRIPT, page, { url: `${hrefOf(name)}#${id}` }).location.hash, `#${now}`, `${name}: ${id}`);
      }
    }
  }
  // Zero touch before there is anything to count draws its first card alone, and every old link lands there.
  const early = readFileSync(new URL("./fixtures/console/panels/zero-touch-not-started.operator.html", import.meta.url), "utf8");
  for (const id of [...Object.keys(OLD_PANELS_1360["zero-touch"]), "zt-counting"]) assert.equal(runConsoleScript(CONSOLE_SCRIPT, early, { url: `/runs/zero-touch#${id}` }).location.hash, "#p-wzc-nums", id);
  const fleet = readFileSync(new URL("./fixtures/console/fleet.operator.html", import.meta.url), "utf8");
  assert.equal(runConsoleScript(CONSOLE_SCRIPT, fleet, { url: "/fleet#p-hosts" }).location.hash, "#p-wfc-machines", "Fleet's own, never System's");
  assert.deepEqual([OLD_PAGE_ANCHORS["/fleet"]["p-active"], OLD_PAGE_ANCHORS["/fleet"]["p-hosts"]], ["/fleet/jobs#p-wjc-active", "#p-wfc-machines"]);
  const own = readFileSync(new URL("./fixtures/console/project-runs.operator.html", import.meta.url), "utf8");
  assert.equal(runConsoleScript(CONSOLE_SCRIPT, own, { url: "/projects/web/runs#p-runs" }).location.hash, "#p-runs", "a project's Runs tab draws p-runs itself");
});

// Issue #1363, its last part: a link or a bookmark to an old roadmap panel by its anchor lands on what took its part, swapped in
// place by the page's script (a fragment never reaches the server), and only where the page draws it and nothing of the old id.
test("issue #1719: an old anchor of a fault's page, and of a task's story, lands on something that is drawn in each state it can be in", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const lands = (state, at, id) => {
    const html = readFileSync(new URL(`./fixtures/console/panels/${state}.html`, import.meta.url), "utf8");
    const w = runConsoleScript(CONSOLE_SCRIPT, html, { url: `${at}#${id}` }), to = w.location.hash.slice(1), el = w.document.getElementById(to);
    assert.notEqual(to, id, `${state}: #${id} moves`);
    assert.ok(el && el.firstChild, `${state}: #${id} opens #${to}, which is empty`);
    return to;
  };
  for (const state of ["fault-night.operator", "fault-night.viewer", "fault-over.operator", "fault-let-go.viewer", "fault-none.operator"]) {
    for (const id of Object.keys(OLD_PANEL_ANCHORS).filter((one) => one.startsWith("p-wfl-"))) lands(state, "/tasks/fault", id);
  }
  assert.equal(lands("fault-over.operator", "/tasks/fault", "p-wfl-tasks"), "p-wflc-waits");
  for (const state of ["task-set.operator", "task-change.operator", "task-set.viewer"]) lands(state, "/tasks/github%3Aacme%2Fapi%23131", "p-wt-story");
});

test("an old roadmap panel's anchor is swapped by the page's script for what took its part, and brought into view", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const tab = readFileSync(new URL("./fixtures/console/project-roadmap.operator.html", import.meta.url), "utf8");
  const moved = runConsoleScript(CONSOLE_SCRIPT, tab, { url: "/projects/web/roadmap?view=lanes#p-roadmap-waiting" });
  assert.equal(moved.location.hash, "#p-wrm-waiting");
  assert.deepEqual(moved.history.states, ["/projects/web/roadmap?view=lanes#p-wrm-waiting"], "in place, the query kept, no new entry");
  assert.ok(moved.document.scrolls.some((s) => s.el === moved.document.getElementById("p-wrm-waiting")), "and brought into view");
  const lists = readFileSync(new URL("./fixtures/console/projects-lists.viewer.html", import.meta.url), "utf8");
  assert.equal(runConsoleScript(CONSOLE_SCRIPT, lists, { url: "/projects/lists?id=launch#p-list-about" }).location.hash, "#wl-about");
  // A fragment the page draws, one no old page had, an old one whose new panel this page does not draw, and an old one a page
  // still holds an element of (whatever it is, it is what the link names) stay as they are.
  const both = '<!doctype html><html><body data-page="project-roadmap"><section id="p-roadmap-waiting"></section><section id="p-wrm-waiting" data-panel></section></body></html>';
  for (const [markup, url] of [[tab, "/projects/web/roadmap#p-wrc-road"], [tab, "/projects/web/roadmap#p-roadmap-nothing"], [lists, "/projects/lists#p-roadmap-waiting"], [both, "/projects/web/roadmap#p-roadmap-waiting"]]) {
    const left = runConsoleScript(CONSOLE_SCRIPT, markup, { url });
    assert.equal(left.location.hash, new URL(url, "http://x").hash, url);
    assert.deepEqual(left.history.states, [], `${url}: the address is left as it is`);
  }
});

// Issue #1361: Fleet's one page is four, and a venue's own page is a part of Venues. Every panel the two old pages drew, written out
// here so a later change of the table cannot drop one, and what its anchor opens.
const OLD_FLEET_ANCHORS = Object.freeze({
  "/fleet": { "p-fleetbar": "/fleet/jobs#p-wjc-pause", "p-queues": "/fleet/jobs#p-wjc-qall", "p-active": "/fleet/jobs#p-wjc-active", "p-held": "/fleet/jobs#p-wjc-hall", "p-failed": "/fleet/jobs#p-wjc-fall", "p-delayed": "/fleet/jobs#p-wjc-hall", "p-schedules": "/fleet/jobs#p-wjc-schedall", "p-hosts": "/fleet#p-wfc-machines", "p-doctor": "/fleet#p-wfc-machines", "p-venues": "/fleet/venues#p-wvc-all" },
  "/fleet/venue?name=podman": { "p-venue": "/fleet/venues?name=podman#p-wvc-all", "p-venue-serves": "/fleet/venues?name=podman#p-wvc-serves", "p-venue-hosts": "/fleet/venues?name=podman#p-wvc-gw", "p-venue-props": "/fleet/venues?name=podman#p-wvc-one", "p-venue-fix": "/fleet/venues?name=podman#p-wvc-one", "p-venue-compare": "/fleet/venues?name=podman#p-wvc-compare" },
  // Issue #1762: Add a machine is one line, and the four steps it had are behind Do it by hand.
  "/fleet/add": { "p-wha-valkey": "/fleet/add?by=hand#p-whac-s1", "p-wha-install": "/fleet/add?by=hand#p-whac-s2", "p-wha-wait": "/fleet/add?by=hand#p-whac-s3", "p-wha-checks": "/fleet/add?by=hand#p-whac-s4" },
  // A machine's page, whose buttons stand in its Settings now: another address, with the machine's name kept.
  "/fleet/host?name=build3": { "p-hoststate": "/fleet/host?name=build3#p-whc-look", "p-hostjobs": "/fleet/host?name=build3#p-whc-list", "p-hostsandboxes": "/fleet/host?name=build3#p-whc-kept", "p-hostbudget": "/fleet/host?name=build3#p-whc-room", "p-hostcap": "/fleet/host?name=build3#p-whc-week", "p-hostrow": "/fleet/host?name=build3#p-whc-labels", "p-hostdoctor": "/fleet/host?name=build3#p-whc-doctor", "p-hostops": "/fleet/host/settings?name=build3#p-whsc-run",
    // Issue #1715: and the panels that page had until it was drawn calm.
    "p-who-now": "/fleet/host?name=build3#p-whc-look", "p-who-jobs": "/fleet/host?name=build3#p-whc-list", "p-who-kept": "/fleet/host?name=build3#p-whc-kept", "p-who-room": "/fleet/host?name=build3#p-whc-room", "p-who-week": "/fleet/host?name=build3#p-whc-week", "p-who-labels": "/fleet/host?name=build3#p-whc-labels", "p-who-doctor": "/fleet/host?name=build3#p-whc-doctor", "p-who-venues": "/fleet/host?name=build3#p-whc-venues", "p-who-probes": "/fleet/host?name=build3#p-whc-probes", "p-wdk-now": "/fleet/host/disk?name=build3#p-wdkc-now" },
  // Issue #1715: a machine's Settings, and the pages that change the fleet, drawn calm.
  "/fleet/host/settings?name=build3": { "p-whs-ident": "/fleet/host/settings?name=build3#p-whsc-f1", "p-whs-room": "/fleet/host/settings?name=build3#p-whsc-f2", "p-whs-venues": "/fleet/host/settings?name=build3#p-whsc-f3", "p-whs-folders": "/fleet/host/settings?name=build3#p-whsc-f4", "p-whs-terminal": "/fleet/host/settings?name=build3#p-whsc-f5", "p-whs-services": "/fleet/host/settings?name=build3#p-whsc-f6", "p-whs-proxy": "/fleet/host/settings?name=build3#p-whsc-f7", "p-whs-image": "/fleet/host/settings?name=build3#p-whsc-f8", "p-whs-images": "/fleet/host/settings?name=build3#p-whsc-f9", "p-whs-valkey": "/fleet/host/settings?name=build3#p-whsc-f10", "p-whs-console": "/fleet/host/settings?name=build3#p-whsc-f11", "p-whs-requests": "/fleet/host/settings?name=build3#p-whsc-f12", "p-wdk-alone": "/fleet/host/disk?name=build3#p-wdkc-xwhen" },
  "/fleet/host/retire?name=build3": { "p-whr-bound": "/fleet/host/retire?name=build3#p-whrc-all", "p-whr-gone": "/fleet/host/retire?name=build3#p-whrc-now", "p-whr-steps": "/fleet/host/retire?name=build3#p-whrc-steps", "p-whr-rename": "/fleet/host/retire?name=build3#p-whrc-renamef" },
  "/fleet/upgrade": { "p-wup-order": "/fleet/upgrade#p-wupc-full", "p-wup-after": "/fleet/upgrade#p-wupc-yours", "p-wup-what": "/fleet/upgrade#p-wupc-stop", "p-wup-back": "/fleet/upgrade#p-wupc-backs" },
});

test("every anchor of the old Fleet and venue pages opens what took its part, on its own page or another (#1361)", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const drawn = Object.fromEntries([["fleet", "/fleet"], ["jobs", "/fleet/jobs"], ["venues", "/fleet/venues"], ["host", "/fleet/host"], ["host-settings", "/fleet/host/settings"], ["host-disk", "/fleet/host/disk"], ["host-retire", "/fleet/host/retire"], ["upgrade", "/fleet/upgrade"], ["panels/host-add-hand", "/fleet/add"]].map(([shot, at]) => [at, readFileSync(new URL(`./fixtures/console/${shot}.operator.html`, import.meta.url), "utf8")]));
  // Automations' own by the walk of #1711 below, Models' with its two pages (`console-models.test.mjs`), the Assistant's, Settings', Setup's and Home's by the walk over release 5.8.1 below.
  const anchorsOfFleet = Object.fromEntries(Object.entries(OLD_PAGE_ANCHORS).filter(([at]) => !at.startsWith("/spend") && at !== "/chat" && at !== "/" && at !== "/setup" && !at.startsWith("/settings") && !at.startsWith("/automation") && at !== "/parked/rules"));
  assert.deepEqual(anchorsOfFleet, Object.fromEntries(Object.entries(OLD_FLEET_ANCHORS).map(([from, anchors]) => {
    const at = new URL(landOf(from).at, "http://x").pathname;
    return [at, Object.fromEntries(Object.entries(anchors).map(([id, to]) => { const url = new URL(to, "http://x"); return [id, url.pathname === at && url.search === new URL(landOf(from).at, "http://x").search ? url.hash : to.replace(/\?name=build3#/, "?#").replace("?by=hand#", "?by=hand&#")]; }))];
  })));
  for (const [from, anchors] of Object.entries(OLD_FLEET_ANCHORS)) {
    const at = landOf(from).at;
    for (const [id, to] of Object.entries(anchors)) {
      const want = new URL(to, "http://x");
      assert.ok(drawn[want.pathname].includes(`id="${want.hash.slice(1)}" data-panel`), `${to} is drawn`);
      assert.ok(!drawn[new URL(at, "http://x").pathname].includes(`id="${id}"`), `${id} is drawn no more`);
      const w = runConsoleScript(CONSOLE_SCRIPT, drawn[new URL(at, "http://x").pathname], { url: `${at}#${id}` });
      const went = w.location.replaced[0] ?? w.history.states.at(-1);
      assert.equal(went, to, `${from}#${id}`);
    }
  }
  // Another page's panel of the same name, and one no old page had, stay as they are.
  for (const url of ["/fleet/jobs#p-failed", "/fleet#p-nothing"]) {
    const w = runConsoleScript(CONSOLE_SCRIPT, drawn[new URL(url, "http://x").pathname], { url });
    assert.deepEqual([w.location.hash, w.location.replaced, w.history.states], [new URL(url, "http://x").hash, [], []], url);
  }
});

test("a saved what-if on the old Spend address goes straight to Breakdown, one redirect and not two", () => {
  assert.equal(newAddressOf("/insights", new URLSearchParams("whatif=acme/m1&flow=fix&range=7d")), "/spend/breakdown?whatif=acme%2Fm1&flow=fix&range=7d");
  assert.equal(newAddressOf("/insights", new URLSearchParams("whatif=acme/m1")), "/spend?whatif=acme%2Fm1");
});

test("every old address is a route before sign-in, and nothing else answers on one", () => {
  for (const old of Object.keys(OLD_ADDRESSES)) {
    const found = lookupRoute("GET", old);
    assert.equal(found.route.oldAddress, true, old);
    assert.equal(found.route.auth, "none", old);
    assert.equal(lookupRoute("HEAD", old).route, found.route, old);
  }
});

test("a sign-in's next takes a new address with its subject, and an old address as the page it moved to", () => {
  assert.equal(returnPathOf("/automation/triggers/3"), "/automation/triggers/3");
  assert.equal(returnPathOf("/automation/residents/triage?question=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"), "/automation/residents/triage?question=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(returnPathOf("/config/trigger?index=2"), "/automation/triggers/3");
  assert.equal(returnPathOf("/config"), "/settings");
  assert.equal(returnPathOf("/insights?range=7d"), "/spend?range=7d");
  assert.equal(returnPathOf("/automation/triggers/3?index=2"), null);
  assert.equal(returnPathOf("/automation/triggers/0"), null);
  assert.equal(returnPathOf("/config/trigger"), null);
  assert.equal(returnPathOf("/config?nope=1"), null);
});

test("the page script tags exactly the pages that take becauseRun", () => {
  const re = new RegExp(BECAUSE_RUN_PATH_SOURCE);
  for (const name of Object.keys(PAGES)) {
    const href = hrefOf(name, SUBJECTS[name] ?? null);
    assert.equal(re.test(new URL(href, "http://x").pathname), BECAUSE_RUN_PAGES.includes(name), name);
  }
});

/** Every golden page and panel the console tests hold, by path. */
function goldens(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? goldens(path) : entry.endsWith(".html") ? [path] : [];
  });
}

/** The console's paths that are not pages: its files, its API, sign-in, the run short links and the sandbox gateway. */
const NOT_PAGES = /^\/(?:static\/|api\/|login(?:\/|$)|logout$|search$|run\/|sandbox\/gateway\/)/;

test("every link a golden draws opens a page this console answers, at its new address, with a query its page takes", () => {
  const files = goldens(new URL("./fixtures/console", import.meta.url).pathname);
  assert.ok(files.length > 700, "the goldens are read");
  const bad = new Set();
  let links = 0;
  // An older release's own account names parts that release had; its addresses are held, its anchors are the walk's above.
  const accountOfReleases = /\/docs\/upgrading\.md$/;
  for (const file of files) {
    for (const [, raw] of readFileSync(file, "utf8").matchAll(/href="(\/[^"]*)"/g)) {
      links += 1;
      const url = new URL(raw.replaceAll("&amp;", "&"), "http://x");
      if (Object.hasOwn(OLD_ADDRESSES, url.pathname)) {
        bad.add(`${file.split("/fixtures/")[1]}: ${raw} is an old address`);
        continue;
      }
      if (NOT_PAGES.test(url.pathname)) continue;
      const page = pageOfPath(url.pathname, url.searchParams);
      const parsed = page === null || page.refusal ? null : parsePageQuery(page.name, page.searchParams);
      if (parsed === null || parsed.refusal) bad.add(`${file.split("/fixtures/")[1]}: ${raw} ${page?.refusal ?? parsed?.refusal ?? "is no page"}`);
    }
  }
  assert.ok(links > 10000, "the links are read");
  assert.deepEqual([...bad].slice(0, 20), []);
});

/** What the stored pages draw: each page's panels, each page's ids, every link with a fragment, `[page's name, its ids, link]`, and which kinds of Network's lists each page leads to. */
const STORED = (() => {
  const panels = new Map(), ids = new Map(), links = [], lists = [];
  const add = (map, name, found) => map.set(name, new Set([...(map.get(name) ?? []), ...found]));
  for (const file of goldens(new URL("./fixtures/console", import.meta.url).pathname)) {
    const text = readFileSync(file, "utf8");
    const name = /data-page="([\w-]+)"/.exec(text)?.[1] ?? null;
    const own = new Set(Array.from(text.matchAll(/\sid="([^"]+)"/g), (m) => m[1]));
    if (name !== null) {
      add(panels, name, Array.from(text.matchAll(/\sid="([^"]+)" data-panel/g), (m) => m[1]));
      add(ids, name, own);
    }
    for (const [, raw] of text.matchAll(/href="([^"]*#[^"]*)"/g)) links.push([file.split("/fixtures/")[1], name, own, raw.replaceAll("&amp;", "&")]);
    for (const [, kind] of text.matchAll(/href="\/fleet\/network\?(?:by=\w+&amp;)?list=(everyone|project|automation)/g)) lists.push(`${name} ${kind}`);
  }
  return { panels, ids, links, lists: new Set(lists) };
})();

/** Issue #1711: a panel of a rule's board that is a line of its last one now, with its old id on the line. */
const LINES = new Set(["p-wwl-issue", "p-wwl-models"]);

/** A page that draws every panel its stored pages draw, for the script that swaps an old anchor. */
const drawnWhole = (name, also = []) => `<!doctype html><html><body data-page="${name}">${[...new Set([...STORED.panels.get(name), ...also])].map((id) => `<section id="${id}" data-panel><p>x</p></section>`).join("")}</body></html>`;

// Issue #1361: one walk over every address and anchor a person may still hold. The list is what release 5.8.1's own stored pages
// drew, with where each part stands now written beside it, so that a later change of a table cannot send one astray unnoticed.
test("every address and every panel's anchor of release 5.8.1 opens what took its part, in one redirect at most (#1361)", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const old = JSON.parse(readFileSync(new URL("./fixtures/console-old-links.json", import.meta.url), "utf8"));
  const kept = Object.entries(old.kept).flatMap(([at, ids]) => ids.map((id) => [`${at}#${id}`, `${at}#${id}`]));
  const all = [...kept, ...Object.entries(old.moved), ...old.top.map((at) => [at, at])];
  assert.equal(all.length, 409, "the whole list is walked");
  const pages = new Map();
  for (const [from, want] of all) {
    const [address, id] = from.split("#");
    const land = landOf(address);
    assert.ok(land.hops <= 1, `${address}: ${land.hops} redirects`);
    if (!pages.has(land.name)) pages.set(land.name, drawnWhole(land.name, all.map(([, to]) => to.split("#")).filter(([at, id]) => id !== undefined && landOf(at).name === land.name && STORED.ids.get(land.name)?.has(id)).map(([, id]) => id)));
    // A redirect that names a part wins over the part the link named, as a browser has it.
    const at = land.at.includes("#") ? land.at : `${land.at}#${id}`;
    const w = runConsoleScript(CONSOLE_SCRIPT, pages.get(land.name), { url: at });
    assert.equal(w.location.replaced[0] ?? w.history.states.at(-1) ?? at, want, from);
    const [to, part] = want.split("#");
    if (!old.top.includes(from)) assert.ok(STORED.ids.get(landOf(to).name).has(part) || LINES.has(part) && STORED.ids.get(landOf(to).name).has(part), `${want}: the page draws it, a panel or a line of one`);
  }
  // The addresses older still, each with the subject its page needs.
  for (const [address, name] of Object.entries(OLD_ADDRESSES)) {
    const land = landOf(`${address}?${new URLSearchParams(name === "trigger" ? { index: "2" } : NEEDS[name] ?? {})}`);
    assert.deepEqual([land.name, land.hops], [name === "dispatchers" ? "watch" : name, 1], address);
  }
});

test("a dispatcher's address that names none, or an empty one, is Watch's list (#1711)", () => {
  for (const qs of ["", "id=", "id=&wf=abc"]) assert.equal(dispatchersAddressOf(new URLSearchParams(qs)), "/automation/watch#p-wwc-disp", qs);
  assert.equal(dispatchersAddressOf(new URLSearchParams("id=infra")), null);
});

// Issue #1711: Map, Check an event and Watch lead with something else now; what each old panel's part became is drawn there, for both roles.
test("every old panel of Map, Check an event, Watch and a dispatcher's page lands on what took its part (#1711)", async () => {
  const { CONSOLE_SCRIPT } = await import("../src/console/script.mjs");
  const { runConsoleScript } = await import("./helpers/script-dom.mjs");
  const land = (file, at) => { const w = runConsoleScript(CONSOLE_SCRIPT, readFileSync(new URL(`./fixtures/console/${file}.html`, import.meta.url), "utf8"), { url: at }); return `${at.split("#")[0]}${w.location.hash}`; };
  for (const role of ["operator", "viewer"]) {
    for (const [page, moves] of Object.entries(OLD_AUTOMATION_PANELS)) for (const [id, to] of Object.entries(moves)) {
      const drawn = readFileSync(new URL(`./fixtures/console/${page}.${role}.html`, import.meta.url), "utf8");
      if (drawn.includes(` id="${to}" data-panel></section>`) || !drawn.includes(` id="${to}"`)) continue;
      assert.equal(land(`${page}.${role}`, `${PAGE_PATHS[page]}#${id}`), `${PAGE_PATHS[page]}#${to}`, `${page}, a ${role}'s: ${id}`);
    }
    assert.equal(land(`watch-board.${role}`, "/automation/watch/board?rule=shop-5xx#p-wwl-viewer"), "/automation/watch/board?rule=shop-5xx#p-wwl-board");
    // A dispatcher's own page keeps its panels, or the line that opens each.
    for (const [file, ids] of [["dispatchers", ["learn", "engine", "journal", "limits", "totals", "steps"]], ["dispatcher-workflow", ["learn", "how", "phases", "checkpoint", "workflows", "limits", "may"]]]) {
      const drawn = readFileSync(new URL(`./fixtures/console/${file}.${role}.html`, import.meta.url), "utf8");
      for (const id of ids) assert.ok(drawn.includes(` id="p-wwl-${id}"`), `${file}, a ${role}'s: ${id}`);
    }
  }
});

/** An id made of what is on the page (a question, an audit row, a lock), which no two stored pages need share. */
const DATED_ID = /^(?:lp-q-[a-f0-9]{12}|seq-(?:\d+|N)|narrow-[\w-]+|lock-[\w.-]+|ask-[\w.-]+|todo-[a-f0-9]{12}(?:-back)?)$/;

// Issue #1416: Network came after that release, so nothing of it is in the list above. Its own addresses: each list by the name a link
// gives it, each grouping, the long list, and its cards; every page that names a list leads to that list's form.
test("Network's page opens every list, grouping and card it is asked for, from each page that leads there, and refuses the rest (#1416)", () => {
  const drawn = STORED.ids.get("network");
  for (const id of ["p-wnc-all", "p-wnc-suggest", "p-wnc-listall", "p-wnc-edit", "p-wnc-rule", "p-wnc-inbound"]) assert.ok(drawn.has(id), id);
  const lists = ["everyone", "project-web", "project-billing", "automation-0", "automation-12"];
  for (const list of lists) for (const by of [null, "project", "automation"]) for (const rows of [null, "all"]) {
    const query = { ...(by === null ? {} : { by }), ...(rows === null ? {} : { rows }), list };
    const address = `/fleet/network?${new URLSearchParams(query)}`;
    assert.deepEqual(landOf(address), { name: "network", at: address, hops: 0 });
    assert.deepEqual({ ...parsePageQuery("network", new URL(address, "http://x").searchParams).query }, query);
    assert.equal(returnPathOf(address), address, `${address}: a sign-in's next returns there`);
  }
  for (const bad of ["list=nobody", "list=project-", "list=automation-x", "list=automation--1", "by=machine", "rows=9", "host=evil.example"]) assert.ok(parsePageQuery("network", new URLSearchParams(bad)).refusal, bad);
  assert.deepEqual([...STORED.lists].sort(), ["network automation", "network everyone", "network project", "project-secrets project", "task automation", "task everyone", "task project", "trigger-edit automation"], "Network leads to each kind, a project's settings to its own, an automation's Edit to its own, a To do to the list a site was opened on since, and one of a task without a list of its own to its project's or everyone's (#1745, #1872)");
});

test("every fragment a stored page links to is on the page it opens (#1361)", () => {
  assert.ok(STORED.links.length > 100000, "the links are read");
  const bad = new Set();
  for (const [file, name, own, raw] of STORED.links) {
    const url = new URL(raw, "http://x/");
    const id = decodeURIComponent(url.hash.slice(1));
    if (raw.startsWith("#")) {
      if (!own.has(id)) bad.add(`${file}: ${raw}`);
      continue;
    }
    const page = raw.startsWith("/") ? pageOfPath(url.pathname, url.searchParams) : null;
    if (page === null || page.refusal || (page.name === name && own.has(id)) || STORED.ids.get(page.name)?.has(id) || DATED_ID.test(id)) continue;
    bad.add(`${file}: ${raw}`);
  }
  assert.deepEqual([...bad].slice(0, 20), []);
});

/** Texts people and tools read: the docs, the settings' example, and every program's own words. `docs/upgrading.md` tells of old releases too. */
const TEXTS = ["README.md", "admin/README.md", "worker/README.md", "receiver/README.md", "gateway/README.md", "docs", "worker/.env.example", "worker/src", "admin/src", "receiver/src", "gateway/src", "image/runner/src"];

/** Paths under a first part the console has too, which are another program's: a forge's API and pages, the receiver's, a file's. */
const NOT_OURS = [/^\/run\//, /^\/watch\/(?!board(?:[?#]|$))/, /^\/projects\/[^/]+\/(?:issues|hooks|merge_requests|access_tokens|protected_branches|repository|environments|members)/, /^\/settings\/(?:apps|branches|keys|hooks|installations)/, /^\/chat\/completions/, /^\/[\w./-]+\.(?:json|ya?ml|sock|mjs)$/];
/** Routes of this console that lead on to a page and are none: the link that a task's issue holds (issue #1697), which has its picture's id where a page has its task. */
const LEADS_ON = [/^\/tasks\/of-picture\?id=[^&#]*$/];

test("every console address in the docs, the notices, doctor's words and the error texts opens a page, and its anchor is there (#1361)", () => {
  const root = new URL("../../", import.meta.url);
  const files = TEXTS.flatMap((at) => {
    const path = new URL(at, root).pathname;
    const walk = (p) => (statSync(p).isDirectory() ? readdirSync(p).flatMap((e) => walk(join(p, e))) : [p]);
    return walk(path);
  }).filter((f) => /\.(?:md|mjs|example|ya?ml|json)$/.test(f) && !/\.generated\.mjs$|node_modules/.test(f));
  const heads = [...new Set([...Object.values(PAGE_PATHS), ...Object.keys(OLD_ADDRESSES)].map((p) => p.split("/")[1]).filter((p) => p !== ""))];
  const address = new RegExp(`(?:^|[^\\w./:@$~\\\\-])(/(?:${heads.join("|")})(?![\\w-])[^\\s"'\`)\\],;|]*)`, "g");
  // A text writes `<name>`, `:index` or nothing where a value stands, so what is judged is the page, the names of what its query
  // takes, and the anchor: never a value.
  const pageAt = (path) => {
    if (Object.hasOwn(OLD_ADDRESSES, path)) return OLD_ADDRESSES[path];
    const fixed = Object.entries(PAGE_PATHS).find(([, to]) => to === path);
    if (fixed) return fixed[0];
    const parts = path.split("/");
    const like = Object.entries(PAGE_PATHS).find(([, to]) => { const own = to.split("/"); return to.includes("/:") && own.length === parts.length && own.every((s, k) => (s.startsWith(":") ? parts[k] !== "" : s === parts[k])); });
    return like?.[0] ?? (/^\/projects\/[^/]+\/overview$/.test(path) ? "project-home" : null);
  };
  const bad = [];
  let read = 0;
  // An older release's own account names parts that release had; its addresses are held, its anchors are the walk's above.
  const accountOfReleases = /\/docs\/upgrading\.md$/;
  for (const file of files) {
    for (const [, raw] of readFileSync(file, "utf8").matchAll(address)) {
      const at = raw.replaceAll("&amp;", "&").replace(/[.:*?]+$/, "");
      if ([...NOT_OURS, ...LEADS_ON].some((re) => re.test(at)) || /[$\\({[]|\/$/.test(at)) continue;
      read += 1;
      const [, path, query = "", id = ""] = /^([^?#]*)(?:\?([^#]*))?(?:#(.*))?$/.exec(at);
      const say = (what) => bad.push(`${file.slice(root.pathname.length)}: ${raw} ${what}`);
      const name = pageAt(path);
      if (name === null) { say("is no page"); continue; }
      const keys = query.split("&").map((pair) => pair.split("=")[0]).filter((key) => /^[a-zA-Z]+$/.test(key));
      const subject = PAGE_PATHS[name].match(/:[a-z]+/g)?.map((key) => key.slice(1)) ?? [];
      const asked = parsePageQuery(name, new URLSearchParams([...subject, ...keys.filter((key) => !subject.includes(key) && !(name === "resident" && key === "message"))].map((key) => [key, "x"])));
      if (/ takes only | takes no /.test(asked.refusal ?? "")) say(`has a query its page refuses: ${asked.refusal}`);
      const here = OLD_PAGE_ANCHORS[PAGE_PATHS[name]] ?? {};
      if (id !== "" && !accountOfReleases.test(file) && !STORED.ids.get(name)?.has(id) && !Object.hasOwn(here, id) && !Object.hasOwn(OLD_PANEL_ANCHORS, id) && !DATED_ID.test(id)) say("names a part its page has not");
    }
  }
  assert.ok(read > 300, `${read} addresses are read`);
  assert.deepEqual(bad.slice(0, 60), []);
});

test("a project whose id one of the console's own pages takes keeps an Overview, at its own address, and the list says so (#1285)", () => {
  assert.deepEqual([...RESERVED_PROJECT_IDS].sort(), Object.keys(WORKER_RESERVED_PROJECT_IDS).sort(), "the console's copy is the worker's list");
  assert.equal(PROJECT_HOME_ALIAS, "/projects/:id/overview");
  // The fixed path is the Projects section's page; the project's Overview is at the alias, linked from everywhere.
  assert.equal(lookupRoute("GET", "/projects/timeline").route.page, "projects-timeline");
  assert.equal(hrefOf("project-home", { id: "timeline" }), "/projects/timeline/overview");
  assert.equal(hrefOf("project-home", new URLSearchParams("id=lists")), "/projects/lists/overview");
  // Issue #1708: `/projects/new` is where a project is made, so one of that id opens at its longer address, and no other page took it.
  assert.equal(hrefOf("project-home", { id: "new" }), "/projects/new/overview");
  assert.equal(pageOfPath("/projects/new").name, "project-new");
  assert.equal(lookupRoute("GET", "/projects/new").route.page, "project-new");
  assert.equal(hrefOf("project-home", { id: "billing" }), "/projects/billing", "any other project keeps its plain address");
  for (const id of ["timeline", "new", "billing"]) {
    assert.equal(lookupRoute("GET", `/projects/${id}/overview`).route.page, "project-home", id);
    assert.deepEqual(matchPagePath(`/projects/${id}/overview`), { name: "project-home", key: "id", value: id });
    const page = pageOfPath(`/projects/${id}/overview`);
    assert.equal(page.name, "project-home", id);
  }
  // Its other tabs never needed one: their paths are longer.
  assert.equal(hrefOf("project-roadmap", { id: "timeline" }), "/projects/timeline/roadmap");
  const view = { role: "operator", data: { snapshot: { projects: { projects: [{ id: "timeline", members: ["github:acme/web"] }, { id: "billing", members: [] }] }, parked: [] } } };
  const list = `${projectsList(view)}${projectsRest(view)}`;
  assert.match(list, /href="\/projects\/timeline\/overview"/);
  assert.match(list, /timeline has an id the console keeps for its own pages<\/b><small>its Overview opens at \/projects\/timeline\/overview, and doctor says how to move it<\/small>/);
  assert.doesNotMatch(String(projectsRest({ ...view, data: { snapshot: { projects: { projects: [{ id: "billing", members: [] }] }, parked: [] } } })), /console keeps for its own pages/, "no note without one");
});

test("every writer of such a project's address takes the alias: the kit's links, the Reload button and the Assistant's page (#1285)", async () => {
  assert.equal(pageHref(PAGES, "project-home", { id: "timeline" }), "/projects/timeline/overview");
  assert.equal(pageHref(PAGES, "project-home", new URLSearchParams("id=timeline&x=1")), "/projects/timeline/overview?x=1");
  assert.equal(pageHref(PAGES, "project-home", { id: "billing" }), "/projects/billing");
  const parsed = parsePageQuery("project-home", new URLSearchParams("id=timeline"));
  assert.ok(parsed.query, parsed.refusal);
  const data = { snapshot: { projects: { projects: [{ id: "timeline", members: ["github:acme/web"] }] }, triggers: { triggers: [] }, parked: [] } };
  const page = String((await renderPage("project-home", { query: parsed.query, session: { name: "ops", role: "operator" }, data, readOnly: false, theme: null, maxStreams: 4 })).html);
  assert.doesNotMatch(page, /href="\/projects\/timeline"/, "no link on this page goes to the Projects section's Timeline as if it were this project");
  assert.match(page, /href="\/projects\/timeline\/overview"/);
});

// Issue #1356: WorkMap's "Every page, its address and where it lives" restates this table by hand (design/tools/gen_work.py
// `MAP_PAGES`), so it is held to it both ways: every page once, by its title and its address, and on each row exactly the
// old addresses that move to that page. A page added, moved, renamed or retired here fails until the card says so. A
// planned row (`data-planned`, the issue that builds it) names an address no page answers on yet.
test("WorkMap's page table names every page once, by its title and address, each with exactly the old addresses that move to it", () => {
  const preview = readFileSync(new URL("../../design/system/components/WorkMap/preview.html", import.meta.url), "utf8");
  const table = /<table class="wm-tbl wm-tbl--plain wm-pages">([\s\S]*?)<\/table>/.exec(preview);
  assert.ok(table, "WorkMap draws the page table");
  const codes = (cell) => [...cell.matchAll(/<code[^>]*>([^<]*)<\/code>/g)].map((m) => m[1]);
  const rowsOf = (re) => [...table[1].matchAll(re)].map((m) => ({ title: m[1], path: codes(m[2])[0], old: codes(m[3]) }));
  const rows = rowsOf(/<tr><th scope="row">([^<]*)<\/th><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td>/g);
  const planned = rowsOf(/<tr data-planned="#\d+"><th scope="row">([^<]*)<\/th><td>([\s\S]*?)<\/td><td>([\s\S]*?)<\/td>/g);
  assert.equal(rows.length, Object.keys(PAGE_PATHS).length, "one row a page");
  assert.deepEqual(rows.map((r) => r.path).sort(), Object.values(PAGE_PATHS).sort(), "the addresses are PAGE_PATHS', each once");
  const nameOf = Object.fromEntries(Object.entries(PAGE_PATHS).map(([name, path]) => [path, name]));
  for (const { title, path, old } of rows) {
    assert.equal(title, PAGES[nameOf[path]].title, `${path}: the page's own title`);
    const moved = Object.keys(OLD_ADDRESSES).filter((o) => OLD_ADDRESSES[o] === nameOf[path]).sort();
    assert.deepEqual([...old].sort(), moved, `${path}: the old addresses OLD_ADDRESSES moves to it`);
  }
  assert.deepEqual(rows.flatMap((r) => r.old).sort(), Object.keys(OLD_ADDRESSES).sort(), "every old address on exactly one row");
  for (const { path, old } of planned) {
    assert.equal(matchPagePath(path) === null && !Object.values(PAGE_PATHS).includes(path), true, `${path}: a planned row names no address a page answers on`);
    assert.deepEqual(old, []);
  }
});

test("a panel that moved from Connections to Subscriptions is found by a saved link (#1717)", () => {
  const here = OLD_PAGE_ANCHORS[PAGE_PATHS.connections];
  for (const [old, now] of Object.entries({ "p-subscription-auth": "p-wlgc-each", "p-wce-subs": "p-wlgc-each", "p-wlg-who": "p-wlgc-who", "p-wlg-next": "p-wlgc-next", "p-wpc-each": "p-wlgc-credit", "p-wpc-cant": "p-wlgc-ends" })) assert.equal(here[old], `${PAGE_PATHS["connections-subscriptions"]}?#${now}`, old);
});
