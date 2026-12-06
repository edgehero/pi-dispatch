"""Starter setups and a simpler setup (#1193): someone new answers three questions, picks a ready-made setup for what
they do, chooses their own models for it, and ends with a deployment that does useful work.

A starter names roles, never a model: `strong` and `cheap`. Applying one asks which of the person's own models fills
each role, shows every file and entry it writes as one diff, and writes them with one Confirm. It never overwrites
anything of the same name, and Undo removes what it added and nothing else.

Setup starts with one model login, which opens the fleet chat (#1191); the chat asks the questions and applies the
starters with one approval, then stays beside every page.

Six cards:
- SetupLogin: one command, then a model login: an API key, Sign in with ChatGPT, or a Claude subscription.
- SetupChat: the fleet chat sets up the rest: what it is for, where the work lives, which model does what, and the
  starters, applied with one approval.
- SetupQuestions: the same questions as forms, for anyone who would rather not chat.
- StarterGallery: the starters, what each does, what a typical day costs, what it needs from you.
- StarterApply: Apply Marketing as one preview, a clash refused, and Undo.
- SetupReady: what is ready after the three questions, the one terminal step left, and the fleet chat beside it."""
from pulse import *
from gen_config2 import code, COMMON_CSS
from gen_fleet_chat import CSS as CHAT_CSS, me, held, it, tool, composer, chat_head, docked, with_chat_button

CAP = "5.00"          # assumed default day cap per starter
STRONG, CHEAP = "anthropic/claude-sonnet-5-5", "anthropic/claude-haiku-5-5"


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="st-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


STARTERS = [
    ("dev-light", "Development, light", "git", "first",
     ["Fix an issue labelled pi:fix", "Answer @pi in comments", "Tidy every night"],
     "$1 to $3", "A forge repository", False),
    ("marketing", "Marketing", "comment", "first",
     ["Draft a post from an issue labelled pi:draft", "Each week, draft release notes and a newsletter from what merged",
      "A resident page with the drafts waiting; it asks before anything is final"],
     "$1 to $2", "A forge repository for drafts. Optional: your social or mail tool as an MCP server", False),
    ("sales", "Sales", "flag", "first",
     ["Research notes from an issue per lead", "Follow-up email drafts", "A weekly pipeline summary on a resident page; nothing is sent"],
     "$1 to $2", "A forge repository with an issue per lead. Optional: your CRM as an MCP server", False),
    ("dev-team", "Development, team", "fleet", "later",
     ["The light set", "A check on every pull request", "A resident that sorts new issues", "Approval before a pull request opens"],
     "$4 to $10", "A forge repository", False),
    ("support", "Support", "parked", "later", ["Answer questions in a support repository", "Sort and label new issues", "Hand anything unsure to a person"],
     "$1 to $4", "A support repository", False),
    ("docs", "Documentation", "skill", "later", ["After each merge, check the docs still say what the code does, and open a fix"],
     "$1 to $3", "A forge repository", False),
    ("research", "Research", "search", "later", ["A nightly digest of the sources you list, on a resident page"],
     "under $1", "The sources you list", False),
]


# ---------------------------------------------------------------- SetupQuestions
def qhead(n, title, state, answer=""):
    tone, glyph, word = {"done": ("ok", "done", "Answered"), "now": ("running", "edit", "Now"), "next": ("idle", "clock", "Next")}[state]
    a = f'<span class="st-q__a">{answer}</span>' if answer else ""
    return f'<p class="st-q__h"><span class="st-n tone-{tone}">{n}</span><b>{title}</b><span class="chip tone-{tone}">{sm(glyph)}{word}</span>{a}</p>'


def q_for():
    picks = "".join(f'<span class="st-pick{" st-pick--on" if on else ""}">{sm("done") if on else ""}{n}</span>'
                    for n, on in [("Development, light", True), ("Marketing", True), ("Sales", False), ("None for now", False)])
    return f'<li class="st-q st-q--done">{qhead(1, "What is it for?", "done")}<div class="st-picks">{picks}</div></li>'


def q_models():
    signed = f'<p class="st-small">{sm("done")} Signed in with an Anthropic API key, checked at 15:01. <a class="link" href="#">Change</a></p>'
    roles = f"""<p class="st-sub">Your two starters use two roles. Pick a model for each from that login:</p>
<div class="st-roles">
  <div class="st-role"><b class="code">strong</b><span>fixes, weekly notes</span><select class="select" aria-label="strong"><option>{STRONG}</option></select></div>
  <div class="st-role"><b class="code">cheap</b><span>tidy, @pi answers, drafts</span><select class="select" aria-label="cheap"><option>{CHEAP}</option></select></div>
</div>
<div class="st-act">{btn("Continue", "primary", sm=False)}</div>"""
    return f'<li class="st-q st-q--now">{qhead(2, "Which model does what?", "now")}{signed}{roles}</li>'


def q_where():
    return (f'<li class="st-q">{qhead(3, "Where does your work live?", "next")}'
            '<p class="st-small">A forge (GitHub, GitLab, Forgejo, Azure DevOps), or a folder on this computer.</p></li>')


def setup_questions():
    main = card("Three questions", f'<ol class="st-qs">{q_for()}{q_models()}{q_where()}</ol>', sub="as the setup chat asks them", id_="p-setup-questions")
    done = card("Already done", '<ul class="st-done">' + "".join(
        f'<li>{line("ok", "done", t)}</li>' for t in ["Deployment found", "Queue reachable", "You are signed in as an operator", "Worker started on build3", "Egress proxy running"]) + "</ul>",
        sub="by the one command", id_="p-setup-done")
    chat = card("Fleet chat", '<p class="st-small">The setup chat asks these same questions, and can say what each one is for. Your answers here show there too.</p>'
                f'<div class="st-act">{btn("Back to the chat", "", "comment")}</div>', id_="p-setup-chat")
    inner = f'<div class="cols"><div class="stack">{main}</div><div class="stack">{done}{chat}</div></div>'
    return shell("Overview", inner, "Set up without the chat", sub="The setup chat&#39;s questions, as forms. You signed in to a model already.", parked=0)


# ---------------------------------------------------------------- SetupLogin
DONE = ["Deployment found", "Queue reachable", "You are signed in as an operator", "Worker started on build3", "Egress proxy running"]


def done_card():
    return card("Already done", '<ul class="st-done">' + "".join(f'<li>{line("ok", "done", t)}</li>' for t in DONE) + "</ul>",
                sub="by the one command", id_="p-setup-done")


def setup_login():
    key = f"""<div class="st-form">
  <div class="field"><label for="sl-prov">Provider</label><select id="sl-prov" class="select"><option>Anthropic</option><option>OpenAI</option><option>OpenRouter</option><option>Gemini</option><option>DeepSeek</option></select></div>
  <div class="field st-grow"><label for="sl-key">API key</label><input id="sl-key" class="input input--code" type="password" value="sk-ant-xxxxxxxxxxxxxxxxxxxx"></div>
</div>
<div class="st-act">{btn("Check it and open the chat", "primary", sm=False)}<span class="st-small">One call checks it, under a cent.</span></div>
<p class="st-small">{sm('shield')} Saved write-only on build3: never shown again, and never in a chat.</p>"""
    opts = [
        ("key", "API key", "Anthropic, OpenAI, OpenRouter, Gemini or DeepSeek.", key, True),
        ("chatgpt", "Sign in with ChatGPT", "Your ChatGPT plan. OpenAI&#39;s sign-in opens in a new tab; the login lands on build3, and this page never sees a token.",
         btn("Sign in with ChatGPT", "", "globe") + f'<p class="st-small">Browser on another computer? First run {code("ssh -L 1455:127.0.0.1:1455 build3")} there.</p>', False),
        ("claude", "Claude subscription", "Through the claude-oauth extension. Check Anthropic&#39;s terms for your plan first.",
         '<a class="link" href="#">How to set it up</a>', False),
    ]
    tiles = "".join(f"""<li class="sl-opt{' sl-opt--on' if on else ''}"><label class="sl-opt__h"><input type="radio" name="sl-kind"{' checked' if on else ''}><b>{t}</b></label>
  <p class="st-small">{d}</p><div class="sl-opt__b">{body}</div></li>""" for k, t, d, body, on in opts)
    main = card("Sign in to a model", f'<ul class="sl-opts">{tiles}</ul>', sub="step 1 of 2: the chat needs a model to help", id_="p-setup-login")
    nxt = card("Then the setup chat", '<p class="st-small">Once a model answers, the fleet chat opens here and sets up the rest with you:</p><ol class="sl-next">'
               "<li>What you will use it for</li><li>Where your work lives</li><li>Which model does what</li><li>Your starters, applied with one approval</li></ol>"
               '<p class="st-small">Rather use forms? <a class="link" href="#">Set up without the chat</a></p>', id_="p-setup-next-chat")
    inner = f'<div class="cols"><div class="stack">{main}</div><div class="stack">{done_card()}{nxt}</div></div>'
    return shell("Overview", inner, "Set up pi-dispatch", sub="Sign in to a model first. Then the fleet chat sets up the rest with you.", parked=0)


# ---------------------------------------------------------------- SetupChat
def ask(question, options, picked, answered, multi=False):
    bs = "".join(f'<button class="fc-sug{" fc-sug--on" if o in picked else ""}" type="button">{(sm("done") + " ") if (multi and o in picked) else ""}{o}</button>' for o in options)
    return f'<div class="fc-ask-w"><p class="fc-ask-w__q">{question}</p><div class="fc-sugs">{bs}</div><p class="fc-spent">{answered}</p></div>'


def roles_form():
    return f"""<div class="fc-ask-w"><p class="fc-ask-w__q">Which model does what?</p>
<div class="st-roles">
  <div class="st-role"><b class="code">strong</b><span>fixes, weekly notes</span><select class="select" aria-label="strong"><option>{STRONG}</option></select></div>
  <div class="st-role"><b class="code">cheap</b><span>tidy, @pi answers, drafts</span><select class="select" aria-label="cheap"><option>{CHEAP}</option></select></div>
</div><p class="fc-spent">You kept both</p></div>"""


APPLY = confirm("paid", "Apply Development, light and Marketing", [
    f"<span class=\"fc-ask\">{sm('box')}<span>Asked by the <b>fleet chat</b>, from your answers above.</span></span>",
    "<b>5 triggers, 4 flows and the drafts resident</b>, in 2 projects with a day cap of <b>$5.00</b> each. <a class=\"link\" href=\"#\">Show every file</a>",
    f"Roles: strong is {code(STRONG)}, cheap is {code(CHEAP)}, from your Anthropic key.",
    "Nothing of the same name exists, so nothing is overwritten. Flows go into the global overlay; no repository changes.",
    "It can spend from tonight&#39;s 03:00 UTC tidy. Audited as <b>starter-apply</b>, twice.",
], "Undo both starters", "Apply both")

SETUP_STEPS = [
    ("ok", "done", "Model login", "Anthropic API key, checked 15:01"),
    ("ok", "done", "What it is for", "Development, light; Marketing"),
    ("ok", "done", "Where your work lives", "GitHub: acme/site, acme/api"),
    ("ok", "done", "Which model does what", "strong and cheap, from your key"),
    ("attention", "hourglass", "Starters", "waiting for your approval"),
    ("idle", "terminal", "GitHub events", "one terminal step, after"),
]


def setup_chat():
    convo = "".join([
        it("<p>Hi, I&#39;m the fleet chat, on the Anthropic key you just added. Three questions, then pi-dispatch is ready.</p>", "15:02", "$0.002 · 1 tool call",
           after=ask("What will you use it for? Pick any.", ["Development, light", "Marketing", "Sales", "Not sure: tell me more"],
                     {"Development, light", "Marketing"}, "You picked Development, light and Marketing", multi=True)),
        it("<p>Both work on a forge repository.</p>", "15:03", "$0.003 · 2 tool calls",
           tool("Checked GitHub", "setup_forge_check"),
           after=ask("Where does your work live?", ["GitHub", "GitLab", "Forgejo", "Azure DevOps", "A folder on this computer"], {"GitHub"}, "You picked GitHub")
           + f'<p class="st-small">GitHub needed the pi-dispatch app: Create the GitHub App opened GitHub, and you approved it there.</p><p>{line("ok", "done", "Connected: acme/site and acme/api.")}</p>'),
        it("<p>Your key reaches 6 Anthropic models. For the two roles your starters use, I suggest:</p>", "15:06", "$0.003 · 2 tool calls",
           tool("Read your models", "dispatch_models"), after=roles_form()),
        it("", "15:07", "$0.002 · 1 tool call", tool("Apply 2 starters", "starter_apply", "wait"),
           after=f'<div class="fc-appr"><p class="fc-appr__h">{sm("hourglass")}Needs your approval</p>{APPLY}</div>'),
    ])
    chat = card("Setup", f'<ol class="fc-thread">{convo}</ol>{composer("", compact=True).replace("Ask about the fleet, or what to set up", "Ask anything about the setup")}',
                sub="with the fleet chat", id_="p-setup-chatflow")
    steps = "".join(f'<li class="st-r tone-{t}">{line(t, g, f"<b>{n}</b>")}<span>{w}</span></li>' for t, g, n, w in SETUP_STEPS)
    prog = card("Progress", f'<ul class="st-ready">{steps}</ul><p class="st-small">Rather use forms? <a class="link" href="#">Set up without the chat</a></p>',
                sub="4 of 6", id_="p-setup-progress")
    inner = f'<div class="cols sc-cols"><div class="stack">{chat}</div><div class="stack">{prog}{done_card()}</div></div>'
    return with_chat_button(shell("Overview", inner, "Set up pi-dispatch", sub="With the fleet chat, on the model you signed in with.", parked=0), on=True)


# ---------------------------------------------------------------- StarterGallery
def starter_card(key, name, icon, when, does, cost, needs, applied):
    tagc = '<span class="chip tone-running">First</span>' if when == "first" else '<span class="chip">Later</span>'
    st = line("ok", "done", "Applied") if key == "dev-light" else ""
    lis = "".join(f"<li>{d}</li>" for d in does)
    act = btn("Undo", "ghost") if key == "dev-light" else btn("Preview", "primary" if key == "marketing" else "")
    return f"""<li class="st-card{' st-card--later' if when == 'later' else ''}">
  <p class="st-card__h"><span class="tile tile--sm">{ic(icon)}</span><b>{name}</b>{tagc}{st}</p>
  <ul class="st-does">{lis}</ul>
  <dl class="st-meta"><div><dt>A typical day</dt><dd>{cost}</dd></div><div><dt>Needs</dt><dd>{needs}</dd></div><div><dt>Roles</dt><dd>{code('strong')} {code('cheap')}</dd></div></dl>
  <div class="st-card__a">{act}<a class="link" href="#">Its README</a></div>
</li>"""


def gallery():
    first = "".join(starter_card(*s) for s in STARTERS if s[3] == "first")
    later = "".join(starter_card(*s) for s in STARTERS if s[3] == "later")
    body = (f'<p class="st-lead">A starter adds triggers, flows, a resident, a project and its day cap at once, using the models you choose for its two roles. It ships with no outside tool wired in: it drafts, and a person sends.</p>'
            f'<h3 class="st-h">First</h3><ul class="st-cards">{first}</ul><h3 class="st-h">Later</h3><ul class="st-cards">{later}</ul>')
    applied = card("Applied here", '<ul class="rows">' + f'<li class="rowpill">{sm("done")}<b>Development, light</b><span>applied 2 Dec, from this release</span><span class="rowpill__act">{btn("Undo", "ghost")}</span></li>' + '</ul>', sub="1 starter", id_="p-starters-applied")
    outside = card("From a folder or GitHub", '<p class="st-small">A starter from outside this release: a folder on this computer, or a GitHub repository at one full commit. Its preview shows every file it would write.</p>' + cmd("github:acme/starters@4f21a9e0d3b7c6e5a10b2c8d9e7f6a5b4c3d2e1f"), id_="p-starters-outside")
    inner = applied + card("Starters", body, sub="each sets up one kind of work in one Confirm", id_="p-starters-gallery") + outside
    return shell("Automation", automation_tabs("Starters") + inner, "Starters", sub="Ready-made setups for what you do, applied with your own models.")


# ---------------------------------------------------------------- StarterApply
DIFF_TRIG = [("ctx", '"modelRoles": {'),
             ("add", f'  "marketing": {{ "strong": "{STRONG}", "cheap": "{CHEAP}" }},'),
             ("ctx", '  ...'), ("ctx", '},'), ("ctx", '"triggers": ['),
             ("add", '  { "on": { "type": "label", "label": "pi:draft" },'),
             ("add", '    "run": { "kind": "github", "flow": "draft-post", "model": "role:cheap" } },'),
             ("add", '  { "on": { "type": "cron", "name": "weekly-notes", "schedule": "0 6 * * 1" },'),
             ("add", '    "run": { "kind": "github", "flow": "weekly-notes", "model": "role:strong" } },'),
             ("ctx", '  ...'), ("ctx", '],'), ("ctx", '"residents": {'),
             ("add", '  "drafts": { "purpose": "Keeps the drafts waiting and asks before any is final", "models": ["role:cheap"], "dayHoldUsd": "1.00", ... },'),
             ("ctx", '}')]
DIFF_PROJ = [("ctx", '"projects": ['), ("add", '  { "id": "marketing", "members": ["github:acme/site"] },'), ("ctx", '  ...')]
DIFF_LIM = [("ctx", '"limits": ['), ("add", f'  {{ "scope": "project:marketing", "dayUsd": {CAP.split(".")[0]} }},'), ("ctx", '  ...')]
FLOWS = [("draft-post", 38), ("weekly-notes", 52), ("drafts-page", 41)]


def apply_page():
    files = (diff("triggers.json: 2 triggers, 1 resident, 2 roles", DIFF_TRIG)
             + '<div class="st-gap"></div>' + diff("projects.json: 1 project", DIFF_PROJ)
             + '<div class="st-gap"></div>' + diff("scoped-limits.json: its day cap", DIFF_LIM)
             + '<ul class="rows st-flows">' + "".join(f'<li class="rowpill">{sm("skill")}<span class="code">starters/marketing/skills/{n}/SKILL.md</span><span>new, {l} lines</span></li>' for n, l in FLOWS) + "</ul>")
    form = f"""<div class="st-form">
  <div class="field"><label for="st-cap">Day cap for marketing</label><input id="st-cap" class="input input--code" value="{CAP}"></div>
  <div class="field st-grow"><label for="st-repo">Its repository</label><input id="st-repo" class="input input--code" value="github:acme/site"></div>
</div>"""
    pv = confirm("paid", "Apply Marketing", [
        f"<b>Writes 3 files and adds 3 flows</b>, all shown here: 2 triggers, the <b>drafts</b> resident, the project <b>marketing</b> with a day cap of <b>${CAP}</b>, and its two roles: strong is {code(STRONG)}, cheap is {code(CHEAP)}.",
        "The flows go into starters/marketing/skills on this computer, named by each trigger's skillsDir, so no repository changes.",
        "Nothing of the same name exists, so nothing is overwritten.",
        f"It can spend from its first trigger: a label pi:draft on acme/site, or Monday 06:00 UTC. At most ${CAP} a day.",
        "Nothing is sent or posted anywhere: it drafts, and a person answers before anything is final.",
        "Audited as <b>starter-apply</b>.",
    ], "Undo Marketing: removes what it added, and nothing else", "Apply Marketing")
    readme = card("Marketing drafts", '<p>For a founder or a small team who knows what to say and has no time to write it five ways. It drafts; you read, change and send.</p><h4 class="st-h">A typical day</h4><p>About $0.50 a day on API keys at list price. An empty inbox costs one short look at the folder.</p><h4 class="st-h">What to connect</h4><p>Buffer, LinkedIn or X: not part of this release, nothing is posted for you.</p>', sub="its README", id_="p-starter-readme")
    parts = card("What it sets up", '<ul class="rows">' + "".join(f'<li class="rowpill"><span class="code">{k}</span><span>{w}</span><span>{r}</span></li>' for k, w, r in [("repurpose", "hourly on weekdays", "explorer"), ("release-post", "Thursdays", "strong"), ("newsletter", "first Friday", "strong"), ("editor", "a desk, all day", "cheap")]) + '</ul>', id_="p-starter-parts")
    apply = card("Apply it", form + f'<div class="st-pv">{files}{pv}</div>', sub="preview open", id_="p-starter-apply")
    flist = card("Its files", '<ul class="rows st-flows">' + "".join(f'<li class="rowpill">{sm("skill")}<span class="code">starters/marketing/skills/{n}/SKILL.md</span><span>{l} lines</span></li>' for n, l in FLOWS) + '</ul>', id_="p-starter-files")
    left, right = readme, parts + apply + flist
    inner = f'<div class="cols st-two"><div class="stack">{left}</div><div class="stack">{right}</div></div>'
    return shell("Automation", inner, "Apply Marketing", sub="One preview of everything it writes, then one Confirm.", back="Starters")


# ---------------------------------------------------------------- SetupReady
READY = [
    ("ok", "done", "Deployment, queue and sign-in", "build3"),
    ("ok", "done", "Worker and egress proxy", "running on build3"),
    ("ok", "done", "Models", f"Anthropic key checked; strong is {code(STRONG)}, cheap is {code(CHEAP)}"),
    ("ok", "done", "Development, light", "3 triggers, 1 flow, day cap $5.00"),
    ("ok", "done", "Marketing", "2 triggers, 3 flows, the drafts resident, day cap $5.00"),
    ("attention", "terminal", "GitHub events", "One step left in a terminal: see below"),
]


def setup_ready():
    lis = "".join(f'<li class="st-r tone-{t}">{line(t, g, f"<b>{n}</b>")}<span>{w}</span></li>' for t, g, n, w in READY)
    term = (f'<div class="st-term"><p><b>Why a terminal:</b> GitHub cannot reach this computer to send events, so the worker reads them by polling instead. Turning that on writes a service on build3, which the browser cannot do.</p>'
            + cmd("pi-dispatch setup github --no-webhook") + '<p class="st-small">Until then, the nightly tidy and the weekly notes run; label and comment triggers wait.</p></div>')
    main = card("Ready", f'<ul class="st-ready">{lis}</ul>{term}', sub="5 of 6", id_="p-setup-ready-list")
    nxt = card("What happens next", '<ul class="st-next">' + "".join(f"<li>{t}</li>" for t in [
        "Tonight at 03:00 UTC: the first tidy.", "Monday 06:00 UTC: the first weekly notes, as a draft.",
        "Once GitHub events are on, label an issue <span class=\"code\">pi:fix</span> or <span class=\"code\">pi:draft</span> to start one."]) + "</ul>", id_="p-setup-next")
    convo = "".join([
        me("what does the drafts resident do?", "15:12"),
        it("<p>It keeps the marketing drafts waiting on its page, and asks you before any is final. It sends nothing.</p>", "15:12", "$0.002 · 1 tool call",
           tool("Read resident drafts", "dispatch_residents", link="drafts")),
        me("set up sales too", "15:13"),
        it("<p>Sales uses the same two roles, so nothing new to choose.</p>", "15:13", "$0.002 · 1 tool call",
           tool("Preview Apply Sales", "starter_apply", "wait"), after=f'<span class="st-chip">{sm("spend")}Waiting for your approval: Apply Sales</span>'),
        held("15:14"),
    ])
    aside = f"""<aside class="fc-side" aria-label="Fleet chat" id="p-setup-chat" data-panel>
  {chat_head("the setup conversation, beside every page", "Sidebar")}
  <ol class="fc-thread fc-scroll">{convo}</ol>
  {composer("Setup", compact=True)}
</aside>"""
    page = docked("Overview", f'<div class="stack">{main}{nxt}</div>', "pi-dispatch is ready", aside, sub="Two starters applied with your models. One step needs a terminal.")
    # On a phone this page comes first and the chat follows it, rather than the chat alone.
    return with_chat_button(page.replace('class="fc-dock"', 'class="fc-dock fc-dock--stack"', 1), on=True)


CSS = CHAT_CSS + """
.sl-opts { display: grid; gap: 10px; }
.sl-opt { display: grid; gap: 6px; padding: 14px 16px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line); }
.sl-opt--on { box-shadow: inset 0 0 0 2px var(--primary); }
.sl-opt__h { display: flex; align-items: center; gap: 10px; font-size: 15px; cursor: pointer; }
.sl-opt__h input { width: 16px; height: 16px; accent-color: var(--primary); }
.sl-opt .st-small { margin-top: 0; }
.sl-opt:not(.sl-opt--on) .sl-opt__b .st-small { margin-top: 6px; }
.sl-opt .code { white-space: normal; overflow-wrap: anywhere; }
.sl-next { display: grid; gap: 6px; margin: 10px 0 4px; padding-left: 20px; list-style: decimal; font-size: 13.5px; line-height: 20px; }
.sc-cols { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr); }
.st-warn { display: flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.st-warn .ic { margin-top: 3px; flex: none; }
.st-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.st-st .ic { margin-top: 2px; flex: none; }
.st-st > span { min-width: 0; overflow-wrap: anywhere; }
.st-st b { color: var(--ink); }
.st-small { margin-top: 8px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.st-small .ic { vertical-align: -2px; }
.st-sub { margin: 16px 0 8px; font-size: 13px; font-weight: 650; }
.st-lead { font-size: 14px; line-height: 21px; color: var(--ink-muted); max-width: 820px; }
.st-qs { display: grid; gap: 12px; }
.st-q { padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); }
.st-q--now { background: var(--surface); box-shadow: inset 0 0 0 2px var(--primary); }
.st-q__h { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; font-size: 15px; }
.st-q__h .chip { font-size: 11.5px; }
.st-n { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--tone-tint, var(--surface-3)); color: var(--tone-ink, var(--ink)); font-size: 12px; font-weight: 800; }
.st-picks { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
.st-pick { display: inline-flex; align-items: center; gap: 4px; padding: 4px 12px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 13px; color: var(--ink-muted); }
.st-pick--on { background: var(--ink); color: var(--surface); box-shadow: none; }
.st-form { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 12px; }
.st-form .field { min-width: 160px; }
.st-grow { flex: 1; min-width: min(240px, 100%) !important; }
.st-form .input, .st-form .select { width: 100%; min-width: 0; }
.st-roles { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.st-role { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12.5px; color: var(--ink-muted); }
.st-role b { color: var(--ink); font-size: 13px; }
.st-role .select { width: 100%; min-width: 0; margin-top: 4px; }
.st-act { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-top: 14px; }
.st-act .st-small { margin-top: 0; }
.st-done, .st-next { display: grid; gap: 8px; font-size: 13px; }
.st-next { padding-left: 18px; list-style: disc; line-height: 20px; }
.st-h { margin: var(--space-5) 0 10px; font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--ink-muted); }
.st-cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px; }
.st-card { display: grid; grid-template-rows: auto 1fr auto auto; gap: 10px; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); min-width: 0; }
.st-card--later { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.st-card__h { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 8px; font-size: 15px; }
.st-does { display: grid; align-content: start; gap: 4px; padding-left: 18px; list-style: disc; font-size: 13px; line-height: 19px; }
.st-meta { display: grid; gap: 4px; font-size: 12.5px; }
.st-meta div { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 8px; }
.st-meta dt { color: var(--ink-muted); }
.st-card__a { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.st-two { grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); }
.st-gap { height: 12px; }
.st-pv { margin-top: 12px; }
.st-flows { margin-top: 12px; }
.st-flows .rowpill { flex-wrap: wrap; border-radius: var(--radius-md); }
.st-flows .code { white-space: normal; overflow-wrap: anywhere; }
.diff__b > span { white-space: pre-wrap; overflow-wrap: anywhere; }
.st-ready { display: grid; gap: 6px; }
.st-r { display: grid; grid-template-columns: minmax(0, 250px) minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.st-r.tone-attention { background: var(--attention-tint); }
.st-r .code, .confirm__list .code, .banner .code { white-space: normal; overflow-wrap: anywhere; }
.st-term { display: grid; gap: 8px; margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--line); font-size: 13px; line-height: 19px; }
.st-chat { display: grid; gap: 10px; font-size: 13.5px; line-height: 20px; }
.st-me { justify-self: end; max-width: 85%; padding: 8px 12px; border-radius: 14px 14px 4px 14px; background: var(--surface-2); }
.st-it { max-width: 92%; }
.st-it--warn { display: flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.st-it--warn .ic { margin-top: 3px; flex: none; }
.st-chip { display: inline-flex; align-items: center; gap: 6px; margin-top: 6px; padding: 6px 12px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--attention-ink); font-weight: 650; }
@media (max-width: 1100px) { .st-two, .sc-cols { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .st-roles { grid-template-columns: minmax(0, 1fr); }
  .st-cards { grid-template-columns: minmax(0, 1fr); }
  .st-r { grid-template-columns: minmax(0, 1fr); }
  .fc-dock--stack .fc-dock__page { display: block; }
  .fc-dock--stack .fc-side { margin-top: var(--space-4); }
}
"""

DECIDED = """**Decided** (Rob, 2 Dec): setup starts with one model login, which opens the fleet chat. The chat leads the setup, and stays afterwards for questions and setups. The chat is the AI SDK with the pi harness under it (#1191)."""

ASSUMED = f"""**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, ${CAP} by default, shown in the preview and changeable there.
5. The three questions stay available as forms, for anyone who would rather not chat.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then."""

README = {
"SetupLogin": f"""Setup's first step after the one command: sign in to a model. The fleet chat needs a model before it can help, so this is the one form before the chat.

**How a person uses it.**
- **One command** (`pi-dispatch up --console`) starts the deployment, queue, worker and egress proxy and opens this page signed in. *Already done* lists what it did.
- **Sign in to a model**, one of three:
  - **API key**: Anthropic, OpenAI, OpenRouter, Gemini or DeepSeek, in a write-only form. Check it and open the chat makes one call that costs under a cent. The key is saved on the host, never shown again, and never goes into a chat.
  - **Sign in with ChatGPT**: OpenAI's sign-in in a new tab; the login lands on the host and this page never sees a token. A browser on another computer needs the callback tunnel first, given as one command.
  - **Claude subscription**: through the claude-oauth extension, after checking Anthropic's terms for the plan.
- **Then the setup chat** lists what the chat will ask, and offers *Set up without the chat* (SetupQuestions).

**Panels.** `p-setup-login`, `p-setup-done`, `p-setup-next-chat`.

**The server provides.** What the one command finished; the providers a key can be for; the host's subscription connections and their login state; the key check's result. Never a key or a token.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Today's setup is an eight-step checklist (SetupScreen). With a model first, the rest can be a conversation that explains itself, and the login it makes is the one the fleet chat and the starters use.

{DECIDED}

{ASSUMED}

**Fixture note.** build3 and the key are sample data for a new deployment, as on SetupScreen. The ChatGPT callback port is the one `docs/subscription-auth.md` names.
""",
"SetupChat": f"""The fleet chat sets up pi-dispatch with the person, on the model they just signed in with.

**How a person uses it.**
- **The chat** asks, one at a time, with buttons or a short form in the chat (tools `dispatch_ask_choice` and `dispatch_ask_roles`); each answer shows under its question:
  1. What will you use it for? Here Development, light and Marketing.
  2. Where does your work live? GitHub; the chat checks it, and creating the GitHub App happens on GitHub, then shows as connected.
  3. Which model does what? A model for `strong` and for `cheap`, from the models the login reaches.
- **The approval**: both starters in one preview, as an AI SDK approval in the chat, with *Asked by the fleet chat* on top and Show every file for the diff (StarterApply). Apply both writes them in the person's session.
- **Progress**: one line per step, done, waiting or still to come, ending with the one terminal step. *Set up without the chat* switches to the forms with the answers kept.
- A question at any point ("what is a resident?") is answered in the same chat.

**Panels.** `p-setup-chatflow`, `p-setup-progress`, `p-setup-done`.

**The server provides.** The fleet chat's setup conversation, its ask tools and their answers, the forge check, the models the login reaches, the starters' combined preview and ticket, and the progress.

**Who sees what.** An operator.

**Why it works this way.** Each question can explain itself when asked, and the person ends with the chat they will use afterwards. Every write is still the console's own preview, confirmed by the person.

{DECIDED}

{ASSUMED}

**Fixture note.** The times, the 6 models, acme/site and acme/api, and the counts in the preview are sample data; the starters and their roles are StarterGallery's.
""",
"SetupQuestions": f"""The setup chat's questions as forms, for anyone who would rather not chat. The model login comes first either way (SetupLogin).

**How a person uses it.**
- **1. What is it for?** Pick one or more starters, or none. Answered here: Development, light and Marketing.
- **2. Which model does what?** (open) The login is already made, with Change. One model for each role the chosen starters use, `strong` and `cheap`, from the models that login reaches.
- **3. Where does your work live?** A forge or a folder on this computer.
- **Fleet chat**: the setup chat asks the same questions; Back to the chat returns, with the answers kept.

**Panels.** `p-setup-questions`, `p-setup-done`, `p-setup-chat`.

**The server provides.** What the one command finished, the starters and the roles they use, the models the login reaches.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Some people prefer a form, and a form is how setup works when the chat is down. Both write the same answers.

{DECIDED}

{ASSUMED}

**Fixture note.** build3, the login, the chosen starters and models are sample data for a new deployment, as on SetupScreen.
""",
"StarterGallery": f"""The starters: ready-made setups for what a person does, each with what it does, what a typical day costs, what it needs, and the roles it uses.

**How a person uses it.**
- **Applied here**, first: each starter applied on this computer, its state, when and from where, with Undo.
- **Nine starters**, each a card: what it does in a sentence, its day cap and a typical day's cost, its roles, and whether it works on a repository, a folder or both. Its name opens StarterApply, with its README.
- **From a folder or GitHub**: a starter from outside this release, a folder on this computer or a GitHub repository at one full commit. Its preview shows every file.
- **Elsewhere**: the fleet chat proposes a built-in starter as a card a person confirms.

**Panels.** `p-starters-applied`, `p-starters-gallery`, `p-starters-outside`.

**The server provides.** The starters shipped with this version (`worker/starters/<name>/`: `starter.json`, its flows, its desks and its README), and the ledgers of what is applied here (`starters/<name>/applied.json`).

**Who sees what.** Operators see Undo and the outside form. Viewers see the cards and what is applied.

**Why it works this way.** The pieces a starter needs already exist (model roles, residents with pages and questions, projects and limits). A starter only puts them together, so a person gets useful work without writing a trigger, a flow or a triggers file first.

**Decided** (Rob, 5 Dec): all nine starters ship; a starter comes from this release, a folder or a GitHub repository pinned to a commit, the last two a person's alone; the fleet chat proposes and a person confirms.

**Fixture note.** Which starter is applied is sample data.
""",
"StarterApply": f"""One starter's page: its README, what it sets up, its files, and the form whose preview shows every file the Confirm writes.

**How a person uses it.**
- **Its README**: what it does, a typical day, what it needs, what it sets up, its desk, what to connect, and undoing it.
- **What it sets up**: each part, when it runs, its flow, its role and its cap per run, and its desk with its day hold.
- **Apply it**: where the work lives (a forge and a repository, a folder on this computer, or both), the parts to leave out and the optional ones to add, and a lower day cap. The preview shows a diff of each file: the triggers and desks, the project, its cap and the starter's files; a clash is refused before anything is written.
- **Its files**: what the Confirm writes to `starters/<name>/`, by path and size.

**Panels.** `p-starter-readme`, `p-starter-parts`, `p-starter-apply`, `p-starter-files`.

**The server provides.** The starter's own files, and the preview and Confirm of `starter-apply`: each write re-checked against the preview, a later refused write taking the earlier ones back, a ledger so Undo is exact.

**Who sees what.** Operators apply. Viewers read the README, the parts and the files.

**Why it works this way.** One preview for everything keeps a starter from landing half applied. Never overwriting by name means applying one cannot change what a person already runs, and two starters can sit side by side, sharing a project when they share a repository or folder.

**Decided** (Rob, 5 Dec): flows go into the deployment's `starters/` folder through each trigger's `skillsDir`; roles are `strong` and `cheap`, `explorer` taking cheap; each starter sets a small project day cap; no starter wires in an MCP server.

**Fixture note.** The page shows Dev team over this release's own starter.
""",
"SetupReady": f"""What is ready after setup, the one step left that needs a terminal and why, and the fleet chat docked beside it, carrying on the setup conversation.

**How a person uses it.**
- **Ready**: one line each, ending with the one step left: GitHub events, with why it needs a terminal, the one command, and what runs until then.
- **What happens next**: when the first runs come, and how to start one now.
- **Fleet chat**, docked on the right as on every page (FleetChatSidebar): the setup conversation goes on. It answers what a part does, proposes another starter as an approval. A message that looks like a key is held back by the console: *Not sent*, with where keys go; nothing reaches the chat or its model.

**Panels.** `p-setup-ready-list`, `p-setup-next`, `p-setup-chat`.

**The server provides.** Doctor's checks as the ready list, the applied starters, their next fires, and the fleet chat when it runs.

**Who sees what.** Operators.

**Why it works this way.** A person ends setup knowing what will happen and when, not with a checklist to finish. A step the browser cannot do says why, so the terminal is a known last step, not a surprise.

{DECIDED}

{ASSUMED}

**Fixture note.** The ready lines follow SetupChat's answers. The poller command is the existing `pi-dispatch setup github --no-webhook`; the chat lines are sample data.
""",
}

if __name__ == "__main__":
    write("SetupLogin", card_marker("Overview", 1100, 1440, "Setup's first step: sign in to a model with an API key, ChatGPT or a Claude subscription; the setup chat opens next"),
          "Set up pi-dispatch", setup_login(), CSS)
    write("SetupChat", card_marker("Overview", 2000, 1440, "The fleet chat sets up pi-dispatch: what it is for, where the work lives, which model does what, and the starters with one approval"),
          "Set up pi-dispatch, with the fleet chat", setup_chat(), CSS)
    write("SetupQuestions", card_marker("Overview", 1300, 1440, "Setup without the chat: the same questions as forms, after the model login"),
          "Set up without the chat", setup_questions(), CSS)
    write("StarterGallery", card_marker("Configuration", 1400, 1440, "Starters for what you do: what each does, a typical day's cost, what it needs, and its two roles"),
          "Starters", gallery(), CSS)
    write("StarterApply", card_marker("Configuration", 1700, 1440, "Apply a starter: every file and entry as one diff, one Confirm, a clash refused, and Undo"),
          "Apply Marketing", apply_page(), CSS)
    write("SetupReady", card_marker("Overview", 1100, 1440, "After setup: what is ready, the one terminal step left and why, and the fleet chat docked beside it"),
          "pi-dispatch is ready", setup_ready(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("starter cards written")
