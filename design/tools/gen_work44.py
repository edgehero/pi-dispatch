"""A To do you don't agree with (#1745), 29 Dec.

The owner, with two real To dos: there should be a way to disagree, because most of the time pi can't open the docs and asks me to mail
somebody, while just allowing the site would be better. So a To do says what pi tried first, a site that was closed to it is the first
answer, and I don't agree is an answer with reasons, each of which leads somewhere.

The owner again, 1 Jan, with a To do of an always-on automation: two sites were closed to pi, the page said so, and there was no way to open
them from there. So the button stands on the line that says what was closed (#1872), on every page that shows the To do."""
from gen_work43 import *
from gen_work38 import own, PCD

TDC = "**Built by #1745**, part of #1675, wherever a To do stands: on its task, in Needs you, on the page of an always-on automation and in the terminal. Not built: the state that names a rule that keeps a right from pi. pi-dispatch counts the sites that were refused and no rights, so a To do names one only in the words of the agent. Do this every time is not ticked by itself, as the issue says. **Built by #1872**: a To do ends with one button under its steps, with the other answers beside them, and a closed site has its button on its line, on every page that shows the To do. **Not built yet: #1895**, that a mail ends with I sent it and the task then waits for the answer. As built, a site's line says who opened it only where the list that lets it in is the one they put it on."


def pick(rows, on=0, name="answer"):
    return '<ul class="ops">' + "".join(f'<li><label class="op{" op--on" if i == on else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{a}</b><small>{b}</small>{x}</span></label></li>' for i, (a, b, x) in enumerate(rows)) + "</ul>"


def todo_calm():
    later, mine = ("later", ""), ("later", "yours, on GitHub")
    done_ = wcard("When is it done?", chain([("you", "something to do"), later, later, later, mine]) + '<div class="st-2"><div><h3 class="dm-h">Done means <small>0 of 2 true</small></h3>' + ends([("to", "The order page names the day a parcel arrives", ""), ("to", "It is right for each country in the list", "")]) +
                  '</div><div class="st-f"><p class="dm-w"><b>About 2 hours</b> after pi can go on</p>' + fact("Rounds", "0 of 3") + fact("Paid", "$0.34") + "</div></div>", id_="p-wtdc-done", help_=CHAIN_HELP)
    rest = ways("p-wtdc-rest", [("globe", "What was closed to pi", "1 site, 4 times"), ("runs", "Runs of this task", "2"), ("bolt", "Its automation", "Fix frontend issues"), ("config", "Cost, model and machine", "$0.34 paid")])
    no = wcard("I don&#39;t agree opens this", '<p class="pg-say">What should pi do?</p>' + pick([
        ("Look it up itself", "You let it read a site.", '<span class="td-h"><span class="field__check"><input type="checkbox" checked>parcels.example<small>closed to it 4 times</small></span><input class="input" type="text" placeholder="Another site" aria-label="Another site"></span>'),
        ("Do it itself", "If it lacks something, it asks for that, and not for your work.", ""), ("Do it another way", "In your words.", ""), ("Leave it out", "It is not needed. pi goes on without it, and says so on the issue.", ""), ("I can&#39;t do it", "pi looks for somebody or something else.", "")]) +
        '<textarea class="textarea" rows="2" aria-label="Your words to pi" placeholder="Add your own words"></textarea>' + FILES + '<label class="field__check ak-keep"><input type="checkbox" checked>Do this every time in web</label>' + acts(btn("See what happens", "answer", "eye", sm=False), btn("Back", "ghost", sm=False)), id_="p-wtdc-no")
    lines1 = wcard("Each line has its way out", tried_([
        ("refused", "It could not open parcels.example", "It is on no list. 4 times, in 2 runs", "no work for you", btn("Let pi read it", "", "globe")),
        ("refused", "It could not search the web", "Its search, mcp.exa.ai, is on no list. 5 times, in 5 runs", "no work for you", btn("Let pi search", "", "search")),
        ("refused", "It could not open tracker.example", "It is on no list. Who wrote this name is not known", "", btn("Check this site", "", "eye")),
        ("refused", "It could not open old-carrier.example", "You block it, for everyone", "", btn("Open that list", "", "chev-r")),
        ("globe", "parcels.example is open now", "By ops at 15:42. pi has not looked since", "", btn("Let pi look again", "", "rerun")),
        ("search", "It searched the web", "The newest list it found is from 2024", "", "")]), id_="p-wtdc-tried", sub="on every page, also when an always-on automation asks")
    sure = wcard("Before you send it", '<p class="pg-say">Let pi read parcels.example?</p><h3 class="wf-h3">For whom</h3>' + pick([("Project web", "every automation and task of web", ""), ("Fix frontend issues", "its jobs only", ""), ("Everyone", "every job of every project", ""), ("Any site, for project web", "pi never asks web for a site again", "")]) + '<h3 class="wf-h3">What happens</h3>' +
                 plain([("info", "Where pi has this site from", "It stands in the issue, written by sam"), ("globe", "The site opens within 30 seconds", "What its jobs hold can then be sent there too. You close it again on Network."), ("play", "pi goes on with this task", "One run, at most $1.00"), ("cancel", "This To do ends", "No mail is sent"), ("done", "web keeps it as a rule", "Look on a site first, and ask for the site when it is closed")]) +
                 acts(btn("Allow it, and let pi go on", "answer", "done", sm=False), btn("Cancel", "ghost", sm=False)), id_="p-wtdc-sure")
    on_ = wcard("Then pi goes on, without you", steps_([("done", "You let it read", "parcels.example, 15:42"), ("done", "It found the days", "for 14 countries"), ("now", "It writes them in", "6 minutes"), ("to", "Merge", "yours")]) + acts(btn("Tell me when it is done", "", "comment"), btn("Close the site again", "ghost", "cancel")) +
                '<p class="ask1__t"><b>If the days are not on that site,</b> pi says what it read there, and only then asks you for the mail again.</p>', id_="p-wtdc-on")
    rule = wcard("And it stays that way", '<p class="pg-say">Look on a site before you ask a person to write to somebody. If it is closed to you, ask for the site.</p><p class="ask1__t">By ops, today. It stands on Knowledge, with what is settled for web, and every run of web reads it.</p>' + acts(btn("Change it", "", "edit"), btn("Take it back", "ghost", "rerun")), id_="p-wtdc-rule")
    states = wcard("In every state", tile_row(
        state_tile(None, "Nothing was closed to it", "Its lines say what it tried, without a button. I don&#39;t agree is there.", ""),
        state_tile(None, "More To dos met the same site", "3 more were asked while it was closed. One press lets pi look again for all 4, at most $1.00 each.", btn("Let pi look again for all 4", "", "rerun")),
        state_tile("fix", "You block that site", "It says which list blocks it, and opens that list. Nothing here lets it in.", btn("Open that list", "")),
        state_tile("fix", "The site came from outside", "From a stranger&#39;s comment or a page. Its button says Check this site, and the preview says first who wrote the name.", ""),
        state_tile("decide", "pi lacks a right, not a site", "Do it itself brings one question back: may it have that right, and what does that let in?", ""),
        state_tile(None, "It is a rule that a person does it", "Such as reading a secret. It names the rule, with the way to change it.", btn("Open the rule", "")),
        state_tile(None, "An always-on automation asks", "The site opens for the automation that works on the issue. The preview names it, and the one that asked hears why.", ""),
        state_tile(None, "You disagreed before", "pi can&#39;t ask for the same again, unless it says what changed.", ""),
        state_tile("ready", "Undo", "Until pi starts, you can still take your answer back.", btn("Undo", "", "rerun")),
        state_tile(None, "On the forge", "A comment says that you chose another way. It names no site.", ""),
        state_tile(None, "It is a task of its own", "One quiet line under it. New task opens, filled in. The To do stays open.", '<a class="link" href="#x">Make a task of it</a>'),
        state_tile(None, "A task was made of it", "Made into web#560. Added to web#531. Each is a link, 5 at most.", ""),
        state_tile(None, "As a viewer", "It waits for ops or sam. No site and no reason.", "")), id_="p-wtdc-states")
    return calm("Tasks", "Show when a parcel arrives", f'{ptag("web")} acme/web#556', own("carrier", "p-wtdc-ask") + done_ + rest, crumbs=("Tasks",), here="Show when a parcel arrives", end=btn("Message pi", "", "comment", sm=False) + btn("Stop this task", "", "cancel", sm=False),
                below=lines1 + cols2_(no, sure) + cols2_(on_, rule) + states)


CSS44 = """
.ops { grid-template-columns: minmax(0, 1fr); } .op > span:last-child { min-width: 0; } .td-h .field__check { flex-wrap: wrap; }
.td-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; margin-top: 10px; } .td-h .field__check { display: inline-flex; gap: 8px; align-items: center; font-size: 14.5px; font-weight: 600; } .td-h .field__check small { margin: 0; font-weight: 450; } .td-h .input { flex: 1 1 150px; min-width: 0; }
"""
CARDS44 = [("WorkTodoCalm", 4600, 1440, "A To do on its task, and what you can do when you don't agree with it: let pi read a site, another way, or not at all", "A To do you don't agree with, calm", todo_calm)]
README44 = {
    "WorkTodoCalm": rd("A To do on its task, calm: do I have to do this, or is there a better way?",
                       "- **What pi tried first** stands under what it is about: what it did itself, and where it was stopped. pi-dispatch counts the sites that were closed to its runs, so this is there also when pi leaves it out.\n"
                       "- **A site that was closed to it has its button on that line (#1872)**: Let pi read it, with the words no work for you. It stands above the steps, so a person sees it before they begin. One press opens its preview. It is there on every page, also for a To do of an always-on automation.\n"
                       "- **The search of pi is such a site**, and the line says it in words: it could not search the web. Opening that one helps every task, so its preview has the project picked.\n"
                       "- **A name that somebody else may have written** has Check this site. Its preview says first who wrote the name, or that it is not known.\n"
                       "- **Once it is open** the line says so, and lets pi look again, also for the other To dos that met the same site.\n"
                       "- **The message is ready**: to whom, its subject, all of its text and its files. It opens in the person's own mail. pi never sends one.\n"
                       "- **I sent it** stands under the mail, where another To do has Done, tell pi (#1872, #1895). The mail is all a person can do that day, so it ends the To do, and the task waits for the carrier with the box for their answer open (WorkGiveCalm). **I have it already** opens that box at once. The other answers stand beside it, and each opens its own form.\n"
                       "- **I don't agree** is an answer of every To do, and each of its reasons leads somewhere: a site that opens, a run that tries it itself, another way in your words, or on without it. I can't do it is one of them.\n"
                       "- **The preview** says where pi has the site from, for whom it opens, what that lets out, what the next run may cost, and that the To do ends. The project is picked (#1875), since its next automation would meet the same site. Any site, for that project, is the last choice (#1876).\n"
                       "- **Do this every time** keeps the answer as a rule of the project, so the next run looks before it asks.\n"
                       "- **Make a task of it** (#1860) is one quiet line, for an operator. It opens New task with the words of the To do and the steps that are left, and no word of it is in the address. The To do stays open, and names the task once it is there: Made into web#560.\n"
                       "- **Then pi goes on**, and the page says so. When the site did not have it, pi names what it read before it asks for the work again.",
                       ["p-wtdc-ask", "p-wtdc-done", "p-wtdc-rest", "p-wtdc-tried", "p-wtdc-no", "p-wtdc-sure", "p-wtdc-on", "p-wtdc-rule", "p-wtdc-states"],
                       "What the agent tried (`tried`), the sites that were refused to the runs of the task with where each name comes from, which host is the search of a package that jobs load (new), which other To dos met the same site (new), the five answers, the preview with its level, and the rule of the project (`docs/questions.md`, When you don't agree).",
                       "The owner, 29 Dec: there should be a way to disagree, because most of the time it can't see docs and asks me to email them. And on 1 Jan: the true fix is to give pi those pages, and there is no option for it here.\n\n" + BOUND, TDC),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS44:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + END_CSS + CSS43 + CSS44)
    for name, text in README44.items():
        readme(name, text)
    print("work first, a To do you don't agree with, calm, written")
