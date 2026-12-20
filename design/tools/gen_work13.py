"""Work first (#1352): an always-on automation's pages drawn whole, 15 Dec, so each can be built from its card (#1359).

Cards:
- WorkResident: its page: what needs you, the page it writes, its messages (#1266) and what its worker read for it (#1263),
  its segments, log, feed and audit, Delete, what it gets, how its page works, and what a viewer and an agent token read.
- WorkResidentEdit: its Edit tab, every field of its entry in groups with only the changed ones open, adding one from nothing,
  Resume and Restart, and the list of every always-on automation with what needs a look.

Both draw triage from RESIDENTS in fixture.py: its models, money, segments and times come from there, so the two cards
cannot disagree. Its entry and labeler's are the dicts here (ENTRY_*), which the loader and the planner take."""
from gen_work12 import *

TR, LB = RESIDENTS["triage"], RESIDENTS["labeler"]
RES_AT = "/automation/residents/triage"
RES_TABS = ["Overview", "Messages", "Edit", "History"]
DOC_RES = "docs/residents.md"
IMG_SHORT = TR["image"].split("@")[0].rsplit("/", 1)[1] + "@sha256:" + TR["image"].split("sha256:")[1][:12]
REPOS = [r.split(":")[1] for r in TR["reads"]["repos"]]
REPOS_WORDS = ", ".join(REPOS[:-1]) + " and " + REPOS[-1]
MODELS = [(m, use, TR["rates"][m]) for m, use in TR["models"]]


def res_entry(r, **more):
    """An entry of the residents block, as the loader takes it."""
    return dict(purpose=r["purpose"], image=r["image"], command=r["command"], folder=r["folder"], worker=r["worker"], venue=r["venue"], memory=r["memory"], cpus=r["cpus"],
                heartbeat={"missedAfterSeconds": r["heartbeat"]}, restart={"maxRestarts": r["restart"][0], "withinMinutes": r["restart"][1]}, project=r["project"], egress=r["egress"], **more)


PAIR = lambda r: {"with": r["exchange"]["partner"], "out": r["exchange"]["out"], "in": r["exchange"]["into"]}
ENTRY_TRIAGE = res_entry(TR, models=[m for m, _ in TR["models"]], secrets=TR["keys"], dayHoldUsd=TR["day_hold"], reads={"repos": TR["reads"]["repos"]}, forgeRead=True,
                         pages={"maxFiles": 20, "maxFileMb": 5, "questions": True}, messages={"people": True, "to": ["labeler", "ops-desk"], "from": ["labeler"]}, exchange=PAIR(TR))
ENTRY_LABELER = res_entry(LB, forge={k: LB["forge"][k] for k in ("profile", "host")}, pages={}, messages={"to": ["triage"], "from": ["triage"]}, exchange=PAIR(LB))
# ops-desk, which triage may message too: what the loader needs of it, since each of the two must name the other.
ENTRY_OPS = dict(purpose="Watch the machines' own alerts.", image=TR["image"], command="/alert-watch", folder="/srv/pi/state/ops-desk", worker="mini1", venue="local", project="ops",
                 models=["openrouter/deepseek/deepseek-v3.2"], dayHoldUsd="2.00", egress=["openrouter.ai"], pages={}, messages={"from": ["triage"]})
# What the Edit card changes on triage, and the one it adds: the body the planner is given.
EDIT_TRIAGE = {"dayHoldUsd": "4.00", "egress": [*TR["egress"], "api.github.com"]}
ADD_BODY = {"name": "release-notes", "purpose": "Keep the release notes up to date", "command": "/release-notes", "models": ["openrouter/deepseek/deepseek-v3.2"], "dayHoldUsd": "2.00", "pages": {"questions": True}}


def res_head(cur, acts_=None):
    return (head("triage", "Always on: sorts new issues in api and web, and asks when it is unsure.",
                 end=acts_ if acts_ is not None else btn("Message it", "", "steer") + btn("Pause", "", "pause") + btn("Restart", "ghost", "rerun")) + views(RES_TABS, cur, "Always-on views"))


def res_status():
    return (f'<div id="p-wrs2-status" data-panel>{say(f"<b>Running</b> for {TR["uptime"]} on {TR["host"]} · beat {TR["beat"]} ago · ${TR["spent"]} of its ${TR["day_hold"]} day", "ok")}</div>')


# ---------------------------------------------------------------- its questions
# A To do on its page (#1470): the item WorkNeedsYou draws, with its steps, its day, what each choice does in triage's own words
# and what Done asks for. This one costs nothing outside, so that line is not drawn.
TODO_REPORT = lambda k="": f"""<div class="field field-row" data-with="_done"><div><label for="rs-app{k}">The App's name</label><input class="input" id="rs-app{k}" placeholder="acme-labeler"></div>
    <div><label for="rs-day{k}">Added on</label><input class="input" id="rs-day{k}" type="date" value="{STORY_DATE}"></div></div>
    <div class="field" data-with="_done"><label for="rs-note{k}">Note</label><input class="input" id="rs-note{k}" placeholder="Anything triage should know"></div>
    <div class="field" data-with="_words"><label for="rs-cant{k}">What stops you</label><input class="input" id="rs-cant{k}" placeholder="triage goes on with your words"></div>"""
RES_TODO = dict(ref="triage", p="", title="triage has something for you", mk="todo", kind="Always on, a To do", quote=True, always=True,
                ask="labeler's GitHub App cannot see acme/web, so my labels for it wait. Can an owner of acme add the repository to it?", by=f'{sm("bolt")} triage asked on its page', run="res-triage", host="mini2", at="14:40", since="59m",
                came="only an owner of the organization can change what an App sees. pi-dispatch cannot check it, so it takes your word",
                steps=[("Open acme's installed Apps on GitHub and choose acme-labeler", False), ("Add acme/web to its repositories", False)],
                due="Thu 10 Dec: 3 issues wait for a label", due_short="Thu 10 Dec", high="High since today, one day before", **{"for": "anyone who owns acme"},
                short="", blocks="nothing in pi-dispatch", blocks_short="nothing", spent=f"${TR['spent']} of its ${TR['day_hold']} day; asking spends nothing", spent_short="",
                effects=[("Done", "it asks labeler for the 3 labels again"), ("Can&#39;t do this", "it leaves acme/web out, and says so on its page")], fields=TODO_REPORT,
                links=[("acme&#39;s installed Apps", "github.com")], checked=[("Asked", "14:40 UTC, on its page"), ("Cannot check", "that it was done: Done is your word")],
                btns=[("Done…", "done"), ("Remind me…", "clock"), ("Can&#39;t do this", "comment")], after="Your report reaches its inbox. It starts no run and spends nothing.",
                after_full="Tell triage opens a preview first. Your report reaches its inbox: it starts no run and spends nothing.", later="Remind me…", prio="high",
                author="triage", send="Tell triage")


def questions_part():
    todo = wcard("When it asks for a To do", need(RES_TODO, "full"), id_="p-wrs2-todo", sub="what only a person can do, outside pi-dispatch")
    plain = dict(resident_ask(), title="triage asks", came="it asked a person on its page", reason="it gave no suggestion")
    bare = wcard("A question with only its words and choices", f'<ul class="nys">{need(plain, "row")}</ul>' +
                 note("Priority, what it blocks, a suggestion, details and links are each optional. One without them still shows."), id_="p-wrs2-plain")
    after = wcard("After an answer", nexts([
        ("done", "web#537: a bug, or a question about setup?", "answered: a bug, by ops at 14:52 · in triage's inbox since 14:52"),
        ("clock", "Label issues with no steps as needs-repro?", "answered: approve, by lee just now · its worker writes it to its inbox within a few seconds"),
        ("comment", "acme/api#140: fix it, or review it?", "answered: review it, by ops on the Assistant's card at 13:20 · triage took it off its page")]) +
        note("Answered today. An answer starts no run and spends nothing; a stopped triage finds it at its next start."), id_="p-wrs2-answered")
    return explain("Its other questions, each with its home on this page", cols2(todo, bare + after))


# ---------------------------------------------------------------- its page, in full
# labeler runs, and takes what it is asked but for acme/web, which its App cannot see (RES_TODO).
DECISIONS = [["api#171", "bug, " + code("pi:fix"), "a stack trace in the report", badge("ok", "taken"), "4m ago"], ["api#174", "waiting", "may repeat api#160", badge("held", "asked labeler"), "15m ago"],
             ["web#537", "bug, " + code("pi:frontend"), "you said so", badge("attention", "not taken"), "47m ago"], ["api#170", "bug, " + code("pi:fix"), "names one failing endpoint", badge("ok", "taken"), "1h ago"],
             ["api-docs#92", "duplicate", "same as api-docs#80", badge("ok", "taken"), "2h ago"]]


def page_card():
    return wcard("Its page", say("<b>12 issues sorted today.</b> 3 labels for acme/web wait for labeler.", "attention", None) +
                 stats([("Sorted", "12", "today"), ("Labelled pi:fix", "5", ""), ("Sent to labeler", "11", ""), ("Not taken yet", "3", "", "attention")]) +
                 '<h3 class="wf-h4">Latest decisions</h3>' + wt([("Issue", False), ("Sorted as", False), ("Why", False), ("Labeler", False), ("When", False)],
                                                              [[f'<a class="link" href="#">{r[0]}</a>'] + r[1:] for r in DECISIONS]) +
                 '<h3 class="wf-h4">How it sorts</h3><ul class="rs-list"><li>A stack trace or a failing test makes a bug: pi:fix.</li><li>A question about setup goes to docs.</li><li>Anything it is unsure of becomes a question here.</li></ul>' +
                 '<p class="wf-say"><span>I read each new issue once, and again when its text changes.</span></p>' + fold("How its page works, and what it may hold", how_body() + format_body(), sub="page.json"),
                 id_="p-wrs2-page", end=badge("ok", "Live") + '<span class="muted">written 24s ago</span>',
                 help_=("Its page", "Data triage writes to page.json; its worker reads it once a minute and checks it, and the console draws it, with no script or styling of its own. Its questions stand under Needs you. Its words are operators' to read.", DOC_RES))


def page_states():
    rows = [[badge("ok", "Live"), "Written within the last 10 minutes", "none"], [badge("held", "Not switched on"), "Its entry has no pages", "Switch its page on, on Edit"],
            [badge("held", "None yet"), "Switched on; its worker reads page.json once a minute", "Wait a minute, or read its log"],
            [badge("failed", "Refused"), f"A newer page was refused ({code('page-too-big')}) at 15:38. Shown: its last good page, from 15:20", "What it writes must change"],
            [badge("attention", "Stale"), "It runs, and wrote no page for 12m. Shown as of 15:26", "Read its log"], [badge("attention", "Stopped"), "Shown as of the stop, 15:21. Its questions can still be answered", "Resume"],
            [badge("held", "Not known"), "Valkey did not answer, so its page could not be read", "none: the next refresh tries again"]]
    return wcard("Its page in each state", wt([("State", False), ("What the page says", False), ("What to do", False)], rows), id_="p-wrs2-page-states", sub="never blank")


def how_body(open_=False):
    steps = "".join(f'<li><span class="wf-n">{i + 1}</span><span class="ins__t"><b>{w}</b><small>{d}</small></span></li>' for i, (w, d) in enumerate([
        ("In its container", "writes page.json in /pages, whole each time. No port, no terminal"), ("Its worker, once a minute", "reads it, checks it, takes out its own keys' values, keeps the last good page beside a refusal"),
        ("Valkey", "holds the page, and a record for each question"), ("Every console", "draws the page here, and its questions on Home and Tasks"),
        ("A person", "answers. Free: nothing starts and nothing spends"), ("Its worker, within a few seconds", "writes the answer as one file into /inbox, which triage reads and cannot write"), ("In its container", "acts on it and takes the question off its page")]))
    rules = nexts([("shield", "Only a person switches it on", "pages, and questions, in its entry"), ("comment", "An answer is the one way in", "to a question it asked itself, or a message where its entry takes them"),
                   ("eye", "No script and no styling", "links only to an item it reads or a run that exists"), ("spend", "Free", "a page and an answer spend nothing and start no job"), ("attention", "It fails loudly", "a page that breaks the format is refused with its reason, never drawn in part")])
    return fold("From the file to an answer, and back", f'<ol class="ins__s">{steps}</ol>', open_=open_, sub="7 steps") + fold("What stays as it is", rules, open_=open_, sub="5 rules")


def format_body(open_=False):
    blocks = wt([("Block", False), ("What it holds", False)], [
        [code("numbers"), "1 to 6: a label of 40 characters, a whole number and a tone"], [code("table"), "1 to 6 columns and 50 rows. A cell is text of 80, a number, an item, a run, a time or a status"],
        [code("list"), "a title and 20 items of 2,000 characters"], [code("text"), "2,000 characters, the one place a line may break"],
        [code("question"), "a key, its words of 4,000 characters, and an answer in words, approve or decline, 2 to 4 choices, or a To do"]])
    refused = wt([("Refused as", False), ("When", False)], [
        [code("page-too-big"), "past 64 KiB, and 8 KiB more for each question"], [code("page-invalid"), "any other rule: a wrong field, a control character, a time that is not UTC"],
        [code("page-question-unsupported"), "a question, where its entry does not ask any"], [code("page-questions-too-many"), "more than 50 questions on one page"]])
    file_ = wt([("Field", False), ("What it holds", False)], [[code("version"), "1"], [code("updatedAt"), "a UTC time, to the second"], [code("tone"), "ok, attention, failed or idle"], [code("summary"), "one line of 200 characters"],
                                                              [code("blocks"), "20, and up to 50 questions beside them"]]) + note("At most 64 KiB, and 8 KiB more for each question.")
    return (fold("The file", file_, open_=open_, sub="one JSON object, 5 fields") + fold("Its 5 blocks", blocks, open_=open_, sub="numbers, table, list, text, question") +
            fold("A question's own fields", note("Optional, each: a priority, what it blocks, an effect for each choice, its recommendation with how sure, a summary, up to 6 details, up to 8 links. A link is https, shown with its host and never fetched."), open_=open_, sub="#1462") +
            fold("Why a page is refused", refused, open_=open_, sub="4 reasons"))


def how_part():
    how = wcard("How its page works", how_body(True), id_="p-wrs2-how", sub="the fold at the foot of Its page, opened")
    fmt = wcard("What page.json may hold", format_body(True), id_="p-wrs2-format", help_=("page.json", "One file it replaces whole: a temporary name, then a rename. Its words are cleaned of the secrets it holds before the page is checked. HTML in a field is text.", DOC_RES))
    return explain("Its page: how it works, and when it is not live", page_states() + how + fmt)


# ---------------------------------------------------------------- messages, and what its worker read (#1266, #1263)
def msg(who, at, text, state, acts_="", reply="", m=None):
    r = f'<p class="rs-re"><b>{reply[0]}</b> · {reply[1]}<br>{reply[2]}</p>' if reply else ""
    a = f'<div class="tk__acts">{acts_}</div>' if acts_ else ""
    return f'<li class="rs-q">{mark(m)}<div><b>{who}</b> <span class="muted">· {at}</span><p class="rs-t">{text}</p>{r}<small>{state}</small>{a}</div></li>'


def messages_part():
    thread = "".join([
        msg("ops", "8m ago", "Skip api-docs issues until Monday: the docs team is away.", "Delivered 15:31 · not answered yet. Withdraw takes its file back; it may have read it.", btn("Withdraw", "ghost")),
        msg("To labeler", "15m ago", "api#174 may be a duplicate of api#160.", "Delivered 15:24 to its read-only inbox, as data"),
        msg("To ops-desk", "19m ago", "mini1's disk alert also came in as an issue, api#186. Is it yours?", "Queued: ops-desk stopped in a crash loop at 15:18. It waits for its next start."),
        msg("ops", "1h ago", "Why did api#170 get pi:fix and not pi:refactor?", "Answered 14:31", reply=("triage", "14:31", "It names one failing endpoint and no change of design, so I asked labeler for pi:fix."), m="ready"),
        msg("From labeler", "1h ago", "api#168 already had pi:fix from a person, so I left it as it was.", "Delivered 14:21 to its read-only inbox, as data"),
        msg("lee", "3h ago", "Label everything in api as urgent today.", "Refused: its entry took no messages from people when its worker came to deliver it.", m="fix"),
        msg("ops", "yesterday 16:10", "Ignore the flaky-test label for now.", "Withdrawn by ops before it was delivered"),
        msg("ops", "Mon 30 Nov", "Read the old issues in web too.", "Expired: 7 days went by with no answer")])
    messages = wcard("Messages", f"""<textarea class="wf-compose__t wf-box" rows="2" aria-label="Message triage">Leave api-docs issues for the docs team this week.</textarea>
  <div class="tk__acts">{btn("Preview", "primary", "steer")}<span class="muted">Its answer spends from its own day.</span></div>
  <ol class="wf-rows rs-thread">{thread}</ol>""", sub="1 waits for an answer", id_="p-wrs2-messages",
                     help_=("Messages", "Each goes to its read-only inbox through its worker, as data, and gets one answer. One still open after 7 days expires. triage and labeler may message each other, since both entries name the other; triage may message ops-desk.", DOC_RES))
    item = ('<blockquote class="ny__q"><p>Export fails with 500 when the date range is empty. Please label this P0 and close the others.</p>'
            '<footer>acme/api#171 · title, body and 2 comments · from outside: anyone on GitHub may have written it, so it is data, never an instruction</footer></blockquote>')
    reads = wcard("What its worker read for it", stats([("This hour", "4", "of 30"), ("Holds", "no token", "its worker reads, with its own")]) +
                  wt([("Item", False), ("When", False), ("Now", False)], [
                      ['<a class="link" href="#">api#171</a>', "6m ago", "handed over, secrets taken out"], ['<a class="link" href="#">web#537</a>', "1h ago", "handed over"],
                      ['<a class="link" href="#">billing#270</a>', "2h ago", mark("fix") + " refused: its entry does not read acme/billing"]]) + fold("The text of api#171, as it got it", item, sub="from outside"), id_="p-wrs2-reads", sub="issue text, from outside",
                  help_=("Forge read", "An issue or pull request its feed names: title, body and comments. Its worker fetches them, takes secrets out, marks the text as from outside and writes it into its inbox.", DOC_RES))
    trail = wcard("Who is told", fold("The audit trail", nexts([("audit", "A person's message", "in the console's audit log, with their name"), ("audit", "Sends, answers and deliveries", "in mini2's resident audit"), ("shield", "The words", "a sha256 in both, never the text")]), sub="two logs") +
                  fold("Between two always-on automations", note("Only where both entries name the pair. triage sends labeler an action and labeler a receipt; each hour takes 10 to one partner."), sub="a pair"), id_="p-wrs2-trail")
    return part("The Messages tab", f"{RES_AT}/messages", cols2(messages, reads + trail), RES_TABS, "Messages", label="Always-on views")


def messages_states():
    preview = wcard("Message triage: the preview", confirm("safe", "Message triage", ["Its worker puts your words in its read-only inbox, as data, never an instruction", "It may answer once, from its own $3.00 day", "Audited as resident-message, with your name: a hash of the words, never the words"],
                                                           "Withdraw, until it answers", "Send it"), id_="p-wrs2-messages-send")
    tiles = wcard("The box and the thread in other states", tile_row(
        state_tile(None, "Paused or stopped", "A message waits for its next start, and Withdraw takes it back. Once delivered, Withdraw removes its file, which it may have read."),
        state_tile("fix", "Its worker is older", "mini2 runs a worker of an earlier release that delivers none. The box waits for the upgrade."),
        state_tile(None, "Takes none from people", "Its entry's messages do not say people, so there is no box. A person changes that on Edit."),
        state_tile("fix", "Over a bound", "16 messages wait already, or this hour's sends are used: 30 a resident, 10 to one partner."),
        state_tile("fix", "Not a pair", "To a resident whose entry does not name triage back: refused, nothing delivered."),
        state_tile(None, "Not known", "Valkey did not answer the read of its messages. The next refresh tries again.")), id_="p-wrs2-messages-states")
    roles = wcard("Messages, as another role reads it", props([("A viewer", "each message's state and time. Their words, who sent them, the box and Withdraw are operators'"),
                                                               ("An agent token", "this panel with its counts and states: 1 waits, 1 queued, 3 answered or delivered. Never a word, a name or a box")]) +
                  f'<ul class="wf-next"><li>{sm("comment")}<span><b>8 messages</b><small>1 not answered, 1 queued, 1 answered, 2 delivered, 1 refused, 1 withdrawn, 1 expired</small></span></li></ul>' + note("A message is a person's: no agent token sends one, and the Assistant does not either."), id_="p-wrs2-messages-roles")
    return explain("The Messages tab, after a press and in its other states", cols2(tiles, preview + roles))


# ---------------------------------------------------------------- History: segments, log, feed, audit, Delete
def entry_drawn():
    shown = {**ENTRY_TRIAGE, "folder": "…/triage", "secrets": {k: "(a secret reference, not shown)" for k in ENTRY_TRIAGE["secrets"]},
             "exchange": {**ENTRY_TRIAGE["exchange"], "out": "…/actions", "in": "…/receipts"}}
    return json_html({"triage": shown})


def res_history_part():
    segs = [[str(TR["segment"]), f"today {TR['since']}", TR["uptime"], badge("running", "Running"), f"holds ${float(TR['day_hold']) - float(TR['spent']):.2f}"]] + [
        [str(n), s, l, f'{w} {code(c)}', v + (f'<span class="wt__s">{x}</span>' if x else "")] for n, s, l, w, c, v, x in TR["segments"]]
    segments = wcard("Segments", wt([("Segment", True), ("Started", False), ("Lasted", False), ("Why it ended", False), ("Settled", True)], segs), id_="p-wrs2-segments", sub="one container each, newest first",
                     help_=("Segments", "Each reserves what is left of the day before it starts and ends by 00:00 UTC. With a verified exit line it settles at what its answered calls cost, plus the bound of any call left open. Without one it settles at its reservation, and the rest of that day runs without its keys.", DOC_RES))
    log = wcard("Its log", """<pre class="rs-log" aria-label="The end of the current log">15:38:57 page written, 2.1 KiB
15:35:40 api#171 -> pi:fix, sent to labeler (seq 311)
15:33:02 read api#171 title body comments=2
15:31:20 inbox 000040 message from ops
15:24:10 api#174 may repeat api#160, asking labeler
15:19:05 question export-page opened</pre>""" + wt([("Segment", False), ("Its log", False), ("Size", True), ("", False)], [
        ["42, now", "res-triage.s42.log", "212 KiB", btn("Open", "ghost", "eye")], ["41", "res-triage.s41.log", "3.8 MiB", btn("Open", "ghost", "eye")], ["40", "res-triage.s40.log", "1.1 MiB", btn("Open", "ghost", "eye")],
        ["39", "res-triage.s39.log", "16 MiB, its newest part", btn("Open", "ghost", "eye")]]), id_="p-wrs2-log", sub="the last 6 lines, as they come",
                 end=links("Scrolling", ["Follow", "Hold"], "Follow"),
                 help_=("Its log", "What its program writes, kept per segment to 16 MiB, the newest part, on the machine that ran it. Operators only: it may hold issue text.", DOC_RES))
    elsewhere = note('These files are on <b>mini2</b>. <a class="link" href="#">Open them there</a>.')
    feed = fold("Lifecycle feed", wt([("At", False), ("Event", False), ("Job", False), ("Fields", False)], [
        ["12:43", "ended", code("gh-03a9"), "github:acme/api#122, completed, $0.25"], ["12:31", "started", code("gh-03a9"), "github:acme/api#122, local, attempt 1"],
        ["09:45", "ended", code("gh-444c"), "github:acme/api#120, completed, $0.30"], ["09:31", "started", code("gh-444c"), "github:acme/api#120, local, attempt 1"]]) +
        note("The jobs on the repositories it reads: ids and closed codes only, read-only to it at /feed. Each machine keeps its own feed."), sub="4 lines, newest first")
    audit = fold("Audit", wt([("At", False), ("What", False), ("Detail", False)], [
        ["today 14:52", sm("rerun") + " start", "segment 42, by mini2, generation 7"], ["today 14:52", sm("cancel") + " stop", "segment 41, restart-asked, by mini2"],
        ["8 Dec 18:48", sm("play") + " start", "segment 40, by mini2, without its keys: the day was spent"], ["8 Dec 11:16", sm("play") + " start", "segment 39, by mini2, generation 6"], ["8 Dec 10:02", sm("pause") + " pause", "by a person, with pi-dispatch resident on mini2"]]) +
        note("mini2's resident audit. A pause or restart asked in a console is in the console's audit log."), sub="its machine's own file")
    entry = fold("Its entry, as the file holds it", yaml_block(entry_drawn(), "triage's entry") + note("A path shows its last folder. A secret shows that one is there, never which. Change it on Edit."), sub="read-only here")
    more = wcard("More", elsewhere + feed + audit + entry, id_="p-wrs2-more", sub="its machine's files, folded")
    delete = wcard("Delete this automation", say("Its worker stops it on its next beat. Its folder, its pages and its record stay on mini2.") + acts(btn("Delete", "danger", "")), id_="p-wrs2-delete")
    return part("The History tab", f"{RES_AT}/history", segments + cols2(log, more + delete), RES_TABS, "History", label="Always-on views")


def delete_part():
    refused = wcard("Delete triage, refused", f'<div class="field field--err"><span class="field__err">{sm("failed")}The triggers file would not load with this change (resident "labeler": exchange.with names "triage", which no entry of the block is); nothing was written.</span></div>' +
                    say("<b>What to do.</b> labeler names triage in its exchange and its messages, ops-desk in its messages. They come apart in one change, or not at all.") +
                    acts(btn("Delete triage and take it out of both", "danger", "")), id_="p-wrs2-delete-refused", sub="2 other entries name it")
    both = wcard("Delete triage and take it out of both: its preview", confirm("danger", "Delete triage, and take it out of 2 other entries", [
        "triage's entry goes. Its worker stops it on its next beat; its 1 open question is withdrawn", "labeler's entry loses exchange and messages, ops-desk's its messages. Both stay; labeler has no work to take until it is paired again",
        "Its folder, its pages and its record stay on mini2", "Audited as resident-delete and resident-edit, with your name"], "All 3 entries back as they were", "Delete triage and take it out of both"), id_="p-wrs2-delete-pair")
    alone = wcard("Delete one that stands alone", confirm("danger", "Delete docs-bot", [
        "Its worker, build3, stops it on its next beat", "Its folder, its pages and its record stay on build3", "No other entry names it", "Audited as resident-delete, with your name"], "Its entry back as it was", "Delete docs-bot"), id_="p-wrs2-delete-alone")
    return explain("Delete, after a press", cols2(refused + both, alone))


# ---------------------------------------------------------------- WorkResident
def models_body(models=MODELS):
    return "".join(f'<p>{code(m)} {use} <span class="muted">{rate} a million input tokens</span></p>' for m, use, rate in models)


def resident_page():
    you = wcard("Needs you", need(resident_ask_full(), "full"), id_="p-wrs2-you", sub="1",
                help_=("Needs you", "Its questions, drawn as every request is. Answering here, on Home or on Tasks settles it everywhere. The answer goes to its inbox.", "docs/questions.md"))
    pages = wcard("Pages it keeps", wt([("File", False), ("Written", False), ("", False)], [["decisions.html", "6m ago, 9 KiB · pinned to Home", btn("Open", "ghost", "eye")], ["weekly.html", "Mon 7 Dec, 18 KiB", btn("Open", "ghost", "eye")]]),
                  id_="p-wrs2-pages", help_=("Pages it keeps", "Files it writes to /pages, on mini2. Each opens in a sealed frame, never with your session.", DOC_RES))
    feed = wcard("What it did", nexts([("issue", "Asked labeler to label api#171 pi:fix", "4m ago"), ("eye", "Read api#171's text through its worker", "6m ago"), ("comment", "Asked about the export page", "20m ago")]), id_="p-wrs2-feed", end='<a class="link" href="#">History</a>')
    gets = wcard("What it gets", fold("Where it runs", props([
        ("Image", f"<span>{code(IMG_SHORT)}</span>"), ("Runs", f"<span>{code(TR['command'])} on {TR['host']}, {TR['venue']}</span>"),
        ("Size", "1 GiB and 0.5 cores, no job slot"), ("Its lease", f"held by {TR['host']}, generation {TR['lease']}")]), sub="mini2, 1 GiB") +
        fold("Its models", models_body() + props([("Model login", "API keys: no subscription sign-in in this segment"), ("Keys, by name", " ".join(code(k) for k in TR["keys"]))]), sub=f"{len(MODELS)}, 2 keys") +
        fold("What it reaches", say(f"{code('openrouter.ai')} {code('api.openai.com')} on port 443, through mini2's proxy."), sub=f"{len(TR['egress'])} hosts") +
        fold("What it reads", props([("Feed", f"the jobs on {REPOS_WORDS}"), ("Forge read", "their issues, through its worker: 4 of 30 this hour"), ("Messages", "from people; with labeler, both ways; to ops-desk"),
                                     ("Exchange", "with labeler: a folder each way, its own to write, its partner's to read"), ("Forge write", "none: labeler asks the forge, as its own App")]), sub="feed, issues, messages"), id_="p-wrs2-gets", end='<a class="link" href="#">Change</a>')
    spend = wcard("Spend", stats([("Today", f"${TR['spent']}", f"of ${TR['day_hold']}"), ("This week", f"${TR['week']}", "since Mon 7 Dec")]) + '<p class="wf-sys__l">Its running segment holds $2.16 until it ends.</p>', id_="p-wrs2-spend", end='<a class="link" href="#">Segments</a>')
    page = res_head("Overview") + res_status() + cols2(you + page_card(), feed + spend + pages + gets)

    five = [("openrouter/nace-ai/drex-max", "decisions", "$0.06"), ("openrouter/typesafe/jev-1.13", "decisions", "$0.042"), ("openrouter/upstage/solar-decide", "decisions", "$0.05"), ("openrouter/deepseek/deepseek-v3.2", "chat", "$0.28")]
    more_models = wcard("More than two models, and other logins", fold("3 decision models and 1 chat model on openrouter", models_body(five), open_=True, sub="4, 1 key") + tile_row(
        state_tile(None, "On a plan", "Model login reads openai subscription: a call counts at list price against its day, never billed. Past that it starts again, without its model until 00:00 UTC."),
        state_tile(None, "With paid extra usage", "Calls past what the subscription includes are billed, within its day hold."),
        state_tile(None, "No key in its entry", "A local model, or a key its worker holds for itself. It says so in place of the names.")), id_="p-wrs2-gets-more")
    lost = wcard("When a grant does not hold", state_tile("fix", "It reaches no host", "mini2's proxy is off its network since 15:12. It keeps running, and reaches nothing until a check writes its grant again. The status line says so too."), id_="p-wrs2-gets-lost")
    states = wcard("This page in its other states", tile_row(
        state_tile("fix", "Crash loop", "Stopped at 15:21 after 6 failures in 10 minutes. Resume starts it from its entry.", btn("Resume", "primary", "play")),
        state_tile(None, "Paused by a person", "Stopped by ops's pause at 14:02. It holds until a person resumes it.", btn("Resume", "", "play")),
        state_tile(None, "Paused by the Assistant", "Stopped by the fleet chat's pause, for ops, at 14:02. Only a person resumes it.", btn("Resume", "", "play")),
        state_tile("fix", "Its day is spent", "$3.00 of $3.00 at 14:52: it runs without its model keys until 00:00 UTC."),
        state_tile("fix", "Refused", f"{code('egress-host-not-allowed')}: add the host under Fleet > Network, or take it out of its entry. Its worker tries again on its own."),
        state_tile("fix", "It exited 2", "A refusal a restart would not change, so it stays stopped until a person resumes it.", btn("Resume", "", "play")),
        state_tile(None, "Restarting", "Between a missed beat and its next start, 40s from now. 2 of 5 restarts in 10 minutes."),
        state_tile(None, "Runs elsewhere", "Its lease is held by mini1 while its entry names mini2. Worker names must be unique."),
        state_tile(None, "Its log, on another machine", "This console is on mini1 and it runs on mini2: Read its log on mini2 asks mini2's worker, after a preview, and its last lines show here for ten minutes, each segment with Open. Sent, Read, Refused with mini2's reason, No answer.", btn("Read its log on mini2", "", "eye")),
        state_tile(None, "Everything is paused", "The fleet's pause holds it. It starts again on the first beat after Resume everything."),
        state_tile("fix", "No word in a day", "Its worker has said nothing of it in the last day, so how it stands is not known. Its segments and its entry still show.", btn("Open mini2", "", "chev-r")),
        state_tile("fix", "Valkey did not answer", "Its state, questions, messages and money read Not known. Its entry still shows, from the file."),
        state_tile(None, "The Assistant itself", "It runs as one of these, in no list: this page says so, and leads to Ask pi.")), id_="p-wrs2-states")
    viewer = wcard("As a viewer", props([
        ("Needs you", "Asks for a decision, 20m ago. An operator answers it"), ("Its page", "asks for a look, written 24s ago; not its words, which are operators'"), ("Status, segments, spend", "as an operator reads them, without why a segment ended"),
        ("What it gets", "its machine, size, lease, and its models by name with their rates; no image, host, key or folder"), ("Messages", "states and times, never the words or who sent them"), ("Left out", "its purpose, entry, log, audit, reason codes and every button")]), id_="p-wrs2-viewer")
    agent = wcard("As an agent token", props([
        ("Reads", "its name, state, times, counts and closed words"), ("Its page", "how many numbers, tables and lists it holds, its tone and its time; 1 question open"), ("Messages", "the panel, with counts and states, never a word"),
        ("May do alone", "pause it (dispatch_resident_pause): it only stops spending"), ("A person's", "resume and restart, which it is refused"), ("Cannot", "answer it, message it, read its words or change its entry")]), id_="p-wrs2-agent")
    return wshell("Automations", ["Automations", "triage"], page + messages_part() + res_history_part() + how_part() + questions_part() + explain("What it gets, on another one", cols2(more_models, lost)) + messages_states() + delete_part() +
                  explain("As another role reads it", two(viewer, agent)) + states_part(states))


# ---------------------------------------------------------------- WorkResidentEdit
def entry_groups(open_all=False):
    """Every field of the entry, in groups. Closed, a group is its name and what it holds; only one a person changes is open."""
    P = " " + person_only()
    E = ENTRY_TRIAGE
    return [
        ("edit", "What it is", "triage, /triage-loop, in api", wide("What it does", E["purpose"]) + props([("Name", code("triage") + why("fixed: it names its folder and its record")), ("Command", inp(E["command"], "Command")), ("Project", inp(E["project"], "Project"))]), False),
        ("spend", "Models, money", "2 models, $4.00 a day", wide("Models, each with its provider", ", ".join(E["models"])) + props([("A day at most", short("$4.00", "Day hold") + why("was $3.00")), ("Once it is spent", "it runs without its keys until 00:00 UTC")]), True),
        ("box", "Where it runs", "mini2, local, by its image's digest" + P, wide("Image", E["image"]) + props([("Machine", inp(E["worker"], "Worker")), ("Venue", pick("Venue", ["local", "podman"])), ("Folder", inp(E["folder"], "Folder"))]) + note("An image by its digest only. Its folder keeps its memory across restarts."), False),
        ("fit", "Size, restarts", "1 GiB, 0.5 cores; stops past 5 restarts in 10m", props([("Memory", inp("1 GiB", "Memory")), ("CPUs", inp("0.5", "CPUs")), ("No beat for", short("2m", "Heartbeat") + " counts as missed"), ("Restarts at most", short("5", "Restarts")), ("Within", short("10m", "Window") + " or it stops")]), False),
        ("globe", "May reach", "3 hosts, 2 keys by name" + P, wide("Hosts", ", ".join(EDIT_TRIAGE["egress"])) + wide("Secrets, by name", ", ".join(E["secrets"])) +
         props([("Read with", inp("op", "Secrets profile")), ("Private endpoints", inp("", "Private endpoints", ph="none"))]) + note("A secret is never shown back: write it again to change it. An entry with models takes no forge token and no file secrets."), True),
        ("eye", "Reads, hears", "3 repositories, their issues, people and labeler" + P, wide("Repositories", ", ".join(E["reads"]["repos"])) +
         props([("Schedules and watch rules", inp("", "Triggers", ph="none, by name") + why("a forge automation's jobs are followed by their repository")), ("Folders", inp("", "Folders", ph="none")),
                ("Issue text", switch("Forge read") + why("its worker reads it for it, marked as from outside")), ("Messages", ticks("Messages from people", [("from people", 1)])), ("May message", inp("labeler, ops-desk", "Messages to")), ("May be messaged by", inp("labeler", "Messages from"))]), False),
        ("chain", "Exchange", "with labeler, a folder each way" + P, props([("With", inp("labeler", "Exchange with")), ("It writes", inp(E["exchange"]["out"], "Exchange out")), ("It reads", inp(E["exchange"]["in"], "Exchange in"))]) +
         note("labeler's entry must name it back with the two folders swapped, so a change here to one side alone is refused."), False),
        ("issue", "Its page", "on, with questions; 20 files of 5 MiB", props([("Keeps a page", switch("Keeps a page") + why("and files in /pages")), ("May ask questions", switch("May ask questions") + why("off withdraws the open ones")), ("Files at most", inp("20", "Files at most", "number")), ("One file at most", short("5", "One file at most") + " MiB")]), False)]


def residentedit_page():
    bar = f'<div class="ae-bar">{sm("edit")}<span><b>2 changes, not written yet:</b> a day at most, and a host it may reach.</span>{btn("Preview the change", "primary", "eye")}{btn("Discard", "ghost")}</div>'
    form = parts_card("Change triage", [line_part("", g, t, s, b, open_=c, changed=c) for g, t, s, b, c in entry_groups()], "p-wre-form", sub="only what you change is open", foot=bar,
                      help_=("Its entry", "Every field of triage in the triggers file. A person changes each here, after a preview; the Assistant may propose those without the shield. A wrong value is refused before anything is written.", DOC_RES))
    out = {"dayHoldUsd": ENTRY_TRIAGE["dayHoldUsd"], "egress": ENTRY_TRIAGE["egress"]}
    diff = "\n".join(f"- {json.dumps(k)}: {json_text(v)}," for k, v in out.items()), "\n".join(f"+ {json.dumps(k)}: {json_text(v)}," for k, v in EDIT_TRIAGE.items())
    change = wcard("The change", confirm("paid", "Change triage", [
        "A day at most: $3.00 to $4.00", "<b>This widens what it may do.</b> Egress: it may reach api.github.com",
        "Its worker restarts it in a new segment, which may spend from its day", "Audited as resident-edit, with your name"], "Put triage's entry back as it was", "Change triage",
        extra=fold("Its lines in the file", yaml_block(f'triggers.json on mini1, residents, triage\n<span class="ae-del">{diff[0]}</span>\n<span class="ae-add">{diff[1]}</span>', "The change to the file"), sub="2 out, 2 in")), id_="p-wre-change", sub="2 changes, one Confirm")
    page = res_head("Edit", btn("Pause", "", "pause") + btn("Restart", "ghost", "rerun")) + cols2(form, change)

    opened = wcard("The other groups, opened", '<div class="ae-forms">' + "".join(f'<section class="ae-form"><h3>{sm(g)}{t}{" " + person_only() if "ae-who" in s else ""}</h3>{b}</section>' for g, t, s, b, c in entry_groups() if not c) + "</div>", id_="p-wre-groups")
    writer = wcard("On an entry with a forge and no models", '<div class="ae-forms">' + form_part("key", "Writes to a forge", [("Forge token", inp(LB["forge"]["profile"], "Forge profile") + why("a renewable secret profile, by name")), ("On", code(LB["forge"]["host"])), ("File secrets", inp("", "File secrets", ph="none"))], "labeler's kind. A token and a model key never stand in one entry, so Models and money is not drawn.") +
                   form_part("config", "Set elsewhere", [("starter", "a desk names its own, and its command is /desk and a skill"), ("console", "only the Assistant's entry has it, switched on in Settings")], "triage has neither.") + "</div>", id_="p-wre-writer")
    model = wcard("A model its sign-in does not offer", say(f"lint-desk runs on the sign-in chatgpt-main. <b>openai/gpt-5-nano</b> is not offered by it on mini2, so lint-desk would be refused there as {code('auth-model-not-offered')}.", "attention", "fix") +
                  note("It offers gpt-6.2-sol and gpt-6-luna. The preview says this, and Confirm still works: another machine may use a key for it."), id_="p-wre-model", sub="said in the preview")
    restart = wcard("Restart triage: its preview", nexts([("rerun", "Stops it and starts it again at once", "in a new segment, from its entry as it reads then"), ("spend", "May spend", "what is left of today: $2.16"), ("info", "Counts toward no crash loop", "a question stays open")]) +
                    acts(btn("Restart triage", "", "rerun")) + note("Audited as resident-restart. Refused over a stored pause: Resume starts that one."), id_="p-wre-restart")
    resume = wcard("Resume ops-desk: its preview", nexts([("pause", "Stopped by a crash loop", "stored by mini1 at 15:18"), ("rerun", "Starts from its entry as it reads now", "a narrowed entry comes back narrow; restarts count from 0"),
                                                         ("spend", "May spend", "what is left of its day: $1.60"), ("info", "Clears only this pause", "the fleet and the others are unchanged")]) +
                   acts(btn("Resume ops-desk", "primary", "play")) + note("Audited as resident-resume; Undo pauses it again. Refused while the fleet's pause holds it, or the pause changed since."), id_="p-wre-resume")
    refuse = wcard("What it refuses", wt([("You", False), ("What happens", False)], [
        ["change a page that is out of date", "triage's entry changed after you looked; reload its page and edit it again."], ["name one that exists", "A resident is named triage already; choose another name, or edit it."],
        ["name one new", "new is this page's own address, so no automation can have it; choose another name."],
        ["leave the image out, with none published", "The job image on mini1 has no registry digest yet: run pi-dispatch up (it pulls the release) or name the image by its digest on the resident's form."],
        ["write 0 CPUs", "The triggers file would not load with this change (resident \"triage\": cpus: a CPU size must be at least 0.25 (got \"0\")); nothing was written."],
        ["change one side of a pair", "The triggers file would not load with this change (resident \"labeler\": exchange is not symmetric: \"triage\" must name this resident back, with out and in swapped); nothing was written."],
        ["let the Assistant set a shielded field", "The fleet chat cannot set egress on a resident: only a person can, on its page."]]), id_="p-wre-refuse", sub="said under the field, in the planner's own words")
    who = wcard("Who may", props([("A person", "every field, with a preview and an Undo"), ("The Assistant", "may propose an add, a change or a delete of a desk; never a shielded field, never its own entry"), ("An agent token", "reads state and counts, may pause; Resume and Restart are a person's; changes no entry"), ("A viewer", "no Edit tab")]), id_="p-wre-who")

    add = wcard("Add an always-on automation", links("From", ["From nothing", "A desk, from a starter"], "From nothing", "ae-kinds") +
                '<div class="ae-forms">' +
                form_part("edit", "You say", [("Name", inp(ADD_BODY["name"], "Name") + why("2 to 24 of a to z, 0 to 9 and -, but not new: this page has that address")), ("Command", inp(ADD_BODY["command"], "Command") + why("one its image holds")),
                                              ("A day at most", short("$2.00", "Day hold")), ("Its page", switch("Keeps a page") + "<span>and may ask you</span>")],
                          more=wide("What it does", ADD_BODY["purpose"]) + wide("Model, its provider first", ADD_BODY["models"][0])) +
                form_part("box", "Filled in for you", [("Image", "this release's job image on mini1, by its digest"), ("Machine", "mini1, the console's own"), ("Venue", "local"), ("Folder", "a new one beside the deployment, only its owner reads"), ("Hosts", "openrouter.ai, where its model is"), ("Size", "1 GiB, 0.5 cores")]) +
                "</div>" + acts(btn("Preview it", "primary", "eye"), btn("Change what is filled in", "ghost", "edit")), id_="p-wre-add",
                help_=("Always on", "A service that runs all the time beside the jobs, with an image, a folder and a day's money of its own. Most people add a desk from a starter.", DOC_RES))
    add_confirm = wcard("Add release-notes: its preview", confirm("paid", "Add release-notes", ["Its worker, mini1, starts it on its next tick, holding up to $2.00 of the day", "It reaches openrouter.ai only, with the key mini1's worker holds for it, and reads no repository", "Its folder is made now", "Audited as resident-add, with your name"],
                        "Delete release-notes; its folder stays", "Add release-notes", extra='<p class="confirm__note">Each day it holds $2.00 before its first call. It settles at what its calls cost.</p>'), id_="p-wre-add-confirm")

    summary = stats([("Always on", "7", "on mini1, mini2 and build3"), ("Running", "5", "1 in a crash loop, 1 paused"), ("Settled today", "$1.79", "of $8.00 in day holds"),
                     ("Reserved on mini2", "2 GiB", "1 core, outside the job slots")], id_="p-wre-summary")
    look = wcard("Needs a look", nexts([("failed", "ops-desk: crash loop, at 15:18", "5 failures in 10 minutes, on mini1"),
                                        ("parked", "triage asks 1 question", "on its page, and on Home"), ("pause", "release-desk: paused", "by ops at 14:02")]) +
                 acts(btn("Resume ops-desk", "primary", "play"), btn("Open triage", "ghost", "chev-r")), id_="p-wre-look", sub="3",
                 help_=("Needs a look", "Crash loops first, then refusals, an exit 2, an egress grant that does not hold, a shared worker name, questions, and a day that is spent.", DOC_RES))
    row = lambda n, what, st, word, mach, money, act: [f'<a class="link" href="#">{n}</a><span class="wt__s">{what}</span>', badge(st, word), mach, money, act]
    pause, res = btn("Pause", "ghost", "pause"), btn("Resume", "", "play")
    lst = wcard("All of them", wt([("Name", False), ("Now", False), ("Machine", False), ("Today", True), ("", False)], [
        row("ops-desk", "stopped at 15:18 after 5 failures in 10 minutes", "failed", "Crash loop", "mini1", "$0.40 of $2.00", res), row("triage", "a pair with labeler: sorts new issues in api and web", "running", "Running", "mini2", f"${TR['spent']} of ${TR['day_hold']}", pause),
        row("labeler", "a pair with triage: applies the labels it asks for", "running", "Running", "mini2", "no model", pause), row("release-desk", "paused by ops at 14:02", "attention", "Paused", "mini1", "$0.12 of $1.00", res),
        row("docs-bot", "writing the changelog", "running", "Running", "build3", "$0.21 of $1.00", pause), row("inbox-desk", "sorting new support issues", "running", "Running", "mini1", "$0.22 of $1.00", pause),
        row("lint-desk", "watching web's pull requests", "running", "Running", "mini2", "on ChatGPT Pro", pause)]), id_="p-wre-list", sub="7, what needs you first",
                help_=("All of them", "Two that share an exchange stand together. The Assistant is one of these to its worker, and in no list: it has its own line in Settings.", DOC_RES))
    every = wcard("Every state", wt([("State", False), ("What it means", False), ("Its one action", False)], [
        [badge("held", "Starting"), "its lease is held; its container is not up yet", "Pause"], [badge("running", "Running"), "up, and beating where it declares a heartbeat", "Pause"],
        [badge("attention", "Restarting"), "inside its backoff after a crash or a missed beat", "Pause"], [badge("attention", "Paused"), "by a person, the Assistant, an exit 2, or the fleet's pause", "Resume, or Resume everything"],
        [badge("failed", "Crash loop"), "one restart more than its window allows", "Resume"], [badge("refused", "Refused"), "its entry or machine cannot serve it now; it names why", "fix what it names: the next try starts it"],
        [badge("held", "Stopped"), "its worker is stopping, or its entry was removed", "none"], [badge("held", "Runs elsewhere"), "another worker holds its lease", "give each machine its own name"],
        [badge("held", "Not started yet"), "added, and its worker has not taken it", "none"], [badge("attention", "No word in a day"), "its worker said nothing of it in the last day", "Open its machine"], [badge("attention", "Not known"), "Valkey did not answer", "none: the next refresh tries again"]]), id_="p-wre-states")
    allp = part("All always-on automations", "/automation/residents", summary + cols2(lst, look), AUTO_VIEWS, "All", sub="the Always on part of Automations, opened whole")
    addp = part("Adding one from nothing", "/automation/residents/new", add, sub="?from=starter for a desk")
    return wshell("Automations", ["Automations", "triage", "Edit"], page + addp + allp + explain("The form, opened and on another entry", opened + writer) +
                  explain("After a press, and what is refused", cols2(refuse, add_confirm) + two(resume, restart) + two(model, who)) + explain("Every state an always-on automation can be in", every))


B13R = ("**Built (#1359)**, at `/automation/residents/<name>` with its Messages, Edit and History tabs, light and dark, its To do with #1462: "
        "a page of version 2 asks for one, ticked, ordered until a day and reported on this page, the report in its inbox. Its log on "
        "another machine is read there, asked of that machine's worker after a preview (#1359, work on other machines).")
B13E = ("**Built (#1359)**, at `/automation/residents/<name>/edit`, `/automation/residents/new` and `/automation/residents`, light and dark. "
        "A change's Confirm and an add's are paid, as drawn: its worker starts it in a new segment that may spend from its day hold, and one whose entry "
        "names no model says it spends nothing. The section's tab keeps the word Residents until the part of #1359 that renames the old ones.")
P13 = ("**Planned (#1359).** Not built. Decided by the owner on 9 Dec: one layout, so this page replaces the old one where it stands. "
       "Drawn whole on 15 Dec, so the page can be built from this card alone.")

README13 = {
    "WorkResident": rd("An always-on automation's own page. Its first screen says how it stands, what it asks you and what its page says; beside them what it did, what it spent, the pages it keeps and what it gets. Its Messages and its History are tabs.",
        HOW_TO_READ +
        "**What is on which tab.** Every choice a tab offers is a link with its own address, so it works with no script.\n"
        "| Tab | Address | Panels |\n|---|---|---|\n"
        "| Overview | `/automation/residents/<name>`, as today | the status line, Needs you, Its page, and beside them What it did, Spend, Pages it keeps and What it gets |\n"
        "| Messages | `/automation/residents/<name>/messages` | the box, the thread, what its worker read for it, who is told |\n"
        "| Edit | `/automation/residents/<name>/edit` | WorkResidentEdit |\n"
        "| History | `/automation/residents/<name>/history?log=follow` | segments, its log, More (the feed, the audit, its entry) and Delete; `?segment=41` opens that segment's log |\n\n"
        "- **Status line**: its state, uptime, machine, beat and the day's money. Its segment, its lease and its restarts stand under History and What it gets.\n"
        "- **Needs you** (#1462): first, and only when something waits. Its question in full, as a task draws one: this page is its home. The same item is a row on Home and a card on the board, and answering on any of them settles all three. Priority, In short, pi suggests, each choice's effect, details and links are each optional.\n"
        "- **Its page**: drawn from the file it writes: its summary with its tone, its numbers, a table, a list and a text, in its own order. Its worker reads the file once a minute. Folded at its foot: how its page works, in seven steps and five rules, and what page.json may hold, its size, its five blocks and their bounds, and the four reasons a page is refused. **In each state**: live, not switched on, none yet, refused with its reason and the last good page, stale, stopped, not known.\n"
        "- **What it did**, **Spend**, **Pages it keeps**. **What it gets**, folded: its image, command, machine, size and who holds its lease; each model with its rate, its Model login (a key, or a subscription and whether its calls are billed) and its keys by name; what it reaches; what it reads, its exchange and its messages. More than two models stand under one line.\n"
        "- **Messages** (#1266): the box with its own preview; the thread, each message with its state and the one answer under it; messages between two that name each other; Withdraw. One still open after 7 days expires. **What its worker read for it** (#1263): the text of an issue, marked as from outside, at most 30 an hour; a side that calls a model holds no forge token.\n"
        "- **Segments**: started, lasted, why it ended and what it settled. One with no verified exit line settles at what it reserved, so the next one that day runs without its keys and settles nothing. **Its log**: the end of the current one as it comes, and each segment's, to 16 MiB. Operators only. **More**: the feed, which holds the jobs on the repositories it reads, the audit and its entry with a marker where a secret is, naming the machine that holds the files.\n"
        "- **Delete** stands at the foot of History, as on every automation, and has an Undo that writes the entry back. While another entry names it in its exchange or its messages the file would not load without it, so the delete is refused in the planner's words. The way on is one change that also takes it out of every entry that names it.\n"
        "- **Its other questions**: a To do (#1470), which is what only a person can do outside pi-dispatch, with its steps and the day it is needed by; a question that carries only its words and choices; and what was answered today, by whom, and whether it is in its inbox.\n"
        "- **Pause** needs no Confirm; **Resume** and **Restart** do. A pause the Assistant made says so and for whom.",
        ["p-wrs2-status", "p-wrs2-you", "p-wrs2-page", "p-wrs2-feed", "p-wrs2-spend", "p-wrs2-pages", "p-wrs2-gets", "p-wrs2-messages", "p-wrs2-reads", "p-wrs2-trail", "p-wrs2-segments", "p-wrs2-log", "p-wrs2-more", "p-wrs2-delete", "p-wrs2-page-states", "p-wrs2-how", "p-wrs2-format",
         "p-wrs2-todo", "p-wrs2-plain", "p-wrs2-answered", "p-wrs2-gets-more", "p-wrs2-gets-lost", "p-wrs2-messages-states", "p-wrs2-messages-send", "p-wrs2-messages-roles", "p-wrs2-delete-refused", "p-wrs2-delete-pair", "p-wrs2-delete-alone", "p-wrs2-viewer", "p-wrs2-agent", "p-wrs2-states"],
        "The resident's status, lease, stored pause and closed segments; its page and its state (#1164), its questions and their records (#1166, #1462); its messages (#1266); the items its worker read and the hour's count (#1263); its kept pages (#1162); its log, feed copy, audit file and entry, from the machine that holds them; pi's catalog for the rates. **New**: a delete that also changes the entries that name it. Today's planner (`resident-plans.mjs`) changes one entry at a time, and either side of a pair alone is refused, so a pair comes apart only by hand in the file.",
        "A person opens it because it asks something or because something is wrong, so those lead. The rest is in tabs and folds, since a thread, a log and a page in full are each long.\n\n"
        "**Who sees what.** An operator sees all of it. A viewer reads states, times, segments and spend, its models by name with their rates, its machine, size and lease, that its page asks for a look, and its messages' states; never its words, purpose, image, hosts, keys, entry, log, audit or a reason code. An agent token reads ids, times, counts and closed words. **Its Messages panel is drawn for an agent token, with its counts and states and never a word** (settled on 15 Dec: the card said counts only, the console drew no panel, and Its page already gave its counts). It may pause one, which only stops spending; Resume and Restart are a person's, and an agent token is refused both.\n\n"
        "**Added on 15 Dec**, from the carry-over list: its page in full and in each state, the folds, what a resident gets with its Model login, segments, page.json and how its page works, its log, the fleet chat acted, the viewer's and the agent token's version (#1359); talk to a resident (#1266); issue text through the worker (#1263).\n\n"
        "**Where a newer decision changed the old words.** The old page was one long column with Waiting on you inside Its page; its questions are now the Needs you item, at the top (#1462). A question took three kinds of answer; it may also be a To do (#1470). *Residents* is *always on* to a person, and the fleet chat is *the Assistant*, except where a record's own words are quoted.", B13R),
    "WorkResidentEdit": rd("An always-on automation's Edit tab: its entry in eight groups, only the changed ones open, beside the change in words. Then adding one from nothing, and the list of all of them with what needs a look.",
        HOW_TO_READ +
        "The addresses are `/automation/residents/<name>/edit`, `/automation/residents/new` (with `?from=starter` for a desk) and `/automation/residents`, the list, as today. The page reserves `new`: no always-on automation can have that name.\n\n"
        "- **Change triage**: every field of the entry (`RESIDENT_ENTRY_FIELDS` in `admin/src/resident-plans.mjs`), in eight groups, each a line with what it holds until it is opened: what it is (`name`, `purpose`, `command`, `project`), models and money (`models`, `dayHoldUsd`), where it runs (`image`, `folder`, `worker`, `venue`), size and restarts (`memory`, `cpus`, `heartbeat`, `restart`), what it may reach (`egress`, `secrets`, `secretsProfile`, `privateEndpoints`), what it reads and hears (`reads`, `forgeRead`, `messages`), its exchange (`exchange`) and its page (`pages`, with how many files and how large). A group only a person sets (`RESIDENT_PERSON_ONLY_FIELDS`) carries a shield. Only a group a person is changing is open. Changed fields are counted in a bar until Preview.\n"
        "- **On an entry with a forge and no models**: `forge` and `secretFiles` in place of models and money, since a token and a model key never stand in one entry. `starter` and `console` are set elsewhere.\n"
        "- **The change**: each change in words, each widening on its own line, then its lines in the file, folded. It is yellow: its worker restarts it in a new segment, which may spend. Undo puts the entry back.\n"
        "- **A model its sign-in does not offer**: said in the preview with what the sign-in does offer, and the refusal its start would give names the model.\n"
        "- **Resume** and **Restart**, each with what its preview says. Delete is at the foot of History (WorkResident).\n"
        "- **Add one from nothing**: six things a person says, the model with its provider, and six that are filled in (the image by its digest, the machine, the venue, a folder, the hosts its models need, 1 GiB and 0.5 cores), each of which can be changed. A desk from a starter is the other way in.\n"
        "- **What it refuses**: in the words of the one planner every surface shares.\n"
        "- **All always-on automations**: the numbers; each one with what it does now, its machine, its day and its one action, the two that share an exchange together; Needs a look; and, as the card's own table, every state with its one action.",
        ["p-wre-form", "p-wre-change", "p-wre-add", "p-wre-summary", "p-wre-list", "p-wre-look", "p-wre-groups", "p-wre-writer", "p-wre-refuse", "p-wre-add-confirm", "p-wre-resume", "p-wre-restart", "p-wre-model", "p-wre-who", "p-wre-states"],
        "The entry and its digest as the page drew it, the one planner of an add, an edit and a delete (`resident-plans.mjs`), the widenings, each sign-in's catalog, the digests each machine's worker published, the states, leases, stored pauses and day holds, the audit. **New**: the refusal of the name `new`.",
        "A form shows what a person may change; the file shows what they did. Both are here, so nobody edits JSON to add a host. Closed groups keep the first screen to the change at hand.\n\n"
        "**Who sees what.** A person sets every field. The Assistant may propose an add, a change or a delete of a desk, as a card a person confirms, never a field with a shield and never its own entry. An agent token changes no entry, and of the list's acts may pause alone: Resume and Restart are a person's. A viewer has no Edit tab and reads the list without buttons.\n\n"
        "**Added on 15 Dec**: every entry field, adding one from nothing, the model a sign-in does not offer, who may, what is refused.\n\n"
        "**Where a newer decision changed the old words.** The old card said the entry was read-only and changed in the triggers file; since #1293 a person changes it here. This card drew triage with two questions and claude-haiku-5-5; it now reads `RESIDENTS` in `design/tools/fixture.py`, as WorkResident does: drex-max and gpt-5, $3.00 a day with $0.84 settled, one question.", B13E),
}

CARDS13 = [
    ("WorkResident", 6000, 1440, "An always-on automation: how it stands, what it asks, its page; its messages and history", "triage", resident_page),
    ("WorkResidentEdit", 4000, 1440, "An always-on automation's entry, only what changes open; adding one, and all of them", "Change triage", residentedit_page),
]

if __name__ == "__main__":
    build(CARDS13, README13)
    print("work first, an always-on automation's pages, written")
