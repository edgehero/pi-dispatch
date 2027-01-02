import assert from "node:assert/strict";
import { test } from "node:test";
import { lifecycleLineOf } from "../../worker/src/lifecycle-feed.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { RESIDENT_READS_HOUR_MAX } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_READ_REFUSALS } from "../../worker/src/resident-forge-read.mjs";
import { loadPageData, pagePanels, renderPage } from "../src/console/pages.mjs";
import { residentAuditUnread } from "../src/console/panels/common.mjs";
import { historyLog, historyStarts, historyWeek, messagesNot, messagesOthers, messagesRead, messagesTalk, residentAsk, residentFlow, residentFlowEnds, residentGetsLines, residentHeadline, residentMessagesNewest, residentPageCalm, residentRest, residentWeekCard, weekPaid } from "../src/console/panels/resident-calm.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { messagesPageDeps } from "./helpers/residents-goldens.mjs";
import { seededThread } from "./helpers/resident-messages-seed.mjs";

// Issue #1712: the lines and drawings an always-on automation's pages open with. What stands whole behind them has its own tests
// (console-residents, console-resident-page, console-resident-messages); these hold what the new parts say, and to whom.

const textOf = (markup) => String(markup).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const at = (ms) => new Date(ms).toISOString();
const MIN = 60_000;
const DAY = 24 * 60 * MIN;

/** The page's view over the fixture's pair with messages, loaded as the page loads it, for `role`. */
async function viewFor(page = "resident", role = "operator", change = null) {
  const { deps, query } = await messagesPageDeps({ thread: async (name) => seededThread(name), page });
  const data = await loadPageData(page, query, deps, { role });
  const view = { role, now: NOW, query, session: { name: role === "operator" ? "ops" : "watcher", role }, data, readOnly: false };
  return change === null ? view : change(view);
}
const panelsOf = async (page, view) => pagePanels(page, { ...view, theme: null, maxStreams: 4 });
const rowOf = (view) => view.data.snapshot.residents.rows.find((r) => r.name === "triage");
/** The view with its own row changed. */
const withRow = (view, over) => ({ ...view, data: { ...view.data, snapshot: { ...view.data.snapshot, residents: { ...view.data.snapshot.residents, rows: view.data.snapshot.residents.rows.map((r) => (r.name === "triage" ? { ...r, ...over } : r)) } } } });
/** A line of its feed as the worker writes it. */
const ended = (ms, jobId) => lifecycleLineOf({ v: 1, ts: at(ms), event: "ended", writer: "worker", host: "build3", jobId });
/** The view of a console on another machine: its audit is the copy, with `machines` as the read of them answered. */
const withCopy = (view, rows, machines) => ({ ...view, data: { ...view.data, residentLocal: { ...view.data.residentLocal, audit: null, feed: null }, residentAudit: { rows: rows.map((row) => ({ machine: "build3", row })), machines } } });
const withResidents = (view, over) => ({ ...view, data: { ...view.data, snapshot: { ...view.data.snapshot, residents: { ...view.data.snapshot.residents, ...over } } } });
/** The view with its worker's records as given: `rows` of its audit and `lines` of its feed. */
const withRecords = (view, rows, lines) => ({ ...view, data: { ...view.data, residentAudit: null, residentLocal: { ...view.data.residentLocal, audit: rows === null ? null : { rows }, feed: lines === null ? null : { lines } } } });

test("#1712 What it does counts its worker's records of today, and leads from each end to what it counts", async () => {
  const view = withRecords(await viewFor(), [
    { at: at(NOW - MIN), event: "message-delivered" }, { at: at(NOW - 2 * MIN), event: "message-delivered" }, { at: at(NOW - 3 * MIN), event: "message-sent", peer: "labeler" }, { at: at(NOW - 2 * DAY), event: "message-delivered" },
  ], [ended(NOW - MIN, "a")]);
  const { hears, sets } = residentFlowEnds(view);
  const messages = hears.find((x) => x.title === "messages");
  assert.equal(messages.n, 2, "those of yesterday are not counted");
  assert.match(messages.small, /people.*labeler/);
  assert.equal(hears.find((x) => /ended/.test(x.title)).n, 1);
  assert.equal(sets.find((x) => x.title === "to labeler").n, 1);
  const you = sets.find((x) => x.kind === "you");
  assert.equal(you.href, "#p-wrsc-ask", "what it asks leads to the question");
  for (const end of [...hears, ...sets]) assert.ok(String(residentFlow(view)).includes(`href="${end.href}"`), end.title);
});

test("#1712 a count that was not read is a question mark with its reason, never a 0", async () => {
  const view = withRecords(await viewFor(), null, null);
  const { hears, sets } = residentFlowEnds(view);
  assert.ok(hears.length > 0);
  for (const end of hears) assert.equal(end.n, null, end.title);
  assert.equal(sets.find((x) => x.title === "to labeler").n, null);
  const drawn = textOf(residentFlow(view));
  assert.match(drawn, /Its worker's record of today could not be read here, so its counts are not known\./);
  assert.match(drawn, /\? not known/);
  assert.doesNotMatch(drawn.replace(/api#\d+/g, ""), /(?:^| )0 (?:messages|runs)/);
  const unasked = residentFlowEnds({ ...view, data: { ...view.data, residentLiving: { ...view.data.residentLiving, questionsUnread: true } } }).sets.find((x) => x.kind === "you");
  assert.deepEqual([unasked.n, unasked.small], [null, "whether it asks was not read"]);
  // Read, and nothing in it: that is a 0, and nothing says that a read failed.
  const quiet = withRecords(await viewFor(), [], []);
  assert.deepEqual([...new Set(residentFlowEnds(quiet).hears.map((x) => x.n))], [0]);
  assert.doesNotMatch(textOf(residentFlow(quiet)), /could not be read/);
});

test("#1712 a count that reached its bound is a floor, with a plus", async () => {
  const rows = Array.from({ length: 200 }, (_, i) => ({ at: at(NOW - i * 1000), event: "message-delivered" }));
  const view = withRecords(await viewFor(), rows, []);
  const messages = residentFlowEnds(view).hears.find((x) => x.title === "messages");
  assert.deepEqual([messages.n, messages.more], [200, true]);
  assert.match(String(residentFlow(view)), /<b>200\+<\/b>/);
});

test("#1712 who reads what: the drawing of today is an operator's, a viewer's week has no crash and no reason, and an agent token reads no message", async () => {
  const crashed = (view) => withRow(view, { segments: [{ segment: 41, startedAt: at(NOW - 6 * 60 * MIN), stoppedAt: at(NOW - 5 * 60 * MIN), reason: "crashed", basis: "reservation", reservedMicros: 1_000_000, settledMicros: 1_000_000 }] });
  const operator = crashed(await viewFor());
  assert.match(textOf(residentWeekCard(operator)), /It crashed at/);
  assert.match(String(residentWeekCard(operator)), /rwk-e--bad/);
  const viewer = crashed(await viewFor("resident", "viewer"));
  assert.match(String(residentWeekCard(viewer)), /class="rwk"/, "a viewer reads when it ran");
  for (const draw of [residentWeekCard, historyWeek, historyStarts]) assert.doesNotMatch(String(draw(viewer)), /rwk-e--bad|crash/, draw.name);
  for (const role of ["viewer", "agent"]) {
    const view = await viewFor("resident", role);
    assert.equal(String(residentFlow(view)), "", `${role}: what it does`);
    assert.doesNotMatch(residentHeadline(view), /Reads new issues/, `${role}: its purpose`);
  }
  const agent = await viewFor("resident-messages", "agent");
  for (const draw of [messagesOthers, messagesNot, messagesRead]) assert.equal(String(draw(agent)), "", draw.name);
  const words = (await seededThread("triage")).records.map((m) => m.text).filter((t) => typeof t === "string" && t.length > 12);
  assert.ok(words.length > 2, "the thread has words to leave out");
  for (const role of ["viewer", "agent"]) for (const page of ["resident", "resident-messages"]) {
    const view = await viewFor(page, role);
    for (const { id, html } of await panelsOf(page, view)) for (const w of words) assert.ok(!textOf(html).includes(w.slice(0, 40).trim()), `${role}: ${id} holds a message's words`);
  }
});

test("#1712 its week: a day that spent all of its money is red, a floor says at least, and a read that failed draws no day", async () => {
  const seg = (n, from, to, over = {}) => ({ segment: n, startedAt: at(from), stoppedAt: at(to), reason: "segment-end", reservedMicros: 4_000_000, settledMicros: 500_000, ...over });
  const today = Math.floor(NOW / DAY) * DAY;
  const base = await viewFor();
  const hold = 4_000_000;
  const view = withRow(base, { segments: [seg(41, today - DAY, today - DAY + 60 * MIN, { settledMicros: hold }), seg(40, today - 2 * DAY, today - 2 * DAY + 60 * MIN)] });
  const html = String(residentWeekCard(view));
  assert.equal(html.match(/<li><a /g).length, 3, "a line a day, from its first start until today");
  assert.equal((html.match(/class="rwk-all"/g) ?? []).length >= 1, true, "the spent day");
  assert.match(html, /aria-label="Today: /, "each day is said in words");
  assert.match(weekPaid({ days: [1, 2], paidMicros: 1_500_000, atLeast: true }, "model"), /^at least \$1\.50 in 2 days$/);
  assert.equal(weekPaid({ days: [1], paidMicros: null }, "model"), "what 1 day cost is not known");
  assert.equal(weekPaid({ days: [1], paidMicros: 0 }, "forge"), null, "one that calls no model has no sum");
  const broken = withRow(view, { segments: [seg(41, today, today + MIN, { startedAt: "no time", stoppedAt: "no time", reason: "crashed" })] });
  assert.match(textOf(residentWeekCard(broken)), /^Its week/, "a record without a time does not take the page with it");
  assert.match(textOf(historyStarts(broken)), /^Each start/);
  const unknown = { ...view, data: { ...view.data, snapshot: { ...view.data.snapshot, residents: { ...view.data.snapshot.residents, unreadable: "ETIMEDOUT" } } } };
  for (const [name, draw] of [["Overview", residentWeekCard], ["History", historyWeek]]) {
    assert.match(textOf(draw(unknown)), /^Its week.*Not known: Valkey did not answer every read/, name);
    assert.doesNotMatch(String(draw(unknown)), /class="rwk"/, name);
  }
  assert.match(textOf(historyStarts(unknown)), /Not known: Valkey did not answer every read, so a start may be missing\./);
});

test("#1712 Messages: what did not arrive stands first with the way to help, the ended ones apart, and a thread that was not read says so", async () => {
  const view = await viewFor("resident-messages");
  const others = String(messagesOthers(view));
  const first = textOf(others).replace(/^With other automations /, "");
  assert.match(first, /^\S* ?labeler did not get one/, first.slice(0, 80));
  assert.match(others, /Open labeler/);
  const states = view.data.residentThread.records.map((m) => m.state);
  const ended = states.filter((s) => ["refused", "withdrawn", "expired"].includes(s)).length;
  assert.ok(ended > 0, "the seeded thread holds one that ended");
  assert.equal((String(messagesNot(view)).match(/<li/g) ?? []).length, Math.min(ended, 4) - 0, "each once");
  for (const m of view.data.residentThread.records.filter((x) => x.state === "withdrawn")) assert.ok(!String(messagesTalk(view)).includes(m.text.slice(0, 30)), "one that ended is not in the talk");
  const unread = { ...view, data: { ...view.data, residentThread: { state: "unread", error: "ETIMEDOUT" } } };
  assert.match(textOf(messagesTalk(unread)), /Its messages could not be read\. The next refresh tries again\./);
  assert.doesNotMatch(textOf(messagesTalk(unread)), /Nobody wrote/);
});

test("#1712 the Overview says nothing over a page that is fine, opens each line on a part the page draws, and offers a read-only console no change", async () => {
  const view = await viewFor();
  const calm = withRow(view, { spend: { ...rowOf(view).spend, spent: false, heldMicros: 100_000 }, status: { ...rowOf(view).status, reason: null } });
  assert.match(String(residentAsk(view)), /rsc-st.*Its day is spent/s, "a spent day is said on top");
  assert.doesNotMatch(String(residentAsk({ ...calm, data: { ...calm.data, snapshot: { ...calm.data.snapshot, parked: [] } } })), /rsc-st|Needs you/);
  const panels = await panelsOf("resident", view);
  const ids = new Set(panels.filter((x) => String(x.html) !== "").map((x) => x.id));
  for (const [, id] of [residentRest, residentGetsLines, residentPageCalm, residentMessagesNewest].map((draw) => String(draw(view))).join("").matchAll(/href="#(p-[\w-]+)"/g)) {
    assert.ok(ids.has(id), `${id} is drawn on this page`);
  }
  const readOnly = { ...view, readOnly: true };
  assert.doesNotMatch(String(residentMessagesNewest(readOnly)), /<textarea/, "no box to send with");
});

test("#1712 its log: only its own machine reads it, another machine's is asked for there, and a viewer has none", async () => {
  const view = await viewFor("resident-history");
  assert.match(textOf(historyLog(view)), /^Its log/);
  assert.equal(String(historyLog(await viewFor("resident-history", "agent"))).includes("api#171"), false);
  assert.doesNotMatch(textOf(historyLog(await viewFor("resident-history", "viewer"))), /read api#171|question export-page opened/);
});

test("#1712 the runs that ended today are counted from the lines its worker writes", async () => {
  const view = withRecords(await viewFor(), [], [ended(NOW - MIN, "a"), ended(NOW - 2 * MIN, "b"), ended(NOW - 3 * DAY, "c")]);
  assert.equal(residentFlowEnds(view).hears.find((x) => /ended$/.test(x.title))?.n, 2);
});

test("#1712 another machine's record that did not answer is not a 0: a count is a floor, nothing counted is not known, and the page is not live", async () => {
  const view = await viewFor();
  const silent = { list: [{ machine: "build3", silent: true }], unreadable: null };
  const cases = { "one that was not read": { list: [{ machine: "build9", unreadable: "ETIMEDOUT" }], unreadable: null }, "no list of machines": { list: [], unreadable: "ETIMEDOUT" }, "its own that is silent": silent, "its own on an older release": { list: [{ machine: "build3", older: true }], unreadable: null } };
  const today = Math.floor(NOW / DAY) * DAY;
  for (const [what, machines] of Object.entries(cases)) {
    const none = withCopy(view, [], machines);
    assert.match(textOf(residentFlow(none)), /Not every machine's record of today could be read, so a count may be higher\./, what);
    assert.doesNotMatch(String(residentFlow(none)), /<b>0\+?<\/b><span><strong>(?:messages|to labeler)/, what);
    const some = residentFlow(withCopy(view, [{ at: at(today + MIN), event: "message-delivered" }], machines));
    assert.match(String(some), /<b>1\+<\/b><span><strong>message</, what);
    assert.match(textOf(messagesRead({ ...none, data: { ...none.data, residentLocal: { ...none.data.residentLocal, forgeRead: true } } })), /which issues it read is not known/, what);
  }
  const whole = withCopy(view, [], { list: [{ machine: "build3" }, { machine: "build9", silent: true }], unreadable: null });
  assert.doesNotMatch(textOf(residentFlow(whole)), /Not every machine/, "another machine that is silent holds none of its rows");
  assert.equal(residentAuditUnread(cases["one that was not read"] && { rows: [], machines: cases["one that was not read"] }), true);
  assert.equal(residentAuditUnread({ rows: [], machines: whole.data.residentAudit.machines }), false);
  assert.equal(residentAuditUnread(undefined), false, "a console that reads its file has no copy to miss");
});

test("#1712 an entry that could not be read is not known, and never an entry that names nothing", async () => {
  const view = await viewFor();
  for (const local of [{ block: "unreadable", code: "EACCES" }, { block: "invalid" }]) {
    const said = textOf(residentFlow({ ...view, data: { ...view.data, residentLocal: local } }));
    assert.match(said, /^What it does.*Its entry could not be read from the triggers file/, local.block);
    assert.doesNotMatch(said, /Nothing its entry names/, local.block);
  }
});

test("#1712 the ends past the fourth keep the sum of their counts, also with a shared folder among them", async () => {
  const view = await viewFor();
  const to = ["docs", "ops", "web", "api", "qa"];
  const rows = [...to.flatMap((peer, i) => Array.from({ length: i + 1 }, (_, k) => ({ at: at(NOW - (i * 10 + k + 1) * 1000), event: "message-sent", peer })))];
  const wide = withRecords(view, rows, []);
  const local = { ...wide.data.residentLocal, entryMessages: { people: false, to, from: [] }, entryPages: null };
  const last = residentFlowEnds({ ...wide, data: { ...wide.data, residentLocal: local } }).sets.at(-1);
  assert.match(last.title, /others$/);
  assert.equal(last.n, 3, "docs once and ops twice; the folder it shares has no count");
});

test("#1712 its story says that it started again only where a later start is on record", async () => {
  const view = await viewFor();
  const closed = (reason, over = {}) => ({ segment: 41, startedAt: at(NOW - 60 * MIN), stoppedAt: at(NOW - 30 * MIN), reason, reservedMicros: 1_000_000, settledMicros: 100_000, ...over });
  const stands = (reason, state) => { const w = withRow(view, { state, segments: [closed(reason)], status: { ...rowOf(view).status, state, segment: null } }); return textOf(residentWeekCard(w)); };
  for (const [reason, state] of [["crashed", "refused"], ["restart", "crash-loop"], ["missed-heartbeat", "paused"], ["hold-spent", "paused"]]) {
    const said = stands(reason, state);
    assert.doesNotMatch(said, /started again\.|runs without its models until/, `${reason}, ${state}`);
    assert.match(said, /It has not started since\./, `${reason}, ${state}`);
  }
  const unread = withResidents(withRow(view, { segments: [closed("crashed")] }), { unreadable: "ETIMEDOUT" });
  assert.doesNotMatch(textOf(residentWeekCard(unread)), /started/, "what was not read says neither");
  const later = withRow(view, { segments: [closed("restart", { segment: 42, startedAt: at(NOW - 20 * MIN), stoppedAt: at(NOW - 10 * MIN) }), closed("crashed")] });
  assert.match(textOf(residentWeekCard(later)), /It started again by itself\./);
  assert.doesNotMatch(textOf(historyStarts(later)), /started again/, "a start's line says why it ended");
});

test("#1712 one with no start on record has not run in 35 days, on both pages", async () => {
  const view = await viewFor();
  const none = withRow(view, { segments: [], status: { ...rowOf(view).status, state: "paused", segment: null } });
  for (const draw of [residentWeekCard, historyWeek, historyStarts]) assert.match(textOf(draw(none)), /It has not run in the last 35 days\./, draw.name);
});

test("#1712 the pages it keeps are counted where this console read them, and said by their machine where not", async () => {
  const view = await viewFor();
  const file = (name, leftAt = null) => ({ name, size: 10, type: "text/plain", changedAt: at(NOW - MIN), leftAt, keepUntil: null });
  const pages = (kept, selfHost = "build3") => textOf(residentRest({ ...view, data: { ...view.data, residentLocal: { ...view.data.residentLocal, selfHost, pages: kept }, residentPages: kept } }));
  const kept = { state: "kept", readAt: at(NOW), maxFiles: 20, files: [file("a.txt"), file("b.txt"), file("c.txt", at(NOW - MIN))], dropped: {}, host: "build3" };
  assert.match(pages(kept), /Pages it keeps 2(?: |,)/, "one that left is not kept");
  assert.match(pages({ state: "none" }), /Pages it keeps none/);
  assert.match(pages({ state: "unreadable" }), /Pages it keeps not known/);
  assert.match(pages(kept, "laptop"), /Pages it keeps on build3/);
  assert.match(pages({ unasked: true }, "laptop"), /Pages it keeps on build3/, "a live update, which asks no other machine, says the same");
});

test("#1712 a message is not called undelivered where its partner's state was not read", async () => {
  const view = withResidents(await viewFor("resident-messages"), {});
  assert.match(textOf(messagesOthers(view)), /labeler did not get one/);
  assert.doesNotMatch(textOf(messagesOthers(withResidents(view, { unreadable: "ETIMEDOUT" }))), /did not get one/);
});

test("#1712 What it read: a refused read is said in words, Edit is offered only where its entry settles it, and the hour's meter warns before it is full", async () => {
  const reading = async (reasons, { count = 3, role = "operator", readOnly = false } = {}) => {
    const v = withRecords(await viewFor("resident-messages", role), reasons.map((reason, i) => ({ at: at(NOW - (i + 1) * 1000), event: "item-read-refused", reason, ...(reason === "rate" ? {} : { item: `github:acme/api#${i}` }) })), []);
    return messagesRead({ ...v, readOnly, data: { ...v.data, residentLocal: { ...v.data.residentLocal, forgeRead: true }, residentForgeReads: { count } } });
  };
  for (const reason of RESIDENT_READ_REFUSALS) {
    const said = await reading([reason]);
    assert.match(textOf(said), /(?:api#0|An item) was refused/, reason);
    assert.ok(!textOf(said).includes(`${reason}.`) || reason === "unreadable", `${reason} is said in words`);
    assert.doesNotMatch(textOf(said), /Its worker said/, `${reason} has its sentence`);
    assert.equal(textOf(said).includes("Let it read"), ["not-declared", "not-in-reads"].includes(reason), reason);
  }
  assert.doesNotMatch(textOf(await reading(["not-in-reads"], { readOnly: true })), /Let it read/, "a read-only console offers no change");
  const viewer = textOf(await reading(["not-in-reads"], { role: "viewer" }));
  assert.match(viewer, /This hour 3/);
  assert.doesNotMatch(viewer, /api#0|refused/, "which items is an operator's");
  const tones = [];
  const at80 = Math.ceil(RESIDENT_READS_HOUR_MAX * 0.8);
  for (const count of [0, at80 - 1, at80, RESIDENT_READS_HOUR_MAX - 1, RESIDENT_READS_HOUR_MAX]) tones.push(/class="pbar tone-(\w+)"/.exec(String(await reading([], { count })))[1]);
  assert.deepEqual(tones, ["ok", "ok", "attention", "attention", "failed"]);
});

test("#1712 why a start ended is an operator's alone", async () => {
  const seg = { segment: 41, startedAt: at(NOW - 60 * MIN), stoppedAt: at(NOW - 30 * MIN), reason: "exit-2", reservedMicros: 1_000_000, settledMicros: 100_000 };
  assert.match(textOf(historyStarts(withRow(await viewFor("resident-history"), { segments: [seg] }))), /stopped itself, exit 2/);
  for (const role of ["viewer", "agent"]) {
    const view = withRow(await viewFor("resident-history", role), { segments: [seg] });
    // Its row keeps no reason for these roles; were one to reach the page, the line still says none.
    const leaked = { ...view, data: { ...view.data, snapshot: { ...view.data.snapshot, residents: { ...view.data.snapshot.residents, rows: view.data.snapshot.residents.rows } } } };
    assert.doesNotMatch(textOf(historyStarts(leaked)), /exit 2|exit-2|stopped itself/, role);
  }
});

test("#1712 a start's log opens where it is drawn: each way to it names its part, and an address of before with a start opens it", async () => {
  const view = await viewFor("resident-history");
  const logs = String((await panelsOf("resident-history", view)).find((x) => x.id === "p-wrhc-logs").html);
  const links = [...logs.matchAll(/href="([^"]*\/history[^"]*)"/g)].map((m) => m[1]);
  assert.ok(links.length >= 3, `${links.length} ways`);
  for (const href of links) assert.match(href, /#p-wrhc-logs$/);
  const page = async (query) => String((await renderPage("resident-history", { query: { name: "triage", ...query }, session: { name: "ops", role: "operator" }, data: view.data })).html);
  assert.match(await page({ segment: 41 }), /<section id="p-wrhc-logs" data-panel data-part-open>/);
  assert.doesNotMatch(await page({}), /data-panel data-part-open/);
});

test("#1712 its story: without its models until midnight is said only of the start that still runs, and a restart only of one that started", async () => {
  const view = await viewFor();
  const closed = (n, from, to, reason, over = {}) => ({ segment: n, startedAt: at(NOW - from * MIN), stoppedAt: at(NOW - to * MIN), reason, reservedMicros: 1_000_000, settledMicros: 100_000, ...over });
  const told = (segments, runs) => textOf(residentWeekCard(withRow(view, runs ? { segments, spend: { ...rowOf(view).spend, spent: true } } : { segments, state: "paused", status: { ...rowOf(view).status, state: "paused", segment: null } })));
  const keyless = closed(42, 100, 60, "paused", { reservedMicros: null, settledMicros: null });
  for (const reason of ["hold-spent", "crashed"]) {
    const spent = closed(41, 160, 100, reason, reason === "crashed" ? { basis: "reservation" } : {});
    assert.match(told([keyless, spent], false), /without its models after that\./, reason);
    assert.doesNotMatch(told([keyless, spent], false), /until midnight/, reason);
    assert.match(told([spent], true), /runs without its models until midnight\./, reason);
  }
  assert.match(told([closed(41, 160, 100, "crashed", { basis: "reservation" })], false), /What it had reserved counts as spent\. It has not started since\./);
  for (const reason of ["restart-asked", "entry-changed"]) {
    assert.match(told([closed(41, 160, 100, reason)], false), /It was stopped to restart at .*It has not started since\./, reason);
    assert.match(told([closed(41, 160, 100, reason)], true), /It restarted at/, reason);
  }
});

test("#1712 a question mark never stands without its reason: a list at its bound, a machine that is not among those that answered, a triggers file that was not read", async () => {
  const view = await viewFor();
  const start = Math.floor(NOW / DAY) * DAY;
  const many = Array.from({ length: 200 }, (_, i) => ({ at: at(start + (i + 1) * 1000), event: "renewal" }));
  assert.match(textOf(residentFlow(withRecords(view, many, []))), /Today has more lines than the 200 this page reads/);
  assert.match(textOf(residentFlow(withRecords(view, [], many.map((_, i) => lifecycleLineOf({ v: 1, ts: at(start + (i + 1) * 1000), event: "started", writer: "worker", host: "build3", jobId: `j${i}` }))))), /Today has more lines than the 200 this page reads/);
  assert.doesNotMatch(textOf(residentFlow(withRecords(view, many.slice(1), []))), /more lines/);
  assert.match(textOf(residentFlow(withCopy(view, [], { list: [{ machine: "build9" }], unreadable: null }))), /Not every machine's record of today/);
  const away = { ...view, data: { ...view.data, residentLocal: { ...view.data.residentLocal, selfHost: "laptop", feed: null } } };
  assert.match(textOf(residentFlow(away)), /The runs it hears of are on record on build3 alone, so how many ended is not known here\./);
  assert.match(textOf(residentFlow(withRecords(view, [], null))), /The runs it hears of could not be read here/);
  assert.doesNotMatch(textOf(residentFlow(withRecords(view, [], []))), /not known/);
  for (const block of ["unreadable", "invalid"]) assert.match(textOf(messagesRead({ ...view, data: { ...view.data, residentLocal: { block } } })), /^What it read Not known: its entry could not be read/, block);
});

test("#1712 a live update sends the lines of the rest, also for an automation whose files are on another machine", async () => {
  const view = await viewFor();
  const ids = (await panelsOf("resident", { ...view, data: { ...view.data, residentPagesKept: true } })).map((x) => x.id);
  assert.ok(ids.includes("p-wrsc-rest"), "what was answered today counts on");
  assert.ok(!ids.includes("p-wrsc-kept"), "the files themselves stay as they were drawn");
});

test("#1712 the part the server opened for a start is open again when the address names no other part, also after Back", async () => {
  const view = await viewFor("resident-history");
  const page = String((await renderPage("resident-history", { query: { name: "triage", segment: 41 }, session: { name: "ops", role: "operator" }, data: view.data })).html);
  const w = runConsoleScript(CONSOLE_SCRIPT, page, { url: "/automation/residents/triage/history?segment=41" });
  const open = () => w.document.querySelectorAll("[data-part-open]").map((el) => el.getAttribute("id"));
  assert.deepEqual(open(), ["p-wrhc-logs"]);
  w.hash("#p-wrhc-feed");
  assert.deepEqual(open(), ["p-wrhc-feed"]);
  w.hash("#main");
  assert.deepEqual(open(), ["p-wrhc-logs"], "an address that names no part closes none");
  w.hash("#p-wrhc-feed");
  w.hash("");
  assert.deepEqual(open(), ["p-wrhc-logs"]);
});

test("#1712 a console that takes no change draws no box for a question in words", async () => {
  const draw = async (readOnly) => { const v = await viewFor(); return String(residentAsk({ ...v, readOnly })); };
  assert.match(await draw(false), /data-action="question-answer"/);
  assert.doesNotMatch(await draw(true), /data-action=|<textarea/);
});

test("a day a crash took offers a new limit for today and says why one was not given; a day that is used up says a higher one counts from tomorrow (#1906)", async () => {
  const day = (over) => ({ day: at(NOW).slice(0, 10), settledMicros: 2_000_000, heldMicros: 0, crashedMicros: 2_000_000, spent: false, ...over });
  const draw = async (spend, status = {}, role = "operator") => { const view = await viewFor("resident", role); return String(residentAsk(withRow(view, { spend: day(spend), status: { ...rowOf(view).status, reason: "hold-spent", at: at(NOW - 1000), ...status } }))); };
  const lost = await draw({});
  assert.match(lost, /data-action="resident-new-limit"|action="[^"]*resident-new-limit/);
  assert.match(textOf(lost), /New limit for today/);
  assert.doesNotMatch(textOf(lost), /Raise its day|was not given/);
  assert.match(textOf(await draw({}, { newLimit: { at: at(NOW - 60_000), refused: "dollar-cap" } })), /The new limit asked .* was not given: another dollar limit has no room for it\./);
  // Nothing would take the ask of one whose worker is silent, or that everything being paused holds.
  for (const over of [{ status: { at: at(NOW - 10 * MIN) } }, { status: { state: "paused", reason: "kill-switch" } }]) assert.doesNotMatch(await draw({}, over.status), /resident-new-limit/);
  // What the entry allows a day stays what it is, beside a day that may come to more.
  const gets = async (spend) => textOf(residentGetsLines(withRow(await viewFor("resident"), { spend: day(spend) })));
  const own = /A day at most (\$[0-9.]+)/.exec(await gets({}))[1];
  assert.equal(/A day at most (\$[0-9.]+)/.exec(await gets({ crashedMicros: 0, moreMicros: 2_000_000 }))[1], own);
  const spent = await draw({ spent: true });
  assert.doesNotMatch(spent, /resident-new-limit/);
  assert.match(textOf(spent), /A higher day counts from 00:00 UTC\..*Raise its day/);
  assert.doesNotMatch(textOf(await draw({ spent: true }, {}, "viewer")), /A higher day/, "who cannot raise it is not told how");
  assert.doesNotMatch(await draw({}, { newLimit: { at: at(NOW - 60_000), refused: "dollar-cap" } }, "viewer"), /resident-new-limit|was not given|crash/);
});
