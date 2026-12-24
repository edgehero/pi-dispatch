/** What a project's spend, last day and newest runs still draw with (panels/project.mjs, on its Overview), using the published Pulse tokens (#751). Its Settings' rules are the design system's (`.wps`). */
export const PROJECT_CSS = String.raw`
.proj-kv { display:flex; align-items:baseline; gap:10px; flex-wrap:wrap; margin-bottom:var(--space-3); }
.proj-kv b { font-size:32px; line-height:36px; font-weight:800; letter-spacing:-.02em; }
.proj-kv>span { color:var(--ink-muted); font-size:13px; }
.proj-meter-label { margin-top:var(--space-2); font-size:12px; color:var(--ink-muted); text-align:right; }
.proj-note { margin-top:var(--space-3); font-size:13px; line-height:20px; overflow-wrap:anywhere; }
.proj-state { display:flex; gap:6px; align-items:flex-start; flex-wrap:wrap; font-size:13px; line-height:20px; }
.proj-state .ic { flex:none; margin-top:3px; }
.proj-state>span { min-width:0; flex:1; overflow-wrap:anywhere; }
[data-page="project"] a.code { color:var(--focus); }
@media(max-width:1100px) { [data-page="project"] .project-layout { grid-template-columns:minmax(0,1fr); } }
`;
