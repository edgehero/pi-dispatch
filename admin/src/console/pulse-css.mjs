/**
 * The Pulse design system's one stylesheet (issue #737): `design/system/components/bundle.css`, pasted VERBATIM.
 * Not one byte is edited here, so the console and the design it was drawn from cannot drift apart unnoticed: the
 * stylesheet test pins the string's sha256 to the file's. A change to the look lands in the design first and is pasted
 * again, or goes in a rule after this one (`page-css.mjs` for the shell and a page), never here. The design may run ahead of this paste by one recorded version
 * (`admin/test/design-folder.test.mjs`, `DESIGN_CSS_WAITING_SHA256`), and never by more.
 *
 * A string module for `style.mjs`'s reason: `dist/console.mjs` ships as one file. The file holds no backtick, `${`,
 * backslash, `<`, `url(` or `@import` (checked when it was pasted, and by the stylesheet test on the whole served
 * stylesheet), so the template literal below is the file's text exactly and the stylesheet fetches nothing.
 */

/** The sha256 of `PULSE_CSS` as UTF-8, which is the sha256 of `components/bundle.css` itself. */
export const PULSE_CSS_SHA256 = "03643f7b40f76b8ec6c9128ed31dd87c801e8d6870096b3713cd369abbf25263";

/** `components/bundle.css`, every byte. */
export const PULSE_CSS = `/* pi-dispatch console, Pulse. One stylesheet for every page.
   Every value is a token. No style attributes anywhere: levels and positions are SVG attributes,
   tones are classes that set --tone*, phone layouts are media queries. */

/* ============ base ============ */
*, *::before, *::after { box-sizing: border-box; }
html { color-scheme: light; }
[data-theme="dark"] { color-scheme: dark; }
body { margin: 0; background: var(--canvas); color: var(--ink); font-family: var(--font-sans); font-size: 14px; line-height: 20px; -webkit-font-smoothing: antialiased; }
/* Tabular figures on numbers only: on running text they also widen hyphens, so an id like gh-2f6a reads "gh - 2f6a". */
.kpi b, .big__n, .count, .cap__v, .meterrow__v, .ticket b, .tx__t, .tbl td.num, .tbl .when, .wb-t, .tax, .tnowcap-t, .tp-sub, .tp-sub2, .tp-sub3, time { font-variant-numeric: tabular-nums; }
a { color: inherit; }
button, input, textarea, select { font: inherit; color: inherit; }
:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
h1, h2, h3, h4, p, figure, blockquote { margin: 0; }
ul, ol { margin: 0; padding: 0; list-style: none; }
.code { font-family: var(--font-mono); font-size: 13px; font-weight: 500; white-space: nowrap; }
.muted { color: var(--ink-muted); }
.faint { color: var(--ink-faint); }
.sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
.sprite { position: absolute; width: 0; height: 0; overflow: hidden; }
.skip { position: absolute; left: 16px; top: -60px; z-index: 9; padding: 10px 16px; border-radius: var(--radius-pill); background: var(--primary); color: var(--on-primary); font-weight: 650; }
.skip:focus { top: 12px; }
.link { color: var(--focus); font-weight: 600; text-decoration: none; }
.link:hover { text-decoration: underline; }

/* ============ tones ============ */
.tone-running   { --tone: var(--running);   --tone-ink: var(--running-ink);   --tone-tint: var(--running-tint);   --on-tone: var(--on-running); }
.tone-parked    { --tone: var(--parked);    --tone-ink: var(--parked-ink);    --tone-tint: var(--parked-tint);    --on-tone: var(--on-parked); }
.tone-failed    { --tone: var(--failed);    --tone-ink: var(--failed-ink);    --tone-tint: var(--failed-tint);    --on-tone: var(--on-failed); }
.tone-refused   { --tone: var(--refused);   --tone-ink: var(--refused-ink);   --tone-tint: var(--refused-tint);   --on-tone: var(--on-refused); }
.tone-attention { --tone: var(--attention); --tone-ink: var(--attention-ink); --tone-tint: var(--attention-tint); --on-tone: var(--on-attention); }
.tone-ok        { --tone: var(--ok);        --tone-ink: var(--ok-ink);        --tone-tint: var(--ok-tint);        --on-tone: var(--on-ok); }
.tone-idle      { --tone: var(--idle);      --tone-ink: var(--ink-muted);     --tone-tint: var(--idle-tint);      --on-tone: var(--ink); }

/* ============ icons ============ */
.ic { width: 18px; height: 18px; flex: none; }
.ic--sm { width: 14px; height: 14px; }
.ic--lg { width: 22px; height: 22px; }
.tinted { color: var(--tone-ink); }

/* ============ a page outside the shell: top line, title bar ============ */
.page { padding: var(--space-5) var(--space-6) var(--space-8); display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-4); }
.top { display: flex; align-items: center; gap: var(--space-3); }
.brandpill { display: inline-flex; align-items: center; gap: 10px; height: var(--control-h); padding: 0 18px 0 6px; border-radius: var(--radius-pill); background: var(--surface); font-weight: 750; font-size: 16px; text-decoration: none; flex: none; }
.brandpill__m { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 50%; background: var(--primary); color: var(--on-primary); font-weight: 800; font-size: 14px; }
.top__end { margin-left: auto; display: flex; align-items: center; gap: var(--space-2); flex: none; }
.roundbtn { display: inline-flex; align-items: center; justify-content: center; width: var(--control-h); height: var(--control-h); border-radius: 50%; border: 0; background: var(--surface); color: var(--ink-muted); cursor: pointer; flex: none; }
.roundbtn:hover { color: var(--ink); }
.live { display: inline-flex; align-items: center; gap: 7px; height: var(--control-h); padding: 0 16px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ok-ink); font-size: 13px; font-weight: 650; white-space: nowrap; }
.live .dot { background: var(--ok); box-shadow: 0 0 0 3px var(--ok-tint); }
.live--retry { color: var(--attention-ink); }
.live--retry .dot { background: var(--attention); box-shadow: 0 0 0 3px var(--attention-tint); }
.live--off { color: var(--ink-muted); }
.live--off .dot { background: var(--idle); box-shadow: none; }
.avatar { display: inline-flex; align-items: center; justify-content: center; width: 36px; height: 36px; border-radius: 50%; background: var(--surface-3); color: var(--ink); font-size: 13px; font-weight: 700; flex: none; }
.titlebar { display: flex; align-items: center; gap: var(--space-4); flex-wrap: wrap; margin: var(--space-3) 0 var(--space-2); }
.titlebar h1 { font-size: 44px; line-height: 48px; font-weight: 800; letter-spacing: -0.03em; }
.titlebar__sub { color: var(--ink-muted); font-size: 15px; }
.titlebar__lead { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.back { display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 14px 0 10px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-muted); font-size: 13px; font-weight: 650; text-decoration: none; align-self: flex-start; }
.back:hover { color: var(--ink); }

/* ============ filter pills ============ */
.fpill { display: inline-flex; align-items: center; gap: 6px; height: var(--control-h); padding: 0 18px; border: 0; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-muted); font-size: 14px; white-space: nowrap; cursor: pointer; }
.fpill b { color: var(--ink); font-weight: 650; }
.fpill--on { background: var(--primary); color: var(--on-primary); }
.fpill--on b { color: var(--on-primary); }
.projseg { display: inline-flex; align-items: center; gap: 2px; height: var(--control-h); padding: 0 5px 0 16px; border-radius: var(--radius-pill); background: var(--surface); }
.projseg__l { margin-right: 8px; color: var(--ink-muted); font-size: 14px; }
.projseg button { display: inline-flex; align-items: center; gap: 6px; height: 38px; padding: 0 12px; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink); font-size: 13px; font-weight: 650; cursor: pointer; }
.projseg button b { color: var(--ink-muted); font-weight: 600; font-size: 12px; }
.projseg [aria-pressed="true"] { background: var(--primary); color: var(--on-primary); }
.projseg [aria-pressed="true"] b { color: var(--on-primary); opacity: .75; }
.search { display: flex; align-items: center; gap: 10px; height: var(--control-h); padding: 0 18px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-muted); min-width: 0; }
.search input { flex: 1; min-width: 0; border: 0; background: transparent; outline: 0; }
.search input::placeholder { color: var(--ink-faint); }
.filterbar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }

/* ============ cards ============ */
.card { background: var(--surface); border-radius: var(--radius-lg); padding: var(--space-5); min-width: 0; }
.card__head { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); flex-wrap: wrap; }
.card__head h2 { font-size: 17px; line-height: 24px; font-weight: 650; }
.card__head .end { margin-left: auto; display: flex; align-items: center; gap: var(--space-2); }
.card__sub { color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 500; }
.card--flush { padding: 0; overflow: hidden; }
.card--flush > .card__head { padding: var(--space-5) var(--space-5) 0; }
/* A flush card's own sentence (a bare paragraph or a .note right in the card): the head's side padding, and room under
   the last one, so the rounded corner never clips it. No specificity, so a page's own class for it wins. */
:where(.card--flush > p:not([class]), .card--flush > p.note) { padding: 0 var(--space-5); }
:where(.card--flush > p:not([class]):last-child, .card--flush > p.note:last-child) { padding-bottom: var(--space-5); }
.card--tint { background: var(--tone-tint); }
.card--ring { box-shadow: inset 0 0 0 2px var(--tone); }
.cards-4 { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--space-4); }
.cards-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); }
.cards-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-4); }
.cols { display: grid; grid-template-columns: minmax(0, 1fr) var(--side-w); gap: var(--space-4); align-items: start; }
.stack { display: grid; gap: var(--space-4); min-width: 0; align-content: start; }

/* ============ big numbers ============ */
.kpi { display: flex; align-items: baseline; gap: 8px; margin-bottom: var(--space-3); flex-wrap: wrap; }
.kpi b { font-size: 40px; line-height: 44px; font-weight: 800; letter-spacing: -0.03em; }
.kpi span { color: var(--ink-muted); font-weight: 600; font-size: 13px; }
.bigpair { display: grid; grid-template-columns: 1fr 1fr; gap: var(--space-3); }
.big { display: flex; flex-direction: column; text-decoration: none; }
.big__n { display: flex; align-items: center; gap: 8px; font-size: 40px; line-height: 44px; font-weight: 800; letter-spacing: -0.03em; }
.big__l { font-size: 12px; font-weight: 600; color: var(--ink-muted); }
.tri { width: 0; height: 0; border-left: 7px solid transparent; border-right: 7px solid transparent; border-bottom: 11px solid var(--tone); }
.tri--down { border-bottom: 0; border-top: 11px solid var(--tone); }
.rows { display: grid; gap: 4px; }
.rows > li { min-width: 0; }
.rowpill { display: flex; align-items: center; gap: 8px; min-height: 32px; padding: 0 4px 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.rowpill > .ic { color: var(--tone-ink, var(--ink-muted)); }
.rowpill .code { font-size: 12px; color: var(--ink); }
.rowpill b { color: var(--ink); }
.rowpill .end { flex: none; }
.rowpill .end { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; }
.rowpill__act { margin-left: auto; height: 24px; padding: 0 10px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink); font-size: 12px; font-weight: 650; line-height: 24px; text-decoration: none; white-space: nowrap; }

/* ============ chips, tags, badges, dots ============ */
.chip { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px; border-radius: var(--radius-pill); background: var(--tone-tint, var(--surface-2)); color: var(--tone-ink, var(--ink-muted)); font-size: 12px; font-weight: 650; white-space: nowrap; }
.chip .ic { width: 13px; height: 13px; }
.wf-rest { color: var(--ink-muted); font-size: 12px; font-weight: 650; }  /* a row's chips past the second, in words of their size (#1325) */
.badge { display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 10px 0 8px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 12px; font-weight: 700; white-space: nowrap; }
.badge .ic { width: 13px; height: 13px; }
.badge--solid { background: var(--tone); color: var(--on-tone); }
.ptag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; background: var(--surface-3); color: var(--ink); font-size: 11px; font-weight: 700; letter-spacing: .01em; white-space: nowrap; flex: none; }
.vtag { display: inline-flex; align-items: center; height: 20px; padding: 0 7px; border-radius: 6px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink-muted); font-size: 11px; font-weight: 650; white-space: nowrap; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--tone, var(--idle)); flex: none; }
.count { display: inline-flex; align-items: center; justify-content: center; min-width: 20px; height: 20px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--tone, var(--surface-3)); color: var(--on-tone, var(--ink)); font-size: 12px; font-weight: 700; }
.tile { display: inline-flex; align-items: center; justify-content: center; width: 38px; height: 38px; border-radius: var(--radius-md); background: var(--tone-tint); color: var(--tone-ink); flex: none; }
.tile--sm { width: 28px; height: 28px; border-radius: 9px; }
.sls { display: inline-flex; gap: 4px; }
.sl { display: inline-block; width: 13px; height: 13px; border-radius: 50%; box-shadow: inset 0 0 0 2px var(--line-strong); }
.sl--run { background: var(--running); box-shadow: none; }
.sl--hold { background: var(--attention-tint); box-shadow: inset 0 0 0 2px var(--attention); }
kbd { padding: 1px 7px; border-radius: 6px; background: var(--surface-2); font: 600 11px/16px var(--font-sans); color: var(--ink-muted); }

/* ============ buttons ============ */
.btn { display: inline-flex; align-items: center; justify-content: center; gap: 7px; height: 38px; padding: 0 18px; border: 0; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--ink); font-size: 14px; font-weight: 650; text-decoration: none; white-space: nowrap; cursor: pointer; }
.btn--sm { height: 30px; padding: 0 13px; font-size: 13px; }
.btn--lg { height: var(--control-h); padding: 0 22px; font-size: 15px; }
.btn--primary { background: var(--primary); color: var(--on-primary); }
.btn--ghost { background: transparent; color: var(--ink-muted); padding: 0 10px; }
.btn--ghost:hover { color: var(--ink); }
.btn--answer { background: var(--parked); color: var(--on-parked); }
/* paid and destructive acts are outlined until the confirm step, then filled */
.btn--paid { background: var(--surface); box-shadow: inset 0 0 0 1.5px var(--attention); color: var(--ink); }
.btn--paid .ic { color: var(--attention-ink); }
.btn--danger { background: var(--surface); box-shadow: inset 0 0 0 1.5px var(--failed); color: var(--failed-ink); }
.btn--confirm { background: var(--primary); color: var(--on-primary); }
.btn--confirm-paid { background: var(--attention); color: var(--on-attention); }
.btn--confirm-danger { background: var(--failed); color: var(--on-failed); }
.btn--round { width: 38px; padding: 0; }
.btn--sm.btn--round { width: 30px; }
.btn[disabled], .btn[aria-disabled="true"] { opacity: .45; cursor: not-allowed; }

/* ============ fields ============ */
.field { display: grid; gap: 6px; min-width: 0; }
.field > label, .field__l { font-size: 12px; font-weight: 650; color: var(--ink-muted); }
.input, .select, .textarea { width: 100%; height: 42px; padding: 0 14px; border: 0; border-radius: var(--radius-md); background: var(--surface-2); box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink); font-size: 14px; }
.input::placeholder, .textarea::placeholder { color: var(--ink-faint); }
.select { appearance: none; padding-right: 36px; text-overflow: ellipsis; background-image: linear-gradient(45deg, transparent 50%, var(--ink-muted) 50%), linear-gradient(135deg, var(--ink-muted) 50%, transparent 50%); background-position: right 18px top 19px, right 13px top 19px; background-size: 5px 5px; background-repeat: no-repeat; }
.textarea { height: auto; min-height: 92px; padding: 12px 14px; resize: vertical; line-height: 20px; }
.input--code { font-family: var(--font-mono); font-size: 13px; }
.field__hint { font-size: 12px; color: var(--ink-muted); }
.field__err { display: flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; color: var(--failed-ink); }
.field--err .input, .field--err .textarea { box-shadow: inset 0 0 0 2px var(--failed); }
.formrow { display: flex; gap: var(--space-3); align-items: flex-end; flex-wrap: wrap; }

/* ============ tables ============ */
.tbl-wrap { overflow-x: auto; }
.tbl { width: 100%; border-collapse: separate; border-spacing: 0; font-size: 13px; }
.tbl th { position: sticky; top: 0; padding: 10px 12px; background: var(--surface); text-align: left; font-size: 12px; font-weight: 650; color: var(--ink-muted); white-space: nowrap; border-bottom: 1px solid var(--line); }
.tbl td { padding: 11px 12px; border-bottom: 1px solid var(--line); vertical-align: middle; }
.tbl tr:last-child td { border-bottom: 0; }
.tbl th:first-child, .tbl td:first-child { padding-left: var(--space-5); }
.tbl th:last-child, .tbl td:last-child { padding-right: var(--space-5); }
.tbl .num { text-align: right; white-space: nowrap; }
.tbl .id { white-space: nowrap; }
.tbl .id a { font-family: var(--font-mono); font-weight: 650; text-decoration: none; }
.tbl .id a:hover { text-decoration: underline; }
.tbl .when { white-space: nowrap; color: var(--ink-muted); }
.tbl .mkc { width: 18px; padding-right: 0; }  /* the status slot's own column, the first (#1325) */
/* "Mon 17:39" is one word. A whole instant is long: the script writes it in two (its date, then its clock and zone), and it breaks between them alone (#1325) */
time:not([data-time="exact"]), time > span { white-space: nowrap; }
.tbl .tgt a { font-weight: 600; text-decoration: none; }
.tbl .tgt a:hover { text-decoration: underline; }
.tbl .reason { display: block; margin-top: 3px; color: var(--ink-muted); font-size: 12px; line-height: 16px; max-width: 360px; }
.wt .reason { display: block; margin-top: 3px; color: var(--ink-muted); font-size: 12px; line-height: 16px; max-width: 360px; }  /* an outcome's reason under its badge, as in .tbl */
.tbl tbody tr:hover td { background: var(--surface-2); }
.tbl tr.row--attention td, .tbl tbody tr.row--attention:hover td { background: var(--attention-tint); }
.tbl tr.row--failed td, .tbl tbody tr.row--failed:hover td { background: var(--failed-tint); }
.note { display: block; margin-top: 3px; font-size: 12px; line-height: 16px; color: var(--ink-muted); }
.tbl .act { text-align: right; white-space: nowrap; }
.tbl-foot { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-5); border-top: 1px solid var(--line); font-size: 13px; color: var(--ink-muted); }
.pager { margin-left: auto; display: inline-flex; gap: 6px; }

/* ============ facts ============ */
.facts { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 var(--space-6); }
.facts--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.facts--1 { grid-template-columns: minmax(0, 1fr); }
.fact { display: grid; grid-template-columns: 128px minmax(0, 1fr); gap: var(--space-3); padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 13px; }
.fact dt { color: var(--ink-muted); }
.fact dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }

/* ============ levels: ring, bar, capsule, dot matrix ============ */
.ring { display: block; }
.ring__track { fill: none; stroke: var(--dot-off); }
.ring__arc { fill: none; stroke: var(--tone); stroke-linecap: round; }
.ring__hold { stroke: var(--ink-faint); stroke-width: 2; }
.pbar { display: block; width: 100%; height: 8px; overflow: visible; }
.pbar__bed { fill: var(--dot-off); }
.pbar__fill { fill: var(--tone); }
.pbar__hold { stroke: var(--ink-faint); stroke-width: 2; }
.pnone { display: block; height: 8px; border-radius: 4px; background: repeating-linear-gradient(90deg, var(--running-tint) 0 6px, var(--dot-off) 6px 12px); }
.capbars { display: flex; justify-content: space-between; padding: 0 var(--space-3); }
.cap { display: flex; flex-direction: column; align-items: center; gap: 8px; }
.cap__rail { stroke: var(--line); stroke-width: 2; }
.cap__hold { fill: var(--surface); stroke: var(--ink-faint); stroke-width: 2; }
.cap__pill { fill: var(--tone); }
.cap__v { font-size: 13px; font-weight: 800; fill: var(--on-tone); }
.cap__l { display: flex; flex-direction: column; align-items: center; font-size: 11px; line-height: 14px; color: var(--ink-muted); text-align: center; }
.cap__l b { font-size: 12px; color: var(--ink); font-weight: 650; }
.meterrow { display: grid; grid-template-columns: minmax(0, 150px) minmax(0, 1fr) auto; align-items: center; gap: var(--space-3); padding: 8px 0; }
.meterrow__l { display: flex; flex-direction: column; font-size: 13px; line-height: 17px; min-width: 0; }
.meterrow__l small { font-size: 11px; color: var(--ink-muted); }
.meterrow__v { font-size: 13px; font-weight: 700; white-space: nowrap; text-align: right; }
.meterrow__v span { color: var(--ink-muted); font-weight: 500; }
.sd { display: grid; grid-template-columns: repeat(16, 1fr); gap: 3px; height: 76px; }
.sd__c { display: flex; flex-direction: column-reverse; align-items: center; gap: 3px; }
.sd__c i { width: 8px; height: 8px; border-radius: 50%; background: var(--dot-off); }
.sd__c i.on { background: var(--ok); }
.axis { display: flex; justify-content: space-between; margin-top: 6px; font-size: 11px; color: var(--ink-faint); }
.keyrow { display: flex; flex-wrap: wrap; gap: 8px var(--space-4); margin-top: var(--space-3); font-size: 12px; color: var(--ink-muted); }
.keyrow > span { display: inline-flex; align-items: center; gap: 6px; }
.k { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--tone); }
.lg { display: inline-block; width: 18px; height: 10px; border-radius: 5px; }
.lg--ok { background: var(--surface-3); } .lg--done { background: var(--line-strong); } .lg--rv { background: var(--review); } .lg--run { background: var(--running); } .lg--parked { background: var(--parked); } .lg--failed { background: var(--failed); }
.lg--ref { width: 10px; background: var(--refused); } .lg--hold { background: var(--attention-tint); box-shadow: inset 0 0 0 1.5px var(--attention); }
.lg--wait { box-shadow: inset 0 0 0 1.5px var(--line-strong); }

/* ============ phases ============ */
.phases { display: flex; gap: 4px; counter-reset: ph; }
.phases li { flex: 1 1 0; min-width: 0; counter-increment: ph; }
.phases .is-now { flex-grow: 2.2; }
.phases .bar { display: flex; gap: 2px; height: 12px; padding: 2px; border-radius: var(--radius-pill); background: var(--dot-off); }
.phases .bar i { flex: 1 1 0; border-radius: var(--radius-pill); }
.phases .is-done .bar { background: var(--running); }
.phases .is-now .bar { background: var(--running-tint); box-shadow: inset 0 0 0 1.5px var(--running); }
.phases .is-now .bar i { box-shadow: inset 0 0 0 1.5px var(--running); opacity: .55; }
.phases .is-now .bar i.on { background: var(--running); box-shadow: none; opacity: 1; }
.phases .name { display: block; margin-top: 6px; font-size: 12px; line-height: 16px; color: var(--ink-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.phases .name::before { content: counter(ph); margin-right: 6px; color: var(--ink-faint); font-weight: 700; }
.phases .is-now .name { color: var(--ink); font-weight: 650; }
.phases .is-done .name { color: var(--running-ink); }

/* ============ pill timeline (SVG rows) ============ */
.tl-wrap { overflow-x: auto; overflow-y: hidden; }
.tl { display: grid; grid-template-columns: 124px minmax(0, 1fr); align-items: center; }
.tl__h { display: flex; flex-direction: column; align-items: flex-start; gap: 3px; align-self: stretch; padding-top: 11px; }
.tl__h--first, .tl__r--first { border-top: 1px solid var(--line); }
.tl__repo { font-size: 11px; color: var(--ink-faint); line-height: 14px; }
.tl__r { display: block; width: 100%; overflow: visible; }
.tl-future { fill: var(--surface-2); }
.tband { font-size: 11px; font-weight: 650; fill: var(--ink-faint); }
.tband--in { fill: var(--ink-muted); }
.tg { stroke: var(--line); stroke-dasharray: 3 4; }
.tnow { stroke: var(--running); stroke-width: 2; }
.tp--ok { fill: var(--surface-3); }
.tp--rv { fill: var(--review); }
.tp--run { fill: var(--running); }
.tp--parked { fill: var(--parked); }
.tp--failed { fill: var(--failed); }
.tp--held { fill: var(--attention-tint); stroke: var(--attention); stroke-width: 1.5; stroke-dasharray: 5 3; }
.tp--wait { fill: var(--surface); stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 5 4; }
.tp-l { font-family: var(--font-mono); font-size: 12px; font-weight: 600; fill: var(--ink); }
.tp-l--run { fill: var(--on-running); } .tp-l--rv { fill: var(--on-review); } .tp-l--parked { fill: var(--on-parked); } .tp-l--hold { fill: var(--attention-ink); }
.tp-l--out-run { fill: var(--running-ink); } .tp-l--out-failed { fill: var(--failed-ink); }
.tp-l--ref { fill: var(--refused-ink); font-family: var(--font-sans); font-weight: 650; }
.tp-sub { font-family: var(--font-sans); font-weight: 500; fill-opacity: .85; }
.tp-sub2 { font-family: var(--font-sans); font-weight: 500; fill: var(--ink-muted); }
.tp-sub3 { font-family: var(--font-sans); font-weight: 600; }
.tp-ref { fill: var(--refused-tint); stroke: var(--refused); stroke-width: 1.5; }
.tp-ref-g { color: var(--refused-ink); }
.tp-wait-g { color: var(--ink-muted); }
.tail { stroke: var(--parked); stroke-width: 2.5; stroke-dasharray: 1 5; stroke-linecap: round; }
.tail-t { font-size: 11px; font-weight: 650; fill: var(--parked-ink); }
.dep { stroke: var(--ink-muted); stroke-width: 1.6; }
.arrowhead { fill: var(--ink-muted); }
.gapline { stroke: var(--line-strong); stroke-width: 1.5; stroke-dasharray: 2 3; }
.tax { font-size: 11px; font-weight: 500; fill: var(--ink-faint); }
.tnowcap { fill: var(--running); }
.tnowcap-t { font-size: 11px; font-weight: 700; fill: var(--on-running); }

/* ============ waitlists ============ */
.wbar { display: block; width: 100%; }
.wb { stroke: var(--surface); stroke-width: 3; }
.wb--0, .wb--2 { fill: var(--surface-3); } .wb--1, .wb--3 { fill: var(--dot-off); }
.wb-g { color: var(--ink-muted); }
.wb-t { font-size: 13px; font-weight: 800; fill: var(--ink); }
.wl { display: flex; flex-direction: column; gap: var(--space-3); }
.wl__g { display: grid; gap: 6px; }
.wl__h { display: flex; align-items: center; gap: 10px; font-size: 14px; }
.wl__h .count { margin-left: auto; }
.wl__l { padding-left: 38px; display: grid; gap: 4px; }
.wl__l li { display: flex; align-items: center; gap: 8px; min-height: 34px; padding: 4px 4px 4px 8px; border-radius: 12px; background: var(--surface-2); font-size: 12px; }
.wl__l .code { font-size: 12px; font-weight: 650; }
.wl__t { flex: 1; color: var(--ink-muted); line-height: 16px; }
.qrow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.qp { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; color: var(--ink-muted); }
.qp b { color: var(--ink); font-size: 12px; }

/* ============ host rows ============ */
.hosts { display: grid; gap: 6px; }
.hostrow { display: grid; grid-template-columns: 10px minmax(0, 1fr) auto 56px auto; grid-template-areas: "d n s b p" ". x x x x"; align-items: center; gap: 4px 12px; padding: 12px 12px 12px 16px; border-radius: 18px; background: var(--surface-2); }
.hostrow > .dot { grid-area: d; } .hostrow__n { grid-area: n; } .hostrow .sls { grid-area: s; } .hostrow__beat { grid-area: b; } .hostrow__p { grid-area: p; display: flex; gap: 4px; }
.hostrow__n { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.hostrow__n span { font-size: 12px; color: var(--ink-muted); }
.hostrow__beat { display: inline-flex; align-items: center; justify-content: flex-end; gap: 3px; font-size: 12px; font-weight: 650; color: var(--tone-ink, var(--ink-muted)); }
.hostrow__x { grid-area: x; display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--ink-muted); }
.hostrow__x > span { display: inline-flex; align-items: center; gap: 5px; }
.hostrow__x .tinted { font-weight: 600; }

/* ============ outcome banner and banners ============ */
.banner { display: flex; flex-wrap: wrap; gap: 4px var(--space-4); align-items: center; padding: var(--space-4) var(--space-5); border-radius: var(--radius-lg); background: var(--tone-tint); }
.banner .tile { background: var(--surface); }
.banner__t { font-size: 15px; font-weight: 700; color: var(--ink); }
.banner__s { font-size: 13px; color: var(--ink-muted); }
.banner__s b { color: var(--ink); font-weight: 600; }
.banner__s .code, .wf-lines .code { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }  /* whole on the next line where it fits one, and only what is longer than a line breaks inside itself */
.banner > .tile { flex: none; }
.banner > div { flex: 1 1 min(340px, calc(100% - 64px)); min-width: 0; }  /* its text keeps 340px, or what a phone has beside the tile: buttons that do not fit beside that stand under it (#1771) */
.banner > .banner__act { display: flex; flex: 0 1 auto; flex-wrap: wrap; gap: 6px; align-items: center; max-width: 100%; }
.banner--sm { padding: 10px 14px; border-radius: var(--radius-md); }
.banner--sm .tile { width: 28px; height: 28px; border-radius: 9px; }
.outcome { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: var(--space-5); align-items: center; padding: var(--space-6); border-radius: var(--radius-lg); background: var(--tone-tint); }
.outcome__mark { display: flex; align-items: center; justify-content: center; width: 64px; height: 64px; border-radius: 22px; background: var(--tone); color: var(--on-tone); }
.outcome__mark .ic { width: 30px; height: 30px; }
.outcome__w { font-size: 13px; font-weight: 700; color: var(--tone-ink); }
.outcome__t { font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -0.02em; }
.outcome__n { margin-top: 6px; font-size: 14px; color: var(--ink-muted); }
.outcome__n b { color: var(--ink); }
.outcome__act { display: flex; flex-direction: column; gap: 8px; align-items: stretch; }

/* ============ empty states ============ */
.empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: var(--space-8) var(--space-5); border-radius: var(--radius-md); background: var(--surface-2); text-align: center; color: var(--ink-muted); }
.empty .tile { margin-bottom: 4px; }
.empty b { color: var(--ink); font-size: 15px; }
.collapsed { display: block; min-height: 44px; padding: 12px var(--space-5); border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-muted); font-size: 13px; line-height: 20px; }
.collapsed > .ic { vertical-align: -3px; margin-right: 8px; }
.collapsed b { color: var(--ink); font-weight: 650; }

/* ============ command copy box ============ */
.cmd { min-width: 0; max-width: 100%; display: flex; align-items: center; gap: 10px; min-height: 40px; padding: 4px 4px 4px 14px; border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 13px; }
.cmd code { flex: 1; min-width: 0; overflow-x: auto; white-space: nowrap; }
.cmd .btn { font-family: var(--font-sans); }

/* ============ a host command folded below its button (#1293) ============ */
.fallback { margin-top: var(--space-2); border-radius: var(--radius-md); background: var(--surface-2); }
.fallback summary { display: flex; align-items: center; gap: 8px; padding: var(--space-2) var(--space-3); cursor: pointer; list-style: none; color: var(--ink-muted); font-size: 13px; font-weight: 600; }
.fallback summary::-webkit-details-marker { display: none; }
.fallback[open] summary .ic { transform: rotate(90deg); }
.fallback__b { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 0 var(--space-3) var(--space-3); }
.fallback__b > p { overflow-wrap: anywhere; }
.fallback .cmd { background: var(--surface); }

/* ============ diff preview and confirm bar ============ */
.diff { border-radius: var(--radius-md); background: var(--surface-2); font-family: var(--font-mono); font-size: 12.5px; line-height: 20px; overflow-x: auto; }
.diff__h { display: flex; align-items: center; gap: 8px; padding: 8px 14px; border-bottom: 1px solid var(--line); font-family: var(--font-sans); font-size: 12px; font-weight: 650; color: var(--ink-muted); }
.diff__b { padding: 8px 0; }
.diff__b > span { display: block; padding: 0 14px 0 34px; white-space: pre; position: relative; }
.diff--text .diff__b > span { padding: 0 14px; white-space: pre-wrap; overflow-wrap: anywhere; }  /* an answer or a message, not a file: it wraps, so a person reads all of what they send */
.diff--read .diff__b > span { white-space: pre-wrap; overflow-wrap: anywhere; }  /* lines a person approves: none runs out of sight, and the marks beside them stay */
.diff__b > span::before { position: absolute; left: 14px; color: var(--ink-faint); }
.diff__b .d-ctx { color: var(--ink-muted); }
.diff__b .d-del { background: var(--failed-tint); color: var(--ink); }
.diff__b .d-del::before { content: "-"; color: var(--failed-ink); font-weight: 700; }
.diff__b .d-add { background: var(--ok-tint); color: var(--ink); }
.diff__b .d-add::before { content: "+"; color: var(--ok-ink); font-weight: 700; }
.diff__b .d-gap { color: var(--ink-faint); }
.confirm { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--space-3); padding: var(--space-4) var(--space-5); border-radius: var(--radius-md); background: var(--surface); box-shadow: inset 0 0 0 2px var(--primary); }
.confirm--paid { box-shadow: inset 0 0 0 2px var(--attention); }
.confirm--danger { box-shadow: inset 0 0 0 2px var(--failed); }
.confirm__h { display: flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 700; }
.confirm__list { display: grid; gap: 4px; padding-left: 18px; list-style: disc; font-size: 13px; color: var(--ink-muted); }
.confirm__list b { color: var(--ink); }
.confirm__list .code { white-space: normal; overflow-wrap: anywhere; }
.confirm__undo { display: flex; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--ink-muted); }
.confirm__undo > .ic { margin-top: 3px; }  /* a long sentence wraps beside its glyph, which stays on its first line */
.confirm__undo b { color: var(--ink); }
.confirm__note { font-size: 13px; color: var(--ink-muted); }
.confirm__note b { color: var(--ink); }
.agent-policy { display: flex; align-items: flex-start; flex-wrap: wrap; gap: 6px 10px; padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface-2); color: var(--ink-muted); font-size: 13px; line-height: 19px; overflow-wrap: anywhere; }
.agent-policy b { color: var(--ink); }
.agent-policy .ic { flex: none; }
.confirm__act { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.ticket { margin-left: auto; font-size: 12px; color: var(--ink-muted); white-space: nowrap; }
.ticket b { font-family: var(--font-mono); color: var(--ink); }

/* ============ transcript ============ */
.tx { display: grid; gap: 6px; }
.tx__e { position: relative; display: grid; grid-template-columns: 150px minmax(0, 1fr) auto; gap: 4px var(--space-3); align-items: start; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); }
.tx__k { display: inline-flex; align-items: center; gap: 6px; font-size: 12px; font-weight: 700; color: var(--tone-ink, var(--ink-muted)); white-space: nowrap; }
.tx__k .code { font-size: 12px; color: var(--ink); }
.tx__t { font-size: 11px; color: var(--ink-muted); white-space: nowrap; text-align: right; }
.tx__b { min-width: 0; font-size: 13px; line-height: 19px; overflow-wrap: anywhere; }
.tx__b pre { margin: 6px 0 0; padding: 8px 10px; border-radius: 10px; background: var(--surface); font-family: var(--font-mono); font-size: 12px; line-height: 18px; white-space: pre-wrap; color: var(--ink-muted); }
.tx__b details summary { cursor: pointer; color: var(--ink-muted); font-size: 12px; font-weight: 600; list-style: none; }
.tx__b details summary::-webkit-details-marker { display: none; }
.tx__b details summary::before { content: "+ "; color: var(--ink-faint); }
.tx__b details[open] summary::before { content: "- "; }
.tx__e--assistant { background: var(--surface); box-shadow: inset 0 0 0 1px var(--line); }
.tx__e--user { background: var(--running-tint); }
.tx__e--error .tx__k { color: var(--failed-ink); }
.tx__e--note, .tx__e--compaction, .tx__e--restart, .tx__e--skipped, .tx__e--end { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.tx__trunc { display: inline-block; margin-left: 6px; font-size: 11px; font-weight: 650; color: var(--attention-ink); }

/* ============ segmented control ============ */
.seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: var(--radius-pill); background: var(--surface-2); }
.seg button, .seg a, .seg label { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 13px; border: 0; border-radius: var(--radius-pill); background: transparent; color: var(--ink-muted); font-size: 13px; font-weight: 650; text-decoration: none; cursor: pointer; white-space: nowrap; }
.seg [aria-pressed="true"], .seg [aria-current="page"], .seg label:has(input:checked) { background: var(--surface); color: var(--ink); box-shadow: 0 1px 2px rgba(0,0,0,.08); }
.tabs { display: flex; gap: 6px; flex-wrap: wrap; }
.tabs a { display: inline-flex; align-items: center; gap: 7px; height: 38px; padding: 0 16px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-muted); font-size: 14px; font-weight: 650; text-decoration: none; white-space: nowrap; }
.tabs a[aria-current="page"] { background: var(--primary); color: var(--on-primary); }

/* ============ hatch (SVG pattern in the sprite) ============ */
.hatch-bg { fill: var(--attention-tint); }
.hatch-ln { fill: var(--attention); }

/* ============ motion ============ */
@media (prefers-reduced-motion: no-preference) {
  .live .dot { animation: pulse 2.4s ease-in-out infinite; }
  @keyframes pulse { 50% { box-shadow: 0 0 0 6px var(--ok-tint); } }
}

/* ============ phone (390) ============ */
@media (max-width: 760px) {
  .page { padding: 12px var(--space-4) var(--space-8); gap: 12px; }
  .top { flex-wrap: wrap; gap: 8px; }
  .brandpill { height: 44px; }
  .top__end .live, .top__end .hide-phone { display: none; }
  .roundbtn { width: 44px; height: 44px; }
  .titlebar { margin: 4px 0 0; gap: 10px; }
  .titlebar h1 { font-size: 32px; line-height: 36px; }
  .cards-4, .cards-3, .cards-2, .cols { grid-template-columns: minmax(0, 1fr); }
  .card { padding: var(--space-4); border-radius: 22px; }
  .card--flush { padding: 0; }
  .card--flush > .card__head { padding: var(--space-4) var(--space-4) 0; }
  :where(.card--flush > p:not([class]), .card--flush > p.note) { padding-left: var(--space-4); padding-right: var(--space-4); }
  :where(.card--flush > p:not([class]):last-child, .card--flush > p.note:last-child) { padding-bottom: var(--space-4); }
  .projseg { max-width: 100%; overflow-x: auto; scrollbar-width: none; flex: none; }
  .tl-wrap .tl { min-width: 720px; }
  .capbars { flex-wrap: wrap; justify-content: space-around; row-gap: var(--space-4); padding: 0; }
  .cap { width: 25%; }
  .wl__l { padding-left: 0; }
  .wl__l li { flex-wrap: wrap; }
  .tl-wrap { margin: 0 calc(var(--space-4) * -1); padding: 0 var(--space-4); }
  .filterbar .search { flex: 1 1 100%; }
  .facts, .facts--3 { grid-template-columns: minmax(0, 1fr); }
  .fact { grid-template-columns: 108px minmax(0, 1fr); }
  .outcome { grid-template-columns: auto minmax(0, 1fr); padding: var(--space-4); gap: var(--space-3); }
  .outcome__mark { width: 48px; height: 48px; border-radius: 16px; }
  .outcome__t { font-size: 20px; line-height: 26px; }
  .outcome__act { grid-column: 1 / -1; flex-direction: row; flex-wrap: wrap; }
  /* tables become stacked rows; each cell names itself. A time may wrap there: a whole instant ran over the cell beside it (#1325) */
  .tbl--stack thead { display: none; }
  .tbl--stack, .tbl--stack tbody { display: block; }
  .tbl--stack tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px var(--space-4); border-bottom: 1px solid var(--line); }
  .tbl--stack td { display: block; padding: 0 !important; border: 0; }
  .tbl--stack td[data-l]::before { content: attr(data-l) " "; color: var(--ink-faint); font-size: 11px; font-weight: 650; }
  .tbl--stack .num { text-align: left; }
  /* a row's status slot starts its block, and what the row says stands clear of it (#1325) */
  .tbl--mk.tbl--stack tr { position: relative; padding-left: calc(var(--space-4) + 26px); }
  .tbl--mk.tbl--stack .mkc { position: absolute; top: 12px; left: var(--space-4); width: auto; }
  .tbl--stack .wide { grid-column: 1 / -1; }
  .tbl--stack .hide-phone { display: none; }
  .tbl--stack .when { white-space: normal; }
  .tbl--stack tr.row--failed { background: var(--failed-tint); }
  .tbl--stack tr.row--attention { background: var(--attention-tint); }
  .tbl--stack tr.row--failed td, .tbl--stack tr.row--attention td, .tbl--stack tbody tr:hover td { background: transparent; }
  .tx__e { grid-template-columns: minmax(0, 1fr) auto; }
  .tx__b { grid-column: 1 / -1; }
  .hostrow { grid-template-columns: 10px minmax(0, 1fr) auto; grid-template-areas: "d n b" ". s p" ". x x"; }
}

/* The top line of a page outside the shell (sign-in, an error): the brand at its start, the theme at its end. */
@media not all and (max-width:760px){.top{display:grid;grid-template-columns:max-content minmax(0,1fr);gap:var(--space-3)}.top>.brandpill{grid-row:1;grid-column:1}.top__end{grid-row:1;grid-column:2;min-width:0;margin-left:0;justify-content:flex-end}}

/* ============ the one shell (WorkShell, #1356): the sidebar, the top line and head, cards, marks, lanes and task cards ============ */
/* The Work first layout's kit, moved from the Work cards' page style (#1352). The old bar's rules above stay until #1366. */
.wf { display: grid; grid-template-columns: 248px minmax(0, 1fr); align-items: start; min-height: 100%; }
.wf--aside { grid-template-columns: 248px minmax(0, 1fr) 392px; }
.wf-side { display: flex; flex-direction: column; gap: 6px; padding: 20px 14px 24px; align-self: stretch; border-right: 1px solid var(--line); background: var(--surface); }
.wf-brand { display: inline-flex; align-items: center; gap: 10px; padding: 4px 8px 12px; color: var(--ink); font-size: 16px; font-weight: 750; text-decoration: none; }
.wf-new { justify-content: flex-start; gap: 8px; margin-bottom: 10px; }
.wf-new kbd, .wf-ask kbd { margin-left: auto; padding: 0 6px; border-radius: 5px; background: color-mix(in srgb, var(--line-strong) 22%, transparent); font: 600 11px/18px var(--font-sans); }
.wf-new kbd { color: inherit; }  /* its key on the act's fill, in the act's own ink */
.wf-nav { display: grid; gap: 2px; }
.wf-nav > a, .wf-projs > a, .wf-ask { display: flex; align-items: center; gap: 10px; height: 38px; padding: 0 10px; border-radius: 10px; color: var(--ink-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.wf-nav > a:hover, .wf-projs > a:hover, .wf-ask:hover { background: var(--surface-2); color: var(--ink); }
.wf-nav > a[aria-current="page"] { background: var(--surface-2); color: var(--ink); font-weight: 750; }
.wf-badge { margin-left: auto; display: inline-flex; align-items: center; justify-content: center; min-width: 22px; height: 20px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--parked); color: var(--on-parked); font-size: 12px; font-weight: 750; }
.wf-projs { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; min-width: 0; margin: 0 0 4px 22px; padding-left: 8px; border-left: 1px solid var(--line); }
.wf-projs > a { height: 30px; font-size: 13px; font-weight: 550; }
.wf-projs > a > span:not(.wf-pdot) { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }  /* a long project name is cut, never its number */
.wf-projs small { margin-left: auto; color: var(--ink-faint); font-size: 12px; }
.wf-pdot { flex: none; width: 8px; height: 8px; border-radius: 3px; background: var(--ink-faint); }
.wf-navh { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 18px; padding: 6px 10px 2px; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .06em; text-transform: uppercase; }
.wf-navh > a:not(.wf-health) { border-radius: var(--radius-sm); color: var(--ink-muted); text-decoration: none; }
.wf-navh > a:not(.wf-health):hover { color: var(--ink); text-decoration: underline; text-underline-offset: 3px; }
.wf-navh > a:not(.wf-health)[aria-current="page"] { color: var(--ink); text-decoration: underline; text-decoration-thickness: 2px; text-underline-offset: 3px; }
.wf-health { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; border-radius: var(--radius-sm); color: var(--tone-ink); font-size: 12px; font-weight: 650; letter-spacing: 0; text-transform: none; text-decoration: none; }
.wf-health .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--tone); }
.wf-nav--sys > a { height: 34px; font-size: 13.5px; }
.wf-foot { display: grid; gap: 8px; margin-top: 22px; padding-top: 14px; border-top: 1px solid var(--line); }
.wf-ask { color: var(--ink); background: var(--surface-2); }
.wf-me { display: flex; align-items: center; gap: 10px; padding: 4px 6px; font-size: 13px; line-height: 16px; }
.wf-me > span:last-child { display: grid; }
.wf-me small { color: var(--ink-muted); font-size: 11px; }
.wf-pi, .wf-av { display: inline-grid; place-items: center; width: 28px; height: 28px; border-radius: 50%; flex: none; font-size: 11px; font-weight: 800; }
.wf-pi { background: var(--ink); color: var(--surface); letter-spacing: -.02em; text-transform: none; }
.wf-av { background: var(--surface-3); color: var(--ink); }
.wf-me--remembered .wf-av { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--ink); }
.wf-pi--sm, .wf-av--sm { width: 22px; height: 22px; font-size: 9.5px; }
/* the person menu: the sidebar's foot opens in place, below its summary, in the page's flow (no layer, no shadow) */
.wf-menu > summary { list-style: none; border-radius: var(--radius-md); cursor: pointer; }
.wf-menu > summary::-webkit-details-marker { display: none; }
.wf-menu > summary:hover, .wf-menu[open] > summary { background: var(--surface-2); }
.wf-menu__b { display: grid; gap: 2px; margin-top: 6px; padding: 6px; border-radius: var(--radius-md); background: var(--surface-2); }
.wf-menu__l { margin: 0; padding: 4px 8px 6px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wf-menu__i { display: flex; align-items: center; gap: 10px; width: 100%; padding: 8px; border: 0; border-radius: var(--radius-md); background: none; color: var(--ink); font: inherit; font-size: 14px; line-height: 20px; text-align: left; text-decoration: none; cursor: pointer; }
.wf-menu__i > span { display: grid; }
.wf-menu__i small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wf-menu__i:hover { background: var(--surface-3); }
.wf-tabbar { display: none; }
.mk { display: inline-grid; place-items: center; flex: none; width: 18px; height: 18px; border-radius: 50%; font-size: 11.5px; font-weight: 900; line-height: 1; vertical-align: middle; }  /* a glyph and an icon stand on one line beside a row's words (#1325) */
.mk--ask, .mk--decide { background: var(--parked); color: var(--on-parked); }
.mk--fix { color: var(--failed); }
.mk--soon { color: var(--attention-ink); }
.mk--fix .ic, .mk--soon .ic, .mk--ready .ic { width: 16px; height: 16px; }
.mk--ready { color: var(--ok); }
.mk--run { color: var(--running); }
.wf-help { display: inline-grid; place-items: center; width: 20px; height: 20px; padding: 0; border: 0; border-radius: 50%; background: var(--surface-2); color: var(--ink-muted); font-size: 12px; font-weight: 800; cursor: help; }
/* the ? of a card head, open (#1325): a layer under the head, inside the card, so no page grows when one opens */
.wf-card__h, .card__head, .tln__h, .dm-h { position: relative; }
.wf-tip { display: inline-grid; }
.wf-tip > summary { list-style: none; }
.wf-tip > summary::-webkit-details-marker { display: none; }
.wf-tip[open] > summary { background: var(--ink); color: var(--surface); }
.wf-tip:not([open]) > .wf-tip__b { display: none; }  /* shut, a browser still lays it out beside its ?, past the edge of a phone (#1325) */
.wf-tip__b { position: absolute; z-index: 6; top: calc(100% + 8px); left: 0; box-sizing: border-box; display: grid; gap: 6px; width: min(100%, 400px); padding: 12px 14px; border-radius: var(--radius-md); background: var(--surface); box-shadow: 0 0 0 1.5px var(--line-strong); font-size: 13.5px; line-height: 19px; font-weight: 450; }
.wf-tip__b p { margin: 0; color: var(--ink-muted); overflow-wrap: anywhere; }
.wf-tip__b .link { justify-self: start; }
.tk__parts { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.tk__parts li { display: flex; gap: 8px; align-items: baseline; padding: 5px 8px; border-radius: 8px; background: var(--surface-2); font-size: 12.5px; }

/* the top line, the head and a page's views */
.wf-main { display: grid; gap: 18px; align-content: start; min-width: 0; padding: 18px 28px 40px; }
.wf-top { display: flex; align-items: center; gap: 12px; min-width: 0; }
.wf-crumbs { display: flex; align-items: center; gap: 8px; min-width: 0; color: var(--ink-faint); font-size: 13px; font-weight: 650; white-space: nowrap; }
.wf-crumbs a { color: var(--ink-muted); text-decoration: none; }
.wf-crumbs [aria-current] { color: var(--ink); }
.wf-search { display: flex; align-items: center; gap: 8px; flex: 1 1 260px; max-width: 420px; height: 38px; margin-left: auto; padding: 0 14px; border-radius: var(--radius-pill); background: var(--surface); color: var(--ink-faint); min-width: 0; }
.wf-search input { flex: 1; min-width: 0; border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 13px; outline: none; }
.wf-askbtn { background: var(--surface); }
.wf-head { display: flex; align-items: flex-end; gap: 16px; flex-wrap: wrap; }
.wf-head h1, .wf-sub { min-width: 0; overflow-wrap: anywhere; }  /* a task's title is a stranger's: 200 characters with no space wrap in the head */
.wf-head h1 { font-size: 34px; line-height: 40px; font-weight: 800; letter-spacing: -.025em; }
.wf-sub { margin-top: 4px; color: var(--ink-muted); font-size: 15px; line-height: 22px; }
.wf-head__end { display: flex; align-items: center; gap: 8px; margin-left: auto; flex-wrap: wrap; }
.wf-views { display: flex; gap: 22px; border-bottom: 1px solid var(--line); }
.wf-views a { display: inline-flex; align-items: center; gap: 7px; padding: 8px 2px 10px; margin-bottom: -1px; border-bottom: 2px solid transparent; color: var(--ink-muted); font-size: 14px; font-weight: 650; text-decoration: none; white-space: nowrap; }
@media (min-width: 761px) { .wf-views { flex-wrap: wrap; gap: 0 22px; } }  /* a project has a tab for each of its own views: a row too long for the page goes on under itself */
.wf-views a[aria-current="page"] { border-color: var(--ink); color: var(--ink); }
.wf-tools { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }
.wf-tools__f { display: flex; gap: 10px; flex-wrap: wrap; }
.wf-tools__f > .search:focus-within { outline: 2px solid var(--focus); outline-offset: -2px; }  /* inside its edge: the row scrolls on a phone and would cut one around it */
.wf-tools__f > .select { width: auto; align-self: center; }
.wf-tools__f > .input { width: auto; flex: 0 1 220px; align-self: center; }
.wf-tools__f > .seg { align-self: center; }
#wptc-repos .seg { flex-wrap: wrap; max-width: 100%; border-radius: 18px; }  /* a project may have more repositories than fit in a row */
#wptc-repos .seg a, #wptc-repos .seg span { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.wf-tools__f > .projseg, .wf-tools__f > .seg { min-width: 0; max-width: 100%; overflow-x: auto; scrollbar-width: none; }  /* more projects than room: it scrolls inside the row */

/* cards */
.wf-card { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-content: start; min-width: 0; padding: 20px; border-radius: var(--radius-lg); background: var(--surface); }
.wf-card__h { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.wf-card__h h2 { min-width: 0; font-size: 16px; line-height: 22px; font-weight: 750; overflow-wrap: anywhere; }  /* a title that is an id has no space to break at */
.wf-card__h:not(:has(.wf-card__sub, .wf-card__end)) { flex-wrap: nowrap; }  /* a head of a title and its ? alone: a long title wraps inside itself and keeps its ? beside it */
.wf-card__h:not(:has(.wf-card__sub, .wf-card__end)) > h2 { min-width: 0; }
.wf-card__sub { color: var(--ink-muted); font-size: 13px; }
.wf-card__end { margin-left: auto; display: flex; gap: 8px; align-items: center; }
.wf-h3 { margin-top: 4px; font-size: 12px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; color: var(--ink-faint); }
.wf-ptag { flex: none; display: inline-flex; align-items: center; gap: 5px; height: 20px; padding: 0 7px 0 6px; border-radius: 6px; background: var(--surface-2); color: var(--ink); font-size: 11px; font-weight: 750; white-space: nowrap; }
.wf-ptag::before { flex: none; content: ""; width: 7px; height: 7px; border-radius: 2px; background: var(--ink-faint); }
/* a name longer than its card or its column wraps in its tag, never past the edge */
.tk__top .wf-ptag, .tk__acts .wf-ptag, .ll-off .wf-ptag, .ny__top .wf-ptag, .wl2 .wf-ptag, .wf-props .wf-ptag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; }
/* a project's colour is its slot, the first four projects in the projects file's order; after the faint default */
.wf-pdot--1, .wf-ptag--1::before { background: var(--running); }
.wf-pdot--2, .wf-ptag--2::before { background: var(--ok); }
.wf-pdot--3, .wf-ptag--3::before { background: var(--attention); }
.wf-pdot--4, .wf-ptag--4::before { background: var(--parked); }

/* lanes and task cards */
.lanes { display: grid; grid-template-columns: repeat(5, minmax(248px, 1fr)) minmax(150px, .55fr); gap: 12px; overflow-x: auto; padding-bottom: 6px; align-items: start; }
.ln { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 10px; border-radius: 16px; background: color-mix(in srgb, var(--surface) 45%, transparent); }
.ln__h { display: flex; align-items: center; gap: 8px; padding: 2px 4px; }
.ln__h .ic { color: var(--tone); }
.ln__h h3 { font-size: 14px; font-weight: 750; }
.ln__n { display: inline-grid; place-items: center; min-width: 22px; height: 20px; padding: 0 6px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 12px; font-weight: 750; }
.ln__hint { margin-top: -6px; padding: 0 4px; color: var(--ink-faint); font-size: 12px; line-height: 16px; }
.ln__cards { display: grid; gap: 10px; }
.ln__add { display: flex; align-items: center; justify-content: center; gap: 6px; height: 36px; border: 1.5px dashed var(--line-strong); border-radius: 12px; color: var(--ink-muted); font-size: 13px; font-weight: 650; text-decoration: none; }
.ln--you { background: color-mix(in srgb, var(--parked-tint) 70%, transparent); }
.tk { display: grid; gap: 8px; min-width: 0; padding: 12px 14px; border-radius: 14px; background: var(--surface); }
.tk--open { outline: 2px solid var(--ink); outline-offset: -2px; }
.tk--asked { outline: 2px solid var(--attention); outline-offset: -2px; }  /* the card whose preview stands above the lanes, in the preview's own ring */
.tk__top { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; min-width: 0; }
.tk__ref { color: var(--ink-muted); font: 600 11.5px/16px var(--font-mono); white-space: nowrap; }
.tk__top .tk__ref, .wf-panel__top .tk__ref { min-width: 0; max-width: 100%; overflow: hidden; text-overflow: ellipsis; }
.tk__flag { display: inline-flex; align-items: center; gap: 3px; color: var(--attention-ink); font-size: 11px; font-weight: 700; }
.tk__who { margin-left: auto; display: inline-flex; }
.tk__t { overflow-wrap: anywhere; font-size: 14.5px; line-height: 20px; font-weight: 700; }
/* a card's title and reference open its task, and read as the card's own words until a person points at them */
a.tk__ref, .tk__t a, .ny--card a.ny__ref, .ny--card .ny__t a { text-decoration: none; }
a.tk__ref:hover, .tk__t a:hover, .ny--card a.ny__ref:hover, .ny--card .ny__t a:hover { text-decoration: underline; }
.tk__say { display: flex; gap: 6px; align-items: flex-start; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.tk__say .ic { flex: none; margin-top: 1px; color: var(--tone); }
.tk__prog { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: center; }
.tk__prog small { color: var(--ink-muted); font-size: 11.5px; font-weight: 650; white-space: nowrap; }
.tk__meta { display: flex; gap: 12px; flex-wrap: wrap; color: var(--ink-faint); font-size: 12px; font-weight: 600; }
.tk__acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.tk__note { color: var(--ink-faint); font-size: 12px; }

/* facts, steps and folds */
.wf-props { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; margin: 0; }
.wf-props > div { display: grid; gap: 3px; align-content: start; min-width: 0; }  /* a value stays under its label when its neighbour wraps */
.wf-props dd > .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }  /* a long image or path breaks inside its column */
.wf-props dt { color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; }
.wf-props dd { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0; font-size: 13.5px; font-weight: 600; min-width: 0; }
.wf-panel .wf-props dd { overflow-wrap: anywhere; }
.wf-panel .wf-props dd .code { min-width: 0; white-space: normal; }  /* a model's name wraps in the panel's narrow column, never over the next one */
.wf-steps { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.wf-step { display: flex; gap: 10px; align-items: center; padding: 7px 10px; border-radius: 10px; font-size: 13.5px; }
.wf-step--done { color: var(--ink-muted); }
.wf-step--done .ic { color: var(--ok); }
.wf-step--now { background: var(--running-tint); color: var(--running-ink); font-weight: 700; }
.wf-step--next { color: var(--ink-faint); }
/* what pi said of a step, under its name (WorkRun's What pi did, #1355) */
.wf-stepnote { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 400; }
/* a short list of a task's runs (WorkTaskCalm's side, WorkRun's This work, #1309) */
.wf-att { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.wf-att li { display: flex; flex-wrap: wrap; gap: 2px 10px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); font-size: 13px; }
.wf-att li > :last-child { margin-left: auto; }
.wf-att li > .code { flex: none; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }  /* a run's id stays whole, what is said of it on the next line; only one longer than the card breaks */
.wf-fold { border-radius: var(--radius-md); background: var(--surface-2); }
.wf-fold summary { display: flex; align-items: center; gap: 8px; padding: 10px 12px; cursor: pointer; list-style: none; font-size: 14px; line-height: 20px; }
.wf-fold summary::-webkit-details-marker { display: none; }
.wf-fold summary > span { margin-left: auto; color: var(--ink-faint); font-size: 12px; }
.wf-fold summary > .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }  /* a file's path has no space to break at and may be 4096 long: it wraps, what became of the file beside it keeps its words */
.wf-fold summary > .code + span { flex: none; max-width: 45%; text-align: right; }
.stt .code { white-space: normal; overflow-wrap: anywhere; }  /* a path in a tile wraps in it too */
.wf-fold[open] > summary .ic { transform: rotate(90deg); }
.wf-fold[open] > summary :is(.mk, .badge) .ic { transform: none; }  /* only its arrow turns, not a mark or a badge in its title */
.wf-fold summary > b > .mk { vertical-align: -4px; }
.wf-fold summary > b > .badge { vertical-align: middle; }
.wf-fold__b { padding: 2px 12px 12px; display: grid; gap: 8px; font-size: 14px; line-height: 20px; }
.wf-fold__b > p .code, .wf-say .code, .wf-sys__l .code, .sets-b > p .code, .cl small .code { white-space: normal; overflow-wrap: anywhere; }  /* a folded command and a file's name in a sentence wrap in their card */
.wf-fold summary > b, .wf-fold__b > p, .wf-say { min-width: 0; overflow-wrap: anywhere; }  /* a choice of 40 letters and a reason of 600 with nowhere to break wrap in their card */
.wf-fold summary > span { flex-shrink: 1000; }  /* beside a title what stands there gives way first, so a title keeps its words whole */
.wf-fold__b .wf-fold, .wf-fold__b .seg, .wf-fold__b .agent-policy { background: var(--surface); }  /* on a fold's own ground a fold, or a choice of one, needs the other to be seen */
.wf-fold__b .seg label:has(input:checked), .wf-fold__b .seg [aria-pressed="true"], .wf-fold__b .confirm .wf-fold { background: var(--surface-2); }

/* columns and lists */
.wf-cols { display: grid; grid-template-columns: minmax(0, 1fr) 380px; gap: 18px; align-items: start; }
.wf-stack { display: grid; gap: 18px; align-content: start; min-width: 0; }
.wf-card__h h2 .wf-pi { margin-right: 8px; vertical-align: 2px; }
.wf-mono { font: 600 12px var(--font-mono); }
.wf-next { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-next li { display: flex; gap: 10px; align-items: flex-start; }
.wf-next li > span { display: grid; gap: 1px; font-size: 13.5px; }
.wf-next .wf-ptag { flex: none; display: inline-flex; gap: 5px; white-space: nowrap; }
.wf-next small { color: var(--ink-muted); font-size: 12px; }
.wf-sys__l { color: var(--ink-muted); font-size: 12.5px; }
.wf-tools > .wf-sys__l { overflow-wrap: anywhere; }  /* it names projects, whose names a person writes: a long word of one breaks */

/* state tiles */
.stts { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.stts--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.stt { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.stt b { font-size: 14px; }
.stt p { margin: 2px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.stt .tk__acts { margin-top: 8px; }
.wf-cols--task { grid-template-columns: minmax(0, 1fr) 360px; }
/* A list whose rows end in buttons, with cards beside it: while the list has the 696 px its six columns need, whatever the fonts, the cards stand beside it at 380 px; in
   less, a laptop's window or an open chat, the list takes the page's width and the cards go under it, two in a row. No window width is named, so no button is cut off in one. */
.wf-cols--list { display: flex; flex-wrap: wrap; }
.wf-cols--list > .wf-stack { flex: 1 1 380px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 320px), 1fr)); align-items: start; }
.wf-cols--list > .wf-stack:first-child { flex: 999 1 736px; grid-template-columns: minmax(0, 1fr); }
.wf-side2 { gap: 14px; }
.wf-side2 .code { white-space: normal; overflow-wrap: anywhere; }
.wf-say { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }

@media (max-width: 1180px) {
  .wf--aside { grid-template-columns: 220px minmax(0, 1fr); }
  .wf--aside > .wf-panel, .wf--aside > .as { grid-column: 2; border-left: 0; border-top: 1px solid var(--line); }
  .wf { grid-template-columns: 220px minmax(0, 1fr); }
  .wf-cols { grid-template-columns: minmax(0, 1fr); }
  .stts { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wf-cols--task { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) {
  .wf, .wf--aside { grid-template-columns: minmax(0, 1fr); }
  .wf--aside > .wf-panel, .wf--aside > .as { grid-column: 1; }
  .wf-side { flex-direction: row; align-items: center; flex-wrap: wrap; padding: 12px 16px; border-right: 0; border-bottom: 1px solid var(--line); }
  .wf-side .wf-nav, .wf-side .wf-navh, .wf-side .wf-foot { display: none; }
  .wf-brand { padding: 0; margin-right: auto; }
  .wf-new { margin: 0; }
  .wf-new kbd { display: none; }
  .wf-main { padding: 14px 16px 24px; gap: 14px; }
  .wf-top { display: none; }
  .wf-head:has(.hm) { position: relative; }  /* on a phone a head's menu opens under the head, from its left edge: its button may stand anywhere on the line */
  .wf-head .hm { position: static; }
  .wf-head .hm__b { right: auto; left: 0; }
  .wf-head h1 { font-size: 28px; line-height: 34px; }
  .wf-views { gap: 16px; overflow-x: auto; }
  .wf-views a { flex: none; white-space: nowrap; }
  .wf-tools__f { flex-wrap: nowrap; overflow-x: auto; }
  .wf-tools__f > .projseg, .wf-tools__f > .seg { flex: none; max-width: none; overflow-x: visible; }  /* the row scrolls, one scroller, not one inside another */
  .wf-tools__f > .search { flex: none; width: 240px; }  /* and the search keeps a usable width in it */
  .wf-props { grid-template-columns: minmax(0, 1fr); }
  .lanes { grid-template-columns: repeat(5, minmax(260px, 80vw)) 170px; }
  .wf-tabbar { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); padding: 8px 6px 10px; border-top: 1px solid var(--line); background: var(--surface); }
  .wf-tabbar > a, .wf-tabmenu > summary { display: grid; justify-items: center; gap: 2px; color: var(--ink-muted); font-size: 10.5px; font-weight: 650; text-decoration: none; }
  .wf-tabbar > a[aria-current="page"], .wf-tabmenu > summary[aria-current="page"] { color: var(--ink); }
  .wf-tabmenu > .wf-menu__b { position: absolute; right: 8px; bottom: calc(100% + 8px); grid-template-columns: repeat(2, minmax(0, 1fr)); width: min(340px, calc(100vw - 16px)); margin: 0; border: 1px solid var(--line); background: var(--surface); }
  .wf-tabmenu .wf-menu__i { padding: 12px 10px; }  /* a finger's height */
  .wf-tabmenu .wf-menu__i[aria-current="page"] { background: var(--surface-2); font-weight: 650; }
  .stts, .stts--2 { grid-template-columns: minmax(0, 1fr); }
}

/* ============ the Needs you item, Home and the run timeline (WorkNeedsYou, WorkHomeCalm, WorkRunTimelineCalm, #1356) ============ */
/* Moved from the Work cards' page style (#1352): the item in its three sizes, Home's panels and the timeline's controls. */
/* the Needs you item (WorkNeedsYou): the type scale only (12/16, 14/20, 16/24, 13 mono), a row on surface-2 */
.nys { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.nys:not(:last-child) { margin-bottom: 12px; }
.ny { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; min-width: 0; overflow-wrap: anywhere; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); box-shadow: inset 3px 0 0 var(--parked); }
.ny--card { padding: 12px 14px; background: var(--surface); box-shadow: inset 3px 0 0 var(--parked); }
.ny__top { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-width: 0; font-size: 12px; line-height: 16px; }
.ny__ref { min-width: 0; max-width: min(100%, 40ch); overflow: hidden; text-overflow: ellipsis; color: var(--ink-muted); font: 600 13px/16px var(--font-mono); white-space: nowrap; }
.ny__kind { color: var(--ink); font-weight: 700; }
.ny__prio { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px 0 6px; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--ink); font-weight: 700; white-space: nowrap; }
.ny__when { margin-left: auto; color: var(--ink-muted); font-weight: 650; white-space: nowrap; }
.ny__t { overflow-wrap: anywhere; font-size: 14px; line-height: 20px; font-weight: 700; }
.ny__q { display: grid; gap: 4px; margin: 0; padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface); }
.ny--card .ny__q { padding: 8px 10px; background: var(--surface-2); }
.ny__q p, .ny__lead { overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; margin: 0; color: var(--ink); font-size: 16px; line-height: 24px; font-weight: 600; }
.ny--card .ny__q p, .ny--card .ny__lead { font-size: 14px; line-height: 20px; }
.ny__q footer { margin: 0; color: var(--ink-muted); font-size: 12px; line-height: 20px; }
.ny__q footer .wf-pi { margin-right: 6px; vertical-align: middle; }
.ny--card .ny__q footer { display: none; }
.ny__f { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 14px; margin: 0; font-size: 14px; line-height: 20px; }
.ny__f > div { display: contents; }
.ny__f dt { color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.ny__f dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }  /* a source's name or a run's id with no space in it wraps in a phone's narrow column */
.ny .code, .wf-props dd > span .code { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }  /* an id goes whole to the next line, and breaks only where it is longer than one */
.ny__s { margin: 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__s .ic { margin-right: 4px; vertical-align: -3px; }
.ny__s b { color: var(--ink); }
.ny__acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.ny__after { margin-left: 4px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
/* More from pi: the request's own fields, folded (#1239: details as a details element, no script) */
.ny__more .wf-fold { background: var(--surface); }
.ny__more > .wf-fold > summary b { color: var(--ink); }
.ny__more .wf-fold summary > span { color: var(--ink-muted); }
.ny__acc { display: grid; }
.ny__acc .wf-fold { border-radius: 0; background: none; box-shadow: inset 0 1px 0 var(--line); }
.ny__acc .wf-fold summary { padding: 10px 2px; }
.ny__acc .wf-fold summary > span { min-width: min-content; overflow-wrap: break-word; }  /* beside a title with nowhere to break, who wrote it keeps its words whole */
.ny__acc .wf-fold__b { padding: 0 2px 12px 26px; }
.ny .code, .wf-sub .tk__ref { white-space: normal; overflow-wrap: anywhere; }  /* a run's id and a repository's name are as long as 200 characters: they wrap in a request and in a head */
.ny__short { margin: 0; font-size: 14px; line-height: 20px; }
.ny__short b { margin-right: 6px; }
.ny__who { color: var(--ink-muted); font-size: 12px; font-weight: 400; white-space: nowrap; }  /* in full, each part the agent wrote ends with who wrote it, as its folds do */
.ny__body { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.ny__figs { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 12px; }
.ny__fig { display: grid; gap: 6px; width: min(100%, 320px); margin: 0; }
/* A picture at its own size in the middle of the frame, never above it: a wide one shrinks to it, a tall one shows its top. */
.ny__img { display: grid; justify-items: center; align-items: center; min-height: 56px; max-height: 240px; border-radius: var(--radius-md); overflow: hidden; box-shadow: 0 0 0 1px var(--line); }
.ny__img:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.ny__fig figcaption { display: grid; gap: 2px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__fig figcaption span { font-family: var(--font-mono); }
.ny-img { display: block; width: 100%; height: auto; }
.ny__img img { width: auto; max-width: 100%; background: var(--line-strong); }  /* the ground of a see-through one: mid grey in both themes, so its dark lines and its light ones read */
.ny-img .bg { fill: var(--surface); }
.ny-img .ln { fill: var(--surface-3); }
.ny-img .hl { fill: var(--attention-tint); }
.ny-img .av { fill: var(--surface-3); }
.ny-img .ok { fill: var(--ok); }
.ny-img .bad { fill: var(--failed); }
.ny-img .t { fill: var(--ink); font-family: var(--font-sans); font-size: 11px; }
.ny-img .t.b { font-weight: 700; }
.ny-img .t.f { fill: var(--ink-muted); }
.ny-img .t.m { font-family: var(--font-mono); }
.ny__list { display: grid; gap: 4px; margin: 0; padding-left: 18px; }
.ny__host { color: var(--ink-muted); font: 12px/16px var(--font-mono); }
.ny__src { margin: 4px 0 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
/* the item in full (its task): no frame of its own, the card is its frame */
.ny--full { gap: 12px; padding: 0; background: none; box-shadow: none; }
.ny--full .ny__q { background: var(--surface-2); }
.ny--full .ny__q p, .ny--full .ny__lead { display: block; }
.ny__opts { display: grid; gap: 8px; }
.ny__opt { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); cursor: pointer; }
.ny__opt input { margin-top: 3px; accent-color: var(--parked); }
.ny__opt > span { display: grid; gap: 2px; min-width: 0; font-size: 14px; line-height: 20px; }
.ny__opt em { justify-self: start; padding: 0 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; line-height: 20px; font-style: normal; font-weight: 700; }
.ny__opt small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ny__opt--rec { box-shadow: inset 0 0 0 2px var(--parked); }
.ny__opts:has([required]):not(:has(:checked)) ~ .ny__acts .btn--answer { background: var(--surface-3); color: var(--ink); }  /* nothing is suggested and nothing picked: no solid button until a person picks */
.ny__opts:not(:has([value="decline"]:checked)) ~ .field[data-with="decline"], .ny__opts:not(:has([value="_words"]:checked)) ~ .field[data-with="_words"] { display: none; }  /* a box for words shows while its row is picked; a browser without :has shows them all */
.ny--full .ny__acc { margin-top: 4px; }

/* Home */
.fl { gap: 14px; }
.fl__row { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 2px; }
.fl__s { position: relative; display: grid; gap: 2px; align-content: start; padding: 12px 14px 22px; border-radius: 12px; color: var(--ink); text-decoration: none; }
.fl__s--you { background: var(--parked-tint); }
.fl__l { display: flex; gap: 6px; align-items: center; color: var(--tone-ink); font-size: 13px; font-weight: 750; }
.fl__s b { font-size: 32px; line-height: 38px; font-weight: 800; letter-spacing: -.02em; }
.fl__s small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.fl__t { position: absolute; left: 0; right: 0; bottom: 6px; height: 6px; background: var(--tone); }
.fl__s:first-child .fl__t { border-radius: 4px 0 0 4px; }
.fl__s:last-child .fl__t { border-radius: 0 4px 4px 0; }
.fl__t::before { content: ""; position: absolute; left: 0; top: 50%; width: 12px; height: 12px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--surface); transform: translate(-1px, -50%); }
.fl__s:first-child .fl__t::before { transform: translate(0, -50%); }
.fl__h { display: flex; gap: 8px 12px; align-items: center; flex-wrap: wrap; margin: 0; padding-top: 12px; border-top: 1px solid var(--line); font-size: 13.5px; line-height: 19px; }
.fl__h .dot { flex: none; width: 9px; height: 9px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--tone-tint); }
.fl__h .link { margin-left: auto; }
.sgs { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.sg { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.sg > .ic { margin-top: 2px; color: var(--primary); }
.sg__m { display: grid; gap: 4px; min-width: 0; }
.sg__m b { font-size: 14px; }
.sg__m p { margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.sg__m small { color: var(--ink-faint); font-size: 12px; }
.sg .tk__acts { margin-top: 4px; }
.wk__tot { display: flex; gap: 6px 16px; flex-wrap: wrap; margin: 0; color: var(--ink-muted); font-size: 13px; }
.wk__tot b { color: var(--ink); font-size: 18px; font-weight: 800; }
/* the week as an SVG (#1356): each bar's height is an attribute of its rect, never a class or a style */
.wk-chart { display: block; width: 100%; height: auto; }
.wk-chart .b { fill: var(--ok); }
.wk-chart text { text-anchor: middle; font-family: var(--font-sans); font-size: 12px; font-variant-numeric: tabular-nums; }
.wk-chart .v { fill: var(--ink); font-weight: 750; }
.wk-chart .t { fill: var(--ink-muted); font-weight: 650; }
.wk-chart .s { fill: var(--ink-muted); }
.wf-compose { display: grid; gap: 10px; padding: 16px 18px; border-radius: var(--radius-lg); background: var(--surface); box-shadow: 0 0 0 1.5px var(--line-strong); }
.wf-compose--big { padding: 20px 22px; box-shadow: 0 0 0 2px var(--ink); }
.wf-compose__l { display: flex; align-items: center; gap: 10px; font-size: 17px; font-weight: 750; }
.wf-compose__t { width: 100%; box-sizing: border-box; min-height: 52px; padding: 4px 0; border: 0; border-radius: 8px; background: transparent; color: var(--ink); font: inherit; font-size: 15px; line-height: 22px; resize: vertical; }
.wf-compose__t::placeholder { color: var(--ink-faint); }
.wf-compose__row { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.wf-compose__row .btn { margin-left: auto; }
.wf-compose__hint { color: var(--ink-faint); font-size: 12.5px; }
.wf-compose__hint code { font: 600 12px var(--font-mono); }
.wf-pick { display: inline-flex; justify-self: start; align-items: center; gap: 6px; height: 32px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 13px; color: var(--ink-muted); }
.wf-pick b { color: var(--ink); }
.wf-kept { display: grid; gap: 8px; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); }
.wf-kept .wf-h4 { margin: 0; }
.wf-kept ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.wf-kept li { display: flex; gap: 8px; align-items: center; padding: 5px 8px; border-radius: 10px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wf-kept li .ic { flex: none; }
.wf-kept li b { margin-right: 6px; color: var(--ink); }
.wf-chips { display: flex; gap: 8px; flex-wrap: wrap; min-width: 0; }
/* a chip that opens a page (Always on on Home, #1356) reads as a chip, not as underlined text */
a.chip { text-decoration: none; }
/* a chip keeps one line: a long one is cut, its whole text on hover */
.wf-chips .chip { max-width: 100%; min-width: 0; }
.wf-chips .chip > span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wf-chip { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 12px; border-radius: var(--radius-pill); background: var(--surface-2); color: var(--ink-muted); font-size: 12.5px; font-weight: 650; text-decoration: none; }
.wf-rows { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wf-row__m { display: grid; gap: 5px; min-width: 0; }
.wf-row__t { font-size: 15px; line-height: 21px; }
.wf-act { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-act li { display: grid; grid-template-columns: 58px 18px minmax(0, 1fr); gap: 6px; align-items: start; font-size: 13px; line-height: 18px; }
.wf-act__t { color: var(--ink-faint); font-size: 12px; font-weight: 600; }
.wf-act__t, .wf-act__t time { white-space: normal; }  /* but in this narrow column "yesterday 17:39" takes two lines (#1325) */
.wf-act .ic { margin-top: 1px; color: var(--ink-faint); }
.wf-q { font-size: 20px; line-height: 28px; font-weight: 750; letter-spacing: -.01em; overflow-wrap: anywhere; }
.wf-goal { display: flex; gap: 8px; padding: 10px 12px; border-radius: 12px; background: var(--attention-tint); color: var(--attention-ink); font-size: 13px; line-height: 18px; }
.wf-goal .ic { flex: none; margin-top: 2px; }
.wf-sys { display: flex; gap: 8px; align-items: flex-start; font-size: 13.5px; line-height: 19px; }
.wf-sys .dot { flex: none; width: 9px; height: 9px; margin-top: 5px; border-radius: 50%; background: var(--tone); box-shadow: 0 0 0 3px var(--tone-tint); }

/* the run timeline's controls */
.rtl-bar { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
.rtl-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.rtl-chips .chip b { margin-left: 4px; }
@media (max-width: 1180px) { .fl__row { grid-template-columns: repeat(3, minmax(0, 1fr)); } .fl__s:nth-child(3) .fl__t { border-radius: 0 4px 4px 0; } .fl__s:nth-child(4) .fl__t { border-radius: 4px 0 0 4px; } }
@media (max-width: 760px) {
  .fl__row { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .wf-row { grid-template-columns: minmax(0, 1fr); }
  .wf-compose__row .btn { margin-left: 0; }
}

/* ============ a task's pages and New task (WorkTasksCalm, WorkTaskCalm, WorkCouncil, WorkNewTaskCalm, #1357, #1358) ============ */
/* Moved from the Work cards' page style (#1352), so the console can paste them: the side panel, tables, the chain's strip,
   setting rows and switches, and the New task dialog. The dialog lost its raw drop shadow: cards are flat. */
/* the side panel a task opens in, beside the board */
.wf-panel { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; align-content: start; align-self: stretch; min-width: 0; padding: 18px 22px 28px; border-left: 1px solid var(--line); background: var(--surface); }
.wf-panel__top { display: flex; align-items: center; gap: 8px; }
.wf-panel__top .btn { flex: none; margin-left: auto; }
.wf-panel__top > .tk__ref + .wf-x { margin-left: auto; }  /* a task with no page to open keeps its Close at the right */
.wf-x { width: 32px; height: 32px; background: var(--surface-2); }
.wf-panel__t { font-size: 22px; line-height: 28px; font-weight: 800; letter-spacing: -.015em; }
.wf-now { display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--tone-tint); color: var(--tone-ink); font-size: 13.5px; line-height: 19px; }
.wf-now .ic { flex: none; margin-top: 2px; }
.wf-panel__acts { display: flex; gap: 8px; flex-wrap: wrap; }

/* a story with whole times, and tables */
.wt-wrap { position: relative; margin: 0 -6px -4px; padding: 0 6px 4px; overflow-x: auto; }  /* its place holds a cell's words for a screen reader (.sr), which else stand past the page's edge */  /* room around its rows for the ring of one whose preview is open */
tr.tk--asked { outline-offset: 2px; }
.wt { width: 100%; border-collapse: collapse; font-size: 13.5px; line-height: 19px; }
.wt th { padding: 6px 10px; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-align: left; text-transform: uppercase; white-space: nowrap; }
.wt td { padding: 10px; border-top: 1px solid var(--line); vertical-align: middle; }
.wt .num { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
.wt td:first-child, .wt th:first-child { padding-left: 0; }
.wt--rows th { width: 150px; color: var(--ink); font-size: 13.5px; letter-spacing: 0; text-transform: none; vertical-align: top; padding: 10px 10px 10px 0; border-top: 1px solid var(--line); }
.wt--rows tr:first-child th, .wt--rows tr:first-child td { border-top: 0; }
.wt__t small, .wt__r small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }  /* a row's kind, under what it says */
.wt__t, .wt__r { overflow-wrap: anywhere; }  /* a reference or a question with no space in it wraps in its cell, and pushes no column out of the table */
.wt__t, .wt__r { display: block; min-width: 150px; }  /* and what a row says keeps a width it reads in: a narrow table scrolls instead */
.wt__r { min-width: 84px; }  /* references beside it: a repository and its number in one line */

/* numbers side by side */
.wf-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 10px; }
.wf-stat { display: grid; align-content: start; gap: 1px; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wf-card > .wf-stats .wf-stat { background: var(--surface-2); }
.wf-main > .wf-stats .wf-stat, .wf-main [data-panel]:not(.wf-card) > .wf-stats .wf-stat, .wf-main > [data-panel] > .wf-stack > .wf-stats .wf-stat, .wf-fold__b .wf-stat { background: var(--surface); }  /* white on the page's own ground, in whatever frame the panel stands; a tile in a white card is grey */
.wf-stat > span { color: var(--ink-muted); font-size: 12.5px; font-weight: 650; }
.wf-stat b { font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.02em; }
.wf-stat.tone-ok b { color: var(--ok-ink); }
.wf-stat small { color: var(--ink-faint); font-size: 12px; }

/* a strip of steps, left to right */
.chs { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; counter-reset: ch; }
.ch { position: relative; display: grid; gap: 4px; align-content: start; padding: 12px; border-radius: 14px; background: var(--surface-2); font-size: 12.5px; line-height: 17px; }
.ch .ic { color: var(--running-ink); }
.ch b { font-size: 14px; }
.ch small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ch > span { margin-top: 4px; color: var(--ink); font-weight: 650; }
.ch--off { background: transparent; border: 1.5px dashed var(--line-strong); }
.ch--off .ic { color: var(--ink-faint); }
.chs--plain .ch .ic { color: var(--ink-muted); }  /* a strip that explains: nothing in it runs now, so nothing is blue */
.chs--4 { grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); }  /* a strip of a few steps fills its card, wide or narrow */

/* a setting a line, and its switch */
.setl { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0; margin: 0; padding: 0; list-style: none; }
.setr { display: flex; gap: 14px; align-items: center; justify-content: space-between; padding: 12px 0; border-top: 1px solid var(--line); }
.setr:first-child { border-top: 0; }
.setr > span { display: grid; gap: 2px; font-size: 14px; min-width: 0; }
.setr small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.seg button[disabled] { color: var(--ink-faint); cursor: not-allowed; }  /* a level no one may choose: a lock and its word, never a blank */
.setr__t { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.wf-sw { position: relative; flex: none; width: 38px; height: 22px; border-radius: 11px; background: var(--line-strong); }
.wf-sw::after { content: ""; position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 50%; background: var(--surface); }
.wf-sw--on { background: var(--ok); }
.wf-sw--on::after { left: 19px; }

.wf-box { padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.wf-hint { color: var(--ink-faint); font-size: 12.5px; line-height: 17px; }
.wf-h3 .wf-pi { vertical-align: middle; margin-left: 4px; }
.wf-h4 { margin-bottom: 6px; font-size: 13px; font-weight: 750; }
.wf-n { display: inline-grid; flex: none; place-items: center; width: 20px; height: 20px; border-radius: 50%; background: var(--ink); color: var(--surface); font-size: 11px; font-weight: 800; }
.wf-check { display: inline-flex; gap: 8px; align-items: center; font-weight: 650; }
.wf-check input { accent-color: var(--ink); }
.wf-box--sm { display: inline-block; min-width: 140px; padding: 2px 8px; }
.wf-grow { field-sizing: content; max-height: 464px; }  /* as high as its words, from its rows to twenty */
.wf-grow--3 { min-height: 90px; } .wf-grow--4 { min-height: 112px; }
.wf-props dd:has(> .wf-hint) { align-items: baseline; }
.wf-props dd > .wf-hint { margin-top: 4px; font-weight: 500; }  /* a word on a value stands right under it, or on its link's line */
.wf-props dd > .stt { margin-top: 8px; font-weight: 500; }
.wf-pick:has(.wf-pick__s) { position: relative; max-width: 100%; box-sizing: border-box; overflow: hidden; }
.wf-pick:has(.wf-pick__s:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.wf-pick:has(.wf-pick__s) .ic { pointer-events: none; }
.wf-pick__s { appearance: none; field-sizing: content; position: relative; flex: 0 1 auto; align-self: stretch; box-sizing: border-box; min-width: 0; max-width: 350px; margin: 0 -34px 0 -96px; padding: 0 34px 0 96px; border: 0; background: transparent; color: var(--ink); font-size: 13px; font-weight: 700; text-overflow: ellipsis; cursor: pointer; outline: none; }  /* the list that names the pill, over all of it: what it adds on each side it takes back, so its name stands where it would */
@media (max-width: 1180px) { .chs:not(.chs--4) { grid-template-columns: repeat(3, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .wf-panel { padding: 16px; }
  .chs:not(.chs--4) { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .setr { flex-wrap: wrap; }
  .setr:has(.wf-sw) { flex-wrap: nowrap; }  /* a switch keeps its place at the row's end */
  .setr > .seg { max-width: 100%; overflow-x: auto; }  /* a setting's choices scroll inside their row */
  .confirm { gap: var(--space-2); padding: var(--space-3) 14px; }  /* an approval's whole preview, its title too, stands over the tab bar of a 390 by 844 window */
  .confirm__list, .confirm__note, .confirm__undo { line-height: 18px; }
  .confirm__act .btn { height: auto; min-height: 38px; padding: 8px 14px; white-space: normal; }  /* a long Confirm wraps inside its bar */
}

/* ============ a skill's declared steps (WorkSkillsCalm, WorkAutomationCalm, #1355) ============ */
/* Moved from the Work cards' page style, so the console can paste them: a project's skills, one skill's frontmatter with its
   steps marked, and the steps inside a box of an automation's chain. */
.sk-sel td { background: var(--running-tint); }
.wt b.wf-mono { white-space: nowrap; }
.sk-name { color: inherit; text-decoration: none; }  /* a skill's name opens it beside the list, and reads as its name */
.sk-name:hover { text-decoration: underline; }
.wf-next li > span, .wf-step > span { min-width: 0; overflow-wrap: anywhere; }  /* a step's or a skill's name is a repository's: 64 characters with no space wrap, and push no page aside */
.wf-next li > span .code { white-space: normal; overflow-wrap: anywhere; }  /* a reference in a line of a list wraps where its card ends: a roadmap item's parts and links name a long repository's (#1363) */
.wf-panel__top b, .wf-props dd > * { min-width: 0; overflow-wrap: anywhere; }  /* and so do the open skill's own name and what starts it */
.wt .sk-name b { display: inline-block; width: max-content; max-width: 240px; white-space: normal; overflow-wrap: anywhere; }  /* the longest name there can be, 64 characters, in two lines */
.sk-one .wf-props { grid-template-columns: minmax(0, 1fr); }
.sk-none { color: var(--ink-faint); }
.sk-bad { color: var(--failed-ink); font-weight: 650; }
.sk-yaml { margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--surface-2); font: 500 12px/18px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; color: var(--ink-muted); }
.sk-hl { display: block; margin: 0 -14px; padding: 0 14px; background: var(--running-tint); color: var(--ink); box-shadow: inset 3px 0 0 var(--running); }
.ins { display: grid; gap: 10px; padding: 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--running); }
.ins__h { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.ins__h .ic { color: var(--running-ink); }
.ins__h .link { margin-left: auto; }
.ins__s { display: grid; grid-template-columns: repeat(auto-fill, minmax(124px, 1fr)); gap: 8px; margin: 0; padding: 0; list-style: none; }
.ins__s li { display: flex; gap: 8px; align-items: flex-start; padding: 10px; border-radius: 12px; background: var(--running-tint); font-size: 13px; line-height: 18px; }
.ins__t { display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.ins__t code { color: var(--running-ink); font-size: 11.5px; }
.ins__t small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.ins__t small code { color: var(--ink); font-size: 11.5px; }

/* ============ an automation's follow-ups (WorkAutomationCalm, WorkAutomationEditCalm, WorkProjectSettings, #1309) ============ */
.wf-set { display: grid; gap: 14px; align-content: start; min-width: 0; }  /* settings with their line above and their note under them, and a form of them with its button */
.wf-set > .act { display: grid; gap: 14px; grid-template-columns: minmax(0, 1fr); }
.wf-set > .act > .btn { justify-self: start; }
.wf-cardform, .wf-cardform > fieldset { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; align-content: start; min-width: 0; }  /* a form in a card whose controls a fieldset holds (an upgrade's plan, a newer commit): its parts keep the card's gap */
.wf-cardform > fieldset { margin: 0; padding: 0; border: 0; }
.seg input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }  /* a choice in a form: the whole pill is its control, and a keyboard reads it as one */
.seg label:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
input.wf-box { width: 230px; max-width: 100%; height: 30px; border: 0; background: var(--surface); color: var(--ink); font-size: 13.5px; font-weight: 600; }  /* a setting written beside its name */
input.wf-box[type="number"] { width: 76px; }
input.wf-box::placeholder { color: var(--ink-muted); font-weight: 600; opacity: 1; }  /* what holds while it is empty */
button.wf-sw { padding: 0; border: 0; cursor: pointer; }
button.wf-sw[disabled] { cursor: default; }

/* ============ an automation's pages and an always-on automation's (WorkAutomationCalm, WorkAutomationHistoryCalm, WorkAutomationEditCalm, WorkResident, WorkResidentEdit, #1359) ============ */
/* Moved from the Work cards' page style (#1352), so the console can paste them, with what the five pages needed beside it. */
/* what applies to its jobs: the rows in groups, in the order the worker checks them, and the first row that holds one now */
.wt--groups :is(td, th) { padding: 5px 10px 5px 0; border-top: 0; vertical-align: top; }  /* lines only between groups (#1325) */
.wt--groups .wt__g th { padding: 12px 0 4px; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 12px; letter-spacing: 0; text-transform: none; }
.wt--groups tr:first-child.wt__g th { padding-top: 0; border-top: 0; }
.wt tr.wt__hold > * { padding-block: 10px; background: var(--tone-tint); }
.wt tr.wt__hold > :first-child { padding-left: 10px; border-radius: 10px 0 0 10px; }
.wt tr.wt__hold > :last-child { border-radius: 0 10px 10px 0; }
.wt tr.wt__after > * { color: var(--ink-faint); font-weight: 500; }
.wt__s { display: block; margin-top: 2px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }  /* under a cell's value: the last run's, or what it means */
.wt__v { display: block; min-width: 130px; overflow-wrap: anywhere; }  /* a machine's own answer, with how it differs under it */
.wt .badge { white-space: nowrap; }
.wt th .code { letter-spacing: 0; text-transform: none; }  /* a run's id in a column's head keeps its letters */
.wt--top td, .wt--top th[scope="row"] { vertical-align: top; }
.wt--top th[scope="row"] { padding: 10px 10px 10px 0; border-top: 1px solid var(--line); color: var(--ink); font-size: 13.5px; letter-spacing: 0; text-transform: none; }
.wf-card > .ny__q { background: var(--surface-2); }  /* words quoted right in a card: an automation's instructions, an issue's text */
.wf-card > .ny__q p { display: block; font-size: 14px; line-height: 20px; }
.wf-onoff { gap: 8px; padding-left: 6px; }  /* an automation's state in its head: the switch with its word, one button a keyboard reaches */
.wf-onoff .wf-sw { width: 34px; height: 20px; }
.wf-onoff .wf-sw::after { width: 14px; height: 14px; }
.wf-onoff .wf-sw--on::after { left: 17px; }
/* a form's parts, each a line until it is opened: what it is, what it holds, Change */
.ae-parts { display: grid; }
.ae-part { border-top: 1px solid var(--line); }
.ae-part:first-child { border-top: 0; }
.ae-part > summary { display: grid; grid-template-columns: 18px 112px minmax(0, 1fr) auto auto; gap: 4px 12px; align-items: baseline; padding: 11px 0; font-size: 14px; line-height: 20px; list-style: none; cursor: pointer; }
.ae-part > summary::-webkit-details-marker { display: none; }
.ae-part > summary > .ic { align-self: start; margin-top: 2px; color: var(--ink-muted); }
.ae-part > summary > span:not(.badge, .link) { min-width: 0; color: var(--ink-muted); overflow-wrap: anywhere; }
.ae-part > summary > .link { grid-column: 5; }
.ae-part__b { display: grid; gap: 14px; padding: 4px 0 16px 30px; min-width: 0; }
.ae-parts + .ae-bar { margin-top: 2px; }
/* a form: a switch or a limit with its reason under it, each stage, each kind's own fields, each tool as a chip */
.ae-lim { display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.ae-why { display: block; flex-basis: 100%; margin-top: 2px; color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 500; }
.ae-sts { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; }
.ae-st { display: flex; gap: 10px; align-items: center; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); }
.ae-st > .ic { width: 38px; flex: none; color: var(--ink-muted); }  /* a stage with nothing to switch */
.ae-st > span:last-child { display: grid; gap: 1px; min-width: 0; font-size: 13.5px; }
.ae-st small { color: var(--ink-muted); font-size: 12px; }
.ae-st--off b { color: var(--ink-muted); }
.ae-kinds { flex-wrap: wrap; height: auto; }
.ae-forms { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; align-items: start; }
.ae-form { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.ae-form > h3 { display: flex; gap: 8px; align-items: center; margin: 0; font-size: 14px; line-height: 20px; font-weight: 750; }
.ae-form .wf-props, .ae-form .seg { max-width: 100%; }
.ae-form .seg { background: var(--surface); flex-wrap: wrap; }
.ae-form .seg label:has(input:checked), .ae-form .seg [aria-pressed="true"] { background: var(--surface-3); }
.wf-fold__b .ae-form { background: var(--surface); }
.wf-fold__b .ae-form .seg { background: var(--surface-2); }
input.wf-box.ae-n { width: 92px; min-width: 0; }  /* a number, or a short time, with its unit beside it */
input.wf-box.ae-w, textarea.wf-box.ae-w { width: 100%; box-sizing: border-box; }  /* a list of hosts or names, read whole */
textarea.wf-box.ae-w { height: auto; padding: 6px 10px; border: 0; background: var(--surface); color: var(--ink); font-size: 13.5px; line-height: 19px; font-weight: 600; overflow-wrap: anywhere; resize: vertical; field-sizing: content; }  /* as high as what it holds, where the browser can */
.ae-set > .setr:first-child { padding-top: 0; }  /* switches right under their own heading */
.ae-tools { display: flex; gap: 6px; flex-wrap: wrap; }
.ae-tool { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 11px; white-space: nowrap; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink-muted); font: 600 12px/1 var(--font-mono); text-decoration: line-through; cursor: pointer; }
.ae-tool input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.ae-tool:has(input:checked) { background: var(--surface-3); box-shadow: none; color: var(--ink); text-decoration: none; }
.ae-tool:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.ae-bar { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 10px 14px; border-radius: var(--radius-md); background: var(--attention-tint); font-size: 13.5px; line-height: 19px; }  /* changes made on the page and not written yet */
.ae-bar > span { flex: 1 1 220px; min-width: 0; }
.ae-add { color: var(--ok-ink); }
.ae-del { color: var(--failed-ink); }
.ae-who { display: inline-flex; align-items: center; gap: 4px; color: var(--ink-muted); font-size: 12px; font-weight: 600; white-space: nowrap; }  /* a field only a person sets */
/* an always-on automation's messages and its log */
.rs-q { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 8px; }
.rs-q small { display: block; color: var(--ink-muted); font-size: 12px; }
.rs-thread { margin-top: 10px; }
.rs-t { margin: 2px 0; }
.rs-re { margin: 6px 0 2px; padding: 6px 10px; border-radius: 8px; background: var(--surface-2); font-size: 13px; }
.rs-list { display: grid; gap: 4px; margin: 0; padding-left: 18px; list-style: disc; font-size: 14px; line-height: 20px; }  /* a list block of the page it writes */
.rs-log { max-height: 260px; margin: 0; padding: 12px 14px; overflow: auto; border-radius: 12px; background: var(--surface-2); color: var(--ink-muted); font: 500 12px/18px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
@media (max-width: 760px) { .ae-forms { grid-template-columns: minmax(0, 1fr); } .ae-part > summary { grid-template-columns: 18px minmax(0, 1fr) auto; } .ae-part > summary > span:not(.badge, .link) { grid-column: 2 / -1; grid-row: 2; } .ae-part > summary > .badge { grid-column: 2; grid-row: 3; justify-self: start; } .ae-part > summary > .link { grid-column: 3; grid-row: 1; } .ae-part__b { padding-left: 0; } .wt--groups th[scope="row"] { white-space: normal; } }

/* ============ a project's council in its Settings (WorkProjectSettings, #1242) ============ */
label.wf-sw { cursor: pointer; }  /* a switch in a form that is sent as a whole */
label.wf-sw input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
label.wf-sw:has(input:checked) { background: var(--ok); }
label.wf-sw:has(input:checked)::after { left: 19px; }
label.wf-sw:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.seg label:has(input:disabled), .seg input:disabled { color: var(--ink-faint); cursor: not-allowed; }
.cst { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; }  /* its one form, spaced as the card around it */
.cst .seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; }  /* four modes on the smallest phone: they scroll inside the form */
.cst-m { align-items: flex-start; }
.cst-m__f { flex: 1 1 auto; display: grid; grid-template-columns: minmax(96px, 150px) minmax(0, 1fr); gap: 6px; min-width: 0; }
.cst-m__f .wf-box, input.cst-w { width: 100%; }
.cst-m__l { grid-column: 1 / -1; }
input.cst-n { width: 76px; }
.cst-rm { position: relative; flex: none; }
.cst-rm input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.cst-rm:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.cst-rm span + span, .cst-rm:has(input:checked) span { display: none; }
.cst-rm:has(input:checked) span + span { display: inline; }
.cst-m:has(.cst-rm input:checked) .wf-box { color: var(--ink-faint); text-decoration: line-through; }
@media (max-width: 760px) { .cst-m__f { grid-template-columns: minmax(0, 1fr); } }  /* on a phone a model's whole name is read, so it has its own line */

/* ============ a project's Settings beside its council (WorkProjectSettings, #1363) ============ */
.wt--wrap td { overflow-wrap: anywhere; vertical-align: top; }  /* a repository, a host or a list of names wraps in its cell */
.wt--wrap .wt__t { min-width: 96px; }
.wt--wrap .code, .wps-forms .code { white-space: normal; overflow-wrap: anywhere; }
.wps .wf-props dd .code { display: inline; }  /* a comma stays on the line of the name before it */
.wps .wf-hint .code, .wps .wf-props dd > .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.wps-forms { display: grid; gap: 8px; min-width: 0; }  /* a form a target, each folded under its name */
.wps-forms .ae-forms { grid-template-columns: minmax(0, 1fr); }  /* the target over its issue: beside each other a choice of three forges has no room */
.wps-wide { grid-column: 1 / -1; }
.wps .wf-sys__l { overflow-wrap: anywhere; }
.wps-forms .wf-fold summary > span { flex: none; max-width: 45%; text-align: right; overflow-wrap: anywhere; }  /* a target's id has no space to break at */
:is(.wps, .wkc-pick) form.act:has(> :is(.field, .ae-forms)) { display: grid; gap: 10px; justify-items: start; }  /* a form of boxes, and its button under them */
:is(.wps, .wkc-pick) form.act > :is(.field, .ae-forms, .tk__acts) { justify-self: stretch; }
.wps .wl-open:not([open]) > form.act { display: none; }  /* closed, a form of boxes is not laid out either: the grid above would lay it out at its button's width, past the card */
.wps .tk__acts > .wl-open[open] { flex-basis: 100%; }  /* an open form has the card's width, its button the others' line */
.wps-chart { display: grid; gap: 6px; min-width: 0; margin: 0; container-type: inline-size; }
.wps-chart figcaption { color: var(--ink-muted); font-size: 11px; line-height: 14px; }
.wps-chart svg { display: block; width: 100%; height: auto; }
.wps-grid { stroke: var(--line); stroke-width: 1; }
.wps-axis { fill: var(--ink-muted); font-family: var(--font-sans); font-size: 11px; }
.wps-given { stroke: var(--ink-muted); stroke-width: 2; }
.wps-suggested { stroke: var(--attention); stroke-width: 2; stroke-dasharray: 6 5; }
.wps-peak { fill: var(--running); }
.wps-peak--oom { fill: var(--failed); stroke: var(--failed-ink); stroke-width: 1; }
.wps-key { display: flex; flex-wrap: wrap; gap: 6px 16px; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wps-key span { display: inline-flex; align-items: center; gap: 6px; }
.wps-key i { flex: none; width: 16px; border-top: 2px solid var(--ink-muted); }
.wps-key .wps-key--suggested { border-top: 2px dashed var(--attention); }
.wps-key :is(.wps-key--peak, .wps-key--oom) { width: 9px; height: 9px; border: 0; border-radius: 50%; background: var(--running); }
.wps-key .wps-key--oom { background: var(--failed); }
@media (max-width: 760px) { .wt--rows.wt--wrap th { width: 84px; } .wps-forms .wf-fold__b { padding-inline: 10px; } }
/* The chart shrinks with its card, its words do not: 10 px or more on screen at every width of the card. */
@container (max-width: 560px) { .wps-axis { font-size: 14px; } }
@container (max-width: 400px) { .wps-axis { font-size: 19px; } }
@container (max-width: 295px) { .wps-axis { font-size: 25px; } }

/* ============ a To do, a goal as several tasks, and what a review found (WorkNeedsYou, WorkGoalTasksCalm, WorkRoadmapCalm, WorkRun, WorkTasksCalm, #1470, #1310) ============ */
/* Moved from the Work cards' page style, so the console can paste them: a To do's mark, steps and what Done asks, and a goal's
   tasks. With them, what those cards draw since: a tag that is no state, a task of a goal as a form, and a review's findings. */
/* a To do (#1470): the parcel, the steps a person ticks, and the fields of the choice that is picked */
.mk--todo { background: var(--parked); color: var(--on-parked); }
.mk--todo .ic { width: 12px; height: 12px; }
.ny__steps { list-style: none; margin: 0; padding: 0; display: grid; gap: 4px; }
.ny__steps label { position: relative; display: flex; flex-wrap: wrap; gap: 0 8px; align-items: baseline; padding-left: 21px; cursor: pointer; }  /* who ticked it goes under the step, whole, where the two do not fit on one line */
.ny__steps label > span { min-width: 0; overflow-wrap: anywhere; }  /* a step is the agent's line: a part's number has no space to break at */
.ny__steps input { position: absolute; left: 0; top: 4px; margin: 0; accent-color: var(--parked); }
.ny__steps .ny__after { margin-left: 0; }
.ny__steps [aria-busy="true"] span { color: var(--ink-muted); }  /* a press on its way: its box is set, and no line strikes it yet */
.ny__who[aria-busy="true"]::after { content: " · saving"; }
.ny__steps .is-done span { color: var(--ink-muted); text-decoration: line-through; }
.ny__opts:not(:has([value="_wait"]:checked)) ~ .field[data-with="_wait"], .ny__opts:not(:has([value="_done"]:checked)) ~ .field[data-with="_done"] { display: none; }  /* as a box for words: the day it arrives, and what Done tells pi, show while their row is picked */
.field-row { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 160px), 1fr)); gap: 10px; }
.field-row > div { display: grid; gap: 6px; align-content: start; min-width: 0; }
.field-row label { color: var(--ink-muted); font-size: 12px; font-weight: 650; }
/* a tag that is no state: which lane a task goes to, that an item is from a plan, the one person a To do is for */
.wf-tag { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border-radius: var(--radius-pill); background: var(--surface-3); color: var(--ink); font-size: 12px; line-height: 16px; font-weight: 700; white-space: nowrap; }
/* a goal's words, and its tasks in order (#1310): a row a task, as a form before they are made */
.gps__goal { margin: 0; font-size: 16px; line-height: 24px; font-weight: 600; overflow-wrap: anywhere; }
.gps { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin: 0; padding: 0; list-style: none; }
/* what a second agent found (#1310): a key and one line each, its words plain */
.fnd { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 0; list-style: none; }
.fnd li { display: grid; gap: 1px; padding: 8px 10px; border-radius: 10px; background: var(--surface-2); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.fnd code { color: var(--ink-muted); font: 600 12px/16px var(--font-mono); }
.fnd small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }  /* what a finding holds the change back for, by the task's Done means */
.wf-fold__b .fnd li, .stt .fnd li { background: var(--surface); }
.stt .fnd { margin-top: 8px; }
.tk .wf-fold summary > span { min-width: min-content; overflow-wrap: break-word; }  /* on a lane's card a fold's count keeps its words whole beside a long title */

/* ============ the Automations pages (WorkAutomationsCalm, WorkEventCheckCalm, WorkFlowsMapCalm, WorkWatchCalm, #1359) ============ */
/* Moved from the Work cards' page style (#1352), so the console can paste them, and grown by what those pages carry over:
   the list, the week and the day as lanes, the starters, a form's fields, the map of skills and a watch's board. */
.wf-autos__more { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 18px; }
.wf-autos__more li { display: flex; gap: 4px 10px; align-items: baseline; flex-wrap: wrap; min-width: 0; }
.wf-autos__more li > .muted { margin-left: auto; font-size: 12px; }
.wf-autos__more .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.wf-tools__f > .seg b { font-weight: 650; }

/* a starter as a tile, or as a row in a narrow column: the same list, as many beside each other as fit */
.wf-tpls { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.wf-tpls--rows { grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); }
.wf-tpls--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.wf-tpl { display: grid; gap: 4px; align-content: start; min-width: 0; padding: 14px; border-radius: 14px; background: var(--surface-2); color: var(--ink); text-decoration: none; }
.wf-tpl--row { grid-template-columns: 32px minmax(0, 1fr); gap: 10px; }
.wf-tpl--row > div { display: grid; gap: 3px; min-width: 0; }
.wf-tpl__i { display: grid; place-items: center; width: 32px; height: 32px; margin-bottom: 4px; border-radius: 10px; background: var(--surface); }
.wf-tpl b { font-size: 14px; }
.wf-tpl__t { display: flex; gap: 4px 8px; align-items: center; flex-wrap: wrap; font-size: 14px; line-height: 20px; font-weight: 700; }
.wf-tpl__t a { color: inherit; text-decoration: none; }
.wf-tpl__t a:hover { text-decoration: underline; }
.wf-tpl__t .chip { height: 20px; }
.wf-tpl small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wf-tpl__c { margin-top: 4px; color: var(--ink-faint); font-size: 12px; font-weight: 650; }
.wf-tpl--row .wf-tpl__c { margin-top: 2px; color: var(--ink); }
.wf-tpl .wf-props { margin: 8px 0 4px; }
.wf-tpl .tk__acts { margin-top: 6px; }
.as-in { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px; align-items: end; padding: 10px; border-radius: 16px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.as-in textarea { border: 0; background: transparent; color: var(--ink); font: inherit; font-size: 14px; resize: none; outline: none; }
.as-foot { color: var(--ink-faint); font-size: 12px; line-height: 16px; }

/* a form's fields, two beside each other; a pair of columns; what a person ticks in one */
.wf-fields { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px 16px; align-items: start; }
.wf-fields--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.wf-fields__w { grid-column: 1 / -1; }
.wf-fields .textarea { min-height: 0; }
.wf-fields__set { display: flex; gap: 8px 18px; flex-wrap: wrap; min-width: 0; margin: 0; padding: 0; border: 0; font-size: 13.5px; }
.wf-fields__set legend { padding: 0; }
.wf-check .muted { font-weight: 500; }
.wf-list { display: grid; gap: 4px; margin: 0; padding-left: 18px; list-style: disc; font-size: 13.5px; line-height: 19px; }
.wf-two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; align-items: start; }
.wf-two > * { min-width: 0; }
.wf-two--wide { grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr); }
.wt--slot th:first-child { width: 18px; }  /* the status slot's column is as wide as its mark */
.wt .wf-check { white-space: nowrap; }
.wt--slot td > .tk__acts { flex-wrap: nowrap; }
/* a table of many columns in a page of two: its columns stand closer, so its last one is not cut off on a laptop */
.wt--close th, .wt--close td { padding-inline: 4px; }
.wt--close .wt__t { min-width: 136px; }
.wt--close .wt__t .code { white-space: normal; overflow-wrap: anywhere; }  /* a model's long name wraps too */
.wt__r .code, .wt__r.code, .wf-fold summary > b .code { white-space: normal; overflow-wrap: anywhere; }  /* a delivery's job id is 39 letters and may be longer: it wraps in its column and in a fold's head */
.wt--why td { vertical-align: top; }
.wt--why td:first-child, .wt--why th:first-child { width: 34px; color: var(--ink-muted); text-align: left; }
.wf-card > .diff + .diff, .confirm > .diff + .diff { margin-top: -4px; }
.wf-meters > .meterrow { grid-template-columns: minmax(0, 1fr) auto; gap: 6px var(--space-3); }  /* meters under each other: the bar has a line of its own, so all are as long */
.wf-meters > .meterrow > .pbar { grid-column: 1 / -1; grid-row: 2; }
.wf-card--fold { padding: 8px; }
.wf-card--fold > .wf-fold { background: transparent; }

/* what a task meets: a fold a group in the worker's order, a row a bound, and what comes after the one that stops it fainter */
.wf-meet { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-meet li { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 2px 10px; align-items: start; }
.wf-meet li > span:not(.mk) { display: grid; grid-template-columns: 148px minmax(0, 1fr); gap: 0 12px; min-width: 0; font-size: 13.5px; line-height: 19px; overflow-wrap: anywhere; }
.wf-meet li > .mk { margin-top: 1px; }
.wf-meet .link { font-size: 12.5px; line-height: 19px; }
.wf-meet .is-after > span, .wf-meet__g.is-after > summary { color: var(--ink-muted); }
.wf-meet .is-after b, .wf-meet__g.is-after > summary b { font-weight: 600; }
.wf-meet__g > summary > .mk { margin-left: 0; }
.wf-meet__g > summary > .mk--fix { color: var(--failed); }
.wf-meet__g > summary .ic { flex: none; }
.wf-meet__g[open] > summary .mk .ic { transform: none; }
.wf-meet__all { display: grid; gap: 16px 28px; grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
.wf-meet__o { display: grid; gap: 8px; min-width: 0; }

/* lanes of time: a week of schedules and pause windows, a day of dispatchers. Every place in them is an attribute of the SVG. */
.aw { display: grid; grid-template-columns: 188px minmax(0, 1fr); gap: 14px; }
.aw-l { display: grid; grid-auto-rows: 34px; margin: 0; padding: 0; list-style: none; }
.aw-l li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 0 8px; align-content: center; color: var(--ink-muted); font-size: 12px; line-height: 14px; }
.aw-l li > :first-child { grid-row: 1 / 3; align-self: center; justify-self: center; }
.aw-l b { overflow: hidden; color: var(--ink); font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.aw-l small { grid-column: 2; font-size: 11.5px; }
.aw-svg { display: block; width: 100%; overflow: visible; }
.aw-bed { fill: var(--surface-2); }
.aw-day { stroke: var(--line-strong); stroke-width: 1; stroke-dasharray: 2 4; }
.aw-quiet { fill: var(--surface-3); stroke: var(--line-strong); stroke-width: 1; }
.aw-ran { fill: var(--ink-muted); }
.aw-next { fill: var(--surface); stroke: var(--running); stroke-width: 2.5; }
.aw-no { overflow: visible; fill: none; stroke: var(--refused); stroke-width: 2.5; stroke-linecap: round; }
.aw-tick { stroke: var(--ink-faint); stroke-width: 2; stroke-linecap: round; }
.aw-step { fill: var(--running); }
.aw-now { stroke: var(--ink); stroke-width: 2; }
/* A week lane's label (#1359): its name, then its short words, as wide as its lanes and cut with an ellipsis where they end, so
   a long name takes the room the panel has in any font: the short words give way first, down to their start, then the name.
   The name does not shrink as a flex item (WebKit and Gecko shrink it before the short words do); its own cap cuts it.
   An SVG text cannot cut itself, so it is HTML in a foreignObject. */
.aw-lab { display: flex; gap: 6px; align-items: baseline; min-width: 0; white-space: nowrap; font-family: var(--font-sans); line-height: 16px; }
.aw-lab b { overflow: hidden; flex: 0 0 auto; max-width: calc(100% - 6em); color: var(--ink); font-size: 12px; font-weight: 700; text-overflow: ellipsis; }
.aw-lab span { overflow: hidden; flex: 0 1000 auto; min-width: 6em; color: var(--ink-muted); font-size: 11px; font-weight: 500; text-overflow: ellipsis; font-variant-numeric: tabular-nums; }
.aw-ax { fill: var(--ink-muted); font-weight: 500; font-family: var(--font-sans); font-size: 11px; font-variant-numeric: tabular-nums; }
.aw-key { display: flex; gap: 6px 16px; flex-wrap: wrap; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.aw-key > span { display: inline-flex; gap: 6px; align-items: center; }
.aw-k { width: 10px; height: 10px; border-radius: 50%; }
.aw-k--ran { background: var(--ink-muted); }
.aw-k--next { box-shadow: inset 0 0 0 2.5px var(--running); }
.aw-k--no { border-radius: 0; overflow: visible; fill: none; stroke: var(--refused); stroke-width: 2.5; stroke-linecap: round; }
.aw-k--quiet { width: 18px; border-radius: 5px; background: var(--surface-3); box-shadow: inset 0 0 0 1px var(--line-strong); }
.aw-k--tick { width: 2px; border-radius: 1px; background: var(--ink-faint); }
.aw-k--step { width: 14px; border-radius: 4px; background: var(--running); }

/* the map of skills: its positions are attributes, its size stays, and it scrolls inside its card */
.fmap { min-width: 0; overflow-x: auto; border-radius: var(--radius-md); }
.fmap:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.fmap__svg { display: block; max-width: none; }
.fmap text { fill: var(--ink); font-family: var(--font-sans); font-size: 12.5px; }
.fmap .b { font-weight: 700; }
.fmap .g { font-size: 13px; font-weight: 750; }
.fmap .s { fill: var(--ink-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.fmap .l, .fmap-key .l { fill: var(--ink-muted); font-family: var(--font-sans); font-size: 11px; font-weight: 650; }
.fmap__g { fill: none; stroke: var(--line); stroke-width: 1.5; }
.fmap__n { text-decoration: none; }
.fmap__n rect { fill: var(--surface-2); stroke: var(--line-strong); stroke-width: 1.5; }
.fmap__n--s rect, .fmap__n--s-on rect { fill: var(--surface); stroke: var(--ink-muted); }
.fmap__n--s-on rect { stroke: var(--running); stroke-width: 2.5; }
.fmap__n--t-on rect { fill: var(--primary); stroke: var(--primary); }
.fmap__n--t-on text.b, .fmap__n--t-on text.s { fill: var(--on-primary); }
.fmap__n--t-spent rect, .fmap__n--spent rect, .fmap__n--orphan rect { fill: none; stroke: var(--line-strong); stroke-dasharray: 2 4; }
.fmap__n--t-spent .b, .fmap__n--spent .b, .fmap__n--orphan .b { fill: var(--ink-muted); }
.fmap__n--unv rect { fill: var(--surface); stroke: var(--ink-faint); stroke-dasharray: 6 4; }
.fmap__n--own rect { fill: var(--surface-2); stroke: var(--ink-muted); }
.fmap__sp { fill: none; stroke: var(--ink-muted); stroke-width: 1.5; }
.fmap__n .fmap__in { fill: var(--surface); stroke: var(--ink-faint); }  /* a skill that holds others: a second box behind it */
.fmap__n--far rect { fill: var(--attention-tint); stroke: var(--attention); stroke-dasharray: 6 4; }
.fmap__n--bad rect { fill: var(--failed-tint); stroke: var(--failed); stroke-dasharray: 6 4; }
.fmap__n:focus-visible { outline: none; }
.fmap__n:focus-visible rect { stroke: var(--focus); stroke-width: 3; }
.fmap__w { fill: none; stroke: var(--line-strong); stroke-width: 1.5; }
.fmap__w--uses { stroke: var(--ink-muted); stroke-dasharray: 9 3 2 3; }
.fmap__w--seen { stroke: var(--ink-muted); stroke-width: 4; }
.fmap__w--maybe { stroke: var(--running); stroke-dasharray: 5 4; }
.fmap__w--arm { stroke-dasharray: 2 4; }
.fmap__w--config.is-on, .fmap__w--seen.is-on { stroke: var(--running); }
.fmap__dot { fill: var(--attention); stroke: var(--surface); stroke-width: 2; }
.fmap__ring { fill: none; stroke: var(--ok); stroke-width: 2.5; }
.fmap-key { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px 20px; }
.fmap-key > div { display: grid; gap: 8px; align-content: start; }
.fmap-key ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.fmap-key li { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 10px; align-items: start; font-size: 13px; line-height: 17px; }
.fmap-key li > span { display: grid; gap: 1px; }
.fmap-key small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }

/* a watch's board: six kinds of block, drawn from data */
.wwb { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.wwb__b { display: grid; gap: 6px; align-content: start; min-width: 0; padding: 14px; border-radius: 14px; background: var(--surface-2); font-size: 13px; line-height: 19px; overflow-wrap: anywhere; }
.wwb__b--wide { grid-column: span 2; }
.wwb__b h3 { font-size: 13px; line-height: 18px; font-weight: 750; }
.wwb__b ul, .wwb__b ol { display: grid; gap: 2px; margin: 0; padding-left: 18px; list-style: disc; }
.wwb__b ol { list-style: decimal; }
.wwb__b > small { color: var(--ink-muted); font-size: 11.5px; }
.wwb__n { font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.wwb__n span { color: var(--ink-muted); font-size: 13px; font-weight: 600; letter-spacing: 0; }
.wwb-line { display: block; width: 100%; height: 96px; }
.wwb-line polyline, .wwb-line line { vector-effect: non-scaling-stroke; }
.wwb-line polyline { fill: none; stroke: var(--running); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; }
.wwb-line line { stroke: var(--line-strong); stroke-width: 1; }
.wwb__ax { display: flex; justify-content: space-between; color: var(--ink-muted); font-size: 11px; line-height: 14px; font-variant-numeric: tabular-nums; }
@media (max-width: 1180px) { .wf-fields--3 { grid-template-columns: repeat(2, minmax(0, 1fr)); } .wf-two, .wf-two--wide, .wf-tpls--3 { grid-template-columns: minmax(0, 1fr); } }
@media (max-width: 760px) {
  .wf-tpls, .wf-fields, .wwb, .fmap-key, .wf-meet__all, .wf-meet li > span:not(.mk) { grid-template-columns: minmax(0, 1fr); }
  .wf-meet li { grid-template-columns: 18px minmax(0, 1fr); }
  .wf-meet li > .link { grid-column: 2; }
  .wwb__b--wide { grid-column: auto; }
  .aw { grid-template-columns: minmax(0, 1fr); gap: 8px; }
}

/* ============ Home's runs in short (WorkHomeCalm, #1476) ============ */
/* The run timeline as a summary: one row per project, each run a thin bar on its lane, drawn with the timeline's own marks
   (tp--*, tail, tl-future, tnow, tax, tnowcap). A narrow card keeps the whole hours that stand clear of now. */
.rsum { display: grid; grid-template-columns: max-content minmax(0, 1fr); column-gap: 12px; align-items: center; }
.rsum__lbl { align-self: stretch; display: flex; align-items: center; min-width: 72px; max-width: 160px; border-top: 1px solid var(--line); }  /* the column fits its longest tag, so an id of 11 characters is whole; past the cap it is cut */
.rsum__lbl .wf-ptag { flex: 0 1 auto; min-width: 0; max-width: 100%; }
.rsum__name { min-width: 0; overflow: hidden; text-overflow: ellipsis; }  /* a project id of 32 characters is cut in its tag, never over the bars nor a column of letters */
.rsum__r { display: block; width: 100%; border-top: 1px solid var(--line); }
.rsum__r--axis { border-top: 1px solid var(--line); }
.rsum__r a:hover rect, .rsum__r a:focus-visible rect, .rsum__r a:hover circle, .rsum__r a:focus-visible circle { stroke: var(--ink); stroke-width: 1.5; }
.rsum-ref { fill: var(--refused); }
.rsum .tp--ok { fill: var(--line-strong); }  /* a finished run is a bar of its own, so it needs 3 to 1 against the card */
.rsum-rv { fill: var(--review); }
.rsum-m { flex: none; margin-left: 8px; color: var(--ink-muted); font-size: 12.5px; text-decoration: underline; text-underline-offset: 3px; }
span.rsum-m { text-decoration: none; }
.rsum__note { overflow-wrap: anywhere; }  /* what comes next and a note may name a host or a queue of 64 letters or more: it wraps in the card */
@media (max-width: 760px) {
  .rsum { column-gap: 8px; }
  .rsum__lbl { min-width: 64px; max-width: 112px; }
  .rsum .tax--wide { display: none; }
  .rsum-m { margin-left: 2px; }
}

/* ============ a project's roadmap (WorkRoadmapCalm, WorkTimelineCalm, WorkRoadmapItemCalm, #1363): Now, Next and Later, and the timeline ============ */
/* Moved from the Work cards' page style. The lanes are three columns of their items that stack on a narrow screen; the
   timeline is an SVG whose every position is an attribute, so it needs no style attribute, and it scrolls inside its frame. */
.rms { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.rm { display: grid; gap: 8px; align-content: start; min-width: 0; padding: 12px; border-radius: 12px; background: var(--surface-2); }
.rm ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.rm li { display: grid; gap: 4px; justify-items: start; min-width: 0; padding: 10px; border-radius: 10px; background: var(--surface); font-size: 13px; }
.rm li .tk__ref { max-width: 100%; white-space: normal; overflow-wrap: break-word; }  /* a reference of a long repository breaks where its lane ends, and keeps its width beside a tag */
.rm li > b, .rm li > .wf-sys__l { max-width: 100%; overflow-wrap: break-word; }
.rm li .tk__acts { max-width: 100%; }
.rm li .wf-tag { max-width: 100%; height: auto; min-height: 20px; padding-top: 2px; padding-bottom: 2px; white-space: normal; overflow-wrap: break-word; }  /* a mark that names a long reference wraps in its lane */
.rm li > .wf-sys__l { font-size: 12px; line-height: 17px; }  /* under an item: the flow's reason, pi-dispatch's facts */
.rm li > .wf-sys__l > .ic { margin-right: 4px; vertical-align: -3px; }
.rm li > .wf-fold { justify-self: stretch; }  /* an item's Move, folded under it */
.rm li > .wf-fold summary { padding: 4px 8px; font-size: 12.5px; line-height: 18px; }
.rm li > .wf-fold > .wf-fold__b { padding: 2px 8px 8px; }
.wf-card > .seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; }  /* a choice of one right in a card (the repositories) scrolls inside it on a phone */
.rm-legend { display: flex; gap: 6px 14px; flex-wrap: wrap; font-size: 12px; color: var(--ink-muted); }
.rm-legend span { display: inline-flex; align-items: center; }
.rm-legend span > .ic, .rm-legend span > .gt-k { margin-right: 4px; }  /* a mark stands a little from its words; a word in bold runs on into its colon */
.gt-wrap { overflow-x: auto; margin: 4px 0 10px; border: 1px solid var(--line); border-radius: var(--radius-md); background: var(--surface); }
.gt-wrap:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.gt { display: block; font-size: 12px; }
.gt-band { fill: var(--surface-2); }
.gt-band--list { fill: var(--running-tint); }
.gt-kind { fill: var(--ink-muted); font-size: 11px; font-weight: 600; }
.gt-grp { fill: var(--ink); font-size: 12.5px; font-weight: 700; }
.gt-grid { stroke: var(--line); stroke-width: 1; }
.gt-wk { fill: var(--ink-muted); font-size: 11.5px; font-weight: 600; }
.gt-today { stroke: var(--failed); stroke-width: 1.5; stroke-dasharray: 3 3; }
.gt-today-l { fill: var(--failed-ink); font-size: 11px; font-weight: 700; }
.gt-ref { fill: var(--running-ink); font-family: var(--font-mono); font-size: 11.5px; font-weight: 700; }
.gt-ttl { fill: var(--ink); font-size: 12px; }
.gt-note { fill: var(--ink-muted); font-size: 11px; font-weight: 600; paint-order: stroke; stroke: var(--surface); stroke-width: 4px; stroke-linejoin: round; }
.gt-ttl--ms { font-weight: 700; }
.gt-note--parked { fill: var(--parked-ink); }
.gt-note--blocked { fill: var(--attention-ink); }
.gt-note--now { fill: var(--running-ink); }
.gt-note--ms { fill: var(--ink); font-weight: 700; }
.gt-b { stroke-width: 1.5; }
.gt-b--done { fill: var(--ok); stroke: var(--ok); }
.gt-b--now { fill: var(--running); stroke: var(--running); }
.gt-b--plan { fill: var(--running-tint); stroke: var(--running); stroke-dasharray: 4 3; }
.gt-b--later { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 4 3; }
.gt-b--ghost { fill: none; stroke: var(--ink-muted); stroke-dasharray: 2 3; }
.gt-b--parked { fill: var(--parked); stroke: var(--parked); }
.gt-b--stall { fill: var(--parked-tint); stroke: var(--parked); stroke-dasharray: 3 3; }
.gt-b--council { fill: var(--idle); stroke: var(--ink-muted); }  /* its council looks first (#1240): no person's yet, so no parked tone */
.gt-b--blocked { stroke: var(--attention); }
.gt-b--fin { fill: var(--ok); stroke: var(--ok); }
.gt-b--np { fill: var(--surface-2); stroke: var(--ink-faint); stroke-dasharray: 1.5 2.5; }
.gt-note--fin { fill: var(--ok-ink); }
.gt-note--failed { fill: var(--failed-ink); }  /* how a run ended: no item of a roadmap fails */
.gt-note--council, .gt-note--plan, .gt-note--later { fill: var(--ink-muted); }  /* a forecast's or an estimate's note (held, after, pinned, from a plan): the note's own tone */
.gt-hatch-bg { fill: var(--attention-tint); }
.gt-hatch { stroke: var(--attention); stroke-width: 2; }
.gt-b--crit { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.gt-ms { fill: var(--ink); }
.gt-dep { fill: none; stroke: var(--ink-muted); stroke-width: 1.5; stroke-linejoin: round; }
.gt-dep--flow { stroke-dasharray: 4 3; }
.gt-dep--stuck { stroke: var(--attention); stroke-width: 2; }
.gt-dep--crit { stroke: var(--ink); stroke-width: 2; }
.gt-arr { fill: var(--ink-muted); }
.gt-arr--stuck { fill: var(--attention); }
.gt-legend { margin: 6px 0 4px; }
.gt-k { display: inline-block; width: 18px; height: 10px; border-radius: 3px; border: 1.5px solid transparent; vertical-align: -1px; }
.gt-k--done { background: var(--ok); }
.gt-k--now { background: var(--running); }
.gt-k--parked { background: var(--parked); }
.gt-k--stall { background: var(--parked-tint); border: 1.5px dashed var(--parked); }
.gt-k--council { background: var(--idle); border-color: var(--ink-muted); }
.gt-k--blocked { background: repeating-linear-gradient(45deg, var(--attention) 0 2px, var(--attention-tint) 2px 5px); border-color: var(--attention); }
.gt-k--plan { background: var(--running-tint); border: 1.5px dashed var(--running); }
.gt-k--later { background: var(--surface-2); border: 1.5px dashed var(--ink-faint); }
.gt-k--crit { background: var(--surface); border: 2.5px solid var(--ink); }
.gt-k--dep { height: 0; border-radius: 0; border: 0; border-top: 2px solid var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--flow { height: 0; border-radius: 0; border: 0; border-top: 2px dashed var(--ink-muted); width: 20px; vertical-align: 3px; }
.gt-k--ms { width: 10px; height: 10px; background: var(--ink); transform: rotate(45deg); border-radius: 1px; }
.gt-k--np { background: var(--surface-2); border: 1.5px dotted var(--ink-faint); }
.gt-row3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); align-items: start; margin-top: var(--space-4); }
/* A board dragged (#1294): an item of Now, Next or Later taken by the pointer, the place it will land, several picked together,
   an empty lane to drop into, and the line above the board that says what moved, with its Undo. A timeline's row is dragged
   within its lane by the band under its label (#1363), a line at the edge where it will land. */
.rm-lanes--board .rm-item[data-ref]:not([data-fixed]) { cursor: grab; }
.rm-lanes--dragging, .rm-lanes--dragging .rm-item { cursor: grabbing; }
.rm-items--drop { min-height: 44px; border: 1px dashed var(--line-strong); border-radius: var(--radius-md); }  /* an empty lane, as tall as a press */
.rm-items--drop:empty { display: block; }
.rm-ghost { background: var(--surface-2); color: var(--ink-faint); outline: 2px dashed var(--ink-faint); outline-offset: 2px; }
.rm-chosen { background: var(--surface-2); }
.rm-dragging { background: var(--surface); outline: 2px solid var(--line-strong); }
.rm-picked { background: var(--running-tint); }
.rm-moved { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; margin: 0; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface); }
.rm-moved__s { min-width: 0; overflow-wrap: anywhere; }
.gt-hit { fill: transparent; }
.gt--rows .gt-row[data-ref]:not([data-fixed]) :is(.gt-hit, .gt-ref, .gt-ttl) { cursor: grab; }
.gt--dragging, .gt--dragging * { cursor: grabbing; }
.gt-row--drag { opacity: .85; }
.gt-drop { stroke: var(--focus); stroke-width: 2; }
@media (max-width: 1180px) { .rms, .gt-row3 { grid-template-columns: minmax(0, 1fr); } }  /* the bundle's narrow width, where the card's page style said 1100 px for the timeline's row of three */

/* ============ lists that span projects (WorkListsCalm, #1720): a list's four lanes ============ */
/* Tasks as bars in time, a row each by its title (issue #1720, Projects > Timeline). */
.tl9 ul { margin: 0; padding: 0; list-style: none; }
.tl9-x { display: block; width: calc(100% - 228px); margin: 0 0 8px 228px; overflow: visible; }
.tl9-x text { fill: var(--ink-muted); font-size: 13px; }
.tl9-in { position: relative; }
.tl9-p { position: relative; padding: 8px 0; }
.tl9-p + .tl9-p { border-top: 1px solid var(--line); }
.tl9-p h3 { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 12px; margin: 0; font-size: 13.5px; line-height: 24px; }
.tl9-p h3 .cl-more { font-size: 13px; font-weight: 450; }
.tl9 li a { display: grid; grid-template-columns: 212px minmax(0, 1fr); gap: 16px; align-items: center; padding: 1px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.tl9 li a:hover > span { text-decoration: underline; }
.tl9 li a > span { overflow-wrap: anywhere; }
.tl9 li small { display: block; color: var(--ink-muted); font-size: 13px; font-weight: 450; line-height: 18px; }
.tl9 li small.tl9-phone { display: none; }
.tl9 li svg { display: block; overflow: visible; }
.tl9-goal { font-weight: 650; }
.tl9-goal path { fill: var(--ink); }
.tl9-t { fill: var(--ink-muted); font-size: 13px; font-weight: 450; stroke: var(--surface); stroke-width: 4; paint-order: stroke; }
.tl9-t--you { fill: var(--parked-ink); font-weight: 650; }
.tl9-b { stroke-width: 1; }
.tl9-b--you { fill: var(--parked); }
.tl9-b--work { fill: var(--running); }
.tl9-b--to { fill: var(--surface); stroke: var(--line-strong); stroke-dasharray: 4 3; }
.tl9-b--yout { fill: var(--parked-tint); stroke: var(--parked); }
.tl9-b--workt, .tl9-b--plant { fill: var(--running-tint); stroke: var(--running); }
.tl9-b--holdt { fill: var(--attention-tint); stroke: var(--attention); }
.tl9-b--g { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.tl9-n { margin: 8px 0 0; }
.sl-k .tl9-k { width: 20px; height: 10px; border-radius: 4px; }
.tl9-k--you { background: var(--parked); }
.tl9-k--work { background: var(--running); }
.tl9-k--hold { background: var(--attention-tint); box-shadow: inset 0 0 0 1px var(--attention); }
.tl9-k--plan { background: var(--running-tint); box-shadow: inset 0 0 0 1px var(--running); }
.tl9-k--guess { box-shadow: inset 0 0 0 1px var(--line-strong); }
.tl9-k--goal { box-shadow: inset 0 0 0 2px var(--ink); }
@media (max-width: 760px) {
  .tl9-x { width: 100%; margin-left: 0; }
  .tl9-x text:nth-child(even), .tl9 .tl9-wide { display: none; }
  .tl9 li small.tl9-phone { display: block; }
  .tl9 li a { grid-template-columns: minmax(0, 1fr); gap: 0; padding: 3px 0; }
  .tl9 li a > span { justify-self: start; padding-right: 8px; background: var(--surface); }
  .tl9 .tl9-grid { inset: 0; width: 100%; }
}

/* Moved from the card's page style as its page was built. Now, Next, Later and Not planned side by side, one under another on a phone. A
   task is one block: its title, which opens its page, its project and marks under it, and its Move at the row's end, a fold whose
   summary is the round button: opened, its menu takes a line of its own under the task. A long lane holds every row and shows the
   first four until its last line is opened, so a drop at the end of what is seen has the row it lands above. */
.ll { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.ll-c { min-width: 0; padding: 12px; border-radius: 18px; background: var(--surface-2); }
.ll-c h3 { display: flex; justify-content: space-between; margin: 0 4px 10px; font-size: 14px; line-height: 20px; }
.ll-c h3 small { color: var(--ink-muted); font-size: 13px; font-weight: 450; }
.ll-c ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.ll-c li { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px; min-width: 0; padding: 11px 8px 11px 13px; border-radius: 14px; background: var(--surface); }
.ll-i { display: grid; flex: 1 1 0; gap: 7px; min-width: 0; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.ll-i:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ll-i b { overflow-wrap: anywhere; font-weight: 600; }
.ll-i > span { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; min-width: 0; }
.ll-i .wf-ptag, .ll-i .wf-tag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; }
.ll-i .wf-tag { border-radius: 10px; }  /* a long name wraps in it */
.ll-c > .wf-note { margin: 0 4px; }
.ll-c:not(:has(> .ll-more[open])) .rm-items > li:nth-child(n+5) { display: none; }
.ll-more > summary { list-style: none; margin: 10px 4px 0; cursor: pointer; }
.ll-more > summary::-webkit-details-marker { display: none; }
.ll-more:not([open]) > summary > span + span, .ll-more[open] > summary > span:first-child { display: none; }
.ll-older > summary { list-style: none; cursor: pointer; }
.ll-older > summary::-webkit-details-marker { display: none; }
.cl--act.ll-off .tk__acts { flex: 0 1 auto; justify-content: flex-end; }  /* its three buttons go under one another where the line is a phone's */
.wl-move > summary { list-style: none; width: 26px; height: 26px; }
.wl-move > summary::-webkit-details-marker { display: none; }
.wl-move:not([open]) > :not(summary), .wl-open:not([open]) > :not(summary) { display: none; }  /* folded, its menu is not laid out at all: a closed details only hides what it holds, which still lays out at the button's width, past the lane */
.wl-move[open] { display: grid; flex-basis: 100%; gap: 6px; justify-items: end; }
.wl-move[open] > summary { background: var(--surface-2); color: var(--ink); }
.wl-move[open] > .tk__acts { justify-self: stretch; }
/* A button that opens its own form (WorkListsCalm's Change): the button is the fold's summary, so one
   control opens the form under it with no script, and the same press shuts it. In a card's head, opened, it takes the head's width
   under the title, the button at its right. */
.wl-open > summary { list-style: none; cursor: pointer; }
.wl-open > summary::-webkit-details-marker { display: none; }
.wl-open[open] { display: grid; gap: 12px; justify-items: start; }
.wl-open[open] > :not(summary) { justify-self: stretch; }
.wf-card__h:has(> .wf-card__end > .wl-open[open]) { flex-wrap: wrap; }
.wf-card__h > .wf-card__end:has(> .wl-open[open]) { flex-basis: 100%; }
.wf-card__end > .wl-open[open] { flex-basis: 100%; justify-items: end; }
@media (max-width: 760px) { .ll { grid-template-columns: minmax(0, 1fr); } .wl-move > summary { width: 44px; height: 44px; } }  /* a phone's press, as the bundle's round buttons there */

/* ============ a set of questions (WorkQuestionsCalm, #1566): asked at once, answered together ============ */
/* Moved from the card's page style as its page was built. The questions stand across the top with Submit last; a question has its
   choices on the left, numbered, and the picked one explained on the right; Submit lists the answers. */
.wq-key { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: var(--radius-sm); background: var(--surface-3); color: var(--ink); font-size: 13px; font-weight: 700; }
.wq-pair { display: flex; flex-wrap: wrap; gap: 12px; align-items: stretch; }
.wq-opts { display: grid; flex: 1 1 280px; gap: 8px; align-content: start; min-width: 0; }
.wq-opt { position: relative; display: flex; gap: 12px; align-items: flex-start; min-height: 44px; padding: 12px 14px; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line-strong); cursor: pointer; }
.wq-opt > span:last-child { min-width: 0; font-size: 14px; line-height: 20px; }
.wq-opt em { display: inline-block; margin-left: 8px; padding: 0 8px; border-radius: var(--radius-pill); background: var(--parked-tint); color: var(--parked-ink); font-size: 12px; line-height: 18px; font-style: normal; font-weight: 700; }
.wq-opt small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-opt:has(:checked) { background: var(--parked-tint); box-shadow: inset 0 0 0 2px var(--parked); }
.wq-opt:has(:checked) .wq-key { background: var(--parked); color: var(--on-parked); }
.wq-opt:has(:checked) em { background: var(--surface); }
.wq-opt:has(:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.wq-why { display: grid; flex: 1.35 1 320px; gap: 12px; align-content: start; min-width: 0; padding: 18px 20px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 15px; line-height: 22px; }
.wq-why h3 { font-size: 17px; line-height: 24px; font-weight: 650; }
.wq-why dl { display: grid; gap: 8px; margin: 0; font-size: 14px; line-height: 20px; }
.wq-why dl > div { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 12px; }
.wq-why dt { color: var(--ink-muted); font-weight: 600; }
.wq-why dd { margin: 0; }
.wq-why textarea { width: 100%; height: auto; padding: 12px 14px; line-height: 22px; resize: vertical; }
.wq-keep { display: flex; align-items: center; gap: 10px; min-height: 32px; font-size: 14px; font-weight: 600; }
.td-photo { display: grid; gap: 6px; justify-items: start; }
.td-photo .input { height: auto; padding: 6px; }
.td-photo .input::file-selector-button { margin: 0 10px 0 0; padding: 6px 12px; border: 0; border-radius: 999px; background: var(--surface); color: var(--ink); font: inherit; font-weight: 650; }
.td-photo__got { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; }
.td-photo__got img { display: block; max-width: min(100%, 240px); max-height: 180px; border-radius: 8px; border: 1px solid var(--line); }
.wq-keep input { width: 18px; height: 18px; accent-color: var(--parked); }
.wq-check { margin: 14px 0; }
.wq-check li { display: flex; flex-wrap: wrap; gap: 4px 16px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-check li > span { flex: 1 1 220px; min-width: 0; color: var(--ink-muted); overflow-wrap: anywhere; }
.wq-check li > b { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; white-space: pre-line; }
.wq-check small { display: block; font-size: 12px; line-height: 16px; }  /* when a settled question was answered */
.wq-check .wf-fold { flex: 1 1 100%; min-width: 0; }
.wq-done { margin: 10px 0 14px; }
.wq-done li { display: flex; gap: 10px; align-items: flex-start; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-done li > span:last-child { flex: 1 1 0; min-width: 0; overflow-wrap: anywhere; }
.wq-done .ic { display: block; margin-top: 3px; color: var(--ink-muted); }
.wq-done small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }  /* a line the last review found not true yet */
.wq-why--wide { margin: 0 0 4px; gap: 8px; }
.wq-why ul { display: grid; gap: 8px; min-width: 0; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }  /* what reviews found beside a task's finish line */
.wq-why li { min-width: 0; }
/* a change to a protected file: what changes, what it can reach, how it is undone */
.wac-facts { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 8px; margin: 0; }
.wac-facts > div { display: grid; gap: 2px; align-content: start; padding: 14px 16px; border-radius: var(--radius-md); background: var(--surface-2); }
.wac-facts dt { color: var(--ink-muted); font-size: 12px; line-height: 16px; font-weight: 600; }
.wac-facts dd { display: grid; gap: 2px; margin: 0; font-size: 15px; line-height: 21px; }
.wac-facts small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-why + .wf-sys__l { margin-top: 12px; }
.wf-fold__b > .act > .field:has(> .textarea) + .btn { margin-top: 10px; }
/* The rounds a task had before it asks how it ends (issue #1568), and what is left now. */
.wq-tag { background: var(--attention-tint); color: var(--attention-ink); }
.wq-rounds { margin: 0; border-radius: var(--radius-md); box-shadow: inset 0 0 0 1px var(--line); }
.wq-rounds li { display: grid; grid-template-columns: 76px minmax(0, 1fr); gap: 12px; padding: 12px 16px; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.wq-rounds time { color: var(--ink-muted); font-weight: 600; }
.wq-rounds__now { border-radius: 0 0 var(--radius-md) var(--radius-md); background: var(--attention-tint); }
/* What the picked choice means stands beside the choices: the one at the same place in both lists. Without :has a browser shows
   each of them, one under another. A question with nothing picked says what to do there. */
.wq-one:not(:has(.wq-opt:nth-child(1) :checked)) .wq-whys > .wq-why:nth-child(1), .wq-one:not(:has(.wq-opt:nth-child(2) :checked)) .wq-whys > .wq-why:nth-child(2), .wq-one:not(:has(.wq-opt:nth-child(3) :checked)) .wq-whys > .wq-why:nth-child(3), .wq-one:not(:has(.wq-opt:nth-child(4) :checked)) .wq-whys > .wq-why:nth-child(4), .wq-one:not(:has(.wq-opt:nth-child(5) :checked)) .wq-whys > .wq-why:nth-child(5) { display: none; }  /* the picked answer alone is explained */
.wq-one:has(.wq-opts :checked) .wq-none { display: none; }
.wq-one:not(:has([value="_words"]:checked, [value="own"]:checked)) .wq-own { display: none; }  /* the box for words, while its answer is picked */
.wq-own { display: grid; gap: 4px; margin-top: 8px; }
.wq-one { display: grid; gap: 14px; min-width: 0; margin-top: 18px; }
.wq-one.rq-2 { gap: 22px; margin-top: 0; }
.wq-one.rq-2 .ny__acts + .ny__s, .rq .wq-rounds + .ny__s, .rq-2 > form + .ny__s { margin-top: 12px; }
.wq-r .wq-why { gap: 8px; padding: 0; background: none; font-size: 14.5px; }
.rq .wq-r .wq-why p, .rq .wq-r .wq-none p, .rq .wq-r .wq-why h3 { margin: 0; }
.wq-r .wq-opt > span { display: block; }
.rq-2 .wq-opt.wq-opt em { display: inline-block; margin-left: 8px; }  /* here the answer that pi suggests says so itself: why stands under it, and goes as another is picked */
.wq-by { margin-top: 12px; }
.wq-b.wq-b { grid-template-columns: minmax(0, 720px); }
.rq-s { display: grid; gap: 6px; font-size: 14.5px; line-height: 22px; }
.rq-s p { margin: 0; }
.qs { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 6px; margin: 0; padding: 6px; border-radius: 18px; background: var(--surface-2); list-style: none; }
.qs a { display: grid; grid-template-columns: 26px minmax(0, 1fr); gap: 10px; align-items: center; height: 100%; padding: 9px 12px; border-radius: 13px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.qs i { display: grid; place-items: center; width: 26px; height: 26px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--line-strong); font-size: 13px; font-style: normal; font-weight: 700; }
.qs a > span { min-width: 0; }
.qs b { display: block; }
.qs small { display: -webkit-box; overflow: hidden; color: var(--ink-muted); font-size: 13px; line-height: 17px; overflow-wrap: anywhere; -webkit-box-orient: vertical; -webkit-line-clamp: 2; }  /* two lines of an answer; the last step has it whole */
.qs--on a, .qs a[aria-current] { background: var(--surface); box-shadow: inset 0 0 0 2px var(--parked); }
.qs--on i, .qs a[aria-current] i { background: var(--parked); color: var(--on-parked); box-shadow: none; }
.qs--ok i, .qs .wq-step--done i { background: var(--ok); color: var(--surface); box-shadow: none; }
.wq-step i > span + .ic, .wq-step--done i > span { display: none; }  /* a question's number, and a tick in its place once it counts */
.wq-step--done i > span + .ic { display: block; }
.pk { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; padding: 12px 18px; border-radius: 18px; background: var(--surface-2); font-size: 14.5px; line-height: 21px; }
.pk > span { flex: 1; min-width: 220px; }
.pk > [data-slot-here] { display: flex; flex: 0 1 auto; flex-wrap: wrap; gap: 8px; min-width: 0; }
.qck { margin: 0; padding: 0; list-style: none; }
.qck li { display: flex; align-items: center; justify-content: space-between; gap: 16px; padding: 10px 0; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.qck li > span { min-width: 0; overflow-wrap: anywhere; }
.qck b { display: block; color: var(--ink); font-size: 15px; white-space: pre-line; }
.qck .btn { flex: none; }
.wq:not(.wq--steps) .wq-one + .wq-one { margin-top: 32px; }  /* without a script every question stands under the one before it */
.wq .ny__acts { margin-top: 16px; }
/* Spend's views (issue #1361): what was paid by day, the split's bars, the machines' hours. A chart is an svg as wide as its card, its
   heights in pixels, so no page writes a style of its own. */
.sp-controls { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; }
.sp-controls .seg { flex-wrap: wrap; }
.sp-chart { display: block; width: 100%; overflow: visible; }
.sp-bar { fill: var(--running); }
.sp-bar--estimated { fill-opacity: .55; }
.sp-held { fill: var(--running-tint); stroke: var(--running); stroke-width: 1.5; stroke-dasharray: 4 3; }
.sp-cap { stroke: var(--failed); stroke-width: 1.5; stroke-dasharray: 2 4; }
.sp-base { stroke: var(--line); }
.sp-line { stroke: var(--ink); stroke-width: 2; }
.sp-dot { fill: var(--ink); }
.sp-v { fill: var(--ink); font-size: 12px; font-weight: 750; }
.sp-d, .sp-ll { fill: var(--ink-muted); font-size: 11px; font-weight: 600; }
.sp-d--ok { fill: var(--ok-ink); }
.sp-gap { fill: var(--ink-muted); font-size: 14px; font-weight: 700; }
.sp-hbin { fill: var(--ink-muted); }
.sp-k { display: inline-block; width: 14px; height: 10px; border-radius: 4px; background: var(--running); }
.sp-k--held { background: var(--running-tint); box-shadow: inset 0 0 0 1.5px var(--running); }
.sp-k--list { height: 0; border-top: 2px dashed var(--ink-muted); border-radius: 0; background: none; }
.sp-k--line { height: 2px; border-radius: 0; background: var(--ink); }
.sp-rows { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.sp-row { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 6px 12px; font-size: 13.5px; line-height: 19px; }
.sp-row > span { grid-column: 1 / -1; min-width: 0; overflow-wrap: anywhere; }
.sp-row > span small { margin-left: 8px; color: var(--ink-muted); font-size: 12px; }
.sp-row > b { text-align: right; white-space: nowrap; }
.sp-row__bed { fill: var(--dot-off); }
.sp-row__fill { fill: var(--running); }
.sp-row__list { fill: none; stroke: var(--ink-muted); stroke-width: 1.5; stroke-dasharray: 4 3; }
.sp-form { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 12px; align-items: start; }
.sp-form > .wide, .sp-form > .tk__acts { grid-column: 1 / -1; }
.sp-form .textarea { min-height: 180px; }
.sp-form .field__check, .sp-limit .field__check { display: flex; align-items: center; gap: 8px; min-height: 42px; padding-top: 22px; font-size: 14px; }  /* in line with the boxes beside it, whose labels stand above them */
.sp-limits { display: grid; gap: 10px; }
.sp-limit { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 110px), 1fr)); gap: 10px; align-items: start; padding: 12px; border-radius: var(--radius-md); background: var(--surface); }
.al-bar { display: block; width: 100%; min-width: 120px; overflow: visible; }
.al-bar__alloc { fill: var(--surface-2); stroke: var(--line-strong); stroke-width: 1.5; }
.al-bar__spent { fill: var(--running); }
.al-bar__spent--over { fill: var(--failed); }
.al-bar__floor { stroke: var(--attention); stroke-width: 3; stroke-linecap: round; }
.al-k { display: inline-block; width: 18px; height: 10px; border-radius: 5px; }
.al-k--alloc { background: var(--surface-2); box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.al-k--spent { background: var(--running); }
.al-k--floor { width: 3px; height: 14px; border-radius: 2px; background: var(--attention); }
.al-k--over { background: var(--failed); }
.rs-l { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.rs-l li { display: grid; gap: 6px; justify-items: start; padding: 10px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 13.5px; line-height: 19px; overflow-wrap: anywhere; }
.cp-chart { display: block; width: 100%; overflow: visible; }
.cp-bar { fill: var(--running); }
.cp-peak { fill: var(--ink); }
.cp-slots { stroke: var(--ink-muted); stroke-width: 1.5; stroke-dasharray: 5 4; }
.cp-base { stroke: var(--line-strong); }
.cp-grid { stroke: var(--line); }
.cp-now { stroke: var(--ink); stroke-width: 1.5; }
.cp-d, .cp-ll { fill: var(--ink-muted); font-size: 11px; font-weight: 600; }
.cp-ll--now { fill: var(--ink); }
.cp-nd-bg { fill: var(--surface-2); }
.cp-hatch { stroke: var(--line-strong); stroke-width: 1; }
.cp-key { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 13.5px; line-height: 19px; }
.cp-key li { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 10px; align-items: center; }
.keyrow > .sp-nw { display: none; }
@media (max-width: 760px) { .sp-w { display: none; } .keyrow > .sp-nw { display: inline; } .sp-v, .sp-d, .sp-ll, .cp-d, .cp-ll { font-size: 10px; } .sp-controls .seg { max-width: 100%; } }
/* end of Spend's views */
/* A goal's decisions (#1573): the list picks which one stands open beside it. Without :has a browser shows each of them, one under another. */
.wdc-list { display: grid; flex: 1 1 280px; gap: 8px; align-content: start; min-width: 0; }
.wdc-list > .wq-opts { flex: none; }
.wq-key.wdc-id { width: auto; min-width: 32px; max-width: 72px; height: auto; min-height: 24px; padding: 2px 6px; font-size: 12px; line-height: 16px; text-align: center; overflow-wrap: anywhere; }
.wdc-more > summary { width: max-content; padding: 4px 0; font-size: 14px; line-height: 20px; cursor: pointer; }
.wdc-more[open] > summary { margin-bottom: 8px; }
.wdc-whys { display: grid; flex: 1.35 1 320px; min-width: 0; }
.wdc { overflow-wrap: anywhere; }
.wdc .wq-why .wq-opts { flex: none; }
.wdc .wq-why .wdc-ans { min-height: 0; background: var(--surface); }
.wdc .wq-why .wdc-ans:has(:checked) { background: var(--parked-tint); }
.wdc .wq-opts:not(:has([value="_words"]:checked)) ~ .wdc-own { display: none; }
.wdc-ref { display: block; }
.wdc-ref + .wdc-ref { margin-top: 2px; }
.wdc:not(:has(.wdc-list [value="1"]:checked)) .wdc-whys > .wq-why:nth-child(1), .wdc:not(:has(.wdc-list [value="2"]:checked)) .wdc-whys > .wq-why:nth-child(2), .wdc:not(:has(.wdc-list [value="3"]:checked)) .wdc-whys > .wq-why:nth-child(3), .wdc:not(:has(.wdc-list [value="4"]:checked)) .wdc-whys > .wq-why:nth-child(4), .wdc:not(:has(.wdc-list [value="5"]:checked)) .wdc-whys > .wq-why:nth-child(5), .wdc:not(:has(.wdc-list [value="6"]:checked)) .wdc-whys > .wq-why:nth-child(6), .wdc:not(:has(.wdc-list [value="7"]:checked)) .wdc-whys > .wq-why:nth-child(7), .wdc:not(:has(.wdc-list [value="8"]:checked)) .wdc-whys > .wq-why:nth-child(8), .wdc:not(:has(.wdc-list [value="9"]:checked)) .wdc-whys > .wq-why:nth-child(9), .wdc:not(:has(.wdc-list [value="10"]:checked)) .wdc-whys > .wq-why:nth-child(10), .wdc:not(:has(.wdc-list [value="11"]:checked)) .wdc-whys > .wq-why:nth-child(11), .wdc:not(:has(.wdc-list [value="12"]:checked)) .wdc-whys > .wq-why:nth-child(12), .wdc:not(:has(.wdc-list [value="13"]:checked)) .wdc-whys > .wq-why:nth-child(13), .wdc:not(:has(.wdc-list [value="14"]:checked)) .wdc-whys > .wq-why:nth-child(14), .wdc:not(:has(.wdc-list [value="15"]:checked)) .wdc-whys > .wq-why:nth-child(15), .wdc:not(:has(.wdc-list [value="16"]:checked)) .wdc-whys > .wq-why:nth-child(16), .wdc:not(:has(.wdc-list [value="17"]:checked)) .wdc-whys > .wq-why:nth-child(17), .wdc:not(:has(.wdc-list [value="18"]:checked)) .wdc-whys > .wq-why:nth-child(18), .wdc:not(:has(.wdc-list [value="19"]:checked)) .wdc-whys > .wq-why:nth-child(19), .wdc:not(:has(.wdc-list [value="20"]:checked)) .wdc-whys > .wq-why:nth-child(20) { display: none; }
/* end of a goal's decisions */
.wq-steps { scroll-margin-block: 12px; }
.wq-q { font-size: 22px; line-height: 28px; font-weight: 700; letter-spacing: -0.01em; }  /* a goal's decision and This week say theirs with it too */
.wq .wq-q { margin: 0; font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.01em; text-wrap: balance; }
.wq-q { scroll-margin-block: 12px 220px; }  /* a step that opens brings the questions across the top and its heading into the window, its first choice in sight and clear of a phone's tab bar */
.wq-q:focus { outline: none; }  /* a question's heading takes the focus as its step opens, for a screen reader; it is no control */
@media (max-width: 760px) { .qs { grid-auto-flow: row; gap: 2px; } .qs a { padding: 7px 10px; } .wq-why dl > div { grid-template-columns: minmax(0, 1fr); gap: 0; } }
/* Fleet's machines, what is in line, the jobs and the venues (issue #1361). Names here are a person's: a machine's description,
   a label and a task's title wrap in their card, whole words first. */
.mc { display: grid; gap: 10px; align-content: start; min-width: 0; padding: 18px; border-radius: var(--radius-lg); background: var(--surface); overflow-wrap: anywhere; }
.mc__v { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.mc__w { font-size: 13.5px; line-height: 19px; }
.mc .tk__acts { margin-top: 2px; }
.lbl { padding: 2px 8px; border-radius: 6px; background: var(--surface-2); font: 600 11.5px var(--font-mono); overflow-wrap: anywhere; }
.mc-fs { align-items: end; gap: 12px; }
.mc-f { display: grid; gap: 4px; min-width: 0; color: var(--ink-muted); font-size: 12px; font-weight: 650; }
.mc-f > .select, .mc-f > .input { width: auto; min-width: 132px; max-width: 220px; }
.mc-fs > .btn { margin-bottom: 6px; }
.mc-fs > .muted { margin-bottom: 12px; font-size: 13px; }
.wt .num .nr { display: inline-block; max-width: 3em; color: var(--ink-muted); font-size: 12px; line-height: 15px; white-space: normal; }  /* a number nobody read, in words, no wider than a number */
.wl2s { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wl2 { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); }
.wl2 > .ic, .wl2 > .mk { align-self: start; margin-top: 2px; color: var(--ink-muted); }
.wl2 > span:nth-child(2) { display: grid; gap: 2px; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
.wl2 > span:nth-child(2) .wf-ptag { justify-self: start; }
.wl2 small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wl2 .code, .vn-p .code { white-space: normal; overflow-wrap: anywhere; }  /* a long job id and a command wrap in their row */
.vn-w { display: inline-flex; align-items: center; gap: 5px; padding: 2px 8px; border-radius: var(--radius-pill); font-size: 12px; font-weight: 650; white-space: nowrap; }
.vn-w .ic { width: 13px; height: 13px; }
.vn-w--enforced { background: var(--ok-tint); color: var(--ok-ink); }
.vn-w--asserted { background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line-strong); }
.vn-w--absent { color: var(--ink-muted); box-shadow: inset 0 0 0 1px var(--line); }
.vn-key { display: flex; gap: 6px 16px; flex-wrap: wrap; align-items: center; }
.vn-ps { display: grid; margin: 0; padding: 0; list-style: none; }
.vn-p { display: grid; grid-template-columns: 130px minmax(0, 1fr); gap: 12px; align-items: start; padding: 10px 0; border-top: 1px solid var(--line); font-size: 14px; }
.vn-p:first-child { border-top: 0; }
.vn-p > .vn-w { justify-self: start; }
.vn-p > span:last-child { min-width: 0; overflow-wrap: anywhere; }
.vn-p small { display: block; margin-top: 2px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.vn-p small.tinted { color: var(--tone-ink); }
.vn-seg { justify-self: start; max-width: 100%; overflow-x: auto; }
@media (max-width: 760px) {
  .mc-fs { flex-wrap: wrap; overflow: visible; }
  .mc-f { flex: 1 1 140px; }
  .mc-f > .select, .mc-f > .input { width: 100%; max-width: none; }
  .wl2 { grid-template-columns: 18px minmax(0, 1fr); }
  .wl2 > span:nth-child(3) { grid-column: 2; }
  .vn-p { grid-template-columns: minmax(0, 1fr); gap: 4px; }
}
/* Where a task is (issue #1568): Build, Test, Review, You, Merge. On a phone they stand under each other. */
.tc { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); margin: 6px 0 0; padding: 0; list-style: none; }
.tc__s { position: relative; display: grid; gap: 2px; align-content: start; min-width: 0; padding: 42px 12px 0 0; }
.tc__s:not(:last-child)::before { content: ""; position: absolute; top: 15px; left: 40px; right: 8px; height: 2px; background: var(--line); }
.tc__m { position: absolute; top: 0; left: 0; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--tone-tint); color: var(--tone-ink); }
.tc__s b { font-size: 15px; line-height: 21px; }
.tc__s small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.tc__s--now .tc__m, .tc__s--you .tc__m { box-shadow: 0 0 0 2px var(--surface), 0 0 0 4px var(--tone); }
.tc__s--now small, .tc__s--you small, .tc__s--back small { color: var(--ink); font-weight: 600; }
.tc__s--later .tc__m { background: var(--surface); box-shadow: inset 0 0 0 2px var(--line-strong); }
.tc__s--skip .tc__m { background: var(--surface); border: 2px dashed var(--line-strong); }
.tc__s--later b, .tc__s--skip b { color: var(--ink-muted); }
.tc-why { margin: 18px 0 12px; font-size: 14px; line-height: 20px; color: var(--ink-muted); }
.tc-why b { color: var(--ink); }
@media (max-width: 760px) {
  .tc { grid-template-columns: minmax(0, 1fr); }
  .tc__s { grid-template-columns: 76px minmax(0, 1fr); gap: 0 8px; align-items: baseline; min-height: 48px; padding: 5px 0 12px 46px; }
  .tc__s:not(:last-child)::before { top: 38px; bottom: 6px; left: 15px; right: auto; width: 2px; height: auto; }
}

/* System in full (WorkSystemCalm, #1360): what the machines and the line hold */
.wf-machs { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-mach { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 12.5px; line-height: 17px; }
.wf-mach > :not(.wf-mach__n, .sls) { grid-column: 1 / -1; min-width: 0; overflow-wrap: anywhere; }
.wf-fold__b .wf-mach { background: var(--surface); }
.wf-mach__n { display: flex; gap: 2px 8px; align-items: baseline; flex-wrap: wrap; min-width: 0; font-size: 14px; }
.wf-mach__n > * { min-width: 0; overflow-wrap: anywhere; }
.wf-mach__n small { color: var(--ink-muted); font-size: 12px; }
.wf-mach .sls { max-width: 120px; flex-wrap: wrap; justify-content: flex-end; }  /* the dots of a machine with many slots wrap beside its name */
.wf-mach__say { display: flex; gap: 6px; align-items: flex-start; color: var(--ink-muted); }
.wf-mach__say[class*="tone-"] { color: var(--tone-ink); }
.wf-mach__say .ic { margin-top: 1px; }
.wf-mach__say > span { min-width: 0; }
.wf-line { display: grid; gap: 8px; }  /* what waits, a fold a reason */
.wf-line li { display: grid; justify-items: start; gap: 4px; padding: 8px 0; border-top: 1px solid var(--line); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.wf-line li:first-child { border-top: 0; }
.wf-line__t { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; min-width: 0; font-weight: 650; }
.wf-line__t > * { min-width: 0; overflow-wrap: anywhere; }
.wf-line .code, .wf-mach .code { white-space: normal; overflow-wrap: anywhere; }
.wf-mach .btn, .wf-line .btn { height: auto; min-height: 30px; padding-block: 5px; white-space: normal; text-align: left; }  /* a machine's name may be 64 letters: its button wraps in its card */
.wf-props dt .code { letter-spacing: 0; text-transform: none; white-space: normal; overflow-wrap: anywhere; }  /* a queue's name is an identifier: as it is written */

/* Zero touch (WorkZeroTouch, #1360): the window, the numbers with their goal, projects that open, and what needed a person */
.wzt-bar { display: flex; gap: 8px 14px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
.wzt-bar p { flex: 1 1 280px; min-width: 0; }
.wf-stats--4 { grid-template-columns: repeat(4, minmax(0, 1fr)); }
.wf-stats--4 > .wf-stat { overflow-wrap: anywhere; }
.wf-stats + .wf-sys__l, .wf-sys__l + .wf-stats { margin-top: 10px; }
.wf-stat > .badge { justify-self: start; margin-top: 4px; }
.wzt-rate { grid-column: span 2; grid-template-columns: minmax(130px, auto) minmax(0, 1fr); column-gap: 20px; }
.wzt-rate > * { grid-column: 1; }
.wzt-rate > .wzt-trend { grid-column: 2; grid-row: 1 / span 5; align-self: center; min-width: 0; }
.wzt-spark { display: block; width: 100%; height: 56px; overflow: visible; }
.wzt-spark__goal { stroke: var(--ok); stroke-width: 1.5; stroke-dasharray: 4 4; vector-effect: non-scaling-stroke; }
.wzt-spark__l { fill: none; stroke: var(--ink); stroke-width: 2.5; stroke-linejoin: round; stroke-linecap: round; vector-effect: non-scaling-stroke; }
.wzt-spark__ax { display: flex; justify-content: space-between; gap: 8px; margin-top: 6px; color: var(--ink-faint); font-size: 11px; }
.wzt-goal { stroke: var(--ink); stroke-width: 2; }
.wzt-ps { display: grid; margin: 0; padding: 0; list-style: none; }
.wzt-ps > li { border-top: 1px solid var(--line); }
.wzt-row { display: grid; grid-template-columns: 16px minmax(0, 1.1fr) minmax(0, 1.4fr) minmax(0, 1.1fr) minmax(0, 1.1fr); gap: 4px 14px; align-items: center; padding: 11px 0; font-size: 13px; line-height: 18px; }
.wzt-row > span { display: grid; gap: 3px; min-width: 0; overflow-wrap: anywhere; }
.wzt-row small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wzt-row b { font-weight: 700; }
.wzt-row .wf-ptag { justify-self: start; max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; }
.wzt-row--head { padding: 0 0 6px; color: var(--ink-faint); font-size: 11px; font-weight: 750; letter-spacing: .05em; text-transform: uppercase; }
.wzt-p > summary { list-style: none; cursor: pointer; }
.wzt-p > summary::-webkit-details-marker { display: none; }
.wzt-p > summary:hover { background: var(--surface-2); }
.wzt-p[open] > summary > .ic { transform: rotate(90deg); }
.wzt-p > ul { margin: 0; padding: 0 12px; border-radius: 12px; background: var(--surface-2); list-style: none; }
.wzt-p > ul > li + li { border-top: 1px solid var(--line); }
.wzt-p > p { padding: 10px 0 12px 30px; font-size: 13px; }
.wzt-lv { display: inline-flex; gap: 4px; align-items: center; color: var(--tone-ink); font-size: 12px; font-weight: 650; }
.wzt-mv { display: flex; gap: 4px 8px; align-items: center; flex-wrap: wrap; }
.wzt-cbs { display: grid; gap: 10px; margin: 0 0 14px; padding: 0; list-style: none; }
.wzt-cbs li { display: grid; gap: 4px; }
.wzt-cbs li > span { display: flex; justify-content: space-between; gap: 10px; font-size: 13px; line-height: 17px; }
.wzt-cbs li > span b { min-width: 0; overflow-wrap: anywhere; }
.wzt-cbs small { color: var(--ink-muted); font-size: 11.5px; line-height: 15px; }
.wzt-cb { display: block; width: 100%; }
.wzt-cb rect { fill: var(--tone); stroke: var(--surface); stroke-width: 1.5; }
.wzt-cb text { fill: var(--on-tone); font-size: 12px; font-weight: 750; }
.wzt-why { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.wzt-why li { display: grid; grid-template-columns: 18px minmax(0, 1fr) auto; gap: 10px; align-items: start; font-size: 13.5px; line-height: 18px; }
.wzt-why li > .ic { margin-top: 1px; color: var(--tone-ink); }
.wzt-why li > span { display: grid; gap: 1px; min-width: 0; }
.wzt-why li > b { min-width: 20px; text-align: right; }
.wzt-why small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wzt-why .link { font-size: 12px; }
.wzt-why + .wf-fold, .wzt-why + .wf-sys__l { margin-top: 12px; }
.wzt-qs, .wzt-fx { display: grid; grid-template-columns: minmax(0, 1fr); gap: 14px; margin: 0; padding: 0; list-style: none; }
.wzt-qs > li, .wzt-fx > li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding-top: 14px; border-top: 1px solid var(--line); min-width: 0; font-size: 13.5px; line-height: 19px; overflow-wrap: anywhere; }
.wzt-qs > li:first-child, .wzt-fx > li:first-child { padding-top: 0; border-top: 0; }
.wzt-q__h { display: flex; gap: 8px 10px; align-items: flex-start; }
.wzt-q__h > span:first-child { flex: 1 1 0; min-width: 0; display: grid; gap: 1px; }
.wzt-q__h b { font-size: 15px; line-height: 20px; }
.wzt-q__h small { color: var(--ink-muted); font-size: 12px; }
.wzt-ba { display: grid; grid-template-columns: 52px minmax(0, 1fr) 28px; gap: 10px; align-items: center; color: var(--ink-muted); font-size: 12px; }
.wzt-ba b { color: var(--ink); text-align: right; }
.wzt-src { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 12.5px; line-height: 18px; }
.wzt-src li { display: flex; gap: 4px 10px; flex-wrap: wrap; color: var(--ink-muted); }
.wzt-src li > * { min-width: 0; overflow-wrap: anywhere; }
@media (max-width: 1180px) { .wf-stats--4 { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .wzt-rate { grid-template-columns: minmax(0, 1fr); }
  .wzt-rate > .wzt-trend { grid-column: 1; grid-row: auto; margin-top: 6px; }
  .wzt-row--head { display: none; }
  .wzt-row { grid-template-columns: 16px minmax(0, 1fr); }
  .wzt-row > :nth-child(n+3) { grid-column: 2; }
}

/* ============ Runs, Kept pages and a kept page (WorkRuns, WorkKeptPages, WorkKeptPage, #1360) ============ */
/* a project filter whose choices are links: the one shown is the page */
.projseg a { display: inline-flex; align-items: center; gap: 6px; flex: none; height: 38px; padding: 0 12px; border-radius: var(--radius-pill); color: var(--ink); font-size: 13px; font-weight: 650; text-decoration: none; white-space: nowrap; }
.projseg a b { color: var(--ink-muted); font-size: 12px; font-weight: 600; }
.projseg a[aria-current="page"] { background: var(--primary); color: var(--on-primary); }
.projseg a[aria-current="page"] b { color: var(--on-primary); opacity: .75; }
/* find a run: the filter row on the page's ground, its other filters in a fold, what is applied under it */
.wr { min-width: 0; }  /* a row of projects scrolls inside itself and widens nothing */
#p-wrsn-all .wf-card__end { min-width: 0; max-width: 100%; }
#p-wrsn-all .wf-card__end .seg { min-width: 0; overflow-x: auto; scrollbar-width: none; }  /* four choices on a phone scroll in their pill */
#p-whc-today .wf-card__end { flex-wrap: wrap; justify-content: flex-end; }  /* the range and the way to Timeline, on the narrowest phone one under the other */
#p-woc-table .wf-card__end { min-width: 0; max-width: 100%; }
#p-wnc-ref .wf-card__end, #p-wnc-all .wf-card__end { min-width: 0; max-width: 100%; }
#p-wnc-ref .wf-card__end .seg, #p-wnc-all .wf-card__end .seg { flex-wrap: wrap; }  /* three choices are 3px wider than the narrowest phone (#1786) */
#p-woc-table .wf-card__end .seg { flex-wrap: wrap; }  /* six splits: a phone shows them all */
/* Its list: a long repository breaks in its own cell, and a short run id stands on one line. */
#p-woc-table th { white-space: normal; }
#p-woc-list td:nth-child(2) { min-width: 160px; overflow-wrap: anywhere; }
#p-woc-list td:nth-child(3) { min-width: 92px; }
.wr-find { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.wr-find > .search { flex: 1 1 260px; }
.wr-find > .search:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }  /* the field in it draws no ring of its own */
.wr-find > .projseg { max-width: 100%; height: auto; min-height: var(--control-h); flex-wrap: wrap; }
.wr-find > .select { width: auto; max-width: 100%; }
.wr-more { flex: 1 1 100%; }
.wr-fields { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.wr-on { align-items: center; margin-top: 10px; }
.wr-on > .chip { max-width: 100%; height: auto; min-height: 26px; padding-top: 3px; padding-bottom: 3px; white-space: normal; }
.wr-on > .chip > .code { min-width: 0; white-space: normal; overflow-wrap: anywhere; }
.chip__x { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 18px; height: 18px; margin-right: -4px; border-radius: 50%; color: var(--ink-muted); }
.chip__x:hover { color: var(--ink); }
.wr-day .wf-stat { color: var(--ink); text-decoration: none; }
.wr-day a.wf-stat:hover { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.wr-day .wf-stat[class*="tone-"] b { color: var(--tone-ink); }
.wf-stats.wr-day { grid-template-columns: repeat(auto-fit, minmax(86px, 1fr)); gap: 8px; }
.wf-card > .wf-stats.wr-day .wf-stat { padding: 10px 12px; background: var(--surface-2); }
.wf-stats.wr-day .wf-stat b { font-size: 22px; line-height: 28px; }
/* the runs: a row for each day, and what a cell says never wider than its column */
.wt--runs .wt__t { min-width: 150px; }
.wt--runs .wf-ptag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; }
.wt--runs .wr-when time { white-space: normal; }  /* "yesterday 13:39 UTC" takes two lines beside seven other columns */
.wt--runs .wt__t small a { color: inherit; }
.wt--runs .wr-took { white-space: nowrap; }
.wt--runs .wr-id .code { display: inline-block; width: max-content; max-width: 12ch; white-space: normal; overflow-wrap: anywhere; }  /* a short id stands on one line; a forge's 40-character one breaks in its own box */
.wt--runs .wr-by .wt__r { min-width: 96px; }
.wt--runs .num, .wt--runs th.num { white-space: normal; }  /* its tokens and cap wrap under the amount */
.wt--runs th, .wt--runs td, .wt--kept th, .wt--kept td { padding-left: 7px; padding-right: 7px; }
.wt--runs td:last-child, .wt--runs th:last-child, .wt--kept td:last-child, .wt--kept th:last-child { padding-right: 0; }
.tbl .tbl-group > th { position: static; padding: 14px var(--space-5) 8px; background: var(--surface-2); color: var(--ink-muted); font-size: 12px; font-weight: 700; text-align: left; white-space: normal; }  /* a table that is not .wt: a row that names the rows under it, never sticky as a column head is */
.wr-foot { display: flex; gap: 10px 16px; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; }
.wr-foot > :first-child { flex: 1 1 260px; min-width: 0; }
.wf-lines { display: grid; gap: 6px; margin: 0; padding: 0; list-style: none; font-size: 13px; line-height: 18px; }
.wf-lines li { min-width: 0; overflow-wrap: anywhere; }
/* a kept page: its strip, and the sealed frame, which the console never draws into */
.kp { gap: 10px; }
.kp__strip { display: flex; gap: 8px; align-items: flex-start; margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.kp__strip .ic { flex: none; margin-top: 1px; }
.kp__frame { overflow: hidden; border-radius: 12px; box-shadow: 0 0 0 2px var(--line-strong); }
.kp > .confirm { box-shadow: inset 0 0 0 1px var(--line-strong); }  /* what the page asks for, or its preview: a box of its own above the frame */
.ap-ask { display: inline-flex; gap: 6px; align-items: flex-start; color: var(--attention-ink); }  /* in a preview: what asked for it, a page or the fleet chat */
.ap-ask .ic { flex: none; margin-top: 2px; }
.kp__if { display: block; width: 100%; height: 72vh; min-height: 360px; border: 0; background: #fff; }  /* a browser's own ground for a page that sets no colour of its own */
.kp__img { display: block; max-width: 100%; height: auto; }
.vwc__frame { overflow: hidden; border-radius: 12px; box-shadow: 0 0 0 2px var(--line-strong); }
.vwc__if { display: block; width: 100%; height: 360px; border: 0; background: #fff; }  /* a view's own page sets its height, 80 to 2,000 px */
.vwc__lint { display: flex; gap: 8px; align-items: flex-start; margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--attention-tint); color: var(--ink); font-size: 13px; line-height: 18px; }
.vwc__lint .ic { flex: none; margin-top: 1px; color: var(--attention); }
/* what every host keeps: a file, whose it is and where */
.wt--kept .wt__t { min-width: 140px; }
.wt--kept .kl-size { white-space: nowrap; }
.wt--kept .kl-at, .wt--kept .kl-until { min-width: 98px; }
.wt--kept .kl-at time, .wt--kept .kl-until time { white-space: normal; }  /* a whole UTC time takes two lines beside six other columns */
.wt--kept .kl-whose, .wt--kept .kl-host { overflow-wrap: anywhere; }
.wt--kept .code { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 1180px) { .wr-fields { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 760px) {
  .wr-fields { grid-template-columns: minmax(0, 1fr); }
  .tbl.tbl--stack tr.tbl-group { display: block; padding: 0; }
  .tbl.tbl--stack tr.tbl-group > th { display: block; padding: 10px var(--space-4); }
  .wr-find > .projseg { width: 0; min-width: 100%; flex-wrap: nowrap; overflow-x: auto; scrollbar-width: none; }  /* it scrolls in the row: by its chips' width it would widen the page */
  .wt--runs, .wt--runs tbody { display: block; }
  .wt--runs thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wt--runs tr { display: grid; grid-template-columns: 30px minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px 0; border-top: 1px solid var(--line); }
  .wt--runs td, .wt--runs .wt__g th { display: block; padding: 0; border: 0; }
  .wt--runs .wt__g { display: block; padding: 10px 0 6px; }
  .wt--runs td:first-child { grid-area: 1 / 1; }
  .wt--runs .wr-task { grid-area: 1 / 2 / auto / -1; }
  .wt--runs .wr-id { grid-area: 2 / 2; }
  .wt--runs .wr-id .code { max-width: 100%; }
  .wt--runs .wr-when { grid-area: 2 / 3; text-align: right; }
  .wt--runs .wr-by { grid-area: 3 / 2; }
  .wt--runs .wr-paid { grid-area: 3 / 3; white-space: normal; }
  .wt--runs .wr-host { grid-area: 4 / 2; }
  .wt--runs .wr-took { grid-area: 4 / 3; text-align: right; }
  .wt--kept, .wt--kept tbody { display: block; }
  .wt--kept thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wt--kept .wt__t, .wt--kept .wt__r, .wt--runs .wt__t, .wt--runs .wr-by .wt__r { min-width: 0; }  /* its place in the block bounds it: a floor of its own ran under the text beside it */
  .wt--kept tr { display: grid; grid-template-columns: 22px minmax(0, 1fr) fit-content(45%); gap: 4px 10px; padding: 12px 0; border-top: 1px solid var(--line); }
  .wt--kept td { display: block; padding: 0; border: 0; }
  .wt--kept td:first-child { grid-area: 1 / 1; }
  .wt--kept .kl-file { grid-area: 1 / 2; }
  .wt--kept .kl-open { grid-area: 1 / 3; justify-self: end; }
  .wt--kept .kl-whose { grid-area: 2 / 2; }
  .wt--kept .kl-host { grid-area: 2 / 3; text-align: right; }
  .wt--kept .kl-at { grid-area: 3 / 2; }
  .wt--kept .kl-size { grid-area: 3 / 3; text-align: right; }
  .wt--kept .kl-until { grid-area: 4 / 2 / auto / -1; }
  .wt--kept .kl-until::before { content: "until "; color: var(--ink-faint); }
}
/* ============ the Assistant (issue #1364) ============ */
.as-h { display: flex; gap: 10px; align-items: center; }
.as-h > div { display: grid; }
.as-h small { display: inline-flex; gap: 4px; align-items: center; color: var(--ok-ink); font-size: 12px; }
.as-h .wf-x { margin-left: auto; }
.as-msgs { display: grid; gap: 14px; margin: 0; padding: 0; list-style: none; }
.as-me { display: grid; justify-items: end; gap: 4px; }
.as-me p { max-width: 88%; padding: 10px 14px; border-radius: 16px 16px 4px 16px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.as-pi { display: grid; gap: 6px; }
.as-time { display: inline-flex; align-items: center; gap: 6px; color: var(--ink-faint); font-size: 12px; font-weight: 650; }
.as-me .as-time { justify-self: end; }
.as-b { display: grid; gap: 10px; font-size: 14px; line-height: 21px; }
.as-pi small { color: var(--ink-faint); font-size: 11.5px; }
.as-acts, .as-card__a { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
.as-card { display: grid; gap: 12px; padding: 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.as-card__h { display: flex; gap: 8px; align-items: center; }
.as-card__h .badge { margin-left: auto; }
.as-card .wf-props { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 14px; }
.as-card__a .muted { font-size: 12px; }
.as-h small { display: inline-flex; gap: 6px; align-items: center; color: var(--ink-muted); font-size: 12px; }
.as-h small .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); }
.as-bar { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.as-line, .as-did { color: var(--ink-muted); font-size: 12px; line-height: 18px; }
.as-did summary { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; cursor: pointer; list-style: none; }
.as-did summary::-webkit-details-marker, .as-think summary::-webkit-details-marker { display: none; }
.as-did[open] > summary .ic { transform: rotate(90deg); }
.as-out { padding: 0 8px; border-radius: var(--radius-pill); box-shadow: inset 0 0 0 1px var(--line-strong); font-weight: 650; }
.as-tools { display: grid; gap: 4px; margin: 8px 0 0; padding: 0; list-style: none; }
.as-tools li { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 0 8px; align-items: center; padding: 6px 10px; border-radius: 10px; background: var(--surface-2); color: var(--ink); }
.as-tools li > .ic { color: var(--tone-ink); }
.as-tools em { color: var(--tone-ink); font-style: normal; font-weight: 650; }
.as-tools .code { grid-column: 2; color: var(--ink-muted); font-size: 11.5px; overflow-wrap: anywhere; white-space: normal; }
.as-tools .link { grid-column: 3; grid-row: 1 / span 2; }
.as-think { margin-top: 6px; }
.as-think summary { cursor: pointer; list-style: none; }
.as-think p { margin: 4px 0 0; padding-left: 10px; border-left: 2px solid var(--line-strong); }
.as-about { grid-column: 1 / -1; justify-self: start; display: inline-flex; gap: 4px; align-items: center; padding: 2px 4px 2px 10px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 12px; }
.as-about button { display: inline-grid; place-items: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: var(--ink-muted); cursor: pointer; }
.as-h2 { margin: 12px 0 0; font-size: 20px; line-height: 28px; }
.as-page { display: grid; gap: 16px; }
.as-page .as-me p { max-width: 70%; }
.as-page .as-card, .as-page .as-did { max-width: 620px; }
.as-convs { display: grid; gap: 2px; margin: 12px 0; padding: 0; list-style: none; }
.as-convs a { display: grid; padding: 8px 10px; border-radius: 10px; color: var(--ink); font-size: 13.5px; line-height: 19px; text-decoration: none; }
.as-convs a:hover, .as-convs [aria-current] { background: var(--surface-2); }
.as-convs [aria-current] span { font-weight: 700; }
.as-convs small { color: var(--ink-muted); font-size: 12px; }
.as-ul { display: grid; gap: 4px; margin: 0; padding-left: 20px; }
.as-choices { display: flex; flex-wrap: wrap; gap: 8px; }
.as-choices button { min-height: 32px; padding: 0 14px; border: 0; border-radius: var(--radius-pill); background: transparent; box-shadow: inset 0 0 0 1.5px var(--line-strong); color: var(--ink); font: inherit; font-size: 13px; cursor: pointer; }
.as-choices [aria-pressed="true"] { background: var(--ink); color: var(--surface); box-shadow: none; }
.as-scene__page { position: absolute; inset: 16px; display: grid; gap: 12px; align-content: start; color: var(--ink-faint); }
.as-scene__page span { height: 64px; border-radius: 12px; background: var(--surface); opacity: .5; }
.as-never { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.as-never li { display: grid; grid-template-columns: 18px minmax(0, 1fr); gap: 8px; font-size: 14px; line-height: 20px; }
.as-never .ic { margin-top: 3px; color: var(--ink-muted); }
.as-layers { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 0 0 12px; padding: 0; list-style: none; }
.as-layers li { display: grid; gap: 8px; align-content: start; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.as-layers p { margin: 4px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 19px; }
.as-done { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
.as-done > .ic { flex: none; margin-top: 3px; color: var(--ok-ink); }
.as-done p { flex: 1; margin: 0; }
.as-done small { display: block; color: var(--ink-muted); font-size: 12px; }
.as-quote { margin: 0; padding: 8px 12px; border-left: 3px solid var(--parked); border-radius: 0 10px 10px 0; background: var(--surface-2); font-size: 13.5px; line-height: 20px; white-space: pre-wrap; }
.as-set, .as-plan { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.as-set li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 10px; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 13.5px; line-height: 19px; }
.as-set li > b, .as-set li > span, .as-set li > small { grid-column: 1; }
.as-set b { font-weight: 500; color: var(--ink-muted); }
.as-set span { font-weight: 700; }
.as-set small { color: var(--ink-muted); font-size: 12px; }
.as-set .btn { grid-column: 2; grid-row: 1 / span 3; align-self: center; }
.as-set__open { box-shadow: inset 0 0 0 1.5px var(--parked); }
.as-plan { counter-reset: plan; }
.as-plan li { display: grid; padding-left: 30px; position: relative; font-size: 14px; line-height: 20px; }
.as-plan li::before { counter-increment: plan; content: counter(plan); position: absolute; left: 0; width: 20px; height: 20px; border-radius: 50%; background: var(--surface-2); font-size: 12px; font-weight: 700; text-align: center; }
.as-plan small { color: var(--ink-muted); font-size: 12px; }
.as-tgs { columns: 3; column-gap: 28px; }
.as-tg { break-inside: avoid; margin-bottom: 20px; }
.as-tg ul { margin: 0; padding: 0; list-style: none; }
.as-tg li { display: flex; gap: 10px; align-items: center; justify-content: space-between; padding: 7px 0; border-top: 1px solid var(--line); font-size: 13.5px; line-height: 19px; }
.as-tg li > span:first-child { display: grid; min-width: 0; }
.as-tg small { color: var(--ink-muted); font-size: 11.5px; overflow-wrap: anywhere; white-space: normal; }
.as-tg .wq-pill { flex: none; }
.wq-lines li { display: flex; flex-wrap: wrap; gap: 8px 16px; align-items: center; padding: 14px 0; border-top: 1px solid var(--line); font-size: 14px; line-height: 20px; }
.wq-lines li > span:nth-child(2) { display: grid; flex: 1 1 280px; gap: 2px; min-width: 0; }
.wq-lines li > span:nth-child(3) { display: flex; flex-wrap: wrap; gap: 8px; }
.wq-lines b { font-size: 15px; line-height: 22px; }
.wq-lines small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wq-pill { flex: 0 0 118px; padding: 4px 12px; border-radius: var(--radius-pill); background: var(--tone-tint); color: var(--tone-ink); font-size: 13px; line-height: 18px; font-weight: 650; }
/* The console's own, for what the cards do not draw. */
.as-msgs { min-width: 0; align-content: start; }
.as-msgs > li, .as-b, .as-card { min-width: 0; }
.as-me p { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.as-b { overflow-wrap: anywhere; }
.as-b .code { white-space: normal; }
.as-b .as-ul { list-style: disc; }
.as-b ol.as-ul { list-style: decimal; }
.as-pre { max-width: 100%; margin: 0; padding: 10px 12px; border-radius: 10px; background: var(--surface-2); font-family: var(--font-mono); font-size: 12.5px; line-height: 18px; white-space: pre; overflow-x: auto; }
.as-tools small { grid-column: 2 / -1; color: var(--ink-muted); overflow-wrap: anywhere; }
.as-think p { white-space: pre-wrap; overflow-wrap: anywhere; }
.as-card__h > .ic { flex: none; }
.as-card__h > b { min-width: 0; overflow-wrap: anywhere; }
.as-card__h .badge { flex: none; }
.as-card .wf-props dd { white-space: pre-wrap; overflow-wrap: anywhere; }
.as-card > .muted { margin: 0; }
.as-choices button { max-width: 100%; padding-block: 6px; text-align: left; }
.as-choices small { display: block; color: inherit; font-size: 12px; opacity: .8; }
.as-roles { display: grid; gap: 10px; }
.as-in textarea { min-width: 0; }
.as-in:focus-within { box-shadow: inset 0 0 0 2px var(--focus); }
.as-in textarea:focus-visible { outline: none; }  /* the box's ring is the field's */
.as-about b { max-width: 220px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.as-sugg button { border: 0; font-family: inherit; cursor: pointer; }
.as-sugg button:disabled { opacity: .55; cursor: not-allowed; }
.as-foot { margin: 0; }
.as-line { margin: 0; }
.as-chat { display: grid; gap: 14px; min-width: 0; }
.as-page .as-msgs { max-height: calc(100vh - 420px); min-height: 220px; overflow-y: auto; }
.as-tg li .badge { flex: none; }
@media (max-width: 1180px) { .as-layers { grid-template-columns: minmax(0, 1fr); } .as-page .as-msgs { max-height: none; } .as-tgs { columns: 1; } }
@media (max-width: 760px) { .as-page .as-me p { max-width: 88%; } .as-card .wf-props { grid-template-columns: minmax(0, 1fr); } }
.as-page .as-msgs:empty { min-height: 0; }
.as-convs a { overflow-wrap: anywhere; }
.wf-cols--even { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.wf-cols--even .field + .tk__acts, .wf-cols--even .act > .field + .btn { margin-top: 10px; }  /* a field's own Preview, under its hint */
.wt td > .act { display: flex; flex-wrap: wrap; gap: 6px 8px; align-items: center; }  /* a setting's new value and its Preview, in a row's cell */
.act > .wf-fold { margin: 10px 0; }  /* the fields a form keeps folded, between the open ones and its button */
.wt td > .act > .wf-box--sm { width: 96px; min-width: 0; }  /* a new value beside its Preview, on one line */
@media (max-width: 1180px) { .wf-cols--even { grid-template-columns: minmax(0, 1fr); } }
.as-plan small { white-space: pre-wrap; }
.as-in textarea::placeholder { color: var(--ink-muted); opacity: 1; }  /* the box has no other words */
/* A project's own view (issue #1328): lanes of any field's values, a matrix's worst state under its count, the proposals, and the
   frame that says an always-on automation's words and numbers are its own. */
.vw-lanes { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(210px, 100%), 1fr)); gap: 12px; align-items: start; }  /* every lane in sight: one that is scrolled away reads as an empty board */
.vw-card .vw-lanes > .ln, .vw-props .vw-lanes > .ln { background: var(--surface-2); }
.vw-lanes .tk__meta, .vw-lanes .tk__t { min-width: 0; overflow-wrap: anywhere; }
.vw-worst .wt__s { display: flex; justify-content: flex-end; align-items: center; gap: 4px; }
.vw-props { display: grid; gap: 18px; margin: 0; padding: 0; list-style: none; }
.vw-prop { display: grid; gap: 10px; min-width: 0; }
.vw-prop + .vw-prop { padding-top: 18px; border-top: 1px solid var(--line); }
.vw-prop .tk__top { flex-wrap: wrap; }
.vw-prop .tk__top b { min-width: 0; overflow-wrap: anywhere; }  /* a proposal's name is an agent's: 64 characters with no space wrap */
.field > .seg { max-width: 100%; border-radius: 18px; flex-wrap: wrap; justify-self: start; }  /* what a view shows and its shape wrap in their field on a phone */
.vw-prop .wt-wrap, .vw-card .wt-wrap { min-width: 0; }
.vw-own { display: grid; gap: 12px; min-width: 0; padding: 14px 16px; border: 1.5px dashed var(--line-strong); border-radius: var(--radius-md); }
.vw-own__h { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 4px 8px; margin: 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.vw-own__h > span { flex: 1 1 200px; min-width: 0; }
/* The Projects list and a project's Overview (issue #1363): a project as a card with its tasks by lane as one bar (pc, lb), health
   targets and runs as a list with a mark or a dot (htl), a note pi proposes (kn), the project's views (vw) and its automations' chains (cr). */
.htl .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--tone); flex: none; }
.htl { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.htl li { display: flex; gap: 10px; align-items: flex-start; }
.htl li .dot { margin-top: 6px; }
.htl li > span:last-child { display: grid; gap: 1px; min-width: 0; font-size: 14px; overflow-wrap: anywhere; }
.htl small { color: var(--ink-muted); font-size: 12.5px; }
.htl .code { white-space: normal; overflow-wrap: anywhere; }  /* a schedule's run has an id as long as its name: it wraps in the card */
.kn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1.5px var(--line-strong); font-size: 13.5px; line-height: 19px; }
.kn .code { white-space: normal; }
.kn > *, .kn__h > b { min-width: 0; overflow-wrap: anywhere; }  /* a model's words, a path and a title with no space in them wrap, and push no page aside (#1317) */
.kn__h { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
.kn__h small, .kn__s { color: var(--ink-faint); font-size: 12px; }
.vw { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.vw li { display: flex; gap: 10px; align-items: flex-start; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); }
.vw li > span:not(.mk) { flex: 1 1 140px; display: grid; min-width: 0; font-size: 13.5px; overflow-wrap: anywhere; }
.vw small { color: var(--ink-muted); font-size: 12px; }
.vw li > .btn, .vw li > form { flex: none; margin: 0; }
.cr { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.cr li { display: grid; grid-template-columns: 190px minmax(0, 1fr); gap: 12px; align-items: center; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); }
.cr__n { display: grid; min-width: 0; font-size: 13.5px; overflow-wrap: anywhere; }
.cr__n small { color: var(--ink-muted); font-size: 12px; }
.cr__p { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.cr__p span { padding: 4px 10px; border-radius: var(--radius-pill); background: var(--surface); font-size: 12.5px; }
.cr__a { color: var(--ink-faint); font-style: normal; }
.cr__s { display: inline-flex; gap: 5px; align-items: center; margin-left: 6px; color: var(--ink-muted); font-size: 12px; }
@media (max-width: 760px) { .cr li { grid-template-columns: minmax(0, 1fr); } .vw li { flex-wrap: wrap; } }
/* A machine's own page and its settings (#1361), with its disk (#1422). */
.wdk-n { margin: 0 0 12px; font-size: 15px; line-height: 24px; color: var(--ink-muted); }
.wdk-n b { color: var(--ink); font-size: 26px; line-height: 32px; font-weight: 750; }
.wdk-bar { display: block; width: 100%; height: 20px; border-radius: 6px; box-shadow: 0 0 0 1px var(--line-strong); }
.wdk-other { fill: var(--idle); }
.wdk-keep { fill: var(--parked); }
.wdk-may { fill: var(--parked-tint); }
.wdk-free { fill: var(--surface); }
.wdk-key { display: flex; flex-wrap: wrap; gap: 6px 20px; margin: 12px 0 18px; padding: 0; list-style: none; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.wdk-key b { color: var(--ink); }
.wdk-key li { display: flex; gap: 6px; align-items: center; }
.wdk-dot { flex: none; width: 12px; height: 12px; border-radius: 4px; }
.wdk-dot--other { background: var(--idle); }
.wdk-dot--keep { background: var(--parked); }
.wdk-dot--may { background: var(--parked-tint); box-shadow: inset 0 0 0 1px var(--parked); }
.wdk-dot--free { box-shadow: inset 0 0 0 1px var(--line-strong); }
.wdk-set { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin: 0 0 12px; }
.hw { display: block; width: 100%; height: auto; margin: 14px 0 0; }
.hw-bar { fill: var(--running); }
.hw-peak { stroke: var(--ink); stroke-width: 1.5; }
.hw-slots { stroke: var(--ink-muted); stroke-width: 1; stroke-dasharray: 4 3; }
.hw-none { fill: var(--surface-3); }
.hw-key { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 8px 0 12px; }
.hw-key > span { display: inline-flex; gap: 6px; align-items: center; }
.hw-k { flex: none; width: 12px; height: 10px; border-radius: 3px; }
.hw-k--bar { background: var(--running); }
.hw-k--peak { height: 2px; background: var(--ink); }
.hw-k--slots { height: 0; border-top: 2px dashed var(--ink-muted); border-radius: 0; }
.hw-k--none { background: var(--surface-3); }
.hd-secs { display: flex; flex-wrap: wrap; gap: 4px; }
.hd-sec { display: inline-flex; gap: 4px; align-items: center; height: 24px; padding: 0 9px 0 7px; border-radius: var(--radius-pill); background: var(--surface-2); color: var(--ink-muted); font-size: 12px; font-weight: 600; }
.hd-sec .ic { width: 12px; height: 12px; color: var(--ok-ink); }
.hd-sec[class*="tone-"] { background: var(--tone-tint); color: var(--tone-ink); }
.hd-sec[class*="tone-"] .ic { color: var(--tone-ink); }
.hd-sec--off { background: transparent; box-shadow: inset 0 0 0 1px var(--line); }
.hd-sec--off .ic { color: var(--ink-muted); }
.wf-checks { display: grid; gap: 2px; margin: 0 0 12px; padding: 0; list-style: none; }
.wf-checks label { display: flex; gap: 10px; align-items: flex-start; padding: 8px 0; cursor: pointer; }
.wf-checks input { flex: none; width: 18px; height: 18px; margin: 1px 0 0; accent-color: var(--focus); }
.wf-checks label > span { display: grid; gap: 1px; min-width: 0; font-size: 13.5px; overflow-wrap: anywhere; }
.wf-checks .code { white-space: normal; overflow-wrap: anywhere; }
.wf-checks small { color: var(--ink-muted); font-size: 12px; }
/* a plan's tasks where there is no room for its columns: what became of each under it, then what may follow */
.wt-wrap:has(> .wt--plan) { container-type: inline-size; }
@container (max-width: 680px) {
  .wt--plan, .wt--plan tbody { display: block; }
  .wt--plan thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wt--plan tr { display: grid; grid-template-columns: 22px minmax(0, 1fr); gap: 4px 10px; padding: 12px 0; border-top: 1px solid var(--line); }
  .wt--plan td { display: block; padding: 0; border: 0; overflow-wrap: anywhere; }
  .wt--plan td:nth-child(n + 3) { grid-column: 2; }
  .wt--plan td:empty { display: none; }
  .wt--plan td:first-child { display: block; }
  .wt--plan .wt__t { min-width: 0; }
}
/* a machine's jobs on a phone: what each is and how long on one line, then its attempt, its state and its buttons, so none stands past the edge */
@media (max-width: 760px) {
  .wt--at, .wt--at tbody { display: block; }
  .wt--at thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .wt--at tr { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px 0; border-top: 1px solid var(--line); }
  .wt--at td { display: block; padding: 0; border: 0; }
  .wt--at td:nth-child(n + 3) { grid-column: 2 / -1; }
  .wt--at td:nth-child(5) { grid-area: 1 / 3; }
  .wt--at .wt__t { min-width: 0; }
}

.wf-h4 { overflow-wrap: anywhere; }  /* a heading that names a model, a role and a skill */
.wf-views--wrap { flex-wrap: wrap; row-gap: 0; overflow-x: visible; }  /* a choice of roles or pools, which may be sixteen: every one shows, on a phone too */
.wf-views--wrap a { flex: 0 1 auto; min-width: 0; white-space: normal; overflow-wrap: anywhere; }
/* Spend > Models (#1361): a group's name with what it is and its one action, and the count a share stands on, under it. */
.wmd-g { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 12px; align-items: center; margin: 0 0 4px; }
.wt-wrap + .wmd-g, .wf-fold + .wmd-g { margin-top: 22px; }
.wmd-g > .wf-h4, .wmd-g > .wf-sys__l { grid-column: 1; margin: 0; min-width: 0; overflow-wrap: anywhere; }
.wmd-g > .wf-h4 { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.wmd-g > .btn { grid-column: 2; grid-row: 1 / span 2; }
.wt-n { display: block; color: var(--ink-faint); font-size: 12px; line-height: 16px; font-weight: 400; }
.wt--refs .code { white-space: normal; overflow-wrap: anywhere; }
.wt--refs:not(.wt--slot) :is(th, td):first-child { min-width: 128px; overflow-wrap: anywhere; }
.wf-rec { display: flex; gap: 10px; align-items: flex-start; padding: 12px 14px; border-radius: 12px; background: var(--parked-tint); color: var(--ink); font-size: 13.5px; line-height: 20px; }  /* what pi advises, as on a request */
.wf-rec b { color: var(--parked-ink); }
.wf-rec > div { min-width: 0; overflow-wrap: anywhere; }
.wf-rec + .wf-rec, .wf-rec + .wf-fold { margin-top: 14px; }
.wf-rec .wf-fold, .wf-rec .tk__acts { margin-top: 8px; }
.sp-form .textarea--sm { min-height: 84px; }

/* Fleet, Network (#1416): what the proxies refused, and the lists. Whom an Allow is for opens under its button, never over a scrolling table. */
.wnet-flag { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-acts { display: flex; align-items: flex-start; gap: 6px; flex-wrap: wrap; min-width: clamp(200px, calc(66vw - 644px), 306px); }  /* one line of buttons from 1440 px, two at 1280 */
.wnet-pick > summary { list-style: none; cursor: pointer; }
.wnet-pick > summary::-webkit-details-marker { display: none; }
.wnet-pick[open] { flex: 1 1 100%; }
.wnet-menu { display: grid; gap: 2px; width: min(100%, 260px); margin: 6px 0 0; padding: 6px; border-radius: var(--radius-md); background: var(--surface-2); }
.wnet-menu form { display: grid; }
.wnet-menu button { display: grid; justify-content: stretch; justify-items: start; gap: 2px; width: 100%; height: auto; padding: 8px 10px; border: 0; border-radius: var(--radius-md); background: none; color: var(--ink); text-align: left; white-space: normal; font: inherit; font-size: 14px; line-height: 20px; cursor: pointer; }
.wnet-menu button:hover, .wnet-menu button:focus-visible { background: var(--surface-3); }
.wnet-menu small { display: block; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-sug, .wnet-steps, .wnet-list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; margin: 0; padding: 0; list-style: none; }
.wnet-sug li, .wnet-list li { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding: 10px 14px; border-radius: var(--radius-md); background: var(--surface-2); }
.wnet-sug li > span:first-child { display: grid; gap: 2px; flex: 1 1 220px; min-width: 0; font-size: 14px; line-height: 20px; }
.wnet-list small { color: var(--ink-muted); font-size: 14px; line-height: 20px; margin-right: auto; }
.wnet-sug small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.wnet-steps li { display: grid; gap: 2px; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-2); font-size: 14px; line-height: 20px; }
.wnet-steps span:not(.code) { color: var(--ink-muted); }
.wnet-list .code, .wnet-sug .code, .wnet-sug b, .wnet-steps span { overflow-wrap: anywhere; min-width: 0; }
.wnet-add, .wnet-add > form { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; justify-items: start; }
.wnet-add .field { width: 100%; }
.wnet-host { white-space: normal; overflow-wrap: anywhere; min-width: 170px; }
.wnet-ago, .wnet-first { white-space: nowrap; }
td > .wnet-host { display: inline-block; min-width: 184px; }
.wnet-h { display: none; }
.wnet-rows .wt :is(td, th) { padding-inline: 6px; }
.wnet-rows .wt :is(td, th):first-child { padding-left: 0; }
.wnet-rows .wt :is(td, th):last-child { padding-right: 0; }
.wnet-rows .wt td:not(.num) { min-width: 76px; overflow-wrap: anywhere; }
.wnet-rows .wt__t { min-width: 0; }
.wnet-rows .wf-ptag { max-width: 100%; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; }
.wnet-rows .wt td .code { white-space: normal; overflow-wrap: anywhere; }
@media (max-width: 1279px) {  /* seven columns need 948 px of card: under that each row is a block, its buttons in view */
  .wnet-rows :is(.wt, tbody, tr, td, tbody th) { display: block; width: auto; }
  .wnet-rows thead { display: none; }
  .wnet-rows tr { padding: 12px 0; border-top: 1px solid var(--line); }
  .wnet-rows tr:first-child { padding-top: 0; border-top: 0; }
  .wnet-rows .wt :is(td, tbody th) { padding: 2px 0; border: 0; text-align: left; white-space: normal; overflow-wrap: anywhere; }
  .wnet-rows .wt td.num { display: inline-block; margin-right: 14px; }
  .wnet-h { display: inline; color: var(--ink-muted); }
}
.wnet-from { min-width: 128px; overflow-wrap: anywhere; }
.wnet-from > * { max-width: 100%; height: auto; min-height: 20px; white-space: normal; }
.wnet-from > a, .wnet-from > small { min-height: 0; }

/* ============ Settings (issue #1362): its sections beside the one that is open ============ */
.st { display: grid; grid-template-columns: 200px minmax(0, 1fr); gap: 18px; align-items: start; }
.st > * { min-width: 0; }
/* A settings table in a card too narrow for its columns: each row under itself, its button beside it (#1362). */
.wt-wrap--st { container-type: inline-size; }
.wt-wrap--st .code { white-space: normal; overflow-wrap: anywhere; }
.wt-wrap--st td:first-child { min-width: 96px; overflow-wrap: anywhere; }  /* a machine may be named at length */
.wt-wrap--st .wt--slot td:first-child { min-width: 0; }  /* a mark is no name */
.wt-wrap--st .wt__go .formrow { gap: 4px; }
@container (min-width: 500px) { .wt-wrap--st .wt__go .formrow { flex-wrap: nowrap; } }  /* a row's buttons stand on one line (#1365) */
@container (max-width: 430px) {
  .wt-wrap--st thead { display: none; }
  .wt-wrap--st :is(.wt, tbody) { display: block; }
  .wt-wrap--st tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); }
  .wt-wrap--st tr:first-child { border-top: 0; }
  .wt-wrap--st td { display: block; grid-column: 1; min-width: 0; padding: 0; border: 0; overflow-wrap: anywhere; }
  .wt-wrap--st .wt--slot td.num { text-align: start; }
  .wt-wrap--st td[data-l]::before { content: attr(data-l) ": "; color: var(--ink-muted); font-size: 12px; }
  .wt-wrap--st td.wt__go { grid-column: 2; grid-row: 1 / span 4; }
  .wt-wrap--st td.wt__go:has(form ~ form) { grid-column: 1 / -1; grid-row: auto; padding-top: 6px; }  /* more than one button leaves the words no room beside it (#1365) */
}
/* The other tables of these pages stack in a narrow card as they do on a phone, so no button stands past the edge of one. */
.st .tbl-wrap:has(> .tbl--stack) { container: st-table / inline-size; }
@container st-table (max-width: 860px) {
  .st .tbl--stack thead { display: none; }
  .st .tbl--stack, .st .tbl--stack tbody { display: block; min-width: 0 !important; }  /* past a page that keeps its table wide */
  .st .tbl--stack tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 10px; padding: 12px 0; border-bottom: 1px solid var(--line); }
  .st .tbl--stack td { display: block; min-width: 0; padding: 0 !important; border: 0; }
  .st .tbl--stack td[data-l]::before { content: attr(data-l) " "; color: var(--ink-faint); font-size: 11px; font-weight: 650; }
  .st .tbl--stack .num { text-align: left; }
  .st .tbl--stack .wide { grid-column: 1 / -1; }
  .st .tbl--stack .when { white-space: normal; }
}
@media (max-width: 420px) { .st .wf-card .seg { flex-wrap: wrap; border-radius: 18px; } }  /* a choice of three on the narrowest phone, all of it in sight */
.st .pk-row__title .badge { height: auto; white-space: normal; }  /* its longest words take two lines on the narrowest phone */
.st__nav { display: grid; gap: 2px; padding: 8px; border-radius: var(--radius-lg); background: var(--surface); }
.st__nav a { padding: 8px 12px; border-radius: 10px; color: var(--ink-muted); font-size: 14px; font-weight: 600; text-decoration: none; }
.st__nav a:hover { color: var(--ink); }
.st__nav a[aria-current="page"] { background: var(--surface-2); color: var(--ink); font-weight: 750; }
.st .act > :not([type="hidden"]) + .btn, .st .act > :not([type="hidden"]) + .tk__acts { margin-top: 12px; }  /* a form's button, clear of the field or the row above it */
.st .act > .field + .field, .st .act > .wf-cols + .field, .st .act > .field + .wf-cols { margin-top: 10px; }
.st > .wf-stack > .wf-stack:has(> [data-panel]:only-child:empty) { display: none; }  /* a row for problems, with none */
.st-acts { display: flex; align-items: center; justify-content: flex-end; }  /* a row's Change and Delete, on one line */
.st .wt td time, .st .wt .st-day { white-space: nowrap; }
.st .wf-card .tbl th, .st .wf-card .tbl td { padding-left: 8px; padding-right: 8px; }  /* a card has its own padding, so a table's ends meet it */
.st .wf-card .tbl th:first-child, .st .wf-card .tbl td:first-child { padding-left: 0; }
.st .wf-card .tbl th:last-child, .st .wf-card .tbl td:last-child { padding-right: 0; }
@media (max-width: 760px) {
  .st { grid-template-columns: minmax(0, 1fr); }
  .st__nav { display: flex; overflow-x: auto; scrollbar-width: none; }
  .st__nav a { flex: none; }
}
/* The first run and setup: WorkFirstRunCalm and WorkSetupCalm. */
.wf-setup { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.wf-setup__s { display: grid; grid-template-columns: 32px minmax(0, 1fr); gap: 12px; padding: 14px; border-radius: 14px; background: var(--surface-2); }
.wf-setup__s > div { display: grid; gap: 6px; min-width: 0; }
.wf-setup__s p { color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.wf-setup__n { display: grid; place-items: center; width: 32px; height: 32px; border-radius: 50%; background: var(--surface); color: var(--ink-muted); font-weight: 800; }
.wf-setup__s--done { opacity: .75; }
.wf-setup__s--done .wf-setup__n { background: var(--ok); color: var(--on-ok); }
.wf-setup__s--now { background: var(--surface); box-shadow: 0 0 0 2px var(--ink); }
.wf-setup__s--now .wf-setup__n { background: var(--ink); color: var(--surface); }
.wf-opts { display: grid; gap: 8px; margin-top: 4px; }
.wf-opt { display: grid; grid-template-columns: auto auto minmax(0, 1fr); gap: 12px; align-items: center; padding: 10px 12px; border-radius: 12px; box-shadow: inset 0 0 0 1.5px var(--line-strong); cursor: pointer; }
.wf-opt input { accent-color: var(--ink); }
.wf-opt > span:last-child { display: grid; gap: 2px; font-size: 14px; }
.wf-opt small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.wf-opt--on { box-shadow: inset 0 0 0 2px var(--ink); }
.wf-opt .wf-tpl__i { margin: 0; background: var(--surface-2); }
.wf-setup__a { display: flex; gap: 12px; align-items: center; flex-wrap: wrap; margin-top: 6px; font-size: 12.5px; }
.wf-lanes-mini { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.wf-lanes-mini li { display: flex; gap: 10px; align-items: flex-start; }
.wf-lanes-mini .ic { margin-top: 2px; color: var(--tone); }
.wf-lanes-mini li > span { display: grid; font-size: 13.5px; }
.wf-lanes-mini small { color: var(--ink-muted); font-size: 12px; }
.su-list { display: grid; gap: 2px; margin: 0; padding: 0; list-style: none; }
.su-s { display: grid; grid-template-columns: 22px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--line); }
.su-s:last-child { border-bottom: 0; }
.su-s small { display: block; color: var(--ink-muted); font-size: 12.5px; }
@media (max-width: 760px) { .su-s { grid-template-columns: 22px minmax(0, 1fr); } .su-s > span:last-child { grid-column: 2; } }

/* ============ several logins, and the credit a plan includes (#1605, #1606) ============ */
.lgns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 12px; }
.lgns > :not(.lgn) { grid-column: 1 / -1; }  /* a preview under the card that asked has the row */
.lgn { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; align-content: start; min-width: 0; padding: 18px; border-radius: var(--radius-lg); background: var(--surface-2); }
.lgn__h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.lgn__h > b { min-width: 0; font-size: 16px; line-height: 24px; overflow-wrap: anywhere; }
.lgn__h .badge { margin-left: auto; }
.lgn__p, .lgn__u, .lgn__n { margin: 0; font-size: 13px; line-height: 19px; color: var(--ink-muted); overflow-wrap: anywhere; }
:is(.lgn, .lgw, .lgn2, .lgo, .crd-more, .lgn-new, .lgn-t) .code { white-space: normal; overflow-wrap: anywhere; }
.lgn__u b { color: var(--ink); }
.lgn .pbar__bed { fill: var(--surface-3); }
.lgn .meterrow { grid-template-columns: minmax(0, 1fr) auto; gap: 6px 12px; }
.lgn .meterrow .pbar { grid-column: 1 / -1; grid-row: 2; }
.lgn .chip { background: var(--surface-3); }
.lgn .wf-fold, .lgn .banner .tile { background: var(--surface); }
.lgn .tk__acts { align-items: flex-start; }
.lgn .tk__acts > .wl-open[open] { flex-basis: 100%; }
:is(.lgn, #p-wlgc-next) .act { min-width: 0; max-width: 100%; }
:is(.lgn, #p-wlgc-next) .act > .btn { max-width: 100%; height: auto; min-height: 30px; padding-block: 5px; white-space: normal; overflow-wrap: anywhere; text-align: left; }  /* a login's id and a machine's name may be 64 letters: the button wraps */
.lgn-f { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr)); gap: 14px; align-items: start; margin-bottom: 16px; }
.lgn-f > .act { display: grid; gap: 10px; justify-items: start; min-width: 0; }
.lgn-f > .act > .field { width: 100%; }
.lgn-c { margin: 14px 0; }
.wf-check.lgn-c { white-space: normal; }
.lgn2 > * { min-width: 0; }
.lgn2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 12px 32px; align-items: start; }
.lgn-w { display: inline-flex; align-items: center; gap: 6px; }
.lgn-t td > b + small { display: block; color: var(--ink-muted); font-size: 12px; }
.lgn-t td { overflow-wrap: anywhere; }
.crd-more > td { border-top: 0; padding-top: 0; }
.crd-more > td > .lgn__n { margin-bottom: 8px; }
.wf-card__h + .lgn-list { margin-top: 0; }
.lgn-new { display: grid; gap: 10px; margin-bottom: 12px; }
.wl-open[open]:is(:has(> .lgn-new), .lgn *, .crd-more *)::details-content { justify-self: stretch; }  /* its form has the row's whole width */
:is(.lgn-new, .lgn .wl-open[open], .crd-more .wl-open[open]) > .act { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; justify-items: start; }
:is(.lgn-new, .lgn .wl-open[open], .crd-more .wl-open[open]) > .act > .lgn-f { width: 100%; margin: 0; }
:is(.lgn-new, .lgn .wl-open[open], .crd-more .wl-open[open]) > .act > :is(p, .lgn-c) { margin: 0; }
.crd-more .cn-env-form .act { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; justify-items: start; margin-top: 10px; }
.crd-more .cn-env-form .field { width: 100%; }
.crd-more .tk__acts { align-items: flex-start; }
.crd-more .tk__acts > .wl-open[open] { flex-basis: 100%; }
.lgn-new .field, .lgn-f .field { min-width: 0; }
:is(.lgn-new, .crd-more) .seg { flex-wrap: wrap; max-width: 100%; height: auto; border-radius: var(--radius-lg); }  /* many logins to pick from */
:is(.lgn-new, .crd-more) .seg label { max-width: 100%; height: auto; min-height: 30px; white-space: normal; overflow-wrap: anywhere; }
.setr > span { overflow-wrap: anywhere; }
:is(.lgn2, .lgn-t, .lgn-list, .lgn-new, .crd-more) :is(b, small, p, span, .link) { min-width: 0; overflow-wrap: anywhere; }
.lgn-f .input, .lgn-f .select { width: 100%; }
.lgo li:first-child > .btn { display: none; }  /* the first goes nowhere up */
.lgn-list { display: grid; gap: 6px; margin: 16px 0 0; padding: 0; list-style: none; font-size: 14px; line-height: 20px; color: var(--ink-muted); }
.lgn-list b { color: var(--ink); }
.lgn .wf-props dd { display: block; }  /* a value with its hint under it */
.lgn .wf-props dd > .wf-hint { display: block; margin-top: 1px; line-height: 17px; font-weight: 500; }
.lgn .wf-props dd > span, .lgn .wf-props dd > .wf-hint { min-width: 0; overflow-wrap: anywhere; }
.lgn .wf-props .badge { max-width: 100%; height: auto; min-height: 24px; padding-block: 3px; border-radius: var(--radius-md); line-height: 18px; white-space: normal; }  /* a check's words wrap in their column */
.lgn-steps { display: grid; gap: 6px; margin: 0; padding-left: 20px; font-size: 13px; line-height: 19px; color: var(--ink-muted); }
.lgn-steps li { min-width: 0; overflow-wrap: anywhere; }  /* a setting's name of 30 letters wraps on a narrow phone */
.lgw { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.lgw li { position: relative; display: grid; gap: 4px; align-content: start; padding: 16px; border-radius: var(--radius-lg); background: var(--surface-2); min-width: 0; }
.lgw li > b { font-size: 15px; line-height: 22px; overflow-wrap: anywhere; }
.lgw small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.lgw__n { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 50%; background: var(--surface-3); font-size: 12px; font-weight: 700; }
.lgw__l { display: inline-flex; align-items: center; gap: 6px; min-width: 0; font-size: 14px; font-weight: 600; overflow-wrap: anywhere; }
.lgo { display: grid; margin: 4px 0 14px; padding: 0; list-style: none; }
.lgo li { display: flex; align-items: center; gap: 12px; padding: 10px 0; border-top: 1px solid var(--line); }
.lgo li > span:nth-child(2) { display: grid; flex: 1; min-width: 0; font-size: 14px; line-height: 20px; overflow-wrap: anywhere; }
.lgo small { color: var(--ink-muted); font-size: 13px; }
.crm { display: grid; gap: 6px; padding: 10px 0; }
.crm p { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 16px; margin: 0; font-size: 14px; line-height: 20px; }
.crm small { color: var(--ink-muted); font-size: 13px; }
.crm .pbar__aside { fill: var(--tone); opacity: .35; }
.tc--3 { grid-template-columns: repeat(3, minmax(0, 1fr)); }
@media (max-width: 760px) {
  .lgn-t, .lgn-t tbody, .lgn-t tr, .lgn-t td { display: block; }
  .lgn-t thead { display: none; }
  .lgn-t td[data-h]::before { content: attr(data-h) " "; color: var(--ink-muted); }
  .lgn-t td, .lgn-t td:first-child { padding: 3px 0; border-top: 0; }
  .lgn-t tr:not(.crd-more) { padding-top: 12px; border-top: 1px solid var(--line); }
  .lgn-t tr.crd-more { padding-bottom: 12px; }
}
/* The plan, its included credit, wait (WorkPlanCredit, #1606): the same steps small, one for each login. */
.tc--sm .tc__s { padding-top: 30px; }
.tc--sm .tc__s:not(:last-child)::before { top: 10px; left: 28px; }
.tc--sm .tc__m { width: 22px; height: 22px; }
.tc--sm .tc__s b { font-size: 13px; line-height: 18px; }
.tc--sm .tc__s small { font-size: 12px; line-height: 16px; }
.tcs { margin: 0; padding: 0; list-style: none; }
.tcs > li { display: grid; grid-template-columns: minmax(0, 300px) minmax(0, 1fr); gap: 12px 32px; padding: 18px 0; border-top: 1px solid var(--line); }
.tcs > li > div b { font-size: 15px; line-height: 21px; }
.tcs > li > div p { margin: 2px 0 0; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
@media (max-width: 760px) {
  .tc--sm .tc__s { min-height: 38px; padding: 2px 0 10px 36px; }
  .tc--sm .tc__s:not(:last-child)::before { top: 28px; bottom: 5px; left: 10px; }
  .tcs > li { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 760px) { .tc--3, .tc--3.tc--sm, .lgw { grid-template-columns: minmax(0, 1fr); } }
/* ============ a calm page (WorkHomeCalm, WorkTasksCalm, WorkTaskCalm and every page by the rules of #1675) ============ */
/* One question a page. Its phone layout starts at 988 px, not 760: up to there the sidebar leaves a page no more room than a phone has. */
.gl-m { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border-radius: 8px; color: var(--tone-ink); background: var(--tone-tint); }
.gl-m--line { box-shadow: inset 0 0 0 1px var(--line); }
.gl-m--work { background: var(--tone-tint); }
.gl-m--reached, .gl-m--you { background: var(--tone); color: var(--on-tone); }
.gl-m--no { background: none; box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.gl-ms { display: inline-flex; gap: 4px; }
.gl-rows { margin: 0; padding: 0; list-style: none; }
.gl-rows > li + li { border-top: 1px solid var(--line); }
.gl-row { position: relative; display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 8px 14px; align-items: center; padding: 14px 24px 14px 0; color: var(--ink); text-decoration: none; }
.gl-rows > li:first-child .gl-row { padding-top: 4px; }
.gl-rows > li:last-child .gl-row { padding-bottom: 4px; }
.gl-row__n { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; font-size: 15px; line-height: 21px; }
.gl-row__n small, .gl-row__s { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.gl-row__s { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; }
.gl-ps { display: inline-flex; flex-wrap: wrap; gap: 4px; }
.cl a:not(.btn)::after, .ways > li > a::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.gl-row::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.cl a:hover b, .cl a:hover > span, .ways > li > a:hover b, .gl-row:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ways { overflow-wrap: break-word; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 32px; margin: 0; padding: 0; list-style: none; }
.ways > li { border-top: 1px solid var(--line); }
.ways > li:nth-child(-n + 3) { border-top: 0; }
.ways > li > a { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.ways > li > div { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; font-size: 14.5px; line-height: 20px; }  /* a way that is not there for this reader, with its reason */
.ways > li > div > span, .ways > li > a > span:not(.mk) { flex: 1; min-width: 0; }
.ways > li > a b, .ways > li > div b, .ways__d > summary b { font-weight: 600; }
.ways > li > a small, .ways > li > div small, .ways__d > summary small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ways > li > * > .ic { flex: none; margin-top: 2px; }
.ways > li > * > .mk { flex: none; }
@media (max-width: 988px) {
  .ways { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 18px; }
  .ways > li:nth-child(3) { border-top: 1px solid var(--line); }
  .ways > li > a small, .ways > li > div small, .ways__d > summary small { display: none; }
  .ways > li > div small { display: block; }
  .ways > li > a, .ways > li > div { gap: 9px; padding: 7px 0; font-size: 14px; line-height: 19px; }
}
@media (max-width: 340px) { .ways { grid-template-columns: minmax(0, 1fr); } .ways > li:nth-child(2) { border-top: 1px solid var(--line); } }  /* two beside each other would break a word there */
.ways__d > summary { display: flex; gap: 12px; align-items: flex-start; padding: 10px 0; font-size: 14.5px; line-height: 20px; cursor: pointer; list-style: none; }
.ways__d > summary::-webkit-details-marker { display: none; }
.ways__d > summary > .ic { flex: none; margin-top: 2px; }
.ways__d > summary > .mk { flex: none; }
.ways__d > summary > span:not(.mk) { flex: 1; min-width: 0; }
.ways__d > summary::after { content: ""; flex: none; align-self: center; width: 7px; height: 7px; margin: 0 3px 0 0; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.ways__d > summary:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ways__d[open] > summary::after { transform: rotate(135deg); }
.ways > li:has(> .ways__d[open]) { grid-column: 1 / -1; border-top: 1px solid var(--line); }  /* an open line has the whole width, under its own row */
.ways > li:first-child:has(> .ways__d[open]) { border-top: 0; }
.ways__b { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; padding: 4px 0 18px 28px; font-size: 14px; line-height: 21px; }
.ways__b .btn { max-width: 100%; height: auto; min-height: 38px; padding-block: 4px; white-space: normal; }  /* a long button breaks where a line is narrow, and stays as high as any where it is not */
.ways__b .btn--sm { min-height: 30px; }
.ways__b .link > .code { display: inline-block; max-width: 100%; white-space: normal; overflow-wrap: anywhere; }  /* a run's name stays whole on a line of its own, and breaks only where it is longer than one */
.ways__d:not([open]) > .ways__b form { display: none; }  /* closed, a form is not laid out: on a phone a closed line has half the width, which its button would stick out of */
.hm { position: relative; }
.hm:not([open]) > .hm__b { display: none; }  /* a shut one would still be laid out, and widen the page */
.hm > summary { list-style: none; }
.hm > summary::-webkit-details-marker { display: none; }
.hm__b { position: absolute; z-index: 6; top: calc(100% + 8px); right: 0; box-sizing: border-box; display: grid; gap: 12px; width: min(360px, calc(100vw - 32px)); padding: 16px 18px; border-radius: var(--radius-lg); background: var(--surface); box-shadow: 0 0 0 1px var(--line), 0 12px 32px rgb(0 0 0 / .16); font-size: 14px; line-height: 20px; text-align: left; }
.hm__b p { margin: 0; }
.hm__b .act { display: grid; gap: 4px; justify-items: start; }
@media (max-width: 988px) {
  .ways__d > summary { gap: 9px; padding: 7px 0; font-size: 14px; line-height: 19px; }
  .ways__b { padding-left: 0; }
}
.rq, .nq, .dm, .dm-h, .wq-why, .tln__h, .rq .cl, .nq .cl { overflow-wrap: anywhere; }  /* a person's words may be one long word, in a box that would grow with it */
.calm { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; overflow-wrap: break-word; }  /* a long name breaks, and no column gets narrower than its words */
.calm .wf-head { margin-bottom: 4px; }
.calm .wf-sub { font-size: 16px; line-height: 24px; }
.calm .wf-sub .wf-ptag { vertical-align: 1px; margin-right: 6px; }
.calm .wf-card { padding: 24px; }
.calm .wf-cols { align-items: stretch; }
.calm .wf-cols > .wf-stack { align-content: stretch; }
.ask1 { display: grid; gap: 12px; }
.ask1 p { margin: 0; }
.ask1__w { display: flex; align-items: center; gap: 8px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ask1__t.ask1__t { max-width: 62ch; color: var(--ink-muted); font-size: 14.5px; line-height: 21px; }
.ask1__t b { color: var(--ink); }
.calm-lead { margin: -8px 0 0; max-width: 70ch; font-size: 15.5px; line-height: 23px; }
.cl--say.cl--say a { align-items: flex-start; }
.cl a > span > small { display: block; font-weight: 400; }
.cl--say a > span > small { display: block; margin-top: 2px; font-weight: 400; line-height: 18px; }
.ask1 + .cl--say { margin-top: 14px; }
.ask1 .tk__acts { flex-wrap: wrap; }
.cl-more.on-phone { display: none; }
.ask1__q { font-size: 21px; line-height: 28px; font-weight: 750; text-wrap: balance; }
.cl { display: grid; grid-template-columns: minmax(0, 1fr); overflow-wrap: break-word; margin: 0; padding: 0; list-style: none; }
.cl li { border-top: 1px solid var(--line); }
.wf-card__h + .cl li:first-child, .pg-say + .cl li:first-child, .wf-card > .cl:first-child > li:first-child { border-top: 0; }
.cl a { display: flex; align-items: center; gap: 12px; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.cl a > span:nth-child(2) { flex: 1; min-width: 0; font-weight: 600; }
.cl small { display: inline-flex; align-items: center; gap: 10px; color: var(--ink-muted); font-size: 13px; }
.cl a > small { max-width: 60%; }
.cl small .code { overflow-wrap: break-word; }  /* a reference goes to the next line whole */
.cl .mk { flex: none; }
.cl a:not([href])::after { display: none; }  /* a line that opens nothing has no arrow */
.cl-more { color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.ask1__s { font-size: 16px; line-height: 22px; font-weight: 700; }
.calm .wf-card__end { gap: 6px 16px; }
.calm-off { display: flex; align-items: center; gap: 10px; margin: 0; padding: 12px 18px; border-radius: 14px; background: var(--attention-tint); color: var(--attention-ink); font-size: 14px; line-height: 20px; }
.calm-off span { flex: 1; }
.gl-pick { display: flex; flex-wrap: wrap; gap: 8px; }
button:is(.chip, .link) { border: 0; font-family: inherit; cursor: pointer; }
button.link { padding: 0; background: none; font-size: inherit; }
.gl-pick a.chip:not(.chip--on) { color: var(--ink-muted); text-decoration: none; }
.chip--on { background: var(--primary); color: var(--on-primary); }
@media (max-width: 988px) {
  .calm .wf-cols, .calm .wf-stack { gap: 12px; }
  .cl-more.on-phone { display: inline-block; margin: 0 0 0 6px; align-self: center; }
  .calm { gap: 14px; }
  .calm .wf-card { padding: 18px; }
}
.dm { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 15px; line-height: 21px; }
.dm li { display: flex; gap: 12px; align-items: flex-start; }
.dm i { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.dm--yes i { box-shadow: none; background: var(--ok); color: var(--surface); }
.dm--no i { box-shadow: none; background: var(--failed-tint); color: var(--failed-ink); }
.dm small, .dm-h small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.dm small { display: block; }
.dm-h { margin: 0 0 10px; font-size: 15px; line-height: 21px; }
.dm-h small { margin-left: 6px; font-weight: 450; }
.st-f .dm-w { display: block; margin-bottom: 8px; color: var(--ink); font-size: 15px; line-height: 22px; }
.st-f .dm-w b { display: block; font-size: 24px; line-height: 30px; font-weight: 800; letter-spacing: -.01em; text-align: left; }
.cl--act.cl--say li, .cl--act.cl--say a.btn { align-items: center; }
.tln__h { display: flex; align-items: center; gap: 6px; margin: 0; color: var(--tone-ink); font-size: 13.5px; line-height: 20px; font-weight: 700; }
.tln__h > b { margin-left: auto; color: var(--ink); }
.sp { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 4px 0 0; padding: 0; list-style: none; }
.sp__s { position: relative; display: grid; gap: 2px; justify-items: center; text-align: center; font-size: 13.5px; line-height: 19px; padding: 0 6px; }
.sp__s i { position: relative; z-index: 1; display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; margin-bottom: 6px; border-radius: 50%; background: var(--ok); color: var(--on-ok); }
.sp__s small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.sp__s--to i { background: var(--surface); box-shadow: inset 0 0 0 1.5px var(--line); color: var(--ink-muted); }
.sp__s--to b { color: var(--ink-muted); font-weight: 600; }
.sp__s--set i { background: var(--surface-3); color: var(--ink); }
.sp__s--you i { background: var(--parked); color: var(--on-parked); }
.sp__s--now i { background: var(--running); color: var(--on-running); }
.sp__s + .sp__s::before { content: ""; position: absolute; top: 15px; right: calc(50% + 20px); left: calc(-50% + 20px); height: 2px; background: var(--ok); }
.sp__s--to + .sp__s::before, .sp__s--you + .sp__s::before, .sp__s--now + .sp__s::before, .sp__s--set + .sp__s::before { background: var(--line); }
.calm .ny-img { width: 100%; height: auto; border-radius: 14px; }
.cl--act li { display: flex; align-items: center; gap: 14px; }
.cl--act a:first-child { flex: 1; min-width: 0; }
.cl--act a.btn { flex: none; justify-content: center; min-width: 112px; padding: 0 12px; font-size: 13px; font-weight: 650; }
@media (max-width: 988px) {
  .cl--act.cl--say li { flex-wrap: wrap; gap: 0; padding-bottom: 12px; }
  .cl--act.cl--say a:first-child { flex: 1 0 100%; padding-bottom: 8px; }
  .cl--act.cl--say a.btn { min-width: 0; margin-left: 30px; }
  .sp { grid-auto-flow: row; gap: 10px; }
  .sp__s { grid-template-columns: 32px minmax(0, 1fr) auto; gap: 0 12px; align-items: center; justify-items: start; text-align: left; padding: 0; }
  .sp__s i { margin: 0; }
  .sp__s + .sp__s::before { top: -12px; left: 15px; right: auto; width: 2px; height: 14px; }
}
.cl--say a > .ic { margin-top: 2px; }
.ask1__t + .cl--say { margin-top: 12px; }
.nq { display: grid; grid-template-columns: 286px minmax(0, 1fr); gap: 14px; align-items: start; padding: 14px; border-radius: 30px; background: var(--parked-tint); }
.nq > .rq { padding: 24px 26px; border-radius: 20px; background: var(--surface); }
.qu { display: grid; gap: 6px; padding: 8px 0 6px; }
.qu > .tln__h { padding: 0 10px 4px; font-size: 16px; }
.qu-h { margin: 6px 0 0; padding: 0 10px; color: var(--parked-ink); font-size: 12.5px; line-height: 18px; font-weight: 650; }
.qu ul { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; }
.qi { display: flex; gap: 10px; align-items: flex-start; padding: 10px; border-radius: 14px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.qi b { font-weight: 600; }
.qi:hover { background: color-mix(in srgb, var(--surface) 55%, transparent); }
.qi--on.qi--on { background: var(--surface); }
.qi--on b { font-weight: 750; }
.qi .mk, .qi > .ic { flex: none; }
.qi > .ic { margin: 2px 2px 0; color: var(--ink-muted); }
.qi > span:last-child { display: grid; gap: 4px; min-width: 0; }
.qi small { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.qi-1 { display: grid; justify-items: start; }
.qi-1 .btn { margin: -4px 0 8px 40px; }
.rq { display: grid; gap: 14px; min-width: 0; }
.rq-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 10px; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.rq-w { margin-left: auto; }
.rq-q { margin: 0; font-size: 26px; line-height: 32px; font-weight: 800; letter-spacing: -.01em; text-wrap: balance; }
.rq-b { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 32px; align-items: start; }
.rq-l, .rq-r { display: grid; gap: 22px; min-width: 0; }
.rq section { min-width: 0; }
.rq p { margin: 0 0 12px; font-size: 14.5px; line-height: 22px; }
.rq h3 { margin: 0 0 8px; font-size: 14.5px; line-height: 20px; font-weight: 750; }
.rq-f { margin: 0; }
.rq--w .rq-f { max-width: 500px; }
.rq-f a { display: block; border-radius: 12px; box-shadow: 0 0 0 1px var(--line); overflow: hidden; }
.rq-f .ny-img { max-width: none; }
.rq-f figcaption { margin-top: 7px; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.rq-ol { margin: 0; padding-left: 20px; list-style: decimal; font-size: 14.5px; line-height: 21px; }
.rq .cslot { margin-top: 14px; }
.rq .rq-k { display: flex; flex-wrap: wrap; gap: 4px 18px; margin: 12px 0 0; font-size: 13.5px; }
.rq-all { display: none; }
.rq-2 .textarea { width: 100%; margin-top: 8px; }
.rq-2 .tk__acts { margin-top: 12px; }
.rq .cl li:first-child { border-top: 0; }
.rq .ways { grid-template-columns: minmax(0, 1fr); }  /* beside the question there is room for one */
.rq .ways > li + li { border-top: 1px solid var(--line); }
.rq .chip { margin-left: 8px; }
.ops { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.op { display: flex; gap: 12px; align-items: flex-start; padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; line-height: 21px; }
.op--on { box-shadow: inset 0 0 0 2px var(--parked); background: var(--parked-tint); }
.op__r { flex: none; width: 18px; height: 18px; margin-top: 2px; border-radius: 50%; box-shadow: inset 0 0 0 1.5px var(--ink-faint); }
.op--on .op__r { box-shadow: inset 0 0 0 5.5px var(--parked); }
.op small { display: block; margin-top: 1px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rq-2 .ny__opts { gap: 8px; }
.rq-2 .ny__opt { padding: 12px 14px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line); }
.rq-2 .ny__opt > span { gap: 1px; font-size: 15px; line-height: 21px; }
.rq-2 .ny__opt b { font-weight: 650; }
.rq-2 .ny__opt small { font-size: 13px; line-height: 18px; }
.rq-2 .ny__opt input { flex: none; width: 18px; height: 18px; margin: 2px 0 0; }
.rq-2 .ny__opt:has(input:checked) { box-shadow: inset 0 0 0 2px var(--parked); background: var(--parked-tint); }
.rq-2 .ny__opt:has(input:checked) em { background: var(--surface); }
.rq-2 .ny--full .ny__acts { margin-top: 0; }
.rq-2 .ny__f + .ny__acts { margin: 14px 0 10px; }
.rq-2 .ny__q { margin-bottom: 10px; }
.rq .ny__fig { width: 100%; }
.rq .ny__fig .ny__img { max-height: none; }
.rq-3 .ny__figs { margin-bottom: 12px; }
.rq .ny__fig img { width: auto; max-width: 100%; max-height: 560px; }
.rq .ny__fig figcaption { font-size: 13px; line-height: 18px; }
.rq .ny__s { font-size: 13px; line-height: 19px; }
.rq .wf-props { grid-template-columns: minmax(0, 1fr); }  /* its folds stand side by side, so a fact's column would be too narrow for a date */
.rq .wac-facts { grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); margin-bottom: 12px; }
.rq--one .rq-b { grid-template-columns: minmax(0, 1fr); }
@media (min-width: 989px) and (max-width: 1060px) { .rq-b { grid-template-columns: minmax(0, 1fr); } }  /* beside the menu two columns are too narrow here for a date or a long word */
.vt { display: grid; gap: 14px; margin: 4px 0 0; padding: 0; list-style: none; }
.vt li { display: flex; gap: 12px; align-items: flex-start; font-size: 14px; line-height: 20px; }
.vt i { flex: none; }
.vt b::first-letter { text-transform: uppercase; }
.vt b { display: inline-block; }
.vt small { display: block; margin-top: 1px; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.st-l { margin: 0; padding: 0; list-style: none; }
.st-l li { position: relative; display: grid; grid-template-columns: 68px 22px minmax(0, 1fr); gap: 12px; padding-bottom: 14px; font-size: 14px; line-height: 20px; }
.st-l li:not(:last-child)::before { content: ""; position: absolute; left: 90px; top: 22px; bottom: 0; width: 2px; background: var(--line); }
.st-l time { white-space: normal; color: var(--ink-muted); font-size: 12.5px; line-height: 21px; font-variant-numeric: tabular-nums; }
.st-l b { font-weight: 650; }
.st-l small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.st-l .mk { width: 22px; height: 22px; }
.st-l .rq-f { max-width: 420px; margin-top: 8px; }
.st-i { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: var(--surface-3); color: var(--ink-muted); }
.st-i:is(.tone-attention, .tone-failed) { background: var(--tone-tint); color: var(--tone-ink); }
.st-i--ok { background: var(--ok); color: var(--surface); }
.st-to { color: var(--ink-muted); }
.st-to .st-i { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.st-2 { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 32px; align-items: start; margin-top: 18px; }
.st-f { display: grid; gap: 2px; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); }
.st-f--row { display: flex; flex-wrap: wrap; gap: 4px 36px; margin-top: 18px; }
.st-f--row p { gap: 10px; }
.st-f h3 { margin: 0 0 6px; font-size: 14px; line-height: 20px; }
.st-f h3:not(:first-child) { margin-top: 16px; }
.st-f p { display: flex; justify-content: space-between; gap: 12px; margin: 0; padding: 4px 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.st-f p b { color: var(--ink); font-weight: 600; text-align: right; }
.st-f code { font-family: var(--font-mono); font-size: 12.5px; overflow-wrap: anywhere; }
.ak-keep.ak-keep { display: flex; gap: 8px; align-items: center; margin: 12px 0 0; font-size: 14px; }
@media (max-width: 988px) {
  .st-2 { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .nq { grid-template-columns: minmax(0, 1fr); padding: 10px; border-radius: 26px; }
  .nq > .rq { padding: 18px 16px; }
  .rq-b, .rq-l, .rq-r { display: contents; }
  .rq-1 { order: 1; }
  .rq-2 { order: 2; }
  .rq-3 { order: 3; }
  .rq-4 { order: 4; }
  .rq-5 { order: 5; }
  .rq-6 { order: 6; }
  .rq { display: flex; flex-direction: column; gap: 18px; }
  .rq-h, .rq-q { order: 0; }
  .rq-q, .wq .wq-q { font-size: 22px; line-height: 27px; }
  .rq--set .wq-one .rq-3 { display: block; }
  .rq-all { display: flex; align-items: center; justify-content: space-between; gap: 12px; order: 7; padding-top: 14px; border-top: 1px solid var(--line); color: var(--ink); font-size: 14.5px; line-height: 20px; font-weight: 600; text-decoration: none; }
  .nq .rq-3, .nq .rq-5, .nq .rq-6 { display: none; }
  .rq--do .rq-3 { order: 1; }
  .nq .rq--do .rq-3 { display: block; }
  .st-l li { grid-template-columns: 64px 22px minmax(0, 1fr); gap: 10px; }
  .st-l li:not(:last-child)::before { left: 84px; }
}
.nt { display: grid; grid-template-columns: minmax(0, 1.55fr) minmax(0, 1fr); gap: 18px; align-items: start; }
.nt-l { display: grid; gap: 18px; min-width: 0; }
.nt-s { margin: 0 0 14px; padding: 0; list-style: none; }
.nt-s li { position: relative; display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; padding-bottom: 14px; font-size: 14.5px; line-height: 20px; }
.nt-s li:not(:last-child)::before { content: ""; position: absolute; left: 13px; top: 28px; bottom: 0; width: 2px; background: var(--line); }
.nt-s small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.nt-s .st-i { width: 28px; height: 28px; font-style: normal; font-weight: 600; font-size: 13px; }
.st-i--you.st-i--you { background: var(--parked); color: var(--on-parked); }
.nt--even { grid-template-columns: repeat(2, minmax(0, 1fr)); }
@media (max-width: 988px) {
  .nt, .nt-l, .nt--even { grid-template-columns: minmax(0, 1fr); gap: 12px; }
}
/* a project's Overview (WorkProjectCalm): what works beside its newest picture, and whom a goal helps */
.wkp { display: grid; grid-template-columns: 180px minmax(0, 1fr); gap: 24px; align-items: center; } .wkp .pg-say { margin: 0 0 14px; }
.wk { display: flex; flex-wrap: wrap; gap: 10px 26px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 20px; font-weight: 600; } .wk li { display: inline-flex; align-items: center; gap: 8px; min-width: 0; overflow-wrap: anywhere; }
.wk .pg-s { flex: none; width: 24px; height: 24px; border-radius: 8px; }
.gh { margin: -6px 0 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; } .gh a { color: inherit; }
.calm .wf-card__h h2 > a { color: inherit; text-decoration: none; } .calm .wf-card__h h2 > a:hover { text-decoration: underline; }
@media (max-width: 760px) { .wkp { grid-template-columns: minmax(0, 1fr); } .wkp .pg-f { max-width: 220px; } }
/* Projects: a line for each, with what is off under its name */
.pcl { display: inline-flex; align-items: center; gap: 8px; max-width: 100%; text-decoration: none; }
.pcl::after { content: ""; flex: none; width: 7px; height: 7px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.pct td { padding-block: 16px; vertical-align: middle; font-size: 14.5px; line-height: 20px; overflow-wrap: anywhere; }
.pct td:first-child { max-width: 300px; }
.pct .wf-ptag { flex: 0 1 auto; min-width: 0; min-height: 24px; height: auto; padding: 2px 9px; font-size: 13px; white-space: normal; overflow-wrap: anywhere; }
.pct .pcx, .pct .pcw { display: block; margin-top: 4px; font-size: 12.5px; line-height: 17px; }
.pct .pcx { color: var(--tone-ink); }
.pct .pcx--idle, .pct .pcw { color: var(--ink-muted); }
.pcg { color: var(--ink); text-decoration: none; }
.pcg:hover { text-decoration: underline; }
.pcm { display: inline-flex; }
.pcn { color: var(--ink-muted); }
.pcy { margin-left: 0; text-decoration: none; }
.pcd { color: var(--tone-ink); }
#p-wpc-soon .wf-ptag { max-width: 150px; height: auto; min-height: 20px; white-space: normal; overflow-wrap: anywhere; text-align: left; }
.wf-card:has(> .pct) { container: projects / inline-size; }
@container projects (max-width: 640px) { .pct td, .pct th { padding-inline: 6px; } .pct td:first-child { min-width: 136px; } }
@container projects (max-width: 460px) {
  .pct :is(th, td):nth-child(2) { display: none; }
  .pct th { white-space: normal; }
  .pct td:first-child { min-width: 96px; max-width: 42cqw; }
}
@media (max-width: 760px) {
  #p-wpc-soon .wf-ptag { max-width: 96px; }
  #p-wpc-soon .cl small { display: grid; justify-items: end; gap: 3px; }
}
.bz { display: grid; margin: 0; padding: 0; list-style: none; }
.bz li + li { border-top: 1px solid var(--line); }
.bz a:not(.btn) { display: grid; grid-template-columns: minmax(0, 1.5fr) minmax(0, 1fr) 40px; gap: 16px; align-items: center; padding: 10px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.bz small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.bz b { text-align: right; }
.bz svg { display: block; }
.bz-t { fill: var(--surface-3); }
.bz-f { fill: var(--running); }
.bz-f--wait { fill: var(--attention); }
.bz-f--bad { fill: var(--failed); }
.bz-f--ok { fill: var(--ok); }
.bz-f--you { fill: var(--parked); }
.knw { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.knw li { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; overflow-wrap: anywhere; align-content: start; padding: 18px 20px; border-radius: 18px; background: var(--parked-tint); }
.kn-q { color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.knw p { margin: 0; font-size: 17px; line-height: 24px; font-weight: 700; }
.knw small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.knw .tk__acts { margin-top: 10px; }
.bz-n { min-width: 0; overflow-wrap: anywhere; }
@media (max-width: 760px) {
  .bz a:not(.btn) { grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) 34px; gap: 12px; }
  .knw { grid-template-columns: minmax(0, 1fr); }
}
.skls { container: skills / inline-size; margin: 0; padding: 0; list-style: none; }
.skl { display: grid; grid-template-columns: minmax(0, 1fr) 100px minmax(0, 156px); gap: 18px; align-items: center; margin: 0 -14px; padding: 12px 14px; border-radius: 14px; color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.skl:hover { background: var(--surface-2); }
.skl--on.skl--on { background: var(--running-tint); }
.skl b { font-size: 15px; line-height: 21px; overflow-wrap: anywhere; }
.skl span > small { display: block; overflow-wrap: anywhere; }
.skl small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.skl-b { color: var(--ink-muted); text-align: right; overflow-wrap: anywhere; }
.skt { display: flex; flex-wrap: wrap; gap: 4px; }
.skt i { width: 9px; height: 9px; border-radius: 50%; background: var(--running); }
@container skills (max-width: 600px) { .skl { grid-template-columns: minmax(0, 1fr) auto minmax(0, 116px); gap: 4px 12px; } }
@container skills (max-width: 460px) {
  .skl { grid-template-columns: minmax(0, 1fr) auto; }
  .skl-b { display: none; }
}
.calm .wf-props dd { overflow-wrap: anywhere; }  /* a list of skills has no space to break at but its commas */
.sp-n { display: flex; flex-wrap: wrap; gap: 4px 34px; margin: 0 0 18px; color: var(--ink-muted); font-size: 14.5px; line-height: 30px; }
.sp-n + .sp-up { margin: -6px 0 16px; }
.sp-n b { color: var(--ink); font-size: 26px; font-weight: 800; letter-spacing: -.01em; }
@media (max-width: 988px) {
  .sp-n { gap: 0 22px; }
  .sp-n b { font-size: 21px; }
}
.nq--own.nq--own { grid-template-columns: minmax(0, 1fr); gap: 10px; }
.nq--own > .tln__h { margin: 0; padding: 4px 12px 0; font-size: 16px; }
.rq .rq-3 h3:not(:first-child) { margin-top: 18px; }
@media (max-width: 988px) {
  .nq--own .rq-3.rq-3, .nq--own .rq-5.rq-5, .nq--own .rq-6.rq-6 { display: block; }
}
.nq--none.nq--none, .nq--list.nq--list { grid-template-columns: minmax(0, 1fr); }
.nq--none { padding: 14px 18px; border-radius: 22px; background: var(--surface); }
.nq--none .tln__h { font-size: 14.5px; }
.nq--none .tln__h small { margin-left: 8px; color: var(--ink-muted); font-size: 13px; font-weight: 450; }
.nq--list .qu ul { grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); }
.nq > .rq { scroll-margin-top: 90px; }
.qu > .cl-more, .qu-p { margin: 2px 10px 4px; }
.qu-n { display: grid; gap: 8px; padding: 4px 10px 0; }
.qu-n:empty { display: none; }
.qu-n p { margin: 0; font-size: 12.5px; line-height: 17px; }
.qi-b { margin: -4px 0 8px 40px; }
.qi-1 .qi-b .btn { margin: 0; }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
.flt .chip:not(.chip--on) { background: var(--surface); }
.flt .seg { max-width: 100%; overflow-x: auto; scrollbar-width: none; }
.flt-s { display: none; }
.rq-q a { color: inherit; text-decoration: none; }
.rq-q a:hover { text-decoration: underline; }
.tln__h h2 { margin: 0; color: inherit; font: inherit; }
.flt-w.flt-w { grid-template-columns: minmax(0, 1fr); }
.flt-q { margin: 0; }
.lns { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.lns > .tln--all { grid-column: 1 / -1; }
.tln--all ul { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.wf--aside .lns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.tln { position: relative; display: grid; gap: 8px; align-content: start; min-width: 0; }
.tln__b { display: grid; gap: 8px; align-content: start; min-width: 0; }
.tln ul { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
.tln small { color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.tln__x { display: none; }
.tln li { min-width: 0; border-radius: 14px; background: var(--surface-2); }
.tc-c { display: grid; gap: 7px; padding: 12px; border-radius: 14px; color: var(--ink); text-decoration: none; }
.tc-c:hover { background: var(--surface-3); }
.tc-c--open { box-shadow: inset 0 0 0 2px var(--ink); }
.tc-c b { font-size: 13.5px; line-height: 19px; font-weight: 650; overflow-wrap: anywhere; }
.tc-c .wf-ptag { background: var(--surface); }
.tc-c .mk { width: 18px; height: 18px; }
.tc__t { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.tln .tc__n { color: var(--running-ink); }
.tln .tc__n--late { color: var(--attention-ink); }
.tc__a { padding: 0 12px 12px; }
.tc__a .tk__acts { margin: 0; }
.tln--flat { margin-top: 18px; padding-top: 16px; border-top: 1px solid var(--line); }
.tln--flat ul { grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.gtg { display: inline-flex; align-items: center; gap: 5px; min-width: 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; }
.gtg .ic { flex: none; }
.tcp { display: block; width: 100%; }
.tcp__b { fill: var(--surface-3); }
.tcp__f { fill: var(--running); }
.hb { display: grid; gap: 12px; margin: 0; padding: 0; list-style: none; }
.hb li { display: grid; grid-template-columns: 74px minmax(0, 1fr) 28px; gap: 12px; align-items: center; font-size: 14px; }
.hb a { color: var(--ink); text-decoration: none; }
.hb a:hover { text-decoration: underline; }
.hb .wf-ptag { justify-self: start; max-width: 100%; overflow: hidden; }
.hb svg { display: block; width: 100%; }
.hb rect { fill: var(--ok); }
.hb b { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
.hb--wide li { grid-template-columns: 170px minmax(0, 1fr) 24px; }
.hb .hb-s { fill: var(--tone); }
.sp--down { grid-auto-flow: row; gap: 10px; }
.sp--down .sp__s { grid-template-columns: 32px minmax(0, 1fr) auto; gap: 0 12px; align-items: center; justify-items: start; text-align: left; padding: 0; }
.sp--down .sp__s i { margin: 0; }
.sp--down .sp__s + .sp__s::before { top: -12px; left: 15px; right: auto; width: 2px; height: 14px; }
@media (max-width: 1180px) {
  .lns { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}
@media (max-width: 988px) {
  .flt .seg { width: 100%; box-sizing: border-box; }
  .wf--aside .lns { grid-template-columns: minmax(0, 1fr); }
  .lns { grid-template-columns: minmax(0, 1fr); gap: 14px; }
  .tln__h { padding-right: 24px; }
  .nq .tln__h, .nq--none .tln__h { padding-right: 0; }
  .tln__x { position: absolute; top: 0; left: 0; right: 0; height: 20px; display: flex; align-items: center; justify-content: flex-end; color: var(--ink-muted); cursor: pointer; }
  .tln__x input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
  .tln__x:focus-within { outline: 2px solid var(--focus); outline-offset: 4px; border-radius: 6px; }
  .tln:has(.tln__x input:checked) .tln__x .ic { transform: rotate(180deg); }
  .tln:not(:has(.tln__x input:checked)) .tln__b { display: none; }
  .tln--flat { margin-top: 14px; padding-top: 14px; }
  .tln--flat .tln__x { top: 14px; }
  .hb--wide li { grid-template-columns: 116px minmax(0, 1fr) 20px; }
}
@media (max-width: 760px) {  /* where the bar over the page has no search of its own */
  .flt-s { display: flex; flex: 1 1 100%; max-width: none; margin: 0; }
}
@media (max-width: 988px) {  /* a finger needs more than the words are high; nothing moves for it */
  .calm .wf-help, .calm .link, .calm .cl-more, .calm .rq-h a { position: relative; }
  .calm .wf-help::before { content: ""; position: absolute; inset: -8px; }
  .calm .link::before, .calm .cl-more::before, .calm .rq-h a::before { content: ""; position: absolute; inset: -5px 0; }
}
.nxt { display: flex; align-items: center; gap: 12px; padding: 8px 10px 8px 14px; border-radius: 999px; background: var(--surface); }
.nxt input { flex: 1; min-width: 0; padding: 8px 0; border: 0; background: none; color: var(--ink); font: inherit; font-size: 15px; }
.nxt input::placeholder { color: var(--ink-muted); opacity: 1; }
.nxt:focus-within { box-shadow: 0 0 0 2px var(--ink); }
.nxt input:focus { outline: none; }
.nxt .btn { flex: none; }
.nxt-c { display: none; flex-wrap: wrap; gap: 8px; margin: 10px 14px 0; }
.nxt-w:focus-within .nxt-c, .nxt-c:hover { display: flex; }  /* what to start from, while a person is in the line */
.nxt-c .chip { background: var(--surface); color: var(--ink); text-decoration: none; }
.calm .fl { padding: 14px 16px 10px; }
.calm .fl__s { padding: 10px 14px 24px; }
.calm .fl__s b { font-size: 26px; line-height: 32px; }
.calm .fl > .fl__h, .calm .fl > .wf-sys__l { margin: 10px 14px 4px; }
.calm .wk-chart { max-height: 150px; }
.rq-do::first-letter { text-transform: uppercase; }
.calm .wk-chart--days { max-height: 48px; }  /* the days alone, with no bar over them */
.calm .wf-cols--even > .wf-stack > [data-panel]:not(:empty) { display: grid; }
.calm .wk__tot { margin: 0; }
.hm-none { padding: 18px 24px; }
.wf-tip__b .keyrow { display: flex; flex-wrap: wrap; gap: 4px 14px; margin: 8px 0 0; }
.pn { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 16px; margin: 0; padding: 0; list-style: none; }
.pn li { position: relative; display: grid; gap: 8px; align-content: start; min-width: 0; }
.pn__f { position: relative; display: flex; align-items: center; justify-content: center; aspect-ratio: 8 / 5; overflow: hidden; border-radius: 12px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line); color: var(--ink-muted); }
.pn__f img { width: 100%; height: 100%; object-fit: cover; object-position: top; }
.pn__p { position: absolute; inset: 0; width: 400%; height: 400%; border: 0; transform: scale(.25); transform-origin: 0 0; pointer-events: none; background: var(--surface); }
.pn__f::after { content: ""; position: absolute; inset: 0; border-radius: 12px; box-shadow: inset 0 0 0 1px var(--line); }
.pn__n { color: var(--ink); font-size: 13.5px; line-height: 18px; font-weight: 600; text-decoration: none; overflow-wrap: anywhere; }
a.pn__n::after { content: ""; position: absolute; inset: 0; border-radius: 12px; }
a.pn__n:hover { text-decoration: underline; }
.pn small { display: block; font-size: 12px; line-height: 16px; font-weight: 500; }
.pn--gone .pn__f { background: none; box-shadow: none; }
.pn--gone .pn__f::after { box-shadow: none; border: 1.5px dashed var(--line-strong); }
.pn--gone .pn__n { color: var(--ink-muted); font-weight: 500; }
.wf-cols--even:has(> .wf-stack:first-child):not(:has(> .wf-stack:first-child > :not([data-panel]:empty))), .wf-cols--even:has(> .wf-stack:last-child):not(:has(> .wf-stack:last-child > :not([data-panel]:empty))) { grid-template-columns: minmax(0, 1fr); }  /* one of the two is not there: the other has the row */
.wf-cols--even > .wf-stack:not(:has(> :not([data-panel]:empty))) { display: none; }
.wf-cols--even:has(> .wf-stack):not(:has(> :not(.wf-stack), > .wf-stack > :not([data-panel]:empty))) { display: none; }  /* two stacks and nothing in either: no row, and no gap for one. A row of anything else, such as a form's fields, stays */
@media (max-width: 988px) {
  .nxt { padding: 6px 6px 6px 16px; }
  .nxt > :first-child { display: none; }
  .pn { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 14px 12px; }
  .pn li:nth-child(n + 4), #p-whc-tips .cl { display: none; }
  .pn__n { font-size: 12px; line-height: 16px; }
  .calm .fl__row { grid-template-columns: repeat(3, minmax(0, 1fr)); row-gap: 8px; }
  .calm .fl__s { padding-inline: 10px 6px; }
  .calm .fl__l { min-height: 36px; font-size: 12.5px; line-height: 17px; }
}
.rq-at { display: inline-flex; align-items: center; gap: 6px; padding: 1px 9px; border-radius: 999px; background: var(--surface-2); color: var(--ink); font-size: 13px; line-height: 20px; font-weight: 600; }
.rq .diff { margin: 0; }
.rq code, .rq .code { white-space: normal; overflow-wrap: anywhere; }
.rq .ny__q, .rq dd, .rq-q { overflow-wrap: anywhere; }
.rq .ny__q p { display: block; overflow: visible; }  /* a drafted answer is read whole before it is sent */
.pv.pv { padding: 26px 28px; overflow-wrap: anywhere; }
.pv h2 { margin: 0 0 16px; font-size: 21px; line-height: 27px; font-weight: 800; text-wrap: balance; }
.pv--pay { box-shadow: inset 0 0 0 2px var(--ink); }
.pv--stop { box-shadow: inset 0 0 0 2px var(--failed); }
.pv--set { box-shadow: inset 0 0 0 1px var(--line-strong); }
.pv-b { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 18px; }
.pv-b small { margin-left: auto; color: var(--ink-muted); font-size: 13px; }
.pv-v { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: -4px 0 16px; color: var(--ink-muted); }
.pv-v i { padding: 4px 11px; border-radius: var(--radius-pill); background: var(--surface-2); font-size: 13.5px; line-height: 19px; font-style: normal; font-variant-numeric: tabular-nums; }
.pv-v .pv-to { background: var(--ok-tint); color: var(--ok-ink); font-weight: 650; }
.pv-on { margin: -10px 0 16px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
.pv .nt-s { margin: 0; }
.pv-b .btn { height: auto; min-height: 38px; padding-top: 8px; padding-bottom: 8px; white-space: normal; }
.pv-b small b { font-weight: 450; font-variant-numeric: tabular-nums; }
.pv-d { margin-top: 12px; }
.pv-d > summary { display: inline-block; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; text-decoration: underline; text-underline-offset: 2px; cursor: pointer; list-style: none; }
.pv-d > summary::-webkit-details-marker { display: none; }
.pv-all { display: grid; grid-template-columns: minmax(0, 1fr); gap: 10px; margin-top: 12px; padding-top: 14px; border-top: 1px solid var(--line); }
.nt .field + .field { margin-top: 16px; }
.nt-w .textarea { width: 100%; font-size: 15px; line-height: 23px; }
.nt-t.nt-t { width: 100%; min-height: 0; font-size: 16px; line-height: 23px; font-weight: 650; }
.nt-w--big .textarea { font-size: 18px; line-height: 27px; }
.nt-r { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin: 12px 0; }
.nt-r:last-child { margin-bottom: 0; }
.nt-m { display: grid; grid-template-columns: minmax(0, auto) 90px; gap: 10px; align-items: center; color: var(--ink-muted); font-size: 13.5px; }
.nt-p { position: relative; display: inline-flex; align-items: center; gap: 8px; min-height: 34px; padding: 0 12px 0 6px; border-radius: 17px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink-muted); font-size: 13.5px; text-decoration: none; }
.nt-p--t.nt-p--t { padding-left: 12px; }
.nt-p > select { position: absolute; inset: 0; width: 100%; opacity: 0; cursor: pointer; }
.nt-p:has(select:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.nt-p > :not(select) { min-width: 0; overflow-wrap: anywhere; }
.nt-p > span:not([class]) { padding-block: 7px; }
.nt-p--t > input { width: auto; height: 30px; padding: 0; border: 0; background: none; color: inherit; font: inherit; }
.nt-foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 18px; padding: 14px 18px 14px 24px; border-radius: 22px; background: var(--surface); }
.nt-foot > span { display: flex; flex-wrap: wrap; gap: 8px; }
@media (min-width: 761px) and (min-height: 600px) {  /* its buttons stay in sight, and what has the focus is never under them; a phone has them at the page's end */
  .nt-foot { position: sticky; bottom: 12px; z-index: 2; box-shadow: 0 0 0 1px var(--line), 0 -10px 24px -12px var(--line-strong); }
  html:has(.nt-foot) { scroll-padding-bottom: 170px; }
}
.nt-foot .field__check { display: flex; align-items: center; gap: 8px; margin: 0; font-size: 14.5px; }
.nt-f { color: var(--ink-muted); font-size: 14px; }
.sm-l { margin: 0; padding: 0; list-style: none; }  /* tasks that look the same (#1698): what became of each, and what to do instead */
.sm-l li { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 12px; align-items: center; padding: 11px 0; font-size: 14.5px; line-height: 20px; }
.sm-l li + li { border-top: 1px solid var(--line); }
.sm-l a:not(.btn) { color: var(--ink); text-decoration: underline; }
.sm-l:has(> .tk--asked) > li:not(.tk--asked), .sm-l:has(> .tk--asked) + .wf-sys__l { display: none; }  /* beside the preview of one, the others step aside */
.sm-l > .tk--asked { outline: none; }  /* it stands alone then, and needs no ring */
.sm-l small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.ew-k { display: grid; gap: 32px; }
.ew-k--2 { grid-template-columns: repeat(2, minmax(0, 1fr)); }  /* two columns in one card: what was tried, and what pi gets now */
.nt-pics { display: flex; flex-wrap: wrap; gap: 12px; margin: 12px 0 4px; padding: 0; list-style: none; }
.nt-pics li { position: relative; display: grid; gap: 6px; width: 176px; align-content: start; color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.nt-pics a { display: block; border-radius: 12px; overflow: hidden; box-shadow: 0 0 0 1px var(--line); }
.nt-pics img { display: block; width: 100%; height: 88px; object-fit: cover; background: var(--surface-3); }
.nt-say { width: 100%; min-width: 0; padding: 2px 0 4px; border: 0; border-bottom: 1px solid var(--line-strong); border-radius: 0; background: none; color: var(--ink); font: inherit; font-size: 13.5px; line-height: 19px; }
.nt-x { position: absolute; right: 6px; top: 6px; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; border: 0; border-radius: 50%; background: var(--surface); color: var(--ink); box-shadow: 0 0 0 1px var(--line); cursor: pointer; }
.nt-add button { display: grid; justify-items: center; align-content: center; gap: 4px; height: 88px; border: 1.5px dashed var(--line-strong); border-radius: 12px; background: none; color: var(--ink-muted); font: inherit; cursor: pointer; }
.nt-add button:hover, .nt-over .nt-add button { border-color: var(--ink-muted); background: var(--surface-3); }
.nt-add b { color: var(--ink); font-size: 13.5px; }
.nt-pics .nt-add:only-child { width: auto; }
.nt-gone { display: grid; place-items: center; align-self: stretch; width: 100%; height: 88px; background: var(--surface-3); color: var(--ink-muted); font-size: 13px; }
.nt-add:only-child button { display: inline-flex; align-items: center; gap: 8px; height: 34px; padding: 0 14px 0 10px; border-radius: 999px; }
.sets { margin: 0; padding: 0; list-style: none; }
.sets > li + li { border-top: 1px solid var(--line); }
.sets :is(a.sets-a, summary) { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; cursor: pointer; list-style: none; }
.sets summary::-webkit-details-marker { display: none; }
.sets :is(a.sets-a, summary)::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets details[open] > summary::after { margin-top: -6px; transform: rotate(135deg); }
.sets :is(a.sets-a, summary, .sets-s) > span:first-child { flex: none; max-width: 60%; }
.sets :is(a.sets-a, summary, .sets-s) :is(b, small) { min-width: 0; text-align: right; overflow-wrap: anywhere; }
.sets b { font-weight: 650; }
.sets small { color: var(--ink-muted); font-size: 13.5px; }
.sets :is(a.sets-a, summary):hover > span:first-child { text-decoration: underline; text-underline-offset: 3px; }
.sets-s { display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; font-size: 14px; line-height: 20px; }
.sets-b { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; overflow-wrap: anywhere; padding: 2px 0 14px; font-size: 13.5px; line-height: 19px; }
.sets-b :is(.input, .select, .wf-box) { width: 100%; min-width: 0; }
.sets-b p { margin: 0; color: var(--ink-muted); }
.ord { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 30px; align-items: center; margin: 4px 0 18px; padding: 16px; border-radius: 18px; background: var(--surface-2); list-style: none; }
.ord li { position: relative; display: grid; gap: 8px; }
.ord li:not(:last-child)::after { content: ""; position: absolute; right: -21px; top: 50%; width: 9px; height: 9px; margin-top: -5px; border: solid var(--ink-muted); border-width: 1.8px 1.8px 0 0; transform: rotate(45deg); }
.ord span { display: grid; align-content: start; gap: 2px; padding: 9px 12px; border-radius: 12px; background: var(--surface); font-size: 12.5px; line-height: 17px; box-shadow: 0 0 0 1px var(--line); overflow-wrap: anywhere; }
.ord b { font-size: 13px; }
.ord .ord-e span { background: none; box-shadow: none; padding: 0; color: var(--ink-muted); }
.ord-e b { color: var(--ink); font-size: 16px; line-height: 21px; }
.ord-e.ord-e--late span { color: var(--failed-ink); font-weight: 650; }
.gtk { margin: 0 0 14px; padding: 0; list-style: none; }
.gtk > li + li { border-top: 1px solid var(--line); }
.gtk-r { display: grid; grid-template-columns: 28px minmax(0, 1fr) 44px 104px; gap: 14px; align-items: center; padding: 12px 0; }
.gtk-n { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 50%; background: var(--surface-3); font-size: 13px; font-weight: 700; }
.gtk-t { min-width: 0; font-size: 15px; line-height: 21px; overflow-wrap: anywhere; }
.gtk-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.gtk-p { color: var(--ink-muted); font-size: 13.5px; }
.gtk-b { display: flex; gap: 4px; justify-content: flex-end; }
.gtk > li { position: relative; }
.gtk-b { align-self: start; padding: 4px 36px 0 0; }
.gtk-b > *, .gtk-d > summary { display: inline-flex; align-items: center; justify-content: center; width: 32px; height: 32px; border: 0; border-radius: 50%; background: none; color: var(--ink); cursor: pointer; }
.gtk-b > :hover, .gtk-d > summary:hover { background: var(--surface-3); }
.gtk-b :disabled { color: var(--ink-faint); cursor: default; }
.gtk-up { transform: rotate(180deg); }
.gtk-d > summary { position: absolute; right: 0; top: 16px; list-style: none; }
.gtk-d > summary::-webkit-details-marker { display: none; }
.gtk-d[open] > summary { background: var(--surface-3); }
.gtk-e { display: grid; gap: 14px; padding: 4px 0 18px 42px; }
.gtk-e .nt-r { margin: 6px 0 0; }
.gtk > li > .wf-sys__l { margin: 0 0 12px 42px; }
.nt-along { display: grid; gap: 10px; margin-top: 14px; }
.nt .wf-card > .stt { margin: 0 0 14px; }
.calm > [data-panel]:not(:has(> :not(template))) { display: none; }  /* a live panel with nothing to say takes no room */
@media (max-width: 760px) {  /* what a finger presses on New task */
  .nt .gl-pick .chip { height: 36px; padding: 0 14px; }
  .nt button.link, .nt .sets-b .link { display: inline-flex; align-items: center; min-height: 36px; }
  .gtk-b > *, .gtk-d > summary { width: 40px; height: 40px; }
  .gtk-b { padding-right: 44px; }
  .gtk-e .btn--sm { min-height: 38px; }
  .gtk-e .field__check { min-width: 44px; min-height: 36px; }
}
@media (max-width: 988px) {
  .nt-foot { padding: 14px 16px; }
  .nt-foot > span { width: 100%; }
  .ew-k--2 { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .sm-l li { grid-template-columns: 28px minmax(0, 1fr); }
  .sm-l .btn { grid-column: 2; justify-self: start; }
  .nt-pics li { width: calc(50% - 6px); }
  .nt-say { font-size: 16px; line-height: 22px; }
  .nt-x { width: 32px; height: 32px; }
  .nt-add small { display: none; }
  .nt-add:only-child button { height: 40px; }
  .nt-foot .btn--primary { flex: 1 1 100%; order: -1; }
  .ord { grid-auto-flow: row; grid-auto-columns: auto; grid-template-columns: minmax(0, 1fr); gap: 22px; }
  .ord li { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
  .ord li:not(:last-child)::after { right: 50%; top: auto; bottom: -15px; transform: rotate(135deg); }
  .gtk-r { grid-template-columns: 28px minmax(0, 1fr) auto; }
  .gtk-p { display: none; }
  .gtk-e { padding-left: 0; }
}
/* ============ a project's Settings: its sections, a council's ladder, its marks and its votes (WorkProjectSettingsCalm, WorkProjectCouncilCalm, WorkCouncilCalm) ============ */
.setl--2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 36px; }
.calm .setl .setr { padding: 11px 0; }
.setl--2 .setr:nth-child(2) { border-top: 0; }
.snp { display: grid; grid-template-columns: 178px minmax(0, 1fr); gap: 18px; align-items: start; }
.snp__r { display: grid; grid-template-columns: minmax(0, 1fr); gap: 18px; min-width: 0; }
.sn { display: grid; gap: 2px; padding: 10px; border-radius: 22px; background: var(--surface); }
.sn a { display: flex; align-items: center; gap: 6px; padding: 9px 12px; border-radius: 12px; color: var(--ink-muted); font-size: 14px; line-height: 20px; font-weight: 600; text-decoration: none; }
.sn a[aria-current] { background: var(--surface-2); color: var(--ink); }
.sn .sn__b { color: var(--ink); }
.lad { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; margin: 0; padding: 0; list-style: none; }
.lad li { display: grid; }
.ld { position: relative; display: grid; gap: 4px; align-content: start; padding: 14px 16px; border-radius: 16px; box-shadow: inset 0 0 0 1px var(--line); font-size: 15px; line-height: 21px; }
.ld b { display: flex; align-items: center; gap: 6px; }
.ld small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ld > input { position: absolute; inset: 0; margin: 0; opacity: 0; cursor: pointer; }
.ld--on, .ld:has(input:checked) { box-shadow: inset 0 0 0 2px var(--ink); background: var(--surface-2); }
.ld--off { background: var(--surface-2); box-shadow: none; }
.ld--off b { color: var(--ink-muted); }
.ld:has(input:focus-visible) { outline: 2px solid var(--focus); outline-offset: 2px; }
.ten { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 6px; }
.ten i { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border-radius: 9px; }
.ten--o { background: var(--ok); color: var(--on-ok); }
.ten--x { background: var(--failed-tint); color: var(--failed-ink); }
.ten--n { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.cv { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 190px), 1fr)); gap: 14px; margin: 0; padding: 0; list-style: none; }
.cv li { min-width: 0; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); overflow-wrap: anywhere; }
.cv .cv--on { background: var(--parked-tint); }
.cv h3 { margin: 0 0 8px; font-size: 16px; line-height: 22px; }
.cv small { color: var(--ink-muted); font-size: 12.5px; line-height: 17px; }
.cv h3 small { display: block; font-weight: 450; }
.cv p { margin: 0 0 10px; font-size: 14.5px; line-height: 21px; }
.cv .cv-r { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.cv-r span { color: var(--ink-muted); }
.cl a > small, .cl summary > small { max-width: 52%; min-width: 0; overflow-wrap: anywhere; }  /* a long value wraps, and never leaves the line's name one letter wide */
.ask1__w > span { min-width: 0; overflow-wrap: anywhere; }
.ask1__w > span .code { white-space: normal; }
@media (max-width: 988px) {
  .setl--2 .setr:nth-child(2) { border-top: 1px solid var(--line); }
  .setl--2, .snp, .lad { grid-template-columns: minmax(0, 1fr); }
  .snp, .snp__r { gap: 12px; }
  .sn { padding: 0; background: none; }
  .sn .sn__s { display: none; }
  .sn .sn__b { padding: 4px 0; }
  .lad { gap: 8px; }
  .ld { padding: 11px 14px; }
  .ten { gap: 5px; }
  .ten i { width: 26px; height: 26px; }
}
/* A page's settings as lines: its name, its value, an arrow. Only a list's own lines: New task's open in place (.sets-b). */
.sets > li + li { border-top: 1px solid var(--line); }
.sets > li > :is(a, div) { position: relative; display: flex; align-items: baseline; justify-content: space-between; gap: 16px; padding: 9px 20px 9px 0; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.sets > li > a::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
.sets > li > :is(a, div) > span:first-child { flex: none; max-width: 60%; }
.sets > li > :is(a, div) > :is(b, small) { text-align: right; }
.sets > li > a:hover > span:first-child { text-decoration: underline; text-underline-offset: 3px; }
@media (max-width: 760px) {
  .sets > li > :is(a, div) { padding-block: 6px; }
}
/* ============ Automations: what starts what, and an event checked (WorkFlowsMapCalm, WorkEventCheckCalm) ============ */
.fm, .fm ul { margin: 0; padding: 0; list-style: none; }
.fm-g { padding: 14px 0 10px; }
.fm-g + .fm-g { border-top: 1px solid var(--line); }
.fm-g h3 { margin: 0 0 6px; font-size: 14.5px; line-height: 20px; overflow-wrap: anywhere; }
.fm-g h3 small { margin-left: 8px; color: var(--ink-muted); font-weight: 450; font-size: 13px; }
.fm-g li > a { display: grid; grid-template-columns: 200px 170px 170px 150px minmax(110px, 1fr); gap: 34px; align-items: center; padding: 5px 0; border-radius: 12px; color: var(--ink); text-decoration: none; }
.fm-g li > a:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.fm-r { grid-column: 5; }
.fm-r svg { display: block; }
.fm-r small { display: block; margin-top: 4px; color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fm-n { position: relative; display: block; padding: 7px 13px; border-radius: 12px; background: var(--surface-2); font-size: 14px; line-height: 19px; overflow-wrap: anywhere; }
.fm-n b { font-weight: 600; }
.fm-n small { display: block; color: var(--ink-muted); font-size: 12.5px; line-height: 16px; }
.fm-n + .fm-n::before { content: ""; position: absolute; left: -28px; top: 50%; width: 20px; border-top: 2px solid var(--line-strong); }
.fm-n + .fm-n::after { content: ""; position: absolute; left: -15px; top: 50%; width: 7px; height: 7px; margin-top: -3.5px; border: solid var(--ink-muted); border-width: 1.8px 1.8px 0 0; transform: rotate(45deg); }
.fm-n--k { background: var(--running-tint); }
.fm-n--bad { background: var(--failed-tint); }
.fm-n--off { background: none; color: var(--ink-muted); box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.fm-o { display: grid; gap: 14px; margin: 8px 0 14px; padding: 18px 20px; border-radius: 18px; background: var(--surface-2); scroll-margin-top: 90px; }
.fm-o h4 { margin: 0; overflow-wrap: anywhere; }
.fm-o h4 small { margin-left: 8px; color: var(--ink-muted); font-weight: 450; font-size: 13px; }
.cl .fm-o a.btn { align-items: center; gap: 7px; padding: 0 13px; font-size: 13px; }  /* its buttons keep a button's size inside a list of lines */
.cl .fm-o a.btn--ghost { padding: 0 10px; color: var(--ink-muted); }
.cl--act .tk__acts { flex: none; }
.cl--act.cl--say .tk__acts a.btn { flex: none; min-width: 0; margin-left: 0; padding: 0 13px; }  /* two buttons of one line stand side by side */
.opn__b > .cl:first-child > li:first-child { border-top: 0; }  /* the opened part has its own line above it */
@media (max-width: 988px) { .cl--act.cl--say .tk__acts { margin-left: 30px; } }
@media (max-width: 1279px) {
  .fm-g li > a { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 6px 34px; padding: 9px 0; }
  .fm-r { grid-column: 1 / -1; }
}
@media (max-width: 760px) {
  .fm-g li > a { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px 26px; }
  .fm-n + .fm-n::before { left: -22px; width: 14px; }
  .fm-n:nth-child(3)::before, .fm-n:nth-child(3)::after { display: none; }
}
.rn { margin: 0; padding: 0; list-style: none; }
.rn li + li { border-top: 1px solid var(--line); }
.rn a { display: grid; grid-template-columns: 26px minmax(0, 1fr) 150px 84px; gap: 14px; align-items: center; padding: 11px 0; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.rn .ic, .rn .mk { justify-self: center; }
.rn-t { min-width: 0; }
.rn-t .wf-ptag { margin-right: 8px; }
.rn-t b { font-weight: 650; }
.rn-t small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rn-c { font-size: 13.5px; }
.rn-a { color: var(--ink-muted); font-size: 13px; text-align: right; }
.rch { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 30px; margin: 2px 0 0; padding: 0; list-style: none; }
.rch li { position: relative; }
.rch a { display: grid; gap: 4px; height: 100%; padding: 14px 16px; border-radius: 16px; background: var(--running-tint); color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.rch b { font-size: 26px; line-height: 30px; font-weight: 800; }
.rch small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.rch li:not(:last-child)::after { content: "+"; position: absolute; right: -21px; top: 50%; margin-top: -12px; color: var(--ink-muted); font-size: 18px; line-height: 24px; font-weight: 700; }
.rch li:nth-last-child(2)::after { content: "−"; }
.rch .rch--no a { background: var(--surface-3); }
.rch--4 li:not(:last-child)::after, .rch--4 li:nth-last-child(2)::after { content: "›"; font-size: 22px; }
.kn-w { margin: 0 0 10px; color: var(--ink-muted); font-size: 14px; line-height: 20px; }
@media (max-width: 760px) {
  .rn a { grid-template-columns: 26px minmax(0, 1fr) auto; }
  .rn-c { display: none; }
  .rch { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
  .rch li::after { display: none; }
}
.nt--ev { grid-template-columns: minmax(0, 1fr) minmax(0, 1.25fr); }
.ev-f { display: grid; gap: 14px; }
.ev-f .field { margin: 0; }
.ev-f .select, .ev-f .input { width: 100%; }
.ev-f textarea[rows="1"] { min-height: 44px; }
.ck { display: grid; gap: 12px; margin: 14px 0 6px; padding: 0; list-style: none; }
.ck li { display: grid; grid-template-columns: 28px minmax(0, 1fr); gap: 12px; font-size: 15px; line-height: 21px; overflow-wrap: anywhere; }
.ck i { display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; border-radius: 50%; background: var(--ok); color: var(--surface); }
.ck small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.ck .ck--no i { background: var(--failed); }
.ck .ck--to i { background: var(--surface-3); color: var(--ink-muted); }
@media (max-width: 760px) {
  .nt--ev { grid-template-columns: minmax(0, 1fr); }
  .nt--ev .nt-l { display: contents; }
  #p-wecc-form { order: 1; }
  #p-wecc-then { order: 2; }
  #p-wecc-never { order: 3; }
  #p-wecc-others { order: 4; }
}
/* What pi may merge: a line a class, with its newest ten as marks. */
.mrg { margin: 0; padding: 0; list-style: none; }
.mrg li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr) 160px; gap: 24px; align-items: center; padding: 16px 0; }
.mrg li:first-child { padding-top: 2px; }
.mrg li + li { border-top: 1px solid var(--line); }
.mrg-n b, .mrg-s b { display: block; font-size: 15px; line-height: 21px; }
.mrg small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mrg--ok .mrg-s b { color: var(--ok); }
.mrg-b { justify-self: end; }
.mrd { display: flex; gap: 5px; margin: 7px 0 5px; }
.mrd i { width: 22px; height: 10px; border-radius: 4px; }
.mrd-ok { background: var(--ok); }
.mrd-no { background: var(--failed); }
.mrd-to { box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.mrg-d.mrg-d a { grid-template-columns: 26px minmax(0, 1fr) auto; }
.mrf { display: flex; flex-wrap: wrap; gap: 8px; margin: 0 0 4px; }
.mrf span { padding: 5px 12px; border-radius: 999px; background: var(--surface-2); font-size: 14px; line-height: 20px; }
@media (max-width: 760px) {
  .mrg li { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .mrg-b { justify-self: start; }
}
/* What became of an automation's runs, as one bar (issue #1710, from gen_work33) */
.bc { display: flex; gap: 6px; }
.bc a { display: grid; grid-template-columns: auto 1fr; gap: 8px 7px; align-items: baseline; min-width: 92px; color: var(--ink); font-size: 14px; line-height: 20px; text-decoration: none; }
.bc svg { grid-column: 1 / -1; display: block; }
.bc b { font-size: 20px; line-height: 24px; }
.bc span { color: var(--ink-muted); }
.bc--ok { flex: 24; }
.bc--you { flex: 3; }
.bc--bad { flex: 3; }
.bc--no { flex: 3; }
.bc--run { flex: 3; }
.bc--ok rect { fill: var(--ok); }
.bc--you rect { fill: var(--parked); }
.bc--bad rect { fill: var(--failed); }
.bc--run rect { fill: var(--running); }
.bc--no rect { fill: color-mix(in srgb, var(--ink) 22%, var(--surface)); }
.bc .bc-1 { flex: 1; }  /* a part as wide as its share, in twelfths */
.bc .bc-2 { flex: 2; }
.bc .bc-3 { flex: 3; }
.bc .bc-4 { flex: 4; }
.bc .bc-5 { flex: 5; }
.bc .bc-6 { flex: 6; }
.bc .bc-7 { flex: 7; }
.bc .bc-8 { flex: 8; }
.bc .bc-9 { flex: 9; }
.bc .bc-10 { flex: 10; }
.bc .bc-11 { flex: 11; }
.bc .bc-12 { flex: 12; }
.rn-p { margin: 12px 0 0; color: var(--ink-muted); font-size: 14px; }
.wf-card__h .rn-p { margin: 0; }
.rn-p b { color: var(--ink); }
@media (max-width: 760px) {
  .bc { flex-wrap: wrap; }
  .bc a { min-width: 0; flex: 1 1 28%; }
  .bc .bc--ok { flex: 1 1 100%; }
}
/* issue #1710: Automations, one list with its pools and its week */
#p-wac-list .flt--in { margin-bottom: 8px; }
.flt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px 18px; }
#p-wac-list .flt .chip:not(.chip--on) { background: var(--surface); }
.au { display: grid; margin: 0; padding: 0; list-style: none; }
.au .au-p { gap: 6px; font-size: 13.5px; line-height: 18px; }
.au-p b { font-weight: 600; }
.au-p small { font-size: 12.5px; line-height: 16px; }
.au > li { display: grid; grid-template-columns: 44px minmax(0, 1fr) 76px 170px 104px; gap: 16px; align-items: center; padding: 10px 0; border-top: 1px solid var(--line); }
.au > li:first-child { border-top: 0; }
.au > li > a, .au-o > summary { display: grid; color: var(--ink); font-size: 14.5px; line-height: 20px; text-decoration: none; }
.au small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.au .wf-ptag { justify-self: start; }
.wf-swb { display: inline-flex; padding: 0; border: 0; background: none; cursor: pointer; }
.dt { display: inline-flex; gap: 5px; justify-content: flex-end; }
.dt i { width: 10px; height: 10px; border-radius: 50%; background: var(--ok); }
.dt--you.dt--you { background: var(--parked); }
.dt--bad.dt--bad { background: var(--failed); border-radius: 2px; }
.dt--no.dt--no { background: none; box-shadow: inset 0 0 0 1px var(--line); }
.pw { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; }
.pw li { display: grid; grid-template-columns: minmax(0, 1fr) repeat(7, 30px); gap: 6px; align-items: center; justify-items: center; font-size: 14px; line-height: 20px; }
.pw li > span { justify-self: start; font-weight: 600; }
.pw small { color: var(--ink-muted); font-size: 12px; }
.pw i { display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; }
.pw--r { background: var(--ok); }
.pw--w { box-shadow: inset 0 0 0 2px var(--running); }
.pw--x { color: var(--failed-ink); background: var(--failed-tint); }
.pw__q { color: var(--ink-muted); }
.pw__q > span { font-weight: 500 !important; }
.pw--n { width: 5px !important; height: 5px !important; background: var(--line); }
.sayit { display: grid; gap: 10px; justify-items: start; }
.sayit input { box-sizing: border-box; width: 100%; padding: 13px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14.5px; }
@media (max-width: 760px) {
  .flt .seg { width: 100%; box-sizing: border-box; }
  .flt .seg button { flex: 1 1 auto; padding: 0 6px; font-size: 12.5px; }
  .pw { gap: 6px; }
  #p-wac-list .au > li { padding-block: 7px; }
  .au > li { grid-template-columns: 44px minmax(0, 1fr) auto; gap: 8px 14px; }
  .au .au-p { grid-column: 2 / -1; grid-template-columns: auto 72px auto; gap: 8px; align-items: center; justify-content: start; }
  .au .dt { display: none; }
  .pw li { grid-template-columns: minmax(0, 1fr) repeat(7, 22px); gap: 4px; }
}
/* issue #1710: a week as seven small bars of 24 hours (hours.py) */
.hr-o { fill: color-mix(in srgb, var(--running) 30%, var(--surface)); }
.hr-q { fill: color-mix(in srgb, var(--ink) 20%, var(--surface)); }
.hr-l { display: block; }
.pw .hr-l { width: 26px; }
@media (max-width: 760px) {
  .pw .hr-l { width: 22px; }
}
/* issue #1710: the arrow of a line that opens something, on a list of automations */
.au > li > a, .au-o > summary { position: relative; }
.au.au > li > a, .au.au .au-o > summary { padding-right: 24px; }
.au > li > a::after, .au-o > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 7px; height: 7px; margin-top: -5px; border: solid var(--ink-faint); border-width: 1.6px 1.6px 0 0; transform: rotate(45deg); }
/* issue #1710: What they draw from, on a phone */
@media (max-width: 760px) {
  #p-wac-pools .pl a { padding-block: 9px; }
  #p-wac-pools .pl__m small { display: none; }
}
/* One automation (issue #1710): its models with what each merged, its weeks, its hours and its steps */
.mr__h { display: grid; align-items: center; gap: 18px; color: var(--ink); text-decoration: none; }
.mr--5 a, .mr--5 .mr__h { grid-template-columns: 20px minmax(0, 1.2fr) 130px minmax(0, 1.4fr) 120px; }
.mr__h { margin: 0 0 2px; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.mr__c { display: grid; grid-template-columns: minmax(0, 1fr) 92px; gap: 12px; align-items: center; }
.mr--3 .mr__c { grid-template-columns: minmax(0, 1fr) 88px; }
.mr__c b { font-size: 14px; }
.mr__p { text-align: right; }
.mr__h span:last-child { text-align: right; }
.mb__d { fill: var(--ok); }
.mb__d--no { fill: none; stroke: var(--line-strong); stroke-width: 1.5; }
@media (max-width: 760px) {
  .mr__h { display: none; }
  .mr--5 a { grid-template-columns: 20px minmax(0, 1fr) auto; gap: 3px 10px; }
  .mr--5 .mr__d { grid-column: 3; grid-row: 2; }
  .mr--5 .mr__d b + small { display: none; }
  .mr--5 a { padding: 8px 0; }
  .mr--3 .mr__c--out.mr__c--out { grid-template-columns: auto; justify-content: end; }
  .mr--3 .mr__c--out .mb { display: none; }
  .mr--5 .mr__c { grid-column: 2; grid-row: 2; grid-template-columns: auto auto; justify-content: start; gap: 6px; }
  .mr--5 .mr__c .mb { display: none; }
  .mr--5 .mr__c::before { content: attr(data-l); color: var(--ink-muted); font-size: 12.5px; }
  .mr__p { grid-row: 1; grid-column: 3; }
  .mr__c b small { display: inline; margin-left: 5px; }
}
/* One automation (issue #1710): its weeks */
.wkb { display: block; width: 100%; max-width: 300px; height: auto; }
.wkb rect { fill: var(--ok); }
.wkb text { font-size: 9px; font-weight: 700; fill: var(--ink); }
.wkb .d { font-weight: 500; fill: var(--ink-muted); }
/* When it may run: a week of hours (issue #1710) */
.hr ul { display: grid; gap: 3px; margin: 0; padding: 0; list-style: none; }
.hr li { display: grid; grid-template-columns: 52px minmax(0, 1fr); gap: 10px; align-items: center; }
.hr b { color: var(--ink-muted); font-size: 12.5px; line-height: 16px; font-weight: 500; font-variant-numeric: tabular-nums; }
.hr-on b { color: var(--ink); font-weight: 750; }
.hr svg { display: block; width: 100%; overflow: visible; }
.hr-a > span { display: flex; justify-content: space-between; }
.hr-a small { width: 0; color: var(--ink-muted); font-size: 12px; line-height: 16px; white-space: nowrap; }
.hr-a small:nth-child(n + 2) { text-indent: -14px; }
.hr-a small:last-child { text-indent: -34px; }
.hr-p { fill: color-mix(in srgb, var(--ink) 62%, var(--surface)); }
.hr-new { fill: none; stroke: var(--ink); stroke-width: 2; }
.hr-g { stroke: var(--surface); stroke-width: 1.5; }
.hr-now { stroke: var(--running); stroke-width: 2.5; }
.hr-u { fill: none; stroke: var(--ink-faint); stroke-dasharray: 4 4; }
.hr-m { stroke: var(--surface); stroke-width: 1.5; }
.hr-m--ok { fill: var(--ok); }
.hr-m--bad { fill: var(--failed); }
.hr-m--you { fill: var(--parked); }
.hr-m--now { fill: var(--running); }
.hr-m--no { fill: var(--ink-faint); }
.hr-m--plan { fill: var(--surface); stroke: var(--running); stroke-width: 2; }
.hr-m--was { stroke-dasharray: 2 2; fill: none; stroke: var(--ink); stroke-width: 1.5; }
.hr-k { display: flex; flex-wrap: wrap; gap: 4px 16px; margin: 12px 0 0; padding-left: 62px; color: var(--ink-muted); font-size: 12.5px; line-height: 18px; }
.hr-k span { display: inline-flex; align-items: center; gap: 6px; }
.hr-i { width: 18px; height: 11px; border-radius: 3px; background: color-mix(in srgb, var(--running) 30%, var(--surface)); }
.hr-i--q { background: color-mix(in srgb, var(--ink) 20%, var(--surface)); }
.hr-i--p { background: color-mix(in srgb, var(--ink) 62%, var(--surface)); }
.hr-i--u { background: none; box-shadow: inset 0 0 0 1px var(--ink-faint); }
.hr-i--new { background: none; box-shadow: inset 0 0 0 2px var(--ink); }
.hr-d { width: 9px; height: 9px; border-radius: 50%; background: var(--ok); }
.hr-d--bad { border-radius: 2px; background: var(--failed); }
.hr-d--you { background: var(--parked); }
.hr-d--now { background: var(--running); }
.hr-d--no { background: var(--ink-faint); }
.hr-d--plan { background: none; box-shadow: inset 0 0 0 2px var(--running); }
.wh { display: grid; grid-template-columns: minmax(0, 1.25fr) minmax(0, 1fr); gap: 40px; align-items: start; }
@media (max-width: 760px) {
  .wh { grid-template-columns: minmax(0, 1fr); gap: 16px; }
  .hr ul { gap: 1px; }
  .hr svg { height: 18px; }
  .hr li { grid-template-columns: 44px minmax(0, 1fr); gap: 8px; }
  .hr-k { padding-left: 0; }
  .pw .hr-l { width: 22px; }
}
/* A To do's steps (#1743): what to do, where, and the thing itself. The order is the step's own; what it lacks is not there. */
.do.do { display: grid; gap: 0; margin: 0; padding: 0; list-style: none; }
.do-s { display: grid; gap: 8px; min-width: 0; padding: 14px 0 16px 32px; border-top: 1px solid var(--line); }
.do-s:first-child { padding-top: 2px; border-top: 0; }
.do-s--no { padding-left: 0; }
.do .do-t { display: flex; gap: 12px; align-items: flex-start; margin: 0 0 0 -32px; font-size: 15.5px; line-height: 22px; }
.do .do-s--no .do-t { margin-left: 0; }
.do-t input { flex: none; width: 20px; height: 20px; margin: 1px 0 0; accent-color: var(--ink); }
.do-t b { min-width: 0; font-weight: 700; overflow-wrap: anywhere; }
.do .do-w { display: flex; flex-wrap: wrap; gap: 4px 8px; align-items: center; margin: -4px 0 0; color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.do .do-w .ic { flex: none; }
.do-w > span { min-width: 0; overflow-wrap: anywhere; }
.do-w .do-by { margin-left: auto; }
.do-w .do-w__p { display: none; }  /* the same place in a phone's words */
.do-c { display: grid; gap: 4px; min-width: 0; padding: 14px 16px 12px; border-radius: 14px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line); }
.do-c pre { min-width: 0; margin: 0; color: var(--ink); font: 13px/21px var(--font-mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.do-c pre span { display: block; padding-left: 4ch; text-indent: -4ch; }  /* a line that wraps goes on further in, so its second half is no line of its own */
.do-c .btn { justify-self: end; background: var(--surface); box-shadow: inset 0 0 0 1px var(--line-strong); }
.do-c--1 { grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 12px; padding: 8px 8px 8px 16px; }
.do-c--off { padding-bottom: 14px; }
.do-c--off b, .do-m dd b, .do-m p b { font-weight: 700; }
.do-c mark { padding: 1px 4px; border-radius: 5px; background: var(--parked-tint); color: var(--parked-ink); font-weight: 700; }
.do .do-f, .do .do-n { margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; overflow-wrap: anywhere; }
.do code { font: 12.5px/18px var(--font-mono); color: var(--ink); overflow-wrap: anywhere; }
.do .do-f--warn, .do .do-f--own { display: flex; gap: 8px; align-items: flex-start; color: var(--ink); }
.do .do-f--warn { font-weight: 600; }
.do-f--warn .ic, .do-f--own .ic { flex: none; margin-top: 2px; }
.do-f--warn .ic { color: var(--failed); }
.do .tk__acts { margin: 2px 0 0; }
.do .rq-ol { margin: 2px 0 0; }
.do-s--done .do-t b { color: var(--ink-muted); font-weight: 600; }
.do-s[aria-busy="true"] .do-t b { color: var(--ink-muted); }  /* a press on its way */
.do-p { margin: 0; padding-top: 12px; border-top: 1px solid var(--line); color: var(--ink-muted); font-size: 13.5px; line-height: 19px; }
.do-d > summary { color: var(--focus); font-size: 13.5px; line-height: 20px; font-weight: 600; cursor: pointer; list-style: none; }
.do-d > summary::-webkit-details-marker { display: none; }
.do-s:not(.do-s--done) .do-d[open] > summary { display: none; }  /* open it needs no words, but for one that is ticked, which can be closed again */
.do-b { display: grid; gap: 8px; min-width: 0; }
.do-s--done .do-b { margin-top: 8px; }
.do-m { display: grid; gap: 10px; min-width: 0; padding: 14px 16px; border-radius: 14px; background: var(--surface-2); box-shadow: inset 0 0 0 1px var(--line); font-size: 14.5px; line-height: 21px; }
.do-m dl { display: grid; gap: 2px; margin: 0; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
.do-m dl div { display: grid; grid-template-columns: 62px minmax(0, 1fr); gap: 10px; }
.do-m dt { color: var(--ink-muted); }
.do-m dd { margin: 0; font-weight: 600; overflow-wrap: anywhere; }
.do .do-m p { margin: 0; font-size: 14.5px; line-height: 21px; overflow-wrap: anywhere; }
.do-m .link { display: inline-flex; gap: 6px; align-items: center; font-size: 13.5px; overflow-wrap: anywhere; }
.do-m .btn { background: var(--surface); box-shadow: inset 0 0 0 1px var(--line-strong); }
.do-v { max-width: 340px; }
.do-rm { display: none; }
.do-rm .ny__s { margin-top: 8px; }
.rq h3.do-h { margin-top: 22px; }
.do-tr { display: grid; gap: 10px; margin: 0; padding: 0; list-style: none; font-size: 14.5px; line-height: 20px; }
.do-tr li { display: grid; grid-template-columns: 20px minmax(0, 1fr); gap: 10px; }
.do-tr .ic { margin-top: 2px; color: var(--ink-muted); }
.do-tr b { font-weight: 600; }
.do-tr small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.qi-1:has(> .qi--on) { border-radius: 14px; background: var(--surface); }
/* How a To do ends (#1872): one button right under the last step, the other answers beside the steps, and on a line that says what stopped pi the button that takes that away. */
.do-e { display: grid; gap: 4px; margin-top: 4px; padding: 16px 0 4px; border-top: 1px solid var(--line); } .do-p + .do-e, [data-todo-steps] + .do-e { margin-top: 14px; }
.do-e .do-e__h { margin: 0; font-size: 15.5px; line-height: 22px; font-weight: 750; } .do-e .do-e__w { margin: 0; color: var(--ink-muted); font-size: 13.5px; line-height: 20px; }
.do-e .tk__acts { margin-top: 10px; } .do-e .textarea { width: 100%; margin-top: 8px; } .do-e .do-v { margin-top: 8px; }
.do-e--now { padding: 16px 18px 18px; border: 0; border-radius: 16px; background: var(--parked-tint); } .do-e--now .do-e__w { color: var(--ink); } .do-p:has(+ .do-e--now), [data-todo-steps]:has(+ .do-e--now) > .do-p { border-top: 0; padding-top: 4px; }
.do-k > summary { list-style: none; } .do-k > summary::-webkit-details-marker { display: none; } .do-k[open] { order: -1; flex-basis: 100%; } .do-k[open] > summary { display: none; }
.rq-2 :is(a, button).op { justify-content: space-between; } .rq-2 :is(a, button).op .ic { flex: none; margin-top: 3px; color: var(--ink-muted); } .rq-2 :is(a, button).op .chip { margin-left: 8px; }
.rq-2 :is(a, button).op:hover { background: var(--surface-2); } a.op { color: var(--ink); text-decoration: none; }
.do-tr li:has(> :is(.btn, form)) { grid-template-columns: 20px minmax(0, 1fr) auto; align-items: center; } .do-tr li > .ic { align-self: start; } .do-tr .btn .ic { margin-top: 0; color: inherit; } .do-tr .chip { margin: 2px 0; } .do-tr b:has(+ .chip) { margin-right: 8px; }
@media (max-width: 560px) { .do-tr li:has(> :is(.btn, form)) { grid-template-columns: 20px minmax(0, 1fr); } .do-tr li > :is(.btn, form) { grid-column: 2; justify-self: start; margin-bottom: 4px; } .do-tr .chip { display: table; margin: 3px 0; } }
/* No to a To do (#1745): the row that opens the ways on, a site's tick beside the box for another, and a rule that shows once it is asked for. */
.ny__opt--to { color: var(--ink); text-decoration: none; }
.ny__opt--to:hover b { text-decoration: underline; text-underline-offset: 3px; }
.ny__opt .wf-tag { justify-self: start; }
.ny__opts:not(:has([value="_lookup"]:checked)) ~ .field[data-with="_lookup"], .ny__opts:not(:has([value="_self"]:checked)) ~ .field[data-with="_self"], .ny__opts:not(:has([value="_another"]:checked)) ~ .field[data-with="_another"], .ny__opts:not(:has([value="_leave"]:checked)) ~ .field[data-with="_leave"], .ny__opts:not(:has([value="_cannot"]:checked)) ~ .field[data-with="_cannot"] { display: none; }
.ny:has(.ak-keep input):not(:has(.ak-keep input:checked)) .field:has(> .td-rule) { display: none; }
.td-h { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 14px; } .td-h .field__check { display: inline-flex; gap: 8px; align-items: flex-start; font-size: 14.5px; font-weight: 600; } .td-n { min-width: 0; overflow-wrap: anywhere; } .td-h .field__check small { margin: 0 0 0 8px; color: var(--ink-muted); font-weight: 450; } .td-h .input { flex: 1 1 150px; min-width: 0; }
.cl--act > li > form + .wf-fold { margin-top: 8px; }  /* on a phone the row's button stands right above what opens under it */
button.op { width: 100%; border: 0; background: none; color: var(--ink); font: inherit; font-size: 15px; line-height: 21px; text-align: left; cursor: pointer; }
button.op.op--on { background: var(--parked-tint); }
.op > span:last-child { min-width: 0; }
.td-on { display: grid; justify-items: start; gap: 8px; margin: 14px 0 18px; } .td-on p { margin: 0; }
.pv .ops { grid-template-columns: minmax(0, 1fr); margin: 8px 0 16px; }
.rq .rq-1 h3 { margin-top: 16px; }
@media (max-width: 760px) {
  .rq--do .rq-3.rq-3 { display: block; order: 2; }  /* the steps come first, and then what you say about them */
  .rq--do .rq-2 { order: 3; }
  .do-w .do-w__d { display: none; }
  .do-w .do-w__p { display: inline; }
  .do-rm { display: block; margin-top: 14px; }
  .do-s--pc:not(.do-s--done):has(.do-d:not([open])) .do-t input { display: none; }  /* it waits for a computer, so there is nothing to tick here until its command is looked at */
  .do-s--pc:not(.do-s--done):has(.do-d:not([open])) { padding-left: 0; }  /* and then all of it stands at the side, not its name alone */
  .do .do-s--pc:not(.do-s--done):has(.do-d:not([open])) .do-t { margin-left: 0; }
}
/* ============ what a page is set up with, a choice of three, and runs on a line of time (#1721) ============ */
.su-p { display: flex; gap: 6px; margin: 4px 0 20px; }
.su-p i { flex: 1; height: 10px; border-radius: 5px; background: var(--surface-3); }
.su-p .su-ok { background: var(--ok); }
.su-p .su-now { background: var(--running); }
.su-n { display: flex; justify-content: space-between; align-items: center; gap: 24px; }
.su-n h3 { margin: 0 0 4px; font-size: 22px; line-height: 28px; font-weight: 800; }
.su-n p { margin: 0; max-width: 56ch; color: var(--ink-muted); font-size: 14.5px; line-height: 21px; }
.su-n .btn { flex: none; }
.su-k > summary.btn { align-items: center; padding: 0 14px; font-size: 13px; line-height: 30px; }  /* a way in that opens under its row, as the button it stands beside */
.su-k > summary.btn > .ic { margin-top: 0; }
.su-k[open] { flex: 1 0 100%; }
.su-k[open] > summary.btn { width: max-content; }
.su-k > .ways__b { padding: 14px 0 0; }
.cl--act li > form { flex: none; margin: 0; }
.su-v { display: flex; gap: 10px; }
.su-v .input { max-width: 220px; }
.opks { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.opk.opk { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 10px; height: 100%; align-content: start; padding: 16px; }
.opk-i { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 12px; background: var(--surface-2); }
.opk > span:nth-child(2) { grid-column: 1 / -1; grid-row: 2; }
.opk input { width: 18px; height: 18px; }
.opk--on.opk--on, .opk.opk:has(input:checked) { box-shadow: inset 0 0 0 2px var(--ink); }
.fr-y { display: flex; align-items: center; gap: 10px; margin: 18px 0 0; font-size: 14px; line-height: 20px; }
.fr-y .mk { flex: none; }
.hrl-c { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; margin-bottom: 14px; }
.hrl-c > span { margin-left: auto; }
.hrl { position: relative; }
.hrl .tl9-grid { inset: 0; width: 100%; }
.hrl-r { position: relative; padding: 8px 0; }
.hrl-r + .hrl-r { border-top: 1px solid var(--line); }
.hrl h3 { margin: 0 0 3px; font-size: 13px; line-height: 22px; }
.hrl h3 a { text-decoration: none; }
.hrl ul { margin: 0; padding: 0; list-style: none; }
.hrl li + li { margin-top: 3px; }
.hrl li svg { display: block; overflow: visible; }
.hrl-x { display: block; margin-top: 4px; overflow: visible; fill: var(--ink-muted); font-size: 12.5px; }
.hrl-x .hrl-now { fill: var(--ink); font-weight: 700; }
.hrl-b--ok { fill: var(--line-strong); }
.hrl-b--rv { fill: var(--review); }
.hrl .hrl-rv { margin-top: 9px; }
.hrl-b--run { fill: var(--running); }
.hrl-b--you { fill: var(--parked); }
.hrl-b--bad { fill: var(--failed); }
.hrl-b--ref { fill: var(--surface); stroke: var(--failed); stroke-width: 1.5; }
.hrl-b--held { fill: var(--attention); }
.hrl a { cursor: pointer; }
.hrl a:hover .hrl-b, .hrl a:focus-visible .hrl-b { stroke: var(--ink); stroke-width: 1.5; stroke-dasharray: none; }
.hrl .hrl-b--on { stroke: var(--ink); stroke-width: 2; stroke-dasharray: none; }
.hrl-m { margin-left: 10px; color: var(--ink-muted); font-size: 13px; font-weight: 400; }
.hrl h3 a.hrl-m { text-decoration: underline; text-underline-offset: 3px; }
.hrl-b--to { fill: var(--surface); stroke: var(--line-strong); stroke-dasharray: 4 3; }
.hrl-w { stroke: var(--parked); stroke-width: 2; stroke-dasharray: 3 4; }
.hrl-in, .hrl-t { font-size: 13px; fill: var(--ink); }
.hrl-in--run { fill: var(--on-running); font-weight: 600; }
.hrl-in--rv { fill: var(--on-review); }
.hrl-in--to { fill: var(--ink-muted); }
.hrl-in--bad { fill: var(--on-failed); }
.hrl-in--you { fill: var(--on-parked); }
.hrl-in--held { fill: var(--on-attention); }
.hrl-t { stroke: var(--surface); stroke-width: 4; paint-order: stroke; }
.hrl-t--you { fill: var(--parked-ink); font-weight: 650; }
.hrl-p { display: none; }
.hrl-k.hrl-k { width: 20px; height: 10px; border-radius: 4px; }
.hrl-k--ok { background: var(--line-strong); }
.hrl-k--rv { background: var(--review); }
.hrl-k--run { background: var(--running); }
.hrl-k--you { background: var(--parked); }
.hrl-k--bad { background: var(--failed); }
.hrl-k--ref { box-shadow: inset 0 0 0 1.5px var(--failed); }
.hrl-k--held { background: var(--attention); }
.hrl-k--to { box-shadow: inset 0 0 0 1px var(--line-strong); }
.sayit { display: grid; gap: 10px; justify-items: start; }
.sayit input { box-sizing: border-box; width: 100%; padding: 13px 16px; border: 1.5px solid var(--ink-faint); border-radius: 14px; background: var(--surface-2); color: var(--ink); font: inherit; font-size: 14.5px; }
.sl-k { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 18px; margin: 14px 0 0; color: var(--ink-muted); font-size: 12.5px; }
.sl-k span { display: inline-flex; align-items: center; gap: 8px; white-space: nowrap; }
.sl-k i { width: 16px; height: 10px; border-radius: 3px; }
.sl-k .sl-k4 { width: 2px; height: 14px; background: var(--ink); }
.tl9-grid { position: absolute; inset: 0 0 0 228px; width: calc(100% - 228px); height: 100%; }
.tl9-grid line { stroke: var(--line); }
.tl9-grid .tl9-now { stroke: var(--ink); stroke-width: 1.5; }
@media (max-width: 760px) {
  .su-n { display: grid; }
  .su-n .btn { justify-self: start; }
  .opks { grid-template-columns: minmax(0, 1fr); }
  .hrl-c > span { margin-left: 0; }
  .hrl-in, .hrl-far { display: none; }
  .hrl-p { display: inline; }
  .hrl-t { font-size: 12px; }
  .hrl-x text:nth-child(even) { display: none; }
}
/* what a list keeps behind its last line (#1719) */
.cl-d > summary { cursor: pointer; padding-top: 10px; list-style: none; text-decoration: underline; text-underline-offset: 3px; }
.cl-d > summary::-webkit-details-marker { display: none; }
.cl-d > .cl { margin-top: 8px; border-top: 1px solid var(--line); }
.rq-2 > h3:not(:first-child) { margin-top: 20px; }  /* what happens without an answer, under it (#1719) */
.rq-2 .banner + form { margin-top: 12px; }
.rq-3 .diff + .diff { margin-top: 10px; }  /* a change to several files (#1719) */
.cl a > .wf-ptag:has(> .rsum__name) { max-width: 42%; }

/* ============ main of a project (WorkAfterMergeCalm, #1719): its merges as a line in time, and a small table in a request ============ */
.mln { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); margin: 6px 0 0; padding: 0; list-style: none; }
.mln li { position: relative; display: grid; align-content: start; gap: 2px; min-width: 0; padding-right: 18px; font-size: 14px; line-height: 19px; overflow-wrap: anywhere; }
.mln li > i { position: relative; z-index: 1; display: grid; place-items: center; width: 34px; height: 34px; margin-bottom: 8px; border-radius: 50%; background: var(--surface-3); color: var(--ink-muted); }
.mln li:not(:last-child)::before { content: ""; position: absolute; top: 16px; left: 34px; right: 0; border-top: 2px solid var(--line-strong); }
.mln a { color: var(--ink); text-decoration: none; }
.mln a[href]:hover b { text-decoration: underline; }
.mln b { display: block; font-weight: 700; }
.mln a > span { display: block; }
.mln small { color: var(--ink-muted); font-size: 13px; line-height: 18px; }
.mln .mln--no > i { background: var(--surface-3); }
.mln .mln--ok > i { background: var(--ok); color: var(--surface); }
.mln .mln--bad > i { background: var(--failed); color: var(--surface); }
.mln--bad small { color: var(--failed); font-weight: 600; }
.mln .mln--to > i { background: none; box-shadow: inset 0 0 0 1.5px var(--line-strong); }
.mln .mln--bad:not(:last-child)::before, .mln .mln--bad ~ li:not(:last-child)::before { border-top-style: dashed; }
.rqt-w { margin-bottom: 10px; overflow-x: auto; }  /* a table wider than its place scrolls by itself, so the page never does */
.rqt-w:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
.rqt { width: 100%; border-collapse: collapse; font-size: 14px; line-height: 20px; }
.rqt th { padding: 0 12px 6px 0; color: var(--ink-muted); font-size: 13px; font-weight: 500; text-align: left; overflow-wrap: normal; }  /* a heading is our own word, so its column is as wide as it */
.rqt td { padding: 6px 12px 6px 0; border-top: 1px solid var(--line); vertical-align: top; overflow-wrap: anywhere; }
.rqt .badge { height: 20px; padding: 0; background: none; color: var(--ink); font-size: inherit; font-weight: inherit; }  /* a state has its mark and its word: a table has no colour but the marks of its projects */
.rqt .badge .ic { color: var(--ink-muted); }
.rqt-w .rqt th, .rqt-w .rqt td { min-width: 80px; overflow-wrap: break-word; }  /* a word stays whole: three columns fit a phone, and six scroll */
@media (max-width: 760px) {
  .mln { grid-auto-flow: row; }
  .mln li { grid-template-columns: 34px minmax(0, 1fr); gap: 0 12px; padding: 0 0 14px; }
  .mln li > i { grid-row: 1 / 3; margin: 0; }
  .mln li:not(:last-child)::before { top: 34px; bottom: 0; left: 16px; right: auto; border-top: 0; border-left: 2px solid var(--line-strong); }
  .mln .mln--bad:not(:last-child)::before, .mln .mln--bad ~ li:not(:last-child)::before { border-left-style: dashed; }
}

/* ---- a roadmap item, calm (#1720) ---- */
.rli, .chn { margin: 0; padding: 0; list-style: none; }
.rli { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; }
.rli li { display: grid; gap: 9px; padding: 14px 16px; border-radius: 16px; background: var(--surface-2); font-size: 14.5px; line-height: 20px; }
.rli span { display: flex; gap: 6px; min-height: 14px; }
.rli i { flex: 0 1 34px; height: 14px; border-radius: 5px; background: var(--line-strong); }
.rli .rli-on { background: var(--ink); }
.rli small { color: var(--ink-muted); font-size: 13px; }
.rli .rli-me { box-shadow: inset 0 0 0 2px var(--ink); background: none; }
.wf-card > .rli + * { margin-top: 16px; }
.chn { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 44px; }
.chn li { position: relative; display: grid; gap: 8px; align-content: center; }
.chn a { display: block; padding: 12px 16px; border-radius: 14px; box-shadow: inset 0 0 0 1px var(--line-strong); color: var(--ink); text-decoration: none; }
.chn a[href]:hover { background: var(--surface-2); }
.chn b { display: block; font-size: 14.5px; line-height: 20px; overflow-wrap: anywhere; }
.chn small { color: var(--ink-muted); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.chn .chn-me a { background: var(--ink); color: var(--surface); }
.chn .chn-me small { color: inherit; opacity: .8; }
.chn li + li::before { content: ""; position: absolute; left: -36px; top: 50%; width: 26px; border-top: 2px solid var(--line-strong); }
.chn li + li::after { content: ""; position: absolute; left: -16px; top: calc(50% - 4px); width: 8px; height: 8px; border: solid var(--line-strong); border-width: 2px 2px 0 0; transform: rotate(45deg); }
.ptd { display: flex; align-items: center; gap: 13px; margin: 0 0 10px; font-size: 14px; }
.ptd span { display: flex; gap: 5px; }
.ptd i { width: 26px; height: 10px; border-radius: 4px; background: var(--surface-3); }
.ptd .on { background: var(--ok); }
.ptd b { font-weight: 600; }
@media (max-width: 760px) {
  .rli { gap: 8px; }
  .rli li { padding: 11px 12px; }
  .rli span { gap: 3px; }
  .chn { grid-auto-flow: row; gap: 26px; }
  .chn li + li::before { left: 24px; top: -20px; width: 0; height: 14px; border-top: 0; border-left: 2px solid var(--line-strong); }
  .chn li + li::after { left: 21px; top: -15px; transform: rotate(135deg); }
  .ptd span { flex-shrink: 1; min-width: 0; }
  .ptd i { flex: 0 1 18px; width: 18px; }
}

/* ---- a roadmap update, calm (#1720) ---- */
.mvs { margin: 0; padding: 0; list-style: none; }
.mvs li + li { border-top: 1px solid var(--line); }
.mvs a { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; gap: 14px; align-items: center; padding: 12px 0; color: var(--ink); text-decoration: none; }
.mvs a[href]:hover b { text-decoration: underline; }
.mvs a > .ic, .mvs a > .mk { justify-self: center; }
.mvs a > .ic { color: var(--ink-muted); }
.mvs .mv--ok a > .ic { color: var(--ok); }
.mv-t b { display: block; font-size: 14.5px; line-height: 20px; overflow-wrap: anywhere; }
.mv-t small { color: var(--ink-muted); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.mv-w { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; color: var(--ink-muted); }
.mv-w i { padding: 4px 12px; border-radius: 999px; background: var(--surface-2); font-style: normal; font-size: 13.5px; line-height: 19px; }
.mv--ok .mv-to { background: var(--ok-tint); color: var(--ok-ink); font-weight: 650; }
.mv--you .mv-to { background: var(--parked-tint); color: var(--parked-ink); font-weight: 650; }
.mv--no .mv-w { text-decoration: line-through; }
#p-wruc-you .ask1 + .ask1 { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
@media (max-width: 760px) {
  .mvs a { grid-template-columns: 24px minmax(0, 1fr); }
  .mv-w { grid-column: 2; }
}

/* ---- a project's view, calm (#1720) ---- */
.vwl { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin: 0; padding: 0; list-style: none; }
.vws { display: grid; gap: 1px; align-content: start; height: 100%; padding: 12px; border-radius: 16px; background: var(--surface-2); color: var(--ink); font-size: 14px; line-height: 19px; text-decoration: none; }
.vws:hover b { text-decoration: underline; }
.vws svg { display: block; width: 100%; margin-bottom: 9px; border-radius: 10px; background: var(--surface); }
.vws rect { fill: var(--line-strong); rx: 2px; }
.vws b { overflow-wrap: anywhere; }
.vws small { color: var(--ink-muted); font-size: 13px; line-height: 18px; overflow-wrap: anywhere; }
.vws--on { box-shadow: inset 0 0 0 2px var(--ink); }
#p-wric-where .kn-w, #p-wric-cost .kn-w { margin: 16px 0 0; }
.kn-w b { color: var(--ink); }
/* Four in two rows on a phone, the open one among them: a fifth would take a row alone, and the head's All leads to every one. */
@media (max-width: 760px) {
  .vwl { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .vwl--more li:nth-child(5) { display: none; }
  .vws { padding: 10px; }
  .vws svg { height: 30px; margin-bottom: 7px; }
}
@media (max-width: 760px) { #p-wtlc-chart .seg, #p-wtlc-rest .seg { flex-wrap: wrap; border-radius: 18px; } }
/* What pays for the next job (#1751), the row WorkPlanUse draws: its plan, its credit, the next login, paid extra usage where it is on, wait. */
.pays { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 24px; margin: 2px 0 16px; padding: 0; list-style: none; } .pays li { position: relative; padding: 10px 12px; border-radius: 12px; background: var(--surface-2); font-size: 14px; line-height: 19px; } .pays li:not(:last-child)::after { content: ""; position: absolute; right: -16px; top: 50%; width: 7px; height: 7px; margin-top: -4px; border: solid var(--ink-faint); border-width: 1.5px 1.5px 0 0; transform: rotate(45deg); }
.pays b { display: block; font-weight: 600; } .pays small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 17px; } .pays time, .pays time > span { white-space: normal; } .pays--full b { color: var(--ink-muted); text-decoration: line-through; text-decoration-thickness: 1.5px; } .pays--now { box-shadow: inset 0 0 0 2px var(--running); }
.pays-5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
/* As rows where its own card is narrow, whatever the window: beside another card its words would break into letters. */
.wf-card:has(> .pays) { container: pays / inline-size; }
@container pays (max-width: 480px) { .pays, .pays-5 { grid-template-columns: minmax(0, 1fr); gap: 11px; } .pays li { display: flex; justify-content: space-between; gap: 10px; padding: 7px 12px; } .pays small { text-align: right; } .pays li:not(:last-child)::after { right: 50%; top: auto; bottom: -7px; width: 5px; height: 5px; transform: rotate(135deg); } }
/* How full each plan is (#1746): a limit as its provider said it, grey once it is old, and words for a provider that gives no number. */
.plu { display: grid; align-content: start; margin: 0; padding: 0; list-style: none; } .plu > li { padding: 14px 0; border-top: 1px solid var(--line); } .plu > li:first-child { padding-top: 2px; border-top: 0; } .plu > li:last-child { padding-bottom: 0; }
.plu-h { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; font-size: 15px; line-height: 21px; } .plu-h small, .plu-r { color: var(--ink-muted); font-size: 13px; line-height: 18px; font-weight: 450; }
.plu-l { display: grid; grid-template-columns: minmax(84px, 118px) minmax(40px, 1fr) minmax(96px, max-content) minmax(92px, max-content); align-items: center; gap: 0 14px; padding: 6px 0; font-size: 14px; line-height: 19px; } .plu-l .pbar { width: 100%; } .plu-n { min-width: 0; overflow-wrap: anywhere; } .plu-v { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; } .plu-v small { color: var(--ink-muted); font-weight: 450; font-size: 13px; } .plu-r { text-align: right; }
.plu-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 380px), 1fr)); gap: 26px 48px; }
.plu-q { margin: 4px 0 0; font-size: 14.5px; line-height: 21px; } .plu-a { display: inline-block; margin-top: 5px; font-size: 14px; } .pbar.tone-old .pbar__fill { fill: var(--ink-faint); } .lgc-s--say { color: var(--ink-muted); font-weight: 500; } .lgc .plu-l { padding: 7px 0; } .lgc-p .plu-t { white-space: nowrap; }
.plu-g { grid-column: 2 / -1; text-align: right; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
:is(.plu, .lgc) > li { container: plu / inline-size; }
@container plu (max-width: 430px) { .plu-l { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .plu-l .pbar { grid-column: 1 / -1; grid-row: 2; } .plu-r { grid-column: 1 / -1; text-align: left; } }  /* by its own tile: two or three plans side by side leave a line less room than a phone does */
@media (max-width: 760px) { .plu-2 { grid-template-columns: minmax(0, 1fr); gap: 0; } .plu-2 > .plu + .plu { margin-top: 14px; border-top: 1px solid var(--line); padding-top: 12px; } .plu-l { grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; } .plu-l .pbar { grid-column: 1 / -1; grid-row: 2; } .plu-r { grid-column: 1 / -1; text-align: left; } }
/* What a task was given (#1895): the box that takes words, pictures and any file, beside what happens with it, and the files of one. */
.gv { display: grid; grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 14px 32px; align-items: start; }
.gv-l, .gv-r { display: grid; gap: 12px; min-width: 0; align-content: start; }
.gv .wf-h3, .gv .tk__acts, .gv .nt-pics, .gv .textarea { margin: 0; }
.gv .textarea { width: 100%; box-sizing: border-box; }
.gv .nt-pics small { overflow-wrap: anywhere; }
.gv-f { display: grid; place-items: center; height: 88px; border-radius: 12px; background: var(--surface-2); box-shadow: 0 0 0 1px var(--line); color: var(--ink-muted); }
.gv-d { margin: 12px 0 0; padding: 0; list-style: none; }
.gv-d li { display: grid; grid-template-columns: 20px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14.5px; line-height: 20px; }
.gv-d b { overflow-wrap: anywhere; }
.gv-d small { display: block; color: var(--ink-muted); font-size: 13px; line-height: 18px; }
@media (max-width: 760px) { .gv { grid-template-columns: minmax(0, 1fr); } }
`;
