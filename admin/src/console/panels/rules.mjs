/**
 * The answer rules and the standing answers (issue #1357, the WorkTask card's `p-wt-rule` and `p-wt-standing`), at
 * `/parked/rules`, which a drafted answer and Don't draft these lead to: what each rule drafts and from what, how its drafts
 * did, how much it may do, and the answers a person adopted for it to cite.
 *
 * EVERY CHANGE IS A PERSON'S (REQ-PARKED-ANSWERER): each is a form whose press opens a preview, and no tool sets a rule.
 * A draft is sent by a person and by nothing else (OQ-051), so that level is drawn locked and no form asks for it.
 *
 * WHAT WAS NOT READ IS SAID: a file that does not load, results that did not answer and standing answers that could not be
 * read are three sentences, and none of them is drawn as a zero or an empty list.
 */
import { adoptedMs, hiddenIn } from "@edgehero/pi-dispatch/knowledge";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { foldHtml } from "../needs-you.mjs";
import { ANSWERER_FILE_REFUSED, ANSWERER_VIEWER_UNREAD, ANSWERER_STANDING_REFUSED, ANSWERER_STANDING_UNREAD, ANSWER_RULE_PERSON_TEXT, RULE_PLACEHOLDER, keyFacts, standingAnswerEditor } from "./answerer.mjs";
import { RUN_ID_RE, canAct, changesOffered, noChangeText, plural, timeHtml } from "./common.mjs";
import { hrefTo } from "./overview.mjs";
import { ptagOf } from "./tasks.mjs";

/** The page's fixed words. */
export const RULES_WORDS = Object.freeze({
  none: "No answer rule is configured. Add one here before drafts can start; standing answers do not enable drafting by themselves.",
  locked: "Send without me is locked: an answer a rule wrote is always sent by a person",
  never: "product decisions, security, money, scope, approvals, or what its sources do not cover",
  historyUnread: "How its drafts did could not be read; no count is inferred.",
  noneToday: "No answer was sent from a draft today.",
  nonePartial: "None among the kept results that could be read.",
  adopt: "You adopt each one, with its own preview. Adding one sends no reply. A draft cites them.",
  last: "Its last kind: stopping it leaves the rule at Classify only, with its other bounds.",
});

/** The three kinds a rule may draft, in the words its card says them; the file and the forms keep their keys. */
const KIND_WORDS = Object.freeze({ convention: "conventions", "how-to": "how-to", decided: "what is already decided" });
const DECISION = "https://github.com/edgehero/pi-dispatch/issues/753";
const card = (title, sub, body, id = null) => html`<div class="wf-card"${id === null ? null : html` id="${id}"`}><div class="wf-card__h"><h2>${title}</h2>${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const stat = (label, value, sub = null) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b>${sub === null ? null : html`<small>${sub}</small>`}</div>`;
const usd = (n) => (Number.isFinite(n) ? (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`) : "not known");
const fileRefused = (state) => state?.configuration === "invalid";
const resultsRead = (state) => state?.state !== "unavailable";
/** The file's own read of the rules, for a person's forms, or null where none is drawn. */
const fileRules = (view) => (changesOffered(view) && view.data?.fileForms && !view.data.fileForms.unread ? view.data.fileForms.answerRules : null);
const fileRule = (view, id) => (fileRules(view) ?? []).find((r) => r.id === id) ?? null;
/**
 * A form that changes, adds or deletes a rule: hidden fields, those a person fills, and one button that opens the preview,
 * from the bundle's own parts. The rule is a file's JSON, its lines as the file has them (the kit's field keeps them).
 */
const ruleForm = ({ hidden = [], fields = null, label, danger = false }) => html`<form class="act stack" data-action="answer-rule-set" autocomplete="off">${hidden.map(([name, value, type]) => html`<input type="hidden" name="${name}" value="${value}"${type === undefined ? null : html` data-type="${type}"`}>`)}${fields}<div class="tk__acts">${ui.btn({ type: "submit", kind: danger ? ["sm", "danger"] : ["sm"], label })}</div><p class="field__err" data-form-error hidden role="alert"></p></form>`;
const jsonField = (id, label, { value = "", rows, placeholder = null }) => html`<div class="field"><label for="${id}">${label}</label>${ui.textarea({ id, name: "rule", value, rows, maxlength: 16384, placeholder, required: true, type: "json" })}<p class="field__err" data-field-error="rule" hidden></p></div>`;
const change = (r, rule, label) => ui.actForm({ action: "answer-rule-set", hidden: [["id", r.id], ["expectedDigest", r.digest], ["rule", JSON.stringify(rule), "json"]], label, kind: ["sm"] });

/** How its drafts did in the last 30 days, or that this could not be read. */
function historyHtml(rule, state) {
  const s = resultsRead(state) ? rule.stats ?? state.stats ?? null : null;
  if (s === null) return html`<p class="wf-sys__l">${RULES_WORDS.historyUnread}</p>`;
  return html`<div class="wf-stats">${stat("Sent as drafted", s.sent)}${stat("Edited, then sent", s.edited)}${stat("Dropped", s.dropped, "for your own words")}${stat("Passed to you", s.passed, "no draft")}</div><p class="wf-sys__l">${plural(s.jobs, "draft job")} cost ${s.costPartial ? "at least " : ""}${usd(s.costUsd)}.${state.partial ? " Some kept results could not be read." : ""}</p>`;
}

/** How much the rule may do, in the projects it covers: the level it has, the one a person may choose, and the locked one. */
function levelHtml(rule, view) {
  const r = fileRule(view, rule.id);
  const level = (mode, label) => {
    const on = (rule.mode === "classify") === (mode === "classify");
    if (on || r === null) return html`<button type="button" aria-pressed="${on ? "true" : "false"}"${on ? null : html` disabled`}>${label}</button>`;
    return html`<form class="act" data-action="answer-rule-set" autocomplete="off"><input type="hidden" name="id" value="${r.id}"><input type="hidden" name="expectedDigest" value="${r.digest}"><input type="hidden" name="rule" value="${JSON.stringify({ ...r.rule, mode })}" data-type="json"><button type="submit" aria-pressed="false">${label}</button></form>`;
  };
  return html`<ul class="setl" data-slot-here><li class="setr"><span class="tk__top">${rule.projects.map((p) => ptagOf(p, view.data?.snapshot ?? null))}</span><div class="seg" role="group" aria-label="${`How much ${rule.id} may do`}">${level("classify", "Classify only")}${level("draft", "Draft for me")}<button type="button" aria-pressed="false" disabled>${ui.icon("slot-held", { size: "sm" })}Send without me</button></div></li></ul><p class="wf-sys__l">${RULES_WORDS.locked} (<a class="link" href="${DECISION}" rel="noreferrer noopener" target="_blank">OQ-051</a>).</p>`;
}

/** The answers sent from one of its drafts today. */
function sentHtml(rule, view) {
  const state = view.data.answerer;
  if (!resultsRead(state)) return null;
  const day = new Date(new Date(view.now).toISOString().slice(0, 10)).getTime();
  const rows = (Array.isArray(state.rows) ? state.rows : []).filter((row) => row?.ruleId === rule.id && Number.isFinite(row.sentAt) && row.sentAt >= day);
  return html`<h3 class="wf-h4">Sent from a draft today</h3>${rows.length === 0 ? html`<p class="wf-sys__l">${state.partial ? RULES_WORDS.nonePartial : RULES_WORDS.noneToday}</p>` : html`<ul class="wf-att">${rows.map((row) => html`<li>${RUN_ID_RE.test(row.runId ?? "") ? html`<a class="code" href="${hrefTo(view, "run", { id: row.runId })}">${row.runId}</a>` : html`<span class="code">${row.runId}</span>`}<span>sent by ${row.sentBy ?? "an operator"} ${row.disposition === "edited" ? "after an edit" : "as drafted"}</span><span class="muted">${timeHtml(row.sentAt, view.now)}</span></li>`)}</ul>`}`;
}

/** The kinds of question it drafts, each with a person's one press to stop it; the address of one is Don't draft these'. */
function kindsHtml(rule, view) {
  const r = fileRule(view, rule.id);
  const last = rule.categories.length === 1;
  return html`<ul class="setl" data-slot-here>${rule.categories.map((category) => {
    const narrowed = r === null || !Array.isArray(r.rule?.categories) ? null : last ? { ...r.rule, mode: "classify" } : { ...r.rule, categories: r.rule.categories.filter((c) => c !== category) };
    return html`<li class="setr" id="${`narrow-${rule.id}-${category}`}"><span>${category}<small>${last ? RULES_WORDS.last : `Remove ${category}; every other field stays.`}</small></span>${narrowed === null ? null : change(r, narrowed, `Stop drafting ${category}`)}</li>`;
  })}</ul><p class="wf-sys__l">This page proposes no wider kind; a rule changes only when you confirm it.</p>`;
}

/** A rule as the file holds it, read only: the card's file block, whose long lines scroll inside it. */
const heldHtml = (id, held) => html`<div class="diff"><div class="diff__h">${ui.icon("config", { size: "sm" })}${`answerRules, ${id}, in triggers.json, read only`}</div><div class="diff__b">${JSON.stringify(held, null, 2).split("\n").map((line) => html`<span class="d-ctx">${line}</span>`)}</div></div>`;

/** One rule, in the card's order. */
function ruleHtml(rule, view, at) {
  const state = view.data.answerer;
  const r = fileRule(view, rule.id);
  const { stats, secretsNotPassed, ...held } = rule;
  const body = html`<p class="wf-say"><span><b>${rule.mode === "classify" ? "Classify the questions" : "Draft answers"} ${rule.mode === "classify" ? "of" : "for"} ${listed(rule.projects)}${rule.mode === "classify" ? "." : " from what is already decided."}</b> ${rule.mode === "classify" ? "It writes no draft, and you answer." : "You send them."}</span></p>
    ${props([["When", `a question of ${listed(rule.projects)} waits for you; never an approval, or one that asks you to pick a named choice`], ["Starts", `a draft job: ${rule.flow}, ${rule.model}, read only tools, $${rule.maxCostUsd} a job`], ["Classifies", `with ${rule.decisionModel}, inside the same $${rule.maxCostUsd}`], ["Reads", "your standing answers, the default branch, and the earlier replies the triggers allow"], ...keyFacts(rule)])}
    <h3 class="wf-h4">Last 30 days</h3>${historyHtml(rule, state)}
    <h3 class="wf-h4">How much it may do</h3>${levelHtml(rule, view)}
    ${props([["May draft", `${listed(rule.categories.map((c) => KIND_WORDS[c] ?? c))}, each at ${rule.confidence.toFixed(2)} or more`], ["Never", RULES_WORDS.never]])}
    ${foldHtml("Don't draft questions like this", kindsHtml(rule, view))}
    ${sentHtml(rule, view)}
    ${foldHtml("The rule as its file holds it", heldHtml(rule.id, held))}
    ${r === null ? null : foldHtml("Change the rule", html`<div class="stack" data-slot-here>${ruleForm({ hidden: [["id", r.id], ["expectedDigest", r.digest]], fields: jsonField(`rule-json-${at + 1}`, "The rule, as JSON", { rows: 16, value: JSON.stringify(r.rule, null, 2) }), label: "Preview the change" })}${ruleForm({ hidden: [["id", r.id], ["expectedDigest", r.digest], ["rule", "null", "json"]], label: `Preview deleting ${r.id}`, danger: true })}</div>`)}
    <p class="wf-sys__l">${ANSWER_RULE_PERSON_TEXT}</p>`;
  return card("Answer rule", rule.id, body, `rule-${rule.id}`);
}

/** The form that adds a rule, or null where this console offers no change. */
function addHtml(view) {
  if (fileRules(view) === null) return null;
  return foldHtml("Add a rule", html`<div class="stack" data-slot-here>${ruleForm({ fields: html`<div class="field"><label for="answer-rule-id">Its id</label><input class="input" id="answer-rule-id" name="id" required maxlength="64"><p class="field__err" data-field-error="id" hidden></p></div>${jsonField("answer-rule-new", "The rule, as JSON, with the same id", { rows: 6, placeholder: RULE_PLACEHOLDER })}`, label: "Preview the add" })}</div>`);
}

/** `p-wt-rule`: each answer rule. */
export function answerRules(view) {
  if (view.role !== "operator") return html``;
  const state = view.data?.answerer ?? null;
  const rules = Array.isArray(state?.rules) ? state.rules : [];
  if (rules.length === 0) return card("Answer rules", null, state?.state === "ok" ? html`<p class="wf-sys__l">${RULES_WORDS.none}</p>${addHtml(view)}` : html`<p class="wf-sys__l">${fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_VIEWER_UNREAD}</p>`);
  const add = addHtml(view);
  return html`<div class="wf-stack">${rules.map((rule, i) => ruleHtml(rule, view, i))}${add === null ? null : card("Another rule", null, add)}</div>`;
}

/** `p-wt-standing`: the answers a person adopted, which a draft cites, and the form that adds one. */
export function standingAnswers(view) {
  if (view.role !== "operator") return html``;
  const state = view.data?.answerer ?? null;
  const rows = Array.isArray(state?.standing) ? state.standing : null;
  const cited = (n) => (!resultsRead(state) ? "how often it was cited is not known" : n === 1 ? "cited once" : `cited ${Number.isFinite(n) && n > 0 ? n : 0} times`);
  const when = (a) => { const at = adoptedMs(a); return at === null ? "when it was adopted is not recorded" : `adopted ${new Date(at).toISOString()}`; };
  // Issue #1317: an answer that came into the file with a character nobody sees is named here, since no job, draft or council reads it.
  const unseen = (a) => { const character = hiddenIn(a.title) ?? hiddenIn(a.text); return character === null ? null : html`<small>It holds a character nobody sees (${character}), so nothing reads this answer. Take it out in triggers.json.</small>`; };
  const body = rows === null ? html`<p class="wf-sys__l">${fileRefused(state) ? ANSWERER_STANDING_REFUSED : ANSWERER_STANDING_UNREAD}</p>`
    : rows.length === 0 ? html`<p class="wf-sys__l">No standing answer has been adopted.</p>`
    : html`<ul class="wf-next">${rows.map((a) => html`<li>${ui.icon("flag", { size: "sm" })}<span><b>${a.title}</b><small>${a.text}</small><small>${cited(a.used)}; ${when(a)}</small>${unseen(a)}</span></li>`)}</ul>`;
  const form = changesOffered(view) ? standingAnswerEditor({ id: "standing-new", projects: [...new Set((state?.rules ?? []).flatMap((r) => r.projects))] }) : canAct(view) ? html`<p class="wf-sys__l">${noChangeText(view)}</p>` : null;
  return card("Standing answers", "adopted by you", html`${body}${form}<p class="wf-sys__l">${RULES_WORDS.adopt}</p>`);
}
