import assert from "node:assert/strict";
import { test } from "node:test";
import { roadmapUpdateText, runSession, viewProposalText } from "../src/console/panels/run.mjs";

// Issue #1254: a roadmap job's update on its run page, and nothing new on any other run's.

const view = (record) => ({ data: { run: { record, source: "local" } }, role: "operator", now: Date.parse("2026-12-06T12:00:00Z") });
const base = { jobId: "cron:roadmap-web:1", outcome: "completed", reason: null, startedAt: "2026-12-06T06:00:00Z", endedAt: "2026-12-06T06:02:00Z" };

test("a roadmap job's run says what its update became: applied with counts, proposed, or refused with the rule it broke (#1254)", () => {
  assert.equal(roadmapUpdateText({ project: "web", outcome: "applied", reason: null, applied: 3, requests: 1 }), "project web, applied, 3 applied, 1 waiting for you");
  assert.equal(roadmapUpdateText({ project: "web", outcome: "proposed", reason: null, proposed: 4, requests: 0 }), "project web, proposed, 4 proposed");
  const refused = roadmapUpdateText({ project: "web", outcome: "refused", reason: "plan-invalid", field: "lanes.now", rule: "unknown-ref" });
  assert.match(refused, /^project web, refused \(plan-invalid\): The update broke a rule of the roadmap format/);
  assert.match(refused, /The field lanes\.now broke the unknown-ref rule\.$/);
  const html = String(runSession(view({ ...base, roadmapUpdate: { project: "web", outcome: "applied", reason: null, id: "0123456789abcdef", applied: 2 } })));
  assert.match(html, /<dt>Roadmap<\/dt><dd>project web, applied, 2 applied<\/dd>/);
  assert.match(html, /<dt>Roadmap id<\/dt><dd><span class="mono">0123456789abcdef<\/span><\/dd>/);
  const other = String(runSession(view(base)));
  assert.ok(!other.includes("Roadmap"), "no roadmap row on any other run");
});

test("the run page says what became of the view a job proposed, in closed words and ids (#1328)", () => {
  assert.equal(viewProposalText({ project: "web", outcome: "proposed", reason: null, view: "lag" }), "lag, project web: waits for a person to adopt it");
  assert.equal(viewProposalText({ project: "web", outcome: "unchanged", reason: null, view: "lag" }), "lag, project web: the project has the same one already");
  const refused = viewProposalText({ project: "web", outcome: "refused", reason: "view-invalid", field: "filter" });
  assert.match(refused, /^project web: refused \(view-invalid\): The view the job proposed broke a rule of a view.* The field is filter\.$/);
  const base = { jobId: "gh-1", kind: "github", target: "acme/web#1", outcome: "completed", reason: "completed" };
  assert.ok(String(runSession(view({ ...base, viewProposal: { project: "web", outcome: "proposed", reason: null, view: "lag" } }))).includes("Proposed view"));
  assert.ok(!String(runSession(view(base))).includes("Proposed view"));
});
