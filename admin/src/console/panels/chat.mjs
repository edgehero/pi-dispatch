/**
 * The fleet chat's page (issue #1191, the FleetChat, FleetChatConfirm and FleetChatStates cards): `/chat`, or
 * `/chat?conv=<id>` for one of the person's conversations. Operators only (`PAGES.chat.auth`).
 *
 *   p-chat-list      the person's conversations, newest first, and a new one;
 *   p-chat           the conversation: its messages as kept, the box, Stop, and the fleet chat's state where it does
 *                    not run; the browser bundle (`chat-client.mjs`) takes it over from its seed and streams answers;
 *   p-chat-about     this conversation: whether its writes wait for the person and since when, what it did alone;
 *   p-chat-resident  the fleet chat as a resident: its state, its resident page, its models and its day hold.
 *
 * A message is drawn from `chat-parts.mjs`'s values, as the bundle draws one, and every string as text: the fleet chat's
 * own words in the safe markdown subset (issue #1292, `chat-markdown.mjs`'s tree, escaped by the console's `html` tag),
 * the person's words, a thought and a note as plain text.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { CHAT_ANSWER_DECISIONS, CHAT_ANSWER_KINDS, CHAT_ANSWER_LINE, CHAT_ANSWER_WHY, CHAT_ASKED_LINE, CHAT_ASK_CLOSED_WORDS, CHAT_ASK_ROLES_QUESTION, CHAT_CONFIRMED_WORDS, CHAT_FILLED_WORDS, CHAT_FILL_FOOT, CHAT_FILL_LABEL, CHAT_FILL_TITLE, fillLine, fillLinkOf, CHAT_OUTSIDE_LABEL, CHAT_READ_ONLY_CARD, CHAT_UNDONE_WORDS, answerAskedBy, answerChoiceWords, answerSentWords, askStates, cardKey, chatStateLine, confirmedKeys, messageView, proposalLine } from "../chat-parts.mjs";
import { consolePath, parseChatMarkdown } from "../chat-markdown.mjs";
import { scrubDeep } from "../../chat-scrub.mjs";
import { clockHtml, timeHtml } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";

/** The states the page draws for the fleet chat (docs/fleet-chat.md's table), `fleetChatState`'s words. */
export const CHAT_PAGE_STATES = Object.freeze(["running", "none", "unknown", "paused", "stopped", "fleet-paused", "spent", "refused", "no-valkey", "no-login", "login-expired", "waiting"]);
export const CHAT_NO_VALKEY_WORDS = "This console has no Valkey client, so the fleet chat cannot be reached.";
export const CHAT_EMPTY_WORDS = "No conversations yet. Ask the fleet chat anything about the fleet: why a run parked, what spent the most today, or to pause a resident.";
export const CHAT_CLEAN_WORDS = "No text from outside has entered this conversation, so the fleet chat may make a change an agent may make alone, and says so when it does.";
export const CHAT_WAITS_WORDS = "Text from outside entered this conversation, so every change in it waits for your confirm.";
export const CHAT_UNREAD_WORDS = "This conversation could not be read just now. Reload to try again; a message sent before then could start a new one, so the box waits.";
export const CHAT_MISSING_WORDS = "No conversation of yours has that id, so this is a new one.";

const viewOf = (view) => view?.data?.fleetChat ?? null;
const convHref = (id) => `/chat?conv=${encodeURIComponent(id)}`;

/** A tool row's tone by its state, the card's (`fc-tool tone-...`). */
const TOOL_TONES = Object.freeze({ running: "running", done: "ok", waiting: "attention", failed: "attention" });

/** Issue #1292: each element's class, as `chat-markdown-dom.mjs` sets it. */
const MD_CLASS = Object.freeze({ ul: "fc-ul", ol: "fc-ol", code: "code", pre: "fc-pre", a: "link" });

/**
 * Text with its line breaks kept, as the bundle keeps them (issue #1292): `html` makes every interpolated newline a
 * space, so each break is written as the template's own.
 */
const lines = (s) => String(s ?? "").split("\n").map((l, i) => (i ? html`\n${l}` : html`${l}`));

/** One inline node of an answer, as `chat-markdown-dom.mjs` draws it; any other node, and a link off the console, as text. */
function inlineHtml(n) {
  if (n?.type === "code") return html`<code class="${MD_CLASS.code}">${String(n.text ?? "")}</code>`;
  if (n?.type === "b") return html`<b>${(n.children ?? []).map(inlineHtml)}</b>`;
  if (n?.type === "a" && consolePath(n.href)) return html`<a class="${MD_CLASS.a}" href="${n.href}">${(n.children ?? []).map(inlineHtml)}</a>`;
  const words = (x) => (typeof x?.text === "string" ? x.text : (Array.isArray(x?.children) ? x.children : []).map(words).join(""));
  return html`${lines(words(n))}`;
}

/**
 * The fleet chat's words as the page draws them (issue #1292): `parseChatMarkdown`'s blocks, the same elements and
 * classes the bundle makes, every string escaped.
 */
export function answerHtml(text) {
  return parseChatMarkdown(text).map((b) => {
    if (b.type === "pre") return html`<pre class="${MD_CLASS.pre}">${lines(b.text)}</pre>`;
    if (b.type === "ul" || b.type === "ol") {
      const items = b.items.map((item) => html`<li>${item.map(inlineHtml)}</li>`);
      return b.type === "ul" ? html`<ul class="${MD_CLASS.ul}">${items}</ul>` : html`<ol class="${MD_CLASS.ol}"${b.start > 1 ? html` start="${String(b.start)}"` : null}>${items}</ol>`;
    }
    return html`<p>${b.children.map(inlineHtml)}</p>`;
  });
}

/** One kept message, as the bundle draws one (`chat-client.mjs` `messageNode`), in the card's classes. */
export function messageHtml(message, conv, { confirmed = new Set(), canConfirm = true, asks = new Map() } = {}) {
  const view = messageView(message);
  if (view === null) return null;
  if (view.role === "user") return html`<article class="fc-msg fc-msg--me">${view.parts.filter((p) => p.kind === "text").map((p) => html`<div class="fc-bubble fc-said">${lines(p.text)}</div>`)}</article>`;
  const parts = view.parts.map((part) => {
    if (part.kind === "text") return html`<div class="fc-text fc-said">${answerHtml(part.text)}</div>`;
    if (part.kind === "reasoning") return html`<details class="fc-think"><summary>Thought</summary><div class="fc-said">${lines(part.text)}</div></details>`;
    if (part.kind === "note") return html`<p class="fc-note">${part.text}</p>`;
    // Issue #1292: text from outside in the tool's answer is a mark on its row, never a box of its own.
    const row = html`<div class="fc-tool tone-${TOOL_TONES[part.state]}"><span class="fc-tool__w">${part.words}</span><span class="code">${part.name}</span><span>${part.state}</span>${part.outside ? html`<span class="fc-tool__out">${CHAT_OUTSIDE_LABEL}</span>` : null}</div>`;
    const error = part.error ? html`<p class="fc-note">${part.error}</p>` : null;
    const only = part.personOnly ? html`<p class="fc-note">${part.personOnly.sentence}</p>` : null;
    const key = cardKey(view.id, part);
    const done = part.done ? doneHtml(part.done, key, { undone: confirmed.has(key), canConfirm, asked: answerAskedBy(conv, part.id) }) : null;
    const card = part.proposal?.answer ? answerCardHtml(part.proposal, conv, part.id, key, { confirmed: confirmed.has(key), canConfirm }) : part.proposal ? proposalCardHtml(part.proposal, conv, key, { confirmed: confirmed.has(key), canConfirm, call: part.id }) : part.ask || part.askRoles ? askCardHtml(part, asks.get(part.id) ?? { state: "closed" }, { canConfirm }) : null;
    return html`${row}${error}${only}${done}${card}`;
  });
  return html`<article class="fc-msg">${parts}</article>`;
}

/**
 * A write the fleet chat made alone: its action, or (issue #1242, the WorkAssistant card) what it did in the console's words with an
 * Undo, which opens the console's own preview in the person's session, with no fleet chat mark: taking it back is theirs.
 */
export function doneHtml(done, key, { undone = false, canConfirm = true, asked = null } = {}) {
  if (!done.said) return html`<p class="fc-note">Done: ${done.action}</p>`;
  const said = html`<p class="fc-note"><b>Done.</b> ${done.said.join("; ")}</p>`;
  if (done.undo === null || ((!canConfirm || asked === null) && !undone)) return said;
  return html`${said}<div class="fc-card__a" data-chat-ask data-chat-undo-of="${key}"${asked === null ? null : html` data-asked-by="${asked}"`}>${undone ? html`<span class="fc-card__s" data-chat-confirmed>${CHAT_UNDONE_WORDS}</span>` : html`<button type="button" class="btn btn--sm" data-chat-undo>Undo</button>${done.undo.note ? html`<span class="fc-card__s">${done.undo.note}</span>` : null}`}</div>`;
}

/** A card's rows (issue #1242): what it adds, from when, what is never in it, and where it is written. */
export const cardRowsHtml = (card) => html`<p class="fc-card__h">${card.title}</p><dl class="wf-props">${card.rows.map(([k, v]) => html`<div><dt>${k}</dt><dd class="fc-said">${lines(v)}</dd></div>`)}</dl>`;

/**
 * A proposal's card (FleetChatConfirm): what it does, why it waits, and Review, which opens the console's preview. A new automation's
 * (issue #1359, the owner's decision 2) opens New automation's form filled with its fields instead (`proposal.fill`), and writes nothing.
 */
export function proposalCardHtml(proposal, conv, key, { confirmed = false, canConfirm = true, call = null } = {}) {
  // Confirmed (its note is in the conversation): said, with no Review. On a console that takes no changes: said why.
  const fill = typeof proposal.fill === "string" ? proposal.fill : null;
  const button = fill === null ? html`<button type="button" class="btn btn--confirm btn--sm" data-chat-review>Review and confirm</button>` : html`<a class="btn btn--sm" href="${fillLinkOf(fill, conv, call)}" data-chat-fill>${CHAT_FILL_LABEL}</a>`;
  const foot = fill === null ? proposal.card?.foot ?? null : CHAT_FILL_FOOT;
  const actions = confirmed || !canConfirm ? null : html`<div class="fc-card__a">${button}${foot ? html`<span class="fc-card__s">${foot}</span>` : null}</div>`;
  const said = confirmed ? html`<p class="fc-card__s" data-chat-confirmed>${fill === null ? CHAT_CONFIRMED_WORDS : CHAT_FILLED_WORDS}</p>` : !canConfirm ? html`<p class="fc-card__s" data-chat-confirmed>${CHAT_READ_ONLY_CARD}</p>` : html`<p class="fc-card__s" data-chat-confirmed hidden></p>`;
  // Issue #1310: a card bound to its very body (a goal's) asks with its call, as an answer card does.
  const asked = conv ? (proposal.bound === true ? answerAskedBy(conv, call) : `chat=${conv}`) : null;
  return html`<div class="fc-card" data-chat-ask data-chat-key="${key}"${asked ? html` data-asked-by="${asked}"` : null}><p class="fc-appr__h">${CHAT_ASKED_LINE}</p>${proposal.card ? cardRowsHtml(proposal.card) : fill !== null ? html`<p class="fc-card__h"><span><b>${CHAT_FILL_TITLE}</b> ${fillLine(proposal.body?.trigger)}</span></p>` : html`<p class="fc-card__h"><span><b>${proposal.action}</b> ${proposalLine(proposal.body)}</span></p>`}${proposal.why ? html`<p class="fc-card__s">${proposal.why}</p>` : null}${actions}${said}</div>`;
}

/**
 * Issue #1292 (the owner's decision, 2026-12-07): an answer card. What it answers, the answer whole from the body the
 * card binds (a choice with its label, a decision, the text with its line breaks), the fleet chat's reason, and Review,
 * which opens the console's preview of that body with the card's ask (`chat=<conv>&card=<call>`). The bundle
 * (`chat-client.mjs` `answerCardNode`) draws the same.
 */
export function answerCardHtml(proposal, conv, call, key, { confirmed = false, canConfirm = true } = {}) {
  const a = proposal.answer;
  const asked = answerAskedBy(conv, call);
  const name = a.resident ?? a.run ?? "";
  const what = html`<span>${CHAT_ANSWER_KINDS[a.kind]} ${a.page ? html`<a class="link code" href="${a.page}">${name}</a>` : html`<span class="code">${name}</span>`}${a.item ? ` on ${a.item}` : null}${a.cue ? `: ${a.cue}` : null}</span>`;
  const said = html`<div class="fc-msg" data-chat-answer-said>${a.choice ? html`<p class="fc-card__h">${answerChoiceWords(a.choice)}</p>` : null}${a.decision ? html`<p class="fc-card__h">${CHAT_ANSWER_DECISIONS[a.decision]}</p>` : null}${a.todo ? html`<p class="fc-card__h">${a.todo.says}</p>${a.todo.facts.map((f) => html`<p class="fc-said">${f}</p>`)}` : null}${a.text ? html`<blockquote class="fc-answer fc-said">${lines(a.text)}</blockquote>` : null}</div>`;
  const why = a.why ? html`<p class="fc-card__s"><b>${CHAT_ANSWER_WHY}</b> ${a.why}</p>` : null;
  const open = !confirmed && canConfirm && asked !== null;
  const actions = open ? html`<div class="fc-card__a"><button type="button" class="btn btn--confirm btn--sm" data-chat-review>Review and confirm</button></div>` : null;
  const done = open ? html`<p class="fc-card__s" data-chat-confirmed hidden></p>` : html`<p class="fc-card__s" data-chat-confirmed>${confirmed ? answerSentWords(a) : CHAT_READ_ONLY_CARD}</p>`;
  return html`<div class="fc-card" data-chat-ask data-chat-answer data-chat-key="${key}"${asked ? html` data-asked-by="${asked}"` : null}><p class="fc-appr__h">${CHAT_ANSWER_LINE}</p><p class="fc-card__h">${what}</p>${said}${why}${actions}${done}</div>`;
}

/**
 * Issue #1235: a form card (the design's ask_choice and ask_roles): the question and a button for each answer, or a choice
 * of model for each role and Send; once answered, what the person picked, and on a roles card a button per role that opens
 * the console's own role edit preview in the person's session (they picked each model from the console's own options, so
 * it carries no fleet chat mark). The bundle (`chat-client.mjs`) draws the same and answers it.
 */
export function askCardHtml(part, state, { canConfirm = true } = {}) {
  const open = state.state === "open";
  const head = part.ask ? html`<p class="fc-card__h">${part.ask.question}</p>` : html`<p class="fc-card__h">${CHAT_ASK_ROLES_QUESTION}</p>${part.askRoles.why ? html`<p class="fc-card__s">${part.askRoles.why}</p>` : null}`;
  let body;
  if (open && part.ask) {
    const choice = (c) => html`<button type="button" class="btn btn--sm fc-ask__choice" data-chat-choice="${c.key}"${part.ask.multi ? html` aria-pressed="false"` : null}><span>${c.label}</span>${c.detail ? html`<span class="fc-ask__d">${c.detail}</span>` : null}</button>`;
    body = html`<div class="fc-ask__choices" role="group" aria-label="${part.ask.question}">${part.ask.choices.map(choice)}</div>${part.ask.multi ? html`<div class="fc-card__a"><button type="button" class="btn btn--confirm btn--sm" data-chat-ask-send>Send</button></div>` : null}`;
  } else if (open) {
    const role = (r) => html`<label class="fc-ask__role"><span class="code">${r.role}</span><select class="select" name="${r.role}">${r.options.map((o) => html`<option value="${o}"${o === r.suggested ? html` selected` : null}>${o}</option>`)}</select></label>`;
    body = html`<form class="fc-ask__roles" data-chat-roles>${part.askRoles.roles.map(role)}<div class="fc-card__a"><button type="submit" class="btn btn--confirm btn--sm">Send</button></div></form>`;
  } else if (state.state === "answered") {
    const maps = state.roles && canConfirm ? html`<div class="fc-card__a">${Object.entries(state.roles).map(([r, model]) => html`<button type="button" class="btn btn--sm" data-chat-map-role="${r}" data-chat-map-model="${model}">Map ${r} to ${model}</button>`)}</div>` : null;
    body = html`<p class="fc-card__s" data-chat-answered>You answered: ${state.answer}</p>${maps}`;
  } else body = html`<p class="fc-card__s" data-chat-answered>${CHAT_ASK_CLOSED_WORDS}</p>`;
  // `data-chat-ask` (no `data-asked-by`): a Map button's preview opens after this card, and its Confirm tells the card.
  return html`<div class="fc-card fc-ask" data-chat-ask data-chat-ask-card data-chat-key="ask:${part.id ?? ""}" data-chat-call="${part.id ?? ""}">${head}${body}</div>`;
}

export function chatList(view) {
  const chat = viewOf(view);
  const convs = Array.isArray(chat?.conversations) ? chat.conversations : [];
  const here = chat?.conversation?.id ?? null;
  const items = convs.map((c) => html`<a class="${c.id === here ? "fc-conv fc-conv--on" : "fc-conv"}" href="${convHref(c.id)}"${c.id === here ? html` aria-current="page"` : null}><span>${c.title || "A conversation"}</span>${Number.isFinite(c.at) ? html`<small>${timeHtml(c.at, view?.data?.now)}</small>` : null}</a>`);
  const list = html`<div class="fc-convs" data-chat-convs>${items}</div>`;
  return ui.card({ title: "Your conversations", body: html`<div class="fc-new">${ui.btn({ kind: ["ghost", "sm"], label: "New conversation", href: "/chat", icon: "plus" })}</div>${convs.length === 0 ? html`<p class="fc-note" data-chat-convs-empty>${CHAT_EMPTY_WORDS}</p>` : null}${list}` });
}

/** The fleet chat's state as a banner, where it does not run; null where it does. */
export function chatStateBanner(state) {
  if (state === null) return ui.banner({ status: "attention", icon: "info", title: "The fleet chat cannot be reached", body: CHAT_NO_VALKEY_WORDS });
  if (state.running) return null;
  const title = { none: "No fleet chat is declared", unknown: "Whether a fleet chat runs is not known", paused: "The fleet chat is paused", "fleet-paused": "Everything is paused", spent: "The fleet chat's day hold is spent", refused: "The fleet chat's start was refused", stopped: "The fleet chat is not running", "no-login": "No model login yet", "login-expired": "Login expired", waiting: "Waiting for the subscription's limit to reset" }[state.state] ?? "The fleet chat is not running";
  const sentence = typeof state.sentence === "string" ? `${state.sentence.charAt(0).toUpperCase()}${state.sentence.slice(1)}.` : null;
  // Issue #1218: a login to add or renew links to Setup, where a key or a subscription sign-in is made.
  const login = state.state === "no-login" || state.state === "login-expired";
  return ui.banner({ status: ["fleet-paused", "spent", "login-expired", "no-login"].includes(state.state) ? "attention" : "idle", icon: state.state === "fleet-paused" ? "pause" : "info", title, body: login ? html`${sentence} <a class="link" href="/setup">Open Setup</a>` : sentence });
}

export function chatConversation(view) {
  const chat = viewOf(view);
  const found = chat?.conversation && !chat.conversation.unread ? chat.conversation : null;
  const unreadConv = chat?.conversation?.unread === true;
  const conv = found;
  // What the browser is handed is scrubbed as the page's own text is, so both draw the same.
  const messages = scrubDeep(Array.isArray(conv?.messages) ? conv.messages : []);
  const state = chat?.state ?? null;
  const running = state?.running === true && !unreadConv;
  const canConfirm = view?.readOnly !== true;
  const confirmed = confirmedKeys(messages);
  const seed = encodeURIComponent(JSON.stringify({ conv: conv?.id ?? null, messages, running, canConfirm }));
  const banner = unreadConv ? ui.banner({ status: "attention", icon: "info", title: "This conversation could not be read", body: CHAT_UNREAD_WORDS }) : chat?.missing ? ui.banner({ status: "idle", icon: "info", title: "Not a conversation of yours", body: CHAT_MISSING_WORDS }) : chatStateBanner(state);
  const asks = askStates(messages);
  const log = messages.map((m) => messageHtml(m, conv?.id ?? null, { confirmed, canConfirm, asks })).filter(Boolean);
  const box = html`<form class="fc-compose" data-chat-form><div class="fc-compose__box"><label class="sr" for="fc-text">Message the fleet chat</label><textarea id="fc-text" class="textarea" name="text" rows="3" maxlength="16384" placeholder="Ask about the fleet, or ask it to pause a resident"${running ? null : html` disabled`}></textarea></div><div class="fc-card__a"><button type="button" class="btn btn--ghost btn--sm" data-chat-stop hidden>Stop</button><button type="submit" class="btn btn--primary btn--sm" data-chat-send${running ? null : html` disabled`}>Send</button></div><p class="fc-note">Enter sends; Shift and Enter make a new line. A message that looks like a key or a token is not sent.</p></form>`;
  return html`<div class="fc-chat" data-chat-seed="${seed}">${banner}<div class="fc-thread fc-log" data-chat-log aria-live="polite">${log}</div><p class="fc-note" data-chat-status role="status" hidden></p>${box}</div>`;
}

export function chatAbout(view) {
  const chat = viewOf(view);
  const conv = chat?.conversation && !chat.conversation.unread ? chat.conversation : null;
  if (chat?.conversation?.unread) return ui.card({ title: "This conversation", body: html`<p class="muted">${CHAT_UNREAD_WORDS}</p>` });
  if (conv === null) return ui.card({ title: "This conversation", body: html`<p class="muted">A new conversation. ${CHAT_CLEAN_WORDS}</p>` });
  const views = (conv.messages ?? []).map(messageView).filter(Boolean);
  const tools = views.flatMap((m) => m.parts.filter((p) => p.kind === "tool"));
  const alone = tools.filter((p) => p.done).map((p) => p.done.action);
  const waits = Number.isFinite(conv.outsideSince) ? html`<p data-chat-waits>${CHAT_WAITS_WORDS} Since ${clockHtml(conv.outsideSince, view?.data?.now)}.</p>` : html`<p data-chat-clean>${CHAT_CLEAN_WORDS}</p>`;
  return ui.card({ title: "This conversation", body: html`${waits}<p class="muted">${tools.length} tool ${tools.length === 1 ? "call" : "calls"}; ${alone.length === 0 ? "no change made alone" : html`made alone: ${alone.join(", ")}`}.</p>` });
}

export function chatResident(view) {
  const chat = viewOf(view);
  const state = chat?.state ?? null;
  if (state === null) return ui.card({ title: "Fleet chat", body: html`<p class="muted">${CHAT_NO_VALKEY_WORDS}</p>` });
  if (state.state === "none") return ui.card({ title: "Fleet chat", body: html`<p class="muted">No resident entry has <code>console: true</code>. See docs/fleet-chat.md to declare one.</p>` });
  // Issue #1292: the dock header's words (`chatStateLine`), so the page and the header say the state alike.
  const line = chatStateLine(state);
  const chip = ui.chip(line.word, { status: state.running ? "ok" : state.state === "fleet-paused" || state.state === "spent" ? "attention" : "idle" });
  const entry = state.entry ?? null;
  const models = Array.isArray(entry?.models) && entry.models.length > 0 ? html`<p>Model: <code>${entry.models[0]}</code>${entry.models.length > 1 ? html`, and ${entry.models.length - 1} more` : null}</p>` : null;
  const spend = line.money !== null ? html`<p>${line.money.charAt(0).toUpperCase()}${line.money.slice(1)}</p>` : entry?.dayHoldUsd ? html`<p>Day hold: $${entry.dayHoldUsd}</p>` : null;
  const who = typeof state.name === "string" && state.name !== "" ? html`, run as the resident <a href="${hrefOf("resident", { name: state.name })}">${state.name}</a>${entry?.worker ? html` on ${entry.worker}` : null}` : null;
  const said = state.running ? null : typeof state.sentence === "string" ? html`<p class="muted">${state.sentence.charAt(0).toUpperCase()}${state.sentence.slice(1)}.</p>` : null;
  return ui.card({ title: "Fleet chat", end: chip, body: html`<p>An AI SDK HarnessAgent with pi under it${who}.</p>${said}${models}${spend}` });
}

export const CHAT_PANELS = Object.freeze([
  ["p-chat-list", chatList],
  ["p-chat", chatConversation],
  ["p-chat-about", chatAbout],
  ["p-chat-resident", chatResident],
]);
