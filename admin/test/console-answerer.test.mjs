import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { PAGES, renderPage, pagePanels, parsePageQuery, loadPageData } from "../src/console/pages.mjs";
import { requestForm } from "../src/console/kit.mjs";
import { requestFull } from "../src/console/panels/request.mjs";
import { RULES_PANELS, rulesDid, rulesMay, rulesOwn, rulesSent, rulesSet, rulesWhat } from "../src/console/panels/rules.mjs";
import { answererNotes, offeredAnswerDraft } from "../src/console/panels/answerer.mjs";
import { needsPanel } from "../src/console/panels/needs.mjs";
import { taskAsk, taskRest, taskStates } from "../src/console/panels/task.mjs";
import { ANSWERER_CSS, ANSWERER_CSS_SHA256 } from "../src/console/answerer-css.mjs";
import { parseAuditQuery, auditQueryString, readAuditView } from "../src/console/audit-view.mjs";
import { answererFixture, answererParkedRows, renderAnswererState } from "./helpers/answerer-goldens.mjs";
import { drawnRules } from "./helpers/drawn-css.mjs";
import { openRequest } from "./helpers/open-request.mjs";
import { withoutShellSearch } from "./helpers/shell-search.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";

const AT = Date.parse("2026-10-31T12:00:00Z");

/** The open task of the fixture's question `jobId`, over `answerer`, and the Needs you list that names it (issue #1357). */
const rowsOf = (id) => answererParkedRows(AT).filter((p) => p.jobId === id);
const openTask = (id, answerer, opts = {}) => openRequest(rowsOf(id), { now: AT, ...opts, data: { parkedChecks: { [id]: { ok: true } }, answerer } });
const listOf = (answerer, role = "operator", readOnly = false) => String(needsPanel({ page: "parked", role, readOnly, query: {}, env: {}, now: AT, pages: PAGES, data: { answerer, snapshot: { parked: answererParkedRows(AT) }, parkedChecks: Object.fromEntries(answererParkedRows(AT).map((p) => [p.jobId, { ok: true }])) } }));

/** The same on the task's own page, whose folded lines have how it was decided. */
const taskOf = (id, answerer) => { const view = { page: "task", pages: PAGES, role: "operator", readOnly: false, now: AT, env: {}, query: { item: `github:${rowsOf(id)[0].target}` }, data: { now: AT, env: {}, snapshot: { parked: rowsOf(id) }, parkedChecks: { [id]: { ok: true } }, answerer } }; return `${taskStates(view)}${taskAsk(view)}${taskRest(view)}`; };

test("a drafted question has its draft over its answer: the words quoted, the evidence they cite, and the ways on, to an operator", () => {
  const fixture = answererFixture(AT);
  const id = fixture.rows.find((r) => r.draftExists).runId;
  const task = openTask(id, fixture);
  assert.match(task, /Drafted for you/);
  // It opens on the task's own page, where the draft fills the answer.
  const opens = `/tasks/${encodeURIComponent(`github:${rowsOf(id)[0].target}`)}?draft=open`;
  assert.ok(task.includes(`href="${opens}"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-edit"></use></svg>Open the draft</a>`), task);
  assert.match(task, /docs\/CONTRIBUTING\.md/);
  assert.match(task, /convention, 0\.86, and answerable from its sources, 0\.91: both reach the rule&#39;s 0\.80/);
  assert.match(task, /href="\/parked\/rules\?rule=known-conventions#narrow-known-conventions-convention">Don&#39;t draft these<\/a>/);
  assert.ok(!task.includes('data-action="parked-answer"'), "no answer is asked for before the draft is opened or left aside");
});

test("the classes a draft job weighed are drawn whole or not at all: a missing or malformed distribution is never made up", () => {
  const fixture = answererFixture(AT), id = fixture.rows[0].runId, meta = fixture.rows[0];
  const complete = taskOf(id, fixture);
  assert.match(complete, /How its draft was decided/);
  for (const [name, p] of Object.entries(meta.probabilities)) assert.match(complete, new RegExp(`<td>(?:<b>)?${name}(?:</b>)?</td><td class="num">${p.toFixed(2).replace(".", "\\.")}</td>`));
  for (const probabilities of [undefined, { convention: 0.86 }, { ...meta.probabilities, convention: 0.4 }, { ...meta.probabilities, surprise: 0 }]) {
    const old = taskOf(id, { ...fixture, rows: [{ ...meta, probabilities }, ...fixture.rows.slice(1)] });
    assert.ok(!old.includes("How its draft was decided") && old.includes("convention, 0.86"), "the recorded confidence still stands, and no distribution");
  }
  // A rule narrowed since the draft was made is not called reached.
  const stricter = taskOf(id, { ...fixture, rules: fixture.rules.map((r) => ({ ...r, confidence: 0.9 })) });
  assert.match(stricter, /; the rule asks 0\.90 of both now/);
  assert.ok(stricter.includes("Its draft is no longer offered") && !stricter.includes("both reach") && !stricter.includes("draft=open"), "and it is not offered");
});

test("a viewer's and an agent's page say a draft is ready and no more: no class, source, standing text, rule or action, even from a private shared load", () => {
  const fixture = answererFixture(AT);
  const id = fixture.rows.find((r) => r.draftExists).runId;
  for (const role of ["viewer", "agent"]) {
    const list = listOf(fixture, role), task = openTask(id, fixture, { role });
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
  assert.doesNotMatch(rules, /data-action="answer-rule-set"/, "a read-only console draws no rule form");
  assert.match(rules, /role="img" aria-label="How we do things here: on"/, "what it may do is told, and nothing here changes it");
  assert.ok(!own(rules).includes("<form"));
});

test("the rule detail route is operator-only, has no query authority and stays navigable without scripts", async () => {
  assert.deepEqual(parsePageQuery("answer-rules", "").query, {});
  assert.deepEqual({ ...parsePageQuery("answer-rules", "rule=known-conventions").query }, { rule: "known-conventions" });
  for (const bad of ["mode=send", "rule=Known", "rule=", "rule=a&rule=b"]) assert.ok(parsePageQuery("answer-rules", bad).refusal, bad);
  for (const role of ["viewer", "agent"]) assert.equal((await renderPage("answer-rules", { session: { role }, data: { now: AT }, query: {} })).status, 403);
  const page = await renderAnswererState("rules", "operator", { now: AT });
  assert.match(page, /<fieldset data-answerer-control disabled>/);
  assert.match(page, /<noscript>/);
  assert.match(page, /Reading and navigation work without JavaScript/);
});

/** One panel of the page, as text. */
const panelOf = (page, id) => new RegExp(`<section id="${id}" data-panel>([^]*?)</section>`).exec(page)?.[1] ?? "";
const formsIn = (html) => [...html.matchAll(/<form[^]*?data-action="answer-rule-set"[^]*?<\/form>/g)].map((m) => m[0]);
const sentBy = (form, name) => JSON.parse(new RegExp(`name="${name}" value="([^"]*)"`).exec(form)[1].replace(/&quot;/g, '"'));

test("the answer rules' page is the card's: how much a rule may do, what became of its drafts, a switch a kind, each change a person's; nothing for a viewer (#1792)", async () => {
  const page = await renderAnswererState("two", "operator", { now: AT });
  const may = panelOf(page, "p-warc-may");
  assert.match(may, /in web and api/);
  assert.match(may, /<div class="op opk opk--on" aria-current="true">(?:(?!<\/li>)[^])*Draft, and I send/);
  assert.match(may, /<div class="op opk nd-off">(?:(?!<\/li>)[^])*Send without me/, "locked, whatever the rule is");
  assert.deepEqual(formsIn(may).map((f) => [sentBy(f, "rule").mode, f.includes("data-at-once")]), [["classify", true]], "the one other way, and no form sends without a person (OQ-051)");
  assert.deepEqual([...panelOf(page, "p-warc-did").matchAll(/<b>(\d+)<\/b><span>([^<]+)/g)].map((m) => [m[1], m[2]]), [["14", "sent as drafted"], ["3", "you edited"], ["1", "dropped"], ["6", "left to you"]]);
  const what = panelOf(page, "p-warc-what");
  assert.equal(formsIn(what).length, 3);
  assert.deepEqual(sentBy(formsIn(what)[1], "rule").categories, ["convention", "decided"], "off takes that kind away, and no other field");
  assert.match(what, /id="narrow-known-conventions-how-to"/, "where Don't draft these lands");
  assert.match(panelOf(page, "p-warc-rest"), /href="\/parked\/rules\?rule=billing-only"/, "the other rule is a line");
  assert.match(panelOf(page, "p-warc-sent"), /How we do things here<\/b><small>from Test command<\/small>[^]*ops, as drafted/);
  // The whole rule keeps the file's lines, and is read back as JSON.
  assert.match(panelOf(page, "p-warc-file"), /name="rule" rows="16" maxlength="16384"[^>]*data-type="json"[^>]*>\{\n {2}&quot;id&quot;: &quot;known-conventions&quot;,\n/);
  for (const role of ["viewer", "agent"]) for (const [id, draw] of RULES_PANELS) assert.equal(String(draw({ role, now: AT, env: {}, query: {}, data: { answerer: answererFixture(AT) } })), "", `${role}: ${id}`);
});

test("a rule that only sorts: what it would draft, no draft to send, and its last kind has no switch; on the last kind of one that drafts, off means that it only sorts (#1792)", async () => {
  const page = await renderAnswererState("sorts", "operator", { now: AT });
  assert.match(panelOf(page, "p-warc-may"), /in billing/);
  assert.deepEqual(formsIn(panelOf(page, "p-warc-may")).map((f) => sentBy(f, "rule").mode), ["draft"]);
  assert.match(panelOf(page, "p-warc-what"), /What it would draft/);
  assert.deepEqual(formsIn(panelOf(page, "p-warc-what")).map((f) => sentBy(f, "rule").categories), [["convention", "decided"], ["how-to", "decided"]]);
  assert.match(panelOf(page, "p-warc-did"), /<b>at least \$0\.0040<\/b> paid/, "a cost that was not all read is a floor");
  const rule = { ...answererFixture(AT).rules[0], categories: ["how-to"] }, { stats, ...file } = rule;
  const last = String(rulesWhat({ role: "operator", now: AT, env: {}, query: {}, data: { answerer: { ...answererFixture(AT), rules: [rule] }, fileForms: { answerRules: [{ id: rule.id, digest: "d".repeat(64), rule: file }] } } }));
  const off = formsIn(last).map((f) => sentBy(f, "rule")).find((r) => r.mode === "classify");
  assert.deepEqual(off.categories, ["how-to"], "a rule with no kind at all is no rule");
});

test("an address with a rule that is gone says so, a bar with a part of a percent is shown whole, and a standing answer says whose questions it is for (#1792)", () => {
  const draw = Object.fromEntries(RULES_PANELS), fixture = answererFixture(AT);
  const rule = { ...fixture.rules[0], confidence: 0.925 }, { stats, ...file } = rule;
  const view = (over = {}) => ({ role: "operator", now: AT, env: {}, query: {}, ...over, data: { answerer: { ...fixture, rules: [rule] }, modelChoices: [], fileForms: { answerRules: [{ id: rule.id, digest: "d".repeat(64), rule: file }] } } });
  assert.match(String(draw["p-warc-may"](view({ query: { rule: "old-rule" } }))), /There is no rule <span class="code">old-rule<\/span> any more\. This is <span class="code">known-conventions/);
  assert.doesNotMatch(String(draw["p-warc-may"](view())), /There is no rule/);
  assert.match(String(draw["p-warc-set"](view())), /name="sure"[^>]*value="92\.5"|value="92\.5"[^>]*name="sure"/, "saved again, it stays what it was");
  const add = String(draw["p-warc-add"](view()));
  assert.match(add, rule.projects.length === 1 ? /type="hidden" name="projects"/ : /<input id="warc-projects"[^>]*value="web, api"/);
});

test("the answer rules' page says what was not read, and draws no zero for it (#1792)", () => {
  const view = (answerer) => ({ role: "operator", now: AT, env: {}, query: {}, data: { answerer } });
  const unread = view({ ...answererFixture(AT), state: "unavailable", rows: [] });
  for (const draw of [rulesDid, rulesSent]) assert.match(String(draw(unread)), /How its drafts did could not be read; no count is inferred\./);
  assert.match(String(rulesDid(view({ ...answererFixture(AT), partial: true }))), /Some kept results could not be read, so these are the least it can be\./);
  assert.match(String(rulesMay(view({ state: "configuration-unavailable", configuration: "unreadable", rules: [] }))), /could not be read/);
  assert.match(String(rulesMay(view({ state: "ok", rules: [], standing: [] }))), /pi drafts nothing yet/);
  assert.match(String(rulesOwn(view({ state: "ok", rules: [] }))), /could not be read/);
  assert.match(String(rulesOwn(view({ state: "ok", rules: [], standing: [] }))), /No standing answer has been adopted\./);
  // Issue #1317: an answer with a character nobody sees is named, by its character, in place of its words.
  const drawn = (over) => String(rulesOwn(view({ state: "ok", rules: [], standing: [{ id: "tests", title: "Tests?", text: "npm test", projects: ["web"], repo: "github:acme/web", used: 0, ...over }] })));
  assert.ok(!drawn({}).includes("nobody sees"));
  for (const over of [{ title: "Tests?\u200b" }, { text: "npm test\u200b" }]) assert.match(drawn(over), /It holds a character nobody sees \(U\+200B\), so nothing reads this answer\./);
});

test("what a rule's form asks goes into the whole rule; what it does not ask stays as it is, and a new rule drafts for the projects that have none (#1792)", async () => {
  const w = runConsoleScript(CONSOLE_SCRIPT, await renderAnswererState("two", "operator", { now: AT }));
  const send = (id) => { w.submit(w.document.getElementById(id).querySelector("form")); return w.fetch.calls.at(-1).body; };
  const set = w.document.getElementById("p-warc-set");
  set.querySelector('[name="sure"]').value = "85%";
  set.querySelector('[name="maxCostUsd"]').value = "$0.08";
  const { stats, ...before } = answererFixture(AT).rules[0];
  const changed = send("p-warc-set");
  assert.deepEqual(changed.rule, { ...before, confidence: 0.85, maxCostUsd: "0.08" });
  assert.match(changed.expectedDigest, /^[a-f0-9]{64}$/);
  // A bar with a part of a percent is sent as the number the file holds, not as what a division makes of it: 53.3 / 100 is 0.5329999999999999.
  for (const bar of [0.533, 0.9999, 0.507, 0.925]) { set.querySelector('[name="sure"]').value = String(Number((bar * 100).toFixed(4))); assert.equal(send("p-warc-set").rule.confidence, bar); }
  const none = runConsoleScript(CONSOLE_SCRIPT, await renderAnswererState("empty", "operator", { now: AT }));
  const form = none.document.getElementById("p-warc-new").querySelector("form");
  for (const [name, value] of [["model", "anthropic/claude-haiku-4-5"], ["decisionModel", "openrouter/typesafe/jev-1.13"], ["flow", "answer-question"]]) form.querySelector(`[name="${name}"]`).value = value;
  none.submit(form);
  assert.deepEqual(none.fetch.calls.at(-1).body, { id: "answers", rule: { id: "answers", projects: ["web", "api", "billing"], categories: ["convention", "how-to", "decided"], confidence: 0.9, mode: "draft", flow: "answer-question", model: "anthropic/claude-haiku-4-5", decisionModel: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.10" } });
  assert.match(String(rulesSet({ role: "operator", now: AT, env: {}, query: {}, data: { answerer: answererFixture(AT) } })), /<dt>At most<\/dt><dd>\$0\.05 a draft<\/dd>/, "with no form it is told");
});

test("a draft run's way is words on its question's open task, never an id in code type", () => {
  const passed = answererFixture(AT).rows.find((r) => r.passReason && r.draftRunId);
  assert.match(openTask(passed.runId, answererFixture(AT)), new RegExp(`<a class="link" href="/run\\?id=${passed.draftRunId}">Open the draft run</a>`));
});

test("every rule of the answerer's own is one a page still draws", () => {
  // Issue #1357: the Parked cards are gone, with the rules nothing draws any more; what is left has no generator.
  const panels = ["answerer", "request", "rules", "run", "task"].map((name) => readFileSync(new URL(`../src/console/panels/${name}.mjs`, import.meta.url), "utf8")).join("\n");
  const drawn = new Set([...(panels.match(/\b(?:pa|wb|pap|pav)-[\w-]+/g) ?? []).map((c) => `.${c}`), "#p-answer-draft"]);
  assert.equal(ANSWERER_CSS, drawnRules(ANSWERER_CSS, /^(?:\.(?:pa|wb|pap|pav)-|#p-)/, drawn));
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
