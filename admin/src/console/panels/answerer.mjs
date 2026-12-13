/**
 * The answer rules' own page (`/parked/rules`) and what a rule did with one question (#753, #772): the line its row in Tasks'
 * Needs you says and the block its open task draws (issue #1357). Both are metadata: the question and the draft themselves
 * are private to their run pages.
 */
import { ANSWER_CLASSIFICATIONS } from "@edgehero/pi-dispatch/answerer";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, noChangeText, RUN_ID_RE } from "./common.mjs";
import { listed } from "../../words.mjs";
import { actForm, area, field } from "./config-ui.mjs";

export const ANSWERER_PASS_WORDS = Object.freeze({
  "product-decision": "a product decision", product_decision: "a product decision", security: "security", money: "money", scope: "scope", approval: "an approval", "category-not-allowed": "the category is outside this rule", "low-confidence": "the confidence is below the rule's minimum", "no-sources": "no cited source covers it", "not-answerable": "the sources do not cover it", "invalid-result": "the draft result was invalid", "source-unavailable": "the source is no longer retained", "rule-changed": "the reviewed answer rule changed", "classification-only": "this rule only classifies questions", "draft-expired": "the draft is no longer retained", "no-question": "the posted question is unavailable", "unsupported-forge": "this forge cannot supply a safe read-only source", "budget-refused": "the draft job was refused by its cap", failed: "the draft job could not finish", "outside-projects": "this run is outside the rule projects", "source-oversize": "the bounded source is too large", "category-disallowed": "the category is outside this rule", uncovered: "the cited sources do not cover it", "classify-only": "this rule only classifies", "config-changed": "the reviewed answer configuration changed", "output-invalid": "the model result was invalid", "cap-refused": "the draft job was refused by a cap", "choice-question": "it asks a person to pick one of its named choices",
});
/** What was not read and no more: for a viewer, who answers nothing, and for the rules' page, which lists no question. */
export const ANSWERER_VIEWER_UNREAD = "The answer-rule results could not be read, so whether a draft is ready is not known.";
export const ANSWERER_READ_FAILURE = "Answer-rule results could not be read, so whether a draft is ready is not known. These questions still wait for a person.";
/** A run's page, by its id in the code face, or by what opening it is called (`label`), which is a sentence's words. */
const runLink = (id, label = null) => RUN_ID_RE.test(id ?? "") ? html`<a class="link${label === null ? " code" : ""}" href="${`/run?${new URLSearchParams({ id })}`}">${label ?? id}</a>` : html`<span class="code">${id}</span>`;
const number = n => Number.isFinite(n) && n >= 0 ? n : 0;
// Issue #844, three things Needs you and the rules' page may not have read, each its own: the parked runs (no snapshot, or its
// parked fold unread), the answer-rule results (the store's state is `unavailable`; `configuration-unavailable` read
// them and failed on the triggers file alone) and the standing answers (no list). None of them is drawn as a zero, an
// empty list or "none".
export const ANSWERER_STANDING_UNREAD = "Not known: the standing answers could not be read.";
/**
 * The same two for a triggers file that was read and is refused (issue #988, the service's `configuration:
 * "invalid"`): it does not load, which is not a read that failed.
 */
export const ANSWERER_FILE_REFUSED = "The triggers file does not load, so its answer rules and standing answers are not shown. These questions still wait for a person.";
export const ANSWERER_STANDING_REFUSED = "Not known: the triggers file does not load.";
const fileRefused = (state) => state?.configuration === "invalid";
const resultsRead = state => state?.state !== "unavailable";
const sourceName = source => typeof source?.name === "string" ? source.name : "Named source unavailable";

export function offeredAnswerDraft(view) {
  const draft = view.role === "operator" ? view.data?.answerer?.privateDraft : null;
  const sources = draft?.sources ?? draft?.meta?.sources;
  if (!draft || typeof draft.draft !== "string" || !draft.draft.trim() || !/^[a-f0-9]{64}$/.test(draft.digest ?? "") || !RUN_ID_RE.test(draft.meta?.runId ?? "") || !RUN_ID_RE.test(draft.meta?.draftRunId ?? "") || ![draft.meta.runId, draft.meta.draftRunId].includes(view.query?.id) || !Array.isArray(sources) || sources.length === 0) return null;
  const rule = view.data?.answerer?.rules?.find(rule => rule.id === draft.meta.ruleId);
  if (!rule || rule.mode !== "draft" || !rule.categories.includes(draft.meta.category) || !Number.isFinite(draft.meta.confidence) || !Number.isFinite(draft.meta.answerableConfidence) || draft.meta.confidence < rule.confidence || draft.meta.answerableConfidence < rule.confidence) return null;
  return draft;
}

export function answererSources(sources) {
  return html`<div class="pa-srcs"><span class="pa-srcs__l">From</span>${(Array.isArray(sources) ? sources : []).map(source => {
    let link;
    try { link = source.url ? ui.outLink({ href: source.url, label: sourceName(source) }) : null; } catch { link = null; }
    return html`<span class="pa-src" title="${source.revision ?? ""}">${ui.icon(source.kind === "standing" ? "flag" : source.kind === "reply" ? "comment" : "skill", { size: "sm" })}${link ?? sourceName(source)}${source.revision && source.kind !== "standing" ? html`<span class="faint pa-revision">${/^[a-f0-9]{40,64}$/.test(source.revision) ? source.revision.slice(0, 7) : source.revision}</span>` : null}</span>`;
  })}</div>`;
}

/** Whether a row's recorded classes are the whole closed list, each a probability and one in all: nothing less is drawn. */
const wholeDistribution = (recorded) => Boolean(recorded) && typeof recorded === "object" && !Array.isArray(recorded) && Object.keys(recorded).sort().join() === [...ANSWER_CLASSIFICATIONS].sort().join() && Object.values(recorded).every(p => Number.isFinite(p) && p >= 0 && p <= 1) && Math.abs(Object.values(recorded).reduce((sum, p) => sum + p, 0) - 1) <= 0.000001;

// The card's form writes the triggers file, so it asks `changesOffered` (issue #988). The rules' page draws this card beside
// what it could not read, which is the one state a deployment with no answer rule draws it in.
export function answererStanding(view) {
  if (view.role !== "operator") return null;
  const state = view.data?.answerer;
  const listed = Array.isArray(state?.standing);
  const rows = listed ? state.standing : [];
  // How often an answer was cited is counted over the results, so it is said only where they were read.
  const cited = answer => resultsRead(state) ? `${number(answer.used) === 1 ? "cited once" : `cited ${number(answer.used)} times`} in retained results` : "citations not known";
  return ui.card({ title: "Standing answers", sub: "Adopted by you", body: html`<ul class="pa-sts">${rows.map(answer => html`<li class="pa-st"><span class="pa-st__n">${ui.icon("flag", { size: "sm" })}<b>${answer.title}</b></span><span class="pa-st__a">${answer.text}</span><span class="pa-st__m">${answer.adoptedAt ? `adopted ${answer.adoptedAt}` : "adoption date not recorded"}; ${cited(answer)}</span></li>`)}</ul>${!listed ? html`<p>${fileRefused(state) ? ANSWERER_STANDING_REFUSED : ANSWERER_STANDING_UNREAD}</p>` : !rows.length ? html`<p>No standing answer has been adopted.</p>` : null}${changesOffered(view) ? standingAnswerEditor({ id: "standing-new", projects: [...new Set((state?.rules ?? []).flatMap(r => r.projects))] }) : canAct(view) ? html`<p class="muted">${noChangeText(view)}</p>` : null}<p class="pa-foot">A standing answer is reviewed in its own preview and Confirm. Adding one sends no reply.</p>` });
}

export function standingAnswerEditor({ id, projects = [], runId = null, text = "", repo = "" }) {
  return html`<details class="pa-standing-editor" data-standing-adoption><summary class="link">Add a standing answer</summary><form class="act" data-action="standing-answer-add" autocomplete="off"><fieldset data-answerer-control disabled>${runId ? html`<input type="hidden" name="runId" value="${runId}">` : null}<label class="field__l" for="${`${id}-title`}">Name</label><input class="input" id="${`${id}-title`}" name="title" required maxlength="120"><label class="field__l" for="${`${id}-projects`}">Projects</label><input class="input" id="${`${id}-projects`}" name="projects" value="${projects.join(", ")}" required data-type="list"><label class="field__l" for="${`${id}-repo`}">Repository (forge:owner/repository)</label><input class="input" id="${`${id}-repo`}" name="repo" value="${repo}" required maxlength="300"><label class="field__l" for="${`${id}-text`}">Standing answer</label>${ui.textarea({ id: `${id}-text`, name: "text", value: text, rows: 4, maxlength: 8192, required: true })}${ui.btn({ type: "submit", label: "Preview standing answer" })}</fieldset><noscript><p>Reading and navigation work without JavaScript; adopting a standing answer requires it.</p></noscript></form></details>`;
}

/** Issue #1013: a rule's declared provider keys, by name: those its draft jobs receive, and apart from them those neither
 * of its models' providers reads, which the worker does not pass (`secretsNotPassed`). Never a reference. */
function keyFacts(rule) {
  const names = rule.secretNames ?? [];
  const notPassed = names.filter(name => (rule.secretsNotPassed ?? []).includes(name));
  const passed = names.filter(name => !notPassed.includes(name));
  return [
    ...(passed.length ? [["Keys", `${listed(passed)}, declared in the rule's own secrets and passed to its draft jobs; references are not shown`]] : []),
    ...(notPassed.length ? [["Not passed", `${listed(notPassed)}: declared, but neither of the rule's models runs on a provider that reads ${notPassed.length === 1 ? "it" : "them"}, so the draft jobs do not receive ${notPassed.length === 1 ? "it" : "them"}`]] : []),
  ];
}

/** Issue #1293 (PR 7): who changes an answer rule, and where. It said to edit answerRules in triggers.json by hand. */
export const ANSWER_RULE_PERSON_TEXT = "Only a person changes this rule, here: each change is previewed, confirmed and audited, and no tool can set this rule.";
const RULE_PLACEHOLDER = '{"id": "docs", "projects": ["web"], "categories": ["how-to"], "confidence": 0.8, "mode": "draft", "flow": "answer", "model": "anthropic/claude-haiku-4-5", "decisionModel": "anthropic/claude-haiku-4-5", "maxCostUsd": "0.50"}';
/** The file's own read of the answer rules, for a person's form, or null where none is drawn. */
const ruleForms = (view) => (changesOffered(view) && view.data?.fileForms && !view.data.fileForms.unread ? view.data.fileForms.answerRules : null);
/**
 * A person's forms for the answer rules (`answer-rule-set`, issue #1293 PR 7): each rule changed as JSON or deleted, and
 * one added. Never a tool's (REQ-PARKED-ANSWERER): the action is a person's, and no kept page asks for it.
 */
function answerRuleForms(view) {
  const list = ruleForms(view);
  // A file that could not be read, or does not load, draws no form: the cards above already say which, in their words.
  if (list === null) return null;
  const change = (r) => html`<details class="config-editor"><summary>Change rule ${r.id}</summary><div class="stack">${actForm("answer-rule-set", { hidden: [["id", r.id], ["expectedDigest", r.digest]], fields: area("rule", "The rule, as JSON", { type: "json", rows: 8, required: true, value: JSON.stringify(r.rule, null, 2) }), label: "Preview the change" })}${actForm("answer-rule-set", { hidden: [["id", r.id], ["expectedDigest", r.digest], ["rule", "null", "json"]], label: `Preview deleting ${r.id}`, danger: true })}</div></details>`;
  const add = html`<details class="config-editor"><summary>Add an answer rule</summary><div class="stack">${actForm("answer-rule-set", { fields: html`${field("id", "Its id", { required: true, max: 64, id: "answer-rule-id" })}${area("rule", "The rule, as JSON, with the same id", { type: "json", rows: 6, required: true, placeholder: RULE_PLACEHOLDER })}`, label: "Preview the add" })}</div></details>`;
  return html`<div class="stack">${list.map(change)}${add}</div>`;
}
/** A narrowing proposal as a person's form: the rule as the file holds it, less one category (or classify only). */
function narrowForm(view, id, category) {
  const r = (ruleForms(view) ?? []).find((x) => x.id === id);
  if (!r || !Array.isArray(r.rule?.categories)) return null;
  const narrowed = r.rule.categories.length > 1 ? { ...r.rule, categories: r.rule.categories.filter((value) => value !== category) } : { ...r.rule, mode: "classify" };
  return actForm("answer-rule-set", { hidden: [["id", id], ["expectedDigest", r.digest], ["rule", JSON.stringify(narrowed), "json"]], label: `Preview: stop drafting ${category}` });
}
export function answererRules(view) {
  if (view.role !== "operator") return null;
  const state = view.data?.answerer;
  const rules = state?.rules ?? [];
  const stats = state?.stats;
  return html`${rules.map(rule => { const stats = resultsRead(state) ? rule.stats ?? state?.stats : null; return ui.card({ title: `Answer rule: ${rule.id}`, sub: "Drafts, you send", body: html`<div id="${`rule-${rule.id}`}"></div><p class="pa-purpose">Draft from what is already decided for ${rule.projects.join(", ")}.</p>${ui.facts([["When", "A question from one of these projects parks; never an approval"], ["Starts", `flow ${rule.flow}, ${rule.model}, read-only tools, $${rule.maxCostUsd} a job, no status comments`], ["Classifies", `decision model ${rule.decisionModel}, a tool call inside the job's reserve`], ...keyFacts(rule), ["Sources", "Your standing answers, the default-branch repository and earlier admitted replies"]], { cols: 1 })}${stats ? html`<p class="pa-h pa-h--top">Last 30 days, retained results</p><ul class="pa-stats"><li><b>${stats.sent}</b><span>sent as drafted</span></li><li><b>${stats.edited}</b><span>edited, then sent</span></li><li><b>${stats.dropped}</b><span>dropped for your own</span></li><li><b>${stats.passed}</b><span>passed to you</span></li></ul><p class="pa-rate">${stats.jobs} draft jobs cost ${stats.costPartial ? "at least " : ""}$${stats.costUsd.toFixed(4)}.${state.partial ? " Retained history is partial." : ""}</p>` : html`<p>History could not be read; no count is inferred.</p>`}` }); })}${ui.card({ title: "How much it may do", sub: "Per project, set by you", body: html`${rules.map(rule => html`<div class="pa-lvlrow"><span class="pa-lvlrow__p">${rule.projects.join(", ")}</span><ol class="pa-lvl" aria-label="${`${rule.id}: ${rule.mode === "classify" ? "Classify only" : "Draft for me"}`}"><li${rule.mode === "classify" ? html` aria-current="true"` : null}>Classify only</li><li${rule.mode === "draft" ? html` aria-current="true"` : null}>Draft for me</li><li class="pa-lvl--locked">${ui.icon("shield", { size: "sm" })}Send without me</li></ol></div><p>May draft: ${rule.categories.join(", ")}. Minimum confidence: ${rule.confidence.toFixed(2)}.</p><details><summary class="link">Read rule ${rule.id}</summary><pre class="code pa-rule-code">${JSON.stringify({ ...rule, stats: undefined, secretsNotPassed: undefined }, null, 2)}</pre></details>`)}<p class="pa-locked">${ui.icon("shield", { size: "sm" })}<span>Send without me is not allowed: <a class="link" href="https://github.com/edgehero/pi-dispatch/issues/753" rel="noreferrer noopener" target="_blank">OQ-051</a>.</span></p><p>Never: product decisions, security, money, scope, approvals or a question the sources do not cover.</p><p class="pa-ro">${ANSWER_RULE_PERSON_TEXT}</p>${answerRuleForms(view)}` })}`;
}

// ---- one question's draft (issue #1357) --------------------------------------------------------------------------------------

/** What the answer rule has of the question run `p` asked: `{ row, rule, draft }`, or null where it has nothing to say. */
function draftOf(view, p) {
  const state = view.data?.answerer ?? null;
  if (state === null || !resultsRead(state) || typeof p?.jobId !== "string") return null;
  const row = (Array.isArray(state.rows) ? state.rows : []).find((r) => r?.runId === p.jobId) ?? null;
  if (row === null) return null;
  return { row, rule: state.rules?.find((r) => r.id === row.ruleId) ?? null, draft: row.draftExists === true && p.reason !== "awaiting-approval" };
}

/** Why no draft was made for a question, or that one is on its way: an operator's words. */
const passText = (row) => (row.status === "pending" ? "The draft job is queued or running." : row.status === "dropped" ? "You dropped the draft. Yours to answer." : `Not answered for you: ${ANSWERER_PASS_WORDS[row.passReason] ?? "no eligible draft was produced"}.`);

/** The line a question's row says of its draft, `{ text, draft }`, or null: a viewer reads that one exists and no more. */
export function draftLine(view, p) {
  const d = draftOf(view, p);
  if (d === null) return null;
  if (view.role !== "operator") return d.draft ? { text: "A draft is ready", draft: true } : null;
  return d.draft ? { text: "Drafted for you", draft: true } : { text: passText(d.row), draft: false };
}

/** The page that holds a question's draft, where Open the draft fills its answer. */
export const draftHref = (p) => `/run?${new URLSearchParams({ id: p.jobId })}`;

/**
 * A question's draft on its open task (the WorkTask card's "pi drafted an answer"): what it cites, why it might draft it,
 * and Open the draft, which fills the answer box on the run's page; or why none was made. The words themselves are never here.
 */
export function draftPart(view, p) {
  const d = draftOf(view, p);
  if (d === null) return null;
  if (view.role !== "operator") return d.draft ? html`<p class="ny__s">A draft is ready. An operator reads and sends it.</p>` : null;
  const run = d.row.draftRunId ? html` ${runLink(d.row.draftRunId, "Open draft run")}` : null;
  if (!d.draft) return html`<p class="ny__s">${passText(d.row)}${run}</p>`;
  const { row, rule } = d;
  const shown = (n) => (Number.isFinite(n) ? n.toFixed(2) : "not recorded");
  // Against the rule as it is now: it may have been narrowed since the draft was made.
  const bar = !Number.isFinite(rule?.confidence) ? "" : row.confidence >= rule.confidence && row.answerableConfidence >= rule.confidence ? `: both reach the rule's ${rule.confidence.toFixed(2)}` : `; the rule asks ${rule.confidence.toFixed(2)} of both now`;
  const facts = [
    ["From", html`${(Array.isArray(row.sources) ? row.sources : []).map((source, i) => html`${i > 0 ? ", " : null}${sourceLink(source)}`)}`],
    ["Why it may draft", `${row.category ?? "no class recorded"}, ${shown(row.confidence)}, and answerable from its sources, ${shown(row.answerableConfidence)}${bar}`],
    ["When you send it", "it posts as your console token's answer, naming the draft run it came from"],
    ["Drafted", html`by ${runLink(row.draftRunId)}`],
  ];
  const acts = html`${ui.btn({ href: draftHref(p), kind: ["sm", "answer"], icon: "edit", label: "Open the draft" })}${rule === null ? null : ui.btn({ href: `/parked/rules#narrow-${encodeURIComponent(rule.id)}-${encodeURIComponent(row.category ?? "unknown")}`, kind: ["sm", "ghost"], label: "Don't draft these" })}`;
  return html`<h3 class="wf-h4">Drafted for you</h3><p class="ny__s">The question and the draft are on the run's page, where the draft fills your answer.</p><dl class="ny__f">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl><div class="ny__acts">${acts}</div>${decidedFold(row)}`;
}

/** Every class the draft job weighed, folded; only a whole, well-formed distribution is drawn. */
function decidedFold(row) {
  const recorded = row.probabilities;
  if (!wholeDistribution(recorded)) return null;
  const at = Number.isFinite(row.answerableConfidence) ? row.answerableConfidence : null;
  const rows = ANSWER_CLASSIFICATIONS.map((label) => html`<tr><td>${label === row.category ? ui.icon("done", { size: "sm" }) : null}</td><td>${label === row.category ? html`<b>${label}</b>` : label}</td><td class="num">${recorded[label].toFixed(2)}</td></tr>`);
  return html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>What was decided</b><span>${row.category} ${recorded[row.category]?.toFixed(2) ?? ""}</span></summary><div class="wf-fold__b"><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Its class</th><th scope="col" class="num">Probability</th></tr></thead><tbody>${rows}</tbody></table></div>${at === null ? null : html`<p class="ny__s">Is it answerable from its sources: yes ${at.toFixed(2)}, no ${(1 - at).toFixed(2)}. Both decisions are inside the draft job's reserve.</p>`}</div></details>`;
}

/** A cited source, linked where it has an address, with the revision it was read at. */
function sourceLink(source) {
  let link = null;
  try { link = source?.url ? ui.outLink({ href: source.url, label: sourceName(source) }) : null; } catch { link = null; }
  const revision = typeof source?.revision === "string" && source.kind !== "standing" ? source.revision : null;
  return html`${source?.kind === "standing" ? "the standing answer " : null}${link ?? sourceName(source)}${revision === null ? null : html` at <span class="code">${/^[a-f0-9]{40,64}$/.test(revision) ? revision.slice(0, 7) : revision}</span>`}`;
}

/** The questions answered from a draft on the page clock's own day (UTC). */
function sentToday(view) {
  const state = view.data?.answerer ?? null;
  if (state === null || !resultsRead(state) || !Number.isFinite(view.now)) return [];
  const day = new Date(new Date(view.now).toISOString().slice(0, 10)).getTime();
  return (Array.isArray(state.rows) ? state.rows : []).filter((row) => row?.sentAt && row.sentAt >= day);
}
const sentLine = (row, operator) => html`${runLink(row.runId)} was answered from a draft today, by ${row.sentBy ?? "an operator"}${operator ? (row.disposition === "edited" ? ", edited first" : ", as drafted") : ""}.`;

/** What Needs you says of the answer rules under its list: a read that failed, and today's answers sent from a draft. */
export function answererNotes(view) {
  const state = view.data?.answerer ?? null;
  if (state === null) return [];
  // A viewer answers nothing, so it reads what is not known and is told nothing to do.
  const failed = state.state === "ok" ? [] : [view.role !== "operator" ? ANSWERER_VIEWER_UNREAD : fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_READ_FAILURE];
  return [...failed, ...sentToday(view).map((row) => sentLine(row, view.role === "operator"))];
}

// ---- the rules' own page -------------------------------------------------------------------------------------------------------

/** `/parked/rules`, an operator's: each rule with what it did, how much it may do, today's answers from a draft, the standing answers and the narrower rule each category offers. */
export function answerRulesPage(view) {
  const state = view.data?.answerer;
  if (view.role !== "operator") return html``;
  if (!state?.rules?.length) {
    const card = ui.card({ title: "Answer rules", body: state?.state === "ok" ? html`No answer rule is configured. Add one here before drafts can start; standing answers do not enable drafting by themselves.${answerRuleForms(view)}` : fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_VIEWER_UNREAD });
    return state?.state === "ok" || !state ? card : html`<div class="stack">${card}${answererStanding(view)}</div>`;
  }
  const sent = sentToday(view);
  const sentCard = resultsRead(state) ? ui.card({ title: "Sent from a draft today", body: sent.length ? sent.map((row) => html`<p>${sentLine(row, true)}</p>`) : html`<p>No retained answer from a draft today.</p>` }) : null;
  return html`<div class="stack">${answererRules(view)}${sentCard}${answererStanding(view)}${state.rules.map(rule => ui.card({ title: "Don't draft questions like this", body: html`<p>Choose the category you no longer want drafted, and preview the narrower rule: only a person applies it, and no tool can set this rule.</p>${rule.categories.map(category => html`<section id="${`narrow-${rule.id}-${category}`}"><h3>Stop drafting ${category}</h3><p>${rule.categories.length > 1 ? `Remove ${category}; keep every other field unchanged.` : "This is the final allowed category. Classify only stops all drafts and preserves the rule's other bounds."}</p><pre class="code pa-rule-code">${JSON.stringify(rule.categories.length > 1 ? { id: rule.id, categories: rule.categories.filter(value => value !== category) } : { id: rule.id, mode: "classify", categories: rule.categories }, null, 2)}</pre>${narrowForm(view, rule.id, category)}</section>`)}<p>This page proposes no wider category; a rule changes only when you confirm it.</p>` }))}</div>`;
}

export function answererRun(view) {
  if (view.role !== "operator") return html``;
  const problem = view.data?.answerer?.privateDraftProblem;
  if (problem) return ui.banner({ status: "attention", title: "This draft cannot be offered", body: ANSWERER_PASS_WORDS[problem] ?? "Its retained sources could not be verified. Answer the question yourself, or restore the reviewed source." });
  const draft = offeredAnswerDraft(view);
  if (!draft) return html``;
  return ui.card({ title: "Answer draft", sub: "Only your Confirm sends it", body: html`<p>Draft run ${runLink(draft.meta.draftRunId)} for ${runLink(draft.meta.runId)}.</p><h3>Question</h3><pre class="pa-private">${draft.question}</pre><h3>Draft</h3><pre class="pa-private">${draft.draft}</pre>${answererSources(draft.sources ?? draft.meta.sources)}<div id="answer-draft-controls">${canAct(view) && draft.draft ? html`<fieldset class="pa-draft-controls" data-answerer-control disabled>${ui.actForm({ action: "answer-draft-drop", hidden: [["runId", draft.meta.runId], ["draftRunId", draft.meta.draftRunId], ["digest", draft.digest]], label: "Preview dropping the draft", kind: "ghost" })}</fieldset><noscript><p>Dropping a draft requires JavaScript for its preview and Confirm.</p></noscript>` : null}</div>` });
}
