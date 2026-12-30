import { TOUCH_META } from "@edgehero/pi-dispatch/touch-state";
import { makeZeroTouchService } from "../../src/zero-touch-data.mjs";
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assignCheckIds, buildDoctorRecord, doctorKey } from "@edgehero/pi-dispatch/doctor-results";
import { readLiveHosts } from "@edgehero/pi-dispatch/host-registry";
import { RUNS_INDEX, runRecordKey } from "@edgehero/pi-dispatch/run-mirror";
import { countNeeds, loadPageData, PAGES, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { dataUnread } from "../../src/console/panels/common.mjs";
import { makeAnswererService } from "../../src/answerer-data.mjs";
import { readHostLoadsView } from "../../src/host-loads-view.mjs";
import { assembleHostCapacity } from "../../src/insights-assembly.mjs";
import { readProjectView } from "../../src/project-view.mjs";
import { projectsRead, readTaskTriggers, taskPlaces } from "../../src/new-task-view.mjs";
import { readModelsView } from "../../src/models-view.mjs";
import { planTriggerFire } from "../../src/trigger-fire.mjs";
import { configLocationsOf, createFleetReader, readCapacity, readDeliveredByName, readModelDelivery, readProjects, readSubscriptions, readSettingsView, readTriggerEditor, scanRunRecords, WIDE_RUNS_CUT_TEXT } from "../../src/read-model.mjs";
import { makeSandboxService } from "../../src/sandbox-data.mjs";
import { triggerListOf } from "../../src/trigger-list.mjs";
import { answeredWith, downQueue, downRedis, keyedRedis, quietQueue, registryKeys } from "./fleet-reader-fakes.mjs";
import { tempDir } from "./temp-dir.mjs";

/**
 * A console on the REAL loader, fleet reader, answer rules, sandbox report, host loads, project view and trigger list,
 * wired as `cli.mjs` wires them, over a client and queues that answer, hold nothing or fail one command, and over real
 * files in a temp folder (issue #988). A state a test draws from here is the shape its reader gives it, and a
 * sentence is the one the page's own panels draw: nothing is put together by hand.
 */

export const NOW = Date.UTC(2026, 10, 23, 12, 0, 0);
export const iso = (ago) => new Date(NOW - ago).toISOString();

/**
 * A deployment folder that holds `records` as this host's run files. `files` puts one of its three configuration files
 * in a state of its own: "absent" (it does not exist), "invalid" (it is there and is not JSON) or "unreadable" (it is
 * there and nobody may read it).
 */
export function deployment(records = [], { logs = "folder", files = {}, triggers = null } = {}) {
  const dir = join(tempDir("pd-988-pill-"), "deployment");
  mkdirSync(logs === "folder" ? join(dir, "logs") : dir, { recursive: true });
  // `logs: "file"`: the run history's folder is not one, so this host's run files cannot be listed.
  if (logs === "file") writeFileSync(join(dir, "logs"), "not a folder");
  const paths = { valkeyUrl: "redis://unused", logsDir: join(dir, "logs"), globalPiDir: join(dir, "pi"), schedulerStallMax: 2, triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json"), subscriptionsPath: join(dir, "subscriptions.json") };
  writeFileSync(paths.triggersPath, JSON.stringify(triggers ?? { triggers: [{ on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix" } }] }));
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 1, projects: [{ id: "web", members: ["github:acme/web"] }] }));
  writeFileSync(paths.settingsFile, JSON.stringify({ maxTurns: 30 }));
  if (logs === "folder") for (const record of records) writeFileSync(join(paths.logsDir, `${record.jobId}.json`), JSON.stringify(record));
  for (const [file, state] of Object.entries(files)) {
    const path = { triggers: paths.triggersPath, projects: paths.projectsFile, settings: paths.settingsFile, hosts: join(dir, "sandbox-hosts.json") }[file];
    if (state === "absent") rmSync(path);
    if (state === "invalid") writeFileSync(path, "{ not json");
    if (state === "unreadable") chmodSync(path, 0o000);
  }
  // `PI_LOGS_DIR` names this folder's run history to every read that takes the deployment's env (the host page's
  // capacity read, `readCapacity` through `deploymentFacts`): without it that read fell back to the logs folder under
  // HOME, so a test read whatever the machine running it holds there, and drew "this host's own runs are not read"
  // where HOME has none (a CI runner).
  return { dir, paths, env: { PI_WORKER_NAME: "build3", PI_LOGS_DIR: paths.logsDir } };
}

/**
 * A console's page dependencies as `cli.mjs` wires them for these four pages, on `redis` and `queue` and over a
 * deployment folder that holds `records`. `now` is the readers' clock, for a test that lets time pass between two
 * loads (what a reader keeps for a while is read again only once its time is up).
 */
export function consoleOn({ redis, queue = quietQueue(), records = [], logs = "folder", files = {}, triggers = null, gateway = async () => ({ enabledHosts: [], sessions: [] }), now = () => NOW, registryClock = false }) {
  const { dir, paths, env } = deployment(records, { logs, files, triggers });
  // `registryClock`: the registry's rows are dated on `now` too, where the reader dates them on the wall clock. For a
  // page that is held byte for byte, whose beat ages must not move with the day the test runs.
  const fleet = createFleetReader(paths, { countNeedsFn: countNeeds, redisFn: () => redis, makeQueueFn: queue, parseConnectionFn: () => ({}), nowFn: now, readOnly: true, dollarEnvFn: () => env, ...(registryClock ? { readLiveHostsFn: (client, opts) => readLiveHosts(client, { ...opts, now }) } : {}) });
  const services = { paths, env, now, redisFn: () => redis };
  return {
    now, env, fleet, paths,
    answerer: makeAnswererService(services),
    sandboxes: makeSandboxService({ ...services, deploymentDir: dir, fleet }),
    // Issue #1360: Zero touch's groups beside the runs, as `cli.mjs` wires the service.
    zeroTouch: (query) => makeZeroTouchService({ ...services, queueFn: queue, parseConnectionFn: () => ({}) }).read(query),
    // Issue #1308: what the runs delivered beside them, by the console's own reader (its URL is parsed and never dialled).
    outcomes: async ({ days, filters = {}, within } = {}) => readDeliveredByName({ url: "redis://127.0.0.1:1", env, now, redisFn: () => redis, windowDays: days, filters, triggersPath: paths.triggersPath, ...(within ? { timeoutMs: within(2_500) } : {}) }),
    hostLoads: () => readHostLoadsView(redis, { now }),
    // Issue #1358: New task's places, from this folder's projects and triggers files.
    newTask: async (query) => taskPlaces({ projects: projectsRead(readProjects({ projectsPath: paths.projectsFile })), triggers: readTaskTriggers({ path: paths.triggersPath, fs: { readFileSync } }), query }),
    // The console's own wiring of the browser terminals, with no gateway file: nothing is asked of Valkey for it.
    gatewayView: gateway,
    hostCapacity: (host) => assembleHostCapacity(paths, host, now(), { envFn: () => env, readCapacityFn: (opts) => readCapacity({ ...opts, redisFn: () => redis }) }),
    subscriptions: () => readSubscriptions({ subscriptionsPath: paths.subscriptionsPath }),
    selfHost: () => "build3",
    setupGranted: () => false,
    watch: fleet.watch,
    modelsView: (snapshot, { within, comparisonDays = null } = {}) => readModelsView({ paths, env, deploymentDir: dir, now: now(), snapshot, fleet, redis, within, comparisonDays,
      // The comparison dials a client of its own, which here would wait out a deadline on every page.
      reads: { delivery: (io) => readModelDelivery({ ...io, redisFn: () => redis }) } }),
    triggerEditor: () => readTriggerEditor({ paths, env, deploymentDir: dir }),
    // Fire now's check, as `cli.mjs` wires it: the real planner over the real triggers file and the queue this console
    // is on, which here knows a schedule for every cron id (`getJobScheduler`) unless the queue itself says otherwise.
    // The hour's allowance is the one read that dials a Valkey of its own, so it is answered here: allowed.
    triggerFireCheck: (index, { fs: reading } = {}) => planTriggerFire({
      index, triggersPath: paths.triggersPath, url: paths.valkeyUrl, env, grantsEnv: {}, overlay: readSettingsView({ settingsFile: paths.settingsFile }).overlay ?? {}, now, ...(reading ? { fs: reading } : {}),
      parseConnectionFn: () => ({}), queueFn: (connection, opts) => ({ getJobScheduler: async (id) => ({ key: id }), close: async () => {}, ...queue(connection, opts) }),
      admissionFn: async () => ({}), planTimeoutMs: 2_000,
    }),
    configLocations: () => configLocationsOf({ paths, deploymentDir: dir }),
    projectView: (id, snapshot, { within } = {}) => readProjectView({ id, snapshot, paths, env, deploymentDir: dir, fleet, now: NOW, within }),
    // The list's history: this host's scan and what the snapshot holds of the fleet's mirror, with the coverage the
    // console states for it (a scan that failed is a side unread).
    triggerList: async (snapshot) => {
      const history = scanRunRecords({ logsDir: paths.logsDir, sinceMs: now() - 30 * 86400_000, nowMs: now() });
      const wide = snapshot?.recordDetails instanceof Map ? [...snapshot.recordDetails.values()] : null;
      const mirrored = wide ?? (Array.isArray(snapshot?.runs) ? snapshot.runs : null);
      return triggerListOf({
        snapshot, records: Array.isArray(history) ? [...history, ...(mirrored ?? [])] : mirrored, now: now(), scheduleZones: {},
        coverage: {
          partial: !Array.isArray(history) ? "this host's run records could not be read" : snapshot?.parkedUnreachable ? "a side of the fleet's run records could not be read" : false,
          whole: Array.isArray(history) && wide !== null && snapshot.recordsWhole === true,
          cut: WIDE_RUNS_CUT_TEXT,
        },
      });
    },
  };
}

export const wordsOf = (markup) => String(markup).replace(/<(script|style|template)\b[^]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

/**
 * The words a page has for a read that failed (issue #988): the pill's rule is held to every one of them, so a sentence
 * in other words than "could not be read" cannot sit under a Live pill unseen. A page that says one is Not live, or the
 * sentence is on `NOT_THE_PILLS` below, by name and with why.
 */
export const UNREAD_WORDS = [/could not be read/, /could not read\b/, /cannot be read/, /\bnot read\b/, /\bunreadable\b/, /read in part/, /could not be opened/, /did not answer/, /\bincomplete\b/,
  // The words of the other marks of a snapshot that answered (issues #1037, #1064, #986): a list read short of every
  // queue ("Not every queue could be found", "Not every queue's schedules could be read"), a queue Valkey answered
  // with an error ("Not read, so not in these counts"), and a host's own queue that no read asked.
  /\bNot every [\w' ]{1,40}? could be (?:read|found)\b/, /\bNot read\b/, /\bnot asked\b/,
  // The page's own read by its cause (issue #1073): a reply Valkey answered with an error, by its code, and a fault of
  // the console's own code, where every cause was said "could not be read".
  /answered this page's read with\b/, /failed while it read\b/];
/**
 * What a page can say in those words that is not a read the console makes for the page, or not one its stream makes
 * again: never the pill's, each with why. `console-pill.test.mjs` holds the list's length and each sentence, so it
 * grows only where a person reads the addition.
 */
export const NOT_THE_PILLS = [
  [/The machine's history could not be read\./g, "read once when the page is drawn and never by the stream, as its card says"],
  [/logs dir unreadable \([A-Z_-]+\)/g, "the capacity report's own note on this host's run files, read with that card once when the page is drawn"],
  [/Its list of running jobs could not be read/g, "what a host published about itself, which no read of the console's changes"],
  [/The \d+ files? this run kept could not be read (?:here|on [A-Za-z0-9._-]+)\./g, "a store of a run's kept files, this host's or (issue #942) the one of the host that kept them, which it could not read: no read of the console's own"],
  [/\(its data could not be read\)/g, "one job's data in an action's preview, which the preview read and says"],
  [/The console could not read the deployment's data; this is the page as it was last seen\./g, "the live stream's own banner, in every page and hidden until the stream says a read failed"],
  [/[A-Za-z0-9._-]+ ?: publication unreadable\. What it keeps is not known\./g, "what a host published about itself: its own sandbox inventory"],
  [/Its doctor result cannot be read|\bits result cannot be read|Doctor's result cannot be read|Its published result cannot be read \(a worker of another version may have written it\)\./g, "what a host published about itself: a doctor result this console's reader refuses"],
  [/Published doctor observations are incomplete or stale\./g, "what the hosts published: a doctor run that does not cover a step, or is old"],
  [/\b(?!rows\b)[\w.@-]+ did not answer in time/g, "a run's own record: an MCP server of the job that did not answer the job; or (issue #942) the host that keeps a run's files, which did not answer its request for them"],
  [/[Rr]unning jobs unreadable/g, "the label of the list of running jobs a host published, on its row"],
  [/The registered shell list is incomplete: at least \d+ more(?: and \d+ unreadable registrations?)?\./g, "a list that was read and is full, or holds a registration that does not parse: not a read that failed"],
  [/\bgrant(?:-folder)?-unreadable\b/g, "a resident's egress check's closed word (issue #1152), on its card, its page and its audit row: the proxy's grant helper did not confirm its grant, or its worker could not list its grant folder, not a read of the console's"],
  [/\b[Tt]his run's request could not be read\b/g, "a run's own fact (issue #1405): its worker could not read the request it handed over, so the files it kept are an operator's"],
  [/The queue was not read\. Nothing was queued: try again\./g, "one of the reasons a question cannot be answered here (issue #1357), listed on a page whose own reason is another"],
  [/\bunreadable, line \d+\b|\b[\w-]+: steps unreadable\b/g, "the steps a skill declares (issue #1355), by the line of its file that is at fault, or the skill whose card says the line: the page read what the run recorded of it, or what a machine read of the file"],
  [/What the runs delivered could not be read on this load\b/g, "what the last 7 days delivered beside the runs (issue #1308), read once when the page is drawn and never by the stream, as its words say"],
  [/The question groups could not be read on this load\b/g, "Zero touch's groups beside the runs (issue #1360), read once when the page is drawn and never by the stream, as its words say"],
  [/Part of the history or of the groups could not be read, so each count is at least the number shown\./g, "the same groups, read once when the page is drawn: the runs list has its own sentence for the history it could not read"],
  [/\bconnect ETIMEDOUT: the egress proxy did not answer\b/g, "what a stopped run got (issue #1580): the machine's words, and no read of the console's"],
  [/The last try, [^.]{1,60}, failed: the forge did not answer\./g, "a worker's own read of a repository's views (issue #1363), which it tries again by itself"],
  [/\b[Tt]he worker could not read (?:how much of its subscription's plan is used|its plan's usage)\b|\bon a subscription whose usage the worker could not read\b/g, "why a job waits (issue #1593): its worker asked the plan's provider and got no usable answer, not a read of the console's"],
  [/\bits machine could not read (?:this file, or keep a copy, when it asked|or keep)\./g, "why an always-on automation's question has no picture (issue #1704): its own machine could not read the file as it asked, which its record keeps"],
];
/** Whether a page's words say a read could not be made: any of `UNREAD_WORDS`, but for the sentences above. */
export const saysUnread = (words) => { const left = NOT_THE_PILLS.reduce((rest, [sentence]) => rest.replace(sentence, " "), words); return UNREAD_WORDS.some((phrase) => phrase.test(left)); };
/** The first of those phrases a page says, with the words around it, for a test's message. */
export const unreadWordsIn = (words) => { const left = NOT_THE_PILLS.reduce((rest, [sentence]) => rest.replace(sentence, " "), words); return UNREAD_WORDS.map((phrase) => left.match(new RegExp(`[^.]{0,80}(?:${phrase.source})[^.]{0,60}`))?.[0]).find(Boolean) ?? null; };
/**
 * Whether a page says anywhere what it lacks, in any of the words the panels have for it. Not in a sentence that is
 * never the pill's (`NOT_THE_PILLS`): a machine's page says of its history alone that it is read once, which is no word
 * of what a read that failed left out, and it stood in for one on every host's page.
 */
export const saysWhatIsMissing = (words) => { const left = NOT_THE_PILLS.reduce((rest, [sentence]) => rest.replace(sentence, " "), words); return /could not be read|was read in part|not read this time|could not be counted|cannot be told|not known|could be found|may be missing|more may be registered|Not read, so not in|(?:was|were) not asked|answered this page's read with|failed while it read/.test(left); };
/** Whether a page the server drew carries the pill's mark; null where it draws no pill (a page that is not live). */
export const pillOf = (page) => {
  const tag = /<span id="live-status"[^>]*>/.exec(page);
  return tag === null ? null : / data-unread>$/.test(tag[0]);
};

/**
 * A page as a console draws it for `role`: its data; every place a panel says "could not be read", as `said` (the
 * panel and the words around it, a sentence or a cell of a table) and counted per panel as `times`; what the rule
 * says of that data (`pill`); the page's status (`status`), the whole page (`whole`) and its words (`words`); and whether the page the server draws
 * carries the pill's mark (`marked`, null on a page with no pill).
 */
export async function drawn(page, qs, deps, role) {
  const query = parsePageQuery(page, new URLSearchParams(qs)).query;
  const data = await loadPageData(page, query, deps, { role });
  const ctx = { query, session: { name: "ada", role }, data, readOnly: false };
  const said = [];
  const times = {};
  for (const panel of await pagePanels(page, ctx)) {
    const words = wordsOf(panel.html);
    const found = words.match(/[^.]{0,120}could not be read[^.]{0,80}/g) ?? [];
    if (found.length > 0) times[panel.id] = words.split("could not be read").length - 1;
    for (const place of found) said.push(`${panel.id}: ${place.trim()}`);
  }
  const rendered = await renderPage(page, ctx);
  const whole = String(rendered.html);
  return { data, said, times, pill: dataUnread(data, page, role), status: rendered.status, whole, words: wordsOf(whole), marked: pillOf(whole) };
}

export const RUN = { v: 1, jobId: "gh-1", attempt: 1, kind: "github", target: "acme/web#12", project: "web", host: "build3", backend: "local", flow: "fix", outcome: "completed", reason: null, startedAt: iso(120_000), endedAt: iso(60_000) };
export const REFUSED = { ...RUN, jobId: "gh-2", outcome: "policy", reason: "job-image-missing", tokens: null, exitCode: null, budgetReserved: false };
/** A run of another host, which this host's files do not hold: the fleet's mirror alone does. */
export const FAR = { ...RUN, jobId: "gh-9", host: "build7", target: "acme/web#13", startedAt: iso(300_000), endedAt: iso(240_000) };
export const HOST = registryKeys({ build3: { version: "5.4.2", image: "pi-job:latest", concurrency: "2", pid: "1", beatAt: String(Date.now() - 2_000), startedAt: String(NOW - 3_600_000), jobs: "[]", jobsMore: "0" } });

/** What `host`'s doctor published a minute ago: a record of `checks`, as the worker builds it and under its key. */
export function doctorKeys(host, checks) {
  return { [doctorKey(host)]: JSON.stringify(buildDoctorRecord({ checks, ids: assignCheckIds(checks), at: NOW - 60_000, version: "5.4.2", every: 24, by: { uid: 501, worker: true } })) };
}

/**
 * A Valkey that answers every command these pages send and holds `keys`: `keyedRedis`, with the server's clock, an
 * empty transcript stream, no open shell, and the run mirror's window script over an index that holds nothing.
 */
export const healthy = (keys = {}, opts = {}) => ({
  ...keyedRedis(keys, opts),
  async time() { return [String(Math.floor(NOW / 1000)), "0"]; },
  async xlen() { return 0; },
  async xrange() { return []; },
  async xrevrange() { return []; },
  async zrangebyscore() { return []; },
  // The touch index's read (`touch-state.mjs`) and the outcomes' (`outcome-store.mjs`): an index that holds nothing. Any other
  // script answers as it did.
  async eval(_script, _count, key) { return key === TOUCH_META ? [[], []] : key === "outcome:index" ? [[], 0, []] : [0]; },
});
/**
 * That Valkey on a fleet whose run mirror is on and holds `records`: the index, read by score from the newest as the
 * mirror's readers ask, and each record's body.
 */
export function mirroring(records, keys = HOST) {
  const members = records.map((record) => [record.jobId, Date.parse(record.endedAt)]).sort((a, b) => b[1] - a[1]);
  const edge = (text) => (text === "+inf" ? [Infinity, true] : text === "-inf" ? [-Infinity, true] : String(text).startsWith("(") ? [Number(String(text).slice(1)), false] : [Number(text), true]);
  return {
    ...healthy({ ...keys, [RUNS_INDEX]: { zset: members }, ...Object.fromEntries(records.map((record) => [runRecordKey(record.jobId), JSON.stringify(record)])) }),
    async zrevrangebyscore(key, max, min, ...rest) {
      if (key !== RUNS_INDEX) return [];
      const [top, topIn] = edge(max);
      const [low, lowIn] = edge(min);
      const inside = members.filter(([, score]) => (topIn ? score <= top : score < top) && (lowIn ? score >= low : score > low));
      const at = rest.indexOf("LIMIT");
      const page = at < 0 ? inside : inside.slice(Number(rest[at + 1]), Number(rest[at + 1]) + Number(rest[at + 2]));
      return rest.includes("WITHSCORES") ? page.flatMap(([id, score]) => [id, String(score)]) : page.map(([id]) => id);
    },
  };
}
/**
 * The roles a page is drawn for: an operator's alone, or all three. An agent's session is loaded as the server loads
 * it, so its page is drawn from the agent's copy of the data (`agentReadProjection`), whose words are not the readers'.
 */
export const rolesOf = (page) => (PAGES[page].auth === "operator" ? ["operator"] : ["operator", "viewer", "agent"]);
/** That Valkey with `commands` taken and never answered inside their bound, as a client ends one. */
export const failing = (client, commands) => new Proxy(client, { get: (target, key) => (commands.includes(key) ? () => Promise.reject(new Error("Command timed out")) : target[key]) });
/**
 * `client`, with every command that names a key matching `key` answered by an error, as Valkey answers a key that
 * holds another type: ONE read fails, and every other read answers, the same command's on another key included. A
 * state that fails a whole command fails several reads at once, and one of them (the registry's, by `smembers`) marks
 * the pill on any page, which hides a read the page's own rule has no mark for.
 */
export const failingKey = (client, key) => new Proxy(client, {
  get: (target, name) => (typeof target[name] !== "function" || name === "on" || name === "disconnect" ? target[name]
    : (...args) => (args.flat().some((arg) => typeof arg === "string" && key.test(arg)) ? Promise.reject(new Error("WRONGTYPE Operation against a key holding the wrong kind of value")) : target[name](...args))),
});
/** The reads these pages make of Valkey, each by the key it asks: `[what, key]`. A state fails one of them alone. */
export const READS = [
  ["the registry's host set", /^host:live$/], ["the hosts' rows", /^host:h:/], ["the doctor index", /^doctor:hosts$/], ["the doctor results", /^doctor:h:/],
  ["the hosts' doctor runs", /^doctor:loads:/], ["the held jobs", /^wait:held$/], ["the run mirror's index", /^runs:index$/], ["the run mirror's records", /^runs:rec:/],
  ["a run's progress", /^run:progress:/], ["a run's live transcript", /^run:live:/], ["the open shells", /^sandbox:shells$/], ["the cleanup notices", /^sandbox:notices$/],
  ["the sandbox inventory", /^sandbox:inventory:/], ["the answer rules' results", /^answerer:/], ["the budget counters", /^budget:/], ["the subscription status", /^dispatch:subscription-status:/],
  ["the waiting jobs' lists", /^bull:pi-jobs:(?:wait|paused|delayed|prioritized)$/], ["the queue's own record", /^bull:pi-jobs(?:@[^:]*)?:meta$/],
];

/**
 * `client`, with every command that names a key matching `key` ANSWERED WITH AN ERROR by Valkey (a reply whose first
 * word is `code`, as its client rejects one): the readers keep such a reply by its code, where `failingKey`'s plain
 * error is a read that got no answer.
 */
export const erroringKey = (client, key, code = "WRONGTYPE") => new Proxy(client, {
  get: (target, name) => (typeof target[name] !== "function" || name === "on" || name === "disconnect" ? target[name]
    : (...args) => (args.flat().some((arg) => typeof arg === "string" && key.test(arg)) ? answeredWith(code)() : target[name](...args))),
});
/** A fleet's queues that answer, but for `calls` of the queues `names`, which Valkey answers with an error (`code`) or, with `code` null, not at all. */
export const queuesWith = (names, calls, code = "WRONGTYPE") => (connection, opts) => {
  const queue = quietQueue()(connection, opts);
  return names.includes(queue.name) ? { ...queue, ...Object.fromEntries(calls.map((call) => [call, code === null ? () => Promise.reject(new Error("Command timed out")) : answeredWith(code)])) } : queue;
};
/** A registry row of a host that declared its name, so it has a queue of its own (`pi-jobs@<name>`). */
const routed = (pid) => ({ version: "5.4.2", image: "pi-job:latest", concurrency: "2", pid, beatAt: String(Date.now() - 2_000), startedAt: String(NOW - 3_600_000), jobs: "[]", jobsMore: "0", routes: "true" });
/** The registry of one such host, and of two, for a state that reads one row and not the other. */
export const ROUTED = registryKeys({ build3: routed("1") });
export const HOSTS = registryKeys({ build3: routed("1"), build4: routed("2") });

/** A pipeline whose commands are taken and whose `exec` is never answered inside its bound. */
export const unanswered = new Proxy({}, { get: (_, key) => (typeof key === "symbol" || key === "then" ? undefined : key === "exec" ? () => Promise.reject(new Error("Command timed out")) : () => unanswered) });
/** A queue that answers, but for `calls`. */
export const failingQueue = (calls) => (connection, opts) => ({ ...quietQueue()(connection, opts), ...Object.fromEntries(calls.map((call) => [call, () => Promise.reject(new Error("Command timed out"))])) });

/** The states a rule of the console is held to: every read answering, each command and each queue call failing alone, and all. */
export const STATES = [
  ["every read answers", () => ({ redis: healthy(HOST), records: [RUN, REFUSED] })],
  ["a Valkey that holds nothing", () => ({ redis: healthy(), records: [RUN, REFUSED] })],
  ["a fleet whose mirror is on", () => ({ redis: mirroring([FAR]), records: [RUN, REFUSED] })],
  ...["smembers", "hgetall", "hmget", "hget", "get", "mget", "lrange", "zrange", "zrevrangebyscore", "scan", "exists", "zscore", "pttl", "time", "xlen", "xrange", "xrevrange", "zrangebyscore", "eval"].map((command) => [`${command} is not answered`, () => ({ redis: failing(healthy(HOST), [command]), records: [RUN, REFUSED] })]),
  // One READ at a time, by its key, on a fleet that holds something in each: a host with a doctor result, a mirror.
  ...READS.map(([what, key]) => [`${what}: not answered`, () => ({ redis: failingKey(mirroring([FAR], { ...HOST, ...doctorKeys("build3", [{ ok: true, label: "valkey answers" }, { ok: false, label: "the job image is present", fix: "pull it" }]) }), key), records: [RUN, REFUSED] })]),
  ["no pipeline is answered", () => ({ redis: { ...healthy(HOST), pipeline: () => unanswered }, records: [RUN, REFUSED] })],
  ...["getJob", "getJobCounts", "getActive", "getFailed", "getJobSchedulers", "getWorkers", "isPaused", "getJobState"].map((call) => [`the queue's ${call} is not answered`, () => ({ redis: healthy(HOST), queue: failingQueue([call]), records: [RUN, REFUSED] })]),
  ["this host's run files cannot be listed", () => ({ redis: healthy(HOST), logs: "file" })],
  ...["triggers", "projects", "settings"].flatMap((file) => [["absent", "does not exist"], ["invalid", "is not JSON"], ["unreadable", "may not be read"]].map(([state, words]) => [`the ${file} file ${words}`, () => ({ redis: healthy(HOST), records: [RUN, REFUSED], files: { [file]: state } })])),
  ["nothing is answered", () => ({ redis: downRedis(), queue: downQueue(), records: [RUN, REFUSED] })],
  // A read Valkey ANSWERS WITH AN ERROR, where every state above is one that got no answer (issues #1036 and #1064):
  // the snapshot answers, and names what it did not read with the reply's code.
  ["a host's own queue is answered with an error", () => ({ redis: healthy(ROUTED), queue: queuesWith(["pi-jobs@build3"], ["isPaused", "getJobCounts"]), records: [RUN, REFUSED] })],
  ["the shared queue's counts are answered with an error", () => ({ redis: healthy(ROUTED), queue: queuesWith(["pi-jobs"], ["getJobCounts"]), records: [RUN, REFUSED] })],
  ["a host's row this console never read is answered with an error", () => ({ redis: erroringKey(healthy(HOSTS), /^host:h:build4$/), records: [RUN, REFUSED] })],
  ["the shared queue's wait list is answered with an error", () => ({ redis: erroringKey(healthy(ROUTED), /^bull:pi-jobs:wait$/), records: [RUN, REFUSED] })],
  ["a host queue's record is answered with an error", () => ({ redis: erroringKey(healthy(ROUTED), /^bull:pi-jobs@build3:meta$/), queue: queuesWith(["pi-jobs@build3"], ["isPaused", "getJobCounts"]), records: [RUN, REFUSED] })],
  ["a host queue's schedules are not answered", () => ({ redis: healthy(ROUTED), queue: queuesWith(["pi-jobs@build3"], ["getJobSchedulers"], null), records: [RUN, REFUSED] })],
];
