"""Work first (#1352): the Needs you item, 11 Dec.

Cards:
- WorkNeedsYou (#1356): one request as Home, the board and its task draw it: what pi asks and who asked, why it came
  to a person, pi's suggestion and its reason, what it blocks, its spend, how long it has waited, and the choices. Its
  parts, each kind, its three sizes, the preview a choice opens, every state, and the design rules it keeps. need() in
  gen_work.py draws it everywhere, so Home, the board and the shell's task card cannot drift from this card."""
from gen_work8 import *
from pulse import confirm, banner

P9 = ("**Built (#1356).** In the console's Home, light and dark, as this card draws it: Home's Needs you draws the row, "
      "and the board's Needs you lane and a task's page draw the lane card and the full item with #1357, from the same part. Images in More from pi (#1405) are drawn there too: shown, held back and removed.")

# Two kinds Home's four do not show, drawn alone here.
MORE = [
    dict(ref="web#502", p="web", title="Keyboard focus in the date picker", mk="decide", kind="How should it end?", quote=False, verb="Stopped",
         ask="Stopped: PR #538 is still red after 3 rounds.", run="gh-4b70", host="mini2", at="14:58", since="41m",
         came="after 3 rounds of one task: checks, conflicts and a review&#39;s findings together",
         fix="<b>Choose how it ends</b>, once: a last round, a smaller change, a merge as it is, or a close",
         blocks="nothing", blocks_short="nothing", spent="$1.86 of its $6.00 limit, over 3 follow-ups", spent_short="$1.86 of $6.00",
         btns=[("Choose how it ends", "chev-r")], after="", prio="normal"),
    dict(ref="web#509", p="web", title="Export CSV header order", mk="decide", kind="Merge left to you", quote=True,
         ask="Changes the public CSV header.", run="gh-6a1f", at="15:05", since="34m",
         by=f'the reviewer said <b>person</b> on PR #515, in {code("gh-6a1f")}',
         came="the merge gate left it: class normal, but the reviewer asked for a person&#39;s eye",
         fix="<b>Merge on GitHub</b> if the new header is wanted; merging is yours, on the forge",
         blocks="nothing", blocks_short="nothing", spent="$0.94 of its $5.00 limit", spent_short="$0.94 of $5.00",
         btns=[("Merge on GitHub", "pr"), ("Open PR #515", "chev-r")], after="Merging happens on GitHub; this records what you did for the class&#39;s bar.", prio="normal"),
]


# The setup family (#1356's carry-over): what pi-dispatch itself raises, in the console's own words (panels/overview.mjs
# RESIDENT_NEED_ROWS and the wait rows), each with its one action. Home's four are drawn as rows; the table has them all.
SETUP_ROWS = HOME_MORE
SETUP_KINDS = [
    [mark("fix"), "Failed job", "Failed: the job and its attempts", "Retry"],
    [mark("fix"), "Doctor failing", "what the machine&#39;s doctor found", "the fix, or Open the machine"],
    [mark("fix"), "Always on: crash loop", "ops-desk resident in a crash loop", "Resume"],
    [mark("fix"), "Always on: exit 2", "lint-desk resident exited 2", "Resume"],
    [mark("fix"), "Always on: refused", "docs-bot resident refused", "Open its page"],
    [mark("fix"), "Always on: egress lost", "docs-bot resident with its egress grant lost: it reaches no host", "Open its page"],
    [mark("fix"), "Always on: egress not confirmed", "docs-bot resident whose egress grant no check can confirm: its proxy could not be inspected", "Open its page"],
    [mark("fix"), "Always on: a shared name", "triage-desk resident on a worker name two workers carry: give each host its own PI_WORKER_NAME", "Open its page"],
    [mark("decide"), "Roadmap", "api&#39;s roadmap asks to move api#170 into Now", "Decide, on the roadmap"],
    [mark("ask"), "Always on asks", "its question in its words, quoted; its cue and that its words could not be read, where they could not", "Answer, on its page"],
    [mark("fix"), "Used up", "claude-max used up six hours or more, no reset known; 2 jobs wait", "Open Connections"],
    [mark("fix"), "Waits for you", "claude-team needs signing in again; 3 jobs wait", "Open Connections"],
    [mark("fix"), "A wait check unread", "Trigger #4 answers its wait check unreadably; 1 job waits", "Open the trigger"]]

# An item as a viewer reads it, on a read-only console, and from an older runner (#1356's carry-over).
OLDER = dict(ref="docs#91", p="docs", title="Old docs addresses", mk="ask", kind="Question", quote=True, ask="Should the old docs addresses redirect?",
             run="gh-0a7e", host="mini2", at="15:02", since="37m", came="pi asked; an older runner sends the question and its choices, nothing more",
             reason="an older runner sends no suggestion", blocks="nothing", blocks_short="nothing", spent="$0.21 of its $1.00 limit", spent_short="$0.21 of $1.00",
             btns=[("Yes", ""), ("No", "")], after="Each opens a preview first.", prio="normal")


def read_only(t):
    """An item on a read-only console (REQ-CONSOLE-SECURITY (l)): the ask, Why you, Blocks and Spent; none of an
    approval's choices, their labels or their effects, so neither pi suggests nor More from pi."""
    row = need(t, "row")
    top = row[row.index('<div class="ny__top">'):row.index("</div>", row.index('<div class="ny__top">')) + len("</div>")]
    lead = (f'<blockquote class="ny__q"><p>&#8220;{t["ask"]}&#8221;</p></blockquote>' if t.get("quote") else f'<p class="ny__lead">{t["ask"]}</p>')
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in [("Why you", t.get("came_read_only", t["came"])), ("Blocks", t["blocks"]), ("Spent", t["spent"])])
    return (f'<li class="ny">{top}<b class="ny__t">{t["title"]}</b>{lead}<dl class="ny__f">{dl}</dl>'
            '<p class="ny__s">This console is read-only: the choices are made on one that takes changes.</p></li>')


# The battery on a task on a folder (#1474), whose report asks for a photo (#1475): it is posted nowhere, and its next run works on a new copy.
def folder_fields(k=""):
    photo = f'<div class="field" data-with="_done"><label for="ny-photo{k}">The label on the new batteries</label><input class="input" id="ny-photo{k}" type="file" accept="image/*"><p class="ny__s">JPEG, PNG or WebP, at most 2 MB. Its place, time and device are taken out. Only operators and pi see it.</p></div>'
    note_at = f'<div class="field" data-with="_done"><label for="ny-note{k}">'
    return todo_fields(k).replace(note_at, photo + note_at)


TODO_FOLDER = dict(next(x for x in T["you"] if x["mk"] == "todo"), ref="ops-16", p="ops", fields=folder_fields, later="",
    after_full="Opens a preview first. It is posted nowhere: report it here.",
    effects=[("Ordered, not in yet", "it leaves Needs you and waits in In line until the day you give, at most 60 days away, and holds no slot; its sandbox closes, and what pi changed is kept"),
             ("Done", by_agent("pi writes the new battery&#39;s date and your minutes on mini1&#39;s page") + ". One more run, with what pi changed so far and a limit of $1.00"),
             ("Can&#39;t do this", by_agent("pi looks for a service that swaps them on site") + ". Your words go to pi: one more run, with a limit of $1.00")])

# A To do (#1470) beside docs#93, each drawn alone here: one with none of its optional fields, one for one person, and one an
# always-on automation asks on its page. They are not among the things that need you on the other cards.
TODO_MORE = [
    dict(ref="web#534", p="web", title="Pay with the test card again", mk="todo", kind="To do", quote=True,
         ask="The card the checkout tests pay with has expired. Can someone put a new one in the test shop?", run="gh-2d7f", auto="Fix frontend issues", host="mini2", at="15:21", since="18m",
         came=TODO_WHY,
         blocks="nothing", blocks_short="nothing", spent="$0.31 of its $5.00 limit, on OpenRouter", spent_short="$0.31 of $5.00",
         btns=[("Done…", "done"), ("Remind me…", "clock"), ("Can&#39;t do this", "comment")], after="Done asks what to tell pi. A comment on web#534 does not settle it.", prio="normal"),
    dict(ref="billing#268", p="billing", title="Test payouts to the new bank", mk="todo", kind="To do", quote=True,
         ask="The new bank wants its form signed before it opens the test account. Can sam sign it?", run="gh-8b20", auto="Fix billing issues", host="build3", at="14:54", since="45m",
         came=TODO_WHY, **{"for": "sam"},
         due="Thu 10 Dec: the bank closes the request after that", due_short="Thu 10 Dec",
         blocks="billing#270, on the launch path", blocks_short="billing#270", spent="$0.44 of its $3.00 limit, on OpenRouter", spent_short="$0.44 of $3.00",
         btns=[("Done…", "done"), ("Remind me…", "clock"), ("Can&#39;t do this", "comment")], after="Done asks what to tell pi. A comment on billing#268 does not settle it. For sam: every operator sees it, and any may report it.", prio="high"),
    dict(ref="inbox-desk", p="", title="inbox-desk has something for you", mk="todo", kind="Always on, a To do", quote=True, by=f'{sm("bolt")} inbox-desk asked on its page',
         ask="The support mailbox is full: 49.7 of 50 GB. Can someone raise its plan at the mail provider?", run="res-inbox", host="mini1", at="15:02", since="37m",
         came="an always-on automation asked a person on its page",
         steps=[("Raise the mailbox to 100 GB in the provider&#39;s own console", False), ("Tell inbox-desk when it is done", False)],
         outside="about €4 a month, paid by you, not by pi-dispatch: the agent&#39;s estimate", outside_short="about €4 a month outside, the agent&#39;s estimate",
         blocks="nothing", blocks_short="nothing", spent="$0.22 of its $1.00 day", spent_short="$0.22 of $1.00",
         btns=[("Done…", "done"), ("Open its page", "chev-r")], after="Your report reaches its inbox. It starts no run and spends nothing.", prio="normal"),
]


def todo_panel(id_="p-wny-todo"):
    """A To do in full as its task draws it (#1470), what Done asks, the days between, and every state."""
    t = next(x for x in T["you"] if x["mk"] == "todo")
    picked = lambda name, key, says: f'<div class="ny ny--full"><h4 class="wf-h4">{name}</h4><p class="ny__s">{says}</p>{need_choose(dict(t, later="", after_full="Opens a preview first."), pick=name, key=key)}</div>'
    remind = (f"""<div class="ny ny--full"><p class="ny__s">It leaves Needs you and waits in In line until that day, at most 60 days away, and holds no slot. Follow-ups on this task wait too. That day it asks again.</p><div class="field field-row"><div><label for="ny-rem">Ask me again on</label><input class="input" id="ny-rem" type="date" value="2026-12-11"></div>
    <div><label for="ny-why">A note, if you want one</label><input class="input" id="ny-why" placeholder="Operators read it on its task"></div></div>
  <div class="ny__acts">{btn("Remind me on Fri 11 Dec", "", "clock")}{btn("Cancel", "ghost")}<span class="ny__after">Opens a preview first.</span></div></div>""")
    waits = task_card(dict(ref=t["ref"], p=t["p"], title=t["title"], say="Ordered by ops: it asks again on Sat 12 Dec", icon="hourglass",
                           meta=["no slot held", "steps 1 of 3"]), "line").replace("</article>", f'<p class="ny__s">Follow-ups on it wait too, until this is reported.</p><div class="tk__acts">{btn("It came early", "", "done")}<span class="tk__note">opens Done</span></div></article>')
    day = need(dict(t, quote=False, ask="Did it arrive? Ordered by ops, Wed 13:40, for Sat 12 Dec.", since="5m", at="08:00", day="2026-12-12", steps=[(x[0], i == 0) for i, x in enumerate(t["steps"])],
                    btns=[("Done…", "done"), ("Not yet, another day", "clock")]), "card")
    col = lambda name, c: f'<div class="wny-lane wny-lane--line"><h4 class="wf-h4">{name}</h4>{c}</div>'
    ticked = (f'<div class="ny ny--full"><h4 class="wf-h4">A step ticked</h4><p class="ny__s">A press applies at once, and a second one takes it back. Every operator sees who ticked it.</p>'
              f'{need_steps(dict(t, steps=[(t["steps"][0][0], True, "ops, 14m ago"), t["steps"][1], t["steps"][2]]), who=True)}</div>')
    back = (f'<div class="ny ny--full"><h4 class="wf-h4">Reported, and its run did not start</h4>' +
            state_tile("fix", "The run of a report did not start", "Reported done by ops, 2h ago: order number BX-2207, the day they went in Sat 12 Dec.</p><p>The run was refused: a dollar budget had no room left for its cost limit.</p><p>The report is kept: send it again once that is settled.", btn("Send it again", "", "rerun")) + '</div>')
    issue = ('<blockquote class="ny__q"><p>This run ended and left the To do above for a person. A reply here does not report it: an operator ticks its steps, says when an ordered thing arrives, and reports it as done or as something that cannot be done, in the operator console or with ' + code("pi-dispatch chat") + ' and the address of this page. A new run then goes on with the report. Any other comment runs as usual.</p>'
             '<footer>Posted once on docs#93, under what pi wrote there itself, always in these words.</footer></blockquote>'
             '<blockquote class="ny__q"><p>Reported done by ops, from the operator console. What they reported with it goes to pi and is not shown here.</p>'
             '<footer>Posted once it is reported. One that cannot be done says: Reported by ops as something that cannot be done.</footer></blockquote>')
    return wcard("To do: what only a person can do", f'<p class="wf-sys__l">docs#93 in full, as its task draws it: nothing is picked, so Tell pi is no solid button yet. On Home it is a row and on the board a lane card, like every request. A To do stands on an issue, a pull request or a task on a folder, or on an always-on automation&#39;s page.</p>{need(t, "full")}' +
        '<h3 class="wf-h3">After a person picked a choice</h3>' +
        f'<div class="wny-days">{picked("Ordered, not in yet", "-wait", "ops picked it: its fields show, and the button says the day it waits for, since it tells pi nothing yet.")}{picked("Done", "-done", "ops picked it: the fields pi named for the report show.")}</div>' +
        note("The report takes what pi asked to have back, each under the name pi gave it: here an order number and the day they went in. A note is always taken, and nothing is required of Done. It can ask for one photo too, as below. Ordered needs its day, and Can&#39;t do this needs what stops you. What is written shows in the preview, and goes to pi and to operators, never to the issue.") +
        '<h3 class="wf-h3">Remind me asks for a day</h3>' + remind +
        note("It suggests a near one, never today: the last working day before the day it is needed by, here Fri 11 Dec. Where that is today or gone, as for billing#268, which is needed tomorrow, it suggests tomorrow; also where pi named no day. Any later day will do, 60 ahead at most.") +
        '<h3 class="wf-h3">A step ticked, and a report that came back</h3>' + f'<div class="wny-days">{ticked}{back}</div>' +
        '<h3 class="wf-h3">While the batteries come, and on their day</h3>' + f'<div class="wny-days">{col("In line", waits)}{col("Sat 12 Dec, Needs you", day)}</div>' +
        '<h3 class="wf-h3">On a task on a folder, with a photo in its report</h3>' +
        f'<div class="ny ny--full"><p class="ny__s">ops-16 asks the same of a folder with no forge, here with Done picked. pi asked for a photo too: a phone offers its camera.</p>{need_choose(TODO_FOLDER, pick="Done", key="-folder")}</div>' +
        f'<div class="wny-days">{state_tile("ready", "A photo added", "The browser makes it at most 2048 pixels, and the console takes its place, time and device out. It shows here, with Take it off, until the report is sent; one that is never reported goes after an hour.")}{state_tile("fix", "A file that is no photo", "This file is no photo the console takes. Add a JPEG, PNG or WebP photo. Nothing was kept.")}</div>' +
        note("The photo is never needed: Done works without it. The next run gets it as a file it can look at, and the report says so where its model cannot. Operators see it on the task; a viewer and the forge read at most that there was one. An always-on automation cannot ask for one yet.") +
        '<h3 class="wf-h3">With nothing but its words, for one person, and from an always-on automation</h3>' + f'<ul class="nys">{"".join(need(x, "row") for x in TODO_MORE)}</ul>' +
        wt([("State", False), ("Where it shows", False), ("What happens", False)], [
            ["To do", "Needs you: Home, the board, its task", "Done…, Remind me, or Can&#39;t do this"],
            ["A step ticked", "the same, 1 of 3", "it applies at once and is kept for everyone, with who ticked it and when; pressing it again takes it back. pi reads the ticks when it goes on"],
            ["One day before Needed by", "the same, as High", "from Sun 13 Dec, whatever priority pi gave it; a higher one stays"],
            ["Ordered, not in yet", "In line, with its day; out of Needs you", "the request stays open and no slot is held, for 60 days at most; where pi goes on in its saved conversation, no longer than that is kept"],
            ["A follow-up meanwhile", "its task and its card say it waits", "failed checks or a conflict on its pull request go to pi once the To do is reported"],
            ["Its day comes", "back in Needs you: <b>Did it arrive?</b>", "Done…, or Not yet with another day"],
            ["Reminded", "In line, with its day; out of Needs you", "back on that day, for the same 60 days at most; its note is for operators, and pi never reads it"],
            ["Waiting for its day", "its task says who said so, when and until which day, with their note", "It came early opens Done, Another day moves it and keeps who ordered it, when and the note, Take it back asks again now"],
            ["Done", "its task, Working", "one more run with its own limit; pi reads the ticks and the report"],
            ["Can&#39;t do this", "its task, Working", "your words go to pi, which plans again in one more run"],
            ["Reported, its run in line", "its task: what was reported, by whom, and its audit row; every list says that it was reported, and none offers Done", "Withdraw takes the report back until the run starts; no second report is taken meanwhile"],
            ["Its run does not start", "back in Needs you: Reported by ops, its run did not start", "the ticks and the report are kept: Send it again, or report it anew"],
            ["Nobody reports it", "gone from Needs you after 30 days", "it closes as a question does, and starts nothing; one that waits for a day never closes before that day"],
            ["A comment on the forge", "nothing changes", "it does not settle a To do: the issue says where to report it"],
            ["For one person", "every operator&#39;s Needs you, with For sam on it", "any of them may report it; pi-dispatch sends no message to anyone about it, sam included"],
            ["From a review", "its task: The review of #529 at 3f2a1c9 found a test that only a person can do, and nothing else to change", "Done says what it does for the merge: The merge of this change stays yours, or After that a merge grant may merge this change"],
            ["From an always-on automation", "in full on its page; a row and a card elsewhere", "the report reaches its inbox, and no run starts"],
            ["As a viewer", "Needs you: how many steps are done, and its day", "nothing of what to do, its cost or whom it is for, and no buttons or ticks"]]) +
        '<h3 class="wf-h3">As a viewer reads it</h3>' + f'<ul class="nys">{as_viewer(t)}</ul>' +
        '<h3 class="wf-h3">What stands on the issue or pull request</h3>' + f'<div class="ny ny--full">{issue}</div>' +
        note("pi never buys or books: a link opens the shop, its host always shown, and the console takes no payment details. pi-dispatch cannot check the act, so Done is your word, and the item says so. Costs outside is pi&#39;s estimate, in its own currency, never added to Paid."),
        id_=id_, sub="docs#93: buy and swap the UPS battery")


def needsyou_page():
    a = T["you"][0]
    item = wcard("One item, part by part", f'<ul class="nys">{need(a, "row", solid=True)}</ul>' + wt(
        [("", False), ("Part", False), ("What it says", False), ("Written by", False)], [
            ["1", "Mark", "the kind by its shape (#1325): ? a question, ! a decision, a parcel a To do (#1470), a triangle a problem to fix", "pi-dispatch"],
            ["2", "Project, reference, kind, priority", "priority as a flag and a word; only Blocking and High show", "the request&#39;s fields (#1239)"],
            ["3", "Waiting", "26m ago; the exact UTC time on hover", "pi-dispatch"],
            ["4", "Title", "the task&#39;s title", "the forge"],
            ["5", "The ask", "quoted, plain and escaped, cut after 3 lines; who asked under it, by run, automation and machine", "the agent: data, never instructions"],
            ["6", "Why you", "why a person decides: what the project&#39;s council made of it, or a setup problem", "the council or pi-dispatch"],
            ["7", "pi suggests, or What to do", "the choice pi would make and why, or the fix; a To do has its Steps, Needed by and Costs outside here, each only where pi wrote it", "pi, or pi-dispatch for a fix"],
            ["8", "Blocks", "the tasks it holds up, and a goal&#39;s path with its slack", "work records and the roadmap"],
            ["9", "Spent", "against its limit, and what a choice adds", "pi-dispatch"],
            ["10", "More from pi, folded", "In short; Details with their images; what each choice does; what would change pi&#39;s mind; Links; Checked by pi-dispatch", "the agent (#1238), the attempt&#39;s kept files (#1405), pi-dispatch"],
            ["11", "The choices", "pi&#39;s suggestion first; each opens a preview, then Confirm", "the request&#39;s choices"]]),
        id_="p-wny-item", sub="api#131, as Home draws it")
    kinds = wcard("Each kind", wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], [
        [mark("ask"), "Question", "the agent&#39;s question, quoted", "pi&#39;s suggested answer, or Answer"],
        [mark("decide"), "Approval", "the raise or the gate, with its cost", "Approve $8.00, or Decline"],
        [mark("todo"), "To do (#1470)", "what only a person can do outside pi-dispatch, quoted, then its steps, its day and its cost outside, where pi wrote them", "Done…, which asks what to tell pi"],
        [mark("ask") + mark("decide"), "Either, its run gone", "The run that asked has left the run history while its request still holds the task: no answer can be sent from here", "End this request, or Withdraw a question; a reply on its issue still decides it while pi&#39;s saved conversation is kept"],
        [mark("fix"), "Setup problem", "Refused: what is wrong, on which machine", "the fix: Start the proxy"],
        [mark("decide"), "How should it end? (#1568)", "Stopped: its rounds are used, the same checks failed again, a second agent&#39;s review found the same again (#1310), or the task&#39;s limit; each with its own reason", "Choose how it ends, on its task"],
        [mark("decide"), "Yours to finish (#1568)", "Its last round is over and something is left, or the forge refused the close", "Open on GitHub, or Close this task"],
        [mark("fix"), "Follow-ups stopped", "Stopped: someone else pushed to its branch", "Stop following"],
        [mark("decide"), "Merge left to you", "why the merge gate left it: the class, or the reviewer&#39;s person", "Merge on GitHub"]]) +
        f'<ul class="nys">{"".join(need(t, "row") for t in MORE)}</ul>' +
        '<h3 class="wf-h3">What pi-dispatch raises</h3>' +
        wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], SETUP_KINDS) +
        f'<ul class="nys">{"".join(need(t, "row") for t in SETUP_ROWS)}</ul>' +
        note("The first four kinds come from the agent; a setup problem and everything after it are pi-dispatch&#39;s own. Each of those says first what is wrong, then its one action."), id_="p-wny-kinds")
    three = wcard("What a person does with it", wt([("", False), ("Kind", False), ("What belongs there", False), ("Its button", False)], [
        [mark("ask") + mark("decide"), "Decide", "A question, an approval, a raise of a limit, a roadmap&#39;s request, a merge left to you, How should it end?, a workflow that stopped for a person", "The choices, or Decide"],
        [mark("todo") + mark("fix"), "Do", "A To do, a setup problem, a failed job, a machine, a sign-in, an automation that stopped, checks that nothing goes back for", "Done…, or its fix"],
        [mark("decide"), "Approve a change", "A change to a protected file (#1571)", "See the change"],
        ["", "Not here", "A test the pipeline can run: it goes back to pi as a round. A test only a person can do is a To do", ""]]) +
        note("Each kind is one of the three by one rule, and the three add up to the one number. A lane card and the item in full on its task say it before the kind; a list has it as its tabs. The marks and the order inside a kind stay."), id_="p-wny-three")
    todo = todo_panel()
    roles = wcard("As a viewer, read-only, from an older runner", f'<ul class="nys">{as_viewer(a)}{read_only(T["you"][1])}{need(OLDER, "row")}</ul>' +
                  note("A viewer reads what it is, how long it has waited and how the council decided. A read-only console shows the item without its choices. An older runner&#39;s request is its question and choices, nothing folded."),
                  id_="p-wny-roles")
    paired = dict(T["you"][0], ref="api#162", linked="api#158", title="Rotate the staging key",
                  ask="Which service should rotate the staging key?", suggest=None,
                  other='<span>1 other request</span><span><a class="link" href="#">api#158 · Information needed · “Who owns the service?”</a></span>')
    board = wcard("On the board", f'<div class="wny-lane">{need(paired, "card")}{need(next(x for x in T["you"] if x["ref"] == "billing#260"), "card")}</div>' +
                  note("A card names the request, its target and the linked task. Another request on the same task has its own link."),
                  id_="p-wny-card", sub="the Needs you lane")
    order = wcard("Which come first", nexts([
        ("flag", "Blocking, then High, then the rest", "the priority each request carries (#1239)"),
        ("box", "A To do&#39;s day comes first", "one day before Needed by it is High, whatever pi gave it (#1470)"),
        ("clock", "Then the oldest", "by when it was asked or refused"),
        ("home", "Home shows the 5 most urgent of the open tab", "the card says how many of how many, and All on Tasks opens the rest"),
        ("issue", "The sidebar counts them all", "Tasks&#39; badge is every item, Home&#39;s or not")]), id_="p-wny-order")
    # Every place the item shows, and its size there (#1462): one record, one home where it shows in full.
    where = wcard("Where it shows", wt([("Place", False), ("As", False), ("Which", False)], [
        ["Home, Needs you", "a row", "the 5 most urgent of the open tab; More from pi folded"],
        ["The sidebar", "a count", "every item"],
        ["Tasks, the board", "a lane card", "each task&#39;s; an always-on automation&#39;s question under them"],
        ["Tasks &gt; Needs you", "a row", "every item, with the council&#39;s lists"],
        ["A task&#39;s page", "in full", "its own: <b>its home</b>"],
        ["An automation&#39;s Overview", "a row, 3 at most", "its tasks&#39;, then Its tasks for the rest (#1462)"],
        ["An always-on automation&#39;s page", "in full", "its question, its To do and its problems: <b>their home</b> (#1462)"],
        ["Automations", "a count", "how many wait on each; never the items (#1462)"]]) +
        note("One record: answering anywhere settles it everywhere, and no page keeps a list or a state of its own. Each item has one home, where it shows in full: a task&#39;s request on its task, an automation&#39;s own on its page."),
        id_="p-wny-where")
    preview = wcard("A choice opens its preview", answer_bar() + approve_bar() + answered_banners() +
        note("The preview opens under the item that asked, the same one here, on its task and on its run. Both are yellow: each starts a run that spends. After Confirm the item leaves Needs you and a banner names the change. Withdraw takes the answer back while its run has not started, and the request waits for you again; after that there is no undo."),
        id_="p-wny-preview")
    bounds = wt([("Part", False), ("Bounds", False), ("Shown", False)], [
        ["In short", "the agent&#39;s summary of the request", "first, in 14/20 text; on the task under the question"],
        ["Details", "up to 6; a title of 60, a body of 2,000, plain text", "an accordion, the first open; line breaks kept, no markup"],
        ["Images", "up to 2 a detail, 4 a request; a file the attempt kept; png, jpeg, gif or webp, read from its bytes (#1405)", "in a frame of 320 by 240 at most, with its caption, name and size: a smaller one at its own size, a tall one only its top, which the line under them says; opens full size in a new tab"],
        ["What each choice does", "140 each", "a list, in the choices&#39; order"],
        ["What would change pi&#39;s mind", "200", "one sentence"],
        ["Links", "up to 8; https, no user or password", "label and host; a new tab, never fetched"],
        ["A To do (#1470)", "1 to 8 steps of 200 each; the day it is needed by and why, 140; a cost outside, an amount, a currency&#39;s three letters and what it is for, 60; what to report: a number and a day, each by a name of 40, and a note; what pi does after Done and after Can&#39;t do this, 140 each; one person, 60; each optional", "in place of pi suggests, each only where pi wrote it, what pi does next beside its choice; a person&#39;s number takes 120, their note 2,000 and the note of an order or a reminder 280"],
        ["Checked by pi-dispatch", "pi-dispatch&#39;s own facts", "when it was asked, what waits behind it, what answering holds"]])
    more = wcard("In full, on its task", f'<div class="wny-more"><div>{need(a, "full")}</div><div>{bounds}' +
                 note("The same component, a third size. Home folds this under More from pi so five requests still fit; the task opens it, where a person reads it whole. Each part says who wrote it.") +
                 "</div></div>", id_="p-wny-more", sub="api#131, as a run draws it")
    rules = wcard("The rules it keeps", f"""<ol class="sh-rules">
  <li><b>One mark, at its start</b> (#1325). Its shape says the kind; colour only repeats it.</li>
  <li><b>A glyph and a word on every tag.</b> Priority is a flag and Blocking or High on a neutral ground: red and yellow keep their meaning.</li>
  <li><b>The type scale only</b>: 12/16 meta, 14/20 text, 16/24 the quoted ask, 13 mono for ids. No one-off sizes.</li>
  <li><b>A row on surface-2</b>, radius-md, inside its card; the quote on surface.</li>
  <li><b>One solid button a card.</b> On Home, the first item&#39;s suggested answer; on the board, each card&#39;s own.</li>
  <li><b>Times relative</b>, &#34;26m ago&#34;, the exact UTC time on hover.</li>
  <li><b>The agent&#39;s words quoted and plain</b>, escaped, cut with an ellipsis; each part says who wrote it.</li>
  <li><b>Shared prefixes</b>: Refused:, Stopped:. A problem&#39;s action is its fix, not a link.</li>
  <li><b>A button names its act and cost</b>: Approve $8.00. Every choice opens a preview, then Confirm.</li>
  <li><b>More is folded, never lost</b> (#1239): details, links and checks are <code>&lt;details&gt;</code>, so no script is needed.</li>
  <li><b>Images only from the attempt&#39;s kept files</b>, from the console&#39;s own address, never an address the agent wrote. Pixels are not scrubbed, so viewers see none.</li>
</ol>""", id_="p-wny-rules")
    states = wcard("The item in every state", tile_row(
        state_tile(None, "With the council", "Not yours yet. Home leaves it out and says so in a line; Tasks &gt; Needs you lists it under With the council, with Decide now. One that has not started keeps it for 10 minutes at most.", ""),
        state_tile(None, "Advised by its council", "The council&#39;s choice is the solid button, and a lane card says both: The council advises Per account, 3 of 3. pi suggests Per API key, likely.", ""),
        state_tile("fix", "Flagged by the council", "The words stand beside its kind on every size. No choice is marked, since pi&#39;s own suggestion is of the words that were flagged. A roadmap with a flagged change says the same, and nothing of the flow&#39;s reason.", ""),
        state_tile("ready", "Answered", "It leaves Needs you. A banner names the answer and its audit row. Withdraw, until its run starts again, takes the answer back, and the request waits for you again.", btn("Withdraw", "ghost")),
        state_tile("fix", "Answered by someone else", "sam answered it 1m ago. Your choice was not sent.", btn("Open the task", "ghost", "chev-r")),
        state_tile("ready", "Settled by the council", "It never reaches you. Tasks &gt; Needs you shows it under Settled for 7 days, with the vote and the run that went on. In shadow it reaches you, and Settled counts whether you agreed.", ""),
        state_tile(None, "As a viewer", "Its kind, project, reference, priority, how long it has waited and how the council decided, as drawn beside. No title, words, images or choices.", ""),
        state_tile(None, "On a read-only console", "The ask, Why you, Blocks and Spent, as drawn beside; no choices, their labels or effects.", ""),
        state_tile("fix", "Parts held back", "A link that is not https and 2 secrets the redactor replaced show as held back, never as text.", ""),
        state_tile(None, "A long ask", "Cut after 3 lines with an ellipsis. The whole text is on its task.", '<a class="link" href="#">Open the task</a>'),
        state_tile(None, "Nothing more", "A request with no summary, details or links draws no More from pi.", ""),
        state_tile("fix", "An image held back", "shot-2.svg is an SVG, which pi-dispatch does not draw, and the run did not keep diff.png. Each keeps its caption and name, never the file, and the closed fold says how many: pi, 2 held back.", ""),
        state_tile(None, "An image removed", "issue-131.png is gone: its run&#39;s files are past the days its machine keeps them. Its caption stays.", ""),
        state_tile(None, "From an older runner", "A request without these fields parks as before: the question and its choices, nothing folded.", ""),
        state_tile(None, "Expired", "An approval is declined by the system after 7 days, and pi goes on with that. A question closes after 30 days, and starts nothing; so does a To do, never before a day it waits for (#1470). Its task&#39;s story says so.", ""),
        state_tile(None, "Withdrawn", "A person took the question itself back. Its run stops waiting, and no answer starts one.", ""),
        state_tile("ready", "All clear", "Nothing needs you. Home&#39;s card says so in one line.", ""),
        state_tile(None, "More than 5", "Home shows the 5 most urgent of the open tab and says 5 of 7 to decide shown.", '<a class="link" href="#">All on Tasks</a>')), id_="p-wny-states")
    inner = (head("Needs you", "One request as Home, the board and its task draw it: what pi asks, why it is yours, what pi suggests, what it blocks, and the choices.") +
             f'<div class="wf-cols"><div class="wf-stack">{item}{three}{kinds}{todo}{preview}</div><div class="wf-stack">{board}{where}{order}{roles}{rules}</div></div>' + more + states)
    return wshell("Home", ["Home", "Needs you"], inner)


CSS9 = """
.wny-lane { display: grid; gap: 10px; padding: 10px; border-radius: var(--radius-md); background: var(--parked-tint); }
.wny-lane--line { background: var(--surface-2); align-content: start; }
.wny-days { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: 12px; align-items: start; }
#p-wny-item .nys, #p-wny-kinds .nys { margin-bottom: 4px; }
#p-wny-preview .confirm { margin: 0; }
.wny-more { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
.wny-more > .ny { box-shadow: none; }
@media (max-width: 900px) { .wny-more { grid-template-columns: minmax(0, 1fr); } }
"""

README9 = {
    "WorkNeedsYou": rd("The Needs you item: one request as an automation, a run and the lists beside them draw it, in three sizes, with its parts, each kind, its preview, every state and the rules it keeps.",
                       "- **One item**: mark; project, reference, kind and priority; how long it has waited; the title; the ask, quoted, with who asked; Why you; pi suggests, or What to do; Blocks; Spent; the choices with what they do.\n"
                       "- **Each kind**: a question, an approval, a setup problem, follow-ups stopped, a merge left to you; each with what it says first and its one action. Then what pi-dispatch raises itself, in the console's words: a failed job (Retry, with what it holds), a doctor failing, an always-on automation in a crash loop, after an exit 2, with its egress lost or on a shared worker name, or asking on its page, a project's roadmap that asks for a move (Decide, #1254), and the waits only a person can clear (used up, sign in again, a wait check unread), each with the jobs that wait.\n"
                       "- **What a person does with it** (#1573): Decide, Do or Approve a change. Every kind belongs to one of the three.\n"
                       "- **As a viewer, read-only, from an older runner**: what it is, how long it has waited and how the council decided (#1240); the item without its choices; the question and its choices, nothing folded.\n"
                       "- **On the board**: the same item as a lane card, narrower: the mark names the kind, at most two buttons.\n"
                       "- **In full**: the same component at its third size, as a run's page draws it: the ask; In short; Why you with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices with what each does; Send answer; Details as an accordion with their images (#1405), Links with their host and the mark of a link that leaves the console, Council with each member's vote and reason (#1240), Checked by pi-dispatch; and under them the line that says where the words and the images come from, that the images were not scrubbed and that a tall one shows only its top. Beside it, each part's bounds. Home folds the same parts under More from pi.\n"
                       "- **A set of questions** (#1566) is built: WorkQuestionsCalm draws it, with the paused sandbox (#1567) and how a task ends (#1568).\n"
                       "- **Where it shows** (#1462): every place and its size there. Home a row, the sidebar a count, the board a lane card, Tasks > Needs you a row, its task in full; an automation's Overview its tasks' as rows, 3 at most; an always-on automation's page its own in full; Automations a count each. One record, so answering anywhere settles it everywhere. Each item has one home, where it shows in full: a task's request on its task, an automation's own on its page.\n"
                       "- **To do** (#1470): what only a person can do outside pi-dispatch, such as buying a part or booking a service. Its mark is a parcel. In place of pi suggests it has its Steps, which a person ticks: a press applies at once, is kept with who and when, and the next press takes it back. Then Needed by, and Costs outside: pi's estimate with what it is for, in its own currency, never added to Paid. Each is optional: one with none of them shows its words and Done. It stands on an issue, a pull request, a task on a folder (#1474) or an always-on automation's page (#1462).\n"
                       "  - **Nothing is picked at first**, since pi suggests nothing here, and Tell pi is the solid button only once a person picked a choice; that choice's fields show then.\n"
                       "  - **Done asks what to tell pi.** Ordered, not in yet takes it out of Needs you and into In line until the day it comes; Done resumes its task, with what pi named for the report: a number to find it by and a day, each under pi's own name for it, a note, and one photo where pi asked for it (#1475); Can't do this sends words to pi. Beside Done and Can't do this stands what pi does next, in pi's words, and that it is one more run with its limit. On a row and a card the three lead to the form on its task, with that choice picked.\n"
                       "  - **The days between.** The request stays open with its day, so no job waits and no slot is held: 60 days at most, or as long as pi's saved conversation is kept where the run goes on in one. Its follow-ups wait meanwhile, and its task and its card say so, with who ordered it, until which day and their note; It came early opens Done, Another day moves the day and keeps who ordered it, when and the note, and Take it back asks again now. On its day it is back as **Did it arrive?**, with Done and Not yet. **Remind me…** asks for a day in the same way, 60 ahead at most: it suggests the last working day before the day it is needed by, and tomorrow where that is today or gone (one needed tomorrow) or where pi named none.\n"
                       "  - **A report whose run does not start** comes back with who reported it and why, on every list too, its ticks and the report kept: Send it again, or report it anew.\n"
                       "  - **High one day before Needed by**, whatever priority pi gave it. A day that passed says so, and ordering past it is said in the preview.\n"
                       "  - **While its report waits in line** no list offers Done: each says that it was reported, and a second report is refused with who sent the first.\n"
                       "  - **For one person** it says For sam on every size. Every operator sees it and any may report it; pi-dispatch sends nobody a message about it.\n"
                       "  - **A comment on the forge does not settle it.** The issue or pull request says once, in fixed words, that it is reported in the console or with `pi-dispatch chat`; what a person reports goes to pi, never into a comment.\n"
                       "  - **An always-on automation's To do** is in full on its page, and a row and a card elsewhere. The report reaches its inbox. It waits for #1462.\n"
                       "  - pi never buys or books, a link shows its host, and Done is the person's word. A viewer reads that a person has something to do, how many steps are done and the day it is needed by, and nothing of what, its cost or whom it is for.\n"
                       "- **Which come first**: Blocking, then High, then the oldest; Home shows the 5 most urgent; the sidebar counts all.\n"
                       "- **A choice opens its preview**, under the item: the one part every page draws. An answer holds its run's limit, an approval the raised one, each for one more run, so both are yellow. After Confirm a banner with Withdraw, which takes the answer back until the run starts again, so the request waits for you again; after that the banner says there is no undo, since pi has the answer.\n"
                       "- **Every state**: with the council, advised by it, flagged by it, answered, answered by someone else, settled, viewer, read-only, parts held back, a long ask, nothing more, an image held back, an image removed, from an older runner, expired, withdrawn, all clear, more than 5.\n"
                       "- **The rules it keeps**: one mark; a glyph and a word on every tag; the type scale; rows on surface-2; one solid button a card; relative times; the agent's words quoted; shared prefixes; a button names its act and cost.",
                       ["p-wny-item", "p-wny-three", "p-wny-kinds", "p-wny-todo", "p-wny-preview", "p-wny-card", "p-wny-where", "p-wny-order", "p-wny-roles", "p-wny-rules", "p-wny-more", "p-wny-states"],
                       "Each request's fields (#1238, shown by #1239): kind, priority, the ask, choices with their effects, the recommendation, the summary, details and links, who asked; images in details, from the attempt's kept files (#1405); the council's run (#1240, #1241); the work records and the roadmap for what it blocks (#1309, #1254); the run's spend and limit; the preview tickets.",
                       "A person decides fastest with the question, why it is theirs, pi's view and the cost in one place. One part, `need()`, draws it on every page, so the pages cannot drift apart.\n\n**Changed by #1706.** Home, Tasks and a task draw a request calm: a line in the list, the first one open, and in full with everything a person decides by (WorkTasksCalm, WorkTaskCalm). This component stays for an automation's and an always-on automation's page, a dispatcher's starts and a run's page, until those are drawn calm too.\n\n**Changes with #1872.** A To do in full ends with Done, tell pi right under its steps, here too, as WorkTodo draws it. Until then its Done is a choice in the form.\n\n**Added for #1462.** Where it shows, with the automation pages, as the owner asked on 14 Dec. Those rows wait for #1462 and the Automations pages (#1359). Home's row of an always-on automation's question quotes its words, as the board and Tasks > Needs you do, as the owner decided on 15 Dec: with its cue alone, five questions of one automation were five rows alike.\n\n**Added for #1470.** To do, as the owner asked on 15 Dec: a request for what only a person can do outside pi-dispatch. Built by #1470 on an issue and a pull request; an always-on automation cannot ask for one yet, so that row waits for #1462.\n\n**Changed for #1470, 15 Dec.** The sample was ops-16, a task on a folder, but a run on a folder cannot ask a person yet (#1474), so it is docs#93 now, an issue of acme/docs: sam asks why the UPS under mini1 beeps, for the machine's page. 10 things still need you, and docs has 2 tasks and ops 1. It was asked 1h ago, so it is the fourth of Home's five. The owner's decisions are drawn: no photo, no comment that settles it, and the request that stays open with its day. One form of words, the issue's own: **Did it arrive?**, It came early and It comes on, since a plural reads wrongly for one part or a signature; its days are in the December the Work cards tell (needed by Mon 14 Dec), where they were in October; and the choice reads Done, where the card had \"Done: they are in\", since pi-dispatch writes it and cannot know what came.\n\n**Changed for #1474 and #1475.** A task on a folder asks questions and leaves a To do as an issue does, so the battery is drawn on ops-16 again, beside docs#93, which stays the sample. Its report asks for a photo, checked and stripped on the server and shown to operators and pi alone. A folder's request is posted nowhere, and its next run starts from what pi changed so far.\n\n**Built for #1470.** What nothing could carry is redrawn in pi-dispatch's own words: why a person does it, what holds it in line, the note's placeholder, and no Blocks beyond the items pi names. The opening comment, the one after a report and the bounds read as they are written now. Added: who ticked a step and that a press applies at once, the note of an order, Another day and Take it back, and a report whose run did not start.", P9),
}

CARDS9 = [
    ("WorkNeedsYou", 1600, 1440, "The Needs you item: its parts, kinds, preview, states and rules", "Needs you", needsyou_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS9:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9)
        readme(name, README9[name])
    print("work first, the Needs you item, written")
