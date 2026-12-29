/**
 * What a calm page's lines have beside the design system (issues #1709 and #1711): the link at a card's top right that opens the rest at
 * its foot (`opensAtEnd`), and a line that opens under itself (`opensLine`), in the published Pulse tokens.
 */
export const LINES_CSS = `
.wf-card:has(> .opn) { position: relative; }
.wf-card:has(> .opn) > .wf-card__h, .wf-card:has(> .opn) > .ask1__w { padding-right: 112px; }
.opn > summary { position: absolute; top: 24px; right: 24px; list-style: none; cursor: pointer; font-size: 14px; line-height: 20px; }
.opn:not([open]) { position: absolute; inset: 0 0 auto; }
.opn > summary::-webkit-details-marker { display: none; }
.opn__b { display: grid; gap: 12px; margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
.cl-o > summary { display: flex; align-items: flex-start; gap: 12px; padding: 11px 0; font-size: 14.5px; line-height: 20px; list-style: none; cursor: pointer; }
.cl-o > summary::-webkit-details-marker { display: none; }
.cl-o > summary > .ic { flex: none; margin-top: 2px; }
.cl-o > summary > span:nth-child(2) { flex: 1; min-width: 0; font-weight: 600; }
.cl-o > summary > span > small { display: block; margin-top: 2px; font-weight: 400; line-height: 18px; }
.cl-o > summary::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.cl-o[open] > summary::after { transform: rotate(135deg); }
.cl--act > li > .act, .cl--act > li > .btn { flex: none; }
.cl--act > li > .wf-fold { flex-basis: 100%; margin-bottom: 10px; }
.cl--act > li:has(> .wf-fold) { flex-wrap: wrap; }
.cl small b { color: var(--ink); }
.ways--in { align-items: start; }
.ways--in > li:has(> .cl-o[open]) { grid-column: 1 / -1; order: 1; }
.ways--in .cl-o[open] > :not(summary) { margin-bottom: 14px; }
.ways--in .cl-o:not([open]) .btn { height: auto; white-space: normal; overflow-wrap: anywhere; }  /* a closed part has half a phone's width, and its buttons no more than that */
.ways--in .cl-o > :not(summary) a.link { display: inline; padding: 0; color: var(--focus); font-size: inherit; line-height: inherit; }  /* a link inside an opened part is a link, not a line */
.ways--in .cl-o > :not(summary) a.link::after { content: none; }
.ways--in .cl-o > :not(summary) small { display: block; }
.ways--in > li > a small { display: block; }  /* a way that leaves the page keeps its words on a phone, beside those that open here and keep theirs */
.nt:has(> .nt-l:first-child):not(:has(> .nt-l:first-child > section:not(:empty))) { grid-template-columns: minmax(0, 1fr); }  /* a reader whose left side holds nothing reads the right one over the whole width */
.nt > .nt-l:not(:has(> section:not(:empty))) { display: none; }
.cl-f > summary { margin-top: 14px; list-style: none; cursor: pointer; text-decoration: underline; text-underline-offset: 2px; }
.cl-f > summary::-webkit-details-marker { display: none; }
.cl-f[open] > .cl { margin-top: 10px; border-top: 1px solid var(--line); }
.ev-n > summary { cursor: pointer; font-size: 14px; line-height: 20px; }
.ev-n[open] > .field { margin-top: 10px; }
.rn-a time { white-space: normal; }  /* "yesterday 21:39" takes two lines in this narrow column */
.sets, .mrg, .mrf { overflow-wrap: anywhere; }
.au-o > summary, .au-p, .pw li > span { overflow-wrap: anywhere; }
.au-o > summary { list-style: none; cursor: pointer; }
.au-o > summary::-webkit-details-marker { display: none; }
.au-o > summary:hover > b { text-decoration: underline; text-underline-offset: 3px; }
.au-o[open] > summary::after { transform: rotate(135deg); }
.au-b { display: grid; gap: 12px; margin-top: 10px; padding: 14px; border-radius: 12px; background: var(--surface-2); }
.au > li:has(> .au-o[open]) { align-items: start; }
.au-k { display: grid; place-items: center; width: 38px; height: 22px; color: var(--tone-ink, var(--ink-muted)); }
.au--off > .au-o > summary > b, .au--off > .au-p > b { color: var(--ink-muted); }
.au small > code { overflow-wrap: anywhere; }
.pg-say { margin: 0; overflow-wrap: anywhere; font-size: 18px; line-height: 26px; font-weight: 700; }
@media (max-width: 760px) {
  .opn > summary { top: 18px; right: 18px; }
}
`;
