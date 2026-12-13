import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES, renderPage, pagePanels, parsePageQuery, loadPageData } from "../src/console/pages.mjs";
import { answerForm } from "../src/console/kit.mjs";
import { answererNotes, offeredAnswerDraft } from "../src/console/panels/answerer.mjs";
import { needsList } from "../src/console/panels/needs.mjs";
import { ANSWERER_CSS, ANSWERER_CSS_SHA256 } from "../src/console/answerer-css.mjs";
import { AGENT_POLICY_CSS } from "../src/console/agent-policy-css.mjs";
import { parseAuditQuery, auditQueryString, readAuditView } from "../src/console/audit-view.mjs";
import { answererFixture, answererParkedRows, renderAnswererState } from "./helpers/answerer-goldens.mjs";
import { drawnRules } from "./helpers/drawn-css.mjs";
import { openRequest } from "./helpers/open-request.mjs";
import { withoutShellSearch } from "./helpers/shell-search.mjs";

const AT = Date.parse("2026-10-31T12:00:00Z");

/** The open task of the fixture's question `jobId`, over `answerer`, and the Needs you list that names it (issue #1357). */
const rowsOf = (id) => answererParkedRows(AT).filter((p) => p.jobId === id);
const openTask = (id, answerer, opts = {}) => openRequest(rowsOf(id), { now: AT, ...opts, data: { parkedChecks: { [id]: { ok: true } }, answerer } });
const listOf = (answerer, role = "operator", readOnly = false) => String(needsList({ page: "parked", role, readOnly, query: {}, env: {}, now: AT, pages: PAGES, data: { answerer, snapshot: { parked: answererParkedRows(AT) }, parkedChecks: Object.fromEntries(answererParkedRows(AT).map((p) => [p.jobId, { ok: true }])) } }));

test("a drafted question says so on its row, and its open task draws the named evidence and probabilities, never question or draft bytes", () => {
  const fixture = answererFixture(AT);
  const id = fixture.rows.find((r) => r.draftExists).runId;
  const list = listOf(fixture);
  assert.match(list, /<small>Drafted for you<\/small>/);
  assert.ok(list.includes(`href="/run?id=${id}"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"></use></svg>Open the draft</a>`), list);
  const task = openTask(id, fixture);
  for (const page of [list, task]) for (const words of [fixture.privateDraft.question, fixture.privateDraft.draft]) assert.ok(!page.includes(words));
  assert.match(task, /docs\/CONTRIBUTING\.md/);
  assert.match(task, /convention, 0\.86, and answerable from its sources, 0\.91: both reach the rule&#39;s 0\.80/);
  assert.match(task, new RegExp(`href="/run\\?id=${id}"><svg[^]*?</svg>Open the draft</a>`));
  assert.match(task, /href="\/parked\/rules#narrow-known-conventions-convention">Don&#39;t draft these<\/a>/);
});

test("the classes a draft job weighed are drawn whole or not at all: a missing or malformed distribution is never made up", () => {
  const fixture = answererFixture(AT), id = fixture.rows[0].runId, meta = fixture.rows[0];
  const complete = openTask(id, fixture);
  assert.match(complete, /<b>What was decided<\/b><span>convention 0\.86<\/span>/);
  for (const [name, p] of Object.entries(meta.probabilities)) assert.match(complete, new RegExp(`<td>(?:<b>)?${name}(?:</b>)?</td><td class="num">${p.toFixed(2).replace(".", "\\.")}</td>`));
  for (const probabilities of [undefined, { convention: 0.86 }, { ...meta.probabilities, convention: 0.4 }, { ...meta.probabilities, surprise: 0 }]) {
    const old = openTask(id, { ...fixture, rows: [{ ...meta, probabilities }, ...fixture.rows.slice(1)] });
    assert.ok(!old.includes("What was decided") && old.includes("convention, 0.86"), "the recorded confidence still stands, and no distribution");
  }
  // A rule narrowed since the draft was made is not called reached.
  const stricter = openTask(id, { ...fixture, rules: fixture.rules.map((r) => ({ ...r, confidence: 0.9 })) });
  assert.match(stricter, /; the rule asks 0\.90 of both now/);
  assert.ok(!stricter.includes("both reach"));
});

test("a viewer's and an agent's page say a draft is ready and no more: no class, source, standing text, rule or action, even from a private shared load", () => {
  const fixture = answererFixture(AT);
  const id = fixture.rows.find((r) => r.draftExists).runId;
  for (const role of ["viewer", "agent"]) {
    const list = listOf(fixture, role), task = openTask(id, fixture, { role });
    assert.match(list, /<small>A draft is ready<\/small>/);
    assert.match(list, /was answered from a draft today, by ops\./);
    assert.match(task, /A draft is ready\. An operator reads and sends it\./);
    for (const canary of [fixture.privateDraft.question, fixture.privateDraft.draft, "CONTRIBUTING", "convention", "category-disallowed", "0.86", "standing-answer-add", "data-action", "textarea", "example/drafter", "/parked/rules"]) for (const page of [list, task]) assert.ok(!page.includes(canary), `${role}: ${canary}`);
  }
});

test("a read that failed is said under the list, each failure its own: the results, and a triggers file that does not load", async () => {
  const { ANSWERER_FILE_REFUSED, ANSWERER_READ_FAILURE, ANSWERER_VIEWER_UNREAD } = await import("../src/console/panels/answerer.mjs");
  const notes = (answerer, role = "operator") => answererNotes({ role, now: AT, data: { answerer } }).map(String);
  assert.deepEqual(notes({ state: "unavailable" }), [ANSWERER_READ_FAILURE]);
  assert.deepEqual(notes({ state: "configuration-unavailable", configuration: "invalid" }), [ANSWERER_FILE_REFUSED]);
  assert.deepEqual(notes({ state: "unavailable" }, "viewer"), [ANSWERER_VIEWER_UNREAD], "a viewer is told what is not known, never what to do");
  assert.deepEqual(notes({ state: "ok", rows: [] }), []);
  assert.deepEqual(answererNotes({ role: "operator", now: AT, data: {} }), [], "a deployment with no answer rule says nothing");
  // The results unread: nothing is said of one question, since nothing is known of it.
  assert.ok(!listOf({ ...answererFixture(AT), state: "unavailable" }).includes("Drafted for you"));
});

test("run answer prefill binds the exact retained source and refuses source-free, low-confidence or mismatched drafts", async () => {
  const fixture = answererFixture(AT);
  const view = { role: "operator", query: { id: fixture.privateDraft.meta.runId }, data: { answerer: fixture } };
  assert.equal(offeredAnswerDraft(view).draft, fixture.privateDraft.draft);
  for (const change of [draft => { draft.sources = []; draft.meta.sources = []; }, draft => { draft.meta.confidence = 0.79; }, draft => { draft.meta.category = "security"; }, draft => { draft.meta.runId = "wrong-run"; }]) {
    const bad = structuredClone(view); change(bad.data.answerer.privateDraft);
    assert.equal(offeredAnswerDraft(bad), null);
  }
  const page = await renderAnswererState("run", "operator", { now: AT });
  assert.match(page, /name="draftRunId" value="gh-a07c"/);
  assert.match(page, /name="draftDigest" value="[a-f0-9]{64}"/);
  assert.match(page, /name="text"[^>]*>Run npm test/);
  assert.match(page, /data-keep-standing/);
  assert.match(page, /name="repo" value="github:acme\/web"/);
  const stale = await renderAnswererState("stale", "operator", { now: AT });
  assert.match(stale, /This draft cannot be offered/);
  assert.match(stale, /the reviewed answer configuration changed/);
  assert.ok(!stale.includes(fixture.privateDraft.draft));
});

test("a helper run shows its private draft to an operator and can never prefill or attribute a helper reply", async () => {
  const fixture = answererFixture(AT), id = fixture.privateDraft.meta.draftRunId;
  const data = { now: AT, answerer: fixture, run: { record: { jobId: id, purpose: "answer-draft", answerDraft: { sourceRunId: fixture.privateDraft.meta.runId, ruleId: fixture.rules[0].id }, project: "web", kind: "github", target: "acme/web#512", reason: "awaiting-input", outcome: "completed", endedAt: new Date(AT - 60000).toISOString() } }, chat: { mode: "reply", state: "parked", jobState: "completed" }, chatAnswer: { ok: true }, transcript: { exists: false, ended: true } };
  const operator = String((await renderPage("run", { session: { name: "ops", role: "operator" }, query: { id }, data })).html);
  assert.ok(operator.includes(fixture.privateDraft.question)); assert.ok(operator.includes(fixture.privateDraft.draft));
  assert.ok(!operator.includes('data-action="parked-answer"'));
  assert.ok(operator.includes('the parked source run'));
  for (const role of ["viewer", "agent"]) {
    const page = String((await renderPage("run", { session: { name: role, role }, query: { id }, data })).html);
    for (const canary of [fixture.privateDraft.question, fixture.privateDraft.draft, "CONTRIBUTING", "Answer draft"]) assert.ok(!page.includes(canary), role);
  }
});

test("a manual answer sends no draft attribution and prefilled hostile text is escaped inside the textarea", () => {
  const plain = String(answerForm({ jobId: "gh-source", id: "answer", hint: "Review" }));
  assert.ok(!plain.includes("draftRunId"));
  const draft = String(answerForm({ jobId: "gh-source", id: "answer", hint: "Review", value: "</textarea><script>HOSTILE</script>", draft: { draftRunId: "gh-draft", digest: "a".repeat(64) } }));
  assert.ok(!draft.includes("<script>"));
  assert.match(draft, /&lt;\/textarea&gt;&lt;script&gt;HOSTILE/);
});

test("a read-only operator keeps sources and rule facts but has no answer, drop or adoption forms", async () => {
  const fixture = answererFixture(AT);
  const page = openTask(fixture.rows.find((r) => r.draftExists).runId, fixture, { readOnly: true });
  assert.match(page, /docs\/CONTRIBUTING\.md/);
  // The top line's search is the shell's, a GET to the runs page on every page (issue #1356); no form of this page's.
  const own = withoutShellSearch;
  assert.ok(!own(page).includes("<form"));
  const rules = await renderAnswererState("rules", "operator", { now: AT, readOnly: true });
  assert.match(rules, /example\/drafter/);
  assert.match(rules, /Only a person changes this rule, here/);
  assert.doesNotMatch(rules, /data-action="answer-rule-set"/, "a read-only console draws no rule form");
  assert.match(rules, /Remove convention/);
  assert.ok(!own(rules).includes("<form"));
});

test("the rule detail route is operator-only, has no query authority and stays navigable without scripts", async () => {
  assert.deepEqual(parsePageQuery("answer-rules", "").query, {});
  assert.ok(parsePageQuery("answer-rules", "mode=send").refusal);
  for (const role of ["viewer", "agent"]) assert.equal((await renderPage("answer-rules", { session: { role }, data: { now: AT }, query: {} })).status, 403);
  const page = await renderAnswererState("rules", "operator", { now: AT });
  assert.match(page, /<fieldset data-answerer-control disabled>/);
  assert.match(page, /<noscript>/);
  assert.match(page, /Reading and navigation work without JavaScript/);
});

test("the rules' page says who answered from a draft in one sentence, a draft run's way in words, and an unread result of no question it does not show", async () => {
  const page = await renderAnswererState("shadow", "operator", { now: AT });
  assert.match(page, /<p><a class="link code" href="\/run\?id=gh-5a02">gh-5a02<\/a> was answered from a draft today, by ops, as drafted\.<\/p>/, "its run and its words are one line");
  const { answerRulesPage, ANSWERER_VIEWER_UNREAD } = await import("../src/console/panels/answerer.mjs");
  const failed = String(answerRulesPage({ role: "operator", now: AT, query: {}, data: { answerer: { state: "unavailable", rules: [] } } }));
  assert.ok(failed.includes(ANSWERER_VIEWER_UNREAD) && !failed.includes("These questions"), "no question is listed here");
  const passed = answererFixture(AT).rows.find((r) => r.passReason && r.draftRunId);
  assert.match(openTask(passed.runId, answererFixture(AT)), new RegExp(`<a class="link" href="/run\\?id=${passed.draftRunId}">Open draft run</a>`), "words, not an id in code type");
});

test("the action capability CSS is an exact copy of its generator's, and the answerer's of every rule of its own the pages still draw", () => {
  const source = readFileSync(new URL("../../design/tools/gen_answerer.py", import.meta.url), "utf8");
  const css = source.match(/^CSS = """([\s\S]*?)"""/m)[1];
  const extra = [...source.matchAll(/^CSS \+= """([\s\S]*?)"""/gm)].map(m => m[1]).join("");
  const variants = source.match(/^VARIANT_CSS = """([\s\S]*?)"""/m)[1];
  // Issue #1357: the Parked page's own parts of that card are gone from the console, so their rules are not served either.
  const panel = readFileSync(new URL("../src/console/panels/answerer.mjs", import.meta.url), "utf8");
  const drawn = new Set([...(panel.match(/\b(?:pa|wb|pap|pav)-[\w-]+/g) ?? []).map((c) => `.${c}`), "#p-answer-draft"]);
  assert.equal(ANSWERER_CSS, drawnRules(css + extra + variants, /^(?:\.(?:pa|wb|pap|pav)-|#p-)/, drawn));
  for (const gone of [".pa-q", ".pa-draft__t", ".pa-why", ".wb-p", ".pav-grid", "#p-answered"]) assert.ok(!ANSWERER_CSS.includes(`${gone} `) && !ANSWERER_CSS.includes(`${gone}{`), gone);
  const actions = readFileSync(new URL("../../design/tools/gen_components.py", import.meta.url), "utf8");
  assert.equal(AGENT_POLICY_CSS, actions.match(/^AGENT_POLICY_CSS = """([\s\S]*?)"""/m)[1]);
  assert.equal(createHash("sha256").update(ANSWERER_CSS).digest("hex"), ANSWERER_CSS_SHA256);
});

test("agent audit filter is native, closed, preserved in cursors and isolates roles sharing one name", async () => {
  const q = parseAuditQuery("role=agent&who=ops&action=write-applied").query;
  assert.equal(q.role, "agent");
  assert.equal(auditQueryString(q, { before: "2026-10:3" }), "before=2026-10%3A3&who=ops&role=agent&action=write-applied");
  assert.ok(parseAuditQuery("role=SECRET").refusal && !parseAuditQuery("role=SECRET").refusal.includes("SECRET"));
  assert.ok(parseAuditQuery("role=agent&role=operator").refusal);
  assert.ok(parseAuditQuery("role=agent&seq=2").refusal);
  const entries = [{ seq: 3, actor: { name: "ops", role: "operator" }, action: "write-applied", outcome: "ok" }, { seq: 2, actor: { name: "ops", role: "agent" }, action: "write-applied", outcome: "ok" }, { seq: 1, actor: { name: "ops", role: "agent" }, action: "write", outcome: "refused" }];
  const read = await readAuditView({ query: q, read: async () => ({ rows: entries, positions: ["2026-10:3", "2026-10:2", "2026-10:1"], next: null }), verify: async () => ({ ok: true, rows: 3, startsAt: null, last: { file: "2026-10.jsonl", line: 3, seq: 3 }, files: [{ file: "2026-10.jsonl", seq: 1, rows: 3 }] }) });
  assert.deepEqual(read.rows.map(row => row.entry.seq), [2]);
});

test("trusted shared live loads keep the operator draft while viewer, agent and unspecified requests never ask for private bytes", async () => {
  const calls = [];
  const deps = { now: () => AT, answerer: { read: async request => { calls.push(request); return {}; } }, fleet: { runById: async () => ({ missing: true }) } };
  for (const who of [{ role: "operator" }, { live: true }, { role: "viewer" }, { role: "agent" }, {}, { live: true, role: "viewer" }, { live: true, role: "agent" }]) await loadPageData("run", { id: "gh-source" }, deps, who);
  // Each read is also handed the page's deadline (`within`, issue #988), a function and no part of what is asked for.
  assert.deepEqual(calls.map((request) => typeof request.within), new Array(7).fill("function"));
  const asked = calls.map(({ within, ...request }) => request);
  assert.deepEqual(asked.slice(0, 2), [{ role: "operator", runId: "gh-source" }, { role: "operator", runId: "gh-source" }]);
  assert.deepEqual(asked.slice(2), [{ role: "viewer" }, { role: "agent" }, { role: "viewer" }, { role: "viewer" }, { role: "agent" }]);
});

test("every pass reason the worker records has words for a person, the choice question's among them (#1165)", async () => {
  const { ANSWER_REASONS } = await import("@edgehero/pi-dispatch/answerer");
  const { ANSWERER_PASS_WORDS } = await import("../src/console/panels/answerer.mjs");
  for (const reason of ANSWER_REASONS) assert.ok(Object.hasOwn(ANSWERER_PASS_WORDS, reason), reason);
  assert.equal(ANSWERER_PASS_WORDS["choice-question"], "it asks a person to pick one of its named choices");
});
