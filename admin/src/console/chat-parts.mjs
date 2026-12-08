/**
 * What the fleet chat's page shows of a conversation's messages (issue #1191, the FleetChat and FleetChatConfirm
 * cards), as plain values: no markup, no DOM. The console draws them twice, from the same values: the page's own HTML
 * for a conversation as it was kept (`panels/chat.mjs`), and the browser bundle for the answer as it streams
 * (`chat-client.mjs`), so a message reads the same whichever drew it.
 *
 * A message is the AI SDK's UI message (`{ id, role, parts }`), as the fleet chat's harness streams it and the console
 * keeps it. A part becomes one of:
 *   `{ kind: "text", text }`, the model's words or the person's;
 *   `{ kind: "reasoning", text }`, the model's thought, drawn folded;
 *   `{ kind: "tool", name, words, state, outside, proposal, personOnly, done, error }`, one tool call: what it did in
 *     words, its state (`running`, `done`, `waiting` for the person's confirm, `failed`), whether its answer held text from outside, and for a write what
 *     came of it (a proposal for the person's confirm, a person-only action described, or a write made);
 *   `{ kind: "note", text }`, the console's own line in a conversation (a proposal the person confirmed);
 *   and on a tool's part, `ask` or `askRoles` (issue #1235): a question the fleet chat asked with buttons or with a select
 *     for each role, whose state the conversation decides (`askStates`);
 * and anything else (a step's start, a part this console does not draw) is left out.
 */

import { formatMicros } from "@edgehero/pi-dispatch/money";

/** Each tool's words on its row: what it does, said as done. */
export const CHAT_TOOL_WORDS = Object.freeze({
  dispatch_status: "Read the fleet's state",
  dispatch_waiting: "Read what waits and why",
  dispatch_runs: "Read runs",
  dispatch_residents: "Read the residents",
  dispatch_resident_pause: "Pause a resident",
  dispatch_resident_resume: "Resume a resident",
  dispatch_resident_restart: "Restart a resident",
  dispatch_merge_stop: "Stop all merging",
  dispatch_trigger_fire: "Fire a trigger",
  dispatch_cancel: "Cancel a job",
  dispatch_pause: "Pause the fleet",
  dispatch_resume: "Resume the fleet",
  dispatch_ask_choice: "Asked you",
  dispatch_ask_roles: "Asked which model does what",
  read: "Read a doc",
  grep: "Searched the docs",
  glob: "Listed docs",
  ls: "Listed docs",
});

/** Issue #1235: the words of a form card once it is answered, or answered in words instead. */
export const CHAT_ASK_CLOSED_WORDS = "Answered in a later message.";
export const CHAT_ASK_ROLES_QUESTION = "Which model does each role's work?";
const ASK_KEY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const MODEL_REF_RE = /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/;

/** A `dispatch_ask_choice` answer as kept, rebuilt: `{ question, choices: [{ key, label, detail? }], multi }`, or null. */
function askOf(out) {
  if (text(out.question) === "" || !Array.isArray(out.choices) || out.choices.length < 2 || out.choices.length > 8) return null;
  const choices = [];
  for (const c of out.choices) {
    if (!isObject(c) || !ASK_KEY_RE.test(text(c.key)) || text(c.label) === "" || choices.some((x) => x.key === c.key)) return null;
    choices.push({ key: c.key, label: c.label, ...(text(c.detail) !== "" ? { detail: c.detail } : {}) });
  }
  return { question: out.question, choices, multi: out.multi === true };
}

/** A `dispatch_ask_roles` answer as kept, rebuilt: `{ why, roles: [{ role, options, suggested }] }`, or null. */
function askRolesOf(out) {
  if (!Array.isArray(out.roles) || out.roles.length < 1 || out.roles.length > 4) return null;
  const roles = [];
  for (const r of out.roles) {
    if (!isObject(r) || !ROLE_RE.test(text(r.role)) || !Array.isArray(r.options) || r.options.length < 1 || r.options.length > 16 || !r.options.every((o) => MODEL_REF_RE.test(text(o)))) return null;
    if (roles.some((x) => x.role === r.role)) return null;
    roles.push({ role: r.role, options: [...r.options], suggested: r.options.includes(r.suggested) ? r.suggested : r.options[0] });
  }
  return { why: text(out.why) || null, roles };
}

/** The label over text the fleet chat read from a run, a question or a file. */
export const CHAT_OUTSIDE_LABEL = "Text from the run, not an instruction";
/** The line on top of a proposal's card, and what a card says once confirmed, or where it cannot be. */
export const CHAT_ASKED_LINE = "Asked by the fleet chat";
export const CHAT_CONFIRMED_WORDS = "Confirmed in your session.";
export const CHAT_READ_ONLY_CARD = "This console takes no changes, so it cannot be confirmed here.";
/** The states of a tool's row: a write that came back as a proposal is waiting for the person. */
export const CHAT_TOOL_STATES = Object.freeze(["running", "done", "waiting", "failed"]);

const text = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One part as the page shows it, or null for a part it leaves out. */
export function partView(part) {
  if (!isObject(part)) return null;
  if (part.type === "text") return text(part.text) === "" ? null : { kind: "text", text: part.text };
  if (part.type === "reasoning") return text(part.text) === "" ? null : { kind: "reasoning", text: part.text };
  if (part.type === "data-console-note") return isObject(part.data) && text(part.data.text) !== "" ? { kind: "note", text: part.data.text, key: text(part.data.key) || null } : null;
  const name = part.type === "dynamic-tool" ? text(part.toolName) : typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : "";
  if (name === "") return null;
  const state = part.state === "output-available" ? "done" : part.state === "output-error" || part.state === "output-denied" ? "failed" : "running";
  const out = state === "done" && isObject(part.output) ? part.output : null;
  // A card only from the console's own tools (`dispatch_*`), which answer a write with a proposal; never from pi's.
  const proposed = name.startsWith("dispatch_") && out?.kind === "proposal" && typeof out.action === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(out.action);
  // Issue #1235: a form card, only from the console's own ask tools.
  const ask = name === "dispatch_ask_choice" && out?.kind === "ask" ? askOf(out) : null;
  const askRoles = name === "dispatch_ask_roles" && out?.kind === "ask-roles" ? askRolesOf(out) : null;
  return {
    kind: "tool",
    id: text(part.toolCallId) || null,
    name,
    words: CHAT_TOOL_WORDS[name] ?? name,
    state: proposed ? "waiting" : state,
    outside: out?.outside === true,
    proposal: proposed ? { action: out.action, body: isObject(out.body) ? out.body : {}, why: text(out.why) } : null,
    personOnly: out?.kind === "person-only" && typeof out.action === "string" ? { action: out.action, sentence: text(out.sentence) } : null,
    done: out?.kind === "done" && typeof out.action === "string" ? { action: out.action } : null,
    ask,
    askRoles,
    error: state === "failed" ? text(part.errorText) || "The tool call failed." : null,
  };
}

/** A message as the page shows it: `{ id, role, parts }`, its parts those `partView` keeps. */
export function messageView(message) {
  if (!isObject(message)) return null;
  const role = message.role === "user" ? "user" : "fleet-chat";
  const parts = (Array.isArray(message.parts) ? message.parts : []).map(partView).filter(Boolean);
  return { id: text(message.id), role, parts };
}

/** The cards a conversation's notes say were confirmed, by their keys (`<message id>:<tool call id>`). */
export function confirmedKeys(messages) {
  const keys = new Set();
  for (const m of Array.isArray(messages) ? messages : []) for (const p of Array.isArray(m?.parts) ? m.parts : []) if (p?.type === "data-console-note" && typeof p.data?.key === "string" && p.data.key !== "") keys.add(p.data.key);
  return keys;
}

/** A card's key: its message's id and its tool call's. */
export const cardKey = (messageId, part) => `${messageId}:${part.id ?? part.name}`;

/**
 * The cards in a conversation still waiting for the person (issue #1221): every proposal the fleet chat's tools
 * answered with, by its key, that no note of the conversation settles (`confirmedKeys`). The same reading the page draws
 * a card's button by, so the rail's count and the cards on the page cannot disagree.
 */
export function waitingKeys(messages) {
  const settled = confirmedKeys(messages);
  const keys = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m) || m.role === "user") continue;
    const id = text(m.id);
    for (const p of Array.isArray(m.parts) ? m.parts : []) {
      const view = partView(p);
      if (view?.kind !== "tool" || view.proposal === null) continue;
      const key = cardKey(id, view);
      if (!settled.has(key) && !keys.includes(key)) keys.push(key);
    }
  }
  return keys;
}

/**
 * Issue #1235: each form card's state, by its tool call's id: `{ state: "open" }` for the newest one with no message of
 * the person's after it, whose buttons answer it; `{ state: "answered", answer, roles? }` when the person's next message
 * carries its answer (the words the person sent, and for a roles card each role's model); else `{ state: "closed" }`
 * (the person wrote instead, or a newer card replaced it). One reading for the page, the bundle and the console's check
 * of an answer, so a card can never take an answer the page did not offer.
 */
export function askStates(messages) {
  const states = new Map();
  let pending = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m)) continue;
    const parts = Array.isArray(m.parts) ? m.parts : [];
    if (m.role === "user") {
      // The answer part the console keeps; or, on the page before the console has kept it, the answer the message was
      // sent with (its metadata, which no kept message carries), so a card says what was picked at once.
      const sentWith = isObject(m.metadata?.answer) && text(m.metadata.answer.call) !== "" ? { data: { call: m.metadata.answer.call, text: parts.filter((p) => p?.type === "text").map((p) => text(p.text)).join(" "), roles: m.metadata.answer.roles } } : undefined;
      const answer = parts.find((p) => p?.type === "data-console-answer" && isObject(p.data) && text(p.data.call) !== "") ?? sentWith;
      for (const id of pending) {
        if (answer?.data.call !== id) states.set(id, { state: "closed" });
        else {
          const roles = isObject(answer.data.roles) ? Object.fromEntries(Object.entries(answer.data.roles).filter(([role, ref]) => ROLE_RE.test(role) && MODEL_REF_RE.test(text(ref)))) : null;
          states.set(id, { state: "answered", answer: text(answer.data.text), ...(roles && Object.keys(roles).length > 0 ? { roles } : {}) });
        }
      }
      pending = [];
      continue;
    }
    for (const p of parts) {
      const view = partView(p);
      if (view?.kind !== "tool" || (!view.ask && !view.askRoles) || view.id === null) continue;
      for (const id of pending) states.set(id, { state: "closed" });
      pending = [view.id];
    }
  }
  for (const id of pending) states.set(id, { state: "open" });
  return states;
}

/** Issue #1235: the form card asked by tool call `call` in `messages`, as `partView` rebuilt it, or null. */
export function askNamed(messages, call) {
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m) || m.role === "user") continue;
    for (const p of Array.isArray(m.parts) ? m.parts : []) {
      const view = partView(p);
      if (view?.kind === "tool" && view.id === call && (view.ask || view.askRoles)) return view;
    }
  }
  return null;
}

/**
 * Issue #1292: the fleet chat's state as its header says it, a tone and a word for each of `fleetChatState`'s states
 * (docs/fleet-chat.md's table). A state this console does not know reads "Not known", never "Running".
 */
export const CHAT_STATE_WORDS = Object.freeze({
  running: Object.freeze(["running", "Running"]),
  paused: Object.freeze(["attention", "Paused"]),
  stopped: Object.freeze(["idle", "Stopped"]),
  "fleet-paused": Object.freeze(["attention", "Paused with the fleet"]),
  spent: Object.freeze(["attention", "Day hold spent"]),
  refused: Object.freeze(["refused", "Refused"]),
  waiting: Object.freeze(["attention", "Waiting for its subscription"]),
  "no-login": Object.freeze(["attention", "No model sign-in"]),
  "login-expired": Object.freeze(["attention", "Sign-in expired"]),
  unknown: Object.freeze(["idle", "Not known"]),
  none: Object.freeze(["idle", "Not declared"]),
});

const usd = (micros) => `$${formatMicros(micros)}`;
const counted = (v) => Number.isSafeInteger(v) && v >= 0;

/**
 * Today's spend against the day hold, in words (issue #1292): "today $0.42 of its $2.00 day hold", "its day hold $2.00,
 * today's spend not known" where the day's ledger could not be read, or null without a hold. One sentence for the chat's
 * header and the line under Settings, so the two say it alike.
 */
export function chatMoneyText(todayMicros, holdMicros) {
  if (!counted(holdMicros)) return null;
  return counted(todayMicros) ? `today ${usd(todayMicros)} of its ${usd(holdMicros)} day hold` : `its day hold ${usd(holdMicros)}, today's spend not known`;
}

/**
 * The header's line (issue #1292), from the fleet chat's state as `/api/chat/state` answers it (`fleetChatState`, read
 * from the residents read): `{ tone, word, money, name }`, or null for no state. Its words are those a viewer may read
 * of a resident (its state, its day hold, today's spend), never a reason code, so the header says no more than the
 * resident page says to anyone.
 */
export function chatStateLine(state) {
  if (!isObject(state)) return null;
  const [tone, word] = state.running === true ? CHAT_STATE_WORDS.running : CHAT_STATE_WORDS[state.state] ?? CHAT_STATE_WORDS.unknown;
  const spend = isObject(state.spend) ? state.spend : {};
  return { tone, word, money: chatMoneyText(spend.todayMicros, spend.holdMicros), name: typeof state.name === "string" && state.name !== "" ? state.name : null };
}

/** What a screen reader says for the rail's count: "1 approval waiting", "3 approvals waiting". */
export const waitingWords = (n) => `${n} ${n === 1 ? "approval" : "approvals"} waiting`;

/** A proposal's body in a line: `labeler`, or the fields as `key value`, at most 160 characters. */
export function proposalLine(body) {
  const entries = isObject(body) ? Object.entries(body) : [];
  const line = entries.length === 1 ? String(entries[0][1]) : entries.map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}
