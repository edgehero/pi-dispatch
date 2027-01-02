"""Who looks first when pi asks (#1909), 2 Jan: one model or a council, on the models of a pool, with the whole project to look in.

The owner on 2 Jan: I also need better answer rules, that can also be a council, based on pool models that are mostly subscription based, and
that fully get the right context, also from the project itself.

What was in the way. A question was sorted by a decision model of its own, which no subscription has, and a job never mixes a login with an
API key. So on plans no answer was ever drafted, and a council could only advise. Models were named one by one. A council read two files of the
project, cut to 6 KB, and a question that named another file or issue was never its to judge. And there were two pages for one thing: Answer
rules for a question in words, Council for one with choices.

So there is one page, one ladder and one record. The members are seats, filled from a pool. Each looks in the project by itself, and an answer
always says where it stands."""
from gen_work52 import *
from gen_work50 import CSS50, field_, say

ANS = "**Planned by #1909**, part of #1675. Today answer rules and a project's council are two pages and two settings. Both need a model on an API key to sort a question, so on subscriptions alone nothing is drafted and a council only advises."
LOGIN = {"claude-sonnet-5-5": "Claude Max", "gpt-6.2-sol": "ChatGPT Pro", "gemini-4-neon": "Google AI Ultra", "qwen3-coder": "OpenRouter"}
MIX_ANS = [(a, m, l, k, s, s, n) for a, m, l, k, s, _, n in MIX_API]  # Strong, on a day on which each of its plans has room


def who_(rows, name="who"):
    """Who looks first: one of three, each with what it means for you."""
    return '<ul class="ops opks">' + "".join(f'<li><label class="op opk{" opk--on" if on else ""}"><span class="opk-i">{ic(i)}</span><span><b>{t}</b><small>{w}</small></span><input type="radio" name="{name}"{" checked" if on else ""} aria-label="{t}"></label></li>' for i, t, w, on in rows) + "</ul>"


def seat_(view, looks, model, tone="plan", note_=""):
    """One seat of the council: what it looks for, and which model of the pool sits in it now."""
    return f'<li><h3>{view}</h3><p>{looks}</p><p class="an-m an-m--{tone}"><i></i><span><b>{model}</b><small>{note_ or LOGIN[model]}</small></span></p></li>'


def found_(rows):
    """Where an answer stands: the place, and the words that stand there. Each opens the file, the answer or the issue at that line."""
    return '<ul class="an-f">' + "".join(f'<li>{sm(i)}<span><a href="#"><b>{at}</b></a><small>{says_}</small></span></li>' for i, at, says_ in rows) + "</ul>"


def step4(*rows):
    return '<ol class="an-s">' + "".join(f'<li><i>{n}</i><b>{t}</b><small>{w}</small></li>' for n, (t, w) in enumerate(rows, 1)) + "</ol>"


def one_of(name, rows):
    """One of a few, with a line under each. The first one is picked."""
    return '<ul class="ops">' + "".join(f'<li><label class="op{" op--on" if n == 0 else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{t}</b><small>{w}</small></span></label></li>' for n, (t, w) in enumerate(rows)) + "</ul>"


FOUND = [("box", "docs/api/dates.md, line 12", "All times are UTC, in ISO 8601."), ("box", "api, src/exports/csv.ts, line 41", "toISOString(), for each row"), ("clock", "Your answer of 3 Dec", "Dates in the API: always in UTC.")]


def answers_calm():
    who = wcard("When pi asks you something", who_([("parked", "Only me", "Every question comes straight to me.", False), ("edit", "One model", "It writes the answer. I send it.", False), ("layers", "A council", "Three look, each by itself, and compare.", True)]), id_="p-wansc-who")
    team = wcard("Who is in it", '<ul class="cv an-c">' + seat_("The project", "What the code and the docs say", "claude-sonnet-5-5") + seat_("Your answers", "What you decided before", "gpt-6.2-sol") + seat_("The risk", "What can&#39;t be undone", "gemini-4-neon") + "</ul>" +
                 f'<div class="an-p"><span>From the pool <a class="link" href="#"><b>Strong</b></a></span>{mix_line(MIX_ANS)}</div>', id_="p-wansc-team", sub="a full plan gives its seat to the next", end=btn("Change", "", "layers"))
    far = wcard("It said what you said 8 of 9 times", ten("ooooxoooo.") + '<p class="ask1__t">Counted where you answered before you saw its answer: one in three.</p>' +
                who_([("eye", "It shows me its answer", "I send it, or write my own.", True), ("slot-held", "It answers for me", "Opens at 9 of 10.", False)], "far"), id_="p-wansc-far").replace('<label class="op opk"><span class="opk-i">' + ic("slot-held"), '<label class="op opk nd-off"><span class="opk-i">' + ic("slot-held")).replace('name="far" aria-label="It answers for me"', 'name="far" disabled aria-label="It answers for me"')
    know = wcard("What they look at", plain([("folder", "All of the project, and those beside it", "They search and read. They change nothing."), ("comment", "What pi did until it asked", "With its pictures, and the issue"), ("clock", "What you decided before", "And what pi knows of the project"), ("flag", "The goal it is for", "And its place on the roadmap"), ("edit", "How you decide", "Your own words")]), id_="p-wansc-know", end=btn("Change", "", "edit"))
    may = wcard("What they may answer", '<ul class="setl setl--2">' + swrow("How we do things here", "names, commands and layout") + swrow("How something works", "from the code and the docs") + swrow("What is decided already", "from your answers") + swrow("How big a task is", "what one run does") +
                swrow("The roadmap", "into or out of Now", False) + swrow("The product", "what customers get", False) + "</ul>" + '<h3 class="wf-h3">Always yours</h3><div class="nd-x">' + "".join(f"<span>{x}</span>" for x in ["security", "money over a cap", "what you do by hand"]) + "</div>", id_="p-wansc-may")
    rest = ways("p-wansc-rest", [("pie", "How much it may use", "12 a day, on plans alone"), ("runs", "What it answered", "31 in 30 days"), ("folder", "Projects with their own", "api and ops"), ("bolt", "Automations without it", "Docs nightly"), ("comment", "What pi knows", "the answers you kept"), ("config", "As its file has it", "to change by hand")])
    # under the line
    how = wcard("How they come to one answer", step4(("Each looks by itself", "In the project, before it sees any other answer."), ("Each writes an answer", "With the place where it found it. No place, no answer."), ("They read each other&#39;s", "And each picks the one it would send."), ("pi-dispatch counts", "The same one, all sure, and found in the project. If not, it is yours.")), id_="p-wansc-how")
    start = wcard("Nobody looks first yet", say("Let a council look first?", "On Strong: three models on three plans. It shows you its answer, and you send it.") + plain([("spend", "Paid: nothing", "A little of each plan, and 20% stays free"), ("shield", "They read, and change nothing", "No rights, no keys, no sites")]) + acts(btn("Let a council look first", "primary", "layers", sm=False), btn("One model is enough", "", sm=False)), id_="p-wansc-start", sub="this leads the page then")
    row = lambda n, s, p, w, on: f'<li><label class="op{" op--on" if on else ""}"><span class="op__r" aria-hidden="true"></span><span class="an-o"><b>{n}<small>{s}</small></b>{mix_line(p)}<small>{w}</small></span></label></li>'
    pool = wcard("Change opens this", '<ul class="ops">' + row("Strong", "every project", MIX_ANS, "Fills 3 of 3 seats, each from another maker.", True) + row("Light", "every project", MIX_TALK, "Fills 3 of 3. Small models: quick, and less sure.", False) + row("Reviewers", "every project", MIX_REV, "Fills 2 of 3. Two are enough for a council.", False) + "</ul>" +
                 acts(btn("Use Strong", "primary", "done"), btn("Add a seat", "", "plus"), btn("Pick a model for each seat", "ghost")), id_="p-wansc-pool", sub="the pools your automations draw from")
    full = wcard("When a plan is full", '<p class="ask1__t">Its seat goes to the next model of the pool that is on a plan. Is there none:</p>' + one_of("full", [("It comes to me at once", "Nothing waits for a plan."), ("It waits, two hours at most", "Then it comes to me."), ("A paid model sits in", "At most $0.10 a question, and $1.00 a day.")]), id_="p-wansc-full")
    did = wcard("What it answered opens this", became([("ok", 18, "sent as written"), ("run", 4, "you changed"), ("no", 3, "your own"), ("no", 6, "no answer")], 31, "What became of 31 questions") + plain([("comment", "They did not agree, 4 times", "Two answers, and you chose"), ("info", "They found too little, twice", "Nothing in the project said it")]), id_="p-wansc-did", sub="in 30 days", end='<span class="rn-p"><b>$0.00</b> paid</span>')
    use = wcard("How much it may use opens this", '<div class="nd-f">' + field_("Questions a day", "12", hint="the next one is yours") + field_("Kept free on each plan, in percent", "20", hint="your own work goes first") + field_("Come without its answer, one in", "3", hint="you answer first, and that counts") + field_("Paid models, in dollars a day", "0", hint="0 is never") + "</div>" + acts(btn("Save", "primary", "done"), btn("Cancel", "ghost")), id_="p-wansc-use")
    look = wcard("What they look at, opened", '<ul class="setl setl--2">' + swrow("The code and the docs", "as they are on main") + swrow("The projects beside it", "api and billing") + swrow("Issues and pull requests", "of these projects") + swrow("What pi did until it asked", "its steps, and its change so far") + swrow("Goals and the roadmap", "what the task is for") + swrow("What you decided before", "and what pi knows") + "</ul>" +
                 '<div class="aw-w an-w">' + box_("Read these first", "docs/decisions, AGENTS.md") + box_("Never open", "fixtures/customers") + "</div>" +
                 '<label class="field"><span class="field__label">How you decide</span><textarea class="textarea" rows="3">The smallest change that is whole. Ask me about anything customers pay for.</textarea></label>' + acts(btn("Save", "primary", "done"), btn("Ask pi to draft it", "", "comment")) + '<p class="ask1__t">Files with secrets, other projects and the internet stay shut, whatever stands here.</p>', id_="p-wansc-look")
    seat = wcard("A seat, opened", '<div class="ae-form">' + field("Its name", "The risk") + field("It looks for", "what can&#39;t be undone") + pick_("Who sits in it", "Any model of Strong", "No two seats share a model: one model asked twice agrees with itself.", ("claude-sonnet-5-5", "gpt-6.2-sol")) + "</div>" + acts(btn("Save", "primary", "done"), btn("Take it out", "ghost")), id_="p-wansc-seat")
    own = wcard("Projects with their own", lines_act([(ptag("api"), "A council, and it answers for you<small>9 of 10. Two questions today.</small>", btn("Open", "ghost")), (ptag("ops"), "Only you<small>Every question comes straight to you.</small>", btn("Open", "ghost"))]) + '<p class="ask1__t">web, docs, billing and shop go by this page.</p>' + acts(btn("Give a project its own", "", "plus")), id_="p-wansc-own")
    states = wcard("In every state", tile_row(
        state_tile("decide", "9 of 10: it may answer for you", "The preview says what it may answer, how many a day, and how you take one back.", btn("Let it answer", "", "done")),
        state_tile("ready", "It answers for you", "Since 9 Dec, by ops. Each answer stands on its task, with Take it back.", btn("Only show me", "", "eye")),
        state_tile("fix", "It went back by itself", "Only 8 of its newest 10 were what you said. Each answer waits for you again.", ""),
        state_tile(None, "One model alone", "It writes, and you send. It never answers for you: nobody checks it.", ""),
        state_tile("fix", "Fewer than two models", "A council needs two. Until then one model writes, or the question is yours.", btn("Add a model", "", "plus")),
        state_tile("fix", "A plan has to sign in", "Its seat goes to the next one. The line names the plan.", btn("Sign in", "")),
        state_tile(None, "The pool changed", "With another model in it the 10 start again. Other shares keep them.", ""),
        state_tile(None, "Your changes", "Less applies at once, with Undo. More shows a preview first.", ""),
        state_tile("fix", "A machine is too old", "It can&#39;t hold a council like this. Its questions are yours until it has the new release.", btn("Upgrade mini2", "")),
        state_tile(None, "A question in Dutch", "They write an answer, and you send it. Alone they answer English ones.", ""),
        state_tile(None, "You had a rule or a council", "Both stand here as they were: the same kinds, the same limits, the same record.", ""),
        state_tile(None, "As a viewer", "Who looks first, and how often it was right. No notes, and nothing to press.", "")), id_="p-wansc-states")
    return calm("Tasks", "Answers", "Who looks first when pi asks, before you do.", who + team + cols2_(far, know) + may + rest, crumbs=("Tasks",), tabs=views(["Every project", "api", "ops"], "Every project", "Whose answers"),
                below=how + cols2_(start, full) + cols2_(pool, use + did) + look + cols2_(seat, own) + states)


def ready_calm():
    each = lambda t, m, w, rows, s: f'<li><h3>{t}<small>{m}, {LOGIN[m]}</small></h3><p>{w}</p>{rows}<small>{s}</small></li>'
    small = lambda *r: '<p class="an-k">' + "".join(f'<a class="link" href="#">{x}</a>' for x in r) + "</p>"
    ask = (f'<section class="wf-card an-a" id="p-wardc-ask" data-panel data-ask><header class="rq-h">{mark("ask")}{ptag("web")}<span>Export billing data asks</span><a class="link" href="#">web#548, on GitHub</a><span class="rq-w">12m</span></header>'
           '<h2 class="rq-q">Which time zone do the times in an export use?</h2><div class="an-b"><div>'
           f'<p class="an-y">{ic("done")}<b>Three looked, and all say the same</b></p><textarea class="textarea" rows="4" aria-label="The answer">UTC, in ISO 8601 with a Z at the end, as the API does. Show local time on the page only, never in the file.</textarea>{FILES}'
           + acts(btn("Send this answer", "answer", "comment", sm=False), btn("Write my own", "", "edit", sm=False)) + f'</div><div><h3 class="dm-h">Where they found it</h3>{found_(FOUND)}</div></div></section>')
    votes = wcard("What each one found", '<ul class="cv">' + each("The project", "claude-sonnet-5-5", "The docs and the code both use UTC.", small("dates.md", "csv.ts"), "sure, read 31 files") + each("Your answers", "gpt-6.2-sol", "You said it for the API on 3 Dec.", small("Dates in the API"), "sure, read 9 answers") + each("The risk", "gemini-4-neon", "Nobody has used an export yet, so it can change.", small("api#131", "the goal"), "sure, read 12 files") + "</ul>", id_="p-wardc-each", end='<a class="link" href="#">In full</a>')
    looked = wcard("Where they looked", plain([("folder", "web and api", "40 files, as they are on main"), ("comment", "What pi did until it asked", "6 steps, and its change so far"), ("clock", "9 earlier answers of yours", "1 is about this"), ("flag", "Exports everywhere", "the goal it is for")]), id_="p-wardc-looked", end='<a class="link" href="#">All of it</a>')
    gap = wcard("What they did not find", plain([("info", "What a customer in another zone expects", "No page, issue or answer says it")]) + acts(btn("Tell them where it is", "", "plus")), id_="p-wardc-gap")
    used = wcard("What it used", plain([("spend", "Paid: nothing", "About 1% of each of 3 plans"), ("clock", "4 minutes", "on mini1")]), id_="p-wardc-used")
    rest = ways("p-wardc-rest", [("done", "How it was counted", "every check held"), ("runs", "Its three runs", "one for each plan"), ("config", "Who looks first", "the council of every project")])
    # under the line
    opt = lambda t, w, on: f'<li><label class="op{" op--on" if on else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{t}</b><small>{w}</small></span></label></li>'
    split = wcard("When they don&#39;t agree", '<h2 class="rq-q">May an export hold more than 10,000 rows?</h2><div class="an-b"><div><h3 class="dm-h">Your answer</h3><ul class="ops">' + opt("No, 10,000 at most", "The project and The risk. The queue stops a job after 60 seconds.", False) + opt("Yes, in several files", "Your answers. On 9 Dec you said: never cut a customer&#39;s data.", False) + "</ul>" + acts(f'<button class="btn" type="button" disabled>Send</button>', btn("Write my own", "", "edit", sm=False)) + "</div><div>" +
                  '<h3 class="dm-h">Where they found it</h3>' + found_([("box", "api, src/queue/limits.ts, line 8", "timeoutSeconds: 60"), ("clock", "Your answer of 9 Dec", "Never cut a customer&#39;s data. Split it."), ("box", "docs/exports.md, line 30", "A file holds up to 10,000 rows.")]) + "</div></div>", id_="p-wardc-split", sub="nothing is picked for you")
    lost = wcard("When they find too little", say("Nothing in the project says it", "So nobody guessed, and the question is yours.") + '<label class="field"><span class="field__label">Or tell them where it is</span><input class="input" type="text" placeholder="A file, a folder, an issue, or words"></label>' + acts(btn("Look again", "", "rerun"), btn("Always read this", "ghost", "folder")), id_="p-wardc-lost")
    self_ = wcard("When it answered for you", f'<ul class="sm-l an-l"><li>{gmark("ok")}<span><b>UTC, in ISO 8601</b><small>The council of api answered at 14:31, 3 of 3. pi goes on.</small></span>{btn("Take it back", "", "rerun")}</li></ul>' + f'<div class="an-t">{found_(FOUND[:2])}</div>', id_="p-wardc-self", sub="on the task, and on Home for a day")
    line = wcard("In the list", '<ul class="sm-l an-l">' + "".join(f"<li>{mark('ask')}<span><b>{t}</b><small>{w}</small></span>{b}</li>" for t, w, b in [
        ("Which time zone do the times in an export use?", "web. The answer is ready, 3 of 3.", btn("Read and send", "")), ("May an export hold more than 10,000 rows?", "web. Two answers: you choose.", btn("Choose", "")), ("Who signs the billing contract?", "billing. Nothing in the project says it.", btn("Answer", ""))]) + "</ul>", id_="p-wardc-line", sub="in Needs you")
    first = wcard("When you answer first", '<h2 class="rq-q">How long do we keep an export file?</h2><p class="ask1__t">They have an answer. Yours first: so you see whether they would have said the same.</p><textarea class="textarea" rows="2" aria-label="Your answer" placeholder="Your answer"></textarea>' + acts(btn("Send mine", "answer", "comment"), btn("Show me theirs", "", "eye")), id_="p-wardc-first", sub="one in three, until it is proven")
    same = wcard("Then you see theirs", '<div class="an-t an-2">' + '<div><h3 class="dm-h">You said</h3><p>30 days, then delete it.</p></div><div><h3 class="dm-h">They said</h3><p>Delete each file after 30 days, as the logs are.</p></div></div>' + '<p class="an-y"><b>Is that the same?</b></p>' + acts(btn("Yes, the same", "", "done"), btn("No", "")), id_="p-wardc-same", sub="your answer has gone already")
    busy = wcard("While they look", f'<ul class="sm-l an-l"><li>{gmark("ok")}<span><b>The project</b><small>has its answer</small></span></li><li>{gmark("work")}<span><b>Your answers</b><small>reads what you said before</small></span></li><li>{gmark("work")}<span><b>The risk</b><small>reads src/exports</small></span></li></ul>' + acts(btn("Answer it now", "", "comment")), id_="p-wardc-busy", sub="not in Needs you yet, 10 minutes at most")
    states = wcard("In every state", tile_row(
        state_tile(None, "A question with choices", "Each picks one. The one they all pick is marked, and you still press Send.", ""),
        state_tile(None, "Several questions at once", "An answer for each. They send them together only where all hold.", ""),
        state_tile(None, "One model wrote it", "It says so, and by whom. Nobody checked it.", ""),
        state_tile(None, "One was not sure", "Its answer stands there with why. It counts as no agreement.", ""),
        state_tile("fix", "One did not finish", "Two are enough to show you an answer, and never to send one.", ""),
        state_tile("fix", "Words that tried to lead them", "One saw orders in the issue. All stop, nothing is marked, and it names the place.", ""),
        state_tile(None, "A place changed since", "The file is not as they read it. The line says so, and nothing is sent by itself.", btn("Look again", "", "rerun")),
        state_tile(None, "You changed a word", "Your words go. Theirs stay beside them, to compare.", ""),
        state_tile(None, "It leans on something outside", "A page, a mail or another project. They can&#39;t open it, so it is yours.", ""),
        state_tile(None, "You answered first", "Yours stands. Theirs is kept beside it, and counts.", ""),
        state_tile("ready", "Keep this answer", "For next time. It keeps the places it stands on, and asks again when one changes.", ""),
        state_tile(None, "As a viewer", "That it was answered, by how many, and no word of it.", "")), id_="p-wardc-states")
    return calm("Tasks", "Needs you", "", ask + votes + cols2_(looked, gap + used) + rest, crumbs=("Tasks",), here="web#548",
                below=split + cols2_(line, lost) + cols2_(first, same) + cols2_(self_, busy) + states)


CSS53 = """
.opks { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; } #p-wansc-far .opks { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } #p-wansc-far .ten { margin: 2px 0 10px; } #p-wansc-far .ask1__t { margin: 0 0 16px; }
#p-wansc-pool .op--on, #p-wansc-full .op--on { background: none; border-color: var(--ink); box-shadow: inset 0 0 0 1px var(--ink); } #p-wansc-pool .op--on .op__r, #p-wansc-full .op--on .op__r { background: var(--panel, var(--surface)); border-color: var(--ink); box-shadow: inset 0 0 0 4px var(--ink); }
.an-c > li > p { margin: 0; } .an-c > li > h3 { margin: 0 0 2px; } .an-m { display: flex; align-items: flex-start; gap: 10px; margin-top: 14px !important; } .an-m > i { flex: none; width: 10px; height: 10px; margin-top: 6px; border-radius: 3px; background: var(--running); } .an-m--paid > i { background: var(--ink); } .an-m b { display: block; font-size: 14.5px; line-height: 21px; overflow-wrap: anywhere; } .an-m small { color: var(--ink-muted); font-size: 13px; }
.an-p { display: grid; grid-template-columns: auto minmax(0, 1fr); align-items: center; gap: 18px; margin-top: 18px; font-size: 14.5px; } .an-o { display: grid; gap: 6px; flex: 1; } .an-o > b > small { display: inline; margin-left: 8px; font-weight: 400; }
.an-s { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 20px; } .an-s > li { display: grid; gap: 4px; align-content: start; } .an-s i { display: grid; place-items: center; width: 30px; height: 30px; margin-bottom: 6px; border-radius: 999px; background: var(--surface-2); font-style: normal; font-weight: 700; font-size: 14px; } .an-s b { font-size: 15px; line-height: 21px; } .an-s small { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.an-b { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 16px 36px; align-items: start; margin-top: 14px; } .an-b > div { display: grid; gap: 12px; min-width: 0; justify-items: start; } .an-b .dm-h { margin: 0; } .an-b .textarea { width: 100%; box-sizing: border-box; margin: 0; font-size: 15.5px; line-height: 23px; } .an-b .tk__acts { margin: 0; } .an-b .ops, .an-b .an-f { width: 100%; }
.an-y { display: flex; align-items: center; gap: 10px; margin: 0; font-size: 15.5px; }
.an-f { list-style: none; margin: 0; padding: 0; } .an-f > li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; padding: 11px 0; border-top: 1px solid var(--line); } .an-f > li:first-child { border-top: 0; padding-top: 2px; } .an-f .ic { margin-top: 3px; color: var(--ink-muted); } .an-f a { color: inherit; text-decoration: none; } .an-f a:hover { text-decoration: underline; } .an-f b { font-size: 14.5px; line-height: 21px; overflow-wrap: anywhere; } .an-f small { display: block; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.an-k { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13.5px; } .an-w { margin-top: 14px; } #p-wansc-look .field { margin-top: 12px; } #p-wansc-look .textarea { width: 100%; box-sizing: border-box; } #p-wansc-full .ask1__t { margin: 0 0 12px; } .an-t { margin-top: 10px; } .an-2 { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 16px; } .an-2 p { margin: 6px 0 0; font-size: 15px; line-height: 22px; } .an-2 .dm-h { margin: 0; } #p-wardc-same .an-y { margin: 18px 0 10px; } #p-wardc-first .rq-q { font-size: 20px; line-height: 27px; } #p-wardc-first .textarea { width: 100%; box-sizing: border-box; margin: 10px 0; } #p-wardc-gap .tk__acts, #p-wardc-busy .tk__acts { margin-top: 14px; }
@media (max-width: 760px) { .opks .opk-i { display: none; } .opks .opk { grid-template-columns: minmax(0, 1fr) auto; min-height: 0; padding: 13px 16px; } .opks .opk > span { grid-column: 1; grid-row: 1; } .opks .opk > input { grid-column: 2; grid-row: 1; align-self: center; position: static; margin: 0; } .opks, #p-wansc-far .opks, .an-b, .an-2 { grid-template-columns: minmax(0, 1fr); } .an-s { grid-template-columns: minmax(0, 1fr); gap: 16px; } .an-s > li { grid-template-columns: 30px minmax(0, 1fr); column-gap: 12px; } .an-s i { grid-row: 1 / span 2; margin: 0; } .an-p { grid-template-columns: minmax(0, 1fr); gap: 8px; } }
@media (max-width: 560px) { .an-l > li:has(> .btn) { grid-template-columns: 28px minmax(0, 1fr); } .an-l > li > .btn { grid-column: 2; justify-self: start; } }
"""
CARDS53 = [("WorkAnswersCalm", 4900, 1440, "Who looks first when pi asks: you, one model or a council from your pool, how far it may go, and what it looks at in the project", "Answers, calm", answers_calm),
           ("WorkAnswerReadyCalm", 4300, 1440, "A question that comes with its answer: what the council says, where in the project it stands, and what nobody found", "A question with its answer ready, calm", ready_calm)]
README53 = {
    "WorkAnswersCalm": rd("Answers, calm: who looks first when pi asks, and how far may it go?",
                          "- **When pi asks you something**: only you, one model, or a council. One page and one setting, for a question in words, one with choices, and several at once. It takes the place of Answer rules (WorkAnswerRulesCalm) and of a project's council (WorkProjectCouncilCalm).\n"
                          "- **Who is in it**: three seats, each with what it looks for. The pool fills them at each question: another model in each, from another maker where the pool has one, and those on a plan first. A full plan gives its seat to the next.\n"
                          "- **A paid model** sits in only where a person said so, with its dollars a question and a day. On plans alone nothing is paid, and the page never adds the two up.\n"
                          "- **No second model to sort a question.** Each seat says which kind it is, before it sees the others. All have to say the same, and one that says security or money makes it yours.\n"
                          "- **What they look at** is the project itself: they search and read its files as they are on main, those of the projects beside it, the issue, what pi did until it asked, the goal, and what you decided before. They change nothing, and have no keys and no sites.\n"
                          "- **How you decide**, **Read these first** and **Never open** are yours to fill in. pi can draft the first.\n"
                          "- **How far it may go** is a choice of two. It shows you its answer, or it answers for you. The second opens once it said what you said 9 of 10 times.\n"
                          "- **Only an honest time counts**: one in three questions comes without its answer. You answer, and then see theirs (WorkAnswerReadyCalm).\n"
                          "- **One model alone never answers for you**, since nobody checks it.\n"
                          "- **Less applies at once**, with an Undo. More shows a preview first.\n"
                          "- **Every project** goes by one setting, and a project can have its own, on a tab.",
                          ["p-wansc-who", "p-wansc-team", "p-wansc-far", "p-wansc-know", "p-wansc-may", "p-wansc-rest", "p-wansc-how", "p-wansc-start", "p-wansc-full", "p-wansc-pool", "p-wansc-use", "p-wansc-did", "p-wansc-look", "p-wansc-seat", "p-wansc-own", "p-wansc-states"],
                          "One setting in place of `answerRules` and a project's `council`, for every project or for one: who looks first, the seats, the pool, the kinds, the limits, and what may be read. Each seat is a run of its own on the login it drew, so logins and keys never meet in one job. "
                          "The reader a draft has today (`createRepositoryReader`), for each seat and for more than one repository. The pool's draw without the model another seat has. The record of the newest 10 with whether a person had seen the answer.",
                          "The owner, 2 Jan: I also need better answer rules, that can also be a council, based on pool models that are mostly subscription based, and that fully get the right context, also from the project itself.\n\n"
                          "On subscriptions alone a drafted answer was always refused, and a council could only advise: both need a small decision model to sort a question, which no subscription has, and one job never mixes a login with a key. "
                          "A council read two files of the project, cut to 6 KB, and any question that named another file, issue or commit was never its to judge: of pi-dispatch's own 400 newest issues that left 93.\n\n" + BOUND, ANS),
    "WorkAnswerReadyCalm": rd("A question with its answer ready, calm: what do they say, where did they find it, and can I send it?",
                              "- **The answer stands in the field**, in words that can be changed, with Send this answer. Write my own empties it.\n"
                              "- **Where they found it**: the file and the line, an earlier answer, an issue, each with the words that stand there. Each opens that place. An answer without a place is not shown as one.\n"
                              "- **What each one found**: a tile for each seat, with its model, its login, its reason and its places. No colour: purple is for what you have to do.\n"
                              "- **What they did not find** is said too. Tell them where it is opens one field, and they look again.\n"
                              "- **They don't agree**: each answer with who gave it and why. Nothing is picked for you.\n"
                              "- **They find too little**: nobody guesses. The question is yours, and a place you name can be read each time from then on.\n"
                              "- **You answer first**, one time in three until it is proven: the page says that an answer exists, and not what it is. After yours has gone you see theirs, and say whether it is the same. Show me theirs is always there, and then it does not count.\n"
                              "- **It answered for you**: the task says so with the places, and Home for a day. Take it back stops what came of it, and counts against the council.\n"
                              "- **While they look** the question is not in Needs you, for 10 minutes at most. Answer it now is always there.\n"
                              "- It takes the place of a council's page (WorkCouncilCalm), whose checks and runs stand behind The rest of it.",
                              ["p-wardc-ask", "p-wardc-each", "p-wardc-looked", "p-wardc-gap", "p-wardc-used", "p-wardc-rest", "p-wardc-split", "p-wardc-line", "p-wardc-lost", "p-wardc-first", "p-wardc-same", "p-wardc-self", "p-wardc-busy", "p-wardc-states"],
                              "For each seat its answer, its places with file, line, commit and the words it read there, its kind, how sure it is, and what it looked for and did not find. pi-dispatch looks each place up again before it shows one: words that do not stand there are no place. "
                              "For a question in words the second round picks one of the answers of the first, so that it can be counted as choices are. Whether the person had seen the answer when they gave theirs.",
                              "A draft named its sources in a list under it, and a council gave a reason without one. A person could not see whether an answer came from the project or from the model's memory, and had to look it up, which is the work that was to be saved.\n\n" + BOUND, ANS),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS53:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + DO_CSS + END_CSS + CSS43 + CSS44 + CSS50 + POOL_CSS + CSS52 + CSS53)
    for name, text in README53.items():
        readme(name, text)
    print("work first, who looks first when pi asks, calm, written")
