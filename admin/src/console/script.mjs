import { WEEK_PHOTO_LARGE, WEEK_PHOTO_MAX_BYTES } from "../progress-view.mjs";
import { PICKED } from "./panels/setup-talk.mjs";
import { MAX_MODEL_WEIGHT } from "@edgehero/pi-dispatch/model-ref";
import { TODO_PHOTO_MAX_BYTES, TODO_PHOTO_MAX_SIDE, TODO_PHOTO_REFUSALS } from "@edgehero/pi-dispatch/todo-photo";
import { TASK_PICTURES_MAX, TASK_PICTURE_DRAWN_SIDE } from "@edgehero/pi-dispatch/task-pictures";
import { TASK_PICTURE_PATH, TASK_PICTURE_REFUSALS } from "../task-picture-view.mjs";
import { GIVEN_DROP_PATH, GIVEN_PATH, GIVEN_PIECE_PATH, GIVEN_REFUSALS } from "../given-view.mjs";
import { GIVEN_FILES_MAX, GIVEN_FILE_MAX_BYTES, GIVEN_THING_MAX_BYTES } from "@edgehero/pi-dispatch/given";
import { GIVEN_TEXT_MAX } from "@edgehero/pi-dispatch/given-text";
import { TIMELINE_ZOOMS } from "./timeline.mjs";
import { historyBrowser, timelineLocalTime } from "./history-browser.mjs";
import { VIEW_HEIGHT_EVERY_MS, VIEW_HEIGHT_MAX, VIEW_HEIGHT_MIN, VIEW_NUMBERS_EVERY_MS } from "./project-view-snapshot.mjs";
import { CAME_BACK_DONE } from "@edgehero/pi-dispatch/came-back";
import { DONE_WHEN_HEADING, textRows } from "@edgehero/pi-dispatch/finish-line";
import { GOAL_UNTITLED, goalSaid } from "./goal-said.mjs";
import { GOAL_SAME_WORDS } from "./panels/same-tasks.mjs";
import { timeWords } from "./when.mjs";
/**
 * The console's one browser script, served from `/static/console.js` (issue #640). A string module rather than a file
 * beside the bundle: `dist/console.mjs` ships as one file, and a script read from disk at runtime would need a second
 * artifact the bundle could lose. The CSP's `script-src 'self'` accepts it because it arrives from a URL on this
 * origin; nothing here is ever inlined into a page.
 *
 * EVERY STATE IS THE SERVER'S MARKUP (issue #737). Each sign-in notice, link-page state, live note, the
 * confirm slot's previewing skeleton and the kept-still note is drawn by the server, hidden but the one it chose; the
 * preview, no-change, refusal and bulk-result bars come as `html` in the JSON answer. This script only says which shows
 * (`hidden`), writes text through `textContent`, sets attributes, and moves the one confirm slot. So every state can be
 * pinned as a golden and measured by the width check, and `console-client-states.test.mjs` holds that the script shows
 * the right one. The closed lists it switches on are written in as JSON from their one source (`session-ends.mjs`,
 * `confirm-view.mjs`, `shell.mjs` `LIVE_NOTES`), never copied. Three sentences are this script's own, exported from
 * this module and written in the same way (issue #737): the sign-in's `gaveup` notice (a copy of the
 * server's `unreachable` notice with `SIGN_IN_GAVE_UP` as its text), the sign-out that was not confirmed
 * (`SIGN_OUT_UNCONFIRMED`, a small banner built with `createElement` and `textContent`, its tile holding a copy of the
 * sign-out button's own icon, as every server banner has its tile) and the stale note's tokens-file sentence
 * (`STALE_TOKENS_BODY`, its command in the code face as `kit.mjs` `withCode` draws a backticked run, built as nodes).
 * Each is text through `textContent` or `createTextNode`, never markup.
 *
 * A PAGE ACTS ONLY AS THE PERSON IT WAS DRAWN FOR (issue #737): the sidebar's `.wf-me` carries the session's `data-name`
 * and `data-role`, and every request this script makes on the session's behalf says that person (`<name>.<role>`): the
 * page stream in the `as` query parameter, every preview and confirm in the `x-console-as` header (`session-ends.mjs`
 * `PERSON_PARAM`, `PERSON_HEADER`). The server refuses a request whose person is not the cookie's session (a stream
 * 401, a write 409 with the bar's own refusal), so a browser that signed in as someone else in another tab can neither
 * stream that person's panels into this page nor preview or confirm as them under this page's bar; and a probe whose
 * answer names anyone else goes to `/login?ended=switched`, as the 409 bar's Look again does. A page that does not say
 * who it is sends no person, and is never reloaded into one.
 *
 * AN ANSWER THAT IS NOT A WRITE'S OWN IS NEVER ITS SENTENCE IN THE SLOT. A 401 from a preview or a confirm, or a stream
 * the browser closed, is a session that ended or a browser that is someone else's
 * now, whatever the request was: each goes through the one probe (below) and its `toLogin`. A write's 401 first puts
 * `CONFIRM_SIGNED_OUT` (`confirm-view.mjs`: nothing was changed, and the console is being asked) in the slot that asked,
 * never the answer's own text, so a slot whose probe waits on a stream's question never stays on its skeleton. A write's
 * 503 for a tokens file the console cannot use comes with the bar the server draws for it, as every refusal of a write
 * does.
 *
 * What it does, per page (`data-page` on the body):
 *   - both sign-in pages, first: every `[data-reveal]` element loses `hidden` (issue #737). The server draws what works
 *     only with this script (the token form, the link page's states) hidden with `data-reveal`, so a browser without
 *     script shows the noscript sentence alone.
 *   - `login`: submits the token as JSON (a form-encoded POST is refused by the server) and clears the field at once;
 *     the token is held in this closure only, for the retries. Since issue #882 the Sign-in code form beside it does the
 *     same with the code as typed, to `/login/typed-code`; either submit is an attempt. The answer's status picks one notice
 *     (`NOTICE_OF_STATUS`; any other refusal is `other`, with the server's sentence through `textContent`), shown alone
 *     in `#notice`. A post that reaches nothing shows `unreachable` and is posted again every `RETRY_MS`, so the page
 *     stays instead of turning into the browser's error page, until any answer comes or the attempt has made
 *     `SIGN_IN_TRIES_MAX` posts or run `SIGN_IN_RETRY_FOR_MS` (whichever is first; judged before each post goes out, so
 *     the last one leaves inside the 60 s): then the token is dropped, the field cleared, and the `gaveup` notice
 *     (`SIGN_IN_GAVE_UP`, the script's sentences in a copy of the server's `unreachable` notice) asks for another press.
 *     A new submit stops the loop, and an older attempt's answer does nothing.
 *   - `login-code`: reads the one-time code from `location.hash`, drops the fragment from history with
 *     `history.replaceState` BEFORE posting it (so the back button and a session restore cannot replay it), then posts
 *     it. The code travels in the fragment because a fragment never reaches the server's request line, a log or a
 *     Referer. A fragment `#<code>&next=<path>` (issue #708) also names the page to land on: it is posted beside the
 *     code, the server answers the page it accepts (`returnPathOf`, one of this console's own pages, else `/`), and
 *     the script navigates there only if the answer is also one of `PAGES`' paths (`ownPage`), never anywhere else.
 *     The card's states (`[data-link-state]`): the state the server drew (`wait`; a panel golden draws the others) is
 *     the one `data-reveal` shows, and the script moves off it only for a reason: `nocode` for a fragment with no code,
 *     `used` for a refusal that spent or refused the code, or `expired` when a 401 says so (a 401 is the link's own; a 503 or 500 comes after the
 *     server took it, so a new link is the way on, and the notice above says why). After `nocode` or a 401 it asks /api/whoami, and a 200 moves it to
 *     `signed-in`, since a browser already in has no use for a new link. A 429 is the sign-in limiter's,
 *     answered before the code is read: the link was not tried, so the state stays and the `rate` notice says to wait.
 *     A post that reaches nothing keeps the state as it is, shows `unreachable` and posts the same code again every
 *     `RETRY_MS`, under the token's cap; past it the page shows `used` (the link has expired by then) and the `gaveup`
 *     notice, and holds the code no more. A new link pasted into the same tab (only its fragment changes, so no page
 *     loads: `hashchange`) loads the page again, which reads and posts the new code.
 *   - every signed-in page: the sign-out button (`#logout`), which marks this tab as signing out first, so the
 *     `elsewhere` end its own sign-out sends its streams is not mistaken for another tab's. Only the console's 200 goes
 *     to `/login`; any other answer, none, or none within `SIGN_OUT_TIMEOUT_MS`, keeps the page and says the sign-out
 *     was not confirmed (`SIGN_OUT_UNCONFIRMED`, a banner this script adds after the title bar, as an alert, once
 *     however often Sign out is pressed). A 200 that comes after that still goes to `/login`: it is the sign-out. Each
 *     press clears the one before it (its timer, and what its answer would say), so an earlier press can never end the
 *     signing out of a later one still waiting for its own answer.
 *   - the SHELL (issue #737, `shell.mjs`): the theme button (`[data-theme-toggle]`, drawn hidden) is shown where the
 *     page can be re-themed and cycles the system's theme, light and dark: it sets or removes `data-theme` on `<html>`
 *     and the `color-scheme` meta's content, and writes the `pd_theme` cookie (`theme.mjs`) the server draws the next
 *     page from. It reads the current choice from `<html data-theme>` (what the server drew), never from
 *     `document.cookie`; the sign-in pages carry the button too. In the one shell (issue #1356) the button is an item
 *     of the person menu (`details.wf-menu`), whose word under it says the choice, and the menu closes on Escape, a
 *     click elsewhere or focus leaving it. The theme button keeps its space while hidden (`SHELL_CSS`), so showing it
 *     moves nothing. A command box's Copy button
 *     (`[data-copy]`, drawn hidden) is shown, on load and in each swapped panel, only where the clipboard can be
 *     written (`navigator.clipboard` in a secure context), and copies the text of its box's `<code>`.
 *   - the RUNS page (issue #737, PR 4): the search field `#q` (`kit.mjs` `SEARCH_ID`) takes the focus when the page
 *     opens at `#q` (`shell.mjs` `SEARCH_HREF`) and when the fragment changes to it. Every `form.filterbar` (the audit log's too)
 *     sends only its fields in use: its empty fields are disabled while the browser reads the form and enabled a tick
 *     later; without the script they are sent empty, which the page reads as no filter.
 *   - a LIVE page (issue #641; `data-live` on the body): opens `/api/events?page=<data-live>&<data-query>` with
 *     `EventSource`. An `event: panel` carries `{id, html}`, and its html replaces the inner HTML of the element with
 *     that id ONLY when that element carries `data-panel`: the server renders and escapes the fragment (the same
 *     renderer as the page load), and the guard keeps a message from aiming at any other element. The live pill
 *     (`#live-status`) says Live, Reconnecting, Not live or Signed out (`shell.mjs` `LIVE_STATES`: its classes, which
 *     pick the dot or the state's glyph the server drew, its word in `[data-live-word]` through `textContent`, and the
 *     sentence in its title, removed where a state has none), and `#live-note` shows one of the server's notes
 *     (`LIVE_NOTES`: retry, limit, out, stale). `EventSource` reconnects a dropped stream by itself and resends
 *     `Last-Event-ID`; the pill says Reconnecting meanwhile. A stream the browser CLOSED (a 429 over the stream limit,
 *     a 401, a 503) is never retried by it, and the three need different words, so the script asks `/api/whoami`
 *     (`probe`): a 200 that names another person than the page's is this browser signed in as someone else
 *     (`/login?ended=switched`: the server refuses this page's stream as its own, see above), a 200 that names the page's
 *     is the stream limit (Not live, the limit note), a 401 is a session that ended (sign-in, with the answer's `ended`
 *     reason), and a 503 or no answer keeps the page and asks again every `RETRY_MS` (the retry note), reloading once
 *     the console answers. One question is out at a time, and its answer settles every caller that asked meanwhile (the
 *     page's stream, the transcript's, a write's 401): a 200 for the page's person that is the stream limit is said on
 *     every stream the browser has closed, so two streams closed together both say it, whichever asked first.
 *     `event: end` carries `{ended}` (`STREAM_ENDS`), read by one handler for the page and the transcript streams: `shutdown` (the console stopped) keeps the page and probes after a wait, a 401
 *     then meaning the console no longer knows the sign-in (`restart`); `elsewhere` (this browser signed out, or signed
 *     in again, in another tab) probes too after the same wait, since the browser may be storing a newer cookie; any
 *     other reason, or none, goes to `/login?ended=<reason>` (`toLogin`, a member of `ENDED_REASONS` only, else plain
 *     `/login`). A probe's 200 reloads only when it names the person the page was drawn for (`.wf-me`'s `data-name` and
 *     `data-role`), else it goes to `/login?ended=switched`. The tab that is signing out ignores every end.
 *     `event: stale` (the hub could not read the deployment's data, or with `what: "tokens"` its tokens file, and kept
 *     the panels as they were) dims `<main>` (`main.stale`) under the stale note with the time last seen (`<time
 *     data-since>`, local as below; a stale with no time, as a lone tab's reconnect gets, keeps the time an earlier
 *     stale gave), its sentence the server's or, for the tokens file, `STALE_TOKENS_BODY`; `event: fresh` undoes both,
 *     `event: unread` (issue #962: the panels the hub sends next say themselves what could not be read, a failed
 *     load's or a snapshot's with a part missing) dims nothing, shows no note and takes a stale's dimming back, since
 *     those panels are drawn now. While either holds, and from the first byte on a page the server drew so (the pill's
 *     `data-unread`), an open stream marks the pill `held` (Not live, with its own sentence) where it would mark Live;
 *     `fresh` takes that back. While a stale holds, the navigation's Parked count is hidden too.
 *     Nothing else undoes a stale: the hub tells every page stream its state first (`live.mjs`), so a stream that opens again
 *     says whether its page is current before it sends a panel, and opening is no sign either way (issue #737). The
 *     script only takes back what it showed, so a state the server drew (a panel golden's) stays as drawn.
 *   - SPEND'S PAGES (`insights`, `insights-…`) and the MAP (`automation-map`): `FIT_JS` (text-fit.mjs, the one label fitter)
 *     shortens a drawn label that runs past its box and adds a `<title>` through the DOM.
 *   - the ACTION FORMS (issue #642; `form[data-action]`, drawn for an operator only): one handler, delegated from the
 *     document so a form a live panel swapped in works too. Submit reads the form's named controls into JSON (`data-type`
 *     says how: `int`, `json`, `list`, a checkbox is `true`; a blank control is left out) and posts it to
 *     `/api/act/<data-action>/preview`. THE CONFIRM SLOT (`#confirm-slot`, `confirm-view.mjs`): one per page, drawn
 *     by the server after the content, hidden, holding the previewing skeleton (read once, `skeleton`). A submit moves
 *     it after the card that asked (`slotAnchor`: the form's panel, else its banner, lifted out of the panel's
 *     card grid so the preview remains a full-width bar, using every layout grid marked
 *     `data-slot-after`, so it is never a grid's cell; else the part of a long panel that says the slot goes under it,
 *     `data-slot-here`, the open task's; or above the lanes, which say so with `data-slot-above`, the Tasks board's), never
 *     inside a table cell, and inside a panel only there,
 *     titles it "Previewing: <the button's words>" with Confirm disabled, and shows it, scrolled into view by the least
 *     move (`scrollIntoView`, block nearest), the focus on its title (issue #737: the slot can sit a screen away from
 *     the button); every fill while it is open scrolls it into view again, since an answer is taller than the skeleton
 *     it replaces and its Confirm would otherwise land below the fold. In view is clear of the phone's tab bar, and a
 *     slot taller than the window shows its foot, where its buttons are (`slotInView`); no other change this script
 *     makes to the page while the slot shows moves it in the window (a panel swapped, the kept-still note, a live note,
 *     the sign-out banner: `outside`); an answer that replaces what held the focus gives it to the new title, and takes
 *     none that was elsewhere; and closing it gives the focus back to the button that opened it, else, where a swap
 *     replaced that button, to the button of the form with the same action and the same hidden fields in the swapped
 *     card, else to the card that asked, when the focus was in the slot. The answer's `html`
 *     (server-rendered and escaped, like a panel: the preview, no-change or refusal bar) is put in the slot and nowhere
 *     else. Its buttons are one delegated listener: `[data-confirm]` posts the ticket (held in this closure only) to
 *     `/api/act/<name>/confirm`; `[data-cancel]` and `[data-close]` put the skeleton back and hide the slot;
 *     `[data-again]` previews the same form again and waits for a Confirm, whatever the form; `[data-reload]` reloads, except under a bar whose answer names
 *     `ended` (the person refusal's `switched`), where it goes to `/login?ended=<it>`. `[data-expires]` counts down the
 *     ticket's life (its value in ms, from when the bar arrived), and at 0 Confirm is disabled. An answer with no `html`
 *     (a proxy's error page, no answer at all) shows a sentence in the skeleton's `[data-slot-message]` through
 *     `textContent`, and so does a 401, with `CONFIRM_SIGNED_OUT` as it is asked about (see above); a confirm that got
 *     no answer says `CONFIRM_NO_ANSWER` and is never sent again, since a ticket is single use and the change may have
 *     been made. A confirm with jobs refused shows the bulk results bar; any other success reloads the page, whose
 *     banner then names the change.
 *   - while a form is in use (the slot open for its panel, a field, never a button, focused or changed, its editor
 *     open; a write's form or, since PR 4 of issue #737, a filter bar, a list in it changed too), a live panel holding it
 *     is NOT swapped, so an update cannot wipe a half-made change. The newest html waits
 *     (`pending`), the panel gets the server's kept-still note once (a copy of `<template id="held-note">`, which the
 *     shell draws on every live page for every role, as its first child), and the update is applied when the hold
 *     ends: Cancel or Close, or focus leaving a field that holds no change (a tick later, once focus has landed); a
 *     changed field holds its panel until it is applied (a filter bar's Apply loads the page anew), or set back as it
 *     was drawn and left. A swap never drops the focus: one that held it goes to the same form's button in the new
 *     markup, else a link to the same place, else the panel.
 *   - the run page's LIVE TRANSCRIPT (issue #747; `[data-transcript]`, drawn for an operator only): uses
 *     the page's one `EventSource`. Each `event: entry` carries `{html}`, server-rendered and
 *     escaped, which is APPENDED to that one element (`insertAdjacentHTML("beforeend")`) and nowhere else. The view
 *     follows the bottom unless the operator has scrolled up. Issue #1201: a tool result that names its call
 *     (`data-call`) is moved into that call's entry (`pairCalls`), a failed one opened with its arguments, and
 *     `[data-transcript-failed]` counts the failed calls and steps to each. `[data-transcript-status]` says "live", "reconnecting",
 *     "ended (<outcome>)", "not live" or "signed out", through `textContent`. `event: tdone` ends the transcript only;
 *     the page connection keeps receiving panels. `event: end` is the session handler (above). A dropped stream reconnects by
 *     itself and resends the last entry's id as `Last-Event-ID`, so nothing is appended twice. One the browser closed
 *     (a 401, a 429, a 503) is asked about with the page stream's probe, saying "reconnecting" on its own line while it
 *     asks: a 401 or another person goes to sign-in, and only a 200 for the page's person is the stream limit,
 *     said on both the page's pill and its transcript status.
 *   - every page's TIMES (issues #710, #1325): each `<time datetime>` the server drew in UTC is written again in the
 *     reader's own zone, by the one rule both follow (`when.mjs` `timeWords`, served here as code): an age for what
 *     happened in the last 7 days, the instant whole where `data-time` says so, its `title` the instant in UTC. On load,
 *     inside each panel a live update swaps in, and each half minute (`keepTimes`), so an age goes on being true on a
 *     page left open. Only the text of the `<time>` is written, and only where it changed, so the focus, a fold and a
 *     popover stay as they are. Without the script a page reads what the server wrote, its zone named.
 * Server text is shown with `textContent`, never as markup. The markup writes are exactly four, all of server-escaped
 * fragments into elements the server marked for them (including the hypothetical checker result): the slot's (`fillSlot`: an answer's `html`, or the skeleton put
 * back), the panel swap (`swapPanel`, behind `data-panel`) and the transcript append.
 *
 * Every browser global past the DOM is checked before it is used (`fetch`, the timers, `requestAnimationFrame`), and
 * nothing calls `fetch` while the page loads: the tests run this script under stubs, where a global they did not stub
 * would be Node's own (its `fetch` reaches the network).
 */
import { PR_ACTIONS } from "@edgehero/pi-dispatch/triggers";
import { CONFIG_FIX_ACTIONS, PAGE_ASKABLE_ACTIONS } from "./actions.mjs";
import { ASKED_BY_HEADER } from "./page-ask.mjs";
import { RESIDENT_NAME_RE } from "@edgehero/pi-dispatch/container-names";
import { WORKER_NAME_RE } from "@edgehero/pi-dispatch/config";
import { RUN_ID_RE } from "../read-model.mjs";
import { SET_WORDS, setTakeLabel } from "./question-set-part.mjs";
import { BECAUSE_RUN_PATH_SOURCE, OLD_PAGE_ANCHORS, OLD_PANEL_ANCHORS, OLD_PROJECT_ANCHORS, PAGE_PATHS, PAGE_PATTERNS, hrefOf } from "./addresses.mjs";
import { FIT_JS } from "../text-fit.mjs";
import { MIX_CHAR, MIX_LABEL, MIX_STEP, MIX_WIDEST } from "./pool-mix.mjs";
import { AT_ONCE_WAITS, CONFIRM_NO_ANSWER, CONFIRM_SIGNED_OUT, CONFIRM_SLOT_ID } from "./confirm-view.mjs";
import { PAGES } from "./pages.mjs";
import { APPROVAL_WAIT_MS } from "./approve-dialog.mjs";
import { RUN_PATH_LINK_RE } from "./run-path.mjs";
import { ENDED_REASONS, NOTICE_OF_STATUS, PERSON_HEADER, PERSON_PARAM, STREAM_ENDS, STREAM_SHUTDOWN } from "./session-ends.mjs";
import { SEARCH_ID } from "./kit.mjs";
import { LIVE_NOTES, LIVE_STATES, LIVE_UNREAD_ATTR, NAV_HEALTH_ID, NAV_PARKED_ID, NAV_PROJECTS_ID, SEARCH_HREF } from "./shell.mjs";
import { SYSTEM_SCHEME, THEME_COOKIE, THEME_COOKIE_MAX_AGE_SEC, THEME_COOKIE_SAME_SITE, THEME_LABELS, THEMES, TIMES_COOKIE } from "./theme.mjs";
import { GATEWAY_CONSOLE_SCRIPT } from "./gateway-console-script.mjs";
import { DOCK_NARROW_MAX } from "./chat-css.mjs";
import { PAGE_PHONE_MAX, windowWas } from "./shell-geometry.mjs";
import { TRANSCRIPT_QUIET_MS, TRANSCRIPT_WORDS } from "./transcript.mjs";
import { SAYS_NOTHING_CHANGED } from "../words.mjs";
import { NO_LIMIT_WORDS } from "../no-limit-words.mjs";
import { LOGIN_NOTICES } from "@edgehero/pi-dispatch/auth-login-frames";
import { INVITE_TTL_MS } from "./login-codes.mjs";
import { MCP_AUTH_WORDS } from "@edgehero/pi-dispatch/mcp-sign-in-view";
import { LOGIN_ENDED_WORDS } from "../sign-in-words.mjs";

/**
 * How long the page waits before it asks again, when the console did not answer (a sign-in post, a one-time link's
 * post, the probe after a stream closed). The live stream's own `retry:` (`server.mjs`) and the sentences that promise
 * it (`LIVE_STATES.retry`, `SIGN_IN_NOTICES.unreachable`) say the same 2 seconds; a test holds the four together.
 */
export const RETRY_MS = 2000;

/** How often a page left open says its ages again (issue #1325): twice a minute, so "2m ago" is at most half a minute behind. */
export const TIMES_EVERY_MS = 30_000;

/**
 * How long one sign-in attempt (a token's, or a one-time link's) keeps posting while nothing answers (issue #737), in
 * posts (the first and its retries, `RETRY_MS` apart) and in ms from its first post, whichever comes first. Past it
 * the page drops what it held for the retries, says so (`SIGN_IN_GAVE_UP`), and sends nothing more: posting a token
 * every 2 s forever, to whatever answers on the port when it comes back, is worse than asking for one press more. A
 * link has expired by then anyway (it lasts 60 s).
 */
export const SIGN_IN_TRIES_MAX = 30;
export const SIGN_IN_RETRY_FOR_MS = 60_000;

/**
 * The notice a sign-in page shows once an attempt stops (`SIGN_IN_TRIES_MAX`): the script's own sentences, set by
 * `textContent` into a copy of the server's `unreachable` notice (its tone and icon), with `data-notice="gaveup"`.
 */
export const SIGN_IN_GAVE_UP = Object.freeze({
  title: "Console not reachable",
  login: "Nothing more is sent, and this page no longer holds the token. Paste it and press Sign in again once the console is back.",
  // Issue #882: a typed code lasts 5 minutes, so it may still work: typed again, or a new one made, once the console is back.
  code: "Nothing more is sent, and this page no longer holds the code. Type it again once the console is back; a code lasts 5 minutes.",
  link: "Nothing more is sent, and a link lasts 60 seconds, so this one has expired. Ask for a new one once the console is back.",
  // Issue #882: a request to this computer's window, whose answer the page could not collect.
  approve: "Nothing more is sent. Press Sign in on this computer again once the console is back.",
});

/**
 * Issue #882: how often the page asks whether the host's window was answered, and when it stops asking with no answer
 * from the console: the window's own give-up (`APPROVAL_WAIT_MS`) and a little more.
 */
export const APPROVE_POLL_MS = 1500;
export const APPROVE_GIVE_UP_MS = APPROVAL_WAIT_MS + 15_000;

/**
 * How long a sign-out waits for the console's answer before it says it was not confirmed (a console that took the post
 * and never answered left the page with no word at all). The post is not taken back: a 200
 * that comes later still goes to sign-in.
 */
export const SIGN_OUT_TIMEOUT_MS = 10_000;

/**
 * What a page says when its sign-out was not confirmed (any answer but 200, none, or none within `SIGN_OUT_TIMEOUT_MS`):
 * it stays, since the session may still be live, and says so in a small failed banner the script adds after the title
 * bar, as an alert.
 */
export const SIGN_OUT_UNCONFIRMED = Object.freeze({
  title: "Sign-out not confirmed",
  body: "The console did not confirm it, so this browser may still be signed in. Press Sign out again.",
});

/**
 * The stale note's sentence when what the hub could not read is the console's tokens file (`event: stale` with
 * `what: "tokens"`, issue #737); for the deployment's data the server's own sentence (`LIVE_NOTES.stale.body`) stands.
 * The backticked command is drawn in the code face, as `kit.mjs` `withCode` draws the server's (a plain one broke as
 * "pi-/dispatch" at 375 px).
 */
/** The same note when what could not be read is this browser's remembered sign-in (issue #849): the device store, not the tokens file. */
export const STALE_DEVICE_BODY = "The console could not check this browser's remembered sign-in, so it shows nothing newer; this is the page as it was last seen. An operator should run `pi-dispatch doctor`.";
/** The offer's title once the console refused to remember this browser (issue #849): what happened, over the console's own reason. */
export const OFFER_REFUSED = "This browser was not remembered";

export const STALE_TOKENS_BODY = "The console could not read its tokens file, so it shows nothing newer; this is the page as it was last seen. An operator should run `pi-dispatch doctor`.";

export const CONSOLE_SCRIPT = `"use strict";
(function () {
  var page = document.body ? document.body.getAttribute("data-page") : null;
  // Issue #1259: the fixed paths, and a pattern for each page whose path carries its subject (/automation/triggers/3).
  var PAGE_PATHS = ${JSON.stringify(Object.values(PAGES).map((p) => p.path).filter((p) => !p.includes("/:")))};
  var PAGE_PATH_RES = ${JSON.stringify(PAGE_PATTERNS.map(([, re]) => re.source))}.map(function (s) { return new RegExp(s); });
  var RUN_PATH_LINK_RE = new RegExp(${JSON.stringify(RUN_PATH_LINK_RE.source)});
  var CONFIG_FIX_ACTIONS = ${JSON.stringify(CONFIG_FIX_ACTIONS)};
  // The console's outcome words (words.mjs, issue #710), written in from the one table: a stream's end says "refused",
  // never the record's "policy". An outcome not in it shows as itself.
  // The closed lists this script switches on, written in from their one source each (issue #737): why a session ended
  // (session-ends.mjs; the only reasons /login?ended= is ever given), what a stream's end may carry, which sign-in notice
  // a status selects, the confirm slot's id and its no-answer and signed-out sentences (confirm-view.mjs), and the live
  // notes the server draws (shell.mjs LIVE_NOTES).
  var ENDED_REASONS = ${JSON.stringify(ENDED_REASONS)};
  var STREAM_ENDS = ${JSON.stringify(STREAM_ENDS)};
  var STREAM_SHUTDOWN = ${JSON.stringify(STREAM_SHUTDOWN)};
  var PERSON_PARAM = ${JSON.stringify(PERSON_PARAM)};
  var PERSON_HEADER = ${JSON.stringify(PERSON_HEADER)};
  var NOTICE_OF_STATUS = ${JSON.stringify(NOTICE_OF_STATUS)};
  var CONFIRM_SLOT_ID = ${JSON.stringify(CONFIRM_SLOT_ID)};
  var CONFIRM_NO_ANSWER = ${JSON.stringify(CONFIRM_NO_ANSWER)};
  var AT_ONCE_WAITS = ${JSON.stringify(AT_ONCE_WAITS)};
  var CONFIRM_SIGNED_OUT = ${JSON.stringify(CONFIRM_SIGNED_OUT)};
  var LIVE_NOTE_KEYS = ${JSON.stringify(Object.keys(LIVE_NOTES))};
  var RETRY_MS = ${JSON.stringify(RETRY_MS)};
  var INVITE_TTL_MS = ${JSON.stringify(INVITE_TTL_MS)};
  var SIGN_IN_TRIES_MAX = ${JSON.stringify(SIGN_IN_TRIES_MAX)};
  var SIGN_IN_RETRY_FOR_MS = ${JSON.stringify(SIGN_IN_RETRY_FOR_MS)};
  var SIGN_IN_GAVE_UP = ${JSON.stringify(SIGN_IN_GAVE_UP)};
  var APPROVE_POLL_MS = ${JSON.stringify(APPROVE_POLL_MS)};
  var APPROVE_GIVE_UP_MS = ${JSON.stringify(APPROVE_GIVE_UP_MS)};
  var SIGN_OUT_TIMEOUT_MS = ${JSON.stringify(SIGN_OUT_TIMEOUT_MS)};
  var SIGN_OUT_UNCONFIRMED = ${JSON.stringify(SIGN_OUT_UNCONFIRMED)};
  var STALE_TOKENS_BODY = ${JSON.stringify(STALE_TOKENS_BODY)};
  var STALE_DEVICE_BODY = ${JSON.stringify(STALE_DEVICE_BODY)};
  var OFFER_REFUSED = ${JSON.stringify(OFFER_REFUSED)};
  // Issue #1397: a sign-in's notices by their closed id, in the worker's reviewed words and link (auth-login-frames.mjs).
  var LOGIN_NOTICES = ${JSON.stringify(LOGIN_NOTICES)};
  // Issue #1264: how a sign-in to an MCP server failed, in the words of the host's own command.
  var MCP_AUTH_WORDS = ${JSON.stringify(MCP_AUTH_WORDS)};
  var LOGIN_ENDED_WORDS = ${JSON.stringify(LOGIN_ENDED_WORDS)};
  function own(obj, key) {
    return obj !== null && typeof obj === "object" && Object.prototype.hasOwnProperty.call(obj, key);
  }
  function isReason(r) {
    return typeof r === "string" && ENDED_REASONS.indexOf(r) >= 0;
  }
  // Sign-in, saying why only with one of the console's own reasons: whatever an answer or an event carried, nothing
  // else of it reaches the query string. The page this tab is on goes along as next, as the server's redirect does for
  // a closed tab, except for switched: that page was drawn for someone else.
  function toLogin(r) {
    endSetupPrivate();
    // A step pressed under a session that ended can be sent by nobody: this trip is the page's own, so nothing asks about it.
    tickDrop();
    var query = [];
    if (isReason(r)) query.push("ended=" + r);
    var here = location.pathname + (location.search || "");
    if (r !== "switched" && here !== "/" && ownPage(here) === here) query.push("next=" + encodeURIComponent(here));
    location.assign(query.length ? "/login?" + query.join("&") : "/login");
  }
  function later(fn, ms) {
    return typeof setTimeout === "function" ? setTimeout(fn, ms) : null;
  }
  // The person this page was drawn for (see the header): the sidebar's .wf-me (the person menu's summary),
  // or a page without a menu's own mark (issue #1762), "<name>.<role>", or null on a page that does not say (the sign-in pages), which then sends none.
  var whoEl = typeof document.querySelector === "function" ? (document.querySelector(".wf-me") || document.querySelector("[data-whose]")) : null;
  var pageName = whoEl && typeof whoEl.getAttribute === "function" ? whoEl.getAttribute("data-name") : null;
  var pageRole = whoEl && typeof whoEl.getAttribute === "function" ? whoEl.getAttribute("data-role") : null;
  var pagePerson = typeof pageName === "string" && typeof pageRole === "string" ? pageName + "." + pageRole : null;
  // What an event stream's URL ends with to say the page's person (an EventSource can send no header), or nothing.
  var personQuery = pagePerson === null ? "" : "&" + PERSON_PARAM + "=" + encodeURIComponent(pagePerson);
  // A JSON post; \`mine\` sends the page's person with it (a preview or a confirm, made on the session's behalf), and
  // \`asked\` the kept page whose button asked for it (issue #1192, \`page-ask.mjs\`).
  function post(path, body, mine, signal, asked, outlives) {
    if (typeof fetch !== "function") return Promise.reject(new Error("this browser cannot send a request"));
    var headers = { "content-type": "application/json" };
    if (mine && pagePerson !== null) headers[PERSON_HEADER] = pagePerson;
    if (typeof asked === "string" && asked !== "") headers[${JSON.stringify(ASKED_BY_HEADER)}] = asked;
    return fetch(path, {
      method: "POST",
      credentials: "same-origin",
      headers: headers,
      body: JSON.stringify(body),
      ...(signal ? { signal: signal } : {}),
      ...(outlives === true ? { keepalive: true } : {})
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (json) {
        return { ok: res.ok, status: res.status, body: json };
      });
    });
  }
  function errorOf(r) {
    return (r.body && typeof r.body.error === "string") ? r.body.error : "The console refused the request (" + r.status + ").";
  }
  // ---- the sign-in pages (issue #737: now the WorkSignIn card\) ----
  // One notice at a time in #notice: each [data-notice] is the server's, drawn hidden but its choice, and this shows
  // exactly the one named (none, for a name it does not draw). The "other" notice's sentence is the server's own error,
  // set as text.
  function showOnly(kind, text) {
    var box = document.getElementById("notice");
    if (!box || typeof box.querySelectorAll !== "function") return;
    var all = box.querySelectorAll("[data-notice]");
    for (var i = 0; i < all.length; i++) {
      var mine = all[i].getAttribute("data-notice") === kind;
      all[i].hidden = !mine;
      var t = mine && typeof text === "string" ? all[i].querySelector("[data-notice-text]") : null;
      if (t) t.textContent = text;
    }
  }
  // The notice a refused sign-in shows: by its status, from the server's table for that route, else "other".
  function refusedSignIn(path, r) {
    var table = NOTICE_OF_STATUS[path];
    var kind = own(table, String(r.status)) ? table[String(r.status)] : "other";
    showOnly(kind, kind === "other" ? errorOf(r) : null);
  }
  function nowMs() {
    return typeof Date === "function" && typeof Date.now === "function" ? Date.now() : null;
  }
  // Whether an attempt that has made \`tries\` posts, none answered, the first at \`from\` (ms), may make another at \`at\`:
  // fewer than 30 posts, and less than 60 s after the first (SIGN_IN_TRIES_MAX, SIGN_IN_RETRY_FOR_MS). Asked when a post
  // fails, for the one it would schedule (so the stop is said at once), and again as that one is about to go out, since
  // a timer can run late (a tab asleep): the last post never leaves past the 60 s.
  function mayPost(tries, from, at) {
    return tries < SIGN_IN_TRIES_MAX && (from === null || at === null || at - from < SIGN_IN_RETRY_FOR_MS);
  }
  function nextAt() {
    var t = nowMs();
    return t === null ? null : t + RETRY_MS;
  }
  // The attempt stopped: a copy of the server's unreachable notice (its tone and icon) with this script's own two
  // sentences, as its "gaveup" notice, shown alone. Made once; a later attempt that stops shows the same one.
  function gaveUp(kind) {
    var box = document.getElementById("notice");
    if (!box || typeof box.querySelector !== "function") return;
    var mine = box.querySelector('[data-notice="gaveup"]');
    if (!mine) {
      var from = box.querySelector('[data-notice="unreachable"]');
      if (!from || typeof from.cloneNode !== "function" || typeof box.appendChild !== "function") return;
      mine = from.cloneNode(true);
      mine.setAttribute("data-notice", "gaveup");
      box.appendChild(mine);
    }
    // Its words on every call, not only when it is made (issue #882, review): a stopped code and then a stopped token on one page are two
    // attempts, and the second must not be told the first one's sentence.
    var t = mine.querySelector(".banner__t");
    var s = mine.querySelector(".banner__s");
    if (t) t.textContent = SIGN_IN_GAVE_UP.title;
    if (s) s.textContent = SIGN_IN_GAVE_UP[kind];
    showOnly("gaveup");
  }
  // What works only with this script (the sign-in form, the link page's states) is drawn hidden with data-reveal, so a
  // browser without script shows only the noscript sentence (issue #737); the first thing either page does is show it.
  function revealScripted() {
    var els = typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-reveal]") : [];
    for (var i = 0; i < els.length; i++) els[i].hidden = false;
  }
  if (page === "login") {
    revealScripted();
    var form = document.getElementById("login-form");
    var input = document.getElementById("token");
    // Issue #882: the Sign-in code form, beside the token's. Each posts what it holds to its own route, so a refusal selects its own notice.
    var codeForm = document.getElementById("code-form");
    var codeInput = document.getElementById("signin-code");
    // Issue #882: Sign in on this computer, drawn only where the console can show the host a window.
    var approveForm = document.getElementById("approve-form");
    var approveWait = document.getElementById("approve-wait");
    // Each submit is an attempt, of either form; a retry belongs to its attempt, so a new submit (another token or code) ends the old loop, and
    // an older attempt's answer, arriving late, does nothing.
    var attempt = 0;
    var retrying = null;
    var signInPanel = document.getElementById("p-signin");
    var loginNext = signInPanel && typeof signInPanel.getAttribute === "function" ? signInPanel.getAttribute("data-next") : null;
    // The Remember choice (issue #849), drawn only where the console would remember this browser; found by name, so it needs no id.
    var rememberBox = form && typeof form.querySelector === "function" ? form.querySelector('input[name="remember"]') : null;
    // The current attempt's route and body (the token or the code, and whether it asked to be remembered), for its retries alone: dropped once
    // the attempt is answered or has stopped.
    var held = null;
    var heldRoute = "/login";
    var stopLogin = function () {
      held = null;
      if (input) input.value = "";
      if (codeInput) codeInput.value = "";
      gaveUp(heldRoute === "/login" ? "login" : "code");
    };
    var signIn = function (mine, tries, from) {
      if (mine !== attempt) return;
      if (!mayPost(tries, from, nowMs())) return stopLogin();
      post(heldRoute, held).then(function (r) {
        if (mine !== attempt) return;
        held = null;
        if (r.ok) location.assign(ownPage(r.body && r.body.next));
        else refusedSignIn(heldRoute, r);
      }, function () {
        if (mine !== attempt) return;
        if (!mayPost(tries + 1, from, nextAt())) return stopLogin();
        showOnly("unreachable");
        retrying = later(function () { retrying = null; signIn(mine, tries + 1, from); }, RETRY_MS);
      });
    };
    var start = function (route, body) {
      if (approveWait) approveWait.hidden = true;
      if (loginNext !== null) body.next = loginNext;
      held = body;
      heldRoute = route;
      attempt += 1;
      if (retrying !== null && typeof clearTimeout === "function") clearTimeout(retrying);
      retrying = null;
      signIn(attempt, 0, nowMs());
    };
    // SameSite=Strict kept the cookie off the navigation that brought this browser here from another site, but this fetch carries it
    // (server.mjs getLogin). Anything but a 200 leaves the form exactly as it is.
    if (signInPanel && typeof signInPanel.getAttribute === "function" && signInPanel.getAttribute("data-arrival") !== null && typeof fetch === "function") {
      fetch("/api/whoami", { credentials: "same-origin", cache: "no-store" }).then(function (res) {
        if (res.status === 200) location.replace(ownPage(loginNext));
      }, function () {});
    }
    if (form && input) form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      // Out of the field at once, whatever the answer: the token stays in this closure for the retries alone.
      var asked = { token: input.value };
      if (rememberBox && rememberBox.checked) asked.remember = true;
      input.value = "";
      start("/login", asked);
    });
    // The code as typed: the server reads it the forgiving way (case, dashes and the letters people mistake for digits), so this sends it as it is.
    if (codeForm && codeInput) codeForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var typed = codeInput.value;
      codeInput.value = "";
      start("/login/typed-code", { code: typed });
    });
    // Issue #882: one request to the host's window, then a wait on its id (a secret only this page holds) until the window is answered. Its
    // match code is shown, as the window shows it. A new submit of any form is a new attempt and ends this one's wait.
    if (approveForm) approveForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      attempt += 1;
      var mine = attempt;
      if (retrying !== null && typeof clearTimeout === "function") clearTimeout(retrying);
      retrying = null;
      showOnly(null);
      if (approveWait) approveWait.hidden = true;
      var from = nowMs();
      var stopApprove = function () {
        if (approveWait) approveWait.hidden = true;
        gaveUp("approve");
      };
      var wait = function (request) {
        if (mine !== attempt) return;
        var body = { request: request };
        if (loginNext !== null) body.next = loginNext;
        post("/login/approve/wait", body).then(function (a) {
          if (mine !== attempt) return;
          if (a.status === 202) {
            retrying = later(function () { retrying = null; wait(request); }, APPROVE_POLL_MS);
            return;
          }
          if (approveWait) approveWait.hidden = true;
          if (a.ok) location.assign(ownPage(a.body && a.body.next));
          else refusedSignIn("/login/approve/wait", a);
        }, function () {
          if (mine !== attempt) return;
          var t = nowMs();
          if (from !== null && t !== null && t - from > APPROVE_GIVE_UP_MS) return stopApprove();
          showOnly("unreachable");
          retrying = later(function () { retrying = null; wait(request); }, RETRY_MS);
        });
      };
      post("/login/approve", {}).then(function (r) {
        if (mine !== attempt) return;
        if (r.status !== 202 || !r.body || typeof r.body.request !== "string") return refusedSignIn("/login/approve", r);
        if (approveWait) {
          var m = typeof approveWait.querySelector === "function" ? approveWait.querySelector("[data-approve-match]") : null;
          if (m) m.textContent = typeof r.body.match === "string" ? r.body.match : "";
          approveWait.hidden = false;
        }
        retrying = later(function () { retrying = null; wait(r.body.request); }, APPROVE_POLL_MS);
      }, function () {
        if (mine !== attempt) return;
        stopApprove();
      });
    });
  } else if (page === "login-code") {
    revealScripted();
    // A new link pasted into this tab changes only the fragment, which loads no page: the page is loaded again for it,
    // so its code is read and posted as a first visit's is. (Dropping the fragment below fires no hashchange.)
    if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") window.addEventListener("hashchange", function () { location.reload(); });
    var frag = location.hash.length > 1 ? location.hash.slice(1) : "";
    var amp = frag.indexOf("&");
    var code = amp < 0 ? frag : frag.slice(0, amp);
    var next = null;
    var invite = false;
    if (amp >= 0) {
      try {
        var said = new URLSearchParams(frag.slice(amp + 1));
        next = said.get("next");
        invite = said.get("invite") === "1";
      } catch (e) { next = null; }
    }
    // Issue #1734: an invitation keeps its address until its button is pressed, so a reload is no lost link. Any other code leaves the history at once.
    if (!invite) history.replaceState(null, "", location.pathname);
    // The card's state: each [data-link-state] is the server's, and exactly the one named shows.
    var linkState = function (state) {
      var all = typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-link-state]") : [];
      for (var i = 0; i < all.length; i++) all[i].hidden = all[i].getAttribute("data-link-state") !== state;
    };
    // The state the server drew stands (revealScripted() showed it): the script moves off it only for a reason, a
    // fragment with no code or an answer (forcing "wait" here drew every link golden as "wait" in the width check, which
    // measured none of the others).
    var stopLink = function () {
      code = null;
      next = null;
      linkState(invite ? "invite-late" : "used");
      gaveUp("link");
    };
    // A browser that is already in has no use for a new link, whatever became of this one. Only ever moves off a state that says the link failed.
    var showSignedInIfSo = function () {
      if (typeof fetch !== "function") return;
      fetch("/api/whoami", { credentials: "same-origin", cache: "no-store" }).then(function (res) {
        if (res.status === 200) linkState("signed-in");
      }, function () {});
    };
    if (code === "") {
      linkState("nocode");
      showSignedInIfSo();
    } else {
      var sendCode = function (tries, from) {
        if (!mayPost(tries, from, nowMs())) return stopLink();
        post("/login/code", next === null ? { code: code } : { code: code, next: next }).then(function (r) {
          if (r.ok) {
            location.replace(ownPage(r.body && r.body.next));
            return;
          }
          // Refused. A 429 is the sign-in limiter's, which answers before the code is read: the link was not tried,
          // so the state stays (not used) and the notice says to wait. A 401 is the link's own refusal; a 503 or a
          // 500 comes after the server took the code, so it is spent, and a new link is the way on.
          if (r.status !== 429) linkState(invite ? "invite-late" : r.status === 401 && r.body && r.body.link === "expired" ? "expired" : "used");
          else if (invite) { var again = document.querySelector("[data-invite-in]"); if (again) again.disabled = false; }
          if (r.status === 401) showSignedInIfSo();
          refusedSignIn("/login/code", r);
        }, function () {
          // The same cap as the token's: by then the link has expired, so the page says that and holds the code no more.
          if (!mayPost(tries + 1, from, nextAt())) return stopLink();
          showOnly("unreachable");
          later(function () { sendCode(tries + 1, from); }, RETRY_MS);
        });
      };
      // An invitation is looked at, which spends nothing, and signs in by its button alone (issue #1734): what opens a link to draw a preview of it uses nothing up.
      var look = function (tries, from) {
        if (!mayPost(tries, from, nowMs())) return stopLink();
        post("/login/look", { code: code }).then(function (r) {
          var b = r.body || {}, name = document.querySelector("[data-invite-name]"), by = document.querySelector("[data-invite-by]"), come = document.querySelector("[data-invite-in]");
          if (!r.ok || typeof b.name !== "string" || !name || !by || !come) {
            if (r.status === 401) { linkState("invite-late"); showSignedInIfSo(); }
            refusedSignIn("/login/look", r);
            return;
          }
          name.textContent = b.name;
          if (typeof b.by === "string") by.textContent = b.by;
          showOnly(null);
          linkState("invited");
          come.addEventListener("click", function () {
            if (come.disabled) return;
            come.disabled = true;
            history.replaceState(null, "", location.pathname);
            sendCode(0, nowMs());
          });
        }, function () {
          showOnly("unreachable");
          later(function () { look(tries + 1, from); }, RETRY_MS);
        });
      };
      if (invite) look(0, nowMs());
      else sendCode(0, nowMs());
    }
  }
  // Where a sign-in may land: one of this console's own page paths, or since issue #882 a run's short link
  // (run-path.mjs RUN_PATH_LINK_RE: /run/<repository>/<number>, no query), else the overview. The server has already
  // judged the return path with the page parser and parseRunPath; this repeats the shape check, so a navigation off this
  // origin needs both to be wrong.
  function ownPage(path) {
    if (typeof path !== "string" || path.charAt(0) !== "/" || path.charAt(1) === "/" || path.indexOf("\\\\") >= 0 || path.indexOf("#") >= 0) return "/";
    var q = path.indexOf("?");
    var bare = q < 0 ? path : path.slice(0, q);
    if (PAGE_PATHS.indexOf(bare) >= 0 || PAGE_PATH_RES.some(function (re) { return re.test(bare); })) return path;
    return q < 0 && RUN_PATH_LINK_RE.test(path) ? path : "/";
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  // ---- times (issues #710, #1325) ----
  // when.mjs's one rule, as the server draws with it, here in the reader's own zone. The text is rebuilt from the datetime and
  // the form (data-time), never read back from the text, so running this twice over one element changes nothing. An
  // element whose datetime is not an ISO instant is left as it is. A title the server wrote ("Asked ... UTC") stays.
  var timeWords = ${timeWords.toString()};
  // How far the console's clock is ahead of this computer's, measured as the page opens (data-now, html.mjs page): every age is
  // read on the console's, as the server drew it, so a computer whose clock is wrong says the same. 0 on a page that does not say.
  var drawnOn = document.body && typeof document.body.getAttribute === "function" ? Number(document.body.getAttribute("data-now")) : 0;
  var clockAhead = drawnOn > 0 && nowMs() !== null ? drawnOn - nowMs() : 0;
  // A whole instant is written in two parts, its date and its clock with the zone, so that where its box is narrow it breaks
  // between them and never inside the date (bundle.css, time > span): a browser breaks a line after a hyphen. A <wbr> in a line
  // that does not wrap would be one element less, and only Chromium breaks there. The text is the same, also to whoever copies it.
  // Issue #1362: whether this browser asked for whole dates, from what the server drew, as the theme is.
  var timesRoot = document.documentElement;
  var timesExact = Boolean(timesRoot && typeof timesRoot.getAttribute === "function" && timesRoot.getAttribute("data-times") === "exact");
  function writeTime(el, text) {
    var whole = /^(\\d{4}-\\d{2}-\\d{2}) (.+)$/.exec(text);
    if (!whole || typeof el.appendChild !== "function" || typeof document.createElement !== "function") {
      if (el.textContent !== text) el.textContent = text;
      return;
    }
    if (el.textContent === text && el.firstElementChild) return;
    el.textContent = "";
    for (var i = 1; i < 3; i++) {
      var part = document.createElement("span");
      part.textContent = whole[i];
      if (i === 2) el.appendChild(document.createTextNode(" "));
      el.appendChild(part);
    }
  }
  function sayTime(el) {
    var iso = el.getAttribute("datetime");
    if (typeof iso !== "string" || !/^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{1,3})?Z$/.test(iso)) return;
    var ms = new Date(iso).getTime();
    var now = nowMs();
    if (!isFinite(ms) || now === null) return;
    now += clockAhead;
    var form = el.getAttribute("data-time") || "ago";
    // Issue #1362: this browser may ask for exact times everywhere. How long something waits stays a length.
    if (timesExact && form !== "wait") form = "exact";
    var text = timeWords(form, ms, now, false);
    // An instant to come is no age: it is written whole.
    if (text === null) text = timeWords("exact", ms, now, false);
    writeTime(el, text);
    if (el.getAttribute("title") === null) el.setAttribute("title", timeWords("exact", ms, now, true));
  }
  function localTimes(root, skip) {
    if (!root || !root.querySelectorAll) return;
    var els = root.querySelectorAll("time[datetime]");
    for (var i = 0; i < els.length; i++) if (!skip || !skip(els[i])) sayTime(els[i]);
    // A chart's axis is text in a drawing, which holds no <time>: its hour or its day, by the same rule and in the same zone.
    var ticks = root.querySelectorAll("[data-axis-at]");
    for (var j = 0; j < ticks.length; j++) {
      var at = Number(ticks[j].getAttribute("data-axis-at"));
      if (!isFinite(new Date(at).getTime())) continue;
      var tick = ticks[j].getAttribute("data-axis") === "day" ? /^\\d+ \\w+/.exec(timeWords("clock", at, at + 172800000, false))[0] : timeWords("clock", at, at, false);
      if (ticks[j].textContent !== tick) ticks[j].textContent = tick;
    }
    var zones = root.querySelectorAll("[data-axis-zone]");
    for (var k = 0; k < zones.length; k++) zones[k].textContent = "The hours under a chart are in your own time zone.";
  }
  try { localTimes(document); } catch (e) { /* the times stay UTC */ }
  // Issue #1722: a list under its days, which the server drew by UTC's: each line goes under the day it was here. The first day is the
  // card's title. A line without a time stays with the one above it.
  function localDays(box) {
    var now = Number(box.getAttribute("data-days")), lines = box.querySelectorAll("li"), card = box.closest("section");
    if (!(now > 0) || lines.length === 0 || !card) return;
    var dayOf = function (ms) { var d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000; };
    var groups = [];
    for (var i = 0; i < lines.length; i++) {
      var time = lines[i].querySelector("time[datetime]"), at = time ? new Date(time.getAttribute("datetime")).getTime() : NaN;
      var last = groups[groups.length - 1], day = isFinite(at) ? dayOf(at) : last ? last.day : null;
      if (!last || last.day !== day) groups.push({ day: day, lines: [lines[i]] });
      else last.lines.push(lines[i]);
    }
    var title = function (day) {
      if (day === null) return "Not known when";
      var back = dayOf(now) - day;
      return back === 0 ? "Today" : back === 1 ? "Yesterday" : new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(day * 86400000));
    };
    var made = document.createDocumentFragment();
    for (var g = 0; g < groups.length; g++) {
      if (g > 0) { var head = document.createElement("h3"); head.className = "wf-h3"; head.textContent = title(groups[g].day); made.appendChild(head); }
      var list = document.createElement("ol");
      list.className = "au9";
      for (var n = 0; n < groups[g].lines.length; n++) list.appendChild(groups[g].lines[n]);
      made.appendChild(list);
    }
    box.textContent = "";
    box.appendChild(made);
    var first = card.querySelector("h2");
    if (first) first.textContent = title(groups[0].day);
  }
  // A list's own box: a goal's task has the days pi guessed for it under the same name.
  try { var dayLists = document.querySelectorAll("div[data-days]"); for (var dayList = 0; dayList < dayLists.length; dayList++) localDays(dayLists[dayList]); } catch (e) { /* the days stay UTC's */ }
  // An age goes on being true on a page left open, the ones in a panel the stream does not send again included (live.mjs
  // digests a panel without its ages). A region read aloud as it changes is left alone: a minute passing is no news.
  function keepTimes() {
    try { localTimes(document, function (el) { return typeof el.closest === "function" && el.closest('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]') !== null; }); } catch (e) { /* the next one tries again */ }
  }
  if (typeof setInterval === "function") {
    var timesTimer = setInterval(keepTimes, ${TIMES_EVERY_MS});
    if (timesTimer && typeof timesTimer.unref === "function") timesTimer.unref();
  }
  // A hidden tab's timers run late, so one that is shown again says its times at once.
  if (typeof document.addEventListener === "function") document.addEventListener("visibilitychange", function () { if (document.visibilityState === "visible") keepTimes(); });
  // Set before the sign-out is sent: the server then ends this session's streams with "elsewhere", which in any OTHER
  // tab means "probe, and reload if this browser is still signed in", and in this one means nothing.
  var signingOut = false;
  var out = document.getElementById("logout");
  // Signed out only on the console's 200 (issue #737): any other answer, none, or none within SIGN_OUT_TIMEOUT_MS, keeps
  // the page, which says the sign-out was not confirmed in a small failed banner after the title bar (an alert, so a
  // screen reader hears it), ONCE however often Sign out is pressed. Going to the sign-in page then would show a browser
  // signed out that may not be.
  var outNote = null;
  function signOutUnconfirmed() {
    signingOut = false;
    var main = document.getElementById("main");
    if (outNote !== null || !main || typeof document.createElement !== "function") return;
    outNote = document.createElement("div");
    outNote.className = "banner banner--sm tone-failed";
    outNote.setAttribute("role", "alert");
    outNote.setAttribute("data-signout", "unconfirmed");
    // The tile every server banner has (kit.mjs banner), holding a copy of the sign-out button's own icon: what the
    // banner is about, in the failed tone.
    var tile = document.createElement("span");
    tile.className = "tile";
    var glyph = out && typeof out.querySelector === "function" ? out.querySelector("svg") : null;
    if (glyph && typeof glyph.cloneNode === "function") tile.appendChild(glyph.cloneNode(true));
    outNote.appendChild(tile);
    var words = document.createElement("div");
    var t = document.createElement("p");
    var s = document.createElement("p");
    t.className = "banner__t";
    s.className = "banner__s";
    t.textContent = SIGN_OUT_UNCONFIRMED.title;
    s.textContent = SIGN_OUT_UNCONFIRMED.body;
    words.appendChild(t);
    words.appendChild(s);
    outNote.appendChild(words);
    var bar = typeof main.querySelector === "function" ? main.querySelector(".wf-head") : null;
    outside(function () {
      if (bar && typeof bar.after === "function") bar.after(outNote);
      else main.insertBefore(outNote, main.firstChild);
    });
  }
  // The newest press, and its timer: a press clears the one before it, so an earlier press's timer or late answer never
  // says "not confirmed" (and stops the signing out) under a later press still waiting for its own.
  var outPress = 0;
  var outTimer = null;
  if (out) out.addEventListener("click", function () {
    signingOut = true;
    endSetupPrivate();
    outPress += 1;
    var mine = outPress;
    if (outTimer !== null && typeof clearTimeout === "function") clearTimeout(outTimer);
    // This press is unconfirmed once, whichever comes first: an answer that is not 200, none, or the timeout.
    var said = false;
    var unconfirmed = function () {
      if (said || mine !== outPress) return;
      said = true;
      signOutUnconfirmed();
    };
    outTimer = later(unconfirmed, SIGN_OUT_TIMEOUT_MS);
    post("/logout", {}).then(function (r) {
      // Any press's 200 is the sign-out, whichever press it answers.
      if (r.status === 200) { newTaskDrop(); goalForget(); tickDrop(); }
      if (r.status === 200) location.assign(r.body && r.body.device === "unerased" ? "/login?ended=device-kept" : "/login");
      else unconfirmed();
    }, unconfirmed);
  });
  // ---- the offer to remember this browser (issue #849): drawn once by the shell after a fresh sign-in, hidden until here ----
  var offerEl = typeof document.querySelector === "function" ? document.querySelector("[data-remember-offer]") : null;
  if (offerEl && typeof offerEl.querySelector === "function") {
    var offerYes = offerEl.querySelector("[data-remember-yes]");
    var offerNo = offerEl.querySelector("[data-remember-no]");
    var offerBusy = false;
    offerEl.removeAttribute("hidden");
    if (offerNo) offerNo.addEventListener("click", function () { offerEl.setAttribute("hidden", ""); });
    if (offerYes) offerYes.addEventListener("click", function () {
      if (offerBusy) return;
      offerBusy = true;
      // As this page's person: a page drawn for someone else must not remember whoever this browser is signed in as now.
      post("/api/device/remember", {}, true).then(function (r) {
        offerBusy = false;
        if (r.status === 200) return location.reload();
        // The console's own sentence (too old, not on plain HTTP, ...) as a sentence, under a title that says what happened, and nothing left to press.
        var said = typeof offerEl.querySelector === "function" ? offerEl.querySelector(".banner__s") : null;
        var titled = typeof offerEl.querySelector === "function" ? offerEl.querySelector(".banner__t") : null;
        var why = errorOf(r);
        why = why.charAt(0).toUpperCase() + why.slice(1);
        if (!/[.!?]$/.test(why)) why += ".";
        if (titled) titled.textContent = OFFER_REFUSED;
        if (said) said.textContent = why;
        offerYes.setAttribute("hidden", "");
      }, function () {
        offerBusy = false;
        var said = typeof offerEl.querySelector === "function" ? offerEl.querySelector(".banner__s") : null;
        if (said) said.textContent = "The console did not answer, so this browser is not remembered. Try again.";
      });
    });
  }
  // ---- the shell (issue #737): the theme button, the More menu, the current pill, the Copy buttons ----
  // Every DOM API below is checked before it is used: the sign-in pages hold none of these elements, and the test stubs
  // this script also runs on have no documentElement, no cookie and no clipboard. The listeners are added only where
  // their element exists, and before the spend screen's, which handles Escape and clicks for its topology too.
  var THEME_COOKIE = ${JSON.stringify(THEME_COOKIE)};
  var THEME_ORDER = ${JSON.stringify(["system", ...THEMES])};
  var THEME_LABELS = ${JSON.stringify(THEME_LABELS)};
  var docEl = document.documentElement;
  var themeBtn = typeof document.querySelector === "function" ? document.querySelector("[data-theme-toggle]") : null;
  if (themeBtn && docEl && typeof docEl.getAttribute === "function" && typeof docEl.setAttribute === "function" && "cookie" in document) {
    // The choice the server drew, from <html data-theme>; anything else there is the system's.
    var themeNow = function () {
      var t = docEl.getAttribute("data-theme");
      return THEME_ORDER.indexOf(t) > 0 ? t : "system";
    };
    var themeWord = typeof themeBtn.querySelector === "function" ? themeBtn.querySelector("[data-theme-word]") : null;
    var themeSay = function (t) {
      themeBtn.setAttribute("aria-label", THEME_LABELS[t]);
      themeBtn.setAttribute("title", THEME_LABELS[t]);
      // The person menu's item says the choice under its name ("follows the system", "light", "dark").
      if (themeWord) themeWord.textContent = THEME_LABELS[t].replace(/^Theme: /, "");
    };
    themeSay(themeNow());
    themeBtn.hidden = false;
    themeBtn.addEventListener("click", function () {
      var next = THEME_ORDER[(THEME_ORDER.indexOf(themeNow()) + 1) % THEME_ORDER.length];
      var meta = document.querySelector('meta[name="color-scheme"]');
      if (next === "system") docEl.removeAttribute("data-theme");
      else docEl.setAttribute("data-theme", next);
      if (meta) meta.setAttribute("content", next === "system" ? ${JSON.stringify(SYSTEM_SCHEME)} : next);
      // Max-Age=0 forgets a choice: a page with no cookie follows the system. A browser that keeps no cookie (or a
      // sandboxed frame, where the setter throws) still re-themes this page; the next one follows the system again.
      try {
        document.cookie = THEME_COOKIE + "=" + (next === "system" ? "" : next) + "; Path=/; Max-Age=" + (next === "system" ? 0 : ${THEME_COOKIE_MAX_AGE_SEC}) + "; SameSite=${THEME_COOKIE_SAME_SITE}";
      } catch (e) { /* this page only */ }
      themeSay(next);
    });
  }
  // Settings > General's Times (issue #1362): Relative or Exact, a choice of this browser alone. Without this script the row stays hidden.
  // Settings draws the choice twice, on its card and behind "All of them" (issue #1717), so each row answers and both say the same.
  var timesRows = typeof document.querySelectorAll === "function" && "cookie" in document ? [].slice.call(document.querySelectorAll("[data-times-choice]")) : [];
  var timesBtns = timesRows.length > 0 ? document.querySelectorAll("[data-times-choice] [data-times]") : [];
  timesRows.forEach(function (timesRow) {
    var timesSay = function () { for (var i = 0; i < timesBtns.length; i++) timesBtns[i].setAttribute("aria-pressed", String((timesBtns[i].getAttribute("data-times") === "exact") === timesExact)); };
    timesSay();
    timesRow.hidden = false;
    timesRow.addEventListener("click", function (ev) {
      var btn = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-times]") : null;
      if (!btn) return;
      timesExact = btn.getAttribute("data-times") === "exact";
      try { document.cookie = "${TIMES_COOKIE}=" + (timesExact ? "exact" : "") + "; Path=/; Max-Age=" + (timesExact ? ${THEME_COOKIE_MAX_AGE_SEC} : 0) + "; SameSite=${THEME_COOKIE_SAME_SITE}"; } catch (e) { /* this page only */ }
      timesSay();
      try { localTimes(document); } catch (e) { /* they change with the next look */ }
    });
  });
  // The person menu (issue #1356, the WorkShell card), a <details> at the sidebar's foot that opens in the page's flow, and the
  // phone bar's Menu (issue #1706). Escape closes the open one and gives the keyboard back to its summary; a click elsewhere, or Tab
  // past its last item, closes it, so an open menu the reader has left never stays open with nothing to say so.
  [].slice.call(typeof document.querySelectorAll === "function" ? document.querySelectorAll("details.wf-menu") : []).forEach(function (menu) {
    if (typeof menu.contains !== "function") return;
    document.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !menu.open) return;
      var inside = menu.contains(document.activeElement);
      menu.open = false;
      // This Escape was the menu's: the fleet chat's own Escape, which runs after this one, leaves the dock as it is.
      if (typeof e.preventDefault === "function") e.preventDefault();
      var summary = inside && typeof menu.querySelector === "function" ? menu.querySelector("summary") : null;
      if (summary && typeof summary.focus === "function") summary.focus();
    });
    document.addEventListener("click", function (e) {
      if (menu.open && e.target && !menu.contains(e.target)) menu.open = false;
    });
    if (typeof menu.addEventListener === "function") menu.addEventListener("focusout", function (e) {
      if (menu.open && e && e.relatedTarget && !menu.contains(e.relatedTarget)) menu.open = false;
    });
  });
  // The ? of a card's head (issue #1325, kit.mjs tip): a <details> that opens without this script. Escape closes the open one
  // and gives the keyboard back to its ?; a press elsewhere, or Tab past its link, closes it. A press on its own words moves the
  // focus to the nearest thing around it that takes one (<main>), and in WebKit so does a press on its link, before the click
  // is sent: that is no leaving, so the focus ends it only where it goes somewhere that does not hold the popover. Found when it is asked for and
  // never kept: a live update swaps the panel it was drawn in. It listens after the person menu, so an Escape that shut the menu
  // shuts nothing else, and it marks its own, so the dialog, the map and the fleet chat leave theirs.
  var openTip = function () { return typeof document.querySelector === "function" ? document.querySelector("details.wf-tip[open]") : null; };
  document.addEventListener("keydown", function (e) {
    var tip = e && e.key === "Escape" && !e.defaultPrevented ? openTip() : null;
    if (!tip) return;
    // Where the focus is on what holds the popover (after a press on its words; WebKit gives a pressed ? none), it is the reader's
    // place in it all the same; only a focus they put somewhere else stays there.
    var at = document.activeElement;
    var inside = !at || tip.contains(at) || at.contains(tip);
    tip.removeAttribute("open");
    if (typeof e.preventDefault === "function") e.preventDefault();
    var summary = inside ? tip.querySelector("summary") : null;
    if (summary) summary.focus();
  });
  var leftTip = function (to) {
    var tip = to ? openTip() : null;
    if (tip && !tip.contains(to)) tip.removeAttribute("open");
  };
  document.addEventListener("click", function (e) { leftTip(e && e.target); });
  document.addEventListener("focusout", function (e) {
    var tip = openTip();
    var to = e ? e.relatedTarget : null;
    if (tip && to && e.target && tip.contains(e.target) && !to.contains(tip)) leftTip(to);
  });
  // A secure context is what the clipboard needs (a page served from localhost is one; one served over plain http under
  // a tunnel's own name is not), so no page shows a button that cannot copy.
  var canCopy = typeof navigator !== "undefined" && !!navigator && !!navigator.clipboard && typeof navigator.clipboard.writeText === "function" && typeof isSecureContext !== "undefined" && isSecureContext === true;
  function copyButtons(root) {
    if (!canCopy || !root || typeof root.querySelectorAll !== "function") return;
    var btns = root.querySelectorAll("button[data-copy][hidden]");
    for (var i = 0; i < btns.length; i++) wireCopy(btns[i]);
  }
  // Issue #1743: what stands in a command or a message, as a person sees it: a command's lines each on their own, with no line break after
  // the last, so that one of one line waits for an Enter of theirs. A message keeps the breaks it was written with.
  function seenText(btn) {
    var box = btn.closest ? btn.closest("[data-do-command], .do-m") : null;
    var pre = box ? box.querySelector("pre") : null;
    var said = box && !pre ? box.querySelector("[data-do-text]") : null;
    if (said) return { el: said, text: said.textContent };
    if (!pre) return null;
    var lines = [];
    for (var i = 0; i < pre.children.length; i++) lines.push(pre.children[i].textContent);
    return { el: pre, text: lines.join("\\n") };
  }
  // Where the browser does not let a page copy, the words are selected, so that the person copies them with their own keys.
  document.addEventListener("click", function (ev) {
    var btn = ev.target ? closestOf(ev.target, "button[data-do-copy]") : null;
    var seen = btn && !btn.disabled ? seenText(btn) : null;
    if (!seen) return;
    var words = btn.querySelector("span"), label = btn.getAttribute("data-do-label") || words.textContent;
    btn.setAttribute("data-do-label", label);
    var said = function (text) { words.textContent = text; tickSay(text + "."); setTimeout(function () { words.textContent = label; }, 2000); };
    var select = function () {
      try { var range = document.createRange(); range.selectNodeContents(seen.el); var chosen = window.getSelection(); chosen.removeAllRanges(); chosen.addRange(range); said("Selected, copy it yourself"); }
      catch (e) { said("Not copied"); }
    };
    if (!canCopy) { select(); return; }
    navigator.clipboard.writeText(seen.text).then(function () { said("Copied"); }, select);
  });
  function wireCopy(btn) {
    var label = btn.textContent;
    btn.hidden = false;
    btn.addEventListener("click", function () {
      // A command's box, or a preview's: an automation's Delete holds the lines it deletes in the bar, to copy back (issue #1359).
      var box = btn.closest ? (btn.closest(".cmd") || btn.closest(".confirm")) : null;
      var code = box ? box.querySelector("code") : null;
      if (!code) return;
      var said = function (text) {
        btn.textContent = text;
        setTimeout(function () { btn.textContent = label; }, 2000);
      };
      navigator.clipboard.writeText(code.textContent).then(function () { said("Copied"); }, function () { said("Not copied"); });
    });
  }
  try { copyButtons(document); } catch (e) { /* the Copy buttons stay hidden */ }
  // ---- the runs page (issue #737): its search field at its own address, and the filter bar's fold ----
  // An address that ends at the runs page's search field (shell.mjs SEARCH_HREF) scrolls to the field but focuses
  // nothing, so the runs page puts the focus in it when it opens at that fragment and when the fragment changes to it.
  // Nothing is focused otherwise: a page that takes the focus on load moves a screen reader's place. The top line's
  // search (issue #1356) is a form that opens the runs page with its words, so it needs none of this.
  var SEARCH_HASH = ${JSON.stringify(SEARCH_HREF.slice(SEARCH_HREF.indexOf("#")))};
  function focusSearch() {
    var field = document.getElementById(${JSON.stringify(SEARCH_ID)});
    if (field && typeof field.focus === "function") field.focus();
  }
  if (page === "runs") {
    try { if (location.hash === SEARCH_HASH) focusSearch(); } catch (e) { /* the field stays unfocused */ }
    if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") window.addEventListener("hashchange", function () {
      if (location.hash === SEARCH_HASH) focusSearch();
    });
  }
  try { openLaneInView(); } catch (e) { /* the board stays at its first lane */ }
  try { openAtToday(document); } catch (e) { /* the timeline stays at its first week */ }
  // A filter bar's GET (the runs page's, the audit log's) carries only the fields in use: each named field that is
  // empty, a list left at "Any" included, is disabled as the form is sent, and a disabled control is not sent, so the
  // address reads /runs?outcome=failed rather than every field of the bar with no value. A tick later, once the browser
  // has read the form, each is enabled again, so a page brought back by Back works as it was left. Without this script
  // the empty fields are sent too, and the page reads an empty field as no filter.
  // Issue #1359: a link to a fold by its id opens that fold, on the page it lands on and when the address's fragment moves on the
  // same page (Watch's Change and Add, a rule's board's Change when it closes): a details element opens only by a press or by
  // script, so without this the page scrolled to a closed form. Without the script the fold stays closed, one press away.
  function openNamedFold() {
    var id = location.hash.length > 1 ? location.hash.slice(1) : "";
    var fold = id ? document.getElementById(id) : null;
    if (!fold || String(fold.tagName).toLowerCase() !== "details") return;
    fold.open = true;
    if (typeof fold.scrollIntoView === "function") fold.scrollIntoView({ block: "nearest" });
  }
  // Issue #1363: a link or a bookmark to a panel of the old layout's roadmap pages (#p-roadmap-waiting, #p-list-lanes) lands on
  // what took its part (addresses.mjs OLD_PANEL_ANCHORS). A fragment never reaches the server, so the page swaps it in place
  // and brings that panel into view, only where the page draws it and nothing of the old id; a fold of the new id would then
  // open below, as for any link to one.
  var OLD_PANEL_ANCHORS = ${JSON.stringify(Object.fromEntries(Object.entries(OLD_PANEL_ANCHORS).map(([id, to]) => [id, to.includes(" ") ? to.split(" ") : to])))};
  // Issue #1361: and one of Fleet's old page, whose cards are pages of their own now: to the page that has it.
  var OLD_PAGE_ANCHORS = ${JSON.stringify(OLD_PAGE_ANCHORS)};
  // Issue #1709: and one of a project's Settings before each group of them had an address: under the project this page is of.
  var OLD_PROJECT_ANCHORS = ${JSON.stringify(Object.fromEntries(Object.entries(OLD_PROJECT_ANCHORS).map(([id, [name, panel]]) => [id, `${PAGE_PATHS[name].replace("/projects/:id", "")}#${panel}`])))};
  // Issue #1360: the run page keeps every state's panels in place, those of another state empty: an empty one is gone to a reader.
  function emptyOrGone(id) { var el = document.getElementById(id); return !el || (el.hasAttribute("data-panel") && !el.firstChild); }
  function moveOldAnchor() {
    var id = location.hash.length > 1 ? location.hash.slice(1) : "";
    if (!id || !emptyOrGone(id)) return;
    var project = /^(\\/projects\\/[^/]+)\\/settings$/.exec(location.pathname);
    if (project && own(OLD_PROJECT_ANCHORS, id)) { location.replace(project[1] + OLD_PROJECT_ANCHORS[id]); return; }
    var here = own(OLD_PAGE_ANCHORS, location.pathname) ? OLD_PAGE_ANCHORS[location.pathname] : null;
    var to = here && own(here, id) ? here[id] : own(OLD_PANEL_ANCHORS, id) ? OLD_PANEL_ANCHORS[id] : null;
    // A list names the places it may be at, by the page's state: the first the page draws.
    if (Array.isArray(to)) to = to.filter(function (at) { return !emptyOrGone(at.replace(/^#/, "")); })[0] || null;
    // \`&#\` keeps what the address asks for beside what the new one says itself: the machine's name in \`?name=\`.
    if (to && to.indexOf("&#") !== -1) { var more = location.search.slice(1).split("&").filter(function (part) { return part !== "" && to.indexOf(part) === -1; }).join("&"); to = to.replace("&#", (more ? "&" + more : "") + "#"); }
    if (to && to.charAt(0) === "/") { location.replace(to.replace("?#", (location.search || "?") + "#")); return; }
    if (to && to.charAt(0) === "#") to = to.slice(1);
    var target = to ? document.getElementById(to) : null;
    if (!target || (document.getElementById(id) && !target.firstChild)) return;
    // Issue #1674: replaced as an address and not by the history alone, which would leave :target where it was: a part of the Roadmap is drawn by it.
    location.replace("#" + to);
    if (typeof target.scrollIntoView === "function") target.scrollIntoView({ block: "start" });
  }
  // Issue #1714: a calm page draws a part behind one of its lines while the address names it, or something inside it. An update
  // replaces what is inside, and the browser then has no target any more: the part is marked, so that it stays open until the
  // address names something else. Without the script the stylesheet alone opens it. One the server opened, by the page's query, is open
  // while the address names no other part, so that Back leads to it again.
  var partOfAddress = document.querySelector("[data-part-open]");
  function partOf(el) {
    while (el && !(el.parentNode && / rg-part /.test(" " + String(el.parentNode.className) + " "))) el = el.parentNode;
    return el || null;
  }
  function openNamedPart() {
    var id = location.hash.length > 1 ? location.hash.slice(1) : "";
    var part = id ? document.getElementById(id) : null;
    part = partOf(part);
    part = part || partOfAddress;
    var open = document.querySelectorAll("[data-part-open]");
    for (var i = 0; i < open.length; i++) if (open[i] !== part) open[i].removeAttribute("data-part-open");
    if (part) part.setAttribute("data-part-open", "");
  }
  try { moveOldAnchor(); } catch (e) { /* the page opens at its top */ }
  try { openNamedFold(); } catch (e) { /* the fold stays closed */ }
  try { openNamedPart(); } catch (e) { /* the stylesheet opens it, until an update */ }
  if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") window.addEventListener("hashchange", function () {
    try { openNamedFold(); } catch (e) { /* the fold stays closed */ }
    try { openNamedPart(); } catch (e) { /* the stylesheet opens it, until an update */ }
  });
  // Issue #1721: the same link pressed again changes no address, so nothing above hears it: a line the reader closed opens again.
  document.addEventListener("click", function (ev) {
    var link = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("a") : null;
    if (link && location.hash.length > 1 && link.getAttribute("href") === location.hash) { try { openNamedFold(); } catch (e) { /* the fold stays closed */ } }
  });
  // ---- issue #1193: a subscription's sign-in from the browser ----
  // Each [data-login-box] starts its connection's login on the console's host, then reads its frames every 2 s: the
  // provider's page as a link, a code to type there, a notice by its id (issue #1397), a question answered in a small
  // form, and how it ended. Every value is set as text or as an href the server already held to the providers' origins; a
  // notice's words and link are LOGIN_NOTICES', never the frame's.
  function loginNotice(f, el) {
    var notice = f && typeof f.id === "string" && own(LOGIN_NOTICES, f.id) ? LOGIN_NOTICES[f.id] : null;
    if (!notice) return null;
    var p = el("p", notice.text + " ");
    var a = el("a", notice.label, "link");
    a.href = notice.url; a.target = "_blank"; a.rel = "noopener noreferrer";
    p.appendChild(a);
    return p;
  }
  var loginBoxes = typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-login-box]") : [];
  for (var lb = 0; lb < loginBoxes.length; lb++) (function (box) {
    var button = box.querySelector("button");
    var live = box.querySelector("[data-login-live]");
    var connection = box.getAttribute("data-connection");
    var id = null;
    var shown = "";
    function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; }
    function show(state) {
      var key = JSON.stringify(state);
      if (key === shown) return;
      shown = key;
      live.hidden = false;
      live.textContent = "";
      (state.frames || []).forEach(function (f) {
        var kind = f.t;
        if (kind === "link") { var p = el("p"); var a = el("a", "Open the provider's sign-in page", "link"); a.href = f.url; a.target = "_blank"; a.rel = "noopener noreferrer"; p.appendChild(a); live.appendChild(p); }
        if (kind === "code") { var c = el("p", "Type this code there: "); c.appendChild(el("b", f.code)); live.appendChild(c); }
        if (kind === "notice") { var n = loginNotice(f, el); if (n) live.appendChild(n); }
        if (kind === "done") live.appendChild(el("p", "Signed in: " + connection + " is " + f.state + "."));
        if (kind === "failed") live.appendChild(el("p", "The sign-in ended: " + f.code + "."));
      });
      if (state.ask) {
        var form = el("form", null, "lgn-in__ask");
        var label = el("label", state.ask.kind === "select" ? "Choose one" : state.ask.hint === "callback-url" ? "Paste the whole address the browser ended on, its page on this computer (127.0.0.1)" : "Paste the code the provider shows");
        var input;
        if (state.ask.kind === "select") {
          input = document.createElement("select");
          (state.ask.options || []).forEach(function (o) { var opt = el("option", o.label); opt.value = String(o.n); input.appendChild(opt); });
        } else {
          input = document.createElement("input");
          input.className = "input input--code";
          input.autocomplete = "off";
        }
        input.id = "login-answer-" + connection;
        label.htmlFor = input.id;
        var send = el("button", "Send", "btn btn--sm");
        send.type = "submit";
        form.appendChild(label); form.appendChild(input); form.appendChild(send);
        form.addEventListener("submit", function (ev) { ev.preventDefault(); post("/api/setup/login/answer", { id: id, text: input.value }).then(function () { shown = ""; poll(); }); });
        live.appendChild(form);
      }
      if (state.state === "running") {
        var stop = el("button", "Cancel the sign-in", "btn btn--sm btn--ghost");
        stop.type = "button";
        stop.addEventListener("click", function () { post("/api/setup/login/cancel", { id: id }).then(function () { poll(); }); });
        live.appendChild(stop);
      }
    }
    function poll() {
      if (id === null || typeof fetch !== "function") return;
      fetch("/api/setup/login?id=" + encodeURIComponent(id), { credentials: "same-origin" }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) { return { ok: res.ok, status: res.status, body: json }; });
      }).then(function (r) {
        if (!r.ok) { live.hidden = false; live.textContent = errorOf(r); button.disabled = false; return; }
        show(r.body);
        if (r.body.state === "running") setTimeout(poll, 2000);
        else button.disabled = false;
      }).catch(function () { setTimeout(poll, 4000); });
    }
    if (button && live && connection) button.addEventListener("click", function () {
      button.disabled = true;
      post("/api/setup/login", { connection: connection }).then(function (r) {
        if (!r.ok) { button.disabled = false; live.hidden = false; live.textContent = errorOf(r); return; }
        id = r.body.id;
        shown = "";
        poll();
      });
    });
  })(loginBoxes[lb]);
  // ---- issue #1293 (PR 6b): a subscription's sign-in on the host that owns it ----
  // Each [data-host-login-box] follows one sign-in session its host's worker runs, once the person confirmed Sign in (the
  // confirm's answer names the session) or, after a reload, the person's own session of that connection the console still
  // keeps. Every 2 s it reads the session's frames: the provider's page as a link to open in a new tab, a code to type
  // there, the question it asks as a small form, and how it ended. The answer is posted once, sealed by the console to the
  // host's key; its field is emptied as it is sent and on pagehide, and it is never kept in this page.
  var hostLoginBoxes = {};
  function siteOf(url) { try { return new URL(url).host; } catch (e) { return "the vendor"; } }
  var hostLoginEls = typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-host-login-box]") : [];
  for (var hb = 0; hb < hostLoginEls.length; hb++) (function (box) {
    var live = box.querySelector("[data-host-login-live]");
    var host = box.getAttribute("data-host");
    var connection = box.getAttribute("data-connection");
    // Issue #1264: an MCP server's sign-in is the same session under its own operation, so a name both share is not mixed up.
    var op = box.getAttribute("data-login-op") || "auth-login";
    var mcp = op === "mcp-login";
    // Issue #1870: and so is a machine's to an agent for its jobs, which the page names.
    var named = box.getAttribute("data-login-name");
    // Issue #1762: on Set up the same box signs a first login in, by the console's own child on its machine: it needs no worker, so it has no
    // session of a host's, and the login's id is that child's to give. \`provider\` is what the person chose there.
    var provider = box.getAttribute("data-setup-login");
    if (!live || !host || !(connection || provider)) return;
    // Issue #1756: on the sign-in page the question, the end and the button that starts it each have their own step.
    var askAt = box.querySelector("[data-host-login-ask]") || live;
    var endAt = box.querySelector("[data-host-login-end]") || live;
    var startAt = box.querySelector("[data-host-login-start]");
    var keeps = box.getAttribute("data-keeps") !== null;
    var id = null;
    var shown = "";
    var timer = null;
    // What went wrong with the last answer, kept over the next reads until another one is sent; and whether the person has just
    // acted here, so the focus goes on to what they do next instead of falling to the page.
    var refusal = "";
    var follow = false;
    function el(tag, text, cls) { var e = document.createElement(tag); if (text !== undefined && text !== null) e.textContent = text; if (cls) e.className = cls; return e; }
    // Issue #1605: a login's box stands in its card's fold, which opens for it; since #1717 in a part of the page too.
    function reveal() { var fold = closestOf(box, "details"); if (fold) fold.open = true; var part = partOf(box); if (part) part.setAttribute("data-part-open", ""); live.hidden = false; }
    function say(text) { reveal(); live.textContent = text; }
    function show(state) {
      var key = JSON.stringify([state, refusal]);
      if (key === shown) return;
      shown = key;
      var now = document.activeElement;
      var here = follow && (!now || now === document.body || (typeof box.contains === "function" && box.contains(now)));
      reveal();
      live.textContent = askAt.textContent = endAt.textContent = "";
      if (startAt) startAt.hidden = state.state === "running";
      var opens = null;
      ((mcp || startAt) && state.outcome ? [] : state.frames || []).forEach(function (f) {
        var kind = f.t;
        if (kind === "link") { var p = el("p"); var a = el("a", mcp ? "Open the sign-in page at " + siteOf(f.url) : "Open the provider's sign-in page", mcp ? "btn btn--sm btn--primary" : "link"); a.href = f.url; a.target = "_blank"; a.rel = "noopener noreferrer"; p.appendChild(a); live.appendChild(p); opens = a; }
        if (kind === "code") { var c = el("p", "Type this code there: "); c.appendChild(el("b", f.code)); live.appendChild(c); }
        if (kind === "notice") { var n = loginNotice(f, el); if (n) live.appendChild(n); }
      });
      var ended = state.outcome ? state.outcome.t : null;
      var doneAt = ended === "done" && startAt ? document.querySelector("[data-host-login-done]") : null;
      if (doneAt) { doneAt.hidden = false; if (startAt) startAt.hidden = true; var untilAt = doneAt.querySelector("[data-host-login-until]"); if (untilAt && typeof state.until === "string") untilAt.textContent = state.until; }
      if (ended === "done") endAt.appendChild(el("p", named ? "Signed in to " + named + " for the jobs of " + host + "." : mcp ? "Signed in to " + connection + " on " + host + ". Reload to see it here." : "Signed in on " + host + ": " + connection + " is " + state.outcome.state + "."));
      if (ended === "failed") endAt.appendChild(el("p", mcp && own(MCP_AUTH_WORDS, state.outcome.code) ? "Not signed in: " + MCP_AUTH_WORDS[state.outcome.code] + "." : !mcp && own(LOGIN_ENDED_WORDS, state.outcome.code) ? "Not signed in: " + LOGIN_ENDED_WORDS[state.outcome.code] + "." : "The sign-in on " + host + " ended: " + state.outcome.code + "."));
      if (ended === "failed" && keeps && state.outcome.code !== "auth-binding-changed") endAt.appendChild(el("p", named ? "Nothing changed: the sign-in in use goes on." : "Nothing changed: the sign-in it had stays until it ends."));
      if (ended === "failed" && !mcp && state.outcome.code === "auth-account-changed" && box.getAttribute("data-add")) { var add = el("a", "Add it as a login", "btn btn--sm"); add.href = box.getAttribute("data-add"); endAt.appendChild(add); }
      if (state.state === "gone") endAt.appendChild(el("p", "The sign-in on " + host + " is no longer kept: it ended a while ago. Reload to see the connection's state."));
      if (state.state === "running" && state.ask) {
        var ask = state.ask;
        var form = el("form", null, "lgn-in__ask");
        var label = el("label", ask.kind === "select" ? (named ? "Which plan do the jobs use?" : "Choose one") : ask.hint === "callback-url" ? "Paste the whole address the browser ended on, the page on 127.0.0.1 that did not load" : ask.hint === "client-id" ? "Client id of the app you made" : ask.hint === "client-secret" ? "Client secret of that app, or a single - if it has none" : "Paste the code the provider shows");
        var input;
        if (ask.kind === "select") {
          input = document.createElement("select");
          (ask.options || []).forEach(function (o) { var opt = el("option", o.label); opt.value = String(o.n); input.appendChild(opt); });
        } else {
          input = document.createElement("input");
          input.className = "input input--code";
          input.autocomplete = "off";
          input.setAttribute("data-host-login-answer", "");
          if (ask.hint === "client-secret") { input.setAttribute("type", "password"); input.autocomplete = "new-password"; }
        }
        input.id = "host-login-answer-" + (mcp ? "mcp-" : named ? "agent-" : "") + host + "-" + connection;
        label.htmlFor = input.id;
        var send = el("button", "Send", "btn btn--sm");
        send.setAttribute("type", "submit");
        form.appendChild(label); form.appendChild(input); form.appendChild(send);
        form.addEventListener("submit", function (ev) {
          ev.preventDefault();
          var text = input.value;
          input.value = "";
          send.disabled = true;
          refusal = "";
          follow = true;
          (provider ? post("/api/setup/login/answer", { id: id, text: text }, true) : post("/api/host/login/answer", { host: host, session: id, ask: ask.n, text: text }, true)).then(function (r) {
            text = null;
            shown = "";
            if (!r.ok) refusal = errorOf(r);
            poll();
          }, function () { text = null; shown = ""; refusal = "The console could not be reached, so the answer may not have been sent. Read what the sign-in shows before you answer again."; poll(); });
        });
        askAt.appendChild(form);
        if (refusal) { var refused = el("p", refusal); refused.id = input.id + "-refused"; refused.setAttribute("role", "alert"); input.setAttribute("aria-describedby", refused.id); askAt.appendChild(refused); }
        if (mcp && ask.hint === "callback-url") live.appendChild(el("p", "In a browser on " + host + " itself nothing needs pasting: this page finishes by itself."));
      }
      if (state.state === "running") {
        var stop = el("button", "Cancel the sign-in", "btn btn--sm btn--ghost");
        stop.setAttribute("type", "button");
        stop.addEventListener("click", function () { stop.disabled = true; (provider ? post("/api/setup/login/cancel", { id: id }, true) : post("/api/host/login/cancel", { host: host, session: id }, true)).then(function (r) { if (!r.ok) endAt.appendChild(el("p", errorOf(r))); shown = ""; poll(); }); });
        endAt.appendChild(stop);
      }
      // A sign-in page to open comes before the address to paste after it, but for an answer to give again; with neither, the box itself, so what it says is read.
      if (here && (state.ask || state.state !== "running")) {
        follow = false;
        var next = (refusal ? null : opens) || askAt.querySelector("[data-host-login-answer]") || askAt.querySelector("select") || (doneAt ? doneAt.querySelector("[tabindex]") : null) || endAt;
        if (next === endAt) endAt.setAttribute("tabindex", "-1");
        if (typeof next.focus === "function") next.focus();
      }
    }
    // The console keeps no such sign-in: it began anew, or the person's own session ended. Nothing here can go on, so it is to start again.
    function lost(text) {
      var held = document.activeElement && typeof box.contains === "function" && box.contains(document.activeElement);
      id = null; shown = ""; refusal = "";
      live.textContent = askAt.textContent = endAt.textContent = "";
      if (startAt) startAt.hidden = false;
      say(text);
      if (held) { live.setAttribute("tabindex", "-1"); if (typeof live.focus === "function") live.focus(); }
    }
    function poll() {
      if (timer !== null) { clearTimeout(timer); timer = null; }
      if (id === null || typeof fetch !== "function") return;
      fetch("/api/" + (provider ? "setup/login?id=" + encodeURIComponent(id) : "host/login?host=" + encodeURIComponent(host) + "&session=" + encodeURIComponent(id)), { credentials: "same-origin" }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (json) { return { ok: res.ok, status: res.status, body: json }; });
      }).then(function (r) {
        if (!r.ok) { if (r.status === 503) timer = setTimeout(poll, 4000); else lost(errorOf(r)); return; }
        if (provider && setupLoginOver(r.body)) return;
        show(r.body);
        if (r.body.state === "running") timer = setTimeout(poll, 2000);
      }).catch(function () { timer = setTimeout(poll, 4000); });
    }
    // A child's frames end with how it ended, where a host's session says that beside them. Signed in, the page is read again: the login stands on it.
    function setupLoginOver(state) {
      state.outcome = (state.frames || []).filter(function (frame) { return ["done", "failed"].indexOf(frame.t) !== -1; })[0] || null;
      if (!state.outcome || state.outcome.t !== "done") return false;
      location.assign("/setup");
      return true;
    }
    if (provider) {
      var starter = box.querySelector("[data-host-login-start] button"), terms = box.querySelector("[data-setup-login-terms]");
      if (starter) starter.addEventListener("click", function () {
        starter.disabled = true;
        follow = true;
        say("The sign-in is starting on " + host + ".");
        post("/api/setup/login", { provider: provider, another: box.getAttribute("data-another") !== null, terms: Boolean(terms && terms.checked) }, true).then(function (r) {
          starter.disabled = false;
          if (!r.ok) { say(errorOf(r)); return; }
          id = r.body.id; shown = ""; refusal = ""; poll();
        }, function () { starter.disabled = false; say("The console could not be reached, so nothing was started."); });
      });
      // After a reload: this person's own, where it still runs.
      if (typeof fetch === "function") fetch("/api/setup/login?provider=" + encodeURIComponent(provider), { credentials: "same-origin" }).then(function (res) { return res.ok ? res.json() : null; }).then(function (b) {
        if (id === null && b && typeof b.id === "string" && b.state === "running") { id = b.id; poll(); }
      }).catch(function () { /* nothing to pick up */ });
      return;
    }
    hostLoginBoxes[op + "/" + host + "/" + connection] = function (session) { id = session; shown = ""; refusal = ""; follow = true; say("The sign-in is starting on " + host + "."); poll(); };
    // After a reload: this person's own session of the connection, where the console still keeps one running.
    if (typeof fetch === "function") fetch("/api/host/login?host=" + encodeURIComponent(host) + "&connection=" + encodeURIComponent(connection) + (op === "auth-login" ? "" : "&op=" + encodeURIComponent(op)), { credentials: "same-origin" }).then(function (res) { return res.ok ? res.json() : null; }).then(function (b) {
      if (id === null && b && typeof b.session === "string" && b.state === "running") { id = b.session; show(b); timer = setTimeout(poll, 2000); }
    }).catch(function () { /* nothing to pick up */ });
  })(hostLoginEls[hb]);
  /** The confirm of Sign in named its session: the connection's box follows it. False where this page has no such box. */
  function followHostLogin(b) {
    var start = b && typeof b.host === "string" && typeof b.connection === "string" ? hostLoginBoxes[(b.loginOp === "mcp-login" || b.loginOp === "agent-login" ? b.loginOp : "auth-login") + "/" + b.host + "/" + b.connection] : null;
    if (typeof start !== "function" || typeof b.loginSession !== "string" || !(new RegExp("^[a-f0-9]{32}$")).test(b.loginSession)) return false;
    start(b.loginSession);
    return true;
  }
  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (ev.defaultPrevented || !form || typeof form.matches !== "function" || !form.matches("form.filterbar")) return;
    var els = form.elements || [];
    var off = [];
    for (var i = 0; i < els.length; i++) {
      if (els[i].name && !els[i].disabled && els[i].value === "") {
        els[i].disabled = true;
        off.push(els[i]);
      }
    }
    if (off.length > 0) later(function () { for (var j = 0; j < off.length; j++) off[j].disabled = false; }, 0);
  });
  // ---- Spend's pages: the labels fitted to their charts ----
  if (page === "insights" || (typeof page === "string" && page.indexOf("insights-") === 0)) {
    try { fitInsightsLabels(); } catch (e) { /* the labels stay as drawn */ }
  }
  function fitInsightsLabels() {
${FIT_JS}
  }
  // ---- Automations > Map (issue #1711): the drawing's labels fitted to their chips, and Escape ----
  // The map is links and needs no script: a line opens its rule through the address. This adds that a label of the drawing is
  // fitted in the reader's own font, and that Escape closes the opened rule.
  if (page === "automation-map") {
    try { fitInsightsLabels(); } catch (e) { /* the labels stay as drawn */ }
    document.addEventListener("keydown", function (e) {
      // An Escape the person menu or a dialog took is not the map's.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      var url = new URL(location.href);
      if (!url.searchParams.has("select")) return;
      url.searchParams.delete("select");
      location.assign(url.pathname + url.search);
    });
  }
  // ---- the action forms (issue #642) and the confirm slot (issue #737) ----
  // The one slot a preview opens in, drawn by the server after the content (an operator's page on a console that is
  // not read-only) and hidden; its first contents are the previewing skeleton, kept to put back. Which form it is open
  // for, the ticket a preview answered and the live updates held back by a panel in use live here, in this closure.
  var slot = document.getElementById(CONFIRM_SLOT_ID);
  var skeleton = slot ? slot.innerHTML : "";
  var slotOwner = null;
  var slotConfirming = false;
  // A press that applies at once is on its way (below): the slot holds it and stays hidden until it has something to say.
  var slotQuiet = false;
  // The slot shows what became of a change of which some was made: its Reload reads the page as after any change (reloadDone).
  var slotMade = false;
  var slotForm = null;
  // The button that opened the slot and the card that asked (slotCard), where closing it gives the focus back, and how
  // to find that button again in the card once a swap has replaced it (slotFind, from formKey).
  var slotOpener = null;
  var slotCardEl = null;
  var slotFind = null;
  var slotAction = null;
  var slotLabel = "";
  var slotTicket = null;
  var slotBody = null;
  // Issue #1192: the kept page's ask the slot holds ({ frame, action, body }), else null: Try again and Preview again
  // ask as the page did, never as a form (the frame is no form), and with the page named again.
  var slotAsk = null;
  // What was asked in place of the form's own fields (issue #1876), for Look again.
  var slotSends = null;
  // Issue #1364: a card of the Assistant's is told how its preview went. Refused for good (not there, not allowed, another state), it offers
  // a new one; a console that did not answer in time is no refusal, and the same card is tried again. A Confirm that was refused is not said
  // so: its bar has the words, and what it asked for may have been made in part.
  function askTold(r) {
    var frame = slotAsk && slotAsk.frame;
    if (!frame || typeof frame.hasAttribute !== "function" || !frame.hasAttribute("data-chat-ask") || (!r.ok && [400, 403, 404, 409].indexOf(r.status) < 0)) return;
    try { frame.dispatchEvent(new CustomEvent(r.ok ? "pi-dispatch-previewed" : "pi-dispatch-refused")); } catch (e) { /* the card keeps its button */ }
  }
  // The card as it stands on the page: its message may have been drawn again since it asked, and a preview after a node that is gone shows nowhere.
  function cardNow(frame) {
    if (frame.isConnected !== false) return frame;
    var by = frame.hasAttribute("data-chat-key") ? "data-chat-key" : "data-chat-undo-of";
    var all = document.querySelectorAll("[" + by + "]");
    for (var i = 0; i < all.length; i++) if (all[i].getAttribute(by) === frame.getAttribute(by)) return all[i];
    return frame;
  }
  var slotPreviewController = null;
  function abortSetupPreview() {
    if (slotPreviewController) slotPreviewController.abort();
    slotPreviewController = null;
  }
  var setupPrivateEnded = false;
  var setupInviteBox = null;
  var setupInviteTimer = null;
  // Issue #1293 (PR 5): the actions whose form holds a private value (a provider key, a host's secret): never kept for
  // Preview again, the field cleared as it is sent, the preview cancelled with its reply, and the field cleared on pagehide
  // and sign-out. A webhook secret generated on confirm is shown once (showSecretOnce) and forgotten the same way.
  var PRIVATE_KEY_ACTIONS = ["setup-provider-key", "setup-provider-key-replace", "host-secret-add", "host-secret-replace", "host-forge-connect"];
  function isPrivateKey(action) { return PRIVATE_KEY_ACTIONS.indexOf(action) >= 0; }
  function heldPrivately(action) { return typeof action === "string" && (action.indexOf("setup-") === 0 || isPrivateKey(action)); }
  var secretShownBox = null;
  var secretShownTimer = null;
  function clearProviderKeyFields() {
    var fields = typeof document.querySelectorAll === "function" ? document.querySelectorAll('form[data-provider-key-form] input[name="value"], form[data-secret-form] input[name="value"], input[data-host-login-answer]') : [];
    for (var pk = 0; pk < fields.length; pk++) fields[pk].value = "";
  }
  function endSetupPrivate() {
    setupPrivateEnded = true;
    clearProviderKeyFields();
    forgetSetupInvitation();
    forgetSecretShown();
    // Invalidate in-flight previews too, so a late reply cannot restore Confirm after navigation or sign-out.
    if (slot && heldPrivately(slotAction)) closeSlot();
  }
  function forgetSecretShown() {
    if (secretShownTimer !== null && typeof clearTimeout === "function") clearTimeout(secretShownTimer);
    secretShownTimer = null;
    if (secretShownBox) secretShownBox.textContent = "This secret is no longer shown here, and the console keeps no copy. Generate another if it was not pasted.";
    secretShownBox = null;
  }
  // Issue #1293 (PR 5): a webhook secret the console generated and its host could not set at the forge, shown once in
  // the slot with Copy, in this page's memory alone (never storage, never the URL), for at most five minutes.
  // A refused or partial answer that may have written it carries its own words of what is known (said): they lead,
  // and the value follows them once, as an applied one's does.
  function showSecretOnce(shown, said) {
    if (setupPrivateEnded || signingOut || !shown || typeof shown.value !== "string" || !(new RegExp("^[0-9a-f]{64}$")).test(shown.value)) return false;
    forgetSecretShown();
    var forge = typeof shown.forge === "string" && /^[A-Za-z ]{1,20}$/.test(shown.forge) ? shown.forge : "the forge";
    var key = typeof shown.key === "string" && /^[A-Z_][A-Z0-9_]{0,127}$/.test(shown.key) ? shown.key : "the secret";
    slotSays(typeof said === "string" && said ? said + " Copy it now: it is shown only here, once, and never again." : key + " is written. Copy it now and paste it into " + forge + "'s webhook form for this receiver: it is shown only here, once, and never again.");
    var message = inSlot("[data-slot-message]");
    if (!message || typeof document.createElement !== "function") return false;
    var box = document.createElement("div");
    box.setAttribute("data-secret-shown", "");
    box.setAttribute("role", "status");
    var command = document.createElement("div"); command.className = "cmd";
    var code = document.createElement("code"); code.textContent = shown.value;
    var copy = document.createElement("button"); copy.setAttribute("type", "button"); copy.hidden = true;
    copy.setAttribute("data-copy", ""); copy.className = "btn btn--sm"; copy.textContent = "Copy";
    command.appendChild(code); command.appendChild(copy); box.appendChild(command);
    message.after(box);
    secretShownBox = box;
    copyButtons(box);
    secretShownTimer = later(forgetSecretShown, 5 * 60 * 1000);
    slotDisable("[data-cancel]", false);
    return true;
  }
  // What was sent is what stands now, and the page is not read again for it: its fields are no change left to apply, or the next press would
  // ask whether to drop them (issue #1762).
  function standsAsSent(form) {
    var fields = form && form.elements ? form.elements : [];
    for (var i = 0; i < fields.length; i++) {
      if (fields[i].type === "checkbox" || fields[i].type === "radio") fields[i].defaultChecked = fields[i].checked;
      else if (typeof fields[i].defaultValue === "string") fields[i].defaultValue = fields[i].value;
    }
  }
  // Issue #1265: Create on GitHub's answer carries the address of GitHub's form, served by the setup on the host, for this
  // person alone: a link in the slot that opens it in a new tab (the person's click, so no popup is blocked), with no
  // referrer and no opener. Never a navigation of this page, never stored, and only an address of the setup's own shape
  // (its pattern spells the scheme's slashes as a class: it is a shape to hold an address to, never an address asked).
  function githubFormLink(app) {
    if (setupPrivateEnded || signingOut || !app || typeof app.open !== "string" || !(new RegExp("^http:[/][/](?:127[.]0[.]0[.]1|[0-9]{1,3}(?:[.][0-9]{1,3}){3}):[0-9]{1,5}/start/[A-Za-z0-9_-]{43}$")).test(app.open)) return null;
    var p = document.createElement("p");
    p.setAttribute("data-github-app-open", "");
    var a = document.createElement("a");
    a.className = "btn btn--primary btn--sm"; a.setAttribute("href", app.open); a.setAttribute("target", "_blank"); a.setAttribute("rel", "noopener noreferrer"); a.textContent = "Open GitHub's form";
    p.appendChild(a);
    return p;
  }
  // Issue #1762: in the setup talk the button itself becomes that link, in its place, and nothing opens under it.
  function githubFormInPlace(form, app) {
    var link = form && typeof form.after === "function" ? githubFormLink(app) : null;
    if (link === null) return false;
    var last = form.parentNode ? form.parentNode.querySelector("[data-github-app-open]") : null;
    if (last) last.remove();
    form.hidden = true;
    form.after(link);
    if (typeof link.firstChild.focus === "function") link.firstChild.focus();
    return true;
  }
  function showGithubAppForm(app) {
    var p = githubFormLink(app);
    if (p === null) return false;
    slotSays("The setup runs on the host and waits for GitHub. Open GitHub's form, create the App there, then come back to this page: the next step shows here.");
    var message = inSlot("[data-slot-message]");
    if (!message) return false;
    message.after(p);
    slotDisable("[data-cancel]", false);
    return true;
  }
  if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", endSetupPrivate);
    // Issue #1188: the live stream goes with the page. A page the browser keeps for back and forward kept a stream request
    // still in flight as it left open on the server, holding one of the token's live-stream slots until the browser let
    // the page go, so a quick reader met the stream limit on the next page. A restored page reloads with its own stream.
    window.addEventListener("pagehide", function () { closeStreams(); });
    window.addEventListener("pageshow", function (ev) { if (ev.persisted) location.reload(); });
  }
  function forgetSetupInvitation() {
    if (setupInviteTimer !== null && typeof clearTimeout === "function") clearTimeout(setupInviteTimer);
    setupInviteTimer = null;
    if (setupInviteBox) setupInviteBox.textContent = "This link is no longer shown. Access says whether it was opened, and makes a new one.";
    setupInviteBox = null;
  }
  function cancelSetupTicket() {
    if (!slotTicket || !heldPrivately(slotAction)) return;
    var ticket = slotTicket, action = slotAction;
    slotTicket = null;
    post("/api/act/" + action + "/cancel", { ticket: ticket }, true).catch(function () { /* expiry and session cleanup remain the backstop */ });
  }
  function showSetupInvitation(invitation, started) {
    if (setupPrivateEnded || signingOut || !invitation || typeof invitation.href !== "string" || !(new RegExp("^/login/code#[A-Za-z0-9_-]{43}&invite=1$")).test(invitation.href)) return false;
    var href;
    try {
      var address = new URL(invitation.href, location.href);
      if (address.origin !== location.origin || (address.protocol !== "http:" && address.protocol !== "https:")) return false;
      href = address.href;
    } catch (e) { return false; }
    forgetSetupInvitation();
    var name = typeof invitation.name === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(invitation.name) ? invitation.name : null;
    var ends = typeof invitation.expiresAt === "number" ? new Date(invitation.expiresAt) : null;
    var until = ends === null || isNaN(ends.getTime()) ? "for a day" : "until " + timeWords("clock", ends.getTime(), nowMs(), false);
    slotSays("Send this link to " + (name || "them") + " yourself. It works once, " + until + ". It shows here once, and they need a way to reach this console.");
    var message = inSlot("[data-slot-message]");
    if (!message || typeof document.createElement !== "function") return false;
    var box = document.createElement("div");
    box.setAttribute("data-setup-invitation", "");
    box.setAttribute("role", "status");
    var command = document.createElement("div"); command.className = "cmd";
    var code = document.createElement("code"); code.textContent = href;
    var copy = document.createElement("button"); copy.setAttribute("type", "button"); copy.hidden = true;
    copy.setAttribute("data-copy", ""); copy.className = "btn btn--sm"; copy.textContent = "Copy the link";
    command.appendChild(code); command.appendChild(copy); box.appendChild(command);
    if (name !== null) {
      var back = document.createElement("form"); back.setAttribute("data-action", "setup-viewer-withdraw"); back.setAttribute("data-setup-revoke", ""); back.className = "su-act";
      var hidden = document.createElement("input"); hidden.setAttribute("type", "hidden"); hidden.setAttribute("name", "name"); hidden.setAttribute("value", name); back.appendChild(hidden);
      var undo = document.createElement("button"); undo.setAttribute("type", "submit"); undo.className = "btn btn--ghost btn--sm"; undo.textContent = "Take it back"; back.appendChild(undo); box.appendChild(back);
    }
    message.after(box);
    // The question is answered: what stands here now is the link, and one way out of it, after which the page names the invitation.
    var title = inSlot("[data-slot-title]"), mark = inSlot("[data-slot-icon=said]"), confirm = inSlot("[data-confirm]"), done = inSlot("[data-cancel]");
    if (title) title.textContent = name === null ? "The link" : "The link for " + name;
    if (mark) mark.hidden = true;
    if (confirm) confirm.hidden = true;
    if (done) done.textContent = "Done";
    setupInviteBox = box;
    copyButtons(box);
    // On the screen no longer than the link works, by this request's own round trip, which trusts neither clock.
    var remaining = Math.max(0, INVITE_TTL_MS - Math.max(0, Date.now() - started));
    setupInviteTimer = later(forgetSetupInvitation, remaining);
    slotDisable("[data-cancel]", false);
    return true;
  }

  // Bumped whenever the slot is opened or closed, so an answer that comes back for a slot since re-used is dropped.
  var slotGen = 0;
  // Why the bar in the slot says this browser is someone else's now (the person refusal's ended, "switched"), or null:
  // its Look again then goes to sign-in saying so, never a reload into the other person's console.
  var slotEnded = null;
  var countdown = null;
  // Panel id to the newest html a held panel did not take, and the panels already showing the kept-still note. No
  // prototype: an id is the server's, but "constructor" would otherwise already be "held".
  var pending = Object.create(null);
  var heldNoted = Object.create(null);
  // The ONE write of markup into the slot: an answer's server-rendered html, or the skeleton put back.
  // Every markup the script writes shows its times as the page's own are: a bar can carry a time (a waiting job's).
  function fillSlot(markup) {
    slot.innerHTML = markup;
    try { localTimes(slot); } catch (e) { /* the times stay UTC */ }
    try { copyButtons(slot); } catch (e) { /* the bar's Copy stays hidden */ }
  }
  // The slot's title takes the focus (issue #737): wherever slotAnchor put the slot, which on a page of laid-out cards
  // can be a screen away from the button that asked, a keyboard and a screen reader go on from the slot, never from the
  // page's top. The skeleton's title, else a bar's heading, else the results banner's; a heading is no control, so it
  // is made focusable by script alone (tabindex -1) and never enters the tab order. The scroll is slotInView's.
  function focusTitle() {
    var t = inSlot("[data-slot-title]") || inSlot(".pv > h2") || inSlot(".confirm__h") || inSlot(".banner__t");
    if (!t || typeof t.focus !== "function") return;
    if (typeof t.hasAttribute === "function" && typeof t.setAttribute === "function" && !t.hasAttribute("tabindex")) t.setAttribute("tabindex", "-1");
    try { t.focus({ preventScroll: true }); } catch (e) { /* focus stays where it was */ }
  }
  // The slot's box in the window; null for one that is not drawn, or where there is no layout to ask.
  function slotBox() {
    return slot && !slot.hidden && typeof slot.getBoundingClientRect === "function" && typeof innerHeight === "number" ? slot.getBoundingClientRect() : null;
  }
  // Where the window ends for a reader: at the phone's tab bar, which stays at the window's foot over the page, else at
  // the window's edge. Measured, so it is the stylesheet's own size whatever the font. The chat's dock lies over the tab
  // bar, so nothing covers a slot in it.
  function windowFoot() {
    var bar = closestOf(slot, "#fc-dock") ? null : document.querySelector(".wf-tabbar");
    var box = bar && typeof bar.getBoundingClientRect === "function" ? bar.getBoundingClientRect() : null;
    return box && box.height > 0 ? Math.min(innerHeight, box.top) : innerHeight;
  }
  // The slot brought into view by the least scroll that shows it (block: nearest), then its buttons, which moves nothing
  // when the slot shows whole; then up from under the tab bar, which no browser counts as covering anything. So a slot
  // that fits shows whole, and one taller than the window (or than the chat's log) shows its foot: what a person presses
  // is in view whatever is said above it, in any font, and the rest is a scroll up.
  function slotInView() {
    var parts = [slot, inSlot(".pv-b, .confirm__act")];
    for (var i = 0; i < parts.length; i++) if (parts[i] && typeof parts[i].scrollIntoView === "function") {
      try { parts[i].scrollIntoView({ block: "nearest" }); } catch (e) { /* the page stays where it is */ }
    }
    var box = slotBox();
    var under = box ? box.bottom - windowFoot() : 0;
    if (under > 0) window.scrollBy(0, under);
  }
  // NO CHANGE THIS SCRIPT MAKES OUTSIDE THE OPEN SLOT MOVES IT IN THE WINDOW (issue #737): a panel swapped (above the
  // slot, its height is the slot's place), the kept-still note put into the panel the slot holds, a live note shown or
  // hidden, the stale note's words, the sign-out banner. Each moves what is under it, and the slot with its Confirm went
  // below the fold a moment after the answer: at 1440 px the System page's Machines, which changes every tick, took its kept-still
  // note about 200 ms after the answer and pushed Pause's Confirm from 956 to 1020 px of a 1000 px window. So the page is
  // scrolled by what the slot moved. It is never brought into view again here (issue #1357): a slot taller than the
  // window opens at its foot, and a reader who scrolled up to its lines would be pulled back down on every tick. Only
  // where the slot showed before the change: a reader who scrolled it wholly out of view to read another card keeps
  // their place in that one. What changes no one's place is left out: the live pill's word and the transcript's status
  // line (one line each), a countdown inside the slot, and the transcript, which is drawn after every card that opens
  // the slot.
  var changing = 0;
  function outside(change) {
    if (changing > 0) return change();
    var was = slotBox();
    changing += 1;
    try { change(); } finally { changing -= 1; }
    var now = was && was.bottom > 0 && was.top < innerHeight ? slotBox() : null;
    if (now && now.top !== was.top) window.scrollBy(0, now.top - was.top);
  }
  // A fill replaces what held the focus, and a browser then hands it to the page's body: focus that was in the slot
  // goes to its new title, so an answer arriving never takes the reader's place away. edit is what the caller writes
  // into the new markup (slotSays' sentence) before either is decided.
  //
  // EVERY FILL WHILE THE SLOT IS OPEN BRINGS IT INTO VIEW AGAIN (issue #737). The scroll at open measured the skeleton;
  // an answer is taller (a list, a diff, a reserve line), and with the slot near the fold its Confirm landed below it
  // (on a phone, Retry's Confirm sat wholly under the screen's edge), so the reader saw a slot with nothing to press. The
  // least scroll (block nearest) moves nothing when the answer already shows whole.
  function refill(markup, edit) {
    var had = typeof slot.contains === "function" && document.activeElement ? slot.contains(document.activeElement) : false;
    fillSlot(markup);
    if (typeof edit === "function") edit();
    if (had) focusTitle();
    if (!slot.hidden) slotInView();
  }
  // An answer's bar into the slot, and whether its Look again leads to sign-in (slotEnded, above).
  function answerBar(b) {
    slotEnded = own(b, "ended") && isReason(b.ended) ? b.ended : null;
    refill(b.html);
    // Issue #1329: an adoption's preview holds the page it adopts, in its frame.
    try { loadFrames(slot); } catch (e) { /* the preview's frame stays empty */ }
    showSlot();
  }
  // A write answered 401 was not refused by its action: the session behind the page ended. It is asked about as a closed
  // stream is (probe): sign-in with the reason (the console's answer's, else this one's), another person's sign-in as
  // switched, a reload only into the page's own person; never the answer's text in the slot. The slot says first that
  // nothing was changed and the console is being asked (CONFIRM_SIGNED_OUT): the question may already be out for a
  // stream the browser closed, and its answer may be a while; a slot left on its skeleton meanwhile said "Previewing".
  function signedOut(r) {
    if (r.status !== 401) return false;
    var b = r.body || {};
    slotSays(CONFIRM_SIGNED_OUT);
    probe({ ok: "reload", ended: own(b, "ended") && isReason(b.ended) ? b.ended : null }, false);
    return true;
  }
  function inSlot(selector) {
    return slot && typeof slot.querySelector === "function" ? slot.querySelector(selector) : null;
  }
  function slotDisable(selector, off) {
    var b = inSlot(selector);
    if (b) b.disabled = off;
  }
  function stopCountdown() {
    if (countdown !== null && typeof clearInterval === "function") clearInterval(countdown);
    countdown = null;
  }
  // Where the slot goes: after the card that asked. That is the form's panel (a section the stream may swap, so the
  // slot is never inside it), else the banner it sits in (the done banner's Undo), else the form itself; lifted out of
  // every layout grid it sits in that says so (data-slot-after: a row of cards, where the slot would be one more
  // cell), to after the outermost. A column with no such mark keeps the slot right under its card.
  //
  // A panel longer than a screen says which of its parts asked (data-slot-here, issue #1357), and the slot goes right under
  // that one, inside the panel: what a task needs in the side panel, where the slot stood 550 px below the button. On the
  // Tasks board that part is a card in a lane 228 px wide, where an approval's lines made a bar 1,167 px high with its
  // Confirm below the window; so the lanes say the slot goes above them (data-slot-above), as wide as the board, and the
  // card that asked wears a ring while it is open (askedBy). The panel is held while the slot is open in it (inUse), and a
  // swap takes the slot out first (slotOut), so new markup never takes the page's one slot with it.
  function slotCard(form) {
    return (typeof form.closest === "function" && (form.closest("section[data-panel]") || form.closest(".banner"))) || form;
  }
  function slotAnchor(form) {
    // Issue #1359: a form whose card draws its preview beside it, in another column (data-slot-to, the id of a place there: an
    // always-on automation's Edit tab, where the change stands right of its groups), puts the slot in that place.
    var to = typeof form.getAttribute === "function" ? form.getAttribute("data-slot-to") : null;
    var there = to && typeof document.getElementById === "function" ? document.getElementById(to) : null;
    if (there) return there;
    var line = slotLine(form);
    if (line) return line;
    var here = closestOf(form, "[data-slot-here]");
    if (here) return here;
    var anchor = slotCard(form);
    for (var at = anchor.parentElement; at; at = at.parentElement) if (typeof at.hasAttribute === "function" && at.hasAttribute("data-slot-after")) anchor = at;
    return anchor;
  }
  // A line that holds its preview under itself, as wide as the list (data-slot-line, issue #1875: a site on Network). In a table the slot gets a
  // row of its own, which goes again with it (leaveLine).
  var slotRow = null;
  function slotLine(form) {
    var line = closestOf(form, "[data-slot-line]");
    var tr = line ? closestOf(line, "tr") : null;
    if (!tr) return line;
    slotRow = document.createElement("tr");
    slotRow.className = "wnet-slot";
    var cell = document.createElement("td"), at = document.createElement("span");
    cell.colSpan = tr.children.length;
    cell.appendChild(at);
    slotRow.appendChild(cell);
    tr.after(slotRow);
    return at;
  }
  // The row goes, and the slot stands after its card until something opens it again.
  function leaveLine() {
    var row = slotRow;
    slotRow = null;
    if (!row) return;
    var card = closestOf(row, "section[data-panel]");
    if (card && row.contains(slot)) card.after(slot);
    row.remove();
  }
  function closestOf(el, selector) {
    return typeof el.closest === "function" ? el.closest(selector) : null;
  }
  // The card whose preview stands above its lanes, marked; null unmarks it.
  var slotAsked = null;
  function askedBy(card) {
    if (slotAsked && slotAsked.classList) slotAsked.classList.remove("tk--asked");
    slotAsked = card;
    if (card && card.classList) card.classList.add("tk--asked");
  }
  function slotOut(panel) {
    if (slot && panel && typeof panel.contains === "function" && panel.contains(slot) && typeof panel.after === "function") panel.after(slot);
  }
  // \`at\`, where given (issue #1192: a kept page's ask, above its frame), is where the slot goes in place of
  // \`slotAnchor\`'s place, so it is there before it is brought into view and focused.
  // \`quiet\`: a press that applies at once, whose slot is filled and placed as any other and shown only by showSlot.
  function openSlot(form, action, label, opener, at, quiet) {
    abortSetupPreview();
    cancelSetupTicket();
    forgetSetupInvitation();
    stopCountdown();
    slotGen += 1;
    fillSlot(skeleton);
    var title = inSlot("[data-slot-title]");
    // A run in a folder looks for changes there first, in a time of its own (\`gitDirty\`), and the title says what is waited for.
    if (title) title.textContent = "Previewing: " + label + (action === "run-enqueue" ? ". It looks for changes in the folder first, which may take half a minute" : "");
    slotDisable("[data-confirm]", true);
    var above = at || closestOf(form, "[data-slot-line]") ? null : closestOf(form, "[data-slot-above]");
    leaveLine();
    var anchor = at || slotAnchor(form);
    if (above && typeof above.before === "function") above.before(slot);
    else if (typeof anchor.after === "function") anchor.after(slot);
    // Add this to it has its form elsewhere: the task its button stands beside is the one that asks (issue #1698).
    askedBy(above ? closestOf(form, "[data-slot-here]") || closestOf(form, "li") : opener && typeof opener.getAttribute === "function" && opener.getAttribute("form") === "wn-add" ? closestOf(opener, "li") : null);
    slotQuiet = quiet === true;
    slot.hidden = slotQuiet;
    pageReset(false);
    if (!slotQuiet) {
      pagesAway();
      slotInView();
      focusTitle();
    }
    if (form !== slotForm) putBack();
    var was = slotOwner;
    slotOwner = typeof form.closest === "function" ? form.closest("section[data-panel]") : null;
    slotForm = form;
    slotOpener = opener || null;
    slotCardEl = slotCard(form);
    slotFind = formKey(form, form.getAttribute("data-action") || action, slotOpener);
    slotAction = action;
    slotLabel = label;
    slotTicket = null;
    slotAsk = null;
    slotEnded = null;
    slotMade = false;
    // The slot moved on from another panel: that one is no longer held by it.
    if (was && was !== slotOwner) release();
    return slotGen;
  }
  // ---- a press that applies at once (issue #1309) ----
  // THE ONE WAY, for every act that only narrows what may happen (the kit's \`atOnce\` forms and switches: data-at-once). It
  // asks the same preview and confirms it here, where the server's own answer says it applies at once (\`atOnce\`) and is not paid: every
  // check, the audit row and the Undo are as for any other. Nothing opens or scrolls on the way. Once it is made the page
  // is read again with its done banner in view and holding the focus (landDone), its Undo among the next stops. Anything else it
  // answers, a refusal, no change, more than a stop, a confirm that failed, opens the slot as any preview does.
  //
  // A page read again drops what a person typed elsewhere on it. So where another form holds a change not applied yet, the
  // press waits for a Confirm as any other does, and its bar says why (unsaidBy).
  function showSlot() {
    if (!slotQuiet) return;
    slotQuiet = false;
    slot.hidden = false;
    pagesAway();
    slotInView();
    focusTitle();
  }
  function atOnceForm(form) {
    return typeof form.hasAttribute === "function" && form.hasAttribute("data-at-once");
  }
  // Whether a form of the page other than \`form\` holds a field changed from what the server drew, in the slot never.
  function changedBeside(form) {
    var forms = typeof document.querySelectorAll === "function" ? document.querySelectorAll("form") : [];
    for (var i = 0; i < forms.length; i++) {
      if (forms[i] === form || typeof forms[i].querySelectorAll !== "function" || (typeof slot.contains === "function" && slot.contains(forms[i]))) continue;
      if (changedForm(forms[i])) return true;
    }
    return false;
  }
  // Whether a form holds a field changed from what the server drew, wherever its fields stand: a council's are spread over the panels of
  // its page and name their form (\`form="..."\`, issue #1709), which the form's own list of fields knows and a search inside it does not.
  function changedForm(form) {
    var fields = [], lists = [], all = form.elements || [];
    for (var i = 0; i < all.length; i++) {
      if (all[i].tagName === "SELECT") lists.push(all[i]);
      else if (all[i].tagName === "TEXTAREA" || (all[i].tagName === "INPUT" && all[i].type !== "hidden")) fields.push(all[i]);
    }
    return changedIn(fields, lists) !== null;
  }
  // The bar's line for such a press, over its buttons.
  function unsaidBy() {
    var act = inSlot(".pv-b, .confirm__act");
    if (!act || typeof act.before !== "function") return;
    var line = document.createElement("p");
    line.className = "confirm__note";
    line.textContent = AT_ONCE_WAITS;
    act.before(line);
    slotInView();
  }
  // THE ONE WAY a page is read again after a change was made (issue #1309): every confirmed write's, whether a person confirmed
  // it or the page did, so no page asks for it. What was done stands in a banner over the page, and the reader pressed far
  // below it: the browser would put them back there, where nothing says that it was made. The entry's own state carries to the
  // page that comes that it lands, and where the reader was; the browser is told to leave the scroll alone.
  // A change whose own page is at another address (\`to\`, issue #1358) is read there, and lands there the same way: an entry's
  // state stays with the entry, so the tab's own storage tells the page at that address, once.
  var landing = false;
  var landed = false;
  var LANDS_AT = "pd-lands-at";
  // The page a form says is read once its change was made (data-lands, issue #1470: a To do's address says which of its choices was
  // open, which is over then), or null for the one it stands on.
  function landsOn(form) {
    var to = form && typeof form.getAttribute === "function" ? form.getAttribute("data-lands") : null;
    return typeof to === "string" && /^[/][^/\\\\]/.test(to) && to.split("#")[0] !== location.pathname + location.search ? to : null;
  }
  function reloadDone(to) {
    if (typeof to === "string") {
      try { sessionStorage.setItem(LANDS_AT, to); } catch (e) { /* the page comes all the same */ }
      location.assign(to);
      return;
    }
    landing = true;
    try {
      var state = history.state !== null && typeof history.state === "object" ? history.state : {};
      history.replaceState(Object.assign({}, state, { done: Math.max(0, Math.round(Number(window.scrollY) || 0)) }), "");
      history.scrollRestoration = "manual";
    } catch (e) { /* the page is read again all the same */ }
    location.reload();
  }
  // At the start of a page that comes after a change: its done banner in view, the title holding the focus. A page that draws
  // none (its banner went to another tab, or expired) is where the reader had it.
  function landDone() {
    var state = null, at = null;
    try { state = history.state; } catch (e) { /* no entry to ask */ }
    try { at = sessionStorage.getItem(LANDS_AT); if (at !== null) sessionStorage.removeItem(LANDS_AT); } catch (e) { /* nothing is kept where nothing can be */ }
    var back = state !== null && typeof state === "object" && typeof state.done === "number" ? state.done : null;
    if (back === null && (at === null || at.split("#")[0] !== location.pathname + location.search)) return;
    if (back !== null) {
      var left = Object.assign({}, state);
      delete left.done;
      try { history.replaceState(left, ""); } catch (e) { /* it lands once more at the next reload */ }
    }
    var title = document.querySelector("[data-done] .banner__t");
    var land = function () {
      try {
        if (!title) { if (back !== null) window.scrollTo(0, back); return; }
        title.setAttribute("tabindex", "-1");
        title.focus({ preventScroll: true });
        landed = true;
        title.scrollIntoView({ block: "center" });
      } catch (e) { /* the banner is over the page all the same */ }
    };
    land();
    if (typeof window.addEventListener !== "function") return;
    // Again once the page is whole: an address with a fragment is scrolled to as the last of it arrives.
    window.addEventListener("load", land);
    // The scroll is the browser's again only as the page is left: Chrome puts the old one back right after \`load\` if it may by
    // then. Not where it is left by the next change, whose page lands here too.
    window.addEventListener("pagehide", function () {
      if (landing) return;
      try { history.scrollRestoration = "auto"; } catch (e) { /* the next page asks for itself */ }
    });
  }
  landDone();
  // Whether el is still in the page: a panel the stream swapped has new nodes, and its old button is in none.
  function inPage(el) {
    return Boolean(el) && typeof document.contains === "function" && document.contains(el);
  }
  // A form as the slot can find it again: its action, its hidden fields as drawn (name and value, in order), and which
  // of its submit buttons opened the slot (-1 for none of them).
  function formKey(form, action, opener) {
    var fields = [];
    var hidden = typeof form.querySelectorAll === "function" ? form.querySelectorAll("input[type=hidden]") : [];
    for (var i = 0; i < hidden.length; i++) fields.push([hidden[i].name, hidden[i].value]);
    var buttons = typeof form.querySelectorAll === "function" ? form.querySelectorAll("button[type=submit]") : [];
    var at = -1;
    for (var j = 0; j < buttons.length; j++) if (buttons[j] === opener) at = j;
    return { action: action, fields: JSON.stringify(fields), at: at };
  }
  // The button in the card that does what the opener did: in the form with the opener's action and the same hidden
  // fields, the button at the opener's place (else its first submit button); null where the card holds no such form.
  function sameButton(card, find) {
    if (!find || typeof card.querySelectorAll !== "function" || !/^[a-z0-9-]{1,40}$/.test(find.action)) return null;
    var forms = card.querySelectorAll('form[data-action="' + find.action + '"]');
    for (var i = 0; i < forms.length; i++) {
      var key = formKey(forms[i], find.action, null);
      if (key.fields !== find.fields) continue;
      var buttons = forms[i].querySelectorAll("button[type=submit]");
      // A step of a To do has no button: its box is the press (issue #1470).
      return buttons[find.at] || buttons[0] || (forms[i].hasAttribute("data-tick") ? forms[i].querySelector("input[type=checkbox]") : null);
    }
    return null;
  }
  // The focus back where the reader was before the slot opened (issue #737): the button that opened it; else, when the
  // stream swapped that button's panel while the slot held it, the same button in the swapped card (sameButton: on
  // the System page Machines is drawn anew on every tick, so its button was always replaced and the focus always
  // fell to the card); else the card that asked, focusable by script alone as the slot's title is. Without it, Close
  // and Cancel removed the control that held the focus and the browser gave it to the page's body, so the next Tab
  // started from the top of the page, in another panel.
  function focusBack(opener, card, find) {
    var to = inPage(opener) ? opener : inPage(card) ? sameButton(card, find) || card : null;
    if (!to || typeof to.focus !== "function") return;
    if (to === card && !/^(INPUT|TEXTAREA)$/.test(to.tagName) && typeof to.hasAttribute === "function" && typeof to.setAttribute === "function" && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
    try { to.focus(); } catch (e) { /* the focus stays on the page */ }
  }
  function closeSlot() {
    abortSetupPreview();
    cancelSetupTicket();
    forgetSetupInvitation();
    slotBody = null;
    // Asked before the fill takes what holds it. In the slot, or on nothing (a browser that does not focus a button on
    // a click, Safari's, leaves the body focused when Cancel is pressed): never focus the reader put elsewhere.
    var active = document.activeElement;
    var had = !active || active === document.body || (typeof slot.contains === "function" && slot.contains(active));
    var opener = slotOpener;
    var card = slotCardEl;
    var find = slotFind;
    stopCountdown();
    slotGen += 1;
    slotQuiet = false;
    fillSlot(skeleton);
    slot.hidden = true;
    leaveLine();
    pagesBack();
    try { viewHeights(); } catch (e) { /* a page keeps the height it had */ }
    askedBy(null);
    slotOwner = null;
    putBack();
    // The line whose preview was open goes with the others a search left out.
    Array.prototype.forEach.call(typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-find-site]") : [], function (box) { if (box.value) findSite(box); });
    var sent = slotForm;
    slotForm = null;
    whenChanged(sent);  // its fields may be back as they were, and then nothing waits to be saved
    slotOpener = null;
    slotCardEl = null;
    slotFind = null;
    slotAction = null;
    slotTicket = null;
    slotAsk = null;
    slotEnded = null;
    slotMade = false;
    // The held panels first: the release decides whether the button is still in the page, or which one replaced it.
    release();
    // A line the search left out meanwhile takes no focus: the search is where the reader was.
    var away = opener && closestOf(opener, "li[data-site]");
    if (had) focusBack(away && away.hidden ? document.querySelector("[data-find-site]") : opener, card, find);
  }
  // A sentence of this script's own (or a refusal's text with no bar to show it in) in the skeleton's message line: the
  // bar's title is the button's words, its grey lines and busy mark go, Confirm stays disabled and Cancel closes it.
  function slotSays(text) {
    stopCountdown();
    refill(skeleton, function () {
      var title = inSlot("[data-slot-title]");
      if (title) title.textContent = slotLabel;
      var busy = inSlot("[aria-busy]");
      if (busy) {
        busy.removeAttribute("aria-busy");
        if (busy.classList) busy.classList.remove("confirm--busy");
      }
      var ghost = inSlot(".confirm__ghost");
      if (ghost) ghost.hidden = true;
      var line = inSlot("[data-slot-message]");
      if (line) {
        line.textContent = text;
        line.hidden = false;
      }
      slotDisable("[data-confirm]", true);
    });
    showSlot();
  }
  // The ticket's life, counted down in the bar from when the bar arrived (its [data-expires], in ms): a browser's clock
  // is not the server's, so the bar carries a span, not an instant. At 0 Confirm is disabled; the server refuses an
  // expired ticket anyway, with its own sentence.
  function startCountdown() {
    var el = inSlot("[data-expires]");
    var ms = el ? Number(el.getAttribute("data-expires")) : NaN;
    if (!el || !isFinite(ms) || typeof setInterval !== "function" || typeof Date.now !== "function") return;
    var end = Date.now() + ms;
    var tick = function () {
      var left = Math.max(0, end - Date.now());
      // Whole seconds left, as the server drew the first figure (confirm-view.mjs countdownText).
      var s = Math.floor(left / 1000);
      el.textContent = Math.floor(s / 60) + ":" + pad2(s % 60);
      if (left > 0) return;
      stopCountdown();
      cancelSetupTicket();
      slotTicket = null;
      slotDisable("[data-confirm]", true);
    };
    tick();
    countdown = setInterval(tick, 1000);
  }
  // The button that sent the form: the event's submitter when it is the form's own, else the form's submit button.
  // Enter in a field names the form's first one: where that is no button a person sees (data-enter, issue #1358), it stands
  // for the form's primary one.
  function submitterOf(form, ev) {
    // A button may stand outside its form and name it (its form attribute): the Draft button, among the words it sends.
    var b = ev && ev.submitter && typeof form.contains === "function" && (form.contains(ev.submitter) || ev.submitter.form === form) ? ev.submitter : form.querySelector("button[type=submit]");
    // A button that names another form stands among this one's (the draft's, issue #1707, and Add this to it's, #1698): it is not what Enter here does.
    if (!b || (b.hidden !== true && !(typeof b.hasAttribute === "function" && b.hasAttribute("form")))) return b;
    return Array.prototype.filter.call(form.querySelectorAll("button[type=submit].btn--primary"), function (one) { return !one.hasAttribute("form"); })[0] || b;
  }
  function submitText(form, ev) {
    var b = submitterOf(form, ev);
    var t = b ? String(b.textContent || "").replace(/\\s+/g, " ").trim() : "";
    // A round button is its icon: its name is its aria-label, never the action's machine name.
    if (!t && b && typeof b.getAttribute === "function") t = String(b.getAttribute("aria-label") || "").trim();
    return t || form.getAttribute("data-action") || "";
  }
  // \`waits\`: Preview again, in the open slot, so a person reads the answer there and confirms it.
  function preview(form, action, label, opener, waits, sends) {
    var beside = waits !== true && atOnceForm(form) && changedBeside(form);
    var quiet = waits !== true && atOnceForm(form) && !beside;
    var mine = openSlot(form, action, label, opener, undefined, quiet);
    var body;
    fieldErrors(form, null);
    slotSends = sends || null;
    try { body = sends || bodyOf(form, opener); } catch (e) { fieldErrors(form, e.message); slotSays(e.message + "; nothing was sent."); return; }
    var privateKey = isPrivateKey(action);
    slotBody = privateKey ? null : body;
    if (privateKey && typeof form.querySelector === "function") {
      var keyField = form.querySelector('input[name="value"]');
      if (keyField) keyField.value = "";
    }
    var becauseRun = document.body.getAttribute("data-because-run");
    if (becauseRun && CONFIG_FIX_ACTIONS.indexOf(action) >= 0) body.becauseRun = becauseRun;
    var controller = heldPrivately(action) && typeof AbortController === "function" ? new AbortController() : null;
    slotPreviewController = controller;
    var previewRequest = post("/api/act/" + action + "/preview", body, true, controller ? controller.signal : undefined);
    if (privateKey) body.value = undefined;
    previewRequest.then(function (r) {
      if (slotPreviewController === controller) slotPreviewController = null;
      if (mine !== slotGen) {
        if (heldPrivately(action) && r.ok && r.body && typeof r.body.ticket === "string") post("/api/act/" + action + "/cancel", { ticket: r.body.ticket }, true).catch(function () {});
        return;
      }
      var b = r.body || {};
      if (signedOut(r)) return;
      if (!r.ok) fieldErrors(form, b.refusal || b.error || errorOf(r), typeof b.field === "string" ? b.field : null);
      if (typeof b.html === "string") {
        var ticket = r.ok && b.unchanged !== true && typeof b.ticket === "string" ? b.ticket : null;
        if (ticket !== null && quiet && b.atOnce === true && b.paid !== true) {
          slotTicket = ticket;
          confirmNow();
          return;
        }
        answerBar(b);
        if (ticket !== null) {
          slotTicket = ticket;
          if (beside && b.atOnce === true) unsaidBy();
          startCountdown();
          if (pageCareful) { pageReset(true); pageWait(); }
        }
        return;
      }
      slotSays(r.ok ? "The console answered with no preview to show; nothing was changed." : errorOf(r));
    }, function () {
      if (slotPreviewController === controller) slotPreviewController = null;
      if (mine === slotGen) slotSays("The console could not be reached, so nothing was previewed or changed.");
    });
  }
  // A preview's own suggestion (data-put, issue #1242: the cap that holds every vote): the value goes into the field of the form that asked, where
  // the person sees it, and the form is previewed again. Nothing is written but by that preview's Confirm.
  var slotPut = null;
  function putBack() {
    if (slotPut) slotPut.field.value = slotPut.was;
    slotPut = null;
  }
  function instead(button) {
    var act = button.getAttribute("data-instead"), of = button.getAttribute("data-instead-of");
    if (!slotForm || slotAsk) return;
    if (act === "egress-block") preview(slotForm, act, String(button.textContent || ""), slotOpener, true);
    // Any site is a switch of the project and no list's (issue #1876): of the form only the project goes along, and Look again asks the same.
    if (act === "project-any-site" && of) preview(slotForm, act, "Any site, for project " + of, slotOpener, true, { project: of, on: true });
  }
  function putInForm(button) {
    var name = button.getAttribute("data-put");
    var field = slotForm && !slotAsk && /^[A-Za-z]{1,40}$/.test(String(name)) && slotForm.elements ? slotForm.elements[name] : null;
    if (!field || field.tagName !== "INPUT") return;
    // A field nobody sees goes back as it was once the preview is closed (issue #1875): the next press on that form asks what the page drew, and a choice that
    // was refused is not asked for again by every press after it. One a person sees keeps the value they took.
    if (field.type === "hidden" && !(slotPut && slotPut.field === field)) slotPut = { field: field, was: field.value };
    field.value = button.getAttribute("data-put-value") || "";
    preview(slotForm, slotAction, slotLabel, slotOpener, true);
  }
  function confirmNow() {
    if (slotTicket === null) return;
    // Single use: the ticket leaves this closure as it is sent, so nothing can send it twice.
    var ticket = slotTicket;
    slotTicket = null;
    stopCountdown();
    var mine = slotGen;
    slotDisable("[data-confirm]", true);
    slotDisable("[data-cancel]", true);
    // What the answer waits for, where the action says it may take a while (a worker that has to stop a job).
    var waitsFor = inSlot("[data-waits]");
    if (waitsFor) { waitsFor.hidden = false; slotInView(); }
    var confirmStarted = Date.now();
    slotConfirming = true;
    post("/api/act/" + slotAction + "/confirm", { ticket: ticket }, true).then(function (c) {
      slotConfirming = false;
      if (mine !== slotGen) return;
      var b = c.body || {};
      if (c.ok) {
        if (slotAction === "setup-viewer-add" && b.invitation) {
          if (!showSetupInvitation(b.invitation, confirmStarted)) slotSays("The invitation was made, but its link could not be shown safely. Take it back on Access, and invite them again.");
          return;
        }
        // Issue #1293 (PR 6b): a sign-in started on its host: its box follows the session, so the page is not reloaded away.
        if ((slotAction === "host-auth-login" || slotAction === "host-mcp-login" || slotAction === "host-agent-login") && b.loginSession) {
          if (followHostLogin(b)) closeSlot();
          else slotSays("The sign-in started on " + (typeof b.host === "string" ? b.host : "its host") + ", but this page cannot follow it. Reload: the connection's box picks it up again.");
          return;
        }
        // A usage read says the windows it read here; the page shows them too once the host publishes its status.
        if (slotAction === "host-auth-usage" && typeof b.usageLine === "string") { slotSays(b.usageLine); slotDisable("[data-cancel]", false); return; }
        // Issue #1265: the setup started on the host; its form opens from a link here, which a reload would lose.
        if (slotAction === "github-app-create" && b.githubApp) {
          if (!showGithubAppForm(b.githubApp)) slotSays("The setup started on the host, but the address of GitHub's form could not be shown here safely. Stop the setup on this page and start it again.");
          return;
        }
        if (slotAction === "setup-talk-github" && b.githubApp) {
          var asked = slotForm;
          closeSlot();
          if (!githubFormInPlace(asked, b.githubApp)) location.reload();
          return;
        }
        // Issue #1293 (PR 5): a generated webhook secret its host could not set at the forge, shown once, never reloaded away.
        if ((slotAction === "host-webhook-secret" || slotAction === "host-forge-connect") && b.secretShown) {
          standsAsSent(slotForm);
          if (!showSecretOnce(b.secretShown, null)) slotSays("The secret was written on its host, but it could not be shown here safely. Generate another through Replace; it was not kept.");
          return;
        }
        // Adoption is a distinct human act. Keep the exact confirmed reply in memory, never in a URL or storage,
        // and open its own editor rather than silently turning an answer into standing policy.
        var keep = slotAction === "parked-answer" && slotForm && slotForm.querySelector("[data-keep-standing]");
        var adoption = keep && keep.checked && document.querySelector("[data-standing-adoption]");
        if (adoption && slotBody && typeof slotBody.text === "string") {
          var adoptedText = adoption.querySelector("textarea[name=text]");
          if (adoptedText) adoptedText.value = slotBody.text;
          adoption.open = true;
          closeSlot();
          var adoptedTitle = adoption.querySelector("input[name=title]");
          if (adoptedTitle) adoptedTitle.focus();
          return;
        }
        // Issue #1358: a task was asked for, and what becomes of it is on its own page, which the console draws as a worker says.
        if ((slotAction === "task-create" || slotAction === "task-add") && typeof b.taskAsk === "string" && /^[a-f0-9]{16}$/.test(b.taskAsk)) { newTaskSentAs(b.taskAsk); reloadDone("/tasks/new?ask=" + b.taskAsk); return; }
        // Issue #1310: a goal's plan, at its own address, where what became of each is drawn as the host goes.
        if (slotAction === "plan-create" && typeof b.goalPlan === "string" && /^[a-z0-9-]{1,32}:[a-f0-9]{16}$/.test(b.goalPlan)) { goalForget(); reloadDone("/tasks/new?goal=1&project=" + b.goalPlan.split(":")[0] + "&plan=" + b.goalPlan.split(":")[1]); return; }
        // Issue #1724: a new goal's own page says how to begin, and a goal that was taken out again has none.
        if (slotAction === "goal-make" && typeof b.goalMade === "string" && /^g[a-f0-9]{12}$/.test(b.goalMade)) { reloadDone("/goals/" + b.goalMade); return; }
        if (slotAction === "goal-unmake") { reloadDone("/goals"); return; }
        // A new automation's own page says how it starts; the row of one that was deleted is no automation, or the next one's.
        if (slotAction === "automation-add" && Number.isSafeInteger(b.automationRow) && b.automationRow > 0) { reloadDone("/automation/triggers/" + b.automationRow); return; }
        if (slotAction === "automation-delete") { reloadDone("/automation"); return; }
        // Its draft has a page of its own too, which says where it stands; pressed twice, both answers lead to the one there is.
        // A task pi-dispatch keeps itself is there at once, so its own page is where it goes on.
        if (slotAction === "folder-task-create" && typeof b.folderTask === "string" && /^local:[a-z0-9-]{1,32}#[1-9][0-9]{0,9}$/.test(b.folderTask)) { newTaskOver(); reloadDone("/tasks/" + encodeURIComponent(b.folderTask)); return; }
        if (slotAction === "plan-draft" && b.planDraft && /^[a-z0-9-]{1,32}$/.test(b.planDraft.project) && /^[a-f0-9]{16}$/.test(b.planDraft.id)) { goalLeave(); reloadDone("/tasks/new?goal=1&project=" + b.planDraft.project + "&draft=" + b.planDraft.id); return; }
        if (slotAction === "task-draft" && typeof b.taskDraft === "string" && /^[a-f0-9]{16}$/.test(b.taskDraft)) { newTaskLeaveDraft(); newTaskAskedFor(b.taskDraft); reloadDone("/tasks/new?draft=" + b.taskDraft + (newTaskTodo ? "&todo=" + newTaskAsking() : "") + newTaskSet("&")); return; }
        var refused = false;
        if (b.results && b.results.length) for (var i = 0; i < b.results.length; i++) if (b.results[i] && b.results[i].ok === false) refused = true;
        // Some of it was made: what was not is read first, and the page its Reload reads lands as any other's.
        if (refused && typeof b.html === "string") { answerBar(b); slotMade = true; }
        // Issue #1191: a proposal's card in the fleet chat asked; its conversation stays open, and the card is told.
        else if (slotAsk && slotAsk.frame && typeof slotAsk.frame.hasAttribute === "function" && slotAsk.frame.hasAttribute("data-chat-ask")) {
          var askedCard = slotAsk.frame;
          closeSlot();
          try { askedCard.dispatchEvent(new CustomEvent("pi-dispatch-confirmed", { detail: { action: slotAction } })); } catch (e) { /* the card keeps its button; the change is made */ }
        }
        else if (typeof b.requestId === "string" && /^sb-[0-9a-f]{32}$/.test(b.requestId) && typeof b.host === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(b.host)) reloadDone("/runs/sandboxes?request=" + encodeURIComponent(b.requestId) + "&host=" + encodeURIComponent(b.host));
        else reloadDone(landsOn(slotForm));
        return;
      }
      if (signedOut(c)) return;
      // Issue #1293 (PR 5): a partial or unknown answer to Generate secret, whose value may be on the host: its words of what
      // is known, then the value once, since no one else will ever see it.
      if ((slotAction === "host-webhook-secret" || slotAction === "host-forge-connect") && b.secretShown) {
        if (!showSecretOnce(b.secretShown, typeof b.error === "string" ? b.error : null)) slotSays("The secret may have been written on its host, but it could not be shown here safely. Generate another through Replace; it was not kept.");
        return;
      }
      if (typeof b.html === "string") answerBar(b);
      else slotSays(errorOf(c));
    }, function () {
      // No answer: the change may or may not have been made, and the ticket is spent either way, so this is said and
      // nothing is sent again.
      slotConfirming = false;
      if (mine === slotGen) slotSays(CONFIRM_NO_ANSWER);
    });
  }
  if (slot && typeof slot.addEventListener === "function") slot.addEventListener("click", function (e) {
    var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-confirm], [data-cancel], [data-close], [data-again], [data-reload], [data-put], [data-instead]") : null;
    if (!t || t.disabled || (typeof slot.contains === "function" && !slot.contains(t))) return;
    if (t.hasAttribute("data-confirm")) { if (!pageHeld(e)) confirmNow(); }
    else if (t.hasAttribute("data-put")) putInForm(t);
    // The other act on what the same form names (issue #1875: Block it instead): its own preview, with the same fields.
    else if (t.hasAttribute("data-instead")) { instead(t); }
    else if (t.hasAttribute("data-again")) { if (slotAsk) askAction(slotAsk.frame, slotAsk.action, slotAsk.body, true); else if (slotForm) preview(slotForm, slotForm.querySelector("input[data-action-is]") ? actionOf(slotForm) : slotAction, slotLabel, slotOpener, true, slotSends); }
    else if (t.hasAttribute("data-reload")) { if (!t.hasAttribute("href")) { if (slotEnded !== null) toLogin(slotEnded); else if (slotMade) reloadDone(); else location.reload(); } }
    else { var invited = setupInviteBox !== null; closeSlot(); if (invited) location.reload(); }
  });
  // ---- held panels: a form in use is never swapped away under the person using it ----
  // A control a person types into or picks from (a text field, a text area, a list), never a button: a button holds
  // nothing half made. A focused button held its panel, and since closing the slot gives the focus back to the button
  // that opened it, the panel took no update after Cancel and said "Updates paused while you edit" over a card no one
  // was editing, until a click elsewhere moved the focus.
  function isField(el) {
    var tag = String(el.tagName || "").toLowerCase();
    if (tag === "textarea" || tag === "select") return true;
    if (tag !== "input") return false;
    var t = String(el.type || "text").toLowerCase();
    return t !== "hidden" && t !== "submit" && t !== "button" && t !== "reset" && t !== "image";
  }
  // In use, and so held: the slot open for this panel, an editor open in it, or one of its forms' fields focused or
  // changed from what the server drew. Nothing else. A form is a write's (form[data-action]) or a page's filter bar
  // (form.filterbar, issue #737: the runs filters are a live panel whose counts change, and a swap would wipe a search
  // half typed or a list chosen and not yet applied, and take the focus out of the field).
  // Explicit data-live-hold opts native GET pickers into the same rule without giving them filterbar styling.
  var HELD_FORMS = "form[data-action], form.filterbar, form[data-live-hold]";
  function inUse(panel) {
    if (panel.id === "p-wrtc-rest" && historyUi && historyUi.held()) return true;
    if (slot && (!slot.hidden || slotQuiet) && slotOwner === panel) return true;
    // A fold marked data-live-fold holds buttons and nothing a person types (issue #1360, the System page's): the swap keeps
    // it open (foldsIn), so an open one holds nothing back. Nor does what a To do's step holds (issue #1743), which stands open as it is
    // drawn: a press is all its buttons take, what is filled in is kept (doFill), and a fold a person pressed stays as they left it (doInit).
    if (panel.querySelector("details[open]:not([data-live-fold]):not([data-do-fold]) form[data-action]")) return true;
    // Issue #1356: a Needs you item's More from pi, opened to read: a swap would fold it shut under the reader. The fold
    // itself, never a detail inside it, whose first one is drawn open while More from pi is shut.
    if (panel.querySelector(".ny__more > details[open]")) return true;
    // Issue #1325: a card's ? opened to read, for the same reason.
    if (panel.querySelector("details.wf-tip[open]")) return true;
    var active = document.activeElement;
    // Never a step of a To do (issue #1470): its box is a press, made as it is pressed, and holds nothing half made. Held, the panel said
    // "Updates paused" over the steps and moved them under the pointer, so that the next press took the first one back.
    if (active && panel.contains(active) && isField(active) && active.closest && active.closest(HELD_FORMS) && !active.closest("form[data-tick]")) return true;
    return changedField(panel) !== null;
  }
  // The first field of a held form changed from what the server drew, or null: the one list both the hold and the note's
  // Show it now read (issue #1356), so Show it now can never pass over a change the hold keeps. A write's list counts too:
  // Show it now closes an open editor, and a choice made in it must hold the panel rather than go with it.
  function changedField(panel) {
    var fields = panel.querySelectorAll("form[data-action]:not([data-tick]) input:not([type=hidden]), form[data-action] textarea, form.filterbar input:not([type=hidden]), form[data-live-hold] input:not([type=hidden]), form[data-live-hold] textarea");
    return changedIn(fields, panel.querySelectorAll("form[data-action] select, form.filterbar select, form[data-live-hold] select, form[data-provider-key-form] select"));
  }
  // The first of these fields and lists that is not as the server drew it, or null.
  function changedIn(fields, lists) {
    for (var i = 0; i < fields.length; i++) if (fields[i].type === "checkbox" || fields[i].type === "radio" ? fields[i].checked !== fields[i].defaultChecked : fields[i].value !== fields[i].defaultValue) return fields[i];
    for (var j = 0; j < lists.length; j++) if (picked(lists[j])) return lists[j];
    return null;
  }
  // Whether a list's choice is not the one the server drew (the option it marked selected, else the first).
  function picked(list) {
    var options = list.querySelectorAll("option");
    var drawn = null;
    for (var i = 0; i < options.length; i++) if (options[i].hasAttribute("selected")) drawn = options[i];
    drawn = drawn || options[0] || null;
    return drawn !== null && list.value !== (drawn.hasAttribute("value") ? drawn.getAttribute("value") : drawn.textContent);
  }
  // Issue #1762: the setup talk is one question at a time, each a panel of its own. While one is being answered the next one waits with it, said
  // once, on the panel in use: another browser that went on would otherwise put a second question under the first.
  function waitsForAsked(el) {
    if (live !== "setup-talk" || el.id.indexOf("p-wfrc-") !== 0) return false;
    var all = document.querySelectorAll("[data-panel]");
    for (var i = 0; i < all.length; i++) if (all[i] !== el && all[i].id.indexOf("p-wfrc-") === 0 && inUse(all[i])) return true;
    return false;
  }
  // The newest update waits, and the panel says so once, with the server's own note.
  function hold(el, markup) {
    pending[el.id] = markup;
    if (heldNoted[el.id]) return;
    heldNoted[el.id] = true;
    var tpl = document.getElementById("held-note");
    var copy = tpl && tpl.content && typeof tpl.content.cloneNode === "function" ? tpl.content.cloneNode(true) : null;
    if (copy && typeof el.insertBefore === "function") outside(function () { el.insertBefore(copy, el.firstChild); });
  }
  // What changed on a page since it was opened, for who does not see it: a part has a \`data-live-tell\` for each thing it speaks of, with whom it
  // is about and where that one stands. The place that is read aloud (\`#live-tell\`) gets those that stand elsewhere than when last read. That
  // place is never swapped, or nothing would be read (issue #1762). What stood there when the page was first read is no news, and neither is one
  // that was there then without words, since its row had not been read.
  var told = null;
  function tellLive() {
    var from = document.querySelector("[data-live-tells]"), place = document.getElementById("live-tell"), first = told === null, fresh = [];
    if (!from || !place) return;
    if (first) told = Object.create(null);
    var all = from.querySelectorAll("[data-live-tell]");
    for (var i = 0; i < all.length; i++) {
      var of = all[i].getAttribute("data-of"), is = all[i].getAttribute("data-is"), words = all[i].getAttribute("data-live-tell");
      if (words === "") { if (first) told[of] = "unread"; continue; }
      if (told[of] !== is && told[of] !== "unread") fresh.push(words);
      told[of] = is;
    }
    if (!first && fresh.length) place.textContent = fresh.join(" ");
  }
  tellLive();
  // The ONE panel swap, for a stream's panel and a held one's update alike. IT NEVER DROPS THE FOCUS (issue #737): a
  // focused button holds no panel, so the swap replaces it and the browser hands the focus to the page's body. On the
  // System page Machines is drawn anew on every tick, so a keyboard reader on its Pause buttons was sent back to the
  // top of the page each tick and never reached the rows past the first.
  function swapPanel(el, markup) {
    delete pending[el.id];
    delete heldNoted[el.id];
    // Issue #1762: a sign-in on Set up is followed by the script alone, from its button to its end. The server's copy says no more than the
    // page did when it opened, and in its place the steps would lose their button, the code half typed and what the provider said.
    if (typeof el.querySelector === "function" && el.querySelector("[data-setup-login]")) return;
    slotOut(el);
    var keep = focusIn(el);
    var places = placesIn(el);
    var folds = foldsIn(el);
    var boxes = boxesIn(el);
    outside(function () {
      el.innerHTML = markup;
      // First of all, so whatever below looks at where a thing is finds it where the reader had it.
      keepFolds(el, folds);
      keepBoxes(el, boxes);
      try { fillRunLog(el); } catch (e) { /* the raw log's box stays empty until it is asked for again */ }
      keepPlaces(el, places);
      // This panel's fresh server state is authoritative (including expiry/not-kept reasons). A previous entry's
      // connection status must not overwrite it when question/tail slots are refilled after another panel swap.
      if (el.id === "p-transcript") tstate = null;
      try { enableAnswererControls(el); enableConfigControls(el); } catch (e) { /* actions remain disabled if they cannot be armed */ }
      if (el.id === "p-wrtc-rest" && historyUi) historyUi.init();
      try { setInit(el); } catch (e) { /* the set's questions stand one after another */ }
      try { localTimes(el); } catch (e) { /* the swapped panel's times stay UTC */ }
      try { copyButtons(el); } catch (e) { /* the swapped panel's Copy buttons stay hidden */ }
      try { doInit(el); } catch (e) { /* a To do's steps stand open, and their Copy waits */ }
      try { fillRunSlots(); } catch (e) { /* transcript entries remain in their static box */ }
      try { loadFrames(el); allViewNumbers(); } catch (e) { /* the swapped panel's frames stay empty */ }
      if (el.id === "p-wntc-steps") { newTaskEnded(); newTaskReadings(); }
      if (el.id === "p-wntc-drafts") { newTaskDrafted(true); goalDrafted(true); newTaskPics(); }
      tickMarks(el);
    });
    if (keep) keepFocus(el, keep);
    tellLive();
  }
  // NOR THE READER'S PLACE (issue #1357). New markup draws every box that scrolls at its start, so each update of the Tasks
  // board threw a reader of Ready to merge back to In line. What scrolls inside a panel is a named region (its keyboard
  // stop), so each is found again by its name and which of that name it is. The page's own scroll is the browser's, which
  // keeps it: the swap is one change, and no focus this script moves scrolls.
  function regionsIn(el) {
    return typeof el.querySelectorAll === "function" ? el.querySelectorAll("[role=region][aria-label]") : [];
  }
  function placesIn(el) {
    var out = [];
    var regions = regionsIn(el);
    var seen = Object.create(null);
    for (var i = 0; i < regions.length; i++) {
      var name = regions[i].getAttribute("aria-label");
      seen[name] = (seen[name] || 0) + 1;
      if (regions[i].scrollLeft > 0 || regions[i].scrollTop > 0) out.push({ name: name, nth: seen[name], left: regions[i].scrollLeft, top: regions[i].scrollTop });
    }
    return out;
  }
  function regionOf(el, name, nth) {
    var regions = regionsIn(el);
    var n = 0;
    for (var i = 0; i < regions.length; i++) if (regions[i].getAttribute("aria-label") === name && ++n === nth) return regions[i];
    return null;
  }
  // And in the side panel, whose update a minute's passing is enough for, the folds as the reader left them: More about a
  // question, Under the hood. So too in a task's own page (p-wkc-), on Tasks (p-wtc-) and wherever a request stands whole (.rq, and
  // .ny__acc on the run page). There alone: elsewhere a fold's state can be the server's to say.
  function foldsIn(el) {
    var out = [];
    // A line that opens (.ways__d), the rest of a list (.cl-d, issue #1719; data-keep, its own name, issue #1720) and a head's own menu (.hm, issue #1706) are always the reader's, on any page.
    var lines = el.querySelectorAll("details.ways__d, details.hm, details.cl-d, details[data-keep], details[data-live-fold]");
    var scoped = typeof el.closest === "function" && (el.closest(".wf-panel") || /^p-(?:wt|wkc|wtc)-/.test(String(el.id)) || el.querySelector(".ny__acc, .rq"));
    var folds = scoped ? el.querySelectorAll("details.wf-fold, details.ways__d, details.hm, details.cl-d, details[data-keep], details[data-live-fold]") : lines;
    var seen = Object.create(null);
    for (var i = 0; i < folds.length; i++) {
      var title = folds[i].querySelector("summary b") || folds[i].querySelector("summary");
      var name = title ? String(title.textContent) : "";
      // "4 more" is the same list when it is "3 more".
      if (folds[i].classList.contains("cl-d")) name = name.replace(/[0-9]+/g, "#");
      if (folds[i].hasAttribute("data-keep")) name = "keep:" + folds[i].getAttribute("data-keep");
      seen[name] = (seen[name] || 0) + 1;
      out.push({ fold: folds[i], name: name, nth: seen[name], open: folds[i].hasAttribute("open") });
    }
    return out;
  }
  function keepFolds(el, before) {
    var now = before.length ? foldsIn(el) : [];
    for (var i = 0; i < now.length; i++) for (var j = 0; j < before.length; j++) {
      if (now[i].name !== before[j].name || now[i].nth !== before[j].nth || now[i].open === before[j].open) continue;
      if (before[j].open) now[i].fold.setAttribute("open", "");
      else now[i].fold.removeAttribute("open");
    }
  }
  // And a lane folded or opened on a phone (issue #1706), whose box is a press and nothing half made: as the reader left it.
  function boxesIn(el) {
    var out = Object.create(null);
    var boxes = el.querySelectorAll("input[data-fold]");
    for (var i = 0; i < boxes.length; i++) out[boxes[i].getAttribute("data-fold")] = boxes[i].checked;
    return out;
  }
  function keepBoxes(el, before) {
    var boxes = el.querySelectorAll("input[data-fold]");
    for (var i = 0; i < boxes.length; i++) if (typeof before[boxes[i].getAttribute("data-fold")] === "boolean") boxes[i].checked = before[boxes[i].getAttribute("data-fold")];
  }
  function keepPlaces(el, places) {
    for (var i = 0; i < places.length; i++) {
      var to = regionOf(el, places[i].name, places[i].nth);
      if (!to) continue;
      to.scrollLeft = places[i].left;
      to.scrollTop = places[i].top;
    }
  }
  // The task open beside the board is the one its address names, so the page opens on its lane: sideways alone, and no
  // further than shows the lane whole, from where a lane begins, so that the first one in view is never cut through its
  // words. Where the board begins and how far the page is scrolled stay the browser's.
  function openLaneInView() {
    var lanes = document.querySelector(".lanes");
    var card = lanes && typeof lanes.querySelector === "function" ? lanes.querySelector(".tk--open") : null;
    var lane = card && typeof card.closest === "function" ? card.closest(".ln") : null;
    if (!lane || typeof lane.getBoundingClientRect !== "function") return;
    var box = lanes.getBoundingClientRect();
    var at = lane.getBoundingClientRect();
    var by = at.left < box.left ? at.left - box.left : at.right > box.right ? Math.min(at.right - box.right, at.left - box.left) : 0;
    if (by === 0) return;
    var all = lanes.querySelectorAll(".ln");
    for (var i = 0; by > 0 && i < all.length; i++) {
      var start = all[i].getBoundingClientRect().left - box.left;
      if (start >= by) { by = start; break; }
    }
    lanes.scrollLeft += by;
  }
  // A view's timeline is wider than its panel (issue #1328), and its first weeks are the ones behind: it opens with today in the
  // middle of its box, where today is out of sight. Once, as the page opens: from there keepPlaces has the reader's own place.
  function openAtToday(root) {
    var boxes = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-at-today]") : [];
    for (var i = 0; i < boxes.length; i++) {
      var line = boxes[i].querySelector(".gt-today");
      if (!line || typeof line.getBoundingClientRect !== "function") continue;
      var box = boxes[i].getBoundingClientRect();
      var at = line.getBoundingClientRect().left - box.left;
      if (at < 0 || at > box.width - 40) boxes[i].scrollLeft = (boxes[i].scrollLeft || 0) + Math.round(at - box.width / 2);
    }
  }
  // What holds the focus inside el, as new markup can find it again: a form's control by its form (formKey), else a
  // link by its href, else a region that scrolls by its name, else what opens a fold or a ? by its name; null when the focus
  // is elsewhere or on el itself.
  function focusIn(el) {
    var active = document.activeElement;
    if (!active || active === el || typeof el.contains !== "function" || !el.contains(active)) return null;
    // Issue #1743: a To do's box to fill in stands in no form. Where a person was in it goes along, so that no key they type is lost.
    var part = typeof active.getAttribute === "function" && active.getAttribute("data-do-value") ? closestOf(active, "[data-todo-steps]") : null;
    if (part) return { el: active, value: { part: part.getAttribute("data-todo-steps"), name: active.getAttribute("data-do-value"), from: active.selectionStart, to: active.selectionEnd }, find: null, href: null, toggle: false, region: null, opener: null };
    var form = typeof active.closest === "function" ? active.closest("form[data-action]") : null;
    var href = !form && typeof active.getAttribute === "function" ? active.getAttribute("href") : null;
    var toggle = !form && typeof active.hasAttribute === "function" && active.hasAttribute("data-filter-toggle");
    var region = null;
    var regions = form || (href !== null && href !== undefined) || toggle ? [] : regionsIn(el);
    var count = Object.create(null);
    for (var i = 0; i < regions.length && region === null; i++) {
      var name = regions[i].getAttribute("aria-label");
      count[name] = (count[name] || 0) + 1;
      if (regions[i] === active) region = { name: name, nth: count[name] };
    }
    var opener = region === null && String(active.localName).toLowerCase() === "summary" ? openerKey(el, active) : null;
    return { opener: opener, region: region, el: active, find: form ? formKey(form, form.getAttribute("data-action") || "", active) : null, set: form && form.hasAttribute("data-set") ? setStops(form).indexOf(active) : -1, href: href, toggle: toggle };
  }
  // Issue #1719: what takes the focus in a set of questions. Most of it is no submit button, and the first one of those may be hidden.
  function setStops(form) { return Array.prototype.slice.call(form.querySelectorAll("a[href], button, input, textarea, [tabindex]")); }
  function sameStop(el, keep) {
    var forms = el.querySelectorAll('form[data-set][data-action="' + keep.find.action + '"]');
    for (var i = 0; i < forms.length; i++) if (formKey(forms[i], keep.find.action, null).fields === keep.find.fields) {
      var to = setStops(forms[i])[keep.set];
      return to && !to.disabled && !to.closest("[hidden]") ? to : null;
    }
    return null;
  }
  // A summary among the panel's by its name, or its words where it has none, and by which of that name it is (issue #1325).
  // "4 more" is the same opener when it is "3 more" (foldsIn).
  function openerName(s) {
    var name = s.getAttribute("aria-label") || s.textContent, of = typeof s.closest === "function" ? s.closest("details") : null;
    if (of && of.hasAttribute("data-keep")) return "keep:" + of.getAttribute("data-keep");
    return of && of.classList.contains("cl-d") ? String(name).replace(/[0-9]+/g, "#") : name;
  }
  function openerKey(el, summary) {
    var all = el.querySelectorAll("summary"), name = openerName(summary), nth = 0;
    for (var i = 0; i < all.length; i++) {
      if (openerName(all[i]) !== name) continue;
      nth += 1;
      if (all[i] === summary) return { name: name, nth: nth };
    }
    return null;
  }
  function openerOf(el, key) {
    var all = el.querySelectorAll("summary"), nth = 0;
    for (var i = 0; i < all.length; i++) if (openerName(all[i]) === key.name && (nth += 1) === key.nth) return all[i];
    return null;
  }
  // focusBack's rule after a swap: the same form's button, else a link to the same place, else (a filter bar's toggle)
  // the new bar's toggle, else the region of the same name, else what opens the same fold or ?, else the panel itself, focusable by script alone. Without scrolling: the reader's place is
  // theirs.
  function keepFocus(el, keep) {
    if (inPage(keep.el)) return;
    if (keep.value && doBack(el, keep.value)) return;
    var to = keep.set >= 0 ? sameStop(el, keep) : keep.find ? sameButton(el, keep.find) : keep.href !== null ? sameLink(el, keep.href) : keep.toggle && typeof el.querySelector === "function" ? el.querySelector("[data-filter-toggle]") : null;
    if (!to && keep.region) to = regionOf(el, keep.region.name, keep.region.nth);
    if (!to && keep.opener) to = openerOf(el, keep.opener);
    to = to || el;
    if (typeof to.focus !== "function") return;
    if (to === el && typeof to.hasAttribute === "function" && typeof to.setAttribute === "function" && !to.hasAttribute("tabindex")) to.setAttribute("tabindex", "-1");
    try { to.focus({ preventScroll: true }); } catch (e) { /* the focus stays on the page */ }
  }
  function sameLink(el, href) {
    var links = typeof el.querySelectorAll === "function" ? el.querySelectorAll("a[href]") : [];
    for (var i = 0; i < links.length; i++) if (links[i].getAttribute("href") === href) return links[i];
    return null;
  }
  // A press and its release must land on the same element for the browser to send a click. A panel swapped between them
  // replaces that element, so the click goes nowhere and a person's button press silently does nothing. Measured in the
  // gateway's browser flow, where the Sandboxes page's first live update lost its Open in browser click, and any panel
  // redrawn on a tick can do the same. So an update waits for the release, however brief the press.
  var pressed = null;
  function pressEnded() {
    if (!pressed) return;
    pressed = null;
    later(release, 0);
  }
  document.addEventListener("pointerdown", function (event) { pressed = event.target || null; }, true);
  document.addEventListener("pointerup", pressEnded, true);
  document.addEventListener("pointercancel", pressEnded, true);
  // Every held panel no longer in use takes its newest update.
  function release() {
    for (var id in pending) {
      var el = document.getElementById(id);
      // The panel under a press still down keeps its update until the release (see pressEnded), so a release heard
      // elsewhere meanwhile (a fold toggled, the focus moved) never swaps what is being pressed. Only that panel: a
      // release the browser never sends (a context menu takes it) then holds no other.
      if (pressed && el && typeof el.contains === "function" && el.contains(pressed)) continue;
      if (!el || !el.hasAttribute("data-panel")) delete pending[id];
      else if (!inUse(el) && !waitsForAsked(el)) swapPanel(el, pending[id]);
    }
  }
  // Focus leaving a field ends that hold once focus has landed (a tick later: during focusout it has not yet moved). On
  // every page, the slot or none: a viewer's runs filters are held too.
  document.addEventListener("focusout", function () { later(release, 0); });
  // Issue #1356: a fold closed (a Needs you item's More from pi) ends its hold too, by keyboard as by pointer: toggle does
  // not bubble, so it is heard as it is dispatched.
  document.addEventListener("toggle", function () { later(release, 0); }, true);
  // The held note's Show it now (issue #1356, the WorkLive card; confirm-view.mjs HELD_SHOW_NOW): what holds the panel
  // open and unchanged is closed (its preview, an editor in it, the focus in a field of it) and the waiting update is
  // shown. A field changed and not applied is never dropped: such a panel stays still, and the note's sentence says what
  // ends the hold, with the keyboard on the first changed field (its fold opened first, or the focus would land nowhere).
  // The slot is closed only while it holds a preview not yet confirmed: a Confirm already sent stays, as everywhere else in
  // this script, since only its answer can say what happened, and an answer the slot shows (a secret shown once, an
  // invitation's link, a refusal) is the person's to close.
  document.addEventListener("click", function (e) {
    var b = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-held-show]") : null;
    var panel = b && typeof b.closest === "function" ? b.closest("[data-panel]") : null;
    if (!panel || typeof pending[panel.id] !== "string") return;
    var changed = changedField(panel);
    if (changed) {
      var fold = typeof changed.closest === "function" ? changed.closest("details") : null;
      if (fold && !fold.hasAttribute("open")) fold.setAttribute("open", "");
      if (typeof changed.focus === "function") changed.focus();
      return;
    }
    if (slot && !slot.hidden && slotOwner === panel) {
      if (slotConfirming || slotTicket === null) return;
      closeSlot();
    }
    var editors = panel.querySelectorAll("details[open]");
    for (var i = 0; i < editors.length; i++) if (editors[i].querySelector("form[data-action]")) editors[i].removeAttribute("open");
    // A Needs you item's More from pi, opened to read, holds the panel too (inUse): Show it now folds it. A card's ? is shut
    // already: this press is one elsewhere (leftTip).
    var reading = panel.querySelectorAll(".ny__more > details[open]");
    for (var r = 0; r < reading.length; r++) reading[r].removeAttribute("open");
    // A field of the panel that holds the focus would hold the panel: the focus goes to the panel itself (focusable by
    // script alone), which the swap keeps. The button, or the panel a swap in closeSlot already focused, keeps it as it
    // is: swapPanel never drops the focus, and blurring here would send the keyboard to the top of the page.
    var active = document.activeElement;
    if (active && active !== panel && panel.contains(active) && isField(active) && typeof panel.focus === "function") {
      if (typeof panel.hasAttribute === "function" && !panel.hasAttribute("tabindex")) panel.setAttribute("tabindex", "-1");
      try { panel.focus({ preventScroll: true }); } catch (err) { /* the focus stays where it was */ }
    }
    // Closing the preview may have shown it already (closeSlot releases what it held).
    if (typeof pending[panel.id] === "string" && !inUse(panel)) swapPanel(panel, pending[panel.id]);
    later(release, 0);
  });
  // Shares describe the draft in these fields, not the plan currently in force. Keep them together while editing.
  document.addEventListener("input", function (event) {
    var el = event.target;
    var form = el && typeof el.closest === "function" ? el.closest('form[data-structured="priorities"]') : null;
    if (!form || !el.name || el.name.indexOf("weight:") !== 0) return;
    var weights = Object.create(null), sum = 0, valid = true;
    for (var i = 0; i < form.elements.length; i++) {
      var field = form.elements[i];
      if (!field.name || field.name.indexOf("weight:") !== 0) continue;
      var n = Number(field.value);
      if (field.value === "" || !isFinite(n) || Math.floor(n) !== n || n < 0 || n > 1000) valid = false;
      else { weights[field.name.slice(7)] = n; sum += n; }
    }
    var outputs = form.querySelectorAll("[data-weight-share]");
    for (var i = 0; i < outputs.length; i++) {
      var weight = weights[outputs[i].getAttribute("data-weight-share")];
      outputs[i].textContent = valid && weight !== undefined ? "about " + (sum > 0 ? Math.round(weight / sum * 100) : 0) + "%" : "Share unknown";
    }
  });
  function enableAnswererControls(root) {
    var controls = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-answerer-control]") : [];
    for (var ac = 0; ac < controls.length; ac++) controls[ac].disabled = false;
    if (typeof needBoxes === "function") needBoxes(root);
  }
  enableAnswererControls(document);
  function enableConfigControls(root) {
    var controls = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-config-controls], [data-enable]") : [];
    for (var ci = 0; ci < controls.length; ci++) controls[ci].disabled = false;
    var keyForms = typeof root.querySelectorAll === "function" ? root.querySelectorAll("form[data-provider-key-form]") : [];
    for (var kf = 0; kf < keyForms.length; kf++) syncProviderKeyForm(keyForms[kf], false);
  }
  enableConfigControls(document);
  function syncProviderKeyForm(form, discardInput) {
    if (!form || typeof form.querySelector !== "function") return;
    var provider = form.querySelector('[name="provider"]');
    var mode = form.querySelector("[data-provider-key-mode]");
    var key = form.querySelector('input[name="value"]');
    if (!provider || !mode) return;
    if (discardInput) {
      if (key) key.value = "";
      // Closing also invalidates in-flight replies; their eventual tickets are cancelled on arrival.
      if (slotForm === form && slot && !slot.hidden) closeSlot();
      fieldErrors(form, null);
    }
    var replace = mode.value === "replace";
    form.setAttribute("data-action", replace ? "setup-provider-key-replace" : "setup-provider-key");
    var submit = form.querySelector("[data-provider-key-submit]");
    if (submit) submit.textContent = replace ? "Preview replacing key" : "Preview adding key";
    var contexts = form.querySelectorAll("[data-provider-context]");
    for (var pc = 0; pc < contexts.length; pc++) contexts[pc].hidden = contexts[pc].getAttribute("data-provider-context") !== provider.value;
  }
  document.addEventListener("change", function (ev) {
    var control = ev && ev.target;
    var form = control && typeof control.closest === "function" ? control.closest("form[data-provider-key-form]") : null;
    if (form && (control.name === "provider" || control.hasAttribute("data-provider-key-mode"))) syncProviderKeyForm(form, true);
    // Issue #1293 (PR 5): a host secret's Add or Replace is its own action; changing it drops what was typed.
    var secretForm = control && typeof control.closest === "function" ? control.closest("form[data-secret-form]") : null;
    if (secretForm && (control.hasAttribute("data-secret-mode") || control.name === "key")) syncSecretForm(secretForm, true);
  });
  // Issue #1762: the button of the setup talk's picks says how many it takes along.
  document.addEventListener("change", function (ev) {
    var form = ev && ev.target && ev.target.type === "checkbox" ? ev.target.form : null;
    var button = form && typeof form.querySelector === "function" ? form.querySelector("[data-counts-picks]") : null;
    if (!button) return;
    var on = Array.prototype.filter.call(form.querySelectorAll('input[data-in-list="picks"]'), function (box) { return box.checked; }).length;
    button.textContent = on === 0 ? "Pick one" : ${JSON.stringify(PICKED)}[on] || "These";
  });
  function syncSecretForm(form, discardInput) {
    if (!form || typeof form.querySelector !== "function") return;
    var mode = form.querySelector("[data-secret-mode]");
    if (!mode) return;
    if (discardInput) {
      var value = form.querySelector('input[name="value"]');
      if (value) value.value = "";
      if (slotForm === form && slot && !slot.hidden) closeSlot();
      fieldErrors(form, null);
    }
    var replace = mode.value === "replace";
    form.setAttribute("data-action", replace ? "host-secret-replace" : "host-secret-add");
    var label = form.querySelector("[data-secret-label]");
    if (label) label.textContent = replace ? "Preview replacing it" : "Preview adding it";
  }
  document.addEventListener("click", function (ev) {
    var button = ev && ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-provider-pick]") : null;
    if (!button || button.disabled) return;
    var form = document.querySelector("form[data-provider-key-form]");
    if (!form) return;
    var provider = form.querySelector('[name="provider"]'), mode = form.querySelector("[data-provider-key-mode]");
    if (!provider || !mode) return;
    provider.value = button.getAttribute("data-provider-pick");
    mode.value = button.getAttribute("data-provider-mode") === "replace" ? "replace" : "add";
    syncProviderKeyForm(form, true);
    var key = form.querySelector('input[name="value"]');
    // Issue #1717: on Connections the form stands behind a line, so the address goes there first. It is moved by hand: the browser
    // would do it after this and take the focus off the field again.
    var to = button.getAttribute("href"), part = partOf(form);
    if (to && to.charAt(0) === "#") { if (typeof ev.preventDefault === "function") ev.preventDefault(); location.hash = to; }
    if (part) part.setAttribute("data-part-open", "");
    if (key) key.focus();
  });
  var fixSource = document.body.getAttribute("data-because-run");
  if (fixSource && /^[A-Za-z0-9._:-]{1,200}$/.test(fixSource)) {
    // Issue #1259: the settings pages a refusal is fixed on, by their paths, not a /config prefix they no longer share.
    var becauseRunPath = new RegExp(${JSON.stringify(BECAUSE_RUN_PATH_SOURCE)});
    var configLinks = document.querySelectorAll('a[href^="/"]');
    for (var ci = 0; ci < configLinks.length; ci++) {
      var fixLink = new URL(configLinks[ci].getAttribute("href"), location.origin);
      if (!becauseRunPath.test(fixLink.pathname)) continue;
      fixLink.searchParams.set("becauseRun", fixSource);
      configLinks[ci].setAttribute("href", fixLink.pathname + fixLink.search + fixLink.hash);
    }
  }
  // One native picker keeps keyboard and touch behavior, while both declarations use their existing action paths.
  function resolverFields(form) {
    var kind = form.querySelector('[name="kind"]');
    var bundle = kind && kind.value === "bundle";
    form.setAttribute("data-action", bundle ? "secret-bundle-add" : "secret-profile-add");
    var box = form.querySelector("[data-resolver-format]");
    if (box) { box.hidden = !bundle; var format = box.querySelector('[name="format"]'); if (format) format.disabled = !bundle; }
    var button = form.querySelector('[type="submit"]');
    if (button) button.textContent = bundle ? "Preview the bundle resolver" : "Preview the profile";
    var hint = form.querySelector("[data-resolver-frequency]");
    if (hint) hint.textContent = bundle ? "The worker runs this script as the account it runs as, once per job start of each bound project, and hands the job every variable it prints. Only declare a resolver you trust." : "The worker runs this script as the account it runs as, once per reference before the container starts. Only declare a resolver you trust.";
  }
  var resolverForms = typeof document.querySelectorAll === "function" ? document.querySelectorAll('form[data-structured="resolver"]') : [];
  for (var ri = 0; ri < resolverForms.length; ri++) resolverFields(resolverForms[ri]);
  function resolverChanged(ev) {
    var form = ev.target && ev.target.closest ? ev.target.closest('form[data-structured="resolver"]') : null;
    if (!form) return;
    // A preview belongs to exactly what the person submitted, including the resolver kind. Closing also advances
    // slotGen, so a late answer for the old fields cannot arm a confirm under the new declaration.
    if (form === slotForm && slot) closeSlot();
    resolverFields(form);
  }
  document.addEventListener("change", resolverChanged);
  document.addEventListener("input", resolverChanged);
  // Find a site (issue #1875): of every site of seven days, the lines that have what is typed. It goes into no address and to no server.
  function findSite(box) {
    var card = closestOf(box, "section[data-panel]");
    if (!card || typeof card.querySelectorAll !== "function") return;
    var asked = String(box.value || "").trim().toLowerCase(), found = 0;
    Array.prototype.forEach.call(card.querySelectorAll("li[data-site]"), function (line) {
      var on = asked === "" ? line.hasAttribute("data-first") : String(line.getAttribute("data-site")).indexOf(asked) >= 0;
      if (on) found += 1;
      // The line whose preview is open stays until that is closed.
      line.hidden = !on && !(slot && !slot.hidden && line.contains(slot));
    });
    Array.prototype.forEach.call(card.querySelectorAll("[data-find-off]"), function (part) { part.hidden = asked !== ""; });
    var none = card.querySelector("[data-find-none]");
    if (none) none.hidden = asked === "" || found > 0;
  }
  document.addEventListener("input", function (event) {
    if (event.target && typeof event.target.hasAttribute === "function" && event.target.hasAttribute("data-find-site")) findSite(event.target);
  });
  // A browser that comes back to the page puts the typed words back.
  Array.prototype.forEach.call(typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-find-site]") : [], function (box) { if (box.value) findSite(box); });
  var TRIGGER_ACTIONS = ${JSON.stringify(Object.fromEntries(Object.entries(PR_ACTIONS).map(([k,v])=>[k,[...v]])))};
  function triggerFields(form) {
    var kind = form.querySelector('[name="kind"]');
    if (!kind) return;
    var groups = form.querySelectorAll("[data-trigger-kind]");
    for (var i = 0; i < groups.length; i++) {
      var active = groups[i].getAttribute("data-trigger-kind") === kind.value;
      groups[i].hidden = !active;
      groups[i].disabled = !active;
      // A group that is no fieldset (New automation's, issue #1359) disables its own controls, so a hidden one sends nothing.
      if (groups[i].tagName !== "FIELDSET" && typeof groups[i].querySelectorAll === "function") {
        var held = groups[i].querySelectorAll("input, select, textarea");
        for (var hc = 0; hc < held.length; hc++) held[hc].disabled = !active;
      }
    }
    var activeGroup = form.querySelector('[data-trigger-kind="' + kind.value + '"]');
    var forge = activeGroup && activeGroup.querySelector('[name="forge"]');
    var action = activeGroup && activeGroup.querySelector('[name="action"]');
    if (action && forge && kind.value === "pull_request" && typeof document.createElement === "function") {
      var actions = TRIGGER_ACTIONS[forge.value] || [];
      if (action.getAttribute("data-forge") !== forge.value) {
        var saved = action.value;
        while (action.firstChild) action.removeChild(action.firstChild);
        for (var ai = 0; ai < actions.length; ai++) { var option = document.createElement("option"); option.value = actions[ai]; option.textContent = actions[ai]; action.appendChild(option); }
        if (actions.indexOf(saved) >= 0) action.value = saved;
        action.setAttribute("data-forge", forge.value);
      }
    }
    if (activeGroup && action && forge && kind.value === "issue" && action.value !== (forge.value === "gitlab" ? "close" : "closed")) {
      while (action.firstChild) action.removeChild(action.firstChild);
      var issueOption = document.createElement("option"); issueOption.value = forge.value === "gitlab" ? "close" : "closed"; issueOption.textContent = issueOption.value; action.appendChild(issueOption);
    }
    var review = activeGroup && activeGroup.querySelector('[name="reviewState"]');
    if (review && action && forge) { var narrowed = forge.value === "github" && action.value === "review_submitted"; review.disabled = !narrowed; var reviewField = review.closest(".field"); if (reviewField) reviewField.hidden = !narrowed; }
    if (activeGroup && action && kind.value === "pull_request") {
      var closeOnly = action.value === "closed" || action.value === "close";
      for (var oneKey of ["once", "number"]) { var oneControl = activeGroup.querySelector('[name="' + oneKey + '"]'); if (oneControl) { oneControl.disabled = !closeOnly; var oneField = oneControl.closest(".field"); if (oneField) oneField.hidden = !closeOnly; } }
    }
    var cron = kind.value === "cron";
    for (var key of ["statusComment", "recover"]) {
      var control = form.querySelector('[name="' + key + '"]');
      // New automation (issue #1359) draws them as switches in a row, not in a field, and not at all on a schedule's page.
      var controlField = control ? control.closest(".field") : null;
      if (control) { control.disabled = cron; if (controlField) controlField.hidden = cron; }
    }
  }
  var triggerForms = typeof document.querySelectorAll === "function" ? document.querySelectorAll('form[data-structured="trigger"]') : [];
  for (var ti = 0; ti < triggerForms.length; ti++) triggerFields(triggerForms[ti]);
  document.addEventListener("change", function (ev) {
    var form = ev.target && ev.target.closest ? ev.target.closest('form[data-structured="trigger"]') : null;
    if (form) triggerFields(form);
  });
  var configErrorSequence = 0;
  // \`refusalLine\` in \`words.mjs\`, for the line under a field: the bar's rule, from the bar's own expression, so a sentence reads the same in both.
  function refusalLine(message) {
    return message + (/[.!?]$/.test(message) ? "" : ".") + (/${SAYS_NOTHING_CHANGED.source}/i.test(message) ? "" : " Nothing was changed.");
  }
  // What a form holds that matches \`selector\`, as a list. A form that names a place (\`data-fields-in\`, an id; issue #1710: an automation's
  // Edit tab, whose settings stand in panels with forms of their own between them) has its controls there by their \`form\` attribute, so
  // it is asked too, but for what stands inside a form, which is that form's.
  function inForm(form, selector) {
    var out = [];
    var inside = typeof form.querySelectorAll === "function" ? form.querySelectorAll(selector) : [];
    for (var i = 0; i < inside.length; i++) out.push(inside[i]);
    var id = typeof form.getAttribute === "function" ? form.getAttribute("data-fields-in") : null;
    var place = id ? document.getElementById(id) : null;
    var there = place ? place.querySelectorAll(selector) : [];
    for (var t = 0; t < there.length; t++) if (!closestOf(there[t], "form")) out.push(there[t]);
    return out;
  }
  // \`field\` (issue #1359): the control the planner named, by its key, said there and nowhere else, never found from the words.
  function fieldErrors(form, message, field) {
    var slots = inForm(form, "[data-field-error]");
    var matched = false;
    var tokens = typeof message === "string" ? message.toLowerCase().split(/[^a-z0-9_]+/) : [];
    // A validator's "run.provider ... provider id" names provider, not the separate scheduler id field.
    // Prefer its explicit field addresses; generic words are only a fallback for unqualified refusals.
    var mentioned = [];
    if (typeof message === "string") {
      var address = /(?:^|[^a-z0-9_])(?:on|run)[.]([a-z0-9_]+)/g;
      var found;
      while ((found = address.exec(message.toLowerCase())) !== null) {
        for (var si = 0; si < slots.length; si++) {
          if (slots[si].getAttribute("data-field-error").toLowerCase() === found[1]) { mentioned.push(found[1]); break; }
        }
      }
    }
    var named = typeof field === "string" && field !== "" ? [field.toLowerCase()] : null;
    // A form that takes only the field its planner names (\`data-field-exact\`, an automation's Edit tab and New automation): a
    // refusal's words can name another row's run.flow, or a word like flow in passing, and are said in the slot alone.
    // A refusal that says a part of a field ("reads.folders must be a list") is said at that part, where the form has a place for it: the first
    // address in the words, since a second one is another entry's. A part without its own place is said at its field.
    var parts = /(?:^|[^a-z0-9_.])([a-z]+[.][a-z]+)/g;
    var part;
    var hasParts = slots.some(function (s) { return s.getAttribute("data-field-error").indexOf(".") > 0; });
    while (hasParts && typeof message === "string" && (part = parts.exec(message.toLowerCase())) !== null) {
      var whole = part[1];
      var above = whole.slice(0, whole.indexOf("."));
      if (named !== null && named[0] !== above) continue;
      var place = null;
      for (var pi = 0; pi < slots.length; pi++) { var at = slots[pi].getAttribute("data-field-error").toLowerCase(); if (at === whole) place = whole; else if (at === above && place === null) place = above; }
      if (place === null) continue;
      if (place === whole || named === null) named = [place];
      break;
    }
    var targets = named !== null ? named : form.hasAttribute("data-field-exact") ? [] : mentioned.length > 0 ? mentioned : tokens;
    for (var i = 0; i < slots.length; i++) {
      var key = slots[i].getAttribute("data-field-error");
      var control = slots[i].parentElement.querySelector("input, select, textarea");
      var active = control && !control.disabled && !(typeof control.closest === "function" && control.closest("fieldset[disabled]"));
      var applies = active && targets.indexOf(key.toLowerCase()) >= 0;
      slots[i].textContent = applies ? refusalLine(message) : "";
      slots[i].hidden = !applies;
      // Issue #1359: a refusal said under a field of a closed group (an always-on automation's entry) opens that group. Issue #1710: one
      // under a line the page's chips or its Find a setting hid shows every line again.
      var group = applies ? closestOf(slots[i], "details") : null;
      if (group) group.open = true;
      if (applies && closestOf(slots[i], "[data-line][hidden]")) linesAll();
      if (slots[i].parentElement.classList) {
        if (applies) slots[i].parentElement.classList.add("field--err");
        else slots[i].parentElement.classList.remove("field--err");
      }
      if (control) {
        if (applies) {
          var id = slots[i].getAttribute("id");
          if (!id) {
            do { id = "cfg-error-" + (++configErrorSequence); } while (document.getElementById(id));
            slots[i].id = id;
          }
          control.setAttribute("aria-describedby", id);
          control.setAttribute("aria-invalid", "true");
          if (!matched && typeof control.focus === "function") control.focus();
          matched = true;
        } else { control.removeAttribute("aria-invalid"); control.removeAttribute("aria-describedby"); }
      }
    }
    var fallback = form.querySelector("[data-form-error]");
    if (fallback) { fallback.hidden = !message || matched; fallback.textContent = message ? refusalLine(message) : ""; }
  }
  // What a trigger's jobs get (issue #800), one form read by the one submit handler below. A control as the server drew it is what the
  // file says, so a change is a control that differs from how it was drawn (\`defaultValue\`, \`defaultChecked\`), and that is all the
  // browser works out: whether a model fits a cap, or a host reads a field, is the server's to say at the preview. A blank text box
  // that held a value is null, which deletes the key: the planner refuses a blank rather than read it as not sent.
  // Issue #1456: the No limit beside a limit's box, by the box's name, or null.
  function getsNoLimit(form, name) {
    var ticks = inForm(form, "[data-gets-nolimit]");
    for (var i = 0; i < ticks.length; i++) if (ticks[i].getAttribute("data-gets-nolimit") === name) return ticks[i];
    return null;
  }
  // Whether a control differs from how the page drew it: a box by its text (an amount by its value), a list by the option drawn
  // selected, a tick or a switch by its tick.
  function getsControlMoved(el) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked !== el.defaultChecked;
    // A list drawn with what the page drew (\`data-gets-was\`), so its move is its value against that.
    if (el.tagName === "SELECT") return el.value !== (el.getAttribute("data-gets-was") || "");
    return getsTextMoved(el);
  }
  // Issue #1668: a photo as this week's picture of a project (\`data-week-photo\`): it is sent as it is picked, and is no part of a form.
  var WEEK_PHOTO = ${JSON.stringify({ path: "/api/week-photo", bytes: WEEK_PHOTO_MAX_BYTES, large: WEEK_PHOTO_LARGE })};
  document.addEventListener("change", function (ev) {
    var pick = ev.target;
    var box = pick && pick.type === "file" && typeof pick.closest === "function" ? pick.closest("[data-week-photo]") : null;
    var file = box && pick.files ? pick.files[0] : null;
    if (!file) return;
    var says = function (words) { var said = box.querySelector("[role=status]"); if (said) said.textContent = words; };
    var end = function (words) { pick.value = ""; pick.disabled = false; says(words); };
    pick.disabled = true;
    says("Adding the photo…");
    photoSmaller(file, WEEK_PHOTO.bytes).then(function (blob) {
      if (blob.size > WEEK_PHOTO.bytes) { end(WEEK_PHOTO.large); return null; }
      return photoText(blob).then(function (data) { return post(WEEK_PHOTO.path, { project: box.getAttribute("data-week-photo"), data: data }, true); }).then(function (r) {
        if (signedOut(r)) return;
        end(r.ok ? "Added. It is this week's picture once a worker that keeps files has taken it, within a minute: load the page again to see it." : r.status === 413 && !(r.body && typeof r.body.error === "string") ? PHOTO.between : errorOf(r));
      });
    }).catch(function () { end("The photo could not be sent. Add it again."); });
  });
  // Issue #1668: a week's picture that did not come says which machine keeps it, where the browser would draw a broken image. One that failed before
  // this script ran is found as it stands.
  function weekPictureGone(img) {
    var figure = img.closest("figure"), said = figure ? figure.querySelector("figcaption") : null;
    if (said) said.textContent = img.getAttribute("data-week-picture");
    img.remove();
  }
  document.addEventListener("error", function (ev) {
    if (ev.target && typeof ev.target.hasAttribute === "function" && ev.target.hasAttribute("data-week-picture")) weekPictureGone(ev.target);
  }, true);
  (function weekPicturesNow() {
    var all = typeof document.querySelectorAll === "function" ? document.querySelectorAll("img[data-week-picture]") : [];
    for (var i = 0; i < all.length; i++) if (all[i].complete && all[i].naturalWidth === 0) weekPictureGone(all[i]);
  })();
  // Issue #1683: the rows of a pool's form that count, in their order: \`{ at, ref, weight }\`, a weight null where it is no whole number
  // from 1 to ${MAX_MODEL_WEIGHT}. A row whose tick is out, and an empty one, is no row. \`at\` is its place among all of them, as its segment has.
  // What each agent's box says of one model (issue #1778): an empty box and a 0 are no share, and a sum of NaN is a box that is no weight.
  function agentWeights(boxes, attr) {
    var agents = {}, sum = 0, count = 0;
    for (var i = 0; i < boxes.length; i++) {
      var text = boxes[i].value.trim(), n = text === "" ? 0 : Number(text);
      if (n === 0) continue;
      if (!isFinite(n) || Math.floor(n) !== n || n < 1 || n > ${MAX_MODEL_WEIGHT}) return { agents: null, sum: NaN, count: 1 };
      agents[boxes[i].getAttribute(attr)] = n;
      sum += n; count++;
    }
    return { agents: agents, sum: sum, count: count };
  }
  function poolRowsOf(form) {
    var rows = form.querySelectorAll("[data-pool-row]"), out = [];
    for (var i = 0; i < rows.length; i++) {
      var keep = rows[i].querySelector ? rows[i].querySelector("[data-pool-keep]") : null, box = rows[i].querySelector ? rows[i].querySelector("[data-pool-ref]") : null;
      var ref = box ? box.value.trim() : rows[i].getAttribute("data-pool-row");
      if (ref === "" || (keep && !keep.checked)) continue;
      var weigh = rows[i].tagName === "INPUT" ? rows[i] : rows[i].querySelector("[data-pool-weight]"), text = weigh ? weigh.value.trim() : "";
      var n = text === "" ? 1 : Number(text);
      // Issue #1778: a model two agents can run has a box for each, and weighs what they have together. With a share for the chosen one alone it is an ordinary weight.
      var none = false, split = rows[i].getAttribute("data-pool-agents"), agents = split === null ? null : JSON.parse(split), each = rows[i].querySelectorAll ? rows[i].querySelectorAll("[data-pool-agent]") : [];
      if (each.length > 0) {
        var has = agentWeights(each, "data-pool-agent");
        n = has.sum; agents = has.agents;
        // A split the file has stays one, a split with one agent too, until a person changes one of its boxes.
        var kept = rows[i].querySelector("[data-pool-split]") !== null;
        for (var ea = 0; ea < each.length; ea++) if (each[ea].value.trim() !== each[ea].defaultValue.trim()) kept = false;
        if (has.count === 0) { n = NaN; agents = null; none = true; }
        else if (!kept && (has.count === 1 && agents !== null && rows[i].querySelector("[data-pool-chosen]") && Object.prototype.hasOwnProperty.call(agents, rows[i].querySelector("[data-pool-chosen]").getAttribute("data-pool-agent")))) agents = null;
      }
      out.push({ at: i, ref: ref, weight: isFinite(n) && Math.floor(n) === n && n >= 1 && (split !== null || each.length > 0 || n <= ${MAX_MODEL_WEIGHT}) ? n : null, agents: agents, none: none });
    }
    return out;
  }
  // The width a bar needs for these words on a segment of \`w\` percent, as pool-mix.mjs's \`mixFit\` has it.
  function mixFit(words, w, beside) {
    var at = Math.ceil((((words.length + 0.7 * (words.match(/[mw]/gi) || []).length) * ${MIX_CHAR} + (beside || 20)) * (100 / w) + ${MIX_LABEL}) / ${MIX_STEP}) * ${MIX_STEP};
    return at > ${MIX_WIDEST} ? "mx__n--s" : "mx__f--" + at;
  }
  // The mix after the change, redrawn from what the form says now (pool-mix.mjs's \`mixChange\`, whose widths these are).
  function redrawMix(form) {
    var mix = form.querySelector("[data-mix]");
    if (!mix) return;
    var rows = poolRowsOf(form), after = mix.querySelector("[data-mix-after]"), groups = after.querySelectorAll("g"), bands = mix.querySelectorAll("[data-mix-bands] path");
    var plans = mix.getAttribute("data-mix-plans").split(" "), sum = 0, raw = [], total = 0, x = 0, plan = 0, px = after.getBoundingClientRect ? after.getBoundingClientRect().width || 430 : 430;
    for (var i = 0; i < rows.length; i++) { if (rows[i].weight === null) return; sum += rows[i].weight; }
    for (var g = 0; g < groups.length; g++) raw.push({ share: 0, w: 0, ref: null });
    for (var r = 0; r < rows.length; r++) if (raw[rows[r].at]) raw[rows[r].at] = { share: 100 * rows[r].weight / sum, w: Math.max(400 / px, 100 * rows[r].weight / sum), ref: rows[r].ref };
    for (var t = 0; t < raw.length; t++) total += raw[t].w;
    var spoken = [], shares = form.querySelectorAll("[data-pool-share]"), paying = false;
    for (var s = 0; s < groups.length; s++) {
      var one = raw[s], w = total > 0 ? 100 * one.w / total : 0, texts = groups[s].querySelectorAll("text"), name = one.ref === null ? "" : one.ref.slice(one.ref.lastIndexOf("/") + 1);
      var paid = one.ref !== null && plans.indexOf(one.ref.split("/")[0]) === -1, kind = paid ? "paid" : "plan", said = Math.round(one.share) < 1 ? "under 1%" : Math.round(one.share) + "%";
      if (one.ref !== null) { groups[s].setAttribute("class", "mx__g--" + kind); spoken.push(name + " " + said); if (paid) paying = true; else plan += one.share; }
      groups[s].querySelector("rect").setAttribute("x", x.toFixed(2) + "%");
      groups[s].querySelector("rect").setAttribute("width", w.toFixed(2) + "%");
      for (var k = 0; k < texts.length; k++) texts[k].setAttribute("x", x.toFixed(2) + "%");
      texts[0].textContent = name;
      texts[0].setAttribute("class", "mx__n " + mixFit(name, w));
      texts[1].textContent = one.ref !== null ? said : "";
      texts[1].setAttribute("class", "mx__v " + mixFit(said, w));
      var letter = String.fromCharCode(65 + s);
      texts[2].textContent = one.ref === null ? "" : letter;
      texts[2].setAttribute("class", "mx__c " + mixFit(letter, w, 6));
      texts[3].textContent = one.ref === null ? "" : said;
      texts[3].setAttribute("class", "mx__c " + mixFit(letter + " " + said, w, 6));
      if (bands[s]) {
        var bx = Number(bands[s].getAttribute("data-x")), bw = Number(bands[s].getAttribute("data-w")), l = bx.toFixed(2), rr = (bx + bw).toFixed(2), m = x.toFixed(2), n = (x + w).toFixed(2);
        bands[s].setAttribute("class", "mx__w--" + (one.ref === null ? "out" : kind));
        bands[s].setAttribute("d", bw === 0 && w === 0 ? "" : "M" + l + " 0 L" + rr + " 0 C" + rr + " 12 " + n + " 8 " + n + " 20 L" + m + " 20 C" + m + " 8 " + l + " 12 " + l + " 0 Z");
      }
      if (shares[s]) shares[s].textContent = shares[s].textContent.split(",")[0] + ", " + (one.ref === null ? "taken out" : said + " after");
      x += w;
    }
    after.setAttribute("aria-label", mix.getAttribute("data-mix") + " after the change: " + (spoken.join(", ") || "no model"));
    var was = mix.getAttribute("data-mix-was"), will = plan > 0 && paying ? Math.min(99, Math.max(1, Math.round(plan))) : Math.round(plan), other = rows.length === 0 ? 0 : 100 - will;
    var words = function (before, now) { return was === null || before === now ? now + "%" : before + "% to " + now + "%"; };
    mix.querySelector("[data-mix-plan]").textContent = words(Number(was), will);
    mix.querySelector("[data-mix-paid]").textContent = words(100 - Number(was), other);
  }
  ["input", "change"].forEach(function (kind) {
    document.addEventListener(kind, function (event) {
      var form = event.target && typeof event.target.closest === "function" ? event.target.closest('form[data-structured="pool"]') : null;
      if (form) redrawMix(form);
    });
  });
  function getsLists(form) {
    var lists = Object.create(null);
    function listOf(key) { return lists[key] || (lists[key] = { was: [], now: [], weights: {}, agents: {} }); }
    var chips = inForm(form, "[data-gets-list]");
    for (var i = 0; i < chips.length; i++) {
      var inverse = chips[i].hasAttribute("data-gets-inverse");
      var row = listOf(chips[i].getAttribute("data-gets-list"));
      var value = chips[i].getAttribute("data-gets-value");
      if (chips[i].defaultChecked !== inverse) row.was.push(value);
      if (chips[i].checked !== inverse) {
        row.now.push(value);
        // Issue #996: a weighted pool's candidate that stays keeps its weight; one taken off takes its weight with it.
        if (chips[i].hasAttribute("data-gets-weight")) row.weights[value] = Number(chips[i].getAttribute("data-gets-weight"));
      }
    }
    // Issue #1293 (PR 7): a pool candidate's weight, typed beside it; empty is no weight. A box moved from what the page
    // drew is a change of the pool, so the pool is sent with the weights of the candidates that stay.
    var weightBoxes = inForm(form, "[data-gets-weight-for]");
    for (var w = 0; w < weightBoxes.length; w++) {
      var pooled = listOf("randomCandidates");
      var ref = weightBoxes[w].getAttribute("data-gets-weight-for");
      var typedWeight = weightBoxes[w].value.trim();
      if (typedWeight === "") delete pooled.weights[ref];
      else pooled.weights[ref] = Number(typedWeight);
      if (getsTextMoved(weightBoxes[w])) pooled.weightsMoved = true;
    }
    // Issue #1778: a model two agents run has a box for each. The split goes with it while the model stays, and a model left with neither weighs 1 as any other.
    var agentBoxes = inForm(form, "[data-gets-agent-for]"), byModel = {};
    for (var a = 0; a < agentBoxes.length; a++) {
      var whose = agentBoxes[a].getAttribute("data-gets-agent-for");
      if (!Object.prototype.hasOwnProperty.call(byModel, whose)) byModel[whose] = [];
      byModel[whose].push(agentBoxes[a]);
      if (getsTextMoved(agentBoxes[a])) listOf("randomCandidates").weightsMoved = true;
    }
    for (var model in byModel) {
      var given = agentWeights(byModel[model], "data-gets-agent");
      var usual = byModel[model].filter(function (box) { return box.hasAttribute("data-gets-agent-chosen"); })[0];
      var stays = byModel[model].some(function (box) { return box.hasAttribute("data-gets-agent-split"); }) && !byModel[model].some(function (box) { return box.value.trim() !== box.defaultValue.trim(); });
      if (given.count === 0) listOf("randomCandidates").agents[model] = "none";
      else if (!stays && given.count === 1 && usual && given.agents !== null && Object.prototype.hasOwnProperty.call(given.agents, usual.getAttribute("data-gets-agent"))) { if (given.sum !== 1) listOf("randomCandidates").weights[model] = given.sum; }
      else listOf("randomCandidates").agents[model] = given.agents;
    }
    var adds = inForm(form, "[data-gets-add]");
    for (var j = 0; j < adds.length; j++) {
      var into = listOf(adds[j].getAttribute("data-gets-add"));
      var typed = adds[j].value.split(/[\\s,]+/);
      var ticked = into.now.length;
      for (var k = 0; k < typed.length; k++) if (typed[k] !== "" && into.now.indexOf(typed[k]) < 0) into.now.push(typed[k]);
      into.added = into.now.length > ticked;
    }
    return lists;
  }
  // Whether a text box differs from what the page drew. A box marked as an amount is one value however it is written, so 1.5 over the file's "1.50"
  // is no change, as the server would answer. Only two plain decimals are compared by value, and it goes no further: what fits and what a word
  // typed there means are the server's, so anything else moved and is sent as typed.
  var GETS_PLAIN_AMOUNT = /^\\d+(\\.\\d+)?$/;
  function getsTextMoved(box) {
    if (box.tagName === "SELECT") return getsControlMoved(box);
    var now = box.value.trim();
    // A box filled in from pi's advice (issue #1313) moved from what the file says (\`data-gets-was\`), not from what the page wrote in it.
    var was = (box.hasAttribute("data-gets-was") ? box.getAttribute("data-gets-was") : box.defaultValue).trim();
    if (box.hasAttribute("data-gets-amount") && GETS_PLAIN_AMOUNT.test(now) && GETS_PLAIN_AMOUNT.test(was)) return Number(now) !== Number(was);
    return now !== was;
  }
  function getsBody(form) {
    var out = {};
    var hidden = form.querySelectorAll("input[type=hidden]");
    for (var h = 0; h < hidden.length; h++) out[hidden[h].name] = hidden[h].getAttribute("data-type") === "int" ? Number(hidden[h].value) : hidden[h].value;
    var boxes = inForm(form, "[name][data-gets-word]");
    for (var i = 0; i < boxes.length; i++) {
      var next = boxes[i].value.trim();
      // Issue #1456: a limit's box beside its No limit sends the word while that is ticked, and its number else.
      var lifted = getsNoLimit(form, boxes[i].name);
      if (lifted !== null && (lifted.checked !== lifted.defaultChecked || (!lifted.checked && getsTextMoved(boxes[i])))) { out[boxes[i].name] = lifted.checked ? (lifted.getAttribute("data-gets-nolimit-sends") === "null" ? null : "none") : next === "" ? null : boxes[i].getAttribute("data-gets-type") === "int" && /^\\d+$/.test(next) ? Number(next) : next; continue; }
      if (lifted !== null) continue;
      if (getsTextMoved(boxes[i])) out[boxes[i].name] = next === "" ? null : boxes[i].getAttribute("data-gets-type") === "int" && /^\\d+$/.test(next) ? Number(next) : next;
    }
    // Issue #1359: a run option's switch is true or false as it stands once moved (\`data-gets-bool\`).
    var bools = inForm(form, "[data-gets-bool]");
    for (var bo = 0; bo < bools.length; bo++) if (bools[bo].checked !== bools[bo].defaultChecked) out[bools[bo].getAttribute("data-gets-bool")] = bools[bo].checked;
    var flags = inForm(form, "[data-gets-flag]");
    // On is the key's default, so on from a drawn off takes the file's false away. REJECTED: writing true over it, which leaves a line in the file saying what no key would.
    for (var f = 0; f < flags.length; f++) if (flags[f].checked !== flags[f].defaultChecked) out[flags[f].getAttribute("data-gets-flag")] = flags[f].checked ? null : false;
    var lists = getsLists(form);
    for (var key in lists) if (JSON.stringify(lists[key].now) !== JSON.stringify(lists[key].was)) out[key] = lists[key].now.length > 0 ? lists[key].now : null;
    var mode = inForm(form, "[data-gets-mode]")[0];
    if (mode) {
      var wasMode = mode.getAttribute("data-gets-was");
      var pool = lists.randomCandidates || { was: [], now: [], weights: {}, agents: {} };
      delete out.randomCandidates;
      // Issue #1683: a shared pool is chosen under Its model, so while it stands this form says nothing of its models.
      if (mode.value === "shared") { delete out.provider; delete out.model; delete out.fallbackModels; }
      else if (mode.value === "random") {
        delete out.provider; delete out.model; delete out.fallbackModels;
        if (wasMode !== "random" || JSON.stringify(pool.was) !== JSON.stringify(pool.now) || pool.weightsMoved === true) {
          out.modelSelection = { strategy: "random", candidates: pool.now };
          // The weights of the candidates that stay, in the pool's order (issue #996). None left is no key at all, since the file refuses an empty map.
          var kept = {};
          var weighted = false;
          for (var p = 0; p < pool.now.length; p++) if (Object.prototype.hasOwnProperty.call(pool.weights, pool.now[p])) { kept[pool.now[p]] = pool.weights[pool.now[p]]; weighted = true; }
          if (weighted) out.modelSelection.weights = kept;
          for (var q = 0; q < pool.now.length; q++) if (Object.prototype.hasOwnProperty.call(pool.agents, pool.now[q])) {
            if (pool.agents[pool.now[q]] === "none") throw new Error("Give " + pool.now[q] + " a share, or take it out of the pool");
            if (pool.agents[pool.now[q]] === null) throw new Error("Weights must be whole numbers from 1 to ${MAX_MODEL_WEIGHT}");
            if (!out.modelSelection.agents) out.modelSelection.agents = {};
            out.modelSelection.agents[pool.now[q]] = pool.agents[pool.now[q]];
          }
          out.provider = null; out.model = null; out.fallbackModels = null;
        }
      } else {
        if (wasMode === "random" || wasMode === "shared") out.modelSelection = null;
        if (mode.value === "fixed") { delete out.fallbackModels; if (wasMode === "fallback") out.fallbackModels = null; }
        if (mode.value === "fixed") delete out.randomCandidates;
      }
    }
    return out;
  }
  // The bar's count and words, each from the server's own text on the control that changed (\`data-gets-*\`), through \`textContent\`.
  function getsRefresh(form) {
    var words = [];
    var mode = inForm(form, "[data-gets-mode]")[0];
    if (mode) {
      var fixed = inForm(form, "[data-gets-fixed]")[0];
      var random = inForm(form, "[data-gets-random]")[0];
      var fallback = inForm(form, "[data-gets-fallback]")[0];
      if (fixed) fixed.hidden = mode.value === "random" || mode.value === "shared";
      if (random) random.hidden = mode.value !== "random";
      if (fallback) fallback.hidden = mode.value !== "fallback";
      if (mode.value !== mode.getAttribute("data-gets-was")) words.push("model selection mode changed");
    }
    var lists = getsLists(form);
    var boxes = inForm(form, "[data-gets-word]");
    for (var i = 0; i < boxes.length; i++) {
      // An add box is a change only for a name not on its list already: the same name again is what the file says.
      var addsTo = boxes[i].getAttribute("data-gets-add");
      if (addsTo ? lists[addsTo].added : getsTextMoved(boxes[i])) words.push(boxes[i].getAttribute("data-gets-word"));
    }
    var ticks = inForm(form, "[data-gets-list], [data-gets-flag], [data-gets-bool], [data-gets-nolimit]");
    for (var t = 0; t < ticks.length; t++) {
      if (ticks[t].checked !== ticks[t].defaultChecked) words.push(ticks[t].getAttribute(ticks[t].checked ? "data-gets-on" : "data-gets-off"));
    }
    // Issue #1359: each part of an automation's Edit tab says Changed while a control in it differs from how the page drew it.
    var parts = inForm(form, "[data-gets-part]");
    for (var pa = 0; pa < parts.length; pa++) {
      var mark = parts[pa].querySelector("[data-gets-changed]"), inner = parts[pa].querySelectorAll("[data-gets-word], [data-gets-mode], [data-gets-list], [data-gets-flag], [data-gets-bool], [data-gets-nolimit], [data-gets-weight-for], [data-gets-agent-for]"), any = false;
      for (var pi = 0; pi < inner.length; pi++) if (getsControlMoved(inner[pi])) any = true;
      if (mark) mark.hidden = !any;
    }
    var bar = form.querySelector("[data-gets-bar]");
    if (!bar) return;
    bar.hidden = words.length === 0;
    var count = bar.querySelector("[data-gets-count]");
    if (count) count.textContent = String(count.getAttribute(words.length === 1 ? "data-one" : "data-many")).replace("{n}", String(words.length));
    var said = bar.querySelector("[data-gets-words]");
    if (said) said.textContent = words.length > 0 ? words.join(", ") + "." : "";
  }
  var GETS_FORM = 'form[data-structured="trigger-gets"]';
  // A preview is of the form as it stood. After any move its Confirm would write what the page no longer shows, or drop what it does, under a
  // banner that names the row and neither, so it goes. A Confirm already sent stays: only its answer can say what happened.
  function getsPreviewGone(form) {
    // Of this form, not of its panel (issue #1359): on an automation's Edit tab the job image's own form stands in the same panel.
    if (slot && !slot.hidden && !slotConfirming && slotForm === form) closeSlot();
  }
  // The gets form a control belongs to: the one around it, or the one its \`form\` attribute names.
  function getsFormOf(el) {
    var form = el ? el.form || closestOf(el, "form") : null;
    return form && typeof form.matches === "function" && form.matches(GETS_FORM) ? form : null;
  }
  // ---- a form whose one press stands there once something is not saved (data-when-changed, issue #1709) ----
  // Its fields stand all over the page, so the press at the foot says that something changed. What a browser put back into the
  // fields after a reload counts too, so it is read once as the page opens. A form whose preview is open stays where it is.
  function whenChanged(form) {
    if (form && typeof form.hasAttribute === "function" && form.hasAttribute("data-when-changed") && form !== slotForm) form.hidden = !changedForm(form);
  }
  function whenChangedMoved(ev) { if (ev.target && ev.target.form) whenChanged(ev.target.form); }
  document.addEventListener("input", whenChangedMoved);
  document.addEventListener("change", whenChangedMoved);
  // Enter in one of its fields sends a form whose press is not shown: with nothing changed there is nothing to preview.
  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (!form || typeof form.hasAttribute !== "function" || !form.hasAttribute("data-when-changed") || !form.hidden) return;
    ev.preventDefault();
    if (typeof ev.stopImmediatePropagation === "function") ev.stopImmediatePropagation();
  }, true);
  try {
    var waiting = typeof document.querySelectorAll === "function" ? document.querySelectorAll("form[data-when-changed]") : [];
    for (var w = 0; w < waiting.length; w++) whenChanged(waiting[w]);
  } catch (e) { /* the press shows with the next change */ }
  function getsMoved(ev) {
    var form = getsFormOf(ev.target);
    if (!form) return;
    // A limit typed beside its ticked No limit is the limit that is meant: the tick goes, else what was typed is never sent.
    var lifted = ev.type === "input" && ev.target.name && String(ev.target.value).trim() !== "" ? getsNoLimit(form, ev.target.name) : null;
    if (lifted) lifted.checked = false;
    getsRefresh(form);
    getsPreviewGone(form);
  }
  document.addEventListener("input", getsMoved);
  document.addEventListener("change", getsMoved);
  // Discard is the form's own reset. The browser resets its controls after this event, so the bar is read a tick later.
  document.addEventListener("reset", function (ev) {
    var form = ev.target;
    if (!form || typeof form.matches !== "function" || !form.matches(GETS_FORM)) return;
    later(function () { getsRefresh(form); }, 0);
    getsPreviewGone(form);
  });
  // Words typed for a way to answer pick that way, so they are never left out of what is previewed without a word.
  document.addEventListener("input", function (event) {
    var el = event.target, box = el && el.value ? closestOf(el, "[data-with]") : null;
    var rows = box && el.form ? el.form.elements : [];
    for (var i = 0; i < rows.length; i++) if (rows[i].type === "radio" && rows[i].value === box.getAttribute("data-with")) rows[i].checked = true;
    if (box && el.form) needBoxes(el.form);
  });
  // Issue #1470: a way of a request's form may be an action of its own (data-action-is), as a To do's Ordered is beside its Done. The
  // form's own stands while nothing is picked, and is what the form is found by after a swap. A button may name its act too (issue
  // #1361): one row of fields serves Retry all and Remove all.
  function actionOf(form) {
    var rows = typeof form.querySelectorAll === "function" ? form.querySelectorAll("input[type=radio][data-action-is]") : [];
    for (var i = 0; i < rows.length; i++) if (rows[i].checked) return rows[i].getAttribute("data-action-is");
    return form.getAttribute("data-action") || "";
  }
  // A box a way needs (data-needed) is required only while that way is picked: a browser sends no form over a required box it
  // does not show, and says nothing a person can act on.
  function needBoxes(root) {
    var boxes = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-needed]") : [];
    for (var i = 0; i < boxes.length; i++) {
      var of = closestOf(boxes[i], "[data-with]"), rows = of && boxes[i].form ? boxes[i].form.elements : [], on = !of;
      for (var r = 0; r < rows.length; r++) if (rows[r].type === "radio" && rows[r].checked && rows[r].value === of.getAttribute("data-with")) on = true;
      boxes[i].required = on;
    }
    var ways = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-way-said]") : [];
    for (var w = 0; w < ways.length; w++) waySaid(ways[w]);
  }
  // The one button of a To do's form says what the picked way does: Ordered tells pi nothing yet, so it names the day it waits for.
  function waySaid(said) {
    var form = closestOf(said, "form"), waits = form && actionOf(form) === "todo-hold";
    var day = waits ? form.querySelector("input[type=date][data-needed]") : null;
    said.textContent = waits ? said.getAttribute("data-wait") + " " + dayWords(day ? day.value : "") : said.getAttribute("data-tell");
    var glyph = closestOf(said, "button"), use = glyph ? glyph.querySelector("use") : null;
    if (use) use.setAttribute("href", waits ? "#i-clock" : "#i-comment");
  }
  var DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  function dayWords(value) {
    var day = new Date(value + "T00:00:00Z");
    return isNaN(day.getTime()) ? "that day" : DAY_NAMES[day.getUTCDay()] + " " + day.getUTCDate() + " " + MONTH_NAMES[day.getUTCMonth()];
  }
  needBoxes(document);
  document.addEventListener("change", function (event) { if (event.target && event.target.type === "radio" && event.target.form) needBoxes(event.target.form); });
  // The button of a form that asks for a day names the day that is in its field (data-day-said), as the server drew its first one.
  document.addEventListener("input", function (event) {
    var el = event.target, form = el && el.type === "date" ? el.form : null, said = form ? form.querySelector("[data-day-said]") : null, way = form ? form.querySelector("[data-way-said]") : null;
    if (said) said.textContent = dayWords(el.value);
    if (way) waySaid(way);
  });
  // ---- an always-on automation's entry (issue #1359, WorkResidentEditCalm) ----
  // Each control names its field (data-entry, "field" or "field.part") and how it is read (data-entry-type). An Edit form sends the
  // fields whose controls moved since the page drew them, each whole from every part it has, and unsets one left empty; New sends
  // every field given (data-entry-all). A secret's names are drawn, never its reference: a field written again replaces it.
  var ENTRY_FORM = 'form[data-structured="resident-entry"]';
  function entryMoved(el) {
    if (el.type === "checkbox" || el.type === "radio") return el.checked !== el.defaultChecked;
    // A choice from a list has no value of its own to go back to: the option the page drew as chosen is.
    if (el.options) { for (var i = 0; i < el.options.length; i++) if (el.options[i].selected !== el.options[i].defaultSelected) return true; return false; }
    return String(el.value).trim() !== String(el.defaultValue).trim();
  }
  function entryValue(el) {
    var kind = el.getAttribute("data-entry-type") || "text";
    var said = el.getAttribute("aria-label") || el.getAttribute("data-entry");
    if (kind === "bool" || kind === "present" || kind === "asks") return el.checked === true;
    var v = String(el.value).trim();
    if (v === "") return undefined;
    if (kind === "list") return v.split(/[\\s,]+/).filter(function (w) { return w !== ""; });
    if (kind === "int") {
      var n = Number(v);
      if (!Number.isInteger(n)) throw new Error(said + " must be a whole number");
      return n;
    }
    if (kind === "beat") {
      if (v === "none") return false;
      var s = Number(v);
      if (!Number.isInteger(s)) throw new Error(said + " must be a whole number of seconds, or none");
      return { missedAfterSeconds: s };
    }
    if (kind === "json") { try { return JSON.parse(v); } catch (e) { throw new Error(said + " is not valid JSON"); } }
    return v;
  }
  function entryControls(form) {
    var all = inForm(form, "[data-entry]");
    var out = [];
    for (var i = 0; i < all.length; i++) if (!all[i].disabled && !(all[i].type === "radio" && !all[i].checked && !all[i].defaultChecked)) out.push(all[i]);
    return out;
  }
  // A field's value from its controls as they stand: a part each, an empty part left out; a group with none left, and a switch
  // that keeps no page, is no field (undefined: unset on Edit, left out on New), never null, which the planner refuses.
  function entryField(field, controls) {
    var whole, parts = {}, any = false, present = null, asks = false;
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i], path = el.getAttribute("data-entry"), kind = el.getAttribute("data-entry-type");
      if (el.type === "radio" && !el.checked) continue;
      if (path === field) {
        if (kind === "present") { present = el.checked === true; continue; }
        if (kind === "asks") { asks = el.checked === true; continue; }
        whole = entryValue(el);
        continue;
      }
      var v = entryValue(el), key = path.slice(field.length + 1);
      if (v === undefined || v === false || (Array.isArray(v) && v.length === 0)) continue;
      parts[key] = v;
      any = true;
    }
    if (asks) return { questions: true };
    if (present === false) return undefined;
    if (present === true) return parts;
    return any ? parts : whole;
  }
  function entryBody(form, out) {
    var controls = entryControls(form), all = form.hasAttribute("data-entry-all"), byField = {}, order = [], unset = [];
    for (var i = 0; i < controls.length; i++) {
      var f = controls[i].getAttribute("data-entry").split(".")[0];
      if (!byField[f]) { byField[f] = []; order.push(f); }
      byField[f].push(controls[i]);
    }
    for (var o = 0; o < order.length; o++) {
      var field = order[o], mine = byField[field], moved = false;
      for (var m = 0; m < mine.length; m++) if (entryMoved(mine[m])) moved = true;
      if (!all && !moved) continue;
      var value = entryField(field, mine);
      if (value === undefined) { if (!all) unset.push(field); continue; }
      out[field] = value;
    }
    if (unset.length > 0) out.unset = unset;
    return out;
  }
  function entryMovedEvent(ev) {
    var form = ev.target && typeof ev.target.closest === "function" ? ev.target.closest(ENTRY_FORM) : null;
    // What is filled in on New stands in a part of its own, its controls joined to the form by their form attribute (issue #1792).
    if (!form && ev.target && ev.target.form && typeof ev.target.form.matches === "function" && ev.target.form.matches(ENTRY_FORM)) form = ev.target.form;
    if (!form) return;
    // A preview is of the form as it stood: one moved since would write what the page no longer shows.
    if (slot && !slot.hidden && !slotConfirming && slotForm === form) closeSlot();
  }
  document.addEventListener("input", entryMovedEvent);
  document.addEventListener("change", entryMovedEvent);
  document.addEventListener("reset", function (ev) {
    var form = ev.target;
    if (!form || typeof form.matches !== "function" || !form.matches(ENTRY_FORM)) return;
    if (slot && !slot.hidden && !slotConfirming && slotForm === form) closeSlot();
  });
  // An address that names a setting's line (#wae-paid, issue #1712) opens the line, also when it was followed on the page itself; so
  // does one that names a part of an automation's Edit tab or of New automation (#1359).
  function openNamedLine() {
    var id = typeof location === "object" && location && typeof location.hash === "string" ? location.hash.slice(1) : "";
    var el = id !== "" && /^[a-z0-9-]{1,64}$/.test(id) && typeof document.getElementById === "function" ? document.getElementById(id) : null;
    if (el && el.tagName === "DETAILS" && typeof el.hasAttribute === "function" && (el.hasAttribute("data-entry-part") || el.hasAttribute("data-setting"))) el.open = true;
  }
  openNamedLine();
  if (typeof window === "object" && window && typeof window.addEventListener === "function") window.addEventListener("hashchange", openNamedLine);
  // ---- settings that open where they stand (issues #1712 and #1710, \`panels/setting-edit.mjs\`) ----
  // What changed is said from the fields alone: a control is as the server drew it until it differs from its own default, its value is
  // said as the control says it is (\`data-say\`), and a line's name is the words that stand on it. A secret is never said back.
  function controlLabel(el) {
    var label = closestOf(el, "label"), words = label && typeof label.querySelector === "function" ? label.querySelector(".field__label") : null;
    return el.getAttribute("aria-label") || (words ? words.textContent.trim() : "");
  }
  function settingSaid(el, drawn) {
    if (el.hasAttribute("data-say-never")) return null;
    if (el.type === "checkbox") return (drawn ? el.defaultChecked : el.checked) ? el.getAttribute("data-say-on") || "yes" : el.getAttribute("data-say-off") || "no";
    if (el.type === "radio") { var of = closestOf(el, "label"); return of ? of.textContent.trim() : el.value; }
    var v;
    if (el.options) {
      v = "";
      for (var i = 0; i < el.options.length; i++) if (drawn ? el.options[i].defaultSelected : el.options[i].selected) { v = el.options[i].textContent.trim(); break; }
      // A list that marks no option shows its first one.
      if (v === "" && drawn && el.options.length > 0) v = el.options[0].textContent.trim();
      return v;
    }
    v = String(drawn ? el.defaultValue : el.value).trim();
    if (v === "") return el.getAttribute("data-say-none") || el.getAttribute("placeholder") || "none";
    if (v.length > 48 || /\\n/.test(v)) return null;
    var as = el.getAttribute("data-say");
    if (!as) return v;
    // A person may type the dollar sign too, and a word is no number of dollars.
    if (as.charAt(0) === "$") { v = v.replace(/^\\$\\s*/, ""); if (!/^[0-9.,]+$/.test(v)) return v; }
    return as.split("%").join(v);
  }
  // A list says what came and what went, since the whole of it says neither.
  function listSaid(el) {
    var words = function (v) { return String(v).split(/[\\s,]+/).filter(function (w) { return w !== ""; }); };
    var was = words(el.defaultValue), now = words(el.value);
    var came = now.filter(function (w) { return was.indexOf(w) < 0; }), went = was.filter(function (w) { return now.indexOf(w) < 0; });
    var of = function (l, then) { return l.length === 0 ? "" : (l.length > 2 ? l.length + " " : l.join(", ") + " ") + then; };
    return [of(came, "added"), of(went, "taken out")].filter(function (w) { return w !== ""; }).join(", ") || "in another order";
  }
  // One control's move, or null. What a gets form says for itself (\`data-gets-*\`) is said in its own words: a name that goes on or off a
  // list, one typed to add to it, and a limit together with the No limit beside it, which are one value.
  function settingMove(form, el) {
    var words = el.type === "checkbox" && el.hasAttribute("data-gets-on") && !el.hasAttribute("data-say-on") ? el.getAttribute(el.checked ? "data-gets-on" : "data-gets-off") : null;
    if (words !== null) return entryMoved(el) ? { label: "", list: words } : null;
    if (el.hasAttribute("data-gets-add")) {
      var into = getsLists(form)[el.getAttribute("data-gets-add")];
      return into && into.added ? { label: "", list: el.value.trim().split(/[\\s,]+/).filter(function (w, at, all) { return w !== "" && all.indexOf(w) === at; }).join(", ") + " added to " + (el.getAttribute("data-gets-into") || "the list") } : null;
    }
    var tick = el.name ? getsNoLimit(form, el.name) : null;
    if (tick) {
      var none = tick.getAttribute("data-gets-nolimit-sends") === "null", no = tick.getAttribute("data-say-on") || "no limit";
      var was = tick.defaultChecked || (none && el.defaultValue.trim() === "") ? no : settingSaid(el, true), now = tick.checked || (none && el.value.trim() === "") ? no : settingSaid(el, false);
      return was === now || (!tick.checked && !tick.defaultChecked && !getsTextMoved(el)) ? null : { label: controlLabel(el), was: was, now: now };
    }
    if (!(el.type !== "checkbox" && el.hasAttribute("data-gets-word") ? getsTextMoved(el) : entryMoved(el))) return null;
    if (el.getAttribute("data-entry-type") === "list") return { label: controlLabel(el), list: listSaid(el) };
    return { label: controlLabel(el), was: settingSaid(el, true), now: settingSaid(el, false) };
  }
  // What moved in one line: each control once, a group of radios as the one that is picked now. A control of another form (one with a
  // preview of its own, in the same line) is that form's to say.
  function settingMoves(form, line) {
    var controls = line.querySelectorAll("input, select, textarea"), out = [], fields = 0, radios = {}, held = [];
    for (var i = 0; i < controls.length; i++) {
      var el = controls[i];
      if (el.type === "hidden" || el.type === "submit" || el.type === "button") continue;
      if ((el.form || closestOf(el, "form")) !== form || el.hasAttribute("data-gets-nolimit") || closestOf(el, "[data-trigger-kind][hidden]")) continue;
      if (el.type === "radio") {
        var key = "r:" + el.name;
        if (!radios[key]) { radios[key] = { was: null, now: null }; fields++; }
        if (el.defaultChecked) radios[key].was = el;
        if (el.checked) radios[key].now = el;
        continue;
      }
      fields++;
      // No limit beside a number is what is sent, so the number is not said while it is ticked (New automation's two limits).
      var none = el.name && el.type !== "checkbox" ? line.querySelector('[name="' + el.name + 'None"]') : null;
      if (none && none.checked) continue;
      var move = settingMove(form, el);
      if (move) out.push(move);
      if (el.type === "checkbox" ? el.checked : String(el.value).trim() !== "") held.push(settingSaid(el, false) || "written");
    }
    for (var k in radios) if (radios[k].was !== radios[k].now) out.push({ label: "", was: radios[k].was ? settingSaid(radios[k].was, true) : "none", now: radios[k].now ? settingSaid(radios[k].now, false) : "none" });
    return { moves: out, fields: fields, held: held };
  }
  // All that a line holds, not only what moved: a line that said the one half would read as if the other were gone. With nothing left in it, what
  // moved says how it stands now.
  function newSaid(got) {
    var words = got.held.slice();
    for (var i = 0; words.length === 0 && i < got.moves.length; i++) if (got.moves[i].now) words.push(got.moves[i].now);
    return words.length > 4 ? words.slice(0, 3).join(", ") + " and " + (words.length - 3) + " more" : words.length === 0 ? "none" : words.join(", ");
  }
  // Words elsewhere on the page that say what a field of the form holds (issue #1710, New automation's steps): \`data-new-of\` names the
  // field, \`data-new-say\` is the sentence with % for its value and \`data-new-none\` the one for none; \`data-new-is\` draws its piece only
  // while the field holds that value, "1" for a box that is ticked.
  function newSays(form) {
    var els = document.querySelectorAll("[data-new-of]"), all = form.querySelectorAll("[name]");
    for (var i = 0; i < els.length; i++) {
      var key = els[i].getAttribute("data-new-of"), held = "";
      for (var c = 0; c < all.length; c++) if (all[c].name === key && !all[c].disabled) held = all[c].type === "checkbox" ? (all[c].checked ? "1" : "") : String(all[c].value).trim();
      if (els[i].hasAttribute("data-new-is")) { els[i].hidden = held !== els[i].getAttribute("data-new-is"); continue; }
      var words = held.split(/[\\s,]+/);
      if (key === "labels" || key === "action") held = words.filter(function (w) { return w !== ""; }).join(" or ");
      var say = els[i].getAttribute("data-new-say");
      if (say.indexOf("$%") >= 0) { held = held.replace(/^\\$\\s*/, ""); if (!/^[0-9.,]*$/.test(held)) say = say.split("$%").join("%"); }
      els[i].textContent = held === "" ? els[i].getAttribute("data-new-none") : say.split("%").join(held);
    }
  }
  function settingRefresh(form) {
    if (form.hasAttribute("data-setting-new")) newSays(form);
    var lines = inForm(form, "[data-setting]"), said = [];
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i], got = settingMoves(form, line), moves = got.moves, words = [];
      var name = line.querySelector("[data-setting-name]"), value = line.querySelector("[data-setting-value]"), now = line.querySelector("[data-setting-now]");
      for (var m = 0; m < moves.length; m++) {
        var one = moves[m], head = got.fields > 1 && one.label !== "" ? one.label + " " : "";
        words.push(head + (one.list ? one.list : one.now === null ? "changed" : (one.was === null ? "" : one.was + " to ") + one.now));
      }
      if (moves.length > 0) line.setAttribute("data-setting-moved", ""); else line.removeAttribute("data-setting-moved");
      if (value) value.hidden = moves.length > 0;
      if (now) {
        now.hidden = moves.length === 0;
        // A form that makes something new (\`data-setting-new\`) had no value before, so a line says what it holds now.
        if (form.hasAttribute("data-setting-new")) now.textContent = moves.length === 0 ? "" : newSaid(got);
        else now.textContent = moves.length !== 1 ? (moves.length === 0 ? "" : moves.length + " changes") : moves[0].list || (moves[0].now === null ? "changed" : (got.fields > 1 && moves[0].label !== "" ? moves[0].label + " " : "") + moves[0].now + (moves[0].was === null ? "" : ", was " + moves[0].was));
      }
      if (words.length > 0) said.push((name ? name.textContent.trim() + ": " : "") + words.join(", ") + ".");
    }
    var bar = inForm(form, "[data-setting-bar]")[0];
    if (!bar) return;
    bar.hidden = said.length === 0;
    var count = bar.querySelector("[data-setting-count]"), list = bar.querySelector("[data-setting-words]"), then = bar.querySelector("[data-setting-then]");
    if (count) count.textContent = said.length === 1 ? "1 change." : said.length + " changes.";
    if (list) list.textContent = said.slice(0, 4).join(" ") + (said.length > 4 ? " And " + (said.length - 4) + " more." : "");
    if (then) then.hidden = said.length === 0;
    // In order with no second model is one model still, so there is nothing to preview yet: the bar says what is missing.
    var mode = inForm(form, "[data-gets-mode]")[0], preview = bar.querySelector("button[type=submit]");
    if (!mode || !preview) return;
    var needs = mode.value === "fallback" && mode.getAttribute("data-gets-was") !== "fallback" && getsLists(form).fallbackModels.now.length === 0;
    if (needs && list) list.textContent = mode.getAttribute("data-gets-order-needs");
    if (needs && then) then.hidden = true;
    if (needs) { preview.disabled = true; preview.setAttribute("data-setting-needs", ""); }
    else if (preview.hasAttribute("data-setting-needs")) { preview.disabled = false; preview.removeAttribute("data-setting-needs"); }
  }
  function settingForm(el) {
    var form = el ? el.form || closestOf(el, "form") : null;
    return form && typeof form.hasAttribute === "function" && form.hasAttribute("data-setting-form") ? form : null;
  }
  function settingEvent(ev) { var form = settingForm(ev.target); if (form) settingRefresh(form); }
  document.addEventListener("input", settingEvent);
  document.addEventListener("change", settingEvent);
  document.addEventListener("reset", function (ev) { var form = settingForm(ev.target) || (ev.target && typeof ev.target.hasAttribute === "function" && ev.target.hasAttribute("data-setting-form") ? ev.target : null); if (form) later(function () { settingRefresh(form); }, 0); });
  // ---- which of a page's lines are shown (issue #1710): its chips, and Find a setting ----
  // Each line says whether the file sets it (\`data-line\`) and the fields it is of (\`data-find\`); its name and value are what it shows. A
  // panel left with no line is not shown either. What changed in a hidden line is still counted by the bar.
  var linesTop = typeof document.querySelector === "function" ? document.querySelector("[data-lines-top]") : null, linesShow = "all";
  function linesDraw() {
    var box = linesTop.querySelector("input[type=search]"), asked = box ? box.value.trim().toLowerCase() : "";
    var lines = document.querySelectorAll("[data-line]"), panels = [], shown = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i], panel = closestOf(line, "section[data-panel]"), head = line.querySelector("summary") || line;
      var hit = (linesShow === "all" || line.getAttribute("data-line") === linesShow) && (asked === "" || (head.textContent + " " + line.getAttribute("data-find")).toLowerCase().indexOf(asked) >= 0);
      line.hidden = !hit;
      if (hit) shown++;
      var at = -1;
      for (var p = 0; p < panels.length; p++) if (panels[p].el === panel) at = p;
      if (panel && at < 0) { panels.push({ el: panel, any: false }); at = panels.length - 1; }
      if (panel && hit) panels[at].any = true;
    }
    for (var q = 0; q < panels.length; q++) panels[q].el.hidden = !panels[q].any;
    var chips = linesTop.querySelectorAll("[data-lines-show]"), none = linesTop.querySelector("[data-lines-none]");
    for (var c = 0; c < chips.length; c++) {
      var on = chips[c].getAttribute("data-lines-show") === linesShow;
      chips[c].setAttribute("aria-pressed", on ? "true" : "false");
      chips[c].setAttribute("class", on ? "chip chip--on" : "chip");
    }
    if (none) none.hidden = shown > 0;
  }
  function linesAll() {
    if (!linesTop) return;
    var box = linesTop.querySelector("input[type=search]");
    linesShow = "all";
    if (box) box.value = "";
    linesDraw();
  }
  if (linesTop) {
    linesTop.hidden = false;
    linesTop.addEventListener("click", function (ev) {
      var chip = ev.target ? closestOf(ev.target, "[data-lines-show]") : null;
      if (chip) { linesShow = chip.getAttribute("data-lines-show"); linesDraw(); }
    });
    linesTop.addEventListener("input", linesDraw);
    linesDraw();
  }
  // Done closes the line, and the keyboard goes on from there.
  document.addEventListener("click", function (ev) {
    var done = ev.target ? closestOf(ev.target, "[data-setting-done]") : null, line = done ? closestOf(done, "details") : null;
    if (!line) return;
    line.open = false;
    var head = line.querySelector("summary");
    if (head && typeof head.focus === "function") head.focus();
  });
  (function settingsStart() {
    var forms = typeof document.querySelectorAll === "function" ? document.querySelectorAll("form[data-setting-form]") : [];
    for (var f = 0; f < forms.length; f++) {
      var done = inForm(forms[f], "[data-setting-done]");
      for (var d = 0; d < done.length; d++) done[d].hidden = false;
      settingRefresh(forms[f]);
    }
  })();
  // A group's own link says what a press on its line does: Change to open it, Close to close it.
  document.addEventListener("toggle", function (ev) {
    var part = ev.target;
    var link = part && typeof part.querySelector === "function" && typeof part.matches === "function" && part.matches("details[data-entry-part]") ? part.querySelector("[data-entry-toggle]") : null;
    if (link) link.textContent = link.getAttribute(part.open ? "data-open" : "data-closed");
  }, true);
  // Whether an element stands in no choice's part (\`data-with\`), or in the part of the choice that is picked.
  function withPicked(el, els) {
    var of = typeof el.closest === "function" ? el.closest("[data-with]") : null;
    if (!of) return true;
    for (var r = 0; r < els.length; r++) if (els[r].type === "radio" && els[r].checked && els[r].value === of.getAttribute("data-with")) return true;
    return false;
  }
  // Issue #1359 row 6: a part that one choice draws (\`data-shown-with\`, a watch's way of being read, an investigation's fields)
  // shows while that choice is picked, as its boxes are sent only then.
  function shownWith(form) {
    var parts = typeof form.querySelectorAll === "function" ? form.querySelectorAll("[data-shown-with]") : [];
    for (var i = 0; i < parts.length; i++) parts[i].hidden = !withPicked(parts[i], form.elements);
  }
  document.addEventListener("change", function (ev) {
    var el = ev.target;
    if (el && el.type === "radio" && el.form) shownWith(el.form);
  });
  document.addEventListener("reset", function (ev) {
    var form = ev.target;
    if (form && typeof form.querySelectorAll === "function" && form.querySelector("[data-shown-with]")) later(function () { shownWith(form); }, 0);
  });
  // Issue #1605: a row of an ordered list goes one up. The list is sent as its ticked rows stand (\`data-in-list\`), so nothing else keeps the order.
  document.addEventListener("click", function (ev) {
    var button = closestOf(ev.target, "[data-order-move]");
    var row = button ? closestOf(button, "li") : null, list = row && row.parentElement;
    if (!list || !row.previousElementSibling) return;
    list.insertBefore(row, row.previousElementSibling);
    for (var i = 0; i < list.children.length; i++) list.children[i].firstElementChild.textContent = String(i + 1);
    (row.previousElementSibling ? button : row.querySelector("input")).focus();
  });
  // Issue #1475: the photo of a To do's report. The file goes to the server on its own, smaller where it is large, and the report's form
  // carries the digest the server answered with: a file that is refused leaves nothing in the form, and nothing on the server.
  var PHOTO = ${JSON.stringify({ side: TODO_PHOTO_MAX_SIDE, bytes: TODO_PHOTO_MAX_BYTES, large: TODO_PHOTO_REFUSALS["photo-too-large"], between: "The photo could not be sent: something in front of this console refuses a request of this size. It has to let 3 MB through.", path: "/api/todo-photo" })};
  var photoTurn = 0;
  function photoPart(el, name) { return el.querySelector("[data-photo-" + name + "]"); }
  function photoSays(box, words) { var said = photoPart(box, "said"); if (said) said.textContent = words; }
  function photoSend(form, off) { var b = form ? form.querySelector("button[type=submit]") : null; if (b) b.disabled = off; }
  function photoOff(box) {
    box.querySelector('input[name="photo"]').value = "";
    photoPart(box, "file").value = "";
    photoPart(box, "got").hidden = true;
    var img = photoPart(box, "got").querySelector("img");
    if (img) img.removeAttribute("src");
  }
  // The picture as it is sent: drawn again at most PHOTO.side on its long side, as a JPEG. One this browser cannot draw goes as it is,
  // and the server says what it is.
  // At most \`most\` bytes, where the place it goes to takes less than a To do's report does, and \`side\` where it is to be smaller.
  function photoSmaller(file, most, side) {
    if (typeof createImageBitmap !== "function") return Promise.resolve(file);
    return createImageBitmap(file, { imageOrientation: "from-image" }).then(function (map) {
      var scale = Math.min(1, (side || PHOTO.side) / Math.max(map.width, map.height));
      // A picture of a screen is mostly words: a task's that is small enough goes as it is, and stays as sharp.
      if (side && scale === 1 && file.size <= PHOTO.bytes && /^image\\/(?:png|jpeg|webp)$/.test(file.type)) {
        if (typeof map.close === "function") map.close();
        return file;
      }
      var canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(map.width * scale));
      canvas.height = Math.max(1, Math.round(map.height * scale));
      var pen = canvas.getContext("2d");
      // A JPEG has no see-through parts: without this they turn black.
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(map, 0, 0, canvas.width, canvas.height);
      if (typeof map.close === "function") map.close();
      var at = function (quality) { return new Promise(function (done) { canvas.toBlob(done, "image/jpeg", quality); }); };
      return at(0.85).then(function (blob) { return blob && blob.size > (most || PHOTO.bytes) ? at(0.6) : blob; });
    }).then(function (blob) { return blob || file; }, function () { return file; });
  }
  function photoText(blob) {
    return new Promise(function (done, failed) {
      var reader = new FileReader();
      reader.onload = function () { var text = String(reader.result); done(text.slice(text.indexOf(",") + 1)); };
      reader.onerror = failed;
      reader.readAsDataURL(blob);
    });
  }
  document.addEventListener("change", function (ev) {
    var pick = ev.target;
    var box = pick && typeof pick.hasAttribute === "function" && pick.hasAttribute("data-photo-file") ? pick.closest("[data-photo]") : null;
    var file = box && pick.files ? pick.files[0] : null;
    if (!file) return;
    var turn = String(++photoTurn);
    box.setAttribute("data-photo-turn", turn);
    box.querySelector('input[name="photo"]').value = "";
    photoPart(box, "got").hidden = true;
    photoSays(box, "Adding the photo…");
    photoSend(pick.form, true);
    var mine = function () { return box.getAttribute("data-photo-turn") === turn; };
    var no = function (words) { if (!mine()) return; photoOff(box); photoSays(box, words); photoSend(pick.form, false); };
    photoSmaller(file).then(function (blob) {
      if (blob.size > PHOTO.bytes) { no(PHOTO.large); return null; }
      return photoText(blob).then(function (data) {
        return post(PHOTO.path, { questionId: box.getAttribute("data-photo"), generation: Number(box.getAttribute("data-generation")), data: data }, true);
      }).then(function (r) {
        if (!mine() || signedOut(r)) return;
        var kept = r.ok && r.body ? r.body.photo : null;
        if (!kept || !/^[a-f0-9]{64}$/.test(String(kept.digest))) { no(r.status !== 413 ? errorOf(r) : r.body && typeof r.body.error === "string" ? PHOTO.large : PHOTO.between); return; }
        box.querySelector('input[name="photo"]').value = kept.digest;
        var got = photoPart(box, "got"), img = got.querySelector("img");
        if (img) img.src = PHOTO.path + "?id=" + box.getAttribute("data-photo") + "&digest=" + kept.digest;
        got.hidden = false;
        photoSays(box, "Added, " + Math.max(1, Math.round(kept.size / 1024)) + " KB. It goes with your report, and is gone after an hour without one.");
        photoSend(pick.form, false);
      });
    }).catch(function () { no("The photo could not be sent. Add it again."); });
  });
  document.addEventListener("click", function (ev) {
    var off = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-photo-off]") : null;
    var box = off ? off.closest("[data-photo]") : null;
    if (!box) return;
    box.setAttribute("data-photo-turn", String(++photoTurn));
    photoOff(box);
    photoSays(box, "Your report goes without a photo.");
    photoSend(photoPart(box, "file").form, false);
    photoPart(box, "file").focus();
  });
  // Issue #1697: the pictures of a task being written (\`data-pics\`): pasted, dropped or picked, each sent on its own and kept by the id the server
  // answered with, with the line the person writes under it. The form sends what stands in the part as it is read then (\`data-type="own-pics"\`), and the
  // ids are kept in this tab beside the words, so they go along to a draft and to another project. A file that is refused leaves nothing.
  var PICS = ${JSON.stringify({ path: TASK_PICTURE_PATH, side: TASK_PICTURE_DRAWN_SIDE, most: TASK_PICTURES_MAX, large: TASK_PICTURE_REFUSALS["photo-too-large"], between: "The picture could not be sent: something in front of this console refuses a request of this size. It has to let 3 MB through.", full: `${TASK_PICTURES_MAX} pictures at most: the rest were not added.`, none: "Only a picture goes here: JPEG, PNG or WebP.", lost: "The picture could not be sent. Add it again.", kept: "Added. It is kept for an hour, and then with the task." })};
  function picsOf(el) { return el && typeof el.querySelector === "function" ? el.querySelector("[data-pics]") : null; }
  function picsRows(box) { return box ? Array.prototype.slice.call(box.querySelectorAll("li[data-pic]")) : []; }
  // The pictures on their way, each with the part it is for. A goal's task may move or go meanwhile: then the part is another, or none.
  var picsWay = [];
  function picsBusy(box) { return picsWay.filter(function (way) { return way.box === box; }).length; }
  function picsAdding(n) { return n === 0 ? "" : n === 1 ? "Adding the picture\u2026" : "Adding " + n + " pictures\u2026"; }
  function picsRead(box) {
    return picsRows(box).map(function (li) {
      var says = li.querySelector(".nt-say").value.trim(), one = { id: li.getAttribute("data-pic") };
      if (says !== "") one.says = says;
      return one;
    });
  }
  function picsPart(box, name) { return box.querySelector("[data-pics-" + name + "]"); }
  function picsSay(box, words) { picsPart(box, "said").textContent = words; }
  function picsDraw(box) {
    var n = picsRows(box).length;
    box.querySelector(".nt-add").hidden = n + picsBusy(box) >= PICS.most;
    picsPart(box, "who").hidden = n === 0;
    newTaskPics();
  }
  function picsPut(box, one) {
    var row = picsPart(box, "one").content.cloneNode(true).querySelector("li");
    row.setAttribute("data-pic", one.id);
    row.querySelector("a").href = PICS.path + "?id=" + one.id;
    row.querySelector("img").src = PICS.path + "?id=" + one.id;
    row.querySelector(".nt-say").value = one.says || "";
    box.querySelector("ul").insertBefore(row, box.querySelector(".nt-add"));
    return row;
  }
  // What was kept, checked again as it is read: an id the server gave, and words.
  function picsKept(list) {
    return (Array.isArray(list) ? list : []).filter(function (one) { return one && /^task-[a-f0-9]{32}$/.test(String(one.id)); }).slice(0, PICS.most).map(function (one) { return typeof one.says === "string" ? { id: one.id, says: one.says } : { id: one.id }; });
  }
  function picsSet(box, list) {
    if (!box) return;
    picsRows(box).forEach(function (li) { li.remove(); });
    picsKept(list).forEach(function (one) { picsPut(box, one); });
    picsSay(box, picsAdding(picsBusy(box)));
    picsDraw(box);
  }
  // A picture came or went: its form keeps what stands in it, as it does when a word changes.
  function picsMoved(box) {
    picsDraw(box);
    if (newTaskForm && newTaskForm.contains(box)) newTaskChanged();
    if (newTaskForm && newTaskForm.contains(box)) newTaskKeep(newTaskAll(), newTaskDraftKept());
    if (goalForm && goalForm.contains(box)) goalKeep();
  }
  function picsSend(file) {
    return photoSmaller(file, null, PICS.side).then(function (blob) {
      if (blob.size > PHOTO.bytes) return { why: PICS.large };
      return photoText(blob).then(function (data) { return post(PICS.path, { data: data }, true); }).then(function (r) {
        if (signedOut(r)) return { out: true };
        var kept = r.ok && r.body ? r.body.picture : null;
        if (kept && /^task-[a-f0-9]{32}$/.test(String(kept.id))) return { id: kept.id };
        return { why: r.status === 413 && !(r.body && typeof r.body.error === "string") ? PICS.between : errorOf(r) };
      });
    }).catch(function () { return { why: PICS.lost }; });
  }
  function picsAdd(box, files) {
    var room = PICS.most - picsRows(box).length - picsBusy(box);
    var pictures = Array.prototype.filter.call(files, function (file) { return !file.type || /^image\\//.test(file.type); });
    if (pictures.length === 0) { picsSay(box, PICS.none); return; }
    var take = pictures.slice(0, Math.max(0, room)), why = pictures.length > take.length ? PICS.full : "", last = null;
    if (take.length === 0) { picsSay(box, why); return; }
    var ways = take.map(function (file) { return { box: box, file: file }; });
    picsWay = picsWay.concat(ways);
    picsDraw(box);
    picsSay(box, picsAdding(take.length));
    // One after the other, so they stand as they were given.
    ways.reduce(function (before, way) {
      return before.then(function () { return way.box ? picsSend(way.file) : {}; }).then(function (got) {
        picsWay = picsWay.filter(function (one) { return one !== way; });
        if (!way.box) return;
        if (got.id) last = picsPut(way.box, got);
        else if (got.why) why = got.why;
        picsMoved(way.box);
      });
    }, Promise.resolve()).then(function () {
      var now = ways[ways.length - 1].box, on = document.activeElement;
      if (!now) return;
      picsSay(now, why || (last ? PICS.kept : ""));
      // To the line under it, but never away from a line the person is writing in.
      if (last && now.contains(last) && now.contains(on) && !on.classList.contains("nt-say")) last.querySelector(".nt-say").focus();
    });
  }
  // Issue #1895: what a person gives a task (\`data-give\`). Each file goes to the server on its own, in pieces as they are, and the form holds the ids
  // the server answered with. A piece that did not arrive is sent again, which the server takes as the same one.
  var GIVE = ${JSON.stringify({ path: GIVEN_PATH, piece: GIVEN_PIECE_PATH, drop: GIVEN_DROP_PATH, files: GIVEN_FILES_MAX, one: GIVEN_FILE_MAX_BYTES, all: GIVEN_THING_MAX_BYTES, text: GIVEN_TEXT_MAX, large: GIVEN_REFUSALS.size, empty: GIVEN_REFUSALS.empty, many: GIVEN_REFUSALS.many, together: GIVEN_REFUSALS.together, lost: "The file could not be sent. Add it again.", slow: "The machine that keeps files did not say that it has this one. Add it again.", long: "Your text is long, so it goes along as a file. The preview says what is left out of it." })};
  function givePart(form, name) { return form.querySelector("[data-give-" + name + "]"); }
  function giveRows(form) { return Array.prototype.slice.call(form.querySelectorAll("li[data-given]")); }
  function giveSay(form, words) { givePart(form, "said").textContent = words; }
  function giveSize(bytes) { return bytes >= 1048576 ? (bytes / 1048576).toFixed(1).replace(/\\.0$/, "") + " MB" : Math.max(1, Math.round(bytes / 1024)) + " KB"; }
  function giveDraw(form) {
    var rows = giveRows(form), busy = Number(form.getAttribute("data-give-busy") || 0);
    givePart(form, "ids").value = rows.map(function (li) { return li.getAttribute("data-given"); }).join(" ");
    form.querySelector(".nt-add").hidden = rows.length + busy >= GIVE.files;
    Array.prototype.forEach.call(form.querySelectorAll("button[type=submit]"), function (b) { b.disabled = busy > 0; });
  }
  function givePause(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }
  function giveJson(res) { return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, status: res.status, body: body }; }); }
  function givePiece(id, n, blob, tries) {
    var headers = { "content-type": "application/octet-stream" };
    if (pagePerson !== null) headers[PERSON_HEADER] = pagePerson;
    var path = GIVE.piece + "?id=" + id + "&n=" + n;
    return fetch(path, { method: "POST", credentials: "same-origin", headers: headers, body: blob }).then(giveJson, function () { return { ok: false, status: 0, body: {} }; }).then(function (r) {
      // Too much is on its way at once, or the line broke: the same piece again, for two minutes at most.
      if ((r.status === 429 || r.status === 0 || r.status === 503) && tries < 240) return givePause(500).then(function () { return givePiece(id, n, blob, r.status === 429 ? tries + 1 : tries + 40); });
      return r;
    });
  }
  function giveSettled(id, until) {
    var path = GIVE.path + "?id=" + id;
    return fetch(path, { credentials: "same-origin" }).then(giveJson, function () { return { ok: false, status: 0, body: {} }; }).then(function (r) {
      if (r.ok && r.body.state !== "sending") return r;
      if (r.status !== 0 && r.status !== 503 && !r.ok) return r;
      return Date.now() > until ? { ok: false, status: 0, body: { error: GIVE.slow } } : givePause(300).then(function () { return giveSettled(id, until); });
    });
  }
  function giveOne(form, file) {
    var picture = /^image\\/(?:png|jpeg|webp)$/.test(file.type);
    return (picture ? photoSmaller(file, null, PICS.side) : Promise.resolve(file)).then(function (blob) {
      // A picture that was drawn again is a JPEG, whatever its name said.
      var name = blob === file ? file.name : String(file.name || "picture").replace(/\\.[A-Za-z0-9]{1,5}$/, "") + ".jpg";
      if (blob.size === 0) return { why: GIVE.empty };
      if (blob.size > GIVE.one) return { why: GIVE.large };
      var sum = giveRows(form).reduce(function (all, li) { return all + Number(li.getAttribute("data-size")); }, 0);
      if (sum + blob.size > GIVE.all) return { why: GIVE.together };
      return post(GIVE.path, file.givePaste ? { name: name, size: blob.size, paste: file.givePaste } : { name: name || "file", size: blob.size }, true).then(function (r) {
        if (signedOut(r)) return { out: true };
        var id = r.ok && r.body && r.body.file ? r.body.file.id : null, size = r.body ? r.body.piece : 0;
        if (!/^[a-f0-9]{32}$/.test(String(id)) || !(size > 0)) return { why: errorOf(r) };
        var send = Promise.resolve({ ok: true });
        for (var i = 0; i < r.body.file.pieces; i++) (function (n) {
          send = send.then(function (last) { return last.ok ? givePiece(id, n, blob.slice(n * size, (n + 1) * size), 0) : last; });
        })(i);
        return send.then(function (last) {
          if (!last.ok && !(last.body && last.body.settled)) return { why: last.status === 0 ? GIVE.lost : errorOf(last) };
          return giveSettled(id, Date.now() + 120000).then(function (got) {
            return got.ok && got.body.state === "kept" ? { id: id, name: got.body.shown, size: got.body.size, picture: got.body.picture } : { why: got.body.error || GIVE.lost };
          });
        });
      });
    }).catch(function () { return { why: GIVE.lost }; });
  }
  function givePut(form, got, file) {
    var row = givePart(form, "one").content.cloneNode(true).querySelector("li");
    row.setAttribute("data-given", got.id);
    row.setAttribute("data-size", got.size);
    if (file.givePaste) row.givePasted = file;
    row.querySelector("small").textContent = got.name + ", " + giveSize(got.size);
    row.querySelector(".nt-x").setAttribute("aria-label", "Take " + got.name + " away");
    if (typeof got.picture === "string" && got.picture.indexOf("/api/artifact?given=") === 0) {
      var img = document.createElement("img");
      img.alt = got.name;
      img.src = got.picture;
      row.querySelector(".gv-f").replaceWith(img);
    }
    form.querySelector(".nt-pics").insertBefore(row, form.querySelector(".nt-add"));
  }
  function giveOff(form, row) {
    post(GIVE.drop, { id: row.getAttribute("data-given") }, true).catch(function () { /* it goes within the hour */ });
    row.remove();
    giveDraw(form);
  }
  function giveAdd(form, files, said) {
    if (form.getAttribute("data-give") === "words") return;
    var busy = Number(form.getAttribute("data-give-busy") || 0), room = GIVE.files - giveRows(form).length - busy;
    var take = Array.prototype.slice.call(files, 0, Math.max(0, room)), why = files.length > take.length ? GIVE.many : "";
    if (take.length === 0) { giveSay(form, why); return; }
    var left = take.length;
    var count = function (by) { form.setAttribute("data-give-busy", String(Number(form.getAttribute("data-give-busy") || 0) + by)); giveDraw(form); };
    var now = function () { giveSay(form, left === 1 ? "Adding the file\u2026" : "Adding " + left + " files\u2026"); };
    count(left);
    now();
    take.reduce(function (before, file) {
      return before.then(function () { return giveOne(form, file); }).then(function (got) {
        left -= 1;
        if (got.id) givePut(form, got, file);
        else if (got.why) why = (file.name ? file.name + ": " : "") + got.why;
        count(-1);
        if (left > 0) now();
      });
    }, Promise.resolve()).then(function () { giveSay(form, why || said || "Added. It goes along with what you choose here."); });
  }
  /** The box of this page that takes a file from \`target\`, or null: the one it is in, else the page's one. A field of another form keeps what is pasted in it. */
  function giveAt(target, pasted) {
    var own = closestOf(target, "form[data-give]");
    if (own) return own;
    if (closestOf(target, "form[data-new-task], form[data-goal]") || (pasted && closestOf(target, "input, textarea, select, [contenteditable]"))) return null;
    var all = typeof document.querySelectorAll === "function" ? document.querySelectorAll("form[data-give]") : [];
    return all.length === 1 && all[0].getAttribute("data-give") !== "words" ? all[0] : null;
  }
  function giveOpen(form) {
    for (var fold = closestOf(form, "details"); fold; fold = closestOf(fold.parentElement, "details")) fold.open = true;
    if (typeof form.scrollIntoView === "function") form.scrollIntoView({ block: "nearest" });
  }
  document.addEventListener("click", function (ev) {
    var form = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("form[data-give]") : null;
    if (!form) return;
    if (ev.target.closest("[data-give-add]")) givePart(form, "file").click();
    var off = ev.target.closest("[data-give-off]");
    if (!off) return;
    giveOff(form, off.closest("li"));
    giveSay(form, "Taken away.");
    givePart(form, "add").focus();
  });
  document.addEventListener("change", function (ev) {
    var pick = ev.target;
    if (!pick || typeof pick.hasAttribute !== "function" || !pick.hasAttribute("data-give-file") || !pick.files || pick.files.length === 0) return;
    var files = Array.prototype.slice.call(pick.files);
    pick.value = "";
    giveAdd(pick.form, files);
  });
  document.addEventListener("input", function (ev) {
    var box = ev.target, form = box && box.tagName === "TEXTAREA" && box.name === "text" ? closestOf(box, "form[data-give]") : null;
    if (!form || box.value.length <= GIVE.text || form.getAttribute("data-give") === "words" || typeof File !== "function") return;
    var words = box.value;
    box.value = "";
    givePasted(form, words);
  });
  /** A text that is too long for the box goes as a file, which its machine cleans as the box is: again where the tick for that changes. */
  function givePasted(form, words) {
    var file = new File([words], "text.txt", { type: "text/plain" }), whole = form.elements.whole;
    file.givePaste = whole && whole.checked ? "whole" : "words";
    giveAdd(form, [file], GIVE.long);
  }
  document.addEventListener("change", function (ev) {
    var tick = ev.target, form = tick && tick.name === "whole" ? closestOf(tick, "form[data-give]") : null;
    if (!form) return;
    giveRows(form).filter(function (li) { return li.givePasted; }).forEach(function (li) {
      var old = li.givePasted;
      giveOff(form, li);
      old.text().then(function (words) { givePasted(form, words); });
    });
  });
  document.addEventListener("paste", function (ev) {
    var data = ev.clipboardData, from = ev.target && ev.target.nodeType === 1 ? ev.target : ev.target ? ev.target.parentElement : null;
    if (!from || !data || !data.files || data.files.length === 0 || picsHas(data, "text/plain") || picsAt(from)) return;
    var form = giveAt(from, true);
    if (!form) return;
    ev.preventDefault();
    giveOpen(form);
    giveAdd(form, data.files);
  });
  document.addEventListener("dragover", function (ev) {
    if (ev.defaultPrevented || !picsHas(ev.dataTransfer, "Files") || !ev.target || ev.target.nodeType !== 1 || !giveAt(ev.target)) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = "copy";
  });
  document.addEventListener("drop", function (ev) {
    var form = !ev.defaultPrevented && picsHas(ev.dataTransfer, "Files") && ev.target && ev.target.nodeType === 1 ? giveAt(ev.target) : null;
    if (!form) return;
    ev.preventDefault();
    giveOpen(form);
    giveAdd(form, ev.dataTransfer.files);
  });
  function picsHas(data, kind) { return Boolean(data) && Array.prototype.indexOf.call(data.types || [], kind) >= 0; }
  // Of a goal the part is its task's: the one the paste or the drop is in.
  function picsAt(target) {
    var form = closestOf(target, "form[data-new-task], form[data-goal]");
    if (!form) return null;
    return { form: form, box: form === goalForm ? picsOf(closestOf(target, "li[data-goal-task]")) : picsOf(form) };
  }
  document.addEventListener("click", function (ev) {
    var box = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-pics]") : null;
    if (!box) return;
    if (ev.target.closest("[data-pics-add]")) picsPart(box, "file").click();
    var off = ev.target.closest("[data-pics-off]");
    if (!off) return;
    off.closest("li").remove();
    picsSay(box, "Taken away.");
    picsMoved(box);
    picsPart(box, "add").focus();
  });
  document.addEventListener("change", function (ev) {
    var pick = ev.target;
    if (!pick || typeof pick.hasAttribute !== "function" || !pick.hasAttribute("data-pics-file") || !pick.files || pick.files.length === 0) return;
    // The list goes empty with the field, which is emptied so that the same file can be picked again.
    var files = Array.prototype.slice.call(pick.files);
    pick.value = "";
    picsPart(pick.closest("[data-pics]"), "add").focus();
    picsAdd(pick.closest("[data-pics]"), files);
  });
  // A picture that was copied. Words that carry a picture of themselves, as from a sheet, are pasted as words.
  document.addEventListener("paste", function (ev) {
    var data = ev.clipboardData, at = data && data.files && data.files.length > 0 && !picsHas(data, "text/plain") && ev.target ? picsAt(ev.target.nodeType === 1 ? ev.target : ev.target.parentElement) : null;
    if (!at || !at.box) return;
    ev.preventDefault();
    picsAdd(at.box, data.files);
  });
  // A file dropped beside the part would take the page to it, and the words with it: the whole form takes it.
  var picsOver = null;
  function picsLight(box) {
    if (picsOver === box) return;
    if (picsOver) picsOver.classList.remove("nt-over");
    picsOver = box;
    if (box) box.classList.add("nt-over");
  }
  document.addEventListener("dragover", function (ev) {
    var at = picsHas(ev.dataTransfer, "Files") && ev.target && ev.target.nodeType === 1 ? picsAt(ev.target) : null;
    picsLight(at ? at.box : null);
    if (!at) return;
    ev.preventDefault();
    ev.dataTransfer.dropEffect = at.box ? "copy" : "none";
  });
  document.addEventListener("dragleave", function (ev) { if (!ev.relatedTarget) picsLight(null); });
  document.addEventListener("drop", function (ev) {
    var at = picsHas(ev.dataTransfer, "Files") && ev.target && ev.target.nodeType === 1 ? picsAt(ev.target) : null;
    picsLight(null);
    if (!at) return;
    ev.preventDefault();
    if (!at.box) return;
    var fold = closestOf(at.box, "details.gtk-d");
    if (fold) fold.open = true;
    picsAdd(at.box, ev.dataTransfer.files);
  });
  // One that does not come says so where it would stand: it was not kept any more, or was not to be read just now.
  function pictureGone(img) {
    var at = img.closest("a"), said = document.createElement("span"), path = img.getAttribute("src") || img.src;
    said.className = "nt-gone";
    said.textContent = "Not shown";
    fetch(path, { credentials: "same-origin" }).then(function (res) { if (res.status === 404) said.textContent = "Not kept any more"; }, function () {});
    if (at) at.removeAttribute("href");
    var box = img.closest("[data-pics]");
    img.replaceWith(said);
    if (box) picsSay(box, "A picture is not shown: it may not be kept any more. Take it away and add it again.");
  }
  document.addEventListener("error", function (ev) {
    var img = ev.target;
    if (img && img.tagName === "IMG" && (img.hasAttribute("data-task-picture") || closestOf(img, "li[data-pic]"))) pictureGone(img);
  }, true);
  // \`opener\` is the button that was pressed: of a form's named buttons only that one says anything (New task's Only open
  // the issue beside Create task), where every one of them stands in the form's elements.
  function bodyOf(form, opener) {
    if (typeof form.getAttribute === "function" && form.getAttribute("data-structured") === "trigger-gets") return getsBody(form);
    var out = {};
    var els = form.elements;
    for (var i = 0; i < els.length; i++) {
      var el = els[i];
      if (!el.name || el.disabled || (typeof el.closest === "function" && el.closest("fieldset[disabled]"))) continue;
      if (el.type === "submit" && opener && el !== opener) continue;
      // Issue #1710: of a form with two ends, what only one of them sends (\`data-for-op\`) goes with that button alone.
      if (el.getAttribute("data-for-op") !== null && (!opener || el.getAttribute("data-for-op") !== opener.value)) continue;
      // Issue #1359 row 6: a chip of a list (\`data-in-list\`) is sent in one list of the ticked chips' values, empty where none is
      // ticked, so a list emptied is said; a list of a choice not picked (\`data-with\`) is not sent at all.
      if (el.type === "checkbox" && el.getAttribute("data-in-list")) {
        if (!withPicked(el, els)) continue;
        var listKey = el.getAttribute("data-in-list");
        if (!Object.prototype.hasOwnProperty.call(out, listKey)) out[listKey] = [];
        if (el.checked) out[listKey].push(el.value);
        continue;
      }
      // Issue #1456: a tick that sends a word of its own (\`data-sends\`), as No limit beside a number sends "none" over it.
      // Issue #1474: of a part one choice draws, a tick is sent while that choice is picked, as its other boxes are.
      if (el.type === "checkbox") { if (el.checked && withPicked(el, els)) out[el.name] = el.getAttribute("data-sends") || true; continue; }
      // A request's rows (issue #1357): the picked one is sent under its own key, and a row's words only while it is picked.
      // Of a part one choice draws (\`data-with\`) that is not picked, a radio is sent no more than a box is (issue #1316).
      if (el.type === "radio") { if (el.checked && el.getAttribute("data-key") && withPicked(el, els)) out[el.getAttribute("data-key")] = el.getAttribute("data-posts") || el.value; continue; }
      var of = typeof el.closest === "function" ? el.closest("[data-with]") : null, on = !of;
      for (var r = 0; of && r < els.length; r++) if (els[r].type === "radio" && els[r].checked && els[r].value === of.getAttribute("data-with")) on = true;
      if (!on) continue;
      // What pi drafts from is the words in New task's box as it is asked, which stand in another form (issue #1358).
      var t = el.getAttribute("data-type");
      // The pictures of the task, or those of New task's for a draft of it, as they stand there (issue #1697).
      if (t === "own-pics" || t === "nt-pics") {
        var pics = t === "own-pics" ? closestOf(el, "[data-pics]") : picsOf(newTaskForm);
        if (picsBusy(pics) > 0) throw new Error("A picture is still being added: try again in a moment");
        if (picsRows(pics).length > 0) out[el.name] = picsRead(pics);
        continue;
      }
      // The open tasks the form shows as nearly the same, and a word of the task for one of them that is added to (issue #1698).
      if (t === "nt-same") { if (newTaskSameOpen.length > 0) out[el.name] = newTaskSameOpen; continue; }
      if (t === "goal-same") { if (goalSameOpen.length > 0) out[el.name] = goalSameOpen; continue; }
      // What a task of a goal goes to, or came back from, as its row holds it.
      if (t === "goal-use" || t === "goal-back") { var its = goalRead(Number(/[1-8]$/.exec(el.name)[0])); if (t === "goal-use" ? its.use !== "" : its.back !== null) out[el.name] = t === "goal-use" ? its.use : its.back; continue; }
      if (t === "nt-back") { if (newTaskBack && newTaskBack.used) out[el.name] = newTaskBack.one; continue; }
      if (t === "nt-field") {
        var from = newTaskForm ? newTaskField(el.name) : null;
        if (from && from.value.trim() !== "") out[el.name] = from.value;
        continue;
      }
      // And the goal and its day, for a draft of its tasks (issue #1707).
      var v = t === "nt-words" && newTaskWords ? newTaskWords.value : (t === "goal-words" || t === "goal-by") && goalForm ? goalNamed(goalForm, t === "goal-by" ? "by" : "goal").value : el.value;
      // Issue #1470: a note that stands already is sent empty where a person emptied it; left out, it would stay.
      if (v === "" && el.getAttribute("data-sends-empty") === null) continue;
      // Issue #1456: a turn limit is a number, or the word for none.
      if (t === "turns" && v.trim() === "none") { out[el.name] = "none"; continue; }
      if (t === "int" || t === "turns") {
        var n = Number(v);
        if (!isFinite(n)) throw new Error((el.getAttribute("data-says") || el.name) + " must be a number");
        out[el.name] = n;
      } else if (t === "json") {
        try { out[el.name] = JSON.parse(v); } catch (e) { throw new Error(el.name + " is not valid JSON"); }
      } else if (t === "list") {
        out[el.name] = v.split(/[\\s,]+/).filter(function (w) { return w !== ""; });
      } else {
        out[el.name] = v;
      }
    }
    var structured = typeof form.getAttribute === "function" ? form.getAttribute("data-structured") : null;
    // Issue #1683: a pool's rows as its models and their weights, and each limit that was filled in. A weight of 1 is what no weight means.
    if (structured === "pool") {
      var drawn = poolRowsOf(form);
      if (drawn.length > 0) {
        out.candidates = [];
        for (var pr = 0; pr < drawn.length; pr++) {
          if (drawn[pr].none) throw new Error("Give " + drawn[pr].ref + " a share, or take it out of the pool");
          if (drawn[pr].weight === null) throw new Error("Weights must be whole numbers from 1 to ${MAX_MODEL_WEIGHT}");
          if (out.candidates.indexOf(drawn[pr].ref) !== -1) throw new Error("A model stands in a pool once: " + drawn[pr].ref);
          out.candidates.push(drawn[pr].ref);
          if (drawn[pr].agents !== null) { if (!out.agents) out.agents = {}; out.agents[drawn[pr].ref] = drawn[pr].agents; }
          else if (drawn[pr].weight !== 1) { if (!out.weights) out.weights = {}; out.weights[drawn[pr].ref] = drawn[pr].weight; }
        }
      }
      // A limit is sent where it is not what the page drew: a number, "none" for No limit, null for a box that was emptied.
      var caps = form.querySelectorAll("[data-pool-limit]");
      for (var pl = 0; pl < caps.length; pl++) {
        var whose = caps[pl].getAttribute("data-pool-limit"), none = form.querySelector('[data-pool-limit-none="' + whose + '"]');
        var had = none !== null && none.hasAttribute("checked") ? "none" : caps[pl].getAttribute("value") || "";
        var cap = none !== null && none.checked ? "none" : caps[pl].value.replace("$", "").trim();
        if (cap !== had) { if (!out.limits) out.limits = {}; out.limits[whose] = cap === "" ? null : cap; }
      }
      return out;
    }
    if (structured === "priorities" || structured === "envelope") {
      var weights = Object.create(null);
      var floors = Object.create(null);
      for (var key in out) {
        if (!Object.prototype.hasOwnProperty.call(out, key)) continue;
        if (key.indexOf("weight:") === 0 || key.indexOf("floor:") === 0) {
          var id = key.slice(key.indexOf(":") + 1);
          if (!/^(?:_other|[a-z0-9][a-z0-9-]{0,31})$/.test(id)) throw new Error("Invalid envelope project");
          var value = Number(out[key]);
          if (!isFinite(value) || value < 0 || (key.indexOf("weight:") === 0 && (Math.floor(value) !== value || value > 1000))) throw new Error("Weights must be whole numbers from 0 to 1000; floors must be nonnegative numbers");
          (key.indexOf("weight:") === 0 ? weights : floors)[id] = value;
          delete out[key];
        }
      }
      if (structured === "priorities") {
        var projects = [];
        for (var id in weights) projects.push({ id: id, weight: weights[id] });
        return { projects: projects, validDays: Number(out.validDays) };
      }
      out.floorsUsd = floors;
      out.defaultWeights = weights;
      out.enabled = out.enabled === true;
      for (var key of ["totalUsd", "maxStepPct", "minIntervalHours", "maxPlanDays"]) {
        out[key] = Number(out[key]);
        if (!isFinite(out[key]) || out[key] < 0) throw new Error(key + " must be a nonnegative number");
      }
      if (!Array.isArray(out.writers)) out.writers = [];
      return { envelope: out };
    }
    if (structured === "starter") {
      // Issue #1193: one starter's apply, its parts left out (leave:<key>) and its optional parts added (include:<key>).
      // Issue #1359: the card's Parts, a box per part ticked where it is applied (part:<key>), beside the list of each kind
      // (parts): a required part not ticked is left out, an optional one ticked is added.
      var one = { name: out.name };
      var leave = [];
      var include = [];
      var ticked = {};
      for (var k in out) {
        if (!Object.prototype.hasOwnProperty.call(out, k)) continue;
        if (k.indexOf("leave:") === 0) leave.push(k.slice(6));
        else if (k.indexOf("include:") === 0) include.push(k.slice(8));
        else if (k.indexOf("part:") === 0) ticked[k.slice(5)] = true;
      }
      var kinds = out.parts && typeof out.parts === "object" ? out.parts : null;
      if (kinds) {
        (Array.isArray(kinds.required) ? kinds.required : []).forEach(function (p) { if (!ticked[p]) leave.push(p); });
        (Array.isArray(kinds.optional) ? kinds.optional : []).forEach(function (p) { if (ticked[p]) include.push(p); });
      }
      if (leave.length > 0) one.leaveOut = leave;
      if (include.length > 0) one.include = include;
      if (out.capUsd !== undefined) one.capUsd = out.capUsd;
      var body = { starters: [one] };
      for (var f of ["source", "forge", "repo", "folder"]) if (out[f] !== undefined) body[f] = out[f];
      // Issue #1792: the forge is of the repository, so without one it says nothing.
      if (!body.repo) { delete body.repo; delete body.forge; }
      return body;
    }
    if (structured === "starters") {
      // Issue #1365: the first run's choices, a box per starter (starter:<name>), the parts each leaves out and one day cap.
      var leaves = out.leave && typeof out.leave === "object" ? out.leave : {};
      var picked = [];
      for (var s in out) {
        if (!Object.prototype.hasOwnProperty.call(out, s) || s.indexOf("starter:") !== 0) continue;
        var pick = { name: s.slice(8), capUsd: out.capUsd };
        if (own(leaves, pick.name)) pick.leaveOut = leaves[pick.name];
        picked.push(pick);
      }
      var firstBody = { starters: picked };
      for (var w of ["forge", "repo", "folder"]) if (out[w] !== undefined) firstBody[w] = out[w];
      return firstBody;
    }
    if (structured === "starter-upgrade") {
      // Issue #1324: an applied starter's upgrade: the files whose edit to replace (replace:<path>) and the parts it offers to add
      // (include:<key>), each ticked; or every one at once (replaceAll, includeAll) for an outside one, whose files are read only
      // at the preview; and the source a person typed for it.
      var up = { name: out.name };
      var replace = [];
      var adds = [];
      for (var u in out) {
        if (!Object.prototype.hasOwnProperty.call(out, u)) continue;
        if (u.indexOf("replace:") === 0) replace.push(u.slice(8));
        else if (u.indexOf("include:") === 0) adds.push(u.slice(8));
      }
      if (out.replaceAll === true) up.replace = true; else if (replace.length > 0) up.replace = replace;
      if (out.includeAll === true) up.include = true; else if (adds.length > 0) up.include = adds;
      if (out.source !== undefined) up.source = out.source;
      return up;
    }
    // Issue #1566: a set of questions, the answers a person counted (setAnswers, below) as the one list its action takes.
    if (structured === "question-set") { out.answers = setAnswers(form); return out; }
    // Issue #1792: an answer rule's fields put into the whole rule its page drew, so what the form does not ask stays as it is.
    if (structured === "answer-rule") {
      var kept = Object.assign({}, out.rule);
      for (var part in out) if (["id", "rule", "expectedDigest", "sure"].indexOf(part) === -1) kept[part] = typeof out[part] === "string" ? out[part].trim() : out[part];
      kept.maxCostUsd = kept.maxCostUsd.replace(/^\\$/, "");
      // Rounded where no rule has a digit: 53.3 / 100 is 0.5329999999999999, and the rule holds 0.533.
      kept.confidence = Number((Number(String(out.sure).replace("%", "").trim()) / 100).toFixed(6));
      return out.expectedDigest === undefined ? { id: out.id, rule: kept } : { id: out.id, expectedDigest: out.expectedDigest, rule: kept };
    }
    if (structured === "resolver") { delete out.kind; if (form.getAttribute("data-action") === "secret-profile-add") delete out.format; return out; }
    if (structured === "trigger") { if (out.once === false) delete out.once; return { trigger: out }; }
    // Issue #1359: an always-on automation's entry as its form (WorkResidentEditCalm), each moved field whole, an emptied one unset.
    if (structured === "resident-entry") return entryBody(form, out);
    // Issue #1316: one health probe, joined to the machine's others as the one value of PI_HEALTH_PROBES.
    if (structured === "probe") return { host: out.host, key: out.key, value: (out.rest ? out.rest + "," : "") + (out.name || "").trim() + ":" + (out.path || "").trim(), seen: out.seen || "" };
    // Issue #1362: a scoped limit or a pause window as its fields. One emptied in an edit is taken off the row (null); a blank one of a
    // new row is not sent, and an empty scope keeps the one the row has.
    if (structured === "limit" || structured === "window") {
      var row = {}, edits = out.index !== undefined;
      for (var name in out) {
        if (name === "index") continue;
        var box = form.querySelector('[name="' + name + '"]'), typed = box !== null && box.type === "number";
        if (out[name] === "" || (Array.isArray(out[name]) && out[name].length === 0)) { if (edits && name !== "scope" && name !== "from" && name !== "to") row[name] = null; }
        else row[name] = typed ? Number(out[name]) : out[name];
      }
      if (structured === "limit") return edits ? { index: out.index, limit: row } : { limit: row };
      if (edits) row.index = out.index;
      return row;
    }
    // Issue #1310: an automation's own review, its switch and its two boxes as the one value of run.review, or none.
    if (structured === "review") return { index: out.index, pageDigest: out.pageDigest, key: "review", value: out.on === true ? Object.assign({ flow: out.flow }, typeof out.maxCostUsd === "string" && out.maxCostUsd.trim() !== "" ? { maxCostUsd: out.maxCostUsd.trim().replace(/^\\$/, "") } : {}, typeof out.pool === "string" ? { pool: out.pool } : {}) : null };
    return out;
  }
  document.addEventListener("submit", function (ev) {
    var form = ev.target;
    if (!form || !form.matches || !form.matches("form[data-action]")) return;
    ev.preventDefault();
    // Issue #1470: a step's form has no button, and a browser that sends it on Enter all the same has pressed its box.
    if (form.hasAttribute("data-tick")) {
      var step = form.querySelector("input[type=checkbox]");
      if (step && !step.disabled) { step.checked = !step.checked; tickPressed(form, step.checked); }
      return;
    }
    var pressed = submitterOf(form, ev);
    var action = (pressed && typeof pressed.getAttribute === "function" && pressed.getAttribute("data-action-is")) || actionOf(form);
    if (!/^[a-z0-9-]{1,40}$/.test(action) || !slot) return;
    // Issue #1294: a Move menu's button moves at once with an Undo, as a drop does (boardMove, below); so do the board's
    // Add box and each Not on the roadmap button. Making a new item writes on the forge, so it previews as any form.
    // A central list's board (Projects > Lists) moves the same way: list-move, its Move menu and Not on the list's buttons.
    if ((action === "roadmap-move" || action === "roadmap-add" || action === "goal-place" || action === "list-move") && typeof form.closest === "function" && form.closest("[data-board-menu]")) {
      var moveBody;
      try { moveBody = bodyOf(form); } catch (e) { return; }
      boardMove(moveBody, form, action);
      return;
    }
    // The same press again while it is applied, or while the page is read again after it: one change, one answer.
    if (slotQuiet && (slotConfirming || form === slotForm)) return;
    putBack();  // its own button asks what the page drew, also while a choice of its preview was refused (issue #1875)
    preview(form, action, submitText(form, ev), pressed);
  });
  // ---- a set of questions (issue #1566, WorkQuestionsCalm) ----
  // One question at a time, with Check and send as the last step. A question counts once a person pressed Use this answer (or took what pi
  // suggests), which ticks its box (data-set-done): what is picked before that is only shown. Another choice, or other words, on a
  // question that counted takes the tick off, so what is sent is always what somebody pressed for. Nothing here asks the server
  // anything: Send opens the one preview, as every answer's button does.
  var setPlace = Object.create(null);
  function setKey(form) {
    var key = form.getAttribute("data-set"), fields = form.querySelectorAll("input[type=hidden]");
    for (var i = 0; i < fields.length; i++) key += "|" + fields[i].value;
    return key;
  }
  function setQuestions(form) { return Array.prototype.slice.call(form.querySelectorAll("[data-set-q]")); }
  function setBox(q) { return q.querySelector("[data-set-done]"); }
  // What a question is answered with as it stands, or null: a choice, the person's words, or their question for pi.
  function setWay(q) {
    var rows = q.querySelectorAll(".wq-opt input"), on = null;
    for (var i = 0; i < rows.length; i++) if (rows[i].checked) on = rows[i];
    if (!on) return null;
    if (on.value !== "_words") return { way: "choice", value: on.value, said: on.getAttribute("data-label") };
    var words = q.querySelector("textarea").value.trim();
    if (words === "") return null;
    return { way: q.querySelector("[data-set-ask]").checked ? "ask" : "words", value: words, said: words };
  }
  // Their own words are picked and there are none yet: the button that waits for them says so.
  function setBare(q) {
    var rows = q.querySelectorAll(".wq-opt input"), own = rows[rows.length - 1];
    return Boolean(own) && own.value === "_words" && own.checked && q.querySelector("textarea").value.trim() === "";
  }
  function setCounted(form) {
    var qs = setQuestions(form);
    return qs.map(function (q) { return qs.length === 1 || setBox(q).checked ? setWay(q) : null; });
  }
  function setAnswers(form) {
    var qs = setQuestions(form), out = [];
    setCounted(form).forEach(function (got, i) {
      if (!got) return;
      var one = { key: qs[i].getAttribute("data-set-q") };
      one[got.way] = got.value;
      out.push(one);
    });
    if (out.length === 0) throw new Error("Answer a question first");
    return out;
  }
  // A server's words that this script says over, kept beside them so they can stand again.
  function setSay(el, words) {
    if (!el.hasAttribute("data-was")) el.setAttribute("data-was", el.textContent);
    el.textContent = words === null ? el.getAttribute("data-was") : words;
  }
  function setDraw(form) {
    var qs = setQuestions(form), counted = setCounted(form), one = qs.length === 1;
    var last = form.querySelector("[data-set-last]"), steps = form.querySelectorAll("[data-set-step]"), rows = form.querySelectorAll("[data-set-answer]");
    var at = Math.min(setPlace[setKey(form)] || 0, qs.length), n = 0, asks = false, left = 0;
    qs.forEach(function (q, i) {
      var got = counted[i];
      if (got) { n += 1; asks = asks || got.way === "ask"; }
      else if (q.querySelector("[data-set-suggested]")) left += 1;
      if (one) return;
      q.hidden = i !== at;
      // Issue #1719: the button waits for a choice, and on the last question that is open says that checking and sending comes next.
      var use = q.querySelector("[data-set-use]"), others = counted.filter(function (other, k) { return k !== i && !other; }).length;
      use.disabled = setWay(q) === null;
      setSay(use, setBare(q) ? "${SET_WORDS.write}" : others === 0 && !got ? "${SET_WORDS.submit}" : null);
      var said = got === null ? null : got.way === "ask" ? "${SET_WORDS.asks} " + got.said : got.said;
      steps[i].classList.toggle("wq-step--done", got !== null);
      setSay(steps[i].querySelector("[data-set-said]"), said);
      setSay(rows[i], said);
    });
    if (!one) {
      form.classList.add("wq--steps");
      last.hidden = at !== qs.length;
      for (var s = 0; s < steps.length; s++) { if (s === at) steps[s].setAttribute("aria-current", "step"); else steps[s].removeAttribute("aria-current"); }
      setSay(steps[qs.length].querySelector("[data-set-said]"), asks ? "With a question for pi" : n === qs.length ? "All " + n + " answered" : n === 0 ? null : n + " of " + qs.length + " answered");
      var takes = form.querySelectorAll("[data-set-take]");
      for (var t = 0; t < takes.length; t++) { takes[t].hidden = left === 0; if (left > 0) setSay(takes[t], left === 1 ? "${setTakeLabel(1)}" : "${setTakeLabel(2)}".replace("2", String(left))); }
    }
    var label = form.querySelector("[data-set-send-said]");
    setSay(label, asks ? "${SET_WORDS.sendAsk}" : one && setBare(qs[0]) ? "${SET_WORDS.write}" : null);
    closestOf(label, "button").disabled = !asks && n !== qs.length;
  }
  function setGo(form, to) {
    setPlace[setKey(form)] = to;
    setDraw(form);
    var qs = setQuestions(form), section = to < qs.length ? qs[to] : form.querySelector("[data-set-last]"), title = section && section.querySelector(".wq-q");
    if (!title || typeof title.focus !== "function") return;
    // The button that was pressed stands under a question of any length, so the next one can open above the window. The browser's
    // own scroll to what takes the focus is off: it left the heading on the window's very edge, and the questions across the top out of it.
    title.focus({ preventScroll: true });
    var parts = [form.querySelector(".wq-steps"), title];
    for (var i = 0; i < parts.length; i++) if (parts[i] && typeof parts[i].scrollIntoView === "function") parts[i].scrollIntoView({ block: "nearest" });
  }
  // The first question from \`from\` on that does not count yet, round to the start; the last step where every one does.
  function setNext(form, from) {
    var counted = setCounted(form);
    for (var i = 0; i < counted.length; i++) { var k = (from + i) % counted.length; if (!counted[k]) return k; }
    return counted.length;
  }
  function setUse(form, q) {
    if (!setWay(q)) {
      var rows = q.querySelectorAll(".wq-opt input"), own = rows[rows.length - 1];
      (own && own.checked ? q.querySelector("textarea") : rows[0]).focus();
      return;
    }
    setBox(q).checked = true;
    setGo(form, setNext(form, setQuestions(form).indexOf(q)));
  }
  function setInit(root) {
    var forms = typeof root.querySelectorAll === "function" ? root.querySelectorAll("form[data-set]") : [];
    for (var i = 0; i < forms.length; i++) setDraw(forms[i]);
  }
  document.addEventListener("click", function (ev) {
    var el = ev.target, form = el && typeof el.closest === "function" ? el.closest("form[data-set]") : null;
    if (!form) return;
    var step = el.closest("[data-set-step]"), use = el.closest("[data-set-use]"), change = el.closest("[data-set-change]");
    if (step) { ev.preventDefault(); setGo(form, Array.prototype.indexOf.call(form.querySelectorAll("[data-set-step]"), step)); }
    else if (use) setUse(form, use.closest("[data-set-q]"));
    else if (change) setGo(form, Number(change.getAttribute("data-set-change")));
    else if (el.closest("[data-set-take]")) {
      setQuestions(form).forEach(function (q) {
        var row = setBox(q).checked ? null : q.querySelector("[data-set-suggested]");
        if (row) { row.checked = true; setBox(q).checked = true; }
      });
      setGo(form, setNext(form, 0));
    }
  });
  function setMoved(ev) {
    var q = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-set-q]") : null;
    if (!q) return;
    var rows = q.querySelectorAll(".wq-opt input");
    // Words typed are the person's own answer, so they pick it.
    if (ev.target.tagName === "TEXTAREA" && ev.target.value !== "") rows[rows.length - 1].checked = true;
    setBox(q).checked = false;
    setDraw(q.closest("form[data-set]"));
  }
  document.addEventListener("input", setMoved);
  document.addEventListener("change", setMoved);
  // Enter on a choice uses it, where a form would be sent.
  document.addEventListener("keydown", function (ev) {
    var q = ev.key === "Enter" && ev.target && ev.target.type === "radio" && typeof ev.target.closest === "function" ? ev.target.closest("[data-set-q]") : null;
    var form = q ? q.closest("form[data-set]") : null;
    if (!form || setQuestions(form).length === 1) return;
    ev.preventDefault();
    setUse(form, q);
  });
  setInit(document);
  // ---- a To do's steps (issue #1470) ----
  // THE OTHER PRESS THAT NEEDS NO CONFIRM (design/system/README.md): a step ticked or taken back starts, stops and spends nothing, every
  // operator sees it, and the same box takes it back. It asks the same preview and confirms it, where the server's own answer says
  // it applies at once, and then puts the steps as the server draws them in their place, on every part of the page that draws them.
  // The page is not read again, so nothing scrolls, the focus stays on the box and what is typed beside it stays.
  // One at a time, in the order they were pressed: the next may be pressed while the last is on its way, and none is lost. A press
  // on its way is marked (aria-busy) until its answer is in, in a panel that is drawn anew meanwhile too, and leaving the page before
  // that asks first. A box that is not made goes back to what stands, and why is said under the steps: never in the slot, which may
  // hold the preview of a report somebody is reading. Pressing the box again asks again.
  var tickWaits = [];
  var tickNow = null;
  var tickWhy = [];
  function tickDrop() { tickWaits = []; tickNow = null; }
  function tickKey(form) { return formKey(form, "todo-tick", null).fields; }
  function tickPressed(form, done) {
    var body;
    try { body = bodyOf(form); } catch (e) { return; }
    body.done = done;
    // What was said of the presses before it goes, but for one that failed in the same row of presses: each is said until that row is over.
    var key = tickKey(form);
    tickWhy = tickNow === null ? [] : tickWhy.filter(function (w) { return w.key !== key; });
    tickWaits.push({ form: form, done: done, key: key, body: body });
    tickMarks(document);
    tickNext();
  }
  // The box of this press in \`root\` now, or the button that says a step is over (issue #1743): an update may have drawn it anew since.
  function tickBox(t, root) {
    var forms = root.querySelectorAll("form[data-tick]");
    for (var i = 0; i < forms.length; i++) if (tickKey(forms[i]) === t.key) return forms[i].querySelector("input[type=checkbox], button");
    return null;
  }
  function tickParts(t) {
    return /^[a-f0-9]{64}$/.test(String(t.body.questionId)) ? document.querySelectorAll('[data-todo-steps="' + t.body.questionId + '"]') : [];
  }
  // The presses on their way, and why one was not made, as \`root\` shows them.
  function tickMarks(root) {
    var busy = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-todo-steps] [aria-busy]") : [];
    for (var i = 0; i < busy.length; i++) busy[i].removeAttribute("aria-busy");
    var all = (tickNow ? [tickNow] : []).concat(tickWaits);
    for (var w = 0; w < all.length; w++) {
      var parts = tickParts(all[w]);
      for (var p = 0; p < parts.length; p++) {
        var box = tickBox(all[w], parts[p]);
        if (!box) continue;
        box.checked = all[w].done;
        closestOf(box, "li").setAttribute("aria-busy", "true");
        var said = parts[p].querySelector("[data-todo-said]");
        if (said) said.setAttribute("aria-busy", "true");
      }
    }
    var old = typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-todo-why]") : [];
    for (var o = 0; o < old.length; o++) { old[o].textContent = ""; old[o].hidden = true; }
    for (var y = 0; y < tickWhy.length; y++) {
      var mine = tickParts(tickWhy[y]);
      for (var m = 0; m < mine.length; m++) { var why = mine[m].querySelector("[data-todo-why]"); if (why) { why.textContent += (why.textContent ? " " : "") + tickWhy[y].text; why.hidden = false; } }
    }
  }
  function tickDrawn(t, html, before, told) {
    var parts = tickParts(t);
    var said = null;
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      var steps = html[part.hasAttribute("data-todo-full") ? "full" : "row"];
      if (typeof steps !== "string" || steps === "") continue;
      var held = focusIn(part);
      var at = typeof part.contains === "function" && part.contains(document.activeElement) ? closestOf(document.activeElement, "form[data-tick]") : null;
      var key = at ? tickKey(at) : null;
      // The button that says a step is over goes with its press, and the focus with it: the step's own box has it then.
      var over = t.body.over === true && (at !== null || !document.activeElement || document.activeElement === document.body);
      outside(function () {
        part.innerHTML = steps;
        enableAnswererControls(part);
        try { localTimes(part); } catch (e) { /* the times stay UTC */ }
        try { doInit(part); } catch (e) { /* the steps stand as they are drawn */ }
      });
      doPick(part);
      if (held && held.value) doBack(part, held.value);
      var back = key === null ? null : tickBox({ key: key }, part);
      if (!back && over && !said) back = doBoxOf(part, t.body.steps);
      if (back) try { back.focus({ preventScroll: true }); } catch (e) { /* the focus stays on the page */ }
      // An update held since before this was made shows the step as it was; the one this change causes is on its way.
      var panel = closestOf(part, "[data-panel]");
      if (panel && before[panel.id] !== undefined && pending[panel.id] === before[panel.id]) delete pending[panel.id];
      said = part.querySelector("[data-todo-said]");
    }
    tickSay(told + (said ? " " + said.textContent + "." : ""));
    later(release, 0);
  }
  // Said to a screen reader, which sees no box change: a region made before it speaks, emptied first.
  function tickSay(text) {
    var live = document.querySelector("[data-todo-live]");
    var main = document.getElementById("main");
    if (!live && main) {
      live = document.createElement("p");
      live.className = "sr";
      live.setAttribute("role", "status");
      live.setAttribute("data-todo-live", "");
      main.appendChild(live);
    }
    if (!live) return;
    live.textContent = "";
    later(function () { live.textContent = text; }, 60);
  }
  function tickNext() {
    if (tickNow !== null || tickWaits.length === 0) return;
    var t = tickNow = tickWaits.shift();
    var over = function () { tickNow = null; tickMarks(document); tickNext(); };
    var step = "step " + t.body.steps, over_ = t.body.over === true;
    var not = function (why) {
      var parts = tickParts(t);
      for (var i = 0; i < parts.length; i++) { var here = tickBox(t, parts[i]); if (here && here.type === "checkbox") here.checked = here.defaultChecked; else if (here) here.disabled = false; }
      tickWhy.push({ key: t.key, body: t.body, text: why });
      tickSay(why);
      over();
    };
    // The console's own sentence, after what did not happen; a session that ended is told by the page as everywhere else.
    var refused = function (r) {
      var b = r.body || {};
      if (r.status === 401) { tickWaits = []; not(CONFIRM_SIGNED_OUT); probe({ ok: "reload", ended: own(b, "ended") && isReason(b.ended) ? b.ended : null }, false); return; }
      var says = errorOf(r);
      not((over_ ? "That step " + t.body.steps + " is over already was not kept. " : t.done ? "Step " + t.body.steps + " was not ticked. " : "The tick of " + step + " was not taken back. ") + says.charAt(0).toUpperCase() + says.slice(1) + (/[.!?]$/.test(says) ? "" : "."));
    };
    var before = Object.assign(Object.create(null), pending);
    post("/api/act/todo-tick/preview", t.body, true).then(function (r) {
      var b = r.body || {};
      if (!r.ok) return refused(r);
      // Somebody else pressed it meanwhile: the steps as they stand now, which is what was asked for.
      if (b.unchanged === true && b.stepsHtml && typeof b.stepsHtml === "object") { tickDrawn(t, b.stepsHtml, before, t.done ? "It was ticked already." : "It was not ticked any more."); over(); return; }
      if (b.atOnce !== true || b.paid === true || typeof b.ticket !== "string") return not("This console asks for a Confirm before " + step + " is " + (t.done ? "ticked" : "taken back") + ". Reload the page to press it there.");
      // Sent so that it is made although the page is left before its answer is in.
      return post("/api/act/todo-tick/confirm", { ticket: b.ticket }, true, undefined, undefined, true).then(function (c) {
        var html = c.body && c.body.stepsHtml;
        if (!c.ok) return refused(c);
        if (!html || typeof html !== "object") { over(); reloadDone(); return; }
        tickDrawn(t, html, before, over_ ? "Over already." : t.done ? "Ticked." : "Taken back.");
        over();
      }, function () { not("The console did not answer, so " + step + " may or may not have changed. Press it again: it then shows how it stands."); });
    }, function () { not("The console could not be reached, so " + step + " was not " + (t.done ? "ticked" : "taken back") + ". Press it again once it answers."); });
  }
  document.addEventListener("change", function (ev) {
    var form = ev.target && ev.target.type === "checkbox" ? closestOf(ev.target, "form[data-tick]") : null;
    if (form) tickPressed(form, ev.target.checked);
  });
  // ---- what a step holds (issue #1743) ----
  document.addEventListener("click", function (ev) {
    var btn = ev.target ? closestOf(ev.target, "form[data-do-over] button") : null;
    if (btn && !btn.disabled) { btn.disabled = true; tickPressed(btn.form, true); return; }
    // Issue #1872: a To do of one step has no box, so what was ticked of it before is taken back by a button.
    btn = ev.target ? closestOf(ev.target, "form[data-do-back] button") : null;
    if (btn && !btn.disabled) { btn.disabled = true; tickPressed(btn.form, false); }
  });
  // WHAT A PERSON FILLS IN STAYS ON THIS PAGE: it is kept here, by its To do and its name, and goes nowhere but into the commands after it,
  // quoted for a shell. A box has no name a form sends. What a tick or an update draws anew gets it back.
  var doValues = Object.create(null);
  var doAsked = Object.create(null);
  var doOpen = Object.create(null);
  function doPhone() { try { return typeof window.matchMedia === "function" && window.matchMedia(${JSON.stringify(`(max-width: ${PAGE_PHONE_MAX}px)`)}).matches; } catch (e) { return false; } }
  // The box of a step by its number, once the press that named it otherwise is over.
  function doBoxOf(part, step) {
    var forms = part.querySelectorAll("form[data-tick]");
    for (var i = 0; i < forms.length; i++) {
      var n = forms[i].querySelector("input[name=steps]"), box = forms[i].querySelector("input[type=checkbox]");
      if (n && box && n.value === String(step)) return box;
    }
    return null;
  }
  // The box to fill in that a person was in, drawn anew in \`root\`: its words, the focus and where they were in it. False where it is gone.
  function doBack(root, at) {
    var parts = doPartsOf(root);
    for (var i = 0; i < parts.length; i++) {
      if (parts[i].getAttribute("data-todo-steps") !== at.part) continue;
      var fields = parts[i].querySelectorAll("[data-do-value]");
      for (var f = 0; f < fields.length; f++) {
        if (fields[f].getAttribute("data-do-value") !== at.name) continue;
        var fold = closestOf(fields[f], "details");
        if (fold) fold.open = true;
        try { fields[f].focus({ preventScroll: true }); fields[f].setSelectionRange(at.from, at.to); } catch (e) { /* the words are there, the place in them is the browser's */ }
        return true;
      }
    }
    return false;
  }
  function doPartsOf(root) {
    var out = [];
    if (root && typeof root.hasAttribute === "function" && root.hasAttribute("data-todo-steps")) out.push(root);
    var inside = root && typeof root.querySelectorAll === "function" ? root.querySelectorAll("[data-todo-steps]") : [];
    for (var i = 0; i < inside.length; i++) out.push(inside[i]);
    return out;
  }
  // As one word for a shell: as it is where every character is plain, else in single quotes, a single quote closed, escaped and opened again.
  // Null for nothing, and for what holds a character a person cannot see.
  function shellValue(value) {
    var v = String(value === undefined ? "" : value).trim();
    if (v === "" || /[\\p{C}\\p{Zl}\\p{Zp}\\u2800\\u115f\\u1160\\u3164\\uffa0]|(?! )\\p{Zs}/u.test(v)) return null;
    return /^[A-Za-z0-9_@%+:,.\\/-][A-Za-z0-9_@%+=:,.\\/-]*$/.test(v) ? v : "'" + v.split("'").join("'\\\\''") + "'";
  }
  function doFill(part) {
    var id = part.getAttribute("data-todo-steps"), kept = doValues[id] || {};
    var fields = part.querySelectorAll("[data-do-value]");
    // Steps written anew may ask for something else by the same name: what was typed belongs to the box that asked for it.
    for (var g = 0; g < fields.length; g++) { var one = fields[g].getAttribute("data-do-value"), asks = fields[g].getAttribute("data-do-asks"); if (doAsked[id + ":" + one] !== asks) { if (doAsked[id + ":" + one] !== undefined) delete kept[one]; doAsked[id + ":" + one] = asks; } }
    for (var f = 0; f < fields.length; f++) { var had = kept[fields[f].getAttribute("data-do-value")]; if (had !== undefined && fields[f] !== document.activeElement && fields[f].value !== had) fields[f].value = had; }
    var boxes = part.querySelectorAll("[data-do-command]");
    for (var b = 0; b < boxes.length; b++) {
      var marks = boxes[b].querySelectorAll("[data-do-place]"), waits = false;
      for (var m = 0; m < marks.length; m++) {
        var name = marks[m].getAttribute("data-do-place"), word = shellValue(kept[name]);
        marks[m].textContent = word === null ? "{" + name + "}" : word;
        if (word === null) waits = true;
      }
      if (marks.length === 0) continue;
      var btn = boxes[b].querySelector("button[data-do-copy]"), why = boxes[b].nextElementSibling;
      if (btn) btn.disabled = waits;
      if (why && why.hasAttribute("data-do-waits")) why.hidden = !waits;
    }
  }
  function doInit(root) {
    var parts = doPartsOf(root), phone = doPhone();
    for (var i = 0; i < parts.length; i++) {
      var copies = parts[i].querySelectorAll("button[data-do-copy]");
      for (var c = 0; c < copies.length; c++) copies[c].disabled = false;
      doFill(parts[i]);
      var folds = parts[i].querySelectorAll("details[data-do-fold]");
      for (var f = 0; f < folds.length; f++) {
        var row = closestOf(folds[f], "li"), was = doOpen[parts[i].getAttribute("data-todo-steps") + ":" + folds[f].getAttribute("data-do-fold") + (row.classList.contains("do-s--done") ? ":done" : "")];
        if (was !== undefined) folds[f].open = was;
        else if (phone && row.classList.contains("do-s--pc")) {
          // A box that a later step still waits for stays in sight.
          var asked = folds[f].hasAttribute("data-do-waited") ? folds[f].querySelector("[data-do-value]") : null;
          folds[f].open = asked !== null && String(asked.value).trim() === "";
        }
      }
    }
    // This evening on the reader's own clock, or tomorrow's once it is near.
    var forms = root && typeof root.querySelectorAll === "function" ? root.querySelectorAll("form[data-do-evening]") : [];
    for (var e = 0; e < forms.length; e++) {
      var at = new Date();
      // One second past, so that it is never a whole day: where 19:00 here is midnight in UTC, it would read as the next day.
      at.setHours(19, 0, 1, 0);
      var tomorrow = at.getTime() - Date.now() < 1800000;
      if (tomorrow) at.setDate(at.getDate() + 1);
      forms[e].querySelector("input[name=until]").value = String(at.getTime());
      forms[e].querySelector("[data-do-at]").textContent = "Remind me " + (tomorrow ? "tomorrow " : "") + "at 19:00";
    }
  }
  document.addEventListener("input", function (ev) {
    var field = ev.target && typeof ev.target.getAttribute === "function" && ev.target.getAttribute("data-do-value") ? ev.target : null;
    var part = field ? closestOf(field, "[data-todo-steps]") : null;
    if (!part) return;
    var id = part.getAttribute("data-todo-steps");
    if (!doValues[id]) doValues[id] = {};
    doValues[id][field.getAttribute("data-do-value")] = field.value;
    var parts = doPartsOf(document);
    for (var i = 0; i < parts.length; i++) if (parts[i].getAttribute("data-todo-steps") === id) doFill(parts[i]);
  });
  // A fold a person pressed stays as they left it through a tick and an update; the script's own closing of one is no press.
  document.addEventListener("click", function (ev) {
    var fold = ev.target ? closestOf(ev.target, "details[data-do-fold] > summary") : null;
    var details = fold ? fold.parentNode : null, part = details ? closestOf(details, "[data-todo-steps]") : null;
    if (part) doOpen[part.getAttribute("data-todo-steps") + ":" + details.getAttribute("data-do-fold") + (closestOf(details, "li").classList.contains("do-s--done") ? ":done" : "")] = !details.open;
  });
  // Issue #1872: what ends the To do stands right under its steps and is drawn with the page, so it follows a tick here: every step ticked turns it purple, with the
  // words that nobody was told yet and the one filled button, and one taken back turns it back. What was written in it stays, and nothing is sent.
  function doPick(part) {
    var id = part.getAttribute("data-todo-steps"), said = part.querySelector("[data-todo-said]");
    var end = document.querySelector('[data-todo-end="' + id + '"]'), says = end ? end.querySelector("[data-end-says]") : null;
    if (!says || !said || !said.hasAttribute("data-end-all")) return;
    var all = said.hasAttribute("data-todo-all"), own = end.id === "todo-" + id.slice(0, 12);
    says.textContent = said.getAttribute(all ? "data-end-all" : "data-end-open");
    end.classList.toggle("do-e--now", all);
    // Where another answer's form is open, the filled button is that one's.
    var send = end.querySelector("button[type=submit]"), sites = document.querySelector('[data-todo-sites="' + id + '"]'), site = sites ? sites.querySelector("[data-todo-first] button") : null;
    if (send && own) send.classList.toggle("btn--answer", all);
    if (site && own) site.classList.toggle("btn--answer", !all);
  }
  try { doInit(document); } catch (e) { /* the steps stand open, and a Copy that waits stays off */ }
  // A press takes two requests, and the page that left could not send the second one: so leaving asks while any is on its way.
  if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") window.addEventListener("beforeunload", function (ev) {
    if (tickNow === null && tickWaits.length === 0) return;
    if (typeof ev.preventDefault === "function") ev.preventDefault();
    ev.returnValue = "";
  });
  // ---- the roadmap board (issue #1294) ----
  // A person's move on a project's Roadmap tab applies at once, with a one-click Undo (the owner's decision of 7 Dec,
  // REQ-OPERATOR-CONSOLE-ACTIONS): a drop on the board (board-client.mjs, /static/board.js), a drag of a timeline's row
  // within its lane (the same script's mountTimelineRows on a project's tab since #1363; timeline-client.mjs on the
  // browser's chart) and a Move menu's button (data-board-menu, roadmap-tab.mjs) all send the same
  // roadmap-move, and boardMove previews and confirms it itself, never opening the slot: nothing scrolls and the focus
  // stays where it was. A move whose preview says it fills Now past its limit (overNow) opens the slot's preview
  // instead, as every other write does. After the confirm the board is drawn again in place (GET /api/roadmap/board:
  // the panels a move changes, through swapPanel), never by a reload, which would take the reader's place; one line
  // above the board then says what moved, with an Undo that sends the move's inverse the same way, and a live region
  // says it to a screen reader. A move refused, or one whose confirm got no answer, draws the board again as the server
  // holds it, so a drop never stays where the roadmap did not put it.
  // A central list's board (Projects > Lists, [data-list-board]) is the same board: its moves are list-move, which names
  // the list where roadmap-move names the project, drawn again from GET /api/roadmap/list-board, with the same line,
  // Undo and live region (REQ-OPERATOR-CONSOLE-ACTIONS).
  var boardBusy = false;
  var boardHandle = null;
  var rowsHandle = null;
  var boardUndoBody = null;
  var boardUndoAction = null;
  var BOARD_LANE_RE = /^(?:now|next|later|notPlanned)$/;
  var BOARD_PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
  var BOARD_LIST_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
  // The panel that holds the page's board: the first that has one (a project's rows, or its timeline on its tab), else a central list's.
  function boardPanel() {
    var root = document.querySelector("[data-roadmap-board]");
    var at = root && typeof root.closest === "function" ? root.closest("[data-panel]") : null;
    return at || document.getElementById("p-wrc-road") || document.getElementById("p-wlc-board") || document.getElementById("p-wrm-timeline");
  }
  function boardElement() {
    return document.querySelector("[data-roadmap-board]") || document.querySelector("[data-list-board]");
  }
  // The live region and the line, made once and placed before the board's panel, outside it, so a swap keeps both: a
  // live region made at the moment it speaks is often not heard.
  function boardLine() {
    var panel = boardPanel();
    if (!panel || typeof document.createElement !== "function" || typeof panel.before !== "function") return null;
    var live = document.querySelector("[data-board-live]");
    if (!live) {
      live = document.createElement("p");
      live.className = "sr";
      live.setAttribute("role", "status");
      live.setAttribute("data-board-live", "");
      panel.before(live);
    }
    var line = document.querySelector("[data-board-said]");
    if (!line) {
      line = document.createElement("div");
      line.className = "rm-moved";
      line.setAttribute("data-board-said", "");
      line.hidden = true;
      var text = document.createElement("span");
      text.className = "rm-moved__s";
      line.appendChild(text);
      var undo = document.createElement("button");
      undo.setAttribute("type", "button");
      undo.className = "btn btn--sm btn--ghost";
      undo.setAttribute("data-board-undo", "");
      undo.textContent = "Undo";
      undo.hidden = true;
      line.appendChild(undo);
      panel.before(line);
    }
    return { live: live, line: line, text: line.querySelector(".rm-moved__s"), undo: line.querySelector("[data-board-undo]") };
  }
  // What the line and the live region say, and the Undo it offers: the move's inverse, a roadmap-move or a list-move, or none.
  function boardSay(sentence, inverse) {
    var b = boardLine();
    if (!b) return;
    b.text.textContent = sentence;
    boardUndoBody = inverse && (inverse.action === "roadmap-move" || inverse.action === "goal-place" || inverse.action === "list-move") && inverse.body && typeof inverse.body === "object" ? inverse.body : null;
    boardUndoAction = boardUndoBody === null ? null : inverse.action;
    b.undo.hidden = boardUndoBody === null;
    b.line.hidden = false;
    // Emptied first and said a moment later: a live region speaks a change, and the same words twice are none.
    b.live.textContent = "";
    later(function () { b.live.textContent = sentence; }, 60);
  }
  // The move as the line says it: the action's own past tense, and for one item where it now stands in its lane as the
  // board draws it ("Moved github:acme/web#9 to Next, 2 of 5.").
  function boardSentence(change, body) {
    var said = change && typeof change.summary === "string" ? change.summary : "Moved";
    if (typeof body.ref === "string" && typeof body.lane === "string" && BOARD_LANE_RE.test(body.lane) && typeof document.querySelector === "function") {
      // A place is said where the lane is one list: by goal it is one for each row, and a place among them says nothing.
      var list = document.querySelector('.rm-items[data-lane="' + body.lane + '"]:not([data-goal])');
      var items = list ? list.querySelectorAll("li.rm-item") : [];
      for (var i = 0; i < items.length; i++) if (items[i].getAttribute("data-ref") === body.ref) said += ", " + (i + 1) + " of " + items.length;
    }
    return said + ".";
  }
  // The board's drag and the timeline's row drag off, before their panels are swapped, and on again after.
  function boardUnmount() {
    if (boardHandle) { try { boardHandle.destroy(); } catch (e) { /* the old board goes with its panel */ } }
    boardHandle = null;
    if (rowsHandle) { try { rowsHandle.destroy(); } catch (e) { /* the old drawing goes with its panel */ } }
    rowsHandle = null;
  }
  function boardMount() {
    var root = typeof document.querySelector === "function" ? boardElement() : null;
    if (root && slot && typeof window.piDispatchBoard === "function") {
      try { boardHandle = window.piDispatchBoard({ root: root, move: boardMove }); } catch (e) { boardHandle = null; }
    }
    // A project's own timeline, drawn by the server: its rows dragged within their lane, by the same script.
    var rows = typeof document.querySelector === "function" ? document.querySelector("svg[data-roadmap-rows]") : null;
    if (rows && slot && typeof window.piDispatchTimelineRows === "function") {
      try { rowsHandle = window.piDispatchTimelineRows({ root: rows, move: boardMove }); } catch (e) { rowsHandle = null; }
    }
    boardWatch();
  }
  // What was asked of the host that keeps the roadmap (an add it reads, a make it opens): while one waits
  // ([data-roadmap-asks-pending]) the board is drawn again every few seconds, the asks' answers and the lanes with it, and
  // never while a person is typing in the board's forms, whose words a redraw would take.
  var boardWatching = false;
  // How often a page reads what was asked of the host again while one waits: the board's, below, and an item's page's.
  var ASKS_AGAIN_MS = 5000;
  function boardTyping() {
    // Issue #1674: a project's Add box stands in a part of its own, beside the board's.
    var panel = document.getElementById("p-wrc-more") || boardPanel();
    if (!panel) return false;
    var at = document.activeElement;
    // An open lane select is in use; an empty field with the focus (the Add box after an add) is not being typed in.
    if (at && panel.contains(at) && (at.tagName === "SELECT" || (/^(?:INPUT|TEXTAREA)$/.test(at.tagName || "") && String(at.value || "") !== ""))) return true;
    var fields = panel.querySelectorAll("input[name=item], input[name=title], textarea[name=body]");
    for (var i = 0; i < fields.length; i++) if (String(fields[i].value || "") !== "") return true;
    return false;
  }
  function boardWatch() {
    if (boardWatching || typeof document.querySelector !== "function") return;
    var asks = document.querySelector("[data-roadmap-asks-pending]");
    var root = document.querySelector("[data-board-add]");
    var project = root ? document.querySelector("[data-roadmap-board]") : null;
    var id = project ? project.getAttribute("data-roadmap-board") : null;
    if (!asks || !id) return;
    boardWatching = true;
    later(function () {
      boardWatching = false;
      if (boardBusy || boardTyping()) { boardWatch(); return; }
      var inAdd = document.activeElement && typeof document.activeElement.matches === "function" && document.activeElement.matches("[data-board-add] input[name=item]");
      boardRefresh(id, function () { if (inAdd) boardAddFocus(); boardWatch(); });
    }, ASKS_AGAIN_MS);
  }
  // The board's panels drawn again from the server, then done(ok): a project's (its page's query kept), else a list's.
  function boardRefresh(project, done, list) {
    var headers = {};
    if (pagePerson !== null) headers[PERSON_HEADER] = pagePerson;
    var search = location.search && location.search.length > 1 ? "&" + location.search.slice(1) : "";
    var path = typeof list === "string" ? "/api/roadmap/list-board?id=" + encodeURIComponent(list) : "/api/roadmap/board?id=" + encodeURIComponent(project) + search;
    fetch(path, { credentials: "same-origin", headers: headers }).then(function (res) {
      return res.ok ? res.json() : null;
    }).then(function (got) {
      var panels = got && Array.isArray(got.panels) ? got.panels : [];
      boardUnmount();
      for (var i = 0; i < panels.length; i++) {
        var p = panels[i];
        var el = p && typeof p.id === "string" ? document.getElementById(p.id) : null;
        if (el && el.hasAttribute("data-panel") && typeof p.html === "string") swapPanel(el, p.html);
      }
      boardMount();
      done(panels.length > 0);
    }).catch(function () { done(false); });
  }
  // A Move menu's button pressed: its item's fold opened again in the new board, the focus on the same button where it
  // is still drawn, else on the fold's Move, so a keyboard presses Up again where it was.
  function boardRefocus(ref, label) {
    var items = typeof document.querySelectorAll === "function" ? document.querySelectorAll("li.rm-item[data-ref]") : [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].getAttribute("data-ref") !== ref) continue;
      var fold = items[i].querySelector("details.rm-move");
      if (!fold) return;
      // One moved past what its lane shows is behind that lane's line (issue #1720), which opens: what was pressed is never gone.
      var lane = typeof items[i].closest === "function" ? items[i].closest(".ll-c") : null;
      var rest = lane ? lane.querySelector("details.ll-more") : null;
      if (rest && !rest.open && items[i].offsetParent === null) rest.open = true;
      fold.open = true;
      var buttons = fold.querySelectorAll("button[type=submit]");
      var to = null;
      for (var j = 0; j < buttons.length; j++) if (String(buttons[j].textContent || "").replace(/\\s+/g, " ").trim() === label) to = buttons[j];
      to = to || fold.querySelector("summary");
      try { if (to) to.focus(); } catch (e) { /* the focus stays on the page */ }
      return;
    }
  }
  // After an add, the focus on the Add box again, for the next item.
  function boardAddFocus() {
    var input = typeof document.querySelector === "function" ? document.querySelector("[data-board-add] input[name=item]") : null;
    try { if (input) input.focus(); } catch (e) { /* the focus stays on the page */ }
  }
  // A move past the Now limit: the slot's own preview, from the answer already in hand, over a hidden form of the move
  // so Preview again and the confirm go as any form's do (a confirm reloads the page).
  function boardPreview(body, b, action) {
    var host = document.getElementById(action === "list-move" ? "p-wlc-board" : "p-wrc-road");
    if (action !== "list-move" && (!host || !host.querySelector("[data-roadmap-board]"))) host = document.getElementById("p-wrm-timeline");
    if (!host || typeof document.createElement !== "function") return;
    var form = document.createElement("form");
    form.setAttribute("data-action", action);
    form.hidden = true;
    for (var k in body) {
      if (!Object.prototype.hasOwnProperty.call(body, k)) continue;
      var input = document.createElement("input");
      input.setAttribute("type", "hidden");
      input.setAttribute("name", k);
      var v = body[k];
      if (typeof v === "string" && v !== "") input.setAttribute("value", v);
      else if (typeof v === "number") { input.setAttribute("value", String(v)); input.setAttribute("data-type", "int"); }
      else { input.setAttribute("value", JSON.stringify(v === undefined ? null : v)); input.setAttribute("data-type", "json"); }
      form.appendChild(input);
    }
    host.appendChild(form);
    openSlot(form, action, action === "roadmap-add" ? "Add" : "Move", null);
    slotBody = body;
    answerBar(b);
    slotTicket = b.ticket;
    startCountdown();
  }
  function boardMove(body, opener, action) {
    // A body that names a list is a list's move, whatever asked for it; one that names a project a project's.
    var list = body && typeof body.list === "string" ? body.list : null;
    // Issue #1674: one that names a goal is a drop on that goal's row, which gives the item the goal too.
    action = list !== null ? "list-move" : action === "roadmap-add" ? "roadmap-add" : body && typeof body.goal === "string" ? "goal-place" : "roadmap-move";
    if (boardBusy || typeof fetch !== "function" || !slot || !body || (list !== null ? !BOARD_LIST_RE.test(list) || body.project !== undefined : typeof body.project !== "string" || !BOARD_PROJECT_RE.test(body.project))) return;
    boardBusy = true;
    var root = boardElement();
    if (root) root.setAttribute("aria-busy", "true");
    // The focus goes back to a Move menu's button pressed; an add goes back to the Add box, for the next item.
    var inMenu = opener && typeof opener.closest === "function" && opener.closest("details.rm-move");
    var ref = inMenu && typeof body.ref === "string" ? body.ref : null;
    var label = opener ? submitText(opener, null) : "";
    // A line the page drew beside the button (a made issue's Undo: the issue stays open on the forge) joins the sentence.
    var noted = opener && typeof opener.closest === "function" ? opener.closest("[data-board-note]") : null;
    var note = noted ? " " + String(noted.getAttribute("data-board-note") || "") : "";
    var end = function () {
      boardBusy = false;
      var r = boardElement();
      if (r) r.removeAttribute("aria-busy");
    };
    var redraw = function (said, inverse) {
      boardRefresh(body.project, function (ok) {
        end();
        boardSay(ok ? said : said + " The board could not be drawn again: reload the page to see it as it stands.", inverse);
      }, list);
    };
    var away = function (r) {
      end();
      var b = r.body || {};
      probe({ ok: "reload", ended: own(b, "ended") && isReason(b.ended) ? b.ended : null }, false);
    };
    post("/api/act/" + action + "/preview", body, true).then(function (r) {
      var b = r.body || {};
      if (r.status === 401) return away(r);
      if (!r.ok) return redraw(errorOf(r), null);
      if (b.unchanged === true) return redraw(Array.isArray(b.summary) && typeof b.summary[0] === "string" ? b.summary[0] : "Nothing was moved.", null);
      if (typeof b.ticket !== "string") return redraw("The console answered with no preview; nothing was moved.", null);
      // Issue #1674: a move that changes a goal says so before it is made. An Undo is made at once: it puts back what the reader just saw.
      if (b.overNow === true || (b.goals === true && body.back !== true && !Array.isArray(body.places))) return boardRefresh(body.project, function () { end(); boardPreview(body, b, action); }, list);
      return post("/api/act/" + action + "/confirm", { ticket: b.ticket }, true).then(function (c) {
        var cb = c.body || {};
        if (c.status === 401) return away(c);
        if (!c.ok) return redraw(errorOf(c), null);
        boardRefresh(body.project, function (ok) {
          end();
          var said = boardSentence(cb.change, body) + note;
          boardSay(ok ? said : said + " The board could not be drawn again: reload the page to see it as it stands.", cb.change ? cb.change.inverse : null);
          if (ref) boardRefocus(ref, label);
          else if (action === "roadmap-add") boardAddFocus();
        }, list);
      }, function () { redraw(CONFIRM_NO_ANSWER, null); });
    }, function () { redraw("The console could not be reached, so nothing was moved.", null); }).catch(function () { end(); });
  }
  if (typeof document.addEventListener === "function") document.addEventListener("click", function (ev) {
    var t = ev && ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-board-undo]") : null;
    if (!t || !boardUndoBody) return;
    boardMove(boardUndoBody, null, boardUndoAction);
  });
  // ---- New task (issue #1358): the words a person is writing, kept in this tab until they are an issue ----
  // In the tab's own storage and nowhere else: no address, no request and no other tab carries them, and they are the
  // words of the person this page was drawn for, so a tab someone else signs in on forgets them. What the form is for
  // (its project, repository and automation) is the address's, and the server draws it.
  var NEW_TASK_KEY = "pd-new-task";
  var NEW_TASK_WORDS = ["title", "body", "doneWhen"];
  // What else is kept beside them, where pi drafted the task (issue #1358 part 2): the draft the fields are edits of (\`of\`), the
  // person's own words it was made from (\`words\`), and what they had written themselves before it came (\`mine\`).
  var NEW_TASK_OPTIONS = ["model", "maxTurns", "flow", "image"];
  // Issue #1860: a form that is filled from a To do has words of its own, so what the person was writing before is put by whole (\`aside\`), and is back
  // once that task is made or given up. \`of\` is the To do the kept words are for, by its id and the asking they were read at (<id>:<number>), and \`fresh\` that nothing of them was changed yet.
  // \`ask\` is what they were sent as, as they stand: once that one is made these words go, wherever they are kept by then, and no others.
  var newTaskAside = null, newTaskOf = null, newTaskFresh = false, newTaskSent = null;
  function newTaskRaw() {
    try {
      var raw = JSON.parse(sessionStorage.getItem(NEW_TASK_KEY) || "null");
      return raw && raw.person === pagePerson && raw.fields && typeof raw.fields === "object" ? raw : null;
    } catch (e) { return null; }
  }
  // Everything, what was put by too: the person is gone.
  function newTaskDrop() { try { sessionStorage.removeItem(NEW_TASK_KEY); sessionStorage.removeItem(NEW_TASK_LEFT_KEY); } catch (e) { /* nothing was kept */ } }
  // Issue #1881: a draft's fields as the person left them, for when they open it again, the last few drafts of this tab. By themselves, since New task's own
  // words come and go meanwhile: they are sent, given up or put by, and what was changed in a draft waits at that draft through all of it.
  var NEW_TASK_LEFT_KEY = "pd-new-task-left", NEW_TASK_LEFT_MAX = 5;
  function newTaskLefts() {
    try {
      var raw = JSON.parse(sessionStorage.getItem(NEW_TASK_LEFT_KEY) || "null");
      // Another person's words are not kept in this one's tab either.
      if (raw && raw.person !== pagePerson) sessionStorage.removeItem(NEW_TASK_LEFT_KEY);
      return raw && raw.person === pagePerson && Array.isArray(raw.drafts) ? raw.drafts.filter(newTaskLeftWhole) : [];
    } catch (e) { return []; }
  }
  function newTaskLeftWhole(one) { return Boolean(one && one.draft && typeof one.draft.of === "string" && one.fields && typeof one.fields === "object"); }
  function newTaskLeftOf(id) { return newTaskLefts().filter(function (one) { return one.draft.of === id; })[0] || null; }
  // \`one\` in the place of what was kept for that draft before, or with no \`one\` nothing more for draft \`id\`.
  function newTaskLeave(id, one) { newTaskLeaves(newTaskLefts().filter(function (other) { return other.draft.of !== id; }).concat(one ? [one] : []).slice(-NEW_TASK_LEFT_MAX)); }
  // A draft is left with its words, what they were sent as, and what was said about them: none of that is the next words'. One nobody changed anything in is
  // not kept, and takes no place of one that was. \`moved\` is that the person's own words go on in New task, so that they stand in one place alone.
  function newTaskLeaveAs(raw, moved) {
    if (raw.draft.fresh === true) return;
    var one = { fields: raw.fields, draft: moved ? Object.assign({}, raw.draft, { mine: moved.stays || null }) : raw.draft };
    for (var name of ["ask", "not", "back"]) if (raw[name]) one[name] = raw[name];
    newTaskLeave(raw.draft.of, one);
  }
  // What goes with the words on top and with no others: what they were sent as, what is not the same as they are, and the task that came back.
  function newTaskKeeps() {
    var of = {};
    if (newTaskNot.length > 0) of.not = newTaskNot;
    if (newTaskBack && newTaskBack.used) of.back = { one: newTaskBack.one, of: newTaskBack.of };
    if (newTaskSent) of.ask = newTaskSent;
    return of;
  }
  function newTaskTakes(of) {
    newTaskSent = of && typeof of.ask === "string" ? of.ask : null;
    newTaskNot = of && Array.isArray(of.not) ? of.not.filter(function (ref) { return typeof ref === "string"; }) : [];
    newTaskBack = of && of.back && of.back.one && typeof of.back.one === "object" ? { one: of.back.one, used: true, of: of.back.of } : null;
  }
  function newTaskLeaves(drafts) {
    try { if (drafts.length > 0) sessionStorage.setItem(NEW_TASK_LEFT_KEY, JSON.stringify({ person: pagePerson, drafts: drafts })); else sessionStorage.removeItem(NEW_TASK_LEFT_KEY); } catch (e) { /* nothing is kept where nothing can be */ }
  }
  // What this page read of the words on top is not the next ones'.
  function newTaskClear() {
    newTaskAsked = null;
    newTaskNot = [];
    newTaskBack = null;
    newTaskAside = null;
    newTaskOf = null;
    newTaskFresh = false;
    newTaskSent = null;
  }
  function newTaskForget() {
    var raw = newTaskRaw(), by = raw && raw.aside && typeof raw.aside === "object" ? raw.aside : null;
    if (raw && raw.draft) newTaskLeave(raw.draft.of, null);
    newTaskClear();
    newTaskStore(by);
  }
  // The words on top are given up, or are a task by now. Of a draft's: what the person was writing before it came is another task, and stands in New task
  // again (issue #1881), unless those are the words the draft was asked for with.
  function newTaskOver() {
    var raw = newTaskRaw(), draft = newTaskForm && newTaskDraftId !== null ? newTaskDraftKept() : raw && raw.draft ? raw.draft : null;
    var mine = draft && draft.mine && typeof draft.mine === "object" && draft.mine.back !== true ? draft.mine : null, goes = {};
    newTaskForget();
    if (draft) newTaskLeave(draft.of, null);
    if (mine === null || (typeof mine.body === "string" && mine.body.trim() !== "" && mine.body.trim() === String(draft.words || "").trim())) return;
    for (var name of NEW_TASK_WORDS) if (typeof mine[name] === "string" && mine[name].trim() !== "") goes[name] = mine[name];
    if (Array.isArray(mine.pictures) && mine.pictures.length > 0) goes.pictures = mine.pictures;
    if (Object.keys(goes).length === 0) return;
    newTaskAside = newTaskRaw();
    newTaskTakes(mine.kept);
    newTaskKeep(goes, null);
  }
  function newTaskStore(raw) {
    try { if (raw) sessionStorage.setItem(NEW_TASK_KEY, JSON.stringify(raw)); else sessionStorage.removeItem(NEW_TASK_KEY); } catch (e) { /* nothing is kept where nothing can be */ }
  }
  // The kept words that are a person's: not a To do's own that nobody changed, nor a form nothing was written in. Else the ones that were put by for those.
  function newTaskOwned(raw) {
    while (raw && typeof raw === "object" && (raw.fresh === true || !raw.fields || Object.keys(raw.fields).length === 0)) raw = raw.aside;
    return raw && typeof raw === "object" ? raw : null;
  }
  // A word was changed: they are the person's, and no longer what was sent.
  function newTaskChanged() { newTaskFresh = false; newTaskDraftFresh = false; newTaskSent = null; }
  function newTaskSentAs(id) {
    var raw = newTaskRaw();
    if (!raw) return;
    raw.ask = newTaskSent = id;
    newTaskStore(raw);
  }
  function newTaskKept() {
    try {
      var kept = JSON.parse(sessionStorage.getItem(NEW_TASK_KEY) || "null");
      if (kept === null) return null;
      if (kept.person === pagePerson && kept.fields && typeof kept.fields === "object") {
        if (kept.draft && typeof kept.draft === "object") Object.defineProperty(kept.fields, "draft", { value: kept.draft });
        // A tab that was open since before an upgrade has one of them among the words.
        if (newTaskLeftWhole(kept.left) && newTaskLeftOf(kept.left.draft.of) === null) newTaskLeave(kept.left.draft.of, kept.left);
        if (typeof kept.asked === "string") newTaskAsked = kept.asked;
        if (Array.isArray(kept.not)) newTaskNot = kept.not.filter(function (ref) { return typeof ref === "string"; });
        if (kept.back && kept.back.one && typeof kept.back.one === "object") newTaskBack = { one: kept.back.one, used: true, of: kept.back.of };
        if (kept.aside && typeof kept.aside === "object") newTaskAside = kept.aside;
        newTaskOf = typeof kept.of === "string" ? kept.of : null;
        newTaskFresh = kept.fresh === true;
        newTaskSent = typeof kept.ask === "string" ? kept.ask : null;
        return kept.fields;
      }
    } catch (e) { /* read as none */ }
    newTaskForget();
    return null;
  }
  function newTaskKeep(fields, draft) {
    var kept = { person: pagePerson, fields: fields };
    if (draft) kept.draft = draft;
    if (newTaskAsked) kept.asked = newTaskAsked;
    Object.assign(kept, newTaskKeeps());
    if (newTaskOf) kept.of = newTaskOf;
    if (newTaskAside) kept.aside = newTaskAside;
    if (newTaskFresh) kept.fresh = true;
    try { sessionStorage.setItem(NEW_TASK_KEY, JSON.stringify(kept)); return true; } catch (e) { return false; }
  }
  // The draft whose pictures are the ones this tab keeps: it asked for that draft, or was given them once. Opened in any other tab, a draft brings its own.
  var newTaskAsked = null;
  function newTaskAskedFor(id) {
    var fields = newTaskKept();
    newTaskAsked = id;
    newTaskChanged();
    if (fields) newTaskKeep(fields, fields.draft);
  }
  // What the person set that this form has no field for, as where no automation is picked yet: it waits for the one that has.
  var newTaskRest = {};
  // Whether a field holds something of the person's: a list, or a field with one choice, always holds a value, which is theirs only
  // where it is not the one it was drawn with.
  function newTaskChose(el) {
    if (el.getAttribute("type") === "hidden") return false;
    if (String(el.tagName).toLowerCase() !== "select") return el.value.trim() !== "";
    var drawn = el.querySelector("option[selected]") || el.querySelector("option");
    return Boolean(drawn) && el.value !== drawn.getAttribute("value");
  }
  function newTaskFields(form, names) {
    var out = {};
    // Of pi's draft, and of a To do's words, an emptied field is an edit too: left out, the next load would fill it again.
    var drafted = form.getAttribute("data-nt-draft") !== null || form.getAttribute("data-nt-todo") !== null;
    for (var i = 0; i < names.length; i++) {
      var el = form.querySelector('[name="' + names[i] + '"]');
      if (el && names[i] === "flow" && !newTaskChose(el)) continue;
      if (el && (el.value !== "" || (drafted && NEW_TASK_WORDS.indexOf(names[i]) >= 0))) out[names[i]] = el.value;
      else if (!el && typeof newTaskRest[names[i]] === "string") out[names[i]] = newTaskRest[names[i]];
    }
    var start = form.querySelector('[name="start"]');
    if (start ? !start.checked : newTaskRest.start === false) out.start = false;
    // A folder's work that is not committed goes along only where the person said so, for that folder.
    var along = names.indexOf("flow") >= 0 ? form.querySelector('[name="uncommitted"]') : null;
    if (along && along.checked) out.uncommitted = true;
    // The goal the person picked, which holds for any automation and is never an option of the run.
    var aim = form.querySelector('select[name="goal"]');
    if (aim ? newTaskChose(aim) : typeof newTaskRest.goal === "string") out.goal = aim ? aim.value : newTaskRest.goal;
    // The pictures are the person's wherever the task goes (issue #1697), and never a draft's.
    var pics = picsRead(picsOf(form));
    if (pics.length > 0) out.pictures = pics;
    return out;
  }
  // The task the page shows was made, so the words that were sent as it are on the forge and no longer a draft. Any others stay.
  function newTaskEnded() {
    if (typeof document.querySelector !== "function" || !document.querySelector('[data-new-task-end="made"]')) return;
    var id = new URLSearchParams(location.search).get("ask"), raw = newTaskRaw();
    if (id === null) return;
    // Left at a draft, or put by for one that is open or was left.
    var apart = function (draft) { if (draft && draft.mine && draft.mine.kept && draft.mine.kept.ask === id) draft.mine = null; };
    var drafts = newTaskLefts().filter(function (one) { return one.ask !== id; });
    for (var one of drafts) apart(one.draft);
    newTaskLeaves(drafts);
    if (!raw) return;
    if (raw.ask === id) return newTaskOver();
    apart(raw.draft);
    for (var at = raw; at.aside && typeof at.aside === "object"; ) {
      if (at.aside.ask === id) at.aside = at.aside.aside;
      else { at = at.aside; apart(at.draft); }
    }
    newTaskAside = raw.aside || null;
    newTaskStore(raw);
  }
  var newTaskForm = typeof document.querySelector === "function" ? document.querySelector("form[data-new-task]") : null;
  // What the form is now decides which of its readings holds: with Let pi start right away, or without; with an option of the
  // task's own, or none. Each is on the page (data-nt-when), so the steps and the cost change as the box does, and again
  // after the stream has drawn the steps anew. A value that is the automation's own, its placeholder, is no option.
  function newTaskReadings() {
    if (!newTaskForm) return;
    newTaskPics();
    var box = newTaskForm.querySelector('[name="start"]');
    var own = false;
    for (var name of NEW_TASK_OPTIONS) {
      var el = newTaskForm.querySelector('[name="' + name + '"]');
      if (el && el.value.trim() !== "" && el.value.trim() !== el.getAttribute("placeholder")) own = true;
    }
    var holds = { start: !box || box.checked, plain: !own, own: own };
    holds.open = !holds.start;
    for (var part of newTaskForm.querySelectorAll("[data-nt-when]")) part.hidden = holds[part.getAttribute("data-nt-when")] !== true;
    newTaskLines();
    var flow = newTaskForm.querySelector('[name="flow"]');
    for (var said of newTaskForm.querySelectorAll("[data-nt-skill]")) {
      var same = Boolean(flow) && flow.value === said.getAttribute("data-nt-skill");
      for (var word of said.querySelectorAll("[data-nt-skill-is]")) word.hidden = (word.getAttribute("data-nt-skill-is") === "same") !== same;
    }
  }
  // What a draft may cost and what pi reads for it, as the task has pictures or none (data-nt-pics): in the form, and in the panel over it that the
  // stream draws again.
  function newTaskPics() {
    var box = picsOf(newTaskForm);
    if (!box) return;
    var some = picsRows(box).length + picsBusy(box) > 0;
    for (var part of document.querySelectorAll("[data-nt-pics]")) {
      if (!part.hasAttribute("data-nt-pics-none")) part.setAttribute("data-nt-pics-none", part.textContent);
      var says = part.getAttribute(some ? "data-nt-pics" : "data-nt-pics-none");
      if (part.textContent !== says) part.textContent = says;
    }
  }
  // Each line of what is set says what its field holds (data-set-of), and with nothing in it what it said when it was drawn.
  function newTaskLines() {
    for (var line of newTaskForm.querySelectorAll("details[data-set-of]")) {
      var says = line.querySelector("[data-set-now]");
      var fields = line.querySelectorAll('[name="' + line.getAttribute("data-set-of") + '"]');
      if (!says || fields.length === 0) continue;
      if (!says.hasAttribute("data-set-drawn")) says.setAttribute("data-set-drawn", says.textContent);
      var el = fields[0];
      var none = fields[1] && fields[1].checked;
      var list = String(el.tagName).toLowerCase() === "select";
      var picked = list ? el.options[el.selectedIndex] : null;
      var words = none ? ${JSON.stringify(NO_LIMIT_WORDS.label)} : list ? (picked ? picked.textContent : "") : el.value.trim();
      if (el.name === "pauseHours" && /^[0-9]+$/.test(words)) words = words === "1" ? "1 hour" : words + " hours";
      if (el.name === "flow" && list && el.value !== "") words = "the skill " + words;
      says.textContent = words === "" ? says.getAttribute("data-set-drawn") : words;
    }
  }
  // ---- pi's draft in the form ----
  var newTaskWords = newTaskForm ? newTaskForm.querySelector("[data-nt-words]") : null;
  var newTaskDraftId = newTaskForm ? newTaskForm.getAttribute("data-nt-draft") : null;
  // What the person had written themselves when this draft came in its place: kept beside the draft until the task is made, and
  // not shown again once they put it back (\`back\`).
  var newTaskMine = null;
  // Nothing was changed in this draft yet.
  var newTaskDraftFresh = true;
  function newTaskField(name) { return newTaskForm.querySelector('[name="' + name + '"]'); }
  function newTaskAll() { return newTaskFields(newTaskForm, NEW_TASK_WORDS.concat(NEW_TASK_OPTIONS)); }
  function newTaskDraftKept() {
    if (newTaskDraftId === null) return null;
    var kept = { of: newTaskDraftId, words: newTaskWords ? newTaskWords.value : "", mine: newTaskMine };
    if (newTaskDraftFresh) kept.fresh = true;
    return kept;
  }
  // Whether the person set an option of this task's own, and whether they set anything of the run: that, or Let pi start taken off.
  function newTaskOptions() {
    for (var name of NEW_TASK_OPTIONS) {
      var el = newTaskField(name);
      if (el && newTaskChose(el)) return true;
    }
    return false;
  }
  function newTaskOwn() {
    var start = newTaskField("start");
    var along = newTaskField("uncommitted");
    return newTaskOptions() || Boolean(start && !start.checked) || Boolean(along && along.checked);
  }
  // The automation the person is set on, as an address says it: the one they picked (\`automation\`), or the one their options are for
  // (\`options\`), which they did not pick: pi may suggest another, or none. "" for neither, whatever the form happens to show.
  function newTaskSet(before) {
    var at = newTaskForm ? newTaskField("automation") : null;
    if (!at) return "";
    var picked = new URLSearchParams(location.search).get("automation") !== null;
    return picked || newTaskOptions() ? before + (picked ? "automation=" : "options=") + String(Number(at.value) + 1) : "";
  }
  var newTaskTodo = newTaskForm ? newTaskForm.getAttribute("data-nt-todo") : null;
  // The To do as the form reads it, <id>:<number>. An earlier number stands too while the same was asked at it.
  function newTaskAsking() { return newTaskTodo === null ? null : newTaskTodo + ":" + newTaskForm.getAttribute("data-nt-todo-at"); }
  function newTaskStands(named) {
    var of = (named || "").split(":"), since = Number(newTaskForm.getAttribute("data-nt-todo-from")), at = Number(newTaskForm.getAttribute("data-nt-todo-at"));
    return of[0] === newTaskTodo && Number(of[1]) >= since && Number(of[1]) <= at;
  }
  // What was changed in a draft is that draft's (issue #1881). Any other form has what the person was writing before it came: the words they put by for it, or
  // where it was asked for here the words it was asked with. Let pi start taken off stays off, since it holds for any task; an option is for one automation.
  function newTaskUndraft(fields) {
    var of = fields && fields.draft ? fields.draft.of : null;
    return of === null || of === newTaskDraftId || of === new URLSearchParams(location.search).get("draft") ? fields : newTaskLeaveAt(of, fields);
  }
  // Draft \`of\` is left with what was changed in it, and what stands in New task without it is kept and answered.
  function newTaskLeaveAt(of, fields) {
    var mine = fields.draft.mine && typeof fields.draft.mine === "object" ? fields.draft.mine : {};
    newTaskLeaveAs(Object.assign({ fields: fields, draft: fields.draft }, newTaskKeeps()), mine.back === true ? { stays: mine } : {});
    var here = newTaskAsked === of, goes = {};
    var own = NEW_TASK_WORDS.some(function (name) { return typeof mine[name] === "string" && mine[name].trim() !== ""; });
    for (var name of NEW_TASK_WORDS) if (typeof mine[name] === "string" && mine[name] !== "") goes[name] = mine[name];
    // Under a title of their own the draft's sentence is another task's, also where this tab was given the draft's pictures.
    if (!own && here && typeof fields.draft.words === "string" && fields.draft.words !== "") goes.body = fields.draft.words;
    var pictures = mine.pictures || (here ? fields.pictures : null);
    if (Array.isArray(pictures) && pictures.length > 0) goes.pictures = pictures;
    if (fields.start === false) goes.start = false;
    // Words of the person's own are another task than the draft is, with what was said of them. The ones it was asked with, and the ones they put back in it,
    // are the draft's task: made, it takes them along. What was said of the ones put back holds still.
    if (own && mine.back === true) newTaskTakes(Object.assign({}, mine.kept, { ask: newTaskSent }));
    else if (own || !here) newTaskTakes(mine.kept);
    newTaskKeep(goes, null);
    return goes;
  }
  // The words to put by for draft \`edits\` as it is opened again: those that stand in New task by now. With none there, or none but the ones it was asked with, the
  // draft's own are those Home's sentence came in the place of: any others went on in New task, and were sent or given up there.
  function newTaskSince(fields, edits, had) {
    var pictures = function (list) { return JSON.stringify(Array.isArray(list) ? list : []); };
    // A picture that was added there since is in no draft yet.
    var added = Array.isArray(fields.pictures) && fields.pictures.length > 0 && pictures(fields.pictures) !== pictures(had);
    var words = NEW_TASK_WORDS.filter(function (name) { return typeof fields[name] === "string" && fields[name].trim() !== ""; });
    if (!added && (words.length === 0 || (words.length === 1 && words[0] === "body" && fields.body.trim() === String(edits.words || "").trim()))) return edits.mine || null;
    // Put back in the draft already, and not changed since: they stand in it still.
    if (edits.mine && edits.mine.back === true && !added && NEW_TASK_WORDS.every(function (name) { return (fields[name] || "") === (edits.mine[name] || ""); })) return edits.mine;
    var mine = {};
    for (var name of words) mine[name] = fields[name];
    if (fields.pictures) mine.pictures = fields.pictures;
    mine.kept = newTaskKeeps();
    return mine;
  }
  // The words as they are kept for this form. Of a To do the first time: what was kept before is put by, and the To do's own stand, kept at once so that a
  // draft of pi's or another project finds them. The words of a To do on a form of no To do lead back to it, unless nobody changed them.
  function newTaskOpen() {
    // Another person's changed drafts are no one's to find in this tab, whatever is opened first.
    newTaskLefts();
    var fields = newTaskUndraft(newTaskKept()), asking = newTaskAsking();
    var putBy = function (raw) {
      newTaskClear();
      newTaskAside = raw;
      newTaskOf = asking;
      newTaskFresh = asking !== null;
    };
    if (newTaskTodo === null) {
      if (fields === null || newTaskOf === null) return fields;
      var now = new URLSearchParams(location.search);
      // Nobody knows now whether it still waits, so its words stay its own.
      if (newTaskForm.getAttribute("data-nt-todo-unread") !== null) return fields;
      if (newTaskFresh) { newTaskForget(); return newTaskOpen(); }
      var todo = newTaskOf.split(":")[0], named = (now.get("todo") || "").split(":")[0];
      // That To do is over, or asks something else since: the words go on as any other's.
      if (named === todo) { newTaskOf = null; newTaskKeep(fields, fields.draft); return fields; }
      // A draft of pi's that was not asked for from it is another task: the To do's words wait until that one is made or given up.
      if (now.get("draft") !== null && now.get("draft") !== newTaskAsked) { putBy(newTaskRaw()); newTaskKeep({}, null); return null; }
      // The address names another To do, which is over: these are not its words, and its project is not theirs.
      if (named !== "") now = new URLSearchParams();
      // pi's draft was made of what it asked then, so it says which asking that was.
      now.set("todo", now.get("draft") !== null ? newTaskOf : todo);
      location.replace("/tasks/new?" + now.toString());
      return fields;
    }
    // The words the person changed stand for the asking they read. Unchanged ones are the To do's own, as it has them now: a step may be done since.
    var drawn = NEW_TASK_WORDS.some(function (name) { var el = newTaskField(name); return el && el.value !== ""; });
    if (fields !== null && newTaskStands(newTaskOf) && (!newTaskFresh || !drawn || newTaskDraftId !== null)) return fields;
    var raw = newTaskOwned(newTaskRaw());
    // What they changed for this very To do may be put by under another's: it stands here again, and the others wait under it.
    for (var at = raw; at && at.aside; at = at.aside) {
      var own = at.aside;
      if (own.fresh === true || !newTaskStands(own.of)) continue;
      at.aside = own.aside;
      own.aside = newTaskOwned(raw);
      newTaskStore(own);
      newTaskClear();
      return newTaskKept();
    }
    // Words for what this To do asked before are for nothing it asks now, and lead to no To do any more.
    if (raw && typeof raw.of === "string" && raw.of.split(":")[0] === newTaskTodo) delete raw.of;
    putBy(raw);
    newTaskKeep(newTaskFields(newTaskForm, NEW_TASK_WORDS), null);
    return newTaskKept();
  }
  // Whether the form holds nothing but the words the draft was asked for with: no title, no line of Done when, no option, the start
  // as it was, and the project, the repository and the automation the draft came with.
  function newTaskUntouched() {
    for (var name of ["title", "doneWhen"]) {
      var el = newTaskField(name);
      if (el && (name === "doneWhen" && newTaskBack ? newTaskBackLess(el.value) : el.value).trim() !== "") return false;
    }
    var now = new URLSearchParams(location.search);
    if (picsBusy(picsOf(newTaskForm)) > 0) return false;
    if (newTaskOwn() || now.get("automation") || now.get("options") || now.get("repository") || now.get("folder") || now.get("project")) return false;
    return !newTaskWords || newTaskWords.value.trim() === newTaskWords.defaultValue.trim();
  }
  // pi is done. The form is drawn anew with the draft in it, by itself only where nothing was written or set meanwhile and no
  // preview is open; else the person is told it is there, and opens it when they like. By itself only as the news arrives: a
  // page that was drawn with it already has nothing to load. It is said at the top, where pi was seen at it, and once more
  // right above what is set for the task, which stands beside or far below that.
  function newTaskDrafted(arrived) {
    var had = newTaskForm ? newTaskForm.querySelector("[data-nt-ready-here]") : null;
    if (had) had.parentNode.removeChild(had);
    var ready = typeof document.querySelector === "function" ? document.querySelector("template[data-nt-ready]") : null;
    if (!ready || !ready.content || !newTaskForm || newTaskDraftId !== null) return;
    if (arrived && newTaskUntouched() && (!slot || slot.hidden)) { location.reload(); return; }
    outside(function () { ready.parentNode.appendChild(ready.content.cloneNode(true)); });
    var fold = newTaskForm.querySelector("[data-nt-sets]");
    if (!fold) return;
    var here = document.createElement("div");
    here.setAttribute("data-nt-ready-here", "");
    here.appendChild(ready.content.cloneNode(true));
    fold.parentNode.insertBefore(here, fold);
  }
  // Away from a draft, to write the task by hand or to have it drafted again: the person's own words go along, what they had written
  // before it came, and what they set (\`bare\` for another repository, where no option of theirs holds). pi's text never does. The
  // draft stays at its own address, and what they changed in it with it.
  function newTaskLeaveDraft(bare) {
    if (newTaskDraftId === null) return;
    var mine = newTaskMine || {};
    var goes = newTaskFields(newTaskForm, bare ? [] : NEW_TASK_OPTIONS);
    if (mine.title) goes.title = mine.title;
    if (mine.doneWhen) goes.doneWhen = mine.doneWhen;
    // What this tab had put by for a draft it did not ask for goes back whole: its words with its pictures, and none of the draft's.
    var words = newTaskWords ? newTaskWords.value : "", said = Boolean(newTaskWords) && words !== newTaskWords.defaultValue;
    var own = !said && mine.pictures !== undefined && mine.back !== true;
    goes.body = said ? words : mine.body || (own ? "" : words);
    if (own) delete goes.pictures;
    if (own && mine.pictures.length > 0) goes.pictures = mine.pictures;
    // The draft's box was changed, so its words go along and the person's own of before stay at the draft.
    newTaskLeaveAs(Object.assign({ fields: newTaskAll(), draft: newTaskDraftKept() }, newTaskKeeps()), { stays: said && mine.body ? { body: mine.body, kept: mine.kept } : null });
    // What was said of the draft is said of no words of their own.
    if (mine.title || mine.doneWhen || (!said && mine.body)) newTaskTakes(said ? null : mine.kept);
    else newTaskSent = null;
    newTaskKeep(goes, null);
  }
  // A text as a forge reads it (task-draft.mjs \`asForge\`), to find a marked phrase in.
  function newTaskRead(text) {
    return String(text).replace(/[\\p{Default_Ignorable_Code_Point}\\p{Cf}]/gu, "").replace(/&(?:#0*64|#x0*40|commat);/gi, "@").replace(/&(?:#0*35|#x0*23|num);/gi, "#").replace(/&(?:nbsp|#160|#x0*a0);/gi, " ").replace(/\\s+/g, " ").toLowerCase();
  }
  // A phrase that is in no field any more is marked no more, and one that is back is.
  function newTaskMarks() {
    if (!newTaskForm) return;
    var all = NEW_TASK_WORDS.map(function (name) { var el = newTaskField(name); return el ? el.value : ""; }).join("\\n");
    var text = newTaskRead(all + "\\n" + all.replace(/<!--[\\s\\S]*?-->/g, " "));
    for (var box of newTaskForm.querySelectorAll("[data-nt-mark]")) {
      var list = box.querySelector("[data-nt-marks]");
      var phrases = [];
      try { phrases = JSON.parse(list.getAttribute("data-nt-marks")); } catch (e) { continue; }
      var left = phrases.filter(function (phrase) { return text.indexOf(newTaskRead(phrase)) >= 0; });
      box.hidden = left.length === 0;
      list.textContent = "";
      for (var i = 0; i < left.length; i++) {
        if (i > 0) list.appendChild(document.createTextNode(i === left.length - 1 ? " and " : ", "));
        list.appendChild(document.createElement("b")).textContent = left[i];
      }
    }
  }
  // ---- Looks like one you have (issue #1698) ----
  // Asked after each pause in the typing: first of what pi-dispatch keeps itself, which is there at once, then with the forge. One question at a time,
  // and the words as they are when it is asked. What it shows is the server's. It never takes the focus, and the field a person is in stays where it is.
  var newTaskSame = newTaskForm ? newTaskForm.querySelector("[data-nt-same]") : null;
  var newTaskSameOpen = [], newTaskSameShown = [], newTaskNot = [];
  var newTaskSameTimer = null, newTaskSameAsked = null, newTaskSameStop = null;
  // The one that was fixed and came back: \`one\` as its row names it, \`used\` once the person takes what was tried along, and \`of\` the draft whose Done when has its line.
  var newTaskBack = null;
  function newTaskSameWords() {
    var of = function (name) { var el = newTaskField(name); return el ? el.value : ""; };
    // With pi's draft in the form the person's own words stand apart from the fields, and both say what it is.
    var words = [newTaskWords && newTaskWords !== newTaskField("body") ? newTaskWords.value : "", of("body"), of("doneWhen")].filter(function (text) { return text.trim() !== ""; });
    var asked = { project: of("project"), title: of("title").slice(0, 1000), body: words.join("\\n\\n").slice(0, 16000), not: newTaskNot };
    if (newTaskField("repository")) asked.repository = of("repository");
    return asked;
  }
  function newTaskSameDraw(got) {
    if (!newTaskSame || newTaskSame.innerHTML === got.html) return;
    samePut(newTaskSame, got.html, function () {
      newTaskSame.hidden = got.html === "";
      newTaskSameShown = got.refs;
      newTaskSameOpen = got.open;
    }, function () { return newTaskSame.querySelector("h2[tabindex], [data-nt-head]") || newTaskField("title"); });
  }
  // The lines of the part in their place, of either form, and what else changes with them (\`also\`). The field a person is in stays where it is on the screen.
  // With the focus on one of its own buttons, that one keeps it. Where it went, the head of what one that came back opened gets it, else the title
  // (\`other\`), and never another button: a key pressed then would do what nobody read.
  function samePut(lines, html, also, other) {
    var at = document.activeElement, kept = at && at !== document.body && typeof at.getBoundingClientRect === "function" && !lines.contains(at) ? at : null;
    var before = kept ? kept.getBoundingClientRect().top : 0;
    var on = at && lines.contains(at) ? sameKey(at) : null;
    // What a person opened stays open. Beside an open preview only the task it is about stays, also where one answer left it out, and Cancel gives the focus to
    // its button as it is drawn now, else to the title.
    var line = lines.querySelector("details"), opened = line !== null && line.open;
    var asks = slotForm && slotForm.id === "wn-add" ? slotOpener : null;
    lines.innerHTML = html;
    line = lines.querySelector("details");
    if (asks !== null) {
      var same = sameFind(lines, sameKey(asks));
      askedBy(same ? closestOf(same, "li") : null);
      if (same) { slotOpener = same; opened = true; }
      slotCardEl = same ? slotForm : newTaskField("title");
    }
    if (opened && line) line.open = true;
    also();
    var moved = kept ? kept.getBoundingClientRect().top - before : 0;
    if (moved !== 0 && typeof window.scrollBy === "function") window.scrollBy(0, moved);
    if (on === null) return;
    var to = sameFind(lines, on) || other();
    if (to) to.focus({ preventScroll: true });
  }
  // What a button or a link of the part is: the task it adds to or uses, where it leads, Not the same, or the one that came back, and of a goal the task it is about.
  function sameKey(el) {
    var li = el.closest("li");
    return [el.tagName, li && li.getAttribute("data-goal-of"), el.hasAttribute("data-nt-not"), el.hasAttribute("data-nt-back-off")].concat(["value", "href", "data-nt-back", "data-goal-use", "data-goal-back"].map(function (name) { return el.getAttribute(name); })).join(" ");
  }
  function sameFind(lines, key) { return Array.prototype.filter.call(lines.querySelectorAll("button, a, summary"), function (el) { return sameKey(el) === key; })[0] || null; }
  function newTaskSameAsk(leaves) {
    // While one that came back is looked at, or goes along, that is what stands here.
    if (newTaskBack) return newTaskBackAsk();
    var asked = newTaskSameWords(), key = JSON.stringify(asked);
    if (key === newTaskSameAsked) return;
    newTaskSameAsked = key;
    if (newTaskSameStop) newTaskSameStop.abort();
    if (asked.title.trim() === "" && asked.body === "") { newTaskSameDraw({ html: "", refs: [], open: [] }); return; }
    var stop = typeof AbortController === "function" ? new AbortController() : null;
    newTaskSameStop = stop;
    // An answer to words that were changed since is dropped, as is one that is none.
    var send = function (forge) {
      return post("/api/same-tasks", Object.assign({}, asked, { forge: forge, short: newTaskSame.hasAttribute("data-nt-short") }), true, stop ? stop.signal : null).then(function (r) {
        if (key !== newTaskSameAsked || !r.ok || !r.body || typeof r.body.html !== "string") return null;
        return { html: r.body.html, refs: Array.isArray(r.body.refs) ? r.body.refs : [], open: Array.isArray(r.body.open) ? r.body.open : [] };
      }, function () { return null; });
    };
    send(false).then(function (first) {
      if (first === null) return;
      // Where something stands already it stays until the forge has answered too: what only the forge knows would else go and come back.
      if (newTaskSame.hidden || leaves === true) newTaskSameDraw(first);
      return send(true).then(function (whole) { if (key === newTaskSameAsked) newTaskSameDraw(whole || first); });
    });
  }
  function newTaskSameSoon(ms) {
    if (!newTaskSame) return;
    if (newTaskSameTimer !== null) clearTimeout(newTaskSameTimer);
    newTaskSameTimer = setTimeout(function () { newTaskSameTimer = null; newTaskSameAsk(); }, ms);
  }
  // It came back: what was tried of it, and once it is used the line that says so. One the project does not have any more goes, and so does its line.
  function newTaskBackAsk() {
    var asked = { project: newTaskField("project").value, back: newTaskBack.one, used: newTaskBack.used, short: newTaskSame.hasAttribute("data-nt-short") }, key = JSON.stringify(asked);
    if (key === newTaskSameAsked) return;
    newTaskSameAsked = key;
    if (newTaskSameStop) newTaskSameStop.abort();
    post("/api/same-tasks", asked, true).then(function (r) {
      if (key !== newTaskSameAsked) return;
      if (r.ok && r.body && typeof r.body.html === "string") return newTaskSameDraw({ html: r.body.html, refs: [], open: [] });
      if (r.status === 400 || r.status === 403) return newTaskBackOff();
      newTaskSameAsked = null;
    }, function () { if (key === newTaskSameAsked) newTaskSameAsked = null; });
  }
  // Its line under Done when is the console's own, so it is no word of the person's.
  var BACK_DONE = ${JSON.stringify(CAME_BACK_DONE)};
  function newTaskBackLess(text) { return text.split("\\n").filter(function (line) { return line.trim() !== BACK_DONE; }).join("\\n"); }
  // Its line under Done when, once for the words that stand there: a person may change it, and then it stays changed.
  function newTaskBackLine() {
    var el = newTaskField("doneWhen"), of = newTaskDraftId || "";
    if (!el || newTaskBack.of === of) return;
    newTaskBack.of = of;
    if (el.value.split("\\n").some(function (line) { return line.trim() === BACK_DONE; })) return;
    el.value = (el.value.trim() === "" ? "" : el.value.replace(/\\s+$/, "") + "\\n") + BACK_DONE;
  }
  function newTaskBackUse() {
    newTaskBack = { one: newTaskBack.one, used: true };
    newTaskChanged();
    newTaskBackLine();
    newTaskKeep(newTaskAll(), newTaskDraftKept());
    newTaskReadings();
    newTaskMarks();
    newTaskSameAsk();
  }
  function newTaskBackOff() {
    var used = newTaskBack && newTaskBack.used, el = newTaskField("doneWhen"), third = newTaskField("third");
    newTaskBack = null;
    if (third) third.value = "";
    if (used && el) el.value = newTaskBackLess(el.value);
    newTaskKeep(newTaskAll(), newTaskDraftKept());
    newTaskReadings();
    newTaskMarks();
    newTaskSameAsked = null;
    newTaskSameAsk(true);
  }
  // Not the same: those shown go and are not shown again for this task, and others may come in their place.
  function newTaskNotSame() {
    newTaskBack = null;
    newTaskNot = newTaskNot.concat(newTaskSameShown).slice(-20);
    newTaskSameDraw({ html: "", refs: [], open: [] });
    newTaskKeep(newTaskAll(), newTaskDraftKept());
    var on = newTaskField("title");
    if (on && typeof on.focus === "function") try { on.focus({ preventScroll: true }); } catch (e) { /* the focus stays on the page */ }
    newTaskSameSoon(0);
  }
  if (newTaskForm) {
    var draft = newTaskOpen();
    var asideBox = newTaskForm.querySelector("[data-nt-aside]");
    if (asideBox && newTaskAside) asideBox.hidden = false;
    var picturesPart = picsOf(newTaskForm), picturesOf = picturesPart ? picturesPart.getAttribute("data-pics-of") : null;
    var picturesGiven = picturesOf === null ? [] : JSON.parse(picturesPart.getAttribute("data-pics-given"));
    // A draft opened in another tab, or by another operator, comes with the pictures it was asked for with, or with none. While pi is at it, the words
    // here are this tab's where it has any, and so are the pictures.
    var had = draft !== null && (Boolean(draft.pictures) || NEW_TASK_WORDS.some(function (name) { return typeof draft[name] === "string" && draft[name].trim() !== ""; }));
    var picturesTheirs = picturesOf !== null && newTaskAsked !== picturesOf && (newTaskDraftId !== null || !had);
    // What was changed in it waits at the draft, also where nothing of the person's own is kept.
    if (newTaskDraftId !== null && !draft && newTaskLeftOf(newTaskDraftId)) draft = {};
    if (newTaskDraftId !== null && draft) {
      var edits = draft.draft && draft.draft.of === newTaskDraftId ? draft.draft : null;
      // Back at a draft the person left: as they left it.
      var left = edits ? null : newTaskLeftOf(newTaskDraftId);
      // What was written in New task since is put by for it in turn, and not what was put by when it was left (issue #1881).
      if (left) { edits = Object.assign({}, left.draft, { mine: newTaskSince(draft, left.draft, left.fields && left.fields.pictures) }); draft = left.fields; newTaskTakes(left); }
      if (edits) {
        picturesTheirs = false;
        newTaskMine = edits.mine && typeof edits.mine === "object" ? edits.mine : null;
        newTaskDraftFresh = edits.fresh === true;
        if (newTaskWords && typeof edits.words === "string") newTaskWords.value = edits.words;
      } else {
        // Kept from before this draft came: what they wrote is put by, and what they set is set here too.
        var wrote = draft.draft ? draft.draft.mine : draft;
        // The line It came back put under Done when is the console's own (issue #1698): with that alone they wrote nothing there.
        if (wrote && typeof wrote.doneWhen === "string" && newTaskBackLess(wrote.doneWhen).trim() === "") wrote = Object.assign({}, wrote, { doneWhen: "" });
        var some = Boolean(wrote) && NEW_TASK_WORDS.some(function (name) { return (wrote[name] || "").trim() !== ""; });
        var other = some && Boolean(newTaskWords) && (wrote.body || "").trim() !== newTaskWords.value.trim();
        // Where they wrote other words than this draft was asked for with, the pictures here are of those, whoever asked for the draft.
        if (picturesOf !== null && other) picturesTheirs = true;
        var putBy = wrote ? wrote.pictures || draft.pictures || [] : [];
        if (wrote && (other || (picturesTheirs && putBy.length > 0) || (wrote.title || "").trim() !== "" || (wrote.doneWhen || "").trim() !== "")) newTaskMine = { title: wrote.title, body: wrote.body, doneWhen: wrote.doneWhen };
        if (picturesTheirs && newTaskMine) newTaskMine.pictures = putBy;
        // What was said of their words is not said of a draft they did not ask for with them, and no draft was sent yet.
        if (newTaskMine) newTaskMine.kept = newTaskKeeps();
        if (newTaskAsked !== newTaskDraftId) newTaskTakes(null);
        else newTaskSent = null;
        var set = {};
        for (var ns of NEW_TASK_OPTIONS.concat(["start", "uncommitted", "goal", "pictures"])) if (draft[ns] !== undefined) set[ns] = draft[ns];
        draft = set;
      }
      var mineBox = newTaskForm.querySelector("[data-nt-mine]");
      if (mineBox && newTaskMine && newTaskMine.back !== true) mineBox.hidden = false;
    }
    if (draft) {
      for (var nf of NEW_TASK_WORDS.concat(NEW_TASK_OPTIONS)) {
        var field = newTaskField(nf);
        if (field && typeof draft[nf] === "string") field.value = draft[nf];
        else if (!field && typeof draft[nf] === "string") newTaskRest[nf] = draft[nf];
      }
      var startBox = newTaskField("start");
      if (startBox && draft.start === false) startBox.checked = false;
      if (!startBox && draft.start === false) newTaskRest.start = false;
      var alongBox = newTaskField("uncommitted");
      if (alongBox && draft.uncommitted === true) alongBox.checked = true;
      // A goal that is over since, or another project's list, does not have it: then the one that fits stays.
      var aimed = newTaskForm.querySelector('select[name="goal"]');
      if (typeof draft.goal === "string") {
        if (!aimed) newTaskRest.goal = draft.goal;
        else if (Array.prototype.some.call(aimed.querySelectorAll("option"), function (o) { return o.value === draft.goal; })) aimed.value = draft.goal;
      }
      picsSet(picturesPart, picturesTheirs ? picturesGiven : draft.pictures);
      if (picturesTheirs || edits) newTaskAsked = picturesOf;
      if (newTaskDraftId !== null) newTaskKeep(newTaskAll(), newTaskDraftKept());
    }
    if (!draft && picturesTheirs) { picsSet(picturesPart, picturesGiven); newTaskAsked = picturesOf; }
    // pi's draft writes Done when anew: the line of one that came back goes under it too.
    if (newTaskBack) { newTaskBackLine(); newTaskKeep(newTaskAll(), newTaskDraftKept()); }
    newTaskForm.addEventListener("input", function (ev) {
      // Another project or repository changes no word: the form is drawn for it with what stands in this one.
      if (ev && ev.target && typeof ev.target.getAttribute === "function" && ev.target.getAttribute("data-new-task-go") !== null) return;
      newTaskChanged();
      // A title is one line, however it was pasted.
      var title = ev && ev.target && ev.target.name === "title" ? ev.target : null;
      if (title && /[\\r\\n]/.test(title.value)) title.value = title.value.replace(/\\s*[\\r\\n]+\\s*/g, " ");
      newTaskKeep(newTaskAll(), newTaskDraftKept());
      newTaskReadings();
      newTaskMarks();
      newTaskSameSoon(500);
    });
    newTaskForm.addEventListener("keydown", function (ev) {
      // Its field wraps, so Enter there does what it does in any field of one line: it asks for the preview.
      if (!ev || ev.key !== "Enter" || ev.isComposing || !ev.target || ev.target.name !== "title") return;
      ev.preventDefault();
      if (typeof newTaskForm.requestSubmit === "function") newTaskForm.requestSubmit(newTaskForm.querySelector("[data-enter]") || undefined);
    });
    if (picturesPart) picturesPart.hidden = false;
    var chips = newTaskForm.querySelector("[data-nt-starts]");
    if (chips) chips.hidden = false;
    newTaskReadings();
    newTaskMarks();
    newTaskDrafted(false);
    newTaskSameSoon(0);
    // The first thing a person writes: the words where there are none yet, else the title. Not where a change was just made: what was
    // done is read first (\`landDone\`).
    var first = newTaskForm.querySelector((draft && draft.body) || (newTaskWords && newTaskWords.value !== "") ? '[name="title"]' : '[name="body"]');
    if (first && typeof first.focus === "function" && !landed) try { first.focus({ preventScroll: true }); } catch (e) { /* the focus stays on the page */ }
  }
  // Another project, repository or automation: the server draws the form for it. The words go along, and the start; the options were the
  // automation's that is left behind, so they do not.
  document.addEventListener("change", function (ev) {
    var list = ev && ev.target && typeof ev.target.getAttribute === "function" ? ev.target : null;
    var go = list ? list.getAttribute("data-new-task-go") : null;
    if (go === null) return;
    if (list.value === "") return;
    var now = new URLSearchParams(location.search);
    // One at work stays named whatever is picked, with its Stop: it is paid for. One that is open is for its own repository.
    var named = now.get("draft");
    var stays = named !== null && (go === "automation" || newTaskDraftId === null);
    // Where none was picked, the options wait for this one.
    var waits = go === "automation" && newTaskForm && !newTaskField("automation");
    if (!waits) newTaskRest = { start: newTaskRest.start, goal: newTaskRest.goal };
    if (newTaskDraftId !== null && !stays) newTaskLeaveDraft(true);
    else if (newTaskForm) newTaskKeep(newTaskFields(newTaskForm, waits ? NEW_TASK_WORDS.concat(NEW_TASK_OPTIONS) : NEW_TASK_WORDS), stays ? newTaskDraftKept() : null);
    var to = new URLSearchParams();
    if (stays) to.set("draft", named);
    // The To do it is made from goes along to another project or repository, as its words do.
    // Where nothing was picked yet there is no form to say it.
    var of = newTaskForm ? newTaskTodo : now.get("todo");
    if (of !== null) to.set("todo", stays && (now.get("todo") || "").split(":")[0] === of ? now.get("todo") : of);
    if (go !== "project" && now.get("project")) to.set("project", now.get("project"));
    var project = newTaskForm ? newTaskField("project") : null;
    if (go !== "project" && project) to.set("project", project.value);
    var repository = newTaskForm ? newTaskField("repository") : null;
    if (go === "automation" && repository) to.set("repository", repository.value);
    // A folder is named by its place in the project, so its path is in no address.
    var folder = go === "repository" ? /^folder:([1-9][0-9]{0,2})$/.exec(list.value) : null;
    if (folder) to.set("folder", folder[1]);
    else to.set(go, go === "automation" ? String(Number(list.value) + 1) : list.value);
    location.assign("/tasks/new?" + to.toString());
  });
  // Issue #1707: a goal's form (the WorkGoalTasksCalm card). Its eight rows are drawn, those past the ones shown hidden and left out of
  // what is sent; Add a task shows the next, Take out empties one and moves the rest up, Up and Down swap two, and what each needs is
  // carried along by its number. What the form says of its tasks is goalSaid's, which the server draws it with too. The words go along
  // in this tab's own storage, never in an address: to another project, and to a draft that is asked for. pi's own never go along.
  var goalSaid = ${goalSaid.toString()};
  var goalForm = typeof document.querySelector === "function" ? document.querySelector("form[data-goal]") : null;
  // A plan opened from a goal keeps its words apart from any other: another goal's would stand in for its own.
  var GOAL_OF = goalForm ? goalForm.getAttribute("data-goal-of") : null;
  var goalFacts = goalForm ? JSON.parse(goalForm.getAttribute("data-goal-facts")) : null;
  var goalDraftId = goalForm ? goalForm.getAttribute("data-goal-draft") : null;
  // The tasks the person had written themselves when this draft came in their place, until they put them back.
  var goalMine = null;
  var GOAL_KEY = "pd-goal" + (GOAL_OF ? ":" + GOAL_OF : "");
  var GOAL_PICKS = ["aim", "helps"];
  function goalForget() { try { sessionStorage.removeItem(GOAL_KEY); } catch (e) { /* nothing was kept */ } }
  function goalRows() { return goalForm ? Array.prototype.slice.call(goalForm.querySelectorAll("li[data-goal-task]")) : []; }
  function goalShown() { return goalRows().filter(function (li) { return !li.hidden; }); }
  function goalNamed(of, name) { return of.querySelector('[name="' + name + '"]'); }
  function goalRead(n) {
    var li = goalRows()[n - 1];
    var needs = [];
    for (var k = 1; k < n; k++) { var box = goalNamed(li, "needs" + n + "-" + k); if (box && box.checked) needs.push(k); }
    return { title: goalNamed(li, "title" + n).value, repo: goalNamed(li, "repository" + n).value, text: goalNamed(li, "text" + n).value, needs: needs, days: Number(li.getAttribute("data-days")) || null, pictures: picsRead(picsOf(li)), use: li.getAttribute("data-use") || "", back: JSON.parse(li.getAttribute("data-back") || "null") };
  }
  function goalWrite(n, v) {
    var li = goalRows()[n - 1];
    goalNamed(li, "title" + n).value = v.title;
    var repo = goalNamed(li, "repository" + n);
    if (v.repo && Array.prototype.some.call(repo.querySelectorAll("option"), function (o) { return o.value === v.repo; })) repo.value = v.repo;
    goalNamed(li, "text" + n).value = v.text;
    for (var k = 1; k < n; k++) { var box = goalNamed(li, "needs" + n + "-" + k); if (box) box.checked = v.needs.indexOf(k) >= 0; }
    if (v.days) li.setAttribute("data-days", String(v.days)); else li.removeAttribute("data-days");
    picsSet(picsOf(li), v.pictures);
    goalChoose(li, v.use, v.back);
  }
  // Issue #1698: the issue that takes a task's place, or the one it came back from. Its row holds it, so it moves with the task.
  function goalChoose(li, use, back) {
    if (use) li.setAttribute("data-use", use); else li.removeAttribute("data-use");
    if (back && !use) li.setAttribute("data-back", JSON.stringify(back)); else li.removeAttribute("data-back");
  }
  // The pictures still on their way go with their task: \`to(n)\` where task n goes, or 0 where it goes away.
  function goalPics(to) {
    var parts = goalRows().map(picsOf);
    picsWay.forEach(function (way) { var at = parts.indexOf(way.box); if (at >= 0) way.box = parts[to(at + 1) - 1] || null; });
  }
  function goalShow(li, on) {
    li.hidden = !on;
    var controls = li.querySelectorAll("textarea, select, input");
    for (var i = 0; i < controls.length; i++) controls[i].disabled = !on;
  }
  function goalAll() { return goalShown().map(function (_, i) { return goalRead(i + 1); }); }
  function goalBlank() { return { title: "", repo: "", text: "", needs: [], days: null, pictures: [], use: "", back: null }; }
  // The rows as \`tasks\` has them, one at least.
  function goalFill(tasks) {
    var rows = goalRows();
    rows.forEach(function (li, i) { goalShow(li, i < Math.max(1, tasks.length)); goalWrite(i + 1, tasks[i] || goalBlank()); });
  }
  function goalKeptTask(one, i) {
    var v = one && typeof one === "object" ? one : {};
    return { title: String(v.title || ""), repo: String(v.repo || ""), text: String(v.text || ""), needs: Array.isArray(v.needs) ? v.needs.filter(function (k) { return k >= 1 && k <= i; }) : [], days: Number(v.days) > 0 ? Number(v.days) : null, pictures: picsKept(v.pictures), use: typeof v.use === "string" ? v.use : "", back: v.back && typeof v.back === "object" ? v.back : null };
  }
  function goalKeptTasks(list) { return Array.isArray(list) ? list.slice(0, goalRows().length).map(goalKeptTask) : null; }
  function goalWrote(tasks) { return Array.isArray(tasks) && tasks.some(function (t) { return t.title.trim() !== "" || t.text.trim() !== "" || t.pictures.length > 0; }); }
  function goalTag(name, of, words) { var el = document.createElement(name); if (words !== undefined) el.textContent = words; of.appendChild(el); return el; }
  function goalSay() {
    if (!goalForm) return;
    var rows = goalRows(), tasks = goalAll();
    var said = goalSaid(goalFacts, tasks.map(function (t, i) { var repo = goalNamed(rows[i], "repository" + (i + 1)); return { title: t.title, repo: repo.options[repo.selectedIndex].textContent, needs: t.needs, days: t.days, use: t.use.slice(t.use.lastIndexOf("/") + 1) }; }), goalNamed(goalForm, "by").value);
    var say = function (of, sel, words) { var el = of.querySelector(sel); if (el && el.textContent !== words) el.textContent = words; };
    rows.forEach(function (li, i) {
      if (i < tasks.length) {
        say(li, "[data-goal-title]", tasks[i].title.trim() || ${JSON.stringify(GOAL_UNTITLED)});
        say(li, "[data-goal-small]", said.rows[i].small);
        say(li, "[data-goal-lane]", said.rows[i].lane);
      }
      var off = { up: i === 0, down: i >= tasks.length - 1, out: tasks.length < 2 };
      for (var op in off) { var b = li.querySelector('[data-goal-op="' + op + '"]'); if (b) b.disabled = off[op]; }
    });
    goalSameNames(tasks);
    say(goalForm, "[data-goal-count]", said.count);
    say(goalForm, '[data-goal-op="all"]', said.texts);
    say(goalForm, "[data-goal-create]", said.create);
    var add = goalForm.querySelector('[data-goal-op="add"]');
    if (add) add.hidden = tasks.length >= rows.length;
    // The steps are as many as they were drawn: only their words follow the tasks.
    var steps = goalForm.querySelectorAll("[data-goal-steps] li > span");
    said.steps.forEach(function (step, i) {
      if (!steps[i]) return;
      say(steps[i], "b", step.title);
      say(steps[i], "small", step.small || "");
    });
    var ord = goalForm.querySelector("[data-goal-order]");
    if (ord) {
      ord.hidden = said.order === null;
      var flag = goalForm.querySelector("template[data-goal-flag]");
      ord.textContent = "";
      (said.order ? said.order.columns : []).forEach(function (column) {
        var li = goalTag("li", ord);
        column.forEach(function (t) { var span = goalTag("span", li); goalTag("b", span, String(t.n)); span.appendChild(document.createTextNode(t.title)); });
      });
      if (said.order && said.order.end) {
        var last = goalTag("li", ord);
        last.className = said.order.end.late ? "ord-e ord-e--late" : "ord-e";
        var cell = goalTag("span", last);
        if (flag && flag.content) cell.appendChild(flag.content.cloneNode(true));
        goalTag("b", cell, said.order.end.day);
        cell.appendChild(document.createTextNode(said.order.end.say));
      }
    }
    // Tasks of a goal there is make no new one, so there is none to help another.
    var aim = goalNamed(goalForm, "aim");
    var helps = goalForm.querySelector('[data-nt-when="new-goal"]');
    if (aim && helps) helps.hidden = aim.value !== "";
    for (var line of goalForm.querySelectorAll("details[data-set-of]")) {
      var list = line.querySelector("select");
      if (list) say(line, "[data-set-now]", list.options[list.selectedIndex].textContent);
    }
  }
  // ---- Tasks of the goal that look like ones there are (issue #1698) ----
  // Each task is looked at by itself, once for the words it has: first of what pi-dispatch keeps itself, all of them, and then with the forge of its own
  // repository, one at a time. What was found is kept in this page by those words, so a task that moves asks nobody again. It never takes the focus.
  var goalSame = goalForm ? goalForm.querySelector("[data-goal-same]") : null;
  var GOAL_SAME = ${JSON.stringify(GOAL_SAME_WORDS)};
  var goalFound = {}, goalStood = {}, goalFailed = {}, goalNot = [], goalSameShown = [], goalSameOpen = [], goalSameTimer = null, goalLook = null;
  function goalQuestion(t) {
    var asked = { project: goalNamed(goalForm, "project").value, repository: t.repo, goal: true };
    if (t.use) asked.use = t.use;
    else if (t.back) { asked.back = t.back; asked.used = true; }
    else { asked.title = t.title.slice(0, 1000); asked.body = t.text.slice(0, 16000); }
    return asked;
  }
  function goalKeyOf(t) { return JSON.stringify(goalQuestion(t)); }
  function goalSays(t) { return t.use !== "" || t.back !== null || t.title.trim() !== "" || t.text.trim() !== ""; }
  // What to ask next: what a chosen one is, then what is kept here of each, then the forge.
  function goalSameNext() {
    if (!goalSame || goalLook) return;
    var open = goalAll().filter(goalSays).filter(function (t) { return !goalFailed[goalKeyOf(t)]; });
    var of = function (test) { return open.filter(test)[0]; };
    var t = of(function (one) { return (one.use || one.back) && !goalFound[goalKeyOf(one)]; }) || of(function (one) { return !goalFound[goalKeyOf(one)]; }) || of(function (one) { return goalFound[goalKeyOf(one)].half; });
    if (!t) return;
    var asked = goalQuestion(t), key = JSON.stringify(asked), chosen = Boolean(t.use || t.back), had = goalFound[key];
    var look = goalLook = { key: key, stop: typeof AbortController === "function" ? new AbortController() : null };
    var next = function () { if (goalLook === look) { goalLook = null; goalSameNext(); } };
    post("/api/same-tasks", chosen ? asked : Object.assign({}, asked, { not: goalNot, forge: Boolean(had) }), true, look.stop ? look.stop.signal : null).then(function (r) {
      if (goalLook !== look) return;
      if (r.ok && r.body && Array.isArray(r.body.rows)) goalFound[key] = { rows: r.body.rows, note: typeof r.body.note === "string" ? r.body.note : "", half: !chosen && !had };
      // Of another repository since, or of no project of this console: then the task is one of its own again.
      else if (chosen && (r.status === 400 || r.status === 403)) goalAll().forEach(function (one, i) { if (goalKeyOf(one) === key) goalUnchoose(i + 1); });
      // The forge did not answer: what is known here is what there is. Else it is asked again with the next word.
      else if (had) had.half = false;
      else goalFailed[key] = true;
      goalSameDraw();
      next();
    }, function () { if (goalLook === look) { if (had) had.half = false; else goalFailed[key] = true; goalSameDraw(); next(); } });
  }
  function goalSameSoon(ms) {
    if (!goalSame) return;
    if (goalSameTimer !== null) clearTimeout(goalSameTimer);
    goalSameTimer = setTimeout(function () {
      goalSameTimer = null;
      goalFailed = {};
      // A look for words that no task has any more ends, since nobody waits for it.
      if (goalLook && !goalAll().some(function (t) { return goalKeyOf(t) === goalLook.key; })) { var old = goalLook; goalLook = null; if (old.stop) old.stop.abort(); }
      goalSameDraw();
      goalSameNext();
    }, ms);
  }
  // The number each line's task has now, and the title of one that something was chosen for.
  function goalSameNames(tasks) {
    if (!goalSame) return;
    goalSame.querySelectorAll("li").forEach(function (li) {
      var n = Number(li.getAttribute("data-goal-of")), no = li.querySelector("[data-goal-no]"), called = li.querySelector("[data-goal-called]");
      var title = tasks[n - 1] ? tasks[n - 1].title.trim() || ${JSON.stringify(GOAL_UNTITLED)} : "";
      if (no && no.textContent !== String(n)) no.textContent = String(n);
      if (called && called.textContent !== title) called.textContent = title;
    });
  }
  function goalSameDraw() {
    if (!goalSame) return;
    var all = goalAll(), chosen = [], found = [], notes = [];
    all.forEach(function (t, i) {
      var got = goalSays(t) ? goalFound[goalKeyOf(t)] : null;
      if (t.use || t.back) { delete goalStood[i]; if (got && got.rows[0]) chosen.push({ n: i + 1, row: got.rows[0] }); return; }
      // Where something stands already it stays until the forge has answered too: what only the forge knows would else go and come back.
      if (!goalSays(t)) delete goalStood[i];
      else if (got && !got.half) goalStood[i] = got;
      else got = goalStood[i] || got;
      if (!got) return;
      // One that a person said is not the same, and one that a task goes to or came back from, is offered to no other.
      var row = got.rows.filter(function (r) { return goalNot.indexOf(r.ref) < 0 && !all.some(function (o) { return o.use === r.ref || (o.back && o.back.ref === r.ref); }); })[0];
      if (row) found.push({ n: i + 1, row: row });
      if (got.note && notes.indexOf(got.note) < 0) notes.push(got.note);
    });
    // The three that are closest, each once, in the order of the tasks.
    found.sort(function (a, b) { return b.row.score - a.row.score || a.n - b.n; });
    found = found.filter(function (f, i) { return found.findIndex(function (o) { return o.row.ref === f.row.ref; }) === i; }).slice(0, 3).sort(function (a, b) { return a.n - b.n; });
    goalSameShown = found.map(function (f) { return f.row.ref; });
    goalSameOpen = found.filter(function (f) { return f.row.open; }).map(function (f) { return f.row.ref; });
    var lines = goalSame.querySelector("[data-goal-same-rows]"), rows = chosen.concat(found);
    var html = rows.map(function (r) { return r.row.html; }).join("");
    var also = function () {
      goalSame.hidden = rows.length === 0 && notes.length === 0;
      lines.querySelectorAll("li").forEach(function (li, i) { li.setAttribute("data-goal-of", String(rows[i].n)); });
      goalSameNames(all);
      // Nothing found and a forge that did not answer: the note stands alone, since the title says that something looks the same.
      goalSame.querySelector("[data-goal-same-head]").hidden = rows.length === 0;
      goalSame.querySelector("[data-goal-same-title]").textContent = rows.length === 0 ? "" : found.length === 0 && chosen.length > 0 ? GOAL_SAME.chosen : all.length === 1 ? GOAL_SAME.alone : found.length < 2 ? GOAL_SAME.one : GOAL_SAME.some;
      goalSame.querySelector("[data-goal-not]").hidden = found.length === 0;
      var note = goalSame.querySelector("[data-goal-same-note]");
      note.textContent = (html.indexOf("data-goal-use=") < 0 ? [] : [GOAL_SAME.used]).concat(notes).join(" ");
      note.hidden = note.textContent === "";
    };
    if (goalSame.getAttribute("data-goal-drawn") === html) also();
    else { goalSame.setAttribute("data-goal-drawn", html); samePut(lines, html, also, goalSameFocus); }
  }
  // Where the focus goes when what had it is gone: the part's own title, or the first task where there is none.
  function goalSameFocus() { return goalSame.hidden || goalSame.querySelector("[data-goal-same-head]").hidden ? goalRows()[0].querySelector("summary") : goalSame.querySelector("[data-goal-same-title]"); }
  // One that came back has the line that a test fails without the fix, under its text's Done when: the console's own, which a person may change. What stands
  // there without list marks is a list no reader finds (issueLinesOf), and with this line under it that one would be the only one: so each line gets its mark,
  // and one that goes on under an entry the room that says so.
  var DONE_HEAD = new RegExp(${JSON.stringify(DONE_WHEN_HEADING.source)}, "iu");
  var textRows = ${textRows.toString()};
  function goalBackMore(text) {
    var whole = goalBackLess(text), read = textRows(whole), rows = read.rows, lines = whole.split("\\n"), entry = /^\\s*([-*+]|\\d{1,2}[.)])\\s/, heading = /^ {0,3}#{1,6}\\s/, at = -1, from = -1;
    // The first one with a list, else the first, and none in a comment or a block of code: as the task's own finish line is found (finish-line.mjs), by the same rows.
    for (var i = 0; i < rows.length && from < 0; i++) {
      if (rows[i].code || !DONE_HEAD.test(rows[i].text)) continue;
      var list = i + 1;
      while (list < rows.length && (rows[list].code || (!entry.test(rows[list].text) && !heading.test(rows[list].text)))) list++;
      // A sentence may lead it: what stands before the first mark is one, where it ends in a colon with no empty line in it.
      var lead = rows.slice(i + 1, list).filter(function (row) { return !row.code; }).map(function (row) { return row.text; }).join("\\n").trim();
      if (list < rows.length && entry.test(rows[list].text) && (lead === "" || (/:$/.test(lead) && !/\\n\\s*\\n/.test(lead)))) { at = i; from = list; } else if (at < 0) at = i;
    }
    // A block of code that is left open would take the line in, where nobody reads it.
    if (at < 0) return (whole.replace(/\\s+$/, "") + (read.open ? "\\n" + read.open : "") + "\\n\\nDone when\\n- " + BACK_DONE).replace(/^\\s+/, "");
    var end = at, marked = from >= 0, under = "", pad = "";
    for (var k = marked ? from : at + 1; k < rows.length; k++) {
      var said = rows[k].text;
      if (rows[k].code) {
        // One right under an entry goes with that entry. One before the first stays where it is, and one further down ends the list.
        if (!rows[k - 1].code) under = end === at ? "stays" : /^\\s/.test(said) ? "in" : end === k - 1 ? "moves" : "ends";
        if (under === "ends") break;
        if (under === "stays") continue;
        if (under === "moves" && said.trim() !== "") lines[k] = pad + lines[k];
        end = k;
        continue;
      }
      if (said.trim() === "") { if (!marked && end > at) break; continue; }
      if (heading.test(said)) break;
      if (entry.test(said)) pad = entry.exec(said)[0].replace(/\\S/g, " ");
      else if (!marked) { lines[k] = "- " + lines[k].trim(); pad = "  "; }
      else if (!/^\\s/.test(said)) {
        if (end !== k - 1) break;
        lines[k] = "  " + lines[k];
      }
      end = rows[k].last;
    }
    var close = read.open && end === rows.length - 1 ? [(under === "moves" ? pad : "") + read.open] : [];
    lines.splice.apply(lines, [end + 1, 0].concat(close, "- " + BACK_DONE));
    return lines.join("\\n");
  }
  function goalBackLess(text) {
    var lines = text.split("\\n"), left = lines.filter(function (line) { return line.replace(/^\\s*[-*+]\\s+/, "").trim() !== BACK_DONE; });
    if (left.length === lines.length) return text;
    var own = left.join("\\n").replace(/\\s+$/, ""), last = own.slice(own.lastIndexOf("\\n") + 1);
    return DONE_HEAD.test(last) ? own.slice(0, own.length - last.length).replace(/\\s+$/, "") : own;
  }
  // The task is one of its own again, without what was chosen for it.
  function goalUnchoose(n) {
    var li = goalRows()[n - 1], text = goalNamed(li, "text" + n);
    if (li.hasAttribute("data-back")) text.value = goalBackLess(text.value);
    goalChoose(li, "", null);
    goalSay();
    goalKeep();
  }
  function goalSamePress(on) {
    if (on.hasAttribute("data-goal-not")) {
      goalNot = goalNot.concat(goalSameShown).slice(-20);
      goalKeep();
      goalSameDraw();
      goalSameFocus().focus({ preventScroll: true });
      return;
    }
    var n = Number(on.closest("li").getAttribute("data-goal-of")), li = goalRows()[n - 1];
    if (on.hasAttribute("data-goal-new")) goalUnchoose(n);
    else {
      var use = on.getAttribute("data-goal-use"), text = goalNamed(li, "text" + n);
      goalChoose(li, use, use ? null : JSON.parse(on.getAttribute("data-goal-back")));
      if (!use) text.value = goalBackMore(text.value);
      goalSay();
      goalKeep();
    }
    // What was chosen is said by the server, and until then its line stays: at once where it said so before.
    if (goalFound[goalKeyOf(goalRead(n))]) goalSameDraw();
    if (goalLook) { var look = goalLook; goalLook = null; if (look.stop) look.stop.abort(); }
    goalSameNext();
  }
  // What a press did beside what was asked of it: in the row of the task it is about, since eight tasks reach past the page's foot.
  function goalTell(words, li) {
    var at = goalForm.querySelector("[data-goal-tell]");
    if (!at) return;
    var under = li ? li.querySelector(".gtk-r") : null;
    if (under) under.parentNode.insertBefore(at, under.nextSibling);
    at.textContent = words;
    at.hidden = words === "";
  }
  function goalKeep(tasks) {
    if (!goalForm) return;
    var kept = { person: pagePerson, goal: goalNamed(goalForm, "goal").value, by: goalNamed(goalForm, "by").value, tasks: tasks || goalAll(), not: goalNot };
    for (var name of GOAL_PICKS) { var el = goalNamed(goalForm, name); if (el) kept[name] = el.value; }
    if (goalDraftId !== null && !tasks) { kept.of = goalDraftId; kept.mine = goalMine; }
    try { sessionStorage.setItem(GOAL_KEY, JSON.stringify(kept)); } catch (e) { /* the words stay in this page */ }
  }
  // Away from pi's tasks: the goal goes along, and of the tasks only those the person wrote before they came.
  function goalLeave() { goalKeep(goalDraftId === null ? null : goalMine || []); }
  // pi is done: as with a task (newTaskDrafted), by itself only where nothing was written meanwhile and no preview is open.
  function goalDrafted(arrived) {
    var ready = goalForm && typeof document.querySelector === "function" ? document.querySelector("template[data-goal-ready]") : null;
    if (!ready || !ready.content || goalDraftId !== null) return;
    var words = goalNamed(goalForm, "goal");
    var own = goalWrote(goalAll()) || words.value.trim() !== words.defaultValue.trim() || goalNamed(goalForm, "by").value !== goalNamed(goalForm, "by").defaultValue;
    if (arrived && !own && ready.content.querySelector("[data-goal-use='here']") && (!slot || slot.hidden)) { location.reload(); return; }
    outside(function () { ready.parentNode.appendChild(ready.content.cloneNode(true)); });
  }
  if (goalForm) {
    var ops = goalForm.querySelectorAll("[data-goal-op]");
    for (var o = 0; o < ops.length; o++) ops[o].hidden = false;
    for (var gp of goalForm.querySelectorAll("[data-pics]")) gp.hidden = false;
    try {
      var kept = JSON.parse(sessionStorage.getItem(GOAL_KEY) || "null");
      // What another person typed in this tab is nobody's here.
      if (kept && kept.person !== pagePerson) { goalForget(); kept = null; }
      if (kept && typeof kept === "object") {
        var tasks = goalKeptTasks(kept.tasks);
        var edited = goalDraftId !== null && kept.of === goalDraftId;
        // pi's tasks in place of the person's own: theirs are put by, and the goal is the one the draft was made for.
        if (goalDraftId !== null && !edited) goalMine = goalWrote(tasks) && !kept.of ? tasks : null;
        else {
          if (edited) goalMine = goalKeptTasks(kept.mine);
          else if (kept.of) tasks = goalKeptTasks(kept.mine);
          goalNamed(goalForm, "goal").value = String(kept.goal || "");
          goalNamed(goalForm, "by").value = String(kept.by || "");
          if (tasks && tasks.length > 0) goalFill(tasks);
          if (Array.isArray(kept.not)) goalNot = kept.not.filter(function (ref) { return typeof ref === "string"; }).slice(-20);
        }
        for (var pickName of GOAL_PICKS) {
          var pick = goalNamed(goalForm, pickName);
          // A goal that is over since does not have it: then what was drawn stays.
          if (pick && typeof kept[pickName] === "string" && Array.prototype.some.call(pick.querySelectorAll("option"), function (opt) { return opt.value === kept[pickName]; })) pick.value = kept[pickName];
        }
      }
    } catch (e) { /* nothing was kept */ }
    var mineRow = goalForm.querySelector("[data-goal-mine]");
    if (mineRow && goalWrote(goalMine)) mineRow.hidden = false;
    goalSay();
    if (goalDraftId !== null) goalKeep();
    goalDrafted(false);
    goalSameSoon(0);
    var goalWords = goalNamed(goalForm, "goal");
    if (goalWords.value === "" && !landed) try { goalWords.focus({ preventScroll: true }); } catch (e) { /* the focus stays on the page */ }
    goalForm.addEventListener("click", function (ev) {
      var op = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("[data-goal-op]") : null;
      if (!op) return;
      ev.preventDefault();
      var rows = goalRows(), all = goalAll(), shown = all.length;
      var li = op.closest("li[data-goal-task]");
      var n = li ? Number(li.getAttribute("data-goal-task")) : 0;
      var kind = op.getAttribute("data-goal-op");
      goalTell("");
      var fold = function (row, open) { var d = row.querySelector("details.gtk-d"); if (d) d.open = open; return d; };
      var write = function (k) { fold(rows[k - 1], true); goalNamed(rows[k - 1], "title" + k).focus(); };
      if (kind === "add" && shown < rows.length) { goalShow(rows[shown], true); goalWrite(shown + 1, goalBlank()); write(shown + 1); }
      // Write them yourself: to the first task with no title yet, or to the first one there is.
      if (kind === "hand") write(Math.max(1, all.findIndex(function (t) { return t.title.trim() === ""; }) + 1));
      if (kind === "all") for (var each of rows.slice(0, shown)) fold(each, true);
      if (kind === "done") { var closed = fold(li, false); if (closed) closed.querySelector("summary").focus(); }
      if (kind === "back" && goalMine) { goalPics(function () { return 0; }); goalFill(goalMine); goalMine = null; op.closest("[data-goal-mine]").hidden = true; }
      if ((kind === "up" && n > 1) || (kind === "down" && n < shown)) {
        var a = kind === "up" ? n - 1 : n, b = a + 1;
        var swap = function (k) { return k === a ? b : k === b ? a : k; };
        var moved = all.map(function (v) { v.needs = v.needs.map(swap); return v; });
        var x = moved[a - 1]; moved[a - 1] = moved[b - 1]; moved[b - 1] = x;
        // A task needs only ones above it, so the one that now stands above what it needed does not need it any more: said, not only done.
        var freed = moved[a - 1].needs.indexOf(b) >= 0;
        moved.forEach(function (v, i) { v.needs = v.needs.filter(function (k) { return k < i + 1; }); });
        var folds = [a, b].map(function (k) { return rows[k - 1].querySelector("details.gtk-d").open; });
        goalPics(swap);
        goalFill(moved);
        fold(rows[a - 1], folds[1]);
        fold(rows[b - 1], folds[0]);
        // The focus goes along with the task, so pressing again moves the same one again.
        var to = rows[(kind === "up" ? n - 1 : n + 1) - 1].querySelector('[data-goal-op="' + kind + '"]');
        goalSay();
        if (freed) goalTell("Task " + a + " does not wait for task " + b + " any more: a task can only need one above it.", rows[a - 1]);
        if (to) (to.disabled ? to.parentNode.querySelector('[data-goal-op="' + (kind === "up" ? "down" : "up") + '"]') : to).focus();
      }
      if (kind === "out" && shown > 1) {
        var opened = rows.slice(0, shown).map(function (row) { return row.querySelector("details.gtk-d").open; });
        opened.splice(n - 1, 1);
        goalPics(function (k) { return k === n ? 0 : k > n ? k - 1 : k; });
        goalFill(all.filter(function (_, i) { return i !== n - 1; }).map(function (v) { v.needs = v.needs.filter(function (k) { return k !== n; }).map(function (k) { return k > n ? k - 1 : k; }); return v; }));
        opened.forEach(function (on, i) { fold(rows[i], on); });
        rows[Math.min(n, shown - 1) - 1].querySelector("summary").focus();
      }
      goalSay();
      goalKeep();
      // What stood was by each row's place: the tasks may have others now.
      goalStood = {};
      goalSameDraw();
      goalSameSoon(0);
    });
    if (goalSame) goalSame.addEventListener("click", function (ev) {
      var on = ev.target && typeof ev.target.closest === "function" ? ev.target.closest("button") : null;
      if (on) goalSamePress(on);
    });
    goalForm.addEventListener("input", function (ev) {
      // A title is one line, however it was pasted.
      var title = ev && ev.target && /^title[1-8]$/.test(ev.target.name || "") ? ev.target : null;
      if (title && /[\\r\\n]/.test(title.value)) title.value = title.value.replace(/\\s*[\\r\\n]+\\s*/g, " ");
      goalSay();
      goalKeep();
      goalSameSoon(500);
    });
    goalForm.addEventListener("keydown", function (ev) {
      // Its field wraps, so Enter in a title does what it does in any field of one line.
      if (!ev || ev.key !== "Enter" || ev.isComposing || !ev.target || !/^title[1-8]$/.test(ev.target.name || "")) return;
      ev.preventDefault();
      if (typeof goalForm.requestSubmit === "function") goalForm.requestSubmit(goalForm.querySelector("[data-enter]") || undefined);
    });
  }
  // A list that narrows its page (issue #1710): each choice holds the address of the page with that choice, one of this console's own.
  document.addEventListener("change", function (ev) {
    var pick = ev && ev.target;
    if (!pick || typeof pick.hasAttribute !== "function" || !pick.hasAttribute("data-goes") || !/^\\/(?![\\/\\\\])/.test(pick.value)) return;
    location.assign(pick.value);
  });
  document.addEventListener("change", function (ev) {
    var list = ev && ev.target && typeof ev.target.getAttribute === "function" ? ev.target : null;
    if (!list || list.getAttribute("data-goal-go") !== "project" || list.value === "") return;
    goalLeave();
    // A draft at work stays named whatever is picked, with its Stop: it is paid for.
    var at = goalDraftId === null ? new URLSearchParams(location.search).get("draft") : null;
    location.assign("/tasks/new?goal=1&project=" + encodeURIComponent(list.value) + (at === null ? "" : "&draft=" + encodeURIComponent(at)) + (list.getAttribute("data-goal-of") ? "&of=" + encodeURIComponent(list.getAttribute("data-goal-of")) : ""));
  });
  // Home's composer: its sentence and its project, taken to New task. A new sentence is a new task, whatever was left there.
  document.addEventListener("submit", function (ev) {
    var from = ev.target;
    if (!from || !from.matches || !from.matches("form[data-new-task-from]")) return;
    ev.preventDefault();
    var words = from.querySelector("[data-nt-said]");
    var of = from.querySelector('select[name="project"]');
    // That is the words of an ordinary task that stood there, and no others: what they changed of a To do's, and what was put by, comes back after this one.
    // What they changed in a draft of pi's stays at that draft (issue #1881).
    var top = newTaskRaw(), before = newTaskOwned(top);
    if (top && newTaskLeftWhole(top)) newTaskLeaveAs(top, null);
    newTaskAside = before && before === top && typeof before.of !== "string" ? newTaskOwned(before.aside) : before;
    if (words && words.value.trim() !== "" && !newTaskKeep({ body: words.value.trim() })) {
      words.setCustomValidity("This browser keeps nothing for this tab, so the sentence cannot go along. Open New task and write it there.");
      words.reportValidity();
      return;
    }
    location.assign("/tasks/new" + (of && of.value !== "" ? "?project=" + encodeURIComponent(of.value) : ""));
  });
  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && typeof ev.target.closest === "function" ? ev.target : null;
    if (!t) return;
    // Cancel gives the words up; leaving the page another way keeps them in the tab for when New task is opened again.
    if (t.closest("[data-new-task-drop]")) { newTaskOver(); goalForget(); return; }
    // Written by hand again, or the draft opened: with the automation the person is set on, where the two are for one repository.
    var leads = t.closest("[data-nt-own], [data-nt-use]");
    if (leads && newTaskForm) {
      if (leads.hasAttribute("data-nt-own")) newTaskLeaveDraft();
      if (leads.getAttribute("data-nt-use") === "elsewhere") newTaskKeep(newTaskFields(newTaskForm, NEW_TASK_WORDS), null);
      else {
        // Its own address, kept, since the same link may be pressed again with something else set.
        if (leads.getAttribute("data-nt-to") === null) leads.setAttribute("data-nt-to", leads.getAttribute("href"));
        var to0 = leads.getAttribute("data-nt-to");
        leads.setAttribute("href", to0 + newTaskSet(to0.indexOf("?") < 0 ? "?" : "&"));
      }
      return;
    }
    if (t.closest("[data-nt-put-back]") && newTaskForm && newTaskMine) {
      for (var back of NEW_TASK_WORDS) {
        var into = newTaskField(back);
        if (into && typeof newTaskMine[back] === "string" && newTaskMine[back].trim() !== "") into.value = newTaskMine[back];
      }
      if (newTaskMine.pictures) picsSet(picsOf(newTaskForm), newTaskMine.pictures);
      newTaskMine.back = true;
      newTaskChanged();
      t.closest("[data-nt-mine]").hidden = true;
      newTaskKeep(newTaskAll(), newTaskDraftKept());
      newTaskMarks();
      return;
    }
    // Back to what was being written before. What stands here is put by in its turn, where the person wrote it; a To do's own words are on the To do.
    if (t.closest("[data-nt-aside-back]") && newTaskForm) {
      var left = newTaskKept();
      if (left && left.draft) newTaskLeaveAt(left.draft.of, left);
      var here = newTaskRaw(), back = here ? newTaskOwned(here.aside) : null;
      if (back) {
        // At the end of what waits, so that the button reaches each of them in turn.
        delete here.aside;
        var last = back;
        while (last.aside && typeof last.aside === "object") last = last.aside;
        last.aside = newTaskOwned(here);
        newTaskStore(back);
      }
      location.assign("/tasks/new");
      return;
    }
    // The preview found the same words asked for already, and leads there: these are that one's.
    var link = slot && slot.contains(t) && newTaskForm ? t.closest("a") : null, already = link ? /^\\/tasks\\/new\\?ask=([a-f0-9]{16})$/.exec(link.getAttribute("href") || "") : null;
    if (already) newTaskSentAs(already[1]);
    // Write it yourself: to the title, which is where a task by hand begins.
    if (t.closest("[data-nt-hand]") && newTaskForm) {
      ev.preventDefault();
      var hand = newTaskField("title");
      hand.focus();
      return;
    }
    if (t.closest("[data-nt-not]") && newTaskForm) { newTaskNotSame(); return; }
    var came = newTaskForm ? t.closest("[data-nt-back]") : null;
    if (came) { newTaskBack = { one: JSON.parse(came.getAttribute("data-nt-back")), used: false }; newTaskSameAsk(); return; }
    if (t.closest("[data-nt-back-use]") && newTaskForm && newTaskBack) { newTaskBackUse(); return; }
    if (t.closest("[data-nt-back-off]") && newTaskForm) { newTaskBackOff(); return; }
    var starts = t.closest("[data-nt-start]");
    if (starts && newTaskWords) {
      newTaskWords.value = starts.getAttribute("data-nt-start") + newTaskWords.value.trim();
      newTaskWords.focus();
      newTaskKeep(newTaskAll(), newTaskDraftKept());
      newTaskSameSoon(500);
      return;
    }
    var chip = t.closest("[data-new-task-words]");
    var home = document.querySelector("form[data-new-task-from] [data-nt-said]");
    if (!chip || !home || ev.metaKey || ev.ctrlKey || ev.shiftKey) return;
    ev.preventDefault();
    home.value = chip.getAttribute("data-new-task-words") + home.value.trim();
    home.focus();
  });
  document.addEventListener("keydown", function (e) {
    if (!e || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.isComposing) return;
    var at = document.activeElement;
    // On New task Escape closes an open preview, as its Cancel does, and as that not while its Confirm is on its way. A menu or a list that is open takes its own.
    if (e.key === "Escape") {
      if ((newTaskForm || goalForm) && slot && !slot.hidden && !slotConfirming && !document.querySelector("details.wf-menu[open]") && !(at && String(at.tagName).toLowerCase() === "select")) closeSlot();
      return;
    }
    if (e.key !== "n" && e.key !== "N") return;
    // N opens New task from any page, and never while a person types, or has a preview to confirm in front of them.
    var link = document.querySelector("[data-new-task-key]");
    if (!link || newTaskForm || (slot && !slot.hidden) || (at && (isField(at) || at.isContentEditable))) return;
    if (typeof e.preventDefault === "function") e.preventDefault();
    location.assign(link.getAttribute("href"));
  });
  newTaskEnded();

  // ---- a kept page's buttons (issue #1192, the WorkKeptPageCalm card) ----
  // A page in the console's sealed frame can only post a message: it has no origin of its own ("null"), so the frame
  // that sent it is known by \`source\` alone, and a message from any other window is not the page's and is ignored. A
  // message of one of these closed shapes is acted on, anything else is dropped and counted for the strip, and nothing
  // is ever posted back but a custom view's numbers (below):
  //   - {height} (issue #1329): how tall a custom view's page wants its frame, held to VIEW_HEIGHT_MIN and _MAX;
  //   - {open, id}: go to a run, a resident, a trigger (by its index), a host, or one of the console's pages;
  //   - {action, body}: open that action's own preview, as a form would, naming the page in the request
  //     (ASKED_BY_HEADER). Confirm is ready a second after the bar arrives, so a click meant for the page cannot land
  //     on it as the layout moves, and one ask is open at a time. A viewer, or a read-only console, has no slot: the
  //     page's box says what it asked for and that nothing was sent.
  var ASKABLE = ${JSON.stringify(PAGE_ASKABLE_ACTIONS)};
  var OPEN_PAGES = ${JSON.stringify({ overview: "/", runs: "/runs", parked: "/parked", fleet: "/fleet", spend: hrefOf("insights"), triggers: hrefOf("automation"), models: hrefOf("models") })};
  var ASK_RUN_RE = new RegExp(${JSON.stringify(RUN_ID_RE.source)});
  var ASK_RESIDENT_RE = new RegExp(${JSON.stringify(RESIDENT_NAME_RE.source)});
  var ASK_HOST_RE = new RegExp(${JSON.stringify(WORKER_NAME_RE.source)});
  var askDropped = 0;
  function askFrameOf(source) {
    if (!source || typeof document.querySelectorAll !== "function") return null;
    var frames = document.querySelectorAll("iframe[data-artifact-frame]");
    for (var i = 0; i < frames.length; i++) if (frames[i].contentWindow === source) return frames[i];
    return null;
  }
  function askPlain(o) {
    return o !== null && typeof o === "object" && !Array.isArray(o) && Object.getPrototypeOf(o) === Object.prototype;
  }
  // Where an open goes, or null for one this console does not take.
  function askOpenOf(d) {
    var id = d.id;
    if (d.open === "run" && typeof id === "string" && ASK_RUN_RE.test(id)) return "/run?id=" + encodeURIComponent(id);
    // A resident's name by the worker's whole rule (\`residentNameProblem\`): its pattern, no "--" and no "pi-".
    if (d.open === "resident" && typeof id === "string" && ASK_RESIDENT_RE.test(id) && id.indexOf("--") < 0 && id.indexOf("pi-") < 0) return ${JSON.stringify(`${hrefOf("residents")}/`)} + encodeURIComponent(id);
    if (d.open === "trigger" && typeof id === "number" && id >= 0 && id < 1000000 && Math.floor(id) === id) return ${JSON.stringify(`${hrefOf("automation")}/triggers/`)} + (id + 1);
    if (d.open === "host" && typeof id === "string" && ASK_HOST_RE.test(id)) return "/fleet/host?name=" + encodeURIComponent(id);
    if (d.open === "page" && typeof id === "string" && Object.prototype.hasOwnProperty.call(OPEN_PAGES, id)) return OPEN_PAGES[id];
    return null;
  }
  // The message's shape, \`{ open }\` or \`{ action, body }\`, or null: a plain object of at most 4 KiB as JSON and exactly
  // one shape's keys.
  function askShape(d) {
    var text;
    try { text = JSON.stringify(d); } catch (e) { return null; }
    if (typeof text !== "string" || text.length > 4096 || !askPlain(d)) return null;
    var keys = Object.keys(d).sort().join(",");
    if (keys === "id,open") {
      var to = askOpenOf(d);
      return to === null ? null : { open: to };
    }
    if (keys === "height") return typeof d.height === "number" && isFinite(d.height) && Math.floor(d.height) === d.height ? { height: Math.min(Math.max(d.height, ${VIEW_HEIGHT_MIN}), ${VIEW_HEIGHT_MAX}) } : null;
    if (keys === "action,body" && typeof d.action === "string" && ASKABLE.indexOf(d.action) >= 0 && askPlain(d.body)) return { action: d.action, body: d.body };
    return null;
  }
  function askDrop() {
    askDropped += 1;
    var said = typeof document.querySelectorAll === "function" ? document.querySelectorAll("[data-artifact-dropped]") : [];
    for (var i = 0; i < said.length; i++) {
      said[i].textContent = askDropped + (askDropped === 1 ? " message" : " messages") + " from this page dropped, never acted on: no shape the console takes, an ask while another was open, or one that nobody pressed for.";
      said[i].hidden = false;
    }
  }
  // A viewer's, or a read-only console's: what the page asked for, in the page's box, and that nothing was sent.
  function askSays(frame, action, body) {
    var panel = typeof frame.closest === "function" ? frame.closest("section[data-panel]") : null;
    var box = panel ? panel.querySelector("[data-artifact-ask]") : null;
    var what = box ? box.querySelector("[data-artifact-ask-what]") : null;
    if (!box || !what) return;
    var shown = JSON.stringify(body);
    what.textContent = action + (shown === "{}" ? "" : " with " + (shown.length > 300 ? shown.slice(0, 300) + "..." : shown));
    box.hidden = false;
  }
  // ---- A PAGE AN AGENT DREW AND A CONFIRM NEVER STAND ON THE SCREEN TOGETHER (issue #1329) ----
  // A browser lets a sealed page scroll the console around it, and says nothing to the console of the pointer while it is over the page.
  // So a page could bring Confirm under a press it asked for itself, or put its own button where Confirm would come. Watching the bar for
  // moves lost to both (measured in Chromium). Now every such page is put away, with no box of its own to scroll to, for as long as the
  // slot is open, whoever opened it. An adoption's preview has to show its page: there the first Confirm only puts that page away.
  // And a press on Confirm counts only from someone who went there after the page was gone (pageHeld): a mouse this document saw
  // travel, the second press of anything else (a finger, a pen, a tool that presses for someone), a key.
  function pageFrames(root) { return root && typeof root.querySelectorAll === "function" ? root.querySelectorAll("iframe[data-artifact-frame]") : []; }
  function pageAway(frame, words) {
    if (frame.awaySaid) return;
    var holder = frame.parentNode;
    var tall = Number(frame.offsetHeight) || 0;
    var said = document.createElement("p");
    said.className = "wf-sys__l";
    said.setAttribute("data-page-away", "");
    said.textContent = words;
    frame.awaySaid = said;
    // The room it took stays, so nothing on the screen moves as it goes or comes.
    if (holder && holder.style) holder.style.minHeight = tall + "px";
    frame.style.display = "none";
    frame.after(said);
  }
  function pagesAway() {
    var frames = pageFrames(document);
    for (var i = 0; i < frames.length; i++) if (!slot.contains(frames[i])) {
      pageAway(frames[i], "Put away while you confirm.");
      // Whoever opened this bar: a page may have scrolled the button that did under a press meant for itself.
      pageCareful = true;
    }
  }
  function pagesBack() {
    var frames = pageFrames(document);
    for (var i = 0; i < frames.length; i++) {
      var frame = frames[i];
      if (!frame.awaySaid) continue;
      frame.awaySaid.remove();
      frame.awaySaid = null;
      frame.style.display = "";
      if (frame.parentNode && frame.parentNode.style) frame.parentNode.style.minHeight = "";
    }
  }
  // \`pageCareful\`: this bar came after a page, by its ask or as the preview that held it. The rest is of the presses since then.
  var pageCareful = false;
  var pageFrom = null;
  var pageWent = false;
  var pageTapped = false;
  var pageKind = "";
  var pageTurn = 0;
  var pageFocus = 0;
  function pageReset(careful) { pageCareful = careful; pageFrom = null; pageWent = false; pageTapped = false; pageKind = ""; pageTurn += 1; }
  function pageOpenBar(mine) { return mine === slotGen && slotTicket !== null && !slotConfirming; }
  function pageWait() {
    var turn = pageTurn += 1;
    var mine = slotGen;
    var confirm = inSlot("[data-confirm]");
    // A button that is shut loses the keyboard: Confirm gets it back as it is ready again, where nobody took it elsewhere.
    if (confirm && document.activeElement === confirm) pageFocus = turn;
    else if (pageFocus === turn - 1) pageFocus = turn;
    slotDisable("[data-confirm]", true);
    setTimeout(function () {
      if (turn !== pageTurn || !pageOpenBar(mine)) return;
      slotDisable("[data-confirm]", false);
      pageWaiting = false;
      if (pageFocus === turn && confirm && (!document.activeElement || document.activeElement === document.body || document.activeElement === confirm)) confirm.focus({ preventScroll: true });
      pageFocus = 0;
    }, 1000);
    pageWaiting = true;
  }
  var pageWaiting = false;
  /** Someone still pressing or typing as the page asked them to: the second begins again with each. */
  function pageAgain(ready) { if (pageCareful && (pageWaiting || ready === true) && pageOpenBar(slotGen)) pageWait(); }
  function pageNote(text) {
    var line = inSlot("[data-page-said]");
    var act = inSlot(".pv-b, .confirm__act");
    if (!line && act && typeof act.before === "function") {
      line = document.createElement("p");
      line.className = "confirm__note";
      line.setAttribute("data-page-said", "");
      act.before(line);
    }
    if (line) line.textContent = text;
    // A line more is no reason for Confirm to leave the window.
    slotInView();
  }
  /** Whether this press on Confirm is not to be sent. */
  function pageHeld(e) {
    if (slotTicket === null) return false;
    var frames = pageFrames(slot);
    var gone = false;
    for (var i = 0; i < frames.length; i++) if (!frames[i].awaySaid) { pageAway(frames[i], "Put away before you confirm."); gone = true; }
    if (gone) {
      pageReset(true);
      pageWait();
      pageNote("The page is put away, so nothing you see here is its own. Press Confirm again to go on.");
      return true;
    }
    // A key's press has no count. It went to Confirm by Tab, which passes a Confirm that is shut, and typing on keeps it shut (below).
    if (!pageCareful || !(e && e.detail > 0)) return false;
    // A finger, a pen, or a tool that presses for someone: none of them is seen to travel.
    if (pageKind !== "mouse") {
      if (pageTapped) return false;
      pageTapped = true;
      pageWait();
      pageNote("Press Confirm once more to go on. The first press is not taken where an agent's page stood.");
      return true;
    }
    if (pageWent) return false;
    pageNote("Move the pointer, then press Confirm, or use Tab and Enter. An agent's page stood here, so a press without a move is not taken.");
    return true;
  }
  if (slot && typeof document.addEventListener === "function") {
    document.addEventListener("pointermove", function (e) {
      if (!pageCareful || slot.hidden || e.pointerType === "touch") return;
      // A browser says a move for a pointer that stands still too, when what is under it changes: that one is where it was on the screen.
      if (pageFrom === null) pageFrom = [e.screenX, e.screenY];
      else if (Math.abs(e.screenX - pageFrom[0]) + Math.abs(e.screenY - pageFrom[1]) >= 8) pageWent = true;
    }, true);
    document.addEventListener("pointerdown", function (e) {
      pageKind = e.pointerType || "";
      pageAgain();
    }, true);
    document.addEventListener("keydown", function (e) {
      // Typing goes on in the bar as it did in the page. Once Confirm is ready only a key that types something shuts it again: a space
      // presses a button, and Caps Lock or Insert may be a screen reader's own.
      var key = String(e.key);
      pageAgain((key.length === 1 && key !== " " && !e.ctrlKey && !e.altKey && !e.metaKey) || key === "Backspace" || key === "Delete");
    }, true);
  }
  function askAction(frame, action, body, again) {
    if (!slot) return askSays(frame, action, body);
    if (!again && !slot.hidden) return askDrop();
    var asked = frame.getAttribute("data-asked-by") || "";
    // Above the page, as the card draws it, not after a frame most of a screen tall: the box the page's own panel keeps
    // for its ask is right above the frame. A kept file's page is never swapped by the stream, so the slot may sit inside
    // its panel there.
    var panel = typeof frame.closest === "function" ? frame.closest("section[data-panel]") : null;
    // Issue #1191: a fleet chat card's preview opens right after the card, in the conversation.
    var chatCard = typeof frame.hasAttribute === "function" && frame.hasAttribute("data-chat-ask");
    var above = chatCard ? cardNow(frame) : panel ? panel.querySelector("[data-artifact-ask]") : null;
    var mine = openSlot(frame, action, action, null, above);
    slotAsk = { frame: frame, action: action, body: body };
    post("/api/act/" + action + "/preview", body, true, undefined, asked).then(function (r) {
      if (mine !== slotGen) return;
      var b = r.body || {};
      if (signedOut(r)) return;
      askTold(r);
      if (typeof b.html === "string") {
        answerBar(b);
        if (r.ok && b.unchanged !== true && typeof b.ticket === "string") {
          slotTicket = b.ticket;
          startCountdown();
          pageReset(!chatCard || pageCareful);
          pageWait();
        }
        return;
      }
      slotSays(r.ok ? "The console answered with no preview to show; nothing was changed." : errorOf(r));
    }, function () {
      if (mine === slotGen) slotSays("The console could not be reached, so nothing was previewed or changed.");
    });
  }
  // Issue #1191: the fleet chat's card for a proposal opens the console's own preview, anchored at the card, which names
  // its conversation in data-asked-by; a second ask replaces an open one, since a person pressed it.
  // While a confirm is on its way, a second Review waits: opening another preview would drop the first one's answer.
  if (typeof window !== "undefined" && window) window.piDispatchAsk = function (card, action, body) {
    if (slotConfirming) return;
    if (typeof action !== "string" || !/^[a-z][a-z0-9-]{0,63}$/.test(action) || action.indexOf("setup-") === 0) return;
    if (body === null || typeof body !== "object" || Array.isArray(body)) return;
    askAction(card, action, body, true);
  };
  // Issue #1328: a view the Assistant proposed, drawn by the console in its place in the conversation (\`data-chat-view\`): the names go
  // out, and the server's own card comes back, its Adopt the form every page's is. The place keeps its link where nothing came.
  if (typeof window !== "undefined" && window) window.piDispatchProposedView = function (place) {
    if (!place || typeof place.hasAttribute !== "function" || !place.hasAttribute("data-chat-view") || typeof fetch !== "function") return;
    var headers = {};
    if (pagePerson !== null) headers[PERSON_HEADER] = pagePerson;
    var digest = place.getAttribute("data-chat-view-digest");
    fetch("/api/chat/view?project=" + encodeURIComponent(place.getAttribute("data-chat-view-of") || "") + "&view=" + encodeURIComponent(place.getAttribute("data-chat-view") || "") + (digest ? "&digest=" + encodeURIComponent(digest) : ""), { credentials: "same-origin", headers: headers }).then(function (res) {
      return res.ok ? res.json() : null;
    }).then(function (body) {
      if (!body || typeof body.html !== "string") return;
      place.innerHTML = body.html;
      try { localTimes(place); openAtToday(place); } catch (e) { /* the times stay UTC, and a timeline at its first week */ }
    }).catch(function () { /* the link stays */ });
  };
  if (typeof window !== "undefined" && window && typeof window.addEventListener === "function") {
    window.addEventListener("message", function (e) {
      var frame = askFrameOf(e && e.source);
      // A page nobody adopted yet, in its preview, is looked at alone: it is named nowhere, so nothing it says is anybody's, or counted.
      if (!frame || frame.hasAttribute("data-view-fixed")) return;
      var shape = askShape(e.data);
      var view = frame.hasAttribute("data-view-frame");
      if (shape === null || (shape.height !== undefined && !view)) return askDrop();
      if (shape.height !== undefined) return viewHeight(frame, shape.height);
      // One that is put away is not on the screen: nobody pressed anything in it.
      if (frame.awaySaid) return askDrop();
      if (!frame.getAttribute("data-asked-by")) return askDrop();
      // A custom view stands on a project's own page, where nobody chose to open it: it goes somewhere, and asks, only just after a press in it, which gave it the focus.
      if (view && (document.activeElement !== frame || (typeof navigator !== "undefined" && navigator && navigator.userActivation && navigator.userActivation.isActive !== true))) return askDrop();
      if (shape.open) return location.assign(shape.open);
      askAction(frame, shape.action, shape.body);
    });
  }
  // ---- a custom view's page (issue #1329, project-view-custom.mjs) ----
  // The page asks for nothing and is given one thing: the numbers its view shows, as the server drew them into this page
  // (\`[data-view-numbers]\`, an agent's copy for every reader). They go to that frame's own window alone, which has no origin
  // to name, when it loaded, when they changed and when the tab is looked at again: at most once in VIEW_NUMBERS_EVERY_MS, and
  // never to a tab nobody sees.
  function viewNumbersOf(frame) {
    var boxes = document.querySelectorAll("[data-view-numbers]");
    for (var i = 0; i < boxes.length; i++) {
      if (boxes[i].getAttribute("data-view-numbers") !== frame.getAttribute("data-view-frame")) continue;
      var said = boxes[i].querySelector("pre");
      var at = boxes[i].querySelector("time");
      return said && at ? { text: said.textContent, at: at.textContent } : null;
    }
    return null;
  }
  function viewNumbers(frame) {
    if (!frame.viewLoaded || frame.viewWaits || frame.isConnected === false || document.visibilityState === "hidden") return;
    var numbers = viewNumbersOf(frame);
    if (numbers === null || numbers.text === frame.viewGiven) return;
    var wait = frame.viewGivenAt === undefined ? 0 : Math.min(frame.viewGivenAt + ${VIEW_NUMBERS_EVERY_MS} - Date.now(), ${VIEW_NUMBERS_EVERY_MS});
    if (wait > 0) {
      frame.viewWaits = true;
      setTimeout(function () { frame.viewWaits = false; viewNumbers(frame); }, wait);
      return;
    }
    var data = null;
    try { data = JSON.parse(numbers.text); } catch (e) { return; }
    data.at = numbers.at;
    frame.viewGiven = numbers.text;
    frame.viewGivenAt = Date.now();
    try { frame.contentWindow.postMessage(data, "*"); } catch (e) { return; }
    var said = document.querySelectorAll("[data-view-given]");
    for (var i = 0; i < said.length; i++) if (said[i].getAttribute("data-view-given") === frame.getAttribute("data-view-frame")) {
      var time = said[i].querySelector("time");
      if (time === null) continue;
      time.setAttribute("datetime", numbers.at);
      time.removeAttribute("title");
      sayTime(time);
    }
  }
  function allViewNumbers() {
    var frames = document.querySelectorAll("iframe[data-view-frame]");
    for (var i = 0; i < frames.length; i++) viewNumbers(frames[i]);
  }
  // How tall the page asked to be, the last one said: a page that says one with every scroll moves nothing more often.
  function viewHeight(frame, height) {
    // One that is put away has no room to measure itself by: what it says then is not its height.
    if (frame.awaySaid) return;
    frame.viewTall = height;
    if (frame.viewSizing) return;
    frame.style.height = height + "px";
    frame.viewSizing = true;
    setTimeout(function () { frame.viewSizing = false; if (frame.style.height !== frame.viewTall + "px") viewHeight(frame, frame.viewTall); }, ${VIEW_HEIGHT_EVERY_MS});
  }
  function viewHeights() {
    var frames = document.querySelectorAll("iframe[data-view-frame]");
    for (var i = 0; i < frames.length; i++) if (frames[i].viewTall !== undefined && frames[i].style.height !== frames[i].viewTall + "px") viewHeight(frames[i], frames[i].viewTall);
  }
  document.addEventListener("visibilitychange", function () { try { allViewNumbers(); } catch (e) { /* the next change of them tries again */ } });
  // A kept page's frame is drawn with its address in data-src, and loaded here, once the listener above is attached.
  // console.js is deferred, so a frame drawn with its address could load and post before the listener exists: its
  // first messages were then lost, never counted, while a later one was acted on. A panel swapped in loads its own.
  function loadFrames(root) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    var frames = root.querySelectorAll("iframe[data-artifact-frame][data-src]");
    for (var i = 0; i < frames.length; i++) if (!frames[i].getAttribute("src")) {
      // A preview's page is loaded in the slot alone, where the first Confirm puts it away: on a page sent without this script it stays empty.
      if (frames[i].hasAttribute("data-view-fixed") && !(slot && slot.contains(frames[i]))) continue;
      if (frames[i].hasAttribute("data-view-frame")) frames[i].addEventListener("load", function (e) {
        var frame = e.currentTarget;
        frame.viewLoaded = true;
        frame.viewGiven = undefined;
        viewNumbers(frame);
      });
      frames[i].setAttribute("src", frames[i].getAttribute("data-src"));
    }
    // A panel the stream drew again while the slot is open: its page waits too.
    if (slot && !slot.hidden) pagesAway();
  }
  try { loadFrames(document); } catch (e) { /* a frame not loaded shows nothing, and Open and Download still work */ }
  document.addEventListener("click", function (e) {
    var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-artifact-ask-close]") : null;
    if (!t) return;
    var box = t.closest("[data-artifact-ask]");
    if (box) box.hidden = true;
  });
  // The hypothetical checker never submits a navigation or a paid action. Its one markup sink accepts only the
  // server's rendered answer; descriptions and transport failures stay in controls or text nodes.
  // A field that holds a value the browser refuses, in a part that is closed: the part opens, or the button would do nothing and say nothing.
  document.addEventListener("invalid", function (e) {
    for (var fold = e.target && e.target.closest ? e.target.closest("details") : null; fold; fold = fold.parentElement ? fold.parentElement.closest("details") : null) fold.open = true;
  }, true);
  var checkForm = document.querySelector("form[data-trigger-check]");
  var checkResult = document.querySelector("[data-trigger-check-result]");
  // Issue #1711: Check an event's answer stands in two cards (\`data-event-check-part\`), each filled whole from one answer's
  // \`parts\`; each keeps what the page drew, for when the description changes under it. One with nothing to say is hidden.
  var checkParts = {};
  var checkPartNodes = checkResult ? [] : document.querySelectorAll("[data-event-check-part]");
  for (var cp = 0; cp < checkPartNodes.length; cp++) checkParts[checkPartNodes[cp].getAttribute("data-event-check-part")] = { node: checkPartNodes[cp], first: checkPartNodes[cp].innerHTML };
  var checkSlot = checkResult || (checkParts.result ? checkParts.result.node : null);
  function checkSay() { return checkResult || checkSlot.querySelector("[data-check-say]") || checkSlot; }
  // The one sink of those parts: an element the server marked as one, and markup that is the server's answer or what it drew.
  function setPart(partNode, markup) { partNode.innerHTML = markup; partNode.hidden = markup === ""; localTimes(partNode); }
  if (checkForm && checkSlot) {
    var checkFields = checkForm.querySelector("[data-trigger-check-fields]");
    var checkSeq = 0;
    var checkTimer = null;
    var checkBusy = false;
    function checkControl(name) { return checkForm.querySelector('[name="' + name + '"]'); }
    function checkValue(name) { var el = checkControl(name); return el ? el.value : ""; }
    function checkStatus(text) {
      if (checkResult) { checkResult.textContent = text; return; }
      // What the panels said of an earlier description no longer holds: each goes back to what the page drew.
      for (var name in checkParts) setPart(checkParts[name].node, checkParts[name].first);
      var line = document.createElement("p");
      line.className = "wf-say";
      line.textContent = text;
      checkSay().replaceChildren(line);
    }
    function checkFinish() {
      checkBusy = false;
      checkForm.removeAttribute("aria-busy");
      if (checkTimer !== null) clearTimeout(checkTimer);
      checkTimer = null;
      var submit = checkForm.querySelector('[type="submit"]');
      if (submit) submit.disabled = false;
    }
    function checkCondition(name, active) {
      var box = checkForm.querySelector('[data-check-field="' + name + '"]');
      var el = checkControl(name);
      if (box) box.hidden = !active;
      if (el) el.disabled = !active;
    }
    function checkOptions(name, forge) {
      var select = checkControl(name);
      if (!select) return;
      var options = select.querySelectorAll("option");
      var first = null, firstIndex = -1, valid = false, selected = -1;
      for (var i = 0; i < options.length; i++) {
        var owner = options[i].getAttribute("data-check-forge");
        var active = !owner || owner === forge;
        options[i].hidden = !active;
        options[i].disabled = !active;
        if (active && first === null) { first = options[i].value; firstIndex = i; }
        if (active && options[i].value === select.value) { valid = true; selected = i; }
      }
      if (!valid && first !== null) { select.value = first; selected = firstIndex; }
      if (selected >= 0) select.selectedIndex = selected;
    }
    // Issue #1711: a repository of a project here is picked in one field, which fills the two the check asks for; "Another
    // repository" shows them.
    var checkWhere = checkForm.querySelector("[data-check-where]");
    function checkPlace(moved) {
      if (!checkWhere) return;
      var at = checkWhere.options[checkWhere.selectedIndex], other = !at || at.value === "";
      if (!other) { checkControl("forge").value = at.getAttribute("data-check-forge-of"); checkControl("repository").value = at.value; }
      else if (moved) checkControl("repository").value = "";
      ["forge", "repository"].forEach(function (name) { checkForm.querySelector('[data-check-field="' + name + '"]').hidden = !other; });
    }
    function checkConditions() {
      var forge = checkValue("forge");
      checkOptions("event", forge);
      checkOptions("action", forge);
      var event = checkValue("event"), action = checkValue("action");
      var pr = event === "pull-request", prEvent = pr || event === "pull-request-comment";
      var review = forge === "github" && pr && action === "review_submitted";
      checkCondition("action", pr);
      checkCondition("prAuthor", forge === "github" && pr && ["opened", "synchronize", "reopened", "review_submitted"].indexOf(action) >= 0);
      checkCondition("reviewState", review);
      checkCondition("reviewBody", review);
      checkCondition("reviewAuthor", review);
      checkCondition("comment", event === "issue-comment" || event === "pull-request-comment");
      checkCondition("labels", !(forge === "azure" && prEvent));
      checkCondition("previousLabels", (forge === "gitlab" && ["issue-labeled", "issue-closed", "pull-request"].indexOf(event) >= 0) || (event === "issue-labeled" && (forge === "azure" || forge === "github")) || (forge === "github" && pr && action === "labeled"));
    }
    function checkInput() {
      var out = {};
      var controls = checkForm.querySelectorAll("[name]");
      for (var i = 0; i < controls.length; i++) {
        var el = controls[i];
        if (el.disabled || !el.name || el.value === "") continue;
        if (el.name === "labels" || el.name === "previousLabels") out[el.name] = el.value.split(/\\r?\\n/).map(function (s) { return s.trim(); }).filter(function (s) { return s !== ""; });
        else if (el.name === "number") out.number = Number(el.value);
        else out[el.name] = el.value;
      }
      return out;
    }
    function checkChanged() {
      checkSeq++;
      var hadBusy = checkBusy;
      checkFinish();
      checkConditions();
      checkStatus(hadBusy ? "The description changed. Check again for this event." : "Check this description to see a hypothetical match. No delivery will be sent.");
    }
    if (checkWhere) checkWhere.addEventListener("change", function () { checkPlace(true); });
    checkForm.addEventListener("input", checkChanged);
    checkForm.addEventListener("change", checkChanged);
    checkForm.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (checkBusy) return;
      checkConditions();
      var input = checkInput(), fingerprint = JSON.stringify(input), mine = ++checkSeq;
      checkBusy = true;
      checkForm.setAttribute("aria-busy", "true");
      var submit = checkForm.querySelector('[type="submit"]');
      if (submit) submit.disabled = true;
      checkStatus("Checking the described event. Nothing is being sent or queued.");
      checkTimer = later(function () {
        if (mine !== checkSeq) return;
        checkSeq++;
        checkFinish();
        checkStatus("The check timed out. Your description is preserved; try again.");
      }, 10000);
      post("/api/trigger-check", input, true).then(function (r) {
        if (mine !== checkSeq) return;
        checkFinish();
        if (fingerprint !== JSON.stringify(checkInput())) { checkSeq++; checkStatus("The description changed. Check again for this event."); return; }
        if (r.status === 401 || r.status === 409) {
          checkStatus("The session changed or ended. Sign in again before checking. Your description has been preserved.");
          return;
        }
        if (!checkResult) {
          if ((r.status === 200 || r.status === 400) && r.body && r.body.parts && typeof r.body.parts.result === "string") {
            var given = { result: r.body.parts.result, others: r.body.parts.others };
            for (var named in checkParts) if (typeof given[named] === "string") setPart(checkParts[named].node, given[named]);
            if (typeof checkSay().focus === "function") checkSay().focus();
          } else checkStatus("The check is unavailable. Your description is preserved; try again.");
        } else if ((r.status === 200 || r.status === 400) && r.body && typeof r.body.html === "string") {
          checkResult.innerHTML = r.body.html;
          // Its times are the server's UTC until they are said here (issue #1325).
          localTimes(checkResult);
          if (typeof checkResult.focus === "function") checkResult.focus();
        } else checkStatus("The check is unavailable. Your description is preserved; try again.");
      }).catch(function () {
        if (mine !== checkSeq) return;
        checkFinish();
        checkStatus("The check could not connect. Your description is preserved; try again.");
      });
    });
    if (checkFields) checkFields.disabled = false;
    else {
      // Check an event draws each control disabled (issue #1359), so without this script nothing is sent into the address bar.
      var armed = checkForm.querySelectorAll("input, select, textarea, button");
      for (var ai = 0; ai < armed.length; ai++) armed[ai].disabled = false;
    }
    checkPlace(false);
    checkConditions();
  }
  // ---- Check a whole triggers file (issue #1359) ----
  // A pasted or chosen file goes to the server as text in a POST body, never into an address, and nothing writes it. Its
  // answer is the server's markup, put in the one place that waits for it; this script's own words are text nodes.
  var fileForm = document.querySelector("form[data-triggers-file-check]");
  if (fileForm) {
    var fileText = fileForm.querySelector('textarea[name="text"]');
    var filePick = fileForm.querySelector('input[type="file"]');
    var fileChoose = fileForm.querySelector("[data-file-choose]");
    var fileAnswer = fileForm.querySelector("[data-triggers-file-answer]");
    var fileMax = Number(fileForm.getAttribute("data-max-bytes")) || 0;
    var fileSeq = 0;
    var fileBusy = false;
    // Whether the box's text is the one the answer below it is of: an edit makes it another file's.
    var fileAnswered = false;
    function fileSay(text) {
      fileAnswered = false;
      var line = document.createElement("p");
      line.className = "wf-say";
      line.textContent = text;
      fileAnswer.replaceChildren(line);
    }
    // UTF-8's length, as the server bounds it, without a platform encoder.
    function utf8Length(text) {
      var n = 0;
      for (var i = 0; i < text.length; i++) {
        var c = text.charCodeAt(i);
        if (c < 0x80) n += 1;
        else if (c < 0x800) n += 2;
        else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) { n += 4; i++; }
        else n += 3;
      }
      return n;
    }
    function fileSend() {
      if (fileBusy) return;
      var text = fileText ? fileText.value : "";
      if (text.trim() === "") { fileSay("Paste a triggers file, or choose one, first."); return; }
      if (fileMax > 0 && utf8Length(text) > fileMax) { fileSay("The file is larger than " + (fileMax / 1048576) + " MiB, so it was not sent."); return; }
      var mine = ++fileSeq;
      fileBusy = true;
      fileForm.setAttribute("aria-busy", "true");
      fileSay("Checking the file. Nothing is written, and no service is told.");
      post("/api/triggers-file-check", { text: text }, true).then(function (r) {
        if (mine !== fileSeq) return;
        if (r.status === 401 || r.status === 409) fileSay("The session changed or ended. Sign in again before checking. The file is still in the box.");
        else if (r.status === 413) fileSay("The file is too large to send here. The file is still in the box.");
        else if ((r.status === 200 || r.status === 400) && r.body && typeof r.body.html === "string") {
          fileAnswer.innerHTML = r.body.html;
          fileAnswered = true;
          if (typeof fileAnswer.focus === "function") fileAnswer.focus();
        } else fileSay("The check is unavailable. The file is still in the box; try again.");
      }).catch(function () {
        if (mine === fileSeq) fileSay("The check could not connect. The file is still in the box; try again.");
      }).then(function () {
        if (mine !== fileSeq) return;
        fileBusy = false;
        fileForm.removeAttribute("aria-busy");
      });
    }
    fileForm.addEventListener("submit", function (ev) { ev.preventDefault(); fileSend(); });
    if (fileText) fileText.addEventListener("input", function () {
      if (fileBusy) { fileSeq++; fileBusy = false; fileForm.removeAttribute("aria-busy"); fileSay("The file changed. Check it again."); }
      else if (fileAnswered) fileSay("The file changed since its check. Check it again.");
    });
    if (fileChoose && filePick) {
      fileChoose.addEventListener("click", function () { filePick.click(); });
      filePick.addEventListener("change", function () {
        var chosen = filePick.files && filePick.files[0];
        if (!chosen) return;
        // Cleared each time, so the same file chosen again (smaller now, or read at last) is a change again.
        if (fileMax > 0 && chosen.size > fileMax) { filePick.value = ""; fileSay("The file is larger than " + (fileMax / 1048576) + " MiB, so it was not read."); return; }
        if (typeof chosen.text !== "function") { filePick.value = ""; fileSay("This browser cannot read a chosen file. Paste it instead."); return; }
        chosen.text().then(function (text) {
          if (fileText) fileText.value = text;
          filePick.value = "";
          fileSend();
        }).catch(function () { filePick.value = ""; fileSay("The file could not be read. Paste it instead."); });
      });
    }
    var fileControls = fileForm.querySelectorAll("textarea, button");
    for (var fc = 0; fc < fileControls.length; fc++) fileControls[fc].disabled = false;
  }
  // ---- the live stream (issue #641) and how a page says what it is showing (issue #737) ----
  var live = document.body ? document.body.getAttribute("data-live") : null;
  var es = null;
  var transcriptTimer = null;
  // The transcript's quiet check (issue #1356), stopped with the streams as the call timer is.
  var quietTimer = null;
  var tmark = null;
  var status = document.getElementById("live-status");
  var word = status && typeof status.querySelector === "function" ? status.querySelector("[data-live-word]") : null;
  // The live pill's states, written in from shell.mjs's table, which also draws its first state on the server.
  var LIVE = ${JSON.stringify(Object.fromEntries(Object.entries(LIVE_STATES).filter(([k]) => k !== "start")))};
  function mark(state) {
    var st = LIVE[state];
    if (!status || !st) return;
    status.className = st.cls;
    if (word) word.textContent = st.word;
    if (typeof status.setAttribute === "function") {
      if (st.title) status.setAttribute("title", st.title);
      else status.removeAttribute("title");
    }
  }
  // Whether the console could not read all this page shows (issue #962): the server drew the page so (the pill's
  // ${LIVE_UNREAD_ATTR}), or the hub said so on the stream (event: stale, event: unread). An open stream then says Not
  // live (held), never Live, until the hub says fresh. The navigation's Parked count is outside <main>, so the stale
  // dimming never reached it and a count last seen before the outage stood there as current: it is hidden while a
  // stale holds, as a page loaded in the outage draws none. So are the health dot and each project's number (issue #1449);
  // the projects themselves stay, since they are the way to their pages.
  var unread = !!(status && typeof status.hasAttribute === "function" && status.hasAttribute(${JSON.stringify(LIVE_UNREAD_ATTR)}));
  var navParked = document.getElementById(${JSON.stringify(NAV_PARKED_ID)});
  var navHealth = document.getElementById(${JSON.stringify(NAV_HEALTH_ID)});
  var navProjects = document.getElementById(${JSON.stringify(NAV_PROJECTS_ID)});
  function connected() {
    if (unread) mark("held");
    else mark("on");
  }
  // Called inside outside(): hiding the count can move the bar. kept is whether the page holds panels from before (a
  // stale): only then is the count it shows an old one. After event: unread, and on a page drawn unread, the count is
  // the hub's or the server's own for that read (none where the parked runs were not read).
  function setUnread(on, kept) {
    unread = on;
    var old = on && kept;
    if (navParked) navParked.hidden = old;
    if (navHealth) navHealth.hidden = old;
    // On the panel and not on its numbers, so that a list swapped in meanwhile keeps them hidden too.
    if (navProjects) { if (old) navProjects.setAttribute("data-stale", ""); else navProjects.removeAttribute("data-stale"); }
  }
  // One of the server's live notes at a time (#live-note), or none. noteShown is the one THIS script showed: it only
  // ever takes back its own, so a note the server drew (a panel golden's) stays as drawn.
  var liveNote = document.getElementById("live-note");
  var noteShown = null;
  function note(state) {
    if (state !== null && LIVE_NOTE_KEYS.indexOf(state) < 0) return;
    noteShown = state;
    if (!liveNote || typeof liveNote.querySelectorAll !== "function") return;
    var all = liveNote.querySelectorAll("[data-live-note]");
    outside(function () {
      for (var i = 0; i < all.length; i++) all[i].hidden = all[i].getAttribute("data-live-note") !== state;
    });
  }
  function unnote(state) {
    if (noteShown === state) note(null);
  }
  var mainEl = document.getElementById("main");
  // When the page was last seen whole: the hub's clock (ms) as an instant in the stale note's <time data-since>, shown
  // in the reader's own time as every other <time> is; nothing when the hub had no good render to keep.
  function since(ms) {
    var t = liveNote && typeof liveNote.querySelector === "function" ? liveNote.querySelector("time[data-since]") : null;
    if (!t) return;
    var iso = null;
    try { iso = typeof ms === "number" && isFinite(ms) ? new Date(ms).toISOString() : null; } catch (e) { iso = null; }
    if (iso === null) {
      t.removeAttribute("datetime");
      t.removeAttribute("title");
      t.textContent = "";
      return;
    }
    t.setAttribute("datetime", iso);
    t.removeAttribute("title");
    t.textContent = iso.slice(0, 16).replace("T", " ") + " UTC";
    try { sayTime(t); } catch (e) { /* the time stays UTC */ }
  }
  function closeStreams() {
    if (es) es.close();
    if (transcriptTimer !== null) clearInterval(transcriptTimer);
    transcriptTimer = null;
    if (quietTimer !== null) clearInterval(quietTimer);
    quietTimer = null;
    // A line shown goes with the streams: what the page says next (the retry or sign-out note) is the stream's.
    var quietLine = document.querySelector("[data-transcript-quiet]");
    if (quietLine) quietLine.hidden = true;
    var quietSaid = document.querySelector("[data-quiet-said]");
    if (quietSaid) quietSaid.textContent = "";
  }
  // ---- asking the console what a closed stream meant (probe) ----
  // A caller's on.ok is what a 200 means to it on the first ask: "limit" (a stream the browser closed, refused while the
  // session holds: the stream limit) or "reload" (the console is there and this browser is signed in). on.ended is the
  // reason a 401 goes to sign-in with when its answer names none of the console's own. A 503 or no answer keeps the
  // page and asks again every RETRY_MS, and once that has happened a 200 reloads (the console is back).
  //
  // ONE QUESTION, EVERY CALLER ANSWERED (issue #737). Repeated stream errors and a write's 401 can arrive together. So each probe (in a
  // browser that can ask at all) joins the callers waiting (asks) and says its own "asking", a question goes out only
  // when none is, and its answer settles every caller waiting: the limit is said on every stream the browser has closed
  // and by each caller in its own words, a reload or a sign-in once for all. A guard that dropped the second caller (the
  // first version) left it saying what it said while it asked: the pill Live over a closed page stream, or the
  // transcript's line "reconnecting" for good.
  //
  // A 200 is read for the person first (issue #737): the answer must name the page's own (pageName, pageRole, from the
  // sidebar's .wf-me). The cookie the probe carries is whatever this browser holds NOW: a one-time link opened in another
  // tab (anyone's link, sent to this browser) signs it in as that link's person, and a reload would put their console in
  // a tab this one was using. Another person, or a page that does not say who it is, goes to sign-in with "switched". Only
  // then does a 200 mean the stream limit (the server refuses a stream that says another person 401, which closes it
  // just as a 429 does) or the console being back.
  function samePerson(b) {
    return typeof pageName === "string" && typeof pageRole === "string" && own(b, "name") && own(b, "role") && b.name === pageName && b.role === pageRole;
  }
  // What a probe says while it asks ("asking"), when a 200 means the stream limit ("limit"), and when it cannot ask at
  // all ("guess"): by default the page's pill and notes; the transcript's probe says it on its own status line (on.say),
  // since its stream being refused says nothing about the page's.
  function pageSays(state) {
    if (tmark && !tdone) tmark(state === "asking" ? "reconnecting" : "not live: reload after closing another console tab", "off");
    if (state === "limit") {
      mark("off");
      note("limit");
    } else if (state === "guess") {
      mark("off");
    } else {
      mark("retry");
    }
  }
  // The callers waiting for the answer, oldest first, and whether a question is under way (waiting to go, out, or
  // between a failed one and the next). The queue is emptied only by an answer that settles it: a 200 or a 401.
  var asks = [];
  var probing = false;
  function probe(on, wait) {
    if (typeof fetch !== "function") {
      // A browser that cannot ask: nothing is asked, so this caller neither waits nor joins the callers waiting, and
      // says what is known as it comes. A stream the browser closed is Not live (the stream limit is a guess it cannot
      // check); any other caller keeps the page under the retry note. Nothing loops (a loop that asks nothing would
      // only spin), and every caller is answered on its own, so none is left saying what it said while it asked.
      if (on.ok === "limit") {
        (on.say || pageSays)("guess");
      } else {
        mark("retry");
        note("retry");
      }
      return;
    }
    asks.push(on);
    // This caller's stream is closed (or its write refused) and nothing is known yet: not Live while the question is out
    // (a fetch can hang for minutes).
    (on.say || pageSays)("asking");
    if (probing) return;
    probing = true;
    if (wait) later(function () { ask(false); }, RETRY_MS);
    else ask(false);
  }
  function settled() {
    var callers = asks;
    asks = [];
    return callers;
  }
  // Reached only where the browser has fetch: probe answers a browser without it before anything is queued.
  function ask(failed) {
    var again = function () {
      mark("retry");
      note("retry");
      later(function () { ask(true); }, RETRY_MS);
    };
    fetch("/api/whoami", { credentials: "same-origin", cache: "no-store" }).then(function (res) {
      var read = typeof res.json === "function" ? res.json().catch(function () { return null; }) : Promise.resolve(null);
      return read.then(function (body) { return { status: res.status, body: body }; });
    }).then(function (r) {
      if (r.status === 200) {
        var callers = settled();
        probing = false;
        var reload = failed;
        for (var i = 0; i < callers.length; i++) if (callers[i].ok === "reload") reload = true;
        if (!samePerson(r.body)) {
          mark("out");
          note("out");
          toLogin("switched");
        } else if (reload) {
          location.reload();
        } else {
          // The stream limit, said by every caller in its own words: each stream the browser closed asked for itself,
          // so each says it, whichever asked first. Not "every stream at readyState 2": the transcript's after its run
          // is over is closed too (by this script, on done), and its "ended" line is not the limit's to overwrite.
          for (var j = 0; j < callers.length; j++) (callers[j].say || pageSays)("limit");
        }
      } else if (r.status === 401) {
        // The reason the console's answer gives, else the first one a caller brought (a write's 401 says why).
        var why = null;
        var gone = settled();
        for (var k = 0; k < gone.length && why === null; k++) if (isReason(gone[k].ended)) why = gone[k].ended;
        mark("out");
        note("out");
        toLogin(own(r.body, "ended") && isReason(r.body.ended) ? r.body.ended : why);
      } else if (r.status === 503 && own(r.body, "ended") && r.body.ended === "device-store") {
        // The console answers, but cannot read this browser's remembered sign-in (issue #849): nothing was signed out, so
        // this is neither "not reachable" nor a sign-in. The page keeps what it shows under the note that says so, as a
        // held stream's does, and asks again; the 200 once the record reads reloads it.
        mark("retry");
        unnote("retry");
        outside(function () {
          if (!staleShown) since(null);
          staleShown = true;
          if (mainEl && mainEl.classList) mainEl.classList.add("stale");
          if (staleBody) sayWithCode(staleBody, STALE_DEVICE_BODY);
          note("stale");
        });
        later(function () { ask(true); }, RETRY_MS);
      } else {
        again();
      }
    }, again);
  }
  // The page stream's session end also ends its transcript; tdone never takes this path.
  var ended = false;
  function streamEnded(ev) {
    endSetupPrivate();
    var r = null;
    try {
      var d = JSON.parse(ev && ev.data);
      r = own(d, "ended") && typeof d.ended === "string" && STREAM_ENDS.indexOf(d.ended) >= 0 ? d.ended : null;
    } catch (e) { r = null; }
    closeStreams();
    if (ended || signingOut) return;
    ended = true;
    if (r === STREAM_SHUTDOWN) {
      // The console stopped: the page stays as it is and asks once it has had a moment to go (a reload now could meet
      // it half gone, the browser's own error page). A 401 then means it no longer knows this sign-in.
      mark("retry");
      note("retry");
      if (tmark) tmark("reconnecting", "off");
      probe({ ok: "reload", ended: "restart" }, true);
    } else if (r === "elsewhere") {
      // After a wait (issue #737): a sign-in in another tab ends this one's stream as its answer goes out, and the
      // browser may not have stored the new cookie yet; asked at once, the old cookie read "elsewhere" and this tab left
      // a browser that had just signed in.
      probe({ ok: "reload", ended: "elsewhere" }, true);
    } else {
      mark("out");
      note("out");
      if (tmark) tmark("signed out", "off");
      toLogin(r);
    }
  }
  // The stale note's sentence: the server's (the deployment's data), read once, or this script's own for a tokens file
  // the hub could not read (event: stale's what, issue #737). Only ever set as text: each backticked run of it a code
  // span (as kit.mjs withCode draws the server's), every other run a text node.
  var staleBody = liveNote && typeof liveNote.querySelector === "function" ? liveNote.querySelector('[data-live-note="stale"] .banner__s') : null;
  var staleData = staleBody ? staleBody.textContent : "";
  function sayWithCode(el, sentence) {
    var parts = String(sentence).split("\x60");
    el.textContent = "";
    for (var i = 0; i < parts.length; i++) {
      if (i % 2 === 0) {
        if (parts[i] !== "") el.appendChild(document.createTextNode(parts[i]));
        continue;
      }
      var code = document.createElement("span");
      code.className = "code";
      code.textContent = parts[i];
      el.appendChild(code);
    }
  }
  // Whether this script dimmed the page: the one stale it takes back, on fresh.
  var staleShown = false;
  function unstale() {
    staleShown = false;
    if (mainEl && mainEl.classList) mainEl.classList.remove("stale");
    unnote("stale");
  }
  function openStream() {
    var query = document.body.getAttribute("data-query") || "";
    es = new EventSource("/api/events?page=" + encodeURIComponent(live) + (query ? "&" + query : "") + personQuery);
    es.addEventListener("open", function () {
      connected();
      unnote("retry");
      // Not the dimming: a stream that opens again says nothing yet about the page's data. The hub's first message on it
      // is its state, fresh or stale (live.mjs), and fresh alone takes the dimming back (issue #737: a tab that
      // reconnected while its data still failed showed Live, undimmed, over panels hours old).
    });
    // A dropped stream the browser reconnects by itself (CONNECTING, 0): Reconnecting. One it CLOSED (2: a 429 over the
    // stream limit, a 401, a 503) it never retries, and only the console can say which it was.
    es.addEventListener("error", function () {
      if (es.readyState === 2) probe({ ok: "limit", ended: null }, false);
      else mark("retry");
    });
    es.addEventListener("panel", function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg || typeof msg.id !== "string" || typeof msg.html !== "string") return;
      var el = document.getElementById(msg.id);
      if (!el || !el.hasAttribute("data-panel")) return;
      connected();
      unnote("retry");
      if (msg.id === "p-wrtc-rest" && historyUi && historyUi.updateMarkup) { historyUi.updateMarkup(msg.html); return; }
      // Waits without the held note: inserting it would move the very thing being pressed.
      if (pressed && typeof el.contains === "function" && el.contains(pressed)) pending[el.id] = msg.html;
      else if (inUse(el)) hold(el, msg.html);
      else if (waitsForAsked(el)) pending[el.id] = msg.html;
      else swapPanel(el, msg.html);
    });
    es.addEventListener("stale", function (ev) {
      var at = null;
      var tokens = false;
      try {
        var d = JSON.parse(ev.data);
        at = own(d, "since") && typeof d.since === "number" ? d.since : null;
        tokens = own(d, "what") && (d.what === "tokens" || d.what === "device") ? d.what : false;
      } catch (e) { at = null; }
      // A stale with no time while this page is already dimmed (a lone tab's reconnect: the hub let the view go with its
      // last stream) keeps the time it was told: the panels it holds are still the ones last seen then.
      outside(function () {
        setUnread(true, true);
        connected();
        if (at !== null || !staleShown) since(at);
        staleShown = true;
        if (mainEl && mainEl.classList) mainEl.classList.add("stale");
        if (staleBody) sayWithCode(staleBody, tokens === "device" ? STALE_DEVICE_BODY : tokens ? STALE_TOKENS_BODY : staleData);
        note("stale");
      });
    });
    // The hub drew this stream the panels of a load whose read failed (live.mjs drawDegraded): they say what could
    // not be read themselves, so there is no dimming and no note, only the pill.
    es.addEventListener("unread", function () {
      outside(function () {
        // The panels that follow are drawn now, so nothing is as last seen any more.
        if (staleShown) unstale();
        setUnread(true, false);
        connected();
      });
    });
    es.addEventListener("fresh", function () {
      outside(function () {
        if (staleShown) unstale();
        if (unread) {
          setUnread(false, false);
          connected();
        }
      });
    });
    es.addEventListener("end", streamEnded);
  }
  if (live && typeof EventSource === "function") openStream();
  // ---- a search that narrows the page as it is typed (issue #1706) ----
  // The same address the words' own link has, asked for a moment after the last key: its panels replace the ones here by the rule a live
  // update has (one with an answer half written in it is held, and says so), and the page's own stream goes on under that address. Enter
  // is the form's own: the same words looked for everywhere.
  var narrowTimer = null;
  var narrowTurn = 0;
  function narrowTo(words) {
    var to = new URL(window.location.href);
    ["q", "pick", "part", "all", "kind", "do"].forEach(function (name) { to.searchParams.delete(name); });
    if (words !== "") to.searchParams.set("q", words);
    var path = to.pathname + to.search;
    var turn = ++narrowTurn;
    fetch(path, { cache: "no-store", credentials: "same-origin", headers: { accept: "text/html" } }).then(function (res) {
      return res.ok && !res.redirected ? res.text() : null;
    }).then(function (text) {
      if (text === null || turn !== narrowTurn) return;
      var next = new DOMParser().parseFromString(text, "text/html");
      if (next.body.getAttribute("data-live") !== live) return;
      var panels = document.querySelectorAll("section[data-panel]");
      for (var i = 0; i < panels.length; i++) {
        var from = next.getElementById(panels[i].id);
        if (!from) continue;
        if (inUse(panels[i])) hold(panels[i], from.innerHTML);
        else swapPanel(panels[i], from.innerHTML);
      }
      var row = document.querySelector("[data-narrow]");
      var rowNow = next.querySelector("[data-narrow]");
      if (row && rowNow) row.innerHTML = rowNow.innerHTML;
      document.body.setAttribute("data-query", next.body.getAttribute("data-query") || "");
      window.history.replaceState(null, "", path);
      if (es) { es.close(); openStream(); }
    }).catch(function () { /* the page stays as it is, and Enter still looks */ });
  }
  if (live && typeof fetch === "function" && typeof DOMParser === "function") document.addEventListener("input", function (ev) {
    var box = ev.target;
    if (!box || !box.form || !box.form.hasAttribute("data-narrow-by")) return;
    if (narrowTimer !== null) clearTimeout(narrowTimer);
    narrowTimer = setTimeout(function () { narrowTimer = null; narrowTo(String(box.value).trim()); }, 300);
  });
  // ---- a run's raw log (issue #1360): asked for on a click, once, and never kept by the browser ----
  // The answer is text of a stranger's making: it is written as text, never as markup. An update of the panel draws an empty
  // box again, so what was read is written back into it.
  var runLog = null;
  function fillRunLog(el) {
    var out = el && typeof el.querySelector === "function" ? el.querySelector("[data-run-log-out]") : null;
    if (!out || !runLog) return;
    var said = el.querySelector("[data-run-log-said]");
    if (said) said.textContent = runLog.said;
    out.textContent = runLog.text;
    out.hidden = runLog.text === "";
  }
  document.addEventListener("click", function (ev) {
    var link = ev.target && ev.target.closest ? ev.target.closest("[data-run-log]") : null;
    if (!link || typeof fetch !== "function" || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.button) return;
    ev.preventDefault();
    var panel = function () { return document.getElementById("p-wr-props"); };
    if (runLog && runLog.asking) return;
    var path = link.getAttribute("href");
    runLog = { asking: true, said: "Reading it.", text: "" };
    fillRunLog(panel());
    fetch(path, { cache: "no-store", credentials: "same-origin", headers: { accept: "text/plain" } }).then(function (res) {
      if (res.ok) return res.text().then(function (text) { return { said: res.headers.get("x-run-log-said") || "", text: text }; });
      return res.json().then(function (body) { return { said: "Not shown: " + (body && typeof body.error === "string" ? body.error : "the console refused it") + ".", text: "" }; });
    }).catch(function () { return { said: "Not shown: the console did not answer. Try again.", text: "" }; }).then(function (got) {
      runLog = got;
      fillRunLog(panel());
      var out = panel() ? panel().querySelector("[data-run-log-out]") : null;
      if (out) out.scrollTop = out.scrollHeight;
    });
  });
  // ---- the run transcript: entries share the page's stream (issue #747) ----
  var tbox = document.querySelector("[data-transcript]");
  var tjob = tbox ? tbox.getAttribute("data-job") : null;
  var tseen = Object.create(null);
  var tfilter = "all";
  var tstate = null;
  var tdone = false;
  // Issue #1356 (the WorkLive card): entries that arrived while the reader was scrolled up, when the last one arrived,
  // and how many tool calls are open, for the bar's "N new entries below" and the quiet line.
  var tnew = 0;
  var tlast = null;
  var topen = 0;
  // Whether the newest entry is the run's end: a finished run's entries replay before the stream's tdone, and its end
  // entry already says the run is over.
  var tended = false;
  function transcriptEntries() {
    return tbox ? Array.prototype.slice.call(tbox.querySelectorAll("[data-kind]")) : [];
  }
  // Agent-written text is copied only from the server-escaped entries. Setting textContent keeps a question that
  // contains markup as text; panels themselves carry empty slots, including after a live swap.
  // A request in full is the hero, ahead of the page's other cards. Move the existing panel node, never
  // clone it: its form, held input, and the independent transcript box survive the next state change.
  function placeRunChat() {
    var chat = document.getElementById("p-chat");
    var live = document.querySelector(".run-did");
    var asked = document.getElementById("p-question");
    if (!chat || !live || !asked || typeof chat.querySelector !== "function") return;
    // Else it stands under the transcript's box, as the page is drawn (PAGE_LAYOUT.run). The draft answer comes after both.
    var full = !!chat.querySelector(".ny--full");
    if (full && chat.parentNode === live && asked.parentNode) asked.parentNode.insertBefore(chat, asked);
    else if (!full && chat.parentNode !== live) live.appendChild(chat);
  }
  // Issue #1713: Follow or Hold, kept here since an update draws the panel that holds the two anew.
  var thold = false;
  function holdState() {
    var buttons = document.querySelectorAll("[data-transcript-hold]");
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute("aria-pressed", String((buttons[i].getAttribute("data-transcript-hold") === "1") === thold));
  }
  function linesWord(n) { return n + (n === 1 ? " line" : " lines"); }
  // The change that is drawn now, so an entry that brings no newer one leaves it, and the place a reader has in it, alone.
  var tmade = null;
  // Changed so far: the newest change's lines, cloned from its own entry, and what every change that did not fail adds up to. The
  // counts are "at least" where one was cut in the stream, or a line of it was left out, or the stream no longer starts at the run's
  // start; what a new file took out is not known, and is said as that. A restart publishes the same calls again, so the sums start over.
  function fillMade() {
    var box = document.querySelector("[data-made]");
    if (!box || !tbox) return;
    var paths, files, added, removed, least, blind, last;
    function start(part) { paths = Object.create(null); files = 0; added = 0; removed = 0; least = part; blind = false; last = null; }
    // The start is there where the first entry is a session's own, or says that the file was written anew: a message or a note may be a later one.
    var entries = transcriptEntries();
    start(entries.length > 0 && entries[0].getAttribute("data-kind") !== "reset" && !entries[0].hasAttribute("data-session-start"));
    entries.forEach(function (entry) {
      var kind = entry.getAttribute("data-kind");
      // A new try of the run begins its session anew, and the page that stayed open still holds the entries of the one before.
      if (kind === "reset" || entry.hasAttribute("data-session-start")) { start(false); return; }
      if (kind === "skipped") { least = true; return; }
      if (kind !== "tool-call" || entry.getAttribute("data-result") === "error") return;
      var change = entry.querySelector("[data-change]");
      if (!change) return;
      // An earlier run of the session made it, or nobody knows whether that run or this one did.
      var prior = entry.getAttribute("data-prior");
      if (prior) { if (prior === "?") least = true; return; }
      var path = change.getAttribute("data-path") || "";
      if (!paths["$" + path]) { paths["$" + path] = true; files += 1; }
      if (change.hasAttribute("data-added")) added += Number(change.getAttribute("data-added")); else least = true;
      if (change.hasAttribute("data-removed")) removed += Number(change.getAttribute("data-removed")); else blind = true;
      last = change;
    });
    box.hidden = last === null;
    var diff = box.querySelector("[data-made-diff]"), said = box.querySelector("[data-made-said]");
    if (diff && (tmade !== last || !diff.firstChild)) {
      diff.textContent = "";
      if (last && last.firstElementChild) diff.appendChild(last.firstElementChild.cloneNode(true));
      tmade = last;
    }
    if (said) said.textContent = last === null ? "" : (least ? "at least " : "") + files + (files === 1 ? " file, " : " files, ") + linesWord(added) + " added, " + (blind && removed === 0 ? "taken out not known" : (blind && !least ? "at least " : "") + removed + " taken out");
  }
  function fillRunSlots() {
    placeRunChat();
    holdState();
    if (!tbox) return;
    var entries = transcriptEntries();
    fillMade();
    // What pi said last, on an ended run's page: its own words, for the operator whose stream this is.
    var said = document.querySelector("[data-run-said]");
    if (said) {
      var words = "";
      for (var n = entries.length - 1; n >= 0 && words === ""; n--) {
        if (entries[n].getAttribute("data-kind") !== "assistant") continue;
        var pre = entries[n].querySelector("pre");
        words = pre ? pre.textContent : "";
      }
      said.textContent = words;
    }
    var question = document.querySelector("[data-run-question]");
    var tools = document.querySelector("[data-recovery-tools]");
    if (question) {
      var answer = "";
      for (var i = 0; i < entries.length; i++) {
        var kind = entries[i].getAttribute("data-kind");
        if (kind === "reset") answer = "";
        if (kind === "assistant") {
          var text = entries[i].querySelector("pre");
          if (text) answer = text.textContent;
        }
      }
      question.textContent = answer;
    }
    if (tools) {
      tools.textContent = "";
      entries.filter(function (entry) { return entry.getAttribute("data-kind") === "tool-call" || entry.getAttribute("data-kind") === "tool-result"; }).slice(-3).forEach(function (entry) { var clone = entry.cloneNode(true); clone.hidden = false; tools.appendChild(clone); });
    }
    if (tstate && tmark) tmark(tstate.text, tstate.cls);
  }
  placeRunChat();
  function transcriptFollowing() {
    if (!tbox) return true;
    return tbox.scrollHeight - tbox.scrollTop - tbox.clientHeight < 24;
  }
  function followingState() {
    var follows = transcriptFollowing();
    var label = document.querySelector("[data-transcript-following]");
    var newest = document.querySelector("[data-transcript-newest]");
    if (follows) tnew = 0;
    if (label) label.textContent = follows ? ${JSON.stringify(TRANSCRIPT_WORDS.following)} : tnew > 0 ? tnew + (tnew === 1 ? " new entry below" : " new entries below") : ${JSON.stringify(TRANSCRIPT_WORDS.stopped)};
    if (newest) newest.hidden = follows;
  }
  // No sign of life for TRANSCRIPT_QUIET_MS and no tool call open: the worker may be gone, and Fleet knows
  // (transcript.mjs). The sign of life is the newest entry's time or the run progress's last write, whichever is later:
  // the worker rewrites progress every 30 s while a model takes minutes over one answer, and the progress panel the stream
  // keeps current says when (panels/run.mjs, data-progress-at), so a long answer is not called quiet.
  function lastSign() {
    var at = tlast;
    var prog = document.querySelector("[data-progress-at]");
    var p = prog ? Number(prog.getAttribute("data-progress-at")) : NaN;
    if (isFinite(p) && p > 0) at = Math.max(at, Math.min(p, Date.now()));
    return at;
  }
  function quietCheck() {
    var line = document.querySelector("[data-transcript-quiet]");
    if (!line) return;
    // Judged only once the run has written (a queued run, an expired transcript or a run with none has nothing to be quiet
    // about), on an open stream (one reconnecting or closed says so on its own line), and on a page not shown as last seen
    // (the stale note says why; the worker is not to blame for what this page could not read).
    var main = document.getElementById("main");
    var behind = !!(main && main.classList && main.classList.contains("stale"));
    var since = tlast === null ? 0 : Date.now() - lastSign();
    var quiet = tlast !== null && !tdone && !tended && !behind && topen === 0 && !!es && es.readyState === 1 && since >= ${TRANSCRIPT_QUIET_MS};
    var said = quiet ? String(line.getAttribute("data-transcript-quiet") || "").replace("{minutes}", String(Math.floor(since / 60000))) : "";
    // The sentence the server drew with the run's host in it (transcript.mjs quietText), the minutes written here and
    // counted on in the tile; the live region beside it is told once, as the line appears, so a screen reader is not
    // read the same line again each minute.
    var words = line.querySelector("[data-quiet-words]");
    if (words && words.textContent !== said) words.textContent = said;
    var region = document.querySelector("[data-quiet-said]");
    if (region && line.hidden === quiet) region.textContent = said;
    line.hidden = !quiet;
  }
  // A filter's buttons stand with the transcript opened whole. In short has none, so it shows what every kind did.
  function filterEnds() { if (tfilter !== "all" && location.hash !== "#transcript") { tfilter = "all"; filterTranscript(); } }
  function filterTranscript() {
    transcriptEntries().forEach(function (entry) {
      var kind = entry.getAttribute("data-kind");
      var tool = kind === "tool-call" || kind === "tool-result" || kind === "skill";
      entry.hidden = tfilter === "tools" ? !tool : tfilter === "messages" ? kind !== "user" && kind !== "assistant" && kind !== "steer" : false;
    });
    var buttons = document.querySelectorAll("[data-transcript-filter]");
    for (var i = 0; i < buttons.length; i++) buttons[i].setAttribute("aria-pressed", String(buttons[i].getAttribute("data-transcript-filter") === tfilter));
    followingState();
  }
  // Issue #1201: a tool result is drawn inside the call it answers. The server drew both with the call's token
  // (data-call) and the call with an empty [data-call-result] slot; the result's fold is MOVED into that slot and the
  // result's own article removed, so a call and its result are one entry. A failed one opens both folds and says
  // "failed" in its header, a finished one how long its tool ran. Only nodes the server drew are moved, and only
  // textContent is written. A result whose call is not in the box (trimmed from the stream's start, or past a reset)
  // stays where it is, as every result did before.
  var CALL_TOKEN_RE = /^[0-9a-f]{16}$/;
  var failedAt = -1;
  function tookText(ms) {
    if (!isFinite(ms) || ms < 0) return "";
    if (ms < 1000) return "took " + Math.round(ms) + " ms";
    if (ms < 60000) return "took " + (Math.round(ms / 100) / 10) + " s";
    return "took " + Math.floor(ms / 60000) + " min " + Math.round((ms % 60000) / 1000) + " s";
  }
  // Only the entry just appended is paired, once: a result whose call is not in the box is tried when it arrives and then
  // left, so a stream of orphans costs one look each. It goes with the LAST call of its token that holds no result yet:
  // a recovery or a reset publishes the same calls again, and the copy it answers is the newest.
  function pairCalls(result) {
    if (!tbox || !result || typeof result.getAttribute !== "function" || result.getAttribute("data-kind") !== "tool-result") return;
    var token = result.getAttribute("data-call") || "";
    if (!CALL_TOKEN_RE.test(token)) return;
    var calls = tbox.querySelectorAll('[data-kind="tool-call"][data-call="' + token + '"]');
    var call = null;
    for (var i = calls.length - 1; i >= 0; i--) {
      if (!calls[i].hasAttribute("data-result")) { call = calls[i]; break; }
    }
    if (call) {
      var holder = call.querySelector("[data-call-result]");
      var fold = result.querySelector("[data-tool-result]");
      if (!holder || !fold) return;
      var failed = result.getAttribute("data-error") === "1";
      holder.appendChild(fold);
      call.setAttribute("data-result", failed ? "error" : "ok");
      var outcome = call.querySelector("[data-call-outcome]");
      var took = result.hasAttribute("data-ms") ? tookText(Number(result.getAttribute("data-ms"))) : "";
      if (failed) {
        call.classList.add("tx__e--error");
        var args = call.querySelector("[data-tool-args]");
        if (args) args.setAttribute("open", "");
        fold.setAttribute("open", "");
      }
      if (outcome) outcome.textContent = failed ? (took ? "failed, " + took : "failed") : took;
      result.remove();
    }
  }
  // The failed calls in the box, in order: a paired call that failed, and a failed result drawn alone.
  function failedEntries() {
    return tbox ? Array.prototype.slice.call(tbox.querySelectorAll('[data-result="error"], [data-kind="tool-result"][data-error="1"]')) : [];
  }
  function failedCount() {
    var button = document.querySelector("[data-transcript-failed]");
    if (!button) return;
    var n = failedEntries().length;
    button.hidden = n === 0;
    button.textContent = "Failed calls: " + n;
  }
  function nextFailed() {
    var list = failedEntries();
    if (list.length === 0) return;
    failedAt = (failedAt + 1) % list.length;
    var target = list[failedAt];
    if (target.hidden) { tfilter = "all"; filterTranscript(); }
    target.scrollIntoView({ block: "center" });
    followingState();
  }
  function transcriptTimers() {
    var entries = transcriptEntries();
    // A call with a token runs until its result is drawn inside it; one without (an older worker's) is paired with the
    // results of its tool by order, as before.
    var active = Object.create(null);
    var open = [];
    entries.forEach(function (entry) {
      var kind = entry.getAttribute("data-kind");
      var tool = entry.getAttribute("data-tool") || "?";
      var token = entry.getAttribute("data-call");
      if (kind === "reset" || kind === "end") { active = Object.create(null); open = []; }
      else if (kind === "tool-result" && !token && active[tool]) active[tool].shift();
      else if (kind === "tool-call" && token) { if (!entry.hasAttribute("data-result")) open.push(entry); }
      else if (kind === "tool-call") {
        if (!active[tool]) active[tool] = [];
        active[tool].push(entry);
      }
      var old = entry.querySelector("[data-call-elapsed]");
      if (old) old.remove();
    });
    if (tdone) return;
    Object.keys(active).forEach(function (tool) { open = open.concat(active[tool]); });
    topen = open.length;
    open.forEach(function (entry) {
      var ts = Number(entry.getAttribute("data-ts"));
      if (!isFinite(ts) || ts <= 0) return;
      var span = document.createElement("span");
      span.setAttribute("data-call-elapsed", "");
      span.className = "muted mono";
      span.textContent = "running " + Math.max(0, Math.floor((Date.now() - ts) / 1000)) + "s";
      var timer = entry.querySelector("[data-tool-timer]") || entry.querySelector("header");
      if (timer) timer.appendChild(span);
    });
  }
  if (tbox && tjob && es) {
    tmark = function (text, cls) {
      tstate = { text: text, cls: cls };
      var status = document.querySelector("[data-transcript-status]");
      if (!status) return;
      status.textContent = text;
      status.setAttribute("data-stream-state", cls);
    };
    es.addEventListener("error", function () {
      if (!tdone) tmark("reconnecting", "off");
      // A stream the browser closed reconnects no more: the quiet check stops with it.
      if (es.readyState === 2 && quietTimer !== null) { clearInterval(quietTimer); quietTimer = null; }
      quietCheck();
    });
    es.addEventListener("entry", function (ev) {
      var msg;
      try { msg = JSON.parse(ev.data); } catch (e) { return; }
      if (!msg || typeof msg.html !== "string") return;
      var id = ev.lastEventId;
      if (id && tseen[id]) return;
      if (id) tseen[id] = true;
      var atBottom = transcriptFollowing();
      tbox.insertAdjacentHTML("beforeend", msg.html);
      var appended = tbox.children ? tbox.children[tbox.children.length - 1] : null;
      // When the run last wrote: the newest entry's own time (the worker's, never later than this clock), so the entries a
      // page replays as it opens do not read as fresh; an entry with none counts from now.
      var ts = appended && typeof appended.getAttribute === "function" ? Number(appended.getAttribute("data-ts")) : NaN;
      var at = isFinite(ts) && ts > 0 ? Math.min(ts, Date.now()) : Date.now();
      if (tlast === null || at > tlast) tlast = at;
      // A resumed attempt may publish again after an earlier end on the same run key.
      tdone = false;
      tended = !!(appended && typeof appended.getAttribute === "function" && appended.getAttribute("data-kind") === "end");
      if (transcriptTimer === null) transcriptTimer = setInterval(transcriptTimers, 1000);
      if (quietTimer === null) quietTimer = setInterval(quietCheck, 15000);
      try { localTimes(tbox); } catch (e) { /* keep UTC */ }
      pairCalls(appended);
      filterTranscript();
      // Counted below the reader only when it shows there: a result drawn into its call above, or an entry the filter
      // hides, adds nothing below.
      if (!atBottom && appended && appended.parentNode === tbox && !appended.hidden) tnew += 1;
      transcriptTimers();
      failedCount();
      fillRunSlots();
      if (atBottom && !thold) tbox.scrollTop = tbox.scrollHeight;
      followingState();
      quietCheck();
      tmark("live", "on");
    });
    es.addEventListener("tdone", function (ev) {
      tdone = true;
      if (quietTimer !== null) clearInterval(quietTimer);
      quietTimer = null;
      quietCheck();
      if (transcriptTimer !== null) clearInterval(transcriptTimer);
      transcriptTimer = null;
      var outcome = "unknown";
      try {
        var d = JSON.parse(ev.data);
        if (d && typeof d.outcome === "string") outcome = d.outcome;
      } catch (e) { /* keep unknown */ }
      tmark("ended (" + outcome + ")", "ended");
      var ends = tbox.querySelectorAll("[data-transcript-end]");
      for (var i = 0; i < ends.length; i++) ends[i].textContent = "The run is over (" + outcome + ").";
      fillRunSlots();
      transcriptTimers();
      // The page stream stays open: its panels still change after the transcript ends.
    });
    tbox.addEventListener("scroll", followingState);
    if (typeof window === "object" && window && typeof window.addEventListener === "function") window.addEventListener("hashchange", filterEnds);
    document.addEventListener("click", function (ev) {
      var filter = ev.target && ev.target.closest ? ev.target.closest("[data-transcript-filter]") : null;
      if (filter) { tfilter = filter.getAttribute("data-transcript-filter"); filterTranscript(); }
      var hold = ev.target && ev.target.closest ? ev.target.closest("[data-transcript-hold]") : null;
      if (hold) { thold = hold.getAttribute("data-transcript-hold") === "1"; holdState(); if (!thold) { tbox.scrollTop = tbox.scrollHeight; followingState(); } }
      var newest = ev.target && ev.target.closest ? ev.target.closest("[data-transcript-newest]") : null;
      if (newest) { thold = false; holdState(); tbox.scrollTop = tbox.scrollHeight; followingState(); }
      var failedJump = ev.target && ev.target.closest ? ev.target.closest("[data-transcript-failed]") : null;
      if (failedJump) nextFailed();
    });
    es.addEventListener("open", function () { if (tstate && tstate.text === "reconnecting" && !tdone) tmark("live", "on"); });
    filterTranscript();
  }
  var historyUi = null;
  function legacyHistory() { return (${historyBrowser.toString()})({ document: document, location: location, history: history, fetch: typeof fetch === "function" ? fetch : null, render: function (markup) { swapPanel(document.getElementById("p-wrtc-rest"), markup); }, zooms: ${JSON.stringify(TIMELINE_ZOOMS)}, time: (${timelineLocalTime.toString()}), localTimes: localTimes, personHeader: PERSON_HEADER, person: pagePerson, onAuth: function () { probe(); } }); }
  // Issue #1191: the fleet chat docked on every page (chat-dock.mjs): its mode on the page's class and the dock, kept in
  // a cookie that names this person (read by the server as it draws the next page), and its script loaded once the dock
  // is open. Escape over the page returns an overlay to the sidebar; the top bar's button opens and closes it.
  var chatDock = document.getElementById("fc-dock");
  // The keys as this person's keyboard has them (drawn as a Mac's).
  if (!/Mac|iPhone|iPad/.test(String(navigator.platform || navigator.userAgent || ""))) {
    var chatKeys = document.querySelectorAll("[data-chat-keys]");
    for (var ck = 0; ck < chatKeys.length; ck++) chatKeys[ck].textContent = "Ctrl K";
  }
  if (chatDock) {
    var dockPage = chatDock.parentElement;
    var dockStarted = false;
    var dockApi = null;
    // Below the dock's column width, open is the rail until the person opens it on this page: a drawer, never kept.
    var dockNarrow = function () { try { return typeof window.matchMedia === "function" && window.matchMedia(${JSON.stringify(`(max-width: ${windowWas(DOCK_NARROW_MAX)}px)`)}).matches; } catch (e) { return false; } };
    // Ask pi is drawn twice (the top line and the sidebar's foot, chat-dock.mjs chatButtonHtml): both say the same.
    var askToggles = function (expanded) {
      var all = document.querySelectorAll("[data-chat-dock-toggle][aria-expanded]");
      for (var i = 0; i < all.length; i++) all[i].setAttribute("aria-expanded", expanded);
    };
    var dockShown = function (on) {
      if (dockPage && dockPage.classList) dockPage.classList.toggle("page--chat-shown", on);
      if (dockNarrow() && chatDock.getAttribute("data-mode") === "open") askToggles(on ? "true" : "false");
    };
    // The keyboard goes into the dock's box once the dock has drawn it (its script may still be loading), and back to
    // the button that opened the drawer when Escape closes it.
    var dockWantsFocus = false;
    var dockOpener = null;
    var dockFocus = function () {
      if (dockApi && dockApi.mounted && typeof dockApi.mounted.then === "function") { dockApi.mounted.then(function () { if (typeof dockApi.focus === "function") dockApi.focus(); }); return; }
      dockWantsFocus = true;
    };
    // A page's button that asks the fleet chat something (data-chat-say, issue #1242): the chat opens beside the page with the
    // question in its box, for the person to read, change and send. The page stays, and with it whatever is typed in its forms.
    var dockWords = null;
    var dockTell = function () {
      if (dockWords === null || !dockApi || !dockApi.mounted || typeof dockApi.mounted.then !== "function") return;
      var words = dockWords;
      dockWords = null;
      dockApi.mounted.then(function () { if (typeof dockApi.say === "function") dockApi.say(words); });
    };
    var startDock = function () {
      if (dockStarted) return;
      dockStarted = true;
      var said = function (words) { var body = chatDock.querySelector("[data-chat-dock-body]"); if (body) { var p = document.createElement("p"); p.className = "as-line"; p.textContent = words; body.replaceChildren(p); } };
      var go = function () {
        try {
          dockApi = window.piDispatchChatDock({ dock: chatDock, who: pageName, person: pagePerson, personHeader: PERSON_HEADER, onAuth: function () { probe(); } });
          if (dockWantsFocus) { dockWantsFocus = false; dockFocus(); }
          dockTell();
        }
        catch (e) { said("The Assistant could not start in this browser; reload the page."); }
      };
      if (typeof window.piDispatchChatDock === "function") return go();
      var dockJs = document.createElement("script"); dockJs.src = "/static/chat.js";
      dockJs.onload = go;
      dockJs.onerror = function () { said("The Assistant's script could not load; reload the page."); };
      document.head.appendChild(dockJs);
    };
    var overlayOut = function () { return false; };
    // Over the page the Assistant is a dialog: what is under it takes no key and no press until it goes (issue #1364).
    var dockModal = function () {
      var over = chatDock.getAttribute("data-mode") === "overlay";
      if (over) { chatDock.setAttribute("role", "dialog"); chatDock.setAttribute("aria-modal", "true"); }
      else { chatDock.removeAttribute("role"); chatDock.removeAttribute("aria-modal"); }
      var beside = dockPage && dockPage.children ? [].slice.call(dockPage.children) : [];
      var skip = document.querySelector("a.skip");
      if (skip) beside.push(skip);
      for (var i = 0; i < beside.length; i++) {
        var node = beside[i];
        if (node === chatDock || (node.classList && node.classList.contains("fc-dockbar__scrim"))) continue;
        if (over && !node.hasAttribute("inert")) { node.setAttribute("inert", ""); node.setAttribute("data-chat-under", ""); }
        else if (!over && node.hasAttribute("data-chat-under")) { node.removeAttribute("inert"); node.removeAttribute("data-chat-under"); }
      }
    };
    var dockPressed = function (mode) {
      var pressed = chatDock.querySelectorAll("button[data-chat-mode]");
      for (var i = 0; i < pressed.length; i++) if (pressed[i].hasAttribute("aria-pressed")) pressed[i].setAttribute("aria-pressed", pressed[i].getAttribute("data-chat-mode") === mode ? "true" : "false");
    };
    var dockMode = function (mode) {
      ["open", "overlay", "closed"].forEach(function (m) { if (dockPage && dockPage.classList) dockPage.classList.toggle("page--chat-" + m, m === mode); });
      chatDock.setAttribute("data-mode", mode);
      dockPressed(mode);
      dockModal();
      askToggles(mode === "closed" ? "false" : "true");
      if (typeof pageName === "string" && pageName !== "") { try { document.cookie = "pd_chat_dock=" + encodeURIComponent(pageName + ":" + mode) + "; Path=/; SameSite=Strict; Max-Age=31536000"; } catch (e) { /* the mode holds for this page only */ } }
      if (mode !== "closed") startDock();
    };
    var dockShowing = function () {
      var mode = chatDock.getAttribute("data-mode");
      return mode === "overlay" || (mode === "open" && (!dockNarrow() || (dockPage && dockPage.classList.contains("page--chat-shown"))));
    };
    document.addEventListener("click", function (e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-chat-mode], [data-chat-dock-toggle]") : null;
      if (!t) return;
      var mode = chatDock.getAttribute("data-mode");
      if (t.hasAttribute("data-chat-dock-toggle")) {
        e.preventDefault();
        // Narrow and open: the button shows and hides the drawer; the kept choice stays open.
        if (mode === "open" && dockNarrow()) { var on = !dockPage.classList.contains("page--chat-shown"); dockShown(on); startDock(); if (on) { dockOpener = t; setTimeout(dockFocus, 0); } return; }
        var next = mode === "closed" ? "open" : "closed";
        dockMode(next);
        if (next === "open") { dockShown(true); setTimeout(dockFocus, 0); }
        return;
      }
      var want = t.getAttribute("data-chat-mode");
      // An Assistant opened with the keys: a press on the page behind it, or on its Close, goes back to what was there. Any other choice is kept.
      if ((want === "closed" || t.classList.contains("fc-dockbar__scrim")) && overlayOut()) return;
      overBefore = null;
      // The rail's button, narrow: the drawer opens, as the top bar's does.
      if (want === "open" && mode === "open" && dockNarrow()) { dockOpener = t; dockShown(true); startDock(); setTimeout(dockFocus, 0); return; }
      dockMode(want);
      if (want === "open" || want === "overlay") { dockShown(true); setTimeout(dockFocus, 0); }
      // Closed: the keyboard goes to the button that opens it again.
      if (want === "closed") { var rail = chatDock.querySelector(".fc-dockbar__rail button"); if (rail) setTimeout(function () { rail.focus(); }, 0); }
    });
    // Cmd K, or Ctrl K (issue #1364): the Assistant over the page, the cursor in its box, and back on Escape or the same keys again.
    // It is a glance: the kept choice (sidebar or closed) is not touched, and what had the keyboard gets it back.
    var overBefore = null;
    var overShow = function (mode) {
      ["open", "overlay", "closed"].forEach(function (m) { if (dockPage && dockPage.classList) dockPage.classList.toggle("page--chat-" + m, m === mode); });
      chatDock.setAttribute("data-mode", mode);
      dockPressed(mode);
      dockModal();
      askToggles(mode === "closed" ? "false" : "true");
    };
    var overClose = function () {
      var was = overBefore;
      overBefore = null;
      overShow(was.mode);
      dockShown(was.shown);
      var to = was.focus && was.focus.isConnected && typeof was.focus.focus === "function" && was.focus !== document.body ? was.focus : null;
      if (to) to.focus();
    };
    document.addEventListener("keydown", function (e) {
      if (!e || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || (e.metaKey && e.ctrlKey) || String(e.key).toLowerCase() !== "k") return;
      // A dialog of the page's own keeps the keyboard.
      if (document.querySelector("dialog[open]")) return;
      e.preventDefault();
      if (overBefore !== null) return overClose();
      if (chatDock.getAttribute("data-mode") === "overlay") return dockFocus();
      overBefore = { mode: chatDock.getAttribute("data-mode"), shown: Boolean(dockPage && dockPage.classList.contains("page--chat-shown")), focus: document.activeElement };
      overShow("overlay");
      startDock();
      setTimeout(dockFocus, 0);
    });
    overlayOut = function () { if (overBefore === null) return false; overClose(); return true; };
    document.addEventListener("click", function (e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-chat-say]") : null;
      // A press that asks for another tab is the link's own.
      if (!t || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      // A box's words go with it (issue #1359, Automations' Or say it): the field the button names, after the button's own lead.
      // An empty box opens nothing: the keyboard goes to it.
      var sayField = t.hasAttribute("data-chat-say-field") ? document.getElementById(t.getAttribute("data-chat-say-field")) : null;
      var typed = sayField && typeof sayField.value === "string" ? sayField.value.trim() : "";
      if (t.hasAttribute("data-chat-say-field") && typed === "") { if (sayField && typeof sayField.focus === "function") sayField.focus(); return; }
      dockWords = t.getAttribute("data-chat-say") + typed;
      if (chatDock.getAttribute("data-mode") === "closed") dockMode("open");
      dockOpener = t;
      dockShown(true);
      startDock();
      dockTell();
    });
    document.addEventListener("keydown", function (e) {
      if (!e || e.key !== "Escape") return;
      // A menu or a preview of the page's own takes its own Escape: the person menu's handler, which runs first, has
      // already shut it and marked the key handled.
      if (e.defaultPrevented || document.querySelector("details.wf-menu[open]")) return;
      if (overlayOut()) return;
      if (chatDock.getAttribute("data-mode") === "overlay") { dockMode("open"); return; }
      if (chatDock.getAttribute("data-mode") === "open" && dockNarrow() && dockPage.classList.contains("page--chat-shown")) {
        dockShown(false);
        // Back to the button that opened the drawer, or the rail's where that one is not drawn (on a phone Ask pi is
        // the tab bar's, and the sidebar's and the top line's are not shown).
        var back = dockOpener && typeof dockOpener.getClientRects === "function" && dockOpener.getClientRects().length > 0 ? dockOpener : chatDock.querySelector(".fc-dockbar__rail button");
        if (back && typeof back.focus === "function") back.focus();
      }
    });
    // Loaded where it shows: open on a wide window, or the overlay; narrow, when the person opens it.
    if (chatDock.getAttribute("data-mode") === "open" && dockNarrow()) dockShown(false);
    if (dockShowing()) startDock();
    dockModal();
  }
  // Issue #1191: the Assistant's page loads its own script, the AI SDK's chat state over the console's chat routes.
  if (page === "chat") {
    // Sidebar and Overlay on its own page (issue #1364): the choice is kept as the dock keeps it, and the browser goes back to the page
    // of this console it came from, or Home.
    document.addEventListener("click", function (e) {
      var t = e && e.target && typeof e.target.closest === "function" ? e.target.closest("[data-chat-go]") : null;
      if (!t || typeof pageName !== "string" || pageName === "") return;
      try { document.cookie = "pd_chat_dock=" + encodeURIComponent(pageName + ":" + t.getAttribute("data-chat-go")) + "; Path=/; SameSite=Strict; Max-Age=31536000"; } catch (x) { /* it opens as it was kept */ }
      var from = null;
      try { from = document.referrer ? new URL(document.referrer) : null; } catch (x) { from = null; }
      location.assign(from && from.origin === location.origin && from.pathname !== "/chat" && from.pathname !== "/login" ? from.pathname + from.search : "/");
    });
    var chatPanel = document.querySelector("#p-wapc-chat [data-chat-seed]");
    // Its own page has the box already: the keys go there.
    document.addEventListener("keydown", function (e) {
      if (!e || e.defaultPrevented || e.isComposing || e.repeat || e.altKey || e.shiftKey || !(e.metaKey || e.ctrlKey) || (e.metaKey && e.ctrlKey) || String(e.key).toLowerCase() !== "k" || document.querySelector("dialog[open]")) return;
      var box = document.querySelector("#p-wapc-chat textarea:not([disabled])");
      if (!box) return;
      e.preventDefault();
      box.focus();
    });
    if (chatPanel) {
      var chatJs = document.createElement("script"); chatJs.src = "/static/chat.js";
      chatJs.onload = function () {
        try { window.piDispatchChat({ panel: chatPanel, list: document.getElementById("p-wapc-list"), who: pageName, person: pagePerson, personHeader: PERSON_HEADER, onAuth: function () { probe(); } }); }
        catch (e) { var said = chatPanel.querySelector("[data-chat-status]"); if (said) { said.textContent = "The chat could not start in this browser; reload the page."; said.hidden = false; } }
      };
      chatJs.onerror = function () { var said = chatPanel.querySelector("[data-chat-status]"); if (said) { said.textContent = "The chat's script could not load; reload the page."; said.hidden = false; } };
      document.head.appendChild(chatJs);
    }
  }
  // Issue #1721: the browser of every run that is kept stands behind A time of your own on the Timeline page, and loads the first time that is
  // opened: its library is large, and most who open the page read the chart above it. One a person had open is open again after a reload.
  function mountRunTimeline() {
    if (historyUi) return;
    var timelinePanel = document.getElementById("p-wrtc-rest");
    if (timelinePanel && timelinePanel.querySelector("[data-timeline-seed]") && typeof ResizeObserver === "function") {
      var latestTimeline = null;
      historyUi = { held: function () { return true; }, init: function () {}, updateMarkup: function (markup) { latestTimeline = markup; } };
      var timelineCss = document.createElement("link"); timelineCss.rel = "stylesheet"; timelineCss.href = "/static/timeline.css";
      var timelineJs = document.createElement("script"); timelineJs.src = "/static/timeline.js";
      function timelineFallback() { var status = timelinePanel.querySelector("[data-history-status]"); if (status) status.textContent = "Interactive timeline could not load. The history controls below remain available."; historyUi = legacyHistory(); }
      timelineCss.onerror = timelineFallback;
      timelineCss.onload = function () {
        timelineJs.onload = function () {
          try { historyUi = window.piDispatchTimeline({ panel: timelinePanel, person: pagePerson, personHeader: PERSON_HEADER, onAuth: function () { probe(); } }); if (latestTimeline) historyUi.updateMarkup(latestTimeline); }
          catch (e) { timelinePanel.classList.remove("timeline-enhanced"); timelinePanel.querySelector("[data-timeline-app]").hidden = true; timelinePanel.querySelector("[data-timeline-fallback]").hidden = false; timelineFallback(); }
        };
        timelineJs.onerror = timelineFallback; document.head.appendChild(timelineJs);
      };
      document.head.appendChild(timelineCss);
    } else historyUi = legacyHistory();
  }
  if (page === "timeline" && typeof document.addEventListener === "function") {
    // A fold's toggle does not bubble, and a swap of the panel draws the fold anew, so it is heard on its way down.
    document.addEventListener("toggle", function (ev) { if (ev.target && ev.target.id === "hr-own" && ev.target.hasAttribute("open")) mountRunTimeline(); }, true);
    var ownFold = document.querySelector('details[id="hr-own"]');
    if (ownFold && history.state && history.state.runTimeline) ownFold.open = true;
    if (ownFold && ownFold.hasAttribute("open")) mountRunTimeline();
  }
  // Issue #1355: on a phone a page's views are one row that scrolls, so the open one is brought into it: a project has five,
  // and its last two stood past the edge with nothing to say where the reader is. The row alone moves, never the page.
  var openView = typeof document.querySelector === "function" ? document.querySelector('.wf-views [aria-current="page"]') : null;
  var viewRow = openView && openView.parentNode;
  if (viewRow && viewRow.scrollWidth > viewRow.clientWidth && typeof openView.getBoundingClientRect === "function") {
    var past = openView.getBoundingClientRect().right - viewRow.getBoundingClientRect().right;
    if (past > 0) viewRow.scrollLeft += Math.ceil(past);
  }
  // Issue #1363: every roadmap's timeline is drawn by the server (a project's own on its Roadmap tab, every project's on Projects >
  // Timeline), so no page but the run timeline loads the timeline library. Issue #1294: on a project's own, for an operator on a
  // console that takes changes, a row dragged within its lane moves the item there (the board's script, below).
  if (page === "project-roadmap") {
    // A page's phone layout serves up to the window whose content is a phone's (shell-geometry.mjs shellMedia: 988 px
    // beside the sidebar), so the boards load where the page draws them, never where it draws its phone menus.
    var narrow = typeof window.matchMedia === "function" && window.matchMedia(${JSON.stringify(`(max-width: ${PAGE_PHONE_MAX}px)`)}).matches;
    // Issue #1294: where the page drew an operator's board or Move menu, the line and live region that say each move are
    // made now, before the first one speaks; and the board's drag (SortableJS, /static/board.js) is loaded for the
    // lanes, not on a phone, where the Move menu is the way. A board whose script does not load keeps its menus.
    if (page === "project-roadmap" && slot && typeof document.querySelector === "function" && (document.querySelector("[data-roadmap-board]") || document.querySelector("[data-board-menu]") || document.querySelector("svg[data-roadmap-rows]"))) boardLine();
    // What was asked of the host that keeps the roadmap and still waits: the board is drawn again until it settles, on a
    // phone too, where no board script loads.
    if (page === "project-roadmap" && slot) boardWatch();
    if (page === "project-roadmap" && slot && !narrow && typeof document.querySelector === "function" && (document.querySelector("[data-roadmap-board]") || document.querySelector("svg[data-roadmap-rows]"))) {
      var boardJs = document.createElement("script"); boardJs.src = "/static/board.js";
      boardJs.onload = function () { if (!boardHandle) boardMount(); };
      document.head.appendChild(boardJs);
    }
  }
  // Issue #1363: a roadmap item's page draws what was asked of the host that keeps the roadmap (an add it reads, a make it
  // opens) and has no board of its own to draw again, so while one waits ([data-roadmap-asks-pending]) it reads itself again
  // every few seconds, as the tab's board does, and so does a project's Progress while pi proposes its parts (issue #1668,
  // [data-parts-draft-pending]), and Goals while pi looks at them (issue #1674, [data-goals-draft-pending]): never while a person has written in one of its boxes (what the page drew
  // there, the item's own reference, is no one's writing) or has a preview open, whose words a reload would take.
  // Whether a person moved a box from what the page drew: a list's choice and a tick too, and a photo that is on its way.
  function asksBoxMoved(box) {
    if (box.type === "hidden") return false;
    if (box.type === "checkbox" || box.type === "radio") return box.checked !== box.defaultChecked;
    if (String(box.tagName).toLowerCase() !== "select") return String(box.value || "") !== String(box.defaultValue || "");
    var drawn = box.options[0];
    for (var i = 0; i < box.options.length; i++) if (box.options[i].defaultSelected) drawn = box.options[i];
    return drawn !== undefined && box.value !== drawn.value;
  }
  function itemAsksWatch() {
    if (typeof document.querySelector !== "function" || !document.querySelector("[data-roadmap-asks-pending],[data-parts-draft-pending],[data-goals-draft-pending]")) return;
    later(function () {
      var boxes = typeof document.querySelectorAll === "function" ? document.querySelectorAll("#p-wric-where input, #p-wric-where textarea, #wri-off input, #wri-off textarea, #p-wpgc-parts input, #p-wpgc-parts textarea, #p-wpgc-parts select, #p-wpgc-rest input, #p-wgl-new input, #p-wgl-new textarea, #p-wgl-new select, #p-wgl-may textarea, #p-wgl-proposal input") : [];
      var written = false;
      for (var i = 0; i < boxes.length; i++) if (asksBoxMoved(boxes[i])) written = true;
      if (written || slotForm !== null || slotTicket !== null) { itemAsksWatch(); return; }
      location.reload();
    }, ASKS_AGAIN_MS);
  }
  if ((page === "project-roadmap-item" || page === "project-progress" || page === "goals") && slot) itemAsksWatch();
  // A central list's board (Projects > Lists): the line and live region where an operator's board or Move menu is drawn,
  // and the drag above a phone's width, as on a project's board.
  if (page === "projects-lists" && slot && typeof document.querySelector === "function" && (document.querySelector("[data-list-board]") || document.querySelector("[data-board-menu]"))) {
    boardLine();
    var listNarrow = typeof window.matchMedia === "function" && window.matchMedia(${JSON.stringify(`(max-width: ${PAGE_PHONE_MAX}px)`)}).matches;
    if (!listNarrow && document.querySelector("[data-list-board]")) {
      var listBoardJs = document.createElement("script"); listBoardJs.src = "/static/board.js";
      listBoardJs.onload = function () { if (!boardHandle) boardMount(); };
      document.head.appendChild(listBoardJs);
    }
  }
})();
${GATEWAY_CONSOLE_SCRIPT}
`;
