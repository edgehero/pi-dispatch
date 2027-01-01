"""The steps of a To do, as one part (#1743), 29 Dec.

The owner: when pi wants me to do something, it names a file, and that is hard to find. Fix it in the design. So a step holds the thing
itself. WorkTodo draws the three kinds of step, what always stands with a command, and what happens where pi gave less than that. The
pages that show a To do draw their steps with the same functions (step_, cmd_ and do_ in needs_full.py).

The owner again, 1 Jan: he does what is asked, and then does not send it, so the queue never hears it and what waits for it stays. So a To do
ends where its last step ends (#1872): one button, the same on every page, and a list that says so while nobody pressed it (do_end)."""
from gen_work42 import *

TDN = "**Its steps are built (#1743)**, part of #1675, wherever a request with steps stands: on its task, in Needs you, on the page of an always-on automation and in the terminal. **Not built yet: #1872**, how a To do ends. Today the answer is a form beside the steps, where Done is picked once all are ticked. A To do of an always-on automation has that form on the page of that automation alone: in Needs you and on a task's page it has no answer at all. Also not built: a line that says that a command's file changed since. The step links to its lines as they were when pi asked."
Q = lambda n, t, w: f'<li><i>{n}</i><span><b>{t}</b><small>{w}</small></span></li>'


def todo_page():
    kinds = wcard("Kinds of step", '<div class="td-3">' + "".join(f"<div>{do_([s])}</div>" for s in (S_CMD(), step_("Send this mail", ("comment", "From your own mail"), CARRIER_MAIL, "Paste what they write with Done."), S_PAGE(), step_("Swap the batteries", ("box", "At the UPS, beside mini1"), '<ol class="rq-ol"><li>Open the front panel: one screw at the bottom.</li><li>Pull the tray out by its tab.</li><li>Put the new ones in, red lead first.</li></ol><p class="do-f"><a class="link" href="#" target="_blank" rel="noopener">The UPS manual, page 14</a></p>', "The UPS no longer says RB.", hand=True))) + "</div>",
                  id_="p-wtd-kinds", sub="run a command, send a message, open a page, use your hands")
    role = "<mark>shop-test-api-4f21</mark>"
    chain_ = wcard("Steps that build on each other", do_([
        step_("Find the name of the role", TERM, cmd_("aws iam list-roles --query \"Roles[?contains(RoleName,'shop-test-api')].RoleName\" --output text") + value_("The name you see", "shop-test-api-4f21")),
        step_("See if the old right is still there", TERM, cmd_(f"aws iam list-role-policies --role-name {role}"), "Look for <code>old-table-access</code>. Is it not in the list? Then it is gone already.") .replace("</li>", acts(btn("It is not there", "", "minus")) + "</li>"),
        step_("Delete that one right", TERM, warn_("This deletes one right on the test stack. It can&#39;t be taken back.") + cmd_(f"aws iam delete-role-policy --role-name {role} --policy-name old-table-access"), "It says nothing when it worked. Do step 2 again to see that it is gone.")]), id_="p-wtd-chain", sub="what you fill in once stands in the next commands")
    has = wcard("What stands with every step", '<ol class="td-q">' + Q(1, "What to do", "It begins with a verb, in one line.") + Q(2, "Where", "On your computer, on which page, or at which thing. So you know from your phone if you can do it now.") + Q(3, "The thing itself", "The whole command with Copy, the whole message, or the button that opens the exact page. Never only the name of a file, and never the words in this issue.") +
                Q(4, "What it changes", "In words: 2 secrets of acme/web. What deletes or can&#39;t be taken back says so above the command.") + Q(5, "What you see when it worked", "The words or the names to look for.") + Q(6, "Where a command comes from", "The same as in a file on main, with its lines. Or pi wrote it, and then it says so.") + "</ol>", id_="p-wtd-has")
    own = wcard("When pi wrote the command itself", do_([step_("Free the space that old images take", ("terminal", "On mini2, in Terminal"), cmd_("docker image prune --all --filter until=720h") + f'<p class="do-f do-f--own">{sm("info")}pi wrote this. No file of the project has it, so read it before you run it.</p>', "It removes images older than 30 days that no container uses. It asks before it starts, and says at the end how much came free.", tick=False)]), id_="p-wtd-own")
    phone = wcard("On your phone", do_([step_("Copy the 2 values from 1Password to GitHub", ("terminal", "Needs your computer, in Terminal"), f'<a class="cl-more" href="#">Show the command</a>', tick=False), S_PAGE()], count=False) + acts(btn("Remind me at 19:00", "", "clock"), btn("Another time", "ghost")) + note("A step for a page works here. The one for Terminal waits, and stands on the same page on your computer."), id_="p-wtd-phone")
    secret, does = [S_CMD("ops, 15:41"), S_PAGE("ops, 15:42")], "pi looks if both names are there, never the values, and starts the test. At most $1.00."
    h = lambda x: f'<h3 class="wf-h3 td-e">{x}</h3>'
    end = wcard("How it ends", '<div class="td-3">' +
        f'<div>{h("1. One step is still open")}{do_([secret[0], S_PAGE()])}{do_end("pi", does, 2, 1)}</div>' +
        f'<div>{h("2. Both are ticked")}{do_(secret)}{do_end("pi", does, 2, 2)}</div>' +
        f'<div>{h("3. Pressed, its preview opens in that place")}<p class="pg-say">Tell pi that both are done?</p>' + plain([("eye", "pi looks if both names are there", "Never at the values"), ("play", "The night test starts", "One run, at most $1.00"), ("rerun", "You can take it back", "Until that run starts")]) +
        acts(btn("Yes, tell pi", "primary", sm=False), btn("Not yet", "ghost", sm=False)) + "</div>" +
        f'<div>{h("4. It is off your list")}' + steps_([("done", "You did it", "15:42"), ("now", "pi looks, and tests", "4 minutes"), ("to", "Test the shop before each release", "it waited for this")]) + acts(btn("Tell me when it is done", "", "comment"), btn("Take it back", "ghost", "rerun")) +
        '<p class="ask1__t">If a name is missing, pi asks once more, for that one alone.</p></div></div>', id_="p-wtd-end", sub="one button, under the last step")
    row = lambda small, b="": f'<div class="qu"><ul><li{" class=qi-1" if b else ""}><a class="qi" href="#">{mark("todo")}<span><b>Let the live test sign in</b><small>{ptag("web")}{small}</small></span></a>{b}</li></ul></div>'
    lst = wcard("In your list", '<div class="td-l">' + f'<div><p class="qu-h">Your attention</p>{row("33m, 2 steps, holds up a task")}</div>' + f'<div><p class="qu-h">One press</p>{row("both ticked, pi doesn&#39;t know it yet", btn("Done, tell pi", "", "done"))}</div>' +
                f'<div><p class="qu-h td-w">Working</p>' + lines([(sm("running"), "Test the live shop every night", ptag("web") + "pi looks", "")]) + "</div></div>", id_="p-wtd-list", sub="to do, done and not sent, sent")
    same = wcard("On every page where it stands", plain([("home", "Home and the lists", "Done, tell pi, once all is ticked"), ("comment", "Needs you, and the page of its task", "The steps, with the button under them"), ("bolt", "The page of an always-on automation", "The same, and there it says Done, tell triage"),
                ("terminal", "pi-dispatch chat", "After the last step it asks: done? Then it tells pi")]), id_="p-wtd-same", sub="press it once, anywhere")
    less = wcard("When pi only names a file", '<p class="pg-say">Run the command from docs/live-test.md</p><p class="ask1__t">An older request can still have this. pi can write its steps, for at most $0.20.</p>' +
                 acts(btn("Open docs/live-test.md", "", "globe"), btn("Ask pi for the steps", "", "comment")), id_="p-wtd-less")
    gone = wcard("When something was taken out", '<div class="do-c do-c--off"><pre tabindex="0" role="region" aria-label="The command">curl -H "Authorization: Bearer <b>[a secret was here]</b>" https://api.acme.dev/v1/keys</pre></div>' + '<p class="ask1__t">It looked like a key, so pi-dispatch never kept it. There is no Copy, since this would not work.</p>' + acts(btn("Ask pi for the steps", "", "comment")), id_="p-wtd-gone")
    states = wcard("In every state", tile_row(
        state_tile("ready", "Copied", "The button says Copied for 2 seconds. The last line break stays out, so a command of one line waits for your Enter.", ""),
        state_tile("fix", "Copy is not allowed here", "The browser said no. The command is selected, to copy it yourself.", ""),
        state_tile(None, "A long command", "All of it stands there, up to 30 lines. It is never cut, and Copy takes what you see.", ""),
        state_tile("fix", "Its file changed since", "docs/live-test.md has other lines now. Both stand there, and the new one leads.", btn("See both", "")),
        state_tile(None, "Ticked", "The step keeps its line, with who did it and when. Its command folds away.", ""),
        state_tile("todo", "All of them ticked, and you left", "It stays ticked, and becomes one press in every list.", btn("Done, tell pi", "", "done")),
        state_tile(None, "It has one step", "No box to tick. The button under it says it all.", ""),
        state_tile(None, "You press it with a step open", "Its preview names that step, and asks if it is done as well.", ""),
        state_tile(None, "Someone else ticked the last one", "It says who. Anyone who may answer can press the button.", ""),
        state_tile(None, "A task that waits for it", "It says what it waits for, and that this waits for you.", btn("Open the To do", "")),
        state_tile("fix", "It was sent, and its run did not start", "It is back with your ticks and your words. One press sends it again.", btn("Send it again", "", "rerun")),
        state_tile(None, "pi can do a step itself", "It does, before it asks. A To do has only the steps that pi can&#39;t do.", ""),
        state_tile(None, "You don&#39;t agree", "I don&#39;t agree is an answer of every To do, with where each reason leads (#1745).", ""),
        state_tile(None, "A value is not filled in yet", "The next command shows its place, and its Copy waits.", ""),
        state_tile(None, "In your terminal", "pi-dispatch chat shows the same steps, with the command on lines of its own.", ""),
        state_tile(None, "As a viewer", "A To do waits for ops or sam. No step and no command.", "")), id_="p-wtd-states")
    body = kinds + end + lst + chain_ + cols2_(has, own + gone + same) + cols2_(phone, less) + states
    return f'<a class="skip" href="#main">Skip to content</a><main id="main" class="wf-comp">{body}</main>'


CSS43 = """
.td-3 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 30px 36px; align-items: start; }
.td-q { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; } .td-q li { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 12px; } .td-q i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; background: var(--surface-3); font-size: 13px; font-style: normal; font-weight: 700; } .td-q b { font-size: 15px; line-height: 22px; } .td-q small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.td-e { margin: 0 0 14px; } .td-3 .pg-say { margin-bottom: 10px; } .td-3 .pln + .tk__acts, .td-3 .sp + .tk__acts { margin-top: 14px; } .td-3 .ask1__t { margin: 12px 0 0; } .td-l { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px; align-items: start; } .td-l > div { padding: 12px 8px 10px; border-radius: 16px; background: var(--parked-tint); } .td-l > div:last-child { background: var(--surface-2); } .td-l .td-w { color: var(--ink-muted); } .td-l .cl { padding: 0 10px; }
@media (max-width: 860px) { .td-3 { grid-template-columns: minmax(0, 1fr); gap: 18px; } .td-l { grid-template-columns: minmax(0, 1fr); } }
"""
CARDS43 = [("WorkTodo", 2200, 1200, "A To do you can do from where it stands: the command, the page and the place in each step", "The steps of a To do", todo_page)]
README43 = {
    "WorkTodo": rd("The steps of a To do: what do I do, where, and how do I see that it worked?",
                   "- **What to do** is one line that begins with a verb, with a box to tick.\n"
                   "- **Where** stands under it with its glyph: a computer and its Terminal, a page, or a thing in the room. A phone shows the same words, so a person sees at once if it can be done there.\n"
                   "- **The thing itself** is in the step. A command stands there whole, as text, with every line of it, and Copy takes exactly what is seen. A page has a button that opens the place itself, such as the secrets of one repository or a line of a file, never a home page. Work by hand has its small steps and the page of the manual.\n"
                   "- **A message is ready to send**: to whom, its subject, all of its text and its files. It opens in the person's own mail, and pi never sends one.\n"
                   "- **Steps can build on each other.** What a step shows is filled in once, and stands marked in the commands after it. A step that may be over already has a button for that.\n"
                   "- **What it changes, and what you see when it worked** stand under the command. What deletes, or can't be taken back, says so above it.\n"
                   "- **Where a command comes from**: a file on main that has the same lines, with a link to them. Otherwise it says that pi wrote it. pi-dispatch compares the two, and pi can't say so itself.\n"
                   "- **The name of a file is no step**, and neither is in this issue. The tool gives such a step back to pi. For an older request and for one of an always-on automation, the page makes a button of the name, and Ask pi for the steps asks for the rest: its preview is one short run, the request stays, and it gets its steps.\n"
                   "- **A secret never stands in a command.** Where one was, it is taken out, and there is no Copy.\n"
                   "- **On a phone** the steps come before the answer.\n"
                   "- **It ends where its last step ends (#1872).** Right under the steps stands one button, **Done, tell pi**, with what comes of it and the most that may cost. For an always-on automation it has that one's name. It is there from the start, and becomes the filled one once all steps are ticked.\n"
                   "- **A tick tells pi nothing**, and once all are ticked the part says so. With one step there is no box: the button is enough.\n"
                   "- **It never sends by itself.** Done starts a run, and a wrong tick would too. Its preview opens in the place of the button, and it can be taken back until that run starts.\n"
                   "- **Ticked and not sent is one press** in every list, with that button. After it the To do is off the list, and the page names what pi looks at and which task goes on then.\n"
                   "- **What pi asked to have back**, such as an answer or a number, is filled in above the button. Any other answer stands beside the steps, each a press that opens its own form.\n"
                   "- **The same on every page** where a To do stands: one record, so pressing it once ends it everywhere.",
                   ["p-wtd-kinds", "p-wtd-end", "p-wtd-list", "p-wtd-same", "p-wtd-chain", "p-wtd-has", "p-wtd-own", "p-wtd-gone", "p-wtd-phone", "p-wtd-less", "p-wtd-states"],
                   "A To do's steps, up to 8 (`docs/questions.md`, A step holds the thing itself): the place, the command, the page, the message or the small steps, what it changes and what you see then, and where the worker found a command. A step that only names a file goes back to the agent. The button sends the report there is today, with its preview, its note and what pi asked to have back. New in a list: that all steps are ticked and nothing was sent.",
                   "WorkTodoCalm has one with a message, and what a person can do when they don't agree. WorkTaskCalm has one in full, with what comes after Done. The owner, 1 Jan: he can do them and then not submit, so the queue does not know, while other work depends on it. WorkTasksCalm has one with something to buy, and WorkResidentCalm one of an always-on automation. WorkHostCalm uses the same steps, without boxes, for what to try on a machine. The build stops on a step without a place, on one that has no command, no page and is no work by hand, and on a To do without its button under its steps.", TDN),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS43:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + END_CSS + CSS43)
    for name, text in README43.items():
        readme(name, text)
    print("work first, the steps of a To do, written")
