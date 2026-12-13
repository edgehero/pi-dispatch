/**
 * Issue #1192: a kept file inside the console (`/artifact`), drawn by the production page table over canned reads: the
 * ArtifactPage card's own file (triage's decisions.html and gh-9575's), each of this console's three settings, an image,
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
  files: [{ name: "decisions.html", size: 9_216, type: "text/plain", changedAt: iso(NOW - 30 * MIN), leftAt: null, keepUntil: null }],
});

const SETTINGS = Object.freeze({
  scripts: { renderHtml: true, scripts: true },
  render: { renderHtml: true, scripts: false },
  text: { renderHtml: false, scripts: false },
});

async function draw(query, { role = "operator", settings = SETTINGS.scripts, artifacts = { state: "kept", counts: RECORD.artifacts, files: RUN_FILES, dropped: {}, keepUntil: iso(NOW + 13 * 24 * 60 * MIN) }, pages = TRIAGE_PAGES, run = { record: RECORD, source: "local" } } = {}) {
  const parsed = parsePageQuery("artifact", new URLSearchParams(query));
  if (parsed.refusal) throw new Error(parsed.refusal);
  const fleet = { parkedCount: async () => 1, runById: async () => run, artifacts: async () => artifacts, residentPages: async () => pages };
  const data = await loadPageData("artifact", parsed.query, { now: () => NOW, env: {}, fleet, artifactSettings: () => settings, selfHost: () => "mini1" }, { role });
  return String((await renderPage("artifact", { session: role === "operator" ? OPERATOR : VIEWER, query: parsed.query, data })).html);
}

export const ARTIFACT_DRAW = Object.freeze({
  // The card: triage's decisions.html, kept on mini2, its scripts running sealed.
  "artifact.operator": () => draw("resident=triage&name=decisions.html&host=mini2"),
  "artifact.viewer": () => draw("resident=triage&name=decisions.html&host=mini2", { role: "viewer" }),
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
  // The host that keeps the resident's pages is busy sending other files.
  "artifact-elsewhere.operator": () => draw("resident=triage&name=decisions.html&host=mini2", { pages: { state: "elsewhere", host: "mini2", why: "busy" } }),
});

/** The states above, in the order the panel goldens draw them. */
export const ARTIFACT_PANEL_STATES = Object.freeze(Object.keys(ARTIFACT_DRAW));
