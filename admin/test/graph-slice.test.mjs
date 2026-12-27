import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { GRAPH_EDGE_KINDS } from "../src/graph-model.mjs";
import { GRAPH_SLICE_KINDS, normalizeModel } from "../src/graph-slice.mjs";
import { mapPanel } from "../src/console/panels/automation-map.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { mapModel, riskModel } from "./helpers/automation-map-goldens.mjs";

/** The map's reading of the graph model (`graph-slice.mjs`): what may pass, and in which order. */

const draw = (graph) => String(mapPanel({ page: "automation-map", role: "operator", now: NOW, query: {}, data: { insights: { nowMs: NOW, graph } } }));
const clone = (v) => JSON.parse(JSON.stringify(v));

test("graph-slice.mjs loads two plain modules, and reads no clock, randomness, file or environment", () => {
  const src = readFileSync(new URL("../src/graph-slice.mjs", import.meta.url), "utf8");
  assert.deepEqual([...src.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]).sort(), ["./slice-values.mjs", "./text-fit.mjs"]);
  assert.doesNotMatch(src, /require\(|Date\.now|new Date|Math\.random|process\.|node:/);
});

test("the kinds of a line are graph-model.mjs's, frozen: one minted there without a line here goes red", () => {
  assert.deepEqual([...GRAPH_SLICE_KINDS], [...GRAPH_EDGE_KINDS]);
  assert.ok(Object.isFrozen(GRAPH_SLICE_KINDS));
});

test("a model in another order is the same slice and the same drawn map, to the byte", () => {
  for (const make of [mapModel, riskModel]) {
    const p = clone(make());
    for (const key of ["nodes", "edges", "flags", "folders"]) p[key].reverse();
    assert.deepEqual(normalizeModel(p), normalizeModel(clone(make())));
    assert.equal(draw(p), draw(clone(make())));
  }
  const m = clone(mapModel());
  m.meta.chainRefusals = { "zzz-flow": 1, "aaa-flow": 2 };
  m.meta.injectedUnreachable = ["/z-dir", "/a-dir"];
  const n = normalizeModel(m).meta;
  assert.deepEqual([n.chainRefusals.map((r) => r.scope), n.injectedUnreachable], [["aaa-flow", "zzz-flow"], ["/a-dir", "/z-dir"]]);
});

test("a field no page names never reaches the map, and no model is no throw", () => {
  const m = clone(mapModel());
  for (const row of [m.nodes[0], m.edges[0], m.folders[0]]) row.secret = "CANARY-9f3";
  assert.ok(!JSON.stringify(normalizeModel(m)).includes("CANARY-9f3") && !draw(m).includes("CANARY-9f3"));
  for (const junk of [null, 42, "x", { nodes: 7, edges: [null], meta: 3 }]) assert.deepEqual(normalizeModel(junk).nodes, []);
});

test("a one-shot, a portfolio rule, one that is switched off and a tier not checked are read strictly", () => {
  const m = clone(mapModel());
  const node = m.nodes.find((n) => n.kind === "trigger");
  const read = (over) => normalizeModel({ ...m, nodes: [{ ...node, ...over }] }).nodes[0];
  assert.deepEqual([read({ once: "yes" }).once, read({ once: true }).once, read({ portfolio: "yes" }).portfolio, read({ portfolio: true }).portfolio], [false, true, false, true]);
  assert.deepEqual(read({ disarmed: { at: { deep: "junk" }, jobId: "<b>", more: 1 } }).disarmed, { at: null, jobId: null }, "still spent, with nothing of the junk");
  assert.equal(read({ disarmed: [1] }).disarmed, null);
  assert.deepEqual([Object.hasOwn(read({ off: "yes" }), "off"), read({ off: true }).off], [false, true]);
  assert.deepEqual([read({ command: "/x".padEnd(200, "y") }).command.length, read({ command: 7 }).command], [81, null], "80 characters and the ellipsis");
  assert.deepEqual(read({ tiersUnknown: [42, null, "overlay", "overlay", "a"] }).tiersUnknown, ["a", "overlay"]);
});

test("a line of a kind this page does not know, or without its two ends, is not drawn", () => {
  const m = clone(mapModel());
  const kinds = normalizeModel(m).edges.length;
  const [line] = m.edges;
  m.edges.push({ ...line, kind: "telepathy" }, { ...line, kind: undefined }, { ...line, to: null });
  assert.equal(normalizeModel(m).edges.length, kinds);
});

test("hostile names in a model are text on the map, and no half character is drawn", () => {
  const taint = (tail) => { const m = clone(mapModel()); for (const n of m.nodes) for (const k of ["name", "label", "description"]) if (typeof n[k] === "string") n[k] += tail; for (const n of m.nodes) if (n.match?.phrase) n.match.phrase += tail; return draw(m); };
  const hostile = taint('"><script>alert(1)</script>');
  assert.ok(!hostile.includes("<script") && hostile.includes("&lt;script&gt;"));
  const wide = taint("x" + "\u{1f600}".repeat(100));
  assert.ok(wide.includes("\u{1f600}"));
  assert.doesNotMatch(wide, /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/);
});
