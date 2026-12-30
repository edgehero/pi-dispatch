import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { hostInputOf } from "@edgehero/pi-dispatch/setup-contract";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { FLEET_DRAW, drawFleetPage, doctorRow, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";
import { NO_IMAGE_DISK } from "./helpers/machine-fixture.mjs";
import { runConsoleScript, trapGlobalFetch } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1361: no button of a machine's page, of its Settings or of the pages that change the fleet is dead. Each form those pages draw, in every state that is drawn for a
 * test, is sent by the console's own script as a click sends it, and what it sends is given to its action: every field is one the action
 * takes, its input check lets it through to what it asks, and a request to a machine is one its worker reads. A form that lacks a field
 * its action needs is refused before anything is asked, and fails here.
 */

/** What a person types where a form draws an empty field: `<action>.<field>`, or the setting's key, with `.<field>` where its form has two. Nothing else is filled in. */
const TYPED = Object.freeze({
  "host-rename.to": "attic", "valkey-listen.address": "10.0.0.6", "host-upgrade.version": "5.9.0", "sandbox-host-set.target": "ops@mini1", "sandbox-host-set.deployment": "/srv/pi",
  "sandbox-host-set.nodePath": "/usr/bin/node", "sandbox-host-set.cliPath": "/usr/bin/pi-dispatch",
  concurrency: "3", PI_HOST_MEMORY_BUDGET: "24g", PI_HOST_CPU_BUDGET: "12", PI_BACKENDS: "podman", PI_BACKEND_FLOOR: "egress=enforced", PI_SANDBOX_RETENTION_HOURS: "24", PI_SANDBOX_IDLE_MINUTES: "30",
  PI_LOG_RETENTION_DAYS: "30", PI_DISK_LOW_PERCENT: "15", PI_DISK_LOW_GB: "30", PI_DISK_CRITICAL_PERCENT: "5", PI_DISK_CRITICAL_GB: "10", PI_BUILD_CACHE_KEEP_HOURS: "72", PI_EGRESS: "1", PI_GLOBAL_ALLOW_EXTENSIONS: "0", "PI_HEALTH_PROBES.name": "flaky-tests", "PI_HEALTH_PROBES.path": "/srv/pi/probes/flaky-tests.sh",
});

const snap = (over = {}, more = {}) => fleetSnapshot({ hostBudgets: [machineRow(over)], ...more });
const hold = { state: "healthy", rows: [], hold: { cause: "disk", text: "Docker's disk could not be measured", since: NOW } };
/** The states with a form no golden draws. */
const MORE = {
  "host, its queue paused": () => drawFleetPage("host", { snap: snap({}, { queueCounts: [{ queue: "pi-jobs@build3", paused: true, counts: { waiting: 0, active: 0, delayed: 0, paused: 1, failed: 0 } }] }) }),
  "host, its proxy down": () => drawFleetPage("host", { snap: snap({}, { doctor: { hosts: [doctorRow({ checks: [{ id: "egress.proxy", level: "fail", label: "It does not answer", fix: null }] })], more: 0 } }) }),
  "host, no image, an older release": () => drawFleetPage("host", { consoleVersion: "5.7.0", machine: { disk: NO_IMAGE_DISK() }, snap: snap({ consumerHealth: hold }) }),
};

/** What stands in for all an action reads: it notes that it was asked, and answers nothing. */
const ASKED = new Error("asked");
function deps(asked, paths) {
  const hostRequests = { rowOf: async () => ({ row: null }), diskHeld: async () => null, askHost: async (req) => { asked.push(req); throw ASKED; } };
  const any = (path) => new Proxy(() => {}, {
    get: (_t, key) => (typeof key === "symbol" || key === "then" ? undefined : any(`${path}.${key}`)),
    apply: () => { asked.push({ read: path }); throw ASKED; },
  });
  return new Proxy({}, { get: (_t, key) => (typeof key === "symbol" || key === "then" ? undefined : key === "hostRequests" ? hostRequests : key === "paths" ? paths : any(String(key))), has: () => true });
}

/** Why this body would never reach what the action asks, or null. */
async function deadWhy(name, body, paths = {}) {
  const action = actionNamed(name);
  if (action === null) return "no such action";
  const extra = Object.keys(body).filter((key) => !action.fields.includes(key));
  if (extra.length > 0) return `it takes no ${extra.join(", ")}`;
  const asked = [];
  const session = { id: "s", name: "ops", role: "operator" };
  let out = null;
  try { out = await action.preview({ ...body }, { a: deps(asked, paths), fs, session, now: () => NOW, signal: undefined, env: {}, readOnly: false }); } catch (err) { if (err !== ASKED && asked.length === 0) return `it threw: ${err.message}`; }
  if (asked.length === 0) return out?.refusal ?? out?.unchanged ?? "it asked nothing";
  const bad = asked.find((req) => req.op && hostInputOf(req.op, req.input) === null);
  return bad ? `its worker does not read ${bad.op} ${JSON.stringify(bad.input)}` : null;
}

test("every form a machine's pages and those that change the fleet draw is sent with the fields its action takes, and is answered by more than its input check", () => trapGlobalFetch(async () => {
  const pages = [...Object.entries(FLEET_DRAW).filter(([name]) => /^(host[-.]|upgrade-|fleet-chang)/.test(name)), ...Object.entries(MORE)];
  assert.ok(pages.length > 90, `${pages.length} states`);
  const sent = new Map(), dead = [];
  // A copy of the triggers file reads this console's own first.
  const paths = { triggersPath: join(tempDir("machine-forms-"), "triggers.json") };
  fs.writeFileSync(paths.triggersPath, JSON.stringify({ triggers: [] }));
  for (const [state, drawn] of pages) {
    const w = runConsoleScript(CONSOLE_SCRIPT, await drawn(), { url: "/fleet/host?name=build3" });
    for (const form of [...w.document.querySelectorAll("form")].filter((f) => f.getAttribute("data-action"))) {
      const action = form.getAttribute("data-action");
      const key = form.querySelector('input[name="key"]')?.getAttribute("value") ?? null;
      for (const field of form.querySelectorAll("input")) {
        const type = field.getAttribute("type");
        if (type === "hidden" || type === "checkbox" || field.value !== "" || field.getAttribute("data-sends-empty") !== null) continue;
        const typed = TYPED[`${key}.${field.getAttribute("name")}`] ?? TYPED[key ?? `${action}.${field.getAttribute("name")}`];
        assert.ok(typed !== undefined, `${state}: ${action} draws an empty ${field.getAttribute("name")}${key === null ? "" : ` of ${key}`}; say in TYPED what a person types`);
        w.type(field, typed);
      }
      for (const select of form.querySelectorAll("select")) if (select.value === "" && TYPED[key] !== undefined) for (const o of select.querySelectorAll("option")) o.liveSelected = o.value === TYPED[key];
      // Boxes sent as they were drawn change nothing, so a person ticks one more.
      const box = [...form.querySelectorAll('input[type="checkbox"]')].find((b) => !b.checked);
      if (box) box.checked = true;
      const before = w.fetch.calls.length;
      w.submit(form);
      const calls = w.fetch.calls.slice(before).filter((c) => c.url.startsWith("/api/act/"));
      if (calls.length !== 1) { dead.push(`${state}: ${action}${key === null ? "" : ` ${key}`} sent ${calls.length} requests`); continue; }
      assert.equal(calls[0].url, `/api/act/${action}/preview`);
      const what = `${action} ${JSON.stringify(calls[0].body)}`;
      if (sent.has(what)) continue;
      sent.set(what, state);
      const why = await deadWhy(action, calls[0].body, paths);
      if (why !== null) dead.push(`${state}: ${what}: ${why}`);
    }
  }
  assert.deepEqual(dead, []);
  // The acts these pages are for are all among what was sent, so a page that drew none of them did not pass for one that works.
  const actions = new Set([...sent.keys()].map((what) => what.split(" ")[0]));
  assert.deepEqual([...actions].sort(), [
    "cancel-active", "cancel-held", "cancel-queued", "console-restart", "egress-start", "fleet-pause", "fleet-upgrade-back", "fleet-upgrade-end", "fleet-upgrade-go-on", "fleet-upgrade-rerun", "fleet-upgrade-start", "fleet-upgrade-stop",
    "host-auth-add", "host-disk-clean", "host-doctor", "host-env-set", "host-image-adopt", "host-image-list", "host-image-pull", "host-jobs-move", "host-join-drop", "host-join-line", "host-key-send", "host-leftover-remove",
    "host-log-read", "host-metrics-timer", "host-own-password", "host-proxy-reload", "host-proxy-rules", "host-rename", "host-restart", "host-retire", "host-retire-gone", "host-setting-set", "host-upgrade", "host-venue-check",
    "queue-pause", "queue-resume", "receiver-restart", "sandbox-host-set", "sandbox-pin", "start-elsewhere", "start-now", "triggers-copy", "valkey-listen",
  ]);
}));

test("a form without a field its action needs is dead by this rule: the pull as the Disk card drew it once", async () => {
  assert.match(await deadWhy("host-image-pull", { host: "build3" }), /the release is one exact version/);
  assert.equal(await deadWhy("host-image-pull", { host: "build3", release: "4.3.1" }), null);
  assert.match(await deadWhy("host-image-pull", { host: "build3", image: "x" }), /it takes no image/);
});
