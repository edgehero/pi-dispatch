"""How full each plan is, as a part (#1746), 29 Dec: for Claude, ChatGPT, Google AI Ultra and an OpenRouter key.

The owner, with a line of Models: will the plans show accurately, and also for OpenAI and Google? Only Anthropic's number is read today.
Google gives one since December. OpenAI gives an app none, and asks it to open its own page. So this card draws what each says, what
pi-dispatch knows by itself, and what stands there when a number is old, missing or not given."""
from gen_work44 import *

PLN46 = "**Built by #1746 and #1751**, part of #1675, on Subscriptions, Connections, Models, Models in full, Change models, Spend and in the terminal. Google's number is confirmed on a live account for a month that was used up (`OQ-064`), and stops no job. What pays for the next job stands on Subscriptions, When one is full, and on Spend, in Included credit."


def share_(was, now):
    return f'<b class="plu-s">{now}</b><small class="wt-n">you gave it {was}</small>'


def plan_page():
    each = wcard("How full each plan is", plans_(True), id_="p-wplu-each", sub="as each provider says it", end=btn("Read again", "ghost", "rerun"))
    chat = wcard("ChatGPT, opened", '<p class="pg-say">OpenAI gives apps no number, so there is no bar</p>' + plain([
        ("runs", "pi-dispatch did 53 runs on it in 7 days", "9 of them today"), ("done", "Last worked at 15:38", "A run of Fix api issues"),
        ("clock", "Last full on 3 Dec, 14:02", "For 2 hours. OpenAI refused a run, and that is how pi-dispatch knows"), ("info", "What you use in ChatGPT yourself", "It counts for the plan too, and pi-dispatch can&#39;t see it")]) +
        '<h3 class="wf-h3">Keep some of it for yourself</h3><p class="ask1__t">In ChatGPT you set how much of your week pi-dispatch may take. Once that is used up, its runs wait.</p>' +
        acts(btn("Open Usage in ChatGPT", "primary", "globe")), id_="p-wplu-chat")
    goog = wcard("Google AI Ultra, opened", limit_("Month", "resets 1 Jan", GOOGLE_MONTH) + '<h3 class="wf-h3">Which models used it</h3>' + plain([("bolt", "gemini-4-neon", "70% of what was used"), ("bolt", "gemini-3.5-flash-lite", "30% of what was used")]) +
                 plain([("info", "What you use in Gemini yourself", "It does not count here. Google keeps this apart, for apps such as pi"), ("plug", "Sign in again on Mon 14 Dec", "Google asks for it every week, or sooner"), ("flag", "Until 9 January", "Google calls this a pilot, and has not said that it goes on")]) + acts(btn("See what uses it", ""), btn("Sign in again", "ghost", "plug")), id_="p-wplu-google")
    agent = wcard("Antigravity", '<p class="pg-say">Antigravity on mini1</p>' + limit_("5 hours, Gemini models only", "resets 17:20", 82) + limit_("Week, Gemini models only", "resets Thu", 35) + '<p class="ask1__t">When a limit is full it stops.</p>' +
                  lines_act([(sm("done"), "mini1 runs jobs with it<small>Signed in since 3 Dec</small>", btn("Sign out", "ghost")), (sm("plug"), "Nobody signed in for the jobs of build3<small>Needed once you give it a model</small>", btn("Sign in", "", "plug"))]), id_="p-wplu-agent", sub="Google&#39;s own agent, on limits of its own",
                  help_=("Antigravity", "Its limits are apart from the month that pi draws from. Jobs have a sign-in of their own on each machine, and an agy that you use there yourself keeps its own. On the same account both use the same limits. Jobs never use Google AI credits.", "docs/agents.md"))
    cell = lambda a, b: f'{a}<small class="wt-n">{b}</small>'
    rows = [[cell("claude-sonnet-5-5", "Claude Max"), share_("43%", "left out"), cell("Sign in again", "Claude Max is signed out"), cell("48", "")],
            [cell("gpt-6.2-sol", "ChatGPT Pro"), share_("29%", "50%"), cell("Worked 4 minutes ago", "OpenAI gives no number"), cell("18 or more", "2 today")],
            [cell("gemini-4-neon", "Google AI Ultra"), share_("14%", "25%"), cell("Worked at 14:10", "44% of its month"), cell("15", "3 today")],
            [cell("qwen3-coder", "OpenRouter key"), share_("14%", "25%"), cell("Worked at 13:55", "$31.60 of $50 left"), cell("14", "2 today")]]
    model = wcard("Each model of a pool", plain_wt([("Model", 0), ("Draws now", 0), ("Can it run?", 0), ("Runs in 7 days", 0)], rows) +
                  '<p class="ask1__t"><b>18 or more</b> stands where a machine has not sent all of its runs yet.</p>', id_="p-wplu-model", sub="Fix api issues")
    where = wcard("Where only one line fits", plain([("clock", "A task that waits for Claude", "Waits for Claude, work: its 5 hours are full until 17:10"), ("clock", "A task that waits for ChatGPT", "ChatGPT was full at 14:02, and did not say until when. The next try is at 20:02"),
                                                     ("spend", "A run on the credit", "On the credit of Claude, work: $0.42"), ("bolt", "An automation", "Runs on ChatGPT Pro, last worked at 15:38"), ("home", "Home and System", "A plan stands there from 80% used, or when it is full or signed out")]), id_="p-wplu-where")
    fam = wcard("When the limit of one family is full", '<p class="pg-say">Fable is full until Monday, and the other Claude models go on</p>' + limit_(FABLE, "resets Mon", 100) + '<h3 class="wf-h3">What pays for Fable now</h3>' +
                pays_(("full", "until Mon"), ("now", "$61.90 left"), ("", "off"), ("", "not needed")) + plain([
                    ("play", "claude-fable-5-2 goes on with the credit", "The $100 that came with the plan this month. It costs nothing more, and what is left on 3 Jan is gone"),
                    ("done", "claude-opus-5-5 and claude-sonnet-5-5 go on with the plan", "Its week is at 61%, and its 5 hours at 38%"),
                    ("clock", "Once the credit is used up, only Fable waits", "Until Monday it is left out of its pools, and the other models take its share")]), id_="p-wplu-family")
    extra = wcard("Where paid extra usage is on", '<p class="pg-say">It is money on your bill, so it goes last</p>' +
                  pays_(("full", "until Mon"), ("full", "used up until 3 Jan"), ("full", "Claude, own, until 16:20"), ("", "not needed"), extra=("now", "at most $2.00 a job")) + plain([
                      ("spend", "It pays only for a job that nothing else can pay", "The plan is full, its credit is used up, and no next login has room"),
                      ("plug", "It is always that of the job&#39;s own login", "A job that went on to the next login never starts on the extra usage there"),
                      ("info", "A run at work can still use it", "When the plan fills up during a run, the provider bills the rest by itself, up to the run&#39;s own limit")]), id_="p-wplu-extra")
    states = wcard("In every state", tile_row(
        state_tile(None, "The number is old", "After 5 minutes the bar is grey, beside the time it was read. Opening the page asks for a new one.", btn("Read again", "", "rerun")),
        state_tile("fix", "It could not be read", "The last number stays, grey, also when its machine is off. New runs on Claude wait, and it is tried again by itself.", btn("Try again", "")),
        state_tile(None, "Never read", "A new login says not read yet. It never says 0%.", ""),
        state_tile("fix", "ChatGPT is full", "Its line says since when, and until when if OpenAI said so. If it did not, one run tries it again after 6 hours.", btn("Open Usage in ChatGPT", "")),
        state_tile("fix", "The credit is used up too", "What needs it waits, and its line has both days: the limit opens Mon, the credit is there again on 3 Jan.", ""),
        state_tile(None, "A limit nobody here knows", "It stands under the provider&#39;s own name. While it is full the whole login waits, since nobody knows for which models it is.", ""),
        state_tile(None, "Google sends an empty answer", "It says not known, with the time. The bar goes.", btn("Read again", "", "rerun")),
        state_tile("fix", "A provider stops on a day", "Two weeks before, Needs a look says so, with the pools and automations on it. What has no other model waits.", btn("See what uses it", "")),
        state_tile("fix", "Signed out", "The last number stays, grey, with its time.", btn("Sign in", "", "plug")),
        state_tile(None, "A model that never ran", "It says not tried yet, and never that it can&#39;t run.", btn("Try it, one small paid call", "")),
        state_tile(None, "No limit in dollars", "A run without one can&#39;t use the credit, so it waits for the plan. Its line says why.", btn("Set a limit", "", "edit")),
        state_tile(None, "Paid extra usage is off", "So it is from the start. It is not in the row, and what nothing else can pay for waits.", ""),
        state_tile(None, "A plan without that limit", "No line for it. So it is with the 5 hours, which some plans do not have.", ""),
        state_tile(None, "It started again since", "An old number says nothing after its reset. The bar goes, and it says not known since 17:10.", btn("Read again", "", "rerun")),
        state_tile(None, "Antigravity gives no number that can be read", "It says not known, with the time, and draws no bar. So it is for any answer in another shape than the one a real account gave.", ""),
        state_tile(None, "Nobody is signed in to Antigravity", "It says that the program said so, by its machine and with the time. It is asked nothing more there, so no browser opens.", ""),
        state_tile(None, "Antigravity is on mini1", "Its limits are not shown yet. Put this line in the .env of mini1 and start its worker again.", '<div class="cmd"><code>PI_ANTIGRAVITY_BIN=/Users/me/.local/bin/agy</code>' + btn("Copy", "") + "</div>"),
        state_tile("fix", "Its path is wrong", "There is no program at /opt/agy on mini1, so nothing was asked. It gives the line with the path that the worker found, where it found one.", '<div class="cmd"><code>PI_ANTIGRAVITY_BIN=/Users/me/.local/bin/agy</code>' + btn("Copy", "") + "</div>"),
        state_tile("fix", "Antigravity gave no answer", "It could not be run, or not in time. The last number stays, grey. It says which command shows you what is wrong.", ""),
        state_tile(None, "As a viewer", "Each bar with its time. No button, and not whose account it is.", "")), id_="p-wplu-states")
    body = cols2_(each + goog, chat + agent + where) + fam + extra + model + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


CSS45 = """
.pays-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); } @container pays (max-width: 480px) { .pays-5 { grid-template-columns: minmax(0, 1fr); } }
.plu-s { display: block; } .plu > li .btn { margin-top: 8px; }
@media (max-width: 760px) { #p-wplu-model th, #p-wplu-model td { padding-left: 0; padding-right: 8px; font-size: 13px; vertical-align: top; } #p-wplu-model th { font-size: 10px; letter-spacing: 0; white-space: normal; vertical-align: bottom; } }
"""
CARDS45 = [("WorkPlanUse", 2600, 1200, "How full each plan is: the number its provider gave with its time, and words for ChatGPT, which gives none", "How full each plan is", plan_page)]
README45 = {
    "WorkPlanUse": rd("How full each plan is: can work go on on this plan, and how do I know?",
                      "- **A bar is a number that the provider gave.** pi-dispatch works out none itself, and its own runs are never drawn as a part of a plan.\n"
                      "- **When it was read** stands beside each plan. A number of more than 5 minutes ago is grey. Opening the page asks for a new one, at most once in 5 minutes for a login, and that costs nothing.\n"
                      "- **Claude** has 5 hours and a week, and a limit for the Fable models where the plan has one. It stands there by the name Anthropic gives it.\n"
                      "- **When only that one is full (#1751)** the other Claude models go on. Fable goes on with the credit that came with the plan, and waits once that is used up.\n"
                      "- **What pays for the next job** is one row on every page, always in the same order: its plan, its credit, the next login, wait. The credit goes first of what is not the plan, since it costs nothing more and is gone at the end of its month.\n"
                      "- **Paid extra usage goes last**, after the next login, since it is money on the bill. It is a step of the row only where a person turned it on. A plan that fills up during a run is the exception: the provider bills the rest of that run by itself, up to its own limit.\n"
                      "- **Google AI Ultra** has its month, with the day it starts again as Google says it, and which part of what was used went to each model (#1874). It is the allowance for apps such as pi, apart from what a person uses in Gemini.\n"
                      "- **Antigravity**, Google's own agent, has limits of its own (#1778): 5 hours and a week on Google AI Pro and Ultra, a week alone on the free plan and Plus. It stands by its machine and never in the row of a login, since it does not say which account it is signed in to. Whether it goes on with paid credits is always said.\n"
                      "- **Jobs with Antigravity** have a sign-in of their own on each machine, apart from a person's own program there (#1870). Each machine has its line, with Sign in or Sign out, also where that program is not there.\n"
                      "- **ChatGPT** has no bar. OpenAI gives apps no number, and asks them to open Usage in ChatGPT. So the line says that, with what ran on it from here, when it last worked and when it was last full. It never says has room. In ChatGPT a person can set what part of the week pi-dispatch may take, from 10% to 100%.\n"
                      "- **A full ChatGPT** can be the plan, or the part of it that you gave pi-dispatch in ChatGPT. OpenAI does not say which, and neither does the page.\n"
                      "- **An OpenRouter key** is in dollars, and stands apart from what was paid and from the plans. They are never one sum.\n"
                      "- **Each model of a pool** says what it draws now, with the share you gave it under that. Can it run? is answered by its last run that worked, which costs nothing. The paid check is only for a model that never ran.\n"
                      "- **A provider that stops on a day**, as Google's pilot does on 9 January, is in Needs a look two weeks before, with what uses it.",
                      ["p-wplu-each", "p-wplu-chat", "p-wplu-google", "p-wplu-agent", "p-wplu-where", "p-wplu-family", "p-wplu-extra", "p-wplu-model", "p-wplu-states"],
                      "Claude's read (`auth usage`, issue #1340) with its limits for one family of models, Google's read, the last run that worked for each model, and when a plan was last full (`docs/subscription-auth.md`, How full each plan is).",
                      "WorkLoginsCalm, WorkConnectionsCalm, WorkPools and WorkSpendCalm draw their plans with these functions (`planuse.py`), so they can't disagree. The owner, 29 Dec, with a line of Models: look if the plans will show accurately, and also for OpenAI and Google.\n\n" + BOUND, PLN46),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS45:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + PLU_CSS + CSS45)
    for name, text in README45.items():
        readme(name, text)
    print("work first, how full each plan is, written")
