import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES, renderPage, pagePanels, parsePageQuery, loadPageData } from "../src/console/pages.mjs";
import { requestForm } from "../src/console/kit.mjs";
import { requestFull } from "../src/console/panels/request.mjs";
import { answerRules, standingAnswers } from "../src/console/panels/rules.mjs";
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
  // It opens on the task's own page, where the draft fills the answer.
  const opens = `/tasks/${encodeURIComponent(`github:${rowsOf(id)[0].target}`)}?draft=open`;
  assert.ok(list.includes(`href="${opens}"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"></use></svg>Open the draft</a>`), list);
  const task = openTask(id, fixture);
  for (const page of [list, task]) for (const words of [fixture.privateDraft.question, fixture.privateDraft.draft]) assert.ok(!page.includes(words));
  assert.match(task, /docs\/CONTRIBUTING\.md/);
  assert.match(task, /convention, 0\.86, and answerable from its sources, 0\.91: both reach the rule&#39;s 0\.80/);
  assert.ok(task.includes(`href="${opens}"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"></use></svg>Open the draft</a>`), task);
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
  // Issue #1357: the run page draws the draft in its request and leads to the task's own page, where it fills the answer.
  assert.match(page, /Drafted for you[^]*Run npm test[^]*href="\/tasks\/github%3Aacme%2Fweb%23512\?draft=open">[^]*Open the draft/);
  assert.match(page, /data-action="answer-draft-drop"[^]*name="draftRunId" value="gh-a07c"/);
  assert.ok(!page.includes('data-action="parked-answer"'), "no answer is drawn until the draft is opened or left aside");
  const record = { kind: "github", target: "acme/web#512", jobId: fixture.privateDraft.meta.runId, project: "web", parkedAt: AT - 60_000, answered: false, chainCount: 0, pendingScan: { jobId: null }, question: null };
  const onTask = (draft) => String(requestFull(record, { role: "operator", readOnly: false, now: AT, env: {}, query: { draft }, pages: PAGES, data: { answerer: fixture, parkedChecks: { [record.jobId]: { ok: true } } } }, { id: "ans", at: () => "/tasks/x" }));
  const opened = onTask("open");
  assert.match(opened, /name="draftRunId" value="gh-a07c"/);
  assert.match(opened, /name="draftDigest" value="[a-f0-9]{64}"/);
  assert.match(opened, /name="text"[^>]*>Run npm test/);
  assert.match(opened, /data-keep-standing/);
  assert.match(opened, /name="repo" value="github:acme\/web"/);
  const own = onTask("own");
  assert.match(own, /data-action="parked-answer"/);
  assert.ok(!own.includes('name="draftDigest"') && !/name="text"[^>]*>Run npm test/.test(own), "an answer of one's own names no draft");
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
  const form = (over) => String(requestForm({ id: "answer", submit: "Send answer", words: [{ label: "Your answer", ...over.words }], hidden: [["jobId", "gh-source"], ...(over.hidden ?? [])] }));
  assert.ok(!form({}).includes("draftRunId"));
  const draft = form({ words: { value: "</textarea><script>HOSTILE</script>" }, hidden: [["draftRunId", "gh-draft"], ["draftDigest", "a".repeat(64)]] });
  assert.match(draft, /name="draftRunId" value="gh-draft"/);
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
  assert.match(rules, /Remove convention; every other field stays\./);
  assert.match(rules, /<button type="button" aria-pressed="false" disabled>Classify only<\/button>/, "its level is told, and nothing here changes it");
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

test("the answer rules' page is the card's: what each rule drafts, how its drafts did, how much it may do, each change a person's preview; nothing for a viewer", async () => {
  const page = await renderAnswererState("rules", "operator", { now: AT });
  const rule = page.slice(page.indexOf('id="p-wt-rule" data-panel>'), page.indexOf('id="p-wt-standing" data-panel>'));
  const at = (...words) => words.map((w) => { const i = rule.indexOf(w); assert.ok(i >= 0, w); return i; });
  const order = at("Draft answers for web and api from what is already decided.", "Last 30 days", "How much it may do", "Never", "Don&#39;t draft questions like this", "Sent from a draft today", "The rule as its file holds it", "Change the rule", "Only a person changes this rule, here", "Add a rule");
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "in the card's order");
  assert.match(rule, /<dt>May draft<\/dt><dd>conventions, how-to and what is already decided, each at 0\.80 or more<\/dd>/);
  assert.match(rule, /sent by ops as drafted<\/span><span class="muted"><time [^>]*>\d+[mh] ago<\/time><\/span>/);
  const value = (form, name) => JSON.parse(new RegExp(`name="${name}" value="([^"]*)"`).exec(form)[1].replace(/&quot;/g, '"'));
  const forms = [...rule.matchAll(/<form[^]*?data-action="answer-rule-set"[^]*?<\/form>/g)].map((m) => m[0]);
  // The other level, one a kind to stop, the whole rule as JSON, its delete, and one to add: none asks to send alone.
  assert.equal(forms.length, 1 + 3 + 2 + 1);
  assert.equal(value(forms[0], "rule").mode, "classify");
  assert.match(rule, /<button type="button" aria-pressed="true">Draft for me<\/button>/);
  assert.match(rule, /<button type="button" aria-pressed="false" disabled>(?:(?!<\/button>).)*Send without me<\/button>/);
  assert.ok(!forms.some((f) => /&quot;mode&quot;:&quot;send/.test(f)), "no form sends without a person (OQ-051)");
  // The rule's JSON keeps the file's lines, and is read back as JSON.
  assert.match(rule, /name="rule" rows="16" maxlength="16384" data-type="json" required>\{\n {2}&quot;id&quot;: &quot;known-conventions&quot;,\n/);
  const [stop] = forms.filter((f) => f.includes("Stop drafting how-to"));
  assert.deepEqual(value(stop, "rule").categories, ["convention", "decided"]);
  assert.match(rule, /id="narrow-known-conventions-how-to"/, "where Don't draft these lands");
  // The last kind cannot be taken away: the rule goes to classify-only instead.
  const rules = (over, state = {}) => String(answerRules({ role: "operator", now: AT, env: {}, data: { answerer: { ...answererFixture(AT), rules: [{ ...answererFixture(AT).rules[0], ...over }], ...state }, fileForms: { answerRules: [{ id: "known-conventions", digest: "d".repeat(64), rule: { id: "known-conventions", ...over } }] } } }));
  const last = /<form[^]*?Stop drafting how-to[^]*?<\/form>/.exec(rules({ categories: ["how-to"] }).split('id="narrow-')[1])[0];
  assert.deepEqual([value(last, "rule").mode, value(last, "rule").categories], ["classify", ["how-to"]]);
  // What was not read is said, never a zero.
  const unread = rules({}, { state: "unavailable", rows: [] });
  assert.match(unread, /How its drafts did could not be read; no count is inferred\./);
  assert.ok(!unread.includes("No answer was sent from a draft today"), unread);
  assert.match(String(standingAnswers({ role: "operator", now: AT, env: {}, data: { answerer: { state: "ok", rules: [] } } })), /could not be read/);
  assert.match(String(standingAnswers({ role: "operator", now: AT, env: {}, data: { answerer: { state: "ok", rules: [], standing: [] } } })), /No standing answer has been adopted\./);
  // Issue #1317: the person's own agreement counts as when it was adopted, and an answer with a character nobody sees is named, by its character.
  const drawn = (over) => String(standingAnswers({ role: "operator", now: AT, env: {}, data: { answerer: { state: "ok", rules: [], standing: [{ id: "tests", title: "Tests?", text: "npm test", projects: ["web"], repo: "github:acme/web", used: 0, ...over }] } } }));
  assert.match(drawn({}), /when it was adopted is not recorded/);
  assert.match(drawn({ adopted: { by: "rob", at: "2026-10-30T08:00:00Z" } }), /adopted 2026-10-30T08:00:00/);
  assert.match(drawn({ adoptedAt: "2026-10-29T08:00:00.000Z" }), /adopted 2026-10-29T08:00:00/);
  assert.ok(!drawn({}).includes("nobody sees"));
  for (const over of [{ title: "Tests?\u200b" }, { text: "npm test\u200b" }]) assert.match(drawn(over), /It holds a character nobody sees \(U\+200B\), so nothing reads this answer\. Take it out in triggers\.json\./);
  for (const role of ["viewer", "agent"]) for (const draw of [answerRules, standingAnswers]) assert.equal(String(draw({ role, now: AT, env: {}, data: { answerer: answererFixture(AT) } })), "", role);
});

test("a draft run's way is words on its question's open task, never an id in code type", () => {
  const passed = answererFixture(AT).rows.find((r) => r.passReason && r.draftRunId);
  assert.match(openTask(passed.runId, answererFixture(AT)), new RegExp(`<a class="link" href="/run\\?id=${passed.draftRunId}">Open draft run</a>`));
});

test("the action capability CSS is the exact copy of its source generator, and every rule of the answerer's own is one a page still draws", () => {
  // Issue #1357: the Parked cards are gone, with the rules nothing draws any more; what is left has no generator.
  const panels = ["answerer", "request", "rules", "run", "task"].map((name) => readFileSync(new URL(`../src/console/panels/${name}.mjs`, import.meta.url), "utf8")).join("\n");
  const drawn = new Set([...(panels.match(/\b(?:pa|wb|pap|pav)-[\w-]+/g) ?? []).map((c) => `.${c}`), "#p-answer-draft"]);
  assert.equal(ANSWERER_CSS, drawnRules(ANSWERER_CSS, /^(?:\.(?:pa|wb|pap|pav)-|#p-)/, drawn));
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
  assert.equal(ANSWERER_PASS_WORDS["choice-question"], "it asks a person to choose");
});
