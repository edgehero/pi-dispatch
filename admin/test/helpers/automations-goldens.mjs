/**
 * Automations with shared pools, runs and quiet hours (issue #1710, the WorkAutomationsCalm card): the pools' own story (`pools-goldens`)
 * through the list's reader and the console's models, so the page shows what the readers make of a file and never a shape a test made up.
 */
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { parsePauseWindows } from "@edgehero/pi-dispatch/pause-windows";
import { triggerEntryDigest } from "../../src/trigger-edit-core.mjs";
import { triggerListOf } from "../../src/trigger-list.mjs";
import { renderPage } from "../../src/console/pages.mjs";
import { POOLS_ENTRIES, POOLS_FILE, poolsSnapshot, poolsView } from "./pools-goldens.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
/** What became of a rule's runs, the newest first. */
const WENT = Object.freeze(["completed", "completed", "failed", "completed", "completed", "completed", "completed", "completed", "completed"]);
const WINDOWS = Object.freeze([{ scope: "github:acme/web", from: "22:00", to: "06:00", tz: "UTC" }, { scope: "*", from: "00:00", to: "04:00", tz: "UTC", days: ["sat", "sun"] }]);
/** The next Monday at 06:00 UTC after the story's now. */
const monday = () => { const d = new Date(NOW), at = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + ((8 - d.getUTCDay()) % 7), 6); return at > NOW ? at : at + 7 * DAY; };

/** The page over a file: `entries` and `pools` are the file's, `chat: false` a deployment without an Assistant, `change` what the models' view meets. */
export const automationsStory = ({ role = "operator", readOnly = false, entries = POOLS_ENTRIES, pools = POOLS_FILE, query = {}, chat = true, windows = WINDOWS, messages = null, change = () => {} } = {}) => async () => {
  const snapshot = poolsSnapshot(entries, pools);
  for (const t of snapshot.triggers.triggers) if (t.name === "Docs nightly") t.off = true;
  const records = snapshot.triggers.triggers.flatMap((t, i) => WENT.slice(0, i === 3 ? 3 : WENT.length).map((outcome, n) => {
    const at = NOW - (i * 2 + 1 + n * 20) * HOUR;
    return { jobId: t.type === "cron" ? `repeat:${t.id}:${at}` : `gh-${i}-${n}`, kind: "github", triggerIndex: t.index, triggerType: t.type, flow: t.flow, outcome, target: `acme/${t.project}#${n + 1}`, project: t.project, startedAt: new Date(at).toISOString(), endedAt: new Date(at + 600_000).toISOString() };
  }));
  Object.assign(snapshot, {
    readAt: NOW, runs: [], parked: [], settings: { overlay: {} }, schedulers: [{ key: "tidy", pattern: "0 6 * * 1", next: monday() }],
    residents: { state: "read", rows: [{ name: "triage", entry: { purpose: "Sorts new issues", project: "api" }, status: { state: "running", ...(messages === null ? {} : { messages }) } }, ...(chat ? [{ name: "helper", fleetChat: true, entry: { console: true }, status: { state: "running" } }] : [])] },
    pauseWindows: { windows: parsePauseWindows(JSON.stringify({ windows }), "fixture") },
  });
  const triggerList = triggerListOf({ snapshot, now: NOW, records, coverage: { whole: true }, scheduleZones: { tidy: "UTC" } });
  const triggerDigests = Object.fromEntries(snapshot.triggers.triggers.map((t) => [t.index, triggerEntryDigest(entries[t.index])]));
  const starters = { applied: [], builtins: ["Docs that stay true", "Maintenance", "Support answers", "Release notes"].map((label, i) => ({ name: `starter-${i + 1}`, label })) };
  const data = { now: NOW, snapshot, triggerList, triggerDigests, starters, models: poolsView({ entries, pools, change }), dispatchers: { list: { rows: [] } } };
  return String((await renderPage("automation", { session: { name: role === "operator" ? "ops" : "watcher", role }, data, query, readOnly })).html);
};

export const AUTOMATIONS_DRAW = Object.freeze({
  "automations-pools.operator": automationsStory(),
  "automations-pools.viewer": automationsStory({ role: "viewer" }),
  "automations-pools-unread.operator": automationsStory({ change: (m) => Object.assign(m, { state: "unreadable", partial: true, sharedPools: [], randomPools: [] }) }),
  "automations-pool-gone.operator": automationsStory({ entries: [{ ...POOLS_ENTRIES[0], run: { ...POOLS_ENTRIES[0].run, modelSelection: { strategy: "random", pool: "gonepool" } } }, ...POOLS_ENTRIES.slice(1)] }),
  "automations-many.operator": automationsStory({ entries: Array.from({ length: 24 }, (_, i) => ({ ...POOLS_ENTRIES[i % 4], name: `${POOLS_ENTRIES[i % 4].name} ${i + 1}` })) }),
});
export const AUTOMATIONS_PANEL_STATES = Object.freeze(Object.keys(AUTOMATIONS_DRAW));
