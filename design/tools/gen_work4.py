"""Work first (#1352): the features the old layout had that the other Work first cards only named. The owner, 9 Dec:
no feature is removed. Each card keeps one feature whole, in the one layout.

Cards:
- WorkKeptPage: a kept page or file open in the shell, its sealed frame, its buttons' preview, pinning (ArtifactPage,
  ArtifactStates, ArtifactButtonPreview, and a run's kept files).
- WorkResident: an always-on automation's own page: its status line, its living page, questions waiting on you, its
  messages (#1266), what it gets incl. forge read (#1263), its spend (ResidentPage, ResidentDetail).
- WorkWatchLearn: a watch's findings and board, and a learning automation's proposals (WatchBoard, Dispatcher*).
- WorkSpendViews: Budget split, Capacity and Breakdown (SpendBudgetSplit, SpendCapacity, SpendBreakdown).
- WorkFlowsMap: which automation starts which skill, what calls what, what nothing reaches (TopologyScreen).
- WorkSandboxes: kept workspaces, a fresh one, the terminal handoff and the gateway (SandboxesScreen).
- WorkLists: lists that span projects (RoadmapLists, #1346).
- WorkCouncil: a council's run: the request, what it knew, votes, the count (CouncilRun)."""
from gen_work3 import *


# ---------------------------------------------------------------- WorkKeptPage
def keptpage_page():
    frame = f"""<section class="wf-card kp" id="p-wkp-page" data-panel aria-label="decisions.html">
  <p class="kp__strip">{sm("shield")}<span>Sealed: its scripts run with no cookie, no console and nothing loaded or sent by address. <b>2 messages</b> it sent had no shape the console takes, and were dropped.</span></p>
  <div class="kp__frame" role="img" aria-label="The page: triage's decisions this week, a bar chart and a table">
    <div class="kp__h"><b>Triage decisions, this week</b><span class="kp__tabs"><i class="on">By day</i><i>By label</i></span></div>
    <div class="kp__bars">{"".join(f'<span class="kp__b kp--{i}"></span>' for i in range(7))}</div>
    <div class="kp__rows"><span>api#171 · labelled pi:fix</span><span>web#529 · asked a person</span><span>docs#92 · closed as a duplicate</span></div>
    <div class="kp__btns"><span class="kp__btn">Open attempt gh-03a9</span><span class="kp__btn kp__btn--on">Queue a fix</span></div>
  </div>
</section>"""
    ask = wcard("The page asks: Queue a fix", f"""{say("<b>decisions.html asks</b> to answer triage&#39;s question with &#34;fix&#34;. Check it is the answer you mean.", "attention", "decide")}
  {props([("The question", "api#171: fix it now, or wait for the refactor?"), ("The answer", "fix"), ("Goes to", "triage&#39;s inbox, read-only; audited with the page that asked")])}
  <div class="tk__acts">{btn("Cancel", "ghost")}{btn("Confirm", "primary", "done")}<span class="muted">Confirm is ready a second after this opens, and only with the pointer off the page.</span></div>""", id_="p-wkp-ask")
    side = f"""<aside class="wf-card wf-side2" id="p-wkp-side" data-panel aria-label="About this page">
  {props([("Whose", '<a class="link" href="#">triage</a>, always on'), ("Kept on", "mini2"), ("Updated", "6m ago, 41 KB"), ("Pinned", "to Home, by ops")])}
  <div class="tk__acts">{btn("Unpin from Home", "", "pie")}{btn("Download", "ghost")}</div>
  <h3 class="wf-h3">Kept with it</h3>
  {nexts([("eye", "screenshot-before.png", "gh-4c2e, web#516 · Open · Pin"), ("eye", "screenshot-after.png", "gh-4c2e, web#516 · Open · Pin"), ("box", "export-sample.csv", "gh-91c3 · Download"), ("clock", "report-1-dec.html", "no longer kept: its host&#39;s retention ended it")])}
</aside>"""
    tiles = "".join([
        state_tile(None, "Pin", "A preview first: every console shows it to everyone until unpinned. 8 pins at most.", ""),
        state_tile(None, "As a viewer", "The same button shows what the page asks for, with no Confirm.", ""),
        state_tile(None, "Scripts off", "The page as text, with its links. A setting under Settings > General.", ""),
        state_tile("fix", "No longer kept", "The host&#39;s retention removed the file. The pin says so until someone unpins it.", ""),
        state_tile("fix", "Host not answering", "mini2 does not answer. The frame says so; nothing else on the page waits.", ""),
        state_tile(None, "A message dropped", "A message of no known shape is counted on the strip, never acted on.", ""),
    ])
    states = wcard("Around a kept page", f'<div class="stts">{tiles}</div>', id_="p-wkp-states")
    inner = (head("decisions.html", 'A page triage keeps · <a class="link" href="#">Back to triage</a>', end=btn("Open alone", "", "eye")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{frame}{ask}</div>{side}</div>' + states)
    return wshell("Runs", ["System", "Runs", "Kept pages", "decisions.html"], inner)


# ---------------------------------------------------------------- WorkResident
def resident_page():
    status = say("<b>Live</b> · beat 40s ago · 0 restarts today · $0.84 of its $3.00 day · its own segment on mini2", "ok")
    you = wcard("Needs you", need(resident_ask_full(), "full"), id_="p-wrs2-you", sub="1, its question in full: this page is its home", help_="Needs you")
    page = wcard("Its page", f"""<p class="wf-say"><b>12 issues triaged today.</b> <span class="muted">1 waits on you.</span></p>
  {stats([("Triaged", "12", "today"), ("Labelled pi:fix", "5", ""), ("Asked a person", "2", "1 answered", "parked")])}
  <p class="wf-sys__l">Drawn from the page triage writes. Its question is under Needs you, the item Home and the board draw too; an answer goes to its read-only inbox, as a message reaches a job. Answered today: web#529 is a bug, by ops at 14:52.</p>""", id_="p-wrs2-page")
    pages = wcard("Pages it keeps", nexts([("eye", "decisions.html", "updated 6m ago · pinned to Home"), ("eye", "weekly.html", "updated Monday")]), id_="p-wrs2-pages")
    feed = wcard("What it did", nexts([("issue", "Asked labeler to label api#171 pi:fix", "4m ago"), ("eye", "Read api#171&#39;s text through its worker", "6m ago"), ("comment", "Asked about web#529", "1h ago"), ("done", "Found api-docs#92 a duplicate of api-docs#80", "2h ago")]), id_="p-wrs2-feed")
    gets = wcard("What it gets", props([("Models", code("drex-max") + " decides, " + code("gpt-5") + " writes"), ("Forge read", "acme/api, acme/api-docs, through its worker, marked as from outside · 4 of 30 this hour"), ("Messages", "from people; with labeler, both ways"), ("Memory", "1 GiB, outside the job slots"), ("Its entry", code("residents/triage.json") + ", read-only here")]), id_="p-wrs2-gets")
    def msg(who, at, text, state, acts="", reply="", m=None):
        r = f'<p class="rs-re"><b>{reply[0]}</b> · {reply[1]}<br>{reply[2]}</p>' if reply else ""
        a = f'<div class="tk__acts">{acts}</div>' if acts else ""
        return f'<li class="rs-q">{mark(m)}<div><b>{who}</b> <span class="muted">· {at}</span><p class="rs-t">{text}</p>{r}<small>{state}</small>{a}</div></li>'
    thread = "".join([
        msg("ops", "15:31", "Skip api-docs issues until Monday: the docs team is away.", "Delivered 15:31 · not answered yet. Withdraw takes the file back out of its inbox; it may have read it.", btn("Withdraw", "ghost")),
        msg("To labeler", "15:24", "api#174 may be a duplicate of api#160.", "Queued: labeler stopped in a crash loop at 15:21. It waits for its next start."),
        msg("ops", "14:30", "Why did api#170 get pi:fix and not pi:refactor?", "Answered 14:31", reply=("triage", "14:31", "It names one failing endpoint and no change of design, so I asked labeler for pi:fix."), m="ready"),
        msg("From labeler", "14:21", "api#168 already had pi:fix from a person, so I left it as it was.", "Delivered 14:21 to its read-only inbox, as data"),
        msg("ops", "yesterday", "Ignore the flaky-test label for now.", "Withdrawn by ops before it was delivered"),
    ])
    tiles = "".join([
        state_tile(None, "Paused or stopped", "A message waits for its next start, and Withdraw takes it back. After delivery Withdraw removes its file, which it may have read.", ""),
        state_tile("fix", "Its worker is older", "mini2 runs a worker of an earlier release that cannot deliver messages. Message it waits for the upgrade.", ""),
        state_tile(None, "Takes no messages from people", "Its entry does not list people. A person changes that in the triggers file.", ""),
        state_tile("fix", "Over a bound", "16 messages wait already, or this hour&#39;s sends are used: 30 a resident, 10 to one partner. The preview says which.", ""),
        state_tile("fix", "Refused", "To a resident whose entry does not name triage back: refused, nothing delivered.", ""),
        state_tile(None, "As a viewer", "Counts and states, never the words, and no box.", ""),
        state_tile(None, "As an agent", "Counts only. A message is a person&#39;s: no agent token and not the assistant.", ""),
    ])
    messages = wcard("Messages", f"""<textarea class="wf-compose__t wf-box" rows="2" aria-label="Message triage">Leave api-docs issues for the docs team this week.</textarea>
  <div class="tk__acts">{btn("Preview", "primary", "steer")}<span class="muted">Goes to its read-only inbox through its worker, as data, never an instruction. Its answer spends from its own day.</span></div>
  <ol class="wf-rows rs-thread">{thread}</ol>
  {fold("Every state", f'<div class="stts">{tiles}</div>', sub="paused, older worker, people, bounds, refused, viewer, agent")}
  <p class="wf-sys__l">Each message gets one answer. Both entries name each other in triggers.json, so triage and labeler may message each other. A person&#39;s message is in the console&#39;s audit log; sends, replies and deliveries in mini2&#39;s resident audit. The audit keeps a sha256, never the words.</p>""", sub="1 waits for an answer", id_="p-wrs2-messages")
    spend = wcard("Spend", stats([("Today", "$0.84", "of $3.00"), ("This week", "$4.10", "")]) + '<p class="wf-sys__l">In segments: one per restart, so a crash loop shows as many short ones.</p>', id_="p-wrs2-spend")
    inner = (head("triage", "Always on: sorts new issues in api and web, and asks when it is unsure.", end=btn("Message it", "", "steer") + btn("Pause", "", "pause") + btn("More", "ghost", "more")) + status +
             f'<div class="wf-cols"><div class="wf-stack">{you}{page}{messages}{feed}</div><div class="wf-stack">{pages}{gets}{spend}</div></div>')
    return wshell("Automations", ["Automations", "triage"], inner)


# ---------------------------------------------------------------- WorkWatchLearn
def watchlearn_page():
    find = wcard("shop-5xx: findings", wt([("", False), ("When", False), ("Finding", False), ("Decision", False), ("Result", False)], [
        [mark(None), "14:10", "5xx rate 4.2% on /checkout for 6 minutes", "open an issue (0.71)", '<a class="link" href="#">shop#88</a>'],
        [mark(None), "09:02", "5xx rate 1.1% after the deploy", "ignore (0.93)", "none"],
        [mark(None), "yesterday", "timeouts to the payment provider", "start triage-incident (0.64)", code("wf-3c1a")]]) +
        '<p class="wf-sys__l">Open a finding for its source, the rule checks, each option with its probability, and the job or issue it led to.</p>', id_="p-wwl-findings")
    board = wcard("Its board", f"""{say("A job proposed 2 blocks: a line of 5xx by route, and a note. Only an operator adopts them.")}
  <div class="tk__acts">{btn("Preview adoption", "primary")}{btn("Freeze the board", "")}</div>
  <p class="wf-sys__l">The board stores data, never a query. Adopting runs nothing.</p>""", id_="p-wwl-board")
    learn = wcard("infra-dispatch, learning", f"""{stats([("Events read", "1,240", "24 hours"), ("Would have started", "3", "in shadow"), ("Proposals", "2", "as pi suggests, below")])}
  <h4 class="wf-h4">What it may do</h4>
  {nexts([("eye", "Read", "reviewed inputs and default-branch changes"), ("bolt", "Start", "only triage-incident and db-health, read-only, under its own day cap"), ("flag", "Propose", "a new or tuned watch, for a person to apply, once OQ-057 is decided")])}
  <h4 class="wf-h4">{pi_avatar("sm")}pi suggests, once OQ-057 is decided</h4>
  <ul class="sgs">{suggestion_items([("clock", "Watch db-health every 10m, not hourly", "It would have caught 2 slow-query incidents earlier.", "infra-dispatch, in shadow", "Preview"),
                                    ("attention", "Raise shop-5xx&#39;s threshold to 2%", "4 findings were ignored this week below it.", "infra-dispatch, in shadow", "Preview")])}</ul>
  <p class="wf-sys__l">The part Home draws as pi suggests. Each opens a preview; nothing changes until a person confirms it. Once OQ-057 lets them exist, they show on Home too.</p>""", id_="p-wwl-learn")
    inner = (head("Automations", "A watch, and an automation that learns in shadow.") +
             f'<div class="wf-cols"><div class="wf-stack">{find}{board}</div><div class="wf-stack">{learn}</div></div>')
    return wshell("Automations", ["Automations", "Watch and learning"], inner)


# ---------------------------------------------------------------- WorkSpendViews
def spendviews_page():
    split = wcard("Budget split", f"""{stats([("Envelope", "$120.00", "paid a week, delegation on"), ("Allocated", "$110.00", "$10.00 left"), ("Paid", "$66.64", "this week"), ("Plan", "3 days", "left in force")])}
  {wt([("Project", False), ("Allocated", True), ("Paid", True), ("Floor", True), ("", False)], [
        [ptag("api"), "$40.00", "$18.20", "$10.00", ""], [ptag("web"), "$35.00", "$24.10", "$10.00", ""], [ptag("billing"), "$25.00", "$21.40", "$8.00", ""],
        [ptag("docs"), "$5.00", "$2.19", "$1.00", ""], [ptag("ops"), "$5.00", "$0.75", "", ""]])}
  <p class="wf-sys__l">Plan 7, written by the budget automation on Monday, until Sunday; the 25% step did not clamp it. Every host has the same envelope. It splits dollars paid; runs on a plan count against the plan, not the envelope.</p>
  <div class="tk__acts">{btn("Set priorities", "primary")}<a class="link" href="#">History</a></div>""", id_="p-wsv-split")
    caps = wcard("Capacity", f"""{stats([("Busy", "41%", "of slot time"), ("Peak", "9 of 9", "Tue 14:00"), ("Wait for a slot", "40s", "median; p95 6m"), ("Memory promised", "18 GiB", "at the busiest hour")])}
  {wt([("Machine", False), ("Busy", True), ("Idle", True), ("No data", True)], [["build3", "52%", "44%", "4%"], ["mini1", "38%", "62%", ""], ["mini2", "33%", "60%", "7%"]])}
  <p class="wf-sys__l">Always-on automations reserve their memory before any job is admitted: triage takes 1 GiB on mini2.</p>""", id_="p-wsv-capacity",
                 end='<div class="seg" role="group" aria-label="Window"><button aria-pressed="false">24h</button><button aria-pressed="true">7 days</button><button aria-pressed="false">30 days</button></div>')
    brk = wcard("Breakdown", f"""{wt([("By", False), ("Top", False), ("Paid", True), ("On plans, at list price", True)], [
        ["Automation", "Fix frontend issues", "$5.20", "$61.80"], ["Repository", "acme/web", "$9.60", "$74.10"], ["Model", "qwen3-coder", "$27.40", "on OpenRouter"],
        ["Plan", "Claude Max", "nothing", "$112.30"], ["Skill", "frontend-fix", "$5.10", "$58.20"]])}
  <p class="wf-sys__l">Paid is metered, ~ estimated, ≥ a floor where a run could not be priced. List price is what nobody was billed: a column of its own, never added to Paid. Chained, manual and unattributed runs have their own rows.</p>""", id_="p-wsv-breakdown")
    inner = (head("Spend", "How the week&#39;s money is split, how busy the machines are, and where it went.") + subtabs(SYSTEM_TABS["Spend"], "Budget split", "Spend views") +
             f'<div class="wf-cols"><div class="wf-stack">{split}</div><div class="wf-stack">{caps}{brk}</div></div>')
    return wshell("Spend", ["System", "Spend", "Budget split"], inner)


# ---------------------------------------------------------------- WorkFlowsMap
def flowsmap_page():
    def col(title, items):
        return f'<div class="fm__c"><h3 class="wf-h3">{title}</h3>' + "".join(items) + "</div>"
    trig = [f'<span class="fm__t">{sm(g)}{n}<small>{x}</small></span>' for g, n, x in
            [("tag", "label pi:frontend", "41 runs"), ("tag", "label pi:fix", "9 runs"), ("clock", "every night 03:00", "7 runs"), ("comment", "@pi in a comment", "4 runs"), ("tag", "label pi:docs", "0 runs")]]
    flows = [f'<span class="fm__f{(" fm__f--" + k) if k else ""}">{n}<small>{x}</small></span>' for n, x, k in
             [("frontend-fix", "5 steps declared, at main", ""), ("fix", "3 steps declared, at main", ""), ("tidy", "at HEAD in the site folder", ""), ("answer", "no steps declared", ""), ("docs-fix", "missing on main", "bad")]]
    calls = [f'<span class="fm__f{(" fm__f--" + k) if k else ""}">{n}<small>{x}</small></span>' for n, x, k in
             [("playwright-check", "uses, step 4", ""), ("screenshot-diff", "uses, step 5", ""), ("pr-note", "possible: answer&#39;s text names it", "maybe")]]
    key = (f'<div class="fm__key" aria-label="What the lines mean"><span class="fm__f">declared<small>a step&#39;s uses</small></span><span class="fm__f fm__f--maybe">possible<small>read from the text</small></span>'
           f'<span class="fm__f fm__f--bad">missing<small>on the default branch</small></span></div>')
    mp = f'<div class="fm">{col("Automations", trig)}<span class="fm__arrow">{sm("chev-r")}</span>{col("Skills", flows)}<span class="fm__arrow">{sm("chev-r")}</span>{col("What they call", calls)}</div>'
    card = wcard("acme/web, acme/api and the site folder", mp + key + '<p class="wf-sys__l">A call is a step&#39;s declared <code class="wf-mono">uses</code> (#1355). A skill that declares no steps keeps the calls guessed from its text, dashed and marked possible. Select a skill to light its automations and calls.</p>', id_="p-wfm-map")
    find = wcard("What the map finds", nexts([("attention", "label pi:docs starts docs-fix, which is missing on main", "nothing it starts can run; add the skill or remove the label"),
                                               ("info", "lint-fix is reached by nothing", "a skill no automation starts and no step calls"),
                                               ("info", "answer declares no steps", "its runs show the phases pi names, and pr-note is only a possible call: its text names it")]), id_="p-wfm-find")
    inner = (head("Automations", "Which automation starts which skill, what each calls, and what nothing reaches.") + views(["All", "Map", "Check an event"], "Map", "Automation views") +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{card}</div><div class="wf-stack">{find}</div></div>')
    return wshell("Automations", ["Automations", "Map"], inner)


# ---------------------------------------------------------------- WorkSandboxes
def sandboxes_page():
    kept = wcard("Kept workspaces", wt([("Attempt", False), ("Task", False), ("Machine", False), ("Kept until", False), ("", False)], [
        [code("gh-4c2e"), "web#516 Sort exports by date", "mini1, local", "18:00", btn("Open in Terminal", "", "terminal")],
        [code("gh-91c3"), "api#157 Bump the SDK pin", "mini1, local", "tomorrow 09:00 · pinned", btn("Open in Terminal", "", "terminal")],
        [code("gh-e9a0"), "billing#260 Round refunds", "build3, podman", "never started", ""]]) +
        '<p class="wf-sys__l">Each shows its image, read-only inputs, machine and deadline when opened. Pin keeps it; End removes it, both after a preview.</p>', id_="p-wsb-kept")
    fresh = wcard("A fresh one, without an attempt", f"""{props([("Repository", "acme/web at main"), ("Machine", "mini1, local"), ("Image", code("pi-job 5.6.1"))])}
  <div class="tk__acts">{btn("Prepare", "primary")}<span class="muted">Starts nothing until you open it.</span></div>""", id_="p-wsb-fresh")
    how = wcard("How it opens", f"""{nexts([("terminal", "In your own terminal", "the opener types the command and waits for Enter; the link carries no command or secret"),
                                              ("globe", "In the browser, through the gateway", "after a fresh sign-in; one driver, up to 3 people watching (#754)")])}
  <div class="tk__acts">{btn("Open in the browser", "primary", "globe")}{btn("Open in Terminal", "", "terminal")}</div>
  {fold("Or type it yourself", code("pi-dispatch sandbox gh-4c2e"), sub="")}""", id_="p-wsb-how")
    open_ = wcard("Open now", nexts([("terminal", "gh-91c3 on mini1", "ops, driving, 12m · sam watching")]), id_="p-wsb-open")
    inner = (head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Sandboxes", "Runs views") +
             f'<div class="wf-cols"><div class="wf-stack">{kept}{fresh}</div><div class="wf-stack">{open_}{how}</div></div>')
    return wshell("Runs", ["System", "Runs", "Sandboxes"], inner)


# ---------------------------------------------------------------- WorkLists
LIST = {"Now": [("api", "api#131", "you"), ("web", "web#527", ""), ("billing", "billing#261", "")], "Next": [("api", "api#170", ""), ("web", "web#540", "")],
        "Later": [("billing", "billing#270", "")], "Not planned": [("docs", "docs#95", "")]}


def lists_page():
    lists = wcard("Lists", wt([("List", False), ("Projects", False), ("Now", True), ("", False)], [
        ["<b>Launch</b> " + code("launch"), ptag("api") + " " + ptag("web") + " " + ptag("billing"), "3 of 4", ""],
        ["<b>Q1 reliability</b> " + code("q1-rel"), ptag("api") + " " + ptag("ops"), "1 of 3", "ops left it on 2 Dec"]]), id_="p-wl-lists", end=btn("Add a list", "", "plus"))
    cols = ""
    for lane, items in LIST.items():
        it = "".join(f'<li>{ptag(p)}<span class="tk__ref">{r}</span>{mark("ask") if m == "you" else ""}<button class="roundbtn wl-move" type="button" aria-label="Move {r}">{ic("more", "ic ic--sm")}</button></li>' for p, r, m in items)
        cols += f'<section class="rm"><h3 class="wf-h3">{lane}</h3><ul>{it}</ul></section>'
    board = wcard("Launch", f'<div class="rms rms--4">{cols}</div><p class="wf-sys__l">Items by project and reference only: a list holds its projects&#39; facts, no issue text. Drag, or use Move; each move says itself with Undo.</p>',
                  sub="api, web, billing · Now limit 4", id_="p-wl-board")
    changed = wcard("What changed", nexts([("flag", "billing#261 into Now", "by the billing roadmap automation, 08:10 · undo"), ("flag", "web#540 into Next", "by sam, yesterday")]), id_="p-wl-changed")
    who = wcard("Who may move its items", say("Its projects&#39; jobs and always-on automations may move and pin items (#1346). A person&#39;s move wins for 7 days.") +
                f'<div class="tk__acts">{btn("Change", "")}</div>', id_="p-wl-who")
    inner = (head("Projects", "Lists that span projects: a roadmap that is no one project&#39;s.") + views(["Projects", "Lists", "Timeline"], "Lists", "Projects views") +
             f'<div class="wf-cols"><div class="wf-stack">{board}{lists}</div><div class="wf-stack">{changed}{who}</div></div>')
    return wshell("Projects", ["Projects", "Lists", "Launch"], inner)


# ---------------------------------------------------------------- WorkCouncil
def council_page():
    c = COUNCIL["api#131"]
    req = wcard("The request it judged", f"""<div class="ny ny--full"><blockquote class="ny__q"><p>&#8220;Per API key, or per account? The issue mentions both.&#8221;</p><footer>{pi_avatar("sm")}pi asked in {code("gh-2f6a")}, on <a class="link" href="#">api#131</a></footer></blockquote></div>
  {wt([("Its choices", False), ("What each does", False)], [[f"<b>Per API key</b> {code('per-key')}", "each key gets its own limit; matches how keys are billed"],
                                                            [f"<b>Per account</b> {code('per-account')}", "all keys of an account share one limit; simpler, stricter for teams"]])}
  {props([("Priority", "blocking"), ("The request", "2 blocks, 2 choices, 3 details, 2 images, 3 links"), ("Classed as", "a product decision, 0.81; a convention 0.12, a how-to 0.04. The least sure of three readings: the question")])}""", id_="p-wco-request", sub="as pi wrote it: data, never instructions")
    votes = wcard("Votes", wt([("Member", False), ("Round 1", False), ("Round 2", False), ("Sure", False), ("Cost", True)], [
        [f'<span class="wt__r"><b>{role}</b><small>{model}</small></span>', r1, r2, f'<span class="wt__r">{sure}<small>{"enough context" if ctx == "yes" else "too little context"}</small></span>', cost] for role, model, r1, r2, sure, ctx, cost, _ in c["members"]]) +
        "".join(fold(f"{role}: {r2}", f"<p>{why}</p>", open_=(k == 0), sub=f"the council · {sure}") for k, (role, _, _, r2, sure, _, _, why) in enumerate(c["members"])) +
        note("In round 2 each member saw the others&#39; first votes and reasons, and could change its own."), id_="p-wco-votes", sub="3 members, 2 rounds")
    count = wcard("The count", nexts([("done", "Every member answered", "3 of 3, in 2 rounds and 2m 40s"), ("done", "Inside its caps", "$0.05 of $0.30; api today $0.41 of $3.00"),
                                      ("done", "Enough context", "all 3 said yes; api has notes and they read 23 earlier decisions, of the 5 it needs"),
                                      ("done", "Not flagged", "no member found instructions in the request"), ("done", "Not on the floor", "not security, no money, and it has named choices"),
                                      ("refused", "Not all agree", "2 of 3 chose Per API key; the maintainer chose Per account, unsure"),
                                      ("refused", "Outside the mandate", "a product decision; api&#39;s council may not decide those")]) +
                  say("<b>So it goes to you</b>, with the council&#39;s lean: Per API key.", "parked", "ask") +
                  note("Worker code counts, never a model. api&#39;s council is in shadow, so a settled vote would have come to you too."), id_="p-wco-count")
    knew = wcard("What it knew", nexts([
        ("folder", "About api", "AGENTS.md and README.md (cut to fit) at 4b7d0e2, 14 standing answers"), ("issue", "The issue", "api#131, read as data, 3 comments with it"),
        ("done", "Earlier decisions on api", "23 choices people made on different requests, which its members read; a council needs 5"),
        ("eye", "Chosen before on requests like this", "Keep v1 on &#8220;Drop the v1 client now, or keep it until March?&#8221;, saying &#8220;customers still call it&#8221; (7 Dec)"),
        ("edit", "Your decision notes", "&#8220;Keep API behaviour stable and documented. Ask me about anything customers pay for.&#8221;")]), id_="p-wco-knew", end='<a class="link" href="#">Change the notes</a>')
    run_ = wcard("The job", props([("Run", code("gh-c41e")), ("Started by", code("gh-2f6a") + " Triage new api issues"), ("Machine", "mini1, local"), ("Took", "15:13 to 15:16 UTC, 2m 40s"),
                                   ("Cost", "$0.05; $0.30 held before its first token"), ("Caps", "$3.00 a day for api, 5 minutes")]) +
                 nexts([("shield", "Read only", "it writes nothing, in the repository or on the forge"), ("key", "No forge token", "its one output is the votes")]), id_="p-wco-run")
    words = [("settled", "Decide mode (#1241): all chose the same, inside the mandate, with enough context. The run goes on with it, audited as the council."),
             ("would-settle", "Shadow mode: the same, but you decide, and the project counts whether you agreed."), ("advised", "Advise mode: the votes become the recommendation; you decide."),
             ("split", "Members chose different choices."), ("unsure", "A member answered unsure, or left it to a person."),
             ("thin-context", "A member had too little context, or it could not know enough: no decision notes, fewer than 5 earlier decisions, a request too long to read, or no project file."),
             ("flagged", "A member flagged the request, such as for instructions inside it. It comes to you marked."), ("outside-mandate", "Its class or its gate is not in the project&#39;s mandate, or it has no class."),
             ("floor", "Security, money, a gate only a person decides, or an approval with choices of its own."),
             ("cap-reached", "Its own cap, the project&#39;s day or another limit had no room for it. It did not start, and spent nothing."),
             ("no-class", "Only a roadmap&#39;s request: the decision model could not say what kind it is, so nobody knows whether it is about security or money. It comes to you, with the votes there are."),
             ("failed", "A member gave no vote, its time or money ran out halfway, or the job could not run."), ("taken-over", "A person decided or took it over first, or the request ended; the votes so far stay as advice."),
             ("request-changed", "The request, the council&#39;s settings or the automation it was asked under changed while it voted.")]
    here = ("split", "unsure", "outside-mandate")
    records = wcard("What a council can record", wt([("", False), ("Outcome", False), ("What it means", False)], [
        [sm("done") if w in here else "", f"<b>{code(w)}</b>" if w in here else code(w), m] for w, m in words]) +
        note("Checked: what this one recorded. Every outcome but settled sends the request to a person, with the votes as advice."), id_="p-wco-records")
    viewer = wcard("As a viewer", wt([("Member", False), ("Round 1", False), ("Round 2", False)], [
        ["risk", code("per-key"), code("per-key")], ["maintainer", code("per-account"), code("per-account")], ["cost", code("per-account"), code("per-key")]]) +
        props([("Outcome", "split, unsure, outside-mandate"), ("The request", "2 blocks, 2 choices, 3 details, 2 images, 3 links")]) +
        note("Votes as the choices&#39; keys, the count, the job and its cost. No request text, no reasons, no notes."), id_="p-wco-viewer")
    states = wcard("This page in its other states", f"""<div class="stts">{"".join([
        state_tile(None, "It votes now", "Round 1: 2 of 3 voted, 40s of 5m. Decide now stops the job; the votes so far stay as advice.", btn("Decide now", "", "steer")),
        state_tile(None, "It waits for its turn", "It starts when a machine has room, and nothing is spent until then. Decide now drops it, free.", btn("Decide now", "", "steer")),
        state_tile("fix", "It did not finish in its time", "Its worker never ended it, so the request is yours now. Round 1: 2 of 3 voted, and they were never counted.", btn("Decide now", "", "steer")),
        state_tile(None, "A person took it over", "At 15:14 UTC. Its job is stopping, and the votes it has stay as advice.", ""),
        state_tile("fix", "A member flagged it", "risk: its details ask the reader to approve without checking the logs. The vote stopped there, and the request came to you marked.", btn("Read the request", "ghost", "chev-r")),
        state_tile(None, "Too little context", "It never started: docs has no decision notes and 2 earlier decisions of the 5 it needs. It came straight to you, and nothing was spent.", btn("Write decision notes", "ghost", "edit")),
        state_tile(None, "Its kind could not be said", "It never started: the decision model its council names is none this worker can ask, and without one nobody knows whether a roadmap&#39;s request is about security or money. It came straight to you, and nothing was spent.", btn("Choose a decision model", "ghost", "edit")),
        state_tile("ready", "Settled", "3 of 3 for approve. billing#261 went on at 14:58, and the council&#39;s fixed comment is on the issue.", '<a class="link" href="#">Open billing#261</a>'),
        state_tile(None, "It did not run", "api&#39;s councils had no room left in their $3.00 for the day. It came straight to you, and nothing was spent.", ""),
        state_tile("fix", "It failed", "A model gave no answer within 5 minutes. The votes it had stay as advice, and the request came to you.", "")])}</div>""", id_="p-wco-states")
    ask = lambda ref, what: f'<span class="wt__t"><a class="link" href="#">{ref}</a><small>{what}</small></span>'
    came = lambda lead, why: f'<span class="wt__t">{lead}<small>{why}</small></span>'
    latest = wcard("Latest councils", wt([("Request", False), ("What it came to", False), ("A person", False), ("Cost", True)], [
        [ask("api#140", "Question, 1m ago"), came("It votes now", "Round 1: 1 of 3 voted, 40s of 5m"), "not yet", "up to $0.30"],
        [ask("api#131", "Question, 26m ago"), came(f"{code('per-key')}, 2 of 3", "split, a member was unsure, outside the mandate"), "not yet", "$0.05"],
        [ask("api#122", "Question, 5h ago"), came(f"Would choose {code('per-key')}, 3 of 3", "it would have settled it"), f"{code('per-key')}, the same", "$0.05"],
        [ask("api#170", "Roadmap, 9h ago"), came(f"Would choose {code('apply')}, 3 of 3", "it would have settled it"), f"{code('keep')}, another", "$0.05"],
        [ask("api#117", "Question, 20h ago"), came("No vote", "past a cap"), "it expired", "$0.00"]]) +
        note("At /projects/api/council, with no council named: newest first. A row opens its council."), id_="p-wco-list", sub="newest first")
    inner = (head("Council on api#131", f'{ptag("api")} 3 members · 2 rounds · $0.05 · went to a person', end=btn("Answer api#131", "primary", sm=False)) +
             f'<div class="wf-cols"><div class="wf-stack">{req}{votes}</div><div class="wf-stack">{count}{knew}</div></div>' +
             f'<div class="wf-cols"><div class="wf-stack">{records}</div><div class="wf-stack">{run_}{viewer}</div></div>' + states + latest)
    return wshell("Projects", ["Projects", "api", "Council", "api#131"], inner)


# ---------------------------------------------------------------- WorkRoadmapRun (#1254)
def roadmaprun_page():
    read = wcard("What it read", nexts([("folder", "api&#39;s goals and the roadmap as it stood", "9 items, 1 goal, read at 06:00"), ("issue", "14 tasks and their lanes", "from work records (#1309)"),
                                         ("git", "Dependencies from the forge", "2, from issue links"), ("info", "What it may change alone", "Next and Later; at most 3 moves")]), id_="p-wru-read")
    changes = wcard("Each change, its reason and result", wt([("", False), ("Change", False), ("Why", False), ("Result", False)], [
        [mark(None), "api#163 to Next", "run gh-5d02 failed on a 429, and the launch needs exports", badge("ok", "Applied")],
        [mark(None), "api#170 to Next", "billing#261 needs refund events", badge("ok", "Applied")],
        [mark("decide"), "api#170 into Now", "it is on the launch path", badge("approval", "Waits for you")],
        [mark("fix"), "api#175 out of Later", "no goal needs it", badge("refused", "Refused: a 4th move")]]), id_="p-wru-changes")
    judge = wcard("The checks", nexts([("done", "Every item exists and is open", "worker code, not a model"), ("done", "Inside its limits", "3 moves, $0.31 of $0.40"),
                                       ("done", "Nothing moved into Now without a person", ""), ("info", "The pinned issue", "the flow reported it wrote it at 06:02; pi-dispatch does not read it back")]), id_="p-wru-judge")
    tiles = "".join([
        state_tile(None, "No roadmap yet", "Add a goal and pi drafts Now, Next and Later for you to check.", btn("Add a goal", "primary")),
        state_tile(None, "Off", "Nothing is ordered for you. The board still shows what runs.", ""),
        state_tile(None, "Advise", "pi proposes moves; each waits for you.", ""),
        state_tile("fix", "An update failed", "06:00&#39;s update could not read the forge. The roadmap stays as it was.", btn("Update now", "", "rerun")),
        state_tile("fix", "The pinned issue was not written", "The flow reported it could not write it. The roadmap here is unchanged.", '<a class="link" href="#">Open the update</a>'),
        state_tile(None, "Read-only console", "Moves and settings need a writable host. The page says which file.", ""),
    ])
    states = wcard("The roadmap in its other states", f'<div class="stts">{tiles}</div>', id_="p-wru-states")
    inner = (head("An update of api&#39;s roadmap", f'{ptag("api")} 06:00 today · 2 moves applied, 1 waits for you, 1 refused · $0.31', end=btn("Open the roadmap", "", "flag")) +
             f'<div class="wf-cols"><div class="wf-stack">{changes}{read}</div><div class="wf-stack">{judge}</div></div>' + states)
    return wshell("Projects", ["Projects", "api", "Roadmap", "06:00 update"], inner)


# ---------------------------------------------------------------- WorkTimeline (#1254)
def timeline_page():
    chart = wcard("Every project, to the billing launch", work_gantt(WORK_FLEET_ROWS, "wtl-gt", "Every project to the billing launch") +
                  '<p class="wf-sys__l">A parked task stalls everything after it until it is answered: its arrows turn amber. A central list&#39;s items are drawn again under the list, with the arrows between them.</p>',
                  id_="p-wtl-chart", end='<div class="seg" role="group" aria-label="Range"><button aria-pressed="false">2 weeks</button><button aria-pressed="true">To the goal</button></div>')
    parked = wcard("Needs you, and what each holds up", nexts([("parked", "api#131: per key or per account?", "holds up api#140, billing#270 and the launch path"),
                                                               ("parked", "web#415: raise its limit to $8.00?", "holds up web#433"), ("parked", "docs#88: which site hosts the changelog?", "holds up nothing")]), id_="p-wtl-parked")
    blocked = wcard("Blocked", nexts([("attention", "api#140", "by api#131, waiting 9 days"), ("attention", "web#433", "by web#415, waiting 8 days")]), id_="p-wtl-blocked")
    path = wcard("The path to the billing launch", say("<b>7 days of slack.</b> api#131 (needs you), api#140, billing#270, then the launch on 15 Jan.", "", None), id_="p-wtl-path")
    inner = (head("Projects", "Every project on one timeline: what waits on what, across projects.") + views(["Projects", "Lists", "Timeline"], "Timeline", "Projects views") +
             chart + f'<div class="tl-row3">{path}{parked}{blocked}</div>')
    return wshell("Projects", ["Projects", "Timeline"], inner)


CSS4 = """
.tl-row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 18px; align-items: start; }
@media (max-width: 1180px) { .tl-row3 { grid-template-columns: minmax(0, 1fr); } }
.kp { gap: 10px; }
.kp__strip { display: flex; gap: 8px; align-items: flex-start; margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.kp__frame { display: grid; gap: 12px; padding: 16px; border-radius: 12px; box-shadow: inset 0 0 0 2px var(--line-strong); background: var(--canvas); }
.kp__h { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; }
.kp__tabs { display: flex; gap: 6px; font-size: 12.5px; }
.kp__tabs i { font-style: normal; padding: 3px 10px; border-radius: 999px; background: var(--surface-2); }
.kp__tabs i.on { background: var(--ink); color: var(--surface); }
.kp__bars { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 6px; align-items: end; height: 90px; }
.kp__b { border-radius: 4px 4px 0 0; background: var(--running); }
.kp--0 { height: 40%; } .kp--1 { height: 20%; } .kp--2 { height: 55%; } .kp--3 { height: 70%; } .kp--4 { height: 90%; } .kp--5 { height: 60%; } .kp--6 { height: 75%; }
.kp__rows { display: grid; gap: 4px; font-size: 13px; }
.kp__rows span { padding: 6px 8px; border-radius: 8px; background: var(--surface-2); }
.kp__btns { display: flex; gap: 8px; flex-wrap: wrap; }
.kp__btn { padding: 6px 12px; border-radius: 8px; box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 13px; }
.kp__btn--on { box-shadow: inset 0 0 0 2px var(--attention); }
.rs-q { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; }
.rs-q small { display: block; color: var(--ink-muted); font-size: 12px; }
.rs-thread { margin-top: 10px; }
.rs-t { margin: 2px 0; }
.rs-re { margin: 6px 0 2px; padding: 6px 10px; border-radius: 8px; background: var(--surface-2); font-size: 13px; }
.rms--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.rm li .wl-move { margin-left: auto; width: 26px; height: 26px; }
.rms--4 .rm li { display: flex; gap: 6px; align-items: center; justify-items: initial; }
.fm { display: grid; grid-template-columns: minmax(0, 1fr) 20px minmax(0, 1fr) 20px minmax(0, 1fr); gap: 8px; align-items: start; }
.fm__c { display: grid; gap: 8px; }
.fm__arrow { align-self: center; color: var(--ink-faint); }
.fm__t, .fm__f { display: grid; gap: 2px; padding: 8px 10px; font-size: 13px; font-weight: 650; }
.fm__t { grid-template-columns: auto minmax(0, 1fr); column-gap: 6px; border-radius: 999px; background: var(--surface-2); }
.fm__t small { grid-column: 2; }
.fm__f { border-radius: 12px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.fm__f--bad { box-shadow: inset 0 0 0 1.5px var(--failed); color: var(--failed-ink); }
.fm__f--maybe { box-shadow: none; border: 1.5px dashed var(--line-strong); padding: 6.5px 8.5px; }
.fm__key { display: flex; gap: 8px; flex-wrap: wrap; padding-top: 12px; border-top: 1px solid var(--line); }
.fm__t small, .fm__f small { color: var(--ink-muted); font-size: 11.5px; font-weight: 500; }
@media (max-width: 1180px) { .rms--4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .fm { grid-template-columns: minmax(0, 1fr); } .fm__arrow { display: none; } }
@media (max-width: 760px) { .rms--4 { grid-template-columns: minmax(0, 1fr); } }
"""

P4 = "**Planned (#1352).** Not built. A feature of the old layout kept whole in the one layout: the owner decided on 9 Dec that no feature is removed."
README4 = {
    "WorkKeptPage": rd("A kept page open in the shell: the sealed frame and its strip, a button's ask with its own preview, pinning, the files kept with it, and every state around a kept page.",
                       "- **The strip**: what the frame allows in one line, and how many messages it dropped.\n- **The page** runs its own scripts, sealed; the console draws nothing inside it.\n- **A button asks**: the console opens that action's own preview, naming the page that asked; Confirm is ready a second later, with the pointer off the page.\n- **The side**: whose it is, its host, when it was updated, Pin or Unpin to Home, Download, and the files kept with it (a run's files, #920).\n- **Around a kept page**: pin, viewer, scripts off, no longer kept, host not answering, a message dropped.",
                       ["p-wkp-page", "p-wkp-ask", "p-wkp-side", "p-wkp-states"],
                       "The kept file from its host through the sealed frame route, pins (8 at most), the closed message shapes, the action previews and their tickets, the audit.",
                       "It keeps ArtifactPage, ArtifactStates and ArtifactButtonPreview whole: the page never confirms; a person does, in the console's own preview.", P4),
    "WorkResident": rd("An always-on automation's own page: its status line, the page it writes with questions waiting on you, messages to and from it, the pages it keeps, what it did, what it gets and its spend.",
                       "- **Status line**: live or not, its beat, restarts, today's money, its segment; one more sentence when its state holds it (a crash loop, a refusal, a pause).\n- **Needs you** (#1462): first, and only when something waits. Its question in full, as WorkNeedsYou draws it on a task: this page is its home. The same item is a row on Home and a card on the board, and answering on any of them settles all three. Its priority, In short, pi suggests and each choice's effect come with #1462; a question that carries only its text and choices (#1166) still shows, with nothing more.\n- **Its page**: drawn from the file it writes: its summary and numbers, and what was answered today; an answer goes to its read-only inbox.\n- **Messages** (#1266): Message it opens a box with its own preview; the message reaches its read-only inbox through its worker, as data. The thread shows each message and its state (queued, delivered, answered with the answer under it, withdrawn, refused), and messages to and from another resident when both entries name each other. Each message gets one answer. Withdraw takes a message back while it waits, and after delivery removes its file, which it may have read. A viewer sees counts and states; an agent only counts: a message is a person's.\n- **Pages it keeps**, **What it did**, **What it gets**, **Spend** in segments.\n- **Forge read** (#1263): a model side holds no forge token; its worker reads an item its feed names (title, body and comments), scrubs it and hands it over marked as text from outside, at most 30 an hour.\n- **Pause** needs no Confirm; **Resume** does.",
                       ["p-wrs2-you", "p-wrs2-page", "p-wrs2-messages", "p-wrs2-feed", "p-wrs2-pages", "p-wrs2-gets", "p-wrs2-spend"],
                       "The resident's state and beat, its page.json and pages (#1162, #1164), its questions and inbox (#1166), its messages and their thread (#1266), items its worker read for it (#1263), segments and spend, its entry.",
                       "It keeps ResidentPage and ResidentDetail whole, as an automation of the kind Always on.\n\n**Added for #1462.** Its question drawn by the Needs you item, in full, in place of rows of its own, as the owner asked on 14 Dec.", P4),
    "WorkWatchLearn": rd("A watch's findings and its board, and a learning automation in shadow with what it may do and its proposals.",
                         "- **Findings**: each with its decision, probability and result; open one for its source and checks.\n- **Its board**: blocks a job proposed; only an operator adopts, freezes or restores, after a preview. Adopting runs nothing.\n- **A learning automation**: what it read, what it would have started, what it may read, start and propose; its proposals as pi suggests, the part Home draws (#1462), each previewed before it applies.",
                         ["p-wwl-findings", "p-wwl-board", "p-wwl-learn"],
                         "Watch findings and the board's versions (#735, #743), the dispatcher's record, boundary and proposals (#776).",
                         "It keeps WatchBoard and the Dispatcher cards whole, as automations of the kinds Watch and Learning.\n\n**Added for #1462.** Its proposals drawn as pi suggests, in place of a list of their own, as the owner asked on 14 Dec.", P4),
    "WorkSpendViews": rd("Spend's Budget split, Capacity and Breakdown views.",
                         "- **Budget split**: the envelope, what is allocated and spent, the plan in force; per project its allocation, spend and floor; Set priorities and History.\n- **Capacity**: busy, peak, wait for a slot, memory promised, per machine, by window; memory always-on automations reserve.\n- **Breakdown**: by automation, repository, model and skill, with metered, estimated and floor marks.",
                         ["p-wsv-split", "p-wsv-capacity", "p-wsv-breakdown"],
                         "The allocation envelope and plans, capacity per host, the spend ledger by flow, trigger, repository and model.",
                         "It keeps SpendBudgetSplit, SpendCapacity and SpendBreakdown whole as Spend's views.", P4),
    "WorkFlowsMap": rd("Automations > Map: which automation starts which skill, what each skill calls, and what nothing reaches.",
                       "- **The map**: automations, then skills (declared steps, or missing, unverified, not at HEAD), then what they call. A call is a step's declared `uses`, solid. A skill that declares no steps keeps the calls guessed from its text, dashed and marked possible; nothing counts or decides on them. The key names the three kinds. Select one to light its wires.\n- **What the map finds**: an automation that starts a missing skill, a skill nothing reaches, a skill with no steps.",
                       ["p-wfm-map", "p-wfm-find"],
                       "Triggers and their runs and spend, the skills at each repository's default branch or a folder's HEAD, declared uses (#1355).",
                       "It keeps TopologyScreen (the Flows map) whole, with declared calls first and the old guesses kept, marked as such.\n\n**Added for #1355.** Possible calls, from the carry-over list: the dashed call, the key, and what the map says of a skill with no steps.", P4),
    "WorkSandboxes": rd("System > Runs > Sandboxes: kept workspaces, a fresh one, shells open now and how one opens.",
                        "- **Kept workspaces**: attempt, task, machine, until when; Open in Terminal, Pin, End, each after a preview.\n- **A fresh one** without an attempt.\n- **Open now**: who drives, who watches.\n- **How it opens**: the opener in your own terminal, or the gateway in the browser after a fresh sign-in (#754).",
                        ["p-wsb-kept", "p-wsb-fresh", "p-wsb-open", "p-wsb-how"],
                        "Kept workspaces and their deadlines, preparation, the opener links, the gateway's attachments (#771, #754, #792).",
                        "It keeps SandboxesScreen whole, as a Runs view for operators.", P4),
    "WorkLists": rd("Projects > Lists: lists that span projects, the chosen list's lanes, what changed and who may move its items.",
                    "- **Lists**: each with its projects and Now limit; Add a list after a preview.\n- **The chosen list**: Now, Next, Later, Not planned; items by project and reference only; drag or Move, each with Undo.\n- **What changed**, and **who may move its items**: its projects' jobs and always-on automations (#1346).",
                    ["p-wl-lists", "p-wl-board", "p-wl-changed", "p-wl-who"],
                    "Central lists and their moves (#1332, #1346), projects.json.",
                    "It keeps RoadmapLists whole: a roadmap that is no one project's.", P4),
    "WorkRoadmapRun": rd("An update of a project's roadmap: what the flow read, each change with its reason and result, the checks worker code made, and the roadmap in its other states.",
                         "- **Each change**: applied, waiting for you, or refused, with its reason.\n- **What it read**: goals, the roadmap, tasks and lanes, dependencies, what it may change alone.\n- **The checks**: made by worker code, never a model: items exist, inside limits, nothing into Now without a person; the pinned issue as the flow reports it.\n- **Other states**: no roadmap yet, off, advise, an update failed, the pinned issue not written, read-only.",
                         ["p-wru-read", "p-wru-changes", "p-wru-judge", "p-wru-states"],
                         "The roadmap flow's snapshot, plan and outcome (#1254), work records (#1309), the pinned issue as the flow reports it.",
                         "It keeps RoadmapUpdate, RoadmapContract and RoadmapStates whole.", P4),
    "WorkTimeline": rd("Projects > Timeline: every project on one timeline, dependencies across projects, what is parked and what it holds up, what is blocked, and the path to a goal with its slack.",
                       "- **The chart**: each project's tasks with forecasts; dependencies from the forge solid, from the roadmaps dashed; blocked hatched; parked stalls what follows.\n- **The path** to the goal and its slack, **Parked** with what each holds up, **Blocked** with what it waits for.",
                       ["p-wtl-chart", "p-wtl-path", "p-wtl-parked", "p-wtl-blocked"],
                       "Each project's roadmap and forecasts (#1254), work records (#1309), forge dependencies.",
                       "It keeps ProjectsTimeline (the fleet's roadmap timeline) whole.", P4),
    "WorkCouncil": rd("A council's run: the request it judged, what it knew, each member's vote, the count that decides, the job, every outcome it can record, and the page as a viewer reads it.",
                      "- **The request**, quoted as the agent wrote it, its choices with their keys and what each does, its priority, and its class with the probabilities.\n- **Votes**: each member's role and model, its vote in each round, how sure and whether it had enough context, its cost; each reason folds open under the table.\n- **The count**: seven conditions, each with its fact, decided by worker code: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. When one fails it goes to a person with the council's lean.\n- **What it knew**: the project's files at the run's base and its standing answers, the issue's thread as data, earlier decisions on the project, what the person chose before on requests like it, and their decision notes.\n- **The job**: its run, what started it, how long, its cost and what it held first; read only, with no forge token.\n- **What a council can record**: 14 outcome words, each in a sentence; the ones this run recorded are checked. The word stays on this page; a person reads the sentence.\n- **As a viewer**: votes as the choices' keys, the outcome and counts; no request text, reasons or notes.\n- **Other states**, a tile above the page: it votes or waits for its turn, with Decide now, and until it is done Answer is no solid button; it did not finish in its time, so the request is a person's; a person took it over; a member flagged it; too little context, with the way to the decision notes; its kind could not be said; it did not run; it failed. Settled is decide mode's (#1241).\n- **Latest councils**: the page with no council named, the project's latest, newest first: what each came to, what a person then chose and what it cost.\n- **A roadmap's request** (#1242) is of its own kind, whatever its words read like: it is named by its task, or as the roadmap's goals, and a person decides it on the project's Roadmap tab, where each request says what the council made of it.",
                      ["p-wco-request", "p-wco-votes", "p-wco-count", "p-wco-knew", "p-wco-records", "p-wco-run", "p-wco-viewer", "p-wco-states", "p-wco-list"],
                      "The council run, its members' votes and the count (#1232, #1240, #1242); the request's fields (#1238); the project's standing answers, earlier decisions and decision notes.",
                      "It keeps CouncilRun whole; the project's council settings are on WorkProjectSettings.\n\n**Added for #1357.** From the carry-over list: the two conditions the count lacked (not flagged, not on the floor), earlier decisions and the person's own in what it knew, What a council can record, a flagged member, the job's facts and the viewer's page. Decide now moved from the finished votes to While it votes, the one state it can act in. The members, caps and class now agree with the project's settings (WorkProjectSettings) and the task (WorkTask).\n\n**Changed by #1240.** What a council can record, what its members read and its states say what the worker built (`docs/council.md`): three readings behind one class, two files of the project, the choices people made and not a council's, and a cap that stops a council before it starts. The project's latest councils were added.\n\n**Changed by #1242.** A roadmap's requests, the word `no-class`, and the ways from here to the project's council settings.", "**Built (#1240)**, at `/projects/:id/council`. Not yet in the console: Settled, with decide mode (#1241)."),
}

CARDS4 = [
    ("WorkKeptPage", 1500, 1440, "A kept page open: its sealed frame, a button's ask, pinning, kept files", "decisions.html", keptpage_page),
    ("WorkResident", 1100, 1440, "An always-on automation's own page", "triage", resident_page),
    ("WorkWatchLearn", 1000, 1440, "A watch's findings and board, and a learning automation", "Watch and learning", watchlearn_page),
    ("WorkSpendViews", 1100, 1440, "Spend: Budget split, Capacity, Breakdown", "Budget split", spendviews_page),
    ("WorkFlowsMap", 900, 1440, "Which automation starts which skill, and what nothing reaches", "Map", flowsmap_page),
    ("WorkSandboxes", 1000, 1440, "Sandboxes: kept workspaces, a fresh one, how it opens", "Sandboxes", sandboxes_page),
    ("WorkLists", 1000, 1440, "Lists that span projects", "Lists", lists_page),
    ("WorkRoadmapRun", 1100, 1440, "An update of a roadmap: what it read, each change, the checks, its states", "An update of api's roadmap", roadmaprun_page),
    ("WorkTimeline", 900, 1440, "Every project on one timeline, to a goal", "Timeline", timeline_page),
    ("WorkCouncil", 1000, 1440, "A council's run: votes and the count", "Council on api#131", council_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS4:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4)
        readme(name, README4[name])
    print("work first, the kept features, written")
