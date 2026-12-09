"""Work first (#1352), the rest of the console: every main page in the new shell, each with what the open issues add.

Cards:
- WorkProjects: Projects: each project as a card, how it is going, and what spans projects (#1316, #1318, #1319).
- WorkProject: one project's Overview: goal, board, delivered work, health, knowledge, council, views (#1308, #1316,
  #1317, #1242, #1328, #1329).
- WorkRuns: System > Runs: every attempt with its status mark, what was delivered, questions runs keep asking (#1308,
  #1314, #1271, #1325).
- WorkRun: one attempt: its outcome, what pi did, what the agent could read (#1308, #1309, #1311).
- WorkAutomation: one automation: its chain, what applies to its jobs, merging by risk, follow-ups (#1310, #1325,
  #1315, #1309, #1321, #1311, #1320).
- WorkFleet: System > Fleet: machines with labels and versions, and what is in line with a lever each (#1321, #1336,
  #1338, #1339).
- WorkSpend: System > Spend: what it cost and what it delivered, by project (#1308, #1318, #1312).
- WorkModels: Spend > Models: models compared by delivered work, and cooldowns a person can clear (#1313, #1337).
- WorkSettings: System > Settings: every setting a control, integrations, notifications (#1293, #1323, #1326, #1264,
  #1265, #1322).
- WorkIssues: every open issue, and the card that shows it or why none does."""
from gen_work import *

# ---------------------------------------------------------------- shared
def wt(headers, rows, cls=""):
    th = "".join(f'<th scope="col"{" class=num" if n else ""}>{h}</th>' for h, n in headers)
    tr = "".join("<tr>" + "".join(f'<td{" class=num" if headers[i][1] else ""}>{c}</td>' for i, c in enumerate(r)) + "</tr>" for r in rows)
    return f'<div class="wt-wrap"><table class="wt{(" " + cls) if cls else ""}"><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table></div>'


def stat(label, value, sub="", tone=""):
    return f'<div class="wf-stat{(" tone-" + tone) if tone else ""}"><span>{label}</span><b>{value}</b>{f"<small>{sub}</small>" if sub else ""}</div>'


def stats(items, id_=""):
    i = f' id="{id_}" data-panel' if id_ else ""
    return f'<div class="wf-stats"{i}>' + "".join(stat(*x) for x in items) + "</div>"


def lanebar(counts):
    """A project's tasks by lane: one segment per task, then the counts."""
    seg = "".join(f'<span class="lb__s tone-{t}"></span>' * n for t, n in counts)
    keys = "".join(f'<span class="tone-{t}"><i></i>{n} {w}</span>' for (t, n), w in zip(counts, ["in line", "working", "need you", "in review", "to merge"]) if n)
    return f'<div class="lb"><div class="lb__bar" role="img" aria-label="{sum(n for _, n in counts)} tasks by lane">{seg}</div><div class="lb__k">{keys}</div></div>'


SYSTEM_TABS = {"Runs": ["Runs", "Outcomes", "Zero touch", "Kept pages"], "Spend": ["Spend", "Budget split", "Capacity", "Breakdown", "Models"]}


def subtabs(names, cur, label):
    return f'<nav class="wf-views" aria-label="{label}">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in names) + "</nav>"


# ---------------------------------------------------------------- WorkProjects
PROJS = [
    dict(p="api", repos="acme/api, acme/api-docs", goal=("flag", "Billing launch, 15 Jan", "7 days of slack"), lanes=[1, 1, 1, 2, 0],
         merged="23", cpm="$1.40", spend=("$9.80", "$28.75", .34), health=("attention", "CI red 6h, its target is 4h"), council="council in shadow, 9 of 10"),
    dict(p="web", repos="acme/web", goal=("flag", "Billing launch, 15 Jan", "on its path: Date format for exports"), lanes=[1, 1, 1, 1, 1],
         merged="31", cpm="$1.12", spend=("$12.40", "$30.00", .41), health=("ok", "3 health targets met"), council=""),
    dict(p="billing", repos="acme/billing, acme/billing-ui, a folder", goal=("flag", "Billing launch, 15 Jan", "7 days of slack"), lanes=[0, 1, 1, 0, 0],
         merged="9", cpm="$2.05", spend=("$14.10", "$35.00", .40), health=("ok", "2 health targets met"), council=""),
    dict(p="docs", repos="acme/docs", goal=None, lanes=[0, 0, 1, 0, 0], merged="6", cpm="$0.48", spend=("$1.90", "$8.00", .24), health=None, council=""),
    dict(p="ops", repos="2 folders on mini1, no pull requests", goal=None, lanes=[1, 0, 0, 0, 0], merged="none", cpm="none", spend=("$0.75", "$5.00", .15), health=None, council=""),
]
LANE_TONES = ["idle", "running", "parked", "attention", "ok"]


def project_card(d):
    counts = list(zip(LANE_TONES, d["lanes"]))
    bar = lanebar(counts)
    goal = (f'<p class="pc__goal">{sm(d["goal"][0])}<span><b>{d["goal"][1]}</b> · {d["goal"][2]}</span></p>' if d["goal"]
            else '<p class="pc__goal pc__goal--none">No goal date yet. <a class="link" href="#">Set one</a></p>')
    health = (f'<p class="pc__h tone-{d["health"][0]}"><span class="dot"></span>{d["health"][1]}</p>' if d["health"] else
              '<p class="pc__h pc__h--none">No health targets</p>')
    council = f'<span class="pc__c">{sm("fleet")}{d["council"]}</span>' if d["council"] else ""
    sp, cap, pct = d["spend"]
    return f"""<article class="pc">
  <div class="pc__top">{ptag(d["p"])}<span class="pc__r">{d["repos"]}</span></div>
  {goal}
  {bar}
  <dl class="pc__n"><div><dt>Merged, 30 days</dt><dd>{d["merged"]}</dd></div><div><dt>Per merged change</dt><dd>{d["cpm"]}</dd></div></dl>
  {meterrow("This week", f"of {cap}", pct, sp, cap)}
  <div class="pc__f">{health}{council}</div>
</article>"""


def projects_page():
    cards = "".join(project_card(d) for d in PROJS)
    grid = f'<div class="pcs" id="p-wps-grid" data-panel>{cards}<a class="pc pc--new" href="#">{ic("plus")}<b>New project</b><small>Group repositories and folders, give it a goal and a budget</small></a></div>'
    across = wcard("Across projects", f"""<ul class="wf-next">
  <li>{sm("chain")}<span><b>Export filters, in the API and the page</b><small>2 parts, api#168 and web#527: merged together, api first. Ready when web&#39;s checks pass.</small></span></li>
  <li>{sm("flag")}<span><b>Billing launch, 15 Jan</b><small>api, web and billing: 7 days of slack. api#131 waits for you on its path.</small></span></li>
</ul>""", id_="p-wps-across", end='<a class="link" href="#">Timeline</a>')
    inner = (head("Projects", "What each project works toward, and how it is going", end=btn("New project", "primary", "plus", sm=False)) +
             views(["Cards", "Timeline", "Lists"], "Cards", "Projects views") + grid + across)
    return wshell("Projects", ["Projects"], inner)


# ---------------------------------------------------------------- WorkProject (api, Overview)
def project_page():
    goal = wcard("Goal", f"""<p class="wf-q">Stable exports for the billing launch on 15 Jan.</p>
  <div class="tk__prog">{pbar(6 / 11, "ok", "6 of 11 done", h=8)}<small>6 of 11 done</small></div>
  <p class="wf-goal">{sm("flag")}<span><b>7 days of slack.</b> On its path: api#131 (waits for you), then Retry exports on HTTP 429 and Cursor pagination.</span></p>""",
                 id_="p-wp-goal", end='<a class="link" href="#">Roadmap</a>')
    lanes = [("line", "In line", ["Retry exports on HTTP 429"]), ("work", "Working", ["Clear error for expired keys"]),
             ("you", "Needs you", ["Export limit: per API key or per account?"]), ("review", "In review", ["Rotate the staging key", "Export filters (2 parts)"])]
    lt = {"line": "idle", "work": "running", "you": "parked", "review": "attention"}
    cols = "".join(f'<div class="mini tone-{lt[k]}"><b>{n} <span>{len(ts)}</span></b>' + "".join(f"<span>{t}</span>" for t in ts) + "</div>" for k, n, ts in lanes)
    board_ = wcard("Board", f'<div class="minis">{cols}</div>', sub="5 tasks", id_="p-wp-board", end='<a class="link" href="#">Open the board</a>')
    delivered = wcard("Delivered, last 30 days", stats([("Merged", "23", "of 27 pull requests"), ("First pass", "78%", "merged as pi first pushed it"),
                                                         ("To merge", "5h", "median"), ("Per merged change", "$1.40", "all its runs"), ("Reverted", "0", "")]),
                      id_="p-wp-delivered")
    health = wcard("Health", f"""<ul class="hl">
  <li class="tone-attention"><span class="dot"></span><span><b>CI on main is red for 6h</b><small>target: at most 4h · since 09:10 · pi opened api#171 and is on it</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>No open security issues</b><small>target: 0 · checked 12m ago</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>Oldest open bug: 9 days</b><small>target: at most 14 · checked 12m ago</small></span></li>
</ul><p class="wf-sys__l">Measured without a model, every 30 minutes.</p>""", id_="p-wp-health", end=btn("Targets", "ghost", "config"))
    knowledge = wcard("What api knows", f"""<p class="wf-say"><b>14 standing answers</b> that jobs and the council read. 2 need a re-confirm: their source file changed.</p>
  <div class="kn"><span class="kn__h">{pi_avatar("sm")}<b>pi proposes a note</b><small>from gh-a90d, 2h ago</small></span>
    <p>Run the export tests with <code class="wf-mono">EXPORT_FAKE=1</code>; the real exporter needs the staging key.</p>
    <span class="kn__s">Source: <code class="wf-mono">test/exports/README.md</code></span>
    <div class="tk__acts">{btn("Adopt", "primary", "done")}{btn("Edit, then adopt", "")}{btn("Dismiss", "ghost")}</div></div>""", id_="p-wp-knowledge", end='<a class="link" href="#">All 14</a>')
    council = wcard("Council", f"""{props([("Mode", "shadow: 9 of 10 toward its bar"), ("May decide", "convention, how-to"), ("Today", "1 it would have settled, 1 it split on"), ("Decision notes", "3, written by you")])}""",
                    id_="p-wp-council", end=btn("Settings", "ghost", "config"))
    chains = [("Fix api issues", "label pi:fix", ["api&#39;s fix skill: reproduce, fix, test", "checks", "review", "a person merges"]),
              ("Triage new api issues", "label pi:triage", ["api&#39;s triage skill: read, label, ask when unsure"]),
              ("api council", "a question pi parks", ["3 models vote", "you, when they split"]),
              ("api roadmap", "daily, and 15m after an event", ["updates Now and Next"])]
    cr = "".join(f'<li><span class="cr__n"><b>{n}</b><small>{w}</small></span><span class="cr__p">' + '<i class="cr__a" aria-hidden="true">→</i>'.join(f'<span>{x}</span>' for x in st) + "</span></li>" for n, w, st in chains)
    chains_card = wcard("How work runs in api", f'<ul class="cr">{cr}</ul><p class="wf-sys__l">Each automation has its own chain. The steps inside a job come from the skills in acme/api (<code class="wf-mono">.pi/skills</code>); pi-dispatch runs the boxes around them.</p>',
                        id_="p-wp-chains", end='<a class="link" href="#">Automations</a>')
    views_ = wcard("Views", f"""<ul class="vw">
  <li>{sm("layers")}<span><b>Board</b><small>the default: tasks by lane</small></span></li>
  <li>{sm("runs")}<span><b>Exports migration</b><small>a table of the 12 migration tasks, by repository</small></span></li>
  <li>{sm("eye")}<span><b>Retry storm map</b><small>drawn by pi in a sealed frame, from api&#39;s numbers; it cannot fetch or act</small></span></li>
</ul><div class="tk__acts">{btn("New view", "", "plus")}<span class="tk__note">or ask pi to propose one</span></div>""", id_="p-wp-views")
    tabs = views(["Overview", "Board", "Roadmap", "Timeline", "Exports migration", "Settings"], "Overview", "Project views")
    inner = (head("api", f'{ptag("api")} acme/api and acme/api-docs · 5 tasks · $9.80 of $28.75 this week', end=btn("New task", "primary", "plus", sm=False)) + tabs +
             f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{goal}{board_}{chains_card}{delivered}{views_}</div><div class="wf-stack">{health}{knowledge}{council}</div></div>')
    return wshell("Projects", ["Projects", "api"], inner)


# ---------------------------------------------------------------- WorkRuns
RUNS_W = [
    (None, "gh-8d14", "web", "Date format for exports", "Fix frontend issues", "mini1", "14m, running", "$0.38", "14m ago"),
    (None, "gh-5e7a", "api", "Clear error for expired keys", "Fix api issues · follow-up 1 of 3", "mini2", "3m, running", "$0.06", "3m ago"),
    ("ask", "gh-2f6a", "api", "Export limit: per API key or per account?", "Triage new api issues", "mini1", "asked after 11m", "$0.12", "26m ago"),
    ("fix", "gh-e9a0", "billing", "Round refunds to the cent", "Fix billing issues", "build3", "could not start", "$0.00", "47m ago"),
    ("ready", "gh-4c2e", "web", "Sort exports by date", "Fix frontend issues", "mini1", "18m", "$0.71", "52m ago"),
    ("decide", "gh-7b21", "web", "Finish the browser tests", "Fix frontend issues", "mini2", "asked after 38m", "$4.62", "1h ago"),
    ("ready", "gh-a40b", "api", "Rotate the staging key", "Fix api issues", "mini2", "22m", "$0.54", "3h ago"),
    ("ready", "gh-91c3", "api", "Bump the SDK pin", "Fix api issues", "mini1", "9m", "$0.22", "4h ago"),
]


def runs_page():
    rows = [[mark(m), code(r), f'{ptag(p)} <b>{t}</b>', a, h, took, c, w] for m, r, p, t, a, h, took, c, w in RUNS_W]
    table = wcard("Every attempt", wt([("", 0), ("Run", 0), ("Task", 0), ("Started by", 0), ("Machine", 0), ("Took", 0), ("Cost", 1), ("When", 0)], rows),
                  sub="today, newest first", id_="p-wrs-list",
                  end='<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">All</button><button aria-pressed="false">Needs you</button><button aria-pressed="false">Failed</button></div>')
    delivered = wcard("Delivered, last 7 days", stats([("Pull requests", "31", "opened"), ("Merged", "24", "of 27 closed"), ("First pass", "19", "of 24"),
                                                      ("Per merged change", "$1.31", "")]) + '<a class="link" href="#">Outcomes</a>', id_="p-wrs-delivered")
    asks = wcard("Questions runs keep asking", f"""<div class="kn"><span class="kn__h"><b>&#34;Which command runs the export tests?&#34;</b><small>asked 6 times in api this week</small></span>
  <span class="kn__h">{pi_avatar("sm")}<b>pi drafted an instruction</b></span>
  <p>Run the export tests with <code class="wf-mono">npm run test:exports</code> from the repository root.</p>
  <div class="tk__acts">{btn("Try it on the 6 runs", "", "play")}{btn("Adopt", "primary", "done")}</div>
  <span class="kn__s">Trying replays the kept runs with it; nothing changes until you adopt it.</span></div>""", id_="p-wrs-asks", end='<a class="link" href="#">Zero touch</a>')
    inner = (head("Runs", "Every attempt pi made, on every task. Open a task to see its attempts in its story.") +
             subtabs(SYSTEM_TABS["Runs"], "Runs", "Runs views") +
             f'<div class="wf-cols"><div class="wf-stack">{table}</div><div class="wf-stack">{delivered}{asks}</div></div>')
    return wshell("Runs", ["System", "Runs"], inner)


# ---------------------------------------------------------------- WorkRun (one attempt)
def run_page():
    outcome = wcard("Outcome", f"""{props([("Change", "pushed, 3 files · head 3f2a1c9"), ("Pull request", '<a class="link" href="#">#523</a> open, not a draft'),
                                              ("Checks", mark("ready") + " 9 of 9 passed at the head"), ("Review", "approved by sam"),
                                              ("Delivery", "waits for a person to merge"), ("First pass", "yes, so far")])}
  <div class="tk__acts">{btn("Merge #523", "primary", "pr")}<span class="tk__note">merging is yours: this automation holds no merge grant</span></div>""", id_="p-wr-outcome")
    did = steps_list(["Read the issue and the exports table", "Wrote a failing test: exports were in insertion order",
                      "Sorted by created date, newest first", "Ran the tests: 214 passed", "Opened pull request #523"], 5)
    what = wcard("What pi did", '<p class="wf-sys__l">The steps of web&#39;s frontend-fix skill, as pi reported them.</p>' + did + fold("Transcript", "<p>46 entries: 19 tool calls, 4 files read, 3 changed.</p>", sub="46 entries") , id_="p-wr-did")
    could = wcard("What the agent could read", f"""<ul class="wf-next">
  <li>{sm("key")}<span><b>Your model key: no</b><small>it held a job token that worked only through this host&#39;s relay, and died with the job</small></span></li>
  <li>{sm("git")}<span><b>A forge token for acme/web</b><small>one repository, one hour, revoked when the job ended</small></span></li>
  <li>{sm("shield")}<span><b>No other secrets</b><small>none named for this automation</small></span></li>
</ul>""", id_="p-wr-could")
    side = f"""<aside class="wf-card wf-side2" id="p-wr-props" data-panel aria-label="About this attempt">
  {props([("Task", ptag("web") + " web#516"), ("Attempt", "1 of 1 · " + code("gh-4c2e")), ("Started by", '<a class="link" href="#">Fix frontend issues</a>'),
          ("Took", "18m · 52m ago"), ("Cost", "$0.71 of its $2.00 limit"), ("Follow-ups", "none needed: checks passed")])}
  {fold("Under the hood", props([("Machine", "mini1, local"), ("Model", code("anthropic/claude-sonnet-5-5")), ("Loaded", "2 skills, 1 MCP server"), ("Session", code("pi/issue-516"))]), sub="machine, model, loaded")}
</aside>"""
    inner = (head("Sort exports by date", f'{mark("ready")} Attempt 1 · completed in 18m · its pull request waits for a merge',
                  end=btn("Open the task", "", "issue") + btn("Run again", "", "rerun")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{outcome}{what}{could}</div>{side}</div>')
    return wshell("Tasks", ["Tasks", "web#516", "Attempt gh-4c2e"], inner)


# ---------------------------------------------------------------- WorkAutomation (one automation)
def automation_page():
    stages = [("flag", "Plan", "the label pi:frontend, added by a person or the assistant", "41 tasks", True),
              ("bolt", "Build", "one job running web&#39;s frontend-fix skill, $2.00 a run", "41 started · 2 went to you", True),
              ("done", "Checks", "the repository&#39;s own", "36 passed first time", True),
              ("eye", "Review", "an independent reviewer, $0.50 a review", "35 reviewed · 1 sent to you", True),
              ("rerun", "Repair", "follow-ups: shadow, at most 3", "would have sent 3", False),
              ("pr", "Land", "a person merges; merge grant in shadow", "33 merged", True)]
    ch = "".join(f'<li class="ch{"" if on else " ch--off"}">{sm(i)}<b>{n}</b><small>{d}</small><span>{c}</span></li>' for i, n, d, c, on in stages)
    skill = ["Reproduce it in a browser test", "Fix it", "Run the unit and browser tests", "Screenshot before and after", "Open a pull request"]
    sk = "".join(f'<li><span class="wf-n">{i + 1}</span>{t}</li>' for i, t in enumerate(skill))
    inside = f"""<div class="ins">
  <div class="ins__h">{sm("skill")}<b>Inside Build: web&#39;s frontend-fix skill</b><a class="link" href="#">Change it in acme/web</a></div>
  <ol class="ins__s">{sk}</ol>
  <p class="wf-sys__l"><code class="wf-mono">.pi/skills/frontend-fix</code> on acme/web&#39;s main, at 9c1e2f4. It calls 2 more skills, playwright-check and screenshot-diff. These steps are the repository&#39;s, not pi-dispatch&#39;s: a task&#39;s panel shows them as pi reports them.</p>
</div>"""
    chain = wcard("Its chain", f'<ol class="chs">{ch}</ol>{inside}<p class="wf-sys__l">Last 30 days. The boxes are set on this page; Repair is dashed because it is in shadow. Other automations run other chains: see each project&#39;s page.</p>',
                  sub="set on this automation", id_="p-wa1-chain")
    applies = [("Job limit", "$2.00 a run, 60 turns", "this automation"), ("Deployment", "$15.04 of $25.00 today", "Spend"),
               ("Project web", "3 at a time, $30.00 a week", "Projects > web"), ("Models", "claude-sonnet-5-5, then claude-haiku-5-5", "Models"),
               ("When", "any time; quiet 22:00 to 06:00 UTC", "this automation"), ("Who must agree", "merging is a person&#39;s", "Merging, below"),
               ("Where", "mini1, mini2: hosts with the node label", "Fleet")]
    ap = "".join(f'<tr><th scope="row">{a}</th><td>{b}</td><td><a class="link" href="#">{c}</a></td></tr>' for a, b, c in applies)
    applies_card = wcard("What applies to its jobs", f'<div class="wt-wrap"><table class="wt wt--rows"><tbody>{ap}</tbody></table></div><p class="wf-sys__l">In the order pi-dispatch checks them. None would hold a job now. Nothing here can never take effect.</p>',
                         id_="p-wa1-applies", help_="What applies")
    merging = wcard("Merging, by what a change touches", f"""<ul class="hl">
  <li class="tone-ok"><span class="dot"></span><span><b>docs/**</b><small>would merge once checks pass · shadow: 12 of 12 agreed with you</small></span></li>
  <li class="tone-attention"><span class="dot"></span><span><b>src/**</b><small>needs the reviewer&#39;s approval · shadow: 7 of 8 agreed</small></span></li>
  <li class="tone-failed"><span class="dot"></span><span><b>src/billing/**</b><small>always a person</small></span></li>
</ul>""", id_="p-wa1-merge")
    side = f"""<div class="wf-stack">
  {wcard("Delivered, 30 days", stats([("Tasks", "41"), ("Merged", "33"), ("First pass", "26"), ("Per merged change", "$1.12")]), id_="p-wa1-delivered")}
  {wcard("Follow-ups", f'<p class="wf-say">When a pull request it opened goes red or stops merging, pi could fix it, at most 3 times. <b>In shadow:</b> it would have sent 3 this week.</p><div>{btn("Turn on", "")}</div>', id_="p-wa1-follow")}
  {wcard("What its jobs hold", props([("Model key", "a job token through the relay"), ("Forge", "acme/web, one hour, revoked at the end"), ("Secrets", "none"), ("Agent", "pi 1.8.0, every guarantee")]), id_="p-wa1-hold")}
</div>"""
    inner = (head("Fix frontend issues", f'When an issue in <b>web</b> gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request.',
                  end=f'<span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="On"></span>{btn("Edit", "", "edit")}') +
             views(["Overview", "Tasks", "Edit", "History"], "Overview", "Automation views") +
             f'<div class="wf-cols"><div class="wf-stack">{chain}{applies_card}{merging}</div>{side}</div>')
    return wshell("Automations", ["Automations", "Fix frontend issues"], inner)


# ---------------------------------------------------------------- WorkFleet
def fleet_page():
    machines = [("build3", "Linux build box, 12 cores, 24 GiB", "podman", [1, 2, 0], ["arch:amd64", "big-disk"], "5.6.1", ("attention", "Its network proxy is down")),
                ("mini1", "Mac mini, the console&#39;s host", "local", [1, 1, 0, 0], ["arch:arm64", "node"], "5.6.1", ("ok", "Healthy")),
                ("mini2", "Mac mini with OpenShell", "local, openshell", [1, 0], ["arch:arm64", "node"], "5.6.0", ("attention", "1 job waits for an upgrade"))]
    cards = ""
    for n, d, v, seq, labels, ver, (tone, word) in machines:
        dots = "".join(f'<span class="wf-slot wf-slot--{["free", "busy", "held"][x]}"></span>' for x in seq)
        lab = "".join(f'<span class="lbl">{l}</span>' for l in labels)
        act = btn("Upgrade mini2", "", "rerun") if n == "mini2" else (btn("How to fix it", "", "doctor") if n == "build3" else "")
        cards += f"""<article class="mc">
  <div class="mc__h"><b>{n}</b><span class="wf-health tone-{tone}"><span class="dot"></span>{word}</span></div>
  <p class="mc__d">{d} · {v}</p>
  <div class="mc__s"><span class="wf-slots">{dots}</span><span class="muted">{sum(1 for x in seq if x)} of {len(seq)} slots busy</span></div>
  <div class="mc__l">{lab}<a class="link" href="#">Labels</a></div>
  <p class="mc__v">pi-dispatch {ver}</p>
  {f'<div class="tk__acts">{act}</div>' if act else ''}
</article>"""
    grid = f'<div class="mcs" id="p-wf-machines" data-panel>{cards}</div>'
    waits = [("clock", "Tidy the site folder", "ops", "Dated: starts at 03:00 UTC.", btn("Start now", "", "play")),
             ("chain", "New checkout tests", "web", "Starts after web#415, which needs you.", btn("Open web#415", "ghost", "chev-r")),
             ("fit", "Rebuild the usage index", "billing", "Needs 6 cores and 12 GiB. build3&#39;s slots are 4 cores and 8 GiB, and no other host fits.", btn("Open build3", "ghost", "chev-r")),
             ("rerun", "Paginate the audit export", "api", "Queued by pi-dispatch 5.6.1; mini2 runs 5.6.0.", btn("Upgrade mini2", "", "rerun")),
             ("hourglass", "Retry exports on HTTP 429", "api", "Waits for a free machine with the node label.", "")]
    wl = "".join(f'<li class="wl2">{sm(i)}<span><span class="setr__t"><b>{t}</b>{ptag(p)}</span><small>{w}</small></span><span>{a}</span></li>' for i, t, p, w, a in waits)
    line_ = wcard("In line, and what would start each", f'<ul class="wl2s">{wl}</ul>', sub="5", id_="p-wf-line")
    inner = (head("Fleet", "The machines pi runs on, and what waits for one", end=btn("Pause everything", "danger", "pause", sm=False)) +
             views(["Machines", "Venues"], "Machines", "Fleet views") + grid + line_)
    return wshell("Fleet", ["System", "Fleet"], inner)


# ---------------------------------------------------------------- WorkSpend
DAYS = [("Fri", 9.1, 3), ("Sat", 2.2, 0), ("Sun", 1.4, 1), ("Mon", 12.8, 5), ("Tue", 14.2, 6), ("Wed", 11.9, 4), ("Thu", 15.0, 5)]


def spend_page():
    top = stats([("Today", "$15.04", "of $25.00", ""), ("This week", "$49.20", "of $120.00", ""), ("Merged this week", "24", "pull requests", "ok"),
                 ("Per merged change", "$1.31", "every run on it", "")], id_="p-wsp-top")
    mx = max(d[1] for d in DAYS)
    bars = "".join(f'<li><span class="sb__v">${v:.2f}</span><span class="sb__b sb__b--{i}"></span><small>{d}</small><span class="sb__m">{m} merged</span></li>'
                   for i, (d, v, m) in enumerate(DAYS))
    heights = "".join(f'.sb__b--{i}{{height:{max(4, round(v / mx * 120))}px}}' for i, (_, v, _) in enumerate(DAYS))
    chart = wcard("This week, by day", f'<ol class="sb" aria-label="Spend and merged changes by day">{bars}</ol>', id_="p-wsp-days")
    rows = [[ptag("api"), "$9.80", "$28.75", "23", "$1.40", "5 left", "about $7"], [ptag("web"), "$12.40", "$30.00", "31", "$1.12", "4 left", "about $5"],
            [ptag("billing"), "$14.10", "$35.00", "9", "$2.05", "2 left", "about $4"], [ptag("docs"), "$1.90", "$8.00", "6", "$0.48", "2 left", "about $1"],
            [ptag("ops"), "$0.75", "$5.00", "none", "folders", "none", ""]]
    proj = wcard("By project", wt([("Project", 0), ("This week", 1), ("Allocation", 1), ("Merged, 30 days", 1), ("Per merged change", 1), ("On the roadmap", 0), ("Its cost, measured", 0)], rows),
                 sub="what the budget split saw", id_="p-wsp-projects", end='<a class="link" href="#">Budget split</a>')
    dash = wcard("For your dashboards", f'<p class="wf-say">Spend and Zero touch as JSON, read with a console token. pi-dispatch also writes one Prometheus text file.</p><div class="tk__acts">{btn("Copy the address", "", "plug")}<a class="link" href="#">What it holds</a></div>',
                 id_="p-wsp-export")
    inner = (head("Spend", "What pi cost, and what it delivered for it") + subtabs(SYSTEM_TABS["Spend"], "Spend", "Spend views") + top +
             f'<div class="wf-cols"><div class="wf-stack">{chart}</div><div class="wf-stack">{dash}</div></div>' + proj)
    return wshell("Spend", ["System", "Spend"], inner), heights


# ---------------------------------------------------------------- WorkModels
def models_page():
    roles = wcard("Who does what", props([("strong", code("anthropic/claude-sonnet-5-5") + " then " + code("openai/gpt-5")),
                                          ("cheap", code("anthropic/claude-haiku-5-5")), ("review", code("anthropic/claude-opus-5-5"))]), id_="p-wm2-roles")
    rows = [["claude-sonnet-5-5", "strong", "118", "81%", "70%", "$1.10"], ["gpt-5", "strong", "41", "64%", "51%", "$1.45"],
            ["claude-haiku-5-5", "cheap", "203", "88%", "84%", "$0.21"], ["claude-opus-5-5", "review", "35", "", "", "$0.48 a review"],
            ['<span class="muted">qwen-3-coder</span>', '<span class="muted">pool</span>', '<span class="muted">6</span>', '<span class="muted">too few to compare</span>', "", ""]]
    cmp_ = wcard("Compared by what they delivered, 30 days", wt([("Model", 0), ("Role", 0), ("Runs", 1), ("Merged", 1), ("First pass", 1), ("Per merged change", 1)], rows),
                 id_="p-wm2-compare")
    advice = wcard("pi&#39;s advice", f"""<div class="wf-rec">{pi_avatar("sm")}<div><b>Keep claude-sonnet-5-5 first for the strong role.</b> Its runs merge 81% at $1.10 a change; gpt-5&#39;s merge 64% at $1.45. The same work went to each by the pool&#39;s draw, so the numbers compare.</div></div>
  <p class="wf-sys__l">Advice only: nothing changes unless you make the change yourself.</p>""", id_="p-wm2-advice")
    cool = wcard("Cooling down", f"""<ul class="wl2s"><li class="wl2">{sm("clock")}<span><b>openai/gpt-5</b><small>3 provider errors at 15:20; cools down until 16:10. 2 tasks wait for it; others went to sonnet.</small></span><span>{btn("Clear cooldown", "")}</span></li></ul>""",
                 id_="p-wm2-cool")
    inner = (head("Models", "Which model does what, and which delivers") + subtabs(SYSTEM_TABS["Spend"], "Models", "Spend views") +
             f'<div class="wf-cols"><div class="wf-stack">{cmp_}{advice}</div><div class="wf-stack">{cool}{roles}</div></div>')
    return wshell("Spend", ["System", "Spend", "Models"], inner)


# ---------------------------------------------------------------- WorkSettings
def settings_page():
    nav = ["General", "Notifications", "Integrations", "Connections", "Access", "Secrets", "Updates", "Backup", "Audit log"]
    sn = "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if i == 0 else ""}>{n}</a>' for i, n in enumerate(nav))

    def sw(on=True):
        return f'<span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}"></span>'

    def row(t, d, ctl):
        return f'<li class="setr"><span><b>{t}</b><small>{d}</small></span>{ctl}</li>'
    general = wcard("General", '<ul class="setl">' +
                    row("View", "Simple folds what this deployment does not use yet; Full shows every page.", '<div class="seg" role="group" aria-label="Default view"><button aria-pressed="true">Simple</button><button aria-pressed="false">Full</button></div>') +
                    row("Times", "&#34;8m ago&#34; for the last 7 days, the date before that; the exact time on hover.", '<div class="seg" role="group" aria-label="Times"><button aria-pressed="true">Relative</button><button aria-pressed="false">Exact</button></div>') +
                    row("Live transcripts", "Show what pi writes while it works. Keeps about 2 MB a run in Valkey.", sw()) +
                    row("Look for updates daily", "mini1 looks, and says what a new release changes.", sw()) + "</ul>", id_="p-wse-general")
    notif = wcard("Notifications", '<ul class="setl">' +
                  row("Tell my phone", "Through ntfy, topic acme-pi-ops. Only what needs a person.", sw()) +
                  row("Questions and approvals", "As soon as a task needs you.", sw()) +
                  row("Failures", "A task that could not start or stopped with an error.", sw()) +
                  row("Finished work", "Off: the board says it.", sw(False)) + "</ul>" + f'<div class="tk__acts">{btn("Send a test", "", "bell")}</div>', id_="p-wse-notify")
    ints = [("Sentry", "connected", "reads errors and releases; writes nothing", True), ("Linear", "", "reads and writes issues, as two names", False),
            ("Grafana", "", "reads dashboards, alert rules and queries", False), ("HubSpot", "", "signs in with OAuth; the host holds the grant, a job gets a short token", False)]
    it = "".join(f'<li class="setr"><span><span class="setr__t"><b>{n}</b>{f"<span class=" + chr(34) + "badge tone-ok" + chr(34) + ">" + s + "</span>" if s else ""}</span><small>{d}</small></span>{btn("Manage" if on else "Add", "" if on else "primary")}</li>' for n, s, d, on in ints)
    integ = wcard("Integrations", f'<p class="wf-say">Known outside tools, added in one Confirm: the tool, the address it may reach, and its read and write keys as two names.</p><ul class="setl">{it}</ul>', id_="p-wse-integrations")
    conn = wcard("Connections", '<ul class="setl">' +
                 row("GitHub", "The App acme-pi, created here in your browser. 3 repositories.", btn("Manage", "")) +
                 row("GitLab", "acme on gitlab.com, through a token. 1 repository.", btn("Manage", "")) +
                 row("Models", "Anthropic and OpenAI keys, checked 14:02.", btn("Manage", "")) + "</ul>", id_="p-wse-connections")
    backup = wcard("Backup", f'<p class="wf-say">A backup stops the services while it copies, so it runs on the host: <code class="wf-mono">pi-dispatch backup</code>, which checks what it copied. The last one was checked on 7 Dec.</p>', id_="p-wse-backup")
    inner = (head("Settings", "Everything is set here. No page sends you to a file, a variable or a command, except backup, which says why.") +
             f'<div class="st"><nav class="st__nav" aria-label="Settings">{sn}</nav><div class="wf-stack">{general}{notif}{integ}{conn}{backup}</div></div>')
    return wshell("Settings", ["System", "Settings"], inner)


# ---------------------------------------------------------------- WorkIssues
ISSUES = [
    (1232, "Requests that say what they block and recommend, a council first", "WorkTask, WorkHome, WorkBoard"),
    (1239, "Show the whole request to the person who decides", "WorkTask"),
    (1240, "A project council: advise and shadow", "WorkTask (the council split), WorkProject"),
    (1241, "Council decide mode after a proven shadow", "WorkProject (9 of 10 toward its bar), WorkAutomations"),
    (1242, "Council settings per project, with decision notes", "WorkProject"),
    (1263, "A starter's desk reads issue text, read only", "WorkAutomations: an always-on row opens its page, kept as it is"),
    (1264, "OAuth-only MCP servers through a broker on the host", "WorkSettings (Integrations: HubSpot)"),
    (1265, "Create the GitHub App from the browser", "WorkFirstRun, WorkSettings (Connections)"),
    (1266, "Talk to a resident from the console", "WorkAutomations (Message it)"),
    (1267, "The four setup cards' own pages", "WorkFirstRun: setup becomes three steps on Home"),
    (1268, "Workflow dispatchers' child jobs and proposals", "WorkAutomations (Learning); child jobs show as tasks"),
    (1271, "Runs: a Kept pages tab", "WorkRuns (its tab)"),
    (1293, "Manage everything in the browser", "WorkSettings (switches, not variables), WorkFleet (Upgrade)"),
    (1308, "Run outcomes: pull request, checks, merge, after", "WorkRun (Outcome), WorkRuns, WorkSpend, WorkAutomation, WorkProject"),
    (1309, "Work items: a board of work in flight, follow-ups", "WorkBoard, WorkHome, WorkTask, WorkAutomation (Follow-ups)"),
    (1310, "Delivery chain: a goal into issues, a review, the chain", "WorkNewTask (a goal), WorkAutomation (The chain)"),
    (1311, "Credentials: a model relay, tokens that end with the job", "WorkRun (What the agent could read), WorkAutomation"),
    (1312, "Metrics for outside dashboards", "WorkSpend (For your dashboards)"),
    (1313, "Models compared by delivered work, with advice", "WorkModels"),
    (1314, "Zero touch: a drafted fix, tried on kept runs", "WorkRuns (Questions runs keep asking)"),
    (1315, "Merge grants: risk classes from the changed paths", "WorkAutomation (Merging, by what a change touches)"),
    (1316, "Watch: health targets per project", "WorkProject (Health), WorkProjects"),
    (1317, "Project knowledge: answers with sources, notes to adopt", "WorkProject (What api knows)"),
    (1318, "Portfolio manager: delivered work and item cost", "WorkSpend (By project)"),
    (1319, "A change that spans repositories, as one piece of work", "WorkBoard (2 parts), WorkProjects"),
    (1320, "Agents other than pi: a guarantee table", "WorkAutomation (What its jobs hold: the agent)"),
    (1321, "Fleet: route by venue and host labels", "WorkFleet (labels), WorkAutomation (Where)"),
    (1322, "Backup and restore as checked commands", "WorkSettings (Backup, and why it is a command)"),
    (1323, "Integrations in one Confirm", "WorkSettings (Integrations)"),
    (1324, "Starters: upgrade and roll back", "WorkAutomations (Upgrade)"),
    (1325, "Show less until it is needed", "Every card: status marks, relative times, ? help, Simple and Full, What applies"),
    (1326, "Notifications to a phone", "WorkSettings (Notifications)"),
    (1327, "Delivered work, the loop", "WorkSpend, WorkRuns, WorkProject, WorkAutomation"),
    (1328, "Project views: board, table, timeline, matrix", "WorkProject (Views, its tabs)"),
    (1329, "A custom view an agent draws, sealed", "WorkProject (Retry storm map)"),
    (1336, "Start now for a dated or held job", "WorkBoard (Tidy the site folder), WorkFleet"),
    (1337, "Clear a model's cooldown", "WorkModels (Cooling down)"),
    (1338, "size-never-fits: the size and the limit", "WorkFleet (In line)"),
    (1339, "newer-release: what is newer", "WorkFleet (mini2)"),
    (1352, "Work first", "Every card"),
]
NO_PAGE = [
    (1250, "Merge grants on GitLab: a live lab", "a forge lab; the Merging card is the same on every forge"),
    (1253, "Merge grants on Azure DevOps: a live lab", "the same"),
    (1274, "Roadmap item reads: measure each forge", "measures reads the Roadmap and Timeline views already draw"),
    (1301, "Roadmap: a GitLab task's parent", "the same"),
    (1350, "CI: run the long checks on a release", "CI only"),
    (1354, "By hand install on Debian 13", "the installer"),
]


def issues_page():
    rows = "".join(f'<tr><td class="num"><a class="link" href="#">#{n}</a></td><td>{t}</td><td><b>{w}</b></td></tr>' for n, t, w in ISSUES)
    on = wcard("Shown on a card", f'<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col" class="num">Issue</th><th scope="col">What it adds</th><th scope="col">Where Work first shows it</th></tr></thead><tbody>{rows}</tbody></table></div>',
               sub=f"{len(ISSUES)} of {len(ISSUES) + len(NO_PAGE)} open issues", id_="p-wi-on")
    rows2 = "".join(f'<tr><td class="num"><a class="link" href="#">#{n}</a></td><td>{t}</td><td>{w}</td></tr>' for n, t, w in NO_PAGE)
    off = wcard("No page to change", f'<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col" class="num">Issue</th><th scope="col">What it is</th><th scope="col">Why no card</th></tr></thead><tbody>{rows2}</tbody></table></div>',
                sub=str(len(NO_PAGE)), id_="p-wi-off")
    inner = head("Every open issue, and where it shows", "Read on 9 Dec: 46 open issues. Each Work first card draws what these issues add to its page.") + on + off
    return wshell("Home", ["Start here", "Every open issue"], inner)


CSS2 = """
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
#p-wm2-roles .wf-props { grid-template-columns: minmax(0, 1fr); }
.wf-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
.wf-stat { display: grid; gap: 1px; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wf-card > .wf-stats .wf-stat { background: var(--surface-2); }
.wf-main > .wf-stats .wf-stat { background: var(--surface); }
.wf-stat > span { color: var(--ink-muted); font-size: 12.5px; font-weight: 650; }
.wf-stat b { font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.02em; }
.wf-stat.tone-ok b { color: var(--ok-ink); }
.wf-stat small { color: var(--ink-faint); font-size: 12px; }
.wt-wrap { overflow-x: auto; }
.wt { width: 100%; border-collapse: collapse; font-size: 13.5px; line-height: 19px; }
.wt th { padding: 6px 10px; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-align: left; text-transform: uppercase; white-space: nowrap; }
.wt td { padding: 10px; border-top: 1px solid var(--line); vertical-align: middle; }
.wt .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.wt td:first-child, .wt th:first-child { padding-left: 0; }
.wt--rows th { width: 150px; color: var(--ink); font-size: 13.5px; letter-spacing: 0; text-transform: none; vertical-align: top; padding: 10px 10px 10px 0; border-top: 1px solid var(--line); }
.wt--rows tr:first-child th, .wt--rows tr:first-child td { border-top: 0; }
.pcs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.pc { display: grid; gap: 12px; align-content: start; padding: 18px; border-radius: var(--radius-lg); background: var(--surface); color: var(--ink); text-decoration: none; }
.pc--new { place-items: center; align-content: center; text-align: center; gap: 6px; box-shadow: inset 0 0 0 1.5px var(--line-strong); background: transparent; color: var(--ink-muted); min-height: 200px; }
.pc--new small { max-width: 240px; font-size: 12.5px; line-height: 17px; }
.pc__top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.pc__top .wf-ptag { height: 26px; padding: 0 10px 0 8px; font-size: 14px; }
.pc__r { color: var(--ink-muted); font-size: 12.5px; min-width: 0; }
.pc__goal { display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; line-height: 19px; }
.pc__goal .ic { flex: none; margin-top: 2px; color: var(--attention-ink); }
.pc__goal--none { color: var(--ink-faint); }
.pc__n { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 0; }
.pc__n div { display: grid; gap: 1px; }
.pc__n dt { color: var(--ink-faint); font-size: 11.5px; font-weight: 650; }
.pc__n dd { margin: 0; font-size: 18px; font-weight: 800; }
.pc__f { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; font-size: 12.5px; }
.pc__h { display: inline-flex; gap: 6px; align-items: center; color: var(--tone-ink); font-weight: 650; }
.pc__h .dot, .hl .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); flex: none; }
.pc__h--none { color: var(--ink-faint); font-weight: 500; }
.pc__c { display: inline-flex; gap: 5px; align-items: center; color: var(--ink-muted); }
.lb { display: grid; gap: 6px; }
.lb__bar { display: flex; gap: 3px; height: 8px; }
.lb__s { flex: 1 1 0; border-radius: 4px; background: var(--tone); }
.lb__k { display: flex; gap: 10px; flex-wrap: wrap; color: var(--ink-muted); font-size: 11.5px; font-weight: 600; }
.lb__k span { display: inline-flex; gap: 4px; align-items: center; }
.lb__k i { width: 7px; height: 7px; border-radius: 2px; background: var(--tone); }
.minis { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 8px; }
.mini { display: grid; gap: 6px; align-content: start; padding: 10px; border-radius: 12px; background: var(--surface-2); font-size: 12.5px; line-height: 17px; }
.mini > b { display: flex; justify-content: space-between; color: var(--tone-ink); font-size: 12.5px; }
.mini > span { padding: 6px 8px; border-radius: 8px; background: var(--surface); }
.hl { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.hl li { display: flex; gap: 10px; align-items: flex-start; }
.hl li .dot { margin-top: 6px; }
.hl li > span:last-child { display: grid; gap: 1px; font-size: 14px; }
.hl small { color: var(--ink-muted); font-size: 12.5px; }
.kn { display: grid; gap: 8px; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); font-size: 13.5px; line-height: 19px; }
.kn__h { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.kn__h small, .kn__s { color: var(--ink-faint); font-size: 12px; }
.vw { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.vw li { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); }
.vw li > span { display: grid; font-size: 13.5px; }
.vw small { color: var(--ink-muted); font-size: 12px; }
.chs { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; counter-reset: ch; }
.ch { position: relative; display: grid; gap: 4px; align-content: start; padding: 12px; border-radius: 14px; background: var(--surface-2); font-size: 12.5px; line-height: 17px; }
.ch .ic { color: var(--running-ink); }
.ch b { font-size: 14px; }
.ch small { color: var(--ink-muted); }
.ch > span { margin-top: 4px; color: var(--ink); font-weight: 650; }
.ch--off { background: transparent; border: 1.5px dashed var(--line-strong); }
.ch--off .ic { color: var(--ink-faint); }
.ins { display: grid; gap: 10px; padding: 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--running); }
.ins__h { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ins__h .ic { color: var(--running-ink); }
.ins__h .link { margin-left: auto; }
.ins__s { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.ins__s li { display: flex; gap: 8px; align-items: flex-start; padding: 10px; border-radius: 12px; background: var(--running-tint); font-size: 13px; line-height: 18px; }
.cr { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.cr li { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 12px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); }
.cr__n { display: grid; font-size: 13.5px; }
.cr__n small { color: var(--ink-muted); font-size: 12px; }
.cr__p { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.cr__p span { padding: 4px 10px; border-radius: var(--radius-pill); background: var(--surface); font-size: 12.5px; }
.cr__a { color: var(--ink-faint); font-style: normal; }
.mcs { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; }
.mc { display: grid; gap: 10px; align-content: start; padding: 18px; border-radius: var(--radius-lg); background: var(--surface); }
.mc__h { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 17px; }
.mc__d, .mc__v { color: var(--ink-muted); font-size: 12.5px; }
.mc__s { display: flex; gap: 10px; align-items: center; font-size: 12.5px; }
.mc__l { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; font-size: 12.5px; }
.lbl { padding: 2px 8px; border-radius: 6px; background: var(--surface-2); font: 600 11.5px var(--font-mono); }
.wl2s { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wl2 { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wl2 > .ic { align-self: start; margin-top: 2px; color: var(--ink-muted); }
.wl2 > span:nth-child(2) { display: grid; gap: 2px; font-size: 14px; }
.wl2 > span:nth-child(2) .wf-ptag { justify-self: start; }
.wl2 small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.sb { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 10px; align-items: end; margin: 0; padding: 0; list-style: none; }
.sb li { display: grid; justify-items: center; gap: 4px; }
.sb__v { color: var(--ink-muted); font-size: 11.5px; font-weight: 650; }
.sb__b { width: 100%; max-width: 46px; border-radius: 8px 8px 3px 3px; background: var(--running); }
.sb small { color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.sb__m { color: var(--ok-ink); font-size: 11.5px; font-weight: 650; }
.st { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 18px; align-items: start; }
.st__nav { display: grid; gap: 2px; padding: 8px; border-radius: var(--radius-lg); background: var(--surface); }
.st__nav a { padding: 8px 12px; border-radius: 10px; color: var(--ink-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.st__nav a[aria-current="page"] { background: var(--surface-2); color: var(--ink); font-weight: 750; }
.setl { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.setr { display: flex; gap: 14px; align-items: center; justify-content: space-between; padding: 12px 0; border-top: 1px solid var(--line); }
.setr:first-child { border-top: 0; }
.setr > span { display: grid; gap: 2px; font-size: 14px; min-width: 0; }
.setr small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.setr__t { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
@media (max-width: 1180px) {
  .wf-cols--even, .pcs, .mcs { grid-template-columns: minmax(0, 1fr); }
  .chs, .ins__s { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 760px) {
  .minis, .chs, .ins__s { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .cr li { grid-template-columns: minmax(0, 1fr); }
  .st { grid-template-columns: minmax(0, 1fr); }
  .st__nav { display: flex; overflow-x: auto; }
  .wl2 { grid-template-columns: 18px minmax(0, 1fr); }
  .wl2 > span:last-child { grid-column: 2; }
  .setr { flex-wrap: wrap; }
}
"""

P2 = "**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it."

README2 = {
"WorkProjects": f"""Projects: each project as a card, how it is going, and what spans projects.

{P2}

**How a person uses it.**
- **Each project's card**: its repositories, its goal date and slack, its tasks by lane as one bar, what it merged in 30 days and what each merged change cost, this week's spend against its allocation, and its health and council in a line.
- **Across projects**: a change in two repositories shown as one piece of work (#1319), and the goal date projects share.
- **Views**: Cards, Timeline (the Gantt), Lists.

**Panels.** `p-wps-grid`, `p-wps-across`.

**The server provides.** Projects and their members; #1309's lane counts; #1308's merged counts and cost per merged change; the week's allocation (#1318); health targets (#1316); the council's mode (#1242).

**Why it works this way.** A person picks a project by how it is going, not by its settings.

{FIX}
""",
"WorkProject": f"""One project's Overview: the goal and its path, the board in short, what was delivered, health, what the project knows, its council and its views.

{P2}

**How a person uses it.**
- **Tabs**: Overview, Board, Roadmap, Timeline, a view the project made (Exports migration), Settings.
- **Goal**: how much of it is done and how much slack is left, and what is on its path.
- **Board**: the tasks by lane, the first ones in each.
- **How work runs in api**: each automation of the project with its own chain, and the skills in acme/api that do the steps inside a job.
- **Delivered, last 30 days** (#1308): merged, first pass, time to merge, cost per merged change, reverted.
- **Views** (#1328, #1329): the board, a table the project shaped, and a view pi drew in a sealed frame. New view, or ask pi to propose one.
- **Health** (#1316): each target, its last value, since when it is off, and the issue pi opened for it.
- **What api knows** (#1317): standing answers, the ones to re-confirm, and a note pi proposes with its source: Adopt, Edit then adopt, or Dismiss.
- **Council** (#1242): its mode, toward its bar, what it may decide, decision notes.

**Panels.** `p-wp-goal`, `p-wp-board`, `p-wp-chains`, `p-wp-delivered`, `p-wp-views`, `p-wp-health`, `p-wp-knowledge`, `p-wp-council`.

**The server provides.** The roadmap's goal and path (#1254), work records (#1309), outcomes (#1308), health targets (#1316), standing answers and proposals (#1317), the council (#1242), project views (#1328, #1329).

**Why it works this way.** A project's page answers "is it on track, and what does it need from me", then where its details are.

{FIX}
""",
"WorkRuns": f"""System > Runs: every attempt with one status mark, what was delivered, and the question runs keep asking with pi's drafted fix.

{P2}

**How a person uses it.**
- **Tabs**: Runs, Outcomes (#1308), Zero touch, Kept pages (#1271). Simple view folds Sandboxes until one is kept (#1325).
- **Every attempt**: a status mark (#1325), the run, its task by title, what started it, the machine, how long, the cost and a relative time. Filter to what needs you or what failed.
- **Delivered, last 7 days** (#1308).
- **Questions runs keep asking** (#1314): the question, how often, pi's drafted instruction, Try it on the kept runs, Adopt.

**Panels.** `p-wrs-list`, `p-wrs-delivered`, `p-wrs-asks`.

**The server provides.** Run records with their tasks; outcome records (#1308); Zero touch's question groups and a drafted fix (#1314).

**Why it works this way.** Runs is the log for when you want it. Each task's own story is where its attempts usually get read.

{FIX}
""",
"WorkRun": f"""One attempt on a task: its outcome, what pi did, what the agent could read, and the machinery folded.

{P2}

**How a person uses it.**
- **Outcome** (#1308): the change, the pull request, checks at the head, review, delivery and first pass, each with "not read yet" where that is the truth. Merge is a person's.
- **What pi did**: the steps of the skill it ran, as pi reported them, and the transcript folded.
- **What the agent could read** (#1311): the model key's custody, the forge token's scope and end, other secrets.
- **The side**: the task, the attempt, what started it, time and cost, and follow-ups (#1309). Under the hood folds the machine, model, what it loaded and its session.

**Panels.** `p-wr-outcome`, `p-wr-did`, `p-wr-could`, `p-wr-props`.

**The server provides.** The run record, its outcome record (#1308), its credentials key (#1311), the work record's follow-ups (#1309).

**Why it works this way.** "Did it deliver?" comes before "how did it run?".

{FIX} The run gh-4c2e is sample data.
""",
"WorkAutomation": f"""One automation: its sentence and switch, its chain, what applies to its jobs, merging by risk, delivered work, follow-ups and what its jobs hold.

{P2}

**How a person uses it.**
- **Its chain** (#1310): the boxes this automation sets (here plan, build, checks, review, repair, land), each with how it is set and, over 30 days, how many passed it and how many went to a person. A step in shadow or unset is dashed. Another automation has another chain.
- **Inside Build**: the steps of the skill it runs, from the repository (`.pi/skills/frontend-fix` on acme/web's main) and the skills it calls. They are the repository's, not pi-dispatch's; Change it in acme/web opens the skill there.
- **What applies to its jobs** (#1325): every bound in the order pi-dispatch checks it, each linked to where it is changed. The first that would hold a job now is marked; here none.
- **Merging, by what a change touches** (#1315): risk classes from the changed paths, each with its shadow record.
- **Delivered** (#1308), **Follow-ups** in shadow (#1309), **What its jobs hold** (#1311) and the agent with its guarantees (#1320).

**Panels.** `p-wa1-chain`, `p-wa1-applies`, `p-wa1-merge`, `p-wa1-delivered`, `p-wa1-follow`, `p-wa1-hold`.

**The server provides.** The trigger, its work records and outcomes, the bounds the worker checks (triggers, scoped limits, windows, models, pause windows), the merge grant's classes and shadow record, and which live hosts can run it (#1321).

**Why it works this way.** A person reads an automation as a sentence first, then what it delivers, then what limits it.

{FIX}
""",
"WorkFleet": f"""System > Fleet: the machines with their health, slots, labels and version, and what waits in line with the one action that would start each.

{P2}

**How a person uses it.**
- **Machines**: health in words, slots, labels jobs can require (#1321), and the pi-dispatch version. Upgrade a host from here (#1293).
- **In line**: each waiting task says why in words, with its lever: Start now for a dated job (#1336), the task it waits for, the size it needs against the host's slot (#1338), and the newer release that queued it (#1339).
- **Pause everything** stops new work on every machine.

**Panels.** `p-wf-machines`, `p-wf-line`.

**The server provides.** The host registry, slots, doctor results, labels and versions; each waiting job's reason and its fields (#1298, #1336, #1338, #1339).

**Why it works this way.** A waiting task's reason and its fix sit on one row.

{FIX}
""",
"WorkSpend": f"""System > Spend: what pi cost and what it delivered for it, by day and by project.

{P2}

**How a person uses it.**
- **Four numbers**: today, this week, merged this week, and cost per merged change (#1308).
- **This week, by day**: spend as bars, with the merged count under each day.
- **By project** (#1318): spend against allocation, merged, cost per merged change, what is left on the roadmap and its measured cost.
- **For your dashboards** (#1312): the JSON reads and the metrics file.

**Panels.** `p-wsp-top`, `p-wsp-days`, `p-wsp-projects`, `p-wsp-export`.

**The server provides.** The cost fold, outcome records (#1308), the portfolio snapshot (#1318).

**Why it works this way.** Spend means more next to what it bought.

{FIX}
""",
"WorkModels": f"""Spend > Models: which model does what, how each delivers, pi's advice, and cooldowns a person can clear.

{P2}

**How a person uses it.**
- **Compared by what they delivered** (#1313): runs, merged, first pass and cost per merged change per model and role. Too few runs are greyed and not compared.
- **pi's advice**: the numbers behind it, and that it changes nothing.
- **Cooling down** (#1337): why, until when, what waits, and Clear cooldown.
- **Who does what**: the roles and their models.

**Panels.** `p-wm2-compare`, `p-wm2-advice`, `p-wm2-cool`, `p-wm2-roles`.

**The server provides.** Outcomes by model (#1313), model roles, cooldowns (#1337).

{FIX}
""",
"WorkSettings": f"""System > Settings: every setting as a control, with notifications, integrations, connections and backup.

{P2}

**How a person uses it.**
- **Sections** on the left: General, Notifications, Integrations, Connections, Access, Secrets, Updates, Backup, Audit log.
- **General** (#1325, #1293): the default view, relative times, live transcripts and update looks as switches, never variables.
- **Notifications** (#1326): what reaches a phone, and a test.
- **Integrations** (#1323, #1264): known tools added in one Confirm; OAuth tools through the host's broker.
- **Connections** (#1265): the GitHub App made in the browser.
- **Backup** (#1322): the one thing that stays a command, and why.

**Panels.** `p-wse-general`, `p-wse-notify`, `p-wse-integrations`, `p-wse-connections`, `p-wse-backup`.

**The server provides.** The settings the console writes with its usual preview, Confirm, audit row and undo.

{FIX}
""",
"WorkIssues": f"""Every open issue on 9 Dec, and the Work first card that draws what it adds, or why no card does.

{P2}

**How a person uses it.** Find an issue and the card to look at, to check the redesign takes it in.

**Panels.** `p-wi-on`, `p-wi-off`.

**Fixture note.** The list is the repository's open issues on 9 Dec, 46 of them.
""",
}

CARDS2 = [
    ("WorkProjects", 1100, 1440, "Projects as cards: goal, lanes, delivered, spend, health", "Projects", projects_page),
    ("WorkProject", 1500, 1440, "A project's Overview: goal, board, delivered, health, knowledge, council, views", "Project api", project_page),
    ("WorkRuns", 1000, 1440, "Runs: every attempt with a status mark, delivered work, a drafted fix", "Runs", runs_page),
    ("WorkRun", 1200, 1440, "One attempt: outcome, what pi did, what the agent could read", "Attempt gh-4c2e", run_page),
    ("WorkAutomation", 1400, 1440, "One automation: its chain, what applies, merging by risk, delivered", "Fix frontend issues", automation_page),
    ("WorkFleet", 1000, 1440, "Fleet: machines with labels and versions, what is in line and its lever", "Fleet", fleet_page),
    ("WorkSpend", 1000, 1440, "Spend: what it cost and what it delivered, by day and project", "Spend", spend_page),
    ("WorkModels", 900, 1440, "Models compared by delivered work, advice, cooldowns", "Models", models_page),
    ("WorkSettings", 1500, 1440, "Settings: every setting a control, notifications, integrations", "Settings", settings_page),
    ("WorkIssues", 2000, 1440, "Every open issue, and the card that shows it", "Every open issue", issues_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS2:
        out = page()
        extra = ""
        if isinstance(out, tuple):
            out, extra = out
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + CSS2 + extra)
        readme(name, README2[name])
    print("work first, the rest, written")
