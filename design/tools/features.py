"""What was built in the two weeks to 28 Dec stands on the calm pages (#1675).

reach.py compares a page with the page it replaces. It missed what came as a part of its own, such as WorkChain and WorkQuestions: the
owner found on 28 Dec that the new task page no longer said when a task is done, though #1568 had built that. So this holds a list of
those features. Each names the card that has it, the words to look for, and where: in sight on the page, or opened from it.

A row goes when its page is built, since the page's own ledger holds it from then on. Fixes, and what has no page (a command, a label
on the forge, the worker), are in NONE with the reason."""
import re
from paths import COMPONENTS

ON, OPENS = "in sight", "opened"
FEATURES = [  # issue, what a person has from it, card, words, where
    (1232, "A request says what it blocks and what pi suggests", "WorkTaskCalm", r"pi suggests.*it holds up|it holds up.*pi suggests", ON),
    (1239, "The whole request, with its images", "WorkTasksCalm", r"how it works today", ON),
    (1240, "A council's votes, each with its reason", "WorkTaskCalm", r"the council voted 2 to 1.*risk: per api key", ON),
    (1241, "A council may decide by itself", "WorkProjectCouncilCalm", r"it decides", OPENS),
    (1242, "A project's council, its members and limits", "WorkProjectCouncilCalm", r"risk.*maintainer.*cost", ON),
    (1264, "Tools that sign in through the host", "WorkSettingsCalm", r"signs in with oauth", OPENS),
    (1268, "Workflows of one that learns", "WorkWatchCalm", r"workflows", ON),
    (1271, "Kept pages, and the pinned ones", "WorkHomeCalm", r"pinned.*all kept pages", ON),
    (1293, "Every setting in the browser", "WorkAutomationEditCalm", r"signed in as", ON),
    (1308, "What became of a pull request", "WorkOutcomesCalm", r"after the merge.*held for 7 days", ON),
    (1309, "The board, and follow-ups", "WorkTasksCalm", r"in line.*working.*in review.*ready to merge.*done", ON),
    (1310, "A goal as several tasks, in order", "WorkGoalTasksCalm", r"its tasks.*create 4 issues", ON),
    (1311, "What the agent could read", "WorkRunCalm", r"what the agent could read", ON),
    (1312, "Numbers for outside dashboards", "WorkSpend", r"for your dashboards", ON),
    (1313, "Models compared by what they delivered", "WorkModelsCalm", r"compare", ON),
    (1314, "The question runs keep asking, with pi's fix", "WorkZeroTouchCalm", r"the question they keep asking.*try on kept runs", ON),
    (1315, "A merge grant and its record", "WorkAutomationHistoryCalm", r"merging, and its record", ON),
    (1316, "Health targets of a project", "WorkProjectCalm", r"health.*targets? is off", ON),
    (1317, "What a project knows, and what went stale", "WorkKnowledgeCalm", r"pi proposes 2 notes.*is this still true\?", ON),
    (1318, "Budget split", "WorkProjectSettingsCalm", r"budget split", OPENS),
    (1319, "One change over several repositories", "WorkTasksCalm", r"2 parts, 1 approved", ON),
    (1321, "Labels of a machine", "WorkFleetCalm", r"arch:amd64.*big-disk", ON),
    (1323, "Known tools, added in one press", "WorkSettingsCalm", r"sentry.*add linear", ON),
    (1324, "Starters", "WorkAutomationsCalm", r"starters", ON),
    (1325, "Relative times, and the switches behind them", "WorkSettingsCalm", r"8m ago.*15:31", ON),
    (1326, "When it tells you", "WorkSettingsCalm", r"when something needs you.*when a job fails", ON),
    (1328, "Views of a project", "WorkProjectCalm", r"new view", ON),
    (1329, "A view that pi draws", "WorkProjectCalm", r"or let pi draw one", ON),
    (1382, "The audit log", "WorkSettingsCalm", r"audit log.*chain holds", ON),
    (1397, "Google AI Ultra as a plan", "WorkModelsCalm", r"google ai ultra", ON),
    (1416, "What was refused, and one press to allow it", "WorkNetworkCalm", r"refused in the last 7 days.*allow…", ON),
    (1422, "The disk of a machine", "WorkHostCalm", r"gb free", ON),
    (1449, "Projects in the sidebar, one dot for problems, search", "WorkHomeCalm", r"projects.*api.*web.*system.*3", ON),
    (1456, "No limit on turns", "WorkAutomationEditCalm", r"no limit", ON),
    (1457, "Paid and at list price are apart", "WorkRunCalm", r"\$0\.00 paid.*at list price", ON),
    (1462, "What an automation asks, on its page", "WorkAutomationCalm", r"needs you|raise a limit", ON),
    (1470, "A To do, with its steps", "WorkTasksCalm", r"something to do, in full.*done", OPENS),
    (1474, "A folder's task may ask too", "WorkNewTaskCalm", r"if pi asks, it waits", OPENS),
    (1475, "A photo with a To do", "WorkTaskCalm", r"a photo can go with it", OPENS),
    (1476, "What pi did in the last hours, on Home", "WorkHomeCalm", r"1h.*3h.*24h.*what pi did", ON),
    (1495, "The question of an always-on automation, in full", "WorkResidentCalm", r"triage asks.*your answer.*pi suggests", ON),
    (1542, "Its automation went while it waited", "WorkTaskCalm", r"its automation was deleted.*pick another automation", OPENS),
    (1566, "Several questions in one set", "WorkTaskCalm", r"several questions.*1 of 3", OPENS),
    (1567, "pi keeps its place while you think", "WorkTaskCalm", r"pi keeps its place for\W+\d+h", ON),
    (1568, "Done means: when a task is done", "WorkTaskCalm", r"when is it done\?.*done means\W+0 of 3 true", ON),
    (1568, "Build, Test, Review, You, Merge", "WorkTaskCalm", r"build.*test.*review.*you.*merge", ON),
    (1568, "Three rounds, and then how it should end", "WorkTaskCalm", r"rounds\W+0 of 3", ON),
    (1568, "Three rounds did not end it", "WorkTaskCalm", r"how should this task end\?.*make it smaller.*close this task", OPENS),
    (1568, "What is settled is not asked again", "WorkTaskCalm", r"what is settled", ON),
    (1571, "A change to a protected file", "WorkTaskCalm", r"change a protected file.*approve and apply", OPENS),
    (1572, "What the work was for", "WorkOutcomesCalm", r"what it was for", ON),
    (1573, "What takes attention, and what one press settles", "WorkTasksCalm", r"your attention.*one press", ON),
    (1580, "One fault holds several tasks", "WorkTasksCalm", r"one fault holds several", OPENS),
    (1580, "A task that waits for a fault", "WorkTaskCalm", r"it waits for a fault", OPENS),
    (1581, "main after a merge", "WorkTaskCalm", r"merged, and not done yet.*on main", OPENS),
    (1581, "main is red, on its project", "WorkProjectCalm", r"main is red", ON),
    (1603, "When pi read your message", "WorkRunLiveCalm", r"your message was read", OPENS),
    (1604, "What a pause of everything holds", "WorkSystemCalm", r"councils, merge reviews and model checks wait", OPENS),
    (1605, "Which login an automation uses", "WorkAutomationEditCalm", r"signed in as", ON),
    (1605, "Several logins", "WorkSettingsCalm", r"4 logins of 3 providers", ON),
    (1606, "What is left of the credit a plan includes", "WorkSpendCalm", r"included credit", ON),
    (1606, "Setting up the credit a plan includes", "WorkLoginsCalm", r"the credit a plan includes", ON),
    (1360, "A run forked from one of its turns", "WorkRunCalm", r"fork", ON),
    (1704, "A To do with a picture and a table", "WorkResidentCalm", r"where you choose it.*the labels that wait", OPENS),
    (1606, "The credit a plan includes", "WorkAutomationEditCalm", r"included credit|plan.?s credit|credit", ON),
    (1610, "A job's own size", "WorkAutomationEditCalm", r"gib", ON),
    (1626, "Work only when a target is off", "WorkAutomationEditCalm", r"target is off", OPENS),
    (1632, "A machine's own settings", "WorkHostCalm", r"settings", ON),
    (1640, "Paid extra usage of a login", "WorkSettingsCalm", r"paid extra usage", OPENS),
    (1645, "The goal with the nearest day, on Home", "WorkHomeCalm", r"billing launch.*15 jan.*days of slack", ON),
    (1668, "What works in a project, week by week", "WorkProjectCalm", r"what works.*4 of 5 parts work", ON),
    (1683, "Pools that automations share", "WorkPools", r"strong", ON),
]
NONE = {  # closed in the same weeks, with nothing to draw
    1250: "a lab; Merging is the same on every forge", 1443: "a lab; Follow-ups are the same on every forge", 1508: "a label on the forge", 1569: "a run starts without its conversation; its switch is Follow-ups",
    1543: "in the preview of an Undo", 1630: "the subscriptions card, now WorkSettingsCalm opens it", 1642: "in the form that adds a login", 1624: "a wrong sentence", 1646: "a wrong sentence", 1651: "a wrong page once",
}


def problems(open_card):
    """Each feature that is not where the list says."""
    out, seen = [], {}
    for n, what, card, words, where in FEATURES:
        if card not in seen:
            if not (COMPONENTS / card).is_dir():
                out.append(f"#{n} {what}: {card} has no card any more, so take the row out of features.py")
                continue
            seen[card] = open_card(card).evaluate("""() => { const t = (e) => { if (!e) return ''; for (const d of e.querySelectorAll('details')) d.open = true; return [...e.querySelectorAll('[role=switch], [aria-label]')].map((x) => x.getAttribute('aria-label') || '').join(' ') + ' ' + e.innerText; };
              const page = document.querySelector('[data-calm]'); return [page ? (document.querySelector('.wf-nav') || {innerText: ''}).innerText + ' ' + t(page) : t(document.querySelector('main')), t(document.querySelector('.offpage'))]; }""")
        page, off = (re.sub(r"\s+", " ", x).lower() for x in seen[card])
        if not re.search(words, page if where == ON else off):
            out.append(f"#{n} {what}: not {where} on {card}")
    return out


if __name__ == "__main__":
    from playwright.sync_api import sync_playwright
    from check import harness
    with sync_playwright() as p:
        g = p.chromium.launch().new_page(viewport={"width": 1440, "height": 900})
        def card(n):
            g.goto(harness(COMPONENTS / n / "preview.html", "light").as_uri())
            return g
        found = problems(card)
    print("\n".join(found) or f"all {len(FEATURES)} features of the last two weeks are where they should be")
