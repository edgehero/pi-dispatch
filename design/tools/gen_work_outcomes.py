"""System > Runs > Outcomes, drawn in full for #1308.

- WorkOutcomes: what the runs delivered over 7, 30 or 90 days, split six ways, the runs behind each number, and what the
  numbers miss. The week (#1572) and What it learned (#1327) wait, a tile each: WorkWeek draws both."""
from gen_work_spend import *
from gen_work_models import small, wt

BUILT_O = "**Built (#1308).** In the console at System > Runs > Outcomes, light and dark, as this card draws it. It reads and changes nothing, but for one setting: whether a machine follows what its runs deliver, with its preview and Confirm."


def outcomes_page():
    """Every number is a link to the runs behind it, so none has to be believed."""
    seg = lambda label, items, on: f'<div class="seg" role="group" aria-label="{label}">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if i == on else ""}>{x}</a>' for i, x in enumerate(items)) + "</div>"
    a = lambda n: f'<a class="link" href="#p-wo-list">{n}</a>'
    nums = (stats([("Pull requests", a("31"), "worked on by 44 of 52 runs"), ("Merged", a("24"), "3 closed unmerged, 4 open", "ok"), ("Merge share", "89%", "24 of 27 decided"),
                   ("First pass", a("79%"), "19 of 24 merged"), ("Time to merge", "3h", "the middle one of 24"), ("Paid, each merged", "$1.31", "every run on it")]) +
            stats([("On plans, each merged", "$0.84", "at list price, not paid"), ("Merged with no touch", a("17"), "of 24: no person in any of its runs"), ("Completed, no change", a("6"), "of 49 completed runs"),
                   ("Reverted", a("1"), "of 24 merged", "attention"), ("Checks failed after", "0", "on the merge commit"), ("Stable", a("18"), "7 days on; 5 still watched")]) +
            note("Runs that ended from 2 Dec 14:00 to 9 Dec 14:00, and what became of their pull requests since. Spend counts a merge on its day, so its number can differ."))
    num = wcard("What the runs delivered", nums, id_="p-wo-numbers", end=seg("Window", ["7 days", "30 days", "90 days"], 0))
    miss = wcard("What these numbers miss", tile_row(
        state_tile(None, "GitLab and Azure DevOps", "7 runs on GitLab are in no number and no share: what they delivered is not followed yet.", ""),
        state_tile("fix", "4 runs were not followed", "Since 5 Dec 09:12. What they did is not known, so each count is at least (&ge;) what it says, and none is said to be zero.", ""),
        state_tile("fix", "Could not be read", "Valkey did not answer. No number is drawn, nor a zero.", ""),
        state_tile(None, "Not followed yet", "A worker of this release starts it by itself, for the runs that end from then on.", ""),
        state_tile(None, "Switched off here", "This machine follows nothing (PI_OUTCOMES=0), and no other did. An operator turns it on here.", btn("Preview the change", "", "edit")),
        state_tile(None, "Nothing in these days", "No run on GitHub or Forgejo ended in this window.", "")), id_="p-wo-states")
    cols = [("Project", 0), ("Pull requests", 1), ("Merged", 1), ("Merge share", 1), ("First pass", 1), ("Time to merge", 1), ("Paid, each merged", 1), ("No change", 1)]
    row = lambda name, prs, mg, sh, of, fp, fpo, t, c, no: [name, prs, mg, small(sh, of) if of else "", small(fp, fpo) if fpo else "", t, c, no]
    by = wcard("Split", wt(cols, [
        row(ptag("web"), "12", "10", "91%", "10 of 11", "80%", "8 of 10", "2h", "$1.10", "1"), row(ptag("api"), "11", "8", "89%", "8 of 9", "75%", "6 of 8", "4h", small("$1.20", "in part"), "3"),
        row(ptag("billing"), "5", "3", "75%", "3 of 4", "67%", "2 of 3", "6h", small("$2.40", "2 of 3 known"), "1"), row(ptag("docs"), "3", "3", "100%", "3 of 3", "100%", "3 of 3", "1h", "$0.22", "0"),
        row(ptag("ops"), "0", "0", "", "", "", "", "", "", "1")]) +
        note("A name narrows the whole page to it. A pull request counts in each row a run on it belongs to, so rows may add up to more than the total."), id_="p-wo-by", end=seg("Split by", ["Project", "Repository", "Automation", "Skill", "Model", "Forge"], 0))
    lcols = [('<span class="sr">Status</span>', 0), ("Task", 0), ("Run", 0), ("Pull request", 0), ("Checks", 0), ("Review", 0), ("After the merge", 0), ("Paid", 1)]
    task = lambda ref, title, how: f'<a class="link" href="#">{ref}</a> {title}<small class="wt-n">{how}</small>'
    run = lambda n: f'<a class="link code" href="#">{n}</a>'
    pr = lambda n, st: f'{n}<small class="wt-n">{st}</small>'
    rows = [[mark("ready"), task("web#516", "Sort exports by date", "Completed"), run("gh-4c2e"), pr("#523", "merged as its first run left it"), "9 of 9 passed at the head", "approved", "still watched", small("$0.00", "$1.10 on a plan")],
            [mark("ready"), task("api#160", "Export filters", "Completed"), run("gh-c7e5"), pr("#168", "merged after another push"), small("3 of 3 passed at the head", "it changed CI or review files"), "approved", "stable", "$1.90"],
            [mark("fix"), task("api#152", "Index for exports", "Completed"), run("gh-91aa"), pr("#159", "merged as its first run left it"), "3 of 3 passed at the head", "approved", "reverted", "$0.80"],
            [mark(None), task("web#521", "Empty state for exports", "Completed"), run("gh-4d71"), pr("#529", "open"), "5 of 9 still running", "not read yet", "", "$0.49"],
            [mark(None), task("docs#86", "Export guide", "Completed, no change"), run("gh-a2d8"), "none", "", "", "", "$0.22"],
            [mark("fix"), task("api#171", "Retry the import", "Failed"), run("gh-b8f0"), "not known", "could not be read", "", "", "not known"]]
    lst = wcard("The runs behind them", note(f'Every run of these days: 52, on 31 pull requests. A number above lists its own.') + wt(lcols, rows, "wt--slot") +
                f'<nav class="pager" aria-label="Pages"><span>1 to 25 of 52</span><a class="btn btn--sm" href="#">Older</a></nav>' +
                fold("What the words mean", props([("Passed at the head", "the repository&#39;s own checks, at the commit the run left. Never &#34;verified&#34;"), ("First pass", "merged as the first run left it, with no later push"),
                     ("No touch", "no person answered, approved, steered or ran one of its runs again"), ("Stable", "7 days after the merge, with no revert and no failed check on the merge commit"),
                     ("Not read yet", "a look is still to come"), ("Not known", "it was asked for and not told")])), id_="p-wo-list")
    wait = "<div class=\"cards-2\">" + waiting_panel("The week", "#1572", "One project&#39;s week: the product tasks finished, what each one cost, and what to change.", id_="p-wo-week") + \
        waiting_panel("What it learned", "#1327", "A pattern in what was reverted or sent back, and the change pi proposes for it, previewed first.", id_="p-wo-learn") + "</div>"
    inner = head("Runs", "Every attempt, what it delivered, and how often it needed a person") + subtabs(RUNS_TABS_W, "Outcomes", "Runs views") + num + miss + by + lst + wait
    return wshell("Runs", ["System", "Runs", "Outcomes"], inner)


README_OUTCOMES = {
    "WorkOutcomes": rd("System > Runs > Outcomes: what the runs of 7, 30 or 90 days delivered, split six ways, with the runs behind each number and what the numbers miss.",
                       "- **What the runs delivered**: pull requests, merged with closed and open beside it, merge share, first pass, time to merge, what one merged cost; then what plans carried for it at list price, never in one sum with what was paid; merged with no touch; completed with no change; reverted; checks failed after the merge; stable. Each share says how many it is of.\n"
                       "- **A number is a link** to the runs behind it (`?show=`), in the list under it.\n"
                       "- **What these numbers miss**: the forges nobody follows, the runs nobody followed and since when, a record that was lost, and the states with no number at all: could not be read, not followed yet, switched off, and nothing in these days. Nothing is a zero that nobody can vouch for: it says not known.\n"
                       "- **Split** by project, repository, automation, skill, model or forge (`?by=`). A name narrows the whole page to it, and stands as a chip that takes it off again.\n"
                       "- **The runs behind them**: the task, the run and how it ended, its pull request and how that ended, checks at the head with a word where the run changed CI or review files, the review, what followed the merge, and what it paid. 25 a page.\n"
                       "- **The week** (#1572) and **What it learned** (#1327): a tile each. WorkWeek draws both.",
                       ["p-wo-numbers", "p-wo-states", "p-wo-by", "p-wo-list", "p-wo-week", "p-wo-learn"],
                       "The outcome records joined with every machine's run records (docs/outcomes.md), by the one reader Spend, Models and the portfolio snapshot use.",
                       "Delivered work is the measure, and a measure nobody can check is not one: so each number opens its runs, and what is missing stands above the split, not in a footnote.\n\n"
                       "**Changed for #1308.** Opened is Pull requests: a run may work on one an earlier run opened. The split comes before the list and across the page, since eight columns do not fit beside it. New are the forge split, plan use apart, Stable, What these numbers miss and every state. Toward goals is gone: Projects > Timeline and a project's Roadmap draw goals since #1363. The week and What it learned moved whole to WorkWeek.\n\n"
                       "A viewer reads every number: the records hold no text. An agent token reads the numbers and the runs, and no repository or task.", BUILT_O),
}

CARDS_OUTCOMES = [("WorkOutcomes", 1700, 1440, "Outcomes: what the runs delivered, split six ways, and the runs behind each number", "Outcomes", outcomes_page)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS_OUTCOMES:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17)
        readme(name, README_OUTCOMES[name])
    print("work first, outcomes, written")
