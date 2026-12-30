import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AGENT_PART_TEXT } from "../src/console/pages.mjs";
import { FIXTURES, assertValuesSaid } from "./helpers/console-pages-harness.mjs";
import { drawnAs } from "./helpers/draw-as.mjs";
import { FLEET_DRAW, drawFleetPage, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { MODELS_DRAW } from "./helpers/models-goldens.mjs";
import { POOLS_DRAW } from "./helpers/pools-goldens.mjs";
import { NETWORK_DRAW } from "./helpers/network-goldens.mjs";
import { OUTCOMES_DRAW } from "./helpers/outcome-goldens.mjs";
import { SANDBOX_DRAW } from "./helpers/sandbox-goldens.mjs";
import { SPEND_DRAW, drawSpend } from "./helpers/spend-goldens.mjs";
import { ZERO_TOUCH_DRAW } from "./helpers/zero-touch-goldens.mjs";
import { wordsOf } from "./helpers/real-console.mjs";

/**
 * No page shows "undefined", "NaN", "null" or "[object Object]" (issue #1361), to whoever reads it. The stored pages are of an
 * operator and a viewer; an agent's copy of the data leaves fields out, so a page made only from those two said "undefined of 3" slots
 * to an agent and no file showed it. Every state of Fleet, Spend, Models, Network, Outcomes, Zero-touch and Sandboxes is drawn for both.
 */
const STATES = Object.entries({ ...FLEET_DRAW, ...SPEND_DRAW, ...MODELS_DRAW, ...POOLS_DRAW, ...NETWORK_DRAW, ...OUTCOMES_DRAW, ...ZERO_TOUCH_DRAW, ...SANDBOX_DRAW });

test("every stored page says what it does not know in words", () => {
  const files = readdirSync(FIXTURES, { recursive: true }).filter((f) => f.endsWith(".html"));
  assert.ok(files.length > 100, "the stored pages are there");
  for (const f of files) assertValuesSaid(f, readFileSync(join(FIXTURES, f), "utf8"));
});

for (const role of ["agent", "viewer"]) test(`every state of these pages, drawn for ${role === "agent" ? "an agent" : "a viewer"}, does too`, async () => {
  const wrong = [];
  for (const [state, draw] of STATES) {
    try { assertValuesSaid(state, await drawnAs(role, draw)); } catch (e) { wrong.push(`${state}: ${String(e.actual ?? e.message).slice(0, 200)}`); }
  }
  assert.deepEqual(wrong, []);
});

test("a machine's page tells an agent what its copy leaves out, and never that the machine published none of it", async () => {
  const words = wordsOf(await drawFleetPage("host", { role: "agent" }));
  // The hours are in the copy, so what follows from them is said (issue #1801). The report's words on memory, CPU and the wait are not.
  assert.match(words, /In use on average [\d.]+ of 3 slots, where history is known Most at once 3 full for [\d.]+% of the time known/);
  assert.match(words, /Wait for a slot Not known not in an agent's read/);
  assert.match(words, /Memory not in an agent's read CPU not in an agent's read/);
  assert.match(words, /Labels not in an agent's read pi-dispatch/);
  assert.match(words, /Secret profiles not in an agent's read Wait profiles not in an agent's read/);
  assert.doesNotMatch(words, /not published|no run says it/);
  // A machine that declares a health probe keeps that one name in the copy: the labels and the profiles are left out all the same.
  const snap = fleetSnapshot({ hostBudgets: [machineRow({ caps: ["b:local", "l:mac", "s:prod", "w:ci", "h:error-rate"], capsSeen: true })] });
  const probed = wordsOf(await drawFleetPage("host", { role: "agent", snap }));
  assert.match(probed, /Labels not in an agent's read pi-dispatch/);
  assert.match(probed, /Secret profiles not in an agent's read Wait profiles not in an agent's read/);
  assert.match(probed, /error-rate/);
  assert.doesNotMatch(probed, /\bmac\b|\bprod\b/);
  assert.match(wordsOf(await drawFleetPage("host", { role: "viewer", snap })), /Labels mac pi-dispatch[^]*Secret profiles prod ?:[^]*Wait profiles ci ?:/);
  const viewer = wordsOf(await drawFleetPage("host", { role: "viewer" }));
  assert.match(viewer, /1\.4 of 3 slots, where history is known/);
  assert.doesNotMatch(viewer, /not in an agent's read/);
});

test("Fleet, Venues and Spend say what an agent's copy lacks", async () => {
  const full = wordsOf(await drawnAs("agent", FLEET_DRAW["host-disk-full.operator"]));
  assert.match(full, /Starts no new job: its disk is nearly full\. Jobs start again/);
  assert.match(full, /openshell: engine not in an agent's read/);
  assert.doesNotMatch(full, /its venue has no shell to open/);
  const network = wordsOf(await drawnAs("agent", NETWORK_DRAW["network-refused.operator"]));
  assert.match(network, /Which machines record what their proxies refuse is not in an agent's read\./);
  assert.doesNotMatch(network, /could not be read/);
  assert.match(wordsOf(await drawnAs("agent", NETWORK_DRAW["network-failed.operator"])), /The machines could not be read/);
  const venues = wordsOf(await drawnAs("agent", FLEET_DRAW["venues-gateway-local.operator"]));
  assert.match(venues, /build3 not in an agent's read/);
  assert.doesNotMatch(venues, /asks? for nothing|none published/);
  const spend = wordsOf(await drawSpend("insights", { role: "agent" }));
  assert.doesNotMatch(spend, /What the plans have left could not be read/);
  assert.match(spend, /What the plans have left is not in an agent's read\. Models shows each plan\./);
  assert.match(spend, /Whether the metrics file is written here is not in an agent's read\./);
  const touch = wordsOf(await drawnAs("agent", ZERO_TOUCH_DRAW["zero-touch-populated.operator"]));
  assert.match(touch, /how they do is not in an agent's read\./);
  assert.doesNotMatch(touch, /no touches|No cause-linked fixes/);
  for (const words of [full, venues, spend, touch]) assert.ok(words.includes(AGENT_PART_TEXT));
  assert.ok(!wordsOf(await drawSpend("insights", { role: "viewer" })).includes(AGENT_PART_TEXT));
});

test("what is told from a value in a file is told right", () => {
  assert.doesNotThrow(() => assertValuesSaid("json", "<span>&quot;day&quot;: null</span>"));
  for (const bad of ["<b>undefined of 3</b>", "<b>NaN%</b>", "<i title=\"[object Object]\">x</i>", "<b>null</b>"]) assert.throws(() => assertValuesSaid("bad", bad), bad);
});
