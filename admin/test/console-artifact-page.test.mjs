// Issue #1192: a kept file opened inside the console (`/runs/kept`), its frame, and the links that open it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CONSOLE_ENV_KEYS, consoleConfig } from "../src/console/config.mjs";
import { SECURITY_HEADERS } from "../src/console/headers.mjs";
import { PAGES, loadPageData, pagePanels, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { PAGE_CSS } from "../src/console/page-css.mjs";
import { ARTIFACT_CSS, ARTIFACT_DESIGN_CSS } from "../src/console/artifact-css.mjs";
import { artifactStrip } from "../src/console/panels/artifact.mjs";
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
  assert.deepEqual(kept.artifactEntry, { state: "kept", name: "decisions.html", type: "text/plain", size: 9216, changedAt: "2026-12-03T09:05:00.000Z", host: "mini1", remote: false }, "a local file names its record's host, which Pin needs (issue #1192)");
  assert.deepEqual(kept.artifactSettings, { renderHtml: true, scripts: true });
  const remote = await load({ id: "gh-9575", name: "after.png", host: null }, fleetOf({ artifacts: { state: "kept", counts: RECORD.artifacts, files: FILES, dropped: {}, keepUntil: null, host: "mini2" } }));
  assert.deepEqual([remote.artifactEntry.state, remote.artifactEntry.host, remote.artifactEntry.remote], ["kept", "mini2", true]);
  assert.deepEqual((await load({ id: "gh-9575", name: "gone.txt", host: null })).artifactEntry, { state: "missing", host: null });
  assert.deepEqual((await load({ id: "gh-1", name: "a.txt", host: null }, fleetOf({ run: { missing: true } }))).artifactEntry, { state: "no-run" });
  assert.deepEqual((await load({ id: "gh-1", name: "a.txt", host: null }, fleetOf({ run: { unreadable: true } }))).artifactEntry, { state: "unread" });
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
    assert.match(html, /gh-9575&#39;s file on mini1 · updated <time[^>]*>2026-12-03 09:05 UTC<\/time> · 9 KB/);
    // Its address in data-src: the console's script loads it once its message listener is attached.
    assert.match(html, /<iframe class="ap-frame__if" data-src="\/api\/artifact\/frame\?id=gh-9575&amp;name=decisions\.html" sandbox="allow-scripts" referrerpolicy="no-referrer" title="decisions\.html" data-artifact-frame data-asked-by="id=gh-9575&amp;name=decisions\.html"><\/iframe>/);
    assert.doesNotMatch(html, /allow-same-origin/);
    assert.match(html, /Runs sealed: no cookie, no console, nothing loaded or sent by address\./);
    assert.match(html, /<a class="btn btn--ghost ap-dl" href="\/api\/artifact\?id=gh-9575&amp;name=decisions\.html" download="decisions\.html">Download<\/a>/);
    assert.match(html, /<a class="btn btn--sm btn--ghost" href="\/runs\/kept\?id=gh-9575&amp;name=decisions\.html">[\s\S]*?Reload<\/a>/, "Reload keeps the query");
  }
  const image = await draw({ ...query, name: "after.png" }, await load({ ...query, name: "after.png" }));
  assert.match(image.html, /<img class="ap-img ap-img--page" src="\/api\/artifact\?id=gh-9575&amp;name=after\.png" alt="after\.png">/);
  assert.doesNotMatch(image.html, /<iframe/);
  const other = await draw({ ...query, name: "trace.zip" }, await load({ ...query, name: "trace.zip" }));
  assert.match(other.html, /Neither text nor an image, so it is not drawn here: Download gives the file\./);
  assert.doesNotMatch(other.html, /<iframe/);
  const residentQuery = { resident: "triage", name: "decisions.html", host: "mini2" };
  const pages = { state: "kept", host: "mini2", readAt: "x", maxFiles: 20, files: [{ name: "decisions.html", size: 9216, type: "text/plain", changedAt: "2026-12-03T09:30:00.000Z", leftAt: null, keepUntil: null }], dropped: {} };
  const resident = await draw(residentQuery, await load(residentQuery, fleetOf({ pages })));
  assert.match(resident.html, /<a class="back" href="\/automation\/residents\/triage">/);
  assert.match(resident.html, /triage&#39;s page on mini2/);
  assert.match(resident.html, /data-src="\/api\/artifact\/frame\?resident=triage&amp;name=decisions\.html&amp;host=mini2"/);
  const missing = await draw({ ...query, name: "gone.txt" }, await load({ ...query, name: "gone.txt" }));
  assert.match(missing.html, /No longer kept: this host keeps no file of this name for gh-9575\./);
  assert.doesNotMatch(missing.html, /Download/);
  const agent = await draw(query, {}, "agent");
  assert.equal(agent.status, 403);
  assert.doesNotMatch(agent.html, /<iframe/);
});

test("the strip says what this console's two settings allow, in their own words (issue #1192)", () => {
  assert.match(String(artifactStrip({ renderHtml: true, scripts: true })), /Runs sealed: no cookie, no console, nothing loaded or sent by address\..*own scripts run here, in a frame with no origin of its own/);
  assert.match(String(artifactStrip({ renderHtml: true, scripts: false })), /Drawn as a page with no scripts, forms or loads\..*Turning on a kept page's scripts, on Settings/);
  assert.match(String(artifactStrip({ renderHtml: false, scripts: false })), /Shown as its text\..*Turning on kept HTML pages as pages, on Settings/);
  assert.match(String(artifactStrip(undefined)), /Shown as its text\./, "settings that were not read are the default");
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

test("the page's rules are the ArtifactPage card's own, copied intact and served on this page alone (issue #1192)", () => {
  const source = readFileSync(new URL("../../design/legacy/components/ArtifactPage/preview.html", import.meta.url), "utf8");
  const reference = /<style>([\s\S]*?)<\/style>/.exec(source)?.[1] ?? "";
  for (const rule of ARTIFACT_DESIGN_CSS.trim().split("\n")) assert.ok(reference.includes(rule), `on the card: ${rule}`);
  assert.equal(PAGE_CSS.artifact, ARTIFACT_CSS);
});

test("the page is not live, so its panel is drawn once and never swapped by the stream (issue #1192)", async () => {
  const data = await load({ id: "gh-9575", name: "decisions.html", host: null });
  const panels = await pagePanels("artifact", { query: { id: "gh-9575", name: "decisions.html", host: null }, data, session: { role: "viewer" } });
  assert.deepEqual(panels.map((p) => p.id), ["p-artifact"]);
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
