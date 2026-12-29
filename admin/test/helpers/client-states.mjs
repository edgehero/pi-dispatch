/**
 * Every state the browser script can put a page in that a card names (issue #737, PR 2), and the test that reaches it
 * (`console-client-states.test.mjs`, which runs the real script over the server's own markup). `card` is the design
 * card's ledger (`admin/test/fixtures/console-ledger/<card>.json`), `state` the ledger element's `el`, `reached` the
 * name of the test that drives the script into that state and checks what the page shows.
 *
 * Held both ways by the test: each `reached` names a test in that file, and every element of kind "state" in the
 * ConfirmStates, LiveStates and WorkSignIn ledgers has a row here. A row whose state is not a ledger element
 * (the kept-still note, the stale dimming, the link page's states) is a state the script switches that the ledgers file
 * under another kind; it is listed so the table is the whole of what the script can show.
 *
 * The width check is the other half only for the states a panel golden draws (`helpers/panel-goldens.mjs`
 * `PANEL_STATES`), each loaded in Chrome at 375 px under the CSP (`.github/scripts/console-width-check.mjs`). A state
 * here with no golden of its own (the Valkey, audit, failed, setup and preview-failed refusals, the countdown at 0:00,
 * a sign-out not confirmed) is held by this table alone, never measured at a width.
 */

/** The ledgers whose "state" elements must each be reached here. */
export const LEDGER_CARDS = Object.freeze(["ConfirmStates", "LiveStates", "WorkSignIn", "WorkAutomationEditCalm", "WorkConfirmCalm", "WorkLive"]);

/**
 * The ledgers above whose "state" elements also name states the server draws, each shown by a golden (WorkAutomationEditCalm's watch
 * and learning forms, #1359): of those, only the states the browser script switches to, the ones that cite `script.mjs`, are rows here.
 */
export const SCRIPT_STATES_ONLY = Object.freeze(["WorkAutomationEditCalm"]);

const row = (card, state, reached) => Object.freeze({ card, state, reached });

export const T = Object.freeze({
  previewing: "a preview opens the slot after the panel that asked, outside any table cell and any layout grid marked data-slot-after, titled, with Confirm disabled",
  unchanged: "no change: the bar says so with Close alone, and Close puts the skeleton back and hides the slot",
  paid: "a paid preview: its reserve sentence, its Undo line and its label in the paid fill, and Confirm sends the ticket once, then reloads",
  bulk: "a bulk preview lists each job with its reserve and the total; a bulk confirm with jobs refused shows each job, its audit rows and Reload",
  expiry: "the ticket's countdown runs from the bar's own span, second by second, and at 0:00 Confirm is disabled and sends nothing",
  refusedPreview: "refused at preview: the refusal's bar with Close, and an answer with no html, no answer or a field the form cannot read said as text",
  refusedConfirm: "refused at confirm: Preview again and Try again ask anew, Look again reloads (or, under the bar saying this browser is someone else's, goes to sign-in), an audit failure offers only Close, and no answer is said and never resent",
  done: "the done banner after a write: its audit row linked, and its Undo previews the inverse with the change's own body, after the banner",
  held: "a panel in use keeps still: the newest update waits under the kept-still note, once, and lands when the hold ends",
  heldShow: "the kept-still note's Show it now closes what holds the panel and shows the update, and never drops a changed field: a panel holding one keeps still and the field takes the focus",
  following: "a transcript scrolled up stops following and counts the entries that arrive below it, Jump to newest takes the reader back, and following again clears the count",
  quiet: "a live transcript quiet for 3 minutes with no tool call open says the worker may be gone and links Fleet; a call open, an entry, the run's end or a stream not open takes the line away",
  pill: "the live pill through every state: Live, Reconnecting, Not live and Signed out, each with its note where it has one",
  unreachable: "a closed stream the console cannot be asked about keeps the page under the retry note, asking every 2 s, and reloads once it answers",
  shutdown: "the console stopping keeps the page and asks after a wait; a 401 then is a sign-in it no longer knows, and a 200 reloads only into the same person",
  ended: "a session that ended: Signed out, the out note and sign-in with its reason; elsewhere asks first, after a wait, reloads only into the same person and goes to sign-in as switched for anyone else; a closed transcript stream is asked about the same way, and so is a write's 401, which first says in the slot that nothing was changed; the tab signing out ignores its own end, and a sign-out not confirmed (or not answered within 10 s) keeps the page and says so once, whichever press it was",
  bothClosed: "one question at a time answers every caller: a run page's shared stream says what the answer means, and a write's 401 while a stream's question is out says so in the slot and leaves with that answer",
  stale: "stale: the page dims under the time it was last seen, says whether the tokens file or the data failed, keeps its time through a reconnect, and fresh alone takes it back",
  unread: "a page whose data could not be read is Not live while its stream is open: on stale, on unread, on a panel and a reconnect meanwhile, and from its first byte where the server drew it so; fresh alone gives Live, and the Parked count is hidden until then",
  signIn: "sign-in: what needs the script is revealed, a refusal shows its one notice, the ended notice gives way, an older attempt's answer does nothing, and a post that reaches nothing keeps the page and retries every 2 s",
  linkEnds: "the link page: an expired code says so, and a browser already in is told that rather than sent for a new link (#849)",
  arrival: "sign-in: a browser that arrives from elsewhere and is signed in goes on, one that is not keeps the form, and the page asked for is where a token returns to (#849)",
  signInStops: "a sign-in or a link that reaches nothing stops after 30 posts or 60 s, judged before each post goes out: nothing more is sent, the token or code is dropped, and the stop notice says so",
  getsBar: "what a trigger's jobs get: each change moves the bar's count and its words, a row is marked, and a change set back as it was drawn leaves the bar hidden",
  getsBody: "what a trigger's jobs get sends the digest the page drew and only what differs from what it drew, with null for a key a blank box, an emptied list or the packages switch turned back on removes",
  getsDiscard: "what a trigger's jobs get: Discard is the form's reset, the bar goes, and a preview of what was discarded closes with it",
  getsMoveCloses: "what a trigger's jobs get: any move of a control closes an open preview and takes its Confirm away, because it no longer says what the form says",
  getsNothing: "what a trigger's jobs get: a name already on a list is no change, Enter with no change asks the server and reads its answer, and a refusal goes in the slot and under no field",
  code: "the Sign-in code form posts what was typed to /login/typed-code, clears the field at once, and lands where the answer says",
  codeRefused: "a refused code says so in the code's own notice, a 429 in the limiter's, and the token form is left as it was",
  link: "the one-time link: no code, a used link, a refusal with its notice, a rate refusal that leaves it untried, a post that reaches nothing kept waiting and retried, a new link pasted in loaded, and the drawn state kept until an answer moves it",
});

/**
 * The table. The state names are the ledgers' element names; a ledger that words one differently fails the test until
 * the two agree.
 */
export const CLIENT_STATES = Object.freeze([
  // ConfirmStates
  row("ConfirmStates", "previewing (Confirm disabled)", T.previewing),
  row("ConfirmStates", "no change with Close only", T.unchanged),
  row("ConfirmStates", "Paid confirm label", T.paid),
  row("ConfirmStates", "Bulk with each job's reserve, how many more, the total", T.bulk),
  row("ConfirmStates", "Undo line", T.paid),
  row("ConfirmStates", "Expiry", T.expiry),
  row("ConfirmStates", "Bulk results, one line per job, Reload primary", T.bulk),
  row("ConfirmStates", "Audit rows 41 to 43", T.bulk),
  row("ConfirmStates", "Refused at preview: field rule (`BadRequest`), whole action, missing deps (:1317), preview failed (:1325)", T.refusedPreview),
  row("ConfirmStates", "Refused at confirm (expired, used, another sign-in or action, changed, Valkey, audit)", T.refusedConfirm),
  row("ConfirmStates", "Done banner with its audit row and Undo", T.done),
  // LiveStates
  row("LiveStates", "Live, Reconnecting, Not live, Signed out", T.pill),
  row("LiveStates", "Reconnecting keeps the page, 2 s", T.unreachable),
  row("LiveStates", "Console not reachable", T.unreachable),
  row("LiveStates", "Not live, refused", T.pill),
  row("LiveStates", "Signed out, then sign-in says why", T.ended),
  // States the script switches that the LiveStates ledger files as readme rows: listed so the table is whole.
  row("LiveStates", "\"Newer data is waiting\"", T.held),
  row("LiveStates", "Older data dimmed under its time", T.stale),
  row("LiveStates", "Not live over data that could not be read", T.unread),
  row("LiveStates", "The console stopping (shutdown)", T.shutdown),
  row("LiveStates", "One token may hold 4 live tabs, a run with its transcript counts as one; past that the tab stays still and says why", T.bothClosed),
  // WorkSignIn: the sign-in page
  row("WorkSignIn", "\"Console not reachable, retrying\" keeps the page", T.signIn),
  row("WorkSignIn", "One notice at a time above the field", T.signIn),
  row("WorkSignIn", "A person signed in who arrives from another site goes straight to the page, and one who is not returns to it after signing in with a token", T.arrival),
  // The retry's stop: the script's own notice, a copy of the server's unreachable one.
  row("WorkSignIn", "The retry stops after 30 tries or 60 s, and asks for Sign in again", T.signInStops),
  // Issue #882: the Sign-in code field.
  row("WorkSignIn", "A typed code signs in and lands where the answer says, the field cleared at once", T.code),
  row("WorkSignIn", "A code that did not work says so in its own notice", T.codeRefused),
  // WorkAutomationEditCalm: the Edit tab's bar (the TriggerEnvironment card's until #1359 deleted it with its page)
  row("WorkAutomationEditCalm", "The bar collects the changes, with Preview the change and Discard", T.getsBar),
  row("WorkAutomationEditCalm", "Discard is the form's reset, and takes a preview of it away", T.getsDiscard),
  row("WorkAutomationEditCalm", "Each change is sent, and nothing else", T.getsBody),
  row("WorkAutomationEditCalm", "Any move of a control closes a preview it no longer matches", T.getsMoveCloses),
  row("WorkAutomationEditCalm", "Nothing to preview, and a refusal under no field", T.getsNothing),
  // WorkSignIn: the link page's states are panels in its ledger (p-link-wait, -used, -expired, -signed-in, -nocode).
  row("WorkSignIn", "p-link-expired", T.linkEnds),
  row("WorkSignIn", "p-link-signed-in", T.linkEnds),
  row("WorkSignIn", "p-link-used", T.link),
  row("WorkSignIn", "p-link-nocode", T.link),
  row("WorkSignIn", "p-link-wait", T.link),
  // WorkConfirmCalm and WorkLive (issue #1356): the one shell's bar and live states, reached by the same tests.
  row("WorkConfirmCalm", "The button of one that may pay names the most it may pay", T.paid),
  row("WorkConfirmCalm", "A bulk preview: one line for each job in Every detail, what is left out, and the total held", T.bulk),
  row("WorkConfirmCalm", "Previewing: Confirm waits", T.previewing),
  row("WorkConfirmCalm", "No change, with Close", T.unchanged),
  row("WorkConfirmCalm", "Refused, and nothing was changed", T.refusedPreview),
  row("WorkConfirmCalm", "The confirmation cannot be used any more, with Preview again", T.refusedConfirm),
  row("WorkConfirmCalm", "Confirm expires with the preview", T.expiry),
  row("WorkConfirmCalm", "Partly done, with Reload", T.bulk),
  row("WorkConfirmCalm", "Done, with its audit row and Undo", T.done),
  row("WorkLive", "The pill: Live, Reconnecting, Not live with Reload, Signed out", T.pill),
  row("WorkLive", "Console not reachable, retrying", T.unreachable),
  row("WorkLive", "A panel in use is not swapped: newer data waits", T.held),
  row("WorkLive", "Show it now", T.heldShow),
  row("WorkLive", "A read that fails: shown as last seen, at least", T.stale),
  row("WorkLive", "Following", T.following),
  row("WorkLive", "You scrolled up: new entries below, Jump to newest", T.following),
  row("WorkLive", "Stale: no update for some minutes, the worker may be gone, Open Fleet", T.quiet),
  row("WorkLive", "Not live: live tabs per token and for the console, of which 8 are kept for operators", T.pill),
  row("WorkLive", "Signed out: the session ended, going to sign-in", T.ended),
]);
