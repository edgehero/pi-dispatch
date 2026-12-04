"""Model pool checks (#1108): tell the operator a random pool's candidate cannot run before a real job draws it.

Today the first sign is a job that draws the candidate and ends after one call (#1106: an OpenRouter workspace budget
was spent). Two checks, one line per candidate on the Models page and in doctor:
- free where the provider has a read for it: OpenRouter's key read names the budget that applies, its spend and reset;
- otherwise a paid check a person starts: one minimal main-model call per candidate, the way a job reaches the model.

One card, ModelPoolChecks: the pools with their check lines, the paid check's preview, doctor's lines, and every state a
check line takes."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def line(tone, icon, text):
    return f'<span class="pc-st tone-{tone}">{ic(icon, "ic ic--sm")}<span>{text}</span></span>'


def doc_check(level, cid, said, fix):
    tone, icon, word = {"failing": ("failed", "failed", "Failing"), "warning": ("attention", "attention", "Warning"),
                        "info": ("idle", "info", "Not checked")}[level]
    return f"""<li class="pc-chk tone-{tone}">
  <span class="badge tone-{tone}">{ic(icon)}{word}</span><span class="code">{cid}</span>
  <span class="pc-chk__said">{said}</span>
  <span class="pc-chk__fix"><b>Fix:</b> {fix}</span>
</li>"""


# The pools: row 3 as on ModelsScreen, row 6 the pool that holds the OpenRouter candidate.
SPENT = "Cannot run: the workspace budget is spent, $50.00 of $50.00, resets 1 Nov, 00:00 UTC"
POOLS = [
    ("Row 3", "triage", [
        ("anthropic/claude-haiku-4-5", "idle", "info", "Not checked", "anthropic has no free read."),
        ("openai/gpt-5", "ok", "done", "Answered one call", "Paid check on mini1, 7 Oct, 09:12 UTC, $0.0004."),
    ]),
    ("Row 6", "deliver", [
        ("anthropic/claude-opus-5-5", "idle", "info", "Not checked", "anthropic has no free read."),
        ("openrouter/deepseek/deepseek-chat", "failed", "failed", SPENT,
         "Free key read by doctor on mini1, 15:27 UTC."),
    ]),
]


def pools_card():
    body = ['<p class="pc-lead">Each candidate is checked before a run draws it. Where the provider has a free read, doctor makes it on every run with the worker\'s own key. Otherwise a candidate stays <b>Not checked</b> until you start a paid check: one short call to each.</p>']
    for row, flow, cands in POOLS:
        rows = []
        for model, tone, icon, state, how in cands:
            rows.append(((f"row--{tone}" if tone in ("failed", "attention") else ""),
                         [(code(model), "pc-model"), (line(tone, icon, state), "pc-state"), (how, "pc-how")]))
        body.append(f"""<div class="pc-pool">
  <div class="pc-pool__h"><a class="link" href="#">{row}</a><span class="muted">flow</span><b>{flow}</b><span class="muted">· random, {len(cands)} candidates</span>
    <span class="pc-pool__act">{btn(f"Check {row.lower()}", "paid", "spend")}</span></div>
  {table([("Candidate", ""), ("Check", ""), ("How it was checked", "")], rows, caption=f"{row} pool candidates", stack=True)}
</div>""")
    body.append('<p class="pc-foot">A check tells you; it never takes a candidate out of the pool, which only the triggers file changes. A run that draws a spent candidate still ends after one call, and the pool skips it while it cools down (#1106).</p>')
    return card("Random model pools", "".join(body), sub="checked before a run draws them", id_="p-model-pools")


def paid_card():
    form = f"""<form class="pc-form" aria-label="Check row 6's pool">
  <div class="field"><label for="pc-cap">Cap per call</label><input id="pc-cap" class="input input--code" value="" placeholder="blank: least"><p class="field__hint">Blank: the least that admits every candidate, which the preview names.</p></div>
</form>"""
    prev = confirm("paid", "Check row 6's pool: 1 call, to anthropic/claude-opus-5-5 (at most $0.05152)", [
        f"{code('openrouter/deepseek/deepseek-chat')} is left out: its free key read already says: Cannot run: the workspace budget is spent.",
        "Each runs on whichever host picks it up, as a job of row 6 would be, and reaches its model the way that job does: the job image, the job's egress, and the key resolved as a job resolves it, run.secrets first, then the worker's own.",
        "Each waits for a free job slot, like a run, and holds it for the seconds the call takes.",
        "Each holds <b>$0.06</b> in each dollar window that applies until it settles; a one-word answer costs a fraction of a cent.",
        "Each result replaces that candidate's line on Models. A check never takes a candidate out of the pool, and a failed call cools nothing down.",
        "Audited as <b>model-pool-check</b>.",
    ], "none: a call that ran is metered", "Check for up to $0.06")
    return card("Check a pool", form + f'<div class="pc-gap">{prev}</div>', sub="paid, preview open", id_="p-model-pool-check")


def doctor_card():
    checks = "".join([
        doc_check("failing", "models.key-read", f"Row 6 pool: {code('openrouter/deepseek/deepseek-chat')} cannot run. OpenRouter says the workspace budget for {code('OPENROUTER_API_KEY')} is spent: $50.00 of $50.00, resets 1 Nov, 00:00 UTC.",
                  "Raise the budget at OpenRouter, or take the candidate out of the pool in the triggers file; until then a run that draws it ends after one call."),
        doc_check("info", "models.15", f"Random pool candidates with no free read: {code('anthropic/claude-haiku-4-5')} and {code('anthropic/claude-opus-5-5')}.",
                  "Check them from Models, or here with the command below, one short paid call each."),
    ])
    body = f"""<div class="pc-doc__h"><b>mini1</b><span class="card__sub">15:27 UTC, version 4.3.1</span></div>
<ul class="pc-chks">{checks}</ul>
<p class="pc-foot">The free read runs on every doctor run and costs nothing. The command makes paid calls:</p>
{cmd("pi-dispatch doctor --check-pools --cap-usd 0.06")}"""
    return card("Doctor", body, sub="model pool lines", id_="p-model-pool-doctor")


STATES = [
    ("ok", "done", "Can run", "Can run: the workspace budget has $37.60 of $50.00 left, resets 1 Nov, 00:00 UTC", "The free read found room."),
    ("attention", "attention", "Little room", "$1.20 of $50.00 left: less than one job cap ($2.00), resets 1 Nov, 00:00 UTC", "The free read found less than the cap a run of this trigger holds."),
    ("failed", "failed", "Budget spent", SPENT, "The free read found nothing left."),
    ("failed", "failed", "Key refused", "Cannot run: OpenRouter refused the key", "The free read was refused for the key itself."),
    ("ok", "done", "Answered", "Answered one call", "A paid check passed; how it was checked says where, when and its cost."),
    ("failed", "failed", "Call failed", f"Cannot run: the check call ended {code('provider-auth-refused')}", "A paid check failed; the worker's own reason, as a job record names it."),
    ("idle", "info", "Not checked", "Not checked: anthropic has no free read", "No free read exists and no paid check has run."),
    ("attention", "attention", "Key from run.secrets", f"Not checked: {code('OPENROUTER_API_KEY')} comes from run.secrets", "Doctor reads only the worker's own keys. A paid check resolves it as a job does."),
    ("attention", "clock", "Old result", "Read on 1 Dec, 15:27 UTC, so it may no longer hold", "A free read older than two of its host's doctor runs, as Fleet marks a stale doctor result; a paid one older than two days."),
]


def states_card():
    rows = [((f"row--{t}" if t in ("failed", "attention") else ""),
             [(f"<b>{name}</b>", "pc-sname"), (line(t, i, text), "pc-state"), (when, "pc-how")]) for t, i, name, text, when in STATES]
    return card("How a check line reads", table([("State", ""), ("The line", ""), ("When", "")], rows, caption="Check line states", stack=True),
                sub="every state, one line each", id_="p-model-pool-states", flush=True)


def page():
    problem = '<section id="p-model-problems" data-panel>' + banner(
        "failed", "failed", "A pool candidate cannot run",
        f"{code('openrouter/deepseek/deepseek-chat')}: {SPENT}. A run of <a class=\"link\" href=\"#\">Row 6</a> that draws it ends after one call.",
        act=None) + '</section>'
    inner = (problem + f'<div class="cols pc-layout"><div class="stack">{pools_card()}</div><div class="stack">{paid_card()}</div></div>'
             + doctor_card() + states_card())
    return shell("Models", inner, "Models", sub="Which model each role runs, what it falls back to, and which pool candidates can run.",
                 end='<span class="card__sub">Drawn at 15:39 UTC, not live</span>' + btn("Reload", "ghost", "rerun", sm=False), live="off")


CSS = COMMON_CSS + """
.pc-layout { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
.pc-lead { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.pc-lead b { color: var(--ink); }
.pc-foot { margin-top: 12px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.pc-pool { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--line); }
.pc-pool__h { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; margin-bottom: 8px; font-size: 14px; }
.pc-pool__act { margin-left: auto; }
.pc-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.pc-st .ic { margin-top: 2px; flex: none; }
.pc-st > span { min-width: 0; overflow-wrap: anywhere; }
.pc-how { font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.pc-model .code, .pc-st .code, .pc-chk .code, .confirm__list .code, .banner .code { white-space: normal; overflow-wrap: anywhere; }
.pc-form { display: grid; grid-template-columns: minmax(0, 1fr) 120px; gap: var(--space-3); }
.pc-form .select, .pc-form .input { width: 100%; min-width: 0; }
.pc-gap { margin-top: var(--space-4); }
.pc-doc__h { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 8px; font-size: 14px; }
.pc-chks { display: grid; gap: 4px; }
.pc-chk { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 4px 10px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13px; }
.pc-chk > .code { font-size: 12px; color: var(--ink-muted); }
.pc-chk__said { min-width: 0; }
.pc-chk__fix { grid-column: 1 / -1; color: var(--ink-muted); font-size: 12px; }
.pc-chk__fix b { color: var(--ink); }
#p-model-pool-doctor .cmd { margin-top: 8px; }
#p-model-pool-states .pc-sname { white-space: nowrap; }
#p-model-pools .tbl { table-layout: fixed; }
#p-model-pools th:nth-child(1) { width: 38%; }
#p-model-pools th:nth-child(2) { width: 27%; }
#p-model-pool-states .tbl { table-layout: fixed; }
#p-model-pool-states th:nth-child(1) { width: 18%; }
#p-model-pool-states th:nth-child(2) { width: 44%; }
@media (max-width: 1100px) { .pc-layout { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .pc-pool__act { margin-left: 0; width: 100%; }
  .pc-form { grid-template-columns: minmax(0, 1fr); }
  .pc-chk { grid-template-columns: auto minmax(0, 1fr); }
  .pc-chk__said { grid-column: 1 / -1; }
  #p-model-pool-states .pc-sname { white-space: normal; }
  #p-model-pools .tbl--stack tr, #p-model-pool-states .tbl--stack tr { grid-template-columns: minmax(0, 1fr); gap: 6px; }
  #p-model-pools .tbl--stack tr { padding-inline: 0; }
  #p-model-pools .tbl--stack td[data-l]::before, #p-model-pool-states .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; line-height: 16px; }
  .banner .banner__act { width: 100%; }
}
"""

README = {
"ModelPoolChecks": """Models tells you, before a run draws it, that a random pool's candidate cannot run. Today the first sign is a real job that draws it and ends after one call (#1106: an OpenRouter workspace budget was spent).

**How a person uses it.**
- **The banner** names a candidate that cannot run, the rows whose runs would draw it (each a link to its trigger), and until when.
- **Random model pools.** One line per candidate under each pool, with how it was checked and when. The lines are as on ModelsScreen's Random model pools, with the check added.
- **Two checks:**
  - *Free.* Where the provider answers a key read without a model call. OpenRouter's `GET /api/v1/key` names the budget that applies to the key (its own or the workspace's), with limit, spend, what is left and the reset. Doctor makes it on every run, so it costs nothing.
  - *Paid.* For any other candidate: one call of at most 16 output tokens per candidate, started by a person from Check row N or with `pi-dispatch doctor --check-pools --cap-usd <amount>`, behind a paid preview. It runs where the row's jobs run (its run.worker, else whichever host picks it up) and reaches the model the way such a job does: the job image, its egress, and the key resolved as a job resolves it. A candidate a current free read already speaks for is left out. The preview names each call's most possible cost: the runner bounds even a short call by its 8,192-token allowance, so a dear model needs a few cents. A blank cap is the least that admits every candidate.
- **Doctor** writes the same lines: a failing `models.key-read` for a key whose candidates cannot run, with the fix, and one line naming the candidates no free read speaks for, with the command that checks them.
- **How a check line reads.** Nine states, one line each: can run, little room (less than one job cap left), budget spent, key refused, answered, call failed, not checked, key from run.secrets, and an old result.

**Panels.** `p-model-problems`, `p-model-pools`, `p-model-pool-check`, `p-model-pool-doctor`, `p-model-pool-states`.

**The server provides.**
- Per pool candidate: its provider, where its key comes from (the worker's own environment or a run.secrets name; never a value).
- The latest free read: limit, spend, left and reset, with the host and time it was read.
- The latest paid check: outcome, the worker's reason when it failed, its cost, host and time.
- Doctor's model pool checks per host.
- For a paid check: the candidates it would call with each one's bound, those left out and why, the per-call cap, the windows it holds against, where it runs and a 5-minute ticket.

**Who sees what.** Viewers and agents read every line. Only an operator on a writable console sees Check row N and the preview. Starting a paid check is a person's action: an agent token can read the lines but cannot start one.

**Why it works this way.**
- A check informs and changes nothing. The pool is the reviewed triggers file; the fix is the person's.
- The paid check resolves keys as a job does, so a pass means a job's call would pass, and a key that only a job can resolve is still checked.
- Since #1106 a spending-limit refusal during a job cools the model down and the pool skips it. This card is about knowing earlier, not about the job's outcome.

**Decided (2026-12-04).**
- A check never takes a candidate out of the pool, and a failed call writes no cooldown.
- Doctor makes the free read directly, on every run, with the worker's own keys; a run.secrets key needs the paid check.
- The paid check is a console action and a doctor flag, `pi-dispatch doctor --check-pools --cap-usd <cap>`, one call per candidate.
- A candidate a current free read speaks for is left out of the paid check.
- Little room is less than the job cap a run of that trigger holds.
- Built by #1108: the cap is each candidate's own bound, not a flat $0.05; the check runs where the row's jobs run, not on a host the person picks; the doctor and paid-check card is the console's slot preview and doctor's own output.

**Fixture note.** Rows 3 and 6, their pools, the keys, the budget amounts and reset, the check times and costs, and the derived doctor id `models.15` are sample data. The $0.05152 bound is claude-opus-5-5's at the pinned pi's rates, and $0.06 the cap a blank field gives it. Row 3's pool is as on ModelsScreen. mini1's doctor version is as on Fleet.
""",
}

if __name__ == "__main__":
    write("ModelPoolChecks", card_marker("Spend", 1900, 1440, "Random pool candidates checked before a run draws them: a free key read where the provider has one, a paid one-call check otherwise, and doctor's lines"),
          "Models, pool checks", page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("pool check cards written")
