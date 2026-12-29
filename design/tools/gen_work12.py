"""Work first (#1352): one automation's pages drawn whole, 15 Dec, so each can be built from its card (#1359).

Cards:
- WorkAutomation: taken over by WorkAutomationCalm (#1710), drawn for what is taken from it. An automation's Overview, its Tasks and its Merging tab. The first screen says what it does, whether it is
  on and what needs you; what applies to its jobs (#1325) is one line until a limit holds one.
- WorkAutomationHistory: taken over by WorkAutomationHistoryCalm (#1710), drawn for what is taken from it. Its History tab: its runs, what its jobs get on each machine as one line that says which machine
  differs, Delete, and the same tab for a schedule with Fire now.
- WorkAutomationEdit: taken over by WorkAutomationEditCalm and WorkAutomationNewCalm (#1710), drawn for what is taken from it. New automation and the Edit tab: the sentence, every part as a line with Change, the change in words
  before its lines of the file, and No limit (#1456).

A card draws its page first. Under it come the page's other tabs, each with its address (`part`), and the card's own
explanation: a part opened, a state, another automation (`explain`). Those are for whoever builds the page and are never on
it. A definition sits behind the ? of its card head (#1325), so no paragraph of a panel is longer than 160 characters outside
a fold.

Every entry of the triggers file a card shows is written from the dicts here (ENTRY_*), so what is drawn is what the loader
was given. Three things in them are planned: `off`, which the loader of today passes over, `run.review` (#1310), which it passes over
too, and the word "none" for a limit (#1456), which it refuses."""
import json

from gen_work10 import *
from gen_work11 import MEETS, MONTH_USD, RULES
from fixture import RESIDENTS

ROW = "/automation/triggers/2"   # Fix frontend issues is row 2 of the sample's triggers file (fixture.py TRIGGERS)
DOC_AUTO = "docs/triggers.md"


def part(title, at, body, tabs=None, cur=None, sub="", label="Automation views", own=False):
    """Another tab of the page under the first, with its address. Not a panel: the panels are inside. `own`: see `explain`."""
    strip = views(tabs, cur, label) if tabs else ""
    note_ = '<span class="cd-part__own">For whoever builds it, not on the page</span>' if own else ""
    return (f'<section class="wf-stack cd-part" aria-label="{title}"><div class="cd-part__h"><h2>{title}</h2>{code(at) if at else ""}'
            f'{f"<span>{sub}</span>" if sub else ""}{note_}</div>{strip}{body}</section>')


def explain(title, body, sub=""):
    """The card's own explanation: a part opened, a state, another automation, the page as another role reads it."""
    return part(title, "", body, sub=sub, own=True)


def cols2(a, b):
    return f'<div class="wf-cols"><div class="wf-stack">{a}</div><div class="wf-stack">{b}</div></div>'


def two(a, b):
    return f'<div class="cards-2">{a}{b}</div>'


def switch(label, on=True):
    """A switch a keyboard reaches."""
    return f'<button type="button" class="wf-sw{" wf-sw--on" if on else ""}" role="switch" aria-checked="{"true" if on else "false"}" aria-label="{label}"></button>'


def swrow(title, small, on=True, badge_=""):
    """A setting a line with its switch, as Settings draws one."""
    t = f'<span class="setr__t"><b>{title}</b>{badge_}</span>' if badge_ else f"<b>{title}</b>"
    return f'<li class="setr"><span>{t}<small>{small}</small></span>{switch(title, on)}</li>'


def inp(v, label, kind="text", ph="", cls=""):
    return f'<input class="wf-box wf-box--sm{f" {cls}" if cls else ""}" type="{kind}" aria-label="{label}" value="{v}"{f" placeholder={chr(34)}{ph}{chr(34)}" if ph else ""}>'


def short(v, label):
    """A number or a short time, with its unit beside it."""
    return inp(v, label, cls="ae-n")


def wide(label, v, ph=""):
    """A value too long for half a form: a list of hosts, a sentence. Past one line it is a box that wraps, so it is read whole."""
    box = f'<textarea class="wf-box wf-box--sm ae-w" rows="{3 if len(v) >= 100 else 2 if len(v) > 72 else 1}" aria-label="{label}">{v}</textarea>' if len(v) > 44 else inp(v, label, ph=ph, cls="ae-w")
    return f'<div class="field"><span class="field__l">{label}</span>{box}</div>'


def pick(label, opts, on=0):
    """A short choice in a form that is sent as a whole: one pill a value."""
    return f'<div class="seg" role="group" aria-label="{label}">' + "".join(f'<button type="button" aria-pressed="{"true" if i == on else "false"}">{o}</button>' for i, o in enumerate(opts)) + "</div>"


def links(label, names, cur, cls=""):
    """What a page shows of itself: each choice is a link with an address of its own, so it works with no script."""
    return f'<nav class="seg{f" {cls}" if cls else ""}" aria-label="{label}">' + "".join(f'<a href="#"{" aria-current=" + chr(34) + "page" + chr(34) if n == cur else ""}>{n}</a>' for n in names) + "</nav>"


def ticks(label, opts):
    """Several of a list: a chip a value, on or off. (word, on)"""
    return f'<div class="ae-tools" role="group" aria-label="{label}">' + "".join(
        f'<label class="ae-tool"><input type="checkbox"{" checked" if on else ""}>{w}</label>' for w, on in opts) + "</div>"


def why(t):
    return f'<small class="ae-why">{t}</small>'


def person_only(word="a person only"):
    return f'<span class="ae-who">{sm("shield")}{word}</span>'


def waits(title, issues, sentence, id_):
    """A panel whose data an open issue builds: a tile naming it, with no button, as Home draws one (`waiting_panel`)."""
    return waiting_panel(title, issues, sentence, id_=id_)


def copybox(text, label):
    return f'{yaml_block(text, label)}{acts(btn("Copy", "", "box"))}'


# ---------------------------------------------------------------- one part of a form, folded to a line with Change
def line_part(id_, icon, title, summary, body, open_=False, changed=False):
    """A part of New automation or of an Edit tab. Closed it is a line: its name, what it holds and Change. A details, so it
    opens with no script, and only what a person is changing is open."""
    i = f' id="{id_}" data-panel' if id_ else ""
    return (f'<details class="ae-part"{i}{" open" if open_ else ""}><summary>{sm(icon)}<b>{title}</b><span>{summary}</span>'
            f'{badge("attention", "Changed") if changed else ""}<span class="link">{"Close" if open_ else "Change"}</span></summary><div class="ae-part__b">{body}</div></details>')


def parts_card(title, parts, id_, sub="", foot="", help_=""):
    return wcard(title, f'<div class="ae-parts">{"".join(parts)}</div>{foot}', id_=id_, sub=sub, help_=help_)


# ---------------------------------------------------------------- the file's own lines, from the dicts they are checked with
def json_text(v, width=66, ind=0, lead=0):
    """JSON as a person lays it out: an object or a list on one line where it fits, else a line each."""
    flat = json.dumps(v, ensure_ascii=False)
    if not isinstance(v, (dict, list)) or len(flat) + ind + lead <= width:
        return re.sub(r"^([{\[])(.+)([}\]])$", r"\1 \2 \3", flat) if isinstance(v, (dict, list)) and v else flat
    pad = " " * (ind + 2)
    if isinstance(v, dict):
        inner = ",\n".join(f"{pad}{json.dumps(k)}: {json_text(x, width, ind + 2, len(k) + 4)}" for k, x in v.items())
        return "{\n" + inner + "\n" + " " * ind + "}"
    return "[\n" + ",\n".join(pad + json_text(x, width, ind + 2) for x in v) + "\n" + " " * ind + "]"


def json_html(v, sign=""):
    text = html_text(json_text(v))
    return "\n".join(f"{sign} {l}" for l in text.split("\n")) if sign else text


def html_text(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("'", "&#39;")


PROVIDER = {"claude": "anthropic", "chatgpt": "openai", "ultra": "google-ai-ultra", "or": "openrouter/qwen"}
STRONG_REFS = [(f"{PROVIDER[p]}/{m}", w) for m, p, w in POOLS["strong"]]
STRONG = {"strategy": "random", "candidates": [r for r, _ in STRONG_REFS], "weights": {r: w for r, w in STRONG_REFS}}
REVIEW = {"flow": "review", "maxCostUsd": "0.30"}
FOLLOW = {"mode": "on", "on": ["checks", "conflict"], "maxTries": 3, "maxCostUsd": "2.00", "maxItemUsd": "6.00"}
GRANT = {"mode": "shadow", "from": ["label"], "paths": ["docs/**", "src/export/**"], "maxFiles": 10, "maxLines": 300, "review": REVIEW}
ENTRY_FRONTEND = {
    "name": "Fix frontend issues", "on": {"type": "label", "any": ["pi:frontend"]},
    "run": {"kind": "github", "flow": "frontend-fix", "modelSelection": STRONG, "maxCostUsd": "5.00", "maxSubscriptionUsd": "20.00", "maxTurns": 60,
            "instructions": "This repo uses pnpm. Run pnpm test:ui before you push.\nNever edit generated files under src/gen.",
            "mcp": ["sentry"], "progress": True, "steer": True, "resume": True, "awaitInput": True,
            "gates": ["budget-raise"], "gateTimeout": 7, "gateBudgetRaiseUsd": "8.00", "review": REVIEW, "followUp": FOLLOW, "mergeGrant": GRANT}}
# What Edit changes on it: linear on, bash off, no limit on turns. A key that has a value is taken out and written again.
EDIT_OUT = {"maxTurns": 60, "mcp": ["sentry"]}
EDIT_IN = {"maxTurns": "none", "mcp": ["sentry", "linear"], "excludeTools": ["bash"]}
# A project's secret bundle and a kept session exclude each other (`secret-bundle-resume`), so this one keeps no session and
# has no follow-ups.
ENTRY_NEW = {
    "name": "Fix refund issues", "on": {"type": "label", "any": ["pi:fix-refund"]},
    "run": {"kind": "github", "flow": "fix", "modelSelection": STRONG, "maxCostUsd": "3.00", "maxSubscriptionUsd": "30.00", "maxTurns": 60,
            "backend": "podman", "secretBundle": True, "awaitInput": True, "progress": True, "steer": True, "review": REVIEW}}
ENTRY_PASTE = {"on": {"type": "label", "any": ["pi:fix-refund"]}, "run": {"kind": "github", "flow": "fix"}}
ENTRY_AZURE = {"on": {"type": "label", "any": ["pi:fix-refund"]}, "run": {"kind": "azure", "flow": "fix", "repository": "billing"}}
NEW_ROW = len(RULES) + 1
EVERYWHERE = "in every repository pi-dispatch is connected to"


def auto_head(cur, on=True):
    # Where it has run, said: its label starts it in every repository pi-dispatch is connected to.
    return (head("Fix frontend issues", f'When an issue gets the label <code class="wf-mono">pi:frontend</code>, pi fixes it and opens a pull request. Has run in {ptag("web")}',
                 end=onoff("Fix frontend issues", on) + (btn("Edit", "", "edit") if cur != "Edit" else "")) + views(AUTO_TABS, cur, "Automation views"))


# ---------------------------------------------------------------- what applies to its jobs (#1325)
# In the order the worker checks them at pickup (worker/src/index.mjs, then processor.mjs): when it may run, the slots, the
# model, the room on a machine, then who must agree, where it runs, and money last: the day's tokens, the job counts
# (narrowest first), the dollars. A merge grant acts after a run, so it is no row here. WorkEventCheck draws the same
# groups and the same rows for one event (MEETS), which the assert holds. Each row: name, what stands now, where it is changed.
APPLIES = [
    ("When it may run", [
        ("Queue", "running: nothing has paused it", "System > Runs"),
        ("Quiet hours", "acme/web: 20:00 to 04:00 UTC on weekdays; everything: 00:00 to 06:00 UTC on Saturday and Sunday. Open now", "Settings > General"),
        ("Waits for", "nothing: no date and no check", "Edit")]),
    ("Slots", [
        ("One at a time with", "no lock", "Edit"),
        ("acme/web", "1 of 2 at a time", "web > Settings"),
        ("Project web", "1 of 3 at a time", "web > Settings")]),
    ("Models", [
        ("Allowed", "this deployment's list, 9 models; the 4 of strong are on it", "Settings > General"),
        ("Its pool", "it draws one when a run starts. Claude Max is left out until it signs in again", "Settings > Connections")]),
    ("Room on a machine", [
        ("Machines", "mini1 or mini2, the first with room for 4 GiB and 2 CPUs. Both have it", "Fleet")]),
    ("Who must agree", [
        ("Gates", "none before a run; a raise of one run's limit asks you, up to $8.00", "Edit"),
        ("Questions", "it may stop to ask; web's council looks first, in shadow", "web > Settings")]),
    ("Where", [
        ("Venue", "local, which mini1 and mini2 run", "Edit"),
        ("Job image", "pi-job 5.6.1 on mini1, 5.6.0 on mini2. Both can run it", "Fleet > Upgrade"),
        ("May reach", "everyone's list, 14 hosts, through the proxy", "Fleet > Network"),
        ("Branch protection", "main needs a review and takes no force push", "acme/web on GitHub")]),
    ("Money", [
        ("Tokens, everyone", "9.2M of 40M today", "Settings > General"),
        ("Jobs, acme/web", "6 of 40 today; no week or month cap", "web > Settings"),
        ("Jobs, project web", "6 of 60 today, 8 of 250 this week", "web > Settings"),
        ("Jobs, everyone", "19 of 200 today; no week or month cap", "Settings > General"),
        ("Dollars, everyone", f"$15.04 of $25.00 today, ${WEEK_USD:.2f} of $120.00 this week, ${MONTH_USD:.2f} of $400.00 this month", "Spend"),
        ("Dollars, project web", f"${PAID['web'][1]:.2f} of $35.00 this week", "web > Settings"),
        ("Dollars, one model", "qwen3-coder: $6.10 of $10.00 today", "Settings > General"),
        ("One run", "$5.00 on OpenRouter, $20.00 at list price on a plan, 60 turns", "Edit")]),
]
APPLIES_N = sum(len(i) for _, i in APPLIES)
assert [(g, [n.replace("web", "billing") for n, *_ in i]) for g, i in APPLIES] == [(g, [n for n, *_ in i]) for g, _, i in MEETS], "What applies and What it would meet now draw the same rows in the same order"
APPLIES_HELP = ("What applies", "Every bound a job of this automation meets, in the order pi-dispatch checks them. The first that would hold or refuse a job now is marked, and the rows under it are checked again then. "
                "It is a read: nothing is reserved. A merge grant acts after a run, so it is under Merging.", "docs/job-limits.md")


def applies_table(rows=APPLIES, held=None):
    """held: (row's name, its badge, what it does, its tone) marks the first row that holds a job now; the rows after it read fainter."""
    out, after = [], False
    for group, items in rows:
        out.append(f'<tr class="wt__g"><th scope="colgroup" colspan="3">{group}</th></tr>')
        for name, now, at in items:
            cls, cell = (" wt__after" if after else ""), f'<span class="wt__v">{now}</span>'
            if held and name == held[0]:
                cls, after = f" wt__hold tone-{held[3]}", True
                cell = f'<span class="wt__v"><span class="setr__t">{held[1]}<span>{now}</span></span><span class="wt__s">{held[2]}</span></span>'
            out.append(f'<tr{f" class={chr(34)}{cls.strip()}{chr(34)}" if cls else ""}><th scope="row">{name}</th><td>{cell}</td><td><a class="link" href="#">{at}</a></td></tr>')
    return f'<div class="wt-wrap"><table class="wt wt--rows wt--groups"><tbody>{"".join(out)}</tbody></table></div>'


def applies_held(title, m, line, group, row, badge_, does, tone, id_):
    """The panel while one row holds or refuses a job: the line says which, its group is open, the rest is one fold."""
    items = dict(APPLIES)[group]
    items = [row if r[0] == row[0] else r for r in items]
    i = [r[0] for r in items].index(row[0])
    rest = APPLIES_N - len(items)
    return wcard("What applies to its jobs", f'<details class="wf-fold" open><summary>{sm("chev-r")}<b>{mark(m) + ' ' if m else ''}{line}</b></summary><div class="wf-fold__b">'
                 f'{applies_table([(group, items)], (row[0], badge_, does, tone))}</div></details>' + fold(f"The other {rest}", note("Checked again when this one lets a job through."), sub="not reached"), id_=id_, sub=title)


# What the panel can still say while Valkey does not answer: what a file holds stays; the queue and every count are not known.
UNREAD = "not known: Valkey did not answer"
UNREAD_ROWS = {"Queue", "acme/web", "Project web", "Machines", "Tokens, everyone", "Jobs, acme/web", "Jobs, project web", "Jobs, everyone", "Dollars, everyone", "Dollars, project web", "Dollars, one model"}


def applies_unread():
    """The panel while Valkey does not answer: the queue is the first row not read, so it is marked, and both slot counts read the same."""
    rows = [(g, [(n, UNREAD if n in UNREAD_ROWS else now, at) for n, now, at in i]) for g, i in APPLIES]
    open_, rest = rows[:2], rows[2:]
    table = applies_table(open_, ("Queue", badge("attention", "Not known"), "Never read as running, and no count as 0. A job asks again when it starts.", "attention"))
    return wcard("What applies to its jobs", f'<details class="wf-fold" open><summary>{sm("chev-r")}<b>{mark("fix")} {len(UNREAD_ROWS)} limits could not be read</b></summary><div class="wf-fold__b">{table}</div></details>' +
                 fold(f"The other {sum(len(i) for _, i in rest)}", applies_table(rest), sub="models, room, agreement, where and money"), id_="p-wa1-applies-unread", sub="while Valkey did not answer")


# ---------------------------------------------------------------- its chain (#1310)
def chain_strip(stages):
    """A stage: glyph, name, what it is, its last 30 days, set or not. One that is not set is muted and names its field."""
    return '<ol class="chs">' + "".join(f'<li class="ch{"" if on else " ch--off"}">{sm(i)}<b>{n}</b><small>{d}</small><span>{c}</span></li>' for i, n, d, c, on in stages) + "</ol>"


CHAIN = [
    ("flag", "Plan", "Not set: a goal on New task plans its tasks", '<a class="link" href="#">Plan a goal</a>', False),
    ("bolt", "Build", "the skill frontend-fix, on a model from its pool", '41 started · <a class="link" href="#">2 went to you</a> · $7.10 paid', True),
    ("done", "Checks", "the repository's own CI", "36 passed first time", True),
    ("eye", "Review", "after the checks: the skill review, on a model from its pool, $0.30 at most", '35 reviewed · <a class="link" href="#">1 sent to you</a> · $2.40 paid', True),
    ("rerun", "Repair", "follow-ups, back to checks: at most 3 a pull request", "3 sent · 2 turned green · $0.80 paid", True),
    ("pr", "Land", "a person merges; the merge grant is in shadow", "33 merged", True)]
CHAIN_UNSET = [
    ("flag", "Plan", "Not set: a goal on New task plans its tasks, and each starts here", '<a class="link" href="#">Plan a goal</a>', False),
    ("bolt", "Build", "one job: its skill, always", "nothing started yet", True),
    ("done", "Checks", "the repository's own CI, where it has one", "nothing to set here", True),
    ("eye", "Review", "Not set: no second agent reads the change", code("run.review"), False),
    ("rerun", "Repair", "Not set: follow-ups go on in its session, and it keeps none", code("run.resume") + " " + code("run.followUp"), False),
    ("pr", "Land", "Not set: you merge, on the forge", code("run.mergeGrant"), False)]


def inside_build():
    sk = "".join(f'<li><span class="wf-n">{i + 1}</span><span class="ins__t"><span>{n}</span><code class="wf-mono">{k}</code>'
                 + (f'<small>calls <code class="wf-mono">{u}</code></small>' if u else "") + '</span></li>' for i, (k, n, u) in enumerate(STEPS_WEB_DECL))
    return f'<ol class="ins__s">{sk}</ol><p><a class="link" href="#">Skills in web</a></p>'


# ---------------------------------------------------------------- its settings and its trust model, at the foot of the Edit tab
# What the form Edit holds, and what only a person sets (file-form-fields.mjs TRIGGER_RUN_PERSON_KEYS, trigger-edit-core.mjs
# CARD_FIELDS). The old card said By hand, in the triggers file; since #1293 a person sets each on the page.
FIELDS_EDIT = [
    ("run.flow", "frontend-fix", "none: it is named"), ("run.backend", "not set", "local"), ("run.modelSelection", "random from 4, with weights", "one model, anthropic/claude-sonnet-5-5"),
    ("run.provider, run.model", "not set: the pool draws", "anthropic, claude-sonnet-5-5"), ("run.fallbackModels", "none", "none"), ("run.models", "not set", "the allowed list, 9 models"),
    ("run.maxCostUsd", "$5.00", "$10.00"), ("run.maxSubscriptionUsd", "$20.00", "none"), ("run.maxTurns", "60", "30"),
    ("run.mcp", "sentry", "none"), ("run.packages", "not set", "load what is staged"), ("run.excludeTools", "none", "none"), ("run.excludeExtensions", "none", "none"), ("run.excludeExtensionTools", "none", "none"),
    ("run.progress", "yes", "no"), ("run.statusComment", "no", "no"), ("run.steer", "yes", "no"), ("run.recover", "no", "no")]
FIELDS_PERSON = [
    ("name", "Fix frontend issues", "its skill and its row"), ("off", "not set: on", "on"), ("run.instructions", "2 lines, quoted above", "none"),
    ("run.image", "not set", "pi-job, each machine's own"), ("run.skillsDir", "none", "none"), ("run.secrets", "none", "none"), ("run.secretFiles", "none", "none"),
    ("run.secretsProfile", "not set", "the first resolver"), ("run.secretBundle", "not set, and web has none", "its project's, if it has one"), ("run.resume", "yes", "no"), ("run.awaitInput", "yes", "no"),
    ("run.waitFor", "nothing", "nothing"), ("run.replicas", "not set", "1"), ("run.locks", "none", "none"), ("run.quotaReserve", "no: it waits at a plan's reserve", "no"), ("run.thinkingLevel", "not set", "medium"),
    ("run.auxiliaryModels", "none", "none"), ("run.gates, run.gateTimeout, run.gateBudgetRaiseUsd", "budget-raise, 7 days, $8.00", "none"), ("run.review", "review, $0.30", "none"), ("run.followUp", "on, 3 tries", "on, 3 tries"),
    ("run.mergeGrant", "shadow, under Merging", "none"), ("run.mayMerge", "not set", "no"), ("run.council", "not set", "the project's"), ("run.privateEndpoints", "none", "none"),
    ("run.idleTimeoutMinutes", "not set", "15"), ("run.stallTimeoutMinutes", "not set", "off"), ("run.maxMinutes", "not set", "none")]
# What no dispatch tool may set (write-plans.mjs TOOL_PROOF_FIELDS): each widens or narrows what a job can do or spend.
TOOL_PROOF = ["maxCostUsd", "maxSubscriptionUsd", "models", "fallbackModels", "modelSelection", "mcp", "excludeTools", "packages", "excludeExtensions", "excludeExtensionTools"]
ELSEWHERE = ["task", "folder", "repository", "command", "worker", "github", "portfolio", "roadmap", "roadmapDrive", "retainSandbox"]


def fields_table(rows):
    return wt([("Field", False), ("This automation", False), ("The deployment's default", False)], [[" ".join(code(x) for x in a.split(", ")), b, c] for a, b, c in rows])


def settings_card():
    quote = ('<blockquote class="ny__q"><p>This repo uses pnpm. Run pnpm test:ui before you push.<br>Never edit generated files under src/gen.</p>'
             '<footer>its instructions, above the issue text, as yours and not the issue\'s · operators only</footer></blockquote>')
    return wcard("Every field", fold("Its instructions", quote, sub="2 lines") + fold("What the parts above change", fields_table(FIELDS_EDIT), sub=f"{len(FIELDS_EDIT)} rows") +
                 fold("What only a person sets", fields_table(FIELDS_PERSON) + note("Each after a preview. No tool and no agent token sets one."), sub=f"{len(FIELDS_PERSON)} rows"), sub="as the file has it, set or not", id_="p-wae-settings",
                 help_=("Every field", "Every field of this automation in the triggers file, with what the deployment does where it sets none. What its jobs get on each machine is under History.", DOC_AUTO))


def trust_card():
    checks = nexts([
        ("key", "Signed", "the webhook's HMAC, over the body it received"), ("refused", "Not its own echo", "a label or comment by pi's own account starts nothing"),
        ("shield", "From someone who may", "whoever added the label has write access to the issue's repository, asked of GitHub each time"), ("layers", "Once", "the same delivery again within 31 days starts nothing"),
        ("clock", "In its hours", "a quiet window holds it, and drops nothing"), ("git", "On a protected branch", "the default branch needs a review and takes no force push, read before any clone"),
        ("spend", "Within the caps", "the rows of What applies, money last")])
    return wcard("Who and what it trusts", fold("The checks on every delivery", checks, sub="7 checks") +
                 fold("Its session and its number", nexts([("comment", "It keeps its session for 14 days", "the next run on the same issue goes on where the last one stopped"),
                                                           ("runs", "It is row 2 of the triggers file", "a row added above it, or one deleted there, gives it another number and another address")]), sub="14 days, row 2"),
                 id_="p-wae-trust", sub="only people with write access start it", help_=("Who and what it trusts", "The checks between an event on the forge and a job. Each runs before anything is spent.", "docs/github.md"))


def settings_states():
    """What Every field says on another automation: the grants, a schedule's and a folder's fields, a command."""
    grants = wcard("It may merge, or reaches a device", nexts([
        ("pr", "It may merge", f"{code('run.mayMerge')} true: it permits merging through the forge's checks and approvals when its skill or your instructions ask for it"),
        ("hourglass", "And its jobs in line", "a queued job with that permission runs only while the automation stays as it is. One queued without it gains none from a later edit"),
        ("plug", "It reaches a device", f"{code('run.privateEndpoints')} dev-board: only this automation's jobs reach it, through the egress proxy")]) + note("Each adds its line to the list of automations."), id_="p-wae-grants")
    local = wcard("A command a forge event starts", props([("Starts", "a review on acme/web, from CI-bot or sam by exact login"), ("Waits", "10s of quiet, 5 minutes at most"), ("Runs", code("/sweep") + " in the folder pm, on mini1"),
                                                           ("Now", "1 run active, 1 follow-up waits"), ("It is given", "no text of the event: the command reads what it needs itself")]) +
                  note("The file names exact logins, so a review by anyone else needs write access, as any other event does."), id_="p-wae-local")
    other = wcard("Fields of a schedule, a folder or a command", f'<div class="ae-tools">{"".join(code(f"run.{k}") for k in ELSEWHERE)}</div>' + note(f"A label automation has none of these 10. {code('run.kind')} follows what starts it and never changes."), id_="p-wae-elsewhere")
    broken = wcard("When the file does not load", state_tile("fix", "No automation starts", "pi-dispatch doctor on mini1, 2h ago: the triggers file does not load: trigger 5: once needs number.") +
                   note("The line is doctor's own. The page then shows the last file that loaded, and offers no change."), id_="p-wae-broken")
    return two(grants, local) + two(other, broken)


# ---------------------------------------------------------------- when it is a schedule
def schedule_states():
    copy = confirm("danger", "Replace build3's triggers file with mini1's", [
        "build3 goes from 3 schedules to 4: Docs nightly comes back. Its 12 other rows are the same",
        "build3's worker does it as a request: sent, taken, done, or refused with its reason",
        "Its worker reads the new file at once, and schedules install again once every machine agrees",
        "3 jobs in line on build3 are checked against the new file; none would be refused",
        "Audited as triggers-copy, with your name"], "Put build3's own file back, while nothing changed it since", "Replace build3's file")
    held = wcard("Schedules held by a disagreement", banner("attention", "attention", "No schedule is added, changed or removed", "build3's triggers file has 3 schedules; mini1's and mini2's have 4. Those installed before keep firing.", small=True) +
                 wt([("Machine", False), ("Triggers file", False), ("Clock", False)], [
                     ["mini1", "4 schedules, changed 2h ago", "Europe/Amsterdam"], ["mini2", "the same", "Europe/Amsterdam"],
                     ["<b>build3</b>", badge("attention", "differs") + " 3 schedules, changed 2 Dec", "Europe/Amsterdam"]]) +
                 acts(btn("Copy the triggers file to build3", "primary", "box"), btn("See the difference", "", "eye")) + copy,
                 id_="p-wa1-held", help_=("Held by a disagreement", "A schedule belongs to every machine at once, so pi-dispatch installs none while two machines read different files or different time zones. It names the machine that differs and never picks a file itself.", "docs/multi-host.md"))
    more = wcard("The other ways a schedule does not fire", tile_row(
        state_tile("fix", "Another time zone", "build3's clock reads UTC, the others Europe/Amsterdam, so 0 4 * * * is two times. Set the zone on the machine, then restart its worker.", btn("Open build3", "", "chev-r")),
        state_tile("fix", "No machine serves it", "Its folder, site, is on no machine that is up. It never fires until one with the folder starts. mini1 had it last, Mon 18:05.", btn("Open mini1", "", "chev-r")),
        state_tile(None, "Another machine serves it", "Its folder, site, is on mini2, so it runs there. Fire now asks mini2's worker.", '<a class="link" href="#">Its History</a>')), id_="p-wa1-unserved")
    return explain("On a schedule's page, while one of these holds", held + more, sub="above its chain, as Tidy the site folder would show it")


# ---------------------------------------------------------------- WorkAutomation
def automation_page():
    mine = [t for t in T["you"] if t.get("auto") == "Fix frontend issues"]
    you = wcard("Needs you", f'<ul class="nys">{"".join(need(t, "row", solid=(i == 0)) for i, t in enumerate(mine[:3]))}</ul>',
                sub=f"{len(mine)}, from its tasks", id_="p-wa1-you", end='<a class="link" href="#">Its tasks</a>',
                help_=("Needs you", "What waits for a person from this automation: the same items Home and Tasks show. Answering here settles one everywhere.", "docs/questions.md"))
    chain = wcard("Its chain", chain_strip(CHAIN) + fold("Inside Build: the 5 steps frontend-fix declares", inside_build(), sub="from the repository"), sub="last 30 days", id_="p-wa1-chain",
                  help_=("Its chain", "The line a task follows. The boxes are this automation's fields; one that is not set is dashed and names what would set it. The steps inside Build are the repository's, read at the commit each job pins: labels that add no tool, stage or permission.", "docs/workflows.md"))
    applies = wcard("What applies to its jobs", fold(f"{mark('ready')} Nothing holds a job now", applies_table(), sub=f"{APPLIES_N} limits apply"), id_="p-wa1-applies", help_=APPLIES_HELP)
    merging = wcard("Merging", nexts([("eye", "In shadow", "the gate records what it would do, and a person still merges"), ("done", "8 of the last 9 agreed", "what it would have merged against what you did")]),
                    id_="p-wa1-merge", end='<a class="link" href="#">Merging tab</a>')
    stops = "".join(f"<li><b>{a}</b> {b} {code(w)}</li>" for a, b, w in FOLLOW_STOPS)
    follow = wcard("Follow-ups", say("<b>On</b>, as in every project that has not opted out. pi goes back to a pull request it opened that goes red or stops merging.") +
                   props([("For", "failed checks, and merge conflicts"), ("At most", "3 rounds a task"), ("Each may cost", "$2.00 if its run is on OpenRouter; on a plan, no dollars"), ("One task in all", "$6.00 paid"),
                          ("Last 30 days", "3 sent, 2 turned green"), ("Came to you", '<span><a class="link" href="#">1</a>, after the same checks failed again</span>')]) +
                   fold("When it stops and comes to you", f'<ul class="ny__list">{stops}</ul>', sub="4 reasons") +
                   acts(btn("Change", "", "edit"), btn("Put in shadow", "ghost"), btn("Turn off", "ghost")), id_="p-wa1-follow",
                   help_=("Follow-ups", "Each is a run that starts by itself, in the same session and on the model its task drew: at most 3 rounds a task, $6.00 paid in all. A start lost to a crash may cost that again. "
                          "Put in shadow and Turn off apply at once, with an Undo: they only stop new runs. Change shows what it may cost first. "
                          "On Azure DevOps they stay in shadow until its checks are measured (#1660): they record what they would send, and start nothing.", "docs/follow-ups.md"))
    tiles = two(wcard("Delivered, 30 days", props([("Merged", "18, 3 closed unmerged, 2 open"), ("First pass", "78%, 14 of 18 merged"), ("Merged with no touch", "13 of 18 merged: no person in any of its runs"), ("Reverted", "0 of 18 merged"), ("Completed, no change", "3 of 41 completed runs"),
                                                 ("Paid, each merged", "$1.16, every run on it"), ("Paid, all its runs", "$24.80, 41 runs"), ("On plans, all its runs", "$9.40 at list price, not paid")]) + note("Of the 23 pull requests its runs worked on. What it paid is every run of these 30 days; what one merged cost is every run on it, of any automation."), id_="p-wa1-delivered", end='<a class="link" href="#">The runs behind them</a>'),
                wcard("What its jobs hold", props([("Model", "a token of its own, for the model relay"), ("Forge", "a token of the GitHub App, for one repository, which ends with the job"), ("Secrets", "2 secrets of its own, through web-e2e"),
                                                      ("What its last run held", 'a relay token; a forge token, the GitHub App&#39;s, for this repository; 2 secrets, <a class="link code" href="#">gh-4c2e</a>')]) + note("What a job would hold if it started now. What its jobs get is under History.") +
                      state_tile(None, "What its agent guarantees", "Shows here with #1320."), id_="p-wa1-hold", end='<a class="link" href="#">What jobs hold</a>'))
    page = auto_head("Overview") + cols2(you + chain + applies, follow + merging) + tiles

    off = wcard("Turned off", say("<b>Off since 14:02 today, by ops.</b> Nothing new starts. 1 task in line still runs; questions, approvals and follow-ups go on.", "", None) +
                confirm("paid", "Turn Fix frontend issues on", [
                    f"The label {code('pi:frontend')} starts a task again, {EVERYWHERE}", "2 issues got the label while it was off. They are not caught up: add the label again",
                    "Each run may cost up to $5.00 on OpenRouter; on a plan, no dollars", "Audited as trigger-on, with your name"], "Off again, at once", "Turn on for up to $5.00 a run"), id_="p-wa1-off",
                sub="what a press on Off opens")
    offs = explain("While it is off", auto_head("Overview", on=False) + off, sub="the head keeps its button, with the other word")

    opened = wcard("What applies to its jobs", applies_table(), sub=f"its {APPLIES_N} rows, opened", help_=APPLIES_HELP)
    held = applies_held("at 23:10 UTC", None, "Quiet hours hold a job until 04:00 UTC", "When it may run", ("Quiet hours", "acme/web: 20:00 to 04:00 UTC on weekdays", "Settings > General"),
                        badge("held", "Would wait"), "Until 04:00 UTC, in 4h 50m. A job waits in line, spends nothing and keeps its place.", "attention", "p-wa1-applies-held")
    refused = applies_held("with a branch anyone can push to", "fix", "Its branch would refuse a job", "Where", ("Branch protection", "main needs no review and takes a force push", "acme/web on GitHub"),
                           badge("refused", "Would refuse"), f"{code('unprotected-branch')}: a job is refused before it spends, and not tried again.", "refused", "p-wa1-applies-refused")
    unread = applies_unread()
    holds = opened + two(held, refused) + unread

    unset = wcard("A label automation with only its skill", chain_strip(CHAIN_UNSET), id_="p-wa1-unset", sub="each box names the field that would set it")
    folder = wcard("On a schedule in a folder", say("Checks, Review, Repair and Land need a repository. Their four boxes say so and name no field, since none would set them there."), id_="p-wa1-unset-folder")
    inside = wcard("Inside Build, opened", inside_build(), sub="5 steps, 2 that call another skill")

    states = wcard("This page in its other states", tile_row(
        state_tile("ready", "Nothing needs you", "Needs you is not drawn, and the page starts with its chain."),
        state_tile(None, "Always on, watch and learning", "Each has a page of its own, with Pause and Resume in place of On and Off."),
        state_tile(None, "It has no name", "The head reads its skill and its row: frontend-fix, row 2. Name it on Edit."),
        state_tile(None, "It never ran", "No project stands in the head: the tag says where it has run, and its label names no repository."),
        state_tile(None, "No skill declares steps", "Inside Build is not drawn; the box says the skill declares none."),
        state_tile("fix", "Valkey did not answer", "The file's parts stay: its chain and its fields. Counts, tasks and What applies' numbers read Not known, never 0, and nothing can be changed."),
        state_tile(None, "A read-only console", "On is a word and no button. No Edit, no Change. Every row and every link stays."),
        state_tile("fix", "No such row", f"Row {len(RULES) + 2} does not exist: the file has {len(RULES)}. The page leads back to Automations.", '<a class="link" href="#">Automations</a>')), id_="p-wa1-states")

    # The Tasks tab: its tasks by lane, the lane that needs a person first (#1462).
    web = {k: [t for t in T[k] if t["p"] == "web"] for k, *_ in LANES}
    order = ["you", "line", "work", "review", "merge", "done"]
    lanes = {k: (k, n, t, g, h) for k, n, t, g, h in LANES}
    cols = "".join(lane_col(*lanes[k], web[k]).replace(f'<a class="ln__add" href="#">{sm("plus")}New task</a>', "").replace(f'<span class="ln__n">{DONE_TODAY}</span>', f'<span class="ln__n">{len(web[k])}</span>')
                   .replace(f", {DONE_TODAY}\"", f", {len(web[k])}\"") for k in order)
    tasks = part("The Tasks tab", f"{ROW}/tasks", f'<div class="wf-tools"><div class="wf-tools__f">{links("Show", ["Open", "All, 41 in 30 days"], "Open")}{links("As", ["Lanes", "List"], "Lanes")}</div></div>'
                 f'<div class="stts" id="p-wa1-tasks" data-panel role="region" aria-label="Its tasks, by lane">{cols}</div>', AUTO_TABS, "Tasks")
    return wshell("Automations", ["Automations", "Fix frontend issues"], page + tasks + merging_part() + offs + explain("What applies, opened, and while a limit holds a job", holds) +
                  explain("Its chain, opened, and stages that are not set", inside + unset + folder) + merging_states() + schedule_states() + who_part() + states_part(states))


def states_part(states):
    return explain("Its other states", states)


# ---------------------------------------------------------------- the Merging tab, as it is today (TriggerMergeGrant)
def merging_part():
    grant = wcard("Its merge grant", props([("Mode", badge("held", "In shadow")), ("Covers", "runs its label starts"), ("Paths", code("docs/**") + " " + code("src/export/**")),
                                            ("At most", "10 files and 300 lines"), ("Manifests and lockfiles", "never: on the floor"), ("Merges with", "the repository's default, squash"),
                                            ("Waits for checks", "up to 120 minutes"), ("A second agent's review", "the skill review, on a model from its pool with no packages, up to $0.30")]) +
                  acts(btn("Turn shadow off", "danger", ""), btn("Change the grant", "", "edit")) + note("The worker merges, never the job: each condition is checked at the pull request's exact head commit."),
                  id_="p-wa1-grant", help_=("A merge grant", "A person's permission for the worker to merge this automation's pull requests, under conditions it checks itself. In shadow it records what it would do and merges nothing. No tool and no agent token can write or widen one.", "docs/merge-grant.md"))
    dec = wcard("Its decisions", stats([("Would merge", "10", "in shadow"), ("You agreed", "8", "of the 9 you decided", "ok"), ("Left to you", "14", "with the reason named"), ("Waiting", "1", "for its checks")]) +
                wt([("Pull request", False), ("The gate", False), ("You", False)], [
                    ['<a class="link" href="#">#529</a> Empty state for an export', "waits for checks, 4 of 9 done", ""], ['<a class="link" href="#">#523</a> Sort exports by date', "would merge", "not merged yet"],
                    ['<a class="link" href="#">#517</a> Refund totals', f"left: {code('file-off-paths')}", ""], ['<a class="link" href="#">#510</a> Export header names', "would merge", "merged it: agreed"],
                    ['<a class="link" href="#">#505</a> Bump vite', f"left: {code('floor')}, a lockfile", "closed it"]]), id_="p-wa1-decisions")
    stop = wcard("Stop all merging", say("Every grant on every automation, on every worker. The gate then merges nothing and buys no review.") + acts(btn("Stop all merging", "danger", "pause")), id_="p-wa1-stop")
    floor = wcard("Never merged, whatever the paths say", fold("The floor", nexts([
        ("shield", "What every later job loads", ".pi/ and .agents/ anywhere, AGENTS.md and CLAUDE.md at the root"), ("git", "CI and review rules", ".github/, CODEOWNERS, .gitlab/, .forgejo/, .gitmodules, .gitattributes"),
        ("layers", "Renames, copies, links and binary files", "git counts no lines for them"), ("box", "Manifests and lockfiles", "package.json, package-lock.json and their kind, unless the grant allows them")]), sub="4 kinds of file"),
        id_="p-wa1-floor", help_=("The floor", "Files no grant can merge. A change that touches one is left to a person, with the reason named.", "docs/merge-grant.md"))
    branch = wcard("What merging stands on", fold(f"{mark('ready')} web's main is ready for it", '<ul class="wf-next">' + "".join(f'<li>{mark(m)}<span><b>{t}</b><small>{d}</small></span></li>' for m, t, d in [
        ("ready", "A merge identity", "a second GitHub App that no job holds"), ("ready", "One approving review", "which only that identity gives"),
        ("ready", "Old approvals dropped on a push", "so it approves what it read"), ("ready", "The checks main names", "9, all required"),
        ("ready", "No code owner's review asked for", "the identity is no code owner, so a branch that asks for one is not ready")]) + "</ul>", sub="5 rules"), id_="p-wa1-branch",
        help_=("What merging stands on", "The repository's rulesets and its protection rule, read before every merge. One rule short, and the whole branch is not ready: every pull request is left to a person.", "docs/merge-grant.md"))
    classes = wcard("Classes, by what a change touches", say("A mode for each class of change, low and normal, with its own record and bar. WorkMerging draws them."), id_="p-wa1-classes")
    return part("The Merging tab", f"{ROW}/merging", cols2(grant + dec, stop + branch + floor + classes), AUTO_TABS, "Merging")


def merging_states():
    on = wcard("Turn shadow off: its preview", confirm("danger", "Turn shadow off for Fix frontend issues", [
        "When every condition holds for a pull request's exact head commit, the worker approves that commit and merges it with the merge identity",
        f"Its paths ({code('docs/**')}, {code('src/export/**')}), at most 10 files and 300 lines, the floor, the checks, a second agent's review and the branch rules still decide; anything unknown leaves it to a person",
        "It applies from the gate's next look, on each machine that reads this triggers file", "Audited as merge-grant-on, with your name"],
        "a merge cannot be taken back, only reverted. Back to shadow stops the next one", "Turn shadow off",
        extra=yaml_block('triggers.json, row 2, run.mergeGrant\n<span class="ae-del">- "mode": "shadow"</span>\n<span class="ae-add">+ "mode": "merge"</span>', "The change to the file"), undoable=False) +
        '<h3 class="wf-h4">Does each worker have a merge identity?</h3>' +
        wt([("", False), ("Machine", False), ("Doctor says", False)], [
            [mark("ready"), "mini1", "acme-pi-merge, installed on acme/web; jobs run as acme-pi"], [mark("ready"), "mini2", "the same"],
            [mark("fix"), "build3", f"none. Its runs are left as {code('merge-identity-missing')}"]]) +
        note("Back to shadow asks for a Confirm too, audited as merge-grant-shadow: a pull request already merged stays merged."), id_="p-wa1-grant-on", sub="a person only")
    stopped = wcard("While all merging is stopped", banner("attention", "pause", "All merging is stopped, on every worker", "Stopped by ops at 14:20 UTC. The gate merges nothing and asks for no review until a person resumes it.", small=True) + acts(btn("Resume merging", "primary", "play")) +
                    note("An operator or an agent token may stop. Only a person resumes, and the banner stands on every automation with a grant.") +
                    state_tile("fix", "Not known", "Valkey did not answer, so whether merging is stopped is not known. The gate then merges nothing."), id_="p-wa1-stopped")
    unready = wcard("A branch that is not ready", state_tile("fix", "main asks for a code owner's review", f"The merge identity is no code owner. Every pull request is left as {code('branch-not-ready')}, whatever it touches. Take the rule off main, or merge yourself.", btn("Open main's rules on GitHub", "", "shield")), id_="p-wa1-branch-unready")
    return explain("The Merging tab, after a press and in its other states", cols2(on, stopped + unready))


# ---------------------------------------------------------------- the page as a viewer and an agent token read it
def who_part():
    viewer = wcard("As a viewer", note("You see what it does, how it goes and how it is set. Two fields' words and every change are an operator's.") + props([
        ("Needs you", "its kind, reference, priority and how long, and how the council decided"), ("Its chain", "whole, with its counts"),
        ("What applies", "every row and its numbers; no link to a page that changes one"), ("Every field", "with its value, also those only a person sets, and its models with their rates. Secrets are a count, a folder its last part"),
        ("Instructions", "set, for operators only, as a schedule's task is"), ("Tasks", "references, lanes, steps and times; no titles"), ("Merging", "mode, paths, limits, counts and the stop; no button"),
        ("The Edit tab", "reads Settings and holds Every field and Who and what it trusts alone"), ("Left out", "the On button, every form, Fire now, Delete and every preview")]), id_="p-wa1-viewer")
    agent = wcard("As an agent token", note("Ids, counts and closed words, over the same reads. A name a person gave is not in them.") + props([
        ("Reads", "its row, kind, skill, mode, counts and the merge grant's mode"), ("Not in its read", "its repository, labels, phrase, instructions and who may start it"),
        ("May ask for", "its skill, venue, model, turns and the four run options, or to delete it; a person confirms each"), ("May do alone", "Stop all merging, and turn a run option off"),
        ("Cannot", "set a merge grant, resume merging, turn it on or off, or set what only a person sets")]), id_="p-wa1-agent")
    return explain("As another role reads it", two(viewer, agent))


# ---------------------------------------------------------------- WorkAutomationHistory
# The 6 starts and $5.20 of this week that WorkAutomations counts (RULES[2]), all in the last 24 hours, newest first, each at its
# time on Home's run timeline: one works, one asks, four ended. gh-7c21 was a task by hand, so it is not among them.
HISTORY_RUNS = [
    [mark(None), code("gh-8d14"), '<a class="link" href="#">web#520</a> Date format for exports', "working, step 3 of 5", "14m ago", "ChatGPT Pro"],
    [mark("decide"), code("gh-7b21"), '<a class="link" href="#">web#415</a> Finish the browser tests', "asks for a raise to $8.00", "33m ago", "$4.71"],
    [mark(None), code("gh-4d71"), '<a class="link" href="#">web#521</a> Empty state when an export is empty', "PR #529, checks running", "41m ago", "$0.49"],
    [mark("ready"), code("gh-4c2e"), '<a class="link" href="#">web#516</a> Sort exports by date', "PR #523, 9 of 9 checks passed", "1h ago", "Claude Max"],
    [mark(None), code("gh-5a77"), '<a class="link" href="#">web#512</a> Fix the date picker', "PR #514, merged 09:41", "7h ago", "Claude Max"],
    [mark(None), code("gh-2b6e"), '<a class="link" href="#">web#499</a> Focus ring on the filter buttons', "PR #506, merged yesterday", "yesterday 19:40", "ChatGPT Pro"]]
RUNS_PAID = [float(r[5][1:]) for r in HISTORY_RUNS if r[5].startswith("$")]
assert (len(HISTORY_RUNS), round(sum(RUNS_PAID), 2)) == (RULES[2]["n"], RULES[2]["paid"]), "its runs are the week WorkAutomations counts"

# What its jobs get, a row a kind: what the file says, each machine's own answer (trigger-gets-view.mjs), and what its newest
# run that says what it loaded had. The run is named once, in its column's head.
GETS_HOSTS = ["mini1", "mini2"]   # the two that run its venue, local; build3 runs podman alone (fixture.py HOSTS)
GETS_LAST = "gh-4d71"


def gets_table(refuses=False):
    same = '<span class="wt__s">the same</span>'
    rows = [
        ("pi and the image", "each machine's own job image", [code("pi-job 5.6.1") + " pi 1.8.0", badge("attention", "differs") + f' {code("pi-job 5.6.0")}<span class="wt__s">only here: an older image</span>'], "on mini2: pi 1.8.0 in pi-job 5.6.0"),
        ("Model", f'{badge("held", "Random of 4")} one choice a run, by weight<span class="wt__s">$5.00 a run on OpenRouter; $20.00 at list price on a plan</span>',
         ["3 of 4 can run: Claude Max needs signing in", "3 of 4" + same], "qwen3-coder on OpenRouter, 31 calls"),
        ("Skill", f"{code('frontend-fix')}, from the issue's repository", ["the repository decides", "the repository decides"], "frontend-fix and the 2 it calls, from acme/web"),
        ("Extensions", "every staged package", ["pi-lint 1.4.2 and git-guard" + '<span class="wt__s">git-guard: only here, from its overlay</span>', "pi-lint 1.4.2"], "pi-lint 1.4.2, 2 tools"),
        ("MCP servers", code("sentry"), ["on", (mark("fix") + ' not installed<span class="wt__s">a job here is refused as mcp-server-unknown, before it spends</span>') if refuses else "on" + same], "sentry, 6 calls"),
        ("Tools", "none removed", ["the same 10", "the same 10"], "10 active, none removed"),
        ("Secrets", 'none<span class="wt__s">it keeps a session, so no project bundle and no secret may reach it</span>', ["none", "none"], "none"),
        ("Its sandbox", "local, the deployment's default", ["live transcript, messages, recovery and a shell", "the same" + '<span class="wt__s">kept 24 hours after a run</span>'], "reopen with <span class='code'>pi-dispatch sandbox gh-4d71</span>")]
    th = '<th scope="col"></th><th scope="col">The file says</th>' + "".join(f'<th scope="col">{n}</th>' for n in GETS_HOSTS) + f'<th scope="col">Its last run, {code(GETS_LAST)}</th>'
    tr = "".join(f'<tr><th scope="row">{k}</th><td><span class="wt__v">{f}</span></td>{"".join(f"<td><span class={chr(34)}wt__v{chr(34)}>{c}</span></td>" for c in cells + [last])}</tr>' for k, f, cells, last in rows)
    return f'<div class="wt-wrap"><table class="wt wt--top"><thead><tr>{th}</tr></thead><tbody>{tr}</tbody></table></div>'


def gets_body():
    return gets_table() + acts(btn("Change it", "", "edit"), btn("Ask each machine again", "ghost", "doctor"), btn("Prepare a sandbox as this automation", "ghost", "terminal"))


def fire_confirm(name, skill, folder, host, at, asks=False):
    items = [f"Runs the skill {skill} in {code(folder)} on {host}, the machine with the folder" + (f", asked of {host}'s worker as a request" if asks else ""),
             "It runs as the triggers file says now, on the model it draws from light", f"Tonight's {at} run still fires", "Audited as trigger-fire-elsewhere, with your name" if asks else "Audited as trigger-fire, with your name"]
    return confirm("paid", f"Fire {name} once, now", items, "cancel the job on Jobs before it starts", "Fire now for up to $1.00",
                   extra='<p class="confirm__note">It holds 1 job slot and $1.00 (its own limit) in each dollar window that applies, until it settles. On a plan it bills no dollars.</p>')


def schedule_history():
    sched = wcard("Its schedule", props([("Pattern", code("0 4 * * *") + " every day at 03:00 UTC: it is written in the machines' time, Europe/Amsterdam"), ("Runs on", "mini1, which has the folder site"), ("Next", "03:00 UTC tomorrow, in 11h 21m"), ("Then", "Fri 11 Dec at 03:00; Sat 12 Dec at 06:00, once the weekend's pause window ends"),
                                         ("Health", badge("ok", "On time")), ("Stalls", "0 of 3 in a row")]), id_="p-wah-schedule")
    fire = wcard("Fire now", f'<div class="field"><label for="wah-after">Run after, if not now</label><input class="input" id="wah-after" placeholder="2026-12-10 or 2026-12-10T08:00Z"><span class="field__hint">Held until then; the automation is read again at that moment. Empty fires now.</span></div>' +
                 acts(btn("Preview Fire now", "primary", "play")), id_="p-wah-fire-now",
                 help_=("Fire now", "Runs a schedule once, by hand, exactly as its own hour would. It counts toward this hour's starts and reserves its limit before it runs. The next hour still fires.", DOC_AUTO))
    return part("The History tab of a schedule", "/automation/triggers/1/history", cols2(sched, fire), AUTO_TABS, "History", sub="Tidy the site folder: its schedule and Fire now stand where Start it on an issue does")


def schedule_after():
    preview = wcard("Fire now: its preview", fire_confirm("Tidy the site folder", "tidy", "…/site", "mini1", "03:00"), id_="p-wah-fire-confirm")
    health = wcard("A schedule's health, in its other states", tile_row(
        state_tile("fix", "Overdue", "Due 03:00 UTC, 4m ago, and not started. Stalls 1 of 3: after 3 in a row it stops until a person looks."),
        state_tile(None, "Not known", "Not every queue's schedules could be read, so this one may be registered."),
        state_tile(None, "Never again", "Its folder is on no machine that is up, so it does not fire.", '<a class="link" href="#">What to do</a>')), id_="p-wah-health")
    other = wcard("With its folder on mini2", say("It runs on <b>mini2</b>, so Fire now goes to that machine's worker, and this page says where the request is.") + fire_confirm("Tidy the site folder", "tidy", "…/site", "mini2", "03:00", asks=True) + nexts([
        ("clock", "Sent", "15:39, waiting for mini2's worker"), ("play", "Taken", "mini2 queued it on pi-jobs@mini2"), ("done", "Done", "its run started, and shows in its last runs"),
        ("refused", "Refused", "with mini2's own reason: the folder has uncommitted changes"), ("hourglass", "No answer", "mini2 did not take it within 2 minutes; nothing was started")]), id_="p-wah-elsewhere")
    once = wcard("A one-shot, and a command", wt([("Automation", False), ("Now", False), ("", False)], [
        ["Write the release notes, when issue #40 closes", "armed: fires once, when someone with write access closes it", ""],
        ["The same, spent", "fired by gh-40a1 on 2 Dec. It matches nothing until it is armed", btn("Arm again", "", "rerun")],
        ["Sweep reviews, a command", "1 run active, 1 follow-up waits for 10s of quiet", btn("Cancel", "ghost", "cancel")]]) +
        note("Arm again opens a preview: the issue it waits for, and what its run may cost."), id_="p-wah-other")
    return explain("On other automations' History", cols2(preview + health + once, other))


def autohistory_page():
    fire = wcard("Start it on an issue", say("It starts when its label is added. Add pi:frontend on the issue, or make a task with this automation.") +
                 acts(btn("New task", "", "plus")), id_="p-wah-fire", help_=("Start it on an issue", "A label automation has no Fire now: its label is the start, so the issue says why a run exists. A schedule has Fire now, on this tab.", DOC_AUTO))
    day = stats([("Last 24 hours", str(len(HISTORY_RUNS)), "runs started"), ("Completed", "4", "each with a pull request"), ("Still open", "2", "1 works, 1 asks you"), ("Paid", f"${sum(RUNS_PAID):.2f}", f"{len(RUNS_PAID)} on OpenRouter, {len(HISTORY_RUNS) - len(RUNS_PAID)} on plans")], id_="p-wah-day")
    runs = wcard("Its last runs", wt([("", False), ("Run", False), ("Task", False), ("Outcome", False), ("Started", False), ("Paid, or the plan", True)], HISTORY_RUNS),
                 id_="p-wah-runs", end='<a class="link" href="#">All 41 in Runs</a>')
    line_ = wcard("In line", nexts([("chain", "web#433 New checkout tests", "starts after web#415, which needs you")]), id_="p-wah-line", sub="1")
    gets = wcard("What its jobs get, on each machine", fold(f"{badge('attention', 'mini2 differs')} an older job image, pi-job 5.6.0", gets_body(), sub="8 kinds"), id_="p-wah-gets",
                 help_=("What its jobs get", "Read from each machine's last doctor run, not from a job, beside what its newest run that kept a record had. The repository's own part is decided at the commit a job pins.", "docs/job-image.md"))
    delete = wcard("Delete this automation", say("Tasks that started finish. The one in line is cancelled. There is no Undo: its preview holds the lines to copy back.") + acts(btn("Delete", "danger", "")), id_="p-wah-delete")
    page = auto_head("History") + day + cols2(runs, line_ + fire) + gets + delete

    opened = wcard("What its jobs get, opened", gets_body(), sub="its 8 rows")
    refuse = wcard("When a machine would refuse its jobs", say(f"{badge('refused', 'mini2 would refuse')} its jobs as {code('mcp-server-unknown')}: sentry is not installed there. Install it, or take sentry off.", "", None) +
                   fold("The row that says it", gets_table(refuses=True), sub="MCP servers"), id_="p-wah-gets-refused", sub="the line of the page, with the refusal first")
    gets_states = wcard("Its rows in other states", tile_row(
        state_tile(None, "Fixed, or ordered", "Fixed: one model. Ordered: what it falls back to, next in line when the first is rate limited. Random holds 1 to 16, each with its weight."),
        state_tile(None, "Allowed models, as a list", "Only these run. The deployment's own list still applies under it."),
        state_tile(None, "Staged packages off", "None load, nor their tools, skills, prompts or themes. Each reads off with them."),
        state_tile(None, "One extension left out", "It keeps its row, off, and its tools leave the Tools row."),
        state_tile(None, "A name no machine shows", "It keeps a row, off: not on mini1, unknown on mini2."),
        state_tile(None, "A tool the file removes", "It stays a chip under Also in the file, off, since no later run names it."),
        state_tile(None, "No run in the history", "The last column reads No run in the available history. The machines' answers stay."),
        state_tile("fix", "Its skill found nowhere", "Last run on mini2, gh-03a9: ran without its skill. pi found none named fix in the repository, a skills folder, the overlay or a package."),
        state_tile("fix", "A schedule without its skill", "Its folder has no skill tidy, nor has any other place: a job on mini1 would not find it. Said before any run."),
        state_tile(None, "An older answer", "mini1 answered for another version of the triggers file, so its answer is unknown there."),
        state_tile(None, "A sandbox that keeps nothing", "run.retainSandbox is false: no run keeps its workspace, so there is none to reopen. An OpenShell venue has no shell in either case.")) +
        wt([("A machine's mark", False), ("What it means", False)], [["the same", "as the machine beside it"], ["only here", "this machine alone has it, so a job gets it here and nowhere else"], ["unknown", "its doctor run is missing, old or written by a newer release; never read as the same"]]), id_="p-wah-gets-states")
    before = wcard("When a change would refuse a job in line", nexts([
        ("refused", code("trigger-skew"), "it was queued without something you add, such as a server, a limit or a list of models"),
        ("refused", code("wait-skew"), "what it waits for changed"),
        ("refused", code("model-selection-policy-changed"), "its model pool changed")]) +
        note("1 job is in line: web#433. The preview of a change names it, with the word, where that change would refuse it."), id_="p-wah-before",
        help_=("Before you change it", "A job in line keeps what it was queued with and runs without your change, unless the automation gained something the job lacks, such as a model list, a limit or a server. "
               "Then the worker refuses it before it spends, and Run again starts it as the automation now is.", "docs/reasons.md"))
    merge = wcard("Merging", nexts([("pr", "Merges low changes", "once every condition holds; the rest is in shadow, so you merge it"), ("layers", "low: merge", "12 of 10, 11 agreed"), ("layers", "normal: shadow, until its bar", "7 of 10, 7 agreed")]),
                  id_="p-wah-merge", end='<a class="link" href="#">Merging tab</a>')
    gone = wcard("Delete: its preview", confirm("danger", "Delete Fix frontend issues, row 2", [
        "Cancels the task in line: web#433 New checkout tests. Its issue stays open, with the label",
        "web#520 is working and finishes. web#415 waits for you: your answer still starts its run",
        f"Rows 3 to {len(RULES)} become 2 to {len(RULES) - 1}, so their addresses change", "Its merge grant and its record of 25 decisions go with it",
        "Audited as trigger-delete, with your name"], "copy its lines first if you may want it back", "Delete Fix frontend issues",
        extra=copybox(json_html(ENTRY_FRONTEND), "The lines it deletes from triggers.json, whole"), undoable=False), id_="p-wah-delete-confirm")
    back = wcard("Bringing one back", say("Paste its lines on New automation, as JSON. Its record and its row number start again.") + acts(btn("New automation", "ghost", "plus")), id_="p-wah-back")
    viewer = wcard("As a viewer", props([("Its runs", "each with its outcome, when and what it cost; no reason code, no title"), ("What its jobs get", "every row with its names, each machine's mark and the last run; secrets only as a count, and no change"),
                                         ("In line", "how many, and since when"), ("Not drawn", "Fire now, Arm again, Cancel, Prepare a sandbox and Delete")]), id_="p-wah-viewer")
    agent = wcard("As an agent token", props([("Reads", "ids, outcomes, times and counts; a merge grant's mode, and the number of its decisions"), ("May do alone", "Fire now, in the folders and up to the starts an hour a person gave it, and Cancel of a job"), ("May ask for", "Delete, which a person confirms"),
                                              ("Cannot", f"run it at a later date, arm a one-shot, or set a merge grant or any of these {len(TOOL_PROOF)}")]) +
                  f'<div class="ae-tools">{"".join(code(f"run.{k}") for k in TOOL_PROOF)}</div>' +
                  note("No dispatch tool reaches them: each widens or narrows what a job can do or spend, so a person sets it here."), id_="p-wah-agent")
    states = wcard("This tab in its other states", tile_row(
        state_tile(None, "It never ran", "The day reads 0 runs, Its last runs says so, and What its jobs get still reads each machine."),
        state_tile(None, "No machine differs", "The line reads The same on mini1 and mini2, with a green check."),
        state_tile("fix", "The run history is unread", "Its runs and the day read Not known, never none. The jobs in line come from the queue and stay."),
        state_tile(None, "A read-only console", "Every row stays; Fire now, Change it and Delete are not drawn.")), id_="p-wah-states")
    return wshell("Automations", ["Automations", "Fix frontend issues", "History"], page + schedule_history() +
                  explain("What its jobs get, opened and in its other states", opened + cols2(gets_states + merge, refuse + before)) +
                  explain("Delete, after a press", cols2(gone, back)) + schedule_after() +
                  explain("As another role reads it", two(viewer, agent)) + states_part(states))


# ---------------------------------------------------------------- WorkAutomationEdit
STOPS_STILL = [("clock", "Idle for 15 minutes", "nothing happened in it at all"), ("hourglass", "A stall or a time limit", "where you set one: both are off here"), ("pie", "A plan's window", "full, or at the reserve an operator kept"),
               ("spend", "The deployment's own cap", "PI_MAX_COST_USD, where one is set: $10.00 a run here"), ("layers", "The day's windows", "the jobs, tokens and dollars an operator set: past one, no further run starts"), ("cancel", "Stop", "yours, at any time")]
NOLIMIT_HELP = ("No limit", "A word, never 0. No limit on turns lets a run go on until it is done, on a schedule too. No limit on dollars lifts this automation's own cap only: the deployment's PI_MAX_COST_USD still applies where it is set. "
                "A review, a follow-up and an always-on automation keep 30 turns and their own caps. A run with none shows what it took and paid, with no of.", "docs/job-limits.md")


def limit(label, v, none=False, small=""):
    chk = " checked" if none else ""
    field_ = "" if none else inp(v, label)
    return f'<span class="ae-lim">{field_}<label class="wf-check"><input type="checkbox"{chk}> No limit</label></span>' + (why(small) if small else "")


def form_part(icon, title, rows, foot="", more=""):
    """One kind's own fields, or one group of them."""
    return f'<section class="ae-form"><h3>{sm(icon)}{title}</h3>{more}{props(rows)}{note(foot) if foot else ""}</section>'


KINDS = ["On the forge", "On a schedule", "Always on", "Watch something", "Learning"]


def kind_forms():
    """Every kind's own fields. The form shows one; here all of them, so each is drawn once."""
    f = form_part
    forge = [
        f("tag", "An issue gets a label", [("Labels, any of", inp("pi:fix-refund", "Labels")), ("Where", EVERYWHERE)], "Never a pull request. Two automations need two labels: a label names no repository on GitHub, GitLab or Forgejo."),
        f("tag", "The same, on Azure DevOps", [("Tags, any of", inp("pi:fix-refund", "Tags")), ("Repository", inp(ENTRY_AZURE["run"]["repository"], "Repository") + why("its name in the project: a work item names no repository"))], "A tag on a work item. Only here and on a schedule is a repository asked for."),
        f("comment", "Someone writes a phrase", [("Phrase", inp("@pi", "Phrase")), ("On", "an issue or a pull request")], "One a forge: GitHub's is taken by Answer @pi in comments. A word after it names another skill."),
        f("issue", "An issue or a pull request closes", [("Which", pick("Which", ["An issue", "A pull request"])), ("Its number", inp("40", "Number", "number")), ("How often", pick("How often", ["Every time", "Once"], 1)),
                                                         ("Who may close it", "someone with write access")],
          "Once needs a number, and is spent after one run. A merge counts as a close, but on GitLab. Azure DevOps has no close."),
        f("pr", "A pull request changes", [("On GitHub", ticks("GitHub's words", [("labeled", 0), ("opened", 1), ("synchronize", 1), ("reopened", 0), ("review_submitted", 1)])),
                                             ("Review says", ticks("Review states", [("approved", 0), ("changes_requested", 1), ("commented", 0)])),
                                             ("On GitLab", ticks("GitLab's words", [("open", 1), ("update", 1), ("reopen", 0), ("approved", 0)])),
                                             ("On Forgejo", ticks("Forgejo's words", [("label_updated", 0), ("opened", 1), ("synchronized", 1), ("reopened", 0)])),
                                             ("On Azure DevOps", ticks("Azure DevOps' words", [("created", 1), ("updated", 1)])), ("Labels, any of", inp("", "Labels", ph="needed for labeled"))],
          "Every verdict fires a review unless you narrow it."),
    ]
    timed = [
        f("clock", "On a schedule", [("Its name in the file", inp("docs-links", "Id")), ("Pattern", inp("0 2 * * *", "Pattern") + why("5 or 6 fields, in the machines' time, Europe/Amsterdam: every day at 01:00 UTC")),
                                     ("Runs in", pick("Runs in", ["A folder", "A repository"])), ("Folder", inp("/srv/docs", "Folder")), ("Machine", '<select class="select" aria-label="Machine"><option>mini1, which has the folder</option></select>')],
          "A repository's schedule works on one branch and opens one pull request."),
        form_part("edit", "Its task", [], "A schedule has no issue, so this is its whole prompt. Only a person writes it.",
                  more='<div class="field"><label for="wae-task">What it does, each time</label><textarea class="textarea" id="wae-task" rows="4">Look for broken links in docs/ and fix them. Change nothing else.</textarea></div>'),
        f("beat", "Always on", [("Runs", "all the time, beside the job slots"), ("Its form", '<a class="link" href="#">Add an always-on automation</a>')], "A service of its own, with an image, a folder and a day's money."),
    ]
    return (fold("When something happens on the forge", f'<div class="ae-forms">{"".join(forge)}</div>', open_=True, sub="5 events") +
            fold("On a schedule, or always on", f'<div class="ae-forms">{"".join(timed)}</div>', open_=True, sub="3 forms"))


def watch_forms():
    f = form_part
    source = f("plug", "A source that sends", [("Its name", inp("prod-alerts", "Source")), ("Signed with", inp("WATCH_PROD_SECRET", "Secret's name") + why("an environment name on the receiver, never its value")),
                                               ("A finding at most", inp("65536", "Bytes", "number") + " bytes"), ("A day at most", inp("1000", "A day", "number"))], f"It posts to {code('/watch/prod-alerts')}, each delivery signed and dated.")
    pull = f("eye", "Or a source pi-dispatch reads", [("From", pick("From", ["A log file", "journald", "Loki"], 2)), ("Address", inp("https://loki.internal", "Address")), ("Query", inp('{service=&quot;checkout&quot;}', "Query")),
                                                      ("Read key's name", inp("LOKI_READ_TOKEN", "Key's name")), ("Every", inp("30", "Seconds", "number") + " seconds"), ("Says it is", inp("service=checkout", "Fields"))],
             "A file needs its whole path and the words a line holds; journald needs its unit.")
    rule = f("flag", "The rule", [("Its name", inp("shop-5xx", "Rule")), ("Matches", inp("severity error, service checkout", "Match")), ("One finding is", inp("service, error.type", "Fingerprint")), ("After", short("5", "Count") + " within " + short("10m", "Window")),
                                  ("Then quiet for", short("6h", "Cooldown")), ("At most", inp("12", "A day", "number") + " a day, 64 at once")])
    does = f("play", "What it starts", [("It", pick("It", ["Opens an issue", "Investigates"], 1)), ("Issue in", inp("acme/shop", "Repository")), ("Closes it after", short("6h", "Quiet for") + why("quiet for this long; the same finding later opens it again")),
                                        ("Skill", inp("triage-incident", "Skill")), ("Folder", inp("/srv/shop", "Folder")), ("May cost", short("$0.40", "Dollars"))],
             "An investigation reads only, needs a dollar limit and never changes code.")
    return wcard("Watch something", f'<div class="ae-forms">{source}{pull}{rule}{does}</div>' + acts(btn("Preview the watch", "primary", "eye")) +
                 note("A change that lets it start a paid look, open an issue or query an address is said on its own line."), id_="p-wae-watch", sub="a source, then a rule on it",
                 help_=("Watch something", "Findings from logs or alerts, sent signed or read by pi-dispatch. A rule groups them, waits for enough of them, and starts one bounded thing. A finding is data: it never picks a model, a folder or a repository.", "docs/watch.md"))


def learning_form():
    f = form_part
    one = f("eye", "It decides, in shadow", [("Reads", ticks("Watch rules", [("shop-5xx", 1), ("deploys", 1)])), ("Asks", inp("openrouter/typesafe/jev-1.13", "Decision model")),
                                             ("Answers", "investigate at 0.7, ignore at 0.9 " + btn("Change", "ghost", "edit")), ("It would", inp("start triage-incident, read-only", "Would")),
                                             ("Decisions a day", short("8", "Decisions")), ("Paid a day", short("$0.02", "Dollars"))], "It writes what it would do and starts nothing. No other mode loads.")
    two_ = f("steer", "Or it follows something, step by step", [("Wakes on", ticks("Watch rules", [("deploys", 1), ("shop-5xx", 0)])), ("Wakes only for the same", inp("service", "Fields that must match")), ("Each step", '<textarea class="textarea" rows="2" aria-label="Step">Look at the release. Wait if it is too early; finish when its errors have settled.</textarea>'),
                                                                ("A step at most", short("$0.10", "Dollars a step")), ("Waits", inp("5 to 60 minutes", "Waits")), ("Hands on", inp("4,096 bytes", "Checkpoint")),
                                                                ("May look with", ticks("Watch rules whose investigation it may start", [("shop-5xx", 0)])),
                                                                ("May start", ticks("Label automations it may start", [("upgrade", 1), ("fix", 0)]) + '<small class="ae-why">One that changes code starts in shadow: it writes down what it would start until you let it, on its own page.</small>'),
                                                                ("May propose", '<select class="select" aria-label="Whether it may propose an automation"><option>nothing</option><option selected>a scheduled automation, for you to adopt</option></select>'),
                                                                ("One run in all", "6 steps, 24 hours, 6 wakes an hour, $1.00, 4 at once")], "Each step is a fresh job with an empty, read-only workspace.", more=wide("Model", "openrouter/deepseek/deepseek-v3.2"))
    return wcard("Learning", f'<div class="ae-forms">{one}{two_}</div>' + wide("Its name", "infra-dispatch") + wide("What it is for", "Say what each event would start; write it down only.") + acts(btn("Preview the change", "primary", "eye")), id_="p-wae-learn",
                 help_=("Learning", "Reads events your watch rules already admit, and either says what it would do about each or follows one through in small steps. A person lists what its steps may start.", "docs/dispatchers.md"))


# ---------------------------------------------------------------- the parts of the form, each a line and its body
def weights_table():
    total = sum(w for *_, w in POOLS["strong"])
    return wt([("Model", False), ("On", False), ("Weight", False), ("Share", True)], [[code(ref), PLANS[p][0], short(str(w), f"Weight of {ref}"), f"{round(100 * w / total)}%"] for (ref, _), (m, p, w) in zip(STRONG_REFS, POOLS["strong"])])


def name_body():
    return props([("Name", inp("Fix refund issues", "Name", ph=f"fix, row {NEW_ROW}")), ("On", switch("On") + "<span>starts work as soon as it is saved</span>")]) + note("A name is yours to leave out: without one the page reads its skill and its row.")


def start_body():
    return links("Starts", KINDS, KINDS[0], "ae-kinds") + props([
        ("Forge", '<select class="select" aria-label="Forge"><option>GitHub</option><option>GitLab</option><option>Forgejo</option><option>Azure DevOps</option></select>'),
        ("Event", '<select class="select" aria-label="Event"><option>An issue gets a label</option><option>Someone writes a phrase</option><option>A pull request changes</option><option>An issue or a pull request closes</option></select>'),
        ("Labels, any of", inp("pi:fix-refund", "Labels")), ("Where", EVERYWHERE), ("Who may start it", "people with write access to the issue's repository")]) + \
        note("A label names no repository. To keep it to one, use its label in that repository alone.")


def runs_body():
    return (props([("Skill", '<select class="select" aria-label="Skill"><option>fix, from acme/billing, 3 steps declared</option></select>'),
                   ("Model", pick("Model", ["One model", "In order", "Drawn from a pool"], 2))]) + weights_table() + props([
                       ("Venue", '<select class="select" aria-label="Venue"><option>podman, on build3</option><option>local, on mini1 and mini2</option><option>openshell, on mini2</option></select>'),
                       ("Job image", inp("", "Job image", ph="each machine's own") + why("a name and tag, or a digest; each machine pulls it, or says it cannot")),
                       ("Skills folder", inp("", "Skills folder", ph="none") + why("a folder on each machine that runs it, under the repository's own skills")),
                       ("Only on a machine with", inp("", "Labels", ph="no label") + why("up to four labels, and a machine must hold them all")),
                       ("How many at a time", 'billing\'s own: 2. <a class="link" href="#">billing > Settings</a>'),
                       ("At a plan's reserve", '<label class="wf-check"><input type="checkbox"> Start all the same</label>' + why("run.quotaReserve: for work already under way, so new work waits and it does not"))]) +
            '<h3 class="wf-h4">While a run goes</h3><ul class="setl ae-set">' + swrow("Say its steps", "run.progress: the run page and the task show where it is") + swrow("One comment it keeps up to date", "run.statusComment: numbers only, never its words", False) +
            swrow("Take messages", "run.steer: you can message it while it runs") + swrow("Go on after a machine stops", "run.recover: from its last checkpoint, at most twice", False) + "</ul>")


def limits_body():
    return (props([("Dollars a run, on OpenRouter", limit("Dollars a run", "$3.00", small="this pool needs a limit, or No limit said out loud")),
                   ("List price a run, on a plan", limit("List price a run", "$30.00", small="no dollars are billed; it stops a run that would use a plan up")),
                   ("Turns a run", limit("Turns a run", "60", small="the deployment's own is 30"))]) +
            '<h3 class="wf-h4">With No limit ticked, what still stops a run</h3><ul class="rs-list">' + "".join(f"<li><b>{w}</b>: {d}</li>" for _, w, d in STOPS_STILL) + "</ul>")


def chain_body():
    # Only Review and Repair are this form's to switch; the others say what sets them.
    chain = "".join(f'<li class="ae-st{" ae-st--off" if on is False else ""}">{switch(n, on) if on is not None else ic(g)}<span><b>{n}</b><small>{d}</small></span></li>'
                    for g, n, d, on in [("flag", "Plan", "not set: a goal on New task splits into tasks, and each starts here", None), ("bolt", "Build", "the skill fix, always", None), ("done", "Checks", "the repository's own CI", None),
                                        ("eye", "Review", "after the checks: the skill review, on a model from its pool, $0.30 at most", True), ("rerun", "Repair", "not set: it would go on in its session, and billing's keys rule one out", False), ("pr", "Land", "a person merges; a merge grant is on its Merging tab", None)])
    return f'<ul class="ae-sts">{chain}</ul>' + props([("Reviewed by", inp("review", "The review's skill") + why("a skill of the default branch, never the change's own")), ("A review at most", short("$0.30", "A review at most") + why("it carries this automation's model, venue and time limits; no packages, no keys, no forge token")),
                                                        ("Rounds a task", inp("3", "Rounds a task", "number") + why("1 to 5, for checks, conflicts and findings together. Then you say how the task ends"))])


def follow_body():
    stops = "".join(f"<li><b>{a}</b> {b}</li>" for a, b, _ in FOLLOW_STOPS)
    return (say("pi goes back to a pull request it opened that goes red or stops merging, then asks you once how the task ends.") +
            """<div class="tk__acts"><div class="seg" role="group" aria-label="Follow-ups"><label><input type="radio" name="follow" checked>On</label><label><input type="radio" name="follow">Shadow</label><label><input type="radio" name="follow">Off</label></div>
  <label class="wf-check"><input type="checkbox" checked> Failed checks</label><label class="wf-check"><input type="checkbox" checked> Merge conflicts</label></div>""" +
            props([("Rounds a task", inp("3", "Rounds a task", "number") + why("1 to 5. Checks, conflicts and a review&#39;s findings share them; then you say how the task ends.")), ("Each may cost, on OpenRouter", inp("$2.00", "Each may cost, on OpenRouter")), ("One task in all", inp("$6.00", "One task in all")), ("Its session", "kept, which follow-ups need")]) +
            fold("When it stops and comes to you", f'<ul class="ny__list">{stops}</ul>', sub="4 reasons"))


FOLLOW_HELP = ("Follow-ups", "On unless the project opts out, for an automation that keeps its session. On Azure DevOps they stay in shadow for now (#1660): they record what they would send, and start nothing.", "docs/follow-ups.md")
CHAIN_HELP = ("Its chain", "One straight line of jobs: a review runs once for each new commit, after its checks passed, so a red build buys none. What it finds goes back to the job as a follow-up.", "docs/workflows.md")
START_HELP = ("Starts when", "Each kind has its own fields, all of them drawn under Every kind. The form uses the words of the forge you choose: a merge request on GitLab, a work item's tag on Azure DevOps.", DOC_AUTO)


def asks_body():
    """How long a question's sandbox waits, and what it holds meanwhile (#1567)."""
    return props([
        ("While it waits for an answer", inp("4", "Hours its sandbox waits") + why("1 to 24. Its sandbox pauses when pi asks: it holds no slot, and it keeps its memory, its forge token and its keys until then. Empty ends the run at its question.")),
        ("One at a time with", inp("staging-stack, billing-turns", "Locks") + why("up to four names: every job that names the same lock runs one at a time, on any machine")),
        ("Given back while it waits", inp("billing-turns", "Given back while it waits") + why("the locks above that only make jobs take turns. A lock it keeps is freed after 15 minutes, with its sandbox closed."))])


def council_body():
    return '<ul class="setl ae-set">' + swrow("Stop and ask a person", "run.awaitInput") + "</ul>" + asks_body() + """<ul class="setl"><li class="setr"><span><b>billing&#39;s council looks first</b><small>it votes on this automation&#39;s requests with named choices before they reach you</small></span><button type="button" class="wf-sw wf-sw--on" role="switch" aria-checked="true" aria-label="The council looks first"></button></li></ul>""" + \
        note("Off: every request of this automation comes straight to you. What the council may decide is the project's, under its Settings.")


def get_body():
    return (props([("Secrets", f'<span>billing\'s bundle, {code("billing-test")}: 3 names</span>'), ("Extensions", "every staged package"), ("MCP servers", "none"), ("Tools", "pi's own, and what the packages bring")]) +
            say("<b>No write key for Stripe.</b> billing-test holds read keys only. A person adds one on Secrets, after a preview.", "", "fix") +
            say("<b>It keeps no session.</b> A project's keys and a kept session exclude each other, so it has no follow-ups either.") + acts(btn("Change what they get", "", "edit")))


def new_parts(ids=True, opened=False):
    """New automation's parts: (id, glyph, name, its line, its body, the ? of its card where it is drawn opened)."""
    return [
        ("p-wae-name", "edit", "Called", "Fix refund issues, on as soon as it is saved", name_body, ""),
        ("p-wae-start", "tag", "Starts when", f"an issue gets {code('pi:fix-refund')}, {EVERYWHERE}", start_body, START_HELP),
        ("p-wae-runs", "bolt", "Runs", "billing's skill fix, on a model from its pool, in podman on build3", runs_body, ""),
        ("p-wae-limits", "spend", "Limits", "$3.00 a run on OpenRouter, $30.00 at list price on a plan, 60 turns", limits_body, NOLIMIT_HELP),
        ("p-wae-chain", "chain", "Its chain", "a review after the checks, $0.30 at most. You merge", chain_body, CHAIN_HELP),
        ("p-wae-council", "fleet", "When it asks", "it waits up to 4 hours for an answer, and billing's council looks first", council_body, ""),
        ("p-wae-get", "box", "Its jobs get", "billing's bundle of 3 keys, every staged package, no MCP server", get_body, "")]


# ---------------------------------------------------------------- the Edit tab of one you have
def jobs_get_body():
    tools = lambda names, off=(): ticks("Tools", [(n, n not in off) for n in names])
    ext = ('<ul class="setl ae-set">' + swrow("Staged packages", "off writes packages: false, and none load, nor their tools and skills") +
           swrow("pi-lint 1.4.2", "staged on mini1 and mini2 · 2 tools, 1 prompt") +
           swrow("git-guard", "in mini1's overlay only") + "</ul>")
    mcp = ('<ul class="setl ae-set">' + swrow("sentry", "on mini1 and mini2") +
           swrow("linear", "on mini1 and mini2 · its key LINEAR_API_KEY reaches every job there", True, badge("attention", "Changed")) +
           swrow("docs", "on mini2 alone: turning it on would refuse jobs on mini1", False) + "</ul>")
    tool = (f'<h3 class="wf-h4">pi\'s own tools</h3>{tools(["read", "bash", "powershell", "edit", "write", "grep", "find", "ls"], ("bash",))}'
            f'<h3 class="wf-h4">From pi-lint</h3>{tools(["lint_file", "lint_fix"])}')
    return f'<h3 class="wf-h4">MCP servers</h3>{mcp}{tool}<h3 class="wf-h4">Extensions</h3>{ext}'


def edit_parts():
    """The Edit tab's parts: only those a person is changing are open."""
    p = line_part
    return [
        p("", "edit", "Called", "Fix frontend issues", props([("Name", inp("Fix frontend issues", "Name"))])),
        p("", "tag", "Starts when", f"an issue gets {code('pi:frontend')}, {EVERYWHERE}", props([("Labels, any of", inp("pi:frontend", "Labels"))])),
        p("", "bolt", "Runs", "the skill frontend-fix, on a model from its pool, on mini1 and mini2", props([("Skill", inp("frontend-fix", "Skill"))]) + weights_table()),
        p("p-wae-turns", "spend", "Limits", "$5.00 a run on OpenRouter, $20.00 at list price on a plan, no limit on turns", props([
            ("Dollars a run, on OpenRouter", limit("Dollars a run", "$5.00")), ("List price a run, on a plan", limit("List price a run", "$20.00")), ("Turns a run", limit("Turns a run", "", none=True, small="was 60"))]), open_=True, changed=True),
        p("", "chain", "Its chain", "a review after the checks, $0.30 at most. You merge", props([("Reviewed by", inp("review", "The review's skill"))])),
        p("p-wae-follow", "rerun", "Follow-ups", "on, for failed checks and conflicts: 3 rounds, $6.00 a task", follow_body()),
        p("", "fleet", "When it asks", "web's council looks first, in shadow", props([("web's council looks first", switch("The council looks first"))])),
        p("p-wae-jobs", "box", "Its jobs get", "sentry and linear, every staged package, no bash", jobs_get_body(), open_=True, changed=True),
        p("p-wae-knows", "info", "What it knows and proposes", "told what its project knows; proposes nothing; repairs no health target", knows_body())]


def knows_body():
    """What its jobs are told of their project, what they may propose for it, and whose health issues it repairs (#1316, #1317, #1328): a person's fields, each its own preview."""
    row = lambda name, small, control: f'<li class="setr"><span><b>{name}</b><small>{small}</small></span>{control}</li>'
    return ('<ul class="setl ae-set">' +
            row("Told what the project knows", "run.knowledge: its standing answers, as data. A review, a follow-up&#39;s draft, a council and a task on a folder are never told", switch("Told what the project knows", True)) +
            row("May propose notes", "run.proposeNotes: up to 3 a run; nothing reads one until a person adopts it. It needs a job image that has the tool", switch("May propose notes", False)) +
            row("May propose a view", "run.proposeViews: one a run, drawn by the console; it shows nothing until a person adopts it", switch("May propose a view", False)) + "</ul>" +
            props([("Repairs health targets of", inp("web", "The project whose health targets&#39; issues it repairs") + '<small class="ae-why">run.healthRepair: recorded, and nothing is started yet. Its own label is what starts it. Only an issue&#39;s label can have one.</small>')]) + acts(btn("Preview", "", "eye")))


def change_card():
    out = "\n".join(f"- {json.dumps(k)}: {html_text(json_text(v))}," for k, v in EDIT_OUT.items())
    add = "\n".join(f"+ {json.dumps(k)}: {html_text(json_text(v))}," for k, v in EDIT_IN.items())
    return wcard("The change", confirm("paid", "Change Fix frontend issues, row 2", [
        "MCP servers: linear on", "<b>This widens what its jobs reach:</b> they connect to mcp.example.com, with LINEAR_API_KEY by name",
        "Tools: bash off", "<b>This widens what a run may do:</b> turns go from 60 to no limit. Idle, a full plan, its limits and Stop still end one", "The machines that read this file use it from their next reload, for the jobs they queue after that. A running job is not touched",
        f"The 1 job in line, web#433, would be refused before it spends, as {code('trigger-skew')} (run.mcp). Run again starts it as the automation then is",
        "Audited as trigger-edit, with your name"], "Put Fix frontend issues back as it was", "Change Fix frontend issues",
        extra=fold("Its lines in the file", yaml_block(f'triggers.json on mini1, row 2, run\n<span class="ae-del">{out}</span>\n<span class="ae-add">{add}</span>', "The change to the file"), sub="2 out, 3 in")), id_="p-wae-change", sub="3 changes, one Confirm")


def edit_tab():
    bar = f'<div class="ae-bar">{sm("edit")}<span><b>3 changes, not written yet:</b> no limit on turns, linear on, bash off.</span>{btn("Preview the change", "primary", "eye")}{btn("Discard", "ghost")}</div>'
    it = parts_card("Fix frontend issues", edit_parts(), "p-wae-it", sub="only what you change is open", foot=bar,
                    help_=("What its jobs get", "A switch or a chip that is off leaves the thing out by name, on whichever machine has it. The repository's own extensions change in the repository; a new extension or version is staged under Settings > Updates first.", "docs/exclude-tools.md"))
    return part("The Edit tab of an automation you have", f"{ROW}/edit", auto_head("Edit") + cols2(it, change_card()) + cols2(settings_card(), trust_card()), sub="the same parts, filled in")


def edit_after():
    done = wcard("After Confirm", banner("ok", "done", "Changed Fix frontend issues", "Audit row 212, by ops. The next job gets it; Undo puts the 3 fields back as they were.", small=True) + acts(btn("Undo", "", "rerun")), id_="p-wae-done")
    err = ('<div class="field field--err"><label for="wae-turns">Turns a run</label><input class="input" id="wae-turns" value="0" aria-invalid="true" aria-describedby="wae-turns-e">'
           f'<span class="field__err" id="wae-turns-e">{sm("failed")}Refused: turns is a whole number of 1 or more, or No limit. Nothing was changed.</span></div>')
    refuse = wcard("What it refuses, and what it only says", err + wt([("You", False), ("What happens", False)], [
        ["change a page that is out of date", badge("refused", "Refused") + " this automation changed since the page drew it. Reload, and make the change again. Nothing was changed."],
        ["set a limit above the deployment's", badge("refused", "Refused") + " a limit can only lower the deployment's $10.00. Nothing was changed."],
        ["lower the limit under what a first call needs", badge("refused", "Refused") + " anthropic/claude-opus-5-5 needs at least $2.65 for a first call, above a limit of $2.00. Nothing was changed."],
        ["choose one that barely fits", badge("attention", "Said") + " it fits only the smallest first call, so most jobs would be refused. Confirm still works."],
        ["remove every tool that reaches a server", badge("refused", "Refused") + f" its jobs would be refused as {code('mcp-excluded')}. Nothing was changed."],
        ["turn on a server a machine lacks", badge("attention", "Said") + f" a job there is refused as {code('mcp-server-unknown')}, before it spends."],
        ["turn on one whose key no job gets", badge("attention", "Said") + f" its jobs would be refused as {code('mcp-secret-unmapped')}."],
        ["leave something out while a machine is older", badge("refused", "Refused") + " mini2 reads the file at version 19, and would run its jobs with it in. Upgrade mini2 first. Nothing was changed."],
        ["leave out a name no machine has", badge("refused", "Refused") + " no machine's doctor run names pi-linter, so it would keep nothing out. Nothing was changed."],
        ["keep a session where the project has keys", badge("attention", "Said") + f" its jobs would be refused as {code('secret-bundle-resume')}: leave the keys out, or keep no session."],
        ["choose a model your sign-in does not offer", badge("attention", "Said") + f" openai/gpt-6.2-mini is not offered by mini1's ChatGPT sign-in: a job that names it is refused as {code('auth-model-not-offered')}. It offers gpt-6.2-sol and gpt-6-luna."],
        ["write a file laid out by hand", badge("attention", "Said") + " the write lays the whole file out again. Undo puts the values back, not the layout."]], "wt--top") +
        note("A refusal stands under its field, as above. A run refused for its model names the model."), id_="p-wae-refuse")
    follow_on = wcard("Follow-ups: the preview, when only they change", confirm("paid", "Turn follow-ups on for Fix frontend issues", [
        "From shadow to on, for failed checks and merge conflicts, at most 3 rounds a task", "In shadow it would have sent 3 this week: 2 for failed checks, 1 for a conflict",
        "For pull requests looked at from now on. Audited as trigger-edit, with your name"], "Back to shadow", "Turn follow-ups on",
        extra='<p class="confirm__note">A follow-up goes on with the model its task drew. On OpenRouter each holds 1 job slot and up to $2.00 before its first token, in each dollar window that applies, at most $6.00 paid for 3 rounds a task; a start lost to a crash may cost that again. On a plan it bills nothing and counts against the plan, up to $20.00 at list price each.</p>'), id_="p-wae-follow-on")
    follow_open = wcard("Change follow-ups, opened", follow_body().replace('name="follow"', 'name="follow-o"'), help_=FOLLOW_HELP)
    return explain("After a press on the Edit tab, and what is refused", cols2(refuse, done + follow_open + follow_on)) + explain("Every field, on another automation", settings_states())


def nolimit_part():
    nolimit = wcard("No limit, in the Confirm", confirm("paid", "Save Fix refund issues with no limit on turns and dollars", [
        "Turns: no limit. A run goes on until it is done, idle for 15 minutes, or stopped. No stall limit and no time limit is set", "Dollars: no limit of its own. The deployment's $10.00 a run still applies (PI_MAX_COST_USD)",
        "On a plan its window still ends it: 5 hours on Claude Max, a month on Google AI Ultra", "No further run starts past the day's windows: 200 jobs, 40M tokens, $25.00",
        "<b>This widens what a run may spend.</b> An agent's proposal of it waits for a person",
        "Audited as trigger-add, with your name"], "Delete Fix refund issues", "Save for up to $10.00 a run"), id_="p-wae-nolimit", help_=NOLIMIT_HELP)
    more = wcard("Where No limit is refused, or keeps a number", tile_row(
        state_tile("fix", "No cap anywhere, and a dollar window", "Refused: a window must know what to hold, so every job would be refused before it spends. Set a limit here, or PI_MAX_COST_USD. Nothing was changed."),
        state_tile("fix", "0, or a word it does not know", "Refused: a limit is a number above 0, or No limit. Nothing was changed."),
        state_tile(None, "What keeps a number", "A review, a follow-up and an always-on automation keep 30 turns and their own caps, since nobody presses for those."),
        state_tile(None, "On a schedule", "Turns may have no limit there too. Set a stall limit beside it: with it off, only idle ends a run that gets nowhere. A lost run may be paid for again.")), id_="p-wae-nolimit-states")
    return explain("No limit, before it is saved", nolimit + more)


def autoedit_page():
    sentence = wcard("In a sentence", f"""<textarea class="wf-compose__t wf-box" rows="3" aria-label="The automation in a sentence">When an issue gets the label pi:fix-refund, fix it with billing&#39;s fix skill and open a pull request. Have the change reviewed.</textarea>
  <div class="tk__acts">{btn("Fill the fields", "", "comment")}<span class="muted">{pi_avatar("sm")} The Assistant filled 9 fields from it, 12s ago. $0.01 of its own day.</span></div>""", id_="p-wae-sentence",
                     help_=("In a sentence", "The Assistant reads the sentence and fills the fields below. They stay in step: change a field, and the sentence is written again from the fields, at no cost; change the sentence, and Fill the fields asks the Assistant. Nothing is saved until you press Save.", "docs/fleet-chat.md"))
    form = parts_card("Read it back", [line_part(i, g, t, s, b()) for i, g, t, s, b, _ in new_parts()], "p-wae-parts", sub="each part opens with Change")
    preview = f"""<aside class="wf-card wf-side2" id="p-wae-preview" data-panel aria-label="The change">
  <div class="wf-panel__top"><b>The change</b><span class="muted">triggers.json on mini1</span></div>
  {nexts([("plus", f"1 automation added, as row {NEW_ROW}", f"its label starts it {EVERYWHERE}; nothing else changes"), ("spend", "Each run may cost", "up to $3.00 on OpenRouter, held before it starts; on a plan, no dollars"), ("eye", "One review a commit", "after its checks, $0.30 at most"), ("key", "Its jobs hold 3 keys", "billing's bundle, which only reads. So it keeps no session and sends no follow-up"), ("audit", "Saved with your name", "Undo deletes it again")])}
  {fold("Its lines in the file", yaml_block(f'<span class="ae-add">{json_html(ENTRY_NEW, "+")}</span>', "Lines added to triggers.json"), sub="1 entry")}
  <div class="tk__acts">{btn("Cancel", "ghost")}{btn("Save automation", "primary", "done", sm=False)}</div>
</aside>"""
    tiles = two(wcard("May reach", say("Its jobs reach everyone's list and its project's. Save it first; hosts for this automation alone are added on its Edit tab or on Fleet > Network.") + acts(btn("Open Fleet > Network", "ghost", "chev-r")), id_="p-wae-reach"),
                wcard("Machine labels", say("Its jobs run on any machine that runs its venue. To keep them to some machines, save it, then name the labels a machine must hold on its Edit tab, under Image, skills folder, locks, labels.") + say("Held now: gpu (mini2), arch:arm64 (mini1, mini2)."), id_="p-wae-labels"))
    page = (head("New automation", "Say it in a sentence or fill it in; you see the change before it is saved.") +
            f'<div class="wf-cols wf-cols--task"><div class="wf-stack">{sentence}{form}</div><div class="wf-stack">{preview}</div></div>' + tiles)

    o = {t: wcard(f"{t}, opened" if t != "Its jobs get" else "Its jobs get, opened", b().replace('id="', 'id="o-'), help_=h) for _, _, t, _, b, h in new_parts()}
    lines = wcard("Its lines in the file, opened", yaml_block(f'<span class="ae-add">{json_html(ENTRY_NEW, "+")}</span>', "Lines added to triggers.json"), sub="under the words, folded")
    opened = cols2(o["Called"] + o["Starts when"] + o["Runs"] + o["When it asks"], o["Limits"] + o["Its chain"] + o["Its jobs get"] + lines)
    kinds = wcard("Starts when, for each kind", kind_forms(), id_="p-wae-kinds", sub="the form shows the one you choose")

    states = wcard("This page in its other states", tile_row(
        state_tile(None, "Nothing filled in yet", "Each part reads Not set, and Called, Starts when and Runs are open. Save waits for a kind, a label and a skill."),
        state_tile(None, "pi is reading the sentence", "The fields keep what they hold until it answers, for at most 30s. It fills only fields you did not touch since."),
        state_tile("fix", "The sentence says too little", "It names no skill of billing. The fields it could read are filled, and Runs is open, with Skill marked as yours to choose."),
        state_tile(None, "From a template", "The fields come from the starter, with its name above them. Its own page applies it whole."),
        state_tile(None, "The first GitHub automation", "It takes webhooks only after the receiver restarts, since it arms GitHub when it starts.", btn("Restart the receiver", "", "rerun")),
        state_tile("fix", "A forge that is not set up", "Azure DevOps is not connected here, so the choice leads to Connections.", btn("Open Connections", "", "chev-r")),
        state_tile(None, "A read-only console", "The page is not drawn. New automation and Edit are gone with it."),
        state_tile(None, "Saved", "The page moves to the automation, with the change, its audit row and Undo in view.")), id_="p-wae-states")
    paste = wcard("Or paste it as JSON", f'<textarea class="textarea input--code" rows="3" aria-label="An automation as JSON">{html_text(json.dumps(ENTRY_PASTE))}</textarea>' +
                  acts(btn("Read it into the fields", "", "edit")) + note("It fills the form; nothing is saved by it. What it cannot read stands under its field."), sub="from git, or a Delete", id_="p-wae-paste")
    off = wcard("In a sentence, with no Assistant", say("No Assistant is set up here, so fill in the fields below. Everything on this page works without one.") + acts(btn("Set up the Assistant", "", "comment")) +
                note("The fields start empty, and the sentence is written from them as they are filled."), id_="p-wae-sentence-off", sub="in place of the box")
    viewer = wcard("Who may", props([("A person", "every field here. A change that only stops new runs applies at once; any other needs Confirm"),
                                     ("A viewer", "no New automation. The Edit tab reads Settings: every field with its value, and nothing to change"),
                                     ("An agent token", "may propose a skill, venue, model, turns and the four run options. Anything else is refused as a person's"),
                                     ("The Assistant", "fills this form or opens a card you confirm; a field only a person sets is left for you")]), id_="p-wae-who")
    return wshell("Automations", ["Automations", "New automation"], page + edit_tab() +
                  part("Every kind, each at its own address", "/automation/triggers/new?starts=schedule", kinds + watch_forms() + learning_form(), sub="starts= forge, schedule, always, watch or learning", own=True) +
                  explain("Each part, opened", opened) + nolimit_part() + edit_after() + explain("Around the form", cols2(off + paste, viewer) + states))


CSS12 = """
.cd-part { margin-top: 18px; padding-top: 22px; border-top: 1.5px dashed var(--line-strong); }  /* the card's own: another tab, or its explanation, drawn under the first page */
.cd-part > .wf-stats .wf-stat { background: var(--surface); }
.cd-part__h { display: flex; align-items: baseline; gap: 6px 12px; flex-wrap: wrap; }
.cd-part__h h2 { font-size: 20px; line-height: 26px; font-weight: 800; }
.cd-part__h .code { background: none; padding: 0; color: var(--ink-muted); }
.cd-part__h > span:not(.code) { color: var(--ink-muted); font-size: 13px; }
.cd-part__h > .cd-part__own { margin-left: auto; padding: 2px 10px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink-muted); font-size: 12px; font-weight: 650; }
"""

# Issue #1359: the page this card draws, in the console.
B12A = ("**Built (#1359)**, at `/automation/triggers/<row>` with its Tasks and Merging tabs, light and dark, Copy the triggers file on a held schedule with it, and its chain's counts over 30 days by #1310, "
        "Review among them from a review of its own (`run.review`) or its grant's, reviewed, rejected and the same findings twice. Not yet in the console: "
        "What its jobs hold (#1311): the model key or a relay token, whose forge token, how many secrets, and what its last run held; what its agent guarantees is a tile that names #1320. Delivered beside what it paid by #1308. "
        "Its Edit tab is WorkAutomationEdit's.")
# Issue #1359 row 4: the History tab, in the console.
B12H = ("**Built (#1359)**, at `/automation/triggers/<row>/history`, light and dark, Fire now on another machine's schedule with it, "
        "and a deleted automation's lines pasted back on New automation. "
        "The form that changes what its jobs get is the Edit tab's Its jobs get, WorkAutomationEdit's.")
# Issue #1359 rows 5 and 6: New automation and the Edit tab, in the console, the watch and learning forms with them.
B12E = ("**Built (#1359)**, at `/automation/triggers/new`, each kind at its `?starts=`, and `/automation/triggers/<row>/edit`, light and dark. "
        "The watch form also changes a source at `?starts=watch&source=<id>` and a watch rule on its own Edit tab, and the learning form changes one at `?starts=learning&dispatcher=<id>`: that page is titled Change and its name, with no sentence, and a source's and a rule's form has its Delete. "
        "Its chain's review of its own (`run.review`) by #1310. Machine labels by #1321: Only on a machine with, on the Edit tab beside the locks, and the labels live machines hold on New automation. May reach by #1416: on the Edit tab, the hosts of this automation alone, each with Take off, and a box to allow more; on New automation, where to add them once it is saved. "
        "Drawn otherwise than here: Its chain, Follow-ups, When it asks and the image, skills folder, how long it waits for an answer and its locks are parts after the bar, each its own preview, and a Confirm of one reloads the tab, which says so; "
        "in Its chain, Repair is changed under Follow-ups and has no switch of its own, and under a merge grant the review reads only, set on the Merging tab; "
        "Starts when reads on the Edit tab, since another start is a new automation; the model's way is a list; on New, an empty list-price box is no limit, so it has no No limit of its own; "
        "At a plan's reserve reads only, set in the file as before; the pool has no On column, since the editor's read does not say which sign-in each candidate is on; "
        "and a draft fills a fresh form: what was typed before is not kept, and the sentence is not written again from the fields. "
        "The watch and learning forms stand as wide as the page, under Starts when, with the change under them; a source that sends is a choice in its heading, beside the three of From, since one of the four is always picked; "
        "an issue names its forge on a row of its own, under its repository; an investigation has its task, the job's whole prompt, which the file asks; "
        "a decision has its own dollar limit; each answer has its word, its certainty, when it is the answer and what it would do, in a fold the width of its part under the answers' line, Change its answers, and It would reads them back; "
        "one in steps names what it reads beside what wakes it, a step's turns and minutes are boxes, and one run's bounds are boxes on a line of their own; "
        "the shadow part says it starts nothing, without No other mode loads, since steps load beside it; a box whose empty means none has no example in it; "
        "and a source, a rule or a learning automation keeps its name on its own form, since its findings, its journal and its workflows are kept by it.")
HOW_TO_READ = ("The card draws the page first. Under a dashed line come its other tabs, each with its address, and then the card's own explanation: a part opened, a state, another automation, the page as another role reads it. "
               "Those are marked *For whoever builds it, not on the page*, and no page draws them together.\n\n")

README12 = {
    "WorkAutomation": rd("One automation. Its first screen says what it does, whether it is on and what needs you; then its chain, one line for the limits that apply to its jobs, its follow-ups and its merging. Its Tasks tab and its Merging tab follow.",
        HOW_TO_READ +
        "**What is on which tab.** Every choice a tab offers is a link with its own address, so it works with no script.\n"
        "| Tab | Address | Panels |\n|---|---|---|\n"
        "| Overview | `/automation/triggers/<row>`, as today | Needs you, Its chain, What applies to its jobs, beside them Follow-ups and Merging in short, and last the two tiles that wait |\n"
        "| Tasks | `/automation/triggers/<row>/tasks?show=open&as=lanes` | its tasks by lane, Needs you first |\n"
        "| Edit | `/automation/triggers/<row>/edit` | WorkAutomationEdit, with Every field and Who and what it trusts at its foot |\n"
        "| Merging | `/automation/triggers/<row>/merging` | the merge grant, its decisions, the stop, the floor, the branch |\n"
        "| History | `/automation/triggers/<row>/history` | WorkAutomationHistory, with Delete at its foot |\n\n"
        "- **The head**: its name, its sentence and a button that says **On** or **Off** beside its switch, which a keyboard reaches. A press on On stops new starts at once, with an Undo. A press on Off opens a preview: what starts it, what came meanwhile and is not caught up, and what a run may cost. Tasks in line still run; open questions, approvals and follow-ups go on. The head is drawn the same while it is off. After the sentence stands where it has run: a label automation on GitHub, GitLab or Forgejo names no repository, so its label starts it in every repository pi-dispatch is connected to.\n"
        "- **Needs you** (#1462): first, and only when something waits. The same item Home, the board and a task draw, filtered to this automation, as rows: the most urgent first, at most 3, then Its tasks. Here web#415's approval. Answering on any of them settles all.\n"
        "- **Its chain** (#1310): Plan, Build, Checks, Review, Repair, Land. Review runs after the checks pass, once for each new commit: the skill `review`, read only, on the automation's own model or pool with no packages, at most $0.30. Repair goes back to the checks. Each box says how it is set, and over 30 days how many passed it, how many went to a person and what was paid. A count that went to a person opens the Tasks tab with those tasks. **Inside Build** (#1355), folded: the steps the skill declares, read at the commit each job pins.\n"
        "- **A stage that is not set** is dashed and names the field that would set it: `run.review`, `run.followUp` with `run.resume`, `run.mergeGrant`. Drawn on a label automation with only its skill. On a schedule in a folder Checks, Review, Repair and Land need a repository; their boxes say so and name no field.\n"
        "- **What applies to its jobs** (#1325): one line while nothing holds one, *Nothing holds a job now*, with how many limits apply. Opened, every bound stands in the order the worker checks them, in seven groups: when it may run, slots, models, room on a machine, who must agree, where, and money last (the day's tokens, the job counts from the narrowest to everyone's, the dollars by day, week and month and by model, then one run). Each row leads to where it is changed. While a row would hold or refuse a job, the line says which, its group stands open with the row marked by a badge and its ground, and the rest is one closed fold, since it is checked again then. A row whose source did not answer reads Not known and is never read as free. The merge grant acts after a run, so it is no row. WorkEventCheck draws the same groups and rows for one event.\n"
        "- **Follow-ups** (#1309): as built, with the longer definition behind its ?. Put in shadow and Turn off apply at once, with an Undo, for they only stop new runs.\n"
        "- **Merging tab**: today's grant and its facts, the gate's decisions against yours, Stop all merging, the floor and the branch rules it stands on, both folded. After a press: the danger preview of Turn shadow off with the change to the file and what doctor says of each worker's merge identity; the banner that names who stopped merging, with Resume merging. A branch that asks for a code owner's review is not ready as a whole (`branch-not-ready`): every pull request is left to a person, not only those in one folder.\n"
        "- **On a schedule's page**: the banner when machines disagree on the triggers file, the machine that differs named, and Copy the triggers file with its preview; the same for a time zone; a schedule no machine serves; one another machine serves.\n"
        "- **Delivered, 30 days** (#1308): what its runs merged, first pass, no touch, reverted and no change beside what they paid, plan use apart, with the way to the runs behind them on Outcomes. **What its jobs hold** comes last (#1311): the model key or a relay token, whose forge token and how many secrets, by machine where they differ, and what its last run held; what its agent guarantees is a tile until #1320. **Classes, by what a change touches** (#1315) is on the Merging tab, as WorkMerging draws it; the Overview and History say one line a class.",
        ["p-wa1-you", "p-wa1-chain", "p-wa1-applies", "p-wa1-follow", "p-wa1-merge", "p-wa1-delivered", "p-wa1-hold", "p-wa1-tasks", "p-wa1-grant", "p-wa1-decisions", "p-wa1-stop", "p-wa1-branch", "p-wa1-floor", "p-wa1-classes", "p-wa1-off",
         "p-wa1-applies-held", "p-wa1-applies-refused", "p-wa1-applies-unread", "p-wa1-unset", "p-wa1-unset-folder", "p-wa1-grant-on", "p-wa1-stopped", "p-wa1-branch-unready", "p-wa1-held", "p-wa1-unserved", "p-wa1-viewer", "p-wa1-agent", "p-wa1-states"],
        "The automation's entry in the triggers file with the deployment's defaults; the requests that wait from its tasks and on it; its work records and their counts (#1309); the bounds the worker checks, as one ordered list (the queue, pause windows, scoped limits, models, room on a machine, gates, venues, images, branch rules, tokens, jobs, dollars); the merge grant, its journal and the stop every worker reads; the default branch's rules; doctor's merge identity per machine; each machine's triggers file fingerprint and time zone, and which machine serves a schedule's folder.",
        "A person opens an automation to ask three things: what does it do, is it on, does it need me. The first screen answers them and nothing else asks for attention. What applies follows the worker's order because the first row that holds is the one to change: the rows after it were never reached. Money comes last because a job that cannot run must not reserve any.\n\n"
        "**Who sees what.** An operator sees all of it. A viewer reads the same page without the buttons: every field with its value, also those only a person sets, its models with their rates, its secrets as a count and a folder by its last part; its instructions, a schedule's task and task titles are left out. An agent token reads ids, counts and closed words, may stop all merging and turn a run option off, and may ask for the fields `dispatch_trigger_edit` takes. It cannot set a merge grant, resume merging, or set what only a person sets.\n\n"
        "**Added on 15 Dec**, from the carry-over list: schedules held by a disagreement, a schedule no machine serves, the viewer's and the agent token's version, merge grant detail (#1359); What applies, complete, and the ? popover (#1325); a stage that is not set (#1310); the On and Off button. Run fields, file-only settings and the trust model are on the Edit tab.\n\n"
        "**Where a newer decision changed the old words.** The card said *When an issue in web gets the label*; a label rule names no repository (`run.repository` is refused there), so the sentence says the label and the tag says where it has run. What applies began with the job limit and the dollars; it now follows the worker. Review was drawn with no order; the owner accepted on 9 Dec that it runs after the checks (#1310). Machine labels are a row of What applies, beside Venue (#1321). Merging by risk class stood on the Overview; it is on the Merging tab (#1315), and the panel says what each class does now.", B12A),
    "WorkAutomationHistory": rd("An automation's History tab: the last 24 hours and its last runs, the jobs in line, how to start it, one line that says whether a machine differs in what its jobs get, and Delete. The same tab for a schedule has its hours and Fire now.",
        HOW_TO_READ +
        "The address is `/automation/triggers/<row>/history`.\n\n"
        "- **The last 24 hours and its last runs**: the day in numbers, then the runs that started in it, newest first, each with its task, how it stands, when it started and what it paid or which plan carried it. The numbers are the sum of the rows.\n"
        "- **In line**: what waits and why, the same jobs the Tasks tab draws there. **Start it on an issue**: a label automation starts when its label is added; New task makes one.\n"
        "- **What its jobs get, on each machine**: one line, *mini2 differs* and how, that opens the table. A row a kind (pi and the image, the model, the skill, extensions, MCP servers, tools, secrets, its sandbox): what the file says, each machine's own answer with its mark (the same, only here, or unknown), and in the last column what its newest run that kept a record had, the run named once in the column's head. Only machines that run its venue have a column. Under it: Change it, Ask each machine again, and Prepare a sandbox as this automation, which opens Sandboxes with it chosen. A machine that would refuse its jobs is said in the line, before the fold.\n"
        "- **Delete**: at the foot of this tab for every kind of automation, an always-on one too. No Undo. Its preview names the task in line it cancels, what finishes, the rows that move, and holds every line it deletes, to copy back; New automation takes them as JSON.\n"
        "- **The History tab of a schedule** (`p-wah-schedule`, `p-wah-fire-now`): its pattern, the machine that serves it, its next three fires, its health and stalls; Fire now with Run after, whose preview (`p-wah-fire-confirm`) says what it holds. They stand where Start it on an issue does; everything else is the same.\n"
        "- **In its other states**: the rows of What its jobs get in 11 states; a machine that would refuse (`p-wah-gets-refused`); the three words a job in line is refused with after a change, `trigger-skew`, `wait-skew` and `model-selection-policy-changed`; a schedule that is overdue or never fires again; one another machine serves, whose Fire now is a request with each state from sent to refused; a spent one-shot with Arm again, and a command with its active run and the one that waits; an automation with a merge grant, with one line a class and the way to its Merging tab (`p-wah-merge`, #1315).",
        ["p-wah-day", "p-wah-runs", "p-wah-line", "p-wah-fire", "p-wah-gets", "p-wah-delete", "p-wah-schedule", "p-wah-fire-now", "p-wah-gets-states", "p-wah-gets-refused", "p-wah-before", "p-wah-merge", "p-wah-delete-confirm", "p-wah-back", "p-wah-fire-confirm", "p-wah-health", "p-wah-elsewhere", "p-wah-other", "p-wah-viewer", "p-wah-agent", "p-wah-states"],
        "The runs matched to the automation and their spend, the queue, each machine's last doctor run (its loads, its skills, its servers), what its venue serves (a live transcript, messages, recovery, a shell), the loaded record of the newest run, the pickup gates read over the jobs in line, the scheduler and which machine serves the folder, the requests a worker takes, the merge gate's record of each class.",
        "What happened and what a job would get answer one question, \"why did it do that?\", so they share a tab. The second is one line until a person asks it. Delete sits at the foot because it is the last thing a person does here, and its lines are the only way back.\n\n"
        f"**Who sees what.** A viewer reads runs, outcomes, costs and each row of What its jobs get with its names, with no reason code, title or button; secrets are a count. An agent token reads ids, counts and a merge grant's mode. It may fire a schedule now within what a person gave it, and cancel a job; a later date and Arm again are a person's. It cannot set a grant, and ten fields are out of every dispatch tool's reach: {', '.join(f'`run.{k}`' for k in TOOL_PROOF[:-1])} and `run.{TOOL_PROOF[-1]}`.\n\n"
        "**Added on 15 Dec**, from the carry-over list: what its jobs get, the rest, with each machine's sandbox and Prepare a sandbox; refusal kinds before a change; agent tokens; Fire now and Run after on a schedule, also on another machine's.\n\n"
        "**Where a newer decision changed the old words.** This README said Delete had an Undo while the card said it had none. Decided on 15 Dec: none, and the preview holds the lines to copy back. Fire now stood on a label automation's page with a schedule's example beside it; it belongs to a schedule. Merging in short stood here too; it is on the Overview, with a tab of its own. The runs now agree with the story the other Work cards draw.", B12H),
    "WorkAutomationEdit": rd("New automation, and the Edit tab of one you have: the sentence, then every part as one line with Change, then the change in words with its lines of the file folded under them. Below: each part opened, every kind with its own fields, No limit said out loud, what is refused, and who may.",
        HOW_TO_READ +
        "The addresses are `/automation/triggers/new`, with `?starts=forge`, `schedule`, `always`, `watch` or `learning` for each kind, and `/automation/triggers/<row>/edit`.\n\n"
        "- **In a sentence**: the Assistant reads it and fills the fields below. They stay in step: change a field, and the sentence is written again from the fields, at no cost; change the sentence, and *Fill the fields* asks the Assistant again. A field a person changed since is never overwritten. Where no Assistant is set up, one line and a way to set it up stand in place of the box, and the form is filled in by hand.\n"
        "- **Read it back**: the seven parts, each one line with what it holds and Change, which opens it in place. Before anything is filled in, Called, Starts when and Runs are open; once they are filled, all are closed.\n"
        "- **Called** (`name`): optional. Without one, its skill and its row name it. **On** (`off`): off stops new starts at once, with an Undo; turning it on opens a preview.\n"
        f"- **Starts when**: on the forge, on a schedule, always on, watch something, or learning. A label rule on GitHub, GitLab or Forgejo names no repository: the form says it starts {EVERYWHERE}, and two automations need two labels. A Repository box shows on Azure DevOps, where a work item belongs to a project, and on a schedule that works in one; nowhere else. *Each kind* draws each one's fields: a label; a tag on a work item; a phrase, one per forge; a pull request in each forge's own words, with review states; a close with its number, every time or once; a schedule with its id, 5 or 6 field pattern, folder or repository, machine and task; always on; a watch source that sends or one that is read, with its rule and what it starts; and a learning automation, in shadow or step by step.\n"
        "- **Runs**: the skill and its declared steps; the model as one, in order or a pool with each weight and its share, by its whole provider and model; the venue, only those blessed here; the job image; the skills folder; whether it starts at a plan's reserve (`run.quotaReserve`); and the four run options. How many run at a time is the project's to say, so the form links to its Settings.\n"
        "- **Limits** (#1456): a limit on OpenRouter, at list price on a plan, and on turns, each with *No limit*, a word and never 0. On turns it applies to every automation, schedules included. On dollars it lifts this automation's own limit only: the deployment's `PI_MAX_COST_USD` still applies where one is set. A run with no cap at all is refused wherever a dollar window applies, so the preview refuses that. A review, a follow-up and an always-on automation keep 30 turns and their own caps. What still stops a run is listed, and the yellow Confirm names a plan's window, the day's windows, and the stall and time limits where they are set.\n"
        "- **Its chain** (#1310): Review and Repair are switched here. The review is the skill `review` at most $0.30, after the checks. It carries the automation's model or pool, its venue, image and time limits, and no packages, keys or forge token. **Change follow-ups** (#1309) is a part of its own on an automation that keeps a session, and **When it asks** (#1242) has the council's switch.\n"
        "- **What it knows and proposes** (#1316, #1317, #1328), on the Edit tab: whether its jobs are told what their project knows, may propose notes or a view, and whose health targets it repairs. Each is a person's, with its own preview; where one cannot be had its place says why.\n"
        "- **When it asks** (#1567) also says whether it may stop and ask, how many hours its sandbox then waits paused (`run.pauseHours`, 1 to 24, empty for none), its locks, and which of them it gives back while it waits (`whilePaused`). The preview says that the forge token and the keys stay in the container that long.\n"
        "- **Its jobs get**: the project's bundle of keys (`run.secretBundle`), extensions, MCP servers and tools. A project's keys and a kept session exclude each other (`secret-bundle-resume`), and follow-ups go on in a session, so Fix refund issues, which gets billing's keys, has neither, and nor has Fix billing issues.\n"
        "- **The change**: each change in words, each widening on its own line, when it takes effect, which job in line it refuses; then, folded, its lines in the file. A field that had a value is taken out and written again. Undo puts the fields back as they were.\n"
        "- **The Edit tab** draws the same parts filled in. Only those a person is changing are open, here Limits and Its jobs get, and a bar counts what is changed and not written yet, with Preview the change and Discard. At its foot, folded: **Every field**, set or not, with the deployment's default, and **Who and what it trusts**.\n"
        "- **What it refuses, and what it only says**: a page out of date, a limit above the deployment's, a first call that does not fit, the last way to a server removed, a name no machine has, an older machine; and what is said and can still be confirmed, a model your sign-in does not offer among them. Each refusal stands under its field and ends *Nothing was changed.*\n"
        "- **Every field, on another automation**: the two grants (`run.mayMerge`, `run.privateEndpoints`), a command a forge event starts, the fields only a schedule, a folder or a command has, and the page when the file does not load.",
        ["p-wae-sentence", "p-wae-parts", "p-wae-name", "p-wae-start", "p-wae-runs", "p-wae-limits", "p-wae-chain", "p-wae-council", "p-wae-get", "p-wae-preview", "p-wae-reach", "p-wae-labels", "p-wae-it", "p-wae-turns", "p-wae-follow", "p-wae-jobs", "p-wae-knows", "p-wae-change", "p-wae-settings", "p-wae-trust",
         "p-wae-kinds", "p-wae-watch", "p-wae-learn", "p-wae-nolimit", "p-wae-nolimit-states", "p-wae-refuse", "p-wae-done", "p-wae-follow-on", "p-wae-grants", "p-wae-local", "p-wae-elsewhere", "p-wae-broken", "p-wae-sentence-off", "p-wae-paste", "p-wae-who", "p-wae-states"],
        "The Assistant's draft of the fields, each forge's action words and which forges are set up, the skills a repository declares (#1355), the pools with their weights, the venues blessed here, each machine's loads, the triggers file writer with its refusals and its digest of the entry the page drew, the preview's count of jobs in line it would refuse, the audit log.",
        "It starts from a sentence, since that is what a person has, and ends with the change in words, since that is what they confirm; the file's own lines are one press further. One form draws one kind, so it never shows a field that does not apply.\n\n"
        "**Who sees what.** A person sets every field. The Assistant and an agent token may propose the skill, venue, model, turns and the four run options; a person confirms, and anything else is refused as a person's. A viewer has the tab as **Settings**: Every field and Who and what it trusts, with their values and nothing to change.\n\n"
        "**Added on 15 Dec**, from the carry-over list: editing one you have, changing what its jobs get, every kind and its fields, run fields and file-only settings, the trust model, a model a sign-in does not offer, learning and watch as forms, agent tokens, image, skills folder and pool weights (#1293); name and the switch; No limit (#1456). May reach by #1416, a card of its own on the Edit tab. Machine labels are a card of their own (#1321). Applying a starter has its own page, drawn with the starters.\n\n"
        "**Where a newer decision changed the old words.** The old editor sent a person to the file for the job limit, models, servers and more; all of them are controls here (#1293). It named turns *a turn budget* with a number always; a person may now choose No limit (#1456). The form had a Repository box on a label rule and a count of runs at a time; the file has neither.", B12E),
}

CARDS12 = [
    ("WorkAutomation", 6000, 1440, "One automation: what it does, is it on, what needs you; its tasks, its merge grant", "Fix frontend issues", automation_page),
    ("WorkAutomationHistory", 4000, 1440, "An automation's History: its runs, what its jobs get, Delete, a schedule's Fire now", "Fix frontend issues, History", autohistory_page),
    ("WorkAutomationEdit", 6000, 1440, "A new automation from a sentence, each part a line, and the change before it is saved", "New automation", autoedit_page),
]


def build(cards, readmes):
    """Each card is drawn from bundle.css alone, beside its dashed lines (CSS12), so what it shows the console can paste."""
    for name, h, w, subtitle, title, page in cards:
        body = page()
        if name in readmes:  # a card another one took over has no README left
            drawn, named = re.findall(r'id="(p-[a-z0-9-]+)" data-panel', body), re.findall(r"`(p-[a-z0-9-]+)`", readmes[name].split("**Panels.**")[1].split("\n")[0])
            assert sorted(drawn) == sorted(named), f"{name}: its README and its preview differ on {set(drawn) ^ set(named)}"
        write(name, card_marker(GROUP, h, w, subtitle), title, body, CSS12)
        readme(name, readmes.get(name))


if __name__ == "__main__":
    build(CARDS12, README12)
    print("work first, one automation's pages, written")
