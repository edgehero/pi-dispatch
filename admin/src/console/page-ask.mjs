/**
 * A kept page's ask (issue #1192, the WorkKeptPageCalm card): a page in the console's sealed frame posts a message,
 * and the console's own script opens that action's preview for the signed-in person, saying which page asked. The page
 * reaches the server only through that script, which names the page in one request header, `x-pi-dispatch-asked-by`,
 * as `/api/artifact`'s own query (`id=<run>&name=<file>[&host=]` or `resident=<name>&name=<file>[&host=]`), held here to
 * that route's rules before anything else is read.
 *
 * The page never confirms: what it can do is open a preview a person reads. So the preview names the page in the
 * attention colour, the ticket keeps it, and the confirm's audit row says it (`asked`). Two refusals on top of the
 * action's own (a project's custom view, issue #1329, is such a page: `project=<id>&view=<id>`): an agent session (an agent token opens no kept page, so no page of its can ask), and a setup action,
 * whose preview is not inert (it starts a provider's sign-in, and one carries a key).
 */
import { ARTIFACT_NAME_RE } from "@edgehero/pi-dispatch/artifacts-record";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { isProjectViewId } from "@edgehero/pi-dispatch/project-view";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { RUN_ID_RE } from "../read-model.mjs";
import { CHAT_CARD_CALL_RE } from "../chat-card.mjs";
import { residentNameRefusal } from "../residents-view.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

/** The request header that names the page that asked (lowercase, as Node hands headers). */
export const ASKED_BY_HEADER = "x-pi-dispatch-asked-by";
/** The longest header taken: a run id of 200, a name of 64 and a host of 64, encoded, with room. */
export const ASKED_BY_MAX = 512;
/** A fleet chat conversation's id, as the chat service makes them (`CHAT_ID_RE`). */
const CHAT_CONV_RE = /^[a-z0-9][a-z0-9-]{7,63}$/;


export const PAGE_ASK_MALFORMED = "the page that asked is not named as a kept file's page (one run id or one resident, one file name, at most one host) or a project's custom view; nothing was previewed";
export const PAGE_ASK_AGENT_REFUSAL = "a page's ask is a person's: an agent token opens no kept page";
export const PAGE_ASK_SETUP_REFUSAL = "a kept page may not ask for a setup action: its preview starts a sign-in";
/** A kept page's ask for an action that no page a job wrote may open (`PAGE_ASKABLE_ACTIONS`). */
export const PAGE_ASK_NOT_THIS = "a kept page cannot ask for this action: it is asked from the console's own page alone; nothing was changed";
/** Issue #1441: a fleet chat card's ask for an action that is a person's alone. */
export const CHAT_PERSON_REFUSAL = "this action is a person's alone, so no card of the Assistant opens it: make it on the console's own page; nothing was changed";
/** Issue #1359 (the owner's decision 2): a new automation the fleet chat proposes fills New automation's form, and is saved only there. */
export const CHAT_FILL_REFUSAL = "a new automation the Assistant proposes fills New automation's form and is saved there, so its card opens that form and confirms nothing; nothing was changed";
/** Issue #1364: a card's change is about a row of a file or a history, and that row holds another entry since the card was made. */
export const CHAT_CARD_MOVED = "what this card names has changed or moved since the card was made; ask the Assistant for it again; nothing was changed";
/** Issue #1191: a fleet chat card's ask that names no conversation id, or one that is not the person's. */
export const PAGE_ASK_CHAT_MALFORMED = "the conversation that asked is not named as one of the Assistant's (chat=<id>, with card=<call> for an answer card, or seen=<digest> for a row's); nothing was previewed";
export const PAGE_ASK_CHAT_NOT_YOURS = "no conversation of yours has that id, so it cannot have asked; nothing was previewed";

/**
 * The page a header names: null where the header is absent, `{ refusal }` where it is not one page, else
 * `{ id | resident, name, host, text }`, `text` the words the preview and the audit row say ("report.html, gh-9575's file
 * on mini1").
 */
export function askedByOf(raw) {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || raw === "" || raw.length > ASKED_BY_MAX) return { refusal: PAGE_ASK_MALFORMED };
  let params;
  try {
    params = new URLSearchParams(raw);
  } catch {
    return { refusal: PAGE_ASK_MALFORMED };
  }
  const keys = [...params.keys()];
  // Issue #1191: the fleet chat's card for a proposal names its conversation, `chat=<conv>`, alone. Its words on the
  // audit row are the conversation's, as on a write the fleet chat made alone (`fleet-chat:<conv>`).
  if (keys.length === 1 && keys[0] === "chat") {
    const conv = params.get("chat");
    if (!CHAT_CONV_RE.test(conv)) return { refusal: PAGE_ASK_CHAT_MALFORMED };
    return { chat: conv, name: "the Assistant", host: null, text: `fleet-chat:${conv}` };
  }
  // Issue #1364: a card about one row of a file names which entry it was made for, `chat=<conv>&seen=<digest>` (`seenOf`).
  if (keys.length === 2 && keys.includes("chat") && keys.includes("seen")) {
    const conv = params.get("chat");
    const seen = params.get("seen");
    if (!CHAT_CONV_RE.test(conv) || !/^[0-9a-f]{32}$/.test(seen)) return { refusal: PAGE_ASK_CHAT_MALFORMED };
    return { chat: conv, seen, name: "the Assistant", host: null, text: `fleet-chat:${conv}` };
  }
  // Issue #1292 (the owner's decision, 2026-12-07): an answer card names its conversation and its tool call, `chat=<conv>
  // &card=<call>`, each once: the preview judges the answer against the card the console drafted under that call.
  if (keys.length === 2 && keys.includes("chat") && keys.includes("card")) {
    const conv = params.get("chat");
    const card = params.get("card");
    if (!CHAT_CONV_RE.test(conv) || !CHAT_CARD_CALL_RE.test(card)) return { refusal: PAGE_ASK_CHAT_MALFORMED };
    return { chat: conv, card, name: "the Assistant", host: null, text: `fleet-chat:${conv}` };
  }
  // Issue #1329: a custom view's own page, `project=<id>&view=<id>`, each once.
  if (keys.length === 2 && keys.includes("project") && keys.includes("view")) {
    const [project, viewId] = [params.get("project"), params.get("view")];
    if (!isProjectId(project) || !isProjectViewId(viewId)) return { refusal: PAGE_ASK_MALFORMED };
    return { project, view: viewId, name: viewId, host: null, text: `${viewId}, a custom view of ${project}` };
  }
  const resident = params.getAll("resident").length === 1 && params.getAll("id").length === 0;
  const subject = resident ? "resident" : "id";
  if (keys.some((k) => k !== subject && k !== "name" && k !== "host") || params.getAll(subject).length !== 1 || params.getAll("name").length !== 1 || params.getAll("host").length > 1) return { refusal: PAGE_ASK_MALFORMED };
  const who = params.get(subject);
  const name = params.get("name");
  const host = params.get("host");
  if (!ARTIFACT_NAME_RE.test(name) || (host !== null && !WORKER_NAME_RE.test(host))) return { refusal: PAGE_ASK_MALFORMED };
  if (resident ? residentNameRefusal(who) !== null : !RUN_ID_RE.test(who)) return { refusal: PAGE_ASK_MALFORMED };
  const whose = resident ? `${who}'s page` : `${who}'s file`;
  return { ...(resident ? { resident: who } : { id: who }), name, host, text: `${name}, ${whose}${host === null ? "" : ` on ${host}`}` };
}

/** The preview's first line for a page's ask: which page asked, in the attention colour, and to check its choice. */
export function askedLine(asked, { undo = false, todo = false, look = false } = {}) {
  // Issue #1242: the Undo of what the fleet chat did alone, whose body the console kept itself.
  if (undo && typeof asked.chat === "string") return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Undo of what <b>the Assistant</b> did, in your conversation. Nothing else is put back.</span></span>`;
  // Issue #1292: an answer card's preview says the fleet chat drafted the answer, and that it is sent as the person's.
  // Issue #1470: a To do's is their word on what they did, and pi-dispatch cannot check it.
  if (todo && typeof asked.card === "string") return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Drafted by <b>the Assistant</b>, on its card in your conversation. It is kept as your word on this To do: check it is what you did.</span></span>`;
  // Issue #1674: a look at the goals sends nothing as the person's answer: its card holds what pi is asked.
  if (look && typeof asked.card === "string") return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Drafted by <b>the Assistant</b>, on its card in your conversation. It wrote what pi is asked: check it is what you mean.</span></span>`;
  if (typeof asked.card === "string") return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Drafted by <b>the Assistant</b>, on its card in your conversation. It is sent as your answer, given through the Assistant: check it is what you mean.</span></span>`;
  if (typeof asked.chat === "string") return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Asked by <b>the Assistant</b>, in your conversation. It chose what this does: check it is what you mean.</span></span>`;
  return html`<span class="ap-ask">${ui.icon("attention", { size: "sm" })}<span>Asked by <b>${asked.name}</b>, ${asked.text.slice(asked.name.length + 2)}. The page chose what this does: check it is what you mean.</span></span>`;
}
