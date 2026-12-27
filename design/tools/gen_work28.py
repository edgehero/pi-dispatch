"""Work first (#1352): shared model pools (#1683), 27 Dec: many pools with a name, each used by many automations.

Three cards. WorkPools is Spend > Models once pools have a name: every pool a line. WorkPool is the page of one: its mix, who draws
from it, and what each model does for each of them. WorkPoolPick is what an automation shows of it: choosing a pool, one for its work
and another for its review. The sample is the story's own: Strong and Light are the pools that WorkAutomations, WorkBoard and WorkTask
already name, and the automations are the ones they give them to."""
from gen_work27 import *
from gen_work_spend import seg as seg_

STRONG_ = [("fix", "claude-sonnet-5-5", "Claude Max", 43, 0, 71), ("", "gpt-6.2-sol", "ChatGPT Pro", 29, 50, 52), ("", "gemini-4-neon", "Google AI Ultra", 14, 25, 24), ("", "qwen3-coder", "OpenRouter", 14, 25, 23)]
#          automation, project, on plans, on OpenRouter, what each model merged there: (percent, of) or its count alone where it says too little
USERS = [("Fix api issues", "api", "$20.00", "$2.00", [(81, "58/72"), (76, "29/38"), (70, "14/20"), (58, "15/26")]),
         ("Fix frontend issues", "web", "$20.00", "$5.00", [(84, "41/49"), (79, "26/33"), (73, "11/15"), (83, "19/23")]),
         ("Fix billing issues", "billing", "$20.00", "$3.00", [(78, "14/18"), (73, "8/11"), (0, "3/4"), (0, "5/8")]),
         ("Review merge requests", "billing", "$5.00", "$0.50", [(0, "6 runs"), (0, "4 runs"), (0, "1 run"), (0, "2 runs")])]


def pool_li(name, scope, pool, says_, n, who):
    return (f'<li><a href="#"><span class="pl__n"><b>{name}</b><small>{scope}</small></span><span class="pl__m">{mix_now(pool, name)}<small>{says_}</small></span>'
            f'<span class="pl__u"><b>{n}</b><small>{who}</small></span></a></li>')


def pools_list():
    left = lambda t: f" {t}"
    return '<ul class="pl">' + "".join([
        pool_li("Strong", "every project", MIX_API, "<b>75%</b> on plans, <b>25%</b> on OpenRouter." + left("claude-sonnet-5-5 is left out."), "4 automations", "Fix api issues, Fix frontend issues, 2 more"),
        pool_li("Light", "every project", MIX_TALK, "<b>33%</b> on plans, <b>67%</b> on OpenRouter." + left("2 models are left out."), "4 automations", "Answer @pi in comments, Triage new api issues, 2 more"),
        pool_li("Light", f'{ptag("ops")} its own version', MIX_OPS, "<b>50%</b> on plans, <b>50%</b> on OpenRouter.", "2 automations", "Tidy the site folder, Weekly report"),
        pool_li("Reviewers", "every project", MIX_REV, "<b>100%</b> on plans." + left("claude-opus-5-5 is left out."), "3 reviews", "of Fix api issues, Fix frontend issues, 1 more")]) + "</ul>"


def weight_row(m, v, sh):
    return f'<li class="setr"><span><b>{m}</b><small>{sh}</small></span><input class="wf-box wf-box--sm ae-n" type="text" aria-label="Weight of {m}" value="{v}"></li>'


# ---------------------------------------------------------------- Models, once pools have a name
def pools_calm():
    look = wcard("Needs a look", lines_act([
        (mark("fix"), "Claude Max needs signing in again<small>Strong, Light and Reviewers each leave a model out, and 3 jobs wait.</small>", btn("Sign in")),
        (sm("clock"), "claude-opus-5-5 retires on 1 Mar<small>Reviewers draws it, for 3 automations. The replacement you checked is claude-sonnet-5-5.</small>", btn("Replace it"))]), id_="p-wpls-look")
    tips = wcard("pi suggests", lines_act([
        (sm("spend"), "Give Fix api issues a Strong of its own<small>qwen3-coder merged 15 of 26 there, at $0.94 each. Fix frontend issues merged 19 of 23 with it.</small>", btn("Open the copy")),
        (sm("bolt"), "Let Docs nightly draw from Light<small>It runs on deepseek-v3.2 alone, which is paid. Light has that model too, beside three on plans.</small>", btn("Open the change"))]), id_="p-wpls-tips")
    pools = wcard("Pools", pools_list(), id_="p-wpls-pools", help_="Pool", sub="who draws now", end=btn("New pool", "", "plus"))
    roles = wcard("Who does what", says([(sm("flag"), "Planner", "claude-opus-5-5, then claude-sonnet-5-5", "agents in api"), (sm("search"), "Explorer", "claude-haiku-5-5", "agents in api and web"), (sm("bolt"), "Docs nightly", "deepseek-v3.2", "no pool")]),
                  id_="p-wpls-roles", end='<a class="link" href="#">Change</a>')
    plans = wcard("Used of each plan and key", meterrow("Claude Max, 7 days", "resets Mon", .61, "61%", "100%") + meterrow("Claude Max, 5 hours", "resets 17:10", .38, "38%", "100%") + meterrow("Google AI Ultra", "resets 1 Jan", .44, "44%", "100%") +
                  meterrow("OpenRouter key", "resets 1 Jan", .368, "$18.40", "$50.00"), id_="p-wpls-plans", end='<a class="link" href="#">Connections</a>')
    new = wcard("New pool, opened", '<div class="pk-f">' + text_("Name", "Heavy") + "</div>" + '<p class="pk-l">For</p>' + seg_(["Every project", "One project"], "Every project", "For") + '<p class="pk-l">Start from</p>' + seg_(["Nothing", "A copy of a pool", "An automation"], "A copy of a pool", "Start from") +
                '<ul class="setl">' + weight_row("claude-sonnet-5-5", 2, "50%, on Claude Max") + weight_row("gpt-6.2-sol", 2, "50%, on ChatGPT Pro") + "</ul>" + acts(btn("Preview the pool", "primary", "eye"), btn("Add a model", "", "plus")) +
                note("Nothing uses it until an automation picks it."), id_="p-wpls-new")
    plan2 = [("A", "claude-sonnet-5-5", "Claude Max", "plan", 50, 0, 0), ("B", "gpt-6.2-sol", "ChatGPT Pro", "plan", 50, 100, 0)]
    many = wcard("More than 8 pools", chips_(["All 12", "Every project", "api", "ops", "shop", "Not used"]) + '<ul class="cl cl--say">' + "".join(
        f'<li><a href="#">{sm("layers")}<span>{n}<small>{s}</small></span>{mix_line(p)}<small class="pk-n">{u}</small></a></li>' for n, s, p, u in [
            ("Strong", "every project", MIX_API, "4 use it"), ("Light", "every project", MIX_TALK, "4 use it"), ("Reviewers", "every project", MIX_REV, "3 use it"), ("Light", "ops", MIX_OPS, "2 use it"), ("Shop", "shop", MIX_OPS, "2 use it"), ("Heavy", "every project", plan2, "not used")]) +
                 "</ul>" + '<a class="link" href="#">6 more</a>', id_="p-wpls-many")
    more = wcard("The rest of it, opened", says([(sm("bolt"), "Pools of one automation", "they stand in this list by its name, each with Share it", "0"), (sm("layers"), "Every model", "where it is used, its limit, and whether it can run", "10"), (sm("pie"), "Compare in full", "first pass, sent back, what stood, turns and time", ""), (sm("play"), "Try a model first", "it replays runs you kept, without a forge", ""),
                                     (sm("shield"), "Check the models", "one small paid call to each, with your limit", ""), (sm("clock"), "Models that retire", "asks the providers, and warns 90 days before", "on")]), id_="p-wpls-more")
    help_ = wcard("Behind the ?", says([(sm("rerun"), "What a pool is", "A few models under one name. Each run draws one by chance when it starts, by the shares you set.", ""), (sm("bolt"), "Who can use it", "Any number of automations. Change it once, and all of them follow from their next run.", ""),
                                         (sm("spend"), "What a run may cost", "Set on each automation, never on the pool.", ""), (sm("folder"), "A version for one project", "It has the same name, and only that project draws from it.", "")]), id_="p-wpls-help")
    states = wcard("In every state", tile_row(
        state_tile(None, "No pool yet", "One line says what a pool is for.", btn("New pool", "", "plus")),
        state_tile(None, "Used by nothing", "Its line says so, where the automations stand.", btn("Use it", "")),
        state_tile(None, "The same pool twice", "Two automations have the same pool of their own. pi suggests to share one.", btn("Open the change", "")),
        state_tile("fix", "None of its models can run", "Its bar is an empty outline. Its line says when the first is back, and how many jobs wait.", btn("See the jobs", "")),
        state_tile("fix", "An automation asks for a pool that is not there", "It starts nothing, and nothing is spent. Needs a look says which one.", btn("Choose a pool", "")),
        state_tile("fix", "The file can&#39;t be read", "The last pools that were valid stay in use, and the page says since when.", btn("Open the file", "")),
        state_tile(None, "Machines differ", "A model that a machine can&#39;t run leaves the draw on that machine only.", ""),
        state_tile(None, "As a viewer", "Every pool, mix and name. No button, and no suggestion to open.", "")), id_="p-wpls-states")
    return calm("System", "Models", "", cols2_(look, tips) + pools + cols2_(roles, plans) + ways("p-wpls-rest", [("bolt", "Pools of one automation", "0"), ("layers", "Every model", "10"), ("pie", "Compare in full", "first pass, sent back, time"), ("play", "Try a model first", "it replays runs you kept"), ("shield", "Check the models", "one small paid call to each"), ("clock", "Models that retire", "warns 90 days before")]), crumbs=("System", "Spend"), tabs=views([t if isinstance(t, str) else t[0] for t in SYSTEM_TABS["Spend"]], "Models", "Spend views"),
                below=cols2_(new + many, more + help_) + states)


# ---------------------------------------------------------------- one pool
def cell_(i, pct, of):
    v = f'<b>{pct}%<small>{of}</small></b>' if pct else f'<b class="pu__few">{of}</b>'
    return f'<span class="pu__c" data-l="{"ABCD"[i]}">{bar_(pct, f"merged {of}", "ok") if pct else ""}{v}</span>'


def users_table():
    head_ = '<p class="pu__h" aria-hidden="true"><span>What a run may cost</span>' + "".join(f"<span>{m[1]}</span>" for m in STRONG_) + "</p>"
    rows = "".join(f'<li><a href="#"><span class="pu__n"><b>{n}</b> {ptag(p)}<small>{a} on a plan, {b} on OpenRouter</small></span>{"".join(cell_(i, *c) for i, c in enumerate(cs))}</a></li>' for n, p, a, b, cs in USERS)
    return f'<div class="pu">{head_}<ul>{rows}</ul></div>'


def pool_calm():
    mixed = wcard("Its mix", mix(MIX_API, "Strong"), id_="p-wpl-mix", help_="Pool", end=btn("Change it", "", "edit"))
    used = wcard("What it merges for each automation", users_table(), id_="p-wpl-used", sub="30 days", end=btn("Use it in another", "", "plus"))
    models = wcard("Its models", pool_short(STRONG_), id_="p-wpl-models", cls="wpl-one", end='<a class="link" href="#">Compare in full</a>')
    tips = wcard("pi suggests", lines_act([
        (sm("spend"), "Give Fix api issues a Strong of its own, without qwen3-coder<small>It merged 15 of 26 there, at $0.94 each, and 19 of 23 in Fix frontend issues. The other three keep this one.</small>", btn("Open the copy"))]), id_="p-wpl-tips")
    # under the line
    change = wcard("Change it, opened", mix_change([("A", "claude-sonnet-5-5", "plan", 43, 60), ("B", "gpt-6.2-sol", "plan", 29, 20), ("C", "gemini-4-neon", "plan", 14, 10), ("D", "qwen3-coder", "paid", 14, 10)], "Strong") + '<ul class="setl">' +
                   weight_row("claude-sonnet-5-5", 6, "43% now, 60% after") + weight_row("gpt-6.2-sol", 2, "29% now, 20% after") + weight_row("gemini-4-neon", 1, "14% now, 10% after") + weight_row("qwen3-coder", 1, "14% now, 10% after") + "</ul>" +
                   acts(btn("Preview the change", "primary", "eye"), btn("Add or take out a model", "", "plus"), btn("Copy as text", "ghost")), id_="p-wpl-change")
    reach = wcard("What the preview says", says([(sm("bolt"), "4 automations draw by it", "From their next run. Their limits stay as they are.", ""), (sm("queue"), "5 jobs in line use the new pool", "None is refused, and what runs now keeps its model.", ""),
                                                 (sm("rerun"), "2 retries are on a model you take out", "They stop, and nothing is spent. This line stands only when it is so.", "")]) + acts(btn("Change it for all 4", "primary"), btn("Only for one automation", "ghost")) +
                  note("Only a person changes a pool. pi can suggest it, and opens it filled in."), id_="p-wpl-reach")
    shop = lambda n: f'<li class="setr"><span><b>{n}</b><small>no limit is set for OpenRouter</small></span><span class="pk-two"><input class="wf-box wf-box--sm ae-n" type="text" aria-label="Most a run of {n} may cost on OpenRouter" placeholder="$"><label class="field__check"><input type="checkbox">No limit</label></span></li>'
    paid = wcard("A pool gets its first OpenRouter model", say("<b>Two automations need a limit first.</b> Until now their runs cost no dollars.", "attention", "fix") + '<ul class="setl">' + shop("Fix shop issues") + shop("Check the shop&#39;s links") + "</ul>" +
                 acts(btn("Preview the change", "", "eye")) + note("The change waits until each has a number or No limit."), id_="p-wpl-paid")
    ver = wcard("A version for one project", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{sm("folder")}<span>{t}<small>{s}</small></span>{x}</a></li>' for t, s, x in [("Every project", "4 automations", mix_line(MIX_TALK)), ("ops", "2 automations", mix_line(MIX_OPS))]) + "</ul>" + acts(btn("Change the one of ops"), btn("Let ops use the common one", "ghost")) +
                note("The automations of ops keep saying Light, and draw from their own version."), id_="p-wpl-project", sub="Light")
    gone = wcard("Delete, opened", say("<b>Strong can&#39;t be deleted yet.</b> 4 automations draw from it.", "attention", "fix") + acts(btn("Move them to Light"), btn("Give each its own copy", "ghost")), id_="p-wpl-delete")
    more = wcard("The rest of it, opened", says([(sm("layers"), "Make a copy", "under a new name, used by nothing yet", ""), (sm("folder"), "A version for one project", "the same name, and other models there", ""), (sm("shield"), "Check its models", "one small paid call to each, with your limit", ""),
                                     (sm("rerun"), "Undo the last change", "sam added qwen3-coder on 2 Dec", ""), (sm("failed"), "Delete", "once nothing draws from it", "")]), id_="p-wpl-more")
    states = wcard("In every state", tile_row(
        state_tile(None, "Too few to compare", "Under 10 pull requests a model has its count and no bar.", ""),
        state_tile(None, "An automation without pull requests", "It has how often each model was drawn there.", ""),
        state_tile(None, "It has its own copy now", "Fix api issues is gone from this list. Its own page says that it came from Strong.", ""),
        state_tile("fix", "None can run", "It says when the first is back, and which automations have jobs waiting.", btn("See the jobs", "")),
        state_tile(None, "Used by nothing", "The list makes place for one line.", btn("Use it in an automation", "", "plus")),
        state_tile(None, "As a viewer", "The same page, without a button.", "")), id_="p-wpl-states")
    return calm("System", "Strong", "Every project can use it. 4 automations do.", mixed + used + cols2_(models, tips) + ways("p-wpl-rest", [("layers", "Make a copy", "under a new name"), ("folder", "A version for one project", "none yet"), ("shield", "Check its models", "one small paid call to each"), ("rerun", "Undo the last change", "qwen3-coder, by sam"), ("failed", "Delete", "once nothing draws from it")]), crumbs=("System", "Spend", "Models"), below=cols2_(change, reach + paid) + cols2_(ver + gone, more) + states)


# ---------------------------------------------------------------- what an automation shows of it
def pick_opt(name, scope, pool, used, on=False):
    return (f'<label class="wf-opt pk-o{" wf-opt--on" if on else ""}"><input type="radio" name="pk-pool"{" checked" if on else ""}><span><b>{name}</b><small>{scope}</small></span>{mix_line(pool)}<small class="pk-u">{used}</small></label>')


def pick_page():
    choose = wcard("Its model, on Edit", seg_(["One model", "A role", "A shared pool", "A pool of its own"], "A shared pool", "Where its model comes from") +
                   '<div class="wf-opts" role="radiogroup" aria-label="Which pool">' + pick_opt("Strong", "claude-sonnet-5-5, gpt-6.2-sol, gemini-4-neon, qwen3-coder", MIX_API, "4 automations", True) + pick_opt("Light", "claude-haiku-5-5, gpt-6-luna, gemini-3.5-flash-lite, deepseek-v3.2", MIX_TALK, "4 automations") + pick_opt("Reviewers", "claude-opus-5-5, gpt-6.2-sol", MIX_REV, "3 reviews") + "</div>" +
                   '<p class="pk-l">What a run of this automation may cost</p><div class="pk-lim">' + text_("On a plan, at list price", "$20.00") + text_("On OpenRouter", "$2.00") + '<label class="field__check"><input type="checkbox">No limit</label></div>' +
                   acts(btn("Preview the change", "primary", "eye"), btn("Open Strong", "ghost", "chev-r")), id_="p-wpp-choose", sub="Fix api issues")
    steps = wcard("Several pools in one automation", '<ul class="setl">' + "".join(f'<li class="setr"><span><b>{n}</b><small>{s}</small></span>{v}</li>' for n, s, v in [
        ("Fix it", "the work itself", '<select class="wf-box wf-box--sm" aria-label="Pool for Fix it"><option>Strong</option></select>'),
        ("Review", "a second agent, at most $0.30", '<select class="wf-box wf-box--sm" aria-label="Pool for Review"><option>Reviewers</option></select>'),
        ("Repair", "goes on in the run it repairs", '<span class="wt-n">the model it drew</span>')]) + "</ul>" +
                  note("Without a pool of its own, a review draws from the pool of the work, as today."), id_="p-wpp-steps", sub="Fix api issues")
    ask_ = wcard("Change a pool from an automation", say("<b>Strong is shared.</b> 3 other automations draw from it: Fix frontend issues, Fix billing issues and Review merge requests.") + acts(btn("Change it for all 4"), btn("Give this one its own copy")), id_="p-wpp-shared")
    own = wcard("Share a pool of its own", '<div class="pk-f">' + text_("Its name", "Shop") + "</div>" + f'<p class="pk-mx">{mix_line(MIX_OPS)}</p>' + acts(btn("Share it", "", "layers")) + note("Fix shop issues draws from it by its name from now on, and others can pick it."), id_="p-wpp-share", sub="Fix shop issues")
    named = wcard("Where a pool is only named", '<ul class="cl cl--say">' + "".join(f'<li><a href="#">{m}<span>{t}<small>{s}</small></span>{x}</a></li>' for m, t, s, x in [
        (sm("bolt"), "Strong", "on Fix api issues, under its limits. It opens the pool", mix_line(MIX_API)), (sm("eye"), "Reviewers", "on the same page, at the step Review", mix_line(MIX_REV)),
        (sm("queue"), "Draws from Strong", "on a job in line: up to $2.00 on OpenRouter, or a plan", mix_line(MIX_API)), (sm("runs"), "Drew from Strong", "on a run: the pool as it was then", mix_drawn(MIX_API, "B"))]) + "</ul>", id_="p-wpp-named")
    states = wcard("In every state", tile_row(
        state_tile(None, "A pool of its own", "Its models and weights stand here, as today, with Share it.", ""),
        state_tile(None, "A pool that costs dollars", "On OpenRouter has to hold a number or No limit before the preview opens.", ""),
        state_tile(None, "A pool on plans alone", "On OpenRouter is not asked.", ""),
        state_tile(None, "The project has its own version", "The line says Light, the one of ops.", ""),
        state_tile("fix", "The pool is gone", "Somebody took it out of the file by hand. The automation starts nothing until you choose.", btn("Choose a pool", "")),
        state_tile(None, "As a viewer", "The names and the mix, and nothing to choose.", "")), id_="p-wpp-states")
    return f'<a class="skip" href="#main">Skip to content</a>\n<main id="main" class="wf-comp">{choose}{cols2_(steps, ask_)}{cols2_(named, own)}{states}</main>'


CSS28 = """
.pl { display: grid; margin: 0; padding: 0; list-style: none; } .pl li + li { border-top: 1px solid var(--line); } .pl a { display: grid; grid-template-columns: 170px minmax(0, 1fr) 270px; gap: 6px 28px; align-items: start; padding: 14px 0; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .pl li:first-child a { padding-top: 6px; }
.pl small { display: block; margin-top: 5px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; } .pl small b { color: var(--ink); } .pl__n b { font-size: 16px; } .pl__n small { margin-top: 2px; } .pl__u small { margin-top: 2px; }
.pu ul { margin: 0; padding: 0; list-style: none; } .pu li + li { border-top: 1px solid var(--line); } .pu a, .pu__h { display: grid; grid-template-columns: minmax(0, 1.5fr) repeat(4, minmax(0, 1fr)); gap: 22px; align-items: center; color: var(--ink); text-decoration: none; } .pu a { padding: 11px 0; font-size: 14.5px; line-height: 20px; } .pu__h { margin: 0; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.pu small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; } .pu__n small { display: block; margin-top: 2px; } .pu__c b { font-size: 14px; } .pu__c b small { margin-left: 6px; } .pu__few { color: var(--ink-muted); font-weight: 500; } .pu__c .mb { margin-bottom: 1px; }
.pk-l { margin: 16px 0 6px; color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 600; } .pk-f { max-width: 320px; } .setr > .pk-two { display: flex; flex: none; gap: 14px; align-items: center; } .field__check.field__check { display: inline-flex; gap: 7px; align-items: center; font-size: 14px; white-space: nowrap; } .pk-lim { display: flex; flex-wrap: wrap; gap: 10px 16px; align-items: center; } .pk-lim { align-items: end; } .pk-lim .field__check { padding-bottom: 9px; } .pk-mx { margin: 14px 0 4px; }
.pk-o.pk-o { grid-template-columns: auto minmax(0, 1fr) auto 110px; } .pk-o > span:nth-child(2) { display: grid; gap: 2px; font-size: 14px; } .pk-n { width: 58px; text-align: right; white-space: nowrap; } #p-wpls-many .gl-pick { margin-bottom: 4px; } .pk-o .mx1, #p-wpp-named .mx1, #p-wpl-project .mx1, #p-wpls-many .mx1 { grid-template-columns: 150px 158px; font-size: 13px; } #p-wpp-named .mx1--drawn small { white-space: normal; } .seg { justify-self: start; } .wpl-one .mr--3 ul { grid-template-columns: minmax(0, 1fr); } .wpl-one .mr--3 li:nth-child(2) { border-top: 1px solid var(--line); } .wpl-one .mr--3 a { padding-block: 8px; } .pu__n .wf-ptag { margin-left: 4px; } .pk-u { text-align: right; } #p-wpp-choose .seg { margin-bottom: 12px; }
@media (max-width: 760px) { .pl a { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; padding: 12px 0; } .pl__m { grid-column: 1 / -1; grid-row: 2; } .pl__u { text-align: right; } .pl__u small { display: none; } .pl .mx__v--one.mx__v--one { display: none; }
  .pu__h { display: none; } .pu a { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 10px; } .pu__n { grid-column: 1 / -1; } .pu__c .mb { display: none; } .pu__c::before { content: attr(data-l) " "; color: var(--ink-muted); font-size: 13px; font-weight: 600; } .pu__c b small { display: block; margin: 0; } .pu__c .pu__few { font-size: 13px; }
  .pk-o.pk-o { grid-template-columns: auto minmax(0, 1fr) auto; } .pk-o .mx1.mx1 { grid-column: 2 / -1; grid-row: 2; } .pk-o .mx1.mx1, #p-wpp-named .mx1.mx1, #p-wpl-project .mx1.mx1, #p-wpls-many .mx1.mx1 { grid-template-columns: 72px auto; } #p-wpls-many .pk-n { order: -1; } #p-wpls-many .cl a > .ic { order: -3; } #p-wpls-many .cl a > span:not(.mx1) { order: -2; flex: 1 1 0; } .pk-u { grid-column: 3; grid-row: 1; } #p-wpp-choose .seg { flex-wrap: wrap; } }
"""

NB = "**Planned (#1683).** Not built. Today a pool belongs to one automation: its models and weights are written in that automation, and a second one that wants the same mix has a copy."
README28 = {
    "WorkPools": rd("Spend > Models once a pool has a name: every pool a line, with who draws from it now and which automations use it.",
                    "- **Pools** lists all of them, the most used first: its name, for which projects, who draws now, how much of that runs on plans and on OpenRouter, what is left out, and who uses it. A line opens the pool (WorkPool). Past 8 pools a line is one row, and the projects stand above the list.\n"
                    "- **One bar a pool**: Now alone, in the colours of WorkPoolMix. The shares a person set stand on the pool's own page.\n"
                    "- **A project's own version** is a line under the common one, with the project's tag. The same name means the same purpose, not the same models.\n"
                    "- **Who uses it** counts automations. A pool that only reviews draw from says reviews.\n"
                    "- **New pool** starts empty, from another pool, or from the pool of an automation. Nothing uses it until an automation picks it.\n"
                    "- **pi suggests** a copy for one automation where a model does worse there than elsewhere, a shared pool for an automation on one paid model, and one pool where two automations have the same. It opens the change filled in, and writes nothing.\n"
                    "- **Who does what** has the roles and the automations on one model. They draw nothing.\n"
                    "- **The models of a pool** are not on this page. Each pool would take a table of its own, and three of them filled two screens.",
                    ["p-wpls-look", "p-wpls-tips", "p-wpls-pools", "p-wpls-roles", "p-wpls-plans", "p-wpls-new", "p-wpls-many", "p-wpls-more", "p-wpls-help", "p-wpls-states"], "`modelPools` in the triggers file, by project; the automations that name each; which models can run now, as Models reads them today; and what each model merged for each automation (#1313).",
                    "The owner asked on 27 Dec for pools that many automations can use, and for a design that holds many of them. A list does: a pool more is a line more. A panel for each, as WorkModelsCalm draws them while a pool belongs to one automation, does not.\n\n" + BOUND, NB + " It takes the place of WorkModelsCalm once pools have a name."),
    "WorkPool": rd("Spend > Models > one shared pool: its mix, the automations that draw from it, and what each model does for each of them.",
                   "- **Its mix** is WorkPoolMix in full: what you set, who draws now, and the split over plans and OpenRouter. It has no limit in it, because a pool has none.\n"
                   "- **What it merges for each automation**: a line for each, with what a run of it may cost on a plan and on OpenRouter, and what each model merged there with the count behind it. Read along a line. Two models are only compared on the same work, so there is no total for the pool.\n"
                   "- **Under 10 pull requests** a model has its count and no bar. An automation that opens none has how often each was drawn.\n"
                   "- **Change it** shows the mix today and after, while you type. The preview says who draws by it from then on, how many jobs in line use the new pool, and which retries can't go on. It offers the change for all of them, or for one automation as a copy.\n"
                   "- **The first OpenRouter model** in a pool needs a limit on each automation that has none. They stand in the preview, each with a box and No limit, and the change waits for them.\n"
                   "- **A version for one project** has the same name. Its automations change nothing.\n"
                   "- **Delete** is refused while something draws from it, and says what. It offers to move them, or to give each its own copy.\n"
                   "- **Only a person** changes a pool.",
                   ["p-wpl-mix", "p-wpl-used", "p-wpl-models", "p-wpl-tips", "p-wpl-change", "p-wpl-reach", "p-wpl-paid", "p-wpl-project", "p-wpl-delete", "p-wpl-more", "p-wpl-states"], "The pool and its versions from `modelPools`; the automations that name it, with their limits; deliveries by model and automation (#1313); the jobs in line that draw from it, asked of the worker's own pickup check; and the audit log for the last change.",
                   "A shared pool changes many automations at once. So the page leads with who they are and how it does for each, and every change says whom it reaches before it is saved.\n\n" + BOUND, NB),
    "WorkPoolPick": rd("A shared pool on an automation: choosing one, several in one automation, sharing one it has, and where a pool is only named.",
                       "- **Its model, on Edit**, takes the place of One model, In order and Drawn from a pool there: one model, a role, a shared pool, or a pool of its own. A shared pool is chosen by its name, with its models, its mix and who uses it.\n"
                       "- **What a run may cost** stands under it, because it belongs to the automation: on a plan, on OpenRouter, or No limit. A pool that costs dollars can't be saved without one.\n"
                       "- **Several pools in one automation**: the work draws from one and its review from another. A repair goes on with the model it drew. Without a pool of its own a review uses the pool of the work, as today.\n"
                       "- **Changing a pool from an automation** always asks for whom: for all that use it, or for this one as its own copy.\n"
                       "- **Share it** gives the pool of one automation a name. That automation then uses it by the name.\n"
                       "- **Where it is only named**, on an automation, a step, a job in line and a run, it is its name and its mix in one line (WorkPoolMix). A run keeps the pool as it was then.",
                       ["p-wpp-choose", "p-wpp-steps", "p-wpp-shared", "p-wpp-named", "p-wpp-share", "p-wpp-states"], "The pools an automation's project can use, `run.modelSelection` with a pool's name, `run.review` with one of its own, the automation's two limits, and the pool as the run's record kept it.",
                       "An automation is where a person chooses, and where a shared pool can surprise: a change made here reaches others. So it says who they are, and asks.", NB),
}
CARDS28 = [("WorkPools", 2600, 1440, "Spend > Models with shared pools: every pool a line, with who draws now and which automations use it", "Models with shared pools", pools_calm),
           ("WorkPool", 2600, 1440, "One shared pool: its mix, the automations that use it, and what each model does for each of them", "A shared pool", pool_calm),
           ("WorkPoolPick", 1300, 1200, "A shared pool on an automation: choosing one, several in one automation, and where it is only named", "Choosing a pool", pick_page)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS28:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + MIX_CSS + CSS27 + CSS28)
        if name in README28:
            readme(name, README28[name])
    print("work first, shared pools, written")
