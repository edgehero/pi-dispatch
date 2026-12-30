/** A new automation's own panel (issue #1724, point 9): what it waits for, what its first run came to, and when Last 30 days takes its place. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { NEW_RUNS } from "../src/console/panels/automation-first.mjs";
import { wentTo } from "./helpers/press.mjs";
import { AUTOMATION_RECORDS, drawAutomation, drawNew, keptOf, NOW } from "./helpers/automation-page-goldens.mjs";

const HOUR = 3_600_000;
const made = { at: NOW - 3 * HOUR, by: "sam" };
const RUN = AUTOMATION_RECORDS.find((r) => r.jobId === "gh-516");
const text = (html) => html.replace(/<svg[^]*?<\/svg>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();
const did = async (over) => { const page = await drawAutomation(over), at = page.indexOf('id="p-wa1c-did"'); return page.slice(at, page.indexOf("</section>", at)); };
const runs = (n) => Array.from({ length: n }, (_, i) => ({ ...RUN, jobId: `gh-9${String(i).padStart(2, "0")}`, startedAt: new Date(NOW - 2 * HOUR + i * 60_000).toISOString(), endedAt: new Date(NOW - 2 * HOUR + (i + 30) * 60_000).toISOString() }));

test("one that never ran says what it waits for and the most its first run may cost, with the three ways on for a person who may change it", async () => {
  const html = await did({ index: 3, state: { records: [] }, beside: keptOf(3, { made }) }), said = text(html);
  assert.match(said, /Just made Saved by sam, .* Its first run not yet What it came to when it ends It starts when its label is added\. Add pi:docs on the issue.*At most \$8\.00 is paid for it\./);
  assert.match(html, /href="[^"]*#wahc-start"[^>]*>[^]*?Start it on an issue/);
  assert.match(html, /href="\/automation\/check"/);
  assert.match(html, /data-action="automation-delete"/);
  const viewer = await did({ role: "viewer", index: 3, state: { records: [] }, beside: keptOf(3, { made }) });
  assert.doesNotMatch(viewer, /sam|data-action|Start it on|Check an event/);
  assert.match(text(viewer), /Just made/);
  assert.doesNotMatch(await did({ readOnly: true, index: 3, state: { records: [] }, beside: keptOf(3, { made }) }), /data-action|#wahc-start/);
});

test("after its first run the same place says what that came to, with the run a press away, until ten are in", async () => {
  const one = await did({ state: { records: [RUN] }, beside: keptOf(1, { made }) });
  assert.match(text(one), /After its first run.*Saved by sam, .* Its first run 1 hour What it came to yours to merge It worked on web#516\. What it cost was not metered\. See the run Edit/);
  assert.match(one, new RegExp(`href="[^"]*${RUN.jobId}"`));
  assert.match(text(await did({ state: { records: runs(NEW_RUNS - 1) }, beside: keptOf(1, { made }) })), /After its first run.*8 runs since then: History\. From 10 runs on Last 30 days stands here\./);
  assert.match(text(await did({ state: { records: runs(NEW_RUNS) }, beside: keptOf(1, { made }) })), /^id="p-wa1c-did" data-panel> Last 30 days/);
});

test("a run from before it was made is not its first, one nobody added here has no such panel, and one whose runs were not read claims no first run", async () => {
  const old = { ...RUN, startedAt: new Date(made.at - HOUR).toISOString(), endedAt: new Date(made.at - HOUR / 2).toISOString() };
  assert.match(text(await did({ state: { records: [old] }, beside: keptOf(1, { made }) })), /Just made/);
  assert.match(text(await did({ state: { records: [RUN] }, beside: keptOf(1) })), /Last 30 days/);
  assert.doesNotMatch(text(await did({ state: { history: false }, beside: keptOf(1, { made }) })), /Just made|After its first run/);
  assert.doesNotMatch(await did({ role: "agent", state: { records: [RUN] }, beside: keptOf(1, { made }) }), /After its first run|sam/);
});

test("a change stands on the page until ten runs are in, and is then a line in Last 30 days for an operator by name and a viewer without", async () => {
  const change = { by: "sam", was: { maxCostUsd: "8.00" }, now: { maxCostUsd: "5.00" } };
  const page = async (role, days) => drawAutomation({ role, beside: keptOf(1, { changed: { ...change, at: NOW - days * 24 * HOUR } }) });
  const now = await page("operator", 0.1);
  assert.match(text(now), /After a change .*History .*In full/, "in the place of Last 30 days, with its two ways on");
  assert.match(now, /<section id="p-wa1c-did" data-panel><\/section>/, "its slot is empty");
  assert.equal(now.match(/id="wa1c-delivered"/g).length, 1);
  // One that is new says so first, and its change under that.
  const fresh = await drawAutomation({ state: { records: [RUN] }, beside: keptOf(1, { made, changed: { ...change, at: NOW - 1000 } }) });
  assert.doesNotMatch(fresh, /<section id="p-wa1c-did" data-panel><\/section>/);
  assert.match(text(fresh), /After its first run.*After a change/);
  const later = text(await page("operator", 14));
  assert.doesNotMatch(later, /After a change/);
  assert.match(later, /Last 30 days/);
  assert.match(later, /On 24 Sep sam changed its limit in dollars a run from \$8\.00 to \$5\.00\./);
  assert.match(text(await page("viewer", 14)), /On 24 Sep a person changed its limit in dollars a run/);
});

test("one that was saved opens on its own page, and one that was deleted leads back to the list", async () => {
  const form = await drawNew({ query: "starts=json" });
  assert.deepEqual(await wentTo("automation-add", form, "/automation/triggers/new?starts=json", { automationRow: 5 }), ["/automation/triggers/5"]);
  assert.deepEqual(await wentTo("automation-add", form, "/automation/triggers/new?starts=json", { automationRow: "5/../../login" }), [], "only a row is followed");
  const own = await drawAutomation({ index: 3, state: { records: [] }, beside: keptOf(3, { made }) });
  assert.deepEqual(await wentTo("automation-delete", own, "/automation/triggers/4"), ["/automation"]);
});
