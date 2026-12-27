// What works in a project as a running console reads it, over a real Valkey, the worker's own store and the console's whole reader (issue #1668).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { makeProgressStore, progressKeys } from "@edgehero/pi-dispatch/progress-store";
import { WEEK_ZONE_KEY } from "@edgehero/pi-dispatch/week-store";
import { loadPartsNow, loadPartWeeks } from "../src/console/project-pages-load.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// No file starts a console on database 15: a console says its own time zone, which is the week's (`week:zone`).
const url = process.env.VALKEY_TEST_URL ? Object.assign(new URL(process.env.VALKEY_TEST_URL), { pathname: "/15" }).toString() : undefined;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the tests of a project's progress REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; a project's progress reads a real Valkey";
const ID = "progress-view-shop";
const PROJECT = { id: ID, members: ["github:acme/web"], progress: { parts: [{ id: "checkout", name: "Checkout", label: "shop" }, { id: "exports", name: "Exports", label: "exports" }], repair: [] } };
const askedOr = (read, fallback) => Promise.resolve().then(read).catch(() => fallback);
let redis = null, reader = null, zoneBefore = null;
const clear = () => redis.del(progressKeys.part(ID, "checkout"), progressKeys.part(ID, "exports"), progressKeys.photo(ID), progressKeys.asked(ID), progressKeys.repair(ID), progressKeys.pictures(ID));
before(async () => {
  if (skip) return;
  const { makeRedisClient } = await import("@edgehero/pi-dispatch/connection");
  redis = makeRedisClient(url);
  redis.on("error", () => {});
  zoneBefore = await redis.get(WEEK_ZONE_KEY);
  await clear();
  reader = createFleetReader({ valkeyUrl: url, logsDir: tempDir("progress-view-") });
});
after(async () => {
  if (redis === null) return;
  await clear();
  if (zoneBefore === null) await redis.del(WEEK_ZONE_KEY);
  await reader.dispose();
  await redis.quit();
});

test("#1668 the console's own reader has the parts beside a run's progress: their state, a person's mark, and a photo that waits", { skip }, async () => {
  assert.equal(typeof reader.progress, "function", "the progress of one run, which is another thing of the same name");
  // Just named, and no worker has looked at them: known, and not started.
  const fresh = { snapshot: { projects: { projects: [PROJECT] } } };
  await loadPartsNow({ projectProgress: reader.projectProgress }, { data: fresh, who: { role: "operator" }, askedOr });
  await loadPartWeeks({ projectProgress: reader.projectProgress }, { data: fresh, project: PROJECT, who: { role: "operator" }, now: Date.now(), askedOr, full: true });
  assert.deepEqual([fresh.partsNow.projects[ID].work, fresh.partsNow.projects[ID].counts], [{ works: 0, of: 2, unread: 0 }, { none: 2 }]);
  assert.deepEqual([fresh.partWeeks.weeks.at(-1).work, fresh.partWeeks.weeks.at(-2).state], [{ works: 0, of: 2, unread: 0 }, "before"]);
  const store = makeProgressStore({ redis });
  for (const part of ["checkout", "exports"]) await store.name(ID, part);
  await store.note(ID, "checkout", { k: "passed", at: Date.now(), sha: "a".repeat(40), run: "main-1" });
  const deps = { projectProgress: reader.projectProgress };
  const snapshot = { projects: { projects: [PROJECT] } };
  for (const [role, names] of [["operator", true], ["viewer", false]]) {
    const data = { snapshot };
    await loadPartsNow(deps, { data, who: { role }, askedOr });
    await loadPartWeeks(deps, { data, project: PROJECT, who: { role }, now: Date.now(), askedOr, full: true });
    assert.equal(data.partsNow.state, "read", role);
    assert.deepEqual(data.partsNow.projects[ID].work, { works: 1, of: 2, unread: 0 });
    assert.equal(data.partWeeks.state, "ready", role);
    assert.deepEqual([data.partWeeks.weeks.length, data.partWeeks.weeks.at(-1).state, data.partWeeks.weeks.at(-1).work.works, data.partWeeks.weeks[0].state], [10, "ready", 1, "before"]);
    assert.equal(JSON.stringify([data.partsNow, data.partWeeks]).includes("Checkout"), names, role);
  }
  assert.deepEqual(await reader.projectProgress.part(ID, "exports"), { marked: false });
  await reader.projectProgress.mark(ID, "exports", true, "sam");
  assert.deepEqual(await reader.projectProgress.part(ID, "exports"), { marked: true });
  const now = await reader.projectProgress.now([PROJECT]);
  assert.deepEqual(now.parts.get(ID).map((p) => [p.id, p.state, p.by]), [["checkout", "works", undefined], ["exports", "works", "sam"]]);
});
