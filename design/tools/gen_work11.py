"""Work first (#1352): the Automations section's list, event check, map, and watch and learning pages (#1359).

Cards:
- WorkAutomations: taken over by WorkAutomationsCalm (#1710), drawn for what is taken from it. Every automation in one list, the week's schedules, what can never take effect, the starters and a
  starter's own page (apply, upgrade, roll back, #1324) (AutomationScreen, TriggersScreen, TriggersViewer,
  StarterGallery, StarterApply).
- WorkEventCheck: taken over by WorkEventCheckCalm (#1711), which draws what its lines open from it. Which automation a described event would start, what its task would meet now, and a whole triggers file
  checked (TriggersScreen, #1325).
- WorkFlowsMap: taken over by WorkFlowsMapCalm (#1711). What starts which skill and what calls what, as a map and as a list (TopologyScreen).
- WorkWatchLearn: taken over by WorkWatchCalm (#1711). The watch sources and rules, a finding, its issue and its board, and the dispatchers, in shadow and as
  a workflow (WatchScreen, WatchBoard, the Dispatcher* cards).

A page comes first, and it is calm (#1352): /automation answers what starts by itself, whether it is on, whether one needs
you and how to add one, in about the words the old card had. Under it, each behind a dashed label with its address, come
its other addresses, its rows opened and its states: the part of the card that explains itself.

The four draw one triggers file, RULES below, whose row numbers are the fixture's TRIGGERS: a number a person reads on
one page is the same on every other. A GitHub, GitLab or Forgejo label automation cannot name a repository (only Azure
DevOps and a schedule can), so a sentence never says it does, and two label automations need two labels: the project
beside a name is where its runs were."""
import json, pathlib
from fixture import TRIGGERS
from gen_work10 import *

P11 = ("**Planned (#1359).** Not built. Drawn whole on 15 Dec, so the page can be built from this card: every carry-over item of the old layout's "
       "cards that belongs here is in it.")


# ---------------------------------------------------------------- shared by the four
def at(address, what):
    """Where the parts under it live. Several pages share one card; the label is the card's, like its ribbon, and no page draws it."""
    return f'<p class="at11"><code>{address}</code><span>{what}</span></p>'


def panel(id_, inner, label, cls="wf-stack"):
    cls = f' class="{cls}"' if cls else ""
    return f'<section{cls} id="{id_}" data-panel aria-label="{label}">{inner}</section>'


def waits_tile(title, issue, sentence):
    """A part whose data an issue outside #1359 provides: the tile names the issue, and has no button."""
    return state_tile(None, f"{title}: waits for {issue}", sentence)


def tiles11(rows, cols=3):
    return f'<div class="stts{" stts--2" if cols == 2 else ""}">' + "".join(state_tile(*r) for r in rows) + "</div>"


def two_cols(a, b):
    return f'<div class="wf-cols"><div class="wf-stack">{a}</div><div class="wf-stack">{b}</div></div>'


def viewer_card(id_, keeps, held, extra=""):
    """What a viewer reads here: one line, what stays and what is an operator's."""
    return wcard("As a viewer", say(f'{sm("eye")} <b>Viewer.</b> {extra}') + nexts([("done", "Stays", keeps), ("slot-held", "Held back", held)]), id_=id_)


def keep_it(bar, undo_word="Keep it"):
    """A confirm whose act is itself a cancel: its way out does not say Cancel too."""
    return bar.replace('type="button">Cancel</button>', f'type="button">{undo_word}</button>')


def wts(headers, rows):
    """A table whose rows start with the status slot: its column is as wide as the mark."""
    return wt([("", False)] + headers, rows, "wt--slot")


def fld(label, control, hint="", cls="", for_=""):
    return f'<div class="field{(" " + cls) if cls else ""}"><label for="{for_}">{label}</label>{control}{f'<span class="field__hint">{hint}</span>' if hint else ""}</div>'


def sel(id_, options, label=""):
    """A list. Its name is its field's label, or `label` where it stands alone in a row of tools."""
    aria = f' aria-label="{label}"' if label else ""
    return f'<select class="select" id="{id_}"{aria}>' + "".join(f"<option>{o}</option>" for o in options) + "</select>"


def inp(id_, value="", placeholder="", code_=False, type_="text"):
    return (f'<input class="input{" input--code" if code_ else ""}" id="{id_}" type="{type_}"' + (f' value="{value}"' if value else "") +
            (f' placeholder="{placeholder}"' if placeholder else "") + ">")


# ---------------------------------------------------------------- the sample: one triggers file, and the rest that starts work
# n and paid: what it started this week and what that cost on OpenRouter. The worker's week starts on Monday, UTC, and today is
# STORY_DATE, a Wednesday, so a nightly rule started 3 times. runs30 and paid30: the last 30
# days, which the map draws. A rule whose starts are refused, or that runs no model, starts no work, so it says so in `week`.
LIGHT, STRONG = "a model drawn from light", "a model drawn from strong"
ONE = "deepseek-v3.2, on OpenRouter"
WRITER, EVERY_REPO = "someone with write access", "every repository pi-dispatch is connected to"
RELABEL = "GitHub matches the issue&#39;s whole label set, so labelling or reopening it again starts another paid run"
RULES = {
    1: dict(name="Tidy the site folder", p="ops", say="<b>Every night at 03:00 UTC</b>, pi tidies the folder site on mini1.", last="12h ago", n=3, paid=.14, runs30=30, paid30=1.40,
            skill="tidy", model=LIGHT, where="mini1, local", ended="completed at 03:11 today", next_="tomorrow at 03:00 UTC, in 11h 21m. It has not slipped",
            adds=[("edit", "Writes", "edits the folder site in place")], starter="Light dev help"),
    2: dict(name="Fix frontend issues", p="web", say="When an issue is labelled {pi:frontend}, pi fixes it in a pull request.", last="14m ago", n=6, paid=5.20, runs30=41, paid30=7.10,
            who=WRITER, skill="frontend-fix", model=STRONG, where="mini1 or mini2", ended="web#520 is at work, gh-8d14",
            adds=[("edit", "Writes", "keeps a session on the issue"), ("globe", "Reaches", "the staged package pi-lint"), ("parked", "Asks", "before it passes its limit")], know=RELABEL + "."),
    3: dict(name="Answer @pi in comments", p="web", say="When someone writes <b>@pi</b> in a comment, pi does what it asks.", last="1h ago", n=2, paid=.15, runs30=18, paid30=1.35,
            who=WRITER + "; never pi-dispatch&#39;s own comments", skill="answer", model=LIGHT, where="any machine", ended="completed at 14:21, on web#540",
            adds=[("edit", "Writes", "keeps a session; standing instructions go above the comment")],
            know="Its next word can name another rule&#39;s skill: <b>@pi triage</b> runs triage, and everything else stays this one&#39;s.", starter="Light dev help"),
    4: dict(name="Review merge requests", p="billing", say="When a merge request opens or changes, pi reviews it.", last="1h ago", n=2, paid=.40, runs30=13, paid30=2.60, state="off", off="since 14:20, by ops",
            who="a member with Developer access or higher", skill="review", model=STRONG, where="any machine", ended="gl-9a2c completed at 13:49, on acme/billing-ui!405",
            adds=[("spend", "Costs more", "a run on every push")], know="On GitLab, a changed label counts as an update. A merge does not count as a close."),
    5: dict(name="Write the release notes", p="web", say="When issue <b>#40</b> closes, once, pi writes the release notes.", last="2 Dec", n=0, paid=0, week="spent by gh-40a1 on 2 Dec", runs30=1, paid30=.30, state="spent",
            who=WRITER, skill="release-notes", model=LIGHT, where="any machine", ended="completed on 2 Dec", next_="never: it was for one time",
            adds=[("fit", "Narrows", "only issue #40"), ("done", "Spent", "by gh-40a1")], know="It ran once and keeps its row, so history keeps its number. Arm again sets it ready for the next time #40 closes."),
    6: dict(name="Weekly report", p="ops", say="<b>Every Monday at 06:00 UTC</b>, pi writes the week&#39;s report in pm.", last="Monday", n=1, paid=.40, runs30=4, paid30=1.60,
            skill="weekly-report", model=LIGHT, where="mini1, local", ended="completed Monday at 06:02", next_="Monday 14 Dec at 06:00 UTC. It has not slipped",
            adds=[("edit", "Writes", "edits the folder pm in place")]),
    7: dict(name="Triage new api issues", p="api", say="When an issue is labelled {pi:triage}, pi sorts it, and asks when unsure.", last="26m ago", n=8, paid=.32, runs30=44, paid30=1.75,
            who=WRITER, skill="triage", model=LIGHT, where="any machine", ended="gh-2f6a waits for your answer, asked 15:13",
            adds=[("spend", "Costs more", "2 runs a label: two replicas"), ("parked", "Asks", "may wait for a person"), ("globe", "Reaches", "Linear, through MCP")], know=RELABEL + ", times two."),
    8: dict(name="Fix api issues", p="api", say="When an issue is labelled {pi:fix}, pi fixes it in a pull request.", last="3m ago", n=6, paid=1.48, runs30=38, paid30=41.20,
            who=WRITER, skill="fix", model=STRONG, where="any machine", ended="api#165 is at work, gh-5e7a",
            adds=[("edit", "Writes", "keeps a session on the issue")], know=RELABEL + ".", starter="Light dev help"),
    9: dict(name="Fix billing issues", p="billing", say="When an issue is labelled {pi:fix-billing}, pi fixes it in a pull request.", last="9m ago", n=3, paid=4.34, runs30=17, paid30=24.60,
            who=WRITER, skill="fix", model=STRONG, where="build3, podman", ended="refused at 15:30: build3&#39;s network proxy is down",
            adds=[("edit", "Writes", "a pull request; no session is kept beside its keys"), ("globe", "Reaches", "3 test keys, from the bundle billing-test"), ("fit", "Narrows", "runs on build3 only")]),
    10: dict(name="shop-5xx", p="shop", say="When the same error comes 5 times in 10 minutes, pi looks into it.", last="1h ago", n=5, paid=.55, runs30=24, paid30=2.64,
             skill="triage-incident", model=ONE, where="mini2, local", ended="local-7f21 completed at 14:17",
             adds=[("edit", "Writes", "keeps an issue in acme/shop for a finding it files"), ("fit", "Narrows", "read-only, 12 findings a day, 6h between two of the same")], know="A finding never chooses the skill, the model, the folder or a permission."),
    11: dict(name="deploys", p="shop", say="When a release goes out, pi-dispatch keeps an issue for it.", last="27m ago", n=0, paid=0, week="3 issues, no model", runs30=12, paid30=0,
             skill=None, where="the worker itself", ended="filed an issue at 15:12", adds=[("edit", "Writes", "one issue a release in acme/shop")]),
    12: dict(name="Docs nightly", p="docs", say="<b>Every night at 05:00 UTC</b>, pi repairs the docs yesterday&#39;s changes broke.", last="10h ago", n=0, paid=0, week="3 refused, nothing spent", runs30=30, paid30=0, never=True,
             skill="docs-fix", model=ONE, where="mini1, local", ended="refused at 05:00: its job cap is above docs&#39;s day cap", next_="tomorrow at 05:00 UTC, and refused again",
             adds=[("edit", "Writes", "edits the folder docs in place")], know="30 runs in 30 days, each refused before it spent anything."),
    13: dict(name="api roadmap", p="api", say="<b>Every day at 06:00 UTC</b>, pi orders what api does next.", last="9h ago", n=5, paid=1.30, runs30=46, paid30=11.96,
             skill="roadmap-keeper", model=LIGHT, where="mini1, local", ended="gh-06a1 completed at 06:02: one move waits for you", next_="tomorrow at 06:00 UTC. It slipped once, by 4 minutes, on 8 Dec",
             adds=[("edit", "Writes", "orders Next and Later alone, and one issue that shows them"), ("parked", "Asks", "before it moves an item into Now"), ("fit", "Narrows", "at most 3 moves and $0.40 an update")],
             know="It also runs 15 minutes after a failed or parked run, or after an item closes or merges."),
}
assert set(RULES) == set(TRIGGERS), "the list's rows are the fixture's triggers, by number"
WEEK_N, WEEK_PAID = sum(r["n"] for r in RULES.values()), sum(r["paid"] for r in RULES.values())

# What waits on a person, per automation, as Needs you counts them (T and HOME_MORE): web#415, api#131, billing#260, api's roadmap, triage's
# question and ops-desk's crash loop. The mark is the most urgent of them; a healthy automation has none, since a green check on
# every row would say nothing.
NEEDS11 = {"Triage new api issues": "ask", "Fix frontend issues": "decide", "api roadmap": "decide", "Fix billing issues": "fix", "triage": "ask", "ops-desk": "fix"}
assert {t["auto"] for t in T["you"] if t.get("auto")} <= set(NEEDS11), "an automation a person is waited for on is marked in the list"

ALWAYS11 = [  # name, project, sentence, last, state, its one line, what it says opened, its acts
    dict(name="triage", p="api", say="<b>Always on:</b> sorts new api issues into the labels they need next.", last="18s ago", state="running",
         facts=[("Asks", "a question waits on its page"), ("Up", "47m, 1 restart today"), ("Spent today", "$0.84 of $3.00"), ("Models", "drex-max decides, gpt-5 writes"), ("Where", "mini2, beside the job slots")], acts=["Open its page", "Message it", "Pause"]),
    dict(name="ops-desk", p="ops", say="<b>Always on:</b> watches the machines&#39; own alerts.", last="21m ago", state="crash",
         facts=[("Stopped", "15:18, after 5 failures in 10 minutes"), ("Spent today", "$0.40 of $2.00"), ("Where", "mini1")], acts=["Open its page", "Resume"]),
    dict(name="release-desk", p="web", say="<b>Always on:</b> keeps a page of what the next release holds.", last="14:02", state="paused", facts=[("Paused", "at 14:02, by ops"), ("Spent today", "$0.12 of $1.00")], acts=["Open its page", "Resume"]),
    dict(name="docs-bot", p="docs", say="<b>Always on:</b> writes the changelog.", last="1m ago", state="running", facts=[("Where", "build3")], acts=["Open its page", "Pause"]),
    dict(name="inbox-desk", p="ops", say="<b>Always on:</b> sorts new support issues.", last="4m ago", state="running", facts=[("Where", "mini1")], acts=["Open its page", "Pause"]),
    dict(name="labeler", p="api", say="<b>Always on:</b> applies the labels triage asks for.", last="4m ago", state="running", facts=[("Where", "mini2, a pair with triage"), ("Models", "none: it holds a forge token")], acts=["Open its page", "Pause"]),
    dict(name="lint-desk", p="web", say="<b>Always on:</b> watches web&#39;s pull requests.", last="2m ago", state="running", facts=[("Where", "mini2")], acts=["Open its page", "Pause"]),
]
LEARN11 = [
    dict(name="infra-dispatch", p="shop", say="When a watch finds something, a decision model says what it would start.", last="27m ago", state="shadow",
         facts=[("Would have started", "3 today"), ("Reads", "shop-5xx, deploys"), ("Spent today", "$0.0038 of its $0.02")], acts=["Open its journal", "Pause"]),
    dict(name="release-watch", p="api", say="After a release, pi looks at its errors in short steps until they settle.", last="11m ago", state="waiting",
         facts=[("Waits", "until 15:46 UTC, or for a new release"), ("At work", "workflow wf-3c1a, step 2 of 6"), ("Spent on it", "$0.09 of $1.00"), ("Jobs it starts", "none yet")], acts=["Open the workflow", "Pause"]),
    dict(name="web roadmap", p="web", say="When a <b>Now</b> slot on web&#39;s roadmap frees, pi would start the next item.", last="never", state="shadow",
         facts=[("Would have started", "2 this week, the same 2 you started by hand")], acts=["Open the roadmap"]),
    dict(name="api council", p="api", say="Before a question reaches you, <b>3 models</b> vote. The choice stays yours.", last="26m ago", state="shadow",
         facts=[("Agreed with you", "on 9 of 10"), ("Today", "would have settled 1 of 2")], acts=["Open the council"]),
    dict(name="Fix frontend issues, merging", p="web", say="Once checks pass, the worker would merge its changes to <b>docs/**</b>.", last="1h ago", state="shadow",
         facts=[("Would have merged", "3, and you merged all 3"), ("At most", "10 files and 300 lines"), ("Never", "CI files, lockfiles, what later jobs load")], acts=["Open Merging"]),
]
STATE11 = {  # the state's word, its tone and glyph; on and off are the switch
    "running": ("running", "running", "Running"), "crash": ("failed", "failed", "Crash loop"), "paused": ("attention", "pause", "Paused"),
    "shadow": ("idle", "eye", "Shadow"), "stopped": ("attention", "attention", "Stopped"), "waiting": ("idle", "hourglass", "Waiting"), "spent": ("idle", "done", "Spent"),
}


def label_code(s):
    return re.sub(r"\{([^}]+)\}", r"<code class='wf-mono'>\1</code>", s)


def state_of(name, state):
    """On and off are the switch, with its word; any other state is a word with its glyph. Always-on and learning automations
    have no switch: they are paused and resumed on their own page."""
    if state in ("on", "off"):
        on = state == "on"
        return (f'<span class="wf-auto__x"><span class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{name}"></span>'
                f'<small>{"On" if on else "Off"}</small></span>')
    tone, glyph, word = STATE11[state]
    return f'<span class="wf-auto__x tone-{tone}">{sm(glyph)}<small>{word}</small></span>'


def auto_li(name, p, sentence, last, state, body, never=False, open_=False, m=None):
    """One automation. Always shown: what waits (the slot), its name, its project, its sentence, its last start and its state.
    Everything else folds under it, behind the arrow at its end. At most two chips a row: the project, and what needs you."""
    needs = f'<a class="badge tone-parked" href="#">{ic("parked")}1 needs you</a>' if name in NEEDS11 else ""
    cls = "wf-auto" + (" wf-auto--off" if state == "off" else "") + (" wf-auto--spent" if state == "spent" else "")
    return f"""<li class="{cls}">
  {mark(m or ("fix" if never else NEEDS11.get(name)))}
  <div class="wf-auto__m"><div class="tk__top"><a class="wf-auto__n" href="#">{name}</a>{ptag(p)}{needs}</div><p>{label_code(sentence)}</p></div>
  <span class="wf-auto__s">{last}</span>
  {state_of(name, state)}
  <details class="wf-auto__d"{" open" if open_ else ""}><summary aria-label="More about {name}" title="More about {name}">{sm("chev-r")}</summary><div class="wf-auto__b">{body}</div></details>
</li>"""


def week_of(r):
    return r.get("week") or f'{r["n"]} {"start" if r["n"] == 1 else "starts"}, ${r["paid"]:.2f} paid'


def rule_body(n):
    r = RULES[n]
    runs = f'<span>{r["skill"]}, with {r["model"]}</span>' if r["skill"] else "no skill: the worker writes the issue itself"
    pairs = [("Rule", f"{n} in triggers.json"), ("This week", week_of(r)), ("Runs", runs), ("Where", r["where"])]
    if r.get("who"):
        pairs += [("Who may start it", r["who"]), ("In", EVERY_REPO)]
    pairs += [("Last run", r["ended"]), ("Next", "nothing: it is off, " + r["off"] if r.get("off") else r.get("next_", "when it happens")), ("30 days", f'{r["runs30"]} run{"s" if r["runs30"] != 1 else ""}' + (f', ${r["paid30"]:.2f} paid' if r["paid30"] else ""))]
    if r.get("starter"):
        pairs.append(("From", f'the starter {r["starter"]}'))
    adds = "".join(f"<li>{sm(g)}<span><b>{w}</b> {t}</span></li>" for g, w, t in r["adds"])
    know = f'<p class="wf-sys__l">{sm("info")} {r["know"]}</p>' if r.get("know") else ""
    act = [btn("Arm again", "", "rerun"), btn("Open", "ghost")] if r.get("state") == "spent" else [btn("Open", ""), btn("Edit", "ghost", "edit")]
    return props(pairs) + f'<ul class="wf-auto__a">{adds}</ul>' + know + acts(*act)


def rule_row(n, open_=False):
    r = RULES[n]
    return auto_li(r["name"], r["p"], r["say"], r["last"], r.get("state", "on"), rule_body(n), r.get("never", False), open_)


def other_row(d, open_=False):
    icons = {"Message it": "steer", "Pause": "pause", "Resume": "play"}
    return auto_li(d["name"], d["p"], d["say"], d["last"], d["state"], props(d["facts"]) + acts(*[btn(a, "ghost" if i else "", icons.get(a, "")) for i, a in enumerate(d["acts"])]), False, open_)


def rows_list(rows):
    return f'<ul class="wf-autos">{"".join(rows)}</ul>'


def group(title, rows, end="", after=""):
    return (f'<div class="wf-autog"><div class="wf-autog__h"><h3 class="wf-h3">{title}</h3>{f"<span>{end}</span>" if end else ""}</div>'
            f'{rows_list(rows) if rows else ""}{after}</div>')


# What the files prove can never take effect (#1325). A job cap above a dollar window proves it only where every model the rule
# can draw is billed per run: a plan's draw reserves no dollars, so such a rule starts. One window only delays.
NEVER = ("Docs nightly is refused every night", "Its job cap, $4.00, is above docs&#39;s day cap, $3.00.", "Change its cap")
NEVER_OTHER = [("An earlier rule always takes it", "Rule 14 never starts: rule 2, Fix frontend issues, is earlier and takes every issue labelled pi:frontend.", ""),
               ("No open hour in the week", "acme/docs starts nothing: its 2 pause windows together cover the whole week. One window only makes a task wait until it ends.", "")]


def never_card(id_):
    t, s, a = NEVER
    return wcard("Never takes effect", f'<ul class="wf-next"><li>{mark("fix")}<span><b>{t}</b><small>{s}</small></span></li></ul>' + acts(btn(a, "", "edit")), sub="1", id_=id_)


# ---------------------------------------------------------------- WorkAutomations: /automation
ON_N = sum(1 for r in RULES.values() if r.get("state", "on") == "on" and not r.get("never"))
RUN_N = sum(1 for a in ALWAYS11 if a["state"] == "running")
ALL_N = len(RULES) + len(ALWAYS11) + len(LEARN11)
COUNTS = [("Needs you", len(NEEDS11)), ("All", ALL_N), ("On the forge", 7), ("On a schedule", 4), ("Always on", len(ALWAYS11)), ("Watching", 2), ("Learning", len(LEARN11))]
assert 7 + 4 + 2 == len(RULES)


def list_card():
    """The list as it opens: rows that need a person first in their group, nothing opened. Always on shows what needs you and
    folds the rest; Learning starts nothing by itself yet, so it is one line until a person opens it or filters to it."""
    running = sum(1 for a in ALWAYS11[2:] if a["state"] == "running")
    more = fold(f"{len(ALWAYS11) - 2} more", rows_list([other_row(d) for d in ALWAYS11[2:]]), sub=f"{running} running, 1 paused")
    learn = fold("5 that learn, or work in steps", rows_list([other_row(d) for d in LEARN11]), sub="4 in shadow, 1 waiting")
    return wcard("Your automations", group("On GitHub", [rule_row(n) for n in (7, 2, 9, 3, 8, 5)]) + group("On GitLab", [rule_row(4)]) + group("On a schedule", [rule_row(n) for n in (13, 12, 1, 6)]) +
                 group("Always on", [other_row(d) for d in ALWAYS11[:2]], after=more) + group("Watching", [rule_row(n) for n in (10, 11)], end='<a class="link" href="#">Sources and rules</a>') +
                 group("Learning", [], end='<a class="link" href="#">Dispatchers</a>', after=learn), id_="p-wau-list")


def kinds_bar():
    seg = "".join(f'<button type="button" aria-pressed="{"true" if k == "All" else "false"}">{k} <b>{n}</b></button>' for k, n in COUNTS)
    return (f'<section class="wf-tools" id="p-wau-kinds" data-panel aria-label="By kind"><div class="wf-tools__f"><div class="seg" role="group" aria-label="Kind">{seg}</div>'
            f'{sel("wau-project", ["Every project", "api", "billing", "docs", "ops", "shop", "web"], "Project")}</div></section>')


def count_line():
    """The header's numbers in one line: how many can start work, how many cannot now, the next start and the week."""
    return (f'<p class="wf-sys" id="p-wau-count" data-panel><span><b>{ON_N + RUN_N} can start work</b>, {ALL_N - ON_N - RUN_N} cannot now. Next: Tidy the site folder, 03:00 UTC. '
            f'This week: {WEEK_N} started, ${WEEK_PAID:.2f} paid.</span></p>')


def ask_card():
    return wcard("Or say it", f"""<div class="as-in"><textarea rows="2" aria-label="Describe an automation">every monday, update the dependencies in billing</textarea>{btn("Draft", "primary", sm=False)}</div>
  <p class="as-foot">The Assistant drafts it and shows you the preview.</p>""", id_="p-wau-ask")


# ---- the week's schedules: a lane a schedule and a lane a pause window, 7 days from today, UTC
WEEK_DAYS = ["Today", "Thu", "Fri", "Sat", "Sun", "Mon", "Tue"]  # from STORY_DATE, a Wednesday
WEEKEND = (3, 4)  # the window on everything: 00:00 to 06:00 on these two


def week_x(day, hh, mm=0):
    return (day + (hh + mm / 60) / 24) / 7 * 100


def week_svg11():
    """Each lane has its name above it, so the strip is as readable in the narrow column and on a phone as it is wide."""
    lanes = [("Tidy the site folder", "rule 1, daily at 03:00"), ("Docs nightly", "rule 12, daily at 05:00"), ("api roadmap", "rule 13, daily at 06:00"), ("Weekly report", "rule 6, Mondays at 06:00"),
             ("Quiet: acme/web", "forge tasks only"), ("Quiet: everything", "schedules too")]
    rh, bed = 42, 18
    h, now = rh * len(lanes), week_x(0, 15, 39)
    top = lambda i: i * rh + 20
    g = [f'<rect class="aw-bed" x="0" y="{top(i)}" width="100%" height="{bed}" rx="9"/>' for i in range(len(lanes))]
    # A label is HTML in a foreignObject as wide as its lanes, so a long one is cut with an ellipsis where the panel ends (#1359).
    g += [f'<foreignObject x="0" y="{top(i) - 18}" width="100%" height="16"><div class="aw-lab" title="{n}, {sub}"><b>{n}</b><span>{sub}</span></div></foreignObject>' for i, (n, sub) in enumerate(lanes)]
    g += [f'<line class="aw-day" x1="{d / 7 * 100:.3f}%" x2="{d / 7 * 100:.3f}%" y1="{top(i)}" y2="{top(i) + bed}"/>' for d in range(1, 7) for i in range(len(lanes))]

    def start(lane, d, hh, refused=False):
        held = d in WEEKEND and hh < 6   # a window on everything holds a schedule until it ends
        x, cy = week_x(d, 6 if held else hh), top(lane) + bed // 2
        when = f'{WEEK_DAYS[d]} {6 if held else hh:02d}:00 UTC{", held from " + f"{hh:02d}:00" if held else ""}'
        if refused:
            g.append(f'<svg class="aw-no" x="{x:.3f}%" y="{cy}"><title>{when}: {"was" if x < now else "will be"} refused</title><path d="M-4 -4 L4 4 M4 -4 L-4 4"/></svg>')
        else:
            g.append(f'<circle class="{"aw-ran" if x < now else "aw-next"}" cx="{x:.3f}%" cy="{cy}" r="5"><title>{when}: {"completed" if x < now else "will start"}</title></circle>')

    def window(lane, spans, what):
        for a, b in spans:
            g.append(f'<rect class="aw-quiet" x="{max(a, 0):.3f}%" y="{top(lane) + 3}" width="{min(b, 100) - max(a, 0):.3f}%" height="{bed - 6}" rx="6"><title>{what}</title></rect>')
    window(4, [(week_x(d, 20), week_x(d + 1, 4)) for d in (-1, 0, 1, 2, 5, 6)], "acme/web: 20:00 to 04:00 UTC on weekdays")
    window(5, [(week_x(d, 0), week_x(d, 6)) for d in WEEKEND], "everything: 00:00 to 06:00 UTC on Saturday and Sunday")
    for d in range(7):
        start(0, d, 3)
        start(1, d, 5, True)
        start(2, d, 6)
    start(3, 5, 6)
    g += [f'<line class="aw-now" x1="{now:.3f}%" x2="{now:.3f}%" y1="{top(i) - 2}" y2="{top(i) + bed + 2}"/>' for i in range(len(lanes))]
    g += [f'<text class="aw-ax" x="{(d + .5) / 7 * 100:.3f}%" y="{h + 14}" text-anchor="middle">{n}</text>' for d, n in enumerate(WEEK_DAYS)]
    label = ("The next 7 days in UTC. Tidy the site folder starts every day at 03:00, and at 06:00 on Saturday and Sunday; today&#39;s run is done. Docs nightly is refused every day at 05:00, and at 06:00 on Saturday and Sunday. "
             "api roadmap starts every day at 06:00; today&#39;s run is done. Weekly report starts on Monday at 06:00. acme/web is quiet from 20:00 to 04:00 on weekdays, and everything from 00:00 to 06:00 on Saturday and Sunday.")
    return f'<svg class="aw-svg" height="{h + 18}" role="img" aria-label="{label}">{"".join(g)}</svg>'


def week_card():
    key = ('<p class="aw-key"><span><i class="aw-k aw-k--ran"></i>ran</span><span><i class="aw-k aw-k--next"></i>will start</span>'
           '<span><svg class="aw-k aw-k--no" width="10" height="10" viewBox="-5 -5 10 10" aria-hidden="true"><path d="M-4 -4 L4 4 M4 -4 L-4 4"/></svg>refused</span><span><i class="aw-k aw-k--quiet"></i>quiet</span></p>')
    return wcard("The next 7 days", week_svg11() + key, sub="UTC", id_="p-wau-week", help_="a quiet window")


# ---------------------------------------------------------------- the starters (#1193, #1324)
# The nine are worker/starters/<name>/starter.json itself, so a tile says the starter's own words, cap and roles.
STARTERS_DIR = pathlib.Path(__file__).resolve().parents[2] / "worker" / "starters"
STARTER_ICON = {"dev-light": "tag", "dev-team": "fleet", "docs": "skill", "founder-weekly": "flag", "maintenance": "rerun", "marketing": "comment", "research": "search", "sales": "steer", "support": "parked"}
STARTERS11 = {d.name: json.loads((d / "starter.json").read_text()) for d in sorted(STARTERS_DIR.iterdir()) if (d / "starter.json").is_file()}
assert set(STARTERS11) == set(STARTER_ICON), "the starters that ship, each with its glyph"


def usd(v):
    v = float(v)
    return f"${v:.0f}" if v == int(v) else f"${v:.2f}"


def e(s):
    return s.replace("&", "&amp;").replace("'", "&#39;").replace("<", "&lt;")


def starter_tile(name, short=False):
    d = STARTERS11[name]
    here = f'<span class="chip tone-ok">{ic("done")}Applied</span>' if name == "dev-light" and not short else ""
    where = {"repo": "a repository", "folder": "a folder"}
    on = " or ".join(where[w] for w in d["where"]) + (", or both" if len(d["where"]) == 2 else "")
    more = "" if short else f'<small>{e(d["summary"])}</small>'
    roles = "" if short else f'<small>On {on} · {", ".join(d["roles"])}</small>'
    return (f'<li class="wf-tpl wf-tpl--row"><span class="wf-tpl__i">{ic(STARTER_ICON[name])}</span><div><p class="wf-tpl__t"><a href="#">{e(d["label"])}</a>{here}</p>{more}'
            f'<span class="wf-tpl__c">At most {usd(d["cap"]["dayUsd"])} a day, about {usd(d["typicalDayUsd"])}</span>{roles}</div></li>')


UPGRADE_LINE = "7 files and 5 parts differ in 5.7.0"


def templates_card():
    applied = f'<div class="wf-applied">{sm("layers")}<span><b>Light dev help</b>, applied, has a newer copy.</span>{btn("Upgrade", "")}</div>'
    return wcard("Start from a template", f'<ul class="wf-tpls wf-tpls--rows">{"".join(starter_tile(n, short=True) for n in ("docs", "maintenance", "support"))}</ul>{applied}', id_="p-wau-templates", end='<a class="link" href="#">All 9</a>')


def gallery_card():
    return wcard("Starters", f'<ul class="wf-tpls wf-tpls--rows">{"".join(starter_tile(n) for n in STARTERS11)}</ul>' +
                 note("Each sets up one kind of work in one Confirm, with your own models. Its name opens its page."), sub="9", id_="p-wau-gallery")


def applied_card():
    b = lambda tone, g, w: f'<span class="badge tone-{tone}">{ic(g)}{w}</span>'
    row = [mark(None), '<span class="wt__r"><b>Light dev help</b><small>dev-light, rules 1, 3 and 8</small></span>', f'<span class="wt__r">{b("running", "layers", "A newer copy")}<small>also edited here</small></span>', "2 Dec, in 5.6.0", "built in",
           f'<span class="tk__acts">{btn("Upgrade", "")}{btn("Undo", "ghost", "rerun")}</span>']
    table = wts([("Starter", False), ("State", False), ("Applied", False), ("From", False), ("", False)], [row])
    states = wt([("State", False), ("When it says so", False), ("What you can do", False)], [
        [b("attention", "attention", "Differs on build3"), "build3&#39;s doctor read other files in its starters/dev-light, at 14:05", "copy the folder from mini1 to build3, then Check again on build3"],
        [b("running", "layers", "A newer copy"), f"this release&#39;s copy differs: {UPGRADE_LINE}", "Upgrade, after its preview"],
        [b("idle", "edit", "Edited here"), "a file or an entry is not what was written: skills/answer/SKILL.md, the cap of comment", "nothing: an upgrade keeps your edit and names it"],
        [b("ok", "done", "Up to date"), "its files and its entries are this release&#39;s, or its commit&#39;s", "nothing"],
        [b("idle", "info", "Not known"), "it was applied before pi-dispatch kept what it wrote", "Upgrade records it first"]])
    undo = tiles11([(None, "Undo Light dev help", "Removes rules 1 and 8, which are as it wrote them. Rule 3 stays and is named, since you changed its cap, and so does its folder, which rule 3 uses. It added no project: acme/api was in one.", ""),
                    (None, "After a partial write", "Partial: a later write was refused, and one earlier write could not be taken back. Undo finishes it.", "")], 2)
    return wcard("Applied here", table + fold("The five states", states + note("When several are true, the first from the top stands in the row and the next under it."), open_=True) + undo, sub="1 starter", id_="p-wau-applied")


def outside_card():
    form = f"""<div class="wf-fields">
  {fld("Its name", inp("wau-on", "oncall", code_=True), "as its starter.json names it", for_="wau-on")}
  {fld("Source", inp("wau-os", "github:acme/starters@4f21a9e0d3b7c6e5a10b2c8d9e7f6a5b4c3d2e1f", code_=True), "folder:/absolute/path, or github:owner/repo@ and the whole commit; add :folder, and #sha256: with the digest to hold it to", "wf-fields__w", "wau-os")}
</div>"""
    files = (fold("skills/page-oncall/SKILL.md", diff("new, 34 lines", [("add", "---"), ("add", "name: page-oncall"), ("add", "description: Read the alert, look at the last release, and write what to check first."), ("add", "---"), ("gap", "30 more lines")]), open_=True, sub="1.4 KB, new") +
             fold("starter.json", "<p>Its 2 parts and its day cap, $2.</p>", sub="1.1 KB, new") + fold("README.md", "<p>What it does, what it needs and what it costs.</p>", sub="1.9 KB, new"))
    prev = f"""{say("<b>Not part of this release.</b> Read every file before you confirm: what you read here is what is written, and nothing is fetched again.", "attention", "fix")}
  {props([("Its digest", code("sha256:9c41e07b…a2d8") + " <span>3 files</span>"), ("Give it to a second reader", "the same digest means the same files")])}
  {files}
  {acts(btn("Go to the preview of what it adds", "", "eye"))}"""
    refused = tiles11([
        ("fix", "The digest differs", "Refused: the files read are sha256:77b0…, and the source names sha256:9c41…. Nothing was written.", ""),
        ("fix", "A branch or a tag", "Refused: main is not a commit. Name all 40 characters, so what you read is what runs.", ""),
        ("fix", "Not a starter", "Refused: the starter names a field it may not set, run.secrets. A starter carries instructions, roles and caps, never authority.", "")])
    commit = f"""<h4 class="wf-h4">oncall, applied here: a newer commit</h4>
  <div class="wf-fields">{fld("New commit of oncall", inp("wau-oc", "", "40 characters, never a branch or a tag", code_=True), "a person types it; nothing here looks for one", "wf-fields__w", "wau-oc")}</div>
  {acts(btn("Preview the upgrade", "", "eye"))}"""
    return wcard("From a folder or GitHub", say("A starter from outside this release. Its preview shows every file it would write. Only a person applies one; the Assistant proposes built-in ones only.") + form + acts(btn("Read it", "primary", "eye")) +
                 prev + refused + commit, id_="p-wau-outside")


def proposal_card():
    """The Assistant's card for a starter (#1193, #1324): it proposes a built-in one; the card opens the starter's own preview."""
    card_ = f"""<div class="wf-kept"><p class="wf-h4">{sm("layers")} Apply Docs that stay true <span class="muted">preview</span></p>
  {props([("Sets up", "2 schedules and a page that is kept all day, on the folder docs"), ("At most", "docs&#39;s own $3.00 a day; about $2.50 on a typical one"), ("Models", "strong and cheap, as you mapped them"), ("Writes", "triggers.json and its files; no cap, since docs has one")])}
  <div class="tk__acts">{btn("Open the preview", "primary", "eye")}{btn("Not now", "ghost")}</div></div>"""
    return wcard("In the Assistant", say("Ask it what fits, and it answers with a card like this one. The card opens the starter&#39;s own preview; the Confirm is yours.") + card_ +
                 note("It proposes applying a built-in starter, and upgrading one. Never one from a folder or a repository."), id_="p-wau-proposal")


# ---- a starter's own page: Marketing drafts, not applied yet. Its parts and files are the starter's own (starter.json, its folder)
MK = STARTERS11["marketing"]
MK_WHEN = {"repurpose": "hourly on weekdays, 09:00 to 18:00", "release-post": "Thursdays at 10:00", "newsletter": "Fridays at 10:00, the first of the month only", "draft-post": "an issue gets pi:draft"}
assert set(MK_WHEN) == {p["key"] for p in MK["parts"]}
MK_PARTS = [(p["key"], MK_WHEN[p["key"]], p["trigger"]["run"]["flow"], p["trigger"]["run"]["model"][5:], f'${float(p["trigger"]["run"]["maxCostUsd"]):.2f}', "optional, needs a repository" if p.get("optional") else "") for p in MK["parts"]] + \
           [(k, "all day", k, v["entry"]["models"][0][5:], f'${float(v["entry"]["dayHoldUsd"]):.2f}', "a page it keeps, for the day") for k, v in MK["residents"].items()]
MK_FILES = [(str(f.relative_to(STARTERS_DIR / "marketing")), f"{f.stat().st_size / 1000:.1f} KB") for f in sorted((STARTERS_DIR / "marketing").rglob("*"), key=lambda f: (len(f.parts), str(f))) if f.is_file()]


def readme_card():
    return wcard("Marketing drafts", f"""{say("For a founder or a small team who knows what to say and has no time to write it five ways. It drafts; you read, change and send.")}
  <ul class="wf-list"><li>Drop a talk, notes or a post in inbox/ and it writes drafts for each channel in drafts/.</li><li>Each week it drafts a post about what shipped, and each month the newsletter.</li>
  <li>Every draft is checked against your brand/voice.md and facts.md; what it cannot back is marked [check].</li></ul>
  {props([("A typical day", "about $0.50; an empty inbox costs one short look"), ("At most", "$3 a day, for the project it adds"), ("Needs", "a folder that is a git repository, with brand/voice.md, brand/channels.md and facts.md"), ("Connects", "nothing: no tool posts for you")])}
  {fold("The rest of its README", "<p>What it needs from you, the page it keeps, what to connect yourself, and undoing it.</p>", sub="2.8 KB")}""", sub="marketing", id_="p-wau-readme")


def parts_card():
    return wcard("What it sets up", wt([("Part", False), ("When", False), ("Skill", False), ("Role", False), ("At most", True), ("", False)],
                                       [[f"<b>{k}</b>", w, code(s), r, c, f'<span class="muted">{n}</span>'] for k, w, s, r, c, n in MK_PARTS]) +
                 note("strong writes code and final text; cheap reads, sorts and drafts; explorer sizes and searches, and is cheap unless you map it."), id_="p-wau-parts", sub="4 automations, and a page it keeps")


def apply_card():
    checks = "".join(f'<label class="wf-check"><input type="checkbox"{" checked" if on else ""}> {k}{f' <span class="muted">{n}</span>' if n else ""}</label>' for k, on, n in
                     [("repurpose", True, ""), ("release-post", True, ""), ("newsletter", True, ""), ("editor", True, "its page"), ("draft-post", False, "optional, needs a repository")])
    return wcard("Apply it", f"""<div class="wf-fields">
  {fld("Forge", sel("wau-af", ["No forge", "GitHub", "GitLab", "Forgejo", "Azure DevOps"]), "leave it at No forge for a folder alone", for_="wau-af")}
  {fld("Repository", inp("wau-ar", "", "acme/site", code_=True), "owner/name on that forge", for_="wau-ar")}
  {fld("Folder on this computer", inp("wau-ad", "/srv/marketing", code_=True), "a git repository with a commit", for_="wau-ad")}
  {fld("Day cap", inp("wau-ac", "3", type_="number"), "in dollars; you may lower it, never raise it", for_="wau-ac")}
</div>
<fieldset class="wf-fields__set"><legend class="wf-h4">Parts</legend>{checks}</fieldset>
{acts(btn("Preview", "primary", "eye"))}""", id_="p-wau-apply")


def apply_preview():
    trig = diff("triggers.json: 3 rules and an always-on automation added", [("ctx", '  "triggers": ['), ("gap", f"{len(RULES)} rules"), ("add", '    { "on": { "type": "cron", "id": "marketing_repurpose", "pattern": "0 9-18 * * 1-5" },'),
                      ("add", '      "run": { "kind": "local", "folder": "/srv/marketing", "flow": "repurpose",'), ("add", '               "model": "role:explorer", "maxCostUsd": "0.3" }, "starter": "marketing" },'), ("gap", "2 more, and marketing-editor")])
    proj = diff("projects.json: 1 project added", [("add", '  { "id": "marketing", "members": ["/srv/marketing"] }')]) + diff("scoped-limits.json: its day cap", [("add", '  { "scope": "project:marketing", "dayUsd": 3 }')])
    skills = [x for x in MK_FILES if x[0] in ("skills/repurpose/SKILL.md", "skills/release-post/SKILL.md", "skills/newsletter/SKILL.md")]
    rest = [f for f, _ in MK_FILES if f not in [s for s, _ in skills]]
    files = "".join(fold(f, "<p>The whole file, as it is written.</p>", sub=f"{s}, new") for f, s in skills) + fold(f"{len(rest)} more files", "<p>" + ", ".join(rest) + "</p>", sub="each in full")
    bar = confirm("paid", "Apply Marketing drafts", [
        "Adds 3 rules, the always-on automation marketing-editor and the project marketing, with a day cap of <b>$3.00</b>",
        "It can spend from its first start: repurpose, at the next hour. Each run holds its own cap first",
        "Its skills go to starters/marketing on this computer. A worker on another machine that runs them needs the same folder",
        "Nothing of the same name exists, so nothing is overwritten. Audited as starter-apply"], "Undo Marketing drafts: removes what it added, and nothing else", "Apply Marketing drafts", extra=trig + proj + files)
    clash = tiles11([("fix", "A clash is refused", "Refused: the label pi:fix starts rule 8 already. Leave out the part fix, or change its label first. Nothing was written.", ""),
                     ("fix", "A role with no model", "Refused: map strong to a model you hold first, on Models. Marketing drafts runs on it.", ""),
                     (None, "Several in one Confirm", "Marketing drafts and Sales follow-ups on one folder share one project, with the larger of their day caps, $4. Each starter&#39;s files and entries are listed under its name, and one Confirm writes them all or none.", ""),
                     (None, "Its folder is in a project already", "No project and no day cap are added: it shares that project&#39;s. The preview says which: project ops, and its $5.00 a week.", "")], 2)
    return panel("p-wau-apply-preview", bar + clash, "What Preview opens")


def files_card():
    return wcard("Its files", '<ul class="wf-autos__more">' + "".join(f"<li>{code(f)}<span class=\"muted\">{s}</span></li>" for f, s in MK_FILES) + "</ul>", sub=f"{len(MK_FILES)}, written to starters/marketing/", id_="p-wau-files")


# ---- the same page for one that is applied: Light dev help, with a newer copy in this release (#1324). What differs in 5.7.0 is
# one table, so every count on the card is counted from it: the banner, the state, the preview and the way back.
UP_FILES = [("skills/fix/SKILL.md", "replaced"), ("skills/answer/SKILL.md", "kept"), ("starter.json", "replaced"), ("README.md", "replaced"), ("skills/ci-note/SKILL.md", "new"), ("skills/review/SKILL.md", "new"), ("skills/tidy/SKILL.md", "removed")]
UP_PARTS = [("fix", "replaced"), ("comment", "kept"), ("ci-note", "new"), ("review", "offered"), ("tidy", "removed")]
UP_N = {k: sum(1 for _, s in UP_FILES if s == k) for k in ("replaced", "kept", "new", "removed")}
assert UPGRADE_LINE == f"{len(UP_FILES)} files and {len(UP_PARTS)} parts differ in 5.7.0"


def upgrade_card():
    fix = diff("What changes", [("ctx", "Then decide:"), ("del", "- **Small** (under about 300 changed lines, in one area): fix it."), ("add", "- **Small** (under about 200 changed lines, in one area): fix it."), ("gap", "41 lines the same")])
    answer = diff("Yours, and what 5.7.0 has", [("ctx", "Write one reply per run."), ("del", "Answer in the language of the comment."), ("add", "Keep it under 200 words unless the comment asks for more.")])
    cap = diff("comment, rule 3: yours, and what 5.7.0 has", [("ctx", '"on": { "type": "comment", "phrase": "@pi" },'), ("del", '"maxCostUsd": "0.5"'), ("add", '"maxCostUsd": "1", "maxTurns": 30')])
    body = {"skills/fix/SKILL.md": (fix, True), "skills/answer/SKILL.md": (answer + '<label class="wf-check"><input type="checkbox"> Replace my edit with this release&#39;s</label>', True),
            "starter.json": ("<p>Its parts, as listed below.</p>", False), "README.md": ("<p>2 lines change.</p>", False), "skills/ci-note/SKILL.md": ("<p>The whole file, as it is written.</p>", False),
            "skills/review/SKILL.md": ("<p>The whole file, as it is written. Only the part review runs it.</p>", False), "skills/tidy/SKILL.md": ("<p>The whole file, as it is now.</p>", False)}
    word = {"replaced": "replaced", "kept": "kept: you edited it", "new": "new", "removed": "removed"}
    files = "".join(fold(f, body[f][0], open_=body[f][1], sub=word[s]) for f, s in UP_FILES)
    entries = wt([("Part", False), ("What happens", False), ("", False)], [
        ['<span class="wt__r"><b>fix</b><small>rule 8</small></span>', "replaced. Its cap goes from $3.00 to $4.00", ""],
        ['<span class="wt__r"><b>comment</b><small>rule 3</small></span>', "kept: you lowered its cap to $0.50. The new version is below, to copy from", ""],
        ['<span class="wt__r"><b>ci-note</b><small>new</small></span>', "added, since 5.7.0 needs it: each morning it sorts yesterday&#39;s CI failures", ""],
        ['<span class="wt__r"><b>review</b><small>new, optional</small></span>', "offered: a first review of every new pull request, up to $2.00 each", '<label class="wf-check"><input type="checkbox"> Add it</label>'],
        ['<span class="wt__r"><b>tidy</b><small>rule 1</small></span>', "removed: 5.7.0 drops it, and it is as it was written. Tidy the site folder stops", ""]])
    wide = ('<ul class="confirm__list"><li><b>A higher cap:</b> fix may cost up to $4.00 a run, was $3.00</li>'
            '<li><b>A new schedule:</b> ci-note, every day at 07:00 UTC, up to $0.50 a run</li><li><b>A new host:</b> registry.npmjs.org. Allow it under Network, or ci-note says it could not reach it</li></ul>')
    bar = confirm("paid", "Upgrade Light dev help to 5.7.0", [
        f'Replaces {UP_N["replaced"]} files, adds {UP_N["new"]} and removes {UP_N["removed"]}; keeps skills/answer/SKILL.md, which you edited', "Replaces fix, adds ci-note, removes tidy; keeps comment, which you changed",
        "Uses the answers you gave when you applied it: GitHub, acme/api, the folder site. acme/api is in project api, whose day cap stays as it is", "What is there now moves to starters/dev-light/.previous, for Roll back. Audited as starter-upgrade"],
        "Roll back, one step", "Upgrade Light dev help", extra=f'<h4 class="wf-h4">What it may do more of</h4>{wide}')
    return wcard("Upgrade Light dev help, 5.6.0 to 5.7.0", say("What is still as it was written is replaced. What you changed is kept and named, with the new version beside it.") +
                 f'<h4 class="wf-h4">Its files, {len(UP_FILES)}</h4>{files}<h4 class="wf-h4">Its parts, {len(UP_PARTS)}</h4>{entries}{cap}{bar}', sub="preview, nothing is written yet", id_="p-wau-upgrade")


def back_card():
    bar = confirm("safe", "Roll back Light dev help to 5.6.0", [
        f'Puts back {UP_N["replaced"]} files and skills/tidy/SKILL.md, and removes the {UP_N["new"]} it added, from starters/dev-light/.previous', "Puts back fix, with its cap of $3.00, and tidy, so Tidy the site folder starts again; removes ci-note",
        "Leaves comment as it is: the upgrade kept your change", "Audited as starter-rollback"], "Upgrade it again", "Roll back Light dev help")
    other = tiles11([
        (None, "One step only", "A second upgrade replaces what is kept. After a roll back there is nothing older to go back to.", ""),
        (None, "Never upgraded", "Roll back is not offered: nothing is kept yet.", "")], 2)
    return wcard("Roll back, one step", say("Offered after an upgrade, beside Undo. It restores what the last upgrade replaced, through the same preview.") + bar + other, id_="p-wau-back")


def upgrade_more():
    return wcard("What other upgrades say", tiles11([
        (None, "A page it keeps, changed", "docs-steward, of Docs that stay true, is as it was written: replaced. Its day may cost $0.30, was $0.20, on a line under What it may do more of.", ""),
        (None, "A page it keeps, yours", "support-desk, of Support answers: you set how often it writes its page, so it is kept and named, with the new version beside it.", ""),
        (None, "A higher day cap", "Only where the starter added the project itself: Marketing drafts may spend $4.00 a day, was $3.00.", ""),
        (None, "A new role", "explorer, for sizing and searching. Map it to a model first, or it uses cheap.", ""),
        ("fix", "A write that is refused", "triggers.json changed after the preview, so nothing was written. Preview it again.", ""),
        ("fix", "Refused half way", "Partial: the files were written, and triggers.json was refused. They are put back from what was kept; what could not be is named.", "")], 2), id_="p-wau-upgrade-more")


# ---- what the switch does, rows opened, and the page's other states
def switch_card():
    off_row = auto_li("Fix api issues", "api", RULES[8]["say"], "3m ago", "off", props([("Last run", "api#165 is at work, gh-5e7a"), ("Next", "nothing: it is off, since 15:39, by ops")]))
    off = banner("ok", "done", "Fix api issues is off", "Nothing new starts from rule 8. What it started goes on: api#163 in line still runs, api#165 is at work, and an open question, an approval or a follow-up stays. Audit row 81.", btn("Undo", "", "rerun"), small=True)
    on = confirm("paid", "Turn Review merge requests on", ["It starts when a merge request opens or changes, on every push", "Each run holds 1 job slot first, and up to $2.00 on OpenRouter; on a plan, no dollars",
                                                          "What happened while it was off is not made up", "Writes rule 4 of triggers.json. Audited as trigger-edit"], "Turn it off, which applies at once", "Turn Review merge requests on")
    left = f'<div class="wf-set"><h4 class="wf-h4">Off: one press, and it is done</h4>{off}{rows_list([off_row])}</div>'
    right = f'<div class="wf-set"><h4 class="wf-h4">On: a preview first, under its row</h4>{rows_list([rule_row(4)])}{on}</div>'
    return wcard("The switch", f'<div class="wf-two">{left}{right}</div>' + note("Off stops only new starts, so it needs no Confirm. Always-on and learning automations are paused and resumed on their own page."), id_="p-wau-switch")


def rows_card():
    """What a row holds once it is opened, one of each kind, and the rows the list folds away."""
    a = rows_list([rule_row(7, True), rule_row(5, True), rule_row(12, True)])
    b = rows_list([rule_row(1, True), rule_row(10, True), other_row(ALWAYS11[0], True)])
    return (wcard("Rows, opened", f'<div class="wf-two">{a}{b}</div>', sub="a label, a spent one-shot, a schedule refused and one that runs, a watch, always on", id_="p-wau-rows") +
            wcard("Filtered to Learning, and to Always on", f'<div class="wf-two">{rows_list([other_row(d, d["name"] == "release-watch") for d in LEARN11])}{rows_list([other_row(d) for d in ALWAYS11])}</div>', id_="p-wau-folded"))


def autos_states():
    stopped = auto_li("release-watch", "api", LEARN11[1]["say"], "8m ago", "stopped", props([("Stopped", "at 15:31: step 2 asked for a person"), ("Until then", "new releases start nothing"), ("At work", "workflow wf-3c1a, 2 of 6 steps")]) +
                      acts(btn("Open the workflow", "")), open_=True, m="decide")
    return wcard("This page in its other states", f'<div class="wf-set"><h4 class="wf-h4">When a workflow stops for a person</h4>{rows_list([stopped])}{note("It leaves the fold and stands first under Learning, and Needs you counts it: until you resume or cancel it, new releases start nothing.")}</div>' + tiles11([
        (None, "Nothing starts on its own", "No rule, no always-on automation and no dispatcher yet.", btn("New automation", "primary", "plus") + btn("Start from a template", "")),
        (None, "Or say it, with no Assistant", "This deployment has no Assistant, so a sentence has nobody to read it. The form asks the same things.", btn("Fill in the form", "", "edit") + '<a class="link" href="#">Set up the Assistant</a>'),
        ("fix", "The triggers file does not load", "The rules on the forge, on a schedule and watching are not shown, and the counts say at least. Rule 7 names a field this release does not know. Each service goes on with its last good copy.", '<a class="link" href="#">Check a whole file</a>'),
        (None, *NEVER_OTHER[0][:2], ""), (None, *NEVER_OTHER[1][:2], ""),
        (None, "The quiet hours could not be read", "The week draws no quiet lane and says so: no lane does not mean no window.", ""),
        (None, "The schedules could not be read", "Valkey did not answer: the next starts, the machines that serve them and what slipped are not known. The rules are the file&#39;s.", ""),
        (None, "The always-on automations could not be read", "Not known: the list may lack some of them, and their count says not known, never 0.", ""),
        ("fix", "A schedule that slipped", "Due at 03:00 UTC, 4 minutes ago, and not started: slipped once. After 3 times it is called stalled.", ""),
        (None, "A count that is a floor", f"At least {WEEK_N} this week: the run history was not read whole. A zero that was not read says not known.", ""),
        (None, "On a read-only console", "Every row, the week and the starters, with no switch, no button and no form. The event check stays.", ""),
        ("fix", "Machines differ", "build3&#39;s triggers file is another copy, so no change to a schedule is taken up until they are the same. Its own page names the line that differs.", '<a class="link" href="#">Open build3</a>'),
    ]), id_="p-wau-states")


def automations_page11():
    shown = (head("Automations", "What makes pi start on its own, each in one sentence", end=btn("New automation", "primary", "plus", sm=False)) + views(AUTO_VIEWS, "All", "Automation views") + kinds_bar() + count_line() +
             two_cols(list_card(), ask_card() + never_card("p-wau-never") + week_card() + templates_card()))
    more = (at("/automation", "its rows opened, what it folds away, what the switch does, the page as a viewer reads it, and its other states") + rows_card() + switch_card() +
            viewer_card("p-wau-viewer", "every rule with its sentence, its state, its last run and next start, the counts, the week, the starters and what is applied, and the event check",
                        "New automation, the switches, Edit, Arm again, Upgrade, Undo, the outside form and the sentence box; an always-on automation&#39;s purpose and its page&#39;s words; where the triggers file is",
                        "You read every automation, its last run and its next start, and you may check an event. Changing one is an operator&#39;s.") + autos_states() +
            at("/automation/starters", "what is applied, the nine, and one from elsewhere") + applied_card() + gallery_card() + two_cols(outside_card(), proposal_card()) +
            at("/automation/starters/marketing", "a starter&#39;s own page") + two_cols(readme_card() + parts_card(), apply_card() + files_card()) + apply_preview() +
            at("/automation/starters/dev-light", "the same page for one that is applied: its upgrade and its way back") + f'<div class="wf-two wf-two--wide">{upgrade_card()}<div class="wf-stack">{back_card()}{upgrade_more()}</div></div>')
    return wshell("Automations", ["Automations"], shown + more, tab="Home")


# ---------------------------------------------------------------- WorkEventCheck: /automation/check
# What a task would meet (#1325), in the order the worker asks (worker/src/index.mjs: the queue, the pause windows, the waits,
# the locks and slots, the model, and last the machine's own room; then processor.mjs: gates and questions, the venue, the
# image, the proxy, branch protection, and money last: the day's tokens, the job counts from the narrowest to everyone's, the
# dollars).
# A group: its name, what it comes to now in a word, and its rows: name, what stands now, where it is changed.
MONTH_USD = sum(v for _, v, _ in DAYS) + 11.60 + 12.10  # the 7 days of the chart, and the 1st and 2nd before them
MEETS = [
    ("When it may run", "now", [
        ("Queue", "running: nothing has paused it", "System > Runs"),
        ("Quiet hours", "everything: 00:00 to 06:00 UTC on Saturday and Sunday. Open now", "Settings > General"),
        ("Waits for", "nothing: no date and no check", "Rule 9")]),
    ("Slots", "free", [
        ("One at a time with", "no lock", "Rule 9"),
        ("acme/billing", "1 of 2 at a time", "billing > Settings"),
        ("Project billing", "1 of 2 at a time", "billing > Settings")]),
    ("Models", "3 of 4 can be drawn", [
        ("Allowed", "this deployment&#39;s list, 9 models; the 4 of strong are on it", "Settings > General"),
        ("Its pool", "it draws one when a run starts. Claude Max is left out until it signs in again", "Settings > Connections")]),
    ("Room on a machine", "yes", [
        ("Machines", "build3, the one with podman, has room for 4 GiB and 2 CPUs", "Fleet")]),
    ("Who must agree", "nobody", [
        ("Gates", "none before a run", "Rule 9"),
        ("Questions", "it may stop to ask; billing&#39;s council looks first", "billing > Settings")]),
    ("Where", "refused now", [
        ("Venue", "podman, which build3 runs", "Rule 9"),
        ("Job image", "pi-job 5.6.1 on build3", "Fleet > Upgrade"),
        ("May reach", "<b>build3&#39;s network proxy is down.</b> Refused before it spends anything", "Fleet > Network"),
        # Issue #1359: what is true of the console, which asks no forge: the worker asks it when a run starts, and no page changes it.
        ("Branch protection", "asked of GitHub when a run starts: its default branch must be protected", None)]),
    ("Money", "within every limit", [
        ("Tokens, everyone", "9.2M of 40M today", "Settings > General"),
        ("Jobs, acme/billing", "3 of 40 today; no week or month cap", "billing > Settings"),
        ("Jobs, project billing", "4 of 40 today, 9 of 200 this week", "billing > Settings"),
        ("Jobs, everyone", "19 of 200 today; no week or month cap", "Settings > General"),
        ("Dollars, everyone", f"$15.04 of $25.00 today, ${WEEK_USD:.2f} of $120.00 this week, ${MONTH_USD:.2f} of $400.00 this month", "Spend"),
        ("Dollars, project billing", f"${PAID['billing'][1]:.2f} of $25.00 this week", "billing > Settings"),
        ("Dollars, one model", "qwen3-coder: $6.10 of $10.00 today", "Settings > General"),
        ("One run", "$3.00 on OpenRouter, $30.00 at list price on a plan, 60 turns", "Rule 9")]),
]
MEET_STOP = ("Where", "May reach")  # the first row that would hold or refuse it now


def meet_rows(group_, rows):
    """A group's rows. The one that stops it is marked; the rows after it are asked again then, so they read fainter."""
    stop = [n for n, _, _ in rows].index(MEET_STOP[1]) if group_ == MEET_STOP[0] else None
    li_ = lambda i, n, now, where: (f'<li{' class="is-after"' if stop is not None and i > stop else ""}>{mark("fix" if i == stop else None)}<span><b>{n}</b><span>{now}</span></span>'
                                    + (f'<a class="link" href="#">{where.replace(">", "&gt;")}</a>' if where else "") + '</li>')
    return f'<ul class="wf-meet">{"".join(li_(i, *r) for i, r in enumerate(rows))}</ul>'


def meet_card():
    """Seven groups, one line each, and the one that stops it open: a person reads where it ends, and opens the rest."""
    groups = [g for g, _, _ in MEETS]
    def one(g, word, rows):
        on = g == MEET_STOP[0]
        tone = " is-after" if groups.index(g) > groups.index(MEET_STOP[0]) else ""
        return (f'<details class="wf-fold wf-meet__g{tone}"{" open" if on else ""}><summary>{mark("fix" if on else None)}<b>{g}</b><span>{word}</span>{sm("chev-r")}</summary>'
                f'<div class="wf-fold__b">{meet_rows(g, rows)}</div></details>')
    return wcard("What it would meet now", "".join(one(*m) for m in MEETS) + note("The live check may differ: nothing is held for you here."), sub="in the order the worker asks", id_="p-wec-meet", help_="this list")


def meet_opened():
    """The same list with every group opened: the words a builder copies."""
    body = "".join(f'<div class="wf-meet__o"><h3 class="wf-h3">{g}</h3>{meet_rows(g, rows)}</div>' for g, _, rows in MEETS)
    return wcard("What it would meet, every row", f'<div class="wf-meet__all">{body}</div>', sub="the groups above, opened", id_="p-wec-meet-all")


def whole_file_card():
    """Check a whole triggers file (pi-dispatch triggers check). Folded: a person comes here for an event."""
    body = (say("From git or an editor: check it before it replaces the one in use. It writes nothing, and tells no service.") +
            f"""<div class="field"><label for="wec-ft">Paste it, or choose a file</label><textarea class="textarea input--code" id="wec-ft" rows="3">{{ "version": 20, "triggers": [ … ] }}</textarea></div>
  {acts(btn("Check it", "primary", "doctor"), btn("Choose a file", "", "folder"))}""" + fold("Or in a terminal", code("pi-dispatch triggers check triggers.json.new")))
    return panel("p-wec-file", fold("Check a whole triggers file", body, sub="before you put it in place"), "Check a whole triggers file", "wf-card wf-card--fold")


def whole_file_results():
    refused = f"""<div class="wf-kept" role="status"><p class="wf-h4">{mark("fix")} Refused by 1 of the 3 services that read it</p>
    <ul><li>{sm("failed")}<span><b>The worker</b> Rule 12&#39;s cap, $9.00, is above this deployment&#39;s $8.00. With this file it would not start again.</span></li>
    <li>{sm("done")}<span><b>The receiver and the poller</b> take it.</span></li></ul></div>"""
    taken = f"""<div class="wf-kept" role="status"><p class="wf-h4">{mark("ready")} All 3 services take it</p>
    <ul><li>{sm("info")}<span>{len(RULES)} rules: 6 on a forge, 4 on a schedule, 2 watching and 1 spent.</span></li>
    <li>{sm("info")}<span>Nothing was moved, and no service was told.</span></li></ul></div>"""
    return wcard("What the whole-file check answers", f'<div class="wf-two">{refused}{taken}</div>', id_="p-wec-file-results")


def eventcheck_page11():
    # The event a person checks here is billing#260's, so the row that stops it is the one problem every card tells: build3's proxy.
    form = wcard("An event", f"""<div class="wf-fields wf-fields--3">
  {fld("Forge", sel("wec-f", ["GitHub", "GitLab", "Forgejo", "Azure DevOps"]), for_="wec-f")}
  {fld("Repository", inp("wec-r", "acme/billing", code_=True), for_="wec-r")}
  {fld("What happens", sel("wec-e", ["An issue gets a label", "An issue opens", "A comment on an issue", "A pull request", "A comment on a pull request", "An issue closes"]), for_="wec-e")}
  {fld("Who does it", sel("wec-a", ["With write access", "With read access only", "pi-dispatch itself"]), for_="wec-a")}
  {fld("Its labels, one a line", '<textarea class="textarea input--code" id="wec-l" rows="1">pi:fix-billing</textarea>', for_="wec-l")}
  {fld("Its number", inp("wec-n", "260", type_="number"), for_="wec-n")}
</div>
{acts(btn("Check", "primary", "search"), '<span class="muted">Nothing is sent, queued or spent, and your text is not kept.</span>')}
{fold("What other events ask for", wt([("The event", False), ("Also asks", False)], [
    ["A comment", "the comment, at most 4,096 characters"],
    ["A pull request", "its action, in that forge&#39;s own words; on GitHub, whether its author has write access"],
    ["A submitted review, on GitHub", "its verdict, whether it has a summary, and the reviewer&#39;s login if a local command waits for one"],
    ["A changed label, on GitLab or Azure DevOps", "the labels it had before, since those two send both"]]), sub="shown when they apply")}""", id_="p-wec-form")
    result = wcard("Which automation would start", say("<b>Rule 9, Fix billing issues</b>, and it would run the skill <b>fix</b>.", "ok", "ready") +
                   say("It would not get far now: build3&#39;s network proxy is down.", "", "fix"), id_="p-wec-result", end='<a class="link" href="#">Open rule 9</a>')
    why = [
        (1, "a schedule starts it, not an event on a forge"), (2, "its label is pi:frontend"), (3, "starts on a comment with @pi, and this is a label"), (4, "listens to GitLab, and is off"),
        (5, "spent: it matches nothing until a person arms it again"), (6, "a schedule starts it"), (7, "its label is pi:triage"), (8, "its label is pi:fix"),
        (10, "a watch source starts it"), (11, "a watch source starts it"), (12, "a schedule starts it"), (13, "a schedule starts it")]
    others = wcard("The others, and why not", wt([("Rule", True), ("Automation", False), ("Why not", False)], [[str(n), RULES[n]["name"], t] for n, t in why], "wt--why"), id_="p-wec-others", sub=str(len(why)))
    checks = wcard("A real delivery must also pass", nexts([
        ("shield", "Its signature", "that it comes from the forge"), ("key", "Who did it", "write access, asked of the forge; never pi-dispatch&#39;s own comments"),
        ("folder", "Its repository", "that it is connected here, and on Azure DevOps the one the rule names"), ("layers", "Not twice", "the same delivery, and the same task and skill within 10 minutes")]), id_="p-wec-checks")
    states = wcard("Other answers", tiles11([
        (None, "No automation would start", "Each rule says why under The others. Nothing would happen.", '<a class="link" href="#">New automation for this event</a>'),
        ("ready", "A comment that borrows a skill", "&#8220;@pi triage&#8221; matches rule 3, Answer @pi in comments. Its next word, triage, is rule 7&#39;s skill, so the task runs triage. Everything else stays rule 3&#39;s.", ""),
        (None, "It goes to the task at work", "web#520 is being worked on, so the comment would reach that attempt as a message, or start one when it ends. It starts no second task.", ""),
        (None, "It answers a question", "api#131 waits for an answer, so a reply on it would be that answer, and gh-2f6a goes on.", ""),
        (None, "An earlier rule takes it", "Rule 14 would match too, if rule 2 were not there: the first rule that matches takes the event.", ""),
        (None, "A local command listens too", "Beside the rule that wins, a command on a machine may wait for the same event. It is told that something happened, never the text.", ""),
        ("run", "It would wait", "On Saturday at 04:00 the first group is the marked one: everything is quiet until 06:00 UTC, and then it starts. It spends nothing and keeps its place.", ""),
        ("run", "The queue is paused", "Paused by ops at 14:20. It waits until someone resumes it, and nothing below that row is asked.", ""),
        (None, "A row that could not be read", "Not known, with why: a machine that does not say which job image it has, say. It is never counted as passed, and the worker asks it again.", ""),
        (None, *NEVER_OTHER[0][:2], ""), (None, *NEVER_OTHER[1][:2], ""),
        ("fix", "It could not be checked", "The comment is longer than 4,096 characters. No delivery was sent or queued, and nothing was spent.", ""),
        ("fix", "The triggers file does not load", "No rule can be judged until it does.", '<a class="link" href="#">Check a whole file</a>'),
    ]), id_="p-wec-states")
    inner = (head("Automations", "Describe an event: which automation would start, and what its task would meet.") + views(AUTO_VIEWS, "Check an event", "Automation views") +
             two_cols(form + result + meet_card(), others + never_card("p-wec-never")) + whole_file_card() +
             at("/automation/check", "every row of what it would meet, what the check leaves out, the page as a viewer reads it, and its other answers") + meet_opened() + two_cols(whole_file_results(), checks) +
             viewer_card("p-wec-viewer", "the whole page: the form, the rule that would match, the others, what the task would meet, what never takes effect, and the whole-file check",
                         "nothing of the check; the links to change a limit open pages a viewer reads without their buttons",
                         "You may check an event too: it reads the files and changes nothing.") + states)
    return wshell("Automations", ["Automations", "Check an event"], inner)


# ---------------------------------------------------------------- WorkFlowsMap: Automations > Map
# What the graph model can know (admin/src/graph-model.mjs): a forge's skills and a folder on another machine are not readable
# from here; a folder's skills are read at its newest commit, with the steps they declare, what their text names and what they
# chained to; a starter's own skills are read from its folder, and only a rule starts those, so nothing chains to or from them.
# Every schedule starts itself again. Runs and money are one window, the last 30 days.
def paid30(n):
    return f'${RULES[n]["paid30"]:.2f}' if RULES[n]["paid30"] else "nothing paid"


def map_node(x, y, w, text, sub, kind="", badge_=False, ring_=False, title="", inner=False):
    """One chip: an automation (a pill) or a skill (a box). Its state is its outline, and stands in words under its name; a dot
    is a warning and a ring says other runs may chain to it. Each says itself in its title, in the key and in the list."""
    pill = kind.startswith("t")
    tx = x + (14 if not ring_ else 27)
    t = [f'<a href="#" class="fmap__n fmap__n--{kind}"{' aria-current="true"' if kind == "t-on" else ""}><title>{title or text}</title>']
    if inner:
        t.append(f'<rect class="fmap__in" x="{x + 4}" y="{y + 4}" width="{w}" height="38" rx="9"/>')
    t.append(f'<rect x="{x}" y="{y}" width="{w}" height="38" rx="{19 if pill else 0 if kind == "own" else 9}"/>')
    if kind == "own":   # square, with a spine: a starter's own skill differs from one that was read by its shape, not its ground
        t.append(f'<path class="fmap__sp" d="M{x + 6} {y} v38"/>')
    if ring_:
        t.append(f'<circle class="fmap__ring" cx="{x + 15}" cy="{y + 19}" r="5"/>')
    t.append(f'<text class="b" x="{tx}" y="{y + 17}">{text}</text><text class="s" x="{tx}" y="{y + 31}">{sub}</text>')
    if badge_:
        t.append(f'<circle class="fmap__dot" cx="{x + w - 9}" cy="{y + 6}" r="5"/>')
    return "".join(t) + "</a>"


def map_wire(x1, y1, x2, y2, kind, on=False):
    mx = (x1 + x2) / 2
    return f'<path class="fmap__w fmap__w--{kind}{" is-on" if on else ""}" d="M{x1} {y1} C{mx:.0f} {y1} {mx:.0f} {y2} {x2 - 2} {y2}"/>'


def map_svg():
    """Groups top to bottom: what this machine cannot read, then each folder at its newest commit. Left to right: what starts, the
    skill it starts, what that skill chained to or may call, and what that one calls."""
    W, ROW = 716, 48
    TX, TW, SX, SW, CX, CW, DX, DW = 12, 172, 214, 152, 394, 150, 570, 134
    out, y = [], 0

    def box(title, sub, rows, extra=0):
        nonlocal y
        h = 40 + rows * ROW + 4 + extra
        out.append(f'<rect class="fmap__g" x="0.75" y="{y + .75}" width="{W - 1.5}" height="{h}" rx="14"/><text class="g" x="14" y="{y + 25}">{title}</text><text class="s" x="{W - 14}" y="{y + 25}" text-anchor="end">{sub}</text>')
        top, y = y + 40, y + h + 12
        return top
    mid = lambda t, r: t + r * ROW + 19

    def trig(t, r, n, text, kind="t", **k):
        runs = f'rule {n} · {RULES[n]["runs30"]} run{"s" if RULES[n]["runs30"] != 1 else ""} · {paid30(n)}' if n not in (5, 11, 12) else {5: "once · spent by gh-40a1", 11: "rule 11 · 12 issues, no skill", 12: "rule 12 · 30 refused"}[n]
        return map_node(TX, t + r * ROW, TW, text, runs, kind, **k)

    def skill(t, r, text, sub, kind="s", **k):
        return map_node(SX, t + r * ROW, SW, text, sub, kind, **k)

    def call(t, r, text, sub, kind="s", **k):
        return map_node(CX, t + r * ROW, CW, text, sub, kind, **k)
    starts = lambda t, a, b, on=False: map_wire(TX + TW, mid(t, a), SX, mid(t, b), "config", on)

    def again(t, on=False):
        """A schedule starts itself again: its own loop, under its chip."""
        x, yb = TX + 30, t + 38
        return f'<path class="fmap__w fmap__w--arm{" is-on" if on else ""}" d="M{x} {yb} v7 q0 8 8 8 h56 q8 0 8 -8 v-5"/><text class="l" x="{x + 82}" y="{yb + 15}">and again</text>'

    far = "not readable from this machine"
    t = box("GitHub", f"{far} · ran in acme/web, acme/api, acme/billing", 6)
    out += [starts(t, 0, 0), starts(t, 1, 1), starts(t, 2, 2), starts(t, 3, 3), starts(t, 4, 3), starts(t, 5, 5)]
    out += [trig(t, 0, 2, "label pi:frontend"), trig(t, 1, 3, "@pi in a comment"), trig(t, 2, 7, "label pi:triage, twice"), trig(t, 3, 8, "label pi:fix"), trig(t, 4, 9, "label pi:fix-billing"), trig(t, 5, 5, "#40 closes", "t-spent")]
    out += [skill(t, r, n, "not read here", "unv") for r, n in ((0, "frontend-fix"), (1, "answer"), (2, "triage"), (3, "fix"))] + [skill(t, 5, "release-notes", "not read here", "spent")]
    t = box("GitLab", f"{far} · ran in acme/billing-ui", 1)
    out += [starts(t, 0, 0), trig(t, 0, 4, "opened or updated, off", "t-spent", badge_=True, title="Rule 4, off. A warning: it starts on opened and updated, so a skill that pushes can loop with another bot"), skill(t, 0, "review", "not read here", "unv")]
    t = box("shop, on mini2", far, 1)
    out += [starts(t, 0, 0), trig(t, 0, 10, "watch shop-5xx"), skill(t, 0, "triage-incident", "not read here", "unv")]
    t = box("no folder", "the worker does it itself", 1)
    out += [trig(t, 0, 11, "watch deploys")]
    t = box("site, on mini1", "newest commit 4c1e9a0 · 1 skill", 1, 16)
    out += [map_wire(TX + TW, mid(t, 0), SX, mid(t, 0) + ROW + 72, "config"), again(t), trig(t, 0, 1, "every night 03:00"), call(t, 0, "lint-fix", "nothing reaches it", "orphan")]
    t = box("Light dev help&#39;s own skills", "starters/dev-light, on mini1 · only a rule starts these", 1)
    out += [skill(t, 0, "tidy", "read in its folder", "own"), call(t, 0, "answer", "read in its folder", "own"), map_node(DX, t, DW, "fix", "read in its folder", "own")]
    t = box("pm, on mini1", "newest commit 9d02b7c · 5 skills, and 2 inside one", 3, 16)
    out += [starts(t, 0, 0, True), map_wire(SX + SW, mid(t, 0), CX, mid(t, 0), "seen", True), map_wire(SX + SW, mid(t, 0), CX, mid(t, 1), "maybe", True), map_wire(CX + CW, mid(t, 0), DX, mid(t, 0), "uses"),
            f'<path class="fmap__w fmap__w--uses" d="M{CX + 112} {t + 38} V{t + ROW - 1}"/>', again(t, True)]
    out += [trig(t, 0, 6, "Mondays 06:00", "t-on"), skill(t, 0, "weekly-report", "declares no steps", "s-on"),
            call(t, 0, "week-mail", "chained 4&#215;, Monday", "s", ring_=True, title="week-mail. weekly-report chained to it 4 times in 30 days, last on Monday. Other runs may start it. It declares 2 steps"),
            map_node(DX, t, DW, "notify", "not found here", "far", title="week-mail&#39;s step 2 uses notify, which is not found here: the shared skills could not be read from this machine"),
            skill(t, 1, "old-report", "could not be read", "s", badge_=True, title="old-report. A warning: its file could not be read, so nothing is known of it"),
            call(t, 1, "week-chart", "step 1; holds 2", "s", inner=True, title="week-chart. week-mail&#39;s step 1 uses it, and weekly-report&#39;s text names it. It holds 2 skills of its own, which no rule can start")]
    out += [starts(t, 2, 2), again(t + 2 * ROW), trig(t, 2, 13, "every day 06:00"), skill(t, 2, "roadmap-keeper", "declares no steps", "s")]
    t = box("docs, on mini1", "newest commit 5e02b1c · 0 skills", 1, 16)
    out += [starts(t, 0, 0), again(t), trig(t, 0, 12, "every night 05:00"), skill(t, 0, "docs-fix", "not in that commit", "far", title="docs-fix is not in the newest commit, and the shared skills could not be read from here")]
    h = y - 12 + 1
    return (f'<div class="fmap" tabindex="0" role="group" aria-label="The map. It scrolls inside its card"><svg class="fmap__svg" viewBox="0 0 {W} {h}" width="{W}" height="{h}" role="img" '
            f'aria-label="What starts which skill, and what each skill calls. The List view says the same in words.">{"".join(out)}</svg></div>')


def key_item(svg, word, small):
    return f'<li><svg width="44" height="24" aria-hidden="true">{svg}</svg><span><b>{word}</b><small>{small}</small></span></li>'


def key_card():
    b = lambda k, extra="": f'<g class="fmap__n fmap__n--{k}">{extra}<rect x="2" y="3" width="38" height="16" rx="{8 if k.startswith("t") else 0 if k == "own" else 5}"/>{'<path class="fmap__sp" d="M8 3 v16"/>' if k == "own" else ""}</g>'
    w = lambda k: f'<path class="fmap__w fmap__w--{k}" d="M2 11 H42"/>'
    skills = "".join(key_item(*x) for x in [
        (b("s"), "read", "in the folder&#39;s newest commit"), (b("own"), "a starter&#39;s own", "only a rule starts it"), (b("unv"), "not read here", "a forge&#39;s, or on another machine"),
        (b("far"), "not found here", "and the shared skills could not be read"), (b("bad"), "missing", "in no place it can be"), (b("orphan"), "faint", "nothing reaches it, or its rule is spent or off"),
        (b("s", '<rect class="fmap__in" x="5" y="6" width="38" height="16" rx="5"/>'), "holds others", "skills inside it, which no rule can start")])
    wires = "".join(key_item(*x) for x in [
        (w("config"), "starts", "the rule names this skill"), (w("uses"), "calls", "one of its steps says it uses it"), (w("seen"), "chained", "a run asked for a run of it"),
        (w("maybe"), "possible", "its text names it: a guess"), (w("arm"), "and again", "a schedule starts itself again")])
    marks = "".join(key_item(*x) for x in [
        ('<circle class="fmap__dot" cx="22" cy="11" r="5"/>', "a warning", "its title says which"), ('<circle class="fmap__ring" cx="22" cy="11" r="5"/>', "may be chained to", "other runs may start it"),
        ('<text class="l" x="22" y="15" text-anchor="middle">once</text>', "one time", "it starts once, and is then spent")])
    return wcard("Key", f'<div class="fmap-key"><div><h3 class="wf-h3">Skills</h3><ul>{skills}</ul></div><div><h3 class="wf-h3">Lines</h3><ul>{wires}</ul></div><div><h3 class="wf-h3">Marks</h3><ul>{marks}</ul></div></div>', id_="p-wfm-key")


LIST_ROWS = {  # starts on, its skill and that skill's state, where, how the last run ended, calls and marks
    1: ("every night 03:00", "tidy, of Light dev help", "site", "completed", ""), 2: ("label pi:frontend", "frontend-fix, not read here", "GitHub", "at work", ""), 3: ("@pi in a comment", "answer, not read here", "GitHub", "completed", ""),
    4: ("opened or updated", "review, not read here", "GitLab", "completed", "off; can loop"), 5: ("#40 closes", "release-notes, not read here", "GitHub", "completed", "once, spent by gh-40a1"),
    6: ("Mondays 06:00", "weekly-report, read", "pm", "completed", "chained to week-mail 4&#215;; possible: week-chart"), 7: ("label pi:triage", "triage, not read here", "GitHub", "waits for you", "2 runs a label"),
    8: ("label pi:fix", "fix, not read here", "GitHub", "at work", ""), 9: ("label pi:fix-billing", "fix, not read here", "GitHub", "refused", ""), 10: ("watch shop-5xx", "triage-incident, not read here", "shop, on mini2", "completed", ""),
    11: ("watch deploys", "none", "no folder", "filed an issue", ""), 12: ("every night 05:00", "docs-fix, not in the newest commit", "docs", "refused", ""), 13: ("every day 06:00", "roadmap-keeper, read", "pm", "completed", "one move waits for you")}
assert set(LIST_ROWS) == set(RULES)


def flowsmap_page11():
    tools = (f'<div class="fmap-tools"><div class="seg" role="group" aria-label="View"><a href="#" aria-current="page">Map</a><a href="#">List</a></div>'
             f'<span class="fmap-zoom"><button class="roundbtn" type="button" aria-label="Zoom out">{ic("minus", "ic ic--sm")}</button><button class="roundbtn" type="button" aria-label="Zoom in">{ic("plus", "ic ic--sm")}</button>'
             f'<button class="roundbtn" type="button" aria-label="Fit the map">{ic("fit", "ic ic--sm")}</button></span><span class="muted">Runs and money of the last 30 days</span></div>')
    card_ = wcard("What starts what", tools + map_svg(), id_="p-wfm-map", end='<a class="link" href="#">Show full paths</a>')
    sel_ = wcard("Weekly report", props([
        ("Starts", "every Monday at 06:00 UTC"), ("Schedule", code("0 7 * * 1")), ("Skill", "weekly-report, in the newest commit"), ("Folder", "pm, at 9d02b7c"), ("Runs", "4 in 30 days"),
        ("Last", "completed, on Monday"), ("Next", "Monday 14 Dec at 06:00 UTC"), ("Paid", f"{paid30(6)} in 30 days"), ("Chained to", "week-mail, 4 times; last on Monday"),
        ("May call", "week-chart: its text names it"), ("May be chained to", "no"), ("Loops in its text", "one: for each project")]) +
        acts(btn("Open the automation", ""), btn("Its runs", "ghost", "runs")), sub="rule 6, selected", id_="p-wfm-selected")
    find = wcard("What the map finds", nexts([
        ("attention", "Docs nightly starts a skill that is not there", "docs-fix is not in the newest commit of docs. It may be in the shared skills, which could not be read from here"),
        ("attention", "week-mail calls notify, which is not found here", "its step 2 names it. It may be in the shared skills, which could not be read from here"),
        ("attention", "Review merge requests can loop", "it starts on opened and updated: a skill that pushes can set off another bot, and back"),
        ("attention", "old-report could not be read", "so nothing may chain to it, and nothing it calls is drawn"),
        ("info", "lint-fix is reached by nothing", "no rule starts it, no step uses it, and no run may chain to it"),
        ("info", "weekly-report declares no steps", "so week-chart is only a possible call")]), id_="p-wfm-find")
    not_ = wcard("Not on the map", nexts([
        ("info", "1 run with no rule", "its record names one that is no longer there"), ("refused", "2 chains refused", "by the gate, or by the limits: 1 deep, 2 a run, in the same folder"),
        ("beat", "Always on, and learning", "they run no skill of a repository")]), id_="p-wfm-not")
    rows = []
    for n, (on, sk, where, last, marks) in LIST_ROWS.items():
        r = RULES[n]
        rows.append([str(n), on, sk, where, f'{r["runs30"]}, {last}', paid30(n), marks])
    list_ = wcard("The List view", wt([("Rule", True), ("Starts on", False), ("Skill, and its state", False), ("Where", False), ("Runs, the last", False), ("Paid", True), ("Chains, calls and marks", False)], rows) +
                  note("The same in words, with no script. Under it, what nothing reaches: lint-fix."), sub="the other half of Map and List", id_="p-wfm-list")
    chips = "".join([
        map_wire(184, 31, 214, 31, "config"), map_node(12, 12, 172, "#40 closes", "once · rule 5, before it ran", "t"), map_node(214, 12, 152, "release-notes", "not read here", "unv"),
        map_wire(184, 79, 214, 79, "config"), map_node(12, 60, 172, "every night 05:00", "rule 12 · 30 refused", "t"), map_node(214, 60, 152, "docs-fix", "missing", "bad"),
        map_node(394, 12, 180, "answer", "a setting that does nothing", "own", badge_=True), map_node(394, 60, 180, "fix it now", "no skill can have this name", "bad")])
    drawn_ = (f'<div class="fmap" tabindex="0" role="group" aria-label="Chips in other states"><svg class="fmap__svg" viewBox="0 0 716 110" width="716" height="110" role="img" aria-label="A one-shot that has not run yet, a rule whose skill is missing, '
              f'a starter&#39;s skill with a setting that does nothing, and a name no skill can have">{chips}</svg></div>')
    states = wcard("The map in its other states", f'{banner("failed", "failed", "No triggers file found", "The map has nothing to draw. Settings says where the file should be.", small=True)}'
                   f'{banner("failed", "failed", "The triggers file does not load", "Rule 7: run.flw is not a field this release knows. Nothing is drawn until it loads, rather than a part that looks whole.", small=True)}' + drawn_ + tiles11([
                       (None, "Nothing selected", "Select a chip to see its schedule, its skill, its runs and what it chained to. Until then no line is blue.", ""),
                       (None, "Full paths", "An operator may show whole folder paths, for as long as the address says so. A viewer always reads a folder&#39;s last name.", ""),
                       (None, "Moving around", "Drag to move, scroll or the buttons to zoom. Tab reaches every chip, Enter selects it, Escape lets go.", ""),
                       (None, "More than it draws", "At most 16 folders are read, and 64 skills of each. Past that, a line says that some were left out.", ""),
                       ("fix", "A rule&#39;s skill that is missing", "Red and dashed, when every place it could be was read and none has it. Nothing the rule starts can run: add the skill, or turn the rule off.", ""),
                       (None, "Skills from elsewhere", "The shared skills and each staged package have a group like the starter&#39;s. Only a rule starts those.", ""),
                       (None, "An old setting that does nothing", "A starter&#39;s or a shared skill whose file lets other runs start it has a dot: only a rule can.", ""),
                       (None, "A name no skill can have", "Its chip says so: no commit can ever make it work. Change the name.", ""),
                       (None, "A one-shot that has not run yet", "Drawn whole, with the word once. It turns faint when it is spent.", ""),
                       (None, "On a phone", "The map keeps its size and scrolls inside its card. The List view is the easier read there.", "")]), id_="p-wfm-states")
    inner = (head("Automations", "Which rule starts which skill, what each skill calls, and what nothing reaches.") + views(AUTO_VIEWS, "Map", "Automation views") +
             f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{card_}{key_card()}</div><div class="wf-stack">{sel_}{find}{not_}</div></div>' +
             at("/automation/map", "its list, the page as a viewer reads it, and its other states") + list_ +
             viewer_card("p-wfm-viewer", "the whole map and its list, with run counts, what was paid, and the chip you select", "full folder paths; the button to the automation opens its page without Edit",
                         "The map is the same for you.") + states)
    return wshell("Automations", ["Automations", "Map"], inner)


# ---------------------------------------------------------------- WorkWatchLearn: a watch, its findings, their issue and the board
JEV = "openrouter/typesafe/jev-1.13"


def drawn(words="Drawn at 15:39 UTC"):
    """These pages are drawn once: Reload reads them again (/automation/watch and the board hold no live part)."""
    return f'<span class="muted">{words}</span>{btn("Reload", "", "rerun")}'


def sources_card():
    rows = [
        [mark(None), '<span class="wt__r"><b>prod-alerts</b><small>sent to us, signed with hmac-sha256</small></span>', "12m ago", "at most 1,000 a day", "24 in a cooldown, none over a cap", f'{btn("Change", "")}{btn("Delete", "ghost")}'],
        [mark(None), '<span class="wt__r"><b>release-hook</b><small>sent to us, signed with hmac-sha256</small></span>', "27m ago", "at most 200 a day", "none", f'{btn("Change", "")}{btn("Delete", "ghost")}']]
    return wcard("Sources", wts([("Source", False), ("Last delivery", False), ("Takes", False), ("Held back so far", False), ("", False)], [r[:-1] + [f'<span class="tk__acts">{r[-1]}</span>'] for r in rows]) +
                 note("Whether a source&#39;s secret is set is not known here: doctor checks it on the machine that receives it."), sub="2", id_="p-wwl-sources", end='<a class="link" href="#">Add a source</a>')


def rules_card():
    act = f'<span class="tk__acts">{btn("Change", "")}{btn("Delete", "ghost")}</span>'
    rows = [
        [mark(None), '<span class="wt__r"><b>shop-5xx</b><small>rule 10, from prod-alerts</small></span>', '<span class="wt__r">triage-incident<small>looks into it, read-only</small></span>', "9 of 12 today", "6 running, the longest 5h 48m", "24 in a cooldown", act],
        [mark(None), '<span class="wt__r"><b>deploys</b><small>rule 11, from release-hook</small></span>', '<span class="wt__r">no model<small>keeps an issue in acme/shop</small></span>', "1 of 20 today", "1 running, 5h 33m", "none", act]]
    return wcard("Watch rules", wts([("Rule", False), ("What it starts", False), ("Findings", False), ("Cooldowns", False), ("Held back so far", False), ("", False)], rows) +
                 note("A finding never chooses the skill, the model, the folder or a permission."),
                 sub="2", id_="p-wwl-rules", help_="a watch rule", end='<a class="link" href="#">Add a rule</a>')


def findings_card():
    rows = [
        [mark(None), "15:27", '<span class="wt__t"><b>search, TimeoutError</b><small>warning, 6 events</small></span>', "file an issue (0.71)", '<a class="link" href="#">acme/shop#91</a>', "5h 48m left"],
        [mark(None), "14:10", '<span class="wt__t"><b>checkout, TimeoutError</b><small>error, 37 events</small></span>', "investigate (0.82)", code("local-7f21"), "4h 31m left"],
        [mark(None), "11:31", '<span class="wt__t"><b>payments, ProviderTimeout</b><small>critical, 112 events</small></span>', "investigate (0.74)", code("local-6c10"), "1h 52m left"],
        [mark(None), "09:02", '<span class="wt__t"><b>checkout, AbortError</b><small>error, 8 events</small></span>', "ignore (0.93)", "nothing", "over"]]
    return wcard("shop-5xx: findings", wts([("When", False), ("Finding", False), ("Decision", False), ("Result", False), ("Cooldown", False)], rows) +
                 note("Open a finding for its checks, how sure the decision was, and what it led to."), sub="9 today, 4 of them here", id_="p-wwl-findings", end='<a class="link" href="#">Its board</a>')


def delete_card():
    rule = confirm("danger", "Delete watch rule shop-5xx", ["Rule 10 is removed: its findings are kept, and no new finding of its starts anything", "Rules 11, 12 and 13 become 10, 11 and 12",
                                                            "Audited as watch-rule-set"], "Add watch rule shop-5xx back, at its row", "Delete shop-5xx")
    source = confirm("danger", "Delete watch source release-hook", ["Its deliveries are refused from the receiver&#39;s next start", "Audited as watch-source-set"], "Add watch source release-hook back", "Delete release-hook")
    refused = tiles11([("fix", "A rule still reads it", "Refused: the rule deploys takes its findings from release-hook. Delete that rule first, or point it at another source. Nothing was changed.", ""),
                       ("fix", "A dispatcher still reads it", "Refused: infra-dispatch and release-watch read the rule deploys. Take it out of both first. Nothing was changed.", "")], 2)
    return wcard("Delete opens this", f'<div class="wf-two">{rule}{source}</div>' + refused, id_="p-wwl-delete", sub="once nothing reads them any more")


def finding_card():
    steps = [("14:10", "shield", "prod-alerts sent it, and its signature holds"), ("14:10", "done", "The rule matched: 37 events in 10 minutes, it asks 5. No cooldown"),
             ("14:11", "spend", f"{JEV} decided <b>investigate</b>, sure 0.82, for $0.00002"), ("14:11", "bolt", "It started triage-incident, read-only, in " + code("local-7f21")),
             ("14:17", "done", "local-7f21 completed for $0.11, and proposed a board")]
    probs = wt([("Option", False), ("Probability", True), ("Acts from", True)], [["<b>investigate</b>", "0.82", "0.70"], ["file an issue", "0.15", "when no other does"], ["ignore", "0.03", "0.90"]])
    ev = (f'<h4 class="wf-h4">Samples, with secrets taken out</h4>{yaml_block("Checkout TimeoutError: pool acquire exceeded the wait limit.", "A sample")}'
          f'<h4 class="wf-h4">What the decision model saw</h4>{yaml_block("service: checkout · error.type: TimeoutError · severity: error · count: 37 · window: 10m", "Its fields")}'
          f'<h4 class="wf-h4">What the job asked</h4>{yaml_block("errors_by_minute: sum(rate(checkout_errors[5m])), 60 rows, trace q1", "Its query")}'
          f'{acts(btn("Download as JSON", "", "folder"))}<p class="wf-sys__l">For operators only, and gone after 7 days. It is untrusted text: shown as it came, never followed.</p>')
    story = "".join(f'<li><span class="wf-act__t">{t}</span>{sm(g)}<span>{x}</span></li>' for t, g, x in steps)
    return wcard("checkout, TimeoutError", f'<ol class="wf-act">{story}</ol>' +
                 fold("How sure it was", probs, open_=True, sub="3 options a person wrote") + fold("Evidence", ev, open_=True, sub="operators only"), sub="a finding of shop-5xx, at 14:10", id_="p-wwl-finding")


def issue_card():
    """Only a finding that files one has an issue (watch-runtime.mjs): one that is looked into, or ignored, has none."""
    return wcard("The issue a finding keeps", props([
        ("Issue", '<a class="link" href="#">acme/shop#91</a>'), ("Says", "warning, 6 events: the latest count"), ("Last updated", "15:27, when the rule admitted it"), ("Closes", "after 6h with no new event"), ("Last close", "none yet")]) +
        nexts([("rerun", "One issue a finding, however often it comes back", "its count and severity are updated. It holds no sample and no field of the finding"),
               ("clock", "Busy is not quiet", "events held back by the cooldown still count as activity"),
               ("attention", "If one arrives while it closes", "it opens again at once, and the page says so"), ("slot-held", "At most 4,096 issues a source", "a new one past that is refused; those there still update")]),
        sub="search, TimeoutError, at 15:27", id_="p-wwl-issue", end='<a class="link" href="#">Change when it closes</a>')


# The board's sample agrees with itself: the events a minute add up to the finding's own count, and the peak is the line's.
PAYMENTS = [2, 4, 6, 9, 14, 19, 22, 17, 11, 8]       # 11:22 to 11:31, the ten minutes rule 10 counts over: 112
CHECKOUT = [1, 1, 2, 3, 3, 4, 5, 6, 6, 6]            # 14:01 to 14:10: 37
assert sum(PAYMENTS) == 112 and sum(CHECKOUT) == 37


def board_line(pts, first, last, label):
    top = max(pts)
    line = " ".join(f"{6 + i * 32:.0f},{78 - v / top * 64:.0f}" for i, v in enumerate(pts))
    return (f'<svg class="wwb-line" viewBox="0 0 300 84" preserveAspectRatio="none" role="img" aria-label="{label}, from {first} to {last}: from {pts[0]} to {top} at most, and {pts[-1]} at the end">'
            f'<line x1="0" x2="300" y1="80" y2="80"/><polyline points="{line}"/></svg><p class="wwb__ax"><span>{first}</span><span>at most {top} a minute</span><span>{last}</span></p>')


def blk(title, body, trace, wide=False):
    return f'<article class="wwb__b{" wwb__b--wide" if wide else ""}"><h3>{title}</h3>{body}<small>Trace {trace}</small></article>'


def board_card():
    blocks = "".join([
        blk("Payment timeouts", '<p class="wwb__n">112 <span>in 10 minutes</span></p>', "q1"), blk("Timeouts a minute", board_line(PAYMENTS, "11:22", "11:31", "Payment timeouts a minute"), "q1", True),
        blk("Slowest routes", wt([("Route", False), ("Timeouts", True), ("p95", True)], [["/payment/charge", "88", "12.4s"], ["/payment/refund", "24", "9.6s"]]), "q2", True),
        blk("What it looks like", "<p>The provider answers late from 11:22. Nothing was released since yesterday.</p>", "n1"),
        blk("Ideas", "<ul><li>the provider slowed down</li><li>our own wait limit is too short</li></ul>", "h1"),
        blk("In order", "<ol><li>11:22 the first timeouts</li><li>11:28 the peak, 22 a minute</li><li>11:31 shop-5xx admits it</li></ol>", "t1", True)])
    return wcard("shop-5xx&#39;s board", f"""{say("The job on checkout&#39;s timeouts proposed a board of 2 blocks. Only an operator adopts it.")}
  <div class="tk__acts">{btn("Preview adoption", "primary", "eye")}{btn("Freeze the board", "", "slot-held")}{btn("Back to version 1", "ghost", "rerun")}{btn("Clear the board", "ghost")}</div>
  <div class="wwb">{blocks}</div>""", sub="version 2. Who adopted it is in the audit log", id_="p-wwl-board", end='<a class="link" href="#">All findings</a>')


def adopt_card():
    proposed = f'<div class="wwb">{blk("Checkout timeouts a minute", board_line(CHECKOUT, "14:01", "14:10", "Checkout timeouts a minute"), "q1", True)}{blk("What fills the pool", "<p>Report queries hold their connection for 40s. The pool has 20.</p>", "n1")}</div>'
    bar = confirm("safe", "Adopt local-7f21&#39;s proposal on shop-5xx&#39;s board", [
        "<b>Replaces the 6 blocks with these 2.</b> The board goes from version 2 to 3", "Version 2 is kept, as the last 20 are, so you can go back to it",
        "Its values are the job&#39;s: they are data, and the next look at a finding reads them as data. Adopting runs nothing", "Audited as board-adopt, before it changes"], "Back to version 2", "Adopt this board", extra=proposed)
    return wcard("Preview adoption opens this", bar + tiles11([
        ("fix", "The board changed meanwhile", "Refused: the board is at version 3 now, and this preview was of version 2. Look at it again. Nothing was changed.", ""),
        (None, "Frozen", "No proposal can be adopted until a person unfreezes it. Unfreeze stands in place of Freeze, after a preview.", btn("Unfreeze the board", "")),
        (None, "Back to an older version, or Clear", "Each opens a preview like this one, in red: it takes blocks away. Clear leaves the older versions to go back to.", ""),
        (None, "Nothing adopted yet", "No board yet. A job that looks into a finding may propose one.", "")], 2), id_="p-wwl-adopt")


def models_card():
    return wcard("Decision models", props([("Model", "jev-1.13, on OpenRouter"), ("Decisions", "26"), ("They chose", "investigate 9, an issue 6, ignore 11"), ("Known spend", "$0.0005"), ("No cost recorded", "2 of the 26")]) +
                 note("Counted over the findings kept here, at most 1,000: past that, and where a cost is missing, these are the least it can be."), id_="p-wwl-models")


# ---------------------------------------------------------------- WorkWatchLearn: the dispatchers (#776, #1097, #789)
def learn_card():
    """infra-dispatch, in shadow: what it may do and what it would have done."""
    return wcard("infra-dispatch, learning", f"""{stats([("Events admitted", "10", "today, by 2 watch rules"), ("Would have started", "3", "in shadow"), ("Answered", "6 of 8", "1 uncertain, 1 left for a person"), ("Spent", "$0.0038", "of its $0.02 a day")])}
  {banner("idle", "eye", "Shadow mode", "It decides each event its watch rules admit and writes down what it would have done. It starts no job and proposes nothing.", small=True)}
  {nexts([("eye", "Reads", "the watch rules shop-5xx and deploys"), ("bolt", "Would start", "triage-incident, read-only. It starts nothing")])}
  {note("One that decides stays in shadow. One that follows something in steps may start jobs a person listed for it: " + '<a class="link" href="#">release-watch</a>.')}""", id_="p-wwl-learn", end=btn("Pause", "", "pause"), sub="in shadow")


def may_card():
    """What a step may start (#1268): the list a person wrote, each automation real or in shadow, and the one button that stops all of it."""
    real = f'<span class="badge tone-ok">{ic("done")}starts it</span>'
    shadow = f'<span class="badge tone-idle">{ic("eye")}in shadow</span>'
    rows = [[f'<span class="wt__t"><b>triage-incident</b><small>reads only</small></span>', real, "3 this week", "a read-only job, inside this workflow&#39;s own $1.00", btn("Take off", "sm")],
            [f'<span class="wt__t"><b>upgrade</b><small>changes code, by the label pi:upgrade</small></span>', shadow, "9 of the last 10 right", "the issue deploys keeps, and no other", btn("Let it start", "sm")],
            [f'<span class="wt__t"><b>fix</b><small>changes code, by the label pi:fix</small></span>', shadow, "2 of 3 right", "the issue deploys keeps, and no other", "needs 9 right of its last 10"]]
    return wcard("What it may start", wt([("Automation", False), ("Now", False), ("So far", False), ("On what", False), ("", False)], rows) +
                 note("A person writes this list. One that changes code starts in shadow. Once 9 of its last 10 were right, you can let it start.") + acts(btn("Stop every start", "danger", "pause"), btn("Change the list", "", "edit")), sub="3 listed", id_="p-wwl-may", help_="what it may start")


def started_card():
    """What its steps started or would have, each with the step that asked, its task and what became of it; a shadow one waits for a person's word."""
    link = '<a class="link" href="#">{}</a>'.format
    judge = f'<div class="tk__acts">{btn("Right", "sm", "done")}{btn("Wrong", "sm ghost", "failed")}</div>'
    b = lambda tone, g, w: f'<span class="badge tone-{tone}">{ic(g)}{w}</span>'
    rows = [["15:31", f'<span class="wt__t"><b>upgrade</b><small>{link("wf-3c1a")}, step 2</small></span>', link("api#171"), b("idle", "eye", "would have started"), judge],
            ["15:18", f'<span class="wt__t"><b>triage-incident</b><small>{link("wf-3c1a")}, step 1</small></span>', link("local-9b13"), b("ok", "done", "finished, $0.06"), ""],
            ["11:02", f'<span class="wt__t"><b>upgrade</b><small>{link("wf-29d4")}, step 3</small></span>', link("api#168"), b("idle", "eye", "would have started"), "right, by sam"],
            ["10:40", f'<span class="wt__t"><b>fix</b><small>{link("wf-29d4")}, step 2</small></span>', link("api#168"), b("refused", "refused", "not started"), "a pull request was open on it"]]
    return wcard("What it started", wt([("At", False), ("Automation", False), ("On", False), ("What became of it", False), ("Your word", False)], rows) +
                 note("Each is written down before it starts, once per issue in a workflow. What it starts can start nothing more through it, and merges only by its own grant."), sub="the last 4, newest first", id_="p-wwl-started")


def letstart_card():
    return wcard("Let it start opens this", confirm("paid", "Let release-watch start upgrade", ["upgrade changes code: each start is a job of its own, by its own limits, on the issue that deploys keeps for the event",
                 "Of its last 10 in shadow, 9 were right and 1 was wrong", "Checked again before each start: this switch, the list, the issue is open, nothing else works on it, every budget and pause",
                 "A change to its instruction, its model or this list puts it back in shadow and starts the count again", "Audited as dispatcher-start-on"], "Put upgrade back in shadow", "Let it start upgrade"), sub="a person&#39;s alone", id_="p-wwl-letstart")


def suggests_card():
    """An automation a step proposed (#1268), as Home draws it too (#1462). Only a person adopts it, through New automation's own preview."""
    ideas = [("clock", "Look at api&#39;s errors an hour after each release", "Every weekday at 16:00, read-only, at most $0.10 a run. 3 releases this week had errors only after an hour.", "release-watch, wf-3c1a, step 2")]
    items = "".join(f'<li class="sg">{sm(g)}<div class="sg__m"><b>{t}</b><p>{by_agent(w)}</p><small>from {s}</small>{acts(btn("Look at it", "sm"), btn("Not now", "sm ghost"))}</div></li>' for g, t, w, s in ideas)
    return wcard(f'{pi_avatar("sm")} pi suggests', f'<ul class="sgs">{items}</ul>' + note("Look at it opens New automation, filled in. Nothing is made until you save it there. It goes after 30 days."), sub="1 automation", id_="p-wwl-suggests")


def disp_count():
    return stats([("Dispatchers", "2", "1 decides in shadow, 1 follows in steps"), ("Now", "1 waits", "1 reads its rules, none paused"), ("Decided today", "8 of 8", "infra-dispatch, for $0.0038"), ("Steps today", "2", "release-watch, for $0.09"),
                                      ("All of it", "$0.09", "of the deployment&#39;s $25.00 today"), ("Proposals", "1 waits", "an automation release-watch suggests")], id_="p-wwl-count")


def lanes_svg():
    """Today from 06:00 to 18:00, a lane a dispatcher: a dot is a decision that would have started something, a tick one that did
    nothing, a band a step at work and a hatched band a wait or a pause. The axis holds the hours anything happened in."""
    X = lambda hh, mm: (hh * 60 + mm - 360) / 720 * 100
    rh, h = 34, 68
    g = [f'<rect class="aw-bed" x="0" y="{i * rh + 4}" width="100%" height="{rh - 8}" rx="12"/>' for i in range(2)]
    g += [f'<line class="aw-day" x1="{X(t, 0):.2f}%" x2="{X(t, 0):.2f}%" y1="0" y2="{h}"/>' for t in (9, 12, 15)]
    band = lambda cls, lane, a, b, rx, w: f'<rect class="{cls}" x="{X(*a):.2f}%" y="{lane * rh + 10}" width="{X(*b) - X(*a):.2f}%" height="14" rx="{rx}"><title>{w}</title></rect>'
    g.append(band("aw-quiet", 0, (7, 10), (8, 20), 7, "Paused by ops, 07:10 to 08:20"))
    for hh, mm in [(14, 10), (11, 31), (10, 4)]:
        g.append(f'<circle class="aw-next" cx="{X(hh, mm):.2f}%" cy="17" r="5"><title>{hh}:{mm:02d} shop-5xx: would have started triage-incident</title></circle>')
    for hh, mm, w in [(9, 2, "ignore"), (12, 44, "uncertain"), (13, 5, "under its threshold"), (15, 12, "ignore"), (6, 30, "ignore"), (15, 27, "over its day limit, no call")]:
        g.append(f'<line class="aw-tick" x1="{X(hh, mm):.2f}%" x2="{X(hh, mm):.2f}%" y1="10" y2="24"><title>{hh:02d}:{mm:02d} {w}</title></line>')
    g += [band("aw-quiet", 1, (15, 18), (15, 28), 2, "waited 10 minutes"), band("aw-quiet", 1, (15, 31), (15, 46), 2, "waits until 15:46, or for a new release"),
          band("aw-step", 1, (15, 14), (15, 18), 2, "step 1, 15:14 to 15:18"), band("aw-step", 1, (15, 28), (15, 31), 2, "step 2, 15:28 to 15:31")]
    g.append(f'<line class="aw-now" x1="{X(15, 39):.2f}%" x2="{X(15, 39):.2f}%" y1="0" y2="{h}"><title>now, 15:39 UTC</title></line>')
    g += [f'<text class="aw-ax" x="{X(t, 0):.2f}%" y="{h + 16}" text-anchor="{"start" if t == 6 else "end" if t == 18 else "middle"}">{t:02d}:00</text>' for t in (6, 9, 12, 15, 18)]
    return (f'<svg class="aw-svg" height="{h + 22}" role="img" aria-label="Today from 06:00 to 18:00 UTC. infra-dispatch: 3 events it would have started something for, 5 decisions that did nothing, 1 event over its day limit, and a pause from 07:10 to 08:20. '
            f'release-watch: step 1 at 15:14, a wait, step 2 at 15:28, and a wait until 15:46.">{"".join(g)}</svg>')


def disp_today():
    key = ('<p class="aw-key"><span><i class="aw-k aw-k--next"></i>would have started something</span><span><i class="aw-k aw-k--tick"></i>did nothing</span><span><i class="aw-k aw-k--step"></i>a step at work</span><span><i class="aw-k aw-k--quiet"></i>a wait, or a pause</span></p>')
    return wcard("Today", f'<div class="aw"><ul class="aw-l"><li>{sm("flows")}<b>infra-dispatch</b><small>in shadow</small></li><li>{sm("flows")}<b>release-watch</b><small>in steps</small></li></ul>{lanes_svg()}</div>{key}', sub="a lane each, 06:00 to 18:00 UTC", id_="p-wwl-today")


def disp_each():
    def one(name, state, what, pairs, last, a):
        return (f'<article class="wf-tpl"><p class="wf-tpl__t"><a href="#">{name}</a>{state}</p><small>{what}</small>{props(pairs)}<span class="wf-tpl__c">{last}</span>{acts(*a)}</article>')
    shadow = f'<span class="badge tone-idle">{ic("eye")}Shadow</span>'
    waiting = f'<span class="badge tone-idle">{ic("hourglass")}Waiting</span>'
    cards = (one("infra-dispatch", shadow, "Decides each event its watch rules admit, and writes down what it would have done.",
                 [("Reads", "shop-5xx, deploys"), ("Model", "jev-1.13, a fresh container a decision"), ("Decisions today", "8 of 8"), ("Paid today", "$0.0038 of $0.02")], "15:27: an event was over its day limit, so no call was made", [btn("Open", ""), btn("Pause", "ghost", "pause")]) +
             one("release-watch", waiting, "After a release, looks at its errors in short steps until they settle.",
                 [("Reads", "deploys"), ("Model", "deepseek-v3.2, at most $0.10 a step"), ("Workflows", "1 open, at most 4"), ("Paid today", "$0.09")], "15:31: step 2 chose to wait 15 minutes", [btn("Open", ""), btn("Pause", "ghost", "pause")]) +
             f'<article class="wf-tpl"><p class="wf-tpl__t"><a href="#">{sm("plus")} Add one</a></p><small>It opens New automation with Learning chosen: what it reads, its model, its questions, what it would do, and its limits.</small>{acts(btn("Add a learning automation", "", "plus"))}</article>')
    return wcard("Each one", f'<div class="wf-tpls wf-tpls--3">{cards}</div>' +
                 note("infra-dispatch has a day limit of its own; release-watch has a limit for each workflow. Both count against the deployment&#39;s day."), sub="2", id_="p-wwl-each")


def resume_card():
    return wcard("Resuming one spends again, so it opens this", confirm("paid", "Resume infra-dispatch", ["It decides again each event its watch rules admit: at most 8 decisions and $0.02 a day, each at most $0.001",
                 "Events written down while it was paused stay paused", "Clears only this pause: a paused fleet or a pause window stays. Audited as dispatcher-resume"], "Pause infra-dispatch again", "Resume infra-dispatch"), sub="Pause needs no Confirm", id_="p-wwl-resume")


def disp_meet():
    yes = sm("done") + '<span class="sr">reads it</span>'
    inputs = wt([("Input", False), ("infra-dispatch", False), ("release-watch", False)], [["shop-5xx", yes, ""], ["deploys", yes, yes]])
    both = (f'<ol class="wf-act"><li><span class="wf-act__t">15:12</span>{sm("box")}<span><b>deploys</b>: a release of acme/api. '
            'release-watch started wf-3c1a; infra-dispatch ignored it, 0.95</span></li></ol>')
    return wcard("Where they meet", f'<div class="wf-two"><div><h4 class="wf-h4">What each reads</h4>{inputs}</div><div><h4 class="wf-h4">Events both acted on today: 1</h4>{both}</div></div>', id_="p-wwl-meet")


def journal_card():
    a = lambda i: f'<span class="wt__r"><span class="badge tone-ok">{ic("done")}answered</span><small>{i}</small></span>'
    none = f'<span class="badge tone-idle">{ic("minus")}no call</span>'
    rows = [
        ["15:27", '<span class="wt__t"><b>shop-5xx</b><small>6 matches, service=search</small></span>', "not asked", "nothing: its day limit held it", none, "nothing"],
        ["15:12", '<span class="wt__t"><b>deploys</b><small>1 match, service=api</small></span>', "act: ignore 0.95", "nothing", a("gen-…b302"), "$0.0004"],
        ["14:10", '<span class="wt__t"><b>shop-5xx</b><small>37 matches, service=checkout</small></span>', "act: investigate 0.81", "<b>start triage-incident, read-only</b>", a("gen-…7c1e"), "$0.0004"],
        ["13:05", '<span class="wt__t"><b>shop-5xx</b><small>7 matches, service=cart</small></span>', "act: under its threshold", "nothing, left for a person", a("gen-…19a4"), "$0.0004"],
        ["12:44", '<span class="wt__t"><b>shop-5xx</b><small>9 matches, service=checkout</small></span>', "act: no usable answer", "nothing", f'<span class="wt__r"><span class="badge tone-attention">{ic("attention")}uncertain</span><small>no response id</small></span>', "$0.0010 held"],
        ["07:41", '<span class="wt__t"><b>shop-5xx</b><small>5 matches, service=cart</small></span>', "not asked", "nothing: paused", none, "nothing"]]
    return wcard("Its journal", wt([("At", False), ("Event", False), ("Asked, and the answer", False), ("Would have", False), ("Proof", False), ("Cost", True)], rows) +
                 note("Answered has the provider&#39;s id as its proof. Uncertain has none, so its hold stays spent for the day and no second call is made."),
                 sub="infra-dispatch, newest first, 6 of 10 today", id_="p-wwl-journal", help_="the proof", end='<a class="link" href="#">release-watch instead</a>')


def limits_card():
    return wcard("Its day", f"""<div class="wf-meters">{meterrow("Decisions", "of its own limit", 1.0, "8", "8")}
  {meterrow("Paid", "$0.0010 of it held", 0.19, "$0.0038", "$0.02")}</div>
  {nexts([("refused", "1 event over its limit", "nothing was called for it"), ("pause", "1 event while it was paused", "07:10 to 08:20, by ops")])}
  {note("Each call holds one decision and its cap before it is made. The deployment&#39;s own windows count too.")}""", sub="UTC, until 00:00", id_="p-wwl-limits")


def engine_card():
    return wcard("How it decides", props([("Model", "jev-1.13, on OpenRouter"), ("Each decision", "a fresh container, at most $0.001"), ("It sees", "service, count, severity; never a sample or a message"), ("Asks", "one question, act, with the options a person wrote"),
                                          ("investigate", "would start triage-incident, from 0.70"), ("ignore", "does nothing, from 0.90")]), id_="p-wwl-engine")


def workflows_card():
    b = lambda tone, g, w: f'<span class="badge tone-{tone}">{ic(g)}{w}</span>'
    rows = [[mark(None), f"<b>{code('wf-3c1a')}</b>", b("idle", "hourglass", "waiting"), "2", "15:46, or deploys", "$0.09", "15:31"], [mark(None), code("wf-2f07"), b("refused", "refused", "refused on wake"), "4", "none", "$0.21", "yesterday 18:20"],
            [mark(None), code("wf-29d4"), b("ok", "done", "finished"), "3", "none", "$0.14", "yesterday 11:02"]]
    return wcard("release-watch: its workflows", wts([("Workflow", False), ("Phase", False), ("Steps", True), ("Next wake", False), ("Spent", True), ("Updated", False)], rows) +
                 note("An event starts a workflow, or wakes one that waits for it. Between its steps nothing runs: the host does the waiting."), sub="the last 3, newest first", id_="p-wwl-workflows", help_="a workflow", end=btn("Pause release-watch", "", "pause"))


def how_card():
    return wcard("How it runs", props([("Each step", "deepseek-v3.2, at most $0.10, 20 turns and 10 minutes, read-only, in a fresh container"), ("Waits", "5 to 60 minutes, or until an event"), ("Wakes on", "deploys"),
                                       ("Checkpoint", "at most 16 KB of notes, handed to the next step as data"), ("Bounds", "at most 4 open at once; each at most 6 steps, $1.00, 24 hours and 4 wakes an hour"), ("Wakes only for", "the same service: a release of another one starts a workflow of its own"), ("Jobs it started", "3 this week, all of them read-only")]), id_="p-wwl-how", sub="release-watch", end='<a class="link" href="#">Change</a>')


def steps_card():
    st = lambda k, g, b, t: f'<li class="wf-step wf-step--{k}">{sm(g)}<span><b>{b}</b><span class="wf-stepnote">{t}</span></span></li>'
    return wcard("Workflow wf-3c1a", f"""<ol class="wf-steps">
  {st("done", "done", "Step 1 · 15:14 to 15:18", "local-7d20, read-only, $0.05. It chose to wait 10 minutes, or for a new release")}
  {st("done", "clock", "Woke at 15:28", "Its time came. It was let in again: the same step, its limits, no pause, its credentials")}
  {st("done", "done", "Step 2 · 15:28 to 15:31", "local-82f4, read-only, $0.04. It chose to wait 15 minutes, or for a new release")}
  {st("now", "hourglass", "Waiting since 15:31", "Until 15:46 UTC, or a new release, whichever comes first. No container, no slot, no credential; no model runs")}
  {st("next", "minus", "Step 3", "A fresh job, let in again when it wakes")}
</ol>{fold("What waits for its next step", "<p>Nothing yet. An event that wakes it is listed here: its rule, and how many matched.</p>", sub="operators only")}""", sub="started by a release of acme/api, at 15:12", id_="p-wwl-steps")


def totals_card():
    return wcard("Its totals, against its limits", f"""<div class="wf-meters">{meterrow("Steps", "of its limit", 2 / 6, "2", "6")}
  {meterrow("Age", "ends tomorrow 15:12 at the latest", 27 / 1440, "27m", "24h")}
  {meterrow("Spent", "no step at work, nothing held", 0.09, "$0.09", "$1.00")}
  {meterrow("Wakes this hour", "of its limit", 0.25, "1", "4")}
  {meterrow("Checkpoint", "by step 2", 0.075, "1.2 KB", "16 KB")}</div>
  {acts(btn("Pause wf-3c1a", "", "pause"), btn("Cancel wf-3c1a", "danger", "cancel"))}
  {note("Waiting resets none of them. Each step also counts against the deployment&#39;s day.")}""", id_="p-wwl-totals")


def checkpoint_card():
    return wcard("Its checkpoint", props([("Written", "by step 2, at 15:31"), ("Size", "1.2 KB of 16 KB"), ("Holds", "its last step&#39;s notes and facts, at most its bound, for the next step"), ("Its words", "not shown")]) +
                 note("The last step&#39;s own notes for the next one. A model wrote them, so they are data for the next step, never instructions, and they are never shown here."), id_="p-wwl-checkpoint")


def control_card():
    cancel = keep_it(confirm("danger", "Cancel workflow wf-3c1a of release-watch", ["It is waiting, with $0.09 spent: no wake starts a step after this", "Its checkpoint is deleted. Steps 1 and 2 keep their run records",
                             "The next event its watch rules admit starts a new workflow", "Audited as workflow-cancel"], "a cancelled workflow cannot be brought back", "Cancel workflow wf-3c1a", undoable=False))
    return wcard("Cancel opens this", cancel + tiles11([
        (None, "Pause", "For one that waits. No time and no event wakes it, and a step in line is refused before it holds anything. Its checkpoint and its spend are kept.", ""),
        ("fix", "Its settings changed since it started", "Not resumed: release-watch&#39;s step, waits or rules are not the ones it began with. Cancel it, and the next event starts a new one.", "")], 2),
        id_="p-wwl-control", sub="Pause previews too")


def stopped_card():
    """The same workflow had its step asked for a person. While it is open it still waits for deploys, so nothing new starts
    (dispatcher-workflow-runtime.mjs, admitEvents)."""
    b = f'<span class="badge tone-attention">{ic("attention")}stopped for a person</span>'
    resume = confirm("paid", "Resume workflow wf-3c1a of release-watch", ["It wakes at once and runs step 3, at most $0.10, in a fresh container", "Its totals go on from $0.09 of $1.00 and 2 of 6 steps", "Audited as workflow-resume"],
                     "Pause it again, until its step starts", "Resume workflow wf-3c1a")
    return wcard("When one stops for a person", say(f"{b} wf-3c1a&#39;s step 2 asked for a person at 15:31. <b>Until you resume or cancel it, new releases start nothing.</b>", "", "decide") +
                 f'<div class="tk__acts">{btn("Resume wf-3c1a", "primary", "play")}{btn("Cancel wf-3c1a", "danger", "cancel")}</div>' + f'<h4 class="wf-h4">Resume opens this</h4>{resume}', sub="in place of Waiting, above", id_="p-wwl-stopped")


def phases_card():
    b = lambda tone, g, w: f'<span class="badge tone-{tone}">{ic(g)}{w}</span>'
    return wcard("What a workflow can be", wt([("State", False), ("What it means", False)], [
        [b("idle", "hourglass", "Waiting"), "For a time, an event, or the first of both. No container and no slot."], [b("running", "running", "Running a step"), "A fresh, read-only job, with a hold and credentials of its own."],
        [b("attention", "attention", "Stopped for a person"), "A step failed, asked for a person, or ended without proof of what it cost. Until you resume or cancel it, new events start nothing."],
        [b("attention", "pause", "Paused"), "No wake starts a step, and new events start nothing. Resume wakes it at once."], [b("refused", "refused", "Refused on wake"), "It was not let in again, before any spend: its step had changed, say. The workflow ends."],
        [b("ok", "done", "Finished"), "Its last step said so. Its checkpoint and its steps&#39; records stay."], [b("idle", "clock", "Expired"), "It passed its age limit. Its checkpoint is deleted; its steps keep their records."],
        [b("idle", "cancel", "Cancelled"), "No more wakes. Its checkpoint is deleted; its steps keep their records."]]), sub="8 states", id_="p-wwl-phases")


def watch_states():
    return wcard("These pages in their other states", tiles11([
        (None, "Before the first finding", "The sources and the rules are here, with what each takes. No finding yet: none was admitted since shop-5xx was added.", ""),
        (None, "No watch yet", "A watch turns an alert or a log line into a look, or an issue.", btn("Add a source", "", "plus")),
        ("fix", "The store could not be read", "Valkey did not answer, so no finding and no count is shown. This is not an empty list.", ""),
        ("fix", "The triggers file does not load", "Its watch rules, sources and dispatchers are not shown. This is not an empty list.", ""),
        (None, "What a source refused: not there yet", "It needs a count for each source in the watch store, written by the receiver when it refuses a delivery that is not signed or malformed. Today only its log has them.", ""),
        ("fix", "Its issue may not have closed", "Uncertain: GitHub did not answer while the worker closed it. Look at acme/shop. The next finding opens or updates the same issue.", ""),
        (None, "A dispatcher that is paused", "Paused by ops at 07:10. New events are written down as paused, and nothing is called until a person resumes it.", btn("Resume infra-dispatch", "", "play")),
        (None, "No dispatcher yet", "None is declared. It reads what your watch rules admit, so start with a rule.", btn("Add a learning automation", "", "plus")),
        (None, "A workflow that is gone", "It never started, or it ended more than 15 days ago. The last ones are in the list.", ""),
        (None, "It may start nothing", "Its list is empty, so its steps only read. Add an automation to the list to let it start one.", btn("Change the list", "", "edit")),
        (None, "Every start is stopped", "Stopped by ops at 07:10. Its steps go on and write down what they would start. Only a person turns it on again.", btn("Turn starts on again", "", "play")),
        ("fix", "A start that was not written down", "The store did not answer, so nothing was started. The next step may ask again.", ""),
        (None, "On a read-only console", "Every page, with no Change, Delete, Add, Pause, Resume, Cancel or board button.", "")]), id_="p-wwl-states")


def watchlearn_page11():
    inner = (head("Automations", "What watches, what it found, and what learns in shadow.", end=drawn()) +
             at("/automation/watch", "the sources, the rules, and one rule&#39;s findings") + sources_card() + rules_card() + findings_card() +
             at("/automation/watch/board", "a finding, the issue another one keeps, and the rule&#39;s board") + two_cols(finding_card() + board_card(), issue_card() + models_card()) +
             at("/automation/dispatchers", "every dispatcher, with none chosen") + disp_count() + disp_today() + disp_each() + disp_meet() +
             at("/automation/dispatchers?id=infra-dispatch", "one that decides in shadow") + journal_card() + two_cols(engine_card() + limits_card(), learn_card()) +
             at("/automation/dispatchers?id=release-watch", "one that follows something in steps, with a workflow chosen") + two_cols(workflows_card() + steps_card() + checkpoint_card(), how_card() + totals_card()) + two_cols(may_card() + started_card(), suggests_card() + letstart_card()) +
             at("/automation/watch, /automation/dispatchers", "what their buttons open, the pages as a viewer reads them, and their other states") + delete_card() + adopt_card() + resume_card() + two_cols(control_card(), stopped_card()) + phases_card() +
             viewer_card("p-wwl-viewer", "the sources, the rules and every count; each finding&#39;s checks, its chosen option and the probabilities; how many blocks, proposals and versions a board has; the journal&#39;s rule, answer, proof and cost; a workflow&#39;s steps, waits and totals",
                         "samples, what a query asked, what the decision model saw, the board&#39;s own values and words, an event&#39;s fields, response ids, what waits for a step, the JSON, and every button",
                         "You read what was found and what was decided. The words of a log, and of a job, are an operator&#39;s.") + watch_states())
    return wshell("Automations", ["Automations", "Watch and learning"], inner).replace(
        '<span class="live" role="status"><span class="dot"></span>Live</span>', '<span class="live live--off" role="status"><span class="dot"></span>Not live</span>', 1)


# ---------------------------------------------------------------- README
def built11(card):
    """rd11 for a card whose page is built: its README says so (`BUILT11`)."""
    return lambda *args: rd11(*args, card=card)


# Issue #1359: what a card says once its page is built, in place of P11.
BUILT11 = {
    "WorkEventCheck": "**Built (#1359)**, at `/automation/check`, with a whole triggers file checked there too.",
    "WorkAutomations": ("**Built (#1359)**, at `/automation`, which the Triggers list's old addresses open, `/automation/starters` and "
                        "`/automation/starters/<name>`, with a starter's upgrade, its roll back and its five states (#1324). Not yet in the console: "
                        "a workflow that stopped for a person above the Learning line, which its dispatcher's page says."),
    "WorkWatchLearn": ("**Built (#1359)**, at `/automation/watch`, `/automation/watch/board` and `/automation/dispatchers`, light and dark: the "
                       "watch, its findings, issue and board; every dispatcher, one in shadow and one in steps, with Pause, a paid Resume and "
                       "Cancel, and a workflow stopped for a person as a Needs you item; a row's Change and Add open WorkAutomationEdit's watch form, Add one "
                       "and How it runs's Change its learning form, and How it decides has a Change too. What a dispatcher may start, "
                       "what it started and what it proposes, here and on Home, came with #1268, as did waking a workflow by its own event alone."),
    "WorkFlowsMap": ("**Built (#1359)**, at `/automation/map`, which `/spend/flows` and `/insights/flows` open, keeping a selected rule, "
                     "the List view, full paths and the project it was narrowed to. Not yet on the map: the machine a folder is on (`shop, on mini2`), which the graph model does "
                     "not read, and a starter's own name over its skills, which is drawn by its folder's (`dev-light's own skills`)."),
}


def rd11(lead, where, how, panels, server, who, why, added, card=None):
    """A card's README: where each part is and what changed are sections of their own, so a page's builder finds both."""
    rows = "\n".join(f"| {a} | {', '.join(f'`{p}`' for p in ps)} |" for a, ps in where)
    return f"""{lead}

{BUILT11.get(card, P11)}

**Where each part is.** The page comes first, as a person opens it. Below it, each behind a dashed label with its address, are its other addresses, what its buttons open, and its other states.

| Address | Its panels |
|---|---|
{rows}

**How a person uses it.**
{how}

**Panels.** {", ".join(f"`{p}`" for p in panels)}.

**The server provides.** {server}

**Who sees what.** {who}

**Why it works this way.** {why}

{added}

**Fixture note.** The thirteen rules, their numbers, skills, forges and folders are the fixture's triggers (`design/tools/fixture.py`), the same on the four Automations cards and on the sample deployment. Runs, money, findings, starters' changes and every id are sample data. Runs and money of 30 days and of this week are one table in `gen_work11.py` (`RULES`), so no two panels can disagree.
"""


WHERE11 = {  # the address, with what it stands for, and its panels in the order it draws them
    "WorkAutomations": [
        ("`/automation`", ["p-wau-kinds", "p-wau-count", "p-wau-list", "p-wau-ask", "p-wau-never", "p-wau-week", "p-wau-templates"]),
        ("`/automation`, its rows opened, the switch, as a viewer, and its other states", ["p-wau-rows", "p-wau-folded", "p-wau-switch", "p-wau-viewer", "p-wau-states"]),
        ("`/automation/starters`", ["p-wau-applied", "p-wau-gallery", "p-wau-outside", "p-wau-proposal"]),
        ("`/automation/starters/<name>`, not applied", ["p-wau-readme", "p-wau-parts", "p-wau-apply", "p-wau-files", "p-wau-apply-preview"]),
        ("`/automation/starters/<name>`, applied: its README, parts and files too", ["p-wau-upgrade", "p-wau-back", "p-wau-upgrade-more"])],
    "WorkEventCheck": [
        ("`/automation/check`", ["p-wec-form", "p-wec-result", "p-wec-meet", "p-wec-others", "p-wec-never", "p-wec-file"]),
        ("`/automation/check`, every row, the whole-file answers, as a viewer, and its other answers", ["p-wec-meet-all", "p-wec-file-results", "p-wec-checks", "p-wec-viewer", "p-wec-states"])],
    "WorkFlowsMap": [
        ("`/automation/map`, which `/spend/flows` opens", ["p-wfm-map", "p-wfm-key", "p-wfm-selected", "p-wfm-find", "p-wfm-not"]),
        ("the same, with `view=list`", ["p-wfm-list"]), ("the same, as a viewer and in other states", ["p-wfm-viewer", "p-wfm-states"])],
    "WorkWatchLearn": [
        ("`/automation/watch`", ["p-wwl-sources", "p-wwl-rules", "p-wwl-findings"]),
        ("`/automation/watch/board?rule=`, and with `finding=`", ["p-wwl-finding", "p-wwl-board", "p-wwl-issue", "p-wwl-models"]),
        ("`/automation/dispatchers`", ["p-wwl-count", "p-wwl-today", "p-wwl-each", "p-wwl-meet"]),
        ("`/automation/dispatchers?id=`, one in shadow", ["p-wwl-journal", "p-wwl-engine", "p-wwl-limits", "p-wwl-learn"]),
        ("`/automation/dispatchers?id=`, one in steps, and with `wf=`", ["p-wwl-workflows", "p-wwl-steps", "p-wwl-checkpoint", "p-wwl-how", "p-wwl-totals", "p-wwl-may", "p-wwl-started", "p-wwl-suggests"]),
        ("all five: what their buttons open, what waits, as a viewer, and their other states", ["p-wwl-delete", "p-wwl-adopt", "p-wwl-resume", "p-wwl-control", "p-wwl-stopped", "p-wwl-letstart", "p-wwl-phases", "p-wwl-viewer", "p-wwl-states"])],
}


def panels_of(name):
    return list(dict.fromkeys(p for _, ps in WHERE11[name] for p in ps))


README11 = {
    "WorkAutomations": built11("WorkAutomations")(
        "Automations: everything that makes pi start on its own, each as one sentence, grouped by what starts it, with the week's schedules, what can never take effect and the starters. Below the page: the starters' own pages.",
        WHERE11["WorkAutomations"],
        """- **The first screen** answers four things: what starts by itself, whether it is on, whether one needs you, and how to add one (New automation, a sentence, or a template).
- **By kind** counts the list and narrows it. Needs you is its first choice. A project narrows it too. Under it, one line says how many can start work, how many cannot now, what starts next, and what this week's starts paid.
- **Your automations** is one list of every kind: on the forge, a group per forge; on a schedule; always on; watching; learning. In each group the rows that need a person come first. Always on shows those and folds the rest behind their count. Learning is one line: in shadow it starts nothing by itself. A workflow that stopped for a person stands above that line, with its mark.
- **A row** has the status slot, with the most urgent thing that waits (asks you, yours to decide, needs a fix) and empty when nothing does; its name, its project, and "1 needs you"; its sentence; its last start; and its state. At most two chips a row.
- **The arrow at a row's end** opens the rest, and no row is open when the page opens. Its rule number; this week; what it runs, with which model and where; who may start it, and that a GitHub, GitLab or Forgejo rule listens in every repository pi-dispatch is connected to; its last run; its next start, and whether that is on time; its runs in 30 days; the starter it came from; what it adds (costs more, reaches, writes, asks, narrows, spent), each a word; a line where the forge would surprise a person; and Open, Edit, or Arm again.
- **A rule's number** is its row in the triggers file, the same here, on its page, in previews and in the audit log.
- **The state**: On and Off are the switch. Shadow, Waiting, Paused, Running, Crash loop and Spent are words with a glyph. A spent one-shot is struck through, keeps its row, and has Arm again.
- **The switch** writes the rule's field `off`. Off applies at once, with the done banner and its Undo: it stops new starts only, and what it started goes on. On opens a preview under its row. Always-on and learning automations have no switch: they are paused and resumed on their own page.
- **The next 7 days**: a lane a schedule and a lane a pause window, each with its name above it, with runs it had filled, starts to come outlined, starts that will be refused crossed, and the now line. A start inside a quiet window stands where the window ends. It is the same strip on a phone.
- **Never takes effect** stands only where the files prove it. This deployment has one: a job cap above a dollar window that applies to it, on a rule whose every model is billed per run. A model that a plan covers reserves no dollars, so a rule that may draw one starts. The other two sentences are with the states: a rule an earlier one always takes, and pause windows that together cover the whole week. One window only makes work wait.
- **Or say it** hands the sentence to the Assistant, which drafts and previews it. With no Assistant it says so, and leads to the form.
- **Start from a template** shows three, and All 9 leads to `/automation/starters`. One that is applied and has a newer copy is named there with Upgrade.
- **Applied here** (`/automation/starters`): each applied starter with its state, when and from where, Upgrade, Roll back after an upgrade, and Undo. The states are Differs on a named machine, A newer copy, Edited here, Up to date and Not known; their table is closed when the page opens. When several are true the row says the first in that order and names the next under it: another machine's files can make a job run something else, a newer copy has an act, and an edit only says what an upgrade keeps.
- **The nine**: each with its own summary, its day cap, a typical day, where it works and its roles, read from its `starter.json`.
- **From a folder or GitHub**: the name, the source at one full commit, the digest of what was read (`filesDigest`), every file in full, and the refusals. A new commit of one you applied is typed here.
- **In the Assistant**: the card it proposes a built-in starter with. It opens the starter's own preview.
- **A starter's own page**: its README, its parts, the form (forge and repository, folder, or both; parts to leave out or add; a lower day cap), its files, and one preview of every write. A folder that is in a project already gets no new project and no day cap: the starter shares that project's, and the preview says which. The console writes every file of a starter whatever part is left out.
- **Its upgrade** (#1324), file by file and part by part: a changed file as a diff; a file you edited kept unless Replace my edit is ticked; a part you changed kept, with the new version beside it; a part the new version needs added, an optional one offered, one it drops removed with its skill; and each thing it may do more of on a line of its own. **Roll back** goes one step, through the same preview. **What other upgrades say** has the sentences Light dev help has no case for: a page it keeps, changed or yours, a higher day cap, a new role, and the two ways a write is refused.
- **Check a whole triggers file** moved to Check an event (`p-wec-file`).
- **Behind the "?"** of The next 7 days: "A pause window makes work wait until it ends. It never refuses it. A window on a repository holds forge tasks, one on a folder holds schedules, and one on everything holds both.\"""",
        panels_of("WorkAutomations"),
        "Every row of the triggers file with its chips, its last run, its runs in 30 days and its spend since Monday (`triggerListOf`, `automationsOf`); each schedule's next start, machine and stalls; the pause windows; always-on automations, dispatchers, roadmap drive, councils and merge grants with their state; how many requests wait on each (#1462); the starters and the ledgers of what is applied, with each machine's digest from its doctor (#1324).",
        "An operator switches, edits, arms, applies, upgrades, rolls back and undoes. A viewer reads every row, the week, the counts, the starters and what is applied, and runs the event check; the purpose of an always-on automation, its page's words and the place of the triggers file are held back.",
        """Rules, always-on automations, watches and dispatchers are kinds of one thing to a person: a reason pi starts. Their own pages keep their exact words.

- **What is folded.** A person looks for what waits on them, then for one automation by its name or its sentence. Its rule number, its model, its chips and its last run answer a second question, so they wait behind one arrow. A green check on every healthy row would say nothing, so the slot stays empty there.
- **How much is on it.** #1352 exists because the console overwhelms, so the page holds about as many words as the first drawing of it did. What a builder must know is here and in the parts under the dashed labels, not on the page.
- **The project beside a name** is where its runs were. A GitHub, GitLab or Forgejo rule on a label cannot name a repository; only Azure DevOps and a schedule can. So a sentence does not claim one, and two label rules have two labels.
- **Off needs no Confirm** because it only stops new starts; On can spend, so it previews.""",
        """**Added for #1359.** From the carry-over list: Every kind in one list, Rule rows, Schedule strip, Starter gallery, Automations as a viewer (this card's share), and Apply a starter, which moved here from WorkAutomationEdit. The Watching group the issue asks for, and the switch with its two moments.

**Added for #1324.** Upgrade preview, Roll back one step, Applied-starter states and Outside starters.

**Added for #1325.** The status slot at the start of each row, at most two chips a row, and Never takes effect.

**Added for #1462.** A count of what waits on each automation, as the owner asked on 14 Dec. Fix billing issues and ops-desk count too, since Needs you holds an item of each.

**Words that changed.** "When an issue in web gets the label" became "When an issue is labelled": no rule can say the first. Fix billing issues has a label of its own, `pi:fix-billing`. "See the change" is gone, since Upgrade opens it and writes nothing before its Confirm. The six templates of before are the nine starters that ship. Docs nightly runs one OpenRouter model: with a pool of plans it could start, and then no file proves it never does. "Trigger" is "rule" everywhere, with the same number.""" ),
    "WorkEventCheck": built11("WorkEventCheck")(
        "Automations > Check an event: describe an event, see which automation would start a task and why the others would not, what that task would meet now, and the rules that never take effect. A whole triggers file is checked here too.",
        WHERE11["WorkEventCheck"],
        """- **An event**: the forge, the repository, what happens, who does it (taken as you say it), the labels and the number. A field another event needs shows when it applies, and the closed fold names each. Nothing is sent, queued, reserved or spent, and the text is never in an address or a log.
- **Which automation would start**, on the first screen with the form: its rule number, its name, its skill, and in one line whether it would get far. **The others** each say why not.
- **What it would meet now** (#1325): seven groups in the order the worker asks, each closed with what it comes to in a word, and the one that stops the task open. **Every row** of them is drawn under the page (`p-wec-meet-all`).
- **The order**: when it may run (the queue, quiet hours, waits), slots (locks, the repository, the project), models, room on a machine, who must agree (gates, questions), where (the venue, the job image, the proxy, branch protection), and money: the day's tokens, the job counts from the narrowest to everyone's, the dollar windows of the day, the week, the month and one model, then one run with its turns. Room on a machine comes before the gates, since the worker holds a slot there before it looks for a person's yes.
- **A row that could not be read** says not known and why. It is never drawn as passed. **Branch protection** is asked of the forge when a run starts: the console asks no forge, so the row says that, with no page to change it.
- **Never takes effect**: this deployment's one; the other two sentences are with the other answers.
- **Check a whole triggers file** moved here from the list, folded at the foot of the page and with no answer until a person asks. It is judged by the rules each service loads it by, and writes nothing.
- **A real delivery must also pass**: its signature, who did it, its repository, and that it is not the same one twice.
- **Other answers**: no rule, a comment that borrows another rule's skill, a message to the task at work, an answer to a question, an earlier rule, a local command, a quiet window, a paused queue, a row that could not be read, and the two ways it cannot be checked.
- **Behind the "?"** of What it would meet now: "Each row is one thing the worker asks before it starts this task, in its own order. What comes after the marked one is asked again once that is fixed.\"""",
        panels_of("WorkEventCheck"),
        "The receiver's own filters over the triggers file, with no delivery (`checkTriggerEvent`); the whole-file check (`checkTriggersText`); and the limits, windows, roles and machines as the files and the fleet say them now. Nothing is reserved: the worker's own check at pickup stays the authority. Whether the default branch is protected is asked of the forge when a run starts: the console asks no forge.",
        "A viewer has the whole page: it reads and changes nothing. The links to change a limit open pages a viewer reads without their buttons.",
        "It answers two questions a person asked in two places: which automation is it, and would it run. The sample event is billing#260's, so the marked row is the problem the rest of the console tells: build3's proxy is down.",
        """**Added for #1359.** From the carry-over list, Automations as a viewer (this card's share), Check a whole triggers file, and every field, event and answer today's form has (`triggerCheckForm`, `renderTriggerCheckResult`).

**Added for #1325.** What it would meet, in the worker's order.

**Words that changed.** "its pause window covers every hour it could start" said never of a window, which only delays. "acme/api only" said of a GitHub label rule what it cannot say: Triage new api issues does not match because its label is another. Limits came first and quiet hours third; the worker asks when first and money last. "Answer with @pi" is "Answer @pi in comments", its name on the list. When the page was built (#1359): Branch protection read "not known: GitHub did not answer", which the console cannot say, since it asks no forge; it reads what the worker does, when a run starts. "From git, or edited by hand" is "From git or an editor", and "put the file in place yourself" went: a page sends no one to the host.""" ),
    "WorkFlowsMap": built11("WorkFlowsMap")(
        "Automations > Map: which automation starts which skill, what each skill calls or chains to, and what nothing reaches, as a map and as a list.",
        WHERE11["WorkFlowsMap"],
        """- **The groups**: one box for each forge and for each folder on another machine, whose skills this machine cannot read; one box a folder here, read at its newest commit; and one box for an applied starter's own skills, which only a rule can start. The shared skills and each staged package get a box like it.
- **The chips**: an automation is a pill with its rule number, its runs and what it paid; a spent one-shot, or one that is off, is dashed and faint. A skill is a box whose outline is its state: read, not read here, not found here, missing, or reached by nothing. Missing needs every place it could be to have been read; while the shared skills could not be, it is not found here. Its state stands in words under its name too. A skill that holds skills of its own has a second outline behind it: no rule can start those.
- **The lines**: what an automation starts; a step's declared `uses` (#1355), also where what it names is not found here; a chain the run records hold, thicker, with how often and when last; a possible call, dashed, read from the text of a skill that declares no steps; and under each schedule, that it starts itself again.
- **The marks**: a dot is a warning (a skill that could not be read, a starter's skill that says `ai-trigger: allow`, which does nothing there, a pull request rule that can loop), a ring says other runs may chain to it, and the word once marks a one-shot. Each says itself in its title, in the key, in What the map finds and in the list.
- **Selecting a chip** fills it, and outlines its skill and its lines in blue. **The side card** has its schedule, skill, folder, runs, last outcome, next start, what it paid, whether it may be chained to, what it chains to, what it may call and the loops in its text.
- **One window**: runs and money are both the last 30 days, the window of the run records the lines are read from.
- **Map or List**, zoom, drag, and the keyboard: Tab, Enter, Escape. The list is the same in words and needs no script.
- **What the map finds**, and **Not on the map**: runs with no rule, chains refused, and what runs no skill of a repository.
- **Show full paths** is an operator's, and holds while the address says so.""",
        panels_of("WorkFlowsMap"),
        "The graph model (`buildGraphModel`): groups, chips and their state, lines by kind with their counts, warnings, and what it left out (16 folders, 64 skills a folder); each rule's runs and spend, and its next start. Runs and money are both counted over the 30 days of run records the lines are read from.",
        "The same for both roles. Whole folder paths are for operators; a viewer reads a folder's last name.",
        """The map says what it knows and how: a line from the file, a line from a step, a line from history and a guess never look the same. It is an SVG whose positions are attributes, keeps its size on a phone and scrolls inside its card.

It lives under Automations since it answers what starts what. Spend keeps the money.""",
        """**Added for #1359.** From the carry-over list, Flows map detail: chained and possible lines with their counts, each schedule's own loop, the warnings and the ring, the side card, the spent and the armed one-shot, not read, not in the newest commit and not found here, a missing skill, skills inside a skill, a starter's own skills, Map and List, zoom, drag and keyboard, the key, Not on the map, the two banners, and full paths.

**Added for #1355.** Possible calls, and a step's declared ones.

**Words that changed.** A forge's skills, and the folder shop on mini2, read "not read here": the map reads folders on this machine, and a project's Skills page reads its repositories. So frontend-fix's five steps are on web's Skills, and the declared calls drawn here are a folder's. The skill that is not in its folder's newest commit is docs-fix of Docs nightly, a schedule on mini1, where it was a label's.""" ),
    "WorkWatchLearn": built11("WorkWatchLearn")(
        "Watch and learning: the sources and rules of a watch, its findings, the issue each keeps and the rule's board; and the dispatchers, one that decides in shadow and one that follows something in steps.",
        WHERE11["WorkWatchLearn"],
        """- **Sources**: how each is signed or read, its last delivery, how many a day it takes at most, and what was held back. Whether its secret is set is not known here: doctor says it on the machine that receives. A source can also be read from a file, from journald on Linux, or from Loki.
- **Watch rules**: what each starts, its findings today against its cap, the cooldowns running, and what it held back since it was added. **Change** and **Add** open their forms (WorkAutomationEdit). **Delete** previews in red, keeps the findings, and is refused while a rule reads the source or a dispatcher reads the rule.
- **Findings**: each with its decision, its result and its cooldown. Open one for its story, how sure the decision was, and its evidence: samples with secrets taken out, what the model saw, what the job asked, and a download.
- **The issue a finding keeps**: one a finding that files one, with its number as a link, its latest count and severity, closed after a quiet time and opened again when it comes back. A finding that is looked into, or ignored, has none. The rule deploys has the release in its fingerprint, so it keeps one issue a release.
- **Its board**: the six kinds of block it can hold are all drawn, each with its trace; a line holds one series. Only an operator adopts what a job proposed, freezes or unfreezes, goes back to an older version or clears it, after a preview that holds the version it was drawn from. Adopting replaces every block of the board with the proposal's, and keeps the older version. It stores data, never a query, and runs nothing.
- **Decision models**: decisions, what they chose, known spend and how many recorded no cost, over the findings kept here: at most 1,000, so past that the least it can be.
- **The dispatchers**: in numbers, a lane each for today, one card each with Pause and a Resume that previews what it may spend, and what both read and both acted on.
- **One in shadow**: its journal, each event with what was asked, the answer, what it would have done, and its proof; its day; its model and where each answer acts; what it reads and may start.
- **One in steps**: its workflows; one workflow's steps and waits; how it runs (the model, dollars, turns and minutes of a step, the range it may wait, which events wake it, its bounds); its totals against those bounds; its checkpoint, never its words; and Pause, Resume and Cancel. It has limits a workflow and none a day, and each step names one model. Resume is offered for one that is paused and for one stopped for a person. While one of these is open it still listens to its events, so a new one starts nothing: the panel says so beside Resume.
- **What it may start** (#1268): the automations a person listed for its steps. One that only reads starts at once, inside the workflow's own dollars. One that changes code is in shadow until 9 of its last 10 were right and a person lets it start, and its only target is the issue its watch rule keeps for the event. Stop every start is one press.
- **What it started**: each start and each one in shadow, with its workflow, step, target and result; Right and Wrong are a person's word on a shadow one.
- **pi suggests**: an automation a step proposed. Look at it opens New automation filled in; nothing is made until a person saves it.
- **Reload** draws the page again: these pages are not live.
- **Behind each "?"**: a watch rule "decides what is a finding: its match, its count, its window, its cooldown and its cap"; the proof "is the id the provider gave the call: with one, the call was answered; without one nothing proves it was not made or billed"; a workflow "is one thing followed in steps: each step is a fresh job of at most 30 minutes, and ends by saying when it wants to look again".""",
        panels_of("WorkWatchLearn"),
        """The watch store (sources, rules, findings, traces, the board and its versions, #735, #743), the triggers file's watch forms, the dispatchers' declarations, counts, journal, pause and workflows (#1097, #789).

Not there today. The number of the issue a finding keeps is in the store (`watch:issue:*`, its `issueId`), but `makeWatchStore` gives it to no page: the page's pull request reads it, and links it. Nothing keeps that issue's history, so none is drawn. No count exists of what a source refused: the tile says what must be built. What a step proposes and starts, its word from a person, and waking a workflow only by its own event (`wake.sameFields`) came with #1268. Events on a forge, releases and CloudWatch as inputs wait for OQ-055, so a dispatcher reads watch rules only. Needs you does not list a workflow that stopped for a person today: the list and Needs you both should.""",
        "A viewer reads the sources, the rules, every count, each finding's checks, its option and the probabilities, a board's number of blocks, proposals and versions, the journal's rule, answer, proof and cost, and a workflow's steps, waits and totals. Samples, queries, what the decision model saw, the board's values, an event's fields, response ids, what waits for a step, the download and every button are an operator's. Only a person changes a rule, a source, a board or a dispatcher.",
        """A watch decides what is an event, and a dispatcher what such an event calls for, so they share this card and the two lists link to each other.

- **Data, never instructions.** A log line and a job's words are untrusted: shown as they came, to operators only, and no finding chooses a skill, a model, a folder or a permission.
- **Proof.** "answered" stands on the provider's id; "uncertain" says there is none, and its hold stays spent.
- **A tile instead of an empty panel**, as Home does, where no code provides the data yet.""",
        """**Added for #1359.** From the carry-over list: Watch sources and rules, Finding and board, Dispatchers overview, Dispatcher journal and engine, Workflow mode, A finding's issue, Learning and watch as forms (the links to the forms, which WorkAutomationEdit draws), and Automations as a viewer (this card's share).

**Added for #1462.** Its proposals drawn as pi suggests, in place of a list of their own, as the owner asked on 14 Dec. #1268 lets them exist.

**Words that changed.** A finding is a fingerprint and a count, so "5xx rate 4.2%" became "checkout, TimeoutError, 37 events", and a decision is one of investigate, file an issue and ignore. Five dispatchers of #776's first drawing are two: the kinds that are built. "Events read 1,240" counted inputs no dispatcher reads; the number is what its watch rules admit. wf-3c1a is release-watch's workflow, not a finding's result.""" ),
}

CSS11 = """
.at11 { display: flex; gap: 6px 12px; align-items: baseline; flex-wrap: wrap; margin-top: 14px; padding-top: 14px; border-top: 1.5px dashed var(--line-strong); color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.at11 code { color: var(--ink); font: 650 13px/18px var(--font-mono); overflow-wrap: anywhere; }
"""

CARDS11 = [
    ("WorkAutomations", 5000, 1440, "Automations as sentences, grouped by what starts them; the week, and the starters", "Automations", automations_page11),
    ("WorkEventCheck", 2000, 1440, "Check an event: which automation would start, and what its task would meet", "Check an event", eventcheck_page11),
    ("WorkWatchLearn", 5000, 1440, "A watch, its findings, their issue and board; dispatchers in shadow and in steps", "Watch and learning", watchlearn_page11),
    ("WorkFlowsMap", 2000, 1440, "Which automation starts which skill, what calls what, and what nothing reaches", "Map", flowsmap_page11),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS11:
        body = page()
        drawn_ids = re.findall(r'id="(p-[a-z0-9-]+)" data-panel', body)
        assert sorted(drawn_ids) == sorted(panels_of(name)), f"{name}: its README and its preview differ on {set(drawn_ids) ^ set(panels_of(name))}"
        write(name, card_marker(GROUP, h, w, subtitle), title, body, PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS11)
        readme(name, README11[name])
    print("the Automations pages, written")
