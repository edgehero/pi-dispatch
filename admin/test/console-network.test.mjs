// Fleet > Network and the parts of it other pages draw (issue #1416, the WorkNetworkCalm card): what each state says, that nothing is said that is
// not known, and that a host is an operator's to read, on no address and in nobody else's page or document. `network-wired.test.mjs` runs it over a real store.
import { test } from "node:test";
import assert from "node:assert/strict";
import { agentReadProjection } from "../src/agent-read.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { lineOf } from "./helpers/edit-lines.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { NETWORK_DRAW, NETWORK_EVERYONE, NETWORK_PROJECTS, NETWORK_ROWS, drawNetwork, networkReads } from "./helpers/network-goldens.mjs";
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
  assert.match(said(await NETWORK_DRAW["network-refused.operator"](), "p-wnc-all"), /files\.example\.com on no list gone, which is no longer there/);
});

test("Allow and Block are offered only where a list can do it, for whom it can, and say since when the host is refused", async () => {
  const page = String(await NETWORK_DRAW["network-refused.operator"]());
  const doc = cardDocument(page), table = String(doc.within(doc.byId.get("p-wnc-all")));
  const row = (host) => table.split("<tr").find((r) => r.includes(`>${host}</span>`));
  const levels = (host, change) => [...row(host).matchAll(new RegExp(`data-action="egress-${change}"[^]*?name="level" value="(\\w+)"`, "g"))].map(([, level]) => level);
  assert.deepEqual([levels("registry.yarnpkg.com", "allow"), levels("registry.yarnpkg.com", "block")], [["automation", "project", "everyone"], ["project", "everyone"]]);
  // No automation, one that is gone, a part taken out, on a blocklist, on a list by now, another port.
  assert.deepEqual(levels("pypi.org", "allow"), ["project", "everyone"]);
  assert.deepEqual(levels("files.example.com", "allow"), ["everyone"]);
  for (const host of ["[redacted].webhook.site", "hooks.slack.com", "gist.github.com"]) assert.deepEqual([levels(host, "allow"), levels(host, "block")], [[], []], host);
  for (const host of ["cdn.jsdelivr.net", "db.example.com", "unpkg.com"]) assert.deepEqual(levels(host, "allow"), [], host);
  assert.match(cardText(row("registry.yarnpkg.com")), /3m ago first 1d 16h ago/);
  assert.doesNotMatch(String(await NETWORK_DRAW["network-readonly.operator"]()), /data-action="egress-/, "a console that takes no change offers none");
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
