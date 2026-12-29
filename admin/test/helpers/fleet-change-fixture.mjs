/** Issue #1361: what the pages that change the fleet itself read, for the goldens: records of the driver's and the worker's own shape. */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { newFleetUpgrade } from "../../src/fleet-upgrade.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
const ID = "f1".repeat(16);
/** An upgrade of three machines: mini2 is done, build3 at its worker, and mini1, where the console runs, comes last. */
export function upgradeRecord(over = {}, machines = {}) {
  const base = newFleetUpgrade({ id: ID, to: "5.9.0", by: "ops", at: NOW - 14 * MIN, pausedBefore: ["pi-jobs@mini1"], machines: ["mini2", "build3", "mini1"].map((name) => ({ name, from: "4.3.1", own: name === "mini1", podman: false })) });
  const at = { mini2: { state: "done", step: "doctor", passed: ["doctor"], began: NOW - 13 * MIN, at: NOW - 7 * MIN }, build3: { state: "going", step: "worker", asked: NOW - MIN, began: NOW - 7 * MIN } };
  return { ...base, phase: "machines", rev: 9, ...over, machines: base.machines.map((m) => ({ ...m, ...at[m.name], ...machines[m.name] })) };
}
const done = (notes = {}) => Object.fromEntries(["mini2", "build3", "mini1"].map((name) => [name, { state: "done", step: "doctor", asked: null, notes: notes[name] ?? [] }]));
export const overRecord = (over = {}, notes = {}) => upgradeRecord({ state: "done", phase: "resume", resumedAt: NOW - 30 * MIN, endedAt: NOW - 30 * MIN, at: NOW - 2 * HOUR, ...over }, done(notes));
export const upgradeRead = (record = null, over = {}) => ({ record, stranded: false, unreadable: false, version: "5.9.0", managed: true, self: "mini1", ...over });
export const retired = (over = {}) => ({ v: 1, host: "mini4", at: NOW - 2 * HOUR, by: "ops", from: "machine", done: true, steps: ["pause", "wait", "jobs", "worker", "proxy", "timer", "queue", "keys"].map((step) => ({ step, state: step === "timer" ? "nothing" : "done" })), ...over });
export const valkeyAt = (over = {}) => ({ scheme: "redis", user: null, host: "127.0.0.1", port: 6379, db: null, local: true, encrypted: false, inUrl: false, here: true, listen: null, self: "mini1", hostSetup: true, finished: null, ...over });
const free = Object.freeze({ live: true, bound: [], failed: 0, automations: [], changing: null });
export const bound = (over = {}) => ({ live: true, failed: 3, changing: null, automations: ["shop-5xx"], bound: [
  { what: "running", count: 1, names: ["gh-e802"] }, { what: "queued", count: 2, names: ["gh-budget", "gh-c12a"] }, { what: "pinned", count: 1, names: ["local-77c1"] },
  { what: "recovery", count: 7, names: ["gh-1", "gh-2", "gh-3", "gh-4", "gh-5"] }, { what: "question", count: 1, names: ["a <b>question</b>"] },
], ...over });
/** `pageDeps.fleetChanges` over fixed answers; a part left out is one that was not read. */
export const fleetChanges = ({ upgrade = upgradeRead(), changes = { changing: [], ended: [] }, leaving = free, valkey = valkeyAt() } = {}) => ({ upgrade: async () => upgrade, changes: async () => changes, leaving: async () => leaving, valkey: () => valkey });
