// Issue #1792: the pages that had no card of their own, by who reads them and by what was not read. What a page draws in each
// state is a stored page (fixtures/console/panels); here is what must not come back: an address or a key's name for a viewer, a
// button where nothing may be changed, and an empty list where a read failed.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ROADMAP_DRAW, drawTimeline } from "./helpers/roadmap-goldens.mjs";
import { buildHookRun } from "@edgehero/pi-dispatch/hook-runs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { loadPageData, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { backupPage } from "./helpers/updates-goldens.mjs";
import { PROJECT_RUNS_DRAW, drawProjectRuns } from "./helpers/project-runs-goldens.mjs";
import { OWN_SETTINGS, SETTINGS_DRAW, drawSettings } from "./helpers/settings-goldens.mjs";
import { readOverlayMcpView } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { INTEGRATIONS_WORDS } from "../src/console/panels/integrations.mjs";

const part = (html, id) => { const at = html.indexOf(`<section id="${id}" data-panel>`); assert.notEqual(at, -1, `${id} is drawn`); return html.slice(at, html.indexOf("</section>", at)); };
const main = (html) => html.slice(html.indexOf("<main"), html.indexOf("</main>"));

test("Integrations: a viewer reads which tools are on and what each reads, and no key's name, no address and no form", async () => {
  for (const state of ["settings-integrations", "settings-integrations-manage"]) {
    const own = main(await SETTINGS_DRAW[`${state}.operator`]()), seen = main(await SETTINGS_DRAW[`${state}.viewer`]());
    assert.match(part(seen, "p-witc-on"), /Linear/);
    assert.doesNotMatch(seen, /LINEAR_READ_TOKEN|mcp\.linear\.app|mcp\.acme\.dev/);
    assert.doesNotMatch(seen.replace(/<form class="wf-search"[\s\S]*?<\/form>/, ""), /data-action|<form/);
    if (state.endsWith("manage")) assert.match(own, /LINEAR_READ_TOKEN/, "the operator's page has it, so its absence says something");
  }
});

test("Integrations: a console that changes nothing has no Add button, and a list that was not read is said, never drawn as none", async () => {
  const shut = main(await drawSettings("settings-integrations", "", { readOnly: true }));
  assert.doesNotMatch(shut, /data-action|>Add</);
  const unread = main(await drawSettings("settings-integrations", "", { change: (s) => { s.overlayMcp = { unreadable: true }; } }));
  assert.ok(part(unread, "p-witc-on").includes(INTEGRATIONS_WORDS.unread));
  assert.doesNotMatch(part(unread, "p-witc-add"), />Add</, "what is added already is not known, so nothing is offered twice");
});

test("a project's Runs: a viewer gets references for titles and no reason of a run, the same counts, and an address that names an outcome keeps its list", async () => {
  const own = main(await PROJECT_RUNS_DRAW["project-runs-day.operator"]()), seen = main(await PROJECT_RUNS_DRAW["project-runs-day.viewer"]());
  assert.match(part(own, "p-wprn-list"), /Webhook retries/);
  assert.doesNotMatch(seen, /Webhook retries|Decide the price of exports/);
  assert.match(part(seen, "p-wprn-list"), /billing#260/);
  const counts = (html) => [...part(html, "p-wprn-day").matchAll(/<b>(\d+)<\/b>/g)].map((m) => m[1]);
  assert.deepEqual(counts(own).length > 2 ? counts(seen) : null, counts(own));
  const failed = part(main(await PROJECT_RUNS_DRAW["project-runs-failed.operator"]()), "p-wprn-list");
  assert.match(failed, /Export of an empty range/);
  assert.doesNotMatch(failed, /Invoice numbers per country/);
});

test("a project's Runs: a history that was not read is said in each part, never as a quiet day", async () => {
  const html = main(await PROJECT_RUNS_DRAW["project-runs-unread.operator"]());
  for (const id of ["p-wprn-day", "p-wprn-list", "p-runs"]) assert.match(part(html, id), /could not be (read|counted)/, id);
  assert.doesNotMatch(part(html, "p-wprn-day"), /<b>0<\/b>|Nothing ran/);
  let read = null;
  await drawProjectRuns({ seen: (data) => { read = data; } });
  assert.equal(read.requestTexts ?? null, null, "the page reads no words of a request");
});

test("a project's Timeline: a viewer reads references and days, never a title, a goal's name or what a run asks, and gets no way to change it", async () => {
  const own = main(await ROADMAP_DRAW["project-timeline.operator"]()), seen = main(await ROADMAP_DRAW["project-timeline.viewer"]());
  for (const words of ["Export limit", "Billing launch", "Per API key or per account"]) { assert.ok(own.includes(words), words); assert.ok(!seen.includes(words), words); }
  assert.match(part(seen, "p-wptc-chart"), /The goal on 25 Oct/);
  assert.match(part(seen, "p-wptc-you"), /web#12/);
  assert.doesNotMatch(part(seen, "p-wptc-rest"), /data-action|<form/);
});

test("a project's Timeline: one repository's tasks alone where the address names it, and the words of a roadmap that was not read or is not kept", async () => {
  const one = main(await ROADMAP_DRAW["project-timeline-repo.operator"]());
  assert.match(part(one, "p-wptc-table"), /Rate limit docs page/);
  assert.doesNotMatch(part(one, "p-wptc-table"), /Retry exports on HTTP 429/);
  assert.match(part(main(await ROADMAP_DRAW["project-timeline-unread.operator"]()), "p-wptc-chart"), /could not be read/);
  assert.match(part(main(await ROADMAP_DRAW["project-timeline-none.operator"]()), "p-wptc-chart"), /No roadmap kept yet/);
});

test("a project's Timeline asks what its waiting requests say, for an operator alone; its lanes ask for none", async () => {
  const at = Date.UTC(2026, 9, 8, 12), ref = "github:acme/web#12", id = "a".repeat(64);
  const snapshot = { triggers: { triggers: [] }, projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep", nowLimit: 2, movesPerUpdate: 3, alone: [] } }] }, active: [],
    parked: [{ kind: "github", target: "acme/web#12", jobId: "gh-5c2d", answered: false, parkedAt: "2026-10-06T10:00:00.000Z", reason: "awaiting-input", question: { id } }] };
  const roadmap = { current: { id: "0123456789abcdef", at: "2026-10-08T10:00:00.000Z", roadmap: { version: 1, project: "web", lanes: { now: [ref], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} } }, proposal: null, pins: {}, last: null, log: [], facts: null };
  const asked = async (query, role) => {
    const calls = [];
    const fleet = { snapshot: async () => snapshot, requestTexts: async (ids) => { calls.push(ids); return { texts: {} }; } };
    await loadPageData("project-roadmap", parsePageQuery("project-roadmap", query).query, { now: () => at, env: {}, fleet, roadmap: { read: async () => roadmap }, projects: () => snapshot.projects }, { role, readOnly: false });
    return calls;
  };
  assert.deepEqual((await asked("id=web&view=timeline", "operator")).map((ids) => ids.questions), [[id]]);
  assert.deepEqual(await asked("id=web&view=lanes", "operator"), []);
  assert.deepEqual(await asked("id=web&view=timeline", "viewer"), []);
});

test("Backup: what a machine does not say is never drawn as a day without a copy, nor said to be none (#1792)", async () => {
  const at = (days) => NOW - days * 86_400_000;
  const row = (days) => ({ id: `${new Date(at(days)).toISOString().slice(0, 19).replaceAll(":", "")}Z`, at: at(days), scope: "full", release: "5.9.0", from: "mini1", entries: 4, bytes: 2048, withSessions: false, newer: false });
  const fleet = { snapshot: async () => ({ parked: [], doctorSelf: "mini1", active: [], hostBudgets: [{ name: "mini1", hostRequests: 1 }, { name: "build3", hostRequests: 1 }] }), parkedCount: async () => 0 };
  const page = async (backups, search = "") => main(await backupPage({ fleet, search, facts: { redis: { backups } } }));
  const none = (html) => (html.match(/nd-d nd-d--no/g) ?? []).length;
  // build3 publishes nothing: no mark on any of its days, and it is named wherever the page speaks of all of them.
  const silent = await page({ mini1: { dir: true, backups: [], last: null } });
  assert.match(part(silent, "p-wbkc-can"), /aria-label="build3: which days have a copy is not known"/);
  assert.equal(none(part(silent, "p-wbkc-can")), 14, "mini1's days alone");
  assert.doesNotMatch(part(silent, "p-wbkc-list"), /No copy yet/);
  assert.doesNotMatch(silent, /None was asked from the console yet|none asked from here yet/);
  assert.match(silent, /Not known: build3 says nothing of it/);
  // One that another account can change is left out, and said, also where it is the only one.
  const unsafe = { dir: true, backups: [], unsafe: 2, last: null };
  const left = await page({ mini1: unsafe, build3: unsafe });
  assert.equal(none(part(left, "p-wbkc-can")), 0, "a copy that is left out may be of any day");
  assert.match(part(left, "p-wbkc-can"), /2 copies left out: another account can change them/);
  assert.doesNotMatch(part(left, "p-wbkc-list"), /No copy yet/);
  assert.match(part(await page({ mini1: { ...unsafe, unsafe: 1, backups: [row(1)] } }), "p-wbkc-list"), /1 copy left out: another account can change it\./);
  // The worker names its newest copies and counts the others: the days before those are not known.
  const some = part(await page({ mini1: { dir: true, backups: [row(1), row(3)], more: 9, last: null }, build3: { dir: true, backups: [row(1)], last: null } }), "p-wbkc-can");
  assert.match(some, /mini1: a copy on [^"]*; the days before [^"]* are not known/);
  assert.doesNotMatch(some, /build3: a copy on [^"]*not known/);
  // The way out of a machine without a folder opens its own part, and an address to a form says when nothing was read.
  assert.match(part(await page({ mini1: { dir: false, backups: [], last: null } }), "p-wbkc-can"), /href="\/settings\/backup\?folder=mini1#p-wbkc-folder"/);
  for (const [search, id] of [["?now=mini1", "p-wbkc-now"], ["?back=mini1&copy=2026-12-01T080000Z", "p-wbkc-put"]]) {
    const html = part(main(await backupPage({ fleet, search, facts: { redis: { down: true } } })), id);
    assert.match(html, /could not be read/, id);
    assert.doesNotMatch(html, /is not on mini1|says nothing/, id);
  }
  assert.match(part(await page({ mini1: { dir: false, backups: [], last: null } }, "?now=mini1"), "p-wbkc-now"), /href="\/settings\/backup\?folder=mini1#p-wbkc-folder">Choose a folder/);
});

test("Integrations: a server of one's own that has a tool's name is what its file says, a name in both lists is refused, and one switched off is not On (#1792)", async () => {
  const server = (name, over = {}) => ({ name, transport: "http", where: "mcp.linear.app", exposure: "codemode", enabled: true, refs: ["MY_OWN_TOKEN"], added: true, ...over });
  const page = (servers, query = "") => drawSettings("settings-integrations", query, { change: (s) => { s.overlayMcp = { servers, refused: [], problems: [] }; } }).then(main);
  const own = await page([server("jira", { added: false })], "add=jira");
  assert.match(part(own, "p-witc-on"), /from your own file/);
  assert.doesNotMatch(part(own, "p-witc-one"), /JIRA_READ_TOKEN|data-action|only reads|with a second key/, "this release's list says nothing of it");
  assert.match(part(own, "p-witc-one"), /what its file lets it/);
  // The two lists as files, read as the worker reads them: a name in both is in neither's servers, and one refused is named with its reason.
  const entry = { url: "https://mcp.example.com/mcp", description: "Issues", headers: { Authorization: "Bearer ${MY_OWN_TOKEN}" } };
  const files = (own, added) => { const dir = tempDir("pd-two-lists-"); for (const [file, mcpServers] of [["mcp.json", own], ["mcp.integrations.json", added]]) writeFileSync(join(dir, file), JSON.stringify({ mcpServers })); return readOverlayMcpView({ globalPiDir: dir }); };
  const named = (names) => Object.fromEntries(names.map((n) => [n, entry]));
  const read = async (own, added, name = "settings-integrations", role = "operator", over = null) => { const { own: o, added: a } = over?.(entry) ?? { own: named(own), added: named(added) }, overlay = files(o, a); assert.equal(overlay.unreadable, null); return main(await drawSettings(name, name === "settings-integrations" ? "add=jira" : "", { role, change: (s) => { s.overlayMcp = overlay; } })); };
  for (const added of [["jira"], ["jira", "jira-write"]]) {
    const twice = await read(["jira"], added);
    assert.match(part(twice, "p-witc-on"), /mk--fix[^]*Jira<small>in two lists, so jobs are refused it/);
    assert.match(part(twice, "p-witc-one"), /it is in mcp\.json and in the console(?:'|&#39;)s own list; take it out of one/);
    assert.match(part(twice, "p-witc-one"), /data-action="integration-remove"/, "the one it can take out");
    assert.doesNotMatch(part(twice, "p-witc-add"), /Jira/, "it is not offered a second time");
    assert.match(part(await read(["jira"], added, "config"), "p-wsec-tools"), /Jira<small>in two lists, so jobs are refused it/);
  }
  // A name that is wrong as it is written is refused by itself: the one that reads works on, and is still managed here. Each refused name has its own reason, and one of the console's own list can be taken out.
  const bad = { url: "https://mcp.example.com/mcp" };
  const half = await read(["jira"], ["jira"], "settings-integrations", "operator", (d) => ({ own: { "jira-write": bad }, added: { jira: d } }));
  assert.match(part(half, "p-witc-on"), /mk--fix[^]*Jira<small>reads, and jira-write is refused/);
  assert.match(part(half, "p-witc-one"), /jira-write<\/span>: a server description is required[^]*Used by[^]*data-action="integration-remove"/);
  assert.doesNotMatch(part(half, "p-witc-one"), /Let it write too|changes nothing of it/);
  const both = part(await read([], [], "settings-integrations", "operator", (d) => ({ own: { jira: d, "jira-write": bad }, added: { jira: d } })), "p-witc-one");
  assert.match(both, /jira<\/span>: it is in mcp\.json and in/);
  assert.match(both, /jira-write<\/span>: a server description is required/);
  const ours = part(await read([], [], "settings-integrations", "operator", () => ({ own: {}, added: { jira: bad } })), "p-witc-one");
  assert.match(ours, /a server description is required[^]*data-action="integration-remove"/);
  assert.doesNotMatch(ours, /changes nothing of it/, "it is in the console's own list, not in mcp.json");
  // Its two names in two files are two servers, and both work.
  const apart = await read(["jira-write"], ["jira"]);
  assert.match(part(apart, "p-witc-on"), /tone-ok[^]*Jira<small>one name added here, one from your own file/);
  assert.doesNotMatch(apart, /in two lists|are refused/);
  assert.match(part(await read(["jira-write"], ["jira"], "config"), "p-wsec-tools"), /Jira<small>one name added here/);
  assert.doesNotMatch(await read(["jira"], ["jira"], "settings-integrations", "viewer"), /data-action|MY_OWN_TOKEN|mcp\.example\.com/);
  const off = part(await page([server("linear", { enabled: false })]), "p-witc-on");
  assert.match(off, /switched off, reads/);
  assert.doesNotMatch(off, /tone-ok|aria-label="On"/);
  assert.match(part(await page([server("linear", { enabled: false, added: false })], "add=linear"), "p-witc-one"), /mini1, switched off there/);
  assert.match(part(main(await drawSettings("settings-integrations", "", { change: (s) => { s.overlayMcp = { unreadable: "invalid" }; } })), "p-witc-add"), /The tools there are/);
});

test("Integrations: Let it write and Only let it read ask this console's machine alone, where the tool is (#1792)", async () => {
  const on = [{ name: "jira", transport: "http", where: "mcp.atlassian.com", exposure: "codemode", enabled: true, refs: ["JIRA_READ_TOKEN"], added: true }];
  const html = part(main(await drawSettings("settings-integrations", "add=jira", { change: (s) => { s.overlayMcp = { servers: on, refused: [], problems: [] }; } })), "p-witc-one");
  const turn = html.slice(html.indexOf('data-action="integration-add"'), html.indexOf("Let it write too"));
  assert.match(turn, /name="host" value="mini1"/);
  assert.match(turn, /name="write" value="1"/);
});

test("Notifications: a script nobody saw run is not said to work, and neither is one behind two switches that are off (#1792)", async () => {
  const quiet = (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [] }); reads.needsRuns = () => ({ partial: false, more: 0, hosts: [] }); };
  const line = (html, name) => { const work = part(main(html), "p-wntf-work"), at = work.indexOf(`href="/fleet/host?name=${name}"`); return work.slice(at, work.indexOf("</li>", at)); };
  const never = line(await drawSettings("settings-notifications", "", { change: quiet }), "mini1");
  assert.match(never, /notify\.sh ran for nothing in 7 days/);
  assert.doesNotMatch(never, /tone-ok/);
  const ran = line(await SETTINGS_DRAW["settings-notifications-needs.operator"](), "mini1");
  assert.match(ran, /ended well/);
  assert.match(ran, /tone-ok/);
  // One script is set and whether the other is was not read: said, and not taken for "only".
  const half = line(await drawSettings("settings-notifications", "", { change: quiet, ownSettings: { ...OWN_SETTINGS, env: Object.fromEntries(Object.entries(OWN_SETTINGS.env).filter(([k]) => k !== "PI_ON_NEEDS_PERSON")), unread: ["PI_ON_NEEDS_PERSON"] } }), "mini1");
  assert.match(half, /Whether it has one for what waits for you is not known/);
  assert.doesNotMatch(half, /only for/);
  const by = { by: "ops", at: NOW };
  const shut = line(await drawSettings("settings-notifications", "", { fleet: { notifySwitch: { read: async () => ({ failure: by, needs: by, machine: null, late: null, done: null }) } } }), "mini1");
  assert.doesNotMatch(shut, /tone-ok/);
  const said = part(main(await drawSettings("settings-notifications", "said=mini1", { change: (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [buildHookRun({ jobId: "gh-f0c2", outcome: "failed", reason: "infra", detail: "timeout", code: null }, NOW - 60_000)] }] }); } })), "p-wntf-said");
  assert.match(said, /\/srv\/scripts\/notify\.sh/, "the whole path, for the operator who has to look at it");
});

test("a project's Timeline: goals that were not read are said, a roadmap that does not read is no missing one, and done work is not nothing (#1792)", async () => {
  const chart = async (over) => part(main(await drawTimeline(over)), "p-wptc-chart");
  assert.match(await chart({ goals: { unreadable: "timeout" } }), /The goals could not be read, so none is drawn/);
  const corrupt = await chart({ roadmap: { current: { corrupt: true }, proposal: null, pins: {}, last: null, log: [], facts: null, asks: [] } });
  assert.match(corrupt, /does not read[^<]*No update writes over it: look at the worker(?:'|&#39;)s log/, "roadmap-unreadable: every update is refused, so none is promised");
  assert.doesNotMatch(corrupt, /No roadmap kept yet/);
  const done = await chart({ goal: null, live: {}, lanes: { now: [], next: [], later: [], notPlanned: [] } });
  assert.match(done, /Nothing is planned/);
  assert.doesNotMatch(done, /nothing done/);
  // What holds up a task of another repository says so, also where the page shows its own repository alone.
  for (const query of ["id=web&view=timeline", "id=web&view=timeline&repo=github:acme/web"]) {
    const table = part(main(await drawTimeline({ query })), "p-wptc-table"), at = table.indexOf("Export limit"), row = table.slice(at, table.indexOf("</tr>", at));
    assert.match(row, /Holds up[^]*Rate limit docs page/, query);
  }
  // A task that waits for somebody outside is moved by nobody's answer here.
  const you = async (over) => part(main(await drawTimeline(over)), "p-wptc-you");
  assert.match(await you({}), /<h2>Your answer moves this</);
  const outside = await you({ waitsFor: { "github:acme/web#21": { who: "the design team", since: "2026-10-02", why: "It waits for the drawing." } } });
  assert.match(outside, /<h2>What it waits for</);
  assert.match(outside, /waits for the design team/);
});

test("a project's Runs: a filter comes off within the project (#1792)", async () => {
  const list = part(main(await drawProjectRuns({ query: "id=billing&outcome=cancelled" })), "p-wprn-list");
  assert.match(list, /aria-label="Applied filters"/);
  assert.doesNotMatch(list.slice(list.indexOf("Applied filters")), /href="\/runs/);
});

test("Reload keeps what the address of these pages names (#1792)", () => {
  for (const [page, query] of [["answer-rules", "rule=billing-only"], ["starters", "kind=code"], ["settings-backup", "folder=mini1"]]) assert.equal(pageQueryString(page, parsePageQuery(page, query).query), query, page);
});
