"""The mix of a model pool, drawn (WorkPoolMix, #1675): the share a person gave each model, and who draws now. One drawing for every
page that shows a pool, in four sizes: in full, while its weights change, in one line, and on a run.
A segment's colour says who pays: blue runs on a plan, ink costs dollars on OpenRouter, grey is not known. An outline is left out now. No colour stands for
a model (charts by model use one hue with labels, design/system/README.md): its name does, and its letter where the name has no room."""

#        letter, model, plan or key, kind, share set, share now, runs in 7 days
MIX_API = [("A", "claude-sonnet-5-5", "Claude Max", "plan", 43, 0, 48), ("B", "gpt-6.2-sol", "ChatGPT Pro", "plan", 29, 50, 31), ("C", "gemini-4-neon", "Google AI Ultra", "plan", 14, 25, 15), ("D", "qwen3-coder", "OpenRouter", "paid", 14, 25, 14)]
MIX_OPS = [("A", "gemini-3.5-flash-lite", "Google AI Ultra", "plan", 50, 50, 6), ("B", "deepseek-v3.2", "OpenRouter", "paid", 50, 50, 5)]
MIX_REV = [("A", "claude-opus-5-5", "Claude Max", "plan", 50, 0, 17), ("B", "gpt-6.2-sol", "ChatGPT Pro", "plan", 50, 100, 19)]
MIX_TALK = [("A", "claude-haiku-5-5", "Claude Max", "plan", 33, 0, 61), ("B", "gpt-6-luna", "ChatGPT Pro", "plan", 17, 0, 22), ("C", "gemini-3.5-flash-lite", "Google AI Ultra", "plan", 17, 33, 25), ("D", "deepseek-v3.2", "OpenRouter", "paid", 33, 67, 60)]


def _bar(parts, h, names, label, px=1030):
    """parts: letter, name, share, kind (plan, paid, out). A gap of 2 px keeps neighbours apart. A name shows where its segment has
    room for it in a bar of px wide; on a phone the letter stands in its place, alone where the segment is small. names: True has the
    name over its share, "line" has both on one line, False the share alone."""
    total, x, out = sum(p[2] for p in parts) or 1, 0, ""
    for k, n, v, kind in parts:
        w = v / total * 100
        if not v:
            continue
        room = "" if w * px / 100 > len(n) * 7.2 + 20 else " mx__n--s"
        say = (f'<text class="mx__n{room}" x="{x:.2f}%" dx="12" y="{h / 2 - 3:.0f}">{n}</text><text class="mx__v" x="{x:.2f}%" dx="12" y="{h / 2 + 14:.0f}">{v}%</text>' if names is True else
               f'<text class="mx__v mx__v--one" x="{x:.2f}%" dx="12" y="{h / 2 + 5:.0f}">{f"{n} " if names == "line" and w * px / 100 > len(f"{n} {v}%") * 7.4 + 20 else ""}{v}%</text>') if h > 20 else ""
        key = f'<text class="mx__c" x="{x:.2f}%" dx="{8 if w > 16 else 6}" y="{h / 2 + 4:.0f}">{k}{f" {v}%" if w > 16 else ""}</text>' if h > 20 else ""
        out += f'<g class="mx__g mx__g--{kind}"><title>{n}: {v}%</title><rect x="{x:.2f}%" width="{w:.2f}%" height="{h}" rx="{8 if h > 20 else 4}"/>{say}{key}</g>'
        x += w
    return f'<svg class="mx__b" height="{h}" role="img" aria-label="{label}">{out}</svg>'


def _bands(top, low):
    """What each segment of the upper bar becomes in the lower one."""
    a = b = 0
    ta, tb, out = sum(p[2] for p in top) or 1, sum(p[2] for p in low) or 1, ""
    for p, q in zip(top, low):
        wa, wb = p[2] / ta * 100, q[2] / tb * 100
        kind = "out" if not q[2] else q[3]
        out += f'<path class="mx__w mx__w--{kind}" d="M{a:.2f} 0 L{a + wa:.2f} 0 C{a + wa:.2f} 12 {b + wb:.2f} 8 {b + wb:.2f} 20 L{b:.2f} 20 C{b:.2f} 8 {a:.2f} 12 {a:.2f} 0 Z"/>'
        a, b = a + wa, b + wb
    return f'<svg class="mx__j" viewBox="0 0 100 20" preserveAspectRatio="none" aria-hidden="true">{out}</svg>'


def _split(parts):
    t = sum(p[2] for p in parts) or 1
    plan = round(sum(p[2] for p in parts if p[3] == "plan") / t * 100)
    return plan, 100 - plan


def mix_key(plan, paid, out=False, most=("", "")):
    """The key is the sum too: how much goes to plans and to OpenRouter, and what one run may cost there."""
    cap = lambda v: f", max {v} a run" if v else ""
    return (f'<p class="mx__k"><span><i class="mx__i--plan"></i><span>Plans <b>{plan}%</b>{cap(most[0])}</span></span><span><i class="mx__i--paid"></i><span>OpenRouter <b>{paid}%</b>{cap(most[1])}</span></span>' +
            ('<span><i class="mx__i--out"></i>Left out</span>' if out else "") + "</p>")


def mix(pool, name, most=("", ""), px=1030):
    """In full: what you set above, who draws now under it, and what each segment becomes."""
    top = [(k, m, s, "out" if not n else kind) for k, m, _, kind, s, n, _ in pool]
    low = [(k, m, n, kind) for k, m, _, kind, _, n, _ in pool]
    say = lambda ps: ", ".join(f"{p[1]} {p[2]}%" for p in ps if p[2])
    gone = [p[1] for p in low if not p[2]]
    return (f'<div class="mx"><span class="mx__l">Set</span>{_bar(top, 46, True, f"{name}, as you set it: {say(top)}", px)}<span></span>{_bands(top, low)}<span class="mx__l">Now</span>'
            f'{_bar(low, 34, False, f"{name}, who draws now: {say(low)}" + (f". Left out: {", ".join(gone)}" if gone else ""))}</div>' + mix_key(*_split(low), out=bool(gone), most=most))


def mix_change(rows, name):
    """While its weights change: today above, after the change under it. It follows each number as you type. rows: letter, model, kind, today, after."""
    top, low = [(k, m, a, kind) for k, m, kind, a, _ in rows], [(k, m, b, kind) for k, m, kind, _, b in rows]
    say = lambda ps: ", ".join(f"{p[1]} {p[2]}%" for p in ps)
    return (f'<div class="mx"><span class="mx__l">Today</span>{_bar(top, 34, False, f"{name} today: {say(top)}")}<span></span>{_bands(top, low)}<span class="mx__l">After</span>{_bar(low, 46, True, f"{name} after the change: {say(low)}", 430)}</div>' +
            f'<p class="mx__k"><span><i class="mx__i--plan"></i>Plans <b>{_split(top)[0]}% to {_split(low)[0]}%</b></span><span><i class="mx__i--paid"></i>OpenRouter <b>{_split(top)[1]}% to {_split(low)[1]}%</b></span></p>')


def mix_now(pool, name, px=520):
    """A line in a list of pools: who draws now, by name where there is room. What is left out stands in the words beside it."""
    parts = [("", m, n, kind) for k, m, _, kind, _, n, _ in pool]
    return _bar(parts, 30, "line", f"{name}, who draws now: " + ", ".join(f"{p[1]} {p[2]}%" for p in parts if p[2]), px)


def mix_line(pool, set_=True):
    """In one line, where a pool is only named: a thin bar, how many models, and how much of it runs on plans."""
    parts = [(k, m, s if set_ else n, kind) for k, m, _, kind, s, n, _ in pool]
    plan, _ = _split(parts)
    return f'<span class="mx1">{_bar(parts, 10, False, ", ".join(f"{p[1]} {p[2]}%" for p in parts if p[2]))}<small>{len(pool)} models, {plan}% on plans</small></span>'


def mix_drawn(pool, letter):
    """On a run: the pool as it was when it started, with the model it drew."""
    parts = [(k, m, n, kind if k == letter else "rest") for k, m, _, kind, _, n, _ in pool]
    hit = next(p for p in pool if p[0] == letter)
    return f'<span class="mx1 mx1--drawn">{_bar(parts, 10, False, f"It drew {hit[1]}, which had {hit[5]}% then")}<small>drew {hit[1]}, {hit[5]}% then</small></span>'


MIX_CSS = """
.mx { display: grid; grid-template-columns: 48px minmax(0, 1fr); align-items: center; margin: 4px 0 0; } .mx__l { color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 600; }
.mx__b { display: block; width: 100%; overflow: visible; } .mx__b rect { stroke: var(--surface); stroke-width: 2; } .mx__g--plan rect { fill: var(--running); } .mx__g--paid rect { fill: var(--ink); } .mx__g--out rect { fill: var(--surface-2); stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 5 4; } .mx__g--rest rect { fill: var(--surface-3); }
.mx__b text { font-size: 13px; font-weight: 700; } .mx__g--plan text { fill: var(--on-running); } .mx__g--paid text { fill: var(--surface); } .mx__g--out text { fill: var(--ink); } .mx__b .mx__v { font-size: 12.5px; font-weight: 600; } .mx__b .mx__v--one { font-size: 13px; font-weight: 700; } .mx__c.mx__c { display: none; font-size: 12px; } .mx__n--s { display: none; }
.mx__j { display: block; width: 100%; height: 20px; } .mx__w--plan { fill: var(--running); opacity: .22; } .mx__w--paid { fill: var(--ink); opacity: .18; } .mx__w--out { fill: var(--surface-3); }
.mx__k { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 12px 0 0 48px; color: var(--ink-muted); font-size: 13px; line-height: 18px; } .mx__k > span { display: inline-flex; align-items: center; gap: 7px; } .mx__k b { color: var(--ink); } .mx__k i { flex: none; width: 13px; height: 13px; border-radius: 4px; } .mx__i--plan { background: var(--running); } .mx__i--paid { background: var(--ink); } .mx__i--out { background: var(--surface-2); outline: 1.5px dashed var(--line-strong); outline-offset: -1.5px; }
.mx1 { display: inline-grid; grid-template-columns: 150px auto; gap: 12px; align-items: center; } .mx1 small { color: var(--ink-muted); font-size: 13px; line-height: 18px; white-space: nowrap; }
.mx-l { display: none; }
@media (max-width: 760px) { .mx { grid-template-columns: 42px minmax(0, 1fr); } .mx__j { height: 14px; } .mx__k { margin: 8px 0 0; gap: 3px 14px; font-size: 12.5px; } .mx__b .mx__n, .mx__b .mx__v { display: none; } .mx__c.mx__c { display: block; } .mx-l { display: inline; color: var(--ink-muted); font-weight: 600; margin-right: 6px; } .mx1 { grid-template-columns: 90px auto; justify-content: start; } .cl--say a:has(.mx1) { flex-wrap: wrap; } .cl--say .mx1 { flex: 1 0 calc(100% - 26px); margin-left: 26px; } }
"""
