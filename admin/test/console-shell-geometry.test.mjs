import assert from "node:assert/strict";
import { test } from "node:test";
import { DEVICE_PARTS, FRAME_SIDES, PHONE_SIDES, SHELL_LAYOUT, SHELL_SIZES, contentWidth, shellMedia, windowFor, windowWas } from "../src/console/shell-geometry.mjs";
import { CONSOLE_CSS, PAGE_STYLESHEETS } from "../src/console/style.mjs";
import { COLS_DOCK_MAX, DOCK_NARROW_MAX, OWN_COLUMNS, WIDE_COLS_DOCK_MAX } from "../src/console/chat-css.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";

// The one shell's geometry (issue #1356, `shell-geometry.mjs`): what the sidebar leaves a page, and the page breakpoints
// moved to where the content is as wide as it was measured beside no sidebar.

test("the content is the window less the sidebar (220 px up to 1180, 248 above) and main's 56 px of sides", () => {
  assert.equal(contentWidth(761), 761 - 220 - 56);
  assert.equal(contentWidth(1180), 904);
  assert.equal(contentWidth(1181), 877, "the sidebar widens by 28 px at 1181, so the content narrows by as much");
  assert.equal(contentWidth(1440), 1440 - 248 - 56);
  for (const bad of [760, 375, 761.5, "800", null]) assert.throws(() => contentWidth(bad), /not a window above a phone/, String(bad));
});

test("windowFor: the widest window whose content is at most so wide, and a throw where one max-width cannot say it", () => {
  for (let content = 485; content <= 2000; content += 1) {
    let want;
    try {
      want = windowFor(content);
    } catch (e) {
      // Only the content widths both sides of the sidebar's step reach.
      assert.match(e.message, /both sides of the sidebar's step/);
      assert.ok(content > contentWidth(1181) - 1 && content < contentWidth(1180), `${content}`);
      continue;
    }
    // Every window above a phone up to it has the content at most so wide, and the next one has more.
    for (let w = SHELL_LAYOUT.phoneMax + 1; w <= want; w += 37) assert.ok(contentWidth(w) <= content, `${content}: ${w}`);
    assert.ok(contentWidth(want) <= content && contentWidth(want + 1) > content, `${content}: ${want}`);
  }
  assert.throws(() => windowFor(484), /narrower than any window above a phone/);
  assert.throws(() => windowFor(890), /both sides of the sidebar's step/);
  assert.throws(() => windowFor(900.5), /not a content width/);
});

test("windowWas: a breakpoint measured as a window beside no sidebar, its content the window less the old frame's 48 px", () => {
  assert.equal(FRAME_SIDES, 48);
  assert.equal(windowWas(760), 988, "a phone's content, 712 px");
  assert.equal(windowWas(1199), 1455);
  assert.equal(windowWas(1100), 1356);
  assert.equal(windowWas(900), 1128);
  for (const before of [900, 1000, 1100, 1119, 1180, 1199, 1200, 1440, 1500]) assert.equal(contentWidth(windowWas(before)), before - FRAME_SIDES, `${before}`);
});

test("shellMedia moves a page's breakpoints to its content's windows: a phone's widest to 988, a narrower one to the band too", () => {
  assert.equal(PHONE_SIDES, 32);
  assert.equal(shellMedia("@media (max-width: 1100px){.a{width:1100px}}"), "@media (max-width: 1356px){.a{width:1100px}}", "a declaration's px never moves");
  assert.equal(shellMedia("@media(max-width:1100px) { .a{} }"), "@media(max-width: 1356px) { .a{} }");
  assert.equal(shellMedia("@media (min-width: 1600px){.a{}}"), `@media (min-width: ${windowWas(1599) + 1}px){.a{}}`, "the first window wide enough, as before");
  assert.equal(shellMedia("@media (max-width: 1100px) and (min-width: 761px){.a{}}"), "@media (max-width: 1356px) and (min-width: 989px){.a{}}");
  assert.equal(shellMedia("@media not all and (min-width: 1440px){.a{}}"), `@media not all and (min-width: ${windowWas(1439) + 1}px){.a{}}`);
  // A page's phone layout: up to the window whose content is a phone's, and "not a phone" from the next.
  assert.equal(shellMedia("@media (max-width: 760px){.a{}}"), "@media (max-width: 988px){.a{}}");
  assert.equal(shellMedia("@media not all and (max-width: 760px){.a{}}"), "@media not all and (max-width: 988px){.a{}}");
  assert.equal(shellMedia("@media(min-width:761px){.a{}}"), "@media(min-width: 989px){.a{}}");
  // Narrower than a phone's widest: a phone's own, and the band's windows whose content is as narrow (600 - 32 + 276).
  assert.equal(shellMedia("@media (max-width: 600px){.a{}}"), "@media (max-width: 600px), (min-width: 761px) and (max-width: 844px){.a{}}");
  assert.equal(contentWidth(844), 600 - PHONE_SIDES);
  assert.equal(shellMedia("@media (max-width: 500px){.a{}}"), "@media (max-width: 500px){.a{}}", "no window above a phone has so little");
  for (const odd of ["@media (max-width: 600px) and (min-width: 300px){.a{}}", "@media (min-width: 500px){.a{}}"]) assert.throws(() => shellMedia(odd), /cannot move/, odd);
  for (const kept of ["@media (prefers-color-scheme: dark){.a{}}", ".a{max-width:1100px}"]) assert.equal(shellMedia(kept), kept, kept);
  // A phone block that hides only what a phone lacks the means for (the sandboxes page's native opener) is the device's.
  assert.deepEqual(DEVICE_PARTS, ["sandbox-opener", "sandbox-browser"]);
  const device = '@media (max-width: 760px){body[data-page="sandboxes"] .sandbox-opener,body[data-page="sandboxes"] .sandbox-browser{display:none !important}}';
  assert.equal(shellMedia(device), device);
  assert.equal(shellMedia('@media (max-width: 760px){.sandbox-opener{display:none}.sx-form{gap:0}}'), "@media (max-width: 988px){.sandbox-opener{display:none}.sx-form{gap:0}}", "a block with anything else in it is the page's");
  assert.ok(CONSOLE_CSS.includes('@media (max-width: 760px){body[data-page="sandboxes"] .sandbox-opener,body[data-page="sandboxes"] .sandbox-browser{display: none !important;}}'), "as served");
});

test("the served stylesheet: tokens, bundle.css and the shell's rules keep the window's breakpoints, every page stylesheet moves", () => {
  for (const css of PAGE_STYLESHEETS) assert.ok(CONSOLE_CSS.includes(shellMedia(css)));
  const widths = (css) => [...css.matchAll(/@media[^{]*\{/g)].flatMap((m) => [...m[0].matchAll(/\((?:max|min)-width:\s*(\d+)px\)/g)].map((w) => Number(w[1])));
  // After the shell's own rules, every page width is a moved one, or one narrower than a phone's widest with the band's.
  const DEVICE = '@media (max-width: 760px){body[data-page="sandboxes"] .sandbox-opener,body[data-page="sandboxes"] .sandbox-browser{display: none !important;}}';
  const pages = PAGE_STYLESHEETS.map(shellMedia).join("\n").replace(DEVICE, "");
  const moved = new Set(PAGE_STYLESHEETS.flatMap(widths).flatMap((w) => (w < SHELL_LAYOUT.phoneMax ? [w, SHELL_LAYOUT.phoneMax + 1, w - PHONE_SIDES + 276] : [windowWas(w), windowWas(w - 1) + 1].filter(Number.isFinite))));
  for (const w of widths(pages)) assert.ok(moved.has(w), `${w}`);
  assert.ok(!/\(max-width: ?760px\)/.test(pages), "no page's phone layout stops at a phone's own width");
  // The dock's narrow breakpoint, as the stylesheet serves it and as the script reads it, is one width.
  assert.ok(CONSOLE_CSS.includes(`@media (max-width: ${windowWas(DOCK_NARROW_MAX)}px) {\n  .page--chat-open { padding-right: 0; }`));
  assert.ok(CONSOLE_SCRIPT.includes(`window.matchMedia("(max-width: ${windowWas(DOCK_NARROW_MAX)}px)")`));
  assert.ok(!CONSOLE_SCRIPT.includes("1199px"));
  assert.deepEqual(SHELL_SIZES, { side: 248, sideNarrow: 220, sides: 56 });
});

test("issue #1495: a two-column page stands in one column beside the open dock until its main column keeps 490 px", () => {
  // Every width from the stylesheet the console serves, never typed here: the dock's padding, the side columns and the gap.
  const px = (re, what) => {
    const m = re.exec(CONSOLE_CSS);
    assert.ok(m, what);
    return Number(m[1]);
  };
  const dock = px(/\.page--chat-open \{ padding-right: (\d+)px; \}/, "the open dock's width");
  const sideW = px(/--side-w: ?(\d+)px/, "--side-w");
  const wideW = px(/\.cols--wide-side \{ grid-template-columns: minmax\(0, 1fr\) (\d+)px; \}/, "the wide side column");
  const gapVar = /\.cols \{ display: grid; grid-template-columns: minmax\(0, 1fr\) var\(--side-w\); gap: var\((--[a-z0-9-]+)\);/.exec(CONSOLE_CSS)?.[1];
  assert.ok(gapVar, ".cols' gap");
  const gap = px(new RegExp(`${gapVar}: ?(\\d+)px`), gapVar);
  const main = (w, side) => contentWidth(w) - dock - side - gap;
  assert.equal(contentWidth(1440) - dock, 716, "the page beside the dock at 1,440, as measured");
  assert.equal(main(1440, sideW), 230, "the main column it squeezed at 1,440");
  for (const [max, side, cls] of [[COLS_DOCK_MAX, sideW, ".cols"], [WIDE_COLS_DOCK_MAX, wideW, ".cols--wide-side"]]) {
    const served = windowWas(max);
    assert.ok(main(served, side) < 490 && main(served + 1, side) >= 490, `${cls}: one column to ${served} px, two from where the main column keeps 490`);
    // Every two-column page but those that set columns of their own (`OWN_COLUMNS`).
    const not = OWN_COLUMNS.map((c) => `:not(.${c})`).join("");
    assert.ok(CONSOLE_CSS.includes(`@media (min-width: ${windowWas(DOCK_NARROW_MAX) + 1}px) and (max-width: ${served}px) { .page--chat-open ${cls}${not} { grid-template-columns: minmax(0, 1fr); } }`), `${cls} as served`);
  }
  // Each layout left be sets its own columns in the served stylesheet; setup's and config's do not at these widths, so they stack.
  for (const c of OWN_COLUMNS) assert.ok(new RegExp(`\\.${c}\\b[^{}]*\\{[^}]*grid-template-columns`).test(CONSOLE_CSS), `${c} sets its own columns`);
  for (const c of ["setup-layout", "config-layout"]) assert.equal(OWN_COLUMNS.includes(c), false, `${c} stacks beside the dock`);
});
