/** What a project's Settings page has beside the design system's `.wps` rules, using the published Pulse tokens (#751). */
export const PROJECT_CSS = String.raw`
[data-page="project"] a.code { color:var(--focus); }
@media(max-width:1100px) { [data-page="project"] .project-layout { grid-template-columns:minmax(0,1fr); } }
`;
