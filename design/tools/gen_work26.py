"""Work first (#1352): a project's Settings, calm (#1675), 27 Dec: the page as it opens, and the council on a page of its own.

Settings answers one question: what may pi do here, and what may it spend? What a person changes most stands on it, the rest is a line
with its value that opens. What was a report and no setting (what runs load, the runs of 24 hours) stands on the project's Runs."""
from gen_work25 import *
from gen_work5 import size_chart
from gen_work12 import swrow
from gen_work_spend import wt as plain_wt

SECTIONS = ["Council", "Answers", "Health targets", "Money and size", "Kinds of work", "Secrets and network", "Repositories"]
KEPT = [("What does the export limit count?", "Per API key", "answered 14:39 on api#131"), ("What happens at the limit?", "Refuse, and say when", "answered 14:39 on api#131"),
        ("Do our pages say account or client?", "Account, everywhere", "answered 30 Sep on api-docs#88")]


def says(rows, cls=""):
    """Lines that say what they are about: a mark or an icon, the name, a sentence under it, its value at the right."""
    return f'<ul class="cl cl--say{cls}">' + "".join(f'<li><a href="#">{m}<span>{t}<small>{s}</small></span>{f"<small>{v}</small>" if v else ""}</a></li>' for m, t, s, v in rows) + "</ul>"


def section_nav(cur):
    """The sections, beside the one that is open. On a phone it is one link back."""
    return ('<nav class="sn" aria-label="Settings of api"><a class="sn__b" href="#">' + ic("chev-l", "ic ic--sm") + "Settings</a>" +
            "".join(f'<a class="sn__s" href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in SECTIONS) + "</nav>")


# ---------------------------------------------------------------- Settings of a project
def settings_calm():
    look = wcard("Needs a look", lines_act([
        (sm("config"), "Jobs hold twice the memory they need<small>They get 8 GiB and 4 CPUs. Nearly every run of the last 30 days stayed under 2.1 GiB.</small>", btn("Preview 4 GiB")),
        (mark("fix"), "Coverage could not be measured<small>Its script has taken too long since 14:00. The last number was 88, and the target is at least 85.</small>", btn("Open the target")),
        (mark("fix"), "Runs differ by machine<small>build3 adds git-guard to each run, and mini2 does not.</small>", btn("Open build3"))]), id_="p-wpsc-look")
    may = wcard("What pi may do here", '<ul class="setl">' + swrow("Follow-ups", "pi fixes its own failed checks and conflicts") + swrow("Draft a fix", "pi drafts a sentence for an automation, and you add it") +
                swrow("Custom views", "a page that pi drew may show as a view here") + swrow("Merging back to shadow", "the Assistant may do it. Turning merging on stays yours") +
                swrow("The model relay", "a job holds a token of its own, never the model key") + "</ul>", id_="p-wpsc-may")
    paid, cap, pct = paid_week("api", 40)
    spend = wcard("What it may spend", meterrow("Paid this week", "its share of $120.00", pct, paid, cap) + lines([(sm("spend"), "A day, at most", "$6.00", ""), (sm("runs"), "Jobs at once", "3", ""), (sm("queue"), "Jobs a day", "no limit", ""), (sm("box"), "One job gets", "8 GiB and 4 CPUs", "")]),
                  id_="p-wpsc-spend", end='<a class="link" href="#">Change</a>')
    answers = wcard("What pi does not ask again", says([(sm("done"), q, a, "") for q, a, _ in KEPT]), id_="p-wpsc-kept", end='<a class="link" href="#">All 3</a>')
    rest = wcard("The other settings", says([(sm("layers"), "Council", "looks at a request before you do", "in shadow"), (sm("beat"), "Health targets", "what has to stay true of api", "1 off, 1 not known"), (sm("tag"), "Kinds of work", "what counts as product or upkeep", "3 rules"),
                                             (sm("key"), "Secrets and network", "what a job gets and may reach", "2 keys, 2 hosts"), (sm("clock"), "Quiet hours", "when its automations wait", "weekend nights"), (sm("folder"), "Repositories", "members, name and Delete", "2")]), id_="p-wpsc-rest")
    # what each section shows once it is open
    cell = lambda a, b: f'<span class="wt__t">{a}<small>{b}</small></span>'
    kept = wcard("What pi does not ask again, opened", '<ul class="cl cl--act cl--say">' + "".join(f'<li><a href="#">{sm("done")}<span>{q}<small><b>{a}</b>, {w}</small></span></a>{btn("Let pi ask again")}</li>' for q, a, w in KEPT) + "</ul>", id_="p-wpsc-kept-open")
    health = wcard("Health targets, opened", plain_wt([("Target", False), ("Limit", False), ("Now", False)], [
        [cell("Main is red", "acme/api"), "at most 4 hours", cell("6 hours", 'off since 09:30, filed as <a class="link" href="#">api#171</a>')], [cell("Open with the label security", "acme/api"), "none", cell("0", "met")],
        [cell("Oldest open bug", "acme/api"), "at most 14 days", cell("9 days", "met")], [cell("Coverage", "a script on mini1"), "at least 85", cell("Not known", "88 before 14:00")]], "wt--wrap") + acts(btn("Change targets")) +
        note("Measured every 30 minutes, without a model. A target that is off keeps one issue open until it is met."), id_="p-wpsc-health")
    money = wcard("What it may spend, opened", props([("A day, at most", "$6.00"), ("Jobs at once", "3"), ("Jobs a day", "no limit"), ("Its share", "$40.00 of $120.00 a week, weight 3 of 7"), ("Never less than", "$10.00 a week"), ("One job gets", "8 GiB and 4 CPUs")]) + size_chart() +
                  acts(btn("Preview 4 GiB and 2 CPUs"), btn("Change the limits", "ghost"), btn("Budget split", "ghost", "chev-r")) + note("An automation may set a size of its own. Review has 6 GiB, and its runs suggest 4."), id_="p-wpsc-money")
    kinds = wcard("Kinds of work, opened", lines([(sm("tag"), "The label customer", "Product", ""), (sm("tag"), "The label dependencies", "Upkeep", ""), (sm("bolt"), "The automation Repair main", "The pipeline itself", "")]) + acts(btn("Add a rule", "", "plus")) +
                  note("The first rule that fits wins. A task that no rule fits is not sorted, and is never counted as product."), id_="p-wpsc-kinds")
    secret = wcard("Secrets and network, opened", props([("A job gets", f'<span>{code("API_TEST_KEY")} and {code("DB_URL")}, from api-test</span>'), ("Not for", "Triage new api issues, and reviews of a fork"), ("It may reach", f'<span>{code("api.stripe.com")} and {code("sentry.io")}, beside everyone&#39;s list</span>'), ("Refused in 7 days", "4 requests to 2 hosts")]) +
                   acts(btn("Change or unbind"), btn("Change the network", "ghost", "chev-r")) + note("Names only. A value is never shown."), id_="p-wpsc-secret")
    repos = wcard("Repositories, opened", lines([(sm("git"), "acme/api", "18 runs this week", ""), (sm("git"), "acme/api-docs", "6 runs this week", "")]) + acts(btn("Edit members and name", "", "edit")) +
                  say("<b>api can&#39;t be deleted yet.</b> Its limits, its secrets and its share of the budget still name it. Take those away first.", "attention", "fix") + acts(btn("Delete api", "danger")), id_="p-wpsc-repos")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs a look", "The first panel is gone.", ""),
        state_tile("ready", "Turned off", "It applies at once. A switch that lets pi do more opens a preview first.", btn("Undo", "", "rerun")),
        state_tile(None, "Runs, and what they load", "These are no settings. They stand on the project&#39;s tab Runs.", ""),
        state_tile(None, "Its goal and its roadmap", "How the roadmap is kept is set on the Roadmap.", ""),
        state_tile("fix", "A setting could not be read", "Its line says so, and its button is off. It never shows a default in its place.", ""),
        state_tile(None, "As a viewer", "The switches and counts, with no names of keys, hosts or answers. Nothing can be pressed.", "")), id_="p-wpsc-states")
    return calm("Projects", "Settings", f'{ptag("api")} acme/api and acme/api-docs', look + cols2_(may, spend) + cols2_(answers, rest), crumbs=("Projects", "api"), tabs=views(PROJECT_TABS, "Settings", "Project views"),
                below=cols2_(kept + health + kinds, money + secret + repos) + states)


# ---------------------------------------------------------------- the council of a project
def ten(s):
    """The newest 10 requests it would have settled: o as you chose, x not, . still to come."""
    word = {"o": "as you chose", "x": "not as you chose", ".": "to come"}
    glyph = {"o": ic("done", "ic ic--sm"), "x": ic("failed", "ic ic--sm"), ".": ""}
    return f'<p class="ten" role="img" aria-label="{s.count("o")} of {len(s) - s.count(".")} as you chose, {s.count(".")} to come">' + "".join(f'<i class="ten--{ {"o": "o", "x": "x", ".": "n"}[c] }" title="{word[c]}">{glyph[c]}</i>' for c in s) + "</p>"


def council_calm():
    step = lambda n, w, st="": f'<li><label class="ld{(" ld--" + st) if st else ""}"><b>{sm("slot-held") if st == "off" else ""}{n}</b><small>{w}</small></label></li>'
    ladder = wcard("How far it may go", '<ol class="lad">' + step("Off", "Every request comes to you.") + step("Advise", "Its vote marks one choice.") + step("Shadow", "It notes its choice, and you decide.", "on") +
                   step("Decide", "It settles what it may, without asking you.", "off") + "</ol>", id_="p-wpcc-mode", help_="Council")
    record = wcard("It chose as you did 8 of 9 times", ten("ooooxoooo.") + '<p class="ask1__t">It may decide at 9 of 10.</p>' +
                   says([(mark("fix"), "Drop the v1 client?", "It would have kept it.", "api#122"), (sm("comment"), "7 more came to you", "Outside what it may decide, or split.", "")]), id_="p-wpcc-record")
    who = wcard("Its members", says([(sm("shield"), "Risk", "what can&#39;t be undone", "claude-opus-5-5"), (sm("info"), "Maintainer", "what earlier answers already say", "gpt-5.2"), (sm("spend"), "Cost", "what each choice spends", "claude-haiku-5-5")]) +
                acts(btn("Add a member", "", "plus")), id_="p-wpcc-who")
    may = wcard("What it may decide", '<ul class="setl setl--2">' + swrow("Conventions", "commands, names and layout") + swrow("How-to", "what the docs show") + swrow("Already decided", "what an earlier answer settles") + swrow("Scope", "how much one run does") +
                swrow("A raise within the cap", "within the automation&#39;s limit") + swrow("Roadmap", "a move into or out of Now", False) + swrow("Product", "what customers get or pay for", False) +
                '<li class="setr"><span><b>Security, and money over a cap</b></span><span class="muted">always yours</span></li></ul>', id_="p-wpcc-may")
    notes = wcard("How you decide", '<div class="field"><textarea class="textarea" aria-label="Your notes for the members" rows="4">Keep API behaviour stable and documented. Ask me about anything customers pay for. A raise under $5 is fine when tests are the reason.</textarea></div>' +
                  acts(btn("Ask pi to draft them", "", "comment")), id_="p-wpcc-notes")
    caps = wcard("Its limits", lines([(sm("spend"), "One council", "$0.30", ""), (sm("spend"), "A day", "$3.00", ""), (sm("clock"), "Time", "5 minutes, 2 rounds", ""), (sm("done"), "To agree", "all 3 the same", "")]), id_="p-wpcc-caps", sub="$0.87 in 30 days", end='<a class="link" href="#">Change</a>')
    one = wcard("A member, opened", '<div class="ae-form">' + field("Role", "maintainer") + field("Model", "openai/gpt-5.2", "No two members share a model: one model asked twice agrees with itself.") + field("Looks for", "what the repository and earlier answers already decide") + "</div>" + acts(btn("Preview the change", "primary", "eye"), btn("Take it out", "ghost")), id_="p-wpcc-one")
    never = wcard("Behind the ?", says([(sm("shield"), "What no council decides", "secrets, permissions and network reach, money over a cap, merging, how a task ends, and a request with no named choices", ""), (sm("folder"), "What it reads", "the instructions and the README of api, 14 standing answers, 23 earlier decisions of yours, and your notes", ""),
                                        (sm("config"), "Which kind a request is", "a small model sorts it first. Without that model every request comes to you", "jev-1.13"), (sm("bolt"), "Who uses it", "every automation of api. Docs nightly turns it off", "")]), id_="p-wpcc-never")
    states = wcard("In every state", tile_row(
        state_tile("decide", "It may decide", "9 of its newest 10 were what you chose. The preview says how many it may settle a day, what that can cost, and how you stop one.", btn("Let the council decide", "", "done")),
        state_tile("ready", "It decides", "Since 9 Dec, by ops. It settled 4 requests today, and sent you 3 this week. One press takes it back, without a preview.", btn("Back to shadow", "", "rerun")),
        state_tile("fix", "Back in shadow by itself", "On 12 Dec only 8 of its newest 10 were what you chose. Every request comes to you again.", ""),
        state_tile("fix", "Something has to change first", "mini2 runs an older release, or an automation has no dollar cap. One line says which, with its button.", btn("Upgrade mini2", "")),
        state_tile(None, "A change is not saved yet", "Preview changes stands at the foot of the page. The preview says that the record starts again when the council is another one.", btn("Preview changes", "", "eye")),
        state_tile(None, "No notes yet", "No council starts without them, so How you decide leads.", ""),
        state_tile(None, "No council yet", "One line: every request comes straight to you.", btn("Give it a council", "", "plus")),
        state_tile(None, "As a viewer", "How far it may go, its limits and its counts. No notes, and nothing can be pressed.", "")), id_="p-wpcc-states")
    page = f'<div class="snp">{section_nav("Council")}<div class="snp__r">{ladder}{cols2_(record, who)}{may}{cols2_(notes, caps)}</div></div>'
    return calm("Projects", "Council", f'{ptag("api")} Three models look at a request before you do.', page, crumbs=("Projects", "api", "Settings"), below=cols2_(one, never) + states)


CSS26 = """
.setl--2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 36px; } .calm .setl .setr { padding: 11px 0; } .setl--2 .setr:nth-child(2) { border-top: 0; }
.cl--say a > .ic { margin-top: 2px; }
.snp { display: grid; grid-template-columns: 178px minmax(0, 1fr); gap: 18px; align-items: start; } .snp__r { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; }
.sn { display: grid; gap: 2px; padding: 10px; border-radius: 22px; background: var(--surface); } .sn a { display: flex; align-items: center; gap: 6px; padding: 9px 12px; border-radius: 12px; color: var(--ink-muted); font-size: 14px; line-height: 20px; font-weight: 600; text-decoration: none; } .sn a[aria-current] { background: var(--surface-2); color: var(--ink); } .sn .sn__b { color: var(--ink); }
.lad { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; } .lad li { display: grid; } .ld { display: grid; gap: 4px; align-content: start; padding: 14px 16px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; line-height: 21px; } .ld b { display: flex; align-items: center; gap: 6px; } .ld small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ld--on { box-shadow: inset 0 0 0 2px var(--ink); background: var(--surface-2); } .ld--off { background: var(--surface-2); box-shadow: none; } .ld--off b { color: var(--ink-muted); }
.ten { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; } .ten i { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 9px; } .ten--o { background: var(--ok); color: var(--on-ok); } .ten--x { background: var(--failed-tint); color: var(--failed-ink); } .ten--n { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.ask1__t + .cl--say { margin-top: 12px; }
@media (max-width: 760px) { .setl--2 .setr:nth-child(2) { border-top: 1px solid var(--line); } .setl--2, .snp { grid-template-columns: minmax(0, 1fr); } .snp { gap: 12px; } .sn { padding: 0; background: none; } .sn .sn__s { display: none; } .sn .sn__b { padding: 4px 0; } .lad { grid-template-columns: minmax(0, 1fr); gap: 8px; } .ld { padding: 11px 14px; } .snp__r { gap: 12px; } .ten { gap: 5px; } .ten i { width: 26px; height: 26px; } }
"""

README26 = {
    "WorkProjectSettingsCalm": rd("A project's Settings, calm: what needs a look, what pi may do here, what it may spend, and what it does not ask again.",
                                  "- **Needs a look** leads: what a setting could do better or what went wrong, each with its reason and one button. It is not there when all is well.\n"
                                  "- **What pi may do here**: five switches, each with what it does. Off applies at once with an Undo; one that lets pi do more opens a preview.\n"
                                  "- **What it may spend**: what was paid this week of its share, then a day, jobs at once, jobs a day and the size of a job. Change opens Money and size.\n"
                                  "- **What pi does not ask again**: the answers kept for the whole project (#1568), each with its question.\n"
                                  "- **The other settings**: Council, Health targets, Kinds of work, Secrets and network, Repositories. Each line says what it is for and how it stands, and opens its section.\n"
                                  "- **A section** has an address of its own under `/projects/<id>/settings/` and the list of sections beside it. This card draws each one opened, under the line; the council has a card of its own (WorkProjectCouncilCalm).\n"
                                  "- **On a phone** the page is the list, and a section has one link back.\n"
                                  "- **Its other states** stand under the page on this card, never on it.",
                                  ["p-wpsc-look", "p-wpsc-may", "p-wpsc-spend", "p-wpsc-kept", "p-wpsc-rest", "p-wpsc-kept-open", "p-wpsc-health", "p-wpsc-kinds", "p-wpsc-money", "p-wpsc-secret", "p-wpsc-repos", "p-wpsc-states"], "What a project's Settings has today.",
                                  "Settings was one page of 14 panels over six screens, and the council took the first two and a half. A person opens it to change one thing, and had to scroll past the rest to find it.\n\n"
                                  "**What left the page**: what its runs load, and its runs and triggers of 24 hours, are reports and no settings. They stand on the project's Runs. What needs a look of them stands here. The change as a call, to copy, is on the preview of that change.\n\n" + BOUND, PCD("WorkProjectSettings")),
    "WorkProjectCouncilCalm": rd("The council of a project, calm: how far it may go, how often it chose as you did, who is in it, and what it may decide.",
                                 "- **How far it may go** leads: Off, Advise, Shadow and Decide side by side, each with what it means for you. Decide is locked until its record is good enough, and says how far that is.\n"
                                 "- **Its record**: the newest 10 requests it would have settled as marks, what still has to happen, where it chose otherwise, and how many came to you.\n"
                                 "- **Its members**: role, what each looks for, and its model. A line opens the member.\n"
                                 "- **What it may decide**: seven switches, and what is always yours.\n"
                                 "- **How you decide**: your notes for the members. pi can draft them.\n"
                                 "- **Its limits**: what one may cost, all of them a day, its time, and when it agrees.\n"
                                 "- **Changes** are previewed together, by Preview changes at the foot of the page once something is changed. Off, and a change that only sends you more, applies at once with an Undo.\n"
                                 "- **Behind the ?**: what no council decides, what it reads, which model sorts a request, and which automations use it.\n"
                                 "- **Its other states** stand under the page on this card, never on it.",
                                 ["p-wpcc-mode", "p-wpcc-record", "p-wpcc-who", "p-wpcc-may", "p-wpcc-notes", "p-wpcc-caps", "p-wpcc-one", "p-wpcc-never", "p-wpcc-states"], "What the council's panel on a project's Settings has today (#1240, #1241, #1242).",
                                 "The council's panel was a form of two and a half screens, with every field open. A person has one question here: may it decide for me? So the ladder and its record lead, and a field opens when it is changed.\n\n" + BOUND, "**Planned (#1675).** Not built. It takes the place of the council's panel on WorkProjectSettings once it is built."),
}
CARDS26 = [
    ("WorkProjectSettingsCalm", 2900, 1440, "A project's Settings, calm: what needs a look, what pi may do here, what it may spend, and what it does not ask again", "api, Settings, calm", settings_calm),
    ("WorkProjectCouncilCalm", 1900, 1440, "The council of a project, calm: how far it may go, how often it chose as you did, who is in it, and what it may decide", "api, Council, calm", council_calm),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS26:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26)
        if name in README26:
            readme(name, README26[name])
    print("work first, a project's Settings and its council, calm, written")
