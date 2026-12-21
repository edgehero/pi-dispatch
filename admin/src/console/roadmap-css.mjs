/**
 * The Roadmap tab's own rules (issue #1254, `/projects/<id>/roadmap`), confined to its page by `pageCss()`. The lanes sit
 * side by side where there is room and stack on a phone; Not planned and Done are folded; every color is a token.
 *
 * Issue #1291: the board (the lanes, or the Timeline) is a row of the page's whole width, and the cards beside it before
 * (Waiting for you, Drive, Goals, Settings) a grid under it, one column on a phone. Now, Next and Later share the row in
 * three equal columns (a grid of as many 220 px tracks as fit left a fourth track empty beside them, so each lane was
 * about 200 px wide on a desktop). References wrap inside their lane and in the Timeline's table (`.code` is `nowrap`
 * for the whole console, so `overflow-wrap` alone did nothing), and so do the chips that name one.
 * An item's Move folds to a small control at the end of its first line and opens to a row of its own; folded, its row is
 * not laid out at all (a closed `<details>` only hides its content, which a measure still lays out at the fold's width).
 *
 * Issue #1294: the board dragged (board-client.mjs marks the lanes `.rm-lanes--board`): an item says it can be picked up,
 * the place it will land is drawn as a dashed slot in the lane's own ink, the item in hand is lifted, items picked with
 * Cmd or Ctrl are tinted, and an empty lane keeps room to drop into. The line above the board says what moved, with its Undo.
 * The Move menu's buttons wrap in the fold as Move and Pin did, and a Gantt row's label says it can be dragged.
 *
 * Issue #1294, adding: under the lanes, the Add box is one row of fields that wraps on a phone; what was asked of the
 * host that keeps the roadmap is a list of lines, each with its chip and, once placed, its Undo; Not on the roadmap and
 * Make a new item fold as Not planned does, and their references and chips wrap as the lanes' do.
 *
 * Issue #1289: the chart's marks in the tones the RoadmapGantt card draws: a done bar, and an item a lane holds closed on
 * the forge, solid in the ok tone with its note in the ok ink (dotted, uncoloured, when it was closed as not planned);
 * blocked hatched in the attention tone; and a legend under the chart, each swatch drawn as its bar or arrow is.
 */
export const ROADMAP_CSS = `
.rm-states{gap:var(--space-2)}
.rm-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:var(--space-4);align-items:start;min-width:0}
.rm-lanes{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:var(--space-3);align-items:start}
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
.rm-lanes .code,.rm-deps .code,#p-roadmap-timeline td .code,#p-projects-timeline td .code{white-space:normal;overflow-wrap:anywhere;min-width:0}
.rm-lanes .chip{min-width:0;max-width:100%;height:auto;min-height:26px;padding-top:3px;padding-bottom:3px;white-space:normal;overflow-wrap:anywhere}
.rm-move{margin-left:auto;min-width:0}
.rm-move[open]{flex-basis:100%;margin-left:0}
.rm-move:not([open])>.rm-acts{display:none}
.rm-move>summary{display:inline-flex;align-items:center;gap:3px;height:26px;padding:0 8px;border-radius:var(--radius-pill);color:var(--ink-muted);font-size:12.5px;font-weight:600;cursor:pointer;list-style:none;white-space:nowrap}
.rm-move>summary::-webkit-details-marker{display:none}
.rm-move>summary:hover,.rm-move[open]>summary{color:var(--ink)}
.rm-move>summary>.ic{transition:transform .15s}
.rm-move[open]>summary>.ic{transform:rotate(180deg)}
.rm-lanes--board .rm-item[data-ref]:not([data-fixed]){cursor:grab}
.rm-lanes--dragging,.rm-lanes--dragging .rm-item{cursor:grabbing}
.rm-items--drop{min-height:44px;margin-top:var(--space-1);border:1px dashed var(--line);border-radius:var(--radius-md)}
.rm-items--drop:empty{display:block}
.rm-ghost{background:var(--surface-2);color:var(--ink-faint);outline:1.5px dashed var(--ink-faint);outline-offset:2px;border-radius:var(--radius-md)}
.rm-chosen{background:var(--surface-2)}
.rm-dragging{background:var(--surface);outline:1.5px solid var(--line-strong);border-radius:var(--radius-md)}
.rm-picked{background:var(--running-tint);border-radius:var(--radius-md)}
.rm-moved:not([hidden]){display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center;margin:0;padding:var(--space-2) var(--space-3);border:1px solid var(--line);border-radius:var(--radius-md);background:var(--surface)}
.rm-moved__s{min-width:0;overflow-wrap:anywhere}
.rm-noscript{margin:0;font-size:12px}
.rm-add{display:grid;gap:var(--space-2);margin-top:var(--space-3);min-width:0}
.rm-add>form.act{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:flex-end;margin:0;min-width:0}
.rm-add>form.act>.field{flex:0 1 auto;min-width:0}
.rm-add>form.act>.field:first-of-type{flex:1 1 220px}
.rm-add>form.act .select{width:auto;max-width:100%}
.rm-add .code{white-space:normal;overflow-wrap:anywhere;min-width:0}
.rm-add .chip{min-width:0;max-width:100%;height:auto;min-height:26px;padding-top:3px;padding-bottom:3px;white-space:normal;overflow-wrap:anywhere}
.rm-asks{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:var(--space-1)}
.rm-ask{display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center;min-width:0}
.rm-ask>span{min-width:0;overflow-wrap:anywhere}
.rm-ask form.act{margin:0}
.rm-notin>p,.rm-make p{margin:0 0 var(--space-2)}
.rm-make-form{display:grid;gap:var(--space-2);max-width:640px}
.rm-make-form>.btn{justify-self:start}
.rm-chart[data-roadmap-move] .vis-label.rm-g-row{cursor:grab}
.rm-chart .vis-label.vis-group-is-dragging,.rm-chart .vis-foreground .vis-group.vis-group-is-dragging{background:var(--surface-2)}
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
.rm-chart .vis-item.rm-bar--closed,.rm-chart .vis-item.rm-bar--done{background:var(--ok);border-color:var(--ok);border-style:solid}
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
.rm-bar__note--done,.rm-bar__note--closed{color:var(--ok-ink);font-weight:500}
.rm-bar__note--not-planned{font-weight:500}
.rm-chart .vis-label.rm-g-head,.rm-chart .vis-foreground .vis-group.rm-g-head{background:var(--surface-2)}
.rm-chart .vis-label.rm-g-head .vis-inner{font-weight:650}
.rm-g-kind{margin-left:8px;padding:1px 7px;border:1px solid var(--line);border-radius:var(--radius-pill);background:var(--surface);font-size:11px;font-weight:600;color:var(--ink-muted)}
.rm-chart .vis-label.vis-nesting-group:before{content:none}
.rm-chart .vis-label .vis-inner{padding:3px 10px}
.rm-g-label{display:inline-flex;gap:8px;align-items:baseline;max-width:min(460px,42vw);overflow:hidden;white-space:nowrap}
.rm-g-ref{flex:none;font-family:var(--font-mono);font-weight:600;color:var(--running-ink)}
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
.rm-legend{display:flex;flex-wrap:wrap;gap:6px 16px;margin:var(--space-2) 0 0;font-size:12px;color:var(--ink-muted)}
.rm-legend>li{display:inline-flex;align-items:center;gap:6px}
.rm-key{flex:none;display:inline-block;width:18px;height:10px;border:1.5px solid transparent;border-radius:3px}
.rm-key--done{background:var(--ok);border-color:var(--ok)}
.rm-key--running{background:var(--running);border-color:var(--running)}
.rm-key--parked{background:var(--parked);border-color:var(--parked)}
.rm-key--waits{background:var(--parked-tint);border-style:dashed;border-color:var(--parked)}
.rm-key--held{background:var(--surface-2);border-style:dashed;border-color:var(--ink-faint)}
.rm-key--blocked{background:repeating-linear-gradient(135deg,var(--attention-tint) 0 3px,var(--attention) 3px 5px);border-color:var(--attention-ink)}
.rm-key--forecast{background:var(--surface);border-color:var(--ink)}
.rm-key--estimated{background:transparent;border-style:dashed;border-color:var(--ink-faint)}
.rm-key--not-planned{background:var(--surface-2);border-style:dotted;border-color:var(--ink-faint)}
.rm-key--forge,.rm-key--flow{width:20px;height:0;border:0;border-top:2px solid var(--ink-muted);border-radius:0}
.rm-key--forge{border-top-color:var(--attention-ink)}
@media (max-width:760px){
.rm-chart{display:none}
.rm-add>form.act>.field{flex:1 1 100%}
.rm-add>form.act .select{width:100%}
.rm-lanes{grid-template-columns:1fr}
.rm-acts .select{max-width:100%}
.rm-cards{gap:12px}
}
`;

/**
 * Issue #1363: a project's Roadmap tab is drawn from bundle.css alone (the WorkRoadmap card's `.rms`, `.rm` and `.gt-*`), but
 * for what the board does while it is dragged, which no card draws: an item says it can be picked up, the place it will land
 * is a dashed slot, the item in hand is lifted, items picked with Cmd or Ctrl are tinted, an empty lane keeps room to drop
 * into (board-client.mjs), and the line above the board that says what moved, with its Undo (script.mjs). The same rules as
 * the old tab's, on the card's ground.
 */
export const ROADMAP_TAB_CSS = `
.rm-lanes--board .rm-item[data-ref]:not([data-fixed]){cursor:grab}
.rm-lanes--dragging,.rm-lanes--dragging .rm-item{cursor:grabbing}
.rm-items--drop{min-height:44px;border:1px dashed var(--line-strong);border-radius:var(--radius-md)}
.rm-items--drop:empty{display:block}
.rm-ghost{background:var(--surface-2);color:var(--ink-faint);outline:1.5px dashed var(--ink-faint);outline-offset:2px}
.rm-chosen{background:var(--surface-2)}
.rm-dragging{background:var(--surface);outline:1.5px solid var(--line-strong)}
.rm-picked{background:var(--running-tint)}
.rm-moved:not([hidden]){display:flex;flex-wrap:wrap;gap:var(--space-2);align-items:center;margin:0;padding:var(--space-2) var(--space-3);border-radius:var(--radius-md);background:var(--surface)}
.rm-moved__s{min-width:0;overflow-wrap:anywhere}
`;

/**
 * Projects > Lists (the RoadmapLists card) beside the Roadmap tab's own rules: each declared list one row that wraps
 * (its name, its id, its projects, its limit, the note of a list its projects' jobs and residents may not move), the one
 * drawn whole marked as the current page; and the forms to add and change one, a column of fields no wider than a form
 * reads well at. The forms' checkbox (issue #1346) is the answer form's: the box at the top of a label that
 * wraps, since its words are a sentence wider than a phone's form.
 */
export const LISTS_CSS = `
.ls-row{flex-wrap:wrap;height:auto;padding-top:4px;padding-bottom:4px;min-width:0}
.ls-name{font-weight:600;overflow-wrap:anywhere;min-width:0}
.ls-name[aria-current="page"]{color:var(--ink);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px}
.ls-projects{display:inline-flex;flex-wrap:wrap;gap:4px;min-width:0}
.ls-row .code{white-space:normal;overflow-wrap:anywhere}
.ls-add,.ls-edit{margin-top:var(--space-3)}
.ls-form{display:grid;gap:var(--space-2);max-width:640px}
.ls-form>.btn{justify-self:start}
.ls-ptag{text-decoration:none;margin-right:4px}
.ls-note{min-width:0;overflow-wrap:anywhere}
.ls-switch{display:grid;gap:var(--space-1);min-width:0}
.ls-check{display:flex;align-items:flex-start;gap:var(--space-2);min-width:0;font-size:13px;line-height:19px;color:var(--ink)}
.ls-check>input{flex:none;width:16px;height:16px;margin:2px 0 0;accent-color:var(--primary)}
.ls-check>span{min-width:0;overflow-wrap:anywhere}
.ls-switch>p{margin:0;font-size:12px}
#p-list-about .rm-acts{margin-top:var(--space-3)}
#p-list-lanes .rm-states{margin-bottom:var(--space-3)}
`;
