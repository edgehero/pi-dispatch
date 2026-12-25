/**
 * The console's chat routes (issue #1191, `INT-CONSOLE-CHAT-API`). Two kinds, each its own role:
 *
 *   the fleet chat's (role `fleet-chat`, its worker's session, reaching these two routes and nothing else):
 *     GET  /api/chat/setup   what it is offered: `{ instructions, skills, docs, tools }`
 *     POST /api/chat/tool    `{ turn, call, tool, input }` -> `{ ok, value }` or `{ ok: false, error }`
 *   an operator's (a person signed in; a viewer, an agent and the fleet chat are refused by the route's role):
 *     POST /api/chat         `{ text, conv? }` -> the answer as the AI SDK UI message stream (Server-Sent Events,
 *                            `x-vercel-ai-ui-message-stream: v1`), its first part `data-turn` naming the turn and the
 *                            conversation; or a JSON refusal with the words the page shows (a held-back key, the fleet
 *                            chat not running, a conversation not the person's)
 *     POST /api/chat/stop    `{ turn }`
 *     GET  /api/chat/conversations, GET /api/chat/conversation?id=
 *     GET  /api/chat/view?project=&view=[&digest=]   `{ html }`: a view the Assistant proposed, as the console draws it
 *
 * The answer is polled from `chat:out:<turn>` on the console's held client, never a blocking read per page, and the
 * finished message is kept in the person's conversation even when the page went away before it came. An open answer
 * takes one of the console's live stream slots (`/api/events`'s, shared) and re-judges the person's session on every
 * look, as the hub does an event stream, so a token withdrawn or a session ended stops it within one look. A turn ends
 * for the fleet chat too (its stop) when no relay takes it in 30 s, when the fleet chat stops, at ten minutes, and at a
 * sign-out; once its answer ends, no tool call is taken for it.
 */
import { CHAT_TEXT_MAX } from "../chat-service.mjs";
import { scrubDeep } from "../chat-scrub.mjs";
import { CHAT_SPENT_PART } from "./chat-parts.mjs";
import { proposedViewAsk } from "./chat-proposed-view.mjs";

/** How often a person's open answer is looked at, and the longest it is waited for. */
export const CHAT_POLL_MS = 150;
export const CHAT_ANSWER_MAX_MS = 600_000;
/** The answers one person may have open at once. */
export const CHAT_OPEN_PER_PERSON = 2;

/** The page's words for each way a turn ends without its answer. */
export const CHAT_FAIL_WORDS = Object.freeze({
  busy: "The Assistant is answering other messages; send it again in a moment.",
  "no-setup": "The Assistant had not been given its tools yet; send it again.",
  "bad-turn": "That message could not be read by the Assistant.",
  stopped: "Stopped.",
  model: "The model refused or could not be reached (its day hold or its list may stop it).",
  error: "The Assistant could not finish this answer.",
  // Issue #1252: OpenAI refused the model: a ChatGPT sign-in reaches only the models of its Codex catalog.
  // Issue #1292: no resident list draws the fleet chat, so its entry is found from its page, linked under Settings.
  "model-not-offered": "The Assistant's model is not one its ChatGPT sign-in offers. Change its entry to a model the sign-in offers (doctor lists them); its resident page is linked under Settings.",
  stale: "The Assistant took too long to pick this up; send it again.",
  "console-unavailable": "The Assistant could not reach the console for its tools.",
  "console-not-local": "The Assistant does not run on the console's host.",
  "console-token": "The Assistant's worker could not make its console token.",
  "channel-closed": "The Assistant's container went away; it starts again on its own.",
  "no-answer": "The Assistant stopped answering this message.",
});

const sendJson = (res, status, body) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
};
/** A console with no Valkey client has no chat: every route says so. */
export const CHAT_NO_VALKEY = "this console has no Valkey client, so the Assistant cannot be reached";
const noChat = (ctx) => (ctx.deps.chat ? false : (sendJson(ctx.res, 503, { ok: false, error: CHAT_NO_VALKEY }), true));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function getChatSetup(ctx) {
  if (noChat(ctx)) return;
  return sendJson(ctx.res, 200, ctx.deps.chat.setup());
}

export async function postChatTool(ctx) {
  if (noChat(ctx)) return;
  const { turn, call, tool, input } = ctx.body ?? {};
  if (typeof turn !== "string" || typeof call !== "string" || typeof tool !== "string") return sendJson(ctx.res, 400, { ok: false, error: "a tool call is { turn, call, tool, input }" });
  return sendJson(ctx.res, 200, await ctx.deps.chat.tool({ turn, call, tool, input: input ?? {} }));
}

const open = new Map();
/** The longest a turn waits for its relay to say it took it (its first part, `data-queued`), and how often the fleet chat's state is read again. */
export const CHAT_PICKUP_MS = 30_000;
export const CHAT_STATE_EVERY_MS = 10_000;
export const CHAT_SIGNED_OUT = "You were signed out, so this answer stopped.";
export const CHAT_TOO_LONG = "The answer took longer than ten minutes, so it was stopped.";
export const CHAT_NOT_TAKEN = "The Assistant did not take this message, so it was not sent; send it again.";

export async function postChat(ctx) {
  if (noChat(ctx)) return;
  const { deps, session, res } = ctx;
  const person = session.name;
  const { text, conv = null, about = null, answer = null } = ctx.body ?? {};
  if (typeof text !== "string" || text.length > CHAT_TEXT_MAX) return sendJson(res, 400, { error: `a message is text of at most ${CHAT_TEXT_MAX / 1024} KiB` });
  // Issue #1235: an answer to a form card, `{ call, keys }` or `{ call, roles }`, judged against the conversation.
  if (answer !== null && (typeof answer !== "object" || Array.isArray(answer) || JSON.stringify(answer).length > 4096)) return sendJson(res, 400, { error: "an answer is { call, keys } or { call, roles }" });
  // Every count is taken before the first wait and given back once, on whichever path ends this request, so two posts at
  // once cannot pass a limit together and a refusal leaves no slot held.
  if ((open.get(person) ?? 0) >= CHAT_OPEN_PER_PERSON) return sendJson(res, 429, { error: "two answers are already coming for you; wait for one" });
  if (deps.streams && deps.limits && deps.streams.open >= deps.limits.streamsTotal) return sendJson(res, 429, { error: "the console holds as many live streams as it allows; close a tab and try again" });
  if (deps.sessions?.streamAcquire && !deps.sessions.streamAcquire(session.id)) return sendJson(res, 429, { error: "this token's sign-ins hold as many live streams as it allows; close a tab and try again" });
  open.set(person, (open.get(person) ?? 0) + 1);
  if (deps.streams) deps.streams.open += 1;
  let unwatch = () => {};
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    unwatch();
    open.set(person, Math.max(0, (open.get(person) ?? 1) - 1));
    if (deps.streams) deps.streams.open -= 1;
    if (deps.sessions?.streamRelease) deps.sessions.streamRelease(session.id);
  };
  // From the first moment, so a page that goes while the turn is being started is known to have gone.
  let gone = false;
  res.on?.("close", () => {
    gone = true;
    release();
  });
  let started;
  try {
    // Issue #1292: with the person's role, which the fleet chat's reads for this turn are filtered by.
    started = await deps.chat.startTurn({ person, role: session.role, conv, text, about, answer });
  } catch {
    started = { refusal: "the console could not reach Valkey, so the message was not sent", status: 503 };
  }
  if (started.refusal) {
    release();
    return sendJson(res, started.status ?? 400, { error: started.refusal, ...(started.state ? { state: started.state } : {}) });
  }
  const { turn, conv: id } = started;
  // Issue #1219: the console names the answer, so the key a card's note carries (`<message id>:<tool call id>`) is the
  // one the kept answer gives. The fleet chat's stream starts with no message id: a page made one up, its note matched
  // no kept card, and on the next page the card was back, waiting, and could be confirmed a second time.
  const messageId = `m${turn}`;
  // The service may carry shorter times (a test's); the console's own has none.
  const timing = { pollMs: CHAT_POLL_MS, pickupMs: CHAT_PICKUP_MS, stateEveryMs: CHAT_STATE_EVERY_MS, answerMaxMs: CHAT_ANSWER_MAX_MS, ...(deps.chat.timing ?? {}) };
  // While this page shows the answer the fleet chat may make a write an agent may make alone; once it goes, none.
  if (!gone) unwatch = deps.chat.watch ? deps.chat.watch(turn) : () => {};
  // The session as the tokens file has it now, without moving its idle clock; a file or a device store that cannot be
  // read ends nothing (`unjudged`), as the hub judges an event stream.
  const signedIn = () => {
    let file = null;
    try {
      file = deps.readTokens?.()?.file ?? null;
    } catch {
      file = null;
    }
    if (file === null || !deps.sessions?.verdict) return true;
    return deps.sessions.verdict(session.id, file).ended === undefined;
  };
  if (!gone) res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive", "x-accel-buffering": "no", "x-vercel-ai-ui-message-stream": "v1" });
  const write = (part) => {
    if (!gone && !res.destroyed) res.write(`data: ${JSON.stringify(part)}\n\n`);
  };
  write({ type: "data-turn", data: { turn, conv: id }, transient: true });
  const began = Date.now();
  const until = began + timing.answerMaxMs;
  let after = "-";
  let taken = false;
  let stateAt = began;
  // Why the turn ended without an answer, kept in the conversation as the console's note, so a page opened on it later
  // never waits for an answer that will not come.
  let unanswered = null;
  // Issue #1364: what a stopped or failed answer had spent by then, where the runner says it: the conversation's total counts it.
  // One the console ended itself is counted with no amount: its money was spent, and nobody says how much.
  let unansweredUsage = null;
  let cutOff = false;
  let answering = false;
  // Ends the turn for the fleet chat too (its stop, and no more tool calls), with the page's words.
  const stop = async (words) => {
    await deps.chat.stopTurn({ person, turn }).catch(() => {});
    write({ type: "error", errorText: words });
    unanswered = words;
    cutOff = taken;
  };
  let ended = false;
  try {
    while (!ended) {
      if (!signedIn()) {
        await stop(CHAT_SIGNED_OUT);
        break;
      }
      const rows = await deps.chat.tail(turn, after).catch(() => []);
      for (const row of rows) {
        after = row.id;
        taken = true;
        if (row.k === "chunk" && row.d?.type !== "data-queued") answering = true;
        if (row.k === "chunk" && row.d?.type === CHAT_SPENT_PART) continue;
        else if (row.k === "chunk" && row.d && typeof row.d === "object") write(scrubDeep(row.d.type === "start" ? { ...row.d, messageId, messageMetadata: { at: Date.now() } } : row.d));
        else if (row.k === "done") {
          const message = row.d?.message;
          const spent = await deps.chat.finish({ person, conv: id, turn, usage: row.d?.usage ?? null, message: message && typeof message === "object" ? { ...message, id: messageId } : null }).catch(() => null);
          // Issue #1364: the page that shows the answer now gets its cost as the kept one has it.
          if (spent) write({ type: CHAT_SPENT_PART, data: spent });
          ended = true;
          break;
        } else if (row.k === "fail") {
          const words = CHAT_FAIL_WORDS[row.d?.reason] ?? CHAT_FAIL_WORDS.error;
          write({ type: "error", errorText: words });
          unanswered = words;
          unansweredUsage = row.d?.usage ?? null;
          // An answer that began and ended with no word of its cost: a model may have been paid, so the total is a floor from then on.
          if (unansweredUsage === null && answering) cutOff = true;
          ended = true;
          break;
        }
      }
      if (ended) break;
      const t = Date.now();
      if (!taken && t - began >= timing.pickupMs) {
        await stop(CHAT_NOT_TAKEN);
        break;
      }
      if (t >= until) {
        await stop(CHAT_TOO_LONG);
        break;
      }
      if (t - stateAt >= timing.stateEveryMs && deps.chat.state) {
        stateAt = t;
        const now = await Promise.resolve(deps.chat.state()).catch(() => null);
        if (now && now.running === false) {
          await stop(now.sentence ?? "The Assistant stopped, so this answer stopped.");
          break;
        }
      }
      await wait(timing.pollMs);
    }
  } finally {
    if (unanswered !== null) await deps.chat.finish({ person, conv: id, ...(unansweredUsage || cutOff ? { turn, usage: unansweredUsage } : {}), message: { id: `x${turn}`, role: "assistant", parts: [{ type: "data-console-note", data: { text: `No answer: ${unanswered}` } }] } }).catch(() => {});
    await deps.chat.endTurn?.(turn).catch(() => {});
    release();
    if (!gone && !res.destroyed) res.end("data: [DONE]\n\n");
  }
}

export async function postChatStop(ctx) {
  if (noChat(ctx)) return;
  const out = await ctx.deps.chat.stopTurn({ person: ctx.session.name, turn: ctx.body?.turn });
  return out.refusal ? sendJson(ctx.res, out.status ?? 400, { error: out.refusal }) : sendJson(ctx.res, 200, { ok: true });
}

export async function postChatNote(ctx) {
  if (noChat(ctx)) return;
  const out = await ctx.deps.chat.note({ person: ctx.session.name, conv: ctx.body?.conv, text: ctx.body?.text, key: ctx.body?.key ?? null, left: ctx.body?.left === true });
  // Issue #1221: with the person's cards still waiting, so the rail's count follows a confirm with no reload.
  return out.refusal ? sendJson(ctx.res, out.status ?? 400, { error: out.refusal }) : sendJson(ctx.res, 200, { ok: true, waiting: Number.isSafeInteger(out.waiting) ? out.waiting : null });
}

/**
 * The fleet chat's state, for the dock on every page (`chat-dock.mjs`): `{ state, waiting }`, as the chat page reads it.
 * `waiting` (issue #1221) is the person's cards still waiting, or null when it could not be read.
 */
export async function getChatState(ctx) {
  if (noChat(ctx)) return;
  const state = await Promise.resolve().then(() => ctx.deps.chat.state()).catch(() => ({ running: false, state: "unknown", sentence: "the Assistant's state could not be read, so whether it runs is not known" }));
  return sendJson(ctx.res, 200, { state, waiting: await chatWaitingOf(ctx.deps.chat, ctx.session.name) });
}

/** How long a page waits for the rail's count before it draws none (issue #1221): a slow Valkey never slows a page. */
export const CHAT_WAITING_READ_MS = 250;

/** The person's cards still waiting, read within `CHAT_WAITING_READ_MS`: a whole number, or null. */
export async function chatWaitingOf(chat, person, { ms = CHAT_WAITING_READ_MS } = {}) {
  if (typeof chat?.waiting !== "function") return null;
  let timer;
  // Not unref'd: it is cleared below whichever answers first, and holds the process at most `ms`.
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const n = await Promise.race([Promise.resolve().then(() => chat.waiting(person)), late]);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Issue #1292: the fleet chat's state for the dock's header as a page is drawn (`fleetChatState`, the residents read),
 * within `CHAT_WAITING_READ_MS`, read beside the rail's count so the page waits no longer: the state, or null when it
 * was not read in time or failed (the header then waits for the bundle's own read, never a guess).
 */
export async function chatStateOf(chat, { ms = CHAT_WAITING_READ_MS } = {}) {
  if (typeof chat?.state !== "function") return null;
  let timer;
  const late = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    const state = await Promise.race([Promise.resolve().then(() => chat.state()), late]);
    return state !== null && typeof state === "object" && !Array.isArray(state) ? state : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function getChatConversations(ctx) {
  if (noChat(ctx)) return;
  return sendJson(ctx.res, 200, { conversations: await ctx.deps.chat.conversations(ctx.session.name) });
}

export async function getChatConversation(ctx) {
  if (noChat(ctx)) return;
  const id = new URL(ctx.req.url, "http://console").searchParams.get("id");
  const conv = await ctx.deps.chat.conversation(ctx.session.name, id);
  return conv === null ? sendJson(ctx.res, 404, { error: "no conversation of yours has that id" }) : sendJson(ctx.res, 200, { conversation: conv });
}

/**
 * A view the Assistant proposed (issue #1328): the card its answer carries, drawn from what the project keeps now, for the person who
 * asks. It reads and answers markup of the console's own; adopting is that card's form, an act of the person's like any page's.
 */
export async function getChatView(ctx) {
  if (noChat(ctx)) return;
  const q = new URL(ctx.req.url, "http://console").searchParams;
  const ask = proposedViewAsk({ project: q.get("project"), view: q.get("view"), digest: q.get("digest") });
  if (ask === null) return sendJson(ctx.res, 400, { error: "a proposed view is named by project and view, and digest where it is known" });
  const draw = ctx.deps.actionDeps?.drawProposedView;
  if (typeof draw !== "function") return sendJson(ctx.res, 503, { error: "this console cannot draw a project's views" });
  try {
    return sendJson(ctx.res, 200, { html: await draw(ask, { readOnly: Boolean(ctx.deps.config?.readOnly) }) });
  } catch (error) {
    ctx.deps.log?.(`console: a proposed view could not be drawn for the Assistant (${/^[A-Za-z0-9_]{1,40}$/.test(String(error?.code)) ? error.code : "error"})`);
    return sendJson(ctx.res, 503, { error: "the proposed view could not be read; its project's page says more" });
  }
}

/** The routes, as the server's table takes them. */
export const CHAT_ROUTES = Object.freeze([
  { method: "GET", path: "/api/chat/setup", auth: "fleet-chat", write: false, handler: getChatSetup },
  { method: "POST", path: "/api/chat/tool", auth: "fleet-chat", write: false, readJson: true, handler: postChatTool },
  // A message writes nothing of the deployment's by itself, so a read-only console still answers: the body guards of a
  // write (Origin, JSON), no write. A write the fleet chat asks for is refused there by the console's own switch.
  { method: "POST", path: "/api/chat", auth: "operator", write: false, readJson: true, handler: postChat },
  { method: "POST", path: "/api/chat/stop", auth: "operator", write: false, readJson: true, handler: postChatStop },
  { method: "POST", path: "/api/chat/note", auth: "operator", write: false, readJson: true, handler: postChatNote },
  { method: "GET", path: "/api/chat/state", auth: "operator", write: false, handler: getChatState },
  { method: "GET", path: "/api/chat/conversations", auth: "operator", write: false, handler: getChatConversations },
  { method: "GET", path: "/api/chat/conversation", auth: "operator", write: false, handler: getChatConversation },
  { method: "GET", path: "/api/chat/view", auth: "operator", write: false, handler: getChatView },
]);
