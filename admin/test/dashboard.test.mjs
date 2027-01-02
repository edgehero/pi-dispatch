import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { FORGE_JOB_RETENTION_DAYS, LOCAL_JOB_KEPT_FAILED_S } from "@edgehero/pi-dispatch/retention";
import { stripAnsi, visibleLen } from "../src/style.mjs";

/**
 * The live dashboard overlay. `makeDashboard` takes one injection seam -- `deps` (fetchSnapshot + the
 * pause/resume/dispose actions) -- so every test here runs fully offline against a canned snapshot and
 * spies, never opening a Redis connection. Loaded through pi's own jiti (the production extension loader),
 * since the component is authored in erasable TS.
 */
const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
const { createJiti } = piRequire("jiti");
const jiti = createJiti(import.meta.url);
const dashboardPath = fileURLToPath(new URL("../src/dashboard.ts", import.meta.url));
const { makeDashboard, renderRunList, targetUrl, createDashboardDeps, FAILED_KEPT_TEXT } = await jiti.import(dashboardPath);

const flush = () => new Promise((resolve) => setImmediate(resolve));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const fakeTui = () => ({ requestRender() {} });

// The one instant every canned render is stamped with. Matches the fixture dates below rather than being a
// second unrelated date, so a reader comparing a rendered clock against a run's `endedAt` sees one timeline.
const AT = Date.UTC(2026, 6, 21, 12, 0, 0);

const SNAPSHOT = {
  queue: { pausedState: true, counts: { waiting: 2, active: 1, paused: 0, delayed: 0, failed: 3 }, workers: 1 },
  budget: { day: 5, week: 0, month: 0 },
  settings: { path: "/s", overlay: { model: "claude-x", dailyCap: 25 } },
  runs: [
    {
      jobId: "j1",
      target: "o/r#5",
      flow: "fix",
      outcome: "completed",
      reason: null,
      turns: 4,
      tokens: { input: 4000, output: 1000, total: 5000, cost: 0.0523 },
      endedAt: "2026-07-21T00:00:00.000Z",
    },
  ],
  schedulers: [{ key: "s1", next: Date.UTC(2026, 6, 21, 0, 0, 0), overdueMs: 5000 }],
};

function cannedDeps(overrides = {}) {
  return {
    fetchSnapshot: async () => SNAPSHOT,
    pause: async () => {},
    resume: async () => {},
    dispose: async () => {},
    // An INJECTED clock, on the seam `makeDashboard` already reads (`deps.now`, dashboard.ts). Without it
    // every render stamps the status header with `Date.now()`, so two renders that straddle a second differ
    // by one character -- and the tests that compare two renders BYTE FOR BYTE then fail on the clock cell
    // while claiming something about images or rows. Measured at 1 in 40 runs before this, in a suite
    // `contract-tests` ran three times per job then. The panel's own issue #293 test already made this point
    // about the header; this is the harness half, so no canned render takes the wall clock at all.
    now: () => AT,
    ...overrides,
  };
}

test("renders every section from the last snapshot, reusing the command renderers", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  // The colored LIST layout (rendered plain here — no theme passed, so PLAIN_THEME, no ANSI).
  assert.match(out, /PAUSED/, "the status header shows the paused state");
  assert.match(out, /2 waiting/, "counts line");
  assert.match(out, /1 workers/, "worker count");
  assert.match(out, /5\/25/, "the day spend meter shows reserved/cap");
  assert.match(out, /j1/, "last runs");
  assert.match(out, /model claude-x/, "settings summary");
  assert.match(out, /p\/r pause/, "key hints (the merged pause\/resume pair, issue #54)");
  assert.match(out, /q quit/, "key hints");
});

test("the footer advertises i insights unclipped at 80; c/g are inert; i resolves with the openInsights action", async () => {
  // The consolidation pins (issue #181): the analytics views left the terminal for the page, so the
  // footer names the one door, the old entry keys do nothing, and `i` resolves the overlay with the
  // done-action index.ts turns into a notice of the console's spend screen address between overlays (the addTrigger
  // route).
  let resolved = "unset";
  const comp = makeDashboard({ paths: {}, done: (r) => { resolved = r; }, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();

  const footer = comp.render(80).map(stripAnsi).find((l) => l.includes("q quit"));
  assert.ok(footer, "the LIST footer renders");
  assert.match(footer, /i insights/, "the insights key is advertised");
  assert.doesNotMatch(footer, /c costs|g graph/, "the removed views' keys are not");
  assert.ok(!footer.includes("…"), "the width-80 footer fits with no ellipsis glyph");

  for (const key of ["c", "g"]) {
    comp.handleInput(key);
    await flush();
    assert.match(stripAnsi(comp.render(80).join("\n")), /pi-dispatch/, `${key} stays on the LIST -- inert, not a hidden view`);
  }

  comp.handleInput("i");
  await flush();
  assert.deepEqual(resolved, { action: "openInsights" }, "i closes the overlay carrying the action");
});

test("the LIST shows a PAUSE WINDOWS section and marks an active window with a resume countdown", async () => {
  const snap = { ...SNAPSHOT, pauseWindows: { windows: [{ scope: "acme/web", from: "00:00", to: "23:59", tz: "UTC", fromMin: 0, toMin: 1439 }] } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const out = comp.render(90).join("\n");
  await comp.dispose();
  assert.match(out, /PAUSE WINDOWS/, "the pause-windows section renders");
  assert.match(out, /acme\/web/, "the window's scope");
  assert.match(out, /resumes in/, "an all-day window is active now -> resume countdown");
});

test("the LIST says a pause-windows file it cannot read, and says none only of a file that is not there or holds none", async () => {
  const draw = async (pauseWindows) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, pauseWindows }) }) });
    await flush();
    const out = stripAnsi(comp.render(100).join("\n"));
    await comp.dispose();
    return out;
  };
  const unread = await draw({ unreadable: "EACCES" });
  assert.match(unread, /\(pause-windows file cannot be read: EACCES\)/);
  // The scoped-limits section follows the same rule.
  const limits = async (scopedLimits) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, scopedLimits }) }) });
    await flush();
    const out = stripAnsi(comp.render(100).join("\n"));
    await comp.dispose();
    return out;
  };
  const unreadLimits = await limits({ unreadable: "EACCES" });
  assert.match(unreadLimits, /\(scoped-limits file cannot be read: EACCES\)/);
  assert.ok(!unreadLimits.includes("(no scoped limits"));
  const noLimits = await limits({ missing: true });
  assert.ok(noLimits.includes("(no scoped limits") && !noLimits.includes("scoped-limits file cannot be read"));
  assert.ok(!unread.includes("(no pause windows"));
  for (const none of [{ missing: true }, { windows: [] }]) {
    const out = await draw(none);
    assert.match(out, /\(no pause windows/, JSON.stringify(none));
    assert.ok(!out.includes("cannot be read"), JSON.stringify(none));
  }
});

test("with a theme, the framed LIST is colored (ANSI present) but every line still fits the width", async () => {
  // A theme whose fg/bold emit real SGR, so the overlay is colored and the width stays ANSI-aware.
  const theme = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, theme, deps: cannedDeps() });
  await flush();
  const lines = comp.render(80);
  await comp.dispose();

  assert.ok(lines.some((l) => l.includes("\x1b[")), "the overlay applies ANSI color");
  for (const l of lines) {
    assert.equal(visibleLen(l), 80, `every framed line is exactly 80 visible cols: ${JSON.stringify(stripAnsi(l))}`);
  }
  assert.match(stripAnsi(lines.join("\n")), /PAUSED/, "plain content survives under the color");
});

test("paths.asciiGlyphs threads into the overlay styler: the frame degrades with the panel, together", async () => {
  // PI_DISPATCH_ASCII used to flip panel.mjs' table but not the overlay's own frame glyphs -- the
  // half-ASCII gap the old dashboard comment deferred. The opt-in is per styler instance on purpose
  // (setGlyphs must not restyle overlays behind a styler's back), so the thread is paths -> makeStyler.
  const comp = makeDashboard({ paths: { asciiGlyphs: true }, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const ascii = comp.render(80);
  await comp.dispose();
  assert.ok(ascii[0].startsWith("+"), "ascii corners frame the overlay");
  const joined = ascii.join("\n");
  assert.ok(!joined.includes("┌") && !joined.includes("│") && !joined.includes("├"), "no frame box-drawing glyph leaks through the ascii overlay");

  const comp2 = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const box = comp2.render(80);
  await comp2.dispose();
  assert.ok(box[0].startsWith("┌"), "no opt-in keeps the box-drawing default, byte-identically");
});

test("before the first fetch resolves it renders a loading panel, not a crash", () => {
  // A fetch that never resolves: the panel must still render (from the null snapshot) synchronously.
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: () => new Promise(() => {}) }),
  });
  const out = comp.render(80).join("\n");
  comp.dispose();
  assert.match(out, /loading/);
  assert.match(out, /\[p\]ause/);
});

test("a throwing fetch degrades the whole panel to one unreachable line", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => {
        throw new Error("down");
      },
    }),
  });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(out, /unreachable \(down\)/);
});

test("p pauses and r resumes on the held queue, each refreshing the snapshot", async () => {
  let paused = 0;
  let resumed = 0;
  let fetches = 0;
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => {
        fetches++;
        return SNAPSHOT;
      },
      pause: async () => {
        paused++;
      },
      resume: async () => {
        resumed++;
      },
    }),
  });
  await flush();
  const afterInit = fetches;

  comp.handleInput("p");
  await flush();
  assert.equal(paused, 1, "p paused the held queue");
  assert.ok(fetches > afterInit, "pause refreshes the snapshot immediately");

  comp.handleInput("r");
  await flush();
  assert.equal(resumed, 1, "r resumed the held queue");

  await comp.dispose();
});

test("q and escape close the overlay and its held clients", async () => {
  for (const key of ["q", "\x1b"]) {
    let closed = 0;
    let disposed = 0;
    const comp = makeDashboard({
      paths: {},
      done: () => {
        closed++;
      },
      tui: fakeTui(),
      intervalMs: 100000,
      deps: cannedDeps({
        dispose: async () => {
          disposed++;
        },
      }),
    });
    await flush();
    comp.handleInput(key);
    await flush();
    assert.equal(closed, 1, `${JSON.stringify(key)} closes the overlay`);
    assert.equal(disposed, 1, `${JSON.stringify(key)} closes the held clients`);
  }
});

test("dispose clears the interval so no fetch fires afterward, and closes the held clients once", async () => {
  let fetches = 0;
  let disposed = 0;
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 10,
    deps: cannedDeps({
      fetchSnapshot: async () => {
        fetches++;
        return SNAPSHOT;
      },
      dispose: async () => {
        disposed++;
      },
    }),
  });
  await delay(35);
  const before = fetches;
  assert.ok(before >= 1, "the live panel polls while open");

  await comp.dispose();
  await delay(35);

  assert.equal(fetches, before, "no fetch fires after dispose -- the interval is cleared");
  assert.equal(disposed, 1, "the held clients are closed exactly once");

  await comp.dispose();
  assert.equal(disposed, 1, "dispose is idempotent");
});

test("dashboard.ts has no path to raw .log content", () => {
  const src = readFileSync(fileURLToPath(new URL("../src/dashboard.ts", import.meta.url)), "utf8");
  assert.ok(
    !/readLogTail|readFileSync|\breadFile\b/.test(src),
    "the dashboard renders records/counts/settings only -- raw .log bytes belong to the logs viewer alone",
  );
});

test("frames to a sane width and degrades to unframed plain lines at a tiny width", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const framed = comp.render(80);
  const tiny = comp.render(4).join("\n");
  await comp.dispose();

  assert.match(framed.join("\n"), /[┌┐└┘│─]/, "a sane width draws a box frame");
  assert.ok(framed.every((l) => l.length <= 80), "no framed line exceeds the requested width");
  assert.doesNotMatch(tiny, /[┌┐└┘│─]/, "below MIN_WIDTH the panel drops the frame rather than emitting a ragged box");
});

test("the UNFRAMED degrade substitutes a record's control bytes, exactly as the framed pane does (#382)", async () => {
  // THE DEFECT ITSELF. This pane composed with `clip`, which DELETES the class every other renderer
  // SUBSTITUTES, so one record rendered "a b . c d" framed and "ab . cd" here -- precisely what render.mjs's
  // `cell` docblock says must not happen, in the one renderer nobody had checked.
  // The markers are letter pairs the rest of the pane's chrome cannot spell, because the assertion is about
  // ADJACENCY: "QZ" means the byte between them was deleted rather than replaced.
  const run = { ...SNAPSHOT.runs[0], jobId: "Q\u0001Z", target: "X\u0001V" };
  // The ACTIVE row is its own site, and it is the one the operator sees WHILE a job runs: its id comes from
  // the same forge-derived place as a run's, and until this test nothing drove it dirty in either mode.
  const snap = { ...SNAPSHOT, runs: [run], activeJobId: "M\u0001N" };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  // THROUGH THE UNCLIPPED DEGRADE (a non-finite width), not `render(4)`: since issue #403 a degrade with a
  // real width honours it, so at 4 columns the markers below are legitimately cut and this test would be
  // asserting about the clip rather than about the substitution it is named for.
  const tiny = comp.render(NaN).join("\n");
  const framed = comp.render(200).join("\n");
  await comp.dispose();
  for (const [name, out] of [["degraded", tiny], ["framed", framed]]) {
    for (const line of out.split("\n")) {
      assert.doesNotMatch(line, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `${name}: no control byte reaches the terminal`);
    }
    for (const [what, spaced, deleted] of [["the run's id", /Q Z/, /QZ/], ["its target", /X V/, /XV/], ["the ACTIVE row's id", /M N/, /MN/]]) {
      assert.match(out, spaced, `${name}: ${what} -- the byte becomes a SPACE`);
      assert.doesNotMatch(out, deleted, `${name}: ${what} -- and never nothing, or the two panes clip differently`);
    }
  }
});

test("the spend meter shows a filled bar against a known cap, and (cap unknown) with no bar otherwise", async () => {
  const known = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const knownOut = known.render(80).join("\n");
  await known.dispose();

  const unknown = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    // Overlay carries no dailyCap, so the true cap is unknown to this process: no bar, no denominator.
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, settings: { path: "/s", overlay: { model: "m" } } }) }),
  });
  await flush();
  const unknownOut = unknown.render(80).join("\n");
  await unknown.dispose();

  assert.match(knownOut, /5\/25/, "reserved/cap label against the overlay cap");
  assert.match(knownOut, /[█]/, "a filled block glyph fills the bar");
  assert.match(unknownOut, /\? \(worker env cap\)/, "an unknown cap renders as text, saying where it lives");
  assert.doesNotMatch(unknownOut, /[█]/, "no bar is drawn against an unknown denominator");
});

test("the spend panel shows the soft-hold state (amber-as-text) when a window is in the band", async () => {
  // day cap 10, softHoldPct 80 -> threshold 8; reserved 9 is in-band, week/month set so all three meter.
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({
        ...SNAPSHOT,
        budget: { day: 9, week: 1, month: 1 },
        settings: { path: "/s", overlay: { dailyCap: 10, weeklyCap: 50, monthlyCap: 200, softHoldPct: 80 } },
      }),
    }),
  });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /9\/10/, "the day meter shows reserved/cap");
  assert.match(out, /· soft-hold/, "the day meter carries the soft-hold marker");
  assert.match(out, /soft-hold band: 80%/, "the configured band is shown");
  assert.match(out, /1\/50/, "the week window is listed once its cap is set");
});

test("the TRIGGERS section unifies the label allowlist with the schedulers block", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({
        ...SNAPSHOT,
        triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix" }] },
      }),
    }),
  });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /TRIGGERS/, "the triggers section divider");
  assert.match(out, /bug → github fix/, "the label trigger row: match → target flow");
});

test("an issue trigger renders a list row: [action] #number → forge flow (#231)", async () => {
  // The colored twin of render.mjs's issue line: same facts, this file's [action]-first idiom. The
  // number is the row's only match clause, so a narrowed rule must show it -- a one-shot on issue #40
  // that renders like "every close" hides exactly what the operator armed.
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({
        ...SNAPSHOT,
        triggers: { triggers: [{ type: "issue", action: ["closed"], number: 40, once: true, flow: "deploy", forge: "github", packages: false }] },
      }),
    }),
  });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /issue\s+\[closed\] #40 → github deploy/, "the issue row: kind badge, action, item number, forge target");
});

// --- staged packages (REQ-GLOBAL-PI-OVERLAY): which triggers load the operator's third-party code ---

/** A one-trigger snapshot: `packages` is the trigger's normalized flag, `staged` the overlay's manifest read. */
const pkgSnap = (packages, staged = { stagedAt: null, packages: [] }) => ({
  ...SNAPSHOT,
  runs: [],
  activeJobId: null,
  triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix", packages }] },
  stagedPackages: staged,
});

const openTrigger = async (snap) => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const rawList = comp.render(80).join("\n");
  const list = stripAnsi(rawList);
  comp.handleInput("\r"); // row 0 is the trigger -- triggers lead the rows list
  await flush();
  const rawDetail = comp.render(80).join("\n");
  const detail = stripAnsi(rawDetail);
  await comp.dispose();
  // The RAW renders as well as the stripped ones, because `stripAnsi` DELETES an SGR-shaped run whole: a
  // test that only sees the stripped text cannot tell a belted escape from an unbelted one, and a mutant
  // that passed `disarmed.jobId` through raw survived the suite for exactly that reason.
  return { list, detail, rawList, rawDetail };
};

test("the LIST badges a packages-loading trigger, and leaves a declining one unmarked", async () => {
  // `true` is what a trigger that OMITS run.packages normalizes to -- the opt-out default, and the case that
  // used to render bare.
  const loading = await openTrigger(pkgSnap(true, { stagedAt: "2026-07-27T10:00:00.000Z", packages: ["pi-web-search@1.4.2"] }));
  assert.match(loading.list, /bug → github fix \[packages\]/, "a loading trigger row says it loads staged packages");

  const plain = await openTrigger(pkgSnap(false));
  assert.doesNotMatch(plain.list, /\[packages\]/, "a trigger that declined third-party code is unmarked");
});

test("the packages badge is colored post-layout: the badged row still measures exactly `inner` cols", async () => {
  const theme = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };
  const snap = pkgSnap(true, { stagedAt: null, packages: ["pi-web-search@1.4.2"] });
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, theme, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const lines = comp.render(80);
  await comp.dispose();
  assert.match(stripAnsi(lines.join("\n")), /\[packages\]/, "the badge survives under the color");
  for (const l of lines) {
    assert.equal(visibleLen(l), 80, `every framed line is exactly 80 visible cols: ${JSON.stringify(stripAnsi(l))}`);
  }
});

test("TRIGGER_DETAIL's trust model names the staged packages and warns, unless the trigger declined", async () => {
  const loading = await openTrigger(pkgSnap(true, { stagedAt: "2026-07-27T10:00:00.000Z", packages: ["pi-web-search@1.4.2", "pi-jira@0.9.0"] }));
  assert.match(loading.detail, /TRUST MODEL/, "the packages lines join the per-kind trust model");
  assert.match(loading.detail, /collaborator's label/, "the static per-kind trust model still renders");
  assert.match(loading.detail, /packages loaded · pi-web-search@1\.4\.2 · pi-jira@0\.9\.0/, "the staged names+versions");
  assert.match(loading.detail, /third-party code on adversarial input, open network egress/, "the one-line consequence");

  const plain = await openTrigger(pkgSnap(false, { stagedAt: null, packages: ["pi-web-search@1.4.2"] }));
  assert.match(plain.detail, /TRUST MODEL/);
  assert.doesNotMatch(plain.detail, /packages loaded/, "a declining trigger loads none of them, staged or not");
  assert.doesNotMatch(plain.detail, /open network egress/);
});

test("TRIGGER_DETAIL says so when a trigger loads packages but the overlay stages nothing", async () => {
  const { detail } = await openTrigger(pkgSnap(true, { stagedAt: null, packages: [] }));
  assert.match(detail, /packages loaded · \(none staged in the overlay\)/, "loading with nothing staged is stated, not blank");
});

// --- one-shot badges + the close trust model (issue #231) ---

/** A one-trigger snapshot for the close-capable kinds; `t` is the display record under test. */
const shotSnap = (t) => ({
  ...SNAPSHOT,
  runs: [],
  activeJobId: null,
  triggers: { triggers: [t] },
  stagedPackages: { stagedAt: null, packages: [] },
});

test("the LIST badges a one-shot: [once] armed, [spent] disarmed, absent otherwise -- both close-capable kinds", async () => {
  // The colored twin of render.mjs's badge pair, this file's colour doctrine: [once] accent (it
  // narrows spend -- an override, not a risk), [spent] dim (a rule that finished its job).
  const armed = { type: "issue", action: ["closed"], number: 40, once: true, flow: "deploy", forge: "github", packages: false };
  const a = await openTrigger(shotSnap(armed));
  assert.match(a.list, /\[closed\] #40 → github deploy \[once\]/, "an armed one-shot row says so");
  assert.doesNotMatch(a.list, /\[spent\]/);

  const spent = { ...armed, once: true, disarmed: { at: "2026-08-20T09:00:00Z", jobId: "gh-77" } };
  const s = await openTrigger(shotSnap(spent));
  assert.match(s.list, /\[closed\] #40 → github deploy \[spent\]/, "a spent one-shot row says so");
  assert.doesNotMatch(s.list, /\[once\]/, "the states are mutually exclusive");

  // The close-only pull_request twin carries the same pair.
  const pr = { type: "pull_request", action: ["closed"], number: 7, once: true, any: [], all: [], none: [], flow: "archive", forge: "github", packages: false };
  const p = await openTrigger(shotSnap(pr));
  assert.match(p.list, /\[closed\] #7 → github archive \[once\]/);

  // The negative claim: a standing close rule (no once, no disarmed) renders no badge at all.
  const standing = { type: "issue", action: ["closed"], number: null, once: false, flow: "announce", forge: "github", packages: false };
  const n = await openTrigger(shotSnap(standing));
  assert.doesNotMatch(n.list, /\[once\]|\[spent\]/, "no one-shot fields, no badge -- the row is byte-identical to before");
});

test("neither LIST nor TRIGGER_DETAIL emits a working escape sequence, whoever wrote the value (#382)", async () => {
  // THE RULE, AS ONE TEST, and it replaces a carve-out that was refuted rather than merely incomplete.
  // The first version of this change exempted the config panes because they render "what the operator typed
  // into their own file". But `writeTriggers` -- the single funnel behind every CRUD dialog AND the
  // model-callable `dispatch_trigger_add` -- accepts `run.image`, `on.phrase` and a label verbatim, so an
  // erase-display, an OSC-8 link or an OSC-52 clipboard write reached the overlay and `sendMessage` raw.
  // Measured at 123 leaking lines across LIST and TRIGGER_DETAIL before the gate; the gate is one pass over
  // the finished lines in `renderPanel` plus one inside `frame`'s `padVisible`.
  //
  // The question is asked after removing the styler's own SGR, because that is what a coloured pane is made
  // of. AN OSC-8 HYPERLINK IS NOT REMOVED, and the earlier version of this test removing it is why it
  // passed with both gates deleted: the one payload it could not catch was the one shaped like decoration.
  // The panel emits no hyperlink at all now, so any OSC-8 in a pane came from the data.
  //
  // BOTH THEMES, because the gate's allowlist half only does anything when there is colour to preserve:
  // under PLAIN_THEME the styler emits no SGR, so a sweep that ran only there never exercised it.
  const styleTokens = /\u001b\[[0-9;]*m/g;
  const ATTACKS = {
    "CSI erase-display": "\u001b[2J",
    "C1 CSI, which needs no ESC": "\u009b2J",
    "OSC-8 hyperlink": "\u001b]8;;http://evil.example\u0007click\u001b]8;;\u0007",
    "OSC-52 clipboard write": "\u001b]52;c;cm0gLXJmIH4=\u0007",
  };
  for (const [name, payload] of Object.entries(ATTACKS)) {
    for (const field of ["image", "flow", "phrase", "skillsDir"]) {
      // `packages: true`, so TRIGGER_DETAIL renders the STAGED NAMES as well: they are read back from a
      // manifest the worker writes, and nothing re-validates them on read.
      const trigger = { type: "issue", action: ["closed"], number: 4, flow: "fix", forge: "github", packages: true, image: "img", [field]: payload };
      const snap = {
        ...SNAPSHOT,
        runs: [],
        settings: { path: `/s${payload}`, overlay: { model: `m${payload}`, dailyCap: 25 } },
        schedulers: [{ key: `k${payload}`, next: AT }],
        triggers: { triggers: [trigger] },
        stagedPackages: { stagedAt: null, packages: [`pkg${payload}`] },
      };
      for (const [width, theme] of [[4, undefined], [40, SGR_THEME], [80, undefined], [80, SGR_THEME], [200, SGR_THEME]]) {
        const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, ...(theme ? { theme } : {}), deps: cannedDeps({ fetchSnapshot: async () => snap }) });
        await flush();
        const list = comp.render(width);
        comp.handleInput("\r");
        await flush();
        const detail = comp.render(width);
        await comp.dispose();
        for (const [pane, out] of [["LIST", list], ["TRIGGER_DETAIL", detail]]) {
          for (const line of out) {
            // The INTRODUCER is what matters, not the text after it: once the ESC (or a C1 OSC byte) has
            // become a space, a leftover `]8;;` is inert characters an operator can read. Both introducers
            // are in the class this asks about, and the normaliser above no longer removes a link shape,
            // so an allowlisted OSC-8 fails here.
            assert.doesNotMatch(String(line).replace(styleTokens, ""), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `${name} in ${field}, ${pane} at width ${width}`);
          }
        }
      }
    }
  }
});

test("the two WORKER-written values in a config pane go through the record belt (#382)", async () => {
  // THE CARVE-OUT IS DRAWN BY PROVENANCE, not by pane. `DES-ADMIN-VIA-PI-EXTENSION` puts TRIGGERS,
  // TRIGGER_DETAIL, SETTINGS, SCOPED LIMITS and PAUSE WINDOWS outside the record scrub on the ground that
  // they render what the OPERATOR typed into their own file -- and that was true of everything in them
  // except `on.disarmed.at` and `on.disarmed.jobId`, which the WORKER writes from the queue job id and
  // `read-model.mjs` carries through verbatim. Driving all five panes with a hostile config found these two
  // and nothing else, so either they go through the belt or the justification is a sentence about the pane
  // rather than about the values in it.
  //
  // BOTH ARMS, because the detail renders this twice -- the issue arm and the label/pull_request arm -- and
  // they were two copies of one interpolation.
  // The id carries a WHOLE SGR RUN, which is the shape that hid this: `stripAnsi` deletes it, so the
  // stripped render looked clean whether or not the belt ran. The assertions below read the RAW render.
  const dirty = { at: "2026-08-20T09:00:00Z\u001b[1m\u0007", jobId: "gh-\u001b[31m77" };
  for (const trigger of [
    { type: "issue", action: ["closed"], number: 40, once: true, disarmed: dirty, flow: "deploy", forge: "github", packages: false },
    { type: "pull_request", action: ["closed"], number: 7, once: true, any: [], all: [], none: [], disarmed: dirty, flow: "archive", forge: "github", packages: false },
  ]) {
    const shown = await openTrigger(shotSnap(trigger));
    // The styler's own SGR and OSC-8 are what a coloured pane is MADE of, so they are removed before the
    // question is asked; everything else that is still a control byte got there from the data.
    const styleTokens = /\u001b\[[0-9;]*m/g;
    for (const pane of [shown.rawList, shown.rawDetail]) {
      for (const line of String(pane).split("\n")) {
        assert.doesNotMatch(String(line).replace(styleTokens, ""), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `${trigger.type}: no worker-written byte reaches a config pane`);
      }
    }
    assert.match(String(shown.rawDetail), /spent 2026-08-20T09:00:00Z \[1m {2}by gh- \[31m77/, "BOTH fields spaced out: an SGR-shaped run in either one is data, and the gate's allowlist would keep it");
    assert.match(String(shown.detail), /by gh- \[31m77/, "and the id's escape run is spaced out, not deleted and not obeyed");
  }
});

test("TRIGGER_DETAIL's trust model names the CLOSER gate and the worker's disarm on close-capable rules", async () => {
  // The gate is the CLOSER's resolved write access, never author_association (GitHub sends none for
  // a close), and the disarm is the WORKER's write after the run record -- stated where an operator
  // is already reading who authorizes what.
  const armed = { type: "issue", action: ["closed"], number: 40, once: true, flow: "deploy", forge: "github", packages: false };
  const a = await openTrigger(shotSnap(armed));
  assert.match(a.detail, /CLOSER's resolved repository permission/, "the github close gate names the closer");
  assert.doesNotMatch(a.detail, /collaborator's label/, "the label line would name a gate this rule never runs");
  // The width-80 frame clips the bullet's tail (the trust lines are written for a real terminal's
  // width, like the gitlab access-level line above them) -- the visible prefix is the claim.
  assert.match(a.detail, /one-shot: the WORKER writes on\.disarmed into triggers\.json/);
  assert.match(a.detail, /one-shot\s+armed/, "the MATCHES section states the armed state");

  const spent = { ...armed, disarmed: { at: "2026-08-20T09:00:00Z", jobId: "gh-77" } };
  const s = await openTrigger(shotSnap(spent));
  assert.match(s.detail, /one-shot\s+spent 2026-08-20T09:00:00Z by gh-77/, "the spent state carries its provenance");

  // A close-only gitlab MR rule keeps its own forge lines and gains the disarm bullet.
  const gl = { type: "pull_request", action: ["close"], number: 7, once: true, any: [], all: [], none: [], flow: "archive", forge: "gitlab", packages: false };
  const g = await openTrigger(shotSnap(gl));
  assert.match(g.detail, /resolved project access level/, "the gitlab arm already reads the actor -- the closer, on a close delivery");
  assert.match(g.detail, /one-shot: the WORKER writes on\.disarmed/);

  // The negative claim: a non-close PR rule keeps the label trust model, and no disarm bullet appears.
  const labeled = { type: "pull_request", action: ["labeled"], any: ["pi:review"], all: [], none: [], flow: "review", forge: "github", packages: false };
  const l = await openTrigger(shotSnap(labeled));
  assert.match(l.detail, /collaborator's label/, "the non-close trust model is unchanged");
  assert.doesNotMatch(l.detail, /WORKER writes on\.disarmed/, "no one-shot, no disarm line");
});

// --- the per-trigger job image (issue #41): which image a job runs is which code it runs ---

const imgSnap = (image) => ({
  ...SNAPSHOT,
  runs: [],
  activeJobId: null,
  triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix", packages: false, image }] },
  stagedPackages: { stagedAt: null, packages: [] },
});

test("the LIST badges a non-default image, and a default-image row is byte-identical", async () => {
  const named = await openTrigger(imgSnap("my-python:1.2.0"));
  assert.match(named.list, /bug → github fix \[my-python:1\.2\.0\]/, "the row names the image, not merely that there is one");

  // Appended last with an empty suffix, so a deployment using no per-trigger images renders exactly as it
  // did before the feature existed -- the whole framed panel, byte for byte.
  const plain = await openTrigger(imgSnap(null));
  assert.doesNotMatch(plain.list, /\[my-python/);
  assert.equal(plain.list, await openTrigger(imgSnap(undefined)).then((r) => r.list), "no image and an absent image render identically");
});

test("TRIGGER_DETAIL states the image on BOTH branches -- a dim default means 'I checked', not 'I don't know'", async () => {
  const named = await openTrigger(imgSnap("my-python:1.2.0"));
  assert.match(named.detail, /image\s+my-python:1\.2\.0/);

  const plain = await openTrigger(imgSnap(null));
  assert.match(plain.detail, /image\s+deployment default/, "an omitted row would read as unknown; this reads as checked");
});

test("Enter on a run opens its detail dump, and Esc backs out to the list without quitting", async () => {
  let closed = 0;
  const comp = makeDashboard({
    paths: {},
    done: () => {
      closed++;
    },
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps(),
  });
  await flush();

  comp.handleInput("\x1b[B");
  comp.handleInput("\r");
  await flush();
  const detail = comp.render(80).join("\n");
  assert.match(detail, /run j1/, "the detail view titles on the selected run");
  assert.match(detail, /completed/, "the grouped post-mortem shows the colored outcome");
  assert.match(detail, /timing/, "the post-mortem groups the timing");
  assert.match(detail, /chain[\s\S]*root/, "the chain line marks a root run");
  assert.match(detail, /tokens\s+5000/, "the drill-in surfaces total tokens");
  assert.match(detail, /\$0\.0523/, "the drill-in surfaces cost as $-prefixed USD");
  assert.match(detail, /POST-MORTEM/, "the post-mortem divider is present");

  comp.handleInput("\x1b");
  await flush();
  const back = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(back, /p\/r pause/, "Esc returns to the interactive list");
  assert.equal(closed, 0, "Esc from a sub-view never closes the overlay");
});

test("RUN_DETAIL shows a portfolio run's plan and the dollars a run settled, and an older record not at all (#507)", async () => {
  const openRun = async (extra) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], ...extra }] }) }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const lines = comp.render(80).map(stripAnsi);
    await comp.dispose();
    return lines;
  };
  // The drill-in is framed at DRILL_WIDTH (70) and centred: the row is the frame's, its value after a 12-column label.
  const row = (lines, label) => lines.map((l) => l.trim()).find((l) => l.startsWith(`│ ${label} `)) ?? null;
  const kvRow = (label, value) => `│ ${`${label.padEnd(12)} ${value}`.padEnd(66)} │`;
  const applied = await openRun({ plan: { outcome: "applied", reason: null, planId: "3f9a0c1d2e4b5a67", clamped: true }, dollars: { reservedMicros: 2_000_000, settledMicros: 1_234_500, basis: "metered", modelBasis: null } });
  assert.equal(row(applied, "plan"), kvRow("plan", "applied · clamped · 3f9a0c1d2e4b5a67"));
  assert.equal(row(applied, "dollars"), kvRow("dollars", "settled $1.2345 (metered)"));
  const refused = await openRun({ plan: { outcome: "refused", reason: "plan-stale", planId: "aaaaaaaaaaaaaaaa", clamped: false } });
  assert.equal(row(refused, "plan"), kvRow("plan", "refused plan-stale · aaaaaaaaaaaaaaaa"));
  const absent = await openRun({ plan: { outcome: "refused", reason: "plan-absent", planId: null, clamped: false } });
  assert.equal(row(absent, "plan"), kvRow("plan", "refused plan-absent"), "no id, no trailing separator");
  const floor = await openRun({ dollars: { reservedMicros: 2_000_000, settledMicros: 2_000_000, basis: "floor", modelBasis: null } });
  assert.equal(row(floor, "dollars"), kvRow("dollars", "settled $2.00 (floor)"));
  const older = await openRun({});
  const nulls = await openRun({ plan: null, dollars: null });
  assert.equal(row(older, "plan"), null);
  assert.equal(row(older, "dollars"), null);
  assert.deepEqual(nulls, older, "a record with null fields renders byte-identical to one written before them");
});

test("RUN_DETAIL of a record a newer pi-dispatch wrote shows its stable core and the one sentence, nothing past the core (#761)", async () => {
  const { coreRecordOf, NEWER_RECORD_SENTENCE } = await import("../src/newer-release.mjs");
  const run = coreRecordOf({ ...SNAPSHOT.runs[0], jobId: "gh-newer", attempt: 2, host: "mini-3", project: "api", v: 2 });
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [run] }) }) });
  await flush();
  comp.handleInput("\r");
  await flush();
  const lines = comp.render(80).map(stripAnsi);
  await comp.dispose();
  const text = lines.map((l) => l.replace(/^\s*│ ?|\s*│\s*$/g, "").trim()).join(" ").replace(/\s+/g, " ");
  assert.ok(text.includes(`${NEWER_RECORD_SENTENCE}.`), text);
  for (const fact of ["gh-newer", "mini-3", "api", "attempt 2"]) assert.ok(text.includes(fact), `${fact}: ${text}`);
  for (const absent of ["target", "tokens", "dollars", "session"]) assert.ok(!new RegExp(`\\b${absent}\\b`).test(text), `no ${absent} row: ${text}`);
});

test("RUN_DETAIL of an attempt whose run continues as a recovery: its own progress and the recovery job's id, within every width (#662)", async () => {
  const reads = [];
  const openRun = async (extra, { width = 80, progressOfRun } = {}) => {
    const seam = progressOfRun ?? (async (jobId, record) => (reads.push([jobId, record?.reason ?? null]), { progress: { absent: true }, continues: true, continuesAs: `${jobId}.r1` }));
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], ...extra }] }), progressOfRun: seam }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    await flush();
    const raw = comp.render(width);
    await comp.dispose();
    return { raw, lines: raw.map(stripAnsi) };
  };
  const row = (lines, label) => lines.map((l) => l.trim()).find((l) => l.startsWith(`│ ${label} `)) ?? null;
  const kvRow = (label, value) => `│ ${`${label.padEnd(12)} ${value}`.padEnd(66)} │`;
  const id = SNAPSHOT.runs[0].jobId;
  const base = { outcome: "failed", reason: "recovery-enqueued", progress: { turns: 5, steps: 7, interrupted: 1, toolMs: 9 } };
  const { lines } = await openRun(base);
  assert.deepEqual(reads, [[id, "recovery-enqueued"]], "one read on entry, handed the record");
  assert.equal(row(lines, "progress"), kvRow("progress", "5 turns · 7 steps · 1 interrupted"), "the attempt's own record");
  assert.equal(row(lines, "continues"), kvRow("continues", `as ${id}.r1`));
  // The reader no longer finds the recovery job, has no seam, or fails: still continues, with no id.
  for (const progressOfRun of [async () => ({ progress: { absent: true }, continues: true, continuesAs: null }), async () => { throw new Error("down"); }, async () => ({ continuesAs: "x <b>\u001b[2J" })]) {
    assert.equal(row((await openRun(base, { progressOfRun })).lines, "continues"), kvRow("continues", "as a recovery job"));
  }
  // Any other record draws neither line and asks nothing.
  reads.length = 0;
  const plain = await openRun({ outcome: "failed", reason: "infra", progress: { turns: 5 } });
  assert.equal(row(plain.lines, "continues"), null);
  assert.equal(row(plain.lines, "progress"), null);
  assert.deepEqual(reads, []);
  for (const width of [30, 40, 60, 80, 120]) {
    const { raw } = await openRun({ ...base, jobId: `gh-${"9".repeat(180)}`, progress: { turns: 9007199254740991, steps: 9007199254740991, interrupted: 9007199254740991 } }, { width });
    for (const l of raw) assert.ok(visibleLen(l) <= width, `width ${width}: ${JSON.stringify(stripAnsi(l))}`);
  }
});

test("RUN_DETAIL's continues read: on ←/→ and on PARKED entry, and a late answer for a run the pane left is dropped (#662 review)", async () => {
  const runA = { ...SNAPSHOT.runs[0], jobId: "gh-a", outcome: "failed", reason: "recovery-enqueued", endedAt: "2026-07-21T01:00:00.000Z" };
  const runB = { ...SNAPSHOT.runs[0], jobId: "gh-b", outcome: "failed", reason: "recovery-enqueued", endedAt: "2026-07-21T00:30:00.000Z" };
  const pending = [];
  const progressOfRun = (jobId) => new Promise((resolve) => pending.push({ jobId, answer: (as) => resolve({ progress: { absent: true }, continues: true, continuesAs: as }) }));
  let renders = 0;
  const tui = { requestRender() { renders += 1; } };
  const parked = [{ target: "o/r#5", kind: "github", jobId: "gh-b", parkedAt: AT - 60_000, ageMs: 60_000, answered: false, chainCount: 0 }];
  const comp = makeDashboard({ paths: {}, done() {}, tui, intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [runA, runB], parked }), progressOfRun }) });
  await flush();
  const shown = () => stripAnsi(comp.render(80).join("\n"));
  comp.handleInput("\r");
  await flush();
  assert.equal(pending.length, 1, "one read on Enter");
  const first = pending[0];
  const other = first.jobId === "gh-a" ? "gh-b" : "gh-a";
  // Walk to the other run before the first answer lands: the walk reads again, and the first answer is dropped.
  comp.handleInput(first.jobId === "gh-a" ? "\x1b[C" : "\x1b[D");
  await flush();
  assert.equal(pending.length, 2, "←/→ reads the run it lands on");
  assert.equal(pending[1].jobId, other);
  first.answer(`${first.jobId}.r1`);
  await flush();
  assert.match(shown(), new RegExp(`run ${other}`));
  assert.doesNotMatch(shown(), new RegExp(`${first.jobId}\\.r1`), "the answer for the run the pane left");
  assert.match(shown(), /continues\s+as a recovery job/);
  pending[1].answer(`${other}.r2`);
  await flush();
  assert.match(shown(), new RegExp(`continues\\s+as ${other}\\.r2`));
  // Back to the list, then the answer for the run the pane showed arrives late: nothing is drawn for it.
  comp.handleInput("\x1b");
  comp.handleInput("\r");
  await flush();
  const late = pending.at(-1);
  comp.handleInput("\x1b");
  await flush();
  const before = renders;
  late.answer(`${late.jobId}.r1`);
  await flush();
  assert.equal(renders, before, "a late answer after Esc asks for no render");
  // From PARKED (k, then Enter): the detail reads too.
  const reads = pending.length;
  comp.handleInput("k");
  await flush();
  comp.handleInput("\r");
  await flush();
  assert.equal(pending.length, reads + 1, "PARKED's Enter reads");
  assert.equal(pending.at(-1).jobId, "gh-b");
  pending.at(-1).answer("gh-b.r1");
  await flush();
  assert.match(shown(), /continues\s+as gh-b\.r1/);
  await comp.dispose();
});

test("RUN_DETAIL shows a durable run's recovery in short clipped lines, and drops what the contract does not allow (#645)", async () => {
  const openRun = async (extra, width = 80) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], ...extra }] }) }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const raw = comp.render(width);
    await comp.dispose();
    return { raw, lines: raw.map(stripAnsi) };
  };
  const row = (lines, label) => lines.map((l) => l.trim()).find((l) => l.startsWith(`│ ${label} `)) ?? null;
  const kvRow = (label, value) => `│ ${`${label.padEnd(12)} ${value}`.padEnd(66)} │`;
  const recovered = { from: "live", n: 1, fromAttempt: 2, checkpointSeq: 4, orphans: 3, replayed: 2, interrupted: 1, notStarted: 0 };
  const { lines } = await openRun({ recoveryOf: "gh-77", recovered, checkpoints: { written: 5, failed: 0, skipped: 1 } });
  assert.equal(row(lines, "recovery"), kvRow("recovery", "live checkpoint 4, recovery 1, attempt 2 · of gh-77"));
  const at = lines.findIndex((l) => l.trim().startsWith("│ recovery "));
  assert.equal(lines[at + 1].trim(), kvRow("", "3 orphaned calls, 2 replayed, 1 interrupted"), "the counts under it");
  assert.equal(lines[at + 2].trim(), kvRow("checkpoints", "5 written, 0 failed, 1 skipped"));
  // An armed run that did not crash: its checkpoints alone, and no recovery line.
  const quiet = (await openRun({ checkpoints: { written: 2, failed: 1, skipped: 0 } })).lines;
  assert.equal(row(quiet, "checkpoints"), kvRow("checkpoints", "2 written, 1 failed, 0 skipped"));
  assert.equal(row(quiet, "recovery"), null);
  // No orphan left open says so; zero replayed or interrupted calls say nothing.
  const clean = (await openRun({ recovered: { from: "exit", n: 2, fromAttempt: null, checkpointSeq: null, orphans: 0, replayed: 0, interrupted: 0, notStarted: null } })).lines;
  assert.equal(row(clean, "recovery"), kvRow("recovery", "exit checkpoint, recovery 2"));
  assert.equal(clean[clean.findIndex((l) => l.trim().startsWith("│ recovery ")) + 1].trim(), kvRow("", "0 orphaned calls"));
  assert.equal(row((await openRun({ recoverSkipped: "base-unprimed" })).lines, "recovery"), kvRow("recovery", "skipped: base-unprimed"));
  // Hostile values: a source outside the enum, a non-integer count, an id with markup, a free-text skip reason. All dropped.
  const older = await openRun({});
  for (const extra of [
    { recovered: { ...recovered, from: "elsewhere" } },
    { recovered: { ...recovered, n: 0 } },
    { recovered: "live" },
    { recoveryOf: "gh-1<script>" },
    { recoveryOf: "-leading" },
    { recoverSkipped: "because \u001b[31m" },
    { checkpoints: { written: 1.5, failed: 0, skipped: 0 } },
    { checkpoints: { written: 1, failed: -1, skipped: 0 } },
  ]) assert.deepEqual((await openRun(extra)).lines, older.lines, JSON.stringify(extra));
  // A count that is not one is left out on its own; the rest of the recovery still shows.
  assert.equal(row((await openRun({ recovered: { ...recovered, fromAttempt: "2", orphans: "x" } })).lines, "recovery"), kvRow("recovery", "live checkpoint 4, recovery 1"));
  // Every width the pane can take: no row wider than the terminal, in our terms.
  for (const width of [30, 40, 60, 80, 120]) {
    const { raw } = await openRun({ recoveryOf: `gh-${"9".repeat(190)}`, recovered: { ...recovered, from: "salvage", orphans: 123456789 }, recoverSkipped: "no-run-id", checkpoints: { written: 9007199254740991, failed: 9007199254740991, skipped: 9007199254740991 } }, width);
    for (const l of raw) assert.ok(visibleLen(l) <= width, `width ${width}: ${JSON.stringify(stripAnsi(l))}`);
  }
});

test("RUN_DETAIL names the reason's detail after it, and points an unboundable cost-cap at the one field that fixes it (#507)", async () => {
  // The record's `why` (a fixed token) beside its reason. Before, a run the cost guard refused as unboundable read only
  // "cost-cap" with $0, which looks like a cap set too low.
  const header = async (extra) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], ...extra }] }) }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const lines = comp.render(80).map(stripAnsi);
    await comp.dispose();
    return lines.map((l) => l.trim()).find((l) => /^│ [⚠✔✘] /.test(l)) ?? null;
  };
  const row = (value) => `│ ${value.padEnd(66)} │`;
  // The outcome reads in the console's word since issue #710: `policy` is "refused".
  assert.equal(await header({ outcome: "policy", reason: "cost-cap", why: "unboundable" }), row("⚠ refused · cost-cap (unboundable: run doctor)"));
  assert.equal(await header({ outcome: "policy", reason: "cost-cap", why: "over-cap" }), row("⚠ refused · cost-cap (over-cap)"));
  assert.equal(await header({ outcome: "policy", reason: "model-unknown", why: "overlay-link" }), row("⚠ refused · model-unknown (overlay-link)"));
  assert.equal(await header({ outcome: "policy", reason: "model-unknown", why: "unboundable" }), row("⚠ refused · model-unknown (unboundable)"), "the pointer is cost-cap's alone");
  // No `why` (null, absent, empty): the header is what it always was.
  for (const extra of [{}, { why: null }, { why: "" }]) {
    assert.equal(await header({ outcome: "policy", reason: "cost-cap", ...extra }), row("⚠ refused · cost-cap"), JSON.stringify(extra));
  }
});

test("RUN_DETAIL shows a record's reason only when it is a token: an older worker's error text is shown nowhere, and a recovery end reads failed", async () => {
  const opened = async (extra) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], ...extra }] }) }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const lines = comp.render(80).map(stripAnsi);
    await comp.dispose();
    return lines;
  };
  const head = (lines) => lines.map((l) => l.trim()).find((l) => /^│ [⚠✔✘] /.test(l)) ?? null;
  const row = (value) => `│ ${value.padEnd(66)} │`;
  const text = await opened({ outcome: "failed", reason: "infra failure, container exit 1" });
  assert.equal(head(text), row("✘ failed"));
  assert.ok(!text.some((l) => l.includes("infra failure")), "the error's own words are on no line");
  const cap = await opened({ outcome: "policy", reason: "recovery-cap" });
  assert.equal(head(cap), row("✘ failed · recovery-cap"));
  assert.ok(cap.some((l) => l.includes("│ what ")), "and its catalog sentence");
});

test("the panel's list row leaves out a reason that is no token, an older worker's error text", async () => {
  const run = { ...SNAPSHOT.runs[0], jobId: "gh-x1", target: "acme/web#1", outcome: "failed", reason: "GET /repos/acme/secret failed" };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [run] }), sandboxInfo: () => null }) });
  await flush();
  const lines = comp.render(160).map(stripAnsi);
  await comp.dispose();
  const listed = lines.find((l) => l.includes("gh-x1 · ")) ?? "";
  assert.ok(listed !== "", "the row is drawn");
  assert.ok(!listed.includes("secret") && !listed.includes("GET /repos"), listed);
  // A token is drawn at the row's end, so the rule leaves out only what is no token.
  const token = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...run, reason: "infra" }] }), sandboxInfo: () => null }) });
  await flush();
  const tokenRow = token.render(160).map(stripAnsi).find((l) => l.includes("gh-x1 · ")) ?? "";
  await token.dispose();
  assert.match(tokenRow, /\binfra\b/, tokenRow);
});

test("RUN_DETAIL says in words whether a run kept a budget slot, and nothing for a value the record contract has not got (#507)", async () => {
  // `budgetReserved` is a boolean or null (INT-RUN-HISTORY-FILE-CONTRACT). The line used to print the value itself:
  // "true budget slot". Pinned as the whole framed row, so the words and their place on the line are both held.
  const openRun = async (extra) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], exitCode: 0, attempt: 1, ...extra }] }) }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const lines = comp.render(80).map(stripAnsi);
    await comp.dispose();
    return lines.map((l) => l.trim()).find((l) => l.startsWith("│ turns ")) ?? null;
  };
  const kvRow = (value) => `│ ${`${"turns".padEnd(12)} ${value}`.padEnd(66)} │`;
  assert.equal(await openRun({ budgetReserved: true }), kvRow("4 turns · exit 0 · budget slot held · attempt 1"));
  assert.equal(await openRun({ budgetReserved: false }), kvRow("4 turns · exit 0 · no budget slot · attempt 1"));
  assert.equal(await openRun({ budgetReserved: null }), kvRow("4 turns · exit 0 · attempt 1"), "null says nothing");
  assert.equal(await openRun({}), kvRow("4 turns · exit 0 · attempt 1"), "an older record without the key says nothing");
  assert.equal(await openRun({ budgetReserved: "true" }), kvRow("4 turns · exit 0 · attempt 1"), "a value outside the contract is not guessed at");
});

test("RUN_DETAIL breaks out other sessions and subprocesses, and shows nothing for a pre-metering record", async () => {
  const openRun = async (tokens) => {
    const comp = makeDashboard({
      paths: {},
      done() {},
      tui: fakeTui(),
      intervalMs: 100000,
      deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], tokens }] }) }),
    });
    await flush();
    comp.handleInput("\r"); // row 0 is the only run
    await flush();
    const out = stripAnsi(comp.render(80).join("\n"));
    await comp.dispose();
    return out;
  };

  const metered = await openRun({ input: 4000, output: 1000, total: 5000, cost: 0.0523, otherTotal: 1200 });
  assert.match(metered, /tokens\s+5000/, "the existing tokens line is unchanged");
  // "other sessions", not "subagents": otherTotal also holds compaction and branch summaries since the 0.99.1 pin.
  assert.match(metered, /of which\s+other sessions: 1200/, "the process-wide meter's other-session share");
  assert.doesNotMatch(metered, /subagents|subprocesses/);

  // Issue #500: the pi child processes the runner metered, and any it could not.
  const children = await openRun({ total: 5000, cost: 0.05, rootTotal: 3000, otherTotal: 1200, looseTotal: 0, childTotal: 800, childProcesses: 2, unmeteredChildren: 0 });
  assert.match(children, /of which\s+other sessions: 1200/);
  assert.match(children, /of which\s+subprocesses: 800\s+│/, "of which subprocesses, from childTotal");
  assert.match(await openRun({ total: 5000, cost: 0.05, otherTotal: 0, childTotal: 800, unmeteredChildren: 1 }), /of which\s+subprocesses: 800 · 1 unmetered/);
  assert.match(await openRun({ total: 5000, cost: 0.05, childTotal: 0, unmeteredChildren: 2 }), /of which\s+subprocesses: 0 · 2 unmetered/, "an unmetered child with nothing counted is still named");

  // A record written before the runner metered process-wide has no `otherTotal` at all: no line, and
  // certainly no NaN or a misleading bare 0.
  const preMetering = await openRun({ input: 4000, output: 1000, total: 5000, cost: 0.0523 });
  assert.match(preMetering, /tokens\s+5000/);
  assert.doesNotMatch(preMetering, /of which/, "an older record renders nothing extra");
  assert.doesNotMatch(preMetering, /NaN/);

  // A metered run with no other session and no child reports zeros -- also nothing, rather than a noise line.
  assert.doesNotMatch(await openRun({ total: 5000, cost: 0.01, otherTotal: 0, childTotal: 0, childProcesses: 0, unmeteredChildren: 0 }), /of which/);
  assert.doesNotMatch(await openRun(null), /of which|NaN/, "a run with no usage at all still renders");
});

test("Enter on a cron trigger opens a detail with next/health/stalls from the scheduler", async () => {
  const snap = {
    queue: { pausedState: false, counts: { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }, workers: 1 },
    budget: { day: 0, week: 0, month: 0 },
    settings: { path: "/s", overlay: {} },
    triggers: { triggers: [{ type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv", flow: "tidy" }] },
    schedulers: [{ key: "nightly", pattern: "0 3 * * *", next: Date.UTC(2030, 0, 1, 3, 0, 0), overdueMs: null }],
    schedulerStalls: { nightly: "1" },
    schedulerStallMax: 2,
    runs: [],
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  comp.handleInput("\r"); // row 0 is the cron trigger (triggers lead the rows list)
  await flush();
  const d = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(d, /trigger · cron/, "titles on the cron trigger");
  assert.match(d, /healthy/, "shows a health marker when the scheduler is not overdue");
  assert.match(d, /2030-01-01 03:00/, "formats the scheduler's real next-fire timestamp");
  assert.match(d, /stalls 1\/2/, "surfaces the stall count against the threshold");
});

test("a cron trigger's detail takes its scheduler by key alone: never by BullMQ's job name, never by a pattern another shares", async () => {
  // The worker names every run "local", so a trigger with that id matched every scheduler by name; a pattern two
  // triggers share drew the other's next fire and health on this one.
  const detail = async (trigger) => {
    const snap = {
      queue: { pausedState: false, counts: { waiting: 0, active: 0, paused: 0, delayed: 0, failed: 0 }, workers: 1 },
      budget: { day: 0, week: 0, month: 0 },
      settings: { path: "/s", overlay: {} },
      triggers: { triggers: [trigger] },
      schedulers: [{ key: "nightly", name: "local", pattern: "0 3 * * *", next: Date.UTC(2030, 0, 1, 3, 0, 0), overdueMs: null }],
      schedulerStalls: { nightly: "1" },
      schedulerStallMax: 2,
      runs: [],
    };
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const d = comp.render(80).join("\n");
    await comp.dispose();
    return d;
  };
  assert.match(await detail({ type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv", flow: "tidy" }), /2030-01-01 03:00/, "its own key");
  for (const t of [{ type: "cron", id: "local", pattern: "0 5 * * *", folder: "/srv", flow: "tidy" }, { type: "cron", id: "other", pattern: "0 3 * * *", folder: "/srv", flow: "tidy" }]) {
    const d = await detail(t);
    assert.match(d, /trigger · cron/);
    assert.doesNotMatch(d, /2030-01-01 03:00|healthy|stalls 1\/2/, `${t.id}: no other scheduler's next, health or stalls`);
  }
});

test("Enter on the ACTIVE row tails its live log inside the overlay", async () => {
  const calls = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }),
      tailLog: (args) => {
        calls.push(args);
        return { lines: ["HELLO_TAIL"] };
      },
    }),
  });
  await flush();

  comp.handleInput("\r");
  await flush();
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /HELLO_TAIL/, "the captured tail line renders in the overlay");
  assert.match(out, /live jA/, "the tail view titles on the id-only active job");
  assert.match(out, /\[\d+\/\d+\]/, "a windowed footer counts the tail");
  assert.equal(calls[0].jobId, "jA", "the tail is keyed by the id-only active job id");
});

test("the live tail reports a missing captured log by job id", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }),
      tailLog: () => ({ missing: true }),
    }),
  });
  await flush();

  comp.handleInput("\r");
  await flush();
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /no captured log \(PI_CAPTURE_JOB_LOGS/, "a missing log degrades to a captured-off notice");
});

test("the live tail reports unavailable when no tail capability is injected", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    // No tailLog capability in deps: the view degrades rather than reaching for a .log surface.
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }) }),
  });
  await flush();

  comp.handleInput("\r");
  await flush();
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();

  assert.match(out, /unavailable/, "an absent tail capability renders as unavailable in this build");
});

test("the live tail opens at the bottom in follow mode; scrolling up pauses, the bottom re-arms", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }),
      tailLog: () => ({ lines: Array.from({ length: 50 }, (_, i) => "L" + i) }),
    }),
  });
  await flush();

  comp.handleInput("\r");
  await flush();
  await flush();
  const opened = comp.render(80).join("\n");
  // The newest lines are what the view is opened for: the first frame is pinned to the bottom, and the
  // footer names the state so a paused tail can never masquerade as a live one.
  assert.match(opened, /\[50\/50\] follow/, "the tail opens pinned to the bottom, following");
  assert.match(opened, /L49/, "the newest line is on screen at open");

  comp.handleInput("\x1b[5~"); // PageUp pauses follow at the scrolled window
  await flush();
  const paused = comp.render(80).join("\n");
  assert.match(paused, /\[30\/50\] paused/, "PageUp scrolls a viewport back and pauses following");

  comp.handleInput("\x1b[6~"); // PageDown back to the bottom re-arms follow
  await flush();
  const rearmed = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(rearmed, /\[50\/50\] follow/, "reaching the bottom re-arms follow mode");
});

test("'l' in the list jumps straight to the live tail of the active job, and is inert without one", async () => {
  const calls = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }),
      tailLog: (args) => {
        calls.push(args);
        return { lines: ["HELLO_TAIL"] };
      },
    }),
  });
  await flush();

  comp.handleInput("l");
  await flush();
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(out, /live jA/, "the advertised logs key opens the tail without arrowing to the ACTIVE row");
  assert.equal(calls[0].jobId, "jA", "the tail is keyed by the id-only active job id");

  // Without an active job the key is inert: there is no log to open, and no view change happens.
  const idle = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  idle.handleInput("l");
  await flush();
  const still = idle.render(80).join("\n");
  await idle.dispose();
  assert.match(still, /pi-dispatch/, "the list frame is still up");
  assert.doesNotMatch(still, /live /, "no tail view opened without an active job");
});

// --- CRUD signaling: overlay keys close with an action the command loop drives via ctx.ui dialogs ---

const triggerSnap = (triggers) => ({ ...SNAPSHOT, runs: [], activeJobId: null, triggers: { triggers } });

test("pressing 'a' in the list signals an addTrigger action", async () => {
  const actions = [];
  const comp = makeDashboard({ paths: {}, done: (v) => actions.push(v), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  comp.handleInput("a");
  await flush();
  await flush();
  assert.deepEqual(actions, [{ action: "addTrigger" }]);
});

test("pressing 's' in the list signals an editSettings action", async () => {
  const actions = [];
  const comp = makeDashboard({ paths: {}, done: (v) => actions.push(v), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  comp.handleInput("s");
  await flush();
  await flush();
  assert.deepEqual(actions, [{ action: "editSettings" }]);
});

test("Enter on a trigger opens TRIGGER_DETAIL (trust model); e/x signal edit/delete with the file index", async () => {
  const actions = [];
  const snap = triggerSnap([{ type: "label", any: ["bug"], all: [], none: [], flow: "fix" }]);
  const comp = makeDashboard({ paths: {}, done: (v) => actions.push(v), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();

  comp.handleInput("\r"); // selected 0 is the trigger -> TRIGGER_DETAIL
  await flush();
  const detail = stripAnsi(comp.render(80).join("\n"));
  assert.match(detail, /TRUST MODEL/, "the drill-in shows the per-kind trust model");
  assert.match(detail, /collaborator's label/, "the label trust model text");

  comp.handleInput("e");
  await flush();
  await flush();
  assert.deepEqual(actions, [{ action: "editTrigger", index: 0 }], "e signals editTrigger with the file index");
});

test("x in TRIGGER_DETAIL arms an in-frame y/n; y signals a pre-confirmed delete, n stands down", async () => {
  const snap = triggerSnap([{ type: "cron", id: "n", pattern: "0 3 * * *", folder: "/p", flow: "tidy" }]);
  // y path: the overlay's own footer asked the question, so the action carries `confirmed` and the
  // command loop must not ask it again.
  const delActions = [];
  const c1 = makeDashboard({ paths: {}, done: (v) => delActions.push(v), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  c1.handleInput("\r");
  await flush();
  c1.handleInput("x");
  await flush();
  assert.deepEqual(delActions, [], "x alone deletes nothing -- it only arms the question");
  assert.match(stripAnsi(c1.render(80).join("\n")), /delete this trigger\?/, "the footer becomes the y/n question");
  c1.handleInput("y");
  await flush();
  await flush();
  assert.deepEqual(delActions, [{ action: "deleteTrigger", index: 0, confirmed: true }]);

  // n path: stands down to the ordinary detail footer, still in TRIGGER_DETAIL, no action signaled.
  const nActions = [];
  const c2 = makeDashboard({ paths: {}, done: (v) => nActions.push(v), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  c2.handleInput("\r");
  await flush();
  c2.handleInput("x");
  await flush();
  c2.handleInput("n");
  await flush();
  const detail = stripAnsi(c2.render(80).join("\n"));
  assert.deepEqual(nActions, [], "a declined delete signals no CRUD action");
  assert.match(detail, /x delete/, "the ordinary footer is back");
  assert.match(detail, /TRUST MODEL/i, "still in the trigger detail, not popped to the list");

  // esc path: no action, back to LIST (unchanged from before the confirm existed)
  c2.handleInput("\x1b");
  await flush();
  assert.deepEqual(nActions, [], "Esc from the trigger detail signals no CRUD action");
  await c2.dispose();
});

/** The rendered LIST and TRIGGER_DETAIL for one trigger, stripped of colour. */
async function renderTrigger(trigger) {
  const comp = makeDashboard({ paths: {}, done: () => {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => triggerSnap([trigger]) }) });
  await flush();
  const list = stripAnsi(comp.render(100).join("\n"));
  comp.handleInput("\r");
  await flush();
  return { list, detail: stripAnsi(comp.render(100).join("\n")) };
}

test("a command trigger's target and drill-in show /name, and the full staged line lives in the detail", async () => {
  // Before this, both surfaces rendered a bare "-" for a command trigger, as if it targeted nothing
  // (issue #188's display half). The /name comes from render.mjs's one exported vocabulary.
  const { list, detail } = await renderTrigger({ type: "comment", forge: "github", phrase: "@pi deploy", flow: null, command: "deploy prod --now", packages: false, image: null, skillsDir: null, instructions: false, resume: false, replicas: null });
  assert.ok(list.includes("/deploy"), "the target column shows the slash name, not '-'");
  assert.equal(list.includes("deploy prod --now"), false, "the args stay out of the list row");
  assert.ok(detail.includes("→ /deploy"), "the drill-in header names the command the way it names a flow");
  assert.ok(detail.includes("/deploy prod --now"), "the full staged line belongs in the detail, the operator's own session");
});

test("a trigger's row names its forge ONCE -- the target says it, so no badge repeats it", async () => {
  // The badge existed because the target read `-> github` for every forge, so a gitlab row contradicted its
  // own badge. Fixing the target removed the badge's REASON to exist, not merely its wrongness. render.mjs
  // keeps its badge, and its own suite still pins it, because that line never names the forge at all.
  const { list } = await renderTrigger({ type: "label", forge: "gitlab", any: ["pi:go"], all: [], none: [], flow: "fix" });
  assert.ok(list.includes("gitlab"), "the forge is named");
  assert.equal(list.includes("[gitlab]"), false, "and not named a second time as a badge");
});

test("a trigger's row names ITS forge, never github by default", async () => {
  // The row read `-> github <flow>  [gitlab]` before this: the line contradicting its own badge. The forge
  // is carried verbatim by read-model.mjs, so an unrecognised one shows as itself rather than as a
  // plausible default the operator would then trust.
  for (const forge of ["gitlab", "forgejo", "azure"]) {
    const { list } = await renderTrigger({ type: "label", forge, any: ["pi:go"], all: [], none: [], flow: "fix" });
    assert.ok(list.includes(forge), `${forge}: the row must name the forge it listens to`);
    assert.equal(list.includes("github"), false, `${forge}: and must not also claim github`);
  }
});

test("the trust model is per forge -- an azure trigger must not claim HMAC or a delivery GUID", async () => {
  // Both are FALSE on Azure: Service Hooks offer no HMAC at all and send no delivery-id header. A trust
  // model that is wrong is worse than one that is absent, because an operator reads it to decide whether
  // they are comfortable running the thing.
  const azure = (await renderTrigger({ type: "label", forge: "azure", any: ["pi:go"], all: [], none: [], flow: "fix" })).detail;
  assert.match(azure, /NO HMAC/);
  assert.equal(/X-GitHub-Delivery/.test(azure), false, "Azure sends no such header");
  assert.match(azure, /project membership/);

  const gitlab = (await renderTrigger({ type: "label", forge: "gitlab", any: ["pi:go"], all: [], none: [], flow: "fix" })).detail;
  assert.match(gitlab, /access level/, "a GitLab label is not an approval -- the resolved level is the gate");

  const forgejo = (await renderTrigger({ type: "label", forge: "forgejo", any: ["pi:go"], all: [], none: [], flow: "fix" })).detail;
  assert.match(forgejo, /repository permission/);

  const github = (await renderTrigger({ type: "label", forge: "github", any: ["pi:go"], all: [], none: [], flow: "fix" })).detail;
  assert.match(github, /X-GitHub-Delivery/);
});

/** Open RUN_DETAIL on the single canned run, with sandbox seams wired as given. */
async function openRunDetail(deps = {}, tui = fakeTui()) {
  const comp = makeDashboard({ paths: {}, done() {}, tui, intervalMs: 100000, deps: cannedDeps(deps) });
  await flush();
  comp.handleInput("\r"); // row 0 is the only run
  await flush();
  return comp;
}

test("RUN_DETAIL says what egress a sandbox opened HERE would get, and whose environment that is (#337)", async () => {
  // #337 item 2: the panel resolves PI_EGRESS from its own process, because that is what `openSandbox`
  // uses when `b` is pressed, and it cannot see the deployment's. The acceptance sentence is that it says
  // so, rather than claiming a mismatch it has no way to detect.
  const on = await openRunDetail({
    sandboxInfo: () => ({ retained: true, expiresIn: "19h", egress: { armed: true, proxy: "pi-dispatch-egress-proxy", source: "this shell" } }),
    launchSandbox: async () => {},
  });
  const out = stripAnsi(on.render(80).join("\n"));
  await on.dispose();
  assert.match(out, /sandbox\s+retained · 19h left/, "the retention verdict keeps its own line");
  assert.match(out, /egress on via pi-dispatch-egress-proxy/);
  assert.match(out, /read from this shell, not the deployment/);

  // An operator-set proxy name is unbounded. It is NOT hand-capped: `fitLine` already shortens it with
  // the pane's own ellipsis, at the same column, and a hand-cap would hardcode a glyph the ascii mode
  // deliberately swaps. What this pins is the property that matters, which is that the CAVEAT keeps its
  // own budget and survives whole however long the name is -- the whole reason the block is two lines.
  const long = await openRunDetail({
    sandboxInfo: () => ({ retained: true, expiresIn: "19h", egress: { armed: true, proxy: "an-extremely-long-egress-proxy-network-name-that-will-not-fit", source: "this shell" } }),
    launchSandbox: async () => {},
  });
  const longOut = stripAnsi(long.render(80).join("\n"));
  await long.dispose();
  assert.match(longOut, /egress on via an-extremely-long-egress-proxy-network/, "the name is there, as far as the budget reaches");
  assert.ok(
    longOut.split("\n").some((l) => l.includes("read from this shell, not the deployment")),
    "and the caveat survives whole beneath it, which is what the split is for",
  );
  // The budget is why it is two lines: `kv` leaves 53 columns for a value that `fitLine` CLIPS, not wraps,
  // and the one-line form is 64. A clipped caveat loses exactly the half that matters.
  for (const l of out.split("\n")) assert.ok(l.length <= 80, `line over budget: ${JSON.stringify(l)}`);
  // Un-clipped is the point, so assert the LONGEST part survives whole. `fitLine` truncates silently,
  // and a caveat cut at "not the" says the opposite of what it means.
  assert.match(out, /egress on via pi-dispatch-egress-proxy\s/, "the proxy name is not truncated");
  assert.ok(
    out.split("\n").some((l) => l.includes("read from this shell, not the deployment")),
    "and the caveat is on one line, whole",
  );
});

test("RUN_DETAIL renders an OFF and an UNREADABLE egress posture differently (#337)", async () => {
  const off = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: false, proxy: "pi-dispatch-egress-proxy", source: "this shell" } }), launchSandbox: async () => {} });
  const offOut = stripAnsi(off.render(80).join("\n"));
  await off.dispose();
  assert.match(offOut, /egress off \(docker's default bridge\)/, "off means the default bridge, not no network at all, and saying only `off` reads as the opposite");
  assert.doesNotMatch(offOut, /egress on/);

  // A run on the podman venue lands on its job's own `--network=private` with egress off, not a bridge (#429).
  const podman = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", runtime: "podman", egress: { armed: false, proxy: "pi-dispatch-egress-proxy", source: "this shell" } }), launchSandbox: async () => {} });
  const podmanOut = stripAnsi(podman.render(80).join("\n"));
  await podman.dispose();
  assert.match(podmanOut, /egress off \(podman's private network\)/);
  assert.doesNotMatch(podmanOut, /default bridge/);

  // A blank or whitespace-only PI_EGRESS_PROXY: `egressProxyName` falls back with `||`, so an empty one
  // gets the default and a whitespace one does not. Unsaid, the line read `egress on via` and stopped.
  const blank = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: true, proxy: "   ", source: "this shell" } }), launchSandbox: async () => {} });
  const blankOut = stripAnsi(blank.render(80).join("\n"));
  await blank.dispose();
  // COUNTED, not "blank or spaces": that sentence was not injective either -- one space, seven spaces and a
  // name whose text literally is that sentence all rendered the same line, while the line's whole point is
  // to name what `b` will look for.
  assert.match(blankOut, /egress on via a proxy whose name is 3 spaces/);
  for (const [raw, want] of [["", "is empty"], [" ", "is 1 space"], ["       ", "is 7 spaces"]]) {
    const one = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: true, proxy: raw, source: "this shell" } }), launchSandbox: async () => {} });
    const text = stripAnsi(one.render(80).join("\n"));
    await one.dispose();
    assert.match(text, new RegExp(`egress on via a proxy whose name ${want}`), JSON.stringify(raw));
  }

  // And a name with padding is shown WITH it, because the sentence beneath only means something if the
  // name shown is the name `b` will look for: `openSandbox` reads the variable itself and does not trim,
  // so `" myproxy "` is a container called `" myproxy "`. QUOTED since issue #367: this assertion used to
  // require the padding bare, and bare padding is exactly what a reader cannot see -- the leading space is
  // indistinguishable from the separator before it and the trailing one is invisible, so the line named a
  // container nobody could read off the screen. ASCII quotes, because `PI_DISPATCH_ASCII` exists to keep
  // this pane transcribable.
  const padded = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: true, proxy: " myproxy ", source: "this shell" } }), launchSandbox: async () => {} });
  const paddedOut = stripAnsi(padded.render(80).join("\n"));
  await padded.dispose();
  assert.match(paddedOut, /egress on via " myproxy "/, "the padding is part of the name, so it is part of what is shown, and quoted so it can be seen");
  assert.doesNotMatch(paddedOut, /egress on via {2}myproxy/, "not bare, which is how it read before");

  // THE EDGE TEST IS "VISIBLE", NOT "WHITESPACE". A `\s` test misses these two, which are exactly the edges
  // a reader cannot see, so the first version of this rule rendered them bare: the failure it exists to
  // prevent. And the escape is what makes the rendering injective and honest -- a TAB at the edge would
  // otherwise have been scrubbed to a space, so the operator read spaces and `b` looked for a tab.
  for (const [what, raw, want] of [
    ["zero-width space", "\u200bmyproxy\u200b", '"\\u200bmyproxy\\u200b"'],
    ["word joiner", "\u2060myproxy", '"\\u2060myproxy"'],
    ["tab", "\tmyproxy", '"\\tmyproxy"'],
    ["non-breaking space", "\u00a0myproxy", '"\\u00a0myproxy"'],
    ["an already-quoted name", '" myproxy "', '"\\" myproxy \\""'],
    // A CLEAN LEADING EDGE and an invisible trailing one: every other row here is dirty at the front, so
    // deleting the trailing-edge test survived the whole suite.
    ["a trailing non-breaking space", "myproxy\u00a0", '"myproxy\\u00a0"'],
    ["a trailing zero-width space", "myproxy\u200b", '"myproxy\\u200b"'],
    // The INTERIOR, which the first version scrubbed to a space so a tab and a space read alike.
    ["an interior tab", "my\tproxy", '"my\\tproxy"'],
    // Only-a-tab is NOT "blank or spaces": it is a different value, and saying so is the point.
    ["a name that is one tab", "\t", '"\\t"'],
    ["a name that is an ideographic space", "\u3000", '"\\u3000"'],
    // A TRAILING PLAIN SPACE, all-ASCII: the only shape that reaches the trailing-edge test on its own,
    // because every non-ASCII edge already fails the printable-interior test. Deleting that test survived
    // the suite until this row existed.
    ["a trailing space", "myproxy ", '"myproxy "'],
    ["a leading space only", " myproxy", '" myproxy"'],
  ]) {
    const comp = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: true, proxy: raw, source: "this shell" } }), launchSandbox: async () => {} });
    const text = stripAnsi(comp.render(80).join("\n"));
    await comp.dispose();
    assert.ok(text.includes(`egress on via ${want}`), `${what}: wanted ${want} in\n${text}`);
  }

  // The other half of the same rule: a name with no edge whitespace gains nothing, so every ordinary
  // deployment renders byte-identically to before.
  const plain = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { armed: true, proxy: "myproxy", source: "this shell" } }), launchSandbox: async () => {} });
  const plainOut = stripAnsi(plain.render(80).join("\n"));
  await plain.dispose();
  assert.match(plainOut, /egress on via myproxy/);
  assert.doesNotMatch(plainOut, /egress on via "/, "an ordinary name is never quoted");

  // `expiresIn` sits on the same line as a scrubbed sibling and was the one raw interpolation left in a
  // framed record pane. Latent through the real reader, which computes it arithmetically, so it is driven
  // through the seam the panel actually injects.
  const ESC2 = String.fromCharCode(27);
  const ttl = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: `3h${String.fromCharCode(13)}${ESC2}[2J${String.fromCharCode(155)}`, egress: { armed: true, proxy: "myproxy", source: "this shell" } }), launchSandbox: async () => {} });
  const ttlRaw = ttl.render(80).join("\n");
  await ttl.dispose();
  assert.match(stripAnsi(ttlRaw), /retained · 3h/, "the window is still reported");
  assert.doesNotMatch(ttlRaw.replace(new RegExp(`${ESC2}\\[[0-9;]*m`, "g"), ""), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, "but not its bytes");

  // `egressArmed` THROWS on a PI_EGRESS it cannot parse, and `openSandbox` refuses rather than opening a
  // shell on the open network. Rendering that as "off" would be the one reading that is wrong in the
  // dangerous direction.
  const bad = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "3h", egress: { malformed: true, source: "this shell" } }), launchSandbox: async () => {} });
  const badOut = stripAnsi(bad.render(80).join("\n"));
  await bad.dispose();
  assert.match(badOut, /egress unreadable/);
  assert.doesNotMatch(badOut, /egress off/);
});

test("RUN_DETAIL scrubs control bytes out of every record string it prints (#337)", async () => {
  // Item 3. The record is PII-free and worker-written, so this is not a trust judgement about the data:
  // a byte that moves the cursor, clears the screen or opens a hyperlink must not reach a terminal from a
  // stored field, whoever wrote it. Asserted on what the pane renders MINUS the styler's own escapes,
  // because the styler emits ESC and OSC-8 of its own and a naive "no ESC anywhere" check is both wrong
  // and green.
  const ESC = String.fromCharCode(27);
  const nasty = (s) => `${s}${String.fromCharCode(13)}${ESC}[2J${ESC}]8;;http://evil${String.fromCharCode(7)}${String.fromCharCode(155)}`;
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({
        ...SNAPSHOT,
        // EVERY record string the pane prints, including the eight the first version of this test missed:
      // `outcome` (the header is built from it), the two timestamps (`fmtStamp`'s unparseable fallback
      // returns the raw string), the four numeric-by-contract fields whose guards check presence and not
      // type, and `jobId`, which becomes the pane's own frame TITLE through `clipPlain`, which clips but
      // does not strip.
      runs: [
        {
          ...SNAPSHOT.runs[0],
          jobId: nasty("j1"),
          outcome: nasty("failed"),
          startedAt: nasty("2026-07-21T00:00:00.000Z"),
          endedAt: nasty("2026-07-21T00:00:01.000Z"),
          // A SHORT payload for the four numeric-by-contract fields: they share one line with their
          // neighbours, and a long value pushes the line past `inner` so `fitLine` clips the bytes away
          // before any assertion can see them. A single CR is enough and cannot be clipped out.
          budgetReserved: `1${String.fromCharCode(13)}`,
          attempt: `2${String.fromCharCode(13)}`,
          chainDepth: `3${String.fromCharCode(13)}`,
          chainRefused: `4${String.fromCharCode(13)}`,
          replica: 1,
          replicas: `2${String.fromCharCode(13)}`,
          host: nasty("host"),
          backend: nasty("local"),
          flow: nasty("tidy"),
          reason: nasty("why"),
          parentJobId: nasty("gh-0"),
        },
      ],
      }),
      sandboxInfo: () => null,
    }),
  });
  await flush();
  comp.handleInput("\r");
  await flush();
  const plain = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  // `stripAnsi` removes the styler's escapes; what survives is what the record contributed.
  for (const [name, code] of [["NUL", 0], ["BEL", 7], ["CR", 13], ["ESC", 27], ["DEL", 127], ["CSI", 155], ["C1-SOS", 152]]) {
    assert.ok(!plain.includes(String.fromCharCode(code)), `${name} from a record field reached the pane`);
  }
  assert.match(plain, /host/, "and the readable part of the value still renders");
  assert.match(plain, /run j1/, "including in the frame's own title");
});

test("nothing carries a control byte out of the panel: the armed question, the title, the clipboard (#337)", async () => {
  // Three routes the pane-by-pane sweep missed, each reached differently. The armed cancel question
  // prints a job id into the FOOTER; the frame TITLE goes through `clipPlain`, which clips without
  // stripping; and the clipboard is the one path where this is not about the terminal at all -- OSC-52
  // hands the bytes to the operator's system clipboard, and a carriage return inside a job id SUBMITS a
  // line when it is pasted at a shell prompt.
  const ESC = String.fromCharCode(27);
  const CR = String.fromCharCode(13);
  const dirty = `gh-9${CR}${ESC}[2J${String.fromCharCode(155)}`;
  // The armed question, on the ACTIVE row of its own component.
  const active = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: dirty, active: [{ jobId: dirty }] }), sandboxInfo: () => null }),
  });
  await flush();
  active.handleInput("x");
  await flush();
  const footer = stripAnsi(active.render(80).join("\n"));
  await active.dispose();
  assert.match(footer, /cancel active job gh-9/, "the question is armed");
  for (const code of [13, 27]) assert.ok(!footer.includes(String.fromCharCode(code)), `char ${code} reached the armed question`);

  // The frame title and the clipboard, in RUN_DETAIL on a finished run.
  const copied = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], jobId: dirty }] }),
      sandboxInfo: () => null,
      copyText: (t) => copied.push(t),
    }),
  });
  await flush();
  comp.handleInput("\r");
  await flush();
  const detail = stripAnsi(comp.render(80).join("\n"));
  assert.match(detail, /run gh-9/, "the title names the run");
  for (const code of [13, 27]) assert.ok(!detail.includes(String.fromCharCode(code)), `char ${code} reached the pane`);
  // THE UNFRAMED DEGRADE, which is where last round's fix stopped reaching. A title has two consumers
  // and only one of them is `frame()`: below `MIN_WIDTH`, or with a width that is not a finite number,
  // the pane returns the title as a bare array element. `admin/test/dashboard.test.mjs` already renders
  // at width 4 and width 0 elsewhere, so this is a supported mode rather than dead code.
  for (const w of [7, 0, Number.NaN, undefined]) {
    const degraded = stripAnsi(comp.render(w).join("\n"));
    for (const code of [13, 27, 155]) {
      assert.ok(!degraded.includes(String.fromCharCode(code)), `char ${code} reached the unframed title at width ${String(w)}`);
    }
  }
  comp.handleInput("y");
  await flush();
  await comp.dispose();
  assert.equal(copied.length, 1);
  for (const code of [13, 27]) assert.ok(!copied[0].includes(String.fromCharCode(code)), `char ${code} was handed to the system clipboard`);
  assert.match(copied[0], /gh-9/, "and the id is still copyable");
});

test("the cancel OUTCOME and the tail title carry nothing either (#337)", async () => {
  // Two more places a value the panel did not write reaches the same footer and the same frame. The
  // cancel ack is read out of redis by another process (`cancel-state.mjs`), and the tail's title is a
  // queue-side id -- neither is a stored run record, and both land beside things that are.
  const ESC = String.fromCharCode(27);
  const dirty = `worker-A${String.fromCharCode(13)}${ESC}[2J${String.fromCharCode(155)}`;
  const active = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: dirty, active: [{ jobId: dirty }] }),
      cancelActive: async () => ({ ack: dirty }),
      tailLog: () => ({ lines: ["L"] }),
    }),
  });
  await flush();
  active.handleInput("x");
  await flush();
  active.handleInput("y");
  await flush();
  const note = stripAnsi(active.render(80).join("\n"));
  for (const code of [13, 27, 155]) assert.ok(!note.includes(String.fromCharCode(code)), `char ${code} reached the cancel outcome`);
  assert.match(note, /cancel accepted by worker-A/, "and the outcome still names who accepted it");

  // Three of `cancelNote`'s branches interpolate something the panel did not write, so the other two
  // carrying an id are driven too rather than left to the one that happened to be first.
  for (const [res, expect] of [
    [{ ok: true, jobId: dirty }, /cancelled worker-A/],
    [{ invalid: dirty }, /rejected: worker-A/],
    // Issue #477: the job's past is read off its counter, so a held retry is not said to have never run.
    [{ ok: true, jobId: "j1" }, /cancelled j1: it never ran; no record written/],
    // Issue #1436: what became of the question the held job answered.
    [{ ok: true, jobId: "j1", question: "ended" }, /cancelled j1: its question ended with it; it never ran/],
    [{ ok: true, jobId: "j1", question: "unread" }, /cancelled j1: whether its question ended is not known; it never ran/],
    [{ ok: true, jobId: "j1", question: "ended", left: true }, /cancelled j1: its question ended, so it refuses itself at its pickup/],
    [{ ok: true, jobId: "j2", attemptsMade: 1 }, /cancelled j2: it made 1 attempt before and was waiting to retry/],
    [{ ok: true, jobId: "j3", touchWarning: "touch-tracking-incomplete" }, /touch tracking is incomplete/],
  ]) {
    const one = makeDashboard({
      paths: {},
      done() {},
      tui: fakeTui(),
      intervalMs: 100000,
      deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: dirty, active: [{ jobId: dirty }] }), cancelActive: async () => res }),
    });
    await flush();
    one.handleInput("x");
    await flush();
    one.handleInput("y");
    await flush();
    const out = stripAnsi(one.render(80).join("\n"));
    await one.dispose();
    assert.match(out, expect);
    for (const code of [13, 27, 155]) assert.ok(!out.includes(String.fromCharCode(code)), `char ${code} reached a cancel outcome`);
  }

  // The tail's own frame title, framed and degraded.
  active.handleInput("\r");
  await flush();
  for (const w of [80, 7]) {
    const tail = stripAnsi(active.render(w).join("\n"));
    for (const code of [13, 27, 155]) assert.ok(!tail.includes(String.fromCharCode(code)), `char ${code} reached the tail title at width ${w}`);
  }
  await active.dispose();
});

test("the LIST rows hold the same property as the drill-in (#337)", async () => {
  // The issue named RUN_DETAIL, and the belt covers the LIST too, because a row that prints the same
  // stored field raw into the same terminal is a belt the next reader will assume covers both. Driven on
  // the LIST itself, which the drill-in test never renders.
  const ESC = String.fromCharCode(27);
  const nasty = (s) => `${s}${String.fromCharCode(13)}${ESC}[2J`;
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], jobId: nasty("j1"), target: nasty("o/r"), flow: nasty("tidy"), outcome: "failed", reason: nasty("why"), replica: 1, replicas: `2${String.fromCharCode(13)}` }] }),
    }),
  });
  await flush();
  const plain = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  for (const [name, code] of [["CR", 13], ["ESC", 27]]) {
    assert.ok(!plain.includes(String.fromCharCode(code)), `${name} from a record field reached a LIST row`);
  }
  assert.match(plain, /j1/, "and the row still shows the run");
});

test("`targetUrl` itself refuses a dirty repo half, which is now its only pin (#382)", () => {
  // THE TEST BELOW NO LONGER PINS THIS. It was written when the target was rendered as an OSC-8 link, so a
  // dirty URL reached the terminal inside the payload; nothing emits a link now, and the pane gate cleans
  // the row whatever `targetUrl` answers -- so removing the control-byte check left the whole suite green.
  // The check is worth keeping (the `y` copy seam puts this string on the operator's clipboard, and a
  // clipboard is not a pane), so it is pinned where it lives instead of through a renderer.
  assert.equal(targetUrl({ kind: "github", target: "o/r#5" }), "https://github.com/o/r/issues/5");
  for (const target of ["o\u0007evil/r#5", "o\u001b[2Jevil/r#5", "o\u009b2Jevil/r#5", "o\u009d8;;evil/r#5", "o\u0000evil/r#5"]) {
    assert.equal(targetUrl({ kind: "github", target }), null, `a control byte in the repo half yields no URL: ${JSON.stringify(target)}`);
  }
});

test("a control byte cannot reach the terminal through the target's OSC-8 URL either (#337)", async () => {
  // The hole the first version left, on the exact call its own rationale cites: `show(r.target)` scrubbed
  // the DISPLAYED half of `styler.link(styler.fg("accent", show(r.target)), url)` while `targetUrl` built
  // the URL from the RAW field. `targetUrl`'s `[^#\s]+` excludes whitespace, and JS `\s` does not include
  // ESC, BEL or NUL, so a github target carried them into an OSC-8 payload a BEL terminates early.
  //
  // Asserted on the RAW render rather than the stripped one, because `stripAnsi` swallows everything
  // between the OSC opener and its BEL -- which is precisely why the first version's test could not see
  // this. A clear-screen hidden inside a hyperlink payload is invisible to a stripped-text assertion.
  const ESC = String.fromCharCode(27);
  const BEL = String.fromCharCode(7);
  for (const target of [`o${BEL}evil/r#5`, `o${ESC}[2Jevil/r#5`, `o${ESC}]8;;http://evil${BEL}/r#5`, `o${String.fromCharCode(155)}2Jevil/r#5`, `o${String.fromCharCode(157)}8;;evil/r#5`]) {
    // A REAL theme, so the styler emits its own escapes and the assertion below has something to
    // discriminate. Its LIMIT, since #382 removed the hyperlink: this now pins the pane gate rather than
    // `targetUrl`'s own refusal, which the test above pins directly.
    const theme = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };
    const comp = makeDashboard({
      paths: {},
      done() {},
      tui: fakeTui(),
      intervalMs: 100000,
      theme,
      deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], kind: "github", target }] }), sandboxInfo: () => null }),
    });
    await flush();
    comp.handleInput("\r");
    await flush();
    const raw = comp.render(80).join("\n");
    await comp.dispose();
    // Whatever the styler emits, the URL it was handed cannot carry the record's bytes: either the target
    // no longer yields a URL at all, or the URL is clean.
    // Discriminating assertion, and getting it right took two tries. Parsing the OSC-8 payloads is NOT
    // enough: a BEL inside one ends the sequence early, so a parser captures a clean prefix and calls the
    // rest someone else's problem. And `stripAnsi` is not enough either, because it swallows everything
    // between an OSC opener and its BEL, which is exactly where a clear-screen would hide.
    //
    // So: strip only the styler's own SGR, and then require that NO escape and NO bell survive. Every
    // target in this loop carries control bytes, so a correct `targetUrl` yields no URL for any of them
    // and the pane emits no OSC-8 at all; a `targetUrl` that admits them emits one and this goes red.
    // The visible text may still read "evil" -- scrubbing replaces control bytes with spaces, it does not
    // censor words, and a target an operator can read is the point of showing it.
    const sgrStripped = raw.split(/\u001b\[[0-9;]*m/g).join("");
    for (const code of [0, 7, 13, 27, 127]) {
      assert.ok(!sgrStripped.includes(String.fromCharCode(code)), `char ${code} survived into the pane for target ${JSON.stringify(target)}`);
    }
  }
});

test("the outcome word is a record string and is scrubbed like the rest (#337)", async () => {
  // It was not, and it is the field the header line is BUILT from, so "every record string" was false of
  // the one the pane prints first. The enum comparisons read the raw value, so a scrubbed display cannot
  // change which glyph or colour a run gets.
  const ESC = String.fromCharCode(27);
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], outcome: `failed${ESC}[2J`, reason: null }] }), sandboxInfo: () => null }),
  });
  await flush();
  comp.handleInput("\r");
  await flush();
  const plain = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.ok(!plain.includes(ESC), "the outcome word reached the pane with an escape in it");
  assert.match(plain, /✘ failed/, "and it still renders as the failure it is");

  // The comparisons read the RAW value rather than the scrubbed one. That split is INTENT and no test can
  // pin it: `show` maps a control byte to a space, so a dirty value can never become one of the two enum
  // words, and both readings give the same glyph for every input. What this renders is the display half,
  // which the loop above already covers; it is here because a decision should read the stored value.
  const dirtyEnum = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], outcome: `${String.fromCharCode(1)}completed`, reason: null }] }), sandboxInfo: () => null }),
  });
  await flush();
  dirtyEnum.handleInput("\r");
  await flush();
  const dirtyPlain = stripAnsi(dirtyEnum.render(80).join("\n"));
  await dirtyEnum.dispose();
  assert.match(dirtyPlain, /✘ {2}completed/, "a byte in front of the word is not the word, so it is not the clean-completion glyph");
});

test("RUN_DETAIL shows a run's retention state, and offers `b` only when there is something to open", async () => {
  const retained = await openRunDetail({
    sandboxInfo: () => ({ retained: true, expiresIn: "19h" }),
    launchSandbox: async () => {},
  });
  const out = stripAnsi(retained.render(80).join("\n"));
  await retained.dispose();
  assert.match(out, /sandbox\s+retained · 19h left/);
  assert.match(out, /b\s+sandbox/, "the footer advertises the key");

  const swept = await openRunDetail({ sandboxInfo: () => ({ retained: false, reason: "swept" }), launchSandbox: async () => {} });
  const sweptOut = stripAnsi(swept.render(80).join("\n"));
  await swept.dispose();
  assert.match(sweptOut, /sandbox\s+swept/);
  assert.equal(/b\s+sandbox/.test(sweptOut), false, "a key that would refuse is not advertised");
});

test("RUN_DETAIL says of a run with no kept directory that it was swept, or never kept (#1023)", async () => {
  // A run whose trigger keeps no sandbox has no manifest, exactly as a swept run has none. The verdict's words say
  // both, and they are what the pane prints: the real verdict, over a retention root that holds nothing for the run.
  const { sandboxRetentionOf } = await import("../src/sandbox-verdict.mjs");
  const { tempDir } = await import("./helpers/temp-dir.mjs");
  const verdict = sandboxRetentionOf({ sandboxDir: tempDir("no-sandbox-kept-"), sandboxRetentionHours: 24 }, "repeat:sync:1700000000000");
  assert.deepEqual(verdict, { retained: false, why: "swept", reason: "swept, or never kept" });
  for (const [name, info] of [["the verdict's words", verdict], ["a verdict with no words of its own", { retained: false }]]) {
    const pane = await openRunDetail({ sandboxInfo: () => info, launchSandbox: async () => {} });
    const out = stripAnsi(pane.render(80).join("\n"));
    await pane.dispose();
    assert.match(out, /sandbox\s+swept, or never kept\s+│/, name);
    assert.equal(/b\s+sandbox/.test(out), false, `${name}: nothing to open, so no key`);
  }
});

test("`b` suspends pi's TUI around the launch, and resumes it even when the launch fails", async () => {
  // The whole contract of the handoff: docker owns the terminal only BETWEEN stop and start, and start is
  // in a `finally` so a failed launch cannot leave the panel suspended with no way back.
  const order = [];
  const tui = {
    requestRender: (force) => order.push(force ? "requestRender(true)" : "requestRender"),
    stop: () => order.push("stop"),
    start: () => order.push("start"),
  };
  const comp = await openRunDetail(
    {
      sandboxInfo: () => ({ retained: true }),
      launchSandbox: async ({ jobId }) => {
        order.push(`launch:${jobId}`);
      },
    },
    tui,
  );
  order.length = 0; // drop the renders from opening the view
  comp.handleInput("b");
  await flush();
  await comp.dispose();
  assert.deepEqual(order, ["stop", "launch:j1", "start", "requestRender(true)"]);

  const failOrder = [];
  const failTui = {
    requestRender: (force) => failOrder.push(force ? "requestRender(true)" : "requestRender"),
    stop: () => failOrder.push("stop"),
    start: () => failOrder.push("start"),
  };
  const failing = await openRunDetail(
    {
      sandboxInfo: () => ({ retained: true }),
      launchSandbox: async () => {
        failOrder.push("launch");
        throw new Error("docker exploded");
      },
    },
    failTui,
  );
  failOrder.length = 0;
  failing.handleInput("b");
  await flush();
  await failing.dispose();
  assert.deepEqual(failOrder, ["stop", "launch", "start", "requestRender(true)"], "the finally is the whole guarantee");
});

test("`b` is inert without the seam, and inert on a swept run -- it never suspends the panel for nothing", async () => {
  for (const [deps, why] of [
    [{ sandboxInfo: () => ({ retained: true }) }, "an unwired build has no launchSandbox"],
    [{ sandboxInfo: () => ({ retained: false, reason: "swept" }), launchSandbox: async () => {} }, "there is nothing retained to open"],
  ]) {
    const order = [];
    const tui = { requestRender() {}, stop: () => order.push("stop"), start: () => order.push("start") };
    const comp = await openRunDetail(deps, tui);
    comp.handleInput("b");
    await flush();
    await comp.dispose();
    assert.deepEqual(order, [], why);
  }
});

test("escape still backs out of RUN_DETAIL and drops the sandbox state it read on entry", async () => {
  const comp = await openRunDetail({ sandboxInfo: () => ({ retained: true, expiresIn: "19h" }), launchSandbox: async () => {} });
  assert.match(stripAnsi(comp.render(80).join("\n")), /sandbox\s+retained/);
  comp.handleInput("\x1b");
  await flush();
  const out = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(out, /TRIGGERS|PAUSED/, "back on the list");
});

// --- replica runs in the panel (REQ-REPLICA-RUNS) ---

/** A snapshot holding a replica PAIR on one target, plus one ordinary run. */
const REPLICA_SNAPSHOT = {
  ...SNAPSHOT,
  activeJobId: null,
  runs: [
    { jobId: "gh-g1-r1", target: "o/r#5", flow: "fix", outcome: "completed", turns: 4, replica: 1, replicas: 2, endedAt: "2026-08-01T00:00:00.000Z" },
    { jobId: "gh-g1-r2", target: "o/r#5", flow: "fix", outcome: "completed", turns: 6, replica: 2, replicas: 2, endedAt: "2026-08-01T00:01:00.000Z" },
    { jobId: "gh-g2", target: "o/r#6", flow: "fix", outcome: "completed", turns: 3, endedAt: "2026-08-01T00:02:00.000Z" },
  ],
};

test("the runs list badges each replica, and leaves an unreplicated row unmarked", async () => {
  // A row that is silently one of two racing jobs is the misreading this list can produce: two rows on one
  // target look like an accidental double-run rather than the pair the operator asked for.
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => REPLICA_SNAPSHOT }) });
  await flush();
  const out = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.match(out, /r1\/2 gh-g1-r1/);
  assert.match(out, /r2\/2 gh-g1-r2/);
  assert.doesNotMatch(out, /r\d\/\d gh-g2/, "the unreplicated run carries no badge at all");
});

test("RUN_DETAIL names the sibling replica, reusing the scan the chain line already does", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => REPLICA_SNAPSHOT }) });
  await flush();
  comp.handleInput("\r"); // selected 0 is the first replica
  await flush();
  const detail = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.match(detail, /replica\s+r1\/2/);
  assert.match(detail, /sibling r2 gh-g1-r2/, "matched on same target + flow, different index");
});

test("RUN_DETAIL shows no replica line for an ordinary run", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  comp.handleInput("\x1b[B");
  comp.handleInput("\r");
  await flush();
  const detail = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.doesNotMatch(detail, /replica/, "an ordinary post-mortem is byte-identical to before the feature");
});

test("TRIGGER_DETAIL states the multiplier for a replicating trigger, and 'one run per delivery' otherwise", async () => {
  const open = async (replicas) => {
    const snap = triggerSnap([{ type: "label", any: ["bug"], all: [], none: [], flow: "fix", forge: "github", replicas }]);
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
    await flush();
    comp.handleInput("\r");
    await flush();
    const out = stripAnsi(comp.render(80).join("\n"));
    await comp.dispose();
    return out;
  };

  const racing = await open(2);
  assert.match(racing, /replicas\s+2 sandboxes race this flow/);
  assert.match(racing, /2 budget slots reserved/, "the arithmetic is stated where the trust model is read, not only in the docs");
  assert.match(racing, /nothing cancels a sibling/);

  // The "I checked" dim default, not an omitted row: a missing row reads as "I don't know".
  const plain = await open(null);
  assert.match(plain, /replicas\s+one run per delivery/);
  assert.doesNotMatch(plain, /budget slots reserved/);
});

// --- runs viewport, section jump, detail navigation, sort (dashboard usability, issue #71) ---

/** A snapshot with `n` runs named r0..r(n-1), newest-first like listRuns serves them. */
const manyRuns = (n) => ({
  ...SNAPSHOT,
  activeJobId: null,
  runs: Array.from({ length: n }, (_, i) => ({
    jobId: `r${i}`,
    target: "o/r#1",
    flow: "f",
    outcome: "completed",
    reason: null,
    turns: 1,
    tokens: { input: 1, output: 1, total: 100 + i, cost: (100 + i) / 1000 },
    endedAt: `2026-07-21T00:00:${String(59 - i).padStart(2, "0")}.000Z`,
  })),
});

test("the runs list is a cursor-following viewport with edge markers, not a 50-row wall", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => manyRuns(15) }) });
  await flush();

  const first = stripAnsi(comp.render(80).join("\n"));
  assert.match(first, /r0/, "the window opens at the top of the list");
  assert.match(first, /r9/, "a full viewport of rows is visible");
  assert.doesNotMatch(first, /\br12\b/, "rows past the viewport are not rendered");
  assert.match(first, /↓ 5 more/, "the lower edge marker counts what is out of view");
  assert.doesNotMatch(first, /↑ \d+ more/, "no upper marker at the top");

  for (let i = 0; i < 12; i++) comp.handleInput("\x1b[B");
  await flush();
  const scrolled = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(scrolled, /↑ 5 more/, "the window followed the cursor down");
  assert.match(scrolled, /\br14\b/, "the last records are reachable now");
  assert.match(scrolled, /› .*r12/, "the cursor row is inside the window");
});

test("Tab jumps between the trigger and run section heads instead of arrowing through every row", async () => {
  const snap = { ...manyRuns(3), triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix" }] } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();

  comp.handleInput("\t"); // from the trigger head to the first run row
  comp.handleInput("\r");
  await flush();
  const runDetail = stripAnsi(comp.render(80).join("\n"));
  assert.match(runDetail, /run r0/, "Tab then Enter opens the first run, not the trigger");

  comp.handleInput("\x1b"); // back to LIST
  await flush();
  comp.handleInput("\t"); // and back to the trigger head
  comp.handleInput("\r");
  await flush();
  const trgDetail = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(trgDetail, /TRUST MODEL/i, "Tab wraps back to the triggers section");
});

test("←/→ walk the run records inside RUN_DETAIL and re-read sandbox state through the seam", async () => {
  const seen = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => manyRuns(3),
      sandboxInfo: ({ jobId }) => {
        seen.push(jobId);
        return null;
      },
    }),
  });
  await flush();

  comp.handleInput("\r"); // open r0
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /run r0/);

  comp.handleInput("\x1b[C"); // → r1
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /run r1/, "right steps to the next record in place");

  comp.handleInput("\x1b[C"); // → r2
  comp.handleInput("\x1b[C"); // → past the end: stays put
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /run r2/, "the last record is a wall, not a wrap");

  comp.handleInput("\x1b[D"); // ← r1
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /run r1/, "left steps back");
  assert.deepEqual(seen, ["r0", "r1", "r2", "r1"], "sandbox state is one read per record shown, through the seam");

  // The LIST cursor followed, so Esc lands on the run being read rather than where the walk began.
  comp.handleInput("\x1b");
  await flush();
  const list = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(list, /› .*\br1\b/, "the list cursor is on the record the walk ended at");
});

test("'o' cycles the runs sort; absent numbers sort last and the divider names the order", async () => {
  const snap = {
    ...SNAPSHOT,
    activeJobId: null,
    runs: [
      { jobId: "rA", target: "o/r#1", flow: "f", outcome: "completed", turns: 1, tokens: { total: 100, cost: 0.9 }, endedAt: "2026-07-21T00:00:03.000Z" },
      { jobId: "rB", target: "o/r#1", flow: "f", outcome: "failed", reason: "error", turns: 1, tokens: { total: 900, cost: 0.1 }, endedAt: "2026-07-21T00:00:02.000Z" },
      { jobId: "rC", target: "o/r#1", flow: "f", outcome: "completed", turns: 1, tokens: null, endedAt: "2026-07-21T00:00:01.000Z" },
    ],
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();

  const order = (out) => ["rA", "rB", "rC"].sort((a, b) => out.indexOf(a) - out.indexOf(b)).join(",");
  const time = stripAnsi(comp.render(80).join("\n"));
  assert.match(time, /o time/, "the divider names the default order");
  assert.equal(order(time), "rA,rB,rC", "time is listRuns' own order");

  comp.handleInput("o");
  await flush();
  const tokens = stripAnsi(comp.render(80).join("\n"));
  assert.match(tokens, /o tokens/);
  assert.equal(order(tokens), "rB,rA,rC", "tokens descending, and a null tokens record sorts LAST -- unknown is not cheap");

  comp.handleInput("o");
  await flush();
  const cost = stripAnsi(comp.render(80).join("\n"));
  assert.equal(order(cost), "rA,rB,rC", "cost descending, null still last");

  comp.handleInput("o");
  await flush();
  const outcome = stripAnsi(comp.render(80).join("\n"));
  assert.equal(order(outcome), "rB,rA,rC", "outcome puts failures first -- the triage order");

  comp.handleInput("o");
  await flush();
  const wrapped = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(wrapped, /o time/, "the cycle wraps back to time");
});

test("Enter opens the row the sorted list shows, not the row the unsorted list had there", async () => {
  const snap = {
    ...SNAPSHOT,
    activeJobId: null,
    runs: [
      { jobId: "rA", target: "o/r#1", flow: "f", outcome: "completed", turns: 1, tokens: { total: 100, cost: 0.1 }, endedAt: "2026-07-21T00:00:02.000Z" },
      { jobId: "rB", target: "o/r#1", flow: "f", outcome: "completed", turns: 1, tokens: { total: 900, cost: 0.9 }, endedAt: "2026-07-21T00:00:01.000Z" },
    ],
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  comp.handleInput("o"); // tokens sort: rB now leads
  comp.handleInput("\r");
  await flush();
  const detail = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(detail, /run rB/, "the cursor and the rendered order share one rows model");
});

test("a cron trigger whose scheduler is overdue or stall-capped carries an amber badge in LIST", async () => {
  const open = async (schedulers, stalls, stallMax) => {
    const snap = {
      ...SNAPSHOT,
      activeJobId: null,
      runs: [],
      triggers: { triggers: [{ type: "cron", id: "s1", pattern: "0 3 * * *", folder: "/p", flow: "tidy" }] },
      schedulers,
      schedulerStalls: stalls,
      schedulerStallMax: stallMax,
    };
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
    await flush();
    const out = stripAnsi(comp.render(80).join("\n"));
    await comp.dispose();
    return out;
  };

  const overdue = await open([{ key: "s1", next: 1, overdueMs: 60000 }], {}, 2);
  assert.match(overdue, /⚠ overdue/, "an overdue scheduler is a LIST-level fact, not only a drill-in one");

  const stalled = await open([{ key: "s1", next: 1, overdueMs: 0 }], { s1: 2 }, 2);
  assert.match(stalled, /⚠ stalled/, "a stall counter at the backstop max badges the row");

  const healthy = await open([{ key: "s1", next: 1, overdueMs: 0 }], {}, 2);
  assert.doesNotMatch(healthy, /⚠/, "a healthy row renders byte-identically to before");
});

// --- OSC-8 links, OSC-52 copy, live-tail search, height-aware collapsing (the terminal round) ---

/** A theme whose fg/bold emit real SGR (the shape the width tests above use), shared by this section. */
const SGR_THEME = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };

/** The canned run re-declared as a github one: `kind` is what targetUrl keys off. */
const githubRunSnap = () => ({ ...SNAPSHOT, runs: [{ ...SNAPSHOT.runs[0], kind: "github" }] });

test("targetUrl: a github repo#N target yields the one derivable URL; everything else is null", () => {
  // issues/N redirects to pull/N when N is a PR, so the one shape covers both kinds.
  assert.equal(targetUrl({ kind: "github", target: "o/r#5" }), "https://github.com/o/r/issues/5");
  assert.equal(targetUrl({ kind: "github", target: "acme/web#123" }), "https://github.com/acme/web/issues/123");
  // A gitlab/azure/forgejo instance host is unknowable from the record: null, never a guessed URL.
  assert.equal(targetUrl({ kind: "gitlab", target: "grp/proj#5" }), null);
  assert.equal(targetUrl({ kind: "local", target: "local:folder" }), null);
  assert.equal(targetUrl({ kind: "github", target: "o/r#" }), null, "malformed: no number");
  assert.equal(targetUrl({ kind: "github", target: "o r#5" }), null, "malformed: whitespace in the repo");
  assert.equal(targetUrl({ kind: "github", target: null }), null);
  assert.equal(targetUrl(null), null);
});

test("NO pane emits an OSC-8 hyperlink any more, under any theme (#382)", async () => {
  // THE FEATURE WAS REMOVED, and the reason is the gate: it can only allowlist a SHAPE, and a hyperlink an
  // attacker wrote into a trigger field is shaped exactly like the one this panel used to write around a
  // run's target. Keeping the shape kept theirs -- their URL under their display text, which is phishing in
  // the operator's terminal, and an adversarial pass measured 29 such lines still reaching the screen while
  // the sweep that was supposed to catch them normalised OSC-8 away before counting. The target TEXT still
  // prints; what is gone is the click. `targetUrl` itself stays, because `y` copies it.
  for (const [what, theme] of [["a theme", SGR_THEME], ["the plain path", undefined]]) {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, ...(theme ? { theme } : {}), deps: cannedDeps({ fetchSnapshot: async () => githubRunSnap() }) });
    await flush();
    const list = comp.render(80);
    comp.handleInput("\r"); // the run is row 0 (no triggers, no active row in this snapshot)
    await flush();
    const detail = comp.render(80);
    await comp.dispose();
    for (const [pane, lines] of [["LIST", list], ["RUN_DETAIL", detail]]) {
      assert.ok(!lines.join("\n").includes("\u001b]8;;"), `${what}, ${pane}: no hyperlink`);
      assert.ok(lines.join("\n").includes("o/r#5"), `${what}, ${pane}: the target text is still printed`);
      // LIST fills the width; RUN_DETAIL is a narrower drill centred in it, so the claim that holds for
      // both is the bound, and the equality is asserted where it is the promise.
      for (const l of lines) assert.ok(visibleLen(l) <= 80, `${what}, ${pane}: no row exceeds the width`);
      if (pane === "LIST") for (const l of lines) assert.equal(visibleLen(l), 80, `${what}: every LIST row measures the frame width`);
    }
  }
});

test("`y`/`Y` copy the job id and target URL through the seam, with a one-input transient note", async () => {
  const copied = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => githubRunSnap(), copyText: (text) => copied.push(text) }),
  });
  await flush();
  comp.handleInput("\r"); // open RUN_DETAIL on j1
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /y copy/, "the footer advertises the key while the seam is wired");

  comp.handleInput("y");
  assert.deepEqual(copied, ["j1"], "y hands the terminal the job id");
  assert.match(stripAnsi(comp.render(80).join("\n")), /copied job id/, "the acknowledgment rides the footer");
  comp.handleInput("z"); // any next input outdates the note (z is otherwise inert in RUN_DETAIL)
  assert.doesNotMatch(stripAnsi(comp.render(80).join("\n")), /copied/, "the note is transient by construction");

  comp.handleInput("Y");
  assert.deepEqual(copied, ["j1", "https://github.com/o/r/issues/5"], "Y hands over the browsable URL");
  assert.match(stripAnsi(comp.render(80).join("\n")), /copied target url/);
  await comp.dispose();
});

test("without the copy seam y/Y are inert and unadvertised; Y with no derivable URL copies nothing", async () => {
  const bare = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  bare.handleInput("\x1b[B");
  bare.handleInput("\r");
  await flush();
  assert.doesNotMatch(stripAnsi(bare.render(80).join("\n")), /y copy/, "no seam, no hint");
  bare.handleInput("y");
  bare.handleInput("Y");
  assert.doesNotMatch(stripAnsi(bare.render(80).join("\n")), /copied/, "no seam, no note");
  await bare.dispose();

  // SNAPSHOT's run carries no `kind`, so targetUrl is null: Y must stay inert rather than guess a URL.
  const copied = [];
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ copyText: (t) => copied.push(t) }) });
  await flush();
  comp.handleInput("\r");
  await flush();
  comp.handleInput("Y");
  assert.deepEqual(copied, [], "no URL, no copy");
  assert.doesNotMatch(stripAnsi(comp.render(80).join("\n")), /copied/, "and no note claiming otherwise");
  await comp.dispose();
});

// --- LIVE_TAIL search: the `/` layer, n/N navigation, the post-clip highlight ---

const TAIL_CANNED = ["alpha", "beta ERR one", "gamma", "delta err two", "epsilon"];

/** A dashboard with LIVE_TAIL open (`l` from LIST) over canned tail lines. */
async function openTail(lines, { theme } = {}) {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    theme,
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jA" }), tailLog: () => ({ lines }) }),
  });
  await flush();
  comp.handleInput("l");
  await flush();
  await flush();
  return comp;
}

test("'/' opens the tail search; printable keys land in the query first; Enter arms; n/N navigate and wrap", async () => {
  const comp = await openTail(TAIL_CANNED);
  comp.handleInput("/");
  await flush();
  comp.handleInput("t"); // a printable must join the query, never act as a view key
  await flush();
  let out = stripAnsi(comp.render(80).join("\n"));
  assert.match(out, /\/ t/, "the bar renders the typed query");

  comp.handleInput("\x7f"); // backspace routes to the input too
  for (const ch of "err") comp.handleInput(ch);
  comp.handleInput("\r"); // Enter closes the input, keeping the query armed
  await flush();
  out = stripAnsi(comp.render(80).join("\n"));
  assert.doesNotMatch(out, /\/ err/, "the bar is closed");
  assert.match(out, /\/err · 0\/2/, "the footer names the armed query and the match count before any jump");
  assert.match(out, /follow/, "arming alone does not disturb follow mode");

  comp.handleInput("n");
  await flush();
  out = stripAnsi(comp.render(80).join("\n"));
  assert.match(out, /paused/, "a matched jump suspends follow exactly as manual scrolling does");
  assert.match(out, /\/err · 1\/2/, "the footer shows the match position");

  comp.handleInput("n");
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /\/err · 2\/2/);

  comp.handleInput("n"); // past the last match: wraps to the first
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /\/err · 1\/2/, "n wraps");

  comp.handleInput("N"); // before the first match: wraps back to the last
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /\/err · 2\/2/, "N wraps");
  await comp.dispose();
});

test("Esc pops the search layer first, the view second; an unmatched query says so", async () => {
  const comp = await openTail(TAIL_CANNED);
  comp.handleInput("/");
  for (const ch of "zzz") comp.handleInput(ch);
  comp.handleInput("\r");
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /\/zzz · no match/, "an armed query with no hit is stated in the footer");
  comp.handleInput("n"); // nothing to jump to: stays put
  await flush();
  const still = stripAnsi(comp.render(80).join("\n"));
  assert.match(still, /no match/);
  assert.match(still, /follow/, "a jump that cannot happen does not suspend follow");

  comp.handleInput("\x1b"); // pops the search alone
  await flush();
  const popped = stripAnsi(comp.render(80).join("\n"));
  assert.doesNotMatch(popped, /\/zzz/, "the query is cleared");
  assert.match(popped, /live jA/, "still in the tail view");

  comp.handleInput("\x1b"); // now the view pops
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /pi-dispatch/, "back on the LIST");
  await comp.dispose();
});

test("the current match line is highlighted post-clip under a theme, and every line stays width-true", async () => {
  const comp = await openTail(TAIL_CANNED, { theme: SGR_THEME });
  comp.handleInput("/");
  for (const ch of "err") comp.handleInput(ch);
  comp.handleInput("\r");
  comp.handleInput("n");
  await flush();
  const lines = comp.render(80);
  await comp.dispose();
  // The warning wrap sits AROUND the clipped text: clip ran first (the untrusted-byte gate), color second.
  assert.ok(lines.some((l) => l.includes("\x1b[38;5;42mbeta ERR one")), "the match line is color-wrapped after clip");
  assert.ok(!lines.some((l) => l.includes("\x1b[38;5;42mgamma")), "non-match tail lines stay plain clip output");
  for (const l of lines) {
    assert.equal(visibleLen(l), 80, `every framed line is exactly 80 visible cols: ${JSON.stringify(stripAnsi(l))}`);
  }
});

// --- height-aware collapsing: the injected terminalRows seam and the section collapse budget ---

/** A tall LIST snapshot: 4 triggers, 6 pause windows, 3 runs -- enough to overflow a short terminal. */
const tallSnap = () => ({
  ...manyRuns(3),
  triggers: { triggers: Array.from({ length: 4 }, (_, i) => ({ type: "label", any: [`t${i}`], all: [], none: [], flow: "fix" })) },
  pauseWindows: { windows: Array.from({ length: 6 }, (_, i) => ({ scope: `acme/p${i}`, from: "01:00", to: "02:00", tz: "UTC", fromMin: 60, toMin: 120 })) },
});

test("with terminalRows the LIST collapses by priority, never the cursor's section, and fits the budget", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => tallSnap(), terminalRows: () => 20 }),
  });
  await flush();

  // Cursor opens on the triggers: they stay expanded while everything foldable around them gives way.
  // 20 rows, not 18: the scoped-limits section (issue #242) costs a RULE + divider even fully folded,
  // and the collapse is best-effort by doctrine -- the floor moved with the section count.
  let text = stripAnsi(comp.render(80).join("\n"));
  assert.match(text, /t0/, "the cursor's section (triggers) is never collapsed");
  assert.match(text, /1 hidden — m to view/, "scoped limits (priority 0) fold FIRST, to their divider alone");
  assert.match(text, /6 hidden — w to view/, "pause windows fold next");
  assert.match(text, /2 hidden — s to view/, "settings fold too, naming their key");
  assert.doesNotMatch(text, /hidden — tab to view/, "triggers hold while the cursor is in them");

  comp.handleInput("\t"); // jump the cursor to the runs head: triggers become foldable
  await flush();
  const lines = comp.render(80);
  text = stripAnsi(lines.join("\n"));
  await comp.dispose();
  assert.ok(lines.length <= 20, `the composed frame fits the 20-row budget (got ${lines.length})`);
  assert.match(text, /4 hidden — tab to view/, "triggers fold once the cursor leaves them");
  assert.match(text, /› .*r0/, "the runs viewport (which bounds itself) still shows the cursor row");
});

test("rows 999 or an absent seam render byte-identically to the panel without the feature", async () => {
  const mk = (over) => makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => tallSnap(), ...over }) });
  const base = mk({});
  const big = mk({ terminalRows: () => 999 });
  const blind = mk({ terminalRows: () => null });
  await flush();
  // The status clock is the one legitimately time-varying byte; scrub it so the compare is about layout.
  const scrub = (lines) => lines.map((l) => l.replace(/\d\d:\d\d:\d\d/, "HH:MM:SS"));
  const a = scrub(base.render(80));
  const b = scrub(big.render(80));
  const c = scrub(blind.render(80));
  await base.dispose();
  await big.dispose();
  await blind.dispose();
  assert.deepEqual(b, a, "a tall terminal collapses nothing");
  assert.deepEqual(c, a, "an unknown height (not a TTY) collapses nothing");
  assert.doesNotMatch(a.join("\n"), /hidden/, "and the full panel carries no collapse markers");
});

test("the viewport, markers and badges keep every colored line at exactly the frame width", async () => {
  const theme = { fg: (_c, t) => `\x1b[38;5;42m${t}\x1b[39m`, bold: (t) => `\x1b[1m${t}\x1b[22m`, bg: (_c, t) => t };
  const snap = { ...manyRuns(15), triggers: { triggers: [{ type: "cron", id: "s1", pattern: "0 3 * * *", folder: "/p", flow: "tidy" }] } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), theme, intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  for (let i = 0; i < 9; i++) comp.handleInput("\x1b[B");
  await flush();
  const lines = comp.render(80);
  await comp.dispose();
  for (const l of lines) assert.equal(visibleLen(l), 80, `every line is exactly 80 visible cols: ${JSON.stringify(l)}`);
});

test("a LIST trigger row carries the RAW file index, so delete targets the right entry past a dropped row", async () => {
  // The display drops unusable entries but keeps raw indexes; the row using its display POSITION was
  // a live-fire wrong-delete: garbage at file row 0, x+y on the visible trigger deleted the garbage
  // and reported the real trigger gone while it kept firing (review finding).
  const snap = {
    ...SNAPSHOT,
    triggers: { count: 2, triggers: [{ type: "label", index: 1, any: ["ai"], all: [], none: [], flow: "fix", packages: true, image: null, skillsDir: null, instructions: false, resume: false, replicas: null, forge: "github" }] },
  };
  let payload = null;
  const comp = makeDashboard({ paths: {}, done: (p) => (payload = p), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  comp.handleInput("\r"); // cursor starts on the one trigger row
  await flush();
  comp.handleInput("x");
  comp.handleInput("y");
  await flush();
  await comp.dispose();
  assert.equal(payload?.action, "deleteTrigger");
  assert.equal(payload?.index, 1, "the RAW file index, not the display position 0");
});

test("the sibling scan does not cross forges -- a stranger's run is never named as your replica (#187)", async () => {
  // `target` is repo + separator + number, and targetFor renders github and forgejo with the SAME `#`, so
  // a github `o/r#5` and a forgejo `o/r#5` are one string. While github alone could replicate, no two
  // replica runs could collide on it; #187 is what makes this reachable. The fixtures above carry no
  // `kind` at all, so they cannot catch it -- this one does.
  const snapshot = {
    ...SNAPSHOT,
    activeJobId: null,
    runs: [
      { jobId: "gh-g1-r1", kind: "github", target: "o/r#5", flow: "fix", outcome: "completed", turns: 4, replica: 1, replicas: 2, endedAt: "2026-08-01T00:00:00.000Z" },
      { jobId: "fj-x9-r2", kind: "forgejo", target: "o/r#5", flow: "fix", outcome: "completed", turns: 6, replica: 2, replicas: 2, endedAt: "2026-08-01T00:01:00.000Z" },
    ],
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snapshot }) });
  await flush();
  comp.handleInput("\r");
  await flush();
  const detail = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.match(detail, /replica\s+r1\/2/, "it is still a replica run");
  assert.doesNotMatch(detail, /sibling r2 fj-x9-r2/, "a different forge's run is not this job's sibling");
  assert.match(detail, /no sibling in this window/, "and saying so is better than naming a stranger");
});

// ── scoped limits (issue #242): the m key, the section rows, the delayed count ───────────────────────────

test("the m key resolves the overlay with { action: 'manageLimits' }", async () => {
  let result = null;
  const comp = makeDashboard({ paths: {}, done: (r) => (result = r), tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  comp.handleInput("m");
  await flush();
  await comp.dispose();
  assert.deepEqual(result, { action: "manageLimits" });
});

test("scoped limit rows: used/cap per capped window, '-' on a failed cell, config-only concurrency, amber at cap", async () => {
  const snap = {
    ...SNAPSHOT,
    scopedLimits: { limits: [
      { scope: "acme/web", day: 10, week: 40, month: null, concurrent: 1 },
      { scope: "/srv/site", day: 3, week: null, month: null, concurrent: null },
    ] },
    scopedBudget: { rows: [{ day: 2, week: null }, { day: 3 }] },
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(out, /SCOPED LIMITS/, "the section divider");
  assert.match(out, /m manage/, "the key hint lives in the divider, not the footer");
  assert.doesNotMatch(out, /m limits/, "and the footer itself is untouched (no headroom -- its own comment)");
  assert.match(out, /acme\/web\s+day 2\/10\s+week -\/40\s+≤1 at once/, "used/cap, a dash for the failed cell, config-only concurrency");
  assert.match(out, /● \/srv\/site\s+day 3\/3/, "at cap: the row's dot goes amber (● not ○)");
});

test("a project row's job size shows beside its caps, with its hostShare and minJobs (#596)", async () => {
  const snap = {
    ...SNAPSHOT,
    scopedLimits: { limits: [{ scope: "project:shop", day: null, week: null, month: null, concurrent: 2, memory: "8g", cpus: 4, hostShare: 50, minJobs: 1 }] },
    scopedBudget: { rows: [{}] },
  };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const out = comp.render(200).join("\n");
  await comp.dispose();
  assert.match(out, /project:shop\s+≤2 at once\s+memory 8g\s+4 CPUs\s+hostShare 50%\s+minJobs 1/);
  assert.doesNotMatch(out, /not enforced/, "enforced since phase 2 of #596");
});

test("scoped limit section degrades on missing/invalid and never shows an in-flight count", async () => {
  const missing = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, scopedLimits: { missing: true } }) }) });
  const invalid = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, scopedLimits: { invalid: "boom" } }) }) });
  await flush();
  const a = missing.render(80).join("\n");
  const b = invalid.render(80).join("\n");
  await missing.dispose();
  await invalid.dispose();
  assert.match(a, /no scoped limits · m to manage/);
  assert.match(b, /scoped-limits file invalid: boom/);
});

test("the status header shows the delayed count ONLY when nonzero, neutral, and is byte-identical at zero", async () => {
  const withDelayed = { ...SNAPSHOT, queue: { ...SNAPSHOT.queue, counts: { ...SNAPSHOT.queue.counts, delayed: 4 } } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => withDelayed }) });
  const zero = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const shown = comp.render(80).join("\n");
  const plain = zero.render(80).join("\n");
  await comp.dispose();
  await zero.dispose();
  assert.match(shown, /1 active · 4 delayed · 3 failed/, "delayed sits between active and failed");
  assert.doesNotMatch(plain, /delayed/, "absent at zero -- the header is byte-identical to before the count existed");
});

// --- the held-jobs section (issue #230) ---------------------------------------------------------------

const HELD_ROWS = [
  { jobId: "gh-1", target: "acme/web#7", label: "jira", waitedMs: 7_200_000 },
  { jobId: "gh-2", target: "acme/web#9", label: "after 2026-09-01T09:00:00Z", waitedMs: 300_000 },
  { jobId: "gh-3", target: "acme/api#3", label: "deploy", waitedMs: 45_000 },
  { jobId: "gh-4", target: "acme/api#4", label: "deploy", waitedMs: 1_000 },
];

// Issue #737: the panel names a trigger by the number a person counts it by, the console's and the planners' `#1`.
test("the secret bundles section names the opted-out triggers by their row numbers, #1 for the first, never the raw index", async () => {
  const secretBundles = { bundles: [{ id: "shop", project: "web", projectKnown: true, profile: "op-shop", declared: "env", format: "json", forkReviews: false, endpoints: [], optedOut: [0, 2], last: null }] };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, secretBundles }) }) });
  await flush();
  const text = stripAnsi(comp.render(120).join("\n"));
  await comp.dispose();
  assert.match(text, /opt-out #1 #3/, "triggers 0 and 2 are the first and the third");
  assert.doesNotMatch(text, /opt-out #0/);
  const named = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, secretBundles: { bundles: [{ ...secretBundles.bundles[0], triggerNames: { 2: "Nightly docs" } }] } }) }) });
  await flush();
  assert.match(stripAnsi(named.render(120).join("\n")), /opt-out #1, Nightly docs \(#3\)/, "by its name where it has one (issue #1359)");
  await named.dispose();
  const none = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, secretBundles: { bundles: [{ ...secretBundles.bundles[0], optedOut: [] }] } }) }) });
  await flush();
  assert.match(stripAnsi(none.render(120).join("\n")), /opt-out none/);
  await none.dispose();
});

test("the HELD section is absent when nothing is held -- byte-identical to before the feature", async () => {
  // Conditional, not merely empty. `buildListLines` charges a RULE plus a divider for every section it is
  // given and its row budget is `chrome + sections.length - 1`, so an unconditional section would move the
  // floor on every deployment, including the ones that never wait.
  const without = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  const withEmpty = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: [], more: 0 } }) }) });
  await flush();
  const scrub = (lines) => lines.map((l) => l.replace(/\d\d:\d\d:\d\d/, "HH:MM:SS"));
  const a = scrub(without.render(80));
  const b = scrub(withEmpty.render(80));
  await without.dispose();
  await withEmpty.dispose();
  assert.deepEqual(b, a, "an empty held read renders exactly nothing");
  assert.doesNotMatch(a.join("\n"), /held/i);
});

test("the HELD section bounds itself and counts the rest, rather than growing with the queue", async () => {
  // Self-bounding like `runs`, not collapsible like the config sections. Since issue #287 the divider also
  // names `h view`: a held row finally has a drill-in, so the old no-viewKey carve-out no longer applies
  // to this section (the unreachable degrade still carries none).
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: HELD_ROWS, more: 6 } }) }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();

  assert.match(text, /10 waiting · h view/, "the divider counts everything, including what the read truncated, and names the drill-in key");
  assert.match(text, /acme\/web#7/);
  assert.match(text, /waited 2h0m/, "a duration a human reads");
  assert.doesNotMatch(text, /acme\/api#4/, "the fourth row is past the section's own bound");
  assert.match(text, /↓ 7 more/, "and the remainder is counted, not lost");
  assert.doesNotMatch(text, /undefined to view/, "no keybinding is claimed by a section entry that has no view");
});

test("the HELD panes and the FAILED pane scrub control bytes out of every cell (#367)", async () => {
  // #337 closed RUN_DETAIL and the LIST and stopped there, so the SAME job id was safe in one pane and raw
  // in the next. What made it look safe was the comment on each row builder: every cell is "host-chosen".
  // Host-chosen is not control-byte-free -- a job id is derived from forge data -- and a review pass drove
  // a record whose id carried a carriage return and a clear-screen sequence into the row AND into the armed
  // cancel question.
  //
  // STRIP ONLY THE STYLER'S OWN SGR, never with a general `stripAnsi`: that swallows everything between an
  // OSC-8 opener and its bell, so an assertion over fully stripped text cannot see a clear-screen hidden in
  // a hyperlink payload. This checks the raw bytes instead.
  const ESC = String.fromCharCode(27);
  const CR = String.fromCharCode(13);
  const nasty = (base) => `${base}${CR}${ESC}[2J${ESC}]8;;http://evil${String.fromCharCode(7)}${String.fromCharCode(155)}`;
  // TWO rows, and the second is the one that matters. With every cell hostile the row overflows `fitLine`
  // and the later cells are CLIPPED before any assertion can see them, so `cellOf(r.jobId)` was pinned by
  // nothing: reverting it survived the whole suite. A row with a clean target and label keeps the jobId
  // cell on screen.
  const held = [
    { jobId: nasty("gh-1"), target: nasty("acme/web#7"), label: nasty("jira"), waitedMs: 1000 },
    { jobId: nasty("gh-clean"), target: "a/b#1", label: "jira", waitedMs: 1000 },
  ];
  const failed = [{ jobId: nasty("gh-2"), attemptsMade: 2, queue: nasty("pi-jobs"), failedReason: nasty("boom") }];

  // The dashboard's own HELD and FAILED sections.
  const board = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: held, more: 0 }, failed: { rows: failed, more: 0 } }) }) });
  await flush();
  const boardRaw = board.render(80).join("\n");
  await board.dispose();
  assert.match(stripAnsi(boardRaw), /acme\/web#7/, "the row still renders");
  assert.match(stripAnsi(boardRaw), /gh-2/, "and so does the failed one");

  // The HELD_LIST drill-in and its armed cancel question, which is the second half of item 1: the footer
  // IS the question there, and it interpolated the target with no scrub at all.
  const list = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: held, more: 0 } }) }) });
  await flush();
  list.handleInput("h");
  await flush();
  list.handleInput("x");
  await flush();
  const listRaw = list.render(80).join("\n");
  await list.dispose();
  // The residue is inert PRINTABLE text: `scrubControl` maps each control byte to a space, so `[2J` and the
  // OSC-8 payload survive as characters a terminal draws rather than obeys. That is the intended outcome and
  // is why this asserts the prefix rather than the whole sentence.
  assert.match(stripAnsi(listRaw), /cancel held job acme\/web#7/, "the question is armed and names the target");
  // The TAIL of that sentence ("it will never run") is clipped here and is not asserted, because the inert
  // residue lengthens the line past `fitLine`'s budget. Worth stating rather than quietly narrowing the
  // needle: scrubbing costs a dirty row some of its own sentence, which is the right trade against a row
  // that can redraw the panel, and the clean case one test up still pins the whole question.

  // THE BYTES, which is the whole assertion: what survives scrubbing is the printable RESIDUE (`[2J`, the
  // OSC-8 payload as literal characters), and that is inert -- a terminal draws it. What must not survive is
  // the ESC that would make `[2J` a clear-screen, the CR that returns the cursor to column 0, the BEL that
  // terminates a hyperlink, and the single-byte C1 CSI that needs no ESC at all.
  for (const [what, raw] of [["the dashboard", boardRaw], ["the held list", listRaw]]) {
    const sgrOnly = raw.replace(new RegExp(`${ESC}\\[[0-9;]*m`, "g"), "");
    for (const code of [27, 13, 155, 7]) assert.ok(!sgrOnly.includes(String.fromCharCode(code)), `char ${code} reached ${what}`);
    // Newline excluded: these renders are the pane's LINES joined with one.
    assert.doesNotMatch(sgrOnly, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, `some other control byte reached ${what}`);
  }
});

test("the LIVE_TAIL degrade scrubs the log's own bytes, not just the id (#367)", async () => {
  // The most untrusted content this panel renders: a captured container log, straight off disk. The framed
  // branch runs every line through `clip`, which this function's docblock calls the security seam; the
  // unframed branch spread them RAW, so the seam existed on one branch of an `if`.
  const ESC = String.fromCharCode(27);
  const dirty = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
  const nasty = `boom${String.fromCharCode(13)}${ESC}[2J${String.fromCharCode(155)}`;
  for (const [what, tail] of [
    ["a captured tail", { lines: [nasty, `and ${nasty}`] }],
    ["a missing tail", { missing: true }],
  ]) {
    const comp = makeDashboard({
      paths: {},
      done() {},
      tui: fakeTui(),
      intervalMs: 100000,
      deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: nasty, active: [{ jobId: nasty }] }), tailLog: async () => tail }),
    });
    await flush();
    comp.handleInput("l");
    await flush();
    for (const width of [80, 40, NaN, 4]) assert.doesNotMatch(comp.render(width).join("\n"), dirty, `${what} leaked at width ${width}`);
    await comp.dispose();
  }
});

test("the FRAMED tail substitutes the same bytes the degrade does, title included (#382)", async () => {
  // The #367 test above asks whether a control byte SURVIVES, and deleting satisfies that as well as
  // substituting does -- so a framed branch reverted to `clip` passed it while clipping one column narrower
  // than the degrade for the same log. The operation, not just the class, is the thing to pin: the markers
  // are letter pairs the chrome cannot spell, and the claim is about ADJACENCY.
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "jT\u0001B", active: [{ jobId: "jT\u0001B" }] }),
      tailLog: async () => ({ lines: ["body Q\u0001Z here"] }),
    }),
  });
  await flush();
  comp.handleInput("l");
  await flush();
  const framed = comp.render(200).join("\n");
  const degraded = comp.render(NaN).join("\n"); // unclipped degrade: see the note in the record test above
  await comp.dispose();
  for (const [name, out] of [["framed", framed], ["degraded", degraded]]) {
    assert.match(out, /jT B/, `${name}: the tail's own title id is spaced, not deleted`);
    assert.doesNotMatch(out, /jTB/, `${name}: deleting the id makes the two branches disagree on width`);
  }
  assert.match(framed, /body Q Z here/, "framed: the log line is spaced");
  assert.doesNotMatch(framed, /QZ/, "framed: and never deleted, which is what `clip` would do");
});

test("the plain renderers put every RECORD field through one cell rule (#367)", async () => {
  // `renderRuns` prints six record fields and `renderHeldJobs` two, and a first fix gave the file a SECOND
  // helper called from one of them. `renderRuns` is the `/dispatch runs` surface, so it is not only the
  // degraded panel that reads it.
  const ESC = String.fromCharCode(27);
  const dirty = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;
  const nasty = (b) => `${b}${String.fromCharCode(13)}${ESC}[2J${String.fromCharCode(155)}`;
  const render = await import("../src/render.mjs");
  const runs = render.renderRuns([{ jobId: nasty("gh-1"), target: nasty("a/b#1"), flow: nasty("fix"), outcome: nasty("done"), reason: nasty("x"), endedAt: nasty("2026-01-01") }]);
  assert.doesNotMatch(runs, dirty, "renderRuns");
  assert.match(runs, /gh-1/, "and it still shows the record");
  // The DERIVED columns, which is the rule rather than one more site: a `derive` builds its cell out of
  // record fields and returned them raw, so the belt covered the columns that did not need it.
  assert.doesNotMatch(render.renderRuns([{ jobId: "gh-1", chainDepth: "\t9", replica: 1, replicas: nasty("2") }]), dirty, "renderRuns derived columns");
  // The worker-name list, whose only fixture in the tree is clean, so the belt on it pinned nothing.
  assert.doesNotMatch(render.renderStatus({ workers: 2, workerNames: [nasty("worker-A"), "worker-B"] }), dirty, "renderStatus workerNames");
  assert.doesNotMatch(render.renderSchedulers({ unreachable: nasty("timed out") }), dirty, "renderSchedulers");
  assert.doesNotMatch(render.renderHeldJobs({ held: { rows: [{ jobId: nasty("gh-2"), target: nasty("a/b#2"), label: nasty("jira"), waitedMs: 1000 }], more: 0 } }), dirty, "renderHeldJobs");
  // The caught-Error class, which reaches these through the read model on an unreachable source.
  assert.doesNotMatch(render.renderStatus({ unreachable: nasty("timed out") }), dirty, "renderStatus");
  assert.doesNotMatch(render.renderRuns({ unreachable: nasty("timed out") }), dirty, "renderRuns unreachable");
  assert.doesNotMatch(render.renderBudget({ budget: { unreachable: nasty("timed out") } }), dirty, "renderBudget");
  assert.doesNotMatch(render.renderHeldJobs({ held: { unreachable: nasty("timed out") } }), dirty, "renderHeldJobs unreachable");
  // SUBSTITUTION, not deletion, and the same dash for absence: the two renderers of one record must clip
  // the same way, which is what the shared class buys. Deleting would make the plain pane narrower.
  assert.match(render.renderHeldJobs({ held: { rows: [{ target: `a${String.fromCharCode(1)}b`, label: "x", waitedMs: 1000 }], more: 0 } }), /a b/, "a control byte becomes a space, not nothing");
  assert.match(render.renderRuns([{ jobId: "gh-1" }]), /-/, "and an absent field is still a dash");
});

test("the UNFRAMED degrade scrubs too, where nothing goes near a frame builder (#367)", async () => {
  // A width under 8, or one that is not a finite number, returns bare array elements without touching
  // `frame()` or `box()`, so a belt applied only inside them misses this path entirely -- which is what
  // happened: the framed armed question gained `cellOf` and its plain twin eight lines above did not, and
  // the degraded LIST builds its HELD rows from `renderHeldJobs`, a different module with no belt at all.
  const ESC = String.fromCharCode(27);
  const CR = String.fromCharCode(13);
  const nasty = (base) => `${base}${CR}${ESC}[2J${ESC}]8;;http://evil${String.fromCharCode(7)}${String.fromCharCode(155)}`;
  const held = [{ jobId: nasty("gh-1"), target: nasty("acme/web#7"), label: nasty("jira"), waitedMs: 1000 }];
  const dirty = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/;

  // The degraded LIST, which renders the HELD section through the plain renderer.
  const list = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: held, more: 0 } }) }) });
  await flush();
  for (const width of [NaN, 0, 4, 7]) assert.doesNotMatch(list.render(width).join("\n"), dirty, `the degraded LIST leaked at width ${width}`);
  await list.dispose();

  // The degraded HELD_LIST and its armed cancel question, which is the literal second half of item 1.
  const drill = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: held, more: 0 } }) }) });
  await flush();
  drill.handleInput("h");
  await flush();
  drill.handleInput("x");
  await flush();
  const degraded = drill.render(NaN).join("\n");
  await drill.dispose();
  assert.match(degraded, /cancel held job acme\/web#7/, "the question is still armed and still names the target");
  assert.doesNotMatch(degraded, dirty, "the degraded armed question leaked");

  // The degraded LIST's OWN armed cancel question, the twin of the one above in the same function.
  const active = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: nasty("gh-9"), active: [{ jobId: nasty("gh-9") }] }), sandboxInfo: () => null }) });
  await flush();
  active.handleInput("x");
  await flush();
  const activeDegraded = active.render(NaN).join("\n");
  await active.dispose();
  assert.match(activeDegraded, /cancel active job gh-9/, "still armed and still named");
  assert.doesNotMatch(activeDegraded, dirty, "the degraded LIST question leaked");

  // An unreachable snapshot, whose message is a caught Error's and was interpolated raw on both paths.
  const dead = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ unreachable: nasty("Connection is closed.") }) }) });
  await flush();
  for (const width of [80, NaN]) assert.doesNotMatch(dead.render(width).join("\n"), dirty, `an unreachable snapshot leaked at width ${width}`);
  await dead.dispose();

  // The STATUS header and the SPEND lines, same class again. Latent through `createDashboardDeps`, whose
  // queue and budget shapes carry no `unreachable` today, so they are driven through the injected snapshot
  // -- which is the same argument this round accepted for `sandbox.expiresIn`, and both were named as
  // fixed in a commit body while still raw.
  const degraded2 = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, queue: { unreachable: nasty("q-timeout") }, budget: { unreachable: nasty("b-timeout") } }) }) });
  await flush();
  for (const width of [80, NaN]) assert.doesNotMatch(degraded2.render(width).join("\n"), dirty, `an unreachable queue or budget leaked at width ${width}`);
  await degraded2.dispose();

  // And an unreadable HELD or FAILED index, same class: a caught Error's message.
  const degrade = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { unreachable: nasty("timed out") }, failed: { unreachable: nasty("timed out") } }) }) });
  await flush();
  for (const width of [80, NaN]) assert.doesNotMatch(degrade.render(width).join("\n"), dirty, `an unreadable index leaked at width ${width}`);
  await degrade.dispose();
});

test("a cancel that THROWS puts a scrubbed note in the footer, not the thrown message (#367)", async () => {
  // `cancelNote` scrubs every value it interpolates and this sibling did not, which is the same "one field
  // with a belt beside two without one" shape the issue reports -- reproduced inside the fix's own footer.
  // `requestCancel` is not wrapped in a try/catch, so an ioredis rejection reaches here verbatim.
  const ESC = String.fromCharCode(27);
  const nasty = `Connection is closed.${String.fromCharCode(13)}${ESC}[2J${String.fromCharCode(155)}`;
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "gh-1", active: [{ jobId: "gh-1" }] }),
      cancelActive: async () => {
        throw new Error(nasty);
      },
    }),
  });
  await flush();
  comp.handleInput("x");
  await flush();
  comp.handleInput("y");
  await flush();
  const out = comp.render(80).join("\n");
  await comp.dispose();
  assert.match(stripAnsi(out), /cancel failed: Connection is closed\./, "the operator still learns what happened");
  assert.doesNotMatch(out, /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/, "but not in the thrown message's own bytes");
});

test("a cancel Valkey did not answer says it may or may not have been made, never that it failed", async () => {
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({
      fetchSnapshot: async () => ({ ...SNAPSHOT, activeJobId: "gh-1", active: [{ jobId: "gh-1" }] }),
      cancelActive: async () => {
        throw Object.assign(new Error("Command timed out"), { valkeyMayStillRun: true });
      },
    }),
  });
  await flush();
  comp.handleInput("x");
  await flush();
  comp.handleInput("y");
  await flush();
  const out = stripAnsi(comp.render(200).join("\n"));
  await comp.dispose();
  assert.match(out, /cancel not confirmed: it may or may not have been made/);
  assert.doesNotMatch(out, /cancel failed/);
});

test("an unreadable held view degrades that section alone", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { unreachable: "timed out reaching the queue" } }) }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(text, /unreadable \(timed out reaching the queue\)/);
  assert.match(text, /SPEND & LIMITS/, "and the rest of the panel still renders");
});

test("a held row carries no job data, whatever the reader hands it", async () => {
  // The reader takes the worker's own hashes precisely so a delayed job's `.data` -- issue title, body,
  // username -- never reaches this component. If a future reader regressed, this row must still not print it.
  const poisoned = [{ jobId: "gh-1", target: "acme/web#7", label: "jira", waitedMs: 1000, data: { issue: { title: "SECRET TITLE", body: "SECRET BODY" } } }];
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: poisoned, more: 0 } }) }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.doesNotMatch(text, /SECRET TITLE/);
  assert.doesNotMatch(text, /SECRET BODY/);
  assert.match(text, /acme\/web#7/, "only the fields the row names");
});

// --- the operator cancel (issue #287) -----------------------------------------------------------------

test("x on the ACTIVE row arms the footer question; y cancels the ARMED id even after the snapshot moved; Esc stands down without quitting", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A" };
  const cancelled = [];
  const doneCalls = [];
  const comp = makeDashboard({
    paths: {},
    done: (v) => doneCalls.push(v),
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => snap, cancelActive: async ({ jobId }) => (cancelled.push(jobId), { ack: "mini" }) }),
  });
  await flush();
  // No triggers in SNAPSHOT, so the ACTIVE row is row 0 and already selected: its own line carries the hint.
  assert.match(stripAnsi(comp.render(80).join("\n")), /● ACTIVE gh-A running · x cancel/, "the hint rides the selected row, not the footer");
  comp.handleInput("x");
  await flush();
  assert.deepEqual(cancelled, [], "x alone cancels nothing -- it only arms the question");
  assert.match(stripAnsi(comp.render(80).join("\n")), /cancel active job gh-A\?/, "the footer becomes the y/n question");
  // Buffered keys are inert while the question is up -- q must NOT quit, l must NOT change view.
  comp.handleInput("q");
  comp.handleInput("l");
  await flush();
  assert.deepEqual(doneCalls, [], "q while armed is inert; the overlay stays open");
  assert.match(stripAnsi(comp.render(80).join("\n")), /cancel active job gh-A\?/, "still the question");
  // Esc stands down (does not quit); x re-arms; the snapshot then MOVES under the armed question.
  comp.handleInput("\x1b");
  await flush();
  assert.deepEqual(doneCalls, [], "Esc while armed stands down instead of quitting the overlay");
  assert.match(stripAnsi(comp.render(80).join("\n")), /q quit/, "the ordinary footer is back");
  comp.handleInput("x");
  await flush();
  snap.activeJobId = "gh-B"; // a refresh retargeted the row between the question and the answer
  comp.handleInput("y");
  await flush();
  await flush();
  assert.deepEqual(cancelled, ["gh-A"], "y answers the question that was ASKED -- the armed id, never the row's current one");
  assert.match(stripAnsi(comp.render(80).join("\n")), /cancel accepted by mini/, "the outcome note reaches the footer");
  comp.handleInput("j");
  await flush();
  assert.doesNotMatch(stripAnsi(comp.render(80).join("\n")), /cancel accepted/, "the note clears on the next input");
  await comp.dispose();
});

test("x anywhere but the ACTIVE row is inert, and n declines without cancelling", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A" };
  const cancelled = [];
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap, cancelActive: async ({ jobId }) => (cancelled.push(jobId), { ack: "" }) }) });
  await flush();
  comp.handleInput("\x1b[B"); // down: onto the run row
  comp.handleInput("x");
  await flush();
  assert.doesNotMatch(stripAnsi(comp.render(80).join("\n")), /cancel active job/, "a run row is history; x asks nothing there");
  comp.handleInput("\x1b[A"); // back up to the ACTIVE row
  comp.handleInput("x");
  comp.handleInput("n");
  await flush();
  assert.deepEqual(cancelled, [], "a declined cancel cancels nothing");
  assert.match(stripAnsi(comp.render(80).join("\n")), /q quit/, "the ordinary footer is back");
  await comp.dispose();
});

test("h opens the HELD drill-in when something is held, and is inert when nothing is", async () => {
  const withHeld = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: HELD_ROWS, more: 0 } }) }) });
  await flush();
  withHeld.handleInput("h");
  await flush();
  const view = stripAnsi(withHeld.render(80).join("\n"));
  await withHeld.dispose();
  assert.match(view, /held · 4 waiting/, "the drill-in titles itself with the honest total");
  assert.match(view, /acme\/api#4/, "the drill-in shows every hydrated row, past the section's 3-row bound");
  assert.match(view, /gh-4/, "each row names the id-only jobId the cancel would take");
  assert.match(view, /x cancel job/, "the footer names the door");

  const without = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  without.handleInput("h");
  await flush();
  const still = stripAnsi(without.render(80).join("\n"));
  await without.dispose();
  assert.match(still, /SPEND & LIMITS/, "still the LIST");
  assert.doesNotMatch(still, /x cancel job/, "a view of an empty list answers no question");
});

test("a HELD_LIST cursor past the end of a SHRUNKEN list clamps rather than arming on nothing (review finding)", async () => {
  const held = { rows: [...HELD_ROWS], more: 0 };
  const cancelled = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held }), cancelHeld: async ({ jobId }) => (cancelled.push(jobId), { ok: true, jobId }) }),
  });
  await flush();
  comp.handleInput("h");
  comp.handleInput("\x1b[B");
  comp.handleInput("\x1b[B");
  comp.handleInput("\x1b[B"); // cursor on the fourth row
  held.rows = [HELD_ROWS[0]]; // a refresh shrank the list under the cursor
  comp.handleInput("x");
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /cancel held job acme\/web#7\?/, "the arm lands on the clamped row, not past the end");
  comp.handleInput("y");
  await flush();
  await flush();
  assert.deepEqual(cancelled, ["gh-1"], "and cancels the row that exists");
  await comp.dispose();
});

test("in HELD_LIST, x arms on the CURSOR row and y cancels that hold through the held door", async () => {
  const cancelled = [];
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, held: { rows: HELD_ROWS, more: 0 } }), cancelHeld: async ({ jobId }) => (cancelled.push(jobId), { ok: true, jobId }) }),
  });
  await flush();
  comp.handleInput("h");
  comp.handleInput("\x1b[B"); // cursor to the second row (gh-2)
  comp.handleInput("x");
  await flush();
  const armed = stripAnsi(comp.render(80).join("\n"));
  assert.match(armed, /cancel held job acme\/web#9\? it will never run/, "the question names the target and the consequence, the dispatch_wait_cancel wording");
  comp.handleInput("y");
  await flush();
  await flush();
  assert.deepEqual(cancelled, ["gh-2"], "the cursor row's stored id, through deps.cancelHeld");
  assert.match(stripAnsi(comp.render(80).join("\n")), /cancelled gh-2/, "the outcome note says what happened");
  comp.handleInput("\x1b");
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /SPEND & LIMITS/, "Esc backs out to the LIST");
  await comp.dispose();
});

test("RUN_DETAIL names the host when a record carries one, and is unchanged when it does not", async () => {
  // A drill-in LINE rather than a list column: the list row composes six cells into one fitLine and a
  // seventh competes with the job id and the target for the same budget, clipping silently at width 80.
  const withHost = await openRunDetail({
    fetchSnapshot: async () => ({ ...SNAPSHOT, runs: SNAPSHOT.runs.map((r) => ({ ...r, host: "host-a1" })) }),
  });
  const out = stripAnsi(withHost.render(80).join("\n"));
  await withHost.dispose();
  assert.match(out, /host\s+host-a1/);
  // The drill-in frames at DRILL_WIDTH and centres inside the panel, so the invariant is that every line
  // is the SAME width rather than the panel's -- which is what a ragged frame would break.
  const widths = new Set(withHost.render(80).map((l) => visibleLen(l)));
  assert.equal(widths.size, 1, `every drill-in line is one width, got ${[...widths].join(", ")}`);

  const plain = await openRunDetail();
  const bare = stripAnsi(plain.render(80).join("\n"));
  await plain.dispose();
  assert.ok(!/^\s*host\s/m.test(bare), "a record from before the field, or from a deployment that never named a host, shows no line");
});

test("RUN_DETAIL names the venue a job resolved to, beside the host and without one (#277)", async () => {
  // TRIGGER_DETAIL's backend row is what a trigger REQUESTED; this line is what a job GOT, read off the record.
  const withBoth = await openRunDetail({
    fetchSnapshot: async () => ({ ...SNAPSHOT, runs: SNAPSHOT.runs.map((r) => ({ ...r, host: "host-a1", backend: "local" })) }),
  });
  const lines = withBoth.render(80).map((l) => stripAnsi(l));
  await withBoth.dispose();
  const hostAt = lines.findIndex((l) => /host\s+host-a1/.test(l));
  const backendAt = lines.findIndex((l) => /venue\s+local/.test(l));
  assert.ok(hostAt >= 0 && backendAt === hostAt + 1, "the venue sits directly under the machine");
  const widths = new Set(lines.map((l) => visibleLen(l)));
  assert.equal(widths.size, 1, `every drill-in line is one width, got ${[...widths].join(", ")}`);

  // Not nested under the host: a single-host deployment names no host and still ran somewhere.
  const noHost = await openRunDetail({
    fetchSnapshot: async () => ({ ...SNAPSHOT, runs: SNAPSHOT.runs.map((r) => ({ ...r, backend: "far" })) }),
  });
  const bare = stripAnsi(noHost.render(80).join("\n"));
  await noHost.dispose();
  assert.match(bare, /venue\s+far/, "the venue line says Venue, the console's word (issue #710)");
  assert.ok(!/^\s*│?\s*host\s/m.test(bare));

  // A record written before the field existed shows no line, and the panel does not infer `local` for it.
  const old = await openRunDetail();
  const oldText = stripAnsi(old.render(80).join("\n"));
  await old.dispose();
  assert.ok(!/│\s*venue\s/.test(oldText) && !/backend\s/.test(oldText), "no venue line on a record that carries none");
});

// --- the panel's REAL deps factory (issue #57) -----------------------------------------------------------
//
// This factory had no test, which is how it came to build its own single queue and do its own pausing,
// counting and scheduler listing while the fleet-aware readers sat unused beside it. Pressing `p` stopped
// the shared queue alone while every named host kept spending, and the header printed PAUSED for it.

function fakePanelValkey({ hosts = [], existing = [] } = {}) {
  const queues = new Map();
  const paused = new Set();
  const mk = (_c, opts) => {
    const name = opts?.name ?? "pi-jobs";
    if (!queues.has(name)) {
      queues.set(name, {
        name,
        async isPaused() { return paused.has(name); },
        async pause() { paused.add(name); },
        async resume() { paused.delete(name); },
        async getJobCounts() { return { waiting: 1, active: 0, paused: 0, delayed: 0, failed: 0 }; },
        async getWorkers() { return []; },
        async getJobSchedulers() { return name === "pi-jobs" ? [] : [{ key: `s-${name}`, pattern: "0 3 * * *", next: Date.now() + 1000 }]; },
        async getActive() { return []; },
        // Failed Jobs arrive WITH `.data` (issue title/body/username) the way real hydration would hand
        // them -- the projection test reads what survives into the snapshot, so the poison is the point.
        async getFailed() {
          return name === "pi-jobs"
            ? [{
                id: "gh-dead-1",
                attemptsMade: 2,
                failedReason: `infra failure, container exit 1 \u001b[31mANSI\u0007\u009b\u0080${"x".repeat(200)}`,
                finishedOn: 1000,
                data: { kind: "github", target: { title: "SECRET TITLE", body: "SECRET BODY" }, trigger: { sender: { login: "secret-login" } } },
                stacktrace: ["at secretFrame (/Users/someone/private.mjs:1:1)"],
              },
              // A row whose reason never arrived (a worker died pre-message): the scrub's non-string
              // guard must answer "-", end to end through the projection (review finding).
              { id: "gh-dead-null", attemptsMade: 1, failedReason: null, finishedOn: 900, data: {} }]
            : [];
        },
        async close() {},
      });
    }
    return queues.get(name);
  };
  const redis = {
    async get() { return "0"; },
    async hgetall() { return {}; },
    async smembers() { return []; },
    on() {},
    disconnect() {},
  };
  return {
    paused,
    queues,
    deps: {
      makeQueueFn: mk,
      parseConnectionFn: () => ({}),
      redisFn: () => redis,
      readLiveHostsFn: async () => ({ hosts }),
      discoverHostQueuesFn: async () => existing,
    },
  };
}

const panelPaths = { valkeyUrl: "redis://x", logsDir: "/nope", schedulerStallMax: 3 };

test("the panel's kill switch reaches every named host, not just the shared queue", async () => {
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true" }, { name: "mini2", routes: "true" }] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  await deps.pause();
  assert.deepEqual([...v.paused].sort(), ["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]);
  await deps.resume();
  assert.deepEqual([...v.paused], [], "and resume reaches the same set");
  await deps.dispose();
});

test("a host whose registry row is GONE is still reachable, which is the stranding case", async () => {
  // Pause with mini1 live durably pauses its queue. If a later resume enumerates only the registry, and
  // mini1 is down by then, that queue stays paused permanently with no surface able to name it. The
  // keyspace answers where the registry cannot, because a queue's meta key outlives its worker.
  const v = fakePanelValkey({ hosts: [], existing: ["pi-jobs@mini1"] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  await deps.pause();
  assert.deepEqual([...v.paused].sort(), ["pi-jobs", "pi-jobs@mini1"]);
  await deps.dispose();
});

test("a HALF paused deployment is reported as neither running nor paused", async () => {
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true" }] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  v.paused.add("pi-jobs@mini1");
  const snap = await deps.fetchSnapshot();
  assert.equal(snap.queue.pausedState, false);
  assert.equal(snap.queue.pausedPartial, true, "so the header can say PART PAUSED rather than round it");
  assert.equal(snap.queue.counts.waiting, 2, "counts are summed across the fleet");
  await deps.dispose();
});

// Issue #1064: one queue whose read Valkey answers with an error made the panel's read fail whole ("queue unreachable").
test("the panel over a queue Valkey answers with an error draws the fleet it read, names that queue under the header and never says PAUSED or RUNNING for a queue nobody read (#1064)", async () => {
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true" }, { name: "mini2", routes: "true" }] });
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  let broken = new Set(["pi-jobs@mini2"]);
  const makeQueueFn = (c, opts) => {
    const q = v.deps.makeQueueFn(c, opts);
    const real = q.isPaused;
    if (!q.patched) Object.assign(q, { patched: true, isPaused: () => (broken.has(q.name) ? wrongtype() : real.call(q)) });
    return q;
  };
  const deps = createDashboardDeps(panelPaths, { ...v.deps, makeQueueFn });
  // The panel itself, on what the panel's own reader gives it.
  const drawn = async (width = 120) => {
    const snap = await deps.fetchSnapshot();
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
    await flush();
    const lines = comp.render(width).map(stripAnsi);
    await comp.dispose();
    return lines.join("\n");
  };
  const SENTENCE = "└ Not read, so not in these counts: pi-jobs@mini2 (Valkey answered WRONGTYPE); whether it is paused is not known";
  // A frame's lines without their borders, as one line of text.
  const flat = (text) => text.split("\n").map((l) => l.replace(/^│ ?| ?│$/g, "").trim()).join(" ");
  try {
    // Every queue that was read is paused: partly, never wholly, with the queue that was not read named under it.
    v.paused.add("pi-jobs");
    v.paused.add("pi-jobs@mini1");
    const part = await drawn();
    assert.match(part, /● PART PAUSED {2}2 waiting/, part);
    assert.ok(part.split("\n")[2].startsWith(`│ ${SENTENCE} `), part.split("\n")[2]);
    assert.doesNotMatch(part, /unreachable|Operation against/);
    // None that was read is paused: RUNNING is of the two it read, and the line still names the third.
    v.paused.clear();
    const running = await drawn();
    assert.match(running, /● RUNNING {2}2 waiting/, running);
    assert.ok(running.includes(SENTENCE), running);
    // A frame too narrow for the sentence wraps it; its end, the part about the paused state, is not cut off.
    const tight = await drawn(60);
    assert.ok(!tight.includes(SENTENCE) && flat(tight).includes(SENTENCE), tight);
    for (const line of tight.split("\n")) assert.equal(visibleLen(line), 60, line);
    // The plain text of a terminal too narrow for the frame says it too.
    const snap = await deps.fetchSnapshot();
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
    await flush();
    const narrow = comp.render(0).join("\n");
    await comp.dispose();
    assert.ok(narrow.includes("Queue: running") && narrow.includes(`  ${SENTENCE.slice(2)}`), narrow);
    // No queue was read: the word is NOT READ, and nothing says RUNNING or PAUSED.
    broken = new Set(["pi-jobs", "pi-jobs@mini1", "pi-jobs@mini2"]);
    const none = await drawn(140);
    assert.match(none, /● NOT READ {2}0 waiting/, none);
    assert.doesNotMatch(none.split("\n").slice(0, 3).join("\n"), /RUNNING|PAUSED/);
    // Read whole again, the header and its section are as they were: no line under it.
    broken = new Set();
    const whole = await drawn();
    assert.match(whole, /● RUNNING {2}3 waiting/, whole);
    assert.doesNotMatch(whole, /Not read, so not in these counts/);
  } finally {
    await deps.dispose();
  }
});

test("the SHARED queue paused while a host still spends must not read as paused", async () => {
  // The dangerous direction, and the one a `queues[0]` boolean gets wrong: a pause that ran while a host
  // was invisible leaves `pi-jobs` stopped and that host draining. Reading the shared queue's flag and
  // calling it the deployment's tells the operator everything is stopped while money is still going out.
  // The other direction is merely confusing; this one is a lie in the expensive direction.
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true" }] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  v.paused.add("pi-jobs");
  const snap = await deps.fetchSnapshot();
  assert.equal(snap.queue.pausedState, false, "not paused: a host is still taking work");
  assert.equal(snap.queue.pausedPartial, true);
  await deps.dispose();
});

test("schedulers are read across the fleet, or TRIGGERS shows zero while cron runs", async () => {
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true" }] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  const snap = await deps.fetchSnapshot();
  assert.equal(snap.schedulers.length, 1, "the host queue's scheduler is visible");
  await deps.dispose();
});

test("issue #596, phase 3: the snapshot carries each live host's budget and use, for the PROJECTS view's suggestions", async () => {
  const v = fakePanelValkey({ hosts: [{ name: "mini1", routes: "true", budgetMemMiB: "8192", budgetCpuCenti: "700", usedMemMiB: "4096", usedCpuCenti: "200", fpUsd: "x" }] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  const snap = await deps.fetchSnapshot();
  // Issue #748 adds the host page's explicit identity and bounded telemetry fields. Missing facts stay unknown;
  // the fingerprint is displayed for comparison, while every unrelated registry field remains outside the projection.
  assert.deepEqual(snap.hostBudgets, [{ name: "mini1", consumerHealth: { state: "unknown", rows: [] }, version: null, loginAlone: null, startedAt: null, pid: null, image: null, imageDigest: null, piVersion: null, tz: null, fpCron: null, fpUsd: "x", fpProjects: null, fpEnvelope: null, budgetSeed: null, cronCount: null, egressAnySite: null, egressLists: null, imageRepoDigests: [], hostRequests: null, sealKeyId: null, putBack: null, triggersVersion: null, jobDataVersion: null, settingsVersion: null, pauseWindowsVersion: null, credProviders: null, valkeyUser: null, restartNeeded: null, plainSettings: null, notifySwitch: false, sandboxes: null, sandboxesMore: null, sandboxRetentionHours: null, budgetFrom: null, cpuReserve: null, heldMemMiB: undefined, heldCpuCenti: undefined, budgetMemMiB: "8192", budgetCpuCenti: "700", usedMemMiB: "4096", usedCpuCenti: "200", concurrency: undefined, budgetRunning: undefined, waiters: undefined, jobs: null, jobsMore: null, jobsUnreadable: false, staleMs: null, ttlAgeMs: null, skewMs: null, noExpiry: null, routes: "true", caps: [], backends: null, capsSeen: false, mcpSignIns: null, modelRelay: null, githubLogin: null, given: null, agentJobs: null }], "the budget, registry identity and bounded host telemetry fields, nothing else");
  await deps.dispose();
});

/**
 * Render the same component twice with the PAINT clock moved between, and hand back both frames.
 *
 * A FUNCTION sharing `Date.prototype`, never `class extends Date`, and the reason is measured in
 * `.github/scripts/shift-clock.mjs`: a subclass gets its own prototype, and `globalThis.Date = Subclass`
 * then makes `instanceof Date` false for every Date the process already built. `new Date(<arg>)`,
 * `Date.parse` and `Date.UTC` are carried through unchanged, so only "now" moves.
 */
async function framesAcrossPaintClocks(snap, at1, at2, drive = async () => {}) {
  const RealDate = Date;
  const paintAt = (ms) => {
    function FakeDate(...args) {
      if (new.target === undefined) return RealDate();
      return args.length === 0 ? new RealDate(ms) : new RealDate(...args);
    }
    FakeDate.prototype = RealDate.prototype;
    Object.setPrototypeOf(FakeDate, RealDate);
    FakeDate.now = () => ms;
    Object.defineProperty(FakeDate, "name", { value: "Date", configurable: true });
    globalThis.Date = FakeDate;
  };
  const once = async (ms) => {
    paintAt(ms);
    try {
      const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
      await flush();
      await drive(comp);
      const out = stripAnsi(comp.render(80).join("\n"));
      await comp.dispose();
      return out;
    } finally {
      globalThis.Date = RealDate;
    }
  };
  return [await once(at1), await once(at2)];
}

test("the WHOLE frame comes from the snapshot: moving the paint clock changes nothing (issues #293, #372)", async () => {
  // Issue #293 established the property in its own name -- one snapshot renders one frame -- and moved
  // `statusHeader` off the paint clock to `fetchedAt`. It was true of the header alone. Three other
  // renderers kept reading the wall clock while painting: the spend countdown (`resets 13h 29m`, on the
  // day row, which is `always: true` and so in EVERY frame), the pause-window resume countdown, and
  // TRIGGER_DETAIL's `next fire (in 2h 0m)`. The spend line turns over once a MINUTE rather than once a
  // second, which is why it survived the second-boundary reasoning that closed #293.
  //
  // The paint clocks are 13 hours apart, which crosses every one of those three countdowns at once. The
  // frames must be byte-identical, because the snapshot -- `fetchedAt` included -- did not move.
  const at = Date.UTC(2026, 6, 21, 12, 0, 0);
  const snap = {
    ...SNAPSHOT,
    pauseWindows: { windows: [{ scope: "acme/web", from: "00:00", to: "23:59", tz: "UTC", fromMin: 0, toMin: 1439 }] },
    triggers: { triggers: [{ type: "cron", id: "nightly", pattern: "0 3 * * *", folder: "/srv", flow: "tidy" }] },
    schedulers: [{ key: "nightly", next: at + 2 * 3600_000, overdueMs: 0, stalls: 0, stallMax: 3 }],
  };

  const [listA, listB] = await framesAcrossPaintClocks(snap, at, at + 13 * 3600_000);
  assert.match(listA, /resets /, "the spend countdown is in the frame, or this pins nothing");
  assert.match(listA, /resumes in |acme\/web/, "the pause row is in the frame");
  assert.equal(listA, listB, "the LIST frame must not move with the paint clock");

  const [detailA, detailB] = await framesAcrossPaintClocks(snap, at, at + 13 * 3600_000, async (comp) => {
    comp.handleInput("\r"); // row 0 is the cron trigger
    await flush();
  });
  assert.match(detailA, /next fire/, "the cron countdown is in the frame, or this pins nothing");
  assert.equal(detailA, detailB, "the TRIGGER_DETAIL frame must not move with the paint clock");
});

test("the header clock comes from the SNAPSHOT, so one snapshot always renders one frame (issue #293)", async () => {
	// This was a real intermittent failure, roughly once in thirteen full-suite runs: `statusHeader` read
	// `new Date()` while painting, so two renders of identical data disagreed whenever they straddled a
	// second boundary. Issue #293's own class -- a subject on the default clock -- and neither of that
	// issue's guards can see it: there is no date literal for the static check, and it fails at ANY clock
	// offset, so the shifted run is not an oracle for it either. Hence a test.
	const at = Date.parse("2026-08-30T12:34:56.000Z");
	const render = async (now) => {
		const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ now }) });
		await flush();
		const out = comp.render(80).join("\n");
		await comp.dispose();
		return out;
	};
	const a = await render(() => at);
	const b = await render(() => at + 999);
	assert.equal(a, b, "same fetch second, byte-identical frames");
	assert.match(a, /12:34:56/, "and it is the FETCH time, not the paint time");

	// A different fetch second is a different frame, which is what makes the assertion above meaningful.
	const later = await render(() => at + 1000);
	assert.match(later, /12:34:57/);
	assert.notEqual(a, later);
});

// --- the per-trigger tool denylist (issue #291): what the box cannot do is not left implicit ---

const xtSnap = (excludeTools) => ({
  ...SNAPSHOT,
  runs: [],
  activeJobId: null,
  triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix", packages: false, image: null, excludeTools }] },
  stagedPackages: { stagedAt: null, packages: [] },
});

test("TRIGGER_DETAIL states the tool exclusions on BOTH branches -- the image row's 'I checked' doctrine (#291)", async () => {
  const narrowed = await openTrigger(xtSnap(["bash", "edit"]));
  assert.match(narrowed.detail, /excludeTools\s+bash, edit removed/, "an armed exclusion names every removed tool");

  // The dim default is deliberate rather than an omitted row: a missing row would read as "I don't
  // know" on the one pane whose subject is what the box can do.
  const plain = await openTrigger(xtSnap(null));
  assert.match(plain.detail, /excludeTools\s+full pinned tool set/, "an omitted row would read as unknown; this reads as checked");
  assert.doesNotMatch(plain.detail, /removed/);
});

// --- the delayed breakdown and the FAILED surface (issue #289) ------------------------------------------

test("the delayed count's explainable parts get one dim line, from their own sources, clamped, and NOTHING when nothing is explainable", async () => {
  const base = { ...SNAPSHOT, queue: { ...SNAPSHOT.queue, counts: { ...SNAPSHOT.queue.counts, delayed: 4 } } };
  // 1 scheduler (SNAPSHOT's own) + 2 held -> 1 other.
  const withParts = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...base, held: { rows: [HELD_ROWS[0], HELD_ROWS[1]], more: 0 } }) }) });
  await flush();
  const text = stripAnsi(withParts.render(80).join("\n"));
  await withParts.dispose();
  assert.match(text, /└ delayed: 1 cron-next · 2 held on waitFor · 1 other/, "each part from its own source, the remainder called what it is");

  // Parts exceeding the count clamp to zero rather than printing a negative (the one-tick races).
  const overParts = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...base, queue: { ...base.queue, counts: { ...base.queue.counts, delayed: 1 } }, held: { rows: [...HELD_ROWS], more: 0 } }) }) });
  await flush();
  const clamped = stripAnsi(overParts.render(80).join("\n"));
  await overParts.dispose();
  assert.match(clamped, /└ delayed: 1 cron-next · 4 held on waitFor/, "the explainable parts still print");
  assert.doesNotMatch(clamped, /-\d+ other|0 other/, "never a negative or a zero remainder");

  // delayed > 0 with NO explainable part: byte-identical to a panel before the line existed.
  const unexplainable = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...base, schedulers: [] }) }) });
  await flush();
  const bare = stripAnsi(unexplainable.render(80).join("\n"));
  await unexplainable.dispose();
  assert.doesNotMatch(bare, /└ delayed:/, "a count with no countable part explains nothing rather than inventing");

  // delayed 0: no line, whatever the parts say (SNAPSHOT has 1 scheduler).
  const zero = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  const none = stripAnsi(zero.render(80).join("\n"));
  await zero.dispose();
  assert.doesNotMatch(none, /└ delayed:/);
});

const FAILED_ROWS = [
  { jobId: "gh-dead-1", attemptsMade: 2, failedReason: "infra failure, container exit 1", queue: "pi-jobs", endedAt: 3000 },
  { jobId: "gh-dead-2", attemptsMade: 1, failedReason: "boom", queue: "pi-jobs", endedAt: 2000 },
  { jobId: "local-dead", attemptsMade: 2, failedReason: "could not read the job folder (EIO): proj", queue: "pi-jobs@mini", endedAt: 1000 },
  { jobId: "gh-dead-4", attemptsMade: 2, failedReason: "x", queue: "pi-jobs", endedAt: 500 },
];

test("the FAILED section is absent when nothing has failed -- byte-identical to before the feature", async () => {
  const without = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  const withEmpty = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, failed: { rows: [], more: 0 } }) }) });
  await flush();
  const scrub = (lines) => lines.map((l) => l.replace(/\d\d:\d\d:\d\d/, "HH:MM:SS"));
  const a = scrub(without.render(80));
  const b = scrub(withEmpty.render(80));
  await without.dispose();
  await withEmpty.dispose();
  assert.deepEqual(b, a, "an empty failed read renders exactly nothing");
  assert.doesNotMatch(a.join("\n"), /FAILED ─/, "no FAILED divider (the vitals' own lowercase count stays)");
});

test("the FAILED section bounds itself, counts the rest from the queue's own number, and its divider names f", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, failed: { rows: FAILED_ROWS, more: 6 } }) }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(text, /10 in the queue · f view/, "the divider counts everything and names the drill-in key");
  assert.match(text, /✗ gh-dead-1 · a2 · pi-jobs · infra failure, container exit 1/, "id, attempts, queue, and the worker's own reason");
  assert.doesNotMatch(text, /gh-dead-4/, "the fourth row is past the section's own bound");
  assert.match(text, /↓ 7 more/, "and the remainder is counted, not lost");
});

test("a failed job whose work a later run has since done is dimmed with that run's id, and the header's count is red only for what is left to fix (issue #897)", async () => {
  // A theme that names each colour, so a test can tell an error's red from a dim.
  const theme = { fg: (c, t) => `\x1b[38;5;${c === "error" ? 196 : 245}m${t}\x1b[39m`, bold: (t) => t, bg: (_c, t) => t };
  const RED = "\x1b[38;5;196m";
  const render = async (rows) => {
    const counts = { ...SNAPSHOT.queue.counts, failed: rows.length };
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, theme, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, queue: { ...SNAPSHOT.queue, counts }, failed: { rows, more: 0 } }) }) });
    await flush();
    const raw = comp.render(120).join("\n");
    await comp.dispose();
    return raw;
  };
  const done = { ...FAILED_ROWS[0], jobId: "gh-done", supersededBy: "gh-later" };
  const allDone = await render([done]);
  assert.ok(!allDone.includes(`${RED}1 failed`), "nothing left to fix: the count is not red");
  assert.ok(!allDone.includes(`${RED}✗`), "nor is the row's mark");
  assert.match(stripAnsi(allDone), /1 failed \(1 done since\)/);
  assert.match(stripAnsi(allDone), /✗ gh-done · a2 · pi-jobs · done since by gh-later/);
  assert.match(stripAnsi(allDone), /1 in the queue \(1 done since\) · f view/);
  const mixed = await render([done, FAILED_ROWS[0]]);
  assert.ok(mixed.includes(`${RED}2 failed`), "one is still to fix: red");
  assert.match(stripAnsi(mixed), /2 failed \(1 done since\)/);
  assert.ok(mixed.includes(`${RED}✗`), "the open one keeps its red mark");
});

test("an unreadable failed set degrades that section alone, with no view claimed", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, failed: { unreachable: "timed out reaching the queue" } }) }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  comp.handleInput("f");
  await flush();
  const still = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(text, /unreadable \(timed out reaching the queue\)/);
  assert.match(text, /SPEND & LIMITS/, "and the rest of the panel still renders");
  assert.match(still, /SPEND & LIMITS/, "f over an unreadable set is inert -- a view of nothing answers nothing");
});

test("f opens the FAILED view with every hydrated row and the retention split; Esc returns; f is inert when clean", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, failed: { rows: FAILED_ROWS, more: 2 } }) }) });
  await flush();
  comp.handleInput("f");
  await flush();
  const view = stripAnsi(comp.render(80).join("\n"));
  assert.match(view, /failed · 6 in the queue/, "the view titles itself with the honest total");
  assert.match(view, /gh-dead-4/, "the view shows every hydrated row, past the section's 3-row bound");
  assert.match(view, /reasons kept 31d \(forge\) \/ 7d \(local & cron\)/, "the retention split is stated -- a uniform 31d claim would be false for half the rows");
  // Issue #761: the header is worded from the queue's retention values, so a header left as a literal when one changes
  // fails here; and pinned at today's, so a changed one is read again.
  assert.equal(FAILED_KEPT_TEXT, `reasons kept ${FORGE_JOB_RETENTION_DAYS}d (forge) / ${LOCAL_JOB_KEPT_FAILED_S / 86_400}d (local & cron)`);
  assert.equal(FAILED_KEPT_TEXT, "reasons kept 31d (forge) / 7d (local & cron)");
  assert.match(view, /↓ 2 more \(redis-cli holds the rest\)/);
  comp.handleInput("\x1b");
  await flush();
  assert.match(stripAnsi(comp.render(80).join("\n")), /SPEND & LIMITS/, "Esc backs out to the LIST");
  await comp.dispose();

  const clean = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  clean.handleInput("f");
  await flush();
  assert.match(stripAnsi(clean.render(80).join("\n")), /SPEND & LIMITS/, "still the LIST: a clean deployment has nothing to view");
  await clean.dispose();
});

test("the deps layer projects a failed Job to host-chosen fields and its record's target, outcome, existence and reason -- .data never enters the snapshot (key-set pin)", async () => {
  const v = fakePanelValkey({ hosts: [] });
  const deps = createDashboardDeps(panelPaths, v.deps);
  const snap = await deps.fetchSnapshot();
  await deps.dispose();
  const row = snap.failed.rows[0];
  // Issue #710 grew it by `reason`, answered in review: it is NOT read off the Job but off the job's own run record (the
  // newest in the wide window), the record's closed enum alone, null without one; the Job still gives five fields.
  // Issue #897 grew it by `supersededBy`, also off the window's records and never the Job: the id of a later run of the
  // same work that completed, or null.
  assert.deepEqual(Object.keys(row).sort(), ["attempts", "attemptsMade", "endedAt", "failedReason", "hasRecord", "jobId", "outcome", "queue", "reason", "supersededBy", "target"], "the projection is CLOSED -- a grown key is a review question, not a drive-by");
  assert.equal(row.reason, null, "no record of the job in the window: no reason, never a guess");
  assert.equal(row.supersededBy, null, "no record of the job: not judged, so it still asks");
  assert.equal(row.hasRecord, false);
  assert.equal(row.target, null);
  assert.equal(row.outcome, null);
  assert.equal(row.jobId, "gh-dead-1");
  assert.equal(row.attemptsMade, 2);
  const line = JSON.stringify(snap.failed);
  assert.ok(!line.includes("SECRET TITLE") && !line.includes("SECRET BODY") && !line.includes("secret-login") && !line.includes("secretFrame"), "payload and stacktrace stay out of the snapshot");
  // C1 is in the class too since issue #337, because `scrubReason` shares `scrubControl` with the
  // renderer and that moved to `panel.mjs`'s wider class, now its `interpreted` predicate. Nothing this project produces puts a
  // C1 code point in a worker throw's message, so this pins a contract rather than a behaviour.
  for (const code of [0x1b, 0x07, 0x9b, 0x80]) {
    assert.ok(!row.failedReason.includes(String.fromCharCode(code)), `control byte ${code} is scrubbed`);
  }
  assert.ok(row.failedReason.length <= 120, "capped at the job_failed line's own 120");
  assert.equal(snap.failed.rows[1].jobId, "gh-dead-null");
  assert.equal(snap.failed.rows[1].failedReason, "-", "a reason that never arrived reads '-', never undefined or a crash");
});

test("the NARROW panel carries the breakdown too -- the acceptance is about the panel, not its wide rendering (review finding)", async () => {
  const snap = { ...SNAPSHOT, queue: { ...SNAPSHOT.queue, counts: { ...SNAPSHOT.queue.counts, delayed: 4 } }, held: { rows: [HELD_ROWS[0], HELD_ROWS[1]], more: 0 } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const narrow = comp.render(0).join("\n"); // below MIN_WIDTH (8): the degraded unframed plain path
  await comp.dispose();
  assert.match(narrow, /delayed: 1 cron-next, 2 held on waitFor, 1 other/, "renderStatus receives the same parts the framed line reads");
});

test("an unreachable held read folds its jobs honestly into `other` on the breakdown line (review finding)", async () => {
  const snap = { ...SNAPSHOT, queue: { ...SNAPSHOT.queue, counts: { ...SNAPSHOT.queue.counts, delayed: 4 } }, held: { unreachable: "timed out" } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  const text = stripAnsi(comp.render(80).join("\n"));
  await comp.dispose();
  assert.match(text, /└ delayed: 1 cron-next · 3 other/, "an unreadable part is not NAMED -- its jobs stay in the undifferentiated remainder");
  assert.doesNotMatch(text, /held on waitFor/, "never an invented held count");
});

test("the unframed degrade honours a width it was given, and leaves one it was not (#403)", async () => {
  // A LAYOUT PROMISE THAT HELD ON ONE BRANCH OF AN IF. Below MIN_WIDTH the frame is dropped and the lines
  // came back as they were built -- except the run rows, bounded to their own fixed 24-column pane. So one
  // render held rows cut to THAT pane beside section headers, settings lines and hints running past the
  // width the caller asked for:
  // measured, 28 of 59 lines over the width at `render(4)`, the widest at 52 columns. Same shape as the
  // logs viewer's (#399).
  const snap = { ...SNAPSHOT, settings: { path: "/some/quite/long/path/to/settings.json", overlay: { model: "claude-sonnet-4-5-20250929", dailyCap: 25 } } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => snap }) });
  await flush();
  for (const w of [4, 6, 7]) {
    const out = comp.render(w).map((l) => String(l));
    for (const line of out) {
      assert.ok(line.length <= w, `width ${w}: a degraded line ran to ${line.length} columns: ${JSON.stringify(line)}`);
    }
    // A LOWER BOUND TOO, and it is the half that matters: an upper bound alone is satisfied by the empty
    // string, so clipping every line to 0 -- blanking the whole pane, the failure this change exists to
    // avoid -- passed the first version of this loop across every admin test file. Same for clipping to
    // `w - 1`, to 1, or to half.
    assert.ok(out.some((l) => l.length === w), `width ${w}: something USES the full width, so the pane is not blanked or over-clipped`);
  }
  // AND THE TRUNCATION IS THE FRAMING DECISION'S OWN. A fractional width is where rounding and truncating
  // disagree: `Math.round(7.9)` would frame nothing and then clip to 8, leaving every line one column over
  // the width the mode was chosen by.
  for (const line of comp.render(7.9)) assert.ok(String(line).length <= 7, `7.9 clips to 7, not 8: ${JSON.stringify(String(line))}`);
  assert.ok(comp.render(0.5).some((l) => String(l).length > 1), "0.5 truncates to 0, which is not a width, so nothing is clipped to a lone ellipsis");
  // AND NOT WHEN THERE IS NO WIDTH. The degrade is also what a missing or non-finite width gets, where the
  // right answer is to leave the lines alone rather than invent a number: `clip(x, NaN)` returns the empty
  // string, which would blank the pane -- the trap the logs viewer hit.
  for (const w of [NaN, undefined, 0, -3]) {
    const out = comp.render(w);
    assert.ok(out.some((l) => String(l).trim() !== ""), `width ${w}: the pane is not blanked`);
    assert.ok(out.some((l) => String(l).length > 8), `width ${w}: and nothing was clipped to an invented number`);
  }
  // THE BOUNDARY ITSELF, at exactly MIN_WIDTH, which nothing drove: moving it by one silently changes which
  // mode a caller gets, and both modes look plausible on their own.
  assert.match(comp.render(8).join("\n"), /[\u250c\u2510\u2514\u2518\u2502\u2500]/, "width 8 IS the frame: the comparison is >=, not >");
  assert.doesNotMatch(comp.render(7).join("\n"), /[\u250c\u2510\u2514\u2518\u2502\u2500]/, "and 7 is the degrade");
  await comp.dispose();
});

test("the degrade is a MONOCHROME path, which is what lets it clip by length (#403)", async () => {
  // THE ASSUMPTION THE CLIP RESTS ON, pinned rather than assumed. `clipData` deletes escape sequences, so
  // clipping this path by length is only safe while nothing here is coloured -- measured under a real
  // theme, zero of its lines carry an SGR sequence, because the degrade's own branches strip colour before
  // returning. The day that stops being true this clip starts deleting colour instead of cutting width, and
  // the fix is an ANSI-aware cut rather than this one.
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, theme: SGR_THEME, deps: cannedDeps() });
  await flush();
  for (const w of [4, 7, NaN]) {
    for (const line of comp.render(w)) {
      assert.doesNotMatch(String(line), /\u001b\[/, `width ${w}: the degrade emitted an escape, so the length-based clip is no longer safe`);
    }
  }
  // The framed path DOES colour, which is what makes the assertion above about the degrade rather than
  // about the theme being inert.
  assert.ok(comp.render(80).some((l) => /\u001b\[/.test(String(l))), "the same theme colours the framed pane");
  await comp.dispose();
});

// ── issue #499 part C: projects in the panel ─────────────────────────────────────────────────────────────

const PROJECT_SNAPSHOT = {
  ...SNAPSHOT,
  runs: [
    { jobId: "j-shop", kind: "github", target: "acme/web#5", flow: "fix", outcome: "completed", reason: null, turns: 4, tokens: { total: 5000, cost: 0.05 }, endedAt: "2026-07-21T00:00:00.000Z", project: "shop" },
    { jobId: "j-none", kind: "github", target: "acme/api#6", flow: "fix", outcome: "completed", reason: null, turns: 2, tokens: { total: 900, cost: 0.01 }, endedAt: "2026-07-20T00:00:00.000Z", project: null },
    { jobId: "j-old", kind: "github", target: "acme/web#1", flow: "fix", outcome: "completed", reason: null, turns: 1, tokens: { total: 100, cost: 0.001 }, endedAt: "2026-07-19T00:00:00.000Z" },
  ],
  projects: { projects: [{ id: "shop", name: "Web‮shop", members: ["github:acme/web", "/srv/shop-tools"] }, { id: "constructor", name: null, members: ["/srv/ctor"] }] },
  scopedLimits: { limits: [{ scope: "project:shop", day: 2 }, { scope: "project:gone", day: 1 }, { scope: "acme/web", day: 3 }] },
  scopedBudget: { rows: [{ day: 1 }, { day: 0 }, { day: 0 }] },
};
const PROJECT_INFO = { byProject: [
  { key: "shop", label: "shop", runs: 4, tokens: 9000, cost: { usd: 1.2, class: "metered", floor: false } },
  { key: null, label: "(no project)", runs: 2, tokens: 900, cost: { usd: 0.3, class: "metered", floor: false } },
] };

test("issue #499 part C: j opens the projects view with members and this month's spend, read once through the seam", async () => {
  let reads = 0;
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT, projectsInfo: () => (reads++, PROJECT_INFO) }) });
  await flush();
  comp.handleInput("j");
  const out = stripAnsi(comp.render(100).join("\n"));
  comp.render(100);
  await comp.dispose();
  assert.equal(reads, 1, "one read on entry, never per frame");
  assert.match(out, /projects · 2/);
  assert.match(out, /shop {2}2 members {2}\$1\.20 · 4 runs/, "the project, its member count and its spend");
  assert.match(out, /github:acme\/web/);
  assert.match(out, /\/srv\/shop-tools/);
  assert.match(out, /constructor {2}1 member {2}no runs/, "a project with no runs this month says so; a prototype-key id is just an id");
  assert.match(out, /\(no project\) {2}\$0\.30 · 2 runs/, "the runs under no project");
});

test("issue #499 part C: a project name is escaped and drawn LAST on its line, so a bidi override reorders nothing", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT, projectsInfo: () => PROJECT_INFO }) });
  await flush();
  comp.handleInput("j");
  const lines = comp.render(120).map(stripAnsi);
  const degraded = comp.render(Number.NaN).join("\n");
  await comp.dispose();
  const all = lines.join("\n");
  assert.ok(!all.includes("‮") && !degraded.includes("‮"), "the override never reaches the terminal");
  const line = lines.find((l) => l.includes("Web\\u{202E}shop"));
  assert.ok(line, "it is shown escaped, so the operator sees it is there");
  assert.match(line.trimEnd().replace(/│$/, "").trimEnd(), /· Web\\u\{202E\}shop$/, "nothing follows the name on its line");
  assert.ok(line.indexOf("shop  2 members") < line.indexOf("Web\\u{202E}shop"), "the id comes before it");
});

test("issue #499 part C: Enter in the projects view filters the runs list by the id each record carries; Enter again clears it", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT, projectsInfo: () => PROJECT_INFO }) });
  await flush();
  const all = stripAnsi(comp.render(110).join("\n"));
  assert.match(all, /j-shop/);
  assert.match(all, /j-none/);
  assert.match(all, /j projects/, "the runs divider names the key");
  comp.handleInput("j");
  comp.handleInput("\r"); // the first row: shop
  const shop = stripAnsi(comp.render(110).join("\n"));
  assert.match(shop, /j-shop/);
  assert.ok(!/j-none|j-old/.test(shop), "a run under no project, and one recorded before projects existed, are not shop's");
  assert.match(shop, /last 1 · o time · j project shop/, "the divider names the filter and counts what it shows");
  comp.handleInput("j");
  comp.handleInput("\u001b[B");
  comp.handleInput("\u001b[B"); // (no project)
  comp.handleInput("\r");
  const none = stripAnsi(comp.render(110).join("\n"));
  assert.ok(none.includes("j-none") && none.includes("j-old") && !none.includes("j-shop"), "(no project) holds the null and the old record");
  assert.match(none, /j project \(none\)/);
  comp.handleInput("j");
  comp.handleInput("\u001b[B");
  comp.handleInput("\u001b[B");
  comp.handleInput("\r"); // the same row again clears it
  const cleared = stripAnsi(comp.render(110).join("\n"));
  await comp.dispose();
  assert.ok(cleared.includes("j-shop") && cleared.includes("j-none"), "Enter on the filtered row clears the filter");
  assert.match(cleared, /j projects/);
});

test("issue #499 part C: a run row and the run drill-in show the project a run recorded; a row without one is unchanged", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT }) });
  await flush();
  const lines = comp.render(120).map(stripAnsi);
  const shopRow = lines.find((l) => l.includes("j-shop"));
  const noneRow = lines.find((l) => l.includes("j-none"));
  assert.match(shopRow, /acme\/web#5 · shop · fix/);
  assert.match(noneRow, /acme\/api#6 · fix/, "no project cell for a run outside every project");
  // Open the shop run: triggers lead the rows (none here), so the first run row is index 0.
  comp.handleInput("\r");
  const detail = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.match(detail, /project +shop/);
});

test("issue #499 part C: the limits view says how many members a project row caps, or that its project is missing", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT }) });
  await flush();
  const out = stripAnsi(comp.render(120).join("\n"));
  const plain = comp.render(Number.NaN).join("\n"); // the unframed degrade, unclipped
  await comp.dispose();
  assert.match(out, /project:shop {2}day 1\/2 {2}2 members/);
  assert.match(out, /project:gone {2}day 0\/1 {2}not in projects\.json/);
  assert.match(plain, /project:shop: day 1\/2 · 2 members/);
  assert.match(plain, /project:gone: day 0\/1 · not in projects\.json/);
});

test("PR #569's lab: the projects view lists ids the month's records carry that projects.json no longer defines, so it adds up", async () => {
  const info = { byProject: [...PROJECT_INFO.byProject, { key: "tools", label: "tools", runs: 1, tokens: 10, cost: { usd: 0.15, class: "metered", floor: false } }] };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => PROJECT_SNAPSHOT, projectsInfo: () => info }) });
  await flush();
  comp.handleInput("j");
  const out = stripAnsi(comp.render(120).join("\n"));
  assert.match(out, /tools {2}not in projects\.json {2}\$0\.15 · 1 run/, "a deleted project's spend is still shown, marked");
  // Its row is selectable: shop, constructor, tools, (no project).
  comp.handleInput("\u001b[B");
  comp.handleInput("\u001b[B");
  comp.handleInput("\r");
  const filtered = stripAnsi(comp.render(120).join("\n"));
  await comp.dispose();
  assert.match(filtered, /j project tools/);
});

test("PR #569's review: an unreadable projects file is said to be unreadable, not missing", async () => {
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...PROJECT_SNAPSHOT, projects: { unreadable: "EACCES" } }), projectsInfo: () => PROJECT_INFO }) });
  await flush();
  comp.handleInput("j");
  const out = stripAnsi(comp.render(120).join("\n"));
  await comp.dispose();
  assert.match(out, /the projects file is unreadable: EACCES/);
  assert.ok(!/missing/.test(out));
  assert.match(out, /shop {2}not in projects\.json {2}\$1\.20 · 4 runs/, "its recorded spend still shows");
});

// ── the ALLOCATION view (issue #504 part C, key `b`) ───────────────────────────────────────────────────────────────

const M504 = 1_000_000;
const ALLOC_ENVELOPE = {
  version: 1,
  window: "week",
  totalMicros: 100 * M504,
  floors: { _other: 0, platform: 10 * M504, shop: 10 * M504 },
  defaultWeights: { _other: 0, platform: 1, shop: 1 },
  delegation: { enabled: true, writers: ["operator-session", "portfolio-job"], maxStepPct: 25, minIntervalHours: 24, maxPlanDays: 14 },
};
const APPLIED_ROW = { at: "2026-10-05T12:00:00.000Z", host: "mini1", writer: "operator-session", outcome: "applied", reason: null, planId: "3f9a0c1d2e4b5a67", basis: null, weights: { _other: 0, platform: 1, shop: 3 }, repoWeights: {}, clamped: false };
const NEUTRAL_ROW = { at: "2026-10-05T11:00:00.000Z", host: "mini1", writer: "default", outcome: "neutral", reason: null, planId: null, weights: { _other: 0, platform: 1, shop: 1 }, clamped: false };
const REFUSED_ROW = { at: "2026-10-05T12:30:00.000Z", host: "mini1", writer: "operator-session", outcome: "refused", reason: "plan-too-soon", planId: "aaaaaaaaaaaaaaaa", weights: null };

function allocInfo({ log = [REFUSED_ROW, APPLIED_ROW, NEUTRAL_ROW], reasons = { shop: "launch on Friday" } } = {}) {
  return {
    envelope: ALLOC_ENVELOPE,
    digest: "d1d1d1d1d1d1d1d1",
    alloc: {
      state: { planId: "3f9a0c1d2e4b5a67", writer: "operator-session", appliedAt: "2026-10-05T12:00:00.000Z", validUntil: "2026-10-19T12:00:00.000Z", envelopeDigest: "d1d1d1d1d1d1d1d1", weights: { _other: 0, platform: 1, shop: 3 }, allocations: { _other: 0, platform: 30 * M504, shop: 70 * M504 }, unallocated: 0, clamped: false, reasons },
      expected: "d1d1d1d1d1d1d1d1",
      log,
      spend: { window: "week", deployment: { key: "budget:usd:w:2026-10-05", micros: 0 }, projects: { shop: { key: "budget:usd:s:00112233aabbccdd:w:2026-10-05", micros: 76 * M504 }, platform: { key: "budget:usd:s:4455667788990011:w:2026-10-05", micros: 0 }, _other: { key: "budget:usd:s:ffeeddccbbaa9988:w:2026-10-05", micros: 0 } }, repos: {} },
    },
  };
}

test("`b` opens the ALLOCATION view: envelope, each project's split and spend with its key, the plan's reasons, the history", async () => {
  let reads = 0;
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => (reads++, allocInfo()) }) });
  await flush();
  comp.handleInput("b");
  await flush();
  const out = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.equal(reads, 1, "read once, when the view opens");
  assert.match(out, /allocation · week · total \$100\.00/);
  assert.match(out, /shop\s+floor \$10\.00\s+weight 3\s+\$70\.00\s+spent \$76\.00/);
  assert.match(out, /budget:usd:s:00112233aabbccdd:w:2026-10-05/, "the key an operator seeds or reads with valkey-cli");
  assert.match(out, /plan 3f9a0c1d2e4b5a67 · operator-session/);
  assert.match(out, /shop: launch on Friday/, "the plan's reason, drawn here and nowhere else");
  assert.match(out, /› 10-05 12:30 {2}operator-session {2}aaaaaaaa {2}refused plan-too-soon /, "the history, newest first, the cursor on the first row");
  assert.match(out, /r revert/);
});

test("ALLOCATION: `r` asks a y/n in the frame; `n` stands down, `y` reverts to the CAPTURED row and says operator-revert", async () => {
  const reverted = [];
  let info = allocInfo();
  const comp = makeDashboard({
    paths: {},
    done() {},
    tui: fakeTui(),
    intervalMs: 100000,
    deps: cannedDeps({ allocationInfo: async () => info, revertAllocation: async ({ target }) => (reverted.push(target), { outcome: "reverted", reason: null, planId: target.planId }) }),
  });
  await flush();
  comp.handleInput("b");
  await flush();
  comp.handleInput("r");
  await flush();
  assert.match(stripAnsi(comp.render(100).join("\n")), /no split to go back to/, "a refused row carries no weights: inert, and said");
  comp.handleInput("\u001b[B"); // down, to the applied row
  comp.handleInput("r");
  await flush();
  assert.match(stripAnsi(comp.render(100).join("\n")), /revert to plan 3f9a0c1d2e4b5a67 \(10-05 12:00\) as[\s│]*operator-revert\?[\s│]*it[\s│]*skips[\s│]*the[\s│]*interval[\s│]*and[\s│]*the[\s│]*step[\s\S]*y revert\s+·\s+n cancel/);
  comp.handleInput("q");
  comp.handleInput("n");
  await flush();
  assert.deepEqual(reverted, [], "n stands down; q while armed is inert");
  assert.doesNotMatch(stripAnsi(comp.render(100).join("\n")), /as operator-revert\?/);
  comp.handleInput("r");
  info = allocInfo({ log: [NEUTRAL_ROW] }); // a reload between the question and the y cannot retarget it
  comp.handleInput("y");
  await flush();
  await flush();
  assert.equal(reverted.length, 1);
  assert.equal(reverted[0].planId, "3f9a0c1d2e4b5a67", "the row captured when r armed the question");
  assert.match(stripAnsi(comp.render(100).join("\n")), /reverted to 3f9a0c1d2e4b5a67 \(operator-revert\)/);
  comp.handleInput("\u001b");
  await flush();
  assert.match(stripAnsi(comp.render(100).join("\n")), /pi-dispatch/, "Esc backs out to the LIST");
  await comp.dispose();
});

/** A body line of the ALLOCATION frame at 80 columns: the text padded to the frame's 76 inner columns. */
const boxed = (text) => `│ ${text.padEnd(76)} │`;

test("ALLOCATION framed at 80 columns: the plan id comes before the reason, so a clip takes the reason's tail, and the host shows only on a fleet (#507)", async () => {
  // render(80) is the OVERLAY's width (the overlay is 75% of the terminal), so this is a terminal of 107 columns.
  const open = async (log, clamped = false) => {
    const info = allocInfo({ log });
    info.alloc.state.clamped = clamped;
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => info }) });
    await flush();
    comp.handleInput("b");
    await flush();
    const lines = comp.render(80).map(stripAnsi);
    await comp.dispose();
    return lines;
  };
  // A row wider than the frame's 76 inner columns is cut with the ellipsis at the end: its reason's tail.
  const cut = (t) => (t.length > 76 ? `${t.slice(0, 75)}…` : t);
  const one = await open([REFUSED_ROW, APPLIED_ROW]);
  for (const l of one) assert.equal(visibleLen(l), 80, `the frame fills the 80 columns: ${l}`);
  assert.ok(one.includes(boxed("› 10-05 12:30  operator-session  aaaaaaaa  refused plan-too-soon")), one.join("\n"));
  assert.ok(one.includes(boxed("  10-05 12:00  operator-session  3f9a0c1d  applied")));
  assert.ok(one.includes(boxed("unallocated $0.00 · deployment spent $0.00 of $100.00")), "the headroom names the total it is headroom of");
  assert.ok(one.includes(boxed("plan 3f9a0c1d2e4b5a67 · operator-session · 10-05 12:00 · until 2026-10-19")), "the plan line keeps its until");
  assert.ok(one.includes(boxed("plans up to 14d")), "the delegation rules wrap, never clip");
  const clamped = await open([APPLIED_ROW], true);
  assert.ok(clamped.includes(boxed("plan 3f9a0c1d2e4b5a67 · operator-session · 10-05 12:00 · until 2026-10-19 ·")), clamped.join("\n"));
  assert.ok(clamped.includes(boxed("clamped")), "clamped wraps onto its own line, never cut");
  const fleet = await open([{ ...REFUSED_ROW, host: "mini2" }, APPLIED_ROW]);
  assert.ok(fleet.includes(boxed("› 10-05 12:30  mini2  operator-session  aaaaaaaa  refused plan-too-soon")), fleet.join("\n"));
  assert.ok(fleet.includes(boxed("  10-05 12:00  mini1  operator-session  3f9a0c1d  applied")));
  const long = await open([{ ...REFUSED_ROW, host: "build-host-number-7" }, APPLIED_ROW]);
  assert.ok(long.includes(boxed("› 10-05 12:30  build-hos…  operator-session  aaaaaaaa  refused plan-too-soon")), "a long host is cut at 10 columns");
  // The rows that do not fit: a fleet's envelope-mismatch refusal, and an outside edit even on one host.
  const mismatch = await open([{ ...REFUSED_ROW, host: "mini-host7", reason: "envelope-mismatch" }, APPLIED_ROW]);
  assert.ok(mismatch.includes(boxed(cut("› 10-05 12:30  mini-host7  operator-session  aaaaaaaa  refused envelope-mismatch"))), mismatch.join("\n"));
  const outside = { at: "2026-10-05T13:00:00.000Z", host: "mini1", writer: "envelope-change", outcome: "envelope-changed-externally", reason: "envelope-mismatch", planId: "3f9a0c1d2e4b5a67", weights: null };
  const edited = await open([outside, APPLIED_ROW]);
  assert.ok(edited.includes(boxed(cut("› 10-05 13:00  envelope-change  3f9a0c1d  envelope-changed-externally envelope-mismatch"))), edited.join("\n"));
});

test("ALLOCATION: a revert's note is a body line that says a due plan may move the split again (#507)", async () => {
  const comp = makeDashboard({
    paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000,
    deps: cannedDeps({ allocationInfo: async () => allocInfo({ log: [APPLIED_ROW] }), revertAllocation: async ({ target }) => ({ outcome: "reverted", reason: null, planId: target.planId }) }),
  });
  await flush();
  comp.handleInput("b");
  await flush();
  comp.handleInput("r");
  comp.handleInput("y");
  await flush();
  await flush();
  const lines = comp.render(80).map(stripAnsi);
  await comp.dispose();
  assert.ok(lines.includes(boxed("reverted to 3f9a0c1d2e4b5a67 (operator-revert); a due plan may move it again")), lines.join("\n"));
  assert.ok(lines.includes(boxed("↑↓ select  ·  r revert  ·  esc back")), "the footer keeps its keys");
});

test("ALLOCATION: the revert question names a row with no plan as the current neutral split, never the plan that ran out (#507)", async () => {
  const expired = { at: "2026-10-05T11:30:00.000Z", host: "mini1", writer: "expiry", outcome: "expired", reason: null, planId: "3f9a0c1d2e4b5a67", weights: { _other: 0, platform: 1, shop: 1 } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => allocInfo({ log: [expired] }) }) });
  await flush();
  comp.handleInput("b");
  await flush();
  comp.handleInput("r");
  await flush();
  const out = stripAnsi(comp.render(100).join("\n"));
  await comp.dispose();
  assert.match(out, /revert to the current neutral split \(the expired row of 10-05 11:30\) as[\s│]*operator-revert\?/, "a row with no plan restores today's neutral split");
  assert.doesNotMatch(out, /revert to plan 3f9a0c1d2e4b5a67/);
});

test("ALLOCATION: the outside-edit notice shows while the newest changed-externally row reports another envelope than the split's, in historical words (#507)", async () => {
  const open = async (log) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => allocInfo({ log }) }) });
    await flush();
    comp.handleInput("b");
    await flush();
    const out = stripAnsi(comp.render(100).join("\n")).replace(/\s*│\s*│?\s*/g, " ");
    await comp.dispose();
    return out;
  };
  const outside = { at: "2026-10-05T13:00:00.000Z", host: "mini2", writer: "envelope-change", outcome: "envelope-changed-externally", reason: "envelope-mismatch", planId: "3f9a0c1d2e4b5a67", envelopeDigest: "e2e2e2e2e2e2e2e2", weights: null };
  const words = "a host reported envelope e2e2e2e2 at 10-05 13:00, not the one the split was made for (d1d1d1d1); a host still on it refuses governed jobs as envelope-mismatch";
  assert.ok((await open([outside, APPLIED_ROW])).includes(words), "the newest report names another envelope");
  assert.ok((await open([APPLIED_ROW, outside])).includes(words), "a later applied plan says nothing about the host that refused: still shown");
  assert.ok((await open([REFUSED_ROW, outside, APPLIED_ROW])).includes(words), "a refusal logged after it does not hide it");
  assert.ok(!(await open([{ ...outside, envelopeDigest: "d1d1d1d1d1d1d1d1" }, APPLIED_ROW])).includes("a host reported envelope"), "the split was re-based onto that envelope: nothing to say");
  assert.ok(!(await open([APPLIED_ROW])).includes("a host reported envelope"), "no report, no notice");
  // Only the newest report counts: an older one for another digest is history the newer row replaced.
  const older = { ...outside, at: "2026-10-05T12:45:00.000Z", envelopeDigest: "f3f3f3f3f3f3f3f3" };
  assert.ok(!(await open([{ ...outside, envelopeDigest: "d1d1d1d1d1d1d1d1" }, older])).includes("a host reported envelope"));
});

test("ALLOCATION: during an envelope mismatch the header and the headroom show the applied split's total, and the mismatch line says this host's file differs (#507)", async () => {
  const open = async (info) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => info }) });
    await flush();
    comp.handleInput("b");
    await flush();
    const out = stripAnsi(comp.render(100).join("\n")).replace(/\s*│\s*│?\s*/g, " ");
    await comp.dispose();
    return out;
  };
  const base = allocInfo();
  // The applied split was made for a $90 envelope; this host's file says $100.
  const mismatched = { ...base, alloc: { ...base.alloc, state: { ...base.alloc.state, envelopeDigest: "e2e2e2e2e2e2e2e2", allocations: { _other: 0, platform: 30 * M504, shop: 55 * M504 }, unallocated: 5 * M504 } } };
  const out = await open(mismatched);
  assert.match(out, /allocation · week · total \$90\.00/, out);
  assert.match(out, /deployment spent \$0\.00 of \$90\.00/);
  assert.ok(out.includes("the split was made for envelope e2e2e2e2e2e2e2e2, not this host's d1d1d1d1d1d1d1d1: governed jobs here refuse as envelope-mismatch. This host's file says total $100.00; the totals shown are the split's."), out);
  assert.doesNotMatch(out, /\$100\.00(?!; the totals)/, "the file's total appears only in that note");
  const agreeing = await open(base);
  assert.match(agreeing, /allocation · week · total \$100\.00/);
  assert.doesNotMatch(agreeing, /This host's file says/);
});

test("ALLOCATION: during an envelope mismatch an entry only the split allocates is listed, marked, and only then (#507)", async () => {
  const open = async (info) => {
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ allocationInfo: async () => info }) });
    await flush();
    comp.handleInput("b");
    await flush();
    const out = stripAnsi(comp.render(100).join("\n")).replace(/\s*│\s*│?\s*/g, " ");
    await comp.dispose();
    return out;
  };
  const base = allocInfo();
  const state = { ...base.alloc.state, weights: { ...base.alloc.state.weights, legacy: 1 }, allocations: { _other: 0, platform: 30 * M504, shop: 55 * M504, legacy: 15 * M504 } };
  const out = await open({ ...base, alloc: { ...base.alloc, state: { ...state, envelopeDigest: "e2e2e2e2e2e2e2e2" } } });
  assert.match(out, /legacy\s+floor -\s+weight 1\s+\$15\.00\s+not in this host's file/, out);
  assert.doesNotMatch(await open({ ...base, alloc: { ...base.alloc, state } }), /legacy/, "the split on this host's envelope: the file's entries alone");
});

test("ALLOCATION: with no seam the view says so; an unset envelope says why; `b split` rides the spend divider only with an envelope", async () => {
  const bare = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps() });
  await flush();
  assert.doesNotMatch(stripAnsi(bare.render(100).join("\n")), /b split/, "no envelope, no hint: the LIST is byte-identical");
  bare.handleInput("b");
  await flush();
  assert.match(stripAnsi(bare.render(100).join("\n")), /not wired in this panel/);
  await bare.dispose();
  const unset = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, envelopeSet: true }), allocationInfo: async () => ({ envelope: null, problem: "PI_ENVELOPE_FILE is unset: there is no envelope, so delegation is off" }) }) });
  await flush();
  assert.match(stripAnsi(unset.render(100).join("\n")), /jobs & tokens\/day · s set · b split/);
  unset.handleInput("b");
  await flush();
  assert.match(stripAnsi(unset.render(100).join("\n")), /PI_ENVELOPE_FILE is unset/);
  await unset.dispose();
});

// --- overlay MCP servers (REQ-MCP-OPERATOR-SERVERS): which servers a trigger's jobs connect, read-only ---

const mcpSnap = (mcp, overlayMcp) => ({ ...pkgSnap(false), triggers: { triggers: [{ type: "label", any: ["bug"], all: [], none: [], flow: "fix", packages: false, ...(mcp && { mcp }) }] }, overlayMcp });
const OVERLAY_MCP = {
  servers: [
    { name: "docs", transport: "http", where: "mcp.example.com", exposure: "codemode", enabled: true, refs: ["DOCS_TOKEN"] },
    { name: "files", transport: "stdio", where: "files-server", exposure: "direct", enabled: false, refs: [] },
  ],
  refused: ["leaky"],
  unreadable: null,
};

test("a trigger naming MCP servers shows them on its row and in its drill-in, as the overlay offers each, read-only", async () => {
  const { list, detail } = await openTrigger(mcpSnap(["docs", "files", "leaky", "gone"], OVERLAY_MCP));
  assert.match(list, /\[mcp docs, files, leaky, gone\]/);
  assert.match(detail, /mcp\s+docs, files, leaky, gone/);
  assert.match(detail, /mcp docs · http mcp\.example\.com · codemode · handed DOCS_TOKEN/);
  assert.match(detail, /mcp files · turned off in the overlay, so every job is refused/);
  assert.match(detail, /mcp leaky · refused by the overlay's mcp\.json/);
  assert.match(detail, /mcp gone · not offered by the overlay, so every job is refused/);
  assert.match(detail, /input the job did not write/);
  const none = await openTrigger(mcpSnap(undefined, OVERLAY_MCP));
  assert.doesNotMatch(none.list, /\[mcp /);
  assert.match(none.detail, /mcp\s+none/);
  assert.doesNotMatch(none.detail, /mcp docs ·/);
  const broken = await openTrigger(mcpSnap(["docs"], { servers: [], refused: [], unreadable: "invalid" }));
  assert.match(broken.detail, /mcp docs · the overlay's mcp\.json cannot be used, so every job/);
  // An errno is not a refusal of every job: the pickup retries the ones that may pass.
  const flaky = await openTrigger(mcpSnap(["docs"], { servers: [], refused: [], unreadable: "EIO" }));
  assert.match(flaky.detail, /mcp docs · the overlay's mcp\.json cannot be read just now \(EIO\)/);
  assert.doesNotMatch(flaky.detail, /mcp docs ·[^\n]*refused/);
});

test("`forge` in run.mcp is the forge's own server (DES-FORGE-MCP), never read as an overlay server the panel cannot find", async () => {
  // An overlay entry named forge is refused by the parser; the trigger's name is still the worker's server.
  const { list, detail } = await openTrigger(mcpSnap(["forge", "docs"], { ...OVERLAY_MCP, refused: ["forge"] }));
  assert.match(list, /\[mcp forge, docs\]/);
  assert.match(detail, /mcp forge · the forge's own server, as the job's own token/);
  assert.doesNotMatch(detail, /mcp forge · (refused|not offered)/);
  assert.match(detail, /mcp docs · http mcp\.example\.com/);
  const bare = await openTrigger(mcpSnap(["forge"], { servers: [], refused: [], unreadable: null }));
  assert.match(bare.detail, /mcp forge · the forge's own server/);
  assert.doesNotMatch(bare.detail, /every job is refused/);
});

test("a parked run's row says awaiting input, where a finished one says completed (REQ-AWAIT-INPUT)", async () => {
  // A completed run with the reason `awaiting-input` asked a person a question and ended to wait for the answer. The
  // row said "✔ done" for it, so the LIST told the operator nothing waited on them while `/dispatch runs` and the
  // drill-in both named the reason. Since issue #710 both words are the console's (words.mjs).
  const parked = { ...SNAPSHOT.runs[0], jobId: "j2", target: "o/r#6", reason: "awaiting-input", endedAt: "2026-07-21T00:01:00.000Z" };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [parked, SNAPSHOT.runs[0]] }) }) });
  await flush();
  const lines = stripAnsi(comp.render(80).join("\n")).split("\n");
  await comp.dispose();
  const row = (id) => lines.find((l) => l.includes(`${id} · `)) ?? "";
  assert.match(row("j2"), /fix · ✔ awaiting input · 4t/, row("j2"));
  assert.doesNotMatch(row("j2"), /completed/, "a parked run is not completed");
  assert.match(row("j1"), /fix · ✔ completed · 4t/, "a completed run without a reason reads completed");
});

// --- sending a message into the running job (issue #646) -------------------------------------------------------------

const STEER_ID = "0123456789abcdef0123456789abcdef";

/** A canned plan/push pair that records what it was asked, the way createDashboardDeps' two steps answer. */
function steerDeps(snap, { refusal = null, push = null } = {}) {
  const calls = { plan: [], push: [] };
  const deps = cannedDeps({
    fetchSnapshot: async () => snap,
    planSteer: async (args) => {
      calls.plan.push(args);
      return refusal ? { refusal } : { plan: { kind: "steer", jobId: args.jobId, id: STEER_ID, mode: args.mode, text: args.text, digest: "d".repeat(64) } };
    },
    steer: async (plan) => {
      calls.push.push(plan);
      return push ?? { ok: true, jobId: plan.jobId, id: plan.id, mode: plan.mode, state: "queued" };
    },
  });
  return { deps, calls };
}

test("t on a steer-armed ACTIVE row opens the message input: keys type, Enter plans then pushes for the job captured at t, and the note names the message, never its text", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A", steer: true, steerOpen: true, inbox: [] }] };
  const { deps, calls } = steerDeps(snap);
  const doneCalls = [];
  const comp = makeDashboard({ paths: {}, done: (v) => doneCalls.push(v), tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  assert.match(stripAnsi(comp.render(120).join("\n")), /● ACTIVE gh-A running · x cancel · t steer · T follow-up/, "the armed row's hint names both keys");
  comp.handleInput("t");
  for (const ch of "quit and run lint") comp.handleInput(ch);
  await flush();
  assert.deepEqual(doneCalls, [], "q typed into the message never quits the overlay");
  assert.match(stripAnsi(comp.render(120).join("\n")), /steer gh-A: quit and run lint.*enter send/, "the footer is the input");
  comp.handleInput("\x7f");
  comp.handleInput("T");
  snap.activeJobId = "gh-B"; // a refresh retargets the row while the operator types
  comp.handleInput("\r");
  await flush();
  await flush();
  assert.deepEqual(calls.plan, [{ jobId: "gh-A", text: "quit and run linT", mode: "steer" }], "the plan is for the job the key was pressed on; T typed is text");
  assert.equal(calls.push.length, 1);
  const out = stripAnsi(comp.render(120).join("\n"));
  assert.match(out, new RegExp(`steer ${STEER_ID} queued for gh-A`));
  assert.ok(!out.includes("quit and run"), "the text is not echoed after it is sent");
  await comp.dispose();
});

test("T sends a follow-up; Esc closes the input with nothing sent; an empty message and a planner refusal are said and push nothing", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A", steer: true, steerOpen: true }] };
  const { deps, calls } = steerDeps(snap);
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  comp.handleInput("T");
  assert.match(stripAnsi(comp.render(100).join("\n")), /follow-up gh-A:/);
  comp.handleInput("x");
  comp.handleInput("\x1b");
  await flush();
  assert.deepEqual(calls.plan, [], "Esc sends nothing");
  assert.match(stripAnsi(comp.render(100).join("\n")), /q quit/, "the ordinary footer is back");
  comp.handleInput("T");
  comp.handleInput("\r");
  await flush();
  assert.match(stripAnsi(comp.render(100).join("\n")), /message not sent: it is empty/);
  comp.handleInput("T");
  for (const ch of "go on") comp.handleInput(ch);
  comp.handleInput("\r");
  await flush();
  await flush();
  assert.deepEqual(calls.plan.at(-1), { jobId: "gh-A", text: "go on", mode: "followUp" });
  assert.match(stripAnsi(comp.render(100).join("\n")), new RegExp(`follow-up ${STEER_ID} queued for gh-A`));
  await comp.dispose();
  const refused = steerDeps(snap, { refusal: "job gh-A is waiting: only a running job takes messages. Nothing was sent" });
  const c2 = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: refused.deps });
  await flush();
  c2.handleInput("t");
  c2.handleInput("a");
  c2.handleInput("\r");
  await flush();
  await flush();
  assert.equal(refused.calls.push.length, 0, "a refused plan pushes nothing");
  assert.match(stripAnsi(c2.render(140).join("\n")), /message not sent: job gh-A is waiting: only a running job takes messages/);
  await c2.dispose();
});

test("t is inert off the ACTIVE row and on a panel not wired to send; an unarmed run says why instead of opening an input", async () => {
  const unarmed = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A" }] };
  const { deps, calls } = steerDeps(unarmed);
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  assert.match(stripAnsi(comp.render(120).join("\n")), /● ACTIVE gh-A running · x cancel(?! · t)/, "no message keys on an unarmed row");
  comp.handleInput("t");
  await flush();
  assert.match(stripAnsi(comp.render(140).join("\n")), /t and T send a message only to a steer-armed run/);
  comp.handleInput("j"); // clears the note
  comp.handleInput("\x1b[B"); // down: onto the run row
  comp.handleInput("t");
  await flush();
  assert.doesNotMatch(stripAnsi(comp.render(120).join("\n")), /steer gh-A:|steer-armed/, "inert on a run row");
  assert.deepEqual(calls.plan, []);
  await comp.dispose();
  const armed = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A", steer: true, steerOpen: true }] };
  const bare = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => armed }) });
  await flush();
  bare.handleInput("t");
  assert.doesNotMatch(stripAnsi(bare.render(120).join("\n")), /steer gh-A:/, "no send seam, no input");
  await bare.dispose();
});

test("the message input and the armed row's hint fit every width, framed and plain: no line wider than the frame", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A", steer: true, steerOpen: true }] };
  const { deps } = steerDeps(snap);
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  for (const w of [24, 40, 60, 80, 100, 160]) for (const line of comp.render(w)) assert.ok(visibleLen(line) <= w, `hint row at ${w}: ${visibleLen(line)}`);
  comp.handleInput("t");
  for (const ch of "a long message that is much wider than any frame this panel will ever be drawn in, typed on and on ".repeat(3)) comp.handleInput(ch);
  for (const w of [24, 40, 60, 80, 100, 160]) {
    const lines = comp.render(w);
    for (const line of lines) assert.ok(visibleLen(line) <= w, `input at ${w}: ${visibleLen(line)} > ${w}`);
    if (w >= 60) assert.match(stripAnsi(lines.join("\n")), /steer gh-A: .*esc cancel/, `the hints survive at ${w}`);
  }
  await comp.dispose();
});

test("withAuditedWrites wraps the steer push alone: one write with kind steer, the job and the digest; the plan is never audited", async () => {
  const { withAuditedWrites } = await jiti.import(dashboardPath);
  const writes = [];
  const base = { planSteer: async () => ({ refusal: "no" }), steer: async (plan) => ({ ok: true, jobId: plan.jobId, id: plan.id, mode: plan.mode }) };
  const deps = withAuditedWrites(base, (opts, fn) => (writes.push(opts), fn()));
  assert.deepEqual(await deps.planSteer({ jobId: "j1" }), { refusal: "no" });
  assert.equal(writes.length, 0, "a plan writes no row");
  await deps.steer({ jobId: "j1", id: STEER_ID, mode: "steer", text: "SECRET-WORDS", digest: "e".repeat(64) });
  assert.deepEqual(writes.map((o) => [o.kind, o.target, o.afterDigest]), [["steer", `j1#${STEER_ID}`, "e".repeat(64)]], "the job and the message id, never the text");
  assert.ok(!JSON.stringify(writes).includes("SECRET-WORDS"));
  assert.equal(writes[0].failure({ refusal: "the run has finished and its inbox is closed. Nothing was sent" }), "the run has finished and its inbox is closed. Nothing was sent");
  assert.equal(writes[0].failure({ ok: true }), null);
  assert.equal(writes[0].failure({ invalid: "the run is gone" }), "the run is gone");
  assert.equal(writes[0].failure({ unreachable: "ECONNREFUSED" }), "Valkey could not be reached");
  assert.equal(writes[0].failure({ ok: false }), "the message was not accepted");
  assert.equal(writes[0].failure({}), "the message was not accepted", "only ok === true lands");
  assert.equal("steer" in withAuditedWrites({}, () => {}), false, "a panel without the seam gets no wrapper that would throw");
});

test("the panel's steer seam is the panel's: source panel, by panel (createDashboardDeps), so the planner's first refusal is the mode", async () => {
  const deps = createDashboardDeps({ valkeyUrl: "redis://127.0.0.1:1" }, { makeQueueFn: () => ({ name: "pi-jobs", close: async () => {} }), redisFn: () => ({ on() {}, disconnect() {} }) });
  try {
    // source and by pass their checks (a mutated source or by would be refused before the mode); nothing is read.
    assert.match((await deps.planSteer({ jobId: "j1", text: "x", mode: "sideways" })).refusal, /^the mode is not one of steer, followUp$/);
    assert.match((await deps.planSteer({ jobId: "j1", text: "  ", mode: "steer" })).refusal, /the message is empty/);
  } finally {
    await deps.dispose();
  }
});

test("the message input scrubs what it shows: a control byte in a refusal, a thrown error, the push's answer and the job id never reach the terminal; whitespace alone is empty; the left arrow edits", async () => {
  const ESC = "\x1b";
  const snap = { ...SNAPSHOT, activeJobId: `gh-${ESC}[2J`, active: [{ jobId: `gh-${ESC}[2J`, steer: true, steerOpen: true }] };
  const run = async (over, keys) => {
    const { deps, calls } = steerDeps(snap, over);
    const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: { ...deps, ...(over.deps ?? {}) } });
    await flush();
    comp.handleInput("t");
    for (const k of keys) comp.handleInput(k);
    const open = comp.render(140).join("\n");
    comp.handleInput("\r");
    await flush();
    await flush();
    const out = comp.render(140).join("\n");
    await comp.dispose();
    return { open, out, calls };
  };
  const a = await run({ refusal: `no ${ESC}[31mred${String.fromCharCode(7)}` }, ["x"]);
  assert.ok(!a.open.includes(ESC) && !a.out.includes(ESC) && !a.out.includes(String.fromCharCode(7)), "the job id in the prompt and the refusal are scrubbed");
  assert.match(a.out, /message not sent: no /);
  const b = await run({ deps: { planSteer: async () => { throw new Error(`boom${ESC}]0;title`); } } }, ["x"]);
  assert.match(b.out, /message not sent: boom/);
  assert.ok(!b.out.includes(ESC));
  const c = await run({ push: { ok: true, jobId: `gh-${ESC}[2J`, id: `${ESC}[1m`, mode: "steer", state: "queued" } }, ["x"]);
  assert.match(c.out, /steer .* queued for gh-/);
  assert.ok(!c.out.includes(ESC));
  const d = await run({ push: { refusal: `the run has finished${ESC}[0m` } }, ["x"]);
  assert.match(d.out, /message not sent: the run has finished/);
  assert.ok(!d.out.includes(ESC));
  const blank = await run({}, [" ", " ", "\t"]);
  assert.deepEqual(blank.calls.plan, [], "whitespace alone is empty: nothing planned");
  assert.match(stripAnsi(blank.out), /message not sent: it is empty/);
  const edited = await run({}, ["a", "c", "\x1b[D", "b", "\x1b[H", ">", "\x1b[F", "!", "\x1b[C"]);
  assert.equal(edited.calls.plan[0].text, ">abc!", "left, home, end and right move the cursor");
});

test("the degraded plain panel carries the open input, so a narrow terminal shows what is being typed and to whom", async () => {
  const snap = { ...SNAPSHOT, activeJobId: "gh-A", active: [{ jobId: "gh-A", steer: true, steerOpen: true }] };
  const { deps } = steerDeps(snap);
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps });
  await flush();
  comp.handleInput("T");
  for (const ch of "hi") comp.handleInput(ch);
  // The plain path clips every line to the width, so the footer's head is what shows: the input's lead, not the hints.
  const last = (w) => comp.render(w).map(stripAnsi).filter((l) => l !== "").at(-1);
  assert.equal(last(6), "follo\u2026");
  for (const line of comp.render(6)) assert.ok(visibleLen(line) <= 6);
  comp.handleInput("\x1b");
  assert.equal(last(6), "[p]au\u2026", "closed again: the key hints");
  await comp.dispose();
});

test("a completed run that lacked its flow reads so in the panel's list, in a warning's glyph, and its record's outcome stays completed (#800)", async () => {
  const lacking = { ...SNAPSHOT.runs[0], jobId: "j2", outcome: "completed", loaded: { v: 1, runner: "reported", at: "ready", cut: null, image: null, imageDigest: null, imagePi: null, pi: "1.5.0", flow: { tier: "none", package: null }, sources: [], mcp: [], tools: { active: 1, own: ["read"], job: [] }, problems: { failed: 0, dropped: 0, mcp: 0 }, leftOut: null } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [lacking, SNAPSHOT.runs[0]] }) }) });
  await flush();
  const out = stripAnsi(comp.render(120).join("\n"));
  await comp.dispose();
  assert.match(out, /⚠ completed, without its flow/);
  assert.match(out, /✔ completed/, "the run beside it reads as it did");
  assert.equal(lacking.outcome, "completed");
});

test("the panel's detail says it too, and so does the monochrome list, so neither reads such a run as plainly completed (#800)", async () => {
  const lacking = { ...SNAPSHOT.runs[0], jobId: "j2", outcome: "completed", loaded: { v: 1, runner: "reported", at: "ready", cut: null, image: null, imageDigest: null, imagePi: null, pi: "1.5.0", flow: { tier: "none", package: null }, sources: [], mcp: [], tools: { active: 1, own: ["read"], job: [] }, problems: { failed: 0, dropped: 0, mcp: 0 }, leftOut: { tools: [], packages: false, overlayExtensions: false, restricted: false } } };
  const comp = makeDashboard({ paths: {}, done() {}, tui: fakeTui(), intervalMs: 100000, deps: cannedDeps({ fetchSnapshot: async () => ({ ...SNAPSHOT, runs: [lacking, SNAPSHOT.runs[0]] }) }) });
  await flush();
  comp.handleInput("\r");
  await flush();
  const detail = stripAnsi(comp.render(120).join("\n"));
  assert.match(detail, /⚠ completed, without its flow/);
  assert.doesNotMatch(detail, /✔ completed/);
  await comp.dispose();
  // The plain twin of the list, for a panel with no width to frame to. It clips its rows far shorter than this, which is why it is read here at a width where the word shows.
  const lines = renderRunList([{ kind: "run", record: lacking }, { kind: "run", record: SNAPSHOT.runs[0] }], 0, 120);
  assert.match(lines[0], /j2 · .* · completed, without its flow · /);
  assert.doesNotMatch(lines[1], /without its flow/);
});
