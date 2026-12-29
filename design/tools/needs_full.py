"""A request in full (#1675): everything a person needs to decide, on the page where it is asked. The owner said on 27 Dec: the more a thing
needs me, the more it may say. He misses the images and the story when it is important, and does not mind the text then.

So a request has one of two sizes. In full, when it needs attention: it holds something up, spends, or can't be taken back. It has what it
is about, every picture, what pi found, each choice with what it does and takes, why pi suggests one, each vote, what it holds up, and
what happened until now. As a line with its button, when one press is all it needs."""
import re
from poolrows import *

FIVE = ('<table class="rqt"><thead><tr><th scope="col">Issue</th><th scope="col">It went to</th><th scope="col">Fixed in</th></tr></thead><tbody>' + "".join(
    f'<tr><td><a class="link" href="#">{i}</a></td><td>{ptag("web")}</td><td>{ptag(f_)}</td></tr>' for i, f_ in [("web#531", "api"), ("web#524", "api"), ("web#519", "web"), ("web#512", "api"), ("web#508", "web")]) + "</tbody></table>")
WAIT3 = ('<table class="rqt"><thead><tr><th scope="col">Issue</th><th scope="col">Label</th><th scope="col">Waits since</th></tr></thead><tbody>' + "".join(
    f'<tr><td><a class="link" href="#">{i}</a></td><td>{l}</td><td>{w}</td></tr>' for i, l, w in [("web#533", "bug", "11:02"), ("web#535", "pi:frontend", "13:47"), ("web#537", "pi:frontend", "14:31")]) + "</tbody></table>")
TRIED = ('<table class="rqt"><thead><tr><th scope="col">Round</th><th scope="col">What pi tried</th><th scope="col">Paying then</th></tr></thead><tbody>' + "".join(
    f"<tr><td>{n}</td><td>{a}</td><td>{b}</td></tr>" for n, a, b in [(1, "Wait longer for the card service", "fails"), (2, "Send the request in its old form", "fails"), (3, "main without #519", "<b>works</b>")]) + "</tbody></table>")
CI_ = [("gap", "Lines 4 to 9"), ("ctx", "  exports:"), ("ctx", "    runs-on: ubuntu-24.04"), ("add", "    services:"), ("add", "      postgres:"), ("add", "        image: postgres:17.2"), ("add", "        env:"), ("add", "          POSTGRES_HOST_AUTH_METHOD: trust"),
       ("add", "        ports:"), ("add", "          - 5432:5432"), ("ctx", "    steps:"), ("ctx", "      - uses: actions/checkout@v4"), ("ctx", "      - run: npm ci"), ("ctx", "      - run: npm run test:exports"), ("add", "        env:"), ("add", "          DATABASE_URL: postgres://postgres@localhost:5432/postgres")]
CI_LINES = ('<div class="diff diff--read"><div class="diff__h">' + ic("git", "ic ic--sm") + '.github/workflows/test.yml</div><div class="diff__b" tabindex="0" role="region" aria-label="The lines it adds">' + "".join(f'<span class="d-{k}">{x}</span>' for k, x in CI_) + "</div></div>")
assert sum(k == "add" for k, _ in CI_) == 9
# ---------------------------------------------------------------- a step you can do from where it stands (#1743)
# The owner on 29 Dec: when pi wants me to do something, it names a file that is hard to find. So a step says what to do, where, and holds
# the thing itself: the whole command with Copy, or a button to the exact page. check.py fails on a step that has neither and is no work by hand.
def cmd_(text, says="The command"):
    """A command, whole: every line of it, as text. Copy takes what stands there and nothing else. A line that does not fit goes on under
    itself, further in, so nobody takes its second half for a line of its own."""
    lines_ = "".join(f"<span>{l}</span>" for l in text.split("\n"))
    return f'<div class="do-c{"" if chr(10) in text else " do-c--1"}"><pre tabindex="0" role="region" aria-label="{says}">{lines_}</pre>{btn("Copy", "", "layers")}</div>'


def step_(what, where, body="", then="", done="", hand=False, tick=True):
    """what: a verb first. where: (icon, words). body: the command or the button that opens the page. then: what you see when it worked. done: who ticked it."""
    head_ = f'<label class="do-t"><input type="checkbox"{" checked" if done else ""}><b>{what}</b></label>' if tick else f'<p class="do-t"><b>{what}</b></p>'
    return (f'<li class="do-s{" do-s--done" if done else ""}{" do-s--hand" if hand else ""}{"" if tick else " do-s--no"}">{head_}<p class="do-w">{sm(where[0])}{where[1]}{f"<span>{done}</span>" if done else ""}</p>{body}'
            f'{f"<p class=do-n>{then}</p>" if then else ""}</li>')


def do_(steps, count=True):
    n = sum("do-s--done" in s for s in steps)
    return f'<ol class="do">{"".join(steps)}</ol>' + (f'<p class="do-p">{n} of {len(steps)} done</p>' if count and len(steps) > 1 else "")


def mail_(to, subject, text, files=()):
    """A message, ready to send: to whom, its subject, all of its text and its files. It opens in the person's own mail, and pi never sends one."""
    row = lambda k, v: f"<div><dt>{k}</dt><dd>{v}</dd></div>"
    return (f'<div class="do-m"><dl>{row("To", to)}{row("Subject", subject)}</dl><p>{text}</p>{"".join(f"<a class=link href=#>{sm('box')}{n}</a>" for n in files)}'
            f'<div class="tk__acts">{btn("Open in your mail", "", "comment")}{btn("Copy the text", "", "layers")}</div></div>')


def value_(label, value=""):
    """What a step shows and a later one needs. It is filled in there, so nobody types it into a command."""
    return f'<label class="field do-v"><span class="field__label">{label}</span><input class="input" type="text" value="{value}"></label>'


def warn_(words):
    return f'<p class="do-f do-f--warn">{sm("attention")}{words}</p>'


TERM, PAGE_ = ("terminal", "On your computer, in Terminal"), lambda host: ("globe", f"On {host}")
SECRETS_CMD = """for name in EMAIL PASSWORD; do
  op read -n "op://Shop/live-test/$name" |
    gh secret set "SHOP_TEST_$name" --repo acme/web
done
gh secret list --repo acme/web"""
S_CMD = lambda done="": step_("Copy the 2 values from 1Password to GitHub", TERM, "" if done else cmd_(SECRETS_CMD) + '<p class="do-f">The same as <a class="link" href="#" target="_blank" rel="noopener">docs/live-test.md, lines 12 to 16</a></p>',
    "" if done else "It changes 2 secrets of acme/web. 1Password asks you first, and no value shows. At the end you see <code>SHOP_TEST_EMAIL</code> and <code>SHOP_TEST_PASSWORD</code>.", done)
S_PAGE = lambda done="": step_("See that both names stand there", PAGE_("github.com"), "" if done else f'<div class="tk__acts">{btn("Open the secrets of acme/web", "", "globe")}</div>', "" if done else "No Terminal here? Add both on that page yourself.", done)

CARRIER_MAIL = mail_("service@parcels.example", "On which days do you deliver?", "Hello,<br><br>On which days do you deliver, for each country in the list? We want to tell our customers when a parcel arrives. A link to a page is enough.<br><br>Kind regards,<br>the web shop of acme", ("our-countries.csv, 2 KB",))

FULL = {
    "carrier": dict(who="Show when a parcel arrives", ref="acme/web#556", about="The order page will say on which day a parcel arrives. For that pi needs the days on which the carrier delivers in each country.",
        tried=[("refused", "It could not open parcels.example", "It is on no list. 4 times, in 2 runs"), ("search", "It searched the web", "The newest list it found is from 2024")],
        pic=None, found=("What it asks you to do", do_([step_("Send this mail", ("comment", "From your own mail"), CARRIER_MAIL, "They answer within 2 days as a rule. Paste what they write with Done.")]), None),
        choices=[("Let pi read parcels.example", "It looks up the days itself, and you send nothing.", "One run, at most $1.00."), ("Done", "The mail is sent. pi goes on with what you paste.", ""), ("I don&#39;t agree", "pi can do it itself, there is another way, or it is not needed. Also when you can&#39;t.", "")],
        chip="no work for you", links=[], send="Tell pi", keep=False, why="Without the days the order page can only say 2 to 5 days, as it does now.", votes=None, tally="Why it matters",
        holds=[], goals=False,
        story=[("14:35", "bolt", "Fix frontend issues picked it up", ""), ("14:41", "refused", "parcels.example was closed to it", "pi-dispatch counted that, not pi."), ("15:18", "refused", "The same in a second run", ""), ("15:21", "you", "pi asked you for a mail", "")]),
    "secrets": dict(who="Test the live shop every night", ref="acme/web#552", about="Every night a test opens the shop and buys something. To sign in it needs a name and a password, and GitHub has neither yet. They are in your 1Password, and pi may not read them.",
        pic=None, found=("What to do", do_([S_CMD(), S_PAGE()]), None),
        choices=[("Done", "pi looks if both names are there, never the values, and starts the test.", "At most $1.00."), ("I don&#39;t agree", "pi can do it itself, there is another way, or it is not needed. Also when you can&#39;t.", "")],
        links=[], send="Tell pi", keep=False, why="Until then nobody sees it when paying breaks at night.", votes=None, tally="Why it matters",
        holds=[("Test the shop before each release", "web")], goals=False,
        story=[("13:20", "pr", "The night test was merged", "As web#553."), ("14:48", "attention", "Its first run could not sign in", "GitHub has no SHOP_TEST_EMAIL."), ("15:06", "you", "pi asked you", "Only you may read these values.")]),
    "export": dict(who="Triage new api issues", ref="acme/api#131", about="Customers run into the export limit: some with one key, some with several. The issue asks for a limit per key and for one per account, and only one can be the rule. pi can build either in this run.",
        pic=("issue", "lee asks it on 30 Nov. sam replies: per account, because their team shares keys."),
        found=("How it works today", "The limiter counts requests per API key, and billing meters exports per key too. Per account needs a counter of its own, and a migration for accounts with several keys.", ("code", "src/limits/rate.ts, lines 18 to 22: the count is by key.")),
        choices=[("Per API key", "Each key gets its own limit, as it is billed.", "About 40 lines and their tests, in this run."), ("Per account", "All keys of an account share one limit. Stricter for teams.", "Also a migration, as a second pull request. Hard to take back."), ("Something else", "Your words go to pi as the answer.", "")],
        links=["The issue", "src/limits/rate.ts", "Its plan, gh-2f6a"], send="Send", keep=True, why="The issue&#39;s example counts requests per key, and billing meters per key. pi would change its mind if one account&#39;s keys should share a quota.", votes="api#131", tally="The council voted 2 to 1",
        holds=[("Rate limit docs page", "api"), ("Exports page for the launch", "billing")], goals=True,
        story=[("30 Nov", "issue", "lee opened the issue", ""), ("30 Nov", "comment", "sam replied", "Per account, please: our team shares keys."), ("15:02", "running", "pi started", "On mini1, with gemini-3.5-flash-lite."), ("15:05", "eye", "pi read 7 files", "The limiter and the meter both count by key."),
               ("15:09", "edit", "pi wrote its plan", "40 lines in rate.ts and their tests, once this is answered."), ("15:13", "you", "pi asked you", "The run stopped there. It holds no slot and costs nothing while it waits."), ("15:16", "shield", "The council split", "Risk and Cost chose Per API key, Maintainer chose Per account.")]),
    "raise": dict(who="Fix frontend issues", ref="acme/web#415", about="pi repairs 25 flaky browser tests. 11 are fixed, for $4.71 of its $5.00. The other 14 fail the same way, so it asks for one more run, of $8.00 at most.",
        pic=("tests", "The last test run: 11 passed, 14 timed out on the checkout frame."),
        found=("Which tests are left", "All 14 wait for the checkout frame, in checkout.spec.ts and payment.spec.ts. The 11 that are fixed had the same timeout. The fix waits until the frame has loaded, in place of 2 seconds.", None),
        choices=[("Approve $8.00", "pi goes on in a new run and finishes the 14.", "At most $8.00, on OpenRouter."), ("Decline", "pi opens a pull request with the 11 fixes.", "Within its $5.00. The other 14 stay flaky.")],
        links=["The issue", "The test report", "The 11 fixes so far"], send="Approve $8.00", keep=False, why="The 14 fail the same way as the 11 it fixed. A second try later would spend the $4.71 again. pi would change its mind if they failed for another reason.", votes="web#415", tally="The council would approve, 3 to 0",
        holds=[("New checkout tests", "web")], goals=False,
        story=[("12:40", "bolt", "Fix frontend issues picked it up", "sam labelled it pi:frontend."), ("12:41", "running", "pi started", "On mini2, with qwen3-coder on OpenRouter."), ("13:30", "eye", "pi found the cause", "The tests wait 2 seconds for a frame that takes 3."), ("14:50", "done", "11 of the 25 tests pass", "For $3.90."),
               ("15:24", "spend", "Its money is nearly used", "$4.71 of $5.00."), ("15:27", "you", "pi asked you", "The run stopped there.")]),
    "label": dict(who="triage", ref="", about="People report them on the export page, so triage sends them to web. 3 of the last 5 were then fixed in api. It wants one rule for the new ones.",
        pic=("export", "web#531, as lee reported it. The page shows the fault, and the export queue of api made it."),
        found=("The last 5 export issues", FIVE, None),
        choices=[("api", "triage labels new ones for api.", "Fix api issues picks them up."), ("web", "triage labels them for web, as now.", "Fix frontend issues picks them up."), ("Something else", "Your words go to triage as the answer.", "")],
        links=["web#531, on GitHub", "Its fix in api"], send="Send", keep=False, suggests=True, why="The fault was in its export queue 3 times out of 5. pi would change its mind if the page itself were rebuilt.", votes=None, tally="Why pi suggests api",
        holds=[], goals=False,
        story=[("4 Dec", "issue", "web#512 went to web", "It was fixed in api the next day."), ("Mon", "issue", "web#524 went to web", "sam moved it to api."), ("09:12", "issue", "web#531 went to web", "Fixed in api at 13:05."), ("15:19", "you", "triage asked you", "It goes on with the other issues while it waits.")]),
    "access": dict(who="triage", ref="", about="triage sorts the issues of acme/web, and labeler puts the labels on. Its GitHub App cannot see acme/web, so 3 labels wait. Only an owner of acme can change that.",
        pic=("repos", "Where you choose it. acme/web has no tick yet."),
        found=("What to do", do_([step_("Let acme-labeler use acme/web", ("globe", "On github.com, as an owner of acme"), f'<div class="tk__acts">{btn("Open its repositories", "", "globe")}</div>', "Choose acme/web in that list, and press Save. The page then says 3 repositories.")]) + '<h3 class="do-h">The labels that wait</h3>' + WAIT3, None),
        choices=[("Done", "triage asks labeler for the 3 labels again.", "It takes your word for it."), ("I don&#39;t agree", "triage can do it itself, there is another way, or it is not needed. Also when you can&#39;t.", "")],
        links=[], send="Tell triage", keep=False, suggests=False, why="3 issues wait for a label. Needed by Thu 10 Dec, by anyone who owns acme.", votes=None, tally="Why it matters",
        holds=[], goals=False,
        story=[("11:02", "attention", "labeler could not label web#533", "Its App has no access to acme/web."), ("14:36", "comment", "labeler told triage", "The same for 2 more issues."), ("14:40", "you", "triage asked you", "It goes on with api and api-docs.")]),
    "ups": dict(who="Find out why the UPS beeps", ref="acme/docs#93", about="The UPS has said RB, replace battery, since 09:40. Its test held mini1 for 4 minutes. When it was new it held 20. The batteries are from March 2022.",
        pic=("ups", "What it shows, as sam pasted it at 14:05."),
        found=("What to do", do_([step_("Buy 2 batteries, 12 V 7 Ah, F2", PAGE_("batteries.example"), f'<div class="tk__acts">{btn("Open this battery", "", "globe")}</div>', "About €38 for both. You pay them."), step_("Swap them", ("box", "At the UPS, beside mini1"), '<ol class="rq-ol"><li>Leave the UPS on and plugged in.</li><li>Open the front panel: one screw at the bottom.</li><li>Pull the battery tray out by its tab.</li><li>Take the black lead off first, then the red one.</li><li>Put the new ones in the same way round, red lead first.</li></ol><p class="do-f"><a class="link" href="#" target="_blank" rel="noopener">The UPS manual, page 14</a></p>', hand=True), step_("Press its test button, and note the minutes", ("box", "At the UPS"), "", "It should hold for about 20.", hand=True)]), None),
        choices=[("Ordered, not in yet", "It leaves this list until the day you give, and then asks: did it arrive?", ""), ("Done", "pi writes the new date and your minutes on mini1&#39;s page.", "It takes your word for it."), ("I don&#39;t agree", "pi can do it itself, there is another way, or it is not needed. Also when you can&#39;t.", "")],
        links=[], send="Tell pi", keep=False, why="Until then a power cut stops mini1 after 4 minutes, with what runs on it. Needed by Mon 14 Dec.", votes=None, tally="Why it matters",
        holds=[], goals=False,
        story=[("09:40", "attention", "The UPS began to beep", "RB: replace battery."), ("11:20", "issue", "sam opened docs#93", "Find out why it beeps."), ("14:05", "comment", "sam pasted what it says", "240 seconds left, batteries of March 2022."), ("14:32", "you", "pi asked for new batteries", "It read the manual, and found the type: 12 V 7 Ah, F2.")]),
    "limits": dict(who="Triage new api issues", asks="asks 3 questions", ref="acme/api#131", about="The issue asks for 60 exports a minute, once per key and once per account. pi can build either.",
        steps=[("on", "Limit", "pi suggests Per API key"), ("", "At the limit", "pi suggests Refuse, and say when"), ("", "Start", "yours to decide"), ("end", "Check and send", "0 of 3 answered")],
        pic=("limit", "One team with 3 keys: 180 exports a minute per key, or 60 per account."),
        found=("What pi checked", "It read the issue, the limiter and the billing meter. Both count requests per key today.", None),
        choices=[("Per API key", "Each key has its own limit.", "One setting changes it later."), ("Per account", "All keys of a team share one.", "Also a migration."), ("Both", "Whichever comes first.", ""), ("Something else", "Your words, or a question back to pi.", "")],
        links=["The issue", "src/limits/rate.ts"], send="Use this answer", also="Take pi&#39;s 2 suggestions", keep=False, suggests=True, why="The issue&#39;s example counts per key, and billing meters per key. A team can split its work over keys. The council agrees, 3 to 0.", votes=None, tally="Why pi suggests Per API key",
        holds=[], goals=False,
        story=[("30 Nov", "issue", "lee opened the issue", ""), ("30 Nov", "comment", "sam replied", "Per account, please: our team shares keys."), ("15:05", "eye", "pi read 7 files", ""), ("15:13", "you", "pi asked 3 questions at once", "So that you are asked one time.")]),
    "start": dict(who="Triage new api issues", asks="asks 3 questions", ref="acme/api#131", about="The issue names no day. Customers who are over the new limit will notice it, and only you know who has to hear of it first.",
        steps=[("ok", "Limit", "Per API key"), ("ok", "At the limit", "Refuse, and say when"), ("on", "Start", "yours to decide"), ("end", "Check and send", "2 of 3 answered")],
        pic=None, found=("What pi checked", "4 customers went over 60 a minute in the last 30 days. pi can switch it on by a date.", None),
        choices=[("With the billing launch", "On 15 January, for everyone at once.", ""), ("At once", "As soon as it merges.", ""), ("Something else", "Another day, or a question back to pi. What you answered already stands.", "")],
        links=["The 4 customers"], send="Check and send", keep=False, suggests=False, pick=False, why="It can&#39;t see who was told. So nothing is picked here, and the button waits for your choice.", votes=None, tally="Why pi suggests nothing",
        holds=[], goals=False, story=[("15:13", "you", "pi asked 3 questions at once", ""), ("15:36", "done", "You answered 2", "They stay on this page until you send all 3.")]),
    "end": dict(who="Fix frontend issues", ref="acme/web#521", about="The reviewer found the same 3 things in two rounds, so pi stopped by itself, at $1.02 of its $6.00. It asks this once. After your answer the task merges or closes.",
        pic=("empty", "With a filter set it says that you have no exports, though there are some."),
        found=("What the reviewer found, twice", '<ol class="rq-ol"><li>No test covers an export with no rows.</li><li>With a filter set the text is wrong.</li><li>Download stays on, and gives an empty file.</li></ol>', None),
        choices=[("Make it smaller", "pi keeps the part that is ready, and shows you the split first.", ""), ("One last round", "These 3 things only, and one review of them.", ""), ("Merge it now", "You merge it. The 3 things become issues.", ""), ("Something else", "Set the finish line yourself, in your words.", ""), ("Close this task", "Its pull request and its issue close. The branch stays.", "")],
        links=["Its pull request, #529", "Both reviews"], send="Send", keep=False, suggests=True, why="The empty state itself is right. Only what hangs on the filter keeps coming back. pi writes down what that part needs later.", votes=None, tally="Why pi suggests Make it smaller",
        holds=[], goals=False,
        story=[("14:10", "pr", "pi opened #529", ""), ("14:32", "shield", "The reviewer found 3 things", "pi went back for them, for $0.42."), ("15:28", "shield", "The same 3 things again", "Nothing new in that round."), ("15:31", "you", "pi asked you", "It stopped by itself, one round before its last.")]),
    "ci": dict(who="Fix api issues", ref="acme/api#183", about="The export tests need a database beside them. pi wrote the tests on #184. The file that tells CI to start one is protected, so pi shows you its lines and adds none of them itself.",
        pic=None, found=("The 9 lines it adds, to 1 file", CI_LINES, None),
        choices=[("Approve and apply", "Exactly these lines go on #184, in your name.", "Its checks run, and then pi goes on."), ("Ask for something else", "Your words go to pi, and it shows you new lines.", ""), ("Decline", "pi goes on without it, or says that it can&#39;t.", "")],
        links=["The issue", "#184, its pull request"], send="Approve and apply", keep=False, suggests=False, why="No new secret and no new permission. It starts one image from outside, postgres:17.2, that is not pinned to a digest. You can take it back with one press until #184 merges.", votes=None, tally="What it can reach",
        holds=[], goals=False,
        story=[("14:20", "bolt", "Fix api issues picked it up", "sam labelled it pi:fix."), ("14:51", "edit", "pi wrote 6 tests for the export", "They are on #184."), ("15:08", "attention", "All 6 failed in CI", "No database answered them."), ("15:20", "you", "pi asked you", "The run ended there, at $0.41 of its $2.00.")]),
    "fault": dict(who="pi-dispatch", ref="", at="mini1", about="Three runs in a row stopped there with the same words. So pi-dispatch starts no more jobs on mini1, and 8 tasks wait. That costs nothing.",
        pic=("night", "Both machines, from 01:00 to 08:00. Red is a run that stopped, a ring is a try."),
        found=("What changed just before", "<p>At 01:55 ops refreshed the network rules of mini1. The last run that ended well was at 01:48, and the first one stopped at 02:10. mini2 works.</p><h3>What each run got</h3><p><code>connect ETIMEDOUT: the egress proxy did not answer</code></p>", None),
        choices=[("Try one job now", "Sort the export list goes first. When it gets through, all 8 go on and this closes.", ""), ("Run the doctor", "It checks the proxy, the network and the disk of mini1.", "No model, so no cost."), ("Let all of them go on", "They start in their old order.", "Three in a row with the same fault stop it again.")],
        links=["mini1", "The log of the last try"], send="Try one job", keep=False, suggests=False, why="pi-dispatch tries one job an hour by itself, next at 08:28. No task used one of its rounds. The 3 runs and 5 tries cost $0.31.", votes=None, tally="If you do nothing",
        holds=[], goals=False,
        story=[("01:55", "config", "ops refreshed the network rules of mini1", ""), ("02:10", "attention", "A run stopped", "Then one at 02:31 and one at 02:58, each of another task."), ("02:58", "pause", "No more jobs start on mini1", "Three in a row is one fault. You got one message."), ("03:01", "fleet", "2 tasks went to mini2", "Their automations may run there too."), ("03:28", "rerun", "One job tried, and stopped", "The doctor had found nothing."), ("07:28", "rerun", "The fifth try stopped", "One an hour, and never more than one job.")]),
    "main": dict(who="Fix frontend issues", ref="acme/web#549", about="Since 14:51 nobody can pay with a saved card on staging. It came in with #519 or #518. pi tried to fix it three times. While main fails, 2 merges wait.",
        pic=("pay", "Staging, 15:33. The payment stays on One moment."),
        found=("What the three rounds show", TRIED, None),
        choices=[("Take #519 out", "pi opens a pull request with the old lines and tests it on staging. You merge it.", "web#510 opens again, with what went wrong."), ("One more round", "pi goes on from what the third one found.", ""), ("Let merges go on", "The 2 merges go through, and main stays broken until someone fixes it.", ""), ("Something else", "Your words go to pi as the answer.", "")],
        links=["The issue", "#519", "The test of 15:33"], send="Send", keep=False, suggests=True, why="main works without it, and #518 has no part in the fault. pi would change its mind if the card service itself had changed today.", votes=None, tally="Why pi suggests Take #519 out",
        holds=[("Sort exports by date", "web"), ("Filter controls for exports", "web")], goals=False,
        story=[("14:02", "pr", "#518 was merged", "A faster CSV."), ("14:09", "pr", "#519 was merged", "Pay with a saved card."), ("14:51", "attention", "main fails", "2 of 31 tests, both about paying."), ("14:52", "running", "pi began to fix it", "A task of its own, first in line."), ("15:35", "you", "pi asked you", "Three rounds is the most it does by itself.")]),
}


def picture(kind):
    if kind == "export":
        rows = "".join(f'<rect class="ln" x="14" y="{104 + i * 17}" width="{[150, 118, 136][i]}" height="8" rx="4"/><rect class="ln" x="250" y="{104 + i * 17}" width="52" height="8" rx="4"/>' for i in range(3))
        return ('<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/><rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">Exports</text>'
                f'<rect class="hl" x="14" y="40" width="292" height="44" rx="6"/><circle class="bad" cx="32" cy="62" r="6"/><text class="t b" x="48" y="59">The export failed</text><text class="t m" x="48" y="74">500 from /api/exports, request 7f3a</text>{rows}</svg>')
    frame = lambda b, h="": f'<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/>{b}</svg>'
    if kind == "repos":
        row = lambda i, n, on: (f'<rect class="hl" x="10" y="{58 + i * 30}" width="300" height="26" rx="6"/>' if not on else "") + f'<rect class="{"av" if on else "bg"}" x="20" y="{64 + i * 30}" width="14" height="14" rx="4"/>' + (f'<rect class="ln" x="20" y="{64 + i * 30}" width="14" height="2"/>' if not on else "") + (f'<text class="t b" x="22.5" y="{75.5 + i * 30}">✓</text>' if on else "") + f'<text class="t{"" if on else " b"}" x="44" y="{75 + i * 30}">{n}</text>'
        return frame('<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">acme-labeler</text><text class="t f" x="20" y="46">It may use these repositories</text>' + row(0, "acme/api", True) + row(1, "acme/api-docs", True) + row(2, "acme/web", False))
    if kind == "night":
        x = lambda h: 62 + (h - 1) * 34
        dot_ = lambda h, y, k: f'<circle class="{k}" cx="{x(h):.0f}" cy="{y}" r="5"/>'
        lane = lambda n, y: f'<rect class="ln" x="54" y="{y - 9}" width="256" height="18" rx="9"/><text class="t b" x="10" y="{y + 4}">{n}</text>'
        tries = "".join(f'<circle class="bad" cx="{x(h):.0f}" cy="66" r="5"/><circle class="bg" cx="{x(h):.0f}" cy="66" r="2.6"/>' for h in (3.47, 4.47, 5.47, 6.47, 7.47))
        return frame(lane("mini1", 66) + lane("mini2", 104) + dot_(1.2, 66, "ok") + dot_(1.8, 66, "ok") + "".join(dot_(h, 66, "bad") for h in (2.17, 2.52, 2.97)) + tries + "".join(dot_(h, 104, "ok") for h in (1.5, 3.2, 4.4, 5.9, 7.1)) +
                     f'<rect class="av" x="{x(1.92) - 1:.0f}" y="34" width="2" height="84"/><text class="t b" x="{x(1.92) - 4:.0f}" y="27">01:55, new rules</text>' + "".join(f'<text class="t f" x="{x(h) - 13:.0f}" y="144">0{h}:00</text>' for h in (1, 3, 5, 7)))
    if kind == "limit":
        keys = lambda y, n: "".join(f'<rect class="av" x="{14 + i * 74}" y="{y}" width="68" height="18" rx="6"/>' for i in range(n))
        return frame(f'<text class="t b" x="14" y="24">Per API key</text>{keys(34, 3)}<text class="t b" x="262" y="48">180</text><text class="t f" x="14" y="70">each of the 3 keys gets 60</text><text class="t b" x="14" y="104">Per account</text>{keys(114, 1)}<text class="t b" x="262" y="128">60</text><text class="t f" x="14" y="150">the 3 keys share 60</text>')
    if kind == "empty":
        return frame('<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">Exports</text><rect class="ln" x="14" y="38" width="112" height="20" rx="10"/><text class="t" x="26" y="52">Last week only</text><rect class="hl" x="56" y="78" width="208" height="28" rx="6"/><text class="t b" x="88" y="96">You have no exports</text><rect class="av" x="118" y="122" width="84" height="20" rx="10"/><text class="t" x="134" y="136">Download</text>')
    if kind == "pay":
        return frame('<rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">Pay</text><rect class="ln" x="60" y="42" width="200" height="30" rx="7"/><text class="t" x="74" y="61">Saved card, ends in 4242</text>'
                     '<rect class="hl" x="60" y="84" width="200" height="30" rx="7"/><text class="t b" x="122" y="103">One moment…</text><text class="t f" x="92" y="136">30 seconds later, the same</text>')
    if kind != "ups":
        return shot_svg(kind)
    leds = "".join(f'<rect class="{"bad" if i == 0 else "ln"}" x="{196 + i * 14}" y="56" width="10" height="6" rx="3"/>' for i in range(5))
    body = ('<rect class="ln" x="40" y="16" width="240" height="128" rx="12"/><rect class="bg" x="58" y="38" width="118" height="58" rx="6"/><text class="t b" x="70" y="62">RB</text><text class="t" x="70" y="80">replace battery</text>'
            f'<text class="t b" x="196" y="48">Battery</text>{leds}<text class="t f" x="196" y="82">4 min left</text><circle class="bg" cx="204" cy="118" r="9"/><text class="t f" x="220" y="122">test</text>')
    return f'<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/>{body}</svg>'


def fig(p):
    return f'<figure class="rq-f"><a href="#" target="_blank" rel="noopener noreferrer" aria-label="Open this picture in full size">{picture(p[0])}</a><figcaption>{p[1]}</figcaption></figure>' if p else ""


def dot(k):
    return mark("ask") if k == "you" else (f'<i class="st-i tone-attention">{ic("attention", "ic ic--sm")}</i>' if k == "attention" else f'<i class="st-i{" tone-ok st-i--ok" if k == "done" else ""}">{ic(k, "ic ic--sm")}</i>')


def story_(rows, then=(), pics=None):
    """What happened, in order: when, what, and in one sentence what came of it. then: what is still to come, dashed."""
    return '<ol class="st-l">' + "".join(f'<li><time>{t}</time>{dot(k)}<span><b>{a}</b>{f"<small>{b}</small>" if b else ""}{fig((pics or {}).get(i))}</span></li>' for i, (t, k, a, b) in enumerate(rows)) + "".join(
        f'<li class="st-to"><time></time><i class="st-i"></i><span><b>{a}</b></span></li>' for a in then) + "</ol>"


def votes_(ref):
    v = lambda r, w, on: f'<li><i class="gl-m gl-m--{"you" if on else "no"} tone-{"parked" if on else "idle"}">{ic("done" if on else "minus", "ic ic--sm")}</i><span><b>{r[0]}: {r[3]}</b><small>{w}</small></span></li>'
    m = COUNCIL[ref]["members"]
    lead = max({x[3] for x in m}, key=lambda c: sum(x[3] == c for x in m))
    return '<ul class="vt">' + "".join(v(x, x[7], x[3] == lead) for x in m) + "</ul>"


def steps_of(r):
    """Several questions in one request: where you are, and what is answered. The last step checks and sends them together."""
    if not r.get("steps"):
        return ""
    n = iter(range(1, 9))
    li = lambda k, t, w: f'<li class="qs--{k or "to"}"><a href="#"{" aria-current=step" if k == "on" else ""}><i>{ic({"ok": "done", "end": "chev-r"}[k], "ic ic--sm") if k in ("ok", "end") else ""}{"" if k in ("ok", "end") else next(n)}</i><span><b>{t}</b><small>{w}</small></span></a></li>'
    out = ""
    for k, t, w in r["steps"]:
        if k == "ok": next(n)
        out += li(k, t, w)
    return f'<ol class="qs">{out}</ol>'


def request(k, title=True, story=True, wide=False, short=False):
    """A request in full. Read at the left, decide at the right. On a phone the answers follow what it is about."""
    m, p, since, q, *_ = ASKS[k]
    r = FULL[k]
    waits = m == "todo" or not r.get("pick", True)  # a To do, and a question where pi suggests nothing: nothing is picked at first, and its button waits for a choice
    opts = "".join(f'<li><label class="op{" op--on" if i == 0 and not waits else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{n}</b>{f"<span class=chip>{r.get('chip', 'pi suggests')}</span>" if i == 0 and (r["votes"] or r.get("suggests") or r.get("chip")) else ""}<small>{does}{f" {takes}" if takes else ""}</small></span></label></li>' for i, (n, does, takes) in enumerate(r["choices"]))
    head_ = f'<header class="rq-h">{mark(m)}{ptag(p) if p else f'<span class="rq-at">{ic("fleet", "ic ic--sm")}{r["at"]}</span>'}<span>{r["who"]} {r.get("asks", "asks")}</span>{f'<a class="link" href="#">{r["ref"]}, on GitHub</a>' if r["ref"] else ""}<span class="rq-w">{since}</span></header>' + steps_of(r) + (f'<h2 class="rq-q">{q}</h2>' if title else "")
    tried = '<h3>What pi tried first</h3><ul class="do-tr">' + "".join(f"<li>{sm(i)}<span><b>{a}</b><small>{b}</small></span></li>" for i, a, b in r["tried"]) + "</ul>" if r.get("tried") else ""
    about = f'<section class="rq-1"><p>{r["about"]}</p>{fig(r["pic"])}{tried}</section>'
    found_text = r["found"][1] if r["found"][1].startswith("<") else f'<p>{r["found"][1]}</p>'
    found = f'<section class="rq-3"><h3>{r["found"][0]}</h3>{found_text}{fig(r["found"][2])}{f"""<p class="rq-k">{"".join(f"<a class=link href=# target=_blank rel=noopener>{t}</a>" for t in r["links"])}</p>""" if r["links"] else ""}</section>'
    keep = '<label class="field__check ak-keep"><input type="checkbox">Keep this answer for next time</label>' if r["keep"] else ""
    answer = f'<section class="rq-2"><h3>Your answer</h3><ul class="ops">{opts}</ul><textarea class="textarea" rows="2" aria-label="Your words to pi" placeholder="Add your own words"></textarea>{keep}{acts(f'<button class="btn" type="button" disabled>{r["send"]}</button>' + (btn("Remind me…", "ghost", "clock", sm=False) if m == "todo" else "") if waits else btn(r["send"], "answer", "comment", sm=False) + (btn(r["also"], "", sm=False) if r.get("also") else ""))}</section>'
    why = f'<section class="rq-4"><h3>{r["tally"]}</h3><p>{r["why"]}</p>{votes_(r["votes"]) if r["votes"] else ""}</section>'
    holds = f'<section class="rq-5"><h3>It holds up</h3>' + lines([(gmark("line"), n, ptag(pp), "") for n, pp in r["holds"]]) + (f'<ul class="gl-rows">{"".join(goal_row(g) for g in TOP)}</ul>' if r["goals"] else "") + "</section>" if r["holds"] else ""
    told = f'<section class="rq-6"><h3>What happened</h3>{story_(r["story"])}</section>' if story else ""
    all_ = f'<a class="rq-all" href="#">How it works today, what it holds up and what happened{ic("chev-r", "ic ic--sm")}</a>' if short else ""
    return f'<article class="rq{" rq--w" if wide else ""}{" rq--do" if m == "todo" else ""}" data-ask data-full aria-label="{q}">{head_}<div class="rq-b"><div class="rq-l">{about}{found}{holds if wide else ""}{told}</div><div class="rq-r">{answer}{why}{"" if wide else holds}</div></div>{all_}</article>'


def queue(big, small, on=0, yet=True):
    """Everything that needs a person, beside the one that is open. What takes attention first, the most urgent on top; then what one press settles."""
    holds = {"export": "holds up 2 goals", "raise": "holds up a task", "ups": "by Mon 14 Dec", "refund": "on the launch path", "access": "by Thu 10 Dec"}
    li = lambda k, i: f'<li><a class="qi{" qi--on" if i == on else ""}" href="#"{" aria-current=true" if i == on else ""}>{mark(ASKS[k][0])}<span><b>{ASKS[k][3]}</b><small>{ptag(ASKS[k][1]) if ASKS[k][1] else ""}{ASKS[k][2]}{f", {holds[k]}" if k in holds else ""}</small></span></a></li>'
    one = lambda k: f'<li class="qi-1"><a class="qi" href="#">{mark(ASKS[k][0])}<span><b>{ASKS[k][3]}</b></span></a>{btn(ASKS[k][6][0][0], "", ASKS[k][6][0][1])}</li>'
    n = len(big) + len(small)
    waits = f'<p class="qu-h">Not yours yet</p><ul><li><a class="qi" href="#">{sm("shield")}<span><b>Date format for exports</b><small>{ptag("web")}the council votes</small></span></a></li></ul>'
    return (f'<nav class="qu" aria-label="What needs you"><p class="tln__h tone-parked">{sm("comment")}Needs you<b>{n}</b></p><p class="qu-h">Your attention</p><ul>{"".join(li(k, i) for i, k in enumerate(big))}</ul>'
            f'<p class="qu-h">One press</p><ul>{"".join(one(k) for k in small)}</ul>{waits if yet else ""}</nav>')


def part(card, id_, new, title="", drop=()):
    """A part of an older card, under the name its line has here. What a line opens is what stands there today."""
    s = (COMPONENTS / card / "preview.html").read_text()
    open_ = re.search(r'<(\w+)[^>]*\sid="' + re.escape(id_) + r'"[^>]*\sdata-panel[^>]*>', s)
    assert open_, (card, id_)
    i, depth = open_.start(), 0
    for m in re.finditer(rf"<(/?){open_[1]}\b[^>]*>", s[i:]):  # a part may hold others of its own kind
        depth += -1 if m[1] else 1
        if not depth:
            s = s[i:i + m.end()]
            break
    if "wf-card" not in open_[0]:  # it has no card of its own there, and gets one here
        s = wcard(title or "As it is there", s.replace(open_[0], open_[0].replace(f' id="{id_}"', "").replace(" data-panel", ""), 1), id_=id_)
    for d in drop:
        assert d in s, (card, id_, d[:60])
        s = s.replace(d, "")
    s = s.replace(f'id="{id_}"', f'id="{new}"')
    return re.sub(r"<h2>.*?</h2>", f"<h2>{title}</h2>", s, count=1) if title else s


# a request on the page of the thing it is about: its own purple ground, with no list beside it
OWN_CSS = """
.nq--own.nq--own { grid-template-columns: minmax(0, 1fr); gap: 10px; } .nq--own > .tln__h { margin: 0; padding: 4px 12px 0; font-size: 16px; } .rq .rq-3 h3:not(:first-child) { margin-top: 18px; }
@media (max-width: 760px) { .nq--own .rq-3.rq-3, .nq--own .rq-5.rq-5, .nq--own .rq-6.rq-6 { display: block; } }
"""


def own(k, id_, **kw):
    """What needs you, on the page where it is asked: the purple ground, and the request as a white sheet."""
    return f'<section class="nq nq--own" id="{id_}" data-panel aria-label="What needs you"><p class="tln__h tone-parked">{sm("comment")}Needs you<b>1</b></p>{request(k, **kw)}</section>'


REQ_CSS = """
.nq { display: grid; grid-template-columns: 286px minmax(0, 1fr); gap: 14px; align-items: start; padding: 14px; border-radius: 30px; background: var(--parked-tint); } .nq > .rq { padding: 24px 26px; border-radius: 20px; background: var(--surface); }
.qu { display: grid; gap: 6px; padding: 8px 0 6px; } .qu > .tln__h { padding: 0 10px 4px; font-size: 16px; } .qu-h { margin: 6px 0 0; padding: 0 10px; color: var(--parked-ink); font-size: 12.5px; line-height: 18px; font-weight: 650; } .qu ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.qi { display: flex; gap: 10px; align-items: flex-start; padding: 10px; border-radius: 14px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; } .qi b { font-weight: 600; } .qi:hover { background: color-mix(in srgb, var(--surface) 55%, transparent); } .qi--on.qi--on { background: var(--surface); } .qi--on b { font-weight: 750; } .qi .mk, .qi > .ic { flex: none; } .qi > .ic { margin: 2px 2px 0; color: var(--ink-muted); } .qi > span:last-child { display: grid; gap: 4px; min-width: 0; } .qi small { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .qi-1 { display: grid; justify-items: start; } .qi-1 .btn { margin: -4px 0 8px 40px; }
.rq { display: grid; gap: 14px; min-width: 0; } .rq-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; } .rq-w { margin-left: auto; } .rq-q { margin: 0; font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.01em; text-wrap: balance; }
.rq-b { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 32px; align-items: start; } .rq-l, .rq-r { display: grid; gap: 22px; min-width: 0; } .rq section { min-width: 0; } .rq p { margin: 0 0 12px; font-size: 14.5px; line-height: 22px; } .rq h3 { margin: 0 0 8px; font-size: 14.5px; line-height: 20px; font-weight: 750; } .rq-f { margin: 0; } .rq--w .rq-f { max-width: 500px; } .rq-f a { display: block; border-radius: 12px; box-shadow: 0 0 0 1px var(--line); overflow: hidden; } .rq-f .ny-img { max-width: none; } .rq-f figcaption { margin-top: 7px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; } .rq-ol { margin: 0; padding-left: 20px; list-style: decimal; font-size: 14.5px; line-height: 21px; }
.rq .rq-k { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 12px 0 0; font-size: 13.5px; } .rq-all { display: none; } .rq-2 .textarea { width: 100%; margin-top: 8px; } .rq-2 .tk__acts { margin-top: 12px; } .rq .cl li:first-child { border-top: 0; } .rq .chip { margin-left: 8px; }
.ops { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; } .op { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; line-height: 21px; } .op--on { box-shadow: inset 0 0 0 2px var(--parked); background: var(--parked-tint); }
.op__r { flex: none; width: 18px; height: 18px; margin-top: 2px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ink-faint); } .op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--parked); } .op small { display: block; margin-top: 1px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.vt { display: grid; gap: 14px; margin: 4px 0 0; padding: 0; list-style: none; } .vt li { display: flex; gap: 12px; align-items: flex-start; font-size: 14px; line-height: 20px; } .vt i { flex: none; } .vt b::first-letter { text-transform: uppercase; } .vt b { display: inline-block; } .vt small { display: block; margin-top: 1px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.st-l { margin: 0; padding: 0; list-style: none; } .st-l li { position: relative; display: grid; grid-template-columns: 50px 22px minmax(0, 1fr); gap: 12px; padding-bottom: 14px; font-size: 14px; line-height: 20px; } .st-l li:not(:last-child)::before { content: ""; position: absolute; left: 72px; top: 22px; bottom: 0; width: 2px; background: var(--line); } .st-l time { color: var(--ink-muted); font-size: 12.5px; line-height: 21px; font-variant-numeric: tabular-nums; } .st-l b { font-weight: 650; } .st-l small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .st-l .mk { width: 22px; height: 22px; } .st-l .rq-f { max-width: 420px; margin-top: 8px; }
.st-i { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface-3); color: var(--ink-muted); } .st-i.tone-attention { background: var(--tone-tint); color: var(--tone-ink); } .st-i--ok { background: var(--ok); color: var(--surface); } .st-to { color: var(--ink-muted); } .st-to .st-i { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.st-2 { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 32px; align-items: start; margin-top: 18px; } .st-f { display: grid; gap: 2px; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); } .st-f h3 { margin: 0 0 6px; font-size: 14px; line-height: 20px; } .st-f h3:not(:first-child) { margin-top: 16px; } .st-f p { display: flex; justify-content: space-between; gap: 12px; margin: 0; padding: 4px 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .st-f p b { color: var(--ink); font-weight: 600; text-align: right; } .st-f code { font-family: var(--font-mono); font-size: 12.5px; overflow-wrap: anywhere; }
.ak-keep.ak-keep { display: flex; gap: 8px; align-items: center; margin: 12px 0 0; font-size: 14px; }
@media (max-width: 760px) { .st-2 { grid-template-columns: minmax(0, 1fr); gap: 14px; } .nq { grid-template-columns: minmax(0, 1fr); padding: 10px; border-radius: 26px; } .nq > .rq { padding: 18px 16px; } .rq-b, .rq-l, .rq-r { display: contents; } .rq-1 { order: 1; } .rq-2 { order: 2; } .rq-3 { order: 3; } .rq-4 { order: 4; } .rq-5 { order: 5; } .rq-6 { order: 6; } .rq { display: flex; flex-direction: column; gap: 18px; } .rq-h, .rq-q { order: 0; } .rq-q { font-size: 22px; line-height: 27px; } .rq-all { display: flex; align-items: center; justify-content: space-between; gap: 12px; order: 7; padding-top: 14px; border-top: 1px solid var(--line); color: var(--ink); font-size: 14.5px; line-height: 20px; font-weight: 600; text-decoration: none; } .nq .rq-3, .nq .rq-5, .nq .rq-6 { display: none; } .st-l li { grid-template-columns: 44px 22px minmax(0, 1fr); gap: 10px; } .st-l li:not(:last-child)::before { left: 64px; } }
"""
# only on the cards that draw a step (#1743), so that no other card changes
DO_CSS = """
.do.do { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; } .do-s { display: grid; gap: 8px; min-width: 0; padding: 14px 0 16px 32px; border-top: 1px solid var(--line); } .do-s:first-child { padding-top: 2px; border-top: 0; } .do-s--no { padding-left: 0; }
.do .do-t { display: flex; gap: 12px; align-items: flex-start; margin: 0 0 0 -32px; font-size: 15.5px; line-height: 22px; } .do .do-s--no .do-t { margin-left: 0; } .do-t input { flex: none; width: 20px; height: 20px; margin: 1px 0 0; accent-color: var(--ink); } .do-t b { font-weight: 700; }
.do .do-w { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: -4px 0 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .do .do-w .ic { flex: none; } .do-w span { margin-left: auto; }
.do-c { display: grid; gap: 4px; min-width: 0; padding: 14px 16px 12px; border-radius: 14px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line); } .do-c pre { min-width: 0; margin: 0; color: var(--ink); font: 13px/21px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; } .do-c pre span { display: block; padding-left: 4ch; text-indent: -4ch; } .do-c .btn { justify-self: end; background: var(--surface); box-shadow: inset 0 0 0 1px var(--line-strong); } .do-c--1 { grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; }
.do .do-f, .do .do-n { margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; } .do-n code { font: 12.5px/18px var(--font-mono); color: var(--ink); overflow-wrap: anywhere; } .do .tk__acts { margin: 2px 0 0; } .do .rq-ol { margin: 2px 0 0; }
.do-s--done .do-t b { color: var(--ink-muted); font-weight: 600; } .do-p { margin: 0; padding-top: 12px; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .rq h3.do-h { margin-top: 22px; }
.do-m { display: grid; gap: 10px; min-width: 0; padding: 14px 16px; border-radius: 14px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line); font-size: 14.5px; line-height: 21px; } .do-m dl { display: grid; gap: 2px; margin: 0; padding-bottom: 10px; border-bottom: 1px solid var(--line); } .do-m dl div { display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 10px; } .do-m dt { color: var(--ink-muted); } .do-m dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; } .do .do-m p { margin: 0; font-size: 14.5px; line-height: 21px; } .do-m .link { display: inline-flex; gap: 6px; align-items: center; font-size: 13.5px; } .do-m .btn { background: var(--surface); box-shadow: inset 0 0 0 1px var(--line-strong); }
.do-v { max-width: 340px; } .do-c mark { padding: 1px 4px; border-radius: 5px; background: var(--parked-tint); color: var(--parked-ink); font-weight: 700; } .do .do-f--warn { display: flex; gap: 8px; align-items: flex-start; color: var(--ink); font-weight: 600; } .do-f--warn .ic { flex: none; margin-top: 2px; color: var(--failed); }
.do-tr { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 20px; } .do-tr li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; } .do-tr .ic { margin-top: 2px; color: var(--ink-muted); } .do-tr b { font-weight: 600; } .do-tr small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .rq .rq-1 h3 { margin-top: 16px; }
@media (max-width: 760px) { .rq--do .rq-3.rq-3 { display: block; order: 2; } .rq--do .rq-2 { order: 3; } }   /* on a phone the steps come first, and then what you say about them */
"""
