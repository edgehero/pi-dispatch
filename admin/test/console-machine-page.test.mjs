import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { ROUTE_FRESH_MS } from "@edgehero/pi-dispatch/capabilities";
import { liveJobsOf, parseLiveJobs } from "@edgehero/pi-dispatch/live-jobs";
import { DOCTOR_SECTIONS } from "@edgehero/pi-dispatch/doctor-results";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { OLD_PAGE_ANCHORS, PAGE_PATHS } from "../src/console/addresses.mjs";
import { page as pageHtml, html } from "../src/console/html.mjs";
import { PAGES, loadPageData, pagePanels, pageQueryString, parsePageQuery } from "../src/console/pages.mjs";
import { concurrencyAboveBudget, orphanCommand, orphanContainer } from "../src/console/panels/host.mjs";
import { budgetSetText, weekBlocks } from "../src/console/panels/host-room.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { disksOf, hostDiskOf, markedDisk } from "../src/machine-view.mjs";
import { readDiskRecord } from "@edgehero/pi-dispatch/disk-doctor";
import { doctorRow, drawAsks, drawFleetPage, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { DISK, FULL_DISK, NO_IMAGE_DISK, machineReads } from "./helpers/machine-fixture.mjs";
import { parseDocument, runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";

// Issue #1361: a machine's own page, the WorkHost card. What the page before it did is held here at the place it moved to.

const MIN = 60_000, HOUR = 60 * MIN, GB = 1e9;
const doc = (markup) => parseDocument(markup);
/** One card of a drawn page: `{ html, text, actions }`. */
function card(markup, id) {
  const el = doc(markup).getElementById(id);
  assert.ok(el, `${id} is on the page`);
  return { html: el.innerHTML.replace(/\s+/g, " "), text: el.textContent.replace(/\s+/g, " ").trim(), actions: [...el.querySelectorAll("form")].map((f) => f.getAttribute("data-action")), el };
}
const one = (over = {}, more = {}) => fleetSnapshot({ hostBudgets: [machineRow(over)], ...more });
const calm = { jobs: [], usedMemMiB: "0", usedCpuCenti: "0", heldMemMiB: "0", heldCpuCenti: "0", waiters: "0" };
const fine = { hosts: [doctorRow({ counts: { ok: 43, warn: 0, fail: 0 }, checks: [] })], more: 0 };
const healthy = { state: "healthy", rows: [{ role: "shared", verdict: "idle", lastFetchAt: NOW - 5000, lastTakenAt: NOW - 9 * MIN }, { role: "host", verdict: "busy", lastFetchAt: NOW - 4000, lastTakenAt: null }, { role: "sandbox", verdict: "idle" }] };
const hold = { cause: "disk", text: "Docker's disk /var/lib/docker has 8 GB left and jobs start again at 13 GB", since: NOW - 20 * MIN };

test("a machine's two pages: their addresses, the live one, and that its Settings are an operator's alone", async () => {
  assert.deepEqual(["host", "host-settings"].map((name) => [PAGES[name].path, PAGES[name].auth, PAGES[name].live]), [["/fleet/host", "viewer", true], ["/fleet/host/settings", "operator", false]]);
  for (const page of ["host", "host-settings"]) {
    const parsed = parsePageQuery(page, new URLSearchParams({ name: "build3" }));
    assert.equal(pageQueryString(page, parsed.query), "name=build3");
    for (const bad of ["", "name=%3Ccanary%3E", "name=a&name=b"]) assert.ok(parsePageQuery(page, new URLSearchParams(bad)).refusal, `${page}?${bad}`);
  }
  const tabs = (markup) => [...doc(markup).querySelectorAll("a")].filter((a) => /^\/fleet\/host(\/settings)?\?name=build3$/.test(a.getAttribute("href") ?? "")).map((a) => a.textContent.trim());
  assert.ok(tabs(await drawFleetPage("host")).includes("Settings"));
  assert.ok(!tabs(await drawFleetPage("host", { role: "viewer" })).includes("Settings"), "no tab a viewer may not open");
});

test("an old link to a card of the page before lands on what took its part, with the machine's name kept", async () => {
  const here = OLD_PAGE_ANCHORS[PAGE_PATHS.host];
  assert.deepEqual(Object.keys(here).sort(), ["p-hostbudget", "p-hostcap", "p-hostdoctor", "p-hostjobs", "p-hostops", "p-hostrow", "p-hostsandboxes", "p-hoststate"]);
  const markup = String(pageHtml({ title: "t", name: "host", body: html`<main id="main"><section id="p-who-kept" data-panel><h2>Kept</h2></section></main>` }));
  await trapGlobalFetch(async () => {
    const moved = runConsoleScript(CONSOLE_SCRIPT, markup, { url: "/fleet/host?name=build3#p-hostops" });
    assert.deepEqual(moved.location.replaced, ["/fleet/host/settings?name=build3#p-whs-services"]);
    const here = runConsoleScript(CONSOLE_SCRIPT, markup, { url: "/fleet/host?name=build3#p-hostsandboxes" });
    assert.deepEqual([here.location.replaced, here.history.states.length], [[], 1], "on this page the address changes and nothing is loaded");
  });
});

test("Now: the worst first, each with the one act that ends it here, and nothing where nothing is wrong", async () => {
  const now = async (over, more, opts = {}) => card(await drawFleetPage("host", { snap: one(over, more), ...opts }), "p-who-now");
  const nothing = await now({ ...calm, consumerHealth: healthy }, { doctor: fine });
  assert.match(nothing.text, /Nothing is wrong\. Its worker beats, its queues are served and doctor found nothing that fails\./);
  assert.deepEqual(nothing.actions, []);
  const cases = [
    [{ ...calm, consumerHealth: { state: "failed", rows: [] } }, { doctor: fine }, /Its worker stopped taking jobs/, "host-restart"],
    [{ ...calm, consumerHealth: healthy, restartNeeded: ["PI_EGRESS"] }, { doctor: fine }, /Runs with older settings\. Its \.env changed since its worker started: PI_EGRESS\./, "host-restart"],
    [{ ...calm, consumerHealth: { ...healthy, hold } }, { doctor: fine }, /8 GB left/, "host-disk-clean"],
    [{ consumerHealth: healthy }, { doctor: fine }, /1 slot held by a job that ended/, "host-leftover-remove"],
    [{ ...calm, consumerHealth: healthy }, { doctor: { hosts: [], more: 0 } }, /Doctor has not run/, "host-doctor"],
    [{ ...calm, consumerHealth: healthy }, { doctor: { hosts: [doctorRow({ counts: { ok: 1, warn: 0, fail: 1 }, checks: [{ id: "egress.proxy", level: "fail", label: "The proxy does not answer", fix: "Start it" }] })], more: 0 } }, /The proxy does not answer/, "egress-start"],
  ];
  for (const [over, more, words, action] of cases) {
    const got = await now(over, more);
    assert.match(got.text, words);
    assert.equal(got.actions[0], action, String(words));
  }
  // Two things one restart ends are one button.
  const twice = await now({ ...calm, consumerHealth: { state: "failed", rows: [] }, restartNeeded: ["PI_EGRESS"] }, { doctor: fine });
  assert.deepEqual(twice.actions, ["host-restart"]);
  const clock = await now({ ...calm, consumerHealth: healthy, skewMs: 4 * MIN, noExpiry: true, jobsUnreadable: true }, { doctor: fine });
  assert.match(clock.text, /Its clock is off/);
  assert.match(clock.text, /Its row does not go away by itself/);
  assert.match(clock.text, /Its running jobs are not known/);
  assert.match((await now({ ...calm, consumerHealth: healthy }, { doctor: fine }, { asks: [{ host: "build3", op: "worker-restart", at: NOW - 40_000, startedAt: NOW - 5 * HOUR }] })).text, /A restart was asked at .*; its worker has not come back yet\./);
});

test("a machine held with no image left to measure its disk is told to pull one, and is offered no clean-up that could not end it", async () => {
  const snap = one({ ...calm, consumerHealth: { ...healthy, hold } }, { doctor: fine });
  const markup = await drawFleetPage("host", { machine: { disk: NO_IMAGE_DISK() }, snap });
  for (const id of ["p-who-now", "p-wdk-now"]) {
    const got = card(markup, id);
    assert.match(got.text, /Docker has no image left/);
    assert.match(got.text, /Pull the job image/);
    assert.ok(got.actions.includes("host-image-pull"), id);
    assert.ok(!got.actions.includes("host-disk-clean"), id);
  }
  // With a newer release on offer it is still the image its worker runs on now, here and in its Settings; a machine that is not held is offered the newer one.
  const pulled = (markup, id) => card(markup, id).html.match(/name="release" value="([^"]*)"/)?.[1];
  const offered = { consoleVersion: "9.9.9", machine: { disk: NO_IMAGE_DISK() }, snap };
  const own = snap.hosts?.rows?.find?.((h) => h.name === "build3")?.version ?? snap.hostBudgets.find((h) => h.name === "build3").version;
  for (const id of ["p-who-now", "p-wdk-now"]) assert.equal(pulled(await drawFleetPage("host", offered), id), own, id);
  assert.equal(pulled(await drawFleetPage("host-settings", offered), "p-whs-image"), own);
  assert.equal(pulled(await drawFleetPage("host-settings", { ...offered, snap: one({ ...calm, consumerHealth: healthy }, { doctor: fine }) }), "p-whs-image"), "9.9.9");
  const read = card(await drawFleetPage("host", { machine: { disk: NO_IMAGE_DISK() }, snap, role: "viewer" }), "p-who-now");
  assert.match(read.text, /Docker has no image left/);
  assert.doesNotMatch(read.text, /Pull the job image|\/var\/lib/, "a viewer is told what holds it, and no step of an operator");
  const full = await drawFleetPage("host", { machine: { disk: FULL_DISK() }, snap });
  assert.match(card(full, "p-wdk-now").text, /No new job starts here\. Its disk has 8\.0 GB left; jobs start again at 13 GB\. Running jobs finish\./);
  assert.deepEqual(card(full, "p-wdk-now").actions, ["host-disk-clean"]);
});

test("a held disk that was not read is not an engine without an image: a pull is offered only where the worker takes one", async () => {
  const snap = one({ ...calm, consumerHealth: { ...healthy, hold } }, { doctor: fine });
  const both = async (volumes, held) => {
    const markup = await drawFleetPage("host", { machine: { disk: { ...NO_IMAGE_DISK(), volumes, hold: { ...NO_IMAGE_DISK().hold, volumes: held } } }, snap });
    return ["p-who-now", "p-wdk-now"].map((id) => card(markup, id));
  };
  const none = { id: "docker", read: false, free: null, total: null, unmeasured: true }, silent = { id: "docker", read: false, free: null, total: null };
  const jobs = { id: "jobs", read: true, free: 4 * GB, total: 200 * GB }, quiet = { id: "jobs", read: false, free: null, total: null };
  for (const got of await both([none], ["docker"])) { assert.match(got.text, /Docker has no image left/); assert.ok(got.actions.includes("host-image-pull")); }
  // Docker did not answer; and two disks hold it, of which one has an image to do with it and the other does not.
  for (const [volumes, held] of [[[silent], ["docker"]], [[none, jobs], ["docker", "jobs"]], [[none, quiet], ["docker", "jobs"]]]) {
    for (const got of await both(volumes, held)) {
      assert.doesNotMatch(got.text, /has no image left, so|Docker has no image left\./, JSON.stringify(volumes));
      assert.ok(got.actions.includes("host-disk-clean") && !got.actions.includes("host-image-pull"), JSON.stringify(volumes));
    }
  }
  const [, unread] = await both([silent], ["docker"]);
  assert.match(unread.text, /No new job starts here\. The free space of its disk could not be measured at the last look\. Running jobs finish\./);
  const [, mixed] = await both([none, jobs], ["docker", "jobs"]);
  assert.match(mixed.text, /The free space of Docker's own disk could not be measured at the last look\. The disk of .* has 4\.0 GB left; jobs start again at /);
  // A machine that publishes no release: the way to its Settings, which name the image and the command, and no button that cannot work.
  const older = { machine: { disk: NO_IMAGE_DISK() }, snap: one({ ...calm, version: null, consumerHealth: { ...healthy, hold } }, { doctor: fine }) };
  const markup = await drawFleetPage("host", older);
  for (const id of ["p-who-now", "p-wdk-now"]) {
    assert.ok(!card(markup, id).actions.includes("host-image-pull"), id);
    assert.match(card(markup, id).html, /href="\/fleet\/host\/settings\?name=build3#p-whs-image">Its job image, in Settings</, id);
  }
  const image = card(await drawFleetPage("host-settings", older), "p-whs-image");
  assert.match(image.text, /It does not publish its release, so which image to pull is not known here\./);
  assert.match(image.text, /podman pull ghcr\.io\/edgehero\/pi-dispatch-job:4\.3\.1/);
  assert.ok(!image.actions.includes("host-image-pull"));
});

test("no row: each case says which it is, and nothing is asked of a machine no worker beats on", async () => {
  const gone = { hostBudgets: [], active: [], doctor: { hosts: [], more: 0 } };
  const now = async (over, opts = {}) => { const markup = await drawFleetPage("host", { snap: fleetSnapshot({ ...gone, ...over }), ...opts }); return { ...card(markup, "p-who-now"), markup }; };
  const known = await now({ doctor: fine });
  assert.match(known.text, /It is gone\. No row, so it stopped beating\./);
  assert.ok(![...known.markup.matchAll(/data-action="([a-z-]+)"/g)].some((m) => m[1].startsWith("host-")), "no request to a worker that is not there");
  assert.match((await now({}, { history: [{ jobId: "gh-last", host: "build3", endedAt: new Date(NOW - HOUR).toISOString(), outcome: "completed" }] })).text, /It is gone\. .*Its last run here ended 1h ago\./);
  assert.match((await now({})).text, /No machine of that name\. No worker published it, and no run names it\./);
  assert.match((await now({ doctorSelf: "build3" })).text, /No worker runs here\. This console does/);
  const retired = { v: 1, host: "build3", at: NOW - 48 * HOUR, by: "ops", from: "machine", done: true, steps: [{ step: "worker", state: "done" }, { step: "proxy", state: "failed" }] };
  assert.match((await now({}, { machine: { retired } })).text, /It retired\. It left the fleet .*, by ops\. Its worker could not take down its network proxy, so that is left on the machine\./);
  assert.doesNotMatch((await now({}, { machine: { retired: { ...retired, done: false } } })).text, /It retired/, "a retirement under way is none yet");
  assert.doesNotMatch((await now({}, { machine: { retired }, role: "viewer" })).text, /by ops/);
  // The name it had says which it has now, and no longer once another machine went by it.
  const renamed = { v: 1, to: "attic", at: NOW - 48 * HOUR };
  const said = async (machine) => (await now({}, { machine: { disk: null, ...machine } })).text;
  assert.match(await said({ renamed }), /It has another name now\. It was renamed .*, and goes by attic/);
  assert.match(await said({ renamed: { ...renamed, at: NOW - 72 * HOUR }, retired }), /It retired\./, "one that took the name since and left");
  assert.match(await said({ renamed, retired: { ...retired, at: NOW - 72 * HOUR } }), /goes by attic/, "one that had the name before and left");
  assert.doesNotMatch(await said({ renamed, disk: DISK() }), /another name now/);
  assert.doesNotMatch((await now({ doctor: { hosts: [doctorRow({ name: "build3" })], more: 0 } }, { machine: { disk: null, renamed } })).text, /another name now/, "a doctor result under the name is of one that has it since");
  const unread = await now({ queue: { ...fleetSnapshot().queue, fleetDegraded: "registry" }, hostsReadAt: null, doctor: { unreachable: "registry" } });
  assert.match(unread.text, /It was not read\./);
  assert.doesNotMatch(unread.text, /It is gone|No machine/);
});

test("a row the registry read did not reach is drawn as it was last seen, its slots and beat not judged", async () => {
  const markup = await drawFleetPage("host", { snap: one({ notRead: true, staleMs: null, ttlAgeMs: null, consumerHealth: { state: "unknown", rows: [] } }, { queue: { ...fleetSnapshot().queue, fleetDegraded: "registry", registryPartial: true, registryUnread: ["build3"], registryLastSeen: ["build3"] } }) });
  assert.match(card(markup, "p-who-now").text, /It is drawn as it was last seen\. Its beat, slots and jobs are not known\./);
  assert.match(card(markup, "p-who-room").text, /how many are free is not known: its row was not read this time/);
  assert.match(card(markup, "p-who-jobs").text, /Its last heartbeat was not read this time\./);
});

test("Jobs: what runs, what waits for an answer, a leftover and the line, each in its own words with its own act", async () => {
  const got = card(await drawFleetPage("host", { snap: one({ consumerHealth: healthy }) }), "p-who-jobs");
  assert.match(got.text, /1 runs, 1 in line/);
  assert.match(got.text, /Working/);
  assert.match(got.text, /Not seen to stop/);
  assert.match(got.text, /In line/);
  assert.ok(got.actions.includes("host-leftover-remove"));
  assert.match(got.html, /name="name" value="pi-job-gh-4a7e"/);
  // Who takes them: a row a consumer, the one that prepares sandboxes named only where it stopped.
  assert.match(got.text, /pi-jobsResponding.*pi-jobs@build3Responding/);
  assert.match(got.text, /none seen/);
  assert.doesNotMatch(got.text, /prepares sandboxes/);
  assert.match(card(await drawFleetPage("host", { snap: one({ consumerHealth: { state: "healthy", rows: [{ role: "sandbox", verdict: "failed" }, ...healthy.rows.slice(0, 1)] } }) }), "p-who-jobs").text, /The one that prepares sandboxes has stopped/);
  const asks = card(await drawAsks("host", { name: "mini1" }), "p-who-jobs");
  assert.match(asks.text, /nothing runs, 2 wait for an answer/);
  assert.match(asks.text, /It sleeps on disk and holds no slot and no memory\./);
  assert.match(asks.text, /It holds no slot, and 2 GiB of memory\./);
});

test("Jobs: a list that could not be read whole says what is missing, and is never drawn as nothing", async () => {
  const jobs = async (more) => card(await drawFleetPage("host", { snap: one(calm, more) }), "p-who-jobs").text;
  assert.match(await jobs({ active: [], waiting: { rows: [], byBucket: {}, byQueue: [], scheduled: [] } }), /No job runs here, and none waits for this machine\./);
  // Issue #1624: not every queue was asked, or a list of its own could not be read, so none found is not none.
  const unasked = await jobs({ active: [], waiting: { rows: [], byBucket: {}, byQueue: [], scheduled: [], queuesShort: true } });
  assert.match(unasked, /No job runs here\. Whether one waits for this machine is not known\./);
  assert.doesNotMatch(unasked, /none waits/);
  assert.match(await jobs({ active: [], waiting: { rows: [], byBucket: {}, byQueue: [], scheduled: [], listsUnread: [{ queue: "pi-jobs", code: "ETIMEDOUT" }] } }), /is not known\./);
  assert.match(await jobs({ active: [], waiting: { rows: [], byBucket: {}, byQueue: [], scheduled: [], listsUnread: [{ queue: "pi-jobs@other", code: "ETIMEDOUT" }] } }), /none waits for this machine\./, "another machine's own list says nothing of this one");
  assert.match(await jobs({ active: [], activeUnreachable: true, waiting: { unreachable: true } }), /None was read\..*Waiting jobs could not be read\./);
});

test("three missed heartbeats: who takes the shared jobs and what waits for this machine alone is said, and at a beat less nothing is", async () => {
  const line = async (hostBudgets, counts = { waiting: 1, delayed: 1 }, more = {}) => card(await drawFleetPage("host", { snap: fleetSnapshot({ hostBudgets, queueCounts: [{ queue: "pi-jobs@build3", counts, paused: false }], ...more }), ...(hostBudgets.some((h) => h.name === "build3") ? {} : { history: [{ jobId: "gh-last", host: "build3", endedAt: new Date(NOW - HOUR).toISOString(), outcome: "completed" }] }) }), "p-who-jobs").text;
  const late = (age, name = "build3") => machineRow({ name, staleMs: age, ttlAgeMs: age });
  const mini1 = late(5000, "mini1");
  // The receiver's own bound: a machine attracts routed work up to it, so the sentence starts right past it.
  assert.doesNotMatch(await line([late(ROUTE_FRESH_MS), mini1]), /shared jobs/);
  assert.match(await line([late(ROUTE_FRESH_MS + 1), mini1]), /Who takes its jobs ?It has missed three heartbeats: another machine takes the shared jobs, and those for build3 alone wait in its line, 2 now\./);
  assert.match(await line([late(3 * MIN), mini1], { waiting: 0 }), /alone wait in its line\./);
  // One machine, and a fleet whose others are late too: nobody takes the shared jobs. A registry read in part cannot say so.
  for (const others of [[], [late(3 * MIN, "mini1")]]) assert.match(await line([late(3 * MIN), ...others]), /heartbeats, and no other machine beats: the shared jobs wait, and so do those for build3 alone, 2 now\./);
  const inPart = await line([late(3 * MIN)], undefined, { queue: { counts: {}, fleetDegraded: "1 of 2 host rows not read", registryReadInPart: true } });
  assert.match(inPart, /heartbeats: those for build3 alone wait in its line, 2 now\. Whether another machine takes the shared jobs is not known\./);
  // Its row is gone: silent for good, the same sentence.
  assert.match(await line([mini1]), /It is gone: another machine takes the shared jobs/);
});

test("a job in line for this machine offers what would start it, and no link to the page it stands on", async () => {
  const jobs = card(await drawFleetPage("host", {}), "p-who-jobs");
  assert.match(jobs.text, /build3's budget has no room for it yet\. Short of memory\. Asks again about every 9 seconds and keeps its place\. What you can do: Change the limit\./);
  assert.match(doc(await drawFleetPage("jobs", {})).getElementById("main").textContent, /Open build3/, "Fleet's Jobs still leads here");
});

test("a leftover is named only where its machine published the name: never a guess from a digest", () => {
  const publication = liveJobsOf({ budgetEntries: [{ id: `container:pi-job-${"x".repeat(130)}`, at: NOW - HOUR, memMiB: 4096, cpuCenti: 200, orphan: { venue: "local", since: NOW - HOUR } }] });
  const [digest] = parseLiveJobs(publication.jobs).jobs;
  assert.match(digest.id, /^sha256:/);
  assert.equal(orphanContainer(digest), null);
  assert.deepEqual(orphanCommand(digest), ["docker", "ps", "-a", "--filter", "name=pi-job-"]);
  const of = (v, id = "gh-4a7e") => [orphanContainer({ id, v })?.name ?? null, orphanCommand({ id, v })?.slice(0, 3).join(" ") ?? null];
  assert.deepEqual(of("local"), ["pi-job-gh-4a7e", "docker rm -f"]);
  assert.deepEqual(of("podman"), ["pi-job-gh-4a7e", "podman rm -f"]);
  // The sandbox's own name on OpenShell is a hash of the container's; a scheduled job's id is made a container's name first.
  const sandbox = (container) => `pi-job-s${createHash("sha256").update(container).digest("hex").slice(0, 11)}`;
  for (const v of ["openshell", "openshell-bind"]) {
    assert.deepEqual(orphanCommand({ id: "gh-1", v }), ["openshell", "sandbox", "delete", sandbox("pi-job-gh-1")]);
    assert.deepEqual(orphanCommand({ id: "repeat:nightly:123", v }), ["openshell", "sandbox", "delete", sandbox("pi-job-repeat_nightly_123")]);
    assert.deepEqual(orphanCommand({ id: "container:pi-job-s123456789ab", v }), ["openshell", "sandbox", "delete", "pi-job-s123456789ab"]);
    assert.deepEqual(orphanCommand({ id: "sha256:0123456789abcdef", v }), ["openshell", "sandbox", "list", "--selector", "pi.dispatch.owner=pi-dispatch"]);
  }
  assert.deepEqual(orphanCommand({ id: "repeat:nightly:123", v: "podman" }), ["podman", "rm", "-f", "pi-job-repeat_nightly_123"]);
  assert.deepEqual(of(undefined), [null, null], "no venue, no engine to name");
  assert.deepEqual(of("local", "container:pi-job-left"), ["pi-job-left", "docker rm -f"]);
});

test("a leftover is never called cancelled: why its job ended is not published, and a digest's origin is not known", async () => {
  const jobs = async (job) => card(await drawFleetPage("host", { snap: one({ jobs: [{ ...machineRow().jobs[1], ...job }] }) }), "p-who-jobs").text;
  assert.match(await jobs({ id: "container:pi-job-left" }), /Left from before its worker started; seen at/);
  for (const id of ["container:pi-job-left", "sha256:0123456789abcdef"]) {
    const markup = await drawFleetPage("host", { snap: one({ jobs: [{ ...machineRow().jobs[1], id }] }) });
    for (const panel of ["p-who-jobs", "p-who-now"]) assert.doesNotMatch(card(markup, panel).text, /[Cc]ancelled|job that ended|not seen to stop/i, `${id} in ${panel}`);
    assert.match(card(markup, "p-who-now").text, /1 slot held by a leftover container/);
    // Fleet and its Jobs say the same of it.
    for (const page of ["fleet", "jobs"]) assert.doesNotMatch(doc(await drawFleetPage(page, { snap: one({ jobs: [{ ...machineRow().jobs[1], id }] }) })).getElementById("main").textContent, /held by a job that ended|cancelled job|ancelled at|cancelled 2026/, `${id} on ${page}`);
  }
  // A person's cancel, a time limit and a client that had to be killed leave the same row.
  assert.match(await jobs({ id: "gh-ended" }), /Not seen to stopIts job ended at .*; its container was not seen to stop\. It still holds 8 GiB, 4 cores\./);
  assert.match(await jobs({ id: "gh-ended", s: undefined }), /Its job ended; its container was not seen to stop\./);
  for (const page of ["host", "fleet", "jobs"]) {
    const text = doc(await drawFleetPage(page, { snap: one({ jobs: [{ ...machineRow().jobs[1], id: "gh-ended" }] }) })).getElementById("main").textContent;
    assert.match(text, /1 slot held by a job that ended/, page);
    assert.doesNotMatch(text, /cancelled job|Cancelled at|cancelled 2026|did not take/, page);
  }
  assert.match(doc(await drawFleetPage("fleet", { snap: one({ jobs: ["a", "b"].map((x) => ({ ...machineRow().jobs[1], id: `gh-${x}` })) }) })).getElementById("main").textContent, /2 slots held by jobs that ended/);
  const digest = await jobs({ id: "sha256:0123456789abcdef" });
  assert.match(digest, /where it came from is not known/);
  assert.match(digest, /One of them did not publish which container it is; Remove all leftovers takes every one/);
});

test("a disk is split by what each part takes, and what was not measured is not known, never a zero", async () => {
  const rec = async (over) => hostDiskOf(await readDiskRecord({ get: async () => JSON.stringify(DISK(over)) }, "build3"));
  const [d, ...rest] = disksOf(await rec());
  assert.equal(rest.length, 0, "two places of one size and one free space are one disk");
  assert.deepEqual(d.split, { other: (460 - 96 - 65.2) * GB, keep: 16.2 * GB, may: 49 * GB, free: 96 * GB, least: false });
  assert.equal(Object.values({ ...d.split, least: 0 }).reduce((a, b) => a + b, 0), 460 * GB, "the four parts are the whole disk");
  const part = disksOf(await rec({ usage: DISK().usage.map((r) => (r.id === "job-images" ? { ...r, bytes: null, removable: null } : r)) }))[0];
  assert.equal(part.split, null, "a part that was not read leaves the split unknown");
  assert.equal(part.free, 96 * GB, "and what is free is still known");
  assert.equal(disksOf(await rec({ usage: DISK().usage.map((r) => (r.id === "build-cache" ? { ...r, removable: null } : r)) }))[0].split.least, true);
  const two = disksOf(await rec({ volumes: [{ id: "jobs", read: true, free: 200 * GB, total: 500 * GB }, { id: "docker", read: true, free: 20 * GB, total: 64 * GB }] }));
  assert.deepEqual(two.map((x) => x.ids), [["docker"], ["jobs"]]);
  assert.deepEqual(two[1].uses.map((u) => u.id), ["sandboxes", "run-files"].filter((id) => two[1].uses.some((u) => u.id === id)));
  assert.ok(!two[1].uses.some((u) => ["build-cache", "job-images", "valkey"].includes(u.id)), "Docker's parts are on Docker's disk");
  // Measured a moment apart: ours can come out above what the disk says is used, and no part of it is then drawn twice.
  const late = disksOf(await rec({ volumes: [{ id: "jobs", read: true, free: 400 * GB, total: 460 * GB }, { id: "docker", read: true, free: 400 * GB, total: 460 * GB }] }))[0].split;
  assert.deepEqual([late.other, late.keep + late.may, late.free], [0, 60 * GB, 400 * GB]);
  assert.equal(markedDisk(await rec({ volumes: [{ id: "docker", read: false, unmeasured: true, free: null, total: null }] })), null);
  assert.equal(hostDiskOf(null), null);
});

test("the Disk card: its bar and its table, a part that was not read, a machine that publishes none, and a read that failed", async () => {
  const disk = async (machine, opts = {}) => card(await drawFleetPage("host", { machine, ...opts }), "p-wdk-now");
  const whole = await disk({});
  assert.match(whole.text, /96 GB free of 460 GB/);
  assert.match(whole.html, /aria-label="299 GB of other files, 16 GB that pi-dispatch keeps, 49 GB it may remove, 96 GB free"/);
  assert.match(whole.text, /Job images9\.0 GB4\.0 GB2 because .*named; 1 because it is the version before/);
  assert.match(whole.text, /Its last clean-up, 9h ago, took 3 sandboxes, 1 job image and 6\.0 GB of build cache\./);
  const widths = [...whole.html.matchAll(/<rect class="wdk-[a-z]+" x="([\d.]+)" y="0" width="([\d.]+)"/g)].map((m) => Number(m[1]) + Number(m[2]));
  assert.equal(widths.length, 4);
  assert.equal(widths.at(-1), 460);
  const part = await disk({ disk: DISK({ usage: DISK().usage.map((r) => (r.id === "job-images" ? { ...r, bytes: null, removable: null } : r)) }) });
  assert.doesNotMatch(part.html, /wdk-bar/);
  assert.match(part.text, /What takes the rest is not known: a part of it was not measured\./);
  assert.match(part.text, /Job imagesnot measurednot known/);
  assert.match((await disk({ disk: null })).text, /Not known: build3's worker does not publish its disk\./);
  const down = await disk({ down: true });
  assert.match(down.text, /could not be read\. The next refresh tries again\./);
  assert.doesNotMatch(down.text, /0 GB|0 B/);
  assert.match(await drawFleetPage("host", { machine: { down: true } }), /class="live live--off"[^>]* data-unread>/, "and the page is not Live");
  assert.doesNotMatch(await drawFleetPage("host", { machine: { disk: null } }), / data-unread>/, "a machine that publishes none was read");
  assert.match((await disk({ disk: DISK({ at: NOW - 3 * HOUR }) })).text, /That is long ago/);
});

test("Venues: what the machine asks of each and whether it holds, and a check for real only as far as it is published", async () => {
  const live = { hosts: [doctorRow({ checks: [{ id: "live.1", level: "ok", label: "It ran", fix: null }] })], more: 0 };
  const several = card(await drawFleetPage("host", { snap: one({}, { doctor: live }) }), "p-who-venues");
  assert.match(several.text, /podmanallowed, the defaultnonRoot=enforced meets it1h ago: which one is not said/);
  assert.match(several.text, /localnot allowed/);
  const { parseHostBackends } = await import("@edgehero/pi-dispatch/backends");
  const only = card(await drawFleetPage("host", { snap: one({ backends: parseHostBackends("blessed=podman") }, { doctor: live }) }), "p-who-venues");
  assert.match(only.text, /podmanallowed, the defaultnothing1h ago, passed/);
  assert.match(only.text, /Not allowed on build3, so it runs no gateway\./);
  assert.match(card(await drawFleetPage("host", { snap: one({ backends: null }) }), "p-who-venues").text, /Not known: build3's worker does not publish its venues\./);
});

test("Kept sandboxes: Open while its time runs or it is pinned, Pin where it is not, and neither for one with no shell or no id", async () => {
  const kept = async (over) => card(await drawFleetPage("host", { snap: one(over) }), "p-who-kept");
  const got = await kept({ sandboxes: [{ id: "gh-9575", v: "podman", until: NOW + HOUR, pin: false }, { id: "gh-over", v: "local", until: NOW - HOUR, pin: false }, { id: "gh-pinned", v: "local", until: NOW - HOUR, pin: true }, { id: "gh-no-shell", v: "openshell", until: NOW + HOUR, pin: false }, { id: "sha256:0123456789abcdef", v: "local", until: NOW + HOUR, pin: false }], sandboxesMore: 12 });
  assert.match(got.text, /17, for 24 hours each/);
  assert.equal(got.actions.length, 2, "two may be pinned");
  assert.match(got.text, /Pin it to open it again/);
  assert.match(got.text, /openshell has no shell to open\./);
  assert.match(got.text, /its id is not published/);
  assert.match(got.text, /12 more kept sandboxes, not listed here\./);
  assert.match(got.text, /Each keeps the run's clone, prompt\.md and event\.json, the text of the issue with them\./);
  assert.match((await kept({ sandboxes: null, sandboxesMore: null })).text, /Not known: its worker did not publish a list of kept sandboxes/);
  assert.match((await kept({ sandboxes: [], sandboxRetentionHours: 0 })).text, /none are kept here.*This machine keeps no sandbox of a run that ended\./);
  assert.match((await kept({ sandboxes: [], sandboxRetentionHours: null })).text, /for how long is not published/);
});

test("Room: what is promised, to what, and what the sandboxes that wait hold (issue #1567)", async () => {
  const room = async (over, opts = {}) => card(await drawFleetPage("host", { snap: one(over), ...opts }), "p-who-room");
  const got = await room({});
  assert.match(got.text, /Slots2 of 3taken, 1 by a leftover/);
  assert.match(got.text, /Memory16 GiBpromised of 24 GiB/);
  assert.match(got.text, /Memory8 GiB0 GiB8 GiB8 GiB/);
  assert.match(got.text, /auto: 28 GiB here, less 4 GiB for the machine/);
  assert.match(got.text, /1 job, the oldest for 9m .*8 GiB and 4 cores is kept free for the oldest\./);
  const asks = card(await drawAsks("host", { name: "mini1" }), "p-who-room");
  assert.match(asks.text, /Slots0 of 4/);
  assert.match(asks.text, /2 sandboxes wait for an answer and keep 2 GiB, and no slot or CPU\. A nearly full disk closes them, and so does a stop of the worker\. Their questions stay open either way\./);
  // A sandbox that waits gave its CPU back, whatever its row says it gets when it wakes.
  assert.match((await room({ jobs: [{ id: "gh-w", w: true, s: NOW - MIN, m: 2048, c: 400 }] })).text, /Memory0 GiB2 GiB0 GiB.*?CPU000/);
  const short = await room({ jobsMore: 4 });
  assert.match(short.text, /how many are free is not known: its list of jobs was not published whole/);
  assert.match(short.text, /What it is promised to is not known/);
  assert.match((await room({ budgetMemMiB: "off", budgetCpuCenti: "off" })).text, /MemoryOffnothing is counted/);
  assert.match((await room({ budgetMemMiB: "", budgetFrom: null })).text, /MemoryNot known/);
  assert.equal(budgetSetText(machineRow({ budgetFrom: { memMode: "value" } }), "memory"), "set by hand: 24 GiB");
  for (const [status, words] of [["held", /held: every job runs under one slice/], ["differs", /\(4 cores, not 8\)/], ["unreadable", /could not look at its quota/], ["unset", /no quota is set/], ["unmanaged", /this venue holds none/], ["budget-unknown", /not checked/], ["no-parent", /no parent group/]]) assert.match((await room({ cpuReserve: [{ venue: "podman", status, wantCenti: 800, quotaCenti: 400 }] })).text, words, status);
  assert.match((await room({ budgetSeed: "unlisted:podman" })).text, /could not be looked for on podman, so no job starts there until they can be/);
});

test("slots that cannot be counted are not free: a list cut short, one that did not read, a late row and one read in part", async () => {
  const slots = async (over) => card(await drawFleetPage("host", { snap: one(over) }), "p-who-room").text;
  const a = [{ id: "gh-a", at: NOW - 1000, o: false }];
  for (const [over, words] of [[{ jobs: a, jobsMore: 2 }, /Slots3how many are free is not known: its list of jobs was not published whole\. At least 1 taken/], [{ jobs: a, jobsMore: null }, /At least 1 taken/], [{ jobs: null, jobsUnreadable: true, jobsMore: 0 }, /not published whole/], [{ jobs: a, jobsMore: 0, staleMs: 180_000, ttlAgeMs: 180_000 }, /how many are free is not known: it is late/]]) {
    const text = await slots(over);
    assert.match(text, words);
    assert.doesNotMatch(text, /Slots\d of 3/);
  }
  assert.match(await slots({ jobs: [], jobsMore: 0 }), /Slots0 of 3taken/);
});

test("what one project may take of the room, off the limits, and not read where they were not", async () => {
  const share = async (scopedLimits) => card(await drawFleetPage("host", { snap: one({ jobs: [{ id: "gh-a", p: "web", at: NOW - 1000, m: 4096, c: 200 }] }, { scopedLimits }) }), "p-who-room").text;
  assert.match(await share({ limits: [{ scope: "project:web", hostShare: 50, minJobs: 2 }] }), /web at most 50% of it, keeps room for 2 jobs/);
  assert.match(await share({ unreadable: true }), /One project's sharenot known here/);
});

test("what a machine published is drawn as text", async () => {
  const markup = await drawFleetPage("host", { snap: one({ version: '<img onerror="x">', tz: "<script>x</script>", image: '"><i>' }, { hostDescriptions: { build3: "<b>loud</b>" } }) });
  assert.doesNotMatch(markup, /<img onerror|<script>x|"><i>|<b>loud/);
  assert.match(markup, /&lt;b&gt;loud/);
});

test("the week in blocks of six hours: an hour with no history is neither busy nor idle, and the average weighs what was seen", async () => {
  const cap = { window: { fromMs: NOW - 7 * 24 * HOUR, toMs: NOW, bucketMs: HOUR } };
  const bucket = (i, over) => ({ fromMs: NOW - 7 * 24 * HOUR + i * HOUR, coveredMs: HOUR, busyMs: HOUR, avgMilli: 1000, peak: 1, ...over });
  const blocks = weekBlocks(cap, [bucket(0, { avgMilli: 3000, peak: 3 }), bucket(1, { coveredMs: HOUR / 2, avgMilli: 0, peak: 0 }), bucket(7, { coveredMs: 0 })]);
  assert.equal(blocks.length, 28);
  assert.deepEqual(blocks[0], { average: 2, peak: 3 });
  assert.equal(blocks[1], null);
  const week = async (over) => card(await drawFleetPage("host", over), "p-who-week");
  const got = await week({});
  assert.match(got.text, /In use on average1\.4 of 3.*Most at once3full for 21% of the time known.*Wait for a slot1m95 of 100 waited less, half less than 9s/);
  assert.equal((got.html.match(/class="hw-none"/g) ?? []).length, 4);
  assert.match(got.text, /Busy50% of the timeIdle36% of the timeNo history14% of the time/);
  assert.match(got.text, /pi-dispatch capacity --host build3 --since 7d/);
  assert.doesNotMatch(got.html, /NaN|Infinity/);
  const none = { window: cap.window, hosts: [], coverage: [], sourcesRead: true };
  assert.match((await week({ cap: none })).text, /No history is kept here for this machine\./);
  assert.match((await week({ cap: { ...none, sourcesRead: false } })).text, /The machine's history could not be read\./);
  assert.match((await week({ cap: { unreachable: true } })).text, /could not be read/);
});

test("Labels and versions: beside the other machines, and not known while one of them publishes nothing", async () => {
  const labels = async (opts) => card(await drawFleetPage("host", opts), "p-who-labels").text;
  assert.match(await labels({}), /sha256:aaaaaaaa, as the others/);
  const rows = (other) => fleetSnapshot({ hostBudgets: [machineRow({ caps: ["l:gpu", "l:arch:arm64", "s:github"], capsSeen: true }), machineRow({ name: "mini1", ...other })] });
  assert.match(await labels({ snap: rows({ imageDigest: `sha256:${"b".repeat(64)}` }) }), /arch:arm64 gpu.*sha256:aaaaaaaa, not the same as mini1/);
  assert.match(await labels({ snap: rows({ fpCron: null }) }), /Triggers fileaaaaaaaa, whether the others have the same is not known: not every one publishes it/);
  assert.match(await labels({ snap: rows({}), consoleVersion: "5.7.0" }), /Upgrade to 5\.7\.0/);
  assert.match(await labels({ consoleVersion: "5.7.0", asks: [{ host: "build3", op: "upgrade", at: NOW - 90_000, to: "5.7.0" }] }), /An upgrade to 5\.7\.0 was asked/);
});

test("Doctor in full: every part it can look at, each check with its fix, an old result, one too long to publish, and none", async () => {
  const at = async (row, opts = {}) => card(await drawFleetPage("host", { snap: one({}, { doctor: { hosts: row === null ? [] : [row], more: 0 } }), ...opts }), "p-who-doctor");
  const got = await at(doctorRow({ checks: [{ id: "docker.1", level: "fail", label: "Daemon <b>unreachable</b>", fix: "Start the runtime" }, { id: "node.1", level: "ok" }, { id: "env.2", level: "warn", label: "W", fix: null }] }));
  assert.equal(DOCTOR_SECTIONS.length, 33);
  assert.equal(got.el.querySelectorAll(".hd-sec").length, 33);
  assert.match(got.text, /docker: failing/);
  assert.match(got.text, /env: warning/);
  assert.match(got.text, /node: passing/);
  assert.match(got.text, /git.*: nothing to check here/);
  assert.match(got.text, /Daemon <b>unreachable<\/b> ?Start the runtime/);
  assert.match((await at(doctorRow({ ageMs: 72 * HOUR }))).text, /This result is old\./);
  const cut = await at(doctorRow({ more: 12 }));
  assert.match(cut.text, /12 more checks not published/);
  assert.match(cut.text, /nothing published/, "a part whose checks were left out is not called empty");
  assert.match((await at(doctorRow({ checks: [], counts: { ok: 43, warn: 0, fail: 0 } }))).text, /Every check passed\./);
  assert.match((await at(doctorRow({ by: { worker: false, uid: 1002 }, workerRun: { uid: 1001, at: NOW } }))).text, /It took the place of its worker's own run \(uid 1001\)/);
  assert.match((await at({ name: "build3", unreadable: true })).text, /cannot be read \(a worker of another version/);
  assert.match((await at(null)).text, /Doctor has not run on build3/);
  assert.deepEqual(concurrencyAboveBudget({ data: { snapshot: { doctor: { hosts: [{ name: "a", checks: [{ label: "Concurrency 6 is above this host's slot budget of 4" }] }] } } } }, "a"), { concurrency: 6, budget: 4 });
});

test("a viewer reads the same page with no button, address, path, process, image name or check's words, and no Settings", async () => {
  const snap = one({ consumerHealth: { ...healthy, hold }, restartNeeded: ["PI_SECRET_THING"] }, { doctorSelf: "build3" });
  const markup = await drawFleetPage("host", { role: "viewer", snap, machine: { self: "build3", disk: FULL_DISK() }, consoleVersion: "5.7.0", setupGranted: true });
  const main = doc(markup).getElementById("main");
  assert.deepEqual([...main.querySelectorAll("form")].map((f) => f.getAttribute("data-action")).filter(Boolean), []);
  assert.doesNotMatch(main.textContent, /PI_SECRET_THING|\/var\/lib|\/srv\/|process 4242|ghcr\.io|job image is missing|CPU reserve is not held|Or on the host|pi-dispatch capacity/);
  assert.match(main.textContent, /1 failing, 1 warning, 40 passing/);
  // The same machine to an operator has each of them, so none of the words above is one the page never draws.
  const operator = doc(await drawFleetPage("host", { snap, machine: { self: "build3", disk: FULL_DISK() }, consoleVersion: "5.7.0", setupGranted: true })).getElementById("main").textContent;
  for (const words of [/PI_SECRET_THING/, /process 4242/, /ghcr\.io/, /job image is missing/]) assert.match(operator, words);
});

test("neither an agent nor the Assistant is read a machine's disk, its log or its settings", async () => {
  const deps = { now: () => NOW, fleet: { snapshot: async () => fleetSnapshot({ hostDescriptions: { build3: "DESCRIPTION-CANARY" } }), runsPage: async () => ({ runs: [] }) }, hostCapacity: async () => null, machine: machineReads({ self: "build3", log: { at: NOW, by: "ops", shown: { lines: ["LOG-CANARY"] } } }) };
  for (const page of ["host", "host-settings"]) for (const who of [{ role: "agent" }, { role: "operator", chat: true }]) {
    const data = await loadPageData(page, { name: "build3" }, deps, who);
    assert.equal(data.machine, undefined, `${page} ${JSON.stringify(who)}`);
    assert.doesNotMatch(JSON.stringify(data), /LOG-CANARY|\/srv\/pi/);
  }
  assert.ok((await loadPageData("host", { name: "build3" }, deps, { role: "viewer" })).machine.disk.volumes.length > 0);
  assert.equal((await loadPageData("host-settings", { name: "build3" }, deps, { role: "viewer" })).machine, undefined, "its Settings are an operator's");
});

test("a live page is not sent its week again: that is read once, when it opens", async () => {
  const deps = { now: () => NOW, fleet: { snapshot: async () => fleetSnapshot(), runsPage: async () => ({ runs: [] }) }, hostCapacity: async () => null, machine: machineReads() };
  const data = await loadPageData("host", { name: "build3" }, deps, { role: "operator" });
  const ids = async (d) => (await pagePanels("host", { query: { name: "build3" }, session: { name: "ops", role: "operator" }, data: d })).map((p) => p.id);
  assert.ok((await ids(data)).includes("p-who-week"));
  assert.ok(!(await ids({ ...data, live: true })).includes("p-who-week"));
  assert.ok((await ids({ ...data, live: true })).includes("p-wdk-now"));
});
