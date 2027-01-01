// Fleet > Network and the parts of it other pages draw (issue #1416, the WorkNetworkCalm card): what each state says, that nothing is said that is
// not known, and that a host is an operator's to read, on no address and in nobody else's page or document. `network-wired.test.mjs` runs it over a real store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { lineOf } from "./helpers/edit-lines.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { NETWORK_DRAW, NETWORK_EVERYONE, NETWORK_PROJECTS, NETWORK_ROWS, drawNetwork, networkReads } from "./helpers/network-goldens.mjs";
import { Event, runConsoleScript } from "./helpers/script-dom.mjs";
import { projectSettingsPage, REFUSED } from "./helpers/project-settings-goldens.mjs";
import { drawPanelState } from "./helpers/panel-goldens.mjs";

const said = (page, id) => { const d = cardDocument(String(page)); return cardText(String(d.within(d.byId.get(id)))).replace(/&#39;/g, "'"); };
// Not .github.com, which a run's page links to.
const HOSTS = [...NETWORK_ROWS.map((row) => row.host), ...NETWORK_EVERYONE.allow, ...NETWORK_EVERYONE.block, ...NETWORK_PROJECTS.flatMap((p) => [...(p.egress?.allow ?? []), ...(p.egress?.block ?? [])])].filter((host) => host !== ".github.com");
const hostIn = (text) => HOSTS.find((host) => String(text).includes(host)) ?? null;
/** One line of an automation's Edit tab, as somebody reads it. */
const lineText = (page, name) => lineOf(page, name).replace(/^[^>]*>/, "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").replace(/&#39;/g, "'").trim();

test("a host is an operator's to read: no viewer's page or data, no agent's document and no chat load holds one, and no address of any page does", async () => {
  for (const [name, draw] of Object.entries(NETWORK_DRAW)) {
    const page = await draw();
    if (name.endsWith(".viewer")) {
      assert.equal(hostIn(page), null, name);
      assert.equal(hostIn(JSON.stringify(page.data.network)), null, `${name}: nor what it was drawn from`);
      assert.doesNotMatch(String(page), /data-action="egress-/, name);
    }
    for (const [, href] of String(page).matchAll(/(?:href|action)="([^"]*)"/g)) assert.equal(hostIn(decodeURIComponent(href)), null, `${name}: ${href}`);
  }
  for (const state of ["run-refused-hosts.viewer", "run-asks-hosts.viewer", "project-council-shadow.viewer"]) assert.equal(hostIn(await drawPanelState(state)), null, state);
  const deps = { now: () => NOW, fleet: { snapshot: async () => ({}), parkedCount: async () => 0, ...networkReads() } };
  const operator = await loadPageData("network", {}, deps, { role: "operator" });
  assert.equal(hostIn(JSON.stringify(operator.network)), "registry.yarnpkg.com");
  for (const who of [{ role: "operator", chat: true }, { role: "agent" }, { role: "viewer" }, {}]) assert.equal(hostIn(JSON.stringify((await loadPageData("network", {}, deps, who)).network)), null, JSON.stringify(who));
  // An agent's copy of an operator's whole load is cut to the counts, whatever is added to a row later.
  const copy = agentReadProjection(operator);
  assert.equal(hostIn(JSON.stringify(copy)), null);
  assert.equal(copy.network.counts?.requests ?? copy.network.requests, 78, JSON.stringify(copy.network));
});

test("each state says what is known and no more: not recorded, in part, not read and nothing are four sentences, and none is a zero", async () => {
  const refused = async (state) => said(await NETWORK_DRAW[state](), "p-wnc-all");
  assert.match(await refused("network-nothing.operator"), /Every proxy records what it refuses, and none has refused a request in 7 days/);
  assert.match(await refused("network-not-recorded.operator"), /Not recorded yet: no machine's proxy records/);
  assert.match(await refused("network-not-everywhere.operator"), /not every machine records what its proxy refuses, so there may be more/);
  assert.match(await refused("network-no-policy.operator"), /No machine that runs now has an egress policy/);
  for (const state of ["network-machines-unread.operator", "network-no-machine.operator"]) assert.match(await refused(state), /whether the proxies record what they refuse is not known/, state);
  for (const state of ["network-unread.operator", "network-unread.viewer", "network-failed.operator"]) assert.match(await refused(state), /could not be read just now, so nothing here says that nothing was/, state);
  for (const state of Object.keys(NETWORK_DRAW)) assert.doesNotMatch(await refused(state), /\b0 (?:requests|hosts)/, state);
  // A count without names makes the hosts a floor, for a viewer as for an operator.
  assert.match(await refused("network-refused.operator"), /78 requests to at least 10 hosts/);
  assert.match(await refused("network-refused.viewer"), /refused 78 requests to at least 10 hosts/);
  assert.match(await refused("network-long-names.operator"), /28 requests to 2 hosts/);
  assert.match(await refused("network-many.operator"), /at least 133 requests to at least 120 hosts/);
  assert.match(await refused("network-every-machine.viewer"), /these numbers may be too low/);
  // None tied to a run: how many hosts is not known, and a project's own card does not say that it was refused nothing.
  assert.match(await refused("network-untied.operator"), /3 requests, to hosts that are not known.*3 requests could not be tied to one run/);
  assert.match(await refused("network-untied.viewer"), /refused 3 requests, to hosts that are not known/);
  assert.match(said(await projectSettingsPage({ page: "project-secrets", refused: { ...REFUSED, rows: [], more: 0, untied: 3 } }), "p-wpsc-secret"), /none that was listed/);
  assert.match(said(await projectSettingsPage({ page: "project-secrets", refused: { ...REFUSED, rows: [] } }), "p-wpsc-secret"), /Refused in 7 days nothing/);
});

test("where a file with lists was not read, no automation is said to be gone and no host to be on no list", async () => {
  const page = await NETWORK_DRAW["network-lists-unread.operator"]();
  assert.match(said(page, "p-wnc-all"), /frontend-fix web/);
  assert.doesNotMatch(String(page), /no longer there/);
  assert.match(said(page, "p-wnc-suggest"), /Not known: a file that holds lists could not be read/);
  for (const gone of [{ everyone: { allow: null, block: [] } }, { everyone: { allow: [], block: null } }, { projects: null }, { entries: null }]) assert.match(said(await drawNetwork("", gone), "p-wnc-suggest"), /Not known/, JSON.stringify(gone));
  assert.match(said(page, "p-wnc-ref"), /a site that is open by now may stand here as closed/);
  assert.doesNotMatch(said(await NETWORK_DRAW["network-refused.operator"](), "p-wnc-ref"), /may stand here as closed/);
  assert.match(said(await NETWORK_DRAW["network-refused.operator"](), "p-wnc-all"), /files\.example\.com on no list gone, which is no longer there/);
});

const ROW = (page, host) => { const doc = cardDocument(String(page)), table = String(doc.within(doc.byId.get("p-wnc-all"))); return table.split("<tr").find((r) => r.includes(`>${host}</span>`)).split("</tr>")[0]; };
const LINE = (page, host) => String(page).split("<li data-site=").find((li) => li.startsWith(`"${host}"`)).split("</li>")[0];
const fieldsOf = (html) => Object.fromEntries([...html.matchAll(/name="(\w+)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]));

test("one press a line, Allow where a list can open it and Block where not, which sends for whom it may be, the project first (#1875)", async () => {
  const page = await NETWORK_DRAW["network-refused.operator"]();
  for (const of of [ROW, LINE]) {
    const pressed = (host) => { const html = of(page, host), at = /data-action="(egress-\w+)"/.exec(html)?.[1] ?? null; return at === null ? null : [at, fieldsOf(html).level, fieldsOf(html).levels]; };
    assert.deepEqual(pressed("registry.yarnpkg.com"), ["egress-allow", "project", "project automation everyone"]);
    // No automation, one that is gone.
    assert.deepEqual(pressed("pypi.org"), ["egress-allow", "project", "project everyone"]);
    assert.deepEqual(pressed("files.example.com"), ["egress-allow", "everyone", "everyone"]);
    // On a list by now, and another port: no list opens them, and each can be shut.
    for (const host of ["cdn.jsdelivr.net", "db.example.com", "unpkg.com"]) assert.deepEqual(pressed(host), ["egress-block", "project", "project everyone"], host);
    // A part taken out, and on a blocklist.
    for (const host of ["[redacted].webhook.site", "hooks.slack.com", "gist.github.com"]) assert.equal(pressed(host), null, host);
    for (const [host, list] of [["hooks.slack.com", "project-billing"], ["gist.github.com", "everyone"]]) assert.ok(of(page, host).includes(`list=${list}#p-wnc-edit`), host);
    assert.equal((of(page, "registry.yarnpkg.com").match(/<form /g) ?? []).length, 1, "one form, and no menu");
  }
  const sent = fieldsOf(LINE(page, "registry.yarnpkg.com"));
  assert.match(sent.pageDigest, /^[a-f0-9]{64}$/);
  assert.deepEqual({ ...sent, pageDigest: null }, { level: "project", levels: "project automation everyone", project: "web", index: "0", pageDigest: null, run: NETWORK_ROWS[0].lastRun, names: "registry.yarnpkg.com" });
  assert.match(cardText(ROW(page, "registry.yarnpkg.com")), /3m ago first 1d 16h ago/);
  assert.doesNotMatch(String(await NETWORK_DRAW["network-readonly.operator"]()), /data-action="egress-/, "a console that takes no change offers none");
});

test("the list has what is still closed, by how many runs missed it, a count opens the rest, and a search goes through every site (#1875)", async () => {
  const lines = (page) => [...String(page).matchAll(/<li data-site="([^"]+)"( data-first)?( hidden)?/g)].map(([, host, first, hidden]) => [host, first !== undefined, hidden !== undefined]);
  const page = await NETWORK_DRAW["network-refused.operator"]();
  assert.deepEqual(lines(page).filter(([, first]) => first).map(([host]) => host), ["fonts.googleapis.com", "registry.yarnpkg.com", "files.example.com", "pypi.org"]);
  assert.ok(lines(page).every(([, first, hidden]) => first !== hidden), "a line is drawn or waits for the search");
  assert.deepEqual(lines(page).map(([host]) => host).sort(), [...new Set(NETWORK_ROWS.map((row) => row.host))].sort(), "each site once, the open and the blocked too");
  assert.match(said(page, "p-wnc-ref"), /by how many runs missed it .*2 more 2 are open by now, 2 you block/);
  assert.match(String(page), /<input class="wf-box wf-box--sm" type="search" aria-label="Find a site"[^>]*data-find-site>/);
  assert.doesNotMatch(/<input[^>]*data-find-site>/.exec(String(page))[0], / name=/, "what is typed is no field of a form");
  const waits = await NETWORK_DRAW["network-waits.operator"]();
  assert.deepEqual(lines(waits).slice(0, 4).map(([host]) => host), ["registry.yarnpkg.com", "pypi.org", "fonts.googleapis.com", "files.example.com"]);
  assert.match(said(waits, "p-wnc-ref"), /registry\.yarnpkg\.com page-watch waits for it 6 .*pypi\.org Show when a parcel arrives waits for it 2 .*fonts\.googleapis\.com Check the pages 12/);
  assert.doesNotMatch(String(await NETWORK_DRAW["network-waits.viewer"]()), /parcel|page-watch/, "what a request waits for is an operator's to read, as the hosts are");
  const by = await NETWORK_DRAW["network-by-project.operator"]();
  assert.match(said(by, "p-wnc-ref"), /by how many sites it missed .*web 3 /);
  assert.ok(lines(by).every(([, , hidden]) => hidden), "the sites wait for the search there");
  const many = await drawNetwork("", { refused: { rows: Array.from({ length: 1600 }, (_, i) => ({ ...NETWORK_ROWS[0], id: String(i), host: `h${i}.example.com` })), more: 0, untied: 0, total: 1600 } });
  assert.equal(lines(many).length, 1500);
  assert.match(said(many, "p-wnc-ref"), /Only the first 1500 of 1600 are looked through/);
});

test("a choice made in a line's preview goes with that preview, and the line that a search left out goes too once it is closed (#1875)", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, String(await NETWORK_DRAW["network-refused.operator"]()), { url: "/fleet/network" });
  const slot = w.document.getElementById("confirm-slot");
  const line = w.document.querySelectorAll("li[data-site]").find((li) => li.getAttribute("data-site") === "registry.yarnpkg.com"), form = line.querySelector("form");
  const asked = () => w.fetch.calls.filter((c) => c.url === "/api/act/egress-allow/preview").map((c) => JSON.parse(c.init.body).level);
  const choice = '<button type="button" data-put="level" data-put-value="everyone">Everyone</button><button type="button" data-cancel>Cancel</button>';
  w.submit(form);
  await w.fetch.open("/api/act/egress-allow/preview").answer(200, { html: choice, ticket: "t1", expiresAt: w.Date?.now?.() ?? Date.now() + 300_000 });
  slot.querySelector("[data-put]").click();
  assert.deepEqual(asked(), ["project", "everyone"]);
  // Refused, with nothing to choose from: closed, the line asks what the page drew and not the same refusal again.
  await w.fetch.open("/api/act/egress-allow/preview").answer(409, { error: "No machine runs now" });
  w.submit(form);
  assert.deepEqual(asked(), ["project", "everyone", "project"], "nor does the line's own button, pressed while it stands");
  await w.fetch.open("/api/act/egress-allow/preview").answer(409, { error: "No machine runs now" });
  const find = w.document.querySelector("[data-find-site]");
  w.type(find, "pypi");
  find.dispatchEvent(new Event("input", { bubbles: true }));
  assert.equal(line.hidden, false, "the line whose preview is open stays");
  slot.querySelector("[data-cancel]").click();
  assert.deepEqual([slot.hidden, line.hidden, form.elements.level.value], [true, true, "project"]);
  assert.equal(w.document.activeElement, find, "never a button of a line that is not drawn");
  w.submit(form);
  assert.equal(asked().at(-1), "project");
});

test("50 rows are drawn, the rest one press away and never more than the 500 a day keeps", async () => {
  const rows = (page) => (String(page).match(/wnet-acts/g) ?? []).length;
  const page = await NETWORK_DRAW["network-many.operator"]();
  assert.equal(rows(page), 50);
  assert.match(said(page, "p-wnc-all"), /70 more rows not drawn, the oldest\. Show all/);
  const all = await drawNetwork("rows=all", { refused: { rows: Array.from({ length: 501 }, (_, i) => ({ ...NETWORK_ROWS[0], id: String(i), host: `h${i}.example.com` })), more: 0, untied: 0, total: 501 } });
  assert.equal(rows(all), 500);
});

test("a run's page and an automation's own list say it where nothing could be read, and draw nothing where nothing was refused", async () => {
  assert.match(said(await drawPanelState("run-refused-hosts-unread.operator"), "p-wr-hosts"), /could not be read, so it is not known/);
  assert.match(said(await drawPanelState("run-refused-hosts.operator"), "p-wr-hosts"), /registry\.yarnpkg\.com on no list 3m ago Allow or block on Fleet > Network/);
  assert.match(said(await drawPanelState("run-refused-hosts.viewer"), "p-wr-hosts"), /refused 1 host to this run\. Which is an operator's to read/);
  assert.doesNotMatch(await drawPanelState("run-asks.operator"), /Hosts it was refused|Hosts it asks to reach/);
  assert.match(lineText(await drawPanelState("automation-edit-reach-unread.operator"), "reach"), /could not be read/);
  assert.match(lineText(await drawPanelState("automation-edit-reach.operator"), "reach"), /May reach everyone's list, and 2 hosts of its own .*storybook\.js\.org Take off/);
  assert.match(said(await drawPanelState("run-asks-hosts.operator"), "p-chat"), /Hosts it asks to reach registry\.yarnpkg\.com \.files\.example\.com and every name under it 1 host it asked to reach left out: a part of it may be a secret\. Allow and answer/);
  assert.doesNotMatch(await drawPanelState("run-asks-hosts-read-only.operator"), /data-action="egress-answer"/);
});
