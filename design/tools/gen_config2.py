"""The table, code and state-line helpers the later generators share, and the rules they need. The cards this file drew
(SecretsScreen, ConnectionsScreen) went with their pages (#1362): WorkSecurity and WorkConnectionsEdit draw them."""
from pulse import *

from common2 import ICONS, S

def readme(name, text):
    open(f"{ROOT}/{name}/README.md", "w").write(text.strip() + "\n")

def table(headers, rows, cls="tbl", caption="", stack=False):
    """headers: [(label, cls)]; rows: list of [(html, cls)] or (rowcls, [...]). stack adds data-l labels for tbl--stack."""
    th = "".join(f'<th scope="col"{(" class=" + chr(34) + c + chr(34)) if c else ""}>{h}</th>' for h, c in headers)
    trs = []
    for r in rows:
        rcls = ""
        if isinstance(r, tuple):
            rcls, r = r
        tds = []
        for i, (v, c) in enumerate(r):
            lab = headers[i][0] if stack and i < len(headers) and headers[i][0] and i > 0 else ""
            dl = f' data-l="{E(lab)}"' if lab and "act" not in c and "c2-span" not in c else ""
            cs = f' colspan="{len(headers) - i}"' if "c2-span" in c else ""
            tds.append(f'<td{(" class=" + chr(34) + c + chr(34)) if c else ""}{dl}{cs}>{v}</td>')
            if cs:
                break
        trs.append(f'<tr{(" class=" + chr(34) + rcls + chr(34)) if rcls else ""}>{"".join(tds)}</tr>')
    cap = f'<caption class="sr">{caption}</caption>' if caption else ""
    if stack:
        cls += " tbl--stack"
    return f'<div class="tbl-wrap"><table class="{cls}">{cap}<thead><tr>{th}</tr></thead><tbody>{"".join(trs)}</tbody></table></div>'

def code(t):
    return f'<span class="code">{E(t)}</span>'

def runlink(jid):
    return f'<a class="link code" href="#">{E(jid)}</a>'

def state_line(tone, icon, text):
    return f'<span class="c2-st tone-{tone}">{ic(icon, "ic ic--sm")}<span>{text}</span></span>'

COMMON_CSS = """
.c2-yes { display: inline-flex; align-items: flex-start; gap: 5px; font-weight: 650; color: var(--ok-ink); }
.c2-no { color: var(--ink-muted); }
.c2-st { display: inline-flex; align-items: flex-start; gap: 6px; color: var(--tone-ink); font-weight: 600; line-height: 18px; }
.c2-st .ic { margin-top: 2px; }
.c2-st > span { min-width: 0; }
.c2-lead { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.c2-kind, .c2-where { display: inline-flex; align-items: center; gap: 5px; font-size: 13px; font-weight: 650; color: var(--ink-muted); white-space: nowrap; }
.c2-where--here { color: var(--ink); }
.c2-kind { color: var(--ink); font-weight: 700; }
.c2-lead .ptag { height: 26px; padding: 0 10px; font-size: 13px; }
.c2-quote { padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13px; line-height: 20px; color: var(--ink); overflow-wrap: anywhere; }
.c2-list { display: grid; gap: 8px; }
.c2-list > li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.c2-list > li > .ic { margin-top: 1px; color: var(--tone-ink, var(--ink-muted)); }
.c2-list b { color: var(--ink); font-weight: 650; }
.c2-sub { margin: var(--space-4) 0 var(--space-2); font-size: 12px; font-weight: 700; color: var(--ink-muted); }
.c2-sub:first-child { margin-top: 0; }
.c2-form { display: grid; gap: var(--space-4); }
.c2-form fieldset { margin: 0; padding: var(--space-4) 0 0; border: 0; border-top: 1px solid var(--line); display: grid; gap: var(--space-3); min-width: 0; }
.c2-form fieldset:first-child { border-top: 0; padding-top: 0; }
.c2-form legend { padding: 0; font-size: 13px; font-weight: 700; color: var(--ink); display: flex; align-items: center; gap: 8px; }
.c2-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.c2-grid--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.c2-grid > .field { align-content: start; }
.c2-pick { display: flex; flex-wrap: wrap; gap: 6px; }
.c2-pick button { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px; border: 0; border-radius: var(--radius-pill); background: var(--surface-2); box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink-muted); font-family: var(--font-mono); font-size: 12px; font-weight: 600; cursor: pointer; }
.c2-pick button[aria-pressed="true"] { background: var(--primary); box-shadow: none; color: var(--on-primary); }
.c2-act { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.c2-gap { margin-top: var(--space-4); }
.c2-gap2 { margin-top: var(--space-3); }
details.c2-more { border-radius: var(--radius-md); background: var(--surface-2); }
details.c2-more > summary { display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 0 14px; cursor: pointer; font-size: 13px; font-weight: 650; color: var(--ink-muted); list-style: none; }
details.c2-more > summary::-webkit-details-marker { display: none; }
details.c2-more > div { padding: 0 14px 14px; display: grid; gap: var(--space-3); }
.tbl td .c2-st { font-weight: 550; }
.c2-cell { display: grid; gap: 3px; min-width: 0; }
.c2-cell small { font-size: 12px; line-height: 16px; color: var(--ink-muted); }
.c2-cell > .ptag, .c2-cell > .c2-st { justify-self: start; }
.c2-names { display: flex; flex-wrap: wrap; gap: 4px; }
.c2-names .code { padding: 1px 6px; border-radius: 6px; background: var(--surface-2); font-size: 12px; }
.c2-kv { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.c2-kv b { font-size: 32px; line-height: 36px; font-weight: 800; letter-spacing: -0.02em; }
.c2-kv span { color: var(--ink-muted); font-size: 13px; }
.confirm__list .code, .c2-list .code, .c2-st .code { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .c2-grid, .c2-grid--3 { grid-template-columns: minmax(0, 1fr); }
  .tbl--stack td.c2-actc { grid-column: 2; grid-row: 1; text-align: right; }
  .tbl--stack td.c2-first { grid-column: 1; grid-row: 1; }
  .tbl--stack tr.row--failed { background: var(--failed-tint); }
  .tbl--stack tr.row--attention { background: var(--attention-tint); }
  .tbl--stack tr.row--failed td, .tbl--stack tr.row--attention td, .tbl--stack tbody tr:hover td { background: transparent; }
}
"""
