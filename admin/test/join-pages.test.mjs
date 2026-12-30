/** Issue #1762: Add a machine with one line, as its pages say it: who came, what it may use, how it compares, and what each reader is offered. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { CANNOT_WORDS } from "../src/join-lines.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { loadPageData, parsePageQuery } from "../src/console/pages.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { BUILD4, CAME, FLEET_DRAW, LINE, SENDS, drawFleetPage, drawJoin, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { parseDocument, runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";

const MIN = 60_000, HOUR = 60 * MIN, NOW = BUILD4.at + 40_000;
const main = (html) => /<main id="main"[^]*?<\/main>/.exec(html)[0].replace(/<div id="live-note"[^]*?(?=<section|<div class="wf-stack"|<div class="calm")/, "");
const textOf = (html) => html.replace(/<span class="sr"[^]*?<\/span>/g, " ").replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const panel = (html, id) => { const el = parseDocument(html).getElementById(id); assert.ok(el, id); return el; };
const then = (html) => textOf(panel(html, "p-whac-then").innerHTML);
const acts = (html) => [...parseDocument(html).querySelectorAll("form")].map((f) => f.getAttribute("data-action")).filter((a) => a?.startsWith("host-"));
const names = (html) => [...parseDocument(html).getElementById("main").querySelectorAll("[data-panel] button, [data-panel] a.btn")].map((b) => b.textContent.replace(/\s+/g, " ").trim());
/** That registry read did not reach the rows marked `notRead`. */
const PART = { fleetDegraded: "registry", registryReadInPart: true }, unread = (got) => { Object.assign(got.snap.queue, PART); return got; };
const build4 = (got) => got.snap.hostBudgets.find((h) => h.name === "build4");
const mini1 = (got) => got.snap.hostBudgets.find((h) => h.name === "mini1");

test("a machine has joined only by a row that was read and that signs in as the user of its line", async () => {
  assert.match(then(await drawJoin({ came: [BUILD4] }, CAME())), /^It came 13 cores, 28 GB, room for 4 jobs at once build4 has joined/);
  // The name of a machine that was here before, on another password: that row says nothing of the one that used the line.
  const other = then(await drawJoin({ opened: [{ ...BUILD4 }] }, CAME({ valkeyUser: "" })));
  assert.match(other, /^A line was used build4 has the settings It starts now/); assert.doesNotMatch(other, /has joined|cores|What may it use/);
  const old = then(await drawJoin({ came: [BUILD4] }, unread(CAME({ notRead: true }))));
  assert.match(old, /build4 used a line Whether it is here is not known: its row could not be read just now/); assert.doesNotMatch(old, /has joined/);
  assert.match(then(await drawJoin({ came: [BUILD4] }, { snap: fleetSnapshot({ hostBudgets: [], queue: { fleetDegraded: "registry" } }) })), /is not known/);
});

test("one that does not report is told by how long it has the settings, and one that came by its log", async () => {
  const said = async (at, key = "opened") => then(await drawJoin({ [key]: [{ user: "machine-00000004", name: "build9", at, line: at - MIN }] }));
  assert.match(await said(NOW - 5 * MIN + 1), /has the settings It starts now/);
  assert.match(await said(NOW - 5 * MIN), /build9 does not report It has the settings since .*The last line in its window says what is missing/);
  assert.match(await said(NOW - 5 * MIN, "came"), /build9 has joined It does not report now/);
});

test("a machine is compared with rows that were read alone, by its clock, triggers file, release, projects and limits", async () => {
  const said = async (over = {}, change = () => {}) => { const got = CAME(over); change(got); return then(await drawJoin({ came: [BUILD4] }, got)); };
  assert.match(await said(), /It has the same release, clock, files and limits as mini1\./);
  for (const [over, words, schedules] of [[{ tz: "Europe/Amsterdam" }, "clock", true], [{ fpCron: "z".repeat(16) }, "triggers file", true], [{ version: "4.3.0" }, "release", false], [{ fpProjects: "z".repeat(16) }, "projects", false], [{ fpUsd: "z".repeat(16) }, "limits", false], [{ tz: "Asia/Tokyo", version: "4.3.0", fpUsd: "z".repeat(16) }, "clock, release and limits", true]]) {
    const text = await said(over);
    assert.ok(text.includes(`Not the same as the others: its ${words}.`), text);
    assert.equal(text.includes("No schedule changes until it is."), schedules, words);
  }
  for (const key of ["tz", "fpCron", "version", "fpProjects", "fpUsd"]) for (const which of [build4, mini1]) assert.doesNotMatch(await said({}, (got) => { which(got)[key] = null; }), /the same (?:as|release)/i, `${key} was not said`);
  // The only other row is as last seen: nothing to compare with. Beside one that was read, it is left out and the page says so.
  const seen = (got) => { Object.assign(mini1(got), { notRead: true, fpUsd: "z".repeat(16) }); unread(got); };
  assert.doesNotMatch(await said({}, seen), /the same (?:as|release)/i);
  const part = await said({}, (got) => { seen(got); got.snap.hostBudgets.push(machineRow({ name: "mini7", jobs: [], sandboxes: [] })); });
  assert.match(part, /the same release, clock, files and limits as the machines that could be read\./);
});

test("what a machine has is not offered again, and work without a model is said only until it has one", async () => {
  const use = async (over = {}, j = {}, change = () => {}) => { const got = CAME(over); change(got); return drawJoin({ came: [BUILD4], sendable: SENDS, ...j }, got); };
  const first = await use();
  assert.equal(acts(first).filter((a) => a === "host-key-send").length, SENDS.length);
  assert.match(then(first), /Until it has one, it takes only work that needs no model/);
  const key = await use({ credProviders: ["openrouter"] });
  assert.equal(acts(key).filter((a) => a === "host-key-send").length, SENDS.length - 1); assert.match(then(key), /The OpenRouter key.*It has it/); assert.doesNotMatch(then(key), /Until it has one/);
  // A git account that was sent: no row says it, so this console remembers.
  const sent = await use({}, { sent: { build4: ["forge:gitlab"], mini1: ["provider:openrouter"] } });
  assert.deepEqual([...parseDocument(sent).querySelectorAll('form[data-action="host-key-send"] input[name="id"]')].map((i) => i.getAttribute("value")), ["provider:openrouter"]);
  const login = await use({}, {}, (got) => { const at = { provider: "anthropic", ownerHost: "build4" }, was = got.snap.subscriptionAuth; Object.assign(was, { connections: [{ ...was.connections[0], ownerHost: "build4" }], hosts: { build4: { bound: { anthropic: { id: "claude-team", ownerHost: "build4" } }, logins: { "claude-team": at } } } }); });
  assert.match(then(login), /It has it/); assert.doesNotMatch(then(login), /Until it has one/);
});

test("nothing that could not be read is said to be none", async () => {
  const html = await FLEET_DRAW["host-add-came-part.operator"](), text = then(html);
  assert.match(text, /Some logins and keys could not be read just now/);
  assert.doesNotMatch(text, /no login or key here|Until it has one/);
  assert.match(html, /Not live/);
  const got = CAME(); got.snap.subscriptionAuth = { state: "ready", partial: false, connections: [] };
  assert.match(then(await drawJoin({ came: [BUILD4] }, got)), /This fleet has no login or key here to share/);
  got.snap.subscriptionAuth = { state: "ready", partial: true, connections: [] };
  const part = then(await drawJoin({ came: [BUILD4] }, got)); assert.match(part, /Some logins could not be read just now/); assert.doesNotMatch(part, /no login or key here/);
  // The live rule, by itself: what a page of one line speaks of, and never another machine's row.
  const at = (joinLines, snapshot, over = {}) => dataUnread({ page: "host-add", joinLines, snapshot, ...over });
  const cut = { hostBudgets: [{ name: "m1", staleMs: 0 }], queue: { ...PART, unreadHosts: [{ name: "m2" }] } };
  assert.equal(at({ cannot: null, came: [{ name: "m1" }] }, cut), false);
  assert.equal(at({ cannot: null, came: [{ name: "m2" }] }, cut), true);
  assert.equal(at({ cannot: "list-unread" }, {}), true); assert.equal(at({ cannot: "read-only" }, {}), false);
  assert.equal(at({ cannot: null, sendUnread: true }, {}), false, "nobody came, so the page asks for no key");
});

test("each machine that joined can be asked what it may use, on a later day too, and none is offered its own keys", async () => {
  const two = await drawJoin({ came: [BUILD4, { user: "machine-00000005", name: "mini1", at: NOW - HOUR, line: NOW - 2 * HOUR }], sendable: SENDS }, (() => { const got = CAME(); mini1(got).valkeyUser = "machine-00000005"; return got; })());
  assert.match(two, /href="\/fleet\/add\?for=mini1"/);
  const later = await drawJoin({ sendable: SENDS }, { q: { for: "build4" }, ...CAME() });
  assert.match(then(later), /^What may build4 use\?/); assert.equal(acts(later).filter((a) => a === "host-key-send").length, SENDS.length);
  assert.deepEqual(acts(later).filter((a) => a !== "host-key-send" && a !== "host-auth-add"), [], "nothing else is asked there");
  const self = await drawJoin({ sendable: SENDS }, { q: { for: "mini1" }, ...CAME() });
  assert.ok(!acts(self).includes("host-key-send"), "this machine sends itself nothing");
  assert.match(then(await drawJoin({}, { q: { for: "gone" }, ...CAME() })), /No machine of this name runs now/);
  assert.match(then(await drawJoin({}, { q: { for: "build4" }, ...unread(CAME({ notRead: true })) })), /could not be read just now/);
  const settings = await FLEET_DRAW["host-settings-own.operator"]();
  assert.match(settings, /href="\/fleet\/add\?for=mini1"/);
  const own = (more) => drawFleetPage("host-settings", { snap: fleetSnapshot({ doctorSelf: "mini1", hostBudgets: [machineRow({ name: "mini1", valkeyUser: "machine-00000005" })] }), name: "mini1", joinLines: { cannot: null, words: null, own: {} }, ...more });
  assert.match(await own({}), /fleet\/add\?for=mini1/); assert.doesNotMatch(await own({ readOnly: true }), /fleet\/add\?for=/);
});

test("the newest that reports leads, four of the others stand open, and every button has a name of its own", async () => {
  const more = (n) => Array.from({ length: n }, (_, i) => ({ user: `machine-1000000${i}`, name: `m${i}`, at: NOW - (i + 2) * MIN, line: NOW - (i + 5) * MIN }));
  const html = await drawJoin({ opened: [{ user: "machine-00000004", name: "build9", at: NOW - 1000, line: NOW - MIN }], came: [BUILD4, ...more(6)] }, CAME());
  const el = panel(html, "p-whac-then"), text = textOf(el.innerHTML);
  assert.match(text, /^7 came 13 cores, 28 GB, room for 4 jobs at once build4 has joined/); assert.ok(text.indexOf("build9") < text.indexOf("m0") && text.indexOf("m0") < text.indexOf("m1"), text);
  assert.match(textOf(el.querySelector("details").innerHTML), /^3 more m3/);
  const said = names(html);
  assert.deepEqual(said.filter((name, i) => said.indexOf(name) !== i), [], "no two buttons say the same");
  // Of two that do not report the newest leads, whichever list has it.
  for (const [opened, came, first] of [["a", "b", 1], ["b", "a", 0]]) {
    const at = (name, ago) => [{ user: `machine-4000000${ago}`, name, at: NOW - ago * HOUR, line: NOW - ago * HOUR - MIN }];
    assert.match(textOf(panel(await drawJoin({ opened: at(opened, first ? 2 : 1), came: at(came, first ? 1 : 2) }), "p-whac-then").innerHTML), /^(?:It came|A line was used|\d came|\d lines were used) b /);
  }
  // Two machines of one name, and two lines of one minute.
  const twin = names(await drawJoin({ opened: [1, 2].map((n) => ({ user: `machine-2000000${n}`, name: null, at: NOW - n, line: NOW - MIN })), came: [1, 2].map((n) => ({ user: `machine-3000000${n}`, name: "ubuntu", at: NOW - n * MIN, line: NOW - n * MIN })) }, CAME()));
  assert.equal(twin.filter((name) => name.startsWith("Take it off")).length, 4); assert.deepEqual(twin.filter((name, i) => twin.indexOf(name) !== i), [], twin.join(" | "));
  // Several lines stand oldest first, so a new one comes under the one a person is about to copy.
  const lines = await FLEET_DRAW["host-add-lines.operator"](), codes = [...textOf(panel(lines, "p-whac-line").innerHTML).matchAll(/(Line \d), until|10\.0\.0\.5 (\S+)/g)].map((m) => m[1] ?? m[2]);
  assert.deepEqual(codes, ["Line 1", "HT4N-2RBW-8YCE", "Line 2", "Line 3", LINE().code]);
  const all = names(lines); assert.deepEqual(all.filter((name, i) => all.indexOf(name) !== i), []);
});

test("help comes once any line waits for five minutes, and not before", async () => {
  const stuck = async (...ages) => textOf(panel(await drawJoin({ waiting: ages.map((age, i) => LINE({ user: `machine-0000000${i}`, at: NOW - age, until: NOW - age + HOUR })) }), "p-whac-stuck").innerHTML) !== "";
  assert.deepEqual([await stuck(5 * MIN - 1), await stuck(5 * MIN), await stuck(0, 5 * MIN)], [false, true, true]);
});

test("a read-only console, one that cannot make a line, and a release nobody knows offer none", async () => {
  const made = ["host-join-line", "host-join-drop", "host-key-send", "host-auth-add", "host-join-listen"], drawn = async (j, more) => acts(await drawJoin(j, more)).filter((a) => made.includes(a));
  assert.deepEqual(await drawn({ cannot: "read-only", words: CANNOT_WORDS["read-only"], came: [BUILD4], waiting: [LINE()], sendable: SENDS }, { readOnly: true, ...CAME() }), []);
  assert.deepEqual(await drawn({}, { consoleVersion: null }), []);
  assert.match(textOf(main(await drawJoin({}, { consoleVersion: "not-a-release" }))), /Which release this console runs is not known/);
  assert.deepEqual(await drawn({}, {}), ["host-join-line"]);
  // Its deployment was not read: no line is made there, and one that waits can still be taken back.
  assert.deepEqual(await drawn({ waiting: [LINE()] }, { over: { snapshot: async () => { throw new Error("no"); } } }), ["host-join-drop"]);
});

test("the page a person meets first asks one thing in at most eighty words, with one filled button", async () => {
  for (const state of ["host-add-let", "host-add-make", "host-add", "host-add-undone"]) {
    const html = await FLEET_DRAW[`${state}.operator`](), words = [...parseDocument(html).getElementById("main").querySelectorAll("[data-panel]")].map((el) => textOf(el.innerHTML.replace(/<details[^]*?<\/details>/g, " "))).join(" ").split(" ").filter(Boolean);
    assert.ok(words.length <= 80, `${state}: ${words.length} words`);
    assert.equal((main(html).match(/btn--primary/g) ?? []).length, 1, state);
  }
});

test("only a person who may change the fleet has the lines or the passwords read for them", async () => {
  const asked = [], deps = { now: () => NOW, fleet: { snapshot: async () => ({ hostBudgets: [] }), parkedCount: async () => 0 }, fleetChanges: { valkey: () => ({}) }, joinLines: { words: {}, view: async () => { asked.push("view"); return {}; }, machines: async () => { asked.push("machines"); return {}; } } };
  for (const who of [{ role: "viewer" }, { role: "agent" }, { role: "operator", chat: true }]) { await loadPageData("host-settings", { name: "mini1" }, deps, who); await loadPageData("host-add", {}, deps, who); }
  assert.deepEqual(asked, []);
  await loadPageData("host-settings", { name: "mini1" }, deps, { role: "operator" }); await loadPageData("host-add", {}, deps, { role: "operator" });
  assert.deepEqual(asked, ["machines", "view"]);
  // By hand asks for no line, so it reads none.
  await loadPageData("host-add", { by: "hand" }, deps, { role: "operator" });
  assert.equal(asked.length, 2);
});

test("the shared password can end once every other machine has one of its own, and one is taken off only where the list knows it", async () => {
  const settings = (users, own, name = "build3", more = {}) => drawFleetPage("host-settings", { name, machine: { self: "build3" }, setupGranted: true, snap: fleetSnapshot({ doctorSelf: "build3", hostBudgets: Object.entries(users).map(([n, valkeyUser]) => machineRow({ name: n, valkeyUser })) }), joinLines: { cannot: null, words: null, own }, ...more });
  const ends = /shared password can end/;
  assert.match(await settings({ build3: "", mini1: "machine-00000001", mini2: "machine-00000002" }, {}), ends);
  assert.doesNotMatch(await settings({ build3: "", mini1: "machine-00000001", mini2: "" }, {}), ends);
  assert.doesNotMatch(await settings({ build3: "", mini1: "machine-00000001", mini2: undefined }, {}), ends, "one that does not say");
  assert.ok(acts(await settings({ build3: "", mini1: "machine-00000001" }, { mini1: "machine-00000001" }, "mini1")).includes("host-join-drop"));
  assert.ok(!acts(await settings({ build3: "", mini1: "machine-00000001" }, {}, "mini1")).includes("host-join-drop"), "its user is not on the list");
  assert.ok(!acts(await settings({ build3: "", mini1: "machine-00000001" }, { mini1: "machine-00000002" }, "mini1")).includes("host-join-drop"), "the list knows another");
});

test("by takes hand alone and for takes a machine's name", () => {
  const parse = (q) => parsePageQuery("host-add", new URLSearchParams(q));
  assert.deepEqual(parse({ by: "hand" }).query, { by: "hand" }); assert.deepEqual(parse({ for: "build4" }).query, { for: "build4" });
  for (const q of [{ by: "line" }, { for: "<b>" }, { for: "a b" }, { name: "a/b" }]) assert.ok(parse(q).refusal, JSON.stringify(q));
  assert.equal(hrefOf("host-add", { for: "build4" }), "/fleet/add?for=build4");
});

test("an old address of the steps opens them with the machine's name it had", async () => {
  const html = await FLEET_DRAW["host-add.operator"]();
  for (const [from, to] of [["/fleet/add?name=build9#p-wha-install", "/fleet/add?by=hand&name=build9#p-whac-s2"], ["/fleet/add#p-wha-install", "/fleet/add?by=hand#p-whac-s2"], ["/fleet/add?by=hand&name=build9#p-wha-wait", "/fleet/add?by=hand&name=build9#p-whac-s3"]]) {
    const w = runConsoleScript(CONSOLE_SCRIPT, html, { url: from });
    assert.deepEqual(w.location.replaced, [to], from);
  }
});

test("a machine that is off or renamed, a join that undid itself and an odd name are said as they are", async () => {
  const off = { user: "machine-00000005", name: "build9", at: NOW - HOUR, line: NOW - 2 * HOUR }, listed = then(await drawJoin({ came: [BUILD4, off] }, CAME()));
  assert.match(listed, /build9 ?joined, and does not report now; line used/); assert.doesNotMatch(listed, /build9 ?has joined/);
  assert.match(then(await drawJoin({ came: [BUILD4] }, CAME({ name: "build-new" }))), /^It came 13 cores, 28 GB, room for 4 jobs at once build-new has joined/, "by its user, and by the name it has now");
  // A registry read in part that names it as unread: whether it is here is not known.
  const part = (hosts) => { const got = CAME(); got.snap.hostBudgets = got.snap.hostBudgets.filter((h) => h.name !== "build4"); Object.assign(got.snap.queue, PART, { unreadHosts: hosts.map((name) => ({ name })) }); return got; };
  assert.match(then(await drawJoin({ came: [BUILD4] }, part(["build4"]))), /Whether it is here is not known/); assert.match(then(await drawJoin({ came: [BUILD4] }, part(["other"]))), /It does not report now/);
  for (const waiting of [[], [LINE()], [LINE(), LINE({ user: "machine-00000002" })]]) assert.match(textOf(panel(await drawJoin({ undone: NOW - HOUR, waiting }), "p-whac-line").innerHTML), /did not get to the end, and took everything away again/, `${waiting.length} lines wait`);
  // Where this console can end no password, no button says it does.
  assert.ok(!acts(await drawJoin({ cannot: "no-grant", words: CANNOT_WORDS["no-grant"], came: [BUILD4] }, CAME())).includes("host-join-drop"));
  const two = await drawJoin({ address: null, addresses: ["10.0.0.5", "fd00::5"] }, { changes: {} });
  assert.ok(!two.includes("fd00::5"), "an address the line cannot hold is not offered");
});

test("what a machine has of its own is named, and this machine is not told that it has nothing", async () => {
  const asked = async (name, over, j = {}) => { const got = CAME(name === "build4" ? over : {}); if (name === "mini1") Object.assign(mini1(got), over); got.snap.subscriptionAuth = { state: "ready", partial: false, connections: [] }; return then(await drawJoin(j, { q: { for: name }, ...got })); };
  assert.match(await asked("build4", { credProviders: ["anthropic"] }), /Anthropic \/ Claude API set up on the machine itself It has it/);
  // A plan it is signed in to is no key: it is said once, as the login, and the key can still be sent.
  const plan = CAME({ credProviders: ["anthropic"] }), was = plan.snap.subscriptionAuth, one = { provider: "anthropic", ownerHost: "build4" };
  Object.assign(was, { connections: [{ ...was.connections[0], ownerHost: "build4" }], hosts: { build4: { bound: { anthropic: { id: "claude-team", ownerHost: "build4" } }, logins: { "claude-team": one } } } });
  const signed = await drawJoin({ sendable: [{ id: "provider:anthropic", kind: "provider", name: "anthropic" }] }, { q: { for: "build4" }, ...plan });
  assert.equal(then(signed).match(/It has it/g).length, 1, then(signed)); assert.ok(acts(signed).includes("host-key-send"));
  assert.doesNotMatch(then(await drawJoin({ sendable: [] }, { q: { for: "build4" }, ...plan })), /on the machine itself/);
  // The same plan on another machine, or one it has still to sign in to here, answers for no key of this one.
  const there = CAME({ credProviders: ["anthropic"] }); assert.match(then(await drawJoin({ sendable: [] }, { q: { for: "build4" }, ...there })), /set up on the machine itself/);
  was.connections[0].state = "reauth-required"; assert.match(then(await drawJoin({ sendable: [] }, { q: { for: "build4" }, ...plan })), /set up on the machine itself/);
  const self = await asked("mini1", { credProviders: ["openrouter"] }, { sendable: SENDS });
  assert.match(self, /OpenRouter set up on the machine itself It has it/); assert.doesNotMatch(self, /no login or key/);
  assert.match(await asked("mini1", { credProviders: [] }, { sendable: [] }), /mini1 has no login or key yet/);
});

test("the question on a later day is Not live where its machine, the logins or the keys were not read", () => {
  const at = (over, snapshot = {}, joinLines = { cannot: null }) => dataUnread({ page: "host-add", hostName: "m2", joinLines, snapshot, ...over });
  const cut = { hostBudgets: [{ name: "m1", staleMs: 0 }], queue: { ...PART, unreadHosts: [{ name: "m2" }] } };
  assert.equal(at({}, cut), true); assert.equal(at({ hostName: "m1" }, cut), false);
  assert.equal(at({}, {}, { cannot: null, sendUnread: true }), true); assert.equal(at({}, { subscriptionAuth: { state: "partial", partial: true, missing: true } }), true); assert.equal(at({}), false);
  // A fleet whose machines publish no logins is one without logins, and not one that was not read.
  assert.equal(at({}, { subscriptionAuth: { state: "ready", partial: true, missing: false, silent: ["m2"] } }), false);
});

test("the page's own read says whose question it is, and that the keys were not read where the queue does not answer", async () => {
  const deps = (view) => ({ now: () => NOW, deadline: { ms: 60, timers: { setTimeout: (f, ms) => [setTimeout(f, ms)], clearTimeout: ([t]) => clearTimeout(t) } }, fleet: { snapshot: async () => ({ hostBudgets: [] }), parkedCount: async () => 0 }, fleetChanges: { valkey: () => ({}) }, joinLines: { words: { "valkey-unread": "x" }, view, machines: async () => ({}) } });
  const load = (q, view = async () => ({ cannot: null })) => loadPageData("host-add", q, deps(view), { role: "operator" });
  assert.equal((await load({ for: "build4" })).hostName, "build4"); assert.equal((await load({ for: "build4", by: "hand" })).hostName, undefined); assert.equal((await load({})).hostName, undefined);
  const cut = await load({ for: "build4" }, () => new Promise(() => {}));
  assert.deepEqual([cut.joinLines.cannot, cut.joinLines.sendUnread], ["valkey-unread", true]);
});

test("a name as long as one can be makes no button wider, and five lines fold", async () => {
  const name = "n".repeat(64), html = await drawJoin({ sendable: SENDS }, { q: { for: name }, ...CAME({ name }) });
  assert.match(then(html), /Sign in there/); assert.doesNotMatch(then(html), /Sign in for/);
  const five = Array.from({ length: 5 }, (_, i) => LINE({ user: `machine-0000001${i}`, at: NOW - i * MIN })), el = panel(await drawJoin({ waiting: five }), "p-whac-line");
  assert.ok(!acts(await drawJoin({ waiting: five.map((l) => ({ ...l, at: NOW - 6 * MIN })) })).includes("host-join-line"), "five wait, and no more can"); assert.match(textOf(el.innerHTML), /No more can wait: take one back/);
  assert.ok(acts(await drawJoin({ waiting: five.slice(1) })).includes("host-join-line"));
  assert.deepEqual([...el.querySelectorAll("details")].map((d) => [d.getAttribute("data-keep"), d.hasAttribute("open")]), five.map((l, i) => [l.user, i === 0]).reverse());
});

test("who does not see the page hears that a machine came, and nothing when it opens", () => trapGlobalFetch(async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await FLEET_DRAW["host-add.operator"](), { url: "/fleet/add" }), place = () => w.document.getElementById("live-tell");
  assert.equal(place().getAttribute("role"), "status"); assert.equal(place().textContent, "");
  assert.equal(place().closest?.("[data-panel]") ?? null, null, "outside every part that is drawn again");
  const came = parseDocument(await FLEET_DRAW["host-add-came.operator"]());
  w.streams[0].emit("panel", { id: "p-whac-line", html: came.getElementById("p-whac-line").innerHTML });
  assert.equal(place().textContent, "build4 has joined.");
  // One look that did not read its row, and then again: it is not told twice.
  place().textContent = "";
  for (const got of [unread(CAME({ notRead: true })), CAME()]) w.streams[0].emit("panel", { id: "p-whac-line", html: parseDocument(await drawJoin({ came: [BUILD4] }, got)).getElementById("p-whac-line").innerHTML });
  assert.equal(place().textContent, "");
  // Only what is new is read, however many stand there; one that left and one that joined again are new.
  const show = async (j, got = CAME()) => { place().textContent = ""; w.streams[0].emit("panel", { id: "p-whac-line", html: parseDocument(await drawJoin(j, got)).getElementById("p-whac-line").innerHTML }); return place().textContent; };
  const nine = { user: "machine-00000009", name: "build9", at: NOW - 1000, line: NOW - MIN };
  assert.equal(await show({ came: [BUILD4], opened: [nine] }), "build9 has the settings, and starts now.");
  assert.equal(await show({ came: [BUILD4], opened: [nine], undone: NOW - HOUR }), "A machine that used a line took everything away again.");
  assert.equal(await show({ came: [BUILD4], opened: [nine], undone: NOW - HOUR }), "");
  assert.equal(await show({ came: [BUILD4], opened: [nine], undone: NOW - MIN }), "A machine that used a line took everything away again.", "a second one");
  assert.equal(await show({ came: [{ ...BUILD4, user: "machine-00000010" }] }, CAME({ valkeyUser: "machine-00000010" })), "build4 has joined.", "the same name by a new line");
  // Opened on a machine that is here already: nothing is new, also after the next look.
  const later = runConsoleScript(CONSOLE_SCRIPT, await FLEET_DRAW["host-add-came.operator"](), { url: "/fleet/add" });
  later.streams[0].emit("panel", { id: "p-whac-line", html: came.getElementById("p-whac-line").innerHTML });
  assert.equal(later.document.getElementById("live-tell").textContent, "");
  // Opened while the queue did not answer, at the question before the first line, or with its row not read: who was there then is no news later.
  const id = "p-whac-line";
  for (const html of [await drawJoin({ cannot: "valkey-unread", words: CANNOT_WORDS["valkey-unread"] }), await FLEET_DRAW["host-add-let.operator"](), await drawJoin({ came: [BUILD4] }, unread(CAME({ notRead: true })))]) {
    const late = runConsoleScript(CONSOLE_SCRIPT, html, { url: "/fleet/add" });
    late.streams[0].emit("panel", { id, html: came.getElementById(id).innerHTML });
    assert.equal(late.document.getElementById("live-tell").textContent, "");
    late.streams[0].emit("panel", { id, html: parseDocument(await drawJoin({ came: [BUILD4], opened: [nine] }, CAME())).getElementById(id).innerHTML });
    assert.equal(late.document.getElementById("live-tell").textContent, "build9 has the settings, and starts now.");
  }
}));

test("by hand stays under 330 words with a name typed, wherever Valkey is", async () => {
  for (const state of ["step", "elsewhere", "joined"]) {
    const html = await FLEET_DRAW[`host-add-${state}.operator`](), words = [...parseDocument(html).getElementById("main").querySelectorAll("[data-panel]")].map((el) => textOf(el.innerHTML)).join(" ").split(" ").filter(Boolean);
    assert.ok(words.length <= 330, `${state}: ${words.length} words`);
  }
});
