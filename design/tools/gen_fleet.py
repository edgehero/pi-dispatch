from config_controls import CONFIG_CONTROLS_CSS
"""Configuration, Audit, Sign-in and Error screens on the Pulse kit. The Fleet screens it drew too are WorkFleet, WorkJobs,
WorkVenues and WorkHost now (#1361), and went with their cards."""
import os
from pulse import *


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")

def table(headers, rows, cls="tbl", caption=""):
    th = "".join(f'<th scope="col"{(" class=" + chr(34) + c + chr(34)) if c else ""}>{h}</th>' for h, c in headers)
    trs = []
    for r in rows:
        rcls = ""
        if isinstance(r, tuple):
            rcls, r = r
        tds = "".join(f'<td{(" class=" + chr(34) + c + chr(34)) if c else ""}>{v}</td>' for v, c in r)
        trs.append(f'<tr{(" class=" + chr(34) + rcls + chr(34)) if rcls else ""}>{tds}</tr>')
    cap = f'<caption class="sr">{caption}</caption>' if caption else ""
    return f'<div class="tbl-wrap"><table class="{cls}">{cap}<thead><tr>{th}</tr></thead><tbody>{"".join(trs)}</tbody></table></div>'

def state(s):
    return {"running": chip("Running", "ok", "play"), "paused": chip("Paused", "attention", "pause")}[s]

def num(v):
    return f'<span class="faint">0</span>' if v == 0 else f"<b>{v}</b>"

# =====================================================================================
# 1. CONFIGURATION
# =====================================================================================
SECTIONS = [("Settings", "13"), ("Pause windows", "1"), ("Scoped limits", "6"), ("Projects", "4"),
            ("MCP servers", "1"), ("pi packages", "0")]
PAGES = [("Secrets", "profiles and bundles"), ("Connections", "forges, egress, endpoints"), ("Access", "who signs in, and the browsers that stay signed in"), ("Audit log", "every write"), ("Updates", "pi and extensions")]
TABS = '<nav class="tabs cf-tabs" aria-label="Sections on this page, and the other Settings pages">' + "".join(
    f'<a href="#cf-{n.lower().replace(" ", "-")}"{" aria-current=" + chr(34) + "page" + chr(34) if n == "Settings" else ""}>{n}<span class="count">{c}</span></a>' for n, c in SECTIONS) + \
    '<span class="cf-tabs__sep" aria-hidden="true"></span>' + "".join(
    f'<a href="#" class="cf-tabs__page" title="{s}">{n}{ic("chev-r", "ic ic--sm")}</a>' for n, s in PAGES) + "</nav>"

SAVED = banner("ok", "done", "Saved the pause windows",
               'Added <b>github:acme/web</b>, 22:00 to 06:00 Europe/Amsterdam, Monday to Friday. Written by ops at 15:12 UTC, audit row 4.',
               act=f'{btn("Undo", "ghost")}{btn("Audit row 4")}')

SETTINGS_VALUES = [("provider", "anthropic"), ("model", "claude-sonnet-5-5"), ("maxTurns", "30"), ("maxTokens", "400,000"),
                   ("concurrency", "4"), ("dailyCap", "40 jobs"), ("weeklyCap", "200 jobs"), ("monthlyCap", "600 jobs"),
                   ("dailyTokenCap", "8,000,000 tokens"), ("softHoldPct", "80%"), ("maxCostUsd", "$2.00 per job"),
                   ("dailyCostUsd", "$25.00"), ("weeklyCostUsd", "$120.00")]
KEYS = ["model", "provider", "maxTurns", "dailyCap", "weeklyCap", "monthlyCap", "maxTokens", "dailyTokenCap", "concurrency",
        "softHoldPct", "maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"]

SETTINGS = card("Settings overlay", f"""
  {facts([(f'<span class="code">{k}</span>', f'<b>{v}</b>' if k == 'maxTurns' else v) for k, v in SETTINGS_VALUES], cols=2)}
  <form class="cf-form" aria-label="Change a setting">
    <p class="cf-form__h">{ic('config', 'ic ic--sm')}Change a setting</p>
    <div class="formrow">
      <div class="field cf-key"><label for="cf-k">Key</label><select id="cf-k" class="select"><option>maxTurns</option></select></div>
      <div class="field cf-val"><label for="cf-v">Value</label><input id="cf-v" class="input" value="40"></div>
      <button class="btn btn--primary" type="button">Preview the change</button>
    </div>
  </form>
  {diff("~/.pi-dispatch/settings.json", [("ctx", '"model": "claude-sonnet-5-5",'), ("ctx", '"provider": "anthropic",'),
                                       ("del", '"maxTurns": 30,'), ("add", '"maxTurns": 40,'), ("ctx", '"maxTokens": 400000,'), ("ctx", '"dailyCap": 40,')])}
  {confirm("safe", "Set maxTurns to 40", ["<b>maxTurns: 30 → 40</b>. A job may take up to 40 turns.",
                                         "Jobs that start after you confirm use it; running jobs keep 30.",
                                         "Written to <span class='code'>~/.pi-dispatch/settings.json</span> and audited as a write."],
           "Set maxTurns back to 30", "Confirm: set maxTurns to 40")}
""", end=btn("Unset a setting", "ghost"), sub="13 keys set", id_="cf-settings")

UNSET = card("Unset a setting", f"""
  <div class="formrow">
    <div class="field field--err cf-key2"><label for="cf-u">Key</label><input id="cf-u" class="input input--code" value="colour" aria-invalid="true" aria-describedby="cf-u-err"></div>
    <button class="btn" type="button" aria-disabled="true">Preview the unset</button>
  </div>
  <p id="cf-u-err" class="field__err" role="alert">{ic('failed', 'ic ic--sm')}Unknown key <span class="code">colour</span>. Nothing was changed.</p>
  <p class="field__hint">Valid keys: {', '.join('<span class="code">' + k + '</span>' for k in KEYS)}.</p>
""", sub="a form refuses what it cannot use, by name", id_="cf-unset")

TRIG = [("1", "clock", "Every day at 03:00 UTC", "tidy"), ("2", "tag", "Label <span class='code'>pi:frontend</span> on a GitHub issue", "frontend-fix"),
        ("3", "comment", "Comment <span class='code'>@pi</span> on GitHub", "fix"), ("4", "pr", "A GitLab merge request opened or updated", "review"),
        ("5", "issue", "GitHub issue #40 closed, once (spent)", "deploy"), ("6", "clock", "Every Monday at 06:00 UTC", "portfolio-manager"),
        ("7", "tag", "Label <span class='code'>pi:triage</span> on a GitHub issue", "triage")]
TRIGGERS = card("Triggers", '<ul class="rows cf-trig">' + "".join(
    f'<li class="rowpill"><span class="cf-trig__n">{n}</span>{ic(i, "ic ic--sm")}<span class="cf-trig__w">{w}</span>'
    f'<span class="cf-trig__r">{ic("chev-r", "ic ic--sm")}<b>{f}</b></span></li>' for n, i, w, f in TRIG) + "</ul>"
    '<p class="card__sub cf-trig__f">Each rule, its status, a week of schedules and a check for which rule an event starts are on the Triggers page.</p>',
    end=btn("Open Triggers", "primary", "bolt"), sub="7 rules, numbered 1 to 7 everywhere", id_="cf-triggers")

PAUSE = card("Pause windows", table(
    [("Scope", ""), ("From", ""), ("To", ""), ("Zone", ""), ("Days", ""), ("Next", ""), ("", "act")],
    [[('<span class="code"><b>github:acme/web</b></span>', "id"), ("22:00", ""), ("06:00", ""), ("Europe/Amsterdam", ""), ("Monday to Friday", ""),
      ('starts 20:00 UTC<span class="reason">in 4h 21m</span>', ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")]], caption="Pause windows"),
    end=btn("Add a window", "", "plus"), id_="cf-pause-windows", flush=True)

LIMITS = card("Scoped limits", table(
    [("Scope", ""), ("Limits", ""), ("", "act")],
    [[('<span class="code">github:acme/web</span>', "id"), ("20 jobs a day; 80 jobs a week; 6 at once", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")],
     [('<span class="code">project:billing</span>', "id"), ("8 GiB memory; 4 CPUs", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")],
     [('<span class="code">project:api</span>', "id"), ("2 GiB memory; 1 CPU", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")],
     [('<span class="code">project:ops</span>', "id"), ("2 GiB memory; 1 CPU", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")],
     [('<span class="code">project:web</span>', "id"), ("$45.00 a week", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")],
     [('<span class="code">model:anthropic/claude-sonnet-5-5</span>', "id"), ("$80.00 a week", ""), (f'{btn("Edit")} {btn("Delete", "danger")}', "act")]], caption="Scoped limits"),
    end=btn("Add a limit", "", "plus"), id_="cf-scoped-limits", flush=True)

PROJECTS = card("Projects", table(
    [("Project", ""), ("Members", ""), ("", "act")],
    [[(tag("web"), ""), ('<span class="code">github:acme/web</span>', ""), (btn("Edit"), "act")],
     [(tag("api"), ""), ('<span class="code">github:acme/api</span>', ""), (btn("Edit"), "act")],
     [(tag("billing"), ""), ('<span class="code">github:acme/billing</span>, <span class="code">gitlab:acme/billing-ui</span>', ""), (btn("Edit"), "act")],
     [(tag("ops"), ""), ('<span class="code">…/site</span>, <span class="code">…/pm</span>', ""), (btn("Edit"), "act")]], caption="Projects")
    + '<p class="tbl-foot">Allocation envelope: <b>set</b>.</p>',
    end=btn("Add a project", "", "plus"), id_="cf-projects", flush=True)

MCP = card("MCP servers", f"""<ul class="rows">
  <li class="rowpill"><b class="code">linear</b><span>http</span><span class="code">mcp.example.com</span><span class="end"><span class="muted">codemode</span>{chip('on', 'ok', 'done')}</span></li>
</ul><p class="card__sub cf-names">References <span class="code">LINEAR_API_KEY</span>, by name.</p>""", sub="1 server", id_="cf-mcp-servers")

EMPTIES = card("Not set up yet", f"""<ul class="rows cf-empties">
  <li class="rowpill" id="cf-pi-packages">{ic('queue', 'ic ic--sm')}<b>pi packages</b><span>None staged</span><a class="rowpill__act" href="#">Stage one</a></li>
  <li class="rowpill" id="cf-secret-profiles">{ic('shield', 'ic ic--sm')}<b>Secret profiles</b><span>None declared</span><a class="rowpill__act" href="#">Open Secrets</a></li>
  <li class="rowpill" id="cf-secret-bundles">{ic('slot-held', 'ic ic--sm')}<b>Secret bundles</b><span>No resolver; none bound</span><a class="rowpill__act" href="#">Open Secrets</a></li>
</ul>""", sub="3 sections are empty", id_="cf-empty")

CONFIG_CSS = """
.cf-tabs a .count { background: var(--surface-3); color: var(--ink-muted); }
.cf-trig .rowpill { gap: 10px; }
.cf-trig__n { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface); font-size: 11px; font-weight: 750; flex: none; }
.cf-trig__w { flex: 1; min-width: 0; color: var(--ink); }
.cf-trig__r { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-muted); }
.cf-trig__r b { color: var(--ink); }
.cf-trig__f { margin-top: var(--space-3); }
.cf-tabs__sep { width: 1px; align-self: stretch; margin: 6px 4px; background: var(--line-strong); }
.cf-tabs__page { box-shadow: inset 0 0 0 1px var(--line-strong); }
.cf-tabs a[aria-current="page"] .count { background: var(--on-primary); color: var(--primary); }
.cf-form { display: grid; gap: var(--space-3); margin: var(--space-5) 0 var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--line); }
.cf-form__h { display: flex; align-items: center; gap: 8px; font-weight: 650; }
.cf-key { width: 220px; } .cf-val { width: 160px; } .cf-key2 { width: 260px; }
#cf-settings .diff { margin-bottom: var(--space-3); }
#cf-unset .formrow { margin-bottom: 8px; }
#cf-unset .field__hint { margin-top: 6px; line-height: 20px; }
.cf-names { margin-top: var(--space-3); }
.cf-empties b { min-width: 112px; }
.cf-note { display: block; font-size: 12px; color: var(--ink-muted); }
@media (max-width: 760px) { .cf-key, .cf-val, .cf-key2 { width: 100%; } }
"""

def config():
    sub = 'Settings in <span class="code">~/.pi-dispatch/settings.json</span>; triggers in <span class="code">…/deploy/triggers.json</span>.'
    inner = SAVED + TABS + f'<div class="cols config-layout"><div class="stack">{SETTINGS}{TRIGGERS}{PAUSE}{LIMITS}{PROJECTS}</div><div class="stack">{UNSET}{MCP}{EMPTIES}</div></div>'
    return shell("Settings", inner, "Settings", sub=sub)

CONFIG_CSS += CONFIG_CONTROLS_CSS

write("ConfigScreen", card_marker("Screens", 2400, 1440, "Configuration: a setting's edit with its diff preview and confirm bar open, triggers with row actions, a refused key"),
      "Configuration", config(), CONFIG_CSS)
readme("ConfigScreen", """
Settings (named Configuration before #1257) shows the nine sections of the deployment's settings as readable tables, each with an editor whose every change previews as a diff before Confirm.

**How a person uses it.**
- **Where it lives.** The title bar says where the files are (`~/.pi-dispatch/settings.json`, outside the deployment folder, and the triggers file), so nobody has to preview a change to find out.
- **After a write.** A green banner names what changed, who wrote it, its audit row, and offers the undo.
- **Sections.** A pill row jumps to each section on this page and shows its count; empty sections collapse to one line ("No secret profile is declared"). After a divider, outlined pills open the other pages: *Triggers*, *Secrets* (profiles and bundles) and *Connections* (forges, egress, model endpoints, notifications). A project row opens *Project detail*.
- **Settings.** All keys as facts. *Change a setting* takes a key from a select (a closed list) and a value. *Preview the change* opens a diff (`-` and `+` lines) and a confirm bar with what it means, when it applies, where it is written, the undo line ("Set maxTurns back to 30") and a 5-minute ticket.
- **Refusals.** A form refuses what it cannot use, by name: the unset form rejects `colour` and lists the valid keys.
- **Triggers.** A short list, one line per rule (\"Every day at 03:00 UTC\" to *tidy*), numbered 1 to 7 as everywhere. *Open Triggers* goes to the Triggers page, which has each rule in full.
- **The rest.** Pause windows, scoped limits and projects get the same row actions. MCP servers and secrets show variable names only, never values.

**Panels.** `cf-settings`, `cf-triggers`, `cf-pause-windows`, `cf-scoped-limits`, `cf-projects`, `cf-unset`, `cf-mcp-servers`, plus one line each for pi packages, secret profiles and secret bundles.

**The server provides.**
- Each section's rows and their file paths.
- For a preview: the diff, the plan sentence, the undo plan and a single-use ticket (5 minutes).
- After a write: the change summary and its audit row.
- For refusals: the field and the closed list of valid values.

**Why it works this way.**
- The settings overlay lives in `~/.pi-dispatch/settings.json`, outside the deployment folder; the triggers live in `…/deploy/triggers.json`. The title bar names both, so no side card repeats them.
- Every change on this page is a preview, then Confirm, then an audit row. That is the console's rule for every write, so the page does not restate it.

**Fixture note.** Triggers, settings, the pause window, scoped limits, projects, the MCP server and the empty sections come from the fixture. These are sample data:
- the triggers file path `…/deploy/triggers.json`;
- the "applies to jobs that start after you confirm" sentence;
- the after-write banner, which reflects audit row 4.

Rows are numbered 1 to 7 here, where the fixture numbered them 0 to 6 (#711: one numbering everywhere).
""")

# =====================================================================================
# 2. AUDIT
# =====================================================================================
def who(name, role):
    if name == "anonymous":
        return f'<span class="au-who"><span class="avatar au-av">?</span><span>anonymous<small>none</small></span></span>'
    return f'<span class="au-who"><span class="avatar au-av">{name[:2]}</span><span>{name}<small>{role}</small></span></span>'

AROWS = [
    ("8", "15:46", ("ops", "operator"), "write", "settings.json", "unverified", "after a damaged row"),
    ("7", "15:44", ("ops", "operator"), "write", "triggers.json", "damaged", ""),
    ("6", "15:39", ("ops", "operator"), "login", "-", "ok", "-"),
    ("5", "15:39", ("ops", "operator"), "login", "-", "ok", "-"),
    ("4", "15:12", ("ops", "operator"), "write", "pause-windows.json", "ok", "-"),
    ("3", "15:10", ("anonymous", ""), "login-failed", "/login", "refused", "no token matched"),
    ("2", "15:09", ("ops", "operator"), "login", "-", "ok", "-"),
    ("1", "14:39", ("console", "operator"), "serve-started", "-", "ok", "-"),
]
def arow(seq, at, wh, act, tgt, oc, reason):
    tgtc = f'<span class="code">{tgt}</span>' if tgt != "-" else '<span class="faint">-</span>'
    if oc == "ok":
        ocb = badge("completed", "ok")
    elif oc == "refused":
        ocb = badge("refused", "refused")
    elif oc == "damaged":
        ocb = badge("failed", "damaged")
    else:
        ocb = f'<span class="badge tone-idle">{ic("hourglass")}not verified</span>'
    rs = f'<span class="muted">{reason}</span>' if reason not in ("-", "") else '<span class="faint">-</span>'
    if oc == "damaged":
        rs = '<span class="au-dmg"><b>Its hash does not follow row 6.</b> Changed, or a row before it was removed.</span>'
    cls = "au-bad" if oc == "damaged" else ""
    cells = [(f"<b>{seq}</b>", "num"), (f'{at} UTC<span class="reason">Thu 8 Oct</span>', "when"), (who(*wh), ""), (f'<span class="code">{act}</span>', ""), (tgtc, ""), (ocb, ""), (rs, "")]
    return (cls, cells) if cls else cells

AUDIT_FILTERS = f"""<div class="filterbar">
  <label class="search">{ic('search')}<input type="search" placeholder="Search targets and reasons"></label>
  <button class="fpill" type="button">Who: <b>All</b>{ic('chev', 'ic ic--sm')}</button>
  <label class="sr" for="audit-role">Actor role</label><select id="audit-role" class="select"><option>Role: all</option><option>Role: agent</option><option>Role: operator</option><option>Role: viewer</option><option>Role: panel</option><option>Role: shell</option><option>Role: none (no session)</option></select>
  <button class="fpill" type="button">Action: <b>All</b>{ic('chev', 'ic ic--sm')}</button>
  <button class="fpill" type="button">Outcome: <b>All</b>{ic('chev', 'ic ic--sm')}</button>
</div>"""

CHAIN = banner("failed", "chain", "Chain verified through row 6. Row 7 is damaged.",
               "Its hash does not follow row 6, so row 7 and every row after it cannot be trusted. Keep the file as it is and compare it with your last backup.",
               act=btn("Show row 7", "primary"))

AUDIT_TABLE = card("Audit log", table(
    [("Seq", "num"), ("At", ""), ("Who", ""), ("Action", ""), ("Target", ""), ("Outcome", ""), ("Reason", "")],
    [arow(*r) for r in AROWS], caption="Audit log") + '<div class="tbl-foot">Showing 8 of 8 rows<span class="pager"><button class="btn btn--sm" type="button" aria-disabled="true">Newer</button><button class="btn btn--sm" type="button" aria-disabled="true">Older</button></span></div>',
    sub="newest first; every write, sign-in and refusal", id_="p-audit", flush=True)

AUDIT_SIDE = card("About this log", facts([
    ("Rows", "<b>8</b>"), ("Verified", "rows 1 to 6"), ("Damaged", '<b class="tinted tone-failed">row 7</b>'), ("Not verified", "row 8"),
    ("Each row keeps", "who, what, target, outcome, reason and a hash of the row before"),
    ("Who sees it", "operators only; viewers do not see this page")], cols=1), id_="p-audit-about")

AUDIT_CSS = """
.au-who { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.au-who > span:last-child { display: flex; flex-direction: column; line-height: 16px; }
.au-who small { font-size: 11px; color: var(--ink-muted); }
.au-av { width: 28px; height: 28px; font-size: 11px; }
.au-bad td { background: var(--failed-tint); }
.tbl tbody tr.au-bad:hover td { background: var(--failed-tint); }
.au-dmg { display: block; max-width: 230px; font-size: 12px; line-height: 17px; color: var(--ink); }
.au-dmg b { color: var(--failed-ink); }
"""

def audit():
    inner = CHAIN + AUDIT_FILTERS + f'<div class="cols"><div class="stack">{AUDIT_TABLE}</div><div class="stack">{AUDIT_SIDE}</div></div>'
    return shell("Settings", settings_tabs("Audit log") + inner, "Audit log", sub="Hash-chained. Every write, who made it and what came of it.")

write("AuditScreen", card_marker("Screens", 1100, 1440, "Audit log: the hash chain's state first, then every write and sign-in, with a damaged row flagged"),
      "Audit log", audit(), AUDIT_CSS)
readme("AuditScreen", """
The audit log lists every write, sign-in and refusal in a hash chain, and says first whether the chain still holds.

**How a person uses it.**
- **Chain state.** The banner on top says how far the chain is verified. When a row is damaged, it says what that means and what to do: keep the file, compare it with a backup.
- **Filters.** A search for targets and reasons, plus closed lists for who, actor role, action and outcome. The agent role finds applied receipts and refused or compensated attempts without hiding damaged rows. The role *none (no session)* finds the rows written without a session, which show `none` under the name `anonymous`: failed sign-ins, refused links and requests, and sign-outs with no session to end.
- **The table.** Seq, At (UTC), Who (name and role), Action, Target, Outcome (a badge with a glyph and a word: ok, refused, damaged, not verified) and Reason.
- **A damaged row** is tinted red with its sentence inline. Rows after it are marked *not verified*.
- **About this log.** A side card summarises rows, verified range and who can see the page (operators only).

**Panels.** `p-audit`, `p-audit-about`, and the chain banner.

**The server provides.**
- The rows, newest first, 50 per page.
- Each row's verification state.
- The first damaged row, if any.

**Fixture note.** Rows 1 to 6 come from the fixture. Rows 7 (damaged) and 8 (not verified) are sample data, there to show the damaged state.
""")

# =====================================================================================
# 3. SIGN-IN
# =====================================================================================
VARIANTS = [
    ("failed", "failed", "That token is not valid for this console", "Check that you copied all of it, or make a new one."),
    ("failed", "failed", "That sign-in code did not work", "It may be mistyped, used already or more than 5 minutes old. Run <span class='code'>pi-dispatch-console link</span> on the host for a new one."),
    ("attention", "clock", "This sign-in link was used or has expired", "A link works once, for 60 seconds. Make a new one with <span class='code'>/dispatch console</span>."),
    ("idle", "clock", "You were signed out after 60 minutes idle", "Sign in again to carry on. Nothing you were doing was lost."),
    ("idle", "hourglass", "You were signed out after 12 hours", "That is the longest a session lasts. Sign in again."),
    ("attention", "slot-held", "Your token was revoked or rotated", "Ask an operator for a new token, or make a link from pi."),
    ("idle", "shield", "Your role changed, so you were signed out", "Sign in again to carry on with your new role."),
    ("idle", "logout", "An operator ended every session", "Sign in again. Your token still works."),
    ("idle", "logout", "You signed out in another tab", "Sign in again to carry on here."),
    ("attention", "clock", "Too many sign-in attempts", "Wait a minute and try again."),
    ("failed", "config", "The console's tokens file cannot be used right now", "An operator should run <span class='code'>pi-dispatch doctor</span> on the host."),
    ("failed", "audit", "The audit log could not be written, so the sign-in was refused", "Check the console's log directory. Nothing else changed."),
    ("idle", "rerun", "The console restarted, so every session ended", "Sign in again. Nothing else changed."),
    ("attention", "slot-held", "This browser is no longer remembered", "It was removed from the remembered devices. Sign in again."),
    ("failed", "config", "The console could not check this browser's remembered sign-in", "Nothing was signed out. An operator should run <span class='code'>pi-dispatch doctor</span> on the host. Signing in with a link or a token works meanwhile, but this browser is then no longer remembered."),
    ("attention", "slot-held", "You are signed out, but this browser's remembered sign-in could not be erased", "An operator should run <span class='code'>pi-dispatch doctor</span> on the host, fix what it names, then remove this browser with <span class='code'>pi-dispatch-console device revoke</span>."),
    ("attention", "beat", "Console not reachable, retrying", "Your page stays as it is. Retrying every 5 seconds."),
    ("failed", "failed", "This computer did not let the browser in", "The request was denied, or no one answered it within a minute. Try again, or type a code from <span class='code'>pi-dispatch-console link</span>."),
    ("attention", "clock", "A sign-in request is already waiting", "Answer or close the window this computer shows first, then try again."),
    ("attention", "info", "This computer cannot show a sign-in window", "Type a code from <span class='code'>pi-dispatch-console link</span> instead, or run <span class='code'>./pi-dispatch console</span> on the host."),
]
SIGNIN = f"""<a class="skip" href="#si-code">Skip to sign-in</a>
<main id="main" class="page si-page">
  <header class="top"><a class="brandpill" href="#"><span class="brandpill__m">pi</span>pi-dispatch</a>
    <div class="top__end"><button class="roundbtn" type="button" aria-label="Theme: follows the system">{ic('theme')}</button></div></header>
  <div class="si-grid">
    <section class="si-card" id="p-signin" data-panel aria-labelledby="si-h">
      <span class="brandpill__m si-mark">pi</span>
      <h1 id="si-h">Sign in to the console</h1>
      <p class="muted">Sign in on this computer, type the sign-in code from your terminal, or paste a console token.</p>
      <form class="si-form" aria-label="Sign in on this computer">
        <button class="btn btn--primary btn--lg si-go" type="button">Sign in on this computer</button>
        <p class="si-hint">This computer shows a window asking to let this browser in. No code or token is needed, and the browser then stays signed in until you sign out, so use it on a browser that is yours.</p>
        <p class="si-hint si-wait">Allow it in the window this computer shows. The code there should be <b class="code">AB2C</b>.</p>
      </form>
      <p class="si-or">or</p>
      <form class="si-form" aria-label="Sign in with a code">
        <div class="field"><label for="si-code">Sign-in code</label><input id="si-code" class="input si-input si-code" type="text" autocomplete="one-time-code" placeholder="XXXX-XXXX" value="K7QX-9M2D"><p class="si-hint">The 8 characters <span class="code">pi-dispatch-console link</span> prints. It works once, within 5 minutes, and this browser then stays signed in until you sign out, so use it on a browser that is yours.</p></div>
        <button class="btn btn--lg si-go" type="button">Sign in</button>
      </form>
      <p class="si-or">or</p>
      <form class="si-form" aria-label="Sign in with a token">
        <div class="field"><label for="si-token">Console token</label><input id="si-token" class="input si-input" type="password" autocomplete="off" placeholder="pdc_…"></div>
        <label class="si-remember"><input type="checkbox" checked><span><b>Remember this trusted device</b><small>Stay signed in on this browser across idle time and restarts, until you sign out. Only on a browser that is yours alone.</small></span></label>
        <button class="btn btn--lg si-go" type="button">Sign in with the token</button>
      </form>
      <div class="si-help">
        <p class="si-help__h">No code yet?</p>
        <p class="muted">Run this on the host. It prints a code to type above, and a link:</p>
        {cmd('./node_modules/.bin/pi-dispatch-console link')}
        <p class="muted">On the host itself, this opens the console already signed in:</p>
        {cmd('./pi-dispatch console')}
        <p class="muted">If that file is not there:</p>
        {cmd('./node_modules/.bin/pi-dispatch console')}
        <p class="muted">On a global install: <span class="code">pi-dispatch-console link</span> and <span class="code">pi-dispatch console</span></p>
        <p class="muted">Or in pi:</p>
        {cmd('/dispatch console --link')}
        <details><summary>Make a token instead</summary><p class="muted">On the host, with your own name in place of &lt;you&gt;. In a local install it is under <span class="code">./node_modules/.bin/</span>:</p>{cmd('pi-dispatch-console token add --name <you> --role operator')}</details>
      </div>
      <p class="si-foot faint">This console answers at pi-dispatch.localhost, on this host only. Reach it here, or through an SSH tunnel.</p>
    </section>
    <section class="si-variants" aria-labelledby="si-v">
      <h2 id="si-v">What this page says</h2>
      <p class="muted si-v__s">One notice at a time, above the code field.</p>
      <div class="stack si-v__list">{''.join(banner(t, i, h, s, small=True) for t, i, h, s in VARIANTS)}</div>
    </section>
  </div>
</main>"""

SIGNIN_CSS = """
.si-page { min-height: 100vh; }
.si-grid { display: grid; grid-template-columns: 560px 480px; justify-content: center; align-items: start; gap: var(--space-8); margin-top: var(--space-6); }
.si-card, .si-card > *, .si-help > * { min-width: 0; }
.si-card { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); padding: 40px; border-radius: var(--radius-xl); background: var(--surface); }
.si-mark { width: 52px; height: 52px; font-size: 18px; }
.si-card h1 { font-size: 32px; line-height: 38px; font-weight: 800; letter-spacing: -0.02em; }
.si-form { display: grid; gap: var(--space-3); }
.si-input { height: var(--control-h); border-radius: var(--radius-pill); padding: 0 20px; font-family: var(--font-mono); }
.si-go { width: 100%; }
.si-code { letter-spacing: 0.12em; text-transform: uppercase; }
.si-hint { margin-top: 6px; font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.si-or { display: flex; align-items: center; gap: var(--space-3); font-size: 12px; color: var(--ink-faint); }
.si-or::before, .si-or::after { content: ""; flex: 1; height: 1px; background: var(--line); }
.si-remember { display: flex; gap: 10px; align-items: flex-start; font-size: 13px; line-height: 18px; cursor: pointer; }
.si-remember input { flex: none; width: 16px; height: 16px; margin-top: 1px; accent-color: var(--ink); }
.si-remember span { display: grid; gap: 2px; min-width: 0; }
.si-remember b { font-weight: 650; }
.si-remember small { color: var(--ink-muted); }
.si-help { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: var(--space-4); border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.si-help .cmd { background: var(--surface); }
.si-help__h { font-weight: 650; }
.si-foot { font-size: 12px; }
.si-variants h2 { font-size: 17px; font-weight: 650; }
.si-v__s { font-size: 13px; margin: 4px 0 var(--space-3); }
.si-v__list { gap: 8px; }
.si-v__list .banner { background: var(--surface); box-shadow: inset 0 0 0 1px var(--line); }
.si-v__list .banner .tile { background: var(--tone-tint); }
@media (max-width: 760px) { .si-grid { grid-template-columns: minmax(0, 1fr); gap: var(--space-5); margin-top: 0; } .si-card { padding: var(--space-5); } .si-card h1 { font-size: 26px; line-height: 32px; } }
"""

write("SignIn", card_marker("Screens", 1280, 1440, "Sign in: on this computer, with a code to type or with a token, help on where they come from, and every notice this page can show"),
      "Sign in", SIGNIN, SIGNIN_CSS)
readme("SignIn", """
Sign-in is a single centered card: sign in on this computer, type the sign-in code from your terminal, or paste a console token, with help that says exactly where they come from.

**How a person uses it.**
- **Sign in on this computer.** Where the console can show a window on the host's desktop (macOS, or Linux with a desktop and `zenity` or `kdialog`), the card leads with this button. Pressing it makes the host show a window asking to let this browser in, with a 4-character code; the page shows the same code, *AB2C* here, and waits. Allow signs this browser in and it stays signed in until it signs out; Deny, or no answer within a minute, says so. A job's container can send a request but cannot click a window on the person's screen, which is why the window is what lets a browser in. Where the console cannot show a window, the button is not drawn.
- **The sign-in code.** A person types the 8 characters `pi-dispatch-console link` printed, such as `K7QX-9M2D`, and presses *Sign in*. Capitals or not, with the dash or without, and an O for a zero or an I or L for a one all work. A code works once, within 5 minutes, and the browser it signs in stays signed in until it signs out, which the hint under the field says, so a person uses it on a browser that is theirs.
- **The token.** Below a rule marked *or*, a person can paste a console token instead and press *Sign in with the token*.
- **Remember this trusted device.** A box under the token field, ticked to start with, keeps this browser signed in across idle time and restarts until it signs out. Untick it on a browser that is not yours alone. It is drawn only where the console would remember the browser: never on a Windows host, and never over plain HTTP across a network.
- **No code yet.** The help block leads with the command that prints a code, `./node_modules/.bin/pi-dispatch-console link` on the host. Then, for a person at the host itself, the one command to remember, `./pi-dispatch console` in the deployment folder, which opens the console signed in, its spelling for a folder without that shortcut, both commands on a global install, and `/dispatch console --link` in pi, each with a copy button. Making a token, `pi-dispatch-console token add --name <you> --role operator` on the host, sits in a disclosure below them.
- **Arriving from elsewhere.** A person who opens a console page from another site and is signed in goes straight to that page. A person who is not signed in returns to that page after signing in with a code or a token.
- **Notices.** One notice at a time sits above the code field, each saying what happened and what to do.
  - Why a session ended: 60 minutes idle (an open live tab does not count), the 12-hour maximum, a revoked or rotated token, a changed role, an operator ending every session, signing out in another tab, a console restart, or a remembered device being removed. A remembered sign-in that could not be checked or erased says so.
  - Why a sign-in was refused: a wrong token, a code that did not work, a used or expired link, too many attempts (5 a minute), a tokens file the console cannot use, or an audit log it cannot write.
  - Why signing in on this computer did not work: the window was denied or not answered, a request was already waiting, or this computer cannot show a window.
  - "Console not reachable, retrying" keeps the page instead of going to the browser's error page.
- **Where it answers.** The footer says the console answers at `pi-dispatch.localhost`, on this host only: a name of the console's own, so its cookies are sent to no other local web server.
- **From a phone or a second computer.** Where the host turned on `PI_CONSOLE_LAN=1`, a device on the same network opens the console at `pi-dispatch.local`, in plain HTTP. There "this computer" would be the phone, so the card names the host instead. The button reads *Ask the host to let me in*, and the window on the host shows the device's address beside the code. The code's hint says it signs the browser in for this visit, because a browser is never remembered over the network, so the Remember box is not drawn. The approval notices name the host, and the footer says the page came over the local network in plain HTTP and that the browser can be remembered on the host or through an SSH tunnel.

**Panels.** `p-signin`.

**The server provides.** The notice as a closed reason, never echoed input: `ended=idle|max|revoked|role|all|elsewhere|restart|device|device-store|device-kept`, or the refusal (401 wrong token, 401 code that did not work, 401 link used or expired, 429 too many attempts, 503 tokens file, 500 audit log); whether this console can show a window (the button); and for a request to it, its match code and then 202 waiting, 401 denied or unanswered, 409 one already waiting, 404 no window here. Today the repo's login page says nothing about why a session ended; the `ended` reason is the change this design asks for.

**Fixture note.** The match code `AB2C`, the code `K7QX-9M2D` in the field, the token placeholder `pdc_…` and the 5-second retry interval are sample values.
""")

# =====================================================================================
# 4. ERROR PAGE
# =====================================================================================
ERR = f"""<section class="card er-card" id="p-error" data-panel aria-labelledby="er-h">
  <span class="tile tone-idle er-tile">{ic('search', 'ic ic--lg')}</span>
  <p class="er-code">404</p>
  <h2 id="er-h" class="er-h">No run with that id</h2>
  <p class="er-s">You asked for <span class="code er-id">gh-zzzz</span>. This host's run history and the queue have no run by that id. It may be older than the history keeps, or the id may be mistyped.</p>
  <label class="search er-search">{ic('search')}<input type="search" value="gh-zzzz" aria-label="Search runs"></label>
  <div class="er-act">{btn('Go to Runs', 'primary', 'runs', sm=False)}{btn('Go to Overview', '', 'home', sm=False)}</div>
</section>
<section class="card er-421" id="p-error-421" data-panel aria-labelledby="er421-h">
  <span class="tile tone-attention">{ic('shield')}</span>
  <div class="er-421__t">
    <p class="er-code">421</p>
    <h2 id="er421-h">This console answers on 127.0.0.1 only</h2>
    <p class="muted">Your browser asked for <span class="code">myhost.lan</span>, so the console refused the request. Open it through an SSH tunnel and use the local address:</p>
    {cmd('ssh -L 7788:127.0.0.1:7788 build3')}
  </div>
</section>"""

ERR_CSS = """
.er-card { display: flex; flex-direction: column; align-items: center; gap: var(--space-3); padding: 56px var(--space-6); text-align: center; }
.er-tile { width: 64px; height: 64px; border-radius: 20px; }
.er-code { font-family: var(--font-mono); font-size: 13px; font-weight: 700; color: var(--ink-muted); }
.er-h { font-size: 36px; line-height: 42px; font-weight: 800; letter-spacing: -0.02em; }
.er-s { max-width: 560px; color: var(--ink-muted); font-size: 15px; line-height: 22px; }
.er-id { color: var(--ink); font-weight: 700; }
.er-search { width: 420px; max-width: 100%; background: var(--surface-2); margin-top: var(--space-2); }
.er-act { display: flex; gap: 8px; flex-wrap: wrap; justify-content: center; }
.er-421 { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: var(--space-4); align-items: start; max-width: 760px; justify-self: center; width: 100%; }
.er-421__t { display: grid; gap: 8px; }
.er-421 h2 { font-size: 20px; line-height: 26px; font-weight: 750; }
.er-421 .muted { font-size: 14px; }
"""

def error_page():
    return shell("Runs", ERR, "Page not found", sub="The console could not find what this address points to.")

write("ErrorPage", card_marker("Screens", 1100, 1440, "Error pages with the nav: 404 for an unknown run id, and a 421 for a refused host"),
      "Page not found", error_page(), ERR_CSS)
readme("ErrorPage", """
Error pages keep the console's nav and say in one sentence what went wrong and how to get back, instead of raw JSON.

**How a person uses it.**
- **404.** The page names the id the person asked for, says where the console looked and why it may be missing, and offers a search pill already filled with that id, plus Runs and Overview.
- **404 for a short link.** A short link such as `/run/acme/web/999` that no run answers gets the same card, saying no run on that issue or request was found, with the search pill filled with `acme/web#999`. The search finds any target that holds that text, so it may list `#9990` as well. When two of the deployment's forges both have runs on the same repository path and number, the link opens that same search instead of guessing.
- **503 for a short link.** When this host's run history, the fleet's run mirror or the queue could not be read, the card says the console cannot tell whether the issue or request has a run, rather than claiming there is none, with the same search.
- **421.** The console only answers on 127.0.0.1. The page names the host the browser asked for and gives the SSH tunnel command to copy.
- **400** follows the same pattern: the field it could not use, by name, and a way back.
- Error pages carry the same CSP and escaping as every page. The API keeps answering in JSON.

**Panels.** `p-error`, `p-error-421`.

**The server provides.** The status, a fixed sentence from the reason catalog, the requested id (escaped), the issue or request a short link names (rebuilt from the link, escaped), and for 421 the Host it refused.

**Fixture note.** These are sample values: the id `gh-zzzz`, the short link `/run/acme/web/999`, the host `myhost.lan`, and the tunnel command with port 7788.
""")

print("config, audit, sign-in, error written")
