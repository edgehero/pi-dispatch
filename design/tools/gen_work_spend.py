"""Work first (#1352): what Spend's four pages hold below the first screen, 24 Dec (#1361).

WorkSpend and WorkSpendViews draw the numbers a person looks at first. These four draw the rest of each page, in the same frame:
- WorkSpendDetail: Spend's range and projects, the caps and a lost counter, today, sizes, flows, models, plans, what if.
- WorkSpendSplit: the budget split's rows, its history, priorities, the envelope, and the portfolio manager.
- WorkSpendCapacity: the machines, hour by hour.
- WorkSpendBreakdown: daily money, every table, what if per flow, and the plans form.
The rules of the drawings are bundle.css's own ("Spend's views"), so none of these cards carries a style for them."""
from gen_work17 import *

BUILT_ = "**Built by #1361.** A part of Spend, so the console gains no page."
RANGES = ["24 hours", "7 days", "30 days", "90 days", "Month to date"]


def seg(names, cur, label):
    return f'<div class="seg" role="group" aria-label="{label}">' + "".join(f'<button aria-pressed="{"true" if n == cur else "false"}">{n}</button>' for n in names) + "</div>"


def controls(ranges=True, projects=True):
    return '<div class="sp-controls">' + (seg(RANGES, "7 days", "Range") if ranges else "") + (seg(["All projects", "api", "web", "billing"], "All projects", "Projects") if projects else "") + "</div>"


def field(label, inner, hint="", cls=""):
    return f'<label class="field{(" " + cls) if cls else ""}"><span class="field__l">{label}</span>{inner}{f"<span class=field__hint>{hint}</span>" if hint else ""}</label>'


def text(value="", kind="text"):
    return f'<input class="input" type="{kind}" value="{value}">'


def pick(*options):
    return '<select class="select">' + "".join(f"<option>{o}</option>" for o in options) + "</select>"


def check(label, on=False):
    return f'<label class="field__check"><input type="checkbox"{" checked" if on else ""}>{label}</label>'


def days_svg(days, cap, held):
    """Paid by day: a bar, today's held money on top of it, the day cap across, and what merged under each day."""
    top, n, out = max([cap] + [v for _, v, _ in days]), len(days), []
    y = 178 - cap / top * 150
    out.append(f'<line class="sp-cap" x1="0" x2="100%" y1="{y:.0f}" y2="{y:.0f}"/><text class="sp-ll" x="100%" y="{y - 7:.0f}" text-anchor="end">day cap ${cap:.2f}</text><line class="sp-base" x1="0" x2="100%" y1="178" y2="178"/>')
    for i, (d, v, m) in enumerate(days):
        h, x, mid = v / top * 150, (i + .18) / n * 100, (i + .5) / n * 100
        up = held / top * 150 if i == n - 1 else 0
        out.append(f'<rect class="sp-bar" x="{x:.1f}%" y="{178 - h:.0f}" width="{64 / n:.1f}%" height="{h:.0f}" rx="7"/>')
        if up:
            out.append(f'<rect class="sp-held" x="{x:.1f}%" y="{178 - h - up:.0f}" width="{64 / n:.1f}%" height="{up:.0f}" rx="7"/>')
        out.append(f'<text class="sp-v" x="{mid:.1f}%" y="{170 - h - up:.0f}" text-anchor="middle">${v:.2f}</text><text class="sp-d" x="{mid:.1f}%" y="196" text-anchor="middle">{d}</text><text class="sp-d sp-d--ok" x="{mid:.1f}%" y="211" text-anchor="middle">{m} <tspan class="sp-w">merged</tspan></text>')
    return f'<svg class="sp-chart" height="216" role="img" aria-label="Paid and merged by day">{"".join(out)}</svg>'


def rows_(items):
    """A name, a bar as wide as its share, its money; dashed, what a plan's runs come to at list price."""
    big = max(max(a, b) for _, _, a, b, _ in items)
    return '<ul class="sp-rows">' + "".join(
        f'<li class="sp-row"><span><b>{n}</b><small>{s}</small></span><svg class="sp-chart" height="12" aria-hidden="true"><rect class="sp-row__bed" width="100%" height="12" rx="6"/>'
        f'<rect class="sp-row__fill" width="{a / big * 100:.0f}%" height="12" rx="6"/>{f"""<rect class="sp-row__list" x="1" y="1" width="{b / big * 98:.0f}%" height="10" rx="5"/>""" if b else ""}</svg><b>{v}</b></li>' for n, s, a, b, v in items) + "</ul>"


def key(*items):
    return '<p class="keyrow">' + "".join(f'<span><i class="{c}"></i>{t}</span>' for c, t in items) + "</p>"


# ---------------------------------------------------------------- WorkSpendDetail
def detail_page():
    days = [("Thu", 11.90, 4), ("Fri", 9.10, 3), ("Sat", 2.20, 0), ("Sun", 1.40, 1), ("Mon", 12.80, 5), ("Tue", 14.20, 6), ("Wed", 15.04, 5)]
    chart = wcard("Paid in the last 7 days, by day", days_svg(days, 25.0, 4.0) +
                  key(("sp-k", "Paid"), ("sp-k sp-k--held", "Held for jobs that run now")).replace("</p>", '<span class="sp-nw">Under each day: how many were merged</span></p>') +
                  fold("Each day in numbers", props([(d, f"${v:.2f}, {m} merged") for d, v, m in days])) +
                  note("Dollars billed. A run on a plan bills nothing and is not in a bar. ≥ means at least this much, ~ means estimated."), id_="p-wsp-days")
    caps = wcard("Caps", banner("failed", "attention", "This week&#39;s spend counter was lost", "Valkey holds $4.10. The machines&#39; own runs come to $66.64, so the weekly cap lets too much start.", btn("Put it back", "primary", "rerun"), small=True) +
                 "".join(meterrow(*r) for r in [("Paid today", "deployment", .6, "$15.04", "$25.00"), ("Paid this week", "deployment", .03, "$4.10", "$120.00"), ("Paid this month", "deployment", .41, "$205.10", "$500.00"),
                                                ("Jobs today", "new starts stop at 80%", .46, "46", "100"), ("Tokens today", "", .22, "4.4M", "20M"), ("api, a week", "its own limit", .45, "$18.20", "$40.00")]) +
                 note("Held money counts. At Full another job waits; nothing that runs is stopped.") +
                 fold("If Valkey lost its history", '<p class="wf-say">After a flush or a restore Valkey no longer knows what was spent, and a cap opens again. Each machine adds up its own runs, and you see the sum before anything is written. A counter is only ever raised.</p>' + acts(btn("Check today&#39;s counter", "", "rerun"), btn("Check this month&#39;s counter", "", "rerun"))), id_="p-caps", end='<a class="link" href="#">Edit caps</a>')
    ask_ = wcard("Before a counter goes up", confirm("safe", "Raise this week&#39;s spend counter from $4.10 to $66.64", [
        "mini1: $41.20 from 88 runs, and $4.00 for jobs that have not ended", "build3: $21.44 from 31 runs",
        "The weekly cap of $120.00 then has $53.36 left until 2026-12-28 00:00 UTC",
        "This is the least that was spent. A machine that is not in this list is not in it"], "a counter is not lowered from here", "Raise it to $66.64", undoable=False) +
        note("It refuses, and names the machine, where one is off, did not answer or could not read some of its runs.") +
        banner("failed", "attention", "This week&#39;s spend counter was lost", "Valkey holds $4.10. The machines&#39; own runs come to $66.64, so the weekly cap lets too much start. This page cannot put it back: vera on mini1 is always on and pays from the same counter, and no run record says how much. Lower the cap until it resets, or raise the counter by hand, as docs/costs.md says under When a counter resets.", small=True) +
        note("With an always-on automation that has a day hold there is no button, paused or not: it could only refuse."), id_="p-wsd-restore")
    today = wcard("Today", props([("Paid, in runs that ended", "$11.04"), ("Held for 2 running jobs", "$4.00"), ("In the counter and in neither", "$0.00"), ("This week", "$66.64 of $120.00"), ("Tokens", "4.4M of 20M"), ("A paid run, on average", "$0.36, 30 runs in 24 hours")]) +
                  fold("How these add up", note("The counter holds what ended runs were charged and what running jobs hold. Held money comes from the jobs themselves, never from what is left over.")), id_="p-wsp-today")
    sizes = wcard("Job sizes", '<svg class="sp-chart" height="150" role="img" aria-label="Paid runs by cost, up to the job cap">' + "".join(
        f'<rect class="sp-hbin" x="{i * 12.1 + 1:.1f}%" y="{120 - h}" width="9.5%" height="{h}" rx="4"/><text class="sp-v" x="{i * 12.1 + 5.7:.1f}%" y="{113 - h}" text-anchor="middle">{c}</text>' for i, (h, c) in enumerate([(90, 14), (62, 9), (34, 5), (20, 3), (14, 2), (7, 1), (7, 1), (0, 0)])) +
        '<line class="sp-base" x1="0" x2="100%" y1="120" y2="120"/><line class="sp-cap" x1="99%" x2="99%" y1="10" y2="120"/><text class="sp-ll" x="98%" y="10" text-anchor="end">job cap $2.00</text><text class="sp-d" x="0" y="140">$0.00</text><text class="sp-d" x="98%" y="140" text-anchor="end">$2.00</text></svg>' +
        note("The largest run paid $1.62. Each run holds its cap before it starts."), id_="p-sizes", end='<a class="link" href="#">Change the job cap</a>', sub="paid runs")
    flows = wcard("By skill", rows_([("fix", "28 runs", 34.4, 0, "$34.40"), ("frontend-fix", "31 runs", 5.2, 0, "$5.20"), ("review", "40 runs, on a plan", 0, 21, "$0.00")]) + note("Dashed: what plans carried, at list price."), id_="p-byflow")
    models = wcard("By model", rows_([("qwen3-coder", "openrouter", 27.4, 0, "$27.40"), ("deepseek-v3.2", "openrouter", 9.9, 0, "$9.90"), ("claude-sonnet-5-5", "on Claude Max", 0, 61, "$0.00")]), id_="p-bymodel")
    plan = wcard("Paid and on plans", wt([("Model", False), ("How", False), ("Runs", True), ("Paid", True), ("At list price", True)], [
        ["qwen3-coder", "paid", "14", "$6.10", ""], ["claude-sonnet-5-5", "on Claude Max", "22", "$0.00", "$14.20"]]), id_="p-plan", sub="last 24 hours")
    what = wcard("What if", '<div class="sp-form">' + field("Model", text("moonshotai/kimi-k2")) + field("Which runs", pick("Last 24 hours", "This week")) + acts(btn("Estimate", "primary")) + "</div>" +
                 '<p class="wf-say">The same 30 runs on moonshotai/kimi-k2 would have cost about <b>$7.90</b> instead of <b>$10.80</b>.</p>' +
                 props([("Runs it could price", "28 of 30"), ("Rates of", "pi-ai 1.11.0")]) + note("From token counts and list prices. A cheaper model can take more turns or fail more often."), id_="p-whatif")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Records not whole", "The history starts on 20 Dec, or a machine keeps its own. Every sum that needs more says ≥.", ""),
        state_tile("fix", "Not read", "Each number is not known, never $0.00. One sentence says what did not answer.", ""),
        state_tile(None, "No daily cap", "Today shows what was paid, and no cap line.", ""),
        state_tile(None, "A project is picked", "Every number is that project&#39;s. A cap it has none of is the deployment&#39;s, and says so.", ""),
        state_tile(None, "As a viewer", "Every number. No button.", "")), id_="p-wsd-states")
    inner = (head("Spend", "What was paid, what the plans carried, and what it delivered") + subtabs(SYSTEM_TABS["Spend"], "Spend", "Spend views") + controls() + cols2_(chart, caps) + ask_ +
             cols2_(today + flows + plan, sizes + models + what) + states)
    return wshell("Spend", ["System", "Spend"], inner)


# ---------------------------------------------------------------- WorkSpendSplit
def bar(alloc, spent, floor):
    big = 45
    return (f'<svg class="al-bar" height="22" role="img" aria-label="paid ${spent:.2f} of ${alloc:.2f}"><rect class="al-bar__alloc" x="0" y="3" width="{alloc / big * 100:.0f}%" height="16" rx="8"/>'
            f'<rect class="al-bar__spent{" al-bar__spent--over" if spent > alloc else ""}" x="0" y="3" width="{spent / big * 100:.0f}%" height="16" rx="8"/><line class="al-bar__floor" x1="{floor / big * 100:.0f}%" x2="{floor / big * 100:.0f}%" y1="0" y2="22"/></svg>')


def split_page():
    r = lambda p, a, s, f, w, m, c, l, i: [f"{ptag(p)}<small class=muted> weight {w}</small>", bar(a, s, f), f"${s:.2f} of ${a:.2f}" + (f" {sm('attention')} over" if s > a else ""), f"${f:.2f}", m, c, l, i]
    split = wcard("Budget split", stats([("Envelope", "$120.00", "paid a week, delegation on", ""), ("Allocated", "$110.00", "$10.00 left; floors $30.00", ""), ("Paid", "$66.64", "held money included", ""), ("Plan", "4 days", "left in force", "")]) +
                  wt([("Project", False), ("", False), ("Paid", True), ("Floor", True), ("Merged, 30 days", True), ("Paid for each", True), ("Now, next", False), ("Its cost, measured", False)], [
                      r("api", 40, 18.2, 10, 5, "23", "$1.40", "5, 6", "$0.61 median, $1.40 p80"), r("web", 20, 24.1, 10, 3, "31", "$1.12, in part", "2, 4", "$0.52 median, $0.98 p80"),
                      r("billing", 25, 21.4, 8, 2, "9", "$2.05", "2, 2", "$1.90 median, in part"), r("ops", 5, .75, 2, 1, "not known", "not known", "no roadmap", "not known")]) +
                  key(("al-k al-k--alloc", "Allocated"), ("al-k al-k--spent", "Paid and held"), ("al-k al-k--floor", "Floor"), ("al-k al-k--over", "Over")) +
                  note("Merged, cost, lanes and item cost are what the last snapshot gave the portfolio job, on Mon 06:00. ≥ means at least this much. Plan 7, written by portfolio-manager on Mon 06:02, until Sun 06:02.") + acts(btn("Set priorities", "primary")), id_="p-wsv-split")
    man = wcard("Portfolio manager", '<p class="wf-say">A weekly job that reads what each project spent and delivered, and writes the split. You keep the envelope and the floors.</p><div class="sp-form">' +
                field("Folder it runs in", text("/srv/portfolio"), "A git repository with a commit, on this computer") + field("Its floor, dollars", text("5"), "Keeps it running when a plan gives it nothing") +
                field("What matters", '<textarea class="textarea">## api\n\n- Goal this month: the billing API.\n- Minimum weight: 1</textarea>', "", "wide") +
                field("Its report goes to", pick("Nowhere, only with its run", "An issue on GitHub", "A webhook")) + field("Where the token is kept", text(), "The reference your secret resolver reads, never the token") +
                "</div>" + acts(btn("Preview the setup", "primary")) +
                '<ul class="setl"><li class="setr"><span><b>Remove the split</b><small>One is still stored. Only once no machine names an envelope.</small></span>' + btn("Remove", "") + "</li></ul>", id_="p-wsv-manager", sub="off")
    on = wcard("Once it runs", props([("Runs", "Mondays 06:00 UTC, in /srv/portfolio"), ("Paid from", ptag("ops"))]) + '<ul class="setl">' + "".join(
        f'<li class="setr"><span><b>{t}</b><small>{s}</small></span>{btn(b, k)}</li>' for t, s, b, k in [
            ("Stop the manager", "Deletes its schedule. The split it wrote stays until it ends.", "Stop it", ""), ("Stop every plan", "The default weights return. Yours are refused too.", "Stop plans", ""),
            ("Remove the split", "Only once no machine names an envelope: mini1 still does.", "Remove", "")]) + "</ul>", id_="p-wss-on", sub="the same card, on")
    hist = wcard("History", wt([("When", False), ("Written by", False), ("Outcome", False), ("Plan", False), ("", False)], [
        ["Mon 06:02", "portfolio-manager", badge("ok", "Applied"), f"{code('p7')} In force", ""], ["14 Dec", "an operator", badge("ok", "Applied"), code("p6"), btn("Go back to it", "")],
        ["14 Dec", "portfolio-manager", badge("attention", "Refused"), "Sooner than the envelope allows a new plan", ""]]), id_="p-split-history")
    prio = wcard("Set priorities", '<div class="sp-form">' + "".join(field(f"{p}, now {w}", text(w, "number"), s) for p, w, s in [("api", 5, "about 45%"), ("web", 3, "about 27%"), ("billing", 2, "about 18%"), ("ops", 1, "about 9%")]) + field("Days", text(7, "number")) + acts(btn("Preview the plan", "primary")) + "</div>" +
                 note("Weights only. A plan moves no cap, and the envelope limits how far one moves."), id_="p-priorities")
    env = wcard("Envelope", props([("Window", "a week, $120.00"), ("Plans", "allowed, from people and the portfolio job"), ("A step", "at most 25 points, one a day"), ("A plan lasts", "at most 14 days"), ("Floors", "api $10.00, web $10.00, billing $8.00, ops $2.00"), ("File", code("envelope.json")), ("mini1, build3", "the same envelope")]) +
                fold("Edit the envelope", '<div class="sp-form">' + field("Window", pick("week", "day", "month")) + field("Total, dollars", text(120)) + field("api, floor", text(10)) + field("api, default weight", text(3)) + check("Plans allowed", True) + acts(btn("Preview the envelope", "primary")) + "</div>"), id_="p-envelope")
    why_ = wcard("Why the plan says so", '<ul class="rs-l"><li>' + ptag("api") + "The billing API is due on 15 Jan, and 5 items wait on it.</li></ul>" + note("Written by the portfolio job. Shown to operators only."), id_="p-plan-reasons")
    counts = wcard("Refused, and plans", wt([("In this window, on this computer", False), ("", True)], [["Jobs refused: their project&#39;s share was used up", "3"], ["Jobs refused: their own limit was used up", "1"], ["Plans applied", "1"], ["Plans refused", "1"]]), id_="p-split-counts")
    st = wcard("In every state", tile_row(
        state_tile(None, "No envelope", "There is no split, and nothing is allocated.", ""), state_tile("fix", "No envelope, a split still stored", "It says so. The manager&#39;s card offers to remove it.", ""), state_tile("fix", "The envelope does not load", "No amount is drawn. Correct its fields first.", ""),
        state_tile("fix", "Made for another envelope", "Governed jobs refuse until every machine has the same one.", ""), state_tile("fix", "The expected envelope is another", "A write went out and nothing answered.", btn("Take this machine&#39;s", "")),
        state_tile("fix", "Changed outside the console", "It says so, and which machine differs.", ""), state_tile("fix", "Written by a newer pi-dispatch", "Upgrade this console to read it.", ""),
        state_tile("fix", "Valkey does not answer", "Whether a split is in force is not known.", ""), state_tile(None, "As a viewer", "The rows and the numbers. No reason, no path, no button.", "")), id_="p-split-states")
    inner = head("Spend", "How the week&#39;s money is split") + subtabs(SYSTEM_TABS["Spend"], "Budget split", "Spend views") + controls(ranges=False) + split + cols2_(man + hist + why_, on + prio + env + counts) + st
    return wshell("Spend", ["System", "Spend", "Budget split"], inner)


# ---------------------------------------------------------------- WorkSpendCapacity
def hours(seed):
    out, n = ['<line class="cp-slots" x1="0" x2="100%" y1="22" y2="22"/><text class="cp-ll" x="0" y="16">4 slots</text>'], 48
    for i in range(n):
        if 9 <= i < 13:
            continue
        h = (i * seed) % 7 * 13 + 4
        out.append(f'<rect class="cp-bar" x="{i / n * 100:.1f}%" y="{122 - h}" width="1.6%" height="{h}"/><rect class="cp-peak" x="{i / n * 100:.1f}%" y="{118 - min(h + 14, 96)}" width="1.6%" height="2"/>')
    lines = "".join(f'<line class="cp-hatch" x1="{18.8 + k * .9:.1f}%" x2="{19.6 + k * .9:.1f}%" y1="122" y2="22"/>' for k in range(9))
    return f'<svg class="cp-chart" height="142" role="img" aria-label="Jobs at once, by hour"><rect class="cp-nd-bg" x="18.8%" y="22" width="8.3%" height="100"/>{lines}{"".join(out)}<line class="cp-base" x1="0" x2="100%" y1="122" y2="122"/><text class="cp-d" x="0" y="138">17 Dec</text><text class="cp-d" x="100%" y="138" text-anchor="end">now</text></svg>'


def capacity_page():
    top = wcard("Capacity", stats([("Busy", "41%", "of slot time", ""), ("Peak", "9 of 9", "Tue 14:00", ""), ("Wait for a slot", "40s", "median; p95 6m", ""), ("Memory promised", "18 GiB", "at the busiest hour", "")]) +
                wt([("Machine", False), ("Busy", True), ("Idle", True), ("No data", True)], [["build3", "52%", "44%", "4%"], ["mini1", "38%", "62%", ""], ["mini2", "33%", "60%", "7%"]]) +
                note("Jobs only: what else a machine does is not in here. Always-on automations reserve their memory before any job is admitted: triage takes 1 GiB on mini2."), id_="p-wsv-capacity")
    one = lambda n, seed, sub, more="": wcard(n, hours(seed) + props([("Jobs at once", "average 1.6, peak 4 of 4"), ("All slots busy", "11% of the time"), ("Memory promised", "median 4 GiB, p95 7 GiB, of 16"), ("CPU promised", "median 3, p95 6, of 8"), ("CPU used", "median 1.4 cores"), ("Wait for a slot", "median 40s, p95 6m"), ("By project", "api 61%, web 30%, no project 9%")]) + more, sub=sub, cls="cp-host")
    hosts = f'<div class="wf-stack" id="p-cap-hosts" data-panel>{one("mini1", 5, "Docker, 4 slots")}{one("build3", 3, "Podman, 4 slots", banner("attention", "attention", "Its history is cut", "It starts on 19 Dec. The time before is drawn as no data, never as idle.", small=True))}</div>'
    k = wcard("How to read the chart", '<ul class="cp-key">' + "".join(f"<li>{s}<span>{t}</span></li>" for s, t in [
        ('<svg width="22" height="16"><rect class="cp-bar" x="4" y="1" width="12" height="14" rx="2"/></svg>', "Jobs at once, on average"), ('<svg width="22" height="16"><rect class="cp-peak" x="4" y="7" width="12" height="2"/></svg>', "The most at once"),
        ('<svg width="22" height="16"><line class="cp-slots" x1="0" x2="22" y1="8" y2="8"/></svg>', "Its slots"), ('<svg width="22" height="16"><rect class="cp-nd-bg" width="22" height="16"/><line class="cp-hatch" x1="2" x2="14" y1="16" y2="0"/></svg>', "No data: neither busy nor idle"),
        ('<svg width="22" height="16"><line class="cp-base" x1="0" x2="22" y1="15" y2="15"/></svg>', "Empty: idle, no job had a slot")]) + "</ul>", id_="p-cap-key")
    cov = wcard("What it counts", props([("Runs counted", "412"), ("Refused before a slot", "9"), ("Retried", "4"), ("Without a size", "0"), ("Running now", "2"), ("Live runs not counted", "0")]), id_="p-cap-coverage")
    st = wcard("In every state", tile_row(state_tile("fix", "Not read", "Nothing is drawn, so nothing reads as idle.", ""), state_tile("fix", "The machines were not read", "How many slots there are is not known; the hours of the records stand.", ""),
                                          state_tile(None, "No time in this range yet", "It says when the range starts.", "")), id_="p-cap-states")
    inner = head("Spend", "How busy the machines are") + subtabs(SYSTEM_TABS["Spend"], "Capacity", "Spend views") + controls(projects=False) + top + f'<div class="wf-cols"><div class="wf-stack">{hosts}</div><div class="wf-stack">{k}{cov}</div></div>' + st
    return wshell("Spend", ["System", "Spend", "Capacity"], inner)


# ---------------------------------------------------------------- WorkSpendBreakdown
def breakdown_page():
    top = wcard("Breakdown", stats([("Paid", "≥$66.64", "2 runs could not be priced", ""), ("Runs", "214", "209 with every call recorded", ""), ("On plans", "148 runs", "$188.40 at list price, not paid", ""), ("Most", "fix", "$34.40, 52% of what was paid", "")]) +
                wt([("By", False), ("Top", False), ("Paid", True), ("On plans, at list price", True)], [["Automation", "Fix billing issues", "$20.10", ""], ["Repository", "acme/web", "$9.60", "$74.10"], ["Model", "qwen3-coder", "$27.40", ""], ["Plan", "Claude Max", "nothing", "$112.30"], ["Skill", "fix", "$34.40", "$38.10"]]), id_="p-wsv-breakdown")
    days = [("Thu", 11.90, 4), ("Fri", 9.10, 3), ("Sat", 2.20, 0), ("Sun", 1.40, 1), ("Mon", 12.80, 5), ("Tue", 14.20, 6), ("Wed", 15.04, 5)]
    run, pts = 0, []
    for i, (_, v, _m) in enumerate(days):
        run += v
        pts.append(((i + .5) / 7 * 100, 74 - run / 66.64 * 52))
    line = "".join(f'<line class="sp-line" x1="{a[0]:.1f}%" y1="{a[1]:.0f}" x2="{b[0]:.1f}%" y2="{b[1]:.0f}"/>' for a, b in zip(pts, pts[1:])) + "".join(f'<circle class="sp-dot" cx="{x:.1f}%" cy="{y:.0f}" r="3"/>' for x, y in pts)
    daily = wcard("Paid by day", days_svg(days, 25.0, 0) + f'<svg class="sp-chart" height="80" role="img" aria-label="Paid, added up day by day, to $66.64"><line class="sp-base" x1="0" x2="100%" y1="76" y2="76"/>{line}<text class="sp-v" x="{pts[-1][0]:.1f}%" y="14" text-anchor="middle">$66.64</text></svg>' + key(("sp-k", "Paid that day"), ("sp-k sp-k--line", "Added up")), id_="p-daily")
    flow = wcard("By day, for each skill", "".join(f'<div class="wf-sys__l"><b>{n}</b> {v}</div><svg class="sp-chart" height="34" role="img" aria-label="{n} by day">' + "".join(f'<rect class="sp-hbin" x="{i * 14.3 + 2:.1f}%" y="{32 - h}" width="10%" height="{h}" rx="3"/>' for i, h in enumerate(hs)) + "</svg>"
                 for n, v, hs in [("fix", "$34.40", [24, 18, 3, 1, 26, 29, 31]), ("frontend-fix", "$5.20", [4, 3, 1, 0, 4, 4, 5]), ("answer", "$2.19", [2, 1, 0, 0, 2, 3, 2]), ("triage", "$1.20", [1, 1, 0, 0, 1, 1, 1])]) + note("One scale for all four. The other skills come to $23.65."), id_="p-daily-flow")
    head5 = [("", False), ("Runs", True), ("Paid", True), ("On plans, at list price", True)]
    tables = wcard("Every row", '<h3 class="wf-h3">By automation</h3>' + wt(head5, [["Fix billing issues", "11", "$20.10", ""], ["Fix api issues", "17", "$14.30", "$38.10"], ["Fix frontend issues", "31", "$5.20", "$61.80"], ["No automation: a person or another run started it", "4", "≥$1.10", ""]]) +
                   '<h3 class="wf-h3">By repository</h3>' + wt([("", False), ("Project", False), ("Runs", True), ("Paid", True), ("On plans, at list price", True)], [["acme/web", ptag("web"), "88", "$9.60", "$74.10"], ["portfolio, a folder", "no project", "1", "$0.75", ""]]) +
                   '<h3 class="wf-h3">By model</h3>' + wt(head5, [["openrouter/qwen3-coder", "64", "$27.40", ""], ["anthropic/claude-sonnet-5-5", "88", "$0.00", "$112.30"], ["ollama/qwen3", "3", "not known", ""]]), id_="p-breakdown", end='<a class="link" href="#">Full paths</a>')
    what = wcard("What if, for one skill", '<div class="sp-form">' + field("Model", text("moonshotai/kimi-k2")) + field("Skill", text("frontend-fix")) + acts(btn("Estimate", "primary")) + "</div>" + props([("A run", "about $0.31"), ("In 7 days", "about $9.60 for 31 runs"), ("Runs it could price", "94%"), ("Rates of", "pi-ai 1.11.0")]) + note("With no priced run yet it gives a range, and says so."), id_="p-whatif-flow")
    form = '<div class="sp-form">' + field("Its name", text("kimi")) + field("Sold by", text("Moonshot")) + field("Provider in pi", text("kimi-coding")) + field("Models it covers", text(), "Empty means every one; * matches any end") + field("Price a month", text(19)) + field("Currency", text("USD")) + \
        field("Compare it with", text("moonshotai/kimi-k2"), "provider/model, at its list price") + check("We only consider it") + check("Used outside pi-dispatch too") + "</div>" + \
        fold("Its limits", '<div class="sp-limits"><div class="sp-limit">' + field("Over", pick("5 hours", "7 days", "30 days", "a month")) + field("Counted in", pick("prompts", "tokens", "requests", "credits", "not said")) + field("At least", text(1500)) + field("At most", text(2000)) + field("Only these models", text()) + check("From the first use", True) + "</div></div>", sub="1") + acts(btn("Preview the change", "primary"))
    plans = wcard("Plans", rows_([("kimi", "Moonshot, $19.00 a month", 4.4, 9.8, "saves $5.36")]) + key(("sp-k", "This range&#39;s share of its price"), ("sp-k sp-k--list", "The same runs at list price")) +
                  props([("Covers", "kimi-coding, every model"), ("Runs", "41"), ("Busiest 5 hours", "380 prompts of 1500 to 2000")]) + fold("Change kimi", form, True) + acts(btn("Remove kimi", "danger")) + fold("Add a plan", '<p class="wf-say">The same fields, empty.</p>') + note("A plan here changes how runs are shown. It signs in to nothing and moves no cap."), id_="p-plans", sub="subscriptions.json")
    leg = wcard("How money is shown", wt([("", False), ("", False)], [["$1.20", "What the provider bills, at pi&#39;s list prices"], ["~$1.20", "Estimated, for a provider that names no price"], ["≥$1.20", "At least this much: something could not be priced"], ["$1.20 at list price", "What a plan&#39;s runs would have cost. Never added to what was paid"], ["not known", "Nothing could be priced. Never counted as $0.00"]]), id_="p-money-legend")
    prov = wcard("Where these numbers come from", props([("Runs", "214, of every machine since 20 Dec"), ("Without usage", "2"), ("Without each call", "3"), ("Cut call lists", "0"), ("Priced with other rates", "11, with pi-ai 1.8.0")]) + note("Paid is pi&#39;s list prices, not an invoice."), id_="p-provenance")
    st = wcard("In every state", tile_row(state_tile(None, "No runs in this range", "It says so, and offers 30 days.", btn("Try 30 days", "")), state_tile("fix", "Costs not read", "No table is drawn. The other views still work.", ""),
                                          state_tile("fix", "The triggers file does not load", "By automation says so, and stands empty of numbers.", ""), state_tile("fix", "The plans file does not load", "Runs on a plan cannot be told from paid ones, and every sum says so.", ""),
                                          state_tile(None, "As a viewer", "The last folder of a path, never all of it. No form.", "")), id_="p-bk-states")
    inner = head("Spend", "Where the money went") + subtabs(SYSTEM_TABS["Spend"], "Breakdown", "Spend views") + controls() + top + cols2_(daily, flow) + tables + cols2_(plans, what + leg + prov) + st
    return wshell("Spend", ["System", "Spend", "Breakdown"], inner)


README_SPEND = {
    "WorkSpendDetail": rd("Spend below its first screen: the range and projects, every cap, today, job sizes, skills, models, plans, and what another model would have cost.",
                          "- **A range and a project** scope the whole page. The address keeps both.\n"
                          "- **Every cap** has its own line, the deployment's and each project's. New job starts stop at the tick.\n"
                          "- **Put it back** raises a spend counter that Valkey lost to what the machines' own runs come to. Its preview names each machine.\n"
                          "- **Held money** is dashed on top of today's bar, and comes from the jobs themselves.\n"
                          "- **What if** prices the same runs on another model, and says how many it could price.",
                          ["p-wsp-days", "p-caps", "p-wsd-restore", "p-wsp-today", "p-sizes", "p-byflow", "p-bymodel", "p-plan", "p-whatif", "p-wsd-states"],
                          "The fleet's run records, the caps and their counters, the jobs' own reserves, pi's list prices, and each machine's sum for a lost counter.",
                          "A cap that is wrong costs money without a sound, so a lost counter stands where the caps are, and the way back is one press. What another model would cost is asked after looking at a day, not before.", BUILT_),
    "WorkSpendSplit": rd("The budget split: each project's share, what it paid and delivered, who wrote the plan, and the weekly job that can write it.",
                         "- **Each project's row** shows its share, what it paid, its floor, and what the last snapshot said it delivered.\n"
                         "- **Set priorities** writes a plan of weights, with a preview. It moves no cap.\n"
                         "- **History** names who wrote each plan and why one was refused, and goes back to one with a press.\n"
                         "- **Portfolio manager** is set up from one form: its folder, its floor, what matters, and where its report goes.\n"
                         "- **Turn it off** in three steps, each its own press: its schedule, every plan, the split.",
                         ["p-wsv-split", "p-wsv-manager", "p-wss-on", "p-split-history", "p-priorities", "p-envelope", "p-plan-reasons", "p-split-counts", "p-split-states"],
                         "The envelope, the split in Valkey and its history, the last portfolio snapshot, the automations, and this machine's run records.",
                         "The numbers a plan was made from stand beside what it gave, so a person can judge it. Nothing in the setup can start before its last step.", BUILT_),
    "WorkSpendCapacity": rd("Capacity: how busy each machine was, hour by hour, and what it had promised.",
                            "- **A machine's chart** shows the average and the most jobs at once against its slots. Hatched time has no data.\n"
                            "- **Its facts** say how often it was full, what it promised, how long jobs waited and for which project it worked.\n"
                            "- **What it counts** says which runs are in it and which are not.",
                            ["p-wsv-capacity", "p-cap-hosts", "p-cap-key", "p-cap-coverage", "p-cap-states"],
                            "The capacity report over the fleet's run records and the machines' rows.",
                            "Time nobody recorded is not idle time. A machine that looks idle because its history was cut would get work it has no room for.", BUILT_),
    "WorkSpendBreakdown": rd("Breakdown: what was paid by day, by automation, repository and model, what each plan is worth, and where the numbers come from.",
                             "- **Two columns of money** in every table: what was paid, and what plans carried at list price. They are never added up.\n"
                             "- **Plans** are compared with their price for this range, and are added, changed and removed here.\n"
                             "- **Full paths** shows an operator a folder's whole path. A viewer sees its last part.\n"
                             "- **Where these numbers come from** counts the runs that could not be priced whole.",
                             ["p-wsv-breakdown", "p-daily", "p-daily-flow", "p-breakdown", "p-whatif-flow", "p-plans", "p-money-legend", "p-provenance", "p-bk-states"],
                             "The fleet's run records, the triggers file, projects.json, subscriptions.json and pi's list prices.",
                             "A total answers what; this page answers why. A plan is worth its price only against the same work at list price, so both stand in one bar.", BUILT_),
}

CARDS_SPEND = [("WorkSpendDetail", 2700, 1440, "Spend below its first screen: caps, a lost counter, today, sizes, skills, models, what if", "Spend, below its first screen", detail_page),
               ("WorkSpendSplit", 2900, 1440, "The budget split, its history and envelope, and the portfolio manager set up and turned off", "Spend, Budget split", split_page),
               ("WorkSpendCapacity", 2200, 1440, "How busy each machine was, hour by hour", "Spend, Capacity", capacity_page),
               ("WorkSpendBreakdown", 3300, 1440, "Paid by day, automation, repository and model, and the plans form", "Spend, Breakdown", breakdown_page)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS_SPEND:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17)
        readme(name, README_SPEND[name])
    print("work first, Spend below its first screen, written")
