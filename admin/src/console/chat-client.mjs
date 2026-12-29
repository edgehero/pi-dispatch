/**
 * The Assistant in the browser (issues #1191 and #1364, the WorkAssistant card): bundled by `.github/scripts/chat-assets.mjs` into
 * `chat-assets.generated.mjs`, served at `/static/chat.js`, and started by the console's own script on the chat page
 * (`window.piDispatchChat`). It is the AI SDK's own chat state, `AbstractChat`, over its `DefaultChatTransport`, which
 * reads the console's `POST /api/chat` answer (the AI SDK UI message stream, `INT-CONSOLE-CHAT-API`) part by part.
 *
 * What it sends is the console's, not the SDK's default: the new message's text and the conversation's id, never the
 * conversation (the console keeps it). What it draws is `chat-view.mjs`'s, the structure the page itself draws, made into
 * elements by `chat-tree.mjs`: every string from a message is a text node, never markup. A proposal's card opens the
 * console's own preview through the console's script (`window.piDispatchAsk`), in the person's session; the Assistant never
 * holds the ticket.
 */
// First: zod is told it may not compile, before the AI SDK builds a schema as it loads (`chat-zod.mjs`).
import "./chat-zod.mjs";
import { AbstractChat, DefaultChatTransport } from "ai";
import { CHAT_LEFT_NOTE, CHAT_VIEWS_DRAWN, answerAskedBy, answerNoteText, askStates, confirmedKeys, messageView, proposalLine, settledCards, waitingWords, cardKey } from "./chat-parts.mjs";
import { h, treeNode } from "./chat-tree.mjs";
import { conversationTree, convsTree, messageTree, stateLineTree, todayTree } from "./chat-view.mjs";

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

/** One message as an element, as `chat-view.mjs` says it: what the console's page draws too. Null for one with nothing to draw. */
export function messageNode(message, ctx = {}, doc = document) {
  const tree = messageTree(message, ctx);
  return tree === null ? null : treeNode(tree, doc);
}

/**
 * The dock rail's count of cards still waiting (issue #1221), drawn again from an answer that says it: the same markup
 * the shell draws (`chat-dock.mjs` `dockWaitingHtml`), removed at zero, left as it is for an answer that says nothing.
 * On a page with no dock, or a console that takes no changes, there is no rail count to keep.
 */
export function setDockWaiting(n, doc = typeof document === "undefined" ? null : document) {
  if (!doc || !Number.isSafeInteger(n) || n < 0) return;
  const dock = doc.querySelector("[data-chat-dock]");
  if (!dock || dock.getAttribute("data-can-confirm") === "false") return;
  const rail = dock.querySelector(".fc-dockbar__rail");
  const button = rail?.querySelector("button");
  if (!rail || !button) return;
  rail.querySelector("[data-chat-waiting]")?.remove();
  if (n === 0) {
    button.removeAttribute("aria-describedby");
    return;
  }
  const wrap = doc.createElement("span");
  wrap.id = "fc-dock-waiting";
  wrap.className = "fc-dockbar__waiting";
  wrap.setAttribute("data-chat-waiting", "");
  const count = doc.createElement("span");
  count.className = "count tone-attention";
  const shown = doc.createElement("span");
  shown.setAttribute("aria-hidden", "true");
  shown.textContent = n.toLocaleString("en-US");
  const words = doc.createElement("span");
  words.className = "sr";
  words.textContent = waitingWords(n);
  count.append(shown, words);
  wrap.append(count);
  rail.append(wrap);
  button.setAttribute("aria-describedby", "fc-dock-waiting");
}

/** The state under the Assistant's name (issue #1292), drawn again from a state the bundle read; hidden for one it could not read, never the last one kept. */
export function setDockState(state, doc = typeof document === "undefined" ? null : document) {
  const target = doc?.querySelector("[data-chat-state]");
  target?.replaceWith(treeNode(stateLineTree(state, { money: target.getAttribute("data-chat-state") !== "word" }), doc));
  doc?.querySelector("[data-chat-today]")?.replaceWith(treeNode(todayTree(state), doc));
}

/**
 * The changes a conversation proposes, by their cards' keys: `{ proposal, done, call, name }`. A button reads what it asks for here,
 * from the messages the console kept, and never from the page's own elements.
 */
export function cardsOf(messages) {
  const cards = new Map();
  for (const m of Array.isArray(messages) ? messages : []) {
    const view = messageView(m);
    if (view === null || view.role === "user") continue;
    for (const part of view.parts) if (part.kind === "tool" && (part.proposal || part.done || part.ask || part.askRoles)) cards.set(part.ask || part.askRoles ? `ask:${part.id ?? ""}` : cardKey(view.id, part), part);
  }
  return cards;
}

/** What the conversation keeps of a confirmed change, for the Assistant's next answer: the action and which one, by its card's title. */
export function confirmedText(proposal) {
  const what = (typeof proposal.card?.title === "string" ? proposal.card.title : proposalLine(proposal.body)).slice(0, 160);
  return what === "" ? `You confirmed ${proposal.action}.` : `You confirmed ${proposal.action}: ${what}${/[.?!]$/.test(what) ? "" : "."}`;
}

export const CHAT_STILL_COMING = "An answer to your last message may still be coming; it appears here once it is kept.";
/** How often, and how long, a page that opened on an unanswered message looks for its answer. */
const RESUME_EVERY_MS = 5_000;
const RESUME_FOR_MS = 600_000;

/**
 * Starts the chat on the page: `panel` the conversation's element that holds the seed, the log, the status line, the
 * box and Stop; `list` the conversations' panel; `who` the person's name, as a message says it; `person` and `personHeader` what the console's own script sends with
 * each request (the page's person, so a request from a page drawn for another sign-in is refused, never acted on as
 * the new one); `onAuth` the console's own sign-in probe, asked when an answer says the session ended or changed.
 * Returns `{ chat }`.
 */
export function mountChat({ panel, list = null, person = null, personHeader = null, onAuth = () => {}, aboutOf = () => null, address = true, resume: resumeLook = true, onConv = () => {}, onAboutOff = () => {}, who = null }) {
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
  const canConfirm = seed.canConfirm !== false;
  const headers = typeof person === "string" && person !== "" && typeof personHeader === "string" && personHeader !== "" ? { [personHeader]: person } : {};
  // An answer that says the session ended or is another's: the console's own probe says so and offers sign-in.
  const ended = (status, body) => {
    if (status === 401 || (status === 409 && body && typeof body.ended === "string")) onAuth();
  };
  const request = async (path, init = {}) => {
    try {
      const res = await fetch(path, { credentials: "same-origin", ...init, headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...headers } });
      const body = await res.json().catch(() => null);
      ended(res.status, body);
      return { ok: res.ok, status: res.status, body };
    } catch {
      return { ok: false, status: 0, body: null };
    }
  };
  const post = (path, body) => request(path, { method: "POST", body: JSON.stringify(body) });
  let conv = typeof seed.conv === "string" && seed.conv !== "" ? seed.conv : null;
  let turn = null;
  // Whether the console took the message being sent (its first part named the turn); one it refused leaves the log.
  let taken = false;
  let sentText = "";
  // Stop pressed before the console named the turn: the turn is stopped the moment it is named.
  let stopAsked = false;
  // The relay's "waiting behind" line, said until the answer's first part.
  let queuedSaid = false;
  let resume = null;
  let drawPending = false;
  // Each message's node, kept while the message reads the same (the SDK changes the one that streams in place), so a
  // card a person is confirming is not drawn away under them; and the cards confirmed, by message and tool call, from
  // the conversation's notes and from this page.
  let nodes = new Map();
  const settled = settledCards(seed.messages);
  const say = (words, link = null) => {
    if (!status) return;
    status.textContent = words ?? "";
    if (words && link) status.append(" ", treeNode(h("a", { class: "btn btn--sm", href: link[1] }, link[0]), document));
    status.hidden = !words;
  };
  // The cards the console refused on this page, until a new one is asked for.
  const refused = new Set();
  // Issue #1328: the newest proposed views, each filled once by the console's own script with the card the console draws.
  const placed = new WeakSet();
  const placeViews = () => {
    if (typeof window.piDispatchProposedView !== "function") return;
    for (const place of [...log.querySelectorAll("[data-chat-view]")].slice(-CHAT_VIEWS_DRAWN)) {
      if (placed.has(place)) continue;
      placed.add(place);
      window.piDispatchProposedView(place);
    }
  };
  const draw = () => {
    if (drawPending) return;
    drawPending = true;
    requestAnimationFrame(() => {
      drawPending = false;
      // Issue #1235: a form card's state is the conversation's (`askStates`), so a message is drawn again when it changes.
      const asks = askStates(chat.messages);
      const askSig = JSON.stringify([...asks]);
      const busy = chat.status === "submitted" || chat.status === "streaming";
      const drawn = chat.messages.map((m, i) => {
        const key = typeof m?.id === "string" && m.id !== "" ? m.id : `#${i}`;
        const coming = busy && i === chat.messages.length - 1 && m?.role === "assistant";
        // A card's end is its own message's alone, so no other message is drawn again for it.
        const mine = (k) => k.startsWith(`${typeof m?.id === "string" ? m.id : ""}:`);
        const sig = `${JSON.stringify(m)}|${askSig}|${coming}|${JSON.stringify([[...settled].filter(([k]) => mine(k)), [...refused].filter(mine)])}`;
        const kept = nodes.get(key);
        if (kept && kept.sig === sig) return kept.node;
        const node = messageNode(m, { conv, person: who, now: Date.now(), settled, refused, canConfirm, asks, busy: coming });
        // The line under an answer stays open while the answer goes on, once the person opened it.
        if (kept?.node && node) [".as-did", ".as-think"].forEach((c) => { if (kept.node.querySelector(c)?.open) { const d = node.querySelector(c); if (d) d.open = true; } });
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
        const cardOf = (key) => (key === null ? null : [...log.querySelectorAll("[data-chat-key]")].find((c) => c.getAttribute("data-chat-key") === key) ?? null);
        // Only what changed is put in its place, so a card with the keyboard in it stays, and a screen reader is told of one message.
        const focused = log.contains(document.activeElement) ? document.activeElement : null;
        const focusKey = focused?.closest("[data-chat-key]")?.getAttribute("data-chat-key") ?? null;
        const focusMark = [...(focused?.attributes ?? [])].find((a) => /^data-chat-/.test(a.name))?.name ?? null;
        const keep = new Set(drawn);
        for (const old of [...log.children]) if (old !== held && !keep.has(old)) old.remove();
        drawn.forEach((node, i) => {
          if (log.children[i] !== node) log.insertBefore(node, log.children[i] ?? null);
        });
        if (held && !log.contains(held)) (cardOf(after) ?? log).after(held);
        // The keyboard was in what was drawn again: back to the same button, or to its card where that button is gone. The confirm slot was
        // taken out with its message and put back, which drops the focus of what is in it.
        if (focused?.isConnected && document.activeElement !== focused) focused.focus();
        else if (focused && !focused.isConnected) {
          const card = cardOf(focusKey);
          const to = (card && focusMark ? card.querySelector(`[${focusMark}]:not([disabled])`) : null) ?? card;
          if (to && to === card) card.tabIndex = -1;
          (to ?? box)?.focus();
        }
      }
      // Not while an answer comes: its message is drawn again with each word of it.
      if (!busy) placeViews();
      const last = chat.messages[chat.messages.length - 1];
      if (queuedSaid && last?.role === "assistant" && messageView(last)?.parts.length > 0) {
        queuedSaid = false;
        say(null);
      }
      // Stop stands where Send does while an answer comes; the keyboard stays in the box.
      log.setAttribute("aria-busy", String(busy));
      const onButton = document.activeElement === send || document.activeElement === stopBtn;
      if (stopBtn) stopBtn.hidden = !busy;
      if (send) {
        send.hidden = busy;
        send.disabled = busy || seed.running === false;
      }
      if (onButton && (document.activeElement === null || document.activeElement === document.body || document.activeElement.hidden)) box?.focus();
      for (const chip of panel.querySelectorAll("[data-chat-try]")) chip.disabled = busy;
      log.scrollTop = log.scrollHeight;
    });
  };
  const state = new PageState(() => draw());
  const transport = new DefaultChatTransport({
    api: "/api/chat",
    credentials: "same-origin",
    headers,
    prepareSendMessagesRequest: ({ messages }) => {
      const last = messages[messages.length - 1];
      const text = (last?.parts ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n");
      // The page the dock is docked on, where the person kept it as context: its own field, which the console says
      // first to the fleet chat and keeps beside the message, never in the text the person typed.
      const about = aboutOf();
      // Issue #1235: a form card's answer, which the console judges against the conversation and keeps as the message.
      const answer = last?.metadata?.answer ?? null;
      return { body: { text, ...(conv ? { conv } : {}), ...(about ? { about } : {}), ...(answer ? { answer } : {}) } };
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
          onConv(conv);
          if (address) try {
            history.replaceState(history.state, "", `/chat?conv=${encodeURIComponent(conv)}`);
          } catch {
            // the address stays; the conversation goes on
          }
        }
        say(null);
        if (stopAsked && turn) void stopNow();
      } else if (part?.type === "data-queued" && part.data) {
        const ahead = Number(part.data.ahead) || 0;
        queuedSaid = ahead > 0;
        say(ahead > 0 ? `Waiting behind ${ahead} ${ahead === 1 ? "message" : "messages"}.` : null);
      }
    },
    onFinish: () => {
      turn = null;
      if (queuedSaid) {
        queuedSaid = false;
        say(null);
      }
      if (list) void refreshList(list, () => conv, request);
      // Issue #1221: an answer may have brought a card, so the rail's count is read again; issue #1292: and the
      // header's state with it (an answer spends, and the chat may have paused itself on a confirm).
      void request("/api/chat/state").then((got) => {
        setDockWaiting(got?.body?.waiting);
        if (got?.ok && got.body?.state) setDockState(got.body.state);
      });
    },
    // The SDK calls this before it sets its own error, so the error is this argument's, never `chat.error`.
    onError: (error) => {
      turn = null;
      queuedSaid = false;
      const words = refusalWords(error);
      let body = null;
      try {
        body = JSON.parse(String(error?.message ?? ""));
      } catch {
        body = null;
      }
      // A message held back as a key: where a key belongs is one press away.
      say(words, body?.state === "held" ? ["Open Connections", "/settings/connections"] : null);
      if (body && typeof body.ended === "string") onAuth();
      if (!taken && chat.lastMessage?.role === "user") {
        state.popMessage();
        // A message held back as a key is never put back in the box.
        if (box && box.value === "" && body?.state !== "held") box.value = sentText;
      }
    },
  });
  // Issue #1235: a form card answered on this page: the person's message, its words the card's, sent as a typed one is.
  function answerAsk(answer, text) {
    if (chat.status === "submitted" || chat.status === "streaming" || seed.running === false) return;
    if (resume !== null) {
      clearTimeout(resume);
      resume = null;
    }
    sentText = "";
    taken = false;
    stopAsked = false;
    say(null);
    if (chat.status === "error") chat.clearError();
    void chat.sendMessage({ text, metadata: { answer, at: Date.now() } });
  }
  const stopNow = async () => {
    const was = turn;
    stopAsked = false;
    if (was) await post("/api/chat/stop", { turn: was });
    await chat.stop();
    say("Stopped.");
  };
  chat.messages = Array.isArray(seed.messages) ? seed.messages : [];
  draw();
  if (conv) onConv(conv);
  // A page opened on a message with no answer yet (reloaded while one streamed): its answer is looked for until kept.
  // A turn that ended without an answer leaves the console's note after it, so this is a turn still in flight.
  // Its container is starting: the page is drawn again once it answers, since the box waits for that.
  if (seed.starting === true) {
    resume = setTimeout(async function look() {
      const got = await request("/api/chat/state");
      if (got.ok && got.body?.state && got.body.state.state !== "starting") return location.reload();
      resume = setTimeout(look, RESUME_EVERY_MS);
    }, RESUME_EVERY_MS);
  }
  const lastSeed = chat.messages[chat.messages.length - 1];
  if (resumeLook && conv && lastSeed?.role === "user") {
    say(CHAT_STILL_COMING);
    const until = Date.now() + RESUME_FOR_MS;
    const look = async () => {
      resume = null;
      if (Date.now() > until || chat.status === "submitted" || chat.status === "streaming") return;
      const got = await request(`/api/chat/conversation?id=${encodeURIComponent(conv)}`);
      const messages = got.body?.conversation?.messages;
      if (Array.isArray(messages) && messages.length > chat.messages.length && chat.status !== "submitted" && chat.status !== "streaming") {
        for (const [key, how] of settledCards(messages)) settled.set(key, how);
        chat.messages = messages;
        say(null);
        draw();
        return;
      }
      resume = setTimeout(look, RESUME_EVERY_MS);
    };
    resume = setTimeout(look, RESUME_EVERY_MS);
  }
  const busyNow = () => chat.status === "submitted" || chat.status === "streaming";
  const sayIt = (text) => {
    if (text.trim() === "" || busyNow() || seed.running === false) return;
    if (resume !== null) {
      clearTimeout(resume);
      resume = null;
    }
    // What the person was typing stays where the message is a button's own words.
    if (box && box.value === text) box.value = "";
    sentText = text;
    taken = false;
    stopAsked = false;
    say(null);
    if (chat.status === "error") chat.clearError();
    void chat.sendMessage({ text, metadata: { at: Date.now() } });
  };
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!send?.disabled) sayIt(box?.value ?? "");
  });
  // Words put in the box for the person to finish: a card's Change, a page's own question (`mountDock`'s `say`).
  const write = (text) => {
    if (!box || typeof text !== "string" || text === "") return;
    if (!box.value.includes(text)) box.value = box.value.trim() === "" ? text : `${box.value.trimEnd()}\n${text}`;
    if (box.disabled) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  };
  // How a card ended, kept in the conversation under its key, so it is drawn so on every page and no longer counts as waiting.
  const settle = (key, text, how = {}) => {
    if (settled.has(key)) return null;
    settled.set(key, { at: Date.now(), left: how.left === true });
    refused.delete(key);
    draw();
    return conv === null ? null : Promise.resolve(post("/api/chat/note", { conv, key, text, ...(how.left === true ? { left: true } : {}) })).then((got) => setDockWaiting(got?.body?.waiting));
  };
  // The console's script tells the frame it was handed how its preview or Confirm ended. Heard on that very frame, with its card's key and
  // part held here: the message may be drawn again meanwhile (an answer that still comes, another card), and the frame is then no longer
  // on the page. A card whose Confirm was made and not heard would stand open, to be confirmed a second time.
  const heard = new WeakSet();
  const ask = ({ frame, key, part }, action, body) => {
    if (!heard.has(frame)) {
      heard.add(frame);
      frame.addEventListener("pi-dispatch-confirmed", () => {
        if (part.askRoles) {
          if (mapping) mapping.replaceWith(el("span", "muted", `Mapped ${mapping.getAttribute("data-chat-map-role")} to ${mapping.getAttribute("data-chat-map-model")}.`));
          mapping = null;
        } else if (part.done) void settle(key, `You undid ${part.done.action}.`);
        else if (part.proposal?.answer) void settle(key, answerNoteText(part.proposal));
        else if (part.proposal) void settle(key, confirmedText(part.proposal));
      });
      frame.addEventListener("pi-dispatch-refused", () => {
        if (!part.proposal || settled.has(key)) return;
        refused.add(key);
        draw();
      });
      // Previewed after all (Preview again): it waits for the Confirm that is open now.
      frame.addEventListener("pi-dispatch-previewed", () => {
        if (refused.delete(key)) draw();
      });
    }
    if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(frame, action, body);
  };
  let mapping = null;
  const cardFrom = (target) => {
    const frame = target.closest("[data-chat-key], [data-chat-undo-of]");
    const key = frame?.getAttribute("data-chat-key") ?? frame?.getAttribute("data-chat-undo-of") ?? null;
    return key === null ? null : { frame, key, part: cardsOf(chat.messages).get(key) ?? null };
  };
  panel.addEventListener("click", (event) => {
    const at = event.target?.closest?.("button, a");
    if (!at || !panel.contains(at)) return;
    if (at.hasAttribute("data-chat-try")) return sayIt(at.getAttribute("data-chat-try") ?? "");
    if (at.hasAttribute("data-chat-about-off")) {
      at.closest("[data-chat-about-chip]")?.remove();
      onAboutOff();
      box?.focus();
      return;
    }
    if (!log.contains(at)) return;
    const card = cardFrom(at);
    if (card === null || card.part === null) return;
    const { frame, key, part } = card;
    if (at.hasAttribute("data-chat-review") && part.proposal) return ask(card, part.proposal.action, part.proposal.body);
    if (at.hasAttribute("data-chat-undo") && part.done?.undo) return ask(card, part.done.undo.action, part.done.undo.body);
    if (at.hasAttribute("data-chat-change") && part.proposal) return write(`Change "${frame.querySelector(".as-card__h b")?.textContent ?? part.words}": `);
    if (at.hasAttribute("data-chat-left") && part.proposal) return void settle(key, CHAT_LEFT_NOTE, { left: true });
    if (at.hasAttribute("data-chat-again") && part.proposal) {
      // The refused one is put away first, so that one card waits and not two.
      if (busyNow() || seed.running === false) return;
      const title = frame.querySelector(".as-card__h b")?.textContent ?? part.words;
      const slot = document.getElementById("confirm-slot");
      if (slot && frame.nextElementSibling === slot) slot.querySelector("[data-cancel], [data-close]")?.click();
      return void Promise.resolve(settle(key, CHAT_LEFT_NOTE, { left: true })).finally(() => sayIt(`${part.proposal.answer ? "Draft" : "Propose"} this again, as it is now: ${title}`));
    }
    if (at.hasAttribute("data-chat-fill") && part.proposal && at.hasAttribute("href")) {
      // Issue #1359 (the owner's decision 2): a new automation's card opens New automation's form filled, and writes nothing.
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      const href = at.getAttribute("href");
      void Promise.resolve(settle(key, "You opened the proposed automation in New automation's form.")).finally(() => window.location.assign(href));
      return;
    }
    if (at.hasAttribute("data-chat-choice") && part.ask) {
      const picked = at.getAttribute("data-chat-choice");
      if (!part.ask.multi) return answerAsk({ call: part.id, keys: [picked] }, part.ask.choices.find((c) => c.key === picked)?.label ?? picked);
      at.setAttribute("aria-pressed", at.getAttribute("aria-pressed") === "true" ? "false" : "true");
      return;
    }
    if (at.hasAttribute("data-chat-ask-send") && part.ask) {
      const on = new Set([...frame.querySelectorAll('[data-chat-choice][aria-pressed="true"]')].map((b) => b.getAttribute("data-chat-choice")));
      const chosen = part.ask.choices.filter((c) => on.has(c.key));
      if (chosen.length > 0) answerAsk({ call: part.id, keys: chosen.map((c) => c.key) }, chosen.map((c) => c.label).join(", "));
      return;
    }
    if (at.hasAttribute("data-chat-map-role")) {
      mapping = at;
      ask(card, "model-role-edit", { scope: "default", role: at.getAttribute("data-chat-map-role"), model: at.getAttribute("data-chat-map-model") });
    }
  });
  log.addEventListener("submit", (event) => {
    const roles = event.target?.closest?.("[data-chat-roles]");
    if (!roles) return;
    event.preventDefault();
    const part = cardFrom(roles)?.part ?? null;
    if (!part?.askRoles) return;
    const picked = Object.fromEntries(part.askRoles.roles.map((r) => [r.role, roles.elements.namedItem(r.role)?.value ?? r.suggested]));
    answerAsk({ call: part.id, roles: picked }, part.askRoles.roles.map((r) => `${r.role} ${picked[r.role]}`).join(", "));
  });
  box?.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  stopBtn?.addEventListener("click", () => {
    // Before the console named the turn there is nothing to stop yet: the turn is stopped as soon as it is named.
    if (turn === null && !taken) {
      stopAsked = true;
      say("Stopping...");
      return;
    }
    void stopNow();
  });
  /**
   * Ends this chat before its panel is drawn away (the dock's New conversation): a turn still answering is stopped for
   * the fleet chat too, its request ended, the look for an answer cleared, and the console's confirm slot, where a card
   * of this chat holds it, closed and kept on the page.
   */
  const dispose = async () => {
    if (resume !== null) {
      clearTimeout(resume);
      resume = null;
    }
    const slot = document.getElementById("confirm-slot");
    if (slot && panel.contains(slot)) {
      const cancel = slot.querySelector("[data-cancel], [data-close]");
      if (cancel && !cancel.disabled) cancel.click();
      panel.after(slot);
    }
    if (chat.status === "submitted" || chat.status === "streaming") {
      if (turn) await post("/api/chat/stop", { turn });
      else stopAsked = true;
      await chat.stop();
    }
  };
  return { chat, dispose, write };
}

async function refreshList(list, convOf, request) {
  const target = list.querySelector("[data-chat-convs]");
  if (!target) return;
  const got = await request("/api/chat/conversations");
  const conversations = got.body?.conversations;
  if (!got.ok || !Array.isArray(conversations)) return;
  const current = convOf();
  const items = convsTree(conversations, { here: current, now: Date.now() }).map((n) => treeNode(n, document));
  // A person who opened the rest keeps it open.
  const more = items.find((n) => n.localName === "details");
  if (more && target.querySelector("details")?.open) more.open = true;
  target.replaceChildren(...items);
  // The "no conversations yet" line goes once there is one.
  if (items.length > 0) for (const note of list.querySelectorAll("[data-chat-convs-empty]")) note.remove();
}

/**
 * The Assistant in the dock on every page (`chat-dock.mjs`, the WorkAssistant card): `dock` the shell's frame. Its
 * body is drawn here, as its own page's conversation is (`conversationTree`), on the person's
 * latest conversation, with the page it is docked on as context (`About: <page>`, removable); New starts
 * an empty one. The page's address never changes for it. Returns `{ mounted, focus, say }`: a promise of the chat, the keyboard into
 * its box, and words put there for the person to read, change and send (issue #1242).
 */
export function mountDock({ dock, person = null, personHeader = null, who = null, onAuth = () => {} }) {
  const body = dock.querySelector("[data-chat-dock-body]");
  const pageLink = dock.querySelector("[data-chat-page-link]");
  let about = null;
  try {
    about = JSON.parse(decodeURIComponent(dock.getAttribute("data-chat-about") ?? ""));
  } catch {
    about = null;
  }
  const headers = typeof person === "string" && person !== "" && typeof personHeader === "string" && personHeader !== "" ? { [personHeader]: person } : {};
  const read = async (path) => {
    try {
      const res = await fetch(path, { credentials: "same-origin", headers });
      const json = await res.json().catch(() => null);
      if (res.status === 401 || (res.status === 409 && typeof json?.ended === "string")) onAuth();
      return res.ok ? json : null;
    } catch {
      return null;
    }
  };
  // Page opens the conversation the dock shows, or a new one.
  const onConv = (id) => {
    if (pageLink) pageLink.setAttribute("href", typeof id === "string" && id !== "" ? `/chat?conv=${encodeURIComponent(id)}` : "/chat");
  };
  let current = null;
  let drawing = 0;
  const draw = async (startNew) => {
    const mine = (drawing += 1);
    // The chat drawn before this one is ended first: no turn of it goes on unseen.
    if (current) {
      const was = current;
      current = null;
      await was.dispose();
    }
    const [stateGot, listGot] = await Promise.all([read("/api/chat/state"), startNew ? null : read("/api/chat/conversations")]);
    setDockWaiting(stateGot?.waiting);
    const state = stateGot?.state ?? { running: false, state: "unknown", sentence: "the Assistant could not be reached" };
    // Issue #1292: the header says the state this read found, the shell's line drawn again.
    setDockState(state);
    const latest = !startNew && Array.isArray(listGot?.conversations) && listGot.conversations.length > 0 ? listGot.conversations[0] : null;
    const convGot = latest ? await read(`/api/chat/conversation?id=${encodeURIComponent(latest.id)}`) : null;
    if (mine !== drawing) return null;
    const conv = convGot?.conversation ?? null;
    onConv(conv?.id ?? null);
    const seedOf = { conv: conv?.id ?? null, messages: conv?.messages ?? [], running: state.running === true, canConfirm: dock.getAttribute("data-can-confirm") !== "false" };
    const shell = el("div", "as-chat");
    shell.setAttribute("data-chat-seed", encodeURIComponent(JSON.stringify(seedOf)));
    let keepAbout = about !== null;
    shell.append(...conversationTree({ messages: [], state, about, path: about?.path ?? null, id: "as-dock-text", ctx: { conv: seedOf.conv, person: who, now: Date.now(), canConfirm: seedOf.canConfirm } }).flat().filter((t) => t !== null).map((t) => treeNode(t, document)));
    body.replaceChildren(shell);
    current = mountChat({ panel: shell, person, personHeader, who, onAuth, aboutOf: () => (keepAbout ? about : null), address: false, onConv, onAboutOff: () => { keepAbout = false; } });
    if (startNew) shell.querySelector("textarea")?.focus();
    // While its container is starting the box waits, so the dock looks again until it answers.
    const again = async () => {
      if (mine !== drawing) return;
      const now = await read("/api/chat/state");
      if (mine !== drawing) return;
      if (!now?.state || now.state.state === "starting") return void setTimeout(again, RESUME_EVERY_MS);
      const words = shell.querySelector("textarea")?.value ?? "";
      const drawn = await draw(startNew);
      if (words !== "") drawn?.write(words);
    };
    if (state.state === "starting") setTimeout(again, RESUME_EVERY_MS);
    return current;
  };
  dock.querySelector("[data-chat-new]")?.addEventListener("click", () => void draw(true));
  const say = (text) => current?.write(text);
  return { mounted: draw(false), focus: () => body.querySelector("textarea:not([disabled])")?.focus(), say };
}

if (typeof window !== "undefined") {
  window.piDispatchChat = mountChat;
  window.piDispatchChatDock = mountDock;
}
