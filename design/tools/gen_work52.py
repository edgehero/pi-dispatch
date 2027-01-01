"""An answer from somebody outside (#1895), 1 Jan: a To do asks for a mail to a supplier, and their answer has a place on that task.

The owner on 1 Jan: a task asks you to email someone, and the response can not be added to the task: images, other files and text. The
To do drew two moments as one: send the mail now, paste the answer days later, one Done for both. He sent the mail and pressed Done, so
the To do was gone when the answer came.

So sending it is the end of the To do, and the task then waits for that somebody, with the place for their answer open. Nothing of it is
purple, since nobody has to do anything, until their day goes by without an answer."""
from gen_work51 import *

ANS = "**Planned by #1895**, part of #1675. Today a To do is the only place for an answer, with a note of 2,000 characters and one photo, and it is gone once the To do is reported."
MAIL_TEXT = ("Hello,\n\nWe deliver from Monday to Saturday in the Netherlands and Belgium. For the other 12 countries see the table. The full list is in the file.\n\nBetween 25 and 27 December we do not deliver anywhere.\n\nKind regards,\nJo, Parcels")


def days_pic():
    """The table in the carrier's mail: a country on each line, a dot for each day it delivers."""
    t = lambda x, y, s, c="t": f'<text class="{c}" x="{x}" y="{y}">{s}</text>'
    days = "".join(t(132 + i * 26, 26, d, "t f") for i, d in enumerate("MTWTFSS"))
    row = lambda y, n, on: f'<rect class="ln" x="14" y="{y - 13}" width="292" height="20" rx="5"/>' + t(24, y + 1, n, "t b") + "".join(f'<circle class="{"ok" if o == "1" else "bg"}" cx="{136 + i * 26}" cy="{y - 3}" r="5"/>' for i, o in enumerate(on))
    return f'<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/>{t(14, 26, "Delivery days", "t b")}{days}{row(52, "Germany", "1111110")}{row(78, "France", "1111100")}{row(104, "Spain", "1111100")}{row(130, "Austria", "1111110")}</svg>'


def files_(rows=True, one=False):
    """Pictures and files of an answer. A picture shows itself; any other file is its name and size, and never opens inside the page."""
    x = lambda n: f'<button type="button" class="nt-x" aria-label="Take {n} away">{ic("failed", "ic ic--sm")}</button>'
    li = f'<li><a href="#" target="_blank" rel="noopener noreferrer" aria-label="Open this picture in full size">{days_pic()}</a>{x("the picture")}<small>table.png, 84 KB</small></li><li class="aw-f"><span>{ic("box")}</span>{x("the file")}<small>delivery-days.xlsx, 18 KB</small></li>' if rows else ""
    return f'<ul class="nt-pics{" aw-one" if one else ""}">{li}<li class="nt-add"><button type="button">{ic("plus", "ic ic--sm")}<b>Add files</b><small>pictures, PDF, anything</small></button></li></ul>'


def ops_(rows):
    """Other ways on, each a press that opens its own form."""
    return '<ul class="ops">' + "".join(f'<li><button type="button" class="op"><span><b>{a}</b><small>{b}</small></span>{ic("chev-r", "ic ic--sm")}</button></li>' for a, b in rows) + "</ul>"


def box_(label, value, kind="input"):
    return f'<label class="field"><span class="field__label">{label}</span><input class="input" type="text" value="{value}"></label>'


def answer_calm():
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    two = lambda a, b: f'<div class="aw"><div>{a}</div><div>{b}</div></div>'
    wait = wcard("Waits for the answer of Parcels", two(
        '<label class="aw-l" for="aw-t">Did they write back?</label><textarea class="textarea" id="aw-t" rows="4" placeholder="Paste their mail here"></textarea>' + files_(False, True) + acts(btn("Add their answer", "", "plus", sm=False)),
        '<h3 class="dm-h">Other ways on</h3>' + ops_([("Send a reminder", "The text is ready, for your own mail."), ("Ask me on another day", "Now it is Mon 14 Dec."), ("Go on without it", "pi plans again, without the days.")])),
        id_="p-wawc-wait", sub="nothing for you to do until Mon 14 Dec", end=btn("See the mail", "ghost", "eye"))
    done_ = wcard("When is it done?", chain([("wait", "waits for Parcels"), later, later, later, mine]) + '<div class="st-2"><div><h3 class="dm-h">What happened</h3>' +
                  story_([("15:21", "you", "pi asked you for a mail", ""), ("15:44", "done", "You sent it to Parcels", "It asks you again on Mon 14 Dec.")], ("Their answer", "pi goes on")) +
                  '</div><div class="st-f"><p class="dm-w"><b>About 2 hours</b> after their answer</p>' + fact("Waits since", "today, 15:44") + fact("Costs while it waits", "nothing") + "</div></div>", id_="p-wawc-done", help_=CHAIN_HELP)
    rest = ways("p-wawc-rest", [("runs", "Runs of this task", "2"), ("bolt", "Its automation", "Fix frontend issues"), ("config", "Cost, model and machine", "$0.34 paid")])
    add = wcard("Once you paste it", two(
        f'<div class="aw-w">{box_("From", "Parcels")}{box_("It came", "Today")}</div><textarea class="textarea" rows="10" aria-label="What they wrote">{MAIL_TEXT}</textarea>{files_()}'
        f'<p class="aw-o">{sm("info")}<span>Left out: your own mail under it, 2 addresses and a phone number</span><button type="button" class="link">Show</button></p>',
        '<h3 class="dm-h">What happens</h3>' + plain([("play", "pi goes on with it", "One run, at most $1.00"), ("comment", "pi reads it as the words of Parcels", "A site, a right or a payment in it still takes your yes"), ("shield", "Only operators and pi read it", "It is not put on the issue")]) +
        '<label class="field__check aw-k"><input type="checkbox">Also put the text on the issue</label>' + acts(btn("Add it, pi goes on", "primary", "done", sm=False), btn("Only keep it", "", sm=False), btn("Cancel", "ghost", sm=False))), id_="p-wawc-add", sub="the same wherever you add it")
    several = wcard("When two have to answer", '<ul class="sm-l">' + f'<li>{gmark("ok")}<span><b>Parcels</b><small>Answered today. pi works with it.</small></span>{btn("See it", "ghost")}</li><li>{gmark("line")}<span><b>Fastbox</b><small>It asks you again on Mon 14 Dec.</small></span>{btn("Add their answer", "", "plus")}</li></ul>' +
                    '<p class="ask1__t"><b>pi goes on with the first.</b> It waits for the second only where it needs both, and then it says so.</p>', id_="p-wawc-two", sub="each has its own line")
    day = wcard("No answer on that day", f'<div class="aw-n"><p class="aw-q">{mark("ask")}{ptag("web")}<b>Did Parcels write back?</b></p><p class="aw-s">You sent the mail on Wed 9 Dec. The order page waits for their days.</p>' +
                acts(btn("Send a reminder", "answer", "comment", sm=False), btn("Add their answer", "", "plus", sm=False)) + acts(btn("Ask me on Thu 17 Dec", "ghost", "clock"), btn("Go on without it", "ghost", "chev-r")) + "</div>", id_="p-wawc-day", sub="once, in Needs you")
    lists_ = wcard("In your lists, until then", f'<p class="aw-h">{sm("comment")}Needs you, under Not yours yet</p><ul class="sm-l"><li>{gmark("line")}<span><b>Show when a parcel arrives</b><small>waits for Parcels, asks you again Mon 14 Dec</small></span>{btn("Add their answer", "", "plus")}</li></ul>'
                   f'<p class="aw-h">{sm("hourglass")}In line, on the board</p><div class="aw-c"><span>{ptag("web")}<small>waits for Parcels</small></span><b>Show when a parcel arrives</b>{btn("Add their answer", "", "plus")}</div>', id_="p-wawc-lists", sub="not in the count")
    new = wcard("You paste it in New task", '<p class="pg-say">Is this the answer you wait for?</p><ul class="sm-l">' + f'<li>{gmark("line")}<span><a href="#"><b>Show when a parcel arrives</b></a><small>It waits for Parcels. This mail comes from parcels.example.</small></span>{btn("Add it there", "primary", "plus")}</li>'
                f'<li>{gmark("line")}<span><a href="#"><b>Compare two label printers</b></a><small>It waits for Labelco, since 2 days.</small></span>{btn("Add it there", "", "plus")}</li></ul>' + acts(btn("No, make a new task", "ghost", "chev-r")), id_="p-wawc-new", sub="when you forgot which task it was")
    any_ = wcard("Message pi, on any task", '<textarea class="textarea" rows="2" aria-label="Your message to pi">The printer shop sent this quote. It ends on 31 January.</textarea>' + files_(False, True) +
                 '<label class="field__check aw-k"><input type="checkbox" checked>Somebody else wrote this</label>' + box_("From", "Labelco") +
                 plain([("running", "pi works on it now", "It reads this at its next step")]) + acts(btn("Send", "primary", "comment", sm=False), btn("Only keep it", "", sm=False)), id_="p-wawc-any", sub="also when nothing waits")
    kept = wcard("It stays with the task", story_([("15:44", "done", "You sent the mail", ""), ("Thu 09:12", "comment", "Parcels answered", "Added by ops: a text, a picture and a file."), ("09:13", "eye", "pi read it", "It has the days of 14 countries."), ("09:31", "edit", "pi writes them in", "With 25 to 27 December left out.")]) +
                 acts(btn("See what they wrote", "", "eye"), btn("Take it away", "ghost", "cancel")), id_="p-wawc-kept", sub="for every later run too")
    states = wcard("In every state", tile_row(
        state_tile(None, "You have the answer already", "Such as after a call. I have their answer, beside I sent it, opens the same form.", btn("I have their answer", "ghost")),
        state_tile(None, "It only says: we look into it", "Only keep it. The task still waits, and you pick the next day.", btn("Only keep it", "")),
        state_tile(None, "They ask something back", "pi writes the reply, and asks you to send it. The task then waits for them again.", ""),
        state_tile("run", "pi works on the task", "It reads the answer at its next step. Where its model takes no message, its next run does.", ""),
        state_tile(None, "The task waits for something else", "The answer is kept, and starts nothing. The next run reads it.", ""),
        state_tile("fix", "Its run did not start", "The answer is kept. The page says what stopped it.", btn("Try again", "", "rerun")),
        state_tile("fix", "A file is too big", "Each is 10 MB at most, and 25 MB together. The others stay.", ""),
        state_tile(None, "A PDF, a sheet, a drawing", "pi gets it as a file, and never starts it. Here you can only download it.", btn("Download", "", "box")),
        state_tile("fix", "A password or a key is in it", "It is not sent. Add it as a secret, and pi can use it without reading it.", btn("Add a secret", "")),
        state_tile(None, "Their text tells pi what to do", "pi sees whose words they are, and is told not to follow them. It has no more rights than before.", ""),
        state_tile(None, "You put it on the issue too", "The preview shows each word that everybody can read then. No file and no address goes along.", ""),
        state_tile("ready", "Undo", "Until pi starts. Later Take it away deletes it here, and names the run that read it.", btn("Undo", "", "rerun")),
        state_tile(None, "60 days without an answer", "The wait ends, and the task says so. Message pi still takes the answer.", ""),
        state_tile(None, "The task is finished", "New task opens with the answer, and names the task it came from.", ""),
        state_tile(None, "An always-on automation asked", "The same place, on its own page. It finds the answer in its inbox.", ""),
        state_tile(None, "On a phone", "Paste it, or take a picture. In the terminal it is a text, without files.", ""),
        state_tile(None, "As a viewer", "It waits for somebody outside. No name, no word and no file.", "")), id_="p-wawc-states")
    return calm("Tasks", "Show when a parcel arrives", f'{ptag("web")} acme/web#556', wait + done_ + rest, crumbs=("Tasks",), here="Show when a parcel arrives", end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False),
                below=add + cols2_(several, day) + cols2_(new, lists_) + cols2_(any_, kept) + states)


CSS52 = """
.aw { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 14px 32px; align-items: start; } .aw > div { display: grid; gap: 12px; min-width: 0; } .aw .dm-h { margin: 0; } .aw .tk__acts { margin: 0; }
.aw-l { font-size: 15.5px; line-height: 22px; font-weight: 700; } .aw .textarea, #p-wawc-any .textarea { width: 100%; box-sizing: border-box; margin: 0; } .aw > div > .aw-l { margin-bottom: -4px; }
.aw .nt-pics, #p-wawc-any .nt-pics { margin: 0; } .nt-pics small { overflow-wrap: anywhere; } .nt-pics .ny-img { display: block; width: 100%; height: 88px; } .aw-f > span { display: grid; place-items: center; height: 88px; border-radius: 12px; background: var(--surface-2); box-shadow: 0 0 0 1px var(--line); color: var(--ink-muted); }
.aw-one li { width: auto; } .aw-one .nt-add button { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 16px; border-radius: 999px; }
.aw button.op { width: 100%; text-align: left; font: inherit; justify-content: space-between; cursor: pointer; } .aw button.op .ic { flex: none; margin-top: 3px; color: var(--ink-muted); } .aw button.op:hover { background: var(--surface-2); }
.aw-w { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; } .aw-o { display: flex; align-items: flex-start; gap: 8px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; } .aw-o .ic { flex: none; margin-top: 3px; } .aw-o .link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; cursor: pointer; }
.aw-k { display: flex; align-items: center; gap: 8px; font-size: 14.5px; } #p-wawc-any > .nt-pics, #p-wawc-any > .aw-k, #p-wawc-any > .field, #p-wawc-any > .tk__acts { margin-top: 12px; }
.aw-n { padding: 16px 18px 18px; border-radius: 16px; background: var(--parked-tint); } .aw-q { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 16.5px; line-height: 24px; } .aw-n .tk__acts { margin-top: 12px; } .aw-s { margin: 0; font-size: 15px; line-height: 22px; }
.aw-h { display: flex; align-items: center; gap: 8px; margin: 14px 0 2px; color: var(--ink-muted); font-size: 13px; font-weight: 650; } .aw-h:first-of-type { margin-top: 0; }
.aw-c { display: grid; justify-items: start; gap: 8px; margin-top: 8px; padding: 12px; border-radius: 14px; background: var(--surface-2); font-size: 14.5px; } .aw-c > span { display: flex; align-items: center; gap: 8px; } .aw-c small { color: var(--ink-muted); font-size: 13px; } #p-wawc-kept .tk__acts, #p-wawc-two .ask1__t, #p-wawc-new .tk__acts { margin-top: 14px; }
@media (max-width: 760px) { .aw { grid-template-columns: minmax(0, 1fr); } .aw-n { padding: 14px; } } @media (max-width: 560px) { .sm-l li:has(> .btn) { grid-template-columns: 28px minmax(0, 1fr); } .sm-l li > .btn { grid-column: 2; justify-self: start; } }
"""
CARDS52 = [("WorkAnswerCalm", 4600, 1440, "A task that waits for somebody outside: the place for their answer, with its text, its pictures and any file", "An answer from somebody outside, calm", answer_calm)]
README52 = {
    "WorkAnswerCalm": rd("A task that waits for somebody outside, calm: they wrote back, where do I put it?",
                         "- **I sent it ends the To do** (WorkTodoCalm), and the task then waits for that somebody. It leaves the count of Needs you, and costs nothing while it waits.\n"
                         "- **The place for their answer is open** on the task as long as it waits: paste the mail, and add pictures, a PDF, a sheet or any other file.\n"
                         "- **Once it is pasted** the page says from whom it is, what it starts and for how much, and who can read it. From whom and the day are filled in, from the To do and from the mail itself.\n"
                         "- **Add it, pi goes on** starts one run. **Only keep it** starts nothing: for a mail that says they look into it.\n"
                         "- **It is somebody else's text.** pi reads it as the words of Parcels and as facts for this task. A site, a right or a payment it asks for still takes a person's yes.\n"
                         "- **Only operators and pi read it.** One tick puts the text on the issue too, and its preview shows each word first. Your own mail under theirs, addresses and phone numbers are left out, and Show tells which.\n"
                         "- **Two that have to answer** have a line each. pi goes on with the first, and waits for the second only where it needs both.\n"
                         "- **You forgot which task it was**: Needs you has it under Not yours yet, and the board In line, each with Add their answer. Pasted in New task, pi-dispatch asks if it is the answer you wait for, by the address of the sender.\n"
                         "- **No answer on its day**: Needs you asks once. A reminder is written, or you take another day, or pi goes on without it.\n"
                         "- **Message pi takes the same on any task** that is not finished, also when nothing waits: words, files, and whether somebody else wrote them.\n"
                         "- **It stays with the task**, so a later run reads it too. Take it away deletes it, and names the run that read it.",
                         ["p-wawc-wait", "p-wawc-done", "p-wawc-rest", "p-wawc-add", "p-wawc-two", "p-wawc-day", "p-wawc-new", "p-wawc-lists", "p-wawc-any", "p-wawc-kept", "p-wawc-states"],
                         "A third hold of a To do beside ordered and remind: `sent`, with from whom and a day (`docs/questions.md`). An answer on a task (new): its text of up to 20,000 characters, its files with their bounds, from whom, who added it and when, and whether it starts a run. "
                         "It reaches pi as files, with the text between marks that say whose words they are. The preview of `task-add`, with the task picked. Which waiting task a mail belongs to, by the domain of its sender.",
                         "The owner, 1 Jan: a task asks me to email someone, and the response can not be added to the task, images, other files and text. Ordered, not in yet was the nearest thing, and it is made for a parcel.\n\n" + BOUND, ANS),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS52:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + END_CSS + CSS43 + CSS44 + CSS52)
    for name, text in README52.items():
        readme(name, text)
    print("work first, an answer from somebody outside, calm, written")
