"""Work first (#1352): Home's decisions and the three kinds, a protected change, and the week's result, 22 Dec.

Cards:
- WorkDecisions (#1573): Home with the decisions a goal waits for first, and Needs you as Decide, Do and Approve a change.
  WorkHome and WorkNeedsYou are built and stay as built until #1573 moves these parts into them.
- WorkApproveChange (#1571): a change to a protected file: what it is for, what it can reach, its lines, and Approve and apply.
- WorkOutcomes (#1308, #1327, #1572), moved here from gen_work3.py: the week's result stands first on it."""
from gen_work14 import *

PDEC = ("**Planned (#1573).** Not built. Today Home lists every request in one row of kinds, and a decision that stands only in a "
        "project's roadmap document shows nowhere. Decided by the owner on 22 Dec.")
PCHG = ("**Built by #1571**, on a task's page and in Needs you (`admin/src/console/protected-change-part.mjs`), and off on every forge until its push was measured on "
        "github.com. Decided by the owner on 22 Dec: pi-dispatch applies it after a person's Confirm. Until a forge is on, pi asks a person to copy a patch, as before.")
NEEDS15 = NEEDS + 1   # Home's ten, and the protected change, a kind that exists from #1571


# ---------------------------------------------------------------- WorkDecisions
DECISIONS = [
    # id, name, what is said under it
    ("D1", "Price of exports", "Suggested: Free until March"),
    ("D3", "Support in the first week", "Yours to decide"),
    ("D4", "Refunds", "Suggested: By hand at first"),
    ("D2", "Old invoices", "Suggested: Start clean"),
]
DECIDE, DO = ("ask", "decide"), ("todo", "fix")


def dec_pick(name, rows, pick):
    return '<div class="wq-opts" role="radiogroup" aria-label="Decisions">' + "".join(
        f'<label class="wq-opt"><input class="sr" type="radio" name="{name}" value="{d}"{" checked" if i == pick else ""}><span class="wq-key wdc-id">{d}</span>'
        f'<span><b>{t}</b><small>{s}</small></span></label>' for i, (d, t, s) in enumerate(rows)) + "</div>"


def dec_answers(name, rows, pick):
    return '<div class="wq-opts" role="radiogroup" aria-label="Your answer">' + "".join(
        f'<label class="wq-opt wdc-ans"><input class="sr" type="radio" name="{name}" value="{i}"{" checked" if i == pick else ""}>'
        f'<span><b>{t}</b>{"<em>roadmap suggests</em>" if sug else ""}<small>{s}</small></span></label>' for i, (t, s, sug) in enumerate(rows)) + "</div>"


def decisions_page():
    items = sorted(T["you"] + HOME_MORE, key=lambda t: ({"blocking": 0, "high": 1}.get(t.get("prio"), 2), -minutes(t["since"])))
    decide, do = [t for t in items if t["mk"] in DECIDE], [t for t in items if t["mk"] in DO]
    assert len(decide) + len(do) + 1 == NEEDS15
    goal = wcard("The billing launch waits for you", f"""<div class="wq-pair">
<div class="wdc-list">{dec_pick("wdc-d", DECISIONS, 0)}<a class="link" href="#">Show 2 more</a></div>
<div class="wq-why"><h3 class="wq-q">Charge for exports at launch, or later?</h3><p>Free until March asks no new terms of a customer. Charging at once needs a price page and a notice first.</p>
{dec_answers("wdc-a", [("Free until March", "The launch goes out without a price page", True), ("Charge from day one", "The price page joins the launch", False), ("Type your own", "Or ask for more", False)], 0)}
<dl><div><dt>Unblocks</dt><dd><a class="link" href="#">billing#270</a> Exports page for the launch, on the path to 15 Jan</dd></div><div><dt>From</dt><dd>billing&#39;s roadmap, this morning. Its words, not pi-dispatch&#39;s</dd></div></dl>
<div class="ny__acts">{btn("Decide", "answer", "flag")}<span class="ny__after">Starts no run and spends nothing.</span></div></div></div>""",
                 id_="p-wdc-goal", sub="6 decisions, the one that holds up the most first", end='<a class="link" href="#">Roadmap</a>')
    seg = (f'<div class="seg wdc-seg" role="group" aria-label="Kind"><button type="button" aria-pressed="true">Decide {len(decide)}</button>'
           f'<button type="button" aria-pressed="false">Do {len(do)}</button><button type="button" aria-pressed="false">Approve a change 1</button></div>')
    rows = "".join(you_row(t, solid=(i == 0)) for i, t in enumerate(decide[:2]))
    needs = wcard("Needs you", f'{seg}<ul class="nys">{rows}</ul><p class="wq-hold wdc-test">{sm("running")}<span><b>2 tasks wait for a test.</b> pi runs those itself, so they are not in your count.</span></p>',
                  id_="p-wdc-needs", sub=f"{NEEDS15} requests, 2 of {len(decide)} to decide shown", end='<a class="link" href="#">All on Tasks</a>')
    kinds = wcard("What goes where", wt([("Kind", False), ("What belongs there", False), ("Its button", False)], [
        ["<b>Decide</b>", "A question, an approval, a raise of a limit, a roadmap&#39;s proposed change, a merge left to you, How should this task end?", "Decide, or the choices"],
        ["<b>Do</b>", "A To do, a setup problem, a job that failed for good, a sign-in, a machine", "Mark as done, or its fix"],
        ["<b>Approve a change</b>", "A change to a protected file (#1571)", "See the change"],
        ["Not here", "A test nobody ran. It goes back to pi and counts as a round. A test only a person can do is a To do.", ""]]) +
        note("Every request of today keeps a place. The marks and the order inside a kind stay as they are."), id_="p-wdc-kinds")
    answered = wcard("Decided", banner("ok", "done", "D1 is decided: free until March", 'By ops, 15:41. Every later job of api, web and billing gets it as a settled answer, and so does the next roadmap update. <a class="link" href="#">Audit row 53</a>.', btn("Undo", "ghost")) +
                     wt([("", False), ("Decision", False), ("Answer", False), ("Who and when", False)], [
                         [mark("ready"), "D1 Price of exports", "Free until March", "ops, now"], [mark("decide"), "D3 Support in the first week", "open", "since 8 Dec"],
                         [mark("decide"), "D4 Refunds", "open", "since 5 Dec"], [mark("ready"), "D0 Which customers first", "The 12 in the pilot", "sam, 2 Dec"]]) +
                     note("The same list stands on the project&#39;s Roadmap, under What waits for you."), id_="p-wdc-decided", sub="after you decide, on Home and on the roadmap")
    source = wcard("Where they come from", '<p class="wf-say">The roadmap automation reads them from the repository&#39;s own document, and writes them in its update. pi-dispatch checks the shape.</p>' +
                   yaml_block('<span class="sk-hl">"decisions": [{\n  "id": "D1",\n  "question": "Charge for exports at launch, or later?",\n  "why": "Free until March asks no new terms.",\n  "choices": ["Free until March", "Charge from day one"],\n  "suggested": "Free until March",\n  "unblocks": ["github:acme/billing#270"]\n}]</span>', "A decision in a roadmap update") +
                   note("One line each for the question and the reason, 2 to 4 choices. An update that breaks a rule is refused whole, as for any other part of it."), id_="p-wdc-source", sub="billing&#39;s roadmap, this morning&#39;s update")
    states = wcard("In every state", tile_row(
        state_tile("ready", "None open", "The card is not drawn. Home starts with Needs you.", ""),
        state_tile("decide", "No suggestion", "It says Yours to decide, and nothing is picked. Decide waits for a choice.", ""),
        state_tile(None, "Left out of an update", "An update&#39;s list is the whole list. One it leaves out goes, with a line under What changed.", ""),
        state_tile("decide", "Asked again", "A decided one comes back only when the update names the fact that changed. It says which.", ""),
        state_tile("fix", "Not read", "Home says that it could not read the decisions, never that there are none.", ""),
        state_tile(None, "As a viewer", "The billing launch waits for 6 decisions. No question, no choices.", ""),
        state_tile(None, "On a read-only console", "The question, why and what it unblocks. No choice and no button.", ""),
        state_tile(None, "A project&#39;s council", "It never settles one of these.", "")), id_="p-wdc-states")
    inner = (head("Good afternoon, ops", f"The billing launch waits for 6 decisions. {NEEDS15} more things need you, and pi is working on 3 tasks.") + goal + needs +
             f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{kinds}</div><div class="wf-stack">{source}</div></div>' + answered + states)
    return wshell("Home", ["Home"], inner, needs=NEEDS15)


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
        ("edit", "pi proposes", "The lines, and why. The rest of its work is on the branch.", "pi"),
        ("shield", "It is checked", "It fits the branch, touches protected files alone, and holds no secret.", "pi-dispatch"),
        ("eye", "You see it", "The difference as it stands on the branch now.", "You"),
        ("git", "It is applied", "One commit, with exactly those lines.", "pi-dispatch"),
        ("running", "pi goes on", "Once the checks have passed.", "pi"),
        ("pr", "The merge", "As without it: a person&#39;s, or a merge grant&#39;s.", "You")])
    how = wcard("How it travels", f'<ol class="chs chs--plain">{steps_}</ol>', id_="p-wac-how", sub="and who moves each step on")
    where = wcard("In Needs you", f'<ul class="nys">{need(CHG, "row", solid=True)}</ul><h3 class="wf-h3">As a viewer</h3><ul class="nys">{as_viewer(CHG)}</ul>', id_="p-wac-where", sub="under Approve a change (#1573)")
    states = wcard("In every state", tile_row(
        state_tile("decide", "The file changed first", "Nothing is applied. The new difference stands here, and says what moved.", ""),
        state_tile("run", "It does not fit", "It goes back to pi with the reason. It never reaches you.", ""),
        state_tile("run", "It touches another file", "The same: back to pi. So do a rename, a link and a binary file.", ""),
        state_tile("run", "Ask for something else", "Your words go to pi, and it proposes again.", ""),
        state_tile(None, "Declined", "pi goes on without it, or says that it can&#39;t. Your reason goes with it.", ""),
        state_tile("fix", "The identity can&#39;t push it", "It has no Workflows permission, is not on this repository, or a rule of the branch stops it. The page says how to turn the permission on, and offers the patch to copy.", btn("How to turn on the permission", "ghost", "ext")),
        state_tile("fix", "Nobody can say whether it was applied", "The forge stopped answering while it was put on the branch. pi-dispatch looks again every minute, and Approve looks first.", ""),
        state_tile(None, "A question on the same task", "Its answer would start a run beside this one, so it has no box yet. It says what comes first: this change, its checks, or the run after them.", ""),
        state_tile("fix", "Somebody pushed over it", "The commit is not on the branch any more, so the page no longer says that it stands there, and pi is told.", ""),
        state_tile(None, "A take back that stopped", "The page says why, and Take it back stands there again.", ""),
        state_tile(None, "A file that can be run", "Its name says so, &#8220;can be run as a program&#8221;, and so does the preview: no line shows it.", ""),
        state_tile(None, "A long change", "The first 12 lines, then Show all. Approve is offered once all of it was shown.", ""),
        state_tile(None, "On a read-only console", "The lines and what they reach. No button.", ""),
        state_tile(None, "Another forge", "Each forge is off until a lab measured it, GitHub first. Until then pi hands over the patch in words, as today.", "")), id_="p-wac-states")
    inner = (head(CHG["title"], f'{ptag("api")} api#183 · its pull request is #184') + ask_ + cols2_(bar, done) + reach + how + where + states)
    return wshell("Tasks", ["Tasks", "api#183"], inner, needs=NEEDS15)


def cols2_(a, b):
    return f'<div class="wf-cols wf-cols--even"><div class="wf-stack">{a}</div><div class="wf-stack">{b}</div></div>'


# ---------------------------------------------------------------- WorkOutcomes: the week's result (#1572)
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
                  ("The pipeline&#39;s own tasks", "3", "2 were tests that failed after a merge"), ("Toward the launch", "13 of 22", "12 the week before")])
    change = f"""<h3 class="wf-h3">What to change</h3><ul class="wkr-do">
<li><b>Run the export tests before the merge</b><small>2 of the pipeline&#39;s 3 tasks came from testing after it, in Fix api issues.</small>{btn("Open Fix api issues", "", "chev-r")}</li>
<li><b>Decide the price of exports</b><small>D1 holds billing#270, on the launch&#39;s path.</small>{btn("Decide", "", "flag")}</li></ul>"""
    return wcard("The week", f"""<p class="wq-q">The billing launch moved 1 task.</p>{nums}
<div class="wkr"><div><h3 class="wf-h3">Finished tasks, by what they were for</h3><p class="wkr-key">{legend}</p><ol class="wkr-rows">{bars}</ol></div><div>{change}</div></div>
<p class="wf-sys__l">The two costs are every job of api that week, the pipeline&#39;s own too, divided by the product tasks. Paid dollars and plan use are never one sum. 1 task fits no rule of <a class="link" href="#">api&#39;s settings</a>, so it is not sorted.</p>""",
                 id_="p-wo-week", sub="api, Mon 30 Nov to Sun 6 Dec", end='<div class="seg" role="group" aria-label="Week"><button type="button" aria-pressed="false">Earlier</button><button type="button" aria-pressed="true">Last week</button></div>')


def week_states():
    return wcard("The week, in every state", tile_row(
        state_tile(None, "No product task", "No product task finished. No cost for each one is drawn, and the two totals stand in its place.", ""),
        state_tile("fix", "Part of it is missing", "Some runs are past what is kept, or a read failed. The numbers say at least, and which days are missing.", ""),
        state_tile(None, "Nothing is sorted yet", "Every task is not sorted. The panel links to the settings that say which label is which kind.", ""),
        state_tile(None, "No goal", "The sentence says how many product tasks finished. Toward the goal is not drawn.", ""),
        state_tile(None, "This week", "Not over yet: it says so far, and compares nothing.", ""),
        state_tile(None, "As a viewer", "Every number and the bars. What to change and its buttons are an operator&#39;s.", "")), id_="p-wo-week-states")


CSS15 = """
.wdc-list { display: grid; flex: 1 1 280px; gap: 12px; align-content: start; min-width: 0; }
.wdc-list > .link, .wdc-seg { justify-self: start; }
.wq-key.wdc-id { width: 32px; }
.wq-why .wq-opts { flex: none; }
.wq-why .wdc-ans { background: var(--surface); }
.wq-why .wdc-ans:has(:checked) { background: var(--parked-tint); }
.wdc-test { align-items: center; }
.wdc-test .ic { margin: 0; color: var(--running-ink); }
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
    "WorkDecisions": rd("Home with the decisions a goal waits for first, and Needs you in three kinds: Decide, Do and Approve a change.",
                        "- **The decisions a goal waits for** stand first, with a count of their own. The one that holds up the most leads; four show and the rest unfold. The open one says its question, why, its choices, what the roadmap suggests and what it unblocks.\n"
                        "- **A suggestion is not an answer.** It is picked first, and counts once a person presses Decide. One with no suggestion has nothing picked.\n"
                        "- **Needs you** has a tab a kind, each with its count. The rows are WorkNeedsYou's, in its order.\n"
                        "- **A missing test is never here.** One line says how many tasks wait for a test, outside the count.\n"
                        "- **What goes where**: every kind of today, and the one of the three it belongs to.\n"
                        "- **Decided**: who, when, what it reaches, and Undo. The list stands on the project's Roadmap too.\n"
                        "- **Where they come from**: the roadmap update's `decisions`, beside its `waitsFor`.\n"
                        "- **Every state**: none open, no suggestion, left out of an update, asked again, not read, as a viewer, on a read-only console, with a council.",
                        ["p-wdc-goal", "p-wdc-needs", "p-wdc-kinds", "p-wdc-decided", "p-wdc-source", "p-wdc-states"],
                        "The open decisions of each project's last roadmap update with what each unblocks, their answers with who and when, each request's kind, and how many tasks wait for a test (#1573).",
                        "A launch waited for decisions that stood in a document, while the list of what needs a person was full of things that were not decisions. The two swap places.\n\n"
                        "**Its parts move into built cards.** WorkHome and WorkNeedsYou are built, so they stay as built. #1573 moves these panels into them, and into WorkRoadmap's What waits for you, and this card then goes.\n\n"
                        "**Eleven, not ten.** The sidebar and the count hold one more than Home's: the protected change of WorkApproveChange.", PDEC),
    "WorkApproveChange": rd("A change to a protected file: what it is for, what it can reach, its lines, and one press that applies it to the branch.",
                            "- **One screen**: the question in pi's words, three facts pi-dispatch worked out, the lines, and three answers: Approve and apply, Ask for something else, Decline.\n"
                            "- **What it can reach** says what is new in the file: a permission, a secret, something from outside. A file it cannot read this way says Not checked.\n"
                            "- **Approve and apply** opens a preview, then adds one commit with exactly those lines, with the person's name in it. Take it back works until the merge.\n"
                            "- **How it travels**: pi proposes, it is checked, a person sees it, it is applied, pi goes on. A change that does not fit goes back to pi and never reaches a person.\n"
                            "- **In Needs you**: a row under Approve a change, and what a viewer reads of it.\n"
                            "- **Every state**: the file changed first, it does not fit, another file, something else, declined, no permission, nobody can say whether it was applied, a question on the same task, somebody pushed over it, a take back that stopped, a file that can be run, a long change, a read-only console, another forge.",
                            ["p-wac-ask", "p-wac-preview", "p-wac-done", "p-wac-reach", "p-wac-how", "p-wac-where", "p-wac-states"],
                            "The proposed lines on the branch's head, what they ask for that the file did not have, the commit they make and the audit row (#1571). The list of protected files is the merge grant's floor, with `mergeFloor` once #1315 adds it.",
                            "A person's part is to read a few lines and say yes. Copying a patch and pushing it is a program's work. pi never gets the right to push these files, so the person's yes stays the only way in.\n\n"
                            "**It is a request on a task's page**, not a page of its own, and a row in Needs you. Needs you has no Approve for it: its lines are not there.", PCHG),
}

CARDS15 = [
    ("WorkDecisions", 2600, 1440, "Home: the decisions a goal waits for, and Needs you in three kinds", "Home, decisions first", decisions_page, README15["WorkDecisions"]),
    ("WorkApproveChange", 2600, 1440, "A change to a protected file, approved and applied in one press", "Approve a change", approve_page, README15["WorkApproveChange"]),
    ("WorkOutcomes", 1700, 1440, "Outcomes: the week's result, what each attempt delivered, goals, what it learned", "Outcomes", lambda: outcomes_page(week_panel(), week_states()), README3["WorkOutcomes"]),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page, text in CARDS15:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15)
        readme(name, text)
    print("work first, decisions, a protected change and the week, written")
