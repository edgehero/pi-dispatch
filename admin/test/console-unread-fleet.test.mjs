import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { PAGES, pagePanels, loadPageData, renderPage } from "../src/console/pages.mjs";
import { HOSTS_UNREAD, HOSTS_UNREAD_TEXT, NO_BEAT_READ, REGISTRY_PART_TEXT, beatFresh, hostsUnread } from "../src/console/panels/common.mjs";
import { FLEET_WORDS, HOSTS_LAST_EMPTY_TEXT, HOSTS_PART_EMPTY_TEXT } from "../src/console/panels/fleet.mjs";
import { ACTIVE_PARTIAL_TEXT, ACTIVE_UNREAD_TEXT, QUEUES_UNREAD_TEXT, STALLS_UNREAD } from "../src/console/panels/jobs.mjs";
import { VENUES_WORDS } from "../src/console/panels/venues.mjs";
import { beatAgeOf, firstRunState } from "../src/doctor-view.mjs";
import { stateOf } from "../src/console/live.mjs";
import { runRefused } from "../src/console/panels/run-live.mjs";
import { LAST_SEEN_WORDS } from "../src/console/panels/overview.mjs";
import { HOST_ACTIVE_UNREAD_TEXT } from "../src/console/panels/host.mjs";
import { dataUnread } from "../src/console/panels/common.mjs";
import { toolActionRequest } from "../src/tool-actions.mjs";
import { HOSTS_EMPTY, REGISTRY_UNREAD_TEXT, RUNNING_EMPTY, RUNNING_UNREAD_TITLE } from "../src/console/panels/overview.mjs";
import { MODELS_WORDS } from "../src/console/panels/models.mjs";
import { modelsViewOf, readModelsView } from "../src/models-view.mjs";
import { FLEET_CARD_SNAPSHOT } from "./helpers/fleet-goldens.mjs";
import { OVERVIEW_CALM, firstRun, overviewSnapshot } from "./helpers/panel-goldens.mjs";
import { consoleModelsFixture } from "./helpers/models-goldens.mjs";

/**
 * An unread value is not an empty one on Fleet, the overview and Models (issue #962), in both directions: a read that
 * failed says "not known", and a read that showed emptiness keeps its true empty sentence. Canned snapshots at a fixed
 * instant; nothing here reads a Valkey.
 */

const OP = { name: "ops", role: "operator" };
/** The words of some markup, tags and the scripts' own text dropped. */
const wordsOf = (markup) => String(markup).replace(/<(script|style|template)\b[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
/** A page's panels over `snapshot`, as words by panel id. */
async function panelsOf(page, snapshot, session = OP) {
  const panels = await pagePanels(page, { query: {}, session, data: { page, now: NOW, env: {}, snapshot }, readOnly: false });
  return Object.fromEntries(panels.map((p) => [p.id, wordsOf(p.html)]));
}
/**
 * Issue #1356: the overview's panels with the System page's and the Timeline page's, which hold what it drew until then
 * (Running, the hosts, the timeline).
 */
const homeAndSystemOf = async (snapshot, session = OP) => ({ ...(await panelsOf("timeline", snapshot, session)), ...(await panelsOf("system", snapshot, session)), ...(await panelsOf("overview", snapshot, session)) });
const all = (panels) => Object.values(panels).join(" ");
const snap = FLEET_CARD_SNAPSHOT;
const degraded = { ...snap().queue, fleetDegraded: "registry" };

/** Fleet's pages over one snapshot, as words by panel id: Machines, Jobs and Venues (issue #1361). */
const fleetPagesOf = async (snapshot) => ({ ...(await panelsOf("fleet", snapshot)), ...(await panelsOf("jobs", snapshot)), ...(await panelsOf("venues", snapshot)) });

test("Fleet over a registry that was never read says the machines could not be read: none is said to be missing, no count of them or their beats, and no venue is on none", async () => {
  const p = await fleetPagesOf(snap({ hostBudgets: [], queue: degraded, hostsReadAt: null, doctor: { unreachable: "registry" } }));
  const text = all(p);
  for (const never of ["No machine is registered", "0 beating", "shared by 0 machines", " Docker none", "as it was last seen", HOSTS_LAST_EMPTY_TEXT]) assert.ok(!text.includes(never), never);
  for (const id of ["p-wfc-machines", "p-wfc-state", "p-wjc-pause"]) assert.ok(p[id].includes(HOSTS_UNREAD_TEXT), p[id]);
  assert.ok(p["p-wjc-qall"].includes(`shared; its machines are ${HOSTS_UNREAD}`), p["p-wjc-qall"]);
  assert.ok(p["p-wvc-all"].includes(`Docker ${VENUES_WORDS.unread}`), "which machine allows a venue is not known");
  // Only the shared queue was counted, so the numbers are floors and the queues say what they leave out.
  assert.match(p["p-wjc-pause"], /Running: at least 4 .*Delayed and held: at least 3 /);
  assert.ok(p["p-wjc-qall"].includes(QUEUES_UNREAD_TEXT));
});

test("Fleet over a registry that was read and is empty keeps its true empty sentences", async () => {
  const p = await fleetPagesOf(snap({ hostBudgets: [], doctor: { hosts: [], more: 0 } }));
  assert.ok(p["p-wfc-machines"].includes(FLEET_WORDS.none), p["p-wfc-machines"]);
  assert.ok(p["p-wjc-qall"].includes("shared by 0 machines"));
  assert.ok(p["p-wvc-all"].includes("Docker none none"));
  assert.match(p["p-wjc-pause"], /Pause everything 3 workers connected, no machine registered .*Running: 4 .*Delayed and held: 3 /);
  assert.ok(!all(p).includes("at least") && !p["p-wjc-qall"].includes(QUEUES_UNREAD_TEXT), "every queue was read: whole numbers");
  assert.ok(!all(p).includes(HOSTS_UNREAD) && !all(p).includes(HOSTS_UNREAD_TEXT), "nothing here was unread");
});

test("Fleet over a registry read before and not now keeps the machines last seen and says so; a last read that showed none is said as last read", async () => {
  const kept = await fleetPagesOf(snap({ queue: degraded, hostsReadAt: NOW - 3_600_000 }));
  assert.ok(kept["p-wfc-state"].includes(REGISTRY_UNREAD_TEXT) && kept["p-wjc-pause"].includes(REGISTRY_UNREAD_TEXT) && kept["p-wvc-all"].includes(REGISTRY_UNREAD_TEXT));
  assert.ok(kept["p-wfc-machines"].includes(`build3 ${FLEET_WORDS.asLastSeen}`), "the rows as last seen");
  assert.ok(!all(kept).includes(HOSTS_UNREAD_TEXT), "not the never-read sentence");
  const none = await panelsOf("fleet", snap({ hostBudgets: [], queue: degraded, hostsReadAt: NOW - 3_600_000 }));
  assert.ok(none["p-wfc-machines"].includes(HOSTS_LAST_EMPTY_TEXT) && !none["p-wfc-machines"].includes(FLEET_WORDS.none), none["p-wfc-machines"]);
});

test("Jobs' schedules: a stall counter that was not read is not known, never 0 of the cap; one that was read, or a schedule that never stalled, keeps its number", async () => {
  const unread = await panelsOf("jobs", snap({ schedulerStalls: { "nightly-tidy": null, "pm-weekly": 2 } }));
  assert.ok(unread["p-wjc-schedall"].includes(STALLS_UNREAD) && unread["p-wjc-schedall"].includes("2 of 3") && !unread["p-wjc-schedall"].includes("0 of 3"), unread["p-wjc-schedall"]);
  const read = await panelsOf("jobs", snap({ schedulerStalls: { "nightly-tidy": 0 } }));
  assert.equal(read["p-wjc-schedall"].split("0 of 3").length - 1, 2, "a read 0, and no key at all: both 0");
  assert.ok(!read["p-wjc-schedall"].includes(STALLS_UNREAD));
});

test("running jobs on Jobs: a list no queue answered for says they are not known; a read, empty list says Nothing is running; a part read is a floor", async () => {
  const active = async (over) => (await panelsOf("jobs", snap({ hostBudgets: [], ...over })))["p-wjc-active"];
  const lost = await active({ active: [], activeUnreachable: true });
  assert.ok(lost.includes(ACTIVE_UNREAD_TEXT) && lost.includes("Running, as a table not known"), lost);
  assert.ok(!lost.includes("Nothing is running"));
  const empty = await active({ active: [], activeUnreachable: false });
  assert.ok(empty.includes("Running, as a table 0 Nothing is running.") && !empty.includes(ACTIVE_UNREAD_TEXT), empty);
  assert.ok((await active({ active: [] })).includes("Nothing is running."), "a snapshot without the flag reads as it did");
  const one = [{ jobId: "gh-e802", queue: "pi-jobs@build3", startedAt: NOW - 60_000, host: "build3", project: "web", progress: null }];
  const part = await active({ active: one, activeUnreachable: true });
  assert.ok(part.includes("Running, as a table at least 1 ") && part.includes(ACTIVE_PARTIAL_TEXT) && part.includes("gh-e802"), part);
  const whole = await active({ active: one });
  assert.ok(whole.includes("Running, as a table 1 ") && !whole.includes("at least") && !whole.includes(ACTIVE_PARTIAL_TEXT), whole);
});

test("the overview: unread running jobs are not known in Running, the headline and the timeline's notes; a read, empty list says nothing is running", async () => {
  const lost = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, active: [], activeUnreachable: true }));
  assert.match(lost["p-wsc-now"], /What runs is not known,/);
  assert.match(lost["p-wsc-machines"], /The running jobs could not be read, so what runs is not known\./);
  assert.ok(!all(lost).toLowerCase().includes(RUNNING_EMPTY.title), "nowhere 'nothing is running'");
  assert.ok(lost["p-headline"].toLowerCase().includes(RUNNING_UNREAD_TITLE), lost["p-headline"]);
  assert.ok(lost["p-wrtc-chart"].includes("The running jobs could not be read, so runs under way may be missing."), "the timeline says its picture may miss runs");
  const empty = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, active: [], activeUnreachable: false }));
  assert.ok(empty["p-headline"].toLowerCase().includes(RUNNING_EMPTY.title), empty["p-headline"]);
  assert.match(empty["p-wsc-now"], /Nothing is running,/);
  assert.ok(!all(empty).includes("running jobs could not be read") && !all(empty).toLowerCase().includes(RUNNING_UNREAD_TITLE));
  const part = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, active: [{ jobId: "gh-e802", queue: "pi-jobs", startedAt: NOW - 60_000 }], activeUnreachable: true }));
  assert.match(part["p-wsc-now"], /At least 1 job is running,/);
  assert.match(part["p-wsc-machines"], /Not every queue's running jobs could be read, so more may be running\./);
  assert.ok(part["p-headline"].includes("At least 1 job running") || part["p-headline"].includes("at least 1 job running"), part["p-headline"]);
});

test("the overview over a registry that was never read says the hosts are not known, not 'as it was last seen' and not that none is registered", async () => {
  const never = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, hostBudgets: [], queue: { ...overviewSnapshot().queue, fleetDegraded: "registry" }, hostsReadAt: null }));
  for (const id of ["p-wsc-look", "p-wsc-machines"]) {
    assert.ok(never[id].includes(HOSTS_UNREAD_TEXT), never[id]);
    assert.ok(!never[id].includes(REGISTRY_UNREAD_TEXT) && !never[id].includes(HOSTS_EMPTY.body), never[id]);
  }
  const seen = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, queue: { ...overviewSnapshot().queue, fleetDegraded: "registry" }, hostsReadAt: NOW - 60_000 }));
  assert.ok(seen["p-wsc-look"].includes(REGISTRY_UNREAD_TEXT) && !seen["p-wsc-look"].includes(HOSTS_UNREAD_TEXT), seen["p-wsc-look"]);
  assert.match(seen["p-wsc-health"], /^\s*Health, queues and pauses as last seen/);
  assert.match(seen["p-wsc-machines"], /^\s*Machines busy slots not known/);
  for (const id of ["p-wsc-machines", "p-wsc-health"]) assert.ok(!seen[id].includes(HOSTS_UNREAD_TEXT), seen[id]);
});

// Issue #1062: a registry that answered with some hosts' rows not read in time was read in part. Its rows that answered
// are drawn and dated by that read (`hostsReadAt`); no surface says the registry or the hosts could not be read.
const partQueue = (over = {}) => ({ ...snap().queue, fleetDegraded: "1 of 4 host rows not read", registryReadInPart: true, ...over });
const COULD_NOT = [REGISTRY_UNREAD_TEXT, HOSTS_UNREAD_TEXT, HOSTS_UNREAD, "The host registry could not be read", "Registry not read"];

test("the pages' sentence for a registry read in part promises nothing about waiting: a row Valkey answers with an error is not read on the next try either (#1036)", () => {
  assert.doesNotMatch(REGISTRY_PART_TEXT, /in time|try again|once Valkey answers|did not answer/);
  // And it says "as it was last seen" only of a host that was read before: one never read here has no row at all.
  assert.equal(REGISTRY_PART_TEXT, "The machine registry was read in part: some machines' rows were not read. A machine read before is as it was last seen, and one never read here has no row.");
});

test("/fleet and the overview over a registry read in part say so, draw the rows that were read, and never say it could not be read (#1062)", async () => {
  const fleet = await fleetPagesOf(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000 }));
  assert.ok(fleet["p-wfc-machines"].includes("build3"), fleet["p-wfc-machines"]);
  for (const id of ["p-wfc-state", "p-wjc-pause"]) assert.ok(fleet[id].includes("Read in part") && fleet[id].includes(REGISTRY_PART_TEXT), fleet[id]);
  assert.ok(fleet["p-wvc-all"].includes(REGISTRY_PART_TEXT), fleet["p-wvc-all"]);
  for (const never of COULD_NOT) assert.ok(!all(fleet).includes(never), never);
  // No row answered: said as such, never "No host was registered" nor "No host is registered".
  const empty = await panelsOf("fleet", snap({ hostBudgets: [], queue: partQueue(), hostsReadAt: NOW - 1_000 }));
  assert.ok(empty["p-wfc-machines"].includes(HOSTS_PART_EMPTY_TEXT), empty["p-wfc-machines"]);
  for (const never of [HOSTS_LAST_EMPTY_TEXT, FLEET_WORDS.none, ...COULD_NOT]) assert.ok(!all(empty).includes(never), never);
  const overview = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, queue: { ...overviewSnapshot().queue, fleetDegraded: "1 of 4 host rows not read", registryReadInPart: true }, hostsReadAt: NOW - 1_000 }));
  assert.ok(overview["p-wsc-look"].includes(REGISTRY_PART_TEXT), overview["p-wsc-look"]);
  assert.match(all(overview), /The machine registry was read in part(, so| and the queue sees no worker connected, so) failing doctors are not counted/);
  for (const never of COULD_NOT) assert.ok(!all(overview).includes(never), never);
});

test("hostsUnread is false over a registry read in part, even with no hostsReadAt: its rows were read (#1062)", () => {
  assert.equal(hostsUnread({ queue: { fleetDegraded: "1 of 2 host rows not read", registryReadInPart: true }, hostsReadAt: null }), false);
  assert.equal(hostsUnread({ queue: { fleetDegraded: "ECONNREFUSED" }, hostsReadAt: null }), true, "one never read stays unread");
});

test("the host page and the first run's worker step over a registry read in part: a row it read is as read now, one it did not is said so (#1062)", async () => {
  const host = async (name, snapshot) => (await pagePanels("host", { query: { name }, session: OP, data: { page: "host", now: NOW, env: {}, snapshot }, readOnly: false })).map((p) => wordsOf(p.html)).join(" ");
  const read = await host("build3", snap({ queue: partQueue(), hostsReadAt: NOW - 1_000 }));
  for (const never of [REGISTRY_PART_TEXT, ...COULD_NOT]) assert.ok(!read.includes(never), never);
  const notRead = await host("build3", snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: snap().hostBudgets.map((h) => (h.name === "build3" ? { ...h, notRead: true } : h)) }));
  assert.ok(notRead.includes(REGISTRY_PART_TEXT), notRead);
  const absent = await host("hostz", snap({ queue: partQueue(), hostsReadAt: NOW - 1_000 }));
  assert.ok(absent.includes(REGISTRY_PART_TEXT) && !absent.includes("This host has no live registry row"), absent);
  for (const never of COULD_NOT) assert.ok(!absent.includes(never), never);
  // A row read now that beats says a worker runs; with only kept rows, whether one does is not known, read in part.
  const beat = (h) => ({ ...h, ttlAgeMs: 5_000 });
  const worker = (hostBudgets) => firstRunState(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets }), { session: { role: "operator" } }).steps.find((s) => s.id === "worker");
  assert.equal(worker(snap().hostBudgets.map(beat)).state, "ready");
  const kept = worker(snap().hostBudgets.map((h) => ({ ...beat(h), notRead: true })));
  assert.deepEqual([kept.state, kept.sentence], ["check", ["The host registry was read in part, so whether a worker runs is not known."]]);
});

test("over a registry read in part a row it did not read is not counted, dated or drawn as current, and a row it read is (#1062)", async () => {
  const notRead = (rows, name) => rows.map((h) => (h.name === name ? { ...h, notRead: true } : h));
  // Fleet: the beats are a floor over the rows read; wholly unread is not known at all.
  const rows = notRead(snap().hostBudgets, "build3");
  const fleet = await fleetPagesOf(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows }));
  const beating = rows.filter((h) => { const age = beatAgeOf(h); return age !== null && age <= 60_000; }).length;
  assert.ok(beating < snap().hostBudgets.filter((h) => { const age = beatAgeOf(h); return age !== null && age <= 60_000; }).length, "the kept row is not counted (vacuous otherwise)");
  assert.match(fleet["p-wjc-pause"], new RegExp(`at least ${beating} of \\d+ machines? beating`), fleet["p-wjc-pause"]);
  // A row it read draws its slots, its jobs known; only the row it did not read has them not known.
  // A card says it with a full stop, a machine on a line without.
  const notKnown = (text) => text.split("As last seen").length - 1;
  assert.equal(notKnown(fleet["p-wfc-machines"]), 1, fleet["p-wfc-machines"]);
  assert.equal(fleet["p-wfc-machines"].split(FLEET_WORDS.asLastSeen).length - 1, 1, fleet["p-wfc-machines"]);
  const unread = await fleetPagesOf(snap({ queue: degraded, hostsReadAt: NOW - 3_600_000 }));
  assert.equal(notKnown(unread["p-wfc-machines"]), snap().hostBudgets.length, "wholly unread: no row's slots are known");
  // A floor of 0 is said as no beat read, never "at least 0".
  const noBeat = await fleetPagesOf(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows.map((h) => ({ ...h, ttlAgeMs: undefined, beatAt: undefined, staleMs: 600_000 })) }));
  assert.ok(noBeat["p-wjc-pause"].includes(NO_BEAT_READ), noBeat["p-wjc-pause"]);
  assert.doesNotMatch(all(noBeat), /at least 0/);
  assert.match(unread["p-wjc-pause"], /its machines were not read whole/);
  // The overview: the row read is current (its beat's age and its slots), the row not read is "as last seen".
  // The rows' own words, as a word: the banner's sentence says "was last seen" of a host read before.
  const lastSeenCount = (text) => text.split(new RegExp(`\\b${LAST_SEEN_WORDS}`)).length - 1;
  const base = overviewSnapshot({ ...OVERVIEW_CALM });
  const partRows = notRead(base.hostBudgets, "build3");
  const part = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, queue: { ...base.queue, fleetDegraded: "1 of 2 host rows not read", registryReadInPart: true }, hostsReadAt: NOW - 1_000, hostBudgets: partRows }));
  assert.equal(lastSeenCount(part["p-wsc-health"]), 1, part["p-wsc-health"]);
  assert.match(part["p-wsc-health"], new RegExp(`at least ${partRows.filter((h) => beatFresh(h)).length} beating`));
  assert.match(part["p-wsc-health"], /build3 [^]*?as last seen/, "the row not read is as last seen");
  assert.match(part["p-wsc-health"], /mini1 [^]*?beat \d+s ago/, "the row read is drawn with its beat's age");
  // The row read draws its free slots, the row not read is as last seen.
  assert.match(part["p-wsc-machines"], /build3 .*?As last seen mini1 .*?\d+ free/i, part["p-wsc-machines"]);
  // No row read beats and the queue sees no worker: whether one is online is not known, never judged on "at least 0".
  const silent = partRows.map((h) => ({ ...h, ttlAgeMs: undefined, beatAt: undefined, staleMs: 600_000 }));
  const quiet = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, queue: { ...base.queue, workers: 0, fleetDegraded: "1 of 2 host rows not read", registryReadInPart: true }, hostsReadAt: NOW - 1_000, hostBudgets: silent }));
  assert.ok(quiet["p-wsc-health"].includes(NO_BEAT_READ) && !(quiet["p-wsc-health"] + quiet["p-wsc-machines"]).includes("at least 0"), quiet["p-wsc-health"]);
  assert.ok(quiet["p-whc-you"].includes("The machine registry was read in part and the queue sees no worker connected, so failing doctors are not counted and whether a worker is online is not known."), quiet["p-whc-you"]);
  const whole = await homeAndSystemOf(overviewSnapshot({ ...OVERVIEW_CALM, queue: { ...base.queue, fleetDegraded: "registry" }, hostsReadAt: NOW - 60_000 }));
  assert.ok(lastSeenCount(whole["p-wsc-health"]) > base.hostBudgets.length, "wholly unread: every row and the head are as last seen");
  assert.equal(whole["p-wsc-machines"].split("As last seen").length - 1, base.hostBudgets.length);
  assert.doesNotMatch(whole["p-wsc-health"], /mini1 beat \d+s ago/, "and no row is drawn with a beat of now");
  // dispatch_hosts' and the state API's age, the host page and the run page's heartbeat: none from a row not read.
  const state = stateOf(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows }), "operator", { now: NOW });
  assert.equal(state.hosts.find((h) => h.name === "build3").lastBeatAgeMs, null);
  assert.notEqual(state.hosts.find((h) => h.name !== "build3").lastBeatAgeMs, null);
  const host = (await pagePanels("host", { query: { name: "build3" }, session: OP, data: { page: "host", now: NOW, env: {}, snapshot: snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows }) }, readOnly: false })).map((p) => wordsOf(p.html)).join(" ");
  assert.ok(host.includes("It is drawn as it was last seen. Its beat, slots and jobs are not known.") && host.includes("The machine registry was read in part") && !/Last heartbeat \d|Late\.|its row, \d/.test(host), host);
  const record = { jobId: "gh-1062", kind: "github", target: "acme/api#1", outcome: "policy", reason: "backend-floor", host: "build3", backend: "podman", budgetReserved: false, tokens: null, exitCode: null, startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW - 30_000).toISOString() };
  const run = wordsOf(runRefused({ data: { run: { record }, snapshot: snap({ queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows }) }, role: "operator", env: {}, query: { id: "gh-1062" }, now: NOW, readOnly: false }));
  assert.ok(run.includes("Its machine build3, not read this time: the host registry was read in part"), run);
  // The day's window is not in this data, and the card says so of the count alone.
  assert.equal(run.split("could not be read").length - 1, 1, run);
});

test("the host page's headline over a registry read in part says the host is not known, never that it has no row (#1062)", async () => {
  const page = async (snapshot) => wordsOf((await renderPage("host", { query: { name: "hostz" }, session: OP, data: { page: "host", now: NOW, env: {}, snapshot }, readOnly: false, theme: null, maxStreams: 4 })).html);
  const part = await page(snap({ queue: partQueue(), hostsReadAt: NOW - 1_000 }));
  assert.ok(/It was not read .*Nothing here says whether hostz is live, late or gone\./.test(part), part.slice(0, 800));
  assert.ok(!part.includes("No machine of that name") && !part.includes("It is gone"));
  assert.ok((await page(snap())).includes("No machine of that name"), "a whole read says so");
});

// ---- /models ----------------------------------------------------------------------------------------------------------

const READS = { triggers: () => '{"triggers":[]}', projects: () => null, limits: () => null, overlay: () => null, records: () => [] };

test("readModelsView does not read again a snapshot its caller could not read; a caller with none has it read once", async () => {
  let asked = 0;
  const fleet = { snapshot: async () => { asked += 1; throw new Error("Valkey does not answer"); }, runsPage: async () => ({ runs: [], mirror: "unreachable", next: null }) };
  const failed = await readModelsView({ now: NOW, snapshot: null, fleet, reads: READS });
  assert.equal(asked, 0, "null is the caller's failed read: a second one only stacks a second timeout");
  assert.deepEqual([failed.waitingUnread, failed.proposalsUnread, failed.waiting, failed.proposals], [true, true, [], []]);
  const own = await readModelsView({ now: NOW, fleet, reads: READS });
  assert.equal(asked, 1, "no snapshot given: read here, once");
  assert.deepEqual([own.waitingUnread, own.proposalsUnread], [true, true], "and that read failing is unread too");
  const good = await readModelsView({ now: NOW, snapshot: { runs: [], waiting: { rows: [] }, doctor: { hosts: [], more: 0 }, settings: { overlay: {} } }, fleet, reads: READS });
  assert.equal(asked, 1);
  assert.deepEqual([good.waitingUnread, good.proposalsUnread, good.cooldownsUnread], [false, false, false], "a read that showed emptiness");
  const part = await readModelsView({ now: NOW, snapshot: { runs: [], waiting: { unreachable: true }, doctor: { unreachable: "timeout" }, settings: { overlay: {} } }, fleet, reads: READS });
  assert.deepEqual([part.waitingUnread, part.proposalsUnread], [true, true], "a snapshot whose own two reads failed");
  // A comparison built from records alone asked for neither list.
  assert.deepEqual([modelsViewOf({ now: NOW }).waitingUnread, modelsViewOf({ now: NOW }).proposalsUnread, modelsViewOf({ now: NOW, cooldowns: null }).cooldownsUnread], [false, false, true]);
});

test("/spend/models and its Change page draw their 'No ...' sentences only over a read that showed emptiness", async () => {
  const draw = async (name, change, data = {}) => {
    const m = consoleModelsFixture(NOW);
    for (const k of ["cooldowns", "waiting", "proposals"]) m[k] = [];
    change(m);
    return wordsOf((await renderPage(name, { session: { name: "watcher", role: "viewer" }, data: { now: NOW, models: m, ...data }, query: {}, readOnly: false })).html);
  };
  const NONE = ["No model cools down.", "No job waits on a model."], NO_PROPOSAL = "Doctor names no model that should change.";
  const empty = await draw("models-all", () => {});
  for (const s of NONE) assert.ok(empty.includes(s), s);
  assert.ok((await draw("models-edit", () => {})).includes(NO_PROPOSAL));
  const all = (m) => { m.cooldownsUnread = true; m.waitingUnread = true; m.proposalsUnread = true; };
  const unread = await draw("models-all", all, { snapshot: null, readFailed: true });
  for (const s of NONE) assert.ok(!unread.includes(s), s);
  for (const s of [MODELS_WORDS.cooldownsUnread, MODELS_WORDS.waitingUnread]) assert.ok(unread.includes(s), s);
  const change = await draw("models-edit", all, { snapshot: null, readFailed: true });
  assert.ok(change.includes("What doctor said could not be read") && !change.includes(NO_PROPOSAL));
  // Each flag is its own list's.
  const one = await draw("models-all", (m) => { m.waitingUnread = true; });
  assert.ok(one.includes(NONE[0]) && !one.includes(NONE[1]) && one.includes(MODELS_WORDS.waitingUnread));
  // A list that holds rows draws them.
  const rows = await draw("models-all", (m) => { m.waiting = [{ jobId: "gh-77c1", reason: "model-cooldown", resetAt: null }]; });
  assert.ok(rows.includes("gh-77c1") && !rows.includes(NONE[1]));
});

test("the models page hands a snapshot it could not read to the view as null, so the view reads no second one", async () => {
  const seen = [];
  const down = async () => { throw new Error("Valkey does not answer"); };
  const data = await loadPageData("models", {}, { now: () => NOW, fleet: { snapshot: down }, modelsView: async (snapshot) => { seen.push(snapshot); return consoleModelsFixture(NOW); } });
  assert.deepEqual([seen, data.snapshot, data.readFailed], [[null], null, true]);
});

test("the console hands the models view the page's snapshot as it is: no default turns a caller with none into one whose read failed", () => {
  // The wiring is one line of the console's start, which no test here boots: null must stay the page's failed read and
  // undefined the caller with no snapshot (the canary sample), which the view then reads for itself.
  const cli = readFileSync(new URL("../src/console/cli.mjs", import.meta.url), "utf8");
  // The page's deadline rides beside it (issue #988), with no default either: a caller with none leaves each read its bound.
  // The file views too (issue #1073), null where the page has none: the snapshot that failed is still null.
  assert.match(cli, /const modelsView = m\.modelsView \? \(snapshot, \{ within, files = null, comparisonDays = null, history = true \} = \{\}\) => m\.modelsView\.readModelsView\(\{[^}]*\bsnapshot, files, fleet\b[^}]*\bwithin\b[^}]*\}\)/);
  assert.match(cli, /\(await modelsView\?\.\(\)\)\?\.canaries/, "the canary sample gives none");
});

test("the overview's empty timeline says nothing is running only of an active list that was read, and a first run whose list was not read says so in the lanes", async () => {
  const quiet = (over) => overviewSnapshot({ ...OVERVIEW_CALM, runsDay: { runs: [], floor: false, partial: false }, runs: [], parked: [], hostBudgets: overviewSnapshot().hostBudgets.map((h) => ({ ...h, jobs: [] })), waiting: { at: NOW, rows: [], scheduled: [], byBucket: {}, byQueue: [], truncated: false }, active: [], ...over });
  const NONE = "Nothing ran in these hours, and nothing is in line.";
  assert.ok((await panelsOf("timeline", quiet({})))["p-wrtc-chart"].includes(NONE), "read whole, and empty");
  const lost = (await panelsOf("timeline", quiet({ activeUnreachable: true })))["p-wrtc-chart"];
  assert.ok(!lost.includes(NONE) && lost.includes("The running jobs could not be read, so runs under way may be missing."), lost);
  // The first run: no lanes over a list that is read and empty; they stand where a job runs, and where whether one does is not known.
  const first = async (over) => (await panelsOf("overview", { ...firstRun(), active: [], ...over }))["p-whc-work"];
  assert.equal(await first({}), "");
  assert.notEqual(await first({ activeUnreachable: true }), "");
  assert.notEqual(await first({ active: [{ jobId: "gh-e802", queue: "pi-jobs", startedAt: NOW - 60_000 }] }), "");
});

test("dataUnread: a failed read, or a snapshot read with the registry, the active jobs or the parked runs missing; nothing else on a page with no reads of its own", () => {
  for (const data of [{ readFailed: true, snapshot: null }, { snapshot: { activeUnreachable: true } }, { snapshot: { parkedUnreachable: "timeout" } }, { snapshot: { queue: { fleetDegraded: "registry" }, hostsReadAt: null } }, { snapshot: { queue: { fleetDegraded: "registry" }, hostsReadAt: NOW } }]) assert.equal(dataUnread(data), true, JSON.stringify(data));
  for (const data of [null, undefined, {}, { parkedCount: 2 }, { snapshot: {} }, { snapshot: snap() }, { snapshot: { activeUnreachable: false, parkedUnreachable: null, queue: { fleetDegraded: null } } }]) assert.equal(dataUnread(data), false, JSON.stringify(data));
});

/**
 * The pill's marks by page (issue #988), each in the shape its reader gives it (console-pill.test.mjs holds every one
 * to the real readers and to the sentence a panel then draws): `[what, the mark over a page that is otherwise read]`.
 */
const SNAP = Object.freeze({ work: { read: "whole", lanes: {}, items: [], projects: 0, byItem: {} }, queue: { fleetDegraded: null }, failures24h: 0, waiting: { rows: [] }, failed: { rows: [], more: 0 }, doctor: { hosts: [], more: 0 }, settings: { path: "settings.json", overlay: {} }, triggers: { triggers: [] }, parked: [] });
const READ = Object.freeze({
  overview: { snapshot: SNAP },
  fault: { snapshot: SNAP, faultChanges: { rows: [], more: false } },
  "project-skills": { snapshot: SNAP, projectSkills: { places: [{ kind: "repository", state: "unread", why: "timeout" }] } },
  council: { snapshot: SNAP, councils: { rows: [], more: 0, unreadable: 1 } },
  projects: { snapshot: SNAP, projectsDelivered: { state: "ready" }, projectSplit: { state: "no-envelope" }, healthByProject: { state: "read" }, councilTallies: { web: { would: 0 } }, roadmaps: { rows: [{ project: "web", read: { current: null } }] } },
  "project-views": { snapshot: SNAP, projectViews: { views: [] }, viewReads: { lanes: true } },
  "project-home": { snapshot: SNAP, projectView: { state: "ready" }, projectsDelivered: { state: "off" }, healthByProject: { state: "read" }, projectKnowledge: { state: "read" }, councilTallies: {}, projectViews: { views: [] }, viewReads: { lanes: true } },
  "project-main": { snapshot: SNAP, mainPage: { unread: false, asks: true } },
  system: { snapshot: SNAP },
  "task-new": { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, newTask: { projects: [], project: null } },
  timeline: { snapshot: SNAP },
  fleet: { snapshot: SNAP, changes: { changing: [], ended: [] }, fleetUpgrade: { record: null } },
  "host-retire": { snapshot: SNAP, hostName: "build3", leaving: { live: true, bound: [] }, fleetUpgrade: { record: null } },
  "host-add": { snapshot: SNAP, valkeyAt: { host: "10.0.0.5" } },
  upgrade: { snapshot: SNAP, changes: { changing: [], ended: [] }, fleetUpgrade: { record: null } },
  setup: { snapshot: SNAP },
  "setup-talk": { snapshot: SNAP, setupTalk: { state: "open", talk: null } },
  parked: { snapshot: SNAP, answerer: { state: "ok", partial: false, rows: [] }, parkedChecks: {} },
  runs: { runsPage: { runs: [], next: null, mirror: "ok", truncated: false, examined: 0 }, runsWindow: { partial: false, floor: false } },
  run: { run: { record: { jobId: "gh-1", outcome: "completed" }, source: "local" }, transcript: { exists: false }, progress: { missing: true }, inbox: { found: false }, chat: { mode: "fork", says: null }, children: [], childrenIncomplete: false, hostLoads: { hosts: [], more: 0 }, workspace: { shell: null, sessionsUnknown: false, unknown: true } },
  sandboxes: { sandboxes: { hosts: [], sessions: [], sessionsUnavailable: false, noticesUnavailable: false }, browserGateways: { enabledHosts: [], sessions: [] }, hostLoads: { hosts: [], more: 0 } },
  host: { snapshot: { queue: { fleetDegraded: null }, waiting: { rows: [] }, doctor: { hosts: [] } }, host: null, hostHistory: { runs: [], records: [], mirror: "off" } },
});
const REFUSED_RECORD = { jobId: "gh-2", outcome: "policy", reason: "job-image-missing", tokens: null, exitCode: null, budgetReserved: false };
const PARKED_UNKNOWN = "This run asked a question, but whether it still waits for an answer cannot be told right now (the run history or the queue could not be read); try again.";
/** Sandboxes opened for a kept workspace the report holds a row for: the card that says what its run loaded is that row's. */
const KEPT = { sandboxPicked: { id: "gh-1", host: null }, sandboxes: { hosts: [{ name: "build3", rows: [{ id: "gh-1" }] }], sessions: [], sessionsUnavailable: false, noticesUnavailable: false } };
/** A run that reported what it loaded, which its page holds against the hosts' doctor runs. */
const LOADED_RECORD = { jobId: "gh-1", outcome: "completed", loaded: { runner: "reported", at: "end", sources: [] } };
const PARKED_ROW = { jobId: "gh-3", kind: "github", target: "acme/web#14" };
const MARKS = Object.freeze({
  // Issue #1357: the board's lanes where they were not read whole, the titles, and the record of the task open beside it.
  tasks: [
    ["the lanes, read in part", { snapshot: { ...SNAP, work: { read: "partial", lanes: {}, items: [], cards: {} } } }],
    ["the lanes", { snapshot: { ...SNAP, work: { read: "unreadable", lanes: null, items: [] } } }],
    ["the titles", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, workTitles: { unreachable: true } }],
    ["the open task's record", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, task: { work: { unread: true } } }],
  ],
  task: [
    ["the lanes, read in part", { snapshot: { ...SNAP, work: { read: "partial", lanes: {}, items: [], cards: {} } } }],
    ["its title", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, workTitles: { unreachable: true } }],
    ["its record", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, task: { work: { unread: true } } }],
    ["whether it can be answered here", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, parkedChecks: { "gh-1": { unreachable: true } } }],
    ["whether a draft stands", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, answerer: { state: "unavailable", rows: [] } }],
    ["its request's words", { snapshot: { ...SNAP, work: { read: "whole", lanes: {}, items: [], cards: {} } }, requestTexts: { unreachable: true } }],
  ],
  // Issue #1358: what New task offers or says became of one. Issue #1707: it is a page of its own, with no board behind it.
  "task-new": [
    ["the projects", { newTask: { projects: null } }],
    ["the triggers file", { newTask: { projects: [], triggersUnread: true } }],
    ["the places, of a read that failed", { newTask: null }],
    ["what became of the one its address names", { newTask: { asked: { unreadable: "ETIMEDOUT" } } }],
  ],
  overview: [
    ["the faults", { snapshot: { ...SNAP, faults: { rows: [], unreadable: "error" } } }],
    ["the waiting jobs", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["the failed jobs", { snapshot: { ...SNAP, failed: { unreachable: "Command timed out" } } }],
    ["the doctor results", { snapshot: { ...SNAP, doctor: { unreachable: "the doctor results could not be read" } } }],
    ["the day's failures, as the reader answers a fold that failed", { snapshot: { ...SNAP, failures24h: null } }],
    ["the day's runs, of a fold that failed", { snapshot: { ...SNAP, runsDay: null } }],
    ["the day's runs, folded without a side of the history (what an agent's copy of the data keeps of a mirror that did not answer)", { snapshot: { ...SNAP, runsDay: { runs: [], partial: true } } }],
    ["the spend per hour, of a fold that failed", { snapshot: { ...SNAP, spendByHour: null } }],
  ],
  // Issue #1356: the run timeline's notes.
  timeline: [
    ["the waiting jobs", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["the day's runs, of a fold that failed", { snapshot: { ...SNAP, runsDay: null } }],
    ["the day's runs, folded without a side of the history", { snapshot: { ...SNAP, runsDay: { runs: [], partial: true } } }],
  ],
  // Issue #1356: the overview's machinery, In line, Waitlists, the Hosts card and Caps, which draw these.
  system: [
    ["the faults", { snapshot: { ...SNAP, faults: { rows: [], unreadable: "error" } } }],
    ["the waiting jobs", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["the doctor results", { snapshot: { ...SNAP, doctor: { unreachable: "the doctor results could not be read" } } }],
    ["a settings overlay nobody could read", { snapshot: { ...SNAP, settings: { path: "settings.json", invalid: "settings file unreadable (EACCES)" } } }],
    ["no view of the settings overlay", { snapshot: { ...SNAP, settings: null } }],
  ],
  // Issue #1361: Fleet's Machines and its Jobs, each by what it draws.
  jobs: [
    ["the waiting jobs", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["the failed jobs", { snapshot: { ...SNAP, failed: { unreachable: "Command timed out" } } }],
    ["the held jobs", { snapshot: { ...SNAP, held: { unreachable: "Command timed out" } } }],
  ],
  fleet: [
    ["the waiting jobs", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["the doctor results", { snapshot: { ...SNAP, doctor: { unreachable: "the doctor results could not be read" } } }],
    ["who is renamed or retired", { changes: { unread: true } }],
    ["the upgrade", { fleetUpgrade: { unread: true } }],
  ],
  // Issue #1361: the pages that change the fleet.
  "host-retire": [
    ["what is bound", { leaving: { unread: true } }],
    ["whether an upgrade is open", { fleetUpgrade: { unread: true } }],
  ],
  "host-add": [["where Valkey listens", { valkeyAt: { unread: true } }]],
  upgrade: [
    ["the upgrade", { fleetUpgrade: { unread: true } }],
    ["the runs it left over", { fleetUpgrade: { record: { state: "done" }, left: { unread: true } } }],
    ["some of the runs it left over", { fleetUpgrade: { record: { state: "ended" }, left: { runs: [], claimed: 0, short: true } } }],
    ["who is renamed or retired, where one may be started", { fleetUpgrade: { record: null }, changes: { unread: true } }],
  ],
  // Issue #1136: the residents' Valkey reads, and a resident's own files on its host.
  residents: [
    ["the residents' reads Valkey did not answer", { snapshot: { ...SNAP, residents: { state: "read", rows: [], unreadable: "ETIMEDOUT" } } }],
    ["the same in an agent's copy of the data", { snapshot: { ...SNAP, residents: { state: "read", rows: [], unknown: true } } }],
    ["a triggers file nobody could read", { snapshot: { ...SNAP, residents: { state: "file-unreadable", code: "EACCES", rows: [], unreadable: null } } }],
  ],
  resident: [
    ["the residents' reads Valkey did not answer", { snapshot: { ...SNAP, residents: { state: "read", rows: [], unreadable: "ETIMEDOUT" } } }],
    ["the triggers file", { residentLocal: { block: "unreadable", code: "EACCES" } }],
    ["its feed copy on its host", { residentLocal: { block: "read", known: true, here: true, feed: { lines: null, unreadable: "EACCES" } } }],
    ["its audit rows on its host", { residentLocal: { block: "read", known: true, here: true, feed: { lines: [] }, audit: { rows: null, unreadable: "EACCES" } } }],
    // Issue #1167: its living page, and its questions' records, where Valkey did not answer them (Its page says so).
    ["its living page", { residentLiving: { unreadable: true, unknown: false, questionsUnread: false, view: null, questions: [] } }],
    ["its questions' records", { residentLiving: { unreadable: false, unknown: false, questionsUnread: true, view: { blocks: [] }, questions: [] } }],
  ],
  // Issue #1359: its Messages and its History, each what its own panels stand on.
  "resident-messages": [
    ["the residents' reads Valkey did not answer", { snapshot: { ...SNAP, residents: { state: "read", rows: [], unreadable: "ETIMEDOUT" } } }],
    ["the triggers file", { residentLocal: { block: "unreadable", code: "EACCES" } }],
    ["its thread", { residentThread: { state: "unknown" } }],
    ["this hour's count of what its worker read", { residentForgeReads: { unreadable: "ETIMEDOUT" } }],
  ],
  "resident-history": [
    ["the residents' reads Valkey did not answer", { snapshot: { ...SNAP, residents: { state: "read", rows: [], unreadable: "ETIMEDOUT" } } }],
    ["the triggers file", { residentLocal: { block: "unreadable", code: "EACCES" } }],
    ["its feed copy on its host", { residentLocal: { block: "read", known: true, here: true, feed: { lines: null, unreadable: "EACCES" } } }],
    ["its audit rows on its host", { residentLocal: { block: "read", known: true, here: true, feed: { lines: [] }, audit: { rows: null, unreadable: "EACCES" } } }],
    ["its logs on its host", { residentLocal: { block: "read", known: true, here: true, feed: { lines: [] }, audit: { rows: [] }, logs: { unreadable: "EACCES" } } }],
  ],
  setup: [
    ["the doctor results", { snapshot: { ...SNAP, doctor: { unreachable: "the doctor results could not be read" } } }],
    ["a triggers file nobody could read", { snapshot: { ...SNAP, triggers: { unreadable: "EACCES" } } }],
  ],
  "setup-talk": [["what was said before", { setupTalk: { state: "open", unread: true } }]],
  // Issue #1580: the faults, the jobs that wait for one, and to an operator what changed just before.
  "project-main": [
    ["whether main works, or the files that say what tests it", { mainPage: { unread: true, asks: false } }],
    ["the question's words", { requestTexts: { unreachable: true }, mainPage: { unread: false, asks: true } }],
    ["whether it can be answered here", { parkedChecks: { "gh-1": { unreachable: true } }, mainPage: { unread: false, asks: true } }],
    ["what its choices are", { questionChoices: { unreachable: true }, mainPage: { unread: false, asks: true } }],
  ],
  fault: [
    ["the faults", { snapshot: { ...SNAP, faults: { rows: [], unreadable: "error" } } }],
    ["the waiting jobs", { snapshot: { ...SNAP, faults: { rows: [{}] }, waiting: { unreachable: true } } }],
    ["what changed just before", { faultChanges: { unread: true } }],
  ],
  parked: [
    ["the answer rules' results", { answerer: { state: "unavailable", partial: true, rows: [] } }],
    ["a triggers file the answer rules could not take", { answerer: { state: "configuration-unavailable", partial: true, rows: [], rules: [] } }],
    ["the planner's check of a question", { parkedChecks: { "gh-3": { unreachable: true } } }],
    ["a question whose pending answer the scan could not reach", { snapshot: { ...SNAP, parked: [{ ...PARKED_ROW, pendingScan: { unreachable: true } }] } }],
    ["a question whose pending answer a partial scan did not find", { snapshot: { ...SNAP, parked: [{ ...PARKED_ROW, pendingScan: { unknown: true, tooMany: false } }] } }],
  ],
  // Issue #1240: the councils and the projects file. The parked runs count where one's request may still wait (console-council.test.mjs).
  council: [
    ["the councils", { councils: { unreachable: true } }],
    ["the projects file", { snapshot: { ...SNAP, projects: { unreadable: "EACCES" } } }],
  ],
  projects: [
    ["the projects file", { snapshot: { ...SNAP, projects: { unreadable: "EACCES" } } }], ["the lanes, in part", { snapshot: { ...SNAP, work: { read: "partial" } } }], ["the jobs in line", { snapshot: { ...SNAP, waiting: { unreachable: true } } }],
    ["what was delivered", { projectsDelivered: { state: "unread" } }], ["the week's amounts", { projectSplit: { state: "unread" } }], ["health", { healthByProject: { state: "unread" } }],
    ["the goals", { goals: { unreadable: "timeout" } }], ["what works", { partsNow: { state: "unread" } }], ["what spans projects", { workSets: { state: "unread" } }],
  ],
  "project-home": [
    ["its own read", { projectView: { state: "unreadable" } }], ["what was delivered", { projectsDelivered: { state: "unread" } }], ["health", { healthByProject: { state: "unread" } }], ["what it knows", { projectKnowledge: { state: "unread" } }],
    ["its council's record", { councilTallies: { web: null } }], ["its roadmap", { roadmap: { unreadable: "timeout" } }], ["its views", { projectViews: { unread: true } }],
    // The view it opens with is read as on the Views page.
    ["the runs of its view", { viewReads: { runs: { state: "unread" } } }],
  ],
  "project-views": [
    ["the project's views", { projectViews: { unread: true } }],
    // One view alone is all the page reads, so each source of a view is judged with nothing else beside it.
    ...[["the runs of a view", { runs: { state: "unread" } }], ["the outcomes of a view", { outcomes: { state: "unread" } }], ["the roadmap of a view", { roadmap: { unreadable: "timeout" } }], ["the spend of a view", { spend: [{ state: "unread" }] }], ["an automation's page", { residents: [{ state: "unread" }] }]].map(([what, viewReads]) => [what, { viewReads }]),
    ["the lanes of a view", { snapshot: { ...SNAP, work: { read: "unreadable" } } }],
  ],
  "project-skills": [
    ["what the workers kept", { projectSkills: { unkept: true } }],
    ["what starts each skill", { projectSkills: { triggersUnread: true } }],
    ["whose overlays count", { projectSkills: { hostsUnread: true } }],
    ["whose overlays count, in part", { projectSkills: { hostsPart: true } }],
    ["the projects file", { projectSkills: null, snapshot: { ...SNAP, projects: { unreadable: "EACCES" } } }],
  ],
  runs: [
    ["this host's run files unread", { runsPage: { ...READ.runs.runsPage, unreachable: "EACCES", mirror: "off" } }],
    ["a mirror that is on and did not answer", { runsPage: { ...READ.runs.runsPage, mirror: "unreachable (Command timed out)" } }],
    ["the same in an agent's copy of the data", { runsPage: { ...READ.runs.runsPage, mirror: "unreachable" } }],
    ["no window of the day", { runsWindow: null }],
    ["a window folded without a side of the history", { runsWindow: { partial: true, floor: false } }],
  ],
  run: [
    ["the record", { run: { unreadable: "the fleet's run mirror could not be read" } }],
    ["the transcript's state", { transcript: { unreachable: "the transcript could not be read", exists: false } }],
    ["the progress of a run with no record", { run: { missing: true }, progress: { unreachable: true } }],
    ["the inbox", { inbox: { unreachable: true } }],
    ["an inbox's messages", { inbox: { found: true, steer: true, state: "active", open: true, entries: null } }],
    ["whether an inbox takes a message", { inbox: { found: true, steer: true, state: "active", open: null, entries: [] } }],
    ["the chat facts", { chat: { unreachable: true } }],
    ["a chat that cannot tell whether its question waits", { chat: { mode: null, says: PARKED_UNKNOWN } }],
    ["the planner's check of a reply", { chatAnswer: { unreachable: true } }],
    ["the search for child runs", { childrenIncomplete: true }],
    ["the open shells behind the Workspace row, as the sandbox service answers a read that failed", { workspace: { shell: null, sessionsUnknown: true, sessionsUnread: true, sessionsMore: 0, sessionsUnreadable: 0, unknown: true } }],
    ["the open shells, as the page's catch keeps them", { workspace: { unknown: true, sessionsUnknown: true, sessionsUnread: true, sessionsMore: 0, sessionsUnreadable: 0 } }],
    ["the open shells, of a list that says only that it is not whole", { workspace: { shell: null, sessionsUnknown: true, unknown: true } }],
    ["the browser sessions behind the Workspace row", { browserGateways: { enabledHosts: ["build3"], sessions: [], partial: true, unread: true, more: 0, unreadable: 0 } }],
    ["the browser sessions, of a view that says only that it is partial", { browserGateways: { enabledHosts: ["build3"], sessions: [], partial: true } }],
    ["the open shells unread beside a browser list that is cut", { workspace: { shell: null, sessionsUnknown: true, sessionsUnread: true, sessionsMore: 0, sessionsUnreadable: 0 }, browserGateways: { enabledHosts: [], sessions: [], partial: true, unread: false, more: 3, unreadable: 0 } }],
    ["a refused run's inbox", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: SNAP, runsWindow: { partial: false }, inbox: { unreachable: true } }],
    ["a refused run's snapshot", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: null, runsWindow: { partial: false } }],
    ["a refused run's window", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: { queue: { fleetDegraded: null } }, runsWindow: null }],
    ["a refused run's window, folded without a side of the history", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: { queue: { fleetDegraded: null } }, runsWindow: { partial: true } }],
    ["a refused run's doctor results", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: { queue: { fleetDegraded: null }, doctor: { unreachable: "the doctor results could not be read" } }, runsWindow: { partial: false } }],
  ],
  sandboxes: [
    ["the open shells", { sandboxes: { ...READ.sandboxes.sandboxes, sessionsUnavailable: true } }],
    ["the cleanup notices, as their reader answers a read that failed", { sandboxes: { ...READ.sandboxes.sandboxes, noticesUnavailable: true, noticesUnread: true, noticesMore: false, noticesUnreadable: false } }],
    ["the cleanup notices, of a report that says only that they are not whole", { sandboxes: { ...READ.sandboxes.sandboxes, noticesUnavailable: true } }],
    ["the record of the run the kept workspace the page was opened for came from", { ...KEPT, sandboxRunUnread: true }],
    ["the hosts' doctor runs, behind the card of a sandbox being prepared", { sandboxes: { ...READ.sandboxes.sandboxes, plan: { host: "build3" } }, hostLoads: { unreachable: true, hosts: [], more: 0 } }],
    ["the hosts' doctor runs, as the page's catch keeps them", { sandboxes: { ...READ.sandboxes.sandboxes, plan: { host: "build3" } }, hostLoads: null, hostLoadsUnread: true }],
    ["the deployment's configuration", { sandboxes: { ...READ.sandboxes.sandboxes, options: [], refusal: "The triggers, projects or scoped limits could not be read. Fix the deployment configuration before preparing a sandbox." } }],
    ["the browser terminals, as the gateway answers a read of its own that failed", { browserGateways: { enabledHosts: [], sessions: [], drivers: [], partial: true, unread: true, problem: "Browser-terminal authorization could not be read. No attachment was authorized; retry from Sandboxes." } }],
    ["the browser terminals", { browserGateways: { enabledHosts: [], sessions: [], problem: "Browser-terminal information could not be read. Use the native terminal route." } }],
    ["the browser terminals' enrollment, in a file the console refuses", { browserGateways: { enabledHosts: [], sessions: [], drivers: [], problem: "The sandbox gateways file is readable by others." } }],
  ],
  host: [
    ["the run records of a host with no row: none read", { hostHistory: null }],
    ["the run records of a host with no row: a mirror that did not answer", { hostHistory: { runs: [], records: [], mirror: "unreachable (Command timed out)" } }],
    ["the waiting jobs", { snapshot: { ...READ.host.snapshot, waiting: { unreachable: true } } }],
    ["the doctor results", { snapshot: { ...READ.host.snapshot, doctor: { unreachable: "the doctor results could not be read" } } }],
  ],
  // Issue #1715: a machine's disk, a page of its own.
  "host-disk": [
    ["the machine's disk record", { machine: { disk: { unread: true }, retired: null } }],
    ["whether a machine with no row retired", { machine: { disk: null, retired: { unread: true } } }],
  ],
});

test("dataUnread, by page: each read a page makes beside its snapshot marks the pill when it failed, and none does while it answered", () => {
  for (const [page, marks] of Object.entries(MARKS)) {
    assert.equal(dataUnread({ page, ...READ[page] }), false, `${page}: every read answered`);
    for (const [what, mark] of marks) {
      assert.equal(dataUnread({ page, ...READ[page], ...mark }), true, `${page}: ${what}`);
      // The shell names the page it draws, for data that names none; the same data on no page at all marks nothing.
      assert.equal(dataUnread({ ...READ[page], ...mark }, page), true, `${page}: ${what}, the page named by the shell`);
      assert.equal(dataUnread({ ...READ[page], ...mark }), false, `${page}: ${what}, on no page at all`);
    }
  }
  // What answered and is not unread, where a careless rule would say so.
  const live = [
    // A full list, or one with a registration that does not parse, is read (issue #988): it said "could not be read".
    ["run", { workspace: { shell: null, sessionsUnknown: true, sessionsUnread: false, sessionsMore: 1, sessionsUnreadable: 0 } }, "more open shells than the list holds"],
    ["run", { workspace: { shell: null, sessionsUnknown: true, sessionsUnread: false, sessionsMore: 0, sessionsUnreadable: 1 } }, "an open shell's registration that does not parse"],
    ["run", { browserGateways: { enabledHosts: ["build3"], sessions: [], partial: true, unread: false, more: 1, unreadable: 0 } }, "more browser sessions than the view holds"],
    ["sandboxes", { sandboxes: { ...READ.sandboxes.sandboxes, noticesUnavailable: true, noticesUnread: false, noticesMore: true, noticesUnreadable: false } }, "more cleanup notices than the list holds"],
    ["sandboxes", { sandboxes: { ...READ.sandboxes.sandboxes, noticesUnavailable: true, noticesUnread: false, noticesMore: false, noticesUnreadable: true } }, "a cleanup notice that does not parse"],
    // What no card of the page draws is not the page's to mark.
    ["sandboxes", { sandboxRunUnread: true, sandboxPicked: { id: "gh-far", host: null } }, "the record of a run no kept workspace is of"],
    ["sandboxes", { ...KEPT, sandboxPicked: { id: "gh-1", host: "build7" }, sandboxRunUnread: true }, "a workspace kept on another host than the one the page names"],
    ["sandboxes", { hostLoads: { unreachable: true, hosts: [], more: 0 } }, "the hosts' doctor runs on a page that prepares no sandbox"],
    ["sandboxes", { ...KEPT, hostLoads: { unreachable: true, hosts: [], more: 0 } }, "the hosts' doctor runs beside a kept workspace's card, which says the same of pi with them read and unread"],
    // An agent's copy of the data holds a mirror that answered as "bounded".
    ["runs", { runsPage: { ...READ.runs.runsPage, mirror: "bounded" } }, "an agent's copy of a mirror that answered"],
    ["host", { hostHistory: { runs: [], records: [], mirror: "bounded" } }, "the same, on the page of a host no record names"],
    ["overview", { snapshot: { ...SNAP, settings: { path: "settings.json", overlay: {} } } }, "a settings file that does not exist: an empty overlay, read"],
    // One word per case (issue #988): the Caps card says this one does not load, which is not a read that failed.
    ["overview", { snapshot: { ...SNAP, settings: { path: "settings.json", invalid: "settings file is not valid JSON" } } }, "a settings overlay that was read and does not load"],
    ["overview", { snapshot: { queue: { fleetDegraded: null } } }, "a snapshot that was asked for none of these parts"],
    ["overview", { snapshot: { ...SNAP, runsDay: { runs: [], partial: false }, spendByHour: { hours: [], partial: true, floor: true } } }, "a day read whole, and hours that may be short, which its card says in other words"],
    ["fleet", { snapshot: { ...SNAP, failures24h: null, runsDay: null, spendByHour: null } }, "the day's fold, which Fleet does not draw"],
    ["fleet", { snapshot: { ...SNAP, failed: { unreachable: true }, held: { unreachable: true }, activeUnreachable: true } }, "the jobs Machines does not draw"],
    ["jobs", { snapshot: { ...SNAP, doctor: { unreachable: true } } }, "doctor's results, which Jobs does not draw"],
    ["fleet", { snapshot: { ...SNAP, settings: { path: "settings.json", invalid: "settings file is not valid JSON" } } }, "a settings overlay Fleet does not draw"],
    ["setup", { snapshot: { ...SNAP, triggers: { invalid: "triggers file is not valid JSON" } } }, "a triggers file that does not load: read, and said so"],
    ["setup", { snapshot: { ...SNAP, triggers: { missing: true } } }, "a triggers file that does not exist"],
    ["setup", { snapshot: { ...SNAP, waiting: { unreachable: true }, failed: { unreachable: true } } }, "the waiting and the failed jobs, which the setup page does not draw"],
    ["parked", { snapshot: { ...SNAP, parked: [{ ...PARKED_ROW, pendingScan: { jobId: null } }, { ...PARKED_ROW, pendingScan: { jobId: "gh-4" } }, { ...PARKED_ROW, pendingScan: { unknown: true, tooMany: true } }] } }, "questions that wait, that are being answered, and one behind a queue too deep to scan, which says that"],
    ["parked", { snapshot: { ...SNAP, parked: [PARKED_ROW] } }, "a row that holds no scan at all"],
    ["parked", { parkedChecks: { "gh-3": { ok: true }, "gh-4": { refusal: "not a question" } } }, "checks that answered"],
    ["sandboxes", { sandboxes: { ...READ.sandboxes.sandboxes, refusal: "The triggers file does not exist, so there is no trigger to prepare a sandbox as." } }, "a triggers file that does not exist"],
    ["sandboxes", { sandboxes: { ...READ.sandboxes.sandboxes, refusal: "The host's current sandbox settings were not published. Choose a fresh host or inspect it in Fleet." } }, "a host that published no settings"],
    ["run", { run: { record: LOADED_RECORD, source: "local" }, hostLoads: { unreachable: true, hosts: [], more: 0 }, hostLoadsUnread: true }, "the hosts' doctor runs: a run's card says which other hosts lack what it loaded, and nothing of hosts it could not ask"],
    ["run", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: SNAP, runsWindow: { partial: false }, transcript: { unreachable: "x" }, chat: { unreachable: true }, chatAnswer: { unreachable: true }, progress: { unreachable: true }, hostLoads: { unreachable: true } }, "what a run refused before it started draws none of: a transcript, a chat, progress, loaded parts"],
    ["runs", { runsPage: { ...READ.runs.runsPage, mirror: "off" } }, "a mirror that is off"],
    ["runs", { runsWindow: { partial: false, floor: true } }, "a window that ended inside the day: a floor, read whole"],
    ["runs", { runsPage: { ...READ.runs.runsPage, truncated: true, examined: 2000 } }, "a page that stopped at its cap"],
    ["run", { run: { missing: true }, progress: { missing: true }, chat: { mode: null, says: "No run with that id is in this host's history, the fleet's run mirror or the queue." } }, "no such run"],
    ["run", { run: { invalid: true } }, "an id that is not a run id"],
    ["run", { progress: { unreachable: true } }, "a progress key that was not read, beside a record: the card draws the record's"],
    ["run", { inbox: { found: true, steer: false, open: null, entries: null } }, "an inbox of a run that is not steer-armed"],
    ["run", { snapshot: null, runsWindow: null }, "no snapshot and no window on the page of a run that was not refused: it reads neither"],
    ["run", { run: { record: { ...REFUSED_RECORD, budgetReserved: true }, source: "local" }, snapshot: null, runsWindow: null }, "nor does a refusal that kept its count slot"],
    ["run", { run: { record: REFUSED_RECORD, source: "local" }, snapshot: { queue: { fleetDegraded: null }, doctor: { hosts: [], more: 0 } }, runsWindow: { partial: false, byReason: {} } }, "a refused run whose snapshot and window answered"],
    ["run", { artifacts: { state: "unreadable", kept: 2 } }, "kept files this host's store cannot read"],
    ["sandboxes", { sandboxes: { ...READ.sandboxes.sandboxes, sessionsMore: 3, hosts: [{ name: "build3", unreadable: true }] } }, "what a host published as unreadable"],
    ["host", { host: { name: "build3", jobsUnreadable: true }, hostHistory: null }, "a host that has a row: its history is not what the page draws"],
    ["host", { hostHistory: { runs: [], records: [], mirror: "off" } }, "a host no record names"],
    ["host", { hostHistory: { runs: [{ jobId: "gh-1" }], records: [{ jobId: "gh-1" }], mirror: "unreachable (Command timed out)" } }, "records this host's files hold beside a mirror that did not answer: the page draws when the host was last seen from them"],
    ["host", { hostCapacity: null }, "a capacity history that was not read: the card is read on page load, never by the stream"],
    // A key the data lacks is a read the page did not make: the loader sets each key a page reads, and marks a report
    // that did not arrive as the page's own read failing.
    ["sandboxes", { sandboxes: undefined }, "data that holds no report"],
    ["host", { snapshot: { queue: { fleetDegraded: null }, doctor: { hosts: [] } } }, "a snapshot that was not asked for the waiting jobs"],
    ["run", { inbox: undefined, chat: undefined, transcript: undefined }, "data that holds none of a run's reads"],
  ];
  for (const [page, over, what] of live) assert.equal(dataUnread({ page, ...READ[page], ...over }), false, `${page}: ${what}`);
});

test("dataUnread: a load the deadline cut is unread on any page, and no page outside the table takes a mark of another's", () => {
  // Every mark of every page at once, but for the three parts of a snapshot every page is judged by.
  const every = { ...Object.assign({}, ...Object.values(MARKS).flat().map(([, mark]) => mark)), snapshot: { ...SNAP, waiting: { unreachable: true }, failed: { unreachable: true }, doctor: { unreachable: true }, settings: null, triggers: { unreadable: "EACCES" }, parked: [{ ...PARKED_ROW, pendingScan: { unreachable: true } }] } };
  for (const page of Object.keys(PAGES)) {
    assert.equal(dataUnread({ page, deadlineSpent: true }), true, `${page}: cut by its deadline`);
    if (!Object.hasOwn(MARKS, page)) assert.equal(dataUnread({ page, ...every }), false, `${page}: reads none of these, and none of them changes its pill`);
  }
  // The table holds every live page, and no other: a page that is drawn once has no pill.
  assert.deepEqual(Object.keys(MARKS).sort(), Object.keys(PAGES).filter((page) => PAGES[page].live).sort());
  assert.deepEqual(Object.keys(MARKS).sort(), ["council", "fault", "fleet", "host", "host-add", "host-disk", "host-retire", "jobs", "overview", "parked", "project-home", "project-main", "project-skills", "project-views", "projects", "resident", "resident-history", "resident-messages", "residents", "run", "runs", "sandboxes", "setup", "setup-talk", "system", "task", "task-new", "tasks", "timeline", "upgrade"]);
});

test("the host page says when the running jobs could not be read, beside what it did read; a read list says nothing of it", async () => {
  const host = async (over, name = "build3") => (await pagePanels("host", { query: { name }, session: OP, data: { page: "host", now: NOW, env: {}, snapshot: snap({ active: [], ...over }) }, readOnly: false })).map((p) => wordsOf(p.html)).join(" ");
  const published = snap().hostBudgets.find((h) => h.name === "build3").jobs.filter((j) => !j.o);
  assert.ok(published.length > 0, "the host's row names running jobs (vacuous otherwise)");
  // The row names jobs that no queue's list held: how many, and why; never the bare "may be missing".
  const missing = await host({ activeUnreachable: true });
  assert.match(missing, new RegExp(`build3 says it runs ${published.length === 1 ? "1 job that is" : `${published.length} jobs that are`} not listed here: the running jobs could not be read whole\\.`));
  assert.ok(!missing.includes(HOST_ACTIVE_UNREAD_TEXT));
  assert.ok(!(await host({ activeUnreachable: false })).includes(HOST_ACTIVE_UNREAD_TEXT));
  assert.ok(!(await host({})).includes(HOST_ACTIVE_UNREAD_TEXT));
  // Issue #1036. A row read this time, every job of which is drawn: nothing of this host is missing, so the card says
  // nothing, whatever queue elsewhere was not read or not asked. It said "may be missing here" on every host's page.
  const drawn = published.map((j) => ({ jobId: j.id, queue: "pi-jobs", startedAt: NOW - 60_000, host: "build3", project: null, size: null }));
  const whole = await host({ active: drawn, activeUnreachable: true });
  assert.doesNotMatch(whole, /may be missing here|not listed here/, whole);
  // A row that cannot vouch for the card keeps the sentence: one drawn as last seen, one whose own list is cut or
  // unreadable, and a host with no row.
  const rows = (change) => snap().hostBudgets.map((h) => (h.name === "build3" ? change(h) : h));
  for (const [what, over] of [
    ["as last seen", { queue: { ...snap().queue, fleetDegraded: "Command timed out" }, hostsReadAt: NOW - 60_000 }],
    ["not reached by a read in part", { queue: partQueue(), hostsReadAt: NOW - 1_000, hostBudgets: rows((h) => ({ ...h, notRead: true })) }],
    ["its own list cut", { hostBudgets: rows((h) => ({ ...h, jobsMore: 2 })) }],
    ["its own list unreadable", { hostBudgets: rows((h) => ({ ...h, jobs: null, jobsUnreadable: true })) }],
  ]) assert.ok((await host({ active: drawn, activeUnreachable: true, ...over })).includes(HOST_ACTIVE_UNREAD_TEXT), what);
  assert.ok((await host({ activeUnreachable: true }, "build9")).includes(HOST_ACTIVE_UNREAD_TEXT), "a host with no row");
});

test("dispatch_cancel plans no cancel of a queued job while the running jobs could not be read; a job it did read is planned as before", async () => {
  const fleet = (over) => ({ snapshot: async () => ({ active: [{ jobId: "gh-run" }], held: { rows: [{ jobId: "gh-held" }] }, ...over }) });
  await assert.rejects(() => toolActionRequest("dispatch_cancel", { jobId: "gh-other" }, { fleet: fleet({ activeUnreachable: true }) }), /the running jobs could not be read, so whether this job is running is not known/);
  assert.equal((await toolActionRequest("dispatch_cancel", { jobId: "gh-run" }, { fleet: fleet({ activeUnreachable: true }) })).action, "cancel-active");
  assert.equal((await toolActionRequest("dispatch_cancel", { jobId: "gh-held" }, { fleet: fleet({ activeUnreachable: true }) })).action, "cancel-held");
  assert.equal((await toolActionRequest("dispatch_cancel", { jobId: "gh-other" }, { fleet: fleet({ activeUnreachable: false }) })).action, "cancel-queued");
  assert.equal((await toolActionRequest("dispatch_cancel", { jobId: "gh-other" }, { fleet: fleet({}) })).action, "cancel-queued");
});

test("issue #1356: the first run's line stands for Home's own panels (#1365), and never for the System page's machinery", async () => {
  const s = { ...firstRun(), active: [] };
  const home = await panelsOf("overview", s);
  assert.ok(home["p-wfrc-half"].length > 0, "the line to go on with");
  for (const id of ["p-whc-next", "p-whc-you", "p-whc-goals", "p-whc-work", "p-whc-today", "p-whc-week"]) assert.equal(home[id], "", `Home's ${id} waits for the first task`);
  const system = await panelsOf("system", s);
  for (const id of ["p-wsc-now", "p-wsc-look", "p-wsc-line", "p-wsc-limits", "p-wsc-machines", "p-wsc-next", "p-wsc-rest", "p-wsc-health", "p-wsc-queues", "p-wsc-all"]) assert.ok(system[id].length > 0, `the System page's ${id} is drawn`);
});
