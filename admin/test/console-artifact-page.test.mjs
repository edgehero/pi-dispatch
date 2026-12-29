// Issue #1192: a kept file opened inside the console (`/runs/kept`), its frame, and the links that open it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONSOLE_ENV_KEYS, consoleConfig } from "../src/console/config.mjs";
import { SECURITY_HEADERS } from "../src/console/headers.mjs";
import { PAGES, loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { PAGE_CSS } from "../src/console/page-css.mjs";
import { ARTIFACT_BESIDE_MAX, artifactStrip } from "../src/console/panels/artifact.mjs";
import { runArtifacts } from "../src/console/panels/run.mjs";
import { artifactFileHref, artifactFrameHref, artifactPageHref } from "../src/artifact-links.mjs";
import { handTime } from "./helpers/hand-time.mjs";

const NOW = Date.parse("2026-12-03T10:00:00.000Z");
const RECORD = { jobId: "gh-9575", host: "mini1", artifacts: { kept: 2, bytes: 4096, dropped: {} }, outcome: "completed", startedAt: "2026-12-03T09:00:00.000Z", endedAt: "2026-12-03T09:10:00.000Z" };
const FILES = [
  { name: "decisions.html", size: 9216, type: "text/plain", sha256: "0".repeat(64), changedAt: "2026-12-03T09:05:00.000Z" },
  { name: "after.png", size: 2048, type: "image/png", sha256: "1".repeat(64) },
  { name: "trace.zip", size: 4096, type: "application/octet-stream", sha256: "2".repeat(64) },
];

const fleetOf = ({ run = { record: RECORD, source: "local" }, artifacts = { state: "kept", counts: RECORD.artifacts, files: FILES, dropped: {}, keepUntil: null }, pages = null } = {}) => ({
  runById: async () => run,
  artifacts: async () => artifacts,
  residentPages: async () => pages,
  parkedCount: async () => 0,
});
const load = (query, fleet = fleetOf(), who = { role: "operator" }, settings = { renderHtml: true, scripts: true }) => loadPageData("artifact", query, { now: () => NOW, fleet, artifactSettings: () => settings, selfHost: () => "mini1" }, who);
const draw = async (query, data, role = "operator") => {
  const out = await renderPage("artifact", { session: { name: role, role }, query, data });
  return { status: out.status, html: String(out.html) };
};

/** The page's list of facts about its file, as words. */
const factsOf = (page) => Object.fromEntries([...page.slice(page.indexOf('id="p-wkpc-about"')).matchAll(/<div><dt>([^<]*)<\/dt><dd>(.*?)<\/dd><\/div>/g)].map((m) => [m[1], m[2].replace(/<[^>]+>/g, "")]));
const sideOf = (page) => page.slice(page.indexOf('id="p-wkpc-about"'), page.indexOf('id="p-wkpc-xstates"'));

test("the page: a viewer's, not live, takes /api/artifact's own query and holds each part to its rule before any read (issue #1192)", () => {
  assert.deepEqual(PAGES.artifact, { path: "/runs/kept", auth: "viewer", live: false, title: "Kept file", nav: null, icon: "runs", section: "runs" });
  const q = (s) => parsePageQuery("artifact", new URLSearchParams(s));
  assert.deepEqual(q("id=gh-9575&name=decisions.html"), { query: { id: "gh-9575", name: "decisions.html", host: null } });
  assert.deepEqual(q("resident=triage&name=decisions.html&host=mini2"), { query: { resident: "triage", name: "decisions.html", host: "mini2" } });
  for (const bad of ["name=a.html", "id=gh-1&resident=triage&name=a.html", "id=gh-1", "id=gh-1&name=../a", "id=gh-1&name=.a", "id=gh 1&name=a", "resident=pi-x&name=a", "id=gh-1&name=a&host=a b", "id=gh-1&name=a&other=1", "id=gh-1&id=gh-2&name=a"]) {
    assert.ok(q(bad).refusal, bad);
  }
});

test("the links: text opens the console's page, which frames the frame's route; the bare file stays the image's source and the download; each value encoded and the host only where given (issue #1192)", () => {
  assert.equal(artifactPageHref({ id: "gh-1:r2" }, "a b.html"), "/runs/kept?id=gh-1%3Ar2&name=a%20b.html");
  assert.equal(artifactFrameHref({ resident: "triage" }, "d.html", "mini2"), "/api/artifact/frame?resident=triage&name=d.html&host=mini2");
  assert.equal(artifactFileHref({ id: "gh-1" }, "a.png", null), "/api/artifact?id=gh-1&name=a.png");
  const card = String(runArtifacts({ data: { run: { record: RECORD }, artifacts: { state: "kept", counts: RECORD.artifacts, files: FILES, dropped: {}, keepUntil: null } } }));
  assert.match(card, /<a class="mono" href="\/runs\/kept\?id=gh-9575&amp;name=decisions\.html">decisions\.html<\/a>/, "text: inside the console, the same tab");
  assert.match(card, /href="\/api\/artifact\?id=gh-9575&amp;name=after\.png" target="_blank"/, "an image opens whole, as before");
  assert.match(card, /href="\/api\/artifact\?id=gh-9575&amp;name=trace\.zip" download="trace\.zip"/, "anything else downloads, as before");
});

test("the read: a run's file by its manifest entry once the record is read, a resident's through its pages, every state the page draws, never the bytes, never for an agent (issue #1192)", async () => {
  const kept = await load({ id: "gh-9575", name: "decisions.html", host: null });
  assert.deepEqual(kept.artifactEntry, { state: "kept", name: "decisions.html", type: "text/plain", size: 9216, changedAt: "2026-12-03T09:05:00.000Z", host: "mini1", remote: false, keepUntil: null, beside: [{ name: "after.png", size: 2048, type: "image/png", changedAt: null, leftAt: null, keepUntil: null }, { name: "trace.zip", size: 4096, type: "application/octet-stream", changedAt: null, leftAt: null, keepUntil: null }] }, "a local file names its record's host, which Pin needs (issue #1192)");
  assert.deepEqual(kept.artifactSettings, { renderHtml: true, scripts: true });
  const remote = await load({ id: "gh-9575", name: "after.png", host: null }, fleetOf({ artifacts: { state: "kept", counts: RECORD.artifacts, files: FILES, dropped: {}, keepUntil: null, host: "mini2" } }));
  assert.deepEqual([remote.artifactEntry.state, remote.artifactEntry.host, remote.artifactEntry.remote], ["kept", "mini2", true]);
  assert.deepEqual((await load({ id: "gh-9575", name: "gone.txt", host: null })).artifactEntry, { state: "missing", host: null });
  assert.deepEqual((await load({ id: "gh-1", name: "a.txt", host: null }, fleetOf({ run: { missing: true }, artifacts: { state: "expired", counts: {} } }))).artifactEntry, { state: "no-run" });
  assert.deepEqual((await load({ id: "gh-1", name: "a.txt", host: null }, fleetOf({ run: { unreadable: true }, artifacts: { state: "expired", counts: {} } }))).artifactEntry, { state: "unread" });
  assert.deepEqual((await load({ id: "gh-9575", name: "a.txt", host: null }, fleetOf({ artifacts: { state: "expired", counts: {}, host: "mini2" } }))).artifactEntry, { state: "expired", host: "mini2" });
  assert.deepEqual((await load({ id: "gh-9575", name: "a.txt", host: null }, fleetOf({ artifacts: { state: "elsewhere", counts: {}, host: "mini2", why: "busy" } }))).artifactEntry, { state: "elsewhere", host: "mini2", why: "busy" });
  assert.deepEqual((await load({ id: "gh-9575", name: "a.txt", host: null }, fleetOf({ artifacts: { state: "unreadable", counts: {} } }))).artifactEntry, { state: "unread" });
  assert.deepEqual((await load({ id: "gh-9575", name: "a.txt", host: null }, fleetOf({ artifacts: null }))).artifactEntry, { state: "missing", host: "mini1" }, "a record that kept nothing");
  const asked = [];
  const pages = { state: "kept", host: "mini2", readAt: "2026-12-03T09:00:00.000Z", maxFiles: 20, files: [{ name: "decisions.html", size: 9216, type: "text/plain", changedAt: "2026-12-03T09:30:00.000Z", leftAt: null, keepUntil: null }], dropped: {} };
  const resident = await load({ resident: "triage", name: "decisions.html", host: "mini2" }, { ...fleetOf({ pages }), residentPages: async (name, host, opts) => { asked.push([name, host, opts.ask]); return pages; } });
  assert.deepEqual(asked, [["triage", "mini2", true]]);
  assert.deepEqual([resident.artifactEntry.state, resident.artifactEntry.changedAt, resident.artifactEntry.remote], ["kept", "2026-12-03T09:30:00.000Z", true]);
  const agent = await load({ id: "gh-9575", name: "decisions.html", host: null }, { ...fleetOf(), runById: async () => assert.fail("an agent's load reads no file") }, { role: "agent" });
  assert.equal(agent.artifactEntry, undefined);
});

test("drawn: the console's header, Back to whose it is, the strip and a frame sandboxed to scripts alone, its source the frame's route; an image drawn whole; anything else a download; a viewer sees the same; an agent is refused (issue #1192)", async () => {
  const query = { id: "gh-9575", name: "decisions.html", host: null };
  const data = await load(query);
  for (const role of ["operator", "viewer"]) {
    const { status, html } = await draw(query, data, role);
    assert.equal(status, 200, role);
    assert.match(html, /<h1>decisions\.html<\/h1>/);
    assert.match(html, /<a class="back" href="\/run\?id=gh-9575">/);
    assert.match(html, /<a class="btn btn--ghost" href="\/runs\/kept-pages">All kept pages<\/a>/);
    assert.deepEqual(factsOf(html), { "Made by": "gh-9575, a run", On: "mini1, 9 KB", Updated: "55m ago", Kept: "with no end set", Pinned: "not known: the pins could not be read" });
    // Its address in data-src: the console's script loads it once its message listener is attached.
    assert.match(html, /<iframe class="kp__if" data-src="\/api\/artifact\/frame\?id=gh-9575&amp;name=decisions\.html" sandbox="allow-scripts" referrerpolicy="no-referrer" title="decisions\.html" data-artifact-frame data-asked-by="id=gh-9575&amp;name=decisions\.html"><\/iframe>/);
    assert.doesNotMatch(html, /allow-same-origin/);
    assert.match(html, role === "operator" ? /It is sealed\. Its buttons only ask, and you confirm each one here\./ : /It is sealed\. Its buttons only ask, and nothing is sent from here\./);
    assert.match(html, /no cookie|a frame of no origin|no origin of its own/, "what sealed means is behind Who sees what");
    assert.match(html, /<a class="btn btn--sm btn--ghost" href="\/api\/artifact\?id=gh-9575&amp;name=decisions\.html" download="decisions\.html">Download<\/a>/);
    assert.match(html, /<a class="btn btn--sm btn--ghost" href="\/runs\/kept\?id=gh-9575&amp;name=decisions\.html">[\s\S]*?Reload<\/a>/, "Reload keeps the query");
  }
  const image = await draw({ ...query, name: "after.png" }, await load({ ...query, name: "after.png" }));
  assert.match(image.html, /<img class="kp__img" src="\/api\/artifact\?id=gh-9575&amp;name=after\.png" alt="after\.png">/);
  assert.doesNotMatch(image.html, /<iframe/);
  const other = await draw({ ...query, name: "trace.zip" }, await load({ ...query, name: "trace.zip" }));
  assert.match(other.html, /Neither text nor an image, so it is not drawn here: Download gives the file\./);
  assert.doesNotMatch(other.html, /<iframe/);
  const residentQuery = { resident: "triage", name: "decisions.html", host: "mini2" };
  const pages = { state: "kept", host: "mini2", readAt: "x", maxFiles: 20, files: [{ name: "decisions.html", size: 9216, type: "text/plain", changedAt: "2026-12-03T09:30:00.000Z", leftAt: null, keepUntil: null }], dropped: {} };
  const resident = await draw(residentQuery, await load(residentQuery, fleetOf({ pages })));
  assert.match(resident.html, /<a class="back" href="\/automation\/residents\/triage">/);
  const facts = factsOf(resident.html);
  assert.deepEqual([facts["Made by"], facts.On, facts.Kept], ["triage, always on", "mini2, 9 KB", "for as long as triage keeps it"]);
  assert.match(resident.html, /data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=mini2"/);
  const missing = await draw({ ...query, name: "gone.txt" }, await load({ ...query, name: "gone.txt" }));
  assert.match(missing.html, /No longer kept: this host keeps no file of this name for gh-9575\./);
  assert.doesNotMatch(missing.html, /download="|Open alone/, "no way to a file that is not there");
  assert.deepEqual(factsOf(missing.html), { "Made by": "gh-9575, a run" }, "and nothing said of a size, an end or a pin");
  const agent = await draw(query, {}, "agent");
  assert.equal(agent.status, 403);
  assert.doesNotMatch(agent.html, /<iframe/);
});

test("the strip says what this console's two settings allow, in their own words (issue #1192)", () => {
  assert.match(String(artifactStrip({ renderHtml: true, scripts: true })), /It is sealed\. Its buttons only ask, and you confirm each one here\./);
  assert.match(String(artifactStrip({ renderHtml: true, scripts: false })), /It is sealed, and drawn without its scripts\./);
  assert.match(String(artifactStrip({ renderHtml: false, scripts: false })), /It is shown as its text\. Settings can have pages drawn as pages\./);
  assert.match(String(artifactStrip(undefined)), /It is shown as its text\./, "settings that were not read are the default");
});

test("the console may frame its own frame route and nothing else: frame-src 'self', every other answer still frame-ancestors 'none' and DENY (issue #1192)", () => {
  assert.match(SECURITY_HEADERS["content-security-policy"], /(^|; )frame-src 'self'(;|$)/);
  assert.match(SECURITY_HEADERS["content-security-policy"], /frame-ancestors 'none'$/);
  assert.equal(SECURITY_HEADERS["x-frame-options"], "DENY");
});

test("PI_ARTIFACTS_SCRIPTS: 1 beside PI_ARTIFACTS_RENDER_HTML=1, refused alone or as any other value; both read from the deployment's .env (issue #1192)", () => {
  const cfg = (env) => consoleConfig({ env, dir: "/srv/pi" });
  assert.deepEqual([cfg({}).renderHtml, cfg({}).scripts], [false, false]);
  assert.deepEqual([cfg({ PI_ARTIFACTS_RENDER_HTML: "1", PI_ARTIFACTS_SCRIPTS: "1" }).renderHtml, cfg({ PI_ARTIFACTS_RENDER_HTML: "1", PI_ARTIFACTS_SCRIPTS: "1" }).scripts], [true, true]);
  assert.equal(cfg({ PI_ARTIFACTS_RENDER_HTML: "1", PI_ARTIFACTS_SCRIPTS: "0" }).scripts, false);
  assert.match(cfg({ PI_ARTIFACTS_SCRIPTS: "1" }).refusal, /PI_ARTIFACTS_SCRIPTS=1 needs PI_ARTIFACTS_RENDER_HTML=1/);
  assert.match(cfg({ PI_ARTIFACTS_RENDER_HTML: "1", PI_ARTIFACTS_SCRIPTS: "yes" }).refusal, /PI_ARTIFACTS_SCRIPTS must be 1 or unset/);
  for (const key of ["PI_ARTIFACTS_RENDER_HTML", "PI_ARTIFACTS_SCRIPTS"]) assert.ok(CONSOLE_ENV_KEYS.includes(key), `${key}: a .env line reaches the console`);
});

test("the frame's rules are bundle.css's, which every page is served, and the page's own are the Runs pages' shared ones (issues #1360, #1713)", () => {
  assert.equal(PAGE_CSS.artifact, PAGE_CSS["kept-pages"]);
  assert.match(PULSE_CSS, /\n\.kp__if \{[^}]*border: 0;/, "the frame has no edge of the browser's own");
  assert.match(PULSE_CSS, /\n\.kp__img \{[^}]*max-width: 100%;/, "an image never passes the card");
});

test("the page is not live, so its panel is drawn once and never swapped by the stream (issue #1192)", async () => {
  const data = await load({ id: "gh-9575", name: "decisions.html", host: null });
  const panels = await pagePanels("artifact", { query: { id: "gh-9575", name: "decisions.html", host: null }, data, session: { role: "viewer" } });
  assert.deepEqual(panels.map((p) => p.id), ["p-wkpc-page", "p-wkpc-about", "p-wkpc-also", "p-wkpc-rest", "p-wkpc-xask", "p-wkpc-xside", "p-wkpc-xstates"]);
});

test("a manifest read that never answers is cut at the page's deadline: the page is drawn, saying the file was not read (issue #1192)", async () => {
  const time = handTime();
  const asked = [];
  const fleet = { ...fleetOf(), artifacts: (id, record, opts) => { asked.push([id, typeof opts.within, opts.ask]); return new Promise(() => {}); } };
  const loading = loadPageData("artifact", { id: "gh-9575", name: "decisions.html", host: null }, { now: () => NOW, fleet, artifactSettings: () => ({ renderHtml: true, scripts: true }), deadline: { ms: 100, clock: time.clock, timers: time.timers } }, { role: "operator" });
  await time.advance(5_000);
  const data = await loading;
  assert.deepEqual(asked, [["gh-9575", "function", true]], "asked once, handed the page's deadline");
  assert.deepEqual([data.artifactEntry, data.deadlineSpent], [{ state: "unread" }, true]);
  const { status, html } = await draw({ id: "gh-9575", name: "decisions.html", host: null }, data);
  assert.equal(status, 200);
  assert.match(html, /Not known: this file could not be read on this load; reload to ask again\./);
});

test("a run whose record only its own host keeps is read with that host, as a run page's historyHost; an operator on a read-only console is told why nothing can be confirmed (#1192)", async () => {
  const { ARTIFACT_ASK_READ_ONLY, ARTIFACT_ASK_VIEWER } = await import("../src/console/panels/artifact.mjs");
  const asked = [];
  const fleet = { ...fleetOf(), runById: async (id, opts) => { asked.push([id, opts.historyHost]); return { record: RECORD, source: "host" }; } };
  await load({ id: "gh-9575", name: "decisions.html", host: "mini2" }, fleet);
  await load({ id: "gh-9575", name: "decisions.html", host: null }, fleet);
  assert.deepEqual(asked, [["gh-9575", "mini2"], ["gh-9575", null]]);
  const query = { id: "gh-9575", name: "decisions.html", host: null };
  const data = await load(query);
  const readOnly = String((await renderPage("artifact", { session: { name: "ops", role: "operator" }, query, data, readOnly: true })).html);
  assert.ok(readOnly.includes(ARTIFACT_ASK_READ_ONLY.replace("'", "&#39;")) && !readOnly.includes(ARTIFACT_ASK_VIEWER));
  const viewer = (await draw(query, data, "viewer")).html;
  assert.ok(viewer.includes(ARTIFACT_ASK_VIEWER) && !viewer.includes(ARTIFACT_ASK_READ_ONLY.replace("'", "&#39;")));
});

test("what is kept with it: this run's other files, as the reader may see them; a file its request named is an operator's, never named, counted or addressed for anyone else (issue #1360, #1405)", async () => {
  const request = [{ name: "customer-list.png", size: 59_392, type: "image/png", sha256: "d".repeat(64), request: true }];
  const artifacts = { state: "kept", counts: { ...RECORD.artifacts, kept: 4 }, files: FILES, requestFiles: request, dropped: {}, keepUntil: "2027-03-03T09:10:00.000Z" };
  const query = { id: "gh-9575", name: "decisions.html", host: null };
  const names = (data) => data.artifactEntry.beside.map((f) => f.name);
  const operator = await load(query, fleetOf({ artifacts }));
  assert.deepEqual(names(operator), ["after.png", "trace.zip", "customer-list.png"]);
  const page = (await draw(query, operator)).html;
  assert.match(sideOf(page), /customer-list\.png<\/a><small>58 KB, named by its request: operators only<\/small>/);
  assert.equal(factsOf(page).Kept, "until 2027-03-03 09:10 UTC");
  // A viewer, a viewer's live tick (which holds no session of its own) and a chat of an operator's: no name, no count.
  for (const who of [{ role: "viewer" }, { role: "viewer", live: true }, { role: "operator", chat: true }]) {
    const data = await load(query, fleetOf({ artifacts }), who);
    assert.deepEqual(names(data), ["after.png", "trace.zip"], JSON.stringify(who));
    assert.ok(!JSON.stringify(data).includes("customer-list"), JSON.stringify(who));
    assert.ok(!(await draw(query, data, "viewer")).html.includes("customer-list"), JSON.stringify(who));
  }
  // Opened by its own address: an operator's page says who opens it and offers no pin; a viewer's names nothing beside it.
  const own = { ...query, name: "customer-list.png" };
  const mine = (await draw(own, { ...(await load(own, fleetOf({ artifacts }))), pins: { pins: [] } })).html;
  assert.equal(factsOf(mine)["Who opens it"], "operators only: its run&#39;s request named it");
  assert.ok(!Object.hasOwn(factsOf(mine), "Pinned") && !mine.includes("artifact-pin"), "no pin, which would put it before every viewer");
  // Where the request could not be read every file is an operator's, and the page never says the request named one.
  const unread = { ...artifacts, files: [], requestFiles: [...FILES.map((f) => ({ ...f, request: true })), ...request], requestUnread: true };
  const guessed = (await draw(own, { ...(await load(own, fleetOf({ artifacts: unread }))), pins: { pins: [] } })).html;
  assert.equal(factsOf(guessed)["Who opens it"], "operators only: its run&#39;s request could not be read");
  assert.match(sideOf(guessed), /after\.png<\/a><small>[^<]*, operators only<\/small>/);
  assert.ok(!guessed.includes("named by its request") && !guessed.includes("request named it"));
  const theirs = await load(own, fleetOf({ artifacts }), { role: "viewer" });
  assert.deepEqual([theirs.artifactEntry.state, theirs.artifactEntry.beside], ["operators", undefined]);
  const refused = (await draw(own, theirs, "viewer")).html;
  assert.ok(!refused.includes("Kept with it") && !refused.includes("/api/artifact"), "and no address of the file");
});

test("what is kept with it stops at a number and says how many more, with the way to them all; a file a page left behind says so (issue #1360)", async () => {
  const files = Array.from({ length: ARTIFACT_BESIDE_MAX + 4 }, (_, i) => ({ name: `f${i}.png`, size: 1024, type: "image/png", sha256: "1".repeat(64) }));
  const query = { id: "gh-9575", name: "f0.png", host: null };
  const side = async (n) => sideOf((await draw(query, await load(query, fleetOf({ artifacts: { state: "kept", counts: RECORD.artifacts, files: files.slice(0, n), dropped: {}, keepUntil: null } })))).html);
  const many = await side(files.length);
  assert.equal(many.match(/<li><svg/g).length, ARTIFACT_BESIDE_MAX);
  assert.match(many, /<a class="link" href="\/run\?id=gh-9575">3 more files<\/a>/);
  assert.match(await side(ARTIFACT_BESIDE_MAX + 2), />1 more file<\/a>/);
  assert.doesNotMatch(await side(ARTIFACT_BESIDE_MAX + 1), /more file/);
  assert.doesNotMatch(await side(1), /Kept with it/);
  const pages = { state: "kept", host: "mini2", readAt: "x", maxFiles: 20, files: [{ name: "a.html", size: 9216, type: "text/plain", changedAt: "2026-12-03T09:30:00.000Z", leftAt: null, keepUntil: null }, { name: "old.html", size: 1024, type: "text/plain", changedAt: "2026-12-01T09:30:00.000Z", leftAt: "2026-12-02T09:30:00.000Z", keepUntil: "2026-12-15T09:30:00.000Z" }], dropped: {} };
  const resident = { resident: "triage", name: "a.html", host: "mini2" };
  const html = (await draw(resident, await load(resident, fleetOf({ pages })))).html;
  assert.match(sideOf(html), /href="\/runs\/kept\?resident=triage&amp;name=old\.html&amp;host=mini2">old\.html<\/a><small>1 KB, left its \/pages <time[^>]*>yesterday 09:30 UTC<\/time>, kept until <time[^>]*>2026-12-15 09:30 UTC<\/time><\/small>/);
  const old = (await draw({ ...resident, name: "old.html" }, await load({ ...resident, name: "old.html" }, fleetOf({ pages })))).html;
  assert.equal(factsOf(old).Kept, "until 2026-12-15 09:30 UTC");
  assert.match(sideOf(old), />a\.html<\/a><small>9 KB, <time[^>]*>30m ago<\/time><\/small>/, "one still in its folder says when it was updated");
});

test("Pinned says by whom, or no, or that it is not known; Pin and Unpin are an operator's on a console that takes changes, each opening its own preview (issue #1360)", async () => {
  const { artifactPinId } = await import("@edgehero/pi-dispatch/artifact-pins");
  const query = { resident: "triage", name: "decisions.html", host: "mini2" };
  const pages = { state: "kept", host: "mini2", readAt: "x", maxFiles: 20, files: [{ name: "decisions.html", size: 9216, type: "text/plain", changedAt: "2026-12-03T09:30:00.000Z", leftAt: null, keepUntil: null }], dropped: {} };
  const where = { kind: "resident", host: "mini2", subject: "triage", name: "decisions.html" };
  const pin = { id: artifactPinId(where), ...where, by: { role: "operator", who: "ops" }, at: "2026-12-03T09:40:00.000Z" };
  const data = await load(query, fleetOf({ pages }));
  const at = async (pins, role = "operator", readOnly = false) => String((await renderPage("artifact", { session: { name: role, role }, query, data: { ...data, pins }, readOnly })).html);
  const forms = (html) => [...sideOf(html).matchAll(/data-action="(artifact-(?:un)?pin)"|\/actions\/(artifact-(?:un)?pin)\//g)].map((m) => m[1] ?? m[2]);
  const pinned = await at({ pins: [pin] });
  assert.equal(factsOf(pinned).Pinned, "Pinned by ops, on every console's Home".replace("'", "&#39;"));
  assert.ok(forms(pinned).length > 0 && forms(pinned).every((a) => a === "artifact-unpin"), JSON.stringify(forms(pinned)));
  assert.ok(sideOf(pinned).includes(`value="${pin.id}"`), "the pin it takes away is this one");
  const free = await at({ pins: [{ ...pin, id: artifactPinId({ ...where, name: "other.html" }), name: "other.html" }] });
  assert.equal(factsOf(free).Pinned, "no");
  assert.ok(forms(free).length > 0 && forms(free).every((a) => a === "artifact-pin"));
  for (const [pins, role, readOnly] of [[{ pins: [pin] }, "viewer", false], [{ pins: [] }, "viewer", false], [{ pins: [pin] }, "operator", true], [{ pins: [] }, "operator", true], [{ unread: "ETIMEDOUT" }, "operator", false], [null, "operator", false]]) assert.deepEqual(forms(await at(pins, role, readOnly)), [], JSON.stringify([pins, role, readOnly]));
  for (const pins of [{ unread: "ETIMEDOUT" }, null, { pins: "x" }]) assert.equal(factsOf(await at(pins)).Pinned, "not known: the pins could not be read");
});

test("what a button may send is said where a page's own scripts run here, and nowhere else; a viewer and a read-only console are told that nothing is sent (issue #1360)", async () => {
  const query = { id: "gh-9575", name: "decisions.html", host: null };
  const ask = async (settings, { role = "operator", readOnly = false, name = query.name } = {}) => {
    const q = { ...query, name };
    const html = String((await renderPage("artifact", { session: { name: role, role }, query: q, data: await load(q, fleetOf(), { role }, settings), readOnly })).html);
    return html.slice(html.indexOf('id="p-wkpc-xask"'), html.indexOf('id="p-wkpc-xside"'));
  };
  const on = { renderHtml: true, scripts: true };
  const operator = await ask(on);
  for (const words of ["Nothing happens until you confirm it.", "Confirm is ready a second after the preview opens", "What a button may send", "Never a setup action", "One ask is open at a time", "Nothing is ever sent back to the page."]) assert.ok(operator.includes(words), words);
  assert.match(await ask(on, { role: "viewer" }), /Only an operator can confirm one, so nothing is sent\./);
  assert.match(await ask(on, { readOnly: true }), /This console is read-only, so nothing is sent\./);
  for (const quiet of [await ask({ renderHtml: true, scripts: false }), await ask({ renderHtml: false, scripts: false }), await ask(null), await ask(on, { name: "after.png" }), await ask(on, { name: "gone.txt" })]) assert.doesNotMatch(quiet, /When the page asks/);
});
