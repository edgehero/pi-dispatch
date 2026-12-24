/**
 * The fleet chat on every page (issue #1191; the WorkAssistant card since #1364): the top bar's chat button
 * and the dock beside the page, drawn by the shell for an operator on a console whose triggers file declares a fleet
 * chat (one resident entry with `console: true`). A console with none draws neither, so nothing on its pages moves.
 *
 *   THE DOCK'S MODE. `open` (docked on the right, beside the page), `overlay` (over the page, larger, the page dimmed
 *   beneath) or `closed` (a narrow rail with the chat button). The person's choice is kept in this browser in a cookie
 *   that names them, `pd_chat_dock=<person>:<mode>`, read by the server as it draws a page, so a page is drawn in its
 *   mode with nothing moving after it loads; a cookie that names another person (another sign-in in this browser) is no
 *   choice of this one's. No choice is `open`, as the card decides. Not a secret and not a session: the console's own
 *   script writes it (`script.mjs`), and nothing but the dock's look depends on it.
 *   WHAT THE SHELL DRAWS. The dock's frame: its title, the mode switch (Sidebar, Overlay, Page) and Close. The browser
 *   bundle (`chat-client.mjs` `mountDock`) fills its body with the person's latest conversation when it opens, the page
 *   as its context.
 *   THE RAIL'S COUNT (issue #1221). The person's cards still waiting across their conversations (`waitingKeys`), drawn
 *   on the rail beside its button as a count with its words for a screen reader, and nothing at zero or when it could
 *   not be read. The bundle keeps it current after a confirm or an answer (`setDockWaiting`), with the same markup.
 *   ITS STATE (issue #1292). The fleet chat is in no resident list, so its header says its state where people meet it:
 *   running, paused, stopped and the rest of `fleetChatState`'s states, today's spend and its day hold
 *   (`chatStateLine`), read with the rail's count as the page is drawn (the residents read, within the same bound) and
 *   drawn again by the bundle from each state it reads (`setDockState`), with the same markup. A state not read in time
 *   leaves the line empty and hidden until the bundle's read, never a guess.
 */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { waitingWords } from "./chat-parts.mjs";
import { treeHtml } from "./chat-tree-html.mjs";
import { stateLineTree } from "./chat-view.mjs";

export const CHAT_DOCK_COOKIE = "pd_chat_dock";
export const CHAT_DOCK_MODES = Object.freeze(["open", "overlay", "closed"]);
const PERSON_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;

/** The person's dock mode from the request's cookies: their own choice, else `open`. */
export function dockModeOf(cookieHeader, person) {
  if (typeof cookieHeader !== "string" || typeof person !== "string" || !PERSON_RE.test(person)) return "open";
  for (const part of cookieHeader.split(";")) {
    const at = part.indexOf("=");
    if (at === -1 || part.slice(0, at).trim() !== CHAT_DOCK_COOKIE) continue;
    let value;
    try {
      value = decodeURIComponent(part.slice(at + 1).trim());
    } catch {
      continue;
    }
    const sep = value.lastIndexOf(":");
    if (sep === -1 || value.slice(0, sep) !== person) continue;
    const mode = value.slice(sep + 1);
    if (CHAT_DOCK_MODES.includes(mode)) return mode;
  }
  return "open";
}

/** Whether the triggers file declares a fleet chat: a resident entry with `console: true`. A file not read declares none. */
export function fleetChatDeclared(residents) {
  try {
    const block = typeof residents?.block === "function" ? residents.block() : null;
    return Boolean(block?.entries && Object.values(block.entries).some((e) => e?.console === true));
  } catch {
    return false;
  }
}

/**
 * Ask pi (issue #1356, the WorkShell card): the dock's toggle, a link to the chat page where no script runs. Drawn twice,
 * as the card draws it: in the top line (`wf-askbtn`, a small button) and at the sidebar's foot (`side`, `wf-ask`). Both
 * toggle the one dock, and the script keeps both `aria-expanded` in step. On the chat page itself it marks the page.
 */
export function chatButtonHtml({ mode = "open", here = false, side = false } = {}) {
  const state = here ? html` aria-current="page"` : html` aria-expanded="${mode === "closed" ? "false" : "true"}"`;
  return side
    ? html`<a class="wf-ask" href="/chat" data-chat-dock-toggle${state}>${ui.icon("comment")}<span>Ask pi</span><kbd data-chat-keys>⌘K</kbd></a>`
    : html`<a class="btn btn--sm wf-askbtn" href="/chat" data-chat-dock-toggle${state}>${ui.icon("comment", { size: "sm" })}Ask pi</a>`;
}

/** The rail's count's element id, which its button names with `aria-describedby` while a count is drawn. */
export const CHAT_WAITING_ID = "fc-dock-waiting";

/** The rail's count (issue #1221): `n` cards waiting in the attention tone, with its words; nothing at zero or for null. */
export function dockWaitingHtml(n) {
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return html`<span id="${CHAT_WAITING_ID}" class="fc-dockbar__waiting" data-chat-waiting>${ui.count(n, "attention", { label: waitingWords(n) })}</span>`;
}

/**
 * The Assistant's head (the WorkAssistant card), over the dock and its own page alike: its name and state (`stateLineTree`: the word,
 * and today's money against its day hold; empty and hidden for a state not read, never a guess), how it is shown, New, and Close where
 * it can be closed. On its own page Sidebar and Overlay lead back to the page the person came from, with the Assistant so (`script.mjs`).
 */
export function chatDockHeadHtml({ state = null, mode = null, page = false, modes = true } = {}) {
  const pressed = (on) => html` aria-pressed="${on ? "true" : "false"}"`;
  const way = (m, label) => (page ? html`<button type="button" data-chat-go="${m}"${pressed(false)}>${label}</button>` : html`<button type="button" data-chat-mode="${m}"${pressed(mode === m)}>${label}</button>`);
  const here = page ? html`<button type="button"${pressed(true)}>Page</button>` : html`<a href="/chat" data-chat-page-link>Page</a>`;
  const fresh = page
    ? html`<a class="btn btn--sm btn--ghost" href="/chat" aria-label="New conversation">${ui.icon("plus", { size: "sm" })}New</a>`
    : html`<button type="button" class="btn btn--sm btn--ghost" data-chat-new aria-label="New conversation">${ui.icon("plus", { size: "sm" })}New</button>`;
  return html`<div class="as-h"><span class="wf-pi" aria-hidden="true">pi</span><div><h2 class="as-name">Assistant</h2>${treeHtml(stateLineTree(state))}</div>${page ? null : html`<button type="button" class="roundbtn wf-x" data-chat-mode="closed" aria-label="Close the Assistant" title="Close">${ui.icon("failed", { size: "sm" })}</button>`}</div><div class="as-bar">${modes ? html`<span class="seg as-modes" role="group" aria-label="Show the Assistant as">${way("open", "Sidebar")}${way("overlay", "Overlay")}${here}</span>` : null}${fresh}</div>`;
}

/** The dock's frame, in its mode; the bundle fills `[data-chat-dock-body]`. `about` is the page it is docked on. */
export function chatDockHtml({ mode = "open", about = null, canConfirm = true, waiting = null, state = null } = {}) {
  const aboutData = about === null ? null : html` data-chat-about="${encodeURIComponent(JSON.stringify(about))}"`;
  const count = canConfirm ? dockWaitingHtml(waiting) : null;
  return html`<aside id="fc-dock" class="fc-dockbar" data-chat-dock data-mode="${mode}" aria-label="Assistant"${aboutData}${canConfirm ? null : html` data-can-confirm="false"`}><div class="fc-dockbar__rail"><button type="button" class="roundbtn" data-chat-mode="open" aria-label="Open the Assistant" title="Open the Assistant (⌘K or Ctrl K)"${count === null ? null : html` aria-describedby="${CHAT_WAITING_ID}"`}>${ui.icon("comment")}</button>${count}</div><div class="fc-dockbar__in">${chatDockHeadHtml({ state, mode })}<div class="fc-dockbar__body" data-chat-dock-body><p class="as-line">The Assistant opens here when its script has loaded.</p></div></div></aside><div class="fc-dockbar__scrim" data-chat-mode="open" aria-hidden="true"></div>`;
}
