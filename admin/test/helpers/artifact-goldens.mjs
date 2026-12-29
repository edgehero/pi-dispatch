/**
 * Issue #1192: a kept file inside the console (`/runs/kept`), drawn by the production page table over canned reads: the
 * WorkKeptPageCalm card's own file (triage's decisions.html and gh-9575's), each of this console's three settings, an image,
 * and the states the page says instead of the file. The manifests are as the readers answer them; the page reads no
 * bytes, so none are needed: the frame asks `/api/artifact/frame` for them in the browser.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../../src/console/pages.mjs";

const OPERATOR = Object.freeze({ id: "s-artifact-goldens-operator", name: "ops", role: "operator" });
const VIEWER = Object.freeze({ id: "s-artifact-goldens-viewer", name: "watcher", role: "viewer" });
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();

const RECORD = Object.freeze({ jobId: "gh-9575", host: "mini1", artifacts: { kept: 3, bytes: 206_438, dropped: {} } });
const RUN_FILES = Object.freeze([
  { name: "after.png", size: 188_621, type: "image/png", sha256: "a".repeat(64), scrubbed: false },
  { name: "e2e-report.txt", size: 6_246, type: "text/plain", sha256: "b".repeat(64), scrubbed: true },
  { name: "report.html", size: 11_571, type: "text/plain", sha256: "c".repeat(64), scrubbed: true },
]);
const TRIAGE_PAGES = Object.freeze({
  state: "kept", readAt: iso(NOW - 2 * MIN), maxFiles: 20, dropped: {}, host: "mini2",
  files: [
    { name: "decisions.html", size: 9_216, type: "text/plain", changedAt: iso(NOW - 30 * MIN), leftAt: null, keepUntil: null },
    { name: "inbox.html", size: 12_288, type: "text/plain", changedAt: iso(NOW - 120 * MIN), leftAt: null, keepUntil: null },
    { name: "by-label.png", size: 90_112, type: "image/png", changedAt: iso(NOW - 21 * 60 * MIN), leftAt: null, keepUntil: null },
    { name: "report-1-dec.html", size: 38_912, type: "text/plain", changedAt: iso(NOW - 7 * 24 * 60 * MIN), leftAt: iso(NOW - 2 * 24 * 60 * MIN), keepUntil: iso(NOW + 12 * 24 * 60 * MIN) },
  ],
});
const NO_PINS = Object.freeze({ pins: [], unreadable: 0 });
/** triage's decisions.html on Home, pinned by `by`. */
const pinned = (by) => ({ pins: [{ id: "resident|mini2|triage|decisions.html", kind: "resident", host: "mini2", subject: "triage", name: "decisions.html", type: "text/plain", by, at: NOW - 60 * MIN }], unreadable: 0 });
/** Issue #1405: gh-9575's files with one its request named, which an operator alone is told of. */
const WITH_REQUEST = Object.freeze({ state: "kept", counts: { ...RECORD.artifacts, kept: 4 }, files: RUN_FILES, requestFiles: [{ name: "test-report.png", size: 41_232, type: "image/png", sha256: "d".repeat(64), scrubbed: false }], dropped: {}, keepUntil: iso(NOW + 13 * 24 * 60 * MIN) });
const LONG_NAME = `${"a-kept-file-with-a-long-name-".repeat(2)}x.html`;

const SETTINGS = Object.freeze({
  scripts: { renderHtml: true, scripts: true },
  render: { renderHtml: true, scripts: false },
  text: { renderHtml: false, scripts: false },
});

async function draw(query, { role = "operator", settings = SETTINGS.scripts, artifacts = { state: "kept", counts: RECORD.artifacts, files: RUN_FILES, dropped: {}, keepUntil: iso(NOW + 13 * 24 * 60 * MIN) }, pages = TRIAGE_PAGES, run = { record: RECORD, source: "local" }, pins = NO_PINS, readOnly = false } = {}) {
  const parsed = parsePageQuery("artifact", new URLSearchParams(query));
  if (parsed.refusal) throw new Error(parsed.refusal);
  const fleet = { parkedCount: async () => 1, runById: async () => run, artifacts: async () => artifacts, residentPages: async () => pages };
  const data = await loadPageData("artifact", parsed.query, { now: () => NOW, env: {}, fleet, artifactSettings: () => settings, selfHost: () => "mini1", pins: { read: async () => pins } }, { role });
  return String((await renderPage("artifact", { session: role === "operator" ? OPERATOR : VIEWER, query: parsed.query, data, readOnly })).html);
}

export const ARTIFACT_DRAW = Object.freeze({
  // The card: triage's decisions.html, kept on mini2, its scripts running sealed.
  "artifact.operator": () => draw("resident=triage&name=decisions.html&host=mini2", { pins: pinned({ role: "operator", who: "ops" }) }),
  "artifact.viewer": () => draw("resident=triage&name=decisions.html&host=mini2", { role: "viewer", pins: pinned({ role: "operator", who: "ops" }) }),
  // A run's HTML report, on a console that draws pages with no scripts, and on one that shows them as text.
  "artifact-run-render.operator": () => draw("id=gh-9575&name=report.html", { settings: SETTINGS.render }),
  "artifact-run-text.operator": () => draw("id=gh-9575&name=report.html", { settings: SETTINGS.text }),
  // An image is drawn whole; it is never framed.
  "artifact-image.operator": () => draw("id=gh-9575&name=after.png"),
  // A run whose files its host's retention removed, and a name the manifest does not list.
  "artifact-expired.operator": () => draw("id=gh-40a1&name=report.html", { run: { record: { ...RECORD, jobId: "gh-40a1" }, source: "local" }, artifacts: { state: "expired", counts: RECORD.artifacts } }),
  "artifact-missing.operator": () => draw("id=gh-9575&name=trace.html"),
  // Issue #1405: a file the run's request named, as anyone but an operator opens its address.
  "artifact-request.viewer": () => draw("id=gh-9575&name=test-report.png", { role: "viewer", artifacts: { state: "kept", counts: { ...RECORD.artifacts, kept: 4 }, files: RUN_FILES, requestFiles: [{ name: "test-report.png", size: 59_392, type: "image/png", sha256: "d".repeat(64), scrubbed: false, request: true }], dropped: {}, keepUntil: iso(NOW + 13 * 24 * 60 * MIN) } }),
  // Issue #1271: a file of an attempt on this host, where the run's record is of another's whose request shows images.
  "artifact-doubt.viewer": () => draw("id=gh-9575&name=after.png&host=mini1", { role: "viewer", artifacts: { state: "kept", counts: RECORD.artifacts, files: [], requestFiles: RUN_FILES, requestDoubt: "images", dropped: {}, keepUntil: null, host: "mini1" } }),
  "artifact-doubt.operator": () => draw("id=gh-9575&name=after.png&host=mini1", { artifacts: { state: "kept", counts: RECORD.artifacts, files: [], requestFiles: RUN_FILES, requestDoubt: "images", dropped: {}, keepUntil: null, host: "mini1", clockAhead: true } }),
  // Issue #1360: the same run as an operator opens it, whose list of what is kept with it names that file; and the file itself,
  // which offers no Pin.
  "artifact-request-beside.operator": () => draw("id=gh-9575&name=report.html", { artifacts: WITH_REQUEST }),
  "artifact-request-beside.viewer": () => draw("id=gh-9575&name=report.html", { role: "viewer", artifacts: WITH_REQUEST }),
  "artifact-request-file.operator": () => draw("id=gh-9575&name=test-report.png", { artifacts: WITH_REQUEST }),
  // Pinned by the always-on automation itself, on a console that takes no change; a download; the pins not read.
  "artifact-readonly.operator": () => draw("resident=triage&name=decisions.html&host=mini2", { readOnly: true, pins: pinned({ role: "resident", who: "triage" }) }),
  "artifact-download.operator": () => draw("id=gh-9575&name=trace.zip", { pins: { unread: "ETIMEDOUT" }, artifacts: { ...WITH_REQUEST, requestFiles: [], files: [...RUN_FILES, { name: "trace.zip", size: 4_096, type: "application/octet-stream", sha256: "e".repeat(64), scrubbed: false }] } }),
  // A run nothing keeps a record of, a read that failed, and names with nowhere to break, more of them than are listed.
  "artifact-no-run.operator": () => draw("id=gh-0000&name=report.html", { run: { missing: true }, artifacts: { state: "expired", counts: {} } }),
  // Files that outlived their run's record, on this host and on one that does not answer.
  "artifact-no-record.operator": () => draw("id=gh-9575&name=report.html", { run: { missing: true }, artifacts: { ...WITH_REQUEST, files: [...RUN_FILES, ...Array.from({ length: 6 }, (_, i) => ({ name: `step-${i + 1}.png`, size: 20_480, type: "image/png", sha256: "f".repeat(64), scrubbed: false }))] } }),
  "artifact-no-record-away.viewer": () => draw("id=gh-9575&name=report.html&host=mini2", { role: "viewer", run: { missing: true }, artifacts: { state: "elsewhere", host: "mini2", why: "not-running" } }),
  "artifact-unread.viewer": () => draw("id=gh-9575&name=report.html", { role: "viewer", run: { unreadable: true }, artifacts: { state: "unreadable", counts: {} } }),
  "artifact-long-names.operator": () => draw(`id=gh-9575&name=${LONG_NAME}`, { artifacts: { ...WITH_REQUEST, requestFiles: [], files: Array.from({ length: 11 }, (_, i) => ({ name: i === 0 ? LONG_NAME : `${i}-${LONG_NAME.slice(3)}`, size: 9_216, type: "text/plain", sha256: "f".repeat(64), scrubbed: false })) } }),
  // The host that keeps the resident's pages is busy sending other files.
  "artifact-elsewhere.operator": () => draw("resident=triage&name=decisions.html&host=mini2", { pages: { state: "elsewhere", host: "mini2", why: "busy" } }),
});

/** The states above, in the order the panel goldens draw them. */
export const ARTIFACT_PANEL_STATES = Object.freeze(Object.keys(ARTIFACT_DRAW));
