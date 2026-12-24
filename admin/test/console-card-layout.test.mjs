import assert from "node:assert/strict";
import { test } from "node:test";
import { FLEET_DRAW } from "./helpers/fleet-goldens.mjs";
import { cardDocument } from "./helpers/card-structure.mjs";

// Read production-rendered HTML, not PAGE_LAYOUT source. A panel can exist and still be in the wrong column.
const panel = (doc, id) => { const node = doc.byId.get(id); assert.ok(node, `${id} rendered`); return node; };

test("a machine's page: what is wrong now leads the wide column with its jobs, disk, venues and sandboxes; its room, week, versions and doctor stand beside it", async () => {
  const doc = cardDocument(await FLEET_DRAW["host-fresh.operator"]());
  const main = ["p-who-now", "p-who-jobs", "p-wdk-now", "p-who-venues", "p-who-kept"], side = ["p-who-room", "p-who-week", "p-who-labels", "p-who-doctor"];
  const parent = (id) => panel(doc, id).ancestors.at(-1);
  for (const ids of [main, side]) {
    assert.equal(new Set(ids.map((id) => parent(id).start)).size, 1, `${ids.join(", ")}: one column`);
    const at = ids.map((id) => panel(doc, id).start);
    assert.deepEqual(at, [...at].sort((a, b) => a - b), ids.join(", "));
  }
  assert.notEqual(parent(main[0]).start, parent(side[0]).start);
  assert.ok(panel(doc, main[0]).start < panel(doc, side[0]).start, "on a phone what is wrong comes first");
});

test("the same card layouts retain their facts and fixes for viewers without mutation or command controls", async () => {
  for (const key of ["fleet-running.viewer", "jobs-running.viewer", "locks-one.viewer", "host-fresh.viewer", "venues-openshell.viewer"]) {
    const doc = cardDocument(await FLEET_DRAW[key]());
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, `${key}: no mutation form`);
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-copy")), false, `${key}: no operator command copy control`);
    assert.ok(doc.byId.has({ fleet: "p-wf-machines", jobs: "p-wj-queues", locks: "p-wlk-list", host: "p-who-doctor", venues: "p-wvn-one" }[key.split("-")[0]]), `${key}: facts remain visible`);
  }
});

test("a read-only console draws Fleet's pages for an operator with no form", async () => {
  for (const key of ["fleet-read-only.operator", "jobs-read-only.operator", "host-read-only.operator", "host-settings-read-only.operator", "host-retire-read-only.operator", "upgrade-read-only.operator"]) assert.equal(cardDocument(await FLEET_DRAW[key]()).nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, key);
});

// Issue #1361: the four pages' panels in the order the cards draw them, one under the other, each head's tabs naming the page.
test("Fleet's pages draw their panels in the cards' order, under the tab of the page they are", async () => {
  const orders = {
    "fleet-states.operator": ["Machines", ["p-wf-state", "p-wf-filter", "p-wf-machines", "p-wf-line"]],
    "jobs-part-paused.operator": ["Jobs", ["p-wj-state", "p-wj-active", "p-wj-queues", "p-wj-held", "p-wj-failed", "p-wj-pause", "p-wj-sched"]],
    "locks-one.operator": ["Locks", ["p-wlk-list", "p-wlk-line", "p-wlk-held", "p-wlk-how"]],
    "host-settings.operator": ["Settings", ["p-whs-ident", "p-whs-room", "p-whs-venues", "p-whs-folders", "p-whs-terminal", "p-wdk-alone", "p-whs-requests", "p-whs-services", "p-whs-proxy", "p-whs-image", "p-whs-images", "p-whs-valkey", "p-whs-console"]],
    "host-retire.operator": ["Settings", ["p-whr-bound", "p-whr-gone", "p-whr-steps", "p-whr-rename"]],
    "host-add-joined.operator": ["Machines", ["p-wha-valkey", "p-wha-install", "p-wha-wait", "p-wha-checks"]],
    "upgrade-stopped.operator": ["Machines", ["p-wup-order", "p-wup-after", "p-wup-what", "p-wup-back"]],
    "venues.operator": ["Venues", ["p-wvn-list", "p-wvn-compare", "p-wvn-one", "p-wvn-serves", "p-wvn-floors", "p-wvn-gateway"]],
  };
  for (const [key, [tab, ids]] of Object.entries(orders)) {
    const doc = cardDocument(await FLEET_DRAW[key]());
    const at = ids.map((id) => panel(doc, id).start);
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${key}: ${ids.join(", ")}`);
    const current = doc.nodes.filter((node) => node.tag === "a" && node.attrs["aria-current"] === "page").map((node) => doc.within(node).replace(/<[^>]*>/g, "").trim());
    assert.ok(current.includes(tab), `${key}: ${tab} is the open tab (${current.join(", ")})`);
  }
});
