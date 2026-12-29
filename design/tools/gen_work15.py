"""Work first (#1352): a protected change, and the week's result, 22 Dec. Home's decisions and the three kinds, once a card
here, stand in WorkHomeCalm, WorkTasksCalm, WorkNeedsYou and WorkRoadmapCalm since #1573 built them.

Cards:
- WorkApproveChange (#1571): a change to a protected file: what it is for, what it can reach, its lines, and Approve and apply.
- WorkWeek (#1572, #1327): the week's result and what it learned, two panels of Runs > Outcomes. The page
  itself is WorkOutcomes (gen_work_outcomes.py)."""
from gen_work14 import *

PCHG = ("**Built by #1571**, on a task's page and in Needs you (`admin/src/console/protected-change-part.mjs`), measured on github.com on 24 Dec. "
        "It works on GitHub, and is off until an automation names the gate and the merge App has Workflows. Decided by the owner on 22 Dec: pi-dispatch applies it after a person's Confirm. On another forge pi asks a person to copy a patch, as before.")
NEEDS15 = NEEDS + 1   # Home's ten, and the protected change, a kind that exists from #1571


# ---------------------------------------------------------------- WorkApproveChange
CHANGE = [("gap", "Lines 4 to 9"), ("ctx", "  exports:"), ("ctx", "    runs-on: ubuntu-24.04"), ("add", "    services:"), ("add", "      postgres:"), ("add", "        image: postgres:17.2"), ("add", "        env:"),
          ("add", "          POSTGRES_HOST_AUTH_METHOD: trust"), ("add", "        ports:"), ("add", "          - 5432:5432"), ("ctx", "    steps:"), ("ctx", "      - uses: actions/checkout@v4"),
          ("ctx", "      - run: npm ci"), ("ctx", "      - run: npm run test:exports"), ("add", "        env:"), ("add", "          DATABASE_URL: postgres://postgres@localhost:5432/postgres")]
ADDED = sum(1 for k, _ in CHANGE if k == "add")
CHG = dict(ref="api#183", p="api", title="Run the export tests in CI", mk="decide", kind="Approve a change", quote=False,
           ask=f"Let CI run them against a real database? One protected file, {ADDED} lines added.", run="gh-b7d2", auto="Fix api issues", host="mini1", at="15:20", since="19m",
           came="only a person can approve a change to this file", fix="<b>See the change</b>, then approve it, ask for something else or decline",
           blocks="nothing", blocks_short="nothing", spent="$0.41 of its $2.00 limit", spent_short="$0.41 of $2.00", setup=True, prio="normal",
           btns=[("See the change", "eye"), ("Decline", "")], after="Nothing is applied before you confirm.")


def lines(rows):
    return "".join(f'<span class="d-{k}">{t}</span>' for k, t in rows)


def approve_page():
    fact = lambda k, v, s: f'<div><dt>{k}</dt><dd><b>{v}</b><small>{s}</small></dd></div>'
    ask_ = wcard("A change to a protected file", top("decide", "api", "api#183", "Approve a change", "", "19m ago") +
        f"""<h3 class="wq-q">Let CI run the export tests against a real database?</h3>
<blockquote class="ny__q"><p>&#8220;The export tests need a database beside them. I can&#39;t push a workflow file. The rest is on #184.&#8221;</p><footer>{pi_avatar("sm")}pi in {code("gh-b7d2")}, Fix api issues on mini1</footer></blockquote>
<dl class="wac-facts">{fact("What changes", f"1 file, {ADDED} lines added", "nothing removed")}{fact("What it can reach", "No new secret, no new permission", "It starts one image from outside, postgres:17.2, not pinned to a digest")}{fact("To undo it", "One click", "until #184 merges")}</dl>
<div class="diff diff--read"><div class="diff__h">{sm("git")}.github/workflows/test.yml</div><div class="diff__b" tabindex="0" role="region" aria-label="The lines it adds">{lines(CHANGE)}</div></div>
<div class="ny__acts">{btn("Approve and apply", "answer", "done")}{btn("Ask for something else", "", "comment")}{btn("Decline", "ghost")}<span class="ny__after">Only these lines. If the file changes first, you see it again.</span></div>""",
        id_="p-wac-ask", sub="on its task&#39;s page")
    bar = wcard("Approve and apply opens this", confirm("safe", f"Add these {ADDED} lines to #184", [
        "One commit on the branch of #184, on top of 4be1c07, the commit you looked at", "Your name is in it: approved by ops",
        "The merge identity makes it. pi&#39;s own token can&#39;t push this file, before or after", "The checks run again, and then pi goes on in a new run",
        "It merges nothing. At the merge, these lines count as seen by you", "Audited as change-approve, with your name"], "Take it back, until #184 merges", "Approve and apply"), id_="p-wac-preview")
    done = wcard("Applied", banner("ok", "done", "Applied to #184", f'Commit 7c2e9b4 on {code(".github/workflows/test.yml")}, approved by ops at 15:41. pi goes on in a new run once its checks are over.', btn("Take it back", "ghost")) +
                 note("Take it back adds one commit that removes the same lines. After the merge it is gone, and a change back is a change like any other."), id_="p-wac-done", sub="under Changes a person approved, on its task&#39;s page")
    reach = wcard("What it can reach", wt([("The added lines", False), ("What the page says", False)], [
        ["ask for nothing new", "No new secret, no new permission"],
        [f'have {code("permissions:")}', "It may now write to pull requests"],
        [f'name a {code("secrets.")} value', "It reads the secret DEPLOY_KEY"],
        ["start something from outside", "It runs acme-tools/setup@v3, which is not pinned to a commit"],
        [f'are in {code("CODEOWNERS")}', "It changes who has to review web/"],
        [f'are in {code("AGENTS.md")} or {code(".pi/")}', "Every later job of api reads this file"],
        ["are in a file it cannot read this way", "Not checked. Read the lines yourself"]]) +
        note("Worker code reads the lines and says this, never pi. It says what is new in the file, not whether that is wise."), id_="p-wac-reach")
    steps_ = "".join(f'<li class="ch">{sm(g)}<b>{n}</b><small>{d}</small><span>{who}</span></li>' for g, n, d, who in [
        ("edit", "pi proposes", "The lines, and why. The rest of its work is on the branch, and its run has ended.", "pi"),
        ("shield", "It is checked", "It fits the branch, touches protected files alone, and holds no secret of the run.", "pi-dispatch"),
        ("eye", "You see it", "The difference as it stands on the branch now. Decline it or ask for something else, and pi goes on with your words in a new run.", "You"),
        ("git", "It is applied", "After your Confirm: one commit with exactly those lines, before any run starts.", "pi-dispatch"),
        ("running", "Its checks run, then pi goes on", "pi waits for the checks of that commit, two hours at most. Then it goes on in a new run and is told how they ended. Zero touch counts that it asked.", "pi-dispatch"),
        ("pr", "The merge", "As without it: a person&#39;s, or a merge grant&#39;s. These lines count there as seen by a person.", "You")])
    how = wcard("How it travels", f'<ol class="chs chs--plain">{steps_}</ol>' + note("No council votes on one and no rule drafts an answer. How its request is written has the patch and what it can reach, and none of what only a question has."), id_="p-wac-how", sub="and who moves each step on")
    where = wcard("In Needs you", f'<ul class="nys">{need(CHG, "row", solid=True)}</ul><h3 class="wf-h3">As a viewer</h3><ul class="nys">{as_viewer(CHG)}</ul>', id_="p-wac-where", sub="under Approve a change (#1573)")
    states = wcard("In every state", tile_row(
        state_tile("decide", "The file changed first", "Nothing is applied. The new difference stands here, and says what moved.", ""),
        state_tile("run", "It does not fit", "It goes back to pi with the reason. It never reaches you.", ""),
        state_tile("run", "It touches another file", "The same: back to pi. So do a rename, a link and a binary file.", ""),
        state_tile("run", "Ask for something else", "Your words go to pi, and it proposes again.", ""),
        state_tile(None, "Declined", "pi goes on without it, or says that it can&#39;t. Your reason goes with it.", ""),
        state_tile("fix", "The identity can&#39;t push it", "No Workflows permission, or not on this repository: the page says so before you approve. A rule of the branch that stops it is said after. It says how to turn the permission on, and offers the patch to copy.", btn("How to turn on the permission", "ghost", "ext")),
        state_tile("fix", "Nobody can say whether it was applied", "The forge stopped answering while it was put on the branch. pi-dispatch looks again every minute, and Approve looks first.", ""),
        state_tile(None, "A question on the same task", "Its answer would start a run beside this one, so it has no box yet. It says what comes first: this change, its checks, or the run after them.", ""),
        state_tile("fix", "Somebody pushed over it", "The commit is not on the branch any more, so the page no longer says that it stands there, and pi is told.", ""),
        state_tile(None, "A take back that stopped", "The page says why, and Take it back stands there again.", ""),
        state_tile(None, "A file that can be run", "Its name says so, &#8220;can be run as a program&#8221;, and so does the preview: no line shows it.", ""),
        state_tile(None, "A long change", "The first 12 lines, then Show all. Approve is offered once all of it was shown.", ""),
        state_tile(None, "On a read-only console", "The lines and what they reach. No button.", ""),
        state_tile(None, "Another forge", "It works on GitHub. Elsewhere pi hands over the patch in words, as today, until a lab measured that forge.", "")), id_="p-wac-states")
    inner = (head(CHG["title"], f'{ptag("api")} api#183 · its pull request is #184') + ask_ + cols2_(bar, done) + reach + how + where + states)
    return wshell("Tasks", ["Tasks", "api#183"], inner, needs=NEEDS15)


def cols2_(a, b):
    return f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{a}</div><div class="wf-stack">{b}</div></div>'


# ---------------------------------------------------------------- WorkWeek: the week's result (#1572)
WEEKS = [
    # a week's Monday, product, upkeep, the pipeline itself, not sorted, paid dollars a product task, plan use at list price a product task
    ("9 Nov", 2, 1, 0, 0, "$2.40", "$3.30"), ("16 Nov", 4, 1, 0, 0, "$1.90", "$2.80"), ("23 Nov", 4, 1, 1, 0, "$2.20", "$3.10"), ("30 Nov", 3, 1, 3, 1, "$3.70", "$4.80"),
]
KINDS15 = [("product", "Product"), ("upkeep", "Upkeep"), ("self", "The pipeline itself"), ("none", "Not sorted")]


def week_bar(row):
    most, x, out = max(sum(r[1:5]) for r in WEEKS), 0, []
    for (k, _), n in zip(KINDS15, row[1:5]):
        if n:
            w = 100 * n / most
            out.append(f'<rect class="wkr-{k}" x="{x:.2f}%" y="1" width="{w:.2f}%" height="26" rx="6"/><text class="wkr-t-{k}" x="{x + w / 2:.2f}%" y="19" text-anchor="middle">{n}</text>')
            x += w
    said = ", ".join(f"{n} {w.lower()}" for (_, w), n in zip(KINDS15, row[1:5]) if n)
    return f'<svg class="wkr-bar" width="100%" height="28" role="img" aria-label="{said}">{"".join(out)}</svg>'


def week_panel():
    legend = "".join(f'<span><svg width="12" height="12" aria-hidden="true"><rect class="wkr-{k}" x="1" y="1" width="10" height="10" rx="3"/></svg>{w}</span>' for k, w in KINDS15)
    bars = "".join(f'<li><b>{r[0]}</b>{week_bar(r)}<span>{r[5]}<small>paid</small></span><span>{r[6]}<small>on plans</small></span></li>' for r in reversed(WEEKS))
    nums = stats([("Product tasks finished", "3", "4 the week before"), ("Paid for each one", "$3.70", "$2.20 the week before"), ("Plan use for each one", "$4.80", "at list price; $3.10 the week before"),
                  ("The pipeline&#39;s own tasks", "3", "2 came from Fix api issues"), ("Toward The billing launch", "13 of 22", "12 the week before")])
    change = f"""<h3 class="wf-h3">What to change</h3><ul class="wkr-do">
<li><b>Look at Fix api issues</b><small>2 of the pipeline&#39;s 3 own tasks came from it.</small>{btn("Open Fix api issues", "", "chev-r")}</li>
<li><b>Decide the price of exports</b><small>D1 holds 1 task, on the goal&#39;s path.</small>{btn("Decide", "", "flag")}</li></ul>"""
    return wcard("The week", f"""<p class="wq-q">The billing launch moved 1 task.</p>{nums}
<div class="wkr"><div><h3 class="wf-h3">Finished tasks, by what they were for</h3><p class="wkr-key">{legend}</p><ol class="wkr-rows">{bars}</ol></div><div>{change}</div></div>
<p class="wf-sys__l">1 task fits no rule, so it is not sorted and never product. Say what a label means in <a class="link" href="#">api&#39;s settings</a>.</p>""",
                 id_="p-wo-week", sub="api, Mon 30 Nov to Sun 6 Dec", end='<div class="seg" role="group" aria-label="Week"><button type="button" aria-pressed="false">Earlier</button><button type="button" aria-pressed="true">Last week</button><button type="button" aria-pressed="false">This week</button></div>')


def week_states():
    return wcard("The week, in every state", tile_row(
        state_tile(None, "No product task", "No product task finished. No cost for each one is drawn, and the two totals stand in its place.", ""),
        state_tile("fix", "Part of it is missing", "Some runs are past what is kept, or a read failed. The numbers say at least, and which days are missing.", ""),
        state_tile(None, "Nothing is sorted yet", "Every task is not sorted. The panel links to the settings that say which label is which kind.", ""),
        state_tile(None, "No goal", "The sentence says how many product tasks finished. Toward the goal is not drawn.", ""),
        state_tile(None, "This week", "Not over yet: it says so far, and compares nothing.", ""),
        state_tile(None, "As a viewer", "Every number and the bars. What to change and its buttons are an operator&#39;s.", "")), id_="p-wo-week-states")


def learn_panel():
    return wcard("What it learned", f"""{say("Pull requests from Fix api issues that touched <code class='wf-mono'>db/migrations</code> were reverted twice in 30 days.")}
  <p class="wf-sys__l">pi proposes: changes under <code class="wf-mono">db/migrations</code> need a person&#39;s review before the merge gate. It applies to Fix api issues only.</p>
  <p class="wf-sys__l">acme/api: #212 reverted, #198 reverted. It merged 3 pull requests there.</p>
  <div class="tk__acts">{btn("Preview the change", "primary")}{btn("Not now", "ghost")}</div>""", id_="p-wo-learn")


def learn_states():
    return wcard("What it learned, in every state", tile_row(
        state_tile(None, "No pattern", "Nothing went wrong twice in one folder in 30 days. It says what would show here.", ""),
        state_tile(None, "No merge grant", "The pattern stands there without a button: a person merges its work already.", ""),
        state_tile(None, "A person reviews it already", "By its merge grant or this deployment&#39;s own floor. The pattern stays readable.", ""),
        state_tile(None, "Not now", "The pattern is hidden for 30 days, with an Undo.", ""),
        state_tile("fix", "It could not be read", "It says so, and never that there is no pattern.", ""),
        state_tile(None, "As a viewer", "That an operator reads it here, since it names folders of the repositories.", "")), id_="p-wo-learn-states")


def week_page():
    """Two panels of Outcomes, under the runs behind its numbers."""
    return wshell("Runs", ["System", "Runs", "Outcomes"], head("Runs", "Every attempt, what it delivered, and how often it needed a person.") + subtabs(RUNS_TABS_W, "Outcomes", "Runs views") + week_panel() + learn_panel() + week_states() + learn_states())


README_WEEK = rd("Two panels of System > Runs > Outcomes: the week's result, and what the runs taught.",
                 "- **The week** (#1572), for one project and one week, Monday to Sunday: one sentence, the product tasks finished, what each one cost in paid dollars and in plan use, never as one sum, the pipeline's own tasks, and how far the goal moved. Then the last four weeks as bars by what the tasks were for, and at most two things to change, each with a button. Fixed rules pick those from the counts: the automation most of the pipeline's own tasks came from, and the open decision that holds up the most of the goal. A task no rule covers is not sorted, and is never counted as product.\n"
                 "- **What it learned** (#1327): two or more pull requests of one automation that went wrong in one folder within 30 days, and the change that leaves that folder to a person, previewed first. Not now hides it for 30 days.",
                 ["p-wo-week", "p-wo-learn", "p-wo-week-states", "p-wo-learn-states"],
                 "The week's record with each finished task's kind (#1572), the learning loop over the outcome records (#1327).",
                 "The loop closes when a lesson becomes a previewed change. The week is the one number a person can act on.\n\n"
                 "**Moved out of WorkOutcomes on 24 Dec, unchanged**, when #1308 built that page: until #1572 each was a tile there that named its issue.\n\n**Changed for #1572.** What to change names the automation or the decision, and never says what to do about it: counts cannot know that. This week is a third choice.",
                 "**Built (#1572, #1327).** In the console at System > Runs > Outcomes, light and dark. A worker counts each week once and keeps it for a year.")

CSS15 = """
.wkr { display: grid; grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr); gap: 24px; margin: 8px 0 4px; }
.wkr-key { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 8px 0 12px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wkr-key span { display: inline-flex; align-items: center; gap: 6px; }
.wkr-rows { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wkr-rows li { display: grid; grid-template-columns: 60px minmax(0, 1fr) 62px 62px; gap: 12px; align-items: center; font-size: 13px; line-height: 18px; }
.wkr-rows li > span { display: grid; font-weight: 650; text-align: right; font-variant-numeric: tabular-nums; }
.wkr-rows small { color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 400; }
.wkr-bar { display: block; }
.wkr-bar rect { stroke: var(--surface); stroke-width: 2; }
.wkr-product { fill: var(--ok); }
.wkr-upkeep { fill: var(--idle); }
.wkr-self { fill: var(--attention); }
rect.wkr-none, .wkr-bar rect.wkr-none { fill: var(--surface); stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 3 3; }
.wkr-bar text { font-size: 13px; font-weight: 700; }
.wkr-t-product { fill: var(--on-ok); }
.wkr-t-upkeep, .wkr-t-none { fill: var(--ink); }
.wkr-t-self { fill: var(--on-attention); }
.wkr-do { display: grid; gap: 10px; margin: 8px 0 0; padding: 0; list-style: none; }
.wkr-do li { display: grid; gap: 4px; justify-items: start; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 14px; line-height: 20px; }
.wkr-do small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wkr-do .btn { margin-top: 4px; }
@media (max-width: 760px) {
  .wkr { grid-template-columns: minmax(0, 1fr); }
  .wkr-rows li { grid-template-columns: 1fr auto auto; }
  .wkr-rows .wkr-bar { grid-column: 1 / -1; grid-row: 2; }
}
"""

README15 = {
    "WorkApproveChange": rd("A change to a protected file: what it is for, what it can reach, its lines, and one press that applies it to the branch.",
                            "- **One screen**: the question in pi's words, three facts pi-dispatch worked out, the lines, and three answers: Approve and apply, Ask for something else, Decline.\n"
                            "- **What it can reach** says what is new in the file: a permission, a secret, something from outside. A file it cannot read this way says Not checked.\n"
                            "- **Approve and apply** opens a preview, then adds one commit with exactly those lines, with the person's name in it. Take it back works until the merge.\n"
                            "- **How it travels**: pi proposes, it is checked, a person sees it, it is applied, its checks run, pi goes on. It stands under the request in place of How an answer travels. A change that does not fit goes back to pi and never reaches a person.\n"
                            "- **In Needs you**: a row under Approve a change, and what a viewer reads of it.\n"
                            "- **Every state**: the file changed first, it does not fit, another file, something else, declined, no permission, nobody can say whether it was applied, a question on the same task, somebody pushed over it, a take back that stopped, a file that can be run, a long change, a read-only console, another forge.",
                            ["p-wac-ask", "p-wac-preview", "p-wac-done", "p-wac-reach", "p-wac-how", "p-wac-where", "p-wac-states"],
                            "The proposed lines on the branch's head, what they ask for that the file did not have, the commit they make and the audit row (#1571). The list of protected files is the merge grant's floor, with `mergeFloor` once #1315 adds it.",
                            "A person's part is to read a few lines and say yes. Copying a patch and pushing it is a program's work. pi never gets the right to push these files, so the person's yes stays the only way in.\n\n"
                            "**It is a request on a task's page**, not a page of its own, and a row in Needs you. Needs you has no Approve for it: its lines are not there.", PCHG),
}

CARDS15 = [
    ("WorkApproveChange", 2600, 1440, "A change to a protected file, approved and applied in one press", "Approve a change", approve_page, README15["WorkApproveChange"]),
    ("WorkWeek", 1100, 1440, "Outcomes: the week's result, and what it learned", "Outcomes", week_page, README_WEEK),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page, text in CARDS15:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15)
        readme(name, text)
    print("work first, a protected change and the week, written")
