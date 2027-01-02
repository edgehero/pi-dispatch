"""Twelve things a person does with pi-dispatch, from the first step to the last, as a walk through the calm pages (#1675, #1724, #1734, #1743, #1745).

reach.py asks whether a function of an old page is on the new one, page by page. The owner asked on 28 Dec to walk through the design as
he would use it. That found what no page shows by itself: a message that opened a list of ten, a new goal that offered no tasks, a
planned task that only GitHub could start, a repaired proxy that said nothing of the task it had refused, spending that went up without
a word on why, and a change of which nobody saw the effect. The second five are for the days that go less well: nothing is set up yet, a
machine stops, a subscription is full or signed out, a protected file has to change, and somebody looks along who may change nothing. The last two are of 29 Dec:
what only a person can do said in which file to look, and there was no way to say that pi can do it itself.

So a route is a list of steps. Each is a card, what a person has to see there, and what they press to go on. PAGE is the page as it
opens. PART is a part of the card that stands on the page only then: what a press opens, or a state. CARD is a card that is a part by itself, with no page around it. Both have to be on the card, and
what is pressed has to be a control. The next step says where it leads. check.py runs this, and the README's table comes from it."""
import re
from paths import COMPONENTS
from reach import norm

PAGE, PART, CARD = "[data-calm]", ".offpage", "#main"
# what a person does, card, where, what they see, what they press
ROUTES = {
    "A message on my phone, until the task is done": [
        ("The message says who asks and how much waits", "WorkTaskCalm", PART, r"api asks you a question.*holds up 2 goals", None),
        ("It opens the question, with all it takes to answer", "WorkTaskCalm", PAGE, r"how it works today.*your answer.*per api key", "Send"),
        ("After Send: what happens now, and the next one that waits", "WorkTaskCalm", PART, r"after you send it.*pi goes on.*next: raise a limit", "Tell me when it is done"),
        ("The message that it is done", "WorkTaskCalm", PART, r"your task is done", None),
        ("The result: when, what proves it, and what it did for its goal", "WorkTaskCalm", PART, r"done on wed 9 dec.*merged by ops.*its goal", "Exports are stable"),
        ("The goal, one task closer", "WorkGoalPage", PAGE, r"5 tasks to go", None),
    ],
    "The morning: what happened, and what is broken": [
        ("Home opens on the night", "WorkHomeCalm", PART, r"in the morning.*since you were last here.*1 goal proven", None),
        ("What needs me, and what is wrong", "WorkHomeCalm", PAGE, r"needs you.*all 10 on tasks", "What pi did"),
        ("System names the fault and the one button that helps", "WorkSystemCalm", PAGE, r"needs a look.*proxy is down", "Start the proxy"),
        ("The preview, before anything changes", "WorkConfirmCalm", PAGE, r"every button that changes something opens this first", "Cancel"),
        ("It works again, and what it had refused can run", "WorkSystemCalm", PART, r"once it works again.*can run now", "Run it again"),
        ("The run", "WorkRunLiveCalm", PAGE, r"what pi does now", None),
    ],
    "A new goal, until it is proven": [
        ("A name, a day, and what it helps", "WorkGoals", PAGE, r"goals", "New goal"),
        ("The form, and its preview", "WorkGoals", PART, r"new goal.*what it is for", "Preview the goal"),
        ("Its own page offers to plan its tasks", "WorkGoalPage", PART, r"just made.*no tasks yet", "Plan its tasks"),
        ("pi drafts the tasks for that goal", "WorkGoalTasksCalm", PART, r"opened from a goal", None),
        ("I confirm them", "WorkGoalTasksCalm", PAGE, r"its tasks.*you start each one", "Create 4 issues"),
        ("They stand on the roadmap, under the goal", "WorkRoadmapCalm", PAGE, r"customers can schedule an export.*keep an export schedule", "Keep an export schedule"),
        ("I start the first one, from its page", "WorkTaskCalm", PART, r"before it starts.*at most \$5\.00", "Start it"),
        ("The first result, with pictures", "WorkRunCalm", PAGE, r"what came out.*how it looks", "Merge #523 on GitHub"),
        ("The goal is completed, and says how far it is from proven", "WorkGoalDone", PAGE, r"completed 7 dec.*2 of 7 days", "Roadmap"),
        ("The roadmap has both days, for the goal and each subgoal", "WorkRoadmapCalm", PAGE, r"the api is safe to build on.*completed 7 dec.*proven from 14 dec.*webhooks arrive.*proven 2 nov", None),
        ("It is proven", "WorkGoalDone", PART, r"on mon 14 dec it opens with this.*proven 14 dec", None),
    ],
    "A new automation, until I know what it costs": [
        ("I say what I want", "WorkAutomationsCalm", PAGE, r"say what you want", "Draft it"),
        ("What it will do, and what a run may cost", "WorkAutomationNewCalm", PAGE, r"what it will do.*a run, paid", "Save automation"),
        ("Its own page, before its first run", "WorkAutomationCalm", PART, r"just made.*not yet.*at most \$3\.00", "Start it on an issue"),
        ("The first run, live", "WorkRunLiveCalm", PAGE, r"what pi does now", None),
        ("What the first run came to", "WorkAutomationCalm", PART, r"after its first run.*\$0\.96", "See the run"),
        ("The run, with its cost", "WorkRunCalm", PAGE, r"what it took", "Its automation"),
        ("After ten runs: merged, first time right, and what each costs", "WorkAutomationCalm", PAGE, r"last 30 days.*\$1\.16 each", None),
    ],
    "Spending goes up: why, and did my change help": [
        ("It went up, and what made most of it", "WorkSpendCalm", PAGE, r"more than the 7 days before.*fix billing issues", "Breakdown"),
        ("Each automation, paid and on plans", "WorkSpendBreakdownCalm", PAGE, r"what it went to", "Fix billing issues"),
        ("Its models and its limits", "WorkAutomationCalm", PAGE, r"its models.*one run, paid", "Change the weights"),
        ("What the change does, before I save it", "WorkAutomationCalm", PART, r"change the weights opens this.*60% after", "Change it only here"),
        ("Before and since, side by side", "WorkAutomationCalm", PART, r"after a change.*was \$2\.05", "Put it back"),
    ],
    "Nothing is set up, until the first task is done": [
        ("One question: which subscription", "WorkSetupCalm", PAGE, r"which subscription may pi use.*mini1 is getting ready", "Sign in"),
        ("Signing in, in three steps", "WorkSetupCalm", PART, r"sign in opens this.*bring back the code", "Hand it over"),
        ("It is there, and another can be added", "WorkSetupCalm", PAGE, r"claude max, signed in.*add another", "Go on"),
        ("The talk: my name", "WorkFirstRunCalm", PART, r"what shall i call you", "That is me"),
        ("What pi may take off my hands", "WorkFirstRunCalm", PART, r"pick as many as you like.*fix issues.*keep the docs true", "These two"),
        ("Where that work lives", "WorkFirstRunCalm", PAGE, r"where does that work live", "GitHub"),
        ("GitHub, without a terminal", "WorkFirstRunCalm", PART, r"its own github app.*choose the repositories.*goes on by itself", "Create on GitHub"),
        ("One look, before anything is made", "WorkFirstRunCalm", PART, r"two projects, web and docs.*you merge, pi never does.*at most \$16 a day.*undo takes all of it away", "Set it up"),
        ("A first task, from the open issues", "WorkFirstRunCalm", PART, r"shall i begin with one of these", "Start"),
        ("The run, live", "WorkRunLiveCalm", PAGE, r"what pi does now", None),
        ("The first task is done, and what can come next", "WorkFirstRunCalm", PART, r"your first task is done.*is merged", "See what it made"),
    ],
    "A machine stops while pi works": [
        ("The message says what waits for it", "WorkHostCalm", PART, r"build3 does not answer.*1 task stopped, 1 waits for it", None),
        ("Its page: what was on it, what becomes of each, and what to try", "WorkHostCalm", PART, r"no sign of build3 since 14:20.*goes on from 14:19.*start its worker again", "Start again on mini1"),
        ("System leads with it", "WorkSystemCalm", PART, r"build3 has not answered since 14:20", "Open build3"),
        ("The task says what it waits for, and what is kept", "WorkTaskCalm", PART, r"it waits for its machine.*once it is back, pi goes on from 14:19", "Start again on another machine"),
        ("It is back, and its tasks go on", "WorkHostCalm", PART, r"build3 is back since 15:02.*its 2 tasks go on", "Open Usage metering"),
        ("The run goes on where it was, on the same machine", "WorkRunLiveCalm", PART, r"its host was lost.*on mini2 again, once it was back", None),
        ("The result says what the lost part cost", "WorkRunCalm", PART, r"cut short once.*\$0\.04 of the \$0\.71", None),
    ],
    "A subscription is full, or signed out": [
        ("The task says when it goes on by itself", "WorkTaskCalm", PART, r"it waits for a plan.*goes on by itself at 17:10", "Open Subscriptions"),
        ("Each login, how full it is, and what happens then", "WorkLoginsCalm", PAGE, r"full until 17:10.*when one is full", "Go on with the next login"),
        ("New work goes on meanwhile, on the credit that came with the plan", "WorkLoginsCalm", PAGE, r"its credit.*61\.90 left.*works on the credit", "Shorter names for exports"),
        ("Signed out: the task asks for a sign-in", "WorkTaskCalm", PART, r"it waits for a sign-in.*signed out since 15:31", "Sign in again"),
        ("Signing in, in three steps", "WorkLoginsCalm", PART, r"sign in again opens this.*bring back the code", "Hand it over"),
        ("It works, and what waited goes on", "WorkLoginsCalm", PART, r"works again, and 3 tasks go on", "Exports fail in Safari"),
    ],
    "A change to a protected file, until it is merged": [
        ("What pi asks for, line by line, and why", "WorkApproveChangeCalm", PAGE, r"let ci run the export tests against a real database", "Send"),
        ("What my name goes on, before anything changes", "WorkApproveChangeCalm", PART, r"add these 9 lines to #184.*it merges nothing", "Approve and apply"),
        ("What happens now, and the next one that waits", "WorkApproveChangeCalm", PART, r"once you approved.*its checks run.*next: which site", "Tell me when it is done"),
        ("I can still take it back", "WorkApproveChangeCalm", PART, r"applied to #184", "Take it back"),
        ("The task is ready, and the merge is mine", "WorkTaskCalm", PART, r"ready now.*done when you merge it", None),
        ("Or I say no, and pi goes on without it", "WorkApproveChangeCalm", PART, r"once you declined.*pi goes on without it", "Withdraw"),
    ],
    "Someone may look, and not change anything": [
        ("Who can get in", "WorkAccessCalm", PAGE, r"who can get in", "Invite someone"),
        ("A link that works once", "WorkAccessCalm", PART, r"lee may look along.*it works once", "Copy the link"),
        ("lee opens it", "WorkViewerCalm", PART, r"ops invites you to look along", "Come in as lee"),
        ("Home as lee sees it, and whom to ask for more", "WorkViewerCalm", PAGE, r"good afternoon, lee.*waits for ops or sam.*to do more, ask ops or sam", "All 10"),
        ("Tasks, by number", "WorkViewerCalm", PART, r"tasks, as lee sees it.*waits for a person", "api#131"),
        ("A task without its words", "WorkViewerCalm", PART, r"it waits for a person since 15:13.*only ops and sam can read", None),
        ("A page that is not for lee says so", "WorkViewerCalm", PART, r"this page is for ops and sam", "Go to Home"),
        ("I end it", "WorkAccessCalm", PAGE, r"lee.*looks along", "Revoke"),
        ("What that does, before it happens", "WorkAccessCalm", PART, r"let lee no longer in\?.*signed out at once", "Let lee no longer in"),
    ],
    "Something only I can do, until pi goes on": [
        ("The message says that it needs my computer", "WorkTaskCalm", PART, r"web has something for you to do.*on your computer", None),
        ("The first step: the whole command, where to run it, and what I see then", "WorkTaskCalm", PART, r"let the live test sign in.*in terminal.*gh secret set.*at the end you see", "Copy"),
        ("The second step opens the page itself", "WorkTaskCalm", PART, r"see that both names stand there.*on github\.com", "Open the secrets of acme/web"),
        ("Both are ticked, and the page says that pi doesn't know it yet", "WorkTaskCalm", PART, r"once both steps are ticked.*2 of 2 done.*pi doesn.t know it yet", "Done, tell pi"),
        ("I left without pressing it: in my list it is one press", "WorkTodo", CARD, r"in your list.*one press.*pi doesn.t know it yet", "Done, tell pi"),
        ("pi looks if it is there, and goes on, and so does the task that waited for this", "WorkTaskCalm", PART, r"pi looks, and goes on.*both names are there.*test the shop before each release.*it waited for this", "Tell me when it is done"),
    ],
    "I don't agree with what pi asks, until it does it itself": [
        ("What pi tried, the site that was closed to it, and the mail that is ready", "WorkTodoCalm", PAGE, r"could not open parcels\.example.*no work for you.*let pi read it.*i don.t agree", "Let pi read it"),
        ("What pi should do instead, and where each reason leads", "WorkTodoCalm", PART, r"what should pi do\?.*look it up itself.*leave it out", "See what happens"),
        ("What opens, for whom, and what the next run may cost", "WorkTodoCalm", PART, r"let pi read parcels\.example\?.*for whom.*at most \$1\.00", "Allow it, and let pi go on"),
        ("pi goes on, and I sent nothing", "WorkTodoCalm", PART, r"then pi goes on, without you.*it found the days", "Tell me when it is done"),
        ("The next run looks before it asks", "WorkTodoCalm", PART, r"and it stays that way.*ask for the site", "Take it back"),
    ],
    "pi asks me to mail somebody, until their answer is used": [
        ("The mail is ready, and sending it is all I do today", "WorkTodoCalm", PAGE, r"send this mail.*when you sent it.*it leaves this list", "I sent it"),
        ("The task waits for them, and it is not mine any more", "WorkGiveCalm", PAGE, r"waits for an answer from parcels.*nothing for you to do until mon 14 dec", "Add it"),
        ("It came: my list has the button", "WorkTasksCalm", PAGE, r"not yours yet.*compare two label printers.*waits for labelco", "I have it"),
        ("I don't know any more for what it was", "WorkGiveCalm", PART, r"where does this belong\?.*it waits for parcels.*project web", "Add it there"),
        ("I see what it starts and who reads it", "WorkGiveCalm", PART, r"once you have it.*delivery-days\.xlsx.*pi goes on with it.*only operators and pi read it", "Add it, pi goes on"),
        ("It stays with the task, with who gave it", "WorkGiveCalm", PART, r"what this task was given.*the answer from parcels.*2 runs read it", "See it"),
        ("It did not come: it asks me once", "WorkGiveCalm", PART, r"it did not come.*did parcels write back\?", "Send a reminder"),
    ],
    "pi asks something the project already says": [
        ("Nobody looks first yet: one press", "WorkAnswersCalm", PART, r"nobody looks first yet.*three models on three plans.*paid: nothing", "Let a council look first"),
        ("I see who is in it, and on which plan", "WorkAnswersCalm", PAGE, r"who is in it.*claude max.*chatgpt pro.*google ai ultra.*from the pool strong", "Change"),
        ("What they look at is the project itself", "WorkAnswersCalm", PAGE, r"what they look at.*all of the project, and those beside it.*what you decided before", "Change"),
        ("The question comes with its answer, and where it was found", "WorkAnswerReadyCalm", PAGE, r"three looked, and all say the same.*where they found it.*docs/api/dates\.md, line 12", "Send this answer"),
        ("They don't agree: I choose, with each one's reason", "WorkAnswerReadyCalm", PART, r"when they don.t agree.*nothing is picked for you", "Write my own"),
        ("Nothing in the project says it: I name the place", "WorkAnswerReadyCalm", PART, r"nothing in the project says it.*tell them where it is", "Look again"),
        ("I answer first, and see whether they said the same", "WorkAnswerReadyCalm", PART, r"when you answer first.*is that the same\?", "Yes, the same"),
        ("It is proven, and may answer for me", "WorkAnswersCalm", PART, r"9 of 10: it may answer for you", "Let it answer"),
        ("It answered for me, and I can take it back", "WorkAnswerReadyCalm", PART, r"when it answered for you.*the council of api answered", "Take it back"),
    ],
    "I add another machine": [
        ("One line to copy", "WorkHostAddCalm", PAGE, r"run this on the new machine.*waiting for it.*works once", "Copy"),
        ("The first time, whether it may reach this one", "WorkHostAddCalm", PART, r"may other machines on your network reach mini1", "Let them in"),
        ("What that machine says", "WorkHostAddCalm", PART, r"docker answers.*build4 has joined", None),
        ("The page saw it, and asks what it may use", "WorkHostAddCalm", PART, r"build4 has joined.*what may it use\?.*sealed to build4", "Sign in for build4"),
        ("Its own page", "WorkHostCalm", PAGE, r"jobs", None),
    ],
    "A sign-in ends soon, and I renew it before": [
        ("The message, days before", "WorkSignInAgain", CARD, r"sign in before thursday", None),
        ("System says it too, with the button", "WorkSystemCalm", PAGE, r"claude, own ends between thu and sun", "Sign in now"),
        ("Each login says until when, and which one is next", "WorkLoginsCalm", PAGE, r"signed in until 2 jan.*sign in before thu 10 dec", "Sign in now"),
        ("The steps, while the old sign-in works on", "WorkSignInAgain", CARD, r"goes on working while you do this.*change nothing", "Hand it over"),
        ("It is done, and nothing waited", "WorkSignInAgain", CARD, r"is signed in until 8 jan.*nothing waited", None),
    ],
}
JS = """(sel) => { const root = document.querySelector(sel); if (!root) return null; const say = (e) => [e.getAttribute('aria-label') || '', ...(e.innerText || '').split('\\n')];
  const names = [...root.querySelectorAll('a,button,summary,[role=switch]')].flatMap(say); return [names, root.innerText]; }"""


def problems(open_card):
    """Each step that a person cannot see or cannot press, one line each."""
    out, seen = [], {}
    for route, steps in ROUTES.items():
        for i, (what, card, where, words, press) in enumerate(steps, 1):
            at = f"{route}, step {i} ({what})"
            if not (COMPONENTS / card).is_dir():
                out.append(f"{at}: {card} has no card")
                continue
            if (card, where) not in seen:
                seen[card, where] = open_card(card).evaluate(JS, where) or [[], ""]
            names, text = seen[card, where]
            place = {PAGE: "on the page of", PART: "on a part of", CARD: "on"}[where]
            if not re.search(words, re.sub(r"\s+", " ", text).lower()):
                out.append(f"{at}: {words!r} is not {place} {card}")
            if press and norm(press) not in {norm(n) for n in names if n.strip()}:
                out.append(f"{at}: nothing {place} {card} is called {press!r}")
    return out


def table():
    """The routes for the README: each step with its card, and what is pressed there."""
    rows = ["| Route | Its steps |", "|---|---|"]
    for route, steps in ROUTES.items():
        rows.append(f"| **{route}** | " + "<br>".join(f"{i}. {what} ({card}{f', {press}' if press else ''})" for i, (what, card, _, _, press) in enumerate(steps, 1)) + " |")
    return "\n".join(rows)


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    from check import harness
    with sync_playwright() as p:
        g = p.chromium.launch().new_page(viewport={"width": 1440, "height": 900})

        def card(n):
            g.goto(harness(COMPONENTS / n / "preview.html", "light").as_uri())
            return g
        found = problems(card)
    print("\n".join(found) or f"all {sum(map(len, ROUTES.values()))} steps of {len(ROUTES)} routes are there")
