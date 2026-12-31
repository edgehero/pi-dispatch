import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { makeLiveHub } from "../src/console/live.mjs";
import { loadPageData, PAGES, pagePanels, parsePageQuery } from "../src/console/pages.mjs";
import { WAITING_CUT_TEXT, dataUnread, waitingFloor } from "../src/console/panels/common.mjs";
import { NEEDS_READS, UNREAD } from "../src/console/panels/overview.mjs";
import { WAITING_PER_LIST_MAX } from "../src/read-model.mjs";
import { DELAYED_SCORE_SHIFT, deferKey } from "@edgehero/pi-dispatch/defer-reasons";
import { subscriptionStatusKey } from "@edgehero/pi-dispatch/subscription-status";
import { consoleOn, drawn, erroringKey, failing, failingKey, failingQueue, FAR, healthy, HOST, mirroring, NOT_THE_PILLS, NOW, pillOf, READS, REFUSED, rolesOf, RUN, saysUnread, saysWhatIsMissing, STATES, unanswered, UNREAD_WORDS, wordsOf } from "./helpers/real-console.mjs";

/**
 * The live pill agrees with the page (issue #988): it says Not live wherever a panel of the page says "could not be
 * read" of a read the page made, and Live on a page whose reads all answered. The rule is `dataUnread`
 * (panels/common.mjs), and it had no mark for the run history, a run's own reads, the Sandboxes report's parts or a
 * host's history, so the pill said Live over cards that said the history, the transcript or the queue could not be
 * read.
 *
 * Every state here is the REAL loader over the real fleet reader, answer rules, sandbox report and host loads
 * (helpers/real-console.mjs), on a client and queues that answer, hold nothing, or fail one command, and over real
 * files in a temp folder: a mark is tested in the shape its reader gives it, and a sentence is the one the page's own
 * panels draw.
 */

test("a page whose reads all answered: the pill is Live and no panel says could not be read, on a deployment that holds nothing, one with runs, a mirror that is off and a host with no history", async () => {
  const states = [
    ["holds nothing", () => ({ redis: healthy() }), [["runs", ""], ["run", "id=gh-none"], ["sandboxes", ""]]],
    ["a host and runs", () => ({ redis: healthy(HOST), records: [RUN, REFUSED] }), [["runs", ""], ["run", "id=gh-1"], ["run", "id=gh-2"], ["run", "id=gh-none"], ["sandboxes", ""], ["sandboxes", "id=gh-1"], ["host", "name=build3"], ["host", "name=build9"]]],
    ["a host with no history", () => ({ redis: healthy(HOST) }), [["host", "name=build3"]]],
    ["runs and no host", () => ({ redis: healthy(), records: [RUN, REFUSED] }), [["runs", ""], ["run", "id=gh-1"], ["run", "id=gh-2"], ["sandboxes", "id=gh-1"], ["host", "name=build3"]]],
    ["a fleet whose mirror is on", () => ({ redis: mirroring([FAR]), records: [RUN, REFUSED] }), [["runs", ""], ["run", "id=gh-1"], ["run", "id=gh-2"], ["run", "id=gh-9"], ["sandboxes", ""], ["host", "name=build3"], ["host", "name=build7"]]],
  ];
  for (const [label, make, pages] of states) {
    for (const [page, qs] of pages) {
      for (const role of rolesOf(page)) {
        const got = await drawn(page, qs, consoleOn(make()), role);
        const what = `${label}: /${page}?${qs} for ${role}`;
        assert.deepEqual([got.said, saysUnread(got.words)], [[], false], what);
        // A page that is not found draws no pill at all.
        assert.deepEqual([got.pill, got.marked ?? false], [false, false], `${what}: Live`);
        for (const mark of ["readFailed", "deadlineSpent"]) assert.ok(!Object.hasOwn(got.data, mark), `${what}: no ${mark}`);
      }
    }
  }
  // The mirror is off on a single host, and a history read with it off is a whole answer.
  const runs = await drawn("runs", "", consoleOn({ redis: healthy(HOST), records: [RUN] }), "viewer");
  assert.deepEqual([runs.data.runsPage.mirror, runs.data.runsPage.runs.length, runs.data.runsWindow.partial, runs.pill], ["off", 1, false, false]);
  // On, it answers: the page holds both hosts' runs, a run of the other host is read from it, and that host is known
  // by its record though it has no row.
  const fleet = () => consoleOn({ redis: mirroring([FAR]), records: [RUN] });
  const both = await drawn("runs", "", fleet(), "viewer");
  assert.deepEqual([both.data.runsPage.mirror, both.data.runsPage.runs.map((run) => run.jobId).sort(), both.data.runsWindow.partial, both.pill], ["ok", ["gh-1", "gh-9"], false, false]);
  const far = await drawn("run", "id=gh-9", fleet(), "operator");
  assert.deepEqual([far.data.run.record?.host, far.data.childrenIncomplete, far.pill], ["build7", false, false]);
  const gone = await drawn("host", "name=build7", fleet(), "viewer");
  assert.deepEqual([gone.data.host, gone.data.hostHistory.records.length, gone.pill], [null, 1, false]);
  // A refused run on a deployment with no host row: its card says that the host has none, which is not a read that
  // failed (they said "could not be read" five times of what was absent).
  const lone = await drawn("run", "id=gh-2", consoleOn({ redis: healthy(), records: [REFUSED] }), "operator");
  for (const absent of ["Its machine build3, no live registry row for build3", "Its doctor no doctor result published", "Its venue's floor not known: no live registry row for build3", "The same reason 1 in the last 24 hours"]) assert.ok(lone.words.includes(absent), `${absent}: ${lone.words.slice(lone.words.indexOf("Why it was refused"), lone.words.indexOf("What this reason means"))}`);
  assert.deepEqual([saysUnread(lone.words), lone.pill, lone.marked], [false, false, false]);
});

test("each read of these pages that fails is said by a panel and by the pill, in the shape the real reader gives it", async () => {
  const mirrorDown = () => failing(healthy(HOST), ["zrevrangebyscore"]);
  const cases = [
    // /runs: the mirror is on and does not answer, so the page and the day's window are this host's alone.
    ["runs", "", "viewer", () => ({ redis: mirrorDown(), records: [RUN] }), [/p-wrsn-all: .*Other hosts' runs could not be read/, /p-wrsn-day: Part of the run history could not be read/], (d) => [/unreachable/.test(d.runsPage.mirror), d.runsWindow.partial]],
    // This host's run files, which no mirror stands in for.
    ["runs", "", "viewer", () => ({ redis: healthy(HOST), logs: "file" }), [/p-wrsn-all: .*This host's run history could not be read/, /p-wrsn-day: Part of the run history could not be read/], (d) => [typeof d.runsPage.unreachable === "string", d.runsPage.mirror === "off", d.runsWindow.partial]],
    // A run's page: the record this host does not hold, behind a mirror that did not answer.
    ["run", "id=gh-far", "viewer", () => ({ redis: failing(healthy(HOST), ["get"]) }), [/p-wrl-state: .*The fleet's run mirror could not be read/, /p-wrl-progress: .*The run's progress could not be read/], (d) => [typeof d.run.unreadable, Boolean(d.progress.unreachable)]],
    // The transcript's state.
    ["run", "id=gh-1", "viewer", () => ({ redis: failing(healthy(HOST), ["xlen", "xrevrange", "xrange", "exists"]), records: [RUN] }), [/The live transcript could not be read/], (d) => [Boolean(d.transcript.unreachable)]],
    // The queue's lookup of the job: the chat and the inbox.
    ["run", "id=gh-1", "viewer", () => ({ redis: healthy(HOST), queue: failingQueue(["getJob"]), records: [RUN] }), [/p-wr-outcome: .*The queue could not be read/, /p-inbox: .*The run's inbox could not be read/], (d) => [d.chat.unreachable, d.inbox.unreachable]],
    // The search for its children, through the same mirror.
    ["run", "id=gh-1", "operator", () => ({ redis: mirrorDown(), records: [RUN] }), [/p-wrnc-related: .*The search for child runs was incomplete: part of the run history could not be read/], (d) => [d.childrenIncomplete]],
    // The open shells behind an operator's Workspace row.
    ["run", "id=gh-1", "operator", () => ({ redis: failing(healthy(HOST), ["time"]), records: [RUN] }), [/p-workspace: .*Some shell or browser status could not be read/], (d) => [d.workspace.sessionsUnknown]],
    // A run refused before it started draws the snapshot too: the hosts, behind a registry that did not answer.
    ["run", "id=gh-2", "operator", () => ({ redis: failing(healthy(HOST), ["smembers"]), records: [REFUSED] }), [/p-wrl-refused: .*the machines could not be read/], (d) => [Boolean(d.snapshot.queue.fleetDegraded)]],
    // And its doctor results, behind the same card.
    ["run", "id=gh-2", "operator", () => ({ redis: failing(healthy(HOST), ["mget"]), records: [REFUSED] }), [/p-wrl-refused: .*Its doctor could not be read/], (d) => [Boolean(d.snapshot.doctor.unreachable)]],
    // Sandboxes: the report arrived, its open shells did not.
    ["sandboxes", "", "operator", () => ({ redis: failing(healthy(HOST), ["time"]) }), [/p-wsbc-now: .*Open shells could not be read/], (d) => [d.sandboxes.sessionsUnavailable]],
    // Issue #1567: the sandboxes that wait for an answer: the hosts' rows, which name such a job, the open questions, and both.
    ["sandboxes", "", "operator", () => ({ redis: failing(healthy(HOST), ["hgetall"]) }), [/p-wsbc-paused: .*The jobs of one host or more could not be read/], (d) => [d.pausedSandboxes.hostsUnread]],
    ["sandboxes", "", "operator", () => ({ redis: failing(healthy(HOST), ["zrevrange"]) }), [/p-wsbc-paused: .*The open questions could not be read/], (d) => [d.pausedSandboxes.questionsUnread]],
    ["sandboxes", "", "operator", () => ({ redis: failing(healthy(HOST), ["get"]) }), [/p-wsbc-paused: .*Which sandboxes wait for an answer could not be read/], (d) => [d.pausedSandboxes.unread]],
    // The browser terminals, where the console's read of them threw.
    ["sandboxes", "", "operator", () => ({ redis: healthy(HOST), gateway: async () => { throw new Error("Command timed out"); } }), [/p-wsbc-how: .*Browser-terminal information could not be read/], (d) => [/could not be read/.test(d.browserGateways.problem)]],
    // Issue #1360: the terminal targets, in a file that was half written, which the reader answers in words of its own.
    ["sandboxes", "", "operator", () => ({ redis: healthy(HOST), files: { hosts: "invalid" } }), [/p-wsbc-how: .*The terminal targets could not be read/], (d) => [d.sandboxHostsUnread, /could not be used/.test(d.sandboxHostsProblem)]],
    // The same file on a host's own page, whose editor and commands an operator alone is drawn.
    ["host", "name=build3", "operator", () => ({ redis: healthy(HOST), files: { hosts: "invalid" }, records: [RUN] }), [/The terminal targets could not be read/], (d) => [d.sandboxHostsUnread]],
    // A host with no row: its run records are all that can say when it was last seen, and the mirror did not answer.
    ["host", "name=build9", "viewer", () => ({ redis: mirrorDown() }), [/p-whc-look: .*Its runs could not be read/], (d) => [d.host === null, d.hostHistory.records.length === 0 && /unreachable/.test(d.hostHistory.mirror)]],
    // The waiting jobs, which the reader asks for in one pipeline.
    ["host", "name=build3", "viewer", () => ({ redis: { ...healthy(HOST), pipeline: () => unanswered }, records: [RUN] }), [/p-whc-list: .*Waiting jobs could not be read/], (d) => [Boolean(d.snapshot.waiting.unreachable)]],
    // Its doctor results.
    ["host", "name=build3", "viewer", () => ({ redis: failing(healthy(HOST), ["mget"]), records: [RUN] }), [/p-whc-doctor: .*the doctor results could not be read/], (d) => [Boolean(d.snapshot.doctor.unreachable)]],
  ];
  for (const [page, qs, role, make, sentences, marks] of cases) {
    const got = await drawn(page, qs, consoleOn(make()), role);
    const what = `/${page}?${qs} for ${role}`;
    for (const sentence of sentences) assert.ok(got.said.some((line) => sentence.test(line)), `${what}: a panel says ${sentence}; it says ${JSON.stringify(got.said)}`);
    assert.deepEqual(marks(got.data).map(Boolean), marks(got.data).map(() => true), `${what}: the reader's own mark`);
    assert.ok(!Object.hasOwn(got.data, "readFailed"), `${what}: the page's own read did not fail, so nothing else said so`);
    assert.deepEqual([got.pill, got.marked], [true, true], `${what}: Not live`);
  }
});

test("a waiting read cut only by its own bound leaves the pill Live: the page says the jobs in line may be missing, and no read failed (#1073)", async () => {
  // Held until now by a golden's bytes alone (issue #1073): the rule (`waitingMarked`) turns the pill for a list that
  // could not be read and never for the read's bound, since a list read whole and cut at its bound is an answer. One
  // queue's wait list longer than the read takes, on the real reader.
  const line = Array.from({ length: WAITING_PER_LIST_MAX + 1 }, (_, i) => `gh-${1000 + i}`);
  const cut = () => ({ redis: healthy({ ...HOST, "bull:pi-jobs:wait": line }), records: [RUN] });
  // Issue #1356: In line and the timeline, which say it, are the System page's and the Timeline page's.
  for (const [page, qs] of [["system", ""], ["timeline", ""], ["fleet", ""], ["jobs", ""], ["host", "name=build3"]]) {
    for (const role of rolesOf(page)) {
      const what = `/${page}?${qs} for ${role}`;
      const got = await drawn(page, qs, consoleOn(cut()), role);
      const waiting = got.data.snapshot.waiting;
      assert.deepEqual([waiting.truncated, waiting.queuesCut, Boolean(waiting.unreachable), waiting.listsUnread ?? null, waitingFloor(waiting)?.unread], [true, 0, false, null, false], `${what}: cut at its bound, no list unread`);
      if (role !== "agent") assert.ok(got.words.includes(WAITING_CUT_TEXT), `${what}: the page says so`);
      assert.deepEqual([got.pill, got.marked, saysUnread(got.words)], [false, false, false], `${what}: Live`);
      // The control: the same list answered with an error is a list not read, and the pill says so.
      const unread = await drawn(page, qs, consoleOn({ ...cut(), redis: erroringKey(healthy({ ...HOST, "bull:pi-jobs:wait": line }), /^bull:pi-jobs:wait$/) }), role);
      assert.deepEqual([unread.data.snapshot.waiting.listsUnread?.length > 0, unread.pill, unread.marked], [true, true, true], `${what}: a list not read is Not live`);
    }
  }
});

test("Tasks is Not live where its Needs you names a read that failed, and stays Live on the list, which draws none (#1583)", async () => {
  const down = () => consoleOn({ redis: failing(healthy(HOST), ["mget"]), records: [RUN] });
  const line = "The doctor results could not be read, so failing doctors are not counted.";
  for (const role of rolesOf("tasks")) {
    for (const [qs, says] of [["", true], ["q=web", true], ["view=list", false], ["project=web", true], ["who=people", true]]) {
      const got = await drawn("tasks", qs, down(), role);
      assert.ok(got.data.snapshot.doctor.unreachable, "the read failed whatever the view");
      assert.deepEqual([got.words.includes(line), got.pill, got.marked], [says, says, says], `/tasks?${qs} for ${role}`);
    }
    const well = await drawn("tasks", "", consoleOn({ redis: healthy(HOST), records: [RUN] }), role);
    assert.deepEqual([well.pill, well.marked, Object.hasOwn(well.data, "needsUnread")], [false, false, false], role);
  }
  // New task is a page of its own that names none of it (issue #1707); and the stream judges its one load for every role by the same mark.
  const fresh = await drawn("task-new", "project=web", down(), "operator");
  assert.deepEqual([fresh.words.includes(line), fresh.pill], [false, false]);
  assert.equal(dataUnread(await loadPageData("tasks", {}, down(), { live: true }), "tasks", "viewer"), true);
});

test("a host's page over terminal targets that could not be read is Not live for an operator alone, the stream's one load judged for each role (#1360)", async () => {
  const page = () => consoleOn({ redis: healthy(HOST), files: { hosts: "invalid" }, records: [RUN] });
  const load = await loadPageData("host", parsePageQuery("host", "name=build3").query, page(), { live: true });
  assert.equal(load.sandboxHostsUnread, true, "the mark is in the load every role shares");
  assert.deepEqual(["operator", "viewer", "agent"].map((role) => dataUnread(load, "host", role)), [true, false, false], "a viewer's page draws no target, so its pill says nothing of them");
  const viewer = await drawn("host", "name=build3", page(), "viewer");
  assert.deepEqual([viewer.pill, viewer.marked, /terminal target/i.test(viewer.words)], [false, false, false]);
});

test("every read Needs you stands on has a sentence for when it fails (#1585)", () => {
  assert.deepEqual(NEEDS_READS.map(([key]) => key).filter((key) => typeof UNREAD[key] !== "string"), [], "or the page says not known, and not of what");
});

/** A job in line that waits on a subscription, as Valkey holds it: its place in the delayed set, its hash and the worker's record of why. */
const waitsOnSubscription = (fields) => ({
  "bull:pi-jobs:delayed": { zset: [["gh-sub", (NOW + 600_000) * DELAYED_SCORE_SHIFT]] },
  "bull:pi-jobs:gh-sub": { name: "implement", timestamp: String(NOW - 60_000) },
  [deferKey("gh-sub")]: { why: "subscription-limit", at: String(NOW - 30_000), until: String(NOW + 600_000), project: "web", ...fields },
});

test("Home and Needs you are Not live where a job waits on a subscription whose state could not be read, and stay Live with no such job (#1585)", async () => {
  const says = "The subscriptions' state could not be read, so ";
  const status = /^dispatch:subscription-status:/;
  const on = (keys, client = (c) => c) => () => consoleOn({ redis: client(healthy({ ...HOST, ...keys })), records: [RUN] });
  const down = (c) => failingKey(c, status);
  const signedIn = { [subscriptionStatusKey("build3")]: JSON.stringify({ state: "ready", partial: false, connections: [{ id: "work", ownerHost: "build3", provider: "openai-codex", state: "connected", active: true }] }) };
  for (const page of ["overview", "parked"]) {
    for (const role of rolesOf(page)) {
      for (const [what, deps, unread] of [
        ["a job waits on it and its state gave no answer", on(waitsOnSubscription({ connection: "work" }), down), true],
        ["a job waits on it and its state was read", on({ ...waitsOnSubscription({ connection: "work" }), ...signedIn }), false],
        ["its state gave no answer and no job waits", on({}, down), false],
        ["the wait names no connection, so no state could change what is said of it", on(waitsOnSubscription({}), down), false],
      ]) {
        const got = await drawn(page, "", deps(), role);
        const at = `${what}: /${page} for ${role}`;
        assert.equal(got.words.includes(says), unread, `${at}: ${got.words.match(/.{0,200}subscription.{0,200}/g)}`);
        assert.deepEqual([got.pill, got.marked], [unread, unread], at);
      }
    }
    // The stream judges the one load it makes, for every role.
    const live = (deps) => loadPageData(page, {}, deps(), { live: true });
    assert.equal(dataUnread(await live(on(waitsOnSubscription({ connection: "work" }), down)), page, "viewer"), true, page);
    assert.equal(dataUnread(await live(on({}, down)), page, "viewer"), false, page);
  }
});

test("Home over a week whose merges could not be read is Not live and says so, for every role, and one nobody asked for is not known and Live (#1308)", async () => {
  const spend = { daily: [{ date: "2026-10-08", settledMicros: 1_000_000 }] };
  for (const role of rolesOf("overview")) {
    for (const [what, insights, unread, says] of [
      ["the outcomes gave no answer", async () => ({ spend, delivered: { state: "unavailable" } }), true, "What the runs delivered could not be read now."],
      ["no worker follows a run yet", async () => ({ spend, delivered: { state: "not-started" } }), false, "A worker of this release starts it by itself"],
      ["the spend gave no answer", async () => { throw new Error("ETIMEDOUT"); }, true, "The spend by day could not be read."],
      ["a console with no such read", undefined, false, "What each day paid is not known here."],
    ]) {
      const got = await drawn("overview", "", { ...consoleOn({ redis: healthy(HOST), records: [RUN] }), insights }, role);
      assert.ok(got.words.includes(says), `${what}: ${role}`);
      assert.deepEqual([got.pill, got.marked, saysUnread(got.words)], [unread, unread, unread], `${what}: ${role}`);
    }
  }
});

test("a run's page whose outcome gave no answer is Not live where its Outcome card says so, and only there (#1308)", async () => {
  const on = (run) => consoleOn({ redis: failingKey(healthy(HOST), /^outcome:/), records: [run] });
  for (const role of rolesOf("run")) {
    for (const [what, run, unread] of [
      ["a completed run", RUN, true],
      ["one refused before it started", REFUSED, false],
      ["a kind of run that changes no branch", { ...RUN, purpose: "answer-draft" }, false],
    ]) {
      const got = await drawn("run", `id=${run.jobId}`, on(run), role);
      assert.equal(got.words.includes("could not be read just now"), unread, `${what}: ${role}`);
      assert.deepEqual([got.pill, got.marked], [unread, unread], `${what}: ${role}`);
    }
  }
});

/** Every live page, as the real loader draws it here: `[page, query]`. */
const LIVE_PAGES = [["overview", ""], ["system", ""], ["timeline", ""], ["timeline", "rows=host"], ["fleet", ""], ["jobs", ""], ["setup", ""], ["parked", ""], ["fault", "id=0123456789abcdef"], ["runs", ""], ["run", "id=gh-1"], ["run", "id=gh-2"], ["sandboxes", ""], ["sandboxes", "id=gh-1"], ["host", "name=build3"], ["host", "name=build9"], ["project-skills", "id=web"], ["tasks", ""], ["tasks", "view=list"], ["tasks", "project=web"], ["tasks", "who=pi"], ["tasks", "q=web"], ["task-new", ""], ["projects", ""], ["project-home", "id=web"], ["project-main", "id=web"], ["project-views", "id=web"], ["project-views", "id=web&view=work-board"]];

/**
 * Where the rule does not hold yet on the real reader, each with why and what ends it. An entry is `state | page for
 * role`. The list only shrinks: the test fails for a line that is not here, and for one that is here and holds.
 */
const SAYS_UNDER_A_LIVE_PILL = new Map([]);
/**
 * Empty since the rule holds the three parts of a snapshot page by page and knows who looks (issue #988). It held two
 * classes, 72 lines: a part of the snapshot every page was judged by, on a page that draws nothing of that part (Parked
 * over a registry or an active list that was not read; the setup guide and Fleet over the run history); and a read
 * only an operator's cards are drawn from (the chain, a refused run's two cards), on a viewer's or an agent's page.
 */
const NOT_LIVE_AND_SILENT = new Map([]);

test("the pill agrees with the page on the real reader: a page that says could not be read is Not live, and a page that is Not live says what it lacks", { timeout: 240_000 }, async () => {
  const said = [], silent = [];
  let pages = 0;
  for (const [label, make] of STATES) {
    for (const [page, qs] of LIVE_PAGES) {
      for (const role of rolesOf(page)) {
        const got = await drawn(page, qs, consoleOn(make()), role);
        if (got.marked === null) continue;
        pages += 1;
        const key = `${label} | /${page}${qs ? `?${qs}` : ""} for ${role}`;
        assert.equal(got.marked, got.pill, `${key}: the page the server draws carries the rule's answer`);
        if (saysUnread(got.words) && !got.pill) said.push(key);
        if (got.pill && !saysWhatIsMissing(got.words)) silent.push(key);
      }
    }
  }
  assert.ok(pages > 500, `${pages} pages were drawn`);
  const held = (found, listed) => ({ new: found.filter((key) => !listed.has(key)), gone: [...listed.keys()].filter((key) => !found.includes(key)) });
  assert.deepEqual(held(said, SAYS_UNDER_A_LIVE_PILL), { new: [], gone: [] }, "says could not be read under a Live pill (new: not listed; gone: listed and now right, so take it off the list)");
  assert.deepEqual(held(silent, NOT_LIVE_AND_SILENT), { new: [], gone: [] }, "Not live and says nowhere what it lacks (new: not listed; gone: listed and now right, so take it off the list)");
});

test("the words of a failed read and the sentences that are never the pill's are held here: neither list changes unseen", () => {
  // The structural tests above are only as strict as these two lists. A phrase taken off the first, or a sentence put
  // on the second, would let a page say a read failed under a Live pill with every other test green: so each is held
  // by its exact text, and a change to either is a change to this test, which a person reads.
  assert.deepEqual(UNREAD_WORDS.map((phrase) => phrase.source), ["could not be read", "could not read\\b", "cannot be read", "\\bnot read\\b", "\\bunreadable\\b", "read in part", "could not be opened", "did not answer", "\\bincomplete\\b",
    "\\bNot every [\\w' ]{1,40}? could be (?:read|found)\\b", "\\bNot read\\b", "\\bnot asked\\b", "answered this page's read with\\b", "failed while it read\\b"]);
  assert.deepEqual(NOT_THE_PILLS.map(([sentence]) => sentence.source), [
    "The machine's history could not be read\\.",
    "logs dir unreadable \\([A-Z_-]+\\)",
    "Its list of running jobs could not be read",
    "The \\d+ files? this run kept could not be read (?:here|on [A-Za-z0-9._-]+)\\.",
    "\\(its data could not be read\\)",
    "The console could not read the deployment's data; this is the page as it was last seen\\.",
    "[A-Za-z0-9._-]+ ?: publication unreadable\\. What it keeps is not known\\.",
    "Its doctor result cannot be read|\\bits result cannot be read|Doctor's result cannot be read|Its published result cannot be read \\(a worker of another version may have written it\\)\\.",
    "Published doctor observations are incomplete or stale\\.",
    "\\b(?!rows\\b)[\\w.@-]+ did not answer in time",
    "[Rr]unning jobs unreadable",
    "The registered shell list is incomplete: at least \\d+ more(?: and \\d+ unreadable registrations?)?\\.",
    "\\bgrant(?:-folder)?-unreadable\\b",
    "\\b[Tt]his run's request could not be read\\b",
    "The queue was not read\\. Nothing was queued: try again\\.",
    "\\bunreadable, line \\d+\\b|\\b[\\w-]+: steps unreadable\\b",
    "What the runs delivered could not be read on this load\\b",
    "The question groups could not be read on this load\\b",
    "Part of the history or of the groups could not be read, so each count is at least the number shown\\.",
    "\\bconnect ETIMEDOUT: the egress proxy did not answer\\b",
    "The last try, [^.]{1,60}, failed: the forge did not answer\\.",
    "\\b[Tt]he worker could not read (?:how much of its subscription's plan is used|its plan's usage)\\b|\\bon a subscription whose usage the worker could not read\\b",
    "\\bits machine could not read (?:this file, or keep a copy, when it asked|or keep)\\.",
  ]);
  assert.equal(NOT_THE_PILLS.length, 23);
  for (const [sentence, why] of NOT_THE_PILLS) assert.ok(sentence.global && typeof why === "string" && why.length > 20, `${sentence.source}: every entry says why`);
  // Each phrase is seen where a page says it, and a sentence on the second list is not.
  assert.equal(saysUnread("Held jobs 2 cron schedules; held jobs unreadable"), true);
  assert.equal(saysUnread("Heartbeat not read this time: the host registry was read in part"), true);
  assert.equal(saysUnread("The host registry was read in part: some hosts' rows did not answer in time, so those hosts are as they were last seen."), true);
  assert.equal(saysUnread("MCP server linear did not answer in time. build3: publication unreadable. What it keeps is not known."), false);
  // Issue #1704: what an automation's own machine could not read as it asked, and not what the console could not.
  assert.equal(saysUnread("Held back: its machine could not read this file, or keep a copy, when it asked. Held back: 1 image: 1 its machine could not read or keep."), false);
  assert.equal(saysUnread("its machine could not read its questions"), true);
  // Issue #1405: what a run's worker could not read, and nothing looser: a request the console could not read is the pill's.
  assert.equal(saysUnread("4 files are for an operator only: this run's request could not be read, so which of them it shows is not known."), false);
  assert.equal(saysUnread("the request could not be read"), true);
  // Issue #1593: what a job's worker could not read of its plan, and nothing looser.
  assert.equal(saysUnread("The worker could not read how much of its subscription's plan is used, so it does not start yet."), false);
  assert.equal(saysUnread("The worker could not read its triggers file"), true);
  // Issue #1355: the phrase with its line, and nothing looser.
  assert.equal(saysUnread("triage: steps unreadable, line 9 of .pi/skills/triage/SKILL.md at 9c1e2f4: a step has name but no id."), false);
  assert.equal(saysUnread("triage unreadable, line 9 label pi:triage. triage: steps unreadable Needs a fix Line 9 of .pi/skills/triage/SKILL.md"), false);
  for (const words of ["steps unreadable", "the file is unreadable", "steps unreadable, line", "the run's steps unreadable", "triage: steps unreadable, line 9: the run's record could not be read"]) assert.equal(saysUnread(words), true, words);
  assert.equal(saysUnread("The triggers file does not load, so its answer rules and standing answers are not shown. No live registry row for build9."), false);
});

test("the held jobs that could not be read are said by the Jobs view's card and the pill, with every other read answering", async () => {
  const held = READS.find(([what]) => what === "the held jobs")[1];
  for (const role of rolesOf("jobs")) {
    const got = await drawn("jobs", "", consoleOn({ redis: failingKey(healthy(HOST), held), records: [RUN] }), role);
    assert.ok(got.words.includes("The held jobs could not be read."), role);
    assert.deepEqual([got.data.snapshot.held.unreachable !== undefined, got.pill, got.marked], [true, true, true], role);
    // Nothing else is unread: the hosts, the waiting jobs and the doctor results answered.
    assert.ok(!got.data.snapshot.queue.fleetDegraded && !got.data.snapshot.activeUnreachable && !got.data.snapshot.parkedUnreachable, role);
    const well = await drawn("jobs", "", consoleOn({ redis: healthy(HOST), records: [RUN] }), role);
    assert.deepEqual([well.pill, well.marked, saysUnread(well.words)], [false, false, false], role);
  }
});

const FIXTURES = fileURLToPath(new URL("./fixtures/console/", import.meta.url));
/**
 * The goldens the rule does not hold for yet, each with why and what ends it: `file without .html` to the reason. The
 * list only shrinks, as the one above.
 */
const BY_HAND = (lacks) => `drawn from data put together by hand, which lacks ${lacks}: goes when this golden is drawn through the loader, which sets it`;
const GOLDEN_SAYS_UNDER_A_LIVE_PILL = new Map([
  ...["sandboxes.operator"].map((name) => [name, BY_HAND("a Sandboxes report and the mark of the read that failed")]),
  ["panels/setup-unreadable.viewer", BY_HAND("a snapshot and the mark of the read that failed")],
  ...["run-refused.operator", "run-refused-labels.operator", "run-refused-agent.viewer", "run-loaded-refused.operator", "run-workspace-refused.operator"].map((name) => [`panels/${name}`, BY_HAND("the doctor results, the queues' counts and the day's window of a refused run's snapshot")]),
  ...["run-loaded-running", "run-recovering"].map((name) => [`panels/${name}.operator`, BY_HAND("the inbox of a run at work")]),
  ...["confirm-preview-many-queues"].map((name) => [`panels/${name}.operator`, BY_HAND("the run history, the spend per hour and the waiting jobs of the overview's snapshot")]),
  // Issue #1136: Overview's resident rows over Fleet's card snapshot, which holds no run history or spend per hour.
  ["panels/overview-residents.operator", BY_HAND("the run history and the spend per hour of the overview's snapshot")],
  // Issue #1192: Overview's Pinned row, drawn over the same snapshot.
  ...["overview-pins.operator", "overview-pins.viewer", "overview-pins-gone.operator", "overview-pins-gone.viewer"].map((name) => [`panels/${name}`, BY_HAND("the run history and the spend per hour of the overview's snapshot")]),
  ...[
    "confirm-bulk-preview.operator", "confirm-bulk-results.operator", "confirm-done-no-undo.operator", "confirm-done-rerun.operator", "confirm-done.operator", "confirm-preview-cancel-queued.operator",
    "confirm-preview-danger.operator", "confirm-preview-paid.operator", "confirm-previewing.operator", "confirm-refused-confirm.operator", "confirm-refused-partial.operator", "confirm-refused-person.operator",
    "confirm-refused-started.operator", "confirm-refused-timeout.operator", "live-kept-still.operator", "live-not-live.operator", "live-reconnecting.operator", "live-signed-out.operator", "live-stale.operator",
    "read-only.operator", "read-only.viewer", "restart-needed.operator", "restart-needed.viewer", "restart-needed-managed.operator",
  ].map((name) => [`panels/${name}`, BY_HAND("the waiting jobs of Fleet's snapshot")]),
]);

test("the pill agrees with the page in every console golden: one that says could not be read is drawn Not live, and one drawn Not live says what it lacks", () => {
  const files = [...readdirSync(FIXTURES).filter((name) => name.endsWith(".html")), ...readdirSync(join(FIXTURES, "panels")).filter((name) => name.endsWith(".html")).map((name) => `panels/${name}`)];
  const said = [], silent = [];
  let live = 0;
  for (const file of files) {
    const page = readFileSync(join(FIXTURES, file), "utf8");
    const pill = pillOf(page);
    if (pill === null) continue;
    live += 1;
    const words = wordsOf(page), key = file.replace(/\.html$/, "");
    if (saysUnread(words) && !pill) said.push(key);
    if (pill && !saysWhatIsMissing(words)) silent.push(key);
  }
  assert.ok(files.length > 600 && live > 250, `${files.length} goldens, ${live} of a live page`);
  assert.deepEqual(silent, [], "drawn Not live, and says nowhere what it lacks");
  assert.deepEqual({ new: said.filter((key) => !GOLDEN_SAYS_UNDER_A_LIVE_PILL.has(key)), gone: [...GOLDEN_SAYS_UNDER_A_LIVE_PILL.keys()].filter((key) => !said.includes(key)) }, { new: [], gone: [] }, "says could not be read under a Live pill (new: not listed; gone: listed and now right, so take it off the list)");
});

/** The names of a stream's events, in order, and the stream emptied. */
const eventsOf = (res) => [...res.chunks.splice(0).join("").matchAll(/(?:^|\n\n)(?:id: [^\n]*\n)?event: (\w+)/g)].map(([, name]) => name);

test("an open stream is told the same: unread while a read of its page fails, fresh once every read answers again, on one page of each kind", async () => {
  // The hub's own rule is the page's (`dataUnread` over the page's name), so the pill of an open tab and the pill of a
  // page just loaded agree. Each load here is the real loader on a console of its own, so nothing is kept between two.
  const well = () => ({ redis: healthy(HOST), records: [RUN, REFUSED] });
  let state = well;
  const hub = makeLiveHub({
    loadPageData: (page, query, who) => loadPageData(page, query, consoleOn(state()), who),
    pagePanels,
    peekSession: () => ({ id: "s1" }),
    readTokens: () => ({ file: { version: 1, generation: 0, tokens: [] } }),
    now: () => NOW,
    timers: { setInterval: () => ({}), clearInterval: () => {} },
    log: () => {},
    pageMinMs: {},
  });
  const cases = [
    ["runs", "", "viewer", () => ({ redis: failing(healthy(HOST), ["zrevrangebyscore"]), records: [RUN, REFUSED] })],
    ["run", "id=gh-1", "viewer", () => ({ redis: healthy(HOST), queue: failingQueue(["getJob"]), records: [RUN, REFUSED] })],
    ["sandboxes", "", "operator", () => ({ redis: failing(healthy(HOST), ["time"]), records: [RUN, REFUSED] })],
    ["host", "name=build3", "viewer", () => ({ redis: failing(healthy(HOST), ["mget"]), records: [RUN, REFUSED] })],
  ];
  try {
    for (const [page, qs, role, unread] of cases) {
      const res = { chunks: [], writableLength: 0, write(text) { res.chunks.push(text); return true; }, end() {}, destroy() {} };
      const leave = hub.subscribe({ res, sessionId: "s1", session: { name: "ada", role }, page, query: parsePageQuery(page, new URLSearchParams(qs)).query });
      const what = `/${page}?${qs} for ${role}`;
      state = well;
      await hub.tick();
      assert.equal(eventsOf(res)[0], "fresh", `${what}: every read answered`);
      state = unread;
      await hub.tick();
      assert.equal(eventsOf(res)[0], "unread", `${what}: one read failed, and the page was still drawn`);
      await hub.tick();
      assert.ok(!eventsOf(res).some((name) => ["fresh", "unread", "stale"].includes(name)), `${what}: said once while it lasts`);
      state = well;
      await hub.tick();
      assert.equal(eventsOf(res)[0], "fresh", `${what}: read whole again`);
      leave();
    }
  } finally {
    hub.close();
  }
});
