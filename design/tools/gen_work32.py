"""The five pages that were left, calm (#1675): a goal as several tasks, an always-on automation, System, Settings and Fleet.

The owner on 28 Dec: do the pages that are left, and lose nothing of the last two weeks. Each page answers one question. What the old
page held stands in sight as a line with its value, and opens the same part that its old card draws, so nothing is written twice."""
from gen_work31 import *
from gen_work29 import CSS29, slot_tiles


def part(card, id_, new, title="", drop=()):
    """A part of an older card, under the name its line has here. What a line opens is what stands there today."""
    s = (COMPONENTS / card / "preview.html").read_text()
    open_ = re.search(r'<(\w+)[^>]*\sid="' + re.escape(id_) + r'"[^>]*\sdata-panel[^>]*>', s)
    assert open_, (card, id_)
    i, depth = open_.start(), 0
    for m in re.finditer(rf"<(/?){open_[1]}\b[^>]*>", s[i:]):  # a part may hold others of its own kind
        depth += -1 if m[1] else 1
        if not depth:
            s = s[i:i + m.end()]
            break
    if "wf-card" not in open_[0]:  # it has no card of its own there, and gets one here
        s = wcard(title or "As it is there", s.replace(open_[0], open_[0].replace(f' id="{id_}"', "").replace(" data-panel", ""), 1), id_=id_)
    for d in drop:
        assert d in s, (card, id_, d[:60])
        s = s.replace(d, "")
    s = s.replace(f'id="{id_}"', f'id="{new}"')
    return re.sub(r"<h2>.*?</h2>", f"<h2>{title}</h2>", s, count=1) if title else s


def panels_of(name):
    """Every part the card draws, in its order: what its page holds, and then its states."""
    return re.findall(r'id="([\w-]+)"[^>]*data-panel', (COMPONENTS / name / "preview.html").read_text())


fact = lambda a, b: f"<p>{a}<b>{b}</b></p>"
seg_ = lambda names, on=0, label="Show": f'<div class="seg" role="group" aria-label="{label}">' + "".join(f'<button type="button" aria-pressed="{"true" if i == on else "false"}">{n}</button>' for i, n in enumerate(names)) + "</div>"


# ---------------------------------------------------------------- a goal, as several tasks
GOAL_T = [(1, "Keep an export schedule for each account", "acme/api", "Now", ()), (2, "Mail a link when an export is done", "acme/api", "Now", ()),
          (3, "Run the exports that are due, every hour", "acme/api", "Next", (1, 2)), (4, "Document scheduled exports", "acme/api-docs", "Next", (3,))]


def order_pic():
    """The order as it follows from what needs what: tasks above each other run at the same time. It ends at the day."""
    cols = [[1, 2], [3], [4]]
    names = {n: t for n, t, *_ in GOAL_T}
    return '<ol class="gp" aria-label="In which order">' + "".join('<li>' + "".join(f'<span><b>{n}</b>{names[n]}</span>' for n in c) + "</li>" for c in cols) + f'<li class="gp-e"><span>{ic("flag", "ic ic--sm")}<b>15 Jan</b>5 days left over</span></li></ol>'


def goal_calm():
    area = lambda l, v, rows, big="": f'<label class="field nt-w{big}"><span class="field__label">{l}</span><textarea class="textarea" rows="{rows}" aria-label="{l}">{v}</textarea></label>'
    goal = wcard("What should be true at the end?", area("The goal", "A customer can schedule an export, and gets it by mail.", 2) + '<div class="nt-r"><a class="nt-p" href="#" aria-label="Project">' + ptag("api") + f'<span>its roadmap</span>{ic("chev", "ic ic--sm")}</a><a class="nt-p nt-p--t" href="#" aria-label="By">{sm("clock")}<span>by 15 Jan</span></a>' + btn("Draft its tasks again", "", "edit") + btn("Write them yourself", "ghost") + "</div>", id_="p-wgn-goal")
    row = lambda n, t, r, p, need: (f'<li><span class="gt-n">{n}</span><span class="gt-t"><b>{t}</b><small>{r}{", after " + " and ".join(map(str, need)) if need else ""}</small></span><span class="gt-p">{p}</span>'
                                    f'<span class="gt-b"><button type="button" aria-label="Up: {t}"{" disabled" if n == 1 else ""}>{ic("chev", "ic ic--sm gt-up")}</button><button type="button" aria-label="Down: {t}"{" disabled" if n == 4 else ""}>{ic("chev", "ic ic--sm")}</button><a href="#" aria-label="Read and change: {t}">{ic("edit", "ic ic--sm")}</a></span></li>')
    tasks = wcard("Its tasks", order_pic() + '<ol class="gtk">' + "".join(row(*x) for x in GOAL_T) + "</ol>" + acts(btn("Add a task", "", "plus")), id_="p-wgn-tasks", sub="4 of 8 at most", end='<a class="link" href="#">Read all 4 texts</a>')
    step = lambda k, t, s: f'<li><i class="st-i{" st-i--you" if k == "you" else ""}">{ic("comment" if k == "you" else k, "ic ic--sm")}</i><span><b>{t}</b><small>{s}</small></span></li>'
    nxt = wcard("What happens", '<ol class="nt-s">' + step("issue", "4 issues open", "3 in acme/api, 1 in acme/api-docs") + step("queue", "1 and 2 go into Now", "3 and 4 follow by themselves") + step("you", "You start each one", "api starts nothing by itself yet") + step("eye", "A review, then your merge", "") + "</ol>" +
                sets([("Who works on each", "Fix api issues", 1), ("Helps", "Customers help themselves", 1), ("Its review", "up to $0.30 each", 0), ("Its follow-ups", "3 rounds, $6.00 a task", 0), ("Merging", "yours", 0), ("Keeps moving", "until 8 Jan", 0)]), id_="p-wgn-next")
    foot = '<div class="nt-foot" id="p-wgn-foot" data-panel><span class="gt-f">Making them costs nothing.</span><span>' + btn("Cancel", "ghost", sm=False) + btn("Create 4 issues", "primary", "plus", sm=False) + "</span></div>"
    one = wcard("Read all 4 texts opens this", '<div class="ew-f">' + f'<label class="field"><span class="field__label">Title</span><input class="input" type="text" value="{GOAL_T[2][1]}"></label>' + '<label class="field"><span class="field__label">Repository</span><select class="select" aria-label="Repository"><option>acme/api</option><option>acme/api-docs</option></select></label></div>' +
                area("Its text", "Every hour, run each schedule that is due and mail its link. A schedule whose export failed is tried once more, then it waits for its next time.\n\nDone when\n- An export that is due runs within the hour.\n- One that failed twice says so on its schedule.", 7) + '<h3 class="wf-h3">Needs, first</h3>' + chips_(["1", "2"], on=0).replace('aria-pressed="false">2', 'aria-pressed="true">2').replace('class="chip" aria-pressed="true"', 'class="chip chip--on" aria-pressed="true"') + acts(btn("Done", "primary"), btn("Take out", "ghost", "cancel")), id_="p-wgn-one", sub="here at task 3, as its pencil does")
    same = wcard("One of them looks like a task you have", same_([("line", "Mail when a report is ready", "api#142, open since 12 Nov. Task 2 names the mail and the link too.", btn("Use api#142", "", "issue"))]) + note("It takes the place of task 2: your text goes to it as a comment (#1698)."), id_="p-wgn-same", end=btn("Not the same", "ghost"))
    states = wcard("In every state", tile_row(
        state_tile(None, "As it opens", "The goal, its project and its day. The tasks come once you draft them or write one.", btn("Draft its tasks", "", "edit")),
        state_tile("run", "While pi drafts", "The tasks come in one by one. You can go on writing.", btn("Stop the draft", "")),
        state_tile(None, "It has no day", "By stays empty, and the drawing ends without a flag.", ""),
        state_tile("fix", "It would be 3 days late", "The day at the end of the drawing says so. Nothing is refused.", ""),
        state_tile(None, "Real starts are on", "What happens says: pi starts 1 and 2 at once, up to $25.20 in all. The button says Create 4 issues and start.", ""),
        state_tile(None, "No Assistant is set up", "Write them yourself. That is free.", btn("Set it up", "")),
        state_tile(None, "A folder with no forge", "Its tasks are kept in pi-dispatch, under the next numbers of the folder.", "")), id_="p-wgn-states")
    G = "WorkGoal"
    return calm("Tasks", "New task", "", f'<div class="nt"><div class="nt-l">{goal}{tasks}</div>{nxt}</div>{foot}', crumbs=("Tasks",), tabs=views(["One task", "A goal, as several tasks"], "A goal, as several tasks", "Kind of task"),
                below=one + same + part(G, "p-wg-confirm", "p-wgn-confirm") + part(G, "p-wg-making", "p-wgn-making") + part(G, "p-wg-record", "p-wgn-record") + part(G, "p-wg-chat", "p-wgn-chat") + part(G, "p-wg-refused", "p-wgn-refused") + part(G, "p-wg-viewer", "p-wgn-viewer") + states)


# ---------------------------------------------------------------- an always-on automation
def day_pic():
    """The day of one that is always on: when it ran, when it did not, and what happened at which hour. The day ends at midnight UTC."""
    pc = lambda h: h / 24 * 100
    now, turn = 15 + 39 / 60, 14 + 52 / 60
    r = lambda a, b, c: f'<rect class="{c}" x="{pc(a):.2f}%" y="16" width="{pc(b) - pc(a) - .25:.2f}%" height="26" rx="6"/>'
    ev = "".join(f'<circle class="dy-{k}" cx="{pc(h):.2f}%" cy="7" r="4.5"><title>{t}</title></circle>' for h, k, t in ((15.31, "you", "15:19, it asked you"), (14.86, "no", "14:52, restarted"), (13.8, "ok", "13:48, it answered ops")))
    return (f'<div class="dy"><svg height="44" role="img" aria-label="Today: it ran from 00:00 to 14:52, restarted, and runs since. It asked you at 15:19.">{r(0, 24, "dy-t")}{r(0, turn, "dy-r")}{r(turn, now, "dy-r")}{ev}</svg>'
            '<p class="hx"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00 UTC</span></p></div>')


def resident_calm():
    ch = lambda n, w, on=0: f'<li><label class="op{" op--on" if on else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{n}</b>{"<span class=chip>pi suggests</span>" if on else ""}<small>{w}</small></span></label></li>'
    ask = ('<section class="wf-card" id="p-wrsc-ask" data-panel aria-label="What triage asks"><article class="rq" data-ask data-full><header class="rq-h">' + mark("decide") + '<span>triage asks</span><span class="rq-w">20m</span></header><h2 class="rq-q">New issues about the export page: label them for api, or for web?</h2>'
           '<div class="rq-b"><div class="rq-l"><section><p>The issues name the page, so they went to web. 3 of the last 5 were fixed in the export queue of api, after someone moved them.</p></section></div><div class="rq-r"><section><h3>Your answer</h3><ul class="ops">' +
           ch("api", "Fix api issues picks them up.", 1) + ch("web", "Fix frontend issues picks them up.") + ch("Something else", "Your words go to it as a message.") + "</ul>" + acts(btn("Send", "answer", "comment", sm=False)) + "</section></div></div></article></section>")
    num = lambda n, t: f"<li><b>{n}</b><span>{t}</span></li>"
    rows = [("api#171", "bug, pi:fix", "a stack trace in the report", "4m"), ("api#174", "waiting", "may repeat api#160", "15m"), ("web#537", "bug, pi:frontend", "you said so", "47m"), ("api-docs#92", "duplicate", "same as api-docs#80", "2h")]
    page = wcard("Its page", '<p class="pg-say">12 issues sorted today. 3 labels for acme/web wait for labeler.</p><ul class="nm">' + num(12, "sorted") + num(5, "labelled pi:fix") + num(11, "sent to labeler") + num(3, "not taken yet") + "</ul>" +
                 '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm("issue")}<span>{r}: {a}<small>{w}</small></span><small>{t}</small></a></li>' for r, a, w, t in rows) + "</ul>", id_="p-wrsc-page", sub="written 24s ago", end='<a class="link" href="#">All of it</a>')
    today = wcard("Today", day_pic() + meterrow("Money", "its day", .84 / 3, "$0.84", "$3.00", hold=None) + story_([("15:35", "bolt", "It asked labeler to label api#171", ""), ("15:19", "you", "It asked you", ""), ("14:52", "rerun", "It restarted", "ops asked for it")]), id_="p-wrsc-today", end='<a class="link" href="#">History</a>')
    gets = wcard("What it gets", sets([("Runs on", "mini2, 1 GiB", 1), ("Decides with", "drex-max", 1), ("Chats with", "gpt-5", 1), ("Reaches", "2 hosts", 1), ("Reads issues of", "api, api-docs, web", 1), ("Writes to GitHub", "nothing", 0), ("Works with", "labeler, ops-desk", 1), ("Keys", "2, by name", 0)]), id_="p-wrsc-gets", end='<a class="link" href="#">Edit</a>')
    msgs = wcard("Messages", '<ul class="mg"><li class="mg--you"><small>ops, 8m ago</small><p>Skip api-docs issues until Monday: the docs team is away.</p><small>delivered, no answer yet</small></li><li class="mg--you"><small>ops, 1h ago</small><p>Why did api#170 get pi:fix and not pi:refactor?</p></li><li><small>triage, 14:31</small><p>It names one failing endpoint and no change of design.</p></li></ul>'
                 '<div class="mg-b"><textarea class="textarea" rows="1" aria-label="A message to triage" placeholder="Message triage"></textarea>' + btn("Preview", "") + "</div>", id_="p-wrsc-msg", end='<a class="link" href="#">All 8</a>')
    rest = ways("p-wrsc-rest", [("comment", "Messages between two", "labeler and ops-desk"), ("layers", "Pages it keeps", "2, 1 on Home"), ("eye", "What it read", "4 of 30 this hour"), ("runs", "Segments", "42 since it started"), ("terminal", "Its log", "as it comes"), ("shield", "Who is told", "two logs"), ("clock", "Everything that happened", "feed, audit, its entry"), ("info", "What its page may hold", "page.json"), ("cancel", "Delete it", "")])
    R = "WorkResident"
    states = wcard("In every state", tile_row(
        state_tile(None, "Nothing to ask", "Its question is not there, and its page leads.", ""),
        state_tile("fix", "Crash loop", "It stopped at 15:21 after 6 failures in 10 minutes. This stands on top.", btn("Resume", "", "play")),
        state_tile(None, "Paused", "By ops at 14:02, or by the Assistant for ops. Only a person resumes it.", btn("Resume", "", "play")),
        state_tile("fix", "Its day is spent", "$3.00 of $3.00. It runs without its model keys until midnight UTC.", ""),
        state_tile("fix", "It reaches nothing", "mini2&#39;s proxy lost its network at 15:12. It keeps running.", btn("Open mini2", "")),
        state_tile(None, "Its beat is late", "Last seen 3 minutes ago. Its page says as of when.", ""),
        state_tile(None, "Quiet hours", "It sleeps until 06:00 and starts by itself (#1693).", ""),
        state_tile(None, "It asks for a To do", "The steps stand in place of the choices, with Done.", btn("Done…", "", "done")),
        state_tile(None, "An older worker", "mini2 delivers no messages yet. The box waits for the upgrade.", "")), id_="p-wrsc-states")
    below = "".join(part(R, f"p-wrs2-{k}", f"p-wrsc-{n}", t) for k, n, t in [("messages", "messages", "Messages"), ("messages-send", "send", ""), ("messages-states", "mstates", ""), ("messages-roles", "mroles", ""), ("page", "whole", "All of its page"), ("page-states", "pstates", ""), ("format", "format", ""), ("pages", "kept", "Pages it keeps"), ("reads", "read", "What it read"), ("segments", "segs", "Segments"), ("log", "log", "Its log"),
                                                                             ("trail", "told", "Who is told"), ("more", "all", "Everything that happened"), ("gets", "getsall", "What it gets, in full"), ("gets-more", "getsmore", ""), ("gets-lost", "lost", ""), ("answered", "answered", ""), ("todo", "todo", ""), ("plain", "plain", ""), ("delete", "delete", ""), ("delete-refused", "delref", ""), ("delete-pair", "delpair", ""), ("delete-alone", "delone", ""), ("viewer", "viewer", ""), ("agent", "agent", ""), ("states", "ostates", "This page in its other states")])
    return calm("Automations", "triage", "Sorts new issues, always on. Runs since 47 minutes.", ask + f'<div class="nt"><div class="nt-l">{page}{gets}</div><div class="nt-l">{today}{msgs}</div></div>' + rest, crumbs=("Automations",), end=btn("Message it", "", "comment", sm=False) + btn("Pause", "", "pause", sm=False) + btn("Restart", "ghost", "rerun", sm=False),
                tabs=views(["Overview", "Messages", "Edit", "History"], "Overview", "Automation views"), below=states + below)


# ---------------------------------------------------------------- System
MACH = [("build3", "podman", [("run", "billing", "Usage metering for exports", "41m"), ("held", "", "A job that ended", "9m"), ("free", "", "", "")], 1),
        ("mini1", "local", [("run", "web", "Date format for exports", "14m"), ("run", "docs", "Answer docs questions", "3m"), ("free", "", "", ""), ("free", "", "", "")], 1),
        ("mini2", "local, openshell", [("run", "api", "Clear error for expired keys", "22m"), ("free", "", "", "")], 1)]
assert sum(len(m[2]) for m in MACH) == 9 and sum(s[0] != "free" for m in MACH for s in m[2]) == 5


def slots_row(m):
    """A machine on one line: a square for each slot, blue at work, yellow held, dashed free."""
    name, venue, s, _ = m
    busy = sum(x[0] != "free" for x in s)
    return f'<li><a href="#"><b>{name}</b><span class="sq" role="img" aria-label="{busy} of {len(s)} slots busy">' + "".join(f'<i class="sq--{x[0]}"></i>' for x in s) + f'</span><small>{len(s) - busy} free</small></a></li>'


def system_calm():
    look = wcard("Needs a look", lines_act([
        (mark("fix"), "build3&#39;s network proxy is down<small>Jobs that need the internet wait there. billing#260 could not start.</small>", btn("Start the proxy", "", "play")),
        (mark("fix"), "ops-desk stopped<small>5 failures in 10 minutes, at 15:18.</small>", btn("Resume", "", "play")),
        (mark("fix"), "claude-team is signed out<small>3 scheduled jobs wait for it.</small>", btn("Sign in", "", "key"))]), id_="p-wsc-look")
    mach = wcard("Machines", '<ul class="mrow">' + "".join(slots_row(m) for m in MACH) + "</ul>", id_="p-wsc-machines", sub="5 of 9 slots busy", end='<a class="link" href="#">Fleet</a>')
    line = wcard("In line", lines_act([(sm("queue"), f'{ptag("api")} Retry exports on HTTP 429<small>build3 has no free slot</small>', btn("Cancel", "ghost")), (sm("chain"), f'{ptag("web")} New checkout tests<small>after another run ends</small>', btn("Cancel", "ghost")), (sm("clock"), f'{ptag("ops")} Tidy the site folder<small>at 03:00, held 1 hour</small>', btn("Start now", "", "play"))]), id_="p-wsc-line", sub="3 jobs")
    lim = wcard("Limits", meterrow("Paid today", "everything", 15.04 / 25, "$15.04", "$25.00", hold=None) + meterrow("Paid this week", "everything", 42.04 / 120, "$42.04", "$120.00", hold=None) + meterrow("Jobs today", "refused from 80%", 31 / 50, "31", "50") + meterrow("Jobs this week", "refused from 80%", 98 / 200, "98", "200"), id_="p-wsc-limits", end='<a class="link" href="#">All 9</a>')
    soon = wcard("Next", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm(i)}<span>{t}<small>{w}</small></span></a></li>' for i, t, w in [("pause", "billing is quiet", "today 22:00 until 06:00"), ("clock", "nightly-tidy", "tomorrow at 03:00"), ("clock", "pm-weekly", "Mon at 06:00")]) + "</ul>", id_="p-wsc-next", end='<a class="link" href="#">All schedules</a>')
    rest = ways("p-wsc-rest", [("beat", "Health, queues and pauses", "each machine"), ("queue", "What each queue holds", "3 in 4 queues"), ("slot-held", "Locks", "1 held"), ("terminal", "Kept sandboxes", "4"), ("globe", "Network", "2 hosts refused"), ("plug", "Subscriptions", "1 signed out")])
    S = "WorkSystem"
    pause = wcard("Pause everything opens this", confirm("Pause everything", ["Nothing new starts, on any machine or from any automation", "4 running jobs go on. The 3 in line wait", "Always-on automations stop too: labeler&#39;s forge token is withdrawn first", "Councils, merge reviews and model checks wait as well", "Undo: Resume everything"], "Pause everything", "danger"), id_="p-wsc-pause")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing is wrong", "Running, all good. Needs a look is not there, and Machines leads.", ""),
        state_tile(None, "Quiet hours for everything", "Paused until 06:00 stands on top, in yellow, with what waits.", btn("Resume now", "", "play")),
        state_tile(None, "Paused by a person", "Paused by ops since 14:02.", btn("Resume everything", "primary", "play")),
        state_tile("fix", "No machine is there", "Jobs queue and nothing runs them. It says since when.", btn("Open Fleet", "")),
        state_tile("fix", "One fault stops several jobs", "One line, with its tasks behind it (#1580).", btn("Open it", "")),
        state_tile("fix", "A limit is full", "It leads Limits in red, with when it opens again.", ""),
        state_tile("fix", "Something was not read", "It says what, and never draws it as 0.", ""),
        state_tile(None, "As a viewer", "The same page without its buttons.", "")), id_="p-wsc-states")
    return calm("System", "System", "Running, with 3 problems.", look + f'<div class="nt"><div class="nt-l">{line}{lim}</div><div class="nt-l">{mach}{soon}</div></div>' + rest, end=btn("Pause everything", "", "pause", sm=False),
                below=pause + part(S, "p-ws-machines", "p-wsc-health", "Health, queues and pauses") + part(S, "p-ws-line", "p-wsc-queues", "In line, by reason, and what each queue holds") + part(S, "p-ws-limits", "p-wsc-all", "All limits") + states)


def confirm(title, held, do, kind="primary"):
    """What a button opens before it does anything."""
    return f'<div class="cfm-c"><h3>{title}</h3><ul>' + "".join(f"<li>{h}</li>" for h in held) + "</ul>" + acts(btn(do, kind), btn("Cancel", "ghost")) + "</div>"


# ---------------------------------------------------------------- Settings
def settings_calm():
    li = lambda i, n, w, v="", tone="": f'<li><a href="#">{ic(i, "ic ic--sm")}<span>{n}<small>{w}</small></span>{f"<small class=stv--{tone}>{v}</small>" if tone else f"<small>{v}</small>" if v else ""}</a></li>'
    ul = lambda rows: '<ul class="cl cl--say">' + "".join(li(*r) for r in rows) + "</ul>"
    con = wcard("Connected", ul([("git", "GitHub", "3 repositories, through acme-pi", "works", "ok"), ("git", "GitLab", "1 repository", "works", "ok"), ("folder", "Folders", "2 on mini1, with no forge"), ("plug", "Subscriptions", "4 logins of 3 providers", "1 signed out", "bad"), ("key", "Model keys", "Anthropic, OpenAI, OpenRouter", "work", "ok"), ("bolt", "Webhooks", "412 of 412 came in today", "works", "ok")]), id_="p-wsec-con", end=btn("Connect", "", "plus"))
    tools = wcard("Tools pi can use", ul([("eye", "Sentry", "reads errors and releases", "on", "ok"), ("layers", "MCP servers and pi packages", "2 and 3")]) + acts(btn("Add Linear", "", "plus"), btn("Add Grafana", "", "plus"), btn("Add HubSpot", "", "plus")), id_="p-wsec-tools", end='<a class="link" href="#">All of them</a>')
    tell = wcard("When it tells you", '<ul class="setl">' + swrow("When something needs you", "a question, an approval, a To do") + swrow("When a job fails", "with its reason") + swrow("When a task takes much longer than usual", "once, for each task") + "</ul>" + note("Finished work never sends. mini2 has no script, so it tells nobody."), id_="p-wsec-tell", end='<a class="link" href="#">Per machine</a>')
    gen = wcard("How it works for you", '<ul class="setl">' + swrow("Live transcripts", "what pi writes while it works") + swrow("Look for updates daily", "5.9.0 is out") + swrow("Stop for one fault", "after 3 in a row") + "</ul>" + f'<div class="st-t"><span>Times</span>{seg_(["8m ago", "15:31"], 0, "Times")}</div>', id_="p-wsec-gen", end='<a class="link" href="#">All of them</a>')
    safe = wcard("Kept safe", ul([("box", "Backup", "yesterday at 02:01, 412 entries", "whole", "ok"), ("logout", "Who may sign in", "2 operators, 1 viewer, 1 agent"), ("key", "Secrets", "6, sealed to their machine"), ("runs", "Audit log", "43 changes this week", "chain holds", "ok")]) + acts(btn("Back up now", "", "box"), btn("Restore", "ghost", "rerun")), id_="p-wsec-safe")
    more = ways("p-wsec-rest", [("play", "Defaults for every job", "60 turns, $5.00"), ("shield", "What jobs hold", "keys stay on the host"), ("rerun", "Updates", "5.9.0 is out"), ("globe", "Reach per machine", "4 hosts for all"), ("runs", "Webhook deliveries", "today"), ("spend", "Limits", "9")])
    S = "WorkSettings"
    find = wcard("Search finds a setting by its name", '<div class="sf"><span class="wsearch">' + ic("search", "ic ic--sm") + "turns</span></div>" + ul([("play", "Turns at most", "Defaults for every job", "60"), ("bolt", "Turns at most, Fix frontend issues", "on the automation", "60"), ("folder", "Turns at most, web", "on the project", "not set")]), id_="p-wsec-find")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Something is wrong", "Its line turns red and says what. The part it is in goes to the top.", btn("Sign in", "", "key")),
        state_tile(None, "A machine is away", "mini2 did not answer, so its settings are as of 15:02.", ""),
        state_tile(None, "A change waits", "A bar at the foot: 2 changes, Preview or Undo.", btn("Preview", "primary")),
        state_tile(None, "A console that only reads", "Every value, and no switch. It says why.", ""),
        state_tile(None, "As a viewer", "Which connections work and the last backup. No name of a key, no address.", "")), id_="p-wsec-states")
    return calm("Settings", "Settings", "", f'<div class="nt nt--even"><div class="nt-l">{con}{safe}</div><div class="nt-l">{tell}{gen}{tools}</div></div>' + more, search="Search settings", crumbs=("System",),
                below=find + part(S, "p-wse-general", "p-wsec-g") + part(S, "p-wse-notify", "p-wsec-notify", "Per machine opens this") + part(S, "p-wse-integrations", "p-wsec-int") + part(S, "p-wse-connections", "p-wsec-conn", "Every connection") + part(S, "p-wse-backup", "p-wsec-backup") + part("WorkLogins", "p-wlg-logins", "p-wsec-logins", "Subscriptions opens this") + states)


# ---------------------------------------------------------------- Fleet
def machine_card(m, what, state, mem, cpu, labels, act):
    name, venue, s, waits = m
    tone, says_t = state
    tiles = slot_tiles([(k, f"{ptag(p) if p else ''}{t}" if k == "run" else f"held, {t}", n, "") if k != "free" else ("free", "free", "Room for one job", "") for k, p, n, t in s])
    return (f'<section class="wf-card mc" id="p-wfc-{name}" data-panel><div class="wf-card__h"><h2><a href="#">{name}</a></h2><span class="mc-s tone-{tone}">{says_t}</span><span class="mc-a">{act}</span></div><p class="mc-w">{what}</p>{tiles}'
            f'<div class="mc-m">{meterrow("Memory", "", mem[0] / mem[1], str(mem[0]), f"{mem[1]} GiB", hold=None)}{meterrow("CPU", "", cpu[0] / cpu[1], str(cpu[0]), f"{cpu[1]} cores", hold=None)}</div><p class="mc-l">{"".join(f"<span>{l}</span>" for l in labels)}</p></section>')


def fleet_calm():
    cards = (machine_card(MACH[0], "Linux build box, podman", ("failed", "Its network proxy is down"), (16, 24), (8, 12), ["arch:amd64", "big-disk", "5.6.1"], btn("Start the proxy", "", "play")) +
             machine_card(MACH[1], "Mac mini, runs the console", ("ok", "Healthy"), (6, 16), (3, 8), ["arch:arm64", "node", "5.6.1"], "") +
             machine_card(MACH[2], "Mac mini, with 2 always-on automations", ("attention", "Older release"), (4, 16), (2, 8), ["arch:arm64", "node", "5.6.0"], btn("Upgrade it", "", "rerun")))
    why = lines_act([(sm("clock"), f'{ptag("ops")} Tidy the site folder<small>at 03:00</small>', btn("Start now", "", "play")), (sm("chain"), f'{ptag("web")} New checkout tests<small>after web#415, which needs you</small>', btn("Open web#415", "")),
                     (sm("box"), f'{ptag("billing")} Rebuild the usage index<small>needs 12 GiB, and a slot of build3 has 8</small>', btn("Open build3", "")), (sm("rerun"), f'{ptag("api")} Paginate the audit export<small>needs 5.6.1, and mini2 is older</small>', btn("Upgrade mini2", ""))])
    line = wcard("In line, and what would start it", why + '<a class="cl-more" href="#">3 more</a>', id_="p-wfc-line", sub="7 jobs")
    rest = ways("p-wfc-rest", [("globe", "Network", "2 hosts refused"), ("layers", "Disk", "build3 has 61 GB free"), ("slot-held", "Locks", "1 held"), ("terminal", "Kept sandboxes", "4"), ("beat", "The last 7 days", "6m wait for a slot"), ("rerun", "Upgrade all to 5.9.0", "one after the other")])
    F = "WorkFleet"
    states = wcard("In every state", tile_row(
        state_tile(None, "An upgrade is open", "It stands above the machines: 1 of 3 done, the queues are paused.", btn("Each step", "")),
        state_tile(None, "A machine leaves", "It finishes its jobs first. Its card says how far it is.", ""),
        state_tile(None, "One machine", "Its card is the page, with its line under it.", ""),
        state_tile(None, "Many machines", "What is wrong first, then by name. From 7 on a machine is one line, with its slots as squares.", "")), id_="p-wfc-states")
    return calm("Fleet", "Fleet", "3 machines, 5 of 9 slots busy.", f'<div class="flt">{chips_(["All 3", "Needs a fix 1", "Older release 1", "Has room 3"])}{btn("More filters", "ghost", "chev")}</div><div class="mcl">{cards}</div>' + line + rest, crumbs=("System",), tabs=views(["Machines", "Jobs", "Locks", "Network", "Venues"], "Machines", "Fleet views"), end=btn("Add a machine", "", "plus", sm=False) + btn("Pause everything", "", "pause", sm=False),
                below=wcard("More filters open here", "".join(f'<div class="st-t"><span>{n}</span>{seg_(v, 0, n)}</div>' for n, v in [("Label", ["Any", "arch:amd64", "arch:arm64", "big-disk", "node"]), ("Venue", ["Any", "local", "podman", "openshell"]), ("State", ["Any", "Healthy", "Needs a fix", "Takes no new job", "Not beating"]), ("Version", ["Any", "5.6.0", "5.6.1"])]) + note("They stay in the address, so a list can be sent to someone."), id_="p-wfc-filter") + part(F, "p-wf-line", "p-wfc-all", "All 7 in line") + part(F, "p-wf-changes", "p-wfc-changes") + part(F, "p-wf-states", "p-wfc-each") + states)


CSS32 = """
.mg { display: grid; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; } .mg li { justify-self: start; max-width: 88%; font-size: 14px; line-height: 20px; } .mg p { margin: 2px 0; padding: 9px 13px; border-radius: 14px; background: var(--surface-2); } .mg small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .mg .mg--you { justify-self: end; text-align: right; } .mg .mg--you p { background: var(--running-tint); text-align: left; } .mg-b { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; } .mg-b .textarea { width: 100%; height: 42px; min-height: 0; }
#p-wrsc-gets .sets { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 36px; } #p-wrsc-gets .sets li:nth-child(2) { border-top: 0; }
.gp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) 118px; gap: 30px; align-items: center; margin: 4px 0 18px; padding: 16px; border-radius: 18px; background: var(--surface-2); list-style: none; } .gp li { position: relative; display: grid; gap: 8px; } .gp li:not(:last-child)::after { content: ""; position: absolute; right: -21px; top: 50%; width: 9px; height: 9px; margin-top: -5px; border: solid var(--ink-muted); border-width: 1.8px 1.8px 0 0; transform: rotate(45deg); }
.gp span { display: grid; gap: 2px; padding: 9px 12px; border-radius: 12px; background: var(--surface); font-size: 12.5px; line-height: 17px; box-shadow: 0 0 0 1px var(--line); } .gp b { font-size: 13px; } .gp .gp-e span { background: none; box-shadow: none; padding: 0; color: var(--ink-muted); } .gp-e b { color: var(--ink); font-size: 16px; line-height: 21px; }
.gtk { margin: 0 0 14px; padding: 0; list-style: none; } .gtk li { display: grid; grid-template-columns: 28px minmax(0, 1fr) 44px 104px; gap: 14px; align-items: center; padding: 12px 0; } .gtk li + li { border-top: 1px solid var(--line); } .gt-n { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--surface-3); font-size: 13px; font-weight: 700; } .gt-t { min-width: 0; font-size: 15px; line-height: 21px; } .gt-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .gt-p { color: var(--ink-muted); font-size: 13.5px; }
.gt-b { display: flex; gap: 4px; justify-content: flex-end; } .gt-b > * { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: none; color: var(--ink); } .gt-b > :hover { background: var(--surface-3); } .gt-b :disabled { color: var(--ink-faint); } .gt-up { transform: rotate(180deg); } .gt-f { color: var(--ink-muted); font-size: 14px; } .nt-p.nt-p--t { padding-left: 12px; }
.nm { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; } .nm li { display: grid; gap: 2px; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); } .nm b { font-size: 24px; line-height: 28px; font-weight: 800; } .nm span { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.dy { margin: 0 0 16px; } .dy svg { display: block; width: 100%; overflow: visible; } .dy .hx { margin-top: 4px; } .dy-t { fill: var(--surface-3); } .dy-r { fill: var(--running); } .dy-you { fill: var(--parked); } .dy-ok { fill: var(--ok); } .dy-no { fill: var(--ink-muted); } #p-wrsc-today .st-l { margin-top: 18px; }
.mrow { margin: 0; padding: 0; list-style: none; } .mrow a:not(.btn) { display: grid; grid-template-columns: 70px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 0; color: var(--ink); font-size: 15px; text-decoration: none; } .mrow li + li { border-top: 1px solid var(--line); } .mrow small { color: var(--ink-muted); font-size: 13.5px; }
.sq { display: flex; gap: 5px; } .sq i { width: 30px; height: 22px; border-radius: 6px; } .sq--run { background: var(--running); } .sq--held { background: var(--attention); } .sq--free { border: 1.5px dashed var(--line-strong); }
.cfm-c { max-width: 620px; } .cfm-c h3 { margin: 0 0 8px; font-size: 17px; line-height: 23px; } .cfm-c ul { margin: 0; padding-left: 18px; list-style: disc; font-size: 14.5px; line-height: 23px; }
.nt--even { grid-template-columns: repeat(2, minmax(0, 1fr)); } .stv--ok.stv--ok { color: var(--ok-ink); } .stv--bad.stv--bad { color: var(--failed-ink); font-weight: 650; } .st-t { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin-top: 10px; font-size: 15px; font-weight: 600; } .sf { margin-bottom: 8px; } .sf .wsearch { display: inline-flex; gap: 10px; align-items: center; min-width: 280px; }
.mcl { display: grid; gap: 18px; } .mc .wf-card__h { flex-wrap: wrap; } .mc h2 a { color: var(--ink); text-decoration: none; } .mc-s { color: var(--tone-ink); font-size: 14px; font-weight: 650; } .mc-a { margin-left: auto; } .mc-w { margin: -6px 0 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .mc .mslot { grid-template-columns: repeat(4, minmax(0, 1fr)); } .mc .mslot a, .mc .mslot__f { min-height: 74px; padding: 11px 14px; font-size: 13.5px; line-height: 18px; } .mc-m { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 32px; }
.mc-l { display: flex; flex-wrap: wrap; gap: 6px 16px; margin: 10px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
@media (max-width: 760px) { #p-wfc-filter .st-t { display: grid; justify-items: start; } #p-wfc-filter .seg { flex-wrap: wrap; } #p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); } .gp { grid-template-columns: minmax(0, 1fr); gap: 22px; } .gp li:first-child { grid-template-columns: repeat(2, minmax(0, 1fr)); } .gp li:not(:last-child)::after { right: 50%; top: auto; bottom: -15px; transform: rotate(135deg); } .gp-e span { grid-template-columns: auto auto 1fr; align-items: center; } .gtk li { grid-template-columns: 28px minmax(0, 1fr) auto; } .gt-p { display: none; } .nm { grid-template-columns: repeat(2, minmax(0, 1fr)); } .nt--even { grid-template-columns: minmax(0, 1fr); } .mcl { gap: 12px; } .mc .mslot { grid-template-columns: repeat(2, minmax(0, 1fr)); } .mc-m { grid-template-columns: minmax(0, 1fr); } }
"""
CARDS32 = [("WorkGoalTasksCalm", 5200, 1440, "New task, a goal as several tasks, calm: the goal, its tasks in order, and what happens", "A goal as several tasks, calm", goal_calm),
           ("WorkResidentCalm", 9000, 1440, "An always-on automation, calm: what it asks, its page, its day, and what it gets", "Always-on automation, calm", resident_calm),
           ("WorkSystemCalm", 4200, 1440, "System, calm: what is wrong, the line, the limits, and the machines at a glance", "System, calm", system_calm),
           ("WorkSettingsCalm", 5200, 1440, "Settings, calm: what is connected, when it tells you, and what keeps it safe", "Settings, calm", settings_calm),
           ("WorkFleetCalm", 4600, 1440, "Fleet, calm: each machine with its slots drawn, and what would start each job in line", "Fleet, calm", fleet_calm)]
ALL_CSS = PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + POOL_CSS + REQ_CSS + CSS27 + CSS28 + CSS29 + HOURS_CSS + CSS30 + CSS31 + CSS32
GUIDES32 = lambda: {
    'WorkGoalTasksCalm': rd('New task, A goal, as several tasks, calm: what should be true at the end, and which tasks lead there?',
       "- **What should be true at the end?** One field, the project beside it, and a day if it has one. **Draft its tasks** lets the Assistant write them, **Write them yourself** is free.\n- **Its tasks** are drawn in the order that follows from what needs what: tasks above each other run at the same time, and the drawing ends at the day with what is left over. Under it a line for each: its repository, what it comes after, and whether it goes into Now or Next. Up, Down and a pencil stand on the line. Read all 4 texts opens them one by one: nothing is created that was not read.\n- **What happens** says it in four steps, and under them who works on each, the goal it helps (#1674), its review, its follow-ups, merging, and until when it keeps moving. These are the automation's own.\n- **Create 4 issues** opens the preview of today. What became of each, the plan's record, the Assistant's card and what is refused are drawn under the page.\n- **One that looks like a task you have** takes the place of that task (#1698).\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkGoalTasksCalm'), "What WorkGoal has today: the plan and its record, the roadmap's room, the automation's own limits. New is the drawing, from the same needs.",
       'The dialog had 463 words and four open forms before its button. A person wants to see whether the tasks are right, and in which order they run.' + '\n\n' + BOUND, PCD('WorkGoal')),
    'WorkResidentCalm': rd('An always-on automation, calm: what does it ask, what does it say, and is it well?',
       '- **Its question** leads in full, with its choices and what each does, as every request does (#1495). It is not there when it asks nothing.\n- **Its page**: the sentence it writes, its numbers, and its newest decisions with the reason for each. All of it opens the page as its program writes it.\n- **Today** draws the day: when it ran, when it restarted, when it asked you and when it answered. Under it its money against its day, and the last things it did.\n- **Messages** has the newest ones as a talk, with the box under them. Preview opens before anything is sent.\n- **What it gets**: its machine, its models, what it reaches, reads and writes, and who it works with. Edit opens the settings.\n- **The rest of it**: messages between two, the pages it keeps, what it read, its segments, its log, who is told, everything that happened, what its page may hold, and Delete.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkResidentCalm'), 'What WorkResident has today, and nothing new.',
       'It had 14 panels over four screens, and the question a person came for stood between how page.json works and a list of segments.' + '\n\n' + BOUND, PCD('WorkResident')),
    'WorkSystemCalm': rd('System, calm: is everything running, and if not, what do I press?',
       '- **The line under the title** says it: running, with 3 problems.\n- **Needs a look** leads: each problem, what it stops, and one button. It is not there when nothing is wrong.\n- **In line**: each waiting job with its reason, and Cancel or Start now.\n- **Limits**: money and jobs, today and this week, a bar each. All 9 opens the others.\n- **Machines** draws the slots: blue at work, yellow held, dashed free. **Next** has the quiet hours and the schedules that start next.\n- **Pause everything** says before it does what stops and what waits, councils and reviews too (#1604).\n- **The rest of it**: health, queues and pauses, what each queue holds, locks, kept sandboxes, the network, subscriptions.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkSystemCalm'), 'What WorkSystem has today.',
       'Its folds held most of it, and the sentence about the soft hold was longer than the limits.' + '\n\n' + BOUND, PCD('WorkSystem')),
    'WorkSettingsCalm': rd('Settings, calm: is everything connected, and does it tell me when it should?',
       '- **Connected**: every connection on a line with whether it works. What is wrong is red and says what. A line opens its form.\n- **Kept safe**: the last backup, who may sign in, the secrets, the audit log (#1382), with Back up now and Restore.\n- **When it tells you** (#1326) and **How it works for you** (#1325) are switches, changed where they stand.\n- **Tools pi can use** (#1323): what is on, and three more to add in one press.\n- **The rest of it**: the defaults for every job, what jobs hold (#1311), updates, reach per machine, deliveries, limits.\n- **Search** finds a setting by its name, wherever it is set: for everything, a project or an automation.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkSettingsCalm'), 'What WorkSettings and its sections have today. New is the search over the settings.',
       'Nine sections in a side list, each a page, so nobody saw at once that a sign-in had ended.' + '\n\n' + BOUND, PCD('WorkSettings')),
    'WorkFleetCalm': rd('Fleet, calm: which machine has room, and what would start what waits?',
       '- **A machine is a card**: its name, its state in words with the one button that helps, its slots with what runs in each, its memory and CPU as bars, its labels and release.\n- **In line, and what would start it**: each job with its reason and its button.\n- **The filters** narrow the machines: needs a fix, older release, has room. More filters has labels, venue, state and version.\n- **The rest of it**: the network, the disk, locks, kept sandboxes, the last 7 days, and the upgrade of all.\n- **From 7 machines on** each is one line with its slots as squares.\n- **Its other states** stand under the page on this card, never on it.',
       panels_of('WorkFleetCalm'), "What WorkFleet has today, with the job in each slot as a machine's own page draws it (WorkHostCalm).",
       'The table said how many slots were busy, and not with what.' + '\n\n' + BOUND, PCD('WorkFleet')),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS32:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS)
    for name, text in GUIDES32().items():
        readme(name, text)
    print("work first, the five pages that were left, calm, written")
