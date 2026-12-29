/**
 * The one shell's geometry (issue #1356, the WorkShell card) and what it leaves a page, in CSS pixels. A leaf: the
 * stylesheet modules and the width check read it, and `page-css.mjs` imports the stylesheet modules, so this imports
 * none of them.
 *
 * `SHELL_LAYOUT` is bundle.css's breakpoints, which the stylesheet test pins, the first two the shell's own. At `phoneMax` and below the sidebar is
 * a row with the pi-dispatch mark alone, the phone's tab bar holds the way round, and the top line keeps only the live
 * pill's 16 px slot. At `narrowMax` and below the sidebar narrows from 248 px to 220 px. Nothing the browser script
 * changes moves either, so the shell keeps its size whatever the stream says. `rowsMax` is a page's (Fleet > Network, issue #1416): its
 * table needs 948 px of card, which the shell leaves it from 1280 px, so at `rowsMax` and below each of its rows is a block.
 *
 * `SHELL_SIZES` is the rest of bundle.css's shell a page's width depends on: the sidebar's two widths and `.wf-main`'s
 * sides (28 px each) above a phone. `FRAME_SIDES` is the old frame's (the pill bar's `.page`, 24 px each side), which
 * every page breakpoint before #1356 was measured in.
 *
 * WHY A PAGE'S BREAKPOINTS MOVE. Each page's breakpoints above a phone were measured on its content: the overview's
 * two columns from where a KPI card holds its rows, the audit log's stacked rows up to where the table fits, and so on,
 * with the content the window less the old frame's 48 px. The sidebar takes 220 or 248 px more, so a breakpoint kept at
 * its window width would switch layouts with up to 256 px less room than it was measured with: the fleet's side
 * column ran 63 px past an 800 px window. `shellMedia` moves each such breakpoint, as the console serves it, to the
 * window at which the content is as wide again (`windowWas`), so the measurements behind it still hold. That holds for
 * a page's phone layout too: it was measured on a phone's content, at most 712 px beside the old frame's sides above a
 * phone, and a window up to 988 px leaves no more beside the sidebar, so a page's `max-width: 760px` serves to 988 px
 * (`windowWas(760)`; on a phone itself nothing changes, since `.wf-main`'s phone sides are the old frame's, 32 px). A
 * breakpoint narrower than a phone's widest (600 px, a phone's own) serves on a phone as written and also from 761 px
 * up to where the band's content is as narrow (`PHONE_SIDES`). A page's source keeps the width it was measured at,
 * which several stylesheets pasted from the design folder must (the console pastes them, it never edits them).
 *
 * WHY NOT A CONTAINER QUERY. The content is the window less fixed parts (the sidebar and the sides), so a query on the
 * window says what one on `<main>` would, at the console's browser floor, and without making `<main>` a container (a
 * container's own rules cannot query it, and many page rules style `main` itself).
 */
export const SHELL_LAYOUT = Object.freeze({ phoneMax: 760, narrowMax: 1180, rowsMax: 1279 });
export const SHELL_SIZES = Object.freeze({ side: 248, sideNarrow: 220, sides: 56 });
export const FRAME_SIDES = 48;
/** Both frames' sides on a phone (bundle.css's `.page` and `.wf-main`, 16 px each), so a phone's content never changed. */
export const PHONE_SIDES = 32;

/** The page's content width (`.wf-main` less its sides) in a window `width` px wide above a phone. */
export function contentWidth(width) {
  if (!Number.isInteger(width) || width <= SHELL_LAYOUT.phoneMax) throw new RangeError(`shell: not a window above a phone: ${width}`);
  return width - (width > SHELL_LAYOUT.narrowMax ? SHELL_SIZES.side : SHELL_SIZES.sideNarrow) - SHELL_SIZES.sides;
}

/**
 * The widest window above a phone whose content is at most `content` px wide: what a `max-width` breakpoint measured
 * on content becomes. The content is not monotonic in the window (it drops by 28 px from 1180 to 1181 px, where the
 * sidebar widens), so a content width that both sides of that step reach (877 to 903 px) is one no single `max-width`
 * can say, and it throws: pick another.
 */
export function windowFor(content) {
  if (!Number.isInteger(content)) throw new RangeError(`shell: not a content width: ${content}`);
  const wide = content + SHELL_SIZES.side + SHELL_SIZES.sides;
  const narrow = content + SHELL_SIZES.sideNarrow + SHELL_SIZES.sides;
  if (narrow <= SHELL_LAYOUT.phoneMax) throw new RangeError(`shell: ${content} px of content is narrower than any window above a phone gives`);
  if (wide <= SHELL_LAYOUT.narrowMax) return narrow;
  if (narrow < SHELL_LAYOUT.narrowMax) throw new RangeError(`shell: ${content} px of content is reached on both sides of the sidebar's step, so no one max-width says it`);
  return wide;
}

/** `windowFor` for a breakpoint measured as a window in the old frame: `before` less its 48 px of sides. */
export function windowWas(before) {
  return windowFor(before - FRAME_SIDES);
}

/**
 * The parts of a page a phone lacks the means for, whatever room it has: the sandboxes page's native opener and its
 * browser attachment need a desktop's protocol handler and a desktop browser (docs/console.md: "windows 760 pixels wide or
 * narrower retain the native command"). A phone block holding only these hides them on a phone, the device, so it keeps
 * the window's width.
 */
export const DEVICE_PARTS = Object.freeze(["sandbox-opener", "sandbox-browser"]);

/** Whether the `@media` block whose body starts at `from` in `css` names only `DEVICE_PARTS`, every selector of it. */
function devicesOnly(css, from) {
  let depth = 1;
  let end = from;
  while (end < css.length && depth > 0) {
    if (css[end] === "{") depth += 1;
    else if (css[end] === "}") depth -= 1;
    end += 1;
  }
  const selectors = [...css.slice(from, end - 1).matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].replace(/\([^()]*\)/g, "").split(",").map((s) => s.trim()));
  const device = new RegExp(`\\.(?:${DEVICE_PARTS.join("|")})$`);
  return selectors.length > 0 && selectors.every((s) => device.test(s));
}

/**
 * `css` with every `@media` width moved to where the content is as wide as it was measured (see the header):
 * `(max-width: N)` from a phone's widest up to `windowWas(N)`, `(min-width: N)` above it to one past `windowWas(N - 1)`,
 * and a query that is a lone `(max-width: N)` below a phone's widest to itself or the band's windows with as little
 * content. Any other form below a phone's widest throws, so a new one cannot move wrongly in silence. A block that hides
 * only parts a phone lacks the means for (`DEVICE_PARTS`) keeps its width. A declaration's px never moves.
 */
export function shellMedia(css) {
  const { phoneMax } = SHELL_LAYOUT;
  const text = String(css);
  return text.replace(/@media([^{]*)\{/g, (whole, prelude, at) => {
    if (devicesOnly(text, at + whole.length)) return whole;
    const lone = /^\s*\(max-width:\s*(\d+)px\)\s*$/.exec(prelude);
    if (lone && Number(lone[1]) < phoneMax) {
      const band = Number(lone[1]) - PHONE_SIDES + SHELL_SIZES.sideNarrow + SHELL_SIZES.sides;
      return band <= phoneMax ? whole : `@media (max-width: ${lone[1]}px), (min-width: ${phoneMax + 1}px) and (max-width: ${band}px){`;
    }
    const moved = prelude.replace(/\((max|min)-width:\s*(\d+)px\)/g, (feature, side, n) => {
      const px = Number(n);
      if (side === "max" && px >= phoneMax) return `(max-width: ${windowWas(px)}px)`;
      if (side === "min" && px > phoneMax) return `(min-width: ${windowWas(px - 1) + 1}px)`;
      throw new RangeError(`shell: a page breakpoint this cannot move: @media${prelude}`);
    });
    return `@media${moved}{`;
  });
}

/**
 * The widest window that gets a page's phone layout: the one whose content beside the sidebar is as narrow as a phone's
 * was (988 px). The browser script and the page checks that ask "is this page laid out as on a phone" read it; the
 * shell's own phone (`SHELL_LAYOUT.phoneMax`) is the window's, and a device is emulated as a phone only at or below it.
 */
export const PAGE_PHONE_MAX = windowWas(SHELL_LAYOUT.phoneMax);
