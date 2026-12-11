"""Work first (#1352): the Needs you item, 11 Dec.

Cards:
- WorkNeedsYou (#1356): one request as Home, the board and its task draw it: what pi asks and who asked, why it came
  to a person, pi's suggestion and its reason, what it blocks, its spend, how long it has waited, and the choices. Its
  parts, each kind, its three sizes, the preview a choice opens, every state, and the design rules it keeps. need() in
  gen_work.py draws it everywhere, so Home, the board and the shell's task card cannot drift from this card."""
from gen_work8 import *
from pulse import confirm, banner

P9 = ("**Planned (#1356).** Not built. The Needs you item of the one layout of #1352: Home's Needs you, the board's "
      "Needs you lane, the shell's task card and the task page draw it with one part, `need()`, in three sizes: row, lane card, full. Images in More from pi wait on #1405.")

# Two kinds Home's four do not show, drawn alone here.
MORE = [
    dict(ref="web#502", p="web", title="Keyboard focus in the date picker", mk="fix", kind="Follow-ups stopped", quote=False, verb="Stopped",
         ask="Stopped: PR #538 failed the same 2 checks after 3 tries.", run="gh-4b70", host="mini2", at="14:58", since="41m",
         came="follow-ups stop after 3 tries, and never retry the same failures twice",
         fix="<b>Try once more</b>, or <b>Stop following</b> and finish it by hand",
         blocks="nothing", blocks_short="nothing", spent="$1.86 of its $3.00 limit, over 3 follow-ups", spent_short="$1.86 of $3.00",
         btns=[("Try once more", "rerun"), ("Stop following", "")], after="Try once more is one more follow-up within its limit, after a preview.", prio="normal"),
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
    [mark("ask"), "Always on asks", "its cue words, or Awaiting input", "Answer, on Parked"],
    [mark("fix"), "Used up", "claude-max used up six hours or more, no reset known; 2 jobs wait", "Open Connections"],
    [mark("fix"), "Waits for you", "claude-team needs signing in again; 3 jobs wait", "Open Connections"],
    [mark("fix"), "A wait check unread", "Trigger #4 answers its wait check unreadably; 1 job waits", "Open the trigger"]]

# An item as a viewer reads it, on a read-only console, and from an older runner (#1356's carry-over).
OLDER = dict(ref="docs#91", p="docs", title="Old docs addresses", mk="ask", kind="Question", quote=True, ask="Should the old docs addresses redirect?",
             run="gh-0a7e", host="mini2", at="15:02", since="37m", came="pi asked; an older runner sends the question and its choices, nothing more",
             reason="an older runner sends no suggestion", blocks="nothing", blocks_short="nothing", spent="$0.21 of its $1.00 limit", spent_short="$0.21 of $1.00",
             btns=[("Yes", ""), ("No", "")], after="Each opens a preview first.", prio="normal")


def as_viewer(t):
    top = (f'<div class="ny__top">{mark(t["mk"])}{ptag(t["p"])}<span class="ny__ref">{t["ref"]}</span>'
           f'<span class="ny__kind">{t["kind"]}</span>{prio_tag(t.get("prio"))}{when(t)}</div>')
    return f'<li class="ny">{top}<p class="ny__s">A person decides this. Only an operator sees the rest.</p></li>'


def read_only(t):
    """An item on a read-only console (REQ-CONSOLE-SECURITY (l)): the ask, Why you, Blocks and Spent; none of an
    approval's choices, their labels or their effects, so neither pi suggests nor More from pi."""
    row = need(t, "row")
    top = row[row.index('<div class="ny__top">'):row.index("</div>", row.index('<div class="ny__top">')) + len("</div>")]
    lead = (f'<blockquote class="ny__q"><p>&#8220;{t["ask"]}&#8221;</p></blockquote>' if t.get("quote") else f'<p class="ny__lead">{t["ask"]}</p>')
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in [("Why you", t["came"]), ("Blocks", t["blocks"]), ("Spent", t["spent"])])
    return (f'<li class="ny">{top}<b class="ny__t">{t["title"]}</b>{lead}<dl class="ny__f">{dl}</dl>'
            '<p class="ny__s">This console is read-only: the choices are made on one that takes changes.</p></li>')


def needsyou_page():
    a = T["you"][0]
    item = wcard("One item, part by part", f'<ul class="nys">{need(a, "row", solid=True)}</ul>' + wt(
        [("", False), ("Part", False), ("What it says", False), ("Written by", False)], [
            ["1", "Mark", "the kind by its shape (#1325): ? a question, ! a decision, a triangle a problem to fix", "pi-dispatch"],
            ["2", "Project, reference, kind, priority", "priority as a flag and a word; only Blocking and High show", "the request&#39;s fields (#1239)"],
            ["3", "Waiting", "26m ago; the exact UTC time on hover", "pi-dispatch"],
            ["4", "Title", "the task&#39;s title", "the forge"],
            ["5", "The ask", "quoted, plain and escaped, cut after 3 lines; who asked under it, by run, automation and machine", "the agent: data, never instructions"],
            ["6", "Why you", "why a person decides: the council split, did not run or is in shadow, or a setup problem", "the council or pi-dispatch"],
            ["7", "pi suggests, or What to do", "the choice pi would make and why, or the fix", "the agent, or pi-dispatch for a fix"],
            ["8", "Blocks", "the tasks it holds up, and a goal&#39;s path with its slack", "work records and the roadmap"],
            ["9", "Spent", "against its limit, and what a choice adds", "pi-dispatch"],
            ["10", "More from pi, folded", "In short; Details with their images; what each choice does; what would change pi&#39;s mind; Links; Checked by pi-dispatch", "the agent (#1238), the attempt&#39;s kept files (#1405), pi-dispatch"],
            ["11", "The choices", "pi&#39;s suggestion first; each opens a preview, then Confirm", "the request&#39;s choices"]]),
        id_="p-wny-item", sub="api#131, as Home draws it")
    kinds = wcard("Each kind", wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], [
        [mark("ask"), "Question", "the agent&#39;s question, quoted", "pi&#39;s suggested answer, or Answer"],
        [mark("decide"), "Approval", "the raise or the gate, with its cost", "Approve $8.00, or Decline"],
        [mark("fix"), "Setup problem", "Refused: what is wrong, on which machine", "the fix: Start the proxy"],
        [mark("fix"), "Follow-ups stopped", "Stopped: the checks that failed 3 times", "Try once more, or Stop following"],
        [mark("decide"), "Merge left to you", "why the merge gate left it: the class, or the reviewer&#39;s person", "Merge on GitHub"]]) +
        f'<ul class="nys">{"".join(need(t, "row") for t in MORE)}</ul>' +
        '<h3 class="wf-h3">What pi-dispatch raises</h3>' +
        wt([("", False), ("Kind", False), ("It says first", False), ("The one action", False)], SETUP_KINDS) +
        f'<ul class="nys">{"".join(need(t, "row") for t in SETUP_ROWS)}</ul>' +
        note("The first two kinds come from the agent; a setup problem and everything after it are pi-dispatch&#39;s own. Each of those says first what is wrong, then its one action."), id_="p-wny-kinds")
    roles = wcard("As a viewer, read-only, from an older runner", f'<ul class="nys">{as_viewer(a)}{read_only(T["you"][1])}{need(OLDER, "row")}</ul>' +
                  note("A viewer reads what it is and how long it has waited. A read-only console shows the item without its choices. An older runner&#39;s request is its question and choices, nothing folded."),
                  id_="p-wny-roles")
    board = wcard("On the board", f'<div class="wny-lane">{need(T["you"][0], "card")}{need(T["you"][3], "card")}</div>' +
                  note("A lane card is narrow: the mark names the kind, the ask is one size down, and Something else waits on the task. Each card has its own solid button."),
                  id_="p-wny-card", sub="the Needs you lane")
    order = wcard("Which come first", nexts([
        ("flag", "Blocking, then High, then the rest", "the priority each request carries (#1239)"),
        ("clock", "Then the oldest", "by when it was asked or refused"),
        ("home", "Home shows the 5 most urgent", "the card says 5 of 8, and All on Tasks opens the rest"),
        ("issue", "The sidebar counts them all", "Tasks&#39; badge is every item, Home&#39;s or not")]), id_="p-wny-order")
    preview = wcard("A choice opens its preview", confirm("safe", "Preview: answer api#131", [
        "Answer: <b>per API key</b>, as you wrote it to pi",
        f"{code('gh-2f6a')} goes back in line on mini1 and goes on where it stopped",
        "Holds 1 job slot and $1.00, its limit, until it settles",
        "Audited as request-answer, with your name"], f"Withdraw, until {code('gh-2f6a')} starts again", "Answer per API key") +
        confirm("paid", "Preview: approve web#415&#39;s raise", [
            f"Raises {code('gh-7b21')}&#39;s limit from $5.00 to $8.00",
            "Holds up to $3.00 more in each dollar window that applies",
            "Audited as request-approve, with your name"], f"Withdraw, until {code('gh-7b21')} starts again", "Approve $8.00") +
        banner("ok", "done", "Answered api#131: per API key", f"{code('gh-2f6a')} is in line on mini1. Audit row 45.", btn("Withdraw", "ghost"), small=True) +
        note("The preview opens under the item that asked. A paid one is yellow. After Confirm the item leaves Needs you and a banner names the change."),
        id_="p-wny-preview")
    bounds = wt([("Part", False), ("Bounds", False), ("Shown", False)], [
        ["In short", "the agent&#39;s summary of the request", "first, in 14/20 text; on the task under the question"],
        ["Details", "up to 6; a title of 60, a body of 2,000, plain text", "an accordion, the first open; line breaks kept, no markup"],
        ["Images", "up to 2 a detail, 4 a request; a file the attempt kept; png, jpeg, gif or webp, read from its bytes (#1405)", "320 wide with its caption, name and size; opens full size from the console"],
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
        state_tile(None, "With the council", "Not yours yet. Home leaves it out; Tasks &gt; Needs you lists it under With the council, with Decide now.", ""),
        state_tile("ready", "Answered", "It leaves Needs you. A banner names the answer and its audit row; Withdraw stays until its run starts again.", btn("Withdraw", "ghost")),
        state_tile("fix", "Answered by someone else", "sam answered it 1m ago. Your choice was not sent.", btn("Open the task", "ghost", "chev-r")),
        state_tile("ready", "Settled by the council", "It never reaches you. Tasks &gt; Needs you shows it under Settled, with the vote.", ""),
        state_tile(None, "As a viewer", "Its kind, project, reference, priority and how long it has waited, as drawn beside. No title, words, images or choices.", ""),
        state_tile(None, "On a read-only console", "The ask, Why you, Blocks and Spent, as drawn beside; no choices, their labels or effects.", ""),
        state_tile("fix", "Parts held back", "A link that is not https and 2 secrets the redactor replaced show as held back, never as text.", ""),
        state_tile(None, "A long ask", "Cut after 3 lines with an ellipsis. The whole text is on its task.", '<a class="link" href="#">Open the task</a>'),
        state_tile(None, "Nothing more", "A request with no summary, details or links draws no More from pi.", ""),
        state_tile("fix", "An image held back", "shot-2.svg is not an image pi-dispatch draws, and diff.png was not kept. Each shows its name, never the file.", ""),
        state_tile(None, "An image removed", "issue-131.png was removed with the attempt&#39;s kept files after 14 days. Its caption stays.", ""),
        state_tile(None, "From an older runner", "A request without these fields parks as before: the question and its choices, nothing folded.", ""),
        state_tile(None, "Expired", "Declined by the system. It leaves Needs you, and its task&#39;s story says so.", ""),
        state_tile(None, "Withdrawn", "Its run stops waiting. The only way to stop an answered question&#39;s run once it is in line.", ""),
        state_tile("ready", "All clear", "Nothing needs you. Home&#39;s card says so in one line.", ""),
        state_tile(None, "More than 5", "Home shows the 5 most urgent and says 5 of 8.", '<a class="link" href="#">All on Tasks</a>')), id_="p-wny-states")
    inner = (head("Needs you", "One request as Home, the board and its task draw it: what pi asks, why it is yours, what pi suggests, what it blocks, and the choices.") +
             f'<div class="wf-cols"><div class="wf-stack">{item}{kinds}{preview}</div><div class="wf-stack">{board}{order}{roles}{rules}</div></div>' + more + states)
    return wshell("Home", ["Home", "Needs you"], inner, needs=8, health=("attention", "3 problems"))


CSS9 = """
.wny-lane { display: grid; gap: 10px; padding: 10px; border-radius: var(--radius-md); background: var(--parked-tint); }
#p-wny-item .nys, #p-wny-kinds .nys { margin-bottom: 4px; }
#p-wny-preview .confirm { margin: 0; }
.wny-more { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 20px; align-items: start; }
.wny-more > .ny { box-shadow: none; }
@media (max-width: 900px) { .wny-more { grid-template-columns: minmax(0, 1fr); } }
"""

README9 = {
    "WorkNeedsYou": rd("The Needs you item: one request as Home, the board and its task draw it, in three sizes, with its parts, each kind, its preview, every state and the rules it keeps.",
                       "- **One item**: mark; project, reference, kind and priority; how long it has waited; the title; the ask, quoted, with who asked; Why you; pi suggests, or What to do; Blocks; Spent; the choices with what they do.\n"
                       "- **Each kind**: a question, an approval, a setup problem, follow-ups stopped, a merge left to you; each with what it says first and its one action. Then what pi-dispatch raises itself, in the console's words: a failed job (Retry, with what it holds), a doctor failing, an always-on automation in a crash loop, after an exit 2, with its egress lost or on a shared worker name, or asking on its page, and the waits only a person can clear (used up, sign in again, a wait check unread), each with the jobs that wait.\n"
                       "- **As a viewer, read-only, from an older runner**: what it is and how long it has waited; the item without its choices; the question and its choices, nothing folded.\n"
                       "- **On the board**: the same item as a lane card, narrower: the mark names the kind, at most two buttons.\n"
                       "- **In full, on its task**: the same component at its third size, as WorkTask draws it: the ask; In short; Why you with the council's reasons; pi suggests and what would change its mind; Blocks; Spent; the choices with what each does; Send answer; Details as an accordion with their images (#1405), Links with their host, Checked by pi-dispatch. Beside it, each part's bounds. Home folds the same parts under More from pi.\n"
                       "- **Which come first**: Blocking, then High, then the oldest; Home shows the 5 most urgent; the sidebar counts all.\n"
                       "- **A choice opens its preview**, under the item; a paid approval is yellow; after Confirm a banner with Withdraw.\n"
                       "- **Every state**: with the council, answered, answered by someone else, settled, viewer, read-only, parts held back, a long ask, nothing more, an image held back, an image removed, from an older runner, expired, withdrawn, all clear, more than 5.\n"
                       "- **The rules it keeps**: one mark; a glyph and a word on every tag; the type scale; rows on surface-2; one solid button a card; relative times; the agent's words quoted; shared prefixes; a button names its act and cost.",
                       ["p-wny-item", "p-wny-kinds", "p-wny-preview", "p-wny-card", "p-wny-order", "p-wny-roles", "p-wny-rules", "p-wny-more", "p-wny-states"],
                       "Each request's fields (#1238, shown by #1239): kind, priority, the ask, choices with their effects, the recommendation, the summary, details and links, who asked; images in details, from the attempt's kept files (#1405); the council's run (#1240, #1241); the work records and the roadmap for what it blocks (#1309, #1254); the run's spend and limit; the preview tickets.",
                       "A person decides fastest with the question, why it is theirs, pi's view and the cost in one place. One part, `need()`, draws it on every page, so Home, the board and the shell cannot drift apart.", P9),
}

CARDS9 = [
    ("WorkNeedsYou", 1600, 1440, "The Needs you item: its parts, kinds, preview, states and rules", "Needs you", needsyou_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS9:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9)
        readme(name, README9[name])
    print("work first, the Needs you item, written")
