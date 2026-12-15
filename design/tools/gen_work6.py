"""Work first (#1352): the eight largest carry-over items, drawn as cards. The owner decided on 9 Dec that they get
cards before the builds start, that everything is editable in the browser by a person, and that every operation is a
button with its command folded below as a fallback.

Cards:
- WorkConfirm: the preview-and-confirm bar, what a paid preview holds, a bulk preview, and every state from asking to
  done with Undo (ConfirmStates, actions.mjs, confirm-view.mjs).
- WorkLive: the top line's live states, a panel kept still, reads that fail, transcript states, stream limits, and the
  person menu (LiveStates, live.mjs, shell.mjs).
- WorkRunTimeline: Home's run timeline expanded: runs by project or machine, what waits, zoom, history, a run on hover
  (the old overview's timeline, timeline-client.mjs).
- WorkRunActions: a run's Steer and Follow up, its inbox, its question, Run again and Fork (RunChatStates, ForkRun,
  run.mjs).
- WorkSettingsEdit: every setting as a control, a change with its diff, pause windows and scoped limits as rows to add,
  change and delete (ConfigScreen, config.mjs).
- WorkModelsEdit: editing a model role, random pools and their checks, subscription quota, proposals and canaries
  (ModelsScreen, ModelPoolChecks, models.mjs).
- WorkResidentEdit: always-on automations: the summary, Needs a look, the entry as a form, Resume and Restart, and
  every state (ResidentsScreen, ResidentDetail, residents.mjs).
- WorkSetup: setup as a live checklist with its buttons, model sign-in, a viewer's link and first automations
  (SetupScreen, SetupLogin, setup.mjs)."""
from gen_work5 import *
import gen_overview as ov

# Built in the console by #1356's second pull request: the bar and the live states as these cards draw them.
B6 = "**Built (#1356).** In the console on every page, light and dark, as this card draws it. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback."

P6 = "**Planned (#1352).** Not built. One of the eight largest carry-over items, drawn whole because the owner decided on 9 Dec that they get cards before the builds start. Everything here is a person's, in the browser, with a preview and Confirm; a command is only ever a folded fallback."


def cmd(text, label="Or in a terminal"):
    """Decision 3 (9 Dec): the button is the way; the command is folded below it."""
    return fold(label, f'<p class="wf-sys__l">{code(text)}</p>', sub="")


def tile_row(*tiles):
    return f'<div class="stts">{"".join(tiles)}</div>'


# ---------------------------------------------------------------- WorkConfirm
def confirm_page():
    # The console's own bar (confirm-view.mjs `previewBarHtml`), in its own words: the summary's title and line
    # (actions.mjs `failedOne`), the reserve sentence (`reserveText`), the undo sentence (`UNDO_SENTENCES.retried`), Confirm
    # in the act's fill, Cancel and the expiry, under the policy line every preview carries (actions.mjs, the preview's
    # `agent-policy` paragraph), and the audit name last (`auditedAsText`; the kind is `failed-retry`).
    retry_undo = "A retried job keeps the attempts it made, so the console does not remove it from its queue; once it runs, Cancel stops it."
    policy = '<p class="agent-policy"><b>Person confirms for an agent:</b> Retry replays fields which the operator may since have narrowed.</p>'
    bar = wcard("Retry gh-5d10", policy + confirm("paid", "Retry failed job gh-5d10 on pi-jobs@mini1, 2 attempts, web#491", [
        "It goes back to waiting and runs again through every pre-spend gate, and the worker reserves for it again at pickup.",
        "It keeps the model it drew from strong: qwen3-coder, on OpenRouter, so it is paid.",
        "Audited as failed-retry, with your name."],
        retry_undo, "Retry for up to $2.00",
        extra='<p class="confirm__note">It holds 1 job slot and $2.00 (the per-job cap) in each dollar window that applies, until it settles.</p>', undoable=False) +
        note("The preview opens after the panel that asked for it (a kept page&#39;s, under its ask box) and holds for up to 5 minutes. A form&#39;s preview can be confirmed at once; one a kept page or the fleet chat&#39;s card asked for is armed a second after the bar arrives, or once the pointer leaves it if it is over the bar then. The Audited as line is new with #1356."),
        id_="p-wcf-bar", sub="the preview, before anything changes")
    bulk = wcard("Retry 3 failed jobs in pi-jobs@mini1", policy + confirm("paid", "Retry 3 failed jobs in pi-jobs@mini1; each is re-checked and acted on alone", [
        "gh-f0c2 on pi-jobs@mini1, 2 attempts, web#491, drew qwen3-coder on OpenRouter: reserve $2.00",
        "gh-9d14 on pi-jobs@mini1, 2 attempts, web#488, drew gpt-6.2-sol on ChatGPT Pro: no dollars, up to $20.00 at list price",
        "local-71c0 on pi-jobs@mini1, 1 attempt, reserve $0.00 (zero-rated)",
        "2 more match and are <b>not in this action</b> (at most 100 per action)",
        "Left out: 1 failed job whose work ran again later and completed, so a retry would do it twice (Remove clears it).",
        "Audited as failed-retry-all, one row a job, with your name."],
        retry_undo, "Retry 3 for up to $2.00",
        extra='<p class="confirm__note">Together they hold 3 job slots and $2.00 in each dollar window that applies: only gh-f0c2 drew a model that bills dollars. Each keeps the model it drew.</p>', undoable=False),
        id_="p-wcf-bulk", sub="each is re-checked and acted on alone")
    holds = wcard("What a paid preview says it holds", wt([("Case", False), ("The line it shows", False)], [
        ["A per-job cap", "It holds 1 job slot and $2.00 (the per-job cap) in each dollar window that applies, until it settles."],
        ["Zero-rated", "It holds 1 job slot and $0.00: every model it may call is zero-rated."],
        ["A subscription", "It holds 1 job slot and $0.00 in the dollar windows: every model it may call runs on a subscription with no paid extra usage, which bills nothing (as the hosts publish their connections now). Its $2.00 job cap still applies to any call that could be billed."],
        ["A pool, not drawn yet", "It holds 1 job slot. Its model is drawn from strong when it starts: on OpenRouter it holds $2.00 (the per-job cap) in each dollar window that applies; on a plan, nothing in the dollar windows, up to $20.00 at list price."],
        ["It keeps the model it drew", "A retry, an answer or a follow-up goes on with the model its job drew, so the line is that model&#39;s: a cap on OpenRouter, nothing on a plan."],
        ["No per-job cap", "It holds 1 job slot. No per-job dollar cap is set. <b>Where a dollar window applies to it, it is refused before it starts</b>, since a window needs a cap to hold. With no window, no dollar amount limits it; its turn limit and its idle limit still end it."],
        ["No limit (#1456)", "It holds 1 job slot and $10.00 (this deployment&#39;s cap, PI_MAX_COST_USD) in each dollar window that applies, until it settles. Its automation has No limit, which lifts only its own dollar cap and turn limit. What can still stop it: that $10.00, a plan&#39;s window, the idle limit, the stall and time limits where they are set, and Stop."],
        ["No limit, and no cap here either", "It holds 1 job slot. Its automation has No limit, and this deployment sets no cap for one run (PI_MAX_COST_USD). <b>Where a dollar window applies to it, it is refused before it starts</b>, since a window needs a cap to hold: the deployment&#39;s day, week or month, or a row for its repository, its project or a model. With no window, what can still stop it: a plan&#39;s window, the idle limit, the stall and time limits where they are set, and Stop."],
        ["Unknown", "Reserve unknown: the job&#39;s data could not be read, so what the worker will hold for it cannot be said."],
        ["Setting does not parse", "The deployment&#39;s dollar setting does not parse (2,00), so the worker refuses every job until it is fixed."]]), id_="p-wcf-holds")
    states = wcard("The bar in every state", tile_row(
        state_tile(None, "Previewing", "Previewing: Retry. The preview is being built; Confirm waits.", ""),
        state_tile(None, "No change", "The file already says this: maxTurns is 40.", btn("Close", "", sm=False)),
        state_tile("fix", "The change was refused", "Every failed job that matches in pi-jobs@mini1 ran again later and completed, so none needs a retry; Remove clears them. Nothing was changed.", btn("Close", "")),
        state_tile("fix", "This console cannot take this action", "This console was started without what the retry-failed action needs (rm, paths); see its log. Nothing was changed.", btn("Close", "")),
        state_tile("fix", "The preview failed", "The preview failed; the console&#39;s log has the reason; nothing was changed.", btn("Close", "")),
        state_tile("fix", "This confirmation cannot be used", "This confirmation has expired. Preview the change again and confirm the new preview. Nothing was changed.", btn("Preview again", "primary")),
        state_tile("fix", "The change did not go through", "Nothing was done: it failed again since the preview (it changed since the preview); look again; job gh-f0c2.", btn("Look again", "")),
        state_tile("fix", "The deployment&#39;s Valkey could not be reached", "The deployment&#39;s Valkey could not be reached, so nothing was changed; try again.", btn("Try again", "")),
        state_tile("fix", "The fleet did not answer in time", "The fleet did not answer within 10 seconds, so this could not be previewed; nothing was changed.", btn("Try again", "")),
        state_tile("fix", "The audit log could not be written", "The audit log could not be written, so nothing was changed; check the console&#39;s log directory.", btn("Close", "")),
        state_tile("fix", "The change could not be made", "The retry-failed change could not be made; nothing was changed, and the console&#39;s log has the reason.", btn("Close", "")),
        state_tile("fix", "The change did not finish", "Valkey did not confirm the retry-failed change, so it may or may not have been made. Look again once Valkey answers; the console&#39;s log has the reason. Some of it may have been done, so this page may be out of date.", btn("Look again", "")),
        state_tile("fix", "2 of 3 retried", "local-71c0: not done, Nothing was done: it is waiting now, not failed; it changed since the preview; job local-71c0. 3 audit rows, from row 41.", btn("Reload", "primary")),
        state_tile("fix", "No answer", "The console did not answer, so the change may or may not have been made. Reload to see; the audit log says which.", ""),
        state_tile("fix", "Signed out", "This session ended before the change was sent, so nothing was changed. The console is asked where it went.", ""),
        state_tile("ready", "Retried failed job gh-5d10", "Changed by ops. Audit row 44. No undo: A retried job keeps the attempts it made, so the console does not remove it from its queue; once it runs, Cancel stops it. A write with an inverse offers Undo here.", "")), id_="p-wcf-states")
    who = wcard("Who may act", nexts([("done", "Agent may act alone", "pause a queue or the fleet, cancel or remove a job, stop a merge gate, fire a trigger now, pin a page, move a roadmap item"),
                                      ("shield", "Person confirms for an agent", "a setting, trigger, limit or project changed or deleted, a retry or re-run, resuming a pause: pi proposes it on the fleet chat&#39;s card and a person confirms it"),
                                      ("comment", "Person only, or on the fleet chat&#39;s card", "an answer or an approval: a person sends it, here or on the card the chat drew, in their own session"),
                                      ("key", "Person only", "merge grants, secrets, egress, Start now, model roles, sandboxes, a fork, signing everyone out: no agent tool reaches them")]) +
               note("Every action says which of the four it is, and so does its Undo."), id_="p-wcf-who")
    inner = (head("Fleet", "Every write in the console goes through this bar: a preview of what changes and what it holds, then one Confirm.") +
             views(FLEET_VIEWS, "Jobs", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{bar}{bulk}{holds}</div><div class="wf-stack">{who}</div></div>' + states)
    return wshell("Fleet", ["System", "Fleet", "Jobs", "Retry gh-5d10"], inner)


# ---------------------------------------------------------------- WorkLive
def live_page():
    pill = wcard("The top line, live or not", wt([("Pill", False), ("What it means", False), ("What the page does", False)], [
        [badge("ok", "Live"), "The console streams what changed.", "Panels redraw when what they show changes."],
        [f'<span class="badge tone-attention">{ic("rerun")}Reconnecting</span>', "The stream dropped.", "The page stays as it was and tries again every 2 seconds."],
        [f'<span class="badge tone-idle">{ic("cancel")}Not live</span>', "The console refused or closed the stream.", "Drawn at 15:39 UTC · not live. " + btn("Reload", "ghost", "rerun")],
        [f'<span class="badge tone-idle">{ic("logout")}Signed out</span>', "Your session ended.", "Every stream stops; sign-in says why."]]) +
        note("Home, Tasks, a task, Runs, a run and Fleet are live. Spend, Settings and the Audit log are drawn once and say when."), id_="p-wlv-pill")
    still = wcard("A panel in use is not swapped", say("<b>Updates paused while you edit.</b> Newer data is waiting. It shows when you are done here: once you leave a field you did not change, apply or set back what you changed, and close what you opened.", "", None) +
                  acts(btn("Show it now", "ghost", "rerun")), id_="p-wlv-still")
    reads = wcard("When a read fails", tile_row(
        state_tile("fix", "Nothing to show", "Valkey could not be read, so this panel has nothing to show. The next refresh tries again.", ""),
        state_tile(None, "Shown as last seen", "The machines as they were at 15:37: the registry could not be read.", ""),
        state_tile(None, "At least", "At least 3 failed today: mini2 could not be read. A count is never shown as complete when it is not.", ""),
        state_tile("fix", "Valkey does not answer", "Counts show as last seen. Pause the fleet is still offered whenever a queue&#39;s state is not known.", btn("Pause the fleet", "danger", "pause"))),
        id_="p-wlv-reads")
    tr = wcard("A transcript, live", tile_row(
        state_tile(None, "Following", "New entries appear at the bottom as pi writes them.", ""),
        state_tile(None, "You scrolled up", "12 new entries below. The transcript stopped following.", btn("Jump to newest", "ghost")),
        state_tile("fix", "Stale", "No update for 4 minutes: the worker may be gone. Fleet shows whether mini1 still beats.", btn("Open Fleet", "ghost"))), id_="p-wlv-transcript")
    limits = wcard("Stream limits and the end of a session", nexts([
        ("slot", "Not live: this tab&#39;s live updates were refused", "one token may hold 4 live tabs, and the console 32 in all, of which 8 are kept for operators. This tab stays as it is; close another console tab, then reload. A run page with its transcript open counts as one."),
        ("logout", "Signed out", "your session ended, so the live panels stopped. Going to sign-in, which says why.")]), id_="p-wlv-limits")
    menu = wcard("The person menu", nexts([("eye", "ops, Operator, remembered", "signed in 2h 5m ago"), ("theme", "Theme", "one button: follows the system, then light, then dark"),
                                          ("logout", "Sign out", "this browser only, which stops remembering it; Access forgets another browser, and an operator can sign everyone out, themselves too")]), id_="p-wlv-menu")
    inner = (head("Home", "How every page says it is live, behind, or could not read something.") +
             f'<div class="wf-cols"><div class="wf-stack">{pill}{reads}{tr}</div><div class="wf-stack">{still}{limits}{menu}</div></div>')
    return wshell("Home", ["Home", "Live and outage states"], inner)


# ---------------------------------------------------------------- WorkRunTimeline
def runtimeline_page():
    tools = (f'<div class="rtl-bar"><div class="seg" role="group" aria-label="Rows"><button aria-pressed="true">Project</button><button aria-pressed="false">Machine</button></div>'
             f'<div class="seg" role="group" aria-label="Zoom"><button aria-pressed="false">1h</button><button aria-pressed="true">3h</button><button aria-pressed="false">24h</button></div>'
             f'{btn("Earlier", "ghost", "chev-l")}{btn("Later", "ghost", "chev-r")}{btn("Zoom in", "ghost", "plus")}{btn("Zoom out", "ghost", "minus")}{btn("Now", "", "clock")}{btn("Expand", "ghost", "layers")}</div>')
    chips = '<div class="rtl-chips">' + "".join(f'<button class="chip" type="button" aria-pressed="{"true" if p == "All" else "false"}">{p} <b>{n}</b></button>' for p, n in [("All", "31"), ("web", "13"), ("api", "4"), ("billing", "12"), ("ops", "2")]) + "</div>"
    # The console's own fields, kept (#1356): a project by name, and a window wider than the zoom's three.
    fields = ('<div class="wf-tools__f"><input class="input" type="search" placeholder="All projects" aria-label="Project">'
              f'{btn("Show", "")}'
              '<select class="select" aria-label="Window"><option disabled>Custom</option><option>1 hour</option><option selected>3 hours</option><option>6 hours</option><option>1 day</option><option>1 week</option><option>4 weeks</option></select></div>')
    chart = wcard("Runs, 13:15 to 16:45 UTC", tools + chips + fields + ov.timeline(ov.ROWS_PROBLEM) + ov.KEY +
                  note("Left of now: what ran and runs. Right of now: what is in line, with arrows to what it waits for and gaps for a delay. Drag or scroll to go back in time; Ctrl and the wheel zoom."),
                  id_="p-wrt-chart", end='<a class="link" href="#">Runs as a list</a>')
    hover = wcard("A run, on hover or focus", props([("Run", code("gh-b3d7")), ("Project", "web, on mini1"), ("Target", '<a class="link" href="#">web#415</a>'),
                                                    ("Outcome", "running"), ("Started", "15:27 UTC"), ("Ended", "Not recorded"),
                                                    ("Spent", "shown when the run ends")]) + acts(btn("Open run", "", "chev-r"), btn("Close", "ghost")), id_="p-wrt-hover")
    states = wcard("Around the timeline", tile_row(
        state_tile(None, "Back in time", "Earlier and Later step a window; Now comes back. The date and UTC stay in view.", ""),
        state_tile(None, "A dense project", "Expand shows each run on its own line; Runs as a list shows them as rows.", ""),
        state_tile("fix", "Could not read a source", "History is incomplete on the sources read. When none could be read: History could not be read. Retry this range.", btn("Retry", "ghost", "rerun")),
        state_tile(None, "As a viewer", "Every run&#39;s bar, reference, project, machine, outcome and times; no titles.", ""),
        state_tile(None, "An empty window", "No run in this window. Earlier goes back; the chart keeps its rows.", "")), id_="p-wrt-states")
    inner = (head("Home", "What ran, what runs and what waits, on one timeline.") + chart + f'<div class="wf-cols"><div class="wf-stack">{states}</div><div class="wf-stack">{hover}</div></div>')
    return wshell("Home", ["Home", "Timeline"], inner)


# ---------------------------------------------------------------- WorkRunActions
def runactions_page():
    msg = wcard("Message pi", f"""<div class="seg" role="group" aria-label="Kind"><button aria-pressed="true">Steer</button><button aria-pressed="false">Follow up</button></div>
  <p class="wf-hint">Steer is read after pi&#39;s current tool calls. Follow up is read once pi would otherwise stop. Both spend from this run&#39;s reservation.</p>
  <div class="wf-box rta-box">Use the KeyExpired error in src/auth/errors.ts, not a new one.</div>
  {acts(btn("Preview the steer", "primary", "steer"))}{cmd("pi-dispatch chat gh-5e7a", "Or reply from your own pi")}""", id_="p-wra-chat")
    inbox = wcard("Inbox", wt([("", False), ("Message", False), ("From", False), ("Size", True), ("State", False), ("", False)], [
        [mark(None), "Use the KeyExpired error in src/auth/errors.ts, not a new one.", "ops", "62 B", "queued", btn("Withdraw", "ghost")],
        [mark(None), "Keep status 401 for an expired key", "sam", "34 B", "written", btn("Withdraw", "ghost")],
        [mark(None), "Run the auth tests before you push", "ops", "34 B", "read 15:38", ""]]) +
        meterrow("Messages", "of 16", 3 / 16, "3", "16") + meterrow("Size", "of 64 KiB", 0.002, "130 B", "64 KiB") +
        note("Withdraw is sure while a message is queued, and best effort once written: pi may already have read it. A message over 8 KiB is refused with its size."), id_="p-wra-inbox")
    question = wcard("Its question", props([("Asked", "&#34;Name the key&#39;s last 4 characters in the error?&#34;, twice, at 15:37 and 15:38"), ("State", "answered by sam: yes, the last 4; run re-queued as gh-5e7a-r1")]) +
                     acts(btn("Withdraw", "ghost", "cancel")) + note("Withdraw, until gh-5e7a-r1 starts: sam&#39;s answer is taken back, and the request waits for you again. Once it has started there is no undo."), id_="p-wra-question")
    rerun = wcard("Run again", props([("Starts", "a new attempt on api#165 with the automation as it reads now"), ("Run after", '<span class="wf-box wf-box--sm">now</span>'),
                                      ("Model", "drawn again from strong when it starts; the last attempt drew gemini-4-neon on Google AI Ultra"),
                                      ("Reserves", "on OpenRouter up to $2.00, against today&#39;s $25.00 ($15.04 paid); on a plan, no dollars, up to $20.00 at list price"), ("Undo", "cancels the new run")]) +
                   acts(btn("Run again", "primary", "rerun")), id_="p-wra-rerun")
    fork = wcard("Fork", props([("From", '<span class="wf-box wf-box--sm">after turn 3, workspace saved</span>'), ("Model", '<span class="wf-box wf-box--sm">claude-opus-5-5</span>'),
                                ("Thinking", '<span class="wf-box wf-box--sm">high</span>'), ("Message", '<span class="wf-box wf-box--sm">Say in the error how to renew a key</span>'),
                                ("Kept apart", "a new branch and pull request; the original attempt stays as it is"), ("Reserves", "on Claude Max: no dollars, up to $20.00 at list price")]) +
                 acts(btn("Preview the fork", "primary", "")) + cmd("pi-dispatch chat gh-5e7a --fork-as-job --entry e5f6a7b8"), id_="p-wra-fork")
    states = wcard("When these are not offered", tile_row(
        state_tile(None, "Not steer-armed", "Its automation takes no messages: watch it instead.", ""),
        state_tile(None, "No session to fork", "Its automation keeps no session, so there is nothing to fork.", ""),
        state_tile(None, "Session expired", "Saved sessions are kept 14 days.", ""),
        state_tile(None, "Fork not on this venue", "openshell keeps no session store.", ""),
        state_tile(None, "Not offered for a re-run", "trigger-skew: the automation changed since this run started.", ""),
        state_tile(None, "Read-only or a viewer", "The console takes no changes, or the run is shown without chat.", "")), id_="p-wra-states")
    inner = (head("Clear error for expired keys", f'{mark(None)} Attempt gh-5e7a on mini2 · follow-up 1 of 3 · working 3m · turn 4 of 30', end=btn("Cancel", "ghost", "cancel")) +
             f'<div class="wf-cols"><div class="wf-stack"><h3 class="wf-h3">While it runs</h3>{msg}{inbox}{question}</div><div class="wf-stack"><h3 class="wf-h3">After it ends</h3>{rerun}{fork}</div></div>' + states)
    return wshell("Tasks", ["Tasks", "api#165", "Attempt gh-5e7a"], inner)


# ---------------------------------------------------------------- WorkSettingsEdit
def settingsedit_page():
    rows = [["provider", "anthropic", "default", ""], ["model", "claude-sonnet-5-5", "settings", ""], ["maxTurns", "40, or No limit (waits for #1456)", "settings", ""],
            ["maxTokens", "not set", "", ""], ["concurrency", "3 on mini1; build3 has 4", ".env", ""], ["Dollars a day", "$25.00", "settings", ""],
            ["Dollars a week", "$120.00", "settings", ""], ["Jobs a day", "not set", "", ""], ["Tokens a day", "not set", "", ""], ["softHoldPct", "80%", "default", ""], ["Lock wait at most", "2h", "default", ""]]
    machine = '<div class="seg" role="group" aria-label="Machine"><button aria-pressed="true">mini1</button><button aria-pressed="false">build3</button><button aria-pressed="false">mini2</button></div>'
    table = wcard("Every setting", machine + wt([("Setting", False), ("Value", False), ("From", False), ("", False)],
                                      [[code(k), v, s, btn("Change", "ghost", "edit") if v != "not set" else btn("Set", "ghost", "plus")] for k, v, s, _ in rows]) +
                  note("No limit as this deployment&#39;s maxTurns (PI_MAX_TURNS=none) holds for a run whose automation sets no number of its own. Always-on automations, reviews and follow-ups then use 30 turns, since nobody presses for those.") +
                  note("Each machine reads its own .env and settings, so values can differ: a row says so. Dollar caps are per machine. From says where a value comes from. A change goes to the chosen machine&#39;s worker, or to every machine with Apply to all."),
                  id_="p-wse2-settings")
    change = wcard("Change maxTurns", props([("Now", "40"), ("New", '<span class="wf-box wf-box--sm">50</span>'), ("Machine", "mini1; build3 and mini2 keep their own"), ("Applies to", "jobs that start after Confirm; running jobs keep 40")]) +
                   yaml_block('settings.json\n<span class="ae-del">- "maxTurns": 40</span>\n<span class="ae-add">+ "maxTurns": 50</span>', "The change") +
                   acts(btn("Confirm", "primary", "done"), btn("Apply to every machine", "", "fleet"), btn("Unset", "ghost", "minus"), btn("Cancel", "ghost")) +
                   say("A key outside the list is refused by name: <b>Unknown key colour.</b> The valid keys are listed under it.", "", None), id_="p-wse2-change")
    windows = wcard("Pause windows", wt([("Window", False), ("When", False), ("Applies to", False), ("", False)], [
        ["Quiet hours", "20:00 to 04:00 UTC, weekdays", "acme/web", btn("Change", "ghost", "edit") + btn("Delete", "ghost")],
        ["Release freeze", "15 Jan, all day", "every project", btn("Change", "ghost", "edit") + btn("Delete", "ghost")]]) + acts(btn("Add a window", "", "plus")), id_="p-wse2-windows")
    limits = wcard("Scoped limits", wt([("Scope", False), ("Limit", False), ("", False)], [
        ["project api", "8 GiB, 4 CPUs a job; $6.00 a day", btn("Change", "ghost", "edit") + btn("Delete", "ghost")],
        ["repository acme/web", "3 at once", btn("Change", "ghost", "edit") + btn("Delete", "ghost")],
        ["folder …/site", "1 at once, always", ""]]) + acts(btn("Add a limit", "", "plus")), id_="p-wse2-limits")
    unset = wcard("Not set, and where settings live", nexts([("info", "maxTokens, Jobs a day, Tokens a day", "not set: no limit of that kind applies. Unset on a value lets the default or .env apply again"),
                                                          ("folder", "Settings the console writes", "on mini1, next to the triggers file"),
                                                          ("folder", "The deployment&#39;s .env", "read at start; a change there needs a restart, which the page offers (#1293)")]), id_="p-wse2-unset")
    done = wcard("After a change", say("<b>maxTurns is 50.</b> Audit row 112.", "ok") + acts(btn("Undo: back to 40", "ghost", "cancel")), id_="p-wse2-done")
    inner = (head("Settings", "Every setting is a control. A change shows its diff, then one Confirm, with Undo after.") +
             f'<div class="st">{setnav("General")}<div class="wf-cols"><div class="wf-stack">{table}{windows}{limits}</div><div class="wf-stack">{change}{done}{unset}</div></div></div>')
    return wshell("Settings", ["System", "Settings", "General"], inner)


# ---------------------------------------------------------------- WorkModelsEdit
def modelsedit_page():
    role = wcard("Change the role fix", props([("Model", '<span class="wf-box wf-box--sm">claude-opus-5-5</span>'), ("Falls back to", "claude-sonnet-5-5, then gpt-5.2"),
                                              ("Used by", "Fix frontend issues, Fix api issues, Fix billing issues"), ("Project override", "docs keeps claude-sonnet-5-5")]) +
                 yaml_block('triggers.json, roles\n<span class="ae-del">- "fix": "anthropic/claude-sonnet-5-5"</span>\n<span class="ae-add">+ "fix": "anthropic/claude-opus-5-5"</span>', "The change") +
                 say("<b>1 queued job would be refused:</b> gh-b812, as model-not-allowed on mini2.", "attention", "fix") +
                 acts(btn("Confirm", "primary", "done"), btn("Cancel", "ghost")) + note("Undo sets the role back to claude-sonnet-5-5."), id_="p-wme-role")
    pools = wcard("Random pools", wt([("Candidate", False), ("On", False), ("Weight", True), ("Can it run", False), ("How it was checked", False)], [
        ["anthropic/claude-haiku-5-5", "Claude Max", '<input class="wf-box wf-box--sm" type="number" aria-label="Weight of claude-haiku-5-5" value="2">', "not now: Claude Max needs signing in again", "its connection, 15:31"],
        ["openai/gpt-6-luna", "ChatGPT Pro", '<input class="wf-box wf-box--sm" type="number" aria-label="Weight of gpt-6-luna" value="1">', "cooling down until 15:40", "rate limited at 15:30"],
        ["google-ai-ultra/gemini-3.5-flash-lite", "Google AI Ultra", '<input class="wf-box wf-box--sm" type="number" aria-label="Weight of gemini-3.5-flash-lite" value="1">', "answered one call", "paid check on mini2, 7 Dec: on the plan, no dollars"],
        ["openrouter/deepseek/deepseek-v3.2", "OpenRouter", '<input class="wf-box wf-box--sm" type="number" aria-label="Weight of deepseek-v3.2" value="2">', "can run: $31.60 left this month", "free key read by doctor, 15:30"]]) +
        say("<b>Half of light&#39;s draws go to OpenRouter now.</b> With Claude Max out and gpt-6-luna cooling, deepseek-v3.2 weighs 2 of the 3 that can run.", "attention", "fix") +
        props([("Caps", "OpenRouter $1.00 a run; plans $10.00 at list price a run. A pool with OpenRouter in it needs the dollar cap.")]) +
        acts(btn("Preview the weights", "", "eye"), btn("Check the pool", "ghost", "doctor")) + note("A check tells you; it never takes a candidate out. A paid check costs a fraction of a cent on OpenRouter and nothing on a plan; it is a person&#39;s, never an agent token&#39;s."), id_="p-wme-pools", sub="light")
    quota = wcard("Plans", meterrow("Claude Max, 5 hours", "last read 15:20; needs signing in again", 0.38, "38%", "100%") + meterrow("Claude Max, 7 days", "resets Mon 00:00", 0.61, "61%", "100%") +
                  meterrow("Google AI Ultra, month", "resets 1 Jan", 0.44, "44%", "100%") +
                  note("ChatGPT Pro reports no window: a limit shows when one is met. Extra usage off on all three. A full plan leaves its models out of new draws, and a job that drew it waits or draws again among the other plans, never onto OpenRouter."), id_="p-wme-quota")
    canary_form = props([("Role", '<span class="wf-box wf-box--sm">fix</span>'), ("Try", '<span class="wf-box wf-box--sm">gpt-6.2-sol, on ChatGPT Pro</span>'), ("Skill", '<span class="wf-box wf-box--sm">frontend-fix</span>'),
                         ("Runs", '<span class="wf-box wf-box--sm">5 kept runs</span>'), ("Cap", '<span class="wf-box wf-box--sm">$10.00 at list price a run</span>')])
    canary = wcard("Proposals and canaries", canary_form + acts(btn("Run a canary", "", "play")) + nexts([("flag", "Doctor proposes claude-opus-5-5 for review", "claude-sonnet-5-5 retires on 1 Mar: the provider&#39;s lifecycle data names this replacement"),
                                                   ("play", "Canary: gpt-6.2-sol against claude-sonnet-5-5 on fix", "5 kept runs each: 4 against 4 completed, $0.92 against $1.10 at list price, both on plans")]) +
                   acts(btn("Weigh gpt-6.2-sol 3 in strong", "", "done"), btn("Run 5 more", "ghost", "play")) + note("Today a canary runs on the host: it is long, paid and holds every start, and a worker restart would cut it off. These buttons wait for a canary that survives one; until then Models says why and folds the command (docs/canary.md)."), id_="p-wme-canary")
    inner = (head("Models", "Which model does what, edited here: a role, a pool, and what a change would refuse.") + subtabs(SYSTEM_TABS["Spend"], "Models", "Spend views") +
             f'<div class="wf-cols"><div class="wf-stack">{role}{pools}</div><div class="wf-stack">{quota}{canary}</div></div>')
    return wshell("Spend", ["System", "Spend", "Models", "Change fix"], inner)


# ---------------------------------------------------------------- WorkResidentEdit
def residentedit_page():
    summary = stats([("Always on", "3", "on mini1 and mini2"), ("Running", "1", "triage"), ("Settled today", "$4.00", "of $6.00 in day holds"),
                     ("Reserved on mini2", "1 GiB", "0.5 cores, outside the job slots")], id_="p-wre-summary")
    look = wcard("Needs a look", nexts([("attention", "labeler: crash loop", "6 failures in 10 minutes, stopped at 15:21"), ("parked", "triage asks 2 questions", "on its page"),
                                        ("attention", "triage spent its $4.00 day hold", "it runs without its model key until 00:00 UTC"),
                                        ("attention", "release-notes: its egress grant does not hold", "mini2&#39;s proxy refused api.github.com")]) +
               acts(btn("Resume labeler", "primary", "play"), btn("Open triage", "ghost", "chev-r")), id_="p-wre-look")
    form = wcard("Change triage", props([("Does", '<span class="wf-box wf-box--sm">Sorts new api and web issues into labels</span>'), ("Runs on", '<span class="wf-box wf-box--sm">mini2</span>'),
                                         ("Venue", '<span class="wf-box wf-box--sm">local</span>'), ("Image", code("pi-job 5.6.1") + ", pinned"),
                                         ("Model and day hold", '<span class="wf-box wf-box--sm">claude-haiku-5-5, $4.00 a day</span>'),
                                         ("Forge", "acme/api and acme/web: read, label, comment"), ("Secrets", "none"), ("May reach", "api.github.com"),
                                         ("Its page", '<span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="Page on"></span> on')]) +
                 yaml_block('triggers.json, residents, triage\n<span class="ae-del">- "dayHoldUsd": "3.00"</span>\n<span class="ae-add">+ "dayHoldUsd": "4.00"</span>', "The change") +
                 acts(btn("Confirm", "primary", "done"), btn("Delete triage", "danger", "")) +
                 note("A person only. Widening what it may reach or write shows on its own line. It restarts from the entry as it reads after Confirm."), id_="p-wre-form")
    resume = wcard("Resume labeler", nexts([("pause", "Stopped by a crash loop", "stored by mini2 at 15:21"), ("rerun", "Starts from its entry as it reads now", "a narrowed entry comes back narrow; restarts count from 0"),
                                           ("key", "Gets its forge token again", "and calls no model"), ("info", "Clears only this pause", "the fleet and the other automations are unchanged")]) +
                   acts(btn("Resume labeler", "primary", "play"), btn("Restart", "ghost", "rerun")) + note("Restart does not count toward a crash loop. Audited as resident-resume; Undo pauses it again."), id_="p-wre-resume")
    every = wcard("Every state", wt([("State", False), ("What it means", False), ("Its one action", False)], [
        ["Starting", "its lease is held; its container is not up yet", "Pause"], ["Running", "up, and beating where it declares a heartbeat", "Pause"],
        ["Restarting", "inside its backoff after a crash or a missed beat", "Pause"], ["Paused", "by a person, an exit 2, or the kill switch", "Resume"],
        ["Crash loop", "one restart more than its window allows", "Resume"], ["Refused", "its entry or host cannot serve it now; it names why", "fix what it names"],
        ["Stopped", "its worker is stopping, or its entry was removed", "none"], ["Not known", "no word from its worker in the last day", "Open its machine"]]), id_="p-wre-states")
    inner = (head("Automations", "Always on: the automations that keep running, and their entries as forms.", end=btn("Add an always-on automation", "primary", "plus", sm=False)) +
             views(AUTO_VIEWS, "All", "Automation views") + summary +
             f'<div class="wf-cols"><div class="wf-stack">{form}{every}</div><div class="wf-stack">{look}{resume}</div></div>')
    return wshell("Automations", ["Automations", "Always on", "Change triage"], inner)


# ---------------------------------------------------------------- WorkSetup
def setup_page():
    steps = [("ready", "Deployment found", "pi-dispatch reads its files on mini1", ""),
             ("ready", "Queue reachable", "Valkey answers", ""),
             ("ready", "You are an operator", "signed in on this browser", ""),
             ("running", "Worker on mini1", "starting: waiting for its first heartbeat, 8s", btn("Stop", "ghost", "pause")),
             ("fix", "Egress proxy", "not running: every job is refused before it spends", btn("Start the proxy", "primary", "play")),
             ("ready", "A model", "anthropic key, checked 14:02", btn("Change", "ghost", "edit")),
             (None, "GitHub", "optional: only forge automations need it", btn("Connect GitHub", "", "git")),
             (None, "A first automation", "to do", btn("Choose one", "", "plus"))]
    rows = "".join(f'<li class="su-s">{mark(m) if m in ("ready", "fix") else sm("running" if m == "running" else "clock")}<span><b>{t}</b><small>{d}</small></span><span>{a}</span></li>' for m, t, d, a in steps)
    check = wcard("Getting ready", f'<ol class="su-list">{rows}</ol>' + note("Judged from each machine&#39;s heartbeat and doctor, live. A step can read Ready, Starting, Check, Not known, stale or timed out."),
                  id_="p-wsu-list", sub="4 of 8 ready, 1 starting")
    svc = wcard("Services on mini1", wt([("Service", False), ("State", False), ("", False)], [
        ["Worker", "starting", btn("Stop", "ghost", "pause") + btn("Restart", "ghost", "rerun")], ["Receiver", "not installed", btn("Install and start", "", "play")],
        ["Egress proxy", "not running", btn("Start", "", "play")]]) +
        note("Each previews first: the service unit, jobs in line it would take, schedules it arms, and what starting it could spend.") +
        acts(btn("Run doctor", "", "doctor")) + cmd("pi-dispatch service install"), id_="p-wsu-services")
    model = wcard("Sign in to a model", props([("API key", '<span class="wf-box wf-box--sm">Anthropic</span> <span class="wf-box wf-box--sm">sk-…</span>'),
                                               ("Providers", "Anthropic, OpenAI, OpenRouter, Gemini, DeepSeek"), ("Saved", "write-only on mini1: never shown again, never in a chat")]) +
                  acts(btn("Check it", "primary", "done"), btn("Sign in with ChatGPT", "", "key"), btn("Claude subscription", "ghost", "key")) +
                  note("One call checks a key, under a cent. A subscription asks you to check the provider&#39;s terms for your plan first."), id_="p-wsu-model")
    first = wcard("A first automation", nexts([("flag", "Fix issues labelled pi:fix", "a label on GitHub runs the fix skill"), ("clock", "Tidy a folder every night", "a schedule in a folder; no forge needed"),
                                              ("comment", "Answer @pi in comments", "a comment phrase runs the fix skill")]) +
                  acts(btn("Start from scratch", "ghost", "edit")) + note("Each shows the change to the triggers file before anything is saved."), id_="p-wsu-first")
    viewer = wcard("Add a viewer", props([("Name", '<span class="wf-box wf-box--sm">lee</span>'), ("Their link", "private, works once, for 60 seconds")]) +
                   acts(btn("Preview", "", "eye")) + note("A viewer sees where work is and what it delivered, not titles or text. Revoke on Access."), id_="p-wsu-viewer")
    inner = (head("Set up pi-dispatch", "Finish each step here, with a button. The terminal way stays folded under each one.") +
             f'<div class="wf-cols"><div class="wf-stack">{check}{svc}</div><div class="wf-stack">{model}{first}{viewer}</div></div>')
    return wshell("Home", ["Home", "Setup"], inner, needs=0, first_run=True)


CSS6 = """
.rta-box { min-height: 64px; padding: 10px 12px; }
.su-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.su-s { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); }
.su-s:last-child { border-bottom: 0; }
.su-s small { display: block; color: var(--ink-muted); font-size: 12.5px; }
@media (max-width: 760px) { .su-s { grid-template-columns: 22px minmax(0, 1fr); } .su-s > span:last-child { grid-column: 2; } }
"""

README6 = {
    "WorkConfirm": rd("The preview-and-confirm bar every write goes through: what changes, what it holds, who may act, and every state from previewing to done with Undo.",
                      "- **The bar**: what happens, what it holds (a slot, the dollars per window), Undo, who may act (above the bar, as on every preview) and the audit name, Confirm with its expiry.\n- **A bulk preview**: one line per job, what is left out, the total held.\n- **What it holds**, in each case: a cap, zero-rated, a subscription, a pool not drawn yet, the model a run keeps, no cap, No limit (#1456), not known, a setting that does not parse. No limit lifts only the automation's own dollar cap and turn limit: where the deployment sets a cap for one run (`PI_MAX_COST_USD`) the run holds that, and the line says so; where it sets none, a run that any dollar window applies to (the deployment's, or a row for its repository, its project or a model) is refused before it starts, since a window needs a cap to hold, and only a run with no window goes on without one. Either way the line names what can still stop the run. An always-on automation, a review and a follow-up never have No limit: nobody presses for those, so they keep a number (30 turns where nothing else is set).\n- **Every state**: previewing, no change, refused, this console cannot take it, the preview failed, the confirmation cannot be used (expired, another sign-in or action), changed since, Valkey not reached, the fleet did not answer, the audit log not written, could not be made, did not finish, partly done with Reload, no answer, signed out, done with Undo.\n- **Who may act**: an agent alone, a person confirms for an agent, a person only or on the fleet chat's card, a person only.",
                      ["p-wcf-bar", "p-wcf-bulk", "p-wcf-holds", "p-wcf-who", "p-wcf-states"],
                      "Each action's preview, ticket and audit row (`actions.mjs`, `confirm-view.mjs`), the reserve, the action policy.",
                      "It keeps ConfirmStates whole, in the shell. Every page's writes use it.\n\n**Changed for #1456.** No limit read as no dollar cap at all. The owner decided on 15 Dec that the deployment's cap still applies where it is set, so the line names it and what it holds, and a second line says what happens where there is none. The line for No per-job cap said that no dollar window can hold anything for the run, which is the console's line today (`reserveText`); the worker refuses such a run where a window applies, so the card says that now.", B6),
    "WorkLive": rd("How every page says it is live, behind or could not read: the top line's pill, a panel kept still, failed reads, a live transcript, stream limits and the person menu.",
                   "- **The pill**: Live, Reconnecting, Not live with Reload, Signed out; which pages are live and which are drawn once.\n- **A panel in use is not swapped**: newer data waits.\n- **A read that fails**: nothing to show, shown as last seen, at least; Pause everything still offered.\n- **A transcript**: following, scrolled up, stale.\n- **Limits**: live tabs per token and for the console; a session that ends.\n- **The person menu**: role, theme, Sign out.",
                   ["p-wlv-pill", "p-wlv-reads", "p-wlv-transcript", "p-wlv-still", "p-wlv-limits", "p-wlv-menu"],
                   "The live stream and its limits (`live.mjs`), each panel's last good read, the session.",
                   "It keeps LiveStates whole, in the shell.", B6),
    "WorkRunTimeline": rd("Home's run timeline, expanded: runs by project or machine left of now, what waits right of now, zoom and history, and a run on hover.",
                          "- **The chart**: completed, running, waiting for you, failed, refused, a slot held; in line with arrows and delay gaps.\n- **Controls**: rows by project or machine, 1h, 3h, 24h, earlier, later, zoom, Now, Expand; project chips with counts; a project by name with Show, and a window from 1 hour to 4 weeks.\n- **Around the timeline**: back in time, a dense project, a source that could not be read with Retry, an empty window.\n- **A run on hover or focus**: its id, project and machine, target, outcome, start and end, and its duration once it has ended; its spend is shown when it ends. Open run, or Runs as a list.\n- **What a viewer sees**: every bar, reference, project, machine, outcome and time; no titles.",
                          ["p-wrt-chart", "p-wrt-states", "p-wrt-hover"],
                          "Runs and jobs in a window (`timeline-client.mjs`), their states, waits and dependencies.",
                          "It keeps the Overview's run timeline whole, opened from Home.", P6),
    "WorkRunActions": rd("A run's actions: Steer and Follow up, its inbox, its question with Withdraw, Run again and Fork, and when each is not offered.",
                         "- **Message pi**: Steer or Follow up, both from the run's reservation, with a preview.\n- **Inbox**: each message with its state, sender and size; the limits as meters; Withdraw.\n- **Its question**: asked how often, answered by whom; Withdraw until its run starts, which takes the answer back so the request waits for you again.\n- **Run again**: Run after, the reserve against today, Undo.\n- **Fork**: from a saved point, model, thinking, message; a separate branch.\n- **Not offered**: each reason.",
                         ["p-wra-chat", "p-wra-inbox", "p-wra-question", "p-wra-rerun", "p-wra-fork", "p-wra-states"],
                         "The run's session and inbox, its question record, the planner's re-run check, saved fork points.",
                         "It keeps RunChatStates and ForkRun whole on a run's page.", P6),
    "WorkSettingsEdit": rd("Settings > General as editors: every setting with its source and Change, a change with its diff, pause windows and scoped limits as rows, and Undo.",
                           "- **Every setting**: its value and where it comes from; Change or Set. maxTurns takes No limit too, once #1456 lands; always-on automations, reviews and follow-ups then use 30 turns, and the page says so.\n- **A change**: now and new, what it applies to, the diff, Confirm; a key outside the list is refused by name.\n- **Pause windows** and **scoped limits**: Add, Change, Delete.\n- **Not set**, and where settings live.\n- **After a change**: the audit row and Undo.",
                           ["p-wse2-settings", "p-wse2-windows", "p-wse2-limits", "p-wse2-change", "p-wse2-done", "p-wse2-unset"],
                           "The settings overlay, pause windows and scoped limits (`config.mjs`), the closed key list, the audit.",
                           "It keeps ConfigScreen whole as Settings' editors.", P6),
    "WorkModelsEdit": rd("Spend > Models as editors: a role with its diff and what it would refuse, random pools and their checks, subscription quota, proposals and canaries.",
                         "- **Change a role**: the model, fallbacks, who uses it, project overrides; the diff; the queued jobs it would refuse; Undo.\n- **Random pools**: each candidate, its weight and whether it can run; a paid check behind its preview.\n- **Subscription quota**: the 5-hour and 7-day windows.\n- **Proposals and canaries**: Adopt and Run more.",
                         ["p-wme-role", "p-wme-pools", "p-wme-quota", "p-wme-canary"],
                         "Roles and pools in the triggers file (`models.mjs`), doctor's key reads, paid checks, quota reads, canaries.",
                         "It keeps ModelsScreen and ModelPoolChecks whole as Models' editors.", P6),
    "WorkResidentEdit": rd("Always-on automations as forms: the summary, Needs a look with one action each, the entry as a form with its diff, Resume and Restart, and every state.",
                           "- **Summary**: how many, where, money against day holds, what they reserve.\n- **Needs a look**: crash loop, questions, a spent hold, an egress grant that does not hold.\n- **The entry as a form**: every field, its page switched on; the diff; Delete. A person only.\n- **Resume** with what it does, and **Restart**.\n- **Every state** with its one action.",
                           ["p-wre-summary", "p-wre-form", "p-wre-states", "p-wre-look", "p-wre-resume"],
                           "Resident entries and their states (`residents.mjs`), leases, day holds, the audit.",
                           "It keeps ResidentsScreen and ResidentDetail whole, with the entry editable as the owner decided on 9 Dec.", P6),
    "WorkSetup": rd("Setup as a live checklist with a button on every step, the services, model sign-in, a first automation and a viewer's link.",
                    "- **Getting ready**: eight steps judged live from heartbeat and doctor, each with its button.\n- **Services**: worker, receiver, egress proxy: install, start, stop, restart, each previewed; Run doctor.\n- **Sign in to a model**: a write-only key with a check under a cent, ChatGPT, a Claude subscription.\n- **A first automation** from a recipe, with its diff.\n- **Add a viewer**: a private link for 60 seconds.",
                    ["p-wsu-list", "p-wsu-services", "p-wsu-model", "p-wsu-first", "p-wsu-viewer"],
                    "Each host's heartbeat and doctor, service units (`setup-actions.mjs`), provider keys, recipes, viewer links.",
                    "It keeps SetupScreen and SetupLogin whole; every step is a button, the terminal way folded.", P6),
}

CARDS6 = [
    ("WorkConfirm", 1100, 1440, "The preview-and-confirm bar and its states", "Retry gh-5d10", confirm_page),
    ("WorkLive", 1000, 1440, "Live, reconnecting, not live; failed reads; the person menu", "Live and outage states", live_page),
    ("WorkRunTimeline", 1000, 1440, "Home's run timeline, expanded", "Timeline", runtimeline_page),
    ("WorkRunActions", 1200, 1440, "Steer, follow up, inbox, Run again, Fork", "Attempt gh-5e7a", runactions_page),
    ("WorkSettingsEdit", 1200, 1440, "Every setting as a control, pause windows, scoped limits", "Settings, General", settingsedit_page),
    ("WorkModelsEdit", 1000, 1440, "A model role, random pools, quota, canaries", "Change fix", modelsedit_page),
    ("WorkResidentEdit", 1200, 1440, "Always-on automations as forms", "Change triage", residentedit_page),
    ("WorkSetup", 1000, 1440, "Setup as a live checklist with buttons", "Set up pi-dispatch", setup_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS6:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6)
        readme(name, README6[name])
    print("work first, the eight carry-over cards, written")
