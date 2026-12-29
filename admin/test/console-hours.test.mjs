/** Home > Timeline (issue #1721, the WorkRunTimelineCalm card): the chart's model, the page over a snapshot, and the read of older runs. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hoursChart, hoursOne, hoursRest, hoursWait, hoursQuery, hoursWindow, HOURS_WORDS, HOURS_WAITS_MAX } from "../src/console/panels/timeline-hours.mjs";
import { HOURS_EVERY_MAX, HOURS_ROWS_MAX, HOURS_ZOOMS, HOURS_ZOOM_WORDS, hoursModel, lanesOf } from "../src/console/hours.mjs";
import { WINDOW_KEPT_MAX, WINDOW_KEPT_MS, WINDOW_MS, WINDOW_PAGES, makeWindowReader, windowReaderOf } from "../src/console/timeline-window.mjs";
import { WAITING_CUT_TEXT } from "../src/console/panels/overview.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { PULSE_CSS } from "../src/console/pulse-css.mjs";
import { H, M, NOW, RUNS, WAITING, at, draw, row, snapshot, viewOf, waitingOf } from "./helpers/overview-snapshot.mjs";
import { HOURS_TITLES, hoursSnapshot, keptHistory, olderRuns } from "./helpers/hours-goldens.mjs";

const DAY = 24 * H;
const run = (jobId, from, to, over = {}) => ({ jobId, kind: "github", target: "acme/web#1", project: "web", host: "mini1", outcome: "completed", reason: null, startedAt: from, endedAt: to, ...over });
const model = (over = {}) => hoursModel({ now: NOW, zoom: "3h", nameOf: (i) => over.names?.[i.jobId] ?? i.jobId, ...over });
const bars = (m) => m.rows.flatMap((r) => r.lanes.flat());
/** Whether two bars of one line overlap, their titles aside. */
const overlaps = (lane) => lane.some((b, i) => lane.some((o, k) => k > i && Number(b.x) < Number(o.end) && Number(o.x) < Number(b.end)));

/** The last plain rule of a class that sets its fill, as the browser reads a list of rules of one weight. */
const fillOf = (cls) => [...PULSE_CSS.matchAll(/^([^{}\n]+) \{([^}]*)\}/gm)].filter(([, on, body]) => /(?:^|;)\s*fill:/.test(body) && on.split(",").some((one) => cls.includes(one.trim()))).at(-1)[2].match(/fill: var\(--([a-z0-9-]+)\)/)[1];
test("a title inside a solid bar has the text colour of that bar, which console-contrast.test.mjs holds at 4.5:1 in both themes", () => {
  for (const kind of ["run", "you", "bad", "held"]) assert.equal(fillOf([".hrl-in", `.hrl-in--${kind}`]), `on-${fillOf([".hrl-b", `.hrl-b--${kind}`])}`, kind);
  const plain = [...PULSE_CSS.matchAll(/^([^{}\n]*\.hrl-(?:in|b)(?![\w]*[a-z])[^{}\n]*) \{([^}]*)\}/gm)].filter(([, , body]) => /(?:^|;)\s*fill:/.test(body)).flatMap(([, on]) => on.split(",").map((one) => one.trim()));
  assert.deepEqual(plain.filter((one) => /\.hrl-(?:in|b)(?:--\w+)?/.test(one) && !/^\.hrl-(?:in|b)(?:--\w+)?$/.test(one)), [], "no heavier rule sets a fill of these after all");
});

// ---- the chart's model -------------------------------------------------------------------------------------------------

test("each length has its own window, with now where the card has it, and every one has a word for its button", () => {
  assert.deepEqual(Object.keys(HOURS_ZOOMS), ["1h", "3h", "24h", "7d"]);
  assert.deepEqual(Object.keys(HOURS_ZOOM_WORDS), Object.keys(HOURS_ZOOMS));
  for (const [zoom, z] of Object.entries(HOURS_ZOOMS)) {
    const m = model({ zoom });
    assert.deepEqual([m.start, m.end, m.current], [NOW - z.pastMs, NOW + z.futureMs, true], zoom);
  }
  assert.throws(() => model({ zoom: "2h" }), RangeError);
  assert.throws(() => model({ now: Number.NaN }), TypeError);
});

test("no two bars of one line overlap, whatever ran, and what has no line is counted", () => {
  const runs = Array.from({ length: 40 }, (_, i) => run(`gh-${i}`, NOW - 170 * M + (i % 20) * 8 * M, NOW - 170 * M + (i % 20) * 8 * M + 15 * M));
  const m = model({ runs });
  assert.equal(m.rows.length, 1);
  const [web] = m.rows;
  assert.ok(web.lanes.length <= lanesOf(1), "never more lines than a row may have");
  for (const lane of web.lanes) assert.equal(overlaps(lane), false);
  assert.equal(web.lanes.flat().length + web.more, 40, "each run is drawn or counted");
  assert.ok(web.more > 0);
});

test("a run at work, one that waits for a person and one in line say their title; what a person acts on keeps its line when a row is full", () => {
  const runs = Array.from({ length: 40 }, (_, i) => run(`gh-${i}`, NOW - 170 * M + (i % 20) * 8 * M, NOW - 170 * M + (i % 20) * 8 * M + 15 * M));
  const names = { "gh-now": "Date format for exports", "gh-you": "Export limit" };
  const m = model({ runs, names, active: [{ jobId: "gh-now", startedAt: NOW - 20 * M, project: "web", host: "mini1", target: "acme/web#2" }], parked: [{ jobId: "gh-you", target: "acme/web#3", project: "web", parkedAt: NOW - 40 * M, answered: false }] });
  const drawn = new Map(bars(m).map((b) => [b.item.jobId, b]));
  for (const id of ["gh-now", "gh-you"]) assert.equal(drawn.get(id)?.label?.text, names[id], id);
  assert.equal(bars(m).length + m.rows[0].more, 42);
});

test("each run on its own line: one bar a line, up to its bound, and the rest counted", () => {
  const runs = Array.from({ length: HOURS_EVERY_MAX + 9 }, (_, i) => run(`gh-${i}`, NOW - 170 * M + i * M, NOW - 160 * M + i * M));
  const [web] = model({ runs, project: "web", every: true }).rows;
  assert.equal(web.lanes.length, HOURS_EVERY_MAX);
  assert.ok(web.lanes[0].length >= 1 && web.lanes.flat().length + web.more === runs.length);
});

test("past the rows the chart draws, the others are counted, and every project still has its number", () => {
  const n = HOURS_ROWS_MAX + 5;
  const runs = Array.from({ length: n }, (_, i) => run(`gh-${i}`, NOW - 60 * M, NOW - 30 * M, { project: `p${String(i).padStart(2, "0")}` }));
  const m = model({ runs });
  assert.deepEqual([m.rows.length, m.rowsMore, m.counts.size, m.total], [HOURS_ROWS_MAX, 5, n, n]);
});

test("past the rows the chart draws, the project that needs a person keeps its row whatever its name, and the rows stay in the order of their names (#1721)", () => {
  const runs = Array.from({ length: HOURS_ROWS_MAX + 5 }, (_, i) => run(`gh-${i}`, NOW - 60 * M, NOW - 30 * M, { project: `p${String(i).padStart(2, "0")}` }));
  const m = model({ runs, parked: [{ jobId: "gh-you", target: "acme/z#3", project: "zz-last", parkedAt: NOW - 40 * M, answered: false }] });
  const names = m.rows.map((r) => r.label);
  assert.ok(names.includes("zz-last"), names.join(" "));
  assert.deepEqual([names, m.rows.length, m.rowsMore], [[...names].sort(), HOURS_ROWS_MAX, 6]);
});

test("a job in line that is due after the right edge is in line now: it is counted and drawn at that edge, and never makes the page say that nothing is (#1721)", () => {
  const late = row({ jobId: "gh-late", bucket: "check", why: "wait-after", known: true, project: "web", untilAt: NOW + 20 * H, dueAt: NOW + 20 * H, queuedAt: NOW - H });
  const m = model({ waiting: waitingOf([late]) });
  assert.deepEqual([m.total, m.counts.get("web"), bars(m).map((b) => b.item.jobId)], [1, 1, ["gh-late"]]);
  assert.ok(bars(m).every((b) => Number(b.x) >= 0 && Number(b.end) <= 100), "inside the chart");
  const alone = snapshot({ active: [], hostBudgets: [], parked: [], runsDay: { runs: [], floor: false, partial: false }, waiting: waitingOf([late]) });
  assert.ok(!draw(hoursChart, alone).includes(HOURS_WORDS.quiet));
  assert.equal(model({ anchor: NOW - 2 * DAY, waiting: waitingOf([late]) }).total, 0, "and hours that are over have none");
});

test("a window that ended before now has nothing live in it: no job at work, none in line, and no line for now", () => {
  const m = model({ anchor: NOW - 2 * DAY, runs: [run("gh-old", NOW - 2 * DAY - H, NOW - 2 * DAY - 30 * M)], active: [{ jobId: "gh-now", startedAt: NOW - M, project: "web" }], waiting: waitingOf([WAITING[0]]) });
  assert.equal(m.current, false);
  assert.deepEqual(bars(m).map((b) => b.item.jobId), ["gh-old"]);
});

// ---- the page ----------------------------------------------------------------------------------------------------------

const titled = (snap, { role = "operator", ...rest } = {}) => { const v = viewOf(snap, { role, ...rest }); return { ...v, page: "timeline", data: { ...v.data, ...(role === "operator" ? { workTitles: { titles: HOURS_TITLES } } : {}) } }; };

test("the head: rows and length as links that keep the rest of the query, and the runs as a list, of the project alone where one is chosen", () => {
  const out = draw(hoursChart, snapshot());
  assert.match(out, new RegExp(`<h2>${HOURS_WORDS.chart}</h2>`));
  assert.match(out, /<a class="link" href="\/runs">Runs as a list<\/a>/);
  assert.match(out, /aria-label="A line for each"><a href="\/timeline" aria-current="page">Project<\/a><a href="\/timeline\?rows=host">Machine<\/a>/);
  assert.match(out, /aria-label="How long"><a href="\/timeline\?zoom=1h">1h<\/a><a href="\/timeline\?zoom=3h">3h<\/a><a href="\/timeline" aria-current="page">24h<\/a><a href="\/timeline\?zoom=7d">7 days<\/a>/);
  const host = draw(hoursChart, snapshot(), { query: { rows: "host", zoom: "3h", project: "web" } });
  assert.match(host, /href="\/runs\?project=web">Runs as a list</);
  assert.match(host, /<a href="\/timeline\?zoom=3h&amp;project=web">Project<\/a><a href="\/timeline\?rows=host&amp;zoom=3h&amp;project=web" aria-current="page">Machine<\/a>/);
  // The default asked for by name is the bare address, so one window has one address.
  assert.match(draw(hoursChart, snapshot(), { query: { zoom: "24h" } }), /<a href="\/timeline" aria-current="page">24h<\/a>/);
  // A value the page's parser would refuse never reaches the chart.
  assert.deepEqual(hoursQuery({ query: { rows: "<x>", zoom: "9y", project: "NOT A PROJECT", run: "<x>", every: true } }), { rows: "project", zoom: "24h", project: null, anchor: null, run: null, every: false });
});

test("a title is an operator's: whoever looks along reads every bar by its task's number, in the chart, the picked bar and the waits", () => {
  const query = { zoom: "3h", run: "gh-w9" };
  const all = (role) => [hoursChart, hoursOne, hoursWait, hoursRest].map((render) => String(render(titled(hoursSnapshot(), { role, query })))).join("");
  const operator = all("operator");
  assert.ok(operator.includes("Date format for exports") && operator.includes("Rate limit docs page"));
  // The titles are handed over by mistake here too, and still none is drawn.
  const v = titled(hoursSnapshot(), { role: "viewer", query });
  const viewer = [hoursChart, hoursOne, hoursWait, hoursRest].map((render) => String(render({ ...v, data: { ...v.data, workTitles: { titles: HOURS_TITLES } } }))).join("") + all("viewer");
  for (const title of Object.values(HOURS_TITLES)) assert.ok(!viewer.includes(title), title);
  assert.ok(viewer.includes("web#412") && viewer.includes("needs a person"));
});

test("the picked bar opens under the chart with its task and its run; one that is not in these hours says so, and none picked draws nothing", () => {
  const one = (run) => String(hoursOne(titled(hoursSnapshot(), { query: { zoom: "3h", ...(run ? { run } : {}) } })));
  assert.equal(one(null), "");
  const at = one("gh-w9");
  assert.match(at, /<h2>Date format for exports<\/h2>/);
  assert.match(at, /href="\/tasks\/github%3Aacme%2Fweb%23412"/);
  assert.match(at, /href="\/run\?id=gh-w9"/);
  assert.match(at, /at work for .*, on mini1/s);
  const gone = one("gh-nowhere");
  assert.ok(gone.includes(HOURS_WORDS.gone) && !gone.includes("Open the task"));
  assert.match(String(hoursChart(titled(hoursSnapshot(), { query: { zoom: "3h", run: "gh-w9" } }))), /hrl-b--on/);
});

test("why the next ones wait: the first few in the worker's words, the run it waits for by its title, and all of them on In line", () => {
  const out = String(hoursWait(titled(hoursSnapshot(), { query: { zoom: "3h" } })));
  assert.match(out, /Export limit/, "the job it waits for, by its task's title");
  assert.ok(!out.includes("in line</a>"), "all four are here");
  const many = String(hoursWait(titled(hoursSnapshot({ waiting: waitingOf(Array.from({ length: 9 }, (_, i) => row({ jobId: `gh-m${i}`, project: "web", bucket: "slot", why: "host-slot", known: true, host: "mini1" }))) }))));
  assert.equal((many.match(/<li/g) ?? []).length, HOURS_WAITS_MAX);
  assert.match(many, /href="\/fleet\/jobs[^"]*">All 9 in line</);
  assert.equal(String(hoursWait(titled(hoursSnapshot({ waiting: waitingOf([]) })))), "");
});

test("no hold's label and no wait check's profile stands on the page, for anyone", () => {
  const held = row({ jobId: "gh-h1", bucket: "check", why: "wait-after", known: true, project: "web", trigger: 2, untilAt: NOW + H, dueAt: NOW + H, held: { since: NOW - M, label: "after x + secret-profile-label", checks: 2, after: null, answers: [{ profile: "secret-profile-name", answer: "hold", at: NOW - M }] } });
  for (const role of ["viewer", "operator"]) {
    const out = [hoursChart, hoursWait, hoursRest].map((render) => draw(render, snapshot({ waiting: waitingOf([held]) }), { role })).join("");
    assert.ok(out.includes("gh-h1"), `${role}: the held job is drawn`);
    assert.ok(!out.includes("secret-profile"), role);
  }
});

test("a reason this console has no words for is said as recorded, never as no reason", () => {
  for (const role of ["operator", "viewer"]) {
    const out = draw(hoursWait, snapshot({ waiting: waitingOf([WAITING.find((r) => r.jobId === "gh-ee05")]) }), { role });
    assert.ok(out.includes("brand-new-why"), role);
  }
});

test("each read that failed or was cut is said, and nothing here is only said over reads made whole", () => {
  const whole = { active: [], hostBudgets: [], parked: [], runsDay: { runs: [], floor: false, partial: false }, waiting: waitingOf([]) };
  assert.ok(draw(hoursChart, snapshot(whole)).includes(HOURS_WORDS.quiet));
  const cases = [
    [{ runsDay: null }, "The run history could not be read, so only what runs and waits is drawn."],
    [{ runsDay: { runs: [], floor: false, partial: true } }, "Some run records could not be read, so runs in this window may be missing."],
    [{ runsDay: { runs: [], floor: true, partial: false } }, "Only the newest runs are read, so older runs in this window may be missing."],
    [{ waiting: { unreachable: true } }, "The waiting jobs could not be read."],
    [{ waiting: undefined }, "The waiting jobs could not be read."],
    [{ waiting: waitingOf([], { truncated: true, queuesCut: 3 }) }, WAITING_CUT_TEXT],
    [{ activeUnreachable: true }, "The running jobs could not be read, so runs under way may be missing."],
    [{ parkedUnreachable: "timeout" }, HOURS_WORDS.parked],
  ];
  for (const [over, said] of cases) {
    for (const role of ["operator", "viewer"]) {
      const out = draw(hoursChart, snapshot({ ...whole, ...over }), { role });
      assert.ok(out.includes(said) && !out.includes(HOURS_WORDS.quiet), `${JSON.stringify(over)}, ${role}`);
    }
  }
  assert.ok(draw(hoursChart, snapshot({ runsDay: { runs: RUNS, floor: false, partial: true } })).includes("Some run records could not be read"), "beside what was drawn, too");
});

test("seven days: what the older runs' read said is said, and a read nobody made is a failed one", () => {
  const out = (hoursWindowRead) => { const v = viewOf(hoursSnapshot(), { query: { zoom: "7d" } }); return String(hoursChart({ ...v, data: { ...v.data, ...(hoursWindowRead === undefined ? {} : { hoursWindow: hoursWindowRead }) } })); };
  assert.ok(out(undefined).includes(HOURS_WORDS.unread));
  assert.ok(out({ unread: true }).includes(HOURS_WORDS.unread));
  assert.ok(out({ runs: [], partial: true, capped: false }).includes(HOURS_WORDS.partial));
  assert.ok(out({ runs: [], partial: false, capped: true }).includes(HOURS_WORDS.capped));
  const fine = out({ runs: olderRuns(12), partial: false, capped: false });
  for (const word of ["unread", "partial", "capped"]) assert.ok(!fine.includes(HOURS_WORDS[word]), word);
});

test("what the page says it could not read, the live pill says too, and hours that are over lack nothing that is only drawn beside now (#1721)", () => {
  const marked = (over, role = "operator") => dataUnread({ page: "timeline", snapshot: hoursSnapshot(), ...over }, "timeline", role);
  const says = (over, words, role = "operator", query = { zoom: "7d" }) => { const v = viewOf(hoursSnapshot(), { query, role }); return String(hoursChart({ ...v, data: { ...v.data, ...over } })).includes(words); };
  assert.equal(marked({}), false);
  const read = { runs: [], partial: false, capped: false };
  for (const [over, words] of [[{ hoursWindow: { ...read, capped: true } }, HOURS_WORDS.capped], [{ hoursWindow: { ...read, partial: true } }, HOURS_WORDS.partial], [{ hoursWindow: { unread: true } }, HOURS_WORDS.unread]]) assert.deepEqual([marked(over), says(over, words)], [true, true], words);
  // The titles are an operator's: nobody else is told that they were not read.
  const untitled = { workTitles: { unreachable: true } };
  assert.deepEqual(["operator", "viewer"].map((role) => [marked(untitled, role), says(untitled, HOURS_WORDS.titles, role)]), [[true, true], [false, false]]);
  // Beside now each of these is drawn, so it is said; three days ago none is.
  for (const part of [{ activeUnreachable: true }, { parkedUnreachable: "timeout" }, { waiting: { unreachable: true } }]) {
    assert.deepEqual([marked({ snapshot: hoursSnapshot(part) }), marked({ snapshot: hoursSnapshot(part), hoursPast: true })], [true, false], Object.keys(part)[0]);
    const past = viewOf(hoursSnapshot(part), { query: { zoom: "24h", anchor: NOW - 3 * DAY } });
    assert.ok(!/(?:running|waiting) jobs could not|waits for a person could not/.test(String(hoursChart({ ...past, data: { ...past.data, hoursWindow: read } }))), Object.keys(part)[0]);
  }
});

test("a park older than the day takes its project from its record", () => {
  const old = snapshot({ runsDay: { runs: [], floor: false, partial: false }, runs: [{ jobId: "gh-old", project: "legacy", outcome: "completed", reason: "awaiting-input", endedAt: new Date(NOW - 30 * H).toISOString() }], parked: [{ target: "acme/api#1", kind: "github", jobId: "gh-old", parkedAt: NOW - 30 * H, answered: false, answering: false }], active: [], hostBudgets: [], waiting: waitingOf([]) });
  assert.match(draw(hoursChart, old), /<span class="ptag"[^>]*>legacy<\/span>/);
});

test("one project alone: every project with its count, however many there are, and a time of a person's own with the browser of all runs", () => {
  const runs = Array.from({ length: 30 }, (_, i) => ({ ...RUNS[0], jobId: `gh-p${i}`, project: `p${String(i).padStart(2, "0")}` }));
  const out = draw(hoursRest, snapshot({ runsDay: { runs, floor: false, partial: false }, runs: [], active: [], hostBudgets: [], waiting: waitingOf([]), parked: [] }));
  assert.equal((out.match(/<a href="\/timeline\?project=p\d\d"><span class="ptag"/g) ?? []).length, 30);
  assert.match(out, /aria-current="page">All<b>30<\/b><\/a>/);
  assert.match(out, /id="hr-own"/);
  assert.match(out, /data-timeline-fallback/);
});

// ---- the read of older runs --------------------------------------------------------------------------------------------

test("the window the snapshot's day holds is read from it alone; seven days and a time before it are not", () => {
  assert.equal(hoursWindow({ zoom: "24h", anchor: null }, NOW).held, true);
  assert.equal(hoursWindow({ zoom: "7d", anchor: null }, NOW).held, false);
  assert.equal(hoursWindow({ zoom: "3h", anchor: NOW - 23 * H }, NOW).held, false);
  assert.deepEqual(hoursWindow({ zoom: "7d", anchor: null }, NOW), { start: NOW - 7 * DAY, end: NOW, held: false });
});

test("older runs are read page after page until the window is whole, once for everyone who asks in the time it is kept", async () => {
  const fleet = keptHistory(olderRuns(250, 7)), pages = [];
  let now = NOW;
  const historyPage = fleet.historyPage;
  fleet.historyPage = async (o) => { pages.push(o); return historyPage(o); };
  const read = makeWindowReader({ fleet, now: () => now, clock: () => 0 });
  const [a, b] = await Promise.all([read({ start: NOW - 7 * DAY, end: NOW }), read({ start: NOW - 7 * DAY, end: NOW })]);
  assert.equal(a, b);
  assert.deepEqual([a.runs.length, a.partial, a.capped], [250, false, false]);
  const first = pages.length;
  await read({ start: NOW - 7 * DAY, end: NOW });
  assert.equal(pages.length, first, "kept");
  now += WINDOW_KEPT_MS;
  await read({ start: NOW - 7 * DAY, end: NOW });
  assert.ok(pages.length > first, "and read again once that is over");
});

test("a window cut by its pages or its time says so, a machine that did not answer says so, and a read that failed is no empty window and is not kept", async () => {
  const many = keptHistory(olderRuns(WINDOW_PAGES * 100 + 150, 7));
  const cut = await makeWindowReader({ fleet: many, now: () => NOW, clock: () => 0 })({ start: NOW - 7 * DAY, end: NOW });
  assert.equal(cut.capped, true);
  assert.ok(cut.runs.length <= (WINDOW_PAGES + 1) * 100, "a first page, and the bound beside it");
  let t = 0;
  const slow = await makeWindowReader({ fleet: many, now: () => NOW, clock: () => (t += WINDOW_MS / 2 + 1) })({ start: NOW - 7 * DAY, end: NOW });
  assert.equal(slow.capped, true, "its time was over");
  const partial = await makeWindowReader({ fleet: keptHistory(olderRuns(9, 7), { partial: true }), now: () => NOW, clock: () => 0 })({ start: NOW - 7 * DAY, end: NOW });
  assert.equal(partial.partial, true);
  const lost = keptHistory([], { fail: true }), sources = lost.historySources;
  let asked = 0;
  lost.historySources = async () => { asked += 1; return sources(); };
  const read = makeWindowReader({ fleet: lost, now: () => NOW, clock: () => 0 });
  assert.deepEqual(await read({ start: NOW - 7 * DAY, end: NOW }), { unread: true });
  await read({ start: NOW - 7 * DAY, end: NOW });
  assert.equal(asked, 2, "asked again, not answered from what failed");
});

/**
 * A fleet of machines, each with its runs in pages of a hundred, and the mirror (`mirror`: whose runs it holds) as `read-model.mjs` answers
 * it: newest first, the runs of `excludeHosts` left out, and `partial` as soon as it has a run of another in these days. `asked` holds who was asked, in turn;
 * `silent` machines answer only when `wake` is called, `dead` ones that they are not there.
 */
const machines = (runsOf, { dead = [], silent = [], mirror = [], self = null } = {}) => {
  const asked = [], token = (n) => n.toString(16).padStart(32, "0");
  let wake; const woken = new Promise((resolve) => { wake = resolve; });
  const copy = mirror.flatMap((host) => (runsOf[host] ?? []).map((r) => ({ ...r, host }))).sort((x, y) => y.endedAt - x.endedAt);
  const inside = (r, q) => r.startedAt < q.end && r.endedAt >= q.start;
  return { asked, wake, historySources: async () => ({ hosts: Object.keys(runsOf).filter((h) => h !== self), self, partial: false }), historyPage: async ({ query, cursor, host, excludeHosts }) => {
    asked.push(host);
    if (host === "@mirror") {
      const at = cursor === null ? 0 : Number.parseInt(cursor.slice(16), 16), raw = copy.slice(at, at + 100), rows = raw.filter((r) => !excludeHosts.includes(r.host));
      return { runs: rows.filter((r) => inside(r, query)), next: raw.length === 100 ? raw.at(-1).endedAt.toString(16).padStart(16, "0") + (at + 100).toString(16).padStart(16, "0") : null, partial: rows.some((r) => inside(r, query)) };
    }
    if (silent.includes(host)) await woken;
    if (dead.includes(host) || silent.includes(host)) return { error: "host-unavailable" };
    const name = host ?? self, all = (runsOf[name] ?? []).filter((r) => inside(r, query)), from = cursor === null ? 0 : Number.parseInt(cursor, 16);
    return { runs: all.slice(from, from + 100).map((r) => ({ ...r, host: name })), next: from + 100 < all.length ? token(from + 100) : null, partial: false };
  } };
};
const week = { start: NOW - 7 * DAY, end: NOW };
const readOf = (fleet, clock = () => 0) => makeWindowReader({ fleet, now: () => NOW, clock })(week);

test("many machines with a few runs each are read whole: a machine costs no other its page, and nothing says that more ran (#1721)", async () => {
  const names = Array.from({ length: WINDOW_PAGES + 10 }, (_, i) => `mini${i}`), fleet = machines(Object.fromEntries(names.map((n) => [n, olderRuns(5, 7)])));
  const got = await readOf(fleet);
  assert.deepEqual([got.runs.length, got.capped, got.partial], [names.length * 5, false, false]);
  assert.equal(fleet.asked.filter((h) => h === "mini0").length, 1, "seven days are one question to a machine, not two");
});

test("a machine that ran thousands leaves no other out: each is read before any is asked again, and what is cut is said without naming days (#1721)", async () => {
  const fleet = machines({ busy: olderRuns(WINDOW_PAGES * 100 + 450, 7), calm: olderRuns(5, 7) }), got = await readOf(fleet);
  assert.equal(got.capped, true);
  assert.equal(got.runs.filter((r) => r.host === "calm").length, 5);
  assert.ok(fleet.asked.indexOf("calm") < fleet.asked.lastIndexOf("busy"));
  assert.ok(!/oldest/.test(HOURS_WORDS.capped));
});

test("a machine that does not answer, and one the time ran out for before it was asked, are said as not read (#1721)", async () => {
  const dead = await readOf(machines({ here: olderRuns(5, 7), gone: olderRuns(5, 7) }, { dead: ["gone"] }));
  assert.deepEqual([dead.runs.length, dead.partial, dead.capped], [5, true, false]);
  let t = 0;
  const names = Array.from({ length: 20 }, (_, i) => `mini${i}`);
  const slow = await readOf(machines(Object.fromEntries(names.map((n) => [n, olderRuns(5, 7)]))), () => (t += WINDOW_MS * 0.6));
  assert.deepEqual([slow.partial, slow.runs.length < 100], [true, true]);
});

test("seven days up to now are one question to a machine on a clock that goes on, too, and days longer than one question takes leave no machine out (#1721)", async () => {
  const names = Array.from({ length: WINDOW_PAGES + 5 }, (_, i) => `mini${i}`), fleet = () => machines(Object.fromEntries(names.map((n) => [n, olderRuns(2, 7)])));
  let at = NOW;
  const live = fleet(), got = await makeWindowReader({ fleet: live, now: () => (at += 3), clock: () => 0 })(week);
  assert.deepEqual([live.asked.filter((h) => h === "mini0").length, got.capped, got.partial], [1, false, false]);
  const wide = await makeWindowReader({ fleet: fleet(), now: () => NOW, clock: () => 0 })({ start: NOW - 9 * DAY, end: NOW });
  assert.deepEqual([wide.runs.length, wide.capped], [names.length * 2, false]);
});

test("the mirror fills in for a machine that did not answer or is gone, and for no other: it comes last, takes no page from a machine, and marks nothing where all of them answered (#1721)", async () => {
  // All of it was read from the machines, however much of it the mirror has too, and also where one of them ran nothing in these days.
  const busy = { a: olderRuns(600, 7), b: olderRuns(600, 7) }, both = machines(busy, { mirror: ["a", "b"] }), whole = await readOf(both);
  assert.deepEqual([whole.runs.length, whole.capped, whole.partial], [1200, false, false]);
  assert.equal(both.asked.indexOf("@mirror"), both.asked.length - both.asked.filter((h) => h === "@mirror").length, "last");
  const recent = [run("gh-r1", NOW - 5 * H, NOW - 4 * H)], past = { start: NOW - 3 * DAY, end: NOW - 2 * DAY };
  for (const self of [null, "a"]) {
    const idle = await makeWindowReader({ fleet: machines({ a: recent, b: recent }, { mirror: ["a", "b"], self }), now: () => NOW, clock: () => 0 })(past);
    assert.deepEqual([idle.runs.length, idle.partial], [0, false], "it answered: it ran nothing");
  }
  const dead = await readOf(machines({ a: olderRuns(5, 7), b: olderRuns(5, 7) }, { dead: ["b"], mirror: ["a", "b"] }));
  assert.deepEqual([dead.runs.length, dead.runs.filter((r) => r.host === "b").length, dead.partial], [10, 5, true]);
});

test("a machine that is silent holds up neither the others nor the mirror, which has its runs (#1721)", async () => {
  const names = Array.from({ length: 20 }, (_, i) => `mini${i}`), fleet = machines({ slow: olderRuns(5, 7), ...Object.fromEntries(names.map((n) => [n, olderRuns(5, 7)])) }, { silent: ["slow"], mirror: ["slow"] });
  let t = 0;
  const reading = readOf(fleet, () => t);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(names.filter((n) => !fleet.asked.includes(n)), [], "every other machine was asked beside it");
  t = WINDOW_MS + 2_000;
  fleet.wake();
  const got = await reading;
  assert.deepEqual([got.runs.length, got.partial, got.capped], [105, true, false]);
});

test("a machine whose read breaks is one that did not answer: the others are drawn, and it is said (#1721)", async () => {
  const fleet = machines({ a: olderRuns(5, 7), b: olderRuns(5, 7) }), page = fleet.historyPage;
  fleet.historyPage = async (o) => { if (o.host === "b") throw new Error("the connection closed"); return page(o); };
  const got = await readOf(fleet);
  assert.deepEqual([got.unread, got.runs.length, got.partial], [undefined, 5, true]);
  // One that answers with nothing at all, and one that breaks after its first page, whose rest the mirror has.
  fleet.historyPage = async (o) => (o.host === "b" ? null : page(o));
  assert.deepEqual([(await readOf(fleet)).runs.length, (await readOf(fleet)).partial], [5, true]);
  const half = machines({ a: olderRuns(250, 7), b: olderRuns(5, 7) }, { mirror: ["a", "b"] }), whole = half.historyPage;
  half.historyPage = async (o) => (o.host === "a" && o.cursor !== null ? { error: "host-unavailable" } : whole(o));
  const rest = await readOf(half);
  assert.deepEqual([rest.runs.length, rest.partial], [255, true]);
});

test("the mirror is read no further back than the days that are drawn (#1721)", async () => {
  const fleet = machines({ gone: olderRuns(900, 60) }, { dead: ["gone"], mirror: ["gone"] });
  await readOf(fleet);
  const inside = olderRuns(900, 60).filter((r) => r.endedAt >= NOW - 7 * DAY).length;
  assert.equal(fleet.asked.filter((h) => h === "@mirror").length, Math.floor(inside / 100) + 1);
});

test("Open run names the machine that keeps an older run, and nothing for this one's own or for a job at work (#1721)", () => {
  const old = { ...olderRuns(1, 7)[0], host: "mini9" };
  const link = (over, id, host = "mini9") => { const v = viewOf(hoursSnapshot({ doctorSelf: "mini1", ...over }), { query: { zoom: "7d", run: id } }); return String(hoursOne({ ...v, data: { ...v.data, hoursWindow: { runs: [{ ...old, host }], partial: false, capped: false } } })); };
  assert.match(link({}, old.jobId), new RegExp(`/run\\?id=${old.jobId}&(?:amp;)?historyHost=mini9"`));
  assert.ok(!link({}, old.jobId, "mini1").includes("historyHost"));
  assert.ok(!link({}, "gh-w9").includes("historyHost"));
});

test("no more windows are kept than the bound, and a fleet without a history has no reader", async () => {
  let asked = 0;
  const fleet = keptHistory([]), historyPage = fleet.historyPage;
  fleet.historyPage = async (o) => { asked += 1; return historyPage(o); };
  const read = makeWindowReader({ fleet, now: () => NOW, clock: () => 0 });
  for (let i = 0; i <= WINDOW_KEPT_MAX; i += 1) await read({ start: NOW - (i + 2) * DAY, end: NOW - (i + 1) * DAY });
  const before = asked;
  await read({ start: NOW - 2 * DAY, end: NOW - DAY });
  assert.ok(asked > before, "the oldest was let go");
  assert.equal(windowReaderOf({}, () => NOW), null);
  assert.equal(windowReaderOf(fleet, () => NOW), windowReaderOf(fleet, () => NOW), "one reader a fleet");
});
