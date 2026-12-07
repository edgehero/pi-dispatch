/**
 * The Roadmap tab's own rules (issue #1254, `/projects/<id>/roadmap`), confined to its page by `pageCss()`. The lanes sit
 * side by side where there is room and stack on a phone; Not planned and Done are folded; every color is a token. A done
 * bar is muted, in the ok tint (dotted, uncoloured, when it was closed as not planned).
 */
export const ROADMAP_CSS = `
.rm-states{gap:var(--space-2)}
.rm-lanes{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:var(--space-3);align-items:start}
.rm-lane{min-width:0;border:1px solid var(--line);border-radius:var(--radius-md);padding:var(--space-2) var(--space-3);background:var(--surface)}
.rm-lane--now{border-color:var(--line-strong)}
.rm-lane--fold{grid-column:1/-1}
.rm-lane--fold>summary{cursor:pointer;list-style:none}
.rm-lane--fold>summary::-webkit-details-marker{display:none}
.rm-item--done .code{color:var(--ink-muted)}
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
.rm-chart{margin:var(--space-2) 0 var(--space-3)}
.rm-chart [data-roadmap-chart]{min-height:160px}
.rm-chart .vis-timeline{border:1px solid var(--line);border-radius:var(--radius-md);font-family:inherit;background:var(--surface);color:var(--ink)}
.rm-chart .vis-panel{border-color:var(--line)}
.rm-chart .vis-panel.vis-left,.rm-chart .vis-panel.vis-top{background:var(--surface)}
.rm-chart .vis-labelset .vis-label,.rm-chart .vis-foreground .vis-group{border-color:var(--line)}
.rm-chart .vis-labelset .vis-label{color:var(--ink)}
.rm-chart .vis-time-axis .vis-text{font-size:11px;color:var(--ink-faint)}
.rm-chart .vis-time-axis .vis-grid.vis-minor,.rm-chart .vis-time-axis .vis-grid.vis-major{border-color:var(--line)}
.rm-chart .vis-item.rm-bar{height:14px;border-width:1.5px;border-radius:4px;background:var(--surface);border-color:var(--ink);color:var(--ink)}
.rm-chart .vis-item.rm-bar--estimated{background:transparent;border-style:dashed;border-color:var(--ink-faint)}
.rm-chart .vis-item.rm-bar--past.rm-bar--running{background:var(--running);border-color:var(--running)}
.rm-chart .vis-item.rm-bar--past.rm-bar--parked{background:var(--parked);border-color:var(--parked)}
.rm-chart .vis-item.rm-bar--future.rm-bar--running{background:var(--running-tint);border-style:dashed;border-color:var(--running)}
.rm-chart .vis-item.rm-bar--future.rm-bar--parked{background:var(--parked-tint);border-style:dashed;border-color:var(--parked)}
.rm-chart .vis-item.rm-bar--held{background:var(--surface-2);border-style:dashed;border-color:var(--ink-faint)}
.rm-chart .vis-item.rm-bar--closed{opacity:.55}
.rm-chart .vis-item.rm-bar--done{background:var(--ok-tint);border-color:var(--ok);opacity:.7}
.rm-chart .vis-item.rm-bar--done.rm-bar--not-planned{background:var(--surface-2);border-style:dotted;border-color:var(--ink-faint)}
.rm-chart .vis-item.rm-bar--capped{border-left-style:dashed}
.rm-chart .vis-item.rm-bar.rm-bar--blocked{background-image:repeating-linear-gradient(135deg,transparent 0 4px,var(--attention) 4px 6px);border-color:var(--attention-ink)}
.rm-chart .vis-item.rm-bar--blocked:not(.rm-bar--running):not(.rm-bar--parked){background-color:var(--attention-tint)}
.rm-chart .vis-item .vis-item-overflow{position:static;overflow:visible;padding:0}
.rm-chart .vis-item.vis-range .vis-item-content{position:absolute;inset:0;width:100%;padding:0;transform:none!important;left:0!important}
.rm-bar__note{position:absolute;left:calc(100% + 6px);top:-2px;line-height:16px;white-space:nowrap;font-size:11px;font-weight:600;color:var(--ink-muted)}
.rm-bar__note--parked{color:var(--parked-ink)}
.rm-bar__note--blocked{color:var(--attention-ink)}
.rm-bar__note--running,.rm-bar__note--pull{color:var(--running-ink)}
.rm-bar__note--done{color:var(--ok-ink);font-weight:500}
.rm-bar__note--not-planned{font-weight:500}
.rm-chart .vis-label.rm-g-head,.rm-chart .vis-foreground .vis-group.rm-g-head{background:var(--surface-2)}
.rm-chart .vis-label.rm-g-head .vis-inner{font-weight:650}
.rm-chart .vis-label.vis-nesting-group:before{content:none}
.rm-chart .vis-label .vis-inner{padding:3px 10px}
.rm-g-label{display:inline-flex;gap:8px;align-items:baseline;max-width:300px;overflow:hidden;white-space:nowrap}
.rm-g-ref{font-family:var(--font-mono);font-weight:600;color:var(--running-ink)}
.rm-g-lane{flex:none;color:var(--ink-muted)}
.rm-g-why{min-width:0;color:var(--ink-muted);overflow:hidden;text-overflow:ellipsis}
.rm-chart .vis-label.vis-nested-group,.rm-chart .vis-label.vis-nested-group.vis-group-level-1{background:var(--surface)}
.rm-chart .vis-custom-time.today{background:none;width:0;border-left:1.5px dashed var(--failed-ink)}
.rm-chart .vis-custom-time.today::before{content:"today";position:absolute;top:0;left:4px;font-size:11px;font-weight:600;color:var(--failed-ink)}
.rm-toolbar{display:flex;flex-wrap:wrap;gap:10px;justify-content:space-between;align-items:center}
.rm-view{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.rm-view form{margin:0}
.rm-deps{list-style:none;margin:4px 0 0;padding:0;font-size:12px;color:var(--ink-muted)}
.rm-deps li{margin:0}
.rm-bar__ref{font-family:var(--font-mono)}
@media (max-width:760px){
.rm-chart{display:none}
.rm-lanes{grid-template-columns:1fr}
.rm-acts .select{max-width:100%}
}
`;
