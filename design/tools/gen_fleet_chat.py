"""The fleet chat's old look (#1191), drawn now only beside the setup cards that #1365 replaces (gen_starters.py, gen_structure.py). The
Assistant is WorkAssistant, WorkAssistantPage and WorkAssistantChanges (gen_work.py, gen_work19.py), built by #1364. It writes no card,
and build.py does not run it."""
from pulse import *
from pulse import topbar, titlebar
from gen_config2 import table, code, COMMON_CSS
from fixture import RESIDENTS
from gen_overview import OVERVIEW_LOCAL_CSS
L = RESIDENTS["labeler"]
FC = dict(name="fleet-chat", host="mini1", model="anthropic/claude-sonnet-5-5", hold="3.00", spent="0.42", egress="api.anthropic.com")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def with_chat_button(page, on=False):
    """The top bar gains one round button that opens the fleet chat beside any page; pressed while it is open."""
    pressed = ' aria-pressed="true"' if on else ""
    btn_ = f'<a class="roundbtn fc-open{" fc-open--on" if on else ""}" href="#" aria-label="Fleet chat"{pressed}>{ic("comment")}</a>'
    return page.replace('<button class="roundbtn" type="button" aria-label="Theme', btn_ + '<button class="roundbtn" type="button" aria-label="Theme', 1)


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


def it(body, at, spent, tools="", secs=0, after=""):
    t = f'<ul class="fc-tools">{tools}</ul>' if tools else ""
    th = think(secs) if secs else ""
    return (f'<li class="fc-msg"><p class="fc-who"><span class="fc-av">{sm("box")}</span>fleet chat <span>{at} UTC</span></p>'
            f'{th}{t}{f"<div class=fc-text>{body}</div>" if body else ""}{after}<p class="fc-spent">{spent}</p></li>')


def composer(context="gh-2f6a", compact=False):
    chip = f'<span class="fc-ctx">{sm("runs")}About: <b class="code">{context}</b><button class="fc-ctx__x" type="button" aria-label="Remove">{sm("failed")}</button></span>' if context else ""
    return f"""<form class="fc-compose" aria-label="Write to the fleet chat">
  <div class="fc-compose__box">{chip}<label class="sr" for="fc-in">Message</label><textarea id="fc-in" class="input" rows="2" placeholder="Ask about the fleet, or what to set up"></textarea></div>
  <button class="btn btn--primary" type="button">Send</button>
  <p class="fc-engine">{sm("box")}<span>{"pi 1.8.0 · " + code(FC["model"]) if compact else ENGINE + " · " + code(FC["model"]) + ", from " + LOGIN}</span><a class="link" href="#">How it works</a></p>
</form>"""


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
