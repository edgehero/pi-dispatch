"""Work first (#1352), the rest of the console: every main page in the new shell, each with what the open issues add.

Cards:
- WorkProjects: Projects: each project as a card, how it is going, and what spans projects (#1316, #1318, #1319).
- WorkProject: one project's Overview: goal, board, delivered work, health, knowledge, council, views (#1308, #1316,
  #1317, #1242, #1328, #1329).
- WorkRuns: System > Runs: every attempt with its status mark, what was delivered, questions runs keep asking (#1308,
  #1314, #1271, #1325).
- WorkRun: one attempt: its outcome, what pi did, what the agent could read (#1308, #1309, #1311).
- WorkAutomation moved to gen_work12.py on 15 Dec, with an automation's other pages.
- WorkFleet: System > Fleet: machines with labels and versions, and what is in line with a lever each (#1321, #1336,
  #1338, #1339).
- WorkSpend: System > Spend: what it cost and what it delivered, by project (#1308, #1318, #1312).
- WorkSettings: System > Settings: every setting a control, integrations, notifications (#1293, #1323, #1326, #1264,
  #1265, #1322).
- WorkIssues: every open issue, and the card that shows it or why none does."""
from gen_work import *

# ---------------------------------------------------------------- shared
def lanebar(counts):
    """A project's tasks by lane: one segment per task, then the counts."""
    seg = "".join(f'<span class="lb__s tone-{t}"></span>' * n for t, n in counts)
    keys = "".join(f'<span class="tone-{t}"><i></i>{n} {w}</span>' for (t, n), w in zip(counts, ["in line", "working", "need you", "in review", "to merge"]) if n)
    return f'<div class="lb"><div class="lb__bar" role="img" aria-label="{sum(n for _, n in counts)} tasks by lane">{seg}</div><div class="lb__k">{keys}</div></div>'


SYSTEM_TABS = {"Runs": ["Runs", "Outcomes", "Zero touch", "Kept pages", "Sandboxes"], "Spend": ["Spend", "Budget split", "Capacity", "Breakdown", "Models"]}


def subtabs(names, cur, label):
    return f'<nav class="wf-views" aria-label="{label}">' + "".join(
        f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in names) + "</nav>"


# ---------------------------------------------------------------- WorkProjects
PROJS = [
    dict(p="api", repos="acme/api, acme/api-docs", goal=("flag", "Billing launch, 15 Jan", "7 days of slack"), lanes=[1, 1, 1, 2, 0],
         merged="23", cpm="$1.40", spend=paid_week("api", 40), health=("attention", "CI red 6h, its target is 4h"), council="council in shadow, 9 of 10", mark="ask", road="its roadmap is kept, 1 blocked", now="api#131 and api#158", off="Not on its board: 1 roadmap to decide for you.", held="$1.00 more is held for its runs that are going."),
    dict(p="web", repos="acme/web", goal=("flag", "Billing launch, 15 Jan", "on its path: Date format for exports"), lanes=[1, 1, 1, 1, 1],
         merged="31", cpm="$1.12", spend=paid_week("web", 35), health=("ok", "3 health targets met"), council="", mark="decide", road="its roadmap is kept, drive in shadow, 1 blocked", now="web#520 and web#415", off="Not on its board: 1 failed job for you."),
    dict(p="billing", repos="acme/billing, acme/billing-ui, a folder", goal=("flag", "Billing launch, 15 Jan", "7 days of slack"), lanes=[0, 1, 1, 0, 0],
         merged="9", cpm="$2.05", spend=paid_week("billing", 25), health=("ok", "2 health targets met"), council="", mark="fix", road="its roadmap is advised, none blocked", now="nothing"),
    dict(p="docs", repos="acme/docs", goal=None, lanes=[0, 0, 2, 0, 0], merged="6", cpm="$0.48", spend=paid_week("docs", 5), health=None, council="", mark="ask", road="no roadmap"),
    dict(p="ops", repos="2 folders on mini1, no pull requests", goal=None, lanes=[1, 0, 0, 0, 0], merged="none", cpm="none", spend=paid_week("ops", 5), health=None, council="", mark=None, road="no roadmap", off="Not on its board: 1 job in line."),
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
    now = f'<span class="pc__c">{sm("layers")}<a class="link" href="#">Now</a> {d["now"]}</span>' if d.get("now") else ""
    said = lambda k: f'<p class="wf-sys__l">{d[k]}</p>' if d.get(k) else ""
    sp, cap, pct = d["spend"]
    pct += 1 / float(cap.strip("$")) if d.get("held") else 0  # what is held for its runs is gone of its share too
    return f"""<article class="pc">
  <div class="pc__top">{mark(d["mark"])}{ptag(d["p"])}<span class="pc__r">{d["repos"]}</span></div>
  {goal}
  {bar}{said("off")}
  {pg.parts_line(d["p"])}
  <dl class="pc__n"><div><dt>Merged, 30 days</dt><dd>{d["merged"]}</dd></div><div><dt>Per merged change</dt><dd>{d["cpm"]}</dd></div></dl>
  {meterrow("This week", f"of {cap}", pct, sp, cap)}{said("held")}
  <div class="pc__f">{health}{council}<span class="pc__c">{sm("flag")}{d["road"]}</span>{now}</div>
</article>"""


def projects_page():
    cards = "".join(project_card(d) for d in PROJS)
    grid = f'<div class="pcs" id="p-wps-grid" data-panel>{cards}<a class="pc pc--new" href="#">{ic("plus")}<b>New project</b><small>Group repositories and folders, give it a goal and a budget</small></a></div>'
    across = wcard("Across projects", f"""<ul class="wf-next">
  <li>{sm("parked")}<span><b>{NEEDS} requests wait for you, and hold up 2 items</b><small>api#163 and web#419 each wait on what one of them decides. <a class="link" href="#">Needs you</a></small><small>3 questions, 1 approval, 1 To do, 1 roadmap to decide, 1 failed job and 3 more to fix.</small><small>api 2, web 2, billing 1, docs 2, and 3 of no project. 1 more is with its council first.</small></span></li>
  <li>{sm("flag")}<span><b>Billing launch, 15 Jan</b><small>api, web and billing: 7 days of slack. api#131 waits for you on its path.</small></span></li>
  <li>{sm("info")}<span><b>1 job in line and 3 requests belong to no project</b><small>an always-on automation and a subscription are no project&#39;s; the job&#39;s repository is in none of them. <a class="link" href="#">Tasks</a></small></span></li>
</ul>
<div class="stts stts--2">{state_tile(None, "One change in two repositories", "Merged together, in order, as one piece of work, with how many of its parts are ready.")}</div>""", id_="p-wps-across", end='<a class="link" href="#">Timeline</a>')
    field = lambda l, h, v: f'<div class="field"><label>{l}</label><input class="input" aria-label="{l}" value="{v}"><p class="field__help">{h}</p></div>'
    new = wcard("New project", field("Id", "a-z, 0-9 and dashes: its name in every address, and it stays", "mobile") + field("Name", "what a person calls it; leave it out and the id is shown", "") +
                '<div class="field"><label>Repositories and folders</label><textarea class="input" rows="3" aria-label="Repositories and folders">github:acme/mobile</textarea><p class="field__help">one a line; a repository or folder belongs to one project</p></div>' +
                f'<div class="tk__acts">{btn("Preview the project", "primary")}<span class="tk__note">Nothing is written before you confirm. Its goal, its budget and its roadmap are set on its own page after that.</span></div>', id_="p-wps-new")
    inner = (head("Projects", "What each project works toward, and how it is going", end=btn("New project", "primary", "plus", sm=False)) +
             views(["Cards", "Timeline", "Lists"], "Cards", "Projects views") + grid + f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{across}</div><div class="wf-stack">{new}</div></div>')
    return wshell("Projects", ["Projects"], inner)


# ---------------------------------------------------------------- WorkProject (api, Overview)
def project_page():
    goal = wcard("Goal", f"""<p class="wf-q">Stable exports for the billing launch on 15 Jan.</p>
  <div class="tk__prog">{pbar(14 / 22, "ok", "14 of 22 tasks merged", h=8)}<small>14 of 22 merged</small></div>
  <p class="wf-goal">{sm("flag")}<span><b>7 days of slack.</b> On its path: api#131 (waits for you), then api#140 and billing#270.</span></p>
  <p class="wf-goal">{sm("flag")}<span><a class="link" href="#">Its goal waits for 6 decisions</a></span></p>
  <p class="wf-goal">{sm("layers")}<span><b>Now:</b> api#131 and api#158. <b>Next:</b> api#163.</span></p>
  {fold("Change the goal", "", sub="its name and its day")}""",
                 id_="p-wp-goal", end='<a class="link" href="#">Roadmap</a>')
    you = wcard("What waits for you", f"""<ul class="htl">
  <li>{mark("ask")}<span><b>Export limit: per API key or per account?</b><small>api#131, a question, for 38m</small></span></li>
  <li>{mark("decide")}<span><b>Drop the SOAP adapter</b><small>its roadmap asks to stop planning api#97</small></span></li>
</ul>""", sub="2", id_="p-wp-you", end='<a class="link" href="#">Needs you</a>')
    lanes = [("line", "In line", ["Retry exports on HTTP 429"]), ("work", "Working", ["Clear error for expired keys"]),
             ("you", "Needs you", ["Export limit: per API key or per account?"]), ("review", "In review", ["Rotate the staging key", "Export filters (2 parts)"]),
             ("merge", "Ready to merge", []), ("done", "Done", ["Bump the SDK pin"])]
    lt = {"line": "idle", "work": "running", "you": "parked", "review": "attention", "merge": "ok", "done": "ok"}
    cols = "".join(f'<div class="mini tone-{lt[k]}"><b>{n} <span>{len(ts)}</span></b>' + "".join(f"<span>{t}</span>" for t in ts) + "</div>" for k, n, ts in lanes)
    board_ = wcard("Board", f'<div class="minis">{cols}</div>', sub="5 in flight", id_="p-wp-board", end='<a class="link" href="#">Open the board</a>')
    delivered = wcard("Delivered, last 30 days", "<div>" + stats([("Merged", "23", "of 27 pull requests"), ("First pass", "78%", "merged as pi first pushed it"),
                                                         ("To merge", "5h", "median"), ("Per merged change", "$1.40", "all its runs"), ("Reverted", "0", "")]) + "</div>" +
                      f'<p class="wf-sys__l">Of 27 pull requests, 3 are still open and 1 was closed unmerged. The cost of 2 merged ones is not known.</p><div class="stts stts--2">{state_tile(None, "What last week was for", "8 tasks finished: 3 product, 1 upkeep, 3 the pipeline itself, 1 not sorted. Each product task: $3.70 paid, $4.80 on plans at list price. <a class=&#34;link&#34; href=&#34;#&#34;>The week</a>".replace("&#34;", chr(34)))}</div>',
                      id_="p-wp-delivered")
    health = wcard("Health", f"""<ul class="htl">
  <li class="tone-attention"><span class="dot"></span><span><b>CI on main is red for 6h</b><small>target: at most 4h · since 09:10 · filed as api#171, open since 09:30</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>No open security issues</b><small>target: 0 · checked 12m ago</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>Oldest open bug: 9 days</b><small>target: at most 14 · checked 12m ago</small></span></li>
</ul><p class="wf-sys__l">Measured without a model, every 30 minutes.</p>
  {fold("What a repair would have started", "", sub="4 of 5 the same")}
  <p class="wf-sys__l">Repairs are recorded and none is started: Fix api issues would have started api#171 at 09:12.</p>""", id_="p-wp-health", end=btn("Targets", "ghost", "config"))
    knowledge = wcard("What api knows", f"""<p class="wf-say"><b>14 standing answers</b> that jobs and the council read. 2 are held back until you look at them again: their source file changed.</p>
  <div class="kn"><span class="kn__h">{pi_avatar("sm")}<b>pi proposes a note</b><small>from gh-a90d, 2h ago</small></span>
    <p>Run the export tests with <code class="wf-mono">EXPORT_FAKE=1</code>; the real exporter needs the staging key.</p>
    <span class="kn__s">Source: <code class="wf-mono">test/exports/README.md</code></span>
    <div class="tk__acts">{btn("Adopt", "primary", "done")}{btn("Edit, then adopt", "")}{btn("Dismiss", "ghost")}</div></div>""", id_="p-wp-knowledge", end='<a class="link" href="#">All 14</a>')
    council = wcard("Council", f"""{props([("Mode", "shadow: 9 of 10 toward its bar"), ("May decide", "conventions, how-to, already decided, scope, raises within the cap"), ("Today", "1 it would have settled, 1 it split on"), ("Decision notes", "3, written by you")])}""",
                    id_="p-wp-council", end=btn("Settings", "ghost", "config"))
    chains = [("Fix api issues", "label pi:fix", ["fix: 3 steps", "checks", "review", "a person merges"], "fix declares 3 steps: reproduce, fix, test"),
              ("Triage new api issues", "label pi:triage", ["triage"], "triage declares no steps: its runs show the phases pi names"),
              ("api council", "a question pi parks", ["3 models vote", "you, when they split"], ""),
              ("api roadmap", "daily, and 15m after an event", ["updates Now and Next"], "")]
    cr = "".join(f'<li><span class="cr__n"><b>{n}</b><small>{w}</small></span><span class="cr__p">' + '<i class="cr__a" aria-hidden="true">→</i>'.join(f'<span>{x}</span>' for x in st) +
                 (f'<small class="cr__s">{sm("skill")}{src}</small>' if src else "") + "</span></li>" for n, w, st, src in chains)
    chains_card = wcard("How work runs in api", f'<ul class="cr">{cr}</ul><p class="wf-sys__l">An automation that names no repository starts work in any repository its forge sends events from, so it stands here too.</p><p class="wf-sys__l">The boxes are each automation&#39;s own fields. The steps inside a job are declared by its skill&#39;s SKILL.md in acme/api (#1355); another repository or folder declares others.</p>',
                        id_="p-wp-chains", end='<a class="link" href="#">Skills</a>')
    progress = wcard("What works", f'<div class="pg-top">{pg.docs_screen("Its documentation, this week")}<div><p class="pg-say">{pg.works("api")} of {len(pg.PARTS["api"])} parts work. Exports is being built.</p>' +
                     note("Nothing broke in 10 weeks.") + "</div></div>" + pg.weeks_head(small=True).replace("pg-r--h", "pg-r--h pg-r--sm") + pg.part_lines("api", small=True) + pg.legend(), id_="p-wp-progress", sub="10 weeks", end='<a class="link" href="#">Progress</a>')
    views_ = wcard("Views", f"""<ul class="vw">
  <li>{sm("layers")}<span><b>Board</b><small>the default: tasks by lane</small></span></li>
  <li>{sm("runs")}<span><b>Exports migration</b><small>a table of tasks, by repository; made by sam</small></span>{btn("Open with it", "ghost")}</li>
  <li>{mark("decide")}<span><b>Which part lags</b><small>a matrix of tasks, proposed by the Assistant 2h ago</small></span>{btn("Look at it", "")}</li>
</ul><div class="tk__acts">{btn("New view", "", "plus")}<span class="tk__note">or ask pi to propose one</span></div>""", id_="p-wp-views")
    runs_ = wcard("Recent runs", f"""<ul class="htl">
  <li>{mark("ask")}<span><b><span class="code">gh-7b21</span> triage, api#131</b><small>awaiting input, 1h ago</small></span></li>
  <li>{mark()}<span><b><span class="code">gh-c41e</span> council, gh-7b21&#39;s request</b><small>completed, 1h ago</small></span></li>
  <li>{mark()}<span><b><span class="code">gh-r7a1</span> roadmap, its daily update</b><small>completed, 3h ago</small></span></li>
  <li>{mark()}<span><b><span class="code">gh-99aa</span> fix, api#157</b><small><span class="badge tone-failed">{sm("failed")}Failed</span> Nothing happened in this run for its idle limit, so it was ended, 1d ago</small></span></li>
</ul><p class="wf-sys__l">Council runs and roadmap updates are runs of api, listed with its others.</p>""", id_="p-wp-runs", end='<a class="link" href="#">All of api&#39;s runs</a>')
    sp, cap, pct = paid_week("api", 40)
    spend = wcard("Spend this week", meterrow("api", f"of {cap}", pct + 1 / 40, sp, cap) + '<p class="wf-sys__l">$1.00 more is held for its runs that are going.</p><p class="wf-sys__l">Its floor is $10.00 and its weight is 3 in this week&#39;s split.</p>', id_="p-wp-spend", end='<a class="link" href="#">Spend</a>')
    settings = wcard("Settings in short", props([("Members", "acme/api, acme/api-docs"), ("Its runs load", "2 skills and 1 MCP server, on every machine"), ("Secrets", "bundle api, 3 names"), ("Limits", "1 of its own"), ("Automations", "4 can start work here")]),
                     id_="p-wp-settings", end=btn("Settings", "ghost", "config"))
    tabs = views(["Overview", "Progress", "Board", "Roadmap", "Timeline", "Exports migration", "Knowledge", "Runs", "Skills", "Settings"], "Overview", "Project views")
    inner = (head("api", f'{ptag("api")} acme/api and acme/api-docs · 5 tasks · {paid_week("api", 40)[0]} of $40.00 this week', end=btn("New task", "primary", "plus", sm=False)) + tabs +
             f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{goal}{progress}{board_}{chains_card}{delivered}{views_}</div><div class="wf-stack">{you}{health}{knowledge}{council}{runs_}{spend}{settings}</div></div>')
    return wshell("Projects", ["Projects", "api"], inner)


# ---------------------------------------------------------------- WorkSkills (a project's Skills view, #1355)
SKILLS_W = [
    # mark, name, steps, calls, started by, where it lives, selected
    ("", "frontend-fix", "5 declared", "playwright-check, screenshot-diff", "Fix frontend issues", "acme/web", True),
    ("", "playwright-check", "3 declared", "", "frontend-fix, step 4", "acme/web", False),
    ("", "screenshot-diff", "none declared", "", "frontend-fix, step 5", "acme/web", False),
    ("fix", "triage", "unreadable, line 9", "", "Triage new web issues", "acme/web", False),
    ("fix", "changelog", "skipped by pi", "", "nothing starts it", "acme/web", False),
    ("", "release-notes", "4 declared", "", "nothing starts it", "acme/web", False),
    ("", "lint-fix", "none declared", "", "Nightly lint, on a schedule", "the overlay on mini1 and mini2", False),
    ("", "house-review", "2 declared", "", "Weekly house audit, on a schedule", "package @acme/pi-house-skills 1.4.2", False),
]


def skills_page():
    rows = []
    for m, n, st, calls, by, where, sel in SKILLS_W:
        stc = "sk-none" if st.startswith("none") else ("sk-bad" if st.startswith(("unreadable", "skipped")) else "")
        rows.append(f'<tr{" class=" + chr(34) + "sk-sel" + chr(34) if sel else ""}><td>{mark(m or None)}</td><td><a class="sk-name" href="#"><b class="wf-mono">{n}</b></a></td>'
                    f'<td><span class="{stc}">{st}</span></td><td>{calls}</td><td>{by}</td><td>{where}</td></tr>')
    table = wcard("Skills pi can run in web", f"""<div class="wt-wrap"><table class="wt"><thead><tr><th scope="col"></th><th scope="col">Skill</th><th scope="col">Steps</th><th scope="col">Calls</th><th scope="col">Started by</th><th scope="col">Where it lives</th></tr></thead><tbody>{"".join(rows)}</tbody></table></div>
  <p class="wf-sys__l">Read where a job loads them: the repository at its default branch, a folder at its HEAD, a trigger&#39;s skills folder, the overlay, staged packages.</p>""",
                  sub="acme/web main at 9c1e2f4 · read 12m ago", id_="p-wsk-list")
    bad = f"""<div class="wf-stack" id="p-wsk-bad" data-panel>{wcard("triage: steps unreadable", f'''<p class="wf-say">{mark("fix")} <span>Line 9 of <code class="wf-mono">.pi/skills/triage/SKILL.md</code>: a step has <code class="wf-mono">name</code> but no <code class="wf-mono">id</code>.</span></p>
  <div class="tk__acts">{btn("Open line 9 in acme/web", "", "git")}</div>''', help_=("steps unreadable", "Until it is fixed in acme/web, runs started by Triage new web issues show the phases pi names, as a skill with no steps does. pi still loads the skill, so nothing else changes.", "docs/console.md"))}
{wcard("changelog: pi skips this file", f'''<p class="wf-say">{mark("fix")} <span><code class="wf-mono">.pi/skills/changelog/SKILL.md</code>: its frontmatter is not valid YAML, or it has no description.</span></p>
  <div class="tk__acts">{btn("Open it in acme/web", "", "git")}</div>''', help_=("pi skips this file", "A run that names changelog works without it, or with the next skill of that name in the order under the list. A tab, or an unquoted colon in a value, costs the whole skill and not only its steps.", "docs/console.md"))}</div>"""
    where = wcard("Where declared steps show", f"""<ul class="wf-next">
  <li>{sm("bolt")}<span><b>An automation&#39;s chain</b><small>Build opens to its steps, before any run</small></span></li>
  <li>{sm("issue")}<span><b>A task</b><small>&#34;Step 3 of 5: Change the code&#34;, to viewers too</small></span></li>
  <li>{sm("runs")}<span><b>A run</b><small>done, now and not reached, against the list it pinned</small></span></li>
  <li>{sm("chain")}<span><b>The Flows map</b><small>a step&#39;s uses is a declared edge, not a guess from the text</small></span></li>
</ul>""", id_="p-wsk-where")
    yaml = """<pre class="sk-yaml" aria-label="The frontmatter of frontend-fix's SKILL.md"><code>---
name: frontend-fix
description: Fix a frontend bug and open a pull request.
ai-trigger: allow
<span class="sk-hl">steps:
  - id: read
    name: Read the issue and the code
  - id: reproduce
    name: Reproduce it in a browser
  - id: fix
    name: Change the code
  - id: check
    name: Run the browser tests
    uses: playwright-check
  - id: open-pr
    name: Open the pull request
    uses: screenshot-diff</span>---</code></pre>"""
    side = f"""<aside class="wf-card wf-side2" id="p-wsk-skill" data-panel aria-label="Skill frontend-fix">
  <div class="wf-panel__top"><b class="wf-mono">frontend-fix</b><a class="btn btn--sm btn--ghost" href="#">Open in acme/web{sm("chev-r")}</a></div>
  <div class="sk-one">{props([("File", code(".pi/skills/frontend-fix/SKILL.md")), ("Commit", "9c1e2f4 on main, by sam, Sun 14:05"), ("AI may start it", "yes, " + code("ai-trigger: allow")), ("Started by", '<a class="link" href="#">Fix frontend issues</a>')])}</div>
  {yaml}
  <p class="wf-hint">At most 12 steps. An <code class="wf-mono">id</code> is a-z, 0-9 and dashes, up to 32; a name up to 64 characters; <code class="wf-mono">uses</code> names a skill.</p>
  <h3 class="wf-h3">What steps cannot do</h3>
  <ul class="wf-next">
    <li>{sm("shield")}<span><b>Change what a job may do</b><small>they add no tool, stage, permission or gate</small></span></li>
    <li>{sm("git")}<span><b>Change during a run</b><small>read at the commit the job pins, before pi runs</small></span></li>
    <li>{sm("info")}<span><b>Decide anything</b><small>pi may skip or repeat one; progress stays advisory</small></span></li>
  </ul>
</aside>"""
    tabs = views(["Overview", "Board", "Roadmap", "Timeline", "Knowledge", "Skills", "Settings"], "Skills", "Project views")
    inner = (head("web", f'{ptag("web")} acme/web · 8 skills, 4 declare their steps', end=btn("New task", "primary", "plus", sm=False)) + tabs +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{table}{bad}{where}</div>{side}</div>')
    return wshell("Projects", ["Projects", "web", "Skills"], inner)


# ---------------------------------------------------------------- WorkRuns
# mark, run, venue, project, task, how it ended (word, reason), started by, model, machine, took, paid or the plan, its tokens and cap, when
RUNS_W = [
    (None, "gh-4c2e", "local", "web", "acme/web#516", "Completed", "", "Fix frontend issues", "gpt-6.2-sol", "mini1", "18m", "Claude Max", "61,204 tokens, no dollar cap", "52m ago"),
    ("fix", "gh-e9a0", "podman", "billing", "acme/billing#260", "Refused", "a declared secret could not be read", "Fix billing issues", "", "build3", "", "$0.00", "cap $5.00", "47m ago"),
    ("decide", "gh-7b21", "local", "web", "acme/web#415", "Awaiting input", "", "Fix frontend issues", "z-ai/glm-6.2", "mini2", "38m", "$4.71", "212,480 tokens, cap $20.00", "1h ago"),
    ("fix", "gh-22d0", "openshell", "api", "acme/api#160", "Failed", "<code class=\"code\">quota-odd</code>, no explanation yet", "Fix api issues", "gpt-6.2-sol", "mini2", "6m", "$0.31", "20,118 tokens, cap $5.00", "2h ago"),
    ("ready", "gh-a40b", "openshell", "api", "acme/api#155", "Completed, without its flow", "", "Fix api issues", "gpt-6.2-sol", "mini2", "22m", "$0.54", "48,902 tokens, cap $5.00", "3h ago"),
    ("DAY", "2026-12-08 UTC"),
    ("ready", "gh-91c3", "local", "api", "acme/api#157", "Completed, no change", "", "Fix api issues", "gpt-6.2-sol", "mini1", "9m", "$0.22", "19,377 tokens, cap $5.00", "8 Dec 11:10"),
]
RUNS_FOOT = "6 runs, read from 3 hosts through the fleet&#39;s run mirror."


def runs_find():
    """The filter row (WorkShell's), on the page's ground: a search, the projects with their runs of the last 24 hours, the
    outcome, and every other filter in a fold; what is applied under it, each to take off."""
    projects = '<a href="#" aria-current="page">All <b>31</b></a>' + "".join(f'<a href="#">{ptag(q)} <b>{n}</b></a>' for q, n in [("api", 12), ("web", 11), ("billing", 5), ("docs", 3)])
    sel = lambda l, v: f'<div class="field"><label>{l}</label><select class="select" aria-label="{l}"><option>{v}</option></select></div>'
    more = "".join(sel(l, "Any") for l in ["Forge", "Reason", "Flow", "Trigger", "Host", "Venue", "Model"]) + '<div class="field"><label>Repository</label><input class="input" placeholder="owner/name" aria-label="Repository"></div>'
    return f"""<section class="wr" id="p-wrs-find" data-panel aria-label="Find a run"><form class="wr-find">
  <label class="search">{ic("search")}<input type="search" placeholder="Repository, target or job id" aria-label="Search runs"></label>
  <div class="projseg" role="group" aria-label="Project"><span class="projseg__l">Project</span>{projects}</div>
  <select class="select" aria-label="Outcome"><option>Any outcome</option></select>{btn("Apply", "", sm=False)}
  <details class="wf-fold wr-more"><summary>{sm("chev-r")}<b>More filters</b><span>1 on</span></summary><div class="wf-fold__b"><div class="wr-fields">{more}</div><div class="tk__acts">{btn("Apply", "")}</div></div></details>
</form>
<div class="wf-chips wr-on" role="group" aria-label="Applied filters"><span class="chip"><span>Host: mini2</span><a class="chip__x" href="#" aria-label="Remove Host">{sm("failed")}</a></span>{btn("Clear filters", "ghost")}</div></section>"""


def runs_table(rows=RUNS_W):
    out = '<tr class="wt__g"><th scope="rowgroup" colspan="8">2026-12-09 UTC</th></tr>'
    for r in rows:
        if r[0] == "DAY":
            out += f'<tr class="wt__g"><th scope="rowgroup" colspan="8">{r[1]}</th></tr>'
            continue
        m, run, venue, proj, task, word, why, by, model, host, took, paid, cap, when = r
        ended = f'{word}{": " if why else ""}{f"<a href={chr(34)}#{chr(34)}>{why}</a>" if why else ""}'
        out += (f'<tr><td>{mark(m)}</td><td class="wr-id"><a class="link code" href="#">{run}</a></td><td class="wr-task"><span class="wt__t">{ptag(proj)} <b><a class="sk-name" href="#">{task}</a></b><small>{ended}</small></span></td>'
                f'<td class="wr-by"><span class="wt__r">{by}{f"<small>{model}</small>" if model else ""}</span></td><td class="wr-host"><span class="wt__r">{host}<small>{venue}</small></span></td><td class="wr-took">{took or "-"}</td>'
                f'<td class="num wr-paid"><span class="wt__r">{paid}<small>{cap}</small></span></td><td class="wr-when">{when}</td></tr>')
    heads = "".join(f'<th scope="col"{c}>{h}</th>' for h, c in [('<span class="sr">Status</span>', ""), ("Run", ""), ("Task", ""), ("Started by", ""), ("Machine", ""), ("Took", ""), ("Paid, or the plan", ' class="num"'), ("When", "")])
    return f'<div class="wt-wrap"><table class="wt wt--slot wt--groups wt--runs"><thead><tr>{heads}</tr></thead><tbody>{out}</tbody></table></div>'


def runs_page():
    count = lambda n, w, t: f'<a class="wf-stat{f" tone-{t}" if t else ""}" href="#"><span>{w}</span><b>{n}</b></a>'
    day = ('<div class="wf-stats wr-day" role="group" aria-label="Runs that ended in the last 24 hours, by outcome">' + count(24, "completed", "") + count(3, "refused", "refused") + count(2, "failed", "failed") + count(2, "awaiting input", "parked") +
           count(0, "cancelled", "") + '<div class="wf-stat"><span>settled spend</span><b>$15.04</b><small>2 with no settled amount</small></div></div><p class="wf-sys__l">Counts are of the runs that ended in the last 24 hours.</p>')
    seg = lambda on: '<div class="seg" role="group" aria-label="Show">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == on else ""}>{n}</a>' for n in ["All", "Awaiting input", "Failed", "Only problems"]) + "</div>"
    table = wcard("Every attempt", day + runs_table() +
                  f'<div class="wr-foot"><p class="wf-sys__l">{RUNS_FOOT}</p><span class="pager">{btn("Newest", "ghost")}{btn("Older", "")}</span></div>',
                  sub="newest first", id_="p-wrs-list", end=seg("All"))
    later = lambda t, x: f'<article class="stt">{mark(None)}<div><b>{t}</b><p>{x}</p></div></article>'
    delivered = wcard("Delivered, last 7 days", props([("Merged", "24, 3 closed unmerged, 4 open"), ("First pass", "79%, 19 of 24 merged"), ("Paid, each merged", "$1.31, in part"), ("Reverted", "1 of 24 merged")]) +
                      note("Of the 31 pull requests that runs of these days worked on."), id_="p-wrs-delivered", end='<a class="link" href="#">Outcomes</a>')
    ask = lambda n, small, runs: f'<li><div class="wzt-q__h"><span><b>{n}</b><small>{small}</small></span></div><p>{" ".join(f"<a class={chr(34)}link code{chr(34)} href={chr(34)}#{chr(34)}>{r}</a>" for r in runs)}</p></li>'
    asks = wcard("Questions runs keep asking", '<ol class="wzt-qs">' + ask("Export tests command", "api · 4 runs, 6 questions", ["gh-2f6a", "gh-e911", "gh-77aa"]) + ask("Which package manager", "web · 2 runs, 2 questions", ["gh-1b9d", "gh-0c4e"]) + "</ol>" +
                 '<p class="wf-sys__l">pi drafted a fix: read it on Zero touch.</p>' +
                 '<p class="wf-sys__l">Groups show a name, counts and run links, never the question text: read that on a run&#39;s page. Each question of a set counts on its own.</p>', sub="operators only, last 7 days", id_="p-wrs-asks", end='<a class="link" href="#">Zero touch</a>')
    states = wcard("The page in its other states", '<div class="stts">' + "".join(f'<article class="stt">{mark(m)}<div><b>{a}</b><p>{b}</p></div></article>' for m, a, b in [
        (None, "The run mirror is off", "The list says it shows this host&#39;s runs."),
        ("fix", "Other hosts not read", "Their runs may be missing, and the list says so: with none here either, it says that and never No run matches."),
        ("fix", "This host not read", "The rows are the mirror&#39;s, and what the mirror does not hold is said to be missing."),
        (None, "Stopped after 2,000 runs", "The list says how many it examined. Older goes on from there."),
        (None, "Counts not whole", "Each says at least, and so does the spend. A day not read has no counts and says why."),
        (None, "No run matches", "Said only where every host that was asked answered."),
        (None, "As a viewer", "The same list, with no word on the questions runs ask, and no Sandboxes tab."),
        (None, "From Zero touch", "The runs a person stepped into over its window, with the way back."),
        (None, "On a phone", "The search stays and Filters folds the rest; a run is a stacked row."),
    ]) + "</div>")
    inner = (head("Runs", "Every attempt pi made, on every task. Open a task to see its attempts in its story.") +
             subtabs(SYSTEM_TABS["Runs"], "Runs", "Runs views") + runs_find() +
             f'<div class="wf-cols wf-cols--list"><div class="wf-stack">{table}</div><div class="wf-stack">{delivered}{asks}</div></div>' + states)
    return wshell("Runs", ["System", "Runs"], inner)


# ---------------------------------------------------------------- WorkRun (one attempt)
def run_page():
    outcome = wcard("Outcome", f"""{props([("Change", "pushed, its head is 3f2a1c9"), ("Pull request", '<a class="link" href="#">#523</a> open, not a draft'),
                                              ("Checks", mark("ready") + " 9 of 9 passed at the head"), ("Review", "the reviewer approved it, then sam did"),
                                              ("Delivery", "open, not merged"), ("First pass", "not yet: it is told at the merge"), ("After the merge", "not merged yet")])}
  <div class="tk__acts">{btn("Merge #523 on GitHub", "primary", "pr")}<span class="tk__note">merging is yours, on the forge: this automation&#39;s merge grant is in shadow for this change, so it merges nothing</span></div>""", id_="p-wr-outcome")
    # #1309's This work: the task's pull request, its checks, review and whether it merges, and every run on the task with
    # why it started, how it ended and what it cost. A cause is drawn in the words the README lists for the record's word.
    work_runs = [("gh-4c2e", "the first run", "completed", "Claude Max", "52m ago", True), ("gh-9c15", "a review", "approved, 2 findings", "$0.09 on OpenRouter", "46m ago", False),
                 ("gh-77d0", "a comment", "completed", "$0.18 on OpenRouter", "31m ago", False)]
    wr = "".join(f'<li>{code(r)}<span>{c}: {o}{" (this attempt)" if me else ""}</span><span class="muted">{d} · {w}</span></li>' for r, c, o, d, w, me in work_runs)
    work = wcard("This work", f"""{props([("Pull request", '<a class="link" href="#">#523</a> open, the job&#39;s own'), ("Checks", mark("ready") + " 9 of 9 passed at the head"),
                                          ("Review", "approved"), ("Merges", "cleanly"), ("Spent on it", "$0.27 paid on OpenRouter; 1 run on Claude Max, $0.71 at list price")])}
  <h3 class="wf-h3">Every run on this task</h3>
  <ul class="wf-att">{wr}</ul>
  <p class="wf-sys__l">Looked at 4m ago.</p>""", id_="p-wr-work", sub="the task, every run on it")
    # A second agent's review (#1310): after the head's checks passed, once a head, its word and what it found, for operators.
    review = wcard("The review", f"""{props([("Verdict", mark("ready") + " approved, at the head 3f2a1c9"), ("When", "46m ago, once the 9 checks had passed"),
                                              ("By", '<span>review, in <a class="link" href="#">' + code("gh-9c15") + "</a></span>"), ("Cost", "$0.09 of its $0.30, on OpenRouter")])}
  <h3 class="wf-h3">What it found · 2</h3>
  {findings(FINDINGS_OK)}""" + note("A second agent read the change, with no token and nothing it can write to. Its words are plain, scrubbed for secrets, and only operators read them. Nothing of it is on the pull request. One review serves this and the automation&#39;s <a class=\"link\" href=\"#\">merge grant</a>, which is in shadow for this change: it only records that it would merge."),
                   id_="p-wr-review", sub="by a second agent, after the checks passed")
    review_states = wcard("The review in its other states", f"""<div class="stts">{"".join([
        state_tile("fix", "Rejected: back to pi", "The reviewer rejected web#521&#39;s PR #529 at 6c1d0e2. Its 3 findings went back to the job in the same session, as a follow-up with the cause " + code("review") + ": round 1 of 3, in gh-b2c7.", more=findings(FINDINGS_NO)),
        state_tile("fix", "The same findings twice: to you", "The next head was rejected with the same 3 keys. The same ones are never sent again, so the task asks once how it should end, as it does when the same checks fail twice.", btn("Choose how it ends", "", "chev-r")),
        state_tile(None, "From an older job image", "Rejected, and it named no finding: the job image on mini2 is from before them. Nothing says what to fix, so nothing is sent back and the pull request waits for you.", btn("Open mini2", "ghost", "chev-r")),
        state_tile(None, "Its checks first", "The review waits until every check of the head has passed. A head whose checks fail is not reviewed: the checks go back to pi, and no review is paid for."),
        state_tile(None, "No checks on this repository", "It starts once the head has stayed the same for two looks."),
        state_tile("fix", "Not reviewed", "The review stopped at its $0.30 before it gave a verdict. That is no rejection: the pull request waits for a person, as with no review."),
        state_tile("fix", "Rejected, and it stays here", "A test the pipeline can run is missing; its follow-ups are off, so nothing goes back to pi. The pull request waits for a person, and nothing merges it by itself.", more=findings([("no-test", "No test holds the reset. <small>A test the pipeline can run is missing</small>")])),
        state_tile("todo", "A test for a person", "Asked with a To do; the merge is yours, also once it is done.", more='<h3 class="wf-h3">Tests for a person · 1</h3>' + findings([("press-button", "Press the reset button for five seconds: the light should go green.")])),
        state_tile("todo", "A test for a person, on an approved change", "Asked with a To do; no merge grant merges this change while it is open."),
        state_tile("todo", "A test for a person, in its other words", "Asked once the rest is done. Or reported already, so the merge is yours. Or asked 3 times, so not again; but no To do could be left; and nobody asks for it: do it before you merge. Or not asked by this review, once a newer one followed."),
        state_tile("fix", "A test for a person is still open", "The merge gate leaves the change to you. Its row The tests for a person are done says No: one is still open. Or it says Not known: not every test of this task is on record for this commit. Test the change yourself, then merge it."),
        state_tile(None, "As a viewer", "Rejected, 3 findings, round 1 of 3. Never a key or a line of it. Of a test: 1 test for a person."),
        state_tile(None, "No review", "Its automation has none, so this panel is not drawn. <a class='link' href='#'>Add one on the automation</a>.")])}</div>""", id_="p-wr-review-states", sub="other tasks, drawn here")
    notes = ["the exports table and its query", "exports came back in insertion order", "sorted by created date, newest first",
             "214 passed", "#523, with 2 screenshots"]
    calls = [f'<small class="wf-stepnote">calls <code class="wf-mono">{u}</code></small>' if u else "" for _, _, u in STEPS_WEB_DECL]
    did = steps_list([f'{n}{c}<small class="wf-stepnote">{x}</small>' for n, c, x in zip(STEPS_WEB, calls, notes)], 5)
    none = ("<p>A skill with no declared steps shows the phases pi names itself: <b>Read the question</b>, <b>Look in the docs</b>, <b>Reply</b>. They are pi&#39;s words, so only operators read them.</p>"
            f"<p>{sm('chain')} <b>Possible calls:</b> pr-note. Its name is in the skill&#39;s text. It is a guess, not a step, and nothing counts or decides on it.</p>")
    failed_calls = f'''<ol class="wf-next"><li>{sm("failed")}<span><b class="wf-mono">bash</b><small>npm test -- exports: 1 failed, "sorts by created date"</small></span></li></ol>'''
    what = wcard("What pi did", '<p class="wf-sys__l">The 5 steps frontend-fix declares at 9c1e2f4, the commit this run pinned (#1355). Everyone reads the steps. Under each, pi&#39;s own note: only operators read it.</p>' + did +
                 fold("Tool calls and turns", props([("Turns", "23"), ("Tool calls", "19"), ("Failed", "1"), ("Longest", "42.0 s"), ("By tool", "bash 11, read 5, edit 3")]), sub="19 calls, 1 failed") +
                 fold("Failed tool calls", failed_calls, sub="the last 1, kept after the transcript") +
                 fold("Go on in your own terminal", f'''<p>Continue it in your own pi, as a fork of its session, on a machine that holds the session store. The session&#39;s transcript is not redacted and goes to your pi&#39;s provider; this run&#39;s own transcript is never written.</p><p>{code("pi-dispatch chat gh-4c2e")}</p>''', sub="its session was kept") +
                 fold("Transcript", "<p>46 entries: 19 tool calls, 4 files read, 3 changed.</p>", sub="46 entries, kept 24 hours after the end") +
                 fold("When a skill declares no steps", none, sub="as in a run of answer"), id_="p-wr-did")
    could = wcard("What the agent could read", f"""<ul class="wf-next">
  <li>{sm("key")}<span><b>Its model key</b><small>From its host&#39;s environment. anthropic: a token of its own for this machine&#39;s model relay, which ended with the run. The key stayed on the machine</small></span></li>
  <li>{sm("spend")}<span><b>What the model relay counted</b><small>31 calls, $0.71. pi&#39;s own meter saw 31, $0.71</small></span></li>
  <li>{sm("shield")}<span><b>2 variables of web&#39;s secret bundle</b><small>{code("EXPORT_API_KEY")} its value, {code("SENTRY_DSN")} its value. {code("NPM_TOKEN")}: the automation&#39;s own won, the bundle&#39;s was not passed</small></span></li>
  <li>{sm("plug")}<span><b>Its MCP servers</b><small>{code("playwright")}. It held an access token for none of them</small></span></li>
  <li>{sm("shield")}<span><b>Its automation&#39;s secrets</b><small>{code("PORTAL_TOKEN")}</small></span></li>
  <li>{sm("git")}<span><b>Its forge token</b><small>the GitHub App&#39;s, for this one repository and an hour at most, with a new one while the run went on. Revoked when the run ended</small></span></li>
</ul>""" + fold("Its sandbox", props([("Venue", "local, on mini1"), ("Policy", "none: an OpenShell run names its mode, providers and placeholders here"), ("Rule hosts", "none: an OpenShell run names each here"),
                                       ("Private endpoints", "none asked for"), ("Live transcript", "streams from this venue"), ("Bundle, live and steer", "each says why it was skipped, where it was")]), sub="local, no private endpoint") +
                  note("Names only: no secret value reaches a log, a record or this page. Operators only."), id_="p-wr-could")
    # The files the run kept (#920): an image small and opened whole, text opened in the console, anything else downloaded.
    kept_rows = [("exports-newest-first.png", "image", "184 KB"), ("test-output.txt", "text, cleaned of the job&#39;s secrets", "12 KB"), ("exports.har", "download", "310 KB")]
    kept = wcard("Kept files", '<ul class="wf-att">' + "".join(f'<li><a class="link code" href="#">{n}</a><span class="muted">{k} · {z}</span></li>' for n, k, z in kept_rows) +
                 '</ul><ul class="plain wf-sys__l"><li>1 not kept: larger than one file may be</li></ul><p class="wf-sys__l">Kept until 8 Jan 14:20.</p>', sub="3", id_="p-artifacts")
    side = f"""<aside class="wf-card wf-side2" id="p-wr-props" data-panel aria-label="About this attempt">
  {props([("Task", ptag("web") + " web#516"), ("Attempt", "1 of 1 · " + code("gh-4c2e")), ("Started by", '<a class="link" href="#">Fix frontend issues</a>'),
          ("Took", "18m · 52m ago"), ("Turns", "23 of 60"), ("Model", "claude-sonnet-5-5 on Claude Max, drawn from its pool (43%)"), ("Used", "2% of the plan&#39;s 5 hours; $0.71 at list price, of its $20.00 allowance"), ("Follow-ups", "none needed: checks passed")])}
  {fold("Tokens and dollars", props([("Calls", "31"), ("Tokens", "61,204: 52,110 in, 9,094 out"), ("Cache", "48,300 read, 6,210 written"), ("Credential", "a subscription connection"), ("Token split", "58,900 this run, 2,304 subprocesses"),
                                    ("Job cap", "none; a capped run has its bar here"), ("Settled", "no dollar hold was reserved")]), sub="61,204 tokens, $0.71 at list price")}
  {fold("Limits it ran under", props([("Turns", "23 of 60; warning at 70% not queued"), ("Dollars", "no cap of its own"), ("Time", "idle 15 min, stall 10 min, no ceiling"), ("Kept by", "stopped only when idle, stalled or at the ceiling"), ("Last step", "53m ago"), ("Last activity", "52m ago")]), sub="turns, dollars, time")}
  {fold("Memory and size", props([("Given", "4,096 MiB, 2 cores"), ("Peak", "1,310 MiB"), ("Pressure", "0.4 s some, 0 s full"), ("Peak swap", "0 MiB"), ("The machine offered", "4 slots, 16,384 MiB, 8 cores")]), sub="1,310 of 4,096 MiB")}
  {fold("Related runs", props([("Parent", "none"), ("Children", "none among the 50 newest runs"), ("Depth", "0"), ("Refused children", "0; a job may queue at most 3"), ("Replica", "none"), ("Recovery of", "none")]), sub="no parent, no child found")}
  {fold("Under the hood", props([("Machine", "mini1"), ("Venue", "local"), ("Model", code("anthropic/claude-sonnet-5-5")), ("Model roles", "strong " + code("claude-sonnet-5-5") + "; left out: cheap; class: a subscription"), ("Exit code", "0"), ("Session", "resumed, kept for the next run on web#516"), ("Plan", "none"), ("Read from", "this host&#39;s run history")]) +
        '<h3 class="wf-h3">Raw log</h3><p>What its container printed, as captured on mini1. It may hold issue text, what people wrote and what its tools printed. The keys and passwords this console finds in the deployment&#39;s settings and known token shapes are blanked out. A secret that only the job held can still stand in it.</p><div class="tk__acts">' + btn("Read its last 200 lines", "", "eye") + '</div>', sub="machine, model, session, raw log")}
  {fold("What it loaded", props([("pi", "1.8.0, image " + code("pi-job 5.6.1")), ("Skills", "frontend-fix, playwright-check, screenshot-diff: from acme/web at 9c1e2f4"),
                                  ("Extensions", "none"), ("MCP servers", "playwright 1.4.0, pinned"), ("Tools", "9; removed: web_search"), ("Prompt additions", "1, " + code("sha256:7c1e0b4")), ("Used", "frontend-fix (its flow), playwright-check"), ("Failed to load", "none"), ("Knowledge", "4 standing answers given, 1 left out until a person agrees to it again, 1 did not fit"), ("Proposed notes", "2 proposed, 1 kept for a person: another was the same as one the project had"), ("Proposed view", "proposed for a person to adopt")]), sub="everything it asked for")}
</aside>"""
    # A run with No limit (#1456): turns and dollars with no "of", and what is still there to stop it, said beside them.
    nolimit = wcard("A run with No limit", f"""{props([("Turns", "74, No limit"), ("Paid", "$3.12 on OpenRouter; No limit of its own, this deployment&#39;s cap is $10.00 a run")])}
  <h3 class="wf-h3">What can still stop it</h3>
  {nexts([("spend", "This deployment&#39;s cap for one run", "$10.00, PI_MAX_COST_USD: it applies wherever it is set. Where it is not, dollars show with no cap beside them"),
          ("clock", "The idle limit", "15 minutes with nothing done; the stall and time limits too, where they are set"),
          ("pie", "A plan&#39;s window", "for a run on a plan"), ("cancel", "Stop", "a person&#39;s, at any time")])}""" +
                    note("No limit lifts only the automation&#39;s own turn limit and dollar cap. Turns then read as taken, never &#34;of&#34; a number."), id_="p-wr-nolimit", sub="another attempt&#39;s facts (#1456)")
    run_states = wcard("The page in its other states", f"""<div class="stts">{"".join([
        state_tile("fix", "It failed, or was refused as it ran", "Outcome opens with why and what to do, and a button to where it is fixed. The rest of the page stays."),
        state_tile("fix", "Completed, without its flow", "The head and Outcome say it, and What it loaded names each thing that did not load, with the way to where it is fixed."),
        state_tile(None, "Completed, no change", "Its own word, in the head and in every list. No pull request, no checks: Outcome says so, and no change is claimed."),
        state_tile("ready", "Merged, and followed after it", "Delivery: merged by the merge grant, 7 Dec 14:20. First pass: yes, merged as this run left it. After the merge: stable, 7 days with no revert and no failed check; or watched until 14 Dec, reverted 7 Dec, its checks failed, or not known."),
        state_tile("fix", "It changed CI or review files", "Beside Checks: this change touched CI or review files, so its checks are not independent of it."),
        state_tile(None, "Not read yet, or could not be read", "A row whose look is still to come says not read yet; one that was asked for and not told says could not be read. A run from before outcomes, one on GitLab or Azure DevOps and one on a machine with outcomes off each say why nothing is followed."),
        state_tile("fix", "A part could not be read", "That part says so and what would bring it back. It never reads as empty."),
        state_tile(None, "It ran on another machine", "Kept files come from there while it runs. Its raw log does not: the page names the machine to read it on."),
        state_tile(None, "No raw log", "Its machine captured none: capture is off unless PI_CAPTURE_JOB_LOGS=1 is set there."),
        state_tile("fix", "No settings file beside the console", "The raw log is still shown. Beside it stands that this console does not know the deployment&#39;s keys there, so they may stand in it."),
        state_tile(None, "Refused before its container", "It read nothing and left nothing: no workspace, no shell and no chat is offered."),
        state_tile(None, "Its record does not tell", "&#34;Not recorded&#34;, for what started it, its parent, its session or its steps. Never a guess, and never &#34;none&#34;."),
        state_tile(None, "A newer release wrote its record", "Its outcome, times, project and machine, and the sentence that says why there is no more."),
        state_tile(None, "On a read-only console", "Everything is there to read, the raw log too. No button changes anything."),
        state_tile(None, "As a viewer", "The task by its number, the outcome, the steps without pi&#39;s notes, what it loaded, the kept files and This work, with what each run of the task cost, this one too. Never this attempt&#39;s tokens and how its cost is made up, a secret&#39;s name, the sandbox, the transcript or the raw log, and the banner at the top names all of it.")])}</div>""", id_="p-wr-states", sub="drawn here, not on the page")
    inner = (head("Sort exports by date", f'{mark("ready")} Attempt 1 · completed in 18m · its pull request waits for a merge',
                  end=btn("Open the task", "", "issue") + btn("Run again", "", "rerun")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{outcome}{review}{work}{what}{could}{kept}</div><div class="wf-stack">{side}{nolimit}</div></div>' + review_states + run_states)
    return wshell("Tasks", ["Tasks", "web#516", "Attempt gh-4c2e"], inner)


# ---------------------------------------------------------------- follow-ups (WorkAutomation, WorkAutomationEdit: gen_work12.py)
# Why follow-ups stop and hand the task to a person (#1309 part 3), each with the word its record keeps.
FOLLOW_STOPS = [("After 3 rounds", "of one task: checks, conflicts and a review&#39;s findings together.", "follow-up-cap"), ("The same checks fail again.", "The same failures are never sent twice.", "follow-up-repeat"),
                ("The task&#39;s limit.", "The next round would pass what one task may cost.", "follow-up-item-spend"), ("Someone else pushed", "to its branch: a person took over.", "follow-up-head-taken")]


# ---------------------------------------------------------------- WorkFleet
def fleet_page():
    # name, what it is, venues, its slots (free, busy, held), labels, version, doctor, what waits for it, (tone, word), the one thing wrong, its one action
    machines = [("build3", "Linux build box, 12 cores, 24 GiB", "podman", [1, 2, 0], ["arch:amd64", "big-disk"], "5.6.1", "1 failing, 1 warning, 38 passing", "1 job waits for it",
                 ("attention", "Its network proxy is down"), "Jobs that need the network are refused before they start.", btn("How to fix it", "", "doctor")),
                ("mini1", "Mac mini, the console&#39;s host", "local", [1, 1, 0, 0], ["arch:arm64", "node"], "5.6.1", "1 warning, 41 passing", "1 job waits for it", ("ok", "Healthy"), "", ""),
                ("mini2", "Mac mini with OpenShell", "local, openshell", [1, 0], ["arch:arm64", "node"], "5.6.0", "39 passing", "1 job waits for it",
                 ("attention", "Runs an older release"), "A job made by 5.6.1 waits until it is upgraded.", btn("Upgrade mini2", "", "rerun"))]
    room = {"build3": "Memory 16 of 24 GiB · CPU 8 of 12 cores", "mini1": "Memory 6 of 16 GiB · CPU 3 of 8 cores", "mini2": "2 always-on automations keep 2 GiB and 1 core, outside the slots"}
    cards = ""
    for n, d, v, seq, labels, ver, doc, waits_, (tone, word), wrong, act in machines:
        dots = "".join(f'<span class="wf-slot wf-slot--{["free", "busy", "held"][x]}"></span>' for x in seq)
        lab = "".join(f'<span class="lbl">{l}</span>' for l in labels)
        cards += f"""<article class="mc">
  <div class="mc__h"><b><a class="link" href="#">{n}</a></b><span class="wf-health tone-{tone}"><span class="dot"></span>{word}</span></div>
  <p class="mc__d">{d} · {v}</p>
  <div class="mc__s"><span class="wf-slots">{dots}</span><span class="muted">{sum(1 for x in seq if x)} of {len(seq)} slots busy</span></div>
  <p class="mc__v">{room[n]}</p>
  <div class="mc__l">{lab}<a class="link" href="#">Labels</a></div>
  <p class="mc__v">pi-dispatch {ver} · doctor: {doc}</p>
  <p class="mc__v">{waits_}</p>
  {f'<p class="mc__w">{wrong}</p>' if wrong else ''}
  {f'<div class="tk__acts">{act}</div>' if act else ''}
</article>"""
    grid = f'<div class="mcs" id="p-wf-machines" data-panel>{cards}</div>'
    pick = lambda label, opts: f'<label class="mc-f"><span>{label}</span><select class="select">' + "".join(f"<option>{o}</option>" for o in opts) + "</select></label>"
    filters = (f'<form class="wf-tools__f mc-fs" id="p-wf-filter" data-panel aria-label="Which machines">' +
               pick("Label", ["Any", "arch:amd64", "arch:arm64", "big-disk", "node"]) + pick("Venue", ["Any", "local", "podman", "openshell"]) +
               pick("State", ["Any", "Healthy", "Needs a fix", "Takes no new job", "Not beating"]) + pick("Version", ["Any", "5.6.0", "5.6.1"]) + btn("Show", "") + '<span class="muted">3 of 3 machines</span></form>')
    waits = [("clock", "Tidy the site folder", "ops", "Dated: starts at 03:00 UTC.", btn("Start now", "", "play") + btn("Cancel", "ghost", "cancel")),
             ("chain", "New checkout tests", "web", "Starts after web#415, which needs you.", btn("Open web#415", "ghost", "chev-r")),
             ("fit", "Rebuild the usage index", "billing", "Needs 6 cores and 12 GiB. build3&#39;s slots are 4 cores and 8 GiB, and no other host fits.", btn("Open build3", "ghost", "chev-r") + btn("Cancel", "ghost", "cancel")),
             ("rerun", "Paginate the audit export", "api", "Queued by pi-dispatch 5.6.1; mini2 runs 5.6.0.", btn("Upgrade mini2", "", "rerun") + btn("Cancel", "ghost", "cancel")),
             ("hourglass", "Retry exports on HTTP 429", "api", "Queued on mini1, chosen for the label node when it was queued. It waits for mini1 even while mini2 is free.", btn("Cancel", "ghost", "cancel")),
             ("attention", "Train the triage set", "api", "No machine can run it: it asks for the label gpu, and no machine has it.", btn("Cancel", "ghost", "cancel")),
             ("hourglass", "Answer @pi in comments", "web", "claude-sonnet-5-5 cools down until 15:40 and gpt-6.2-sol is at its hourly cap until 16:00: it starts on the first that frees.", btn("Clear cooldown", "ghost", "rerun") + btn("Cancel", "ghost", "cancel"))]
    wl = "".join(f'<li class="wl2">{sm(i)}<span><span class="setr__t"><b>{t}</b>{ptag(p)}</span><small>{w}</small></span><span class="tk__acts">{a}</span></li>' for i, t, p, w, a in waits)
    line_ = wcard("In line, and what would start each", f'<ul class="wl2s">{wl}</ul>', sub="7", id_="p-wf-line", end='<a class="link" href="#">Every job</a>')
    from gen_work import state_tile
    t = [state_tile("fix", "Late", "build3 last beat 3m ago; a beat is due within a minute. Its doctor result is 3 days old, so it may no longer describe it.", btn("Pause pi-jobs@build3", "danger", "pause")),
         state_tile("fix", "Takes no new job: its disk is nearly full", "Docker&#39;s disk has 9 GiB left and jobs start again at 15 GiB. Running jobs finish. 2 jobs wait for it. No person paused it.", btn("Open build3", "", "chev-r")),
         state_tile("fix", "Its worker stopped taking jobs", "mini1 still beats, but its queue consumer stopped at 14:02. A beat alone does not prove it takes work.", btn("How to fix it", "", "doctor")),
         state_tile(None, "Its own queue is paused", "By ops. It starts no job queued for it, and still takes shared jobs.", btn("Resume mini2", "", "play")),
         state_tile(None, "Takes shared jobs only", "Its worker was started without its own queue, so no job is sent to it by name or by label.", ""),
         state_tile("fix", "It has no name", "It goes by its hostname, so no job is sent to it by name, and a recovery can land on a machine without its files.", btn("Set its name", "", "edit")),
         state_tile("fix", "Its model relay does not answer", "A job whose model key goes to the relay waits until it does. It never gets the key instead.", btn("Its settings", "")),
         state_tile(None, "Its jobs hold the model key", "The model relay is not set up here. With it, a job gets a token of its own that ends with the job.", btn("Set it up", "")),
         state_tile(None, "Its GitHub jobs hold a person&#39;s own login", "They get the token of the gh login on this machine, for everything that person can reach, and it goes on after the job. A GitHub App&#39;s token is for one repository and ends with the job.", btn("Use a GitHub App", "")),
         state_tile(None, "Row not read", "mini2&#39;s row did not answer at 15:41. It is drawn as last seen, and its slots are not known.", ""),
         state_tile(None, "Read in part", "At least 2 machines beat: 1 row did not answer. The numbers are at least what is drawn.", ""),
         state_tile("fix", "No machine is registered", "Jobs queue but nothing runs them. A worker registers when it starts.", '<a class="link" href="#">Set up</a>'),
         state_tile(None, "The machines could not be read", "Valkey does not answer, so none is drawn and none is counted. The next refresh tries again.", ""),
         state_tile(None, "None matches", "No machine has the label gpu and the venue podman. Clear the filter to see all 3.", btn("Clear", "ghost")),
         state_tile(None, "As a viewer", "The machines, their slots and versions, and why each job waits. No button, address, disk path or name of a check; doctor&#39;s counts, and its checks for operators only.", "")]
    states = wcard("A machine in every state, and this page", f'<div class="stts">{"".join(t)}</div>', id_="p-wf-states", sub="each is drawn in place, where it holds")
    changes = wcard("Changes to the fleet", '<ul class="wf-next">' + "".join(f'<li>{mark(m)}<span><b>{t}</b><small>{x} <a class="link" href="#">{l}</a></small></span></li>' for m, t, x, l in [
        ("fix", "The upgrade to 5.7.0 stands still", "1 of 3 machines done. The queues stay paused.", "Each step"), (None, "mini2 is leaving the fleet", "It finishes its jobs first.", "How far it is"),
        ("ready", "mini4 retired", "Its worker, its queue and its name are gone from the fleet.", "Its page")]) + "</ul>", id_="p-wf-changes")
    inner = (head("Fleet", "The machines pi runs on, and what waits for one", end=btn("Add a machine", "", "plus") + btn("Upgrade", "", "rerun") + btn("Pause everything", "danger", "pause", sm=False)) +
             views(["Machines", "Jobs", "Locks", "Network", "Venues"], "Machines", "Fleet views") + filters + grid + line_ + changes + states)
    return wshell("Fleet", ["System", "Fleet"], inner)


# ---------------------------------------------------------------- WorkSpend


def spend_page():
    top = stats([("Paid today", "$15.04", "of $25.00, on OpenRouter", ""), ("Paid, 7 days", f"${sum(v for _, v, _ in DAYS):.2f}", "of $120.00 a week", ""), ("Merged, 7 days", str(sum(m for _, _, m in DAYS)), "pull requests", "ok"),
                 ("On plans, 7 days", "214 runs", "$188.40 at list price, not paid", "")], id_="p-wsp-top")
    mx = max(d[1] for d in DAYS)
    bars = "".join(f'<li><span class="sb__v">${v:.2f}</span><span class="sb__b sb__b--{i}"></span><small>{d}</small><span class="sb__m">{m} merged</span></li>'
                   for i, (d, v, m) in enumerate(DAYS))
    heights = "".join(f'.sb__b--{i}{{height:{max(4, round(v / mx * 120))}px}}' for i, (_, v, _) in enumerate(DAYS))
    chart = wcard("Paid in the last 7 days, by day", f'<ol class="sb" aria-label="Paid and merged changes by day">{bars}</ol>' +
                  note("Dollars billed: OpenRouter, and the small jobs that run on it. A run on a plan bills nothing and is not in a bar."), id_="p-wsp-days")
    plans = wcard("Plans", f"""{meterrow("Claude Max, 5 hours", "last read 15:20; needs signing in again", 0.38, "38%", "100%")}
  {meterrow("Claude Max, week", "resets Mon 00:00", 0.61, "61%", "100%")}
  <p class="wf-sys__l"><b>ChatGPT Pro</b>: within limit (reported when met). <b>Google AI Ultra</b>: monthly allowance available. Each plan in its own unit, never added to what was paid.</p>""",
                  id_="p-wsp-plans", end='<a class="link" href="#">Models</a>')
    rows = [[ptag("api"), "$18.20", "$40.00", "23", "$1.40", "5 now, 6 next", "$0.61 median, $1.40 p80"], [ptag("web"), "$24.10", "$35.00", "31", "$1.12", "2 now, 4 next", "$0.52 median, $0.98 p80"],
            [ptag("billing"), "$21.40", "$25.00", "9", "$2.05", "2 now, 2 next", "$1.90 median, $3.10 p80, partial"], [ptag("docs"), "$2.19", "$5.00", "6", "$0.48", "1 now, 1 next", "not known: 3 items"],
            [ptag("ops"), "$0.75", "$5.00", "not known", "not known", "no roadmap", "not known"]]
    proj = wcard("By project", wt([("Project", 0), ("Paid, 7 days", 1), ("Allocated a week", 1), ("Merged, 30 days", 1), ("Paid for each", 1), ("On the roadmap", 0), ("Its cost, measured", 0)], rows),
                 sub="what the budget split saw", id_="p-wsp-projects", end='<a class="link" href="#">Budget split</a>')
    dash = wcard("For your dashboards", f'<p class="wf-say">Spend, Zero touch and Outcomes as JSON, read with a signed-in session; no route takes a bearer token. The metrics file for Prometheus is written on mini1 every minute while this is on (#1312).</p><div class="tk__acts"><span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="Write the metrics file"></span>{btn("Copy the address", "", "plug")}<a class="link" href="#">What it holds</a></div>',
                 id_="p-wsp-export")
    inner = (head("Spend", "What was paid, what the plans carried, and what it delivered") + subtabs(SYSTEM_TABS["Spend"], "Spend", "Spend views") + top +
             f'<div class="wf-cols"><div class="wf-stack">{chart}</div><div class="wf-stack">{plans}{dash}</div></div>' + proj)
    return wshell("Spend", ["System", "Spend"], inner), heights


# ---------------------------------------------------------------- WorkSettings
def settings_page():
    nav = ["General", "Notifications", "Integrations", "Connections", "Secrets", "Access", "What jobs hold", "Updates", "Audit log", "Backup"]
    sn = "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if i == 0 else ""}>{n}</a>' for i, n in enumerate(nav))

    def sw(on=True):
        return f'<span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}"></span>'

    def row(t, d, ctl):
        return f'<li class="setr"><span><b>{t}</b><small>{d}</small></span>{ctl}</li>'
    general = wcard("General", '<ul class="setl">' +
                    row("Times", "&#34;8m ago&#34; for the last 7 days, the date before that; the exact time on hover.", '<div class="seg" role="group" aria-label="Times"><button aria-pressed="true">Relative</button><button aria-pressed="false">Exact</button></div>') +
                    row("Live transcripts", "Show what pi writes while it works. Keeps about 2 MB a run in Valkey.", sw()) +
                    row("Look for updates daily", "mini1 looks, and says what a new release changes.", sw()) + "</ul>", id_="p-wse-general")
    notif = wcard("Notifications", '<p class="wf-say">pi-dispatch ships no transport. Each host runs a script you choose, for example the ntfy or Pushover recipe, when a job fails or needs a person. Finished work never sends.</p>' +
                  wt([("Host", False), ("On a failure", False), ("When it needs a person", False), ("Last result", False)], [
                      ["build3", code("/opt/pi/notify.sh"), code("/opt/pi/notify.sh"), "question, exit 0, 14:02"],
                      ["mini1", code("/opt/pi/notify.sh"), code("/opt/pi/notify.sh"), "approval, exit 0, 13:40"],
                      ["mini2", "not set", "not set", "none"]]) +
                  '<p class="wf-sys__l">On a failure, PI_ON_FAILURE gets the job, outcome, reason and host; when a person is needed (#1326), PI_ON_NEEDS_PERSON gets the job, event, cue, host and priority. Never question text. 10 seconds, then it is stopped. The last 20 results per host open under each row.</p>', id_="p-wse-notify", end=btn("Change", "", "edit"))
    ints = [("Sentry", "connected", "reads errors and releases; writes nothing", True), ("Linear", "", "reads and writes issues, as two names", False),
            ("Grafana", "", "reads dashboards, alert rules and queries", False), ("HubSpot", "", "signs in with OAuth; the host holds the grant, a job gets a short token", False)]
    it = "".join(f'<li class="setr"><span><span class="setr__t"><b>{n}</b>{f"<span class=" + chr(34) + "badge tone-ok" + chr(34) + ">" + s + "</span>" if s else ""}</span><small>{d}</small></span>{btn("Manage" if on else "Add", "" if on else "primary")}</li>' for n, s, d, on in ints)
    integ = wcard("Integrations", f'<p class="wf-say">Known outside tools, added in one Confirm: the tool, the address it may reach, and its read and write keys as two names.</p><ul class="setl">{it}</ul>', id_="p-wse-integrations")
    conn = wcard("Connections", '<ul class="setl">' +
                 row("GitHub", "The App acme-pi, created here in your browser. 3 repositories.", btn("Manage", "")) +
                 row("GitLab", "acme on gitlab.com, through a token. 1 repository.", btn("Manage", "")) +
                 row("Forgejo, Azure DevOps", "Not connected. Each works as GitHub does.", btn("Connect", "")) +
                 row("Folders", "2 on mini1, with no forge. Their tasks are kept here.", btn("Manage", "")) +
                 row("Models", "Anthropic and OpenAI keys, checked 14:02.", btn("Manage", "")) +
                 row("Webhooks", "412 of 412 delivered today, from GitHub and GitLab.", btn("Deliveries", "")) +
                 row("Reach per machine", "Hosts jobs may reach, by machine; private endpoints by name.", btn("Manage", "")) +
                 row("MCP servers and pi packages", "2 MCP servers, 3 staged packages, each pinned.", btn("Manage", "")) + "</ul>", id_="p-wse-connections")
    steps_list = lambda lines: '<ul class="wf-next">' + "".join(f"<li>{mark()}<span>{line}</span></li>" for line in lines) + "</ul>"
    backup = wcard("Backup", f'<p class="wf-say">Back up now runs the checked backup on mini1, and stops its services while it copies. The last one completed yesterday 02:01; the services were stopped for 38 seconds.</p><p class="wf-sys__l">Restore first runs the check: it says which one-shots fire again, which spend windows under-count and which held jobs come back, and refuses a backup that a newer release wrote or whose checksums do not match.</p><div class="tk__acts">{btn("Back up now", "", "box")}{btn("Restore", "ghost", "rerun")}</div>' +
                   fold("Before Back up now is confirmed", steps_list(["mini1 runs the deployment's Valkey, so this is the full set. build3 and mini2 each back up their own files.",
                        "It stops the worker, the receiver and the console on mini1, and starts them again. This page comes back with them.",
                        "2 jobs run there now: wait for them, or interrupt them. You choose before the preview.",
                        "Sessions and checkpoints are left out, unless you tick them.",
                        "Secret, to keep encrypted and never in a repository: the .env, the subscription sign-ins, the forge keys and the console's sign-in tokens."]), sub="its preview") +
                   fold("Before Restore is confirmed", steps_list(["The backup of yesterday 02:00, 412 entries, with the Valkey volume: the queue and the spend counters return to that time.",
                        "One-shots that fire again, spent now and not in the backup: 1. Held jobs that come back: 2. The week's spend under-counts by at least $11.20 until it ends.",
                        "Run records newer than the backup stay. Tokens revoked since stay revoked.",
                        "A backup that a newer pi-dispatch wrote is refused: upgrade mini1 first. Nothing is changed."]), sub="its preview") +
                   fold("Or in a terminal", '<p class="wf-sys__l"><code class="wf-mono">pi-dispatch backup &lt;folder&gt;</code> and <code class="wf-mono">pi-dispatch restore &lt;folder&gt; --check</code></p>', sub=""), id_="p-wse-backup")
    inner = (head("Settings", "Everything is set here. No page sends you to a file, a variable or a command.") +
             f'<div class="st"><nav class="st__nav" aria-label="Settings">{sn}</nav><div class="wf-stack">{general}{notif}{integ}{conn}{backup}</div></div>')
    return wshell("Settings", ["System", "Settings"], inner)


# ---------------------------------------------------------------- WorkIssues
ISSUES = [
    (1232, "Requests that say what they block and recommend, a council first", "WorkHomeCalm, WorkTasksCalm, WorkTaskCalm"),
    (1239, "Show the whole request to the person who decides", "WorkNeedsYou, WorkTaskCalm, WorkTasksCalm"),
    (1240, "A project council: advise and shadow", "WorkCouncilCalm, WorkTaskCalm (Council), WorkTasksCalm (With the council, Settled)"),
    (1241, "Council decide mode after a proven shadow", "WorkProjectCouncilCalm (It may decide), WorkCouncilCalm (Settled)"),
    (1242, "Council settings per project, with decision notes", "WorkProjectCouncilCalm, WorkAssistant (its mandate), WorkAutomationEdit (When it asks)"),
    (1263, "A starter's desk reads issue text, read only", "WorkResident (Messages: What its worker read for it)"),
    (1264, "OAuth-only MCP servers through a broker on the host", "WorkSettings (Integrations: HubSpot)"),
    (1265, "Create the GitHub App from the browser", "WorkFirstRun, WorkSettings (Connections)"),
    (1266, "Talk to a resident from the console", "WorkResident (Messages), WorkAutomations (Message it)"),
    (1267, "The four setup cards' own pages", "WorkFirstRun: setup becomes three steps on Home"),
    (1268, "Workflow dispatchers' child jobs and proposals", "WorkWatchLearn (What it may start, What it started, pi suggests, Wakes only for), WorkAutomationEdit (its list), WorkHomeCalm (pi suggests)"),
    (1271, "Runs: a Kept pages tab", "WorkKeptPages"),
    (1274, "Roadmap item reads: measure each forge", "WorkRoadmapItem (Its parent and parts: what each forge gives)"),
    (1293, "Manage everything in the browser", "WorkSettings, WorkSecurity (switches, not variables), WorkFleet (Upgrade)"),
    (1301, "Roadmap: a GitLab task's parent", "WorkRoadmapItem (Its parent and parts)"),
    (1308, "Run outcomes: pull request, checks, merge, after", "WorkOutcomes, WorkRun (Outcome), WorkRuns, WorkSpend, WorkProject"),
    (1309, "Work items: a board of work in flight, follow-ups", "WorkTasksCalm, WorkHomeCalm, WorkTaskCalm, WorkShell (lanes), WorkAutomation and WorkAutomationEdit (Follow-ups)"),
    (1310, "Delivery chain: a goal into issues, a review, the chain", "WorkGoalTasksCalm, WorkRoadmapCalm (from a plan), WorkRun and WorkTasksCalm (what a second agent found), WorkAutomation and WorkAutomationEdit (The chain)"),
    (1311, "Credentials: a model relay, tokens that end with the job", "WorkCredentials, WorkRun (What the agent could read), WorkAutomation"),
    (1312, "Metrics for outside dashboards", "WorkSpend (For your dashboards)"),
    (1313, "Models compared by delivered work, with advice", "WorkModels"),
    (1314, "Zero touch: a drafted fix, tried on kept runs", "WorkZeroTouch, WorkRuns (Questions runs keep asking)"),
    (1315, "Merge grants: risk classes from the changed paths", "WorkMerging; WorkAutomation (the Merging tab) keeps its place"),
    (1316, "Watch: health targets per project", "WorkProject (Health), WorkProjectSettingsCalm (Health targets), WorkProjects"),
    (1317, "Project knowledge: answers with sources, notes to adopt", "WorkKnowledge, WorkProject (What api knows)"),
    (1318, "Portfolio manager: delivered work and item cost", "WorkSpend (By project)"),
    (1319, "A change that spans repositories, as one piece of work", "WorkTasksCalm (2 parts), WorkProjects"),
    (1320, "Agents other than pi: a guarantee table", "WorkAutomation (What its jobs hold) keeps its place"),
    (1321, "Fleet: route by venue and host labels", "WorkFleet (labels); WorkAutomationEdit (Machine labels) keeps its place"),
    (1322, "Backup and restore as checked commands", "WorkSettings (Backup now and Restore, the command folded)"),
    (1323, "Integrations in one Confirm", "WorkIntegrations, WorkSettings (Integrations)"),
    (1324, "Starters: upgrade and roll back", "WorkAutomations (Applied here, the upgrade&#39;s preview, Roll back, From a folder or GitHub)"),
    (1325, "Show less until it is needed", "WorkShell (marks, the ? popover, rules) and every card; WorkAutomation (What applies to its jobs), WorkEventCheck (What it would meet now), WorkAutomations (Never takes effect); one layout, so no Simple or Full"),
    (1326, "Notifications to a phone", "WorkSettings (Notifications)"),
    (1327, "Delivered work, the loop", "WorkWeek (What it learned), WorkSpend, WorkProject"),
    (1328, "Project views: board, table, timeline, matrix", "WorkViews, WorkProject (Views, its tabs)"),
    (1329, "A custom view an agent draws, sealed", "WorkViews (its frame, adopting one), WorkProject (the view it opens with), WorkProjectSettingsCalm (Custom views)"),
    (1336, "Start now for a dated or held job", "WorkTasksCalm (Tidy the site folder), WorkFleet"),
    (1337, "Clear a model's cooldown", "WorkModels (Cooling down)"),
    (1338, "size-never-fits: the size and the limit", "WorkFleet (In line)"),
    (1339, "newer-release: what is newer", "WorkFleet (mini2)"),
    (1352, "Work first", "Every card"),
    (1355, "Steps a skill declares in its SKILL.md", "WorkSkills, WorkAutomation (Inside Build), WorkTaskCalm, WorkRun, WorkFlowsMap (possible calls), WorkProject"),
    (1356, "Build 1: the one shell and Home", "WorkShell, WorkConfirmCalm, WorkLive, WorkNeedsYou, WorkHomeCalm, WorkRunTimeline, WorkMap"),
    (1357, "Build 2: Tasks, the task page and the council", "WorkTasksCalm, WorkTaskCalm, WorkCouncilCalm"),
    (1358, "Build 3: New task, on any forge or none", "WorkNewTaskCalm"),
    (1359, "Build 4: Automations", "WorkAutomations, WorkEventCheck, WorkAutomation, WorkAutomationHistory, WorkAutomationEdit, WorkResident, WorkResidentEdit, WorkWatchLearn, WorkFlowsMap"),
    (1360, "Build 5: System &gt; Runs, a live attempt, kept pages and sandboxes", "WorkSystem, WorkRuns, WorkRun, WorkRunLive, WorkRunActions, WorkKeptPages, WorkKeptPage, WorkSandboxes"),
    (1361, "Build 6: System &gt; Fleet and Spend", "WorkFleet, WorkJobs, WorkVenues, WorkHost, WorkHostSettings, WorkHostAdd, WorkHostRetire, WorkUpgrade, WorkSpend, WorkSpendViews, WorkModels, WorkModelsEdit"),
    (1362, "Build 7: Settings, sign-in and error pages", "WorkSettings, WorkSettingsEdit, WorkConnectionsEdit, WorkSecurity, WorkSignIn"),
    (1363, "Build 8: Projects, roadmaps and lists", "WorkProjects, WorkProject, WorkProjectSettingsCalm, WorkRoadmapCalm, WorkRoadmapItem, WorkRoadmapRun, WorkTimeline, WorkLists"),
    (1364, "Build 9: the Assistant", "WorkAssistant, WorkAssistantPage, WorkAssistantChanges"),
    (1365, "Build 10: the first run", "WorkFirstRun, WorkSetup"),
    (1366, "Build 11: remove the old layout", "the old cards, their tools, tests and code"),
    (1394, "Named locks: deploy jobs on one test stack never overlap", "WorkLocks, WorkJobs (Held and delayed), WorkRunLive (Waiting for a lock), WorkAutomationEdit (One at a time with)"),
    (1405, "Requests show images the attempt kept, inside their details", "WorkNeedsYou (More from pi), WorkTaskCalm (Details)"),
    (1416, "Network: see what the egress proxy refused, and allow or block a host per scope", "WorkNetwork, WorkAutomationEdit (May reach), WorkProjectSettingsCalm (Network), WorkConnectionsEdit"),
    (1382, "The audit log shows what always-on automations did, from every machine", "WorkAuditLog"),
    (1422, "Disk: keep free space by itself, and stop before it is full", "WorkDisk"),
    (1456, "No limit: an automation&#39;s own turn limit and dollar cap lifted, a mixed pool included", "WorkAutomationEdit (Limits, and No limit in the Confirm), WorkConfirmCalm (No limit), WorkNewTaskCalm, WorkRun (With No limit), WorkSettingsEdit (maxTurns)"),
    (1457, "Costs in a mixed model pool: paid and plan use apart, the pool before its draw", "WorkModels, WorkModelsEdit, WorkSpend, WorkSpendViews, WorkConfirmCalm, WorkRunActions, WorkHomeCalm, WorkTasksCalm, WorkTaskCalm, WorkRun"),
    (1462, "Needs you on automation pages: the same items, filtered, one home each", "WorkAutomation (Needs you), WorkAutomations, WorkResident, WorkWatchLearn, WorkNeedsYou (Where it shows)"),
    (1470, "To do: what only a person can do outside pi-dispatch, such as buying a part", "WorkNeedsYou (To do), WorkHomeCalm, WorkTasksCalm, WorkTaskCalm (its states), WorkResident"),
    (1476, "Home: the run timeline back on the page, what ran and what is next, per project", "WorkHomeCalm (What ran, and what is next), WorkRunTimeline"),
    (1542, "A job in line whose automation is gone or changed is refused", "WorkChain (Its automation went while it waited)"),
    (1566, "A run asks everything it needs in one set of questions", "WorkQuestions (the set, Submit)"),
    (1567, "A question pauses the sandbox for up to 24 hours, never long with a lock", "WorkQuestions (The line under a question)"),
    (1568, "A task gets a finish line, settled answers and three rounds", "WorkChain, WorkQuestions (How should this task end, Done means)"),
    (1569, "Follow-ups for an automation that holds a secret", "WorkChain (An automation that holds a secret)"),
    (1571, "Approve a change to a protected file, and pi-dispatch adds it to the branch", "WorkApproveChange"),
    (1572, "The week: finished tasks by what they were for, and what each product task cost", "WorkWeek (The week), WorkProject (Delivered), WorkProjectSettingsCalm (What each task was for)"),
    (1573, "Needs you in three kinds, and the decisions a goal waits for first", "WorkHomeCalm (What a goal waits for, Needs you), WorkTasksCalm, WorkNeedsYou (What a person does with it), WorkRoadmapCalm (Decisions), WorkProject (Goal)"),
    (1580, "One fault, one request: hold the jobs that would hit it, and start those tasks again after the fix", "WorkFault"),
    (1581, "After a merge: prove that main still works, hold merges while it fails, and fix that first", "WorkAfterMerge"),
    (1605, "Several logins of one subscription provider, chosen per project or automation", "WorkLogins"),
    (1606, "Use the API credit a plan includes when the plan is full, and never more", "WorkPlanCredit"),
    (1668, "Progress: what works in a project week by week, how it looked, and what it took", "WorkProgress, WorkProject, WorkProjects, WorkHomeCalm"),
    (1674, "Goals: a goal can have subgoals, and a subgoal can help several goals", "WorkGoals, WorkGoalPage, WorkRoadmapCalm"),
    (1723, "Goals: say when a goal is completed and when it is proven, for subgoals and on the roadmap too", "WorkGoals, WorkGoalPage, WorkGoalDone, WorkRoadmapCalm"),
    (1724, "Calmer pages 17: the steps between the pages, on five routes from start to end", "WorkTaskCalm, WorkSystemCalm, WorkGoalPage, WorkGoalTasksCalm, WorkAutomationCalm, WorkSpendCalm"),
    (1762, "Setting up is a subscription and then a talk, and a new machine is one line to paste", "WorkSetupCalm, WorkFirstRunCalm, WorkHostAddCalm"),
    (1756, "See when a sign-in ends, and sign in again before it does, with a button", "WorkSignInAgain, WorkLoginsCalm, WorkSystemCalm"),
    (1751, "A full limit stops only its own models, and the credit that comes with the plan is used first", "WorkPlanUse, WorkLoginsCalm, WorkPlanCredit, WorkAutomationEditCalm, WorkTaskCalm"),
    (1746, "Calmer pages 21: how full each plan is, for Claude, ChatGPT and Google, and only what is known", "WorkPlanUse, WorkLoginsCalm, WorkConnectionsCalm, WorkPools, WorkModelsEditCalm, WorkSpendCalm"),
    (1745, "Calmer pages 20: don't agree with a To do, and let pi read the site that was closed to it", "WorkTodoCalm, WorkTodo, WorkTaskCalm, WorkTasksCalm, WorkResidentCalm"),
    (1743, "Calmer pages 19: a To do you can do from where it stands, with the command, the page and the place in each step", "WorkTodo, WorkTodoCalm, WorkTaskCalm, WorkTasksCalm, WorkResidentCalm, WorkHostCalm"),
    (1734, "Calmer pages 18: when it goes less well, from setting up to someone who looks along", "WorkSetupCalm, WorkFirstRunCalm, WorkHostCalm, WorkSystemCalm, WorkTaskCalm, WorkLoginsCalm, WorkApproveChangeCalm, WorkAccessCalm, WorkViewerCalm"),
    (1675, "Calmer pages: one question a page, one line a thing, and the rest one click away", "WorkHomeCalm, WorkProjectsCalm, WorkProjectCalm, WorkRoadmapCalm, WorkTasksCalm, WorkTaskCalm, WorkAutomationsCalm, WorkAutomationCalm, WorkAutomationEditCalm, WorkRunCalm, WorkProjectSettingsCalm, WorkProjectCouncilCalm, WorkModelsCalm, WorkPoolMix, WorkHostCalm, WorkOutcomesCalm, WorkNewTaskCalm, WorkGoalTasksCalm, WorkResidentCalm, WorkResidentMessagesCalm, WorkResidentHistoryCalm, WorkSystemCalm, WorkSettingsCalm, WorkFleetCalm, WorkRunsCalm, WorkRunLiveCalm, WorkAutomationHistoryCalm, WorkKnowledgeCalm, WorkZeroTouchCalm, WorkNetworkCalm, WorkWatchCalm, WorkJobsCalm, WorkLocksCalm, WorkVenuesCalm, WorkSandboxesCalm, WorkConnectionsCalm, WorkAssistantCalm, WorkHostAddCalm, WorkUpgradeCalm, WorkHostSettingsCalm, WorkSpendCalm, WorkSpendBreakdownCalm, WorkSpendSplitCalm, WorkEventCheckCalm, WorkFlowsMapCalm, WorkResidentEditCalm, WorkCouncilCalm, WorkHostRetireCalm, WorkLoginsCalm, WorkMcpSignInCalm, WorkProgressCalm, WorkModelsEditCalm, WorkCredentialsCalm, WorkMergingCalm, WorkQuestionsCalm, WorkFaultCalm, WorkApproveChangeCalm, WorkAfterMergeCalm, WorkAutomationNewCalm, WorkSkillsCalm, WorkTimelineCalm, WorkListsCalm, WorkRoadmapItemCalm, WorkRoadmapRunCalm, WorkViewsCalm, WorkSpendCapacityCalm, WorkSetupCalm, WorkFirstRunCalm, WorkRunTimelineCalm, WorkDiskCalm, WorkKeptPagesCalm, WorkKeptPageCalm, WorkSecretsCalm, WorkAccessCalm, WorkUpdatesCalm, WorkAuditLogCalm, WorkDefaultsCalm, WorkConfirmCalm, WorkGoals, WorkGoalPage"),
    (1683, "Shared model pools: give a pool a name, use it in many automations, and change it once", "WorkPools, WorkPool, WorkPoolPick"),
    (1693, "Quiet hours for one automation or a project, and pause until a time", "WorkQuietHours, WorkAutomationEditCalm, WorkAutomationCalm, WorkAutomationsCalm, WorkNewTaskCalm"),
    (1697, "New task: add pictures", "WorkNewTaskCalm (Pictures)"),
    (1698, "New task: show a task that looks the same, before you make another", "WorkNewTaskCalm (Looks like one you have), WorkGoalTasksCalm"),
    (1699, "A task says when it will be done, and once it is, when that was and what proved it", "WorkTaskCalm (When is it done?), WorkTasksCalm, WorkRunLiveCalm, WorkSettingsCalm (When it tells you)"),
]
NO_PAGE = [
    (1250, "Merge grants on GitLab: a live lab", "a forge lab; the Merging card is the same on every forge"),
    (1253, "Merge grants on Azure DevOps: a live lab", "the same"),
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
    inner = head("Every open issue, and where it shows", f"Read on 9 Dec: {len(ISSUES) + len(NO_PAGE)} open issues. Each Work first card draws what these issues add to its page.") + on + off
    return wshell("Home", ["Start here", "Every open issue"], inner)


CSS2 = """
.cr__s { display: inline-flex; gap: 5px; align-items: center; margin-left: 6px; color: var(--ink-muted); font-size: 12px; }
.wf-cols--even { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
#p-wm2-roles .wf-props { grid-template-columns: minmax(0, 1fr); }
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
.cr { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.cr li { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 12px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); }
.cr__n { display: grid; font-size: 13.5px; }
.cr__n small { color: var(--ink-muted); font-size: 12px; }
.cr__p { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.cr__p span { padding: 4px 10px; border-radius: var(--radius-pill); background: var(--surface); font-size: 12.5px; }
.cr__a { color: var(--ink-faint); font-style: normal; }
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
@media (max-width: 1180px) {
  .wf-cols--even, .pcs { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .cr li { grid-template-columns: minmax(0, 1fr); }
  .st { grid-template-columns: minmax(0, 1fr); }
  .st__nav { display: flex; overflow-x: auto; }
}
"""

P2 = "**Proposed (#1352).** Not built. It draws this page in the Work first shell, with what the open issues named below add to it."

README2 = {
"WorkProjects": f"""Projects: each project as a card, how it is going, and what spans projects.

**Built by #1363, part of #1352.** A change in two repositories is a line under Across projects with how many of its parts are ready (#1319).

**How a person uses it.**
- **Each project's card**: the mark of what waits for a person there; its repositories; its goal, day and slack; its tasks by lane as one bar, with what waits for a person and the jobs in line that are no task on its board counted under it; what it merged in 30 days and what each merged change cost (#1308); what its runs on every machine paid in the split's window against its share (#1318), and what is held apart; its health targets (#1316), its council's mode (#1242), and how its roadmap is kept with how many of its items are blocked. Its name opens the project.
- **What works in each** (#1668): a mark for each part by its state, how many of them work, and what moved last. One that broke comes first. A project without parts offers to name them.
- **What its council looks at first** is counted apart from what waits for a person, on the card and across projects, as on the project's own page.
- **Across projects**: how many requests wait for a person, the number the sidebar and Needs you say (questions, approvals, To dos, roadmaps, failed jobs and what else is to fix), what it is made of, how many of them each project has and how many roadmap items they hold up; each goal with a day and its slack; and what belongs to no project, with why.
- **The cards and this number**: what the cards say and what belongs to no project add up to it. A card counts its tasks, so a task with two requests is one there, which is then said.
- **New project**: its id, a name and its members, with a preview under the form before anything is written. The button above opens the form.
- **Views**: Cards, Timeline (the Gantt), Lists.
- **A viewer** reads the same cards without a goal's name and without the form.
- **Not known** is said where it is: one read that failed leaves its own line without a number, and the other lines stand. An amount that may be short says *at least*, and one of which nothing was counted is not known, never $0.00. No project yet is one sentence with the form beside it.

**Panels.** `p-wps-grid`, `p-wps-across`, `p-wps-new`.

**The server provides.** Projects and their members; #1309's lane counts; #1308's merged counts and cost per merged change; the week's allocation (#1318); health targets (#1316); the council's mode (#1242); each roadmap in force.

**Why it works this way.** A person picks a project by how it is going, not by its settings.

{FIX}
""",
"WorkProject": f"""One project's Overview: the goal and its path, the board in short, what was delivered, what waits for you, health, what the project knows, its council, its views, its runs and its settings in short.

**Built by #1363, part of #1352.** What last week was for is one sentence (#1572), and opens the week on Runs > Outcomes. A view an agent drew came with #1329 (WorkViews). The Knowledge tab and New view's form come with their own pages (WorkKnowledge, WorkViews).

**How a person uses it.**
- **Tabs**: Overview, Progress (WorkProgress), Board, Roadmap, Timeline, each view the project adopted (Exports migration), Runs, Skills (WorkSkills), Settings. A view's tab draws that one view.
- **Goal**: its day, how much slack is left and what is on its path, how many decisions it waits for (#1573), and what stands in Now and Next. Its name leads to the goal's own page (WorkGoalPage), where it changes.
- **What works** (#1668): one line for each part of the project over the last 10 weeks, each with its state now, the newest picture and one sentence. Progress opens all of it (WorkProgress). Without parts it is one line that offers to name them.
- **Board** (#1309): the five lanes and Done with how many tasks of api stand in each, the first ones by name; a name opens the task, a lane's name and Open the board open Tasks on api. A viewer reads references, no titles. A project that opens with another view has that view drawn here.
- **How work runs in api**: each automation of the project with its own chain, and how many steps its skill declares in its SKILL.md in acme/api (#1355), or that it declares none. One that names no repository stands on every project it may start work in, and a line says so.
- **Delivered, last 30 days** (#1308): merged, first pass, time to merge, cost per merged change, reverted, and what of it is not known.
- **Views** (#1328): the board and each view the project adopted, who made it, and Open with it. A proposed view is looked at before it is adopted or dismissed.
- **Recent runs**: the last ones, a council's and a roadmap's update among them, one that failed or was refused with its badge and why; the Runs tab has all of them with the page's own filters.
- **What waits for you**: each question, approval, look and failed check of this project, the most urgent first, with its task; one its council looks at first is counted apart.
- **Health** (#1316): each target, its last value against its bound, since when it is off or why it is not known, and the issue kept for it; what a repair would have started, which nothing starts.
- **What api knows** (#1317): how many standing answers, how many are held back until a person looks at them again, and the notes pi proposes with their sources: Adopt, Edit, then adopt, or Dismiss.
- **Council** (#1242): its mode, toward its bar, what it may decide, decision notes.
- **Spend** and **Settings in short**: what it paid against its share, what is held apart, its floor and weight; its members, what its runs load, its secrets, limits and automations.
- **A viewer** reads references, lanes, counts and closed words: no title, no goal's name, no note, no form.
- Each part says for itself when it could not be read. A part with nothing in it is one line and the one button that starts it.

**Panels.** `p-wp-goal`, `p-wp-progress`, `p-wp-board`, `p-wp-chains`, `p-wp-delivered`, `p-wp-views`, `p-wp-you`, `p-wp-health`, `p-wp-knowledge`, `p-wp-council`, `p-wp-runs`, `p-wp-spend`, `p-wp-settings`. A view's own tab is the project's Views page (WorkViews).

**The server provides.** The roadmap's goal and path (#1254), work records (#1309), outcomes (#1308), health targets (#1316), standing answers and proposals (#1317), the council (#1242), project views (#1328), the skills of its places (#1355), the budget's split (#1318).

**Why it works this way.** A project's page answers "is it on track, and what does it need from me", then where its details are.

{FIX}
""",
"WorkRuns": f"""System > Runs: every attempt with one status mark, what was delivered, and the questions runs keep asking.

**Built by #1360, part of #1352.** Delivered and the Outcomes tab by #1308. A group whose fix pi drafted says so and leads to it on Zero touch (#1314).

**How a person uses it.**
- **Tabs**: Runs, Outcomes (#1308), Zero touch, Kept pages (WorkKeptPages), Sandboxes for an operator.
- **Find a run**: the filter row of WorkShell on the page's ground. A search by repository, target or job id; the projects with the runs of theirs that ended in the last 24 hours; the outcome; and under More filters the forge, reason, flow, trigger, host, venue, model and repository, each a list of what those runs hold. What is applied stands under it as chips, each to take off, with Clear filters. The address keeps it all.
- **The last 24 hours**: how many runs ended each way, each a link to them, and what they settled. A count that is not whole says *at least*.
- **Every attempt**: one status mark (#1325), the run, its task with how it ended and why, what started it and its model, the machine and its venue, how long, what was paid or the plan it ran on with its tokens and cap, and when. A row for each day. A reason this release does not know is shown as itself, *no explanation yet*. All, Awaiting input, Failed, Only problems (everything that did not complete). Newest and Older go by time.
- **The foot** says where the list was read from and what may be missing.
- **Delivered, last 7 days** (#1308): merged, with those closed and open beside it, first pass, what one merged cost and reverted, off the same reader as Outcomes, which it opens. Not read, not followed yet and switched off each say so, with no number. A run that ended well and changed nothing reads *Completed, no change* in every list.
- **Questions runs keep asking**: the groups of Zero touch with the most questions this week, for operators. Each question of a set (#1566) counts on its own.

**Panels.** `p-wrs-find`, `p-wrs-list`, `p-wrs-delivered`, `p-wrs-asks`.

**The server provides.** The run history of this host and the fleet's mirror, the last 24 hours by outcome and project, each run's place in Needs you, Zero touch's question groups, the outcome records (#1308), and where a drafted fix stands (#1314).

**Why it works this way.** Runs is the log for when you want it. Each task's own story is where its attempts usually get read.

{FIX}
""",
"WorkRun": f"""One attempt on a task: its outcome, what pi did, what the agent could read, and the machinery folded.

**Built by #1360, part of #1352**, at a run's one address (`/run?id=`, and `/run/<repository>/<number>` for the newest), for an attempt that has ended. One still at work, one that waits for a person and one refused before it started are WorkRunLive's, at the same address. The console lights Runs in the sidebar where the card lights Tasks. Between Outcome and This work it keeps the question, the workspace and the merge gate where a run has them, and Actions after the kept files; Run again leads there. The bar's line stands at 70% of the job's cap, where the agent is warned. The change, the first pass and what followed the merge by #1308. What it was handed, and what the model relay counted, by #1311.

**How a person uses it.**
- **Outcome** (#1308): the change with its head commit, the pull request, checks at the head with a word where the run changed CI or review files, review, delivery, first pass and what followed the merge, each with "not read yet" or "could not be read" where that is the truth. A run that ended well and changed nothing is *Completed, no change*. Merge is a person's.
- **The review** (`p-wr-review`, #1310), on an automation that has one: a second agent read the change once its checks had passed, once for each head, so a red build costs no review. Its verdict and the head it was given for; when; its run and its cost against its own cap; and what it found, 10 at most, a key and one line each, which can stand under an approval too. Nothing of it is posted on the forge, and an approval merges nothing. Where the automation holds a merge grant, the grant's review and this one are the same review, once a head: here the skill `review`, at most $0.30, on the Merging tab as WorkMerging draws it.
- **The review in its other states** (`p-wr-review-states`): rejected, where the findings go back to the job as a follow-up with the cause review, counting toward the same 3 rounds; the same keys twice, where the task asks how it should end; a job image from before findings, whose verdict stands alone and sends nothing back; waiting for its checks, or for two looks at the same head where a repository has none; not reviewed, which is no rejection; follow-ups off; a viewer, who reads the word and how many; no review, with the way to add one.
- **This work** (#1309): the task's pull request (open, a draft, merged or closed, and whether it is the job's own), its head's checks, its review (approved, changes requested, none, or not known), whether it merges cleanly (clean, a conflict, or not known yet), what every run on the task cost, and each run with why it started and how it ended. A run's cause reads: the first run, an answer, an approval's deadline, a comment, a follow-up, a review (#1310 takes it past the merge grant; today it reads a merge review), the roadmap's drive, the project's council. Under it, when the task was last looked at, or what stands instead, each saying what brings it back: not looked at yet, its forge refused the last look, not followed (as many tasks are followed as the bounds allow), or no longer followed (nothing moved on it for 7 days). Review and merging read not known on this forge yet where a forge's reads were not measured. A work record the console could not read, or one a newer release wrote, says so and marks the page. A viewer sees it as an operator does; the checks' names are never shown. When the attempt's own pull request is the task's, Outcome says the same of it; This work is the task's across every run and pull request.
- **What pi did**: the steps the skill declares at the commit this run pinned (#1355), each with the skill it calls, which everyone reads, and with pi's own note, which only operators read, and the transcript folded. A skill that declares no steps shows the phases pi names instead, to operators only, and the calls guessed from its text, marked possible.
- **Failed tool calls and the terminal's chat** (#1201, #647), folded under the steps: the last failed calls with what each asked and its error, kept after the transcript is gone; and `pi-dispatch chat <job id>`, or why this run has no session to go on with.
- **What the agent could read** (#1311), for operators: the model key's source, and for each provider whether the job held the key or a token for the model relay, with the relay's count beside pi's own; the variables of a secret bundle by name, each its value or a placeholder, and a name the automation's own secret shadowed; the automation's own secrets and what the machine gives every job, by name; the MCP servers its record holds, and which it held an access token for; whose forge token it was and how that ended. A record of an earlier release says what it does not hold. **Its sandbox** is folded there: the venue, an OpenShell policy's mode, providers, placeholders and rule hosts, private endpoints, and why a bundle, the live transcript or steering was skipped.
- **Kept files** (`p-artifacts`, #920): an image small and opened whole, text opened in the console with the note that it was cleaned of the job's secrets, anything else a download; what was not kept and why; until when; on another machine, that machine and why it cannot be asked now. A viewer opens them too, but for a request's own.
- **The side**: the task, the attempt, what started it (the person who made the task, a drive, a follow-up and for what, an answer, a recovery, a schedule, pi-dispatch itself, and beside it the automation whose settings it ran with), time, turns taken of its limit, cost, and follow-ups (#1309). Under them, folded: **Tokens and dollars** (calls, tokens and cache for each model with the credential's source, the token split, the job cap's bar, a floor written with ≥ and what it settled on), **Limits it ran under** (turns, dollars and time, what each stood on, the last step and activity, and whether its warning at 70% went out), **Memory and size** (the peak against the size given, pressure, swap and what the machine offered), **Related runs** (parent, children, depth, refused children, replicas, recoveries and forks), **Under the hood** and **What it loaded** (what loaded, what was left out and what went wrong, with versions, sources and the prompt additions' hashes). What it loaded says what it was told of the project: how many standing answers, how many were left out until a person agrees to them again, how many did not fit, or why it was told none; and what it proposed, with what was kept (#1317, #1328).
- **Let go on by** (#1241), for a run that went on by what its project's council settled: whose council, the vote, that no person answered, and a person's no to it. While the run waits or works the top of the page says it too, with how a person says no: steer or stop it, close the issue, or reply there with the comment phrase and /decline or another /choose.
- **The raw log**, under Under the hood, for operators: what the run's container printed, read from the machine that captured it and from no other. It is fetched when a person presses, its last 200 lines, drawn as text; it goes to no model, no viewer and no other machine. A run of another machine names that machine; one that captured none says so. What was blanked out or cut is said beside it, never "all of it"; without the deployment's settings file it says that the keys are not known there.
- **As a viewer**: this attempt's tokens and how its cost is made up, its dollar and time limits, memory, transcript, notes, chat, secrets, sandbox, workspace, session, parent and child runs and raw log are an operator's, and the banner says so. This work is a viewer's too, with what each run of the task cost, this one included.
- A run whose automation has **No limit** (#1456, `p-wr-nolimit`) shows the turns it took with no "of", and what can still stop it: No limit lifts only the automation's own turn limit and dollar cap, so the deployment's cap for one run (`PI_MAX_COST_USD`) still applies wherever it is set, and the page says so.
- **Its other states** (`p-wr-states`): drawn on the card only.

**Panels.** `p-wr-outcome`, `p-wr-review`, `p-wr-work`, `p-wr-did`, `p-wr-could`, `p-artifacts`, `p-wr-props`, `p-wr-nolimit`, `p-wr-review-states`, `p-wr-states`.

**The server provides.** The run record, its outcome record (#1308), its credentials key (#1311), the work record (#1309): its runs, pull request, checks, review, whether it merges and its follow-ups; a review's verdict and findings (#1310), which the job image has to declare. The files it kept, what it loaded, its failed calls, and the end of its captured log, asked for by itself.

**Why it works this way.** "Did it deliver?" comes before "how did it run?".

**Added for #1310.** The review, from the carry-over list. It comes after the checks, also under a merge grant, as the owner accepted on 9 Dec and said again on 15 Dec; until then the grant's review runs before them. A rejection with no finding sends nothing back, since nothing in it says what to fix.

**Added for #1456.** Turns on the side, and a run with No limit, in the words the owner decided on 15 Dec: No limit is never "no dollar cap at all" where the deployment sets one.

{FIX} The run gh-4c2e is sample data.
""",
"WorkFleet": f"""System > Fleet: the machines with their health, slots, labels and version, and what waits in line with the one action that would start each.

**Built (#1361, part of #1352).** Add a machine and Upgrade have their own pages (WorkHostAdd, WorkUpgrade).

**How a person uses it.**
- **Which machines**: four filters, by label, venue, state and version, kept in the address, so a filtered list can be sent to someone. They filter the machines, never what waits.
- **Machines**: health in words, what it is and where it runs jobs, slots, memory and CPU, the labels an automation can ask for (#1321), its version, doctor's counts, and how many jobs wait for it.
- **One problem, one action**: a machine names the one thing to put right first, in this order: no work taken, late, disk nearly full, a failed check, an older release, a paused queue, a slot held, no name, its model relay (#1311), a person's own GitHub login, a stale result, a warning. The rest is on its page.
- **In line**: each waiting task says why in words, with its lever: Start now for a dated job (#1336), the task it waits for, the size it needs against the machine's slot (#1338), the newer release that queued it (#1339), a job no machine can run, and each model a pool tried with when it frees. Cancel takes one out of the line.
- **Pause everything** stops new work on every machine, with its preview.
- **Changes to the fleet** (`p-wf-changes`): an upgrade that is open, a machine that is being renamed or retired, and how a retirement of the last day ended, each with its page. The page draws it first, and only while there is one.

**Panels.** `p-wf-filter`, `p-wf-machines`, `p-wf-line`, `p-wf-changes`, `p-wf-states`.

**The server provides.** The host registry, slots, doctor results, labels, descriptions and versions, each machine's disk hold (#1422); each waiting job's reason and its fields (#1298, #1336, #1338, #1339).

**Why it works this way.** A waiting task's reason and its fix sit on one row. A machine that holds new work because its disk is nearly full says so in those words, never that a person paused it. `p-wf-states` is the card's: the page draws each state in place, on the machine it holds for.

**Added for #1361.** Cancel on every waiting row; doctor's counts and the late machine with its queue's Pause; the filters and each state a machine can be in; a machine with no name; a wait on models; the viewer.
""",
"WorkSpend": f"""System > Spend: what pi cost and what it delivered for it, by day and by project.

**Built by #1361**, with #1312 and #1318, part of #1352. Merged changes are the ones the records name; what one cost says ≥ where a run's cost or a merge is not known.

**How a person uses it.**
- **Four numbers**: today, the last 7 days, merged in them, and cost per merged change (#1308).
- **The last 7 days, by day**: spend as bars, with the merged count under each day.
- **By project** (#1318): spend against allocation, merged, cost per merged change, Now and Next on the roadmap, and item cost as median and p80, or not known.
- **For your dashboards** (#1312): the JSON reads and the metrics file.

**Panels.** `p-wsp-top`, `p-wsp-days`, `p-wsp-projects`, `p-wsp-export`.

**The server provides.** The cost fold, outcome records (#1308), the portfolio snapshot (#1318).

**Why it works this way.** Spend means more next to what it bought.

{FIX}
""",
"WorkSettings": f"""System > Settings: every setting as a control, with notifications, integrations, connections and backup.

**Built by #1362**, part of #1352: `/settings`, its sections each at an address of its own. As built, Notifications runs a machine's script for a failed job alone, until #1326 adds when a person is needed, and Backup is a page of its own. What jobs hold is a section of its own (#1311).

**How a person uses it.**
- **Sections** on the left: General, Notifications, Integrations, Connections, Access, Secrets, Updates, Backup, Audit log.
- **General** (#1325, #1293): the default view, relative times, live transcripts and update looks as switches, never variables.
- **Notifications** (#1326): the hook script each host runs on a failure or when a person is needed, and its last results. pi-dispatch ships no transport.
- **Integrations** (#1323, #1264): known tools added in one Confirm; OAuth tools through the host's broker.
- **Connections** (#1265): the GitHub App made in the browser, GitLab through a token, Forgejo and Azure DevOps to connect, and folders with no forge, whose tasks pi-dispatch keeps itself.
- **Backup** (#1322): Back up now and Restore as buttons that run the checked commands on the host. The preview of a backup says what stops, the running jobs (wait or interrupt), whether the sessions are in it, which entries are secret, and whether it is the full set or this machine's own files. The preview of a restore says what comes back, what fires again and what under-counts, and refuses a backup of a newer release.

**Panels.** `p-wse-general`, `p-wse-notify`, `p-wse-integrations`, `p-wse-connections`, `p-wse-backup`.

**The server provides.** The settings the console writes with its usual preview, Confirm, audit row and undo.

{FIX}
""",
"WorkSkills": f"""A project's Skills view: every skill pi can run there, the steps each declares, what it calls, what starts it and where it lives, and one skill's SKILL.md.

A skill declares its steps in its SKILL.md frontmatter, beside `ai-trigger`. pi-dispatch reads them where a job loads the skill, at the commit it pins, and shows them before a run and as the run goes.

**How a person uses it.**
- **Skills pi can run in web**: each skill on the default branch, plus the ones a trigger's skills folder, the overlay or a staged package add, with its steps (declared, none, or unreadable with the line), the skills it calls and what starts it. A name opens that skill beside the list.
- **One skill** (the side panel): its file, the commit, whether AI may start it, and its frontmatter with `steps:` marked. The bounds under it.
- **Unreadable steps** name the line and the fault. Where pi still loads the skill nothing else changes: its runs show the phases pi names, as a skill with no steps does.
- **A file pi skips** says so in their place. pi drops a SKILL.md whose frontmatter is not valid YAML or has no description, whole, so a run that names it works without it, or with the next skill of that name.
- **Where declared steps show**: an automation's chain, a task's "step 3 of 5", a run's progress, the Flows map.

**States the card does not draw.** A repository being read ("Reading acme/api now."), one that did not answer and why, one no machine took, one whose jobs are refused for its size, one with no commit; a folder this console's machine does not hold; a machine that has not said what its overlay holds; a project with no skill; a deployment whose Valkey gave no answer. Each is one line under the list, and the skills that were read stand. A file that did not open reads "not opened", one a busy machine had no time for "too busy to read", and one whose name another file has first, "name taken".

**A viewer** reads every name and step, the file and the commit, with the steps as a list in place of the file's text, which only operators read, and no name of who wrote the commit. An agent reads the skills and how many steps each declares, and no step's name.

**Panels.** `p-wsk-list`, `p-wsk-bad`, `p-wsk-where`, `p-wsk-skill`.

**The server provides.** A shallow fetch of each repository's default branch by a worker that holds its read credential, of `.pi/skills` alone, asked for by the page and kept some minutes; a folder's committed skills at HEAD, on the console's own machine; the overlay, the staged packages and the triggers' skills folders, as each machine says them; which triggers name each flow. Every file is read by the rules a run's own is: the loader's order, the name pi gives it, and a strict parser for `steps:`.

**Why it works this way.** The steps differ per repository and folder because each has its own skills. Declaring them in the skill keeps them where the skill goes, in every tier, and changes them in the same commit as the instructions. A separate file would miss the overlay and packages, and could drift.

**Corrected for #1355.** The card said of unreadable steps that nothing else changes and the skill still runs. That holds only where pi still loads the file, so the card now says which of the two it is. house-review was started by an automation's review, which loads no package's skills.

{FIX}
""",
"WorkIssues": f"""Every open issue on 9 Dec, and the Work first card that draws what it adds, or why no card does.

{P2}

**How a person uses it.** Find an issue and the card to look at, to check the redesign takes it in.

**Panels.** `p-wi-on`, `p-wi-off`.

**Fixture note.** The list is the repository's open issues on 9 Dec, 58 of them, with #1352's build issues.
""",
}

CARDS2 = [
    ("WorkProjects", 1500, 1440, "Projects as cards: goal, lanes, delivered, spend, health, and New project", "Projects", projects_page),
    ("WorkProject", 2300, 1440, "A project's Overview: goal, board, delivered, health, knowledge, council, views, runs, settings", "Project api", project_page),
    ("WorkSkills", 1200, 1440, "A project's skills and the steps each declares in its SKILL.md", "Project web, Skills", skills_page),
    ("WorkRuns", 1000, 1440, "Runs: every attempt with a status mark, its filters, the questions runs keep asking", "Runs", runs_page),
    ("WorkRun", 1200, 1440, "One attempt: outcome, what pi did, what the agent could read", "Attempt gh-4c2e", run_page),
    ("WorkFleet", 1000, 1440, "Fleet: machines with labels and versions, what is in line and its lever", "Fleet", fleet_page),
    ("WorkSpend", 1000, 1440, "Spend: what it cost and what it delivered, by day and project", "Spend", spend_page),
    ("WorkSettings", 1500, 1440, "Settings: every setting a control, notifications, integrations", "Settings", settings_page),
    ("WorkIssues", 2000, 1440, "Every open issue, and the card that shows it", "Every open issue", issues_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS2:
        out = page()
        extra = ""
        if isinstance(out, tuple):
            out, extra = out
        write(name, card_marker(GROUP, h, w, subtitle), title, out, PAGE_CSS + CSS2 + (pg.PROGRESS_CSS if name in ("WorkProject", "WorkProjects") else "") + extra)
        readme(name, README2.get(name))
    print("work first, the rest, written")
