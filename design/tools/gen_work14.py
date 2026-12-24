"""Work first (#1352): a set of questions, the paused sandbox, and how a task ends, 22 Dec.

Cards:
- WorkQuestions (#1566, #1567, #1568): on a task's page. Everything a run needs to know in one set: the questions across the
  top with Submit last, the question with its text and image, the choices on the left and the picked one explained on the
  right, as the owner drew it. Under it the line that says what the sandbox does while it waits, and how a task that keeps
  coming back is ended once."""
from gen_work10 import *

PQST = ("**The set is built (#1566)** on a task's page: `p-wq-set`, `p-wq-own` and `p-wq-submit` stand in its request, `p-wt-ask`. "
        "**What is settled is built (#1568):** `p-wq-settled` stands on every task's page that has answers, as `p-wt-settled`. "
        "**Done means is built (#1568):** `p-wq-done` stands on every task's page that has a finish line, as `p-wt-done`. "
        "**How a task ends is built (#1568):** `p-wq-end` stands on its task's page, in place of the request, as `p-wt-ask`. "
        "**The paused sandbox is built (#1567):** `p-wq-pause` stands under its question, in `p-wt-ask`, and on the task's working card once the run goes on. "
        "**Kept for the whole project is built (#1568):** the box in `p-wq-submit`, and the list in the project's Settings, `p-wps-settled`. "
        "Decided by the owner on 22 Dec: the layout, a sandbox that stays paused for up to 24 hours with the job's keys in it, "
        "and no long pause with a lock.")


def steps(cur, rows):
    """The questions across the top, Submit last. rows: (name, what was answered or suggested, answered?)."""
    out = []
    for i, (name, said, done) in enumerate(rows):
        last = i == len(rows) - 1
        key = ic("done", "ic ic--sm") if done else ic("chev-r", "ic ic--sm") if last else str(i + 1)
        out.append(f'<a class="wq-step{" wq-step--done" if done else ""}" href="#"{" aria-current=" + chr(34) + "step" + chr(34) if i == cur else ""}>'
                   f'<span class="wq-key">{key}</span><span><b>{name}</b><small>{said}</small></span></a>')
    return f'<nav class="wq-steps" aria-label="Questions">{"".join(out)}</nav>'


def choices(name, rows, pick):
    """The choices, numbered. rows: (label, one line under it, suggested?)."""
    return f'<div class="wq-opts" role="radiogroup" aria-label="Your answer">' + "".join(
        f'<label class="wq-opt"><input class="sr" type="radio" name="{name}" value="{i}"{" checked" if i == pick else ""}><span class="wq-key">{i + 1}</span>'
        f'<span><b>{label}</b>{"<em>pi suggests</em>" if sug else ""}<small>{line}</small></span></label>' for i, (label, line, sug) in enumerate(rows)) + "</div>"


def why(title, text, rows=(), extra=""):
    dl = "".join(f"<div><dt>{k}</dt><dd>{v}</dd></div>" for k, v in rows)
    return f'<div class="wq-why" aria-live="polite"><h3>{title}</h3><p>{text}</p>{f"<dl>{dl}</dl>" if dl else ""}{extra}</div>'


def ask(title, text, pic, opts, right, acts, council=""):
    return f"""<div class="wq-ask"><div><h3 class="wq-q">{title}</h3><p>{text}</p>{f'<p class="ny__short"><b>The council</b> {council}</p>' if council else ""}{fold("What pi checked", '<p class="wf-say">It read the issue, the limiter and the billing meter. The limiter counts requests per key today.</p>', sub="the agent")}</div>{pic}</div>
<div class="wq-pair">{opts}{right}</div>
<div class="ny__acts">{acts}</div>"""


def top(m, p, ref, kind, tag, when_):
    return f'<div class="ny__top">{mark(m)}{ptag(p)}<span class="ny__ref">{ref}</span><span class="ny__kind">{kind}</span>{tag}<span class="ny__when">{when_}</span></div>'


HOLD = f'<p class="wq-hold">{sm("pause")}<span><b>pi keeps its place for 23h 34m.</b> Its sandbox is paused: no CPU, no job slot, no model cost.</span></p>'

PIC = """<figure class="wq-pic"><figcaption>One team with 3 keys, at 60 exports a minute</figcaption>
<svg viewBox="0 0 320 92" role="img" aria-label="Per key, three keys may each make 60 exports a minute. Per account, the three share 60.">
<text x="0" y="14">Per API key</text><rect class="wq-b" x="0" y="22" width="90" height="16" rx="8"/><rect class="wq-b" x="96" y="22" width="90" height="16" rx="8"/><rect class="wq-b" x="192" y="22" width="90" height="16" rx="8"/><text x="320" y="35" text-anchor="end">180</text>
<text x="0" y="62">Per account</text><rect class="wq-b" x="0" y="70" width="90" height="16" rx="8"/><text x="320" y="83" text-anchor="end">60</text>
</svg></figure>"""

SET1 = [("Limit", "Suggested: Per API key", False), ("At the limit", "Suggested: Refuse and say when", False), ("Start", "Yours to decide", False), ("Submit", "0 of 3 answered", False)]
SET3 = [("Limit", "Per API key", True), ("At the limit", "Refuse and say when", True), ("Start", "Yours to decide", False), ("Submit", "2 of 3 answered", False)]
SET4 = [("Limit", "Per API key", True), ("At the limit", "Refuse and say when", True), ("Start", "On 1 Feb, with a mail to customers first", True), ("Submit", "All 3 answered", False)]


def questions_page():
    head131 = top("ask", "api", "api#131", "3 questions", prio_tag("blocking"), "26m ago")
    one = wcard("Everything pi needs, in one set", head131 + '<b class="ny__t">Export limit: per API key or per account?</b>' + steps(0, SET1) + ask(
        "What does the export limit count?", "The issue asks for 60 exports a minute, once per key and once per account. pi can build either.", PIC,
        choices("wq-1", [("Per API key", "Each key has its own limit", True), ("Per account", "All keys of a team share one", False), ("Both", "Whichever comes first", False), ("Type your own", "Or ask pi something back", False)], 0),
        why("Per API key", "The issue&#39;s example counts per key, and billing meters per key. A team can split its work over keys.",
            [("pi does next", "Adds the limit to the key check, with a test for two keys of one account"), ("If it&#39;s wrong", "One setting changes it to per account. Nothing is stored per key")]),
        btn("Use this answer", "primary", "") + btn("Take pi&#39;s suggestions", ""), council="3 of 3 chose Per API key") + HOLD, id_="p-wq-set", sub="a task&#39;s page, the first question open")
    three = wcard("A question where pi suggests nothing", head131 + steps(2, SET3) + f"""<div class="wq-pair">{choices("wq-3", [("With the billing launch", "15 Jan, for everyone at once", False), ("At once", "As soon as it merges", False), ("Type your own", "Or ask pi something back", False)], 2)}
<div class="wq-why"><h3><label for="wq-own">Your own answer</label></h3><textarea id="wq-own" class="input" rows="5">On 1 Feb, with a mail to customers first</textarea><label class="wq-keep"><input type="checkbox"> This is a question for pi</label><p class="wf-hint">pi answers it first and then asks again what is still open. What you answered already stands.</p></div></div>
<div class="ny__acts">{btn("Check and submit", "primary", "")}</div>""", id_="p-wq-own", sub="When does the limit start?")
    rows = "".join(f'<li><span>{q}</span><b>{a}</b>{btn("Change", "ghost")}</li>' for q, a in [
        ("What does the export limit count?", "Per API key"), ("What happens at the limit?", "Refuse and say when"), ("When does the limit start?", "On 1 Feb, with a mail to customers first")])
    submit = wcard("Check your answers", head131 + steps(3, SET4) + f"""<ul class="wq-check">{rows}</ul>
<div class="wq-why wq-why--wide"><h3>What stays settled</h3><p>Later runs and reviews of this task get these answers and can&#39;t ask them again. pi comes back only if a fact behind one of them changes, and then says which.</p>
<label class="wq-keep"><input type="checkbox"> Use them for other api tasks too</label></div>
<div class="ny__acts">{btn("Send 3 answers", "answer", "comment")}<span class="ny__after">Opens a preview first. pi goes on in gh-2f6a where it stopped.</span></div>""", id_="p-wq-submit", sub="Submit is the last step")
    held = "".join(f'<li><span>{q}<small>answered {t}</small></span><b>{a}</b>{btn("Let pi ask again", "ghost")}</li>' for q, a, t in [
        ("What does the export limit count?", "Per API key (per-key)", "14:39"), ("What happens at the limit?", "Refuse and say when (refuse)", "14:39"), ("When does the limit start?", "On 1 Feb, with a mail to customers first", "14:39"),
        ("Does the empty state replace the table, or stand above it?", "Replace it. An empty table says nothing.", "6 Oct 15:39")])
    settled = wcard("What is settled", '<p class="wf-say">Later runs and reviews of this task work by these answers. pi can&#39;t ask one of them again, unless it says what changed since.</p>' +
        f'<ul class="wq-check">{held}</ul>', id_="p-wq-settled", sub="4 answers")
    again = wcard("A settled question that comes back", head131.replace("3 questions", "Decision") + '<h3 class="wq-q">What does the export limit count?</h3>' +
        '<dl class="ny__f"><div><dt>What changed</dt><dd>sam wrote on the issue that their team shares its keys, which nobody knew when it was answered. <span class="ny__who">· the agent</span></dd></div></dl>', id_="p-wq-again", sub="only with what changed since")
    ends = choices("wq-end", [("One last round", "These 3 findings only", False), ("Make it smaller", "Keep the part that is ready", True), ("Merge it now", "The findings become issues", False), ("Type your own", "Set the finish line yourself", False)], 1).replace("<em>pi suggests</em>", "<em>suggested</em>")
    end = wcard("How should this task end?", '<p class="ny__lead">Stopped: the reviewer found the same 3 things again on PR #529.</p>' +
        """<ol class="wq-rounds"><li><time>Round 1</time><span><b>3 findings</b> went back to pi. $0.42</span></li>
<li class="wq-rounds__now"><time>Now</time><span><b>The same 3 findings.</b> pi stopped by itself.</span></li></ol>""" +
        note("It cost $1.02 of its $6.00 limit, over 1 follow-up.") + fold("What it found, twice", findings(FINDINGS_NO), sub="3 findings") +
        f"""<div class="wq"><div class="wq-pair">{ends}{why(
            "Make it smaller", "pi takes out what the rest hangs on, so that what stays can merge.",
            [("pi does next", "Shows what stays and what goes before it changes anything, and then takes it out."), ("What is left", "pi writes down what each part that goes would need later.")])}</div>
<div class="ny__acts">{btn("Send answer", "answer", "comment")}{btn("Close this task", "")}<span class="ny__after">Whatever you pick, this task does not ask again. Close this task closes its pull request and its issue without merging. The branch stays.</span></div></div>""",
        id_="p-wq-end", sub='<span class="wf-tag wq-tag">Nothing new in round 1</span>')
    line = lambda tag, tone, title, text, act="": f'<li><span class="wq-pill tone-{tone}">{tag}</span><span><b>{title}</b><small>{text}</small></span>{act}</li>'
    both, free = f'<span>{btn("Keep a day longer", "")}{btn("Free it now", "")}</span>', f'<span>{btn("Free it now", "")}</span>'
    pause = wcard("The line under a question", '<ul class="wq-lines">' + "".join([
        line("Paused", "parked", "pi keeps its place for 23h 34m", "Its sandbox is paused: no CPU, no job slot, no model cost. It wakes when you send.", both),
        line("Gave its turn", "parked", "pi keeps its place for 23h 34m", "Another job has its turn, so that one goes first. pi wakes when it is its turn again.", both),
        line("In line", "parked", "pi keeps its place for 23h 34m", "Every job is held: somebody paused pi-dispatch. pi wakes when it is resumed.", both),
        line("Holds a lock", "refused", "pi keeps its place for 12 minutes", "It holds staging-stack, and 2 jobs wait for it. After 15 minutes the sandbox closes and the lock is free. Your answer then starts a new run.", free),
        line("Asleep", "idle", "pi keeps its place for 19h", "Another job needed the memory, so the sandbox sleeps on disk. pi wakes with the same files and conversation.", both),
        line("Paused", "parked", "pi keeps its place for 3h 12m", "Its sandbox is paused: no CPU, no job slot, no model cost. It wakes when you send. That is 48 hours in all, the longest a sandbox may wait. After that your answer starts a new run.", free),
        line("Time is over", "attention", "Your questions stay open", "The sandbox is closed. Your answer starts a new run on the same branch, with every earlier answer."),
        line("Working", "running", "pi goes on with your answers", "main got 4 commits while it waited. pi reads those first.")]) + "</ul>" +
        note("A paused container runs nothing, so nothing can use the keys in it. They do stay there while it waits. A lock on something shared, such as a test stack or a device, is never held longer than 15 minutes, over all the questions of one run. Free it now closes the sandbox and leaves the question open."),
        id_="p-wq-pause", sub="from asked to answered (#1567)")
    done = wcard("Done means", '<p class="wf-say">2 of 3 were true at its last review, 17:27.</p><ul class="wq-done">' + "".join(f"<li>{sm(g)}<span>{t}</span></li>" for g, t in [
        ("done", "A key gets 60 exports a minute"), ("done", "At the limit it says when to try again"), ("running", "It starts on 1 Feb, after the mail to customers<small>not true yet</small>")]) + "</ul>" +
        '<div class="wq-why wq-why--wide"><h3>Found later, now an issue of its own</h3><ul><li>Exports of an expired key count too: <a class="link" href="#">api#179</a>.</li></ul></div>' +
        note("pi wrote them from the issue, before it changed anything. Only a person changes them.") +
        fold("Change these lines", '<label class="field"><span class="field__l">One line for each thing that is then true</span><textarea class="textarea" rows="4">A key gets 60 exports a minute\nAt the limit it says when to try again\nIt starts on 1 Feb, after the mail to customers</textarea></label>' + btn("Set Done means", "")),
        id_="p-wq-done", sub="3 lines", help_=("Done means", "The lines that are true once this task is done. A review judges the change by them alone. Anything else it finds becomes an issue of its own, unless it breaks something that works, or affects security or safety.", "docs/work.md"))
    states = wcard("In every state", tile_row(
        state_tile("ask", "One question", "No steps across the top: the question, its choices and Send answer.", ""),
        state_tile("ask", "Part answered", "The answers stay on this page until you send them all. Nothing goes to pi before that.", ""),
        state_tile("run", "A question back", "Send my question goes at once, with what you answered so far. pi answers it in that question and asks again only what is still open.", ""),
        state_tile("run", "pi asks a settled thing", "Refused before it reaches you, with the answer it already has. It may ask again when it names the fact that changed.", ""),
        state_tile(None, "Settled, as a viewer", "4 answers. Its runs and reviews work by them. An operator reads what was asked and answered.", ""),
        state_tile(None, "Done means, nobody wrote it yet", "The next run that completes does, unless a person does here. The issue's own list, under Done when, goes before pi's.", ""),
        state_tile(None, "Done means, as a viewer", "3 lines. 2 of 3 were true at its last review. An operator reads them.", ""),
        state_tile("fix", "Its issue was not opened", "The forge did not take it, or gave no answer. The line stays under Done means and says so, and nobody asks twice.", ""),
        state_tile("decide", "At its limit", "One more round could pass the $6.00 this task may cost. Raise that under Follow-ups on its automation, and it goes on from there. Merge it now and Close this task stay.", ""),
        state_tile(None, "Merge it now", "pi-dispatch opens an issue for each finding, and one for the open test for a person. You merge it on GitHub: pi-dispatch merges nothing for this.", ""),
        state_tile(None, "Its last round is asked for", "The next look at its pull request sends it. If something else is pushed first, or an hour passes, it asks again how it ends.", btn("Stop following", "ghost")),
        state_tile("ready", "Answered on the forge", "A comment answers the set too. The fixed comment on the issue says how.", ""),
        state_tile("ask", "A restart while paused", "A worker that stops closes its paused sandboxes. Your questions stay open, and your answer starts a new run.", ""),
        state_tile("ask", "From an older image", "One question at a time, as today.", ""),
        state_tile(None, "As a viewer", "3 questions wait, for 26m. No words, no choices.", "")), id_="p-wq-states")
    inner = head("Questions", "pi asks everything at once, keeps its place while you think, and a task ends after three rounds.") + one + three + submit + settled + again + end + pause + done + states
    return wshell("Tasks", ["Tasks", "api#131", "Questions"], inner)


CSS14 = """
.wq-pic { flex: 1 1 300px; min-width: 0; padding: 14px 16px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line); }
.wq-pic figcaption { margin: 0 0 8px; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 600; }
.wq-pic svg { display: block; width: 100%; height: auto; }
.wq-pic text { fill: var(--ink); font-size: 12px; font-weight: 600; }
.wq-b { fill: var(--parked); }
.wq-hold { display: flex; gap: 10px; align-items: flex-start; margin: 14px 0 0; padding: 14px 0 0; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-hold b { color: var(--ink); }
.wq-hold .ic { margin-top: 2px; color: var(--parked-ink); }
.wq-lines li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-lines li > span:nth-child(2) { display: grid; flex: 1 1 280px; gap: 2px; min-width: 0; }
.wq-lines li > span:nth-child(3) { display: flex; flex-wrap: wrap; gap: 8px; }
.wq-lines b { font-size: 15px; line-height: 22px; }
.wq-lines small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-pill { flex: 0 0 118px; padding: 4px 12px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 13px; line-height: 18px; font-weight: 650; }
"""

README14 = {
    "WorkQuestions": rd("A set of questions on a task's page, the sandbox that waits paused under it, and how a task that keeps coming back is ended once.",
                        "- **The set** (#1566): 1 to 5 questions across the top, Submit last. Each step says what was answered, what pi suggests, or that it is yours to decide. A question has its text, an image and What pi checked, folded.\n"
                        "- **The choices** stand on the left, numbered: up to 4 of pi's, then Type your own, always. The picked one is explained on the right: why, what pi does next, and what to do if it is wrong. Type your own holds a box for words and This is a question for pi.\n"
                        "- **A suggestion is not an answer.** pi's is picked first, and counts once a person presses Use this answer. Take pi's suggestions takes them all and stops at the first question that has none.\n"
                        "- **The council** (#1241), where the project has one, says under each question what its members chose, or why they have no vote on it. That picks nothing and is no answer either. It settles a whole set or none of it.\n"
                        "- **Submit** lists the answers with a Change beside each, says that they stay settled, and has a box, off as it is drawn, that keeps them for the project's other tasks as well (#1568). One question alone has the same box above its Send answer. A task in no project, and an approval, has none. One Send, one preview, one audit row. Beside the board and in Needs you the set is one item that leads here.\n"
                        "- **What is settled** (#1568): every answer on the task with when it was given, the newest first, on its page in every lane. Later runs and reviews get them. pi's next question on one of them is refused before anybody sees it, unless it says what changed, and that line then stands first in the request. Let pi ask again takes one off: one preview, free. Under them stands how many answers for the whole project hold here too, with the way to that list. An approve or a decline on a pull request settles nothing, since the next push may bring something new.\n"
                        "- **The line under a question** (#1567) says what the sandbox does: paused, gave its turn, holds a lock, asleep, time is over, working. Keep a day longer extends it, and Free it now closes it, for as long as it waits. Forty-eight hours after the run first waited it closes whatever is pressed: once that is all that is left, Keep a day longer is gone and the line says so. While pi-dispatch is paused an answer stands in line and the line says so. A question whose run could not wait says why, and that its answer starts a new run.\n"
                        "- **How should this task end?** (#1568): asked once, by pi-dispatch and not by pi, where the task's rounds are used (1 to 5, 3 unless its automation says so), a round found nothing new, or the next would pass what the task may cost. It shows each round, what it went back for and what it cost, and what is left. Then the ways out: one last round for what is left alone; a smaller change; merge it now, where what the review left becomes issues, but no security finding; a finish line in the person's words, for one last round by it; and Close this task beside Send. One is suggested by a plain rule: a smaller change where the last round found the same again, else one last round. A round is not offered at the task's limit, nor a merge on a conflict, and each says why. A merge with failed checks or a finding about security or safety says that pi-dispatch advises against it. Nothing merges by itself for it. After the answer the task does not ask again: it merges, or it closes. A viewer reads the rounds and how many things are left.\n"
                        "- **Done means** (#1568): the finish line, up to 20 lines, on the task's page in every lane. The issue's own list under Done when is it, and else pi writes up to 8 lines in its first run, once. A person's lines go before both, and no run changes them. A review judges the change by these lines alone and says which one is not true. What it finds beside them becomes an issue of its own, once each, and holds the change back only where it breaks something that works, or affects security or safety. Change these lines sets them: one preview, free, with Undo.\n"
                        "- **Every state**: one question, part answered, a question back, a settled thing asked again, what is settled as a viewer, Done means before anybody wrote it, as a viewer and with an issue that was not opened, how it ends at the task's limit and once its last round is asked for, answered on the forge, a restart while paused, an older image, as a viewer.",
                        ["p-wq-set", "p-wq-own", "p-wq-submit", "p-wq-settled", "p-wq-again", "p-wq-end", "p-wq-pause", "p-wq-done", "p-wq-states"],
                        "The set with each question's fields and each choice's note, why, effect and undo (#1566). The sandbox's step, its time left and the lock it holds (#1567). The task's finish line, its settled answers and its rounds: checks, conflicts and review findings counted together (#1568).",
                        "A run that asked one question at a time came back for each answer, and each answer started a run that had read nothing. One set, one paused sandbox and one finish line take out all three reasons. The pause is short with a lock on something shared, since a job that waits for a person must not keep the next one waiting; a lock that only takes turns is given back at once.", PQST),
}

CARDS14 = [
    ("WorkQuestions", 3900, 1440, "Questions: everything pi needs in one set, the paused sandbox, and how a task ends", "Questions", questions_page),
]

if __name__ == "__main__":
    for name, h, w, subtitle, title, page in CARDS14:
        write(name, card_marker(GROUP, h, w, subtitle), title, page(), PAGE_CSS + CSS2 + CSS3 + CSS4 + CSS5 + CSS6 + CSS9 + CSS14)
        readme(name, README14[name])
    print("work first, questions, written")
