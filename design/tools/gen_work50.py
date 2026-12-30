"""The pages that were never drawn, calm (#1792), 30 Dec: Starters, one starter, three sections of Settings, the always-on automations and a
new one, Answer rules, and a project's Runs and Timeline.

Each stood behind a line of a calm page, so the design's check never met it. Starters had 595 words in sentences. Every part here has at most
25 (rule 27): what a person chooses is a tile, a tick or a switch, and why stands in the README or behind the ?."""
from gen_work49 import *

field_ = lambda l, v="", ph="", hint="": f'<label class="field"><span class="field__label">{l}</span><input class="input" type="text" value="{v}"{f" placeholder={chr(34)}{ph}{chr(34)}" if ph else ""}>{f"<small class=nd-h>{hint}</small>" if hint else ""}</label>'
pick_ = lambda l, *o: f'<label class="field"><span class="field__label">{l}</span><select class="input">{"".join(f"<option>{x}</option>" for x in o)}</select></label>'
say = lambda head_, text="": f'<p class="pg-say">{head_}</p>' + (f'<p class="kn-w">{text}</p>' if text else "")


def tick(t, w, v="", on=True):
    """A line that is a choice: its tick, what starts it and what then happens, and the most it may cost."""
    return f'<li><label class="nd-t"><input type="checkbox"{" checked" if on else ""} aria-label="{t}"><span><b>{t}</b><small>{w}</small></span><span class="nd-v">{v}</span></label></li>'


def costbar(day, cap, label):
    """A typical day, on the most it may be. Both numbers stand beside it."""
    return f'<svg class="nd-bar" height="10" width="100%" role="img" aria-label="{label}"><rect class="nd-b0" width="100%" height="10" rx="5"/><rect class="nd-b1" width="{day / cap * 100:.0f}%" height="10" rx="5"/></svg>'


# ---------------------------------------------------------------- Automations > Starters
#           icon, name, what it does, a typical day, at most a day
STARTERS = [("eye", "Dev team", "Fixes issues, and gives each pull request its first review", "$15", "$30"),
            ("box", "Maintenance", "Dependencies, CI and release notes, in one issue each", "$3", "$8"),
            ("comment", "Support answers", "Answers labelled questions, and says where it read it", "$5.50", "$10"),
            ("edit", "Marketing drafts", "Posts and a newsletter in your voice. You send them", "$0.50", "$3"),
            ("audit", "Sales follow-ups", "Call notes become drafts. You send them", "$2", "$4"),
            ("search", "Research digest", "Ten things worth reading, each morning", "$0.50", "$2"),
            ("bolt", "Light dev help", "Fixes issues, answers @pi and tidies at night", "", ""),
            ("folder", "Docs that stay true", "Corrects the docs after each day&#39;s changes", "", ""),
            ("flag", "Founder weekly", "One page each Monday: what moved, and what is stuck", "", "")]


def starters_calm():
    tile = lambda i, n, w, d, m: (f'<li><a href="#"><span class="nd-i">{ic(i)}</span><b>{n}</b><small>{w}</small>' +
                                  (f'<span class="nd-c"><b>{d}</b> a day, {m} at most</span>' if d else f'<span class="nd-c nd-c--on">{sm("done")}yours</span>') + "</a></li>")
    yours = wcard("Yours", lines_act([(sm("rerun"), "Light dev help<small>5.8.0 is out. What you changed stays yours</small>", btn("See the upgrade", "", "eye")),
                                      (mark("fix"), "Docs that stay true<small>build3 has another copy of its folder</small>", btn("What to do", "", "chev-r"))]) + '<a class="cl-more" href="#">2 more are up to date</a>', id_="p-wstc-yours", sub="4")
    all_ = wcard("Add one", f'<div class="flt">{chips_(["All 9", "Code 3", "Docs and answers 2", "Writing and reading 4"])}</div><ul class="nd-g">{"".join(tile(*s) for s in STARTERS)}</ul>', id_="p-wstc-all")
    ask = wcard("Not sure which?", '<div class="sayit"><input type="text" value="we answer support mail and fix small bugs" aria-label="What you work on">' + btn("Ask pi", "", "comment") + "</div>", id_="p-wstc-ask", sub="pi picks one, and you confirm it")
    out = wcard("From a folder or GitHub", '<div class="sayit"><input type="text" placeholder="github:acme/starters@ and the whole commit" aria-label="Where it is">' + btn("Next", "", "chev-r") + "</div>", id_="p-wstc-out", sub="only a person adds one", help_=("From a folder or GitHub", "You see every file before anything is written. A starter brings instructions and limits, never rights. For GitHub, name the whole commit, so that what you read is what runs.", "docs/starters.md"))
    # under the line
    more = wcard("What it would add", say("Add On call notes?", "Each morning it reads the night&#39;s alerts, and writes what to check first.") +
                 sets([("From", "acme/starters, at 4f21a9e", 0), ("Adds", "1 automation and 2 files", 0), ("A day at most", "$2.00", 0), ("Its digest", "sha256:884783c1fa5f", 0)]) +
                 acts(btn("Add On call notes", "primary", "plus"), btn("Every file", "", "eye"), btn("Cancel", "ghost")), id_="p-wstc-read")
    form = wcard("Where it is, and where it works", '<div class="nd-f">' + field_("Its name", "oncall", hint="as its starter.json has it") + field_("Repository", "", "acme/web", hint="leave it empty for a folder alone") + pick_("It is on", "GitHub", "GitLab", "Forgejo", "Azure DevOps") + field_("Folder on mini1", "/srv/notes", hint="a git repository with a commit") + field_("A day at most, in dollars", "2.00", hint="lower than its own, or empty") + "</div>" + acts(btn("Read it", "primary", "eye"), btn("Cancel", "ghost")), id_="p-wstc-place", sub="Next opens this, over the page")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Another copy on a machine", "What to do says it: copy the folder from mini1 to build3, then check again.", btn("What to do", "", "chev-r")),
        state_tile(None, "You edited it", "An upgrade keeps your lines and shows the new ones beside them.", ""),
        state_tile(None, "Not known", "What it wrote was not kept, so an upgrade writes that down first.", btn("See the upgrade", "", "eye")),
        state_tile("fix", "Half written", "A file could not be written. Its page has the way on, and Undo.", btn("What to do", "", "chev-r")),
        state_tile("fix", "Other files than you named", "Nothing was written. What was read has another digest than the one in your line.", ""),
        state_tile("fix", "A branch or a tag", "Name the whole commit, so that what you read is what runs.", ""),
        state_tile("fix", "It asks for too much", "A starter brings instructions and limits. It never brings rights, so this one is refused.", ""),
        state_tile(None, "None is yours yet", "Yours is not there, and Add one leads.", ""),
        state_tile(None, "No Assistant yet", "Not sure which? says so, and leads to setting it up.", btn("Set up the Assistant", "", "comment")),
        state_tile(None, "As a viewer", "Every starter and its page, without a button that adds or changes.", "")), id_="p-wstc-states")
    return calm("Automations", "Starters", "Work that is ready to add, with its limits.", yours + all_ + cols2_(ask, out), crumbs=("Automations",), below=cols2_(more, form) + states)


# ---------------------------------------------------------------- Automations > Starters > one
def starter_calm():
    parts_ = wcard("What it sets up", '<ul class="nd-l">' + tick("An issue gets pi:fix", "pi fixes it in a pull request", "$3.00") + tick("A comment says @pi", "pi answers, or makes one small change", "$1.00") +
                   tick("A pull request opens", "pi gives it a first review", "$2.00") + tick("Someone asks for changes", "pi makes them, and replies to each", "$3.00") + tick("Every night at 03:00", "pi tidies the folder, on a branch", "$0.50") +
                   tick("Every Monday at 06:00", "pi turns repeated remarks into rules", "$1.00") + tick("All day", "a page with what it did, and what waits", "$0.30 a day") + "</ul>", id_="p-wsrc-parts", sub="the most each run may cost")
    where = wcard("Where, and how much", field_("Repository", "acme/web") + pick_("It is on", "GitHub", "GitLab", "Forgejo", "Azure DevOps") + field_("A day at most, in dollars", "30.00", hint="lower is fine, higher is not") + costbar(15, 30, "About 15 of 30 dollars on a typical day") + '<p class="sp-n"><span><b>$15</b> on a typical day</span></p>' +
                  acts(btn("See what it adds", "primary", "eye", sm=False)), id_="p-wsrc-where")
    need = lambda m, n, w, b="": f'<li><div>{m}<span><b>{n}</b><small>{w}</small></span></div>{b}</li>'
    needs = wcard("What it needs", '<ul class="nd-q">' + need(OKM, "pi may work on acme/web", "its GitHub App is there") + need(OKM, "A strong and a cheap model", "you have them, on Models", btn("Change", "")) + need(sm("folder"), "A copy of acme/web on mini1", "only for the night", btn("Choose a folder", "")) + "</ul>", id_="p-wsrc-needs", sub="2 of 3 ready")
    rest = ways("p-wsrc-rest", [("audit", "All of its README", "3.6 KB"), ("skill", "Its skills and files", "9, to read before you add it"), ("eye", "The page it keeps", "dev-team-triage")])
    # under the line
    sure = wcard("See what it adds opens this", say("Add Dev team to acme/web?") + steps_([("bolt", "6 automations, and a page", "they start by themselves"), ("spend", "$30.00 a day", "at most, in a project of its own"), ("rerun", "Undo", "takes out what it added")]) +
                 acts(btn("Add Dev team", "primary", "plus"), btn("Cancel", "ghost")) + '<a class="cl-more" href="#">Every detail</a>', id_="p-wsrc-sure")
    mine = wcard("Once it is yours", say("Light dev help, since 2 Dec") + lines([(sm("issue"), "Fix issues", "9 runs in 7 days, $12.40", ""), (sm("comment"), "Answer @pi", "14 runs, $3.10", ""), (sm("clock"), "Tidy at night", "7 runs, $1.20", "")]) + acts(btn("Open its project", "", "folder"), btn("Undo", "ghost", "rerun")), id_="p-wsrc-mine", sub="this leads its page")
    new = wcard("A newer one is out", say("5.8.0 is out", "Your 2 changes stay.") + acts(btn("See the upgrade", "", "eye")), id_="p-wsrc-new", sub="under it")
    up = wcard("The upgrade, before it is done", say("Upgrade Light dev help to 5.8.0?") + '<h3 class="wf-h3">What changes</h3>' + lines([(sm("spend"), "Fix issues may cost $4.00 a run", "was $3.00", ""), (sm("plus"), "Sort CI failures, every day at 07:00", "new, $0.50 at most", ""), (sm("minus"), "Tidy at night goes", "5.8.0 has none", ""), (sm("spend"), "Answer @pi stays at $0.50", "as you set it. 5.8.0 has $1.00", "")]) +
               '<h3 class="wf-h3">Yours to choose</h3><ul class="nd-l">' + tick("Take 5.8.0&#39;s words of Answer", "you changed it, and yours stays unless you tick this", "", False) + tick("Add Review pull requests", "new, and only if you want it", "$2.00", False) + "</ul>" +
               acts(btn("Upgrade", "primary", "done"), btn("Cancel", "ghost")) + '<a class="cl-more" href="#">Every file, line by line</a>', id_="p-wsrc-up", sub="See the upgrade opens it")
    back = wcard("After an upgrade", say("Light dev help is on 5.8.0", "You can go one step back, until the next upgrade.") + acts(btn("Back to 5.7.9", "", "rerun"), btn("Undo all of it", "ghost")), id_="p-wsrc-back")
    out = wcard("One from outside", say("On call notes, at 4f21a9e") + '<div class="sayit"><input type="text" placeholder="the 40 characters of a newer commit" aria-label="Newer commit">' + btn("Read it", "", "eye") + "</div>", id_="p-wsrc-out", sub="github:acme/starters")
    files = wcard("Its skills and files opens this", lines([(sm("skill"), "Fix issues", "2.3 KB", ""), (sm("skill"), "Answer", "1.3 KB", ""), (sm("skill"), "Review", "1.3 KB", ""), (sm("skill"), "Make the changes", "1.0 KB", ""), (sm("skill"), "Tidy", "1.2 KB", ""), (sm("skill"), "Learn rules", "0.9 KB", ""), (sm("eye"), "Its page", "1.6 KB", ""), (sm("audit"), "README", "3.6 KB", ""), (sm("config"), "starter.json", "4.6 KB", "")]), id_="p-wsrc-files", sub="in starters/dev-team")
    states = wcard("In every state", tile_row(
        state_tile(None, "GitHub only", "Two parts need GitHub. On another forge they are not ticked, and say so.", ""),
        state_tile(None, "You have an @pi already", "Only one automation answers comments, so that part can&#39;t be ticked.", ""),
        state_tile("fix", "No cheap model", "Change opens Models, where you name one.", btn("Change", "")),
        state_tile(None, "Not known", "It is from before pi-dispatch kept what a starter wrote. Record it writes that list, and changes nothing else.", btn("Record it", "")),
        state_tile("fix", "Another copy on build3", "Copy starters/docs from mini1 to build3, then check it again.", btn("Check build3 again", "", "doctor")),
        state_tile("ready", "Added", "It says what starts first, and when. Its project is one press away.", btn("Open its project", "", "folder")),
        state_tile("fix", "It could not add all of it", "Nothing of it stays. It names the file it could not write.", ""),
        state_tile(None, "As a viewer", "What it does and what it costs, with no tick and no button.", "")), id_="p-wsrc-states")
    return calm("Automations", "Dev team", "For a team that reviews every change.", f'<div class="nt"><div class="nt-l">{parts_}</div><div class="nt-l">{where}</div></div>' + needs + rest, crumbs=("Automations", "Starters"),
                below=sure + cols2_(mine + new, back + out) + up + files + states)


# ---------------------------------------------------------------- Settings > Backup
def backup_calm():
    days = ["26", "27", "28", "29", "30", "1", "2", "3", "4", "5", "6", "7", "8", "9"]
    dot = lambda k: f'<i class="nd-d nd-d--{k}">{ic("done", "ic ic--sm") if k == "ok" else ic("cancel", "ic ic--sm") if k == "bad" else ""}</i>'
    row = lambda n, w, s, b, bad="": f'<li><span class="nd-n"><b>{n}</b><small{bad and " class=nd-bad"}>{w}</small></span><span class="nd-ds" role="img" aria-label="{n}: {w}">{"".join(dot({"o": "ok", "x": "bad", ".": "no"}[c]) for c in s)}</span><span class="nd-a">{b}</span></li>'
    can = wcard("What you can go back to", '<div class="nd-k"><div class="nd-days" aria-hidden="true"><span></span><span class="nd-ds">' + "".join(f"<b>{d}</b>" for d in days) + "</span><span></span></div><ul>" +
                row("mini1", "yesterday, 02:00", "......o.....o.", btn("Back up now", "", "layers")) + row("build3", "refused today: its jobs still ran", ".....o.......x", btn("Try again", "", "rerun"), "bad") + row("mini2", "keeps none", "..............", btn("Choose a folder", "", "folder")) + "</ul></div>", id_="p-wbkc-can", sub="26 Nov to 9 Dec")
    lst = wcard("Go back to one", lines_act([(sm("layers"), "Yesterday, 02:00<small>mini1 with the queue, 3.1 MiB</small>", btn("Restore", "")), (sm("layers"), "Wed 2 Dec, 02:00<small>mini1 with the queue, 2.8 MiB</small>", btn("Restore", "")), (sm("layers"), "Tue 1 Dec, 02:00<small>build3, its own files, 0.4 MiB</small>", btn("Restore", ""))]).replace(" data-ask", ""), id_="p-wbkc-list", sub="3")
    what = wcard("What a copy holds", '<ul class="nd-h2">' + "".join(f'<li><span class="nd-i">{ic(i)}</span><span><b>{t}</b><small>{w}</small></span></li>' for i, t, w in [("fleet", "Each machine", "its settings, its secrets, its history and kept files"), ("queue", "mini1 also", "the queue: what waits, and what is asked")]) + "</ul>", id_="p-wbkc-what", sub="keep it where only you can read it")
    rest = ways("p-wbkc-rest", [("folder", "Folder on mini1", "/srv/pi-dispatch/backups"), ("layers", "All copies", "3, with what each holds"), ("clock", "How the last one went", "38 seconds, 412 files")])
    # under the line
    radio = lambda n, a, b: f'<div class="op-row">{"".join(f"""<label class="op{" op--on" if k == 0 else ""}"><input type="radio" name="{n}"{" checked" if k == 0 else ""}><span><b>{t}</b><small>{w}</small></span></label>""" for k, (t, w) in enumerate((a, b)))}</div>'
    now_ = wcard("Back up now opens this", say("Back up mini1 now?") + steps_([("pause", "mini1 stops", "once its jobs are done"), ("layers", "It copies", "no job runs meanwhile"), ("play", "It starts again", "this page comes back too")]) +
                 '<h3 class="wf-h3">Jobs that run there</h3>' + radio("jobs", ("Wait for them", "10 minutes at most"), ("Cut them off", "some go on after it, others end")) + '<ul class="setl">' + swrow("The talks of unfinished work too", "it takes more room", False) + "</ul>" + acts(btn("Back up mini1", "primary", "layers"), btn("Cancel", "ghost")), id_="p-wbkc-now")
    put = wcard("Restore opens this", say("Go back to Wed 2 Dec, 02:00?", "There is no Undo. Back up now first, to keep what is there today.") + lines([(sm("bell"), "1 task starts again", "Weekly report, of Mon 7 Dec", ""), (sm("comment"), "2 questions come back", "answered since", ""), (sm("spend"), "Spend counts $6.20 less", "for this week", ""), (OKM, "The runs since then stay", "31", ""), (sm("pause"), "mini1 stops for it", "wait for its jobs, or cut them off", "")]) +
                acts(btn("Go back to it", "primary", "rerun"), btn("Back up now first", ""), btn("Cancel", "ghost")), id_="p-wbkc-put", sub="after See what comes back")
    folder = wcard("Choose a folder opens this", say("Where does mini2 keep its copies?") + do_([step_("Add this line", ("config", "On mini2, in the file .env of pi-dispatch"), cmd_("PI_BACKUP_DIR=/srv/pi-dispatch/backups", "The line"), "Back up now is here within a minute.", tick=False)], False), id_="p-wbkc-folder")
    states = wcard("In every state", tile_row(
        state_tile("run", "While it runs", "Backing up mini1, for 12 seconds. Its other buttons wait.", ""),
        state_tile("ready", "Done", "Backed up mini1 in 38 seconds. 412 files, and each was checked.", ""),
        state_tile("fix", "Its jobs still ran", "Nothing was changed. Wait for a quiet moment, or cut them off.", btn("Try again", "", "rerun")),
        state_tile("fix", "It was cut short", "mini1 is started again, and the half copy is gone.", btn("Try again", "", "rerun")),
        state_tile("fix", "Not one to trust", "Another account can change this folder, so its copies are left out.", ""),
        state_tile("fix", "From a newer release", "This copy was made by a newer pi-dispatch. Upgrade mini1 first.", btn("Open Upgrade", "")),
        state_tile("fix", "Not whole", "Its files are not what was written, so it is not put back.", ""),
        state_tile(None, "Only in a terminal", "On Windows the page has the two commands in place of the buttons.", ""),
        state_tile(None, "As a viewer", "When each machine was copied, and no button.", "")), id_="p-wbkc-states")
    return calm("Settings", "Backup", "", can + f'<div class="nt nt--even"><div class="nt-l">{lst}</div><div class="nt-l">{what}</div></div>' + rest, crumbs=("System", "Settings"), below=cols2_(now_, put + folder) + states)


# ---------------------------------------------------------------- Settings > Integrations
def tools_calm():
    tile = lambda i, n, w, k: f'<li><a href="#"><span class="nd-i">{ic(i)}</span><b>{n}</b><small>{w}</small><span class="nd-c">{k}</span></a>{btn("Add", "", "plus")}</li>'
    on = wcard("On", lines_act([(OKM, "Sentry<small>reads errors and releases, for Fix frontend issues</small>", btn("Manage", ""))]).replace(" data-ask", ""), id_="p-witc-on", sub="1")
    add = wcard("Add one", '<ul class="nd-g nd-g--2">' + tile("issue", "Linear", "Issues, projects and comments", "reads") + tile("audit", "Jira", "Work items, found and read whole", "reads, and writes if you let it") + tile("beat", "Grafana", "Dashboards, alerts and logs", "reads") + tile("shield", "SonarQube", "Issues and the quality gate of a project", "reads") + "</ul>", id_="p-witc-add")
    rest = ways("p-witc-rest", [("plug", "Another MCP server", "one of your own"), ("globe", "What jobs may reach", "24 sites"), ("key", "Which work uses which", "MCP servers")])
    # under the line
    one = wcard("Add opens this", say("Add Jira") + do_([step_("Make a key at Jira", ("globe", "id.atlassian.com, API tokens"), acts(btn("How Jira describes it", "", "globe")), "It may read, and nothing else."), step_("Put it where its jobs find it", ("key", "Secrets, for an automation"), acts(btn("Open Secrets", "", "key")), "Its name is JIRA_READ_TOKEN. This page never sees its value.")]) +
                '<ul class="setl">' + swrow("pi may write too", "it adds comments and moves work items, with a second key", False) + "</ul>" + pick_("Machines", "Every machine that runs", "mini1", "build3", "mini2") + acts(btn("See what changes", "primary", "eye"), btn("Cancel", "ghost")) + '<a class="cl-more" href="#">Every detail</a>', id_="p-witc-one")
    sure = wcard("Before Jira is added", say("Let pi use Jira?", "No automation uses it yet. You turn it on for each, on its own page.") + lines([(sm("globe"), "Every job may reach acme.atlassian.net", "on 3 machines", ""), (sm("plug"), "jira is there, to read", "", ""), (sm("rerun"), "Undo takes both away", "", "")]) +
                acts(btn("Add Jira", "primary", "plus"), btn("Cancel", "ghost")) + '<a class="cl-more" href="#">Every detail</a>', id_="p-witc-sure")
    man = wcard("Manage opens this", say("Sentry reads errors and releases") + sets([("Used by", "Fix frontend issues", 0), ("Its key", "SENTRY_READ_TOKEN", 0), ("Address", "mcp.sentry.dev", 0), ("On", "mini1 and build3", 0), ("May write", "no", 0)]) + acts(btn("Its page at Sentry", "", "globe"), btn("Remove", "ghost", "cancel")) + sets([("Let it write too", "with a second key", 0), ("Add it on another machine", "one that joined later", 0)]), id_="p-witc-man")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Added", "Turn it on where it helps. pi asks for the key once it is needed.", btn("Choose an automation", "", "bolt")),
        state_tile(None, "Its key", "This page never looks for it. A job that needs it and has none stops before it starts.", btn("Open Secrets", "", "key")),
        state_tile("fix", "It is in use", "The preview of Remove names each automation that uses it, whose jobs then stop before they start.", ""),
        state_tile(None, "A machine joined later", "It does not have it yet. Manage adds it there.", ""),
        state_tile(None, "You wrote it by hand", "It is in a file of your own, so this page shows it and changes nothing.", ""),
        state_tile(None, "As a viewer", "Which tools are on, and what each reads. No address and no key&#39;s name.", "")), id_="p-witc-states")
    return calm("Settings", "Integrations", "Tools pi can use in its work.", on + add + rest, crumbs=("System", "Settings"), below=cols2_(one, sure + man) + states)


# ---------------------------------------------------------------- Settings > Notifications
def notify_calm():
    how = wcard("How it reaches you", steps_([("bell", "Something happens", "a job fails, or pi needs you"), ("terminal", "Your script runs", "on its machine"), ("comment", "You get it", "where your script sends it")]), id_="p-wntf-how", help_=("The script", "pi-dispatch sends nothing itself. The script gets the job, what happened and the address of the page, and never the text of a question.", "docs/notifications.md"))
    mach = wcard("Does it work?", lines_act([(mark("fix"), "build3<small>its last script ended with error 7 at 15:32, so nobody may know what waits there</small>", btn("See how it ended", "", "eye")), (sm("bell"), "mini2<small>has no script, so it tells nobody</small>", btn("Choose a script", "", "terminal")),
                                             (OKM, "mini1<small>notify.sh ran last at 15:22, and ended well</small>", btn("Change", "ghost"))]), id_="p-wntf-work")
    last = wcard("The last ones", '<ul class="rn">' + "".join(f'<li><a href="#">{m}<span class="rn-t">{ptag(p) if p else ""}<b>{t}</b><small>{w}</small></span><span class="rn-c">{c}</span><span class="rn-a">{a}</span></a></li>' for m, p, t, w, c, a in
                 [(mark("fix"), "", "A fault", "Start build3&#39;s proxy: the script ended with error 7", "build3", "15:32"), (OKM, "", "A change to a protected file", "gh-2c77: the script ended well", "mini1", "15:22"), (OKM, "", "A question of an always-on automation", "ops-desk: the script ended well", "mini1", "15:19"), (OKM, "", "A question", "gh-2f6a: the script ended well", "mini1", "15:15")]) + "</ul>", id_="p-wntf-last", sub="7 days")
    start = wcard("A script to start from", acts(btn("ntfy", ""), btn("Slack", ""), btn("Pushover", "")), id_="p-wntf-start", sub="copy it, and fill in your key")
    forge = wcard("On a forge it needs no script", lines([(OKM, "pi comments when it needs you", "on the task, and when a paid run fails", "")]), id_="p-wntf-forge")
    rest = ways("p-wntf-rest", [("bell", "When it tells you", "4 of 4 on, in Settings"), ("comment", "One comment that is kept up to date", "on for 3 automations")])
    # under the line
    pick = wcard("Choose a script opens this", say("What should mini2 run?") + chips_(["A job fails", "It waits for you"], on=1) + field_("The script on mini2", "", "/srv/scripts/notify.sh") + pick_("Then", "Restart once its jobs finish", "Restart now", "Restart later, from the machine&#39;s page") + acts(btn("See what changes", "primary", "eye"), btn("Tell nobody", "ghost"), btn("Cancel", "ghost")), id_="p-wntf-pick", sub="mini1 and build3 have one")
    said_ = wcard("See how it ended opens this", say("page.sh ended with error 7", "For a fault, 5 minutes ago. What it wrote is kept nowhere: run it by hand there to see that.") + acts(btn("Open what it was about", "", "chev-r"), btn("Change the script", "")), id_="p-wntf-said")
    states = wcard("In every state", tile_row(
        state_tile(None, "Nothing set up", "Does it work? leads with one line: nobody is told. A script to start from stands right under it.", btn("Choose a script", "")),
        state_tile("fix", "It took too long", "Its line says that it was stopped, so nobody may know what waits there.", btn("Change the script", "")),
        state_tile("fix", "A machine was not read", "What build3 ran could not be read, and its line says so.", ""),
        state_tile(None, "An earlier worker", "mini2 runs an older release, which does not listen to the switches. Its line says so.", ""),
        state_tile(None, "One script for each", "Two lines: a job that fails, and something that waits for you.", ""),
        state_tile(None, "As a viewer", "That it works or not. No script and no path.", "")), id_="p-wntf-states")
    return calm("Settings", "Notifications", "", mach + f'<div class="nt nt--even"><div class="nt-l">{how}</div><div class="nt-l">{start}{forge}</div></div>' + last + rest, crumbs=("System", "Settings"), below=cols2_(pick, said_) + states)


# ---------------------------------------------------------------- Automations > Always on
def room_(m, w, used, pct):
    return f'<li><span class="nd-n"><b>{m}</b><small>{w}</small></span><svg class="nd-bar" height="10" width="100%" role="img" aria-label="{used} on {m}"><rect class="nd-b0" width="100%" height="10" rx="5"/><rect class="nd-b1" width="{pct}%" height="10" rx="5"/></svg><span class="nd-a">{used}</span></li>'


def always_calm():
    #       name, what it does, machine, today, of its day, state
    A = [("triage", "sorts new issues in api and web, for labeler", "mini2", 0.84, 3, "asks a question"), ("labeler", "puts on the labels triage asks for", "mini2", None, 0, ""), ("docs-bot", "writes the changelog", "build3", 0.21, 1, ""),
         ("inbox-desk", "sorts new support issues", "mini1", 0.22, 1, ""), ("lint-desk", "watches web&#39;s pull requests", "mini2", None, 0, "on ChatGPT Pro"), ("ops-desk", "keeps the page of today&#39;s runs", "mini1", 0.40, 2, "stopped at 15:18"), ("release-desk", "drafts the release notes", "mini1", 0.12, 1, "paused by ops at 14:02")]
    def row(n, w, h, d, cap, s):
        off = n in ("ops-desk", "release-desk")
        money = f'<b>${d:.2f}</b> of ${cap:.2f}{costbar(d, cap, f"{d:.2f} of {cap:.2f} dollars")}' if cap else (s if s.startswith("on ") else "no model")
        said = f'<em class="nd-s{" nd-s--you" if s.startswith("asks") else " nd-s--bad" if s.startswith("stopped") else ""}">{s}</em>' if s and not s.startswith("on ") else '<em class="nd-s"></em>'
        return f'<li>{switch(n, not off)}<a href="#"><span class="nd-n"><b>{n}</b><small>{w}</small></span>{said}<span class="nd-m">{h}</span><span class="nd-p">{money}</span></a></li>'
    look = wcard("Needs a look", lines_act([(mark("ask"), "triage asks a question<small>on its page, and on Home</small>", btn("Answer", "", "comment")), (mark("fix"), "ops-desk stopped at 15:18<small>5 failures in 10 minutes. It starts again when you resume it</small>", btn("Resume", "", "play"))]), id_="p-waoc-look")
    lst = wcard("All of them", f'<div class="flt">{chips_(["All 7", "Running 5", "Not running 2"])}</div><ul class="nd-w">' + "".join(row(*a) for a in A) + "</ul>", id_="p-waoc-all", end='<span class="rn-p"><b>$1.79</b> today, of $8.00</span>')
    room = wcard("What they hold", '<ul class="nd-r">' + room_("mini2", "triage, labeler, lint-desk", "2 of 32 GiB", 6) + room_("mini1", "inbox-desk, ops-desk, release-desk", "3 of 32 GiB", 9) + room_("build3", "docs-bot", "1 of 64 GiB", 2) + "</ul>", id_="p-waoc-room", sub="beside the jobs")
    rest = ways("p-waoc-rest", [("box", "Starters with one", "8 of 9 keep a page"), ("chain", "Which work together", "triage and labeler"), ("comment", "The Assistant", "its line is in Settings")])
    # under the line
    res = wcard("Resume opens this", say("Start ops-desk again?", "It may spend up to $2.00 a day, and $0.40 of today is gone.") + acts(btn("Resume", "primary", "play"), btn("What it wrote before it stopped", "", "audit"), btn("Cancel", "ghost")), id_="p-waoc-resume")
    pair = wcard("Which work together opens this", steps_([("eye", "triage", "decides which label"), ("chain", "A folder each", "what one writes, the other reads"), ("tag", "labeler", "puts it on the issue")]), id_="p-waoc-pair", sub="when one is off, the other waits")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Refused", "labeler can&#39;t start: its image misses what its entry asks for.", btn("Open labeler", "")),
        state_tile("fix", "It reaches more than it may", "Its own list of sites is not in force. It reaches what jobs reach, until the next check.", btn("Open labeler", "")),
        state_tile(None, "Its day is spent", "triage used its $3.00. It runs on without a model until 00:00 UTC.", ""),
        state_tile("fix", "Two machines, one name", "Give each its own name, or both start the same one.", btn("Open Fleet", "")),
        state_tile(None, "No word in a day", "build3 is silent, so docs-bot says when it was last seen.", btn("Open build3", "")),
        state_tile("fix", "Not known", "The queue did not answer. The page tries again by itself.", ""),
        state_tile(None, "None yet", "One line says what they are for, with New always-on automation and the starters that keep a page.", btn("New always-on automation", "primary", "plus")),
        state_tile(None, "As a viewer", "Each by its name, and whether it runs. No switch and no question.", "")), id_="p-waoc-states")
    return calm("Automations", "Always on", "", look + lst + room + rest, crumbs=("Automations",), end=btn("New always-on automation", "", "plus", sm=False), below=cols2_(res, pair) + states)


# ---------------------------------------------------------------- Automations > Always on > New
def always_new():
    opt = lambda i, t, w, m: f'<li><a href="#"><span class="nd-i">{ic(i)}</span><b>{t}</b><small>{w}</small><span class="nd-c">{m} a day at most</span></a></li>'
    have = wcard("Take one that is ready", '<ul class="nd-g nd-g--4">' + opt("eye", "A triage board", "what pi did today, and what waits", "$0.30") + opt("folder", "A docs steward", "which docs are behind", "$0.20") + opt("edit", "An editor", "the drafts that wait for you", "$0.10") + opt("flag", "A desk for leads", "who to write to today", "$0.20") + "</ul>", id_="p-waon-ready", sub="each comes with its starter", end='<a class="link" href="#">All starters</a>')
    say_ = wcard("Or make your own", '<label class="field"><span class="field__label">What should it do all day?</span><textarea class="input" rows="3">Watch new releases of our dependencies, and keep a page of what each one changes for us.</textarea></label><div class="nd-f">' + field_("Its name", "release-notes", hint="small letters, numbers and -") + field_("A day at most, in dollars", "2.00") + field_("Its model", "openrouter/deepseek-v3.2", hint="its provider first") + field_("What it runs", "/release-notes", hint="a command in its image") + "</div>" +
                 '<ul class="setl">' + swrow("It keeps a page, and may ask you", "you find both under its name") + "</ul>" + acts(btn("See what it starts", "primary", "eye", sm=False)), id_="p-waon-own")
    fill = wcard("Filled in for you", sets([("Machine", "mini1", 0), ("Image", "the one of this release", 0), ("Folder", "a new one, only for it", 0), ("May reach", "where its model is", 0), ("Memory and CPUs", "1 GiB and 0.5", 0)]), id_="p-waon-fill", end=btn("Change", "ghost"))
    # under the line
    sure = wcard("See what it starts opens this", say("Start release-notes?") + steps_([("play", "It starts now", "on mini1, and runs all day"), ("spend", "$2.00 a day", "at most"), ("globe", "It reaches", "openrouter.ai, and no repository")]) + acts(btn("Start release-notes", "primary", "play"), btn("Cancel", "ghost")) + note("Undo stops and removes it. Its folder stays.") + '<a class="cl-more" href="#">Every detail</a>', id_="p-waon-sure")
    chg = wcard("Change what is filled in", '<div class="nd-f">' + pick_("Machine", "mini1", "mini2", "build3") + pick_("Runs in", "Docker", "Podman") + field_("Image", "", "the one of this release", hint="by its digest") + field_("Folder", "", "a new one") + field_("May reach", "", "openrouter.ai", hint="a comma between two sites") + field_("Memory", "1 GiB") + field_("CPUs", "0.5") + "</div>" + acts(btn("Done", "primary")), id_="p-waon-change", sub="one left empty stays as it is")
    states = wcard("In every state", tile_row(
        state_tile("fix", "This name is taken", "It says so under the name, before anything is sent.", ""),
        state_tile("fix", "No key for this model", "mini1 has no key for OpenRouter. Choose another model, or add the key.", btn("Open Connections", "", "plug")),
        state_tile("fix", "No room on mini1", "1 GiB is more than what is free beside its jobs. mini2 has room.", btn("Put it on mini2", "")),
        state_tile("fix", "It did not start", "It is there, and stopped. Its page says why.", btn("Open release-notes", "")),
        state_tile("ready", "It runs", "Its own page opens, with its first words.", ""),
        state_tile(None, "On a read-only console", "What each one does, with no form.", "")), id_="p-waon-states")
    return calm("Automations", "New always-on automation", "It runs all day beside the jobs, with a day&#39;s money of its own.", have + f'<div class="nt"><div class="nt-l">{say_}</div><div class="nt-l">{fill}</div></div>', crumbs=("Automations", "Always on"), below=sure + chg + states)


# ---------------------------------------------------------------- Tasks > Answer rules
def rules_calm():
    way_ = lambda t, w, k: f'<label class="op opk{" opk--on" if k == "on" else ""}{" nd-off" if k == "lock" else ""}"><span class="opk-i">{ic({"on": "edit", "": "tag", "lock": "shield"}[k])}</span><span><b>{t}</b><small>{w}</small></span><input type="radio" name="may"{" checked" if k == "on" else ""}{" disabled" if k == "lock" else ""} aria-label="{t}"></label>'
    may = wcard("When pi asks something you decided before", '<ul class="ops opks">' + "".join(f"<li>{way_(*w)}</li>" for w in [("Only sort them", "You answer all of them yourself.", ""), ("Draft, and I send", "pi writes the answer. You read it and send it.", "on"), ("Send without me", "Not possible: a person sends each answer.", "lock")]) + "</ul>", id_="p-warc-may", sub="in web and api")
    did = wcard("In 30 days", became([("ok", 14, "sent as drafted"), ("run", 3, "you edited"), ("no", 1, "dropped"), ("no", 6, "left to you")], 24, "What became of 24 questions"), id_="p-warc-did", end='<span class="rn-p"><b>$0.09</b> paid</span>')
    what = wcard("What it may draft", '<ul class="setl">' + swrow("How we do things here", "conventions of the project") + swrow("How something works", "from the code and the docs") + swrow("What is decided already", "from your answers and the roadmap") + "</ul>" + '<h3 class="wf-h3">Never</h3>' + f'<div class="nd-x">{"".join(f"<span>{x}</span>" for x in ["the product", "security", "money", "how big a task is", "approvals"])}</div>', id_="p-warc-what")
    own = wcard("Your standing answers", lines_act([(sm("comment"), "Test command<small>Run npm test for the complete suite.</small>", btn("Edit", "ghost")), (sm("comment"), "Names of branches<small>type/short-slug, and never a person&#39;s name.</small>", btn("Edit", "ghost")), (sm("comment"), "Dates in the API<small>ISO 8601, always in UTC.</small>", btn("Edit", "ghost"))]).replace(" data-ask", ""), id_="p-warc-own", sub="a draft names the one it used", end=btn("Add one", "", "plus"))
    rest = ways("p-warc-rest", [("done", "Sent from a draft", "2 today"), ("pie", "How sure, and what it may cost", "80%, and $0.05 a draft"), ("skill", "The models it uses", "Light, to read only"), ("config", "This rule, as its file has it", "to change or delete"), ("layers", "Another rule", "for other projects"), ("comment", "What pi knows", "in web, and what it rests on")])
    # under the line
    add = wcard("Add one opens this", field_("What it is about", "", "Test command") + '<label class="field"><span class="field__label">Your answer</span><textarea class="input" rows="3" placeholder="Run npm test for the complete suite."></textarea></label>' + pick_("For", "acme/web", "acme/api") + acts(btn("See it first", "primary", "eye"), btn("Cancel", "ghost")), id_="p-warc-add")
    sent = wcard("Sent from a draft opens this", '<ul class="rn">' + "".join(f'<li><a href="#">{OKM}<span class="rn-t">{ptag(p)}<b>{t}</b><small>{w}</small></span><span class="rn-c">{c}</span><span class="rn-a">{a}</span></a></li>' for p, t, w, c, a in [("api", "How something works", "from Dates in the API", "ops, as drafted", "1h ago"), ("web", "How we do things here", "from Test command", "sam, edited", "4h ago")]) + "</ul>", id_="p-warc-sent")
    none = wcard("Without a rule", say("pi drafts nothing yet", "It can write the answer to what you decided before. You still send it.") + acts(btn("Let it draft", "primary", "edit"), btn("Write the rule yourself", "", "config")), id_="p-warc-none", sub="this leads the page")
    new = wcard("Another rule opens this", '<div class="nd-f">' + field_("How sure it has to be", "80", hint="in percent, over 50; under it, it writes nothing") + field_("At most a draft, in dollars", "0.05") + field_("What writes it", "", "a model") + field_("What sorts it", "", "a decision model") + field_("The skill it follows", "", "draft-answer", hint="in .pi/skills of the repository") + field_("For these projects", "web, api", hint="a comma between two") + "</div>" + acts(btn("See it first", "primary", "eye"), btn("Cancel", "ghost")), id_="p-warc-new")
    sure = wcard("Before it drafts", say("Let pi draft answers?") + steps_([("comment", "pi asks", "and the task waits"), ("edit", "A draft", "$0.05 at most"), ("done", "You send it", "or write your own")]) + acts(btn("Let it draft", "primary", "done"), btn("Cancel", "ghost")), id_="p-warc-sure")
    states = wcard("In every state", tile_row(
        state_tile(None, "Only sorted", "Each question says which kind it is. In 30 days stands what it would have drafted.", ""),
        state_tile(None, "It was not sure", "Under 80% it writes nothing, and the question says so.", ""),
        state_tile("fix", "Some results can&#39;t be read", "The numbers leave them out, and the page says how many.", ""),
        state_tile("fix", "The page could not be read", "Whether a draft is ready is not known. Your own answer always works.", btn("Read it again", "", "rerun")),
        state_tile("fix", "An answer nothing reads", "It holds a character nobody sees. Its line says which one, and where to take it out.", ""),
        state_tile(None, "On a read-only console", "What pi may do, and your answers, with no switch.", "")), id_="p-warc-states")
    return calm("Tasks", "Answer rules", "What pi may write for you, when it asks.", may + did + cols2_(what, own) + rest, crumbs=("Tasks",), below=cols2_(none, add) + new + sure + sent + states)


# ---------------------------------------------------------------- Projects > one > Runs
def pruns_calm():
    day = wcard("The last 24 hours", became([("ok", 8, "completed"), ("you", 1, "asks you"), ("bad", 1, "failed")], 10, "What became of 10 runs of api"), id_="p-wprn-day", end='<span class="rn-p"><b>$3.12</b> paid</span>')
    rows = [(mark("ask"), "", "Export limit", "asks per key or per account", "12m, $0.41", "26m ago"), (mark("fix"), "", "Export of an empty range", "failed: its plan ran out of quota", "6m, $0.31", "2h ago"), (OKM, "", "Cursor pagination, part one", "completed, without its skill", "22m, $0.54", "3h ago"),
            (OKM, "", "Export filters", "completed, and in review", "31m, Claude Max", "4h ago"), (OKM, "", "Clear error for expired keys", "round 1, and its tests pass", "18m, $0.62", "5h ago"), (OKM, "", "Bump the SDK pin", "completed, no change was needed", "9m, $0.22", "yesterday")]
    lst = wcard("Every run", f'<div class="flt rn-f">{chips_(["All 10", "Asks you 1", "Failed 1"])}</div>' + runs_(rows) + '<a class="cl-more" href="#">4 more</a>', id_="p-wprn-list", sub="newest first", end='<a class="link" href="#">Filter them in Runs</a>')
    who = wcard("What started them", bars([("Fix api issues", 1, "6", "", ""), ("Answer @pi in comments", .5, "3", "", ""), ("api roadmap", .167, "1", "", "")], label="Runs of each automation"), id_="p-wprn-who", sub="last 24 hours", help_=("What started them", "A forge&#39;s events come from any repository of the project that sends them. A schedule counts here when its folder is one of them.", "docs/console.md"))
    load = wcard("What they load", say_l([("info", "Not the same on each machine", "build3 also loads git-guard, from its overlay")]) + sets([("pi", "pi 1.12.0 in pi-job:5.9.0", 0), ("Extensions", "pi-lint and pi-test-runner", 0), ("Skills", "fix in 15, review in 6", 0)]), id_="p-wprn-load", sub="24 runs in 7 days", end='<a class="link" href="#">All of it</a>')
    rest = ways("p-wprn-rest", [("clock", "In line", "1 waits"), ("pr", "Outcomes", "9 merged in 7 days"), ("comment", "What its runs keep asking", "1 question, asked 3 times"), ("spend", "What it spends", "$11.20 this week"), ("audit", "Every run, as a table", "older ones too")])
    states = wcard("In every state", tile_row(
        state_tile("run", "Runs at work", "They stand on top, each with its step and how long.", ""),
        state_tile(None, "No run in 24 hours", "It says so, and the list shows the last ones.", ""),
        state_tile("fix", "Refused before it started", "Nothing was spent, and its line names what was missing.", ""),
        state_tile("fix", "A machine was not read", "Its runs are missing, and the list says whose.", ""),
        state_tile(None, "As a viewer", "Every run with its number, and no title.", "")), id_="p-wprn-states")
    return calm("api", "api", "", day + lst + cols2_(who, load) + rest, crumbs=("Projects", "api"), here="Runs", search="Search runs of api", tabs=views(PROJECT_TABS, "Runs", "Project views"),
                below=below("WorkProjectSettingsCalm", "p-wps-", [("loads", "loads", "All of it opens this"), ("loads-incomplete", "part"), ("loads-same", "same"), ("loads-none", "none")], "p-wprn-") + states)


# ---------------------------------------------------------------- Projects > one > Timeline
def ptime_calm():
    pc = lambda d: (d - T0) / (T1 - T0) * 100
    P = [("Export limit", 0, 1, 12, "you", "needs you", "exports"), ("Clear error for expired keys", 7.5, 1, 10.6, "work", "", "exports"), ("Export filters", 4, 1, 11, "work", "in review", "exports"), ("Rate limit docs page", 12, 0, 17, "hold", "after Export limit", "exports"),
         ("Retry exports on HTTP 429", 13, 0, 19, "plan", "", "exports"), ("Cursor pagination", 18, 0, 24, "plan", "", ""), ("Refund events in exports", 24, 0, 31, "plan", "", "")]
    def row(t, a, now, b, k, w, g):
        late = pc(b) > 60
        x = lambda c, s: f'<text class="tl9-t{c}" x="{pc(a if late else b):.2f}%" dx="{-9 if late else 9}" y="17"{" text-anchor=end" if late else ""}>{s}</text>'
        done = f'<rect class="tl9-b tl9-b--{k}{" tl9-b--g" if g else ""}" x="{pc(a):.2f}%" y="5" width="{pc(NOW9) - pc(a):.2f}%" height="16" rx="5"/>' if now else ""
        return (f'<li><a href="#"><span>{t}</span><svg height="26" width="100%" role="img" aria-label="{t}: {w or ("at work" if now else "planned")}">{done}<rect class="tl9-b tl9-b--to tl9-b--{k}t{" tl9-b--g" if g else ""}" x="{pc(NOW9 if now else a):.2f}%" y="5" width="{pc(b) - pc(NOW9 if now else a):.2f}%" height="16" rx="5"/>'
                f'{x(" tl9-w" + (" tl9-t--you" if k == "you" else ""), w) if w else ""}</svg></a></li>')
    goal = lambda n, d, w: f'<li class="tl9-goal"><a href="#"><span>{n}</span><svg height="26" width="100%" role="img" aria-label="{n}: {w}"><svg x="{pc(d):.2f}%" overflow="visible"><path d="M0 5l8 8-8 8-8-8z"/></svg><text class="tl9-t" x="{pc(d):.2f}%" dx="-14" y="17" text-anchor="end">{w}</text></svg></a></li>'
    grid = "".join(f'<line x1="{i * 12.5}%" x2="{i * 12.5}%" y1="0" y2="100%"/>' for i in range(8)) + f'<line class="tl9-now" x1="{pc(NOW9):.2f}%" x2="{pc(NOW9):.2f}%" y1="0" y2="100%"/>'
    chart = (f'<div class="tl9"><svg class="tl9-x" height="18" aria-hidden="true">{"".join(f"""<text x="{i * 12.5}%" y="13">{w}</text>""" for i, w in enumerate(WEEKS9))}</svg><div class="tl9-in"><svg class="tl9-grid" aria-hidden="true">{grid}</svg><section class="tl9-p"><h3>Goals</h3><ul>{goal("Exports are stable", 39, "8 Jan, 2 days of slack")}{goal("Billing launch", 46, "15 Jan, 7 days of slack")}</ul></section>'
             f'<section class="tl9-p"><h3>Tasks</h3><ul>{"".join(row(*r) for r in P)}</ul></section></div></div><p class="sl-k"><span><i class="tl9-k tl9-k--you"></i>needs you</span><span><i class="tl9-k tl9-k--work"></i>at work</span><span><i class="tl9-k tl9-k--hold"></i>waits for another</span><span><i class="tl9-k tl9-k--plan"></i>planned</span><span><i class="tl9-k tl9-k--goal"></i>on the way to a goal</span></p>')
    ch = wcard("What is done when", chart, id_="p-wptc-chart", help_=("How a day is worked out", "pi gives each task its days once it planned it. A task without days gets 3, in the order of the roadmap, 2 at a time. None of it is a promise.", "docs/roadmaps.md#the-timeline"), end=seg_(["2 weeks", "To the last goal"], 1, "How far"))
    ans = wcard("Your answer moves this", lines_act([(mark("ask"), "Export limit: per API key or per account?<small>Rate limit docs page waits for it, and a day of waiting is a day less slack</small>", btn("Answer", "", "comment"))]), id_="p-wptc-you")
    rest = ways("p-wptc-rest", [("chain", "What waits on what", "1 task waits for another"), ("audit", "The same, as a table", "7 tasks"), ("done", "Done in 14 days", "Bump the SDK pin, 4 more"), ("folder", "One repository", "api, api-docs"), ("layers", "Every project", "the Timeline of Projects"), ("flag", "What opens first", "now it opens on the lanes")])
    # under the line
    tab = wcard("The same, as a table opens this", '<div class="scroll"><table class="nd-tb"><thead><tr><th>Task</th><th>Lane</th><th>From</th><th>Until</th><th>Waits for</th></tr></thead><tbody>' + "".join(f"<tr><th>{a}</th><td>{b}</td><td>{c}</td><td>{d}</td><td>{e}</td></tr>" for a, b, c, d, e in [
        ("Export limit", "Now", "30 Nov", "12 Dec", "you"), ("Clear error for expired keys", "Now", "7 Dec", "10 Dec", ""), ("Export filters", "Now", "4 Dec", "11 Dec", "its review"), ("Rate limit docs page", "Next", "12 Dec", "17 Dec", "Export limit"), ("Retry exports on HTTP 429", "Next", "13 Dec", "19 Dec", ""), ("Cursor pagination", "Next", "18 Dec", "24 Dec, estimated", ""), ("Refund events in exports", "Later", "24 Dec", "31 Dec, estimated", "")]) + "</tbody></table></div>", id_="p-wptc-table")
    link = wcard("What waits on what opens this", steps_([("you", "Export limit", "needs you"), ("to", "Rate limit docs page", "5 days"), ("flag", "Exports are stable", "8 Jan")]) + '<a class="cl-more" href="#">How the bars are drawn</a>', id_="p-wrm-timeline", sub="every task and every arrow, with the old legend")
    move = wcard("A task that you move there", say("Rate limit docs page is first in Next") + acts(btn("Undo", "ghost", "rerun")), id_="p-wptc-move", sub="drag its name up or down its lane")
    states = wcard("In every state", tile_row(
        state_tile(None, "No days yet", "Every bar is an estimate, and the ? says how it was worked out.", ""),
        state_tile("fix", "A goal is late", "Its diamond is red, and says by how many days.", ""),
        state_tile(None, "It can&#39;t start", "Blocked by the forge: its bar starts after what blocks it.", ""),
        state_tile(None, "Pinned by you", "The table and the drawing say so, and pi does not move it.", ""),
        state_tile("fix", "Not all of it was read", "api-docs was not read whole, so what blocks a task may be missing.", ""),
        state_tile(None, "No roadmap yet", "One line, and Keep a roadmap here.", btn("Keep a roadmap here", "", "flag")),
        state_tile(None, "As a viewer", "The same bars, each task by its number.", "")), id_="p-wptc-states")
    return calm("api", "api", "", ch + ans + rest, crumbs=("Projects", "api"), here="Timeline", tabs=views(PROJECT_TABS, "Timeline", "Project views"), below=cols2_(link, move) + tab + states)


CSS50 = """
.nd-g, .nd-l, .nd-k ul, .nd-w, .nd-r, .nd-h2 { margin: 0; padding: 0; list-style: none; } .nd-g { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin-top: 16px; } .nd-g--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .nd-g--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.nd-g li { position: relative; display: grid; border-radius: 18px; background: var(--surface-2); } .nd-g li > a:first-child { display: grid; grid-template-columns: 34px minmax(0, 1fr); grid-template-rows: auto auto 1fr; gap: 1px 12px; padding: 16px 18px; color: var(--ink); font-size: 15px; line-height: 21px; text-decoration: none; } .nd-g b { font-weight: 650; } .nd-g small { grid-column: 2; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.nd-i { display: inline-grid; place-items: center; grid-row: 1 / 3; width: 34px; height: 34px; border-radius: 11px; background: var(--surface); color: var(--ink); } .nd-i .ic { width: 17px; height: 17px; } .nd-c { grid-column: 2; align-self: end; margin-top: 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .nd-c b { color: var(--ink); font-size: 15px; } .nd-c--on { display: inline-flex; align-items: center; gap: 6px; color: var(--ok-ink); font-weight: 600; } .nd-g li > .btn { position: absolute; right: 14px; bottom: 13px; background: var(--surface); } .nd-g--2 .nd-c { padding-right: 90px; }
.nd-bar { display: block; margin: 10px 0 8px; } .nd-b0 { fill: var(--surface-3); } .nd-b1 { fill: var(--running); }
.nd-l { margin-top: 4px; } .nd-l li + li { border-top: 1px solid var(--line); } .nd-t { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 11px 0; font-size: 15px; line-height: 21px; cursor: pointer; } .nd-t input { width: 18px; height: 18px; margin: 0; accent-color: var(--ink); } .nd-t b { font-weight: 600; } .nd-t small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .nd-v { color: var(--ink-muted); font-size: 14px; font-variant-numeric: tabular-nums; }
.nd-f { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px 18px; margin: 14px 0; } .nd-f .field.field { align-content: start; margin: 0; } .nd-f select.input { height: 42px; margin: 0; } .nd-h { color: var(--ink-muted); font-size: 13px; line-height: 18px; } textarea.input { height: auto; padding: 10px 13px; line-height: 21px; }
.nd-k li, .nd-days { display: grid; grid-template-columns: 210px minmax(0, 1fr) 160px; gap: 20px; align-items: center; } .nd-k li { padding: 12px 0; border-top: 1px solid var(--line); } .nd-days { padding-bottom: 6px; } .nd-n b { display: block; font-size: 15px; line-height: 21px; font-weight: 600; } .nd-n small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .nd-n .nd-bad { color: var(--failed-ink); } .nd-a { text-align: right; color: var(--ink-muted); font-size: 14px; }
.nd-ds { display: grid; grid-template-columns: repeat(14, minmax(0, 1fr)); justify-items: center; align-items: center; } .nd-ds b { color: var(--ink-muted); font-size: 12.5px; font-weight: 450; font-variant-numeric: tabular-nums; } .nd-d { display: grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; } .nd-d--ok { background: var(--ok); color: var(--surface); } .nd-d--bad { background: var(--failed-tint); color: var(--failed-ink); } .nd-d--no { width: 5px; height: 5px; background: var(--line-strong); } .nd-d .ic { width: 12px; height: 12px; }
.nd-h2 li { display: grid; grid-template-columns: 34px minmax(0, 1fr); gap: 12px; padding: 8px 0; font-size: 15px; line-height: 21px; } .nd-h2 .nd-i { background: var(--surface-2); } .nd-h2 b { font-weight: 600; } .nd-h2 small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.nd-w { margin-top: 10px; } .nd-w li { display: grid; grid-template-columns: 40px minmax(0, 1fr); gap: 18px; align-items: center; } .nd-w li + li { border-top: 1px solid var(--line); } .nd-w a { display: grid; grid-template-columns: minmax(0, 1fr) auto 64px 150px; gap: 18px; align-items: center; min-height: 58px; padding: 8px 0; color: var(--ink); text-decoration: none; } .nd-m { color: var(--ink-muted); font-size: 14px; } .nd-p { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; font-variant-numeric: tabular-nums; } .nd-p b { color: var(--ink); font-size: 14.5px; } .nd-p .nd-bar { height: 6px; margin: 5px 0 0; } .nd-p .nd-bar rect { height: 6px; rx: 3px; }
.nd-q { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; margin: 12px 0 0; padding: 0; list-style: none; } .nd-q li { display: flex; flex-direction: column; align-items: flex-start; gap: 12px; padding: 16px 18px; border-radius: 18px; background: var(--surface-2); } .nd-q div { display: flex; gap: 12px; font-size: 15px; line-height: 21px; } .nd-q div > .ic { flex: none; margin-top: 3px; } .nd-q b { font-weight: 600; } .nd-q small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .nd-q .btn { margin-left: 36px; background: var(--surface); } .nd-s { color: var(--ink-muted); font-size: 13.5px; font-style: normal; } .nd-s--you { color: var(--ink); font-weight: 600; } .nd-s--bad { color: var(--failed-ink); font-weight: 600; }
.nd-r li { display: grid; grid-template-columns: 260px minmax(0, 1fr) 110px; gap: 20px; align-items: center; padding: 9px 0; } .nd-r li + li { border-top: 1px solid var(--line); }
#p-wbkc-now .op--on { border-color: var(--ink); background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--ink); }
.nd-tb { width: 100%; border-collapse: collapse; font-size: 14.5px; line-height: 20px; } .nd-tb th { font-weight: 600; text-align: left; } .nd-tb thead th { padding: 0 16px 8px 0; color: var(--ink-muted); font-size: 13px; font-weight: 450; } .nd-tb tbody th, .nd-tb td { padding: 11px 16px 11px 0; border-top: 1px solid var(--line); }
.nd-x { display: flex; flex-wrap: wrap; gap: 8px; } .nd-x span { padding: 5px 12px; border-radius: 999px; background: var(--surface-2); color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .nd-off { opacity: .6; }
@media (max-width: 988px) { .nd-g, .nd-g--4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) { .nd-g, .nd-g--2, .nd-g--4, .nd-f, .nd-q { grid-template-columns: minmax(0, 1fr); } .nd-g { gap: 10px; } .nd-g li > a:first-child { padding: 13px 15px; } .nd-c { margin-top: 5px; } .nd-days { display: none; } .nd-k li { grid-template-columns: minmax(0, 1fr) auto; gap: 10px 14px; } .nd-k .nd-ds { grid-column: 1 / -1; grid-row: 2; } .nd-d:not(.nd-d--no) { width: 18px; height: 18px; }
  .nd-w li { gap: 12px; } .nd-w a { grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; } .nd-w .nd-n { grid-area: 1 / 1; } .nd-w .nd-m { grid-area: 1 / 2; text-align: right; } .nd-w .nd-p { grid-area: 2 / 2; text-align: right; } .nd-w .nd-s { grid-area: 2 / 1; } .nd-w .nd-bar { display: none; } .nd-r li { grid-template-columns: minmax(0, 1fr) auto; } .nd-r .nd-bar { grid-column: 1 / -1; grid-row: 2; margin: 0; } }
"""
PLW = "**Built (#1792).** "
CARDS50 = [("WorkStartersCalm", 4200, 1440, "Automations > Starters, calm: work that is ready to add, what it costs a day, and which of yours has a newer one", "Starters, calm", starters_calm),
           ("WorkStarterCalm", 6200, 1440, "One starter, calm: its parts are what you tick, with what each may cost and what it needs", "A starter, calm", starter_calm),
           ("WorkBackupCalm", 4200, 1440, "Settings > Backup, calm: which days you can go back to, for each machine", "Backup, calm", backup_calm),
           ("WorkIntegrationsCalm", 4200, 1440, "Settings > Integrations, calm: the tools pi can use, and what each reads", "Integrations, calm", tools_calm),
           ("WorkNotificationsCalm", 3600, 1440, "Settings > Notifications, calm: does a message reach me?", "Notifications, calm", notify_calm),
           ("WorkAlwaysOnCalm", 3600, 1440, "Automations > Always on, calm: which run, what each spends today, and what needs you", "Always on, calm", always_calm),
           ("WorkAlwaysOnNewCalm", 3600, 1440, "New always-on automation, calm: one that is ready, or one sentence and its day's money", "New always-on automation, calm", always_new),
           ("WorkAnswerRulesCalm", 4600, 1440, "Tasks > Answer rules, calm: what pi may write for you, and how often it was right", "Answer rules, calm", rules_calm),
           ("WorkProjectRunsCalm", 4600, 1440, "A project's Runs, calm: what became of them, what started them and what they load", "A project's Runs, calm", pruns_calm),
           ("WorkProjectTimelineCalm", 4200, 1440, "A project's Timeline, calm: which task is done when, and what waits for what", "A project's Timeline, calm", ptime_calm)]
G50 = lambda n, q, how, today, why: rd(q, how + END9, panels_of(n), today, why + "\n\n" + BOUND, PLW + "Every address of the page from before still opens what took its place.")
README50 = lambda: {n: G50(n, *r) for n, r in {
    "WorkStartersCalm": ("Starters, calm: which work can I add, and is mine up to date?",
        "- **Yours** leads with what can be done: a newer one, or a copy that differs on a machine. What is up to date is one line.\n- **Add one** is nine tiles: what it does in a few words, what a typical day costs, and the most a day. Its page opens with a press. Those that are yours come last.\n- **From a folder or GitHub** has two steps: where it is, then where it works. Then it shows what it would add.\n- **Not sure which?** hands a sentence to the Assistant, which proposes one of those that come with pi-dispatch.\n- **Undo** stands on the page of each starter, beside what it added.\n- **A mark** is there only for what is not fine: older on one machine, edited by you, not known, half written. When several are true the first of these stands on the line.",
        "The starters of this release and those applied with their ledger (`starters-view.mjs`), what each machine's doctor read of them, and the Assistant's proposal (#1324).",
        "The page had 595 words in sentences: a table of five states with what each means, what a digest is and which sources are refused stood open under the list, for everyone, each day. They stand now in the state they are about."),
    "WorkStarterCalm": ("A starter, calm: what will it do, what may it cost, and what does it need from me?",
        "- **What it sets up** is the choice itself: each part with what starts it, what pi then does and the most a run may cost. It took the place of a table with the same parts and a list of ticks under it. All are ticked but those that can't work here, and those say why.\n- **Where, and how much**: the repository, and the day's limit, with a typical day drawn on it. The limit can be lowered and not raised.\n- **What it needs** says what is there already, and has a button for what is not.\n- **See what it adds** opens the preview. Undo is in it.\n- **Once it is yours** the page leads with what its parts did in 7 days, and with the newer one where there is one.\n- **An upgrade** says what changes in words, and asks only about what you changed. What stays as you made it is not ticked. The files stand behind Every file.\n- **Back** is one step, until the next upgrade.\n- **Record it** writes the list of its files for one from before pi-dispatch kept that.",
        "The starter's manifest and files, what its needs come to here (`starter-view.mjs`), the planner of an apply, an upgrade, a roll back and an undo, and its ledger (#1324). New here: what each part did in 7 days.",
        "What it does stood three times on the page: in its description, in its README and in the table of its parts. A person decides on the parts, so those lead."),
    "WorkBackupCalm": ("Settings > Backup, calm: if something breaks, what can I go back to?",
        "- **What you can go back to** is drawn: 14 days, a mark for each copy, and a cross for one that was refused. Each machine has its one button.\n- **A machine that keeps none** says so, with Choose a folder.\n- **Go back to one**: each copy with its day, its machine and its size. Restore opens its preview.\n- **Back up now** says what stops and for how long, asks what to do with the jobs that run, and says when this page goes away for a moment.\n- **Restore** says first what comes back: tasks that start again, questions, and spend that counts less. It has no Undo, and offers a copy of now before.\n- **The folder** of another machine is set on that machine, since the copy holds its secrets.\n- **The two commands** are folded away in The rest of it.",
        "As today: each machine's folder and its copies, the last backup or restore and how it ended, the jobs it runs, and `restore --check` (#1322).",
        "Two paragraphs of 80 and 45 words stood above a form with two choices for each machine, and each copy had a form of its own. The first question, is there a copy of yesterday, was a sentence in the second column."),
    "WorkIntegrationsCalm": ("Settings > Integrations, calm: which tools can pi use, and what may it do with them?",
        "- **On**: what each reads, for which automation, and Manage.\n- **Add one**: each tool with what it knows, and whether it only reads.\n- **Add** has two steps: make a key with only the rights to read, and put it in Secrets. The page never sees a value.\n- **pi may write too** is a switch, off from the start. It adds a second name with a second key, so that reading and writing stay apart.\n- **See what changes** says that every job on those machines may then reach the address. No automation uses it until a person turns it on there.\n- **Another MCP server** is under Connections.\n- It took the place of WorkIntegrations, which drew Add Linear alone.",
        "As today: the catalogue of known tools, `mcp.integrations.json`, the allow list of each machine and which automations name a server (#1323).",
        "Each tool had two sentences and the words under two names, which nobody needs before the choice."),
    "WorkNotificationsCalm": ("Settings > Notifications, calm: does a message reach me?",
        "- **Does it work?** leads: a machine whose last script did not end well, one that has no script, and what works in one line.\n- **How it reaches you** is drawn in three steps. What the script gets, and that it never gets the text of a question, stands behind the ?.\n- **A script to start from**: ntfy, Slack or Pushover. A press opens it in the guide, to copy.\n- **On a forge it needs no script**: pi comments on the task.\n- **The last ones** of 7 days: what each was for, and whether the script ended well. That is all that is known: an exit does not say that a message arrived.\n- **When it tells you** has its switches in Settings, and this page only leads there.\n- A script for a job that fails and one for what waits may differ. They are one line until a person makes them two.",
        "As today: `PI_ON_FAILURE` and `PI_ON_NEEDS_PERSON` of each machine, and the record of the last runs of each script (#1326).",
        "The page led with how it works. That a message had not arrived was a sentence between two others."),
    "WorkAlwaysOnCalm": ("Always on, calm: which ones run, what do they spend today, and does one need me?",
        "- **Needs a look** leads, with the one button that helps: Answer, Resume or Open.\n- **All of them**: a switch, its name with what it does, its machine, and today's money on its day. The switch pauses at once, and resuming opens a preview, since it may spend.\n- **What they hold** for each machine, since they stand beside the jobs and take none of their slots.\n- **Two that work together** are a line of The rest of it.\n- **What it means** when one is refused, reaches too much or has no word in a day stands in that state.",
        "As today: the entries of the triggers file with each worker's report, the day holds and the open questions (#1359).",
        "Two of its three panels said that nothing was wrong, and the ? of each listed what could be."),
    "WorkAlwaysOnNewCalm": ("New always-on automation, calm: which one do I start, and what may it spend a day?",
        "- **Take one that is ready** leads, since most people do: each belongs to a starter, and opens its page.\n- **Or make your own**: one sentence on what it does all day, then its name, its day's money, its model and its command.\n- **Filled in for you**: the machine, the image, the folder, what it may reach and its size, each as it will be. Each opens its field.\n- **See what it starts** opens the preview: it runs from then on, the most a day, and what it reaches.",
        "As today: the planner of an add, what is filled in from this console's machine and release, and the starters that keep a page (#1359, #1324).",
        "The form was two folds beside each other, and the one that most people need was closed."),
    "WorkAnswerRulesCalm": ("Answer rules, calm: what may pi write for me, and was it right?",
        "- **When pi asks something you decided before** is one choice of three. The third is there and locked, since people look for it: a person sends each answer (OQ-051).\n- **In 30 days** is one bar: sent as drafted, edited, dropped, and left to you. It says whether to trust it more.\n- **What it may draft**: three switches. Off is at once. A kind that is not there is added by a person in the rule. **Never** is a list and no switch.\n- **Your standing answers** are what a draft leans on. Add one opens a form of three fields, then its preview.\n- **The rest of it**: how sure it must be and what a draft may cost, its models, the rule as its file has it, to change or delete, and what pi knows of a project.\n- **Without a rule** the page has one sentence and one button, which asks how sure, what a draft may cost, its models and its projects. The rule as a file stands behind Write the rule yourself.\n- **More rules**: each other one is a line, and opens in the place of this one.",
        "As today: `answerRules` and `standingAnswers`, the kept results of 30 days, and what was sent from a draft (#753).",
        "The rule was drawn as its file holds it, with its id as the title, and each kind it drafts was a form of its own that takes it out."),
    "WorkProjectRunsCalm": ("A project's Runs, calm: how did it go here, and is it the same on each machine?",
        "- **The last 24 hours** is one bar, as on Runs. A part opens its runs.\n- **Every run** by the title of its task, newest first, with why it failed or what it asks. Filter them in Runs opens Runs with this project chosen.\n- **What started them**: a bar for each automation, in 24 hours.\n- **What they load** says whether it is the same on each machine, and names what differs. All of it opens the table that stood here.",
        "As today: the project's records of 7 days with what each run loaded, its triggers of 24 hours, and what waits in line (#1363).",
        "The page was a table of eight columns with 53 rows, the same as Runs has. Its two other parts were drawn at the end of WorkProjectSettingsCalm, under the page."),
    "WorkProjectTimelineCalm": ("A project's Timeline, calm: what is done when, and what holds it up?",
        "- **What is done when**: the goals with their day and slack, then each task by its title. A bar is solid until now and dashed after it, as on the Timeline of Projects (WorkTimelineCalm). Those on the way to a goal have a line around them.\n- **How a day is worked out** stands behind the ?: pi's own days first, else 3 days for each in the order of the roadmap.\n- **Your answer moves this**: the question that holds up the most.\n- **What waits on what** opens the drawing with every arrow. A task is dragged there by its name, up or down its lane, with Undo. A press on a task opens its page.\n- **The same, as a table** is behind a line, for who can't use the drawing.\n- The lanes, the goals and how the roadmap is kept stay on the tab Roadmap. They stood under the timeline too.",
        "As today: the roadmap with its forecasts, what the forge says blocks an item, and the goals with their slack (`roadmap-timeline.mjs`).",
        "Its legend had 13 marks and four sentences on what a forecast is, and the whole roadmap stood under it."),
}.items()}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS50:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + CSS50)
    for name, text in README50().items():
        readme(name, text)
    print("work first, the pages that were never drawn, written")
