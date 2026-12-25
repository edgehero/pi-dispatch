"""Work first (#1352): the pages that change the fleet itself (#1361), 24 Dec. First drawn by gen_work7.py on 9 Dec.

Cards:
- WorkHostAdd: Fleet > Add a machine: where Valkey listens, the one step typed on the new machine, its first beat, and what it reports
  beside the others (docs/multi-host.md).
- WorkHostRetire: Fleet > a machine > Settings > Rename or retire it: what is still bound to it with what settles each, how it is now,
  its retirement, its rename, and a machine that is gone.
- WorkUpgrade: Fleet > Upgrade: the order with each machine's part of it, what is left after it, the release, and roll back
  (docs/upgrading.md)."""
from gen_work21 import *

PCHG = "**Built by #1361**, part of #1352. Every step is a button with its preview, carried out by the machine's own worker (#1293). A command stands only where pi-dispatch is not on the machine yet, or where no button could work."
STATES_SUB = "each is drawn in place, where it holds"


def cmdbox(text):
    return f'<div class="cmd"><code>{text}</code>{btn("Copy")}</div>'


def link(text, href="#"):
    return f'<a class="link" href="{href}">{text}</a>'


def rows_(items):
    """(mark, title, small...) rows, as the pages draw a list of steps."""
    return '<ul class="wf-next">' + "".join(f'<li>{m if m.startswith("<") else mark(m or None)}<span><b>{t}</b>{"".join(f"<small>{s}</small>" for s in more)}</span></li>' for m, t, *more in items) + "</ul>"


def tiles(id_, items):
    return wcard("Its other states", f'<div class="stts">{"".join(state_tile(*x) for x in items)}</div>', id_=id_, sub=STATES_SUB)


TRUST = say("<b>Whoever holds the address with its password can do anything in this fleet.</b> Nothing on the way is encrypted, so use a network you trust.", "attention", "fix")


# ---------------------------------------------------------------- WorkHostAdd
def hostadd_page():
    valkey = wcard("1. Let the new machine reach Valkey", note("Valkey listens on this machine alone. The new one needs an address it can reach.") +
                   field("Also listen on", "10.0.0.5", "An address of this machine on a private network, one that stays.") + acts(btn("Preview the address", "primary", "eye")) + TRUST, id_="p-wha-valkey")
    install = wcard("2. On the new machine", field("Its name", "build4", "A name no other machine has: letters, digits, dots, dashes and underscores.") + acts(btn("Change the name", "ghost")) +
                    note("It needs Docker or Podman, and Node.js 22.19 or newer. First, in its terminal:") +
                    cmdbox("umask 022 &amp;&amp; mkdir pi-dispatch &amp;&amp; cd pi-dispatch &amp;&amp; npm init -y &amp;&amp; npm install --save-exact @edgehero/pi-dispatch@5.6.1 --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund &amp;&amp; npx pi-dispatch init") +
                    note("Then set these three lines in the .env of that folder, in place of what stands there:") +
                    '<pre class="as-pre">PI_WORKER_NAME=build4\nVALKEY_URL=redis://10.0.0.5:6399\nVALKEY_PASSWORD=\'\'</pre>' +
                    note("<b>The password is not shown here.</b> It is the line VALKEY_PASSWORD in the .env of the deployment folder on mini1.") +
                    note("Write it between the quotes: there every sign arrives as it is, but a single quote.") + note("One that has a single quote in it goes between double quotes instead, and then it may not have $, `, &quot; or \\ in it.") +
                    note("Last, in the same folder:") + cmdbox("node --env-file=.env node_modules/.bin/pi-dispatch up") + cmdbox("npx pi-dispatch service install") +
                    note("Its logs, jobs and sandboxes stay on the machine itself. One worker for each container engine. It needs its own key for a model."), id_="p-wha-install")
    wait = wcard("3. Its first beat", rows_([(sm("clock"), "Not seen yet", "this page looks again every few seconds")]) +
                 note("A worker that cannot get in leaves no trace here. On the machine itself, this says what is wrong:") + cmdbox("node --env-file=.env node_modules/.bin/pi-dispatch doctor") +
                 rows_([("", "Valkey answers, and requires a password, or refuses the one it sends", "VALKEY_PASSWORD in its .env is missing, or is not Valkey&#39;s"), ("", "Valkey reachable, with a cross", "the address is wrong, or a firewall stands between"),
                        ("", "Nothing wrong there", "its name in .env may not be build4. The machines here are build3, mini1, mini2")]), id_="p-wha-wait")
    checks = wcard("4. After it joins", wt([("", False), ("What", False), ("build4", False), ("Others", False)], [
        [mark("ready"), "<b>pi-dispatch</b>", "5.6.1", "the same"], [mark("ready"), "<b>Job image</b>", "pi-job:5.6.1 " + code("4b1e77c09a12"), "the same"],
        [mark("ready"), "<b>Clock</b>", "Europe/Amsterdam", "the same"], [mark("fix"), "<b>Triggers file</b>", code("a41c90de"), "differs"],
        [mark("ready"), "<b>Projects</b>", code("77b0c3f1"), "the same"], [mark(None), "<b>Dollar caps</b>", code("0e5512aa"), "not known for every machine"], [mark(None), "<b>Model keys</b>", "anthropic", "others also have openai"]]) +
        note("No schedule is added or changed while the clock or the triggers file differs.") + acts(btn("Copy the triggers file to build4", "primary", "box")) + note(f'Doctor ran on it: {link("what it saw")}.'), id_="p-wha-checks")
    states = tiles("p-wha-states", [
        ("ready", "It listens already", "It listens on 10.0.0.5:6399 besides this machine itself. The address is changed on its Settings.", link("Change the address")),
        (None, "Valkey runs elsewhere", "It is on the network already. The machines here reach it at valkey.lan:6399. The step has its address as it is, with its user name, and says that the way is encrypted where it is.", ""),
        (None, "No right to set the machine up", "This console was not started to set its machine up, so it does not change the address. It names the command that gives it that right.", ""),
        ("fix", "The address was closed again", "The change did not finish: Valkey did not come back on the address. The other machines cannot reach it until it is chosen again.", ""),
        ("fix", "Not read", "Where Valkey listens could not be read from this deployment&#39;s .env.", ""),
        (None, "No name yet", "Give its name in step 2, and this page waits for it. The step holds Valkey&#39;s address, so step 1 comes first.", ""),
        ("ready", "build4 joined", "Its last beat came 4s ago. Its own queue is pi-jobs@build4.", btn("Open it") + link("Its labels and settings")),
        ("fix", "Whether it is here is not known", "The machines could not be read. The next refresh tries again.", ""),
        (None, "Read-only console", "No button. It says that it changes nothing here.", "")])
    inner = (head("Add a machine", "Four steps. Only the second is typed on the new machine, because pi-dispatch is not on it yet.") + views(FLEET_VIEWS, "Machines", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{valkey}{install}</div><div class="wf-stack">{wait}{checks}</div></div>{states}')
    return wshell("Fleet", ["System", "Fleet", "Add a machine"], inner)


# ---------------------------------------------------------------- WorkHostRetire
def hostretire_page():
    bound = wcard("Still bound to mini2", wt([("What", False), ("Which", False), ("What settles it", False)], [
        ["<b>1 job runs</b>", code("gh-77c1"), "a retirement waits for it; a rename does not start"],
        ["<b>2 jobs are in line for it</b>", code("gh-4c2e") + ", " + code("gh-5a01"), "a retirement moves them, where you say so"],
        ["<b>1 job in line may run on it alone</b>", code("local-9b10"), f'cancel it, or let it run there first. {link("Jobs")}'],
        ["<b>1 always-on automation runs on it</b>", "labeler", f'stop it, or give it another machine. {link("Always on")}'],
        ["<b>1 automation that is on names it</b>", "shop-5xx", f'switch it off, or change its machine (run.worker) on its page. {link("Automations")}'],
        ["<b>3 finished runs&#39; workspaces are kept on it</b>", ", ".join(code(x) for x in ("gh-3c90", "gh-71bb", "gh-8d02")), "each goes at its own time, which stands below"],
        ["<b>1 run&#39;s checkpoint is kept on it</b>", code("gh-12aa"), "let it recover, or cancel it"]]) +
        note("3 failed jobs on its own queue go with it when it retires. Their run records stay.") + note("Not known here: its own triggers file. The preview asks its worker, and names what it finds.") +
        '<h3 class="wf-h3">When its workspaces go</h3>' + wt([("Run", False), ("Kept until", False)], [[code("gh-3c90"), "16:39 UTC"], [code("gh-71bb"), "21:39 UTC"], [code("gh-8d02"), "pinned until 18 Jan 08:00 UTC"]]) +
        note("The last of them: 18 Jan 08:00 UTC. Its worker then removes it in its next sweep, once a day as shipped, or when it starts.") +
        note(f'Sooner: {link("lower the hours it keeps one")}, then restart its worker. As it starts it removes all that are past the new hours, with 0 every one.') +
        note("A pinned one stays until its time, and one that is open in a terminal until it is closed. That restart also closes a sandbox that waits for an answer."),
        id_="p-whr-bound", sub="each keeps it here until it is settled")
    gone = wcard("How it is now", say("<b>It is live.</b> Its own worker carries out what you ask on this page.", "", "ready"), id_="p-whr-gone")
    line_ = pick_("Its jobs in line", "refuse while there are any", "A job that only this machine may run stays, and holds it.", more=("move to machines that can run them",))
    steps_ = wcard("Retire mini2", rows_([(sm("pause"), "It takes no new job", "its own queue pauses"), (sm("clock"), "It finishes the jobs it runs", "1 job now", "past your deadline it is called off, and it works on"),
                                          (sm("cancel"), "Its services stop and go", "its worker, its network proxy and its metrics timer"), (sm("done"), "Its queue and its name go from Valkey", "its folder, images, logs and run records stay on it")]) +
                   line_ + field("Wait for its jobs at most, in minutes", "30", "1 to 240. A job is never ended for it.") + acts(btn("Retire it", "danger")) +
                   note("The preview is refused until what is bound above is settled, but for the jobs that run or stand in line.") + note("It cannot be taken back. Its run records keep its name."), id_="p-whr-steps")
    rename = wcard("Rename mini2", props([("Moves", "its own queue, and whether that is paused"), ("Keeps the old name", "run records from before, and an automation that names it until you change it")]) +
                   field("New name", "mac-studio", "Letters, digits, dots, dashes and underscores.") + acts(btn("Preview the rename", "", "edit")) +
                   note("The preview is refused until what is bound above is settled.") + note("Its worker starts again for it."), id_="p-whr-rename")
    states = tiles("p-whr-states", [
        (None, "Nothing is bound", "Nothing that this page can see. What only its own files hold is asked in the preview.", ""),
        ("fix", "It holds Valkey", "mini1 holds the Valkey that every machine reads. It is not renamed or retired from here.", ""),
        (None, "It is leaving now", "It finishes its jobs first. This page says how it ended.", ""),
        (None, "It is being renamed now", "Fleet shows it under its new name once its worker has started again. Nothing reports under the old one meanwhile.", ""),
        ("fix", "It did not finish", "Nothing reports under its name for 90 seconds. Starting its worker goes on where it was; if the machine is lost, it can be retired without it.", btn("Retire it", "danger")),
        ("ready", "It has another name now", "When it was renamed, and a link to the name it goes by.", ""),
        ("fix", "An upgrade of the fleet is open", "It counts on every machine it has, so neither starts.", link("Open the upgrade")),
        ("fix", "It was called off", "A job still ran at the deadline. Nothing was ended, and the machine works on. The form stands below it.", ""),
        ("fix", "It is gone", "No row, so it stopped beating. Its last run and what is left are named, with what was begun there and never ended. The jobs in line move and its keys go; its services stay on the machine.", btn("Retire it", "danger")),
        ("ready", "It retired", "2 hours ago, by ops, each step with how it ended, one it could not take down included.", ""),
        ("fix", "Its beat is late", "After 90 seconds without one it counts as gone, and can be retired without it.", link("Its jobs in line")),
        (None, "It has no name", "Other machines cannot tell it apart. Give it one first.", ""),
        (None, "An older worker", "It takes no requests from the console. Upgrade it there first, then come back.", ""),
        ("fix", "Not read", "What still belongs to it could not be read, so nothing says that it is free to go. Nor is whether an upgrade is open.", ""),
        (None, "Read-only console", "No button. It says that it changes nothing here.", "")])
    inner = (head("mini2", "Retire or rename a machine: what is still bound to it, and each step with its preview.") + views(MACHINE_VIEWS, "Settings", "Machine views") +
             f'<div class="wf-cols"><div class="wf-stack">{bound}{gone}</div><div class="wf-stack">{steps_}{rename}</div></div>{states}')
    return wshell("Fleet", ["System", "Fleet", "mini2", "Retire"], inner)


# ---------------------------------------------------------------- WorkUpgrade
def upgrade_page():
    order = wcard("The order", say("<b>The upgrade to 5.7.0 stands still.</b> Doctor on build3 fails on something it did not fail on before: The network proxy does not answer. Its page says what settles it; go on takes it as it is. The queues stay paused.", "attention", "fix") +
                  acts(btn("Go on", "primary", "play"), btn("End it and resume", "paid", "cancel")) + note("Go on: It goes on to 5.7.0 with build3, mini1, from this console. At the end the queues run again, and jobs that waited start and spend.") +
                  rows_([("ready", "Pause everything", "webhooks still come in and wait"), ("ready", "Wait for the jobs that run", "none is ended"),
                         ("fix", "One machine at a time", "its job image, its receiver and worker, the console where it runs, then doctor"), ("", "Resume", "every queue but those paused before")]) +
                  wt([("Machine", False), ("Release", False), ("Job image", False), ("Services", False), ("Console", False), ("Doctor", False)], [
                      [link("mini2"), "5.6.0 to 5.7.0", "done", "done", "not here", "done"], [link("build3"), "5.6.1 to 5.7.0", "done", "done", "not here", "<b>stopped</b>"],
                      [link("mini1"), "5.6.1 to 5.7.0", "waits", "waits", "waits", "waits"]]) +
                  note("This console runs on the last machine and starts again there. This page comes back by itself."), id_="p-wup-order", sub="step 3 of 4, 1 of 3 machines done")
    after = wcard("After it", note("Jobs that were in line may be refused for want of a field the new release expects. They are listed here once it is over, to run again.") + '<h3 class="wf-h3">What stays yours</h3>' +
                  rows_([("", "A machine on Podman", "it stops there for pi-dispatch service install --force"), ("", "A console on another machine", "restart it there yourself: a console restarts only itself"),
                         ("", "A receiver that is not this deployment&#39;s service", "upgrade it where it runs"), ("", "Windows", "its worker cannot upgrade itself: use the commands there"),
                         ("", "A network proxy that needs more than this release&#39;s rules", "doctor stops the upgrade there, and pi-dispatch up settles it")]), id_="p-wup-after")
    what = wcard("pi-dispatch 5.7.0", props([("Begun", "14m ago, by ops"), ("Paused before it", "pi-jobs@mini1")]) + acts(link("What each release changes")), id_="p-wup-what")
    back = wcard("Roll back", wt([("Machine", False), ("Back", False), ("", False)], [
        [link("mini2"), "to 5.6.0", btn("Put it back", "ghost", "rerun")], [link("build3"), "to 5.6.1", btn("Put it back", "ghost", "rerun")], [link("mini1"), "still on 5.6.1", ""]]) +
        note("Each gets the job image and exactly the packages it had.") + note("The preview asks the machine first. It is refused where a file was written that the old release cannot read, and names it."), id_="p-wup-back")
    ticks = '<ul class="wf-checks">' + "".join(f'<li><label><input type="checkbox"{" checked" if on else ""}> <span>{n}<small>{s}</small></span></label></li>' for n, s, on in
                                              [("build3", "5.6.1", True), ("mini1", "5.6.1; last: this console runs there", True), ("mini2", "5.7.0; runs it already", False)]) + "</ul>"
    start = wcard("Start an upgrade", field("Release", "5.7.0", "One exact version. This console runs 5.7.0.") + '<h3 class="wf-h3">Machines</h3>' + ticks + acts(btn("Preview the upgrade", "primary", "eye")) +
                  note("Back up first. A machine can go back only until something was written that its old release cannot read.") + acts(link("What each release changes")), id_="p-wup-start")
    left = wcard("After it, once it is over", say("<b>3 jobs were refused for want of a field.</b> Each can run again, and spends then.", "attention", "fix") + note(", ".join(code(x) for x in ("gh-4c2e", "gh-5a01", "gh-9f13"))) +
                 acts(btn("Run them again", "paid", "rerun")) + rows_([("fix", "Yours to do", "Restart the console on build3."), ("fix", "Yours to do", "Upgrade the receiver on build3: it is not this deployment&#39;s service.")]), id_="p-wup-left")
    states = tiles("p-wup-states", [
        (None, "None is open", "The order alone, and that it stops by itself when a step fails or doctor finds something new.", ""),
        (None, "It goes on", "The fleet goes to 5.7.0. build3 now: its packages, then its receiver and worker start again.", btn("Stop it", "", "pause")),
        (None, "A machine does not report", "At its step, since when, and when the upgrade stops by itself. Never that it failed.", btn("Stop it", "", "pause")),
        (None, "It waits for jobs", "It waits for the jobs that run on pi-jobs@build3. None is ended.", btn("Stop it", "", "pause")),
        ("fix", "No console goes on with it", "The one that began it is gone, or never confirmed it. The queues it paused stay paused.", btn("Go on", "primary", "play") + btn("Stop it", "", "pause")),
        (None, "One goes back", "build3 goes back to 5.6.1. Now: its job image. The others are not touched.", ""),
        ("ready", "Done", "The upgrade to 5.7.0 is done, 30m ago. What a part left as it was, or left to you, stands in its cell.", ""),
        (None, "Over, and one was put back", "The upgrade to 5.7.0 is over, 30m ago. Put back: build3 to 5.6.1.", ""),
        (None, "Ended early", "A machine that was not done may still run an older release: its cells say not done.", ""),
        ("fix", "Not read", "Whether an upgrade is open is not known, so none is offered.", ""),
        ("fix", "A newer console keeps it", "This one cannot read it. Use that console.", ""),
        (None, "A machine is being renamed or retired", "Let that end first. None starts while one is.", ""),
        (None, "Read-only console", "No button. It says that it changes nothing here.", "")])
    inner = (head("Upgrade", "A release, applied in order across every machine, each step shown as it happens.") + views(FLEET_VIEWS, "Machines", "Fleet views") +
             f'<div class="wf-cols"><div class="wf-stack">{order}{after}</div><div class="wf-stack">{what}{back}</div></div>' + cols2_(start, left) + states)
    return wshell("Fleet", ["System", "Fleet", "Upgrade"], inner)


README22 = {
    "WorkHostAdd": rd("Fleet > Add a machine: where Valkey listens, the one step typed on the new machine, its first beat, and what it reports beside the others.",
                      "- **1. Valkey**: the address it also listens on, a button only in a console on Valkey's own machine that may set it up; the trust line stands under it.\n"
                      "- **2. On the new machine**: its name, then what is typed there: install, three lines of its .env, and its services. The password is never shown: the page says where it stands.\n"
                      "- **3. First beat**: not seen yet with what doctor says there and what each means, or joined.\n"
                      "- **4. After it joins**: release, image, clock, triggers file, projects, dollar caps and model keys beside the others, with Copy the triggers file where it differs.",
                      ["p-wha-valkey", "p-wha-install", "p-wha-wait", "p-wha-checks", "p-wha-states"],
                      "This deployment's own .env, the host registry with each machine's prints, and doctor's results (docs/multi-host.md).",
                      "A machine that is refused leaves no trace in Valkey, so the page cannot say who tried: it says how to look on the machine itself.\n\n"
                      "**Changed when it was built.** No password in the step, since a page is kept, copied and photographed. Labels are set on its Settings once it is here. Its folders are its own by default, so nothing is asked.", PCHG),
    "WorkHostRetire": rd("Retire or rename a machine: what is still bound to it with what settles each, how it is now, its retirement, its rename, and a machine that is gone.",
                         "- **Still bound**: the jobs, always-on automations, automations that name it, finished runs' workspaces with when each goes, checkpoints, sign-ins and questions, each named and with the page that settles it. What was not read is said as not known.\n"
                         "- **How it is now**: live, late, changing, gone with what it left, retired and when, or renamed and to what.\n"
                         "- **Retire**: its four steps, the jobs in line, the deadline, and the button. It is called off past the deadline; no job is ended for it.\n"
                         "- **Rename**: what moves and what keeps the old name.",
                         ["p-whr-bound", "p-whr-gone", "p-whr-steps", "p-whr-rename", "p-whr-states"],
                         "Valkey and this console's own triggers file, the machine's registry row, residents, sign-ins, the record of the retirement, run records; the machine's own files through its worker, in the preview.",
                         "A machine leaves cleanly only when everything bound to it has somewhere to go, and its own worker judges that again when a person confirms.\n\n"
                         "**Changed when it was built.** Each thing is settled on its own page, where its own preview is, so the table links there instead of holding a switch a row. A finished run's workspace has no button at all: it goes at its time, and the page says how to have it go sooner. Two machines with one name are not on it: they share one row, so the console cannot tell.", PCHG),
    "WorkUpgrade": rd("Fleet > Upgrade: the order with each machine's part of it, what is left after it, the release, and roll back.",
                      "- **The order**: pause, wait, one machine at a time, resume; a row a machine with its image, services, console and doctor. Stop it, Go on, End it and resume.\n"
                      "- **After it**: the jobs refused for want of a field, to run again; what this upgrade left to a person; and the five things that always stay a person's.\n"
                      "- **The release**: one exact version and which machines, then what is open, who began it and what was paused before it.\n"
                      "- **Roll back**: one machine at a time, and why one cannot now.",
                      ["p-wup-order", "p-wup-after", "p-wup-what", "p-wup-back", "p-wup-start", "p-wup-left", "p-wup-states"],
                      "The upgrade's record in Valkey, the host registry, each machine's worker carrying out its steps, doctor, run records (docs/upgrading.md).",
                      "An upgrade is an order across machines, so the page shows the order.\n\n"
                      "**Changed when it was built.** A row a machine and not a column, so ten machines fit. What a release changes is a link, since the console does not hold release notes. `p-wup-start` and `p-wup-left` are the card's: the page draws them as The release and After it, in place.", PCHG),
}

CARDS22 = [
    ("WorkHostAdd", 1900, 1440, "Add a machine to the fleet", "Add a machine", hostadd_page),
    ("WorkHostRetire", 2000, 1440, "Retire or rename a machine", "mini2, Retire", hostretire_page),
    ("WorkUpgrade", 2300, 1440, "Upgrade the fleet in order", "Upgrade", upgrade_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS22:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14 + CSS15 + CSS16 + CSS17 + CSS18 + CSS20)
        readme(name, README22[name])
    print("work first, the pages that change the fleet, written")
