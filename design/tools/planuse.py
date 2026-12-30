"""How full each plan is, as one part (#1746), 29 Dec.

The owner, with a line of Models: will the plans show accurately, and also for OpenAI and Google? So a bar is a number that the provider
gave, with the time it was read. Anthropic and Google give one. OpenAI gives an app none, so its line says that in words, with what
pi-dispatch does know: its own runs, when the plan was last full, and the page of ChatGPT that has the number. Subscriptions, Connections,
Models and Spend draw their plans with these functions, so they can't disagree."""
from poolrows import *

READ = {"claude": "15:41", "google": "15:40", "openrouter": "15:30"}
FABLE = "Week, Fable only"   # the limit of one family, by the name Anthropic gives it: at most half of the week
GOOGLE_MONTH = 44   # one number, on every page that shows it
CHAT_PAGE = "Look at it in ChatGPT"


def limit_(name, resets, pct, value=None, of="", old=False, hold=None):
    """One limit of a plan, as its provider said it. `old` is a number of more than 5 minutes ago: grey, and never a warning."""
    tone = "old" if old else ("ok" if pct < 80 else ("attention" if pct < 100 else "failed"))
    v = value or f"{pct}%"
    tick = f'<line class="pbar__hold" x1="{hold}%" x2="{hold}%" y1="-3" y2="13"/>' if hold else ""
    return (f'<div class="plu-l"><span class="plu-n">{name}</span><svg class="pbar tone-{tone}" height="10" role="meter" aria-valuenow="{pct}" aria-valuemax="100" aria-label="{name}: {v}{of} used">'
            f'<rect class="pbar__bed" width="100%" height="10" rx="5"/><rect class="pbar__fill" width="{max(min(pct, 100), 2)}%" height="10" rx="5"/>{tick}</svg><b class="plu-v">{v}{f"<small>{of}</small>" if of else ""}</b><small class="plu-r">{resets}</small></div>')


CLAUDE = lambda old=False: limit_("5 hours", "resets 17:10", 38, old=old) + limit_("Week", "resets Mon", 61, old=old) + limit_(FABLE, "resets Mon", 84, old=old)
GOOGLE = lambda: limit_("Month", "resets 1 Jan", GOOGLE_MONTH)
OR_KEY = lambda: limit_("Budget", "resets 1 Jan", 37, "$18.40", " of $50")
NO_NUMBER = '<p class="plu-q">OpenAI gives apps no number. pi-dispatch did <b>53 runs</b> on it in 7 days.</p>'


def plan_(who, name, read, body, act=""):
    """One plan: its name, when it was read, and its limits. `who` is what the build checks: a ChatGPT plan has no percent and no green word."""
    return f'<li data-plan="{who}"><div class="plu-h"><b>{name}</b><small>{read}</small></div>{body}{act}</li>'


def plans_(signed_in=False, wide=False, credit=False):
    """The plans of the sample. Models and Spend are drawn while Claude Max is signed out, so its number is the last one, and grey.
    `wide` sets them in two columns, for a panel as wide as the page. `credit` is Spend's: the dollars that came with the plan, and no key."""
    look = f'<a class="link plu-a" href="#">{CHAT_PAGE}</a>'
    more = limit_("Included credit", "renews 3 Jan", 38, "$38.10", " of $100") if credit else ""
    claude = plan_("claude", "Claude Max", f'read {READ["claude"]}' if signed_in else "read 15:20, then signed out", CLAUDE(not signed_in) + more)
    google = plan_("google", "Google AI Ultra", f'read {READ["google"]}', GOOGLE())
    chat = plan_("chatgpt", "ChatGPT Pro", "last full 3 Dec", NO_NUMBER, look)
    key = "" if credit else plan_("openrouter", "OpenRouter key", f'read {READ["openrouter"]}', OR_KEY())
    ul = lambda *li: f'<ul class="plu">{"".join(li)}</ul>'
    return f'<div class="plu-2">{ul(claude, key)}{ul(google, chat)}</div>' if wide else ul(claude, google, chat, key)


PAYS = ["Its plan", "Its credit", "Next login", "Wait"]


def pays_(*rows, extra=None):
    """What pays for the next job (#1751), in the order that never changes: the plan, the credit that came with it, the next login, wait.
    `extra` is paid extra usage. It is money on the bill, so it is the last step before wait, and only where a person turned it on."""
    steps = list(zip(PAYS, rows))
    if extra: steps.insert(-1, ("Extra usage", extra))
    word = {"full": "full", "now": "now", "": "not used"}
    return f'<ol class="pays{" pays-5" if extra else ""}" aria-label="What pays for the next job">' + "".join(
        f'<li{f" class=pays--{k}" if k else ""}{" aria-current=step" if k == "now" else ""}><b>{n}</b><span class="sr">{word[k]}:</span><small>{t}</small></li>' for n, (k, t) in steps) + "</ol>"


PLU_CSS = """
.pays { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; margin: 2px 0 16px; padding: 0; list-style: none; } .pays li { position: relative; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 14px; line-height: 19px; } .pays li:not(:last-child)::after { content: ""; position: absolute; right: -16px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
.pays b { display: block; font-weight: 600; } .pays small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 17px; } .pays time, .pays time > span { white-space: normal; } .pays--full b { color: var(--ink-muted); text-decoration: line-through; text-decoration-thickness: 1.5px; } .pays--now { box-shadow: inset 0 0 0 2px var(--running); }
.plu { display: grid; align-content: start; margin: 0; padding: 0; list-style: none; } .plu > li { padding: 14px 0; border-top: 1px solid var(--line); } .plu > li:first-child { padding-top: 2px; border-top: 0; } .plu > li:last-child { padding-bottom: 0; }
.plu-h { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; font-size: 15px; line-height: 21px; } .plu-h small, .plu-r { color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 450; }
.plu-l { display: grid; grid-template-columns: minmax(84px, 118px) minmax(40px, 1fr) minmax(96px, max-content) minmax(92px, max-content); align-items: center; gap: 0 14px; padding: 6px 0; font-size: 14px; line-height: 19px; } .plu-l .pbar { width: 100%; } .plu-n { min-width: 0; overflow-wrap: anywhere; } .plu-v { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; } .plu-v small { color: var(--ink-muted); font-weight: 450; font-size: 13px; } .plu-r { text-align: right; }
.plu-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 26px 48px; }
.plu-q { margin: 4px 0 0; font-size: 14.5px; line-height: 21px; } .plu-a { display: inline-block; margin-top: 5px; font-size: 14px; } .pbar.tone-old .pbar__fill { fill: var(--ink-faint); } .lgc-s--say { color: var(--ink-muted); font-weight: 500; } .lgc .plu-l { padding: 7px 0; } .lgc-p .plu-t { white-space: nowrap; }
.wf-card:has(> .pays) { container: pays / inline-size; }
@container pays (max-width: 480px) { .pays { grid-template-columns: minmax(0, 1fr); gap: 11px; } .pays li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 12px; } .pays small { text-align: right; } .pays li:not(:last-child)::after { right: 50%; top: auto; bottom: -7px; width: 5px; height: 5px; transform: rotate(135deg); } }
@media (max-width: 760px) { .plu-2 { grid-template-columns: minmax(0, 1fr); gap: 0; } .plu-2 > .plu + .plu { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 12px; } .plu-l { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .plu-l .pbar { grid-column: 1 / -1; grid-row: 2; } .plu-r { grid-column: 1 / -1; text-align: left; } }
"""
