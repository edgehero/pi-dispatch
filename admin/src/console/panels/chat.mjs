/**
 * The Assistant's page (issue #1364, the WorkAssistantPage and WorkAssistantChanges cards): `/chat`, or `/chat?conv=<id>` for one of the
 * person's conversations. An operator talks to it here; a viewer reads its rules, and is shown no conversation, no state and no name of one.
 *
 *   p-wap-list    the person's conversations, newest first, and a new one;
 *   p-wap-chat    the conversation: its messages as kept, the box, Stop, and what stands in its way where it does not run; the browser
 *                 bundle (`chat-client.mjs`) takes it over from its seed and streams answers;
 *   p-wap-about   this conversation: what it cost, its tool calls, what it changed, and whether its changes wait for the person;
 *   p-wap-state   the Assistant as an always-on automation: its state, its model, its money and its settings;
 *   p-wap-on      switching it on, where no entry declares one;
 *   p-wac-marks, p-wap-never, p-wap-who, p-wac-all, p-wap-built   its rules, for every person who signs in.
 *
 * What a message looks like is `chat-view.mjs`'s, drawn here as HTML and in the browser as elements, every string as text.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { chatStateLine, askStates, messageSpent, messageView, settledCards, spentWords, waitingKeys } from "../chat-parts.mjs";
import { conversationTree, convTree } from "../chat-view.mjs";
import { treeHtml } from "../chat-tree-html.mjs";
import { chatDockHeadHtml } from "../chat-dock.mjs";
import { chatChanges, CHAT_MARKS } from "../../chat-changes.mjs";
import { scrubDeep } from "../../chat-scrub.mjs";
import { heldModelsView } from "../../held-models.mjs";
import { clockHtml } from "./common.mjs";
import { props, wfCard } from "./automation-page.mjs";
import { hrefOf } from "../addresses.mjs";

/** The states the page draws for the Assistant (docs/fleet-chat.md's table), `fleetChatState`'s words. */
export const CHAT_PAGE_STATES = Object.freeze(["running", "none", "unknown", "paused", "starting", "stopped", "fleet-paused", "spent", "refused", "no-valkey", "no-login", "login-expired", "waiting"]);
export const CHAT_NO_VALKEY_WORDS = "This console has no Valkey client, so the Assistant cannot be reached.";
export const CHAT_EMPTY_WORDS = "None yet. Ask why a task waits, what today cost, or say what you want done.";
export const CHAT_CLEAN_WORDS = "No words from outside are in this conversation, so what an agent may do alone it does at once, and says so.";
export const CHAT_WAITS_WORDS = "Words from outside are in this conversation, so nothing is made at once.";
export const CHAT_UNREAD_WORDS = "This conversation could not be read just now. Reload to try again; a message sent before then could start a new one, so the box waits.";
export const CHAT_MISSING_WORDS = "No conversation of yours has that id, so this is a new one.";

/** What it never does. Each is held by code: the runner's tools, the console's policy and the chat service's own refusals. */
export const CHAT_NEVER = Object.freeze([
  "Take a key or a token: a message that looks like one is held back.",
  "Confirm for you, or send an answer you did not confirm.",
  "Read a secret's value or a provider's key.",
  "Comment, push or merge on a forge.",
  "Approve a change to a protected file, or decide what a goal waits for.",
  "Sign in or out for you.",
  "Act while nobody has it open.",
]);
export const CHAT_WHO = Object.freeze([
  ["An operator", "talks to it and confirms what it proposes"],
  ["A viewer", "reads this page's rules, and no conversation"],
  ["Another agent", "is refused. It is no tool of theirs"],
  ["What it reads", "what you may read in the console, with keys taken out"],
]);
const LAYERS = Object.freeze([
  ["comment", "Your browser", "Draws the answer as it comes. Words from a model are always text, never markup."],
  ["shield", "The console", "Signs you in, keeps your conversations, and turns a change into its own preview and Confirm."],
  ["box", "An always-on automation", "On the console's own machine. It gets the console's tools and nothing else."],
  ["skill", "pi", "The same pi as every job, with its docs to read. No shell, and it writes no file."],
  ["fleet", "Its sandbox", "No secret in it, and no network but its model's."],
]);
/** What it is built with, exact: `console-chat-page.test.mjs` holds each to the package file that pins it. */
export const CHAT_PINS = Object.freeze([["pi", "1.12.0", "as in every job"], ["ai", "7.1.0"], ["@ai-sdk/harness", "1.0.202"], ["@ai-sdk/harness-pi", "1.0.205"]]);
/** The libraries looked at for it on 2 December 2026, and what became of each. */
const LIBRARIES = Object.freeze([
  ["AI SDK with its pi harness", "Used. It streams, and its tools can wait for a person"],
  ["pi's own client", "The way out if the harness stops being made"],
  ["pi's web parts", "Not used: behind pi, and no harness"],
  ["The AI SDK's React parts", "Not needed: the console has no React"],
]);
const MARK_LINES = Object.freeze([
  ["alone", "At once", "It does it, and says so", "“pause triage”. An agent may do this alone. It is in the audit log with your name and your message."],
  ["you", "You confirm", "It shows a card, and nothing happens until you confirm", "“resume labeler”. The console opens its own preview, in your session."],
  ["card", "You confirm its words", "It drafts an answer or a plan for you", "“answer api#131: per key”. What is sent is exactly what the card shows."],
  ["person", "Only you", "It says where, and links to it", "“add a list for Q1”. It does nothing itself."],
]);

const operatorOf = (view) => view?.role === "operator";
/** The chat as an operator's page read it; null for everyone else, whatever the page's data holds. */
const chatOf = (view) => (operatorOf(view) ? view?.data?.fleetChat ?? null : null);
const convOf = (chat) => (chat?.conversation && !chat.conversation.unread ? chat.conversation : null);
const pill = (mark, words) => html`<span class="wq-pill tone-${CHAT_MARKS[mark][0]}">${words}</span>`;

export function chatList(view) {
  if (!operatorOf(view)) return html``;
  const chat = chatOf(view);
  const convs = Array.isArray(chat?.conversations) ? chat.conversations : [];
  const here = convOf(chat)?.id ?? null;
  return wfCard({ title: "Conversations", body: html`${ui.btn({ kind: ["sm"], label: "New conversation", href: hrefOf("chat"), icon: "plus" })}${convs.length === 0 ? html`<p class="muted" data-chat-convs-empty>${CHAT_EMPTY_WORDS}</p>` : null}<ul class="as-convs" data-chat-convs>${convs.map((c) => html`<li>${treeHtml(convTree(c, { here, now: view?.data?.now }))}</li>`)}</ul><p class="muted">Yours only. The newest 50, kept for 90 days.</p>` });
}

export function chatConversation(view) {
  if (!operatorOf(view)) return html``;
  const chat = chatOf(view);
  const conv = convOf(chat);
  const unread = chat?.conversation?.unread === true;
  // What the browser is handed is scrubbed as the page's own text is, so both draw the same.
  const messages = scrubDeep(Array.isArray(conv?.messages) ? conv.messages : []);
  const state = chat?.state ?? { running: false, state: "no-valkey", sentence: CHAT_NO_VALKEY_WORDS };
  const running = state.running === true && !unread;
  const canConfirm = view?.readOnly !== true;
  const seed = encodeURIComponent(JSON.stringify({ conv: conv?.id ?? null, messages, running, canConfirm, ...(state.state === "starting" ? { starting: true } : {}) }));
  const said = unread ? ui.banner({ status: "attention", icon: "info", title: "This conversation could not be read", body: CHAT_UNREAD_WORDS }) : chat?.missing ? ui.banner({ status: "idle", icon: "info", title: "Not a conversation of yours", body: CHAT_MISSING_WORDS }) : null;
  const parts = conversationTree({ messages, state: unread ? { ...state, running: false } : state, unread, path: hrefOf("chat"), id: "as-text", ctx: { conv: conv?.id ?? null, person: view?.name ?? null, now: view?.data?.now, canConfirm, settled: settledCards(messages), asks: askStates(messages) } });
  return html`<div class="wf-card as-page"><div class="as-chat" data-chat-seed="${seed}">${chatDockHeadHtml({ state, page: true, modes: state.state !== "none" && state.state !== "no-valkey" })}${said}${treeHtml(parts)}</div></div>`;
}

export function chatAbout(view) {
  if (!operatorOf(view)) return html``;
  const chat = chatOf(view);
  const conv = convOf(chat);
  if (chat?.conversation?.unread) return wfCard({ title: "This conversation", body: html`<p class="muted">${CHAT_UNREAD_WORDS}</p>` });
  if (conv === null) return wfCard({ title: "This conversation", body: html`<p class="muted" data-chat-clean>A new conversation. ${CHAT_CLEAN_WORDS}</p>` });
  const messages = conv.messages ?? [];
  const tools = messages.map(messageView).filter(Boolean).flatMap((m) => m.parts.filter((p) => p.kind === "tool"));
  const alone = tools.filter((p) => p.done);
  const waits = waitingKeys(messages).length;
  const outside = Number.isFinite(conv.outsideSince);
  // Answers kept before each said its cost, or by an older job image, leave the total unknown or a floor: never a zero.
  const spent = conv.spent ? spentWords(conv.spent) : null;
  const counted = messages.some((m) => messageSpent(m) !== null);
  return wfCard({ title: "This conversation", body: html`${props([
    ["Spent", spent ?? (counted || messages.length > 0 ? "not known" : "nothing yet")],
    ["Tool calls", `${tools.length}${waits > 0 ? `, ${waits} ${waits === 1 ? "waits" : "wait"} for you` : ""}`],
    ["Changes", outside ? html`each waits for you, since ${clockHtml(conv.outsideSince, view?.data?.now)}` : "what an agent may do alone is made at once"],
    ["Made at once", alone.length === 0 ? "nothing" : [...new Set(alone.map((p) => p.words))].join(", ")],
  ])}${outside ? html`<p class="muted" data-chat-waits>${CHAT_WAITS_WORDS} A new conversation starts clean.</p>` : html`<p class="muted" data-chat-clean>${CHAT_CLEAN_WORDS}</p>`}` });
}

/** How the console's machine is signed in to its model (`signedInWith`), in words; no row where that is not known. */
const SIGNED_IN = Object.freeze({ subscription: "a subscription", key: "a key", local: "nothing: a model on your own server" });
export function chatResident(view) {
  if (!operatorOf(view)) return html``;
  const state = chatOf(view)?.state ?? null;
  if (state === null) return wfCard({ title: "The Assistant", body: html`<p class="muted">${CHAT_NO_VALKEY_WORDS}</p>` });
  const line = chatStateLine(state);
  const entry = state.entry ?? null;
  const models = Array.isArray(entry?.models) ? entry.models : [];
  const name = typeof state.name === "string" && state.name !== "" ? state.name : null;
  const rows = [
    ["State", html`${line?.word ?? "not known"}${entry?.worker ? `, on ${entry.worker}` : null}`],
    models.length > 0 ? ["Model", html`<span class="code">${models[0]}</span>${models.length > 1 ? html` and ${models.length - 1} more` : null}`] : null,
    Object.hasOwn(SIGNED_IN, chatOf(view)?.signedIn ?? "") ? ["Signed in with", SIGNED_IN[chatOf(view).signedIn]] : null,
    line?.money ? ["Money", line.money] : entry?.dayHoldUsd ? ["At most", `$${entry.dayHoldUsd} a day`] : null,
    name === null ? null : ["Runs as", html`<a class="link code" href="${hrefOf("resident", { name })}">${name}</a>`],
  ].filter(Boolean);
  return wfCard({ title: "The Assistant", body: html`${props(rows)}${name === null ? null : html`<div class="tk__acts">${ui.btn({ kind: ["sm"], label: "Its settings", href: hrefOf("resident-edit", { name }), icon: "config" })}</div>`}` });
}

/** Switching it on: the one form there is for it (`fleet-chat-declare`), here and on Setup. Drawn where no entry declares one. */
export function chatSwitchOn(view) {
  if (!operatorOf(view) || chatOf(view)?.state?.state !== "none") return html``;
  if (view?.readOnly === true) return wfCard({ title: "Switching it on", body: html`<p class="muted">This console takes no changes; switch the Assistant on from a console that does.</p>` });
  return wfCard({ title: "Switching it on", sub: "always on, and it spends only while you talk to it", body: fleetChatForm(heldModelsView({ inventory: view?.data?.setup?.providerKeys ?? null }).roles.cheap ?? []) });
}

/** The form that switches the Assistant on, with the models this machine is signed in to. */
export function fleetChatForm(models) {
  const options = models.length > 0 ? models.map((m) => html`<option value="${m}">${m}</option>`) : html`<option value="">No model to suggest: add a key first</option>`;
  return html`<form class="act wf-cardform" data-action="fleet-chat-declare" autocomplete="off"><fieldset data-config-controls disabled><div class="field"><label for="sw-model">The Assistant's model</label><select class="select" id="sw-model" name="models" data-type="list" aria-describedby="sw-model-hint">${options}</select><p class="field__hint" id="sw-model-hint">A model you hold; a cheap one answers well. It holds at most $2 a day.</p></div>${ui.btn({ label: "Switch on the Assistant", type: "submit", kind: "primary" })}</fieldset><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}

export function chatMarks() {
  return wfCard({ title: "What it does at once, and what waits", body: html`<ul class="wq-lines">${MARK_LINES.map(([mark, tag, title, text]) => html`<li>${pill(mark, tag)}<span><b>${title}</b><small>${text}</small></span></li>`)}</ul>${ui.banner({ status: "attention", icon: "shield", title: "Words from outside turn “at once” into “you confirm”", body: "Once it reads what a run, an issue or a kept file says, every change in that conversation waits for you. A new conversation starts clean.", sm: true })}` });
}
export const chatNever = () => wfCard({ title: "What it never does", body: html`<ul class="as-never">${CHAT_NEVER.map((t) => html`<li>${ui.icon("failed", { size: "sm" })}<span>${t}</span></li>`)}</ul>` });
export const chatWho = () => wfCard({ title: "Who may use it", body: props(CHAT_WHO) });

const fold = (title, sub, body) => html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b><span>${sub}</span></summary><div class="wf-fold__b">${body}</div></details>`;
export function chatEvery() {
  const groups = chatChanges();
  const n = groups.reduce((sum, g) => sum + g.items.length, 0);
  return wfCard({ title: "Every change it can bring", sub: `${n} changes`, body: html`${fold("Each with its mark", "read from the console's own rules", html`<div class="as-tgs">${groups.map((g) => html`<div class="as-tg"><h3 class="wf-h4">${g.group}</h3><ul>${g.items.map((i) => html`<li><span>${i.words}<small class="code">${i.tool}</small></span>${pill(i.mark, CHAT_MARKS[i.mark][1])}</li>`)}</ul></div>`)}</div>`)}` });
}
export const chatBuilt = () => wfCard({ title: "How it is built", body: html`<ol class="as-layers">${LAYERS.map(([glyph, title, text]) => html`<li>${ui.icon(glyph)}<div><b>${title}</b><p>${text}</p></div></li>`)}</ol>${fold("Pinned versions", "exact, checked by the tests", props(CHAT_PINS.map(([name, version, more]) => [name, more ? `${version}, ${more}` : version])))}${fold("Libraries checked", "2 Dec", props(LIBRARIES))}` });

export const CHAT_PANELS = Object.freeze([
  ["p-wap-list", chatList],
  ["p-wap-chat", chatConversation],
  ["p-wap-about", chatAbout],
  ["p-wap-state", chatResident],
  ["p-wap-on", chatSwitchOn],
  ["p-wac-marks", chatMarks],
  ["p-wap-never", chatNever],
  ["p-wap-who", chatWho],
  ["p-wac-all", chatEvery],
  ["p-wap-built", chatBuilt],
]);
