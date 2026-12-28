"""A request in full (#1675): everything a person needs to decide, on the page where it is asked. The owner said on 27 Dec: the more a thing
needs me, the more it may say. He misses the images and the story when it is important, and does not mind the text then.

So a request has one of two sizes. In full, when it needs attention: it holds something up, spends, or can't be taken back. It has what it
is about, every picture, what pi found, each choice with what it does and takes, why pi suggests one, each vote, what it holds up, and
what happened until now. As a line with its button, when one press is all it needs."""
from poolrows import *

FIVE = ('<table class="rqt"><thead><tr><th scope="col">Issue</th><th scope="col">It went to</th><th scope="col">Fixed in</th></tr></thead><tbody>' + "".join(
    f'<tr><td><a class="link" href="#">{i}</a></td><td>{ptag("web")}</td><td>{ptag(f_)}</td></tr>' for i, f_ in [("web#531", "api"), ("web#524", "api"), ("web#519", "web"), ("web#512", "api"), ("web#508", "web")]) + "</tbody></table>")
FULL = {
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
        pic=None,
        found=("What to do", '<ul class="rq-st"><li><label class="field__check"><input type="checkbox">Open the installed Apps of acme on GitHub, and choose acme-labeler</label></li><li><label class="field__check"><input type="checkbox">Add acme/web to its repositories</label></li></ul>', None),
        choices=[("Done", "triage asks labeler for the 3 labels again.", "It takes your word for it."), ("I can&#39;t do this", "triage leaves acme/web out, and says so on its page.", "")],
        links=["The installed Apps of acme, on github.com"], send="Tell triage", keep=False, suggests=False, why="3 issues wait for a label. Needed by Thu 10 Dec, by anyone who owns acme.", votes=None, tally="Why it matters",
        holds=[], goals=False,
        story=[("11:02", "attention", "labeler could not label web#533", "Its App has no access to acme/web."), ("14:36", "comment", "labeler told triage", "The same for 2 more issues."), ("14:40", "you", "triage asked you", "It goes on with api and api-docs.")]),
    "ups": dict(who="Find out why the UPS beeps", ref="acme/docs#93", about="The UPS has said RB, replace battery, since 09:40. Its test held mini1 for 4 minutes. When it was new it held 20. The batteries are from March 2022.",
        pic=("ups", "What it shows, as sam pasted it at 14:05."),
        found=("How to swap them", '<ol class="rq-ol"><li>Leave the UPS on and plugged in.</li><li>Open the front panel: one screw at the bottom.</li><li>Pull the battery tray out by its tab.</li><li>Take the black lead off first, then the red one.</li><li>Put the new ones in the same way round, red lead first.</li><li>Press the test button, and note the minutes.</li></ol>', None),
        choices=[("Ordered, not in yet", "It leaves this list until the day you give, and then asks: did it arrive?", "Two cost about €38, at batteries.example. You pay them."), ("Done", "pi writes the new date and your minutes on mini1&#39;s page.", "It takes your word for it."), ("I can&#39;t do this", "pi looks for a service that does it on site.", "")],
        links=["Battery, 12 V 7 Ah, F2, 2 pieces", "The UPS manual, battery page"], send="Tell pi", keep=False, why="Until then a power cut stops mini1 after 4 minutes, with what runs on it. Needed by Mon 14 Dec.", votes=None, tally="Why it matters",
        holds=[], goals=False,
        story=[("09:40", "attention", "The UPS began to beep", "RB: replace battery."), ("11:20", "issue", "sam opened docs#93", "Find out why it beeps."), ("14:05", "comment", "sam pasted what it says", "240 seconds left, batteries of March 2022."), ("14:32", "you", "pi asked for new batteries", "It read the manual, and found the type: 12 V 7 Ah, F2.")]),
}


def picture(kind):
    if kind == "export":
        rows = "".join(f'<rect class="ln" x="14" y="{104 + i * 17}" width="{[150, 118, 136][i]}" height="8" rx="4"/><rect class="ln" x="250" y="{104 + i * 17}" width="52" height="8" rx="4"/>' for i in range(3))
        return ('<svg class="ny-img" viewBox="0 0 320 160" aria-hidden="true"><rect class="bg" x="0" y="0" width="320" height="160"/><rect class="ln" x="0" y="0" width="320" height="26"/><text class="t b" x="12" y="17">Exports</text>'
                f'<rect class="hl" x="14" y="40" width="292" height="44" rx="6"/><circle class="bad" cx="32" cy="62" r="6"/><text class="t b" x="48" y="59">The export failed</text><text class="t m" x="48" y="74">500 from /api/exports, request 7f3a</text>{rows}</svg>')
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


def request(k, title=True, story=True, wide=False, short=False):
    """A request in full. Read at the left, decide at the right. On a phone the answers follow what it is about."""
    m, p, since, q, *_ = ASKS[k]
    r = FULL[k]
    todo = m == "todo"  # pi suggests nothing on a To do, so nothing is picked at first, and its button waits for a choice
    opts = "".join(f'<li><label class="op{" op--on" if i == 0 and not todo else ""}"><span class="op__r" aria-hidden="true"></span><span><b>{n}</b>{"<span class=chip>pi suggests</span>" if i == 0 and (r["votes"] or r.get("suggests")) else ""}<small>{does}{f" {takes}" if takes else ""}</small></span></label></li>' for i, (n, does, takes) in enumerate(r["choices"]))
    head_ = f'<header class="rq-h">{mark(m)}{ptag(p)}<span>{r["who"]} asks</span>{f'<a class="link" href="#">{r["ref"]}, on GitHub</a>' if r["ref"] else ""}<span class="rq-w">{since}</span></header>' + (f'<h2 class="rq-q">{q}</h2>' if title else "")
    about = f'<section class="rq-1"><p>{r["about"]}</p>{fig(r["pic"])}</section>'
    found_text = r["found"][1] if r["found"][1].startswith("<") else f'<p>{r["found"][1]}</p>'
    found = f'<section class="rq-3"><h3>{r["found"][0]}</h3>{found_text}{fig(r["found"][2])}<p class="rq-k">{"".join(f"<a class=link href=# target=_blank rel=noopener>{t}</a>" for t in r["links"])}</p></section>'
    keep = '<label class="field__check ak-keep"><input type="checkbox">Keep this answer for next time</label>' if r["keep"] else ""
    answer = f'<section class="rq-2"><h3>Your answer</h3><ul class="ops">{opts}</ul><textarea class="textarea" rows="2" aria-label="Your words to pi" placeholder="Add your own words"></textarea>{keep}{acts(f'<button class="btn" type="button" disabled>{r["send"]}</button>' + btn("Remind me…", "ghost", "clock", sm=False) if todo else btn(r["send"], "answer", "comment", sm=False))}</section>'
    why = f'<section class="rq-4"><h3>{r["tally"]}</h3><p>{r["why"]}</p>{votes_(r["votes"]) if r["votes"] else ""}</section>'
    holds = f'<section class="rq-5"><h3>It holds up</h3>' + lines([(gmark("line"), n, ptag(pp), "") for n, pp in r["holds"]]) + (f'<ul class="gl-rows">{"".join(goal_row(g) for g in TOP)}</ul>' if r["goals"] else "") + "</section>" if r["holds"] else ""
    told = f'<section class="rq-6"><h3>What happened</h3>{story_(r["story"])}</section>' if story else ""
    all_ = f'<a class="rq-all" href="#">How it works today, what it holds up and what happened{ic("chev-r", "ic ic--sm")}</a>' if short else ""
    return f'<article class="rq{" rq--w" if wide else ""}" data-ask data-full aria-label="{q}">{head_}<div class="rq-b"><div class="rq-l">{about}{found}{holds if wide else ""}{told}</div><div class="rq-r">{answer}{why}{"" if wide else holds}</div></div>{all_}</article>'


def queue(big, small, on=0, yet=True):
    """Everything that needs a person, beside the one that is open. What takes attention first, the most urgent on top; then what one press settles."""
    holds = {"export": "holds up 2 goals", "raise": "holds up a task", "ups": "by Mon 14 Dec", "refund": "on the launch path", "access": "by Thu 10 Dec"}
    li = lambda k, i: f'<li><a class="qi{" qi--on" if i == on else ""}" href="#"{" aria-current=true" if i == on else ""}>{mark(ASKS[k][0])}<span><b>{ASKS[k][3]}</b><small>{ptag(ASKS[k][1]) if ASKS[k][1] else ""}{ASKS[k][2]}{f", {holds[k]}" if k in holds else ""}</small></span></a></li>'
    one = lambda k: f'<li class="qi-1"><a class="qi" href="#">{mark(ASKS[k][0])}<span><b>{ASKS[k][3]}</b></span></a>{btn(ASKS[k][6][0][0], "", ASKS[k][6][0][1])}</li>'
    n = len(big) + len(small)
    waits = f'<p class="qu-h">Not yours yet</p><ul><li><a class="qi" href="#">{sm("shield")}<span><b>Date format for exports</b><small>{ptag("web")}the council votes</small></span></a></li></ul>'
    return (f'<nav class="qu" aria-label="What needs you"><p class="tln__h tone-parked">{sm("comment")}Needs you<b>{n}</b></p><p class="qu-h">Your attention</p><ul>{"".join(li(k, i) for i, k in enumerate(big))}</ul>'
            f'<p class="qu-h">One press</p><ul>{"".join(one(k) for k in small)}</ul>{waits if yet else ""}</nav>')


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
