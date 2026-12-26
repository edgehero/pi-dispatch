import assert from "node:assert/strict";
import { test } from "node:test";
import { buildHookRun } from "@edgehero/pi-dispatch/hook-runs";
import { readConnections, modelConnections } from "../src/connections-view.mjs";
import { notifications } from "../src/console/panels/settings.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";

const AT = Date.UTC(2026, 10, 1, 12);
const run = (change = {}) => buildHookRun({ jobId: "gh-1", outcome: "failed", reason: "infra", detail: "exit", code: 0, ...change }, AT - 60_000);
const history = (runs) => ({ hosts: [{ name: "mini1", runs }], partial: false, more: 0 });
const reads = { environment: () => ({ env: {} }), endpoints: () => [], allowlist: () => [] };

test("Connections alone reads history using live names; Setup opts out; model projection gets safe records and counts", async () => {
  const calls = [];
  const options = { now: AT, redis: {}, snapshot: { hostBudgets: [{ name: "mini1" }] }, reads: { ...reads, hookRuns: (_redis, opts) => { calls.push(opts); return history([run({ code: 3 }), run({ detail: "timeout", code: null })]); } } };
  const view = await readConnections(options);
  assert.deepEqual(calls, [{ names: ["mini1"] }]);
  const model = modelConnections(view);
  assert.deepEqual(model.hookRuns.hosts[0].counts, { exit: 1, timeout: 1 });
  assert.equal(model.hookRuns.hosts[0].runs[0].code, 3);
  await readConnections({ ...options, publications: false });
  assert.equal(calls.length, 1, "the shared Setup metadata read does not read published history");
  const down = await readConnections({ ...options, reads: { ...reads, hookRuns: () => { throw Error("private-token"); } } });
  assert.equal(down.notify.history.partial, true);
  assert.doesNotMatch(JSON.stringify(modelConnections(down)), /private-token/);
  assert.equal(modelConnections({ notify: { history: history([{ ...run(), jobId: "private/path" }]) } }).hookRuns.hosts[0].counts, null);
});

test("both human roles get each machine's last script and its result in words, not by colour alone", () => {
  const view = (role, notify) => ({ role, page: "settings-notifications", query: {}, data: { connections: { notify } } });
  for (const role of ["operator", "viewer"]) for (const [fields, words] of [[{ code: 3 }, "exit 3"], [{ code: 1000 }, "exit 1000"], [{ code: 3221225477 }, "exit 3221225477"], [{ detail: "timeout", code: null }, "took too long and was stopped"], [{ detail: "unresolvable", code: null }, "was not run: no script that may run is there"]]) {
    const markup = String(notifications(view(role, { triggers: [], history: history([run(fields), run()]) })));
    const doc = parseDocument(`<html><body>${markup}</body></html>`);
    assert.ok(doc.querySelector('a[href="/fleet/host?name=mini1"]'));
    const cells = doc.querySelector("tbody tr").querySelectorAll("td");
    assert.ok(cells[2].textContent.includes(`failed job, ${words}`), `${role}: ${cells[2].textContent}`);
    assert.match(markup, /datetime="2026-11-01T11:59:00.000Z"/);
    assert.match(doc.body.textContent, /The last script on mini1 did not end well, so a failure there may have reached nobody\./);
    assert.equal(doc.querySelector('a[href="/run?id=gh-1"]')?.textContent ?? null, role === "operator" ? "gh-1" : null, "the run's own page is an operator's link");
    assert.match(doc.body.textContent, /The last 2 on mini1/);
    assert.match(doc.body.textContent, /for infra/);
  }
  const well = String(notifications(view("viewer", { triggers: [], history: history([run()]) })));
  assert.match(well, /failed job, exit 0/);
  assert.doesNotMatch(well, /did not end well|healthy|delivered/, "an exit says how the script ended, never that a message arrived");
  const none = String(notifications(view("viewer", { triggers: [], history: { partial: false, more: 0, hosts: [{ name: "mini1", runs: [], absent: true }] } })));
  assert.match(none, /none in 7 days/);
  assert.doesNotMatch(none, /healthy|delivered|tone-ok/);
  const unread = String(notifications(view("viewer", { triggers: [], history: { partial: true, more: 0, hosts: [] } })));
  assert.match(unread, /results could not be read, so a machine may be missing here\./);
  assert.doesNotMatch(unread, /none in 7 days/);
});
