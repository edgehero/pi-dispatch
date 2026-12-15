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
    dict(ref="web#502", p="web", title="Keyboard focus in the date picker", mk="fix", kind="Follow-ups stopped", quote=False, verb="Stopped",
         ask="Stopped: PR #538 is still red after 3 tries.", run="gh-4b70", host="mini2", at="14:58", since="41m",
         came="after 3 tries on one pull request, checks and conflicts together",
         fix="<b>Try once more</b>, or <b>Stop following</b> and finish it yourself",
         blocks="nothing", blocks_short="nothing", spent="$1.86 of its $3.00 limit, over 3 follow-ups", spent_short="$1.86 of $3.00",
         btns=[("Try once more", "rerun"), ("Stop following", "")], after="One more than its 3 tries, within the task&#39;s limit, after a preview.", prio="normal"),
    dict(ref="web#509", p="web", title="Export CSV header order", mk="decide", kind="Merge left to you", quote=True,
         ask="Changes the public CSV header.", run="gh-6a1f", at="15:05", since="34m",
         by=f'the reviewer said <b>person</b> on PR #515, in {code("gh-6a1f")}',
         came="the merge gate left it: class normal, but the reviewer asked for a person&#39;s eye",
         fix="<b>Merge on GitHub</b> if the new header is wanted; merging is yours, on the forge",
         blocks="nothing", blocks_short="nothing", spent="$0.94 of its $2.00 limit", spent_short="$0.94 of $2.00",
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
            ["7", "pi suggests, or What to do", "the choice pi would make and why, or the fix; a To do has its Steps, Needed by and Costs outside here", "the agent, or pi-dispatch for a fix"],
            ["8", "Blocks", "the tasks it holds up, and a goal&#39;s path with its slack", "work records and the roadmap"],
            ["9", "Spent", "against its limit, and what a choice adds", "pi-dispatch"],
            ["10", "More from pi, folded", "In short; Details with their images; what each choice does; what would change pi&#39;s mind; Links; Checked by pi-dispatch", "the agent (#1238), the attempt&#39;s kept files (#1405), pi-dispatch"],
            ["11", "The choices", "pi&#39;s suggestion first; each opens a preview, then Confirm", "the request&#39;s choices"]]),
        id_="p-wny-item", sub="api#131, as Home draws it")
    kinds = wcard("Each kind", wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], [
        [mark("ask"), "Question", "the agent&#39;s question, quoted", "pi&#39;s suggested answer, or Answer"],
        [mark("decide"), "Approval", "the raise or the gate, with its cost", "Approve $8.00, or Decline"],
        [mark("todo"), "To do (#1470)", "what only a person can do outside pi-dispatch, quoted, then its steps, its day and its cost outside", "Done…, which asks what to tell pi"],
        [mark("ask") + mark("decide"), "Either, its run gone", "The run that asked has left the run history while its request still holds the task: no answer can be sent from here", "End this request, or Withdraw a question; a reply on its issue still decides it while pi&#39;s saved conversation is kept"],
        [mark("fix"), "Setup problem", "Refused: what is wrong, on which machine", "the fix: Start the proxy"],
        [mark("fix"), "Follow-ups stopped", "Stopped: its tries are used, the same checks failed again, a second agent&#39;s review found the same again (#1310), the task&#39;s limit, or someone else pushed; each with its own reason", "Try once more where one can help, or Stop following"],
        [mark("decide"), "Merge left to you", "why the merge gate left it: the class, or the reviewer&#39;s person", "Merge on GitHub"]]) +
        f'<ul class="nys">{"".join(need(t, "row") for t in MORE)}</ul>' +
        '<h3 class="wf-h3">What pi-dispatch raises</h3>' +
        wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], SETUP_KINDS) +
        f'<ul class="nys">{"".join(need(t, "row") for t in SETUP_ROWS)}</ul>' +
        note("The first four kinds come from the agent; a setup problem and everything after it are pi-dispatch&#39;s own. Each of those says first what is wrong, then its one action."), id_="p-wny-kinds")
    todo_t = next(t for t in T["you"] if t["ref"] == "ops-16")
    waits = task_card(dict(ref="ops-16", p="ops", title=todo_t["title"], say="Waits for the batteries: ordered by ops, they arrive Sat 10 Oct", icon="box",
                           meta=["no slot held", "steps 1 of 3"]), "line").replace("</article>", f'<div class="tk__acts">{btn("They came early", "", "done")}<span class="tk__note">opens Done</span></div></article>')
    todo = wcard("To do: what only a person can do", f'<p class="wf-sys__l">ops-16 in full, as its task draws it. On Home it is a row and on the board a lane card, like every request.</p>{need(todo_t, "full")}' +
        '<h3 class="wf-h3">While the batteries come</h3>' + f'<div class="wny-lane wny-lane--line">{waits}</div>' +
        wt([("State", False), ("Where it shows", False), ("What happens", False)], [
            ["To do", "Needs you: Home, the board, its task", "Done…, Remind me, or Can&#39;t do this"],
            ["A step ticked", "the same, 1 of 3", "kept on the request for everyone; pi reads the ticks when it goes on"],
            ["Ordered, not in yet", "In line, with its day; out of Needs you", "no slot held; They came early opens Done"],
            ["Its day comes", "back in Needs you: Did they come?", "Done: they are in, or Not yet with a new day"],
            ["Reminded", "out of Needs you until the day picked; its task says until when", "back on that day"],
            ["Done: they are in", "its task, Working", "one more run with its own limit; pi reads the report"],
            ["Can&#39;t do this", "its task, Working", "your words go to pi, which plans again"],
            ["As a viewer", "Needs you, without its buttons or ticks", "nothing to do"]]) +
        note("pi never buys or books: a link opens the shop, and the console takes no payment details. pi-dispatch cannot check the act, so Done is your word, and the item says so. Costs outside is pi&#39;s estimate, in its own currency, never added to Paid."),
        id_="p-wny-todo", sub="ops-16: buy and swap the UPS battery")
    roles = wcard("As a viewer, read-only, from an older runner", f'<ul class="nys">{as_viewer(a)}{read_only(T["you"][1])}{need(OLDER, "row")}</ul>' +
                  note("A viewer reads what it is, how long it has waited and how the council decided. A read-only console shows the item without its choices. An older runner&#39;s request is its question and choices, nothing folded."),
                  id_="p-wny-roles")
    board = wcard("On the board", f'<div class="wny-lane">{need(T["you"][0], "card")}{need(T["you"][3], "card")}</div>' +
                  note("A lane card is narrow: the mark names the kind, the ask is one size down, and Something else waits on the task. Each card has its own solid button."),
                  id_="p-wny-card", sub="the Needs you lane")
    order = wcard("Which come first", nexts([
        ("flag", "Blocking, then High, then the rest", "the priority each request carries (#1239)"),
        ("clock", "Then the oldest", "by when it was asked or refused"),
        ("home", "Home shows the 5 most urgent", "the card says 5 of 10, and All on Tasks opens the rest"),
        ("issue", "The sidebar counts them all", "Tasks&#39; badge is every item, Home&#39;s or not")]), id_="p-wny-order")
    # Every place the item shows, and its size there (#1462): one record, one home where it shows in full.
    where = wcard("Where it shows", wt([("Place", False), ("As", False), ("Which", False)], [
        ["Home, Needs you", "a row", "the 5 most urgent of all; More from pi folded"],
        ["The sidebar", "a count", "every item"],
        ["Tasks, the board", "a lane card", "each task&#39;s; an always-on automation&#39;s question under them"],
        ["Tasks &gt; Needs you", "a row", "every item, with the council&#39;s lists"],
        ["A task&#39;s page", "in full", "its own: <b>its home</b>"],
        ["An automation&#39;s Overview", "a row, 3 at most", "its tasks&#39;, then Its tasks for the rest (#1462)"],
        ["An always-on automation&#39;s page", "in full", "its question and its problems: <b>their home</b> (#1462)"],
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
        ["Checked by pi-dispatch", "pi-dispatch&#39;s own facts", "when it was asked, what waits behind it, what answering holds"]])
    more = wcard("In full, on its task", f'<div class="wny-more"><div>{need(a, "full")}</div><div>{bounds}' +
                 note("The same component, a third size. Home folds this under More from pi so five requests still fit; the task opens it, where a person reads it whole. Each part says who wrote it.") +
                 "</div></div>", id_="p-wny-more", sub="api#131, as WorkTask draws it")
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
        state_tile("ready", "Settled by the council", "Waits for #1241: it never reaches you. Tasks &gt; Needs you shows it under Settled, with the vote. In shadow it reaches you, and Settled counts whether you agreed.", ""),
        state_tile(None, "As a viewer", "Its kind, project, reference, priority, how long it has waited and how the council decided, as drawn beside. No title, words, images or choices.", ""),
        state_tile(None, "On a read-only console", "The ask, Why you, Blocks and Spent, as drawn beside; no choices, their labels or effects.", ""),
        state_tile("fix", "Parts held back", "A link that is not https and 2 secrets the redactor replaced show as held back, never as text.", ""),
        state_tile(None, "A long ask", "Cut after 3 lines with an ellipsis. The whole text is on its task.", '<a class="link" href="#">Open the task</a>'),
        state_tile(None, "Nothing more", "A request with no summary, details or links draws no More from pi.", ""),
        state_tile("fix", "An image held back", "shot-2.svg is an SVG, which pi-dispatch does not draw, and the run did not keep diff.png. Each keeps its caption and name, never the file, and the closed fold says how many: the agent, 2 held back.", ""),
        state_tile(None, "An image removed", "issue-131.png is gone: its run&#39;s files are past the days its machine keeps them. Its caption stays.", ""),
        state_tile(None, "From an older runner", "A request without these fields parks as before: the question and its choices, nothing folded.", ""),
        state_tile(None, "Expired", "An approval is declined by the system after 7 days, and pi goes on with that. A question closes after 30 days, and starts nothing. Its task&#39;s story says so.", ""),
        state_tile(None, "Withdrawn", "A person took the question itself back. Its run stops waiting, and no answer starts one.", ""),
        state_tile("ready", "All clear", "Nothing needs you. Home&#39;s card says so in one line.", ""),
        state_tile(None, "More than 5", "Home shows the 5 most urgent and says 5 of 10.", '<a class="link" href="#">All on Tasks</a>')), id_="p-wny-states")
    inner = (head("Needs you", "One request as Home, the board and its task draw it: what pi asks, why it is yours, what pi suggests, what it blocks, and the choices.") +
             f'<div class="wf-cols"><div class="wf-stack">{item}{kinds}{todo}{preview}</div><div class="wf-stack">{board}{where}{order}{roles}{rules}</div></div>' + more + states)
    return wshell("Home", ["Home", "Needs you"], inner)


CSS9 = """
.wny-lane { display: grid; gap: 10px; padding: 10px; border-radius: var(--radius-md); background: var(--parked-tint); }
.wny-lane--line { background: var(--surface-2); max-width: 340px; margin-bottom: 12px; }
#p-wny-item .nys, #p-wny-kinds .nys { margin-bottom: 4px; }
#p-wny-preview .confirm { margin: 0; }
.wny-more { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
.wny-more > .ny { box-shadow: none; }
@media (max-width: 900px) { .wny-more { grid-template-columns: minmax(0, 1fr); } }
"""

README9 = {
    "WorkNeedsYou": rd("The Needs you item: one request as Home, the board and its task draw it, in three sizes, with its parts, each kind, its preview, every state and the rules it keeps.",
                       "- **One item**: mark; project, reference, kind and priority; how long it has waited; the title; the ask, quoted, with who asked; Why you; pi suggests, or What to do; Blocks; Spent; the choices with what they do.\n"
                       "- **Each kind**: a question, an approval, a setup problem, follow-ups stopped, a merge left to you; each with what it says first and its one action. Then what pi-dispatch raises itself, in the console's words: a failed job (Retry, with what it holds), a doctor failing, an always-on automation in a crash loop, after an exit 2, with its egress lost or on a shared worker name, or asking on its page, a project's roadmap that asks for a move (Decide, #1254), and the waits only a person can clear (used up, sign in again, a wait check unread), each with the jobs that wait.\n"
                       "- **As a viewer, read-only, from an older runner**: what it is, how long it has waited and how the council decided (#1240); the item without its choices; the question and its choices, nothing folded.\n"
                       "- **On the board**: the same item as a lane card, narrower: the mark names the kind, at most two buttons.\n"
                       "- **In full, on its task**: the same component at its third size, as WorkTask draws it: the ask; In short; Why you with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices with what each does; Send answer; Details as an accordion with their images (#1405), Links with their host and the mark of a link that leaves the console, Council with each member's vote and reason (#1240), Checked by pi-dispatch; and under them the line that says where the words and the images come from, that the images were not scrubbed and that a tall one shows only its top. Beside it, each part's bounds. Home folds the same parts under More from pi.\n"
                       "- **Where it shows** (#1462): every place and its size there. Home a row, the sidebar a count, the board a lane card, Tasks > Needs you a row, its task in full; an automation's Overview its tasks' as rows, 3 at most; an always-on automation's page its own in full; Automations a count each. One record, so answering anywhere settles it everywhere. Each item has one home, where it shows in full: a task's request on its task, an automation's own on its page.\n"
                       "- **To do** (#1470): what only a person can do outside pi-dispatch, such as buying a part or booking a service. Its mark is a parcel. In place of pi suggests it has its Steps, which a person ticks, Needed by, and Costs outside: pi's estimate, in its own currency, never added to Paid. Done asks what to tell pi: Ordered, not in yet takes it out of Needs you and into In line until the day it arrives, holding no slot, and it comes back that day; Done: they are in resumes its task; Can't do this sends words to pi. Remind me hides it until a day. pi never buys or books, and Done is the person's word.\n"
                       "- **Which come first**: Blocking, then High, then the oldest; Home shows the 5 most urgent; the sidebar counts all.\n"
                       "- **A choice opens its preview**, under the item: the one part WorkTask and WorkRunLive draw too. An answer holds its run's limit, an approval the raised one, each for one more run, so both are yellow. After Confirm a banner with Withdraw, which takes the answer back until the run starts again, so the request waits for you again; after that the banner says there is no undo, since pi has the answer.\n"
                       "- **Every state**: with the council, advised by it, flagged by it, answered, answered by someone else, settled, viewer, read-only, parts held back, a long ask, nothing more, an image held back, an image removed, from an older runner, expired, withdrawn, all clear, more than 5.\n"
                       "- **The rules it keeps**: one mark; a glyph and a word on every tag; the type scale; rows on surface-2; one solid button a card; relative times; the agent's words quoted; shared prefixes; a button names its act and cost.",
                       ["p-wny-item", "p-wny-kinds", "p-wny-todo", "p-wny-preview", "p-wny-card", "p-wny-where", "p-wny-order", "p-wny-roles", "p-wny-rules", "p-wny-more", "p-wny-states"],
                       "Each request's fields (#1238, shown by #1239): kind, priority, the ask, choices with their effects, the recommendation, the summary, details and links, who asked; images in details, from the attempt's kept files (#1405); the council's run (#1240, #1241); the work records and the roadmap for what it blocks (#1309, #1254); the run's spend and limit; the preview tickets.",
                       "A person decides fastest with the question, why it is theirs, pi's view and the cost in one place. One part, `need()`, draws it on every page, so Home, the board and the shell cannot drift apart.\n\n**Added for #1462.** Where it shows, with the automation pages, as the owner asked on 14 Dec. Those rows wait for #1462 and the Automations pages (#1359). Home's row of an always-on automation's question quotes its words, as the board and Tasks > Needs you do, as the owner decided on 15 Dec: with its cue alone, five questions of one automation were five rows alike.\n\n**Added for #1470.** To do, as the owner asked on 15 Dec: a request for what only a person can do outside pi-dispatch. ops-16 is the sample, so 10 things need you. It waits for #1470: today a request can only be a question or an approval.", P9),
}

CARDS9 = [
    ("WorkNeedsYou", 1600, 1440, "The Needs you item: its parts, kinds, preview, states and rules", "Needs you", needsyou_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS9:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9)
        readme(name, README9[name])
    print("work first, the Needs you item, written")
