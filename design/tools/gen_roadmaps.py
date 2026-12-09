"""Roadmaps per project (#1254), proposed: an AI flow keeps the order of a project's work in lanes, pi-dispatch hands it
the facts, judges its plan, keeps and shows the roadmap, turns bigger changes into requests (#1238, #1232), and can
drive runs from the Now lane.

Cards:
- RoadmapPage: a project's roadmap: goals, the Now, Next and Later lanes, what changed and why, what waits for you,
  drive's state.
- RoadmapUpdate: one update's run page: what the flow read, its plan, the judge's checks, and each change's result.
- RoadmapSettings: the project's roadmap settings: mode, goals, what the flow may change alone, cadence, limits, the
  forge mirror, drive and its shadow record.
- RoadmapContract: the flow's contract: the snapshot it reads, the plan it writes, the bounds and refusals, and the
  pinned issue it mirrors to.
- RoadmapElsewhere: Overview's Now per project, and the fleet chat reading and changing a roadmap.
- RoadmapPhone: a roadmap at 390px.
- RoadmapStates: every state a roadmap can be in.
- RoadmapLists: the central lists (Projects > Lists): a roadmap across projects, its lanes, the note of a project that
  left it, what it says and what changed.

The split follows the portfolio manager (docs/portfolio-manager.md): the judgement is the flow's; pi-dispatch supplies
the facts and enforces the bounds. Issue titles are forge text: operators read them, escaped; viewers see refs."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_fleet_chat import me, it, tool, CSS as FC_CSS


def readme(name, text_):
    open(f"{ROOT}/{name}/README.md", "w").write(text_.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text_):
    return f'<span class="rm-st tone-{tone}">{sm(glyph)}<span>{text_}</span></span>'


def project_tabs(active):
    return section_tabs("Project views", PROJECT_TABS, active).replace('class="tabs section-tabs"', 'class="tabs section-tabs rm-tabs"')


LEGEND = (f'<p class="rm-legend"><span><b>Title</b>: from the issue</span><span class="rm-why">{sm("edit")}the flow&#39;s reason</span>'
          f'<span class="rm-fact">{sm("shield")}pi-dispatch&#39;s facts</span><span>{sm("flag")}pinned by you</span></p>')

GOALS = "Stable exports for the billing launch on 15 Jan.\nSecurity fixes first.\nKeep the v1 API until February."

# ref, repo, title (forge text), why (the flow), status (tone, glyph, words), fact (pi-dispatch), pinned
NOW = [
    ("acme/api#131", "Export limit: per API key or per account?", "Billing&#39;s launch needs exports; the fix waits on your answer.",
     ("parked", "parked", "waits for you: gh-2f6a"), "similar runs $0.80 to $2.10; $0.42 spent", False),
    ("acme/api#158", "Rotate the staging key before the release", "Security first, in your goals.",
     ("ok", "pr", "PR #162, checks green, waits for review"), "$1.40 spent", False),
]
NEXT = [
    ("acme/api#163", "Retry exports on HTTP 429", "Run gh-5d02 failed on a 429, and the launch needs exports.",
     ("idle", "play", "starts when a Now slot frees"), "similar runs $0.60 to $1.50", False),
    ("acme/sdk-js#41", "Handle 429 in the JS client", "Pairs with #163: the client should back off too.",
     ("idle", "minus", "open 12 days"), "similar runs $0.40 to $1.20", False),
    ("acme/api#147", "Cursor pagination for /exports", "The largest launch customer has 40k rows.",
     ("idle", "minus", "open 20 days"), "similar runs $1.10 to $3.00", False),
    ("acme/api#140", "Rate limit docs page", "Waits on #131&#39;s answer.",
     ("attention", "chain", "blocked by #131"), "similar runs $0.30 to $0.70", False),
    ("acme/api#155", "Keep the v1 route one more release", "Not on the launch&#39;s path; it stays in Next because you pinned it.",
     ("idle", "flag", "pinned by you"), "", True),
]
LATER = [
    ("acme/api#121", "GraphQL endpoint", "Not needed for the launch.", ("idle", "minus", "open 41 days"), "", False),
    ("acme/api#118", "Move CI to arm runners", "Saves about $12 a month; no deadline.", ("idle", "minus", "open 47 days"), "", False),
    ("acme/api#165", "Typo in the error for expired keys", "New yesterday; small.", ("idle", "plus", "added this morning"), "", False),
]
NOT_PLANNED = [("acme/api#97", "SOAP adapter", "No customer asked since June.", ("parked", "parked", "drop requested: waits for you"), "", False)]


def item(i, full=True):
    ref, title, why, (tone, glyph, status), fact, pinned = i
    pin = f'<span class="rm-pin" title="pinned by you">{sm("flag")}</span>' if pinned else ""
    fact_html = f'<p class="rm-fact">{sm("shield")}<span>{fact}</span></p>' if fact and full else ""
    why_html = f'<p class="rm-why">{sm("edit")}<span class="rq-text">{why}</span></p>' if full else ""
    return (f'<li class="rm-item"><p class="rm-item__top"><a class="link code" href="#">{ref}</a>{pin}</p>'
            f'<p class="rm-item__t">{title}</p>{why_html}<p class="rm-item__s">{line(tone, glyph, status)}</p>{fact_html}</li>')


def lane(name, items, sub, tone, id_, full=True):
    return (f'<section class="rm-lane rm-lane--{tone}" aria-labelledby="{id_}"><p class="rm-lane__h"><b id="{id_}">{name}</b><span>{sub}</span></p>'
            f'<ol class="rm-items">{"".join(item(i, full) for i in items)}</ol></section>')


def goals_card(id_="p-roadmap-goals"):
    g = "".join(f"<li>{E(x)}</li>" for x in GOALS.split("\n"))
    return card("Goals", f'<ol class="rm-goals">{g}</ol><p class="rq-note">Written by you; the flow steers by them and may only propose a change.</p>',
                sub="yours", id_=id_, end=btn("Edit", "ghost", "edit"))


CHANGES = [
    ("ok", "done", "Applied", "acme/api#163, Later to Next", "Run gh-5d02 failed on a 429, and the launch needs exports."),
    ("ok", "done", "Applied", "acme/api#121, Next to Later", "Not needed for the launch."),
    ("ok", "done", "Applied", "acme/api#165, added to Later", "New yesterday; small."),
    ("parked", "parked", "Request", "acme/api#97, drop", "No customer asked since June."),
    ("parked", "parked", "Request", "acme/api#163 into Now when #158 merges", "It is first in Next, and the launch is in 40 days."),
    ("attention", "refused", "Refused", "acme/api#155, Next to Later", "Pinned by you; it stays where you put it."),
]


def changes_card(id_="p-roadmap-changes"):
    rows = "".join(f'<li class="rm-ch">{line(t, g, w)}<span class="rm-ch__w"><b>{what}</b><span class="rm-why">{sm("edit")}<span class="rq-text">{why}</span></span></span></li>'
                   for t, g, w, what, why in CHANGES)
    return card("What changed this morning", f'<ul class="rm-chs">{rows}</ul><p class="rq-note">Update <a class="link code" href="#">gh-r7a1</a> at 06:12 UTC, $0.07. Requests go to Parked, where api&#39;s council or you settle them.</p>',
                id_=id_)


WAITING = [("acme/api#97", "Drop the SOAP adapter", "council split", "Decide"),
           ("acme/api#163", "Into Now when #158 merges", "recommended: yes", "Decide")]


def waiting_card(id_="p-roadmap-waiting"):
    rows = "".join(f'<li class="rq-row"><span class="rq-row__t">{line("parked", "parked", code(ref))}<b>{w}</b></span>'
                   f'<span class="rq-row__m">{m}</span><span class="rq-row__a">{btn(a, "answer", "parked")}</span></li>' for ref, w, m, a in WAITING)
    return card("Waiting for you", f'<ul class="rq-rows">{rows}</ul>', sub="2 roadmap requests on Parked", id_=id_)


def drive_card(id_="p-roadmap-drive"):
    body = f"""{facts([("Drive", line("idle", "eye", "Shadow: it records what it would start")),
                   ("Now", "2 of 2 slots used"),
                   ("Would start next", "acme/api#163 with trigger 4 (fix) when #158 merges"),
                   ("Shadow record", "4 starts; you started the same 4. Its bar: 10, at least 9 the same"),
                   ("This week", "$9.80 on roadmap items, of api&#39;s $28.75")], 1)}"""
    return card("Drive", body, id_=id_)


def roadmap_page():
    lanes = (lane("Now", NOW, "2 of 2", "now", "rm-l-now") + lane("Next", NEXT, "5, in order", "next", "rm-l-next")
             + lane("Later", LATER, "3", "later", "rm-l-later"))
    filt = ('<div class="seg" role="group" aria-label="Repositories"><button aria-pressed="true">All repositories</button>'
            '<button aria-pressed="false">acme/api</button><button aria-pressed="false">acme/sdk-js</button></div>')
    np_rows = "".join(item(i) for i in NOT_PLANNED)
    not_planned = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Not planned <b class="rq-cnt">1</b></span>'
                   f'<span class="rq-acc__m">dropping waits for you</span></summary><div class="rq-acc__b"><ol class="rm-items">{np_rows}</ol></div></details>')
    view = '<div class="seg" role="group" aria-label="View"><button aria-pressed="true">Lanes</button><button aria-pressed="false">Timeline</button></div>'
    board = card("Roadmap", f'<div class="rm-bar">{view}{filt}</div>{LEGEND}<div class="rm-lanes">{lanes}</div>{not_planned}', flush=False,
                 sub="keep mode, updated 06:12 UTC", id_="p-roadmap-lanes", end=btn("Update now", "", "rerun"))
    # #1291: the board across the page's whole width, as RoadmapGantt's chart; the cards that sat beside it in a row under it.
    inner = project_tabs("Roadmap") + board + f'<div class="gt-row3">{waiting_card()}{drive_card()}{goals_card()}</div>' + changes_card()
    sub = f'<span class="rq-meta">{tag("api")}<span class="muted">acme/api and acme/sdk-js</span></span>'
    return shell_next("Projects", inner, "api", sub=sub, back="Projects", parked=2)


# ---------------------------------------------------------------- RoadmapUpdate
CHECKS = [
    ("ok", "done", "A plan", "/outbox/roadmap.json, 2.1 KB, version 1"),
    ("ok", "done", "Its basis", "names roadmap 7c1e09a4, the one in force"),
    ("ok", "done", "Every ref is an open item", "14 refs, all open on acme/api or acme/sdk-js"),
    ("ok", "done", "Pinned items stay", "except one move, refused: #155"),
    ("attention", "attention", "Moves inside the limit", "3 moves between Next and Later, the limit is 3"),
    ("parked", "parked", "Bigger changes as requests", "a drop and a move into Now became 2 requests"),
]

RESULTS = [
    ("acme/api#163", "Later", "Next", "Run gh-5d02 failed on a 429, and the launch needs exports.", ("ok", "done", "applied")),
    ("acme/api#121", "Next", "Later", "Not needed for the launch.", ("ok", "done", "applied")),
    ("acme/api#165", "none", "Later", "New yesterday; small.", ("ok", "done", "applied")),
    ("acme/api#97", "Later", "Not planned", "No customer asked since June.", ("parked", "parked", "request")),
    ("acme/api#163", "Next", "Now", "It is first in Next, and the launch is in 40 days.", ("parked", "parked", "request")),
    ("acme/api#155", "Next", "Later", "Not on the launch&#39;s path.", ("attention", "refused", "refused: pinned")),
]


def update_page():
    read = card("What it read", facts([
        ("Snapshot", "/job/roadmap.json: the roadmap in force, 14 items with their facts, goals, your decision notes"),
        ("Since the last update", "2 items closed, 1 pull request merged, 1 run failed (gh-5d02), 1 parked (gh-2f6a)"),
        ("From the forge", "the 14 items&#39; text, with its own read token, as data"),
        ("Model", code("anthropic/claude-haiku-5-5") + ", 9 turns"),
    ], 1), id_="p-update-read")
    rows = [[(code(ref), ""), (a, ""), (b, ""), (f'<span class="rq-text">{why}</span>', ""), (line(t, g, w), "")] for ref, a, b, why, (t, g, w) in RESULTS]
    res = card("The plan, change by change", table([("Item", ""), ("From", ""), ("To", ""), ("Why, says the flow", ""), ("Result", "")], rows,
                                                  caption="Roadmap changes", stack=True), flush=True, id_="p-update-changes")
    chk = "".join(f'<li class="rq-c">{line(t, g, w)}<span>{s}</span></li>' for t, g, w, s in CHECKS)
    out = banner("ok", "done", "Applied: 3 changes; 2 requests; 1 refused",
                 "Roadmap 7c1e09a4 is replaced by 2be4f710. The pinned issue acme/api#1 was updated by the flow.", small=True)
    judge = card("The judge", f'<ul class="rq-cs">{chk}</ul><div class="rq-gap">{out}</div>', sub="worker code, not a model", id_="p-update-judge")
    run = card("Run", facts([("Job", code("gh-r7a1")), ("Project", "api, keep mode"), ("Why it ran", "daily, 06:00 UTC"),
                             ("Flow", "roadmap-keeper, from /home/me/roadmaps/api"), ("Host", "mini1, " + venue("local")),
                             ("Powers", "reads the forge, writes only the pinned Roadmap issue, starts nothing"),
                             ("Took", "06:10 to 06:12 UTC, 1m 52s"), ("Cost", "$0.07 of its $0.30 cap")], 1), id_="p-update-run")
    inner = f'<div class="cols rm-two"><div class="stack">{read}{res}{judge}</div><div class="stack">{run}</div></div>'
    return shell_next("Runs", inner, 'Run <span class="rt-id">gh-r7a1</span>', sub="api&#39;s roadmap update: 3 changes applied, 2 requests, 1 refused.", back="Runs", parked=2)


# ---------------------------------------------------------------- RoadmapSettings
ALONE = [
    (True, "Reorder Next and Later", "", False),
    (True, "Move items between Next and Later", "up to 3 per update", False),
    (True, "Add new items to Later", "", False),
    (False, "Move items into or out of Now", "otherwise a request", False),
    (False, "Drop an item to Not planned", "otherwise a request", False),
    (False, "Change goals", "never: it may only propose", True),
]

NEVER = ["Close, edit or label an issue, or set a milestone: a label is a forge event that can start runs",
         "Merge or approve anything (CONST-MERGE-NEVER-AUTOMATIC)",
         "Move an item you pinned",
         "Start a run outside drive, or past the Now limit or the allocation"]


def settings_page():
    modes = "".join(f'<label class="rm-mode"><input type="radio" name="rm-mode"{" checked" if k == "keep" else ""}{" disabled" if k == "drive" else ""}>'
                    f'<span><b>{w}</b><span class="rq-note">{d}</span></span></label>'
                    for k, w, d in [("off", "Off", "no roadmap"), ("advise", "Advise", "each update is a proposal you apply"),
                                    ("keep", "Keep", "updates apply within the limits; bigger changes are requests"),
                                    ("drive", "Drive", "keep, and start runs for Now items: opens after its shadow bar (4 of 10)")])
    mode = card("Mode", f'<div class="rm-modes" role="radiogroup" aria-label="Roadmap mode">{modes}</div>', id_="p-rset-mode")
    goals = card("Goals", f"""<label class="rq-notes"><span class="rq-notes__l">What api works toward</span>
  <textarea class="textarea" rows="3">{E(GOALS)}</textarea></label>
  <div class="rq-act">{btn("Save goals", "", "done", sm=False)}{btn("Draft them with the fleet chat", "ghost", "fleet", sm=False)}</div>""", id_="p-rset-goals")
    alone = "".join(f'<li class="rq-md"><label><input type="checkbox"{" checked" if on else ""}{" disabled" if locked else ""}><span><b>{w}</b>'
                    f'{f"<span class=rq-md__d>{d}</span>" if d else ""}</span></label></li>' for on, w, d, locked in ALONE)
    may = card("What the flow may change alone", f'<ul class="rq-mds">{alone}</ul><p class="rq-note">Anything unticked becomes a request on Parked, which api&#39;s council settles when roadmap is in its mandate, else you.</p>',
               id_="p-rset-alone")
    run = card("When and how it runs", facts([
        ("Cadence", "daily at 06:00 UTC"),
        ("After events", "15 minutes after an item closes, a pull request merges, or a run fails or parks"),
        ("Limits", "Now holds 2; 3 moves per update; $0.30 an update"),
        ("Flow", "roadmap-keeper, a starter, in /home/me/roadmaps/api"),
        ("Model", code("anthropic/claude-haiku-5-5")),
        ("Forge mirror", "the pinned issue acme/api#1, written by the flow with ROADMAP_GH_TOKEN"),
        ("Drive starts with", "trigger 4, fix, as if labelled pi:fix"),
    ], 1) + f'<div class="rq-act rq-gap">{btn("Preview changes", "", "eye", sm=False)}</div>', id_="p-rset-run")
    shadow = card("Drive: shadow record", f"""<p class="kpi"><b>4 of 4</b><span>you started what drive would have</span></p>
  {meterrow("Bar", "10 starts, at least 9 the same", 0.4, "4", "10")}
  <p class="rq-note rq-gap">Switch to drive opens at the bar. Until then drive records what it would start and starts nothing.</p>""", id_="p-rset-shadow")
    never = card("Never, in any mode", '<ul class="rq-floor">' + "".join(f"<li>{sm('shield')}<span>{x}</span></li>" for x in NEVER) + "</ul>", id_="p-rset-never")
    chat = card("The fleet chat", '<ul class="rq-floor">' + "".join(f"<li>{sm(g)}<span>{x}</span></li>" for g, x in [
        ("done", "Reads the roadmap and says what is next, and why"),
        ("edit", "Moves or pins an item as your change, at once, with Undo"),
        ("parked", "Widens what the flow may do alone, or turns drive on, only on your confirm")]) + "</ul>", id_="p-rset-chat")
    inner = project_tabs("Settings") + f'<div class="cols rm-two"><div class="stack">{mode}{goals}{may}{run}</div><div class="stack">{shadow}{chat}{never}</div></div>'
    sub = f'<span class="rq-meta">{tag("api")}<span class="muted">its roadmap settings</span></span>'
    return shell_next("Projects", inner, "api", sub=sub, back="Projects", parked=2)


# ---------------------------------------------------------------- RoadmapContract
SNAPSHOT = """{
  "version": 1,
  "project": "api",
  "roadmap": "7c1e09a4c2d51b30",
  "goals": "Stable exports for the billing launch on 15 Jan. ...",
  "decisionNotes": "Keep API behaviour stable and documented. ...",
  "limits": { "now": 2, "movesPerUpdate": 3 },
  "alone": ["reorder", "next-later", "add-later"],
  "items": [
    { "ref": "acme/api#131", "lane": "now", "pinned": false,
      "runs": [{ "id": "gh-2f6a", "state": "parked" }],
      "pr": null, "spentUsd": 0.42, "similarUsd": [0.80, 2.10],
      "similarDays": [1, 3], "openDays": 9,
      "blockedBy": [], "blocks": ["acme/api#140"] }
  ]
}"""

PLAN = """{
  "version": 1,
  "basis": "7c1e09a4c2d51b30",
  "lanes": {
    "now":   ["acme/api#131", "acme/api#158"],
    "next":  ["acme/api#163", "acme/sdk-js#41", "acme/api#147",
              "acme/api#140", "acme/api#155"],
    "later": ["acme/api#121", "acme/api#118", "acme/api#165"],
    "notPlanned": [{ "ref": "acme/api#97",
                     "why": "No customer asked since June." }]
  },
  "why": {
    "acme/api#163": "Run gh-5d02 failed on a 429, and the launch needs exports."
  },
  "forecast": {
    "acme/api#163": { "start": "2026-12-08", "days": 3 }
  },
  "dependsOn": {
    "acme/sdk-js#41": ["acme/api#163"]
  },
  "goalsProposal": null
}"""

RULES = [
    ("version", "1; a newer one is refused", "version is newer than 1."),
    ("basis", "the roadmap the flow saw, 16 hex, or null for the first", "basis names 9f00e1c2, but 7c1e09a4 is in force: plan-stale."),
    ("lanes", "now, next, later, notPlanned; each ref once, an open item of the project&#39;s repositories", "lanes.next[2] is closed: acme/api#150."),
    ("why", "per ref, 1 to 140 characters, no control or format characters", "why[acme/api#163] is longer than 140 characters."),
    ("forecast", "per ref: start, a date from today on (or earlier for Now), and days, 1 to 90", "forecast[acme/api#147].days is 0."),
    ("dependsOn", "per ref: up to 8 refs on this roadmap; no cycle; the forge&#39;s own links stay and cannot be removed", "dependsOn makes a cycle: acme/api#140, acme/api#131, acme/api#140."),
    ("goalsProposal", "null, or a proposal of up to 600 characters, which becomes a request", "goalsProposal is longer than 600 characters."),
    ("anything else", "unknown keys are refused at every level", "lanes.soon is not a key."),
]

OUTCOMES = [
    ("ok", "done", "applied", "Every change was inside the limits."),
    ("attention", "attention", "clamped", "More moves than the limit: the first ones applied, in the plan&#39;s order."),
    ("parked", "parked", "requested", "A change the flow may not make alone became a request."),
    ("attention", "refused", "refused", "One change broke a rule (a pinned item): the rest applied."),
    ("failed", "failed", "plan-invalid", "The plan broke a bound: nothing applied; the refusal names it."),
    ("failed", "failed", "plan-stale", "Its basis is not the roadmap in force: a person changed it meanwhile."),
    ("attention", "clock", "plan-too-soon", "A plan sooner than 10 minutes after the last one."),
    ("idle", "minus", "plan-absent", "The job completed without a plan: the roadmap stays as it was."),
]

MIRROR = """<div class="rm-gh"><p class="rm-gh__h">{issue} <b>Roadmap</b> <span class="muted">acme/api#1 &middot; pinned</span></p>
<div class="rm-gh__b"><h3>Roadmap for api</h3><p class="muted">Kept by pi-dispatch&#39;s roadmap flow. Updated 6 Dec, 06:12 UTC.</p>
<p><b>Goals:</b> stable exports for the billing launch on 15 Jan; security fixes first; keep the v1 API until February.</p>
<h4>Now</h4><ul><li>#131 Export limit: per API key or per account? (waits for a decision)</li><li>#158 Rotate the staging key before the release (#162 in review)</li></ul>
<h4>Next</h4><ol><li>#163 Retry exports on HTTP 429</li><li>acme/sdk-js#41 Handle 429 in the JS client</li><li>#147 Cursor pagination for /exports</li><li>#140 Rate limit docs page (after #131)</li><li>#155 Keep the v1 route one more release</li></ol>
<h4>Later</h4><p>#121, #118, #165</p></div></div>"""


def contract_page():
    snap = card("What the flow reads", f'<pre class="rq-pre">{E(SNAPSHOT)}</pre><p class="rq-note">/job/roadmap.json, written by the worker. Its only text is your goals and decision notes; the flow reads issue text itself, as data.</p>',
                sub="/job/roadmap.json", id_="p-rc-snapshot")
    plan = card("What the flow writes", f'<pre class="rq-pre">{E(PLAN)}</pre><p class="rq-note">/outbox/roadmap.json, collected after the job completes, then judged.</p>',
                sub="/outbox/roadmap.json", id_="p-rc-plan")
    rules = card("Bounds and refusals", table([("Field", ""), ("Bound", ""), ("What a refusal says", "")],
                                              [[(code(f), ""), (b, ""), (f'<span class="rq-text">{s}</span>', "")] for f, b, s in RULES],
                                              caption="Roadmap plan bounds", stack=True), flush=True, id_="p-rc-rules")
    outs = card("What an update can record", table([("Outcome", ""), ("What it means", "")],
                                                   [[(line(t, g, code(w)), "rq-oname"), (s, "")] for t, g, w, s in OUTCOMES],
                                                   caption="Roadmap outcomes", stack=True), flush=True, id_="p-rc-outcomes")
    mirror = card("On the forge", MIRROR.replace("{issue}", sm("issue")) + '<p class="rq-note">The flow writes this one issue with its report token, as the portfolio manager writes its report. pi-dispatch&#39;s store stays the truth; the issue is a copy anyone on the forge can read.</p>',
                  sub="the pinned issue", id_="p-rc-mirror")
    inner = f'<div class="cols rm-two"><div class="stack">{snap}{plan}</div><div class="stack">{mirror}</div></div><div class="stack">{rules}{outs}</div>'
    return shell_next("Projects", inner, "How a roadmap flow works", sub="The contract between the flow and pi-dispatch, from #1254", back="Projects", parked=2)


# ---------------------------------------------------------------- RoadmapElsewhere
NOW_ALL = [
    ("api", [("acme/api#131", "parked", "parked", "waits for you"), ("acme/api#158", "ok", "pr", "PR #162 in review")]),
    ("web", [("acme/web#415", "parked", "parked", "waits for you"), ("acme/web#520", "running", "running", "running gh-8d14")]),
    ("billing", [("acme/billing#261", "running", "running", "running gh-3c90")]),
]


def overview_card():
    rows = "".join(f'<li class="rm-ov"><span class="rm-ov__p">{tag(p)}<a class="link" href="#">Roadmap</a></span><ul>'
                   + "".join(f'<li>{code(r)}{line(t, g, w)}</li>' for r, t, g, w in its) + "</ul></li>" for p, its in NOW_ALL)
    return card("Now on each project", f'<ul class="rm-ovs">{rows}</ul><p class="rq-note">From each project&#39;s roadmap. 2 roadmap requests wait for you on Parked.</p>',
                sub="on Home", id_="p-rel-overview")


def chat_card():
    drive = confirm("safe", "Drive web&#39;s roadmap, in shadow first", [
        "web&#39;s roadmap records which Now item it would start, with trigger 2 (fix), and starts nothing yet.",
        "At its bar (10 starts, at least 9 the same as yours) you can switch it to start runs, within web&#39;s allocation and its Now limit of 2.",
        "Audited as <b>roadmap-mode</b>, by you, from the fleet chat.",
    ], "Back to keep", "Drive in shadow")
    msgs = "".join([
        me("what&#39;s next on api?", "09:12"),
        it(f"<p>Now: {code('acme/api#131')}, which waits for your answer on the export limit, and {code('acme/api#158')}, whose PR #162 waits for review.</p>"
           f"<p>Next up is {code('acme/api#163')}, Retry exports on HTTP 429. The roadmap moved it up this morning because gh-5d02 failed on a 429.</p>",
           "09:12", "$0.004 · 1 tool call · 2s", tool("Read the roadmap", "dispatch_roadmap", link="api"), secs=2),
        me("put #147 above #163", "09:13"),
        it(f"<p>Done, as your change: {code('acme/api#147')} is first in Next and pinned there, so the flow will not move it. {btn('Undo', 'ghost')}</p>",
           "09:13", "$0.002 · 1 tool call · 1s", tool("Move an item", "dispatch_roadmap_move", link="api"), secs=1),
        me("let the roadmap start runs on web", "09:14"),
        it("<p>That lets pi-dispatch start paid runs for web on its own, so it needs your confirm, and it starts in shadow:</p>" + drive,
           "09:14", "$0.003 · 1 tool call · 2s", tool("Preview drive", "dispatch_roadmap_mode", link="web"), secs=2),
    ])
    return card("Fleet chat", f'<ol class="fc-thread">{msgs}</ol>', sub="reads and changes roadmaps", id_="p-rel-chat")


def elsewhere_page():
    inner = f'<div class="cols rm-two"><div class="stack">{chat_card()}</div><div class="stack">{overview_card()}</div></div>'
    return shell_next("Home", inner, "Roadmaps elsewhere", sub="Now per project on Home, and the fleet chat reading and changing a roadmap", parked=2)


# ---------------------------------------------------------------- RoadmapPhone
def phone_page():
    now = lane("Now", NOW, "2 of 2", "now", "rm-p-now")
    nxt = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Next <b class="rq-cnt">5</b></span>'
           f'<span class="rq-acc__m">#163 first</span></summary><div class="rq-acc__b"><ol class="rm-items">{"".join(item(i, False) for i in NEXT)}</ol></div></details>')
    later = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Later <b class="rq-cnt">3</b></span></summary>'
             f'<div class="rq-acc__b"><ol class="rm-items">{"".join(item(i, False) for i in LATER)}</ol></div></details>')
    board = card("Roadmap", f'{now}<div class="rm-pstack">{nxt}{later}</div>', sub="keep, 06:12 UTC", id_="p-rphone-lanes")
    inner = project_tabs("Roadmap") + waiting_card("p-rphone-waiting") + board
    return shell_next("Projects", inner, "api", sub=f'<span class="rq-meta">{tag("api")}<span class="muted">roadmap</span></span>', back="Projects", parked=2)


# ---------------------------------------------------------------- RoadmapStates
def state(title, tone, glyph, body, id_):
    return (f'<section class="card rq-state" id="{id_}" data-panel aria-labelledby="{id_}-h"><p class="rq-state__h">'
            f'<span class="tile tile--sm tone-{tone}">{sm(glyph)}</span><b id="{id_}-h">{title}</b></p>{body}</section>')


STATES = [
    ("No roadmap yet", "idle", "plus",
     f'<p class="rq-note">web has no roadmap. Start one from the Roadmap keeper starter: it asks for goals, a folder and a cadence, and runs its first update in advise mode.</p><div class="rq-act">{btn("Start a roadmap", "", "plus")}</div>'),
    ("First update running", "running", "running",
     f'<p class="rq-sline">{line("running", "running", "gh-r1c0 reads 23 open items, 1m 10s")}</p><p class="rq-note">The lanes fill when its plan is judged. Advise mode: you apply it.</p>'),
    ("A proposal to apply", "idle", "eye",
     f'<p class="rq-sline">{line("idle", "eye", "Advise: 5 changes proposed at 06:12")}</p><div class="rq-act">{btn("Review and apply", "answer", "eye")}</div><p class="rq-note">Applying is your change, audited as roadmap-apply.</p>'),
    ("Clamped", "attention", "attention",
     f'<p class="rq-sline">{line("attention", "attention", "6 moves planned; the first 3 applied")}</p><p class="rq-note">The limit is 3 moves per update. The next update can move the rest.</p>'),
    ("Stale plan", "failed", "failed",
     banner("failed", "failed", "plan-stale", "You moved acme/api#147 while gh-r6e2 ran. Nothing applied; the next update reads your change.", small=True)),
    ("No plan", "idle", "minus",
     f'<p class="rq-sline">{line("idle", "minus", "plan-absent: gh-r6f2 wrote no plan")}</p><p class="rq-note">The roadmap stays as it was. The next update opens with this outcome.</p>'),
    ("Drive in shadow", "idle", "eye",
     f'<p class="rq-sline">{line("idle", "eye", "Would start acme/api#163 with trigger 4")}</p><p class="rq-note">When #158 merges. You start it, or not; the record counts whether you did the same.</p>'),
    ("Drive holding", "attention", "spend",
     banner("attention", "spend", "allocation spent", "web&#39;s $28.75 for this week is spent. Drive starts nothing until Monday or a raise.", small=True)),
    ("Forge mirror failed", "attention", "issue",
     f'<p class="rq-sline">{line("attention", "issue", "report-not-sent: cannot write acme/api#1")}</p><p class="rq-note">The roadmap applied; only the pinned issue is stale. Check ROADMAP_GH_TOKEN&#39;s Issues write.</p>'),
    ("Closed on the forge", "idle", "done",
     f'<p class="rq-sline">{line("ok", "done", "acme/api#118 closed at 08:40")}</p><p class="rq-note">It shows as closed until the next update takes it off, 15 minutes later.</p>'),
    ("As a viewer", "idle", "eye",
     '<p class="rq-note">Lanes with refs, statuses and pi-dispatch&#39;s facts. No titles, reasons or goals, which are forge and model text, and no actions.</p>'),
    ("On a console that takes no changes", "idle", "pause",
     '<p class="rq-note">The roadmap reads as on any console. Edit, pin, move and Update now are gone: this console takes no changes.</p>'),
]


def states_page():
    cells = "".join(state(t, tone, g, body, f"p-rstate-{i}") for i, (t, tone, g, body) in enumerate(STATES, 1))
    return shell_next("Projects", f'<div class="rq-grid">{cells}</div>', "Roadmap states", sub="Every state a roadmap can be in", back="Projects", parked=2)


# ---------------------------------------------------------------- the timeline (Gantt)
import datetime as dt

D0 = dt.date(2026, 11, 30)
WEEKS = 9
TODAY = dt.date(2026, 12, 6)


def d(s):
    day, mon = s.split()
    return dt.date(2027 if mon == "Jan" else 2026, {"Nov": 11, "Dec": 12, "Jan": 1}[mon], int(day))


def R(ref, title, kind, s=None, e=None, deps=(), note="", crit=False, stall=None, flow_deps=(), key=None):
    """`key` names the row where one item is drawn twice (its project's row and a central list's); deps name keys."""
    return dict(ref=ref, title=title, kind=kind, s=d(s) if s else None, e=d(e) if e else None, deps=list(deps),
                flow_deps=list(flow_deps), note=note, crit=crit, stall=d(stall) if stall else None, key=key or ref)


def G(name, kind=None):
    """A group's header row; `kind` is a word drawn beside its name ("list" for a central list's)."""
    return dict(group=name, kind=kind)


def short(t, n):
    return t if len(t) <= n else t[: n - 1].rstrip() + "…"


def gantt(rows, gid, caption, label_w=270, day_w=16, row_h=30, grp_h=28, head_h=36, title_len=26):
    days = WEEKS * 7
    W = label_w + days * day_w + 8
    ys, y = {}, head_h
    for r in rows:
        if "group" in r:
            r["_y"] = y; y += grp_h
        else:
            r["_y"] = y; ys[r["key"]] = r; y += row_h
    H = y + 8

    def x(day):
        return label_w + (day - D0).days * day_w

    out = [f'<svg class="gt" id="{gid}" viewBox="0 0 {W} {H}" width="{W}" height="{H}" role="img" aria-labelledby="{gid}-t">',
           f'<title id="{gid}-t">{E(caption)}</title>',
           f'<defs><pattern id="{gid}-hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">'
           f'<rect class="gt-hatch-bg" width="6" height="6"/><line class="gt-hatch" x1="0" y1="0" x2="0" y2="6"/></pattern>'
           f'<marker id="{gid}-arr" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
           f'<path class="gt-arr" d="M0,0 L8,4 L0,8 z"/></marker>'
           f'<marker id="{gid}-arr2" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">'
           f'<path class="gt-arr gt-arr--stuck" d="M0,0 L8,4 L0,8 z"/></marker></defs>']
    # bands and grid
    for r in rows:
        if "group" in r:
            kind = r.get("kind")
            out.append(f'<rect class="gt-band{" gt-band--list" if kind else ""}" x="0" y="{r["_y"]}" width="{W}" height="{grp_h}"/>'
                       f'<text class="gt-grp" x="10" y="{r["_y"] + 18}">{E(r["group"])}</text>'
                       + (f'<text class="gt-kind" x="{10 + 7.4 * len(r["group"]) + 10:.0f}" y="{r["_y"] + 18}">{E(kind)}</text>' if kind else ""))
    for w in range(WEEKS + 1):
        xx = label_w + w * 7 * day_w
        out.append(f'<line class="gt-grid" x1="{xx}" y1="{head_h - 6}" x2="{xx}" y2="{H}"/>')
        if w < WEEKS:
            day = D0 + dt.timedelta(days=7 * w)
            out.append(f'<text class="gt-wk" x="{xx + 6}" y="{head_h - 14}">{day.day} {day.strftime("%b")}</text>')
    tx = x(TODAY)
    out.append(f'<line class="gt-today" x1="{tx}" y1="{head_h - 10}" x2="{tx}" y2="{H}"/>'
               f'<text class="gt-today-l" x="{tx + 4}" y="{head_h - 1}">today</text>')
    # dependencies under the bars
    for r in rows:
        if "group" in r:
            continue
        for dep, flow in [(p, False) for p in r["deps"]] + [(p, True) for p in r["flow_deps"]]:
            b = ys[dep]
            x1 = x(b["stall"] if b["kind"] == "parked" else b["e"]) if b["kind"] != "milestone" else x(b["s"])
            y1 = b["_y"] + row_h / 2
            x2 = x(r["s"]) - (7 if r["kind"] == "milestone" else 1)
            y2 = r["_y"] + row_h / 2
            stuck = b["kind"] in ("parked", "blocked")
            cls = "gt-dep" + (" gt-dep--stuck" if stuck else "") + (" gt-dep--flow" if flow else "") + (" gt-dep--crit" if r["crit"] and b["crit"] else "")
            xm = max(x2 - 10, x1 + 6)
            out.append(f'<path class="{cls}" d="M{x1:.0f},{y1:.0f} H{xm:.0f} V{y2:.0f} H{x2:.0f}" marker-end="url(#{gid}-{"arr2" if stuck else "arr"})"/>')
    # rows
    for r in rows:
        if "group" in r:
            continue
        yy = r["_y"]
        if r["kind"] == "milestone":
            out.append(f'<text class="gt-ttl gt-ttl--ms" x="10" y="{yy + 19}">{E(r["title"])}</text>')
        else:
            out.append(f'<text class="gt-ref" x="10" y="{yy + 19}">{E(r["ref"])}</text>'
                       f'<text class="gt-ttl" x="{10 + 7.6 * len(r["ref"]) + 8:.0f}" y="{yy + 19}">{E(short(r["title"], title_len))}</text>')
        k = r["kind"]
        crit = " gt-b--crit" if r["crit"] else ""
        if k == "milestone":
            mx, my = x(r["s"]), yy + row_h / 2
            out.append(f'<path class="gt-ms" d="M{mx},{my - 8} L{mx + 8},{my} L{mx},{my + 8} L{mx - 8},{my} z"/>'
                       f'<text class="gt-note gt-note--ms" x="{mx + 14}" y="{yy + 19}">{E(r["note"])}</text>')
            continue
        x1, x2 = x(r["s"]), x(r["e"] or r["stall"])
        if k == "parked":
            xs = x(TODAY)
            out.append(f'<rect class="gt-b gt-b--parked{crit}" x="{x1}" y="{yy + 7}" width="{max(xs - x1, 4)}" height="{row_h - 14}" rx="4"/>'
                       f'<rect class="gt-b gt-b--stall" x="{xs}" y="{yy + 7}" width="{max(x(r["stall"]) - xs, 4)}" height="{row_h - 14}" rx="4"/>')
            x2 = x(r["stall"])
        elif k == "blocked":
            out.append(f'<rect class="gt-b gt-b--blocked{crit}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4" fill="url(#{gid}-hatch)"/>')
        elif k in ("fin", "np"):
            # Done (14 days): a finished bar in the ok tone (#1289), from where the roadmap first held it to its close; its mark in the note.
            out.append(f'<rect class="gt-b gt-b--{k}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4"/>')
        else:
            if k in ("now", "done") and r["s"] < TODAY < r["e"]:
                xs = x(TODAY)
                out.append(f'<rect class="gt-b gt-b--{k}{crit}" x="{x1}" y="{yy + 7}" width="{xs - x1}" height="{row_h - 14}" rx="4"/>'
                           f'<rect class="gt-b gt-b--plan{crit}" x="{xs}" y="{yy + 7}" width="{x2 - xs}" height="{row_h - 14}" rx="4"/>')
            else:
                out.append(f'<rect class="gt-b gt-b--{k}{crit}" x="{x1}" y="{yy + 7}" width="{max(x2 - x1, 6)}" height="{row_h - 14}" rx="4"/>')
        if r["note"]:
            out.append(f'<text class="gt-note gt-note--{k}" x="{x2 + 6}" y="{yy + 19}">{E(r["note"])}</text>')
    out.append("</svg>")
    return f'<div class="gt-wrap" tabindex="0" aria-label="{E(caption)}, scrolls sideways">{"".join(out)}</div>'


GT_LEGEND = (f'<p class="rm-legend gt-legend"><span><i class="gt-k gt-k--done"></i>done</span><span><i class="gt-k gt-k--now"></i>running</span>'
             f'<span><i class="gt-k gt-k--parked"></i>parked: waits for a person</span><span><i class="gt-k gt-k--stall"></i>stalled until answered</span>'
             f'<span><i class="gt-k gt-k--blocked"></i>blocked by a parked item</span><span><i class="gt-k gt-k--plan"></i>forecast</span>'
             f'<span><i class="gt-k gt-k--crit"></i>on the path to a goal date</span><span><i class="gt-k gt-k--dep"></i>depends on (forge)</span>'
             f'<span><i class="gt-k gt-k--flow"></i>depends on (the flow)</span><span><i class="gt-k gt-k--ms"></i>goal date</span>'
             f'<span><i class="gt-k gt-k--np"></i>closed: not planned</span></p>')

API_ROWS = [
    G("Now"),
    R("#131", "Export limit: per API key or per account?", "parked", "30 Nov", None, note="parked: waits for you, gh-2f6a", stall="10 Dec"),
    R("#158", "Rotate the staging key before the release", "now", "1 Dec", "8 Dec", note="PR #162 in review"),
    G("Next"),
    R("#163", "Retry exports on HTTP 429", "plan", "8 Dec", "11 Dec", note="starts when a Now slot frees", crit=True),
    R("sdk-js#41", "Handle 429 in the JS client", "plan", "11 Dec", "15 Dec", flow_deps=["#163"]),
    R("#147", "Cursor pagination for /exports", "plan", "11 Dec", "18 Dec", crit=True),
    R("#140", "Rate limit docs page", "blocked", "11 Dec", "13 Dec", deps=["#131"], note="blocked by #131"),
    R("#155", "Keep the v1 route one more release", "plan", "18 Dec", "19 Dec", note="pinned by you"),
    R("#160", "Retry policy for webhooks", "parked", "4 Dec", None, note="parked: awaiting owner decision (planner)", stall="9 Dec"),
    G("Later"),
    R("#149", "Bulk export endpoint", "parked", "3 Dec", None, note="waits for you since 3 Dec", stall="9 Dec"),
    R("#151", "Export audit log", "plan", "9 Dec", "12 Dec", flow_deps=["#149"], note="after #149 (waits for you)"),
    R("#165", "Typo in the error for expired keys", "later", "4 Jan", "5 Jan"),
    R("#121", "GraphQL endpoint", "later", "5 Jan", "22 Jan"),
    R("#118", "Move CI to arm runners", "later", "12 Jan", "16 Jan"),
    G("Other projects that wait on api"),
    R("billing#270", "Exports page for the launch", "ghost", "21 Dec", "8 Jan", deps=["#163", "#147"], note="billing's forecast", crit=True),
    R("Launch", "Billing launch, from your goals", "milestone", "15 Jan", deps=["billing#270"], note="15 Jan: 7 days of slack", crit=True),
    G("Done (14 days)"),
    R("#157", "Bump the SDK pin", "fin", "2 Dec", "5 Dec", note="\u2713 merged 5 Dec"),
    R("#152", "Fix the export CSV headers", "fin", "30 Nov", "3 Dec", note="\u2713 done 3 Dec"),
    R("#144", "SOAP export endpoint", "np", "30 Nov", "2 Dec", note="\u2715 not planned 2 Dec"),
]

FLEET_ROWS = [
    G("api"),
    R("api#131", "Export limit: per key or per account?", "parked", "30 Nov", None, note="parked: gh-2f6a waits for you", stall="10 Dec"),
    R("api#158", "Rotate the staging key", "now", "1 Dec", "8 Dec", note="PR #162 in review"),
    R("api#163", "Retry exports on HTTP 429", "plan", "8 Dec", "11 Dec", crit=True),
    R("api#147", "Cursor pagination for /exports", "plan", "11 Dec", "18 Dec", crit=True),
    R("api#140", "Rate limit docs page", "blocked", "11 Dec", "13 Dec", deps=["api#131"], note="blocked by api#131"),
    R("sdk-js#41", "Handle 429 in the JS client", "plan", "11 Dec", "15 Dec", flow_deps=["api#163"]),
    G("web"),
    R("web#415", "Finish the browser tests", "parked", "1 Dec", None, note="parked: gh-7b21 asks a raise", stall="9 Dec"),
    R("web#520", "Date format for exports", "now", "5 Dec", "9 Dec", note="running gh-8d14"),
    R("web#433", "New checkout tests", "blocked", "10 Dec", "14 Dec", deps=["web#415"], note="blocked by web#415"),
    R("web#441", "Empty states for exports", "plan", "14 Dec", "21 Dec"),
    G("billing"),
    R("billing#261", "Usage metering for exports", "now", "2 Dec", "9 Dec", note="running gh-3c90, settled by the council"),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["api#163", "api#147"], crit=True),
    R("Launch", "Billing launch", "milestone", "15 Jan", deps=["billing#261", "billing#270"], note="15 Jan: 7 days of slack", crit=True),
    G("docs"),
    R("docs#88", "Move the changelog", "parked", "4 Dec", None, note="parked: thin context, waits for you", stall="8 Dec"),
    R("docs#90", "Export guide", "plan", "8 Dec", "10 Dec"),
    # A central list: its items in the list's order, each drawn as its project's bar, the arrows between them.
    G("Launch", "list"),
    R("api#163", "Retry exports on HTTP 429", "plan", "8 Dec", "11 Dec", note="api, Now on the list", key="L:api#163"),
    R("web#520", "Date format for exports", "now", "5 Dec", "9 Dec", note="web, Now on the list", key="L:web#520"),
    R("billing#270", "Exports page for the launch", "plan", "21 Dec", "8 Jan", deps=["L:api#163"], note="billing, Next on the list", key="L:billing#270"),
    R("web#441", "Empty states for exports", "plan", "14 Dec", "21 Dec", note="web, Next on the list", key="L:web#441"),
    G("Done (14 days)"),
    R("api#157", "Bump the SDK pin", "fin", "2 Dec", "5 Dec", note="\u2713 merged 5 Dec"),
    R("web#512", "Fix the date picker", "fin", "30 Nov", "4 Dec", note="\u2713 done 4 Dec"),
    R("api#144", "SOAP export endpoint", "np", "30 Nov", "2 Dec", note="\u2715 not planned 2 Dec"),
]

PARKED_FLEET = [
    ("api#131", "api", "gh-2f6a asks: per key or per account?", "holds up api#140", "not on a goal&#39;s path"),
    ("web#415", "web", "gh-7b21 asks to raise its cap to $6.00", "holds up web#433", "not on a goal&#39;s path"),
    ("docs#88", "docs", "thin context: docs has no decision notes", "holds up nothing", ""),
]

BLOCKED_FLEET = [("api#140", "api", "by api#131, parked 6 days"), ("web#433", "web", "by web#415, parked 5 days")]

PATH = [("api#163", "8 to 11 Dec"), ("api#147", "11 to 18 Dec"), ("billing#270", "21 Dec to 8 Jan"), ("Billing launch", "15 Jan")]


def parked_fleet_card(id_):
    rows = "".join(f'<li class="rq-row"><span class="rq-row__t">{line("parked", "parked", code(r))}{tag(p)}</span><span class="rq-row__m">{w}</span>'
                   f'<span class="rq-row__m"><b>{h}</b>{"; " + g if g else ""}</span><span class="rq-row__a">{btn("Decide", "answer", "parked")}</span></li>'
                   for r, p, w, h, g in PARKED_FLEET)
    return card("Parked across the fleet", f'<ul class="rq-rows">{rows}</ul>', sub="3, by what each holds up", id_=id_)


def blocked_fleet_card(id_):
    rows = "".join(f'<li class="rq-row"><span class="rq-row__t">{line("attention", "chain", code(r))}{tag(p)}</span><span class="rq-row__m">{w}</span></li>'
                   for r, p, w in BLOCKED_FLEET)
    return card("Blocked", f'<ul class="rq-rows">{rows}</ul><p class="rq-note">Blocked means its dependency is parked or failed, so it cannot start. An item that waits for planned work is only later, not blocked.</p>',
                sub="2", id_=id_)


def path_card(id_):
    steps = "".join(f'<li>{code(r) if r != "Billing launch" else "<b>" + r + "</b>"}<span>{w}</span></li>' for r, w in PATH)
    return card("Path to the billing launch", f'<ol class="gt-path">{steps}</ol>'
                + banner("ok", "done", "7 days of slack", "Nothing on the path is parked or blocked. It is at risk if api#147 or billing#270 slips more than 7 days.", small=True),
                sub="from api&#39;s goals", id_=id_)


VIEW_SEG = ('<div class="seg" role="group" aria-label="View"><button aria-pressed="{l}">Lanes</button><button aria-pressed="{t}">Timeline</button></div>')


def gantt_page():
    filt = ('<div class="seg" role="group" aria-label="Repositories"><button aria-pressed="true">All repositories</button>'
            '<button aria-pressed="false">acme/api</button><button aria-pressed="false">acme/sdk-js</button></div>')
    chart = gantt(API_ROWS, "gt-api", "api's roadmap as a timeline, 30 Nov to 31 Jan")
    board = card("Roadmap", f'<div class="rm-bar">{VIEW_SEG.format(l="false", t="true")}{filt}</div>{chart}{GT_LEGEND}'
                 '<p class="rq-note">Bars after today are forecasts: the flow&#39;s estimate, checked against how long similar runs took. Solid arrows are dependencies on the forge (blocked by, sub-issues); dashed ones the flow proposed.</p>',
                 sub="keep mode, updated 06:12 UTC", id_="p-gantt-chart", end=btn("Update now", "", "rerun"))
    parked = card("Blocked and parked", f"""<ul class="rq-rows">
  <li class="rq-row"><span class="rq-row__t">{line("parked", "parked", code("#131"))}<b>parked since 30 Nov</b></span><span class="rq-row__m">gh-2f6a waits for your answer. Holds up #140; not on the launch&#39;s path.</span><span class="rq-row__a">{btn("Decide", "answer", "parked")}</span></li>
  <li class="rq-row"><span class="rq-row__t">{line("attention", "chain", code("#140"))}<b>blocked</b></span><span class="rq-row__m">by #131. Starts the day after #131 is answered and done.</span></li>
</ul>""", id_="p-gantt-stuck")
    inner = (project_tabs("Roadmap") + board
             + f'<div class="gt-row3">{parked}{path_card("p-gantt-path")}{goals_card("p-gantt-goals")}</div>')
    sub = f'<span class="rq-meta">{tag("api")}<span class="muted">acme/api and acme/sdk-js</span></span>'
    return shell_next("Projects", inner, "api", sub=sub, back="Projects", parked=2)


def timeline_page():
    projects = ('<div class="seg" role="group" aria-label="Projects"><button aria-pressed="true">All 4 projects</button><button aria-pressed="false">api</button>'
                '<button aria-pressed="false">web</button><button aria-pressed="false">billing</button><button aria-pressed="false">docs</button></div>')
    only = '<label class="gt-only"><input type="checkbox"> Only what is blocked or parked</label>'
    chart = gantt(FLEET_ROWS, "gt-timeline", "Every project's roadmap as one timeline, 30 Nov to 31 Jan", title_len=24)
    board = card("Every roadmap", f'<div class="rm-bar">{projects}{only}</div>{chart}{GT_LEGEND}'
                 '<p class="rq-note">Each project&#39;s Now and Next from its roadmap, with dependencies across projects. Later is left out here; open a project for it.</p>',
                 sub="4 projects, updated 06:12 UTC", id_="p-timeline-chart")
    inner = (board + f'<div class="gt-row3">{parked_fleet_card("p-timeline-parked")}{blocked_fleet_card("p-timeline-blocked")}{path_card("p-timeline-path")}</div>')
    return shell_next("Projects", inner, "Projects", sub="What every project works on, what waits on what, and what is stuck", parked=3,
                      tabs_html=section_tabs("Projects views", ["Projects", "Timeline", "Lists"], "Timeline").replace('class="tabs section-tabs"', 'class="tabs section-tabs rm-tabs"'))


# ---------------------------------------------------------------- RoadmapLists (central lists)
# Each declared list: name, id, projects, its Now limit, and a project that left it.
LISTS = [
    ("Launch", "launch", ["web", "api", "billing"], "Now limit 4", "docs left"),
    ("Security fixes", "security", ["api", "web"], "no Now limit", ""),
]
# Launch's lanes: project, short ref, chips (tone, glyph, words). A list's items are its projects' facts: references,
# kinds, links; never a title (the store keeps no issue text).
L_NOW = [("web", "web#520", []), ("api", "api#163", [("idle", "flag", "pinned by you")])]
L_NEXT = [("billing", "billing#270", [("attention", "chain", "blocked by api#163")]), ("api", "api#147", []),
          ("web", "web#441", [("", "", "pull request")])]
L_LATER = [("web", "web#433", [])]
L_NOT_ON = [("api", "api#121"), ("billing", "billing#261"), ("web", "web#415")]
L_GOALS = "Billing launch on 15 Jan: exports, the checkout tests and usage metering first."
L_CHANGES = [
    ("2026-12-06 09:14 UTC", "alice", "api#163 Next to Now"),
    ("2026-12-05 17:02 UTC", "a job, run <a class=\"link code\" href=\"#\">gh-5d1a</a>", "web#441 Later to Next"),
    ("2026-12-05 11:30 UTC", "alice", "3 items moved: billing#270, api#147 and web#433 into the list's lanes"),
]


def l_chip(tone, glyph, words):
    return f'<span class="chip{(" tone-" + tone) if tone else ""}">{ic(glyph) if glyph else ""}{words}</span>'


def l_item(project, ref, chips, move=True):
    m = f'<span class="ls-move">{sm("chev")}Move</span>' if move else ""
    return f'<li class="ls-item">{tag(project)}{code(ref)}{"".join(l_chip(*c) for c in chips)}{m}</li>'


def l_lane(name, items, sub, tone, id_):
    body = f'<ol class="ls-items">{"".join(l_item(*i) for i in items)}</ol>' if items else '<p class="muted">Empty.</p>'
    return f'<section class="rm-lane rm-lane--{tone}" aria-labelledby="{id_}"><p class="rm-lane__h"><b id="{id_}">{name}</b><span>{sub}</span></p>{body}</section>'


def lists_index_card(id_="p-lists"):
    rows = "".join(f'<li class="ls-row{" ls-row--on" if i == 0 else ""}"><a class="link ls-name" href="#"{" aria-current=" + chr(34) + "page" + chr(34) if i == 0 else ""}>{n}</a>{code(lid)}'
                   f'<span class="ls-tags">{"".join(tag(p) for p in ps)}</span><span class="muted">{lim}</span>{l_chip("attention", "", dropped) if dropped else ""}</li>'
                   for i, (n, lid, ps, lim, dropped) in enumerate(LISTS))
    add = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Add a list</span>'
           f'<span class="rq-acc__m">an id, a name and up to 10 projects</span></summary><div class="rq-acc__b"></div></details>')
    return card("Lists", f'<ul class="ls-rows">{rows}</ul>{add}', sub="2 lists", id_=id_)


def list_lanes_card(id_="p-list-lanes"):
    dropped = banner("attention", "info", "docs left on 2026-12-05", "projects.json no longer names docs, so its items are no longer this list&#39;s. The note stays until the list is next changed.", small=True)
    lanes = (l_lane("Now", L_NOW, "2 of 4", "now", "ls-l-now") + l_lane("Next", L_NEXT, "3, in order", "next", "ls-l-next")
             + l_lane("Later", L_LATER, "1", "later", "ls-l-later"))
    np_ = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Not planned <b class="rq-cnt">0</b></span></summary>'
           f'<div class="rq-acc__b"><p class="muted">Empty.</p></div></details>')
    not_on = (f'<details class="rq-acc rm-np" open><summary>{sm("chev")}<span class="rq-acc__t">Not on the list <b class="rq-cnt">3</b></span>'
              f'<span class="rq-acc__m">open items of its projects that no lane holds</span></summary><div class="rq-acc__b"><ol class="ls-items">'
              + "".join(f'<li class="ls-item">{tag(p)}{code(r)}<span class="ls-adds">{btn("Add to Now", "ghost")}{btn("Add to Next", "ghost")}{btn("Add to Later", "ghost")}</span></li>' for p, r in L_NOT_ON)
              + "</ol></div></details>")
    note = '<p class="rq-note">A list&#39;s lanes are its own: no project&#39;s roadmap changes, and a list&#39;s Now starts nothing (drive starts from a project&#39;s Now). Drag an item to a lane or a place, or use its Move menu: each move applies at once, with an Undo.</p>'
    moved = f'<p class="ls-moved">{l_chip("ok", "done", "moved")}<span>Moved api#163 to Now, 2 of 2.</span>{btn("Undo", "ghost")}</p>'
    return card("Launch", f'{dropped}{moved}<div class="rm-lanes">{lanes}</div>{np_}{not_on}{note}', sub="web, api and billing, changed 2026-12-06 09:14 UTC", id_=id_)


def list_about_card(id_="p-list-about"):
    body = facts([("Id", code("launch")), ("Projects", "".join(tag(p) for p in ["web", "api", "billing"])), ("Now limit", "4"),
                  ("Goals", f'<span class="rq-text">{L_GOALS}</span>'), ("Its projects&#39; jobs and residents", "may move and pin its items")], 1)
    edit = (f'<details class="rq-acc rm-np"><summary>{sm("chev")}<span class="rq-acc__t">Change the list</span>'
            f'<span class="rq-acc__m">its name, projects, goals, Now limit and its projects&#39; jobs</span></summary><div class="rq-acc__b"></div></details>')
    return card("About this list", f'{body}{edit}<div class="rq-act rq-gap">{btn("Delete the list", "danger", "trash")}</div>'
                '<p class="rq-note">Deleting it takes its lanes, pins and log with it; the roadmap&#39;s audit file keeps what it was. No project&#39;s roadmap changes.</p>', id_=id_)


def list_changes_card(id_="p-list-changes"):
    rows = "".join(f'<li class="ls-log"><span class="muted">{at}</span> {who}: {what}</li>' for at, who, what in L_CHANGES)
    return card("What changed", f'<ol class="ls-logs">{rows}</ol>', sub="the newest 3", id_=id_)


def lists_page():
    tabs = section_tabs("Projects views", ["Projects", "Timeline", "Lists"], "Lists").replace('class="tabs section-tabs"', 'class="tabs section-tabs rm-tabs"')
    empty = state("No list yet", "idle", "folder", '<p class="rq-note">A list is a roadmap across projects, such as Launch across web, api and billing. Declare one under Add a list: an id, a name and up to 10 projects.</p>', "p-lists-empty")
    viewer = state("As a viewer", "idle", "eye", '<p class="rq-note">Each list&#39;s projects, lanes, pins and references. Its goals are shown to operators, and nothing moves: no Move menu, no drag and no form.</p>', "p-lists-viewer")
    inner = (tabs + lists_index_card() + list_lanes_card()
             + f'<div class="gt-row3 ls-row2">{list_about_card()}{list_changes_card()}</div>'
             + f'<div class="gt-row3 ls-row2">{empty}{viewer}</div>')
    return shell_next("Projects", inner, "Lists", sub="Roadmaps across projects, each kept by hand, by agents and by its projects&#39; jobs", parked=2)


LS_CSS = """
.ls-rows { display: grid; gap: 6px; margin-bottom: 10px; }
.ls-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.ls-row--on { box-shadow: inset 3px 0 0 var(--running); }
.ls-name { font-weight: 650; }
.ls-name[aria-current="page"] { color: var(--ink); text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 3px; }
.ls-tags { display: inline-flex; gap: 4px; flex-wrap: wrap; }
.ls-items { display: grid; gap: 8px; }
.ls-item { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 8px 10px; border-radius: var(--radius-md); background: var(--surface); border: 1px solid var(--line); font-size: 13px; }
.ls-move { display: inline-flex; align-items: center; gap: 3px; margin-left: auto; color: var(--ink-muted); font-size: 12.5px; font-weight: 600; }
.ls-adds { display: inline-flex; gap: 4px; flex-wrap: wrap; margin-left: auto; }
.ls-moved { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; padding: 8px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 13px; }
.ls-logs { display: grid; gap: 6px; font-size: 13px; }
.ls-log { overflow-wrap: anywhere; }
.ls-row2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 1100px) { .ls-row2 { grid-template-columns: minmax(0, 1fr); } }
"""


GT_CSS = """
.gt-wrap { overflow-x: auto; margin: 4px 0 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
.gt-wrap:focus-visible { outline: 2px solid var(--focus, var(--running)); outline-offset: 2px; }
.gt { display: block; font-size: 12px; }
.gt-band { fill: var(--surface-2); }
.gt-band--list { fill: var(--running-tint); }
.gt-kind { fill: var(--ink-muted); font-size: 11px; font-weight: 600; }
.gt-grp { fill: var(--ink); font-size: 12.5px; font-weight: 700; }
.gt-grid { stroke: var(--line); stroke-width: 1; }
.gt-wk { fill: var(--ink-muted); font-size: 11.5px; font-weight: 600; }
.gt-today { stroke: var(--failed); stroke-width: 1.5; stroke-dasharray: 3 3; }
.gt-today-l { fill: var(--failed-ink); font-size: 11px; font-weight: 700; }
.gt-ref { fill: var(--link, var(--running-ink)); font-family: var(--font-mono); font-size: 11.5px; font-weight: 700; }
.gt-ttl { fill: var(--ink); font-size: 12px; }
.gt-note { fill: var(--ink-muted); font-size: 11px; font-weight: 600; paint-order: stroke; stroke: var(--surface); stroke-width: 4px; stroke-linejoin: round; }
.gt-ttl--ms { font-weight: 700; }
.gt-note--parked { fill: var(--parked-ink); }
.gt-note--blocked { fill: var(--attention-ink); }
.gt-note--now { fill: var(--running-ink); }
.gt-note--ms { fill: var(--ink); font-weight: 700; }
.gt-b { stroke-width: 1.5; }
.gt-b--done { fill: var(--ok); stroke: var(--ok); }
.gt-b--now { fill: var(--running); stroke: var(--running); }
.gt-b--plan { fill: var(--running-tint); stroke: var(--running); stroke-dasharray: 4 3; }
.gt-b--later { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 4 3; }
.gt-b--ghost { fill: none; stroke: var(--ink-muted); stroke-dasharray: 2 3; }
.gt-b--parked { fill: var(--parked); stroke: var(--parked); }
.gt-b--stall { fill: var(--parked-tint); stroke: var(--parked); stroke-dasharray: 3 3; }
.gt-b--blocked { stroke: var(--attention); }
.gt-b--fin { fill: var(--ok); stroke: var(--ok); }
.gt-b--np { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 1.5 2.5; }
.gt-note--fin { fill: var(--ok-ink); }
.gt-hatch-bg { fill: var(--attention-tint); }
.gt-hatch { stroke: var(--attention); stroke-width: 2; }
.gt-b--crit { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.gt-ms { fill: var(--ink); }
.gt-dep { fill: none; stroke: var(--ink-muted); stroke-width: 1.5; stroke-linejoin: round; }
.gt-dep--flow { stroke-dasharray: 4 3; }
.gt-dep--stuck { stroke: var(--attention); stroke-width: 2; }
.gt-dep--crit { stroke: var(--ink); stroke-width: 2; }
.gt-arr { fill: var(--ink-muted); }
.gt-arr--stuck { fill: var(--attention); }
.gt-legend { margin: 6px 0 4px; }
.gt-k { display: inline-block; width: 18px; height: 10px; border-radius: 3px; border: 1.5px solid transparent; vertical-align: -1px; }
.gt-k--done { background: var(--ok); }
.gt-k--now { background: var(--running); }
.gt-k--parked { background: var(--parked); }
.gt-k--stall { background: var(--parked-tint); border: 1.5px dashed var(--parked); }
.gt-k--blocked { background: repeating-linear-gradient(45deg, var(--attention) 0 2px, var(--attention-tint) 2px 5px); border-color: var(--attention); }
.gt-k--plan { background: var(--running-tint); border: 1.5px dashed var(--running); }
.gt-k--crit { background: var(--surface); border: 2.5px solid var(--ink); }
.gt-k--dep { height: 0; border-radius: 0; border: 0; border-top: 2px solid var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--flow { height: 0; border-radius: 0; border: 0; border-top: 2px dashed var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--ms { width: 10px; height: 10px; background: var(--ink); transform: rotate(45deg); border-radius: 1px; }
.gt-k--np { background: var(--surface-2); border: 1.5px dotted var(--ink-faint); }
.gt-row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; margin-top: var(--space-4); }
.gt-path { display: grid; gap: 6px; margin-bottom: 12px; counter-reset: none; list-style: none; }
.gt-path li { display: flex; align-items: center; gap: 8px; justify-content: space-between; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.gt-path li span { color: var(--ink-muted); }
.gt-only { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 600; }
@media (max-width: 1100px) { .gt-row3 { grid-template-columns: minmax(0, 1fr); } }
"""


# ---------------------------------------------------------------- style
CSS = COMMON_CSS + """
.rt-id { font-family: var(--font-mono); font-weight: 700; letter-spacing: -0.04em; }
.rm-two { grid-template-columns: minmax(0, 1.9fr) minmax(0, 1fr); }
.rm-tabs { margin-bottom: var(--space-4); }
.rm-bar { display: flex; align-items: center; justify-content: space-between; gap: 10px 16px; flex-wrap: wrap; margin-bottom: 12px; }
.rm-legend { display: flex; gap: 6px 14px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.rm-legend span { display: inline-flex; align-items: center; gap: 4px; }
.rm-lanes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; align-items: start; }
.rm-lane { display: grid; gap: 8px; padding: 10px; border-radius: var(--radius-md); background: var(--surface-2); }
.rm-lane__h { display: flex; align-items: baseline; gap: 8px; padding: 2px 4px; font-size: 14px; }
.rm-lane__h span { font-size: 12px; color: var(--ink-muted); }
.rm-lane--now { background: var(--running-tint); }
.rm-items { display: grid; gap: 8px; }
.rm-item { display: grid; gap: 5px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface); border: 1px solid var(--line); font-size: 13px; line-height: 18px; }
.rm-item__top { display: flex; align-items: center; gap: 6px; }
.rm-pin { margin-left: auto; color: var(--ink); }
.rm-item__t { font-size: 14px; line-height: 19px; font-weight: 650; overflow-wrap: anywhere; }
.rm-why, .rm-fact { display: flex; align-items: flex-start; gap: 5px; font-size: 12.5px; line-height: 17px; }
.rm-why { color: var(--parked-ink); }
.rm-why .rq-text { color: var(--ink-muted); }
.rm-fact { color: var(--ok-ink); }
.rm-fact span { color: var(--ink-muted); }
.rm-why .ic, .rm-fact .ic { flex: none; margin-top: 1px; }
.rm-legend .rm-why, .rm-legend .rm-fact { font-size: 12px; }
.rm-item__s { font-size: 12.5px; }
.rm-st { display: inline-flex; align-items: flex-start; gap: 5px; color: var(--tone-ink); font-weight: 600; line-height: 17px; }
.rm-st .ic { margin-top: 1px; flex: none; }
.rm-st > span { min-width: 0; overflow-wrap: anywhere; }
.rm-np { margin-top: 12px; border: 1px solid var(--line); border-radius: var(--radius-md); }
.rm-pstack { display: grid; gap: 0; margin-top: 10px; }
.rm-pstack .rm-np { margin-top: 8px; }
.rm-goals { display: grid; gap: 4px; padding-left: 20px; list-style: decimal; font-size: 14px; line-height: 21px; }
.rm-chs { display: grid; gap: 8px; }
.rm-ch { display: grid; grid-template-columns: 92px minmax(0, 1fr); gap: 10px; padding: 9px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; line-height: 18px; }
.rm-ch__w { display: grid; gap: 3px; min-width: 0; }
.rm-ch__w b { overflow-wrap: anywhere; }
.rm-modes { display: grid; gap: 6px; }
.rm-mode { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 14px; cursor: pointer; }
.rm-mode:has(input:checked) { border-color: var(--running); background: var(--running-tint); }
.rm-mode:has(input:disabled) { cursor: default; opacity: .75; }
.rm-mode input { margin: 2px 0 0; width: 16px; height: 16px; accent-color: var(--running); }
.rm-mode > span { display: grid; gap: 2px; }
.rm-ovs { display: grid; gap: 10px; }
.rm-ov { display: grid; gap: 6px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rm-ov__p { display: flex; align-items: center; gap: 8px; }
.rm-ov ul { display: grid; gap: 4px; }
.rm-ov li { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rm-gh { border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; font-size: 13.5px; line-height: 20px; }
.rm-gh__h { display: flex; align-items: center; gap: 8px; padding: 10px 14px; background: var(--surface-2); border-bottom: 1px solid var(--line); }
.rm-gh__b { display: grid; gap: 8px; padding: 12px 14px 14px; }
.rm-gh__b h3 { font-size: 17px; line-height: 24px; }
.rm-gh__b h4 { margin-top: 4px; font-size: 14px; }
.rm-gh__b ul, .rm-gh__b ol { display: grid; gap: 2px; padding-left: 20px; }
.rm-gh__b ul { list-style: disc; }
.rm-gh__b ol { list-style: decimal; }
/* shared with gen_requests' classes, redefined so this card stands alone */
.rq-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rq-note { font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.card > ul + .rq-note, .card > ol + .rq-note, .card > pre + .rq-note, .card > div + .rq-note { margin-top: 10px; }
.rq-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--ink-muted); }
.rq-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.rq-gap { margin-top: 12px; }
.rq-cnt { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 11.5px; }
.rq-acc > summary { display: flex; align-items: center; gap: 8px; padding: 11px 12px; cursor: pointer; list-style: none; font-size: 13.5px; font-weight: 650; }
.rq-acc > summary::-webkit-details-marker { display: none; }
.rq-acc > summary > .ic:first-child { flex: none; color: var(--ink-muted); transform: rotate(-90deg); transition: transform .15s; }
.rq-acc[open] > summary > .ic:first-child { transform: none; }
.rq-acc__t { min-width: 0; }
.rq-acc__m { font-size: 12px; font-weight: 500; color: var(--ink-muted); }
.rq-acc__b { display: grid; gap: 8px; padding: 0 12px 12px; }
.rq-rows { display: grid; gap: 8px; }
.rq-row { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rq-row__t { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rq-row__m { color: var(--ink-muted); font-size: 12.5px; }
.rq-row__a { margin-top: 2px; }
.rq-st { display: inline-flex; gap: 6px; }
.rq-cs { display: grid; gap: 6px; }
.rq-c { display: grid; grid-template-columns: minmax(0, 230px) minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.rq-oname { white-space: nowrap; }
.rq-pre { margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; }
.rq-mds { display: grid; gap: 6px; }
.rq-md label { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; padding: 9px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 13px; line-height: 19px; cursor: pointer; }
.rq-md input { margin: 2px 0 0; width: 16px; height: 16px; accent-color: var(--running); }
.rq-md label > span { display: grid; gap: 2px; }
.rq-md__d { color: var(--ink-muted); }
.rq-notes { display: grid; gap: 6px; margin-bottom: 10px; font-size: 13px; font-weight: 650; }
.rq-notes .textarea { width: 100%; font-weight: 400; }
.rq-floor { display: grid; gap: 8px; font-size: 13px; line-height: 19px; }
.rq-floor li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; }
.rq-floor .ic { margin-top: 2px; color: var(--ink-muted); }
.rq-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; }
.rq-state { display: grid; gap: 10px; }
.rq-state__h { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.rq-sline { font-size: 13px; }
#p-update-run .fact, #p-rset-run .fact, #p-roadmap-drive .fact, #p-update-read .fact { grid-template-columns: 130px minmax(0, 1fr); }
@media (max-width: 1100px) { .rm-two { grid-template-columns: minmax(0, 1fr); } .rq-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .rm-lanes { grid-template-columns: minmax(0, 1fr); }
  .rm-ch { grid-template-columns: minmax(0, 1fr); }
  .rq-c { grid-template-columns: minmax(0, 1fr); }
  .rq-grid { grid-template-columns: minmax(0, 1fr); }
  .rq-oname { white-space: normal; }
  .rm-tabs { flex-wrap: nowrap; overflow-x: auto; }
  #p-update-run .fact, #p-rset-run .fact, #p-roadmap-drive .fact, #p-update-read .fact { grid-template-columns: minmax(0, 1fr); }
  #p-update-changes .tbl--stack tr, #p-rc-rules .tbl--stack tr, #p-rc-outcomes .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-update-changes .tbl--stack td[data-l]::before, #p-rc-rules .tbl--stack td[data-l]::before, #p-rc-outcomes .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

PROPOSED = "**Proposed by #1254.** Nothing on this card is built yet; the owner questions on #1254 decide what is."
# The Roadmap tab (#1254, its third part) built these four: the lanes, pins, what waits for you, the goals and settings.
BUILT_R3 = "**Built:** #1254 built the Roadmap tab: the lanes, pins, what waits for you, the goals and settings. Drive, Update now and the timeline come with its later parts."
# The timeline (#1254, its fourth part): a project's forecasts, drawn with the console's timeline library.
# Roadmaps outside their page (#1254, its last part): Now on Home and Projects, and the fleet chat's roadmap tools.
BUILT_R6 = "**Built:** #1254 built Now per project on Home and Projects, and the fleet chat's roadmap tools: it reads a roadmap and moves, pins and applies as a person does."
BUILT_TIMELINE = "**Built:** #1254 built every project's roadmap on one timeline: each project's items as bars in its row, what depends on what as arrows across projects, and what holds each item (parked, held, being worked); the owner's question of 7 Dec, what waits for a person and Done (14 days). The parked and blocked lists and a goal's path come with its later parts."
# The central lists' console half (after #1332, their backend): the Lists tab and the fleet Timeline's list rows.
BUILT_LISTS = "**Built:** the central lists' console half (after #1332, their backend) built the Lists tab: every list, the chosen one's board with its Move menu, drag and Undo, Not on the list, a project that left it, what it says and what changed; and a list's header row on the fleet's Timeline. The fleet chat's list tools come with another change."
BUILT_R4 = "**Built:** #1254 built the Timeline view of the Roadmap tab: every item of Now, Next and Later as a bar (its forecast, or an estimate in the roadmap's order), what it depends on as an arrow, and what holds it (parked, held, being worked). The owner's question of 7 Dec built what waits for a person (a resident's question about an item, the flow's `waitsFor`) and Done (14 days). The stuck list and the path to a goal date come with its later parts."

README = {
"RoadmapPage": f"""A project's roadmap (#1254): your goals, the Now, Next and Later lanes kept by an AI flow, what changed this morning and why, what waits for you, and drive's state.

{BUILT_R3}

**How a person uses it.**
- **Goals** are yours: a few lines the flow steers by. It may only propose a change, as a request.
- **The lanes**, across the page's whole width (#1291), with Waiting for you, Drive and Goals in a row under them: Now (being worked, with a limit), Next (in order), Later, and Not planned (folded). Each item shows its ref, its title from the issue, the flow's one line reason, its status (parked, a pull request, running, blocked, next to start) and pi-dispatch's facts (spent so far, what similar runs cost). A flag marks an item you pinned: the flow never moves it.
- **Each status in its tone** (#1289), with its glyph and words, so the colour is never the only sign: parked purple, running blue, an open pull request green with the pull request glyph, blocked yellow with the chain (never red, which says a run failed), pinned grey with the flag.
- **The repository filter** narrows a project with several repositories to one. **Lanes or Timeline** switches to the Gantt view (RoadmapGantt).
- **Waiting for you**: roadmap changes the flow may not make alone, as requests on Parked (#1238). The project's council settles them when roadmap is in its mandate.
- **What changed this morning**: each change of the last update with its reason and result: applied, a request, or refused (a pinned item).
- **Drive**: in shadow it records which Now item it would start next; switched on, it starts it.
- **Update now** runs the flow at once (a paid job, with a preview).

**Panels.** `p-roadmap-goals`, `p-roadmap-lanes`, `p-roadmap-waiting`, `p-roadmap-changes`, `p-roadmap-drive`.

**The server provides.** The roadmap in force (lanes, order, pins, reasons), each item's facts from run records and the forge (state, runs, pull request, parked request, spend, similar runs' cost, blocked by), the last update's changes and results, the project's roadmap requests, drive's state.

**Who sees what.** Operators read titles, reasons and goals, escaped. Viewers see refs, lanes, statuses and pi-dispatch's facts: titles are forge text and reasons model text (REQ-CONSOLE-SECURITY, as #1239 amends it).

**Why it works this way.**
- The judgement is the flow's and the facts are pi-dispatch's, as the portfolio manager splits them: deciding what matters is not the harness's job.
- Three marks say who wrote each line: the issue, the flow, or pi-dispatch.
- A pin is the person's last word: no update moves it.

**Fixture note.** api and acme/api come from the fixture. The roadmap, its items, acme/sdk-js and every count are sample data.
""",
"RoadmapGantt": f"""A project's roadmap as a timeline (#1254, asked for on 6 Dec): forecasts, dependencies, what is blocked and parked, and the path to a goal date.

{BUILT_R4}

**How a person uses it.**
- **The chart** is a Gantt per lane: done and running bars to today, forecasts after it. A parked item is a solid bar up to today and a dashed one after, stalled until a person answers. An item blocked by a parked or failed one is hatched. Arrows are dependencies: solid from the forge (blocked by, sub-issues), dashed when the flow proposed them; amber when they come from a stuck item. Bars with a dark outline are on the path to a goal date, drawn as a diamond with its slack.
- **What waits for a person** is parked whatever asks it: a run of the item, a resident's question that names it (#160: the cue's words and the resident, for an operator), or the flow's update saying it waits (#149, a pull request waiting for your review). Each is drawn from the day it began waiting, never as "starts when a Now slot frees", and what is after it says so (#151).
- **Done (14 days)**, at the bottom: every item closed in the last 14 days as a finished bar, solid in the ok tone as done is in the legend (#1289), from where the roadmap first held it (else when it was opened) to when it closed, with a check (merged, done) or a cross when it was closed as not planned, dotted and uncoloured.
- **Other projects that wait on this one** show as outlined rows, so a cross-project dependency is visible from both sides.
- **Blocked and parked** lists what is stuck, what it holds up and whether it is on a goal's path, with Decide for a parked one.
- **Path to the billing launch** lists the chain to the goal date and its slack.

**Panels.** `p-gantt-chart`, `p-gantt-stuck`, `p-gantt-path`, `p-gantt-goals`.

**The server provides.** As RoadmapPage, and for each item its forecast (start and days, from the plan, checked against similar runs' durations), the forge's dependency links, the flow's proposed ones, what it waits for (a parked run, a resident's open question about it, the flow's `waitsFor`) and since when, each goal date from the goals, and the items closed in the last 14 days with when and how each was closed.

**Who sees what.** Operators read titles, which resident asks about an item, and whom the flow says it waits for in its own words. Viewers see refs, bars, arrows and the counts, "waits for a person", and what was done.

**Why it works this way.**
- A forecast is a claim: the flow's estimate, bounded by the contract, never a promise. Done and running bars are facts.
- "Blocked" means stuck behind a parked or failed item, not merely later than planned work, so it stays rare enough to act on.
- The chart is drawn by the console's own timeline library (vis-timeline, served by the console and never a CDN), so the console's CSP holds; a phone, or a page whose script did not load, shows the same forecasts as a table.

**Fixture note.** As RoadmapPage. Every date and forecast is sample data.
""",
"ProjectsTimeline": f"""Every project's roadmap on one timeline (#1254, asked for on 6 Dec): the Timeline tab of Projects (#1257).

{BUILT_TIMELINE}

**How a person uses it.**
- **Every roadmap**: each project as a swimlane with its Now and Next items, dependencies across projects as arrows, the goal dates as diamonds. The project filter and **Only what is blocked or parked** narrow it.
- **Done (14 days)**, at the bottom: every project's items closed in the last 14 days, as finished bars in the ok tone (#1289), with a check, or a cross for one closed as not planned, dotted and uncoloured.
- **Central lists** (RoadmapLists): each list a header row of its own under the projects, marked as a list, its items of Now, Next and Later drawn as their projects' bars in the list's order, each saying its project and its lane on the list, with the arrows between them. A table under the chart names each list's items; one with no bar (not on its project's Now, Next or Later) says so.
- **Parked across the fleet**: every parked item, what it waits for, what it holds up and whether it is on a goal's path, most impact first, with Decide.
- **Blocked**: every item stuck behind a parked or failed one, and for how long.
- **Path to the billing launch**: the chain across projects to a goal date, and its slack.

**Panels.** `p-timeline-chart`, `p-timeline-parked`, `p-timeline-blocked`, `p-timeline-path`.

**The server provides.** Every project's roadmap in force with its forecasts and dependency links, the parked requests and what they hold up, computed from the links.

**Who sees what.** As RoadmapGantt.

**Why it works this way.** A parked request in one project can stall a goal in another; only a fleet view shows that chain. What a parked item holds up is computed from dependency links, so the most consequential decision is first.

**Fixture note.** Every project's items, dates and links are sample data.
""",
"RoadmapLists": f"""The central lists, Projects > Lists (`/projects/lists`): a roadmap that is no one project's, such as Launch across web, api and billing.

{BUILT_LISTS}

**How a person uses it.**
- **Lists**: every declared list with its name, its id, its projects and its Now limit, and a note where a project left it. Choosing one draws it whole below; the address names it (`?id=launch`), else the first. **Add a list** previews and confirms a new one: an id, a name, up to 10 projects projects.json names, its goals and Now limit if wanted, and whether its projects' jobs and residents may move and pin its items (ticked unless you untick it; a list that is off is noted on its row).
- **The lanes**: Now, Next, Later and, folded, Not planned, as a project's Roadmap tab draws its own, each item by its project and its short reference, with its marks (a pull request, pinned by you, blocked on the forge). No title: a list's items are its projects' facts, which hold no issue text.
- **Moving**: drag an item to another lane or to a place in its own, or use its Move menu (the way on a phone, where there is no drag). Each move applies at once, with a line above the lanes that says it and its Undo; a move past the Now limit shows its preview first. Pin and Unpin preview and confirm.
- **Not on the list**: the open items of its projects that no lane holds, each with Add to Now, Next or Later. A new list starts empty, so its items come from here.
- **A project that left**: when projects.json no longer names one of its projects, the list leaves it out and says so until the list is next changed.
- **About this list**: its id, projects, Now limit, goals and whether its projects' jobs and residents may move and pin its items. **Change the list** previews and confirms a new name, projects, goals, limit or that switch; **Delete the list** takes its lanes, pins and log with it.
- **What changed**: the list's own log, newest first: who moved what.
- **No list yet** says what a list is and how to declare one. **As a viewer**, the same lanes and none of the controls.

**Panels.** `p-lists`, `p-list-lanes`, `p-list-about`, `p-list-changes`, `p-lists-empty`, `p-lists-viewer`.

**The server provides.** Every declared list from Valkey, with any project projects.json no longer names left out and noted; the chosen list's lanes, pins, log and its projects' open items from their last reads. The page's read writes nothing: the note is stored by the list's next confirm.

**Who sees what.** Operators read the goals and change everything here, on a console that takes changes. Viewers read names, projects, lanes, pins and references; the goals are shown to operators. An agent's token reads ids, projects, limits and lanes by reference, never a list's name or goals.

**Why it works this way.**
- A list is declared in Valkey, never in projects.json, whose writer would wipe a key it does not know.
- The board is a project's board: the same moves, the same rules (open items only, pins hold, the Now limit) and the same Undo, so a list asks for nothing new.
- A list's Now starts nothing: drive stays per project, so an item is started only from its project's Now.
- Its projects' jobs and residents may be kept from a list (#1346) while people, operators' agents and the fleet chat still move its items: a list can show several projects' work in one place without those projects' agents reordering it.

**Fixture note.** web, api, billing and docs come from the fixture. The lists, their items, goals and every time are sample data.
""",
"RoadmapUpdate": f"""One roadmap update's run page (#1254): what the flow read, its plan change by change, the judge's checks, and the outcome.

{PROPOSED}

**How a person uses it.** It answers why the roadmap changed. **What it read**: the snapshot pi-dispatch wrote and what happened since the last update. **The plan, change by change**: each move with the flow's reason and its result. **The judge**: worker code, never a model: a plan, its basis, every ref open, pinned items stay, moves inside the limit, bigger changes as requests.

**Panels.** `p-update-read`, `p-update-changes`, `p-update-judge`, `p-update-run`.

**The server provides.** The update job's record: its snapshot's facts, the plan's changes, each result and the outcome word, the roadmap ids before and after.

**Why it works this way.** The flow's job reads the forge with its own read token and writes one pinned issue; it starts nothing. Drive starts runs from the roadmap pi-dispatch keeps, never from inside the flow's job.

**Fixture note.** gh-r7a1, its plan and every count are sample data.
""",
"RoadmapSettings": f"""A project's roadmap settings (#1254): the mode, your goals, what the flow may change alone, when it runs, the forge mirror, drive's shadow record, and what never happens.

{BUILT_R3}

**How a person uses it.**
- **Mode**: off, advise (you apply each proposal), keep (updates apply within the limits; bigger changes become requests), drive (keep, and start runs for Now items). Drive opens after its shadow bar.
- **Goals**: written here, or drafted by the fleet chat for you to save.
- **What the flow may change alone**: reorder Next and Later, move between them (up to 3 per update), add new items to Later. Into or out of Now and dropping are requests unless ticked. Goals are never the flow's to change.
- **When and how it runs**: the cadence, the events that start an update 15 minutes later, the limits, the flow's folder and model, the forge mirror, and the trigger drive starts runs with.
- **The fleet chat** reads the roadmap, moves or pins as your change at once, and widens anything only on your confirm.

**Panels.** `p-rset-mode`, `p-rset-goals`, `p-rset-alone`, `p-rset-run`, `p-rset-shadow`, `p-rset-chat`, `p-rset-never`.

**The server provides.** The project's roadmap settings, goals, drive's shadow record, and each preview's diff and ticket.

**Who sees what.** Operators change everything here. Viewers read the mode, the limits and the record, not the goals.

**Why it works this way.**
- Narrowing what the flow may do only sends more to a person, so it applies at once; widening, and drive, need a person's confirm, as #1242 does for the council's mandate.
- The flow writes no labels or milestones: a label write is a forge event that can start runs, and a second truth beside the roadmap.

**Fixture note.** As RoadmapPage.
""",
"RoadmapContract": f"""How a roadmap flow works (#1254): the snapshot it reads, the plan it writes, the bounds and refusals, the outcomes, and the pinned issue it mirrors to.

{PROPOSED}

**How a person uses it.** It is the contract a flow author reads, as `INT-PRIORITIES-PLAN-CONTRACT` is for the portfolio manager. **What the flow reads**: `/job/roadmap.json`, whose only text is the person's goals and decision notes; each item carries its facts, the forge's dependency links (`blockedBy`, `blocks`) and how long similar runs took. **What the flow writes**: `/outbox/roadmap.json`, the lanes as refs, a reason per ref, a forecast per ref for the timeline, dependencies it proposes, the basis, and an optional goals proposal. **Bounds and refusals** and **What an update can record** list every rule and outcome word. **On the forge**: the pinned issue the flow keeps.

**Panels.** `p-rc-snapshot`, `p-rc-plan`, `p-rc-rules`, `p-rc-outcomes`, `p-rc-mirror`.

**Why it works this way.**
- One judge, shared by the worker and the console, as `parsePlan` is: a plan breaking a bound applies nothing and its refusal names the field and rule.
- `basis` makes a plan written while a person changed the roadmap refuse as stale, never overwrite the person.
- Unknown keys are refused: a misspelled lane would otherwise read as empty and drop items.

**Fixture note.** The snapshot, the plan and the refusal sentences are sample data.
""",
"RoadmapElsewhere": f"""Roadmaps outside their page (#1254): Now per project on Home, and the fleet chat reading and changing a roadmap.

{BUILT_R6}

**How a person uses it.**
- **Home** lists each project's Now items with their status, and links its roadmap.
- **The fleet chat** reads a roadmap and says what is next, and moves, pins, unpins and applies as a person does, at once: an operator's agent counts as the person for what is in Now. It never turns drive on, and never keeps new goals as they are.

**Panels.** `p-rel-chat`, `p-rel-overview`.

**Who sees what.** Viewers see refs and statuses on Overview. The chat acts for the operator it talks to.

**Fixture note.** Every project's Now and the chat are sample data.
""",
"RoadmapPhone": f"""A roadmap at 390px (#1254): what waits for you, the Now lane in full, Next and Later folded.

{BUILT_R3}

**Panels.** `p-rphone-waiting`, `p-rphone-lanes`.

**Fixture note.** As RoadmapPage.
""",
"RoadmapStates": f"""Every state a roadmap can be in (#1254), as its page shows it.

{BUILT_R3}

**The states.** No roadmap yet (start from the starter), first update running, a proposal to apply (advise), clamped, a stale plan, no plan, drive in shadow, drive holding on a spent allocation, the forge mirror failed, an item closed on the forge, as a viewer, and on a console that takes no changes.

**Panels.** `p-rstate-1` to `p-rstate-12`.

**Why it works this way.** Each state says what happened and what is left, so no update is a silent no-op.

**Fixture note.** Every run, project and count is sample data.
""",
}

CARDS = [
    ("RoadmapPage", "Configuration", 2100, 1440, "A project's roadmap: goals, Now, Next and Later kept by an AI flow, what changed and why, what waits for you", "Project api, roadmap", roadmap_page),
    ("RoadmapGantt", "Configuration", 1500, 1440, "A project's roadmap as a timeline: forecasts, dependencies, what is blocked and parked, the path to a goal date", "Project api, roadmap timeline", gantt_page),
    ("ProjectsTimeline", "Projects", 1500, 1440, "Every project's roadmap on one timeline: dependencies across projects, what is parked and what it holds up, what is blocked", "Projects, timeline", timeline_page),
    ("RoadmapUpdate", "Runs", 1500, 1440, "A roadmap update: what the flow read, its plan change by change, and the judge's checks", "Run gh-r7a1, a roadmap update", update_page),
    ("RoadmapSettings", "Configuration", 1900, 1440, "A project's roadmap settings: mode, goals, what the flow may change alone, cadence, drive", "Project api, roadmap settings", settings_page),
    ("RoadmapContract", "Configuration", 1900, 1440, "The roadmap flow's contract: the snapshot, the plan, bounds, outcomes and the pinned issue", "How a roadmap flow works", contract_page),
    ("RoadmapElsewhere", "Overview", 1500, 1440, "Now per project on Home, and the fleet chat reading and changing a roadmap", "Roadmaps elsewhere", elsewhere_page),
    ("RoadmapPhone", "Phone", 2200, 390, "A roadmap on a phone: what waits for you, Now in full, Next and Later folded", "Project api, roadmap on a phone", phone_page),
    ("RoadmapStates", "Configuration", 1300, 1440, "Every state a roadmap can be in", "Roadmap states", states_page),
    ("RoadmapLists", "Projects", 1700, 1440, "The central lists: a roadmap across projects, its lanes, a project that left it, what it says and what changed", "Projects, lists", lists_page),
]

if __name__ == "__main__":
    for name, group, h, w, subtitle, title, page in CARDS:
        style = CSS + GT_CSS + (FC_CSS if name == "RoadmapElsewhere" else "") + (LS_CSS if name == "RoadmapLists" else "")
        write(name, card_marker(group, h, w, subtitle), title, page(), style)
        readme(name, README[name])
    print("roadmap cards written")
