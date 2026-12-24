import assert from "node:assert/strict";
import { test } from "node:test";
import { FLEET_DRAW } from "./helpers/fleet-goldens.mjs";
import { cardDocument } from "./helpers/card-structure.mjs";

// Read production-rendered HTML, not PAGE_LAYOUT source. A panel can exist and still be in the wrong column.
const column = (node) => node.ancestors.findLast((parent) => parent.classes.includes("cols"));
const stackIn = (node, cols) => node.ancestors.find((parent) => parent.ancestors.at(-1) === cols);
const panel = (doc, id) => { const node = doc.byId.get(id); assert.ok(node, `${id} rendered`); return node; };

test("Host state leads the wide jobs/budget/history column and the registry/doctor sidebar", async () => {
  const doc = cardDocument(await FLEET_DRAW["host-stale.operator"]());
  const state = panel(doc, "p-hoststate");
  const jobs = panel(doc, "p-hostjobs");
  const cols = column(jobs);
  assert.ok(cols?.classes.includes("cols--wide-side"));
  assert.equal(column(state), undefined);
  assert.ok(state.end < cols.start);
  const main = stackIn(jobs, cols);
  for (const id of ["p-hostsandboxes", "p-hostbudget", "p-hostcap"]) assert.equal(stackIn(panel(doc, id), cols), main);
  const side = stackIn(panel(doc, "p-hostrow"), cols);
  assert.notEqual(side, main);
  assert.equal(stackIn(panel(doc, "p-hostdoctor"), cols), side);
});

test("the same card layouts retain their facts and fixes for viewers without mutation or command controls", async () => {
  for (const key of ["fleet-running.viewer", "jobs-running.viewer", "locks-one.viewer", "host-fresh.viewer", "venues-openshell.viewer"]) {
    const doc = cardDocument(await FLEET_DRAW[key]());
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, `${key}: no mutation form`);
    assert.equal(doc.nodes.some((node) => Object.hasOwn(node.attrs, "data-copy")), false, `${key}: no operator command copy control`);
    assert.ok(doc.byId.has({ fleet: "p-wf-machines", jobs: "p-wj-queues", locks: "p-wlk-list", host: "p-hostdoctor", venues: "p-wvn-one" }[key.split("-")[0]]), `${key}: facts remain visible`);
  }
});

test("a read-only console draws Fleet's pages for an operator with no form", async () => {
  for (const key of ["fleet-read-only.operator", "jobs-read-only.operator"]) assert.equal(cardDocument(await FLEET_DRAW[key]()).nodes.some((node) => Object.hasOwn(node.attrs, "data-action")), false, key);
});

// Issue #1361: the four pages' panels in the order the cards draw them, one under the other, each head's tabs naming the page.
test("Fleet's pages draw their panels in the cards' order, under the tab of the page they are", async () => {
  const orders = {
    "fleet-states.operator": ["Machines", ["p-wf-state", "p-wf-filter", "p-wf-machines", "p-wf-line"]],
    "jobs-part-paused.operator": ["Jobs", ["p-wj-state", "p-wj-active", "p-wj-queues", "p-wj-held", "p-wj-failed", "p-wj-pause", "p-wj-sched"]],
    "locks-one.operator": ["Locks", ["p-wlk-list", "p-wlk-line", "p-wlk-held", "p-wlk-how"]],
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
