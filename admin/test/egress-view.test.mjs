import assert from "node:assert/strict";
import * as nodeFs from "node:fs";
import { test } from "node:test";
import { agentReadProjection } from "../src/agent-read.mjs";
import { readTriggers } from "../src/read-model.mjs";
import { stateOf } from "../src/console/live.mjs";
import { REFUSED_KEEP_MS, makeRefusedRead, refusedCountsOf, refusedFor } from "../src/egress-view.mjs";
import { hostReasonWords } from "../src/console/host-actions.mjs";
import { egressNamesOf } from "../src/egress-plans.mjs";
import { wideningFieldRefusal } from "../src/write-plans.mjs";
import { SETUP_REASONS } from "@edgehero/pi-dispatch/setup-contract";

// Issue #1416 (REQ-EGRESS-ALLOWLIST): who reads what the egress proxies refused, and what a tool may never set.

const AUTO = { index: 0, type: "label", flow: "triage" };
const row = (host, over = {}) => ({ id: "a".repeat(16), host, hidden: false, reason: "unlisted", project: "web", automation: AUTO, count: 9, runs: 3, first: 1, last: 2, lastRun: "local-1", ...over });
const ENTRIES = [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "triage" } }];
const GOT = { rows: [row("pkg.example.com"), row("bad.example.com", { reason: "blocked-project" }), row("pkg.example.com", { automation: { id: "nightly", flow: "tidy" }, runs: 1 })], more: 4, untied: 2, total: 31 };

test("an operator reads hosts with an Allow each; every other role reads four numbers and no host", () => {
  const counts = { read: "whole", requests: 33, hosts: 2, suggested: 1 };
  for (const role of ["viewer", "agent", undefined, null, "operator "]) {
    const got = refusedFor(role, GOT, { entries: ENTRIES });
    assert.deepEqual(got, { counts }, String(role));
    assert.doesNotMatch(JSON.stringify(got), /example/);
  }
  const op = refusedFor("operator", GOT, { entries: ENTRIES });
  assert.deepEqual(op.counts, counts);
  assert.equal(op.rows.length, 3);
  assert.deepEqual([op.rows[0].allow.level, op.rows[0].allow.index, op.rows[0].allow.names], ["automation", 0, ["pkg.example.com"]]);
  assert.equal(op.rows[1].allow, null, "a block is no allow's to open");
  assert.equal(op.rows[2].allow, null, "its automation is no longer in the file");
  assert.deepEqual(op.suggestions.map((s) => s.host), ["pkg.example.com"]);
  assert.deepEqual([op.more, op.untied], [4, 2]);
  assert.deepEqual(refusedFor("operator", { unreachable: true }), { counts: { read: "unreadable", requests: null, hosts: null, suggested: null } });
});

test("a row offers no Allow for a hidden host, another port, or another automation at its place, and proposes no host a list has by now", () => {
  const of = (r, ctx = { entries: ENTRIES }) => refusedFor("operator", { rows: [r], more: 0, untied: 0, total: 9 }, ctx);
  assert.equal(of(row("[secret].example.com", { hidden: true })).rows[0].allow, null);
  assert.equal(of(row("pkg.example.com", { reason: "port" })).rows[0].allow, null);
  assert.equal(of(row("10.0.0.7")).rows[0].allow, null, "an address is no name a list takes");
  assert.equal(of(row("pkg.example.com"), { entries: [{ ...ENTRIES[0], run: { ...ENTRIES[0].run, flow: "other" } }] }).rows[0].allow, null);
  assert.equal(of(row("pkg.example.com", { runs: 2 })).suggestions.length, 0, "two runs are no pattern");
  const now = { entries: [{ ...ENTRIES[0], run: { ...ENTRIES[0].run, egress: { allow: [".example.com"] } } }] };
  assert.deepEqual([of(row("pkg.example.com"), now).rows[0].listedSince, of(row("pkg.example.com"), now).suggestions.length], [true, 0]);
  for (const egress of [{ allow: ["pkg.example.com"] }, { block: [".example.com"] }]) assert.equal(of(row("pkg.example.com"), { entries: ENTRIES, projects: [{ id: "web", egress }] }).suggestions.length, 0);
});

test("the read is kept ten seconds, a failed one too, and never throws", async () => {
  let t = 100_000;
  let reads = 0;
  const read = makeRefusedRead({ redis: {}, now: () => t, read: async () => { reads += 1; if (reads === 2) throw new Error("down at 10.0.0.1"); return GOT; } });
  await Promise.all([read(), read()]);
  t += REFUSED_KEEP_MS - 1;
  assert.equal((await read()).total, 31);
  assert.equal(reads, 1);
  t += 1;
  assert.deepEqual(await read(), { unreachable: true });
});

test("/api/state and an agent's pages carry the numbers alone, whatever the block holds", () => {
  const block = { ...refusedCountsOf(GOT), rows: GOT.rows, hosts: 2 };
  for (const role of ["operator", "viewer", "agent"]) {
    const state = stateOf({ refusedHosts: block }, role);
    assert.deepEqual(state.refusedHosts, { read: "whole", requests: 33, hosts: 2, suggested: 1 }, role);
    assert.doesNotMatch(JSON.stringify(state), /example/);
    assert.deepEqual(stateOf({}, role).refusedHosts, { read: "unreadable", requests: null, hosts: null, suggested: null }, role);
  }
  const agent = agentReadProjection({ refusedHosts: block, projects: { projects: [{ id: "web", egress: { allow: ["pkg.example.com"], block: ["ads.example.com", "x.example.com"] } }] } });
  assert.deepEqual(agent.refusedHosts, { read: "whole", requests: 33, hosts: 2, suggested: 1 });
  assert.deepEqual(agent.projects.projects[0].egress, { allow: 1, block: 2 });
  assert.doesNotMatch(JSON.stringify(agent), /example/);
});

test("an automation's row says how many hosts of its own it allows, for every role, and no name", () => {
  const text = JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", egress: { allow: ["a.example.com", ".b.example.com"] } } }] });
  const [row] = readTriggers({ triggersPath: "/t/triggers.json", fs: { ...nodeFs, readFileSync: () => text } }).triggers;
  assert.deepEqual(row.egress, { allow: 2 });
  assert.deepEqual(agentReadProjection({ triggers: { triggers: [row] } }).triggers.triggers[0].egress, { allow: 2, block: 0 });
});

test("no tool call carries an egress list, its near misses refused at any depth", () => {
  for (const params of [{ egress: { allow: ["a.example.com"] } }, { run: { egress: { allow: ["a.example.com"] } } }, { a: { b: [{ Egress: {} }] } }, { run: { egress_allow: [] } }]) {
    assert.match(wideningFieldRefusal(params, "dispatch_trigger_add") ?? "", /cannot set egress .* a person's to say/, JSON.stringify(params));
  }
  assert.equal(wideningFieldRefusal({ run: { flow: "triage" } }, "dispatch_trigger_add"), null);
});

test("every way a machine refuses a change of everyone's lists has words of its own", () => {
  const own = SETUP_REASONS.filter((reason) => ["egress-lists-unheld", "egress-mount-stale", "egress-rules-refused", "egress-file-unwritable", "egress-reload-failed"].includes(reason));
  assert.equal(own.length, 5);
  for (const reason of [...own, "egress-off", "unsupported", "invalid-request", "plan-stale", "setup-busy", "host-did-not-answer", "unavailable"]) {
    const words = hostReasonWords(reason, { host: "mini1", op: "egress-lists" });
    assert.doesNotMatch(words, /answered/, reason);
    assert.match(words, /[Nn]othing was|were not changed|not written|as it was|before you try again|does not hold there yet|no list to change|Preview it again/, `${reason}: ${words}`);
  }
  assert.deepEqual(egressNamesOf(" A.example.com,a.example.com\n.b.example.com ", "allow"), { names: ["a.example.com", ".b.example.com"] });
});
