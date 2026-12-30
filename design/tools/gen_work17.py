"""Work first (#1352): one request for one fault, and main after a merge, 23 Dec.

Cards:
- WorkFault: taken over by WorkFaultCalm (#1719), which draws what its lines open from it. (#1580): several runs stop for the same cause. pi-dispatch starts no more jobs there, asks once, tries one job by
  itself, and starts the tasks again after the fix. One request on Needs you, at an address of its own.
- WorkAfterMerge: taken over by WorkAfterMergeCalm (#1719) in the same way. (#1581): what proves that main still works after a merge, what waits while it does not, and who fixes it. A
  part of a project's page, a sixth step on a task's line (WorkChain), and an automation with the start After a merge."""
from gen_work16 import *
from gen_work12 import swrow

PFLT = ("**Built (#1580)**, at `/parked/fault`, behind its request on Needs you and on Home (`admin/src/console/panels/fault.mjs`). Decided by "
        "the owner on 25 Dec: three stopped runs of two tasks or more are one fault, refusals of the deployment's own setup count too, and a "
        "run that had begun goes again and is told so.")
PAFT = ("**Built (#1581).** main on a project's page and on its automation's, the step On main of a task's line, the question on the fix's task, its form, and one line on "
        "Home (`admin/src/console/panels/main-check.mjs`, `automation-main.mjs`). On GitHub and Forgejo.")


def fact(k, v, s):
    return f'<div><dt>{k}</dt><dd><b>{v}</b><small>{s}</small></dd></div>'


def pline(tone, tag, title, text, act=""):
    return f'<li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span>{act}</li>'


def times(rows, now=None):
    return '<ol class="wq-rounds">' + "".join(
        f'<li{" class=" + chr(34) + "wq-rounds__now" + chr(34) if i == now else ""}><time>{t}</time><span><b>{b}</b> {s}</span></li>' for i, (t, b, s) in enumerate(rows)) + "</ol>"


# ---------------------------------------------------------------- WorkFault
STOPPED = ["web#544", "api#186", "billing#274"]           # the three runs that made it one fault
INLINE = ["web#546", "api#187", "docs#97", "web#548", "api#188"]
WAIT = len(STOPPED) + len(INLINE)
TRIES = ["03:28", "04:28", "05:28", "06:28", "07:28"]


def fault_page():
    top_ = f'<div class="ny__top">{mark("fix")}<span class="ny__ref">mini1</span><span class="ny__kind">Do</span>{prio_tag("blocking")}<span class="ny__when">since 02:10</span></div>'
    ask_ = wcard("One fault, one request", top_ + f"""<h3 class="wq-q">Every job on mini1 stops for the same fault</h3>
<blockquote class="ny__q"><p>&#8220;connect ETIMEDOUT: the egress proxy did not answer&#8221;</p><footer>What the last run got, 07:28</footer></blockquote>
<dl class="wac-facts">{fact("What they share", "The network of mini1", "mini2 works: 4 runs completed there since")}{fact("What waits", f"{WAIT} tasks", f"{len(STOPPED)} stopped, {len(INLINE)} never started. No round used")}{fact("What it cost", "$0.31 paid", f"{len(STOPPED)} runs and {len(TRIES)} tries. 6 of the 8 ran on a plan")}</dl>
<h3 class="wf-h3">What changed just before</h3>
{wt([("When", False), ("What", False), ("Who", False)], [["01:48", "A run completed on mini1, the last one", ""], ["<b>01:55</b>", "<b>The egress rules of mini1 were refreshed</b>", "ops"], ["02:10", "The first run stopped", ""]])}
<div class="ny__acts">{btn("Try one job now", "answer", "rerun")}{btn("Run the doctor", "", "doctor")}{btn("Let jobs go on", "ghost")}<span class="ny__after">It tries one job by itself at 08:28. If that one gets through, all {WAIT} go on and this closes.</span></div>""",
                 id_="p-wfl-ask", sub="on Needs you, in the morning")
    night = wcard("The night", times([
        ("02:10", "A run stops on mini1.", "Then one at 02:31 and one at 02:58, each of another task."),
        ("02:58", "Three in a row: one fault.", "No more jobs start on mini1. You get one message."),
        ("03:01", "2 tasks go to mini2.", "Their automations may run there too."),
        ("03:28", "One job tries.", "The doctor finds nothing, so the first task in line runs. The same fault."),
        ("07:28", "The fifth try.", "One an hour, and never more than one job.")], now=4), id_="p-wfl-night", sub="what pi-dispatch did by itself")
    well = wcard("When it works again", banner("ok", "done", "mini1 works again", f"07:46, after ops refreshed its rules once more. One job got through, and the other {WAIT - 1} tasks go on.") +
                 note("The request closes by itself, and Home says that it works again. Nobody adds a label, presses Retry or answers for a single task.") +
                 '<h3 class="wf-h3">Let jobs go on opens this</h3>' + confirm("paid", f"Start jobs on mini1 again, {WAIT} wait", [
                     "They start in their old order, each under its own limits", "Three in a row with the same fault stop it again"], "Stop starting jobs on mini1", "Let jobs go on"), id_="p-wfl-well")
    tasks = wcard("What waits", wt([("", False), ("Task", False), ("What happened", False), ("What its page says", False)], [
        ["1", "web#544", "stopped at 02:10, tried 5 times since", "Build waits for a fault on mini1"], ["2", "api#186", "stopped at 02:31", "the same"], ["3", "billing#274", "stopped at 02:58", "the same"],
        ["4", "web#546", "in line since 03:05, never started", "In line, waits for a fault on mini1"]]) + fold("4 more", '<p class="wf-say">api#187, docs#97, web#548 and api#188. None of them started.</p>', sub="all in line") +
        note("They go on in this order. A task that stopped uses no round, and its issue has one comment that says it waits and goes on by itself."), id_="p-wfl-tasks", sub=f"{WAIT} tasks, one request")
    share = wcard("What stops, for which fault", wt([("The stopped runs share", False), ("What waits", False), ("What goes on", False)], [
        ["<b>A machine</b>", "jobs that would run there", "jobs on every other machine"],
        ["<b>A plan or an API key</b>", "jobs that need it", "a mixed pool draws one of its other models"],
        ["<b>An automation</b>", "that automation&#39;s jobs", "everything else"],
        ["<b>A forge</b>", "jobs for that forge", "the other forges, and folders on a machine"],
        ["<b>Two of these</b>", "jobs that need both", "jobs that need one of them. They show which one it is"]]), id_="p-wfl-share")
    set_ = wcard("When it steps in", '<ul class="setl">' + swrow("Stop for one fault", "On from the start. It can only spend less") + '</ul><div class="wdk-set">' + "".join(
        f'<label class="field"><span class="field__l">{l}</span><input class="input" type="number" value="{v}"></label>' for l, v in [("The same fault, in a row", 3), ("First try after, minutes", 30), ("Then a try every, minutes", 60)]) + "</div>" +
        acts(btn("Preview the change", "", "eye")), id_="p-wfl-set", sub="Settings, Defaults")
    where = wcard("Where else it shows", '<ul class="wq-lines">' + pline("attention", "Home", f"{WAIT} tasks wait for one fault on mini1", "One line, with this request behind it.") +
                  pline("idle", "Board", "In line, with what it waits for", "The tasks keep their lane. None moves to Needs you.") +
                  pline("idle", "The issue", "One comment", "It says that the task waits and goes on by itself. It is edited when it does.") + "</ul>", id_="p-wfl-where")
    states = wcard("In every state", tile_row(
        state_tile(None, "One task fails alone", "As today: it is tried again, and then it asks you about that task.", ""),
        state_tile(None, "Never a fault", "A failed test, a limit that was reached, a question, or a rule that said no.", ""),
        state_tile("fix", "The doctor found it", "Its finding leads the request, with the button that fixes it.", btn("Start the proxy", "", "play")),
        state_tile("run", "A plan is used up", "Not a request. Jobs wait until it resets, as today, or a pool draws another model.", ""),
        state_tile("fix", "Nothing changed before it", "It says so. Then the provider or the machine is the first place to look.", ""),
        state_tile("fix", "A secret can&#39;t be read", "Every next job would be refused for it, so this is one fault too. Nothing was spent.", btn("Open Secrets", "", "chev-r")),
        state_tile("fix", "Two faults at once", "Two requests, one for each. A task that waits for both says both.", ""),
        state_tile("run", "It is being tried", "web#544 runs as the try, 2m. The others wait for how it ends.", ""),
        state_tile("fix", "It came back", "It worked for 12 minutes. The same request opens again, and says how often.", ""),
        state_tile(None, "A read-only console", "The request, without its buttons.", ""),
        state_tile(None, "As a viewer", f"{WAIT} tasks wait for a fault on a machine. Not what the provider said.", ""),
        state_tile(None, "Switched off", "Each job is tried and fails alone, as today.", "")), id_="p-wfl-states")
    inner = head("Jobs stop on mini1", f"{WAIT} tasks wait, and nothing more is spent", end=btn("Open mini1", "ghost", "fleet")) + ask_ + cols2_(night, well) + tasks + share + cols2_(set_, where) + states
    return wshell("Tasks", ["Tasks", "Needs you", "mini1"], inner, tab="Tasks")


# ---------------------------------------------------------------- WorkAfterMerge
STEPS6 = STEPS + ["On main"]


def chain6(rows, small=False, label="Where it is"):
    """WorkChain's line with a sixth step, drawn only in a project that proves main after a merge."""
    five = chain(rows[:5], small, label)
    state, text = rows[5]
    glyph, tone, word = TC[state]
    cur = ' aria-current="step"' if state in ("now", "you", "wait") else ""
    last = (f'<li class="tc__s tc__s--{state} tone-{tone}"{cur}><span class="tc__m">{ic(glyph, "ic ic--sm") if glyph else ""}</span>'
            f'<b>{STEPS6[5]}</b><span class="sr">{word}:</span><small>{text}</small></li>')
    return five.replace('<ol class="tc', '<ol class="tc tc--6', 1).replace("</ol>", last + "</ol>")


def after_page():
    main = wcard("main", '<p class="wdk-n"><b>Works</b> with 9c1e4d2, tested at 14:51</p><ul class="wq-lines">' +
                 pline("running", "Testing", "#523 Sort exports by date", "Opened by sam, merged 15:21. On staging, 12 of 31 tests done.") +
                 pline("ok", "Works", "#519 Pay with a saved card, and #518 A faster CSV", "Merged 14:02 and 14:09, tested together.") +
                 pline("idle", "Not needed", "#517 A typo in the readme", "Merged 13:30. It changed no file the test looks at.") +
                 pline("ok", "Works again", "#514 Prices with three decimals", "It broke main at 11:40. pi fixed it by 12:16, in one round.") + "</ul>",
                 id_="p-wam-main", sub="on the project&#39;s page, newest merge first", end='<a class="link" href="#">Deploy web to staging</a>')
    fails = wcard("While main fails", banner("failed", "failed", "main fails since 14:51", "2 of 31 tests: paying with a saved card. It came in with #519 or #518.") + '<ul class="wq-lines">' +
                  pline("running", "pi fixes it", "web#549 main fails: paying with a saved card", "First in line, round 1 of 3, running 6m. One task, however often main is tested.", btn("Open", "ghost", "chev-r")) +
                  pline("attention", "Waits", "2 merges: #523 and #531", "They change files the test looks at. They go on in this order once main works.", btn("Let them go on", "")) +
                  pline("ok", "Goes on", "Everything else", "Merges of other files, and all work on tasks.") + "</ul>" + note("Nothing here needs you. You are asked only if three rounds do not fix it."), id_="p-wam-fails", sub="the same card, had the test of 14:51 failed")
    B, T_, R, Y, M = ("done", "once"), ("done", "9 of 9 passed"), ("done", "found nothing"), ("skip", "nothing to decide"), ("done", "by sam, 15:21")
    small = "".join(f'<li><div><b>{t}</b><p>{s}</p></div>{chain6([B, T_, R, Y, M, st], True, t)}</li>' for t, s, st in [
        ("main works with it", "The task is done.", ("done", "31 of 31 passed")), ("main fails", "The fix is a task of its own, so this one never opens again.", ("back", "web#549 fixes it")),
        ("Its files need no test", "Done at the merge.", ("skip", "not needed"))])
    task = wcard("On a task&#39;s page", chain6([B, T_, R, Y, M, ("now", "12 of 31 tests")]) + '<p class="tc-why"><b>Merged, and not done yet.</b> The task is done once main works with it.</p>' + f'<ul class="tcs">{small}</ul>',
                 id_="p-wam-task", sub="a sixth step, only in a project that has this")
    ask_ = wcard("The one question", top("decide", "web", "main", "Decide", prio_tag("blocking"), "4m ago") + f"""<h3 class="wq-q">main still fails after three rounds. What now?</h3>
<p>Each round ended at the same place: paying with a saved card.</p>
<div class="wq-pair">{choices("wam-end", [("Take #519 out", "pi opens a pull request, and you merge it", True), ("One more round", "With what the third one found", False), ("Let merges go on", "main stays broken until someone fixes it", False), ("Type your own", "Or ask pi something back", False)], 0)}
{why("Take #519 out", "The three rounds all point at it, and #518 passes without it.", [("pi does next", "Opens a pull request that puts the old lines back, and tests it on staging first"), ("What is left", "web#510 opens again, with what went wrong"), ("What waits", "#523 and #531, until main works")])}</div>
<div class="ny__acts">{btn("Send answer", "answer", "comment")}<span class="ny__after">Opens a preview first. Nothing goes back out of main before you merge that pull request.</span></div>""", id_="p-wam-ask", sub="only after three rounds")
    set_ = wcard("Set it up", '<h3 class="wf-h3 wam-h">Starts</h3>' + props([("When", "after a merge into main"), ("And one of these files changed", f'{code("src/**")} {code("package-lock.json")}')]) +
                 '<h3 class="wf-h3">What proves that main works</h3><div class="seg" role="group" aria-label="What proves that main works"><button type="button" aria-pressed="true">A skill</button><button type="button" aria-pressed="false">The checks on main</button></div>' +
                 props([("Skill", code("deploy-check")), ("One at a time with", code("staging-stack")), ("At most", "$2.00 a run on OpenRouter, $20.00 at list price on a plan")]) +
                 '<h3 class="wf-h3">While main fails</h3><ul class="setl">' + swrow("Hold merges of those files", "The merge gate waits. It never merges more because of this") + swrow("Let pi fix it first", "With Fix frontend issues, at most three rounds") +
                 swrow("Say it on open pull requests", "A status. Make it required on GitHub, and it stops a person&#39;s merge too") + "</ul>" + acts(btn("Preview the change", "", "eye")), id_="p-wam-set", sub="an automation, with the start After a merge")
    ways = wcard("Two ways to prove it", wt([("", False), ("A skill", False), ("The checks on main", False)], [
        ["<b>Good for</b>", "a deploy, a test stack, a device", "a project whose CI already deploys and tests main"],
        ["<b>Costs</b>", "one run for each group of merges", "nothing. No run and no model"],
        ["<b>Says it by</b>", "passed or failed for that commit, and what failed", "the result of its checks on the forge"],
        ["<b>Says nothing</b>", "not tested, never passed", "the same"]]), id_="p-wam-ways")
    rules = wcard("What waits, and what does not", wt([("What happens", False), ("What pi-dispatch does", False)], [
        ["A merge grant wants to merge", "It waits while main fails, if the files are the same"], ["You merge on GitHub", "It can&#39;t stop you. The pull request says that main fails"],
        ["More merges land during a test", "One more test after it, of the newest commit, for all of them"], ["The fix is ready", "It never waits for this rule"],
        ["Someone starts the deploy by hand", "The same lock, so never two at once"]]), id_="p-wam-rules")
    states = wcard("In every state", tile_row(
        state_tile(None, "Not set up", "No card on the project&#39;s page, and five steps on a task. Nothing changes.", ""),
        state_tile(None, "Not tested yet", "It says so until the first merge. It never says that main works.", btn("Test main now", "", "play")),
        state_tile("fix", "The run stopped for a fault", "That says nothing about main. It is tried again, and several in a row are one fault (WorkFaultCalm).", ""),
        state_tile("run", "The test waits", "staging-stack is held by another deploy. Merges go on meanwhile: only a failed test holds them.", ""),
        state_tile("fix", "It fails again after the fix", "The same task gets its next round. There is never a second one.", ""),
        state_tile("ready", "It works again", "2 merges go on, in their old order. Each is tested like any other.", ""),
        state_tile("decide", "You let merges go on", "main fails, and the page keeps saying so. Merges are held again after its next good test.", ""),
        state_tile(None, "Someone else fixed it", "The next test passes, so pi stops its own fix and closes that task.", ""),
        state_tile(None, "Two repositories", "One line for each on the project&#39;s page. A broken one holds only its own merges.", ""),
        state_tile(None, "Another forge", "GitHub and Forgejo first. The card is not offered elsewhere until their reads are measured.", ""),
        state_tile(None, "On Home", "One line while main fails, and none while it works.", ""),
        state_tile(None, "As a viewer", "main works, or main fails since when. No test names and no button.", "")), id_="p-wam-states")
    inner = head("web", f'{ptag("web")} acme/web', end=btn("New task", "primary", "plus", sm=False)) + views(["Overview", "Board", "Roadmap", "Timeline", "Knowledge", "Skills", "Settings"], "Overview", "Project views") + main + fails + task + ask_ + cols2_(set_, ways + rules) + states
    return wshell("Projects", ["Projects", "web"], inner)


CSS17 = """
.wam-h { margin-top: 0; }
.tc--6 { grid-template-columns: repeat(6, minmax(0, 1fr)); }
.tc--6.tc--sm .tc__s { padding-right: 8px; }
@media (max-width: 760px) { .tc--6, .tc--6.tc--sm { grid-template-columns: minmax(0, 1fr); } .tc--6.tc--sm .tc__s { padding-right: 0; } }
"""

README17 = {
    "WorkFault": rd("One fault, one request: several runs stop for the same cause, so pi-dispatch starts no more jobs there, asks once, and starts the tasks again after the fix.",
                    "- **One request, whatever waits.** It leads with what the stopped runs share, what the machine or the provider said, how many tasks wait and what it cost.\n"
                    "- **What changed just before** is the first clue: what was set, upgraded or edited between the last run that completed and the first that stopped.\n"
                    "- **It tries by itself**: the doctor's free checks, then one job, after 30 minutes and then every hour. Try one job now does it at once.\n"
                    "- **When it works again**, every task goes on in its old order, uses no round, and the request closes. Nobody touches a task.\n"
                    "- **Only what is broken waits**: a machine, a plan or a key, an automation, or a forge. A mixed pool draws another of its models, and another machine takes what it may.\n"
                    "- **Let jobs go on** is there for a person who knows better.\n"
                    "- **Every state**: one task fails alone, never a fault, the doctor found it, a plan is used up, nothing changed before it, a secret can't be read, two faults, being tried, it came back, a read-only console, as a viewer, switched off.",
                    ["p-wfl-ask", "p-wfl-night", "p-wfl-well", "p-wfl-tasks", "p-wfl-share", "p-wfl-set", "p-wfl-where", "p-wfl-states"],
                    "The last runs with their reason, machine, model connection, automation and forge; the held jobs; the provider's message, scrubbed and at most 500 characters; the audit rows and upgrades between the last good run and the first stopped one (#1580).",
                    "In one night 17 runs of 8 tasks stopped for one cause, and it came to a person as 7 requests. The person has one thing to do, so there is one request.\n\n"
                    "**It adds no tab.** It is a request like any other, on Needs you, of the kind Do (#1573), with an address of its own since no task owns it. The three numbers are settings of each machine: three in a row, a try after 30 minutes, then every hour.", PFLT),
    "WorkAfterMerge": rd("After a merge: does main still work, what waits while it does not, and who fixes it.",
                         "- **main on the project's page**: works or fails, since when, and each merge with its result. Merges that land together are tested together.\n"
                         "- **While it fails**, pi fixes it first, in one task. Merges of the same files wait, and everything else goes on. It needs nobody.\n"
                         "- **A sixth step on a task's line**, On main. The task is done once main works with it. Its own task never opens again: the fix is another one.\n"
                         "- **The one question** comes after three rounds: take the merge out, one more round, or let merges go on. pi opens the pull request that takes it out, and a person merges it.\n"
                         "- **Set it up** as an automation with the start After a merge. A skill proves it, or the repository's own checks on main, which cost nothing.\n"
                         "- **Every state**: not set up, not tested yet, a fault, the test waits, it fails again, it works again, merges let go on, someone else fixed it, two repositories, another forge, on Home, as a viewer.",
                         ["p-wam-main", "p-wam-fails", "p-wam-task", "p-wam-ask", "p-wam-set", "p-wam-ways", "p-wam-rules", "p-wam-states"],
                         "The merges into the default branch with the commit each was tested at, the result and what failed, the task that fixes it, and the merges the gate holds (#1581). What happened to a change later is #1308's record.",
                         "A change that passes its own checks can still break main, and the next merge lands on top of it. The first thing to do is then always the same, so a person need not be asked for it.\n\n"
                         "**It adds no page**: one card on the project's page, one step on a task, one kind of start. It is off until a person sets it up. "
                         "It never merges and never reverts by itself (`CONST-MERGE-NEVER-AUTOMATIC`). pi-dispatch can't stop a merge a person makes on the forge, and the card says so.", PAFT),
}

CARDS17 = [
    ("WorkFault", 2600, 1440, "One fault, one request: jobs that stop for the same cause, held, tried and started again", "Jobs stop on mini1", fault_page),
    ("WorkAfterMerge", 2900, 1440, "After a merge: does main still work, what waits while it fails, and who fixes it", "web, main", after_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS17:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17)
        readme(name, README17[name])
    print("work first, one fault and main after a merge, written")
