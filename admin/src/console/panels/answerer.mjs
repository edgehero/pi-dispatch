/** Answer-rule metadata stays in the inbox; the actual question and draft are private to their run pages. */
import { ANSWER_CLASSIFICATIONS } from "@edgehero/pi-dispatch/answerer";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ageText, canAct, changesOffered, noChangeText, RUN_ID_RE, snapshotMissingText } from "./common.mjs";
import { listed } from "../../words.mjs";
import { actForm, area, field } from "./config-ui.mjs";

export const ANSWERER_PASS_WORDS = Object.freeze({
  "product-decision": "a product decision", product_decision: "a product decision", security: "security", money: "money", scope: "scope", approval: "an approval", "category-not-allowed": "the category is outside this rule", "low-confidence": "the confidence is below the rule's minimum", "no-sources": "no cited source covers it", "not-answerable": "the sources do not cover it", "invalid-result": "the draft result was invalid", "source-unavailable": "the source is no longer retained", "rule-changed": "the reviewed answer rule changed", "classification-only": "this rule only classifies questions", "draft-expired": "the draft is no longer retained", "no-question": "the posted question is unavailable", "unsupported-forge": "this forge cannot supply a safe read-only source", "budget-refused": "the draft job was refused by its cap", failed: "the draft job could not finish", "outside-projects": "this run is outside the rule projects", "source-oversize": "the bounded source is too large", "category-disallowed": "the category is outside this rule", uncovered: "the cited sources do not cover it", "classify-only": "this rule only classifies", "config-changed": "the reviewed answer configuration changed", "output-invalid": "the model result was invalid", "cap-refused": "the draft job was refused by a cap", "choice-question": "it asks a person to pick one of its named choices",
});
export const ANSWERER_READ_FAILURE = "Answer-rule results could not be read. These questions still wait for a person; open a run to answer it.";
const runLink = (id, label = id) => RUN_ID_RE.test(id ?? "") ? html`<a class="link code" href="${`/run?${new URLSearchParams({ id })}`}">${label}</a>` : html`<span class="code">${label}</span>`;
const number = n => Number.isFinite(n) && n >= 0 ? n : 0;
const ruleHref = id => `/parked/rules${typeof id === "string" ? `#${encodeURIComponent(`rule-${id}`)}` : ""}`;
// Issue #844, three things a Parked page may not have read, each its own: the parked runs (no snapshot, or its
// parked fold unread), the answer-rule results (the store's state is `unavailable`; `configuration-unavailable` read
// them and failed on the triggers file alone) and the standing answers (no list). None of them is drawn as a zero, an
// empty list or "none".
export const ANSWERER_STANDING_UNREAD = "Not known: the standing answers could not be read.";
/**
 * The same two for a triggers file that was read and is refused (issue #988, the service's `configuration:
 * "invalid"`): it does not load, which is not a read that failed.
 */
export const ANSWERER_FILE_REFUSED = "The triggers file does not load, so its answer rules and standing answers are not shown. These questions still wait for a person; open a run to answer it.";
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

export function answererProbabilities(row, rule) {
  const confidence = Number.isFinite(row.confidence) ? row.confidence : null;
  const answerable = Number.isFinite(row.answerableConfidence) && row.answerableConfidence >= 0 && row.answerableConfidence <= 1 ? row.answerableConfidence : null;
  const recorded = row.probabilities;
  const complete = recorded && typeof recorded === "object" && !Array.isArray(recorded) && Object.keys(recorded).sort().join() === [...ANSWER_CLASSIFICATIONS].sort().join() && Object.values(recorded).every(p => Number.isFinite(p) && p >= 0 && p <= 1) && Math.abs(Object.values(recorded).reduce((sum, p) => sum + p, 0) - 1) <= 0.000001;
  const probabilities = (title, values, chosen) => html`<ul class="wb-probs" aria-label="${`${title} probabilities`}">${values.map(([label, p]) => html`<li class="${label === chosen ? "wb-p wb-p--on" : "wb-p"}"><span class="wb-p__o">${label === chosen ? ui.icon("done", { size: "sm" }) : null}${label}</span><svg class="wb-p__b" height="8" role="img" aria-label="${`${title}: ${label}, ${p.toFixed(2)}`}" viewBox="0 0 100 8" preserveAspectRatio="none"><rect class="wb-p__bed" width="100" height="8" rx="4"></rect><rect class="wb-p__fill" width="${p * 100}" height="8" rx="4"></rect></svg><b>${p.toFixed(2)}</b></li>`)}</ul>`;
  return html`<div class="pa-why"><p class="pa-why__h">${ui.icon("spend", { size: "sm" })}<span>Why it may draft: two decisions inside the draft job's reserve</span></p><div class="pa-why__g"><div><p class="pa-why__q"><span class="code">category</span><span>all recorded options</span></p>${complete ? probabilities("category", ANSWER_CLASSIFICATIONS.map(label => [label, recorded[label]]), row.category) : html`<p>Category distribution unavailable. Recorded selected confidence: ${confidence?.toFixed(2) ?? "not recorded"}.</p>`}</div><div><p class="pa-why__q"><span class="code">answerable_from_sources</span><span>yes or no</span></p>${answerable === null ? html`<p>Source coverage distribution unavailable.</p>` : probabilities("answerable_from_sources", [["yes", answerable], ["no", 1 - answerable]], "yes")}</div></div><p class="pa-why__n">Check marks identify the selected options. The no probability is the complement of the recorded binary yes confidence. Both decisions must reach ${Number(rule?.confidence ?? 0).toFixed(2)} and the category must be allowed.</p></div><p class="pap-jev">${ui.icon("spend", { size: "sm" })}<span>Decision: ${["convention", "how-to", "decided"].includes(row.category) ? row.category : "other"} ${confidence?.toFixed(2) ?? "not recorded"}, answerable from sources ${answerable?.toFixed(2) ?? "not recorded"}</span></p>`;
}

function questionHead(parked, row, title) {
  return html`<div class="card__head"><span class="tile tone-${row?.draftExists ? "running" : "parked"}">${ui.icon(row?.draftExists ? "edit" : "parked")}</span><h2>${runLink(parked.jobId)} asked a question</h2><span class="end">${ui.chip(Number.isFinite(parked.ageMs) ? `waiting ${ageText(parked.ageMs)}` : "wait unknown", { status: "parked", icon: "clock" })}</span></div><p class="pa-who">${parked.project ? ui.ptag(parked.project) : null}<span class="code">${parked.target ?? parked.jobId}</span><span>${parked.flow ?? "run"}${parked.host ? ` on ${parked.host}` : ""}</span></p><p class="pa-where">${ui.icon("info", { size: "sm" })}<span>The question is the run's last message: read it on its forge thread or ${runLink(parked.jobId, "its run page")}.</span></p>${title ? html`<p>${title}</p>` : null}`;
}

// The card's form writes the triggers file, so it asks `changesOffered` (issue #988). Parked draws this card beside
// its failure banner, which is the one state a deployment with no answer rule draws it in: the form stood on Parked
// only while the deployment could not be read.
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

export function answererParked(view, { manualAnswer = () => null } = {}) {
  const state = view.data?.answerer;
  if (view.page === "answer-rules" && view.role === "operator" && !state?.rules?.length) return ui.card({ title: "Answer rules", body: state?.state === "ok" ? html`No answer rule is configured. Add one here before drafts can start; standing answers do not enable drafting by themselves.${answerRuleForms(view)}` : fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_READ_FAILURE });
  if (!state || !(state.rules?.length || state.rows?.length || state.state !== "ok")) return null;
  const operator = view.role === "operator";
  const s = view.data?.snapshot ?? null;
  const parkedUnread = s === null ? snapshotMissingText(view) : typeof s.parkedUnreachable === "string" && s.parkedUnreachable !== "" ? `The parked runs could not be read (${s.parkedUnreachable}); this is not an empty inbox.` : null;
  const known = resultsRead(state);
  const parked = parkedUnread === null && Array.isArray(s.parked) ? s.parked : [];
  const rows = new Map((state.rows ?? []).map(row => [row.runId, row]));
  const drafted = p => rows.get(p.jobId)?.draftExists === true && p.reason !== "awaiting-approval";
  const question = (p, i) => {
    const row = rows.get(p.jobId), rule = state.rules?.find(r => r.id === row?.ruleId);
    const draft = drafted(p);
    const privatePart = !operator ? html`<p class="pav-st">${ui.badge(draft ? "running" : "parked", draft ? "A draft is ready" : "Waiting for an answer")}<span>An operator reads and sends it.</span></p>` : draft ? html`<div class="pa-draft"><p class="pa-draft__h">${ui.badge("running", "Drafted for you")}<span>by draft run ${runLink(row.draftRunId)}</span></p><p class="pa-draft__t">The question and draft are on the run page, beside the transcript.</p>${answererSources(row.sources)}</div><p class="pa-wait__t"><b>Waiting for you to send it.</b></p>${answererProbabilities(row, rule)}<p class="pa-post">When you send it, it posts as your console token's answer, naming the draft run it came from.</p><div class="pa-act">${ui.btn({ href: `/run?${new URLSearchParams({ id: p.jobId })}`, kind: "answer", label: "Open the draft" })}<span class="pa-desktop-actions">${ui.btn({ href: `/run?${new URLSearchParams({ id: p.jobId })}#answer-draft-controls`, kind: "ghost", label: "Answer myself" })}${ui.btn({ href: `/parked/rules#narrow-${encodeURIComponent(rule?.id ?? "rule")}-${encodeURIComponent(row.category ?? "unknown")}`, kind: "ghost", label: "Don't draft these" })}</span></div>` : html`${row ? html`<p class="pa-pass"><b>${row.status === "pending" ? "The draft job is queued or running." : row.status === "dropped" ? "You dropped the draft. Yours to answer." : `Not answered for you: ${ANSWERER_PASS_WORDS[row.passReason] ?? "no eligible draft was produced"}.`}</b>${row.draftRunId ? runLink(row.draftRunId, "Open draft run") : null}</p>` : null}${manualAnswer(p, i)}`;
    return html`<article class="card card--ring tone-${draft ? "running" : "parked"} pa-q">${questionHead(p, { ...row, draftExists: draft })}${privatePart}</article>`;
  };
  const sent = (state.rows ?? []).filter(row => row.sentAt && row.sentAt >= new Date(new Date(view.now).toISOString().slice(0, 10)).getTime());
  const sentCard = !known ? null : html`<div class="pa-sent">${ui.card({ title: operator ? "Sent from a draft today" : "Answered today", body: sent.length ? sent.map(row => html`<p class="pa-done">${runLink(row.runId)} was answered by ${row.sentBy ?? "an operator"}, from a draft.${operator ? ` ${row.disposition === "edited" ? "Edited, then sent." : "Sent as drafted."}` : ""}</p>`) : html`<p>No retained answer from a draft today.</p>` })}<p class="collapsed pa-phone-sent">${ui.icon("done", { size: "sm" })}<b>${sent.length ? "Sent from a draft today:" : "No retained sent drafts today."}</b>${sent.map(row => html`<span>${runLink(row.runId)}, by ${row.sentBy ?? "an operator"}.</span>`)}</p></div>`;
  if (view.page === "answer-rules") return html`<div class="stack">${answererRules(view)}${answererStanding(view)}${(state.rules ?? []).map(rule => ui.card({ title: "Don't draft questions like this", body: html`<p>Choose the category you no longer want drafted, and preview the narrower rule: only a person applies it, and no tool can set this rule.</p>${rule.categories.map(category => html`<section id="${`narrow-${rule.id}-${category}`}"><h3>Stop drafting ${category}</h3><p>${rule.categories.length > 1 ? `Remove ${category}; keep every other field unchanged.` : "This is the final allowed category. Classify only stops all drafts and preserves the rule's other bounds."}</p><pre class="code pa-rule-code">${JSON.stringify(rule.categories.length > 1 ? { id: rule.id, categories: rule.categories.filter(value => value !== category) } : { id: rule.id, mode: "classify", categories: rule.categories }, null, 2)}</pre>${narrowForm(view, rule.id, category)}</section>`)}<p>This page proposes no wider category; a rule changes only when you confirm it.</p>` }))}</div>`;
  const yours = parked.filter(p => !drafted(p));
  const drafts = parked.filter(drafted);
  // Unread parked runs draw no count at all; unread results draw the questions unsplit, since which of them has a
  // draft is what was not read.
  const main = parkedUnread !== null ? html`${ui.banner({ status: "attention", title: parkedUnread })}${sentCard}${operator ? null : html`<p>Answers, drafts, their sources and the answer rule are for operators.</p>`}`
    : operator && !known ? html`<section id="answerer-yours" class="stack"><p class="pa-sect"><b>Waiting for a person</b><span>${parked.length}</span></p>${parked.map(question)}</section>`
    : operator ? html`<section id="answerer-yours" class="stack"><p class="pa-sect"><b>Yours to answer</b><span>${yours.length}</span></p>${yours.map(question)}</section><section id="answerer-drafted" class="stack"><p class="pa-sect"><b>Drafted for you</b><span>${drafts.length}</span></p>${drafts.map(question)}</section>${sentCard}` : html`<p class="pa-sect"><b>Waiting for a person</b><span>${parked.length}</span></p><div class="cards-2 pav-grid">${parked.map(question)}</div>${sentCard}<p>Answers, drafts, their sources and the answer rule are for operators.</p>`;
  // Over parked runs that were not read there is no question to speak of: that banner alone stands.
  const failure = state.state !== "ok" && parkedUnread === null ? ui.banner({ status: "attention", title: fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_READ_FAILURE }) : null;
  const side = operator ? html`<div class="stack pa-desktop-rule">${answererRules(view)}${answererStanding(view)}</div><p class="collapsed pa-phone-rule">Answer rules draft for you; you send. <a class="link" href="/parked/rules">Open rules and standing answers</a></p>` : null;
  return html`${failure}<div class="${operator ? "cols" : "stack"}"><div class="stack">${main}</div>${side}</div>`;
}

export function answererRun(view) {
  if (view.role !== "operator") return html``;
  const problem = view.data?.answerer?.privateDraftProblem;
  if (problem) return ui.banner({ status: "attention", title: "This draft cannot be offered", body: ANSWERER_PASS_WORDS[problem] ?? "Its retained sources could not be verified. Answer the question yourself, or restore the reviewed source." });
  const draft = offeredAnswerDraft(view);
  if (!draft) return html``;
  return ui.card({ title: "Answer draft", sub: "Only your Confirm sends it", body: html`<p>Draft run ${runLink(draft.meta.draftRunId)} for ${runLink(draft.meta.runId)}.</p><h3>Question</h3><pre class="pa-private">${draft.question}</pre><h3>Draft</h3><pre class="pa-private">${draft.draft}</pre>${answererSources(draft.sources ?? draft.meta.sources)}<div id="answer-draft-controls">${canAct(view) && draft.draft ? html`<fieldset class="pa-draft-controls" data-answerer-control disabled>${ui.actForm({ action: "answer-draft-drop", hidden: [["runId", draft.meta.runId], ["draftRunId", draft.meta.draftRunId], ["digest", draft.digest]], label: "Preview dropping the draft", kind: "ghost" })}</fieldset><noscript><p>Dropping a draft requires JavaScript for its preview and Confirm.</p></noscript>` : null}</div>` });
}
