"""System states on the Pulse kit: ConfirmStates and LiveStates. Setup is WorkSetupSteps (gen_work40.py) and the access pages WorkSignIn."""
from pulse import *

def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")

# =====================================================================================
# 1. CONFIRM STATES (component)
# =====================================================================================
G = "Components"
def comp(name, height, title, body, style="", width=1100, subtitle=""):
    return write(name, card_marker(G, height, width, subtitle or title), title,
                 f'<main class="page cmp">{body}</main>',
                 ".cmp { padding: var(--space-4); } .cmp-l { font-size: 12px; font-weight: 650; color: var(--ink-muted); margin: 6px 0 -4px; }" + style)

def L(t): return f'<p class="cmp-l">{t}</p>'

PREVIEWING = f"""<div class="confirm cs-busy" role="region" aria-live="polite" aria-busy="true" aria-label="Preview">
  <p class="confirm__h">{ic('hourglass')}Previewing the retry of gh-f0c2</p>
  <ul class="confirm__list cs-ghost"><li><span></span></li><li><span></span></li></ul>
  <div class="confirm__act"><button class="btn btn--confirm-paid" type="button" disabled>Retry for up to $2.00</button><button class="btn btn--ghost" type="button">Cancel</button></div>
</div>"""

NOCHANGE = f"""<div class="confirm cs-none" role="region" aria-live="polite" aria-label="Preview">
  <p class="confirm__h">{ic('done')}No change</p>
  <p class="cs-s">The file already says this: <span class="code">maxTurns</span> is 40.</p>
  <div class="confirm__act"><button class="btn" type="button">Close</button></div>
</div>"""

RESERVES = [
    ("spend", "A per-job cap", "It holds 1 job slot and <b>$2.00</b> (the per-job cap) in each dollar window that applies, until it settles."),
    ("done", "Zero-rated", "It holds 1 job slot and <b>$0.00</b>: every model it may call is zero-rated."),
    ("slot", "No per-job cap", "It holds 1 job slot. No per-job dollar cap is set, so no dollar window can hold anything for it."),
    ("info", "Unknown", "Reserve unknown: the job's data could not be read, so what the worker will hold for it cannot be said."),
    ("failed", "Setting does not parse", "The deployment's dollar setting does not parse (<span class='code'>2,00</span>), so the worker refuses every job until it is fixed."),
]
RESERVE_CARD = card("What a paid preview says it holds",
    '<ul class="cs-res">' + "".join(f'<li><span class="tile tile--sm tone-{"failed" if i == "failed" else "attention" if i == "spend" else "idle"}">{ic(i)}</span><div><b>{h}</b><p>{s}</p></div></li>' for i, h, s in RESERVES) + "</ul>",
    sub="one of these, under the paid preview's list")

BULK = confirm("paid", "Retry 3 failed jobs in pi-jobs@mini1",
    ["Each is re-checked and retried alone.",
     '<span class="code">gh-f0c2</span> on pi-jobs@mini1, 2 attempts, acme/web#491, reserve $2.00',
     '<span class="code">gh-9d14</span> on pi-jobs@mini1, 2 attempts, acme/web#488, reserve $2.00',
     '<span class="code">local-71c0</span> on pi-jobs@mini1, 1 attempt, local:site, reserve $0.00 (zero-rated)',
     "2 more match and are <b>not in this action</b> (at most 100 per action)."],
    "Cancel the 3 new runs", "Retry 3 for up to $4.00",
    extra='<p class="cs-s">Together they hold <b>3 job slots and $4.00</b> in each dollar window that applies.</p>')

BULK_DONE = f"""<div class="banner tone-attention cs-bulk" role="status">
  <span class="tile">{ic('attention')}</span>
  <div><p class="banner__t">2 of 3 retried</p>
  <ul class="cs-list">
    <li>{ic('done', 'ic ic--sm')}<span><span class="code">gh-f0c2</span>: done</span></li>
    <li>{ic('done', 'ic ic--sm')}<span><span class="code">gh-9d14</span>: done</span></li>
    <li>{ic('failed', 'ic ic--sm')}<span><span class="code">local-71c0</span>: not done, job local-71c0 is waiting now, not failed: it changed since the preview. Nothing was done</span></li>
  </ul><p class="banner__s">Audit rows 41 to 43.</p></div>
  <div class="banner__act">{btn('Reload', 'primary')}</div>
</div>"""

PREVIEW_REFUSED = [
    ("refused", "config", "This deployment does not name the file this change writes", "Set <span class='code'>PI_TRIGGERS_FILE</span> in the deployment's .env, then preview again. Nothing was changed."),
    ("refused", "terminal", "This console was started without what the re-run action needs", "It needs <span class='code'>PI_TRIGGERS_FILE</span>; see its log. Nothing was changed."),
    ("refused", "doctor", "The preview failed", "The console's log has the reason. Nothing was changed."),
]
CONFIRM_REFUSED = [
    ("attention", "clock", "This confirmation has expired", "A preview holds for 5 minutes. Preview the change again and confirm the new preview.", btn("Preview again", "primary")),
    ("attention", "rerun", "It changed since the preview", "Job <span class='code'>gh-f0c2</span> failed again since the preview. Nothing was done; look again.", btn("Look again")),
    ("attention", "shield", "This confirmation belongs to another sign-in", "Preview the change again in this tab and confirm the new preview.", btn("Preview again")),
    ("failed", "queue", "The deployment's Valkey could not be reached", "So nothing was changed. Try again.", btn("Try again")),
    ("failed", "audit", "The audit log could not be written", "So nothing was changed. Check the console's log directory.", ""),
]

CONFIRM_BODY = f"""
{L('1. Asking: the preview is being built; Confirm waits')}
<div class="cards-2">{PREVIEWING}{NOCHANGE}</div>
{L('2. Paid: a single job, and many at once')}
<div class="cards-2">{RESERVE_CARD}<div class="stack">{BULK}</div></div>
{L('3. After a bulk confirm: one line per job, and Reload when any was refused')}
{BULK_DONE}
{L('4. Refused at preview: nothing was changed, and the sentence says what to set')}
<div class="cards-3">{''.join(banner(t, i, h, s, small=True) for t, i, h, s in PREVIEW_REFUSED)}</div>
<div class="cards-2"><div class="field field--err"><label for="cs-f">Max turns</label><input id="cs-f" class="input" value="-3"><p class="field__err">{ic('failed', 'ic ic--sm')}maxTurns must be a whole number, 0 or more; nothing was changed.</p></div>
<div class="field field--err"><label for="cs-g">Your answer</label><textarea id="cs-g" class="textarea">…</textarea><p class="field__err">{ic('failed', 'ic ic--sm')}The answer is 9,214 bytes, above the 8,192-byte limit; shorten it. Nothing was queued.</p></div></div>
{L('5. Refused at confirm: the write did not happen')}
<div class="stack cs-cr">{''.join(banner(t, i, h, s, a, small=True) for t, i, h, s, a in CONFIRM_REFUSED)}</div>
{L('6. Done: what changed, its audit row, and Undo')}
{banner('ok', 'done', 'Cancel acknowledged by mini1', 'Running job <span class="code">gh-b3d7</span> stopped within 4 seconds. Audit row 44.', '')}
"""
CONFIRM_CSS = """
.cs-busy .confirm__h .ic { color: var(--ink-muted); }
.cs-ghost li { list-style: none; margin-left: -18px; }
.cs-ghost span { display: block; height: 12px; border-radius: 6px; background: var(--surface-3); width: 80%; }
.cs-ghost li + li span { width: 55%; }
.cs-none { box-shadow: inset 0 0 0 1px var(--line-strong); }
.cs-s { font-size: 13px; color: var(--ink-muted); }
.cs-s b { color: var(--ink); }
.cs-res { display: grid; gap: 10px; }
.cs-res li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; align-items: start; }
.cs-res b { font-size: 13px; }
.cs-res p { font-size: 13px; color: var(--ink-muted); }
.cs-res p b { color: var(--ink); }
.cs-list { display: grid; gap: 4px; margin: 6px 0; font-size: 13px; }
.cs-list li { display: flex; gap: 8px; align-items: flex-start; }
.cs-list .ic { margin-top: 2px; flex: none; }
.cs-bulk { align-items: start; }
.cs-cr { gap: 8px; }
.cmp .field { background: var(--surface); padding: var(--space-4); border-radius: var(--radius-lg); align-content: start; align-self: start; }
"""
comp("ConfirmStates", 1810, "Confirm states", CONFIRM_BODY + '<p class="collapsed">' + ic("shield", "ic ic--sm") + '<b>Agent capability</b> Every action names whether an agent may act alone, needs a person to confirm, or only a person may act. An inverse follows its current permission too.</p>', CONFIRM_CSS,
     subtitle="The write flow in every state: previewing, no change, paid reserves, bulk, refusals before and at confirm, done")

# =====================================================================================
# 4. LIVE STATES (component)
# =====================================================================================
PILLS = f"""<div class="ls-row">
  <span class="live" role="status"><span class="dot"></span>Live</span>
  <span class="live live--retry" role="status"><span class="dot"></span>Reconnecting</span>
  <span class="live live--off" role="status"><span class="dot"></span>Not live</span>
  <span class="live live--off ls-out" role="status">{ic('logout', 'ic ic--sm')}Signed out</span>
  <span class="ls-drawn">{ic('clock', 'ic ic--sm')}Drawn at 15:39 UTC · not live {btn('Reload', 'ghost', 'rerun')}</span>
</div>
<ul class="ls-legend">
  <li><b>Live</b> panels redraw when what they show changes. Overview, Runs, a run, Parked and Fleet are live.</li>
  <li><b>Reconnecting</b> keeps the page as it was and tries again every 2 seconds.</li>
  <li><b>Not live</b> means the console refused the stream or closed it: reload after closing another console tab.</li>
  <li><b>Signed out</b> ends every stream at once and goes to sign-in, which says why.</li>
  <li>Spend, Settings and the Audit log are drawn once per load and say when.</li>
</ul>"""

HOLD = f"""<section class="card ls-held" aria-labelledby="ls-h1">
  <div class="card__head"><h2 id="ls-h1">Failed jobs</h2><span class="end"><span class="chip">{ic('pause', 'ic ic--sm')}Updates paused while you edit</span></span></div>
  <p class="ls-s">Newer data is waiting. It shows when you close the preview or leave the field, so nothing moves under your cursor.</p>
  {confirm('paid', 'Retry gh-f0c2 on pi-jobs@mini1', ['It goes back to waiting and runs again through every check before spend.', 'It holds 1 job slot and <b>$2.00</b> (the per-job cap) in each dollar window that applies, until it settles.'], 'Cancel the new run', 'Retry for up to $2.00')}
</section>"""

READFAIL = card("Active jobs", f'<div class="empty"><span class="tile tone-attention">{ic("queue")}</span><b>Nothing to show right now</b><span>The deployment\'s Valkey could not be read, so this panel has nothing to show. The next refresh tries again.</span></div>', id_="p-ls-fail")

STALE = card("Hosts", banner('attention', 'clock', 'Shown as last seen, at 15:37 UTC', 'The host registry could not be read; this shows the fleet as it was last seen.', small=True) +
    '<ul class="hosts ls-dim">' + hostrow("build3", "ok", venue("podman"), "4s", "", "rrf", '<span class="reason">2 of 3 slots</span>', pause=False) + hostrow("mini1", "ok", venue("local"), "9s", "", "rhf", '<span class="reason">1 held</span>', pause=False) + "</ul>",
    id_="p-ls-stale")

TXS = f"""<section class="card" aria-labelledby="ls-tx">
  <div class="card__head"><h2 id="ls-tx">Live transcript</h2><span class="end ls-row ls-row--sm">{chip('live', 'running', 'running')}{chip('reconnecting', 'attention', 'beat')}{chip('ended (completed)', 'ok', 'done')}{chip('not live', '', 'cancel')}</span></div>
  <ol class="tx ls-tx">
    {tx('call', '15:36:58', '<span class="muted">npm test -- checkout</span>', label='bash')}
    {tx('result', '15:37:20', '<span class="muted">42 passed</span>', label='bash')}
  </ol>
  <div class="ls-jump"><a class="btn btn--primary btn--sm" href="#">{ic('chev', 'ic ic--sm')}12 new entries below</a><span class="muted">You scrolled up, so the transcript stopped following the newest entry.</span></div>
  {banner('attention', 'beat', 'Stale: no update for 4 min; the worker may be gone.', 'Progress and the transcript stopped at 15:35 UTC. Fleet shows whether mini1 still beats.', btn('Open Fleet'), small=True)}
</section>"""

LIMIT = banner('attention', 'slot', 'Not live: this token has 4 live tabs open', 'That is the most one token may have. This tab stays as it is; close another console tab, then reload. A run page with its transcript open counts as one.', btn('Reload', 'primary'), small=True)
SIGNEDOUT = banner('idle', 'logout', 'Signed out', 'Your session ended, so the live panels stopped. Going to sign-in, which says why.', '', small=True)

LIVE_BODY = f"""
{L('The live pill and pages drawn once')}
{card('Live state', PILLS)}
{L('A panel in use is not swapped')}
<div class="cards-2">{HOLD}{TXS}</div>
{L('When a read fails: nothing to show, or shown as last seen')}
<div class="cards-2">{READFAIL}{STALE}</div>
{L('Stream limits and the end of a session')}
<div class="stack ls-stack">{LIMIT}{SIGNEDOUT}</div>
"""
LIVE_CSS = """
.ls-row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ls-row--sm { gap: 6px; }
.ls-out .ic { color: var(--ink-muted); }
.ls-drawn { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink-muted); margin-left: auto; }
.ls-legend { display: grid; gap: 4px; margin-top: var(--space-4); padding-left: 18px; list-style: disc; font-size: 13px; color: var(--ink-muted); }
.ls-legend b { color: var(--ink); }
.ls-s { font-size: 13px; color: var(--ink-muted); margin-bottom: var(--space-3); }
.ls-held { box-shadow: inset 0 0 0 1px var(--line); }
.ls-dim { margin-top: var(--space-3); }
.ls-dim .hostrow { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.ls-tx { margin-bottom: var(--space-3); }
.ls-jump { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; font-size: 12px; margin-bottom: var(--space-3); }
.ls-stack { gap: 8px; }
@media (max-width: 760px) { .ls-drawn { margin-left: 0; } }
"""
comp("LiveStates", 1330, "Live states", LIVE_BODY, LIVE_CSS,
     subtitle="The live pill, panels paused while in use, read failures, stale data, the transcript stream and stream limits")

READMES = {
 "ConfirmStates": """Every state of the two-step write, from asking for a preview to the audit row.

- **Agent capability.** Every preview names whether an agent may act alone, needs a person to confirm, or only a person may act, with the evaluated reason. Undo uses its inverse action under current permissions.
- **Previewing.** The confirm bar opens at once with its title and grey lines; Confirm stays disabled until the preview arrives.
- **No change.** When the change would write what is already there, the bar says so and offers only Close.
- **Paid.** Under the list, the preview says what the job will hold, in one of the repo's sentences: a per-job cap, zero-rated, no per-job cap, unknown, or a dollar setting that does not parse. Bulk previews list each job with its own reserve, say how many more match but are not in this action (at most 100), and total what they hold.
- **After a bulk confirm.** One line per job, "done" or "not done" with the reason. Reload is the primary action when any job was refused.
- **Refused at preview.** Field errors name the field and the rule. Whole-action refusals say what to set. Every one ends "nothing was changed".
- **Refused at confirm.** The repo's sentences: the ticket expired (5 minutes), was used, or belongs to another sign-in or action; it changed since the preview; Valkey unreachable; the audit log could not be written. Each says nothing was changed and offers the next step.
- **Done.** A banner names what changed and its audit row, with Undo where one exists.

Viewers never see this bar: they get no action buttons.""",
 "LiveStates": """How live data looks when it is live, paused, failing or over.

- **Live pill.** Live; Reconnecting (the page stays, retrying every 2 seconds); Not live (refused or closed: reload after closing another console tab); Signed out (every stream ends, then sign-in says why).
- **Pages drawn once.** Spend, Settings and the Audit log say when they were drawn and offer Reload.
- **A panel in use is not swapped.** While a preview is open, a form has focus or a field has changed, the panel keeps still and says newer data is waiting.
- **Read failures.**
  - A snapshot panel with nothing to show says the Valkey could not be read, and that the next refresh tries again.
  - A panel that has older data shows it dimmed, under the time it was last seen.
- **Transcript stream.**
  - Status chips: live, reconnecting, ended (with the outcome), not live.
  - A jump pill counts new entries when the person has scrolled up.
  - Progress with no update for 3 minutes or more says the worker may be gone, and points to Fleet.
- **Stream limits.** One token may hold 4 live tabs (a run with its transcript counts as one). Past that, the tab stays still and says why.""",
}
for k, v in READMES.items():
    open(f"{ROOT}/{k}/README.md", "w").write(v + "\n")
print("confirm states, live states written")
