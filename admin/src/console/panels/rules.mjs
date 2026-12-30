/**
 * Tasks > Answer rules (issue #1792, the WorkAnswerRulesCalm card; `/parked/rules`), which a drafted answer and Don't draft these lead to: what pi may
 * write when it asks something a person decided before, what became of what it wrote, and the answers a person adopted for it to use.
 *
 *   p-warc-may     how much the rule may do, one of three; with no rule, that pi drafts nothing yet
 *   p-warc-did     what became of its questions in 30 days
 *   p-warc-what    the kinds of question it drafts, a switch each, and what it never does
 *   p-warc-own     the standing answers
 *   p-warc-rest    the rest of it, a line each; p-warc-sent, -set, -file, -new and -add are what those lines and Add one open
 *
 * EVERY CHANGE IS A PERSON'S (REQ-PARKED-ANSWERER): each is a form, and no tool sets a rule. One that only lets it do less is taken at its press, any
 * other opens its preview. A draft is sent by a person and by nothing else (OQ-051), so that choice is drawn locked and no form asks for it.
 *
 * WHAT WAS NOT READ IS SAID: a file that does not load, results that did not answer and standing answers that could not be read are three sentences,
 * and none of them is drawn as a zero or an empty list.
 */
import { ANSWER_CATEGORIES } from "@edgehero/pi-dispatch/answerer";
import { hiddenIn } from "@edgehero/pi-dispatch/knowledge";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { ANSWERER_FILE_REFUSED, ANSWERER_VIEWER_UNREAD, ANSWERER_STANDING_REFUSED, ANSWERER_STANDING_UNREAD, RULE_PLACEHOLDER, keyFacts } from "./answerer.mjs";
import { RUN_ID_RE, changesOffered, deploymentUnread, noChangeText, plural, timeHtml } from "./common.mjs";
import { wfCard } from "./frame.mjs";

/** The page's fixed words. */
export const RULES_WORDS = Object.freeze({
  sub: "What pi may write for you, when it asks.",
  may: "When pi asks something you decided before",
  none: "pi drafts nothing yet",
  noneSays: "It can write the answer to what you decided before. You still send it.",
  historyUnread: "How its drafts did could not be read; no count is inferred.",
  partial: "Some kept results could not be read, so these are the least it can be.",
  noneToday: "No answer was sent from a draft today.",
  nonePartial: "None among the kept results that could be read.",
  noStanding: "No standing answer has been adopted.",
  last: "the last one: off means that it only sorts",
  changeHelp: "A draft that waits for you can't be sent once its rule changes. The question stays.",
});
/** The three kinds a rule may draft, as a person reads them; the file and the forms keep their keys. */
export const RULE_KINDS = Object.freeze({ convention: ["How we do things here", "conventions of the project"], "how-to": ["How something works", "from the code and the docs"], decided: ["What is decided already", "from your answers and the roadmap"] });
const NEVER = Object.freeze(["the product", "security", "money", "how big a task is", "approvals"]);
const SENT = "p-warc-sent", SET = "p-warc-set", FILE = "p-warc-file", NEW = "p-warc-new", ADD = "p-warc-add";
const BACK = "p-warc-rest";
const close = () => ui.btn({ href: `#${BACK}`, kind: ["sm", "ghost"], label: "Close" });

const list = (x) => (Array.isArray(x) ? x : []);
const usd = (n) => (Number.isFinite(n) ? (n > 0 && n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`) : "not known");
const money = (text) => (typeof text === "string" && text !== "" ? `$${text}` : "not known");
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const stateOf = (view) => view.data?.answerer ?? null;
const rulesOf = (view) => list(stateOf(view)?.rules);
const resultsRead = (state) => state !== null && state?.state !== "unavailable";
const fileRefused = (state) => state?.configuration === "invalid";
/** The rule the page is of: the one its address names, else the first. */
const ruleOf = (view) => rulesOf(view).find((r) => r.id === view.query?.rule) ?? rulesOf(view)[0] ?? null;
/** The file's own read of the rules, for a person's forms, or null where none is drawn. */
const fileRules = (view) => (changesOffered(view) && view.data?.fileForms && !view.data.fileForms.unread ? view.data.fileForms.answerRules : null);
const fileRule = (view, id) => (fileRules(view) ?? []).find((r) => r.id === id) ?? null;
const hiddenOf = (r, rule) => [["id", r.id], ["expectedDigest", r.digest], ["rule", JSON.stringify(rule), "json"]];
const forOperator = (draw) => (view) => (view.role === "operator" ? draw(view) : html``);
const sorts = (rule) => rule.mode === "classify";

/** One of the three ways: pressed where it is not the one it has, and locked where no form asks for it. */
function wayHtml({ icon, title, small, on = false, form = null, locked = false }) {
  const inner = html`<span class="opk-i">${ui.icon(icon)}</span><span><b>${title}</b><small>${small}</small></span><i class="nd-o${on ? " nd-o--on" : ""}" aria-hidden="true"></i>`;
  if (form === null) return html`<li><div class="op opk${on ? " opk--on" : ""}${locked ? " nd-off" : ""}"${on ? html` aria-current="true"` : null}>${inner}</div></li>`;
  return html`<li><form class="act" data-action="answer-rule-set" data-at-once autocomplete="off">${ui.hiddenFields(form)}<button class="op opk" type="submit" aria-label="${title}">${inner}</button></form></li>`;
}

/** `p-warc-may`: how much it may do in the projects it is for. */
export const rulesMay = forOperator((view) => {
  const state = stateOf(view), rule = ruleOf(view), edits = fileRules(view) !== null;
  if (rule === null) {
    if (state?.state !== "ok") return wfCard({ title: RULES_WORDS.may, body: note(fileRefused(state) ? ANSWERER_FILE_REFUSED : ANSWERER_VIEWER_UNREAD) });
    return wfCard({ title: RULES_WORDS.none, body: html`<p class="wf-say"><span>${RULES_WORDS.noneSays}</span></p>${edits ? html`<div class="tk__acts">${ui.btn({ href: `#${NEW}`, kind: ["primary"], icon: "edit", label: "Let it draft" })}${ui.btn({ href: `#${FILE}`, icon: "config", label: "Write the rule yourself" })}</div>` : null}` });
  }
  const r = fileRule(view, rule.id), way = (mode) => (r === null || (rule.mode === mode) ? null : hiddenOf(r, { ...r.rule, mode }));
  const gone = typeof view.query?.rule === "string" && view.query.rule !== rule.id ? note(html`There is no rule <span class="code">${view.query.rule}</span> any more. This is <span class="code">${rule.id}</span>.`) : null;
  return wfCard({ title: RULES_WORDS.may, sub: `in ${listed(rule.projects)}`, help: { what: "A change", body: RULES_WORDS.changeHelp, docs: "docs/answer-rules.md#when-a-rule-changes" }, body: html`${gone}<ul class="ops opks" data-slot-here>
${wayHtml({ icon: "tag", title: "Only sort them", small: "You answer all of them yourself.", on: sorts(rule), form: way("classify") })}
${wayHtml({ icon: "edit", title: "Draft, and I send", small: "pi writes the answer. You read it and send it.", on: !sorts(rule), form: way("draft") })}
${wayHtml({ icon: "shield", title: "Send without me", small: "Not possible: a person sends each answer.", locked: true })}</ul>` });
});

/** `p-warc-did`: what became of its questions in 30 days, as one bar. */
export const rulesDid = forOperator((view) => {
  const state = stateOf(view), rule = ruleOf(view);
  if (rule === null) return html``;
  const title = "In 30 days", s = resultsRead(state) ? rule.stats ?? state.stats ?? null : null;
  if (s === null) return wfCard({ title, body: note(RULES_WORDS.historyUnread) });
  const least = state.partial ? note(RULES_WORDS.partial) : null;
  const other = Math.max(0, s.jobs - s.sent - s.edited - s.dropped - s.passed);
  const parts = [["ok", s.sent, "sent as drafted"], ["run", s.edited, "you edited"], ["no", s.dropped, "dropped"], ["no", s.passed, "left to you"], ["no", other, "wait, or failed"]].filter(([, n]) => n > 0);
  if (parts.length === 0) return wfCard({ title, body: html`${note(state.partial ? RULES_WORDS.nonePartial : "pi asked nothing that this rule is for.")}${state.partial ? least : null}` });
  const end = html`<span class="rn-p"><b>${s.costPartial || state.partial ? "at least " : ""}${usd(s.costUsd)}</b> paid</span>`;
  return wfCard({ title, end, body: html`<div class="bc" role="group" aria-label="${`What became of ${state.partial ? "at least " : ""}${plural(s.jobs, "question")}`}">${parts.map(([look, n, words]) => html`<div class="bc--${look} bc-${Math.max(1, Math.round((n / s.jobs) * 12))}"><svg height="16" width="100%" aria-hidden="true"><rect width="100%" height="16" rx="5"/></svg><b>${n}</b><span>${words}</span></div>`)}</div>${least}` });
});

/** `p-warc-what`: the kinds it drafts, and what it never does. The address of a line is Don't draft these'. */
export const rulesWhat = forOperator((view) => {
  const rule = ruleOf(view);
  if (rule === null) return html``;
  const r = fileRule(view, rule.id), kinds = list(rule.categories);
  const line = (kind) => {
    const on = kinds.includes(kind), last = on && kinds.length === 1, [title, small] = RULE_KINDS[kind];
    const next = r === null || (last && sorts(rule)) ? null : last ? { ...r.rule, mode: "classify" } : { ...r.rule, categories: ANSWER_CATEGORIES.filter((k) => (k === kind ? !on : kinds.includes(k))) };
    return html`<li class="setr" id="${`narrow-${rule.id}-${kind}`}"><span><b>${title}</b><small>${last && !sorts(rule) ? RULES_WORDS.last : small}</small></span>${ui.switchHtml(next === null ? { on, label: title } : { action: "answer-rule-set", hidden: hiddenOf(r, next), on, label: title })}</li>`;
  };
  return wfCard({ title: sorts(rule) ? "What it would draft" : "What it may draft", body: html`<ul class="setl" data-slot-here>${ANSWER_CATEGORIES.map(line)}</ul><h3 class="wf-h3">Never</h3><div class="nd-x">${NEVER.map((x) => html`<span>${x}</span>`)}</div>` });
});

/** The projects this deployment has, with what each is made of; none where they were not read. */
const declared = (view) => list(view.data?.snapshot?.projects?.projects);
const membersOf = (view, names) => [...new Set(declared(view).filter((p) => names.includes(p?.id)).flatMap((p) => list(p.members)).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string"))];

/** `p-warc-own`: what a person decided for good, which a draft names when it uses one. */
export const rulesOwn = forOperator((view) => {
  const state = stateOf(view), rows = Array.isArray(state?.standing) ? state.standing : null, act = changesOffered(view);
  const end = act && rows !== null ? ui.btn({ href: `#${ADD}`, icon: "plus", label: "Add one" }) : null;
  const here = new Set(declared(view).map((p) => p?.id));
  const line = (a) => {
    // Issue #1317: an answer that came into the file with a character nobody sees is named here, since no job, draft or council reads it.
    const character = hiddenIn(a.title) ?? hiddenIn(a.text), project = list(a.projects).find((p) => here.has(p)) ?? null;
    const href = act && project !== null ? hrefOf("project-knowledge", { id: project, open: "answer", of: a.id }) : null;
    return { mark: character === null ? ui.icon("comment", { size: "sm" }) : ui.mark("fix"), title: a.title, href, small: character === null ? a.text : `It holds a character nobody sees (${character}), so nothing reads this answer.${href === null ? "" : " Write it again under Edit."}`, button: href === null ? null : ui.btn({ href, kind: ["sm", "ghost"], label: "Edit" }) };
  };
  const body = rows === null ? note(fileRefused(state) ? ANSWERER_STANDING_REFUSED : ANSWERER_STANDING_UNREAD) : rows.length === 0 ? note(RULES_WORDS.noStanding) : ui.lineList(rows.map(line), { say: true });
  return wfCard({ title: "Your standing answers", sub: rows !== null && rows.length > 0 ? "a draft names the one it used" : null, end, body: html`${body}${view.role === "operator" && deploymentUnread(view) ? note(noChangeText(view)) : null}` });
});

/** The answers sent from one of its drafts today, or null where that was not read. */
function sentOf(rule, view) {
  const state = stateOf(view);
  if (!resultsRead(state) || !Number.isFinite(view.now)) return null;
  const day = new Date(new Date(view.now).toISOString().slice(0, 10)).getTime();
  return list(state.rows).filter((row) => row?.ruleId === rule.id && Number.isFinite(row.sentAt) && row.sentAt >= day).sort((a, b) => b.sentAt - a.sentAt);
}
/** In percent, with what it has behind the point: a bar that is shown rounded would be saved rounded. */
const asPercent = (n) => String(Number((n * 100).toFixed(4)));
const percent = (n) => (Number.isFinite(n) ? `${asPercent(n)}%` : "not known");
const shortModel = (ref) => String(ref ?? "not known").split("/").at(-1);

/** `p-warc-rest`: the rest of it. */
export const rulesRest = forOperator((view) => {
  const rule = ruleOf(view), edits = fileRules(view) !== null;
  if (rule === null) return html``;
  const sent = sentOf(rule, view), partial = stateOf(view)?.partial === true;
  const known = rule.projects.find((id) => declared(view).some((p) => p?.id === id)) ?? null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "done", title: "Sent from a draft", small: sent === null ? "could not be read" : `${partial ? "at least " : ""}${sent.length} today`, href: `#${SENT}` },
    { icon: "spend", title: "How sure, and what it may cost", small: `${percent(rule.confidence)}, and ${money(rule.maxCostUsd)} a draft`, href: `#${SET}` },
    { icon: "skill", title: "The models it uses", small: `${shortModel(rule.model)}, to read only`, href: `#${SET}` },
    { icon: "config", title: "This rule, as its file has it", small: edits ? "to change or delete" : "to read", href: `#${FILE}` },
    ...rulesOf(view).filter((r) => r.id !== rule.id).map((r) => ({ icon: "layers", title: `The rule for ${listed(r.projects)}`, small: sorts(r) ? "it only sorts" : "it drafts", href: hrefOf("answer-rules", { rule: r.id }) })),
    edits ? { icon: "plus", title: "Another rule", small: "for other projects", href: `#${NEW}` } : null,
    known === null ? null : { icon: "comment", title: "What pi knows", small: `in ${known}, and what it rests on`, href: hrefOf("project-knowledge", { id: known }) },
  ]) });
});

/** `p-warc-sent`: each answer that was sent from a draft today. */
export const rulesSent = forOperator((view) => {
  const rule = ruleOf(view);
  if (rule === null) return html``;
  const sent = sentOf(rule, view), partial = stateOf(view)?.partial === true;
  const line = (row) => {
    const from = list(row.sources).find((s) => s?.kind === "standing") ?? list(row.sources)[0] ?? null;
    const inner = html`${ui.icon("done", { size: "sm" })}<span class="rn-t"><b>${RULE_KINDS[row.category]?.[0] ?? "A question"}</b>${typeof from?.name === "string" ? html`<small>from ${from.name}</small>` : null}</span><span class="rn-c">${row.sentBy ?? "an operator"}, ${row.disposition === "edited" ? "edited" : "as drafted"}</span><span class="rn-a">${timeHtml(row.sentAt, view.now)}</span>`;
    return html`<li>${RUN_ID_RE.test(row.runId ?? "") ? html`<a href="${hrefOf("run", { id: row.runId })}">${inner}</a>` : html`<div>${inner}</div>`}</li>`;
  };
  const body = sent === null ? note(RULES_WORDS.historyUnread) : sent.length === 0 ? note(partial ? RULES_WORDS.nonePartial : RULES_WORDS.noneToday) : html`<ul class="rn">${sent.map(line)}</ul>`;
  return wfCard({ title: "Sent from a draft", sub: "today", end: close(), body });
});

/** One field of a rule's form. `sendsEmpty` is not asked: a field left empty is refused by the planner, in its own words. */
const field = (id, label, name, { value = "", placeholder = null, hint = null, list = null, code = false, sends = null }) => ui.field({ id, label, hint, control: ui.input({ id, name, value, placeholder, code, list, sends, required: true }) });
const modelsHere = (view) => [...new Set(list(view.data?.modelChoices).map((one) => (typeof one === "string" ? one : one?.id)).filter((ref) => typeof ref === "string"))].sort();
/** What a rule's form asks, over `rule`: the script puts what is typed into the whole rule, so what it does not ask stays as it is (`answer-rule`). */
function ruleFields(view, rule, at) {
  const known = modelsHere(view), choices = known.length > 0 ? `${at}-models` : null;
  return html`<div class="nd-f">${field(`${at}-sure`, "How sure it has to be", "sure", { value: asPercent(rule.confidence), hint: "in percent, over 50; under it, it writes nothing" })}${field(`${at}-most`, "At most a draft, in dollars", "maxCostUsd", { value: rule.maxCostUsd ?? "" })}${field(`${at}-model`, "What writes it", "model", { value: rule.model ?? "", placeholder: "provider/model", list: choices, code: true })}${field(`${at}-decides`, "What sorts it", "decisionModel", { value: rule.decisionModel ?? "", placeholder: "openrouter/typesafe/jev-1.13", list: choices, code: true, hint: "a decision model" })}${field(`${at}-flow`, "The skill it follows", "flow", { value: rule.flow ?? "", placeholder: "answer-question", code: true, hint: "in .pi/skills of the repository" })}${field(`${at}-for`, "For these projects", "projects", { value: list(rule.projects).join(", "), placeholder: "web, api", hint: "a comma between two", sends: "list" })}</div>${choices === null ? null : html`<datalist id="${choices}">${known.map((ref) => html`<option value="${ref}"></option>`)}</datalist>`}`;
}
const ruleForm = ({ hidden, fields, label, kind = ["primary"], structured = false }) => html`<form class="act" data-action="answer-rule-set"${structured ? html` data-structured="answer-rule"` : null} autocomplete="off"><fieldset data-config-controls disabled>${ui.hiddenFields(hidden)}${fields}<div class="tk__acts">${ui.btn({ type: "submit", kind, icon: "eye", label })}${ui.btn({ href: `#${BACK}`, kind: ["ghost"], label: "Cancel" })}</div><p class="field__err" data-form-error hidden role="alert"></p></fieldset></form>`;
const jsonField = (id, label, { value = "", rows, placeholder = null }) => html`<div class="field"><label for="${id}">${label}</label>${ui.textarea({ id, name: "rule", value, rows, maxlength: 16384, placeholder, required: true, type: "json" })}<p class="field__err" data-field-error="rule" hidden></p></div>`;

/** `p-warc-set`: how sure it has to be, what it may cost, and what writes it. */
export const rulesSet = forOperator((view) => {
  const rule = ruleOf(view);
  if (rule === null) return html``;
  const r = fileRule(view, rule.id), facts = keyFacts(rule);
  const said = html`<dl class="wf-props">${[["How sure", `${percent(rule.confidence)} or more, or it writes nothing`], ["At most", `${money(rule.maxCostUsd)} a draft`], ["What writes it", rule.model], ["What sorts it", rule.decisionModel], ["Its skill", rule.flow]].map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
  const keys = facts.length === 0 ? null : html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
  return wfCard({ title: "How sure, what it may cost, and its models", end: r === null ? close() : null, body: html`${r === null ? said : ruleForm({ hidden: hiddenOf(r, r.rule), fields: ruleFields(view, r.rule, "warc-set"), label: "See what changes", structured: true })}${keys}` });
});

/** A rule as the file holds it, read only: its long lines scroll inside it. */
const heldHtml = (id, held) => html`<div class="diff"><div class="diff__h">${ui.icon("config", { size: "sm" })}${`answerRules, ${id}, in triggers.json`}</div><div class="diff__b">${JSON.stringify(held, null, 2).split("\n").map((line) => html`<span class="d-ctx">${line}</span>`)}</div></div>`;

/** `p-warc-file`: the rule as its file has it, to change whole or to delete; with none, to write one. */
export const rulesFile = forOperator((view) => {
  const rule = ruleOf(view), edits = fileRules(view) !== null;
  if (rule === null) {
    if (!edits || stateOf(view)?.state !== "ok") return html``;
    return wfCard({ title: "Write the rule yourself", body: ruleForm({ hidden: [], fields: html`${ui.field({ id: "answer-rule-id", label: "Its name", control: ui.input({ id: "answer-rule-id", name: "id", required: true, maxlength: 64, code: true }) })}${jsonField("answer-rule-new", "The rule, with the same name as its id", { rows: 6, placeholder: RULE_PLACEHOLDER })}`, label: "See it first" }) });
  }
  const r = fileRule(view, rule.id), { stats, secretsNotPassed, ...held } = rule;
  if (r === null) return wfCard({ title: "This rule, as its file has it", end: close(), body: heldHtml(rule.id, held) });
  return wfCard({ title: "This rule, as its file has it", body: html`${ruleForm({ hidden: [["id", r.id], ["expectedDigest", r.digest]], fields: jsonField("rule-json-1", "The rule", { rows: 16, value: JSON.stringify(r.rule, null, 2) }), label: "See what changes" })}<div class="tk__acts">${ui.actForm({ action: "answer-rule-set", hidden: [["id", r.id], ["expectedDigest", r.digest], ["rule", "null", "json"]], label: "Delete this rule", kind: ["sm", "danger"] })}</div>` });
});

/** A name nobody uses yet: a person is asked for none. */
const freeId = (view) => { const used = new Set((fileRules(view) ?? []).map((r) => r.id)); for (let n = 1; ; n += 1) { const id = n === 1 ? "answers" : `answers-${n}`; if (!used.has(id)) return id; } };
/** `p-warc-new`: a rule for projects that have none. It drafts, and every field is a person's to change first. */
export const rulesNew = forOperator((view) => {
  if (fileRules(view) === null || (stateOf(view)?.state !== "ok" && ruleOf(view) === null)) return html``;
  const id = freeId(view), first = ruleOf(view), covered = new Set(rulesOf(view).flatMap((r) => list(r.projects)));
  const rule = { id, projects: declared(view).map((p) => p?.id).filter((p) => typeof p === "string" && !covered.has(p)), categories: [...ANSWER_CATEGORIES], confidence: first?.confidence ?? 0.9, mode: "draft", flow: first?.flow ?? "", model: first?.model ?? "", decisionModel: first?.decisionModel ?? "", maxCostUsd: first?.maxCostUsd ?? "0.10" };
  return wfCard({ title: first === null ? "Let pi draft answers" : "Another rule", sub: "you send each one", body: ruleForm({ hidden: [["id", id], ["rule", JSON.stringify(rule), "json"]], fields: ruleFields(view, rule, "warc-new"), label: "See it first", structured: true }) });
});

/** `p-warc-add`: a standing answer. What it is about is one repository of the rule's projects; one that is not known here is typed. */
export const rulesAdd = forOperator((view) => {
  if (!changesOffered(view) || !Array.isArray(stateOf(view)?.standing)) return html``;
  const covered = [...new Set(rulesOf(view).flatMap((r) => list(r.projects)))], names = covered.length > 0 ? covered : declared(view).map((p) => p?.id).filter((p) => typeof p === "string");
  const members = membersOf(view, names);
  const place = members.length > 0 ? ui.field({ id: "warc-about", label: "For", control: ui.select({ id: "warc-about", name: "about", value: members[0], options: members.map((m) => ({ value: m, label: m.replace(/^[a-z]+:/, "") })) }) }) : ui.field({ id: "warc-about", label: "For", hint: "forge:owner/repository", control: ui.input({ id: "warc-about", name: "about", placeholder: "github:acme/web", required: true, code: true }) });
  const whose = names.length === 1 ? html`<input type="hidden" name="projects" value="${names[0]}" data-type="list">` : names.length > 1 ? ui.field({ id: "warc-projects", label: "Projects", hint: "whose questions may use it", control: ui.input({ id: "warc-projects", name: "projects", value: names.join(", "), sends: "list", required: true }) }) : ui.field({ id: "warc-projects", label: "Projects", control: ui.input({ id: "warc-projects", name: "projects", sends: "list", required: true }) });
  return wfCard({ title: "A standing answer", sub: names.length === 1 ? `for ${names[0]}` : null, body: html`<form class="act" data-action="standing-answer-add" autocomplete="off"><fieldset data-answerer-control disabled>${whose}${ui.field({ id: "warc-title", label: "What it is about", control: ui.input({ id: "warc-title", name: "title", required: true, maxlength: 120, placeholder: "Test command" }) })}${ui.field({ id: "warc-text", label: "Your answer", control: ui.textarea({ id: "warc-text", name: "text", rows: 3, maxlength: 8192, required: true, placeholder: "Run npm test for the complete suite." }) })}${place}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["primary"], icon: "eye", label: "See it first" })}${ui.btn({ href: `#p-warc-own`, kind: ["ghost"], label: "Cancel" })}</div></fieldset><noscript><p>Reading and navigation work without JavaScript; adopting a standing answer requires it.</p></noscript></form>` });
});

export const RULES_PANELS = Object.freeze([["p-warc-may", rulesMay], ["p-warc-did", rulesDid], ["p-warc-what", rulesWhat], ["p-warc-own", rulesOwn], [BACK, rulesRest], [SENT, rulesSent], [SET, rulesSet], [FILE, rulesFile], [NEW, rulesNew], [ADD, rulesAdd]]);
export const RULES_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-warc-may", "p-warc-did", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-warc-what"] }, { cls: "nt-l", items: ["p-warc-own"] }] }, BACK, { cls: "rg-part", items: [SENT, SET, FILE, NEW, ADD] }] }]);
