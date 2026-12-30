"""An automation's settings, all in sight, and when it may run (#1675, #1693). The owner on 28 Dec: some automation features are missing, like pause
times. The Edit tab had them behind seven lines that open, and its card was never drawn calm; quiet hours stood in Settings alone; and quiet hours for
one automation, or a pause until a time, pi-dispatch can't do yet.

WorkAutomationEditCalm is the Edit tab: a line for every setting, with its value. FIELDS says which line has which field of the triggers file, and this
generator fails when docs/triggers.md names a field that has no line, so a setting added later can't be forgotten here.
WorkQuietHours is the part that shows and sets when something may run, wherever it stands."""
import re
from pathlib import Path
from gen_work28 import *
from hours import *

# line on the Edit tab -> the fields of the triggers file it holds
FIELDS = {
    "Quiet hours": [], "Waits for": ["waitFor"], "Shares a lock": ["locks", "repositoryLock"], "At once": [], "At a plan's reserve": ["quotaReserve"],
    "Called": ["name", "off"], "Starts when": ["on"], "Does": ["flow", "command", "task"], "Your instructions": ["instructions"], "Tries side by side": ["replicas"], "Review after it": ["review", "reviews"], "Repairs": ["followUp"], "Merging": ["mergeGrant", "mayMerge"],
    "A run, paid": ["maxCostUsd"], "A run, on a plan": ["maxSubscriptionUsd"], "A plan's extra credit": ["planCredit"], "Turns": ["maxTurns"], "A run takes": ["maxMinutes"], "No sign of life": ["idleTimeoutMinutes"], "No step by the model": ["stallTimeoutMinutes"],
    "Draws from": ["models", "model", "provider", "modelSelection", "fallbackModels", "agent"], "Thinking": ["thinkingLevel"], "Signed in as": ["logins"], "Side work": ["auxiliaryModels"],
    "May ask you": ["awaitInput", "question"], "Council first": ["council"], "Waits for an answer": ["pauseHours", "whilePaused"], "A raise": ["gates", "gateTimeout", "gateBudgetRaiseUsd"], "Keeps its session": ["resume"], "Hears your comments": ["steer"],
    "Keys": ["secrets", "secretFiles", "secretsProfile", "secretBundle"], "MCP servers": ["mcp"], "Extensions": ["packages", "excludeExtensions", "excludeExtensionTools"], "Tools": ["excludeTools", "noTools", "tools"], "May reach": ["egress", "network"], "Private devices": ["privateEndpoints"], "What web knows": ["knowledge", "portfolio"],
    "Machine": ["worker", "requires"], "Runs in": ["backend", "image"], "Skills folder": ["skillsDir"], "Memory and CPUs": ["memory", "cpus"], "Shows its steps": ["progress", "statusComment"], "After a crash": ["recover"], "May propose": ["proposeNotes", "proposeViews", "healthRepair"],
}
# on another kind of automation: under the line, in Other kinds
OTHER = {"kind", "folder", "repository", "github", "onlyWhenOff", "retainSandbox", "roadmap", "roadmapDrive", "main", "mode", "issue", "queryLogs"}
# words of docs/triggers.md after "run." that are no field: file names, a run's record, and settings of the deployment
NO_FIELD = {"mjs", "json", "log", "id", "ran", "loaded", "outcome", "outcomeNote", "startedAt", "finishedAt", "test", "backends", "modelId", "plist", "mainCredential", "packageCanary", "trigger", "reason", "md", "started"}


def fields_without_a_line():
    text = (Path(__file__).resolve().parents[2] / "docs" / "triggers.md").read_text()
    named = set(re.findall(r"`run\.([a-z][A-Za-z]+)", text))
    part = text[text.index("## Optional `run` fields"):text.index("## Allowing a job to land its change")]
    named |= set(re.findall(r'^- `"([a-z][A-Za-z]+)"', part, re.M))
    return sorted(named - {f for fs in FIELDS.values() for f in fs} - OTHER - NO_FIELD)


missing = fields_without_a_line()
assert not missing, f"docs/triggers.md names settings that no line of WorkAutomationEditCalm has: {missing}. Give each a line and add it to FIELDS."
PC = ("**Built (#1710), by the rules of #1675**, at `/automation/triggers/<row>/edit`. It took the place of the card of #1359. "
      "Where the console differs: Pause until, and quiet hours for one automation, wait for #1693; a setting that only a person sets keeps its own Preview on its line, since it is a change of its own; "
      "The memory its runs used is said, and not drawn as a bar. A plan's extra credit is still used only where an automation says so, after every plan in the list, until #1751 is built.")
NQ = "**Planned (#1693).** Not built, but for the windows that Settings has today."
BOTH = [(WORKDAYS, 20, 4), (WEEKEND, 0, 6)]


def edit_calm():
    own = []

    def g(t, rows, id_, help_="", end=""):
        own.extend(r[0] for r in rows if r[2])
        return wcard(t, sets(rows), id_=id_, help_=help_, end=end)
    when = wcard("When it may run", f'<div class="wh"><div>{hours(BOTH, FRONTEND)}</div><div>' + sets([("Quiet hours", "web, 20:00 to 04:00 on weekdays", 0), ("", "everything, 00:00 to 06:00 in the weekend", 0), ("Waits for", "nothing", 0), ("Shares a lock", "web-test-stack", 1), ("At once", "2, web&#39;s limit", 0), ("At a plan&#39;s reserve", "it waits", 0)]).replace("<span></span>", '<span class="vh">Quiet hours</span>') + "</div></div>",
                 id_="p-waec-when", end=btn("Pause until", "", "pause") + btn("Add quiet hours", "", "plus"))
    does = g("What it does", [("Called", "Fix frontend issues", 1), ("Starts when", "an issue gets pi:frontend", 1), ("Does", "the skill frontend-fix", 1), ("Your instructions", "2 lines", 1), ("Tries side by side", "1", 0), ("Review after it", "Reviewers, $0.30", 1), ("Repairs", "3 rounds, $6.00", 1), ("Merging", "yours for now", 1)], "p-waec-does")
    spend = g("What it may spend", [("A run, paid", "$5.00", 1), ("A run, on a plan", "$20.00 list price", 1), ("A plan&#39;s extra credit", "first, when it is full", 0), ("Turns", "60", 1), ("A run takes", "no limit", 0), ("No sign of life", "stops after 15m", 0), ("No step by the model", "off", 0)], "p-waec-spend")
    asks = g("When it needs you", [("May ask you", "yes", 1), ("Council first", "yes, as web does", 0), ("Waits for an answer", "4h, paused", 1), ("A raise", "up to $8.00, for 7 days", 1), ("Keeps its session", "14 days", 1), ("Hears your comments", "yes", 1)], "p-waec-asks")
    gets = g("What its jobs get", [("Keys", "web has none", 0), ("MCP servers", "sentry", 1), ("Extensions", "all", 0), ("Tools", "all", 0), ("May reach", "everyone&#39;s list", 0), ("Private devices", "none", 0), ("What web knows", "told", 1)], "p-waec-gets")
    model = wcard("Its models", f'<a class="ew-p" href="#"><b>Strong</b>{mix_line(MIX_API)}</a>' + sets([("Thinking", "medium", 0), ("Signed in as", "each plan&#39;s own", 0), ("Side work", "the same model", 0)]), id_="p-waec-model", help_="Pool", end=btn("Use another pool", "", "layers"))
    where = g("Where it runs", [("Machine", "any", 0), ("Runs in", "Docker, pi-job", 0), ("Skills folder", "none", 0), ("Memory and CPUs", "8 GiB and 4, as web", 0), ("Shows its steps", "yes", 1), ("After a crash", "starts over", 0), ("May propose", "nothing", 0)], "p-waec-where")
    # under the line
    inp = lambda l, v, u="", ph="": f'<label class="field"><span class="field__label">{l}</span><span class="ew-u"><input class="input" type="text" value="{v}"{f" placeholder={chr(34)}{ph}{chr(34)}" if ph else ""}>{u}</span></label>'
    bar = wcard("A change is not saved yet", '<div class="ew-bar"><span><b>2 changes</b><small>Turns: 60 to no limit. Memory: 8 to 4 GiB.</small></span>' + btn("Discard", "ghost") + btn("Preview the change", "primary", "eye") + "</div>" + note("The bar stands at the foot of the window until it is saved. A line that changed has a dot and its old value beside it."), id_="p-waec-bar")
    room = wcard("Memory and CPUs opens this", '<div class="ew-f">' + inp("Memory", "4", "GiB") + inp("CPUs", "", "", "4, as web") + "</div>" + size_line() + acts(btn("Done", "primary"), btn("Use web&#39;s size", "ghost")) + note("An empty box takes web&#39;s size. It counts for the jobs in line too."), id_="p-waec-room")
    time_ = wcard("A run takes opens this", '<div class="ew-f ew-f--3">' + inp("A run takes at most", "", "minutes", "no limit") + inp("Stop after no sign of life", "", "minutes", "15") + inp("Stop after no step by the model", "", "minutes", "off") + "</div>" + acts(btn("Done", "primary")) + note("The job gets a warning at 70% of its time. Its longest run in 30 days took 48 minutes."), id_="p-waec-time")
    credit = wcard("A plan&#39;s extra credit opens this", '<ul class="setl">' + swrow("Go on with the plan&#39;s credit when the plan is full", "Claude Max has $61.90 of credit left until 3 Jan. A run then takes at most $5.00 of it, its own limit") + "</ul>" + note("On from the start, for each automation with a limit in dollars. Off here keeps the credit for the others."), id_="p-waec-credit")
    lock = wcard("Shares a lock opens this", '<ul class="setl">' + swrow("web-test-stack", "one job at a time, of 3 automations") + swrow("Give it back while it waits for you", "pi takes it again before it goes on") + "</ul>" + acts(btn("Another lock", "", "plus")), id_="p-waec-lock")
    kinds = wcard("Other kinds have these too", '<div class="ew-k"><div><h3 class="wf-h3">On a schedule</h3>' + sets([("Starts", "every day at 03:00", 1), ("Next", "tomorrow, 03:00", 0), ("In", "the folder site, on mini1", 1), ("Its task", "2 lines", 1), ("Only while a target is off", "always", 0), ("Its forge&#39;s token", "none", 0), ("Keeps its sandbox", "no", 0)]) + acts(btn("Start it now", "", "play")) +
                  '</div><div><h3 class="wf-h3">After a merge</h3>' + sets([("Starts", "a merge changes src/**", 1), ("Says it works", "the skill smoke-test", 1), ("While main fails", "merges of those files wait", 0), ("Fixes it with", "Fix frontend issues", 1), ("Shows on pull requests", "yes", 1)]) +
                  '</div><div><h3 class="wf-h3">A pull request, or a close</h3>' + sets([("Starts", "a review asks for changes", 1), ("Of whom", "anyone with write access", 0), ("One time only", "no", 0), ("Wait until it is quiet", "10 seconds", 0)]) + "</div></div>" + note("A roadmap&#39;s keeper adds the project it keeps, its hour, and how far it may drive. Always on, watching and learning have a form of their own."), id_="p-waec-kinds")
    states = wcard("In every state", tile_row(
        state_tile(None, "Set here", "Only the lines with a value of their own. All of them come back with All.", ""),
        state_tile(None, "Find a setting", "It looks in the names, the values, and the field in the file: idleTimeoutMinutes finds No sign of life.", ""),
        state_tile("ready", "Saved", "It says from when it counts, and which jobs in line go on as they were.", btn("Undo", "", "rerun")),
        state_tile("fix", "Refused", "The reason stands on its line. Nothing was changed.", ""),
        state_tile("fix", "The page is out of date", "Someone saved this automation meanwhile. Your changes stay on the page, beside the new values.", btn("Read it again", "")),
        state_tile(None, "A setting this kind can&#39;t have", "Its line is not there.", ""),
        state_tile(None, "A setting only the file can change", "Its line says so, and Copy gives the lines to paste.", ""),
        state_tile("fix", "No machine can run it", "Machine says which label is missing, and which machine is nearest.", btn("Open build3", "")),
        state_tile(None, "As a viewer", "Every line with its value. No key&#39;s name, no instructions, and nothing opens.", "")), id_="p-waec-states")
    # and the lock and the pool, whose lines the two panels above draw themselves
    pick = '<div class="ew-top">' + chips_([f"All {len(FIELDS)}", f"Set here {len(own) + 2}", f"From web and the deployment {len(FIELDS) - len(own) - 2}"]) + '<input class="wf-box wf-box--sm" type="search" aria-label="Find a setting" placeholder="Find a setting"></div>'
    return calm("Automations", "Fix frontend issues", f'{ptag("web")} When an issue is labelled pi:frontend, pi fixes it in a pull request.', pick + when + cols2_(does, spend) + cols2_(asks, gets) + cols2_(model, where), crumbs=("Automations",), end=onoff("Fix frontend issues"),
                tabs=views(["Overview", "Tasks", "Edit", "Merging", "History"], "Edit", "Automation views"), below=bar + cols2_(room, credit) + cols2_(time_, lock) + kinds + part("WorkChain", "p-wtc-secret", "p-waec-secret", "Repairs, when it holds a secret") + states)


def size_line():
    return '<div class="ew-s"><p><b>Used in 30 days</b> 2.1 GiB at most, 41 runs</p><svg width="100%" height="14" role="img" aria-label="2.1 of 4 GiB used at most, web gives 8"><rect class="hr-o" width="100%" height="14" rx="4"/><rect class="ew-u1" width="26%" height="14" rx="4"/><line class="ew-m" x1="50%" x2="50%" y1="0" y2="14"/></svg><p class="ew-l"><span>0</span><span>4 GiB, here</span><span>8 GiB, web</span></p></div>'


# ---------------------------------------------------------------- WorkQuietHours: a part
def quiet_page():
    seg = lambda label, names, on: f'<div class="field"><span class="field__label">{label}</span><div class="gl-pick" role="group" aria-label="{label}">' + "".join(f'<button type="button" class="chip{" chip--on" if i in on else ""}" aria-pressed="{"true" if i in on else "false"}">{n}</button>' for i, n in enumerate(names)) + "</div></div>"
    box = lambda l, v, w="": f'<label class="field"><span class="field__label">{l}</span><input class="input" type="text" value="{v}"{f" placeholder={chr(34)}{w}{chr(34)}" if w else ""}></label>'
    NIGHTS = [(range(7), 8, 18)]
    tidy = [(0, 3, "ok"), (1, 3, "ok"), (2, 3, "ok"), (3, 3, "plan"), (4, 3, "plan"), (5, 3, "moved", 6), (6, 3, "moved", 6)]
    on = wcard("On an automation", f'<div class="wh"><div>{hours(BOTH, FRONTEND)}</div><div><p class="qh-s"><b>It may run now.</b> Quiet from 20:00.</p>' + lines_act([(sm("clock"), "20:00 to 04:00, on weekdays<small>web</small>", btn("Change", "ghost")), (sm("clock"), "00:00 to 06:00, in the weekend<small>everything</small>", btn("Change", "ghost"))]) + acts(btn("Pause until", "", "pause"), btn("Add quiet hours", "", "plus")) + "</div></div>", id_="p-wqh-on", sub="Fix frontend issues")
    opts = "".join(f'<li><label class="op{" op--on" if i == 3 else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{a}</b><small>{b}</small></span></label></li>' for i, (a, b) in enumerate([("For an hour", "until 16:39"), ("Until tonight", "18:00"), ("Until tomorrow", "Thu, 08:00"), ("Until Monday", "14 Dec, 08:00"), ("Pick a day and time", "31 days at most")]))
    until = wcard("Pause until opens this", f'<ul class="ops qh-o">{opts}</ul>' + say("<b>What comes in waits, and runs after it.</b> What runs now goes on. To drop what comes in, switch it off.") + acts(btn("Pause until Monday, 08:00", "primary", "pause"), btn("Cancel", "ghost")), id_="p-wqh-until")
    paused = wcard("Paused", f'<p class="qh-s"><b>Paused until Monday, 08:00.</b> 3 tasks wait. By sam, today.</p>' + hours(BOTH, FRONTEND[:4], until=(7, 8)) + acts(btn("Run again now", "", "play"), btn("Change", "ghost", "edit"), btn("Undo", "ghost", "rerun")), id_="p-wqh-paused")
    edit = wcard("Add quiet hours opens this", '<div class="wh"><div class="qh-f">' + seg("For", ["Tidy the site folder", "ops", "Everything"], (0,)) + '<div class="ew-f">' + box("Quiet from", "08:00") + box("Until", "18:00") + "</div>" + seg("On", DAYS, range(7)) + '<div class="ew-f">' + box("Between dates", "", "always") + '<label class="field"><span class="field__label">Time zone</span><select class="select"><option>Europe/Amsterdam</option></select></label></div></div><div>' +
                 hours([(WEEKEND, 0, 6)], tidy, new=NIGHTS, says="New: quiet every day 08:00 to 18:00. Already quiet: Saturday and Sunday 00:00 to 06:00, from everything") + say("<b>No start moves.</b> It starts at 03:00. On Saturday and Sunday it starts at 06:00 already, when the quiet hours of everything end.") + acts(btn("Preview the change", "primary", "eye"), btn("Cancel", "ghost")) + "</div></div>", id_="p-wqh-edit")
    row = lambda w, d, who, n, end=btn("Change", "", "edit"): (sm("clock"), f"{w}<small>{d}</small>", f'<span class="qh-w">{who}<small>{n}</small></span>{end}')
    all_ = wcard("All quiet hours", '<ul class="cl cl--act cl--say">' + "".join(f'<li><a href="#">{m}<span>{t}</span></a>{b}</li>' for m, t, b in [
        row("20:00 to 04:00", "on weekdays", ptag("web"), "4 automations"), row("00:00 to 06:00", "in the weekend", "everything", "25 automations"), row("08:00 to 18:00", "every day", "Tidy the site folder", "1 automation"), row("Until Mon 14 Dec, 08:00", "a pause, by sam", "Fix frontend issues", "3 tasks wait", btn("Run again now", "", "play"))]) + "</ul>" + acts(btn("Add quiet hours", "", "plus"), btn("Pause everything", "ghost", "pause")), id_="p-wqh-all", sub="the same list on Automations, in Settings and on each project")
    what = wcard("What waits, and what goes on", '<div class="ew-k ew-k--2"><div><h3 class="wf-h3">It waits</h3>' + says_([("bolt", "A start, from anywhere", "in line, and no money is held"), ("clock", "A schedule", "once after it, however many starts fell in it"), ("rerun", "A repair and a review", "they start work too")]) + '</div><div><h3 class="wf-h3">It goes on</h3>' + says_([("running", "A run that is at work", "until it ends"), ("comment", "Your answer to a question", "it is kept, and pi goes on after it"), ("done", "An issue that was closed meanwhile", "its job ends without a run")]) + "</div></div>", id_="p-wqh-what")
    states = wcard("In every state", tile_row(
        state_tile(None, "Quiet now", "It says until when, and how many tasks wait.", btn("Start one now", "")),
        state_tile(None, "None set", "One line: it may run at any time.", btn("Add quiet hours", "", "plus")),
        state_tile(None, "Two at the same time", "They add up. It may run when the last one ends.", ""),
        state_tile("fix", "No open hour in the week", "Together they cover the whole week, so nothing starts. It names both.", btn("Change", "")),
        state_tile(None, "You start one yourself", "It waits too, until 04:00, and says so. The button starts it now, for this one time.", btn("Start it now", "", "play")),
        state_tile(None, "The night the clock changes", "It follows the clock of its time zone, twice through the hour that comes twice.", ""),
        state_tile("fix", "The worker does not read the file", "The hours are saved and nothing waits. It says which setting is missing.", btn("Open Settings", "")),
        state_tile("fix", "The hours could not be read", "The week is not drawn and says so. It never draws an open week in its place.", ""),
        state_tile("fix", "A machine is too old for it", "Its jobs wait, and start after its upgrade.", btn("Open build3", "")),
        state_tile(None, "As a viewer", "The week and the hours. No name of a folder, and nothing to press.", "")), id_="p-wqh-states")
    phone = wcard("On a line", '<ul class="au">' + "".join(auto_li_(*r) for r in [("Fix frontend issues", "paused until Mon 14 Dec, 08:00, and 3 tasks wait", "p"), ("Triage new api issues", "quiet until 06:00, and 1 task waits", "q"), ("Tidy the site folder", "runs at 03:00, quiet from 08:00", "o")]) + "</ul>", id_="p-wqh-line", sub="in the list of automations")
    body = on + cols2_(until, paused) + edit + all_ + cols2_(phone, what) + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


def auto_li_(n, w, k):
    return f'<li><i class="hr-i hr-i--{k}" aria-hidden="true"></i><a class="au-n" href="#"><b>{n}</b><small>{w}</small></a></li>'


CSS30 = """
.ew-top { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; } .ew-top .wf-box { width: 240px; } .sets .vh + small { margin-left: auto; } .vh { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.ew-p { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 14px; align-items: center; padding: 4px 0 12px; border-bottom: 1px solid var(--line); color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.ew-f { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; } .ew-f--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); align-items: end; } .ew-u { display: flex; align-items: center; gap: 10px; color: var(--ink-muted); font-size: 13.5px; }
.ew-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; padding: 14px 18px; border-radius: 18px; background: var(--surface-2); } .ew-bar > span { flex: 1 1 260px; font-size: 14.5px; line-height: 20px; } .ew-bar small { display: block; color: var(--ink-muted); font-size: 13px; }
.ew-s { margin: 16px 0 14px; font-size: 13.5px; line-height: 19px; color: var(--ink-muted); } .ew-s p { margin: 0 0 6px; } .ew-s b { color: var(--ink); } .ew-s svg { display: block; } .ew-u1 { fill: var(--running); } .ew-m { stroke: var(--ink); stroke-width: 2; } .ew-s .ew-l { display: flex; justify-content: space-between; margin: 5px 0 0; font-size: 12.5px; }
.ew-k { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 32px; } .ew-k--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.qh-s { margin: 0 0 12px; font-size: 15px; line-height: 22px; } .qh-o { grid-template-columns: repeat(2, minmax(0, 1fr)); margin-bottom: 14px; } .qh-o .op--on.op--on { box-shadow: inset 0 0 0 2px var(--ink); background: var(--surface-2); } .qh-o .op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--ink); } #p-wqh-edit .hr-k + *, #p-wqh-edit .hr-k + * + * { margin-top: 14px; } .qh-f { display: grid; gap: 16px; } .qh-w { display: grid; justify-items: end; font-size: 13.5px; line-height: 19px; text-align: right; } .qh-w small { color: var(--ink-muted); font-size: 12.5px; } #p-wqh-line .au li { grid-template-columns: 22px minmax(0, 1fr); }
@media (max-width: 760px) { .ew-k, .ew-k--2, .ew-f--3, .qh-o { grid-template-columns: minmax(0, 1fr); gap: 16px; } .qh-o { gap: 8px; } .ew-top .wf-box { width: 100%; } .qh-w { justify-items: start; text-align: left; } }
"""
CARDS30 = [("WorkAutomationEditCalm", 3600, 1440, "An automation's Edit tab, calm: every setting it can have, with its value", "Fix frontend issues, Edit, calm", edit_calm),
           ("WorkQuietHours", 2600, 1200, "When something may run: quiet hours and a pause until a time, wherever they stand", "Quiet hours", quiet_page)]
TABLE = "| Line | In the triggers file |\n|---|---|\n" + "".join(f"| {k} | {', '.join(f'`run.{f}`' if f not in ('name', 'off', 'on') else f'`{f}`' for f in fs) or 'not there: ' + ('pause-windows.json' if k == 'Quiet hours' else 'scoped limits')} |\n" for k, fs in FIELDS.items())
README30 = {
    "WorkAutomationEditCalm": rd("An automation's Edit tab, calm: every setting it can have, a line each, with its value.",
                                 "- **Every setting is in sight.** A line has its name and its value. A value set here is bold. One that comes from the project or the deployment is grey, and says the value it has, never only that it is not set.\n"
                                 "- **When it may run** leads: its week, with the quiet hours, its runs and now (WorkQuietHours), and beside it what makes a job wait. **Pause until** and **Add quiet hours** stand on it.\n"
                                 "- **What it does**: what starts it, its skill and your instructions, and what comes after: the review, the repairs, the merging.\n"
                                 "- **What it may spend**: dollars, a plan's own limit and its extra credit, turns, and time.\n"
                                 "- **When it needs you**: whether it may ask, who looks first, how long its sandbox waits paused, and what a raise takes.\n"
                                 "- **Its models**, **What its jobs get** and **Where it runs** have the rest. Its pool opens as WorkPoolPick has it.\n"
                                 "- **A line opens in place** and shows its fields. Drawn here are the ones no card had before: memory and CPUs, how long a run takes, a plan's extra credit, and a lock with giving it back.\n"
                                 "- **The chips** show all, the ones set here, or the ones that come from elsewhere. **Find a setting** looks in the names, the values and the field's name in the file.\n"
                                 "- **A change is not saved by itself.** The bar at the foot counts what changed, with the old and the new value, and Preview the change. Then it is as today: the change in words, Confirm, Undo.\n"
                                 "- **Another kind** has its own lines too, under Other kinds: a schedule its hours, its folder and Only while a target is off; after a merge its paths, its proof and what fixes main; a pull request whose review counts.\n\n"
                                 "**Which line has which field.**\n\n" + TABLE + "\nOther kinds: " + ", ".join(f"`run.{f}`" for f in sorted(OTHER - {"kind", "mode", "issue", "queryLogs"})) + ". The generator fails when `docs/triggers.md` names a field that no line has.",
                                 ["p-waec-when", "p-waec-does", "p-waec-spend", "p-waec-asks", "p-waec-gets", "p-waec-model", "p-waec-where", "p-waec-bar", "p-waec-room", "p-waec-credit", "p-waec-time", "p-waec-lock", "p-waec-kinds", "p-waec-states"],
                                 "The triggers file, each value with where it comes from (#1359); the pause windows that hold this automation (#1693); its runs of this week; the memory its runs used in 30 days.",
                                 "The owner on 28 Dec: some automation features are missing. They were there, behind seven lines that open and two folded tables of 45 fields, and some had no place in any drawing. A person can't look for a setting that he doesn't know. So each has a line, and grey says what holds without him.\n\nIt stays inside the bounds of a calm page (design/system/README.md), which check.py measures.", PC),
    "WorkQuietHours": rd("When something may run: its quiet hours, a pause until a time, and its runs, wherever that stands.",
                         "- **The week** is drawn once and used everywhere: a row for each day, its width is 24 hours. Blue is open, grey is quiet, strong grey is a pause. Its runs stand on it as dots, a start to come as a ring, and a start that has to wait has a dashed ring where it was. The blue line is now.\n"
                         "- **Quiet hours** come back every day or on the days you pick, for one automation, a project, a repository or folder, or everything. They add up: it may run when none is on. A line says for whom each is.\n"
                         "- **Pause until** is one time: for an hour, until tonight, tomorrow or Monday, or until a time you pick, 31 days at most. It applies at once, with an Undo, and ends by itself.\n"
                         "- **What comes in waits, and runs after it.** That stands on the pause, beside the switch that drops it.\n"
                         "- **Add quiet hours** draws the new hours in the week while you type, and says which starts move and to when. Then Preview and Confirm.\n"
                         "- **All quiet hours** is one list, on Automations, in Settings and on a project, with how many automations each holds. A pause stands in it too.\n"
                         "- **A run you start yourself waits too.** It says until when, with **Start it now** beside it, which lets this one through and leaves the hours as they are. An agent has no such button. Decided on 28 Dec.\n"
                         "- **On a line**, such as in the list of automations, it is a word: paused until, or quiet until, and how many tasks wait.\n"
                         "- **What is built and what is not**: a window for a repository, a folder or everything is, in Settings (WorkDefaultsCalm). One for an automation or a project, and Pause until, come with #1693. Until then the choice For has what can be chosen, and Pause until is not there.",
                         ["p-wqh-on", "p-wqh-until", "p-wqh-paused", "p-wqh-edit", "p-wqh-all", "p-wqh-line", "p-wqh-what", "p-wqh-states"], "The pause windows with their scope, time zone, days and dates, and the pauses until a time (#1693); the starts to come of each schedule, moved to where they really start; how many jobs wait, and for which window.",
                         "The owner missed pause times on 28 Dec. They stood in Settings, as a table of windows, far from the automation that waits. A person asks two things: may it run now, and when does it go on? A week answers both without a sentence.", NQ),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS30:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + POOL_CSS + REQ_CSS + CSS27 + CSS28 + HOURS_CSS + CSS30)
        if name in README30:
            readme(name, README30[name])
    print("work first, an automation's settings and quiet hours, written")
