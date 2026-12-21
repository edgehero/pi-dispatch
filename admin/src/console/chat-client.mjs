/**
 * The fleet chat in the browser (issue #1191, the FleetChat card): bundled by `.github/scripts/chat-assets.mjs` into
 * `chat-assets.generated.mjs`, served at `/static/chat.js`, and started by the console's own script on the chat page
 * (`window.piDispatchChat`). It is the AI SDK's own chat state, `AbstractChat`, over its `DefaultChatTransport`, which
 * reads the console's `POST /api/chat` answer (the AI SDK UI message stream, `INT-CONSOLE-CHAT-API`) part by part.
 *
 * What it sends is the console's, not the SDK's default: the new message's text and the conversation's id, never the
 * conversation (the console keeps it). Every string from a message reaches the page as text (`textContent`), never as
 * markup: the fleet chat's own words in a safe markdown subset (issue #1292, `chat-markdown-dom.mjs`, elements of an
 * allowlist made with `createElement`), everything else as plain text. A proposal's card opens the console's own
 * preview through the console's script (`window.piDispatchAsk`), in the person's session; the fleet chat never holds
 * the ticket.
 */
// First: zod is told it may not compile, before the AI SDK builds a schema as it loads (`chat-zod.mjs`).
import "./chat-zod.mjs";
import { AbstractChat, DefaultChatTransport } from "ai";
import { CHAT_ANSWER_DECISIONS, CHAT_ANSWER_KINDS, CHAT_ANSWER_LINE, CHAT_ANSWER_WHY, CHAT_ASKED_LINE, CHAT_ASK_CLOSED_WORDS, CHAT_ASK_ROLES_QUESTION, CHAT_CONFIRMED_WORDS, CHAT_FILLED_WORDS, CHAT_FILL_FOOT, CHAT_FILL_LABEL, CHAT_FILL_TITLE, fillLine, fillLinkOf, CHAT_OUTSIDE_LABEL, CHAT_READ_ONLY_CARD, CHAT_UNDONE_WORDS, answerAskedBy, answerChoiceWords, answerNoteText, answerSentWords, askStates, cardKey, chatStateLine, confirmedKeys, messageView, proposalLine, waitingWords } from "./chat-parts.mjs";
import { answerNodes } from "./chat-markdown-dom.mjs";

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
export function messageNode(message, { conv, confirmed = new Set(), canConfirm = true, onConfirmed = () => {}, post = () => null, asks = new Map(), onAnswer = () => {} } = {}) {
  const view = messageView(message);
  if (view === null) return null;
  if (view.role === "user") {
    const mine = el("article", "fc-msg fc-msg--me");
    for (const part of view.parts) if (part.kind === "text") mine.append(el("div", "fc-bubble fc-said", part.text));
    return mine;
  }
  const node = el("article", "fc-msg");
  for (const part of view.parts) {
    if (part.kind === "text") {
      // Issue #1292: the fleet chat's own words, in the safe subset; nothing else in a message is parsed.
      const said = el("div", "fc-text fc-said");
      said.append(...answerNodes(part.text, document));
      node.append(said);
    } else if (part.kind === "reasoning") {
      const fold = el("details", "fc-think");
      fold.append(el("summary", null, "Thought"), el("div", "fc-said", part.text));
      node.append(fold);
    } else if (part.kind === "note") node.append(el("p", "fc-note", part.text));
    else if (part.kind === "tool") {
      const row = el("div", `fc-tool tone-${TOOL_TONES[part.state]}`);
      row.append(el("span", "fc-tool__w", part.words), el("span", "code", part.name), el("span", null, part.state));
      // Issue #1292: text from outside in this tool's answer is a mark on its row; the answer itself is never drawn.
      if (part.outside) row.append(el("span", "fc-tool__out", CHAT_OUTSIDE_LABEL));
      node.append(row);
      if (part.error) node.append(el("p", "fc-note", part.error));
      if (part.personOnly) node.append(el("p", "fc-note", part.personOnly.sentence));
      if (part.done) node.append(...doneNodes(part.done, { conv, call: part.id, key: cardKey(view.id, part), confirmed, canConfirm, post }));
      if (part.proposal?.answer) node.append(answerCardNode(part.proposal, { conv, call: part.id, key: cardKey(view.id, part), confirmed, canConfirm, onConfirmed, post }));
      else if (part.proposal) node.append(cardNode(part.proposal, { conv, call: part.id, key: cardKey(view.id, part), confirmed, canConfirm, onConfirmed, post }));
      else if (part.ask || part.askRoles) node.append(askCardNode(part, asks.get(part.id) ?? { state: "closed" }, { canConfirm, onAnswer }));
    }
  }
  return node;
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

/**
 * The dock header's state line (issue #1292), drawn again from a state the bundle read (`/api/chat/state`): the same
 * elements the shell draws (`chat-dock.mjs` `chatStateHtml`), hidden for no state. A page with no dock has none to keep.
 */
export function setDockState(state, doc = typeof document === "undefined" ? null : document) {
  const target = doc?.querySelector("[data-chat-dock] [data-chat-state]");
  if (!target) return;
  const line = chatStateLine(state);
  if (line === null) {
    target.replaceChildren();
    target.hidden = true;
    return;
  }
  const dot = doc.createElement("span");
  dot.className = `dot tone-${line.tone}`;
  const words = doc.createElement("span");
  const word = doc.createElement("b");
  word.textContent = line.word;
  words.append(word);
  if (line.money !== null) words.append(doc.createTextNode(`, ${line.money}`));
  target.replaceChildren(dot, words);
  target.hidden = false;
}

/**
 * A write the fleet chat made alone, as `panels/chat.mjs` `doneHtml` draws it (issue #1242): what it did, and an Undo that opens the
 * console's own preview in the person's session, asked by this very call (`chat=<conv>&card=<call>`), whose body the console kept. Confirmed, it says so, here and in the conversation's note.
 */
function doneNodes(done, { conv, call, key, confirmed, canConfirm, post }) {
  if (!done.said) return [el("p", "fc-note", `Done: ${done.action}`)];
  const said = el("p", "fc-note");
  said.append(el("b", null, "Done."), document.createTextNode(` ${done.said.join("; ")}`));
  const undone = confirmed.has(key);
  const asked = answerAskedBy(conv, call);
  if (done.undo === null || ((!canConfirm || asked === null) && !undone)) return [said];
  const row = el("div", "fc-card__a");
  row.setAttribute("data-chat-ask", "");
  row.setAttribute("data-chat-undo-of", key);
  if (asked) row.setAttribute("data-asked-by", asked);
  const over = () => { const text = el("span", "fc-card__s", CHAT_UNDONE_WORDS); text.setAttribute("data-chat-confirmed", ""); row.replaceChildren(text); };
  if (undone) {
    over();
    return [said, row];
  }
  const undo = el("button", "btn btn--sm", "Undo");
  undo.type = "button";
  undo.setAttribute("data-chat-undo", "");
  undo.addEventListener("click", () => {
    if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(row, done.undo.action, done.undo.body);
  });
  row.append(undo);
  if (done.undo.note) row.append(el("span", "fc-card__s", done.undo.note));
  row.addEventListener("pi-dispatch-confirmed", () => {
    if (confirmed.has(key)) return;
    confirmed.add(key);
    over();
    if (conv) void post("/api/chat/note", { conv, key, text: `You undid ${done.action}.` });
  });
  return [said, row];
}

/** A card's title and its rows, as `panels/chat.mjs` `cardRowsHtml` draws them (issue #1242). */
function cardRowsNodes(card) {
  const rows = el("dl", "wf-props");
  for (const [name, text] of card.rows) {
    const row = el("div");
    row.append(el("dt", null, name), el("dd", "fc-said", text));
    rows.append(row);
  }
  return [el("p", "fc-card__h", card.title), rows];
}

/**
 * A proposal's card: the action, why it waits, and the button that opens the console's own preview. Confirmed (by a
 * note in the conversation, or here), it says so and has no button; on a console that takes no changes, it says why.
 */
function cardNode(proposal, { conv, call = null, key, confirmed, canConfirm, onConfirmed, post }) {
  const card = el("div", "fc-card");
  card.setAttribute("data-chat-ask", "");
  card.setAttribute("data-chat-key", key);
  // Issue #1310: a card bound to its very body (a goal's) asks with its call, as an answer card does.
  const asked = conv ? (proposal.bound === true ? answerAskedBy(conv, call) : `chat=${conv}`) : null;
  if (asked) card.setAttribute("data-asked-by", asked);
  const head = el("p", "fc-card__h");
  const what = el("span");
  // A new automation's card (issue #1359) names it so, with the form's fields it fills.
  const filling = typeof proposal.fill === "string";
  what.append(el("b", null, filling ? CHAT_FILL_TITLE : proposal.action), document.createTextNode(` ${filling ? fillLine(proposal.body?.trigger) : proposalLine(proposal.body)}`));
  head.append(what);
  card.append(el("p", "fc-appr__h", CHAT_ASKED_LINE), ...(proposal.card ? cardRowsNodes(proposal.card) : [head]));
  if (proposal.why) card.append(el("p", "fc-card__s", proposal.why));
  const said = el("p", "fc-card__s");
  said.setAttribute("data-chat-confirmed", "");
  // Issue #1359 (the owner's decision 2): a new automation's card opens New automation's form filled, and writes nothing.
  const fill = typeof proposal.fill === "string" ? fillLinkOf(proposal.fill, conv, call) : null;
  if (confirmed.has(key) || !canConfirm) {
    said.textContent = confirmed.has(key) ? (fill === null ? CHAT_CONFIRMED_WORDS : CHAT_FILLED_WORDS) : CHAT_READ_ONLY_CARD;
    card.append(said);
    return card;
  }
  const actions = el("div", "fc-card__a");
  if (fill !== null) {
    const open = el("a", "btn btn--sm", CHAT_FILL_LABEL);
    open.href = fill;
    open.setAttribute("data-chat-fill", "");
    actions.append(open, el("span", "fc-card__s", CHAT_FILL_FOOT));
    said.hidden = true;
    card.append(actions, said);
    // Opened, it is settled here and in the conversation's note, so it no longer counts as waiting; the page then opens.
    open.addEventListener("click", (event) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      confirmed.add(key);
      actions.hidden = true;
      said.hidden = false;
      said.textContent = CHAT_FILLED_WORDS;
      const go = () => window.location.assign(fill);
      if (!conv) return go();
      void Promise.resolve(post("/api/chat/note", { conv, key, text: "You opened the proposed automation in New automation's form." })).then((got) => setDockWaiting(got?.body?.waiting)).finally(go);
      onConfirmed(key);
    });
    return card;
  }
  const review = el("button", "btn btn--confirm btn--sm", "Review and confirm");
  review.type = "button";
  review.setAttribute("data-chat-review", "");
  actions.append(review);
  if (proposal.card?.foot) actions.append(el("span", "fc-card__s", proposal.card.foot));
  said.hidden = true;
  card.append(actions, said);
  review.addEventListener("click", () => {
    if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(card, proposal.action, proposal.body);
  });
  // Told on this card, even where the log drew it again since: what was confirmed is kept by its key, here and in the
  // conversation's note, and drawn so.
  card.addEventListener("pi-dispatch-confirmed", () => {
    if (confirmed.has(key)) return;
    confirmed.add(key);
    actions.hidden = true;
    said.hidden = false;
    said.textContent = CHAT_CONFIRMED_WORDS;
    if (conv) void Promise.resolve(post("/api/chat/note", { conv, key, text: `You confirmed ${proposal.action} ${proposal.card ? String(proposal.body.project ?? "") : proposalLine(proposal.body)}.` })).then((got) => setDockWaiting(got?.body?.waiting));
    onConfirmed(key);
  });
  return card;
}

/**
 * Issue #1292 (the owner's decision, 2026-12-07): an answer card, as `panels/chat.mjs` `answerCardHtml` draws it: what
 * it answers, the answer itself whole (from the body the card binds: a choice with its label, a decision, the text with
 * its line breaks), the fleet chat's reason, and Review, which opens the console's own preview of that body with the
 * card's ask (`chat=<conv>&card=<call>`), so the console judges it against the card it drafted. Every string as text.
 */
function answerCardNode(proposal, { conv, call, key, confirmed, canConfirm, onConfirmed, post }) {
  const a = proposal.answer;
  const card = el("div", "fc-card");
  card.setAttribute("data-chat-ask", "");
  card.setAttribute("data-chat-answer", "");
  card.setAttribute("data-chat-key", key);
  const asked = answerAskedBy(conv, call);
  if (asked) card.setAttribute("data-asked-by", asked);
  const head = el("p", "fc-card__h");
  const what = el("span");
  what.append(document.createTextNode(`${CHAT_ANSWER_KINDS[a.kind]} `));
  const name = a.resident ?? a.run ?? "";
  if (a.page) {
    const link = el("a", "link code", name);
    link.setAttribute("href", a.page);
    what.append(link);
  } else what.append(el("span", "code", name));
  if (a.item) what.append(document.createTextNode(` on ${a.item}`));
  if (a.cue) what.append(document.createTextNode(`: ${a.cue}`));
  head.append(what);
  card.append(el("p", "fc-appr__h", CHAT_ANSWER_LINE), head);
  const said = el("div", "fc-msg");
  said.setAttribute("data-chat-answer-said", "");
  if (a.choice) said.append(el("p", "fc-card__h", answerChoiceWords(a.choice)));
  if (a.decision) said.append(el("p", "fc-card__h", CHAT_ANSWER_DECISIONS[a.decision]));
  if (a.todo) said.append(el("p", "fc-card__h", a.todo.says), ...a.todo.facts.map((f) => el("p", "fc-said", f)));
  if (a.text) said.append(el("blockquote", "fc-answer fc-said", a.text));
  card.append(said);
  if (a.why) {
    const why = el("p", "fc-card__s");
    why.append(el("b", null, CHAT_ANSWER_WHY), document.createTextNode(` ${a.why}`));
    card.append(why);
  }
  const done = el("p", "fc-card__s");
  done.setAttribute("data-chat-confirmed", "");
  if (confirmed.has(key) || !canConfirm || !asked) {
    done.textContent = confirmed.has(key) ? answerSentWords(a) : CHAT_READ_ONLY_CARD;
    card.append(done);
    return card;
  }
  const actions = el("div", "fc-card__a");
  const review = el("button", "btn btn--confirm btn--sm", "Review and confirm");
  review.type = "button";
  review.setAttribute("data-chat-review", "");
  actions.append(review);
  done.hidden = true;
  card.append(actions, done);
  review.addEventListener("click", () => {
    if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(card, proposal.action, proposal.body);
  });
  card.addEventListener("pi-dispatch-confirmed", () => {
    if (confirmed.has(key)) return;
    confirmed.add(key);
    actions.hidden = true;
    done.hidden = false;
    done.textContent = answerSentWords(a);
    if (conv) void Promise.resolve(post("/api/chat/note", { conv, key, text: answerNoteText(proposal) })).then((got) => setDockWaiting(got?.body?.waiting));
    onConfirmed(key);
  });
  return card;
}

/**
 * Issue #1235: a form card, as `panels/chat.mjs` `askCardHtml` draws it. Open: a choice answers at once, or on Send where
 * several may be picked; a roles card sends its choices. `onAnswer(answer, text)` sends the person's message with the
 * answer. Answered: what was picked, and on a roles card a button per role that opens the console's own role edit preview
 * (no fleet chat mark: the person picked each model from the console's own options).
 */
function askCardNode(part, state, { canConfirm, onAnswer }) {
  const card = el("div", "fc-card fc-ask");
  // `data-chat-ask` and no `data-asked-by`: a Map button's preview opens after this card (the console's script), with no
  // fleet chat mark, and its Confirm tells this card, which stays on the page.
  card.setAttribute("data-chat-ask", "");
  card.setAttribute("data-chat-ask-card", "");
  card.setAttribute("data-chat-key", `ask:${part.id ?? ""}`);
  card.setAttribute("data-chat-call", part.id ?? "");
  if (part.ask) card.append(el("p", "fc-card__h", part.ask.question));
  else {
    card.append(el("p", "fc-card__h", CHAT_ASK_ROLES_QUESTION));
    if (part.askRoles.why) card.append(el("p", "fc-card__s", part.askRoles.why));
  }
  if (state.state === "open" && part.ask) {
    const group = el("div", "fc-ask__choices");
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", part.ask.question);
    const picked = new Set();
    for (const c of part.ask.choices) {
      const button = el("button", "btn btn--sm fc-ask__choice");
      button.type = "button";
      button.setAttribute("data-chat-choice", c.key);
      button.append(el("span", null, c.label));
      if (c.detail) button.append(el("span", "fc-ask__d", c.detail));
      if (part.ask.multi) button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        if (!part.ask.multi) return onAnswer({ call: part.id, keys: [c.key] }, c.label);
        if (picked.has(c.key)) picked.delete(c.key);
        else picked.add(c.key);
        button.setAttribute("aria-pressed", picked.has(c.key) ? "true" : "false");
      });
      group.append(button);
    }
    card.append(group);
    if (part.ask.multi) {
      const actions = el("div", "fc-card__a");
      const send = el("button", "btn btn--confirm btn--sm", "Send");
      send.type = "button";
      send.setAttribute("data-chat-ask-send", "");
      send.addEventListener("click", () => {
        const keys = part.ask.choices.map((c) => c.key).filter((k) => picked.has(k));
        if (keys.length > 0) onAnswer({ call: part.id, keys }, part.ask.choices.filter((c) => picked.has(c.key)).map((c) => c.label).join(", "));
      });
      actions.append(send);
      card.append(actions);
    }
    return card;
  }
  if (state.state === "open") {
    const form = el("form", "fc-ask__roles");
    form.setAttribute("data-chat-roles", "");
    for (const r of part.askRoles.roles) {
      const label = el("label", "fc-ask__role");
      const select = el("select", "select");
      select.name = r.role;
      for (const o of r.options) {
        const option = el("option", null, o);
        option.value = o;
        if (o === r.suggested) option.selected = true;
        select.append(option);
      }
      label.append(el("span", "code", r.role), select);
      form.append(label);
    }
    const actions = el("div", "fc-card__a");
    const send = el("button", "btn btn--confirm btn--sm", "Send");
    send.type = "submit";
    actions.append(send);
    form.append(actions);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const roles = Object.fromEntries(part.askRoles.roles.map((r) => [r.role, form.elements.namedItem(r.role)?.value ?? r.suggested]));
      onAnswer({ call: part.id, roles }, part.askRoles.roles.map((r) => `${r.role} ${roles[r.role]}`).join(", "));
    });
    card.append(form);
    return card;
  }
  const said = el("p", "fc-card__s", state.state === "answered" ? `You answered: ${state.answer}` : CHAT_ASK_CLOSED_WORDS);
  said.setAttribute("data-chat-answered", "");
  card.append(said);
  if (state.state === "answered" && state.roles && canConfirm) {
    const actions = el("div", "fc-card__a");
    let asked = null;
    card.addEventListener("pi-dispatch-confirmed", () => {
      if (asked === null) return;
      asked.replaceWith(el("span", "fc-card__s", `Mapped ${asked.getAttribute("data-chat-map-role")} to ${asked.getAttribute("data-chat-map-model")}.`));
      asked = null;
    });
    for (const [role, model] of Object.entries(state.roles)) {
      const map = el("button", "btn btn--sm", `Map ${role} to ${model}`);
      map.type = "button";
      map.setAttribute("data-chat-map-role", role);
      map.setAttribute("data-chat-map-model", model);
      map.addEventListener("click", () => {
        asked = map;
        if (typeof window.piDispatchAsk === "function") window.piDispatchAsk(card, "model-role-edit", { scope: "default", role, model });
      });
      actions.append(map);
    }
    card.append(actions);
  }
  return card;
}

export const CHAT_STILL_COMING = "An answer to your last message may still be coming; it appears here once it is kept.";
/** How often, and how long, a page that opened on an unanswered message looks for its answer. */
const RESUME_EVERY_MS = 5_000;
const RESUME_FOR_MS = 600_000;

/**
 * Starts the chat on the page: `panel` the conversation's element that holds the seed, the log, the status line, the
 * box and Stop; `list` the conversations' panel; `person` and `personHeader` what the console's own script sends with
 * each request (the page's person, so a request from a page drawn for another sign-in is refused, never acted on as
 * the new one); `onAuth` the console's own sign-in probe, asked when an answer says the session ended or changed.
 * Returns `{ chat }`.
 */
export function mountChat({ panel, list = null, person = null, personHeader = null, onAuth = () => {}, aboutOf = () => null, address = true, resume: resumeLook = true, onConv = () => {} }) {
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
  const confirmed = confirmedKeys(seed.messages);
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
      // Issue #1235: a form card's state is the conversation's (`askStates`), so a message is drawn again when it changes.
      const asks = askStates(chat.messages);
      const askSig = JSON.stringify([...asks]);
      const drawn = chat.messages.map((m, i) => {
        const key = typeof m?.id === "string" && m.id !== "" ? m.id : `#${i}`;
        const sig = `${JSON.stringify(m)}|${askSig}`;
        const kept = nodes.get(key);
        if (kept && kept.sig === sig) return kept.node;
        const node = messageNode(m, { conv, confirmed, canConfirm, onConfirmed: () => draw(true), post, asks, onAnswer: answerAsk });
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
      const last = chat.messages[chat.messages.length - 1];
      if (queuedSaid && last?.role === "assistant" && messageView(last)?.parts.length > 0) {
        queuedSaid = false;
        say(null);
      }
      const busy = chat.status === "submitted" || chat.status === "streaming";
      if (stopBtn) stopBtn.hidden = !busy;
      if (send) send.disabled = busy || seed.running === false;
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
      say(words);
      let body = null;
      try {
        body = JSON.parse(String(error?.message ?? ""));
      } catch {
        body = null;
      }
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
    void chat.sendMessage({ text, metadata: { answer } });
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
        for (const key of confirmedKeys(messages)) confirmed.add(key);
        chat.messages = messages;
        say(null);
        draw(true);
        return;
      }
      resume = setTimeout(look, RESUME_EVERY_MS);
    };
    resume = setTimeout(look, RESUME_EVERY_MS);
  }
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const text = box?.value ?? "";
    if (text.trim() === "" || chat.status === "submitted" || chat.status === "streaming" || send?.disabled) return;
    if (resume !== null) {
      clearTimeout(resume);
      resume = null;
    }
    box.value = "";
    sentText = text;
    taken = false;
    stopAsked = false;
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
  return { chat, dispose };
}

async function refreshList(list, convOf, request) {
  const target = list.querySelector("[data-chat-convs]");
  if (!target) return;
  const got = await request("/api/chat/conversations");
  const conversations = got.body?.conversations;
  if (!got.ok || !Array.isArray(conversations)) return;
  const current = convOf();
  const items = conversations.map((c) => {
    const a = el("a", c.id === current ? "fc-conv fc-conv--on" : "fc-conv");
    a.append(el("span", null, c.title || "A conversation"));
    a.href = `/chat?conv=${encodeURIComponent(c.id)}`;
    if (c.id === current) a.setAttribute("aria-current", "page");
    return a;
  });
  target.replaceChildren(...items);
  // The "no conversations yet" line goes once there is one.
  if (items.length > 0) for (const note of list.querySelectorAll("[data-chat-convs-empty]")) note.remove();
}

/**
 * The fleet chat in the dock on every page (`chat-dock.mjs`, the FleetChatSidebar card): `dock` the shell's frame. Its
 * body is drawn here, as the chat page's conversation is (the same log, status line, box and Stop), on the person's
 * latest conversation, with the page it is docked on as context (`About: <page>`, removable); New conversation starts
 * an empty one. The page's address never changes for it. Returns `{ mounted, focus, say }`: a promise of the chat, the keyboard into
 * its box, and words put there for the person to read, change and send (issue #1242).
 */
export function mountDock({ dock, person = null, personHeader = null, onAuth = () => {} }) {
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
    const state = stateGot?.state ?? { running: false, state: "unknown", sentence: "the fleet chat could not be reached" };
    // Issue #1292: the header says the state this read found, the shell's line drawn again.
    setDockState(state);
    const latest = !startNew && Array.isArray(listGot?.conversations) && listGot.conversations.length > 0 ? listGot.conversations[0] : null;
    const convGot = latest ? await read(`/api/chat/conversation?id=${encodeURIComponent(latest.id)}`) : null;
    if (mine !== drawing) return null;
    const conv = convGot?.conversation ?? null;
    onConv(conv?.id ?? null);
    const shell = el("div", "fc-chat");
    shell.setAttribute("data-chat-seed", encodeURIComponent(JSON.stringify({ conv: conv?.id ?? null, messages: conv?.messages ?? [], running: state.running === true, canConfirm: dock.getAttribute("data-can-confirm") !== "false" })));
    const top = el("div", "fc-drawer__h");
    const fresh = el("button", "btn btn--ghost btn--sm", "New conversation");
    fresh.type = "button";
    fresh.addEventListener("click", () => void draw(true));
    top.append(el("span", "fc-note", conv ? conv.title || "A conversation" : "A new conversation"), fresh);
    shell.append(top);
    if (state.running !== true) shell.append(el("p", "fc-note", typeof state.sentence === "string" ? `${state.sentence.charAt(0).toUpperCase()}${state.sentence.slice(1)}.` : "The fleet chat is not running."));
    const log = el("div", "fc-thread fc-log");
    log.setAttribute("data-chat-log", "");
    log.setAttribute("aria-live", "polite");
    const status = el("p", "fc-note");
    status.setAttribute("data-chat-status", "");
    status.setAttribute("role", "status");
    status.hidden = true;
    const form = el("form", "fc-compose");
    form.setAttribute("data-chat-form", "");
    const boxWrap = el("div", "fc-compose__box");
    let keepAbout = about !== null;
    if (about) {
      const chip = el("span", "fc-ctx");
      chip.append(document.createTextNode(`About: ${about.title}`));
      const x = el("button", "fc-ctx__x", "×");
      x.type = "button";
      x.setAttribute("aria-label", "Remove the page as context");
      x.addEventListener("click", () => {
        keepAbout = false;
        chip.remove();
        box.focus();
      });
      chip.append(x);
      boxWrap.append(chip);
    }
    const label = el("label", "sr", "Message the fleet chat");
    label.setAttribute("for", "fc-dock-text");
    const box = el("textarea", "textarea");
    box.id = "fc-dock-text";
    box.name = "text";
    box.rows = 2;
    box.maxLength = 16384;
    box.placeholder = "Ask about this page, or the fleet";
    if (state.running !== true) box.disabled = true;
    boxWrap.append(label, box);
    const actions = el("div", "fc-card__a");
    const stop = el("button", "btn btn--ghost btn--sm", "Stop");
    stop.type = "button";
    stop.setAttribute("data-chat-stop", "");
    stop.hidden = true;
    const send = el("button", "btn btn--primary btn--sm", "Send");
    send.type = "submit";
    send.setAttribute("data-chat-send", "");
    if (state.running !== true) send.disabled = true;
    actions.append(stop, send);
    form.append(boxWrap, actions);
    shell.append(log, status, form);
    body.replaceChildren(shell);
    current = mountChat({ panel: shell, person, personHeader, onAuth, aboutOf: () => (keepAbout ? about : null), address: false, onConv });
    if (startNew) box.focus();
    return current;
  };
  const say = (text) => {
    const box = body.querySelector("textarea");
    if (!box || typeof text !== "string" || text === "") return;
    // What the person had typed there stays, with the question under it; a second press asks it no second time.
    if (!box.value.includes(text)) box.value = box.value.trim() === "" ? text : `${box.value.trimEnd()}\n${text}`;
    if (box.disabled) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  };
  return { mounted: draw(false), focus: () => body.querySelector("textarea:not([disabled])")?.focus(), say };
}

if (typeof window !== "undefined") {
  window.piDispatchChat = mountChat;
  window.piDispatchChatDock = mountDock;
}
