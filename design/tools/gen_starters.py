"""Starter setups and a simpler setup (#1193): someone new answers three questions, picks a ready-made setup for what
they do, chooses their own models for it, and ends with a deployment that does useful work.

A starter names roles, never a model: `strong` and `cheap`. Applying one asks which of the person's own models fills
each role, shows every file and entry it writes as one diff, and writes them with one Confirm. It never overwrites
anything of the same name, and Undo removes what it added and nothing else.

Four cards:
- SetupQuestions: one command, then three questions in the browser; the second (models) open.
- StarterGallery: the starters, what each does, what a typical day costs, what it needs from you.
- StarterApply: Apply Marketing as one preview, a clash refused, and Undo.
- SetupReady: what is ready after the three questions, the one terminal step left, and the fleet chat beside it."""
from pulse import *
from gen_config2 import code, COMMON_CSS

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
    key = f"""<div class="st-form">
  <div class="field"><label for="st-prov">Provider</label><select id="st-prov" class="select"><option>Anthropic</option></select></div>
  <div class="field st-grow"><label for="st-key">API key</label><input id="st-key" class="input input--code" type="password" value="sk-ant-xxxxxxxxxxxxxxxxxxxx"></div>
</div>
<p class="st-small">{sm('shield')} Write-only: saved on build3, never shown again, and never typed into a chat. <a class="link" href="#">A subscription instead</a></p>"""
    roles = f"""<p class="st-sub">Your two starters use two roles. Pick a model for each from this key:</p>
<div class="st-roles">
  <div class="st-role"><b class="code">strong</b><span>fixes, weekly notes</span><select class="select" aria-label="strong"><option>{STRONG}</option></select></div>
  <div class="st-role"><b class="code">cheap</b><span>tidy, @pi answers, drafts</span><select class="select" aria-label="cheap"><option>{CHEAP}</option></select></div>
</div>
<div class="st-act">{btn("Check the key and continue", "primary", sm=False)}<span class="st-small">Checks the key with one call that costs under a cent.</span></div>"""
    return f'<li class="st-q st-q--now">{qhead(2, "Which models?", "now")}{key}{roles}</li>'


def q_where():
    return (f'<li class="st-q">{qhead(3, "Where does your work live?", "next")}'
            '<p class="st-small">A forge (GitHub, GitLab, Forgejo, Azure DevOps), or a folder on this computer.</p></li>')


def setup_questions():
    main = card("Three questions", f'<ol class="st-qs">{q_for()}{q_models()}{q_where()}</ol>', sub="everything else is done for you", id_="p-setup-questions")
    done = card("Already done", '<ul class="st-done">' + "".join(
        f'<li>{line("ok", "done", t)}</li>' for t in ["Deployment found", "Queue reachable", "You are signed in as an operator", "Worker started on build3", "Egress proxy running"]) + "</ul>",
        sub="by the one command", id_="p-setup-done")
    chat = card("Fleet chat", f'<p class="st-small">{line("idle", "clock", "Starts once a model key is in.")}</p>'
                '<p class="st-small">Then it can read this checklist, say what a step is for, and fill a form or pick a starter from what you tell it. Every change still opens its preview.</p>',
                id_="p-setup-chat")
    inner = f'<div class="cols"><div class="stack">{main}</div><div class="stack">{done}{chat}</div></div>'
    return shell("Overview", inner, "Set up pi-dispatch", sub="Three questions. Anything that needs a terminal says why and gives the one command.", parked=0)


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
    cli = card("Elsewhere", '<p class="st-small">The same apply, with the same preview:</p>' + cmd("pi-dispatch starter apply marketing")
               + '<p class="st-small">And as a tool, so the fleet chat can propose one for you to confirm.</p>', id_="p-starters-cli")
    inner = card("Starters", body, sub="1 applied", id_="p-starters") + cli
    return shell("Configuration", inner, "Starters", sub="Ready-made setups for what you do, applied with your own models.", back="Configuration")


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
             + '<ul class="rows st-flows">' + "".join(f'<li class="rowpill">{sm("skill")}<span class="code">pi-global/skills/{n}/SKILL.md</span><span>new, {l} lines</span><a class="rowpill__act" href="#">Read</a></li>' for n, l in FLOWS) + "</ul>")
    form = f"""<div class="st-form">
  <div class="field"><label for="st-cap">Day cap for marketing</label><input id="st-cap" class="input input--code" value="{CAP}"></div>
  <div class="field st-grow"><label for="st-repo">Its repository</label><input id="st-repo" class="input input--code" value="github:acme/site"></div>
</div>"""
    pv = confirm("paid", "Apply Marketing", [
        f"<b>Writes 3 files and adds 3 flows</b>, all shown here: 2 triggers, the <b>drafts</b> resident, the project <b>marketing</b> with a day cap of <b>${CAP}</b>, and its two roles: strong is {code(STRONG)}, cheap is {code(CHEAP)}.",
        "The flows go into the global overlay, so no repository changes. Every job of this deployment can read them.",
        "Nothing of the same name exists, so nothing is overwritten.",
        f"It can spend from its first trigger: a label pi:draft on acme/site, or Monday 06:00 UTC. At most ${CAP} a day.",
        "Nothing is sent or posted anywhere: it drafts, and a person answers before anything is final.",
        "Audited as <b>starter-apply</b>.",
    ], "Undo Marketing: removes what it added, and nothing else", "Apply Marketing")
    left = card("What it writes", files, sub="every file and entry, one diff", id_="p-starter-diff")
    right = card("Apply", form + f'<div class="st-pv">{pv}</div>', sub="preview open", id_="p-starter-apply")
    clash = card("When a name is taken", banner("refused", "refused", "Development, team cannot be applied here",
                 f"The flow {code('fix')} is already in {code('pi-global/skills/fix')}, added by Development, light. A starter never overwrites a trigger, flow or resident of the same name. The team set includes the light one: undo Development, light first."),
                 sub="refused, nothing written", id_="p-starter-clash")
    undo = card("Undo", confirm("safe", "Undo Marketing", [
        "Removes the 2 triggers, the drafts resident, the project marketing, its day cap, its two roles and the 3 flows it added.",
        "Leaves everything else as it is, including a trigger you added to marketing since.",
        "The drafts resident stops first. Runs already done keep their records.",
        "Audited as <b>starter-undo</b>.",
    ], "Apply Marketing again", "Undo Marketing"), sub="what it added, and nothing else", id_="p-starter-undo")
    inner = f'<div class="cols st-two"><div class="stack">{left}</div><div class="stack">{right}{clash}{undo}</div></div>'
    return shell("Configuration", inner, "Apply Marketing", sub="One preview of everything it writes, then one Confirm.", back="Starters")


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
    chat = card("Fleet chat", f"""<ol class="st-chat">
  <li class="st-me">what does the drafts resident do?</li>
  <li class="st-it">It keeps the marketing drafts waiting on its page, and asks you before any is final. It sends nothing. <a class="link" href="#">Its page</a></li>
  <li class="st-me">set up sales too</li>
  <li class="st-it">Sales uses the same two roles. <span class="st-chip">{sm('spend')}Preview: Apply Sales</span></li>
  <li class="st-me">my key is sk-ant-</li>
  <li class="st-it st-it--warn">{sm('shield')}<span>A key never goes into a chat, so I did not read or keep that message. Use the key form on Connections.</span></li>
</ol>""", sub="beside setup, once a key is in", id_="p-setup-chat")
    inner = f'<div class="cols"><div class="stack">{main}{nxt}</div><div class="stack">{chat}</div></div>'
    return shell("Overview", inner, "pi-dispatch is ready", sub="Two starters applied with your models. One step needs a terminal.", parked=0)


CSS = COMMON_CSS + """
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
@media (max-width: 1100px) { .st-two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .st-roles { grid-template-columns: minmax(0, 1fr); }
  .st-cards { grid-template-columns: minmax(0, 1fr); }
  .st-r { grid-template-columns: minmax(0, 1fr); }
}
"""

ASSUMED = f"""**Assumed until decided** (#1193's questions):
1. The first starters are Development light, Marketing and Sales; Development team, Support, Documentation and Research come later.
2. A starter's flows go into the global overlay, so no repository changes.
3. Every starter uses two roles, `strong` and `cheap`, and the person picks a model for each.
4. Every starter sets a small day cap on its own project, ${CAP} by default, shown in the preview and changeable there.
5. The fleet chat sits beside setup once a key is in; the three questions work without it.
6. No starter ships an MCP server; its README says what to connect, and it drafts until then."""

README = {
"SetupQuestions": f"""Setup as three questions in the browser, after one command. Everything else is done for the person and shown as done.

**How a person uses it.**
- **One command** (`pi-dispatch up --console`) starts the deployment, queue, worker and egress proxy and opens this page signed in. *Already done* lists what it did.
- **1. What is it for?** Pick one or more starters, or none. Answered here: Development, light and Marketing.
- **2. Which models?** (open) A key or a subscription. The key goes into a write-only form, saved on the host and never shown again, and never into a chat. Then one model for each role the chosen starters use: `strong` and `cheap`, from the models that key reaches. Check the key and continue makes one call that costs under a cent.
- **3. Where does your work live?** A forge or a folder on this computer.
- **Fleet chat** says it starts once a model key is in.

**Panels.** `p-setup-questions`, `p-setup-done`, `p-setup-chat`.

**The server provides.** What the one command finished, the starters and the roles they use, the models a key reaches, and the key check's result.

**Who sees what.** An operator, signed in by the one command. A viewer never sees setup.

**Why it works this way.** Today's setup is an eight-step checklist (SetupScreen) and a first trigger whose flow must already be in a repository. A new person knows what they do and which models they pay for; the rest can be done for them, and shown.

{ASSUMED}

**Fixture note.** build3, the key, the chosen starters and models are sample data for a new deployment, as on SetupScreen.
""",
"StarterGallery": f"""The starters: ready-made setups for what a person does, each with what it does, what a typical day costs, what it needs, and the roles it uses.

**How a person uses it.**
- **First**: Development, light (applied here, with Undo), Marketing and Sales. **Later**: Development, team, Support, Documentation and Research.
- Each card: what it does, one line each; a typical day's cost on the models you choose; what it needs from you; its two roles. Preview opens StarterApply. Its README says more.
- **Elsewhere**: the same apply as `pi-dispatch starter apply <name>`, and as a tool the fleet chat can propose for a person to confirm.

**Panels.** `p-starters`, `p-starters-cli`.

**The server provides.** The starters shipped with this version (`starters/<name>/starter.json`, its flows and README), and which are applied here.

**Who sees what.** Operators see Preview and Undo. Viewers see the cards and what is applied.

**Why it works this way.** The pieces a starter needs already exist (model roles, the global overlay, residents with pages and questions, projects and limits). A starter only puts them together, so a person gets useful work without writing a trigger, a flow or a triggers file first.

{ASSUMED}

**Fixture note.** The daily costs, needs and which starter is applied are sample data.
""",
"StarterApply": f"""Applying a starter: one preview of every file and entry it writes, one Confirm, a clash refused, and Undo.

**How a person uses it.**
- **What it writes.** Each file as a diff: `triggers.json` (its two roles under the project's name, 2 triggers naming `role:cheap` and `role:strong`, the drafts resident), `projects.json` (the project), `scoped-limits.json` (its day cap), and each new flow in the global overlay with Read.
- **Apply.** The day cap and its repository are set here. The preview says what it writes, that flows go into the overlay, that nothing is overwritten, when it can first spend and its cap, and that nothing is sent anywhere. Confirm writes it all; audited as `starter-apply`.
- **When a name is taken.** Refused before anything is written, naming the clash and what to do.
- **Undo.** Removes what it added and nothing else, including leaving a trigger a person added since; the resident stops first. Audited as `starter-undo`.

**Panels.** `p-starter-diff`, `p-starter-apply`, `p-starter-clash`, `p-starter-undo`.

**The server provides.** The starter's entries filled with the person's models, cap and repository, as diffs of the current files; the clash check; a record of what each applied starter added, so Undo is exact; the 5-minute ticket.

**Who sees what.** Operators apply and undo. A tool may propose an apply; a person confirms it.

**Why it works this way.** One preview for everything keeps a starter from landing half applied. Never overwriting by name means applying one cannot change what a person already runs, and two starters can sit side by side.

{ASSUMED}

**Fixture note.** acme/site, the flows' line counts, the resident's fields and the cron time are sample data. The clash is Development, team beside Development, light, which the team set includes.
""",
"SetupReady": f"""What is ready after the three questions, the one step left that needs a terminal and why, and the fleet chat beside it.

**How a person uses it.**
- **Ready**: one line each, ending with the one step left: GitHub events, with why it needs a terminal, the one command, and what runs until then.
- **What happens next**: when the first runs come, and how to start one now.
- **Fleet chat**, beside setup once a key is in: it answers what a part does, proposes another starter as a preview to confirm, and refuses a key typed into the chat without reading or keeping it.

**Panels.** `p-setup-ready-list`, `p-setup-next`, `p-setup-chat`.

**The server provides.** Doctor's checks as the ready list, the applied starters, their next fires, and the fleet chat when it runs.

**Who sees what.** Operators.

**Why it works this way.** A person ends setup knowing what will happen and when, not with a checklist to finish. A step the browser cannot do says why, so the terminal is a known last step, not a surprise.

{ASSUMED}

**Fixture note.** The ready lines follow SetupQuestions' answers. The poller command is the existing `pi-dispatch setup github --no-webhook`; the chat lines are sample data.
""",
}

if __name__ == "__main__":
    write("SetupQuestions", card_marker("Overview", 1300, 1440, "Setup as three questions after one command; the models question open, with roles strong and cheap"),
          "Set up pi-dispatch", setup_questions(), CSS)
    write("StarterGallery", card_marker("Configuration", 1400, 1440, "Starters for what you do: what each does, a typical day's cost, what it needs, and its two roles"),
          "Starters", gallery(), CSS)
    write("StarterApply", card_marker("Configuration", 1700, 1440, "Apply a starter: every file and entry as one diff, one Confirm, a clash refused, and Undo"),
          "Apply Marketing", apply_page(), CSS)
    write("SetupReady", card_marker("Overview", 1100, 1440, "After setup: what is ready, the one terminal step left and why, and the fleet chat beside it"),
          "pi-dispatch is ready", setup_ready(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("starter cards written")
