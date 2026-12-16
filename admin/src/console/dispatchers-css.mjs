/** The Dispatchers tab (issue #1097, the DispatcherShadow card): a number's line under it, its inputs, the day counts' lines, the journal's foot. */
export const DISPATCHERS_CSS = `
.de-kp{margin-top:6px;font-size:12.5px;line-height:18px;color:var(--ink-muted)}
.de-purpose{margin:var(--space-3) 0 0;font-size:13px;line-height:19px;color:var(--ink-muted)}
.de-choose{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;margin:0 0 var(--space-3);font-size:13px}
.de-list{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.de-list li{display:grid;grid-template-columns:auto minmax(0,240px) minmax(0,1fr);gap:4px 10px;align-items:start;font-size:13px;color:var(--ink-muted)}
.de-list li .ic{margin-top:2px}
.de-list li .code{overflow-wrap:anywhere}
.de-meter{margin:var(--space-3) 0 4px;font-size:13px;font-variant-numeric:tabular-nums}
.de-foot{margin-top:8px;font-size:12.5px;line-height:18px;color:var(--ink-muted)}
.de-pad{padding:0 var(--space-5) var(--space-4)}
.de-fields{display:block;margin-top:2px;font-size:12px;color:var(--ink-muted);overflow-wrap:anywhere}
@media (max-width:760px){.de-list li{grid-template-columns:auto minmax(0,1fr)}.de-list li span{grid-column:2}
/* The journal's first column holds the longest part of an instant, its clock and zone: narrower, it ran into the next cell (#1325). */
#p-de-journal .tbl--stack tr{grid-template-columns:minmax(116px,1fr) auto}}
`;
