"""Setting up, extremely calm (#1762), 29 Dec: a page to add a subscription, then a talk that sets up the rest, and a machine with one line.

The owner on 29 Dec: the setup pages should be extremely calm, just a page to add a subscription or more, and then a chat that walks you
through the basics: your name, what kind of jobs, the starters and projects for them, and git. And adding a host should be extremely
simple, like a Git runner: a script that runs on another computer or server.

It was a list of 8 steps in 6 panels, a second page of 5 panels, and a machine took a form and a file to edit by hand. So the console
starts what it needs by itself, asks one thing at a time, and a new machine gets all it needs from one line that works once."""
from gen_work40 import *
from signin import in_steps

RELEASE = "https://github.com/edgehero/pi-dispatch/releases/download/v5.9.0/install.sh"
BSU = "**Built (#1762), by the rules of #1675**, at `/setup`, but for this. The download says that it is over a gigabyte, not how far it is. It took the place of WorkSetupSteps, whose anchors still open what took their part."
BFR = "**Built (#1762), by the rules of #1675**, at `/setup/talk`, but for this. The one look is a little shorter, so that it stays within 80 words with the names of a real deployment. What a folder asks more, and the steps for GitLab, Forgejo and Azure DevOps, are questions of their own. Let another machine help opens Add a machine. It took the place of WorkFirstHome. Home itself is WorkHomeCalm from the first task on."
BHA = "**Built (#1762), by the rules of #1675**, at `/fleet/add`, but for this. A line is made by a press, so the page first has Make the line: opening it lets nobody in. A machine is not kept the same by itself: once a file differs the page says it, with Copy it. The page is an operator's; a viewer sees the machines on Fleet and no way to a line. It took the place of WorkHostAdd, whose anchors still open what took their part."


def quiet(inner, below="", end="", way=0):
    """A page of setting up: no menu, no search, one column. `way` is how far the talk is, of five."""
    dots = f'<ol class="wlc-way" aria-label="Question {way} of 5">' + "".join(f'<li{" class=wlc-on" if n == way else " class=wlc-was" if n < way else ""}></li>' for n in range(1, 6)) + "</ol>" if way else ""
    return f"""<a class="skip" href="#main">Skip to content</a>
<div class="wlc">
<main id="main"><div class="calm" data-calm><header class="wlc-top"><span class="wf-brand"><span class="brandpill__m">pi</span>pi-dispatch</span>{dots}{end}</header>
<div class="wlc-c">{inner}</div></div>
<div class="offpage wlc-off"><p class="offpage__h">Not on the page: its other parts and states</p>{below}</div></main>
</div>"""


# ---------------------------------------------------------------- Set up: a subscription, or more
def login_row(name, plan, act, on=False):
    return f'<li><span><b>{name}</b><small{" class=wlc-in" if on else ""}>{sm("done") if on else ""}{plan}</small></span>{act}</li>'


def rows3(first):
    return '<ul class="wlc-l">' + first + login_row("ChatGPT", "your plan at OpenAI", btn("Sign in", "", "plug", sm=False)) + login_row("Google AI Ultra", "a few more steps, at Google", btn("Sign in", "", "plug", sm=False)) + "</ul>"


def getting(n, say="is getting ready"):
    return f'<p class="wlc-g"><svg height="6" width="120" role="img" aria-label="{n} of 4 parts are ready"><rect class="wlc-b0" width="100%" height="6" rx="3"/><rect class="wlc-b1" width="{n * 25}%" height="6" rx="3"/></svg><span>mini1 {say}, {n} of 4</span></p>'


def setup_calm():
    page = ('<section class="wf-card wlc-p" id="p-wsuc-login" data-panel data-one><h1>Which subscription may pi use?</h1><p class="wlc-s">Add one, or more. You pay for it already, so pi works on it at no extra cost.</p>' +
            rows3(login_row("Claude", "Claude Max, signed in", btn("Add another", "ghost", "plus", sm=False), True)) +
            acts(btn("Go on", "primary", "chev-r", sm=False)) + '<p class="wlc-k"><a class="link" href="#">I have an API key instead</a></p></section>' + getting(3))
    empty = wcard("Before the first one", rows3(login_row("Claude", "your plan at Anthropic", btn("Sign in", "", "plug", sm=False))) + note("Go on comes once there is one. Nothing else is asked here."), id_="p-wsuc-empty")
    steps = wcard("Sign in opens this", in_steps("mini1", "claude.ai", "then Claude Max stands on the page, and you can add another") + note("mini1 keeps the sign-in, and this page never sees it.") + acts(btn("Cancel", "ghost")), id_="p-wsuc-signin")
    line = wcard("Before this page: one line in a terminal", '<pre class="wlc-t">' + f"curl -fsSL {RELEASE} | sh" + "</pre>" + plain([("done", "It says what it will do, and asks once", "a folder, the queue, the network proxy, the worker"), ("globe", "Then this page opens, signed in", "on a server it prints a link")]), id_="p-wsuc-line")
    selfs = wcard("mini1 gets ready by itself", plain([("done", "Its queue", "what waits, and in which order"), ("done", "The network proxy", "every job goes out through it"), ("done", "The worker", "it starts the jobs"), ("running", "The box that jobs run in", "downloading, 640 MB of 1.1 GB")]) +
                  note("Your one yes in the terminal is for these four. The talk begins with buttons that need no model, so nobody waits for this."), id_="p-wsuc-self")
    stuck = wcard("When one of them does not start", f'<div class="su-n"><div><h3>Docker does not answer on mini1</h3><p>Start Docker Desktop. This goes on by itself then.</p></div>{btn("Try again", "", "rerun")}</div>' + '<a class="cl-more" href="#">What it saw</a>', id_="p-wsuc-stuck")
    hand = wcard("Do it by hand opens this", rows_([(OKM, "Its queue, the network proxy and the worker<small>running on mini1</small>", btn("Services on mini1", "ghost")), (OKM, "A model<small>Claude Max</small>", btn("Change", "ghost")), (sm("git"), "GitHub<small>only for work on a forge</small>", btn("Connect GitHub", "")),
                                                          (sm("bolt"), "A first automation<small>fix issues, tidy a folder, or answer @pi</small>", btn("Choose one", "")), (sm("eye"), "Let someone look along<small>a link that works once</small>", btn("Make a link", "")), (sm("beat"), "Run doctor<small>it checks all of this again</small>", btn("Run doctor", "ghost"))]) +
                 note("The same list is at this address once pi-dispatch is set up."), id_="p-wsuc-hand", sub="3 of 6 left")
    return quiet(page, end='<a class="link" href="#">Do it by hand</a>',
                 below=cols2_(empty, steps) + cols2_(line + stuck, selfs) + hand + below("WorkSetup", "p-wsu-", [("services", "services", "Services on mini1, in the list"), ("model", "key", "I have an API key instead opens this"), ("first", "first", "Choose one, in the list"), ("viewer", "viewer", "Make a link, in the list"), ("list", "all", "The eight steps, as they are read")], "p-wsuc-x"))


# ---------------------------------------------------------------- Set up: the talk
def said(*turns):
    """What was said before, small. The question that is open is the title of the page."""
    return '<ul class="wlc-m">' + "".join(f'<li class="wlc-you"><p>{t}</p></li>' if k == "you" else f'<li><span class="brandpill__m" aria-hidden="true">pi</span><p>{t}</p></li>' for k, t in turns) + "</ul>"


def ask_(q, sub, body, id_, title=""):
    """One question of the talk, as it stands on the page. `title` is for a step that stands under the page on the card."""
    h = f'<div class="wf-card__h"><h2>{title}</h2></div><p class="pg-say">{q}</p>' if title else f"<h1>{q}</h1>"
    return f'<section class="wf-card wlc-p" id="{id_}" data-panel{"" if title else " data-one"}>{h}{f"""<p class="wlc-s">{sub}</p>""" if sub else ""}{body}</section>'


def picks(names, on=(), kind="checkbox"):
    return '<div class="wlc-c2" role="group" aria-label="Pick">' + "".join(f'<label class="wlc-o{" wlc-o--on" if n in on else ""}"><input type="{kind}"{" checked" if n in on else ""}>{ic(i, "ic ic--sm")}<span>{n}</span></label>' for i, n in names) + "</div>"


def first_calm():
    free = lambda w: f'<div class="wlc-w"><input type="text" placeholder="{w}" aria-label="{w}">{btn("Send", "", "comment", sm=False)}</div>'
    page = (said(("pi", "Hi, I'm pi. I work for you in the background, and I ask when I am unsure. What shall I call you?"), ("you", "Sam"), ("pi", "Hello Sam. What may I take off your hands?"), ("you", "Fix issues, and keep the docs true")) +
            ask_("Where does that work live?", "", '<div class="wlc-b">' + "".join(btn(n, "", i, sm=False) for i, n in [("git", "GitHub"), ("git", "GitLab"), ("git", "Forgejo"), ("git", "Azure DevOps"), ("folder", "A folder on mini1")]) + "</div>" + free("Or say it in your own words"), "p-wfrc-where"))
    name = ask_("Hi, I'm pi. What shall I call you?", "I work for you in the background, and I ask when I am unsure.", '<div class="wlc-w"><input type="text" value="Sam" aria-label="Your name">' + btn("That is me", "primary", "", sm=False) + "</div>", "p-wfrc-name", "1. Your name")
    jobs = ask_("Hello Sam. What may I take off your hands?", "Pick as many as you like. You can add more later.", picks([("issue", "Fix issues"), ("eye", "Review pull requests"), ("tag", "Sort new issues"), ("box", "Update dependencies"), ("audit", "Keep the docs true"), ("comment", "Answer support questions")], ("Fix issues", "Keep the docs true")) +
                acts(btn("These two", "primary", "", sm=False), btn("Something else", "ghost", "", sm=False)), "p-wfrc-jobs", "2. What pi may do")
    hub = wcard("GitHub opens this", '<ol class="nt-s">' + "".join(f'<li><i class="st-i">{ic(k, "ic ic--sm")}</i><span><b>{t}</b><small>{w}</small>{x}</span></li>' for k, t, w, x in [
        ("git", "Make pi its own GitHub App", "GitHub opens in a new tab. Press its one green button there.", acts(btn("Create on GitHub", "primary", "globe"))), ("folder", "Choose the repositories", "on GitHub too. You can change them later.", ""), ("done", "The talk goes on by itself", "pi has read what it may open", "")]) + "</ol>" +
        note("It may read and write code, issues and pull requests, and read checks. It may not change a workflow file. mini1 keeps its key.") + '<a class="cl-more" href="#">My browser is on another computer</a>', id_="p-wfrc-hub")
    other = wcard("With the browser on another computer", '<p class="pg-say">That tab stays empty. That is right</p><p class="ask1__t">Copy its whole address, and paste it here. It holds a code that GitHub accepts once.</p><div class="sayit"><input type="text" placeholder="Paste the address" aria-label="The address of that tab">' + btn("Hand it over", "") + "</div>", id_="p-wfrc-other")
    look = ('<section class="wf-card wlc-p" id="p-wfrc-look" data-panel><div class="wf-card__h"><h2>4. One look, before anything is made</h2></div><p class="pg-say">Shall I set this up, Sam?</p>' +
            plain([("folder", "Two projects, web and docs", "from acme/web and acme/docs"), ("issue", "Fix issues you label pi:fix, in web", "Each ends as a pull request. You merge, pi never does"), ("audit", "Keep the docs true, each night at 02:00", "It ends as a pull request too"), ("plug", "On your Claude Max", "claude-sonnet-5-5 does the work, and claude-haiku-5 sorts"), ("shield", "At most $16 a day, if it ever costs money", "On your plan it costs nothing extra")]) +
            acts(btn("Set it up", "primary", "done", sm=False), btn("Change something", "", "edit", sm=False)) + '<a class="cl-more" href="#">The lines it writes</a>' + note("Undo takes all of it away again.") + "</section>")
    task = ask_("Done. Shall I begin with one of these?", "The newest open issues of web.", rows_([(sm("issue"), "Export button does nothing in Safari<small>web#41</small>", btn("Start", "", "play")), (sm("issue"), "Date picker opens on the wrong month<small>web#38</small>", btn("Start", "", "play"))]) + free("Or describe a task in a sentence") + acts(btn("Not now, open Home", "ghost", "", sm=False)), "p-wfrc-task", "5. A first task")
    moves = wcard("Start says what happens now", steps_([("clock", "In line", ""), ("running", "pi works on it", "often half an hour"), ("pr", "You merge", ""), ("done", "Done", "")]) + f'<p class="fr-y">{mark("ask")}<span>When pi needs you, it stops and asks. Your answer lets it go on.</span></p>' + acts(btn("Watch it work", "primary", "eye"), btn("Open Home", "")), id_="p-wfrc-moves")
    won = wcard("Your first task is done", '<p class="ask1__t"><b>Export button does nothing in Safari</b> is merged. It took one run of 31 minutes, and nothing was paid.</p>' + acts(btn("See what it made", "primary", "eye"), btn("Give it another task", "", "edit")) +
                lines([(sm("comment"), "Hear of it on your phone", "messages", ""), (sm("fleet"), "Let another machine help", "one line to paste", ""), (sm("flag"), "Say what everything works toward", "a goal", ""), (sm("eye"), "Let someone look along", "an invitation", "")]), id_="p-wfrc-won", sub="on Home, once")
    half = wcard("If you leave halfway, Home says this", f'<div class="su-n"><div><h3>Go on with setting up</h3><p>pi knows your name and what it may do. It still asks where the work lives.</p></div>{btn("Go on", "primary", "chev-r", sm=False)}</div>', id_="p-wfrc-half")
    states = wcard("In every state", tile_row(
        state_tile(None, "You say it in your own words", "We fix bugs in a react app becomes Fix issues, picked for you. You press These, or change it.", ""),
        state_tile(None, "Something else", "Posts and newsletters, sales follow-ups, a digest each morning, a page each Monday, or your own sentence, from which pi drafts an automation.", ""),
        state_tile(None, "A folder, and no git", "It asks which folder, and connects nothing.", btn("Choose a folder", "", "folder")),
        state_tile(None, "Posts, sales or a digest", "They work in a folder. They ask one question more: your sources, or your voice.", ""),
        state_tile(None, "mini1 is not ready yet", "The buttons need no model, so you can go on. At the one look the page says what it waits for.", ""),
        state_tile("fix", "The model does not answer", "The questions go on as buttons, and one line says so. The one look is made from what you picked.", btn("Try again", "", "rerun")),
        state_tile("fix", "GitHub was closed halfway", "Nothing was made. The question stands there again.", btn("GitHub", "", "git")),
        state_tile(None, "No open issue there", "It asks for a task in a sentence.", ""),
        state_tile(None, "The plan is full", "All of it is set up. The first task starts when the plan has room, and the page says when.", ""),
        state_tile(None, "It is set up already", "This address shows the list, and Ask pi has the talk.", btn("Do it by hand", "ghost")),
        state_tile(None, "Another browser, another day", "The talk goes on where you were, with what you said.", ""),
        state_tile(None, "As a viewer", "It says that pi-dispatch is being set up. No questions.", "")), id_="p-wfrc-states")
    return quiet(page, way=3, end='<a class="link" href="#">Go on later</a>',
                 below=cols2_(name, jobs) + cols2_(hub, other) + cols2_(look, task) + cols2_(moves, won) + half + states + below("WorkFirstRun", "p-wfr-", [("lanes", "lanes", "The lanes, in words"), ("steps", "steps", "The three steps, as they are today")], "p-wfrc-x"))


# ---------------------------------------------------------------- Add a machine: one line
def add_calm():
    cmd = f"curl -fsSL {RELEASE} | sh -s -- 10.0.0.5 K7QX-9M2D-4TFA"
    page = ('<section class="wf-card jn" id="p-whac-line" data-panel data-one><h2>Run this on the new machine</h2><p class="wlc-s">A computer or a server with Docker or Podman, on Linux or a Mac.</p>' + f'<pre class="wlc-t jn-t">{cmd}</pre>' +
            acts(btn("Copy", "primary", "layers", sm=False), btn("Read the script first", "ghost", "", sm=False)) + f'<p class="jn-w">{DOT}<span><b>Waiting for it</b><small>The line works once, until 16:45.</small></span></p></section>')
    term = wcard("What you see on that machine", '<pre class="wlc-t">' + "\n".join(["Docker answers", "mini1 answers at 10.0.0.5", "pi-dispatch 5.9.0 is in ~/pi-dispatch", "It runs, and starts again after a restart", "", "build4 has joined. You can close this window."]) + "</pre>" + note("It asks nothing and needs no root. It writes in that folder, and one file that starts it again. When something is missing it says what, and leaves nothing behind."), id_="p-whac-term")
    here = wcard("Then this page says", f'<div class="su-n"><div><h3>build4 has joined</h3><p>8 cores, 32 GB, and room for 4 jobs at once. It has the same release, projects and limits as mini1.</p></div>{btn("Open build4", "", sm=False)}</div><h3 class="wf-h3">What may it use?</h3>' +
                 rows_([(sm("plug"), "Claude Max<small>a sign-in of its own, on the same plan</small>", btn("Sign in for build4", "", "plug")), (sm("plug"), "ChatGPT Pro<small>a sign-in of its own, on the same plan</small>", btn("Sign in for build4", "", "plug")), (sm("key"), "The OpenRouter key<small>mini1 sends it, sealed to build4</small>", btn("Send it", ""))]) + note("Until it has one, it takes only work that needs no model."), id_="p-whac-then")
    let = wcard("Only the first time: let it in", '<p class="pg-say">May other machines on your network reach mini1?</p><p class="ask1__t">It then listens at 10.0.0.5 too, and still asks for its password.</p>' + acts(btn("Let them in", "primary", "done"), btn("Another address", "")), id_="p-whac-let")
    stuck = wcard("It has not come after 5 minutes", plain([("terminal", "Read the last line in its window", "it says what is missing, in one sentence"), ("globe", "mini1 does not answer at 10.0.0.5", "a firewall between them, or another network"), ("clock", "The line was used, or is too old", "make a new one")]) + acts(btn("Make a new line", "", "rerun")), id_="p-whac-stuck")
    states = wcard("In every state", tile_row(
        state_tile("fix", "Docker is not there", "The script stops, and names the page that has it. Run the same line again after that.", ""),
        state_tile(None, "Several machines", "Each has a line of its own. The page counts who came.", btn("Make another line", "", "plus")),
        state_tile(None, "A name that is there already", "It becomes build4-2. You can change it on its page.", ""),
        state_tile(None, "It was here before", "It comes back under its own name, with its labels.", ""),
        state_tile(None, "Windows", "In WSL 2, with Docker Desktop. Else by hand, and the page has the steps.", btn("Do it by hand", "ghost")),
        state_tile(None, "A file that differs later", "A machine that joined by this line is kept the same. One from before says what differs.", btn("Copy it to build4", "", "layers")),
        state_tile(None, "Someone else has the line", "It works once, so you see who came. Each machine has a password of its own: take it off, and it is out at once.", btn("Take it off", "ghost")),
        state_tile(None, "As a viewer", "The machines, and no line.", "")), id_="p-whac-states2")
    return calm("Fleet", "Add a machine", "", page, crumbs=("System", "Fleet"), end='<a class="link" href="#">Do it by hand</a>', below=cols2_(term, here) + cols2_(let, stuck) + states + below("WorkHostAdd", "p-wha-", [("valkey", "s1", "By hand: an address it can reach"), ("install", "s2", "By hand: on the new machine"), ("wait", "s3", "By hand: its first beat"), ("checks", "s4", "By hand: what differs"), ("states", "states", "By hand: its other states")], "p-whac-"))


CSS47 = """
.wlc { min-height: 100vh; background: var(--bg, var(--page)); } .wlc-top { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 22px 32px; font-size: 14px; } .wlc-top .wf-brand { margin: 0; padding: 0; } .wlc-c { width: min(640px, calc(100% - 32px)); margin: 0 auto; padding: 48px 0 64px; display: grid; gap: 22px; } .wlc-off { width: min(1180px, calc(100% - 32px)); margin: 34px auto 40px; }
.wlc-p { padding: 34px 36px; } .wlc-p h1 { margin: 0; font-size: 28px; line-height: 35px; font-weight: 800; letter-spacing: -.01em; } .wlc-s { margin: 8px 0 0; color: var(--ink-muted); font-size: 15.5px; line-height: 23px; } .wlc-p .tk__acts { margin-top: 24px; } .wlc-k { margin: 18px 0 0; font-size: 14.5px; }
.wlc-l { margin: 22px 0 0; padding: 0; list-style: none; } .wlc-l li { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; min-height: 44px; padding: 14px 0; border-top: 1px solid var(--line); } .wlc-l li:first-child { border-top: 0; } .wlc-l li > span:first-child { flex: 1 1 150px; } .wlc-l b { display: block; font-size: 17px; line-height: 23px; font-weight: 650; } .wlc-l small { display: block; color: var(--ink-muted); font-size: 14px; line-height: 19px; } .wlc-l .wlc-in { display: flex; align-items: center; gap: 6px; color: var(--ok-ink, var(--ink)); font-weight: 600; }
.wlc-g { display: flex; align-items: center; justify-content: center; gap: 12px; margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .wlc-b0 { fill: var(--surface-3); } .wlc-b1 { fill: var(--ink-muted); }
.wlc-way { display: flex; gap: 8px; margin: 0; padding: 0; list-style: none; } .wlc-way li { box-sizing: border-box; width: 8px; height: 8px; border-radius: 4px; border: 1.5px solid var(--ink-muted); } .wlc-way .wlc-was { background: var(--ink-muted); } .wlc-way .wlc-on { width: 24px; border: 0; background: var(--running); }
.wlc-m { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; } .wlc-m li { display: flex; gap: 12px; align-items: flex-start; max-width: 88%; } .wlc-m p { margin: 3px 0 0; color: var(--ink-muted); font-size: 15px; line-height: 22px; } .wlc-m .wlc-you { justify-self: end; } .wlc-m .wlc-you p { margin: 0; padding: 8px 15px; border-radius: 16px; background: var(--surface); color: var(--ink); } .wlc-m .brandpill__m { flex: none; }
.wlc-b { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 22px; } .wlc-w { display: flex; gap: 10px; margin-top: 22px; } .wlc-w input { flex: 1; min-width: 0; padding: 11px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 15px; } .wlc-w .btn { flex: none; }
.wlc-c2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 20px; } .wlc-o { position: relative; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 10px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; cursor: pointer; } .wlc-o input { position: absolute; inset: 0; opacity: 0; margin: 0; width: 100%; height: 100%; cursor: pointer; } .wlc-o--on { background: var(--surface); box-shadow: inset 0 0 0 2px var(--ink); font-weight: 650; } .wlc-o:focus-within { outline: 2px solid var(--focus, var(--running)); outline-offset: 2px; }
.offpage .wlc-p { padding: 24px; } .offpage .wlc-p .pg-say { margin-bottom: 0; }
.wlc-t { margin: 0 0 14px; padding: 16px 18px; border-radius: 16px; background: var(--surface-2); color: var(--ink); font: 14px/23px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; } .jn { padding: 34px 36px; max-width: 820px; } .jn h2 { margin: 0; font-size: 24px; line-height: 31px; font-weight: 800; } .jn-t { margin: 22px 0 18px; font-size: 15px; line-height: 25px; } .jn-w { display: flex; gap: 12px; align-items: flex-start; margin: 28px 0 0; padding-top: 22px; border-top: 1px solid var(--line); font-size: 15px; line-height: 21px; } .jn-w small { display: block; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
@media (max-width: 760px) { .wlc-top { padding: 16px; } .wlc-c { padding: 16px 0 40px; } .wlc-p, .jn { padding: 24px 20px; } .wlc-p h1 { font-size: 24px; line-height: 30px; } .wlc-c2 { grid-template-columns: minmax(0, 1fr); } .wlc-w { flex-wrap: wrap; } .wlc-w input { flex: 1 1 100%; } }
"""
CARDS47 = [("WorkSetupCalm", 4600, 1440, "Set up: which subscription may pi use? The machine gets ready by itself meanwhile", "Set up", setup_calm),
           ("WorkFirstRunCalm", 4600, 1440, "Set up, the talk: your name, what pi may do, where the work lives, one look, and a first task", "Set up, the talk", first_calm),
           ("WorkHostAddCalm", 4200, 1440, "Add a machine: one line to run on it, and the page sees it come", "Add a machine, calm", add_calm)]
GUIDES47 = lambda: {
    "WorkSetupCalm": rd("Set up: which subscription may pi use?",
                        "- **One question on the page**, and nothing else: no menu, no search, no list of steps. Claude, ChatGPT and Google AI Ultra are a line each, with Sign in. One that is signed in says so, and Add another is for a second plan of the same provider.\n"
                        "- **Go on** leads to the talk (WorkFirstRunCalm). It comes once there is one subscription, or a key.\n"
                        "- **I have an API key instead** is a link under it.\n"
                        "- **The machine gets ready by itself**: its queue, the network proxy, the worker, and the box that jobs run in. The one yes in the terminal is for these four. The page has one small line for it.\n"
                        "- **When one of them does not start**, that is the only other thing on the page: what to do in a sentence, and Try again.\n"
                        "- **Do it by hand** opens the list, with every step and its button. Once pi-dispatch is set up, this address shows that list.",
                        panels_of("WorkSetupCalm"), "What Set up had before it (#1365, #1721), and the sign-in from the console (#1293). New is that the console starts the four parts by itself after the one yes of `up --console`.",
                        "The owner on 29 Dec: extremely calm, just a page to add a subscription or more, and then a chat. It had 8 steps in 6 panels, and asked a new person to start a network proxy.\n\n" + BUILT_BOUND, BSU),
    "WorkFirstRunCalm": rd("Set up, the talk: what would you like pi-dispatch to do for you?",
                           "- **One question at a time**, five in all: your name, what pi may do, where the work lives, one look, and a first task. The open one is the title of the page. What you said before stands small above it.\n"
                           "- **Every question can be answered with a button**, and also in your own words. The buttons need no model, so they wait for nothing.\n"
                           "- **What pi may do** is picked from what the starters do, in the words of a person. No starter, trigger or flow is named.\n"
                           "- **Where it lives** connects git in the same talk. pi then reads which repositories it may open, and makes a project of each.\n"
                           "- **One look, before anything is made**: the projects, the automations, the subscription, and the most it may cost. Set it up is the only button that writes, and Undo takes all of it away again.\n"
                           "- **A first task** from the open issues, or in a sentence. Then Home.\n"
                           "- **Go on later** keeps what was said. Home then has one line to go on with.\n"
                           "- **It never asks** which model does what, which folder, or which limits. It chooses, says what it chose, and Change something opens it.",
                           panels_of("WorkFirstRunCalm"), "The starters, the Assistant's setup questions (`dispatch_ask_choice`, `dispatch_starter_apply`), the GitHub App from the console, and the first finished task (#1365, #1734). New are the name a person is called by, and the talk before a model answers.",
                           "The owner on 29 Dec: a chat that walks you through the most basic steps, of your name and what kind of jobs you want, and adds the starters and projects for it and connects git. It was a page of five panels that a person had to put in order.\n\n" + BUILT_BOUND, BFR),
    "WorkHostAddCalm": rd("System > Fleet > Add a machine: what do I run there?",
                          "- **One line to copy**, and that is the page. It has the address of this machine and a code that works once, for an hour.\n"
                          "- **The script** looks if Docker or Podman is there, installs the release that this console runs, gets the settings, and starts pi-dispatch as a service. It asks nothing and needs no root. Read the script first is beside Copy.\n"
                          "- **The page sees it come**, and then asks the one thing that a script can't know: which subscriptions and keys it may use.\n"
                          "- **The first time** it asks whether other machines may reach this one, since that opens an address. Its queue starts again, which takes a few seconds. For a server somewhere else both stand on one VPN, and the address there is the one to choose.\n"
                          "- **When it does not come** the page has the three reasons, and a new line.\n"
                          "- **Do it by hand** is still there, for Windows and for who wants it.",
                          panels_of("WorkHostAddCalm"), "What Add a machine had before it (#1361), and secrets that are sealed to a machine's own key. New are the code, the script, and the settings that a new machine gets by it.",
                          "The owner on 29 Dec: adding a host should be extremely simple, like a Git runner, just a script that runs on another computer or server. It had four steps, a form, and a file to edit with a password in it.\n\n" + BUILT_BOUND, BHA),
}

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS47:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), CSS_ALL40 + PLN_CSS + SIGN_CSS + CSS47)
    for name, text in GUIDES47().items():
        readme(name, text)
    print("work first, setting up, written")
