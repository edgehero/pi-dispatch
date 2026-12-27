"""Work first (#1352): Spend > Models, calm (#1675), 27 Dec.

Models answers one question: which models should do my work? It is drawn by the work, since two models are only compared on the same
work: each pool and role with its models, what each draws now, what it delivered there and what it cost. All that is known of one model
stands together once it is opened, where today it stands in six tables."""
from gen_work26 import *
from poolmix import *

POOL1 = [  # state, model, plan or key, share set, share now, runs in 7 days, merged %, of, paid each, under it
    ("fix", "claude-sonnet-5-5", "Claude Max", 43, 0, 48, 81, "58 of 72", "$0.00", "$1.10 list price"), ("", "gpt-6.2-sol", "ChatGPT Pro", 29, 50, 31, 76, "29 of 38", "$0.00", "$0.96 list price"),
    ("", "gemini-4-neon", "Google AI Ultra", 14, 25, 15, 70, "14 of 20", "$0.00", "$0.84 list price"), ("", "qwen3-coder", "OpenRouter", 14, 25, 14, 58, "15 of 26", "$0.94", "")]
POOL2 = [("fix", "claude-haiku-5-5", "Claude Max", 33, 0, 61), ("cool", "gpt-6-luna", "ChatGPT Pro", 17, 0, 22), ("", "gemini-3.5-flash-lite", "Google AI Ultra", 17, 33, 25), ("", "deepseek-v3.2", "OpenRouter", 33, 67, 60)]
WHY = {"fix": "sign in again", "cool": "back at 15:40", "": ""}


def bar_(pct, label, tone, at=None):
    tick = f'<line class="mb__s" x1="{at}%" x2="{at}%" y1="0" y2="16"/>' if at is not None else ""
    return f'<svg class="mb" height="16" role="img" aria-label="{label}"><rect class="mb__t" y="4" width="100%" height="8" rx="4"/>{f"<rect class=mb__f--{tone} y=4 width={pct}% height=8 rx=4 />" if pct else ""}{tick}</svg>'


def state_(k):
    return mark("fix") if k == "fix" else (sm("clock") if k == "cool" else sm("done"))


def now_(now, k, runs):
    """Why a model is left out now, and its runs of 7 days. Its share stands once, in the mix above the rows (poolmix.py)."""
    return f'<span class="mr__d">{"" if now else f"<b>{WHY[k]}</b>"}<small>{runs} runs</small></span>'


def pool_rows(rows):
    """The models of a pool on the same work: what each draws now beside the share it was given, what it merged, and what each cost."""
    out = "".join(f'<li><a href="#">{state_(k)}<span class="mr__n"><b><span class="mx-l">{"ABCD"[i]}</span>{m}</b><small>{p}</small></span>{now_(now, k, runs)}<span class="mr__c" data-l="Merged">{bar_(mg, f"merged {of}", "ok")}<b>{mg}%<small>{of.replace(" of ", "/")}</small></b></span>'
                  f'<span class="mr__p"><b>{paid}</b>{f"<small>{lst.split()[0]}</small>" if lst else ""}</span></a></li>' for i, (k, m, p, set_, now, runs, mg, of, paid, lst) in enumerate(rows))
    return f'<div class="mr mr--5"><p class="mr__h" aria-hidden="true"><span></span><span></span><span>7 days</span><span>Merged</span><span>Paid, list price</span></p><ul>{out}</ul></div>'


def pool_short(rows):
    return '<div class="mr mr--3"><ul>' + "".join(f'<li><a href="#">{state_(k)}<span class="mr__n"><b><span class="mx-l">{"ABCD"[i]}</span>{m}</b><small>{p}</small></span>{now_(now, k, runs)}</a></li>' for i, (k, m, p, set_, now, runs) in enumerate(rows)) + "</ul></div>"


def models_calm():
    look = wcard("Needs a look", lines_act([
        (mark("fix"), "Claude Max needs signing in again<small>Its two models are left out, and 3 jobs wait.</small>", btn("Sign in")),
        (sm("clock"), "claude-opus-5-5 retires on 1 Mar<small>The role review uses it. The replacement you checked is claude-sonnet-5-5.</small>", btn("Replace it"))]), id_="p-wmdc-look")
    tips = wcard("pi suggests", lines_act([
        (sm("spend"), "Draw claude-sonnet-5-5 more in Fix api issues<small>It merged 58 of 72, and its plan paid. qwen3-coder merged 15 of 26, at $0.94 each.</small>", btn("Open the weights")),
        (sm("edit"), "Use claude-sonnet-5-5 as editor<small>It merged 33 of 42 at $0.38 each. claude-opus-5-5 merged 35 of 44 at $0.71.</small>", btn("Adopt it"))]), id_="p-wmdc-tips")
    one = wcard("Pool of Fix api issues", mix(MIX_API, "Pool of Fix api issues", ("$20.00", "$2.00")) + pool_rows(POOL1), id_="p-wmdc-pool", help_="Pool", end=btn("Change its weights", "", "edit"))
    two = wcard("Pool of Answer @pi", mix(MIX_TALK, "Pool of Answer @pi in comments", ("$10.00", "$1.00")) + pool_short(POOL2), id_="p-wmdc-talk", end=btn("Change its weights", "", "edit"))
    roles = wcard("Who does what", says([(sm("edit"), "Editor", "claude-opus-5-5, then claude-sonnet-5-5", "Fix frontend issues"), (sm("edit"), "Editor in docs", "claude-sonnet-5-5", "Docs nightly"), (sm("eye"), "Review", "claude-opus-5-5", "3 automations")]),
                  id_="p-wmdc-roles", end='<a class="link" href="#">Change</a>')
    plans = wcard("Used of each plan and key", meterrow("Claude Max, 7 days", "resets Mon", .61, "61%", "100%") + meterrow("Claude Max, 5 hours", "resets 17:10", .38, "38%", "100%") + meterrow("Google AI Ultra", "resets 1 Jan", .44, "44%", "100%") +
                  meterrow("OpenRouter key", "resets 1 Jan", .368, "$18.40", "$50.00"), id_="p-wmdc-plans", end='<a class="link" href="#">Connections</a>')
    # under the line
    model = wcard("A model, opened", '<p class="pg-say">claude-sonnet-5-5</p>' + props([("Runs on", "Claude Max, claude-team"), ("Can it run", "not now: sign in again"), ("In pools", "Fix api issues, 43%"), ("In roles", "editor in docs, and after claude-opus-5-5 as editor"), ("Merged", "58 of 72 in Fix api issues, 33 of 42 as editor"), ("Its own limit", "none")]) +
                  acts(btn("Sign in"), btn("Compare it", "ghost"), btn("Try it first", "ghost", "play")), id_="p-wmdc-one")
    cell = lambda v, u: f'{v}<small class="wt-n">{u}</small>'
    comp = wcard("Compare in full, opened", plain_wt([("Model", 0), ("Runs", 1), ("Merged", 1), ("First pass", 1), ("Sent back", 1), ("Stood", 1), ("Paid for each", 1), ("At list price", 1)], [
        ["claude-sonnet-5-5", cell("118", "97% completed"), cell("81%", "58 of 72"), cell("70%", "40 of 57"), cell("21%", "16 of 76"), cell("98%", "49 of 50"), "$0.00", "$1.10"], ["gpt-6.2-sol", cell("64", "95% completed"), cell("76%", "29 of 38"), cell("61%", "17 of 28"), cell("26%", "10 of 39"), cell("96%", "25 of 26"), "$0.00", "$0.96"],
        ["gemini-4-neon", cell("30", "93% completed"), cell("70%", "14 of 20"), cell("55%", "7 of 13"), cell("33%", "7 of 21"), cell("92%", "11 of 12"), "$0.00", "$0.84"], ["qwen3-coder", cell("45", "91% completed"), cell("58%", "15 of 26"), cell("41%", "6 of 15"), cell("44%", "12 of 27"), cell("87%", "13 of 15"), "$0.94", "$0.94"]]) +
        say("<b>In part.</b> One machine&#39;s runs are here since 2 Dec. What is missing is in no row.", "attention", "fix"), id_="p-wmdc-full", sub="Fix api issues, 30 days", end='<div class="seg" role="group" aria-label="Range"><a href="#" aria-current="page">30 days</a><a href="#">90 days</a></div>')
    w = lambda m, v, was, sh: f'<li class="setr"><span><b>{m}</b><small>{sh}</small></span><input class="wf-box wf-box--sm ae-n" type="text" aria-label="Weight of {m}" value="{v}"></li>'
    weights = wcard("Open the weights opens this", mix_change([("A", "claude-sonnet-5-5", "plan", 43, 60), ("B", "gpt-6.2-sol", "plan", 29, 20), ("C", "gemini-4-neon", "plan", 14, 10), ("D", "qwen3-coder", "paid", 14, 10)], "Pool of Fix api issues") + '<ul class="setl">' + w("claude-sonnet-5-5", 6, 3, "43% now, 60% after") + w("gpt-6.2-sol", 2, 2, "29% now, 20% after") + w("gemini-4-neon", 1, 1, "14% now, 10% after") + w("qwen3-coder", 1, 1, "14% now, 10% after") + "</ul>" +
                    acts(btn("Preview the weights", "primary", "eye"), btn("Add or take out a model", "", "plus"), btn("Copy as text", "ghost")) + note("Only a person changes a weight or a role. Runs that started keep their model. The models of a pool and its limits are set on its automation, and this opens that."), id_="p-wmdc-weights")
    help_ = wcard("Behind the ?", says([(sm("rerun"), "How a run gets its model", "It draws one by chance when it starts, by these shares, among those that can run then.", ""), (sm("runs"), "What the runs are", "How often the pool drew it in 7 days. What it merged is of 30 days.", ""), (sm("spend"), "What the two bars are", "Set is the share you gave each model. Now is who draws: while one is left out, the rest take its share.", ""),
                                         (sm("pr"), "Whose pull request it is", "The model that opened it, with every later run on it in the cost.", ""), (sm("info"), "Why ChatGPT Pro has no bar", "It does not report its use. A limit shows when one is met.", ""), (sm("info"), "When pi suggests something", "Both models have at least 20 pull requests on the same work, and one is clearly better or cheaper.", "")]), id_="p-wmdc-help")
    more = wcard("The rest of it, opened", says([(sm("plus"), "New pool", "on an automation: 2 models or more, on plans, on OpenRouter or both", ""), (sm("layers"), "Every model", "where it is used, its limit, and whether it can run", "10"), (sm("pie"), "Compare in full", "first pass, sent back, what stood, turns and time", ""), (sm("play"), "Try a model first", "it replays runs you kept, without a forge", ""), (sm("clock"), "Models that retire", "asks the providers, and warns 90 days before", "on")]), id_="p-wmdc-more")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Nothing needs a look", "The first panel is gone, and pi suggests takes the row.", ""),
        state_tile(None, "Too few to compare", "Under 10 pull requests a model has its count and no bar.", ""),
        state_tile(None, "Not the same work", "A role served different weeks. It says so, and draws no bars side by side.", ""),
        state_tile("fix", "It cools down", "Its line says until when, and has the button that ends it early.", btn("Clear cooldown", "")),
        state_tile("fix", "Its limit is used up", "Its week&#39;s $80.00 is gone. It says when it frees, and how many jobs wait.", btn("See the jobs", "")),
        state_tile("fix", "No price is known", "A run with a dollar limit does not start on it, since nothing can hold it to that.", ""),
        state_tile("fix", "It could not be read", "The page says what is not known. A bar is never drawn from an old number.", btn("Reload", "")),
        state_tile(None, "No pool and no role yet", "Each automation names its own model. One line offers to make a pool.", btn("Make a pool", "", "plus")),
        state_tile(None, "As a viewer", "Every number and model. No button, and no suggestion to open.", "")), id_="p-wmdc-states")
    return calm("System", "Models", "", cols2_(look, tips) + one + two + cols2_(roles, plans) + ways("p-wmdc-rest", [("plus", "New pool", "2 models or more"), ("layers", "Every model", "10"), ("pie", "Compare in full", "first pass, sent back, time"), ("play", "Try a model first", "it replays runs you kept"), ("clock", "Models that retire", "warns 90 days before"), ("info", "When pi suggests something", "")]), crumbs=("System", "Spend"), tabs=views([t if isinstance(t, str) else t[0] for t in SYSTEM_TABS["Spend"]], "Models", "Spend views"),
                below=cols2_(model + weights, more + help_) + comp + states)


def mix_page():
    """The component itself: its four sizes, its states and where it stands."""
    full = wcard("In full", mix(MIX_API, "Pool of Fix api issues", ("$20.00", "$2.00")), id_="p-wpm-full", sub="on Models, one for each pool")
    change = wcard("While its weights change", mix_change([("A", "claude-sonnet-5-5", "plan", 43, 60), ("B", "gpt-6.2-sol", "plan", 29, 20), ("C", "gemini-4-neon", "plan", 14, 10), ("D", "qwen3-coder", "paid", 14, 10)], "Pool of Fix api issues") +
                   note("It follows each number as you type, before anything is saved."), id_="p-wpm-change")
    small_ = wcard("Small", '<ul class="cl cl--say">' + f'<li><a href="#">{sm("bolt")}<span>On an automation<small>beside its limits, and in a project&#39;s list</small></span>{mix_line(MIX_API)}</a></li>' +
                   f'<li><a href="#">{sm("runs")}<span>On a run<small>the pool as it was then, with the model it drew</small></span>{mix_drawn(MIX_API, "B")}</a></li></ul>', id_="p-wpm-small")
    paid = [(k, m, p, kind, s_, {"A": 0, "B": 0, "C": 0, "D": 100}[k], r) for k, m, p, kind, s_, _, r in MIX_API]
    none = [(k, m, p, kind, s_, 0, r) for k, m, p, kind, s_, _, r in MIX_API]
    allin = [(k, m, p, kind, s_, s_, r) for k, m, p, kind, s_, _, r in MIX_API]
    fine = wcard("All of them can run", mix(allin, "Pool of Fix api issues", px=430), id_="p-wpm-fine", sub="Set and Now are the same")
    dear = wcard("Only OpenRouter is left", mix(paid, "Pool of Fix api issues", px=430) + say("<b>Every run costs dollars now.</b> Claude Max frees at 17:10.", "attention", "fix"), id_="p-wpm-paid")
    states = wcard("In every other state", tile_row(
        state_tile("fix", "None can run", "Now is an empty outline, with when the first one is back and how many jobs wait.", btn("See the jobs", "")),
        state_tile(None, "One model", "That is no pool. The model&#39;s name stands there, without a bar.", ""),
        state_tile(None, "More than 6 models", "The smallest stand together as 3 more, at the end. Open it for each.", ""),
        state_tile(None, "A very small share", "It is never thinner than 4 px, and its name is in the rows under the bar.", ""),
        state_tile("fix", "Who can run is not known", "Set stands alone, and Now says that it could not be read.", btn("Reload", "")),
        state_tile(None, "On a phone", "Each segment has its letter, and the rows under it start with the same one.", ""),
        state_tile(None, "To a screen reader", "Each bar is one sentence with every name and share. The rows say the same.", ""),
        state_tile(None, "As a viewer", "The same drawing, without Change its weights.", "")), id_="p-wpm-states")
    return f'<a class="skip" href="#main">Skip to content</a>\n<main id="main" class="wf-comp">{full}{cols2_(change, small_)}{cols2_(fine, dear)}{states}</main>'


CSS27 = """
.wf-comp { display: grid; gap: 18px; padding: 22px; background: var(--canvas); } .wf-comp .wf-card { padding: 24px; }
.mr ul { display: grid; margin: 0; padding: 0; list-style: none; } .mr a, .mr__h { display: grid; align-items: center; gap: 18px; color: var(--ink); text-decoration: none; } .mr--5 a, .mr--5 .mr__h { grid-template-columns: 20px minmax(0, 1.2fr) 130px minmax(0, 1.4fr) 120px; } .mr--3 a { grid-template-columns: 20px minmax(0, 1fr) auto; } .mr--3 ul { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 44px; } .mr--3 .mr__d { text-align: right; } .mx__k + .mr { margin-top: 14px; } .mr--3 li:nth-child(2) { border-top: 0; }
.mr li + li { border-top: 1px solid var(--line); } .mr a { padding: 10px 0; font-size: 14.5px; line-height: 20px; } .mr__h { margin: 0 0 2px; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .mr small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; } .mr__n { min-width: 0; overflow-wrap: anywhere; }
.mr__c { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 12px; align-items: center; } .mr--3 .mr__c { grid-template-columns: minmax(0, 1fr) 88px; } .mr__c b { font-size: 14px; } .mr__p { text-align: right; } .mr__h span:last-child { text-align: right; } .mr a > .ic { color: var(--ok-ink); }
.mb { display: block; width: 100%; overflow: visible; } .mb__t { fill: var(--surface-3); } .mb__f--run { fill: var(--running); } .mb__f--ok { fill: var(--ok); } .mb__s { stroke: var(--ink); stroke-width: 2; }
@media (max-width: 760px) { .mr__h { display: none; } .mr a { padding: 10px 0; } .mr--5 a { grid-template-columns: 20px minmax(0, 1fr) auto; gap: 3px 10px; } .mr--5 .mr__d { grid-column: 3; grid-row: 2; } .mr__d { text-align: right; white-space: nowrap; } .mr__d b { font-size: 13px; } .mr--5 .mr__d b + small { display: none; } .mr--5 a { padding: 8px 0; } .mr--3 a { padding: 6px 0; } .mr--3 .mr__n small { display: none; } .mr--3 .mr__d { display: flex; gap: 8px; align-items: center; } #p-wmdc-pool .wf-card__h .wf-help, #p-wmdc-pool .wf-card__h button.wf-q { display: none; } .mr--3 a { gap: 10px; } .mr--3 ul { grid-template-columns: minmax(0, 1fr); } .mr--3 li:nth-child(2) { border-top: 1px solid var(--line); } #p-wmdc-pool .btn, #p-wmdc-talk .btn { padding: 0 11px; font-size: 12px; } #p-wmdc-pool .btn .ic, #p-wmdc-talk .btn .ic { display: none; } .mr--3 .mr__c--out.mr__c--out { grid-template-columns: auto; justify-content: end; } .mr--3 .mr__c--out .mb { display: none; }
  .mr--5 .mr__c { grid-column: 2; grid-row: 2; grid-template-columns: auto auto; justify-content: start; gap: 6px; } .mr--5 .mr__c .mb { display: none; } .mr--5 .mr__c::before { content: attr(data-l); color: var(--ink-muted); font-size: 12.5px; } .mr__p { grid-row: 1; grid-column: 3; } .mr__c b small { display: inline; margin-left: 5px; } }
"""

README27 = {
    "WorkPoolMix": rd("The mix of a model pool, drawn: the share you gave each model, who draws now, and how much of it runs on plans and on OpenRouter.",
                      "- **Two bars**: Set is the share a person gave each model, Now is who draws at this moment. The bands between them show who takes the share of a model that is left out.\n"
                      "- **Colour says who pays**, never which model: blue runs on a plan, ink costs dollars on OpenRouter, and a dashed outline is left out now. A model is its name, or its letter where the name has no room.\n"
                      "- **The key is the sum**: how much goes to plans and to OpenRouter now, and what one run may cost there.\n"
                      "- **The order** is the pool's own and never changes, so a model keeps its place in both bars and in the rows under them.\n"
                      "- **Four sizes**: in full on Models; while its weights change, today above and after the change under it; in one line where a pool is only named; and on a run, with the model it drew.\n"
                      "- **No legend of models and no pie**: the names stand on the bar, and two lengths under each other are easier to compare than two pies.\n"
                      "- **It says nothing about what is best.** What each model merged and cost stands in the rows under it.",
                      ["p-wpm-full", "p-wpm-change", "p-wpm-small", "p-wpm-fine", "p-wpm-paid", "p-wpm-states"], "A pool's weights and which of its models can run now, as Models reads them today (docs/model-failover.md); for a run, the pool as its record kept it.",
                      "The owner asked for it on 27 Dec. A pool mixes plans and OpenRouter, and a table of shares does not show that a model which can't run moves its work to one that costs dollars.", "**Planned (#1675).** Not built. Today a pool is a table on Models and a list of weights on Change models."),
    "WorkModelsCalm": rd("Spend > Models, calm: what needs a look, what pi suggests, and for each kind of work which models do it, what they deliver and whether they can run.",
                         "- **Needs a look** and **pi suggests** lead, side by side: each says why, and has one button. A suggestion says the numbers of both models. It opens the change filled in, and writes nothing itself.\n"
                         "- **A pool** is a panel, called Pool of and its automation, with Change its weights. It leads with its mix (WorkPoolMix): the share you set, who draws now, how much goes to plans and to OpenRouter, and what a run may cost there. Under it a line for each model: the plan or key it runs on, why it is left out, how often it was drawn in 7 days, what it merged with the count behind it, and what each merged pull request paid. A share stands in the mix only.\n"
                         "- **Paid and list price** stand apart and are never one sum. On a plan paid is $0.00, with the list price under it.\n"
                         "- **A pool without pull requests** has its draws alone.\n"
                         "- **Who does what**: each role with its model, what follows when that can't run, and who uses it.\n"
                         "- **Used of each plan and key**: a bar for each, in its own unit. They are never added up.\n"
                         "- **A model opened** has all that is known of it in one place: what it runs on, where it is used, what it delivered on each kind of work, and its own limit.\n"
                         "- **The rest of it** is a line each: a new pool, every model, the comparison in full, trying a model first, models that retire, and when pi suggests something. The forms are on Change models (WorkModelsEdit).\n"
                         "- **On a phone** a model is its letter in the mix, its name and its price, with what it merged under it.\n"
                         "- **Its other states** stand under the page on this card, never on it.",
                         ["p-wmdc-look", "p-wmdc-tips", "p-wmdc-pool", "p-wmdc-talk", "p-wmdc-roles", "p-wmdc-plans", "p-wmdc-one", "p-wmdc-weights", "p-wmdc-more", "p-wmdc-help", "p-wmdc-full", "p-wmdc-states"], "What Models has today, and the models that retire (`model-proposals.json`), which stand on Change models today.",
                         "The page had six tables, and the same model stood in up to four of them. To decide on one, a person had to find it again in each. Two models can only be compared on the same work, so the work is the panel and the models are its lines.\n\n" + BOUND, PCD("WorkModels")),
}
CARDS27 = [("WorkPoolMix", 1250, 1200, "The mix of a model pool: the share you gave each model and who draws now, on plans and on OpenRouter", "Pool mix", mix_page),
           ("WorkModelsCalm", 3000, 1440, "Spend > Models, calm: what needs a look, what pi suggests, and which models do each kind of work", "Models, calm", models_calm)]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS27:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20 + pg.PROGRESS_CSS + GOALS_CSS + CSS24 + CSS25 + CSS26 + MIX_CSS + CSS27)
        if name in README27:
            readme(name, README27[name])
    print("work first, Models, calm, written")
