import assert from "node:assert/strict";
import { test } from "node:test";
import { PAGES, loadPageData, panelIds, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { ICON_NAMES, SPRITE } from "../src/console/pulse-icons.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { confirmSlotHtml, doneBannerHtml, heldNoteHtml } from "../src/console/confirm-view.mjs";
import { forbiddenContent } from "../src/console/error-pages.mjs";
import { html } from "../src/console/html.mjs";
import { STREAMS_OPERATOR_RESERVE, STREAMS_TOTAL_MAX } from "../src/console/server.mjs";
import { ENDED_REASONS, SIGN_IN_NOTICES, endedNotices } from "../src/console/session-ends.mjs";
import { LINK_NOTICES, LINK_STATES, LISTEN_FOOTERS, NO_SCRIPT_TEXT, linkContent, signInContent } from "../src/console/signin.mjs";
import { CALM_PAGES, HEADLINE_ID, LINK_PAGE_TITLE, LIVE_GLYPHS, LIVE_NOTES, LIVE_STATES, LIVE_STREAMS_TOTAL, LIVE_STREAMS_OPERATOR_RESERVE, NAV, NAV_HEALTH_ID, NAV_PARKED_ID, NAV_PROJECTS_ID, READ_ONLY_TITLE, SEARCH_HREF, SHELL_PANEL_IDS, SIGN_OUT_REMEMBERED_WORDS, SIGN_OUT_WORDS, frameHtml, liveNoteHtml, loginCodePage, loginPage, navParkedCount, navParkedHtml, restartBannerHtml, shellHtml, signedInHtml } from "../src/console/shell.mjs";
import { RESTART_TITLE, restartNoticeOf, restartReasons } from "../src/console/restart-notice.mjs";
import { RESERVED_IDS, SEARCH_ID } from "../src/console/kit.mjs";
import { SHELL_SEARCH_RE } from "./helpers/shell-search.mjs";
import { SYSTEM_SCHEME, THEME_COOKIE, THEME_COOKIE_MAX_AGE_SEC, THEME_COOKIE_SAME_SITE, THEME_LABELS, THEMES } from "../src/console/theme.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { SECTIONS, SIDEBAR, sectionOf } from "../src/console/sections.mjs";

/** What both sign-in pages say first without a script: the sentence, as one of the card's notices. */
const NO_SCRIPT = `<noscript><div class="banner banner--sm tone-attention" role="status"><span class="tile"><svg class="ic" aria-hidden="true"><use href="#i-info"></use></svg></span><div><p class="banner__t">${NO_SCRIPT_TEXT}</p></div></div></noscript>`;

// The one shell (issues #737 and #1356, `shell.mjs`): the sidebar, the top line, the live pill, the person's menu with
// the theme button, and the head every page is drawn in, and the browser script's side of them. Pure renders over hand-made page data; the goldens
// (`console-pages.test.mjs`) hold the same frame over the canned deployment.

// Control bytes are built, never typed.
const ESC = String.fromCharCode(27);
const HOSTILE = `<img src=x onerror=alert(1)>"'${ESC}`;
const ROLES = ["viewer", "operator"];
/** The set-up talk (issue #1762) is one question with no menu, search or crumbs; a test of its own holds its frame. */
const QUIET = "setup-talk";
const FRAMED = Object.keys(PAGES).filter((name) => name !== QUIET);

/** Page `name` drawn for `role` over `data` (empty by default: every panel says what it could not read). */
async function draw(name, { role = "operator", data = {}, readOnly = false, theme = null, sessionName = role === "operator" ? "ops" : "watcher", flash = null, maxStreams = 4, slot = undefined, query = null, restart = undefined } = {}) {
  // Issue #1259: a page whose path carries its subject is drawn with one, as its address always gives it.
  const SAMPLE = { goal: "id=g0123456789ab", task: "item=github%3Aacme%2Fapi%23131", run: "id=gh-1", resident: "name=triage", "resident-messages": "name=triage", "resident-history": "name=triage", "resident-edit": "name=triage", artifact: "id=gh-1&name=a.html", trigger: "index=0", "trigger-tasks": "index=0", "trigger-edit": "index=0", "trigger-merging": "index=0", "trigger-history": "index=0", project: "id=billing", "project-council": "id=billing", "project-answers": "id=billing", "project-health": "id=billing", "project-money": "id=billing", "project-kinds": "id=billing", "project-secrets": "id=billing", "project-repositories": "id=billing", "project-home": "id=billing", "project-runs": "id=billing", "project-roadmap": "id=billing", "project-roadmap-update": "id=billing", "project-roadmap-item": "id=billing&item=github%3Aacme%2Fbilling%2344", "project-skills": "id=billing", "project-knowledge": "id=billing", "project-progress": "id=billing", "project-main": "id=billing", "project-views": "id=billing", council: "id=billing", starter: "name=dev-team" };
  const q = query ?? parsePageQuery(name, SAMPLE[name] ?? "").query;
  const out = await renderPage(name, { query: q, session: { name: sessionName, role }, data: { now: 0, env: {}, ...data }, readOnly, theme, flash, maxStreams, slot, ...(restart === undefined ? {} : { restart }) });
  return { status: out.status, html: String(out.html) };
}

/** The `[start, end)` of each `.legacy` box in a page, its nested divs balanced. */
function boxSpans(html) {
  const spans = [];
  for (let at = html.indexOf('<div class="legacy">'); at !== -1; at = html.indexOf('<div class="legacy">', at + 1)) {
    const tags = /<div\b|<\/div>/g;
    tags.lastIndex = at;
    let depth = 0;
    for (let m = tags.exec(html); m !== null; m = tags.exec(html)) {
      depth += m[0] === "</div>" ? -1 : 1;
      if (depth === 0) {
        spans.push([at, m.index + m[0].length]);
        break;
      }
    }
  }
  return spans;
}

const count = (text, needle) => text.split(needle).length - 1;
const sideOf = (page) => /<nav class="wf-side" aria-label="Console">([^]*?)<\/nav>/.exec(page)?.[1] ?? null;

test("the sidebar is the nine sections, Work then System, and every page is in one section (issues #1259, #1356, #1674)", () => {
  assert.deepEqual(NAV, ["home", "goals", "tasks", "projects", "automation", "runs", "fleet", "spend", "settings"]);
  assert.deepEqual([...SIDEBAR.work, ...SIDEBAR.system].map(([, label]) => label), ["Home", "Goals", "Tasks", "Projects", "Automations", "Runs", "Fleet", "Spend", "Settings"]);
  // Issue #1356: the System heading opens the System page, its section's, so every section has its way in.
  assert.deepEqual([...NAV, "system"].sort(), SECTIONS.map((s) => s.id).sort(), "an item for every section, the System heading for System's, and none that is not one");
  assert.ok(Object.isFrozen(NAV) && Object.isFrozen(SECTIONS) && Object.isFrozen(SIDEBAR) && Object.isFrozen(SIDEBAR.work) && Object.isFrozen(SIDEBAR.system));
  for (const [id, , glyph] of [...SIDEBAR.work, ...SIDEBAR.system]) assert.ok(ICON_NAMES.includes(glyph), `${id}'s icon ${glyph} is in the sprite`);
  const labelled = Object.keys(PAGES).filter((n) => PAGES[n].nav !== null).sort();
  assert.deepEqual(SECTIONS.map((s) => s.page).sort(), labelled, "each section opens a page with a nav label, and only those");
  assert.ok(SECTIONS.every((s) => PAGES[s.page].auth === "viewer"), "every item is every role's");
  for (const [name, p] of Object.entries(PAGES)) {
    assert.ok(ICON_NAMES.includes(p.icon), `${name}'s icon ${p.icon} is in the sprite`);
    // The fleet chat is Ask pi on every page, never a section; every other page is in exactly one.
    assert.ok(name === "chat" ? p.section === null : SECTIONS.some((s) => s.id === p.section), `${name} is in a section`);
  }
  for (const s of SECTIONS) {
    assert.equal(PAGES[s.page].section, s.id, `${s.label}'s item opens a page of its own section`);
    for (const [page, , only] of s.tabs) {
      const name = page.split("#")[0];
      assert.ok(Object.hasOwn(PAGES, name), `${s.label}'s view ${page} is a page`);
      assert.equal(PAGES[name].section, s.id, `${s.label}'s view ${page} is in its section`);
      assert.equal(only === "operator", PAGES[name].auth === "operator", `${s.label}'s view ${page} is marked an operator's exactly when its page is`);
    }
  }
});

/** Issue #1358: New task, which an operator's sidebar has over its items, with the key that opens it. */
const NEW_TASK = '<a class="btn btn--primary wf-new" href="/tasks/new" data-new-task-key><svg class="ic ic--sm" aria-hidden="true"><use href="#i-plus"></use></svg>New task<kbd>N</kbd></a>';

const TABS_LOOKS = Object.freeze([["/", "Home"], ["/goals", "Goals"], ["/tasks", "Tasks"], ["/projects", "Projects"]]);
test("every page, both roles: the sidebar's eight items in order, aria-current on its section, no More menu, and the phone's tab bar", async () => {
  const paths = [...SIDEBAR.work.map(([id]) => PAGES[sectionOf(id).page].path), PAGES.system.path, ...SIDEBAR.system.map(([id]) => PAGES[sectionOf(id).page].path)];
  for (const name of FRAMED) {
    for (const role of ROLES) {
      const { html } = await draw(name, { role });
      const side = sideOf(html);
      assert.ok(side !== null, `${name}.${role} has the sidebar`);
      assert.ok(side.startsWith(`<a class="wf-brand" href="/"><span class="brandpill__m" aria-hidden="true">pi</span>pi-dispatch</a>${role === "operator" ? NEW_TASK : ""}<div class="wf-nav">`), `${name}.${role}: the mark, then an operator's New task, then Work`);
      assert.ok(new RegExp(`</div><div class="wf-navh"><a href="/system"${name === "system" ? ' aria-current="page"' : ""}>System</a>(?:<span id="p-nav-health" data-panel></span>)?</div><div class="wf-nav wf-nav--sys">`).test(side), `${name}.${role}: the System heading between the groups, the System page's way in`);
      const hrefs = [...side.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]);
      assert.deepEqual(hrefs, paths, `${name}.${role}: the items, in order`);
      assert.ok(!html.includes('<details class="more">') && !html.includes("pillnav"), `${name}.${role}: no More menu, no pill bar`);
      if (role === "viewer") assert.ok(!html.includes('href="/settings/audit"'), `${name}: a viewer is never offered the audit log`);
      const current = [...side.matchAll(/<a href="([^"]*)" aria-current="page">/g)].map((m) => m[1]);
      const here = SECTIONS.find((s) => s.id === PAGES[name].section)?.page;
      if (PAGES[name].auth === "operator" && role !== "operator") assert.deepEqual(current, [], `${name}.${role}: the refused page has no item to mark`);
      // Issue #1191: the fleet chat's page is none of the items, so it marks none.
      else if (name === "chat") assert.deepEqual(current, [], `${name}.${role}: no item is the Assistant`);
      else assert.deepEqual(current, [PAGES[here].path], `${name}.${role}: the one current item`);
      // The phone's tab bar (issue #1706): Home, Goals, Tasks and Menu, with no fleet chat declared; Menu holds every section the bar has no
      // tab for, and is the current one on their pages.
      const bar = /<nav class="wf-tabbar" aria-label="Console, on a phone">([^]*?)<details class="wf-menu wf-tabmenu"><summary( aria-current="page")?>[^]*?<span>Menu<\/span><\/summary>([^]*?)<\/details><\/nav>/.exec(html);
      assert.ok(bar !== null, `${name}.${role}: the tab bar`);
      const [, tabs, onMenu, menu] = bar;
      const linksOf = (part) => [...part.matchAll(/<a (?:class="wf-menu__i" )?href="([^"]*)"[^>]*>[^]*?<span>([^<]*)<\/span><\/a>/g)].map((m) => [m[1], m[2]]);
      const currentOf = (part) => [...part.matchAll(/<a [^>]*aria-current="page">[^]*?<span>([^<]*)<\/span>/g)].map((m) => m[1]);
      // Issue #1734: who looks along never has the chat, so Projects is a tab of theirs.
      const viewer = role === "viewer";
      assert.deepEqual(linksOf(tabs), viewer ? TABS_LOOKS : [["/", "Home"], ["/goals", "Goals"], ["/tasks", "Tasks"]]);
      assert.deepEqual(linksOf(menu), [...(viewer ? [] : [["/projects", "Projects"]]), ["/automation", "Automations"], ["/system", "System"], ["/runs", "Runs"], ["/fleet", "Fleet"], ["/spend", "Spend"], ["/settings", "Settings"]]);
      const section = PAGES[name].auth === "operator" && role !== "operator" ? null : PAGES[name].section;
      const label = [...SIDEBAR.work, ...SIDEBAR.system, ["system", "System"]].find(([id]) => id === section)?.[1] ?? null;
      const tabbed = ["Home", "Goals", "Tasks", ...(viewer ? ["Projects"] : [])].includes(label);
      assert.deepEqual(currentOf(tabs), tabbed ? [label] : [], `${name}.${role}: the current tab`);
      assert.deepEqual(currentOf(menu), !tabbed && label !== null ? [label] : [], `${name}.${role}: the current line of the menu`);
      assert.equal(onMenu !== undefined, !tabbed && label !== null, `${name}.${role}: Menu is current on its sections' pages`);
    }
  }
  // A resident's kept file lights Automations, where the resident is.
  const kept = sideOf((await draw("artifact", { query: parsePageQuery("artifact", "resident=triage&name=a.html").query })).html);
  assert.deepEqual([...kept.matchAll(/<a href="([^"]*)" aria-current="page">/g)].map((m) => m[1]), ["/automation"]);
});

test("every page, both roles: one h1, one sprite, a skip link to the focusable main, unique ids, and every icon resolves", async () => {
  const symbols = new Set([...String(SPRITE).matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  for (const name of FRAMED) {
    for (const role of ROLES) {
      for (const readOnly of [false, true]) {
        const key = `${name}.${role}${readOnly ? ".read-only" : ""}`;
        const { html } = await draw(name, { role, readOnly });
        assert.equal(count(html, "<h1"), 1, `${key}: one h1`);
        assert.equal(count(html, '<svg class="sprite"'), 1, `${key}: one sprite`);
        assert.ok(html.indexOf('<a class="skip" href="#main">Skip to content</a>') < html.indexOf('<nav class="wf-side"'), `${key}: the skip link comes first`);
        assert.equal(count(html, `<main id="main" class="wf-main${CALM_PAGES.has(name) ? " calm" : ""}" tabindex="-1">`), 1, `${key}: its target, focusable`);
        const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
        assert.equal(new Set(ids).size, ids.length, `${key}: ids are unique (${ids.filter((id, i) => ids.indexOf(id) !== i)})`);
        for (const m of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(symbols.has(m[1]), `${key}: #${m[1]} is a symbol in the sprite`);
        assert.equal(count(html, '<nav class="wf-side"'), 1, `${key}: one sidebar`);
        assert.equal(count(html, '<div class="wf-top">'), 1, `${key}: one top line`);
        assert.equal(count(html, "<header"), 0, `${key}: no top bar`);
        assert.equal(count(html, 'id="logout"'), 1, `${key}: sign-out`);
        assert.equal(html.includes('id="live-status"'), PAGES[name].live && (PAGES[name].auth !== "operator" || role === "operator"), `${key}: the live pill on a live page alone`);
        assert.equal(html.includes('<span class="chip tone-attention"><svg class="ic" aria-hidden="true"><use href="#i-shield"></use></svg>Read-only console</span>'), readOnly, `${key}: the read-only chip`);
      }
    }
  }
});

test("the search: a form in the top line over tasks, projects and runs, after the crumbs, on every page for both roles", async () => {
  // A GET form whose address answers with the page the words lead to (`console-search.test.mjs`), so it works without the script.
  const want = `<form class="wf-search" action="/search" method="get" role="search"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-search"></use></svg><input type="search" name="q" placeholder="Search tasks, projects, runs" aria-label="Search tasks, projects and runs" maxlength="200"></form>`;
  assert.ok(SHELL_SEARCH_RE.test(want), "the tests' helper finds it");
  assert.equal(SEARCH_HREF, `${PAGES.runs.path}#${SEARCH_ID}`, "the runs page's own search field, for a link to it");
  assert.ok(SEARCH_ID === "q" && RESERVED_IDS.includes(SEARCH_ID), "an id the kit reserves for it");
  // Settings looks for a setting instead (issue #1717): the same form over its own page, which names the way to this one.
  const settings = want.replace('action="/search"', 'action="/settings"').replace("Search tasks, projects, runs", "Search settings").replace("Search tasks, projects and runs", "Search settings");
  const wanted = (name) => (name === "config" ? settings : want);
  for (const name of FRAMED) {
    for (const role of ROLES) {
      for (const readOnly of [false, true]) {
        const { html: page } = await draw(name, { role, readOnly });
        // On Tasks it is the page's own (issue #1706): over the tasks alone, narrowing them as it is typed, and Enter looks everywhere.
        const own = ["tasks", "parked"].includes(name) ? (role === "operator" ? "Search tasks, by number or title" : "Search tasks, by number") : null;
        const here = own === null ? wanted(name) : want.replace('role="search">', 'role="search" data-narrow-by>').replace("Search tasks, projects, runs", own).replace("Search tasks, projects and runs", own);
        assert.equal(count(page, here), 1, `${name}.${role}${readOnly ? ".read-only" : ""}: the search, once`);
        assert.ok(page.includes(`${own === null ? "</nav>" : ""}${here}`), `${name}.${role}: right after the crumbs, as the card draws it`);
      }
    }
  }
  // The error pages that keep the sidebar keep it too, and the sign-in pages, with nobody signed in, have none.
  assert.ok(String(frameHtml({ name: "error", title: "Page not found", nav: true, session: { name: "ops", role: "viewer" } }, html``)).includes(want));
  assert.ok(!String(loginPage()).includes("wf-search") && !String(loginCodePage()).includes("wf-search"));
});

test("frameHtml marks a section's item current only where the page stands for one, and only one the role may open", () => {
  const side = (here, role = "operator") => sideOf(String(frameHtml({ name: "error", title: "Run not found", nav: true, session: { name: "ops", role }, here }, html``)));
  assert.deepEqual([...side("runs").matchAll(/<a href="([^"]*)" aria-current="page">/g)].map((m) => m[1]), ["/runs"]);
  assert.deepEqual([...side("projects", "viewer").matchAll(/<a href="([^"]*)" aria-current="page">/g)].map((m) => m[1]), ["/projects"]);
  assert.ok(!side(null).includes('aria-current="page"'), "by default none");
  for (const bad of ["run", "nope", "__proto__", "overview", "audit"]) assert.ok(!side(bad).includes('aria-current="page"'), `${bad}: not a section in the sidebar`);
});

test("the head and the crumbs: the page's title, its section and System above it, and a kept file's way back to whose it is", async () => {
  const crumbs = (page) => /<nav class="wf-crumbs" aria-label="Where you are">([^]*?)<\/nav>/.exec(page)?.[1] ?? null;
  const sep = ' <span aria-hidden="true">/</span> ';
  assert.match((await draw("runs")).html, /<div class="wf-head"><div class="wf-head__lead"><h1>Runs<\/h1><\/div><\/div>/);
  assert.equal(crumbs((await draw("runs")).html), `<span>System</span>${sep}<span aria-current="page">Runs</span>`, "a System section's first page: System, then the page");
  assert.equal(crumbs((await draw("outcomes")).html), `<span>System</span>${sep}<a href="/runs">Runs</a>${sep}<span aria-current="page">Outcomes</span>`, "a section's view: its section, then its own name");
  assert.equal(crumbs((await draw("projects")).html), `<span aria-current="page">Projects</span>`, "a Work section's first page: the page alone");
  for (const name of ["tasks", "parked"]) assert.equal(crumbs((await draw(name)).html), null, `${name}: its search stands in their place, under one title (issue #1706)`);
  // The overview's title has its headline under it (PR 3), a panel the stream fills; see the headline's own test. Issue
  // #1356: Home's heading is its greeting, by the page's clock in UTC and the signed-in name; its crumb keeps Home.
  const home = (await draw("overview")).html;
  assert.match(home, /<div class="wf-head"><div class="wf-head__lead"><h1>Good (?:morning|afternoon|evening), [^<]+<\/h1><p class="wf-sub"><span id="p-headline" data-panel>[^<]*(?:<(?!\/span>)[^<]*)*<\/span><\/p><\/div><\/div>/);
  assert.equal(crumbs(home), `<span aria-current="page">Home</span>`, "Home's crumb is the page's name, never the greeting");
  // A viewer refused the audit log: its title, the operators-only card, no wrapper, no audit panel, and no Reload to it.
  const refused = (await draw("audit", { role: "viewer" })).html;
  assert.match(refused, /<h1>Audit log<\/h1><\/div><\/div>\n/);
  assert.ok(refused.includes(String(forbiddenContent())), "the operators-only card");
  for (const absent of ['class="legacy"', 'id="p-walc-xtable', 'class="wf-head__end"', "Drawn at"]) assert.ok(!refused.includes(absent), absent);
  // The run detail: its crumbs go back to Runs, and its head names the run.
  const run = (await draw("run")).html;
  assert.equal(crumbs(run), `<div id="p-wr-crumbs" data-panel><span>System</span>${sep}<a href="/runs">Runs</a>${sep}<span aria-current="page">gh-1</span></div>`, "a panel: they change as the run ends");
  assert.match(run, /<div class="wf-head__lead"><div id="p-wr-title" data-panel><h1>gh-1<\/h1><\/div><div class="wf-sub">/);
  // Issue #1259: Settings' pages go back to Settings, a project's pages to every project, a resident's to Automations.
  for (const name of ["secrets", "connections", "updates", "devices", "audit"]) assert.ok(crumbs((await draw(name)).html).startsWith(`<span>System</span>${sep}<a href="/settings">Settings</a>${sep}<span aria-current="page">`), `${name} returns to Settings`);
  for (const name of ["project-home", "project-runs"]) assert.ok(crumbs((await draw(name)).html).startsWith(`<a href="/projects">Projects</a>${sep}<span aria-current="page">`), `${name} returns to Projects`);
  // Issue #1363: a project's roadmap is a page of the project, as the WorkRoadmap card's crumbs say it.
  assert.ok(crumbs((await draw("project-roadmap")).html).startsWith(`<a href="/projects">Projects</a>${sep}<a href="/projects/`), "project-roadmap returns to Projects, then to its project");
  assert.ok(crumbs((await draw("project-roadmap")).html).endsWith(`${sep}<span aria-current="page">Roadmap</span>`), "and names the Roadmap last");
  // Issue #1363: and so are its settings, as the WorkProjectSettingsCalm card's crumbs say it.
  assert.equal(crumbs((await draw("project")).html), `<a href="/projects">Projects</a>${sep}<a href="/projects/billing">billing</a>${sep}<span aria-current="page">Settings</span>`);
  // Issue #1355: the Skills page is a page of the project's own, so its crumbs go back through the project.
  assert.equal(crumbs((await draw("task")).html), `<a href="/tasks">Tasks</a>${sep}<span aria-current="page">api#131</span>`, "a task by its reference, whatever its title");
  assert.equal(crumbs((await draw("project-skills")).html), `<a href="/projects">Projects</a>${sep}<a href="/projects/billing">billing</a>${sep}<span aria-current="page">Skills of billing</span>`);
  assert.equal(crumbs((await draw("council")).html), `<a href="/projects">Projects</a>${sep}<a href="/projects/billing">billing</a>${sep}<span aria-current="page">Council</span>`);
  assert.equal(crumbs((await draw("council", { query: { id: "billing", run: "ab".repeat(32) } })).html), `<a href="/projects">Projects</a>${sep}<a href="/projects/billing">billing</a>${sep}<a href="/projects/billing/council">Council</a>${sep}<span aria-current="page">abababa</span>`);
  assert.equal(crumbs((await draw("resident")).html), `<a href="/automation">Automations</a>${sep}<span aria-current="page">triage</span>`);
  // A section's view is named by its view's label, where its title is the section's own ("Spend / Spend" otherwise).
  assert.equal(crumbs((await draw("insights-budget-split")).html), `<span>System</span>${sep}<a href="/spend">Spend</a>${sep}<span aria-current="page">Budget split</span>`);
  assert.equal(crumbs((await draw("audit")).html), `<span>System</span>${sep}<a href="/settings">Settings</a>${sep}<span aria-current="page">Audit log</span>`);
  assert.equal(crumbs((await draw("insights")).html), `<span>System</span>${sep}<span aria-current="page">Spend</span>`, "the section's own page names itself once");
  // Issue #1192: a kept file's page returns to whose it is, the run or the resident: the one back link left, since its
  // crumbs name its section and not the run or the resident.
  assert.match((await draw("artifact")).html, /class="back" href="\/run\?id=gh-1"[^>]*>.*?gh-1<\/a><h1>a\.html<\/h1>/s);
  assert.match((await draw("artifact", { query: { resident: "triage", name: "d.html", host: null } })).html, /class="back" href="\/automation\/residents\/triage"[^>]*>.*?triage<\/a><h1>d\.html<\/h1>/s);
  for (const name of Object.keys(PAGES).filter((n) => n !== "artifact")) assert.ok(!(await draw(name)).html.includes('class="back"'), `${name} has no back link`);
  // Text in the crumbs is escaped, as the head's is.
  const hostile = (await draw("run", { query: { id: HOSTILE } })).html;
  assert.ok(!hostile.includes("<img src=x") && !hostile.includes(ESC));
});

test("the headline: a panel span in the head's sub line, drawn for a page that has one, its id and data-panel alone", () => {
  assert.equal(HEADLINE_ID, "p-headline");
  assert.deepEqual(SHELL_PANEL_IDS, [NAV_PARKED_ID, NAV_PROJECTS_ID, NAV_HEALTH_ID, HEADLINE_ID]);
  assert.ok(Object.isFrozen(SHELL_PANEL_IDS));
  const ctx = { session: { name: "ops", role: "operator" }, data: { now: 0, env: {} }, query: {} };
  const lead = (page) => /<div class="wf-head"><div class="wf-head__lead">([^]*?)<\/div>(?:<div class="wf-head__end">|<\/div>)/.exec(String(page))[1];
  assert.equal(lead(shellHtml("overview", ctx, html``, { headline: "All clear. 4 jobs running, nothing needs you." })), `<h1>Home</h1><p class="wf-sub"><span id="p-headline" data-panel>All clear. 4 jobs running, nothing needs you.</span></p>`);
  assert.equal(lead(shellHtml("overview", ctx, html``, { headline: html`<b>1</b> question` })), `<h1>Home</h1><p class="wf-sub"><span id="p-headline" data-panel><b>1</b> question</span></p>`, "a fragment as it is");
  // Empty, it is still drawn, for the stream to fill (the stylesheet hides the empty line); without one, no line.
  assert.equal(lead(shellHtml("overview", ctx, html``, { headline: html`` })), `<h1>Home</h1><p class="wf-sub"><span id="p-headline" data-panel></span></p>`);
  assert.equal(lead(shellHtml("overview", ctx, html``)), "<h1>Home</h1>");
  assert.equal(lead(shellHtml("overview", ctx, html``, { headline: null })), "<h1>Home</h1>");
  // Issue #1356: a greeting is the heading's words alone; the crumb and the document's title keep the page's name.
  const greeted = String(shellHtml("overview", ctx, html``, { greeting: "Good morning, ops" }));
  assert.equal(lead(greeted), "<h1>Good morning, ops</h1>");
  assert.ok(greeted.includes('<span aria-current="page">Home</span>'), "the crumb keeps Home");
  // Text is escaped; the run detail's line is a div (its headline holds blocks); a page drawn once keeps its end.
  const hostile = String(shellHtml("overview", ctx, html``, { headline: HOSTILE }));
  assert.ok(hostile.includes(`<span id="p-headline" data-panel>&lt;img src=x onerror=alert(1)&gt;&quot;&#39; </span>`), hostile.slice(0, 200));
  assert.match(String(shellHtml("run", { ...ctx, query: { id: "gh-1" } }, html``, { headline: "x" })), /<h1>gh-1<\/h1><div class="wf-sub"><span id="p-headline" data-panel>x<\/span><\/div>/);
  assert.match(String(shellHtml("config", ctx, html``, { headline: "x" })), /<h1>Settings<\/h1><p class="wf-sub"><span id="p-headline" data-panel>x<\/span><\/p><\/div><div class="wf-head__end">/);
  // One per page, its element carrying exactly its id and data-panel (a panel element is the stream's to swap).
  const page = String(shellHtml("overview", ctx, html``, { headline: "x" }));
  assert.equal(page.split('id="p-headline"').length - 1, 1);
  assert.deepEqual(Array.from(page.matchAll(/<span ([^>]*\bdata-panel\b[^>]*)>/g), (m) => m[1]), ['id="p-nav-parked" data-panel', 'id="p-nav-health" data-panel', 'id="p-headline" data-panel']);
});

test("the live pill: drawn not live until the script connects, its states the LiveStates card's words, every state's mark drawn once", async () => {
  assert.deepEqual(Object.fromEntries(Object.entries(LIVE_STATES).map(([k, v]) => [k, v.word])), { start: "Not live", on: "Live", retry: "Reconnecting", off: "Not live", held: "Not live", out: "Signed out" });
  // A page whose data could not be read (issue #962) is Not live in Not live's own classes and word, so the bar is drawn
  // in no new way; only its sentence differs.
  assert.deepEqual([LIVE_STATES.held.cls, LIVE_STATES.held.word, LIVE_STATES.held.title === LIVE_STATES.off.title], [LIVE_STATES.off.cls, LIVE_STATES.off.word, false]);
  for (const s of Object.values(LIVE_STATES)) assert.match(s.cls, /^live(?: live--(?:retry|off))?(?: live--out)?$/);
  // Signed out is Not live's colours with the sign-out glyph for the dot: the pill holds both, the stylesheet shows one.
  assert.equal(LIVE_STATES.out.cls, "live live--off live--out");
  assert.deepEqual(Object.entries(LIVE_STATES).filter(([, v]) => v.cls.includes("live--out")).map(([k]) => k), ["out"]);
  // The dot and a glyph for each state that is not Live (a phone shows one mark, picked by the state's classes alone, so
  // the script never touches them): Reconnecting's retry arrow, Not live's stop square, Signed out's sign-out arrow.
  assert.deepEqual(LIVE_GLYPHS, { retry: "rerun", off: "cancel", out: "logout" });
  assert.ok(Object.isFrozen(LIVE_GLYPHS));
  for (const glyph of Object.values(LIVE_GLYPHS)) assert.ok(ICON_NAMES.includes(glyph), `${glyph} is in the sprite`);
  for (const state of Object.keys(LIVE_GLYPHS)) assert.ok(Object.values(LIVE_STATES).some((s) => s.cls.split(" ").includes(`live--${state}`)), `live__${state} is named for a state class`);
  const glyph = (state, name) => `<svg class="ic ic--sm live__${state}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  const pill = `<span id="live-status" class="live live--off" role="status" aria-live="polite" title="Not live until this page&#39;s script connects to the console&#39;s stream."><span class="dot"></span>${glyph("retry", "rerun")}${glyph("off", "cancel")}${glyph("out", "logout")}<span data-live-word>Not live</span></span>`;
  for (const name of Object.keys(PAGES)) {
    const { html } = await draw(name);
    assert.equal(count(html, pill), PAGES[name].live ? 1 : 0, `${name}: the pill, once, on a live page`);
  }
  // The script switches between the others, written in from the same table.
  const { start: _first, ...switched } = LIVE_STATES;
  assert.ok(CONSOLE_SCRIPT.includes(`var LIVE = ${JSON.stringify(switched)};`));
  for (const state of ["on", "retry", "off", "held", "out"]) assert.ok(CONSOLE_SCRIPT.includes(`mark("${state}")`), `the script marks ${state}`);
});

test("the theme button: in the person's menu, hidden until the script shows it, named and worded for the choice the page was drawn in", async () => {
  for (const theme of [null, ...THEMES]) {
    const label = THEME_LABELS[theme ?? "system"];
    const { html } = await draw("overview", { theme });
    assert.ok(html.includes(`<div class="wf-menu__b"><button class="wf-menu__i" type="button" data-theme-toggle hidden aria-label="${label}" title="${label}"><svg class="ic" aria-hidden="true"><use href="#i-theme"></use></svg><span>Theme<small data-theme-word>${label.replace(/^Theme: /, "")}</small></span></button>`), String(theme));
    assert.match(html, theme === null ? /<html lang="en">\n/ : new RegExp(`<html lang="en" data-theme="${theme}">\n`));
  }
  assert.deepEqual(THEME_LABELS, { system: "Theme: follows the system", light: "Theme: light", dark: "Theme: dark" });
  // A value that is not a theme draws the system's, never its own bytes, and a name every object inherits (review
  // mutant H7: a label looked up through the prototype) draws no label from Object.prototype.
  for (const odd of ["DARK", "system", HOSTILE, 7, {}, "constructor", "__proto__", "toString", "valueOf", "hasOwnProperty", "isPrototypeOf"]) {
    const { html } = await draw("overview", { theme: odd });
    assert.match(html, /<html lang="en">\n/, String(odd));
    assert.ok(html.includes('aria-label="Theme: follows the system" title="Theme: follows the system"'), String(odd));
    assert.doesNotMatch(html, /native code|\[object Object\]/, `${String(odd)}: nothing of the prototype on the page`);
  }
});

test("who is signed in: the person menu's summary, the name and role, escaped, with two letters for the avatar; then the theme and Sign out", async () => {
  // The summary's title holds both (an ellipsis cuts the longer of name and role first, and a phone shows the avatar
  // alone). data-name and data-role (issue #737): the session's own, for the script's same-person check before a reload.
  const summary = (name, role, word, av) => `<details class="wf-menu"><summary class="wf-me" data-name="${name}" data-role="${role}" title="${name}, ${word}"><span class="wf-av" aria-hidden="true">${av}</span><span><b>${name}</b><small>${word}</small></span></summary>`;
  assert.ok((await draw("overview", { role: "viewer" })).html.includes(summary("watcher", "viewer", "Viewer", "wa")));
  const ops = (await draw("overview")).html;
  assert.ok(ops.includes(summary("ops", "operator", "Operator", "op")));
  // At the sidebar's foot, the last thing in it; Sign out last in the menu, saying what it ends.
  assert.ok(ops.includes(`<div class="wf-foot"><details class="wf-menu">`) && ops.includes(`<button id="logout" class="wf-menu__i" type="button"><svg class="ic" aria-hidden="true"><use href="#i-logout"></use></svg><span>Sign out<small>this browser only</small></span></button></div></details></div></nav>`));
  const { html } = await draw("overview", { sessionName: HOSTILE });
  assert.ok(!html.includes("<img src=x") && !html.includes(ESC), "no live markup and no control byte from the name");
  // The full name rides in the summary's `title` too, escaped the same way, with the role after it.
  assert.match(html, /<summary class="wf-me" data-name="&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39; ?" data-role="operator" title="&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39; ?, Operator"><span class="wf-av" aria-hidden="true">im<\/span><span><b>&lt;img src=x onerror=alert\(1\)&gt;&quot;&#39; ?<\/b>/);
  // Lower case, as the Shell card's "op" and "wa" (review mutant H8): a name's case says nothing about who it is.
  const av = async (sessionName) => /<span class="wf-av" aria-hidden="true">([^<]*)<\/span>/.exec((await draw("overview", { sessionName })).html)[1];
  assert.equal(await av("Rob Boerman"), "ro");
  assert.equal(await av("ÉLodie"), "él", "any script's letters");
  assert.equal(await av("7Ops"), "7o", "digits count as letters");
  assert.equal(await av("<>!"), "-");
  // When this session signed in (#1356): an age, its UTC instant its title, as every page says one; nothing where the start or the clock is not known, or the start is later than the page.
  const since = Date.UTC(2026, 9, 8, 13, 39);
  const menuOf = async (session, now) => String((await renderPage("overview", { query: {}, session: { name: "ops", role: "operator", ...session }, data: { now, env: {} } })).html);
  assert.ok((await menuOf({ since }, since + 125 * 60_000)).includes('<div class="wf-menu__b"><p class="wf-menu__l">Signed in <time datetime="2026-10-08T13:39:00.000Z" title="Signed in 2026-10-08 13:39 UTC">2h ago</time></p><button class="wf-menu__i"'));
  // Past seven days, the date (the card's rule: times relative for 7 days).
  assert.ok((await menuOf({ since }, since + 8 * 86_400_000)).includes('title="Signed in 2026-10-08 13:39 UTC">8 Oct 13:39 UTC</time>'));
  for (const [session, now] of [[{}, since], [{ since }, Number.NaN], [{ since: since + 1 }, since], [{ since: "2026-10-08" }, since], [{ since: 9e15 }, 9e15]]) assert.ok(!(await menuOf(session, now)).includes("wf-menu__l"), JSON.stringify(session));
  assert.equal(String(signedInHtml(since, since + 30_000)), '<p class="wf-menu__l">Signed in <time datetime="2026-10-08T13:39:00.000Z" title="Signed in 2026-10-08 13:39 UTC">now</time></p>');
  // Sign out says what it ends: this browser's session, and a remembered browser's memory too.
  assert.deepEqual([SIGN_OUT_WORDS, SIGN_OUT_REMEMBERED_WORDS], ["this browser only", "this browser only, which stops remembering it"]);
  assert.ok((await menuOf({}, 0)).includes(`<span>Sign out<small>${SIGN_OUT_WORDS}</small></span></button>`));
  assert.ok((await menuOf({ remembered: "ab12cd34" }, 0)).includes(`<span>Sign out<small>${SIGN_OUT_REMEMBERED_WORDS}</small></span></button>`));
  // A role the console does not know names none, and opens no operator page.
  const odd = String((await renderPage("overview", { query: {}, session: { name: "x", role: "__proto__" }, data: { now: 0, env: {} } })).html);
  assert.ok(odd.includes(`<summary class="wf-me" title="x"><span class="wf-av" aria-hidden="true">x</span><span><b>x</b><small>-</small>`), "and its title names no role");
  assert.ok(!odd.includes('href="/settings/audit"'));
});

test("the Parked count: Tasks' badge, from the snapshot or the reader's count, drawn only when known and above zero, a panel the stream swaps", async () => {
  const parked = (n) => Array.from({ length: n }, (_, i) => ({ jobId: `gh-${i}`, target: `acme/web#${i}`, kind: "github" }));
  // Whole: every list the rule stands on was read (issue #1309); a snapshot that lacks one is a floor.
  const whole = { failed: { rows: [], more: 0 }, doctor: { hosts: [] }, hostBudgets: [], queue: { fleetDegraded: null }, residents: { state: "read", rows: [] }, waiting: { rows: [], byBucket: {} }, subscriptionAuth: { state: "ok", connections: [] }, work: { read: "whole", cards: { you: [] } } };
  assert.deepEqual(navParkedCount({ snapshot: { ...whole, parked: parked(2), parkedUnreachable: null } }), { count: 2, atLeast: false });
  assert.deepEqual(navParkedCount({ snapshot: { ...whole, doctor: { unreachable: "x" }, parked: parked(2), parkedUnreachable: null } }), { count: 2, atLeast: true });
  assert.equal(navParkedCount({ snapshot: { ...whole, parked: parked(2), parkedUnreachable: "the run mirror could not be read" } }), null, "without the questions there is no number, and never a 0");
  assert.equal(navParkedCount({ snapshot: null }), null, "an unread snapshot is not zero");
  assert.equal(navParkedCount({ snapshot: {} }), null);
  // A page that read the lanes' cards counts from its own snapshot, so its badge and its list are one read; another takes the kept count.
  assert.deepEqual(navParkedCount({ snapshot: { ...whole, parked: parked(2), parkedUnreachable: null }, parkedCount: 9 }), { count: 2, atLeast: false });
  assert.deepEqual(navParkedCount({ snapshot: { parked: parked(2) }, parkedCount: { count: 9, atLeast: true } }), { count: 9, atLeast: true });
  assert.equal(navParkedCount({ snapshot: null, parkedCount: 4 }), null);
  assert.deepEqual(navParkedCount({ parkedCount: 4 }), { count: 4, atLeast: false });
  for (const bad of [null, undefined, -1, 1.5, "3", Number.NaN, {}, { count: "3" }]) assert.equal(navParkedCount({ parkedCount: bad }), null, String(bad));
  assert.equal(navParkedCount(null), null);
  // The number is shown and hidden from a screen reader, which reads the visually hidden sentence instead (review N14):
  // the card's aria-label on the span is one a plain span may not carry.
  const badge = (shown, said) => `<span class="wf-badge"><span aria-hidden="true">${shown}</span><span class="sr">${said}</span></span>`;
  assert.equal(String(navParkedHtml({ parkedCount: 3 })), badge("3", "3 need you"));
  assert.equal(String(navParkedHtml({ parkedCount: 1204 })), badge("1,204", "1204 need you"));
  assert.equal(String(navParkedHtml({ parkedCount: { count: 3, atLeast: true } })), badge("3+", "at least 3 need you"), "more may wait, and it says so");
  assert.equal(String(navParkedHtml({ parkedCount: { count: 0, atLeast: true } })), "", "nothing found in a part read: no badge, never a 0");
  assert.equal(String(navParkedHtml({ parkedCount: 0 })), "", "nobody waiting: no badge");
  assert.equal(String(navParkedHtml({})), "", "unknown: no badge, never a 0");

  const item = (page) => /<a href="\/tasks"[^>]*>([^]*?)<\/a>/.exec(sideOf(page))?.[1];
  const icon = '<svg class="ic" aria-hidden="true"><use href="#i-issue"></use></svg><span>Tasks</span>';
  // A live page always holds the panel, so the stream can fill it; it is empty while the count is unknown.
  assert.equal(item((await draw("overview", { data: { snapshot: { ...whole, parked: parked(2), parkedUnreachable: null } } })).html), `${icon}<span id="p-nav-parked" data-panel>${badge("2", "2 need you")}</span>`);
  assert.equal(item((await draw("runs", { data: { parkedCount: null } })).html), `${icon}<span id="p-nav-parked" data-panel></span>`);
  assert.equal(item((await draw("runs", { data: { parkedCount: 5 } })).html), `${icon}<span id="p-nav-parked" data-panel>${badge("5", "5 need you")}</span>`);
  // A page drawn once has no stream: the panel only where there is a count to show.
  assert.equal(item((await draw("insights", { data: { parkedCount: 5 } })).html), `${icon}<span id="p-nav-parked" data-panel>${badge("5", "5 need you")}</span>`);
  assert.equal(item((await draw("insights", { data: { parkedCount: null } })).html), icon);
  assert.equal(item((await draw("config", { data: { snapshot: { parked: [], parkedUnreachable: null } } })).html), icon);
  // The tab bar's Tasks carries no badge: one count on the page, the sidebar's.
  assert.equal(count((await draw("runs", { data: { parkedCount: 5 } })).html, "wf-badge"), 1);
  // The stream's list: the page's panels first, then the count, on a live page only, and the same bytes as the page's.
  for (const name of Object.keys(PAGES)) {
    const ids = panelIds(name);
    assert.deepEqual([NAV_PARKED_ID, NAV_PROJECTS_ID, NAV_HEALTH_ID].map((id) => ids.includes(id)), Array(3).fill(PAGES[name].live), name);
    // The frame's panels (the Parked count, the overview's headline) are listed after the screen's own, so a screen's
    // first panel stays its first.
    const shell = ids.filter((id) => SHELL_PANEL_IDS.includes(id));
    assert.deepEqual(ids.slice(ids.length - shell.length), shell, `${name}: the frame's panels are listed last`);
    const ctx = { query: parsePageQuery(name, name === "run" ? "id=gh-1" : "").query, session: { name: "ops", role: "operator" }, data: { now: 0, env: {}, parkedCount: 3 } };
    const panels = await pagePanels(name, ctx);
    assert.deepEqual(panels.map((p) => p.id), ids, `${name}: pagePanels lists panelIds`);
    const page = String((await renderPage(name, ctx)).html);
    // The Zero touch page draws its numbers alone while its report is not ready, here one that was not read (issue
    // #988; tracking that has not started, issue #962): the other nine would hold the same sentence, or nothing.
    const left = name === "zero-touch" ? panels.filter((p) => p.id.startsWith("p-wzc-") && p.id !== "p-wzc-nums") : [];
    assert.equal(left.length, name === "zero-touch" ? 9 : 0, name);
    for (const p of panels) {
      // A title bar's own panel (issue #1357: a task's Open on its forge and Message pi) stands in it, before any banner.
      const tag = SHELL_PANEL_IDS.includes(p.id) && p.id !== "p-nav-projects" ? "span" : ["p-nav-projects", "p-wfrc-way", "p-wt-head", "p-wco-head", "p-wamc-head", "p-wlc-head", "p-wsc-head", "p-wfc-head", "p-wjc-head", "p-whc-head", "p-wr-crumbs", "p-wr-title", "p-wr-acts"].includes(p.id) ? "div" : "section";
      assert.equal(page.includes(`<${tag} id="${p.id}" data-panel>${p.html}</${tag}>`), !left.includes(p) && !(name === QUIET && SHELL_PANEL_IDS.includes(p.id)), `${name}: ${p.id} is the page's own`);
    }
  }
  assert.throws(() => shellHtml("nope", {}, null), /no such page/);
});

test("every screen places its panels directly in the Pulse frame", async () => {
  for (const name of Object.keys(PAGES)) for (const role of ROLES) {
    const { html } = await draw(name, { role });
    assert.deepEqual(boxSpans(html), [], `${name}.${role}: no compatibility wrappers`);
    assert.doesNotMatch(html, /class="legacy"|--pd-/);
  }
});

test("the sign-in pages: the skip link to sign-in, the sprite, a top bar of the pill and the theme button alone, their card, the request's theme", () => {
  for (const [fn, name, title, panel] of [[loginPage, "login", "Sign in", "p-signin"], [loginCodePage, "login-code", LINK_PAGE_TITLE, "p-link"]]) {
    const plain = String(fn());
    const pill = `<a class="brandpill" href="/"><span class="brandpill__m" aria-hidden="true">pi</span>pi-dispatch</a>`;
    const toggle = (label) => `<button class="roundbtn" type="button" data-theme-toggle hidden aria-label="${label}" title="${label}"><svg class="ic" aria-hidden="true"><use href="#i-theme"></use></svg></button>`;
    // No title bar: the card's own heading leads the page, and the page's h1 is there for a screen reader.
    // The card opens with what a page without a script says (signin.mjs: the noscript is its first child).
    assert.ok(plain.includes(`<body data-page="${name}">\n<a class="skip" href="#main">Skip to sign-in</a>\n${String(SPRITE)}\n<div class="page">\n<header class="top">${pill}<div class="top__end">${toggle(THEME_LABELS.system)}</div></header>\n<main id="main" tabindex="-1">\n<h1 class="sr">${title}</h1>\n<section id="${panel}" data-panel><div class="card signin">\n${NO_SCRIPT}\n`), name);
    assert.ok(plain.includes(`<title>pi-dispatch console: ${title}</title>`), name);
    assert.match(plain, /<html lang="en">\n[^]*<meta name="color-scheme" content="light dark">/);
    // Nobody is signed in: no sidebar, no top line, no live pill, no person, no sign-out, no wrapper, no slot, no head.
    for (const absent of ["wf-side", "wf-top", 'id="live-status"', "wf-me", 'id="logout"', 'class="legacy"', 'id="confirm-slot"', 'class="wf-head"', "wf-tabbar"]) assert.ok(!plain.includes(absent), `${name}: no ${absent}`);
    assert.equal(count(plain, "<h1"), 1);
    assert.equal(count(plain, '<svg class="sprite"'), 1);
    assertClean(name, plain);
    for (const theme of THEMES) {
      const themed = String(fn({ theme }));
      assert.match(themed, new RegExp(`<html lang="en" data-theme="${theme}">\n[^]*<meta name="color-scheme" content="${theme}">`), `${name} ${theme}`);
      assert.ok(themed.includes(toggle(THEME_LABELS[theme])), `${name} ${theme}: the button names the theme the page was drawn in`);
    }
    for (const odd of [HOSTILE, "constructor", "__proto__", "toString"]) {
      const page = String(fn({ theme: odd }));
      assert.match(page, /<html lang="en">\n[^]*<meta name="color-scheme" content="light dark">/, `${String(odd)}: a value that is not a theme is the system's`);
      assert.doesNotMatch(page, /native code|\[object Object\]/, `${String(odd)}: nothing of the prototype on the page`);
    }
  }
  // What each page's script finds, by id, drawn by hand with the kit's classes (the kit refuses those ids).
  const login = String(loginPage());
  assert.ok(login.includes(`<form id="login-form" class="signin__form" autocomplete="off" hidden data-reveal><div class="field"><label for="token">Console token</label><input id="token" class="input input--code" name="token" type="password" autocomplete="off" spellcheck="false" required aria-describedby="notice"></div><button class="btn btn--lg" type="submit">Sign in with the token</button></form>`));
  // Issue #882: the Sign-in code form, first, with the primary button; the script finds it and its field by id.
  assert.ok(login.includes(`<form id="code-form" class="signin__form" autocomplete="off" hidden data-reveal><div class="field"><label for="signin-code">Sign-in code</label><input id="signin-code" class="input input--code" name="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" maxlength="32" placeholder="XXXX-XXXX" required aria-describedby="notice"><p class="signin__hint muted">The 8 characters <span class="code">pi-dispatch-console link</span> prints. It works once, within 5 minutes, and this browser then stays signed in until you sign out, so use it on a browser that is yours.</p></div><button class="btn btn--primary btn--lg" type="submit">Sign in</button></form>`));
  assert.ok(login.indexOf('id="code-form"') < login.indexOf('id="login-form"'), "the code first");
  assert.equal(count(login, 'id="notice"'), 1);
  assert.equal(count(String(loginCodePage()), 'id="notice"'), 1);
});

test("the sign-in card: one notice region holding every notice, hidden but the server's choice; the help with the code's command first; the footer by the bind", () => {
  // The two lists share no name, so a value can only select one of them.
  assert.deepEqual(ENDED_REASONS.filter((r) => Object.hasOwn(SIGN_IN_NOTICES, r)), []);
  const keys = [...ENDED_REASONS.map((r) => `ended-${r}`), ...Object.keys(SIGN_IN_NOTICES)];
  const shown = (text) => [...text.matchAll(/<div data-notice="([a-z-]+)">/g)].map((m) => m[1]);
  const all = (text) => [...text.matchAll(/<div data-notice="([a-z-]+)"(?: hidden)?>/g)].map((m) => m[1]);
  for (const notice of [null, ...ENDED_REASONS, ...Object.keys(SIGN_IN_NOTICES)]) {
    const text = String(signInContent({ notice }));
    assert.deepEqual(all(text), keys, `${notice}: every notice, once, in order`);
    assert.deepEqual(shown(text), notice === null ? [] : [ENDED_REASONS.includes(notice) ? `ended-${notice}` : notice], `${notice}: only the chosen one shows`);
  }
  // A value that is no reason and no kind shows none, and its bytes are nowhere on the page.
  for (const odd of [HOSTILE, "IDLE", " idle", "ended-idle", "__proto__", "constructor", 7, {}]) {
    const text = String(signInContent({ notice: odd }));
    assert.deepEqual(shown(text), [], String(odd));
    assert.ok(!text.includes("<img src=x") && !text.includes(ESC));
  }
  // Each notice is the session-ends table's, the console's own limits in the ended ones.
  const n = endedNotices({ idleMinutes: 15, maxHours: 4 });
  const text = String(signInContent({ notice: "idle", limits: { idleMinutes: 15, maxHours: 4 } }));
  assert.ok(text.includes(`<div data-notice="ended-idle"><div class="banner banner--sm tone-idle" role="status"><span class="tile"><svg class="ic" aria-hidden="true"><use href="#i-clock"></use></svg></span><div><p class="banner__t">${n.idle.title}</p><p class="banner__s">${n.idle.body}</p></div></div></div>`), text);
  assert.ok(text.includes("You were signed out after 15 minutes without a request") && text.includes("You were signed out after 4 hours"));
  for (const bad of [{ idleMinutes: 0 }, { idleMinutes: -1, maxHours: 1.5 }, { idleMinutes: "15" }, null]) {
    const t = String(signInContent({ limits: bad }));
    assert.ok(t.includes("after 60 minutes without a request") && t.includes("after 12 hours"), `${JSON.stringify(bad)}: the defaults, never a wrong limit`);
  }
  // The refusal the server words itself: its text is set by the script, into an empty element.
  assert.ok(text.includes('<div data-notice="other" hidden><div class="banner banner--sm tone-failed" role="status"><span class="tile"><svg class="ic" aria-hidden="true"><use href="#i-failed"></use></svg></span><div><p class="banner__t">The console refused the sign-in</p><p class="banner__s"><span data-notice-text></span></p></div></div></div>'));
  // The help (the command that prints a link is --link; the name placeholder is quoted, as a shell reads it).
  // Issue #882 (review): "No code yet?" is answered first by the command that prints one; the commands that open the console signed in follow.
  assert.ok(text.includes('<p class="signin__help-h">No code yet?</p><p class="muted">Run this on the host. It prints a code to type above, and a link:</p><div class="cmd"><code><span>./node_modules/.bin/pi-dispatch-console</span> <span>link</span></code>'), "the command that prints a code, first");
  assert.ok(text.includes('<p class="muted">On the host itself, this opens the console already signed in:</p><div class="cmd"><code><span>./pi-dispatch</span> <span>console</span></code>'), "then the one command, for the host itself");
  assert.ok(text.indexOf("pi-dispatch-console</span> <span>link</span>") < text.indexOf("<span>./pi-dispatch</span> <span>console</span>"));
  assert.ok(!text.includes("In another browser"), "no second disclosure for the command that now leads");
  assert.ok(text.includes("<code><span>./node_modules/.bin/pi-dispatch</span> <span>console</span></code>") && text.includes("<code><span>/dispatch</span> <span>console</span> <span>--link</span></code>"));
  assert.ok(text.indexOf("<details><summary>Make a token instead</summary>") < text.indexOf("<code><span>pi-dispatch-console</span> <span>token</span>"), "the token is behind its disclosure");
  // Without a script the forms and their lead-in are not drawn (signin.mjs); the script reveals them: the lead-in, the code's form, the rule
  // between the two forms and the token's form (issue #882).
  assert.ok(text.includes('<p class="muted" hidden data-reveal>Type the sign-in code from your terminal, or paste a console token.</p>'));
  assert.equal(count(text, "data-reveal"), 4);
  // A command in a notice is in the code face; the other notice's text stays the script's, set as text.
  assert.ok(text.includes('<p class="banner__s">An operator should run <span class="code">pi-dispatch doctor</span> on the host.</p>'));
  assert.ok(!Object.values(SIGN_IN_NOTICES).some((n) => /`/.test(n.title)), "no title carries a code mark");
  // No token's prefix anywhere, so the leak canary holds on the sign-in page too; the one placeholder is the code's shape (issue #882), never a code.
  assert.ok(!/pdc_/.test(text));
  assert.deepEqual([...text.matchAll(/placeholder="([^"]*)"/g)].map((m) => m[1]), ["XXXX-XXXX"]);
  // The footer follows the bind: localhost (issue #882), another loopback address, a unix socket, or nothing for a bind that may not be loopback.
  const foot = (listen) => /<p class="signin__foot faint">([^<]*)<\/p>/.exec(String(signInContent({ listen })))?.[1] ?? null;
  for (const host of ["127.0.0.1", "::1", "0:0:0:0:0:0:0:1"]) assert.equal(foot({ kind: "tcp", host, port: 4790 }), LISTEN_FOOTERS.localhost, host);
  for (const host of ["127.1.2.3", "127.0.0.2"]) assert.equal(foot({ kind: "tcp", host, port: 4790 }), LISTEN_FOOTERS.loopback.replace("'", "&#39;"), host);
  assert.equal(foot({ kind: "unix", path: "/run/x.sock" }), LISTEN_FOOTERS.unix.replace("'", "&#39;"));
  for (const listen of [{ kind: "tcp", host: "0.0.0.0", port: 4790 }, { kind: "tcp", host: "192.168.1.2" }, { kind: "tcp" }, "public", null, undefined, {}, "nope", "TCP"]) assert.equal(foot(listen), null, JSON.stringify(listen));
  // The server's own words: "localhost" is 127.0.0.1 or ::1, "tcp" another loopback TCP listener (it sends "public" for any other), "unix" a socket.
  for (const word of ["tcp", "loopback"]) assert.equal(foot(word), LISTEN_FOOTERS.loopback.replace("'", "&#39;"), word);
  assert.equal(foot("localhost"), LISTEN_FOOTERS.localhost);
  assert.equal(foot("unix"), LISTEN_FOOTERS.unix.replace("'", "&#39;"));
  assert.ok(!String(signInContent({ listen: { kind: "unix", path: "/run/secret/x.sock" } })).includes("/run/secret"), "never the socket's path");
  // The page as the server draws it carries the reason it was given and the footer of its bind.
  const page = String(loginPage({ notice: "revoked", listen: { kind: "tcp", host: "127.0.0.1" } }));
  assert.deepEqual(shown(page), ["ended-revoked"]);
  assert.ok(page.includes(LISTEN_FOOTERS.localhost));
  assertClean("login.revoked", page);
});

test("the one-time link's card: each state drawn, only the chosen one for the script to reveal, its own notices, the commands for a new link", () => {
  assert.deepEqual(LINK_STATES, ["wait", "used", "expired", "signed-in", "nocode", "invited", "invite-late"]);
  // `*` the state the page opens in: drawn `hidden data-reveal`, so a page without a script shows no state.
  const states = (text) => [...text.matchAll(/<div class="signin__state" data-link-state="([a-z-]+)"( hidden data-reveal| hidden)>/g)].map((m) => `${m[1]}${m[2] === " hidden" ? "" : "*"}`);
  for (const state of LINK_STATES) assert.deepEqual(states(String(linkContent({ state }))), LINK_STATES.map((s) => (s === state ? `${s}*` : s)), state);
  for (const odd of [HOSTILE, "USED", null, "__proto__"]) assert.deepEqual(states(String(linkContent({ state: odd }))), ["wait*", "used", "expired", "signed-in", "nocode", "invited", "invite-late"], String(odd));
  const text = String(linkContent());
  assert.equal(count(text, '<a class="link signin__alt" href="/login">Sign in with a token instead</a>'), 6, "every state offers the token form, but the invitation, whose reader has no token");
  assert.ok(text.includes("<h2>Signing in with a one-time link</h2><p class=\"muted\">This takes a moment. The link is taken out of your browser history first, so it cannot be used again from there.</p>"));
  // The used state's two ways to a new link, each led in by where it runs.
  assert.ok(text.includes('<p class="muted">A link works once, for 60 seconds.</p><p class="muted">Run this in your deployment folder to sign in:</p><div class="cmd"><code><span>./pi-dispatch</span> <span>console</span></code>'), "a used link names the one command, with nothing to fill in");
  assert.ok(text.includes("<h2>This sign-in link has expired</h2>") && text.includes("<h2>You are already signed in</h2>") && text.includes('<a class="link" href="/">Go to the console</a>'));
  assert.deepEqual([...text.matchAll(/<div data-notice="([a-z-]+)" hidden>/g)].map((m) => m[1]), [...LINK_NOTICES]);
  for (const k of LINK_NOTICES) assert.ok(Object.hasOwn(SIGN_IN_NOTICES, k), k);
  assert.ok(text.startsWith(`<section id="p-link" data-panel><div class="card signin">\n${NO_SCRIPT}\n`), "what a page without a script says, first");
  // A golden's notice (the server draws none): one of the link page's own, shown; anything else, none.
  const shownNotices = (t) => [...t.matchAll(/<div data-notice="([a-z-]+)">/g)].map((m) => m[1]);
  for (const k of LINK_NOTICES) assert.deepEqual(shownNotices(String(linkContent({ state: "used", notice: k }))), [k], k);
  for (const odd of ["wrong", "ended-idle", HOSTILE, "__proto__"]) assert.deepEqual(shownNotices(String(linkContent({ notice: odd }))), [], String(odd));
  assert.deepEqual(shownNotices(String(loginCodePage({ notice: "rate" }))), ["rate"]);
  assert.ok(!/pdc_/.test(text));
  assertClean("login-code", String(loginCodePage()));
  assert.deepEqual(states(String(loginCodePage({ state: "used" }))), ["wait", "used*", "expired", "signed-in", "nocode", "invited", "invite-late"]);
});

test("frameHtml: a page that is not a screen, with the sign-in frame, or the one shell with no current item, no badge and no live pill", () => {
  const inner = html`<section id="p-x" data-panel><p>body</p></section>`;
  const out = String(frameHtml({ name: "error", title: "Page not found" }, inner));
  assert.ok(out.includes('<body data-page="error">\n<a class="skip" href="#main">Skip to content</a>'));
  assert.ok(out.includes(`<main id="main" tabindex="-1">\n<div class="wf-head"><div class="wf-head__lead"><h1>Page not found</h1></div></div>\n<section id="p-x" data-panel>`));
  // The head's line under the title, escaped, and only where there is a head.
  assert.ok(String(frameHtml({ name: "error", title: "Page not found", sub: "Not <here>." }, inner)).includes('<h1>Page not found</h1><p class="wf-sub">Not &lt;here&gt;.</p></div></div>'));
  assert.ok(!String(frameHtml({ name: "error", title: "T", sub: "S", titleShown: false }, inner)).includes("wf-sub"));
  for (const none of [null, "", 7]) assert.ok(!String(frameHtml({ name: "error", title: "T", sub: none }, inner)).includes("wf-sub"), String(none));
  assert.ok(out.includes("<title>pi-dispatch console: Page not found</title>"));
  for (const absent of ["wf-side", 'id="logout"', "wf-me", 'id="live-status"']) assert.ok(!out.includes(absent), absent);
  // nav without a session, or a session without nav: still the sign-in frame.
  assert.ok(!String(frameHtml({ name: "error", title: "t", nav: true }, inner)).includes("wf-side"));
  assert.ok(!String(frameHtml({ name: "error", title: "t", session: { name: "ops", role: "operator" } }, inner)).includes("wf-side"));
  for (const role of ROLES) {
    const signed = String(frameHtml({ name: "error", title: "Page not found", nav: true, session: { name: "ops", role }, readOnly: true, theme: "dark" }, inner));
    const side = sideOf(signed);
    assert.deepEqual([...side.matchAll(/<a href="([^"]*)"/g)].map((m) => m[1]), [...SIDEBAR.work.map(([id]) => PAGES[sectionOf(id).page].path), PAGES.system.path, ...SIDEBAR.system.map(([id]) => PAGES[sectionOf(id).page].path)], role);
    assert.ok(!side.includes("aria-current"), `${role}: this page is no screen, so no item is current`);
    assert.ok(signed.includes("Read-only console") && signed.includes('id="logout"') && signed.includes('<nav class="wf-crumbs" aria-label="Where you are"><span aria-current="page">Page not found</span></nav>'));
    assert.ok(signed.includes(`<main id="main" class="wf-main" tabindex="-1">\n<div class="wf-top">`) && signed.includes(`</div>\n<div class="wf-head"><div class="wf-head__lead"><h1>Page not found</h1></div></div>\n<div class="banner banner--sm tone-attention" role="status">`));
    assert.ok(signed.includes(`<p class="banner__t">${READ_ONLY_TITLE}</p>`) && signed.includes(`</div></div><section id="p-x" data-panel>`), `${role}: a read-only console says so under the head, as every page does`);
    assert.ok(!signed.includes('id="live-status"') && !signed.includes('id="p-nav-parked"'), "no stream, no live pill, no badge panel");
    assert.ok(signed.includes(`<summary class="wf-me" data-name="ops" data-role="${role}" title="ops, ${role === "operator" ? "Operator" : "Viewer"}">`));
    assert.ok(signed.includes('<nav class="wf-tabbar" aria-label="Console, on a phone">'));
    assert.match(signed, /<html lang="en" data-theme="dark">/);
  }
  // titleShown false: the h1 is for a screen reader, with no head; the skip link says where it goes.
  const bare = String(frameHtml({ name: "login", title: "Sign in", skip: "Skip to sign-in", titleShown: false }, inner));
  assert.ok(bare.includes('<a class="skip" href="#main">Skip to sign-in</a>') && bare.includes('<main id="main" tabindex="-1">\n<h1 class="sr">Sign in</h1>\n'));
  // Every value escaped.
  const hostile = String(frameHtml({ name: "error", title: HOSTILE, nav: true, session: { name: HOSTILE, role: "operator" } }, inner));
  assert.ok(!hostile.includes("<img src=x") && !hostile.includes(ESC));
});

test("a page drawn once says when, beside Reload to its own address; a live page has the live notes instead", async () => {
  const NOW = Date.UTC(2026, 9, 8, 15, 39, 8);
  for (const name of Object.keys(PAGES)) {
    const { html } = await draw(name, { data: { now: NOW } });
    const live = PAGES[name].live;
    assert.equal(html.includes('<div class="wf-head__end">') && html.includes('<span class="drawn">'), !live, `${name}: drawn once says when`);
    assert.equal(count(html, 'id="live-note"'), live ? 1 : 0, `${name}: the notes on a live page`);
  }
  const reload = (q) => `<a class="btn btn--sm btn--ghost" href="${q}"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-rerun"></use></svg>Reload</a>`;
  const drawn = `<div class="wf-head__end"><span class="drawn"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-clock"></use></svg><span>Drawn at <time datetime="2026-10-08T15:39:08.000Z" data-time="clock" title="2026-10-08 15:39 UTC">15:39 UTC</time> · not live</span></span>`;
  const config = (await draw("config", { data: { now: NOW } })).html;
  assert.ok(config.includes("<h1>Settings</h1>"));
  assert.ok(config.includes(`${drawn}${reload("/settings")}</div></div>`));
  // Reload is the page's own address, with its query as the page parser writes it back.
  const insights = (await draw("insights", { data: { now: NOW }, query: parsePageQuery("insights", "range=7d").query })).html;
  assert.ok(insights.includes(reload("/spend?range=7d")), "the query kept");
  // No clock in the data: it says only that it is not live.
  assert.ok((await draw("audit", { data: { now: Number.NaN } })).html.includes('<span class="drawn"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-clock"></use></svg><span>Drawn once · not live</span></span>'));
  // A viewer refused the audit log is not offered its address.
  assert.ok(!(await draw("audit", { role: "viewer", data: { now: NOW } })).html.includes('href="/settings/audit"'));
});

test("the live notes: four, each hidden in its box, the limit's from the console's own numbers, the stale time the script's", () => {
  assert.deepEqual(Object.keys(LIVE_NOTES), ["retry", "limit", "out", "stale"]);
  assert.ok(Object.isFrozen(LIVE_NOTES) && Object.values(LIVE_NOTES).every(Object.isFrozen));
  assert.equal(LIVE_STREAMS_TOTAL, STREAMS_TOTAL_MAX, "the console's own stream limit, which the server imports this module before defining");
  const notes = String(liveNoteHtml({ maxStreams: 6, reload: "/runs?project=web" }));
  assert.ok(notes.startsWith('<div id="live-note" class="live-note" aria-live="polite"><div data-live-note="retry" hidden><div class="banner banner--sm tone-attention" role="status">'));
  assert.deepEqual([...notes.matchAll(/<div data-live-note="([a-z]+)" hidden>/g)].map((m) => m[1]), Object.keys(LIVE_NOTES), "each drawn hidden, in order");
  for (const [state, n] of Object.entries(LIVE_NOTES)) {
    assert.ok(notes.includes(`<use href="#i-${n.icon}"></use>`), `${state}: its icon`);
    if (state !== "limit") assert.ok(notes.includes(`<p class="banner__s">${n.body.replace(/'/g, "&#39;")}</p>`), `${state}: its sentence`);
  }
  assert.ok(notes.includes("One token may hold 6 live tabs, and the console 32 in all, of which 8 are kept for operators."), "the token's limit, as the console runs");
  // The operators' reserve is the server's (#1356, the WorkLive card).
  assert.equal(LIVE_STREAMS_OPERATOR_RESERVE, STREAMS_OPERATOR_RESERVE);
  assert.ok(notes.includes('<a class="btn btn--sm btn--primary" href="/runs?project=web">Reload</a>'), "the limit note's Reload, the page's own address");
  assert.ok(notes.includes('<p class="banner__t">Shown as last seen<span class="live-note__at"> at <time data-since data-time="exact"></time></span></p>'), "the time is the script's to write");
  for (const bad of [null, 0, -1, 1.5, "4", Number.NaN]) {
    const t = String(liveNoteHtml({ maxStreams: bad }));
    assert.ok(t.includes("One token may hold only a few live tabs, and the console 32 in all, of which 8 are kept for operators.") && !t.includes("{maxStreams}"), `${String(bad)}: no wrong number`);
    assert.ok(!t.includes(">Reload<"), "no Reload without an address");
  }
});

// Issue #845: what a running console cannot pick up without a restart, on every page for every role (names, never
// values), under the read-only banner and above the done banner; on an error page a signed-in person is shown too, and
// never on one an anonymous visitor is.
test("the restart banner on every page for every role, under the read-only banner, and on a signed-in error page alone (#845)", async () => {
  const notice = restartNoticeOf(restartReasons({ start: { values: { VALKEY_URL: "a" }, problem: null }, now: { values: { VALKEY_URL: "b" }, problem: null } }));
  const banner = `<div class="banner banner--sm tone-attention" role="status"><span class="tile"><svg class="ic" aria-hidden="true"><use href="#i-rerun"></use></svg></span><div><p class="banner__t">${RESTART_TITLE}</p><p class="banner__s"><span class="code">VALKEY_URL</span> has changed in the deployment&#39;s .env since this console started, and the console keeps the value it started with until it is restarted. Pause everything and Resume everything already use the <span class="code">VALKEY_URL</span> the .env names now; the pages read the one the console started with.</p></div></div>`;
  assert.equal(String(restartBannerHtml(notice)), banner);
  for (const none of [null, undefined, {}, { title: RESTART_TITLE, reasons: [] }, "restart"]) assert.equal(restartBannerHtml(none), null, String(none));
  for (const name of Object.keys(PAGES)) {
    for (const role of ROLES) {
      const { html: drawnPage } = await draw(name, { role, restart: notice });
      // The set-up talk's question is its heading and stands in its panel, so what is said above it comes first.
      const html = name === QUIET ? drawnPage.replace('<main id="main" class="wlc-c" tabindex="-1">', "$&<h1") : drawnPage;
      // Issue #1293 (PR 4): an operator's banner ends with its restart act (console-host-settings.test.mjs holds it), so
      // the banner is found by its title and sentence.
      const head = banner.slice(0, -"</div></div>".length);
      assert.equal(count(html, head), 1, `${name}.${role}`);
      assert.ok(html.indexOf(head) > html.indexOf("<h1") && (html.search(/<section id="(?:p-|cf-)/) === -1 || html.indexOf(head) < html.search(/<section id="(?:p-|cf-)/)), `${name}.${role}: under the title bar, above the panels`);
      assert.equal(count((await draw(name, { role, restart: null })).html, RESTART_TITLE), 0, `${name}.${role}: none without a notice`);
    }
  }
  const flash = { summary: "Paused everything", by: "ops", auditSeq: 41, count: 1, undo: "Resume it.", inverse: { action: "fleet-resume", body: {} }, kind: "fleet-pause", at: 0 };
  const all = (await draw("fleet", { readOnly: true, flash, restart: notice })).html;
  assert.ok(all.indexOf(READ_ONLY_TITLE) < all.indexOf(banner) && all.indexOf(banner) < all.indexOf(String(doneBannerHtml(flash))), "read-only, then restart, then done");
  // The error pages: drawn with the signed-in bar, the banner under the title; without a session (the sign-in bar), none.
  const signedIn = String(frameHtml({ name: "error", title: "Not found", session: { name: "watcher", role: "viewer" }, nav: true, restart: notice }, "<p>gone</p>"));
  assert.equal(count(signedIn, banner), 1);
  assert.ok(signedIn.indexOf("<h1>Not found</h1>") < signedIn.indexOf(banner) && signedIn.indexOf(banner) < signedIn.indexOf("gone"), "under the title, above the page's own card");
  assert.equal(count(String(frameHtml({ name: "error", title: "Not found", nav: true, restart: notice }, "<p>gone</p>")), RESTART_TITLE), 0, "no session, no banner");
  assert.equal(count(String(loginPage({})), RESTART_TITLE), 0);
  // The two 404s `renderPage` draws itself, a run and a project no place has, carry it too.
  const parsed = parsePageQuery("run", "id=gh-7777");
  const fleet = { runById: async () => ({ missing: true }), jobStatus: async () => ({ found: false }), transcriptMeta: async () => ({ exists: false }), progress: async () => ({ absent: true }), progressOfRun: async () => ({ progress: { absent: true }, continues: false, continuesAs: null }), parkedCount: async () => 0 };
  const noRun = await renderPage("run", { query: parsed.query, session: { name: "watcher", role: "viewer" }, data: await loadPageData("run", parsed.query, { fleet, now: () => 0 }), restart: notice });
  assert.equal(noRun.status, 404);
  assert.equal(count(String(noRun.html), banner), 1, "the run-not-found page");
  const noProject = await renderPage("project", { query: { id: "gone" }, session: { name: "ops", role: "operator" }, data: { now: 0, env: {}, projectView: { state: "missing" } }, restart: notice });
  assert.equal(noProject.status, 404);
  assert.equal(count(String(noProject.html), banner), 1, "the project-not-found page");
});

test("the read-only banner on every page of a read-only console; the done banner once from the session's flash", async () => {
  const banner = `<div class="banner banner--sm tone-attention" role="status"><span class="tile"><svg class="ic" aria-hidden="true"><use href="#i-shield"></use></svg></span><div><p class="banner__t">${READ_ONLY_TITLE}</p><p class="banner__s">It was started with <code class="wf-mono">PI_CONSOLE_READ_ONLY=1</code>, so every change is refused and no page shows a form. Operators still see reasons, transcripts and the audit log.</p></div></div>`;
  assert.equal(READ_ONLY_TITLE, "This console is read-only");
  const flash = { summary: "Paused everything", by: "ops", auditSeq: 41, count: 1, undo: "Resume it.", inverse: { action: "fleet-resume", body: {} }, kind: "fleet-pause", at: 0 };
  for (const name of FRAMED) {
    for (const role of ROLES) {
      for (const readOnly of [false, true]) {
        const { html } = await draw(name, { role, readOnly });
        assert.equal(count(html, banner), readOnly ? 1 : 0, `${name}.${role}.${readOnly}`);
        if (readOnly) assert.ok(html.indexOf(banner) > html.indexOf("<h1") && html.indexOf(banner) < html.search(/<section id="(?:p-|cf-)/), `${name}: under the title bar, above the panels`);
      }
    }
    const done = String(doneBannerHtml(flash));
    const { html } = await draw(name, { flash });
    assert.equal(count(html, done), 1, `${name}: the done banner, once`);
    assert.ok(html.indexOf(done) < html.search(/<section id="(?:p-|cf-)/), `${name}: above the panels`);
    assert.ok(!(await draw(name)).html.includes("Changed by"), `${name}: none without a flash`);
  }
  // The order: the read-only banner, then the done banner, then the live notes, then the panels.
  const both = (await draw("fleet", { readOnly: true, flash })).html;
  assert.ok(both.indexOf(banner) < both.indexOf(String(doneBannerHtml(flash))) && both.indexOf(String(doneBannerHtml(flash))) < both.indexOf('id="live-note"'));
});

test("the confirm slot for an operator on a console that takes changes, the held note's template on every live page for every role: once, after the content", async () => {
  const slot = String(confirmSlotHtml());
  const tpl = `<template id="held-note">${heldNoteHtml()}</template>`;
  for (const name of FRAMED) {
    for (const role of ROLES) {
      for (const readOnly of [false, true]) {
        const { status, html } = await draw(name, { role, readOnly });
        const shown = !(PAGES[name].auth === "operator" && role !== "operator");
        const writes = shown && role === "operator" && !readOnly;
        // A live page's panels can be held by a field in use (a viewer's runs filters, a read-only console's too), so
        // each says why it stands still; a page drawn once is never updated and holds nothing.
        const held = shown && PAGES[name].live;
        assert.equal(count(html, slot), writes ? 1 : 0, `${name}.${role}.${readOnly}: the slot`);
        assert.equal(count(html, tpl), held ? 1 : 0, `${name}.${role}.${readOnly}: the template (${status})`);
        const last = `${writes ? slot : ""}${held ? tpl : ""}`;
        assert.equal(count(html, "\n</main>\n"), 1, `${name}.${role}.${readOnly}: one main`);
        if (last !== "") assert.ok(html.slice(0, html.indexOf("\n</main>\n")).endsWith(last), `${name}.${role}.${readOnly}: last in main`);
        // After main, only the fleet chat's dock (none here) and the phone's tab bar, then the shell closes.
        assert.match(html.slice(html.indexOf("\n</main>\n")), /^\n<\/main>\n<nav class="wf-tabbar" aria-label="Console, on a phone">[^]*?<\/nav><\/div>\n<\/body>\n<\/html>\n$/, `${name}.${role}.${readOnly}: the tab bar closes the shell`);
      }
    }
    assert.ok(!(await draw(name, { slot: false })).html.includes('id="confirm-slot"'), `${name}: slot false keeps it off`);
  }
});

test("the set-up talk's own frame, every role: no menu, no search and no crumbs, and all that a page needs besides (#1762)", async () => {
  const symbols = new Set([...String(SPRITE).matchAll(/<symbol id="([^"]+)"/g)].map((m) => m[1]));
  const flash = { summary: "Paused everything", by: "ops", auditSeq: 41, count: 1, undo: "Resume it.", inverse: { action: "fleet-resume", body: {} }, kind: "fleet-pause", at: 0 };
  for (const role of ROLES) for (const readOnly of [false, true]) {
    const key = `${role}${readOnly ? ".read-only" : ""}`, { html } = await draw(QUIET, { role, readOnly, flash });
    assert.equal(count(html, "<h1"), 1, `${key}: one h1`); assert.equal(count(html, '<svg class="sprite"'), 1, `${key}: one sprite`);
    assert.ok(html.indexOf('<a class="skip" href="#main">Skip to content</a>') < html.indexOf('<main id="main" class="wlc-c" tabindex="-1">'), `${key}: the skip link, then its target`);
    for (const none of ['class="wf-side"', 'class="wf-top"', 'class="wf-search"', "wf-tabbar"]) assert.ok(!html.includes(none), `${key}: ${none}`);
    const ids = [...html.matchAll(/\sid="([^"]*)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, `${key}: ids are unique`);
    for (const m of html.matchAll(/<use href="#([^"]+)"/g)) assert.ok(symbols.has(m[1]), `${key}: #${m[1]} is in the sprite`);
    assert.equal(count(html, 'id="live-status"'), 1, `${key}: how live it is, for a screen reader`);
    assert.equal(count(html, String(confirmSlotHtml())), role === "operator" && !readOnly ? 1 : 0, `${key}: the slot`);
    assert.equal(count(html, `<template id="held-note">${heldNoteHtml()}</template>`), 1, `${key}: the held note`);
    assert.equal(count(html, String(doneBannerHtml(flash))), 1, `${key}: the done banner, once`);
    if (role === "operator") assert.equal(html.includes("This console is read-only"), readOnly, `${key}: says that it changes nothing`);
    // The next question says that an answer was heard, so the answer has no banner of its own.
    for (const kind of ["setup-talk-say", "setup-talk-apply", "setup-talk-github"]) assert.ok(!(await draw(QUIET, { role, readOnly, flash: { ...flash, kind } })).html.includes("Changed by"), `${key}: ${kind} is not told on top`);
    // Set it up starts the console again by itself; what a person has to do first is still said, and so is what no service manager can do.
    const stale = { title: "This console needs a restart", reasons: [{ kind: "settings", keys: ["FORGEJO_URL"], sentence: "FORGEJO_URL has changed." }] };
    for (const [restart, said] of [[{ ...stale, managed: true }, false], [{ ...stale, managed: false }, true], [{ ...stale, title: "Fix the deployment's .env before restarting the console", managed: true }, true]]) {
      assert.equal((await draw(QUIET, { role, readOnly, restart })).html.includes("FORGEJO_URL has changed."), said, `${key}: ${restart.title}, ${restart.managed}`);
    }
  }
});

// ---- the script's side of the shell ---------------------------------------------------------------------------------

/** A stub element: attributes, `hidden`, listeners, and what it contains. */
function element(attrs = {}, extra = {}) {
  const listeners = new Map();
  return {
    attrs: { ...attrs },
    hidden: "hidden" in attrs,
    textContent: "",
    getAttribute(n) { return Object.hasOwn(this.attrs, n) ? this.attrs[n] : null; },
    setAttribute(n, v) { this.attrs[n] = String(v); },
    removeAttribute(n) { delete this.attrs[n]; },
    addEventListener: (type, fn) => listeners.set(type, fn),
    fire: (type, ev = {}) => listeners.get(type)?.(ev),
    listeners,
    ...extra,
  };
}

/** Run the console script on a stub of a signed-in, non-live page holding the shell's elements. */
function shellDom({ theme = null, clipboard = null, secure = true, openView = null } = {}) {
  const root = element(theme === null ? {} : { "data-theme": theme });
  const meta = element({ name: "color-scheme", content: theme ?? SYSTEM_SCHEME });
  const toggle = element({ "data-theme-toggle": "", hidden: "" });
  const summary = element({}, { focus() { summary.focused = true; } });
  const inMenu = element();
  const inTabs = element();
  const tabMenu = element({}, { open: false, contains: (n) => n === tabMenu || n === inTabs, querySelector: () => null });
  const more = element({}, { open: false, contains: (n) => n === more || n === summary || n === inMenu, querySelector: (s) => (s === "summary" ? summary : null) });
  const code = element();
  code.textContent = "pi-dispatch sandbox gh-1";
  const box = element({}, { querySelector: (s) => (s === "code" ? code : null) });
  const copy = element({ "data-copy": "", hidden: "" }, { closest: (s) => (s === ".cmd" ? box : null) });
  copy.textContent = "Copy";
  const cookies = [];
  const docListeners = new Map();
  const document = {
    documentElement: root,
    body: { getAttribute: (n) => (n === "data-page" ? "overview" : null) },
    getElementById: () => null,
    querySelector: (s) => ({ "[data-theme-toggle]": toggle, 'meta[name="color-scheme"]': meta, "details.wf-menu": more, '.wf-views [aria-current="page"]': openView })[s] ?? null,
    querySelectorAll: (s) => (s === "button[data-copy][hidden]" ? [copy].filter((b) => b.hidden) : s === "details.wf-menu" ? [more, tabMenu] : []),
    addEventListener(type, fn) {
      const previous = docListeners.get(type);
      docListeners.set(type, previous ? event => { previous(event); fn(event); } : fn);
    },
    activeElement: null,
  };
  Object.defineProperty(document, "cookie", { set: (v) => cookies.push(v), get: () => { throw new Error("the script never reads document.cookie"); } });
  const navigator = clipboard === null ? {} : { clipboard };
  const timers = [];
  new Function("document", "location", "history", "EventSource", "navigator", "isSecureContext", "setTimeout", CONSOLE_SCRIPT)(document, { hash: "", pathname: "/" }, { replaceState() {} }, undefined, navigator, secure, (fn) => timers.push(fn));
  return { root, meta, toggle, more, tabMenu, inTabs, summary, inMenu, copy, cookies, document, docListeners, timers };
}

test("on a phone the open view of a page is brought into its row, which alone moves, and a row that fits stays where it is (#1355)", () => {
  const at = (right) => ({ getBoundingClientRect: () => ({ right }) });
  const open = (row, right) => {
    const parentNode = { scrollLeft: 0, ...at(374), ...row };
    shellDom({ openView: { ...at(right), parentNode } });
    return parentNode.scrollLeft;
  };
  assert.equal(open({ scrollWidth: 520, clientWidth: 358 }, 476.4), 103, "the last of five, whole at the row's end");
  assert.equal(open({ scrollWidth: 520, clientWidth: 358 }, 300), 0, "one that shows already");
  assert.equal(open({ scrollWidth: 358, clientWidth: 358 }, 476), 0, "a row that does not scroll");
});

test("the script's theme button: shown, then system, light, dark, system, each written to <html>, the meta and the cookie", () => {
  const d = shellDom();
  assert.equal(d.toggle.hidden, false, "shown where the page can be re-themed");
  assert.equal(d.toggle.attrs["aria-label"], THEME_LABELS.system);
  const max = `Max-Age=${THEME_COOKIE_MAX_AGE_SEC}`;
  // Lax, not Strict (theme.mjs's header): the sign-in page and a one-time link's page, opened from a link on another site,
  // are drawn in the chosen theme too. No signed-in page is reached that way: the session cookie is Strict, so such a
  // link to a run page lands on sign-in.
  assert.equal(THEME_COOKIE_SAME_SITE, "Lax");
  const steps = [
    ["light", "light", `${THEME_COOKIE}=light; Path=/; ${max}; SameSite=Lax`],
    ["dark", "dark", `${THEME_COOKIE}=dark; Path=/; ${max}; SameSite=Lax`],
    [null, SYSTEM_SCHEME, `${THEME_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`],
    ["light", "light", `${THEME_COOKIE}=light; Path=/; ${max}; SameSite=Lax`],
  ];
  for (const [i, [attr, scheme, cookie]] of steps.entries()) {
    d.toggle.fire("click");
    assert.equal(d.root.getAttribute("data-theme"), attr, `click ${i + 1}: data-theme`);
    assert.equal(d.meta.attrs.content, scheme, `click ${i + 1}: color-scheme`);
    assert.equal(d.cookies.at(-1), cookie, `click ${i + 1}: the cookie`);
    assert.equal(d.toggle.attrs["aria-label"], THEME_LABELS[attr ?? "system"]);
    assert.equal(d.toggle.attrs.title, THEME_LABELS[attr ?? "system"]);
  }
  assert.equal(THEME_COOKIE_MAX_AGE_SEC, 365 * 24 * 60 * 60, "a year");
  // A page the server drew dark goes on to the system, and a hand-edited attribute reads as the system's.
  const dark = shellDom({ theme: "dark" });
  assert.equal(dark.toggle.attrs["aria-label"], THEME_LABELS.dark);
  dark.toggle.fire("click");
  assert.equal(dark.root.getAttribute("data-theme"), null);
  const odd = shellDom({ theme: "constructor" });
  assert.equal(odd.toggle.attrs["aria-label"], THEME_LABELS.system);
});

test("the script closes the person menu on Escape (focus back on its summary, the key marked handled), on a click outside it and on Tab past it", () => {
  const d = shellDom();
  d.more.open = true;
  d.document.activeElement = d.inMenu;
  d.docListeners.get("keydown")({ key: "Enter" });
  assert.equal(d.more.open, true, "only Escape");
  let prevented = false;
  d.docListeners.get("keydown")({ key: "Escape", preventDefault: () => (prevented = true) });
  assert.equal(d.more.open, false);
  assert.equal(d.summary.focused, true, "the keyboard keeps its place");
  assert.equal(prevented, true, "so the Assistant's own Escape leaves the dock as it is");
  prevented = false;
  d.docListeners.get("keydown")({ key: "Escape", preventDefault: () => (prevented = true) });
  assert.equal(prevented, false, "a shut menu leaves Escape to the rest of the page");
  d.more.open = true;
  d.more.fire("focusout", { relatedTarget: d.inMenu });
  assert.equal(d.more.open, true, "focus moving inside it keeps it open");
  d.more.fire("focusout", { relatedTarget: element() });
  assert.equal(d.more.open, false, "Tab past its last item shuts it");
  d.more.open = true;
  d.docListeners.get("click")({ target: d.inMenu });
  assert.equal(d.more.open, true, "a click inside is the menu's own");
  d.docListeners.get("click")({ target: element() });
  assert.equal(d.more.open, false);
  // The phone bar's Menu (issue #1706) closes the same way, each for itself.
  d.tabMenu.open = true;
  d.docListeners.get("click")({ target: d.inTabs });
  assert.equal(d.tabMenu.open, true);
  d.docListeners.get("click")({ target: d.inMenu });
  assert.equal(d.tabMenu.open, false);
  d.tabMenu.open = true;
  d.docListeners.get("keydown")({ key: "Escape", preventDefault: () => {} });
  assert.equal(d.tabMenu.open, false);
});

test("the script shows a Copy button only with a clipboard in a secure context, and copies its box's code", async () => {
  assert.equal(shellDom().copy.hidden, true, "no clipboard: stays hidden");
  const written = [];
  const clipboard = { writeText: async (t) => written.push(t) };
  assert.equal(shellDom({ clipboard, secure: false }).copy.hidden, true, "not a secure context: stays hidden");
  const d = shellDom({ clipboard });
  assert.equal(d.copy.hidden, false);
  d.copy.fire("click");
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(written, ["pi-dispatch sandbox gh-1"]);
  assert.equal(d.copy.textContent, "Copied");
  d.timers.forEach((fn) => fn());
  assert.equal(d.copy.textContent, "Copy", "and says Copy again");
});

test("the script never parses document.cookie and holds no pdc_ name: the theme cookie is pd_theme", () => {
  assert.equal(THEME_COOKIE, "pd_theme");
  assert.ok(!CONSOLE_SCRIPT.includes("pdc_"));
  assert.doesNotMatch(CONSOLE_SCRIPT, /=\s*document\.cookie|document\.cookie\s*[.[)]/, "the cookie is only ever assigned");
});
