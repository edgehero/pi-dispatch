import { test } from "node:test";
import assert from "node:assert/strict";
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
