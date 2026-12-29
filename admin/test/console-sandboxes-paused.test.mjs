import assert from "node:assert/strict";
import { test } from "node:test";
import { dataUnread } from "../src/console/panels/common.mjs";
import { SANDBOX_WORDS } from "../src/console/panels/sandboxes.mjs";
import { loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { PAUSE_WORDS } from "../src/console/pause-part.mjs";
import { PAUSES_READ_MAX, readPausedSandboxes } from "../src/console/paused-sandboxes.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { cardText } from "./helpers/card-structure.mjs";
import { SANDBOX_HOSTS_FIXTURE, hostRow, sandboxFixture, waitingDeployment, waitingRow } from "./helpers/sandbox-goldens.mjs";

/**
 * Every sandbox that waits for a person's answer, on Runs > Sandboxes (#1360, the WorkSandboxesCalm card's `p-wsbc-paused`; the wait is
 * #1567's): the page's own load over a deployment that answers what the real reader answers.
 */
const HOUR = 3_600_000;
const query = parsePageQuery("sandboxes", "").query;
async function page(waits, { role = "operator", readOnly = false, chat = false } = {}) {
  const deps = { now: () => NOW, fleet: { parkedCount: async () => 0, ...waits }, sandboxes: { hosts: () => ({ config: SANDBOX_HOSTS_FIXTURE }), read: async () => sandboxFixture() } };
  const data = await loadPageData("sandboxes", query, deps, { role, readOnly, ...(chat ? { chat: true } : {}) });
  const markup = String((await renderPage("sandboxes", { data, query, session: { role, name: "ops" }, readOnly })).html);
  const panel = markup.split('id="p-wsbc-paused" data-panel>')[1]?.split("</section>")[0] ?? "";
  return { data, markup, panel, said: cardText(panel).replace(/\s+/g, " ").trim(), rows: panel.split(/<div><p class="wf-say">/).slice(1).map((r) => cardText(r).replace(/\s+/g, " ").trim()) };
}
const actions = (markup) => [...markup.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
const ask = async (read, fallback) => { try { return await read(); } catch { return fallback; } };

test("each one says its task, its state in the task page's words, its time, its memory, its lock and what can be done", async () => {
  const { rows, panel, said, data } = await page(waitingDeployment());
  assert.equal(rows.length, 5);
  const [lock, asleep, paused, sent, turn] = rows;
  assert.match(lock, /^web#502 on build3, keeps 8 GiB of memory, attempt gh-wait2 Holds a lock pi keeps its place for 12 minutes It holds staging-stack, and 2 jobs wait for it\./);
  assert.match(asleep, /^web#503 on mini1, keeps no memory, .*Asleep pi keeps its place for 19h/);
  assert.match(paused, /^web#501 on mini1, keeps 4 GiB of memory, .*Paused pi keeps its place for 23h 34m/);
  assert.ok(paused.includes(PAUSE_WORDS.paused) && paused.includes("Keep a day longer Free it now"));
  assert.ok(sent.startsWith("web#504 ") && sent.includes(PAUSE_WORDS.sent), sent);
  // One whose answer was sent and that waits its turn is in no list of questions: its host's row names it, and its question its task.
  assert.match(turn, /^api#131 on build3, how much memory it keeps is not known, attempt gh-wait5 Gave its turn/);
  assert.ok(said.includes(SANDBOX_WORDS.pausedWhy), "why it is no kept workspace");
  assert.match(panel, /href="\/tasks\/[^"]*501"/);
  assert.doesNotMatch(panel, /pi-dispatch-open:|sandbox-pin/, "nobody can open a shell in one");
  assert.deepEqual([...new Set(actions(panel))].sort(), ["question-free", "question-keep"]);
  assert.equal(actions(panel).filter((a) => a === "question-keep").length, 3, "not where nothing can be added, nor once an answer was sent");
  assert.equal(dataUnread(data, "sandboxes", "operator"), false);
});

test("none that waits is one quiet line; not read is said and marked, and never none", async () => {
  const none = await page(waitingDeployment({ parked: [], hosts: [hostRow("mini1", [])] }));
  assert.equal(none.said, `${SANDBOX_WORDS.paused} ${SANDBOX_WORDS.pausedNone}`);
  assert.equal(dataUnread(none.data, "sandboxes", "operator"), false);
  const empty = { parked: [], hosts: [hostRow("mini1", [])] };
  const cases = {
    "no snapshot": { ...waitingDeployment(), snapshot: async () => { throw new Error("ECONNREFUSED"); } },
    "the questions": waitingDeployment({ ...empty, snapshot: { parkedUnreachable: "the question store could not be read" } }),
    "the registry": waitingDeployment({ ...empty, snapshot: { queue: { fleetDegraded: "ECONNREFUSED", pausedState: false } } }),
    "one host's jobs": waitingDeployment({ parked: [], hosts: [hostRow("mini1", null, { jobsUnreadable: true })] }),
    "one wait": waitingDeployment({ parked: [waitingRow(1)], hosts: [], pauses: { 1: { id: "1".repeat(64), unread: true } } }),
  };
  for (const [what, waits] of Object.entries(cases)) {
    const got = await page(waits);
    assert.match(got.said, /could not be read/, what);
    assert.ok(!got.said.includes(SANDBOX_WORDS.pausedNone), what);
    assert.equal(dataUnread(got.data, "sandboxes", "operator"), true, what);
  }
  // A console whose fleet knows of no wait draws no card, as it did.
  assert.equal((await page({})).panel, "");
});

test("a wait of an earlier ask is not listed as this one's, nor one whose word ran out or that is over", async () => {
  const one = async (over) => (await page(waitingDeployment({ parked: [waitingRow(1, over.row)], hosts: over.hosts ?? [], pauses: { 1: { id: "1".repeat(64), generation: 1, state: "paused", live: true, runId: "gh-wait1", host: "mini1", since: NOW - HOUR, until: NOW + HOUR, keep: true, lock: null, hold: null, ...over.pause } }, questions: over.questions ?? {} })));
  assert.equal((await one({})).rows.length, 1);
  assert.equal((await one({ row: { question: { ...waitingRow(1).question, generation: 2 } } })).rows.length, 0);
  assert.equal((await one({ pause: { state: "closed", live: false, why: "time" } })).rows.length, 0);
  // The same of one no list of questions holds: its question was asked again since.
  const host = [hostRow("mini1", [{ id: "gh-wait1", p: "web", m: 1024, c: 100, at: NOW - HOUR, w: true }])];
  const gone = async (generation, state = "answered") => page(waitingDeployment({ parked: [], hosts: host, questions: { ["1".repeat(64)]: { question: { id: "1".repeat(64), state, generation, kind: "github", target: "acme/web#501" } } } }));
  assert.equal((await gone(1)).rows.length, 1);
  assert.equal((await gone(2)).rows.length, 0);
  // One a person withdrew has no answer to go on with: its sandbox closes, and there is nothing left to do about it.
  for (const state of ["withdrawn", "closed", "expired", "superseded"]) {
    const over = await gone(1, state);
    assert.match(over.rows[0], /Closing Its question is closed/, state);
    assert.doesNotMatch(over.rows[0], /Answered|goes on with/, state);
    assert.deepEqual(actions(over.panel), [], state);
  }
  assert.match((await gone(1)).rows[0], /Answered/);
  // Whether it was answered is its question's to say: one that could not be read is not called answered.
  const unasked = await page(waitingDeployment({ parked: [], hosts: host, questions: { ["1".repeat(64)]: { unreachable: true } } }));
  assert.match(unasked.rows[0], /its task is not known Paused pi keeps its place/);
  assert.doesNotMatch(unasked.rows[0], /Answered/);
  // Its host says it waits and no worker says a word of it: that is said, and it is not "none".
  const silent = await page(waitingDeployment({ parked: [], hosts: host, pauses: { 1: null } }));
  assert.match(silent.said, /mini1 says that gh-wait1 waits, and its worker says no more of it yet\./);
  assert.ok(!silent.said.includes(SANDBOX_WORDS.pausedNone));
});

test("a recovery that waits is one row: its host names the recovery and its worker the run", async () => {
  const waits = waitingDeployment({ parked: [waitingRow(1, { jobId: "gh-wait1.r1" })], hosts: [hostRow("mini1", [{ id: "gh-wait1.r1", p: "web", m: 1024, c: 100, at: NOW - HOUR, w: true }])] });
  const { rows } = await page(waits);
  assert.equal(rows.length, 1);
  assert.match(rows[0], /keeps 1 GiB of memory, attempt gh-wait1\.r1/);
});

test("the reads are bounded, the ones a host names first, and what was left out is said", async () => {
  const rows = Array.from({ length: PAUSES_READ_MAX + 7 }, (_, i) => waitingRow(1, { jobId: `gh-ask${i}`, question: { ...waitingRow(1).question, id: i.toString(16).padStart(64, "0") } }));
  const last = rows.at(-1), asked = [];
  const fleet = {
    ...waitingDeployment({ parked: rows, hosts: [hostRow("mini1", [{ id: last.jobId, p: "web", m: 1024, c: 100, at: NOW - HOUR, w: true }], { jobsMore: 3 })] }),
    questionPause: { read: async (id) => { asked.push(id); return { pause: id === last.question.id ? { id, generation: 1, state: "paused", live: true, runId: last.jobId, host: "mini1", since: NOW - HOUR, until: NOW + HOUR, keep: true, lock: null, hold: null } : null }; }, ofRun: async () => ({ pause: null }) },
  };
  const got = await readPausedSandboxes(fleet, ask);
  assert.equal(asked.length, PAUSES_READ_MAX);
  assert.equal(asked[0], last.question.id);
  assert.deepEqual([got.rows.length, got.cut, got.hostsMore], [1, 7, 3]);
  const { said, data } = await page(fleet);
  assert.match(said, /1 shown .*7 more open questions were not looked at\. The hosts did not name 3 of their jobs\. The list may lack one that waits\./);
  assert.equal(dataUnread(data, "sandboxes", "operator"), false, "a bound is an answer, not a read that failed");
});

test("a read-only console reads the same facts and offers nothing; a viewer has no such page, and an agent and the fleet chat are told of no wait", async () => {
  const readOnly = await page(waitingDeployment(), { readOnly: true });
  assert.equal(readOnly.rows.length, 5);
  assert.deepEqual(actions(readOnly.panel), []);
  for (const [who, opts] of [["viewer", { role: "viewer" }], ["agent", { role: "agent" }], ["the fleet chat", { chat: true }]]) {
    const got = await page(waitingDeployment(), opts);
    assert.equal(got.data.pausedSandboxes, undefined, who);
    assert.equal(got.panel, "", who);
    assert.doesNotMatch(got.markup, /gh-wait1/, who);
  }
});

test("a job whose sandbox waits holds no slot on System, and is not called one that works", async () => {
  const { systemHealth, systemMachines } = await import("../src/console/panels/system.mjs");
  const jobs = [{ id: "gh-1", p: "web", m: 1024, c: 100, at: NOW }, { id: "gh-2", p: "web", m: 1024, c: 100, at: NOW, w: true }];
  const s = { queue: { workers: 1, fleetDegraded: null }, active: [], queueCounts: [{ queue: "pi-jobs@mini1", paused: false, counts: { waiting: 0, active: 2 } }], hostBudgets: [hostRow("mini1", jobs)], doctor: { hosts: [] } };
  const draw = (role, render = systemHealth) => String(render({ role, now: NOW, query: {}, env: {}, data: { snapshot: s } }));
  const said = cardText(draw("operator")).replace(/\s+/g, " ");
  assert.equal(cardText(draw("operator", systemMachines)).replace(/\s+/g, " ").trim(), "Machines 1 of 3 slots busy Fleet mini1 2 free");
  assert.match(said, /1 sandbox waits for an answer and holds no slot/);
  assert.match(said, /2 running, the ones that wait for an answer included/);
  assert.match(draw("operator"), /href="\/runs\/sandboxes#p-wsbc-paused"/);
  assert.doesNotMatch(draw("viewer"), /\/runs\/sandboxes/, "that page is an operator's");
});

test("nor on Fleet and a host's own page, where it is no running job", async () => {
  const { hostRoom, hostJobsList } = await import("../src/console/panels/host.mjs");
  const { fleetMachines } = await import("../src/console/panels/fleet.mjs");
  const jobs = [{ id: "gh-1", p: "web", m: 1024, c: 100, at: NOW }, { id: "gh-2", p: "web", m: 1024, c: 100, at: NOW, w: true }];
  const host = { ...hostRow("mini1", jobs), ttlAgeMs: 5_000, consumerHealth: { state: "healthy", at: NOW } };
  const active = jobs.map((j) => ({ jobId: j.id, id: j.id, host: "mini1", queue: "pi-jobs@mini1", target: `acme/${j.id}#1` }));
  const s = { queue: { workers: 1, fleetDegraded: null }, active, queueCounts: [], hostBudgets: [host], doctor: { hosts: [] }, waiting: { rows: [] } };
  const v = { role: "operator", now: NOW, query: { name: "mini1" }, env: {}, data: { host, snapshot: s, active } };
  assert.match(cardText(String(hostRoom(v))).replace(/\s+/g, " "), /Slots 1 of 3 taken .*1 sandbox waits for an answer and keeps 1 GiB, and no slot or CPU\./);
  const rows = String(hostJobsList(v)).split("<tr").filter((r) => /gh-[12]\b/.test(r)).map((r) => cardText(`<tr${r}`));
  assert.deepEqual(rows.map((r) => [/gh-2/.test(r), /Waits for your answer/.test(r), /\bWorking\b/.test(r)]), [[false, false, true], [true, true, false]]);
  const fleet = String(fleetMachines(v)), alone = String(fleetMachines({ ...v, data: { ...v.data, snapshot: { ...s, hostBudgets: [{ ...host, jobs: [jobs[0]] }] } } }));
  const dots = (markup) => /<ul class="mslots?[^"]*"[^>]*>[\s\S]*?<\/ul>/.exec(markup)?.[0];
  assert.ok(dots(fleet), "the slots are drawn");
  assert.equal(dots(fleet), dots(alone), "as where that job is not there");
  assert.deepEqual(["run", "free"].map((kind) => fleet.split(`mslot__s--${kind}`).length - 1), [1, 2]);
});
