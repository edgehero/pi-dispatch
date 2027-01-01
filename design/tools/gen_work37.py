"""An always-on automation, calm (#1675), drawn again on 28 Dec: its Overview, and its tabs Messages and History.

The owner on 28 Dec: also take a look at the page of the always-on automation. The first calm drawing had half of its question empty,
did not show what it hears and what it sets in motion, and said nothing of a crash and of a day that ran out of money, while its records
hold both. Its tabs Messages and History had no calm page. Everything here but the picture and the table of its question is kept today:
its segments, its audit lines, its messages, its reads and its page."""
from gen_work36 import *

RES_TABS = ["Overview", "Messages", "Edit", "History"]
RES_END = lambda: btn("Message it", "", "comment", sm=False) + btn("Pause", "", "pause", sm=False) + btn("Restart", "ghost", "rerun", sm=False)
RES_SUB = "Sorts new issues of api, api-docs and web. Runs on mini2 for 47 minutes."
R_ = "WorkResident"
# Seven days, the newest on top: from, until and how it stood (r runs, k runs without its models, p paused), what it settled, what happened.
# Its segments 37 to 42 as WorkResident has them. 8 Dec: paused 10:02, started 11:16, crashed 18:48 and settled at its reservation.
WEEK37 = [("Today", [(0, 14.87, "r"), (14.87, 15.65, "r")], .84, [(15.32, "you", "15:19, it asked you")]), ("Tue", [(0, 10.03, "r"), (10.03, 11.27, "p"), (11.27, 18.8, "r"), (18.8, 24, "k")], 3.00, [(18.8, "bad", "18:48, it crashed")]),
          ("Mon", [(0, 24, "r")], .26, []), ("Sun", [(0, 24, "r")], .22, []), ("Sat", [(0, 24, "r")], .18, []), ("Fri", [(0, 24, "r")], .71, [(11.2, "was", "11:12, it asked you, and ops answered")]), ("Thu", [(0, 24, "r")], .92, [])]
assert round(sum(d[2] for d in WEEK37[:3]), 2) == 4.10 and round(sum(d[2] for d in WEEK37), 2) == 6.13


def week_pic():
    """Its week, a line for each day: when it ran, when it stood still, and when it ran without its models. The day ends at midnight UTC."""
    pc = lambda h: h / 24 * 100
    said = {"r": "ran", "p": "was paused", "k": "ran without its models"}
    def day(d, parts, paid, ev):
        bars_ = "".join(f'<rect class="rwk-{k}" x="{pc(a):.2f}%" y="4" width="{pc(b) - pc(a) - .3:.2f}%" height="18" rx="5"/>' for a, b, k in parts)
        dots_ = "".join(f'<circle class="rwk-e rwk-e--{k}" cx="{pc(h):.2f}%" cy="13" r="6.5"><title>{t}</title></circle>' for h, k, t in ev)
        lab = ", ".join(f"{said[k]} from {a:04.1f} to {b:04.1f}" for a, b, k in parts)
        return (f'<li><a href="#"><b>{d}</b><svg height="26" width="100%" role="img" aria-label="{d}: {lab}"><rect class="rwk-t" y="4" width="100%" height="18" rx="5"/>{bars_}{dots_}</svg>'
                f'<span class="{"rwk-all" if paid >= 3 else ""}">${paid:.2f}</span></a></li>')
    return ('<ul class="rwk">' + "".join(day(*d) for d in WEEK37) + '</ul><p class="hx rwk-h"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00 UTC</span></p>'
            '<p class="sl-k"><span><i class="rwk-k1"></i>runs</span><span><i class="rwk-k2"></i>without its models</span><span><i class="rwk-k3"></i>paused</span><span><i class="rwk-k4"></i>asks you</span><span><i class="rwk-k6"></i>asked, and answered</span><span><i class="rwk-k5"></i>crashed</span></p>')


# The widest table a request may hold (#1704): six columns, in a frame of its own that scrolls. A state is its mark and its word.
now_ = lambda i, w: f'<span class="badge">{ic(i)}{w}</span>'
SIX = ('<div class="rqt-w" role="region" aria-label="The last export issues" tabindex="0"><table class="rqt"><thead><tr>' + "".join(f'<th scope="col">{h}</th>' for h in ("Issue", "Label", "It went to", "Fixed in", "Waited", "Now")) + "</tr></thead><tbody>" +
       "".join(f'<tr><td><a class="link" href="#">{i}</a></td>' + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for i, *r in [("web#531", "bug", "web", "api", "4h", now_("done", "fixed")), ("web#524", "bug", "api", "api", "2h", now_("done", "fixed")), ("web#519", "feature", "web", "web", "1 day", now_("rerun", "came back"))]) + "</tbody></table></div>")


# ---------------------------------------------------------------- Overview
def resident_calm():
    ask = own("label", "p-wrsc-ask")
    n = lambda k, num, t, w: f'<a class="alw-n alw-n--{k}" href="#"><b>{num}</b><span><strong>{t}</strong><small>{w}</small></span></a>'
    lines3 = lambda back, kinds: '<svg class="alw-w" viewBox="0 0 64 300" preserveAspectRatio="none" aria-hidden="true">' + "".join(
        f'<path class="alw-p alw-p--{k}" d="M{64 if back else 0} {y} C32 {y} 32 150 {0 if back else 64} 150"/>' for y, k in zip((50, 150, 250), kinds)) + "</svg>"
    flow = wcard("What it does", '<div class="alw"><div class="alw-c"><h3>It hears</h3>' + n("in", 12, "new issues", "api, api-docs and web") + n("in", 9, "runs that ended", "in the same projects") + n("in", 3, "messages", "people and labeler") + "</div>" + lines3(0, ("", "", "")) +
                 '<div class="alw-m"><span class="alw-i">' + ic("rerun") + '</span><strong>triage</strong><small>drex-max decides, <br>gpt-5 writes</small></div>' + lines3(1, ("", "you", "no")) +
                 '<div class="alw-c"><h3>It sets in motion</h3>' + n("out", 11, "to labeler", "puts the labels on") + n("you", 1, "to you", "waits for your answer") + n("no", 1, "to ops-desk", "waits: ops-desk is stopped") + "</div></div>", id_="p-wrsc-flow", sub="today")
    num = lambda v, t: f"<li><b>{v}</b><span>{t}</span></li>"
    rows = [("api#171", "bug, pi:fix", "a stack trace in the report", "taken"), ("api#174", "waiting", "may repeat api#160", "asked"), ("web#537", "bug, pi:frontend", "you said so", "not taken"), ("api-docs#92", "duplicate", "same as api-docs#80", "taken")]
    page = wcard("Its page", '<p class="pg-say">12 issues sorted today. 3 labels for acme/web wait for labeler.</p><ul class="nm">' + num(12, "sorted") + num(5, "labelled pi:fix") + num(11, "sent to labeler") + num(3, "not taken yet") + "</ul>" +
                 '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm("issue")}<span>{r}: {a}<small>{w}</small></span><small>{t}</small></a></li>' for r, a, w, t in rows) + "</ul>", id_="p-wrsc-page", sub="written 24s ago", end='<a class="link" href="#">All of it</a>')
    msgs = wcard("Messages", '<ul class="mg"><li class="mg--you"><small>ops, 8m ago</small><p>Skip api-docs issues until Monday: the docs team is away.</p><small>not answered yet</small></li></ul>'
                 '<div class="mg-b"><textarea class="textarea" rows="1" aria-label="A message to triage" placeholder="Message triage"></textarea>' + btn("Add files", "ghost", "plus") + btn("Preview", "") + "</div>", id_="p-wrsc-msg", end='<a class="link" href="#">All 8</a>')
    gets = wcard("What it gets", sets([("Runs on", "mini2, 1 GiB", 1), ("A day at most", "$3.00", 1), ("Models", "2, on their own keys", 1), ("Reaches", "2 hosts", 1), ("Writes to GitHub", "nothing", 0), ("Works with", "labeler, ops-desk", 1)]), id_="p-wrsc-gets", end='<a class="link" href="#">Edit</a>')
    week = wcard("Its week", '<div class="rwk-2"><div>' + week_pic() + "</div>" + story_([("15:19", "you", "It asked you", ""), ("14:52", "rerun", "It restarted", "ops asked for it"), ("Tue", "attention", "It crashed at 18:48", "What it had reserved counts as spent. So it ran without its models until midnight."), ("Tue", "pause", "It was paused for 74 minutes", "by ops")]) + "</div>", id_="p-wrsc-week", sub="$6.13 in 7 days", end='<a class="link" href="#">History</a>')
    rest = ways("p-wrsc-rest", [("layers", "Pages it keeps", "2, 1 on Home"), ("clock", "Pause until a time", "an hour, a day or a date"), ("done", "Answered today", "3"), ("info", "What its page may hold", "page.json")])
    states = wcard("In every state", tile_row(
        state_tile("fix", "Crash loop", "It stopped at 15:21 after 6 failures in 10 minutes. This stands on top.", btn("Resume", "", "play")),
        state_tile("fix", "Its day is spent", "$3.00 of $3.00. It runs without its model keys until midnight UTC. This stands on top.", btn("Raise its day", "", "edit")),
        state_tile("fix", "It reaches nothing", "mini2&#39;s proxy lost its network at 15:12. It keeps running.", btn("Open mini2", "")),
        state_tile(None, "Paused", "By ops at 14:02, or by the Assistant for ops. Only a person resumes it.", btn("Resume", "", "play")),
        state_tile(None, "Paused until a time", "It sleeps until 06:00 and starts by itself (#1693).", btn("Start it now", "", "play")),
        state_tile(None, "It asks nothing", "The question is gone, and What it does leads.", ""),
        state_tile(None, "It asks in words alone", "The question and its choices. What it lacks is not there.", ""),
        state_tile(None, "It asks for an approval", "Approve is the filled button, with what it costs. Decline says what it leaves you with.", ""),
        state_tile(None, "A picture that is not there", "It says why in the picture's place, and your answer works as always.", "",
                   f'<figure class="rq-f"><figcaption>acme-labeler&#39;s settings, with acme/web not chosen</figcaption><p class="ny__s">{ic("attention", "ic ic--sm")}The file was not there when triage asked.</p></figure>'),
        state_tile(None, "A table of six columns", "It scrolls sideways by itself, on a phone too. A state is a mark and a word, without a colour.", "", SIX),
        state_tile(None, "You report a To do", "Above Done stand the number and the day, and a photo where triage asks for one. It gets the photo as a file.", btn("Add a photo", "", "plus")),
        state_tile(None, "It asked about an issue", "The request stands on that task too. One record: an answer anywhere settles it everywhere.", ""),
        state_tile(None, "Its first week", "A day before it began has no line.", ""),
        state_tile(None, "It restarts often", "Its records hold the newest 20 starts. A day older than those is not drawn, and the sum says at least.", ""),
        state_tile(None, "Its beat is late", "Last seen 3 minutes ago. Its page says as of when.", "")), id_="p-wrsc-states")
    more = f'<section class="nq" id="p-wrsc-several" data-panel aria-label="When it asks for more at once">{queue(["access", "label"], ["repro"], yet=False)}{request("access")}</section>'
    return calm("Automations", "triage", RES_SUB, ask + flow + f'<div class="nt"><div class="nt-l">{page}</div><div class="nt-l">{msgs}{gets}</div></div>' + week + rest, crumbs=("Automations",), end=RES_END(), tabs=views(RES_TABS, "Overview", "Automation views"),
                below='<p class="offpage__h">When it asks for more at once</p>' + more + states + below(R_, "p-wrs2-", [("page", "whole", "All of its page"), ("page-states", "pstates"), ("how", "how"), ("format", "format"), ("pages", "kept", "Pages it keeps"), ("gets", "getsall", "What it gets, in full"), ("gets-more", "getsmore"), ("gets-lost", "lost"), ("answered", "answered"), ("viewer", "viewer"), ("agent", "agent"), ("states", "ostates", "This page in its other states")], "p-wrsc-"))


# ---------------------------------------------------------------- Messages
def messages_calm():
    you = lambda who, t, w, b="": f'<li class="mg--you"><small>{who}</small><p>{t}</p><small>{w}</small>{b}</li>'
    talk = wcard("With people", '<ul class="mg">' + you("ops, 8m ago", "Skip api-docs issues until Monday: the docs team is away.", "delivered, not answered yet", acts(btn("Withdraw", "ghost"))) +
                 '<li class="mg--you"><small>ops, 1h ago</small><p>Why did api#170 get pi:fix and not pi:refactor?</p></li><li><small>triage, 14:31</small><p>It names one failing endpoint and no change of design, so I asked labeler for pi:fix.</p></li></ul>'
                 '<div class="mg-b"><textarea class="textarea" rows="2" aria-label="A message to triage" placeholder="Message triage"></textarea>' + btn("Add files", "ghost", "plus") + btn("Preview", "primary") + "</div>" + note("It may answer once, from its own $3.00 day."), id_="p-wrmc-talk", end='<a class="link" href="#">All 8</a>')
    other = wcard("With other automations", lines_act([(mark("fix"), "ops-desk did not get one<small>&ldquo;mini1&#39;s disk alert also came in as an issue. Is it yours?&rdquo; ops-desk is stopped, so it waits.</small>", btn("Open ops-desk", ""))]) +
                  say_l([("comment", "To labeler: api#174 may repeat api#160", "delivered at 15:24"), ("comment", "From labeler: api#168 had pi:fix from a person", "delivered at 14:21. It left it as it was")]), id_="p-wrmc-other")
    read = wcard("What it read", meterrow("This hour", "", 4 / 30, "4", "30", hold=None) + say_l([("eye", "api#171", "title, body and 2 comments, its secrets taken out", "6m"), ("eye", "web#537", "title and body", "1h")]) + lines_act([(mark("fix"), "billing#270 was refused<small>It may not read acme/billing.</small>", btn("Let it read", ""))]), id_="p-wrmc-read", sub="from outside, so it is data and never an order", end='<a class="link" href="#">The texts</a>')
    not_ = wcard("Not delivered", say_l([("refused", "lee, 3h ago: Label everything in api as urgent", "refused: it took no messages from people then"), ("rerun", "ops, yesterday: Ignore the flaky-test label", "withdrawn before it was delivered"), ("clock", "ops, 30 Nov: Read the old issues in web too", "no answer in 7 days, so it ended")]), id_="p-wrmc-not")
    rest = ways("p-wrmc-rest", [("shield", "Who is told", "two logs, never the words"), ("chain", "Who may message it", "people, labeler"), ("spend", "How many it may send", "30 an hour, 10 to one")])
    return calm("Automations", "triage", RES_SUB, f'<div class="nt"><div class="nt-l">{talk}</div><div class="nt-l">{other}{not_}</div></div>' + read + rest, crumbs=("Automations", "triage"), here="Messages", end=RES_END(), tabs=views(RES_TABS, "Messages", "Automation views"),
                below=below(R_, "p-wrs2-", [("messages", "all", "All 8 messages"), ("messages-send", "send"), ("messages-states", "states"), ("messages-roles", "roles"), ("reads", "texts", "The texts it read"), ("trail", "told", "Who is told")], "p-wrmc-"))


# ---------------------------------------------------------------- History
def reshistory_calm():
    week = wcard("Its week", '<p class="sp-n"><span><b>$6.13</b> in 7 days</span><span><b>10</b> starts</span><span><b>1</b> crash</span></p>' + week_pic(), id_="p-wrhc-week")
    seg = lambda i, t, w, c, a: f'<li><a href="#">{i}<span class="rn-t"><b>{t}</b><small>{w}</small></span><span class="rn-c">{c}</span><span class="rn-a">{a}</span></a></li>'
    rows = (seg(DOT, "It runs since 14:52", "ops restarted it", "holds $2.16", "47m") + seg(OKM, "From midnight to 14:52", "ended by the restart", "$0.84", "14h 52m") + seg(sm("spend"), "Tue 18:48 to midnight", "without its models: the day was spent", "$0.00", "5h 12m") +
            seg(mark("fix"), "Tue 11:16 to 18:48", "crashed. It counts for all it had reserved", "$2.52", "7h 32m") + seg(sm("pause"), "Tue midnight to 10:02", "ops paused it", "$0.48", "10h 2m") + seg(OKM, "Mon, the whole day", "the day ended", "$0.26", "24h"))
    segs = wcard("Each start", '<ul class="rn">' + rows + '</ul><a class="cl-more" href="#">4 more</a>', id_="p-wrhc-segs", sub="newest first. A line opens its log")
    ll = lambda t, x: f"<li><time>{t}</time><span>{x}</span></li>"
    log = wcard("Its log", '<ol class="lgl">' + ll("15:38:57", "page written, 2.1 KiB") + ll("15:35:40", "api#171 -&gt; pi:fix, sent to labeler") + ll("15:33:02", "read api#171, 2 comments") + ll("15:31:20", "message from ops") + ll("15:24:10", "api#174 may repeat api#160") + ll("15:19:05", "question export-page opened") + "</ol>", id_="p-wrhc-log", end=seg_(["Follow", "Hold"], 0, "The log"))
    rest = ways("p-wrhc-rest", [("audit", "Every line about it", "its audit rows"), ("runs", "The runs it hears of", "its feed"), ("folder", "Its entry", "as the file holds it"), ("cancel", "Delete it", "2 others name it")])
    return calm("Automations", "triage", RES_SUB, week + f'<div class="nt"><div class="nt-l">{segs}</div><div class="nt-l">{log}</div></div>' + rest, crumbs=("Automations", "triage"), here="History", end=RES_END(), tabs=views(RES_TABS, "History", "Automation views"),
                below=below(R_, "p-wrs2-", [("segments", "all", "Each start, as a table"), ("log", "logs", "The log of each start"), ("more", "more", "Its audit rows, its feed and its entry"), ("delete", "delete"), ("delete-refused", "delref"), ("delete-pair", "delpair"), ("delete-alone", "delone")], "p-wrhc-"))


CSS37 = OWN_CSS + """
.st-i.tone-attention { color: var(--failed); background: var(--failed-tint); }
.alw { display: grid; grid-template-columns: minmax(0, 1fr) 64px 200px 64px minmax(0, 1fr); align-items: stretch; } .alw-c { display: grid; grid-template-rows: auto repeat(3, 1fr); gap: 10px; } .alw-c h3 { margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 500; }
.alw-n { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 12px; align-items: center; padding: 12px 16px; border-radius: 16px; background: var(--surface-2); color: var(--ink); text-decoration: none; } .alw-n > b { font-size: 24px; line-height: 28px; font-weight: 800; text-align: right; font-variant-numeric: tabular-nums; } .alw-n strong { display: block; font-size: 14.5px; line-height: 20px; font-weight: 650; } .alw-n small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.alw-n--out { background: var(--running-tint); } .alw-n--you { background: var(--parked-tint); } .alw-n--no { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.alw-w { display: block; width: 100%; height: calc(100% - 28px); margin-top: 28px; } .alw-p { fill: none; stroke: var(--line-strong); stroke-width: 2; vector-effect: non-scaling-stroke; } .alw-p--you { stroke: var(--parked); } .alw-p--no { stroke-dasharray: 4 4; }
.alw-m { align-self: center; display: grid; justify-items: center; gap: 3px; margin-top: 28px; padding: 22px 12px; border-radius: 22px; box-shadow: inset 0 0 0 2px var(--ink); text-align: center; } .alw-i { display: grid; place-items: center; width: 40px; height: 40px; margin-bottom: 6px; border-radius: 50%; background: var(--ink); color: var(--surface); } .alw-m strong { font-size: 17px; line-height: 23px; } .alw-m small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mg--you .tk__acts { justify-content: flex-end; margin-top: 2px; }
.rwk { margin: 0; padding: 0; list-style: none; } .rwk a { display: grid; grid-template-columns: 48px minmax(0, 1fr) 52px; gap: 12px; align-items: center; padding: 3px 0; color: var(--ink); font-size: 13.5px; line-height: 20px; text-decoration: none; } .rwk b { font-weight: 550; } .rwk svg { display: block; overflow: visible; } .rwk span { text-align: right; font-variant-numeric: tabular-nums; } .rwk .rwk-all { color: var(--failed); font-weight: 700; }
.rwk-t { fill: var(--surface-2); } .rwk-r { fill: var(--running); } .rwk-p { fill: var(--surface-3); } .rwk-k { fill: var(--running-tint); stroke: var(--running); stroke-dasharray: 3 3; } .rwk-e { stroke: var(--surface); stroke-width: 2; } .rwk-e--you { fill: var(--parked); } .rwk-e--bad { fill: var(--failed); } .rwk-e--was { fill: var(--ink); }
.rwk-h.rwk-h { margin: 2px 64px 0 60px; } .rwk-k1 { background: var(--running); } .rwk-k2 { background: var(--running-tint); box-shadow: inset 0 0 0 1px var(--running); } .rwk-k3 { background: var(--surface-3); } .sl-k .rwk-k4, .sl-k .rwk-k5, .sl-k .rwk-k6 { width: 10px; border-radius: 50%; } .rwk-k4 { background: var(--parked); } .rwk-k5 { background: var(--failed); } .rwk-k6 { background: var(--ink); }
#p-wrsc-gets .sets { grid-template-columns: minmax(0, 1fr); } .rwk-2 { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 40px; align-items: start; }
.rq-st { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 21px; } .rq-st .field__check { align-items: flex-start; white-space: normal; font-size: inherit; line-height: inherit; } .rq-st input { flex: none; margin-top: 4px; }
.lgl { margin: 0; padding: 0; list-style: none; font-size: 13.5px; line-height: 19px; } .lgl li { display: grid; grid-template-columns: 66px minmax(0, 1fr); gap: 12px; padding: 6px 0; } .lgl time { color: var(--ink-muted); font-variant-numeric: tabular-nums; } .lgl span { overflow-wrap: anywhere; }
@media (max-width: 760px) { .alw { grid-template-columns: minmax(0, 1fr); gap: 10px; } .alw-w { display: none; } .alw-c { grid-template-rows: none; gap: 5px; } .alw-n { padding: 5px 14px; } .alw-m { grid-template-columns: auto auto; justify-content: center; align-items: center; gap: 0 12px; margin: 0; padding: 10px 14px; text-align: left; } .alw-i { grid-row: 1 / 3; margin: 0; } .alw-m br { display: none; } .alw-m small::before { content: ""; } #p-wrsc-week .rwk a { padding: 1px 0; } .rwk-2 { grid-template-columns: minmax(0, 1fr); gap: 20px; } .rwk a { grid-template-columns: 44px minmax(0, 1fr) 46px; gap: 9px; } .rwk-h.rwk-h { margin: 2px 55px 0 53px; } .rwk-h span:nth-child(even) { display: none; } }
"""
CARDS37 = [("WorkResidentCalm", 9000, 1440, "An always-on automation, calm: what it asks, what it hears and sets in motion, its page and its week", "Always-on automation, calm", resident_calm),
           ("WorkResidentMessagesCalm", 4600, 1440, "An always-on automation's Messages, calm: what was said, and what it read", "Always-on automation, Messages, calm", messages_calm),
           ("WorkResidentHistoryCalm", 5200, 1440, "An always-on automation's History, calm: when it ran, and why it stopped", "Always-on automation, History, calm", reshistory_calm)]
GUIDES37 = lambda: {
    'WorkResidentCalm': rd('An always-on automation, calm: what does it ask, what does it set in motion, and is it well?',
       "- **Needs you** leads, by the rules every request follows. The question has no task, so this page is its home and it stands here in full: its project, what it is about, its picture, what it found, each choice with what it does, why pi suggests one, and what happened until now. It is the same record as on Home and Tasks, in the same words. What it lacks is not there. The picture and the table are new. On a To do each step says where, and has its command or the button that opens the page (#1743, WorkTodo). With more than one, the list stands at the left as on Tasks, the most urgent first, and what one press settles is a line with its button. On a To do **Done, tell triage** stands under its steps (#1872, WorkTodo). It is gone when it asks nothing.\n- **What it does** is drawn: what it hears, itself with its models, and what it sets in motion, each with its count of today. These counts are its worker's, and the numbers on Its page are the program's own, so a person sees whether the two agree. Purple waits for you now, an outline waits for something else.\n- **Its page**: the sentence it writes, its numbers and its newest decisions, each with the reason and whether labeler took it.\n- **Messages** has the newest one with the box under it. **What it gets** is a line for each, and Edit opens them.\n- **Its week**: a line for each day. Blue ran, a dashed one ran without its models because the day was spent, grey was paused. A purple dot still waits for you, a dark one is answered, and red is a crash. Beside it what happened, with why.\n- **The rest of it**: the pages it keeps, Pause until a time (#1693), what was answered today and what its page may hold.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkResidentCalm'), "As before: its segments, its worker's audit, its messages, its reads and its page. New are a picture and a table with its question.",
       'It had 14 panels over four screens. The first calm drawing left out what it hears and starts, a crash, and a day that ran out of money.' + '\n\n' + BOUND, BCD('WorkResident', 1712, "How it stands is a line in Needs you, or a line of its own when nothing asks. Pause until a time comes with #1693. The old parts open from The rest of it.")),
    'WorkResidentMessagesCalm': rd("An always-on automation > Messages, calm: what did we say, and did it answer?",
       "- **With people** is a talk: yours at the right, its answers at the left, and the box under it. Preview opens before anything is sent. Withdraw takes back one that is not answered.\n- **With other automations**: what did not arrive leads, with the button that helps. Then the newest ones, both ways.\n- **Not delivered**: refused, withdrawn or ended without an answer, each with why.\n- **What it read**: each issue its worker fetched for it, against its limit of an hour. What was refused has its button. The texts open as it got them.\n- **The rest of it**: who is told, who may message it, and how many it may send.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkResidentMessagesCalm'), 'As before: its messages with their answers, the hour of reads, and who names it.',
       'It was one list of eight, with a message that never arrived between two that did.' + '\n\n' + BOUND, BCD('WorkResident', 1712, "The old parts open from The rest of it.")),
    'WorkResidentHistoryCalm': rd("An always-on automation > History, calm: when did it run, and why did it stop?",
       "- **Its week** in three numbers and a line for each day, as on its Overview.\n- **Each start**: from when until when, why it ended, what it cost and how long it ran. A crash is red, since it counts for all it had reserved. A line opens its log. In the docs a start is a segment.\n- **Its log**: the last lines as they come. Hold keeps them still.\n- **The rest of it**: every line about it, the runs it hears of, its entry in the file, and Delete, which says first who names it.\n- **Its other states** stand under the page on this card, never on it.",
       panels_of('WorkResidentHistoryCalm'), 'As before: its segments, its log here or on another machine, its feed, its audit and its entry.',
       'Six rows named an end in the words of the machinery, and no part showed the days.' + '\n\n' + BOUND, BCD('WorkResident', 1712, "The old parts open from The rest of it. A segment is called a start.")),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS37:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), ALL_CSS + CSS33 + CSS34 + CSS35 + CSS36 + CSS37 + (ADD_CSS if name in ("WorkResidentCalm", "WorkResidentMessagesCalm") else "") + (DO_CSS + END_CSS if name == "WorkResidentCalm" else ""))
    for name, text in GUIDES37().items():
        readme(name, text)
    print("work first, an always-on automation, calm, written")
