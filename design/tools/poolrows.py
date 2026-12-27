"""The parts of a model pool that both Models and an automation draw (#1675, #1683): its models as rows, and a pool as one line of a list.
The owner asked on 27 Dec to see the pool of an automation on its own page, so the parts moved out of the pages that had them."""
from gen_work24 import *
from poolmix import *

WHY = {"fix": "sign in again", "cool": "back at 15:40", "": ""}


def bar_(pct, label, tone, at=None):
    tick = f'<line class="mb__s" x1="{at}%" x2="{at}%" y1="0" y2="16"/>' if at is not None else ""
    return f'<svg class="mb" height="16" role="img" aria-label="{label}"><rect class="mb__t" y="4" width="100%" height="8" rx="4"/>{f"<rect class=mb__f--{tone} y=4 width={pct}% height=8 rx=4 />" if pct else ""}{tick}</svg>'


def state_(k):
    return mark("fix") if k == "fix" else (sm("clock") if k == "cool" else sm("done"))


def now_(now, k, runs):
    """Why a model is left out now, and its runs of 7 days. Its share stands once, in the mix above the rows (poolmix.py)."""
    return f'<span class="mr__d">{"" if now else f"<b>{WHY[k]}</b>"}<small>{runs} runs</small></span>'


def each_(of):
    """Under 10 pull requests a share says too little: a dot for each, filled when it merged."""
    n, all_ = (int(x) for x in of.split(" of "))
    return f'<svg class="mb" height="16" role="img" aria-label="merged {of}">' + "".join(f'<circle class="mb__d{"" if i < n else " mb__d--no"}" cx="{6 + i * 16}" cy="8" r="5"/>' for i in range(all_)) + "</svg>"


def pool_rows(rows):
    """The models of a pool on the same work: what each draws now beside the share it was given, what it merged, and what each cost."""
    out = "".join(f'<li><a href="#">{state_(k)}<span class="mr__n"><b><span class="mx-l">{"ABCD"[i]}</span>{m}</b><small>{p}</small></span>{now_(now, k, runs)}<span class="mr__c" data-l="Merged">{bar_(mg, f"merged {of}", "ok") if mg else each_(of)}<b>{f"{mg}%<small>{of.replace(chr(32) + 'of' + chr(32), '/')}</small>" if mg else of}</b></span>'
                  f'<span class="mr__p"><b>{paid}</b>{f"<small>{lst.split()[0]}</small>" if lst else ""}</span></a></li>' for i, (k, m, p, set_, now, runs, mg, of, paid, lst) in enumerate(rows))
    return f'<div class="mr mr--5"><p class="mr__h" aria-hidden="true"><span></span><span></span><span>7 days</span><span>Merged</span><span>Paid, list price</span></p><ul>{out}</ul></div>'


def pool_short(rows):
    return '<div class="mr mr--3"><ul>' + "".join(f'<li><a href="#">{state_(k)}<span class="mr__n"><b><span class="mx-l">{"ABCD"[i]}</span>{m}</b><small>{p}</small></span>{now_(now, k, runs)}</a></li>' for i, (k, m, p, set_, now, runs) in enumerate(rows)) + "</ul></div>"


def pool_li(name, scope, pool, says_, n, who):
    return (f'<li><a href="#"><span class="pl__n"><b>{name}</b><small>{scope}</small></span><span class="pl__m">{mix_now(pool, name)}<small>{says_}</small></span>'
            f'<span class="pl__u"><b>{n}</b><small>{who}</small></span></a></li>')


POOL_CSS = MIX_CSS + """
.mr ul { display: grid; margin: 0; padding: 0; list-style: none; } .mr a, .mr__h { display: grid; align-items: center; gap: 18px; color: var(--ink); text-decoration: none; } .mr--5 a, .mr--5 .mr__h { grid-template-columns: 20px minmax(0, 1.2fr) 130px minmax(0, 1.4fr) 120px; } .mr--3 a { grid-template-columns: 20px minmax(0, 1fr) auto; } .mr--3 ul { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 44px; } .mr--3 .mr__d { text-align: right; } .mx__k + .mr { margin-top: 14px; } .mr--3 li:nth-child(2) { border-top: 0; }
.mr li + li { border-top: 1px solid var(--line); } .mr a { padding: 10px 0; font-size: 14.5px; line-height: 20px; } .mr__h { margin: 0 0 2px; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; } .mr small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; } .mr__n { min-width: 0; overflow-wrap: anywhere; }
.mr__c { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 12px; align-items: center; } .mr--3 .mr__c { grid-template-columns: minmax(0, 1fr) 88px; } .mr__c b { font-size: 14px; } .mr__p { text-align: right; } .mr__h span:last-child { text-align: right; } .mr a > .ic { color: var(--ok-ink); }
.mb { display: block; width: 100%; overflow: visible; } .mb__t { fill: var(--surface-3); } .mb__f--run { fill: var(--running); } .mb__f--ok { fill: var(--ok); } .mb__s { stroke: var(--ink); stroke-width: 2; } .mb__d { fill: var(--ok); } .mb__d--no { fill: none; stroke: var(--line-strong); stroke-width: 1.5; }
.pl { display: grid; margin: 0; padding: 0; list-style: none; } .pl li + li { border-top: 1px solid var(--line); } .pl a { display: grid; grid-template-columns: 170px minmax(0, 1fr) 270px; gap: 6px 28px; align-items: start; padding: 14px 0; color: var(--ink); text-decoration: none; font-size: 14.5px; line-height: 20px; } .pl li:first-child a { padding-top: 6px; }
.pl small { display: block; margin-top: 5px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; font-weight: 400; } .pl small b { color: var(--ink); } .pl__n b { font-size: 16px; } .pl__n small { margin-top: 2px; } .pl__u small { margin-top: 2px; }
@media (max-width: 760px) { .mr__h { display: none; } .mr a { padding: 10px 0; } .mr--5 a { grid-template-columns: 20px minmax(0, 1fr) auto; gap: 3px 10px; } .mr--5 .mr__d { grid-column: 3; grid-row: 2; } .mr__d { text-align: right; white-space: nowrap; } .mr__d b { font-size: 13px; } .mr--5 .mr__d b + small { display: none; } .mr--5 a { padding: 8px 0; } .mr--3 a { padding: 6px 0; } .mr--3 .mr__n small { display: none; } .mr--3 .mr__d { display: flex; gap: 8px; align-items: center; } #p-wmdc-pool .wf-card__h .wf-help, #p-wmdc-pool .wf-card__h button.wf-q { display: none; } .mr--3 a { gap: 10px; } .mr--3 ul { grid-template-columns: minmax(0, 1fr); } .mr--3 li:nth-child(2) { border-top: 1px solid var(--line); } #p-wmdc-pool .btn, #p-wmdc-talk .btn { padding: 0 11px; font-size: 12px; } #p-wmdc-pool .btn .ic, #p-wmdc-talk .btn .ic { display: none; } .mr--3 .mr__c--out.mr__c--out { grid-template-columns: auto; justify-content: end; } .mr--3 .mr__c--out .mb { display: none; }
  .mr--5 .mr__c { grid-column: 2; grid-row: 2; grid-template-columns: auto auto; justify-content: start; gap: 6px; } .mr--5 .mr__c .mb { display: none; } .mr--5 .mr__c::before { content: attr(data-l); color: var(--ink-muted); font-size: 12.5px; } .mr__p { grid-row: 1; grid-column: 3; } .mr__c b small { display: inline; margin-left: 5px; } }
@media (max-width: 760px) { .pl a { grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; padding: 12px 0; } .pl__m { grid-column: 1 / -1; grid-row: 2; } .pl__u { text-align: right; } .pl__u small { display: none; } .pl .mx__v--one.mx__v--one { display: none; } }
"""
