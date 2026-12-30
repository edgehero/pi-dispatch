"""Work first (#1352): the page of a machine, calm (#1675), 27 Dec.

It answers one question: can this machine work, and what is on it? What is wrong leads, each with its button. Then its slots, drawn: a
person sees what runs, what is held and what is free without reading a table. Room, disk and the week are a bar or a picture each. The
rest is a line that opens in place, and opens the same part that WorkHost draws today, so nothing is written twice."""
import re
from gen_work28 import *
from gen_work21 import host_page, week_chart
from gen_work16 import disk_bar, disk_key, TOTAL, OTHER, OURS, MAY, FREE

OLD_HOST = host_page()


def old_(id_, new, title, drop=()):
    """A part as WorkHost draws it (gen_work21.py), under the name its line has here."""
    s = re.search(r'<section class="wf-card[^"]*" id="' + id_ + r'" data-panel>.*?</section>', OLD_HOST, re.S)[0]
    for d in drop:
        assert d in s, (id_, d[:60])
        s = s.replace(d, "")
    return re.sub(r"<h2>.*?</h2>", f"<h2>{title}</h2>", s.replace(f'id="{id_}"', f'id="{new}"'), count=1)


def slot_tiles(rows):
    """Its slots as they are now. kind: run, held or free. A slot is a place for one job."""
    return '<ul class="mslot">' + "".join(f'<li class="mslot__s mslot__s--{k}"><a href="#"><small>{top}</small><b>{t}</b>{f"<span>{s}</span>" if s else ""}</a></li>' if k != "free" else
                                      f'<li class="mslot__s mslot__s--free"><span class="mslot__f"><small>{top}</small><b>{t}</b></span></li>' for k, top, t, s in rows) + "</ul>"


def worked_on(rows):
    """The hours its jobs ran, by project. One colour, since the project has its name."""
    top = max(r[1] for r in rows)
    return '<ul class="hp" aria-label="Hours its jobs ran, by project">' + "".join(f'<li>{ptag(p)}<svg class="mb" height="8" aria-hidden="true"><rect class="mb__t" width="100%" height="8" rx="4"/><rect class="mb__f--run" width="{h / top * 100:.0f}%" height="8" rx="4"/></svg><b>{t}</b></li>' for p, h, t in rows) + "</ul>"


def machine_calm():
    look = wcard("Needs a look", lines_act([
        (mark("fix"), "Its network proxy is down since 14:02<small>Jobs that need the network are refused before they spend, as billing#260 was.</small>", btn("Start the proxy", "", "play")),
        (mark("fix"), "It runs with older settings<small>Its memory budget was changed after its worker started.</small>", btn("Restart", "", "rerun")),
        (mark("fix"), "1 slot is held by a job that ended<small>Its container was not seen to stop, 9 minutes ago.</small>", btn("Free the slot"))]), id_="p-whc-look")
    jobs = wcard("Jobs on build3", slot_tiles([("run", f'{ptag("billing")} working, 41m', "Usage metering for exports", "Running the tests"), ("held", "held, 9m", "A job that ended", ""), ("free", "free", "Room for one job", "")]) +
                 lines([(mark("ask"), f'{ptag("api")} Which date format', "waits for your answer, 2h", ""), (sm("queue"), f'{ptag("api")} Retry exports on HTTP 429', "in line, 4m", "")]), id_="p-whc-jobs", help_="Slot", end='<a class="link" href="#">Open the list</a>')
    room = wcard("Room", meterrow("Memory", "promised to jobs", 16 / 24, "16", "24 GiB", hold=None) + meterrow("CPU", "promised to jobs", 8 / 12, "8", "12 cores", hold=None), id_="p-whc-room", cls="whc-room", end='<a class="link" href="#">How it is set</a>')
    keeps = OURS - MAY
    disk = wcard("Disk", f'<div class="dk"><p class="wdk-n"><b>{FREE} GB free</b> of {TOTAL} GB</p>' + disk_bar([("other", OTHER), ("keep", keeps), ("may", MAY), ("free", FREE)], f"{OTHER} GB of other files, {keeps} GB that pi-dispatch keeps, {MAY} GB it may remove, {FREE} GB free") +
                 disk_key([("other", OTHER, "other files"), ("keep", keeps, "stays"), ("may", MAY, "can go")]) + "</div>", id_="p-whc-disk", end='<a class="link" href="#">What fills it</a>' + btn("Free space now", "", "clock"))
    chart = week_chart(3).split('<p class="wf-sys__l hw-key">')[0]
    week = wcard("Last 7 days", '<p class="hs"><span><b>1.3 of 3</b> slots in use</span><span><b>6m</b> wait for one</span></p>' + chart + '<p class="hx"><span>7 days ago</span><span>now</span></p>' + worked_on([("billing", 19.7, "19h 40m"), ("api", 6.1, "6h 05m"), ("web", 2.2, "2h 10m")]), id_="p-whc-week", end='<a class="link" href="#">In numbers</a><a class="link" href="#">Every machine</a>')
    rest = ways("p-whc-rest", [(mark("fix"), "Doctor", "1 check fails, 1 warns"), ("box", "Where jobs run here", "podman, checked"), ("queue", "Who takes its jobs", "both lines are served"), ("terminal", "Kept sandboxes", "2, for 24 hours each"), ("tag", "Labels and versions", "arch:amd64, big-disk"),
                               ("rerun", "Upgrade to 5.9.0", "it runs 5.6.1"), ("beat", "Health probes", "error-rate"), ("edit", "Rename or retire", "")])
    # under the line: the same parts, opened
    full = old_("p-who-jobs", "p-whc-list", "Open the list opens this")
    fix = wcard("Its network proxy is down since 14:02, opened", props([("Since", "14:02"), ("Refused so far", "billing#260. It is not tried again by itself"), ("What the doctor saw", f'no answer on {code("127.0.0.1:3128")}')])  + do_([step_("Or start it on build3 itself", ("terminal", "On build3, in Terminal"), cmd_("npx pi-dispatch egress-proxy"), tick=False)]) +
                acts(btn("Start the proxy", "primary", "play")) + note("A restart of the proxy cuts the connections of running jobs."), id_="p-whc-proxy")
    restart = old_("p-who-restart", "p-whc-restart", "Restart opens this")
    pause = old_("p-who-pause", "p-whc-pause", "Pause its own queue opens this")
    rund = old_("p-who-run", "p-whc-run", "Run doctor opens this")
    opened = cols2_(old_("p-who-room", "p-whc-room-open", "How it is set, opened") + old_("p-who-labels", "p-whc-labels", "Labels and versions, opened") + old_("p-who-doctor", "p-whc-doctor", "Doctor, opened"),
                    old_("p-who-week", "p-whc-week-open", "In numbers, opened") + old_("p-who-probes", "p-whc-probes", "Health probes, opened") + old_("p-who-kept", "p-whc-kept", "Kept sandboxes, opened"))
    help_ = wcard("Behind the ?", says([(sm("box"), "What a slot is", "Room for one job at a time. How many there are is set in Settings.", ""), (sm("parked"), "Why a question holds no slot", "Its sandbox sleeps. It keeps its memory, until you answer or the disk is nearly full.", ""),
                                         (sm("info"), "What promised means", "What jobs may use at most, not what they use now.", "")]), id_="p-whc-help")
    away = wcard("When build3 does not answer", '<p class="pg-say">No sign of build3 since 14:20</p><p class="ask1__t">It leads the page, and System and Home say so too. What was on it:</p>' + lines_act([
        (gmark("line"), f'{ptag("billing")} Usage metering for exports<small>It was at work. It goes on by itself from 14:19, once build3 is back.</small>', btn("Start again on mini1", "ghost", "rerun")),
        (gmark("line"), f'{ptag("billing")} Invoices as PDF<small>In line for build3 alone. It waits.</small>', ""),
        (gmark("work"), f'{ptag("api")} Retry exports on HTTP 429<small>In line for any machine. mini1 took it over.</small>', "")]) +
        '<h3 class="wf-h3">What to try, on build3 itself</h3>' + do_([step_("See that it is on, and on your network", ("box", "At build3"), hand=True, tick=False), step_("Look at its worker", ("terminal", "On build3, in Terminal"), cmd_("pi-dispatch service status"), "It says whether it runs, and which file starts it.", tick=False), step_("Start it again", ("terminal", "On build3, in Terminal"), cmd_("pi-dispatch service restart"), "This page says so within a minute.", tick=False)], count=False) +
        acts(btn("Look again", "", "rerun"), btn("Move Invoices as PDF", "ghost", "chev-r"), btn("It is gone for good", "ghost", "cancel")) + note("It is gone for good opens Retire: what is still bound to it, and what becomes of each."), id_="p-whc-away")
    back = wcard("Once it is back", '<p class="pg-say">build3 is back since 15:02</p><p class="ask1__t">It was away for 42 minutes. Its 2 tasks go on, Usage metering from 14:19. One minute of work is done again.</p>' + acts(btn("Open Usage metering", "", "chev-r"), btn("Run doctor", "ghost", "doctor")), id_="p-whc-back")
    msg = wcard("The message on your phone", phm([("build3 does not answer", "1 task stopped, 1 waits for it.", "14:30"), ("build3 is back", "Both go on.", "15:02")]) + note("Another machine sends it, 10 minutes after the last sign of life, and only where work waits. It opens this page. With one machine nobody is left to send it."), id_="p-whc-msg")
    was = "Its worker beats, its queues are served and doctor found nothing that fails."
    states = old_("p-who-states", "p-whc-states", "In every state")
    assert was in states
    states = states.replace(was, "The first panel is gone, and its slots lead. " + was)
    return calm("System", "build3", "Linux build box in the office", look + jobs + cols2_(week, room + disk) + rest, crumbs=("System", "Fleet"), tabs=views(["Overview", "Settings"], "Overview", "Machine views"),
                end=btn("Run doctor", "", "doctor", sm=False) + btn("Pause its own queue", "", "pause", sm=False),
                below=away + cols2_(msg, back) + full + cols2_(fix + help_, restart) + opened + '<div class="dk">' + old_("p-wdk-now", "p-whc-disk-open", "What fills it, opened") + "</div>" + old_("p-who-venues", "p-whc-venues", "Where jobs run here, opened") + cols2_(pause, rund) + states)


CSS29 = """
.mslot { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 4px 0 8px; padding: 0; list-style: none; } .mslot a, .mslot__f { display: grid; gap: 3px; align-content: start; min-height: 92px; padding: 14px 16px; border-radius: 16px; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .mslot small { color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .mslot span:not(.wf-ptag) { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mslot__s--run a { background: var(--running-tint); } .mslot__s--held a { background: var(--attention-tint); } .mslot__s--free .mslot__f { border: 1.5px dashed var(--line-strong); } .mslot__s--free b { color: var(--ink-muted); font-weight: 500; }
.dk .wdk-keep { fill: var(--ink); } .dk .wdk-may { fill: var(--ink-muted); opacity: .55; } .dk .wdk-other { fill: var(--surface-3); } .dk .wdk-dot--keep { background: var(--ink); } .dk .wdk-dot--may { background: var(--ink-muted); opacity: .55; box-shadow: none; } .dk .wdk-dot--other { background: var(--surface-3); } .dk .wdk-key { margin-bottom: 0; }
.hs { display: flex; flex-wrap: wrap; gap: 4px 26px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 24px; } .hs b { color: var(--ink); font-size: 19px; } .hx { display: flex; justify-content: space-between; margin: 6px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .calm .hw { margin-top: 18px; } .dk .wdk-n { margin-bottom: 10px; }
.hp { display: grid; gap: 9px; margin: 18px 0 0; padding: 16px 0 0; border-top: 1px solid var(--line); list-style: none; } .hp li { display: grid; grid-template-columns: 74px minmax(0, 1fr) 62px; gap: 14px; align-items: center; font-size: 13px; line-height: 18px; } .hp b { text-align: right; } .hp .wf-ptag { justify-self: start; } .hp .mb { display: block; width: 100%; } .hp .mb__t { fill: var(--surface-3); } .hp .mb__f--run { fill: var(--running); }
@media (max-width: 760px) { .mslot { grid-template-columns: minmax(0, 1fr); gap: 8px; } .mslot a, .mslot__f { min-height: 0; padding: 11px 14px; } }
"""
README29 = {
    "WorkHostCalm": rd("System > Fleet > a machine, calm: can it work, and what is on it?",
                       "- **Needs a look** leads: each thing that keeps it from work or will soon, with what it stops and one button. Its worker carries the button out (#1293). A line opens what doctor saw and the command for the machine itself.\n"
                       "- **Jobs on it** draws its slots: what works there and for how long, what is held by a job that ended, and what is free. A question that waits for you holds no slot, so it stands under them with what is in line. Open the list has every attempt, with Cancel and Remove.\n"
                       "- **Room**: memory and CPU promised to jobs, a bar each. How it is set opens the split over jobs, paused, leftover and free.\n"
                       "- **Disk** (#1422): how much is free, and one bar for other files, what stays, what can go and what is free. What fills it opens the table by kind, and Free space now its preview.\n"
                       "- **Last 7 days**: slots in use by six hours, with the most at once, time without history, and the hours its jobs ran by project. In numbers opens the rest.\n"
                       "- **The rest of it** is a line for each part that is fine or seldom needed: Doctor, Where jobs run here, Who takes its jobs, Kept sandboxes, Labels and versions, the upgrade, Health probes, Rename or retire (WorkHostRetireCalm). A line opens in place, and shows the part in full.\n"
                       "- **Run doctor** and **Pause its own queue** stand on top, as today. **Settings** is WorkHostSettingsCalm.\n"
                       "- **On a phone** the slots stand under each other, and the order stays.\n"
                       "- **When it does not answer (#1734)** the page opens on that: since when, what was on it with what becomes of each, and what to try on the machine itself. A run that has a checkpoint waits for this machine and goes on by itself, since only this machine holds it. A job for any machine goes to another one. **Once it is back** the page says how long it was away and what goes on. Another machine sends a message for both, only where work waits.\n"
                       "- **A command to run on the machine** stands there whole, with Copy and where to run it (#1743).\n"
                       "- **Its other parts and states** stand under the page on this card, never on it.",
                       ["p-whc-look", "p-whc-jobs", "p-whc-room", "p-whc-disk", "p-whc-week", "p-whc-rest", "p-whc-list", "p-whc-proxy", "p-whc-more", "p-whc-restart", "p-whc-help", "p-whc-room-open", "p-whc-week-open", "p-whc-labels", "p-whc-probes", "p-whc-doctor", "p-whc-kept", "p-whc-disk-open", "p-whc-venues", "p-whc-pause", "p-whc-run", "p-whc-states"],
                       "As before: the machine's registry row with its budget, its disk, its venues and the state of each queue consumer, its running and waiting jobs, its capacity history, the disk record, the kept sandboxes and doctor's published result. New here: the hours its jobs ran, by project, from the same history.",
                       "A person opens a machine because work stopped, or to see how full it is. The page had 10 panels and 940 words, and the slots, the room and the disk were read out of tables.\n\n" + BOUND, BCD("WorkHost", 1715, "Who takes its jobs (`p-whc-takers`) is a part of its own, and `p-whc-head` is the two buttons at the title. Its disk opens as a page of its own (WorkDiskCalm). While it does not answer, that panel stands in the place of Needs a look and of its jobs (#1734). The previews open where they were asked for.")),
}
CARDS29 = [("WorkHostCalm", 5200, 1440, "System > Fleet > a machine, calm: what is wrong, what runs in its slots, its room, its disk and its week", "A machine, calm", machine_calm)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS29:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + CSS29 + PHM_CSS + DO_CSS)
        if name in README29:
            readme(name, README29[name])
    print("work first, a machine, calm, written")
