import assert from "node:assert/strict";
import { chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FLEET_CARD_SNAPSHOT } from "./helpers/fleet-goldens.mjs";
import { test } from "node:test";
import { HOSTS_UNREAD, SANDBOX_DRAW, SANDBOX_HOSTS_FIXTURE, sandboxFixture } from "./helpers/sandbox-goldens.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { assertClean } from "./helpers/console-pages-harness.mjs";
import { buildSandboxOpenUrl, parseSandboxOpenUrl } from "@edgehero/pi-dispatch/opener-protocol";
import { readSandboxHosts, sandboxCommand } from "@edgehero/pi-dispatch/sandbox-hosts";
import { outLink } from "../src/console/kit.mjs";
import { PAGES, dataQueryOf, loadPageData, pageQueryString, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { SANDBOX_PANELS, sandboxOpen } from "../src/console/panels/sandboxes.mjs";
import { PAGE_CSS, SHELL_CSS } from "../src/console/page-css.mjs";
import { PORT_WORDS, sandboxPort } from "../src/sandbox-port.mjs";
import { chromeLaunchArgs } from "../../.github/scripts/console-width-check.mjs";
import { sandboxBrowserLink, sandboxDriverText } from "../src/console/sandbox-links.mjs";
import { RUN_FILE_UNREADABLE, RUN_MIRROR_UNREAD, readRunById } from "../src/read-model.mjs";
import { LOADED_SAMPLES } from "./helpers/loaded-samples.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

test("both console browser checks keep the local Chrome sandbox and use the established CI startup flags without bypassing document security", () => {
  assert.deepEqual(chromeLaunchArgs(), ["--use-mock-keychain"]);
  assert.deepEqual(chromeLaunchArgs({ sandbox: true }), ["--use-mock-keychain"]);
  assert.deepEqual(chromeLaunchArgs({ sandbox: false }), ["--use-mock-keychain", "--no-sandbox"]);
  for (const sandbox of [true, false]) assert.equal(chromeLaunchArgs({ sandbox }).some((arg) => /disable-web-security|disable-features.*ContentSecurityPolicy|bypass.*csp/i.test(arg)), false);
});

test("the screen's Open and Attach links carry the exact host/id/verb; copied commands use that host's saved deployment", async () => {
  const markup = await SANDBOX_DRAW["sandboxes-populated.operator"]();
  const links = [...markup.matchAll(/href="(pi-dispatch-open:[^"]+)"/g)].map((m) => parseSandboxOpenUrl(m[1].replaceAll("&amp;", "&")));
  assert.ok(!links.some((l) => l.verb === "open" && l.id === "gh-9575"), "a workspace a shell stands on is attached to: a second one is refused");
  assert.ok(links.every((l) => l.publish === undefined), "no link carries a port nobody typed");
  assert.ok(links.some((l) => l.verb === "attach" && l.id === "gh-9575" && l.host === "mini1"));
  assert.ok(links.some((l) => l.id === "gh-ebd7" && l.host === "build3"));
  const cmd = sandboxCommand(SANDBOX_HOSTS_FIXTURE, { verb: "open", id: "gh-ebd7", host: "build3" });
  assert.equal(cmd.argv[3], "pdjob@build3");
  assert.match(cmd.argv[4], /--deployment.*\/home\/pdjob\/pi.*--expected-host.*build3/);
  assert.match(markup, /pdjob@build3/);
  assert.doesNotMatch(markup, /how idle|idle since/);
  const commandLines = [...markup.matchAll(/<code>([\s\S]*?)<\/code>/g)].map((m) => m[1].replace(/<[^>]+>/g, ""));
  assert.ok(commandLines.includes("pi-dispatch sandbox --new acme/web --ref HEAD --as 2"), "copied --as is the selected zero-based index (trigger row 3)");
});

test("opener exception is narrow, canonical and only an anchor; hostile variants still fail both kit and page guard", async () => {
  const base = await SANDBOX_DRAW["sandboxes-populated.operator"]();
  assertClean("sandboxes.operator", base);
  for (const uri of ["pi-dispatch-open://exec/id?host=mini1", "pi-dispatch-open://open/..%2Fbad?host=mini1", "pi-dispatch-open://open/id?host=bad%3Bcmd", "pi-dispatch-open://open/id?host=mini1&command=sh", "javascript:alert(1)"]) {
    assert.throws(() => outLink({ href: uri, label: "open" }));
    assert.throws(() => assertClean("sandboxes.operator", base.replace(/pi-dispatch-open:[^"]+/, uri)));
  }
  const valid = buildSandboxOpenUrl({ verb: "open", id: "gh-9575", host: "mini1" });
  assert.throws(() => assertClean("sandboxes.operator", base.replace("</main>", `<img src="${valid}" alt=""></main>`)));
  assert.throws(() => assertClean("sandboxes.operator", base.replace("</main>", "<p>/home/private/outside-command</p></main>")));
  assert.throws(() => assertClean("sandboxes.viewer", base));
});

test("read-only operators keep terminal commands, but no server write forms; viewers cannot read any workspace state", async () => {
  const readonly = await SANDBOX_DRAW["sandboxes-readonly.operator"]();
  assert.doesNotMatch(readonly, /data-action=/); assert.match(readonly, /pi-dispatch-open:/);
  const viewer = await SANDBOX_DRAW["sandboxes-denied.viewer"]();
  for (const secret of ["gh-9575", "pi-dispatch-open:", "sandbox-hosts.json", "ops@mini1", "nodePath", "nonce"]) assert.equal(viewer.includes(secret), false, secret);
});

test("the page of one sandbox has the shell that is open on it in sight: Attach, the browser's route and End, and never another one's (issue #1713)", async () => {
  // The parts behind a line are hidden until the address names one, so what stands before them is what a person sees.
  const inSight = (page) => page.split('<div class="rg-part">')[0];
  const seen = inSight(await SANDBOX_DRAW["sandboxes-browser-enabled.operator"]()), open = panelOf(seen, "p-wsbc-open");
  assert.match(open, /pi-dispatch-open:/); assert.match(open, /href="\/sandbox\/gateway\/launch\?host=mini1&amp;id=gh-9575"/); assert.match(open, /data-action="sandbox-end"/);
  assert.match(inSight(await SANDBOX_DRAW["sandboxes-driven.operator"]()), /sandbox-watch/);
  // The fixture's one shell is gh-9575's: a page of another sandbox says nothing of it, and draws no empty card.
  const other = inSight(await SANDBOX_DRAW["sandboxes-port.operator"]());
  assert.equal(panelOf(other, "p-wsbc-open"), ""); assert.doesNotMatch(other, /sandbox-end|sandbox\/gateway\/launch/);
});

test("on the page of one sandbox a list of shells that was not read whole is never no shell (issue #1713)", () => {
  const draw = (change, query = { id: "gh-9575", host: "mini1" }) => { const data = sandboxFixture(NOW); data.sessions = []; data.notices = []; Object.assign(data, change); return String(sandboxOpen({ role: "operator", now: NOW, query, data: { sandboxes: data, browserGateways: { enabledHosts: [], sessions: [] } } }) ?? ""); };
  assert.equal(draw({}), "", "read whole and none open: no card");
  for (const change of [{ sessionsUnavailable: true }, { sessionsMore: 40 }, { sessionsUnreadable: 2 }, { noticesUnavailable: true, noticesUnread: true }]) for (const query of [undefined, { id: "gh-9575" }]) {
    const card = draw(change, query);
    assert.match(card, /could not be read|not whole|not known in full/, JSON.stringify(change)); assert.match(card, /href="#p-wsbc-now"/);
  }
  // Another sandbox's shell is open: the sentence is of this one, and the shell of the same id on another machine is not its own.
  const elsewhere = sandboxFixture(NOW).sessions; assert.equal(elsewhere[0].host, "mini1");
  assert.equal(draw({ sessions: elsewhere }, { id: elsewhere[0].id, host: "build3" }), "");
  assert.match(draw({ sessions: elsewhere }), /sandbox-end|Attach/);
  assert.match(draw({ sessions: elsewhere, noticesUnavailable: true, noticesUnread: true }, { id: "gh-ebd7", host: "build3" }), /No shell is open on it\./);
  const cut = draw({ sessions: elsewhere, sessionsMore: 3 }, { id: "gh-ebd7", host: "build3" });
  assert.match(cut, /Whether a shell is open on it is not known\./); assert.doesNotMatch(cut, /No shell|No readable shell/);
});

test("browser attachment is offered only for the exact live incarnation on an enrolled host; native routes remain", async () => {
  const filled = await SANDBOX_DRAW["sandboxes-browser-enabled.operator"]();
  const document = filled.split('id="p-wsbc-now" data-panel>')[1].split('</section>')[0];
  assert.match(document, /href="\/sandbox\/gateway\/launch\?host=mini1&amp;id=gh-9575"/);
  assert.match(document, /Open in browser/); assert.match(document, /pi-dispatch-open:/); assert.match(document, /<details class="fallback"><summary>[^]*?Or on the host<\/summary>/, "the command folded below Open in Terminal (issue #1293 PR 6)");
  for (const panel of ["p-wsbc-one", "p-wsbc-fresh", "p-wsbc-all", "p-wsbc-how"]) assert.doesNotMatch(filled.split(`id="${panel}" data-panel>`)[1].split('</section>')[0], /sandbox\/gateway\/launch/, `${panel}: unopened workspace has no browser attach`);
  for (const state of ["sandboxes-populated.operator", "sandboxes-browser-readonly.operator", "sandboxes-browser-unavailable.operator"]) assert.doesNotMatch(await SANDBOX_DRAW[state](), /href="\/sandbox\/gateway\/launch/);
  const shell = { host: "mini1", id: "gh-9575", containerId: "a".repeat(64), nonce: "b".repeat(32) };
  const view = { role: "operator", data: { browserGateways: { enabledHosts: ["mini1"], sessions: [shell] } } };
  assert.match(String(sandboxBrowserLink(view, shell)), /noopener noreferrer/);
  for (const changed of [{ ...shell, nonce: "c".repeat(32) }, { ...shell, containerId: "d".repeat(64) }, { ...shell, host: "build3" }]) assert.equal(sandboxBrowserLink(view, changed), null);
  assert.equal(sandboxBrowserLink({ ...view, role: "viewer" }, shell), null);
  assert.equal(sandboxBrowserLink({ ...view, role: "agent" }, shell), null);
  assert.equal(sandboxBrowserLink({ ...view, readOnly: true }, shell), null);
  // The device's own rule, in the shell's stylesheet: a phone has no opener. The browser's link carries both classes.
  assert.match(SHELL_CSS, /\.sandbox-opener\{display:none!important\}/);
  assert.match(String(sandboxBrowserLink(view, shell)), /class="[^"]*sandbox-opener/);
});

test("an enabled same-name driver offers both checked modes because names do not identify sign-ins", () => {
  const shell = { host: "mini1", id: "gh-9575", containerId: "a".repeat(64), nonce: "b".repeat(32) };
  const driver = { ...shell, by: "ops", watching: true, watchers: [] };
  const view = { role: "operator", name: "ops", data: { browserGateways: { enabledHosts: ["mini1"], sessions: [shell], drivers: [driver] } } };
  const ambiguous = String(sandboxBrowserLink(view, shell));
  assert.match(ambiguous, /data-sandbox-kind="drive"/); assert.match(ambiguous, /data-sandbox-kind="watch"/);
  assert.equal((ambiguous.match(/target="_blank"/g) ?? []).length, 2);
  assert.match(ambiguous, /kind=watch/); assert.doesNotMatch(ambiguous, /sessionKey|driverIntentId|connectionId|epoch/);
  const anotherName = String(sandboxBrowserLink({ ...view, name: "sam" }, shell));
  assert.match(anotherName, /data-sandbox-kind="watch"/); assert.doesNotMatch(anotherName, /data-sandbox-kind="drive"/);
  assert.equal(sandboxBrowserLink({ ...view, readOnly: true }, shell), null);
});

test("host-derived windows are shown dynamically, failed reads stay unknown, unsupported venues never offer a shell", async () => {
  const filled = await SANDBOX_DRAW["sandboxes-populated.operator"]();
  assert.match(filled, /<dt>Kept<\/dt><dd><span>for 24 hours, on mini1</);
  const stale = await SANDBOX_DRAW["sandboxes-stale.operator"]();
  assert.match(stale, /publication stale/); assert.match(stale, /128 more retained/); assert.match(stale, /Open shells could not be read/);
  assert.doesNotMatch(stale, /\d (?:open|shown)</, "no count of shells nobody could read");
  assert.match(stale, /<b>mini1<\/b>: publication unreadable\. What it keeps is not known\./); assert.match(stale, /<b>build3<\/b>: publication stale, 3h 0m old\./);
  const partial = await SANDBOX_DRAW["sandboxes-cleanup-notices.operator"]();
  assert.match(partial, /1 shown/); assert.match(partial, /incomplete/); assert.doesNotMatch(partial, />1 open</);
  const unsupported = await SANDBOX_DRAW["sandboxes-unsupported.operator"]();
  const run = unsupported.split('id="p-wsbc-one" data-panel>')[1].split('</section>')[0];
  assert.doesNotMatch(run, /pi-dispatch-open:/); assert.match(run, /no sandbox shell/); assert.doesNotMatch(run, /name="publish"|sandbox-pin/, "nor a port or a pin");
});

test("the console route table documents the sandbox path and its actual operator-only guard", () => {
  const docs = readFileSync(new URL("../../docs/console.md", import.meta.url), "utf8");
  const row = docs.split("\n").find((line) => line.startsWith(`| \`${PAGES.sandboxes.path}\` |`));
  assert.equal(PAGES.sandboxes.auth, "operator"); assert.ok(row); assert.match(row, /Operators only/);
});

test("What opens says a shell has no overlay first, and an unread record or publication reads as unknown, never as an error (#800)", async () => {
  const { LOADED_DRAW } = await import("./helpers/loaded-goldens.mjs");
  const run = await LOADED_DRAW["sandbox-loaded-run.operator"]();
  assert.ok(run.includes("No overlay is mounted, so pi started here loads only the workspace’s own .pi/."));
  assert.ok(run.indexOf("No overlay is mounted") < run.indexOf("itself also loaded pi-lint 1.4.2"));
  assert.match(run, /<a class="code" href="\/run\?id=gh-9575">gh-9575<\/a>/, "linked to the run");
  const unknown = await LOADED_DRAW["sandbox-loaded-unknown.operator"]();
  assert.ok(unknown.includes("On mini2"));
  assert.ok(unknown.includes("What a job of trigger 3 would load on this host is unknown: it has published no doctor run."));
  assert.ok(unknown.includes("pi 1.5.0 in the image."), "the host row still names its pi");
  const parsed = parsePageQuery("sandboxes", "id=gh-9575&host=mini1");
  const failing = { now: () => NOW, fleet: { parkedCount: async () => 1, runById: async () => { throw new Error("down"); } }, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => sandboxFixture() }, hostLoads: async () => { throw new Error("down"); } };
  const data = await loadPageData("sandboxes", parsed.query, failing, { role: "operator", readOnly: false });
  assert.equal(data.hostLoads, null);
  assert.equal(data.sandboxRun, null);
  const page = await renderPage("sandboxes", { data, query: parsed.query, session: { role: "operator", name: "ops" }, readOnly: false });
  assert.equal(page.status, 200);
  // A read that failed is unknown, and not the record's silence.
  assert.equal(data.sandboxRunUnread, true);
  assert.match(String(page.html), /What <a [^>]*>gh-9575<\/a> itself loaded could not be read\./);
  assert.ok(String(page.html).includes("would load on this host is unknown"));
  // A run that is not there is a record with nothing in it, and says so.
  const missing = await loadPageData("sandboxes", parsed.query, { ...failing, fleet: { parkedCount: async () => 1, runById: async () => ({ missing: true }) } }, { role: "operator", readOnly: false });
  assert.equal(missing.sandboxRunUnread, undefined);
  assert.match(String((await renderPage("sandboxes", { data: missing, query: parsed.query, session: { role: "operator", name: "ops" }, readOnly: false })).html), /What <a [^>]*>gh-9575<\/a> itself loaded is not recorded\./);
});

test("What opens says a record could not be read for each way the real reader says so, and not recorded only where both places were read (#800)", async () => {
  const parsed = parsePageQuery("sandboxes", "id=gh-9575&host=mini1");
  const line = async (runById) => {
    const deps = { now: () => NOW, fleet: { parkedCount: async () => 1, runById }, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => sandboxFixture() }, hostLoads: async () => null };
    const data = await loadPageData("sandboxes", parsed.query, deps, { role: "operator", readOnly: false });
    return { data, html: String((await renderPage("sandboxes", { data, query: parsed.query, session: { role: "operator", name: "ops" }, readOnly: false })).html) };
  };
  const unread = /What <a [^>]*>gh-9575<\/a> itself loaded could not be read\./;
  // `readRunById` never throws for these, so the reader's own answers are what this page must read. No client to ask the mirror: `unreadable`.
  const logsDir = tempDir("sandbox-run-");
  const real = await readRunById(null, { logsDir, jobId: "gh-9575" });
  assert.equal(real.unreadable, RUN_MIRROR_UNREAD, "the premise: this is what the reader answers");
  assert.match((await line(async (id) => readRunById(null, { logsDir, jobId: id }))).html, unread);
  // A file that is there and is not a record.
  writeFileSync(join(logsDir, "gh-9575.json"), "{ not a record");
  const fileAnswer = await readRunById({ get: async () => null }, { logsDir, jobId: "gh-9575" });
  assert.equal(fileAnswer.unreadable, RUN_FILE_UNREADABLE, "the premise: a file that is not a record");
  assert.match((await line(async () => fileAnswer)).html, unread);
  const invalid = await readRunById(null, { logsDir, jobId: "not a run id" });
  assert.ok(invalid.invalid, "the premise: an id outside the charset");
  assert.match((await line(async () => invalid)).html, unread);
  // Both places read and holding none.
  const missing = await line(async () => ({ missing: true }));
  assert.equal(missing.data.sandboxRunUnread, undefined);
  assert.match(missing.html, /What <a [^>]*>gh-9575<\/a> itself loaded is not recorded\./);
  // A record is a record.
  const found = await line(async () => ({ record: LOADED_SAMPLES.everything(), source: "local" }));
  assert.equal(found.data.sandboxRunUnread, undefined);
  assert.ok(found.html.includes("itself also loaded pi-lint 1.4.2"));
});

test("a sandbox's pi version is the host's only for the image that host booted on: a kept older image holds its own (#800)", async () => {
  const { HOST_LOADS, LOADED_SAMPLES } = await import("./helpers/loaded-samples.mjs");
  const { loaded: _gone, ...older } = LOADED_SAMPLES.everything();
  const parsed = parsePageQuery("sandboxes", "id=gh-9575&host=mini1");
  const pageWith = async (change, record = older) => {
    const report = sandboxFixture();
    change(report);
    const deps = { now: () => NOW, fleet: { parkedCount: async () => 1, runById: async () => ({ record }) }, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => report }, hostLoads: async () => HOST_LOADS };
    const data = await loadPageData("sandboxes", parsed.query, deps, { role: "operator", readOnly: false });
    return String((await renderPage("sandboxes", { data, query: parsed.query, session: { role: "operator", name: "ops" }, readOnly: false })).html);
  };
  const named = "pi 1.5.0 in the image. No overlay is mounted";
  const plain = "pi in the image, at a version this page cannot name. No overlay is mounted";
  // The kept workspace's image is the host's: its version is known, on the row and on the fresh line.
  const same = await pageWith(() => {});
  assert.ok(same.includes(`<dd>${named}`) || same.includes(named));
  assert.ok(!same.includes(plain));
  // A kept pi-job:4.0.0 from before an upgrade, with a record that does not say.
  const kept = await pageWith((report) => { report.hosts[0].rows[0].image = "pi-job:4.0.0"; });
  assert.ok(kept.includes(`${plain} so pi started here loads`.replace(" so pi started here loads", "")), "the row says it cannot name it");
  // A kept image with no record to name it, but a record that does names it from the record.
  const recorded = await pageWith((report) => { report.hosts[0].rows[0].image = "pi-job:4.0.0"; }, { ...LOADED_SAMPLES.everything(), loaded: { ...LOADED_SAMPLES.everything().loaded, pi: "1.4.0", imagePi: "1.4.0", image: "pi-job:4.0.0" } });
  assert.ok(recorded.includes("pi 1.4.0 in the image. No overlay is mounted"), "its own record says");
  // A trigger's own run.image, on a fresh sandbox.
  const own = await pageWith((report) => { report.plan.image = "registry.example/custom:7"; });
  const fresh = own.slice(own.indexOf('id="p-wsbc-fresh"'));
  assert.ok(fresh.includes(plain), "the fresh line cannot name it either");
  assert.ok(!fresh.includes(named));
});

// ---- issue #1360: the page of the WorkSandboxesCalm card -------------------------------------------------------------------

const panelOf = (page, id) => page.split(`id="${id}" data-panel>`)[1].split("</section>")[0];
const textOf = (markup) => markup.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1").trim();
const linksOf = (markup) => [...markup.matchAll(/href="(pi-dispatch-open:[^"]+)"/g)].map((m) => parseSandboxOpenUrl(m[1].replaceAll("&amp;", "&")));

test("sandboxPort: only a host that says its egress policy is off gets a link with a port; everything not known, not a port or already open is a refusal", () => {
  const off = { name: "build3", stale: false, unreadable: false, settings: { egress: false } };
  assert.deepEqual(sandboxPort({ raw: "8080:3000", host: off, id: "gh-1" }), { port: "8080:3000", ports: { host: 8080, container: 3000 } });
  assert.equal(sandboxPort({ raw: " 03000 ", host: off, id: "gh-1" }).port, "3000", "written one way, whatever was typed");
  assert.deepEqual(sandboxPort({ raw: "3000:3000", host: off, id: "gh-1" }).port, "3000");
  for (const raw of ["", "0", "65536", "-1", "3000-3005", "0.0.0.0:80", "127.0.0.1:80:80", "::1:80", "80/udp", "80 --network host", "80;id", "3000\n4000", "80&verb=attach", "$PORT", "٣٠٠٠"]) assert.match(sandboxPort({ raw, host: off, id: "gh-1" }).refusal ?? "", /is not a port/, JSON.stringify(raw));
  assert.match(sandboxPort({ raw: "80", host: { ...off, settings: { egress: true } }, id: "gh-1" }).refusal, /build3’s egress policy is on/);
  for (const host of [undefined, { ...off, stale: true }, { ...off, unreadable: true }, { ...off, settings: null }, { ...off, settings: {} }, { ...off, settings: { egress: "false" } }, { ...off, settings: { egress: 0 } }]) assert.match(sandboxPort({ raw: "80", host, id: "gh-1" }).refusal ?? "", /is not known/, JSON.stringify(host));
  const shell = { host: "build3", id: "gh-1" };
  assert.equal(sandboxPort({ raw: "80", host: off, id: "gh-1", sessions: [shell] }).refusal, PORT_WORDS.open);
  assert.equal(sandboxPort({ raw: "80", host: off, id: "gh-1", sessions: [{ ...shell, host: "mini1" }, { ...shell, id: "gh-2" }] }).port, "80", "another host's shell, or another workspace's, is not this one");
});

test("Publish a port: the preview's one solid button carries the checked port, its command the same port, and it says whose 127.0.0.1 it is", async () => {
  const page = await SANDBOX_DRAW["sandboxes-port.operator"](), one = panelOf(page, "p-wsbc-one"), said = textOf(one);
  const withPort = linksOf(page).filter((l) => l.publish !== undefined);
  assert.deepEqual(withPort, [{ verb: "open", id: "gh-ebd7", host: "build3", publish: "8080:3000" }], "one link, on the workspace and the host shown");
  assert.equal((one.match(/btn--primary/g) ?? []).length, 1); assert.match(one, /<a class="btn btn--sm btn--primary" href="pi-dispatch-open:\/\/open\/gh-ebd7\?host=build3&amp;publish=8080%3A3000"/);
  assert.match(one, /sandbox gh-ebd7 --publish 8080:3000 --deployment/, "the command to copy opens the same thing");
  assert.match(said, /Port 3000 of the shell answers on 127\.0\.0\.1:8080 of build3, and on none of its other addresses/);
  assert.match(said, /That is build3’s own 127\.0\.0\.1, not this browser’s, unless this browser runs on build3\. To reach it from here, also run ssh -N -L 8080:127\.0\.0\.1:8080 -- pdjob@build3 on this computer/);
  assert.match(said, /An opener from an earlier release refuses this link/);
  const here = textOf(panelOf(await SANDBOX_DRAW["sandboxes-port-here.operator"](), "p-wsbc-one"));
  assert.match(here, /build3 is this computer, as its terminal target says, so open http:\/\/127\.0\.0\.1:3000 here/); assert.doesNotMatch(here, /ssh -N|build3’s own 127/);
  const noTarget = textOf(panelOf(await SANDBOX_DRAW["sandboxes-port-no-target.operator"](), "p-wsbc-one"));
  assert.match(noTarget, /build3 has no terminal target yet/); assert.doesNotMatch(noTarget, /ssh -N/);
  assert.match(textOf(await SANDBOX_DRAW["sandboxes-port-prepared.operator"]()), /It opens with the network it was prepared with/);
});

test("Publish a port: each refusal is said where it was typed, and no link on the page carries a port", async () => {
  for (const [state, why] of [["egress", /Refused: build3’s egress policy is on/], ["unknown", /Whether build3’s egress policy is off is not known/], ["not-one", /“0\.0\.0\.0:80” is not a port/], ["shell-open", /A shell is open on this workspace already/]]) {
    const page = await SANDBOX_DRAW[`sandboxes-port-${state}.operator`](), one = panelOf(page, "p-wsbc-one");
    assert.match(textOf(one), why, state);
    assert.ok(linksOf(page).length > 0 && linksOf(page).every((l) => l.publish === undefined), state);
    assert.doesNotMatch(page, /--publish/, `${state}: nor a command to copy`); assert.doesNotMatch(one, /class="confirm"/, state);
  }
});

test("an address with a port is of one id on one host, bounded, once, and never reaches the live read's key", () => {
  assert.equal(parsePageQuery("sandboxes", "id=gh-1&host=mini1&publish=3000").query.publish, "3000");
  for (const query of ["publish=3000", "id=gh-1&publish=3000", "host=mini1&publish=3000"]) assert.match(parsePageQuery("sandboxes", query).refusal, /one id and one host/, query);
  assert.ok(parsePageQuery("sandboxes", "id=gh-1&host=mini1&publish=3000&publish=4000").refusal, "said twice");
  for (const bad of ["9".repeat(65), "80%0A81", "80%00"]) assert.match(parsePageQuery("sandboxes", `id=gh-1&host=mini1&publish=${bad}`).refusal, /publish must be/, bad);
  assert.ok(parsePageQuery("sandboxes", "gatewaySelect=1&host=mini1&publish=3000").refusal, "the page the gateway sends a person to takes none");
  const query = parsePageQuery("sandboxes", "id=gh-1&host=mini1&publish=3000").query;
  assert.deepEqual(dataQueryOf("sandboxes", query), dataQueryOf("sandboxes", parsePageQuery("sandboxes", "id=gh-1&host=mini1&publish=4000").query), "a port chooses what is said, not what is read");
  assert.equal(new URLSearchParams(pageQueryString("sandboxes", query)).get("publish"), "3000", "a reload and the stream keep it");
});

test("two hosts that keep a workspace of one id: neither is opened until its host is chosen; one that is not kept is never drawn as another's", async () => {
  const one = panelOf(await SANDBOX_DRAW["sandboxes-same-id.operator"](), "p-wsbc-one");
  assert.deepEqual([...one.matchAll(/href="\/runs\/sandboxes\?id=gh-9575&amp;host=([^"]+)"/g)].map((m) => m[1]), ["mini1", "build3"]);
  assert.doesNotMatch(one, /pi-dispatch-open:|data-action|name="publish"/);
  const gone = panelOf(await SANDBOX_DRAW["sandboxes-not-kept.operator"](), "p-wsbc-one");
  assert.match(textOf(gone), /mini1 published no kept workspace of this id/); assert.doesNotMatch(gone, /pi-dispatch-open:|data-action/);
  // A list that is not whole does not say it is gone.
  assert.match(textOf(panelOf(await SANDBOX_DRAW["sandboxes-stale.operator"](), "p-wsbc-one")), /is not whole, so it may be missing from it/);
  assert.equal(panelOf(await SANDBOX_DRAW["sandboxes-none-opened.operator"](), "p-wsbc-one"), "", "no card until one is opened");
});

test("Pin and End name the machine and the object they stand on; the opened workspace takes its Task from its run's record", async () => {
  const page = await SANDBOX_DRAW["sandboxes-populated.operator"]();
  const pin = /<form class="act" data-action="sandbox-pin"[\s\S]*?<\/form>/.exec(panelOf(page, "p-wsbc-one"))[0], end = /<form class="act" data-action="sandbox-end"[\s\S]*?<\/form>/.exec(panelOf(page, "p-wsbc-now"))[0];
  const fields = (form) => Object.fromEntries([...form.matchAll(/name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(fields(pin), { host: "mini1", id: "gh-9575" });
  assert.deepEqual(fields(end), { host: "mini1", id: "gh-9575", nonce: "1".repeat(32), containerId: "2".repeat(64) }, "this exact shell");
  assert.match(textOf(panelOf(await SANDBOX_DRAW["sandboxes-task.operator"](), "p-wsbc-one")), /Task acme\/web#142/);
  const past = await SANDBOX_DRAW["sandboxes-past-window.operator"]();
  assert.match(textOf(panelOf(past, "p-wsbc-one")), /past its window: pin it to open it/);
  assert.doesNotMatch(panelOf(past, "p-wsbc-one"), /pi-dispatch-open:|name="publish"/, "no link the host would refuse");
  assert.match(panelOf(past, "p-wsbc-all"), /data-action="sandbox-pin"/);
});

test("Open now says who opened a shell and when, who drives and watches it; How it opens says the install, each host's SSH and the gateway", async () => {
  const page = await SANDBOX_DRAW["sandboxes-driven.operator"](), open = textOf(panelOf(page, "p-wsbc-now")), how = textOf(panelOf(page, "p-wsbc-how"));
  assert.match(open, /gh-9575 on mini1 Opened by ops on local\. Open since 2026-10-08 15:20 UTC, 19m\. sam is driving in the browser, and lets operators watch\. Watching now: alex\./);
  assert.match(panelOf(page, "p-wsbc-now"), /kind=watch/);
  for (const words of ["Let operators watch for up to 3 others", "wider than 760 pixels", "1 host is enrolled: mini1", "pi-dispatch opener install --config sandbox-hosts.json", "mini1: ops@mini1", "build3: pdjob@build3", "your current operator token again"]) assert.ok(how.includes(words), words);
  assert.match(page, /href="\/api\/sandbox-hosts" download="sandbox-hosts\.json"/); assert.match(page, /href="\/fleet\/host\/settings\?name=build3#p-whs-terminal"/);
  assert.match(textOf(panelOf(await SANDBOX_DRAW["sandboxes-targets-unread.operator"](), "p-wsbc-how")), /The terminal targets could not be read: the sandbox hosts file could not be used \(EACCES\)/);
  // The gateway's own page: the shells of its host alone, first, with nothing to prepare, pin or end.
  const choose = await SANDBOX_DRAW["sandboxes-choose.operator"]();
  assert.ok(choose.indexOf('id="p-wsbc-now"') < choose.indexOf('id="p-wsbc-all"')); assert.doesNotMatch(choose, /data-action=|name="publish"/);
  assert.match(textOf(await SANDBOX_DRAW["sandboxes-choose-off.operator"]()), /The browser gateway is not enabled for mini1/);
});

test("a viewer and an agent are drawn nothing of any state, port or not", async () => {
  for (const [id, draw] of SANDBOX_PANELS) for (const role of ["viewer", "agent"]) {
    const report = sandboxFixture();
    for (const query of [{ id: "gh-9575", host: "mini1", publish: "3000" }, { gatewaySelect: true, host: "mini1" }]) assert.equal(draw({ role, now: NOW, query, data: { sandboxes: report, sandboxHosts: SANDBOX_HOSTS_FIXTURE } }), null, `${id} for ${role}`);
  }
  // By address, with a port or without one: nothing is read for either, and the page is refused.
  let reads = 0;
  const query = parsePageQuery("sandboxes", "id=gh-9575&host=mini1&publish=3000").query, deps = { now: () => NOW, fleet: { parkedCount: async () => 0 }, sandboxes: { hosts: () => { reads++; return { config: SANDBOX_HOSTS_FIXTURE }; }, read: async () => { reads++; return sandboxFixture(); } } };
  for (const role of ["viewer", "agent"]) {
    const data = await loadPageData("sandboxes", query, deps, { role }), page = await renderPage("sandboxes", { data, query, session: { role, name: "other" } });
    assert.equal(page.status, 403, role); assert.doesNotMatch(String(page.html), /gh-9575|ops@mini1|pi-dispatch-open|--publish/, role);
  }
  assert.equal(reads, 0);
  assert.equal(PAGE_CSS.sandboxes, PAGE_CSS["kept-pages"], "the page's look is the Runs pages' shared one");
});

test("a run's record that could not be read makes the pill Not live only where that run's workspace is drawn", () => {
  const data = (rows, want = {}) => ({ sandboxRunUnread: true, sandboxPicked: { id: "gh-1", host: null, ...want }, sandboxes: { hosts: rows.map(([name, prepared = false]) => ({ name, rows: [{ id: "gh-1", prepared }] })) } });
  assert.equal(dataUnread(data([["mini1"]]), "sandboxes"), true);
  assert.equal(dataUnread(data([["mini1"], ["build3"]], { host: "mini1" }), "sandboxes"), true, "the host is chosen");
  for (const [what, d] of [["two hosts and none chosen", data([["mini1"], ["build3"]])], ["another host's", data([["build3"]], { host: "mini1" })], ["prepared, without a run", data([["mini1", true]])]]) assert.equal(dataUnread(d, "sandboxes"), false, what);
});

test("terminal targets that could not be read are never drawn as none being set, whatever the real reader answers, and the pill is Not live", async () => {
  const dir = tempDir("sandbox-hosts-"), path = join(dir, "sandbox-hosts.json");
  const read = () => readSandboxHosts(path);
  const states = [
    ["not JSON", () => writeFileSync(path, "{ half written"), /could not be used \(invalid configuration\)/],
    ["another account may write it", () => { writeFileSync(path, JSON.stringify(SANDBOX_HOSTS_FIXTURE)); chmodSync(path, 0o666); }, /writable only by it/],
    ["too large", () => { writeFileSync(path, " ".repeat(129 * 1024)); chmodSync(path, 0o600); }, /too large/],
  ];
  const query = parsePageQuery("sandboxes", "id=gh-ebd7&host=build3&publish=3000").query;
  const pageOn = async (hosts) => {
    const report = sandboxFixture(); for (const h of report.hosts) h.settings = { ...h.settings, egress: false };
    const data = await loadPageData("sandboxes", query, { now: () => NOW, sandboxes: { hosts, read: async () => report } }, { role: "operator", readOnly: false });
    return { data, page: String((await renderPage("sandboxes", { data, query, session: { role: "operator", name: "ops" }, readOnly: false })).html) };
  };
  for (const [what, make, words] of [...states, ["no file may be opened", () => {}, /could not be used \(EACCES\)/]]) {
    make();
    const { data, page } = await pageOn(what === "no file may be opened" ? HOSTS_UNREAD : read), said = textOf(page);
    assert.match(textOf(panelOf(page, "p-wsbc-how")), words, what);
    assert.match(said, /How to reach it from here is not known: the terminal targets could not be read/, what);
    assert.match(said, /The terminal targets could not be read, so the remote command is not known/, what);
    assert.doesNotMatch(said, /no terminal target yet|Set its terminal target|Set it\b/, what);
    assert.equal(dataUnread(data, "sandboxes"), true, what); assert.match(page, /class="live live--off"[^>]* data-unread>/, what);
  }
  // A machine's own page says it once, under the sandboxes it keeps.
  const kept = async (hosts) => {
    const now = Date.UTC(2026, 9, 8, 15, 39, 0), q = parsePageQuery("host", "name=build3").query;
    const data = await loadPageData("host", q, { now: () => now, fleet: { snapshot: async () => FLEET_CARD_SNAPSHOT(), runsPage: async () => ({ runs: [], mirror: "ok", next: null }), parkedCount: async () => 0 }, sandboxes: { hosts } }, { role: "operator", readOnly: false });
    return panelOf(String((await renderPage("host", { data, query: q, session: { role: "operator", name: "ops" }, readOnly: false })).html), "p-who-kept");
  };
  const unread = textOf(await kept(read));
  assert.match(unread, /gh-9575/, "the machine keeps a sandbox");
  assert.match(unread, /The terminal targets could not be read, so where Open goes is not known\./); assert.doesNotMatch(unread, /was not told how to reach|Set it/);
  // The control: a file that is not there was read, and holds no target.
  rmSync(path);
  const read0 = await kept(read);
  assert.match(textOf(read0), /This console was not told how to reach build3 for Open\./); assert.match(read0, /href="\/fleet\/host\/settings\?name=build3#p-whs-terminal"/);
  const none = await pageOn(read);
  assert.match(textOf(none.page), /build3 has no terminal target yet/); assert.equal(dataUnread(none.data, "sandboxes"), false); assert.doesNotMatch(textOf(none.page), /targets could not be read/);
});

test("the browser terminals: an enrollment nobody could read is not a gateway that is off, and a list that is cut is not one that was not read", async () => {
  const choose = await SANDBOX_DRAW["sandboxes-choose-unread.operator"]();
  assert.match(textOf(panelOf(choose, "p-wsbc-now")), /Gateway enrollment could not be read or validated\..*Whether the browser gateway is enabled for mini1 is not known/);
  assert.doesNotMatch(choose, /gateway is not enabled/); assert.match(choose, /class="live live--off"[^>]* data-unread>/);
  const shell = sandboxFixture().sessions[0], viewOf = (over) => ({ role: "operator", data: { browserGateways: { enabledHosts: ["mini1"], sessions: [shell], drivers: [], ...over } } });
  const unread = { partial: true, unread: true, more: 0, unreadable: 0 }, cut = { partial: true, unread: false, more: 3, unreadable: 0 };
  assert.match(String(sandboxDriverText(viewOf(unread), shell)), /could not be read/);
  assert.match(String(sandboxDriverText(viewOf(cut), shell)), /is not known: not every shell is in the gateway’s list/);
  assert.equal(sandboxDriverText(viewOf({ partial: false }), shell), null);
  // One room that did not answer, as the gateway's view says it: no sentence of its own, so the pill goes by the mark, and the page says it.
  const report = sandboxFixture(), query = parsePageQuery("sandboxes", "").query;
  const on = async (over) => { const data = await loadPageData("sandboxes", query, { now: () => NOW, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => report }, gatewayView: async () => viewOf(over).data.browserGateways }, { role: "operator" }); return [dataUnread(data, "sandboxes"), textOf(panelOf(String((await renderPage("sandboxes", { data, query, session: { role: "operator", name: "ops" } })).html), "p-wsbc-how"))]; };
  const [lost, how] = await on(unread); assert.equal(lost, true); assert.match(how, /Who drives or watches a shell in the browser could not be read/);
  assert.equal((await on(cut))[0], false);
});

test("a port's preview says to listen on 0.0.0.0 inside the shell while the port stays on 127.0.0.1, and says when an open shell cannot be told", async () => {
  const said = textOf(panelOf(await SANDBOX_DRAW["sandboxes-port.operator"](), "p-wsbc-one"));
  assert.match(said, /127\.0\.0\.1:8080 of build3, and on none of its other addresses\. That is build3’s own 127.*Start your server on 0\.0\.0\.0 inside the shell\. That is the container’s own address/);
  assert.doesNotMatch(said, /Whether a shell is open/);
  const draw = SANDBOX_PANELS.find(([id]) => id === "p-wsbc-one")[1], query = parsePageQuery("sandboxes", "id=gh-ebd7&host=build3&publish=3000").query;
  const on = (over) => { const sandboxes = { ...sandboxFixture(), sessions: [], ...over }; for (const h of sandboxes.hosts) h.settings = { ...h.settings, egress: false }; return textOf(String(draw({ role: "operator", now: NOW, query, data: { sandboxes, sandboxHosts: SANDBOX_HOSTS_FIXTURE } }))); };
  assert.match(on({ sessionsUnavailable: true }), /not known: the open shells could not be read\. If one is, build3 refuses this one/);
  for (const over of [{ sessionsMore: 2 }, { sessionsUnreadable: 1 }]) assert.match(on(over), /not known: the list of open shells is not whole/);
  assert.doesNotMatch(on({}), /Whether a shell is open/);
});

test("the run's record speaks only for the host its attempt ran on: a workspace of the same id elsewhere says its task and what it loaded are not known", async () => {
  const query = parsePageQuery("sandboxes", "id=gh-ebd7&host=build3").query;
  const on = async (host) => {
    const record = { ...LOADED_SAMPLES.everything(), jobId: "gh-ebd7", target: "acme/web#142", host }; if (host === null) delete record.host;
    const data = await loadPageData("sandboxes", query, { now: () => NOW, fleet: { runById: async () => ({ record }) }, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => sandboxFixture() } }, { role: "operator" });
    return textOf(panelOf(String((await renderPage("sandboxes", { data, query, session: { role: "operator", name: "ops" } })).html), "p-wsbc-one"));
  };
  const own = await on("build3"); assert.match(own, /Task acme\/web#142/); assert.match(own, /gh-ebd7 itself also loaded/); assert.doesNotMatch(own, /its attempt on|names no host/);
  const other = await on("mini1"); assert.match(other, /Task not known: the run’s record is of its attempt on mini1/); assert.match(other, /What this workspace’s run loaded is not known: the run’s record is of its attempt on mini1/);
  assert.doesNotMatch(other, /acme\/web#142|itself also loaded/);
  assert.match(other, /loads only the workspace’s own ?\.pi\//, "what the shell itself has is said as before");
  const untold = await on(null); assert.match(untold, /acme\/web#142, from the run’s record, which names no host/); assert.match(untold, /itself also loaded .* The run’s record names no host\./);
});
