"""Spend > Models and its editors, drawn in full for #1361 and #1313.

- WorkModels: the pools, what each model delivered by group of the same work, pi's advice with its bar, every plan and the
  key, what cools down and waits, who does what, and every model in use.
- WorkModelsEdit: a role with its diff, a pool's weights, each plan's windows, the model lifecycle checks, proposals and
  canaries, a first one among them.

A pool has no name of its own: it is the automation's that draws from it, so each is drawn under that automation."""
from gen_work_spend import *
from gen_work_spend import wt as plain_wt

BUILT_M = "**Built (#1361, #1313).** In the console at Spend > Models, light and dark, as this card draws it. Everything that changes something is a person's, with a preview and one Confirm; no tool and no agent token can."
API, TALK = "Fix api issues", "Answer @pi in comments"


def wt(headers, rows, cls="wt--refs"):
    """A table of models, whose names have no space to break at."""
    return plain_wt(headers, rows, cls if "refs" in cls else f"{cls} wt--refs")


def small(value, under):
    return f"{value}<small class=\"wt-n\">{under}</small>"


# ---------------------------------------------------------------- WorkModels
def models_page():
    """Models (24 Dec): the comparison is per group of the same work, since numbers over different work compare nothing."""
    def pool_rows(pool, shares_now):
        total = sum(w for *_, w in POOLS[pool])
        now = {"claude": say_cell("fix", "needs signing in again: left out of new draws"), "chatgpt": "can run; reports no window",
               "ultra": "can run; reports no window", "or": "can run; $31.60 of $50.00 left this month"}
        draws = {"strong": [48, 31, 15, 14], "light": [61, 22, 25, 60]}[pool]
        return [[code(m), PLANS[pl][0], f"{round(100 * w / total)}%", shares_now[k], now[pl], str(draws[k])] for k, (m, pl, w) in enumerate(POOLS[pool])]
    cols = [("Model", 0), ("On", 0), ("Share", 1), ("Share now", 1), ("Now", 0), ("Draws, 7 days", 1)]
    title = lambda name, line: f'<div class="wmd-g"><h3 class="wf-h4">{name}</h3><p class="wf-sys__l">{line}</p>{btn("Change its weights", "", "edit")}</div>'
    pools = wcard("Pools", title(API, "1 of 4 is left out now; the others keep their shares. OpenRouter up to $2.00 a run, plans up to $20.00 at list price.") + wt(cols, pool_rows("strong", ["left out", "50%", "25%", "25%"])) +
                  title(TALK, "1 of 4 is left out now; the others keep their shares. OpenRouter up to $1.00 a run, plans up to $10.00 at list price.") + wt(cols, pool_rows("light", ["left out", "25%", "25%", "50%"])) +
                  note("A run draws its model once, when it starts, by these shares among the models that can run then. One that drew a model that then reached its limit before it started draws again among those paid the same way, never from a plan onto OpenRouter. A run that started keeps its model."),
                  id_="p-wm2-pools")

    heads = [("Model", 0), ("Runs", 1), ("Merged", 1), ("First pass", 1), ("Sent back", 1), ("Stood", 1), ("Paid, each merged", 1), ("At list price", 1)]
    mute = lambda t: f'<span class="muted">{t}</span>'
    row = lambda m, runs, done, mg, of, fp, fpo, sb, sbo, st, sto, paid, lst: [code(m), small(runs, f"{done} completed"), small(mg, of), small(fp, fpo), small(sb, sbo), small(st, sto), paid, lst]
    more = [("Model", 0), ("Opened", 1), ("Reverted", 1), ("Checks failed after", 1), ("Paid a run", 1), ("Turns", 1), ("Time", 1), ("Touched", 1)]
    pool_t = wt(heads, [
        row("claude-sonnet-5-5", "118", "97%", "81%", "58 of 72", "70%", "40 of 57", "21%", "16 of 76", "98%", "49 of 50", "$0.00", "$1.10"),
        row("gpt-6.2-sol", "64", "95%", "76%", "29 of 38", "61%", "17 of 28", "26%", "10 of 39", "96%", "25 of 26", "$0.00", "$0.96"),
        row("gemini-4-neon", "30", "93%", "70%", "14 of 20", "55%", "7 of 13", "33%", "7 of 21", "92%", "11 of 12", "$0.00", "$0.84"),
        row("qwen3-coder", "45", "91%", "58%", "15 of 26", "41%", "6 of 15", "44%", "12 of 27", "87%", "13 of 15", "$0.94", "$0.94")]) + fold("More numbers", wt(more, [
            [code("claude-sonnet-5-5"), "76", "1", "0", "$0.00", "14", "9m", small("12%", "7 of 58")], [code("gpt-6.2-sol"), "39", "0", "1", "$0.00", "17", "11m", small("17%", "5 of 29")],
            [code("gemini-4-neon"), "21", "1", "0", "$0.00", "16", "8m", small("21%", "3 of 14")], [code("qwen3-coder"), "27", "1", "1", "$0.31", "24", "13m", small("40%", "6 of 15")]]) +
            note("Paid a run, turns and time are the middle run&#39;s. Touched is a merged change a person had to answer, approve or steer."), sub="opened, reverted, turns, time")
    role_t = wt(heads, [
        row("claude-opus-5-5", "52", "98%", "80%", "35 of 44", "66%", "23 of 35", "24%", "11 of 45", "100%", "30 of 30", "$0.71", "$0.71"),
        row("claude-sonnet-5-5", "49", "96%", "79%", "33 of 42", "64%", "21 of 33", "26%", "11 of 43", "97%", "28 of 29", "$0.38", "$0.38"),
        [mute(code("gpt-6-luna")), mute(small("6", "100% completed")), mute(small("3 of 4", "too few to compare")), "", "", "", "", ""]])
    group = lambda name, b, line, t: f'<div class="wmd-g"><h3 class="wf-h4">{name} {b}</h3><p class="wf-sys__l">{line}</p></div>{t}'
    cmp_ = wcard("Compared by what they delivered", group(API, badge("ok", "Randomized"), "Each run drew its model by chance, so the same work went to each.", pool_t) +
                 group("The role editor, skill frontend-fix", f'<span class="badge tone-idle">{ic("info")}Not randomized</span>', "The models served different weeks or machines, so part of a difference may be the work.", role_t) +
                 note("A pull request counts for the model that opened it, with every run on it, in the cost too. Merged is of those merged or closed; stood is of those merged long enough to tell. Paid is what was billed, nothing on a plan; list price is what every model has.") +
                 say("<b>In part.</b> One machine&#39;s runs are here since 2 Dec. What is missing is in no row.", "attention", "fix"), id_="p-wm2-compare",
                 end='<div class="seg" role="group" aria-label="Range"><a href="#" aria-current="page">30 days</a><a href="#">90 days</a></div>')

    advice = wcard("pi&#39;s advice", f"""<div class="wf-rec">{pi_avatar("sm")}<div><b>Draw claude-sonnet-5-5 more in {API}.</b> It merged 58 of 72 at $0.00 paid each; qwen3-coder merged 15 of 26 at $0.94. Randomized. Weight 6 for claude-sonnet-5-5 takes it from 43% to 60% of the draws.<div class="tk__acts">{btn("Open its weights", "", "edit")}</div>{fold("The weights, to copy", yaml_block('"weights": { "anthropic/claude-sonnet-5-5": 6, "openai/gpt-6.2-sol": 2, … }', "The weights"))}</div></div>
  <div class="wf-rec">{pi_avatar("sm")}<div><b>Use claude-sonnet-5-5 for the role editor.</b> With the skill frontend-fix it merged 33 of 42 at $0.38 paid each; the role&#39;s own claude-opus-5-5 merged 35 of 44 at $0.71. Not randomized.<div class="tk__acts">{btn("Adopt it", "", "edit")}</div></div></div>
  {fold("When pi advises", props([("Each side", "at least 20 pull requests merged or closed"), ("Cheaper", "paid for each merged one at least 15% lower, and merged no more than 5 points lower"), ("Or better", "paid no more, and merged at least 10 points higher")]))}
  <p class="wf-sys__l">Advice only: nothing changes unless you make the change yourself.</p>""", id_="p-wm2-advice")

    pl = lambda m, name, conn, line: f'<li>{mark(m)}<span><b>{name}</b> {code(conn) if conn else ""}<small>{line}</small></span></li>'
    plans = wcard("Plans and the key", '<ul class="wf-next">' + pl("fix", "Claude Max", "claude-team", "Needs signing in again. Read 15:20: 5 hours 38%, resets 17:10; 7 days 61%, resets Mon 00:00") +
                  pl(None, "ChatGPT Pro", "chatgpt-main", "No limit is met now; its provider reports no use") + pl(None, "Google AI Ultra", "ultra-main", "No limit is met now; its provider reports no use") +
                  pl(None, "OpenRouter key", "", "$31.60 of $50.00 left, resets 1 Jan. Read 15:30 without a call") + "</ul>" +
                  note("Each in its own unit: a plan&#39;s window, the key&#39;s dollars. They are never added up."),
                  id_="p-wm2-plans", end='<a class="link" href="#">Connections</a>')

    cool = wcard("Cooling down", f"""<ul class="wl2s"><li class="wl2">{sm("clock")}<span><b>openai/gpt-6-luna</b><small>Rate limited at 15:30; new draws leave it out until 15:40.</small></span><span>{btn("Clear cooldown", "")}</span></li></ul>
  <h3 class="wf-h4">What waits on a model</h3>
  {nexts([("clock", "gh-77c1 waits for openai/gpt-6-luna", "it cools down until 15:40"), ("spend", "gh-80e1 waits for openrouter/qwen3-coder", "its week&#39;s $80.00 is used up; frees Mon 00:00"), ("key", "gh-8c02 waits for Claude Max", "its 5 hours are used up; frees 17:10")])}
  <p class="wf-sys__l">A job that names more than one model says each it tried.</p>""", id_="p-wm2-cool", end='<a class="link" href="#">Jobs</a>')

    roles = wcard("Who does what", wt([("Role", 0), ("Model", 0), ("Used by", 0)], [
        [f"<b>editor</b>", code("claude-opus-5-5") + "<small class=\"wt-n\">then claude-sonnet-5-5</small>", "Fix frontend issues"],
        [f"<b>editor</b> {ptag('docs')}", code("claude-sonnet-5-5"), "Docs nightly"],
        [f"<b>review</b>", code("claude-opus-5-5"), "3 automations"]]) + note("An automation that draws from a pool, or names its own model, has no role."), id_="p-wm2-roles", end=btn("Change a role", "", "edit"))

    use = wcard("Models in use", wt([("Model", 0), ("From", 0), ("As a fallback", 0), ("Its own caps", 0), ("Now", 0)], [
        [code("claude-opus-5-5"), "anthropic", "priced", "none", badge("ok", "Ready")],
        [code("qwen3-coder"), "openrouter", "priced", "week $32.46 of $80.00", badge("ok", "Ready")],
        [code("gpt-6-luna"), "openai", "priced", "none", badge("attention", "Cooling down")],
        [code("qwen3:32b"), "ollama", "no price: skipped as a fallback", "none", badge("attention", "No price")],
        [code("gemini-4-neon"), "google", "priced", "day spend not read", badge("attention", "Refused by its automation")]]) +
        note("A model with no cap of its own still has the deployment&#39;s and its project&#39;s."), id_="p-wm2-use", sub="every model a role, a pool or an automation names")

    st = wcard("In every state", tile_row(
        state_tile("fix", "A pool&#39;s model cannot run", "Which one, why, and the automations that draw it.", btn("Open the automation", "")),
        state_tile("fix", "An automation and its role disagree", "Its runs are refused until one of the two changes.", btn("Open the automation", "")),
        state_tile("fix", "A capped run on a provider without prices", "Nothing can hold it to its dollars, so it does not start.", ""),
        state_tile("fix", "What runs delivered could not be read", "Runs, turns and time stand. No share is drawn, and pi advises nothing.", btn("Reload", "")),
        state_tile(None, "Runs are not followed here", "It says how to turn that on. Runs, turns and time stand.", ""),
        state_tile(None, "Nothing to compare yet", "No pool, and no role that two models filled.", ""),
        state_tile("fix", "The triggers file does not load", "The models are not known. An empty page would say there are none.", ""),
        state_tile("fix", "Cooldowns could not be read", "Which models cool down is not known, and no share now is drawn.", ""),
        state_tile(None, "As a viewer", "Every number and model. No button, and no advice to open.", "")), id_="p-wm2-states")
    inner = (head("Models", "Which model does what, and which delivers") + subtabs(SYSTEM_TABS["Spend"], "Models", "Spend views") + pools + cmp_ +
             f'<div class="wf-cols"><div class="wf-stack">{advice}{roles}</div><div class="wf-stack">{cool}{plans}</div></div>' + use + st)
    return wshell("Spend", ["System", "Spend", "Models"], inner)


def say_cell(m, text):
    return f'{mark(m)} {text}'


# ---------------------------------------------------------------- WorkModelsEdit
def modelsedit_page():
    pickrow = lambda label, items: f'<nav class="wf-views wf-views--wrap" aria-label="{label}">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if on else ""}>{t}</a>' for t, on in items) + "</nav>"
    role = wcard("Change a role", pickrow("Roles", [("editor", True), ("editor in docs", False), ("review", False), ("A new role", False)]) +
                 '<div class="sp-form">' + field("Model", text("anthropic/claude-sonnet-5-5")) + field("Falls back to, in order", text("openai/gpt-6.2-sol"), "Only these, when a provider limits it. Empty means none") +
                 field("Or the first each machine has", text(), "In place of fallbacks. Each machine takes the first it can run", "wide") + "</div>" +
                 props([("Used by", "Fix frontend issues"), ("Project override", "docs keeps claude-sonnet-5-5")]) + acts(btn("Preview the change", "primary"), btn("Take the role away", "ghost")) +
                 yaml_block('triggers.json, modelRoles\n<span class="ae-del">- "editor": "anthropic/claude-opus-5-5"</span>\n<span class="ae-add">+ "editor": "anthropic/claude-sonnet-5-5"</span>', "The change") +
                 say("<b>1 job in line would be refused:</b> gh-b812, as model-not-allowed.", "attention", "fix") +
                 say("<b>The ChatGPT sign-in on mini1 does not offer gpt-6.2-sol.</b> A run that comes to it there is refused, and says so.", "attention", "fix") +
                 acts(btn("Confirm", "primary", "done"), btn("Cancel", "ghost")) + note("Undo sets the role back to claude-opus-5-5. Only a person changes a role; no tool can."), id_="p-wme-role")
    w = lambda m, v: f'<input class="wf-box wf-box--sm ae-n" type="text" aria-label="Weight of {m}" value="{v}">'
    pools = wcard("Pools", pickrow("Pools", [(API, False), (TALK, True)]) + wt([("Model", False), ("Weight", False), ("Share", True), ("Can it run", False)], [
        [small("anthropic/claude-haiku-5-5", "Claude Max"), w("claude-haiku-5-5", 2), "33%", small("needs signing in again", "its connection, 15:31")],
        [small("openai/gpt-6-luna", "ChatGPT Pro"), w("gpt-6-luna", 1), "17%", small("cools down until 15:40", "rate limited at 15:30")],
        [small("google/gemini-3.5-flash-lite", "Google AI Ultra"), w("gemini-3.5-flash-lite", 1), "17%", small("answered one call", "paid check on mini2, 7 Dec")],
        [small("openrouter/deepseek-v3.2", "OpenRouter"), w("deepseek-v3.2", 2), "33%", small("$31.60 left this month", "free key read on mini1, 15:30")]]) +
        acts(btn("Preview the weights", "primary")) + note('A weight is 1 to 100; empty weighs 1. Which models are in the pool is on <a class="link" href="#">the automation&#39;s Edit tab</a>.') +
        fold("Check the pool with one paid call each", '<div class="sp-form">' + field("At most, dollars a call", text(), "Empty takes the least that lets every model answer") + acts(btn("Preview the check", "", "spend")) + "</div>" +
             note("At most 16 tokens from each. A check tells you; it never takes a model out.")), id_="p-wme-pools")
    quota = wcard("Plans", meterrow("Claude Max, 5 hours", "resets 17:10", 0.38, "38%", "100%") + meterrow("Claude Max, 7 days", "resets Mon 00:00", 0.61, "61%", "100%") +
                  props([("Now", "needs signing in again, so no run starts on it"), ("Read", "15:20, on mini1"), ("Extra use", "off")]) +
                  '<h3 class="wf-h4">ChatGPT Pro</h3>' + note("Reports no use: a limit shows when one is met.") + '<h3 class="wf-h4">Google AI Ultra</h3>' + note("Reports no use: a limit shows when one is met.") +
                  note("A full plan leaves its models out of new draws. A job that drew it waits, or draws again among the other plans, never onto OpenRouter."), id_="p-wme-quota", end='<a class="link" href="#">Connections</a>')
    watch = wcard("Model lifecycle checks", '<p class="wf-say">Doctor asks a provider which of your roles&#39; models retire, and says so here. Off until you pick one.</p><div class="sp-form">' + check("Ask Anthropic", True) + check("Ask OpenAI") +
                  field("Through this proxy", text("http://127.0.0.1:3128"), "The only way out it takes") + field("Warn this many days before", text(90, "number")) +
                  field("Replacements you checked", '<textarea class="textarea textarea--sm">openai/gpt-6-luna = openai/gpt-6.2-sol</textarea>', "One a line: the old model = the new one", "wide") +
                  field("The same model, cheaper elsewhere", '<textarea class="textarea textarea--sm"></textarea>', "One a line: the role&#39;s model = the same model at your own endpoint", "wide") + "</div>" + acts(btn("Preview the change", "primary")) +
                  note("It changes no role. Each machine reads its own copy of the file."), id_="p-wme-watch", sub="model-proposals.json")
    first = '<div class="sp-form">' + field("Machine", pick("mini1", "mini2")) + field("Role", pick("editor", "review")) + field("Try", text("openai/gpt-6.2-sol"), "An Anthropic or OpenAI model") + field("Skill", pick("frontend-fix", "review")) + field("Runs, 1 to 10", text(5, "number")) + field("At most, dollars for all of them", text("10.00")) + "</div>" + \
        acts(btn("Preview the canary", "primary")) + note("The machine replays runs of that role and skill that it kept, one after another, with no way to a forge. No other job starts anywhere until it is done.")
    canary = wcard("Proposals and canaries", nexts([("flag", "claude-opus-5-5 retires on 1 Mar", "role review; doctor on mini1, 5m ago. Replacement you checked: claude-sonnet-5-5")]) +
                   '<h3 class="wf-h4">gpt-6.2-sol for editor, skill frontend-fix</h3>' + wt([("", False), ("The runs it replayed", True), ("The canary", True)], [["Completed", "4 of 5", "4 of 5"], ["Paid a run", "$1.10", "$0.92"], ["Turns", "9.4", "11.2"], ["Tokens", "118,400", "131,900"]]) +
                   note("Completed is not a grade of the work. A canary reaches no forge, so nothing of it is merged.") + acts(btn("Adopt it", "", "edit"), btn("Run 5 more", "ghost", "play")) + fold("Try a model first", first, True, sub="no canary needed before it"), id_="p-wme-canary")
    st = wcard("In every state", tile_row(
        state_tile(None, "Opened from pi&#39;s advice", "The change is filled in, with the numbers it came from. Nothing is written until you confirm.", ""),
        state_tile("fix", "The comparison moved", "A run ended since. It asks you to look at Models again.", btn("Open Models", "")),
        state_tile("fix", "This role changed meanwhile", "Another person was first. Nothing is written.", btn("Reload", "")),
        state_tile("fix", "No machine can run a canary", "It says so, and folds the command.", ""), state_tile(None, "No pool", "It links New automation, where a pool is made.", ""),
        state_tile("fix", "The checks file does not load", "The form is not drawn over a file it cannot keep.", ""), state_tile(None, "As a viewer", "Every value and check. No form.", "")), id_="p-wme-states")
    inner = (head("Change models", "A role, a pool&#39;s weights, and what tells you a model should change") + subtabs(SYSTEM_TABS["Spend"], "Models", "Spend views") +
             f'<div class="wf-cols"><div class="wf-stack">{role}{pools}{canary}</div><div class="wf-stack">{quota}{watch}</div></div>' + st)
    return wshell("Spend", ["System", "Spend", "Models", "Change"], inner)


README_MODELS = {
    "WorkModels": rd("Spend > Models: each automation's pool, what each model delivered on the same work, pi's advice, what cools down, and every model in use.",
                     "- **Pools**: under the automation that draws from each, since a pool has no name: its models with the plan or key each runs on, its share, its share now that one cannot run, what it can do now, and its draws.\n"
                     "- **Compared by what they delivered** (#1313): one table for each group of the same work, over 30 or 90 days, each number with the count behind it. A pool is randomized; a role and skill is not, and says so. A model with fewer than 10 pull requests merged or closed is grey: too few to compare.\n"
                     "- **A pull request counts for the model that opened it**, with every run that came after, in its cost too. So a weak start pays for its own repairs, whoever makes them.\n"
                     "- **pi's advice**: the two models, their numbers and the bar both passed. Adopt it and Open its weights open the editor with the change filled in. It writes nothing itself.\n"
                     "- **Cooling down** (#1337): why, until when, Clear cooldown, and each job that waits on a model with when it frees.\n"
                     "- **Who does what** and **Models in use**: each role with who uses it, and each model with its price, its caps and its state.",
                     ["p-wm2-pools", "p-wm2-compare", "p-wm2-advice", "p-wm2-roles", "p-wm2-cool", "p-wm2-plans", "p-wm2-use", "p-wm2-states"],
                     "Pools with their weights and checks (docs/model-failover.md), the outcome records (#1308) joined with every machine's run records, plan windows and the OpenRouter key's free read (docs/subscription-auth.md), roles, cooldowns (#1337).",
                     "Two models are only compared on work that went to both. A share without its count, or a winner from six runs, costs money for months, so neither is drawn.\n\n"
                     "**Changed for #1361.** The card named its pools strong and light; pools have no names. It had one flat table over all work; it is one for each group now. It gained Models in use, the waits, the bar, the ranges and its states.", BUILT_M),
    "WorkModelsEdit": rd("Spend > Models > Change: a role with its diff and what it would refuse, a pool's weights, each plan's windows, the model lifecycle checks, and canaries.",
                         "- **Change a role**: one role at a time, picked above the form; its model, its fallbacks or what each machine takes first. The preview has the diff, the jobs in line it would refuse, and what a ChatGPT sign-in does not offer.\n"
                         "- **Pools**: one pool at a time, by its automation: each model's weight, its share, and whether it can run and how that was checked. The paid check is a fold.\n"
                         "- **Plans**: each window, when it was read and what holds a run on it.\n"
                         "- **Model lifecycle checks**: `model-proposals.json` as a form: whom doctor asks, through which proxy, how early it warns, and what you say replaces what.\n"
                         "- **Proposals and canaries**: what doctor proposes, each kept canary beside the runs it replayed, Adopt it, Run more, and a first canary for any role, model and skill.",
                         ["p-wme-role", "p-wme-pools", "p-wme-canary", "p-wme-quota", "p-wme-watch", "p-wme-states"],
                         "Roles and pools in the triggers file, doctor's key reads, paid checks, plan reads, `model-proposals.json`, kept canaries, and each machine's worker, which runs a canary (#1393).",
                         "An advice opens here with its change filled in, so the number and the edit are one step apart and a person still makes it.\n\n"
                         "**Changed for #1361.** The card said that a canary waits for one that survives a worker's restart. Since #1393 a restart ends one cleanly, and its machine's worker runs it from this button. A first canary needed an earlier one; it has a form now.", BUILT_M),
}

CARDS_MODELS = [
    ("WorkModels", 2600, 1440, "Each automation's pool, models compared by delivered work, pi's advice, cooldowns, models in use", "Models", models_page),
    ("WorkModelsEdit", 2200, 1440, "A model role, a pool's weights, plans, lifecycle checks, canaries", "Change models", modelsedit_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS_MODELS:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17)
        readme(name, README_MODELS[name])
    print("work first, models and their editors, written")
