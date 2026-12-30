import assert from "node:assert/strict";
import { test } from "node:test";
import { FLEET_DRAW } from "./helpers/fleet-goldens.mjs";
import { cardDocument } from "./helpers/card-structure.mjs";

// Read production-rendered HTML, not PAGE_LAYOUT source. A panel can exist and still be in the wrong column.
const panel = (doc, id) => { const node = doc.byId.get(id); assert.ok(node, `${id} rendered`); return node; };

test("a machine's page: what is wrong and its jobs lead over the whole width, its week stands beside its room and its disk, and what a line opens stands after the rest of it (#1715)", async () => {
  const doc = cardDocument(await FLEET_DRAW["host-fresh.operator"]());
  const order = ["p-whc-look", "p-whc-jobs", "p-whc-week", "p-whc-room", "p-whc-disk", "p-whc-rest"];
  const opened = ["p-whc-list", "p-whc-takers", "p-whc-room-open", "p-whc-week-open", "p-whc-doctor", "p-whc-venues", "p-whc-kept", "p-whc-labels", "p-whc-probes"];
  const parent = (id) => panel(doc, id).ancestors.at(-1).start;
  const at = [...order, ...opened].map((id) => panel(doc, id).start);
  assert.deepEqual(at, [...at].sort((a, b) => a - b), "on a phone in this order: what is wrong comes first");
  assert.equal(parent("p-whc-room"), parent("p-whc-disk"), "its room and its disk share a column");
  assert.notEqual(parent("p-whc-week"), parent("p-whc-room"), "and its week has the other");
  assert.equal(new Set(["p-whc-look", "p-whc-jobs", "p-whc-rest"].map(parent)).size, 1, "the others take the whole width");
  assert.notEqual(parent("p-whc-look"), parent("p-whc-week"));
});

test("the same card layouts retain their facts and fixes for viewers without mutation or command controls", async () => {
  for (const key of ["fleet-running.viewer", "jobs-running.viewer", "locks-one.viewer", "host-fresh.viewer", "venues-openshell.viewer"]) {
    const doc = cardDocument(await FLEET_DRAW[key]());
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, `${key}: no mutation form`);
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-copy")), false, `${key}: no operator command copy control`);
    assert.ok(doc.byId.has({ fleet: "p-wfc-machines", jobs: "p-wjc-qall", locks: "p-wlc-all", host: "p-whc-doctor", venues: "p-wvc-one" }[key.split("-")[0]]), `${key}: facts remain visible`);
  }
});

test("a read-only console draws Fleet's pages for an operator with no form", async () => {
  for (const key of ["fleet-read-only.operator", "jobs-read-only.operator", "host-read-only.operator", "host-settings-read-only.operator", "host-retire-read-only.operator", "upgrade-read-only.operator"]) assert.equal(cardDocument(await FLEET_DRAW[key]()).nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, key);
});

// Issue #1361: the four pages' panels in the order the cards draw them, one under the other, each head's tabs naming the page.
test("Fleet's pages draw their panels in the cards' order, under the tab of the page they are", async () => {
  const orders = {
    "fleet-states.operator": ["Machines", ["p-wfc-state", "p-wfc-filter", "p-wfc-machines", "p-wfc-all"]],
    "jobs-part-paused.operator": ["Jobs", ["p-wjc-state", "p-wjc-active", "p-wjc-qall", "p-wjc-hall", "p-wjc-fall", "p-wjc-pause", "p-wjc-schedall"]],
    "locks-one.operator": ["Locks", ["p-wlc-all", "p-wlc-line", "p-wlc-held", "p-wlc-set"]],
    "host-settings.operator": ["Settings", ["p-whsc-run", "p-whsc-id", "p-whsc-asked", "p-whsc-room", "p-whsc-keep", "p-whsc-hold", "p-whsc-f1", "p-whsc-f2", "p-whsc-f3", "p-whsc-f4", "p-whsc-f5", "p-whsc-f6", "p-whsc-f7", "p-whsc-f8", "p-whsc-f9", "p-whsc-f10", "p-whsc-f11", "p-whsc-f12"]],
    "host-retire.operator": [null, ["p-whrc-bound", "p-whrc-retire", "p-whrc-rename", "p-whrc-all", "p-whrc-steps", "p-whrc-renamef", "p-whrc-now"]],
    "host-add-joined.operator": ["Machines", ["p-whac-s1", "p-whac-s2", "p-whac-s3", "p-whac-s4"]],
    "host-add-slow.operator": ["Machines", ["p-whac-line", "p-whac-stuck"]],
    "host-add-came.operator": ["Machines", ["p-whac-then", "p-whac-line"]],
    "upgrade-stopped.operator": [null, ["p-wupc-stop", "p-wupc-order", "p-wupc-back", "p-wupc-yours", "p-wupc-full", "p-wupc-what", "p-wupc-backs"]],
    "venues.operator": ["Venues", ["p-wvc-all", "p-wvc-compare", "p-wvc-one", "p-wvc-serves", "p-wvc-fl", "p-wvc-gw"]],
  };
  for (const [key, [tab, ids]] of Object.entries(orders)) {
    const doc = cardDocument(await FLEET_DRAW[key]());
    const at = ids.map((id) => panel(doc, id).start);
    assert.deepEqual(at, [...at].sort((a, b) => a - b), `${key}: ${ids.join(", ")}`);
    const current = doc.nodes.filter((node) => node.tag === "a" && node.attrs["aria-current"] === "page").map((node) => doc.within(node).replace(/<[^>]*>/g, "").trim());
    if (tab === null) assert.equal(doc.nodes.some((node) => /(?:^| )wf-views(?: |$)/.test(node.attrs.class ?? "")), false, `${key}: a page of its own, under no tab`);
    else assert.ok(current.includes(tab), `${key}: ${tab} is the open tab (${current.join(", ")})`);
  }
});
