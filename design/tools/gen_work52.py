"""Give pi whatever you have (#1895), 1 Jan: words, pictures and any file, from you or from somebody else, wherever you are.

The owner on 1 Jan: a task asks you to email someone, and the response can not be added to the task: images, other files and text. The
To do drew two moments as one, sending now and answering days later, with one Done for both, so the To do was gone when the answer came.

An hour later: think of other ways where you would need to put input like that; is there a way to make it more generic. There are seven
places that take something for pi. Three of them take a picture, and none takes another file. So there is one box, the same in
every place, one kind of wait for what is still to come, and one list of what a task was given. The buttons keep their names, since each
says what happens there."""
from gen_work51 import *

GIV = "**Planned by #1895**, part of #1675. The box on a task's page (`p-wadc-box`) and the list (`p-wadc-kept`) are built; the other places, the wait, a project and the terminal are not. Today seven places take something for pi, each with its own bounds: New task and Add this to it have 4 pictures, a To do one photo where pi asked for it, the others words alone, and none a PDF or another file."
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


def give_calm():
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    two = lambda a, b: f'<div class="aw"><div>{a}</div><div>{b}</div></div>'
    have = btn("I have it", "", "done")
    wait = wcard("Waits for an answer from Parcels", two(
        '<label class="aw-l" for="aw-t">Do you have it?</label><textarea class="textarea" id="aw-t" rows="4" placeholder="Paste it here, or drop files on this page"></textarea>' + files_(False, True) + acts(btn("Add it", "", "plus", sm=False)),
        '<h3 class="dm-h">Other ways on</h3>' + ops_([("Send a reminder", "The text is ready, for your own mail."), ("Ask me on another day", "Now it is Mon 14 Dec."), ("Go on without it", "pi plans again, without the days.")])),
        id_="p-wadc-wait", sub="nothing for you to do until Mon 14 Dec", end=btn("See the mail you sent", "ghost", "eye"))
    done_ = wcard("When is it done?", chain([("wait", "waits for Parcels"), later, later, later, mine]) + '<div class="st-2"><div><h3 class="dm-h">What happened</h3>' +
                  story_([("15:21", "you", "pi asked you for a mail", ""), ("15:44", "done", "You sent it to Parcels", "It asks you again on Mon 14 Dec.")], ("Their answer", "pi goes on")) +
                  '</div><div class="st-f"><p class="dm-w"><b>About 2 hours</b> after their answer</p>' + fact("Waits since", "today, 15:44") + fact("Costs while it waits", "nothing") + "</div></div>", id_="p-wadc-done", help_=CHAIN_HELP)
    rest = ways("p-wadc-rest", [("box", "What it was given", "nothing yet"), ("runs", "Runs of this task", "2"), ("config", "Cost, model and machine", "$0.34 paid")])
    box = wcard("Once you have it", two(
        f'<div class="aw-w">{box_("From", "Parcels")}{box_("It came", "Today")}</div><textarea class="textarea" rows="10" aria-label="What you have">{MAIL_TEXT}</textarea>{files_()}'
        f'<p class="aw-o">{sm("info")}<span>Left out: your own mail under it, 2 addresses and a phone number</span><button type="button" class="link">Show</button></p>',
        '<h3 class="dm-h">What happens</h3>' + plain([("play", "pi goes on with it", "One run, at most $1.00"), ("comment", "pi reads it as the words of Parcels", "A site, a right or a payment in it still takes your yes"), ("shield", "Only operators and pi read it", "It is not put on the issue")]) +
        '<label class="field__check aw-k"><input type="checkbox">Also put the text on the issue</label>' + acts(btn("Add it, pi goes on", "primary", "done", sm=False), btn("Only keep it", "", sm=False), btn("Cancel", "ghost", sm=False))), id_="p-wadc-box", sub="the same box in every place")
    where = wcard("One box, and what it does in each place", '<div class="aw-t">' + "".join(f"<div><b>{a}</b><span>{b}</span></div>" for a, b in [
        ("A question of pi", "It is your answer"), ("Something to do", "It goes along with Done"), ("A task that waits", "The wait ends, and pi goes on"), ("A task pi works on", "pi reads it at its next step"), ("Any other open task", "You choose: pi starts, or it is kept"),
        ("New task", "The task begins with it"), ("An always-on automation", "It is a message to it"), ("Ask pi", "pi answers from it, or puts it where you say"), ("A project", "Each of its tasks can read it")]) + "</div>", id_="p-wadc-where", sub="words, pictures and any file, 25 MB together")
    waits = wcard("One kind of wait", '<ul class="sm-l">' + "".join(f"<li>{gmark('line')}<span><b>{t}</b><small>{w}</small></span>{have}</li>" for t, w in [
        ("Show when a parcel arrives", "an answer from Parcels, until Mon 14 Dec"), ("Buy new UPS batteries", "a parcel, until Sat 12 Dec"), ("Compare two label printers", "a quote from Labelco, until Tue 15 Dec"), ("Put the new logo on the site", "a file from the designer, until Fri 18 Dec"), ("Change how returns work", "a yes from sam, until Fri 11 Dec")]) + "</ul>", id_="p-wadc-waits", sub="in Needs you, under Not yours yet")
    new = wcard("You have something, and forgot for what", '<p class="pg-say">Where does this belong?</p><ul class="sm-l">' + f'<li>{gmark("line")}<span><a href="#"><b>Show when a parcel arrives</b></a><small>It waits for Parcels. This mail comes from parcels.example.</small></span>{btn("Add it there", "primary", "plus")}</li>'
                f'<li>{gmark("line")}<span><a href="#"><b>Compare two label printers</b></a><small>It waits for Labelco, since 2 days.</small></span>{btn("Add it there", "", "plus")}</li>'
                f'<li>{sm("folder")}<span><b>Project web</b><small>For each of its tasks, as a price list or a manual is.</small></span>{btn("Keep it there", "", "box")}</li></ul>' + acts(btn("Find another task", "", "search"), btn("Make a new task of it", "ghost", "plus")), id_="p-wadc-new", sub="pasted or dropped on any page")
    day = wcard("It did not come", f'<div class="aw-n"><p class="aw-q">{mark("ask")}{ptag("web")}<b>Did Parcels write back?</b></p><p class="aw-s">You sent the mail on Wed 9 Dec. The order page waits for their days.</p>' +
                acts(btn("Send a reminder", "answer", "comment", sm=False), btn("I have it", "", "done", sm=False)) + acts(btn("Ask me on Thu 17 Dec", "ghost", "clock"), btn("Go on without it", "ghost", "chev-r")) + "</div>", id_="p-wadc-day", sub="on its day, once, in Needs you")
    several = wcard("When two have to answer", '<ul class="sm-l">' + f'<li>{gmark("ok")}<span><b>Parcels</b><small>Came today. pi works with it.</small></span>{btn("See it", "ghost")}</li><li>{gmark("line")}<span><b>Fastbox</b><small>It asks you again on Mon 14 Dec.</small></span>{have}</li></ul>' +
                    '<p class="ask1__t"><b>pi goes on with the first.</b> It waits for the second only where it needs both, and then it says so.</p>', id_="p-wadc-two", sub="each has its own line")
    given = lambda icon, t, w, b: f'<li>{sm(icon)}<span><b>{t}</b><small>{w}</small></span>{b}</li>'
    kept = wcard("What this task was given", '<ul class="sm-l aw-g">' + given("comment", "The answer from Parcels", "Thu 09:12, by ops. A text, a picture and a file. 2 runs read it", btn("See it", "ghost")) + given("eye", "A photo of the label", "Wed 15:02, by sam, from a phone. 1 run read it", btn("See it", "ghost")) +
                 given("box", "packing-list.pdf, 210 KB", "Wed 14:31, with the task. Every run read it", btn("Download", "ghost")) + "</ul>" + acts(btn("Add something", "", "plus"), btn("Take one away", "ghost", "cancel")), id_="p-wadc-kept", sub="each later run has it too")
    ways_in = wcard("However it reaches you", plain([("plus", "Paste it, or drop files on a page", "The box opens, with the thing of that page picked"), ("eye", "On a phone", "Paste, pick a file, or take a picture"), ("terminal", "In a terminal", "pi-dispatch add acme/web#556 quote.pdf"), ("comment", "To Ask pi", "Add this to the parcel task. It shows you the box first")]), id_="p-wadc-ways", sub="all end in the same box")
    states = wcard("In every state", tile_row(
        state_tile(None, "You have it already", "Such as after a call. I have it already, beside I sent it, opens the same box.", btn("I have it already", "ghost")),
        state_tile(None, "It only says: we look into it", "Only keep it. The task still waits, and you pick the next day.", btn("Only keep it", "")),
        state_tile(None, "They ask something back", "pi writes the reply, and asks you to send it. The task then waits for them again.", ""),
        state_tile(None, "A parcel came", "The To do is back in Needs you, with the steps that are left. A photo can go along.", ""),
        state_tile("run", "pi works on the task", "It reads it at its next step. Where its model takes no message, its next run does.", ""),
        state_tile(None, "The task waits for something else", "It is kept, and starts nothing. The next run reads it.", ""),
        state_tile("fix", "Its run did not start", "It is kept. The page says what stopped the run.", btn("Try again", "", "rerun")),
        state_tile("fix", "A file is too big", "Each is 10 MB at most, and 25 MB together. The others stay.", ""),
        state_tile(None, "A long text", "Past 20,000 characters it goes along as a file. Nothing is cut.", ""),
        state_tile(None, "A PDF, a sheet, a drawing", "pi gets it as a file, and never starts it. Here you can only download it.", btn("Download", "", "box")),
        state_tile("fix", "A password or a key is in it", "It is not sent. Add it as a secret, and pi can use it without reading it.", btn("Add a secret", "")),
        state_tile(None, "Somebody else wrote it", "From says who. pi sees whose words they are, and is told not to follow them. It has no more rights than before.", ""),
        state_tile(None, "You wrote it yourself", "From says you. pi takes it as your words.", ""),
        state_tile(None, "You put it on the issue too", "The preview shows each word that everybody can read then. No file and no address goes along.", ""),
        state_tile("ready", "Undo", "Until pi starts. Later Take one away deletes it here, and names the runs that read it.", btn("Undo", "", "rerun")),
        state_tile(None, "60 days, and it never came", "The wait ends, and the task says so. Message pi still takes it.", ""),
        state_tile(None, "The task is finished", "New task opens with it, and names the task it came from.", ""),
        state_tile(None, "An always-on automation waits", "The same box, on its own page. It finds everything in its inbox.", ""),
        state_tile(None, "As a viewer", "It waits for somebody outside. How many things it was given, and no name, word or file.", "")), id_="p-wadc-states")
    return calm("Tasks", "Show when a parcel arrives", f'{ptag("web")} acme/web#556', wait + done_ + rest, crumbs=("Tasks",), here="Show when a parcel arrives", end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False),
                below=box + cols2_(where, waits + several) + cols2_(new, kept + day) + ways_in + states)


CSS52 = """
.aw { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 14px 32px; align-items: start; } .aw > div { display: grid; gap: 12px; min-width: 0; } .aw .dm-h { margin: 0; } .aw .tk__acts { margin: 0; }
.aw-l { font-size: 15.5px; line-height: 22px; font-weight: 700; } .aw .textarea, #p-wadc-box .textarea { width: 100%; box-sizing: border-box; margin: 0; } .aw > div > .aw-l { margin-bottom: -4px; }
.aw .nt-pics { margin: 0; } .nt-pics small { overflow-wrap: anywhere; } .nt-pics .ny-img { display: block; width: 100%; height: 88px; } .aw-f > span { display: grid; place-items: center; height: 88px; border-radius: 12px; background: var(--surface-2); box-shadow: 0 0 0 1px var(--line); color: var(--ink-muted); }
.aw-one li { width: auto; } .aw-one .nt-add button { display: inline-flex; align-items: center; gap: 8px; min-height: 40px; padding: 0 16px; border-radius: 999px; }
.aw button.op { width: 100%; text-align: left; font: inherit; justify-content: space-between; cursor: pointer; } .aw button.op .ic { flex: none; margin-top: 3px; color: var(--ink-muted); } .aw button.op:hover { background: var(--surface-2); }
.aw-w { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 12px; } .aw-o { display: flex; align-items: flex-start; gap: 8px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; } .aw-o .ic { flex: none; margin-top: 3px; } .aw-o .link { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; cursor: pointer; }
.aw-k { display: flex; align-items: center; gap: 8px; font-size: 14.5px; }
.aw-n { padding: 16px 18px 18px; border-radius: 16px; background: var(--parked-tint); } .aw-q { display: flex; align-items: center; gap: 8px; margin: 0 0 6px; font-size: 16.5px; line-height: 24px; } .aw-n .tk__acts { margin-top: 12px; } .aw-s { margin: 0; font-size: 15px; line-height: 22px; }
.aw-t { display: grid; } .aw-t > div { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); gap: 12px; padding: 11px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; } .aw-t > div:first-child { border-top: 0; } .aw-t span { color: var(--ink-muted); }
.aw-g > li { grid-template-columns: 20px minmax(0, 1fr) auto; } .aw-g > li > .ic { align-self: start; margin-top: 3px; color: var(--ink-muted); } #p-wadc-kept .tk__acts, #p-wadc-two .ask1__t, #p-wadc-new .tk__acts { margin-top: 14px; }
@media (max-width: 760px) { .aw { grid-template-columns: minmax(0, 1fr); } .aw-n { padding: 14px; } } @media (max-width: 560px) { .sm-l li:has(> .btn) { grid-template-columns: 28px minmax(0, 1fr); } .sm-l li > .btn { grid-column: 2; justify-self: start; } .aw-g > li:has(> .btn) { grid-template-columns: 20px minmax(0, 1fr); } }
"""
CARDS52 = [("WorkGiveCalm", 4900, 1440, "Give pi whatever you have: one box for words, pictures and any file, the same in every place, and one wait for what is still to come", "Give pi whatever you have, calm", give_calm)]
README52 = {
    "WorkGiveCalm": rd("Give pi whatever you have, calm: I have something for pi, where do I put it?",
                       "- **One box takes it all**: words, pictures, a PDF, a sheet, a drawing or any other file, from you or from somebody else. It is the same in every place, with the same bounds. Only its button has another name, since that says what happens there: Send, Done, Message pi, Add it.\n"
                       "- **Every place has it**: a question of pi, something to do, a task that waits, any other open task, New task, an always-on automation, Ask pi, and a project, whose things each of its tasks can read.\n"
                       "- **Before anything starts** the box says what does, for how much, and who can read it. **Only keep it** starts nothing. Only operators and pi read it, and one tick puts the text on the issue too.\n"
                       "- **From** says who wrote it. What somebody else wrote reaches pi as their words: a site, a right or a payment in it still takes a person's yes. Your own mail under theirs, addresses and phone numbers are left out, and Show tells which.\n"
                       "- **One kind of wait**: an answer to a mail, a parcel, a quote, a file from a designer, a yes from a colleague. What a person can do today ends the To do, such as **I sent it** (WorkTodoCalm). The task then waits for that, until a day, out of the count of Needs you, and costs nothing.\n"
                       "- **I have it** ends the wait, and is the same button in each list and on the task, where the box stands open as long as it waits.\n"
                       "- **On its day** Needs you asks once. A reminder is written, or you take another day, or pi goes on without it. Two that have to answer have a line each.\n"
                       "- **You forgot for what it was**: paste it or drop it on any page, and pi-dispatch asks where it belongs. What waits for the one who sent it stands first.\n"
                       "- **What this task was given** is one list, with who added it, when, and which runs read it. Each later run has it too. Take one away deletes it.\n"
                       "- **In a terminal** `pi-dispatch add` takes an item and files, and Ask pi takes them in its talk. Both show the same preview.",
                       ["p-wadc-wait", "p-wadc-done", "p-wadc-rest", "p-wadc-box", "p-wadc-where", "p-wadc-waits", "p-wadc-new", "p-wadc-kept", "p-wadc-day", "p-wadc-two", "p-wadc-ways", "p-wadc-states"],
                       "One record of a thing that was given (`INT-GIVEN-THINGS`): its text of up to 20,000 characters, its files with their bounds, from whom, who added it and when, what it belongs to, and whether it starts a run. Each field that takes words for pi today writes one. "
                       "One hold of a To do in place of ordered: `waits`, for what, from whom and until which day (`docs/questions.md`). It reaches pi as files, with the text between marks that say whose words they are. Which waiting task a thing belongs to, by the domain of a mail's sender.",
                       "The owner, 1 Jan: a task asks me to email someone, and the response can not be added to the task, images, other files and text. And an hour later: is there a way to make it more generic, so that it solves several use cases? "
                       "Seven places took something for pi, and none of them a file. A place of its own for a mail would have been the eighth.\n\n" + BOUND, GIV),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS52:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + END_CSS + CSS43 + CSS44 + CSS52)
    for name, text in README52.items():
        readme(name, text)
    print("work first, give pi whatever you have, calm, written")
