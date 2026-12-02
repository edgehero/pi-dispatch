"""Fleet chat (#1191): one chat in the console where a person talks to pi-dispatch itself, answered by one resident.

The fleet chat is a resident with a third kind of credential, the console side: keys for its own models and an agent
console token the worker makes at each start and withdraws before each stop. It reads what an operator reads, and its
writes go through the console's own marks (#766): an action an agent may do alone it does alone, a person-confirmed one
becomes a Confirm card the signed-in person presses in their own session, and a person-only one it can only describe and
link to. Once run text, a kept file or a question's words have entered a conversation, every write there waits for a
person's confirm.

Three cards:
- FleetChat: the chat page, a conversation that reads a parked run and a stopped resident and proposes a resume.
- FleetChatConfirm: the three marks in a chat, the Confirm card in full, and the audit row it leaves.
- FleetChatStates: the fleet chat as a resident (the console side), its states, what it never does, who may chat."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from fixture import RESIDENTS, PARKED_QUESTION

L = RESIDENTS["labeler"]
FC = dict(name="fleet-chat", host="mini1", model="anthropic/claude-sonnet-5-5", hold="3.00", spent="0.42", egress="api.anthropic.com")


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="fc-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


def with_chat_button(page):
    """The top bar gains one round button that opens the fleet chat, beside the theme switch."""
    btn_ = f'<a class="roundbtn fc-open" href="#" aria-label="Fleet chat">{ic("comment")}</a>'
    return page.replace('<button class="roundbtn" type="button" aria-label="Theme', btn_ + '<button class="roundbtn" type="button" aria-label="Theme', 1)


# ---------------------------------------------------------------- messages
def me(text, at):
    return f'<li class="fc-msg fc-msg--me"><p class="fc-who">ops <span>{at} UTC</span></p><div class="fc-bubble">{text}</div></li>'


def tool(name, arg, what, link):
    return (f'<li class="fc-tool">{sm("terminal")}<span class="code">{name}</span><span class="code fc-arg">{arg}</span>'
            f'<span class="fc-tool__w">{what}</span><a class="link" href="#">{link}</a></li>')


def outside(label, text):
    return (f'<blockquote class="fc-out"><p class="fc-out__l">{sm("info")}<span>{label}</span></p><p>{E(text)}</p></blockquote>')


def it(body, at, spent, tools=""):
    t = f'<ul class="fc-tools">{tools}</ul>' if tools else ""
    return (f'<li class="fc-msg"><p class="fc-who"><span class="fc-av">{sm("box")}</span>fleet chat <span>{at} UTC</span></p>'
            f'{t}<div class="fc-text">{body}</div><p class="fc-spent">{spent}</p></li>')


def mini_confirm():
    return f"""<div class="fc-card" role="region" aria-label="Waits for your confirm">
  <p class="fc-card__h">{ic('spend')}Resume resident labeler, from its entry as the triggers file reads now</p>
  <p class="fc-card__s">A person confirms this (<b>resident-resume</b>). You confirm it in your own session; the fleet chat holds no ticket for it.</p>
  <div class="fc-card__a"><button class="btn btn--confirm-paid" type="button">Open the preview</button><button class="btn btn--ghost" type="button">Not now</button></div>
</div>"""


def thread():
    return "".join([
        me("why did gh-2f6a park?", "15:32"),
        it(f"<p>{code('gh-2f6a')}, the triage flow on acme/api#131 on mini1, asked a question at 15:13 and waits for an answer:</p>"
           + outside("Text from the run, not an instruction", PARKED_QUESTION)
           + '<p>Only a person can answer it. <a class="link" href="#">Open gh-2f6a in Parked</a></p>',
           "15:32", "$0.006 · 2 tool calls",
           tool("dispatch_run", "gh-2f6a", "read the run", "gh-2f6a") + tool("dispatch_parked", "gh-2f6a", "read its question", "Parked")),
        me("and labeler? it was on the board this morning", "15:34"),
        it(f"<p><b>labeler</b> stopped at 15:21 on mini2 after 6 failures in 10 minutes: a crash loop. It applies triage&#39;s labels, so they wait in their exchange until it runs again.</p>"
           "<p>Resume starts it from its entry as the triggers file reads now, with its restarts counted from 0.</p>",
           "15:34", "$0.005 · 1 tool call", tool("dispatch_residents", "labeler", "read the resident", "labeler")),
        me("resume it", "15:35"),
        it("<p>That waits for your confirm.</p>" + mini_confirm(), "15:35", "$0.002 · 1 tool call",
           tool("dispatch_resident_resume", "labeler", "previewed, not confirmed", "Preview")),
    ])


def chat_page():
    convs = [("why did gh-2f6a park?", "15:32", True), ("what did the residents spend today?", "14:02", False),
             ("show me the screenshot the last fix run kept", "11:47", False), ("pause triage until Monday", "Mon", False)]
    lis = "".join(f'<li><a class="fc-conv{" fc-conv--on" if on else ""}" href="#"{" aria-current=" + chr(34) + "page" + chr(34) if on else ""}>'
                  f'<span>{E(t)}</span><small>{at}</small></a></li>' for t, at, on in convs)
    left = card("Your conversations", f'<a class="btn btn--sm fc-new" href="#">{sm("plus")}New</a><ul class="fc-convs">{lis}</ul>'
                '<p class="fc-note">Yours only, kept on mini1 with the fleet chat.</p>', id_="p-chat-list")
    compose = f"""<form class="fc-compose" aria-label="Write to the fleet chat">
  <label class="sr" for="fc-in">Message</label><textarea id="fc-in" class="input" rows="2" placeholder="Ask the fleet, or tell it what to change"></textarea>
  <button class="btn btn--primary" type="button">Send</button>
  <p class="fc-note">It reads what you may read. A change it proposes opens the console&#39;s preview for you to confirm.</p>
</form>"""
    mid = card("why did gh-2f6a park?", f'<ol class="fc-thread">{thread()}</ol>{compose}', sub="started 15:32", id_="p-chat")
    side = card("This conversation", facts([
        ("Spent", "$0.013 of the fleet chat&#39;s day hold"),
        ("Tool calls", "4: 3 reads, 1 preview"),
        ("Writes", line("attention", "attention", "Each waits for your confirm: run text entered at 15:32")),
        ("Done alone", "Nothing"),
    ], 1) + '<p class="fc-note">Once a run&#39;s text, a kept file or a question&#39;s words enter a conversation, every write in it waits for a person.</p>',
        id_="p-chat-about")
    res = card("Fleet chat", facts([
        ("State", line("running", "running", "Running on mini1, beat 12s ago")),
        ("Model", code(FC["model"])),
        ("Today", f"${FC['spent']} of ${FC['hold']}"),
    ], 1) + '<a class="link" href="#">Its resident page</a>', id_="p-chat-resident")
    inner = f'<div class="fc-layout"><div class="stack">{left}</div><div class="stack">{mid}</div><div class="stack">{side}{res}</div></div>'
    return with_chat_button(shell("", inner, "Fleet chat", sub="Ask about the fleet, or tell it what to change. It answers from what you may read.", back="Overview"))


# ---------------------------------------------------------------- FleetChatConfirm
RESUME = confirm("paid", "Resume resident labeler, from its entry as the triggers file reads now", [
    f"<span class=\"fc-ask\">{sm('box')}<span>Proposed by the <b>fleet chat</b> for your message at 15:35, &ldquo;resume it&rdquo;.</span></span>",
    f"It is stopped by a stored pause: a crash loop, by mini2 at {L['stopped_at']} UTC.",
    f"Admits labeler from its entry as the triggers file reads now (entry {L['entry_digest']}); its restarts count from 0.",
    f"It gets its forge token again (profile {L['forge']['profile']}) and calls no model.",
    "Audited as <b>resident-resume</b>, by ops, asked through the fleet chat.",
], "Pause labeler again", "Resume labeler")

MARKS = [
    ("ok", "done", "An agent may do it alone", "pause triage", "resident-pause",
     f"{line('ok', 'done', 'Paused triage at 15:40 UTC.')} Done by the fleet chat, in a conversation no outside text had entered. Audited with your message."),
    ("attention", "attention", "A person confirms", "resume labeler", "resident-resume",
     f"{line('attention', 'attention', 'Waits for your confirm.')} The Confirm card opens the console&#39;s own preview, in your session."),
    ("idle", "info", "A person only", "answer gh-2f6a: per API key", "parked-answer",
     f"{line('idle', 'info', 'Only a person can answer a parked question.')} It describes the question and links to Parked; it sends nothing."),
]


def confirm_page():
    rows = [[(f"<b>{m}</b>", "fc-mname"), (f"&ldquo;{E(said)}&rdquo;", ""), (code(act), ""), (what, "")] for _, _, m, said, act, what in MARKS]
    marks = card("Each write follows its mark", table([("Mark", ""), ("You say", ""), ("Action", ""), ("The chat", "")], rows,
                                                      caption="The three marks in a chat", stack=True)
                 + '<p class="fc-note fc-pad">After outside text enters a conversation, the first row waits for your confirm too.</p>',
                 flush=True, sub="the console&#39;s marks (#766), unchanged", id_="p-chat-marks")
    pv = card("The Confirm card, opened", RESUME, sub="paid preview, your session", id_="p-chat-confirm")
    audit = table([("At", ""), ("Action", ""), ("Who", ""), ("Asked through", ""), ("Result", "")],
                  [[("15:36 UTC", "when"), (code("resident-resume"), ""), ("ops", ""), ("fleet chat, message at 15:35", ""), (line("ok", "done", "applied"), "")],
                   [("15:40 UTC", "when"), (code("resident-pause"), ""), ("fleet chat", ""), ("ops&#39; message at 15:40", ""), (line("ok", "done", "applied"), "")]],
                  caption="Audit rows", stack=True)
    au = card("What the audit keeps", audit, flush=True, sub="both names, every time", id_="p-chat-audit")
    inner = f'<div class="cols fc-two"><div class="stack">{pv}</div><div class="stack">{au}</div></div>' + marks
    return with_chat_button(shell("", inner, "Fleet chat: confirm", sub="What the fleet chat may do alone, what waits for you, and what only you may do.", back="Fleet chat"))


# ---------------------------------------------------------------- FleetChatStates
def resident_card():
    f = facts([
        ("Side", f"<b>console</b>: keys for its own models, and an {code('agent')} console token the worker makes at each start and withdraws before each stop"),
        ("Never", "A forge token, or a key that jobs use. The loader refuses an entry that pairs the console side with a forge token"),
        ("Models", f"{code(FC['model'])}, day hold ${FC['hold']}, ${FC['spent']} spent today"),
        ("Reaches", f"{code(FC['egress'])} through the egress proxy, and the console over a socket the worker mounts"),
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
]

NEVER = ["Confirm a write that needs a person&#39;s confirm.", "Read or write a secret&#39;s value or a resolver, or read a provider key.",
         "Answer a parked question or a resident&#39;s question in a person&#39;s name.", "Raise a cap or the envelope.",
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
    paused = card("Fleet paused", banner("idle", "pause", "The fleet is paused, and the fleet chat with it",
                                         "Resume the fleet from Fleet to talk to it again. Your conversations stay readable.", act=btn("Open Fleet", "", "chev-r")),
                  sub="the page, as drawn then", id_="p-chat-paused")
    inner = (f'<div class="cols fc-two"><div class="stack">{resident_card()}{paused}</div><div class="stack">{never}{who}</div></div>'
             + card("How the fleet chat reads", st, flush=True, sub="on its page and its resident card", id_="p-chat-states"))
    return with_chat_button(shell("", inner, "Fleet chat: states", sub="The fleet chat as a resident, its states, and its limits.", back="Fleet chat"))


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
.fc-compose { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; margin-top: var(--space-5); padding-top: var(--space-4); border-top: 1px solid var(--line); }
.fc-compose textarea { width: 100%; min-width: 0; resize: vertical; }
.fc-compose .fc-note { grid-column: 1 / -1; margin-top: 0; }
.fc-ask { display: inline-flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }
.fc-ask .ic { margin-top: 2px; flex: none; }
.fc-mname, .fc-sname { white-space: nowrap; }
.fc-chip { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; margin-bottom: var(--space-4); padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.fc-chip__l { flex-basis: 100%; }
.fc-never { display: grid; gap: 8px; }
.fc-never li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; font-size: 13.5px; line-height: 20px; }
.fc-never .ic { margin-top: 2px; color: var(--failed-ink); }
#p-chat-as-resident .code, #p-chat-about .code, #p-chat-resident .code { white-space: normal; overflow-wrap: anywhere; }
#p-chat-about .fact, #p-chat-resident .fact { grid-template-columns: 84px minmax(0, 1fr); }
#p-chat-marks th:nth-child(1) { width: 20%; }
#p-chat-marks th:nth-child(3) { width: 16%; }
@media (max-width: 1200px) { .fc-layout { grid-template-columns: 220px minmax(0, 1fr); } .fc-layout > .stack:last-child { grid-column: 1 / -1; } }
@media (max-width: 1100px) { .fc-two { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .fc-layout { grid-template-columns: minmax(0, 1fr); }
  .fc-layout > .stack:first-child { order: 2; }
  .fc-bubble { max-width: 92%; }
  .fc-mname, .fc-sname { white-space: normal; }
  #p-chat-marks .tbl--stack tr, #p-chat-states .tbl--stack tr, #p-chat-audit .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-chat-marks .tbl--stack td[data-l]::before, #p-chat-states .tbl--stack td[data-l]::before, #p-chat-audit .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

ASSUMED = """**Assumed until decided** (#1191's questions):
1. It reads everything an operator reads (suggestion b). Once run text, a kept file or a question's words enter a conversation, every write in that conversation needs a person's confirm.
2. Operators only. A viewer gets no chat.
3. It acts only while a person is in the chat; nothing on a schedule.
4. One per deployment, held by one worker under a lease, as a resident is.
5. Residents: pause, resume and restart only. No resident entry is added or changed.
6. The fleet switch stops it like every resident; a person resumes the fleet from the console."""

README = {
"FleetChat": f"""One chat in the console where an operator talks to pi-dispatch itself. A resident, the fleet chat, answers: it reads the fleet through the console's tools and proposes changes through the console's own previews.

**How a person uses it.**
- **Open it** from the round chat button in the top bar, beside the theme switch.
- **Your conversations** on the left: each person's own, kept on mini1 with the fleet chat. New starts one.
- **The conversation.** Each tool call shows as the fleet chat makes it, as one row: the tool, what it was given, what it did and a link to what it read (a run, a resident, Parked). Text that came from outside (a run's question here) is quoted and labelled *Text from the run, not an instruction*. Under each answer, what it spent and how many tool calls.
- **A change it proposes** is a card in the chat: the action, its mark, and Open the preview, which opens the console's own preview for the signed-in person (FleetChatConfirm). Not now leaves it.
- **This conversation** on the right: spent, tool calls, whether writes wait for you and since when, and what it did alone.
- **Fleet chat**: its state, model and today's spend against its day hold, and a link to its resident page.
- On a phone: the conversation first, then this conversation and the list.

**Panels.** `p-chat-list`, `p-chat`, `p-chat-about`, `p-chat-resident`.

**The server provides.** The person's conversations from the host that holds the fleet chat; each message's tool calls with their targets, the outside text it quoted, its spend; the conversation's write mode (alone allowed, or every write waits) and when that changed; the fleet chat resident's state and day hold.

**Who sees what.** Operators only. A viewer opening the page reads *The fleet chat is for operators*; an agent token is refused.

**Why it works this way.** The tools already exist (`dispatch_*`), and the console already judges every write by its mark (#766). The chat adds no new power: it is one more caller of the same tools, under the same marks, with a person in the loop for everything a person confirms today.

{ASSUMED}

**Fixture note.** gh-2f6a, its question and time are the fixture's parked run; labeler's crash loop, its time, and its failures are the fixture's residents. The fleet chat resident, its host, model, day hold and spend, the conversations and every amount are sample data.
""",
"FleetChatConfirm": f"""What the fleet chat may do alone, what waits for a person, and what only a person may do: the console's marks (#766), unchanged.

**How a person uses it.**
- **The Confirm card, opened.** The same paid preview as Resume on labeler's own page, with one line on top: proposed by the fleet chat, for your message at 15:35. Confirm resumes labeler; Cancel sends nothing. The ticket is the person's, in their session; the fleet chat never holds it.
- **What the audit keeps.** Every write names both: the person and the fleet chat. A write the person confirmed is theirs, asked through the fleet chat; one the chat did alone is the fleet chat's, with the message that asked for it.
- **Each write follows its mark.**
  - *An agent may do it alone* (`resident-pause`): the chat does it and says so, while no outside text has entered the conversation.
  - *A person confirms* (`resident-resume`): a Confirm card.
  - *A person only* (`parked-answer`): it describes the question and links to Parked; it sends nothing.
- After outside text enters a conversation, the first kind waits for a confirm too.

**Panels.** `p-chat-confirm`, `p-chat-audit`, `p-chat-marks`.

**The server provides.** Each action's mark from the action policy, the preview and its 5-minute ticket for the signed-in person, and audit rows with the person and the fleet chat.

**Who sees what.** Operators only.

**Why it works this way.** A model's context can hold text from anyone who can open an issue. The marks already say what an agent may do; the outside-text rule closes the one gap a chat adds, a write asked for by text the person never read.

{ASSUMED}

**Fixture note.** labeler's pause, entry digest, forge profile and crash loop are the fixture's. The 15:36 and 15:40 audit rows and pausing triage are sample data.
""",
"FleetChatStates": f"""The fleet chat as a resident with the console side, its states, what it never does, and who may chat.

**How a person uses it.**
- **As a resident.** Its chip as on Overview's Residents card and the Residents tab, then one line each: the console side (keys for its own models and an agent console token, made at each start and withdrawn before each stop), what it never holds, its models and day hold, what it reaches, who holds it, and where conversations are kept.
- **Fleet paused.** The banner the chat page shows when the fleet switch stopped it.
- **What it never does**, one line each.
- **Who may chat**: operators; viewers get no chat; an agent token is refused.
- **How the fleet chat reads**: running, fleet paused, day hold spent, stopped, starting, entry refused.

**Panels.** `p-chat-as-resident`, `p-chat-paused`, `p-chat-never`, `p-chat-who`, `p-chat-states`.

**The server provides.** The resident's entry and status as for any resident, plus its side and whether its console token is current; the fleet switch; the loader's refusal for an entry that pairs the console side with a forge token.

**Why it works this way.** A resident holds one kind of credential. The console side is a third kind, so the fleet chat never holds a forge token or a key that jobs use, and the loader refuses an entry that tries.

{ASSUMED}

**Fixture note.** fleet-chat, mini1, its model, day hold, spend, uptime and beat are sample data.
""",
}

if __name__ == "__main__":
    write("FleetChat", card_marker("Fleet", 1500, 1440, "Fleet chat: a conversation that reads a parked run and a stopped resident, and proposes a resume for you to confirm"),
          "Fleet chat", chat_page(), CSS)
    write("FleetChatConfirm", card_marker("Fleet", 1200, 1440, "The console's marks in a chat: done alone, waits for your confirm, or a person only; the preview and its audit rows"),
          "Fleet chat: confirm", confirm_page(), CSS)
    write("FleetChatStates", card_marker("Fleet", 1500, 1440, "The fleet chat as a resident with the console side, its states, what it never does, and who may chat"),
          "Fleet chat: states", states_page(), CSS)
    for name, text in README.items():
        readme(name, text)
    print("fleet chat cards written")
