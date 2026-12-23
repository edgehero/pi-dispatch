"""Work first (#1352): where a task is, a machine's disk, and one audit log, 23 Dec.

Cards:
- WorkChain (#1568, with #1569 and #1542): the five steps a task goes through, on its own page: Build, Test, Review, You, Merge.
  Which one it is at, why it came back, and what it says where a step is not needed. It takes the place of the page's line about
  its lane, so the page gains no part.
- WorkDisk (#1422): what fills a machine's disk, what pi-dispatch may remove and what it keeps, and what it does by itself
  before the disk is full. One part of a machine's page (WorkHost).
- WorkAuditLog (#1382): Settings > Audit log with what people did and what the always-on automations did on every machine, in
  one list. The chain vouches for the first alone, and the page says so on each row."""
from gen_work15 import *

PCHAIN = ("**Planned (#1568).** Not built. Today a task's page says its lane in one line, and why it came back stands in its story and "
          "its runs. The two states beside it are #1569's and #1542's.")
PDISK = ("**Planned (#1422).** Not built. Today sandboxes go by age alone, and old job images and build cache are never removed.")

# ---------------------------------------------------------------- WorkChain
# state: (glyph, tone, the word a screen reader hears before the line)
TC = {"done": ("done", "ok", "done"), "now": ("running", "running", "now"), "you": ("parked", "parked", "waits for you"),
      "back": ("rerun", "attention", "sent it back"), "later": ("", "idle", "later"), "skip": ("", "idle", "not needed")}
STEPS = ["Build", "Test", "Review", "You", "Merge"]


def chain(rows, small=False, label="Where it is"):
    """The five steps. rows: (state, what it says), one a step, in order."""
    assert len(rows) == len(STEPS)
    out = []
    for name, (state, text) in zip(STEPS, rows):
        glyph, tone, word = TC[state]
        cur = ' aria-current="step"' if state in ("now", "you") else ""
        out.append(f'<li class="tc__s tc__s--{state} tone-{tone}"{cur}><span class="tc__m">{ic(glyph, "ic ic--sm") if glyph else ""}</span>'
                   f'<b>{name}</b><span class="sr">{word}:</span><small>{text}</small></li>')
    return f'<ol class="tc{" tc--sm" if small else ""}" aria-label="{label}">{"".join(out)}</ol>'


def chain_row(title, text, rows):
    return f'<li><div><b>{title}</b><p>{text}</p></div>{chain(rows, True, title)}</li>'


def chain_page():
    ROUNDS = """<ol class="wq-rounds"><li><time>Round 1</time><span><b>The reviewer found 3 things.</b> No test, a wrong text with a filter, and a button that stays on. $0.42</span></li></ol>"""
    lead = wcard("Where it is", chain([("done", "twice"), ("done", "9 of 9 passed"), ("now", "reads the change, 3m"), ("skip", "nothing to decide"), ("later", "yours, on GitHub")]) +
                 '<p class="tc-why"><b>It came back once.</b> The reviewer found 3 things, and pi fixed them in round 1 of 3. $1.02 of its $6.00 limit.</p>' +
                 fold("Why it came back", ROUNDS, sub="1 round"), id_="p-wtc-chain", sub="PR #529")
    yours = wcard("When a step is yours", chain([("done", "once"), ("done", "9 of 9 passed"), ("done", "found nothing"), ("you", "a protected file"), ("later", "by its merge grant")]) +
                  '<p class="tc-why"><b>It waits for you.</b> A change to a protected file needs a person. It uses no round.</p>' +
                  note("The request stands right under this, as on every task that needs you (WorkTask, WorkApproveChange)."), id_="p-wtc-yours", sub="the same line, with the request under it")
    L, M = ("later", ""), ("later", "yours, on GitHub")
    rows = "".join(chain_row(*r) for r in [
        ("pi builds it", "The first run.", [("now", "step 3 of 5"), L, L, L, M]),
        ("pi has a question", "The question stands under the line. It uses no round.", [("you", "3 questions"), L, L, L, M]),
        ("A test failed", "It goes back to pi, never to you. The same goes for a test that nobody ran.", [("now", "round 1 of 3"), ("back", "2 of 9 failed"), L, L, M]),
        ("The reviewer found something", "Back to pi, for those things alone.", [("now", "round 2 of 3"), ("done", "9 of 9 passed"), ("back", "1 thing"), L, M]),
        ("It waits in line", "It says what for, and since when.", [("now", "in line, 6m"), ("back", "2 of 9 failed"), L, L, M]),
        ("The rounds are used", "You are asked once how it should end (WorkQuestions).", [("done", "4 times"), ("done", "9 of 9 passed"), ("back", "3 things"), ("you", "how should it end?"), M]),
        ("No tests and no review", "A step the repository or the automation does not have is dashed.", [("done", "once"), ("skip", "no checks here"), ("skip", "not switched on"), ("skip", "nothing to decide"), ("you", "yours, on GitHub")]),
        ("Merged", "", [("done", "twice"), ("done", "9 of 9 passed"), ("done", "approved"), ("skip", "nothing to decide"), ("done", "by you, 16:20")]),
        ("Closed without a merge", "", [("done", "4 times"), ("done", "9 of 9 passed"), ("back", "3 things"), ("done", "you closed it"), ("skip", "not merged")])])
    states = wcard("In every state", f'<ul class="tcs">{rows}</ul>', id_="p-wtc-states")
    words = wcard("What each step is", wt([("Step", False), ("What happens there", False), ("When it is dashed", False)], [
        ["<b>Build</b>", "pi changes the code. Each time it goes back here is one round.", "never"],
        ["<b>Test</b>", "the checks of the repository, on the newest commit", "the repository has none"],
        ["<b>Review</b>", "a second agent reads the change and judges it by Done means", "its automation has no review"],
        ["<b>You</b>", "only what a person must decide: a protected file, a gate, how the task should end", "nothing is yours to decide"],
        ["<b>Merge</b>", "you merge on the forge, or its merge grant does", "it was closed instead"]]) +
        note("The board keeps its lanes, and a card there has no chain."), id_="p-wtc-words")
    secret = wcard("An automation that holds a secret",
                   '<div class="seg" role="group" aria-label="Follow-ups"><button type="button" aria-pressed="true">On</button><button type="button" aria-pressed="false">Shadow</button><button type="button" aria-pressed="false">Off</button></div>'
                   '<p class="wf-say"><b>pi starts again without the earlier conversation.</b> A conversation is never saved beside a secret. pi gets the task, Done means, your answers and what failed.</p>' +
                   note("Off until a person switches it on, so nobody pays for it after an upgrade. It counts in the same rounds.") +
                   '<h3 class="wf-h3">On the run&#39;s page</h3>' + say("<b>Started again, without the earlier conversation.</b> Round 1 of 3, for 2 failed checks.", "", None),
                   id_="p-wtc-secret", sub="Follow-ups on its Edit tab (#1569)")
    gone = wcard("Its automation went while it waited", '<div class="tc-one">' + tile_row(
        state_tile("fix", "Its automation was deleted", "This task was in line, so it did not start. Nothing was spent.", btn("Pick another automation", "", "chev-r")),
        state_tile("fix", "Its automation changed", "It was in line under the version of 14:20. It did not start, and nothing was spent.", btn("Start it as it is now", "paid", "rerun"))) + "</div>" +
        note("An edit says before you confirm how many tasks wait in line under the old version."), id_="p-wtc-gone", sub="in Needs you, and on its page (#1542)")
    inner = (head("Empty state when an export is empty", f'{ptag("web")} <span class="tk__ref">web#521</span> · pi has been on it 1h 10m', end=btn("Open on GitHub", "ghost", "globe")) +
             lead + yours + states + words + cols2_(secret, gone))
    return wshell("Tasks", ["Tasks", "web#521"], inner, tab="Tasks")


# ---------------------------------------------------------------- WorkDisk
# (what, uses, may remove, why the rest stays), GB on mini1
# 15% or 30 GB and 5% or 10 GB, whichever is less (#1422, decided 23 December); a hold ends a quarter above its limit, at least 2 GB
TOTAL, OTHER, LOW, STOP, AGAIN = 460, 236, 30, 10, 13
DISK = [("Build cache", 47, 39, "used in the last 3 days"), ("Kept sandboxes", 34, 22, "pinned, or a question is open on it"),
        ("Job images", 29, 17, "an automation names it, or it is the version before"), ("Files of runs", 11, 3, "not 30 days old yet"), ("Valkey", 7, 0, "the queue and its history")]
OURS, MAY = sum(d[1] for d in DISK), sum(d[2] for d in DISK)
FREE = TOTAL - OTHER - OURS
assert LOW == min(round(TOTAL * .15), 30) and STOP == min(round(TOTAL * .05), 10) and AGAIN == round(max(STOP * 1.25, STOP + 2) + .1) and FREE > LOW


def disk_bar(parts, label):
    """parts: (class, GB). Drawn to scale, each with its number in the key under it."""
    x, out = 0, []
    for cls, gb in parts:
        out.append(f'<rect class="wdk-{cls}" x="{x}" y="0" width="{gb}" height="20"/>')
        x += gb
    assert x == TOTAL
    return f'<svg class="wdk-bar" viewBox="0 0 {TOTAL} 20" preserveAspectRatio="none" role="img" aria-label="{label}">{"".join(out)}</svg>'


def disk_key(rows):
    return '<ul class="wdk-key">' + "".join(f'<li><span class="wdk-dot wdk-dot--{c}"></span><b>{gb} GB</b> {t}</li>' for c, gb, t in rows) + "</ul>"


def disk_page():
    keeps = OURS - MAY
    now = wcard("Disk", f'<p class="wdk-n"><b>{FREE} GB free</b> of {TOTAL} GB</p>' +
                disk_bar([("other", OTHER), ("keep", keeps), ("may", MAY), ("free", FREE)], f"{OTHER} GB of other files, {keeps} GB that pi-dispatch keeps, {MAY} GB it may remove, {FREE} GB free") +
                disk_key([("other", OTHER, "other files on this machine"), ("keep", keeps, "pi-dispatch keeps"), ("may", MAY, "pi-dispatch may remove"), ("free", FREE, "free")]) +
                wt([("What", False), ("Uses", True), ("May remove", True), ("Why the rest stays", False)], [[f"<b>{n}</b>", f"{u} GB", f"{m} GB" if m else "nothing", why_] for n, u, m, why_ in DISK]) +
                acts(btn("Free space now", "", "clock")) + note("Docker keeps its images on a disk of its own on a Mac, and that one is measured too."), id_="p-wdk-now", sub="Measured 4m ago")
    bar = wcard("Free space now opens this", confirm("danger", f"Remove about {MAY} GB on mini1", [
        "39 GB of build cache that nothing used for 3 days", "14 sandboxes past their time, the oldest first",
        "6 old job images. The ones your automations name stay, and the version before each", "Files of runs older than 30 days",
        "Pinned sandboxes stay, and so does every one with an open question"], "what was removed is built or pulled again when a job needs it.", f"Remove {MAY} GB", undoable=False), id_="p-wdk-preview")
    row = lambda tone, tag, title, text: f'<li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span></li>'
    alone = wcard("What it does by itself", '<ul class="wq-lines">' + row("ok", f"Above {LOW} GB", "The daily sweep", "Sandboxes and files past their time go, as today.") +
                  row("attention", f"Below {LOW} GB", "It cleans up at once", "15% or 30 GB free, whichever is less. The oldest sandboxes first, then old files, old job images and build cache, a few at a time.") +
                  row("refused", f"Below {STOP} GB", "No new job starts", f"5% or 10 GB free, whichever is less. Running jobs finish. Jobs start again by themselves at {AGAIN} GB.") + "</ul>" +
                  fold("Change when", '<div class="wdk-set">' + "".join(f'<label class="field"><span class="field__l">{l}</span><input class="input" type="number" value="{v}"></label>' for l, v in [
                      ("Clean up below, % free", 15), ("or below, GB free", 30), ("Start no job below, % free", 5), ("or below, GB free", 10), ("Keep build cache, hours", 72)]) + "</div>" + btn("Preview the change", "")), id_="p-wdk-alone")
    states = wcard("In every state", tile_row(
        state_tile("run", "Cleaning up", "21 GB free. 11 GB removed so far, 9 GB to go.", ""),
        state_tile("fix", "No new job starts", "mini1 has 8 GB free. 4 tasks wait, and pi-dispatch is making room. This is one notice, and it goes by itself.", ""),
        state_tile("fix", "Nothing left to remove", "9 GB free, and pi-dispatch removed all it may. Other files on this machine take 404 GB. Free some there.", btn("Check again", "", "doctor")),
        state_tile("fix", "Docker did not answer", "The 2 jobs that ran go back in line once, by themselves. Their tasks say it was the machine.", ""),
        state_tile(None, "Not read", "The disk could not be read 4m ago. It says so, and never that it is full or empty.", ""),
        state_tile(None, "On the other pages", "Fleet shows the free space of each machine. Home says one line, only when jobs stopped.", ""),
        state_tile(None, "As a viewer", "The numbers. No button.", "")), id_="p-wdk-states")
    inner = head("mini1", "Mac mini, the console&#39;s host · local", end=btn("Run the doctor", "", "doctor")) + views(["Overview", "Settings"], "Overview", "Machine views") + now + cols2_(bar, alone) + states
    return wshell("Fleet", ["System", "Fleet", "mini1"], inner)


# ---------------------------------------------------------------- WorkAuditLog
PAUD = ("**Planned (#1382).** Not built. Today this page reads the console's own log alone. What an always-on automation did stands on its own "
        "page, and only in a console on its machine.")
CHAIN = lambda n: f'<span class="wal-by wal-by--chain">{sm("chain")}the chain, row {n}</span>'
KEPT = lambda h: f'<span class="wal-by">{sm("fleet")}{h}</span>'
AUDIT = [
    ("15:33", "triage", "auto", "read api#171, through its worker", KEPT("mini2")),
    ("15:31", "ops", "", 'sent triage a message', CHAIN("4,812")),
    ("15:20", "triage", "auto", '<a class="link" href="#">sent ops-desk a message</a>. It waits', KEPT("mini2")),
    ("15:18", "ops-desk", "auto", "stopped: 5 failures in 10 minutes", KEPT("mini1")),
    ("14:52", "triage", "auto", "started segment 42", KEPT("mini2")),
    ("14:51", "ops", "", "restarted triage", CHAIN("4,811")),
    ("14:20", "ops", "", "saved the automation Fix billing issues", CHAIN("4,810")),
    ("13:39", "triage", "auto", "was refused billing#270: its entry does not read acme/billing", KEPT("mini2")),
    ("12:02", "docs-bot", "auto", "got a new forge token, for one hour", KEPT("build3")),
]


def audit_page():
    who = lambda n, k: f'{sm("bolt")} {n}' if k else f"{person(n[:2])} {n}"
    log = wcard("Audit log", '<div class="wal-bar"><div class="seg" role="group" aria-label="Whose rows"><button type="button" aria-pressed="true">Everything</button><button type="button" aria-pressed="false">People</button>'
                '<button type="button" aria-pressed="false">Always-on</button></div></div>' +
                '<p class="wf-say"><b>The chain holds</b> for the 4,812 rows of this console. What an always-on automation did is its machine&#39;s own record, and the chain does not vouch for it.</p>' +
                wt([("When", False), ("Who", False), ("What", False), ("Kept by", False)], [[w, f'<span class="wal-who">{who(n, k)}</span>', f'<span class="wal-what">{t}</span>', by] for w, n, k, t, by in AUDIT]) +
                fold("More filters", note("Who, role, action, outcome and machine. A filter stays in the address, as today."), sub="who, role, action, outcome, machine") +
                acts(btn("Older", "ghost")), id_="p-wal-log", sub="newest first, from every machine", end='<a class="link" href="#">Export</a>',
                help_=("Audit log", "Every write, sign-in and refusal in this console, and what each always-on automation started, stopped, sent, answered and read. It holds names and times, never the words of a message or an issue.", "docs/console.md"))
    li_ = "".join(f'<li><time>{t}</time><span><b>{b}</b> {s}</span></li>' for t, b, s in [
        ("09:12", "triage sent it.", "Kept by mini2."), ("09:12", "ops-desk got it.", "Kept by mini1."), ("09:14", "ops-desk answered.", "Kept by mini1."), ("09:14", "triage got the answer.", "Kept by mini2.")])
    message = wcard("A message, from start to end", f'<ol class="wq-rounds">{li_}</ol>' +
                    note("The words are not here. The log keeps their sha256, and they stand on the Messages tab of both.") + acts(btn("Open it in Messages", "", "comment")), id_="p-wal-message", sub="triage to ops-desk, 8 Dec")
    own = wcard("On the automation&#39;s own page", wt([("At", False), ("What", False)], [["15:33", "read api#171"], ["15:20", "sent ops-desk a message"], ["14:52", "started segment 42"]]) +
                note("History, More, Audit: the same rows, now in any console and not only on mini2.") + acts(btn("All in the audit log", "ghost", "chev-r")), id_="p-wal-own", sub="triage")
    states = wcard("In every state", tile_row(
        state_tile("fix", "A machine is silent", "build3 last wrote 2 hours ago. Its rows up to 13:40 are here, and the page says so above the list.", ""),
        state_tile(None, "A machine is older", "mini1 runs an older release, which sends no rows. The page names it, and its own page has them.", ""),
        state_tile("fix", "The chain is broken", "As today: from which row, and which line to look at. The rows of the machines still show.", ""),
        state_tile(None, "Older than 35 days", "A machine&#39;s rows stay here for 35 days. The machine keeps them longer, for the automation&#39;s page there.", ""),
        state_tile(None, "Nothing matches", "No row for this filter, with one press to clear it.", ""),
        state_tile(None, "Export", "Both, and each row says who kept it.", ""),
        state_tile(None, "As a viewer", "No audit log, as today.", "")), id_="p-wal-states")
    inner = (head("Settings", "Every write, and what the always-on automations did.") +
             f'<div class="st">{setnav("Audit log")}<div class="wf-stack">{log}{cols2_(message, own)}{states}</div></div>')
    return wshell("Settings", ["System", "Settings", "Audit log"], inner)


CSS16 = """
.tc { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 6px 0 0; padding: 0; list-style: none; }
.tc__s { position: relative; display: grid; gap: 2px; align-content: start; min-width: 0; padding: 42px 12px 0 0; }
.tc__s:not(:last-child)::before { content: ""; position: absolute; top: 15px; left: 40px; right: 8px; height: 2px; background: var(--line); }
.tc__m { position: absolute; top: 0; left: 0; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--tone-tint); color: var(--tone-ink); }
.tc__s b { font-size: 15px; line-height: 21px; }
.tc__s small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.tc__s--now .tc__m, .tc__s--you .tc__m { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--tone); }
.tc__s--now small, .tc__s--you small, .tc__s--back small { color: var(--ink); font-weight: 600; }
.tc__s--later .tc__m { background: var(--surface); box-shadow: inset 0 0 0 2px var(--line-strong); }
.tc__s--skip .tc__m { background: var(--surface); border: 2px dashed var(--line-strong); }
.tc__s--later b, .tc__s--skip b { color: var(--ink-muted); }
.tc--sm .tc__s { padding-top: 30px; }
.tc--sm .tc__s:not(:last-child)::before { top: 10px; left: 28px; }
.tc--sm .tc__m { width: 22px; height: 22px; }
.tc--sm .tc__s b { font-size: 13px; line-height: 18px; }
.tc--sm .tc__s small { font-size: 12px; line-height: 16px; }
.tc-why { margin: 18px 0 12px; font-size: 14px; line-height: 20px; color: var(--ink-muted); }
.tc-why b { color: var(--ink); }
.tcs { margin: 0; padding: 0; list-style: none; }
.tcs > li { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 12px 32px; padding: 18px 0; border-top: 1px solid var(--line); }
.tcs > li:first-child { border-top: 0; padding-top: 4px; }
.tcs > li > div b { font-size: 15px; line-height: 21px; }
.tcs > li > div p { margin: 2px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wal-bar { margin: 0 0 12px; }
.wal-who { display: inline-flex; gap: 6px; align-items: center; white-space: nowrap; }
.wal-what { display: block; min-width: 210px; }
.wal-by { display: inline-flex; gap: 6px; align-items: center; color: var(--ink-muted); white-space: nowrap; }
.wal-by--chain { color: var(--ok-ink); }
.tc-one .stts { grid-template-columns: minmax(0, 1fr); }
.wdk-n { margin: 0 0 12px; font-size: 15px; line-height: 24px; color: var(--ink-muted); }
.wdk-n b { color: var(--ink); font-size: 26px; line-height: 32px; font-weight: 750; }
.wdk-bar { display: block; width: 100%; height: 20px; border-radius: 6px; box-shadow: 0 0 0 1px var(--line-strong); }
.wdk-other { fill: var(--idle); }
.wdk-keep { fill: var(--parked); }
.wdk-may { fill: var(--parked-tint); }
.wdk-free { fill: var(--surface); }
.wdk-key { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 12px 0 18px; padding: 0; list-style: none; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wdk-key b { color: var(--ink); }
.wdk-key li { display: flex; gap: 6px; align-items: center; }
.wdk-dot { flex: none; width: 12px; height: 12px; border-radius: 4px; }
.wdk-dot--other { background: var(--idle); }
.wdk-dot--keep { background: var(--parked); }
.wdk-dot--may { background: var(--parked-tint); box-shadow: inset 0 0 0 1px var(--parked); }
.wdk-dot--free { box-shadow: inset 0 0 0 1px var(--line-strong); }
.wdk-set { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 0 0 12px; }
@media (max-width: 760px) {
  .tc, .tc--sm { grid-template-columns: minmax(0, 1fr); }
  .tc__s, .tc--sm .tc__s { grid-template-columns: 76px minmax(0, 1fr); gap: 0 8px; align-items: baseline; min-height: 48px; padding: 5px 0 12px 46px; }
  .tc--sm .tc__s { min-height: 38px; padding: 2px 0 10px 36px; }
  .tc__s:not(:last-child)::before { top: 38px; bottom: 6px; left: 15px; right: auto; width: 2px; height: auto; }
  .tc--sm .tc__s:not(:last-child)::before { top: 28px; bottom: 5px; left: 10px; }
  .tcs > li { grid-template-columns: minmax(0, 1fr); }
}
"""

README16 = {
    "WorkChain": rd("Where a task is, on its own page: Build, Test, Review, You, Merge, and why it came back.",
                    "- **One line of five steps**, first on a task's page, in place of the line about its lane. Each step says one short thing: done, now, waits for you, sent it back, later, or dashed where nothing in it is needed.\n"
                    "- **Why it came back** is one sentence under it, with the rounds and what the task cost. The rounds themselves are folded.\n"
                    "- **You** is a step of its own and nearly always dashed. It lights up for a protected file, a gate, or how the task should end. A question stands at the step it came from.\n"
                    "- **A failed or missing test goes back to pi**, never to a person.\n"
                    "- **When something is yours**, the request stands right under the line, as on every task today.\n"
                    "- **An automation that holds a secret** (#1569): follow-ups go in a new run, without the earlier conversation. Off until a person switches it on. The run says so.\n"
                    "- **Its automation went while it waited** (#1542): the task did not start, nothing was spent, and one button starts it again.\n"
                    "- **Every state**: pi builds it, pi has a question, a test failed, the reviewer found something, in line, the rounds are used, no tests and no review, merged, closed.",
                    ["p-wtc-chain", "p-wtc-yours", "p-wtc-states", "p-wtc-words", "p-wtc-secret", "p-wtc-gone"],
                    "The work record of the item: its runs, the checks and the review of the newest commit, its rounds, the merge gate's word and what waits for a person (#1568). Whether a job's automation is still the one that queued it (#1542).",
                    "A task that came back said so in four places: its lane, its story, its runs and its request. One line says where it is and one sentence why.\n\n"
                    "**It adds no part to the page.** It replaces the lane's line of WorkTask, and #1568 builds it there. A viewer reads the same steps and counts, and no finding. On a phone the steps stand under each other.", PCHAIN),
    "WorkDisk": rd("A machine's disk: what fills it, what pi-dispatch may remove, and what it does by itself before the disk is full.",
                   "- **How much is free** leads, with one bar to scale: other files, what pi-dispatch keeps, what it may remove, and free.\n"
                   "- **A table** says for each kind what it uses, what may go, and why the rest stays.\n"
                   "- **Free space now** opens a preview that names what goes. It has no undo: what is needed again is built or pulled again.\n"
                   "- **What it does by itself**: the daily sweep, cleaning up at once below 15% or 30 GB free, and no new job below 5% or 10 GB, whichever is less for each disk. Jobs start again by themselves a quarter above that, at least 2 GB. The numbers can be changed.\n"
                   "- **Every state**: cleaning up, no new job starts, nothing left to remove, Docker did not answer, not read, on the other pages, as a viewer.",
                   ["p-wdk-now", "p-wdk-preview", "p-wdk-alone", "p-wdk-states"],
                   "Each machine's free space where pi-dispatch writes and where Docker does, the split by kind with what may go, and whether it holds new jobs back (#1422).",
                   "A full disk stopped a machine for two hours, and most of what filled it was old job images and build cache that nothing used. A person should hear of it only when pi-dispatch has nothing left to remove.\n\n"
                   "**It is one part of a machine's page**, not a page of its own: it goes into WorkHost, under Room, when #1361 or #1422 builds it.", PDISK),
    "WorkAuditLog": rd("Settings > Audit log: what people did and what the always-on automations did, on every machine, in one list.",
                       "- **One list, newest first**: when, who, what, and who kept the row. Everything, People (agent tokens among them), or Always-on.\n"
                       "- **Kept by** says it on each row: the console's chain with the row's number, or the machine. The chain vouches for its own rows alone, and one sentence above the list says so.\n"
                       "- **A message, from start to end**: sent, delivered, answered, each with its machine. The words are never in the log.\n"
                       "- **On the automation's own page** the same rows show in any console, not only on its machine.\n"
                       "- **Every state**: a machine is silent, a machine is older, the chain is broken, older than 35 days, nothing matches, Export, as a viewer.",
                       ["p-wal-log", "p-wal-message", "p-wal-own", "p-wal-states"],
                       "The console's own hash-chained log, and a copy of each worker's resident audit rows with their machine, for 35 days (#1382). Ids, names, times and digests, never a text.",
                       "Who told this automation what was in two files on two machines, and this page answered half of it. One list answers it, and does not claim more for a row than its chain can.\n\n"
                       "**35 days is a proposal**, the time a message is kept. The issue only asks for a bound.", PAUD),
}

CARDS16 = [
    ("WorkChain", 2200, 1440, "Where a task is: Build, Test, Review, You, Merge, and why it came back", "Where a task is", chain_page),
    ("WorkDisk", 1700, 1440, "A machine's disk: what fills it, what may go, and what happens before it is full", "mini1, Disk", disk_page),
    ("WorkAuditLog", 1500, 1440, "The audit log: people and always-on automations, from every machine, in one list", "Settings, Audit log", audit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS16:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16)
        readme(name, README16[name])
    print("work first, a task's steps, a machine's disk and the audit log, written")
