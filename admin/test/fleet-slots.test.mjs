import assert from "node:assert/strict";
import test from "node:test";
import { slotJobs } from "../src/console/panels/fleet-parts.mjs";

const kinds = (slots) => slots.map((x) => x.kind);

test("#1714 a machine's slots hold its running jobs by name, then what a job that is gone holds, then what is free", () => {
  const snapshot = { active: [{ jobId: "a", host: "mini1", project: "web" }, { jobId: "b", host: "mini2" }] };
  const slots = slotJobs(snapshot, { name: "mini1", jobs: [{ id: "container:x", o: true }, { id: "a" }] }, 4);
  assert.deepEqual(kinds(slots), ["run", "held", "free", "free"]);
  assert.equal(slots[0].row.project, "web");
});

test("#1714 a job that no list names still takes its slot, and one that waits for an answer takes none", () => {
  const slots = slotJobs({ active: [{ jobId: "b", host: "other" }] }, { name: "mini1", jobs: [{ id: "b" }, { id: "c", w: true }] }, 2);
  assert.deepEqual(kinds(slots), ["run", "free"]);
  assert.equal(slots[0].row, null);
});

test("#1714 a machine that runs more than its slots shows each job and no free slot", () => {
  assert.deepEqual(kinds(slotJobs({}, { name: "m", jobs: [{ id: "a" }, { id: "b" }] }, 1)), ["run", "run"]);
  assert.deepEqual(slotJobs(null, null, 0), []);
});
