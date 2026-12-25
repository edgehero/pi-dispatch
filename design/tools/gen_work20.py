"""Work first (#1352): several logins for one subscription provider, and the API credit a plan includes, 24 Dec.

Cards:
- WorkLogins (#1605): several logins side by side, which work uses which one, what a full one does, and going on with the next
  one, off by default. A part of Connections, of a project's Settings and of an automation's Edit tab, so the console gains no page.
- WorkPlanCredit (#1606): the plan first, then the credit it includes, then wait. A third line on Spend, set up on Connections."""
from gen_work19 import *

PLOG = ("**Planned (#1605).** Not built. Today one login of each provider is active, and every job on that provider shares its limits.")
PCRD = ("**Planned (#1606).** Not built. Today a job waits for the reset when its plan is full, and the API credit the plan includes stays unused.")


def pick_(label, value, hint="", more=()):
    return (f'<label class="field"><span class="field__l">{label}</span><select class="select">' + "".join(f"<option>{o}</option>" for o in (value, *more)) +
            f'</select>{f"<span class={chr(34)}field__hint{chr(34)}>{hint}</span>" if hint else ""}</label>')


def text_(label, value, hint="", kind="text"):
    return f'<label class="field"><span class="field__l">{label}</span><input class="input" type="{kind}" value="{value}">{f"<span class={chr(34)}field__hint{chr(34)}>{hint}</span>" if hint else ""}</label>'


def bullets(*items):
    return '<ul class="lgn-list">' + "".join(f"<li><b>{a}</b> {b}</li>" for a, b in items) + "</ul>"


# ---------------------------------------------------------------- WorkLogins
def login(name, plan, cid, host, meters, used, act="", default=False, state=("ok", "done", "Signed in"), credit=""):
    tone, glyph, word = state
    return (f'<article class="lgn"><div class="lgn__h"><b>{name}</b>{"<span class=" + chr(34) + "chip" + chr(34) + ">Default</span>" if default else ""}'
            f'<span class="badge tone-{tone}">{ic(glyph, "ic ic--sm")}{word}</span></div><p class="lgn__p">{plan} · {code(cid)} · kept on {host}</p>'
            f'<div class="lgn__m">{meters}</div>{f"<p class={chr(34)}lgn__u{chr(34)}><b>Included credit</b> {credit}</p>" if credit else ""}<p class="lgn__u">{used}</p>{acts(act) if act else ""}</article>')


def logins_page():
    grid = "".join([
        login("Claude, work", "Claude Max", "claude-team", "mini1", meterrow("5 hours", "resets 17:10", 1, "100%", "100%") + meterrow("Week", "resets Mon 00:00", .61, "61%", "100%"),
              "<b>Used by</b> everything without a login of its own", default=True, state=("attention", "hourglass", "Full until 17:10"), credit="$61.90 left of $100.00"),
        login("Claude, own", "Claude Ultra", "claude-own", "mini2", meterrow("5 hours", "resets 16:20", .22, "22%", "100%") + meterrow("Week", "resets Thu 00:00", .18, "18%", "100%"),
              "<b>Used by</b> project docs, and Nightly tests in web", btn("Make it the default"), credit="$139.00 left of $200.00"),
        login("ChatGPT", "ChatGPT Pro", "chatgpt-main", "mini1", '<p class="lgn__n">Reports no use. A limit shows when it is met, and none was today.</p>', "<b>Used by</b> everything on ChatGPT", default=True, credit="$500.00 left of $500.00"),
        login("Google", "Google AI Ultra", "ultra-main", "mini1", '<p class="lgn__n">Reports no use. A limit shows when it is met, and none was today.</p>', "<b>Used by</b> everything on Google AI Ultra", default=True)])
    logins = wcard("Subscriptions", f'<div class="lgns">{grid}</div>', id_="p-wlg-logins", sub="4 logins of 3 providers, each with its own limits and credit", end=btn("Add a login", "", "plus"))
    step = lambda n, who, name, why_: f'<li><span class="lgw__n">{n}</span><b>{who}</b><span class="lgw__l">{sm("key")}{name}</span><small>{why_}</small></li>'
    who = wcard("Which work uses which login", '<ol class="lgw">' + step(1, "Everything", "Claude, work", "The default of its provider.") + step(2, "Project docs", "Claude, own", "Set on the project, for each of its runs.") +
                step(3, "Nightly tests, in web", "Claude, own", "Set on the automation. The other automations of web keep the default.") + "</ol>" +
                note("The last one that is set wins, so two automations of one project can each have their own."), id_="p-wlg-who")
    row = lambda m, w, a, b: [f"<b>{code(m)}</b><small>{w} of the draws</small>", a, b]
    both = lambda name, says_: [f"<b>{name}</b><small>{says_}</small>"] * 2
    pool = wcard("One pool, two automations of web", wt([("The pool strong", False), ("Fix frontend issues", False), ("Nightly tests", False)], [
        row("claude-sonnet-5-5", "43%", f'<b class="lgn-w">{sm("hourglass")}Claude, work</b><small>full until 17:10, left out</small>', "<b>Claude, own</b><small>can run</small>"),
        row("gpt-6.2-sol", "29%", *both("ChatGPT", "can run")), row("gemini-4-neon", "14%", *both("Google", "can run")), row("qwen3-coder", "14%", *both("OpenRouter key", "paid, as in any pool"))]) +
                 note("The pool draws a model first. Then the job takes its automation&#39;s login for that provider. A login that is full leaves the draw for the automations that use it, and for no other, unless they may use the credit its plan includes (#1606). The same model on two logins in one pool is not in the first version."),
                 id_="p-wlg-pool", sub="the same pool, each with its own login")
    set_ = wcard("Choose a login", '<div class="lgn-f">' + pick_("Claude", "Claude, own", "The default is Claude, work", ["Same as everyone"]) + pick_("ChatGPT", "Same as everyone", "Only one login") + "</div>" +
                 confirm("safe", "docs uses Claude, own from its next run", ["2 automations change: Docs nightly and Answer docs questions", "1 job in line takes it when it starts. A run at work keeps Claude, work",
                                                                            "These jobs go to mini2, the machine that keeps this login"], "Set docs back to the default", "Use Claude, own"),
                 id_="p-wlg-set", sub="on a project&#39;s Settings and an automation&#39;s Edit tab")
    wait = wcard("When a login is full", '<ul class="wq-lines">' + pline("attention", "Waits", "api#192 Exports fail in Safari", "Triage new api issues is on Claude, work, full until 17:10.") +
                 pline("running", "Works", "docs#97 Explain the export limit", "Docs nightly is on Claude, own, which has room.") + "</ul>" + note("A job that waits never moves to another login by itself. It says which one it waits for."), id_="p-wlg-wait", sub="on Tasks")
    add = wcard("Add a login", '<div class="lgn-f">' + pick_("Provider", "Claude", "", ["ChatGPT", "Google AI Ultra"]) + text_("Its name", "Claude, own") + text_("Plan", "Claude Ultra", "Your own word for it, or leave it empty. It chooses nothing") + pick_("The machine that keeps it", "mini2", "", ["mini1", "build3"]) + "</div>" +
                acts(btn("Sign in", "primary", "plug")) + '<h3 class="wf-h3">After the sign-in</h3>' +
                banner("attention", "attention", "This is the account of Claude, work", "Two logins of one account share one limit, so this one adds nothing.", btn("Sign in as someone else", ""), small=True) +
                note("Where a provider does not say which account it is, this says: we can&#39;t tell if this is the same account."), id_="p-wlg-add")
    order = "".join(f'<li><span class="lgw__n">{i}</span><span><b>{n}</b><small>{s}</small></span>{btn(m, "ghost")}</li>' for i, n, s, m in [(1, "Claude, work", "full until 17:10", "Move down"), (2, "Claude, own", "22% of its 5 hours", "Move up")])
    next_ = wcard("Go on with the next login", '<div class="lgn2"><div><ul class="setl">' + swrow("When a login is full, the next job takes the next one", "Off from the start. Only a person turns it on or changes the list", False) + f'</ul><ol class="lgo">{order}</ol>' +
                  bullets(("Takes the next login:", "a job that has not started."), ("Keeps its login:", "a run at work, a run that goes on after an answer, and one that recovers.")) + "</div><div>" +
                  banner("attention", "attention", "Read this plan&#39;s terms first", "Anthropic&#39;s usage policy forbids making several accounts to get around its guardrails.", '<a class="link" href="#">Usage policy</a>', small=True) +
                  note("For ChatGPT it says: OpenAI&#39;s terms forbid getting around rate limits.") +
                  '<label class="wf-check lgn-c"><input type="checkbox"> I read the terms of this plan, and they allow this</label>' + acts(btn("Preview the change", "", "eye")) + "</div></div>", id_="p-wlg-next", sub="its own second step, off")
    shows = wcard("Where the login is named", wt([("Where", False), ("You read", False), ("A viewer reads", False)], [
        ["<b>A run</b>", "claude-sonnet-5-5 on Claude, own", f'claude-sonnet-5-5 on {code("claude-own")}'], ["<b>A job in line</b>", "Waits for Claude, work until 17:10", f'Waits for {code("claude-team")} until 17:10'],
        ["<b>Models</b>", "Each login with its own limits", "The same, by its id"], ["<b>Spend</b>", "On plans: Claude, work 148 runs, Claude, own 22", "The same, by its id"]]) +
        note("The account&#39;s address reaches no viewer, no agent and no log."), id_="p-wlg-shows")
    states = wcard("In every state", tile_row(
        state_tile(None, "One login", "As today. Nothing asks you to choose, and the file you have goes on working.", ""),
        state_tile("fix", "Signed out", "Its jobs wait for the sign-in, 7 days at most, and name it. Then they end and say so. Jobs on the other login go on.", btn("Sign in", "", "plug")),
        state_tile("fix", "Its machine is away", "mini2 keeps Claude, own, so its jobs wait for mini2.", btn("Open mini2", "", "fleet")),
        state_tile("fix", "Remove one that is used", "Not yet: docs and Nightly tests use Claude, own. Choose another for them first.", btn("Show both", "")),
        state_tile("run", "Every login in the list is full", "The job waits for the first one that resets, and says which.", ""),
        state_tile(None, "The reserve", "Judged for each login alone. Work you marked still starts above it.", ""),
        state_tile("fix", "An older machine", "mini3 can&#39;t read the new file. It starts no job on a plan, and says why.", btn("Upgrade mini3", "", "rerun")),
        state_tile(None, "From the Assistant", "pi can say which login a job waits for. It never adds, chooses or switches one.", ""),
        state_tile(None, "A read-only console", "The logins and their limits, and the command for the machine.", "")), id_="p-wlg-states")
    inner = head("Connections", "Your subscriptions, and which work each one carries") + logins + who + pool + cols2_(set_ + shows, wait + add) + next_ + states
    return wshell("Settings", ["System", "Settings", "Connections"], inner)


# ---------------------------------------------------------------- WorkPlanCredit
STEPS3 = ["The plan", "Its included credit", "Wait"]
PC = {"now": ("running", "running", "now"), "full": ("hourglass", "attention", "full"), "later": ("", "idle", "not used"), "wait": ("clock", "attention", "now")}


def credit_line(rows, small=False, label="What pays for the next job"):
    out = []
    for name, (state, text) in zip(STEPS3, rows):
        glyph, tone, word = PC[state]
        cls = {"now": "now", "full": "back", "later": "skip", "wait": "back"}[state]
        cur = ' aria-current="step"' if state in ("now", "wait") else ""
        out.append(f'<li class="tc__s tc__s--{cls} tone-{tone}"{cur}><span class="tc__m">{ic(glyph, "ic ic--sm") if glyph else ""}</span><b>{name}</b><span class="sr">{word}:</span><small>{text}</small></li>')
    return f'<ol class="tc{" tc--sm" if small else ""} tc--3" aria-label="{label}">{"".join(out)}</ol>'


def credit_meter(name, plan, renews, spent, aside, amount, why_="the plan has room"):
    a, b = 100 * spent / amount, 100 * aside / amount
    bar = (f'<svg class="pbar tone-ok" height="10" role="meter" aria-valuenow="{round(a)}" aria-valuemin="0" aria-valuemax="100" aria-label="{name}: ${spent:.2f} of ${amount:.2f} spent, ${aside:.2f} set aside"><rect class="pbar__bed" width="100%" height="10" rx="5"/>' +
           (f'<rect class="pbar__aside" width="{a + b:.1f}%" height="10" rx="5"/>' if aside else "") + (f'<rect class="pbar__fill" width="{a:.1f}%" height="10" rx="5"/>' if spent else "") + "</svg>")
    left = f"${amount - spent - aside:.2f} left" + (f", ${aside:.2f} set aside for 2 runs at work" if aside else f". Not needed now: {why_}")
    return f'<div class="crm"><p><span><b>{name}</b> <small>{plan}</small></span><span><b>${spent:.2f}</b> of ${amount:.2f}</span></p>{bar}<p><small>{left}</small><small>renews {renews}</small></p></div>'


def credit_page():
    spend = wcard("What it cost", f"""<dl class="wac-facts">{fact("Paid, today", "$15.04", "of $25.00, on OpenRouter")}{fact("On plans, 7 days", "214 runs", "$188.40 at list price, not paid")}{fact("Included credit, this cycle", "$34.10 of $100.00", "of Claude, work. 2 more below")}</dl>
<h3 class="wf-h3">Included credit, one for each login</h3>""" + credit_meter("Claude, work", "Claude Max", "3 Jan", 34.10, 4.00, 100) + credit_meter("Claude, own", "Claude Ultra", "20 Jan", 61.00, 0, 200) + credit_meter("ChatGPT", "ChatGPT Pro", "12 Jan", 0, 0, 500) +
                  note("Each plan gives another amount, on its own day. Nothing here is added up: not the three numbers, and not one login&#39;s credit with another&#39;s."), id_="p-wpc-spend", sub="on Spend, a third number beside the two of today")
    small = "".join(f'<li><div><b>{t}</b><p>{s}</p></div>{credit_line(r, True, t)}</li>' for t, s, r in [
        ("The plan has room", "The credit is kept.", [("now", "38% of its 5 hours"), ("later", "$65.90 left"), ("later", "not needed")]),
        ("The credit is used up too", "Nothing is billed.", [("full", "full until 17:10"), ("full", "used up until 3 Jan"), ("wait", "until 17:10")]),
        ("The plan resets", "The next job is on the plan again.", [("now", "reset at 17:10"), ("later", "$61.90 left"), ("later", "not needed")])])
    order = wcard("The plan first, then its credit, then wait", credit_line([("full", "full until 17:10"), ("now", "$61.90 left, on the same model"), ("later", "not needed")]) +
                  '<p class="tc-why"><b>Claude Max is full, and work goes on.</b> The next job takes the credit the plan came with.</p>' + f'<ul class="tcs">{small}</ul>', id_="p-wpc-order", sub="decided for each job before it starts")
    each = wcard("One amount for each login", wt([("Login", False), ("Its plan gives", True), ("Renews", False), ("Key", False), ("Who may use it", False), ("", False)], [
        ["<b>Claude, work</b><small>Claude Max</small>", "$100.00", "every month, 3 Jan", "stored on mini1", "2 marked automations", btn("Change", "ghost", "edit")],
        ["<b>Claude, own</b><small>Claude Ultra</small>", "$200.00", "every month, 20 Jan", "stored on mini2", "every automation on it", btn("Change", "ghost", "edit")],
        ["<b>ChatGPT</b><small>ChatGPT Pro</small>", "$500.00", "every month, 12 Jan", "stored on mini1", "1 marked automation", btn("Change", "ghost", "edit")]]) +
                 bullets(("A job spends only the credit of the login it runs on,", "never another login&#39;s."), ("Each login has a key of its own.", "Claude and ChatGPT link one organization to one plan."),
                         ("With a list of logins (#1605),", "every plan in the list goes first, then their credits in the same order.")), id_="p-wpc-each", sub="on Connections", end=btn("Add a credit", "", "plus"))
    set_ = wcard("Add the included credit", '<div class="lgn-f">' + pick_("Login", "Claude, work", "On Claude Max", ["Claude, own", "ChatGPT"]) +
                 text_("Dollars each time", "100.00", 'What Claude Max gives. Another plan gives another amount. <a class="link" href="#">Anthropic&#39;s page</a>') +
                 pick_("Renews", "Every month", "Some yearly plans give a year at once", ["Every year"]) + text_("Next on", "3 Jan 2027", "The day the provider&#39;s page shows. A day earlier only where your clock is ahead of UTC") +
                 text_("API key", "a stored key", "Write-only, sealed to mini1. A key of the organization the credit is linked to", "password") + "</div>" +
                 '<h3 class="wf-h3">Used by</h3><div class="seg" role="group" aria-label="Used by"><button type="button" aria-pressed="true">Automations I mark</button><button type="button" aria-pressed="false">Every automation</button></div>' +
                 '<label class="wf-check lgn-c"><input type="checkbox" checked> Auto-reload is off at Anthropic, and no credits were bought</label>' +
                 confirm("paid", "Use the included credit of Claude, work", ["At most $100.00 a month, from the 3rd to the 3rd", "By 2 automations: Fix api issues and Fix billing issues", "Only when the plan is full"], "Stop using the credit", "Use the credit"),
                 id_="p-wpc-set", sub="nothing is filled in for you")
    auto = wcard("On an automation", '<ul class="setl">' + swrow("Use the included credit when the plan is full", "Fix api issues. At most $2.00 a run, its own limit") +
                 swrow("Use the included credit when the plan is full", "Triage new api issues. It has No limit, so it can&#39;t: set dollars a run first", False) + "</ul>", id_="p-wpc-auto", sub="its Edit tab, Limits")
    cant = wcard("What pi-dispatch can&#39;t see", bullets(("What another tool spends", "from this credit. No provider page names a way to read what is left, so the number is our own count."),
                                                         ("Whether auto-reload is on.", "With it, calls go on after the credit and cost real money. Only the provider can stop that.")), id_="p-wpc-cant")
    says = wcard("What it says", '<ul class="wq-lines">' + pline("ok", "A run", "On the plan&#39;s included credit, $0.42", "Beside its model. It is in neither Paid nor On plans.") +
                 pline("attention", "In line", "The credit is used up until 3 Jan", "Waits for Claude, work until 17:10.") + pline("attention", "In line", "$1.20 of the credit is left, this run may spend $2.00", "Waits for Claude, work until 17:10.") +
                 pline("idle", "In line", "No included credit is set up", "Waits for Claude, work until 17:10.") + "</ul>", id_="p-wpc-says")
    starts = wcard("Before a job starts, with the plan full", wt([("What pi-dispatch finds", False), ("What happens", False)], [
        ["Its limit fits in what is left", "That much is set aside, and it starts on the same model"], ["Its limit does not fit, or it has No limit", "It waits for the plan"],
        ["Its automation is not marked", "It waits for the plan"], ["Another login still has credit", "That does not count. It waits for its own plan"], ["It goes on after an answer, or recovers", "It keeps what it started on, so it waits for the plan"],
        ["It already used tools when the plan ran full", "It never starts again on the credit"], ["A pool draws its model", "The model stays in the draw while the credit lasts"]]), id_="p-wpc-starts")
    states = wcard("In every state", tile_row(
        state_tile(None, "Not set up", "As today: two numbers on Spend, and a full plan makes jobs wait.", btn("Add it", "", "plus")),
        state_tile("run", "Two jobs at once", "Each sets its limit aside first. The second waits when it no longer fits.", ""),
        state_tile("fix", "Used up sooner than we counted", "Anthropic says it is used up, at $91.20 by our count, so something else spent from it. Closed until 3 Jan, or until you set the count.", btn("Set the count", "", "edit")),
        state_tile("run", "Closed for a moment", "Anthropic refused it and did not say it is used up. It opens at 14:30, and one job tries first.", ""),
        state_tile("ready", "A new cycle", "3 Jan: it counts from $0.00 again. What was left is gone, as the provider says.", ""),
        state_tile("run", "The first 48 hours", "Until 5 Jan what the last cycle spent still counts too, since the new credit may not be there yet.", ""),
        state_tile("fix", "A backup was put back", "What was spent since is not in it. Closed until you set the count.", btn("Set the count", "", "edit")),
        state_tile("fix", "The count is not known", "It reads as unknown, never as $0.00. Closed until you set what the provider&#39;s page shows.", btn("Set the count", "", "edit")),
        state_tile(None, "A model without a price", "What it spends could not be counted, so its job waits for the plan.", ""),
        state_tile("fix", "Tools ran, and the run failed", "It is not started again on the credit. It goes on from its last checkpoint, or it ends and says so.", ""),
        state_tile("fix", "The key does not work", "The provider refused it. Closed until another key is stored, and jobs wait for the plan.", btn("Store another key", "", "key")),
        state_tile("fix", "You lower the amount", "To $30.00, with $34.10 spent: used up at once. Runs at work finish.", ""),
        state_tile(None, "A plan without credit", "Claude Pro includes none. Its jobs wait when it is full, as today.", ""),
        state_tile("fix", "You change your plan", "From Max to Ultra: pi-dispatch can&#39;t see that. Set what the provider&#39;s billing page shows now, and the full amount from the next cycle.", btn("Change the amount", "", "edit")),
        state_tile("fix", "The same key twice", "Not possible: this key is Claude, work&#39;s. One organization gets the credit of one plan.", ""),
        state_tile(None, "A team plan", "One amount for all seats together. Others on the team may spend from it too.", ""),
        state_tile(None, "Google AI Ultra", "Not in the first version: there the provider and its data terms change.", ""),
        state_tile("fix", "An older machine", "mini3 can&#39;t read the new file. It starts no job on a plan, and says why.", btn("Upgrade mini3", "", "rerun")),
        state_tile(None, "From the Assistant", "pi can say what is left by our count. It never sets it up or raises it.", ""),
        state_tile(None, "As a viewer", "The amounts and when it renews. Never the key&#39;s name.", ""),
        state_tile(None, "A read-only console", "The same numbers, without the form.", "")), id_="p-wpc-states")
    inner = head("Spend", "What was paid, what the plans carried, and what came with them") + views(["Spend", "Budget split", "Capacity", "Breakdown", "Models"], "Spend", "Spend views") + spend + order + each + cols2_(set_, cant + auto + says) + starts + states
    return wshell("Spend", ["System", "Spend"], inner)


CSS20 = """
.lgns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 12px; }
.lgn { display: grid; gap: 8px; align-content: start; min-width: 0; padding: 18px; border-radius: var(--radius-lg); background: var(--surface-2); }
.lgn__h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.lgn__h > b { font-size: 16px; line-height: 24px; }
.lgn__h .badge { margin-left: auto; }
.lgn__p, .lgn__u, .lgn__n { margin: 0; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.lgn__u b { color: var(--ink); }
.lgn .pbar__bed { fill: var(--surface-3); }
.lgn .meterrow { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; }
.lgn .meterrow .pbar { grid-column: 1 / -1; grid-row: 2; }
.lgn-f { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 14px; align-items: start; margin-bottom: 16px; }
.lgn-c { margin: 14px 0; }
.lgn2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 12px 32px; align-items: start; }
.lgn .chip { background: var(--surface-3); }
.crm { display: grid; gap: 6px; padding: 10px 0; }
.crm p { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; margin: 0; font-size: 14px; line-height: 20px; }
.crm small { color: var(--ink-muted); font-size: 13px; }
.lgn-w { display: inline-flex; align-items: center; gap: 6px; }
.wt td > b + small { display: block; color: var(--ink-muted); font-size: 12px; }
.crm .pbar__aside { fill: var(--tone); opacity: .35; }
.lgn-list { display: grid; gap: 6px; margin: 16px 0 0; padding: 0; list-style: none; font-size: 14px; line-height: 20px; color: var(--ink-muted); }
.lgn-list b { color: var(--ink); }
.lgw { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.lgw li { position: relative; display: grid; gap: 4px; align-content: start; padding: 16px; border-radius: var(--radius-lg); background: var(--surface-2); min-width: 0; }
.lgw li > b { font-size: 15px; line-height: 22px; }
.lgw small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.lgw__n { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--surface-3); font-size: 12px; font-weight: 700; }
.lgw__l { display: inline-flex; align-items: center; gap: 6px; font-size: 14px; font-weight: 600; }
.lgo { display: grid; margin: 4px 0 14px; padding: 0; list-style: none; }
.lgo li { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
.lgo li > span:nth-child(2) { display: grid; flex: 1; min-width: 0; font-size: 14px; line-height: 20px; }
.lgo small { color: var(--ink-muted); font-size: 13px; }
.tc--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 760px) { #p-wlg-pool .wt { min-width: 0; table-layout: fixed; } #p-wlg-pool .wt th { white-space: normal; } #p-wlg-pool .wt td, #p-wlg-pool .wt td * { white-space: normal; overflow-wrap: anywhere; } }
@media (max-width: 760px) { .tc--3, .tc--3.tc--sm, .lgw { grid-template-columns: minmax(0, 1fr); } }
"""

README20 = {
    "WorkLogins": rd("Several logins of one subscription provider: which work uses which one, and what happens when one is full.",
                     "- **Subscriptions** shows each login under the name a person gave it, with its plan, its own limits, the credit that plan includes (#1606), the machine that keeps it and the work that uses it. One is the default of its provider.\n"
                     "- **Which work uses which login** goes from everything, to a project, to an automation. The last one that is set wins, so two automations of one project can use two logins.\n"
                     "- **In a pool** the model is drawn first, and the login follows from the automation and the model's provider. A full login leaves the draw only for the automations that use it.\n"
                     "- **Choose a login** is a field on a project's Settings and on an automation's Edit tab. Its preview names what changes, and the machine the jobs then go to.\n"
                     "- **When a login is full**, its jobs wait and name it. Jobs on the other login go on.\n"
                     "- **Go on with the next login** is off from the start and its own second step. It asks for an order and for a person's word that the plans' terms allow it.\n"
                     "- **Add a login** takes a name and, if you like, a plan: a person's own word for it, which chooses nothing. It says when it is the account of another login, since the two then share one limit.\n"
                     "- **No use to show**: ChatGPT and Google AI Ultra report none, so their logins have no meter. A limit shows when it is met.\n"
                     "- **Signed out**: its jobs wait at most 7 days for the sign-in. Then they end and say so.\n"
                     "- **Every state**: one login, signed out, its machine is away, remove one that is used, every login is full, the reserve, an older machine, from the Assistant, a read-only console.",
                     ["p-wlg-logins", "p-wlg-who", "p-wlg-pool", "p-wlg-set", "p-wlg-wait", "p-wlg-add", "p-wlg-next", "p-wlg-shows", "p-wlg-states"],
                     "The connections of `auth-connections.json` with a given name, which one is the default, the login a project and an automation name, each login's windows, and the login each job waits for or ran on (#1605). A viewer and an agent token get the connection id at most.",
                     "Work for a client and work of your own then stay apart, and a night automation no longer uses up the window daytime work needs.\n\n"
                     "**It adds no page, and nothing changes for one login.** The names on the page are a person's. The account's address is on no page.", PLOG),
    "WorkPlanCredit": rd("The API credit a plan includes: used when the plan is full, counted apart, and never more than the amount.",
                         "- **Spend gets a third number**, Included credit, beside Paid and On plans. The three are never added up (#1457).\n"
                         "- **The plan first, then its credit, then wait.** The line says which of the three pays for the next job. After the reset, jobs are on the plan again.\n"
                         "- **One amount for each login**: every plan gives another amount, on its own day, and some give none. A job spends only the credit of the login it runs on. Two logins never share a key.\n"
                         "- **Add the included credit** takes a login, its amount, when it renews, its key and who may use it. No amount is filled in, and a person confirms that auto-reload is off. **Next on** is the day the provider's page shows, a day earlier only where your clock is ahead of UTC. The key is sealed to the login's machine and is never shown again.\n"
                         "- **When it closes**: until the next cycle where the provider says it is used up, for 15 minutes to 6 hours after a refusal that may pass, and until a person sets the count after a backup or where the count is not known. In the first 48 hours after a renewal what the last cycle spent still counts.\n"
                         "- **What it can't pay**: a model without a price, and a second start of a run that used tools on the credit.\n"
                         "- **On an automation** it is one switch. Without dollars a run it can't be on, since nothing would fit in what is left.\n"
                         "- **What it says**: a run names the credit, and a job in line says whether it is used up, too small for its limit, or not set up.\n"
                         "- **Every state**: not set up, two jobs at once, used up sooner than counted, closed for a moment, a new cycle, its first 48 hours, a backup put back, a count that is not known, a model without a price, a failed run that used tools, a key that does not work, a lower amount, a plan without credit, a changed plan, the same key twice, a team plan, Google AI Ultra, an older machine, from the Assistant, as a viewer, a read-only console.",
                         ["p-wpc-spend", "p-wpc-order", "p-wpc-each", "p-wpc-set", "p-wpc-cant", "p-wpc-auto", "p-wpc-says", "p-wpc-starts", "p-wpc-states"],
                         "Each connection's own credit (amount, monthly or yearly renewal, the key's name, who may use it), what pi-dispatch's own jobs spent and set aside this cycle, and why a job waits (#1606). The provider offers no read of what is left. The page says whether the key is stored; the name of its slot shows to an operator, in the preview.",
                         "That credit is paid for already, and unused it is gone at the end of the cycle.\n\n"
                         "**pi-dispatch can't see what other tools spend from it, and can't stop a bill at the provider.** The card says both where a person sets it up.\n\n"
                         "**Two proposals of this card**: in a pool, a full plan's model stays in the draw while its credit lasts. With a list of logins (#1605), every plan in the list goes first, then their credits in the same order.", PCRD),
}

CARDS20 = [
    ("WorkLogins", 2600, 1440, "Several logins of one subscription provider: which work uses which, and what a full one does", "Connections, subscriptions", logins_page),
    ("WorkPlanCredit", 2600, 1440, "The API credit a plan includes: the plan first, then its credit, then wait", "Spend, included credit", credit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS20:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20)
        readme(name, README20[name])
    print("work first, several logins and a plan's included credit, written")
