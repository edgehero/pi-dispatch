"""Which agent runs a model (#1778, #1320), as a part, 29 Dec.

The owner, about #1778: how could this be added to the design, to use different harnesses based on the model? Until now pi runs every
model. The agent of a provider can draw from another allowance than pi does: Google gives Antigravity 5 hours and a week, and apps such as
pi a month of their own. So the agent belongs to the model, and is chosen once, where its login is. An automation goes on naming models and
pools. What an agent can't do is said before it is chosen, and is refused by name before a job starts. Nothing changes agent by itself."""
from gen_work47 import *

AGN = "**Built (#1778 and #1843, on the table and the trial of #1320).** What runs each model, the choice with how each machine stands, a pool with both agents, what an automation needs, and the jobs themselves. A run and a task that waits stand on WorkAgentTask."
WITH = lambda a: f'<span class="ag-w{" ag-w--o" if a != "pi" else ""}">{a}</span>'


def says(ok, t, sub=""):
    """One promise of an agent, as its trial measured it: yes, no, or not tried. In words too, never by the mark alone."""
    k, w = {1: ("done", "yes"), 0: ("refused", "no"), None: ("minus", "not tried")}[ok]
    return f'<span class="ag-s ag-s--{w.replace(" ", "")}">{ic(k, "ic ic--sm")}<span>{t or w}{f"<small>{sub}</small>" if sub else ""}</span></span>'


def opt_(name, on, lines_):
    return f'<label class="ag-o{" ag-o--on" if on else ""}"><input type="radio" name="agent"{" checked" if on else ""}><b>{name}</b>{lines_}</label>'


def agent_page():
    cell = lambda a, b="": f'<b>{a}</b>{f"""<small class="wt-n">{b}</small>""" if b else ""}'
    who = wcard("What runs each model", plain_wt([("Models on", 0), ("Run with", 0), ("Draws from", 0), ("", 0)], [
        [cell("Google AI Ultra", "gemini"), WITH("Antigravity"), "its own 5 hours and week, and not pi&#39;s month", btn("Change", "ghost", "edit")],
        [cell("Everything else", "Claude, ChatGPT and OpenRouter"), WITH("pi"), "each its own plan or key", '<small class="wt-n">only pi so far</small>']]) +
        note("You choose it here once. Automations and pools go on naming models."), id_="p-wag-who", sub="on Models")
    change = wcard("Change opens this", '<p class="pg-say">What runs the models of Google AI Ultra?</p>' + '<div class="ag-2">' +
                   opt_("pi", False, limit_("Month", "resets 1 Jan", GOOGLE_MONTH) + '<ul class="ag-l"><li>Does everything your automations need</li><li>Google calls this a trial, until 9 January</li></ul>') +
                   opt_("Antigravity, Google&#39;s own agent", True, limit_("5 hours", "resets 17:20", 12) + limit_("Week", "resets Thu", 31) + '<ul class="ag-l"><li>It does not stop at an amount in dollars, and takes no messages while it works</li><li>Only for your own work, by Google&#39;s terms</li></ul>') +
                   '</div><h3 class="wf-h3">Where it can run</h3>' + plain([("done", "mini1 runs jobs with it", "A job waits while a limit of its plan is full"), ("plug", "Nobody signed in to it on build3", "Run pi-dispatch agent sign-in antigravity there. Until then a job with it is refused there")]) + '<h3 class="wf-h3">For your 6 automations with gemini in them</h3>' + plain([
                       ("minus", "1 has no other model to go on with", "Keep the docs true"),
                       ("minus", "5 need what it can&#39;t do", "Fix api issues needs it to stop at your limit in dollars. See all five")]) +
                   '<div class="ag-k" role="radiogroup" aria-label="For those six"><label class="wlc-o wlc-o--on"><input type="radio" name="rest" checked><span>Keep pi for those six</span></label><label class="wlc-o"><input type="radio" name="rest"><span>Leave these models out of them</span></label></div>' +
                   acts(btn("Preview the change", "primary"), btn("Leave it", "ghost")) + note("Undo puts it back. Jobs at work go on as they are."), id_="p-wag-change")
    fits = wcard("On an automation: what it needs", '<p class="pg-say">Fix api issues needs 2 things that Antigravity can&#39;t do</p>' + plain_wt([("It needs", 0), ("pi", 0), ("Antigravity", 0)], [
        ["Your pi extension acme-lint", says(1, ""), says(0, "")], ["Messages while it works", says(1, ""), says(0, "")], ["To ask you, and wait for the answer", says(1, ""), says(1, "")], ["Its 3 skills", says(1, ""), says(1, "")],
        ["To leave out the tool web_fetch", says(1, ""), says(1, "")]]) + note("You keep it with pi. It never changes by itself."), id_="p-wag-fits")
    row = lambda m, a, on, lim, share: f'<li><span class="ag-m"><b>{m}</b><small>with {a}, on {on}</small></span><span class="ag-lim">{lim}</span><b class="ag-p">{share}<small>of its runs</small></b></li>'
    pool = wcard("In a pool: a model with each of its agents", '<ul class="ag-pool">' + row("claude-sonnet-5-5", "pi", "Claude Max", limit_("Week", "resets Mon", 61), "40%") + row("gemini-4-neon", "Antigravity", "Google AI Ultra", limit_("Week", "resets Thu", 31), "35%") +
                 row("gemini-4-neon", "pi", "Google AI Ultra", limit_("Month", "resets 1 Jan", GOOGLE_MONTH), "10%") + row("qwen3-coder", "pi", "the OpenRouter key", limit_("Budget", "resets 1 Jan", 37, "$18.40", " of $50"), "15%") + "</ul>" +
                 note("The same model can be there twice, since each agent draws from a limit of its own. While no machine can run one of them, or it can&#39;t do what the job asks, its part is left out and the others keep their shares. A pool with a key in it needs a limit in dollars, so the part of Antigravity is not drawn there."), id_="p-wag-pool")
    run = wcard("On a run", '<p class="pg-say">gemini-4-neon with Antigravity</p>' + plain([
        ("plug", "It draws from Google AI Ultra, its week", "31% used when it started. It costs nothing extra"), ("play", "Why this one", "Its pool drew it, as it does for 35 of 100 runs"),
        ("clock", "At its limit", "This run stops there and keeps its work. The next one draws another line of the pool")]), id_="p-wag-run")
    wait = wcard("On a task that waits", '<p class="pg-say">Waits for the week of Antigravity, until Thu 09:00</p>' + plain([
        ("info", "Its automation has gemini with Antigravity alone", "Nothing else may take it, so it waits"), ("spend", "It does not go on with money", "Extra credits at Google are off, and stay off")]) +
        acts(btn("Run it once with pi", "", "play"), btn("Change its models", "ghost", "edit")), id_="p-wag-wait")
    P = [("Stops at your limit in dollars", 1, 0, "Google counts its own limits"), ("Stops at your limit of turns or tokens", 1, 1, ""), ("Runs your pi extensions", 1, 0, "they are made for pi"), ("Takes a message while it works", 1, 0, "it reads a comment once it is done"), ("Asks you, and goes on with the answer", 1, 1, "in the same talk"), ("Uses your skills", 1, 1, ""),
         ("Leaves out tools you forbid", 1, 1, ""), ("Shows live what it does", 1, 1, "its steps, its tools and its tokens"), ("Goes on after a crash", 1, 0, "its trial saw it, and no job does it yet"), ("Says what it loaded", 1, 0, ""), ("Uses the MCP servers you allow", 1, 0, "")]
    can = wcard("What each agent can do", plain_wt([("", 0), ("pi", 0), ("Antigravity", 0)], [[t, says(a, ""), says(b, "", s)] for t, a, b, s in P]) +
                '<h3 class="wf-h3">The same for each</h3><p class="ask1__t">Its own box for each job, the network list, the token of one repository, and no merge by itself. Those are around the agent, and not in it.</p>', id_="p-wag-can", sub="on Fleet, beside Venues. What a job gets, with what the trial saw")
    tried = wcard("First a trial, then a job", steps_([("done", "Tried", "$0.00"), ("running", "Chosen by you", "for the models of one plan"), ("done", "Signed in for jobs", "on each machine that should run it, in a terminal there"), ("clock", "A newer version", "tried first too")]) + plain([
        ("play", "Try an agent", "It runs small checks on a stand-in model, with no key, no repository and no way out"), ("audit", "What it found", "Each yes and no above opens the check behind it"),
        ("shield", "It stays at its version", "1.6.7. A newer one gets the same trial before a job uses it")]) + acts(btn("Try it again", "", "rerun")), id_="p-wag-try", sub="on Settings, Updates")
    states = wcard("In every state", tile_row(
        state_tile(None, "Only pi, as it is today", "Nothing on Models says with. The word comes once a second agent was tried.", btn("Try an agent", "")),
        state_tile("fix", "It is chosen, and no machine can run it", "It says why for each: nobody signed in, its trial failed, or no Docker or Podman. A pool goes on with its other models. An automation with no other model starts nothing, and nothing is spent. That one is named, and the others are counted.", btn("Change", "", "edit")),
        state_tile("fix", "Whether it was tried can&#39;t be read", "Only pi can be chosen. What is chosen now stays, and is said.", btn("Try again", "", "rerun")),
        state_tile("fix", "A job needs what it can&#39;t do", "Refused before it starts, and nothing is spent. It names the one thing: Antigravity can&#39;t run your pi extension acme-lint.", btn("Run it with pi", "")),
        state_tile("fix", "The agent is signed out", "It has a sign-in of its own at Google, for jobs, beside that of pi. A job is refused before it starts, and Where it can run has the command.", btn("Copy the command", "", "plug")),
        state_tile("fix", "Its limit can&#39;t be read", "Its new jobs wait. A number that is not known is never read as room.", btn("Try again", "", "rerun")),
        state_tile(None, "Extra credits at Google", "Before each job it is told to take none. What your own Antigravity does past a limit is your setting there, and Subscriptions says which.", ""),
        state_tile(None, "You add a skill later", "One that calls a pi extension makes the automation need more. Save says so, and asks what runs it then.", ""),
        state_tile(None, "A review with another agent", "The work can run with one and its review with the other. Both stand on the run.", ""),
        state_tile(None, "A machine without it", "A job that lands there is refused, by name. Keep the automation on a machine that has it, or sign in there too.", btn("Put it on build3", "", "fleet")),
        state_tile("fix", "It failed at once, three times", "Its models wait, and Needs a look says so. pi does not take over by itself, since that draws from another limit.", btn("Keep pi for now", "")),
        state_tile(None, "For a team", "A plan of one person is for that person&#39;s work. For others use a key, or pi.", ""),
        state_tile(None, "The trial of Google ends on 9 January", "Two weeks before, Needs a look names what runs gemini with pi, and offers Antigravity where it fits.", btn("See what uses it", "")),
        state_tile(None, "One automation on the plan, another on the key", "Both are named: Claude and Anthropic API. A login that no machine has as its default pays only for what chose it.", ""),
        state_tile("fix", "No login may pay for one model of a pool", "Its jobs are refused, whichever model they would draw. So each model of it is left out, and it says why.", btn("Choose a login", "")),
        state_tile(None, "As a viewer", "What runs each model and why. No Change.", "")), id_="p-wag-states")
    body = who + cols2_(change, fits + run) + pool + cols2_(wait, tried) + can + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


CSS48 = """
.ag-w { display: inline-block; padding: 3px 11px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; font-weight: 600; } .ag-w--o { background: var(--ink); color: var(--surface); }
.ag-s { display: inline-flex; gap: 7px; align-items: flex-start; font-size: 14px; line-height: 20px; } .ag-s small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .ag-s .ic { flex: none; margin-top: 2px; } .ag-s--yes .ic { color: var(--ok); } .ag-s--no { color: var(--ink); } .ag-s--no .ic, .ag-s--nottried .ic { color: var(--ink-muted); } .ag-s--nottried { color: var(--ink-muted); }
.ag-2 { display: grid; gap: 12px; } .ag-o { position: relative; display: block; padding: 16px 18px; border-radius: 16px; background: var(--surface-2); cursor: pointer; } .ag-o > b { display: block; margin-bottom: 10px; font-size: 15.5px; line-height: 21px; } .ag-o input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; } .ag-o--on { background: var(--surface); box-shadow: inset 0 0 0 2px var(--ink); } .ag-o:focus-within { outline: 2px solid var(--focus, var(--running)); outline-offset: 2px; }
.ag-l { margin: 10px 0 0; padding: 0; list-style: none; font-size: 13.5px; line-height: 20px; color: var(--ink-muted); } .ag-k { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 12px 0 16px; }
.ag-pool { margin: 0 0 12px; padding: 0; list-style: none; } .ag-pool li { display: grid; grid-template-columns: 270px minmax(0, 1fr) 80px; gap: 24px; align-items: center; padding: 12px 0; border-top: 1px solid var(--line); } .ag-pool li:first-child { border-top: 0; } .ag-m b { display: block; font-size: 14px; line-height: 19px; } .ag-m small { color: var(--ink-muted); font-size: 13px; } .ag-p { text-align: right; font-size: 15px; } .ag-p small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; white-space: nowrap; } .ag-pool .plu-l { margin: 0; }
@media (max-width: 760px) { .ag-k { grid-template-columns: minmax(0, 1fr); } .ag-pool li { grid-template-columns: minmax(0, 1fr) 76px; } .ag-lim { grid-column: 1 / -1; grid-row: 2; } #p-wag-who th, #p-wag-who td, #p-wag-can th, #p-wag-can td, #p-wag-fits th, #p-wag-fits td { padding-left: 0; padding-right: 8px; font-size: 13px; vertical-align: top; white-space: normal; } #p-wag-who th, #p-wag-can th, #p-wag-fits th { font-size: 10px; letter-spacing: 0; } .ag-w { padding: 2px 8px; font-size: 12.5px; } #p-wag-who td:last-child > .wt-n { display: none; } }
"""
CARDS48 = [("WorkModelAgent", 3300, 1200, "Which agent runs a model: chosen once where its login is, with the limit it draws from and what it can't do", "Which agent runs a model", agent_page)]
README48 = {
    "WorkModelAgent": rd("Which agent runs a model: what do I gain, what does it lose, and who decides?",
                         "- **The agent belongs to the model.** It is chosen once, for all models on a login. An automation and a pool go on naming models, and nobody sets an agent for each automation.\n"
                         "- **pi runs everything from the start.** Another agent has to be tried first. Until then no page has a word more than today.\n"
                         "- **The reason to change is a limit.** Each choice shows the limit it draws from, with its bar. Google gives its own agent 5 hours and a week, and apps such as pi a month. So a model with each of its agents can be two lines of one pool.\n"
                         "- **What it can't do stands at the choice**, with the automations that need it, by name. For those a person chooses at the same moment: keep pi there, or leave the model out.\n"
                         "- **What an automation needs** comes from its settings and its skills: a pi extension, messages while it works, an amount in dollars, tools that are left out. It is compared with what a job gets from the agent, which its trial has to show on each machine, and never with what its maker says.\n"
                         "- **Nothing changes agent by itself.** Another agent draws from another limit, so a full or a failing one waits, or its pool draws another line. A job that needs what an agent can't do is refused before it starts, by name.\n"
                         "- **A run says with which agent, from which limit, why this one, and what happens at the limit.** A task that waits says the same, with Run it once with pi.\n"
                         "- **A machine runs it once a person signed in there and its trial passed.** Each machine says how it stands, with the command where one is missing. Where none can, the page says so before anything is pressed, and names who starts nothing until then.\n"
                         "- **What is around the agent stays the same** for each: the box, the network list, the token and the merge rule.\n"
                         "- **An agent is tried first**, on a stand-in model that costs nothing, and stays at its version until a newer one is tried too.",
                         ["p-wag-who", "p-wag-change", "p-wag-fits", "p-wag-run", "p-wag-pool", "p-wag-wait", "p-wag-try", "p-wag-can", "p-wag-states"],
                         "The table of guarantees and the trial (#1320), `run.agent`, the limits of Antigravity (`agy usage --json`), and what each automation needs, from its fields and its skills. How each machine stands is its own word (`agentJobs`). What stands under Antigravity on this card is what a job gets, and sample data.",
                         "What it does to a task and to the rest of pi-dispatch is WorkAgentTask. It stands on Models under Who does what, on the Edit tab, on a pool, a run and a waiting task, beside Venues on Fleet, and on Updates. The owner, 29 Dec, about #1778: how to add this to the design, so to use different harnesses based on the model. #1778 asks that a person chooses the agent and that nothing switches silently, so the choice is made for a model, once, and is then the same everywhere.\n\n" + BOUND, AGN),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS48:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + PLU_CSS + SIGN_CSS + CSS47 + CSS48)
    for name, text in README48.items():
        readme(name, text)
    print("work first, which agent runs a model, written")
