/**
 * The steps of a To do (issue #1743, the WorkTodo card): what to do, where, and the thing itself, so that a person does each one where
 * it stands. One drawing on every page that has a To do; what a request in full adds is who wrote them.
 *
 * THE ORDER OF A STEP is always the same: what, where, what it deletes, the command, the page, the message or the small steps, where a
 * command comes from, what it changes and what you see then. What a step lacks is not there. A step that is one line of text, as every
 * one was before, is its line.
 *
 * A COMMAND IS TEXT FOR A PERSON. Nothing here runs one and no button does. Every line of it stands in an element of its own and Copy
 * takes those lines and nothing else (`script.mjs`), so what is copied is what was read. One that held a secret has no Copy, since it
 * would not work, and one that waits for what an earlier step shows has a Copy that waits too. What a person fills in is quoted for the
 * shell in the browser and is never sent.
 *
 * WHERE A COMMAND COMES FROM is what the worker found (`command-source.mjs`), never what pi says of itself: a file with its lines, that pi
 * wrote it, or nothing at all where the commit could not be read.
 *
 * EVERY ADDRESS IS JUDGED HERE AGAIN: https with no user in it, in the form the browser writes it back, with its host beside the button
 * unless it is the forge the request came from. Mail opens in the person's own program and only for what reads as an address of mail.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { requestCommandPlaces, requestStepPoints } from "@edgehero/pi-dispatch/request-contract";
import { STEPS_DRAFT_WAIT_MS, stepsWanted } from "@edgehero/pi-dispatch/steps-draft";
import { todoWhereText } from "@edgehero/pi-dispatch/question-todo";
import { artifactFileHref } from "../artifact-links.mjs";
import { forgeFileLinkOf, forgeRepositoryLinkOf } from "../read-model.mjs";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { timeHtml } from "./when.mjs";

/** The words a step is drawn in, for the ledgers and the tests. */
export const STEP_WORDS = Object.freeze({
  ask: "Ask pi for the steps",
  askAgain: "Ask pi again",
  askStop: "Stop it",
  askWaits: "pi writes the steps here. A machine takes it",
  askRuns: "pi writes the steps here now. It takes about a minute.",
  askUnread: "Whether pi was asked for the steps could not be read. Load the page again.",
  command: "The command",
  copy: "Copy",
  takeBack: "Take it back",
  secret: "[a secret was here]",
  lostCommand: "It looked like a key, so pi-dispatch never kept it. There is no Copy, since this would not work.",
  lostOpen: "Its address held what looked like a key, so pi-dispatch never kept it.",
  lostMessage: "A part of it looked like a key, so pi-dispatch never kept that. Read it whole before you write it yourself.",
  piWrote: "pi wrote this. No file of the project has it, so read it before you run it.",
  waits: "Copy waits for what you fill in at",
  same: "The same as",
  mail: "Open in your mail",
  copyText: "Copy the text",
  phone: "Needs your computer, in",
  phoneOther: "Needs",
  notNeeded: "Not needed",
  evening: "Remind me at",
  another: "Another time",
  phoneSays: "A step for a page works here. The one for your computer waits, and stands on the same page there.",
  phoneOnly: "The step for your computer waits, and stands on the same page there.",
  phoneSaysMany: "A step for a page works here. The ones for your computer wait, and stand on the same page there.",
  phoneOnlyMany: "The steps for your computer wait, and stand on the same page there.",
  folds: Object.freeze({ computer: "Show the command", page: "Show the page", message: "Show the message", place: "Show the step" }),
});

const GLYPHS = Object.freeze({ computer: "terminal", page: "globe", message: "comment", place: "box" });
const REDACTED = "[redacted]";
const REDACTED_RE = /\[redacted\]/;

/** Text with what an agent set between backticks in the type of code, and no other markup. */
const codeOf = (text) => String(text).split(/`([^`\n]+)`/).map((bit, i) => (i % 2 === 1 ? html`<code>${bit}</code>` : bit));
/** Text with the redactor's mark in a person's words. */
const secretsOf = (text) => String(text).split(REDACTED_RE).map((bit, i) => (i === 0 ? bit : html`<b>${STEP_WORDS.secret}</b>${bit}`));
/** The agent's words as a sentence. One that begins with a name (acme/web, docs/a.md, gh_token) keeps it as it is written. */
const sentence = (text) => `${/^[a-z]+(?![\w./:@-])/.test(text) ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text}${/[.!?]$/.test(text) ? "" : "."}`;
const size = (bytes) => (!Number.isFinite(bytes) ? "" : bytes >= 1024 ** 2 ? `, ${(bytes / 1024 ** 2).toFixed(1)} MB` : bytes >= 1024 ? `, ${Math.round(bytes / 1024)} KB` : `, ${bytes} bytes`);

/** An https address as the browser writes it back, or null for one no button may lead to. */
function addressOf(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.username === "" && url.password === "" ? url : null;
  } catch {
    return null;
  }
}

/** The host of the forge a request came from, whose name needs no saying beside a button. */
function forgeHostOf(stands, env) {
  const base = forgeRepositoryLinkOf({ kind: stands?.forge, repo: stands?.repo }, env);
  return base === null ? null : new URL(base).host;
}

/** `of` names the step for a screen reader, which hears one button like the next where several steps have one. */
const button = (label, icon, attrs = null, of = null) => html`<button class="btn btn--sm" type="button"${attrs}>${ui.icon(icon, { size: "sm" })}<span>${label}</span>${of === null ? null : html`<span class="sr"> ${of}</span>`}</button>`;

/**
 * A command, whole: each line an element of its own. A line that does not fit goes on under itself, further in, so nobody takes its second
 * half for a line of its own. `shown` is what earlier steps show, name to its step and label, and `n` the step's own number.
 */
function commandHtml(step, shown, n) {
  const { command } = step;
  const lost = step.lost === "command";
  const places = lost ? [] : requestCommandPlaces(command, [...shown.keys()]);
  let at = 0;
  const line = (text) => {
    const from = at;
    at += text.length + 1;
    if (text === "") return html`<span><br></span>`;
    if (lost) return html`<span>${secretsOf(text)}</span>`;
    const bits = [];
    let last = 0;
    for (const place of places.filter((p) => p.at >= from && p.at < from + text.length)) {
      const start = place.at - from;
      bits.push(text.slice(last, start), html`<mark data-do-place="${place.name}">{${place.name}}</mark>`);
      last = start + place.name.length + 2;
    }
    return html`<span>${bits}${text.slice(last)}</span>`;
  };
  const lines = command.split("\n").map(line);
  const box = html`<div class="do-c${lost ? " do-c--off" : lines.length === 1 ? " do-c--1" : ""}" data-do-command><pre tabindex="0" role="region" aria-label="${STEP_WORDS.command} of step ${String(n)}">${lines}</pre>${lost ? null : button(STEP_WORDS.copy, "layers", html` data-do-copy disabled`, `the command of step ${n}`)}</div>`;
  const needs = [...new Set(places.map((p) => p.name))].map((name) => shown.get(name));
  const waits = needs.length === 0 ? null : html`<p class="do-f" data-do-waits>${STEP_WORDS.waits} ${needs.map((s, i) => `${i === 0 ? "" : " and "}step ${s.n}`).join("")}.</p>`;
  return html`${box}${lost ? html`<p class="do-f">${STEP_WORDS.lostCommand}</p>` : waits}`;
}

/** Where the command comes from, as the worker found it; null where it could not look. */
function sourceHtml(step, stands, env) {
  const { source } = step;
  if (source === undefined || step.lost === "command") return null;
  if (source === "pi") return html`<p class="do-f do-f--own">${ui.icon("eye", { size: "sm" })}<span>${STEP_WORDS.piWrote}</span></p>`;
  if (typeof source?.path !== "string" || !Number.isSafeInteger(source.from) || !Number.isSafeInteger(source.to)) return null;
  const words = `${source.path}, ${source.from === source.to ? `line ${source.from}` : `lines ${source.from} to ${source.to}`}`;
  const href = forgeFileLinkOf({ kind: stands?.forge, repo: stands?.repo, commit: source.commit, path: source.path, line: source.from, to: source.to }, env);
  return html`<p class="do-f">${STEP_WORDS.same} ${href === null ? words : ui.outLink({ href, label: words })}</p>`;
}

/** The button that opens the exact page, its host beside it unless it is the forge's own. */
function openHtml(step, forgeHost) {
  if (step.lost === "open") return html`<p class="do-f">${STEP_WORDS.lostOpen}</p>`;
  const url = step.open === undefined ? null : addressOf(step.open.url);
  if (url === null) return null;
  // Work by hand is done at the thing: its page is something to read beside it, not the place to go to.
  if (step.where?.kind === "place" && step.parts !== undefined) return html`<p class="do-f">${ui.outLink({ href: url.href, label: step.open.label })}${url.host === forgeHost ? null : html` <span class="ny__host">${url.host}</span>`}</p>`;
  return html`<div class="tk__acts">${ui.outLink({ href: url.href, label: step.open.label, btn: ["sm"], icon: "globe" })}${url.host === forgeHost ? null : html`<span class="ny__host">${url.host}</span>`}</div>`;
}

const MAIL_RE = /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;
/** The address that opens a message in the person's own mail, or null where `to` is no address of mail. */
export function mailHrefOf({ to, subject, text }) {
  const all = String(to).split(/\s*,\s*/);
  if (!all.every((one) => MAIL_RE.test(one))) return null;
  // A line ends with both characters in a mail (RFC 6068).
  const query = [...(subject === undefined ? [] : [`subject=${encodeURIComponent(subject)}`]), `body=${encodeURIComponent(text.replace(/\r?\n/g, "\r\n"))}`].join("&");
  return `mailto:${all.map((one) => encodeURIComponent(one).replaceAll("%40", "@")).join(",")}?${query}`;
}

/** A message, whole and ready to send: to whom, its subject, all of its text, and its files to download. pi-dispatch never sends one. */
function messageHtml(step, stands) {
  const { to, subject, text, files = [] } = step.message;
  const lost = step.lost === "message";
  const row = (k, v) => html`<div><dt>${k}</dt><dd>${lost ? secretsOf(v) : v}</dd></div>`;
  const file = (f) => {
    const name = typeof f === "string" ? f : f?.file;
    if (typeof name !== "string") return null;
    if (typeof f === "string" || f.held !== undefined || typeof stands?.run !== "string") return html`<p class="do-f">${name}: it was not kept, so it is not here.</p>`;
    return html`<a class="link" href="${artifactFileHref({ id: stands.run }, name, stands.host ?? null)}" download="${name}">${ui.icon("box", { size: "sm" })}${name}${size(f.size)}</a>`;
  };
  const href = lost ? null : mailHrefOf(step.message);
  const acts = lost ? null : html`<div class="tk__acts">${href === null ? null : html`<a class="btn btn--sm" href="${href}">${ui.icon("comment", { size: "sm" })}${STEP_WORDS.mail}</a>`}${button(STEP_WORDS.copyText, "layers", html` data-do-copy disabled`)}</div>`;
  return html`<div class="do-m"><dl>${row("To", to)}${subject === undefined ? null : row("Subject", subject)}</dl><p class="ny__body" data-do-text tabindex="-1">${lost ? secretsOf(text) : linesOf(text)}</p>${files.map(file)}${acts}</div>${lost ? html`<p class="do-f">${STEP_WORDS.lostMessage}</p>` : null}`;
}

/** What an older step has that only names another place (issue #1743): a button to that file or address, where one can be built. */
export function stepPointsAt(step, stands, env) {
  const line = { do: step.text };
  const points = step.where === undefined ? requestStepPoints(line) : null;
  if (points === null) return null;
  const href = points.kind === "file" ? forgeFileLinkOf({ kind: stands?.forge, repo: stands?.repo, commit: null, path: points.text.replace(/^\.?\//, "") }, env) : points.kind === "address" ? addressOf(points.text)?.href ?? null : null;
  return { ...points, href };
}

/** Why pi came back without steps, by the closed words of `STEPS_DRAFT_WHY`, and what it cost. */
function notWritten(d) {
  const model = `${d.provider}/${d.model}`;
  const why = {
    cap: `What it may spend, $${formatMicros(d.capMicros)}, had no room for it with ${model}.`,
    bound: `${model} was billed more for one call than it was weighed at, so nothing of it is used.`,
    budget: "A limit of the deployment or of the project is reached.",
    model: `${model} may not be used on ${d.host ?? "its machine"}, or did not let it in. Look at Connections.`,
    image: `The job image on ${d.host ?? "the machine that took it"} is too old for this. Rebuild it.`,
    repository: `${d.host ?? "The machine that took it"} could read neither the file nor the issue. Look at Connections.`,
    changed: "The request changed after you asked.",
    "no-draft": "What it read does not say how to do this.",
  }[d.why] ?? (d.state === "expired" ? "No machine took it in time." : d.state === "stopped" || d.reason === "operator-cancel" ? "It was stopped." : "It ended before it was done.");
  return `pi wrote no steps. ${why} ${d.state === "expired" || d.costMicros === 0 ? "Nothing was spent." : Number.isSafeInteger(d.costMicros) ? `It cost $${formatMicros(d.costMicros)}.` : `Its whole cap, $${formatMicros(d.capMicros)}, counts as spent.`}`;
}
/**
 * Ask pi for the steps, for the first step that holds nothing to do: the button, or where the last ask stands. One press is for all of them, so
 * no other step has it. `todo.asking` is what the load read (`stepsAskedOf`), which is there for an operator alone. `{ said, button }`, each where there is one.
 */
function askHtml(question, { asking }, act) {
  if (!act || asking === undefined) return {};
  if (asking.unread) return { said: html`<p class="do-f">${STEP_WORDS.askUnread}</p>` };
  const d = asking.draft;
  const ask = (label, again) => (Number.isSafeInteger(asking.capMicros) && asking.capMicros > 0 ? ui.actForm({ action: "steps-draft", hidden: [["questionId", question.id], ["generation", String(question.generation), "int"], ...(again === null ? [] : [["again", again]])], label, kind: ["sm"], icon: "comment" }) : null);
  if (d === null) return { button: ask(STEP_WORDS.ask, null) };
  if (d.state === "pending" || d.state === "running") {
    const said = d.state === "running" ? STEP_WORDS.askRuns : `${STEP_WORDS.askWaits} within ${STEPS_DRAFT_WAIT_MS / 60_000} minutes, or nothing is spent.`;
    return { said: html`<p class="do-f" role="status">${said}</p>`, button: ui.actForm({ action: "steps-draft-stop", hidden: [["draft", d.id]], label: STEP_WORDS.askStop, kind: ["sm", "ghost"] }) };
  }
  // Written, and the request still asks what it asked: its new steps are on their way to this page.
  if (d.state === "drafted") return {};
  return { said: html`<p class="do-f">${notWritten(d)}</p>`, button: ask(STEP_WORDS.askAgain, d.id) };
}

/** For a step that holds nothing to do: the button to the place it names, beside the one that asks pi for the steps. */
function elsewhereHtml(step, points, { said = null, button: asks = null }, forgeHost) {
  const url = step.done || points === null || points.href === null ? null : new URL(points.href);
  if (url === null && said === null && asks === null) return null;
  const open = url === null ? null : html`${ui.outLink({ href: points.href, label: points.kind === "file" ? `Open ${points.text}` : "Open that page", btn: ["sm"], icon: "globe" })}${points.kind === "address" && url.host !== forgeHost ? html`<span class="ny__host">${url.host}</span>` : null}`;
  return html`${said}${open === null && asks === null ? null : html`<div class="tk__acts"${asks === null ? null : html` data-slot-here`}>${open}${asks}</div>`}`;
}

/** Whether every step is ticked, or was over already: Done is what a person says next. */
export const todoAllDone = (todo) => Array.isArray(todo?.steps) && todo.steps.length > 0 && todo.steps.every((step) => step.done === true);
/**
 * What stands over the button that ends it (issue #1872): `open` while a step is, `all` once every one is ticked, which a tick alone told nobody, and null for one of fewer
 * than two. `pasted` is that pi asked for words that somebody else writes: one of its steps is a message to send, so what comes back is an answer.
 */
export function todoEndHeads(todo, who = "pi") {
  const steps = Array.isArray(todo?.steps) ? todo.steps : [];
  const pasted = Boolean(todo?.report?.note) && steps.some((step) => step.message !== undefined);
  const many = steps.length === 2 ? "both" : `all ${steps.length}`;
  const over = steps.some((step) => step.skip !== undefined);
  return { pasted, open: pasted ? "When you have their answer" : steps.length > 1 ? `When ${many} are done` : "When it is done", all: steps.length < 2 ? null : over ? `Nothing is left to do, and ${who} doesn't know it yet` : `${many.charAt(0).toUpperCase()}${many.slice(1)} are ticked, and ${who} doesn't know it yet` };
}
/** How many steps that are still to do need a computer. */
export const todoNeedsComputer = (todo) => (Array.isArray(todo?.steps) ? todo.steps.filter((step) => step.done !== true && step.where?.kind === "computer").length : 0);
/** How far the steps are, in words: one that nobody had to do is not said to be done. */
export function todoDoneText(steps) {
  const none = steps.filter((step, i) => step.skip !== undefined && step.skip !== i + 1).length;
  return `${steps.filter((step) => step.done).length - none} of ${steps.length} done${none === 0 ? "" : `, ${none} not needed`}`;
}

/**
 * The steps in order, as boxes a person ticks where `act` says this console takes it, else as they stand. Each box is a form of its own,
 * drawn off until the script has armed it; what it posts is the step's number and the state the person gave it. The part it all stands in
 * is filled again after a tick (`data-todo-steps`, `todo-part.mjs`), with this function's markup.
 */
export function todoStepsInner(question, todo, { now = null, act = false, full = false, author = null, env = {} } = {}) {
  const steps = Array.isArray(todo?.steps) ? todo.steps : [];
  if (steps.length === 0) return null;
  const stands = todo.stands ?? null;
  const forgeHost = forgeHostOf(stands, env);
  const said = todoDoneText(steps);
  const heads = todoEndHeads(todo, author ?? "pi");
  // What a step shows is asked for on this page alone and gone once it is read again: a ticked step whose box a later command waits for stays open.
  const waited = (step, i) => step.value !== undefined && steps.some((later, k) => k > i && later.done !== true && typeof later.command === "string" && later.lost !== "command" && requestCommandPlaces(later.command, [step.value.name]).length > 0);
  const idsOf = (n) => html`<input type="hidden" name="questionId" value="${question.id}"><input type="hidden" name="generation" value="${String(question.generation)}" data-type="int"><input type="hidden" name="steps" value="${String(n)}" data-type="int">`;
  const shown = new Map();
  const [firstWanted] = stepsWanted(todo);
  // Issue #1872: with one step the button under it says it all, so there is nothing to tick. One that was ticked before, or is over already, can be taken back.
  const one = steps.length === 1;
  const step1Said = steps[0].done ? said : null;
  const row = (step, i) => {
    const n = i + 1;
    // A step after one that was over already: nobody has to do it, and it has no box, since the one that ended it takes it back.
    const skipped = step.skip !== undefined && step.skip !== n;
    const kind = step.where?.kind ?? null;
    const by = step.done && step.by ? html`<span class="do-by">${skipped ? null : html`<span class="sr">ticked by </span>`}${step.by}${Number.isSafeInteger(step.at) ? html`, ${timeHtml(step.at, now, { since: "Ticked" })}` : null}</span>` : null;
    const title = html`<b>${step.text}</b>`;
    const label = html`<label class="do-t"><input type="checkbox"${step.done ? html` checked` : null}${act ? html` data-answerer-control` : null} disabled>${title}</label>`;
    const head = skipped || one ? html`<p class="do-t">${title}</p>` : act ? html`<form class="act" data-action="todo-tick" data-tick autocomplete="off">${idsOf(n)}${label}</form>` : label;
    const state = skipped ? html`<span>${STEP_WORDS.notNeeded}, since step ${String(step.skip)} was over already</span>` : step.skip === n ? html`<span>${step.over ?? "It was over already"}</span>` : null;
    const place = kind === null ? null : html`${ui.icon(GLYPHS[kind] ?? "box", { size: "sm" })}${kind === "computer" ? html`<span class="do-w__d">${todoWhereText(step.where)}</span><span class="do-w__p">${/^\S+, in \S/.test(step.where.name) ? STEP_WORDS.phoneOther : STEP_WORDS.phone} ${step.where.name}</span>` : html`<span>${todoWhereText(step.where)}</span>`}`;
    const where = place === null && state === null && by === null ? null : html`<p class="do-w">${place}${state}${by}</p>`;
    const points = stepPointsAt(step, stands, env);
    const note = [...(step.changes === undefined ? [] : [/^(?:it|this|that)\b/i.test(step.changes) ? sentence(step.changes) : `It changes ${sentence(step.changes).replace(/^./, step.changes.charAt(0))}`]), ...(step.then === undefined ? [] : [sentence(step.then)])].join(" ");
    const body = [
      step.deletes === undefined ? null : html`<p class="do-f do-f--warn">${ui.icon("attention", { size: "sm" })}<span>${sentence(step.deletes)}</span></p>`,
      step.command === undefined ? null : commandHtml(step, shown, n),
      sourceHtml(step, stands, env),
      step.message === undefined ? null : messageHtml(step, stands),
      step.parts === undefined ? null : html`<ol class="rq-ol">${step.parts.map((part) => html`<li>${codeOf(part)}</li>`)}</ol>`,
      openHtml(step, forgeHost),
      step.value === undefined ? null : html`<label class="field do-v"><span class="field__l">${step.value.label}</span><input class="input" type="text" data-do-value="${step.value.name}" data-do-asks="${step.value.label}" autocomplete="off" spellcheck="false" maxlength="300"></label>`,
      note === "" ? null : html`<p class="do-n">${codeOf(note)}</p>`,
      elsewhereHtml(step, points, n === firstWanted ? askHtml(question, todo, act) : {}, forgeHost),
      step.over === undefined || step.done || !act ? null : html`<form class="act tk__acts" data-action="todo-tick" data-tick data-do-over autocomplete="off">${idsOf(n)}<input type="hidden" name="over" value="true" data-type="json"><button class="btn btn--sm" type="button" data-answerer-control disabled>${ui.icon("done", { size: "sm" })}<span>${step.over}</span></button></form>`,
      !one || !step.done || !act ? null : html`<form class="act tk__acts" data-action="todo-tick" data-tick data-do-back autocomplete="off">${idsOf(n)}<button class="btn btn--sm btn--ghost" type="button" data-answerer-control disabled>${ui.icon("rerun", { size: "sm" })}<span>${STEP_WORDS.takeBack}</span></button></form>`,
    ].filter((part) => part !== null);
    if (step.value !== undefined) shown.set(step.value.name, { n, label: step.value.label });
    // What a step holds folds away once it is ticked, and on a phone where it needs a computer: the script closes that one there.
    const fold = body.length === 0 ? null : html`<details class="do-d"${step.done && !waited(step, i) ? null : html` open`} data-do-fold="${String(n)}"${step.done && waited(step, i) ? html` data-do-waited` : null}><summary>${STEP_WORDS.folds[kind] ?? STEP_WORDS.folds.place}</summary><div class="do-b">${body}</div></details>`;
    return html`<li class="do-s${step.done ? " do-s--done" : ""}${kind === "computer" ? " do-s--pc" : ""}${skipped || one ? " do-s--no" : ""}">${head}${where}${fold}</li>`;
  };
  return html`<ol class="do" aria-label="${one ? "What to do" : `Steps, ${said}`}">${steps.map(row)}</ol>${one ? html`<p class="sr" data-todo-said>${step1Said}</p>` : html`<p class="do-p" data-todo-said data-end-open="${heads.open}" data-end-all="${heads.all}"${todoAllDone(todo) ? html` data-todo-all` : null}>${said}</p>`}${act ? html`<p class="ny__s" data-todo-why hidden></p>` : null}`;
}
