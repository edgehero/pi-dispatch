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
         merged="23", cpm="$1.40", spend=paid_week("api", 40), health=("attention", "CI red 6h, its target is 4h"), council="council in shadow, 9 of 10"),
    dict(p="web", repos="acme/web", goal=("flag", "Billing launch, 15 Jan", "on its path: Date format for exports"), lanes=[1, 1, 1, 1, 1],
         merged="31", cpm="$1.12", spend=paid_week("web", 35), health=("ok", "3 health targets met"), council=""),
    dict(p="billing", repos="acme/billing, acme/billing-ui, a folder", goal=("flag", "Billing launch, 15 Jan", "7 days of slack"), lanes=[0, 1, 1, 0, 0],
         merged="9", cpm="$2.05", spend=paid_week("billing", 25), health=("ok", "2 health targets met"), council=""),
    dict(p="docs", repos="acme/docs", goal=None, lanes=[0, 0, 2, 0, 0], merged="6", cpm="$0.48", spend=paid_week("docs", 5), health=None, council=""),
    dict(p="ops", repos="2 folders on mini1, no pull requests", goal=None, lanes=[1, 0, 0, 0, 0], merged="none", cpm="none", spend=paid_week("ops", 5), health=None, council=""),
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
  <div class="tk__prog">{pbar(14 / 22, "ok", "14 of 22 tasks merged", h=8)}<small>14 of 22 merged</small></div>
  <p class="wf-goal">{sm("flag")}<span><b>7 days of slack.</b> On its path: api#131 (waits for you), then api#140 and billing#270.</span></p>""",
                 id_="p-wp-goal", end='<a class="link" href="#">Roadmap</a>')
    lanes = [("line", "In line", ["Retry exports on HTTP 429"]), ("work", "Working", ["Clear error for expired keys"]),
             ("you", "Needs you", ["Export limit: per API key or per account?"]), ("review", "In review", ["Rotate the staging key", "Export filters (2 parts)"]),
             ("merge", "Ready to merge", []), ("done", "Done", ["Bump the SDK pin"])]
    lt = {"line": "idle", "work": "running", "you": "parked", "review": "attention", "merge": "ok", "done": "ok"}
    cols = "".join(f'<div class="mini tone-{lt[k]}"><b>{n} <span>{len(ts)}</span></b>' + "".join(f"<span>{t}</span>" for t in ts) + "</div>" for k, n, ts in lanes)
    board_ = wcard("Board", f'<div class="minis">{cols}</div>', sub="5 in flight", id_="p-wp-board", end='<a class="link" href="#">Open the board</a>')
    delivered = wcard("Delivered, last 30 days", stats([("Merged", "23", "of 27 pull requests"), ("First pass", "78%", "merged as pi first pushed it"),
                                                         ("To merge", "5h", "median"), ("Per merged change", "$1.40", "all its runs"), ("Reverted", "0", "")]),
                      id_="p-wp-delivered")
    health = wcard("Health", f"""<ul class="hl">
  <li class="tone-attention"><span class="dot"></span><span><b>CI on main is red for 6h</b><small>target: at most 4h · since 09:10 · filed as api#171, waiting for a person to start a repair</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>No open security issues</b><small>target: 0 · checked 12m ago</small></span></li>
  <li class="tone-ok"><span class="dot"></span><span><b>Oldest open bug: 9 days</b><small>target: at most 14 · checked 12m ago</small></span></li>
</ul><p class="wf-sys__l">Measured without a model, every 30 minutes. Repair, in shadow: Fix api issues would have started api#171 at 09:12. The shadow starts nothing.</p>""", id_="p-wp-health", end=btn("Targets", "ghost", "config"))
    knowledge = wcard("What api knows", f"""<p class="wf-say"><b>14 standing answers</b> that jobs and the council read. 2 need a re-confirm: their source file changed.</p>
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
    chains_card = wcard("How work runs in api", f'<ul class="cr">{cr}</ul><p class="wf-sys__l">The boxes are each automation&#39;s own fields. The steps inside a job are declared by its skill&#39;s SKILL.md in acme/api (#1355); another repository or folder declares others.</p>',
                        id_="p-wp-chains", end='<a class="link" href="#">Skills</a>')
    views_ = wcard("Views", f"""<ul class="vw">
  <li>{sm("layers")}<span><b>Board</b><small>the default: tasks by lane</small></span></li>
  <li>{sm("runs")}<span><b>Exports migration</b><small>a table of the 12 migration tasks, by repository</small></span></li>
  <li>{sm("eye")}<span><b>Retry storm map</b><small>drawn by pi in a sealed frame, from api&#39;s numbers; it cannot fetch or act</small></span></li>
</ul><div class="tk__acts">{btn("New view", "", "plus")}<span class="tk__note">or ask pi to propose one</span></div>""", id_="p-wp-views")
    tabs = views(["Overview", "Board", "Roadmap", "Timeline", "Exports migration", "Knowledge", "Skills", "Settings"], "Overview", "Project views")
    inner = (head("api", f'{ptag("api")} acme/api and acme/api-docs · 5 tasks · {paid_week("api", 40)[0]} of $40.00 this week', end=btn("New task", "primary", "plus", sm=False)) + tabs +
             f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{goal}{board_}{chains_card}{delivered}{views_}</div><div class="wf-stack">{health}{knowledge}{council}</div></div>')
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
  <p class="wf-sys__l">Until it is fixed in acme/web, runs started by Triage new web issues show the phases pi names, as a skill with no steps does. pi still loads the skill, so nothing else changes.</p>
  <div class="tk__acts">{btn("Open line 9 in acme/web", "", "git")}</div>''')}
{wcard("changelog: pi skips this file", f'''<p class="wf-say">{mark("fix")} <span><code class="wf-mono">.pi/skills/changelog/SKILL.md</code>: its frontmatter is not valid YAML, or it has no description.</span></p>
  <p class="wf-sys__l">A run that names changelog works without it, or with the next skill of that name in the order under the list. A tab, or an unquoted colon in a value, costs the whole skill and not only its steps.</p>
  <div class="tk__acts">{btn("Open it in acme/web", "", "git")}</div>''')}</div>"""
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
  <div class="sk-one">{props([("File", code(".pi/skills/frontend-fix/SKILL.md")), ("Commit", "9c1e2f4 on main, by sam, 3 days ago"), ("AI may start it", "yes, " + code("ai-trigger: allow")), ("Started by", '<a class="link" href="#">Fix frontend issues</a>')])}</div>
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
RUNS_W = [
    (None, "gh-8d14", "web", "Date format for exports", "Fix frontend issues", "mini1", "14m, running", "ChatGPT Pro", "14m ago"),
    (None, "gh-5e7a", "api", "Clear error for expired keys", "Fix api issues · follow-up 1 of 3", "mini2", "3m, running", "Google AI Ultra", "3m ago"),
    ("ask", "gh-2f6a", "api", "Export limit: per API key or per account?", "Triage new api issues", "mini1", "asked after 11m", "Google AI Ultra", "26m ago"),
    ("fix", "gh-e9a0", "billing", "Round refunds to the cent", "Fix billing issues", "build3", "could not start", "$0.00", "47m ago"),
    ("ready", "gh-4c2e", "web", "Sort exports by date", "Fix frontend issues", "mini1", "18m", "Claude Max", "52m ago"),
    ("decide", "gh-7b21", "web", "Finish the browser tests", "Fix frontend issues", "mini2", "asked after 38m", "$4.71", "1h ago"),
    ("ready", "gh-a40b", "api", "Rotate the staging key", "Fix api issues", "mini2", "22m", "$0.54", "3h ago"),
    ("ready", "gh-91c3", "api", "Bump the SDK pin", "Fix api issues", "mini1", "9m", "$0.22", "4h ago"),
]


def runs_page():
    rows = [[mark(m), code(r), f'{ptag(p)} <b>{t}</b>', a, h, took, c, w] for m, r, p, t, a, h, took, c, w in RUNS_W]
    table = wcard("Every attempt", wt([("", 0), ("Run", 0), ("Task", 0), ("Started by", 0), ("Machine", 0), ("Took", 0), ("Paid, or the plan", 1), ("When", 0)], rows),
                  sub="today, newest first; a run on a plan names it, one on OpenRouter shows what it paid once it ends", id_="p-wrs-list",
                  end='<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">All</button><button aria-pressed="false">Needs you</button><button aria-pressed="false">Failed</button></div>')
    delivered = wcard("Delivered, last 7 days", stats([("Pull requests", "31", "opened"), ("Merged", "24", "of 27 closed"), ("First pass", "19", "of 24"),
                                                      ("Per merged change", "$1.31", "")]) + '<a class="link" href="#">Outcomes</a>', id_="p-wrs-delivered")
    asks = wcard("Questions runs keep asking", f"""<div class="kn"><span class="kn__h"><b>Export tests command</b><small>a group sam named · 6 runs in api this week</small></span>
  <span class="kn__h">{pi_avatar("sm")}<b>Drafted by run gh-d3a1, for Fix api issues&#39; instructions</b></span>
  <p>Run the export tests with <code class="wf-mono">npm run test:exports</code> from the repository root.</p>
  <div class="tk__acts">{btn("Try on 5 kept runs", "", "play")}{btn("Add to instructions", "primary", "done")}</div>
  <span class="kn__s">Groups show a name, counts and run links, never the question text. Read a question on its run.</span></div>""", id_="p-wrs-asks", end='<a class="link" href="#">Zero touch</a>')
    inner = (head("Runs", "Every attempt pi made, on every task. Open a task to see its attempts in its story.") +
             subtabs(SYSTEM_TABS["Runs"], "Runs", "Runs views") +
             f'<div class="wf-cols"><div class="wf-stack">{table}</div><div class="wf-stack">{delivered}{asks}</div></div>')
    return wshell("Runs", ["System", "Runs"], inner)


# ---------------------------------------------------------------- WorkRun (one attempt)
def run_page():
    outcome = wcard("Outcome", f"""{props([("Change", "pushed, 3 files · head 3f2a1c9"), ("Pull request", '<a class="link" href="#">#523</a> open, not a draft'),
                                              ("Checks", mark("ready") + " 9 of 9 passed at the head"), ("Review", "the reviewer approved it, then sam did"),
                                              ("Delivery", "waits for a person to merge"), ("First pass", "yes, so far")])}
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
        state_tile("fix", "Rejected: back to pi", "The reviewer rejected web#521&#39;s PR #529 at 6c1d0e2. Its 3 findings went back to the job in the same session, as a follow-up with the cause " + code("review") + ": try 1 of 3, in gh-b2c7.", more=findings(FINDINGS_NO)),
        state_tile("fix", "The same findings twice: to you", "The next head was rejected with the same 3 keys. The same ones are never sent again, so the task came to you on Needs you, as it does when the same checks fail twice.", btn("Try once more", "", "rerun") + btn("Stop following", "ghost")),
        state_tile(None, "From an older job image", "Rejected, and it named no finding: the job image on mini2 is from before them. Nothing says what to fix, so nothing is sent back and the pull request waits for you.", btn("Open mini2", "ghost", "chev-r")),
        state_tile(None, "Its checks first", "The review waits until every check of the head has passed. A head whose checks fail is not reviewed: the checks go back to pi, and no review is paid for."),
        state_tile(None, "No checks on this repository", "It starts once the head has stayed the same for two looks."),
        state_tile("fix", "Not reviewed", "The review stopped at its $0.30 before it gave a verdict. That is no rejection: the pull request waits for a person, as with no review."),
        state_tile(None, "Follow-ups are off", "A rejection and its findings stand here, and the pull request waits for a person."),
        state_tile(None, "As a viewer", "Rejected, 3 findings, follow-up 1 of 3. Never a key or a line of it."),
        state_tile(None, "No review", "Its automation has none, so this panel is not drawn. <a class='link' href='#'>Add one on the automation</a>.")])}</div>""", id_="p-wr-review-states", sub="other tasks, drawn here")
    notes = ["the exports table and its query", "exports came back in insertion order", "sorted by created date, newest first",
             "214 passed", "#523, with 2 screenshots"]
    calls = [f'<small class="wf-stepnote">calls <code class="wf-mono">{u}</code></small>' if u else "" for _, _, u in STEPS_WEB_DECL]
    did = steps_list([f'{n}{c}<small class="wf-stepnote">{x}</small>' for n, c, x in zip(STEPS_WEB, calls, notes)], 5)
    none = ("<p>A skill with no declared steps shows the phases pi names itself: <b>Read the question</b>, <b>Look in the docs</b>, <b>Reply</b>. They are pi&#39;s words, so only operators read them.</p>"
            f"<p>{sm('chain')} <b>Possible calls:</b> pr-note. Its name is in the skill&#39;s text. It is a guess, not a step, and nothing counts or decides on it.</p>")
    what = wcard("What pi did", '<p class="wf-sys__l">The 5 steps frontend-fix declares at 9c1e2f4, the commit this run pinned (#1355). Everyone reads the steps. Under each, pi&#39;s own note: only operators read it.</p>' + did +
                 fold("Transcript", "<p>46 entries: 19 tool calls, 4 files read, 3 changed.</p>", sub="46 entries") +
                 fold("When a skill declares no steps", none, sub="as in a run of answer"), id_="p-wr-did")
    could = wcard("What the agent could read", f"""<ul class="wf-next">
  <li>{sm("key")}<span><b>Your model key: no</b><small>it held a job token that worked only through this host&#39;s relay, and died with the job</small></span></li>
  <li>{sm("git")}<span><b>A forge token for acme/web</b><small>one repository, one hour, revoked when the job ended</small></span></li>
  <li>{sm("shield")}<span><b>No other secrets</b><small>none named for this automation</small></span></li>
</ul>""", id_="p-wr-could")
    side = f"""<aside class="wf-card wf-side2" id="p-wr-props" data-panel aria-label="About this attempt">
  {props([("Task", ptag("web") + " web#516"), ("Attempt", "1 of 1 · " + code("gh-4c2e")), ("Started by", '<a class="link" href="#">Fix frontend issues</a>'),
          ("Took", "18m · 52m ago"), ("Turns", "23 of 60"), ("Model", "claude-sonnet-5-5 on Claude Max, drawn from strong (43%)"), ("Used", "2% of the plan&#39;s 5 hours; $0.71 at list price, of its $20.00 allowance"), ("Follow-ups", "none needed: checks passed")])}
  {fold("Under the hood", props([("Machine", "mini1, local"), ("Model", code("anthropic/claude-sonnet-5-5")), ("Session", code("pi/issue-516"))]), sub="machine, model, session")}
  {fold("What it loaded", props([("pi", "1.8.0, image " + code("pi-job 5.6.1")), ("Skills", "frontend-fix, playwright-check, screenshot-diff: from acme/web at 9c1e2f4"),
                                  ("Extensions", "none"), ("MCP servers", "playwright 1.4.0, pinned"), ("Failed to load", "none")]), sub="from its record (#800)")}
</aside>"""
    # A run with No limit (#1456): turns and dollars with no "of", and what is still there to stop it, said beside them.
    nolimit = wcard("A run with No limit", f"""{props([("Turns", "74, No limit"), ("Paid", "$3.12 on OpenRouter; No limit of its own, this deployment&#39;s cap is $10.00 a run")])}
  <h3 class="wf-h3">What can still stop it</h3>
  {nexts([("spend", "This deployment&#39;s cap for one run", "$10.00, PI_MAX_COST_USD: it applies wherever it is set. Where it is not, dollars show with no cap beside them"),
          ("clock", "The idle limit", "15 minutes with nothing done; the stall and time limits too, where they are set"),
          ("pie", "A plan&#39;s window", "for a run on a plan"), ("cancel", "Stop", "a person&#39;s, at any time")])}""" +
                    note("No limit lifts only the automation&#39;s own turn limit and dollar cap. Turns then read as taken, never &#34;of&#34; a number."), id_="p-wr-nolimit", sub="another attempt&#39;s facts (#1456)")
    inner = (head("Sort exports by date", f'{mark("ready")} Attempt 1 · completed in 18m · its pull request waits for a merge',
                  end=btn("Open the task", "", "issue") + btn("Run again", "", "rerun")) +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{outcome}{review}{work}{what}{could}</div><div class="wf-stack">{side}{nolimit}</div></div>' + review_states)
    return wshell("Tasks", ["Tasks", "web#516", "Attempt gh-4c2e"], inner)


# ---------------------------------------------------------------- WorkAutomation (one automation)
# Why follow-ups stop and hand the task to a person (#1309 part 3), each with the word its record keeps.
FOLLOW_STOPS = [("After 3 tries", "on one pull request, checks and conflicts together.", "follow-up-cap"), ("The same checks fail again.", "The same failures are never sent twice.", "follow-up-repeat"),
                ("The task&#39;s limit.", "The next try would pass what one task may cost.", "follow-up-item-spend"), ("Someone else pushed", "to its branch: a person took over.", "follow-up-head-taken")]


def automation_page():
    stages = [("flag", "Plan", "the label pi:frontend, added by a person or the assistant", "41 tasks", True),
              ("bolt", "Build", "one job: web&#39;s frontend-fix skill, 5 steps, a model from strong", "41 started · <a class=\"link\" href=\"#\">2 went to you</a>", True),
              ("done", "Checks", "the repository&#39;s own", "36 passed first time", True),
              ("eye", "Review", "an independent reviewer, $0.50 a review", "35 reviewed · <a class=\"link\" href=\"#\">1 sent to you</a>", True),
              ("rerun", "Repair", "follow-ups: at most 3 a pull request", "3 sent · 2 turned green", True),
              ("pr", "Land", "a person merges; merge grant in shadow", "33 merged", True)]
    ch = "".join(f'<li class="ch{"" if on else " ch--off"}">{sm(i)}<b>{n}</b><small>{d}</small><span>{c}</span></li>' for i, n, d, c, on in stages)
    sk = "".join(f'<li><span class="wf-n">{i + 1}</span><span class="ins__t"><span>{n}</span><code class="wf-mono">{k}</code>'
                 + (f'<small>calls <code class="wf-mono">{u}</code></small>' if u else "") + '</span></li>' for i, (k, n, u) in enumerate(STEPS_WEB_DECL))
    inside = f"""<div class="ins">
  <div class="ins__h">{sm("skill")}<b>Inside Build: the 5 steps frontend-fix declares</b><a class="link" href="#">Skills in web</a></div>
  <ol class="ins__s">{sk}</ol>
  <p class="wf-sys__l">From <code class="wf-mono">steps:</code> in <code class="wf-mono">.pi/skills/frontend-fix/SKILL.md</code>, acme/web&#39;s main at 9c1e2f4 (#1355). Each job reads them at the commit it pins, before pi runs. They are labels: they add no tool, stage or permission.</p>
</div>"""
    chain = wcard("Its chain", f'<ol class="chs">{ch}</ol>{inside}<p class="wf-sys__l">Last 30 days. The boxes are this automation&#39;s fields; one that does nothing yet is dashed, and here none is. The steps are the repository&#39;s. Another automation, repository or folder has its own.</p>',
                  sub="boxes set here, steps from the repository", id_="p-wa1-chain")
    applies = [("Job limit", "$2.00 on OpenRouter, $20.00 at list price on a plan, 60 turns", "this automation"), ("Deployment", "$15.04 of $25.00 paid today", "Spend"),
               ("Project web", "3 at a time, $35.00 paid a week", "Projects > web"), ("Models", "the strong pool, drawn when a run starts; Claude Max left out until it signs in", "Models"),
               ("When", "any time; quiet 22:00 to 06:00 UTC", "this automation"), ("Who must agree", "merging is a person&#39;s", "Merging, below"),
               ("Where", "mini1, mini2: hosts with the node label", "Fleet")]
    ap = "".join(f'<tr><th scope="row">{a}</th><td>{b}</td><td><a class="link" href="#">{c}</a></td></tr>' for a, b, c in applies)
    applies_card = wcard("What applies to its jobs", f'<div class="wt-wrap"><table class="wt wt--rows"><tbody>{ap}</tbody></table></div><p class="wf-sys__l">In the order pi-dispatch checks them. None would hold a job now. Nothing here can never take effect.</p>',
                         id_="p-wa1-applies", help_="What applies")
    merging = wcard("Merging, by what a change touches", f"""<ul class="hl">
  <li class="tone-ok"><span class="dot"></span><span><b>low: docs/**</b><small>merges once checks pass · 10 of the last 10 agreed</small></span></li>
  <li class="tone-attention"><span class="dot"></span><span><b>normal: the rest of src/**</b><small>checks and the reviewer&#39;s approval · in shadow, 1 more decision to the bar</small></span></li>
  <li class="tone-failed"><span class="dot"></span><span><b>person: src/billing/**, src/auth/**</b><small>always a person, with the deployment&#39;s floor</small></span></li>
</ul>""", id_="p-wa1-merge", end='<a class="link" href="#">Merging tab</a>')
    # Needs you, filtered to this automation (#1462): the item Home and the board draw, as rows, the most urgent first, at
    # most 3. A task's request has its home on its task; this page draws it as a row. Nothing waits, no card.
    mine = [t for t in T["you"] if t.get("auto") == "Fix frontend issues"]
    you = wcard("Needs you", f'<ul class="nys">{"".join(need(t, "row", solid=(i == 0)) for i, t in enumerate(mine[:3]))}</ul>',
                sub=f"{len(mine)}, from its tasks", id_="p-wa1-you", end='<a class="link" href="#">Its tasks</a>', help_="Needs you")
    stops = "".join(f"<li><b>{a}</b> {b} {code(w)}</li>" for a, b, w in FOLLOW_STOPS)
    follow = wcard("Follow-ups", say("When a pull request it opened goes red or stops merging, pi goes back to it in the same session. <b>On</b>, as in every project that has not opted out. Each is a run that starts by itself, on the model its task drew: at most 3 runs a pull request, $6.00 paid in all. A start lost to a crash may cost that again.") +
                   props([("For", "failed checks, and merge conflicts"), ("At most", "3 tries a pull request, both together"), ("Each may cost", "$2.00 if its run is on OpenRouter; on a plan, no dollars"), ("One task in all", "$6.00 paid"),
                          ("Last 30 days", "3 sent, 2 turned green"), ("Came to you", '<span><a class="link" href="#">1</a>, after the same checks failed again</span>')]) +
                   fold("When it stops and comes to you", f'<ul class="ny__list">{stops}</ul>', sub="4 reasons") +
                   acts(btn("Change", "", "edit"), btn("Put in shadow", "ghost"), btn("Turn off", "ghost")) +
                   note("Put in shadow and Turn off apply at once, with an Undo: they only stop new runs. Change shows what it may cost first.") +
                   note("On GitHub and Forgejo. On GitLab and Azure DevOps follow-ups stay in shadow until their checks are measured (#1250, #1253): they record what they would send, and start nothing."), id_="p-wa1-follow")
    side = f"""<div class="wf-stack">
  {wcard("Delivered, 30 days", stats([("Tasks", "41"), ("Merged", "33"), ("First pass", "26"), ("Paid per merged change", "$0.31")]), id_="p-wa1-delivered")}
  {follow}
  {wcard("What its jobs hold", props([("Model key", "a job token through the relay"), ("Forge", "acme/web, one hour, revoked at the end"), ("Secrets", "none"), ("Agent", "pi 1.8.0, every guarantee")]), id_="p-wa1-hold")}
</div>"""
    inner = (head("Fix frontend issues", f'When an issue in <b>web</b> gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request.',
                  end=f'<span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="On"></span>{btn("Edit", "", "edit")}') +
             views(["Overview", "Tasks", "Edit", "Merging", "History"], "Overview", "Automation views") +
             f'<div class="wf-cols"><div class="wf-stack">{you}{chain}{applies_card}{merging}</div>{side}</div>')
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
             ("hourglass", "Retry exports on HTTP 429", "api", "Queued on mini1, chosen for the label node when it was queued. It waits for mini1 even while mini2 is free.", "")]
    wl = "".join(f'<li class="wl2">{sm(i)}<span><span class="setr__t"><b>{t}</b>{ptag(p)}</span><small>{w}</small></span><span>{a}</span></li>' for i, t, p, w, a in waits)
    line_ = wcard("In line, and what would start each", f'<ul class="wl2s">{wl}</ul>', sub="5", id_="p-wf-line")
    inner = (head("Fleet", "The machines pi runs on, and what waits for one", end=btn("Add a machine", "", "plus") + btn("Upgrade", "ghost", "rerun") + btn("Pause everything", "danger", "pause", sm=False)) +
             views(["Machines", "Jobs", "Locks", "Network", "Venues"], "Machines", "Fleet views") + grid + line_)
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
  {meterrow("Google AI Ultra, month", "resets 1 Jan", 0.44, "44%", "100%")}
  <p class="wf-sys__l">ChatGPT Pro reports no window; a limit shows here when one is met, none today. Each plan in its own unit, never added to what was paid.</p>""",
                  id_="p-wsp-plans", end='<a class="link" href="#">Models</a>')
    rows = [[ptag("api"), "$18.20", "$40.00", "23", "$1.40", "5 now, 6 next", "$0.61 median, $1.40 p80"], [ptag("web"), "$24.10", "$35.00", "31", "$1.12", "2 now, 4 next", "$0.52 median, $0.98 p80"],
            [ptag("billing"), "$21.40", "$25.00", "9", "$2.05", "2 now, 2 next", "$1.90 median, $3.10 p80, partial"], [ptag("docs"), "$2.19", "$5.00", "6", "$0.48", "1 now, 1 next", "not known: 3 items"],
            [ptag("ops"), "$0.75", "$5.00", "not known", "not known", "no roadmap", "not known"]]
    proj = wcard("By project", wt([("Project", 0), ("Paid, 7 days", 1), ("Allocated a week", 1), ("Merged, 30 days", 1), ("Paid per merged change", 1), ("On the roadmap", 0), ("Its cost, measured", 0)], rows),
                 sub="what the budget split saw", id_="p-wsp-projects", end='<a class="link" href="#">Budget split</a>')
    dash = wcard("For your dashboards", f'<p class="wf-say">Spend and Zero touch as JSON, read with a signed-in session; no route takes a bearer token. The metrics file for Prometheus is written on mini1 every minute while this is on (#1312).</p><div class="tk__acts"><span class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="Write the metrics file"></span>{btn("Copy the address", "", "plug")}<a class="link" href="#">What it holds</a></div>',
                 id_="p-wsp-export")
    inner = (head("Spend", "What was paid, what the plans carried, and what it delivered") + subtabs(SYSTEM_TABS["Spend"], "Spend", "Spend views") + top +
             f'<div class="wf-cols"><div class="wf-stack">{chart}</div><div class="wf-stack">{plans}{dash}</div></div>' + proj)
    return wshell("Spend", ["System", "Spend"], inner), heights


# ---------------------------------------------------------------- WorkModels
def models_page():
    """Models (14 Dec): pools that mix plans and OpenRouter, drawn at random by weight when a run starts. Each plan in
    its own unit, the key in dollars; delivered work compared at list price, which every draw has, and in dollars paid."""
    def pool_rows(pool, shares_now):
        total = sum(w for *_, w in POOLS[pool])
        now = {"claude": "needs signing in again: left out of new draws", "chatgpt": "can run; reports no window",
               "ultra": "can run; 44% of its month", "or": "can run; $31.60 of $50.00 left this month"}
        draws = {"strong": [48, 31, 15, 14], "light": [61, 22, 25, 60]}[pool]
        return [[code(m), PLANS[pl][0], f"{round(100 * w / total)}%", shares_now[k], now[pl], str(draws[k])] for k, (m, pl, w) in enumerate(POOLS[pool])]
    head_ = [("Model", 0), ("On", 0), ("Share", 1), ("Share now", 1), ("Now", 0), ("Draws, 7 days", 1)]
    pools = wcard("Pools", f"""<h3 class="wf-h4">strong <span class="muted">Fix frontend issues, Fix api issues; OpenRouter up to $2.00 a run, plans up to $20.00 at list price</span></h3>
  {wt(head_, pool_rows("strong", ["left out", "50%", "25%", "25%"]))}
  <h3 class="wf-h4">light <span class="muted">Triage new api issues, Answer @pi in comments; OpenRouter up to $1.00, plans up to $10.00 at list price</span></h3>
  {wt(head_, pool_rows("light", ["left out", "25%", "25%", "50%"]))}""" +
                  note("A run draws its model once, when it starts, by these shares among the models that can run then. One that drew a plan that then filled before it started draws again among the pool&#39;s other plans, never onto OpenRouter; a run that started keeps its model."),
                  id_="p-wm2-pools", end=btn("Change a pool", "", "edit"))
    plans = wcard("Plans and the key", wt([("", 0), ("Plan", 0), ("Use", 0), ("Resets", 0)], [
        [mark("fix"), "Claude Max " + code("claude-team"), "needs signing in again since 15:31; last read 15:20: 5 hours 38%, week 61%", "5 hours 17:10, week Mon 00:00"],
        ["", "ChatGPT Pro " + code("chatgpt-main"), "reports no window; a limit shows when one is met, none today", "said when met"],
        ["", "Google AI Ultra " + code("ultra-main"), "44% of its month", "1 Jan"],
        ["", "OpenRouter key", "$31.60 of $50.00 left this month, read 15:30 without a call; $15.04 of the $25.00 day cap paid", "the key: 1 Jan; the cap: 00:00 UTC"]]) +
        note("Each in its own unit: a plan&#39;s window, the key&#39;s dollars. They are never added up."),
        id_="p-wm2-plans", end='<a class="link" href="#">Connections</a>')
    rows = [["claude-sonnet-5-5", "strong", "118", "81%", "70%", "on a plan", "$1.10"], ["gpt-6.2-sol", "strong", "64", "76%", "61%", "on a plan", "$0.96"],
            ["gemini-4-neon", "strong", "30", "70%", "55%", "on a plan", "$0.84"], ["qwen3-coder", "strong", "29", "58%", "41%", "$0.94", "$0.94"],
            ["claude-haiku-5-5", "light", "203", "88%", "84%", "on a plan", "$0.21"], ["deepseek-v3.2", "light", "120", "82%", "77%", "$0.09", "$0.09"],
            ['<span class="muted">gpt-6-luna</span>', '<span class="muted">light</span>', '<span class="muted">6</span>', '<span class="muted">too few to compare</span>', "", "", ""],
            ["claude-opus-5-5", "review", "35", "", "", "on a plan", "$0.48 a review"]]
    cmp_ = wcard("Compared by what they delivered, 30 days", wt([("Model", 0), ("Pool or role", 0), ("Runs", 1), ("Merged", 1), ("First pass", 1), ("Paid per merged change", 1), ("At list price", 1)], rows) +
                 note("List price is what every draw has, so models compare on it. Paid is what was billed: nothing on a plan."), id_="p-wm2-compare")
    advice = wcard("pi&#39;s advice", f"""<div class="wf-rec">{pi_avatar("sm")}<div><b>Draw OpenRouter less in strong.</b> qwen3-coder merges 58% at $0.94 paid a change; the plans&#39; models merge 70 to 81% and bill nothing. Lower its weight from 1 to none, or keep it for when the plans are full. The same work went to each by the pool&#39;s draw, so the numbers compare.</div></div>
  <p class="wf-sys__l">Advice only: nothing changes unless you make the change yourself.</p>""", id_="p-wm2-advice")
    cool = wcard("Cooling down", f"""<ul class="wl2s"><li class="wl2">{sm("clock")}<span><b>openai/gpt-6-luna</b><small>ChatGPT Pro rate limited it at 15:30; cools down until 15:40. light leaves it out of new draws until then.</small></span><span>{btn("Clear cooldown", "")}</span></li></ul>""",
                 id_="p-wm2-cool")
    roles = wcard("Who does what", props([("strong", "a pool: " + pool_shares("strong")), ("light", "a pool: " + pool_shares("light")),
                                          ("review", code("claude-opus-5-5") + " on Claude Max, one model: 3 reviews wait while it needs signing in again")]), id_="p-wm2-roles")
    inner = (head("Models", "Which model does what, and which delivers") + subtabs(SYSTEM_TABS["Spend"], "Models", "Spend views") + pools +
             f'<div class="wf-cols"><div class="wf-stack">{cmp_}{advice}</div><div class="wf-stack">{plans}{cool}{roles}</div></div>')
    return wshell("Spend", ["System", "Spend", "Models"], inner)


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
    backup = wcard("Backup", f'<p class="wf-say">Back up now runs the checked backup on mini1. It stops the services while it copies, and the preview says how long. The last one was checked on 7 Dec.</p><div class="tk__acts">{btn("Back up now", "", "box")}{btn("Restore", "ghost", "rerun")}</div>' + fold("Or in a terminal", '<p class="wf-sys__l"><code class="wf-mono">pi-dispatch backup &lt;folder&gt;</code>, planned by #1322</p>', sub=""), id_="p-wse-backup")
    inner = (head("Settings", "Everything is set here. No page sends you to a file, a variable or a command.") +
             f'<div class="st"><nav class="st__nav" aria-label="Settings">{sn}</nav><div class="wf-stack">{general}{notif}{integ}{conn}{backup}</div></div>')
    return wshell("Settings", ["System", "Settings"], inner)


# ---------------------------------------------------------------- WorkIssues
ISSUES = [
    (1232, "Requests that say what they block and recommend, a council first", "WorkTask, WorkHome, WorkBoard"),
    (1239, "Show the whole request to the person who decides", "WorkNeedsYou, WorkTask, WorkRequests"),
    (1240, "A project council: advise and shadow", "WorkCouncil, WorkTask (Council), WorkRequests (With the council, Settled)"),
    (1241, "Council decide mode after a proven shadow", "WorkProjectSettings (Let the council decide), WorkCouncil (Settled)"),
    (1242, "Council settings per project, with decision notes", "WorkProjectSettings (Council), WorkAssistant (its mandate), WorkAutomationEdit (When it asks)"),
    (1263, "A starter's desk reads issue text, read only", "WorkResident (What it gets: Forge read)"),
    (1264, "OAuth-only MCP servers through a broker on the host", "WorkSettings (Integrations: HubSpot)"),
    (1265, "Create the GitHub App from the browser", "WorkFirstRun, WorkSettings (Connections)"),
    (1266, "Talk to a resident from the console", "WorkResident (Messages), WorkAutomations (Message it)"),
    (1267, "The four setup cards' own pages", "WorkFirstRun: setup becomes three steps on Home"),
    (1268, "Workflow dispatchers' child jobs and proposals", "WorkWatchLearn (What it would change, and Wake only its own workflow: tiles until then; How it runs, whose steps start no job yet), WorkAutomations (release-watch, opened)"),
    (1271, "Runs: a Kept pages tab", "WorkRuns (its tab)"),
    (1274, "Roadmap item reads: measure each forge", "WorkRoadmapItem (Its parent and parts: what each forge gives)"),
    (1293, "Manage everything in the browser", "WorkSettings, WorkSecurity (switches, not variables), WorkFleet (Upgrade)"),
    (1301, "Roadmap: a GitLab task's parent", "WorkRoadmapItem (Its parent and parts)"),
    (1308, "Run outcomes: pull request, checks, merge, after", "WorkOutcomes, WorkRun (Outcome), WorkRuns, WorkSpend, WorkProject"),
    (1309, "Work items: a board of work in flight, follow-ups", "WorkBoard, WorkHome, WorkTask, WorkShell (lanes), WorkAutomation and WorkAutomationEdit (Follow-ups)"),
    (1310, "Delivery chain: a goal into issues, a review, the chain", "WorkGoal, WorkRoadmap (from a plan), WorkRun and WorkBoard (what a second agent found), WorkAutomation and WorkAutomationEdit (The chain)"),
    (1311, "Credentials: a model relay, tokens that end with the job", "WorkCredentials, WorkRun (What the agent could read), WorkAutomation"),
    (1312, "Metrics for outside dashboards", "WorkSpend (For your dashboards)"),
    (1313, "Models compared by delivered work, with advice", "WorkModels"),
    (1314, "Zero touch: a drafted fix, tried on kept runs", "WorkZeroTouch, WorkRuns (Questions runs keep asking)"),
    (1315, "Merge grants: risk classes from the changed paths", "WorkMerging, WorkAutomation (Merging, by what a change touches)"),
    (1316, "Watch: health targets per project", "WorkProject (Health), WorkProjectSettings (Health targets), WorkProjects"),
    (1317, "Project knowledge: answers with sources, notes to adopt", "WorkKnowledge, WorkProject (What api knows)"),
    (1318, "Portfolio manager: delivered work and item cost", "WorkSpend (By project)"),
    (1319, "A change that spans repositories, as one piece of work", "WorkBoard (2 parts), WorkProjects"),
    (1320, "Agents other than pi: a guarantee table", "WorkAutomation (What its jobs hold: the agent)"),
    (1321, "Fleet: route by venue and host labels", "WorkFleet (labels), WorkAutomation (Where)"),
    (1322, "Backup and restore as checked commands", "WorkSettings (Backup now and Restore, the command folded)"),
    (1323, "Integrations in one Confirm", "WorkIntegrations, WorkSettings (Integrations)"),
    (1324, "Starters: upgrade and roll back", "WorkAutomations (Applied here, the upgrade&#39;s preview, Roll back, From a folder or GitHub)"),
    (1325, "Show less until it is needed", "WorkShell (marks, help, rules) and every card; WorkEventCheck (What it would meet now), WorkAutomations (Never takes effect); one layout, so no Simple or Full"),
    (1326, "Notifications to a phone", "WorkSettings (Notifications)"),
    (1327, "Delivered work, the loop", "WorkOutcomes (What it learned), WorkSpend, WorkProject"),
    (1328, "Project views: board, table, timeline, matrix", "WorkViews, WorkProject (Views, its tabs)"),
    (1329, "A custom view an agent draws, sealed", "WorkProject (Retry storm map)"),
    (1336, "Start now for a dated or held job", "WorkBoard (Tidy the site folder), WorkFleet"),
    (1337, "Clear a model's cooldown", "WorkModels (Cooling down)"),
    (1338, "size-never-fits: the size and the limit", "WorkFleet (In line)"),
    (1339, "newer-release: what is newer", "WorkFleet (mini2)"),
    (1352, "Work first", "Every card"),
    (1355, "Steps a skill declares in its SKILL.md", "WorkSkills, WorkAutomation (Inside Build), WorkTask, WorkRun, WorkFlowsMap (possible calls), WorkProject"),
    (1356, "Build 1: the one shell and Home", "WorkShell, WorkConfirm, WorkLive, WorkNeedsYou, WorkHome, WorkRunTimeline, WorkMap"),
    (1357, "Build 2: Tasks, the task page and the council", "WorkBoard, WorkRequests, WorkTask, WorkCouncil"),
    (1358, "Build 3: New task, on any forge or none", "WorkNewTask"),
    (1359, "Build 4: Automations", "WorkAutomations, WorkEventCheck, WorkAutomation, WorkAutomationHistory, WorkAutomationEdit, WorkResident, WorkResidentEdit, WorkWatchLearn, WorkFlowsMap"),
    (1360, "Build 5: System &gt; Runs, a live attempt, kept pages and sandboxes", "WorkSystem, WorkRuns, WorkRun, WorkRunLive, WorkRunActions, WorkKeptPage, WorkSandboxes"),
    (1361, "Build 6: System &gt; Fleet and Spend", "WorkFleet, WorkJobs, WorkHost, WorkHostSettings, WorkHostAdd, WorkHostRetire, WorkUpgrade, WorkSpend, WorkSpendViews, WorkModels, WorkModelsEdit"),
    (1362, "Build 7: Settings, sign-in and error pages", "WorkSettings, WorkSettingsEdit, WorkConnectionsEdit, WorkSecurity, WorkSignIn"),
    (1363, "Build 8: Projects, roadmaps and lists", "WorkProjects, WorkProject, WorkProjectSettings, WorkRoadmap, WorkRoadmapItem, WorkRoadmapRun, WorkTimeline, WorkLists"),
    (1364, "Build 9: the Assistant", "WorkAssistant"),
    (1365, "Build 10: the first run", "WorkFirstRun, WorkSetup"),
    (1366, "Build 11: remove the old layout", "deletes design/legacy"),
    (1394, "Named locks: deploy jobs on one test stack never overlap", "WorkLocks, WorkJobs (Held and delayed), WorkRunLive (Waiting for a lock), WorkAutomationEdit (One at a time with)"),
    (1405, "Requests show images the attempt kept, inside their details", "WorkNeedsYou (More from pi), WorkTask (Details)"),
    (1416, "Network: see what the egress proxy refused, and allow or block a host per scope", "WorkNetwork, WorkAutomationEdit (May reach), WorkProjectSettings (Network), WorkConnectionsEdit"),
    (1456, "No limit: an automation&#39;s own turn limit and dollar cap lifted, a mixed pool included", "WorkAutomationEdit (Turns, On OpenRouter, On a plan), WorkConfirm (No limit), WorkNewTask, WorkRun (With No limit), WorkSettingsEdit (maxTurns)"),
    (1457, "Costs in a mixed model pool: paid and plan use apart, the pool before its draw", "WorkModels, WorkModelsEdit, WorkSpend, WorkSpendViews, WorkConfirm, WorkRunActions, WorkHome, WorkBoard, WorkTask, WorkRun"),
    (1462, "Needs you on automation pages: the same items, filtered, one home each", "WorkAutomation (Needs you), WorkAutomations, WorkResident, WorkWatchLearn, WorkNeedsYou (Where it shows)"),
    (1470, "To do: what only a person can do outside pi-dispatch, such as buying a part", "WorkNeedsYou (To do), WorkHome, WorkBoard, WorkRequests, WorkTask (its states)"),
    (1476, "Home: the run timeline back on the page, what ran and what is next, per project", "WorkHome (What ran, and what is next), WorkRunTimeline"),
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
@media (max-width: 1180px) {
  .wf-cols--even, .pcs, .mcs { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .cr li { grid-template-columns: minmax(0, 1fr); }
  .st { grid-template-columns: minmax(0, 1fr); }
  .st__nav { display: flex; overflow-x: auto; }
  .wl2 { grid-template-columns: 18px minmax(0, 1fr); }
  .wl2 > span:last-child { grid-column: 2; }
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
- **Tabs**: Overview, Board, Roadmap, Timeline, a view the project made (Exports migration), Skills (WorkSkills), Settings.
- **Goal**: how much of it is done and how much slack is left, and what is on its path.
- **Board** (#1309): the five lanes and Done with how many tasks of api stand in each, the first ones by name; a name opens the task, a lane's name and Open the board open Tasks on api. A viewer reads references, no titles.
- **How work runs in api**: each automation of the project with its own chain, and how many steps its skill declares in its SKILL.md in acme/api (#1355), or that it declares none.
- **Delivered, last 30 days** (#1308): merged, first pass, time to merge, cost per merged change, reverted.
- **Views** (#1328, #1329): the board, a table the project shaped, and a view pi drew in a sealed frame. New view, or ask pi to propose one.
- **Health** (#1316): each target, its last value, since when it is off, and the issue filed for it; the repair in shadow, which starts nothing.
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
- **Tabs**: Runs, Outcomes (#1308), Zero touch, Kept pages (#1271). Sandboxes shows once one is kept.
- **Every attempt**: a status mark (#1325), the run, its task by title, what started it, the machine, how long, the cost (a running one shows its limit, and what it spent once it ends) and a relative time. Filter to what needs you or what failed.
- **Delivered, last 7 days** (#1308).
- **Questions runs keep asking** (#1314): a group a person named, how often, a sentence drafted by a run for the automation's instructions, Try on kept runs, Add to instructions.

**Panels.** `p-wrs-list`, `p-wrs-delivered`, `p-wrs-asks`.

**The server provides.** Run records with their tasks; outcome records (#1308); Zero touch's question groups and a drafted fix (#1314).

**Why it works this way.** Runs is the log for when you want it. Each task's own story is where its attempts usually get read.

{FIX}
""",
"WorkRun": f"""One attempt on a task: its outcome, what pi did, what the agent could read, and the machinery folded.

{P2}

**How a person uses it.**
- **Outcome** (#1308): the change, the pull request, checks at the head, review, delivery and first pass, each with "not read yet" where that is the truth. Merge is a person's.
- **The review** (`p-wr-review`, #1310), on an automation that has one: a second agent read the change once its checks had passed, once for each head, so a red build costs no review. Its verdict and the head it was given for; when; its run and its cost against its own cap; and what it found, 10 at most, a key and one line each, which can stand under an approval too. Nothing of it is posted on the forge, and an approval merges nothing. Where the automation holds a merge grant, the grant's review and this one are the same review, once a head: here the skill `review`, at most $0.30, on the Merging tab as WorkMerging draws it.
- **The review in its other states** (`p-wr-review-states`): rejected, where the findings go back to the job as a follow-up with the cause review, counting toward the same 3 tries; the same keys twice, which come to a person; a job image from before findings, whose verdict stands alone and sends nothing back; waiting for its checks, or for two looks at the same head where a repository has none; not reviewed, which is no rejection; follow-ups off; a viewer, who reads the word and how many; no review, with the way to add one.
- **This work** (#1309): the task's pull request (open, a draft, merged or closed, and whether it is the job's own), its head's checks, its review (approved, changes requested, none, or not known), whether it merges cleanly (clean, a conflict, or not known yet), what every run on the task cost, and each run with why it started and how it ended. A run's cause reads: the first run, an answer, an approval's deadline, a comment, a follow-up, a review (#1310 takes it past the merge grant; today it reads a merge review), the roadmap's drive. Under it, when the task was last looked at, or what stands instead, each saying what brings it back: not looked at yet, its forge refused the last look, not followed (as many tasks are followed as the bounds allow), or no longer followed (nothing moved on it for 7 days). Review and merging read not known on this forge yet where a forge's reads were not measured. A work record the console could not read, or one a newer release wrote, says so and marks the page. A viewer sees it as an operator does; the checks' names are never shown. When the attempt's own pull request is the task's, Outcome says the same of it; This work is the task's across every run and pull request.
- **What pi did**: the steps the skill declares at the commit this run pinned (#1355), each with the skill it calls, which everyone reads, and with pi's own note, which only operators read, and the transcript folded. A skill that declares no steps shows the phases pi names instead, to operators only, and the calls guessed from its text, marked possible.
- **What the agent could read** (#1311): the model key's custody, the forge token's scope and end, other secrets.
- **The side**: the task, the attempt, what started it, time, turns taken of its limit, cost, and follow-ups (#1309). A run whose automation has **No limit** (#1456, `p-wr-nolimit`) shows the turns it took with no "of", and what can still stop it: No limit lifts only the automation's own turn limit and dollar cap, so the deployment's cap for one run (`PI_MAX_COST_USD`) still applies wherever it is set, and the page says so. Under the hood folds the machine, model, what it loaded and its session.

**Panels.** `p-wr-outcome`, `p-wr-review`, `p-wr-work`, `p-wr-did`, `p-wr-could`, `p-wr-props`, `p-wr-nolimit`, `p-wr-review-states`.

**The server provides.** The run record, its outcome record (#1308), its credentials key (#1311), the work record (#1309): its runs, pull request, checks, review, whether it merges and its follow-ups; a review's verdict and findings (#1310), which the job image has to declare.

**Why it works this way.** "Did it deliver?" comes before "how did it run?".

**Added for #1310.** The review, from the carry-over list. It comes after the checks, also under a merge grant, as the owner accepted on 9 Dec and said again on 15 Dec; until then the grant's review runs before them. A rejection with no finding sends nothing back, since nothing in it says what to fix.

**Added for #1456.** Turns on the side, and a run with No limit, in the words the owner decided on 15 Dec: No limit is never "no dollar cap at all" where the deployment sets one.

{FIX} The run gh-4c2e is sample data.
""",
"WorkAutomation": f"""One automation: its sentence and switch, what needs you from it, its chain, what applies to its jobs, merging by risk, delivered work, follow-ups and what its jobs hold.

{P2}

**How a person uses it.**
- **Needs you** (#1462): first, and only when something waits. The Needs you item Home, the board and a task draw (WorkNeedsYou), filtered to this automation, as rows: the most urgent first, at most 3, then Its tasks for the rest. Here web#415's approval. A task's request has its home on its task, where it shows in full; an automation's own request (a stop after failures, an always-on automation's question) has its home here. Answering here settles it on Home and the board.
- **Its chain** (#1310): the boxes this automation sets (here plan, build, checks, review, repair, land), each with how it is set and, over 30 days, how many passed it and how many went to a person. Each "went to you" opens Its tasks with those tasks, the waiting ones first. A step that is off, unset or in shadow, so does nothing yet, is dashed. Another automation has another chain.
- **Inside Build** (#1355): the steps frontend-fix declares under `steps:` in its SKILL.md on acme/web's main, each with its id and the skill it calls. They are the repository's, read at the commit each job pins; Skills in web opens the project's Skills view.
- **What applies to its jobs** (#1325): every bound in the order pi-dispatch checks it, each linked to where it is changed. The first that would hold a job now is marked; here none.
- **Merging, by what a change touches** (#1315): risk classes from the changed paths, each with its shadow record.
- **Delivered** (#1308), **What its jobs hold** (#1311) and the agent with its guarantees (#1320).
- **Follow-ups** (#1309): on unless the project opts out in its Settings, and what on means for a person who never opened the form: each is a paid run that starts by itself, how many at most and what they come to in all. What they act on (failed checks, merge conflicts), how many tries a pull request gets, what each may cost and what one task may cost in all, what they did in 30 days, and the four reasons they stop and hand the task to a person, each with the word its record keeps. Change opens the Edit tab (WorkAutomationEdit); Put in shadow records what they would send and sends nothing, and Turn off does neither: both apply at once, with an Undo, for they only stop new runs, and the card says which they are. In shadow or off the button is Turn on, which shows what it may cost first. GitHub and Forgejo only: on GitLab and Azure DevOps they stay in shadow until each forge's checks are measured.

**Panels.** `p-wa1-you`, `p-wa1-chain`, `p-wa1-applies`, `p-wa1-merge`, `p-wa1-delivered`, `p-wa1-follow`, `p-wa1-hold`.

**The server provides.** The trigger, the requests that wait from its tasks and on it, its work records and outcomes, the bounds the worker checks (triggers, scoped limits, windows, models, pause windows), the merge grant's classes and shadow record, and which live hosts can run it (#1321).

**Why it works this way.** A person reads an automation as a sentence first, then what it delivers, then what limits it.

**Added for #1309.** The follow-up settings and their stop reasons, from the carry-over list. Follow-ups read On, as the owner decided on 9 Dec; the card drew them in shadow before.

**Added for #1462.** Needs you at the top, and the counts that went to a person as links, as the owner asked on 14 Dec.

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
- **Four numbers**: today, the last 7 days, merged in them, and cost per merged change (#1308).
- **The last 7 days, by day**: spend as bars, with the merged count under each day.
- **By project** (#1318): spend against allocation, merged, cost per merged change, Now and Next on the roadmap, and item cost as median and p80, or not known.
- **For your dashboards** (#1312): the JSON reads and the metrics file.

**Panels.** `p-wsp-top`, `p-wsp-days`, `p-wsp-projects`, `p-wsp-export`.

**The server provides.** The cost fold, outcome records (#1308), the portfolio snapshot (#1318).

**Why it works this way.** Spend means more next to what it bought.

{FIX}
""",
"WorkModels": f"""Spend > Models: the pools that mix plans and OpenRouter, each plan's use and the key's dollars, how each model delivers, pi's advice, and cooldowns a person can clear.

{P2}

**How a person uses it.**
- **Pools**: each pool's models with the plan or key each runs on, its share, its share now that one cannot run, what it can do now, and its draws. A run draws once, when it starts; a model that cannot run is left out and the rest keep their shares.
- **Plans and the key**: each plan in its own unit (Claude Max's 5 hours and week, ChatGPT Pro's limit when met, Google AI Ultra's month) and the OpenRouter key in dollars, with resets. Never added up.
- **Compared by what they delivered** (#1313): runs, merged, first pass, paid per merged change (nothing on a plan) and list price per merged change, which every draw has. Too few runs are greyed and not compared.
- **pi's advice**: the numbers behind it, and that it changes nothing.
- **Cooling down** (#1337): why, until when, what it leaves out, and Clear cooldown.
- **Who does what**: the pools and the one-model roles.

**Panels.** `p-wm2-pools`, `p-wm2-compare`, `p-wm2-advice`, `p-wm2-plans`, `p-wm2-cool`, `p-wm2-roles`.

**The server provides.** Random pools with their weights and checks (docs/model-failover.md), subscription windows and the OpenRouter key's free read (docs/subscription-auth.md), outcomes by model (#1313), model roles, cooldowns (#1337).

{FIX}
""",
"WorkSettings": f"""System > Settings: every setting as a control, with notifications, integrations, connections and backup.

{P2}

**How a person uses it.**
- **Sections** on the left: General, Notifications, Integrations, Connections, Access, Secrets, Updates, Backup, Audit log.
- **General** (#1325, #1293): the default view, relative times, live transcripts and update looks as switches, never variables.
- **Notifications** (#1326): the hook script each host runs on a failure or when a person is needed, and its last results. pi-dispatch ships no transport.
- **Integrations** (#1323, #1264): known tools added in one Confirm; OAuth tools through the host's broker.
- **Connections** (#1265): the GitHub App made in the browser, GitLab through a token, Forgejo and Azure DevOps to connect, and folders with no forge, whose tasks pi-dispatch keeps itself.
- **Backup** (#1322): Back up now and Restore as buttons that run the checked commands on the host; the preview says the services stop while it copies.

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
    ("WorkProjects", 1100, 1440, "Projects as cards: goal, lanes, delivered, spend, health", "Projects", projects_page),
    ("WorkProject", 1500, 1440, "A project's Overview: goal, board, delivered, health, knowledge, council, views", "Project api", project_page),
    ("WorkSkills", 1200, 1440, "A project's skills and the steps each declares in its SKILL.md", "Project web, Skills", skills_page),
    ("WorkRuns", 1000, 1440, "Runs: every attempt with a status mark, delivered work, a drafted fix", "Runs", runs_page),
    ("WorkRun", 1200, 1440, "One attempt: outcome, what pi did, what the agent could read", "Attempt gh-4c2e", run_page),
    ("WorkAutomation", 1400, 1440, "One automation: its chain, what applies, merging by risk, delivered", "Fix frontend issues", automation_page),
    ("WorkFleet", 1000, 1440, "Fleet: machines with labels and versions, what is in line and its lever", "Fleet", fleet_page),
    ("WorkSpend", 1000, 1440, "Spend: what it cost and what it delivered, by day and project", "Spend", spend_page),
    ("WorkModels", 1100, 1440, "Pools of plans and OpenRouter, each plan's use, models compared by delivered work", "Models", models_page),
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
