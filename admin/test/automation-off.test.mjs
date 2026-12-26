import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { sanitizeJobId } from "@edgehero/pi-dispatch/run-history";
import { ON_TYPES, parseTriggersDocument, triggersFileVersionFor } from "@edgehero/pi-dispatch/triggers";
import { forgeConnections } from "../src/connections-view.mjs";
import { groupTriggers } from "../../receiver/src/trigger-groups.mjs";
import { evaluateAgentAction } from "../src/action-policy.mjs";
import { automationForChat } from "../src/chat-reads.mjs";
import { buildGraphScene } from "../src/graph-html.mjs";
import { buildGraphModel } from "../src/graph-model.mjs";
import { parkedAnswerRefusalOf, planRerun } from "../src/job-actions.mjs";
import { planNewTask, readTaskTriggers, TaskRefused, taskPlaces } from "../src/new-task-view.mjs";
import { normalizeTriggerForDisplay, readTriggers, renderSecretBundles, renderSecretProfilesView, secretBundlesView, secretProfilesView } from "../src/read-model.mjs";
import { renderTriggers } from "../src/render.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { runEndedProps } from "../src/console/panels/run.mjs";
import { runRecovery } from "../src/console/panels/run-live.mjs";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { explainWait, partsText } from "../src/console/wait-words.mjs";
import { locksList } from "../src/console/panels/locks.mjs";
import { modelsPools } from "../src/console/panels/models.mjs";
import { runsFiltersModel } from "../src/console/panels/runs.mjs";
import { sandboxFreshLine, wordsText } from "../src/loaded-words.mjs";
import { listPanel, mapPanel, selectedPanel } from "../src/console/panels/automation-map.mjs";
import { planRunFork } from "../src/run-fork.mjs";
import { createFileFormActions, fileFormValueDigest } from "../src/file-forms.mjs";
import { createStarterActions } from "../src/starter-apply.mjs";
import { checkTriggerEvent } from "../src/trigger-check.mjs";
import { planTriggerFire } from "../src/trigger-fire.mjs";
import { scheduleOffInstalledText, triggerListOf } from "../src/trigger-list.mjs";
import { createTriggerEnvironmentActions } from "../src/trigger-environment-plans.mjs";
import { loadPageData, PAGES, pageOfPath, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { automationsList, automationsOf } from "../src/console/panels/automation.mjs";
import { COMMENTS_OFF_TEXT, SWITCHED_OFF_TEXT, triggerOn, triggerTitle } from "../src/console/panels/trigger.mjs";
import { dispatcherLearn } from "../src/console/panels/dispatchers.mjs";
import { roadmapGoal } from "../src/console/panels/roadmap-tab.mjs";
import { makeDispatchersService } from "../src/dispatchers-view.mjs";
import { projectSkillsView } from "../src/skills-view.mjs";
import { readUpdates } from "../src/updates-view.mjs";
import { triggerWords as skillWords } from "../src/console/panels/skills.mjs";
import { triggerWords as taskWords } from "../src/console/panels/tasks.mjs";
import { planTriggerSwitch } from "../src/write-plans.mjs";
import { restoreLines } from "../src/console/backup-words.mjs";
import { executeToolAction } from "../src/tool-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1359: an automation a person named, and one they switched off, in what the console, the panel and the fleet chat read
// and refuse. The actions that write either are held in console-actions.test.mjs.

const NOW = Date.UTC(2026, 11, 14, 9, 0, 0);
const text = (h) => String(h ?? "").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ").trim();
const off = (entry) => ({ ...entry, off: true });
const label = (over = {}) => ({ on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage", ...over } });
const cron = (over = {}) => ({ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "docs", task: "t", ...over } });
const spent = () => ({ on: { type: "issue", action: ["closed"], number: 40, once: true, disarmed: { at: "2026-12-01T00:00:00.000Z" } }, run: { kind: "github", flow: "fix" } });
/** A triggers file in a folder of its own, at the version its content needs. */
function fileOf(triggers) {
  const path = join(tempDir("pd-1359-"), "triggers.json");
  const version = triggersFileVersionFor({ triggers });
  writeFileSync(path, JSON.stringify({ ...(version > 1 && { version }), triggers }));
  return path;
}
const rowsOf = (triggers) => readTriggers({ triggersPath: fileOf(triggers) }).triggers;

test("a display row says its name and that it is off, only where the file does, and keeps everything else the entry says", () => {
  const plain = normalizeTriggerForDisplay(label());
  assert.ok(!("name" in plain) && !("off" in plain));
  assert.deepEqual(normalizeTriggerForDisplay({ name: " Nightly triage ", ...off(label()) }), { ...plain, name: "Nightly triage", off: true });
  assert.equal(normalizeTriggerForDisplay({ name: "x".repeat(61), ...label() }).name, undefined, "what the loader would refuse is no name");
  assert.deepEqual(rowsOf([off(label()), cron()]).map((t) => [t.index, t.type, t.off ?? false]), [[0, "label", true], [1, "cron", false]], "each at its own row");
});

test("the trigger list counts what is off, gives its schedule no next fire and no fault, and says so where one is still installed", () => {
  const rows = rowsOf([off(cron()), label(), off(label({ flow: "fix" }))]);
  const listOf = (schedulers) => triggerListOf({ snapshot: { triggers: { triggers: rows }, schedulers, schedulerStalls: {}, schedulerStallMax: 3, schedulerSpecs: {} }, records: [], now: NOW });
  const list = listOf([]);
  assert.deepEqual([list.counts.all, list.counts.off, list.counts.spent], [3, 2, 0]);
  const row = list.rows.find((r) => r.index === 0);
  assert.deepEqual([row.nextFire.at, row.nextFire.health, row.nextFire.off], [null, "off", true]);
  assert.deepEqual(row.unknown, [], "no schedule is what off means, so nothing is unknown of it");
  assert.ok(row.chips.some((c) => c.kind === "off"));
  assert.equal(list.next, null, "and nothing of it is the next fire");
  assert.deepEqual(list.week.lanes[0].occurrences, []);
  assert.equal(list.week.lanes[0].problem, "Switched off: nothing is scheduled.");
  // Still installed: one machine alone is told its own worker takes it away, and two that differ are named.
  const still = listOf([{ key: "nightly", pattern: "0 3 * * *", next: NOW + 3_600_000 }]);
  const there = still.rows.find((r) => r.index === 0);
  assert.equal(there.nextFire.at, NOW + 3_600_000);
  assert.deepEqual(there.unknown, [scheduleOffInstalledText([])]);
  const said = (...hosts) => scheduleOffInstalledText(hosts.map(([name, fpCron]) => ({ name, fpCron })));
  for (const same of [said(), said(["mini1", "a"]), said(["mini1", "a"], ["mini2", "a"]), said(["mini1", "a"], ["mini2", ""])]) {
    assert.match(same, /still installed\. The worker takes it away as it reads the file, which is a moment after a change, and refuses a run that comes due before that\..*the worker's log says why\.$/);
    assert.doesNotMatch(same, /mini|machine/, "no other machine is blamed for what its own worker has yet to do");
  }
  assert.match(said(["mini2", "b"], ["build3", "a"], ["mini1", "a"]), /A machine whose file has it off refuses its runs, and one whose file has it on still starts them\. The triggers files of build3, mini1 and mini2 do not hold the same schedules.*switch it off in each\.$/);
});

test("the Automations list says off and spent, never on, of one that starts nothing, by its name, and its switch writes off", () => {
  const snapshot = { triggers: { triggers: rowsOf([{ name: "Nightly triage", ...off(label()) }, spent(), label()]) }, residents: { rows: [] } };
  const view = { role: "operator", page: "automation", query: {}, data: { snapshot, triggerList: triggerListOf({ snapshot, now: NOW }), dispatchers: { list: { rows: [] } }, triggerDigests: { 0: "a".repeat(64), 1: "b".repeat(64), 2: "c".repeat(64) } } };
  assert.deepEqual(automationsOf(view).rows.map((r) => [r.name, r.state.word ?? (r.state.on ? "on" : "off")]), [["Nightly triage", "off"], ["fix (Trigger 2)", "Spent"], ["triage (Trigger 3)", "on"]]);
  const list = String(automationsList(view));
  // Off at once with its Undo, on through its preview: each the switch of #1484, held to the entry the page drew.
  assert.match(list, /data-action="trigger-on" data-at-once autocomplete="off"><input type="hidden" name="index" value="0" data-type="int"><input type="hidden" name="pageDigest" value="a{64}"><button class="wf-sw" type="submit" role="switch" aria-checked="false" aria-label="Nightly triage">/);
  assert.match(list, /data-action="trigger-off" data-at-once autocomplete="off"><input type="hidden" name="index" value="2" data-type="int"><input type="hidden" name="pageDigest" value="c{64}"><button class="wf-sw wf-sw--on" type="submit" role="switch" aria-checked="true"/);
  assert.match(text(list), /Nightly triage .* Off .* Next nothing: it is off/);
  // A viewer reads the same state with no form, and a page that could not draw the entry's digest offers none.
  // A viewer reads the same state as a word and its glyph, with no switch drawn, and a page that could not draw the entry's
  // digest offers none either.
  const viewerList = String(automationsList({ ...view, role: "viewer" }));
  assert.match(viewerList, /<span class="wf-auto__x tone-idle"><svg class="ic ic--sm" aria-hidden="true"><use href="#i-pause"><\/use><\/svg><small>Off<\/small><\/span>/);
  assert.ok(!viewerList.includes('class="wf-sw'));
  const undrawn = String(automationsList({ ...view, data: { ...view.data, triggerDigests: null } }));
  assert.doesNotMatch(undrawn, /data-action="trigger-o/);
  assert.ok(!undrawn.includes('class="wf-sw'));
});

test("a trigger's page says nothing starts it only where nothing does, and what a comment still does", () => {
  const on = (entry, cronFacts = {}) => {
    const trigger = rowsOf([entry])[0];
    return text(triggerOn({ role: "viewer", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [trigger] } }, snapshotFiles: { triggers: { triggers: [trigger] } }, triggerDetail: { trigger, cron: cronFacts } } }));
  };
  assert.ok(on(off(cron())).includes(SWITCHED_OFF_TEXT));
  const still = on(off(cron()), { next: NOW + 3_600_000 });
  assert.match(still, /Switched off\. Its schedule is still installed, so a machine whose file has it on can still start a run/);
  assert.doesNotMatch(still, /Nothing starts/);
  const comment = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } };
  assert.match(on(comment), /Otherwise this trigger's default flow runs\./);
  assert.ok(on(off(comment)).includes(COMMENTS_OFF_TEXT));
  assert.doesNotMatch(on(off(comment)), /default flow runs/);
});

test("a skill, a roadmap and a dispatcher say that what starts, keeps or feeds them is switched off", async () => {
  const kept = { repositories: new Map([["github:acme/web", { state: "read", commit: "a".repeat(40), branch: "main", skills: [{ name: "triage", file: "triage/SKILL.md", state: "loads" }], more: 0, unnamed: 0 }]]), asks: new Map(), hosts: new Map() };
  const started = (entry) => {
    const rows = rowsOf([entry]);
    const view = projectSkillsView({ project: { id: "web", members: ["github:acme/web"] }, triggers: rows, kept, now: NOW });
    return view.rows.find((r) => r.skill.name === "triage")?.startedBy;
  };
  assert.deepEqual([started(label()), started(off(label()))], [[{ kind: "trigger", index: 0 }], [{ kind: "trigger", index: 0, off: true }]]);

  const path = fileOf([]);
  const watch = (id) => ({ on: { type: "watch", id, source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10 }, run: { kind: "local", folder: "/srv/ops", flow: "triage", task: "Look", maxCostUsd: "0.40" } });
  const decide = { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "A new failure worth a look.", ignore: "Noise that needs nothing." } } }, act: { investigate: 0.8 } };
  writeFileSync(path, JSON.stringify({ version: 21, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers: [off(watch("disk")), watch("cpu")], dispatchers: { night: { purpose: "Decide each admitted event.", mode: "shadow", inputs: [{ watchRule: "disk" }, { watchRule: "cpu" }], decide, would: { investigate: "start triage" }, limits: { decisionsPerDay: 200, maxUsdPerDay: "0.50" } } } }));
  const { row } = await makeDispatchersService({ redis: null, triggersPath: path, now: () => NOW }).one("night", "viewer");
  assert.deepEqual([row.inputs, row.inputsOff], [["disk", "cpu"], ["disk"]]);
  // Issue #1359: what it reads stands in its learning card (the WorkWatchLearn card's `p-wwl-learn`), a rule switched off said so.
  assert.match(text(dispatcherLearn({ pages: PAGES, data: { dispatchers: { one: { row } } } })), /Reads the watch rules disk \(switched off: it admits no event until it is on again\) and cpu/);

  const keeper = (entry) => rowsOf([{ name: "Morning plan", ...entry }])[0];
  const roadmap = (entry) => text(roadmapGoal({ role: "operator", query: { id: "web" }, data: { now: NOW, snapshot: { triggers: { triggers: [keeper(entry)] }, projects: { projects: [{ id: "web", members: ["github:acme/web"], roadmap: { mode: "keep" } }] } }, } }));
  assert.match(roadmap(off(cron({ roadmap: { project: "web" } }))), /This roadmap is not kept now\. Its automation, Morning plan , is switched off/);
  assert.doesNotMatch(roadmap(cron({ roadmap: { project: "web" } })), /not kept now/);
});

test("Updates offers no canary on a schedule that is off, and names the others by their names", async () => {
  const redis = { get: async () => null, mget: async (...keys) => keys.map(() => null), hgetall: async () => ({}), smembers: async () => [], zrange: async () => [], scan: async () => ["0", []], keys: async () => [] };
  const weekly = { name: "Weekly docs", ...cron(), on: { type: "cron", id: "weekly", pattern: "0 4 * * 1" } };
  const read = await readUpdates({ redis, staged: { packages: [] }, triggersDocument: { triggers: [off(cron()), weekly] } });
  assert.deepEqual(read.triggers.map((t) => [t.index, t.name]), [[1, "Weekly docs"]]);
});

test("the Assistant reads a trigger's schedule, that it is spent, its name and that it is off", async () => {
  const triggers = rowsOf([{ name: "Nightly docs", ...off(cron()) }, spent(), cron({ flow: "ops" })].map((t, i) => (i === 2 ? { ...t, on: { ...t.on, id: "weekly", pattern: "0 4 * * 1" } } : t)));
  const deps = { pages: { loadPageData, renderPage, PAGES, pageOfPath, parsePageQuery }, pageDeps: { now: () => NOW, env: {}, fleet: { snapshot: async () => ({ triggers: { triggers }, schedulers: [{ key: "weekly", next: NOW + 1000 }], schedulerStalls: {}, schedulerStallMax: 3 }) } }, now: () => NOW };
  const read = await automationForChat({ section: "triggers" }, deps, { role: "viewer" });
  assert.deepEqual(read.triggers.map((t) => [t.row, t.name ?? null, t.schedule ?? null, t.off ?? false, t.disarmed ?? false]), [
    [1, "Nightly docs", "0 3 * * *", true, false],
    [2, null, null, false, true],
    [3, null, "0 4 * * 1", false, false],
  ]);
});

test("every page that names what started a run names the automation by its name", () => {
  const rows = rowsOf([{ name: "Frontend fixes", ...label() }, label()]);
  const view = { data: { snapshot: { triggers: { triggers: rows } } } };
  assert.deepEqual([skillWords(view, 0), skillWords(view, 1)], ["Frontend fixes", "label pi:triage"]);
  assert.deepEqual([taskWords(rows[0], "operator"), taskWords(rows[1], "viewer"), taskWords(rows[0], "agent"), taskWords(rows[1], "agent")], ["Frontend fixes", "label pi:triage", "Frontend fixes", null]);
});

test("a page that links an automation by its row says its name where the file gives one, and its row where it does not", () => {
  const rows = rowsOf([{ name: "Frontend fixes", ...label({ model: "anthropic/claude-haiku-4-5" }) }, label({ flow: "fix" })]);
  const at = (data, query = {}) => ({ role: "operator", query, now: NOW, data: { snapshot: { triggers: { triggers: rows }, hosts: [] }, ...data } });
  const said = {
    pool: (i) => modelsPools(at({ models: { randomPools: [{ index: i, flow: "triage", candidates: [] }] } })),
    lock: (i) => locksList(at({ locks: { locks: [{ name: "deploy", triggers: [{ index: i, type: "label" }], holder: null, waiting: 0, line: [] }], unread: false, unreachable: false } })),
    wait: (i) => partsText(explainWait({ why: "wait-hold", trigger: i }, { triggers: rows, role: "operator" }).blocker),
    runs: (i) => runsFiltersModel({ query: { filter: { trigger: `${i}:github:label` } }, data: { runTriggers: { triggers: rows.map(({ index, name, forge, type }) => ({ index, name, forge, type })) } } }).applied[0].value,
    recovery: (i) => runRecovery(at({ trigger: { ...rows[i], recover: true }, run: { record: { jobId: "gh-1", outcome: "failed", reason: "recovery-enqueued", triggerIndex: i } } }, { id: "gh-1" })),
    sandbox: (i) => wordsText(sandboxFreshLine({ hostLoads: null, host: "mini1", triggerIndex: i, called: automationName(rows[i], i, () => `trigger ${i + 1}`) })),
    map: (i) => buildGraphModel({ triggers: { triggers: rows }, schedulers: [], folderSkills: [], injectedSkills: [], runs: [] }).nodes.filter((n) => n.kind === "trigger").map((n) => n.name ?? `trigger ${n.index + 1}`)[i],
  };
  for (const [where, draw] of Object.entries(said)) {
    assert.match(text(draw(0)), /Frontend fixes/, where);
    assert.doesNotMatch(text(draw(1)), /Frontend fixes|undefined|null/, where);
    assert.match(text(draw(1)), /(?:row|trigger|Trigger) ?#?2|Row 2/, where);
  }
});

test("switching on an automation with no limits says what that means, and the file keeps the version the limits need", () => {
  const free = label({ maxTurns: "none", maxCostUsd: "none" });
  const planOf = (entry) => planTriggerSwitch({ index: 0, off: false, paths: { triggersPath: fileOf([entry]) } }).plan;
  const plan = planOf(off(free));
  assert.match(plan.message, /It has no turn limit, so a run of it goes on until it is done or something else stops it/);
  assert.doesNotMatch(plan.message, /\$none/);
  assert.doesNotMatch(planOf(off(label({ maxTurns: 30 }))).message, /turn limit/);
  // Both need version 21 (#1456), so taking one away does not take the version away.
  const versions = (entry) => triggersFileVersionFor({ triggers: [entry] });
  assert.deepEqual([off(free), plan.mutate([off(free)])[0], off(label()), label()].map(versions), [21, 21, 21, 1]);
});

test("/dispatch names the triggers of a secret profile and of a bundle's opt-outs by what a person calls them, and the restore's preview the follow-ups", async () => {
  const triggers = { triggers: rowsOf([{ name: "Frontend fixes", ...label({ secrets: { TOKEN: "op://v/r" }, secretsProfile: "prod" }) }, label({ secrets: { TOKEN: "op://v/r" }, secretsProfile: "prod" }), { name: "No bundle", ...label({ secretBundle: false }) }]), secretBundles: [{ id: "shop", project: "web", profile: "op-shop", forkReviews: false, endpoints: [] }] };
  const env = { PI_SECRET_PROFILES: JSON.stringify({ prod: "/opt/op" }), PI_SECRET_BUNDLES: JSON.stringify({ "op-shop": { path: "/opt/op-shop", format: "json" } }) };
  const used = renderSecretProfilesView(secretProfilesView({ triggers, env }));
  assert.match(used, /used by triggers Frontend fixes \(#1\), #2/);
  const bundles = secretBundlesView({ triggers, env });
  assert.match(renderSecretBundles(bundles), /1 trigger opts out: No bundle \(#3\)/);
  assert.equal("triggerNames" in secretBundlesView({ triggers: { ...triggers, triggers: rowsOf([label({ secretBundle: false })]) }, env }).bundles[0], false, "a row with no name keeps the keys it had");
  const plan = { backup: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), release: "5.7.1", from: "mini1", sameHost: true, scope: "files-only", entries: 4, bytes: 300, secret: 1, withSessions: false, volume: false, valkey: null, oneShots: [], oneShotsMore: 0, windows: [], held: [], heldMore: 0, newer: 0, notes: [], revoked: [], revokedMore: 0, writers: [], jobs: [], jobsMore: 0, mode: "drain", drainMin: 5, manager: "systemd", last: null };
  assert.match(restoreLines("mini1", { ...plan, followUps: [{ row: 1, flow: "fix", forge: "github", name: "Frontend fixes" }], followUpsMore: 0 }).join("\n"), /: Frontend fixes, row 1, flow fix on GitHub\. Turn them off/);
});

test("the Runs page reads what the file calls each trigger beside the runs it lists, and goes on without it", async () => {
  const names = [{ index: 0, type: "label", forge: "github", name: "Frontend fixes" }];
  const load = (fleet) => loadPageData("runs", parsePageQuery("runs", new URLSearchParams()).query, { now: () => NOW, env: {}, fleet }, { role: "operator" });
  assert.deepEqual((await load({ runTriggerNames: () => names })).runTriggers, { triggers: names });
  assert.equal((await load({ runTriggerNames: () => { throw new Error("unread"); } })).runTriggers, undefined);
});

test("an agent's copy of a page keeps an automation's name whole and nothing else a person wrote, and its pages draw it", () => {
  const rows = rowsOf([{ name: "Nightly triage", ...label() }, { on: { type: "comment", phrase: "@pi private words" }, run: { kind: "github", flow: "fix" } }]);
  const copy = agentReadProjection({ triggers: { triggers: rows }, trigger: rows[0], rows: [{ trigger: { ...rows[0], name: "two\nlines" } }] });
  assert.deepEqual([copy.triggers.triggers[0].name, copy.trigger.name, "name" in copy.triggers.triggers[1], "name" in copy.rows[0].trigger], ["Nightly triage", "Nightly triage", false, false]);
  assert.doesNotMatch(JSON.stringify(copy), /private words/);
  // The run's own page says which automation started it, to every reader.
  for (const [role, trigger] of [["operator", { name: "Nightly triage", label: "pi:triage" }], ["agent", agentReadProjection({ trigger: { name: "Nightly triage", label: "pi:triage" } }).trigger]]) {
    const run = text(runEndedProps({ role, query: { id: "gh-1" }, data: { trigger, run: { record: { jobId: "gh-1", outcome: "completed", triggerIndex: 0, triggerType: "label" } } } }));
    assert.match(run, /Started by Nightly triage row 1 \(label\), as the triggers file says now/, role);
  }
});

test("the map and the command line show one that is off with its edges and its name, and say it is off", () => {
  const rows = rowsOf([{ name: "Nightly triage", ...off(label()) }, label()]);
  const model = buildGraphModel({ triggers: { triggers: rows }, schedulers: [], folderSkills: [], injectedSkills: [], runs: [] });
  const nodes = model.nodes.filter((n) => n.kind === "trigger");
  assert.deepEqual(nodes.map((n) => [n.label, n.off ?? false]), [["Nightly triage (off)", true], ["label pi:triage", false]].map(([l, o], i) => [i === 0 ? l : nodes[1].label, o]));
  assert.ok(model.edges.some((e) => e.from === nodes[0].id), "what it would run is still drawn");
  const lines = String(renderTriggers({ triggers: { triggers: rows } })).split("\n").filter((l) => /label/.test(l));
  assert.match(lines[0], /Nightly triage: label .*\[off\]$/);
  assert.doesNotMatch(lines[1], /\[off\]/);
});

test("the trigger check says one is off, and that a reply to a run that waits still reaches that run", () => {
  const triggersPath = fileOf([off(label()), off({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "planner", resume: true } })]);
  const check = (input) => checkTriggerEvent({ input: { forge: "github", repository: "acme/web", actor: "write", ...input }, triggersPath });
  const labelled = check({ event: "issue-labeled", labels: ["pi:triage"] });
  assert.deepEqual([labelled.rules[0].status, labelled.rules[0].reason], ["off", "switched-off"]);
  const phrase = check({ event: "issue-comment", labels: [], comment: "@pi plan it" });
  assert.deepEqual([phrase.rules[1].status, phrase.matched.route], ["off", "parked-answer"], "a comment with the phrase may be one, and starts nothing");
  const reply = check({ event: "issue-comment", labels: ["pi-awaiting-input"], comment: "Yes, that one" });
  assert.deepEqual([reply.rules[1].status, reply.matched.row, reply.matched.route], ["off", 2, "parked-answer"]);
  assert.match(reply.rules[1].sentence, /starts nothing\. The receiver still brings it to a run that takes comments, and to what pi asked on the item\.$/);
});

test("the switch has words of its own for every kind of automation the file may hold", () => {
  const watch = { on: { type: "watch", id: "disk", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/ops", flow: "triage", task: "Look", maxCostUsd: "0.40" } };
  const afterMerge = { on: { type: "after_merge", id: "e2e", paths: ["**"] }, run: { kind: "github", repository: "acme/web", main: { proof: "checks" } } };
  const kinds = { after_merge: afterMerge, cron: cron(), label: label(), watch, comment: { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }, pull_request: { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review" } }, issue: { on: { type: "issue", action: ["closed"] }, run: { kind: "github", flow: "after" } } };
  assert.deepEqual(Object.keys(kinds).sort(), [...ON_TYPES].sort());
  for (const off of [true, false]) {
    const first = Object.values(kinds).map((entry) => planTriggerSwitch({ index: 0, off, paths: { triggersPath: fileOf([off ? entry : { ...entry, off: true }]) }, surface: "console" }).plan.summary[0]);
    assert.equal(new Set(first).size, ON_TYPES.size, first.join(" | "));
    assert.ok(first.every((line) => !["Nothing starts it", "What it matches starts a run again"].includes(line)), first.join(" | "));
  }
});

test("Fire now, a re-run and a fork refuse one that is off, by its name, before anything is asked of Valkey or the hour", async () => {
  const asked = [];
  const refused = await planTriggerFire({ index: 0, triggersPath: fileOf([{ name: "Nightly docs", ...off(cron()) }]), url: "redis://unit.invalid", env: {}, grantsEnv: {}, now: () => NOW, queueFn: () => asked.push("queue"), redisFn: () => asked.push("redis"), parseConnectionFn: () => ({}), admissionFn: async () => asked.push("admission") });
  assert.deepEqual(refused, { refusal: "Nightly docs is switched off, so nothing starts it: switch it on first. Nothing was queued." });
  assert.deepEqual(asked, []);

  // A run of it, re-run from its page: a new start, so the switch holds it. The same run re-runs while it is on.
  const logsDir = tempDir("pd-1359-rerun-");
  const record = (jobId, more) => writeFileSync(join(logsDir, `${sanitizeJobId(jobId)}.json`), JSON.stringify({ jobId, outcome: "failed", reason: "agent-error", startedAt: new Date(NOW - 60_000).toISOString(), endedAt: new Date(NOW).toISOString(), ...more }));
  const depsOf = (jobId, data, triggers) => ({
    url: "redis://x", logsDir, jobId, now: () => NOW + 1000, triggersPath: fileOf(triggers), parseConnectionFn: () => ({}), localRepoProblemFn: () => null, gitDirtyFn: () => false,
    redisFn: () => ({ on() {}, async smembers() { return []; }, async scan() { return ["0", []]; }, async exists() { return 0; }, async get() { return null; }, disconnect() {} }),
    queueFn: (_c, { name }) => ({ name, getJob: async () => ({ id: jobId, data }), getJobs: async () => [], close: async () => {} }),
  });
  const rerun = (...run) => planRerun(depsOf(...run));
  const fired = "manual:nightly:1760522400000";
  record(fired, { kind: "local", folder: "/srv/web", flow: "docs" });
  const cronData = { kind: "local", folder: "/srv/web", flow: "docs", trigger: { id: "nightly" } };
  assert.equal((await rerun(fired, cronData, [label(), off(cron())])).refusal, "docs (Trigger 2) is switched off, so nothing starts it: switch it on first. Nothing was queued.");
  record("gh-1", { kind: "github", repo: "acme/web", flow: "triage", triggerIndex: 0, triggerType: "label", target: "acme/web#7" });
  const forgeData = { kind: "github", repo: "acme/web", flow: "triage", target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label", label: "pi:triage" } } };
  assert.match((await rerun("gh-1", forgeData, [off(label())])).refusal ?? "", /^triage \(Trigger 1\) is switched off/);
  assert.doesNotMatch((await rerun("gh-1", forgeData, [label()])).refusal ?? "", /switched off/);
  // A fork of it is a person's new start too, refused in the same words before a branch or a policy is read.
  const fork = (triggers) => planRunFork({ ...depsOf("gh-1", forgeData, triggers), entry: "e1", readSource: async () => ({ ok: true, manifest: { sourceDigest: "a".repeat(64) } }), policyDigestFn: async () => ({ ok: false, refused: "asked" }) });
  assert.match((await fork([off(label())])).refusal, /^triage \(Trigger 1\) is switched off, so nothing starts it: switch it on first\. Nothing was queued\.$/);
  assert.doesNotMatch((await fork([label()])).refusal ?? "", /switched off/);
});

test("an approval that waits is answered from the console while its automation is off, under the policy it was asked by", () => {
  const run = { kind: "github", flow: "planner", resume: true, gates: ["deploy:staging"] };
  const entry = { on: { type: "label", any: ["pi:ask"] }, run };
  const data = { ...run, repo: "acme/web", target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:ask" } } };
  const said = (e) => parkedAnswerRefusalOf({ jobId: "gh-1", data, triggersPath: fileOf([e]), approval: true });
  assert.equal(said(off(entry)).refusal, undefined, said(off(entry)).refusal);
  assert.deepEqual(said(off(entry)), said(entry), "the same answer, on or off");
});

test("a reply to a parked run is given in the console while the forge's comment automation is off, through the rule as the file has it", () => {
  const comment = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "planner", resume: true } };
  const data = { kind: "github", repo: "acme/web", flow: "fix", target: { type: "issue", number: 7 }, trigger: { matched: { index: 1, type: "label", label: "pi:triage" } } };
  const said = (e) => parkedAnswerRefusalOf({ jobId: "gh-1", data, triggersPath: fileOf([e, label()]) });
  assert.equal(said(off(comment)).refusal, undefined, said(off(comment)).refusal);
  assert.deepEqual(said(off(comment)), said(comment));
});

test("a trigger's page is titled by its name and its row, and the map marks one that is off and says so", () => {
  const rows = rowsOf([{ name: "Nightly triage", ...off(label()) }, label()]);
  const title = (index) => triggerTitle({ role: "viewer", query: { index }, data: { snapshot: { triggers: { triggers: rows } }, triggerDetail: { trigger: rows[index] } } });
  assert.deepEqual([title(0), title(1)], ["Nightly triage · row 1", "label  → triage · github · row 2"]);
  const scene = buildGraphScene(buildGraphModel({ triggers: { triggers: rows }, schedulers: [], folderSkills: [], injectedSkills: [], runs: [] }), { now: NOW });
  const drawn = JSON.stringify(scene);
  assert.equal(drawn.split("[off]").length - 1, 1, "the chip of the one that is off");
  assert.match(drawn, /switched off/);
  assert.match(drawn, /Nightly triage/);
});

test("the map draws whatever a person named an automation or chose as its phrase, as the words they are", () => {
  const names = ["Check style = airbnb", "Retry once=true runs", "Costs $& and $' more", '"><img src=x onerror=alert(1)>'];
  const rows = rowsOf([...names.map((name, i) => ({ name, on: { type: "label", any: [`pi:${i}`] }, run: { kind: "github", flow: "fix" } })), { on: { type: "comment", phrase: "@pi style=brief onload=x" }, run: { kind: "github", flow: "fix" } }, { name: "Deploy $& once", ...spent(), on: { ...spent().on, disarmed: { at: "2026-12-01T00:00:00.000Z", jobId: "gh-9" } } }]);
  const graph = buildGraphModel({ triggers: { triggers: rows }, schedulers: [], folderSkills: [], injectedSkills: [], runs: [] });
  const view = (query) => ({ page: "automation-map", role: "operator", now: NOW, query, data: { insights: { graph } } });
  const map = String(mapPanel(view({})));
  const escaped = (name) => name.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("'", "&#39;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  // A rule's chip says what starts it, and its title its name; the list says each phrase whole.
  const titles = [...map.matchAll(/<title>([^<]*)<\/title>/g)].map((m) => m[1]);
  for (const name of [...names, "Deploy $& once"]) assert.ok(titles.some((t) => t.startsWith(escaped(name))), `${name}: ${titles.join(" | ")}`);
  assert.ok(String(listPanel(view({ view: "list" }))).includes(escaped("@pi style=brief onload=x in a comment")));
  const spentAt = rows.findIndex((r) => r.name === "Deploy $& once");
  const side = String(selectedPanel(view({ select: String(spentAt) })));
  assert.ok(side.includes('aria-label="Run that spent this one-shot">gh-9</a>'), side);
  assert.ok(side.includes(`<h2>${escaped("Deploy $& once")}</h2>`));
  for (const drawn of [map, side]) assert.doesNotMatch(drawn, /<img/);
});

test("New task names one that is off and does not offer it, and refuses a person who picked it before it was", () => {
  const path = "/etc/pi/triggers.json";
  const read = (triggers) => readTaskTriggers({ path, fs: { readFileSync: () => JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers }) } });
  const projects = [{ id: "web", members: ["github:acme/web"] }];
  const on = read([{ name: "Triage desk", ...label() }, label({ flow: "fix" })].map((t, i) => (i === 1 ? { ...t, on: { type: "label", any: ["pi:fix"] } } : t)));
  const picked = taskPlaces({ projects, triggers: on, query: { project: "web" } }).automation;
  assert.deepEqual([picked.index, picked.name], [0, "Triage desk"]);
  const now = read([{ name: "Triage desk", ...off(label()) }, { ...label({ flow: "fix" }), on: { type: "label", any: ["pi:fix"] } }]);
  const places = taskPlaces({ projects, triggers: now, query: { project: "web" } });
  assert.deepEqual(places.automations.map((a) => [a.index, a.name ?? null, a.not]), [[0, "Triage desk", "off"], [1, null, null]]);
  assert.equal(places.automation.index, 1, "the next one is what the form offers");
  const body = { project: "web", repository: "github:acme/web", automation: 0, digest: places.automations[0].digest, title: "Show it is busy", start: true };
  assert.throws(() => planNewTask(body, { projects, triggers: now }), (e) => e instanceof TaskRefused && /^Triage desk is switched off, so nothing starts it/.test(e.message));
});

test("the Connections page counts an automation that is off as the receiver does: its forge is still served", () => {
  const document = { version: 21, triggers: [off(label())] };
  const { github } = groupTriggers(parseTriggersDocument(JSON.stringify(document), "/t.json").triggers);
  assert.deepEqual([github.label.length, github.off], [0, 1], "the receiver's own count");
  const shown = forgeConnections({}, document.triggers.map((t, index) => ({ ...normalizeTriggerForDisplay(t), index }))).find((f) => f.name === "github" || f.forge === "github");
  assert.equal(shown.enabled, true, JSON.stringify(shown));
});

test("a change of what its jobs get leaves an automation that is off switched off", async () => {
  const path = fileOf([{ name: "Triage desk", ...off(label()) }]);
  const service = createTriggerEnvironmentActions({ paths: { triggersPath: path }, env: {}, now: () => NOW, readHosts: async () => ({ hosts: [] }), readHostLoads: async () => ({ rows: [] }) });
  const before = JSON.parse(readFileSync(path, "utf8"));
  const { triggerEntryDigest } = await import("../src/trigger-edit-core.mjs");
  const out = await service.preview({ index: 0, pageDigest: triggerEntryDigest(before.triggers[0]), maxCostUsd: "2.00" }, { surface: "console", role: "operator", name: "ops" });
  assert.ok(!out.refusal, out.refusal);
  assert.equal(out.summary[0], "Change Triage desk (trigger row 1)");
  const after = JSON.parse(out.afterText).triggers;
  assert.deepEqual([after[0].off, after[0].name, after[0].run.maxCostUsd], [true, "Triage desk", "2.00"]);
});

test("an agent's session switches one off alone and nothing else, told by its name, and leaves on and a name to a person", async () => {
  const path = fileOf([{ name: "Nightly triage", ...label() }, label({ flow: "fix" })]);
  const rows = [];
  const call = (name, params) => executeToolAction(name, params, {}, {
    paths: { triggersPath: path, valkeyUrl: "redis://127.0.0.1:1/0" }, env: {}, grantsEnv: {}, granted: true, fleet: {}, audit: { append: (row) => rows.push(row) },
    actor: { name: "fleet-chat", role: "agent", session: null }, forPerson: "ops", now: () => NOW,
  });
  const done = await call("dispatch_trigger_off", { index: 0 });
  assert.deepEqual([done.applied, done.action], [true, "trigger-off"]);
  assert.deepEqual(done.told, { said: [
    "Nightly triage (trigger #1) is switched off: nothing new starts it until a person switches it on, and jobs it queued before go on",
    "Each machine with its own copy of the triggers file needs the same switch",
    "Which release each machine runs could not be read: one of an earlier release does not read the switch",
  ] });
  const written = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual(written.triggers.map((t) => t.off ?? false), [true, false]);
  assert.ok(rows.every((r) => r.kind === "trigger-off" && r.actor.name === "fleet-chat"), JSON.stringify(rows));
  for (const [name, params] of [["dispatch_trigger_on", { index: 0 }], ["dispatch_trigger_name", { index: 1, name: "Fixes" }]]) await assert.rejects(() => call(name, params), /person|confirm/i, name);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), written, "and wrote neither");
});

test("off is judged by the two files: one entry's switch and the version alone is an agent's, anything beside it waits for a person", () => {
  const doc = (triggers, version) => ({ ...(version && { version }), triggers });
  const before = doc([label(), label({ flow: "fix" })]);
  const mode = (after, from = before) => evaluateAgentAction("trigger-off", { before: from, after, plan: { index: 0 } }).mode;
  assert.equal(mode(doc([off(label()), label({ flow: "fix" })], 21)), "unattended");
  assert.equal(mode(doc([off(label({ flow: "other" })), label({ flow: "fix" })], 21)), "confirm", "another key of the entry");
  assert.equal(mode(doc([off(label()), label({ flow: "other" })], 21)), "confirm", "another entry");
  assert.equal(mode({ ...doc([off(label()), label({ flow: "fix" })], 21), modelRoles: {} }), "confirm", "another block");
  // Issue #1581: with a test of main off, the merges it holds back go on. Where it holds none, off only stops its tests.
  const tests = (main) => ({ on: { type: "after_merge", id: "works", paths: ["**"] }, run: { kind: "github", repository: "acme/api", flow: "smoke", task: "x", ...(main && { main }) } });
  for (const [main, word] of [[undefined, "confirm"], [{ hold: true }, "confirm"], [{ hold: false }, "unattended"]]) assert.equal(mode(doc([off(tests(main))]), doc([tests(main)])), word, JSON.stringify(main));
  assert.equal(mode(before, doc([off(label()), label({ flow: "fix" })], 21)), "confirm", "the other way");
  assert.deepEqual(["trigger-on", "trigger-name"].map((name) => evaluateAgentAction(name, { before, after: before, plan: { index: 0 } }).mode), ["confirm", "confirm"]);
});

test("a restore's preview says which automations stay switched off, by their names", () => {
  const plan = { backup: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), release: "5.7.1", from: "mini1", sameHost: true, scope: "files-only", entries: 4, bytes: 300, secret: 1, withSessions: false, volume: false, valkey: null, oneShots: [], oneShotsMore: 0, windows: [], held: [], heldMore: 0, newer: 0, notes: [], revoked: [], revokedMore: 0, writers: ["worker"], jobs: [], jobsMore: 0, mode: "drain", drainMin: 10, manager: "systemd", last: null };
  const said = (more) => restoreLines("mini1", { ...plan, ...more }).filter((l) => /switched off/.test(l));
  assert.deepEqual(said({}), []);
  assert.deepEqual(said({ staysOff: [{ row: 1, flow: "triage", name: "Nightly triage" }, { row: 4, flow: "fix", name: null }], staysOffMore: 2 }), ["Automations that stay switched off, off here now and on in the backup: Nightly triage and fix (Trigger 4) and 2 more. Switch one on after the restore, on its page, if it should start runs again."]);
});

test("a restore's preview says how many logins' included credit closes, and what opens it (issue #1606)", () => {
  const plan = { backup: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), release: "5.7.1", from: "mini1", sameHost: true, scope: "full", entries: 4, bytes: 300, secret: 1, withSessions: false, volume: true, valkey: "docker", oneShots: [], oneShotsMore: 0, windows: [], held: [], heldMore: 0, newer: 0, notes: [], revoked: [], revokedMore: 0, writers: [], jobs: [], jobsMore: 0, mode: "drain", drainMin: 10, manager: "systemd", last: null };
  const said = (more) => restoreLines("mini1", { ...plan, ...more }).filter((l) => /credit/.test(l));
  assert.deepEqual(said({}), []);
  assert.match(said({ planCredits: 2 })[0], /closes for 2 logins: what was spent since the backup is not in it\. .*auth credit-count/);
});

test("a restore's preview says which automations are off here and were not found in the backup", () => {
  const plan = { backup: "2026-12-01T080000Z", at: Date.UTC(2026, 11, 1, 8), release: "5.7.1", from: "mini1", sameHost: true, scope: "files-only", entries: 4, bytes: 300, secret: 1, withSessions: false, volume: false, valkey: null, oneShots: [], oneShotsMore: 0, windows: [], held: [], heldMore: 0, newer: 0, notes: [], revoked: [], revokedMore: 0, writers: [], jobs: [], jobsMore: 0, mode: "drain", drainMin: 5, manager: "systemd", last: null };
  const line = restoreLines("mini1", { ...plan, offUnmatched: [{ row: 2, flow: "fix", name: null }], offUnmatchedMore: 0 }).find((l) => /could not be told for certain/.test(l));
  assert.match(line, /newer than it or changed since: fix \(Trigger 2\)\. Where the backup has one under another event, name or row, it comes back on/);
});

test("a watch rule's JSON form says that it starts runs where it switches the rule on, and claims no start of one it leaves off", () => {
  const rule = { on: { type: "watch", id: "disk", source: "prod", fingerprint: ["service"], minCount: 1, window: "10m", cooldown: "1h", maxPerDay: 10 }, run: { kind: "local", mode: "investigate", folder: "/srv/ops", flow: "triage", task: "Look", maxCostUsd: "4.00" } };
  const path = fileOf([]);
  const said = (from, to) => {
    const triggers = [from];
    const version = triggersFileVersionFor({ triggers });
    writeFileSync(path, JSON.stringify({ ...(version > 1 && { version }), watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers }));
    const out = createFileFormActions({ paths: { triggersPath: path } }).preview("watch-rule-set", { id: "disk", rule: to, expectedDigest: fileFormValueDigest(from) }, { surface: "console", role: "operator", name: "ops" });
    assert.ok(!out.refusal, out.refusal);
    return out.summary.join("\n");
  };
  assert.match(said(off(rule), rule), /Starts: it is switched on\. Each finding that meets it may start a paid job, up to \$4\.00 each\./);
  assert.match(said(rule, off(rule)), /It is switched off: no finding of its starts anything until it is switched on/);
  const dearer = { ...rule, run: { ...rule.run, maxCostUsd: "5.00" } };
  assert.match(said(rule, dearer), /Starts: each finding it admits may start a paid investigation, up to \$5\.00 a job/);
  assert.doesNotMatch(said(off(rule), off(dearer)), /Starts:/, "it may once it is on, and Switch on says so then");
});

test("a starter's Undo keeps an automation a person named or switched off since, and says which", async () => {
  const deploy = join(tempDir("pd-1359-starter-"), "deployment");
  const work = join(deploy, "..", "web");
  mkdirSync(join(work, ".git"), { recursive: true });
  mkdirSync(deploy);
  const paths = { triggersPath: join(deploy, "triggers.json"), projectsFile: join(deploy, "projects.json"), scopedLimitsPath: join(deploy, "scoped-limits.json") };
  writeFileSync(paths.triggersPath, JSON.stringify({ modelRoles: { default: { strong: { model: "anthropic/claude-sonnet-5-5" }, cheap: { model: "anthropic/claude-haiku-4-5" } } }, triggers: [] }));
  const person = { surface: "console", role: "operator", name: "ops" };
  const actions = createStarterActions({ paths, now: () => NOW, readHosts: async () => ({ hosts: [{ name: "mini1", imageRepoDigests: [`pi-dispatch-job@sha256:${"a".repeat(64)}`] }] }), workerName: "mini1" });
  const apply = await actions.preview("starter-apply", { starters: [{ name: "dev-team" }], forge: "github", repo: "acme/web", folder: work }, person);
  assert.ok(apply.payload, apply.refusal);
  assert.equal((await actions.apply(apply, person)).ok, true);
  const doc = JSON.parse(readFileSync(paths.triggersPath, "utf8"));
  doc.triggers[0] = { name: "My triage", ...doc.triggers[0] };
  doc.triggers[1].off = true;
  writeFileSync(paths.triggersPath, JSON.stringify({ ...doc, version: 21 }));
  const undo = await actions.preview("starter-undo", { names: ["dev-team"] }, person);
  assert.match(undo.summary.join(" "), /Kept: My triage \(changed since dev-team added it\); trigger 2 \(changed since dev-team added it\)/);
  assert.equal((await actions.apply(undo, person)).ok, true);
  const kept = JSON.parse(readFileSync(paths.triggersPath, "utf8")).triggers;
  assert.deepEqual(kept.map((t) => [t.name ?? null, t.off ?? false]), [["My triage", false], [null, true]]);
});
