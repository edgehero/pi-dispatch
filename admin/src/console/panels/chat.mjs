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
 * A message is drawn from `chat-parts.mjs`'s values, as the bundle draws one, and every string as text.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { CHAT_ASKED_LINE, CHAT_OUTSIDE_LABEL, messageView, proposalLine } from "../chat-parts.mjs";
import { timeHtml, usdText } from "./common.mjs";

/** The states the page draws for the fleet chat (docs/fleet-chat.md's table), `fleetChatState`'s words. */
export const CHAT_PAGE_STATES = Object.freeze(["running", "none", "unknown", "paused", "stopped", "fleet-paused", "spent", "refused", "no-valkey"]);
export const CHAT_NO_VALKEY_WORDS = "This console has no Valkey client, so the fleet chat cannot be reached.";
export const CHAT_EMPTY_WORDS = "No conversations yet. Ask the fleet chat anything about the fleet: why a run parked, what spent the most today, or to pause a resident.";
export const CHAT_CLEAN_WORDS = "No text from outside has entered this conversation, so the fleet chat may make a change an agent may make alone, and says so when it does.";
export const CHAT_WAITS_WORDS = "Text from outside entered this conversation, so every change in it waits for your confirm.";

const viewOf = (view) => view?.data?.fleetChat ?? null;
const convHref = (id) => `/chat?conv=${encodeURIComponent(id)}`;

/** A tool row's tone by its state, the card's (`fc-tool tone-...`). */
const TOOL_TONES = Object.freeze({ running: "running", done: "ok", waiting: "attention", failed: "attention" });

/** One kept message, as the bundle draws one (`chat-client.mjs` `messageNode`), in the card's classes. */
export function messageHtml(message, conv) {
  const view = messageView(message);
  if (view === null) return null;
  if (view.role === "user") return html`<article class="fc-msg fc-msg--me">${view.parts.filter((p) => p.kind === "text").map((p) => html`<div class="fc-bubble fc-said">${p.text}</div>`)}</article>`;
  const parts = view.parts.map((part) => {
    if (part.kind === "text") return html`<div class="fc-text fc-said">${part.text}</div>`;
    if (part.kind === "reasoning") return html`<details class="fc-think"><summary>Thought</summary><div class="fc-said">${part.text}</div></details>`;
    if (part.kind === "note") return html`<p class="fc-note">${part.text}</p>`;
    const row = html`<div class="fc-tool tone-${TOOL_TONES[part.state]}"><span class="fc-tool__w">${part.words}</span><span class="code">${part.name}</span><span>${part.state}</span></div>`;
    const outside = part.outside ? html`<div class="fc-out"><span class="fc-out__l">${CHAT_OUTSIDE_LABEL}</span></div>` : null;
    const error = part.error ? html`<p class="fc-note">${part.error}</p>` : null;
    const only = part.personOnly ? html`<p class="fc-note">${part.personOnly.sentence}</p>` : null;
    const done = part.done ? html`<p class="fc-note">Done: ${part.done.action}</p>` : null;
    const card = part.proposal ? proposalCardHtml(part.proposal, conv, `${view.id}:${part.id ?? part.name}`) : null;
    return html`${row}${outside}${error}${only}${done}${card}`;
  });
  return html`<article class="fc-msg">${parts}</article>`;
}

/** A proposal's card (FleetChatConfirm): what it does, why it waits, and Review, which opens the console's preview. */
export function proposalCardHtml(proposal, conv, key) {
  return html`<div class="fc-card" data-chat-ask data-chat-key="${key}"${conv ? html` data-asked-by="chat=${conv}"` : null}><p class="fc-appr__h">${CHAT_ASKED_LINE}</p><p class="fc-card__h"><span><b>${proposal.action}</b> ${proposalLine(proposal.body)}</span></p>${proposal.why ? html`<p class="fc-card__s">${proposal.why}</p>` : null}<div class="fc-card__a"><button type="button" class="btn btn--confirm btn--sm" data-chat-review>Review and confirm</button></div><p class="fc-card__s" data-chat-confirmed hidden></p></div>`;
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
  const title = { none: "No fleet chat is declared", unknown: "Whether a fleet chat runs is not known", paused: "The fleet chat is paused", "fleet-paused": "The fleet is paused", spent: "The fleet chat's day hold is spent", refused: "The fleet chat's start was refused", stopped: "The fleet chat is not running" }[state.state] ?? "The fleet chat is not running";
  const sentence = typeof state.sentence === "string" ? `${state.sentence.charAt(0).toUpperCase()}${state.sentence.slice(1)}.` : null;
  return ui.banner({ status: state.state === "fleet-paused" || state.state === "spent" ? "attention" : "idle", icon: state.state === "fleet-paused" ? "pause" : "info", title, body: sentence });
}

export function chatConversation(view) {
  const chat = viewOf(view);
  const conv = chat?.conversation ?? null;
  const messages = Array.isArray(conv?.messages) ? conv.messages : [];
  const state = chat?.state ?? null;
  const running = state?.running === true;
  const seed = encodeURIComponent(JSON.stringify({ conv: conv?.id ?? null, messages, running }));
  const banner = chatStateBanner(state);
  const log = messages.map((m) => messageHtml(m, conv?.id ?? null)).filter(Boolean);
  const box = html`<form class="fc-compose" data-chat-form><div class="fc-compose__box"><label class="sr" for="fc-text">Message the fleet chat</label><textarea id="fc-text" class="textarea" name="text" rows="3" maxlength="16384" placeholder="Ask about the fleet, or ask it to pause a resident"${running ? null : html` disabled`}></textarea></div><div class="fc-card__a"><button type="button" class="btn btn--ghost btn--sm" data-chat-stop hidden>Stop</button><button type="submit" class="btn btn--primary btn--sm" data-chat-send${running ? null : html` disabled`}>Send</button></div><p class="fc-note">Enter sends; Shift and Enter make a new line. A message that looks like a key or a token is not sent.</p></form>`;
  return html`<div class="fc-chat" data-chat-seed="${seed}">${banner}<div class="fc-thread fc-log" data-chat-log aria-live="polite">${log}</div><p class="fc-note" data-chat-status role="status" hidden></p>${box}</div>`;
}

export function chatAbout(view) {
  const chat = viewOf(view);
  const conv = chat?.conversation ?? null;
  if (conv === null) return ui.card({ title: "This conversation", body: html`<p class="muted">A new conversation. ${CHAT_CLEAN_WORDS}</p>` });
  const views = (conv.messages ?? []).map(messageView).filter(Boolean);
  const tools = views.flatMap((m) => m.parts.filter((p) => p.kind === "tool"));
  const alone = tools.filter((p) => p.done).map((p) => p.done.action);
  const waits = Number.isFinite(conv.outsideSince) ? html`<p data-chat-waits>${CHAT_WAITS_WORDS} Since ${timeHtml(conv.outsideSince, view?.data?.now)}.</p>` : html`<p data-chat-clean>${CHAT_CLEAN_WORDS}</p>`;
  return ui.card({ title: "This conversation", body: html`${waits}<p class="muted">${tools.length} tool ${tools.length === 1 ? "call" : "calls"}; ${alone.length === 0 ? "no change made alone" : html`made alone: ${alone.join(", ")}`}.</p>` });
}

export function chatResident(view) {
  const chat = viewOf(view);
  const state = chat?.state ?? null;
  if (state === null) return ui.card({ title: "Fleet chat", body: html`<p class="muted">${CHAT_NO_VALKEY_WORDS}</p>` });
  if (state.state === "none") return ui.card({ title: "Fleet chat", body: html`<p class="muted">No resident entry has <code>console: true</code>. See docs/fleet-chat.md to declare one.</p>` });
  const chip = ui.chip(state.running ? "Running" : state.state, { status: state.running ? "ok" : state.state === "fleet-paused" || state.state === "spent" ? "attention" : "idle" });
  const entry = state.entry ?? null;
  const models = Array.isArray(entry?.models) && entry.models.length > 0 ? html`<p>Model: <code>${entry.models[0]}</code>${entry.models.length > 1 ? html`, and ${entry.models.length - 1} more` : null}</p>` : null;
  const spend = state.spend && Number.isSafeInteger(state.spend.todayMicros) ? html`<p>Today: ${usdText(state.spend.todayMicros)}${Number.isSafeInteger(state.spend.holdMicros) ? html` of its ${usdText(state.spend.holdMicros)} day hold` : null}</p>` : entry?.dayHoldUsd ? html`<p>Day hold: $${entry.dayHoldUsd}</p>` : null;
  return ui.card({ title: "Fleet chat", end: chip, body: html`<p>An AI SDK HarnessAgent with pi under it, run as the resident <a href="/fleet/resident?name=${encodeURIComponent(state.name)}">${state.name}</a>${entry?.worker ? html` on ${entry.worker}` : null}.</p>${models}${spend}` });
}

export const CHAT_PANELS = Object.freeze([
  ["p-chat-list", chatList],
  ["p-chat", chatConversation],
  ["p-chat-about", chatAbout],
  ["p-chat-resident", chatResident],
]);
