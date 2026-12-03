"""The dispatcher's first build and its durable workflows: what #1097 and #789 add to the proposed Dispatchers tab.

- DispatcherShadow (#1097): infra-dispatch in shadow mode. Its first input is the watch sources; one fresh decision
  container per admitted event through the watch decision path; its own day counts held before each paid call; and a
  journal where a provider's response id proves a paid decision was answered and every decision without one stays
  uncertain. It starts no job and proposes nothing yet.
- DispatcherWorkflow (#789): an LLM dispatcher's workflow that waits for a time or an event between fresh, budgeted
  step jobs: its steps, what it waits for, its totals against its limits, and Pause, Resume and Cancel. Its checkpoint
  is model-written, so its text is never shown."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_triggers import tabs as trigger_tabs


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="de-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


def meter(label, n, cap, val):
    pct = n / cap
    tone = "ok" if pct < .8 else ("attention" if pct < 1 else "failed")
    return (f'<p class="de-m"><span>{label}</span>{pbar(pct, tone, f"{label}: {val}", 8)}<b>{val}</b></p>')


MODEL = "openrouter/typesafe/jev-1.13"

# ---------------------------------------------------------------- DispatcherShadow (#1097)
JOURNAL = [
    ("15:24", "prod-logs · new fingerprint payments/HTTPError/capture", "needs_watch_rule", "yes 0.81", "propose a watch rule payments-5xx",
     ("ok", "done", "answered (gen-…7c1e)"), "$0.00003"),
    ("15:20", "prod-logs · checkout TimeoutError, 412 events", "", "", "nothing: the watch rule's cooldown held it", ("idle", "minus", "no call"), ""),
    ("15:12", "prod-logs · checkout TimeoutError, a new burst", "act", "investigate 0.74", "start triage-incident, read-only",
     ("ok", "done", "answered (gen-…19a4)"), "$0.00003"),
    ("14:58", "prod-logs · worker OOMKilled on billing", "act", "no answer in 20s", "nothing",
     ("attention", "attention", "uncertain: no response id"), "$0.00004 held"),
    ("13:41", "prod-logs · checkout TimeoutError, cleared", "act", "ignore 0.95", "nothing", ("ok", "done", "answered (gen-…b302)"), "$0.00002"),
]

INPUTS = [("ok", "done", "prod-logs", "a watch source, as Watch reads it (#735)"),
          ("idle", "clock", "aws-cloudwatch", "waits for OQ-055"),
          ("idle", "clock", "deploys", "waits for OQ-055"),
          ("idle", "clock", "acme/web, acme/api changes", "waits for OQ-055")]


def shadow_page():
    banner_ = banner("idle", "eye", "Shadow mode",
                     "It reads its watch sources, decides each admitted event in a fresh decision container, and writes each decision to its journal. "
                     "It starts no job and proposes nothing: the journal says what it would have done. Starting jobs comes in a later step.")
    kpis = f"""<div class="cards-4">
{card('Events admitted', '<p class="kpi"><b>42</b><span>today</span></p><p class="de-kp">of 2,310 read from prod-logs; the watch rule admitted 42</p>', id_="p-de-events")}
{card('Decisions', '<p class="kpi"><b>38</b><span>of 200 a day</span></p><p class="de-kp">4 held by a cooldown before any call</p>', id_="p-de-decisions")}
{card('Answered', '<p class="kpi"><b>37</b><span>with a response id</span></p><p class="de-kp">1 uncertain: no response id</p>', id_="p-de-answered")}
{card('Would have', '<p class="kpi"><b>3</b><span>jobs started</span></p><p class="de-kp">and 1 watch rule proposed, in shadow</p>', id_="p-de-would")}
</div>"""
    inp = card("What it reads", '<ul class="de-list">' + "".join(
        f'<li>{line(t, g, code(n))}<span>{w}</span></li>' for t, g, n, w in INPUTS) + "</ul>", sub="watch sources first", id_="p-de-inputs")
    model = card("How it decides", facts([
        ("Model", f"{code(MODEL)}, admitted as the watch rule admits a decision model"),
        ("Per event", "One fresh decision container, through the watch decision path"),
        ("Refused", f"{code('radius/pi-decision')} under a decision cap: its cost comes from Radius&#39;s server, so no cap bounds it"),
    ], 1), id_="p-de-model")
    counts = card("Day counts", meter("Decisions", 38, 200, "38 of 200") + meter("Spend", 0.0012, 0.50, "$0.0012 of $0.50")
                  + '<p class="de-foot">Each paid call holds one decision and its dollar bound before it is made. An uncertain one stays held until it is reconciled.</p>',
                  sub="its own, before the deployment&#39;s", id_="p-de-counts")
    rows = []
    for at, ev, q, a, would, proof, cost in JOURNAL:
        t, g, p = proof
        rows.append(((f"row--{t}" if t == "attention" else ""), [
            (f"{at} UTC", "when"), (E(ev), ""), ((f"{code(q)} <b>{E(a)}</b>" if q else '<span class="muted">no decision</span>'), ""),
            (E(would), ""), (line(t, g, p), ""), (cost or '<span class="muted">nothing</span>', "num")]))
    journal = card("Journal", table([("At", ""), ("Event", ""), ("Asked", ""), ("Would have", ""), ("Proof", ""), ("Cost", "num")], rows,
                                    caption="Decision journal", stack=True)
                   + '<p class="de-foot de-pad">A response id proves a paid decision was answered. Its absence proves nothing, so that decision stays uncertain and its hold stays spent until reconciled.</p>',
                   flush=True, sub="newest first; what it would have done, in shadow", id_="p-de-journal")
    inner = (trigger_tabs("Dispatchers") + banner_ + kpis + f'<div class="cols de-two"><div class="stack">{inp}{model}</div><div class="stack">{counts}</div></div>' + journal)
    end = f'<span class="badge tone-idle">{ic("eye")}Shadow mode</span>{btn("Pause", "danger", "pause", sm=False)}'
    return shell("Triggers", inner, "infra-dispatch", sub="Its first build: watch sources in, a decision per admitted event, a journal out. Nothing started, nothing proposed.",
                 end=end, back="Dispatchers")


# ---------------------------------------------------------------- DispatcherWorkflow (#789)
STEPS = [
    ("ok", "done", "Step 1", "15:14 to 15:18 UTC", f"{code('local-7d20')}, flow rollback-check, read-only · $0.05",
     "Inspected deploy acme/api 9c3e. Then: wait 10 minutes, or for a new checkout finding."),
    ("ok", "clock", "Woke", "15:28 UTC", "Its timer fired. Admission checked again: flow opt-in, target, caps, pause, credentials.", ""),
    ("ok", "done", "Step 2", "15:28 to 15:31 UTC", f"{code('local-82f4')}, flow rollback-check, read-only · $0.04",
     "Error rate up a little. Then: wait until 15:46 UTC, or for a new checkout finding."),
    ("running", "hourglass", "Waiting", "since 15:31 UTC", f"Until <b>15:46 UTC</b>, or a new finding for {code('checkout')} from {code('prod-logs')}, whichever comes first",
     "No container, no job slot, no credential. The host waits; no model runs."),
    ("idle", "minus", "Step 3", "not started", "A fresh job, admitted again when it wakes", ""),
]

TOTALS = [("Steps", 2, 6, "2 of 6"), ("Age", 25, 24 * 60, "25m of 24h"), ("Spend", 0.09, 1.00, "$0.09 of $1.00"),
          ("Wakes this hour", 1, 4, "1 of 4"), ("Checkpoint", 1.2, 16, "1.2 KB of 16 KB")]

WF_STATES = [
    ("running", "hourglass", "Waiting", "For a time, an event, or the first of both. No container and no slot."),
    ("running", "running", "Running a step", "A fresh read-only job, with its own reservation and credentials."),
    ("refused", "refused", "Refused on wake", "Admission failed before any spend: here, the flow opt-in was removed. The workflow stops."),
    ("attention", "attention", "Stopped for review", "A step's paid outcome is unknown. It does not replay; a person reconciles it."),
    ("idle", "pause", "Paused", "No wake starts a step. Resume admits the next one as the configuration reads then."),
    ("idle", "clock", "Expired", "It passed its age limit. Its checkpoint is deleted; its step jobs keep their records."),
    ("idle", "cancel", "Cancelled", "No more wakes. Its checkpoint is deleted; its step jobs keep their records."),
]


def workflow_page():
    steps = "".join(f"""<li class="de-step tone-{t}"><span class="tile tile--sm tone-{t}">{ic(g)}</span>
  <div><p class="de-step__h"><b>{n}</b><span class="muted">{when}</span></p><p>{what}</p>{f'<p class="de-step__n">{nxt}</p>' if nxt else ''}</div></li>""" for t, g, n, when, what, nxt in STEPS)
    tl = card("Its steps", f'<ol class="de-steps">{steps}</ol>', sub="workflow wf-3c1a, started by deploy acme/api 9c3e", id_="p-de-steps")
    tot = card("Totals against its limits", "".join(meter(l, n, c, v) for l, n, c, v in TOTALS)
               + '<p class="de-foot">Limits from its declaration in triggers.json. Sleeping does not reset them, and each step also counts against the day and the deployment&#39;s caps.</p>',
               id_="p-de-totals")
    ck = card("Its checkpoint", facts([
        ("Size", "1.2 KB, schema version 1"), ("Written", "by step 2 at 15:31 UTC"),
        ("Holds", "a stable workflow id, the step, the configuration version and an event cursor"),
        ("Text", '<span class="muted">Not shown. The model wrote it, so it is untrusted data for the next step, never an instruction, and it never changes the flow or what it may do.</span>'),
    ], 1), id_="p-de-checkpoint")
    cancel = confirm("safe", "Cancel workflow wf-3c1a", [
        "No more wakes: the 15:46 timer and the finding wait end now.", "Its checkpoint is deleted. Steps 1 and 2 keep their run records.",
        "Nothing is running, so nothing is stopped mid-step.", "Audited as <b>workflow-cancel</b>.",
    ], "none: start a new workflow from release-watch", "Confirm: cancel it")
    ctl = card("Pause, Resume, Cancel", f'<div class="de-act">{btn("Pause", "ghost", "pause", sm=False)}{btn("Cancel", "danger", "cancel", sm=False)}</div><div class="de-gap">{cancel}</div>',
               sub="cancel previewed", id_="p-de-controls")
    st = table([("State", ""), ("What it means", "")],
               [((f"row--{t}" if t in ("attention", "refused") else ""), [(line(t, g, n), "de-sname"), (w, "")]) for t, g, n, w in WF_STATES],
               caption="Workflow states", stack=True)
    states = card("How a workflow reads", st, flush=True, sub="on its dispatcher&#39;s page", id_="p-de-wf-states")
    inner = (trigger_tabs("Dispatchers") + f'<div class="cols de-two"><div class="stack">{tl}{ck}</div><div class="stack">{tot}{ctl}</div></div>' + states)
    end = f'<span class="badge tone-running">{ic("hourglass")}Waiting until 15:46 UTC</span>'
    return shell("Triggers", inner, "release-watch: wf-3c1a",
                 sub="A workflow that lives for hours, while each model step is a fresh job of at most 30 minutes.", end=end, back="release-watch")


CSS = COMMON_CSS + """
.de-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.de-st .ic { margin-top: 2px; flex: none; }
.de-st > span { min-width: 0; overflow-wrap: anywhere; }
.de-kp { margin-top: 6px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.de-two { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); }
.de-list { display: grid; gap: 8px; }
.de-list li { display: grid; grid-template-columns: minmax(0, 240px) minmax(0, 1fr); gap: 4px 12px; font-size: 13px; color: var(--ink-muted); }
.de-m { display: grid; grid-template-columns: 120px minmax(0, 1fr) auto; gap: 10px; align-items: center; margin-bottom: 10px; font-size: 13px; }
.de-m b { font-variant-numeric: tabular-nums; }
.de-foot { margin-top: 8px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.de-pad { padding: 0 var(--space-5) var(--space-4); }
.de-steps { display: grid; gap: 10px; }
.de-step { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; line-height: 19px; }
.de-step.tone-running { background: var(--running-tint); }
.de-step.tone-idle { background: transparent; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.de-step__h { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 2px; }
.de-step__n { margin-top: 4px; color: var(--ink-muted); }
.de-act { display: flex; gap: 8px; flex-wrap: wrap; }
.de-gap { margin-top: 12px; }
.de-sname { white-space: nowrap; }
#p-de-journal .code, #p-de-model .code, #p-de-inputs .code, .de-step .code { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 1100px) { .de-two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .de-list li { grid-template-columns: minmax(0, 1fr); }
  .de-m { grid-template-columns: minmax(0, 1fr) auto; }
  .de-m .pbar { grid-column: 1 / -1; grid-row: 2; }
  .de-sname { white-space: normal; }
  #p-de-journal .tbl--stack tr, #p-de-wf-states .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-de-journal .tbl--stack td[data-l]::before, #p-de-wf-states .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

README = {
"DispatcherShadow": """infra-dispatch in its first build (#1097): it reads its watch sources, decides each admitted event in a fresh decision container, and writes a journal. It starts no job and proposes nothing: shadow mode.

**How a person uses it.**
- **Shadow mode**, in the title and a banner: what it does and what it does not do yet.
- **Four numbers**: events the watch rule admitted, decisions against its day count, how many were answered with a response id and how many are uncertain, and what it would have done.
- **What it reads**: prod-logs, a watch source as Watch reads it; the other inputs wait for `OQ-055`.
- **How it decides**: its decision model, admitted as the watch rule admits one; one fresh container per event; a model refused under a decision cap and why.
- **Day counts**: decisions and dollars against its own limits, each held before a paid call.
- **Journal**: newest first, each event, what it asked and the answer, what it would have done, the proof, and the cost. *answered (response id)* proves a paid decision was answered; *uncertain* says only that there is no proof, and its hold stays spent.

**Panels.** `p-de-events`, `p-de-decisions`, `p-de-answered`, `p-de-would`, `p-de-inputs`, `p-de-model`, `p-de-counts`, `p-de-journal`.

**The server provides.** The dispatcher's declaration from triggers.json, its watch sources' admitted counts, its day counts, and the journal from `DES-DISPATCHER-ADMISSION` with each provider response id shortened for display.

**Who sees what.** Viewers read the counts and the journal's reason words; only an operator sees Pause. No event text beyond the watch source's bounded fields.

**Why it works this way.** #1097 starts from what is built: the watch sources, the watch decision path and its model admission. A journal with proof comes before any child job, so a person sees how often it would act before it does.

**Fixture note.** infra-dispatch is DispatchersScreen's. The counts, the journal rows, the response ids and the costs are sample data; the decision model is one #1094 fitted.
""",
"DispatcherWorkflow": """An LLM dispatcher's workflow (#789): steps as fresh jobs, waits for a time or an event in between, its totals against its limits, and Pause, Resume and Cancel.

**How a person uses it.**
- **Its steps**: each step job with its time, flow and cost, what it decided to wait for, each wake with the admission it repeated, the wait now with its condition, and the next step not started.
- **Waiting** says what it waits for (until 15:46 UTC, or a new prod-logs finding, whichever first) and that it holds no container, slot or credential.
- **Totals against its limits**: steps, age, spend, wakes and checkpoint size, from its declaration.
- **Its checkpoint**: size, schema, who wrote it and what it holds. Its text is never shown: the model wrote it.
- **Pause, Resume, Cancel**, each previewed; Cancel is open here.
- **How a workflow reads**: waiting, running a step, refused on wake, stopped for review, paused, expired and cancelled.

**Panels.** `p-de-steps`, `p-de-checkpoint`, `p-de-totals`, `p-de-controls`, `p-de-wf-states`.

**The server provides.** The workflow's steps and their run records, its wake condition and deadline, its totals and limits, the checkpoint's size and provenance (never its text), and previews with tickets for pause, resume and cancel.

**Who sees what.** Viewers read steps, waits and totals; only an operator sees Pause, Resume and Cancel.

**Why it works this way.** A workflow may live for days, but no model container waits for days (`REQ-JOB-TIMEOUT-30M`, `CONST-ISOLATION-CONTAINER-PER-JOB`). Each step is admitted again, so a narrowed configuration or a removed opt-in stops the next paid step.

**Fixture note.** release-watch is DispatchersScreen's. wf-3c1a, deploy acme/api 9c3e, the step jobs, times, costs, limits and checkpoint size are sample data.
""",
}

if __name__ == "__main__":
    write("DispatcherShadow", card_marker("Planned and proposed", 1500, 1440, "A dispatcher's first build in shadow mode: watch sources in, a decision per admitted event, a journal with proof"),
          "infra-dispatch, shadow mode", shadow_page(), CSS)
    write("DispatcherWorkflow", card_marker("Planned and proposed", 1400, 1440, "A workflow that waits for a time or an event between fresh step jobs: steps, waits, totals, controls"),
          "release-watch: wf-3c1a", workflow_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("dispatch engine cards written")
