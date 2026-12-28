"""Five things a person does with pi-dispatch, from the first step to the last, as a walk through the calm pages (#1675).

reach.py asks whether a function of an old page is on the new one, page by page. The owner asked on 28 Dec to walk through the design as
he would use it. That found what no page shows by itself: a message that opened a list of ten, a new goal that offered no tasks, a
planned task that only GitHub could start, a repaired proxy that said nothing of the task it had refused, spending that went up without
a word on why, and a change of which nobody saw the effect.

So a route is a list of steps. Each is a card, what a person has to see there, and what they press to go on. PAGE is the page as it
opens. PART is a part of the card that stands on the page only then: what a press opens, or a state. Both have to be on the card, and
what is pressed has to be a control. The next step says where it leads. check.py runs this, and the README's table comes from it."""
import re
from paths import COMPONENTS
from reach import norm

PAGE, PART = "[data-calm]", ".offpage"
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
            place = "on the page of" if where == PAGE else "on a part of"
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
