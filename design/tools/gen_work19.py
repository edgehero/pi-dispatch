"""Work first (#1352): the Assistant's own page and every change it can bring, 24 Dec (#1364).

Cards:
- WorkAssistantPage: the full page, the overlay and the closed rail, its states, switching it on, its rules and how it is built.
- WorkAssistantChanges: the four marks, a card for each kind of change, an answer, a set of questions, and what only a person does.
WorkAssistant (gen_work.py) stays the side panel, and the parts of all three are its own."""
from gen_work18 import *

PAGE19 = ("**Built by #1364.** The page is `/chat`, where the fleet chat's page was. It replaced FleetChat, FleetChatOverlay, "
          "FleetChatStates and FleetChatEngine. What machines read keeps its name: the address, the `fleet-chat` role, `console: true`.")
CHG19 = ("**Built by #1364.** It replaced FleetChatConfirm. What it does alone stays each action's own mark, as the owner decided on 24 Dec. "
         "The nine tools of the terminal extension always wait for Confirm (10 Dec). A set of questions (#1566) is one card. A change to a "
         "protected file (#1571) and a goal's decision (#1573) are only said and opened.")


# ---------------------------------------------------------------- WorkAssistantPage
def convs(rows):
    return '<ul class="as-convs">' + "".join(
        f'<li><a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if i == 0 else ""}><span>{t}</span><small>{at}{f" · {n} waiting" if n else ""}</small></a></li>'
        for i, (t, at, n) in enumerate(rows)) + "</ul>"


def page_thread():
    return "".join([
        as_me("15:32", "why is api#131 waiting?"),
        as_pi("15:32", "<p><b>It asks you something.</b> The issue asks for an export limit and names two ways to count it:</p>"
              "<ul class=\"as-ul\"><li><b>per API key</b>, which pi suggests</li><li><b>per account</b></li></ul>"
              "<p>It blocks two other tasks of the billing launch, so it is first in Needs you.</p>"
              f'<div class="as-acts">{btn("Answer api#131", "answer", "parked")}{btn("Draft an answer for me", "")}</div>',
              as_did("read api#131 and Needs you · $0.006 · 4s", [as_tool("done", "Read api#131", "dispatch_work", "api#131"), as_tool("done", "Read its question", "dispatch_parked", "Needs you")], "2s", outside=True)),
        as_me("15:34", "and labeler? it was running this morning"),
        as_pi("15:34", "<p><b>labeler stopped at 15:21 on mini2</b> after 6 failures in 10 minutes. The labels triage gives wait until it runs again.</p>",
              as_did("read labeler · $0.005 · 3s", [as_tool("done", "Read the always-on automations", "dispatch_residents", "labeler")])),
        as_me("15:35", "resume it"),
        as_pi("15:35", as_card("play", "Resume labeler", [("Why it stopped", "a crash loop, 6 failures in 10 minutes, at 15:21"), ("Runs on", "mini2, as its entry reads now"), ("Spends", "nothing: it calls no model"), ("Writes", "its pause is cleared, and an audit row")],
                               second="Not now", foot="Words from outside are in this conversation, so every change waits for you."),
              as_did("Resume a resident · $0.002 · 2s", [as_tool("wait", "Resume labeler", "dispatch_resident_resume")], open_=True)),
        as_me("15:38", "what did pi finish this week?"),
        as_pi("15:38", "<p>Reading this week&#39;s tasks…</p>", as_did("running", [as_tool("run", "Read the tasks that are done", "dispatch_work")], open_=True)),
    ])


def overlay_scene():
    msgs = (as_me("15:41", "check every night that web&#39;s docs still match the code") +
            as_pi("15:41", '<p>The <b>docs-check</b> skill does that. When should it run?</p>'
                  '<div class="as-choices" role="group" aria-label="When should it run?"><button type="button">02:00</button><button type="button" aria-pressed="true">03:00</button><button type="button">04:00</button><button type="button">Another time</button></div>',
                  "read web&#39;s skills · $0.003 · 2s"))
    return f"""<div class="as-scene"><div class="as-scene__page" aria-hidden="true"><b>Tasks</b><span></span><span></span><span></span></div>
<div class="as as--over" role="dialog" aria-label="Assistant">{as_head("Overlay")}<ol class="as-msgs">{msgs}</ol>{as_box("Tasks", k=", over the page")}</div></div>"""


def rail_scene():
    return f"""<div class="as-scene as-scene--rail"><div class="as-scene__page" aria-hidden="true"><b>Tasks</b><span></span><span></span></div>
<div class="as-rail"><button class="roundbtn" type="button" aria-label="Open the Assistant">{ic("comment")}</button><span class="wf-badge" aria-label="2 changes wait for you">2</span></div></div>"""


NEVER19 = ["Take a key or a token: a message that looks like one is held back.", "Confirm for you, or send an answer you did not confirm.", "Read a secret&#39;s value or a provider&#39;s key.",
           "Comment, push or merge on a forge.", "Approve a change to a protected file, or decide what a goal waits for.", "Sign in or out for you.", "Act while nobody has it open."]

LAYERS19 = [("comment", "Your browser", "Draws the answer as it comes. Words from a model are always text, never markup."),
            ("shield", "The console", "Signs you in, keeps your conversations, and turns a change into its own preview and Confirm."),
            ("box", "An always-on automation", "Named fleet-chat, on the console&#39;s own machine. It gets the console&#39;s tools and nothing else."),
            ("skill", "pi", "The same pi as every job, with its docs to read. No shell, and it writes no file."),
            ("fleet", "Its sandbox", "No secret in it, and no network but its model&#39;s.")]


def assistant_full_page():
    left = wcard("Conversations", f'<a class="btn btn--sm" href="#">{sm("plus")}New conversation</a>' + convs(
        [("why is api#131 waiting?", "15:38", 1), ("make triage cheaper", "14:02", 0), ("a nightly docs check for web", "11:47", 1), ("set up pi-dispatch", "Mon", 0)]) +
        note("Yours only. The newest 50, kept for 90 days."), id_="p-wap-list")
    mid = f"""<section class="wf-card as-page" id="p-wap-chat" data-panel aria-label="Conversation">
  {as_head("Page", close=False)}
  <ol class="as-msgs">{page_thread()}</ol>
  <div class="wf-chips as-sugg" aria-label="Try"><a class="wf-chip" href="#">What waits on me?</a><a class="wf-chip" href="#">Why did labeler stop?</a><a class="wf-chip" href="#">What did today cost?</a></div>
  {as_box("", busy=True)}
  <p class="as-foot">{AS_FOOT}</p>
</section>"""
    about = wcard("This conversation", props([("Spent", "$0.013"), ("Tool calls", "5: 4 reads, 1 waits for you"), ("Changes", "each waits for you, since 15:32"), ("Made at once", "nothing")]) +
                  note("Words from outside came in with api#131&#39;s question. From then on nothing is made at once."), id_="p-wap-about")
    state = wcard("The Assistant", props([("State", "Ready, on mini1"), ("Model", code("claude-sonnet-5-5")), ("Signed in with", "Claude Max"), ("Today", "$0.42 of its $3.00")]) +
                  acts(btn("Its settings", "", "config")), id_="p-wap-state")
    over = wcard("Over a page", overlay_scene(), id_="p-wap-overlay", sub="⌘K, or Ctrl K. Escape closes it")
    rail = wcard("Closed", rail_scene() + note("A small button stays, with the changes that wait for you in any conversation. The console remembers per person whether it is open."), id_="p-wap-rail")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Ready", "The box is open.", ""),
        state_tile("run", "Answering", "Stop ends the answer. What it already did stays.", ""),
        state_tile("run", "Starting", "Its worker starts it. Your message waits.", ""),
        state_tile("run", "Waits for the plan&#39;s limit", "Claude Max is used up for now. It answers again at 18:00.", ""),
        state_tile("fix", "Paused", "Someone paused it.", btn("Resume", "", "play")),
        state_tile("fix", "Everything is paused", "The Assistant stopped with the fleet.", btn("Open Fleet", "", "fleet")),
        state_tile("fix", "Today&#39;s money is spent", "$3.00 of $3.00. It answers again at 00:00 UTC.", btn("Change its limit", "", "spend")),
        state_tile("fix", "Stopped", "It stopped after 6 failures.", btn("See why", "", "doctor")),
        state_tile("fix", "Its entry is refused", "The triggers file gives it a forge token, which it may not hold.", btn("Open its settings", "", "config")),
        state_tile("fix", "Not signed in to a model", "It needs a key or a plan.", btn("Sign in", "", "plug")),
        state_tile("fix", "The sign-in ended", "Sign in again. Your conversations wait.", btn("Sign in again", "", "rerun")),
        state_tile("fix", "Message not sent", "It looks like it holds a key. It was not kept, and no model saw it.", btn("Open Connections", "", "key")),
        state_tile(None, "Not switched on", "This deployment has no Assistant yet.", btn("Switch it on", "primary")),
        state_tile(None, "A read-only console", "It answers. Its changes say they cannot be confirmed here.", ""),
        state_tile(None, "As a viewer", "The Assistant is for operators. Its rules stay readable.", "")), id_="p-wap-states")
    on = wcard("Switching it on", f'<label class="field"><span class="field__l">Model</span><select class="input" aria-label="Model"><option>claude-sonnet-5-5, on Claude Max</option></select><span class="field__hint">From the models this machine is signed in to</span></label>' +
               confirm("paid", "Switch on the Assistant", ["It runs on mini1, always on, and spends only while you talk to it", "At most $2.00 a day. You can change that later", "It gets no forge token and no key that jobs use", "Writes one entry in triggers.json. Audited as fleet-chat-declare"],
                       "Delete the entry", "Switch it on"), id_="p-wap-on")
    rules = wcard("What it never does", '<ul class="as-never">' + "".join(f'<li>{sm("failed")}<span>{t}</span></li>' for t in NEVER19) + "</ul>", id_="p-wap-never")
    who = wcard("Who may use it", props([("An operator", "talks to it and confirms what it proposes"), ("A viewer", "reads this page&#39;s rules, and no conversation"), ("Another agent", "is refused. It is no tool of theirs"), ("What it reads", "what you may read in the console, with keys taken out")]), id_="p-wap-who")
    built = wcard("How it is built", '<ol class="as-layers">' + "".join(f'<li>{ic(g)}<div><b>{t}</b><p>{d}</p></div></li>' for g, t, d in LAYERS19) + "</ol>" +
                  fold("Pinned versions", props([("pi", "1.11.0, as in every job"), ("ai", "7.1.0"), ("@ai-sdk/harness", "1.0.202"), ("@ai-sdk/harness-pi", "1.0.205")]), sub="exact, checked by the tests") +
                  fold("Libraries checked", wt([("Library", False), ("Verdict", False)], [["AI SDK with its pi harness", "Used. It streams, and its tools can wait for a person"], ["pi&#39;s own client", "The way out if the harness stops being made"], ["pi&#39;s web parts", "Not used: behind pi, and no harness"], ["The AI SDK&#39;s React parts", "Not needed: the console has no React"]]), sub="2 Dec"), id_="p-wap-built")
    setting = wcard("Under Settings", '<ul class="setl"><li class="setr"><span><b>Assistant</b><small>Ready · $0.42 of its $3.00 today</small></span>' + btn("Open", "") + "</li></ul>" +
                    note("The one place that links its own page. It stands in no list of always-on automations."), id_="p-wap-setting")
    inner = (head("Assistant", "Ask what is going on, or say what you want done") + f'<div class="as-full"><div class="wf-stack">{left}</div>{mid}<div class="wf-stack as-side">{about}{state}</div></div>' +
             '<h2 class="as-h2">Beside, over and closed</h2>' + cols2_(over, rail + setting) + states + '<h2 class="as-h2">Its rules</h2>' + cols2_(rules + who, on) + built)
    return wshell("Ask pi", ["Assistant"], inner, tab="Ask pi", ask=False)


# ---------------------------------------------------------------- WorkAssistantChanges
def grid(*cards):
    return f'<div class="as-grid">{"".join(cards)}</div>'


def done_line(words, note_="", undo=True):
    return f'<div class="as-done">{sm("done")}<p>{words}{f"<small>{note_}</small>" if note_ else ""}</p>{btn("Undo", "", "rerun") if undo else ""}</div>'


# Every change it can bring, by what it is about: (tool, the card's title, its mark). alone: at once while no words from outside are in
# the conversation; you: Confirm; card: Confirm, bound to the very words on the card; person: it says where, and does nothing.
A, Y, K, P = "alone", "you", "card", "person"
TOOLS19 = [
    ("Automations", [("trigger_add", "New automation", Y), ("trigger_edit", "Change an automation", Y), ("trigger_name", "Rename an automation", Y), ("trigger_on", "Switch an automation on", Y), ("trigger_off", "Switch an automation off", A), ("trigger_fire", "Start a schedule now", A), ("trigger_delete", "Delete an automation", P)]),
    ("Starters", [("starter_apply", "Set up a starter", Y), ("starter_upgrade", "Upgrade a starter", Y), ("starter_undo", "Undo a starter", Y)]),
    ("Always on", [("resident_add", "New always-on automation", Y), ("resident_edit", "Change it", Y), ("resident_resume", "Resume it", Y), ("resident_restart", "Restart it", Y), ("resident_pause", "Pause it", A), ("resident_delete", "Delete it", Y)]),
    ("Runs", [("run", "Start a run in a folder", Y), ("rerun", "Run again", Y), ("retry_failed", "Try failed jobs again", Y), ("remove_failed", "Clear failed jobs", Y), ("wait_cancel", "Cancel a job that waits", Y), ("cancel", "Cancel a job", A)]),
    ("Pauses", [("pause", "Pause a queue", A), ("pause", "Pause everything, the Assistant too", Y), ("resume", "Resume", Y), ("pause_add", "Add quiet hours", A), ("pause_edit", "Change quiet hours", Y), ("pause_delete", "Delete quiet hours", Y), ("merge_stop", "Stop all merging", A)]),
    ("Money and limits", [("limit_add", "New limit", Y), ("limit_edit", "Change a limit", Y), ("limit_delete", "Delete a limit", Y), ("set", "Change a setting", Y), ("envelope_set", "Change what may be spent", Y), ("priorities_set", "Split the money between projects", Y), ("allocation_revert", "Put an earlier split back", Y)]),
    ("Projects", [("project_add", "New project", Y), ("project_edit", "Change a project", Y), ("project_delete", "Delete a project", Y), ("view_propose", "Propose a view of a project", A), ("view_default", "Choose the view a project opens with", A), ("plan", "A goal as several tasks", K), ("council_narrow", "Let a council decide less", A), ("council_narrow", "Switch a council off", Y), ("council_mandate", "Let a council decide more", Y), ("council_notes", "Your notes for a council", Y)]),
    ("Roadmaps", [("roadmap_add", "Put a task on a roadmap", A), ("roadmap_make", "New issue on a roadmap", Y), ("roadmap_move", "Move a task", A), ("roadmap_pin", "Pin a task", A), ("roadmap_unpin", "Unpin a task", A), ("roadmap_apply", "Apply what waits", A), ("roadmap_dismiss", "Keep it as it is", A), ("roadmap_view", "How it opens", A), ("roadmap_drive_on", "Let it start work", A), ("roadmap_drive_off", "Stop it starting work", A), ("roadmap_drive_stop", "Stop every roadmap", A)]),
    ("Lists and Home", [("list_move", "Move on a list", A), ("list_pin", "Pin on a list", A), ("list_unpin", "Unpin on a list", A), ("artifact_pin", "Pin a page to Home", A), ("artifact_unpin", "Unpin it", A)]),
    ("Answers", [("answer", "An answer, an approval, a To do", K)]),
]
MARK19 = {A: ("ok", "at once"), Y: ("attention", "you confirm"), K: ("attention", "you confirm its words"), P: ("idle", "only you")}


def tools_table():
    rows = []
    for g, items in TOOLS19:
        rows.append(f'<div class="as-tg"><h4 class="wf-h4">{g}</h4><ul>' + "".join(
            f'<li><span>{t}<small class="code">dispatch_{n}</small></span><span class="wq-pill tone-{MARK19[m][0]}">{MARK19[m][1]}</span></li>' for n, t, m in items) + "</ul></div>")
    return f'<div class="as-tgs">{"".join(rows)}</div>'


def changes_page():
    marks = wcard("What it does at once, and what waits", '<ul class="wq-lines">' +
                  pline("ok", "At once", "It does it, and says so", "&ldquo;pause triage&rdquo;. An agent may do this alone. It is in the audit log with your name and your message.") +
                  pline("attention", "You confirm", "It shows a card, and nothing happens until you confirm", "&ldquo;resume labeler&rdquo;. The console opens its own preview, in your session.") +
                  pline("attention", "You confirm its words", "It drafts an answer or a plan for you", "&ldquo;answer api#131: per key&rdquo;. What is sent is exactly what the card shows.") +
                  pline("idle", "Only you", "It says where, and links to it", "&ldquo;add a list for Q1&rdquo;. It does nothing itself.") + "</ul>" +
                  banner("attention", "shield", "Words from outside turn &ldquo;at once&rdquo; into &ldquo;you confirm&rdquo;",
                         "Once it reads what a run, an issue or a kept file says, every change in that conversation waits for you. A new conversation starts clean.", small=True), id_="p-wac-marks")
    g = lambda *c: grid(*c)
    no = "Not now"
    kinds = wcard("One card for each kind of change", '<h3 class="wf-h3">Automations</h3>' + g(
        as_card("bolt", "Change Update dependencies", [("Model", "strong &rarr; light"), ("Turns", "60 &rarr; 40"), ("From", "the next run. One that works now keeps what it has"), ("Writes", "rule 13 of triggers.json")]),
        as_card("bolt", "Switch Review merge requests on", [("Starts when", "a merge request opens or changes"), ("Limit", "$2.00 a run on OpenRouter"), ("Missed", "what happened while it was off is not made up"), ("Writes", "rule 4 of triggers.json")], second=no),
        as_card("box", "Set up Dependency updates", [("Where", ptag("billing") + " acme/billing"), ("Adds", "1 automation and 1 skill"), ("Costs", "about $0.60 a week, at most $3.00 a day"), ("Model", "light")]),
        as_card("rerun", "Undo Dependency updates", [("Takes away", "1 automation and 1 skill, as it added them"), ("Cancels", "2 tasks in line"), ("Keeps", "billing#270, which is at work"), ("Writes", "triggers.json")], second=no, danger=True),
        as_card("play", "New always-on automation", [("Name", "stock-watch"), ("Does", "watches what is low, and asks to order"), ("Model", "light"), ("Limit", "$1.00 a day")]),
        as_card("failed", "Delete labeler", [("Stops", "now, on mini2"), ("Loses", "its page and 1 open question"), ("Keeps", "its folder, until you delete that"), ("Writes", "triggers.json")], second=no, danger=True)) +
        '<h3 class="wf-h3">Runs</h3>' + g(
        as_card("play", "Start docs-check in a folder", [("Folder", code("/srv/web-docs")), ("Task", "compare the guide with the code"), ("Limit", "$2.00, held now. No undo: it edits the folder"), ("Allowed", "1 of 3 starts this hour used")], second=no),
        as_card("rerun", "Run gh-5e7a again", [("Task", "api#165"), ("Holds", "$2.00 of today&#39;s money"), ("Starts", "when a slot is free, 2 in line before it"), ("Uses", "today&#39;s rules, not those of the first run")], second=no),
        as_card("rerun", "Try 3 failed jobs again", [("Jobs", "billing#260, web#402, docs#90"), ("Holds", "up to $6.00"), ("Leaves out", "1 whose work is already done"), ("Queue", "pi-jobs")], second=no),
        as_card("failed", "Clear 4 failed jobs", [("Jobs", "web#380, web#381, docs#71, docs#72"), ("Loses", "their records and logs. No undo"), ("Keeps", "what they opened on the forge"), ("Queue", "pi-jobs")], second=no, danger=True),
        as_card("cancel", "Cancel docs#90, which waits", [("Waits for", "a slot, 2 in line before it"), ("Frees", "$2.00 of today&#39;s money"), ("Keeps", "the issue, as it is"), ("Again", "Run again, on its task")], second=no, danger=True),
        as_card("rerun", "Restart labeler", [("Stops", "its container on mini2, then starts it"), ("Keeps", "its folder and its page"), ("Waiting", "3 messages wait until it is back"), ("Spends", "nothing")], second=no)) +
        '<h3 class="wf-h3">Pauses, money and limits</h3>' + g(
        as_card("pause", "Pause everything", [("Stops", "no new run starts, on any machine"), ("Goes on", "4 runs that work now"), ("Also stops", "every always-on automation, and this Assistant"), ("Until", "a person resumes it")], second=no, danger=True),
        as_card("pause", "Change the night&#39;s quiet hours", [("For", "everything"), ("Hours", "22:00&ndash;06:00 &rarr; 23:00&ndash;06:00"), ("Frees", "2 tasks, one hour earlier"), ("Writes", "window 1")]),
        as_card("spend", "New limit for web", [("At most", "$5.00 a day"), ("Today", "$3.12 spent so far"), ("When it is reached", "new runs of web wait until 00:00 UTC"), ("Writes", "scoped limits, row 3")]),
        as_card("config", "Change a setting", [("Setting", "Runs at once, on mini1"), ("From", "3 &rarr; 4"), ("In force", "within a minute, no restart"), ("Writes", code("PI_MAX_CONCURRENT"))]),
        as_card("spend", "Change what may be spent", [("A day", "$25.00 &rarr; $30.00"), ("A week", "$120.00, as it is"), ("Shares", "each project&#39;s grows with it"), ("Writes", "the envelope")]),
        as_card("spend", "Split the money between projects", [("web", "40% &rarr; 55%"), ("api", "40% &rarr; 30%"), ("billing", "20% &rarr; 15%"), ("For", "7 days, inside your envelope")])) +
        '<h3 class="wf-h3">Projects, roadmaps and lists</h3>' + g(
        as_card("box", "New project shop", [("Repositories", "acme/shop, acme/shop-api"), ("Limit", "none of its own"), ("Roadmap", "off"), ("Writes", "projects.json")]),
        as_card("issue", "New issue for web", [("Title", "Show the price with tax"), ("Opens on", "acme/web, as pi-dispatch"), ("Goes to", "Next, above web#415"), ("Starts", "nothing")]),
        as_card("bolt", "Let web&#39;s roadmap start work", [("Its record", "9 of its last 10 picks were yours too"), ("Starts", "at most 2 a day, from Now"), ("Costs", "up to $4.00 a day"), ("Stops", "when you say so")], second=no),
        as_card("box", "Pin release notes to Home", [("Page", "release-notes.html"), ("From", "gh-4f21"), ("Seen by", "everyone who signs in"), ("Pins", "3 of 8")], second=no),
        as_card("shield", "Let api&#39;s council decide more", [("Adds", "how a page looks, when two ways are equal"), ("Still yours", "money, security and anything it cannot take back"), ("Limit", "$1.00 a day, as it is"), ("Writes", "api&#39;s mandate")], second=no),
        as_card("failed", "Delete project shop", [("Stops", "its roadmap and its limits"), ("Keeps", "its repositories, tasks and runs"), ("Automations", "2 go on, without a project"), ("Writes", "projects.json")], second=no, danger=True)), id_="p-wac-kinds", sub="its facts are the console&#39;s, worked out when it is drawn")
    plan = as_card("issue", "Exports in three tasks", [("Project", ptag("api")), ("For", "the billing launch"), ("Opens", "3 issues, linked in order"), ("Starts", "nothing")],
                   extra='<ol class="as-plan"><li><b>Count exports per key</b><small>api</small></li><li><b>Refuse above the limit, and say when</b><small>api, after 1</small></li><li><b>Show the limit on the account page</b><small>web, after 2</small></li></ol>', foot="Bound to these very words.")
    steps_ = wcard("From card to done", '<div class="as-flow">' +
                   '<div><h3 class="wf-h3">1. The card</h3>' + as_card("spend", "New limit for web", [("At most", "$5.00 a day"), ("Today", "$3.12 spent so far")], foot="") + "</div>" +
                   '<div><h3 class="wf-h3">2. The console&#39;s own preview</h3>' + confirm("safe", "Add a limit for acme/web", ["Asked by the Assistant, for your message at 15:44", "At most $5.00 a day, from now", "Audited as limit-add, with your name"], "Delete it", "Add the limit",
                       extra=diff("limits.json", [("ctx", '"limits": ['), ("add", '  { "scope": "acme/web", "dayUsd": "5" },'), ("ctx", "  ...")])) + "</div>" +
                   '<div><h3 class="wf-h3">3. Done</h3>' + as_card("done", "New limit for web", [("At most", "$5.00 a day")], act="", second="", badge_="confirmed", foot="Confirmed by you at 15:45.") + "</div></div>", id_="p-wac-steps")
    ends = wcard("How a change ends", '<div class="as-ends">' +
                 done_line("<b>Paused triage.</b> It does nothing new until someone resumes it.", "Made at once. You can take it back.") +
                 done_line("<b>Started Nightly checks.</b> It is gh-7b10, in line behind 2 others.", "Made at once. Undo is Cancel, on its run.", undo=False) + "</div>" +
                 tile_row(
                     state_tile("ready", "Confirmed", "The card stays, with who confirmed it and when.", ""),
                     state_tile(None, "Not now", "The card folds to one line. Nothing was changed.", ""),
                     state_tile("fix", "Refused", "The rule was changed since. Nothing was changed.", btn("Ask again", "", "rerun")),
                     state_tile("fix", "It could not be read", "Valkey did not answer, so nothing was shown to confirm.", btn("Try again", "", "rerun")),
                     state_tile(None, "A read-only console", "This console takes no changes.", ""),
                     state_tile("run", "You closed the page", "It stops making changes at once. What is left waits as a card.", "")), id_="p-wac-ends")
    ans = wcard("An answer, for you to send", g(
        as_card("comment", "Answer api#131", [("Question", "What does the export limit count?"), ("Your answer", "Per API key"), ("Why", "The issue&#39;s example counts per key"), ("Then", "pi goes on, up to $2.00")], badge_="draft"),
        as_card("comment", "Answer triage", [("Question", "How do I label docs#88?"), ("Then", "triage goes on")], badge_="draft", extra='<blockquote class="as-quote">Label it bug and needs-repro.\nAsk the reporter for the steps first.</blockquote>'),
        as_card("shield", "Approve the raise for web#415", [("It asks", "to raise its limit to $8.00"), ("Your decision", "Approve"), ("Why", "2 of 14 tests are left"), ("Then", "pi goes on, up to $8.00")], badge_="draft"),
        as_card("box", "Report docs#93", [("Your To do", "Order the batteries"), ("Became", "Ordered, not in yet"), ("Asks again", "Sat 12 Dec"), ("Reference", "PO-1184")], badge_="draft"),
        as_card("done", "Answer api#131", [("Your answer", "Per API key")], act="", second="", badge_="sent", foot="Sent as your answer, through the Assistant, at 15:46."),
        as_card("attention", "Answer api#131", [("Your answer", "Per API key")], act="Ask for a new draft", second="", badge_="refused", foot="Someone answered it at 15:45, so nothing was sent.")), id_="p-wac-answer", sub="nothing is sent until you confirm it")
    qset = wcard("Several questions, one card", as_card("comment", "Answer the 3 questions of api#131", [], badge_="draft", extra='<ul class="as-set">' +
                 '<li><b>What does the limit count?</b><span>Per API key</span><small>pi suggests this</small></li>' +
                 '<li><b>What happens at the limit?</b><span>Refuse, and say when</span><small>pi suggests this</small></li>' +
                 '<li class="as-set__open"><b>When does it start?</b><span>Yours to decide</span><small>pi suggests nothing</small>' + btn("Answer it", "") + "</li></ul>",
                 act="Review and confirm", foot="1 question is still open. A suggestion counts once you confirm.").replace(
                 '<a class="btn btn--sm btn--confirm" href="#">Review and confirm</a>', '<button class="btn btn--sm btn--confirm" type="button" disabled>Review and confirm</button>'), id_="p-wac-set")
    asks_ = wcard("When it asks you", '<div class="as-pair">' +
                  '<div class="as-card"><div class="as-card__h">' + sm("comment") + '<b>When should it run?</b></div><div class="as-choices" role="group" aria-label="When should it run?"><button type="button">02:00</button><button type="button" aria-pressed="true">03:00</button><button type="button">04:00</button><button type="button">Another time</button></div><p class="muted">You answered 03:00.</p></div>' +
                  '<div class="as-card"><div class="as-card__h">' + sm("comment") + '<b>Which model does each part?</b></div><label class="field"><span class="field__l">Reviews</span><select class="input" aria-label="Reviews"><option>claude-sonnet-5-5</option></select></label><label class="field"><span class="field__l">Small work</span><select class="input" aria-label="Small work"><option>gpt-6-luna</option></select></label><div class="as-card__a">' + btn("Send", "primary") + "</div></div></div>", id_="p-wac-asks", sub="buttons or a short form. It changes nothing")
    only = wcard("What stays yours", '<ul class="wq-lines">' +
                 pline("idle", "Only you", "A change to a protected file", "web#421 wants to change .github/workflows/test.yml. It shows that it waits, never a drafted yes.", btn("Open web#421", "")) +
                 pline("idle", "Only you", "What a goal waits for", "The billing launch waits for one decision, since 9 Dec. You decide it on Home.", btn("Open it", "")) +
                 pline("idle", "Only you", "Deleting an automation", "On its History tab, where you see which tasks in line it cancels.", btn("Open History", "")) +
                 pline("idle", "Only you", "Keys, sign-ins, lists and machines", "It says what to do, and links to the page.") + "</ul>", id_="p-wac-only")
    audit = wcard("What the audit log keeps", wt([("At", False), ("Change", False), ("Who", False), ("Asked in", False)], [
        ["15:36", "Resume labeler", "ops", "the Assistant, confirmed by ops"], ["15:40", "Pause triage", "the Assistant, for ops", "your message at 15:40"], ["15:46", "Answer api#131", "ops, through the Assistant", "its draft"]]), id_="p-wac-audit")
    a_view = wcard("A view it proposes", as_card("decide", "Which part lags", [("Project", "web"), ("Shape", "Counts of tasks"), ("Made", "through the Assistant, just now")], act="Adopt", second="Look at it", foot="It waits on the project&#39;s page too. You press Adopt, in your own session: the Assistant cannot. One that changed or went away since is refused.") +
                   note("The view is drawn here from the project&#39;s own numbers, as its page draws it."), id_="p-wac-view")
    every = wcard("Every change it can bring", tools_table() + note("Read from the console&#39;s own rules, so this list cannot differ from what it does. The Assistant&#39;s page shows it too, folded."), id_="p-wac-all", sub=f"{sum(len(i) for _, i in TOOLS19)} changes")
    inner = head("What the Assistant can change", "At once, after your Confirm, or only you") + marks + steps_ + kinds + ends + ans + cols2_(qset, wcard("A goal as several tasks", plan, id_="p-wac-plan") + a_view + asks_) + only + audit + every
    return wshell("Ask pi", ["Assistant", "What it can change"], inner, tab="Ask pi", ask=False)


CSS19 = """
.as-h2 { margin: 12px 0 0; font-size: 20px; line-height: 28px; }
.as-full { display: grid; grid-template-columns: 240px minmax(0, 1fr) 270px; gap: 18px; align-items: start; }
.as-page { display: grid; gap: 16px; }
.as-page .as-me p { max-width: 70%; }
.as-page .as-card, .as-page .as-did { max-width: 620px; }
.as-convs { display: grid; gap: 2px; margin: 12px 0; padding: 0; list-style: none; }
.as-convs a { display: grid; padding: 8px 10px; border-radius: 10px; color: var(--ink); font-size: 13.5px; line-height: 19px; text-decoration: none; }
.as-convs a:hover, .as-convs [aria-current] { background: var(--surface-2); }
.as-convs [aria-current] span { font-weight: 700; }
.as-convs small { color: var(--ink-muted); font-size: 12px; }
.as-ul { display: grid; gap: 4px; margin: 0; padding-left: 20px; }
.as-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.as-choices button { min-height: 32px; padding: 0 14px; border: 0; border-radius: var(--radius-pill); background: transparent; box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink); font: inherit; font-size: 13px; cursor: pointer; }
.as-choices [aria-pressed="true"] { background: var(--ink); color: var(--surface); box-shadow: none; }
.as-scene { position: relative; display: grid; padding: 28px; border-radius: 16px; background: var(--ground-2, var(--surface-2)); overflow: hidden; }
.as-scene__page { position: absolute; inset: 16px; display: grid; gap: 12px; align-content: start; color: var(--ink-faint); }
.as-scene__page span { height: 64px; border-radius: 12px; background: var(--surface); opacity: .5; }
.as--over { position: relative; border: 0; border-radius: 18px; box-shadow: 0 0 0 1px var(--line), 0 18px 50px rgba(0, 0, 0, .22); }
.as-scene--rail { min-height: 190px; }
.as-rail { position: absolute; right: 16px; bottom: 16px; display: flex; gap: 6px; align-items: center; }
.as-never { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.as-never li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; font-size: 14px; line-height: 20px; }
.as-never .ic { margin-top: 3px; color: var(--ink-muted); }
.as-layers { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 0 0 12px; padding: 0; list-style: none; }
.as-layers li { display: grid; gap: 8px; align-content: start; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.as-layers p { margin: 4px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 19px; }
.as-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: start; }
.as-grid + .wf-h3 { margin-top: 20px; }
.as-side .wf-props { grid-template-columns: minmax(0, 1fr); }
.as-grid .as-card { height: 100%; align-content: start; }
.as-pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; align-items: start; }
.as-flow { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 4fr) minmax(0, 3fr); gap: 18px; align-items: start; }
.as-ends { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin-bottom: 14px; }
.as-done { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.as-done > .ic { flex: none; margin-top: 3px; color: var(--ok-ink); }
.as-done p { flex: 1; margin: 0; }
.as-done small { display: block; color: var(--ink-muted); font-size: 12px; }
.as-quote { margin: 0; padding: 8px 12px; border-left: 3px solid var(--parked); border-radius: 0 10px 10px 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; white-space: pre-wrap; }
.as-set, .as-plan { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.as-set li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; }
.as-set li > b, .as-set li > span, .as-set li > small { grid-column: 1; }
.as-set b { font-weight: 500; color: var(--ink-muted); }
.as-set span { font-weight: 700; }
.as-set small { color: var(--ink-muted); font-size: 12px; }
.as-set .btn { grid-column: 2; grid-row: 1 / span 3; align-self: center; }
.as-set__open { box-shadow: inset 0 0 0 1.5px var(--parked); }
.as-plan { counter-reset: plan; }
.as-plan li { display: grid; padding-left: 30px; position: relative; font-size: 14px; line-height: 20px; }
.as-plan li::before { counter-increment: plan; content: counter(plan); position: absolute; left: 0; width: 20px; height: 20px; border-radius: 50%; background: var(--surface-2); font-size: 12px; font-weight: 700; text-align: center; }
.as-plan small { color: var(--ink-muted); font-size: 12px; }
.as-tgs { columns: 3; column-gap: 28px; }
.as-tg { break-inside: avoid; margin-bottom: 20px; }
.as-tg ul { margin: 0; padding: 0; list-style: none; }
.as-tg li { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 7px 0; border-top: 1px solid var(--line); font-size: 13.5px; line-height: 19px; }
.as-tg li > span:first-child { display: grid; min-width: 0; }
.as-tg small { color: var(--ink-muted); font-size: 11.5px; overflow-wrap: anywhere; white-space: normal; }
.as-tg .wq-pill { flex: none; }
@media (max-width: 1180px) { .as-full, .as-flow, .as-ends, .as-grid, .as-pair, .as-layers { grid-template-columns: minmax(0, 1fr); } .as-tgs { columns: 1; } }
@media (max-width: 760px) { .as-scene { padding: 8px; } .as-page .as-me p { max-width: 88%; } .as-card .wf-props { grid-template-columns: minmax(0, 1fr); } }
"""

README19 = {
    "WorkAssistantPage": rd("The Assistant's own page: the conversation full width, its other ways to open, its states, and its rules.",
        "- **Ask pi** in the sidebar opens it beside the page, ⌘K over the page; Sidebar, Overlay and Page switch it. It is the same conversation in each.\n"
        "- **Under an answer** stands one line: what it read, its cost, its time. The line opens to the tool calls and the thought.\n"
        "- **This conversation** says what it spent and whether its changes wait for you, and since when.\n"
        "- **Closed**, a small button keeps the count of changes that wait for you.\n"
        "- **Its rules** are at the foot of the page, and a viewer reads them too.",
        ["p-wap-list", "p-wap-chat", "p-wap-about", "p-wap-state", "p-wap-overlay", "p-wap-rail", "p-wap-setting", "p-wap-states", "p-wap-never", "p-wap-who", "p-wap-on", "p-wap-built"],
        "The person's conversations and their messages; for each answer its tool calls, its cost from the runner's meter and its time; the Assistant's state, model, sign-in and day hold; the pinned versions.",
        "Most questions are asked beside a page, so the panel comes first and this page is for a longer talk. The rules stand here once, not in the panel.", PAGE19),
    "WorkAssistantChanges": rd("Everything the Assistant can change: at once, after a Confirm, or only you.",
        "- **A card** names one change with its facts, worked out by the console. **Review and confirm** opens the console's own preview, and Confirm there makes it.\n"
        "- **Change** puts the card's words in the box, to say what should differ. **Not now** folds it.\n"
        "- **At once** is for what an agent may do alone, while no words from outside are in the conversation. Its line has Undo where there is one.\n"
        "- **An answer** is sent exactly as its card shows it. Several questions are one card with one Confirm.\n"
        "- **A view it proposes** (#1328) is drawn in the answer, with Adopt under it: the ordinary form, pressed by the person in their own session.\n"
        "- **What stays yours** is named and linked, never drafted.",
        ["p-wac-marks", "p-wac-steps", "p-wac-kinds", "p-wac-ends", "p-wac-answer", "p-wac-set", "p-wac-plan", "p-wac-view", "p-wac-asks", "p-wac-only", "p-wac-audit", "p-wac-all"],
        "For each proposal its facts from the action's own planner, each action's mark, the preview and its ticket, and the audit rows.",
        "A person has to see what a change does before saying yes, in the same few words for every kind. One card shape does that for all of them.", CHG19),
}

CARDS19 = [
    ("WorkAssistantPage", 3000, 1440, "The Assistant's own page: the conversation, its other ways to open, its states and its rules", "Assistant", assistant_full_page),
    ("WorkAssistantChanges", 4000, 1440, "Everything the Assistant can change: at once, after your Confirm, or only you", "What the Assistant can change", changes_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS19:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + AS_PANEL_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS19)
        readme(name, README19[name])
    print("work first, the Assistant's page and changes, written")
