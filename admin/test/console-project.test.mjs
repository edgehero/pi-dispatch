import { test } from "node:test";
import assert from "node:assert/strict";
import { projectSpend, projectRecent } from "../src/console/panels/project.mjs";
import { projectRunsHere } from "../src/console/panels/project-settings.mjs";
import { projectSizeAction } from "../src/project-view.mjs";
import { reasonWords } from "../src/words.mjs";
import { parseDocument as parsePage } from "./helpers/script-dom.mjs";

const NOW = Date.parse("2026-10-30T12:00:00Z");
const DAY = 86_400_000;
const parseDocument = (markup) => parsePage(`<html><body>${markup}</body></html>`);
function fixture() {
  const call = 'dispatch_limit_edit {"index":2,"memory":"4g","cpus":2}';
  return { id: "billing", state: "ready", now: NOW, project: { id: "billing", name: "Billing" }, members: [{ label: "github:acme/billing", local: false, count: 5, last: null }], memberInput: "github:acme/billing", editRefusal: null, deleteRefusal: null, size: { memMiB: 8192, cpuCenti: 400 }, spend: { window: "week", settledMicros: 6_100_000, heldMicros: 2_000_000, usedMicros: 8_100_000, shareMicros: 25_000_000, envelope: true }, sizing: { memory: { current: 8192, suggested: 4096, reason: "oversized" }, cpu: { current: 400, suggested: 200, reason: "underused" }, call, action: projectSizeAction(call, "billing"), words: { memory: "p95 peak 2g", cpu: "p95 0.9 cores", cpuFact: "the median run was held back 4% of its time by this host's CPU ceiling, which a job's cpus do not change" }, series: [{ at: NOW - 20 * DAY, peakMiB: 1024, sizeMiB: 8192, oom: false }, { at: NOW - 10 * DAY, peakMiB: 2048, sizeMiB: 4096, oom: true }] } };
}
const view = (projectView, extra = {}) => ({ role: "operator", readOnly: false, data: { projectView }, ...extra });

test("spend meter is held-inclusive while headline settles and held are separate", () => {
  const markup = String(projectSpend(view(fixture())));
  assert.match(markup, /\$6\.10/);
  assert.match(markup, /\$2\.00/);
  assert.match(markup, /\$8\.10/);
  assert.match(markup, /aria-valuenow="32"/);
  assert.match(markup, /width="32\.4%"/);
});

test("known total spend leads an unknown held split and the numeric meter remains held-inclusive", () => {
  const p = fixture();
  Object.assign(p.spend, { usedMicros: 13_340_000, settledMicros: null, heldMicros: null, heldIncomplete: true, heldKnownMicros: 0, shareMicros: 39_550_000 });
  const markup = String(projectSpend(view(p)));
  const doc = parseDocument(markup);
  assert.equal(doc.querySelector(".proj-kv b").textContent, "$13.34");
  assert.match(doc.querySelector(".proj-kv").textContent, /spent and held, of a \$39\.55 share/);
  assert.equal(doc.querySelector(".proj-meter-label").textContent, "$13.34 / $39.55");
  assert.match(markup, /split between spent and held is unknown/);
  assert.equal(doc.querySelector('[role="meter"]').getAttribute("aria-valuenow"), "34");
  Object.assign(p.spend, { usedMicros: null, settledMicros: null, shareMicros: null });
  assert.equal(parseDocument(String(projectSpend(view(p)))).querySelector(".proj-kv b").textContent, "unknown", "an unread total is never invented from incomplete holds");
  Object.assign(p.spend, { envelope: false, settledMicros: 3_400_000 });
  const noEnvelope = parseDocument(String(projectSpend(view(p))));
  assert.equal(noEnvelope.querySelector(".proj-kv b").textContent, "$3.40");
  assert.equal(noEnvelope.querySelector('[role="meter"]'), null);
  assert.match(noEnvelope.textContent, /no envelope, so no share/);
});

test("the worst run uses one catalog short reason and never a supplied diagnostic paragraph", () => {
  const p = fixture();
  Object.assign(p, { triggers: [], triggersKnown: true });
  p.runs24h = { total: 1, counts: { cancelled: 1 }, inLine: 0, worst: { jobId: "gh-stop", host: "build3", outcome: "cancelled", reason: "operator-cancel", reasonSentence: "PRIVATE_DIAGNOSTIC. Three more sentences. A raw tool error." } };
  const markup = String(projectRunsHere(view(p)));
  assert.match(markup, /class="wf-say tone-idle"/);
  const line = parseDocument(markup).querySelector(".wf-say").textContent.trim();
  const short = reasonWords("operator-cancel").short;
  assert.equal(line, `Worst: gh-stop cancelled on build3: ${short.charAt(0).toLowerCase() + short.slice(1)}.`);
  assert.doesNotMatch(markup, /PRIVATE_DIAGNOSTIC|Three more sentences|A raw tool error/);
  p.runs24h.worst.outcome = "refused";
  p.runs24h.worst.reason = "egress-proxy-missing";
  assert.match(String(projectRunsHere(view(p))), /class="wf-say tone-refused"/);
  assert.match(String(projectRunsHere(view(p))), /its allowlist proxy is not on this host/);
  assert.doesNotMatch(String(projectRunsHere(view(p))), /this deployment runs jobs behind an egress policy/);
  p.runs24h.worst.reason = "unpublished-new-reason";
  assert.match(String(projectRunsHere(view(p))), /no reason is published/);
  assert.doesNotMatch(String(projectRunsHere(view(p))), /PRIVATE_DIAGNOSTIC|unpublished-new-reason/);
});

test("project badges reuse the Runs vocabulary", () => {
  const p = fixture();
  p.recent = ["completed", "refused", "cancelled", "awaiting-input"].map((outcome, i) => ({ jobId: `gh-${i}`, target: "acme/billing#1", outcome, at: NOW, micros: 0 }));
  const recent = String(projectRecent(view(p)));
  for (const label of ["Completed", "Refused", "Cancelled", "Awaiting input"]) assert.match(recent, new RegExp(`>${label}</span>`));
  assert.match(recent, /href="\/run\?id=gh-0"/);
});

test("Recent's stacked rows keep each run's target, outcome, instant and exact cost together", () => {
  const p = fixture();
  p.recent = [{ jobId: "gh-recent", target: "acme/billing#97", outcome: "refused", at: NOW - 1_000, micros: 240_000, costFloor: true }];
  p.totalRuns = 8;
  const markup = String(projectRecent(view(p)));
  assert.match(markup, /class="tbl tbl--stack tbl--mk"/);
  const row = markup.match(/<tbody><tr>([\s\S]*?)<\/tr><\/tbody>/)?.[1];
  assert.ok(row);
  assert.match(row, /href="\/run\?id=gh-recent"/);
  assert.match(row, /acme\/billing#97/);
  assert.match(row, />Refused<\/span>/);
  assert.match(row, /data-l="Ended".*datetime="2026-10-30T11:59:59\.000Z"/);
  assert.match(row, /data-l="Cost">at least <span title="\$0\.24">\$0\.24<\/span>/);
  assert.match(markup, /All 8 in Runs, filtered to billing/);
});

test("money stays readable at two decimals while each title retains the exact micro-dollar amount", () => {
  const p = fixture();
  p.spend.settledMicros = 6_123_456;
  p.spend.heldMicros = 2_654_321;
  p.spend.usedMicros = 8_777_777;
  p.spend.shareMicros = 25_987_654;
  const markup = String(projectSpend(view(p)));
  assert.match(markup, /<span title="\$6\.123456">\$6\.12<\/span>/);
  assert.match(markup, /<span title="\$2\.654321">\$2\.65<\/span>/);
  assert.match(markup, /<span title="\$25\.987654">\$25\.99<\/span>/);
  assert.ok(!markup.includes("&lt;span"), "formatted fragments are never stringified into visible markup");
});

