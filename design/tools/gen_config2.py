"""The table, code and state-line helpers the later generators share, and the rules they need. The cards this file drew
(SecretsScreen, ConnectionsScreen) went with their pages (#1362): WorkSecretsCalm and WorkConnectionsEdit draw them."""
from pulse import *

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
