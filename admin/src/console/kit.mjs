import { parseSandboxOpenUrl } from "@edgehero/pi-dispatch/opener-protocol";
/**
 * The console's kit (issue #737): the Pulse design's components as pure functions, each returning a fragment built with
 * `html`, so a page says `ui.badge("failed", "Failed")` and gets the design's markup and class names, never its own copy
 * of them. Imported as `import * as ui from "./kit.mjs"`. The markup is the component cards' (Shell, Status, Actions,
 * CardsAndBanners, DataTable, FactsAndLevels, FieldsDiffCommand, since PR 3 TimelineAndWaitlists), pinned helper by helper in `admin/test/console-kit.test.mjs` against each
 * card's own sample.
 *
 * WHERE A HELPER'S LOOK LIVES. Most classes the kit writes are bundle.css's. A few are the console's own, for parts the
 * bundle has no rule for (it draws them in a card's own style block): a question's own forms and
 * quote (`parked-css.mjs` `QCARD_CSS`, served on the run page). The kit test holds every class a helper writes to one of
 * those stylesheets.
 *
 * THE RULES EVERY HELPER KEEPS.
 *   - Every value is escaped: it goes through `html`, which scrubs control bytes and escapes markup, and only a
 *     fragment `html` built passes through as markup. A helper never concatenates a string into markup.
 *   - The closed sets THROW on anything else: a status (`STATUS`, keyed by `words.mjs` `STATUS_KINDS`), an icon
 *     (`ICON_NAMES`, read out of the sprite), a button kind, a size, a column count, a tag. Those values come from code,
 *     never from a record, so an unknown one is a programming error and a page that names one fails its test instead
 *     of shipping a grey badge. Text (words, titles, names, run data) is free and escaped.
 *   - A status is an icon and a word, never colour alone: the tone class colours what the icon and the word say. No
 *     helper emits a Unicode symbol or an emoji; every mark is a sprite icon (`pulse-icons.mjs`).
 *   - No `style=`, no inline script, no `on*=` handler (the console's CSP forbids them). A level is drawn the way the
 *     cards draw it: SVG geometry attributes (`width="62.5%"`, `stroke-dasharray`), every number through `svgNum`, the
 *     one clamping formatter, so a NaN or a runaway value can never reach an attribute.
 *   - A link goes only where a console link may: a console path (`pageHref` builds one, with its query) or an in-page
 *     `#id`, the two forms `console-pages-harness.mjs` `assertOwnReferences` accepts; anything else, `javascript:`, a
 *     bare `?query` and an `https:` URL included, throws. A link OUT of the console (a run's issue, a reasons docs page)
 *     is `outLink`'s alone, which stamps the `rel` and `target` that rule asks of one. The kit test holds every link
 *     form the kit writes to that rule, so the two cannot drift apart.
 *   - An id the kit writes is never one the page frame or the browser script owns (`RESERVED_IDS`, the sprite's ids,
 *     the `i-`/`p-` families of icon and panel ids):
 *     a second `#main` or `#logout` would take the script's or the skip link's element.
 *   - A command in a copy box is an argument list, each argument quoted for a POSIX shell (and for zsh) unless it is
 *     plainly safe (`cmd`), so a value holding `;`, `$(...)` or a quote is copied as one argument, never as more shell.
 *   - A card is an `<article class="card">` or a `<div class="card">`, never the `section[data-panel]` the live script
 *     swaps: a panel element carries only its `id` and `data-panel`, and the card is drawn inside it.
 */
import { ANSWER_TEXT_MAX_BYTES } from "@edgehero/pi-dispatch/console-answer";
import { DEFER_TIME_MAX_MS } from "@edgehero/pi-dispatch/defer-reasons";
import { SCHEDULER_ID_MAX, SCHEDULER_JOB_PREFIX, cronRunOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { fillPath } from "./addresses.mjs";
import { html, isSafeHtml } from "./html.mjs";
import { ICON_NAMES, SPRITE } from "./pulse-icons.mjs";
import { STATUS_KINDS, docsHref, outcomeWord } from "../words.mjs";

const ICONS = new Set(ICON_NAMES);

/**
 * The ids the page frame draws and the browser script finds by name, which no kit helper may write: the shell's
 * (`shell.mjs`: `#main`, `#logout`, `#live-status`, the Parked count `#p-nav-parked`, since PR 2 of issue #737 the
 * live notes `#live-note`, the write flow's one `#confirm-slot` and the `#held-note` template the script clones into a
 * panel it keeps still, and since PR 3 the headline panel `#p-headline` in a page's title bar), the sign-in pages'
 * (`#login-form`, `#token`, `#notice`, which `signin.mjs` draws by hand with the kit's class names, since a kit helper
 * may not write them), and since PR 4 the runs search field `#q`
 * (`SEARCH_ID`), which the top bar's Search button opens and the script focuses. Hand-listed because the kit cannot
 * import the shell (the shell imports the kit), so the kit test pins it both ways: every id the frame draws outside a
 * page's panels and every id the script names in a `getElementById("...")` is refused (listed here, the sprite's, or
 * one of the families below), and each one listed here is still one of those.
 */
export const RESERVED_IDS = Object.freeze(["main", "logout", "fc-dock", "live-status", "p-nav-parked", "p-nav-projects", "p-nav-health", "p-headline", "live-note", "live-tell", "confirm-slot", "held-note", "login-form", "token", "notice", "code-form", "signin-code", "approve-form", "approve-wait", "q", "transcript"]);

/**
 * The runs search field's id (the WorkRunsCalm card's search pill): the top bar's Search button links to `/runs#q`
 * (`shell.mjs` `SEARCH_HREF`) and the browser script focuses the field it names. It is reserved (`RESERVED_IDS`), so no
 * other helper can write it, and `searchPill` is the one helper that may: the runs page's filter bar and the run-id 404
 * each draw one such field, the one the button and the script mean.
 */
export const SEARCH_ID = "q";

/**
 * The id families no kit helper may write: `i-` is the sprite's icons (`#i-run`), `p-` a page's panels
 * (`<section id="p-runs" data-panel>`, which `pages.mjs` draws and the live stream swaps by id), and `cf-`.
 */
const RESERVED_ID_RE = /^(?:i|p|cf)-/;

/** The sprite's own ids (`#hatch`, `#arrow` and every icon), read out of it, so a symbol added there is reserved here. */
const SPRITE_IDS = new Set(Array.from(String(SPRITE).matchAll(/\sid="([^"]+)"/g), (m) => m[1]));
const RESERVED = new Set([...RESERVED_IDS, ...SPRITE_IDS]);

/**
 * Each status kind's tone (the stylesheet's `.tone-*` class) and its icon, as the Status card draws them: completed is
 * `ok` with the check, awaiting input is `parked` with the question, cancelled is the idle tone with the stop square,
 * idle (held, queued, waiting) the clock. Keyed by `STATUS_KINDS` in its order; the test holds the two together.
 */
export const STATUS = Object.freeze({
  running: Object.freeze({ tone: "running", icon: "running" }),
  parked: Object.freeze({ tone: "parked", icon: "parked" }),
  failed: Object.freeze({ tone: "failed", icon: "failed" }),
  refused: Object.freeze({ tone: "refused", icon: "refused" }),
  attention: Object.freeze({ tone: "attention", icon: "attention" }),
  ok: Object.freeze({ tone: "ok", icon: "done" }),
  idle: Object.freeze({ tone: "idle", icon: "clock" }),
  cancelled: Object.freeze({ tone: "idle", icon: "cancel" }),
});

/** The tones, derived from `STATUS`: the stylesheet's seven `.tone-*` classes. */
export const TONES = Object.freeze([...new Set(Object.values(STATUS).map((s) => s.tone))]);

/** The button kinds (`.btn--<kind>`): the acts, then the sizes and the round icon button, which combine with an act. */
export const BTN_KINDS = Object.freeze(["primary", "answer", "paid", "danger", "confirm", "confirm-paid", "confirm-danger", "ghost", "sm", "lg", "round"]);

const ICON_CLASS = new Map([[undefined, "ic"], [null, "ic"], ["sm", "ic ic--sm"], ["lg", "ic ic--lg"]]);
const FACT_CLASS = new Map([[1, "facts facts--1"], [2, "facts"], [3, "facts facts--3"]]);
const TRI_CLASS = new Map([["up", "tri"], ["down", "tri tri--down"]]);
const ROW_CLASS = new Map([["attention", "row--attention"], ["failed", "row--failed"]]);
const INPUT_TYPES = new Set(["text", "password", "number", "search", "url", "email", "date"]);
/** A day as a date field holds one. */
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const BUTTON_TYPES = new Set(["button", "submit"]);
/** A table cell's flags, each the bundle's class, in the order a cell's `class` lists them. */
const CELL_FLAGS = Object.freeze({ id: "id", when: "when", tgt: "tgt", num: "num", act: "act", wide: "wide", hidePhone: "hide-phone" });
const CELL_KEYS = new Set([...Object.keys(CELL_FLAGS), "html"]);
const HEAD_KEYS = new Set(["label", "num", "hidePhone", "l", "mark"]);
/** The head of a table's status column (issue #1325), its first: each of its cells is a `mark`, and its word is a screen reader's. */
export const MARK_HEAD = Object.freeze({ mark: true });
const ROW_KEYS = new Set(["cells", "mark", "id", "group"]);
const CONTROL_KEYS = new Set(["required", "needed", "sendsEmpty", "disabled", "invalid", "describedBy"]);
/**
 * A console link: a path (one `/`, never `//host`, then printable ASCII with no backslash, which a browser reads as a
 * `/`, and no space; `pageHref` percent-encodes whatever a query holds) or an in-page `#id`, anchored at both ends.
 */
const HREF_RE = /^(?:\/(?!\/)[\x21-\x5b\x5d-\x7e]*|#[a-z][a-z0-9-]*)$/;
const ID_RE = /^[a-z][a-z0-9-]*$/;
/** A copy-box argument written as it is: nothing a POSIX shell reads as more than a word's letters (see `shellWord`). */
const SHELL_SAFE_RE = /^[A-Za-z0-9._/:@%+=-]+$/;
const GROUPED = new Intl.NumberFormat("en-US");
/** An action's name as the browser script posts it (`/api/act/<name>/preview`), held to the script's own check. */
const ACTION_RE = /^[a-z0-9-]{1,40}$/;
/** A hidden field's name: a key of the body the action reads (`jobId`, `queue`, `index`). */
const FIELD_NAME_RE = /^[A-Za-z][A-Za-z0-9_]*$/;
/**
 * How the browser script reads a hidden field (`script.mjs` `bodyOf`, its `data-type`): a turn limit (a whole number or
 * the word none, issue #1456), a whole number, a JSON value or a list of words. A field with no type is text.
 */
const FIELD_TYPES = new Set(["turns", "int", "json", "list"]);
/** A row's end with a look of its own (`rowPill`): its text, in a status's ink or the faint ink. */
const END_KEYS = new Set(["text", "status", "faint"]);

/** A status kind's entry, or a throw: the closed set of `STATUS_KINDS`. */
function statusOf(status, who) {
  if (typeof status !== "string" || !Object.hasOwn(STATUS, status)) {
    throw new RangeError(`kit.${who}: unknown status ${JSON.stringify(status)} (one of ${STATUS_KINDS.join(", ")})`);
  }
  return STATUS[status];
}

/** The tone class of a status kind, or null for none (`null`/`undefined` mean a neutral element). */
function toneOrNull(status, who) {
  return status === null || status === undefined ? null : `tone-${statusOf(status, who).tone}`;
}

/** A value of a closed map, or a throw. */
function pick(map, value, what, who) {
  if (!map.has(value)) throw new RangeError(`kit.${who}: unknown ${what} ${JSON.stringify(value)} (one of ${[...map.keys()].filter((k) => k !== undefined && k !== null).join(", ")})`);
  return map.get(value);
}

/** An id another element carries, as an `aria-describedby` names it: lower-case letters, digits and hyphens. */
function refOf(id, who) {
  if (typeof id !== "string" || !ID_RE.test(id)) throw new RangeError(`kit.${who}: an id is [a-z][a-z0-9-]*, not ${JSON.stringify(id)}`);
  return id;
}

/**
 * An element id the kit writes, or a throw: lower-case letters, digits and hyphens, so `#id` references stay simple,
 * and never a reserved one (`RESERVED_IDS`, the sprite's, an `i-` or `p-` id), so a page cannot hold two elements
 * the script or a reference would look for by the same name.
 */
function idOf(id, who) {
  refOf(id, who);
  if (RESERVED.has(id) || RESERVED_ID_RE.test(id)) throw new RangeError(`kit.${who}: ${JSON.stringify(id)} is an id the page frame, the sprite or a panel owns`);
  return id;
}

/** A console link the kit writes, or a throw (see the header). */
function hrefOf(href, who) {
  if (typeof href !== "string" || !HREF_RE.test(href)) throw new RangeError(`kit.${who}: a link is a console path or an in-page #id (a link out of the console is outLink's), not ${JSON.stringify(href)}`);
  return href;
}

/**
 * A link out of the console, or a throw. The one custom scheme is the canonical, fixed-field sandbox opener protocol.
 * Every web link must parse (`new URL`), be `http:` or `https:`, carry no user name and no
 * password (`https://github.com@evil.example/` opens evil.example), and be EXACTLY what the parser writes back for it,
 * byte for byte. That last rule is the one that makes the host a reader sees the host the browser opens: the parser
 * rewrites every spelling it reads as another, a numeric or shorthand IPv4 host (`https://127.1/`,
 * `https://2130706433/` and `https://0x7f.1/` are all 127.0.0.1), an IPv6 literal not in its shortest form, a default
 * or zero-padded port, an upper-case scheme or host, a backslash (read as `/`), a dot segment, a tab or a newline
 * (dropped), a space or a quote (escaped), a non-ASCII host (punycode), and it refuses a port past 65535. A pattern of
 * allowed characters, this rule's first version, passed every one of those numeric hosts.
 *
 * No pattern for the host on top: a canonical host can still be an odd name (`x..y`, `a'b`), but it is the name the
 * browser opens, so it misleads no one, and refusing it would throw on a page whose forge instance URL an operator
 * spelled that way. `forgeLinkOf` builds on `new URL(...).origin` (GitHub on its literal host) and `docsHref` on its
 * fixed root, each followed by a path of plain characters, so every link they return is its own canonical form and
 * passes (the kit test holds the two to each other).
 */
function outHrefOf(href, who) {
  let u = null;
  try {
    u = typeof href === "string" ? new URL(href) : null;
  } catch {
    u = null;
  }
  if (typeof href === "string" && href.startsWith("pi-dispatch-open:")) {
    try { parseSandboxOpenUrl(href); return href; } catch { throw new RangeError(`kit.${who}: an opener URL must be canonical and name an allowed verb, id and host`); }
  }
  const plain = u !== null && (u.protocol === "https:" || u.protocol === "http:") && u.username === "" && u.password === "" && u.href === href;
  if (!plain) throw new RangeError(`kit.${who}: a link out of the console is an http(s) URL with no user name, written as the browser writes it back, not ${JSON.stringify(href)}`);
  return href;
}

/**
 * One argument of a command as a shell reads it back: as written when it is plain, else in single quotes, inside
 * which a shell reads no character specially, with each `'` written `'\''` (close, an escaped quote, reopen). An empty
 * argument is `''`, so it is still one. Plain is `SHELL_SAFE_RE` with two exceptions, both quoted:
 *   - an argument that STARTS with `=`: zsh (the shell macOS opens by default) replaces `=name` with the path of the
 *     command `name` (its EQUALS option, on by default), and fails the whole line when there is none;
 *   - a FIRST word holding `=`: in a command's first position `NAME=value` is an assignment, so the shell would set a
 *     variable and run the next argument as the command.
 * Everywhere else `=` is a letter to every POSIX shell and to zsh (`--model=a/b` is one word as written).
 */
function shellWord(arg, first, who) {
  if (typeof arg !== "string") throw new TypeError(`kit.${who}: a command's argument is a string, not ${JSON.stringify(arg)}`);
  const plain = SHELL_SAFE_RE.test(arg) && !arg.startsWith("=") && !(first && arg.includes("="));
  return plain ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;
}

/** A whole count with the thousands separator ("85,577"), or a throw: a count that is not known is not drawn. */
function grouped(n, who) {
  if (!Number.isFinite(n)) throw new TypeError(`kit.${who}: a count is a finite number, not ${JSON.stringify(n)}`);
  return GROUPED.format(n);
}

/** Whether an optional part was given: null, undefined, false, "" and an empty list draw nothing. */
const given = (v) => v !== null && v !== undefined && v !== false && v !== "" && !(Array.isArray(v) && v.length === 0);

/** The `class` value of a list of names, the absent ones left out. */
const classes = (...names) => names.filter(Boolean).join(" ");

/**
 * `aria-describedby`, `aria-invalid` and the boolean attributes a form control shares; any other option throws. `needed` (issue #1470)
 * is `required` for a box that shows only while its row is picked: the script requires it then, since a browser will not send a form
 * over a required box nobody can see.
 */
function controlAttrs(rest, who) {
  for (const k of Object.keys(rest)) if (!CONTROL_KEYS.has(k)) throw new RangeError(`kit.${who}: unknown option ${JSON.stringify(k)}`);
  const { required = false, needed = false, sendsEmpty = false, disabled = false, invalid = false, describedBy = null } = rest;
  // A reference may name any element, a reserved one too (a sign-in field described by `#notice`), so it is checked
  // for its charset alone.
  const ids = describedBy === null ? [] : (Array.isArray(describedBy) ? describedBy : [describedBy]).map((d) => refOf(d, who));
  return html`${required ? html` required` : null}${needed ? html` data-needed` : null}${sendsEmpty ? html` data-sends-empty` : null}${disabled ? html` disabled` : null}${invalid ? html` aria-invalid="true"` : null}${ids.length > 0 ? html` aria-describedby="${ids.join(" ")}"` : null}`;
}

/**
 * THE ONE FORMATTER FOR AN SVG NUMBER: a finite number clamped to `[min, max]` and written with `digits` fixed decimals;
 * anything else (NaN, an infinity, a string, null) is `min`. Negative zero is written as zero.
 */
export function svgNum(value, min, max, digits = 1) {
  const v = Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;
  const s = v.toFixed(digits);
  return /^-0(?:\.0+)?$/.test(s) ? s.slice(1) : s;
}

/** `value` as a percentage of `max` (0 when either is not a finite number or `max` is not above 0), unclamped. */
function percentOf(value, max) {
  return Number.isFinite(value) && Number.isFinite(max) && max > 0 ? (value / max) * 100 : 0;
}

/** A level's status when none is given: the cap (100%) is failed, the soft hold attention, below it ok (the meter rule). */
function levelStatus(pct, hold) {
  if (pct >= 100) return "failed";
  return Number.isFinite(hold) && pct >= hold ? "attention" : "ok";
}

// ---- marks -------------------------------------------------------------------------------------------------------------

/** A sprite icon: `<svg class="ic"><use href="#i-NAME"></use></svg>`, hidden from assistive technology (`size`: sm, lg). */
export function icon(name, { size = null } = {}) {
  if (typeof name !== "string" || !ICONS.has(name)) throw new RangeError(`kit.icon: unknown icon ${JSON.stringify(name)}`);
  return html`<svg class="${pick(ICON_CLASS, size, "icon size", "icon")}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

/**
 * The status marks (the WorkShell card's, issue #1325): each its glyph or sprite icon and its word. THE SHAPE SAYS THE STATE and
 * colour only repeats it, at 3:1 or more on every ground of both themes (`console-contrast.test.mjs`), so a row is scanned
 * without being read; the word is its name to a screen reader and its tooltip. `ask` a question, `decide` an approval or a
 * merge, `todo` something only a person can do outside pi-dispatch (#1470), `fix` what broke or cannot start, `soon` what still works and ends soon (#1756), `ready`
 * done with nothing left for a person, `run` something at work beside a tile that waits for it. `person` is the word of one that
 * names its reader, for a reader who can do nothing about it: a viewer and an agent.
 */
export const MARKS = Object.freeze({
  ask: Object.freeze({ word: "Asks you", person: "Asks a person", glyph: "?" }),
  decide: Object.freeze({ word: "Yours to decide", person: "A person's to decide", glyph: "!" }),
  todo: Object.freeze({ word: "Yours to do", person: "A person's to do", icon: "box" }),
  fix: Object.freeze({ word: "Needs a fix", icon: "attention" }),
  soon: Object.freeze({ word: "Ends soon", icon: "clock" }),
  ready: Object.freeze({ word: "Ready", icon: "done" }),
  run: Object.freeze({ word: "Working", icon: "running" }),
});

/**
 * The status slot: one fixed place at the start of a row or a card's head, with at most one mark in it. `kind` null draws it
 * empty, which keeps the rows aligned and says that nothing there is the reader's: running, in line, or not known. `you` is whether
 * its reader may act on it, an operator (`Asks you`, else `Asks a person`), and `word` stands in for the mark's own where a page knows
 * better ("Decided"). `beside` is for a mark whose
 * words stand right beside it, where a screen reader would read the same thing twice. No other code writes one: a test
 * finds the class anywhere else in the console's source.
 */
export function mark(kind = null, { word = null, beside = false, you = true } = {}) {
  if (kind === null) return html`<span class="mk" aria-hidden="true"></span>`;
  if (typeof kind !== "string" || !Object.hasOwn(MARKS, kind)) throw new RangeError(`kit.mark: unknown mark ${JSON.stringify(kind)} (one of ${Object.keys(MARKS).join(", ")})`);
  const m = MARKS[kind];
  const said = given(word) ? word : you ? m.word : m.person ?? m.word;
  return html`<span class="mk mk--${kind}"${beside ? html` aria-hidden="true"` : html` role="img" aria-label="${said}" title="${said}"`}>${m.glyph ?? icon(m.icon, { size: "sm" })}</span>`;
}

/** A status badge: the status's icon (or `icon`) and the word, in its tone; `solid` fills it. */
export function badge(status, word, { solid = false, icon: glyph = null } = {}) {
  const s = statusOf(status, "badge");
  return html`<span class="${classes("badge", solid && "badge--solid", `tone-${s.tone}`)}">${icon(glyph ?? s.icon)}${word}</span>`;
}

/**
 * A run's outcome as a badge, in `words.mjs`'s word and status (`outcomeWord`): "Completed", "Refused", "Awaiting
 * input", "Cancelled", "Failed". An outcome this release does not know is shown as itself, as a failure, as the panel
 * always showed one; a missing one reads "unknown".
 */
export function outcomeBadge(outcome, reason = null) {
  const w = outcomeWord(outcome, reason);
  const word = w.known ? w.word.charAt(0).toUpperCase() + w.word.slice(1) : typeof outcome === "string" && outcome !== "" ? outcome : "unknown";
  return badge(w.status, word);
}

/**
 * A chip: a short fact on a pill, neutral or in a status's tone, with an optional icon. `title` is what the chip says
 * whole where it says it short (a roadmap's references, issue #1291).
 */
export function chip(text, { status = null, icon: glyph = null, title = null } = {}) {
  return html`<span class="${classes("chip", toneOrNull(status, "chip"))}"${given(title) ? html` title="${title}"` : null}>${glyph === null ? null : icon(glyph)}${text}</span>`;
}

/** The most chips a row of a list shows (issue #1325): a third makes a row of pills to be read one by one. */
export const ROW_CHIPS_MAX = 2;

/**
 * A row's chips, at most `ROW_CHIPS_MAX` of them: `items` is `[text, options]` for each (`chip`'s own), the one that matters most
 * first and an absent one null, and what comes after the second is said after them as plain words. So nothing a row says is
 * lost, and nothing is behind a "+3" somebody must open. A row that can hold more than two always goes through here; a test
 * counts the chips of every row of every golden.
 */
export function chips(items) {
  const all = (Array.isArray(items) ? items : []).filter((x) => x !== null && x !== undefined && x !== false);
  const rest = all.slice(ROW_CHIPS_MAX);
  return html`${all.slice(0, ROW_CHIPS_MAX).map(([text, opts]) => chip(text, opts))}${rest.length === 0 ? null : html`<span class="wf-rest">${rest.map(([text, opts], i) => html`${i > 0 ? " · " : null}${given(opts?.title) ? html`<span title="${opts.title}">${text}</span>` : text}`)}</span>`}`;
}

/**
 * A project tag: the project's name on a neutral pill. `title` is the name whole where a page's rules cut the tag to
 * its column (the timeline's row heads).
 */
export function ptag(project, { title = null } = {}) {
  return html`<span class="ptag"${given(title) ? html` title="${title}"` : null}>${project}</span>`;
}

/** A venue tag: the venue's name, outlined. */
export function vtag(venue) {
  return html`<span class="vtag">${venue}</span>`;
}

/**
 * The sidebar's badge (issue #1356, the WorkShell card's `wf-badge`): a count beside an item's label, grouped as every
 * count is, said to a screen reader by `label` ("4 need you") as `count` says its own: the sentence visually hidden
 * beside the number, which is `aria-hidden`. The card names the badge with an `aria-label` on its span, which a plain
 * `span` (ARIA's `generic` role) may not carry, so a screen reader can read the bare number or nothing.
 */
export function sideBadge(n, { label, more = false }) {
  if (!given(label)) throw new TypeError("kit.sideBadge: a badge is named");
  return html`<span class="wf-badge"><span aria-hidden="true">${grouped(n, "sideBadge")}${more ? "+" : ""}</span><span class="sr">${label}</span></span>`;
}

/**
 * A count bubble ("1,204"), neutral or in a status's tone. `label` is what a screen reader says for it ("1 waiting"):
 * visually hidden text (`.sr`) beside the number, which is then `aria-hidden` so it is not read twice. Not an
 * `aria-label`: a plain `span` is ARIA's `generic` role, which may not be named, so a screen reader can skip one.
 */

export function count(n, status = null, { label = null } = {}) {
  const cls = classes("count", toneOrNull(status, "count"));
  const shown = grouped(n, "count");
  return label === null ? html`<span class="${cls}">${shown}</span>` : html`<span class="${cls}"><span aria-hidden="true">${shown}</span><span class="sr">${label}</span></span>`;
}

/**
 * A status dot, drawn beside the word it marks, never alone (a colour is never the only cue). `label` gives it an
 * accessible name for a reader that does not see the word beside it, never a replacement for that word.
 */
export function dot(status, { label = null } = {}) {
  return html`<span class="dot tone-${statusOf(status, "dot").tone}"${label === null ? null : html` role="img" aria-label="${label}"`}></span>`;
}

/**
 * An icon tile: the status's icon (or `icon`) on its tint; `sm` is the small tile. `iconSm` draws the small icon in it,
 * as the overview's cards draw a waitlist's head (OverviewScreen, TimelineAndWaitlists); the ConfirmStates card's small
 * tile keeps the full-size icon, so the two are separate choices.
 */
export function tile(status, { icon: glyph = null, sm = false, iconSm = false } = {}) {
  const s = statusOf(status, "tile");
  return html`<span class="${classes("tile", sm && "tile--sm", `tone-${s.tone}`)}">${icon(glyph ?? s.icon, iconSm ? { size: "sm" } : {})}</span>`;
}

/** The most slot dots `slots` draws; past it the rest is a count. */
export const SLOTS_MAX = 32;

/** A count a mark draws one of per unit, or a throw: a whole number of 0 or more. */
function wholeOf(n, what, who) {
  if (!Number.isSafeInteger(n) || n < 0) throw new TypeError(`kit.${who}: ${what} is a whole count of 0 or more, not ${JSON.stringify(n)}`);
  return n;
}

/**
 * A host's slots as dots (the Status card's): filled blue for each running job (`sl--run`), a yellow ring for each slot
 * held by a job that is gone (`sl--hold`), an empty ring for each free one, in that order. An image, named by `label`
 * ("build3: 1 running, 1 held, 1 free"; by default the three counts), since the dots are drawn instead of the numbers.
 * At most `SLOTS_MAX` dots, then "+N" for the rest; the dots kept are the held ones first, then the running, then the
 * free, so a held slot, the one the overview calls out, is never the dot that is cut.
 */
export function slots({ run = 0, hold = 0, free = 0, label = null } = {}) {
  const [r, h, f] = [wholeOf(run, "run", "slots"), wholeOf(hold, "hold", "slots"), wholeOf(free, "free", "slots")];
  const held = Math.min(h, SLOTS_MAX);
  const running = Math.min(r, SLOTS_MAX - held);
  const open = Math.min(f, SLOTS_MAX - held - running);
  const more = r + h + f - held - running - open;
  const dots = (n, cls) => Array.from({ length: n }, () => html`<i class="${cls}"></i>`);
  const name = given(label) ? label : `${r} running, ${h} held, ${f} free`;
  return html`<span class="sls" role="img" aria-label="${name}">${dots(running, "sl sl--run")}${dots(held, "sl sl--hold")}${dots(open, "sl")}${more > 0 ? `+${grouped(more, "slots")}` : null}</span>`;
}

// ---- a calm page (#1675) ----------------------------------------------------------------------------------------------------

/** The one name of the list under a calm page that holds everything else a person can read or do there. */
export const REST_TITLE = "The rest of it";
/** What a line or a way starts with: a mark a page drew itself, or a sprite icon's name, drawn small. */
const lead = (glyph) => (glyph === null ? null : isSafeHtml(glyph) ? glyph : icon(glyph, { size: "sm" }));
/** The mark of something that goes well, for a line of a list: a tick on green. `word` is what it says to who does not see it. */
export const wellMark = (word = "Works") => html`<i class="gl-m gl-m--reached tone-ok" role="img" aria-label="${word}" title="${word}">${icon("done", { size: "sm" })}</i>`;
/** A line without `href` is an anchor without one: it opens nothing, and the stylesheet draws no arrow on it. */
const lineHref = (href, helper) => (href === null ? null : html` href="${hrefOf(href, helper)}"`);

/**
 * Lines that open, one under the other: `rows` of `{ mark, title, small, href, end, button }`, null rows left out. `mark` is a sprite icon's
 * name or a mark the page drew (`mark()`, `goalMark()`), `small` what stands at the right, `end` more after it, a picture of a value for
 * one, and `button` a `btn` or a form beside the line. `say` puts `small` under the title, for a sentence rather than a value. With `above` a
 * button's preview opens above the lines (`slotAnchor`), for a card that is one of many. Null for no line at all.
 */
/** The search on top of a page: a GET form, so it works with no script. `narrows` marks one that narrows its page as it is typed (issue #1706). */
export const searchForm = ({ action, placeholder, label, max, value = null, narrows = false, cls = null }) => html`<form class="${classes("wf-search", cls)}" action="${action}" method="get" role="search"${narrows ? html` data-narrow-by` : null}>${icon("search", { size: "sm" })}<input type="search" name="q" placeholder="${placeholder}" aria-label="${label}" maxlength="${max}"${value === null ? null : html` value="${value}"`}></form>`;

export function lineList(rows, { say = false, cls = null, above = false } = {}) {
  const shown = rows.filter((r) => r !== null && r !== undefined);
  if (shown.length === 0) return null;
  const acts = shown.some((r) => given(r.button));
  return html`<ul class="${classes("cl", acts && "cl--act", say && "cl--say", cls)}"${above ? html` data-slot-above` : null}>${shown.map(({ mark: glyph = null, title, small = null, href = null, end = null, button = null }) => {
    const words = given(small) ? html`<small>${small}</small>` : null;
    return html`<li><a${lineHref(href, "lineList")}>${lead(glyph)}<span>${title}${say ? words : null}</span>${say ? null : words}${end}</a>${button}</li>`;
  })}</ul>`;
}

/**
 * The ways on, for the card named `REST_TITLE`: `rows` of `{ icon, title, small, href }`, null rows left out. `small` is its value now, so many
 * a line is read and never opened. A row without `href` is a fact, or a way this reader does not have, and then `small` says why. One with a
 * `body` opens here, under its own line and over the whole width, at the id `id` where a link leads to it; `out` is an address elsewhere.
 * `live` is for a body with buttons and nothing a person types: open, it does not hold its panel's updates back (`script.mjs` `inUse`).
 */
export function ways(rows) {
  const shown = rows.filter((r) => r !== null && r !== undefined);
  if (shown.length === 0) return null;
  return html`<ul class="ways">${shown.map(({ icon: glyph, title, small = null, href = null, body = null, id = null, out = null, live = false }) => {
    const inner = html`${lead(glyph)}<span><b>${title}</b>${given(small) ? html`<small>${small}</small>` : null}</span>`;
    if (body !== null) return html`<li><details class="ways__d"${id === null ? null : html` id="${idOf(id, "ways")}"`}${live ? html` data-live-fold` : null}><summary>${inner}</summary><div class="ways__b">${body}</div></details></li>`;
    if (out !== null) return html`<li>${outLink({ href: out, label: inner })}</li>`;
    return html`<li>${href === null ? html`<div>${inner}</div>` : html`<a href="${hrefOf(href, "ways")}">${inner}</a>`}</li>`;
  })}</ul>`;
}

/**
 * What is set for the one thing a page is of, a line each: `{ name, value, strong, body, href, of, id, when, open }`. One with a `body` opens under itself to
 * change it, and what is typed there is sent with the form whether it is open or not; `of` is the field the browser script says the line of
 * (`data-set-of`). One with an `href` is set on another page, and one with neither is only told. `when` is a reading of the form that it belongs to.
 */
export function setLines(rows, { attrs = null } = {}) {
  const shown = rows.filter((r) => r !== null && r !== undefined);
  if (shown.length === 0) return null;
  return html`<ul class="sets"${attrs}>${shown.map(({ name, value, strong = false, body = null, href = null, of = null, id = null, when = null, open = false }) => {
    const said = strong ? html`<b data-set-now>${value}</b>` : html`<small data-set-now>${value}</small>`;
    const line = html`<span>${name}</span>${said}`;
    const held = body !== null ? html`<details${of === null ? null : html` data-set-of="${of}"`}${id === null ? null : html` id="${idOf(id, "setLines")}"`}${open ? html` open` : null}><summary>${line}</summary><div class="sets-b">${body}</div></details>`
      : href !== null ? html`<a class="sets-a" href="${hrefOf(href, "setLines")}">${line}</a>` : html`<div class="sets-s">${line}</div>`;
    return html`<li${when === null ? null : html` data-nt-when="${when}"`}>${held}</li>`;
  })}</ul>`;
}

/**
 * Names with a bar and a number, a line each: `rows` of `{ name, small, share, value, kind, href }`, `share` 0 to 1 of the longest and null where it is
 * not known, which draws no bar, `kind` "wait", "bad", "ok" or "you" for a bar that is not pi's own, `label` what the bars say together.
 */
export function usedBars(rows, label) {
  return html`<ul class="bz" aria-label="${label}">${rows.map(({ name, small = null, share = null, value, kind = null, href = null }) => html`<li><a${lineHref(href, "usedBars")}><span class="bz-n">${name}${given(small) ? html`<small>${small}</small>` : null}</span><svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/>${share === null ? null : html`<rect class="${classes("bz-f", kind !== null && `bz-f--${kind}`)}" width="${(Math.max(Math.min(share, 1), 0.012) * 100).toFixed(1)}%" height="10" rx="5"/>`}</svg><b>${value}</b></a></li>`)}</ul>`;
}

/** What happens next, step by step: `rows` of `{ kind, title, small }`, `kind` a sprite icon, "done" once it happened, or "you" where a person is next. */
export function stepList(rows, { when = null } = {}) {
  return html`<ol class="nt-s"${when === null ? null : html` data-nt-when="${when}"`}${when === "open" ? html` hidden` : null}>${rows.filter((r) => r !== null).map(({ kind, title, small = null }) => html`<li><i class="${classes("st-i", kind === "you" && "st-i--you", kind === "done" && "tone-ok st-i--ok")}">${icon(kind === "you" ? "comment" : kind, { size: "sm" })}</i><span><b>${title}</b>${given(small) ? html`<small>${small}</small>` : null}</span></li>`)}</ol>`;
}

/** A choice as a pill: `shown` what is chosen now, over it the list itself, a `<select>` that a keyboard and a reader find (`label`). */
export function choicePill({ shown, control, cls = null }) {
  return html`<label class="${classes("nt-p", cls)}">${shown}${icon("chev", { size: "sm" })}${control}</label>`;
}

/**
 * A button at a page's head that opens what it offers, right under it: `label` with its glyph, `say` how things stand now in a sentence, and
 * `body` the buttons, each its own action with its own preview. A `<details>`, so it opens without the script.
 */
export function headMenu({ label, icon: glyph = null, say = null, id = null, body }) {
  return html`<details class="hm"${id === null ? null : html` id="${idOf(id, "headMenu")}"`}><summary class="btn">${glyph === null ? null : icon(glyph, { size: "sm" })}${label}</summary><div class="hm__b">${say === null ? null : html`<p>${say}</p>`}${body}</div></details>`;
}

/** How a step of a line stands: done, waiting for a person, now or to come; any other word is a sprite icon, for a step that is none of these. */
const STEP_STATES = Object.freeze({ done: "done", you: "comment", now: "running", to: "clock" });
/** A line of steps, left to right, down on a phone: `rows` of `{ state, title, small }`. */
export const stepRow = (rows) => html`<ol class="sp">${rows.map(({ state, title, small = null }) => { const known = Object.hasOwn(STEP_STATES, state); return html`<li class="sp__s${state === "done" ? "" : ` sp__s--${known ? state : "set"}`}"${state === "now" ? html` aria-current="step"` : null}><i>${icon(known ? STEP_STATES[state] : state, { size: "sm" })}</i><b>${title}</b>${given(small) ? html`<small>${small}</small>` : null}</li>`; })}</ol>`;

/** What a line of a story is marked with: it went well, it went wrong, a person was asked, or a sprite icon for the rest. */
function storyDot(kind) {
  if (kind === "you") return mark("ask", { word: "It asked", beside: true });
  if (kind === "attention" || kind === "failed") return html`<i class="st-i tone-${kind}">${icon(kind, { size: "sm" })}</i>`;
  return html`<i class="${classes("st-i", kind === "done" && "tone-ok st-i--ok")}">${icon(kind, { size: "sm" })}</i>`;
}
/**
 * What happened, in order: `rows` of `{ at, kind, title, text, more }`. `at` is the time as the page draws it (`clockHtml`), `kind` as `storyDot`
 * takes it, `text` in one sentence what came of it, `more` a figure or a line's own details. `then` is what is still to come, in words.
 */
export function story(rows, { then = [] } = {}) {
  return html`<ol class="st-l">${rows.map(({ at = null, kind, title, text = null, more = null }) => html`<li>${at ?? html`<time></time>`}${storyDot(kind)}<span><b>${title}</b>${given(text) ? html`<small>${text}</small>` : null}${more}</span></li>`)}${then.map((title) => html`<li class="st-to"><time></time><i class="st-i"></i><span><b>${title}</b></span></li>`)}</ol>`;
}

// ---- containers ----------------------------------------------------------------------------------------------------------

/**
 * A card: an optional head (the status slot where `mark` names the state of what the card is of, a kind or a slot drawn for its reader,
 * an `h2` title, its definition behind a ? where `help` gives one (`tip`), a sub line, and `end` at its right), then `body`. `flush`
 * drops the padding
 * (a table's card), `tint` and `ring` name the status whose tint fills it or whose ring outlines it (one status for
 * both). `tag` is `div` (the default) or `article`; never the panel's `section`.
 */
export function card({ title = null, mark: slot = null, help = null, sub = null, end = null, flush = false, tint = null, ring = null, body = null, tag = "div" } = {}) {
  if (tag !== "div" && tag !== "article") throw new RangeError(`kit.card: a card is a div or an article, not ${JSON.stringify(tag)}`);
  if (tint !== null && ring !== null && tint !== ring) throw new RangeError("kit.card: tint and ring name the same status");
  const cls = classes("card", flush && "card--flush", tint !== null && "card--tint", ring !== null && "card--ring", toneOrNull(tint ?? ring, "card"));
  const head = given(title) || given(sub) || given(end)
    ? html`<div class="card__head">${slot === null ? null : isSafeHtml(slot) ? slot : mark(slot)}${given(title) ? html`<h2>${title}</h2>` : null}${help === null ? null : tip(help)}${given(sub) ? html`<span class="card__sub">${sub}</span>` : null}${given(end) ? html`<span class="end">${end}</span>` : null}</div>`
    : null;
  return tag === "article" ? html`<article class="${cls}">${head}${body}</article>` : html`<div class="${cls}">${head}${body}</div>`;
}

/**
 * The ? of a card's head (the WorkShell card, issue #1325): a small button that opens what the card's title means and one link to
 * its docs page, so the definition is there for whoever asks and on nobody else's page. `what` the thing defined, `body` its
 * text, `docs` a docs page with its heading (`docsHref`'s form).
 *
 * A `<details>`, as the person menu is, so it opens and closes by a press, Enter or Space with no script, under the CSP, and one
 * `name` for all of them, so a browser closes one as another opens. The script adds what a details does not do: Escape and
 * a press elsewhere close it (`script.mjs`), and an open one holds its panel, so a live update never shuts it under its reader.
 * It is drawn in the head, which the stylesheet places it under, so it is never wider than its card.
 *
 * WHAT GOES IN ONE: a definition. What a person needs in order to act, a refusal, a warning and a number stay on the page.
 */
export function tip({ what, body, docs }) {
  if (!given(what) || !given(body)) throw new TypeError("kit.tip: a popover says what it is of and what that means");
  const href = docsHref(docs);
  if (href === null) throw new RangeError(`kit.tip: a docs page is docs/<page>.md with its heading, not ${JSON.stringify(docs)}`);
  return html`<details class="wf-tip" name="wf-tip"><summary class="wf-help" aria-label="${what}: what it means" title="${what}: what it means">?</summary><div class="wf-tip__b" role="note"><b>${what}</b><p>${body}</p>${outLink({ href, label: docs.replace(/#.*$/, "") })}</div></details>`;
}

/** A card's one big number and what it counts: `<p class="kpi"><b>5</b><span>jobs waiting to start</span></p>`. */
export function kpi(value, label = null) {
  return html`<p class="kpi"><b>${value}</b>${given(label) ? html`<span>${label}</span>` : null}</p>`;
}

/** A big number with its label, in a status's tone, a link where `href` is given; `trend` up or down draws the triangle. */
export function big({ n, label, status = null, href = null, trend = null }) {
  const tri = trend === null ? null : html`<span class="${pick(TRI_CLASS, trend, "trend", "big")}"></span>`;
  const cls = classes("big", toneOrNull(status, "big"));
  const inner = html`<span class="big__n">${tri}${n}</span><span class="big__l">${label}</span>`;
  return href === null ? html`<span class="${cls}">${inner}</span>` : html`<a class="${cls}" href="${hrefOf(href, "big")}">${inner}</a>`;
}

/** A row's end (`rowPill`): a count in bold, text or a fragment as it is, or `{ text, status | faint }` in that ink. */
function rowEnd(end) {
  if (typeof end === "number") return html`<span class="end"><b>${grouped(end, "rowPill")}</b></span>`;
  if (typeof end === "string" || isSafeHtml(end)) return html`<span class="end">${end}</span>`;
  if (end === null || typeof end !== "object" || Array.isArray(end)) throw new TypeError(`kit.rowPill: an end is a count, text, a fragment or { text, status | faint }, not ${JSON.stringify(end)}`);
  for (const k of Object.keys(end)) if (!END_KEYS.has(k)) throw new RangeError(`kit.rowPill: unknown end option ${JSON.stringify(k)}`);
  const { text, status = null, faint = false } = end;
  if (status !== null && faint) throw new RangeError("kit.rowPill: an end is in a status's ink or the faint one, not both");
  if (status !== null) return html`<span class="end tinted ${toneOrNull(status, "rowPill")}"><b class="tinted">${text}</b></span>`;
  return faint ? html`<span class="end faint">${text}</span>` : html`<span class="end">${text}</span>`;
}

/**
 * One row of a KPI card's list (the CardsAndBanners card's rows: Needs you's, In line's, Running's): a pill holding an
 * optional small icon in the status's ink (`status`, none for a neutral row), then `items` (text in a `<span>` each, a
 * fragment as it is: a `ptag`, an id in the code face, a host's name in bold, its `slots`), then `end` at the row's
 * right (`rowEnd`: In line's count, Running's "1 held" in the attention ink or "2 free" in the faint one), then
 * `action`: a link, `{ label, href }`, drawn as the row's small pill button (`rowpill__act`), or a fragment as it is
 * (an `actForm` for a write, which the shell's rules put at the row's right as they do the link).
 */
export function rowPill({ icon: glyph = null, status = null, items, action = null, end = null }) {
  if (!Array.isArray(items)) throw new TypeError("kit.rowPill: items is a list");
  const parts = items.map((it) => (isSafeHtml(it) ? it : html`<span>${it}</span>`));
  let act = null;
  if (action !== null) {
    if (isSafeHtml(action)) act = action;
    else if (typeof action === "object" && !Array.isArray(action) && Object.keys(action).every((k) => k === "label" || k === "href")) act = html`<a class="rowpill__act" href="${hrefOf(action.href, "rowPill")}">${action.label}</a>`;
    else throw new TypeError(`kit.rowPill: an action is { label, href } or a fragment (an actForm), not ${JSON.stringify(action)}`);
  }
  return html`<li class="${classes("rowpill", toneOrNull(status, "rowPill"))}">${glyph === null ? null : icon(glyph, { size: "sm" })}${parts}${end === null ? null : rowEnd(end)}${act}</li>`;
}

/** A fact grid: `pairs` of `[term, value]` in one, two (the default) or three columns; an absent value reads "-". */
export function facts(pairs, { cols = 2 } = {}) {
  const cls = pick(FACT_CLASS, cols, "column count", "facts");
  return html`<dl class="${cls}">${pairs.map(([term, value]) => html`<div class="fact"><dt>${term}</dt><dd>${given(value) || value === 0 ? value : "-"}</dd></div>`)}</dl>`;
}

// ---- tables ----------------------------------------------------------------------------------------------------------------

/** A column head: a string, or `{ label, num, hidePhone, l }` (`l` replaces the phone label; "" for none). */
function headOf(h) {
  if (typeof h === "string" || isSafeHtml(h)) return { label: h, num: false, hidePhone: false, l: typeof h === "string" ? h : "" };
  for (const k of Object.keys(h)) if (!HEAD_KEYS.has(k)) throw new RangeError(`kit.tbl: unknown column option ${JSON.stringify(k)}`);
  if (h.mark === true) return { label: html`<span class="sr">Status</span>`, num: false, hidePhone: false, l: "", mark: true };
  return { label: h.label, num: h.num === true, hidePhone: h.hidePhone === true, l: typeof h.l === "string" ? h.l : typeof h.label === "string" ? h.label : "" };
}

/**
 * One `<td>`: the column's flags and the cell's own, the phone label in a stacked table, an id in the no-wrap code face.
 * A column with no phone label ("") writes no `data-l` at all, so bundle.css's `td[data-l]::before` draws nothing before
 * its cells: an empty label is never a rule each page must remember to switch off.
 */
function cellOf(c, col, stack) {
  const own = c !== null && typeof c === "object" && !isSafeHtml(c) && !Array.isArray(c) ? c : { html: c };
  for (const k of Object.keys(own)) if (!CELL_KEYS.has(k)) throw new RangeError(`kit.tbl: unknown cell option ${JSON.stringify(k)}`);
  const flags = { ...own, num: own.num === true || col.num, hidePhone: own.hidePhone === true || col.hidePhone };
  const cls = classes(col.mark === true && "mkc", ...Object.entries(CELL_FLAGS).map(([k, name]) => flags[k] === true && name));
  const content = own.id === true ? html`<span class="code">${own.html}</span>` : own.html;
  return html`<td${cls ? html` class="${cls}"` : null}${stack && col.l !== "" ? html` data-l="${col.l}"` : null}>${content}</td>`;
}

/**
 * A data table in its scrolling box. It is named by a `caption` (visually hidden; a card's title is what the eye
 * reads) or an `aria-label`, and one of them is required; every head is `<th scope="col">`. `rows` are lists of cells,
 * or `{ cells, mark, id }` where `mark` (attention, failed) tints the row and `id` names it, so a link elsewhere can
 * open the page at it (the audit log's `#seq-41`); a row id is held to the kit's id rule like any other (`idOf`). A
 * cell is a value or `{ html, id, num, wide, hidePhone, when, tgt, act }`; bundle.css never breaks an `id` cell's text. A
 * column's `num` and `hidePhone` mark its head as well as its cells, so a page's stylesheet can leave a whole column out. `stack` turns the rows into
 * stacked blocks on a phone, each cell labelled from its column's head (`data-l`), or not labelled where the head's
 * `l` is "". A first head `MARK_HEAD` is the status slot's column (issue #1325): narrow on a desktop, and on a phone the start of the
 * row's block, its other cells clear of it. With no rows, `empty` is drawn instead: a fragment as it is, text as a note.
 *
 * A row may be `{ group: label }` instead (the Locks tab's rows, each lock over its line): a header across every
 * column, `<tr class="tbl-group"><th scope="rowgroup" colspan="N">`, for the rows under it. Each group is a `<tbody>` of
 * its own, opened at its header, so `scope="rowgroup"` names exactly its own rows and not the whole table's; the rows
 * before the first header keep a body of their own. A group row carries nothing
 * else, and a group with no rows under it is the caller's to leave out.
 */
export function tbl({ label = null, caption = null, heads, rows, stack = false, empty = null }) {
  if (!given(label) && !given(caption)) throw new TypeError("kit.tbl: a table is named by a caption or an aria-label");
  if (rows.length === 0 && given(empty)) return isSafeHtml(empty) ? empty : html`<p class="note">${empty}</p>`;
  const cols = heads.map(headOf);
  // A head carries its column's `num` (right-aligned, as its cells are) and `hide-phone`, in the cells' order.
  const headClass = (c) => (c.num && c.hidePhone ? html` class="num hide-phone"` : c.num ? html` class="num"` : c.hidePhone ? html` class="hide-phone"` : null);
  const head = html`<thead><tr>${cols.map((c) => html`<th scope="col"${headClass(c)}>${c.label}</th>`)}</tr></thead>`;
  const bodies = [[]];
  for (const r of rows) {
    const row = Array.isArray(r) ? { cells: r, mark: null, id: null } : r;
    for (const k of Object.keys(row)) if (!ROW_KEYS.has(k)) throw new RangeError(`kit.tbl: unknown row option ${JSON.stringify(k)}`);
    if (Object.hasOwn(row, "group")) {
      if (Object.keys(row).length !== 1 || !given(row.group)) throw new TypeError("kit.tbl: a group row is { group: label } and nothing else");
      bodies.push([html`<tr class="tbl-group"><th scope="rowgroup" colspan="${String(cols.length)}">${row.group}</th></tr>`]);
      continue;
    }
    const mark = row.mark === null || row.mark === undefined ? null : pick(ROW_CLASS, row.mark, "row mark", "tbl");
    const id = row.id === null || row.id === undefined ? null : idOf(row.id, "tbl");
    if (row.cells.length !== cols.length) throw new RangeError(`kit.tbl: a row has ${row.cells.length} cells for ${cols.length} columns`);
    bodies.at(-1).push(html`<tr${id ? html` id="${id}"` : null}${mark ? html` class="${mark}"` : null}>${row.cells.map((c, i) => cellOf(c, cols[i], stack))}</tr>`);
  }
  // The rows before the first group's header are the first body; it is left out when there are none and a group follows.
  const drawn = bodies.length > 1 && bodies[0].length === 0 ? bodies.slice(1) : bodies;
  return html`<div class="tbl-wrap"><table class="${classes("tbl", stack && "tbl--stack", cols[0]?.mark === true && "tbl--mk")}"${given(label) ? html` aria-label="${label}"` : null}>${given(caption) ? html`<caption class="sr">${caption}</caption>` : null}${head}${drawn.map((b) => html`<tbody>${b}</tbody>`)}</table></div>`;
}

/** A table's foot line: what the table shows, then the pager at its right. */
export function tblFoot(body, pagerHtml = null) {
  return html`<div class="tbl-foot">${body}${pagerHtml}</div>`;
}

/**
 * Newer and Older, as the DataTable card draws them (Newer quiet, Older the plain button): a link each where there is
 * a page, a disabled one (no `href`, `aria-disabled`) where there is not. The "" only makes it a link: `btn` draws a
 * disabled link without its target.
 */
export function pager({ newer = null, older = null, newerLabel = "Newer", olderLabel = "Older" } = {}) {
  return html`<span class="pager">${btn({ kind: ["sm", "ghost"], label: newerLabel, href: newer ?? "", disabled: newer === null })}${btn({ kind: "sm", label: olderLabel, href: older ?? "", disabled: older === null })}</span>`;
}

// ---- levels ----------------------------------------------------------------------------------------------------------------

/**
 * A meter against a cap: a bar of `value` out of `max`, with the soft-hold tick at `hold` percent where one is given.
 * Its status, unless given, is the meter rule: red at the cap, yellow from the hold, else ok. `role="meter"`, its value
 * in percent, named by `label` ("Jobs today: 25 of 40").
 */
export function meter({ value, max, label, status = null, hold = null, height = 10 }) {
  const pct = percentOf(value, max);
  const tone = `tone-${statusOf(status ?? levelStatus(pct, hold), "meter").tone}`;
  const h = Number(svgNum(height, 4, 24, 0));
  const rx = svgNum(h / 2, 2, 12, 1);
  const tick = Number.isFinite(hold) ? html`<line class="pbar__hold" x1="${svgNum(hold, 0, 100, 1)}%" x2="${svgNum(hold, 0, 100, 1)}%" y1="-3" y2="${svgNum(h + 3, 7, 27, 0)}"/>` : null;
  return html`<svg class="pbar ${tone}" height="${h}" role="meter" aria-valuenow="${svgNum(pct, 0, 100, 0)}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}"><rect class="pbar__bed" width="100%" height="${h}" rx="${rx}"/><rect class="pbar__fill" width="${svgNum(pct, 0, 100, 1)}%" height="${h}" rx="${rx}"/>${tick}</svg>`;
}

/**
 * A ring: `value` of `max` as an arc from the top, clockwise, over its track, with the hold tick at `hold` percent
 * where one is given. The status follows the meter rule unless given. `role="meter"`, named by `label`.
 */
export function ring({ value, max, label, status = null, hold = null, size = 96, stroke = 9 }) {
  const pct = percentOf(value, max);
  const tone = `tone-${statusOf(status ?? levelStatus(pct, hold), "ring").tone}`;
  const s = Number(svgNum(size, 24, 480, 0));
  const sw = Number(svgNum(stroke, 1, s / 4, 0));
  const c = svgNum(s / 2, 0, s, 1);
  const r = s / 2 - sw / 2;
  const geo = html`cx="${c}" cy="${c}" r="${svgNum(r, 0, s, 1)}" stroke-width="${sw}"`;
  let tick = null;
  if (Number.isFinite(hold)) {
    const a = (Math.min(100, Math.max(0, hold)) / 100) * 2 * Math.PI;
    const at = (rad) => [svgNum(s / 2 + rad * Math.sin(a), -sw, s + sw, 1), svgNum(s / 2 - rad * Math.cos(a), -sw, s + sw, 1)];
    const [x1, y1] = at(r - sw / 2 - 1);
    const [x2, y2] = at(r + sw / 2 + 1);
    tick = html`<line class="ring__hold" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
  }
  return html`<svg class="ring ${tone}" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}" role="meter" aria-valuenow="${svgNum(pct, 0, 100, 0)}" aria-valuemin="0" aria-valuemax="100" aria-label="${label}"><circle class="ring__track" ${geo}/><circle class="ring__arc" ${geo} pathLength="100" stroke-dasharray="${svgNum(pct, 0, 100, 1)} 100" transform="rotate(-90 ${c} ${c})"/>${tick}</svg>`;
}

/**
 * A capsule's drawing, the FactsAndLevels card's: 40 by 150, the pill 32 wide and never lower than 32 (so it is a
 * round-ended pill at 0%, as the card draws a small level), its value 21 below the pill's top, which centres it in the
 * pill's round top (and in the whole pill at the minimum).
 */
const CAP = Object.freeze({ w: 40, h: 150, pillMin: 32, valueDy: 21 });

/** Text a helper writes into an attribute as well as the page, or a throw: a fragment's markup would show in a title. */
function plainOf(text, what, who) {
  if (typeof text !== "string") throw new TypeError(`kit.${who}: ${what} is text, not ${JSON.stringify(text)}`);
  return text;
}

/**
 * A cap's level as a capsule (the FactsAndLevels card's, the overview's Caps): a rail, the soft-hold line as a ring at
 * `hold` percent from the bottom (none where `hold` is null: a dollar window has no soft hold), the level as a pill
 * rising from the bottom, at least 32 high, its percent printed in it, and the window's name under it (`name` in bold,
 * then `window`). Its status follows the meter rule unless given (ok, attention from the hold, failed at the cap), and
 * its tone class is on the `<svg>`, not on the pill as the card writes it: bundle.css paints the pill `--tone` and the
 * printed percent `--on-tone`, and the percent is the pill's sibling, so on the card it inherited no tone and was drawn
 * in SVG's default black, 4.16:1 on the light theme's `ok` and 4.42:1 on its `failed`. On the `<svg>` both read it, and
 * the percent is the `on-<status>` on `<status>` pair (4.5:1 in both themes, `console-contrast.test.mjs`). The
 * capsule's `title` and its image's name (`label`, by default "Jobs today: 63 percent of cap") say the percent, whole;
 * the pill stops at the top, the printed percent does not (a window past its cap says so). `pct` is a finite number, or
 * a throw: a level that is not known is not drawn. A `unit` ("$") follows the name joined by a no-break space, written
 * here because `html` turns one in a value into a plain space (a blank a reader cannot tell from a space is scrubbed):
 * the label is a quarter of a phone's card, where a long model name wraps, and a unit alone on a line names nothing.
 */
export function capsule({ name, window, pct, hold = null, status = null, label = null, unit = null }) {
  if (!Number.isFinite(pct)) throw new TypeError(`kit.capsule: a level is a finite percentage, not ${JSON.stringify(pct)}`);
  const named = unit === null ? plainOf(name, "a name", "capsule") : `${plainOf(name, "a name", "capsule")} ${plainOf(unit, "a unit", "capsule")}`;
  const what = `${named} ${plainOf(window, "a window", "capsule")}`;
  const tone = `tone-${statusOf(status ?? levelStatus(pct, hold), "capsule").tone}`;
  const shown = String(Math.max(0, Math.round(pct)));
  const pill = Math.max(CAP.pillMin, Math.round((CAP.h * Math.min(100, Math.max(0, pct))) / 100));
  const top = CAP.h - pill;
  const ring = Number.isFinite(hold) ? html`<circle class="cap__hold" cx="20" cy="${svgNum(CAP.h * (1 - hold / 100), 0, CAP.h, 0)}" r="4"/>` : null;
  return html`<div class="cap" title="${`${what}: ${shown}%`}"><svg class="${tone}" width="${CAP.w}" height="${CAP.h}" viewBox="0 0 ${CAP.w} ${CAP.h}" role="img" aria-label="${given(label) ? label : `${what}: ${shown} percent of cap`}"><line class="cap__rail" x1="20" x2="20" y1="0" y2="${CAP.h}"/>${ring}<rect class="cap__pill" x="4" y="${svgNum(top, 0, CAP.h, 0)}" width="32" height="${svgNum(pill, 0, CAP.h, 0)}" rx="16"/><text class="cap__v" x="20" y="${svgNum(top + CAP.valueDy, 0, CAP.h, 0)}" text-anchor="middle">${shown}</text></svg><p class="cap__l"><b>${name}${unit === null ? null : html`&nbsp;${unit}`}</b>${window}</p></div>`;
}

/** How many dots a spend column has, the CardsAndBanners card's: one hour's spend is drawn as 0 to 7 of them lit. */
export const SPEND_DOTS = 7;

/**
 * Spend by hour as a dot matrix (the CardsAndBanners card's Spend today): one column per hour of `hours` (a list of
 * amounts, any unit, the first at `startHour`, 0 to 23, UTC; at most a day's 24), each of `SPEND_DOTS` dots lit from the
 * bottom, `round(7 * value / max)` of them, `max` the top of the scale (by default the largest hour, which is then a
 * full column). An hour that spent anything lights at least one dot, so a small hour never reads as one with none; an
 * amount that is not a positive number is none. An image named by `label`; under it the axis, the first, middle and
 * last hours. No hours draw nothing.
 */
export function spendDots({ hours, max = null, label, startHour = 0 }) {
  if (!Array.isArray(hours) || hours.length > 24) throw new RangeError("kit.spendDots: hours is a list of at most a day's 24");
  if (!given(label)) throw new TypeError("kit.spendDots: the chart is named");
  if (!Number.isSafeInteger(startHour) || startHour < 0 || startHour > 23) throw new RangeError(`kit.spendDots: startHour is an hour, 0 to 23, not ${JSON.stringify(startHour)}`);
  if (hours.length === 0) return html``;
  const values = hours.map((v) => (Number.isFinite(v) && v > 0 ? v : 0));
  const scale = Number.isFinite(max) && max > 0 ? max : Math.max(...values);
  const lit = (v) => (v === 0 || !(scale > 0) ? 0 : Math.min(SPEND_DOTS, Math.max(1, Math.round((SPEND_DOTS * v) / scale))));
  const columns = values.map((v) => {
    const on = lit(v);
    return html`<span class="sd__c">${Array.from({ length: SPEND_DOTS }, (_, i) => (i < on ? html`<i class="on"></i>` : html`<i></i>`))}</span>`;
  });
  const marks = [...new Set([0, Math.floor(values.length / 2), values.length - 1])];
  const hourAt = (i) => `${String((startHour + i) % 24).padStart(2, "0")}:00`;
  return html`<div class="sd" role="img" aria-label="${label}">${columns}</div><p class="axis">${marks.map((i) => html`<span>${hourAt(i)}</span>`)}</p>`;
}

/**
 * A cron trigger's run, from its id alone: `{ scheduler, at }`, the scheduler's (the trigger's) id and the instant of
 * the run, its slot in ms (null for one no date can show, past `DEFER_TIME_MAX_MS`), or null for any other id. Only a
 * scheduler's run, `repeat:<scheduler>:<slot>` as BullMQ names it (`cronRunOf`), with the scheduler bounded as every
 * surface bounds one (`SCHEDULER_ID_MAX`): a hand-fired `manual:` run's number is the minute it was queued, no slot.
 * The id is a key and a number, which says nothing to a person: the overview's waitlist and timeline name the run by
 * its trigger and its time, and keep the id for its title. One copy, here, since the timeline (which imports the kit
 * alone) and the overview's panels both read it.
 */
export function schedulerRunOf(jobId) {
  const run = cronRunOf(jobId, { idMax: SCHEDULER_ID_MAX });
  if (run === null || run.kind !== SCHEDULER_JOB_PREFIX) return null;
  return { scheduler: run.id, at: Number.isSafeInteger(run.ms) && run.ms <= DEFER_TIME_MAX_MS ? run.ms : null };
}

// ---- notices -----------------------------------------------------------------------------------------------------------------

/**
 * A banner: what happened (`title`), what it means or what to do (`body`), and its `actions`, in a status's tint with
 * the status's icon (or `icon`) on a tile. `sm` is the compact notice; `done` marks the banner of a write just made, which the
 * script brings into view after a press that applied at once. `role="status"`.
 */
export function banner({ status, title, body = null, actions = null, icon: glyph = null, sm = false, block = false, done = false }) {
  const s = statusOf(status, "banner");
  return html`<div class="${classes("banner", sm && "banner--sm", `tone-${s.tone}`)}" role="status"${done ? html` data-done` : null}><span class="tile">${icon(glyph ?? s.icon)}</span><div><p class="banner__t">${title}</p>${given(body) ? block ? html`<div class="banner__s">${body}</div>` : html`<p class="banner__s">${body}</p>` : null}</div>${given(actions) ? html`<div class="banner__act">${actions}</div>` : null}</div>`;
}

/**
 * A catalog sentence with each `backticked` run in the code face (`<span class="code">`), the way the console's own
 * sentences mark a command or a name (the reason catalog writes its backticks for Markdown the same way): "An operator
 * should run `pi-dispatch doctor` on the host." Every run is escaped like any text. A sentence with an odd number of
 * backticks throws: the catalogs are code, and a stray backtick would otherwise put the rest of a sentence in the code
 * face. A sentence with none is itself.
 */
export function withCode(text) {
  const parts = String(text).split("`");
  if (parts.length % 2 === 0) throw new RangeError(`kit.withCode: an unclosed backtick in ${JSON.stringify(String(text))}`);
  return html`${parts.map((p, i) => (i % 2 === 1 ? html`<span class="code">${p}</span>` : p))}`;
}

/** An empty state: a status tile, the one-line verdict in bold, and the sentence under it. */
export function empty({ status, icon: glyph = null, title, body = null }) {
  return html`<div class="empty">${tile(status, { icon: glyph })}<b>${title}</b>${given(body) ? html`<span>${body}</span>` : null}</div>`;
}

/** A section with nothing to show, collapsed to one line: an icon, its name in bold, and why. */
export function collapsed({ icon: glyph, title, body = null }) {
  return html`<p class="collapsed">${icon(glyph, { size: "sm" })}<b>${title}</b>${given(body) ? html` ${body}` : null}</p>`;
}

// ---- forms --------------------------------------------------------------------------------------------------------------------

/**
 * A form field: its label for `id`, the control (built with `input`, `select` or `textarea` and the same `id`), a hint
 * and an error under it. The hint is `#<id>-hint` and the error `#<id>-err`, which the control names in its
 * `describedBy`; an error marks the field (`field--err`) and opens with the failed icon.
 */
export function field({ label, id, control, hint = null, error = null }) {
  // The label's `for` names the control's id, which the control's own helper holds to the reserved ids; the hint's and
  // the error's ids are written here, so they are held here (an `f` field is fine, an `i` field's hint is `#i-hint`).
  const fid = refOf(id, "field");
  return html`<div class="${classes("field", given(error) && "field--err")}"><label for="${fid}">${label}</label>${control}${given(hint) ? html`<p class="field__hint" id="${idOf(`${fid}-hint`, "field")}">${hint}</p>` : null}${given(error) ? html`<p class="field__err" id="${idOf(`${fid}-err`, "field")}">${icon("failed", { size: "sm" })}${error}</p>` : null}</div>`;
}

/**
 * A text input (`type` text, password, number, search, url, email, date); `code` sets it in the code face. `min` and `max` are a date
 * field's days, `YYYY-MM-DD`, `maxlength` the most characters a text one takes, `list` the id of a `<datalist>` it offers, and
 * `sends: "list"` sends what is typed, one a comma or a line, as a list.
 */
export function input({ id, label = null, name = null, value = null, type = "text", code = false, placeholder = null, autocomplete = null, spellcheck = null, min = null, max = null, maxlength = null, list = null, sends = null, ...rest }) {
  if (!INPUT_TYPES.has(type)) throw new RangeError(`kit.input: unknown type ${JSON.stringify(type)}`);
  if ([min, max].some((day) => day !== null && (type !== "date" || !DAY_RE.test(day)))) throw new RangeError("kit.input: min and max are a date field's days, written YYYY-MM-DD");
  if (maxlength !== null && (!Number.isSafeInteger(maxlength) || maxlength < 1)) throw new RangeError(`kit.input: maxlength is a whole number of 1 or more, not ${JSON.stringify(maxlength)}`);
  if (sends !== null && sends !== "list") throw new RangeError(`kit.input: sends is "list" or nothing, not ${JSON.stringify(sends)}`);
  return html`<input id="${idOf(id, "input")}" class="${classes("input", code && "input--code")}"${type === "text" ? null : html` type="${type}"`}${label === null ? null : html` aria-label="${label}"`}${name === null ? null : html` name="${name}"`}${sends === null ? null : html` data-type="${sends}"`}${value === null ? null : html` value="${value}"`}${min === null ? null : html` min="${min}"`}${max === null ? null : html` max="${max}"`}${maxlength === null ? null : html` maxlength="${String(maxlength)}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${autocomplete === null ? null : html` autocomplete="${autocomplete}"`}${spellcheck === null ? null : html` spellcheck="${spellcheck ? "true" : "false"}"`}${list === null ? null : html` list="${refOf(list, "input")}"`}${controlAttrs(rest, "input")}>`;
}

/** A closed list as a select: `options` are strings, or `{ value, label }`; the one equal to `value` is selected. */
export function select({ id, name = null, options, value = null, ...rest }) {
  const opts = options.map((o) => {
    const v = typeof o === "string" ? o : o.value;
    const on = value !== null && v === value ? html` selected` : null;
    return typeof o === "string" ? html`<option${on}>${o}</option>` : html`<option value="${o.value}"${on}>${o.label}</option>`;
  });
  return html`<select id="${idOf(id, "select")}" class="select"${name === null ? null : html` name="${name}"`}${controlAttrs(rest, "select")}>${opts}</select>`;
}

/**
 * A text inside a textarea's tags, its line breaks kept (each value is scrubbed line by line, so a newline is the only
 * control that survives), the one it opens with too: the parser drops the first newline after the tag.
 */
export function textareaText(value) {
  const lines = String(value ?? "").split(/\r?\n/);
  return html`${lines[0] === "" && lines.length > 1 ? html`\n` : null}${lines.map((line, i) => (i === 0 ? html`${line}` : html`\n${line}`))}`;
}

/**
 * A textarea, its text as `textareaText` writes it.
 * `maxlength` is the most characters the field takes (a whole number of 1 or more, or a throw), as the action that
 * reads it bounds its text (a parked answer's 8,192); `type` is how `bodyOf` reads it ("json"), text unless given.
 */
export function textarea({ id, label = null, name = null, value = "", placeholder = null, rows = null, maxlength = null, type = null, ...rest }) {
  if (type !== null && !FIELD_TYPES.has(type)) throw new RangeError(`kit.textarea: unknown field type ${JSON.stringify(type)}`);
  if (maxlength !== null && (!Number.isSafeInteger(maxlength) || maxlength < 1)) throw new RangeError(`kit.textarea: maxlength is a whole number of 1 or more, not ${JSON.stringify(maxlength)}`);
  return html`<textarea id="${idOf(id, "textarea")}" class="textarea"${label === null ? null : html` aria-label="${label}"`}${name === null ? null : html` name="${name}"`}${rows === null ? null : html` rows="${svgNum(rows, 1, 40, 0)}"`}${maxlength === null ? null : html` maxlength="${String(maxlength)}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${type === null ? null : html` data-type="${type}"`}${controlAttrs(rest, "textarea")}>${textareaText(value)}</textarea>`;
}

/**
 * A command in a copy box, with the line under it that says where it must run (`host`). `argv` is the command as an
 * argument list (`["pi-dispatch", "chat", id]`), or a list of such lists for commands that run one after another, written as a POSIX shell and zsh read it back (`shellWord`): a plain
 * argument as it is, any other in single quotes, so a run id or a target holding `;`, `|`, `$(...)`, a backtick, a
 * quote, a space, a leading `=` or a `~` is pasted as the one argument it is (the kit test runs each line through a
 * real sh, bash and zsh). A whole command line as one string is refused: the kit cannot tell its words from its data.
 * What `html` scrubs in all text, a control byte or a character a reader would not see (a zero-width space, a bidi
 * control), is a space here too, inside its quotes: the copied argument is the one the page shows.
 * The Copy button is drawn `hidden` with `data-copy`: the browser script reveals it only where it can copy
 * (`navigator.clipboard` in a secure context), and copies the box's `<code>` text, so a page without the script never
 * shows a button that does nothing.
 * Each argument is a `<span>` of its own, the spaces between them text, so the `<code>`'s text is still exactly the
 * line (the card draws the line as one text): the console's copy box wraps (`page-css.mjs` `SHELL_CSS`), and as one
 * text a line broke after any hyphen, so `--name` was cut into `--` and `name` on a phone; as boxes of their own, a line
 * breaks between arguments, and inside one only when it is wider than the box.
 */
export function cmd(argv, { host = null } = {}) {
  if (!Array.isArray(argv) || argv.length === 0) throw new TypeError("kit.cmd: a command is a non-empty argument list");
  // Several commands in one box, each run only where the one before it ended well.
  const all = Array.isArray(argv[0]) ? argv : [argv];
  if (!all.every((one) => Array.isArray(one) && one.length > 0)) throw new TypeError("kit.cmd: each command is a non-empty argument list");
  const words = all.flatMap((one, n) => [...(n === 0 ? [] : ["&&"]), ...one.map((a, i) => shellWord(a, i === 0, "cmd"))]);
  const line = words.map((w, i) => html`${i === 0 ? null : " "}<span>${w}</span>`);
  const box = html`<div class="cmd"><code>${line}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>`;
  return given(host) ? html`${box}<p class="card__sub">${host}</p>` : box;
}

/** A line to paste into a file, as it is: no shell reads it, so nothing of it is quoted. */
export const fileLine = (line) => html`<div class="cmd"><code>${line}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy</button></div>`;

/** The one summary of `fallback`'s fold, which `console-host-pointers.test.mjs` reads a fold by. */
export const FALLBACK_SUMMARY = "Or on the host";

/**
 * A host command kept as a fallback below the button for the same operation (issue #1293, the owner's decision of
 * 2026-12-09: "buttons, not commands"): bundle.css's `.fallback` fold, closed, its summary always `FALLBACK_SUMMARY`,
 * holding only copy boxes (`cmd`), so the button stays the way in and the command waits for a host the console cannot
 * reach. `commands` is a list of argument lists, each a copy box; `host` is the line under the last one, as `cmd` takes
 * it. A page draws one only beside its button: `console-host-pointers.test.mjs` lets a command line through only inside
 * a closed fold of this class, and flags every other one. REJECTED: a fold drawn open, or a summary of the page's own
 * words, where the command reads as the way in again; and taking markup, where prose would ride in the fold unseen by
 * that test.
 */
export function fallback(commands, { host = null } = {}) {
  if (!Array.isArray(commands) || commands.length === 0 || !commands.every((c) => Array.isArray(c))) throw new TypeError("kit.fallback: a fallback is a non-empty list of argument lists");
  const boxes = commands.map((argv, i) => cmd(argv, i === commands.length - 1 ? { host } : {}));
  return html`<details class="fallback"><summary>${icon("chev-r", { size: "sm" })}${FALLBACK_SUMMARY}</summary><div class="fallback__b">${boxes}</div></details>`;
}

// ---- navigation and actions -------------------------------------------------------------------------------------------------

/**
 * A page's views (the WorkShell card's `wf-views`, issue #1356): links in a named `nav` under the page's head, the
 * current one `aria-current="page"`, each with an optional icon and count. The old pages' tab rows (Spend's, the
 * Configuration sections') are drawn this way until each page's own issue redraws it.
 */
export function tabs(items, { label }) {
  if (!given(label)) throw new TypeError("kit.tabs: a tab bar is named");
  return html`<nav class="wf-views" aria-label="${label}">${items.map((t) => html`<a href="${hrefOf(t.href, "tabs")}"${t.current ? html` aria-current="page"` : null}>${given(t.icon) ? icon(t.icon, { size: "sm" }) : null}${t.label}${t.count === null || t.count === undefined ? null : count(t.count)}</a>`)}</nav>`;
}

/**
 * A segmented control, a named group: buttons with `aria-pressed`, or links (`href`) with `aria-current="page"`; `on`
 * marks the chosen one, and a `count` follows its label in bold.
 */
export function seg(items, { label }) {
  if (!given(label)) throw new TypeError("kit.seg: a segmented control is named");
  return html`<div class="seg" role="group" aria-label="${label}">${items.map((s) => {
    const inner = html`${s.label}${s.count === null || s.count === undefined ? null : html` <b>${grouped(s.count, "seg")}</b>`}`;
    return s.href === null || s.href === undefined ? html`<button type="button" aria-pressed="${s.on ? "true" : "false"}">${inner}</button>` : html`<a href="${hrefOf(s.href, "seg")}"${s.on ? html` aria-current="page"` : null}>${inner}</a>`;
  })}</div>`;
}

// ---- filters and summaries ----------------------------------------------------------------------------------------------------

/**
 * A search pill (the WorkRunsCalm and WorkSignIn cards'): the search icon and a search field in one pill, the field named
 * by `label` in visually hidden text inside the `<label>`. `id` is the field's: `SEARCH_ID` for the runs search (the one
 * reserved id a helper may write, see there), else any kit id. `name` is its query parameter and `value` what it holds
 * (null for none); without an `id` the label around the field names it alone. The field is a bare `<input>`, as the cards draw it, not the kit's `.input`, whose ring and ground
 * would draw a second field inside the pill.
 */
export function searchPill({ id = null, name, value = null, max = null, label = "Search runs", placeholder = "Repository, target or job id" }) {
  const fid = id === SEARCH_ID || id === null ? id : idOf(id, "searchPill");
  if (typeof name !== "string" || !FIELD_NAME_RE.test(name)) throw new RangeError(`kit.searchPill: a field's name is a query parameter, not ${JSON.stringify(name)}`);
  if (!given(label)) throw new TypeError("kit.searchPill: a search field is named");
  return html`<label class="search">${icon("search")}<span class="sr">${label}</span><input${fid === null ? null : html` id="${fid}"`} type="search" name="${name}"${value === null ? null : html` value="${value}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${max === null ? null : html` maxlength="${max}"`} autocomplete="off" spellcheck="false"></label>`;
}

/**
 * A filter pill (the configuration page's links to its sections): a link drawn as a pill, its `label` (text, or a fragment such as a
 * project's `ptag`), then its `count` in bold where one is given, "at least" before it where the count is a lower bound
 * (`floor`). `on` marks the filter in force (`fpill--on`, the
 * primary fill) and says so with `aria-current="page"`, since the link leads to the page shown, so the state is never
 * the colour alone.
 */
export function fpill({ label, count = null, floor = false, href, on = false }) {
  const n = count === null ? null : grouped(count, "fpill");
  return html`<a class="${classes("fpill", on && "fpill--on")}" href="${hrefOf(href, "fpill")}"${on ? html` aria-current="page"` : null}>${label}${n === null ? null : html` <b>${floor ? "at least " : null}${n}</b>`}</a>`;
}

/**
 * An applied filter as a removable chip (the WorkRunsCalm card's): "label:", its `value` in the code face, and a link that
 * removes it (`href`: the page's query without that filter), an icon named for what it removes ("Remove Outcome"). A
 * link, not a button: removing a filter is opening the page without it, which needs no script.
 */
export function fchip({ label, value, href }) {
  const name = plainOf(label, "a label", "fchip");
  return html`<span class="chip">${name}: <span class="code">${value}</span><a class="chip__x" href="${hrefOf(href, "fchip")}" aria-label="${`Remove ${name}`}">${icon("failed", { size: "sm" })}</a></span>`;
}

/**
 * A button, or a link drawn as one (`href`). `kind` is one of `BTN_KINDS` or a list of them (`["sm", "ghost"]`):
 * primary is the one step forward, answer is for a parked run, paid and danger are outlined until their confirm
 * (confirm, confirm-paid, confirm-danger), ghost is quiet, sm and lg size it, round makes it an icon alone whose
 * `label` is its accessible name. A disabled link has no `href` and says `aria-disabled`. `scripted` is a submit that works
 * only once the script has armed it (`data-answerer-control`): without one a form that holds a person's words sends nothing.
 * `action` on a submit is the act that button asks for where a form's fields serve two (Retry all beside Remove all): the form's own
 * `data-action` is its first button's.
 * `say` on a link to the fleet chat opens the chat beside this page instead, with those words in its box and nothing sent.
 */
export function btn({ kind = null, label, href = null, icon: glyph = null, type = "button", disabled = false, scripted = false, id = null, name = null, value = null, say = null, action = null }) {
  const kinds = kind === null ? [] : Array.isArray(kind) ? kind : [kind];
  for (const k of kinds) if (!BTN_KINDS.includes(k)) throw new RangeError(`kit.btn: unknown kind ${JSON.stringify(k)} (one of ${BTN_KINDS.join(", ")})`);
  const cls = classes("btn", ...kinds.map((k) => `btn--${k}`));
  const round = kinds.includes("round");
  if (round && glyph === null) throw new TypeError("kit.btn: a round button is its icon");
  const content = round ? icon(glyph, { size: "sm" }) : html`${glyph === null ? null : icon(glyph, { size: "sm" })}${label}`;
  const named = html`${id === null ? null : html` id="${idOf(id, "btn")}"`}${round ? html` aria-label="${label}"` : null}`;
  if (href !== null) {
    return disabled ? html`<a class="${cls}"${named} aria-disabled="true">${content}</a>` : html`<a class="${cls}" href="${hrefOf(href, "btn")}"${named}${say === null ? null : html` data-chat-say="${say}"`}>${content}</a>`;
  }
  if (!BUTTON_TYPES.has(type)) throw new RangeError(`kit.btn: unknown type ${JSON.stringify(type)}`);
  if (action !== null && (type !== "submit" || !ACTION_RE.test(action))) throw new RangeError(`kit.btn: an action is a name a submit posts, not ${JSON.stringify(action)}`);
  return html`<button class="${cls}" type="${type}"${named}${name === null ? null : html` name="${name}"`}${value === null ? null : html` value="${value}"`}${action === null ? null : html` data-action-is="${action}"`}${scripted ? html` data-answerer-control disabled` : disabled ? html` disabled` : null}>${content}</button>`;
}

/**
 * A setting's switch (`.wf-sw`): a form of one press that sends the other state, `role="switch"` with the state it is in, or,
 * with no `action`, the same mark for a reader who may not press it. The script confirms the press itself where the server says
 * its change only narrows (`atOnce`), and previews it otherwise. `fields` (issue #1716) is a fragment of fields that are sent with
 * it, for a file that is written whole, and `structured` the name the script reads them by.
 */
export function switchHtml({ action = null, hidden = [], fields = null, structured = null, on, label }) {
  const cls = classes("wf-sw", on && "wf-sw--on");
  if (action === null) return html`<span class="${cls}" role="img" aria-label="${label}: ${on ? "on" : "off"}"></span>`;
  if (!ACTION_RE.test(action)) throw new RangeError(`kit.switchHtml: an action is a name the script posts, not ${JSON.stringify(action)}`);
  if (fields !== null && !isSafeHtml(fields)) throw new TypeError("kit.switchHtml: fields is a fragment the kit built");
  return html`<form class="act" data-action="${action}"${structured === null ? null : html` data-structured="${structured}"`} data-at-once autocomplete="off">${hidden.map(hiddenOf)}${fields}<button class="${cls}" type="submit" role="switch" aria-checked="${on ? "true" : "false"}" aria-label="${label}"></button></form>`;
}

/** Hidden fields, `[name, value, type?]` each, for a form a part of the console draws itself (`question-set-part.mjs`). */
export const hiddenFields = (list) => html`${list.map(hiddenOf)}`;

/** One hidden field of an `actForm`: `[name, value, type]` or `{ name, value, type, sendsEmpty }`, each held to its rule; `sendsEmpty` sends an empty value as one. */
function hiddenOf(f) {
  const sendsEmpty = !Array.isArray(f) && f?.sendsEmpty === true;
  const [name, value, type = null] = Array.isArray(f) ? f : f !== null && typeof f === "object" ? [f.name, f.value, f.type ?? null] : [];
  if (typeof name !== "string" || !FIELD_NAME_RE.test(name)) throw new RangeError(`kit.actForm: a field's name is a body key, not ${JSON.stringify(name)}`);
  if (type !== null && !FIELD_TYPES.has(type)) throw new RangeError(`kit.actForm: unknown field type ${JSON.stringify(type)} (one of ${[...FIELD_TYPES].join(", ")}, or none for text)`);
  const plain = typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
  if (!plain) throw new TypeError(`kit.actForm: ${name}'s value is text, a finite number or a boolean, not ${JSON.stringify(value)}`);
  return html`<input type="hidden" name="${name}" value="${String(value)}"${type === null ? null : html` data-type="${type}"`}${sendsEmpty ? html` data-sends-empty` : null}>`;
}

/**
 * A write's button (issue #642's action forms, in the kit's look): `<form class="act" data-action>`, its `hidden` fields
 * (`[name, value, type]` or `{ name, value, type }`; `type`, `int`, `json` or `list`, says how the browser script reads
 * the value, text by default), then the submit button, `btn`'s with `kind` (small by default; a paid act adds `paid`, a
 * destructive one `danger`, a round button `round` with its `icon` and `label` as its name). The browser script
 * previews it in the page's one confirm slot (`confirm-view.mjs`), so the form holds no preview area of its own, and
 * nothing is written until its Confirm. The attributes are the console's other action forms' (`panels/common.mjs`
 * `actForm`), `autocomplete="off"` included, so the script's one delegated handler reads both alike.
 */
export function actForm({ action, hidden = [], label, kind = ["sm"], icon: glyph = null, fields = null, scripted = false, atOnce = false, lands = null, slotTo = null }) {
  if (typeof action !== "string" || !ACTION_RE.test(action)) throw new RangeError(`kit.actForm: an action is a name the script posts, [a-z0-9-]{1,40}, not ${JSON.stringify(action)}`);
  if (!Array.isArray(hidden)) throw new TypeError("kit.actForm: hidden is a list of fields");
  // `fields` (issue #1126): visible controls before the button, a kit fragment (`field`); an empty one is not posted.
  if (fields !== null && !isSafeHtml(fields)) throw new TypeError("kit.actForm: fields is a fragment the kit built");
  // `atOnce` (issue #1309): a press that only narrows, whose preview the script confirms itself where the server says it does
  // (script.mjs, "a press that applies at once": the one way, for every such act).
  // `slotTo` (issue #1359's `data-slot-to`): the panel its preview opens after, for a form in a page's head.
  if (slotTo !== null && !/^p-[a-z0-9-]{1,40}$/.test(String(slotTo))) throw new RangeError(`kit.actForm: slotTo is a panel's id, not ${JSON.stringify(slotTo)}`);
  // `lands` (issue #1470): the page that is read again once it is made, where the one it was pressed on says what was asked for.
  return html`<form class="act" data-action="${action}"${atOnce ? html` data-at-once` : null}${lands === null ? null : html` data-lands="${hrefOf(lands, "actForm")}"`}${slotTo === null ? null : html` data-slot-to="${slotTo}"`} autocomplete="off">${hidden.map(hiddenOf)}${fields}${btn({ type: "submit", kind, label, icon: glyph, scripted })}</form>`;
}

// ---- a request's answer ----------------------------------------------------------------------------------------------------

/** The most characters an answer's field takes: the worker's bound on an answer (`console-answer.mjs`, in bytes). */
export const ANSWER_MAX = ANSWER_TEXT_MAX_BYTES;

/**
 * Issue #1356: a Needs you item's answer, as the WorkNeedsYou card draws it: one small button a choice, in one row, pi's
 * suggested choice first, each posting `parked-answer` through the same preview and Confirm a request's own form takes
 * (`requestForm`). The suggestion is solid only where `solid` says this item holds its card's one
 * solid button (on Home, the first item's). `approve` draws Approve and Decline before an approval's named choices; a
 * decline's reason and a question back are on its task. `raise` is the amount an approval raises its run's limit to, where
 * that is known, which Approve then names. `choices` are `[{ key, label? }]`, labels model text
 * escaped as every value here is; `suggested` is a key, `"approve"` or `"decline"`. `max` draws the first that many, the
 * suggested one among them (a lane card's two, #1357), and the caller says where the rest are.
 */
export function needAnswerForms({ jobId, choices = [], approve = false, raise = null, suggested = null, solid = false, max = null }) {
  const hidden = hiddenOf(["jobId", plainOf(jobId, "a job id", "needAnswerForms")]);
  const listed = (Array.isArray(choices) ? choices : []).filter((c) => typeof c?.key === "string" && CHOICE_KEY_RE.test(c.key));
  const named = listed.map((c) => ({ fields: hiddenOf(["choice", c.key]), key: c.key, label: typeof c.label === "string" && c.label !== "" ? c.label : c.key }));
  const all = approve ? [{ fields: hiddenOf(["decision", "approve"]), key: "approve", label: given(raise) ? `Approve ${raise}` : "Approve", glyph: given(raise) ? "spend" : null }, { fields: hiddenOf(["decision", "decline"]), key: "decline", label: "Decline" }, ...named] : named;
  if (all.length === 0) throw new TypeError("kit.needAnswerForms: an approval or a choice question's choices");
  const first = all.findIndex((c) => c.key === suggested);
  const ordered = first > 0 ? [all[first], ...all.slice(0, first), ...all.slice(first + 1)] : all;
  return html`${(max === null ? ordered : ordered.slice(0, max)).map((c) => html`<form class="act" data-action="parked-answer" autocomplete="off">${hidden}${c.fields}${btn({ type: "submit", kind: solid && c.key === suggested ? ["sm", "answer"] : ["sm"], icon: c.glyph ?? null, label: c.label })}</form>`)}`;
}

/**
 * Issue #1495: an always-on automation's question answered from a Needs you item, as `needAnswerForms` answers a run's: one
 * small button a way, pi's suggestion first and solid where `solid`, each opening the preview of `question-answer` with
 * the record's id and the generation drawn (a question asked again since is refused there). `options` `choice` draws one a
 * choice (`choices`, `[{ key, label? }]`), `approve-decline` Approve and Decline; any other draws nothing, since words are
 * written on its page. `max` caps the buttons, as a lane card's two.
 */
export function questionButtons({ questionId, generation, options, choices = [], suggested = null, solid = false, max = null }) {
  if (!/^[a-f0-9]{64}$/.test(String(questionId ?? "")) || !Number.isSafeInteger(generation) || generation < 1) throw new TypeError("kit.questionButtons: a question id and its generation");
  const hidden = html`${hiddenOf(["questionId", questionId])}${hiddenOf(["generation", generation, "int"])}`;
  const listed = options === "choice" ? (Array.isArray(choices) ? choices : []).filter((c) => typeof c?.key === "string" && CHOICE_KEY_RE.test(c.key)).map((c) => ({ fields: html`${hiddenOf(["decision", "choice"])}${hiddenOf(["choice", c.key])}`, key: c.key, label: typeof c.label === "string" && c.label !== "" ? c.label : c.key }))
    : options === "approve-decline" ? [{ fields: hiddenOf(["decision", "approve"]), key: "approve", label: "Approve" }, { fields: hiddenOf(["decision", "decline"]), key: "decline", label: "Decline" }] : [];
  if (listed.length === 0) return null;
  const first = listed.findIndex((c) => c.key === suggested);
  const ordered = first > 0 ? [listed[first], ...listed.slice(0, first), ...listed.slice(first + 1)] : listed;
  return html`${(max === null ? ordered : ordered.slice(0, max)).map((c) => html`<form class="act" data-action="question-answer" autocomplete="off">${hidden}${c.fields}${btn({ type: "submit", kind: solid && c.key === suggested ? ["sm", "answer"] : ["sm"], label: c.label })}</form>`)}`;
}

/**
 * Issue #1357: the whole answer to one request on its task (the WorkTaskCalm card), one form: each way to answer a row with what
 * it does, then a box for each way that takes words, then one button that opens the preview. `options` are `[{ value, send,
 * label, effect? }]`: `send` the body key the row's value is posted under (`choice`, `decision`), or null for the row whose
 * words alone are the answer, named with a leading `_` so no choice a request names can be taken for it. `words` are `[{ with, label, placeholder, required? }]`, a box sent only while the row of that
 * value is the one picked (`data-with`, `script.mjs` `bodyOf`), which typing in it picks. `suggested` is the row pi would
 * take, or the one its project's council advises (`suggestedBy`, #1240): marked, and picked as the page opens, since nothing is sent before a preview and its Confirm. Without `options` the
 * answer is words alone. `hidden` are further `[name, value, type?]` fields. Labels and effects are model text, escaped here.
 * Its button works once the script has armed it (`scripted`), so without one no words a person wrote land in an address.
 *
 * Issue #1470, a To do's report, whose ways are three actions and take more than words. An option may post an action of its own
 * (`action`, else the form's) and a value that is not the row's (`posts`), and be `picked` where the person already pressed it on the
 * way here. `fields` are the boxes a row takes beside words, `[{ with, cells }]`, each cell `{ name, label, control }` with `control`
 * the kit's own (`input`, `textarea`) at the id `cell(with, name)` names; they show side by side while their row is picked. `anchor`
 * is the form's id, for a link that leads to it (issue #1745: an option with an `href` is one, a row that opens its own answers in the form's place and
 * picks nothing here, and `badge` stands beside a row's name), `also` what stands beside its button, `lands` the page read again once it is made,
 * and `unscripted` what a browser without JavaScript reads, since no write of this console is made without it.
 */
export function requestForm({ action = "parked-answer", hidden = [], options = [], words = [], fields = [], suggested = null, suggestedBy = "pi suggests", id, anchor = null, submit, icon: glyph = "comment", solid = true, also = null, after = null, above = null, extra = null, lands = null, unscripted = "Reading and navigation work without JavaScript; sending an answer requires it." }) {
  const fid = idOf(id, "requestForm");
  if (options.length === 0 && words.length === 0 && fields.length === 0) throw new TypeError("kit.requestForm: a way to answer");
  const values = options.filter((o) => o.href === undefined).map((o) => o.value);
  if (new Set(values).size !== values.length || values.some((v) => !/^[a-z_][a-z0-9-]{0,23}$/.test(v))) throw new TypeError("kit.requestForm: one row a way, each with its own value");
  // Only what is suggested is picked before the person is: with no suggestion nothing is, and the browser asks for one.
  const picked = options.find((o) => o.picked === true)?.value ?? (values.includes(suggested) ? suggested : null);
  const postsTo = (o) => (o.action === undefined ? null : ACTION_RE.test(o.action) ? html` data-action-is="${o.action}"` : (() => { throw new RangeError(`kit.requestForm: an action is a name the script posts, not ${JSON.stringify(o.action)}`); })());
  // What one row posts beside its own key: sent only while it is picked (`data-with`), so rows of two actions share a form (issue #1706).
  const own = options.filter((o) => Array.isArray(o.hidden) && o.hidden.length > 0).map((o) => html`<div data-with="${o.value}" hidden>${o.hidden.map(([k, v, t]) => hiddenOf([k, v, t]))}</div>`);
  const badge = (o) => (given(o.badge) ? html`<span class="wf-tag">${o.badge}</span>` : null);
  const row = (o) => o.href !== undefined ? html`<a class="ny__opt ny__opt--to" href="${hrefOf(o.href, "requestForm")}"><span class="op__r" aria-hidden="true"></span><span><b>${o.label}</b>${given(o.effect) ? html`<small>${o.effect}</small>` : null}</span></a>` : html`<label class="ny__opt${o.value === suggested ? " ny__opt--rec" : ""}"><input type="radio" name="${fid}" value="${o.value}"${o.send === null || o.send === undefined ? null : html` data-key="${o.send}"`}${o.posts === undefined ? null : html` data-posts="${o.posts}"`}${postsTo(o)}${o.value === picked ? html` checked` : picked === null ? html` required` : null}><span><b>${o.label}</b>${o.value === suggested ? html`<em>${suggestedBy}</em>` : null}${badge(o)}${given(o.effect) ? html`<small>${o.effect}</small>` : null}</span></label>`;
  const box = (w, i) => {
    const at = `${fid}-w${i + 1}`;
    return html`<div class="field"${w.with === undefined ? null : html` data-with="${w.with}"`}><label for="${at}">${w.label}</label>${textarea({ id: at, name: "text", value: w.value ?? "", rows: w.rows ?? 2, maxlength: ANSWER_MAX, placeholder: w.placeholder, required: w.with === undefined && w.required === true })}</div>`;
  };
  const boxes = words.map(box);
  const rows = fields.map((f) => f.html !== undefined ? html`<div class="field"${f.with === undefined ? null : html` data-with="${f.with}"`}>${typeof f.html === "function" ? f.html(cellId(fid, f.with ?? "", f.name ?? "more")) : f.html}</div>` : html`<div class="field field-row"${f.with === undefined ? null : html` data-with="${f.with}"`}>${f.cells.map((c) => html`<div><label for="${cellId(fid, f.with ?? "", c.name)}">${c.label}</label>${c.control(cellId(fid, f.with ?? "", c.name))}</div>`)}</div>`);
  return html`<form class="act ny ny--full"${anchor === null ? null : html` id="${idOf(anchor, "requestForm")}"`} data-action="${action}" autocomplete="off"${lands === null ? null : html` data-lands="${hrefOf(lands, "requestForm")}"`} data-slot-here>${hidden.map(([k, v, t]) => hiddenOf([k, v, t]))}${own.length === 0 ? null : own}${above}${options.length === 0 ? null : html`<div class="ny__opts" role="radiogroup" aria-label="Your answer">${options.map(row)}</div>`}${boxes}${rows}${extra}<div class="ny__acts">${btn({ type: "submit", kind: solid ? ["sm", "answer"] : ["sm"], icon: glyph, label: submit, scripted: true })}${also}${given(after) ? html`<span class="ny__after">${after}</span>` : null}</div><noscript><p>${unscripted}</p></noscript></form>`;
}

/** The id of one box of a request's form, from the form's, its row's value and its name. */
const cellId = (fid, row, name) => `${fid}${row === "" ? "" : `-${row.replace(/^_/, "")}`}-${name}`;

/** A choice question's key, as the contract holds one (issue #1165). */
const CHOICE_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/;

/**
 * Issue #1165: one form per choice of a choice question, each posting `action` with `hidden`, `decision` (when given),
 * and the choice's key. A choice is `{ key, label? }`: its button reads the label (model text, escaped as every value
 * here is, and an operator's view only), or the key where the label was not read.
 */
function choiceForms({ action, hidden, decision = null, choices, who }) {
  const listed = (Array.isArray(choices) ? choices : []).filter((c) => typeof c?.key === "string" && CHOICE_KEY_RE.test(c.key));
  if (listed.length === 0) throw new TypeError(`kit.${who}: a choice question's choices`);
  return html`<div class="qform__act">${listed.map((c) => html`<form class="act qform" data-action="${action}" autocomplete="off">${hidden}${decision === null ? null : hiddenOf(["decision", decision])}${hiddenOf(["choice", c.key])}${btn({ type: "submit", kind: "answer", label: typeof c.label === "string" && c.label !== "" ? c.label : c.key })}</form>`)}</div>`;
}

/**
 * Issue #917: the answer to a fresh-mode question, by its record's id and the generation the page drew (the action
 * refuses a question asked again since). `options` is the question's: `free-text` draws one answer box,
 * `approve-decline` an approve form and a decline form with an optional reason, and `choice` (issue #1165) one button per
 * choice (`choices`, `[{ key, label? }]`). A To do (`todo`, issue #1470) is reported and never answered, so it gets no form
 * here at all: a box for words would settle it wrongly. Each posts `question-answer` through the same preview and Confirm every
 * answer takes; nothing is sent before Confirm.
 */
export function questionAnswerForms({ questionId, generation, options, choices = null, id, hint = null }) {
  const fid = idOf(id, "questionAnswerForms");
  if (!/^[a-f0-9]{64}$/.test(String(questionId ?? "")) || !Number.isSafeInteger(generation) || generation < 1) throw new TypeError("kit.questionAnswerForms: a question id and its generation");
  if (options === "todo") return null;
  const hidden = html`${hiddenOf(["questionId", questionId])}${hiddenOf(["generation", generation, "int"])}`;
  if (options === "choice") {
    const said = given(hint) ? html`<p class="field__hint" id="${idOf(`${fid}-hint`, "questionAnswerForms")}">${hint}</p>` : null;
    return html`${choiceForms({ action: "question-answer", hidden, decision: "choice", choices, who: "questionAnswerForms" })}${said}`;
  }
  if (options === "approve-decline") {
    return html`<form class="act qform" data-action="question-answer" autocomplete="off">${hidden}${hiddenOf(["decision", "approve"])}${btn({ type: "submit", kind: "primary", icon: "done", label: "Preview approval" })}</form><form class="act qform" data-action="question-answer" autocomplete="off">${hidden}${hiddenOf(["decision", "decline"])}<label for="${fid}">Reason for declining (optional)</label>${textarea({ id: fid, name: "text", rows: 2, maxlength: ANSWER_MAX, placeholder: "Why not?" })}${btn({ type: "submit", kind: "danger", label: "Preview decline" })}</form>`;
  }
  const said = given(hint) ? html`<p class="field__hint" id="${idOf(`${fid}-hint`, "questionAnswerForms")}">${hint}</p>` : null;
  return html`<form class="act qform" data-action="question-answer" autocomplete="off">${hidden}<label class="sr" for="${fid}">Your answer</label>${textarea({ id: fid, name: "text", rows: 3, maxlength: ANSWER_MAX, placeholder: "Write your answer", required: true, describedBy: given(hint) ? `${fid}-hint` : null })}<div class="qform__act">${btn({ type: "submit", kind: "answer", icon: "comment", label: "Preview the answer" })}</div>${said}</form>`;
}

/** Issue #917: the operator's withdraw of a question (the `question-withdraw` action), through preview and Confirm. */
export function questionWithdrawForm({ questionId, generation, label = "Withdraw the question" }) {
  if (!/^[a-f0-9]{64}$/.test(String(questionId ?? "")) || !Number.isSafeInteger(generation) || generation < 1) throw new TypeError("kit.questionWithdrawForm: a question id and its generation");
  return html`<form class="act qform" data-action="question-withdraw" autocomplete="off">${hiddenOf(["questionId", questionId])}${hiddenOf(["generation", generation, "int"])}${btn({ type: "submit", kind: "ghost", label })}</form>`;
}

/**
 * A link out of the console (a run's issue on its forge, a reasons docs page): `href` a canonical sandbox opener URI or an http(s) URL in its own
 * canonical form with no user name (`outHrefOf`; every link `forgeLinkOf` and `docsHref` build is one), drawn as the
 * design's link (`code` sets it in the code face), opening in a new tab that gets no handle on this window and no
 * Referer. The attributes are written in exactly the order `console-pages-harness.mjs`'s outbound-link rule reads
 * (`href`, then `rel="noreferrer noopener"`, then `target="_blank"`, last), the one shape of reference to another host
 * a page may carry. `btn` (a `btn` kind or a list of them, as `btn` takes) draws the link as that button instead,
 * a ghost one beside a primary, the same link otherwise.
 */
export function outLink({ href, label, code = false, btn: kind = null, icon: glyph = null }) {
  const kinds = kind === null ? [] : Array.isArray(kind) ? kind : [kind];
  for (const k of kinds) if (!BTN_KINDS.includes(k)) throw new RangeError(`kit.outLink: unknown button kind ${JSON.stringify(k)} (one of ${BTN_KINDS.join(", ")})`);
  const cls = kind === null ? classes("link", code && "code") : classes("btn", ...kinds.map((k) => `btn--${k}`), code && "code");
  return html`<a class="${cls}" href="${outHrefOf(href, "outLink")}" rel="noreferrer noopener" target="_blank">${glyph === null ? null : icon(glyph, { size: "sm" })}${label}</a>`;
}

/**
 * Issue #1356: a Needs you item's reference, plain text in the one element that cuts it (`.ny__ref`: an ellipsis, and the
 * whole reference in its title, or `title` where the words name it otherwise), a link where it has a page. Never an inline element inside the cut one: that box would
 * stand past a narrow screen's edge however its text is cut. An `out` link leaves the console as `outLink`'s do, its
 * checks and all.
 */
export function needRef({ ref, title = null, href = null, out = false }) {
  const words = String(ref);
  const whole = typeof title === "string" && title !== "" ? title : words;
  if (typeof href === "string" && out) return html`<a class="ny__ref" title="${whole}" href="${outHrefOf(href, "needRef")}" rel="noreferrer noopener" target="_blank">${words}</a>`;
  if (typeof href === "string") return html`<a class="ny__ref" title="${whole}" href="${href}">${words}</a>`;
  return html`<span class="ny__ref" title="${whole}">${words}</span>`;
}

/**
 * The path of a console page with its query (`{ key: value }`, a value list repeated, null and "" left out, or a
 * `URLSearchParams`), from a page table shaped like `pages.mjs` `PAGES`; null when the table has no such page.
 */
export function pageHref(pages, name, query = null) {
  if (pages === null || typeof pages !== "object" || typeof name !== "string" || !Object.hasOwn(pages, name)) return null;
  // Issue #1259: a page whose path carries its subject (`/automation/triggers/:index`) takes it out of the query.
  return fillPath(name, pages[name]?.path, query);
}

/** Phase chapters: the current phase has bounded item ticks; unknown or large totals remain a plain bar. */
export function phases({ names, index = 0, done = null, total = null }) {
  if (!Array.isArray(names) || names.length > 64 || names.some((n) => typeof n !== "string")) throw new TypeError("kit.phases: names is a list of at most 64 phase names");
  const current = Number.isSafeInteger(index) && index >= 0 ? index : 0;
  const ticks = Number.isSafeInteger(total) && total > 0 && total <= 32 && Number.isSafeInteger(done) && done >= 0;
  return html`<ol class="phases" aria-label="Run phases">${names.map((name, i) => html`<li${i < current ? html` class="is-done"` : i === current ? html` class="is-now" aria-current="step"` : null}><span class="bar" aria-hidden="true">${i === current && ticks ? Array.from({ length: total }, (_, t) => html`<i${t < done ? html` class="on"` : null}></i>`) : null}</span><span class="name">${name}</span></li>`)}</ol>`;
}

/** Stripes say explicitly that the worker supplied no numerical progress. */
export function noProgress(label = "The worker reports no progress.") {
  return html`<span class="pnone" role="img" aria-label="${label}"></span><p class="card__sub">${label}</p>`;
}
