/** Issue #1859: what a person reads before they confirm a run whose model roles may bill. */
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { poolReader } from "../src/pool-names.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { reserveText } from "../src/console/reserve-words.mjs";

const cap = { slots: 1, dollarsMicros: 5_000_000, capMicros: 5_000_000, zeroRated: false };
const planner = [{ role: "planner", model: "anthropic/claude-opus-5-5" }];

test("a role that adds a paid model is named beside what the run holds", () => {
  assert.equal(reserveText({ ...cap, byRole: planner }), "It holds 1 job slot and $5.00 (the per-job cap) in each dollar window that applies, until it settles. Its own model costs nothing extra, and it may call anthropic/claude-opus-5-5 for the role planner, which is paid.");
});

test("a role that picks its model on the machine says may cost up to, and never that it is free", () => {
  const said = reserveText({ ...cap, byRole: planner, mayBill: true });
  assert.match(said, /may cost up to \$5\.00/);
  assert.match(said, /may also call anthropic\/claude-opus-5-5 for the role planner, which is paid\.$/);
  assert.doesNotMatch(said, /\$0\.00/);
});

test("where the project decides, the words say so, and name no machine", () => {
  const said = reserveText({ ...cap, byRole: planner, mayBill: true, byProject: true });
  assert.match(said, /turns on its project, which is not known here, and it holds that or nothing/);
  assert.doesNotMatch(said, /machine/);
});

test("a run that is a role itself has no other model of its own that costs nothing", () => {
  const own = [{ role: "planner", model: "anthropic/claude-opus-5-5", own: true }];
  assert.match(reserveText({ ...cap, byRole: own, mayBill: true }), /applies\. It runs as the role planner, which may be anthropic\/claude-opus-5-5, and that is paid\.$/);
  assert.match(reserveText({ ...cap, byRole: [...own, { role: "writer", model: "anthropic/claude-sonnet-5-5" }] }), /settles\. It runs as the role planner, which may call anthropic\/claude-opus-5-5, and that is paid\. It may also call anthropic\/claude-sonnet-5-5 for the role writer, which is paid\.$/);
});

test("no triggers file yet is no roles, as the worker reads it; one that does not read is said", () => {
  const dir = tempDir("reserve-roles-"), triggersPath = join(dir, "triggers.json");
  assert.deepEqual(poolReader({ triggersPath })(), { modelPools: {}, modelRoles: {}, projects: [] });
  writeFileSync(triggersPath, "{");
  assert.throws(() => poolReader({ triggersPath })());
});

test("with no maximum the preview says that the run may bill", () => {
  assert.match(reserveText({ ...cap, dollarsMicros: null, capMicros: null, byRole: planner }), /No per-job dollar cap is set.*for the role planner, which is paid\.$/);
});

test("a role map that could not be read is said", () => {
  assert.match(reserveText({ ...cap, rolesUnread: true }), /model roles of this deployment could not be read/);
});

test("a run that no role changes reads as it did", () => {
  assert.equal(reserveText(cap), "It holds 1 job slot and $5.00 (the per-job cap) in each dollar window that applies, until it settles.");
});
