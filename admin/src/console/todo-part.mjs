/**
 * A To do in the console (issue #1470, `REQ-QUESTION-LIFECYCLE` "A To do", the WorkNeedsYou card's `p-wny-todo`): its facts, its
 * steps, the form that reports it, and what stands in the form's place while it waits for a day, the same wherever it is drawn
 * (Home, Needs you, the board, its task, the run that asked). `needs-you.mjs` `needItemHtml` places them in the item's three sizes.
 *
 * IT ENDS WHERE ITS LAST STEP ENDS (issue #1872). One button stands right under the steps, Done, tell pi, with what comes of it, the most that may cost and what
 * pi asked to have back (`endHtml`, `todo-report`). Every other answer is a press beside them that leads to a form of its own in their place (`?do=`, `TODO_DO`): a
 * day to wait for (`todo-hold`) and I don't agree (`todo-report`, or `todo-site` where pi may look itself, issue #1745). What stopped pi has the
 * button that takes that away on its own line (`todoTriedHtml`). The owner did what was asked, ticked it, and the queue never heard it, since the answer
 * was a choice in a form somewhere else, or was not there at all.
 * REJECTED: sending it by the last tick. Done starts a run, and a wrong tick would too. So a tick tells nobody, and once all are ticked the part says so.
 * REJECTED: a form that opens inside a row of a list. A live update of Home would hold a whole panel still under a half typed note.
 *
 * A TICK APPLIES AT ONCE (design/system/README.md, the second press that needs no Confirm): it starts nothing, stops nothing and spends
 * nothing, and the same box takes it back. The browser script previews and confirms it itself, where the server says so, and puts
 * the steps as the server draws them back in their place (`data-todo-steps`): the page is not read again.
 *
 * A COST OUTSIDE IS TEXT, its amount beside its currency with the words that it is pi's estimate. It never becomes a
 * number here, so nothing can add it to what pi-dispatch spent.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l)): `todoStandsText` and `todoViewerText` are every role's, counts, dates and fixed words
 * off the question's public shape. The steps, whom it is for, the cost, who ordered it and every note come from an operator's
 * read (`questionTodoOf`), and the controls stand on a console that takes changes alone.
 */
import { TODO_HOLD_MAX_MS, TODO_HOLD_NOTE_MAX, TODO_NOTE_MAX, TODO_REFERENCE_MAX, isTodo, todoCameBack, todoDayMs, todoDayOf, todoHeld, todoSaidText, todoWay } from "@edgehero/pi-dispatch/question-todo";
import { firstSitesOf } from "../egress-answer.mjs";
import { openedBy } from "../sites-opened.mjs";
import { TODO_TASKS_SHOWN } from "../todo-task-view.mjs";
import { listed, reasonWords, shortRef } from "../words.mjs";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { FOLDER_ASK_WORDS, inFolder, startFold } from "./folder-question-part.mjs";
import { canAct, moneyHtml } from "./panels/common.mjs";
import { hrefOf } from "./addresses.mjs";
import { RULE_MAX } from "./project-keep.mjs";
import { LOOK_MAX, siteFrom, TODO_RULES, TODO_WAY_WORDS, todoWays as waysOf } from "./todo-ways.mjs";
import { STEP_WORDS, todoAllDone, todoEndHeads, todoNeedsComputer, todoStepsInner } from "./todo-steps.mjs";
import { clockHtml, exactTimeHtml, onClock, timeHtml } from "./when.mjs";

const DAY_MS = 86_400_000;
const WEEKDAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

/**
 * A day as the page says one, "Sat 10 Oct": an instant's day in UTC, as every To do's day is. For a day somebody named, to come or
 * come already, and never for when something happened, which is an age here too (issue #1325, `when.mjs`).
 */
export function todoDayText(at) {
  const d = new Date(at);
  return `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
const dayOf = (day) => todoDayText(Date.parse(`${day}T00:00:00Z`));
/** Until when one is held: its day, and the time beside it where somebody asked for a time of that day (issue #1743). */
export const todoUntilText = (at) => `${todoDayText(at)}${at % DAY_MS === 0 ? "" : `, ${new Date(at).toISOString().slice(11, 16)} UTC`}`;
/** That time for a sentence made whole elsewhere (`onClock`), or null for a day, which has no clock. */
export const todoClock = (at) => (Number.isSafeInteger(at) && at % DAY_MS !== 0 ? { said: todoUntilText(at), at } : null);
/** The same on a page: a time is an element that the browser writes on the reader's own clock, as the button that set it says it. */
export const todoUntilHtml = (at) => (at % DAY_MS === 0 ? todoDayText(at) : exactTimeHtml(at));
/** What an address may say of the form it opens (`?do=`): a choice picked, a reminder asked for, or another day for one that waits. */
export const TODO_DO = Object.freeze(["ordered", "done", "no", "cannot", "remind", "day"]);
/** The id of a To do's form, which the buttons on its rows and cards lead to. */
export const todoAnchor = (id) => `todo-${String(id).slice(0, 12)}`;

/**
 * Where a press on a To do leads: the page that holds its form (`address(over)`, with `{ do }` in it) at the form itself, or for `again`
 * at the report that came back.
 */
export const todoPlace = (address, id, what = null) => { const at = address(what === null || what === "again" ? {} : { do: what }); return at === null ? null : `${at}#${todoAnchor(id)}${what === "again" ? "-back" : ""}`; };

/** The words a To do is drawn in, for the ledgers and the tests. */
export const TODO_WORDS = Object.freeze({
  wait: "Wait until",
  ordered: "Ordered, not in yet",
  notYet: "Not yet, another day",
  done: "Done",
  cannot: "Can't do this",
  // Issue #1745: no to the work itself, with the ways on, and the site that was closed to pi.
  no: "I don't agree",
  noDoes: "pi can do it itself, there is another way, or it is not needed. Also when you can't.",
  noAsks: "What should pi do?",
  noWork: "no work for you",
  see: "See what happens",
  tried: "What pi tried first",
  // Issue #1872: what ends it, and the button on a line that says what stopped pi.
  noteAdd: "Add a note",
  open: "Open the To do",
  arrived: "Yes, it arrived",
  paste: "Paste what they write",
  others: "Other answers",
  orderedDoes: "It leaves this list until the day you give, and then asks: did it arrive?",
  remindOn: "Remind me on another day",
  remindDoes: "It leaves this list until then.",
  read: "Let pi read it",
  check: "Check this site",
  openList: "Open that list",
  lookAgain: "Let pi look again",
  // Issue #1860: New task filled with what it asks, and what came of that.
  make: "Make a task of it",
  made: "Made into",
  added: "Added to",
  tasksUnread: "Which tasks were made of it could not be read.",
  other: "Another site",
  own: "Your words to pi",
  rule: "The rule, in your words",
  remind: "Remind me…",
  early: "It came early",
  another: "Another day",
  back: "Take it back",
  show: "Show it now",
  again: "Send it again",
  sendAgain: "Send it again…",
  never: "pi never buys or books",
  comes: "It comes on",
  askAgain: "Ask me again on",
  stops: "What stops you",
  agent: "pi",
  // Issue #1475: the photo pi asked for. The console keeps the picture alone.
  photo: "a photo",
  photoTakes: (whom) => `JPEG, PNG or WebP, at most 2 MB. Its place, time and device are taken out. Only operators and ${whom} see it.`,
  photoGone: "Take it off",
  photoSee: "See the photo",
  waits: "Until then it waits in In line and holds no slot. Follow-ups on this task wait too, until it is reported.",
  // Issue #1474: a task on a folder has no follow-ups.
  waitsFolder: "Until then it waits in In line and holds no slot.",
  // Issue #1462: an always-on automation's, which nothing waits behind but the automation itself.
  waitsHere: "Until then it asks nobody, and nothing starts.",
  inbox: "Your report reaches its inbox: no run starts.",
  noScriptHere: "Reading works without JavaScript. Ticking a step, a day and a report need it.",
  followUps: "Follow-ups on it wait too, until this is reported.",
  noSlot: "no slot held",
  fails: "The run of a report did not start",
  cameBack: "It came back",
  withdraw: "Withdraw the To do",
  withdrawDoes: "Nobody needs to do it any more. The To do closes, and nothing starts.",
  unread: "It can be reported here once its words are read: nobody says that a thing is done without reading what it is. The next refresh tries again.",
  noScript: "Reading works without JavaScript. Ticking a step, a day and a report need it, or pi-dispatch chat on a machine.",
});

// ---- where it stands, for every role ----------------------------------------------------------------------------------------

/** "1 of 3 steps done", or null for one without steps; `todo` the public shape's counts. */
const stepsDoneText = (todo) => (todo?.steps > 0 ? `${todo.ticked ?? 0} of ${todo.steps} ${todo.steps === 1 ? "step" : "steps"} done` : null);
/** Whether the day it is needed by is over at `now`. */
const duePassed = (day, now) => { const at = todoDayMs(day ?? null); return at !== null && Number.isFinite(now) && now >= at + DAY_MS; };
const dueText = (question, now) => (question.todo?.neededBy ? `${duePassed(question.todo.neededBy, now) ? "was " : ""}needed by ${dayOf(question.todo.neededBy)}` : null);
/** How far it is and by when, each only where pi wrote it: "0 of 3 steps done, needed by Mon 14 Dec", or null. */
function farText(question, now) {
  const said = [stepsDoneText(question.todo), dueText(question, now)].filter((x) => x !== null);
  return said.length === 0 ? null : said.join(", ");
}

/**
 * What a held one waits for, as its card in In line and its task say it, or null where none is held at `now`: "Ordered by ops: it asks
 * again on Sat 12 Dec". `by` is who said so, an operator's to read; without it the sentence names nobody.
 */
export function todoHoldText(question, now, by = null) {
  const hold = todoHeld(question, now);
  if (hold === null) return null;
  const day = todoUntilText(hold.until);
  return hold.kind === "ordered" ? `Ordered${by === null ? "" : ` by ${by}`}: it asks again on ${day}` : `${by ?? "A person"} asked to be reminded on ${day}`;
}

/**
 * What happened to a To do, for its task's story, `[[at, words, icon]]`: who ordered it or asked to be reminded, who gave it another day,
 * who reported it, and that the run of a report did not start. Only what its record keeps: a hold that was taken back and a report that
 * was taken back before a worker had it leave nothing there. `words` is an operator's read of it (`questionTodoOf`) and null for anybody
 * else, who reads no name. A report that waits in line is the story's own line (`todoReportedText`).
 */
export function todoStory(question, words = null) {
  const out = [];
  const who = (by) => by ?? "A person";
  const hold = words?.hold ?? question?.todo?.hold ?? null;
  if (hold !== null) {
    const day = todoUntilText(hold.until);
    const here = (text) => onClock(text, todoClock(hold.until));
    out.push([hold.at, here(hold.kind === "ordered" ? `${who(hold.by)} ordered it${hold.moved ? "" : `, due ${day}`}` : `${who(hold.by)} asked to be reminded${hold.moved ? "" : ` on ${day}`}`), "hourglass"]);
    if (hold.moved) out.push([hold.moved.at, here(`${who(hold.moved.by)} moved it to ${day}`), "hourglass"]);
  }
  const back = words?.returned ?? null;
  if (back !== null && Number.isSafeInteger(back.reportedAt)) out.push([back.reportedAt, `${who(back.by)} ${todoSaidText(back.outcome)}`, "comment"]);
  if (question?.returned) out.push([question.returned.at, TODO_WORDS.fails, "refused"]);
  const said = question?.answer ?? null;
  if (said !== null && typeof said.outcome === "string") out.push([said.at, `${who(words?.reported?.by)} ${todoSaidText(words?.reported?.outcome ?? said.outcome)}`, "comment"]);
  // Issue #1745: what the worker counted, an operator's alone: a viewer and an agent read of no site.
  for (const site of (words?.closedSites ?? []).slice(0, 2)) if (Number.isSafeInteger(site.at)) out.push([site.at, html`${site.host} was closed to it <small>pi-dispatch counted that, not pi</small>`, "refused"]);
  return out;
}

/** Where a To do stands, for every role: its hold or that its day came, its steps by number and the day it is needed by. */
export function todoStandsText(question, now) {
  if (!isTodo(question)) return null;
  const back = todoCameBack(question, now);
  // An ordered one whose day came asks its question whole, before the rest.
  const asks = back?.kind === "ordered" ? `Ordered, due ${todoUntilText(back.until)}. Did it arrive?` : null;
  const said = [
    question.returned ? "reported, but the run of that report did not start" : null,
    todoHoldText(question, now) ?? (back === null || asks !== null ? null : `Its reminder came on ${todoUntilText(back.until)}`),
    farText(question, now),
  ].filter((x) => x !== null);
  const rest = said.length === 0 ? null : `${said.join("; ").replace(/^./, (c) => c.toUpperCase())}.`;
  return asks === null ? rest : rest === null ? asks : `${asks} ${rest}`;
}

/** What a viewer reads of one in place of its words (the card's line); whoever draws it says that only an operator sees the rest. */
export function todoViewerText(question, now) {
  const far = farText(question, now);
  const asks = `A person has something to do for this${far === null ? "" : `: ${far}`}.`;
  const back = todoCameBack(question, now);
  if (question.returned) return `${asks} It was reported, and the run of that report did not start.`;
  const held = todoHoldText(question, now);
  return held !== null ? `${held}. ${asks}` : back === null ? asks : `${back.kind === "ordered" ? `Ordered, due ${todoUntilText(back.until)}.` : `Its reminder came on ${todoUntilText(back.until)}.`} ${asks}`;
}

/**
 * What came of the last answer or report of a question that asks again because the run it was to start did not (issue #1470,
 * `returned`): a fixed sentence and the reason's own, for every role; null where there is none. The reason's sentence says what
 * to do about it, and the answer is given again once that is done. Where the project's council had answered (issue #1241,
 * `returned.council`), nobody gave one yet and nobody is asked to give it again: the question is a person's now.
 */
export function returnedHtml(question, now) {
  if (!question?.returned) return null;
  if (question.returned.council === true) return html`The project's council had answered it, and that was put back ${timeHtml(question.returned.at, now)}, since its run did not start. ${whyText(question.returned.reason)} It is a person's to answer now.`;
  return html`The last ${isTodo(question) ? "report" : "answer"} was put back ${timeHtml(question.returned.at, now)}, since its run did not start. ${whyText(question.returned.reason)} Give it again once that is settled.`;
}
/**
 * The reason's own sentence as it stands beside what a person did: about that run, and without what every refusal adds (that no container
 * started, nothing was spent and it did not run), since the line above it says that the run did not start.
 */
function whyText(reason) {
  const words = reasonWords(reason);
  if (!words.known) return `Reason: ${words.token}.`;
  return words.sentence.replace(/ Not run\.$/, "").replace(/, so no container was started[^.]*\./, ".").replace(/^Refused: /, "Its run was refused: ").replace(/^Not started: /, "Its run did not start: ");
}

/**
 * What a report holds, each part under the name pi asked for it by, `[[term, value]]`: the number, the day, and the note or what stops them,
 * its lines as they were written. An operator's alone, on the page while the report waits and beside its Withdraw.
 */
export function todoReportFacts(report, asks = {}, question = null) {
  if (!report) return [];
  const of = (key, usual) => named(asks?.[key], usual);
  return [
    ...(report.reference !== undefined ? [[of("reference", "Reference"), report.reference]] : []),
    ...(report.date !== undefined ? [[of("date", "Date"), dayOf(report.date)]] : []),
    ...(report.photo !== undefined ? [[of("photo", "Photo"), question === null ? "with a photo" : html`<a class="link" href="${photoHref(question, report.photo)}" target="_blank" rel="noopener">${TODO_WORDS.photoSee}</a>`]] : []),
    ...(report.hosts !== undefined ? [["May read", report.hosts.join(", ")]] : []),
    ...(report.note !== undefined ? [[report.outcome === "cannot" ? TODO_WORDS.stops : "Note", html`<span class="ny__body">${linesOf(report.note)}</span>`]] : []),
  ];
}

/** What a person reported of a settled To do, for an operator: the reference, the date and the note beside the ticks it had. */
export function todoReportedHtml(todo, now, question = null) {
  const r = todo.reported ?? null;
  const steps = Array.isArray(todo.steps) && todo.steps.length > 0 ? html`<ul class="plain">${todo.steps.map((step, i) => html`<li>${step.text}${!step.done ? null : step.skip === undefined ? html`, <b>ticked</b> by ${step.by}` : step.skip === i + 1 ? html`, <b>over already</b>, said ${step.by}` : ", not needed"}</li>`)}</ul>` : null;
  const said = r === null ? null : html`<p class="card__sub">${r.outcome === "done" ? html`Reported done by ${r.by}` : r.outcome === "cannot" ? html`Reported as something that cannot be done by ${r.by}` : html`${r.by} ${todoSaidText(r.outcome)}`}, ${timeHtml(r.at, now)}${r.hosts ? html`, on ${r.hosts.join(", ")}` : null}${r.reference ? html`, reference ${r.reference}` : null}${r.date ? html`, date ${dayOf(r.date)}` : null}${!r.photo ? null : question === null ? ", with a photo" : html`, <a class="link" href="${photoHref(question, r.photo)}" target="_blank" rel="noopener">with a photo</a>`} (an operator's view only).</p>${r.note ? html`<blockquote class="qcard__body"><p>${r.note}</p></blockquote>` : null}`;
  return html`${steps}${said}`;
}

// ---- what pi wrote, an operator's ---------------------------------------------------------------------------------------------

/** A To do's words among the ones this load read for an operator (`requestTexts`), by its record's id; null where they were not. */
export function todoWordsOf(view, id) {
  const texts = view.data?.requestTexts?.texts;
  const read = texts !== null && typeof texts === "object" && typeof id === "string" && Object.hasOwn(texts, id) ? texts[id] : null;
  return read?.todo ?? null;
}

/**
 * An amount in its own currency, as text. The two currencies with a sign of their own have it; every other is named by its code, the
 * dollar too: a dollar sign on this console is money pi-dispatch spends, and this is not.
 */
const SIGNS = Object.freeze({ EUR: "€", GBP: "£" });
const amountText = (cost) => (Object.hasOwn(SIGNS, cost.currency) ? `${SIGNS[cost.currency]}${cost.amount}` : `${cost.amount} ${cost.currency}`);
const costText = (cost) => `about ${amountText(cost)}${cost.note ? ` ${cost.note}` : ""}, paid by you, not by pi-dispatch: ${cost.basis === "estimate" ? "pi's estimate" : "not measured"}`;
const costShort = (cost) => `about ${amountText(cost)} outside, ${cost.basis === "estimate" ? "pi's estimate" : "not measured"}. ${TODO_WORDS.never}`;

/** The most characters of a person's name a tag holds, which a narrow card has room for; the whole of it is in its title and its facts. */
const NAME_SHOWN = 18;
const shortName = (name) => { const chars = [...name]; return chars.length <= NAME_SHOWN ? name : `${chars.slice(0, NAME_SHOWN - 1).join("").trimEnd()}…`; };
/** For one named person, on every size: every operator sees it all the same, and any may report it. */
export const todoForOne = (todo) => (typeof todo?.for === "string" ? html`<span class="wf-tag" title="For ${todo.for}; every operator sees it, and any may report it">For ${shortName(todo.for)}</span>` : null);

/**
 * Its steps (`todo-steps.mjs`) in the one part the script fills again after a tick (`data-todo-steps`), and `laterHtml`, under what ends it, on a phone a time to be
 * asked again where one of them needs a computer (issue #1743): it is this evening on the reader's own clock, which the script puts in.
 */
export function todoStepsHtml(question, todo, opts = {}) {
  const inner = todoStepsInner(question, todo, opts);
  return inner === null ? null : html`<div data-todo-steps="${question.id}"${opts.full === true ? html` data-todo-full` : null}>${inner}</div>`;
}
/** The next 19:00 UTC at `now` that is at least half an hour away, which the script makes the reader's own. */
const eveningOf = (now) => { const at = Date.parse(`${todoDayOf(now)}T19:00:00Z`); return at - now >= 1_800_000 ? at : at + DAY_MS; };
function laterHtml(question, todo, { now, act, href }) {
  if (act !== true || typeof href !== "function" || todoNeedsComputer(todo) === 0 || todoHeld(question, now) !== null) return null;
  const at = eveningOf(now);
  const more = href("remind");
  return html`<div class="do-rm" data-slot-here><div class="tk__acts"><form class="act" data-action="todo-hold" data-do-evening autocomplete="off">${idsOf(question).map(([k, v, t]) => html`<input type="hidden" name="${k}" value="${String(v)}"${t === undefined ? null : html` data-type="${t}"`}>`)}<input type="hidden" name="hold" value="remind"><input type="hidden" name="until" value="${String(at)}" data-type="int"><button class="btn btn--sm" type="submit" data-answerer-control disabled>${ui.icon("clock", { size: "sm" })}<span data-do-at>${STEP_WORDS.evening} ${clockHtml(at, now)}</span></button></form>${more === null ? null : ui.btn({ href: more, kind: ["sm", "ghost"], label: STEP_WORDS.another })}</div><p class="ny__s">${todo.steps.some((step) => step.done !== true && step.open !== undefined) ? (todoNeedsComputer(todo) > 1 ? STEP_WORDS.phoneSaysMany : STEP_WORDS.phoneSays) : todoNeedsComputer(todo) > 1 ? STEP_WORDS.phoneOnlyMany : STEP_WORDS.phoneOnly}</p></div>`;
}

const times = (n) => (n === 1 ? "once" : `${n} times`);
/** Where a site is closed, with the way to the list that shuts it, or, once somebody opened it, to the list that lets it in. */
function closedBy(site, project) {
  // Issue #1876: its project reaches every site, so it stands on no list.
  if (site.open?.level === "any-site") return html`<a class="link" href="${hrefOf("network", { list: `project-${site.open.project}` })}">${site.open.project} reaches any site</a>`;
  if (site.open !== undefined) return html`On <a class="link" href="${hrefOf("network", { list: site.open.level === "automation" ? `automation-${site.open.index}` : site.open.level === "project" ? `project-${site.open.project}` : "everyone" })}">${{ automation: "the list of its automation", project: `the list of ${site.open.project}`, everyone: "everyone's list" }[site.open.level]}</a>`;
  if (site.reason === "unlisted") return "It is on no list";
  const own = site.reason === "blocked-project";
  const list = own ? project === null ? null : `project-${project}` : "everyone";
  const words = own ? "Its project's block list has it" : "Everyone's block list has it";
  return list === null ? words : html`<a class="link" href="${hrefOf("network", { list })}">${words}</a>`;
}
/** How a To do is sent, by who reads it: the same words in a list, on a page and in the terminal. */
export const todoDoneLabel = (who = null) => `Done, tell ${who ?? "pi"}`;
const often = (site) => (site.count > 0 ? `${times(site.count).replace(/^./, (c) => c.toUpperCase())}${site.runs > 1 ? `, in ${site.runs} runs` : ""}` : null);
const siteForm = (question, site, { level = "", label, icon, solid = false, lands = null }) => ui.actForm({ action: "todo-site", hidden: [...idsOf(question), ["sites", JSON.stringify([site.host]), "json"], ["level", level]], label, icon, kind: solid ? ["sm", "answer"] : ["sm"], lands });
/**
 * One site that stopped pi, as its line says it and with its way out (issue #1872): `{ icon, what, small, chip, button }`. WHAT STANDS ON THE BUTTON FOLLOWS FROM WHO
 * WROTE THE NAME: one that is known to be safe, and the address of a tool that a person gave pi (`tool-hosts.mjs`), may be let in with inviting words, and any other
 * is checked first, its preview saying who wrote it. One a list blocks is let in nowhere here: its button opens that list. One that is open by now can be looked at again.
 */
function siteLine(site, { question, project, act, solid, lands, limits, now, others }) {
  const tool = site.tool ?? null;
  const count = often(site);
  const more = (text) => html`${text}${count === null ? null : html`. ${count}`}`;
  if (site.open !== undefined) {
    const { level } = site.open;
    const every = (others?.met?.[site.host] ?? []).filter((one) => one.id !== question?.id), also = every.slice(0, LOOK_MAX - 1);
    const n = also.length + 1;
    const who = openedBy(others?.opened ?? null, site);
    const since = who !== null ? html`By ${who.by} at ${clockHtml(who.at, now)}. pi has not looked since` : html`${closedBy(site, project)}. pi has not looked since`;
    const each = Number.isSafeInteger(limits?.limitMicros) ? html`, at most ${moneyHtml(limits.limitMicros)} each` : null;
    const met = also.length === 0 ? null : html`. ${others?.cut === true ? "At least " : null}${every.length} more To ${every.length === 1 ? "do" : "dos"} met it${each}${every.length > also.length ? `. One press takes ${n}` : null}`;
    const again = also.length === 0 ? siteForm(question, site, { level, label: TODO_WORDS.lookAgain, icon: "rerun", lands })
      : ui.actForm({ action: "todo-look", hidden: [["host", site.host], ["questions", JSON.stringify([[question.id, question.generation, level], ...also.map((one) => [one.id, one.generation, one.level])]), "json"]], label: `${TODO_WORDS.lookAgain} for ${every.length > also.length ? "" : "all "}${n}`, icon: "rerun", lands });
    return { icon: "globe", what: tool === null ? `${site.host} is open now` : `Its search, ${site.host}, is open now`, small: html`${since}${met}`, button: act ? again : null };
  }
  if (site.reason !== "unlisted") {
    const own = site.reason === "blocked-project";
    const list = own ? (project === null ? null : `project-${project}`) : "everyone";
    return { icon: "refused", what: tool === null ? `It could not open ${site.host}` : `It could not ${tool.does}`, small: more(`${tool === null ? "You block it" : `You block its search, ${site.host}`}, for ${own ? project ?? "its project" : "everyone"}`), button: act && list !== null ? ui.btn({ href: hrefOf("network", { list }), kind: ["sm"], icon: "chev-r", label: TODO_WORDS.openList }) : null };
  }
  if (tool !== null) return { icon: "refused", what: `It could not ${tool.does}`, small: more(`Its search, ${site.host}, is on no list`), chip: act, button: act ? siteForm(question, site, { label: tool.label, icon: "search", solid, lands }) : null };
  const from = siteFrom(site);
  const what = site.count > 0 ? `It could not open ${site.host}` : `It asks to read ${site.host}`;
  if (from.stranger) return { icon: "refused", what, small: html`${more("It is on no list")}. ${site.from === null || site.from === undefined ? "Who wrote this name is not known" : `${from.small.charAt(0).toUpperCase()}${from.small.slice(1)}`}`, button: act ? siteForm(question, site, { label: TODO_WORDS.check, icon: "eye", lands }) : null };
  return { icon: "refused", what, small: more("It is on no list"), chip: act, button: act ? siteForm(question, site, { label: TODO_WORDS.read, icon: "globe", solid, lands }) : null };
}
/** The one site that may stand before the work: of a To do on no folder, its name safe or a tool's own, on no list and not open. Null for none. */
const firstSite = (todo) => {
  const closed = (todo?.closedSites ?? []).filter((site) => site.reason === "unlisted" && site.open === undefined);
  const first = firstSitesOf(todo);
  return closed.find((site) => site.count > 0 && site.tool !== undefined)?.host ?? closed.find((site) => first.includes(site.host))?.host ?? null;
};
/**
 * What pi tried before it asked for a person's work (issue #1745), at most 3 lines, or null for none: the sites that were closed to it, which the worker
 * counted whether the agent says so or not, and then what the agent says it did, escaped as every word of its is. An operator's alone. `answer` is what the page does
 * about this To do (`todoWays`): its sites have their buttons where that says they can be opened from here (issue #1872).
 */
export function todoTriedHtml(todo, { project = null, question = null, answer = null, now = null } = {}) {
  const act = answer?.sites === true && question !== null;
  const closed = todo?.closedSites ?? [];
  const named = [...closed.filter((site) => site.count > 0), ...closed.filter((site) => site.count === 0 && (todo?.egressHosts ?? []).includes(site.host)), ...(todo?.egressHosts ?? []).filter((host) => !closed.some((site) => site.host === host)).map((host) => ({ host, count: 0, runs: 0, reason: "unlisted", from: null }))];
  // The one that may take the work away stands first of them, as it stands before the steps.
  const lead = named.find((site) => act && answer?.lead === site.host);
  const lines = [
    ...(lead === undefined ? named : [lead, ...named.filter((site) => site !== lead)]).slice(0, 2).map((site) => ({ lead: act && answer?.lead === site.host, ...siteLine(site, { question, project, act, solid: answer?.first === site.host, lands: answer?.lands ?? null, limits: answer?.limits ?? null, now, others: answer?.others ?? null }) })),
    ...(todo?.tried ?? []).map((one) => ({ icon: "search", what: one.did, small: one.ended })),
  ].slice(0, 3);
  return lines.length === 0 ? null : html`<ul class="do-tr"${act ? html` data-todo-sites="${question.id}"` : null}>${lines.map(({ icon, what, small, chip = false, button = null, lead = false }) => html`<li${lead ? html` data-todo-first` : null}>${ui.icon(icon, { size: "sm" })}<span><b>${what}</b>${chip ? html`<span class="chip">${TODO_WORDS.noWork}</span>` : null}<small>${small}</small></span>${button}</li>`)}</ul>`;
}
/** Every site that was closed to its task, for the rest of the page: `{ count, times, html }`, or null. */
export function todoClosedSites(todo, { project = null, act = false } = {}) {
  const sites = (todo?.closedSites ?? []).filter((site) => site.count > 0);
  if (sites.length === 0) return null;
  return { count: sites.length, times: sites.reduce((sum, site) => sum + site.count, 0), html: html`<ul class="do-tr">${sites.map((site) => html`<li>${ui.icon(site.open === undefined ? "refused" : "globe", { size: "sm" })}<span><b>${site.host}</b><small>${site.open === undefined ? null : "It is open now. "}${closedBy(site, project)}. ${times(site.count).replace(/^./, (c) => c.toUpperCase())}${site.runs > 1 ? `, in ${site.runs} runs` : ""}, in the last 7 days</small>${act && site.open?.names !== undefined ? ui.actForm({ action: "egress-remove", hidden: Object.entries({ ...site.open, list: "allow" }).map(([k, v]) => (k === "index" ? [k, v, "int"] : [k, v])), label: TODO_WAY_WORDS.shut, kind: ["sm", "ghost"], icon: "cancel" }) : null}</span></li>`)}</ul>` };
}

/**
 * What a To do says in place of pi suggests, `[[term, value]]`: its steps, the day it is needed by, what it costs outside pi-dispatch
 * and, in full, whom it is for and when it becomes High. What pi left out has no line. `said` marks a part the agent wrote. `answer` is what the page does about it
 * (`todoWays`), whose end stands right under the steps, so that no page can draw the one without the other (issue #1872).
 */
export function todoFacts(question, todo, { now = null, act = false, full = false, project = null, said = (words) => words, author = null, env = {}, href = null, answer = null } = {}) {
  // Its words unread: how far it is and by when, which its record's public shape says to everyone.
  if (todo === null || todo === undefined) return [...(question.todo?.steps > 0 ? [["Steps", `${question.todo.ticked ?? 0} of ${question.todo.steps} done`]] : []), ...(question.todo?.neededBy ? [["Needed by", `${dayOf(question.todo.neededBy)}${duePassed(question.todo.neededBy, now) ? ". That day has passed" : ""}`]] : [])];
  const steps = todoStepsHtml(question, todo, { now, act, full, author, env, href });
  const at = todo.neededBy ? todoDayMs(todo.neededBy.date) : null;
  const tried = full ? todoTriedHtml(todo, { project, question, answer, now }) : null;
  const end = full ? answer?.end ?? null : null;
  return [
    ...(tried === null ? [] : [[TODO_WORDS.tried, tried]]),
    // One without steps says what it asks above it already, so its end has no title but its own (`TODO_ENDS`).
    ...(steps === null && end === null ? [] : [[steps === null ? TODO_ENDS : "Steps", html`${steps}${end}${steps === null ? null : laterHtml(question, todo, { now, act, href })}`]]),
    ...(at === null ? [] : [["Needed by", html`${said(`${todoDayText(at)}: ${todo.neededBy.why}`)}${duePassed(todo.neededBy.date, now) ? ". That day has passed" : full ? `. High from ${todoDayText(at - DAY_MS)}, one day before` : null}`]]),
    ...(todo.outsideCost ? [["Costs outside", html`${said(costText(todo.outsideCost))}. ${TODO_WORDS.never}`]] : []),
    ...(full ? [["For", typeof todo.for === "string" ? todo.for : `anyone on ${project ?? "the project"}`]] : []),
  ];
}

/** What a fact is called that is the end of a To do alone: a page draws no title over it. */
export const TODO_ENDS = "Done";

/** The tasks made from it, by what was done: `[["Made into", [item]], ["Added to", [item]]]`, the newest `TODO_TASKS_SHOWN`, and how many more there are. */
function todoTasksOf(tasks) {
  const shown = (tasks ?? []).slice(-TODO_TASKS_SHOWN);
  return { parts: [[TODO_WORDS.made, "made"], [TODO_WORDS.added, "added"]].map(([words, how]) => [words, shown.filter((t) => t.how === how).map((t) => t.item)]).filter(([, items]) => items.length > 0), more: (tasks ?? []).length - shown.length };
}
/** The same on its row in a list, where the row itself is the link: "made into api#171", or null where nothing came of it. */
export function todoTasksText(tasks) {
  const { parts, more } = todoTasksOf(tasks);
  return parts.length === 0 ? null : `${parts.map(([words, items]) => `${words.toLowerCase()} ${listed(items.map(shortRef))}`).join(", ")}${more > 0 ? `, and ${more} more` : ""}`;
}
/** On its own page and where the list has it open (issue #1860): which tasks came of it, each a link, and the way to make one. Null where there is neither; `tasks` null is not read, which it says. */
export function todoTasksHtml({ tasks = [], make = null, taskHref = () => null }) {
  const { parts, more } = todoTasksOf(tasks);
  if (parts.length === 0 && make === null && tasks !== null) return null;
  const named = (item) => { const href = taskHref(item); return href === null ? shortRef(item) : html`<a class="link" href="${href}">${shortRef(item)}</a>`; };
  const list = (items) => items.map((item, i) => html`${i === 0 ? null : i === items.length - 1 ? " and " : ", "}${named(item)}`);
  return html`<p class="ny__s">${tasks === null ? `${TODO_WORDS.tasksUnread} ` : null}${parts.map(([words, items]) => html`${words} ${list(items)}. `)}${more > 0 ? `And ${more} more. ` : null}${make === null ? null : html`<a class="link" href="${make}">${TODO_WORDS.make}</a>`}</p>`;
}

/** The same on a card in a lane, two short lines: how far and by when, and the cost outside on a line of its own. */
export function todoBriefHtml(question, todo, now) {
  const far = [question.todo?.steps > 0 ? `Steps ${question.todo.ticked ?? 0} of ${question.todo.steps}` : null, dueText(question, now)].filter((x) => x !== null).join(" · ");
  return html`${far === "" ? null : html`<p class="ny__s">${ui.icon("box", { size: "sm" })}${far.replace(/^./, (c) => c.toUpperCase())}</p>`}${todo?.outsideCost ? html`<p class="ny__s">${ui.icon("spend", { size: "sm" })}${costShort(todo.outsideCost)}</p>` : null}`;
}

/** The small line under what it asks in a list: "To do: 0 of 3 steps done, needed by Mon 14 Dec". */
export function todoListText(question, now) {
  const far = farText(question, now);
  return far === null ? "To do" : `To do: ${far}`;
}

/** A report that waits in line, in every list's place for Done (`answering`, the snapshot's): who sent it for an operator, `by`. */
export const todoReportedText = (by = null) => `${by === null ? "Reported" : `Reported by ${by}`}: its run is in line`;

/** A report that came back, the first thing said of one on every size, for an operator, or null: who reported it, when, and that its run did not start. */
export function todoReturnedHtml(question, todo, now) {
  if (!question?.returned) return null;
  const by = todo?.returned?.by ?? null;
  return html`${by === null ? "Reported" : `Reported by ${by}`}, ${timeHtml(todo?.returned?.reportedAt ?? question.returned.at, now)}: its run did not start.`;
}

/**
 * What one says first on its day, for an operator, or null: "Did it arrive? Ordered by ops, 3h ago, for Sat 12 Dec." Who did it comes
 * before when, here and on its tile, since a moment ago reads "now", which no sentence about an order takes after its verb.
 */
export function todoBackText(question, todo, now) {
  const hold = todoCameBack(question, now);
  if (hold === null) return null;
  const by = todo?.hold?.by ?? "A person";
  return hold.kind === "ordered" ? html`Did it arrive? Ordered by ${by}, ${timeHtml(hold.at, now)}, for ${todoUntilHtml(hold.until)}.` : html`The reminder for ${todoUntilHtml(hold.until)}, asked by ${by}, ${timeHtml(hold.at, now)}.`;
}
const holdNoteText = (todo) => (todo?.hold?.note ? `Note by ${todo.hold.noteBy ?? todo.hold.by}: ${todo.hold.note}` : null);
/** The note beside a hold, while it waits and on its day, an operator's. */
export const todoHoldNoteHtml = (todo) => (holdNoteText(todo) === null ? null : html`<p class="ny__s">${holdNoteText(todo)}</p>`);

// ---- what a person does about it ------------------------------------------------------------------------------------------------

/**
 * Whether all its steps are ticked and nobody told pi (issue #1872): what was done is done, and one press settles it, so every list says so and has that press. By the counts
 * every page has of it, never its words, which a page reads only for the rows it draws: the order of a list would then depend on what was read. One step has no box, so it is never this.
 */
export const todoReady = (question, now = null) => isTodo(question) && question.state === "open" && !question.returned && question.todo?.steps > 1 && question.todo.ticked >= question.todo.steps && todoHeld(question, now) === null;
/** That, in a few words, for a row. */
export const todoReadyText = (question, todo = null, resident = null) => `${todo?.steps?.some((step) => step.skip !== undefined) ? "nothing left to do" : question.todo.steps === 2 ? "both ticked" : `all ${question.todo.steps} ticked`}, ${resident ?? "pi"} doesn't know it yet`;
/** Its one press in a list: Done, tell pi, with its preview; where pi asked for something back, a folder's run has something to choose or its words were not read, it leads to where it stands in full. */
export function todoPress(question, todo, { href, resident = null, folder = false, solid = false }) {
  const look = { kind: solid ? ["sm", "answer"] : ["sm"], icon: "done", label: todoDoneLabel(resident) };
  if (folder || !todo || Object.keys(todo.report ?? {}).length > 0) { const at = href("done"); return at === null ? null : ui.btn({ href: at, ...look }); }
  return ui.actForm({ action: "todo-report", hidden: [...idsOf(question), ["outcome", "done"]], ...look });
}

/**
 * The buttons of a row or a card: the press that settles one whose steps are all ticked (`todoPress`), and else links that each lead to where the To do stands in full
 * (`href(what)`), since there its steps are. One whose ordered day has come asks whether it came: done, or not yet. `solid` is the one solid button its card may have,
 * `most` how many a lane draws.
 */
export function todoLinks(question, { href, todo = null, resident = null, folder = false, now = null, solid = false, most = 3 }) {
  const back = todoCameBack(question, now);
  const ready = todoReady(question, now);
  const first = back?.kind === "ordered" ? ["done", TODO_WORDS.arrived, "done"] : ["done", TODO_WORDS.open, "chev-r"];
  // One whose report's run did not start has that report to send again first, which stands on its task with why.
  const all = question.returned ? [["again", TODO_WORDS.sendAgain, "rerun"], ["done", TODO_WORDS.open, "chev-r"], ["no", TODO_WORDS.no, "comment", "ghost"]] : back?.kind === "ordered" ? [first, ["day", TODO_WORDS.notYet, "clock"]] : [...(ready ? [] : [first]), ["remind", TODO_WORDS.remind, "clock"], ["no", TODO_WORDS.no, "comment", "ghost"]];
  return html`${ready ? todoPress(question, todo, { href, resident, folder, solid }) : null}${all.slice(0, ready ? most - 1 : most).map(([what, label, icon, kind], i) => { const at = href(what); return at === null ? null : ui.btn({ href: at, kind: [...(i === 0 && solid && !ready ? ["sm", "answer"] : ["sm"]), ...(kind ? [kind] : [])], icon, label }); })}`;
}

/** Where a report of one in full does not count, after why it is a person's: a comment on its item settles nothing, and a folder's task has nowhere for one. */
export const todoOnlyHere = (item, todo) => (typeof todo.resident === "string" ? "" : todo.folder === true ? ` ${FOLDER_ASK_WORDS.settles}` : typeof item.ref === "string" ? ` A comment on ${item.ref} does not settle it.` : "");

/** What follows them on a row: what settles it, what does not and, for one person, who may. */
export const todoAfterText = (item, todo, { resident = null, folder = false } = {}) => `${resident !== null ? `${todoDoneLabel(resident)} reaches its inbox and starts no run.` : folder ? `${todoDoneLabel()} is posted nowhere.` : `A comment on ${item} does not settle it: ${todoDoneLabel()} does.`}${typeof todo?.for === "string" ? ` For ${todo.for}: every operator sees it, and any may report it.` : ""}`;

/**
 * The days a hold may name at `now`, `{ first, last, session }`: from tomorrow, at most `TODO_HOLD_MAX_MS` ahead, and where the run
 * goes on in a saved conversation no later than that one can be resumed (`session`). Null where no day is left.
 */
export function todoDaysOf(now, sessionUntil = null) {
  const far = now + TODO_HOLD_MAX_MS;
  const session = Number.isSafeInteger(sessionUntil) && sessionUntil < far;
  const first = todoDayOf(now + DAY_MS);
  const last = todoDayOf(session ? sessionUntil : far);
  return last < first ? null : { first, last, session };
}

/**
 * The day Remind me suggests: the last working day before the one it is needed by, so there is a day left to act on; tomorrow where
 * that is today or gone, or where pi named none. Never a day a hold may not name.
 */
export function todoRemindDay(now, neededBy, days) {
  let at = todoDayMs(neededBy ?? null);
  if (at === null) return days.first;
  do at -= DAY_MS; while ([0, 6].includes(new Date(at).getUTCDay()));
  const day = todoDayOf(at);
  return day < days.first ? days.first : day > days.last ? days.last : day;
}

const boundText = (days) => (days.session ? `at most until ${dayOf(days.last)}, when pi's saved conversation can no longer be resumed` : `at most ${TODO_HOLD_MAX_MS / DAY_MS} days away`);
const named = (value, usual) => { const words = typeof value === "string" ? value : usual; return words.charAt(0).toUpperCase() + words.slice(1); };
const idsOf = (question) => [["questionId", question.id], ["generation", question.generation, "int"]];
/** Where the photo kept for a To do is looked at, an operator's (`todo-photo-api.mjs`). */
export const photoHref = (question, digest) => `/api/todo-photo?id=${question.id}&digest=${digest}`;
/**
 * Issue #1475: the field that takes the photo pi asked for. The file itself has no name, so no form sends it: the script makes it smaller, the server
 * judges and keeps it, and what the report carries is the digest it answered with. `kept` that of a report that came back, which is still kept.
 */
const photoCell = (id, question, label, kept, whom) => html`<div class="field td-photo" data-photo="${question.id}" data-generation="${String(question.generation)}"><label for="${id}">${label}</label><input id="${id}" class="input" type="file" accept="image/*" data-photo-file data-answerer-control disabled><input type="hidden" name="photo" value="${kept ?? ""}"><p class="ny__s" data-photo-said role="status">${TODO_WORDS.photoTakes(whom)}</p><div class="td-photo__got" data-photo-got${kept === null ? html` hidden` : null}><img alt="The photo in your report"${kept === null ? null : html` src="${photoHref(question, kept)}"`}><button class="btn btn--sm btn--ghost" type="button" data-photo-off>${TODO_WORDS.photoGone}</button></div></div>`;
/** A field that asks for a day; the words on its button follow it (`data-day-said`, the script). */
const dayCell = (label, { days, value = null, needed = false, required = false }) => ({ name: "day", label, control: (id) => ui.input({ id, name: "day", type: "date", min: days.first, max: days.last, value, needed, required }) });

/** A hold's note beside its day: the one it has, so that another day keeps it, and an emptied one takes it away (`data-sends-empty`). */
const holdNoteCell = (label, placeholder, kept = null) => ({ name: "note", label, control: (cell) => ui.input({ id: cell, name: "note", maxlength: TODO_HOLD_NOTE_MAX, placeholder, value: kept, sendsEmpty: kept !== null }) });

/**
 * How it ends (issue #1872), right under its last step: what comes of it, the most that may cost, what pi asked to have back, and the button. It is there from the
 * start and never grey: one that is pressed with a step open is asked about that step in its preview. Purple, and the filled button, once all its steps are ticked; a
 * To do of one step has no box, so its button is the filled one from the start, but for one before which a site may be opened in place of the work (`first`).
 */
function endHtml(p, view, todo, { id, lands, limits, anchor, solid }) {
  const q = p.question;
  const resident = typeof p.resident === "string" ? p.resident : null;
  const who = resident ?? "pi";
  const asks = todo.report ?? {};
  const kept = todo.returned?.outcome === "done" ? todo.returned : {};
  const heads = todoEndHeads(todo, who);
  const all = heads.all !== null && todoAllDone(todo);
  const most = resident !== null ? " No run starts." : Number.isSafeInteger(limits?.limitMicros) ? html` At most ${moneyHtml(limits.limitMicros)}.` : limits?.ok === true && limits.limitMicros === null ? " It has no dollar limit." : null;
  const does = heads.pasted ? `${who} goes on with what you paste.` : typeof todo.effects?.done === "string" ? `${todo.effects.done.replace(/[.\s]+$/, "")}.` : `${who} goes on with your word.`;
  const cell = (name) => `${id}-${name}`;
  const field = (name, label, control) => html`<label class="field do-v"><span class="field__l">${label}</span>${control(cell(name))}</label>`;
  const note = (placeholder, value) => ui.textarea({ id: cell("note"), name: "note", rows: 3, maxlength: TODO_NOTE_MAX, placeholder, value, label: heads.pasted ? TODO_WORDS.paste : "Your note" });
  const fields = html`${asks.reference ? field("reference", named(asks.reference, "a number to find it by"), (at) => ui.input({ id: at, name: "reference", maxlength: TODO_REFERENCE_MAX, value: kept.reference ?? null })) : null}${asks.date ? field("date", named(asks.date, "the day it was done"), (at) => ui.input({ id: at, name: "date", type: "date", value: kept.date ?? null })) : null}${asks.photo ? photoCell(cell("photo"), q, named(asks.photo, TODO_WORDS.photo), kept.photo ?? null, who) : null}${!asks.note ? null : heads.pasted ? note(TODO_WORDS.paste, kept.note ?? "") : html`<label class="field"><span class="field__l">${named(asks.note, "a note")}</span>${note(`What ${who} should know`, kept.note ?? "")}</label>`}${inFolder(p) ? startFold(view, false) : null}`;
  // A note is always taken, named or not: a person may have done it another way than pi thought.
  const more = asks.note ? null : html`<details class="do-k"${kept.note ? html` open` : null}><summary class="btn btn--ghost">${ui.icon("edit", { size: "sm" })}${TODO_WORDS.noteAdd}</summary>${note(`Anything ${who} should know`, kept.note ?? "")}</details>`;
  return html`<form class="act do-e${all ? " do-e--now" : ""}" id="${anchor}" data-action="todo-report" data-todo-end="${q.id}" autocomplete="off"${lands === null ? null : html` data-lands="${lands}"`} data-slot-here>${ui.hiddenFields([...idsOf(q), ["outcome", "done"]])}<p class="do-e__h" data-end-says>${all ? heads.all : heads.open}</p><p class="do-e__w">${does}${most}</p>${fields}<div class="tk__acts">${ui.btn({ type: "submit", kind: solid ? ["answer"] : null, icon: "done", label: todoDoneLabel(resident), scripted: true })}${more}</div><noscript><p>${resident !== null ? TODO_WORDS.noScriptHere : TODO_WORDS.noScript}</p></noscript></form>`;
}

/** Every other answer, each a press that leads to its own form: ordered where it is something to buy, no to the work, and another day. */
function othersHtml(p, view, todo, { at, days, hold }) {
  const who = typeof p.resident === "string" ? p.resident : "pi";
  const cameBack = todoCameBack(p.question, view.now)?.kind === "ordered";
  const rows = [
    ...(days === null || hold !== null ? [] : cameBack ? [["day", TODO_WORDS.notYet, TODO_WORDS.remindDoes]] : todo.outsideCost ? [["ordered", TODO_WORDS.ordered, TODO_WORDS.orderedDoes]] : []),
    ["no", TODO_WORDS.no, TODO_WORDS.noDoes.replace(/^pi/, who)],
    ...(days === null || hold !== null || cameBack ? [] : [["remind", TODO_WORDS.remindOn, TODO_WORDS.remindDoes]]),
  ].map(([what, name, does]) => [at(what), name, does]).filter(([href]) => href !== null);
  const never = days !== null || hold !== null ? null : html`<p class="ny__s">It cannot wait for a later day: pi goes on in the conversation it saved, which can be resumed until ${todoDayText(todo.sessionUntil)}.</p>`;
  return html`<ul class="ops">${rows.map(([href, name, does]) => html`<li><a class="op" href="${href}"><span><b>${name}</b><small>${does}</small></span>${ui.icon("chev-r", { size: "sm" })}</a></li>`)}</ul>${never}`;
}

/** The names a tick may stand for: each site that was closed to it and that a list may still let in, the ones that may stand first ticked. */
const openable = (todo) => { const closed = todo?.closedSites ?? []; return [...closed.filter((site) => site.reason === "unlisted"), ...(todo?.egressHosts ?? []).filter((host) => !closed.some((site) => site.host === host)).map((host) => ({ host, count: 0 }))]; };

/**
 * I don't agree (issue #1745): what pi should do in place of asking for this. Each way ends the To do and goes on in at most one run; the first opens a site
 * and the others none. A person's own words go with any of them, and the same may stand as a rule of the project, whose words they write themselves.
 */
function noForm(p, view, todo, { id, at, lands, picked, solid }) {
  const q = p.question;
  const resident = typeof p.resident === "string" ? p.resident : null;
  const folder = inFolder(p);
  const kept = todo?.returned ?? null;
  const first = firstSitesOf(todo);
  const names = folder ? [] : openable(todo);
  const chosen = picked === "cannot" ? "cannot" : todoWay(kept?.outcome) || kept?.outcome === "cannot" ? kept.outcome : first.length > 0 && !folder ? "lookup" : null;
  const project = resident === null && typeof p.project === "string" && typeof p.target === "string" ? p.project : null;
  const effects = todo?.effects ?? {};
  const ways = waysOf(resident ?? "pi").filter(([way]) => !(way === "lookup" && folder));
  const options = ways.map(([way, label, does]) => ({
    value: `_${way}`, picked: chosen === way, label, ...(way === "lookup" ? { action: "todo-site", send: null, hidden: [["level", ""]] } : { action: "todo-report", send: "outcome", posts: way }),
    effect: way === "cannot" && effects.cannot ? html`${effects.cannot} <span class="ny__who">· ${resident ?? TODO_WORDS.agent}</span>` : does,
  }));
  const fields = [
    ...(folder ? [] : [{ with: "_lookup", name: "site", html: (cell) => html`<div class="td-h">${names.map((site) => html`<label class="field__check"><input type="checkbox" name="${cell}-tick" value="${site.host}" data-in-list="sites"${(kept?.hosts ?? first).includes(site.host) ? html` checked` : null}><span class="td-n">${site.host}${site.count > 0 ? html`<small>${site.open !== undefined ? "open now" : `closed to it ${times(site.count)}`}</small>` : null}${siteFrom(site).small === null ? null : html`<small>${siteFrom(site).small}</small>`}</span></label>`)}${ui.input({ id: cell, name: "site", placeholder: TODO_WORDS.other, label: TODO_WORDS.other, autocomplete: "off", spellcheck: false, value: (kept?.hosts ?? []).filter((host) => !names.some((site) => site.host === host)).join(" ") || null })}</div>` }]),
    { cells: [{ name: "note", label: TODO_WORDS.own, control: (cell) => ui.textarea({ id: cell, name: "note", rows: 2, maxlength: TODO_NOTE_MAX, placeholder: "Add your own words", value: kept !== null && kept.outcome !== "done" ? kept.note ?? "" : "" }) }] },
    ...(folder ? [{ html: startFold(view, false) }] : []),
    ...(project === null ? [] : [{ html: html`<label class="field__check ak-keep"><input type="checkbox" name="keep" data-sends="${project}">Do this every time in ${project}</label>` },
      ...ways.map(([way]) => ({ with: `_${way}`, name: "rule", html: (cell) => html`<div class="td-rule"><label for="${cell}">${TODO_WORDS.rule}</label>${ui.textarea({ id: cell, name: "rule", rows: 2, maxlength: RULE_MAX, placeholder: "What pi has to do every time", value: TODO_RULES[way] })}</div>` }))]),
  ];
  return ui.requestForm({ action: "todo-report", id, anchor: todoAnchor(q.id), hidden: idsOf(q), options, fields, above: html`<p class="pg-say">${TODO_WORDS.noAsks.replace("pi", resident ?? "pi")}</p>`, icon: "eye", submit: TODO_WORDS.see, solid, also: ui.btn({ href: at(null), kind: ["sm", "ghost"], label: "Back" }), lands, unscripted: resident !== null ? TODO_WORDS.noScriptHere : TODO_WORDS.noScript, after: resident !== null ? TODO_WORDS.inbox : null });
}

/** A day to be asked again on: a reminder, or another day for one that is ordered. */
function dayForm(p, view, todo, { id, at, lands, kind, days, hold }) {
  const q = p.question;
  const resident = typeof p.resident === "string" ? p.resident : null;
  const ordered = kind === "ordered";
  // Another day for what was said before keeps who said it and when, in the store too.
  const moves = (hold ?? todoCameBack(q, view.now))?.kind === kind;
  const value = ordered ? null : todoRemindDay(view.now, todo?.neededBy?.date, days);
  const said = html`<span data-day-said>${value === null ? "that day" : dayOf(value)}</span>`;
  return ui.requestForm({
    action: "todo-hold", id, anchor: todoAnchor(q.id), hidden: [...idsOf(q), ["hold", kind]], icon: "clock", solid: false, lands, unscripted: resident !== null ? TODO_WORDS.noScriptHere : TODO_WORDS.noScript,
    above: html`<p class="ny__s">${resident !== null ? `It ${hold === null ? "leaves Needs you and waits" : "goes on waiting"} until that day, ${boundText(days)}, and asks nobody.` : `It ${hold === null ? "leaves Needs you and waits" : "goes on waiting"} in In line until that day, ${boundText(days)}, and holds no slot.${inFolder(p) ? "" : " Follow-ups on this task wait too."}`} That day it asks ${ordered ? "you: Did it arrive?" : "again."}${moves ? ` ${todo?.hold?.by ?? "Who said it"} stays the one who ${ordered ? "ordered it" : "asked"}, and it says that you moved the day.` : null}</p>`,
    fields: [{ cells: [dayCell(ordered ? TODO_WORDS.comes : TODO_WORDS.askAgain, { days, value, required: true }), holdNoteCell(ordered ? "Note, if any" : "A note, if you want one", ordered ? "Order number" : `Operators read it on its ${resident !== null ? "page" : "task"}`, moves ? todo?.hold?.note ?? null : null)] }],
    // One element, since a button lays its parts out with a gap between them.
    submit: html`<span>${ordered ? TODO_WORDS.wait : "Remind me on"} ${said}</span>`,
    also: ui.btn({ href: at(null), kind: ["sm", "ghost"], label: "Cancel" }), after: "Opens a preview first.",
  });
}

const tile = (mark, title, text, acts) => html`<article class="stt">${mark}<div><b>${title}</b>${(Array.isArray(text) ? text : [text]).map((line) => html`<p>${line}</p>`)}${acts === null ? null : html`<div class="tk__acts">${acts}</div>`}</div></article>`;

/** One that waits for its day: who said so, when and until which day, their note, and the three ways on (the WorkTaskCalm card's tile). */
function heldTile(p, todo, hold, { now, at, lands, act }) {
  const by = todo?.hold?.by ?? "A person";
  const day = todoUntilHtml(hold.until);
  const ordered = hold.kind === "ordered";
  const when = timeHtml(hold.at, now);
  const moved = typeof todo?.hold?.moved?.by === "string" ? html`moved to ${day} by ${todo.hold.moved.by}` : null;
  const says = ordered ? html`Ordered by ${by}, ${when}${moved === null ? "" : html`, and ${moved}`}. It asks again on ${day}: Did it arrive?` : html`Asked by ${by}, ${when}${moved === null ? "" : html`, and ${moved}`}. It asks again on ${day}.`;
  const note = holdNoteText(todo);
  const acts = !act ? null : html`${ui.btn({ href: at("done"), kind: ["sm"], icon: "done", label: ordered ? TODO_WORDS.early : TODO_WORDS.done })}${ui.btn({ href: at("day"), kind: ["sm"], icon: "clock", label: TODO_WORDS.another })}${todoReleaseForm(p.question, lands, ordered ? TODO_WORDS.back : TODO_WORDS.show)}`;
  return tile(ui.mark(), ordered ? "Ordered" : "Reminded later", html`${says} ${typeof p.resident === "string" ? TODO_WORDS.waitsHere : inFolder(p) ? TODO_WORDS.waitsFolder : TODO_WORDS.waits}${note === null ? "" : ` ${note}.`}`, acts);
}

/** Make a held one ask again now: free, and its preview says that nothing starts. `lands` is the page read again after it. */
export const todoReleaseForm = (question, lands, label = TODO_WORDS.show) => ui.actForm({ action: "todo-release", hidden: idsOf(question), label, kind: ["sm", "ghost"], lands });

/** A report whose run did not start, as its writer left it, and the same report once more. */
function returnedTile(p, todo, { now, lands, act, at }) {
  const r = todo?.returned ?? null;
  const asks = todo?.report ?? {};
  const parts = r === null ? [] : [r.reference ? `${typeof asks.reference === "string" ? asks.reference : "reference"} ${r.reference}` : null, r.date ? `${typeof asks.date === "string" ? asks.date : "date"} ${dayOf(r.date)}` : null, r.photo ? "with a photo" : null].filter((x) => x !== null);
  const says = r === null ? "It was reported." : html`${r.outcome === "done" ? `Reported done by ${r.by}` : r.outcome === "cannot" ? `Reported by ${r.by} as something that cannot be done` : `${r.by} ${todoSaidText(r.outcome)}`}${r.hosts ? `, on ${r.hosts.join(", ")}` : ""}, ${timeHtml(r.reportedAt ?? r.at, now)}${parts.length === 0 ? "" : `: ${parts.join(", ")}`}.${r.note ? html` Note: “<span class="ny__body">${linesOf(r.note)}</span>”` : ""}`;
  // A note keeps its lines, which a hidden field would lose: it is sent as the JSON text the script reads back.
  const body = r === null ? [] : [["outcome", r.outcome], ...["reference", "date", "photo"].filter((key) => r[key] !== undefined).map((key) => [key, r[key]]), ...(r.note !== undefined ? [["note", JSON.stringify(r.note), "json"]] : []), ...(r.start === undefined ? [] : [["fromFolder", r.start.folder], ["fromEarlier", r.start.earlier], ["uncommitted", r.start.uncommitted]].filter(([, on]) => on).map(([key]) => [key, "true", "json"]))];
  // An answer that opened a site too goes again by the act that opens one, from the form that names it (issue #1745).
  const again = act && r?.hosts !== undefined ? ui.btn({ href: at("no"), kind: ["sm"], icon: "rerun", label: TODO_WORDS.sendAgain }) : act && r !== null ? ui.actForm({ action: "todo-report", hidden: [...idsOf(p.question), ...body], label: TODO_WORDS.again, kind: ["sm"], icon: "rerun", lands }) : null;
  return html`<div id="${todoAnchor(p.question.id)}-back" data-slot-here>${tile(ui.mark("fix"), TODO_WORDS.fails, [says, whyText(p.question.returned.reason), "The report is kept: send it again once that is settled."], again)}</div>`;
}

/** A report nothing would go on with: the planner's own sentence (`todoCheck`), in place of the form. */
const refusedTile = (refusal) => tile(ui.mark("fix"), "This cannot be reported now", `${refusal.charAt(0).toUpperCase()}${refusal.slice(1)}${/[.!?]$/.test(refusal) ? "" : "."}`, null);

const itemText = (p) => (typeof p.target === "string" ? p.target.replace(/^[^/#]+\/(?=[^/#]+[#!])/, "") : "its item");

/**
 * What a person does about a To do in full, for an operator: `{ end, ways, named, sites, first, lead, lands, limits, others }`. `end` is how it ends, which `todoFacts` puts right under its
 * steps, and `ways` what stands beside them: a report that came back, its hold, the other answers, or the form of the one `view.query.do` asks for, under the
 * heading `named` (null where the page's own fits). `sites` says that a closed site can be opened from here and `first` which one has the filled button (`lead` the one that has it while a step is open): one that takes no
 * work stands before the steps, so a person sees it before they begin. ONE FILLED BUTTON: it is that one, or the end's, or the form's that is open.
 * `id` is the fields' id, `address(over)` its page's address with `{ do }` in it, `stays` that the page it is on is no address of the form
 * (the run's), which is then read again as it is once something was made; `limits` the planner's check of the run a report starts
 * (`todoCheck`), `solid` whether its button may be the solid one. A console that takes no change draws the state and no control.
 * `mine` is whether the choice in the address is about this one: a page can hold more than one To do, and a press on
 * one of them opens no form of another. Where it is not given, an address that names a question says it, and one that names none is this one's.
 */
export function todoWays(p, view, todo, { id, address, stays = false, limits = null, solid = true, mine = (view.query?.question ?? p.question.id) === p.question.id }) {
  const q = p.question;
  const unread = canAct(view) && (todo === null || todo === undefined);
  const act = canAct(view) && !unread;
  const at = (what) => todoPlace(address, q.id, what);
  // Once it is held or reported, the page is read again without the choice in its address: that one is over.
  const lands = stays ? null : address({});
  const returned = q.returned ? returnedTile(p, todo, { now: view.now, lands, act, at }) : null;
  const hold = todoHeld(q, view.now);
  const wanted = act && mine && TODO_DO.includes(view.query?.do) ? view.query.do : null;
  const held = hold === null ? null : html`<div data-slot-here>${heldTile(p, todo, hold, { now: view.now, at, lands, act })}</div>`;
  const none = { end: null, named: null, sites: false, first: null, lead: null, lands, limits };
  const above = returned === null && held === null ? null : html`${returned}${held}`;
  if (!act) return { ...none, ways: html`${above}${unread ? html`<p class="ny__s">${TODO_WORDS.unread}</p>` : null}` };
  if (typeof limits?.refusal === "string") return { ...none, ways: html`${above}${refusedTile(limits.refusal)}` };
  const days = todoDaysOf(view.now, todo.sessionUntil ?? null);
  const back = todoCameBack(q, view.now);
  const kind = days === null ? null : wanted === "remind" ? "remind" : wanted === "day" ? (hold ?? back)?.kind ?? "remind" : wanted === "ordered" ? "ordered" : null;
  const no = wanted === "no" || wanted === "cannot";
  // Another answer that is open has the filled button, and its form has the address the press led to.
  const other = kind !== null || no;
  // One that waits for its day asks for nothing: it came early is pressed first.
  const ends = hold === null || wanted === "done";
  const all = todo.steps?.length > 1 && todoAllDone(todo);
  const site = inFolder(p) ? null : firstSite(todo);
  const first = ends && !other && solid && !all ? site : null;
  const end = !ends ? null : endHtml(p, view, todo, { id, lands, limits, anchor: other ? `${todoAnchor(q.id)}-done` : todoAnchor(q.id), solid: solid && !other && first === null && (all || !(todo.steps?.length > 1)) });
  const form = kind !== null ? dayForm(p, view, todo, { id: `${id}-day`, at, lands, kind, days, hold }) : no ? noForm(p, view, todo, { id: `${id}-no`, at, lands, picked: wanted, solid }) : null;
  const named = kind !== null ? (kind === "ordered" && (hold ?? back) === null ? TODO_WORDS.ordered : (hold ?? back)?.kind === "ordered" ? TODO_WORDS.another : TODO_WORDS.remindOn) : no ? TODO_WORDS.no : ends ? TODO_WORDS.others : null;
  const ways = form ?? (ends ? othersHtml(p, view, todo, { at, days, hold }) : null);
  return { end, ways: above === null ? ways : html`${above}${ways === null ? null : html`<h3>${named}</h3>${ways}`}`, named: above === null ? named : returned !== null ? TODO_WORDS.cameBack : null, sites: ends && !inFolder(p), first, lead: site, lands, limits, others: view.data?.todoSites ?? null };
}
