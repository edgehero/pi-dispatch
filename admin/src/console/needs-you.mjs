/**
 * The Needs you item (issue #1356, the WorkNeedsYou card): one thing that needs a person, drawn the same way wherever it
 * is shown, in three sizes: a row of a card (Home's Needs you, `row`), a card in a lane (the Tasks board, `card`, #1357) and
 * in full (its task, `full`, #1357). The panel that lists them builds each item's facts (`panels/overview.mjs`, where
 * the snapshot's helpers live); this module only orders them, draws them and holds their words, so Home, the board and a
 * task cannot drift apart.
 *
 * An item is `{ kind, ref, refTitle, refHref, refOut, project, prio, at, since, title, lead, quote, by, unread, why, todo,
 * suggest, blocks, more, checked, answer, acts, after, readOnly }`: `kind` one of `NEED_KINDS`' keys; `at` the epoch ms
 * it began waiting (null when not known, which sorts it last), `since` the verb its hover time takes where the kind's own
 * does not fit; `prio` the request's priority word (#1238) or null; `lead` the text it says first, `quote` whether that
 * text is the agent's own (drawn quoted, with `by` under it); `unread` a sentence where the agent's words could not be
 * read; `more` the request's own fields an operator reads folded (`{ summary?, details?, links?, effects?, change? }`),
 * `checked` pi-dispatch's own facts beside them (`[[term, value]]`); `answer` the answer row (`kit.needAnswerForms`'
 * arguments) and `acts` any other controls, already drawn; `readOnly` that this console takes no answer. A card in a lane
 * (issue #1357) is narrower, so it has short forms of its own: `suggestShort` and `blocksShort` without their reasons,
 * `unsuggested` that pi was asked for a suggestion and gave none, `answerHref` where its one Answer leads, `titleHref`
 * the task its title opens and `meta` the numbers under it. `detail` is a smaller line under what it says first, in a lane
 * and in full.
 *
 * WHAT A ROLE SEES (REQ-CONSOLE-SECURITY (l), the design README's viewer rule). An operator reads a request's words, each
 * escaped as every value here is. A viewer, an agent's page and a log get an item's kind, project, reference, priority
 * and how long it has waited, and for what pi-dispatch raises itself its fixed words: never a request's text, title,
 * suggestion, blocks' reasons or choices. The panel builds a viewer's items without them; `needItemHtml` draws a
 * request a viewer reads with `NEED_VIEWER_TEXT` alone, whatever it is handed.
 */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { ageText } from "./panels/common.mjs";

/** How many items Home's Needs you draws; past it the panel says how many of how many, and All on Tasks. */
export const NEEDS_YOU_HOME_MAX = 5;

/**
 * Each kind: its mark (the WorkShell card's status marks: `ask` a question, `decide` a decision, `fix` a problem to fix),
 * its word, and whether its words are a request's (the agent's, an operator's to read) or pi-dispatch's own.
 */
export const NEED_KINDS = Object.freeze({
  question: Object.freeze({ mark: "ask", word: "Question", request: true, since: "Asked" }),
  approval: Object.freeze({ mark: "decide", word: "Approval", request: true, since: "Asked" }),
  "resident-question": Object.freeze({ mark: "ask", word: "Always on asks", request: true, since: "Asked" }),
  failed: Object.freeze({ mark: "fix", word: "Failed job", request: false, since: "Failed" }),
  doctor: Object.freeze({ mark: "fix", word: "Doctor failing", request: false, since: "Checked" }),
  "subscription-sign-in": Object.freeze({ mark: "fix", word: "Waits for you", request: false, since: "Waiting since" }),
  "subscription-used": Object.freeze({ mark: "fix", word: "Used up", request: false, since: "Waiting since" }),
  "wait-unclear": Object.freeze({ mark: "fix", word: "A wait check unread", request: false, since: "Waiting since" }),
  resident: Object.freeze({ mark: "fix", word: "Always on", request: false, since: "Stopped" }),
  // Issue #1357: what puts a task with an open pull request in Needs you, pi-dispatch's own words on the board's card.
  "merge-left": Object.freeze({ mark: "decide", word: "A merge left to you", request: false, since: "Left" }),
  "checks-failed": Object.freeze({ mark: "fix", word: "Checks failed", request: false, since: "Since" }),
  conflict: Object.freeze({ mark: "fix", word: "Does not merge", request: false, since: "Since" }),
  // And a task with none, whose last run could not start for how pi-dispatch is set up (`work-lanes.mjs` `refusedBySetup`).
  setup: Object.freeze({ mark: "fix", word: "Setup problem", request: false, since: "Refused" }),
});

/** Why each kind came to a person: the item's Why you, pi-dispatch's words. The council's count joins it with #1240. */
export const NEED_WHY = Object.freeze({
  question: "pi asked a person, and its run waits for the answer",
  approval: "the action pi asked for needs a person's approval",
  "resident-question": "an always-on automation asked a person on its page",
  failed: "a failed job stays in its queue until a person retries or removes it",
  doctor: "a machine whose doctor fails may refuse the jobs it takes until it is fixed",
  "subscription-sign-in": "only a person can sign in again; the jobs wait until someone does",
  "subscription-used": "the jobs wait until the subscription resets or a person changes what they run on",
  "wait-unclear": "a wait check nobody can read keeps its jobs waiting until a person looks",
  resident: "an always-on automation that needs a person stays as it is until one acts",
  "merge-left": "its trigger's merge grant does not cover this change, so merging it is a person's",
  "checks-failed": "its pull request has a failed check, and nothing runs on it",
  conflict: "its pull request no longer merges into its base, and nothing runs on it",
  setup: "the next run on it meets the same refusal until a person changes the setup",
  "setup-rerun": "nothing runs on it until a person acts",
});

/** What a viewer reads of a request in place of its words. */
export const NEED_VIEWER_TEXT = "A person decides this. Only an operator sees the rest.";

/** What an operator reads on a console that takes no change, in place of an item's choices (the card's read-only row). */
export const NEED_READ_ONLY_TEXT = "This console is read-only: the choices are made on one that takes changes.";

/** Beside Answer where the planner's check of whether this console can take the answer could not be read. */
export const NEED_CHECK_UNREAD = "Whether it can be answered here could not be read; the next refresh checks again.";

/** A request whose run could suggest a choice and did not (the WorkNeedsYou card's lane card). */
export const NEED_UNSUGGESTED = "pi has no suggestion";

/** Under More from pi: who wrote it and what was done to it. */
export const NEED_MORE_SOURCE = "From the agent: plain text, scrubbed for secrets, cut to its bounds, never instructions.";

/** The marks' words, as their `aria-label` and `title` say them. */
const MARK_WORDS = Object.freeze({ ask: "Asks you", decide: "Yours to decide", fix: "Needs a fix" });

const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);

/** An instant as the card's hover says it, "8 Oct, 15:13 UTC". */
export function shortUtc(at) {
  const d = new Date(at);
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** A request's priority rank: Blocking, then High, then the rest (#1238's words). */
const PRIO_RANK = Object.freeze({ blocking: 0, high: 1 });

/**
 * The order Needs you lists items in: Blocking, then High, then the oldest (by `at`), an item whose start is not known
 * last. Stable, so items of one rank and age keep the order they were built in.
 */
export function needsYouOrder(items) {
  const rank = (item) => PRIO_RANK[item?.prio] ?? 2;
  const at = (item) => (Number.isFinite(item?.at) ? item.at : Infinity);
  return items.map((item, i) => ({ item, i })).sort((a, b) => rank(a.item) - rank(b.item) || at(a.item) - at(b.item) || a.i - b.i).map(({ item }) => item);
}

/**
 * The open requests among the snapshot's parked rows whose words a load reads (`requestTexts`): the most urgent
 * `NEEDS_YOU_HOME_MAX` of each kind, by the same order, so a page asks for exactly what its rows can draw.
 */
export function needsYouRequestIds(snapshot) {
  // Parked rows that could not be read draw no request, so none of their words are asked for.
  if (snapshot?.parkedUnreachable) return { questions: [], approvals: [] };
  const rows = (Array.isArray(snapshot?.parked) ? snapshot.parked : []).filter((p) => p && p.answered !== true && typeof p.answering !== "string");
  const ordered = needsYouOrder(rows.map((p) => ({ p, prio: p.request?.priority ?? null, at: p.parkedAt })));
  const questions = ordered.filter(({ p }) => p.reason !== "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.question?.id ?? "")).slice(0, NEEDS_YOU_HOME_MAX).map(({ p }) => p.question.id);
  const approvals = ordered.filter(({ p }) => p.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.approval?.requestId ?? "")).slice(0, NEEDS_YOU_HOME_MAX).map(({ p }) => p.approval.requestId);
  return { questions: [...new Set(questions)], approvals: [...new Set(approvals)] };
}

/** An item's mark: its shape says the kind, its colour repeats it (the WorkShell card's marks). */
function markHtml(kind) {
  const mark = NEED_KINDS[kind]?.mark ?? "fix";
  const words = MARK_WORDS[mark];
  const inner = mark === "ask" ? "?" : mark === "decide" ? "!" : ui.icon("attention", { size: "sm" });
  return html`<span class="mk mk--${mark}" role="img" aria-label="${words}" title="${words}">${inner}</span>`;
}

/** Priority as a glyph and a word on a neutral ground; only Blocking and High show. */
function prioHtml(prio) {
  if (prio !== "blocking" && prio !== "high") return null;
  return html`<span class="ny__prio" title="Priority: ${prio}">${ui.icon("flag", { size: "sm" })}${prio === "blocking" ? "Blocking" : "High"}</span>`;
}

/** Its reference, a link where it has a page (`refHref`, leaving the console when `refOut`); a link refused is text. */
function refOf(item) {
  const ref = typeof item.ref === "string" && item.ref !== "" ? item.ref : "-";
  try {
    return ui.needRef({ ref, title: item.refTitle ?? null, href: typeof item.refHref === "string" ? item.refHref : null, out: item.refOut === true });
  } catch {
    return ui.needRef({ ref, title: item.refTitle ?? null });
  }
}

/**
 * How long it has waited, relative, and on hover what began it and when in UTC ("Asked 8 Oct, 15:13 UTC"). `data-ago`
 * keeps the script's local-time pass off it (`script.mjs` `localTimes`), which would write the reader's clock time over
 * the age; each live swap draws it anew.
 */
function whenHtml(at, now, since) {
  if (!Number.isFinite(at)) return null;
  const iso = new Date(at).toISOString();
  if (!(Number.isFinite(now) && now >= at)) return html`<time class="ny__when" datetime="${iso}">${shortUtc(at)}</time>`;
  return html`<time class="ny__when" datetime="${iso}" title="${since} ${shortUtc(at)}" data-ago>${ageText(now - at)} ago</time>`;
}

/** The item's top line: mark, project, reference, kind (not in a narrow card), priority, waited. */
function topHtml(item, now, { kind = true } = {}) {
  return html`<div class="ny__top">${markHtml(item.kind)}${item.project ? html`<span class="wf-ptag${Number.isSafeInteger(item.slot) ? ` wf-ptag--${item.slot}` : ""}">${item.project}</span>` : null}${refOf(item)}${kind ? html`<span class="ny__kind">${NEED_KINDS[item.kind]?.word ?? item.kind}</span>` : null}${prioHtml(item.prio)}${whenHtml(item.at, now, item.since ?? NEED_KINDS[item.kind]?.since ?? "Since")}</div>`;
}

/**
 * The text it says first: the agent's quoted, who asked under it; pi-dispatch's plain. Where the agent's words are not
 * there, who asked, and why where the read failed (`unread`); a request of an older runner, or one whose record is gone,
 * has no words to read.
 */
function leadHtml(item) {
  const by = item.by ? html`<span class="wf-pi wf-pi--sm">pi</span>${item.by}` : null;
  if (typeof item.lead !== "string" || item.lead === "") {
    if (!item.quote || (!item.by && !item.unread)) return null;
    return html`<p class="ny__s">${item.by ?? null}${item.by && item.unread ? ". " : null}${item.unread ?? null}</p>`;
  }
  if (item.quote) return html`<blockquote class="ny__q"><p>“${item.lead}”</p>${by ? html`<footer>${by}</footer>` : null}</blockquote>`;
  return html`<p class="ny__lead">${item.lead}</p>`;
}

/** Why you, then pi suggests or What to do, then Blocks: each only where it is known. */
function factsHtml(item) {
  const facts = [["Why you", item.why], ...(item.todo ? [["What to do", item.todo]] : item.suggest ? [["pi suggests", item.suggest]] : []), ...(item.blocks ? [["Blocks", item.blocks]] : [])];
  return html`<dl class="ny__f">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

/** A fold of the design's (`.wf-fold`), closed unless `open`. */
function foldHtml(title, body, { open = false, sub = null } = {}) {
  return html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b>${sub ? html`<span>${sub}</span>` : null}</summary><div class="wf-fold__b">${body}</div></details>`;
}

/**
 * In short and the request's own fields, each a fold of the accordion, then what pi-dispatch checked (`checked`); null
 * when the request carries none of its own, since a request of an older runner, or one whose words were not read, is
 * its ask and choices with nothing folded (the card's older-runner row).
 */
function moreParts(more, checked = null) {
  if (!more) return null;
  const own = Array.isArray(checked) && checked.length > 0 ? foldHtml("Checked by pi-dispatch", html`<dl class="ny__f">${checked.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`, { sub: "pi-dispatch" }) : null;
  const details = Array.isArray(more.details) ? more.details : [];
  const links = Array.isArray(more.links) ? more.links : [];
  const effects = Array.isArray(more.effects) ? more.effects : [];
  const acc = [
    ...details.map((d, i) => foldHtml(d.title, html`<p class="ny__body">${d.body}</p>`, { open: i === 0, sub: "the agent" })),
    ...(effects.length > 0 ? [foldHtml("What each choice does", html`<ul class="ny__list">${effects.map((e) => html`<li><b>${e.label}</b>: ${e.effect}</li>`)}</ul>`, { sub: "the agent" })] : []),
    ...(typeof more.change === "string" ? [foldHtml("What would change pi's mind", html`<p class="ny__body">If ${more.change}</p>`, { sub: "the agent" })] : []),
    ...(links.length > 0 ? [foldHtml("Links", html`<ul class="ny__list">${links.map((l) => html`<li>${linkOf(l)} <span class="ny__host">${hostOf(l.url)}</span></li>`)}</ul>`, { sub: `the agent · ${links.length}` })] : []),
    ...(own === null ? [] : [own]),
  ];
  const short = typeof more.summary === "string" && more.summary !== "" ? html`<p class="ny__short"><b>In short</b> ${more.summary}</p>` : null;
  if (short === null && acc.length === (own === null ? 0 : 1)) return null;
  const said = [short ? "In short" : null, details.length > 0 ? `${details.length} detail${details.length === 1 ? "" : "s"}` : null, links.length > 0 ? `${links.length} link${links.length === 1 ? "" : "s"}` : null].filter(Boolean);
  return { short, acc: acc.length > 0 ? html`<div class="ny__acc">${acc}</div>` : null, count: said.length > 0 ? said.join(", ") : null };
}

/** A link the agent gave, opened in a new tab and never fetched; its label alone where the kit will not draw its address. */
const linkOf = (l) => {
  try {
    return ui.outLink({ href: l.url, label: l.label });
  } catch {
    return html`<span>${l.label}</span>`;
  }
};

const hostOf = (url) => {
  try {
    return new URL(url).host;
  } catch {
    return "";
  }
};

/** More from pi, folded under a row: what the agent wrote beyond the ask. */
function moreHtml(item) {
  const parts = moreParts(item.more, item.checked);
  if (parts === null) return null;
  return html`<div class="ny__more">${foldHtml("More from pi", html`${parts.short}${parts.acc}<p class="ny__src">${NEED_MORE_SOURCE}</p>`, { sub: parts.count })}</div>`;
}

/** How many choices a card in a lane draws (the WorkBoard card: "at most two choices"); the rest are on its task. */
export const NEED_CARD_CHOICES = 2;

/**
 * One item, drawn at `size`: `row` (a card's rows, Home), `card` (a lane, the board) or `full` (its task). `viewer` draws
 * a request's item without its words or controls (`NEED_VIEWER_TEXT`), whatever the item holds. `solid` lets its
 * suggested answer be the one solid button the card it is in may have (the WorkNeedsYou card: on Home, the first item's;
 * on the board each lane card is a card of its own). `open` marks the card whose task is open beside the board. `top`
 * false leaves out an item's top line in full, where its page has said its project, reference, kind and wait already.
 */
export function needItemHtml(item, { size = "row", now = null, viewer = false, solid = false, open = false, top: head = true } = {}) {
  const request = NEED_KINDS[item.kind]?.request === true;
  const cardCls = `tk ny ny--card${open ? " tk--open" : ""}`;
  if (viewer && request) {
    // Its kind, project, reference, priority and wait, and nothing it says or offers: the card's viewer row has no
    // control, and its reference still leads to the item.
    const top = head || size !== "full" ? topHtml(item, now, { kind: size !== "card" }) : null;
    if (size === "full") return html`<div class="ny ny--full">${top}<p class="ny__s">${NEED_VIEWER_TEXT}</p></div>`;
    return size === "card" ? html`<article class="${cardCls}">${top}<p class="ny__s">${NEED_VIEWER_TEXT}</p></article>` : html`<li class="ny">${top}<p class="ny__s">${NEED_VIEWER_TEXT}</p></li>`;
  }
  const title = item.title ? html`<b class="ny__t">${size === "card" && typeof item.titleHref === "string" ? html`<a href="${item.titleHref}">${item.title}</a>` : item.title}</b>` : null;
  let answer = null;
  if (item.answer && !item.readOnly) {
    try {
      answer = ui.needAnswerForms({ ...item.answer, solid, ...(size === "card" ? { max: NEED_CARD_CHOICES } : {}) });
    } catch {
      answer = null;
    }
  }
  const after = item.readOnly ? null : item.after;
  // In full, an Answer that leads elsewhere is the one thing to press there, so it may be the solid one.
  const own = size === "full" && solid && !answer && !item.readOnly && typeof item.answerHref === "string" ? ui.btn({ href: item.answerHref, kind: ["sm", "answer"], icon: "comment", label: "Answer" }) : item.acts ?? null;
  const acts = answer || own || after ? html`<div class="ny__acts">${answer}${own}${after ? html`<span class="ny__after">${after}</span>` : null}</div>` : null;
  const ro = item.readOnly && request ? html`<p class="ny__s">${NEED_READ_ONLY_TEXT}</p>` : null;
  const detail = item.detail ? html`<p class="ny__s">${item.detail}</p>` : null;
  if (size === "card") {
    const suggest = item.todo ? null : item.suggestShort ?? item.suggest ? html`<p class="ny__s">pi suggests ${item.suggestShort ?? item.suggest}</p>` : item.unsuggested ? html`<p class="ny__s">${NEED_UNSUGGESTED}</p>` : null;
    const blocks = item.blocksShort ?? item.blocks ? html`<p class="ny__s">${ui.icon("chain", { size: "sm" })}Blocks ${item.blocksShort ?? item.blocks}</p>` : null;
    const parts = moreParts(item.more);
    const choices = answer ? (item.answer.approve ? 2 : 0) + (Array.isArray(item.answer.choices) ? item.answer.choices.length : 0) : 0;
    const left = choices - NEED_CARD_CHOICES;
    const more = parts?.count || left > 0 ? html`<p class="ny__s">${ui.icon("layers", { size: "sm" })}More on its task: ${[...(left > 0 ? [`${left} more ${left === 1 ? "choice" : "choices"}`] : []), ...(parts?.count ? [parts.count] : [])].join(", ")}</p>` : null;
    // What follows the buttons on Home is the row's: a lane card says only what stops its answer.
    const said = after === NEED_CHECK_UNREAD ? html`<span class="ny__after">${after}</span>` : null;
    const answerLink = !answer && !item.readOnly && typeof item.answerHref === "string" ? html`${ui.btn({ href: item.answerHref, kind: ["sm", "answer"], icon: "comment", label: "Answer" })}${typeof item.pageHref === "string" ? ui.btn({ href: item.pageHref, kind: ["sm"], icon: "chev-r", label: "Open its page" }) : null}` : null;
    const cardActs = answer || answerLink || item.acts ? html`<div class="ny__acts">${answer ?? answerLink ?? item.acts}${said}</div>` : null;
    const meta = item.meta ? html`<p class="tk__meta">${item.meta}</p>` : null;
    // `data-slot-here`: the card a choice's preview is for, marked while that stands above the lanes (`script.mjs` `openSlot`).
    return html`<article class="${cardCls}" data-slot-here>${topHtml(item, now, { kind: false })}${title}${leadHtml(item)}${detail}${suggest}${blocks}${more}${ro}${cardActs}${meta}</article>`;
  }
  if (size === "full") {
    const parts = moreParts(item.more, item.checked);
    // `data-slot-here`: beside the board a choice's preview opens right under the item, not under the panel's whole length.
    return html`<div class="ny ny--full" data-slot-here>${head ? topHtml(item, now) : null}${title}${leadHtml(item)}${detail}${parts?.short ?? null}${factsHtml(item)}${ro}${acts}${parts?.acc ?? null}</div>`;
  }
  return html`<li class="ny">${topHtml(item, now)}${title}${leadHtml(item)}${factsHtml(item)}${moreHtml(item)}${ro}${acts}</li>`;
}
