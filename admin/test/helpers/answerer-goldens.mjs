/** Synthetic reviewed sources; no deployment text or personal instructions enter screenshots or fixtures. */
import { answerConfigDigest, answerStandingSource } from "@edgehero/pi-dispatch/answerer";
import { fileFormValueDigest } from "../../src/file-form-fields.mjs";

export function answererFixture(now) {
  const standing = { id: "test-command", title: "Test command", text: "Run npm test for the complete suite.", projects: ["web"], repo: "github:acme/web" };
  const sources = [answerStandingSource(standing), { id: "b".repeat(64), kind: "repository", name: "docs/CONTRIBUTING.md", revision: "1".repeat(40), url: "https://github.com/acme/web/blob/1234567/docs/CONTRIBUTING.md" }];
  const rule = { id: "known-conventions", projects: ["web", "api"], categories: ["convention", "how-to", "decided"], confidence: 0.8, mode: "draft", flow: "draft-answer", model: "example/drafter", decisionModel: "example/decision", maxCostUsd: "0.05" };
  const meta = { v: 1, runId: "gh-6e1d", draftRunId: "gh-a07c", ruleId: rule.id, at: now - 120000, status: "drafted", draftExists: true, category: "convention", confidence: 0.86, probabilities: { convention: 0.86, "how-to": 0.03, decided: 0.02, product: 0.04, security: 0.01, money: 0.01, scope: 0.01, approval: 0.01, uncovered: 0.01 }, answerableConfidence: 0.91, sources, costUsd: 0.004 };
  const question = "Which command runs the whole suite?";
  const draft = "Run npm test for the complete suite. [standing:test-command]";
  const privateDraft = { meta, question, draft, sources, digest: answerConfigDigest({ question, draft, sources }) };
  const rows = [meta, { ...meta, runId: "gh-2f6a", draftRunId: "gh-91d4", status: "passed", draftExists: false, passReason: "category-disallowed", category: "product", confidence: 0.88, probabilities: { convention: 0.03, "how-to": 0.02, decided: 0.01, product: 0.88, security: 0.02, money: 0.01, scope: 0.01, approval: 0.01, uncovered: 0.01 }, sources: [], costUsd: 0.001 }, { ...meta, runId: "gh-5a02", draftRunId: "gh-old-draft", status: "sent", draftExists: false, by: "ops", sentBy: "ops", sentAt: now - 3600000, disposition: "as-drafted" }];
  return { state: "ok", partial: false, rules: [rule], standing: [{ ...standing, used: 2 }], rows, privateDraft, stats: { sent: 1, edited: 0, dropped: 0, passed: 1, jobs: 3, costUsd: 0.009, costPartial: false } };
}

export function answererParkedRows(now) {
  return [{ jobId: "gh-2f6a", project: "api", target: "acme/api#131", kind: "github", flow: "triage", host: "mini1", reason: "awaiting-input", ageMs: 26 * 60000, endedAt: new Date(now - 26 * 60000).toISOString(), pendingScan: { jobId: null } }, { jobId: "gh-6e1d", project: "web", target: "acme/web#512", kind: "github", flow: "fix", host: "mini2", reason: "awaiting-input", ageMs: 4 * 60000, endedAt: new Date(now - 4 * 60000).toISOString(), pendingScan: { jobId: null } }];
}

/** The same valid long labels feed the page golden and actual session/server browser fixture. */
export function answererLongNames(model) {
  const runId = `gh-${"a".repeat(190)}`;
  model.rows[0].runId = runId;
  model.standing[0].title = "s".repeat(159);
  const { used, ...standing } = model.standing[0];
  model.rows[0].sources[0] = answerStandingSource(standing);
  const repository = model.rows[0].sources[1];
  repository.name = `${"deep/".repeat(30)}CONTRIBUTING.md`;
  repository.id = answerConfigDigest({ kind: repository.kind, name: repository.name, revision: repository.revision });
  repository.url = `https://github.com/acme/web/blob/${repository.revision}/${repository.name}`;
  const unbroken = { ...repository, name: `${"x".repeat(190)}.md` };
  unbroken.id = answerConfigDigest({ kind: unbroken.kind, name: unbroken.name, revision: unbroken.revision });
  unbroken.url = `https://github.com/acme/web/blob/${unbroken.revision}/${unbroken.name}`;
  model.rows[0].sources.push(unbroken);
  const { question, draft, sources } = model.privateDraft;
  model.privateDraft.digest = answerConfigDigest({ question, draft, sources });
  return runId;
}

export async function renderAnswererState(state = "populated", role = "operator", { now, readOnly = false } = {}) {
  const { renderPage } = await import("../../src/console/pages.mjs");
  const model = answererFixture(now);
  // Issue #1357: the rules, what they did and the standing answers are the rules' own page; what one did with a question is
  // that question's row and its open task (`needs-goldens.mjs`, `task-goldens.mjs`).
  let page = "answer-rules";
  const parked = answererParkedRows(now);
  if (["run", "stale", "dropped"].includes(state)) page = "run";
  if (state === "empty") { model.rows = []; model.rules = []; model.standing = []; parked.length = 0; }
  if (state === "unavailable") { model.state = "unavailable"; model.partial = true; model.rows = []; }
  if (state === "partial") model.partial = true;
  // Issue #844: the store did not answer and neither did the snapshot; the rules and standing answers are the file's.
  if (state === "no-snapshot") { model.state = "unavailable"; model.partial = true; model.rows = []; }
  if (state === "shadow") { model.rules[0].mode = "classify"; model.rows[0].draftExists = false; model.rows[0].status = "passed"; model.rows[0].passReason = "classify-only"; }
  if (state === "pending") { model.rows[0].draftExists = false; model.rows[0].status = "pending"; }
  if (state === "refused") { model.rows[0].draftExists = false; model.rows[0].status = "failed"; model.rows[0].passReason = "cap-refused"; }
  if (state === "no-sources") { model.rows[0].draftExists = false; model.rows[0].status = "passed"; model.rows[0].passReason = "uncovered"; model.rows[0].sources = []; }
  if (state === "stale") { model.privateDraft = null; model.privateDraftProblem = "config-changed"; }
  if (state === "dropped") { model.privateDraft = null; model.rows[0].draftExists = false; model.rows[0].status = "dropped"; }
  if (state === "long-names") parked[1].jobId = answererLongNames(model);
  // Issue #1792: two rules, the second of which only sorts, each with what it did; three standing answers, one with a character nobody sees.
  if (["two", "sorts", "readonly"].includes(state)) {
    const did = { sent: 14, edited: 3, dropped: 1, passed: 6, jobs: 24, costUsd: 0.09, costPartial: false };
    model.rules = [{ ...model.rules[0], stats: did }, { ...model.rules[0], id: "billing-only", projects: ["billing"], mode: "classify", categories: ["decided"], stats: { ...did, sent: 0, edited: 0, dropped: 0, passed: 4, jobs: 5, costUsd: 0.004, costPartial: true } }];
    model.standing = [...model.standing, { id: "branches", title: "Names of branches", text: "type/short-slug, and never a person's name.", projects: ["web"], repo: "github:acme/web", used: 3 }, { id: "dates", title: "Dates in the API", text: "ISO 8601, always in UTC.\u200b", projects: ["api"], repo: "github:acme/api", used: 0 }];
  }
  const data = { now, env: {}, answerer: state === "no-snapshot" && role !== "operator" ? { state: model.state, partial: model.partial, rows: model.rows } : model, snapshot: state === "no-snapshot" ? null : { projects: { projects: [["web", ["github:acme/web"]], ["api", ["github:acme/api"]], ["billing", ["/srv/billing"]]].map(([id, members]) => ({ id, name: id, members })) }, parked, queue: { counts: {} }, hostBudgets: [] }, parkedChecks: Object.fromEntries(parked.map(p => [p.jobId, { ok: true }])) };
  // Issue #1293 (PR 7): the file's own read of the rules, which a person's form on the rules page changes.
  if (role === "operator" && !readOnly && ["rules", "empty", "two", "sorts"].includes(state)) data.fileForms = { watchRules: [], watchSources: [], answerRules: model.rules.map(({ stats, ...rule }) => ({ id: rule.id, rule, digest: fileFormValueDigest(rule) })) };
  if (page === "answer-rules") data.modelChoices = [{ id: "anthropic/claude-haiku-4-5" }, { id: "openrouter/typesafe/jev-1.13" }];
  const query = page === "run" ? { id: model.rows[0].runId } : state === "sorts" ? { rule: "billing-only" } : {};
  if (page === "run") Object.assign(data, { run: { record: { jobId: model.rows[0].runId, project: "web", host: "mini2", backend: "local", kind: "github", target: "acme/web#512", reason: "awaiting-input", outcome: "completed", startedAt: new Date(now - 600000).toISOString(), endedAt: new Date(now - 240000).toISOString() } }, chat: { state: "parked", mode: "reply", jobState: "completed" }, chatAnswer: { ok: true }, transcript: { exists: true, ended: true } });
  return String((await renderPage(page, { session: { name: role === "operator" ? "ops" : "watcher", role }, data, query, readOnly })).html);
}

const states = ["rules", "two", "sorts", "run", "stale", "dropped", "empty", "unavailable", "partial", "shadow", "long-names"];
const { NOW } = await import("../../../launch/fixture-deployment.mjs");
export const ANSWERER_DRAW = Object.fromEntries([...states.map(state => [`answerer-${state}.operator`, () => renderAnswererState(state, "operator", { now: NOW })]), ["answerer-no-snapshot.operator", () => renderAnswererState("no-snapshot", "operator", { now: NOW })], ["answerer-readonly.operator", () => renderAnswererState("readonly", "operator", { now: NOW, readOnly: true })]]);
export const ANSWERER_PANEL_STATES = Object.freeze(Object.keys(ANSWERER_DRAW));

/** Issue #1706: what agents wrote today is a fact of the audit page, Home's until its calm card. */
export const AGENT_WRITES_DRAW = Object.fromEntries(["populated", "partial", "unavailable"].map(state => [`agent-writes-${state}.operator`, async () => {
  const { renderPage } = await import("../../src/console/pages.mjs");
  const { FLEET_CARD_SNAPSHOT } = await import("./fleet-goldens.mjs");
  return String((await renderPage("audit", { session: { role: "operator", name: "ops" }, query: {}, data: { now: NOW, snapshot: FLEET_CARD_SNAPSHOT(), audit: { rows: [], next: null, chain: { state: "ok", through: null, from: null, damaged: null, suspect: null, checkedAt: NOW, unknown: 0 } }, agentWrites: { host: "mini1", count: state === "unavailable" ? null : 3, partial: state !== "populated", unavailable: state === "unavailable" } } })).html);
}]));
