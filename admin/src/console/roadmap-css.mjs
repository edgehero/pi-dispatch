/**
 * The Roadmap tab's own rules (issue #1254, `/projects/<id>/roadmap`), confined to its page by `pageCss()`. The lanes sit
 * side by side where there is room and stack on a phone; Not planned is folded; every color is a token.
 */
export const ROADMAP_CSS = `
.rm-states{gap:var(--space-2)}
.rm-lanes{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--space-3);align-items:start}
.rm-lane{min-width:0;border:1px solid var(--line);border-radius:var(--radius-md);padding:var(--space-2) var(--space-3);background:var(--surface)}
.rm-lane--now{border-color:var(--line-strong)}
.rm-lane--fold{grid-column:1/-1}
.rm-lane--fold>summary{cursor:pointer;list-style:none}
.rm-lane--fold>summary::-webkit-details-marker{display:none}
.rm-lane__t{margin:0 0 var(--space-2);font-size:inherit}
.rm-items,.rm-reqs,.rm-log{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--space-2)}
.rm-item,.rm-req{min-width:0;border-top:1px solid var(--line);padding-top:var(--space-2)}
.rm-items>.rm-item:first-child,.rm-reqs>.rm-req:first-child{border-top:0;padding-top:0}
.rm-item__head{display:flex;flex-wrap:wrap;gap:var(--space-1);align-items:center;min-width:0}
.rm-item__head>.code{overflow-wrap:anywhere;min-width:0}
.rm-why,.rm-goals{margin:var(--space-1) 0 0;color:var(--ink-muted);overflow-wrap:anywhere;white-space:pre-line}
.rm-forecast{font-size:.9em}
.rm-acts{display:flex;flex-wrap:wrap;gap:var(--space-1);margin-top:var(--space-1);align-items:center}
.rm-acts form.act{display:flex;gap:var(--space-1);align-items:center;flex-wrap:nowrap;margin:0}
.rm-acts .select{width:auto;max-width:128px;min-width:0}
.rm-req__t{margin:0;font-weight:600;overflow-wrap:anywhere}
.rm-choices{margin:var(--space-1) 0 0;padding-left:1.2em}
.rm-check{display:flex;gap:var(--space-2);align-items:center;justify-content:flex-start;margin:var(--space-1) 0;width:auto}
.rm-check>input{width:auto;flex:none;margin:0}
.rm-alone{border:0;margin:var(--space-2) 0;padding:0}
.rm-alone>legend{padding:0;font-weight:600}
.rm-none{margin:0}
.rm-log>li{overflow-wrap:anywhere}
@media (max-width:760px){
.rm-lanes{grid-template-columns:1fr}
.rm-acts .select{max-width:100%}
}
`;
