"""Fleet chat (#1191): one chat in the console where a person talks to pi-dispatch itself, answered by one resident.

The fleet chat is a resident with a third kind of credential, the console side: keys or a subscription sign-in for its
own models, and a console token of its own that the worker makes at each start, keeps outside the container and
withdraws before each stop. It reads what an operator reads, and its
writes go through the console's own marks (#766): an action an agent may do alone it does alone, a person-confirmed one
becomes a Confirm card the signed-in person presses in their own session, and a person-only one it can only describe and
link to. Once run text, a kept file or a question's words have entered a conversation, every write there waits for a
person's confirm.

It is built on an AI library with pi under it: an AI SDK HarnessAgent with the pi harness (@ai-sdk/harness-pi), so the
chat streams the AI SDK's message parts and pi runs the turns, the same pi as every job.

Six cards:
- FleetChat: the chat page, a conversation that reads a parked run and a stopped resident and asks to resume it.
- FleetChatSidebar: the chat docked on the right of every page, full height, with that page as its context.
- FleetChatOverlay: the same chat over the page, larger, here setting up a nightly trigger.
- FleetChatEngine: how it is built, layer by layer, its tools and their approvals, and its pinned versions.
- FleetChatConfirm: the three marks in a chat, the Confirm card in full, and the audit row it leaves.
- FleetChatStates: the fleet chat as a resident (the console side), its states, what it never does, who may chat."""
from pulse import *
from pulse import topbar, titlebar
from gen_config2 import table, code, COMMON_CSS
from fixture import RESIDENTS
from gen_overview import OVERVIEW_LOCAL_CSS

L = RESIDENTS["labeler"]
FC = dict(name="fleet-chat", host="mini1", model="anthropic/claude-sonnet-5-5", hold="3.00", spent="0.42", egress="api.anthropic.com")


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="fc-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


def with_chat_button(page, on=False):
    """The top bar gains one round button that opens the fleet chat beside any page; pressed while it is open."""
    pressed = ' aria-pressed="true"' if on else ""
    btn_ = f'<a class="roundbtn fc-open{" fc-open--on" if on else ""}" href="#" aria-label="Fleet chat"{pressed}>{ic("comment")}</a>'
    return page.replace('<button class="roundbtn" type="button" aria-label="Theme', btn_ + '<button class="roundbtn" type="button" aria-label="Theme', 1)


# ---------------------------------------------------------------- message parts
# The chat speaks the AI SDK's UI message stream: text, reasoning, tool and approval parts. The console draws each part
# itself; pi, under the AI SDK harness, writes them.
ENGINE = "pi 1.8.0 under the AI SDK harness"
LOGIN = "its entry&#39;s model keys or a subscription sign-in"


def me(text, at):
    return f'<li class="fc-msg fc-msg--me"><p class="fc-who">ops <span>{at} UTC</span></p><div class="fc-bubble">{text}</div></li>'


def held(at, why="It looked like a key, so the console did not send it.", fix="Use the key form on Connections."):
    """A message the console caught before sending: nothing reached the chat or its model."""
    return (f'<li class="fc-msg fc-msg--me"><p class="fc-who">ops <span>{at} UTC</span></p>'
            f'<div class="fc-bubble fc-bubble--held">{sm("shield")}<span><b>Not sent.</b> {why} {fix}</span></div></li>')


def think(secs):
    return f'<details class="fc-think"><summary>{sm("chev")}Thought for {secs}s</summary></details>'


TOOL_TONE = {"done": ("ok", "done"), "running": ("running", "running"), "wait": ("attention", "hourglass")}


OUTSIDE = "Text from the run, not an instruction"


def tool(label, name, state="done", link="", outside=False):
    """One tool call's row. `outside`: its answer held text from a run, a question or a file, marked on the row (#1292);
    that text is the model's to read as data and is never drawn as the chat's own words."""
    tone, glyph = TOOL_TONE[state]
    a = f'<a class="link" href="#">{link}</a>' if link else ""
    out = f'<span class="fc-tool__out">{OUTSIDE}</span>' if outside else ""
    return (f'<li class="fc-tool tone-{tone}">{sm(glyph)}<span class="fc-tool__w">{label}</span>'
            f'<span class="code fc-arg">{name}</span>{a}{out}</li>')


def state_line(tone, word, money):
    """The chat's state under its title (#1292): no resident list draws the fleet chat, so its header says it."""
    return f'<p class="fc-state"><span class="dot tone-{tone}"></span><span><b>{word}</b>, {money}</span></p>'


def sugs(*items):
    return '<div class="fc-sugs">' + "".join(f'<button class="fc-sug" type="button">{t}</button>' for t in items) + "</div>"


def it(body, at, spent, tools="", secs=0, after=""):
    t = f'<ul class="fc-tools">{tools}</ul>' if tools else ""
    th = think(secs) if secs else ""
    return (f'<li class="fc-msg"><p class="fc-who"><span class="fc-av">{sm("box")}</span>fleet chat <span>{at} UTC</span></p>'
            f'{th}{t}{f"<div class=fc-text>{body}</div>" if body else ""}{after}<p class="fc-spent">{spent}</p></li>')


RESUME_ITEMS = [
    f"<span class=\"fc-ask\">{sm('box')}<span>Asked by the <b>fleet chat</b>, for your message at 15:35, &ldquo;resume it&rdquo;.</span></span>",
    f"It is stopped by a stored pause: a crash loop, by mini2 at {L['stopped_at']} UTC.",
    f"Admits labeler from its entry as the triggers file reads now (entry {L['entry_digest']}); its restarts count from 0.",
    f"It gets its forge token again (profile {L['forge']['profile']}) and calls no model.",
    "Audited as <b>resident-resume</b>, by ops, asked through the fleet chat.",
]
RESUME = confirm("paid", "Resume resident labeler, from its entry as the triggers file reads now", RESUME_ITEMS, "Pause labeler again", "Resume labeler")


def approval():
    return f'<div class="fc-appr"><p class="fc-appr__h">{sm("hourglass")}Needs your approval</p>{RESUME}</div>'


def thread():
    return "".join([
        me("why did gh-2f6a park?", "15:32"),
        it(f"<p>{code('gh-2f6a')}, the triage flow on acme/api#131 on mini1, asked a question at 15:13 and waits for an answer. It asks:</p>"
           f"<ul class=\"fc-ul\"><li>whether the export rate limit applies <b>per API key</b> or <b>per account</b>;</li><li>the issue mentions both.</li></ul>"
           "<p>Only a person can answer it, on <a class=\"link\" href=\"#\">Parked</a>.</p>",
           "15:32", "$0.006 · 2 tool calls · 4s",
           tool("Read run gh-2f6a", "dispatch_run", link="gh-2f6a") + tool("Read its question", "dispatch_parked", link="Parked", outside=True), secs=2,
           after=sugs("Open gh-2f6a in Parked", "What else waits on a person?")),
        me("and labeler? it was on the board this morning", "15:34"),
        it(f"<p><b>labeler</b> stopped at 15:21 on mini2 after 6 failures in 10 minutes: a crash loop. It applies triage&#39;s labels, so they wait in their exchange until it runs again.</p>"
           "<p>Resume starts it from its entry as the triggers file reads now, with its restarts counted from 0.</p>",
           "15:34", "$0.005 · 1 tool call · 3s", tool("Read resident labeler", "dispatch_residents", link="labeler"), secs=1,
           after=sugs("Resume labeler", "Show its last failures")),
        me("resume it", "15:35"),
        it("", "15:35", "$0.002 · 1 tool call",
           tool("Resume labeler", "dispatch_resident_resume", "wait"), after=approval()),
    ])


def composer(context="gh-2f6a", compact=False):
    chip = f'<span class="fc-ctx">{sm("runs")}About: <b class="code">{context}</b><button class="fc-ctx__x" type="button" aria-label="Remove">{sm("failed")}</button></span>' if context else ""
    return f"""<form class="fc-compose" aria-label="Write to the fleet chat">
  <div class="fc-compose__box">{chip}<label class="sr" for="fc-in">Message</label><textarea id="fc-in" class="input" rows="2" placeholder="Ask about the fleet, or what to set up"></textarea></div>
  <button class="btn btn--primary" type="button">Send</button>
  <p class="fc-engine">{sm("box")}<span>{"pi 1.8.0 · " + code(FC["model"]) if compact else ENGINE + " · " + code(FC["model"]) + ", from " + LOGIN}</span><a class="link" href="#">How it works</a></p>
</form>"""


def chat_page():
    convs = [("why did gh-2f6a park?", "15:32", True), ("what did the residents spend today?", "14:02", False),
             ("show me the screenshot the last fix run kept", "11:47", False), ("set up pi-dispatch", "Mon", False)]
    lis = "".join(f'<li><a class="fc-conv{" fc-conv--on" if on else ""}" href="#"{" aria-current=" + chr(34) + "page" + chr(34) if on else ""}>'
                  f'<span>{E(t)}</span><small>{at}</small></a></li>' for t, at, on in convs)
    left = card("Your conversations", f'<a class="btn btn--sm fc-new" href="#">{sm("plus")}New</a><ul class="fc-convs">{lis}</ul>'
                '<p class="fc-note">Yours only, kept on mini1 with the fleet chat. Setup was the first.</p>', id_="p-chat-list")
    mid = card("why did gh-2f6a park?", f'<ol class="fc-thread">{thread()}</ol>{composer()}', sub="started 15:32", end=modes("Page"), id_="p-chat")
    side = card("This conversation", facts([
        ("Spent", "$0.013 of the fleet chat&#39;s day hold"),
        ("Tool calls", "4: 3 reads, 1 waiting for approval"),
        ("Writes", line("attention", "attention", "Each waits for your approval: run text entered at 15:32")),
        ("Done alone", "Nothing"),
    ], 1) + '<p class="fc-note">Once a run&#39;s text, a kept file or a question&#39;s words enter a conversation, every write in it waits for a person.</p>',
        id_="p-chat-about")
    res = card("Fleet chat", facts([
        ("State", line("running", "running", "Running on mini1, beat 12s ago")),
        ("Runs on", ENGINE),
        ("Model", f"{code(FC['model'])}, from {LOGIN}"),
        ("Today", f"${FC['spent']} of ${FC['hold']}"),
    ], 1) + '<a class="link" href="#">Its resident page</a>', id_="p-chat-resident")
    inner = f'<div class="fc-layout"><div class="stack">{left}</div><div class="stack">{mid}</div><div class="stack">{side}{res}</div></div>'
    return with_chat_button(shell("", inner, "Fleet chat", sub="Ask about the fleet, or what to set up. It answers from what you may read.", back="Overview"))


# ---------------------------------------------------------------- the chat docked beside every page, or over it
def modes(on):
    return ('<span class="seg fc-modes" role="group" aria-label="Show the chat as">'
            + "".join(f'<button type="button" aria-pressed="{"true" if m == on else "false"}">{m}</button>' for m in ("Sidebar", "Overlay", "Page"))
            + "</span>")


def chat_head(where, on):
    return (f'<div class="fc-drawer__h"><b>Fleet chat</b><span class="card__sub">{where}</span>'
            f'<span class="fc-drawer__a">{modes(on)}<button class="roundbtn roundbtn--sm" type="button" aria-label="Close">{sm("failed")}</button></span></div>'
            + state_line("running", "Running", f"today ${FC['spent']} of its ${FC['hold']} day hold"))


def docked(active, content, title, aside, sub="", end=""):
    """The console with the chat docked on the right: full height under the top bar, on every page."""
    return f"""<a class="skip" href="#main">Skip to content</a>
<main id="main" class="page fc-docked">
{topbar(active)}
<div class="fc-dock"><div class="fc-dock__page">{titlebar(title, sub, end)}{content}</div>{aside}</div>
</main>"""


def sidebar_page():
    from gen_overview import needs_card, inline_card, running_card, spend_card  # noqa: F401
    kpis = f'<div class="fc-ovk">{needs_card(False, resident=True)}{inline_card(False)}{running_card(False)}{spend_card(False)}</div>'
    convo = "".join([
        me("what needs me today?", "15:38"),
        it("<p>Two things:</p><ul class=\"fc-ul\"><li><b>gh-2f6a</b> waits for an answer on acme/api#131. Only you can answer it.</li>"
           "<li><b>labeler</b> stopped at 15:21 in a crash loop, so triage&#39;s labels wait.</li></ul>",
           "15:38", "$0.004 · 2 tool calls · 3s", tool("Read Overview", "dispatch_overview") + tool("Read Parked", "dispatch_parked"), secs=1,
           after=sugs("Open gh-2f6a in Parked", "Resume labeler", "Why did labeler fail?")),
        me("how do I make triage cheaper?", "15:39"),
        it("<p>Triage runs on the <b>cheap</b> role. Its 18 decisions today cost $0.31. Two ways down:</p>", "15:39", "Answering…",
           tool("Read resident triage", "dispatch_residents", link="triage") + tool("Read Spend for triage", "dispatch_spend", "running")),
    ])
    aside = f"""<aside class="fc-side" aria-label="Fleet chat" id="p-chat-sidebar" data-panel>
  {chat_head("beside Overview", "Sidebar")}
  <ol class="fc-thread fc-scroll">{convo}</ol>
  <div class="fc-stop">{btn("Stop", "ghost", "pause")}</div>
  {composer("Overview", compact=True)}
</aside>"""
    return with_chat_button(docked("Overview", kpis, "Overview", aside), on=True)


def overlay_page():
    from gen_overview import needs_card, inline_card, running_card, spend_card  # noqa: F401
    under = f'<div class="fc-ovk">{needs_card(False, resident=True)}{inline_card(False)}{running_card(False)}{spend_card(False)}</div>'
    when = ('<div class="fc-ask-w"><p class="fc-ask-w__q">When should it run?</p><div class="fc-sugs">'
            + "".join(f'<button class="fc-sug{" fc-sug--on" if on else ""}" type="button">{t}</button>' for t, on in
                      [("02:00 UTC", False), ("03:00 UTC", True), ("04:00 UTC", False), ("Something else", False)])
            + '</div><p class="fc-spent">You answered 03:00 UTC</p></div>')
    diff_ = diff("triggers.json: 1 trigger", [("ctx", '"triggers": ['),
                                             ("add", '  { "on": { "type": "cron", "name": "docs-check", "schedule": "0 3 * * *" },'),
                                             ("add", '    "run": { "kind": "github", "repo": "acme/web", "flow": "docs-check", "model": "role:cheap" } },'),
                                             ("ctx", '  ...')])
    pv = confirm("safe", "Add trigger 8: docs-check every night at 03:00 UTC", [
        f"<span class=\"fc-ask\">{sm('box')}<span>Asked by the <b>fleet chat</b>, for your message at 15:41.</span></span>",
        "Runs flow docs-check on acme/web on the <b>cheap</b> role, read-only, every night.",
        "About $0.05 a night at today&#39;s prices; within acme/web&#39;s day cap.",
        "Audited as <b>trigger-add</b>, by ops, asked through the fleet chat.",
    ], "Delete trigger 8", "Add the trigger")
    convo = "".join([
        me("add a nightly check that acme/web&#39;s docs still match the code", "15:41"),
        it("<p>The <b>docs-check</b> flow does that, on the cheap role.</p>", "15:41", "$0.003 · 2 tool calls · 2s",
           tool("Read flows", "dispatch_flows"), secs=1, after=when),
        it("", "15:42", "$0.002 · 1 tool call", tool("Add a trigger", "dispatch_trigger_add", "wait"),
           after=f'<div class="fc-appr"><p class="fc-appr__h">{sm("hourglass")}Needs your approval</p>{diff_}<div class="fc-gap"></div>{pv}</div>'),
    ])
    box = f"""<div class="fc-overlay" role="dialog" aria-modal="true" aria-label="Fleet chat" id="p-chat-overlay" data-panel>
  <div class="fc-overlay__box">
    {chat_head("over Overview", "Overlay")}
    <ol class="fc-thread">{convo}</ol>
    {composer("Overview", compact=True)}
  </div>
</div>"""
    page = shell("Overview", f'<div class="fc-under-o">{under}</div>', "Overview")
    page = page.replace('<main id="main" class="page">', '<main id="main" class="page fc-dim">', 1).replace("</main>", '<div class="fc-scrim" aria-hidden="true"></div>' + box + "</main>", 1)
    return with_chat_button(page, on=True)


# ---------------------------------------------------------------- FleetChatConfirm

MARKS = [
    ("ok", "done", "An agent may do it alone", "pause triage", "resident-pause",
     f"{line('ok', 'done', 'Paused triage at 15:40 UTC.')} Done by the fleet chat, in a conversation no outside text had entered. Audited with your message."),
    ("attention", "attention", "A person confirms", "resume labeler", "resident-resume",
     f"{line('attention', 'attention', 'Waits for your confirm.')} The console&#39;s own preview opens in the chat as an approval, for you to confirm in your session."),
    ("attention", "attention", "A person confirms, on its card", "answer gh-2f6a: per API key", "parked-answer",
     f"{line('attention', 'attention', 'Waits for your confirm on its card.')} It drafts the answer as a card; nothing is sent until you confirm the console&#39;s preview in your session."),
    ("idle", "info", "A person only", "add a central list for Q1", "list-add",
     f"{line('idle', 'info', 'Only a person declares a central list.')} It describes it and links Projects, Lists; it sends nothing."),
]

# Issue #1292 (the owner's decision, 2026-12-07): an answer to a parked question, or a decision on an approval, drafted as
# a card the person confirms in their own session. The card shows the exact answer it will send, read from what the
# console keeps for it, whole; the console's own preview opens after it, and takes only that answer.
ANSWER_LINE = "An answer for you to confirm"
REVIEW = '<div class="fc-card__a"><button class="btn btn--confirm btn--sm" type="button">Review and confirm</button></div>'
SENT = "Confirmed in your session: sent as your answer, through the fleet chat."
CHANGED = ("this is not the answer on the fleet chat&#39;s card (another question, or a changed answer); preview it from the card "
           "as drafted, or ask for a new one; nothing was previewed")


def answer_card(what, said, why, end):
    """One answer card: what it answers, the answer as it will be sent, the fleet chat's reason, then Review or what came of it."""
    return (f'<div class="fc-card"><p class="fc-appr__h">{ANSWER_LINE}</p><p class="fc-card__h"><span>{what}</span></p>'
            f'<div class="fc-msg">{said}</div><p class="fc-card__s"><b>Why:</b> {why}</p>{end}</div>')


def answer_cards():
    run = '<a class="link code" href="#">gh-2f6a</a>'
    choice = answer_card(f"Question of run {run} on acme/api#131: Awaiting owner decision",
                         '<p class="fc-card__h">Choose &ldquo;Per API key&rdquo; (per-key)</p>',
                         "The issue&#39;s thread says the export limit was meant for each key; the question offers per-key and per-account.", REVIEW)
    text = answer_card('Question from resident <a class="link code" href="#">triage</a>',
                       '<blockquote class="fc-answer fc-said">Label it bug and needs-repro.\nThe reporter gave no steps, so ask for them\nbefore anyone picks it up.</blockquote>',
                       "Its question asks how to label an issue with no steps; the triage rules say needs-repro.", REVIEW)
    sent = answer_card(f"Question of run {run} on acme/api#131: Awaiting owner decision",
                       '<p class="fc-card__h">Choose &ldquo;Per API key&rdquo; (per-key)</p>',
                       "The issue&#39;s thread says the export limit was meant for each key.", f'<p class="fc-card__s">{SENT}</p>')
    changed = answer_card(f"Approval of run {run} on acme/api#131",
                          '<p class="fc-card__h">Approve</p>', "The deploy it asks for is the one you asked about.",
                          REVIEW + banner("failed", "refused", "The change was refused", CHANGED + ".", small=True))
    note = f'<p class="fc-note">You confirmed the choice per-key for run gh-2f6a, sent as your answer through the fleet chat.</p>'
    return (f'<div class="cols fc-two"><div class="stack">{choice}{text}</div>'
            f'<div class="stack">{sent}{note}{changed}</div></div>')


def confirm_page():
    rows = [[(f"<b>{m}</b>", "fc-mname"), (f"&ldquo;{E(said)}&rdquo;", ""), (code(act), ""), (what, "")] for _, _, m, said, act, what in MARKS]
    marks = card("Each write follows its mark", table([("Mark", ""), ("You say", ""), ("Action", ""), ("The chat", "")], rows,
                                                      caption="The four marks in a chat", stack=True)
                 + '<p class="fc-note fc-pad">After outside text enters a conversation, the first row waits for your confirm too.</p>',
                 flush=True, sub="the console&#39;s marks (#766), with the answer card (#1292)", id_="p-chat-marks")
    answers = card("An answer, on its card", answer_cards(), sub="drafted by the fleet chat, sent only once you confirm", id_="p-chat-answer")
    pv = card("The approval, in the chat", RESUME, sub="paid preview, your session", id_="p-chat-confirm")
    audit = table([("At", ""), ("Action", ""), ("Who", ""), ("Asked through", ""), ("Result", "")],
                  [[("15:36 UTC", "when"), (code("resident-resume"), ""), ("ops", ""), ("fleet chat, message at 15:35", ""), (line("ok", "done", "applied"), "")],
                   [("15:37 UTC", "when"), (code("parked-answer"), ""), ("ops, through the fleet chat", ""), ("fleet chat, its answer card", ""), (line("ok", "done", "applied"), "")],
                   [("15:40 UTC", "when"), (code("resident-pause"), ""), ("fleet chat", ""), ("ops&#39; message at 15:40", ""), (line("ok", "done", "applied"), "")]],
                  caption="Audit rows", stack=True)
    au = card("What the audit keeps", audit, flush=True, sub="both names, every time", id_="p-chat-audit")
    inner = f'<div class="cols fc-two"><div class="stack">{pv}</div><div class="stack">{au}</div></div>' + answers + marks
    return with_chat_button(shell("", inner, "Fleet chat: confirm", sub="What the fleet chat may do alone, what waits for you, and what only you may do.", back="Fleet chat"))


# ---------------------------------------------------------------- FleetChatStates
def resident_card():
    f = facts([
        ("Runs on", f"{ENGINE}: an AI SDK {code('HarnessAgent')} with the pi harness, the same pi as every job"),
        ("Side", f"<b>console</b>: {LOGIN}, and a {code('fleet-chat')} console token the worker makes at each start, keeps outside the container and withdraws before each stop"),
        ("Never", "A forge token, or a key that jobs use. The loader refuses an entry that pairs the console side with a forge token"),
        ("Model", f"{code(FC['model'])}, day hold ${FC['hold']}, ${FC['spent']} spent today"),
        ("Reaches", f"{code(FC['egress'])} through the egress proxy, and the console through its worker, over the container&#39;s own stdin and stderr"),
        ("Held by", "mini1, under the deployment&#39;s one lease. One per deployment"),
        ("Conversations", "Each person&#39;s own, kept on mini1"),
    ], 1)
    chip = (f'<div class="fc-chip"><span class="dot tone-running"></span><b class="code">fleet-chat</b><span class="muted">Running</span>'
            f'<span class="fc-chip__l">{line("running", "running", "Running for 6h 2m on mini1, beat 12s ago.")}</span></div>')
    return card("As a resident", chip + f + '<p class="fc-note">Shown like any resident on Overview&#39;s Residents card, the Residents tab, in doctor and in <span class="code">pi-dispatch resident list</span>.</p>',
                sub="the console side", id_="p-chat-as-resident")


STATES = [
    ("running", "running", "Running", "The chat answers. Each tool call shows as it makes it."),
    ("idle", "pause", "Fleet paused", "The fleet switch stopped it with every resident. The page says so and links to Fleet; history stays readable."),
    ("attention", "attention", "Day hold spent", "It answers no more today. The page says when the hold resets, at 00:00 UTC."),
    ("failed", "failed", "Stopped", "A crash loop stopped it. Resume is on its resident page, previewed and paid as for any resident."),
    ("attention", "clock", "Starting", "Its worker is starting it. Messages wait in the box until it beats."),
    ("refused", "refused", "Entry refused", "The triggers file pairs the console side with a forge token, so the loader refuses the entry."),
    ("idle", "info", "No model login", "Nothing to run on yet. Setup starts with a model login, and the chat opens when it is done."),
    ("attention", "attention", "Login expired", "The provider refused the login. Sign in again on Connections; the conversation waits."),
]

NEVER = ["Receive a key or a token: the console holds back a message that looks like one.", "Confirm a write that needs a person&#39;s confirm.", "Read or write a secret&#39;s value or a resolver, or read a provider key.",
         "Send an answer to a parked question or a resident&#39;s question without your confirm on its card.", "Raise a cap or the envelope.",
         "Comment, push or merge on a forge.", "Be reached with a viewer&#39;s or an agent&#39;s token.",
         "Act with no person in the chat."]


def states_page():
    st = table([("State", ""), ("What the chat page says", "")],
               [((f"row--{t}" if t in ("failed", "attention", "refused") else ""), [(line(t, g, n), "fc-sname"), (w, "")]) for t, g, n, w in STATES],
               caption="Fleet chat states", stack=True)
    never = card("What it never does", '<ul class="fc-never">' + "".join(f"<li>{sm('failed')}<span>{t}</span></li>" for t in NEVER) + "</ul>", id_="p-chat-never")
    who = card("Who may chat", facts([
        ("Operator", "Chats, and confirms what the chat proposes."),
        ("Viewer", f"No chat. The page says: {chr(8220)}The fleet chat is for operators.{chr(8221)}"),
        ("Agent token", "Refused. The fleet chat is not a tool another agent can call."),
    ], 1), id_="p-chat-who")
    paused = card("Everything is paused", banner("idle", "pause", "Everything is paused, and the fleet chat with it",
                                         "Resume everything from Fleet to talk to it again. Your conversations stay readable.", act=btn("Open Fleet", "", "chev-r")),
                  sub="the page, as drawn then", id_="p-chat-paused")
    inner = (f'<div class="cols fc-two"><div class="stack">{resident_card()}{paused}</div><div class="stack">{never}{who}</div></div>'
             + card("How the fleet chat reads", st, flush=True, sub="on its page and its resident card", id_="p-chat-states"))
    return with_chat_button(shell("", inner, "Fleet chat: states", sub="The fleet chat as a resident, its states, and its limits.", back="Fleet chat"))

# ---------------------------------------------------------------- FleetChatEngine: an AI library on top, pi underneath
LAYERS = [
    ("Your browser", "comment", "The chat panel and page",
     "Reads the AI SDK UI message stream and draws its parts: text, reasoning, tool calls with their state, and approvals. The console draws them with its own components; no React."),
    ("The console", "shield", f"{code('POST /api/chat')}",
     "Signs the person in and checks the role, keeps each conversation&#39;s resume state, and turns an approval into the console&#39;s own preview and ticket."),
    ("The fleet chat resident", "box", f"AI SDK {code('HarnessAgent')} with {code('@ai-sdk/harness-pi')}",
     "Its tools are the console&#39;s tools, each with approval set from its mark. Its skills: setup, starters, triggers, and why a run failed. Its model login: its entry&#39;s keys or a subscription sign-in."),
    ("pi", "skill", f"{code('pi-coding-agent')} 1.8.0, the same pi as every job",
     f"Runs the turns: model calls, tool calls, sessions and compaction. {code('permissionMode')} {code('allow-reads')}."),
    ("Its sandbox", "fleet", "A pi-dispatch sandbox, as pi&#39;s files and shell",
     "Holds the docs and the skills, read-only. No secret, and no network but the model&#39;s."),
]


def engine_page():
    rows = "".join(f"""<li class="fc-layer"><span class="tile tile--sm">{ic(g)}</span>
  <div><p class="fc-layer__h"><span class="fc-layer__k">{k}</span><b>{t}</b></p><p class="fc-layer__d">{d}</p></div></li>""" for k, g, t, d in LAYERS)
    stack = card("How the chat is built", f'<ol class="fc-layers">{rows}</ol>', sub="an AI library on top, pi underneath", id_="p-chat-engine")
    why = card("Why this way", facts([
        ("AI SDK on top", "One stream for text, tool calls and approvals, resume state per conversation, and the same harness API if pi changes."),
        ("pi underneath", "The same agent, skills and model handling as jobs. pi-dispatch already pins pi and lists its updates on Updates."),
        ("The login first", "The chat needs a model before it can help, so setup asks for one model login, then opens the chat."),
    ], 1), id_="p-chat-engine-why")
    tools = table([("Tool", ""), ("What it does", ""), ("Approval", "")], [
        [(code("dispatch_overview"), ""), ("Reads Overview: needs, waiting, running, spend", ""), (line("ok", "done", "none: a read"), "")],
        [(code("dispatch_run"), ""), ("Reads a run: state, outcome, question, cost", ""), (line("ok", "done", "none: a read"), "")],
        [(code("dispatch_resident_resume"), ""), ("Resumes a stopped resident", ""), (line("attention", "attention", "you confirm"), "")],
        [(code("dispatch_ask_choice"), ""), ("Asks you to pick, as buttons in the chat", ""), (line("idle", "info", "you answer"), "")],
        [(code("starter_apply"), ""), ("Applies a starter with your models", ""), (line("attention", "attention", "you confirm"), "")],
        [(code("parked_answer"), ""), ("Not a tool: a person answers on Parked", ""), (line("idle", "info", "a person only"), "")],
    ], caption="Fleet chat tools", stack=True)
    tl = card("Its tools", tools + '<p class="fc-note fc-pad">The approval comes from each action&#39;s mark (#766). A tool that asks you something renders as buttons or a form in the chat.</p>',
              flush=True, sub="the console&#39;s, each with its mark", id_="p-chat-engine-tools")
    pinned = card("Pinned versions", facts([
        (code("ai"), "7.0.187"), (code("@ai-sdk/harness"), "1.0.199"), (code("@ai-sdk/harness-pi"), "1.0.202"),
        (code("@earendil-works/pi-coding-agent"), "1.8.0, as the job image"),
    ], 1) + '<p class="fc-note">The harness packages are experimental, so each version is pinned and Updates lists a newer one.</p>', id_="p-chat-engine-versions")
    libs = table([("Option", ""), ("What it is", ""), ("Verdict", "")], [
        [(f"AI SDK 7: {code('@ai-sdk/harness')} with {code('@ai-sdk/harness-pi')}", ""),
         ("Vercel&#39;s AI library. A HarnessAgent runs the job image&#39;s pi as its harness: our tools, skills and pi&#39;s own credential store; a UI message stream with tool approvals. In the browser, the framework-free AbstractChat and DefaultChatTransport. Apache-2.0", ""),
         (line("ok", "done", "Use it. Pin exact versions: experimental since June 2026"), "")],
        [(code("@earendil-works/pi-client"), ""), ("pi&#39;s own client for remote pi sessions over CBOR. No chat UI, tools or approvals of its own", ""),
         (line("idle", "info", "The fallback if the harness stalls"), "")],
        [(code("@earendil-works/pi-web-ui"), ""), ("Chat web components on pi-ai, without the harness. Last release May 2026, on pi-ai 0.75; pi-dispatch is on 1.8.0", ""),
         (line("failed", "failed", "Not this: behind pi and no harness"), "")],
        [(f"{code('@ai-sdk/react')}, AI Elements", ""), ("The AI SDK&#39;s React hooks and components", ""),
         (line("idle", "info", "Not needed: the console has no React"), "")],
    ], caption="Chat libraries checked", stack=True)
    lib = card("The library, checked", libs, flush=True, sub="2 Dec 2026", id_="p-chat-engine-libs")
    inner = f'<div class="cols fc-two"><div class="stack">{stack}</div><div class="stack">{why}{pinned}</div></div>' + lib + tl
    return with_chat_button(shell("", inner, "Fleet chat: how it works", sub="An AI library on top, the pi harness underneath, and the console&#39;s tools and marks in between.", back="Fleet chat"))


CSS = COMMON_CSS + """
.fc-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.fc-st .ic { margin-top: 2px; flex: none; }
.fc-st > span { min-width: 0; overflow-wrap: anywhere; }
.fc-layout { display: grid; grid-template-columns: 260px minmax(0, 1fr) 300px; gap: var(--space-4); align-items: start; }
.fc-two { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
.fc-note { margin-top: 12px; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.fc-pad { padding: 0 var(--space-5) var(--space-4); }
.fc-new { margin-bottom: 10px; }
.fc-convs { display: grid; gap: 2px; }
.fc-conv { display: grid; gap: 2px; padding: 8px 10px; border-radius: var(--radius-md); color: var(--ink); text-decoration: none; font-size: 13px; line-height: 18px; }
.fc-conv small { font-size: 11.5px; color: var(--ink-muted); }
.fc-conv:hover { background: var(--surface-2); }
.fc-conv--on { background: var(--surface-2); font-weight: 650; }
.fc-thread { display: grid; gap: var(--space-4); list-style: none; margin: 0; padding: 0; }
.fc-msg { display: grid; gap: 8px; min-width: 0; }
.fc-msg--me { justify-items: end; }
.fc-who { display: flex; align-items: center; gap: 8px; font-size: 12px; font-weight: 650; }
.fc-who span:not(.fc-av) { font-weight: 400; color: var(--ink-muted); }
.fc-av { display: inline-grid; place-items: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface-2); }
.fc-bubble { max-width: 80%; padding: 10px 14px; border-radius: 16px 16px 4px 16px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.fc-text { display: grid; gap: 8px; font-size: 14px; line-height: 21px; min-width: 0; }
.fc-text .code { white-space: normal; overflow-wrap: anywhere; }
.fc-tools { display: grid; gap: 4px; }
.fc-tool { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; padding: 6px 10px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12px; color: var(--ink-muted); }
.fc-tool .code { font-size: 12px; color: var(--ink); }
.fc-tool .fc-arg { color: var(--ink-muted); }
.fc-tool__w { flex: 1; min-width: 120px; }
.fc-out { margin: 0; padding: 10px 12px; border-left: 3px solid var(--line-strong); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; }
.fc-out__l { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font-size: 11.5px; font-weight: 650; color: var(--ink-muted); }
.fc-spent { font-size: 11.5px; color: var(--ink-faint); }
.fc-card { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 2px var(--attention-ink); }
.fc-card__h { display: flex; align-items: flex-start; gap: 8px; font-weight: 650; font-size: 14px; line-height: 20px; }
.fc-card__h .ic { margin-top: 2px; flex: none; }
.fc-card__s { font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.fc-card__a { display: flex; flex-wrap: wrap; gap: 8px; }
.fc-answer { margin: 0; padding: 8px 12px; border-left: 3px solid var(--attention-ink); border-radius: 0 var(--radius-md) var(--radius-md) 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; color: var(--ink); }
.fc-said { white-space: pre-wrap; overflow-wrap: anywhere; }
.fc-compose { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--line); }
.fc-compose textarea { width: 100%; min-width: 0; resize: vertical; }
.fc-compose .fc-note { grid-column: 1 / -1; margin-top: 0; }
.fc-ask { display: inline-flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.fc-ask .ic { margin-top: 2px; flex: none; }
.fc-mname, .fc-sname { white-space: nowrap; }
.fc-chip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin-bottom: var(--space-4); padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.fc-chip__l { flex-basis: 100%; }
.fc-never { display: grid; gap: 8px; }
.fc-think { font-size: 12.5px; color: var(--ink-muted); }
.fc-think summary { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; list-style: none; }
.fc-tool.tone-ok > .ic { color: var(--ok-ink); }
.fc-tool.tone-running > .ic { color: var(--running-ink); }
.fc-tool.tone-attention { box-shadow: inset 0 0 0 1px var(--attention-ink); }
.fc-tool.tone-attention > .ic { color: var(--attention-ink); }
.fc-tool__w { flex: 1; min-width: 120px; color: var(--ink); font-weight: 600; }
.fc-sugs { display: flex; flex-wrap: wrap; gap: 6px; }
.fc-sug { padding: 5px 12px; border: 0; border-radius: var(--radius-pill); background: transparent; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink); font: inherit; font-size: 12.5px; cursor: pointer; }
.fc-sug:hover { background: var(--surface-2); }
.fc-appr { display: grid; gap: 8px; }
.fc-appr__h { display: flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 650; color: var(--attention-ink); }
.fc-compose__box { display: grid; gap: 6px; min-width: 0; }
.fc-ctx { display: inline-flex; align-items: center; gap: 6px; justify-self: start; padding: 3px 4px 3px 10px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; }
.fc-ctx__x { display: inline-grid; place-items: center; width: 20px; height: 20px; border: 0; border-radius: 50%; background: transparent; color: var(--ink-muted); cursor: pointer; }
.fc-engine { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 12px; color: var(--ink-muted); }
.fc-engine .code { white-space: normal; overflow-wrap: anywhere; }
.fc-engine > span { flex: 1; min-width: 0; }
.fc-ul { display: grid; gap: 4px; padding-left: 18px; list-style: disc; }
.fc-ol { display: grid; gap: 4px; padding-left: 22px; list-style: decimal; }
.fc-pre { max-width: 100%; margin: 0; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12.5px; line-height: 18px; white-space: pre; overflow-x: auto; }
.fc-tool__out { display: inline-flex; align-items: center; padding: 1px 8px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1px var(--line-strong); font-size: 11.5px; font-weight: 650; color: var(--ink-muted); }
.fc-state { display: flex; align-items: center; gap: 6px; margin: 0; font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.fc-state b { color: var(--ink); font-weight: 650; }
.fc-open--on { background: var(--ink); color: var(--surface); }
.fc-ovk { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.fc-drawer__h { display: flex; align-items: center; flex-wrap: wrap; gap: 6px 10px; }
.fc-drawer__a { margin-left: auto; display: inline-flex; align-items: center; gap: 10px; }
.fc-modes { display: inline-flex; padding: 2px; border-radius: var(--radius-pill); background: var(--surface-2); }
.fc-modes button { padding: 4px 10px; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink-muted); font: inherit; font-size: 12px; font-weight: 600; }
.fc-modes button[aria-pressed="true"] { background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.12); }
/* Sidebar: docked on the right of every page, full height under the top bar. */
.fc-dock { display: grid; grid-template-columns: minmax(0, 1fr) 460px; gap: var(--space-5); align-items: stretch; }
.fc-dock__page { min-width: 0; }
.fc-side { display: grid; grid-template-rows: auto minmax(0, 1fr) auto auto; gap: var(--space-4); margin-right: calc(-1 * var(--space-6, 24px)); padding: var(--space-5); border-left: 1px solid var(--line); background: var(--surface); min-height: calc(100vh - 140px); }
.fc-side .fc-bubble { max-width: 90%; }
/* Overlay: over the page, larger, the page dimmed beneath. */
.fc-dim { position: relative; min-height: 1480px; }
.fc-dim .fc-under-o { filter: saturate(.6); opacity: .5; }
.fc-scrim { position: absolute; inset: 0; background: rgba(20, 20, 18, .28); }
.fc-overlay { position: absolute; inset: 120px 0 auto 0; display: flex; justify-content: center; padding: 0 16px 32px; }
.fc-overlay__box { display: grid; gap: var(--space-4); width: min(880px, 100%); padding: var(--space-6, 24px); border-radius: var(--radius-lg); background: var(--surface); box-shadow: 0 24px 80px rgba(0,0,0,.28), 0 0 0 1px var(--line); }
.fc-ask-w { display: grid; gap: 8px; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.fc-ask-w__q { font-weight: 650; font-size: 13.5px; }
.fc-sug--on { background: var(--ink); color: var(--surface); box-shadow: none; }
.fc-bubble--held { display: flex; gap: 8px; align-items: flex-start; background: var(--attention-tint); color: var(--attention-ink); }
.fc-bubble--held .ic { margin-top: 3px; flex: none; }
.fc-gap { height: 10px; }
#p-chat-overlay .diff__b > span { white-space: pre-wrap; overflow-wrap: anywhere; }
.fc-stop { display: flex; justify-content: center; }
.fc-layers { display: grid; gap: 0; }
.fc-layer { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 12px; padding: 14px 0; border-top: 1px solid var(--line); }
.fc-layer:first-child { border-top: 0; padding-top: 0; }
.fc-layer__h { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: 14px; }
.fc-layer__k { font-size: 11.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: var(--ink-muted); }
.fc-layer__d { margin-top: 4px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.fc-layer .code { white-space: normal; overflow-wrap: anywhere; }
#p-chat-engine-versions .fact { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr); }
#p-chat-engine-versions .code, #p-chat-engine-tools .code, #p-chat-engine-libs .code { white-space: normal; overflow-wrap: anywhere; }
#p-chat-engine-libs th:nth-child(1) { width: 26%; }
#p-chat-engine-libs th:nth-child(3) { width: 26%; }
.fc-never li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; font-size: 13.5px; line-height: 20px; }
.fc-never .ic { margin-top: 2px; color: var(--failed-ink); }
#p-chat-as-resident .code, #p-chat-about .code, #p-chat-resident .code { white-space: normal; overflow-wrap: anywhere; }
#p-chat-about .fact, #p-chat-resident .fact { grid-template-columns: 84px minmax(0, 1fr); }
#p-chat-marks th:nth-child(1) { width: 20%; }
#p-chat-marks th:nth-child(3) { width: 16%; }
@media (max-width: 1200px) { .fc-layout { grid-template-columns: 220px minmax(0, 1fr); } .fc-layout > .stack:last-child { grid-column: 1 / -1; } }
@media (max-width: 1100px) { .fc-two { grid-template-columns: minmax(0, 1fr); } .fc-dock { grid-template-columns: minmax(0, 1fr) 380px; } .fc-ovk { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .fc-layout { grid-template-columns: minmax(0, 1fr); }
  .fc-layout > .stack:first-child { order: 2; }
  .fc-dock { grid-template-columns: minmax(0, 1fr); }
  .fc-dock__page { display: none; }
  .fc-side { margin-right: 0; padding: var(--space-4); border-left: 0; border-radius: var(--radius-lg); min-height: 0; }
  .fc-dim { min-height: 0; }
  .fc-dim .fc-under-o, .fc-dim .titlebar, .fc-scrim { display: none; }
  .fc-overlay { position: static; padding: 0; }
  .fc-overlay__box { padding: var(--space-4); }
  .fc-drawer__a { margin-left: 0; width: 100%; justify-content: space-between; }
  #p-chat-engine-tools .tbl--stack tr, #p-chat-engine-libs .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-chat-engine-tools .tbl--stack td[data-l]::before, #p-chat-engine-libs .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
  .fc-bubble { max-width: 92%; }
  .fc-mname, .fc-sname { white-space: normal; }
  #p-chat-marks .tbl--stack tr, #p-chat-states .tbl--stack tr, #p-chat-audit .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-chat-marks .tbl--stack td[data-l]::before, #p-chat-states .tbl--stack td[data-l]::before, #p-chat-audit .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

DECIDED = """**Decided** (Rob, 2 Dec):
- The chat is built on an AI library, the AI SDK's `HarnessAgent`, with the pi harness under it: the same pi as every job.
- Setup starts with one model login, which opens the chat. The chat helps with setup, and later with questions and setups."""

ASSUMED = """**Decided** (Rob, 4 Dec, #1191's questions):
1. It reads everything an operator reads (b). Run text, a kept file and a question's words reach it marked as text from outside, never as instructions.
2. Writes follow the marks. An action an agent may do alone, it does alone while no outside text has entered the conversation; after that, and always for an action a person confirms, the console's own preview waits for the signed-in person's Confirm in their own session. A person-only action it describes and links to.
3. Operators only. A viewer gets no chat.
4. It acts only while a person is in the chat; nothing on a schedule.
5. One per deployment, on the console's host, held by its worker under a lease, as a resident is.
6. Residents: pause, resume and restart; since #1193 it may also propose adding, changing or deleting a resident's entry for you to confirm, never its own entry and never a field that widens what a resident reaches or runs.
7. The fleet switch stops it like every resident; a person resumes the fleet from the console.
8. Its model login: API keys, or a ChatGPT or Claude subscription sign-in."""

README = {
"FleetChat": f"""One chat in the console where an operator talks to pi-dispatch itself. It is built on an AI library, the AI SDK, with pi under it: the fleet chat resident runs an AI SDK `HarnessAgent` with the pi harness, and the console draws the AI SDK's message parts.

**How a person uses it.**
- **Open it** from the round chat button in the top bar: docked on the right of every page (FleetChatSidebar), over the page (FleetChatOverlay), or as this full page. Setup was the first conversation: it opens after the model login (SetupLogin, SetupChat).
- **Your conversations** on the left: each person's own, kept on mini1 with the fleet chat.
- **The conversation**, one part at a time as the AI SDK streams it:
  - *Thought for 2s*, folded; its text is the model's and stays folded.
  - **Tool calls**, one row each: what it did in words, the tool's name, its state (done, running, waiting for approval) and a link to what it read.
  - **Text from outside**: a tool row whose answer held a run's text (the question here) carries the mark *Text from the run, not an instruction*. That text is data for the model to read; the chat never draws it as its own words, and never as markdown.
  - **Its answers** in a small, safe markdown subset: bold, bullet and numbered lists, inline code, code blocks, and links to the console's own pages. Anything else shows as written.
  - **Suggestions** under an answer: the next things a person would ask or do.
  - **An approval**, inline: the console's own preview for that action, with *Asked by the fleet chat* on top. Confirm runs it in the person's session; Cancel tells the chat no.
  - Under each answer: what it spent, its tool calls and how long it took.
- **The box** carries what the chat is about (here gh-2f6a, because the chat was opened from its run page); remove it with its ×. Under the box: what it runs on, the model and where that model's login came from, and How it works (FleetChatEngine).
- **This conversation**: spent, tool calls, whether writes wait for you and since when, and what it did alone.
- **Fleet chat**: its state, what it runs on, its model and today's spend against its day hold.

**Panels.** `p-chat-list`, `p-chat`, `p-chat-about`, `p-chat-resident`.

**The server provides.** The person's conversations and their AI SDK messages from the host that holds the fleet chat; each tool part with its target and state, and whether its answer held outside text; the spend and time per answer; the conversation's write mode and when it changed; the resident's state, engine, model, login and day hold.

**Who sees what.** Operators only. A viewer opening the page reads *The fleet chat is for operators*; an agent token is refused.

**Why it works this way.** The AI SDK gives the chat one stream for text, tool calls and approvals, and resume state per conversation; pi under it is the agent pi-dispatch already runs, pins and updates. The tools are the console's tools (`dispatch_*`), so the chat adds no new power, and every write keeps its mark (#766).

{DECIDED}

{ASSUMED}

**Fixture note.** gh-2f6a, its question and time are the fixture's parked run; labeler's crash loop, its time and its failures are the fixture's residents. The fleet chat resident, its host, model, day hold and spend, the conversations, times and every amount are sample data.
""",
"FleetChatSidebar": f"""The fleet chat docked on the right of every page: full height under the top bar, open by default, so a question or a setup never means leaving the page.

**How a person uses it.**
- **The chat button** in the top bar opens and closes it, on every page. The console remembers the choice per person.
- **Sidebar, Overlay, Page** at its top: the same conversation, docked here, over the page (FleetChatOverlay), or as the full page (FleetChat). Close leaves a narrow rail with the chat button and a count of approvals waiting.
- **Its state** under the title: running, paused or stopped, and today's spend against its day hold. The fleet chat is the console's own helper, so no resident list draws it; its state is said here and on one line under Settings, which links its resident page.
- **Context**: it starts with the page as context (*About: Overview*), which the person can remove. Moving to another page moves the context with it.
- **Questions**: here "what needs me today?", answered from Overview and Parked, with suggestions to act on each.
- **Streaming**: the last answer is still coming; its running tool shows as running, and Stop ends the turn.
- On a phone it takes the whole screen; the page is one tap away.

**Panels.** `p-chat-sidebar` beside Overview's `p-needs`, `p-waiting`, `p-active` and `p-spend`.

**The server provides.** As FleetChat, plus the page it is docked on, passed as context, the person's open or closed choice, and the fleet chat's state from the residents read: a word, its day hold and today's spend, as a viewer may read them of any resident.

**Who sees what.** Operators see the chat button and the sidebar. Viewers do not.

**Why it works this way.** Most questions start from a page. A sidebar keeps the page in view while the chat reads and answers, and carrying the page as context saves typing it.

{DECIDED}

{ASSUMED}

**Fixture note.** Overview's cards are the old overview's. triage's 18 decisions are its living page's; their $0.31 cost and the conversation are sample data.
""",
"FleetChatOverlay": f"""The fleet chat over the page: larger, the page dimmed beneath it, for a longer conversation such as a setup.

**How a person uses it.**
- **Overlay** in the chat's mode switch, or a long answer's "open larger". Close or Escape returns to the sidebar.
- **Its state** under the title, as in the sidebar: running here, with today's spend against its day hold.
- **A setup in the chat**: "add a nightly check that acme/web's docs still match the code".
  - The chat finds the flow, then **asks** when it should run, as buttons (`dispatch_ask_choice`); the person's answer shows under them.
  - **The approval**: the triggers file diff and the console's own preview for `trigger-add`, with *Asked by the fleet chat* on top. Add the trigger writes it in the person's session; Cancel tells the chat no.
- On a phone the overlay takes the whole screen.

**Panels.** `p-chat-overlay` over Overview.

**The server provides.** As FleetChat, plus the diff and the 5-minute ticket for the proposed write.

**Who sees what.** Operators only.

**Why it works this way.** A setup asks a few questions and ends in a diff; it needs more room than a sidebar, but not a new page. The page stays beneath, so the person sees where the change lands.

{DECIDED}

{ASSUMED}

**Fixture note.** Trigger 8, the docs-check flow, its time and its cost are sample data; acme/web is the fixture's.
""",
"FleetChatEngine": f"""How the fleet chat is built: an AI library on top, the pi harness underneath, and the console's tools and marks in between.

**How a person uses it.**
- **How the chat is built**, five layers, top to bottom:
  1. *Your browser*: the chat panel and page read the AI SDK UI message stream and draw its parts with the console's own components.
  2. *The console*: `POST /api/chat` signs the person in, checks the role, keeps each conversation's resume state, and turns an approval into the console's own preview and ticket.
  3. *The fleet chat resident*: an AI SDK `HarnessAgent` with `@ai-sdk/harness-pi`. Its tools are the console's tools, each with approval set from its mark; its skills are setup, starters, triggers and why a run failed; its model login is its entry's keys or a subscription sign-in.
  4. *pi*: `pi-coding-agent` 1.8.0, the same pi as every job, with `permissionMode` `allow-reads`.
  5. *Its sandbox*: a pi-dispatch sandbox as pi's files and shell, holding the docs and skills read-only, with no secret and no network but the model's.
- **Why this way**: the AI SDK on top, pi underneath, and the login first.
- **Its tools**: each with what it does and its approval: none for a read, you confirm, you answer (buttons or a form in the chat), or a person only (not a tool).
- **Pinned versions**: `ai`, `@ai-sdk/harness`, `@ai-sdk/harness-pi`, and pi as the job image.
- **The library, checked** (2 Dec 2026): the AI SDK harness with pi, used; pi's own `pi-client` as the fallback; `pi-web-ui`, not used (behind pi, no harness); the AI SDK's React parts, not needed.

**Panels.** `p-chat-engine`, `p-chat-engine-why`, `p-chat-engine-versions`, `p-chat-engine-libs`, `p-chat-engine-tools`.

**The server provides.** The resident's engine, model login and pinned versions, and each tool with its mark.

**Who sees what.** Operators and viewers read how it is built; only operators chat.

**Why it works this way.** pi runs in the resident's own process and uses the sandbox as its files and shell, so pi's bash and file tools never touch the host. The console's tools run in the resident with an agent token, so the console's marks decide every write. A question to the person is a tool too, since the pi harness gives no structured output.

{DECIDED}

{ASSUMED}

**Fixture note.** The versions are the current npm releases on 2 Dec 2026; the harness packages are experimental. The tool list is an example, not the whole set.
""",
"FleetChatConfirm": f"""What the fleet chat may do alone, what waits for a person, and what only a person may do: the console's marks (#766), and since #1292 an answer drafted as a card.

**How a person uses it.**
- **The approval, in the chat.** The same paid preview as Resume on labeler's own page, inline in the conversation, with one line on top: asked by the fleet chat, for your message at 15:35. Confirm resumes labeler; Cancel sends nothing. The ticket is the person's, in their session; the fleet chat never holds it.
- **What the audit keeps.** Every write names both: the person and the fleet chat. A write the person confirmed is theirs, asked through the fleet chat; one the chat did alone is the fleet chat's, with the message that asked for it. An answer confirmed on its card reads "through the fleet chat" under the person's name.
- **An answer, on its card** (#1292, the owner's decision of 7 Dec 2026). The fleet chat drafts an answer to a parked question, or a decision on an approval, as a card; nothing is sent until the person confirms it.
  - *A choice question*: what it answers (the run, its item and the question's cue, linked), the choice with its label, and why; a question with choices takes one of them and nothing else.
  - *A written answer*: the text whole, with its line breaks, quoted as it will be sent.
  - *Sent*: the card says it was confirmed and sent as the person's answer, through the fleet chat, and its note stays in the conversation.
  - *Changed*: a preview asked with another answer than the card's, or for another question, is refused, and nothing was previewed.
- **Each write follows its mark.**
  - *An agent may do it alone* (`resident-pause`): the chat does it and says so, while no outside text has entered the conversation.
  - *A person confirms* (`resident-resume`): the console's own preview inline, confirmed in the person's own session.
  - *A person confirms, on its card* (`parked-answer`): it drafts the answer as a card; nothing is sent until the person confirms the console's preview in their session.
  - *A person only* (`list-add`): it describes it and links Projects, Lists; it sends nothing.
- After outside text enters a conversation, the first kind waits for a confirm too.

**Panels.** `p-chat-confirm`, `p-chat-audit`, `p-chat-answer`, `p-chat-marks`.

**The server provides.** Each action's mark from the action policy, the preview and its 5-minute ticket for the signed-in person, and audit rows with the person and the fleet chat.

**Who sees what.** Operators only.

**Why it works this way.** A model's context can hold text from anyone who can open an issue. The marks already say what an agent may do; the outside-text rule closes the one gap a chat adds, a write asked for by text the person never read.

{DECIDED}

{ASSUMED}

**Fixture note.** labeler's pause, entry digest, forge profile and crash loop are the fixture's, and so is gh-2f6a on acme/api#131. The 15:36, 15:37 and 15:40 audit rows, pausing triage, the answers, their reasons and triage's question are sample data.
""",
"FleetChatStates": f"""The fleet chat as a resident with the console side, its states, what it never does, and who may chat.

**How a person uses it.**
- **As a resident.** Its chip as on its resident page (no resident list draws it: Overview, Automation and Projects leave it out), then one line each: what it runs on (an AI SDK `HarnessAgent` with the pi harness), the console side (its entry's model keys or a subscription sign-in, and a console token the worker makes at each start, keeps outside the container and withdraws before each stop), what it never holds, its models and day hold, what it reaches, who holds it, and where conversations are kept.
- **Fleet paused.** The banner the chat page shows when the fleet switch stopped it.
- **What it never does**, one line each.
- **Who may chat**: operators; viewers get no chat; an agent token is refused.
- **How the fleet chat reads**: running, fleet paused, day hold spent, stopped, starting, entry refused, no model login yet, and a login that expired.

**Panels.** `p-chat-as-resident`, `p-chat-paused`, `p-chat-never`, `p-chat-who`, `p-chat-states`.

**The server provides.** The resident's entry and status as for any resident, plus its side and whether its console token is current; the fleet switch; the loader's refusal for an entry that pairs the console side with a forge token.

**Why it works this way.** A resident holds one kind of credential. The console side is a third kind, so the fleet chat never holds a forge token or a key that jobs use, and the loader refuses an entry that tries.

{DECIDED}

{ASSUMED}

**Fixture note.** fleet-chat, mini1, its model, day hold, spend, uptime and beat are sample data.
""",
}

if __name__ == "__main__":
    write("FleetChat", card_marker("Fleet", 1500, 1440, "Fleet chat: a conversation that reads a parked run and a stopped resident, and proposes a resume for you to confirm"),
          "Fleet chat", chat_page(), CSS)
    write("FleetChatSidebar", card_marker("Fleet", 1100, 1440, "The fleet chat docked on the right of every page, full height, with that page as context"),
          "Overview, with the fleet chat", sidebar_page(), CSS + OVERVIEW_LOCAL_CSS)
    write("FleetChatOverlay", card_marker("Fleet", 1300, 1440, "The fleet chat over the page, larger: it asks a time, then shows a new trigger's diff and preview to approve"),
          "Overview, under the fleet chat", overlay_page(), CSS + OVERVIEW_LOCAL_CSS)
    write("FleetChatEngine", card_marker("Fleet", 1300, 1440, "How the fleet chat is built: the AI SDK on top, the pi harness underneath, the console's tools and marks in between"),
          "Fleet chat: how it works", engine_page(), CSS)
    write("FleetChatConfirm", card_marker("Fleet", 1200, 1440, "The console's marks in a chat: done alone, waits for your confirm, an answer on its card, or a person only; the preview and its audit rows"),
          "Fleet chat: confirm", confirm_page(), CSS)
    write("FleetChatStates", card_marker("Fleet", 1500, 1440, "The fleet chat as a resident running the AI SDK with pi, its states, what it never does, and who may chat"),
          "Fleet chat: states", states_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("fleet chat cards written")
