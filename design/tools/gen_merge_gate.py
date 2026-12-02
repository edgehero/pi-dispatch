"""Delegated merging per trigger (#834), drawn in shadow mode, the issue's step 2: the gate runs and records "would merge"
or why not, and a person still merges. It holds no credential and calls no merge API.

Two cards, both waiting on #834's decisions and its amendment of CONST-MERGE-NEVER-AUTOMATIC:
- TriggerMergeGrant: a trigger's grant (paths, limits, review flow), the floor no grant overrides, what the branch must
  require, the merge identity, and the person-only preview that writes it.
- RunMergeGate: a run's merge gate against its exact head commit: each condition, the outcome in shadow mode, and every
  outcome the gate can record."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="mg-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


HEAD = "7e2c19a"
FLOOR = [".pi/, .agents/, AGENTS.md and CLAUDE.md: what every later job loads", "CI files: .github/workflows/**",
         "Manifests and lockfiles: package.json, package-lock.json and their kind", "Renames, symlinks and submodule changes"]


# ---------------------------------------------------------------- TriggerMergeGrant
def grant_page():
    grant = facts([
        ("Mode", line("idle", "eye", "Shadow: records what it would do; a person still merges")),
        ("Started by", line("ok", "done", "cron, with its task from the file: no stranger&#39;s text")),
        ("Paths", f"{code('docs/**')}, read from the forge, never from the job"),
        ("Limits", "10 files, 300 lines"),
        ("Reviewed by", f"flow {code('review')}, read only, on the exact head commit"),
        ("Merges with", "the merge identity on build3, which never enters a job"),
    ], 1)
    p_grant = card("Automatic merging", grant + f'<div class="mg-act">{btn("Edit the grant", "", "edit")}{btn("Withdraw it", "danger", "minus")}</div>',
                   sub="granted by ops, 6 Oct", id_="p-trigger-merge")
    floor = card("Never merged, whatever the paths say", '<ul class="mg-floor">' + "".join(f"<li>{sm('shield')}<span>{f}</span></li>" for f in FLOOR) + "</ul>"
                 + '<p class="mg-foot">A change touching any of these is left for a person, with the reason named.</p>', sub="the floor", id_="p-trigger-merge-floor")
    branch = card("What the branch must require", f"""<ul class="mg-checks">
  <li>{line('ok', 'done', '1 approving review, which only the merge identity gives')}</li>
  <li>{line('ok', 'done', 'Required checks pass on the head commit')}</li>
  <li>{line('ok', 'done', 'A job&#39;s token cannot approve its own pull request')}</li>
</ul><p class="mg-foot">Doctor on build3 read acme/web&#39;s main 2h ago. What it cannot read back, it says.</p>""", id_="p-trigger-merge-branch")
    warn = banner("attention", "attention", "Another repository: acme/api&#39;s main requires 0 approving reviews",
                  "A job&#39;s token can merge its own green pull request there today, grant or not. A grant for acme/api is refused until main requires one approving review.", small=True)
    pv = confirm("danger", "Grant automatic merging to trigger 8, in shadow mode", [
        "<b>Shadow mode</b>: the gate records would merge or why not on each run. Nothing merges; a person still does.",
        f"Paths {code('docs/**')}, at most 10 files and 300 lines; reviewed by flow review.",
        "Only cron runs of this trigger qualify. The floor applies whatever the paths say.",
        "A person only: no tool can write this, and nothing in a repository can.",
        "Audited as <b>merge-grant</b>.",
    ], "Withdraw the grant", "Confirm: grant in shadow mode")
    d = diff("triggers.json, row 8", [("ctx", '"run": { "kind": "github", "flow": "tidy-docs", "task": "fix broken links in the docs",'),
                                      ("add", '  "autoMerge": { "paths": ["docs/**"], "maxFiles": 10, "maxLines": 300, "reviewFlow": "review" } }')])
    p_edit = card("Grant it", d + f'<div class="mg-gap">{pv}</div>', sub="preview open", id_="p-trigger-merge-edit")
    off = card("Turning shadow off", f'<p>{line("attention", "attention", "Waits for a decision (#834, decision 4)")}</p>'
               '<p class="mg-foot">How many decisions, with what agreement with a person, before a trigger may merge for real. Until then Turn shadow off is not offered.</p>',
               id_="p-trigger-merge-off")
    inner = (f'<div class="cols mg-two"><div class="stack">{p_grant}{p_edit}</div><div class="stack">{floor}{branch}{warn}{off}</div></div>')
    sub = f'<span class="mg-lead">{sm("clock")}cron <span class="code">0 3 * * *</span><span class="muted">→ flow</span><b>tidy-docs</b><span class="muted">on acme/web · row 8</span></span>'
    return shell("Triggers", inner, "Trigger 8", sub=sub, back="Triggers")


# ---------------------------------------------------------------- RunMergeGate
GATE = [
    ("ok", "done", "A person granted it", "trigger 8, in triggers.json"),
    ("ok", "done", "No stranger&#39;s text started it", "cron, task from the file"),
    ("ok", "done", "Every file is on its paths", "3 files, 41 lines, all in docs/**; none on the floor"),
    ("ok", "done", "A second agent reviewed this commit", f"{code('gh-5e7a')}, flow review, read only: approve, for {code(HEAD)}"),
    ("ok", "done", "The job finished clean", "completed, with its flow, no failed extension"),
    ("ok", "done", "Required checks pass", f"3 of 3, on {code(HEAD)}"),
    ("ok", "done", "The stop switch is off", "fleet running; merging on for this deployment"),
]

OUTCOMES = [
    ("ok", "done", "Would merge", "Every condition held. In shadow mode a person merges; on, the worker asks the forge."),
    ("attention", "attention", "Left: a file off its paths", "file-off-paths: 1 file outside docs/**"),
    ("attention", "attention", "Left: on the floor", "floor: package.json changed"),
    ("attention", "attention", "Left: review voided", "review-voided: a push after the review changed the head"),
    ("attention", "attention", "Left: not clean", "job-not-clean: completed without its flow"),
    ("attention", "attention", "Left: checks", "checks-failed, or checks-pending past the gate's wait"),
    ("attention", "attention", "Left: grant changed", "grant-changed: the trigger changed after the job was queued"),
    ("attention", "attention", "Left: not known", "unknown: the forge did not answer; never a merge"),
    ("idle", "pause", "Left: stopped", "stop-switch: the fleet is paused, or merging is off"),
]


def run_page():
    rows = "".join(f'<li class="mg-c">{line(t, g, n)}<span>{w}</span></li>' for t, g, n, w in GATE)
    out = banner("idle", "eye", "Would merge. Left for a person: shadow mode",
                 f"Every condition held for {HEAD}. Merge it yourself on the forge if you agree; the gate records whether you did.", small=True)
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

ASSUMED = """**Assumed until decided** (#834's decisions, with its recommendations):
1. Only `cron` jobs with a task from the file qualify.
2. Manifests and lockfiles are on the floor, so dependency bumps never qualify.
3. A separate merge identity on the host, which no job holds, gives the one approving review.
4. Shadow mode first; turning it off waits for the bar decision 4 sets, so the card offers no way to do it.

Nothing here is built, and nothing changes until #834 amends `CONST-MERGE-NEVER-AUTOMATIC`."""

README = {
"TriggerMergeGrant": f"""A trigger's grant of automatic merging (#834), in shadow mode: what it allows, what it never allows, what the branch must require, and the person-only preview that writes it.

**How a person uses it.**
- **Automatic merging**: the mode (shadow), whether its runs qualify (cron, task from the file), its paths, file and line limits, the review flow, and the merge identity that stays on the host. Edit the grant and Withdraw it, both previewed.
- **Grant it**: the triggers file diff and a danger preview. A person only: no tool can write it, and nothing in a repository can.
- **Never merged, whatever the paths say**: the floor.
- **What the branch must require**, as doctor read it back, and a warning for another repository whose main requires no approving review, where a grant is refused.
- **Turning shadow off** waits for #834's decision 4 and is not offered.

**Panels.** `p-trigger-merge`, `p-trigger-merge-edit`, `p-trigger-merge-floor`, `p-trigger-merge-branch`, `p-trigger-merge-off`.

**The server provides.** The trigger's `run.autoMerge`, whether its kind qualifies, doctor's read-back of the branch's protection, the merge identity's presence on the host (never its secret), and the preview's diff and ticket.

**Who sees what.** Operators see Edit and Withdraw. Viewers read the grant and its floor. An agent token reads the grant and cannot set it (`TOOL_PROOF_FIELDS`, a person-only mark).

**Why it works this way.** A job's token can merge wherever the branch lets the worker merge, so merging needs something a job never holds: one approving review that only the host's merge identity gives, from deterministic worker code. No model approves anything; the person who wrote the grant is accountable for its rule.

{ASSUMED}

**Fixture note.** Trigger 8, its task, paths and limits are #834's example. acme/web's protection, acme/api's 0 approvals (as #834 found for this repository's own main), ops and the date are sample data.
""",
"RunMergeGate": f"""A run's merge gate (#834) against its exact head commit, in shadow mode: each condition, what it would do, and every outcome it can record.

**How a person uses it.**
- **Merge gate**: seven conditions, each with what it found: the grant, who started it, the files against the paths and the floor, the second agent's review of this commit, a clean finish, the required checks, and the stop switch.
- **The outcome**, in shadow mode: *Would merge. Left for a person*. The person merges on the forge if they agree; the gate records whether they did, which is how shadow mode measures agreement.
- **The same gate, another night**: left for a person because package.json is on the floor.
- **What the gate can record**: would merge, and each way it leaves a pull request for a person, with its reason word.

**Panels.** `p-run-merge`, `p-run-merge-left`, `p-run`, `p-run-merge-outcomes`.

**The server provides.** The gate's record on the run: the head commit, each condition's result, the review job and its structured verdict, the outcome and its reason word, and whether a person merged.

**Who sees what.** Viewers and operators read the gate. Reason words only, never pull request text.

**Why it works this way.** Shadow mode holds no credential and calls no merge API, so it needs no exception to the rule, and it shows how often the gate agrees with a person before anything is switched on.

{ASSUMED}

**Fixture note.** gh-d0c5, gh-5e7a, gh-a2d8, acme/web#512, the head commit and the counts are sample data.
""",
}

if __name__ == "__main__":
    write("TriggerMergeGrant", card_marker("Triggers", 1300, 1440, "A trigger's grant of automatic merging in shadow mode: its paths and limits, the floor, the branch it needs, and its preview"),
          "Trigger 8, automatic merging", grant_page(), CSS)
    write("RunMergeGate", card_marker("Runs", 1300, 1440, "A run's merge gate against its head commit in shadow mode: each condition, would merge or why not"),
          "Run gh-d0c5, merge gate", run_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("merge gate cards written")
