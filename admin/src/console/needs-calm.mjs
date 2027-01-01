/**
 * One thing that needs a person, in full (issue #1706, the WorkTasksCalm, WorkTaskCalm and WorkQuestionsCalm cards): what
 * it is about, its pictures, what pi found, the choices beside it, why pi suggests one, the votes, what waits for it, and
 * what happened. Read at the left, decide at the right; on a phone the answer follows what it is about. It is a fourth size
 * beside the three of `needs-you.mjs`, which the pages that are not calm yet still draw.
 *
 * It takes the same item (`overview.mjs` `needsItemsOf`), and for a request the parts its page has of it
 * (`panels/request.mjs` `requestParts`). A PART THAT IS NOT THERE IS NOT DRAWN: no heading over nothing, and no line that
 * says it is missing.
 *
 * WHOSE WORDS. The head says who asks, and what stands under it is theirs: plain text, scrubbed and cut to its bounds. What
 * pi-dispatch raises itself has pi-dispatch in its head, and what it checked stands on the task. A viewer, an agent's page and
 * a read-only console get what `needs-you.mjs` says they get, and no more.
 */
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { html, linesOf } from "./html.mjs";
import * as ui from "./kit.mjs";
import { NEED_FLAGGED, NEED_KINDS, NEED_READ_ONLY_TEXT, figuresHtml, heldUnnamedText, hostOf, imagesCounted, itemMark, itemWordOf, linkOf, needImagesWhole, needViewerText, prioHtml } from "./needs-you.mjs";
import { listed } from "../words.mjs";
import { RESIDENT_WORDS_WHOLE, timeHtml } from "./panels/common.mjs";
import { requestTableHtml } from "./request-table.mjs";
import { TODO_ENDS, TODO_WORDS, todoBackText, todoFacts, todoForOne, todoHoldNoteHtml, todoOnlyHere, todoReturnedHtml, todoTasksHtml } from "./todo-part.mjs";

/** The headings of a request in full, for the ledger and the tests. */
export const CALM_WORDS = Object.freeze({
  answer: "Your answer", report: "Your answer", decide: "Your decision", act: "What you can do", answered: "Its answer", reported: "Its answer",
  why: "Why you", whyViewer: "Why a person", suggests: (label) => html`Why pi suggests ${label}`, unsure: "Why pi suggests nothing", matters: "Why it matters", advises: "What the council advises",
  holds: "It holds up", happened: "What happened", links: "Links", steps: "What to do", today: "how it works today", up: "what it holds up", past: "what happened", rest: "its task", page: "its page",
});

/** A title is one line a person reads at once: past this the question stays in the text, whole. */
const TITLE_MAX = 140;

/**
 * What a request asks, as a title and the rest of its words. The question is its title where it is one sentence at the start
 * or the end of the text and short enough; otherwise `title` is null, and its page puts the task's own there. No word is
 * lost: the title and `rest` are the text.
 */
export function askedIn(text) {
  const whole = typeof text === "string" ? text.trim() : "";
  if (whole === "") return { title: null, rest: null };
  const first = /^[^\n?]{3,139}\?(?=\s|$)/.exec(whole)?.[0] ?? null;
  // One sentence, and not the end of a longer one: a full stop before it means that it began earlier.
  if (first !== null && !/[.!:]\s/.test(first)) return { title: first, rest: whole.slice(first.length).trim() || null };
  if (whole.length <= TITLE_MAX && !whole.includes("\n")) return { title: whole, rest: null };
  const last = /(?:^|[.!?:]\s+|\n\s*)([^\n.!?:]{3,139}\?)$/.exec(whole)?.[1] ?? null;
  if (last !== null) return { title: last, rest: whole.slice(0, whole.length - last.length).trim() || null };
  return { title: null, rest: whole };
}

/** The requests of a page on their purple ground, one under the other: each a sheet of its own. `n` how many wait for a person. */
export const needsGround = (title, parts, { tone = null, n = null } = {}) => html`<div class="nq nq--own"><div class="tln__h tone-${tone ?? "idle"}"><h2>${title}</h2>${n === null ? null : html`<b>${String(n)}</b>`}</div>${parts}</div>`;

const words = (text) => html`<p class="ny__body">${linesOf(text)}</p>`;
const part = (n, title, body) => html`<section class="rq-${String(n)}">${title === null ? null : html`<h3>${title}</h3>`}${body}</section>`;

/** What a phone leaves out beside a list and its own page has, as the words that lead there. */
function allText(kept, href) {
  const said = kept.filter((x) => x !== null);
  const text = said.length === 0 ? (typeof href === "string" && !href.startsWith("/tasks/") ? CALM_WORDS.page : CALM_WORDS.rest) : listed(said);
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** Who asks and about what, in one line: its mark, its project, who, where on its forge, and how long it waits. */
function headHtml(item, { now, viewer, who, out, asks }) {
  const by = who ?? (NEED_KINDS[item.kind]?.request === true ? (typeof item.asker === "string" ? item.asker : "pi") : "pi-dispatch");
  const verb = viewer || NEED_KINDS[item.kind]?.request !== true ? null : item.request?.request?.questions > 0 ? `asks ${item.request.request.questions === 1 ? "a question" : `${item.request.request.questions} questions`}` : "asks";
  const at = Number.isFinite(item.at) ? timeHtml(item.at, now, { since: item.since ?? NEED_KINDS[item.kind]?.since ?? "Since", cls: "rq-w" }) : null;
  return html`<header class="rq-h">${item.answered === true ? null : itemMark(item, { viewer })}${item.project ? html`<span class="wf-ptag${Number.isSafeInteger(item.slot) ? ` wf-ptag--${item.slot}` : ""}">${item.project}</span>` : null}<span>${asks !== null ? asks : verb === null ? itemWordOf(item, viewer) : html`${by} ${verb}`}</span>${out ?? ui.needRef({ ref: typeof item.ref === "string" && item.ref !== "" ? item.ref : "-", title: item.refTitle ?? null, href: typeof item.refHref === "string" ? item.refHref : null, out: item.refOut === true })}${item.flagged === true && !viewer && item.answered !== true ? html`<span class="ny__prio">${ui.icon("attention", { size: "sm" })}${NEED_FLAGGED}</span>` : null}${prioHtml(item.prio)}${item.todoOf && !viewer ? todoForOne(item.todoOf.words) : null}${at}</header>`;
}

/** The links pi gave, each with its host beside it, so a label can't hide where it goes. */
const linksHtml = (links) => (!Array.isArray(links) || links.length === 0 ? null : html`<p class="rq-k">${links.map((l) => html`<span>${linkOf(l)} <span class="ny__host">${hostOf(l.url)}</span></span>`)}</p>`);

/** Each member's vote with its reason; a tick on the choice most of them made. */
const votesHtml = (v) => html`<ul class="vt">${v.rows.map((r) => html`<li>${r.on ? html`<i class="gl-m gl-m--you tone-parked">${ui.icon("done", { size: "sm" })}</i>` : html`<i class="gl-m gl-m--no tone-idle">${ui.icon("minus", { size: "sm" })}</i>`}<span><b>${r.n === null ? null : `Question ${r.n}, `}${r.role}: ${r.choice}</b><small>${r.flagged ? "Flagged it. " : r.unsure ? "Unsure. " : null}${r.why}</small></span></li>`)}</ul>${v.note === null ? null : html`<p class="ny__s">${v.note}</p>`}`;

/**
 * Several questions asked at once (issue #1719, the WorkQuestionsCalm card). Each is a title of its own, with what it is about and its
 * answers in the set's form (`question-set-part.mjs`), so the set's own words come first in short, and what holds for all of them,
 * its links, its picture and what waits, comes after.
 */
function setFrame({ item, id, head, more, label, form, under, told, reasons, waits, opening, found, kept }) {
  const left = found.length === 0 && told === null ? null : html`<div class="rq-l">${found.length === 0 ? null : part(3, null, found)}${told}</div>`;
  const right = reasons === null && waits === null ? null : html`<div class="rq-r">${reasons}${waits}</div>`;
  return html`<article class="rq rq--set"${id === null ? null : html` id="${id}" tabindex="-1"`} data-ask data-full data-slot-here aria-label="${label}">${head}${opening.length === 0 ? null : html`<div class="rq-s">${opening}</div>`}${item.readOnly ? html`<p class="ny__s">${NEED_READ_ONLY_TEXT}</p>` : null}${form}${under}${left === null && right === null ? null : html`<div class="rq-b${left === null || right === null ? " wq-b" : ""}">${left}${right}</div>`}${more === null ? null : html`<a class="rq-all" href="${more}">${allText(kept, more)}${ui.icon("chev-r", { size: "sm" })}</a>`}</article>`;
}

/**
 * Item `item` in full. `heading` false leaves its title to the page (a task's own, whose title it is). `parts` is what a
 * request's page adds (`requestParts`): `ways` every way to answer it, already drawn, `todo` what a To do has in place of them (`todoWays`: its end goes under its steps), `votes` (`councilVotes`), `found` more
 * of what pi found (a change's lines), `gate`, and `instead` `[title, body]` where something else than a reason stands under the
 * answer (what a change can reach, which pi-dispatch worked out). `who` names who asks, `out` draws where it stands on its forge,
 * `titleHref` its task, `holds` lines of what waits for it and `goals` the goals it holds up, already drawn, `story` what
 * happened (`kit.story`), `under` a line under the answer (where pi keeps its place), and `more` a phone's way to what the
 * list leaves out there. `asks` is who asks in words and `named` the heading over the answer ("" for none), for what pi-dispatch asks itself (one
 * fault). `holdsLeft` puts what waits for it under what pi found, as its own page does.
 */
export function needCalmHtml(item, { now = null, viewer = false, heading = true, who = null, out = null, titleHref = null, parts = {}, holds = null, holdsLeft = false, goals = null, story = null, under = null, more = null, id = null, task = null, asks = null, named: heads = null, readers = null } = {}) {
  const request = NEED_KINDS[item.kind]?.request === true;
  // Several questions in one ask are answered step by step, so their form has the whole width under what they are about.
  const set = !viewer && item.request?.request?.questions > 0;
  const head = headHtml(item, { now, viewer, who, out, asks });
  const frame = (title, left, right, label, kept = [], does = false) => html`<article class="rq${right === null || left === null || set ? " rq--one" : ""}${does ? " rq--do" : ""}"${id === null ? null : html` id="${id}" tabindex="-1"`} data-ask data-full data-slot-here aria-label="${label}">${head}${!heading || title === null ? null : html`<h2 class="rq-q">${titleHref === null ? title : html`<a href="${titleHref}">${title}</a>`}</h2>`}<div class="rq-b">${left === null ? null : html`<div class="rq-l">${left}</div>`}${right === null ? null : html`<div class="rq-r">${right}</div>`}</div>${more === null ? null : html`<a class="rq-all" href="${more}">${allText(kept, more)}${ui.icon("chev-r", { size: "sm" })}</a>`}</article>`;
  const told = story === null ? null : part(6, CALM_WORDS.happened, story);
  const beside = item.beside ? html`<p class="tk__say tone-attention">${ui.icon("attention", { size: "sm" })}<span>${item.beside}</span></p>` : null;
  if (viewer && request) {
    const facts = [...(item.counts ? [["The request", item.counts]] : []), ...(item.councilText ? [["Council", item.councilText]] : [])];
    return frame(itemWordOf(item, true), html`${part(1, null, html`${item.answered === true ? parts.ways : html`<p>${needViewerText(item, readers)}</p>`}${beside}${facts.length === 0 ? null : html`<dl class="wf-props">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`}${under}`)}${goals === null ? null : part(5, CALM_WORDS.holds, goals)}${told}`, null, itemWordOf(item, true), [goals === null ? null : CALM_WORDS.up, told === null ? null : CALM_WORDS.past]);
  }
  const todo = item.todoOf ?? null;
  const own = parts.lead === undefined ? item.leadWhole ?? item.lead : parts.lead;
  // A set quoted whole is a list: its last question is no title, and would be gone from the list.
  const asked = item.quote === true && !set ? askedIn(own) : { title: null, rest: typeof own === "string" && own !== "" ? own : null };
  // A To do and what pi-dispatch raises have a title of their own; a question is its own title, as is what an approval asks for.
  const summary = typeof item.more?.summary === "string" && item.more.summary !== "" ? item.more.summary : null;
  const lone = set && asked.title === null && summary !== null && summary.length <= TITLE_MAX && !summary.includes("\n") ? summary : null;
  // One pi-dispatch raises with no title anywhere is its own first line.
  const bare = heading && !request && item.title === undefined && task === null && typeof own === "string" && own !== "" && own.length <= TITLE_MAX && !own.includes("\n") ? own : null;
  const title = lone ?? bare ?? (request && todo === null && !isTodo(item.request?.question) ? asked.title ?? task ?? item.title : item.title ?? asked.title ?? task);
  const rest = bare !== null ? null : title === asked.title || set ? asked.rest : own ?? null;
  const cameBack = todo === null || item.answered === true ? null : todoReturnedHtml(todo.question, todo.words, now);
  const came = todo === null || item.answered === true ? null : cameBack ?? todoBackText(todo.question, todo.words, now);

  const bits = item.more ?? {};
  const details = Array.isArray(bits.details) ? bits.details : [];
  // The first picture that is there goes with what it is about, large; the rest stand where pi put them.
  const drawn = details.findIndex((d) => Array.isArray(d?.images) && d.images.some((i) => i.href !== undefined));
  const lead = drawn < 0 ? null : details[drawn].images.find((i) => i.href !== undefined);
  const imagesOf = (d) => (lead === null || !Array.isArray(d?.images) ? d?.images : d.images.filter((i) => i !== lead));
  const picture = lead === null ? null : figuresHtml([lead], bits.run);
  const about = [
    came === null ? null : html`<p>${came}</p>${cameBack === null ? todoHoldNoteHtml(todo.words) : null}`,
    rest === null ? null : typeof rest === "string" ? words(rest) : html`<p class="ny__body">${rest}</p>`,
    item.unread ? html`<p class="ny__s">${item.unread}</p>` : null,
    item.leadCut === true && typeof item.wholeHref === "string" && typeof item.leadWhole !== "string" ? html`<p class="ny__s"><a class="link" href="${item.wholeHref}">${RESIDENT_WORDS_WHOLE}</a></p>` : null,
    summary === null || lone !== null ? null : words(summary),
    item.changed ? html`<p><b>What changed:</b> ${item.changed}</p>` : null,
    parts.gate ? html`<p>${parts.gate}</p>` : null,
    item.detail ? html`<p>${item.detail}</p>` : null,
    !request && item.spent ? html`<p>It cost ${item.spent}.</p>` : null,
    // A failed job whose task the setup refused is one thing: why, beside its Retry.
    item.kind === "failed" && item.saysMore ? html`<p>${item.saysMore}</p>` : null,
    item.linkedRef ? html`<p>Its task is ${item.linkedHref ? html`<a class="link" href="${item.linkedHref}">${item.linkedRef}</a>` : item.linkedRef}.</p>` : null,
    beside, item.fold ?? null,
    picture,
  ].filter((x) => x !== null);
  const todos = todo === null || item.answered === true ? [] : todoFacts(todo.question, todo.words, { now, act: todo.act, full: true, project: todo.project ?? null, author: typeof todo.resident === "string" ? todo.resident : null, env: todo.env, href: todo.href, answer: parts.todo ?? null});
  // Issue #1860: what came of it as a task, and the way to make one: under what there is to do.
  const became = todo === null || item.answered === true ? null : todoTasksHtml(todo);
  const small = (said) => (said === null ? null : [html`<p class="ny__s">${said}</p>`]);
  const links = linksHtml(bits.links);
  const found = [
    ...(parts.found ? [parts.found] : []),
    ...todos.map(([k, v]) => html`${k === TODO_ENDS ? null : html`<h3>${k === "Steps" ? CALM_WORDS.steps : k}</h3>`}${["Steps", TODO_ENDS, TODO_WORDS.tried].includes(k) ? v : html`<p>${v}</p>`}`),
    ...(became === null ? [] : [became]),
    ...details.map((d) => html`<h3>${d.title}</h3>${requestTableHtml(d.table, { label: d.title, now }) ?? words(d.body)}${figuresHtml(imagesOf(d), bits.run)}${small(imagesCounted(d))}`),
    ...(small(heldUnnamedText(bits.held ?? 0)) ?? []),
    ...(drawn < 0 ? [] : small(needImagesWhole(bits.run, bits.maker))),
    ...(links === null ? [] : [links]),
  ];
  const waiting = (item.blockRows ?? []).length === 0 ? holds : ui.lineList(item.blockRows.map((b) => ({ title: html`<b>${b.why.charAt(0).toUpperCase()}${b.why.slice(1)}</b>`, small: b.title ? html`${b.tag ?? null}${b.title}` : html`<span class="code">${b.ref}</span>`, ...(b.href ? { href: b.href } : {}) })));
  const waits = waiting === null && goals === null ? null : part(5, CALM_WORDS.holds, html`${waiting}${goals}`);
  const left = about.length === 0 && found.length === 0 && (waits === null || !holdsLeft) && told === null ? null : html`${about.length === 0 ? null : part(1, null, about)}${found.length === 0 ? null : part(3, null, found)}${holdsLeft ? waits : null}${told}`;

  // The answer: a request's own form, or the buttons an item carries.
  let answer = parts.todo?.ways ?? parts.ways ?? null;
  if (answer === null && !item.readOnly) {
    try {
      answer = item.answer ? ui.needAnswerForms({ ...item.answer, solid: true }) : item.residentAnswer ? ui.questionButtons({ ...item.residentAnswer, solid: true }) : null;
    } catch {
      answer = null;
    }
    const acts = answer === null ? item.acts ?? null : item.residentAnswer && item.acts ? item.acts : null;
    answer = answer === null && acts === null && !item.after ? null : html`<div class="ny__acts">${answer}${acts}</div>${item.after ? html`<p class="ny__s">${item.after}</p>` : null}`;
  }
  const readOnly = item.readOnly && request ? html`<p class="ny__s">${NEED_READ_ONLY_TEXT}</p>` : null;
  const named = heads === "" ? null : heads !== null ? heads : item.answered === true ? (todo !== null || isTodo(item.request?.question) ? CALM_WORDS.reported : CALM_WORDS.answered) : !request ? CALM_WORDS.act : parts.todo?.named ? parts.todo.named : isTodo(item.request?.question) ? CALM_WORDS.report : item.kind === "approval" ? CALM_WORDS.decide : CALM_WORDS.answer;
  const answered = answer === null && readOnly === null && under === null ? null : part(2, named, html`${readOnly}${answer}${under}`);

  const rec = item.asked ?? {};
  const votes = parts.votes ?? null;
  const change = typeof rec.change === "string" ? html` pi would change its mind if ${rec.change.replace(/[.\s]+$/, "")}.` : null;
  // Beside a council's votes pi's own choice is named here, since the title is the council's then.
  const sure = Object.hasOwn(SURE_WORDS, rec.sure ?? "") ? ` ${SURE_WORDS[rec.sure]}` : null;
  const pis = item.answered === true || typeof rec.why !== "string" ? null : html`<p>${votes === null || !rec.pi ? null : html`<b>pi suggests ${rec.pi}.</b> `}${sentence(rec.why)}${sure}${change}</p>`;
  // That a run waits for an answer is what the page says already: only a reason of its own is told.
  const why = item.answered === true || (request && !item.council && !item.todo && todo === null) ? null : item.why ? html`<p>${sentence(item.why)}${todo === null ? null : todoOnlyHere(item, todo)}</p>` : null;
  const reasons = parts.instead ? part(4, parts.instead[0], parts.instead[1]) : votes !== null ? part(4, votes.title, html`${pis}${votesHtml(votes)}${item.flagged === true || pis === null || votes.told === false ? why : null}`)
    : pis !== null ? part(4, CALM_WORDS.suggests(rec.pi ?? "this"), html`${pis}${item.council ? why : null}`)
      : why !== null ? part(4, item.unsuggested ? CALM_WORDS.unsure : todo !== null ? CALM_WORDS.matters : viewer ? CALM_WORDS.whyViewer : CALM_WORDS.why, html`${why}${item.todo ? html`<p class="rq-do">${typeof item.todo === "string" ? sentence(item.todo) : item.todo}</p>` : null}`)
        : item.todo && item.answered !== true ? part(4, CALM_WORDS.matters, html`<p class="rq-do">${typeof item.todo === "string" ? sentence(item.todo) : item.todo}</p>`) : null;
  // What to do, and the lines of a change, are what the answer is about: a phone shows them too, before it.
  const does = todos.length > 0 || Boolean(parts.found);
  const right = answered === null && reasons === null && (waits === null || holdsLeft) ? null : html`${answered}${reasons}${holdsLeft ? null : waits}`;
  if (parts.set === true) return setFrame({ item, id, head, more, label: typeof title === "string" ? title : itemWordOf(item, viewer), form: parts.ways, under, told, reasons, waits,
    opening: [...(lone === null ? [] : [words(lone)]), ...about.filter((x) => x !== picture)], found: [picture, ...found].filter((x) => x !== null), kept: [found.length === 0 && picture === null ? null : CALM_WORDS.today, waits === null ? null : CALM_WORDS.up, told === null ? null : CALM_WORDS.past] });
  return frame(title, left, right, typeof title === "string" ? title : itemWordOf(item, viewer), [found.length === 0 || does ? null : CALM_WORDS.today, waits === null ? null : CALM_WORDS.up, told === null ? null : CALM_WORDS.past], does);
}

/** How sure pi is of what it suggests, as it said it. */
const SURE_WORDS = Object.freeze({ sure: "pi is sure of it.", likely: "pi calls it likely.", unsure: "pi is unsure." });
/** Words as one sentence, its first letter large (a project's own name keeps its) and a full stop at its end; markup is left as it is, with a stop after it. */
const sentence = (said) => (typeof said === "string" ? `${/^[a-z0-9-]+'s council\b/.test(said) ? said.charAt(0) : said.charAt(0).toUpperCase()}${said.slice(1).replace(/[.\s]+$/, "")}.` : html`${said}.`);
