/**
 * A job in line for one machine that is gone (issue #1361). Only that machine takes a job from its own queue, so every page that says
 * why the job waits says that, with the way on: the machine's page, where Retire moves its jobs. A registry that was not read whole
 * says of no machine that it is gone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { waitingLine } from "../src/console/actions.mjs";
import { hrefOf } from "../src/console/addresses.mjs";
import { systemLine } from "../src/console/panels/system.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { timelineModel } from "../src/console/timeline.mjs";
import { timelineSeed } from "../src/console/timeline-data.mjs";
import { explainWait, partsText, waitActionsOf, waitForAgent, waitNeedsPerson } from "../src/console/wait-words.mjs";
import { goneHostOf, withGoneHosts } from "../src/read-model.mjs";
import { waitingForAgent } from "../src/tool-reads.mjs";
import { GONE_SNAPSHOT, drawFleetPage, fleetSnapshot } from "./helpers/fleet-goldens.mjs";
import { row, viewOf, snapshot as homeSnapshot, waitingOf } from "./helpers/overview-snapshot.mjs";
import { LIVE_ID, inLine, livePanels } from "./helpers/run-live-goldens.mjs";
import { drawTasks, tasksSnapshot, waitRow } from "./helpers/task-goldens.mjs";
import { homeNext } from "../src/console/panels/home.mjs";

const SAID = "It is in pi-jobs@mini4, whose machine is not in the registry";
const WAY_ON = `<a class="link" href="${hrefOf("host", { name: "mini4" })}">Open mini4, where Retire moves its jobs</a>`;
const wordsOf = (page) => String(page).replace(/<script[^]*?<\/script>/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,;])/g, "$1");
const LEFT = Object.freeze({ jobId: "gh-left", queue: "pi-jobs@mini4", goneHost: "mini4", state: "waiting", bucket: "slot", why: null, known: false, host: null, dueAt: null, untilAt: null });

test("a machine is gone only where the registry was read whole and does not name it", () => {
  const hosts = [{ name: "mini1" }];
  assert.equal(goneHostOf("pi-jobs@mini4", { hosts, degraded: null }), "mini4");
  for (const [queue, registry] of [["pi-jobs@mini1", { hosts, degraded: null }], ["pi-jobs", { hosts, degraded: null }], ["pi-jobs@", { hosts, degraded: null }], ["pi-jobs@mini4", { hosts, degraded: "timed out" }], ["pi-jobs@mini4", { hosts: [], degraded: "1 of 2 host rows not read" }], ["pi-jobs@mini4", {}], [null, { hosts, degraded: null }]]) {
    assert.equal(goneHostOf(queue, registry), null, JSON.stringify([queue, registry]));
  }
  const read = waitingOf([row({ jobId: "gh-1", bucket: "slot" })], { byQueue: [{ queue: "pi-jobs", inLine: 1 }] });
  assert.equal(withGoneHosts(read, { hosts, degraded: null }), read);
  assert.deepEqual(withGoneHosts({ unreachable: true }, { hosts, degraded: null }), { unreachable: true });
});

test("why it waits is where it is, after the reason it recorded where it recorded one, and no start is offered", () => {
  const ex = explainWait(LEFT, { role: "operator" });
  assert.equal(partsText(ex.why), SAID);
  assert.deepEqual([ex.blocker, ex.freeAt, ex.nextLookAt, ex.selfClears, ex.short], [null, null, null, null, "for a machine that is gone"]);
  assert.deepEqual(ex.levers, [{ kind: "page", label: "Open mini4, where Retire moves its jobs", page: "host", query: { name: "mini4" } }]);
  const held = { ...LEFT, state: "delayed", bucket: "check", why: "wait-hold", known: true, dueAt: 5_000, untilAt: 5_000 };
  assert.match(partsText(explainWait(held).why), new RegExp(`^Held.*\\. ${SAID.replace(/[@.]/g, "\\$&")}$`));
  assert.equal(partsText(explainWait({ ...held, bucket: "due" }).why), SAID, "overdue, since nothing asks again there");
  assert.deepEqual(waitActionsOf({ ...held, goneHost: undefined }).map((a) => a.action), ["start-now"]);
  assert.deepEqual(waitActionsOf(held), [], "nothing would start it");
  assert.equal(waitNeedsPerson({ ...held, why: "wait-unclear", streak: 9 }), null);
  assert.equal(waitingLine(LEFT).text, SAID, "the preview of its cancel");
  assert.deepEqual([waitForAgent(LEFT).says, waitForAgent(LEFT).canDo], [SAID, [{ label: "Open mini4, where Retire moves its jobs", page: hrefOf("host", { name: "mini4" }) }]]);
});

test("Fleet, its Jobs and the machine's own page say it to each reader, with the way on, and never that it waits for a slot", async () => {
  for (const role of ["operator", "viewer", "agent"]) {
    for (const page of ["fleet", "jobs"]) {
      const html = await drawFleetPage(page, { role, snap: GONE_SNAPSHOT() });
      const text = wordsOf(html);
      assert.equal(text.split(SAID).length - 1 >= 2, true, `${page}, ${role}: both jobs`);
      assert.ok(html.includes(WAY_ON), `${page}, ${role}: the way on`);
      // build3's own job is short of memory, and stands under the reason that is.
      if (page === "fleet") assert.doesNotMatch(text, /Waiting for a free slot/i, role);
      else assert.match(text, /For one machine alone, which is gone (Needs a fix )?gh-left/, role);
    }
    const jobs = wordsOf(await drawFleetPage("jobs", { role, snap: GONE_SNAPSHOT() }));
    assert.match(jobs, /pi-jobs@mini4 2 jobs in line\. mini4 is not in the registry, so nothing takes them\. Its machine is gone/, `${role}: its queue among the others`);
    const own = await drawFleetPage("host", { role, name: "mini4", snap: GONE_SNAPSHOT() });
    assert.ok(wordsOf(own).includes(SAID) && !own.includes(WAY_ON), `${role}: its own page links no way to itself`);
    assert.equal(own.includes(hrefOf("host-retire", { name: "mini4" })), role === "operator", "Retire is an operator's");
  }
  const unread = fleetSnapshot({ waiting: { ...GONE_SNAPSHOT().waiting, rows: GONE_SNAPSHOT().waiting.rows.map(({ goneHost: _gone, ...r }) => r), byQueue: GONE_SNAPSHOT().waiting.byQueue.map(({ goneHost: _gone, ...q }) => q) }, queue: { ...fleetSnapshot().queue, fleetDegraded: "registry" } });
  const jobs = wordsOf(await drawFleetPage("jobs", { snap: unread }));
  assert.ok(!jobs.includes("not in the registry") && jobs.includes("2 jobs in line. Its counts were not read."), "a registry nobody read calls no machine gone");
});

test("Home, the board, a run's own page, System, the timeline and what an agent reads say it too", async () => {
  const left = row({ ...LEFT, queuedAt: 1 });
  const snap = homeSnapshot({ waiting: waitingOf([left], { byQueue: [{ queue: "pi-jobs@mini4", inLine: 1, goneHost: "mini4" }] }) });
  assert.match(wordsOf(homeNext(viewOf(snap))), /gh-left in line: for a machine that is gone/);
  assert.ok(wordsOf(systemLine(viewOf(snap))).includes(SAID));
  const run = Object.values(await livePanels(inLine({ ...LEFT, jobId: LIVE_ID }))).join("");
  assert.match(wordsOf(run), /In line for a machine that is gone in line Why it waits: It is in pi-jobs@mini4, whose machine is not in the registry\. Open mini4, where Retire moves its jobs/);
  const board = await tasksSnapshot({ waiting: [waitRow({ ...LEFT, jobId: "gh-c9e1", item: "github:acme/api#163", project: "api" })] });
  assert.match(wordsOf(await drawTasks({ snapshot: board })), /for a machine that is gone/i);
  const dated = await tasksSnapshot({ waiting: [waitRow({ ...LEFT, jobId: "gh-c9e1", item: "github:acme/api#163", project: "api", why: "deferred-start", known: true, dueAt: 9e12 })] });
  assert.match(wordsOf(await drawTasks({ snapshot: dated })), /For a machine that is gone/, "and never that it starts at its date");
  const [item] = timelineSeed({ now: 1_000, start: 0, runs: [], active: [], hostJobs: [], waiting: [left], parked: [] });
  assert.equal(item.word, "for a machine that is gone");
  // The pill has room for one word at 24 hours, and that word is no slot.
  for (const zoom of ["1h", "3h", "24h"]) {
    const drawn = timelineModel({ now: 1_000, zoom, waiting: [left] }).rows.flatMap((r) => r.lines ?? r.lanes ?? r.items ?? []).flat(3).find((i) => i.jobId === "gh-left");
    assert.match(drawn.label.sub, /^(?:its machine is gone|gone)$/, zoom);
    // Nor a time at which it would be looked at again, which stands where a pill is drawn before its time.
    for (const bucket of ["check", "retry"]) {
      const dated = timelineModel({ now: 1_000, zoom, waiting: [{ ...left, bucket, dueAt: 1_000 + 50 * 60_000 }] }).rows.flatMap((r) => r.lines ?? r.lanes ?? r.items ?? []).flat(3).find((i) => i.jobId === "gh-left");
      assert.match(dated.label.sub, /^(?:its machine is gone|gone)$/, `${zoom} ${bucket}`);
    }
  }
  const read = waitingForAgent(agentReadProjection(snap).waiting, { role: "agent" });
  assert.deepEqual([read.jobs[0].says, read.inLine.byBucket], [SAID, [{ bucket: "gone-host", words: "For a machine that is gone", count: 1 }]]);
});

test("the page that retires such a machine knows it too: it asks for the line, and says it is gone and not that there is none of that name", async () => {
  const asked = [];
  await loadPageData("host-retire", { name: "mini4" }, { now: () => 1_000, fleet: { snapshot: async (opts) => { asked.push(opts); return {}; }, parkedCount: async () => 0 } }, { role: "operator" });
  assert.deepEqual(asked.map((o) => o?.waiting), [true]);
  const words = wordsOf(await drawFleetPage("host-retire", { name: "mini4", snap: GONE_SNAPSHOT(), changes: { leaving: { live: false, bound: [] } } }));
  assert.match(words, /It is gone\. No row, so it stopped beating/);
  assert.doesNotMatch(words, /No machine of that name/);
  // Where the line was not read, whole or this queue's, or not asked for, nothing says that no machine has the name.
  const line = GONE_SNAPSHOT().waiting;
  const none = { ...line, rows: [], byQueue: [] };
  for (const waiting of [{ unreachable: true }, undefined, { ...none, listsUnread: [{ queue: "pi-jobs@mini4", error: "ERR" }] }]) for (const page of ["host", "host-retire"]) {
    const said = wordsOf(await drawFleetPage(page, { name: "mini4", snap: { ...GONE_SNAPSHOT(), waiting }, changes: { leaving: { live: false, bound: [] } } }));
    assert.match(said, /Not known here/, page);
    assert.match(said, /Whether jobs are in line for it alone was not read, so it may be a machine that is gone/, page);
    assert.doesNotMatch(said, /No machine of that name/, page);
  }
  assert.match(wordsOf(await drawFleetPage("host-retire", { name: "mini4", snap: { ...GONE_SNAPSHOT(), waiting: none }, changes: { leaving: { live: false, bound: [] } } })), /No machine of that name/);
});
