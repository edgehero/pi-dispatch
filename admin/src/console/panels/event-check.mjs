/**
 * Check an event (issue #1359, the WorkEventCheck card), at `/automation/check`: describe an event, see which automation would
 * start a task and why the others would not, what that task would meet now, and the rules that never take effect; and at its
 * foot a whole triggers file, checked as `pi-dispatch triggers check` checks it.
 *
 * EVERYTHING HERE READS. The event goes to `/api/trigger-check` and the file to `/api/triggers-file-check`: two JSON POSTs
 * that meet an action's Host, Origin, JSON, body-size and session guards, make no ticket and no audit row, and stay on a
 * read-only console. The answers are the receiver's own filters (`matchTriggerEvent`), the worker's own order of what a job
 * meets (`applies-view.mjs`) and the loaders' own judgement (`judgeDeploymentTriggers`). Nothing is held: the worker asks again
 * when a task starts. A pasted file is checked in memory, never written, logged or put in an address.
 *
 * THE ANSWER'S THREE PANELS (Which automation would start, What it would meet now, The others) are drawn empty with the page and
 * filled by the script from the server's answer (`eventCheckParts`), each in its own column as the card lays them out. A page
 * handed an answer (`data.eventCheck`, `data.fileCheck`) draws it in place, as the script leaves the panels once it has one: the
 * same renderers, so each state can be drawn and looked at. Never takes effect is the deployment's, so it is drawn with the
 * page, for every role in its words (`neverForRole`).
 *
 * WHAT A ROLE SEES. A viewer has the whole page, as the card says: a viewer reads the files and changes nothing either way. The
 * names of a lock and of a wait check stay an operator's (`appliesForRole`). An agent's whole-file check says which services
 * take the file and its counts, never a loader's reason, which can name this deployment's settings and folders.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { CHECK_ACTORS, CHECK_EVENTS, CHECK_FORGE_WORDS, CHECK_LIMITS, CHECK_PR_ACTIONS, CHECK_PR_AUTHORS, CHECK_REVIEW_BODIES, CHECK_REVIEW_STATES } from "../../trigger-check.mjs";
import { APPLIES_NOTICE } from "../../applies-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, exactTimeHtml, plural, runLink, shownPath } from "./common.mjs";
import { automationTabs } from "./section-tabs.mjs";

/** The page's own words, the WorkEventCheck card's, for its ledger and its tests. */
export const EVENT_CHECK_WORDS = Object.freeze({
  title: "Automations",
  crumb: "Check an event",
  sub: "Describe an event: which automation would start, and what its task would meet.",
  form: "An event",
  check: "Check",
  notKept: "Nothing is sent, queued or spent, and your text is not kept.",
  noScript: "Checking an event needs JavaScript in this browser, so nothing you type here is ever put in the address bar.",
  asks: "What other events ask for",
  asksSub: "shown when they apply",
  result: "Which automation would start",
  resultBefore: "Describe an event and press Check. Nothing is sent, queued or spent.",
  meet: "What it would meet now",
  meetSub: "in the order the worker asks",
  meetHelp: "Each row is one thing the worker asks before it starts this task, in its own order. What comes after the marked one is asked again once that is fixed.",
  meetBefore: "Once an automation would start, what its task would meet is here.",
  meetNone: "No automation would start, so nothing is asked.",
  meetLocal: "A command on a machine starts no task, so nothing here is asked of it.",
  meetUnread: "What its task would meet could not be read here.",
  others: "The others, and why not",
  othersBefore: "Each automation says here why it would not start.",
  othersNone: "The triggers file holds no other automation.",
  othersUnjudged: "No rule was judged.",
  never: "Never takes effect",
  neverNone: "Nothing: every automation here can start and run.",
  neverUnread: "What never takes effect could not be read here.",
  nothing: "No automation would start",
  nothingSays: "Each rule says why under The others. Nothing would happen.",
  newOne: "New automation for this event",
  unchecked: "It could not be checked",
  notSent: "No delivery was sent or queued, and nothing was spent.",
  noFile: "The triggers file does not load",
  noFileSays: "No rule can be judged until it does.",
  wholeFile: "Check a whole file",
  file: "Check a whole triggers file",
  fileSub: "before you put it in place",
  fileSays: "From git, or edited by hand: check it before it replaces the one in use. It writes nothing, and tells no service.",
  fileLabel: "Paste it, or choose a file",
  fileCheck: "Check it",
  fileChoose: "Choose a file",
  terminal: "Or in a terminal",
  fileBefore: "No answer yet: paste a file, or choose one, and press Check it.",
  moved: "Nothing was moved: put the file in place yourself, and each service reads it again.",
  unjudged: "It could not be judged here",
  checks: "A real delivery must also pass",
  viewer: "As a viewer",
  viewerSays: "You may check an event too: it reads the files and changes nothing.",
  stays: "the whole page: the form, the rule that would match, the others, what the task would meet, what never takes effect, and the whole-file check",
  held: "nothing of the check; the links to change a limit open pages a viewer reads without their buttons",
  agentFile: "Which services take a file, and its counts. Why one refuses it is a person's to read.",
  // What a matched route adds (the card's Other answers): the check asks no queue, so each says what happens where a task is
  // at work or pi waits for an answer, never that one is.
  atWork: "If a task is at work on this item, the comment goes to that attempt as a message instead, or starts one when it ends. It starts no second task.",
  answers: "If pi waits for an answer on this item, the comment is that answer, and its run goes on.",
  answersOrStarts: "If pi waits for an answer on this item, the comment is that answer; otherwise it starts this task.",
  command: "A command on a machine is told that something happened, never the text.",
  commandToo: "Beside it, a command on a machine waits for the same event. It is told that something happened, never the text.",
  offSays: "would take it, and is switched off: it starts nothing until a person switches it on.",
});

/** What happens, as the form says it (the card's words), by the check's own event names. */
export const EVENT_WORDS = Object.freeze({ "issue-labeled": "An issue gets a label", "issue-opened": "An issue opens", "issue-comment": "A comment on an issue", "pull-request": "A pull request", "pull-request-comment": "A comment on a pull request", "issue-closed": "An issue closes" });
/** Who does it, as an assumption the person makes: the check asks no forge. */
export const ACTOR_WORDS = Object.freeze({ write: "With write access", read: "With read access only", self: "pi-dispatch itself" });
export const AUTHOR_WORDS = Object.freeze({ write: "With write access", read: "With read access only" });
export const REVIEW_STATE_WORDS = Object.freeze({ approved: "Approved", changes_requested: "Changes requested", commented: "Commented" });
export const REVIEW_BODY_WORDS = Object.freeze({ present: "It has a summary", empty: "No summary" });

/** The card's table of what the other events ask for, each row the field the form then shows. */
export const EVENT_ASKS = Object.freeze([
  ["A comment", `the comment, at most ${CHECK_LIMITS.comment.toLocaleString("en-US")} characters`],
  ["A pull request", "its action, in that forge's own words; on GitHub, whether its author has write access"],
  ["A submitted review, on GitHub", "its verdict, whether it has a summary, and the reviewer's login if a local command waits for one"],
  ["A changed label, on GitLab or Azure DevOps", "the labels it had before, since those two send both"],
]);

/** What a real delivery is checked for that this check does not ask (the card's `p-wec-checks`), each with its mark. */
export const DELIVERY_CHECKS = Object.freeze([
  ["shield", "Its signature", "that it comes from the forge"],
  ["key", "Who did it", "write access, asked of the forge; never pi-dispatch's own comments"],
  ["folder", "Its repository", "that it is connected here, and on Azure DevOps the one the rule names"],
  ["layers", "Not twice", "the same delivery, and the same task and skill within 10 minutes"],
]);

/** The services a triggers file is loaded by, as a sentence names them (`TRIGGERS_READERS`' words). */
const READER_WORDS = Object.freeze({ worker: "the worker", receiver: "the receiver", poller: "the poller", "watch collector": "the watch collector" });
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * A card of this page: the shell's `wf-card` with its head, as the card draws it. `subPart` and `endPart` name the answer's part
 * the head's count or its end is, which the script fills; such a part is drawn even while it is empty.
 */
function card({ title, help = null, sub = null, end = null, subPart = null, endPart = null, body }) {
  const subHtml = sub === null && subPart === null ? null : html`<span class="wf-card__sub"${subPart === null ? null : html` data-event-check-part="${subPart}"`}>${sub}</span>`;
  const endHtml = end === null && endPart === null ? null : html`<span class="wf-card__end"${endPart === null ? null : html` data-event-check-part="${endPart}"`}>${end}</span>`;
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${subHtml}${endHtml}</div>${body}</div>`;
}

/** One line of an answer: its mark (or the empty slot) and its words. */
const say = (mark, body, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say ${tone}`}">${mark === undefined ? null : html`${ui.mark(mark, { beside: false })} `}<span>${body}</span></p>`;

/** A rule as the answer names it: its number and, where it has one, its name. */
const ruleWords = ({ row, name }) => (typeof name === "string" ? `Rule ${row}, ${name}` : `Rule ${row}`);

// ── The form ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A select whose options each forge has its own of (`data-check-forge`), the script showing the chosen forge's; `chosen` the forge and value held. */
function forgeOptions(byForge, words = null, chosen = null) {
  return Object.entries(byForge).flatMap(([forge, values]) => values.map((value) => html`<option value="${value}" data-check-forge="${forge}"${chosen !== null && chosen.forge === forge && chosen.value === value ? html` selected` : null}>${words?.[value] ?? value}</option>`));
}

const plainOptions = (values, words, chosen = null) => values.map((value) => html`<option value="${value}"${value === chosen ? html` selected` : null}>${words[value]}</option>`);

/** One field of the form, drawn disabled: the script arms it, so without one nothing can be sent into the address bar. */
function checkField(name, id, label, control, { wide = false } = {}) {
  return html`<div class="${wide ? "field wf-fields__w" : "field"}" data-check-field="${name}"><label for="${id}">${label}</label>${control}</div>`;
}

/**
 * `p-wec-form`: the event, the fields another event asks for, and Check. A page handed the event it answered
 * (`data.eventCheckInput`) holds it in the form, as the script leaves a person's own words there after a check.
 */
export function eventCheckForm(v) {
  const W = EVENT_CHECK_WORDS;
  const labelsMax = CHECK_LIMITS.labels * (CHECK_LIMITS.label + 1);
  const given = v?.data?.eventCheckInput ?? {};
  const value = (name) => (given[name] === undefined ? null : html` value="${String(given[name])}"`);
  const lines = (name) => (Array.isArray(given[name]) ? given[name].join("\n") : typeof given[name] === "string" ? given[name] : "");
  const forge = given.forge ?? null;
  const fields = html`<div class="wf-fields wf-fields--3">
${checkField("forge", "wec-f", "Forge", html`<select class="select" id="wec-f" name="forge" disabled>${plainOptions(Object.keys(CHECK_EVENTS), CHECK_FORGE_WORDS, forge)}</select>`)}
${checkField("repository", "wec-r", "Repository", html`<input class="input input--code" id="wec-r" name="repository" maxlength="${String(CHECK_LIMITS.repository)}" placeholder="owner/repository"${value("repository")} required autocomplete="off" spellcheck="false" disabled>`)}
${checkField("event", "wec-e", "What happens", html`<select class="select" id="wec-e" name="event" disabled>${forgeOptions(CHECK_EVENTS, EVENT_WORDS, { forge, value: given.event })}</select>`)}
${checkField("actor", "wec-a", "Who does it", html`<select class="select" id="wec-a" name="actor" disabled>${plainOptions(CHECK_ACTORS, ACTOR_WORDS, given.actor ?? null)}</select>`)}
${checkField("labels", "wec-l", "Its labels, one a line", html`<textarea class="textarea input--code" id="wec-l" name="labels" rows="1" maxlength="${String(labelsMax)}" spellcheck="false" disabled>${ui.textareaText(lines("labels"))}</textarea>`)}
${checkField("number", "wec-n", "Its number", html`<input class="input" id="wec-n" type="number" name="number" min="1" max="2147483647"${value("number")} autocomplete="off" disabled>`)}
${checkField("action", "wec-pa", "Its action", html`<select class="select" id="wec-pa" name="action" disabled>${forgeOptions(CHECK_PR_ACTIONS, null, { forge, value: given.action })}</select>`)}
${checkField("prAuthor", "wec-pu", "Its author", html`<select class="select" id="wec-pu" name="prAuthor" disabled>${plainOptions(CHECK_PR_AUTHORS, AUTHOR_WORDS, given.prAuthor ?? null)}</select>`)}
${checkField("reviewState", "wec-rs", "The review's verdict", html`<select class="select" id="wec-rs" name="reviewState" disabled>${plainOptions(CHECK_REVIEW_STATES, REVIEW_STATE_WORDS, given.reviewState ?? null)}</select>`)}
${checkField("reviewBody", "wec-rb", "The review's summary", html`<select class="select" id="wec-rb" name="reviewBody" disabled>${plainOptions(CHECK_REVIEW_BODIES, REVIEW_BODY_WORDS, given.reviewBody ?? null)}</select>`)}
${checkField("reviewAuthor", "wec-ru", "The reviewer's login, if a command waits for one", html`<input class="input input--code" id="wec-ru" name="reviewAuthor" maxlength="44" placeholder="reviewer-app[bot]"${value("reviewAuthor")} autocomplete="off" spellcheck="false" disabled>`)}
${checkField("previousLabels", "wec-pl", "The labels it had before, one a line", html`<textarea class="textarea input--code" id="wec-pl" name="previousLabels" rows="1" maxlength="${String(labelsMax)}" spellcheck="false" disabled>${ui.textareaText(lines("previousLabels"))}</textarea>`, { wide: true })}
${checkField("comment", "wec-c", "The comment", html`<textarea class="textarea" id="wec-c" name="comment" rows="3" maxlength="${String(CHECK_LIMITS.comment)}" spellcheck="false" disabled>${ui.textareaText(lines("comment"))}</textarea>`, { wide: true })}
</div>`;
  const asks = html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${W.asks}</b><span>${W.asksSub}</span></summary><div class="wf-fold__b"><div class="wt-wrap"><table class="wt"><thead><tr><th scope="col">The event</th><th scope="col">Also asks</th></tr></thead><tbody>${EVENT_ASKS.map(([event, asks]) => html`<tr><td>${event}</td><td>${asks}</td></tr>`)}</tbody></table></div></div></details>`;
  const body = html`<form class="wf-stack" data-trigger-check autocomplete="off">${fields}<div class="tk__acts"><button class="btn btn--sm btn--primary" type="submit" disabled>${ui.icon("search", { size: "sm" })}${W.check}</button><span class="muted">${W.notKept}</span></div><noscript><p class="wf-say">${W.noScript}</p></noscript></form>${asks}`;
  return card({ title: W.form, body });
}

// ── The answer: which automation, what it meets, the others ──────────────────────────────────────────────────────────────

/** A part of the answer: drawn empty with the page, its contents the server's answer once the script has one. */
const part = (name, inner) => html`<div class="wf-stack" data-event-check-part="${name}"${name === "result" ? html` role="region" aria-label="${EVENT_CHECK_WORDS.result}" aria-live="polite" tabindex="-1"` : null}>${inner}</div>`;

/** The first sentence of a row's words, for the one line under the match. */
const firstSentence = (says) => String(says).split(/\. (?=[A-Z])/)[0].replace(/\.$/, "");

/** Whether the task would get far, in one line, from What it would meet now: its mark and its words. */
function verdictLine(meets) {
  if (meets === null || meets === undefined) return null;
  if (meets.off) return say("fix", "It is switched off, so it starts nothing until a person switches it on.");
  const first = meets.rows.find((r) => r.key === meets.first) ?? null;
  if (first !== null && first.state === "refuses") return say("fix", html`It would not get far now: ${firstSentence(first.says)}.`);
  if (first !== null) return say("run", html`It would wait${first.until !== undefined ? html` until ${exactTimeHtml(first.until)}` : null}: ${first.name}, ${firstSentence(first.says)}.`);
  if (meets.verdict === "clear") return say("ready", `Nothing read here would stop it now.${meets.later.length > 0 ? ` ${plural(meets.later.length, "more is", "more are")} asked only when its run starts.` : ""}`);
  const names = (keys) => listed(keys.map((key) => meets.rows.find((r) => r.key === key)?.name ?? key));
  const unread = meets.unread.length > 0 ? `${names(meets.unread)} could not be read` : null;
  const depends = meets.depends.length > 0 ? `${names(meets.depends.map((d) => d.key))} ${meets.depends.length === 1 ? "depends" : "depend"} on what is not settled yet` : null;
  return say(undefined, `Not known whether it would get far: ${[unread, depends].filter(Boolean).join(", and ")}.`);
}

/** Whether the same task and skill were asked in the last ten minutes: the event then joins that job and starts none. */
function recentLine(recent) {
  if (recent?.state === "joins") return say(undefined, html`The same task and skill were asked in the last ten minutes, so this event would join ${recent.jobs.length > 1 ? html`${recent.jobs.length} jobs, ${runLink(recent.jobId)} the first,` : runLink(recent.jobId)} and start no second one.`);
  if (recent?.state === "joins-some") return say(undefined, `The same task and skill were asked in the last ten minutes: ${recent.jobs.length} of its ${recent.of} copies would join the jobs that run, and the others start.`);
  return null;
}

/** What the matched route adds: a comment to a task at work, an answer to a question, a command on a machine. */
function routeLine(match) {
  const W = EVENT_CHECK_WORDS;
  if (match.route === "steer-or-start" || match.route === "follow-up-or-start") return say(undefined, W.atWork);
  if (match.route === "parked-answer") return say(undefined, W.answers);
  if (match.route === "pending-parked") return say(undefined, W.answersOrStarts);
  return null;
}

/** The answer's first panel, `p-wec-result`, for a check's `result` (null before one). */
export function resultHtml(result, { role = null } = {}) {
  const W = EVENT_CHECK_WORDS;
  if (result === null || result === undefined) return say(undefined, W.resultBefore);
  if (result.refusal) {
    const file = ["triggers-unavailable", "triggers-too-large", "trigger-limit"].includes(result.refusal.code);
    if (file) return html`${say("fix", html`<b>${W.noFile}.</b> ${W.noFileSays}${result.refusal.code === "triggers-unavailable" ? null : ` ${result.refusal.sentence}`}`)}<div class="tk__acts"><a class="link" href="#p-wec-file">${W.wholeFile}</a></div>`;
    return say("fix", html`<b>${W.unchecked}.</b> ${result.refusal.sentence} ${W.notSent}`);
  }
  const lines = [];
  const match = result.matched;
  if (result.off) lines.push(say(undefined, html`<b>${ruleWords(result.off)}</b> ${W.offSays}`));
  if (match && match.route === "local-event") {
    lines.push(say("ready", html`<b>${ruleWords(match)}</b>, and it would run the command <b>${match.command}</b> on a machine.`, "tone-ok"));
    lines.push(say(undefined, W.command));
  } else if (match) {
    lines.push(say("ready", typeof match.flow === "string" ? html`<b>${ruleWords(match)}</b>, and it would run the skill <b>${match.flow}</b>.` : typeof match.command === "string" ? html`<b>${ruleWords(match)}</b>, and it would run the command <b>${match.command}</b>.` : html`<b>${ruleWords(match)}</b> would take it.`, "tone-ok"));
    if (match.borrowed) lines.push(say(undefined, `Its next word, ${match.flow}, is ${match.borrowed.row === undefined ? "a skill this deployment allows" : `rule ${match.borrowed.row}'s skill`}, so the task runs ${match.flow}. Everything else stays rule ${match.row}'s.`));
    const route = routeLine(match);
    if (route !== null) lines.push(route);
    const verdict = verdictLine(result.meets);
    if (verdict !== null) lines.push(verdict);
    lines.push(recentLine(result.meets?.recent));
    if ((result.localMatched ?? []).length > 0) lines.push(say(undefined, W.commandToo));
  } else {
    lines.push(say(undefined, html`<b>${W.nothing}.</b> ${W.nothingSays}`));
    if (role === "operator") lines.push(html`<div class="tk__acts"><a class="link" href="${hrefOf("trigger-add")}">${W.newOne}</a></div>`);
  }
  return html`${lines}`;
}

/** The link at the head of Which automation would start: the matched rule's own page. */
function openRule(result) {
  const match = result?.matched;
  return match && Number.isSafeInteger(match.index) ? html`<a class="link" href="${hrefOf("trigger", { index: match.index })}">Open rule ${match.row}</a>` : null;
}

const STOP_MARKS = Object.freeze({ refuses: "fix", holds: "run" });

/**
 * Where a row is changed, as a link a reader may follow. A row no page of this console changes (the forge's branch protection)
 * has none: its own words name the forge, and a line in the link's place would fall in the mark's column on a phone.
 */
const setInHtml = ({ label, page, query, anchor }) => (page === null || page === undefined ? null : html`<a class="link" href="${hrefOf(page, query ?? null)}${anchor ? `#${anchor}` : ""}">${label}</a>`);

/** The names a row holds for an operator alone: its locks and its checks, as the file writes them. */
const ownNames = (row) => { const names = row.own?.locks ?? row.own?.checks ?? []; return names.length === 0 ? null : html` (${names.map((name, i) => html`${i > 0 ? ", " : null}<span class="code">${name}</span>`)})`; };

/** What it would meet now, in the worker's order: each group closed with its word, the one that stops it open (`p-wec-meet`). */
export function meetHtml(result) {
  const W = EVENT_CHECK_WORDS;
  if (result === null || result === undefined || result.refusal) return say(undefined, W.meetBefore);
  if (!result.matched) return say(undefined, W.meetNone);
  if (result.matched.route === "local-event") return say(undefined, W.meetLocal);
  const meets = result.meets;
  if (meets === null || meets === undefined) return say(undefined, W.meetUnread);
  const stopAt = meets.first === null ? -1 : meets.groups.findIndex((g) => meets.rows.some((r) => r.key === meets.first && r.group === g.key));
  const groups = meets.groups.map((group, at) => {
    const rows = meets.rows.filter((r) => r.group === group.key);
    const firstAt = rows.findIndex((r) => r.key === meets.first);
    const items = rows.length === 0 ? html`<li>${ui.mark(null)}<span><b>Nothing</b><span>here concerns it</span></span></li>` : rows.map((row, i) => html`<li${at === stopAt && firstAt >= 0 && i > firstAt ? html` class="is-after"` : null}>${ui.mark(STOP_MARKS[row.state] ?? null)}<span><b>${row.name}</b><span>${row.says}${ownNames(row)}</span></span>${setInHtml(row.setIn)}</li>`);
    const cls = stopAt >= 0 && at > stopAt ? "wf-fold wf-meet__g is-after" : "wf-fold wf-meet__g";
    return html`<details class="${cls}"${at === stopAt ? html` open` : null}><summary>${ui.mark(STOP_MARKS[group.state] ?? null)}<b>${group.name}</b><span>${group.word}</span>${ui.icon("chev-r", { size: "sm" })}</summary><div class="wf-fold__b"><ul class="wf-meet">${items}</ul></div></details>`;
  });
  return html`${groups}<p class="wf-sys__l">${APPLIES_NOTICE}</p>`;
}

/** Each other rule and why it would not start (`p-wec-others`), the winner left out. */
export function othersHtml(result) {
  const W = EVENT_CHECK_WORDS;
  if (result === null || result === undefined) return say(undefined, W.othersBefore);
  if (result.refusal) return say(undefined, W.othersUnjudged);
  const winner = result.matched?.index ?? null;
  const rows = (result.rules ?? []).filter((r) => r.index !== winner);
  if (rows.length === 0) return say(undefined, W.othersNone);
  const who = (r) => (typeof r.name === "string" ? r.name : typeof r.flow === "string" ? html`<span class="code">${r.flow}</span>` : typeof r.command === "string" ? html`<span class="code">${r.command}</span>` : "-");
  return html`<div class="wt-wrap"><table class="wt wt--why"><thead><tr><th scope="col" class="num">Rule</th><th scope="col">Automation</th><th scope="col">Why not</th></tr></thead><tbody>${rows.map((r) => html`<tr><td class="num">${r.row}</td><td>${who(r)}</td><td>${r.why ?? r.sentence}</td></tr>`)}</tbody></table></div>`;
}

/** How many other rules the answer names, for the head of The others. */
const othersCount = (result) => (result && !result.refusal && Array.isArray(result.rules) ? String(result.rules.filter((r) => r.index !== (result.matched?.index ?? null)).length) : null);

/**
 * The server's answer to one check, as the three panels' contents the script puts in place (`{ result, meet, others, othersSub,
 * open }`): the same words the panels draw, from the same renderers.
 */
export function eventCheckParts(result, { role = null } = {}) {
  return { result: String(resultHtml(result, { role })), meet: String(meetHtml(result)), others: String(othersHtml(result)), othersSub: othersCount(result) ?? "", open: String(openRule(result) ?? "") };
}

/** The answer a page was handed, else none: a page the server draws holds none, and the script fills the panels. */
const answerOf = (v) => v?.data?.eventCheck ?? null;

/** `p-wec-result`: which automation would start, and in one line whether it would get far. */
export function eventCheckResult(v) {
  const answer = answerOf(v);
  return card({ title: EVENT_CHECK_WORDS.result, end: openRule(answer), endPart: "open", body: part("result", resultHtml(answer, { role: v?.role ?? null })) });
}

/** `p-wec-meet`: what its task would meet now, with what its rows mean behind the ?. */
export function eventCheckMeet(v) {
  const W = EVENT_CHECK_WORDS;
  return card({ title: W.meet, help: ui.tip({ what: "this list", body: W.meetHelp, docs: "docs/console.md#check-an-event" }), sub: W.meetSub, body: part("meet", meetHtml(answerOf(v))) });
}

/** `p-wec-others`: every other automation and why it would not start. */
export function eventCheckOthers(v) {
  const answer = answerOf(v);
  return card({ title: EVENT_CHECK_WORDS.others, sub: othersCount(answer), subPart: "others-sub", body: part("others", othersHtml(answer)) });
}

// ── Never takes effect ───────────────────────────────────────────────────────────────────────────────────────────────────

/** What could not be judged, by the file that was not read (`neverOf`'s `untold`). */
const UNTOLD_WORDS = Object.freeze({ triggers: "The triggers file could not be read.", "pause-windows": "The pause windows could not be read.", limits: "The limits a job cap is held against could not be read." });

/** What a note's button does: change a cap, the pause windows, or open the rule that never starts. */
function neverAct(note) {
  const label = note.reason === "job-cap-over-window" ? "Change its cap" : note.reason === "no-open-hour" ? "Change the pause windows" : `Open rule ${note.rows[0]}`;
  const { page, query, anchor } = note.setIn;
  return ui.btn({ kind: ["sm"], icon: "edit", label, href: `${hrefOf(page, query ?? null)}${anchor ? `#${anchor}` : ""}` });
}

/** `p-wec-never`: what the files prove can never start or run, this deployment's, in every role's words. */
export function eventCheckNever(v) {
  const W = EVENT_CHECK_WORDS;
  const never = v.data?.never ?? null;
  if (never === null) return card({ title: W.never, body: say(undefined, W.neverUnread) });
  const untold = never.untold.length === 0 ? null : html`<li>${ui.mark(null)}<span><b>Not judged</b><small>${[...new Set(never.untold.map((u) => UNTOLD_WORDS[u.file] ?? UNTOLD_WORDS.limits))].join(" ")}</small></span></li>`;
  if (never.notes.length === 0 && untold === null) return card({ title: W.never, sub: "0", body: say(undefined, W.neverNone) });
  const notes = never.notes.map((n) => html`<li>${ui.mark("fix")}<span><b>${n.title}</b><small>${n.sentence}</small></span></li>`);
  const acts = never.notes.length === 0 ? null : html`<div class="tk__acts">${never.notes.map(neverAct)}</div>`;
  return card({ title: W.never, sub: never.notes.length === 0 ? null : String(never.notes.length), body: html`<ul class="wf-next">${notes}${untold}</ul>${acts}` });
}

// ── A whole triggers file ────────────────────────────────────────────────────────────────────────────────────────────────

/** The largest file the whole-file check takes, the event check's own bound on the file it reads (1 MiB). */
export const FILE_CHECK_TEXT_BYTES = CHECK_LIMITS.fileBytes;

/**
 * The largest request that carries one: a file's JSON string is longer than the file by what it escapes (a quote, a
 * backslash, a line break), so the body may be twice the text. A body over it is refused before it is read whole.
 */
export const FILE_CHECK_BODY_BYTES = 2 * FILE_CHECK_TEXT_BYTES + 1024;

/**
 * `p-wec-file`: folded at the foot of the page, with no answer until a person asks. A page handed an answer (`data.fileCheck`)
 * draws it open, its file (`data.fileCheckText`) in the box, as the script leaves a person's paste there.
 */
export function eventCheckFile(v) {
  const W = EVENT_CHECK_WORDS;
  const answer = v?.data?.fileCheck ?? null;
  const form = html`<form class="wf-stack" data-triggers-file-check data-max-bytes="${String(FILE_CHECK_TEXT_BYTES)}" autocomplete="off"><div class="field"><label for="wec-ft">${W.fileLabel}</label><textarea class="textarea input--code" id="wec-ft" name="text" rows="3" spellcheck="false" placeholder="{ &quot;version&quot;: 23, &quot;triggers&quot;: [ … ] }" disabled>${ui.textareaText(v?.data?.fileCheckText ?? "")}</textarea></div><input id="wec-ff" type="file" accept=".json,application/json,text/plain" hidden><div class="tk__acts"><button class="btn btn--sm btn--primary" type="submit" disabled>${ui.icon("doctor", { size: "sm" })}${W.fileCheck}</button><button class="btn btn--sm" type="button" data-file-choose disabled>${ui.icon("folder", { size: "sm" })}${W.fileChoose}</button></div><div class="wf-stack" data-triggers-file-answer role="region" aria-label="${W.file}" aria-live="polite" tabindex="-1">${answer === null ? say(undefined, W.fileBefore) : fileAnswerHtml(answer)}</div><noscript><p class="wf-say">${W.noScript}</p></noscript></form>`;
  const terminal = html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${W.terminal}</b></summary><div class="wf-fold__b"><p><span class="code">pi-dispatch triggers check triggers.json.new</span></p></div></details>`;
  return html`<div class="wf-card wf-card--fold"><details class="wf-fold"${answer === null ? null : html` open`}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${W.file}</b><span>${W.fileSub}</span></summary><div class="wf-fold__b">${say(undefined, W.fileSays)}${form}${terminal}</div></details></div>`;
}

/**
 * The request's body for the whole-file check, closed and bounded before anything reads it: `{ text }`, or `{ refusal }` with a
 * sentence that quotes nothing of what was sent.
 */
export function parseFileCheckInput(body) {
  const refusal = (sentence) => ({ refusal: sentence });
  if (body === null || typeof body !== "object" || Array.isArray(body) || Object.keys(body).some((key) => key !== "text")) return refusal("Send the file as text, and nothing else.");
  if (typeof body.text !== "string" || body.text.trim() === "") return refusal("Paste a triggers file, or choose one, first.");
  if (Buffer.byteLength(body.text, "utf8") > FILE_CHECK_TEXT_BYTES) return refusal(`The file is larger than ${FILE_CHECK_TEXT_BYTES / 1024 / 1024} MiB, so it was not checked.`);
  return { text: body.text };
}

/**
 * A loader's words with every absolute path cut to its last name (`shownPath`), as every page shows a path: a reason may
 * name the deployment's triggers file, a cron folder or a private endpoint folder, and a page carries no host path.
 */
export function withoutPaths(text) {
  return String(text).replace(/(^|[\s"'(=])(\/(?!\/)[^\s"'(),;]*|[A-Za-z]:\\[^\s"'(),;]*)/g, (_, lead, path) => `${lead}${shownPath(path.replace(/[.:]+$/, ""))}${path.match(/[.:]+$/)?.[0] ?? ""}`);
}

/**
 * The check's answer for one role (`judgeDeploymentTriggers`' and `triggersNeverOf`'s, the text left out): `{ readers,
 * refusals, counts, off, notes, never, problem }`, every reason with its paths cut (`withoutPaths`). An agent's has the
 * readers, which of them refuse and the counts: never a loader's reason, a note or a problem's words.
 */
export function fileCheckAnswer(judged, { role = "viewer" } = {}) {
  const agent = role === "agent";
  if (judged === null || typeof judged !== "object") return { problem: "The check did not answer." };
  if (typeof judged.problem === "string" && !judged.result) return { problem: agent ? "This deployment's settings could not be told, so the file was not judged." : withoutPaths(judged.problem) };
  const r = judged.result;
  const refusals = r.refusals.map(({ readers, reason }) => ({ readers: [...readers], reason: agent ? null : withoutPaths(reason) }));
  return {
    readers: [...r.readers],
    refusals,
    counts: r.counts === null ? null : { ...r.counts, off: (r.off ?? []).length },
    notes: agent ? [] : r.notes.map(withoutPaths),
    never: agent || judged.never === null || judged.never === undefined ? null : { notes: judged.never.notes.map(({ reason, title, sentence }) => ({ reason, title: withoutPaths(title), sentence: withoutPaths(sentence) })), untold: judged.never.untold.map(withoutPaths) },
    problem: null,
  };
}

/** How the whole-file check's Never takes effect names an automation: as every page does, its row and its name. */
export const neverRuleOf = (index, entry) => { const name = automationName(entry, index, () => null); return `rule ${index + 1}${name === null ? "" : `, ${name}`}`; };

/** And a place: a repository as it is, a folder by its last name (`neverForRole`'s rule), since a page carries no host path. */
export const neverPlaceOf = (scope) => (/^(?:\/|[A-Za-z]:[\\/])/.test(scope) ? `the folder ${scope.split(/[\\/]/).filter(Boolean).at(-1) ?? ""}` : scope);

/** `13 rules: 6 on a forge, 4 on a schedule, 2 watching and 1 spent.`, each kind there is. */
function countsWords({ triggers, cron, forge, watch, off }) {
  const spent = triggers - cron - forge - watch - off;
  const kinds = [[forge, "on a forge"], [cron, "on a schedule"], [watch, "watching"], [off, "switched off"], [spent, "spent"]].filter(([n]) => n > 0).map(([n, what]) => `${n} ${what}`);
  return `${plural(triggers, "rule")}${kinds.length > 0 ? `: ${listed(kinds)}` : ""}.`;
}

/** The whole-file check's answer, drawn where the panel waits for it: refused or taken, by each service that reads it. */
export function fileAnswerHtml(answer) {
  const W = EVENT_CHECK_WORDS;
  const li = (icon, body) => html`<li>${ui.icon(icon, { size: "sm" })}<span>${body}</span></li>`;
  const moved = li("info", W.moved);
  if (typeof answer?.refusal === "string") return html`<div class="wf-kept" role="status"><p class="wf-h4">${ui.mark("fix")} ${W.unchecked}</p><ul>${li("info", answer.refusal)}</ul></div>`;
  if (answer?.problem) return html`<div class="wf-kept" role="status"><p class="wf-h4">${ui.mark("fix")} ${W.unjudged}</p><ul>${li("info", answer.problem)}${moved}</ul></div>`;
  const refusing = [...new Set(answer.refusals.flatMap((r) => r.readers))];
  const taking = answer.readers.filter((r) => !refusing.includes(r));
  const named = (readers) => upper(listed(readers.map((r) => READER_WORDS[r] ?? r)));
  const head = refusing.length > 0 ? html`${ui.mark("fix")} Refused by ${refusing.length} of the ${plural(answer.readers.length, "service")} that read it` : html`${ui.mark("ready")} ${answer.readers.length === 1 ? "The 1 service that reads it takes it" : `All ${answer.readers.length} services take it`}`;
  const items = [
    ...answer.refusals.map((r) => li("failed", html`<b>${named(r.readers)}</b> ${r.reason === null ? `${r.readers.length === 1 ? "refuses" : "refuse"} it.` : upper(r.reason)}`)),
    // What a start on it would do, as \`pi-dispatch triggers check\` ends a refusal.
    ...(refusing.length > 0 ? [li("info", `${named(refusing)} started on this file would refuse to start, and would not be restarted; one already running keeps the last copy that loaded.`)] : []),
    ...(refusing.length > 0 && taking.length > 0 ? [li("done", html`<b>${named(taking)}</b> ${taking.length === 1 ? "takes" : "take"} it.`)] : []),
    ...(answer.counts === null ? [] : [li("info", countsWords(answer.counts))]),
    ...answer.notes.map((note) => li("info", upper(note))),
    ...(answer.never?.notes ?? []).map((n) => li("attention", html`<b>${W.never}: ${n.title}.</b> ${n.sentence}`)),
    ...(answer.never?.untold ?? []).map((line) => li("info", upper(line))),
    moved,
  ];
  return html`<div class="wf-kept" role="status"><p class="wf-h4">${head}</p><ul>${items}</ul></div>`;
}

// ── What the check leaves out, and as a viewer ───────────────────────────────────────────────────────────────────────────

/** `p-wec-checks`: what a real delivery is still checked for, which a described event is not. */
export function eventCheckDelivery() {
  return card({ title: EVENT_CHECK_WORDS.checks, body: html`<ul class="wf-next">${DELIVERY_CHECKS.map(([icon, what, how]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${what}</b><small>${how}</small></span></li>`)}</ul>` });
}

/** `p-wec-viewer`: what a viewer has here, drawn for a reader who changes nothing (a viewer, an agent, a read-only console's operator sees the page whole). */
export function eventCheckViewer(v) {
  const W = EVENT_CHECK_WORDS;
  if (canAct(v) || v.role === "operator") return html``;
  const agent = v.role === "agent";
  return card({ title: W.viewer, body: html`<p class="wf-say"><span>${ui.icon("eye", { size: "sm" })} <b>${agent ? "Agent." : "Viewer."}</b> ${W.viewerSays}</span></p><ul class="wf-next"><li>${ui.icon("done", { size: "sm" })}<span><b>Stays</b><small>${W.stays}</small></span></li><li>${ui.icon("slot-held", { size: "sm" })}<span><b>Held back</b><small>${agent ? W.agentFile : W.held}</small></span></li></ul>` });
}

/** The head's words: the section's title, this view's crumb, and the card's sub line. */
export function eventCheckHead() {
  return { title: EVENT_CHECK_WORDS.title, crumb: EVENT_CHECK_WORDS.crumb, description: EVENT_CHECK_WORDS.sub };
}

/** The views row under the head, Check an event current. */
export const eventCheckTabs = (v) => automationTabs(v);
