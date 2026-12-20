"""Published Triggers screen styles; pasted byte for byte into the console (#750). Since #1359 only the event check's and the
row number's: the Triggers list's rules went with its page (the Automations list draws from bundle.css)."""
TRIGGERS_CSS = """
.tr-n { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--surface-2); color: var(--ink); font-size: 13px; font-weight: 750; font-variant-numeric: tabular-nums; }
.tr-n--sm { width: 22px; height: 22px; font-size: 11px; flex: none; }
.tr-sub { font-size: 12px; line-height: 18px; color: var(--ink-muted); }
.tr-form { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); }
.tr-span { grid-column: 1 / -1; }
.tr-result { display: grid; gap: 8px; padding: var(--space-4); border-radius: var(--radius-md); background: var(--ok-tint); }
.tr-res__h { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: var(--ink); }
.tr-res__h .ic { color: var(--ok-ink); }
.tr-res__s { font-size: 13px; line-height: 20px; color: var(--ink); }
.tr-why { display: grid; gap: 6px; }
.tr-why li { display: flex; align-items: center; gap: 8px; font-size: 13px; color: var(--ink); }
.tr-why .tr-n { background: var(--surface); }
.tr-gates { display: grid; gap: 4px; }
.tr-gates li { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 6px; align-items: baseline; font-size: 12px; color: var(--ink); }
.tr-gates .ic { color: var(--ok-ink); align-self: center; }
.tr-gates span { color: var(--ink); }
@media (max-width: 760px) {
  .tr-form { grid-template-columns: minmax(0, 1fr); }
}
#p-tr-check .btn { width: 100%; justify-content: center; }
.tr-problem{font-size:12px;line-height:18px;color:var(--ink-muted);display:flex;align-items:flex-start;gap:6px}
.tr-problem .ic{flex:none}
form[data-trigger-check]{min-width:0}
[data-trigger-check-fields]{border:0;padding:0;margin:0;min-width:0}
[data-trigger-check-fields] .tr-sub{margin:12px 0}
[data-trigger-check-fields] input,[data-trigger-check-fields] textarea,[data-trigger-check-fields] select{box-sizing:border-box;min-width:0;max-width:100%}
[data-trigger-check-fields] textarea{height:auto}
[data-trigger-check-result]{margin-top:var(--space-4);outline-offset:4px;min-width:0}
[data-trigger-check-result]:focus-visible{outline:2px solid var(--primary)}
.tr-check-error{padding:var(--space-4);border-radius:var(--radius-md);background:var(--failed-tint);display:grid;gap:8px}
.tr-check-error h3{display:flex;gap:8px;align-items:center}
.tr-check-error p{font-size:13px;line-height:20px}
.tr-result h3,.tr-result h4{margin:0}
.tr-result .tr-why{padding:0;list-style:none}
.tr-result .tr-gates{padding:0;list-style:none}
.tr-result .tr-gates li{grid-template-columns:auto minmax(0,1fr);align-items:start}
.tr-result .tr-gates span{grid-column:2}
.tr-result .tr-gates b,.tr-result .tr-gates span{overflow-wrap:anywhere}
.tr-result .tr-res__h{align-items:flex-start}
"""
