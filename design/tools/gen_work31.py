"""Outcomes and New task, calm (#1675): the two pages that were left on 27 Dec. The owner on 28 Dec: start with the other pages.

WorkOutcomesCalm: did it hold, and does it get better? The page had twelve numbers, six notes and three tables over three screens. Pull requests
are one drawing now: each row is a part of the row above it, so a share is a width and needs no percentage.
WorkNewTaskCalm: what should pi do? The dialog had 374 words before its button. The words of a person lead, pi's draft stands in the fields, and what
was a paragraph on the automation, the model and the limit is a line each that opens."""
from gen_work30 import *
from gen_work25 import BCD, pic
from gen_work29 import PCD
from gen_work_spend import wt as plain_wt
from poolmix import _bar

BNTC = ("**Built (#1707), by the rules of #1675**, at `/tasks/new`, but for this. **Built (#1697)**: pictures. **Planned (#1693)**: quiet hours, and Start it now. **Built (#1698)**: a task that looks like one you have, with Add this to it and It came back. It took the place of WorkNewTask. "
        "As built, the task's fields stand open from the start, so a person who writes it by hand presses nothing first, and what pi noticed about its draft stands in a line under the fields.")

# 7 days, as WorkOutcomes has them: 52 runs, 44 of them on 31 pull requests
PRS = {"all": 31, "merged": 24, "open": 4, "closed": 3, "stable": 18, "watched": 5, "reverted": 1}
assert PRS["merged"] + PRS["open"] + PRS["closed"] == PRS["all"] and PRS["stable"] + PRS["watched"] + PRS["reverted"] == PRS["merged"]
#        project, merged, open, closed, first time right, of, to merge, paid each
SPLIT = [("web", 10, 1, 1, 8, 10, "2h", "$1.10"), ("api", 8, 2, 1, 6, 8, "4h", "$1.20"), ("billing", 3, 1, 1, 2, 3, "6h", "$2.40"), ("docs", 3, 0, 0, 3, 3, "1h", "$0.22")]
assert [sum(r[i] for r in SPLIT) for i in (1, 2, 3, 4)] == [24, 4, 3, 19]
#        week, product, upkeep, the pipeline itself, not sorted, paid for each product task
FOR = [("30 Nov", 3, 1, 3, 1, "$3.70"), ("23 Nov", 4, 1, 1, 0, "$2.20"), ("16 Nov", 4, 1, 0, 0, "$1.90"), ("9 Nov", 2, 1, 0, 0, "$2.40")]
FIRST, TOUCH, PAID = [58, 61, 66, 63, 70, 74, 72, 79], [38, 42, 50, 46, 55, 61, 66, 71], [2.30, 2.10, 2.24, 1.90, 1.74, 1.62, 1.45, 1.31]


def ice():
    """What became of the pull requests: a row is a part of the row above it, and a width is a count. Each part opens its runs."""
    n = PRS
    part = lambda k, w, t, of=31: f'<a class="ice ice--{k}" href="#" title="{t}: {w}"><b>{w}</b><span>{t}</span></a>'
    row = lambda name, cells: f'<li><small>{name}</small><div>{cells}</div></li>'
    css = lambda k, w: part(k, w, {"all": "opened or worked on", "merged": "merged", "open": "open", "closed": "closed, not merged", "stable": "held for 7 days", "watched": "still watched", "reverted": "reverted"}[k])
    return ('<ul class="ices">' + row("Pull requests", css("all", n["all"])) + row("What became of them", css("merged", n["merged"]) + css("open", n["open"]) + css("closed", n["closed"])) +
            row("After the merge", css("stable", n["stable"]) + css("watched", n["watched"]) + css("reverted", n["reverted"]) + '<i class="ice--none"></i>') + "</ul>" +
            '<p class="ice-k">' + "".join(f'<span><i class="ice--{k}"></i>{t}</span>' for k, t in (("open", "open"), ("closed", "closed"), ("watched", "still watched"), ("reverted", "reverted"))) + "</p>")


def spark(title, vals, now, before, says, down=False):
    """Eight weeks as one line, with its last value in words. No axis: the first and the last value are what it is about."""
    lo, hi = min(vals), max(vals)
    x, y = lambda i: 2 + i / (len(vals) - 1) * 94, lambda v: 46 - (v - lo) / (hi - lo) * 38
    seg_ = "".join(f'<line x1="{x(i):.1f}%" x2="{x(i + 1):.1f}%" y1="{y(a):.1f}" y2="{y(b):.1f}"/>' for i, (a, b) in enumerate(zip(vals, vals[1:])))
    return f'<li><a href="#"><span class="spk__t">{title}</span><svg height="52" width="100%" role="img" aria-label="{title}, by week: {says}">{seg_}<circle cx="{x(len(vals) - 1):.1f}%" cy="{y(vals[-1]):.1f}" r="5"/></svg><span class="spk__v"><b>{now}</b><small>{before}</small></span></a></li>'


def split_rows():
    most = max(r[1] + r[2] + r[3] for r in SPLIT)
    svg = lambda m, o, c: f'<svg class="oc-b" height="14" width="100%" role="img" aria-label="{m} merged, {o} open, {c} closed">' + "".join(f'<rect class="oc--{k}" x="{a / most * 100:.1f}%" width="{v / most * 100 - .6:.1f}%" height="14" rx="3"/>' for k, a, v in (("merged", 0, m), ("open", m, o), ("closed", m + o, c)) if v) + "</svg>"
    li = "".join(f'<li><a href="#">{ptag(p)}{svg(m, o, c)}<b>{m}</b><span><b>{round(f / of * 100)}%</b><small>{f} of {of}</small></span><span>{t}</span><span>{d}</span></a></li>' for p, m, o, c, f, of, t, d in SPLIT)
    return '<ul class="oc"><li class="oc-h" aria-hidden="true"><span></span><span></span><span>Merged</span><span>First time right</span><span>To merge</span><span>Paid each</span></li>' + li + "</ul>"


def for_rows():
    names = {"p": "product", "u": "upkeep", "o": "the pipeline itself", "n": "not sorted"}
    li = ""
    for w, p, u, o, n, paid in FOR:
        x = 0; s = ""
        for k, v in (("p", p), ("u", u), ("o", o), ("n", n)):
            if v:
                s += f'<rect class="fr--{k}" x="{x / 8 * 100 + .3:.1f}%" y="1" width="{v / 8 * 100 - .8:.1f}%" height="18" rx="4"/><text x="{(x + v / 2) / 8 * 100:.1f}%" y="14.5" text-anchor="middle" class="fr-t--{k}">{v}</text>'
            x += v
        says = ", ".join(f"{v} {names[k]}" for k, v in (("p", p), ("u", u), ("o", o), ("n", n)) if v)
        li += f'<li><small>{w}</small><svg height="20" width="100%" role="img" aria-label="Week of {w}: {says}">{s}</svg><b>{paid}</b></li>'
    return f'<ul class="fr">{li}</ul><p class="ice-k">' + "".join(f'<span><i class="fr--{k}"></i>{t}</span>' for k, t in names.items()) + "</p>"


def outcomes_calm():
    seg_ = lambda names, on, label: f'<div class="seg" role="group" aria-label="{label}">' + "".join(f'<button aria-pressed="{"true" if n == on else "false"}">{n}</button>' for n in names) + "</div>"
    fact = lambda b, t: f"<span><b>{b}</b> {t}</span>"
    held = wcard("What became of it", ice() + '<p class="wk__tot oc-f">' + fact("79%", "first time right") + fact("17 of 24", "without you") + fact("3h", "to merge") + fact("$1.31", "paid each") + fact("$0.84", "each on plans, list price") + fact("6 of 52", "runs changed nothing") + "</p>",
                 id_="p-woc-held", end='<a class="link" href="#">Every number</a>')
    change = wcard("What to change", lines_act([(sm("flag"), "Let a person review changes to db/migrations<small>Two were reverted in 30 days, both from Fix api issues.</small>", btn("Preview the change")),
                                               (sm("bolt"), "Look at Fix api issues<small>2 of the pipeline&#39;s 3 own tasks came from it last week.</small>", btn("Open it")),
                                               (mark("fix"), "11 runs are in no number<small>7 on GitLab, which is not followed yet. 4 that nobody followed since 5 Dec.</small>", btn("See them"))]), id_="p-woc-change", help_="What it learned")
    better = wcard("Does it get better?", '<ul class="spk">' + spark("First time right", FIRST, "79%", "58% in October", "58% to 79%") + spark("Without you", TOUCH, "71%", "38% in October", "38% to 71%") + spark("Paid each", PAID, "$1.31", "$2.30 in October", "$2.30 to $1.31") + "</ul>", id_="p-woc-better", sub="8 weeks")
    what = wcard("What it was for", '<p class="pg-say">The billing launch moved 1 task last week.</p>' + for_rows(), id_="p-woc-for", sub="api, paid for each product task", end='<a class="link" href="#">The week</a>')
    split = wcard("Where it goes well", chips_(["Project", "Repository", "Automation", "Skill", "Model", "Forge"]) + split_rows(), id_="p-woc-split")
    r = lambda g, t, s, w: (gmark(g), f"{t}<small>{s}</small>", w, "")
    runs = wcard("The runs behind it", lines([r("ok", "Sort exports by date", "web#516, merged as its first run left it", "still watched"), r("ok", "Export filters", "api#160, merged after another push", "stable"), r("late", "Index for exports", "api#152, merged as its first run left it", "reverted"), r("work", "Empty state for exports", "web#521, 5 of 9 checks still run", "open"), r("late", "Retry the import", "api#171, its outcome could not be read", "not known")]), id_="p-woc-runs", end='<a class="link" href="#">All 52</a>')
    rest = ways("p-woc-rest", [("eye", "What the numbers miss", "2 forges, 4 runs"), ("tag", "Kinds of work", "1 task fits no rule"), ("info", "What the words mean", ""), ("globe", "Follow what runs deliver", "on, on 3 machines"), ("clock", "Merged with checks that failed after", "none"), ("runs", "Zero touch", "how often it needed you")])
    # under the line
    missed = wcard("What the numbers miss, opened", says_([("git", "GitLab", "7 runs. What they delivered is not followed yet."), ("git", "Azure DevOps", "No run in these days. It is not followed yet either."), ("attention", "4 runs were not followed, since 5 Dec, 09:12", "Each count is at least what it says. None is said to be zero.")]), id_="p-woc-missed")
    table = wcard("Every number opens this", plain_wt([("Project", False), ("Pull requests", True), ("Merged", True), ("Merge share", True), ("First pass", True), ("Time to merge", True), ("Paid, each merged", True), ("No change", True)],
                  [[ptag("web"), "12", "10", "91%", "80%", "2h", "$1.10", "1"], [ptag("api"), "11", "8", "89%", "75%", "4h", "$1.20, in part", "3"], [ptag("billing"), "5", "3", "75%", "67%", "6h", "$2.40, 2 of 3 known", "1"], [ptag("docs"), "3", "3", "100%", "100%", "1h", "$0.22", "0"], [ptag("ops"), "0", "0", "", "", "", "", "1"]]) +
                  note("A name narrows the whole page to it. A pull request counts in each row a run on it belongs to, so rows may add up to more than the total."), id_="p-woc-table")
    learned = wcard("Preview the change opens this", '<p class="pg-say">Changes under db/migrations need a person&#39;s review before the merge gate</p>' + props([("For", "Fix api issues only"), ("Why", "acme/api#212 and #198 were reverted"), ("Beside it", "it merged 3 other pull requests there, and they held")]) + acts(btn("Make this rule", "primary"), btn("Not now", "ghost")), id_="p-woc-learned")
    words = wcard("What the words mean, opened", props([("First time right", "merged as the first run left it, with no later push"), ("Without you", "nobody answered, approved, steered or ran one of its runs again"), ("Held for 7 days", "no revert, and no failed check on the merge commit"), ("Passed at the head", "the repository&#39;s own checks, at the commit the run left"), ("Not known", "it was asked for and not told")]), id_="p-woc-words")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing to change", "That panel is gone, and Does it get better? takes the width.", ""),
        state_tile(None, "Narrowed to one project", "Its name stands beside the title and takes the filter off again.", btn("web", "", "cancel")),
        state_tile(None, "Fewer than 10 pull requests", "The counts stand there and no percentage.", ""),
        state_tile(None, "Fewer than 3 weeks", "The lines are not drawn. It says from when there will be one.", ""),
        state_tile("fix", "Could not be read", "Valkey did not answer. No number is drawn, nor a zero.", ""),
        state_tile(None, "Not followed yet", "A worker of this release starts it by itself, for the runs that end from then on.", ""),
        state_tile(None, "Switched off here", "This machine follows nothing, and no other did.", btn("Preview the change", "", "edit")),
        state_tile(None, "Nothing in these days", "No run on GitHub or Forgejo ended in this window.", btn("30 days", "")),
        state_tile(None, "As a viewer", "Every number and drawing. No title of a task and no suggestion.", "")), id_="p-woc-states")
    pick = '<div class="flt">' + seg_(["7 days", "30 days", "90 days"], "7 days", "Range") + '<select class="wf-box wf-box--sm" aria-label="Project"><option>Every project</option></select></div>'
    return calm("System", "Outcomes", "", pick + held + change + cols2_(better, what) + split + cols2_(runs, rest), crumbs=("System", "Runs"), tabs=views(["Runs", "Outcomes", "Zero touch", "Kept pages", "Sandboxes"], "Outcomes", "Runs views"), below=table + cols2_(missed, learned) + words + states)


# ---------------------------------------------------------------- New task
def pics_(rows, add=True):
    """The pictures of a task being written: each with a line on what it shows, and the way to add one, which is one line while there is none."""
    li = "".join(f'<li><a href="#" target="_blank" rel="noopener noreferrer" aria-label="Open this picture in full size">{pic(k)}</a><input class="nt-say" type="text" value="{says}" aria-label="What this picture shows"><button type="button" class="nt-x" aria-label="Take this picture away">{ic("failed", "ic ic--sm")}</button></li>' for k, says in rows)
    return f'<ul class="nt-pics">{li}' + (f'<li class="nt-add"><button type="button">{ic("plus", "ic ic--sm")}<b>Add files</b><small>pictures, PDF, anything</small></button></li>' if add else "") + "</ul>"


def same_(rows):
    """Tasks that look the same (#1698): what became of each, and what a person can do in place of making another."""
    return '<ul class="sm-l">' + "".join(f'<li>{gmark(g)}<span><a href="#"><b>{n}</b></a><small>{w}</small></span>{a}</li>' for g, n, w, a in rows) + "</ul>"


def new_calm():
    area = lambda l, v, rows, ph="", big="": f'<label class="field nt-w{big}"><span class="field__label">{l}</span><textarea class="textarea" rows="{rows}" aria-label="{l}"{f" placeholder={chr(34)}{ph}{chr(34)}" if ph else ""}>{v}</textarea></label>'
    line = lambda l, v: f'<label class="field"><span class="field__label">{l}</span><textarea class="textarea nt-t" rows="1" aria-label="{l}">{v}</textarea></label>'
    proj = lambda p, w: f'<a class="nt-p" href="#" aria-label="Project">{ptag(p)}<span>{w}</span>{ic("chev", "ic ic--sm")}</a>'
    WORDS = "The export button can be clicked twice while an export runs. Show that it is busy and ignore the second click."
    words = wcard("What should pi do?", area("In your words", WORDS, 3) + pics_([("two", "Two files from one double click")]) + '<div class="nt-r">' + proj("web", "an issue on GitHub") + btn("Draft again, up to $0.15", "", "edit") + btn("Write it yourself", "ghost") + "</div>", id_="p-wntc-words")
    same = wcard("Looks like one you have", same_([("ok", "Export makes two files", "web#498, fixed 18 days ago in pull request #503. Both name the export button and two files.", btn("It came back", "", "rerun")), ("work", "Show progress while an export runs", "web#528, open, and pi works on it. Both name src/export/ExportButton.tsx.", btn("Add this to it", "", "comment"))]), id_="p-wntc-same", end=btn("Not the same", "ghost"))
    draft = wcard("pi&#39;s draft", line("Title", "Export button: show it is busy, and ignore a second click") + area("What", "src/export/ExportButton.tsx starts a new export on every click, so a double click makes two files. Show that an export runs, and take no click until it ends.", 4) +
                  area("Done when", "The button shows a spinner while an export runs.\nA second click does nothing until the export ends.\nA test covers both.", 3), id_="p-wntc-draft", sub="change what you like", help_="What pi read")
    step = lambda k, t, s: f'<li><i class="st-i{" st-i--you" if k == "you" else ""}">{ic("comment" if k == "you" else k, "ic ic--sm")}</i><span><b>{t}</b><small>{s}</small></span></li>'
    path = '<ol class="nt-s">' + step("git", "An issue in acme/web", "web#530") + step("bolt", "Fix frontend issues starts", "in about a minute") + step("eye", "A pull request, reviewed", "it asks you when it is stuck") + step("you", "You merge it", "") + "</ol>"
    nxt = wcard("What happens", path + sets([("Done by", "Fix frontend issues", 1), ("For the goal", "Billing launch", 1), ("Costs at most", "$5.00, of $9.96 left today", 0), ("Model", "@", 0), ("Turns", "60", 0), ("Skill", "frontend-fix", 0), ("Image", "pi-job 5.9.0", 0)]).replace("<small>@</small>", f'<span class="nt-m">Strong{_bar([(k, m, s, kind) for k, m, _, kind, s, _, _ in MIX_API], 10, False, "Strong: who draws")}</span>'), id_="p-wntc-next")
    foot = '<div class="nt-foot" id="p-wntc-foot" data-panel><label class="field__check"><input type="checkbox" checked>Let pi start right away</label><span>' + btn("Cancel", "ghost", sm=False) + btn("Only open the issue", "", sm=False) + btn("Create task", "primary", "plus", sm=False) + "</span></div>"
    # under the line
    opens = wcard("As it opens", area("In your words", "", 4, "What should be different?", " nt-w--big") + pics_([]) + '<div class="nt-r">' + proj("web", "an issue on GitHub") + btn("Draft it, up to $0.05", "primary", "edit") + btn("Write it yourself, free", "ghost") + "</div>" + chips_(["Fix a bug", "Add tests", "Update dependencies", "Review a pull request", "Write docs"], on=-1) + note("pi reads only these words and the code of acme/web. Words that hold a key are refused before they leave."), id_="p-wntc-opens")
    drafts = wcard("While pi drafts", lines_act([(sm("running"), "pi is drafting<small>About half a minute. You can write it yourself meanwhile.</small>", btn("Stop the draft", "")), (sm("done"), "pi&#39;s draft is ready<small>It opens by itself only where you wrote nothing meanwhile.</small>", btn("Use pi&#39;s draft", ""))]) + '<h3 class="wf-h3">Beside its draft, when it notices something</h3>' +
                   says_([("info", "No automation of web fits it", "pick one, or only open the issue"), ("info", "It says Closes #512", "a pull request that repeats it would close that"), ("info", "It names @mona", "GitHub tells that account once the issue is made")]), id_="p-wntc-drafts")
    where = wcard("Project opens this", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm("done") if on else sm("folder" if k == "here" else "git")}<span>{n}<small>{w}</small></span></a></li>' for n, w, k, on in [("web", "an issue on GitHub", "", 1), ("billing-ui", "an issue on GitLab", "", 0), ("ops", "kept in pi-dispatch, and run on a copy of its folder", "here", 0)]) + "</ul>" + note("Azure DevOps works too, but it is not tested yet."), id_="p-wntc-where")
    only = wcard("A line opens for this task alone", '<div class="ew-f">' + '<label class="field"><span class="field__label">Model</span><select class="select" aria-label="Model"><option>Strong, its pool</option></select></label>' + '<label class="field"><span class="field__label">Turns at most</span><input class="input" type="text" value="60"></label>' + '<label class="field"><span class="field__label">Skill</span><select class="select" aria-label="Skill"><option>frontend-fix</option></select></label>' + '<label class="field"><span class="field__label">Image</span><input class="input" type="text" placeholder="pi-job 5.9.0"></label></div>' +
                 '<label class="field__check"><input type="checkbox">No limit on turns</label>' + note("With a value of its own a task gets no follow-ups, and its merge is yours. The automation keeps its own."), id_="p-wntc-only")
    folder = wcard("A folder with no forge", sets([("Kept as", "the next number of ops", 0), ("Done by", "the skill tidy", 1), ("Runs on", "a copy, from its last commit", 0), ("If pi asks, it waits", "1 hour", 0), ("Costs at most", "$1.00", 0)]) + '<ul class="setl">' + swrow("Copy its uncommitted work in too", "3 changed files") + "</ul>" +
                   fold_("What goes along", "3 files, and 3 that stay", "<p><b>Goes along:</b> index.html, img/new.png and notes/plan.md.</p><p><b>Stays out:</b> id_rsa and .env hold secrets by their name, and git was told not to look at config/local.php.</p>") + note("The run never changes the folder. You apply what it made.") + fold_("Looks like one you have", "2 tasks", same_([("work", "Smaller images on the home page", "ops-3, open. Both say images, home and page.", btn("Open it", ""))])), id_="p-wntc-folder")
    after = wcard("When a folder&#39;s task is done", '<p class="pg-say">12 files changed. Your folder is as you left it.</p>' + acts(btn("Apply to the folder", "primary", "done"), btn("See the change", "", "eye"), btn("Drop it", "ghost")) +
                  '<label class="field"><span class="field__label">Or tell pi what should be different</span><textarea class="textarea" rows="2" aria-label="What should be different"></textarea></label><label class="field__check"><input type="checkbox" checked>Go on from what the last run changed</label><label class="field__check"><input type="checkbox">Copy the folder&#39;s uncommitted work in too</label>' + acts(btn("Run it again", "", "rerun")) +
                  '<h3 class="wf-h3">For 7 days after you applied it</h3>' + lines_act([(sm("folder"), "4 files of yours were kept<small>With the work in them that was not committed.</small>", btn("Put them back", ""))]), id_="p-wntc-after", sub="on its task")
    back = wcard("It came back opens this", '<div class="ew-k ew-k--2"><div><h3 class="wf-h3">What was tried</h3>' + story_([("3 Oct", "issue", "web#441: Two downloads", "Fixed in #447: the button waits 1 second."), ("16 Nov", "rerun", "web#498: Export makes two files", "Fixed in #503: the button is off while it asks the server."), ("Today", "you", "You see it again", "")]) + '</div><div><h3 class="wf-h3">What pi gets now</h3>' + says_([("flag", "Came back twice since 3 Oct", "so pi looks for the cause first"), ("git", "Both old tasks and their pull requests", "as links in the new one"), ("done", "One more line under Done when", "a test fails without the fix")]) + acts(btn("Use this", "primary"), btn("Make it without", "ghost")) + "</div></div>", id_="p-wntc-back")
    used = wcard("It came back", same_([("ok", "Export makes two files", "Came back twice since 3 Oct. Both old tasks go along, and pi looks for the cause first.", btn("Make it without", ""))]) + note("Done when got one line more: a test fails without the fix."), id_="p-wntc-used", sub="after Use this, where the tasks stood")
    pictures = wcard("Pictures, once you added them", pics_([("two", "Two files from one double click"), ("busy", "This button. It should show that it is busy")]) + note("Only operators see them, and pi gets them as files. Look for a name or a key in one before you add it."), id_="p-wntc-pics",
                     help_=("Pictures with a task", "4 at most: JPEG, PNG or WebP. A larger one is made smaller first. They stand on the task&#39;s page. The issue on the forge says only how many there are.", "docs/work.md"))
    draw = btn("Draft again, up to $0.05", "", "edit")
    states = wcard("In every state", tile_row(
        state_tile(None, "Written by hand", "The same fields, empty. No draft and no cost.", ""),
        state_tile(None, "web is quiet until 04:00", "It waits until then, and says so (#1693). The button starts it now, for this one time.", btn("Start it now", "", "play")),
        state_tile(None, "The same words, a moment ago", "They are one task for 30 minutes, and it links the one that is there.", btn("Open web#530", "", "chev-r")),
        state_tile(None, "Let pi start right away is off", "What happens ends at the issue. No cost is named.", ""),
        state_tile(None, "Nothing looks the same", "That part is not there. It never says that it looked.", ""),
        state_tile(None, "One was closed as not planned", "It says who decided that, when, and why. You can still make the task.", btn("Open it", "")),
        state_tile(None, "It came back once", "pi reads what was changed then, before it changes anything.", ""),
        state_tile("fix", "It came back a third time", "The preview asks: let pi look for the cause, or only open the issue. Nothing goes to Needs you.", btn("Let pi look for the cause", "") + btn("Only open the issue", "ghost")),
        state_tile(None, "You add it to an open one", "The preview shows the comment and the account first. A run starts only where an automation takes comments, and it says up to how much.", btn("Add it, up to $2.00", "")),
        state_tile("fix", "The forge could not be asked", "It looked through the last 35 days alone, and says so.", ""),
        state_tile(None, "The draft&#39;s model can&#39;t look at pictures", "Said before the draft is asked for: it goes without them. The run gets them all the same.", ""),
        state_tile(None, "The draft saw 3 of 4 pictures", "The fourth did not fit in $0.15, and it says so beside the draft.", ""),
        state_tile(None, "No picture yet", "Adding one is a single line under your words: paste, drop or pick.", ""),
        state_tile("fix", "A picture is not kept any more", "One that no task has goes after an hour. Take it away and add it again.", ""),
        state_tile("fix", "A picture was refused", "It is no picture by its bytes, or too large after it was made smaller. The others stay.", btn("Pick another", "")),
        state_tile("fix", "The draft stopped at its cap", "It cost $0.04 of $0.05. Your words are kept.", draw),
        state_tile("fix", "The model needs a larger cap", "One draft with claude-opus-5-5 can cost $0.07.", btn("Open Settings", "", "chev-r")),
        state_tile("fix", "No way to the repository", "mini1 could not fetch acme/web. Nothing was bought.", draw + btn("Open Connections", "ghost", "chev-r")),
        state_tile("fix", "That machine&#39;s job image is too old", "It is from before drafts. Rebuild it.", btn("Open Fleet", "", "chev-r")),
        state_tile("fix", "Not known how it ended", "Its whole cap counts as spent, and nothing asks again by itself.", draw),
        state_tile("fix", "The forge refused it", "The token on mini1 may not write issues in acme/web. Nothing started.", btn("Edit it and try again", "primary", "edit") + btn("Open Connections", "ghost", "chev-r")),
        state_tile(None, "No automation takes it", "None of web starts on a label. Open the issue alone, or add one.", btn("New automation", "", "plus")),
        state_tile(None, "Its automation has No limit", "Costs at most says so, with what still stops a run: $10.00 for any run here.", ""),
        state_tile("fix", "Not a git folder", "billing-jobs is no git folder, so there is nothing to copy. Run git init there and commit.", ""),
        state_tile(None, "It comes from a To do", "From web#534: the To do stays open, and names this task once it is there. What you were writing is kept, and comes back.", btn("Go back to it", "ghost")),
        state_tile(None, "A goal, as several tasks", "The second tab: up to 8 tasks in order, each read before one Confirm (WorkGoalTasksCalm).", ""),
        state_tile(None, "As a viewer", "New task is not there. Only an operator adds one.", "")), id_="p-wntc-states")
    return calm("Tasks", "New task", "", f'<div class="nt"><div class="nt-l">{words}{same}{draft}</div>{nxt}</div>{foot}', crumbs=("Tasks",), tabs=views(["One task", "A goal, as several tasks"], "One task", "Kind of task"),
                below=cols2_(opens, drafts) + back + used + pictures + cols2_(only, where) + cols2_(folder, after) + states)


def fold_(t, s, body):
    return f'<details class="wf-fold"><summary>{sm("chev-r")}<b>{t}</b><span class="wf-fold__s">{s}</span></summary><div class="wf-fold__b">{body}</div></details>'


CSS31 = """
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.ices { display: grid; gap: 5px; margin: 4px 0 0; padding: 0; list-style: none; } .ices li { display: grid; grid-template-columns: 148px minmax(0, 1fr); gap: 14px; align-items: center; } .ices li > small { color: var(--ink-muted); font-size: 13.5px; line-height: 18px; } .ices li > div { display: flex; gap: 3px; height: 46px; }
.ice { display: flex; align-items: center; gap: 8px; min-width: 0; padding: 0 14px; border-radius: 10px; overflow: hidden; color: var(--ink); font-size: 14px; line-height: 18px; text-decoration: none; white-space: nowrap; } .ice b { font-size: 20px; } .ice span { overflow: hidden; text-overflow: ellipsis; } .ice:hover span { text-decoration: underline; text-underline-offset: 3px; }
.ice--all { flex: 31 0 0; background: var(--surface-3); } .ice--merged { flex: 24 0 6px; background: var(--ok); color: var(--on-ok); } .ice--open { flex: 4 0 0; background: var(--running-tint); color: var(--running-ink); } .ice--closed { flex: 3 0 0; background: color-mix(in srgb, var(--ink) 20%, var(--surface)); color: var(--ink); } .ice--stable { flex: 18 0 0; background: color-mix(in srgb, var(--ok) 34%, var(--surface)); } .ice--watched { flex: 5 0 0; background: var(--ok-tint); color: var(--ok-ink); } .ice--reverted { flex: 1 0 0; justify-content: center; padding: 0; background: var(--failed); color: var(--on-failed, var(--surface)); } .ice--reverted span, .ice--closed span { display: none; } .ice--none { flex: 7 0 3px; }
.ice-k { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 12px 0 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .ice-k span { display: inline-flex; align-items: center; gap: 6px; } .ice-k i { flex: none; width: 12px; height: 12px; border-radius: 3px; } #p-woc-held .ice-k { padding-left: 162px; } .oc-f.oc-f { margin: 20px 0 0; padding-top: 16px; border-top: 1px solid var(--line); gap: 8px 26px; }
.spk { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; } .spk a { display: grid; grid-template-columns: 116px minmax(0, 1fr) 112px; gap: 14px; align-items: center; padding: 6px 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .spk li + li { border-top: 1px solid var(--line); } .spk svg { display: block; overflow: visible; } .spk line { stroke: var(--running); stroke-width: 2.5; stroke-linecap: round; } .spk circle { fill: var(--running); stroke: var(--surface); stroke-width: 2; } .spk__t { font-weight: 600; } .spk__v b { display: block; font-size: 19px; line-height: 24px; } .spk__v small { color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fr { display: grid; gap: 9px; margin: 0; padding: 0; list-style: none; } .fr li { display: grid; grid-template-columns: 56px minmax(0, 1fr) 52px; gap: 12px; align-items: center; font-size: 13.5px; line-height: 20px; } .fr small { color: var(--ink-muted); font-size: 13px; } .fr b { text-align: right; } .fr svg { display: block; } .fr text { fill: var(--ink); font-size: 12px; font-weight: 700; } .fr .fr-t--p { fill: var(--on-ok); } .fr--p { fill: var(--ok); background: var(--ok); } .fr--u { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); background: color-mix(in srgb, var(--ink) 20%, var(--surface)); } .fr--o { fill: var(--attention); background: var(--attention); } .fr .fr-t--o { fill: var(--on-attention, var(--ink)); } .fr--n { fill: none; stroke: var(--ink-faint); stroke-dasharray: 3 3; } i.fr--n { box-shadow: inset 0 0 0 1.5px var(--ink-faint); }
.oc { display: grid; margin: 8px 0 0; padding: 0; list-style: none; } .oc li + li { border-top: 1px solid var(--line); } .oc a, .oc-h { position: relative; display: grid; grid-template-columns: 84px minmax(0, 1fr) 64px 130px 80px 84px; gap: 18px; align-items: center; padding: 8px 22px 8px 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .oc-h.oc-h { padding-block: 4px; border: 0; color: var(--ink-muted); font-size: 12.5px; } .oc li:nth-child(2) { border-top: 0; } .oc a > :nth-child(n + 3), .oc-h > :nth-child(n + 3) { text-align: right; } .oc small { margin-left: 8px; color: var(--ink-muted); font-size: 12.5px; } .oc-b { display: block; }
.oc a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); } .oc--merged { fill: var(--ok); } .oc--open { fill: color-mix(in srgb, var(--running) 45%, var(--surface)); } .oc--closed { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); } #p-woc-runs .cl small { display: block; font-size: 12.5px; line-height: 17px; font-weight: 400; } @media (min-width: 761px) { #p-woc-rest .ways { grid-template-columns: minmax(0, 1fr); } #p-woc-rest .ways li + li { border-top: 1px solid var(--line); } }
 .nt .field + .field { margin-top: 16px; } .nt-w .textarea { width: 100%; font-size: 15px; line-height: 23px; } .nt-t.nt-t { width: 100%; min-height: 0; font-size: 16px; line-height: 23px; font-weight: 650; } .nt-w--big .textarea { font-size: 18px; line-height: 27px; } .nt-r { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 12px 0; } #p-wntc-words .nt-r { margin-bottom: 0; }
.nt-m { display: grid; grid-template-columns: auto 90px; gap: 10px; align-items: center; color: var(--ink-muted); font-size: 13.5px; } .nt-pics { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0 4px; padding: 0; list-style: none; } .nt-pics li { position: relative; display: grid; gap: 6px; width: 176px; align-content: start; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .nt-pics a { display: block; border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px var(--line); } .nt-pics img { display: block; width: 100%; height: 88px; object-fit: cover; background: var(--surface-3); } .nt-say { width: 100%; min-width: 0; padding: 2px 0 4px; border: 0; border-bottom: 1px solid var(--line-strong); border-radius: 0; background: none; color: var(--ink); font: inherit; font-size: 13.5px; line-height: 19px; } .nt-x { position: absolute; right: 6px; top: 6px; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 50%; background: var(--surface); color: var(--ink); box-shadow: 0 0 0 1px var(--line); cursor: pointer; } .nt-add button { display: grid; justify-items: center; align-content: center; gap: 4px; height: 88px; border: 1.5px dashed var(--line-strong); border-radius: 12px; background: none; color: var(--ink-muted); font: inherit; cursor: pointer; } .nt-add button:hover, .nt-over .nt-add button { border-color: var(--ink-muted); background: var(--surface-3); } .nt-add b { color: var(--ink); font-size: 13.5px; } .nt-pics .nt-add:only-child { width: auto; } .nt-pics [hidden] { display: none; } .nt-gone { display: grid; place-items: center; align-self: stretch; width: 100%; height: 88px; background: var(--surface-3); color: var(--ink-muted); font-size: 13px; } .nt-add:only-child button { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 10px; border-radius: 999px; } .nt-arrow { fill: none; stroke: var(--failed); stroke-width: 3; stroke-linecap: round; }
.nt-p { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 12px 0 6px; border-radius: 999px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink-muted); font-size: 13.5px; text-decoration: none; }
.nt-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 18px; padding: 14px 18px 14px 24px; border-radius: 22px; background: var(--surface); } .nt-foot > span { display: flex; flex-wrap: wrap; gap: 8px; } .nt-foot .field__check { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14.5px; } #p-wntc-after .field { margin-top: 18px; } #p-wntc-folder .wf-fold__b p { margin: 0 0 8px; font-size: 13.5px; line-height: 19px; }
@media (max-width: 760px) { .ices li { grid-template-columns: minmax(0, 1fr); gap: 4px; } .ices li > div { height: 42px; } .ice { padding: 0 8px; } .ice--open span, .ice--watched span { display: none; } #p-woc-held .ice-k { padding-left: 0; } .spk a { grid-template-columns: 84px minmax(0, 1fr) 96px; gap: 10px; } .oc a { grid-template-columns: 64px minmax(0, 1fr) 24px 52px; gap: 10px; } .oc-h { display: none; } .oc a > :nth-child(n + 5) { display: none; } .oc a small { display: none; } #p-woc-runs .cl li:nth-child(n + 5) { display: none; } .nt-t.nt-t { height: 72px; } .nt-pics li { width: calc(50% - 6px); } .nt-say { font-size: 16px; line-height: 22px; } .nt-add small { display: none; } .nt-add:only-child button { height: 40px; } .nt-x { width: 32px; height: 32px; } #p-wntc-draft .nt-w .textarea { height: 150px; } .nt-foot { padding: 14px 16px; } .nt-foot > span { width: 100%; } .nt-foot .btn--primary { flex: 1 1 100%; order: -1; } }
"""
README31 = {
    "WorkOutcomesCalm": rd("System > Runs > Outcomes, calm: what became of the work, whether it gets better, and what to change.",
                           "- **What became of it** leads, as one drawing. The first row is every pull request of these days. The second row says how they stand: merged, open, closed. The third stands under the merged ones: held for 7 days, still watched, reverted. A width is a count, so a part shows its share by itself. Each part opens its runs, as a number does today.\n"
                           "- **Six numbers** under it: first time right, without you, time to merge, paid each, on plans each, and runs that changed nothing. Paid and list price are never one sum.\n"
                           "- **What to change**: what pi learned, with its proposal; an automation that makes work for itself; and runs that are in no number. At most 3, each with one button. It is not there when there is nothing.\n"
                           "- **Does it get better?** draws the last 8 weeks of three numbers, with now and then in words. A line needs 3 weeks.\n"
                           "- **What it was for** (#1572): the finished tasks of 4 weeks, by product, upkeep, the pipeline itself and not sorted, with what each product task cost. The week opens a part with earlier weeks and this one.\n"
                           "- **Where it goes well**: a line for each project, repository, automation, skill, model or forge: its merged, open and closed as a bar, first time right with its count, time to merge, paid each. A line narrows the page to it.\n"
                           "- **The runs behind it**: the newest four, with how each ended. All opens the list with the run, the checks, the review, what followed and what it paid.\n"
                           "- **Every number** opens the table of today. **The rest of it** has what the numbers miss, the kinds of work, what the words mean, and whether a machine follows what its runs deliver.\n"
                           "- **Nothing is a zero that nobody can vouch for.** What could not be read is not drawn. Under 10 pull requests there are counts and no percentage.\n"
                           "- **Its other states** stand under the page on this card, never on it.",
                           ["p-woc-held", "p-woc-change", "p-woc-better", "p-woc-for", "p-woc-split", "p-woc-runs", "p-woc-rest", "p-woc-table", "p-woc-missed", "p-woc-learned", "p-woc-words", "p-woc-states"],
                           "As before: the outcome records, and the week a worker counts once. New here: the same numbers by week, for the last 8 weeks, from the same outcome records.",
                           "Twelve numbers in a grid say twelve things and no story. A person asks: did it hold, does it get better, and what should I change? The first is a drawing where every part belongs to the one above it.\n\n" + BOUND, BCD("WorkOutcomes and WorkWeek", 1713, "All opens the list, `p-woc-list`, and The week opens `p-woc-week`. A part too narrow for its word is named under the drawing.")),
    "WorkNewTaskCalm": rd("New task, calm: your words, pi's draft in fields, and what happens, on one screen.",
                          "- **What should pi do?** One field, in your own words, with the project beside it. **Draft it** lets pi write the task, **Write it yourself** opens the same fields empty. A draft costs up to $0.05, and the button says so.\n"
                          "- **Pictures** (#1697): paste, drop or pick up to 4, with a line under each on what it shows. pi gets them as files, and they stand on the task's page for operators. The forge's issue says only how many there are. A draft that looks at them costs up to $0.15.\n"
                          "- **Looks like one you have** (#1698) stands under your words while you write, and only when there is one: at most 3, each with what became of it and which words both have. An open one offers Add this to it. A fixed one offers It came back, which gives pi what was tried and asks for a test that fails without the fix. From the second time on pi looks for the cause first, and the third time the preview asks you whether it does. It never stops you, and no model reads them.\n"
                          "- **Any file** (#1895): a PDF, a sheet or a drawing goes along too, in the box that every place has (WorkGiveCalm). Where the words come from somebody a task waits for, New task asks first where they belong.\n"
                          "- **pi's draft**: a title, what, and done when. They are fields: a person goes on from them. The words he wrote stay above.\n"
                          "- **What happens** says it in four steps: the issue, who starts on it and when, the pull request with its review, and who merges. Without a forge, or with Let pi start right away off, the steps change with it.\n"
                          "- **Under the steps** a line for each thing that holds for this task: who does it, the goal it is for (#1674, pi fills in the one that fits), what it costs at most and what is left today, the model, turns, skill, image. A line opens, for this task alone. Grey is the automation's own.\n"
                          "- **The bar at the foot** has Let pi start right away, Cancel, Only open the issue, and Create task. It stays in sight. Nothing is made before it.\n"
                          "- **As it opens** there is only the first field, large, with five starters. The rest comes with the draft.\n"
                          "- **While pi drafts** the form stays as it is. What pi notices stands beside its draft: no automation that fits, a phrase that would close an issue, an account it names.\n"
                          "- **In quiet hours** the task waits until they end, and says so. **Start it now** lets this one through (#1693, decided on 28 Dec).\n"
                          "- **A folder with no forge** has the same page: a skill in place of an automation, a copy of the folder, how long pi may wait for an answer, and what goes along of the work that is not committed.\n"
                          "- **A goal, as several tasks** is the second tab (WorkGoalTasksCalm).\n"
                          "- **From a To do** (#1860) the fields hold its words and the steps that are left, and a line says which To do. What you were writing before stays at hand, and comes back with Cancel or once the task is there.\n"
                          "- **Looks like one you have is one line that opens** where the page says more already: on a folder, where pi's draft stands, and where there is something to know of it. While you look at Add this to it, only that task stays.\n"
                          "- **On a phone** the order is: words, draft, what happens, the bar. Create task is as wide as the page.\n"
                          "- **Its other states** stand under the page on this card, never on it.",
                          ["p-wntc-words", "p-wntc-same", "p-wntc-draft", "p-wntc-next", "p-wntc-foot", "p-wntc-back", "p-wntc-used", "p-wntc-pics", "p-wntc-opens", "p-wntc-drafts", "p-wntc-only", "p-wntc-where", "p-wntc-folder", "p-wntc-after", "p-wntc-states"],
                          "What New task had on 28 December 2026. New are the goal that fits (#1674), the quiet hours of the project and the automation (#1693), the pictures (#1697), and the tasks that look the same, from the titles pi-dispatch keeps and the forge's own search (#1698).",
                          "A person comes with one sentence and wants to be rid of it. The dialog showed 374 words before its button, most of them on how pi-dispatch works. It stood over the board, so on a phone it was a page in a page: it is a page now, at the address it has.\n\n" + BUILT_BOUND, BNTC),
}
CARDS31 = [("WorkOutcomesCalm", 3600, 1440, "Outcomes, calm: what became of the pull requests, whether it gets better, and what to change", "Outcomes, calm", outcomes_calm),
           ("WorkNewTaskCalm", 3600, 1440, "New task, calm: your words, pi's draft in fields, and what happens, on one screen", "New task, calm", new_calm)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS31:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + POOL_CSS + REQ_CSS + CSS27 + CSS28 + HOURS_CSS + CSS30 + CSS31)
        if name in README31:
            readme(name, README31[name])
    print("work first, Outcomes and New task, calm, written")
