"""Merge grants per trigger (#834), as built: shadow mode, where the gate records "would merge" or why not and a person
still merges, and merge mode, where the worker merges with a merge identity once every condition holds.

One card: RunMergeGate, a run's merge gate against its exact head commit: each condition, a merged run, and every
outcome the gate can record. A trigger's grant was TriggerMergeGrant's, whose page is WorkAutomation's Merging tab now
(#1359), and its card went with it."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="mg-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


HEAD = "7e2c19a"


# ---------------------------------------------------------------- RunMergeGate
GATE = [
    ("ok", "done", "The trigger grants it", "trigger 8, held by the trigger now"),
    ("ok", "done", "Who started it", "a schedule: its task is the file&#39;s"),
    ("ok", "done", "The run finished clean", "completed, with its flow"),
    ("ok", "done", "The pull request is the run&#39;s", "opened by this worker, on the default branch"),
    ("ok", "done", "Every file is inside its paths", "3 files, 41 lines, all inside docs/**"),
    ("ok", "done", "A second agent reviewed it", f"{code('gh-5e7a')}, flow review, read only: approved, for {code(HEAD)}"),
    ("ok", "done", "The checks passed", f"every check on {code(HEAD)}, required or not"),
    ("ok", "done", "The switch is off", "PI_MERGE_GATE is not set"),
    ("ok", "done", "The merge identity", "set up, and installed on acme/web"),
    ("ok", "done", "GitHub merged it", f"merged at the judged commit {code(HEAD)}"),
]

OUTCOMES = [
    ("ok", "done", "Merged", "Every condition held in merge mode: the worker approved the head and merged it at that head."),
    ("idle", "eye", "Would merge", "Every condition held in shadow mode: a person merges, and the gate reads back whether they did."),
    ("attention", "attention", "Left: a file off its paths", "file-off-paths: 1 file outside docs/**"),
    ("attention", "attention", "Left: on the floor", "floor: package.json changed"),
    ("attention", "attention", "Left: the review", "review-rejected, or review-missing: no verdict for this head"),
    ("attention", "attention", "Left: not clean", "job-not-clean: completed without its flow"),
    ("attention", "attention", "Left: checks", "checks-failed, or checks-pending past the grant&#39;s wait"),
    ("attention", "attention", "Left: the branch", "branch-not-ready: no approving review, stale approvals kept, no checks named, or code owners"),
    ("attention", "attention", "Left: no merge identity", "merge-identity-missing: none set up, or jobs not on a GitHub App"),
    ("attention", "attention", "Left: GitHub refused", "merge-refused, its approval taken back; or head-moved"),
    ("attention", "attention", "Left: grant changed", "grant-changed: the trigger no longer grants this run"),
    ("attention", "attention", "Left: not known", "unknown: the forge did not answer; never a merge"),
    ("idle", "pause", "Left: stopped", "stop-switch: PI_MERGE_GATE=off on this worker"),
]


def run_page():
    rows = "".join(f'<li class="mg-c">{line(t, g, n)}<span>{w}</span></li>' for t, g, n, w in GATE)
    out = banner("ok", "done", "Merged by the gate, with the merge identity",
                 f"Every condition held for {HEAD} in merge mode. The worker approved that commit and merged it at that commit.", small=True)
    gate = card("Merge gate", f'<ul class="mg-cs">{rows}</ul><div class="mg-gap">{out}</div>', sub=f"against head {HEAD}, checked 03:24 UTC", id_="p-run-merge")
    other = banner("attention", "attention", "Left for a person: package.json is on the floor",
                   "gh-a2d8, last night: 4 files, one of them package.json. Shadow or not, this pull request waits for a person.", small=True)
    oth = card("The same gate, another night", other, id_="p-run-merge-left")
    outs = table([("Outcome", ""), ("Its reason word, on the record and in the audit", "")],
                 [((f"row--{t}" if t == "attention" else ""), [(line(t, g, n), "mg-oname"), (w, "")]) for t, g, n, w in OUTCOMES],
                 caption="Merge gate outcomes", stack=True)
    allouts = card("What the gate can record", outs + '<p class="mg-foot mg-pad">Reason words only, never pull request text. Anything unknown leaves the pull request for a person.</p>',
                   flush=True, id_="p-run-merge-outcomes")
    facts_ = card("Run", facts([("Job", code("gh-d0c5")), ("Target", '<a class="link" href="#">acme/web#512</a>, opened by the run'),
                               ("Trigger", "8, cron 03:00, flow tidy-docs"), ("Outcome", badge("completed")), ("Head", code(HEAD))], 1), id_="p-run")
    inner = f'<div class="cols mg-two"><div class="stack">{gate}{oth}</div><div class="stack">{facts_}</div></div>' + allouts
    return shell("Runs", inner, "Run gh-d0c5", sub="tidy-docs on acme/web, 03:00 UTC: fixed 3 broken links.", back="Runs")


CSS = COMMON_CSS + """
.mg-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.mg-st .ic { margin-top: 2px; flex: none; }
.mg-st > span { min-width: 0; overflow-wrap: anywhere; }
.mg-two { grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); }
.mg-lead { display: inline-flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.mg-act { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 14px; }
.mg-gap { margin-top: 12px; }
.mg-foot { margin-top: 10px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.mg-pad { padding: 0 var(--space-5) var(--space-4); }
.mg-floor, .mg-checks { display: grid; gap: 8px; }
.mg-floor li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; font-size: 13px; line-height: 19px; }
.mg-floor .ic { margin-top: 2px; color: var(--ink-muted); }
.mg-cs { display: grid; gap: 6px; }
.mg-c { display: grid; grid-template-columns: minmax(0, 260px) minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.mg-oname { white-space: nowrap; }
#p-trigger-merge .code, #p-run-merge .code, .confirm__list .code, #p-run .code { white-space: normal; overflow-wrap: anywhere; }
#p-trigger-merge .fact { grid-template-columns: 110px minmax(0, 1fr); }
#p-trigger-merge-edit .diff__b > span { white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 1100px) { .mg-two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .mg-c { grid-template-columns: minmax(0, 1fr); }
  .mg-oname { white-space: normal; }
  #p-run-merge-outcomes .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-run-merge-outcomes .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

README = {
"RunMergeGate": """A run's merge gate (#834) against its exact head commit: each condition, a merged run, and every outcome it can record.

**How a person uses it.**
- **Merge gate**: each condition with what it found: the grant, who started it, a clean finish, the pull request, the files against the paths and the floor, the second agent's review of this commit, the checks, the switch, and in merge mode the merge identity and what GitHub answered.
- **The outcome**: *Merged by the gate, with the merge identity* in merge mode; in shadow mode *Would merge. Left for a person*, and the gate reads back whether a person merged.
- **The same gate, another night**: left for a person because package.json is on the floor.
- **What the gate can record**: merged, would merge, and each way it leaves a pull request for a person, with its reason word.

**Panels.** `p-run-merge`, `p-run-merge-left`, `p-run`, `p-run-merge-outcomes`.

**The server provides.** The gate's record on the run: the head commit, each condition's result, the review's verdict, the outcome and its reason word, the merge commit when it merged, and whether a person merged.

**Who sees what.** Viewers and operators read the gate. Reason words only, never pull request text.

**Why it works this way.** The approve and the merge live in one file of the worker, the only exception to the rule that the harness never merges. A step replayed after a merge reads the merged decision first, so nothing merges twice.

**Fixture note.** gh-d0c5, gh-5e7a, gh-a2d8, acme/web#512, the head commit and the counts are sample data.
""",
}

if __name__ == "__main__":
    write("RunMergeGate", card_marker("Runs", 1300, 1440, "A run's merge gate against its head commit: each condition, merged, would merge, or why not"),
          "Run gh-d0c5, merge gate", run_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("merge gate cards written")
