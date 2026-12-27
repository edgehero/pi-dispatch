// One rule says which automation a run came from (issue #1572): the worker, which closes the week, builds its rows from the parsed file and the
// console from its own display rows, and a run must be the same automation's on both.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { automationIndex, automationOfRun, automationRows } from "@edgehero/pi-dispatch/run-automation";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { readTriggers } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

test("the worker's rows and the console's name the same automation for every run, one that is off among them", () => {
  const triggersPath = join(tempDir("automation-rows-"), "triggers.json");
  const github = (flow) => ({ kind: "github", flow });
  writeFileSync(triggersPath, JSON.stringify({ version: 26, triggers: [
    { name: "Fix api issues", on: { type: "label", any: ["pi"] }, run: github("fix") },
    { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { ...github("tidy"), repository: "acme/web", task: "Fix broken links." } },
    { name: "Off for now", off: true, on: { type: "comment", phrase: "@pi" }, run: github("answer") },
    { name: "Read reports", on: { type: "issue", action: ["closed"] }, run: github("triage") },
  ] }));
  const worker = automationRows(parseTriggers(readFileSync(triggersPath, "utf8"), triggersPath));
  const consoles = readTriggers({ triggersPath }).triggers;
  assert.equal(worker.length, 4);
  assert.deepEqual(worker.map(({ index, type, id, forge }) => ({ index, type, id, forge })), consoles.map(({ index, type, id = null, forge = null }) => ({ index, type, id, forge })));
  assert.deepEqual(worker.map((row) => row.name), ["Fix api issues", null, "Off for now", "Read reports"]);
  const [mine, theirs] = [worker, consoles].map(automationIndex);
  for (const record of [
    { jobId: "gh-1", kind: "github", triggerIndex: 0, trigger: "label" }, { jobId: "gh-2", kind: "github", triggerIndex: 2, trigger: "comment" }, { jobId: "gh-3", kind: "github", triggerIndex: 9, trigger: "label" },
    { jobId: "repeat:docs:1766700000000", kind: "github" }, { jobId: "gh-4", kind: "github", triggerIndex: 3, trigger: "issue" }, { jobId: "gh-5", kind: "github" }, { jobId: "local-1", kind: "local" },
  ]) {
    const at = (index) => { const row = automationOfRun(record, index); return row ? row.index : row; };
    assert.equal(at(mine), at(theirs), record.jobId);
  }
});
