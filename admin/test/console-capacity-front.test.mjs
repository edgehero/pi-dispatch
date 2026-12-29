import assert from "node:assert/strict";
import { test } from "node:test";
import { capacityBars, slotShare } from "../src/console/panels/capacity-front.mjs";
import { cardDocument, cardText } from "./helpers/card-structure.mjs";
import { fleetCapacity } from "./helpers/spend-fleet.mjs";
import { drawSpend, spendFixture } from "./helpers/spend-goldens.mjs";

// Issue #1716, the WorkSpendCapacityCalm card: what stands above "The rest of it" on Capacity.
const HOUR = 3_600_000;
const panel = (page, id) => { const doc = cardDocument(page); assert.ok(doc.byId.get(id), id); return doc.within(doc.byId.get(id)); };
const said = (page, id) => cardText(panel(page, id)).replace(/&#39;/g, "'").replace(/ +([.,])/g, "$1");
const draw = (change = () => {}, { role = "operator", query = "range=7d", readOnly = false } = {}) => { const capacity = fleetCapacity(); change(capacity); return drawSpend("insights-capacity", { role, query, readOnly, payload: { ...spendFixture(), capacity } }); };
const top = async (change) => said(await draw(change), "p-wcpc-top");

test("whether there is room is said from what was in use and how long jobs waited, and not known is no room", async () => {
  const at = (busyPerMille, p50Ms) => top((c) => { c.fleet.busyPerMille = busyPerMille; c.fleet.waits = { n: 9, p50Ms, p95Ms: null }; });
  assert.match(await at(799, 60_000), /^There is room/);
  assert.match(await at(800, 60_000), /^Almost no room/);
  assert.match(await at(100, 10 * 60_000), /^Jobs wait for a slot/, "a long wait is no room, however idle the nights are");
  assert.match(await at(100, 10 * 60_000 - 1), /^There is room/);
  const none = await at(null, null);
  assert.match(none, /^Not known if there is room/); assert.match(none, /How much of your slots was in use is not known\./);
  assert.doesNotMatch(none, /0%|There is room/);
});

test("the most at once is of the slots there are, and a peak of none over machines nobody read is not a quiet fleet", async () => {
  const at = (over) => top((c) => { c.fleet.peakAtMs = null; for (const [k, v] of Object.entries(over)) if (k in c.fleet) c.fleet[k] = v; else c[k] = v; });
  assert.match(await at({ peak: 5, totalSlots: 9 }), /At most 5 of 9 ran at once\./);
  assert.match(await at({ peak: 9, totalSlots: 9 }), /All 9 were in use at once\./);
  assert.match(await at({ peak: 5, totalSlots: null }), /At most 5 ran at once\./);
  assert.match(await at({ peak: 0 }), /No job ran\./);
  assert.doesNotMatch(await at({ peak: 0, venuesUnreadable: true }), /No job ran/);
  assert.match(await at({ peak: 5, totalSlots: null, venuesUnreadable: true }), /At most 5 ran at once/, "one the records do show is still theirs");
});

test("a bar holds the time it has data for: a gap is no data, never idle", () => {
  const b = (i, over) => ({ fromMs: i * HOUR, coveredMs: HOUR, avgMilli: 2000, peak: 2, fullMs: 0, ...over });
  const window = { fromMs: 0, toMs: 4 * HOUR, bucketMs: HOUR };
  const host = { slots: 4, buckets: [b(0), b(1, { coveredMs: HOUR / 2, avgMilli: 4000, peak: 4, fullMs: 1 }), b(3, { avgMilli: 0, peak: 0 })] };
  const bars = capacityBars(host, window, 4 * HOUR);
  assert.deepEqual(bars.map((x) => [x.share, x.avg, x.peak, x.full]), [[1, 2, 2, false], [0.5, 4, 4, true], [0, null, 0, false], [1, 0, 0, false]]);
  assert.equal(capacityBars(host, window, 2.5 * HOUR).length, 3, "no bar for hours that are not here yet");
  assert.equal(capacityBars(host, { fromMs: 0, toMs: 90 * HOUR, bucketMs: HOUR }, null).length, 45, "a longer range joins its hours");
  // Two hours at 2, half an hour at 4 and an hour at none, over the 2.5 hours that have data, of 4 slots.
  assert.equal(slotShare(host), (2 + 2 + 0) / 2.5 / 4);
  assert.equal(slotShare({ ...host, slots: null }), null);
  assert.equal(slotShare({ slots: 4, buckets: [] }), null, "no history is not 0%");
});

test("a machine whose slots, history or fullness are not known says so on its line, and more than eight have a line of their own", async () => {
  const doc = await draw((c) => { c.hosts[0].slots = null; });
  assert.match(said(doc, "p-wcpc-each"), new RegExp(`${fleetCapacity().hosts[0].name} slots not known`));
  const many = await drawSpend("insights-capacity", { query: "range=7d", payload: { ...spendFixture(), capacity: fleetCapacity({ machines: Array.from({ length: 10 }, (_, i) => [`runner-${i}`, 2]), gap: [null] }) } });
  assert.equal([...panel(many, "p-wcpc-each").matchAll(/href="#p-cap-/g)].length, 8);
  assert.match(said(many, "p-wcpc-each"), /2 more/);
});

test("who used it adds a project's hours over the machines, and what has no name in the report is others, not lost", async () => {
  const doc = await draw((c) => {
    c.hosts[0].projectMs = [{ project: "web", runMs: 3 * HOUR }, { project: null, runMs: HOUR }, { others: 2, runMs: 2 * HOUR }];
    for (const h of c.hosts.slice(1)) h.projectMs = [];
    c.hosts[1].projectMs = [{ project: "web", runMs: 2 * HOUR }, { project: "api", runMs: null }];
  });
  const who = said(doc, "p-wcpc-who");
  assert.match(who, /web 63%/); assert.match(who, /no project 13%/); assert.match(who, /2 others 25%/);
  assert.doesNotMatch(who, /api/, "hours nobody counted are no zero");
  assert.match(said(await draw((c) => { for (const h of c.hosts) h.projectMs = []; }), "p-wcpc-who"), /No job ran in this range\./);
});

test("what jobs keep is of the machine that kept most, and says more than they use only where it is", async () => {
  const kept = (cpu, used) => ({ cpuCenti: { value: cpu, of: 800 }, usedCpuCenti: used === null ? null : { value: used, of: 800 }, memMiB: { value: 4096, of: 16384 } });
  const at = (a, b) => draw((c) => { c.hosts.forEach((h) => { h.kept = null; }); c.hosts[0].kept = a; c.hosts[1].kept = b; });
  const names = fleetCapacity().hosts.map((h) => h.name);
  const doc = said(await at(kept(200, 100), kept(600, 150)), "p-wcpc-size");
  assert.match(doc, /^Jobs keep more than they use/); assert.ok(doc.includes(`on ${names[1]}`)); assert.ok(!doc.includes(`on ${names[0]}`));
  assert.match(said(await at(kept(200, null), null), "p-wcpc-size"), /^What jobs keep/, "without what was used nothing is said of it");
  assert.match(said(await at(null, null), "p-wcpc-size"), /Not known: no machine here says what its jobs may take\./);
});

test("a report that could not be read draws no line, no bar and no zero, and a viewer reads the same page as an operator but for the way to change it", async () => {
  const gone = await drawSpend("insights-capacity", { payload: { ...spendFixture(), capacity: { unreachable: "unavailable" } } });
  assert.match(said(gone, "p-wcpc-top"), /could not be read/);
  for (const id of ["p-wcpc-each", "p-wcpc-size", "p-wcpc-who", "p-wcpc-rest"]) assert.equal(said(gone, id), "", id);
  for (const id of ["p-wcpc-top", "p-wcpc-each", "p-wcpc-size", "p-wcpc-who", "p-wcpc-rest"]) assert.equal(said(await draw(undefined, { role: "viewer" }), id), said(await draw(), id).replace("Change what a job gets ", ""), id);
});

test("a little is never drawn as none, and history that is missing is said", async () => {
  assert.match(await top((c) => { c.fleet.busyPerMille = 4; }), /<1% of your slots were in use/);
  assert.match(await top((c) => { c.fleet.busyPerMille = 0; }), /(?<!<)\b0% of your slots were in use/);
  const kept = said(await draw((c) => { for (const h of c.hosts) if (h.kept) h.kept = { cpuCenti: { value: 4, of: 400 }, usedCpuCenti: { value: 0, of: 400 }, memMiB: { value: 20, of: 8192 } }; }), "p-wcpc-size");
  assert.match(kept, /CPU kept on \S+ <0\.1 \/ 4 cores/); assert.match(kept, /CPU used 0 \/ 4 cores/); assert.match(kept, /Memory kept <0\.1 \/ 8 GiB/);
  assert.match(await top((c) => { c.fleet.incomplete = true; }), /Some history is missing, so this is of the time that has data\. Missing time is never idle\./);
  assert.doesNotMatch(await top((c) => { c.fleet.incomplete = false; }), /history is missing/);
});

test("what a job gets is changed on the machine the card is of, and only an operator has the way there", async () => {
  const doc = await draw(), host = /on (\S+)/.exec(said(doc, "p-wcpc-size"))[1];
  const href = /href="([^"]*)">Change what a job gets/.exec(panel(doc, "p-wcpc-size"))[1].replaceAll("&amp;", "&");
  const url = new URL(href, "http://console.invalid");
  assert.deepEqual([url.pathname, url.searchParams.get("host"), url.searchParams.get("change"), url.hash], ["/settings/defaults", host, "PI_JOB_CPUS", "#p-wdfc-xchange"], "the card is about CPU");
  const memory = panel(await draw((c) => { for (const h of c.hosts) if (h.kept) Object.assign(h.kept, { cpuCenti: null, usedCpuCenti: null }); }), "p-wcpc-size");
  assert.match(memory, /change=PI_JOB_MEMORY/, "where only memory is known, that");
  assert.doesNotMatch(panel(await draw(() => {}, { readOnly: true }), "p-wcpc-size"), /Change what a job gets/, "a read-only console has no form to open");
  assert.doesNotMatch(panel(await draw(() => {}, { role: "viewer" }), "p-wcpc-size"), /Change what a job gets/);
});
