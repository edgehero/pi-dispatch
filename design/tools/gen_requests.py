"""Requests and the council (#1232; decided 5 Dec; built by #1238 to #1242): a parked question or approval that says its priority, what it blocks,
its choices and the agent's recommendation, with details and links in accordions; and a council of agents that votes on
it first, so a person sees only what the council could not settle.

Cards:
- ParkedRequests: the Parked page: what needs you, what the council has now, what it settled today.
- RequestAnatomy: one request with every section open and numbered: who writes each part, its bounds, who sees it.
- RequestElsewhere: an approval on its run page with its preview, on Overview's Needs you, and in the fleet chat.
- ParkedRequestsPhone: the Parked page at 390px.
- CouncilRun: a council's run page: the request it judged, its members' votes and reasons, and the count.
- ProjectCouncil: a project's council: members, the mandate (set here or by the fleet chat), what it knows about the
  project and the person, the shadow record, the floor, and switching to decide.
- RequestTool: what an agent sends, what it gets back, and where each part goes.
- RequestStates: every state a request can be in.

Agent text is shown to operators alone, as plain text, in parts marked "the agent". Council text is marked "the
council", and what the worker checked itself is marked "pi-dispatch"."""
from pulse import *
from gen_config2 import table, code, COMMON_CSS
from gen_fleet_chat import me, it, tool, CSS as FC_CSS


def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")


def sm(glyph):
    return ic(glyph, "ic ic--sm")


def line(tone, glyph, text):
    return f'<span class="rq-st tone-{tone}">{sm(glyph)}<span>{text}</span></span>'


def num(n):
    return f'<span class="rq-n" aria-hidden="true">{n}</span>' if n else ""


WHO = {"agent": ("edit", "the agent"), "council": ("fleet", "the council"), "checked": ("shield", "pi-dispatch")}


def by(kind):
    glyph, word = WHO[kind]
    return f'<span class="rq-by rq-by--{kind}">{sm(glyph)}<span>{word}</span></span>'


PRIO = {"blocking": ("failed", "attention", "Blocking"), "high": ("attention", "attention", "High"),
        "normal": ("idle", "minus", "Normal"), "low": ("idle", "chev", "Low")}


def prio(p):
    tone, glyph, word = PRIO[p]
    return f'<span class="chip tone-{tone} rq-prio">{sm(glyph)}{word}</span>'


def text(body):
    """Agent or council text: plain, escaped, its paragraphs kept and nothing else rendered."""
    return "".join(f'<p class="rq-text">{E(p)}</p>' for p in body.split("\n\n"))


def acc(title, body, who, meta="", open_=False, n=""):
    m = f'<span class="rq-acc__m">{meta}</span>' if meta else ""
    return (f'<details class="rq-acc"{" open" if open_ else ""}><summary>{sm("chev")}{num(n)}<span class="rq-acc__t">{title}</span>{m}{by(who)}</summary>'
            f'<div class="rq-acc__b">{body}</div></details>')


# ---------------------------------------------------------------- the sample requests
# A question the council sent to a person (outside its mandate), and an approval it split on.
A = dict(
    jid="gh-2f6a", kind="question", project="api", target="acme/api#131", what="triage on mini1, trigger 7", cue="Awaiting decision",
    title="Is the export limit per API key or per account?", prio="blocking", wait="26m", asked="asked once",
    summary="The fix for acme/api#131 needs to know what the export limit counts. The docs and the code say per API key; one older ticket says per account. Tell me which, and I write the fix and update the docs to match.",
    strip=[("With you", "23m"), ("Waiting behind it", "1 run on acme/api#131"), ("Answering reserves", "up to $2.00")],
    blocks=[("acme/api#131", "The fix this run was asked for cannot start until the scope is known."),
            ("acme/api#140", "The rate limit docs page waits for the same answer.")],
    verdict=("attention", "Sent to you: a product decision",
             "api&#39;s council may not decide product questions. 2 of 3 members chose Per API key; risk said a person should decide, because the scope sets what customers can export."),
    rec=("per-key", "likely", "The API docs at main and the two newer Linear tickets say per key, and the limiter in src/limits.ts already counts per key.",
         "If billing counts exports per account, per account is right."),
    choices=[("per-key", "Per API key, 60 exports an hour", 2, "No change to the limiter; the docs stay; ENG-301 is closed as outdated.", ""),
             ("per-account", "Per account, 200 exports an hour", 0, "A new counter per account, a migration of existing buckets, and a docs change.", ""),
             ("both", "Both: 60 per key and 200 per account", 0, "Both counters; an export is refused when either is full.", "")],
    own="Your own answer", own_hint="Posted as you, and the agent reads it as the reply.",
    preview="Preview: answer Per API key",
    details=[("What I found", "docs/api/rate-limits.md at main says exports are limited per key. Linear tickets ENG-412 and ENG-388 say per key; ENG-301 says per account, and is the oldest of the three.\n\nsrc/limits.ts counts exports in a bucket keyed on apiKeyId.", "412 characters"),
             ("What each choice changes", "Per API key: no change to the limiter, the docs stay, and ENG-301 is closed as outdated.\n\nPer account: a new counter keyed on the account, a migration of the existing buckets, and a docs change.\n\nBoth: both counters; an export is refused when either is full.", "318 characters"),
             ("What I tried", "Searched Linear for export rate limit (3 tickets) and the repository for rateLimit (4 files). Nothing on the issue says who pays for exports.", "141 characters")],
    links=[("Rate limit docs", "github.com", "/acme/api/blob/main/docs/api/rate-limits.md"),
           ("ENG-412: export limits per key", "linear.app", "/acme/issue/ENG-412"),
           ("ENG-301: account export cap", "linear.app", "/acme/issue/ENG-301")],
    council="gh-c41e",
    votes=[("risk", "anthropic/claude-opus-5-5", "A person decides", "sure", "Choosing the scope sets what customers can export, which is a product call. I would not settle it from the docs."),
           ("maintainer", "openai/gpt-5", "Per API key", "sure", "The docs at main and the limiter both say per key, and the newer tickets agree."),
           ("cost", "anthropic/claude-haiku-5-5", "Per API key", "likely", "Per key needs no new counter. Per account needs a migration.")],
    checked=[("Asked", "15:13 UTC by gh-2f6a, triage on mini1, trigger 7"),
             ("Council", "gh-c41e: 3 members, 2 rounds, 2m 40s, $0.053 of its $0.30 cap"),
             ("Its context", "enough, said all 3: api&#39;s docs at the run&#39;s base, 14 standing answers, your decision notes, 23 earlier decisions"),
             ("With you since", "15:16 UTC"),
             ("Waiting behind it", "1 run queued on acme/api#131, gh-2f9b"),
             ("Your answer", "resumes the run in its saved session, reserving up to $2.00, the job cap"),
             ("Expires", "30 days after it was asked, or when acme/api#131 closes"),
             ("Held back", "no secrets found; 3 links, all https")],
)

B = dict(
    jid="gh-7b21", kind="approval", project="web", target="acme/web#415", what="fix on mini2, trigger 4", cue="Awaiting approval: budget-raise",
    title="Raise this run&#39;s cap from $2.00 to $6.00 to finish the browser tests", prio="high", wait="12m", asked="",
    summary="The fix for acme/web#415 is half done, and its browser tests ran out of budget at 3 of 4 jobs. $6.00 lets them finish and gives checkout one fix attempt. Or I ship the working part now and file checkout on its own.",
    strip=[("With you", "9m"), ("Spent", "$1.98 of $2.00"), ("Approving reserves", "$6.00")],
    blocks=[("acme/web#415", "The fix is half done: 2 commits on pi/issue-415, and the browser tests have not passed yet.")],
    verdict=("attention", "Sent to you: the council split",
             "Maintainer would approve: the fix is close. Risk would decline: a raise may repeat the same failure. Cost would ship what works: it saves about $4. All 3 must agree."),
    rec=("approve", "likely", "The suite stopped at 3 of 4 browser jobs when the $2.00 cap ran out. One more full pass needs about $3.50.",
         "If the checkout test is flaky rather than broken, ship what works and file the flake."),
    choices=[("approve", "Approve: raise the cap to $6.00", 1, "Finishes the browser suite and tries one fix for checkout.", "reserves $6.00"),
             ("decline", "Decline", 1, "Stops here and posts what it has on the issue.", "no raise"),
             ("ship-what-works", "Ship what works: open the pull request without the browser fix", 1, "Opens the pull request with the 2 commits and files checkout on its own.", "no raise")],
    own="Ask the agent a question back", own_hint="It resumes with your question and no raise.",
    preview="Preview: approve the raise",
    details=[("What ran out", "The unit suite passed in 4 minutes. The browser suite ran 3 of its 4 jobs; the 4th, checkout, failed twice and was retried when the cap was reached.", "152 characters"),
             ("What approving buys", "One full browser pass and one fix attempt for checkout. If checkout still fails, I open the pull request with the failure named in it.", "137 characters")],
    links=[("Failing browser job", "ci.acme.dev", "/runs/8812/jobs/4"), ("Branch pi/issue-415", "github.com", "/acme/web/tree/pi/issue-415")],
    council="gh-c52a",
    votes=[("risk", "anthropic/claude-opus-5-5", "Decline", "likely", "The suite already cost $1.40 of the $2.00. A raise may repeat it without fixing the flaky test."),
           ("maintainer", "openai/gpt-5", "Approve", "sure", "The fix is close and the branch builds; finishing it is cheaper than a second run."),
           ("cost", "anthropic/claude-haiku-5-5", "Ship what works", "likely", "Ship the fix and file the browser test on its own; it saves about $4.")],
    checked=[("Asked", "15:29 UTC by gh-7b21, fix on mini2, trigger 4"),
             ("Gate", "budget-raise: worker-enforced, the declared $6.00 under the deployment ceiling"),
             ("Council", "gh-c52a: 3 members, 2 rounds, 1m 55s, $0.041"),
             ("Spent so far", "$1.98 of $2.00"),
             ("Approving", "resumes the run with a $6.00 cap, reserved before its first token"),
             ("Any other choice", "resumes it with no raise"),
             ("Expires", "in 7 days, as a system decline"),
             ("Held back", "no secrets found; 2 links, all https")],
)


def head(r, hid, n=None):
    n = n or {}
    glyph = "shield" if r["kind"] == "approval" else "parked"
    end = f'{num(n.get("prio"))}{prio(r["prio"])}{chip("waiting " + r["wait"], "parked", "clock")}'
    asked = f'<span>{r["asked"]}</span>' if r["asked"] else ""
    return f"""<div class="rq-head">
    <span class="tile tone-parked">{ic(glyph)}</span>
    <div class="rq-head__t"><p class="rq-kicker">{code(r["jid"])} asks<span>{r["cue"]}</span></p><h2 id="{hid}">{r["title"]}</h2></div>
    <span class="rq-head__end">{end}</span>
  </div>
  <p class="rq-meta">{tag(r["project"])}<a class="link" href="#">{r["target"]}</a><span>{r["what"]}</span>{asked}</p>"""


def in_short(r, n=""):
    return f'<div class="rq-short"><p class="rq-lbl">{num(n)}In short{by("agent")}</p><p class="rq-text">{E(r["summary"])}</p></div>'


def strip(r):
    parts = "".join(f'<span>{k} <b>{v}</b></span>' for k, v in r["strip"])
    return f'<p class="rq-strip">{by("checked")}{parts}</p>'


def blocks(r, n=""):
    rows = "".join(f'<li>{sm("chain")}<a class="link code" href="#">{ref}</a><span class="rq-text">{E(why)}</span></li>' for ref, why in r["blocks"])
    return f'<div class="rq-blocks"><p class="rq-lbl">{num(n)}What it blocks{by("agent")}</p><ul>{rows}</ul></div>'


def verdict(r, n=""):
    tone, title, sentence = r["verdict"]
    return banner(tone, "fleet", f'{num(n)}{title}', sentence, f'<a class="link" href="#">Council run {code(r["council"])}</a>', small=True)


def label_of(r, key):
    return next(c[1] for c in r["choices"] if c[0] == key)


def recommendation(r, n=""):
    key, sure, why, change = r["rec"]
    return f"""<div class="rq-rec">
    <p class="rq-rec__h">{num(n)}<span class="rq-rec__t">{sm("flag")}<b>Recommends: {E(label_of(r, key))}</b></span><span class="chip">{sure}</span>{by("agent")}</p>
    <p class="rq-text">{E(why)}</p>
    <p class="rq-rec__c"><b>Would change its mind:</b> <span class="rq-text">{E(change)}</span></p>
  </div>"""


def choices(r, n="", form_id="", tallies=True):
    rec = r["rec"][0]
    name = f'{r["jid"]}-{form_id or "choice"}'
    rows = []
    for key, label, votes, effect, cost in r["choices"]:
        is_rec = key == rec
        marks = (f'<span class="badge tone-parked">{sm("flag")}Recommended</span>' if is_rec else "") + \
                (f'<span class="rq-tally">{sm("fleet")}{votes} of 3</span>' if tallies else "") + \
                (f'<span class="rq-cost">{sm("shield")}{cost}</span>' if cost else "")
        extra = ""
        if key == "decline":
            extra = (f'<span class="rq-ch__x"><input id="{name}-why" class="input" aria-label="Reason, if you decline"'
                     f' placeholder="Reason, if you decline (optional)"></span>')
        rows.append(f'<label class="rq-ch{" rq-ch--rec" if is_rec else ""}"><input type="radio" name="{name}" value="{key}"{" checked" if is_rec else ""}>'
                    f'<span class="rq-ch__l">{E(label)}<span class="rq-ch__e rq-text">{E(effect)}</span></span><span class="rq-ch__m">{marks}</span>{extra}</label>')
    rows.append(f'<label class="rq-ch rq-ch--own"><input type="radio" name="{name}" value="own"><span class="rq-ch__l">{r["own"]}</span>'
                f'<span class="rq-ch__m"></span><span class="rq-ch__x"><textarea id="{name}-own" class="textarea" rows="2" aria-label="{r["own"]}"'
                f' placeholder="{r["own_hint"]}"></textarea></span></label>')
    return (f'<fieldset class="rq-choices"><legend class="rq-lbl">{num(n)}Choices{by("agent")}</legend>{"".join(rows)}</fieldset>')


def actions(r, open_run=True):
    run = btn("Open run", "ghost", sm=False) if open_run else ""
    return f'<div class="rq-act">{btn(r["preview"], "answer", "parked", sm=False)}{run}<span class="rq-hint">Nothing is sent until you confirm.</span></div>'


def details_accs(r, open_set, n=""):
    return "".join(acc(t, text(body), "agent", meta, f"d{i}" in open_set, n if i == 0 else "")
                   for i, (t, body, meta) in enumerate(r["details"]))


def links_acc(r, open_=False, n=""):
    rows = "".join(f'<li>{sm("globe")}<span><a class="link" href="#">{E(lbl)}</a><span class="rq-link__h"><b>{host}</b>{E(path)}</span></span></li>'
                   for lbl, host, path in r["links"])
    hosts = ", ".join(sorted({h for _, h, _ in r["links"]}))
    body = f'<ul class="rq-links">{rows}</ul><p class="rq-note">Each opens in a new tab. The console never fetches a link, and shows its host so a label cannot hide where it goes.</p>'
    return acc(f'Links <b class="rq-cnt">{len(r["links"])}</b>', body, "agent", hosts, open_, n)


def council_acc(r, open_=False, n=""):
    rows = "".join(f'<li><span class="rq-v__who"><b>{role}</b>{code(model)}</span><span class="rq-v__vote"><b>{E(vote)}</b><span class="chip">{sure}</span></span>'
                   f'<p class="rq-text rq-v__why">{E(why)}</p></li>' for role, model, vote, sure, why in r["votes"])
    tallied = {}
    for _, _, vote, _, _ in r["votes"]:
        tallied[vote] = tallied.get(vote, 0) + 1
    meta = ", ".join(f"{E(v)}: {c}" for v, c in sorted(tallied.items(), key=lambda kv: -kv[1]))
    body = f'<ul class="rq-votes">{rows}</ul><p class="rq-note">Votes after the second round, where each member saw the others&#39; first votes. <a class="link" href="#">Council run {code(r["council"])}</a></p>'
    return acc("Council", body, "council", meta, open_, n)


def checked_acc(r, open_=False, n=""):
    return acc("Checked by pi-dispatch", facts(r["checked"], 1), "checked", f'{len(r["checked"])} facts', open_, n)


def request_card(r, id_, open_set=frozenset(), numbered=False, confirm_html="", open_run=True):
    """One request as an operator reads it. `numbered` draws RequestAnatomy's markers."""
    n = {k: v for k, v in zip(["prio", "short", "verdict", "blocks", "rec", "choices", "details", "links", "council", "checked"], range(1, 11))} if numbered else {}
    hid = f"{id_}-h"
    return f"""<section class="card card--ring tone-parked rq" id="{id_}" data-panel aria-labelledby="{hid}">
  {head(r, hid, n)}
  {in_short(r, n.get("short", ""))}
  {strip(r)}
  {verdict(r, n.get("verdict", ""))}
  {blocks(r, n.get("blocks", ""))}
  {recommendation(r, n.get("rec", ""))}
  {choices(r, n.get("choices", ""), id_)}
  {actions(r, open_run)}
  {confirm_html}
  <div class="rq-accs">
    {details_accs(r, open_set, n.get("details", ""))}
    {links_acc(r, "links" in open_set, n.get("links", ""))}
    {council_acc(r, "council" in open_set, n.get("council", ""))}
    {checked_acc(r, "checked" in open_set, n.get("checked", ""))}
  </div>
</section>"""


# ---------------------------------------------------------------- the side column of the Parked page
NOW = [("gh-8d14", "web", "acme/web#520", "how-to", "2 of 3 voted", "40s of 5m")]
SETTLED = [
    ("ok", "done", "gh-3c90", "billing", "acme/billing#261", "budget-raise", "Approve: raise the cap to $4.00", "3 of 3", "resumed 14:58", "gh-b7e0"),
    ("ok", "done", "gh-5a02", "web", "acme/web#498", "convention", "npm test -w admin", "3 of 3", "resumed 14:10", "gh-b511"),
    ("ok", "done", "gh-61c0", "api", "acme/api#150", "how-to", "Use the v2 client", "3 of 3", "resumed 11:42", "gh-a90d"),
    ("idle", "eye", "gh-0c4e", "web", "acme/web#430", "budget-raise", "Would approve; you approved too", "3 of 3", "shadow on web", "gh-a3f1"),
]


def now_card(id_="p-parked-council"):
    rows = "".join(f'<li class="rq-row"><span class="rq-row__t">{line("running", "running", code(j))}{tag(p)}<a class="link" href="#">{t}</a></span>'
                   f'<span class="rq-row__m">{cls}, {v}, {secs}</span><span class="rq-row__a">{btn("Decide now", "ghost")}</span></li>'
                   for j, p, t, cls, v, secs in NOW)
    return card("With the council", f'<ul class="rq-rows">{rows}</ul><p class="rq-note">Decide now takes it from the council: its votes so far stay on the request as advice, and its job stops.</p>',
                sub="1 now", id_=id_)


def settled_card(id_="p-parked-settled"):
    rows = "".join(f'<li class="rq-row"><span class="rq-row__t">{line(tone, glyph, code(j))}{tag(p)}<a class="link" href="#">{t}</a></span>'
                   f'<span class="rq-row__m"><span>{cls}:</span> <b class="rq-text">{E(choice)}</b></span>'
                   f'<span class="rq-row__m">{votes}, {when}, <a class="link code" href="#">{run}</a></span></li>'
                   for tone, glyph, j, p, t, cls, choice, votes, when, run in SETTLED)
    return card("Settled by the council today", f'<ul class="rq-rows">{rows}</ul><p class="rq-note">A settled run resumed as if a person had chosen; a reply on its issue still steers it. Each row links the council&#39;s run, with its votes.</p>',
                sub="4, $0.17", id_=id_)


LADDER = [
    ("edit", "The agent asks", "with a priority, what it blocks, named choices and its recommendation."),
    ("fleet", "The council votes", "when its project has one: 3 members read the request, the project and how you decide, and each votes for one choice."),
    ("parked", "You decide", "only what it could not settle: split, unsure, too little context, flagged, outside its mandate, or on the floor."),
]


def ladder_card(id_="p-parked-how"):
    steps = "".join(f'<li><span class="tile tile--sm tone-{t}">{sm(g)}</span><span><b>{w}</b> {s}</span></li>'
                    for (g, w, s), t in zip(LADDER, ["parked", "running", "attention"]))
    return card("How a request reaches you", f'<ol class="rq-ladder">{steps}</ol><p class="rq-note">Security, money over the declared cap, requests without named choices and flagged requests always come to you.</p>', id_=id_)


SEG = ('<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">Needs you <b>2</b></button>'
       '<button aria-pressed="false">Council <b>1</b></button><button aria-pressed="false">Settled <b>4</b></button></div>')


def parked_page():
    main = (f'<p class="rq-sect"><b>Needs you</b><span>2, most urgent first</span></p>'
            + request_card(A, "p-parked-a", frozenset({"d0"}))
            + request_card(B, "p-parked-b"))
    side = now_card() + settled_card() + ladder_card()
    inner = f'<div class="cols rq-two"><div class="stack">{main}</div><div class="stack">{side}</div></div>'
    return shell_next("Parked", inner, "Parked", sub="What the council could not settle, and what it did", parked=2, tabs_html=section_tabs("Parked views", ["Requests", "With the council", "Settled", "Answer rules"], "Requests"))


# ---------------------------------------------------------------- RequestAnatomy
LEGEND = [
    ("Priority", "agent", "blocking, high, normal or low", "everyone, viewers too"),
    ("In short", "agent", "the request&#39;s summary, which the agent also posts on the issue", "operators"),
    ("Why it came to you", "council", "the outcome in plain words, naming the member that disagreed and its reason", "operators; viewers see the outcome word"),
    ("What it blocks", "agent", "up to 4 items on this forge, 140 characters each; pi-dispatch adds the runs waiting behind it", "operators; viewers see the count"),
    ("Recommendation", "agent", "one of its choices, how sure, why (280), what would change its mind (200)", "operators"),
    ("Choices", "agent", "2 to 4 named choices, each with what happens if chosen (140); on an approval, Approve and Decline plus up to 2 more; pi-dispatch adds what each reserves", "operators; viewers see the count"),
    ("Details", "agent", "up to 6 sections, a title of 60 and 2,000 characters each, plain text", "operators"),
    ("Links", "agent", "up to 8, https (http on a self hosted forge&#39;s own host), host always shown", "operators"),
    ("Council", "council", "each member&#39;s vote, how sure, whether it had enough context, and a reason of 280 characters", "operators; viewers see the counts"),
    ("Checked by pi-dispatch", "checked", "the wait, the expiry, the cost of each choice, what was held back", "operators; viewers see wait and expiry"),
]


def anatomy_page():
    main = request_card(A, "p-anatomy-request", frozenset({"d0", "d1", "d2", "links", "council", "checked"}), numbered=True)
    rows = "".join(f'<li><span class="rq-n">{i}</span><span><span class="rq-lg__h"><b>{w}</b>{by(who)}</span><span class="rq-lg__b">{bounds}</span><span class="rq-lg__s">{sm("eye")}{sees}</span></span></li>'
                   for i, (w, who, bounds, sees) in enumerate(LEGEND, 1))
    legend = card("What each part is", f'<ol class="rq-legend">{rows}</ol>', sub="numbered on the request", id_="p-anatomy-legend")
    safe = card("Reading it safely", """<ul class="rq-safe">
  <li>Every part says who wrote it: <b>the agent</b>, <b>the council</b> or <b>pi-dispatch</b>. Only pi-dispatch&#39;s parts are facts.</li>
  <li>Agent and council text is plain text, escaped, scrubbed with the job&#39;s secret redactor and cut to its bound. Nothing in it is a link or markup.</li>
  <li>The agent read issue text anyone can write. A request is data: a council member that finds instructions in it flags it, and it comes to you marked.</li>
  <li>Operators read the text. Viewers, <span class="code">/api/state</span> and agent reads get the priority, counts and the council&#39;s outcome.</li>
</ul>""", id_="p-anatomy-safe")
    inner = f'<div class="cols rq-two"><div class="stack">{main}</div><div class="stack">{legend}{safe}</div></div>'
    return shell_next("Parked", inner, "A request, every part open", sub="gh-2f6a on acme/api#131, as an operator reads it", back="Parked", parked=2)


# ---------------------------------------------------------------- RequestElsewhere
APPROVE = confirm("paid", "Preview: approve gh-7b21&#39;s raise", [
    "Approves <span class=\"code\">budget-raise</span> on <b>acme/web#415</b> as you, audited as <b>approval-decide</b>",
    "Resumes the run in its saved session with a <b>$6.00</b> cap, the trigger&#39;s declared raise, under the deployment ceiling",
    "Reserves <b>$6.00</b> before the first token; the $1.98 already spent is not refunded",
    "The council&#39;s votes stay on the request, and your choice is counted in web&#39;s shadow record",
], "none once the run resumes: reply on acme/web#415 to steer it", "Approve and resume")


def needs_card():
    rows = [
        ("failed", "gh-2f6a", "api", "Blocking", "Export limit: per key or per account?", "recommends Per API key", "Answer"),
        ("attention", "gh-7b21", "web", "High", "Raise the cap to $6.00", "council split", "Decide"),
    ]
    lis = "".join(f'<li class="rq-need"><span class="chip tone-{t} rq-prio">{sm("attention")}{p}</span>{code(j)}{tag(pr)}'
                  f'<span class="rq-need__t rq-text">{E(title)}</span><span class="rq-need__m">{m}</span><a class="rowpill__act" href="#">{a}</a></li>'
                  for t, j, pr, p, title, m, a in rows)
    body = (f'<div class="bigpair"><a href="#" class="big tone-parked"><span class="big__n"><span class="tri"></span>2</span><span class="big__l">to decide</span></a>'
            f'<a href="#" class="big tone-failed"><span class="big__n"><span class="tri tri--down"></span>3</span><span class="big__l">to fix</span></a></div>'
            f'<ul class="rq-needs">{lis}</ul><p class="rq-note">{sm("fleet")}1 more with the council, 4 settled by it today.</p>')
    return card("Needs you", body, id_="p-elsewhere-needs", sub="on Overview")


def chat_panel():
    msgs = "".join([
        me("why is gh-7b21 waiting?", "15:41"),
        it(f"<p>{code('gh-7b21')}, the fix on acme/web#415, asks to raise its cap from $2.00 to $6.00, priority high. It ran out at 3 of 4 browser jobs, and its request says one more full pass needs about $3.50.</p>"
           + "<p>The council split: risk declined, maintainer approved, cost chose ship what works. So it waits for you. I can draft your decision as a card, which you confirm.</p>",
           "15:41", "$0.004 · 2 tool calls · 3s",
           tool("Read the request", "dispatch_parked", link="gh-7b21", outside=True) + tool("Read the council", "dispatch_run", link="gh-c52a"), secs=2),
    ])
    return card("Fleet chat", f'<ol class="fc-thread">{msgs}</ol>', sub="docked beside any page", id_="p-elsewhere-chat")


def elsewhere_page():
    hero = request_card(B, "p-elsewhere-run", frozenset({"d0"}), confirm_html=APPROVE, open_run=False)
    run = card("Run", facts([("Target", '<a class="link" href="#">acme/web#415</a>'), ("Project", tag("web")), ("Flow", "fix"),
                             ("Host", "mini2, " + venue("podman")), ("Trigger", "4, label pi:fix, gate budget-raise"), ("Council", "web&#39;s, in shadow: 6 of 10"),
                             ("Parked", "15:29 UTC, after 31m"), ("Spent", "$1.98 of $2.00")], 1), id_="p-elsewhere-facts")
    side = needs_card() + chat_panel() + run
    inner = f'<div class="cols rq-two"><div class="stack">{hero}</div><div class="stack">{side}</div></div>'
    return shell_next("Runs", inner, 'Run <span class="rt-id">gh-7b21</span>',
                 sub=f'<span class="rq-meta">{tag("web")}<a href="#">acme/web#415</a>{badge("awaiting")}<span class="faint">parked 15:29 UTC</span></span>',
                 back="Runs", parked=2)


# ---------------------------------------------------------------- ParkedRequestsPhone
def row_card(r, id_):
    return f"""<section class="card rq-mini" id="{id_}" data-panel aria-labelledby="{id_}-h">
  <p class="rq-mini__top">{prio(r["prio"])}{code(r["jid"])}<span class="rq-mini__w">{r["wait"]}</span></p>
  <h2 class="rq-mini__t" id="{id_}-h">{r["title"]}</h2>
  <p class="rq-meta">{tag(r["project"])}<a class="link" href="#">{r["target"]}</a></p>
  <p class="rq-mini__v">{line("attention", "fleet", "Council split: 1 approve, 1 decline, 1 ship what works")}</p>
  <div class="rq-act">{btn("Open the request", "answer", "chev-r", sm=False)}</div>
</section>"""


SEG_PHONE = ('<div class="seg" role="group" aria-label="Show"><button aria-pressed="true">You <b>2</b></button>'
             '<button aria-pressed="false">Council <b>1</b></button><button aria-pressed="false">Settled <b>4</b></button></div>')


def phone_page():
    inner = request_card(A, "p-phone-a") + row_card(B, "p-phone-b")
    return shell_next("Parked", inner, "Parked", sub="What the council could not settle", parked=2, tabs_html=section_tabs("Parked views", ["Requests", "With the council", "Settled", "Answer rules"], "Requests"))


# ---------------------------------------------------------------- CouncilRun
COUNT = [
    ("ok", "done", "Every member answered", "3 of 3, in 2 rounds, 2m 40s"),
    ("ok", "done", "Inside its caps", "$0.053 of $0.30; api today $0.41 of $3.00"),
    ("ok", "done", "Enough context", "all 3 said yes; api has decision notes and 23 earlier decisions, the minimum is 5"),
    ("ok", "done", "No member flagged it", "no instructions found in the request"),
    ("ok", "done", "Not on the floor", "not security, no money, named choices"),
    ("attention", "attention", "All members agree", "2 of 3 chose Per API key; risk chose a person decides"),
    ("attention", "attention", "Inside the mandate", "classed product (0.81); api&#39;s council decides convention, how-to, decided and budget-raise"),
]

OUTCOMES = [
    ("ok", "done", "settled", "Decide mode: every member chose the same choice inside the mandate, with enough context. The run resumes with it, audited as the council."),
    ("idle", "eye", "would-settle", "Shadow mode: the same, but a person decides, and the project counts whether they agreed."),
    ("idle", "flag", "advised", "Advise mode: the votes become the recommendation; a person decides."),
    ("attention", "attention", "split", "Members chose different choices."),
    ("attention", "attention", "unsure", "A member answered unsure."),
    ("attention", "info", "thin-context", "A member had too little context, or the project lacks decision notes or 5 earlier decisions."),
    ("failed", "failed", "flagged", "A member flagged the request, for example for instructions inside it. It comes to you marked."),
    ("attention", "attention", "outside-mandate", "Its class or gate is not in the project&#39;s mandate."),
    ("attention", "shield", "floor", "Security, money over the declared cap, or no named choices."),
    ("attention", "spend", "cap-reached", "Its cap or the project&#39;s daily cap would be passed: it did not start."),
    ("failed", "failed", "failed", "The council job failed, or passed its time limit."),
    ("idle", "parked", "taken-over", "A person decided first; its votes so far stay as advice."),
    ("attention", "rerun", "request-changed", "The request or the project&#39;s council changed while it voted."),
]


def council_page():
    a = A
    req = card("The request it judged", f"""<div class="rq-frame"><p class="rq-lbl">Question{by("agent")}</p><p class="rq-q rq-text">{a["title"]}</p>
  <ul class="rq-keys">{"".join(f'<li>{code(c[0])}<span class="rq-text">{E(c[1])}</span></li>' for c in a["choices"])}</ul></div>
  {facts([("Classed as", "product 0.81, convention 0.12, how-to 0.04, by Jev inside the council&#39;s reserve"),
          ("Request", f'{code(a["jid"])} on acme/api#131, priority blocking')], 1)}""", id_="p-council-request")
    rounds = [("risk", "anthropic/claude-opus-5-5", "A person decides", "A person decides", "sure", "yes", "$0.031"),
              ("maintainer", "openai/gpt-5", "Per API key", "Per API key", "sure", "yes", "$0.018"),
              ("cost", "anthropic/claude-haiku-5-5", "Both", "Per API key", "likely", "yes", "$0.004")]
    vrows = [[(f"<b>{m}</b>", ""), (code(mo), ""), (r1, ""), (f"<b>{r2}</b>" if r1 != r2 else r2, ""), (su, ""), (cx, ""), (c, "")] for m, mo, r1, r2, su, cx, c in rounds]
    vt = table([("Member", ""), ("Model", ""), ("Round 1", ""), ("Round 2", ""), ("Sure", ""), ("Enough context", ""), ("Cost", "")], vrows, caption="Council votes", stack=True)
    reasons = "".join(acc(f"{role}: {E(vote)}", text(why), "council", sure, i == 0) for i, (role, _, vote, sure, why) in enumerate(a["votes"]))
    votes = card("Votes", vt + f'<div class="rq-accs rq-pad">{reasons}</div>', flush=True, sub="round 2 after each saw the others", id_="p-council-votes")
    crow = "".join(f'<li class="rq-c">{line(t, g, w)}<span>{s}</span></li>' for t, g, w, s in COUNT)
    out = banner("attention", "parked", "Sent to a person: outside-mandate, split",
                 "Its votes go to the request as the council&#39;s advice. api&#39;s council is in shadow, so a settled vote would have gone to a person too.", small=True)
    count = card("The count", f'<ul class="rq-cs">{crow}</ul><div class="rq-gap">{out}</div>', sub="worker code, not a model", id_="p-council-count")
    facts_ = card("Run", facts([("Job", code("gh-c41e")), ("For", f'{code("gh-2f6a")}&#39;s request on acme/api#131'), ("Project", "api, council in shadow"), ("Trigger", "7, which asked"),
                                ("Flow", "council, built in"), ("Host", "mini1, " + venue("local")), ("Powers", "read only, no forge token, writes nothing to the forge"),
                                ("Read", "the request and its context: see What it knew"),
                                ("Took", "15:13 to 15:16 UTC, 2m 40s"), ("Cost", "$0.053, reserved $0.30 before its first token")], 1), id_="p-council-run")
    outs = table([("Outcome", ""), ("What it means", "")],
                 [((f"row--{t}" if t in ("attention", "failed") else ""), [(line(t, g, code(w)), "rq-oname"), (s, "")]) for t, g, w, s in OUTCOMES],
                 caption="Council outcomes", stack=True)
    allouts = card("What a council can record", outs + '<p class="rq-note rq-pad">Every outcome but settled sends the request to a person, with the votes as advice.</p>',
                   flush=True, id_="p-council-outcomes")
    knew = card("What it knew", f"""<p class="rq-lbl">About the project{by("checked")}</p>
  <ul class="rq-floor">
    <li>{sm("folder")}<span>AGENTS.md, README.md and docs/ at the run&#39;s base, 4e1a9c2</span></li>
    <li>{sm("parked")}<span>14 standing answers for api, and 23 earlier decisions on api by you or the council</span></li>
    <li>{sm("issue")}<span>acme/api#131, opened by a collaborator; its thread as data</span></li>
  </ul>
  <p class="rq-lbl rq-gap">About you{by("checked")}</p>
  <ul class="rq-floor">
    <li>{sm("edit")}<span>Your decision notes for api, updated 2 Dec</span></li>
    <li>{sm("done")}<span>Your 3 earlier decisions on API limits: each kept the documented behaviour</span></li>
  </ul>
  <blockquote class="rq-quote rq-quote--sm rq-gap">Keep API behaviour stable and documented. Ask me about anything customers pay for. A budget raise under $5 is fine when tests are the reason.</blockquote>
  <p class="rq-note">Your decision notes, as the members read them. Each member then said whether this was enough to decide.</p>""", id_="p-council-knew")
    inner = f'<div class="cols rq-two"><div class="stack">{req}{votes}{count}</div><div class="stack">{knew}{facts_}</div></div>' + allouts
    return shell_next("Runs", inner, 'Run <span class="rt-id">gh-c41e</span>', sub="The council for gh-2f6a&#39;s request on acme/api#131: sent to a person.", back="Runs", parked=2)


# ---------------------------------------------------------------- ProjectCouncil
MEMBERS = [("risk", "anthropic/claude-opus-5-5", "what could go wrong, and what cannot be undone"),
           ("maintainer", "openai/gpt-5", "what the repository and earlier answers already decide"),
           ("cost", "anthropic/claude-haiku-5-5", "what each choice spends")]

FLOOR = ["Security: secrets, credentials, permissions, egress",
         "Money over the trigger&#39;s declared cap, and any gate pi-dispatch cannot enforce",
         "A request without named choices, which a count cannot settle",
         "A request a member flags",
         "Merging and approving, which are never gates (CONST-MERGE-NEVER-AUTOMATIC)"]

MANDATE = [
    (True, "convention", "how this repository does things: commands, names, layout", ""),
    (True, "how-to", "how to do something the docs or code already show", ""),
    (True, "decided", "a question an earlier decision or standing answer already settles", ""),
    (True, "scope", "how much of the issue to do in this run", "added from the fleet chat at 21:40, you confirmed"),
    (False, "product", "what customers get or pay for", ""),
    (True, "budget-raise", "a raise within the trigger&#39;s declared cap", ""),
]


def note_html(note):
    return f'<span class="rq-md__n">{sm("fleet")}{note}</span>' if note else ""


def mandate_card():
    rows = "".join(
        f'<li class="rq-md"><label><input type="checkbox"{" checked" if on else ""}><span><b>{code(cls)}</b><span class="rq-md__d">{d}</span>'
        f'{note_html(note)}</span></label></li>'
        for on, cls, d, note in MANDATE)
    floor = "".join(f'<li class="rq-md rq-md--floor"><span>{sm("shield")}</span><span><b>Never</b><span class="rq-md__d">{x}</span></span></li>' for x in FLOOR[:2])
    body = (f'<ul class="rq-mds">{rows}{floor}</ul>'
            f'<div class="rq-act rq-gap">{btn("Preview changes", "", "eye", sm=False)}<span class="rq-hint">Narrowing applies at once. Widening needs your confirm, here or in the fleet chat.</span></div>')
    return card("What it may decide", body, sub="for api, on every trigger that has not turned it off", id_="p-project-council-mandate")


def project_page():
    mem = "".join(f'<li><b>{r}</b>{code(m)}<span>{w}</span></li>' for r, m, w in MEMBERS)
    f = facts([
        ("Mode", line("idle", "eye", "Shadow: it records what it would settle, and you decide")),
        ("Members", f'<ul class="rq-mem">{mem}</ul>'),
        ("Quorum", "All members choose the same choice"),
        ("Rounds", "2: in the second, each member sees the others&#39; first votes"),
        ("Triggers", "every api trigger; trigger 12 (nightly docs) turns it off"),
        ("Caps", "$0.30 a council, $3.00 a day for api, 5 minutes; past any of them, to you"),
    ], 1)
    p_council = card("Council", f + f'<div class="rq-act rq-gap">{btn("Switch to decide", "danger", "play", sm=False)}<span class="rq-hint">Open: the shadow record meets its bar.</span></div>',
                     id_="p-project-council")
    knows = card("What it knows", f"""<p class="rq-lbl">About api{by("checked")}</p>
  <ul class="rq-floor">
    <li>{sm("folder")}<span>AGENTS.md, README.md and docs/ at each run&#39;s base</span></li>
    <li>{sm("parked")}<span>14 standing answers, and 23 earlier decisions on api by you or the council</span></li>
  </ul>
  <p class="rq-lbl rq-gap">About you{by("checked")}</p>
  <label class="rq-notes"><span class="rq-notes__l">Your decision notes for api</span>
    <textarea class="textarea" rows="3">Keep API behaviour stable and documented. Ask me about anything customers pay for. A budget raise under $5 is fine when tests are the reason.</textarea></label>
  <div class="rq-act">{btn("Save notes", "", "done", sm=False)}{btn("Draft them with the fleet chat", "ghost", "fleet", sm=False)}</div>
  <p class="rq-note">The council reads these notes and your earlier decisions as how you decide. Without notes, or with fewer than 5 earlier decisions on similar requests, a request goes to you as thin-context.</p>""",
                 sub="its context", id_="p-project-council-knows")
    pv = confirm("danger", "Let api&#39;s council decide", [
        "When all 3 members choose the same choice inside the mandate, and each had enough context, the run resumes with that choice and no person.",
        "Audited as <b>the council of api</b>, never as you; the worker posts a fixed comment on the item saying the council settled it, and with which choice.",
        "Security, money over the declared cap, requests without named choices and flagged requests still come to you.",
        "Every settled request stays on Parked for 7 days under Settled today, each with its council run.",
        "It applies to requests asked from now on. Audited as <b>council-decide-on</b>.",
    ], "Back to shadow for api", "Let the council decide")
    p_on = card("Switching to decide", pv, sub="a person only", id_="p-project-council-decide")
    shadow = card("Shadow record", f"""<p class="kpi"><b>9 of 10</b><span>you chose what the council would have</span></p>
  {meterrow("Bar", "10 requests, at least 9 agreed", 1.0, "10", "10", tone="ok")}
  <ul class="rows rq-gap">
    <li class="rowpill tone-attention">{sm("attention")}<span>The miss: {code("gh-6e2c")} on acme/api#122: it would keep v1; you dropped it</span></li>
    <li class="rowpill">{sm("parked")}<span>Sent to you anyway</span><span class="end"><span><b>7</b>: 4 outside the mandate, 2 split, 1 thin context</span></span></li>
    <li class="rowpill">{sm("spend")}<span>Councils in 30 days</span><span class="end"><span><b>17</b>, $0.92</span></span></li>
  </ul>""", id_="p-project-council-shadow")
    widen = confirm("safe", "Add scope to api&#39;s council", [
        "api&#39;s council may then settle questions classed <b>scope</b>: how much of an issue to do in one run.",
        "Applies to requests asked from now on; it is in shadow, so you still decide each one.",
        "Audited as <b>council-mandate</b>, by you, from the fleet chat.",
    ], "Remove scope again", "Add scope")
    chat = "".join([
        me("let the council decide scope questions on api", "21:40"),
        it("<p>That widens what api&#39;s council may decide, so it needs your confirm:</p>" + widen,
           "21:40", "$0.003 · 1 tool call · 2s", tool("Preview the mandate", "dispatch_council_mandate", link="api"), secs=2),
        it(f"<p>{sm('done')} You confirmed: api&#39;s council may now settle scope questions. It is in shadow, so you still decide each one.</p>", "21:40", "audited as council-mandate"),
        me("and stop it deciding budget raises on web", "21:41"),
        it(f"<p>Done: web&#39;s council no longer decides budget raises; they come to you. Narrowing applies at once. {btn('Undo', 'ghost')}</p>",
           "21:41", "$0.002 · 1 tool call · 1s", tool("Narrow the mandate", "dispatch_council_mandate", link="web"), secs=1),
    ])
    p_chat = card("From the fleet chat", f'<ol class="fc-thread">{chat}</ol>', sub="narrow at once, widen on your confirm", id_="p-project-council-chat")
    floor = card("Never decided by a council", '<ul class="rq-floor">' + "".join(f"<li>{sm('shield')}<span>{x}</span></li>" for x in FLOOR) + "</ul>"
                 + '<p class="rq-note">The floor is code: no page, file or tool, the fleet chat included, puts it in a mandate.</p>', id_="p-project-council-floor")
    inner = f'<div class="cols rq-two"><div class="stack">{p_council}{mandate_card()}{knows}{p_on}</div><div class="stack">{shadow}{p_chat}{floor}</div></div>'
    sub = f'<span class="rq-meta">{tag("api")}<span class="muted">acme/api and acme/sdk-js</span></span>'
    return shell_next("Projects", inner, "api", sub=sub, back="Projects", parked=2,
                      tabs_html=section_tabs("Project views", PROJECT_TABS, "Council"))


# ---------------------------------------------------------------- RequestTool
CALL = """request_approval({
  "action": "budget-raise",
  "summary": "Raise this run's cap from $2.00 to $6.00 to finish the browser tests.",
  "priority": "high",
  "blocks": [
    { "ref": "acme/web#415", "why": "The fix is half done: 2 commits on pi/issue-415." }
  ],
  "choices": [
    { "key": "ship-what-works", "label": "Ship what works",
      "effect": "Opens the pull request with the 2 commits and files checkout on its own." }
  ],
  "recommendation": {
    "choice": "approve",
    "sure": "likely",
    "why": "The suite stopped at 3 of 4 browser jobs when the cap ran out.",
    "change": "If checkout is flaky, ship what works and file the flake."
  },
  "details": [
    { "title": "What ran out", "body": "The unit suite passed in 4 minutes. ..." }
  ],
  "links": [
    { "label": "Failing browser job", "url": "https://ci.acme.dev/runs/8812/jobs/4" }
  ]
})"""

RULES = [
    ("priority", "blocking, high, normal or low; normal when left out", "priority is one of blocking, high, normal, low."),
    ("blocks", "up to 4; ref is an issue, pull request or run on this forge; why up to 140", "blocks[1].ref is not an item on this forge."),
    ("choices", "a question: 2 to 4. An approval: up to 2 beside Approve and Decline. Key in lower case and dashes, label up to 40, effect (what happens if chosen) up to 140", "choices[0].key is taken: approve and decline are the gate's own."),
    ("recommendation", "choice names a choice, or approve or decline; sure is sure, likely or unsure; why 280, change 200", "recommendation.choice names no choice."),
    ("details", "up to 6; title up to 60, body up to 2,000, plain text", "details[3].body is longer than 2,000 characters."),
    ("links", "up to 8; https, or http on a self hosted forge&#39;s own host; no user or password in it; label up to 60", "links[0] is not https."),
]

WHERE = [
    ("Priority", "yes", "yes", "yes", "no"),
    ("Blocks, choices, details, links", "yes", "their counts", "their counts", "no"),
    ("Recommendation", "yes", "that there is one", "the choice&#39;s key", "no"),
    ("Council votes and reasons", "yes", "outcome and counts", "outcome and counts", "a fixed line when it settles"),
    ("Summary", "yes, as In short", "no", "no", "posted by the agent, as today"),
]


def tool_page():
    send = card("What the agent sends", f'<pre class="rq-pre">{E(CALL)}</pre><p class="rq-note">{code("await_human_input")} takes the same fields beside its key, cue and options. Every field is optional: a call without them parks as today.</p>',
                sub="one call, then the run ends", id_="p-tool-call")
    rules = table([("Field", ""), ("Bounds", ""), ("What the agent reads when it is wrong", "")],
                  [[(code(f), ""), (b, ""), (f'<span class="rq-text">{E(s)}</span>', "")] for f, b, s in RULES], caption="Request field bounds", stack=True)
    back = card("What it gets back", rules + '<p class="rq-note rq-pad">A call that breaks any bound is refused whole, with every broken bound named, and the run can call again. Nothing parks until a call passes. Then the worker scrubs every text with the job&#39;s secret redactor and keeps it in the request&#39;s private state, never in the run record.</p>',
                flush=True, id_="p-tool-back")
    wt = table([("Part", ""), ("Operators", ""), ("Viewers", ""), ("/api/state, agent reads", ""), ("The forge", "")],
               [[(p, ""), (o, ""), (v, ""), (a, ""), (f, "")] for p, o, v, a, f in WHERE], caption="Where each part goes", stack=True)
    where = card("Where each part goes", wt, flush=True, id_="p-tool-where")
    desc = card("The tool&#39;s description, as the agent reads it", '<blockquote class="rq-quote">Ask a person to decide on a declared action. Write the summary so it explains the request on its own. Say how urgent it is in priority and what it holds up in blocks, give each choice what happens if it is chosen in effect, and say which answer you recommend in recommendation, how sure you are and what would change your mind. Put longer explanations in details and sources in links. Every field is optional. A call that breaks a bound is refused with every broken bound named, nothing waits, and you can call again. First post the summary on the issue. Call this tool alone; the run ends and resumes with the decision as this tool&#39;s result. Approve and decline are the person&#39;s own answers. A person picks a named choice with /choose and its key, so name each choice&#39;s key in the summary you post. A named choice comes back as decision question with the text Chosen: &lt;key&gt; (&lt;label&gt;), and approves nothing. External actions remain advisory to your skill.</blockquote>',
                id_="p-tool-desc")
    inner = f'<div class="cols rq-two"><div class="stack">{send}</div><div class="stack">{desc}</div></div><div class="stack">{back}{where}</div>'
    return shell_next("Parked", inner, "How an agent writes a request", sub="request_approval and await_human_input, with the fields #1238 adds", back="Parked", parked=2)


# ---------------------------------------------------------------- RequestStates
def state(title, tone, glyph, body, id_):
    return (f'<section class="card rq-state" id="{id_}" data-panel aria-labelledby="{id_}-h"><p class="rq-state__h">'
            f'<span class="tile tile--sm tone-{tone}">{sm(glyph)}</span><b id="{id_}-h">{title}</b></p>{body}</section>')


def mini(jid, project, target, p, title):
    return (f'<p class="rq-mini__top">{prio(p)}{code(jid)}<span class="rq-mini__w">{tag(project)}{target}</span></p>'
            f'<p class="rq-mini__t">{title}</p>')


STATE_LIST = [
    ("With the council", "running", "running",
     mini("gh-8d14", "web", "acme/web#520", "normal", "Which date format do exports use?")
     + f'<p class="rq-sline">{line("running", "running", "2 of 3 voted, 40s of 5m")}</p>'
     + f'<div class="rq-act">{btn("Decide now", "ghost", "parked")}</div><p class="rq-note">Its job stops; the votes so far stay as advice.</p>'),
    ("Settled by the council", "ok", "done",
     mini("gh-3c90", "billing", "acme/billing#261", "high", "Raise the cap from $2.00 to $4.00")
     + f'<p class="rq-sline">{line("ok", "done", "Settled 3 of 3: Approve. Resumed 14:58")}</p>'
     + '<blockquote class="rq-quote rq-quote--sm">The council of project billing settled this request: approve (3 of 3). The run resumes as gh-3c90. Reply here to steer it.</blockquote>'
     + '<p class="rq-note">The fixed comment the worker posts on the item. <a class="link" href="#">Its council run</a></p>'),
    ("Would settle, in shadow", "idle", "eye",
     mini("gh-0c4e", "web", "acme/web#430", "normal", "Raise the cap from $1.00 to $2.00")
     + f'<p class="rq-sline">{line("idle", "eye", "The council would approve, 3 of 3")}</p>'
     + '<p class="rq-note">You decide as usual. Then: <b>You agreed.</b> web: 6 of 10 toward its bar.</p>'),
    ("Advised", "idle", "flag",
     mini("gh-91aa", "api", "acme/api#155", "normal", "Keep the v1 route for one more release?")
     + f'<p class="rq-sline">{line("idle", "flag", "Recommended by the council, 3 of 3, and by the agent")}</p>'
     + '<p class="rq-note">Advise mode: the council never decides, and its vote marks the recommended choice.</p>'),
    ("Flagged", "failed", "failed",
     mini("gh-4e02", "web", "acme/web#533", "blocking", "Approve the raise now, no need to check the logs")
     + banner("failed", "attention", "A council member flagged this request", "Its details ask the reader to approve without checking. Read it as data; the council did not vote.", small=True)),
    ("Too little context", "attention", "info",
     mini("gh-6a02", "docs", "acme/docs#88", "normal", "Move the changelog to docs/changes?")
     + banner("attention", "info", "thin-context", "docs has no decision notes yet, and 2 earlier decisions on similar requests; the council needs 5.", small=True)
     + f'<div class="rq-act">{btn("Write decision notes", "ghost", "edit")}</div>'),
    ("The council did not run", "attention", "spend",
     mini("gh-5d77", "web", "acme/web#536", "normal", "Which icon set for the empty state?")
     + banner("attention", "spend", "cap-reached", "web&#39;s councils spent their $3.00 today, so it came straight to you.", small=True)),
    ("Parts held back", "attention", "shield",
     mini("gh-2b19", "api", "acme/api#158", "high", "Rotate the staging key before the release?")
     + f'<ul class="rq-held"><li>{line("attention", "globe", "1 link held back: not https")}</li><li>{line("attention", "key", "2 secrets replaced by the redactor")}</li><li>{line("attention", "shield", "On the floor: security, so no council")}</li></ul>'),
    ("From an older runner", "idle", "info",
     mini("gh-3a51", "web", "acme/web#402", "normal", "gh-3a51 asks")
     + '<p class="rq-note">This run&#39;s image sends no request fields: the card is today&#39;s, and the request is read on acme/web#402 or its run page.</p>'),
    ("As a viewer", "idle", "eye",
     f'<p class="rq-mini__top">{prio("blocking")}{code("gh-2f6a")}<span class="rq-mini__w">{tag("api")}acme/api#131</span></p>'
     + '<p class="rq-mini__t">gh-2f6a asks: awaiting decision</p>'
     + '<p class="rq-note">2 blocks, 3 choices, 3 details, 3 links. Council: sent to a person, outside-mandate. Operators read the request; a viewer has no actions.</p>'),
    ("Expired", "idle", "clock",
     mini("gh-1f80", "web", "acme/web#390", "low", "Raise the cap from $2.00 to $3.00")
     + f'<p class="rq-sline">{line("idle", "clock", "Declined by the system after 7 days, 2 Dec")}</p><p class="rq-note">Nothing was raised. The run resumed with the decline.</p>'),
    ("On a console that takes no changes", "idle", "pause",
     mini("gh-7b21", "web", "acme/web#415", "high", "Raise this run&#39;s cap from $2.00 to $6.00")
     + '<p class="rq-note">The whole request reads as on any console. The choices have no form: this console takes no changes.</p>'),
]


def states_page():
    cells = "".join(state(t, tone, g, body, f"p-state-{i}") for i, (t, tone, g, body) in enumerate(STATE_LIST, 1))
    return shell_next("Parked", f'<div class="rq-grid">{cells}</div>', "Request states", sub="Every state a request can be in, as its card shows it", back="Parked", parked=2)


# ---------------------------------------------------------------- style
CSS = COMMON_CSS + """
.rt-id { font-family: var(--font-mono); font-weight: 700; letter-spacing: -0.04em; }
.section-tabs { margin-bottom: var(--space-4); }
.rq-two { grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); }
.rq { display: grid; gap: var(--space-4); }
.rq-head { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 12px; align-items: start; }
.rq-head h2 { font-size: 19px; line-height: 26px; font-weight: 650; letter-spacing: -0.01em; overflow-wrap: anywhere; }
.rq-head__end { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.rq-kicker { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 2px; font-size: 12px; color: var(--ink-muted); }
.rq-kicker .code { font-weight: 700; color: var(--ink); }
.rq-meta { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; color: var(--ink-muted); }
.rq-strip { display: flex; align-items: center; gap: 6px 16px; flex-wrap: wrap; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 12.5px; color: var(--ink-muted); }
.rq-strip b { color: var(--ink); }
.rq-by { display: inline-flex; align-items: center; gap: 4px; font-size: 11.5px; font-weight: 650; white-space: nowrap; }
.rq-by .ic { width: 12px; height: 12px; }
.rq-by--agent { color: var(--parked-ink); }
.rq-by--council { color: var(--running-ink); }
.rq-by--checked { color: var(--ok-ink); }
.rq-lbl { display: flex; align-items: center; gap: 8px; width: 100%; margin-bottom: 6px; padding: 0; font-size: 12px; font-weight: 700; color: var(--ink-muted); }
.rq-lbl .rq-by, .rq-rec__h .rq-by, .rq-acc > summary .rq-by { margin-left: auto; }
.rq-blocks ul { display: grid; gap: 6px; }
.rq-blocks li { display: grid; grid-template-columns: 16px auto minmax(0, 1fr); gap: 8px; align-items: start; font-size: 13px; line-height: 19px; }
.rq-blocks li .ic { margin-top: 2px; color: var(--ink-muted); }
.rq-rec { display: grid; gap: 6px; padding: 12px 14px; border-radius: var(--radius-md); background: var(--parked-tint); font-size: 13.5px; line-height: 20px; }
.rq-rec__h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rq-rec__t { display: inline-flex; align-items: flex-start; gap: 8px; min-width: 0; }
.rq-rec__t > .ic { flex: none; margin-top: 3px; color: var(--parked-ink); }
.rq-rec__c { color: var(--ink-muted); font-size: 13px; }
.rq-rec__c b { color: var(--ink); }
.rq-choices { display: grid; gap: 6px; margin: 0; padding: 0; border: 0; min-width: 0; }
.rq-ch { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 6px 10px; align-items: center; padding: 10px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 14px; line-height: 20px; cursor: pointer; }
.rq-ch:has(input:checked) { border-color: var(--parked); background: var(--parked-tint); }
.rq-ch input[type=radio] { margin: 0; width: 16px; height: 16px; accent-color: var(--parked); }
.rq-ch__l { font-weight: 600; overflow-wrap: anywhere; }
.rq-ch__m { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; justify-content: flex-end; }
.rq-ch__x { grid-column: 2 / -1; display: none; }
.rq-ch:has(input:checked) .rq-ch__x, .rq-ch--own .rq-ch__x { display: block; }
.rq-ch--own:not(:has(input:checked)) .rq-ch__x { display: none; }
.rq-ch__x .input, .rq-ch__x .textarea { width: 100%; }
.rq-short { padding: 12px 14px; border-radius: var(--radius-md); border: 1px solid var(--line); font-size: 14px; line-height: 21px; }
.rq-short .rq-lbl { margin-bottom: 4px; }
.rq-ch__e { display: block; margin-top: 2px; font-size: 12.5px; line-height: 18px; font-weight: 400; color: var(--ink-muted); }
.rq-cost { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 650; color: var(--ok-ink); white-space: nowrap; }
.rq-mds { display: grid; gap: 6px; }
.rq-md label, .rq-md--floor { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; padding: 9px 12px; border: 1px solid var(--line); border-radius: var(--radius-md); font-size: 13px; line-height: 19px; }
.rq-md label { cursor: pointer; }
.rq-md input { margin: 2px 0 0; width: 16px; height: 16px; accent-color: var(--running); }
.rq-md label > span, .rq-md--floor > span:last-child { display: grid; gap: 2px; }
.rq-md--floor { background: var(--surface-2); border-style: dashed; color: var(--ink-muted); }
.rq-md--floor .ic { margin-top: 2px; }
.rq-md__d { color: var(--ink-muted); }
.rq-md__n { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 650; color: var(--running-ink); }
.rq-notes { display: grid; gap: 6px; margin-bottom: 10px; font-size: 13px; font-weight: 650; }
.rq-notes .textarea { width: 100%; font-weight: 400; }
.rq-tally { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; font-weight: 650; color: var(--running-ink); white-space: nowrap; }
.rq-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.rq-hint { font-size: 12px; color: var(--ink-muted); }
.rq-accs { display: grid; border: 1px solid var(--line); border-radius: var(--radius-md); overflow: hidden; }
.rq-pad { margin: 0 var(--space-5) var(--space-4); }
.rq-acc + .rq-acc { border-top: 1px solid var(--line); }
.rq-acc > summary { display: flex; align-items: center; gap: 8px; padding: 11px 12px; cursor: pointer; list-style: none; font-size: 13.5px; font-weight: 650; }
.rq-acc > summary::-webkit-details-marker { display: none; }
.rq-acc > summary:hover { background: var(--surface-2); }
.rq-acc > summary > .ic:first-child { flex: none; color: var(--ink-muted); transform: rotate(-90deg); transition: transform .15s; }
.rq-acc[open] > summary > .ic:first-child { transform: none; }
.rq-acc__t { min-width: 0; overflow-wrap: anywhere; }
.rq-acc__m { min-width: 0; font-size: 12px; font-weight: 500; color: var(--ink-muted); overflow-wrap: anywhere; }
.rq-acc__b { display: grid; gap: 8px; padding: 0 12px 14px 34px; font-size: 13.5px; line-height: 21px; }
.rq-cnt { display: inline-grid; place-items: center; min-width: 20px; height: 20px; margin-left: 4px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 11.5px; }
.rq-text { white-space: pre-wrap; overflow-wrap: anywhere; }
.rq-note { font-size: 12.5px; line-height: 18px; color: var(--ink-muted); }
.rq-note .ic { vertical-align: -2px; margin-right: 4px; }
.rq-links { display: grid; gap: 8px; }
.rq-links li { display: grid; grid-template-columns: 16px minmax(0, 1fr); gap: 8px; align-items: start; }
.rq-links li .ic { margin-top: 3px; color: var(--ink-muted); }
.rq-links li > span { display: grid; min-width: 0; }
.rq-link__h { font-family: var(--font-mono); font-size: 12px; line-height: 17px; color: var(--ink-muted); overflow-wrap: anywhere; }
.rq-link__h b { color: var(--ink); font-weight: 700; }
.rq-votes { display: grid; gap: 10px; }
.rq-votes li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.rq-v__who { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.rq-v__vote { display: flex; align-items: center; gap: 6px; }
.rq-v__why { grid-column: 1 / -1; font-size: 13px; color: var(--ink-muted); }
.banner__t .rq-n { margin-right: 8px; vertical-align: 1px; }
.rq-lg__h { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.card > ul + .rq-note, .card > ol + .rq-note, .card > pre + .rq-note, .card > .tbl-wrap + .rq-note, .card > table + .rq-note, .rq-pad.rq-note { margin-top: 10px; }
#p-tool-back td:first-child, #p-tool-where td:first-child { white-space: nowrap; }
.rq-n { display: inline-grid; place-items: center; flex: none; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: var(--surface); font-size: 11px; font-weight: 800; }
.rq-sect { display: flex; align-items: baseline; gap: 8px; margin: 0 4px; font-size: 13px; }
.rq-sect span { color: var(--ink-muted); font-size: 12px; }
.rq-rows { display: grid; gap: 8px; }
.rq-row { display: grid; gap: 4px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rq-row__t { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.rq-row__m { color: var(--ink-muted); font-size: 12.5px; overflow-wrap: anywhere; }
.rq-row__m b { color: var(--ink); }
.rq-row__a { margin-top: 2px; }
.rq-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.rq-st .ic { margin-top: 2px; flex: none; }
.rq-st > span { min-width: 0; overflow-wrap: anywhere; }
.rq-ladder { display: grid; gap: 10px; counter-reset: none; }
.rq-ladder li { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 19px; }
.rq-legend { display: grid; gap: 10px; }
.rq-legend li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 19px; }
.rq-legend li > span:last-child { display: grid; gap: 2px; }
.rq-legend li b { display: inline-flex; align-items: center; gap: 8px; margin-right: 8px; }
.rq-legend .rq-by { justify-self: start; }
.rq-lg__b { color: var(--ink-muted); }
.rq-lg__s { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; color: var(--ink-faint); }
.rq-safe, .rq-floor { display: grid; gap: 8px; font-size: 13px; line-height: 19px; }
.rq-safe li { padding-left: 14px; position: relative; }
.rq-safe li::before { content: ""; position: absolute; left: 2px; top: 8px; width: 5px; height: 5px; border-radius: 50%; background: var(--ink-faint); }
.rq-floor li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; }
.rq-floor .ic { margin-top: 2px; color: var(--ink-muted); }
.rq-needs { display: grid; gap: 6px; margin-top: var(--space-3); }
.rq-need { display: grid; grid-template-columns: auto auto auto minmax(0, 1fr) auto; gap: 4px 8px; align-items: center; padding: 8px 6px 8px 10px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; }
.rq-need__t { grid-column: 1 / 5; font-weight: 600; }
.rq-need__m { grid-column: 1 / 5; font-size: 12px; color: var(--ink-muted); }
.rq-need .rowpill__act { grid-column: 5; grid-row: 1 / span 3; }
.rq-prio { height: 22px; padding: 0 8px; font-size: 11.5px; }
.rq-mini { display: grid; gap: 10px; }
.rq-mini__top { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 13px; }
.rq-mini__w { display: inline-flex; align-items: center; gap: 6px; margin-left: auto; font-size: 12px; color: var(--ink-muted); }
.rq-mini__t { font-size: 15px; line-height: 21px; font-weight: 650; overflow-wrap: anywhere; }
.rq-frame { display: grid; gap: 8px; padding: 12px 14px; margin-bottom: var(--space-3); border: 1px dashed var(--line-strong); border-radius: var(--radius-md); }
.rq-q { font-size: 17px; line-height: 24px; font-weight: 650; }
.rq-keys { display: grid; gap: 4px; font-size: 13px; }
.rq-keys li { display: grid; grid-template-columns: minmax(0, 120px) minmax(0, 1fr); gap: 8px; }
.rq-cs { display: grid; gap: 6px; }
.rq-c { display: grid; grid-template-columns: minmax(0, 210px) minmax(0, 1fr); gap: 4px 12px; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.rq-gap { margin-top: 12px; }
#p-project-council-shadow .rowpill { flex-wrap: wrap; height: auto; min-height: 36px; }
#p-project-council-shadow .rowpill .end, #p-project-council-shadow .rowpill .end span { white-space: normal; min-width: 0; }
.rq-oname { white-space: nowrap; }
.rq-mem { display: grid; gap: 6px; }
.rq-mem li { display: grid; grid-template-columns: 84px minmax(0, 1fr); gap: 2px 8px; }
.rq-mem li span { grid-column: 2; font-size: 12.5px; color: var(--ink-muted); }
.rq-pre { margin: 0; padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12px; line-height: 18px; white-space: pre; overflow-x: auto; }
.rq-quote { padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13.5px; line-height: 21px; }
.rq-quote--sm { font-size: 12.5px; line-height: 19px; padding: 10px 12px; }
.rq-grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; }
.rq-state { display: grid; gap: 10px; }
.rq-state__h { display: flex; align-items: center; gap: 8px; font-size: 14px; }
.rq-sline { font-size: 13px; }
.rq-held { display: grid; gap: 6px; font-size: 13px; }
#p-anatomy-request .rq-lbl .rq-n, #p-anatomy-request .rq-rec__h .rq-n { margin-right: 2px; }
.rq .fact, #p-council-run .fact, #p-project-council .fact, #p-elsewhere-facts .fact { grid-template-columns: 130px minmax(0, 1fr); }
.rq .code, #p-council-run .code, #p-project-council .code, .confirm__list .code { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 1100px) { .rq-two { grid-template-columns: minmax(0, 1fr); } .rq-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .section-tabs { flex-wrap: nowrap; overflow-x: auto; }
  .rq-head { grid-template-columns: auto minmax(0, 1fr); }
  .rq-head__end { grid-column: 1 / -1; justify-content: flex-start; }
  .rq-head h2 { font-size: 17px; line-height: 24px; }
  .rq-ch { grid-template-columns: 18px minmax(0, 1fr); }
  .rq-ch__m { grid-column: 2; justify-content: flex-start; }
  .rq-ch__m:empty { display: none; }
  .rq-acc__b { padding-left: 12px; }
  .rq-acc > summary { flex-wrap: wrap; }
  .rq-acc__m { order: 5; flex-basis: 100%; padding-left: 22px; }
  .rq-blocks li { grid-template-columns: 16px minmax(0, 1fr); }
  .rq-blocks li .rq-text { grid-column: 2; }
  .rq-c { grid-template-columns: minmax(0, 1fr); }
  .rq-grid { grid-template-columns: minmax(0, 1fr); }
  .rq-oname { white-space: normal; }
  .rq .fact, #p-council-run .fact, #p-project-council .fact, #p-elsewhere-facts .fact { grid-template-columns: minmax(0, 1fr); }
  .rq-need { grid-template-columns: auto auto minmax(0, 1fr) auto; }
  .rq-need__t, .rq-need__m { grid-column: 1 / 4; }
  .rq-need .rowpill__act { grid-column: 4; }
  #p-council-votes .tbl--stack tr, #p-council-outcomes .tbl--stack tr, #p-tool-back .tbl--stack tr, #p-tool-where .tbl--stack tr { grid-template-columns: minmax(0, 1fr); }
  #p-council-votes .tbl--stack td[data-l]::before, #p-council-outcomes .tbl--stack td[data-l]::before, #p-tool-back .tbl--stack td[data-l]::before, #p-tool-where .tbl--stack td[data-l]::before { display: block; margin-bottom: 2px; }
}
"""

CHAT_CSS = FC_CSS

# ---------------------------------------------------------------- READMEs
def planned(issues, what):
    return f"**Planned:** {issues} builds {what}. Decided on #1232, 5 Dec."


README = {
"ParkedRequests": f"""The Parked page with richer requests and a council (#1232): what needs you, what the council has now, and what it settled today.

{planned("#1239", "the request card, and #1240 the council's rows")}

**How a person uses it.**
- **Needs you** lists the requests the council could not settle, most urgent first. Each card reads top to bottom: who asks, the priority and the wait; **In short**, the agent's own summary; what pi-dispatch checked (the wait, what waits behind it, what answering reserves); **why it came to you**, in plain words, naming the member that disagreed and its reason; what it blocks; the recommendation and what would change its mind; the choices, each with what happens if chosen, the recommended one picked and the council's tally on each; then Details, Links, Council and Checked by pi-dispatch as accordions.
- The person picks a choice (or writes their own answer, or for an approval asks a question back) and previews it. Nothing is sent until they confirm, as today.
- **With the council** lists requests it is voting on now. **Decide now** takes one from the council: its job stops and its votes so far stay as advice.
- **Settled by the council today** lists what it settled, each with its choice, the vote and its council run. In shadow, a row says what it would have settled and whether the person agreed.
- **How a request reaches you**: the agent asks, the council votes with its context about the project and you, and you decide what is left.

**Panels.** `p-parked-a`, `p-parked-b`, `p-parked-council`, `p-parked-settled`, `p-parked-how`.

**The server provides.** The parked rows as today; for each request with fields, its summary, priority, blocks, choices and their effects, recommendation, details and links from the request's private state (operators only); the council's outcome, tallies, votes and run id; the worker's own facts (wait, expiry, what each choice reserves, runs queued on the same target, what was held back).

**Who sees what.** Operators read every part (decided 5 Dec: amends REQ-CONSOLE-SECURITY (l)). Viewers see the priority, the counts and the council's outcome, never the text, and have no actions. `/api/state` and agent reads carry the same as a viewer.

**Why it works this way.**
- Every part says who wrote it: the agent, the council or pi-dispatch. Only pi-dispatch's parts are facts; the rest is a claim to weigh.
- In short and each choice's effect make a request explain itself, so a person can decide without opening the run.
- The recommended choice is picked so the common case is one preview and one confirm.
- The council is a filter, not a judge of last resort: anything it cannot agree on comes to a person with its votes attached.

**Fixture note.** gh-2f6a, acme/api#131, triage on mini1 and trigger 7 come from the fixture. The request's fields, gh-7b21's request, the councils and every count are sample data.
""",
"RequestAnatomy": f"""One request with every part open and numbered (#1232): who writes each part, its bounds, and who sees it.

{planned("#1239", "it")}

**How a person uses it.** It is the reference for the request card. The numbers match the legend: 1 priority, 2 in short, 3 why it came to you, 4 what it blocks, 5 the recommendation, 6 the choices, 7 details, 8 links, 9 the council's votes, 10 what pi-dispatch checked.

**Panels.** `p-anatomy-request`, `p-anatomy-legend`, `p-anatomy-safe`.

**The server provides.** As ParkedRequests.

**Who sees what.** As ParkedRequests: the legend's last line says it per part.

**Why it works this way.**
- Details are accordions so a long request stays one screen: the decision sits above them, and the evidence is one click down.
- Links show their host beside the label, so a label cannot hide where it goes. The console never fetches a link.
- Agent text is plain text: no markup, no links inside it. Links go in links, where they are checked.

**Fixture note.** As ParkedRequests.
""",
"RequestElsewhere": f"""The same request on the run page, on Overview's Needs you and in the fleet chat (#1232).

{planned("#1239", "the run page and Overview")}

**How a person uses it.**
- **The run page** draws the request as the Parked page does, with the preview open under the choices: approving gh-7b21's raise says what it approves, the cap it resumes with, what it reserves, and that the decision counts in web's shadow record.
- **Overview's Needs you** lists each request with its priority, a short title and either the agent's recommendation or the council's outcome, most urgent first, with one action each.
- **The fleet chat** reads the request and the council when asked why a run waits. The request's words reach it marked as text from the run (the mark on its tool row), and a decision needs a person's confirm: it can draft one as a card, which the person confirms (#1292).

**Panels.** `p-elsewhere-run`, `p-elsewhere-needs`, `p-elsewhere-chat`, `p-elsewhere-facts`.

**The server provides.** As ParkedRequests, and on Overview the requests in priority order.

**Who sees what.** Operators as on ParkedRequests. On Overview a viewer sees the priority and the counts in place of the title.

**Why it works this way.** A person meets a request wherever they are; each place shows the same parts in the same order, so nothing is learned twice.

**Fixture note.** gh-7b21, acme/web#415, trigger 4 and every number are sample data.
""",
"ParkedRequestsPhone": f"""The Parked page at 390px (#1232): the most urgent request in full, and the next one as a row.

{planned("#1239", "it")}

**How a person uses it.** The first card is the whole request, stacked: priority and wait, In short, why it came to you, what it blocks, the recommendation, the choices as full-width rows with their effects and the recommended one picked, and the accordions closed. **Open the request** opens the next one. The tabs switch between Requests, With the council, Settled and Answer rules.

**Panels.** `p-phone-a`, `p-phone-b`.

**The server provides.** As ParkedRequests.

**Who sees what.** As ParkedRequests.

**Fixture note.** As ParkedRequests.
""",
"CouncilRun": f"""A council's run page (#1232): the request it judged, what it knew, its members' votes and reasons, and the count worker code makes.

{planned("#1240", "it")}

**How a person uses it.**
- **The request it judged**: the question and its choices, as the agent wrote them, and how the council classed it.
- **What it knew**: about the project (its docs at the run's base, standing answers, earlier decisions, who opened the issue) and about the person who decides (their decision notes and earlier choices on similar requests).
- **Votes**: each member's model, its vote in each round, how sure it was, whether it had enough context, and what it cost; each reason is an accordion.
- **The count**: each condition, decided by worker code, never a model: every member answered, inside its caps, enough context, not flagged, not on the floor, all agree, inside the mandate. Here two fail, so it went to a person.
- **What a council can record**: every outcome with its reason word.

**Panels.** `p-council-request`, `p-council-votes`, `p-council-count`, `p-council-knew`, `p-council-run`, `p-council-outcomes`.

**The server provides.** The council job's record: its request, what it read, members, votes per round, sureness, context answers, costs, the count's conditions and the outcome word.

**Who sees what.** Operators read the request, the decision notes and the reasons. Viewers see the members, votes as choice keys, the count and the outcome.

**Why it works this way.**
- A council may settle only with good enough context about the person and the project (decided 5 Dec): each member says whether it had enough, and the project needs decision notes and 5 earlier decisions on similar requests. Otherwise the outcome is thin-context.
- The council is one job of the trigger that asked: a stage of a run its gate already admitted, as #834's merge review is. It is read only, holds no forge token and writes nothing to the forge; its one output is the votes.
- Its cap is reserved before its first token (CONST-BUDGET-BEFORE-TOKENS). A council that would pass its cap or the project's daily cap does not start.
- Members use different models, so one model's blind spot does not decide alone. A second round lets a member change its vote after seeing the others' reasons.
- The request comes from an agent that read issue text (CONST-ISSUE-TEXT-IS-DATA): members read it as data, and one that finds instructions in it flags it.

**Fixture note.** gh-c41e, its members, votes, costs, classification and the decision notes are sample data.
""",
"ProjectCouncil": f"""A project's council (#1232): what it may decide, what it knows about the project and the person, the shadow record, the floor, and switching to decide.

{planned("#1242", "the settings, the mandate and the decision notes, and #1241 switching to decide")}

**How a person uses it.**
- **Council**: the mode, the three members and what each looks for, the quorum (all), the rounds, which triggers use it, and its caps.
- **What it may decide**: the mandate, per project (decided 5 Dec). Each class or gate is a checkbox; the floor shows as locked rows. **Preview changes** shows the diff: narrowing applies at once, widening needs a person's confirm.
- **What it knows**: the project's sources, and the person's **decision notes**, which the council reads as how they decide. **Draft them with the fleet chat** has the chat write a draft the person edits and saves. Without notes, or with fewer than 5 earlier decisions on similar requests, a request goes to the person as thin-context.
- **From the fleet chat**: the chat may change the mandate (decided 5 Dec). Widening shows the same preview in the chat for the person to confirm; narrowing applies at once, with Undo.
- **Shadow record**: how often the person chose what the council would have, against the bar (decided 5 Dec: 10 requests, at least 9 agreed), the miss, what it sent on anyway, and what councils cost.
- **Switching to decide**: a danger preview, open only once the bar is met. **Back to shadow** is its undo.
- **Never decided by a council**: the floor, which no page, file or tool widens.

**Panels.** `p-project-council`, `p-project-council-mandate`, `p-project-council-knows`, `p-project-council-decide`, `p-project-council-shadow`, `p-project-council-chat`, `p-project-council-floor`.

**The server provides.** The project's council settings, its decision notes, the counts of standing answers and earlier decisions, the shadow record (would-settle, agreed, misses, sent on, cost), and each preview's diff and ticket.

**Who sees what.** Operators change the mandate, the notes and the mode. Viewers read the council, the record and the floor, not the notes. The fleet chat narrows unattended and widens only on a person's confirm (its action marks, REQ-FLEET-CHAT).

**Why it works this way.**
- What a council may decide depends on the project, so it is the project's setting, not each trigger's. A trigger can still turn the council off for its own runs.
- Narrowing only sends more to a person, so it needs no confirm. Widening lets a model decide more alone, so a person confirms it, wherever it is asked.
- Settling with no person is a new door: CONST-TRIGGER-AUTHOR-GATE admits a console decision only on an operator's confirm, and OQ-051 is open. #1241 amends the first with a council clause and closes the second for councils by the measured rate the shadow record gives.
- A count settles only named choices, so a free text question always goes to the answer rule or a person.

**Fixture note.** api and its triggers come from the fixture. The council, the mandate, the decision notes, the record and gh-6e2c's miss are sample data.
""",
"RequestTool": f"""How an agent writes a request (#1232): the fields `request_approval` and `await_human_input` gain, the bounds and refusals, and where each part goes.

**Built:** by #1238: the runner judges a call (`image/runner/src/request-fields.mjs`, over the shared contract `worker/src/request-contract.mjs`), and the worker scrubs the fields and keeps them in the request's private state. The cards that draw them are #1239's. Decided on #1232, 5 Dec.

**How a person uses it.** It is the contract a flow or skill author reads. **What the agent sends** is one call with every field. **What it gets back** lists each bound and the sentence the agent reads when it breaks one. **Where each part goes** says which reader sees which part.

**Panels.** `p-tool-call`, `p-tool-desc`, `p-tool-back`, `p-tool-where`.

**The server provides.** Nothing new on a page: the runner validates the call, the worker scrubs and keeps the fields in the request's private state.

**Why it works this way.**
- The summary now explains the request on its own, and each choice says what it does: the person reads both on the card (decided 5 Dec).
- Every field is optional, so a flow that sends none parks as today, and an older runner's request draws today's card.
- A call that breaks a bound is refused whole, with every broken bound named (fail loudly), and the run can call again; a field dropped silently would hide part of what the agent meant.
- The fields live in private state bound to the request, never in the run record, which holds no free text by construction (INT-RUN-HISTORY-FILE-CONTRACT).
- An approval's own choices stay Approve and Decline, with the host's authority. An extra choice resumes with that choice and no authority, as a question does (REQ-APPROVAL-GATES).

**Fixture note.** The call and the refusal sentences are sample data.
""",
"RequestStates": f"""Every state a request can be in (#1232), as its card shows it.

{planned("#1239", "the request states, #1240 the council's and #1241 settled")}

**The states.** With the council (Decide now takes it), settled by the council (with the fixed comment the worker posts), would settle in shadow (and whether you agreed), advised, flagged, too little context (with a way to write decision notes), the council did not run (cap reached), parts held back (a link, secrets, on the floor), from an older runner (today's card), as a viewer (priority and counts), expired (a system decline), and on a console that takes no changes (no form).

**Panels.** `p-state-1` to `p-state-12`.

**The server provides.** As ParkedRequests.

**Why it works this way.** Each state names what happened and what is left to do, so no request is a silent no-op: a council that did not run says why, and a part held back says which.

**Fixture note.** Every run, target and count is sample data.
""",
}

CARDS = [
    ("ParkedRequests", "Runs", 2300, 1440, "The Parked page with priorities, the agent's recommendation and a council before a person", "Parked, requests", parked_page),
    ("RequestAnatomy", "Runs", 2300, 1440, "One request with every part open and numbered: who writes it, its bounds, who sees it", "A request, every part open", anatomy_page),
    ("RequestElsewhere", "Runs", 2000, 1440, "An approval on its run page with its preview, on Overview and in the fleet chat", "Run gh-7b21, its request", elsewhere_page),
    ("ParkedRequestsPhone", "Screens, phone", 2400, 390, "Parked on a phone: the most urgent request in full, the next as a row", "Parked on a phone, requests", phone_page),
    ("CouncilRun", "Runs", 1900, 1440, "A council's run: the request, each member's vote and reason, and the count worker code makes", "Run gh-c41e, a council", council_page),
    ("ProjectCouncil", "Projects", 2000, 1440, "A project's council: what it may decide (also from the fleet chat), what it knows about you, the shadow record and switching to decide", "Project api, council", project_page),
    ("RequestTool", "Runs", 1500, 1440, "What an agent sends with a request, the bounds it is held to, and where each part goes", "How an agent writes a request", tool_page),
    ("RequestStates", "Runs", 1300, 1440, "Every state a request can be in, from with the council to expired", "Request states", states_page),
]

if __name__ == "__main__":
    for name, group, h, w, subtitle, title, page in CARDS:
        style = CSS + (CHAT_CSS if name in ("RequestElsewhere", "ProjectCouncil") else "")
        write(name, card_marker(group, h, w, subtitle), title, page(), style)
        readme(name, README[name])
    print("request and council cards written")
