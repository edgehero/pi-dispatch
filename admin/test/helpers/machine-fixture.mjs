/** Issue #1361: what a machine's page and its Settings read beside the snapshot, through the real readers over a Valkey that is a map. */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { makeMachineReads } from "../../src/console/machine-read.mjs";

const MIN = 60_000, GB = 1e9;
export const DISK = (over = {}) => ({
  v: 1, at: NOW - 4 * MIN, settings: { low: 15, critical: 5, lowGb: 30, criticalGb: 10, cacheHours: 72 }, state: "ok", hold: null,
  volumes: [{ id: "jobs", read: true, free: 96 * GB, total: 460 * GB }, { id: "sandboxes", read: true, free: 96 * GB, total: 460 * GB }, { id: "docker", read: true, free: 96 * GB, total: 460 * GB }],
  usage: [{ id: "build-cache", bytes: 41 * GB, removable: 38 * GB }, { id: "sandboxes", bytes: 12 * GB, removable: 7 * GB }, { id: "job-images", bytes: 9 * GB, removable: 4 * GB }, { id: "run-files", bytes: 3 * GB, removable: null }, { id: "valkey", bytes: GB / 5, removable: 0 }],
  imagesUnread: null, images: { remove: [{ name: "ghcr.io/edgehero/pi-dispatch-job:4.2.0", why: "superseded" }], more: 0, kept: { named: 2, previous: 1 } },
  last: { at: NOW - 9 * 60 * MIN, why: "sweep", sandboxes: 3, images: 1, cacheBytes: 6 * GB }, ...over,
});
/** The same machine, its disk nearly full: it holds its jobs. */
export const FULL_DISK = () => DISK({ state: "low", volumes: DISK().volumes.map((v) => ({ ...v, free: 8 * GB })), hold: { cause: "disk", scope: "host", since: NOW - 20 * MIN, volumes: ["docker"] } });
/** And with no image left to measure Docker's disk with, which no clean-up can end. */
export const NO_IMAGE_DISK = () => DISK({ state: "not-read", volumes: [DISK().volumes[0], { id: "docker", read: false, free: null, total: null, unmeasured: true }], hold: { cause: "disk", scope: "host", since: NOW - 20 * MIN, volumes: ["docker"] }, usage: null });
export const REQUESTS = () => ({ more: false, rows: [
  { id: "1", op: "egress-start", phase: "apply", by: "ops", at: NOW - 2 * MIN, endedAt: null, state: "taken", result: null, reason: null },
  { id: "2", op: "overlay-set", phase: "apply", by: "ops", at: NOW - 80 * MIN, endedAt: NOW - 79 * MIN, state: "done", result: "applied", reason: "ready" },
  { id: "3", op: "env-set", phase: "apply", by: "ops", at: NOW - 102 * MIN, endedAt: NOW - 101 * MIN, state: "refused", result: "refused", reason: "plan-stale" },
  { id: "4", op: "image-pull", phase: "plan", by: "kim", at: NOW - 144 * MIN, endedAt: null, state: "no-answer", result: null, reason: null },
  { id: "5", op: "doctor", phase: "plan", by: "ops", at: NOW - 150 * MIN, endedAt: NOW - 150 * MIN, state: "done", result: "planned", reason: "ready" },
] });
export const LOG = () => ({ at: NOW - MIN, by: "ops", source: "journal", shown: { lines: ["14:02:11 egress proxy: no answer on 127.0.0.1:3128", "14:02:12 billing#260 refused: <b>egress-proxy-down</b>"], size: 120, cut: true, dropped: 0 } });
export const IMAGES = () => ({ at: NOW - 2 * MIN, more: 0, images: [
  { id: `sha256:${"1".repeat(64)}`, tags: ["acme/pi-job:2025-11"], family: "acme/pi-job", adopted: true },
  { id: `sha256:${"2".repeat(64)}`, tags: ["acme/pi-job:2025-12", "acme/pi-job:<latest>"], family: "acme/pi-job", adopted: false },
  { id: `sha256:4b1e09c2${"3".repeat(56)}`, tags: [], family: null, adopted: false },
] });
export const OWN_ENV = Object.freeze({ PI_EGRESS: "1", PI_BACKENDS: "podman,openshell", PI_SANDBOX_IDLE_MINUTES: "45", PI_VALKEY_LISTEN: "10.0.0.5" });
/** `self` names the console's own machine; `down` a Valkey that answers nothing. */
export function machineReads({ disk = DISK(), retired = null, renamed = null, self = null, requests = REQUESTS(), log = null, images = null, env = OWN_ENV, unread = [], hostSetup = true, managed = true, finished = null, receiver = { version: "4.3.1", startedAt: NOW - 60 * MIN }, metrics = false, down = false } = {}) {
  const redis = {
    get: async (key) => { if (down) throw new Error("ECONNREFUSED"); return key.includes("renamed") ? (renamed === null ? null : JSON.stringify({ v: 1, went: [{ to: renamed.to, at: renamed.at }] })) : key.includes("retired") ? (retired === null ? null : JSON.stringify(retired)) : disk === null ? null : JSON.stringify(disk); },
    sscan: async () => { if (down) throw new Error("ECONNREFUSED"); return ["0", []]; }, pttl: async () => -2,
  };
  const reads = makeMachineReads({
    redis, self: () => self, hostRequests: { requests: async () => { if (down) return { unreachable: true }; return requests; }, serviceLog: () => log, images: () => images },
    readEnv: () => ({ env, unread }), paths: { logsDir: "/srv/pi/logs", jobsDir: "/srv/pi/jobs", sandboxDir: "/srv/pi/sandbox", settingsFile: "/srv/pi/settings.json" }, dir: "/srv/pi", version: "4.3.1",
    managed: () => managed, hostSetup: () => hostSetup, startedAt: NOW - 3 * 24 * 60 * MIN, finished: () => finished, metricsReady: () => metrics,
  });
  return { ...reads, settings: async (host) => { const got = await reads.settings(host); return down ? got : { ...got, receiver }; } };
}
