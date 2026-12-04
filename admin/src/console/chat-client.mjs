/**
 * The fleet chat in the browser (issue #1191, the FleetChat card): bundled by `.github/scripts/chat-assets.mjs` into
 * `chat-assets.generated.mjs`, served at `/static/chat.js`, and started by the console's own script on the chat page
 * (`window.piDispatchChat`). It is the AI SDK's own chat state, `AbstractChat`, over its `DefaultChatTransport`, which
 * reads the console's `POST /api/chat` answer (the AI SDK UI message stream, `INT-CONSOLE-CHAT-API`) part by part.
 *
 * What it sends is the console's, not the SDK's default: the new message's text and the conversation's id, never the
 * conversation (the console keeps it). Every string from a message reaches the page as text (`textContent`), never as
 * markup. A proposal's card opens the console's own preview through the console's script (`window.piDispatchAsk`), in
 * the person's session; the fleet chat never holds the ticket.
 */
// First: zod is told it may not compile, before the AI SDK builds a schema as it loads (`chat-zod.mjs`).
import "./chat-zod.mjs";
import { AbstractChat, DefaultChatTransport } from "ai";
import { CHAT_ASKED_LINE, CHAT_OUTSIDE_LABEL, messageView, proposalLine } from "./chat-parts.mjs";

/** The SDK's chat state, kept as plain arrays, which tells the page to draw again on every change. */
class PageState {
  constructor(onChange) {
    this.onChange = onChange;
    this.messages = [];
    this._status = "ready";
    this._error = undefined;
  }
  get status() {
    return this._status;
  }
  set status(value) {
    this._status = value;
    this.onChange();
  }
  get error() {
    return this._error;
  }
  set error(value) {
    this._error = value;
    this.onChange();
  }
  pushMessage(message) {
    this.messages = this.messages.concat([message]);
    this.onChange();
  }
  popMessage() {
    this.messages = this.messages.slice(0, -1);
    this.onChange();
  }
  replaceMessage(index, message) {
    const next = this.messages.slice();
    next[index] = message;
    this.messages = next;
    this.onChange();
  }
  snapshot(thing) {
    return structuredClone(thing);
  }
}

class ConsoleChat extends AbstractChat {
  constructor({ state, ...init }) {
    super({ ...init, state });
  }
}

function el(tag, cls, text) {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text !== undefined && text !== null) node.textContent = text;
  return node;
}

/** The words a refused message's answer carries: the console's JSON `error`, else the text as it came. */
export function refusalWords(error) {
  const raw = String(error?.message ?? error ?? "");
  try {
    const body = JSON.parse(raw);
    if (body && typeof body.error === "string") return body.error;
  } catch {
    // not the console's JSON: said as it came
  }
  return raw === "" ? "The message could not be sent." : raw;
}

const TOOL_TONES = { running: "running", done: "ok", waiting: "attention", failed: "attention" };

/** One message as DOM: the same classes and words `panels/chat.mjs` draws. */
export function messageNode(message, { conv, confirmed = new Set(), onConfirmed = () => {} }) {
  const view = messageView(message);
  if (view === null) return null;
  if (view.role === "user") {
    const mine = el("article", "fc-msg fc-msg--me");
    for (const part of view.parts) if (part.kind === "text") mine.append(el("div", "fc-bubble fc-said", part.text));
    return mine;
  }
  const node = el("article", "fc-msg");
  for (const part of view.parts) {
    if (part.kind === "text") node.append(el("div", "fc-text fc-said", part.text));
    else if (part.kind === "reasoning") {
      const fold = el("details", "fc-think");
      fold.append(el("summary", null, "Thought"), el("div", "fc-said", part.text));
      node.append(fold);
    } else if (part.kind === "note") node.append(el("p", "fc-note", part.text));
    else if (part.kind === "tool") {
      const row = el("div", `fc-tool tone-${TOOL_TONES[part.state]}`);
      row.append(el("span", "fc-tool__w", part.words), el("span", "code", part.name), el("span", null, part.state));
      node.append(row);
      if (part.outside) {
        const out = el("div", "fc-out");
        out.append(el("span", "fc-out__l", CHAT_OUTSIDE_LABEL));
        node.append(out);
      }
      if (part.error) node.append(el("p", "fc-note", part.error));
      if (part.personOnly) node.append(el("p", "fc-note", part.personOnly.sentence));
      if (part.done) node.append(el("p", "fc-note", `Done: ${part.done.action}`));
      if (part.proposal) node.append(cardNode(part.proposal, { conv, key: `${view.id}:${part.id ?? part.name}`, confirmed, onConfirmed }));
    }
  }
  return node;
}

/** A proposal's card: the action, why it waits, and the button that opens the console's own preview. */
function cardNode(proposal, { conv, key, confirmed, onConfirmed }) {
  const card = el("div", "fc-card");
  card.setAttribute("data-chat-ask", "");
  card.setAttribute("data-chat-key", key);
  if (conv) card.setAttribute("data-asked-by", `chat=${conv}`);
  const head = el("p", "fc-card__h");
  const what = el("span");
  what.append(el("b", null, proposal.action), document.createTextNode(` ${proposalLine(proposal.body)}`));
  head.append(what);
  card.append(el("p", "fc-appr__h", CHAT_ASKED_LINE), head);
  if (proposal.why) card.append(el("p", "fc-card__s", proposal.why));
  const actions = el("div", "fc-card__a");
  const review = el("button", "btn btn--confirm btn--sm", "Review and confirm");
  review.type = "button";
  review.setAttribute("data-chat-review", "");
  actions.append(review);
  const said = el("p", "fc-card__s");
  said.setAttribute("data-chat-confirmed", "");
  said.hidden = true;
  card.append(actions, said);
  const shown = () => {
    actions.hidden = true;
    said.hidden = false;
    said.textContent = "Confirmed in your session.";
  };
  if (confirmed.has(key)) shown();
  review.addEventListener("click", () => {
    if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(card, proposal.action, proposal.body);
  });
  // Told on this card, even where the log drew it again since: what was confirmed is kept by its key, and drawn so.
  card.addEventListener("pi-dispatch-confirmed", () => {
    if (confirmed.has(key)) return;
    confirmed.add(key);
    shown();
    if (conv) void postJson("/api/chat/note", { conv, text: `You confirmed ${proposal.action} ${proposalLine(proposal.body)}.` });
    onConfirmed(key);
  });
  return card;
}

function postJson(path, body) {
  return fetch(path, { method: "POST", headers: { "content-type": "application/json" }, credentials: "same-origin", body: JSON.stringify(body) }).catch(() => null);
}

/**
 * Starts the chat on the page: `panel` the conversation's panel (`#p-chat`), which holds the seed, the log, the status
 * line, the box and Stop; `list` the conversations' panel. Returns `{ chat }`.
 */
export function mountChat({ panel, list = null }) {
  const seedText = panel.getAttribute("data-chat-seed") ?? "";
  let seed = {};
  try {
    seed = JSON.parse(decodeURIComponent(seedText));
  } catch {
    seed = {};
  }
  const log = panel.querySelector("[data-chat-log]");
  const status = panel.querySelector("[data-chat-status]");
  const form = panel.querySelector("[data-chat-form]");
  const box = form?.querySelector("textarea");
  const send = form?.querySelector("[data-chat-send]");
  const stopBtn = panel.querySelector("[data-chat-stop]");
  let conv = typeof seed.conv === "string" && seed.conv !== "" ? seed.conv : null;
  let turn = null;
  // Whether the console took the message being sent (its first part named the turn); one it refused leaves the log.
  let taken = false;
  let sentText = "";
  let drawPending = false;
  // Each message's node, kept while the message reads the same (the SDK changes the one that streams in place), so a
  // card a person is confirming is not drawn away under them; and the cards confirmed, by message and tool call.
  let nodes = new Map();
  const confirmed = new Set();
  const say = (words) => {
    if (!status) return;
    status.textContent = words ?? "";
    status.hidden = !words;
  };
  const draw = (fresh = false) => {
    // A card confirmed elsewhere in the log: every message is drawn again, each card from what was confirmed.
    if (fresh) nodes = new Map();
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      const drawn = chat.messages.map((m, i) => {
        const key = typeof m?.id === "string" && m.id !== "" ? m.id : `#${i}`;
        const sig = JSON.stringify(m);
        const kept = nodes.get(key);
        if (kept && kept.sig === sig) return kept.node;
        const node = messageNode(m, { conv, confirmed, onConfirmed: () => draw(true) });
        nodes.set(key, { sig, node });
        return node;
      }).filter(Boolean);
      const same = drawn.length === log.children.length && drawn.every((n, i) => log.children[i] === n);
      if (!same) {
        // The console's one confirm slot, where a card's preview is open after its card: kept on the page, after the
        // same card drawn again, or after the log where that card is gone.
        const slot = document.getElementById("confirm-slot");
        const held = slot && log.contains(slot) ? slot : null;
        const after = held?.previousElementSibling?.getAttribute?.("data-chat-key") ?? null;
        log.replaceChildren(...drawn);
        if (held) {
          const card = after === null ? null : [...log.querySelectorAll("[data-chat-key]")].find((c) => c.getAttribute("data-chat-key") === after);
          (card ?? log).after(held);
        }
      }
      const busy = chat.status === "submitted" || chat.status === "streaming";
      if (stopBtn) stopBtn.hidden = !busy;
      if (send) send.disabled = busy || seed.running === false;
      if (chat.status === "error") say(refusalWords(chat.error));
      log.scrollTop = log.scrollHeight;
    });
  };
  const state = new PageState(() => draw());
  const transport = new DefaultChatTransport({
    api: "/api/chat",
    credentials: "same-origin",
    prepareSendMessagesRequest: ({ messages }) => {
      const last = messages[messages.length - 1];
      const text = (last?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n");
      return { body: { text, ...(conv ? { conv } : {}) } };
    },
  });
  const chat = new ConsoleChat({
    id: conv ?? "new",
    transport,
    state,
    onData: (part) => {
      if (part?.type === "data-turn" && part.data) {
        turn = typeof part.data.turn === "string" ? part.data.turn : null;
        taken = true;
        if (typeof part.data.conv === "string" && part.data.conv !== conv) {
          conv = part.data.conv;
          try {
            history.replaceState(history.state, "", `/chat?conv=${encodeURIComponent(conv)}`);
          } catch {
            // the address stays; the conversation goes on
          }
        }
        say(null);
      } else if (part?.type === "data-queued" && part.data) {
        const ahead = Number(part.data.ahead) || 0;
        say(ahead > 0 ? `Waiting behind ${ahead} ${ahead === 1 ? "message" : "messages"}.` : null);
      }
    },
    onFinish: () => {
      turn = null;
      if (list) void refreshList(list, () => conv);
    },
    onError: () => {
      turn = null;
      if (!taken && chat.lastMessage?.role === "user") {
        state.popMessage();
        if (box && box.value === "" && !/key or a token/.test(refusalWords(chat.error))) box.value = sentText;
      }
    },
  });
  chat.messages = Array.isArray(seed.messages) ? seed.messages : [];
  draw();
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = box?.value ?? "";
    if (text.trim() === "" || chat.status === "submitted" || chat.status === "streaming") return;
    box.value = "";
    sentText = text;
    taken = false;
    say(null);
    if (chat.status === "error") chat.clearError();
    void chat.sendMessage({ text });
  });
  box?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  stopBtn?.addEventListener("click", async () => {
    const was = turn;
    if (was) await postJson("/api/chat/stop", { turn: was });
    await chat.stop();
    say("Stopped.");
  });
  return { chat };
}

async function refreshList(list, convOf) {
  const target = list.querySelector("[data-chat-convs]");
  if (!target) return;
  let body = null;
  try {
    const res = await fetch("/api/chat/conversations", { credentials: "same-origin" });
    body = res.ok ? await res.json() : null;
  } catch {
    body = null;
  }
  if (!Array.isArray(body?.conversations)) return;
  const current = convOf();
  const items = body.conversations.map((c) => {
    const a = el("a", c.id === current ? "fc-conv fc-conv--on" : "fc-conv");
    a.append(el("span", null, c.title || "A conversation"));
    a.href = `/chat?conv=${encodeURIComponent(c.id)}`;
    if (c.id === current) a.setAttribute("aria-current", "page");
    return a;
  });
  target.replaceChildren(...items);
}

if (typeof window !== "undefined") window.piDispatchChat = mountChat;
