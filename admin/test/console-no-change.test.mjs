// A page that could not read the deployment offers no change (issue #988), over the real reader and real files: the
// loader, the fleet reader and the services are the console's own (`helpers/real-console.mjs`), on a client or a queue
// that fails where a state says so.
//
// The rule is about what the page can show. A page whose snapshot failed (`readFailed` with no snapshot) cannot show
// what a change would meet, the hosts that read the file, what runs and what waits, so it draws no form: it says so,
// in the words of the cause, and what a change would meet that is not known (issue #1293: it said the file "can still be
// changed by hand", which sent a person to the file). A page that read the snapshot offers
// every form it has, whatever else went unread: the run history alone failing takes nothing away. The rule is the
// page's alone (the routes answer as before), and the kill switch is not under it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEPLOYMENT_UNREAD_WORDS, deploymentUnread, deploymentUnreadWhy, noChangeText } from "../src/console/panels/common.mjs";
import { PAGES, loadPageData, parsePageQuery, renderPage } from "../src/console/pages.mjs";
import { allocationUnread, drawSpend } from "./helpers/spend-goldens.mjs";
import { TRIGGER_GETS_WORDS as W } from "../src/trigger-gets-view.mjs";
import { downQueue, downRedis, quietQueue } from "./helpers/fleet-reader-fakes.mjs";
import { consoleOn, drawn, erroringKey, failing, failingKey, healthy, mirroring, queuesWith, rolesOf, wordsOf, FAR, HOST, ROUTED, RUN, STATES } from "./helpers/real-console.mjs";
import { withoutShellSearch } from "./helpers/shell-search.mjs";

const INSTRUCTIONS = "Keep the diff small.";
const TASK = "Sweep the logs.";
/**
 * A triggers file whose first two rows carry the texts only an operator reads, a row's instructions and a local row's
 * task, and whose third names an MCP server.
 */
const TRIGGERS = { triggers: [
  { on: { type: "label", any: ["go"] }, run: { kind: "github", flow: "fix", instructions: INSTRUCTIONS } },
  { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/web", flow: "tidy", task: TASK } },
  { on: { type: "cron", id: "weekly", pattern: "0 4 * * 1" }, run: { kind: "local", folder: "/srv/web", flow: "tidy", task: "Tidy.", mcp: ["linear"] } },
] };
/** A run the first row started, so a project's page has a trigger to count. */
const STARTED = { ...RUN, triggerIndex: 0, triggerType: "label" };
/** The pages of a project's settings (issue #1709), each with the file its sentence names. Its answers change no file. */
const PROJECT_PAGES = [["project-council", "id=web", "projects file"], ["project-council", "id=web&give=1", "projects file"], ["project-health", "id=web", "triggers file"], ["project-money", "id=web", "scoped-limits file"], ["project-kinds", "id=web", "projects file"], ["project-secrets", "id=web", "triggers file"], ["project-repositories", "id=web", "projects file"]];
/**
 * The pages that offer a change to the files, each with the file its sentence names. An automation's switch is on each of its
 * tabs, its Overview here, and the forms that change its fields are on its Edit tab (issue #1359).
 */
const CHANGE_PAGES = [["trigger", "index=0", "triggers file"], ["trigger-edit", "index=0", "triggers file"], ["trigger-edit", "index=1", "triggers file"], ["trigger-history", "index=0", "triggers file"], ["trigger-history", "index=1", "triggers file"], ["network", "list=automation-0", "triggers file"], ["network", "list=project-web", "projects file"], ["trigger-add", "", "triggers file"], ["automation", "", "triggers file"], ["project", "id=web", "projects file"], ...PROJECT_PAGES, ["models", "", "triggers file"], ["models-all", "", "triggers file"], ["model-pool", "name=strong", "triggers file"], ["model-pool", "new=1", "triggers file"], ["models-edit", "", "triggers file"]];
/** What an operator is offered where every read answers: each page's change forms by their action, and the Add button. */
/**
 * Its Edit tab (issue #1710), a line a setting: one form for what one planner takes together (`trigger-environment-edit`), its switch in the
 * head, and for each setting a person sets alone a form of its own on its line (`trigger-run-set`). A row that opens pull requests has more
 * of them than a schedule in a folder, and its repairs. Another setting a kind takes is a form more here.
 */
const EDIT_FORMS = ["egress-allow", "trigger-environment-edit", "trigger-off", ...Array(24).fill("trigger-run-set")];
const EDIT_FORMS_REVIEWED = ["egress-allow", "trigger-environment-edit", "trigger-follow-up", "trigger-off", ...Array(28).fill("trigger-run-set")];
/** Its History tab: Delete at its foot (the WorkAutomationHistory card), and its switch in the head. */
const HISTORY_FORMS = ["automation-delete", "trigger-off"];
const OFFERED = { "trigger?index=0": ["trigger-follow-up", "trigger-off"], "trigger-edit?index=0": EDIT_FORMS_REVIEWED, "trigger-edit?index=1": EDIT_FORMS, "trigger-history?index=0": HISTORY_FORMS, "network?list=automation-0": ["egress-allow"], "network?list=project-web": ["egress-allow", "egress-block"], "trigger-history?index=1": HISTORY_FORMS, "trigger-add?": ["automation-add"], "automation?": ["trigger-off", "trigger-off", "trigger-off"], "project?id=web": ["project-any-site", "project-custom-views", "project-fix-drafts", "project-follow-ups", "project-merge-shadow", "project-model-relay"], "project-council?id=web": [], "project-council?id=web&give=1": ["council-settings"], "project-health?id=web": ["health-set"], "project-money?id=web": ["limit-add"], "project-kinds?id=web": ["project-task-kinds"], "project-secrets?id=web": [], "project-repositories?id=web": ["project-delete", "project-edit", "project-edit"], "models?": [], "models-all?": [], "model-pool?name=strong": [], "model-pool?new=1": ["model-pool-edit"], "models-edit?": ["model-role-edit"] };
/** How often a page says it offers no change: once where each form, or group of forms, would have been. */
const SAID = { trigger: 1, "trigger-edit": 1, "trigger-history": 1, network: 1, "trigger-add": 1, automation: 1, project: 1, "project-council": 1, "project-health": 1, "project-money": 1, "project-kinds": 1, "project-secrets": 1, "project-repositories": 1, models: 1, "models-all": 1, "models-edit": 1, "model-pool": 1 };
const between = (words, from, to) => { const at = words.indexOf(from); const end = at < 0 ? -1 : words.indexOf(to, at); return at < 0 ? "" : words.slice(at, end < 0 ? at + 600 : end); };
const actionsOf = (whole) => [...whole.matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]).sort();
const addButton = (whole) => /<a class="btn" href="\/automation\/triggers\/new">/.test(whole);
const on = (state) => consoleOn({ records: [STARTED], ...state, triggers: TRIGGERS });
const DOWN = () => ({ redis: downRedis(), queue: downQueue() });
/** The fleet's mirror alone not answering: the registry, the queues and the files are read. */
const MIRROR_ONLY = () => ({ redis: failing(mirroring([FAR]), ["zrevrangebyscore"]) });

test("a page that could not read the deployment offers no change and says so; one that read it never says that: every state, page and role", async () => {
  const seen = { unread: 0, read: 0 };
  for (const [name, make] of STATES) {
    for (const [page, qs, file] of CHANGE_PAGES) {
      for (const role of rolesOf(page)) {
        const got = await drawn(page, qs, on(make()), role);
        const where = `${name} | /${page}?${qs} for ${role}`;
        const unread = deploymentUnread({ data: got.data });
        assert.equal(unread, got.data.readFailed === true && (got.data.snapshot ?? null) === null, where);
        seen[unread ? "unread" : "read"] += 1;
        // Only an operator is ever offered a change.
        if (role !== "operator") assert.deepEqual([actionsOf(got.whole), addButton(got.whole)], [[], false], where);
        if (unread) {
          assert.deepEqual([actionsOf(got.whole), addButton(got.whole)], [[], false], `${where}: no form over a deployment that was not read`);
          // In the words of the cause (`deploymentUnreadWhy`): the sentence of another cause is not on the page.
          assert.equal(got.words.split(noChangeText({ data: got.data }, file)).length - 1, role === "operator" ? SAID[page] : 0, `${where}: said to the one who would have been offered it, where each form was`);
          assert.equal(got.words.split("offers no change.").length - 1, role === "operator" ? SAID[page] : 0, `${where}: and in no other words`);
        } else {
          assert.ok(!got.words.includes("offers no change"), `${where}: a page that read the deployment does not say it offers none`);
        }
      }
    }
  }
  assert.ok(seen.unread >= 5 * CHANGE_PAGES.length && seen.read > seen.unread, `both directions are held: ${JSON.stringify(seen)}`);
});

/**
 * One queue whose own record holds a string, so Valkey answers its paused flag and its counts with an error (issue
 * #1064). That is one queue not read: the snapshot answers and names it. It failed the whole read, so every page of
 * such a deployment said Valkey could not be read and offered no change, for as long as the key stayed.
 */
const ONE_QUEUE_ERRORED = () => ({ redis: erroringKey(healthy(ROUTED), /^bull:pi-jobs@build3:meta$/), queue: queuesWith(["pi-jobs@build3"], ["isPaused", "getJobCounts"]) });

test("on a healthy deployment, on a healthy empty one, with the run mirror alone failing and with one queue answered with an error, an operator is offered every form", async () => {
  for (const [name, state] of [["every read answers", { redis: healthy(HOST) }], ["a Valkey that holds nothing, and no run", { redis: healthy(), records: [] }], ["the run mirror alone does not answer", MIRROR_ONLY()], ["one queue's record holds a string", ONE_QUEUE_ERRORED()]]) {
    for (const [page, qs] of CHANGE_PAGES) {
      const got = await drawn(page, qs, on(state), "operator");
      const where = `${name} | /${page}?${qs}`;
      assert.deepEqual(actionsOf(got.whole), OFFERED[`${page}?${qs}`], `${where}: ${actionsOf(got.whole).length} forms`);
      assert.equal(addButton(got.whole), page === "automation", where);
      assert.ok(!got.words.includes("offers no change") && got.data.readFailed !== true, where);
    }
  }
  // The mirror state is what it says: the snapshot was read, and the history is the one thing that was not.
  const mirror = await drawn("trigger", "index=0", on(MIRROR_ONLY()), "operator");
  assert.match(mirror.data.snapshot.runMirror, /^unreachable/);
  // And the errored queue's: the snapshot was read, and names the one queue it left out with what Valkey answered.
  const errored = await drawn("trigger", "index=0", on(ONE_QUEUE_ERRORED()), "operator");
  assert.deepEqual([errored.data.readFailed === true, errored.data.snapshot.queueErrors], [false, { "pi-jobs@build3": "WRONGTYPE" }]);
  // A deployment that could not be read: the same pages, no form, in each role's own words.
  for (const [page, qs] of CHANGE_PAGES) {
    const got = await drawn(page, qs, on(DOWN()), "operator");
    assert.deepEqual([actionsOf(got.whole), addButton(got.whole), got.data.snapshot], [[], false, null], `/${page}?${qs}`);
  }
});

test("the kill switch is not under the rule: neither Fleet, its Jobs nor System asks whether a change is offered", () => {
  const panels = new URL("../src/console/panels/", import.meta.url);
  for (const file of ["jobs.mjs", "system.mjs"]) {
    const source = readFileSync(new URL(file, panels), "utf8");
    assert.ok(/"fleet-pause"/.test(source) && /"fleet-resume"/.test(source), `${file} draws the kill switch`);
    assert.ok(!/changesOffered|deploymentUnread|noChangeText/.test(source), `${file}: Pause and Resume are offered whatever the page could read`);
  }
});

test("an operator's trigger page with no snapshot reads the instructions and the task from the triggers file; a viewer's, an agent's and a live load do not", async () => {
  const text = { 0: INSTRUCTIONS, 1: TASK };
  for (const index of [0, 1]) {
    // Issue #1359: an automation's Edit tab, whose own lines quote them.
    const operator = await drawn("trigger-edit", `index=${index}`, on(DOWN()), "operator");
    assert.deepEqual(operator.data.fileTexts, { instructions: { 0: INSTRUCTIONS }, tasks: { 1: TASK, 2: "Tidy." } });
    assert.ok(operator.words.includes(text[index]) && !operator.words.includes("Instructions could not be read") && !operator.words.includes("Task could not be read"), `row ${index + 1}: the text is the file's`);
    // The file views every role's page is drawn from keep dropping the texts: they ride beside them, for this page alone.
    assert.ok(!JSON.stringify(operator.data.files).includes(INSTRUCTIONS) && !JSON.stringify(operator.data.files).includes(TASK));
    for (const role of ["viewer", "agent"]) {
      const other = await drawn("trigger-edit", `index=${index}`, on(DOWN()), role);
      assert.ok(!Object.hasOwn(other.data, "fileTexts") && !other.words.includes(INSTRUCTIONS) && !other.words.includes(TASK), `${role}, row ${index + 1}`);
    }
    // Where the snapshot is read the texts are its own, and the loader reads no file for them.
    const live = await drawn("trigger-edit", `index=${index}`, on({ redis: healthy(HOST) }), "operator");
    assert.ok(!Object.hasOwn(live.data, "fileTexts") && live.words.includes(text[index]), `row ${index + 1}, every read answering`);
  }
  // No other page takes the texts, and neither does a load the live stream makes.
  const query = parsePageQuery("trigger-edit", "index=0").query;
  assert.ok(!Object.hasOwn(await loadPageData("trigger-edit", query, on(DOWN()), { name: "ada", role: "operator", live: true }), "fileTexts"), "a live load");
  assert.ok(!Object.hasOwn((await drawn("automation", "", on(DOWN()), "operator")).data, "fileTexts"), "another page");
  assert.ok(!Object.hasOwn((await drawn("trigger", "index=0", on(DOWN()), "operator")).data, "fileTexts"), "its Overview");
  // A file nobody may read gives no text and no row: the page says that of the file, in its own word.
  const shut = await drawn("trigger-edit", "index=1", on({ ...DOWN(), files: { triggers: "unreadable" } }), "operator");
  assert.deepEqual(shut.data.fileTexts, { instructions: {}, tasks: {} });
  // Issue #1359: the tab draws the card every tab draws for a row it cannot show, in the file's own word.
  assert.ok(shut.words.includes("No such row The triggers file cannot be read (EACCES).") && !shut.words.includes(TASK) && !shut.words.includes("Who and what it trusts"), shut.words.slice(0, 600));
});

test("a run mirror that did not answer makes a trigger's and a project's counts floors and its history unread; a mirror that answered, or is off, does not", async () => {
  // The mirror did not answer: this host's one run is a floor, and so is its spend.
  const cut = await drawn("trigger-history", "index=0", on(MIRROR_ONLY()), "operator");
  assert.deepEqual([cut.data.triggerDetail.historyIncomplete, cut.data.triggerDetail.historyUnread, cut.data.triggerDetail.count24h], [true, true, 1]);
  // Issue #1359 row 4: History's day (`p-wahc-day`), a floor, and why.
  assert.match(cut.words, /The last 24 hours What it cost was not metered 1 completed Not every run was read, so there may be more\./);
  // With no run found the card and its table say the history was not read, never that no runs were found.
  const none = await drawn("trigger-history", "index=1", on(MIRROR_ONLY()), "operator");
  // The card's "The run history is unread": with no run of it read, the day is not known, never none.
  assert.match(none.words, /The last 24 hours The run history could not be read just now, so its runs and the day are not known, never none\./);
  assert.ok(none.words.split(W.historyUnread).length - 1 >= 2 && !none.words.includes("No runs were found in the available history."), "what its jobs get, and the runs it started");
  // A mirror that stops answering between two loads: the day's fold is kept from the load before, read whole, and
  // the list beside it is the one read that says the mirror did not answer. The counts are floors all the same.
  const mirror = { down: false };
  const stopping = on({ redis: new Proxy(mirroring([FAR]), { get: (client, key) => (key === "zrevrangebyscore" && mirror.down ? () => Promise.reject(new Error("Command timed out")) : client[key]) }) });
  const before = await drawn("trigger-history", "index=1", stopping, "operator");
  assert.deepEqual([before.data.snapshot.runMirror, before.data.triggerDetail.historyIncomplete], ["ok", false]);
  mirror.down = true;
  const after = await drawn("trigger-history", "index=1", stopping, "operator");
  assert.match(after.data.snapshot.runMirror, /^unreachable/);
  assert.equal(after.data.snapshot.parkedUnreachable ?? null, null, "the fold is the one read before");
  assert.deepEqual([after.data.triggerDetail.historyIncomplete, after.data.triggerDetail.historyUnread], [true, true]);
  assert.match(after.words, /The last 24 hours The run history could not be read just now/);
  const project = await drawn("project-runs", "id=web", on(MIRROR_ONLY()), "operator");
  assert.equal(project.data.projectView.historyIncomplete, true);
  // Issue #1363: the WorkProjectSettingsCalm card's table, its count under Runs, and its members each with where they are.
  assert.match(project.words, /What started them .*Automation 1 label on github, fix ≥1 /);
  assert.match((await drawn("project-repositories", "id=web", on(MIRROR_ONLY()), "operator")).words, /acme\/web on GitHub, last run .{1,20} at least 1 run this week/, "a member's count is a floor too");
  // A mirror that answered, and one that is off: the counts are themselves.
  for (const [name, state] of [["the mirror answered", { redis: mirroring([FAR]) }], ["the mirror is off", { redis: healthy(HOST) }]]) {
    const whole = await drawn("trigger-history", "index=0", on(state), "operator");
    assert.deepEqual([whole.data.triggerDetail.historyIncomplete, whole.data.triggerDetail.historyUnread], [false, false], name);
    assert.match(whole.words, /The last 24 hours What it cost was not metered 1 completed (?!Not every run)/, name);
    assert.ok(!whole.words.includes(W.historyUnread) && !/The last 24 hours at least/.test(whole.words), name);
    const page = await drawn("project-runs", "id=web", on(state), "operator");
    assert.match(page.words, /Automation 1 label on github, fix 1 /, name);
    assert.ok(!/Automation 1 .{0,80}≥/.test(page.words), name);
    const empty = await drawn("trigger-history", "index=1", on(state), "operator");
    assert.ok(empty.words.includes("It never ran: no run of it is in the available history.") && /The last 24 hours No run of it started in the last 24 hours\./.test(empty.words) && !/The last 24 hours at least/.test(empty.words), name);
  }
});

test("Fire now is offered only where its check read what it rests on: the schedule in the queue, the triggers file, and a deployment that was read", async () => {
  // The real planner over the real triggers file, on the queue this console is on. A cron trigger of a folder this
  // host has: the row the check can fire.
  const fireable = { triggers: [TRIGGERS.triggers[0], { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: process.cwd(), flow: "tidy", task: TASK } }] };
  const page = async (state, role = "operator", files = {}) => {
    const got = await drawn("trigger-history", "index=1", consoleOn({ records: [STARTED], redis: healthy(HOST), ...state, triggers: fireable, files }), role);
    return { ...got, fire: actionsOf(got.whole).includes("trigger-fire"), check: got.data.triggerFireCheck ?? null };
  };
  const queueWith = (getJobScheduler) => (connection, opts) => ({ ...quietQueue()(connection, opts), getJobScheduler });
  // Every read answered: Fire now is offered, with its form.
  const well = await page({});
  assert.deepEqual([well.fire, well.check.plan.schedulerId, well.words.includes("Fire now")], [true, "nightly", true]);
  // The schedule could not be read: no form, and the page says the check could not be made.
  const unread = await page({ queue: queueWith(async () => { throw new Error("Command timed out"); }) });
  assert.deepEqual([unread.fire, Object.keys(unread.check)], [false, ["unreachable"]]);
  assert.ok(unread.words.includes("Fire now could not be checked: the deployment's queue did not answer."));
  // The queue holds no schedule for it: refused, in the planner's words.
  const none = await page({ queue: queueWith(async () => null) });
  assert.deepEqual([none.fire, none.words.includes("This cron trigger's schedule is not in this deployment's queue. Nothing was queued.")], [false, true]);
  // A deployment that could not be read offers no change, whatever a check answers.
  const down = await page({ redis: downRedis(), queue: downQueue() });
  assert.deepEqual([down.fire, deploymentUnread({ data: down.data })], [false, true]);
  // A viewer and an agent are offered nothing, and no check is made for them.
  for (const role of ["viewer", "agent"]) assert.deepEqual([(await page({}, role)).fire, (await page({}, role)).check], [false, null], role);
  // The planner's own word for the triggers file, one per case: its "does not load" was said of all three.
  const refusalOf = async (state) => { const deps = consoleOn({ redis: healthy(HOST), triggers: fireable, files: { triggers: state } }); return (await deps.triggerFireCheck(1)).refusal; };
  assert.equal(await refusalOf("absent"), "The triggers file does not exist. Nothing was queued.");
  assert.equal(await refusalOf("unreadable"), "The triggers file could not be read. Nothing was queued.");
  assert.equal(await refusalOf("invalid"), "The triggers file does not load. Run pi-dispatch doctor and fix its named check. Nothing was queued.");
});

/**
 * What a page may draw as a form over a deployment it could not read, each by what names it and why. The list is held
 * here: a form that is not on it fails the walk below, and so does an entry no page draws in any state.
 */
const KILL_SWITCH = "the kill switch: stopping and starting the fleet or one queue is what an operator needs most when the page cannot read it";
const TASKS_SEARCH = "data-narrow-by";
const BEHIND_SEARCH = '<form class="wf-tools__f" action="/tasks" method="get" role="search" aria-label="Search tasks">';
const ADD_NAME = '<form method="get" action="/fleet/add">';
const RUNS_SEARCH = '<form class="filterbar wr-find" method="get" action="/runs" role="search" aria-label="Filter runs">';
const FIND_SETTING = '<form method="get" action="/settings/defaults" role="search" aria-label="Find a setting">';
const SETTINGS_SEARCHES = ['<form class="wf-search" action="/settings" method="get" role="search">', '<form class="wf-search st-find" action="/settings" method="get" role="search">'];
const WHICH_STARTER = '<form class="sayit" method="get" action="/automation/starters#p-wstc-place">';
const DRAWN_UNREAD = new Map([
  [WHICH_STARTER, "Not sure which? on Starters (issue #1792): a GET that puts the sentence in the address, where the Assistant is asked; it changes nothing"],
  [RUNS_SEARCH, "the search on Runs (issue #1713): a GET that filters the list, which this host's own history may still fill"],
  [FIND_SETTING, "the search on Defaults for every job (issue #1722): a GET that finds a setting by its name and changes nothing"],
  ...SETTINGS_SEARCHES.map((form) => [form, "the search of Settings, in the top line and on a phone in the page (issue #1717): a GET that finds a setting, says what was not read and changes nothing"]),
  [TASKS_SEARCH, "the search on Tasks (issue #1449): a GET that filters the board and changes nothing"],
  [BEHIND_SEARCH, "the same search on the board behind New task (issue #1449): a GET that filters it and changes nothing"],
  [ADD_NAME, "the name on Add a machine (issue #1361): a GET that puts it in the address and prints the step to type there; it changes nothing"],
  ["data-trigger-check", "the event check on /triggers: it reads the triggers file and changes nothing"],
  ["data-triggers-file-check", "Check a whole triggers file on Check an event (issue #1359): it judges a pasted file in memory and writes nothing"],
  ["data-new-task-from", "Home's composer: it takes a sentence to New task's page, which offers its form only over a deployment it read"],
  ["fleet-pause", KILL_SWITCH], ["fleet-resume", KILL_SWITCH], ["queue-pause", KILL_SWITCH], ["queue-resume", KILL_SWITCH],
]);
/** Every form and action control of a page: a form by its action, else by the attribute that names it. */
const formsOf = (whole) => [...new Set([...[...whole.matchAll(/<form\b[^>]*>/g)].map(([tag]) => tag.match(/data-action="([^"]+)"/)?.[1] ?? tag.match(/\b(data-[a-z-]+)\b/)?.[1] ?? tag), ...[...whole.matchAll(/data-action="([a-z-]+)"/g)].map(([, action]) => action)])];
const QUERIES = { run: "id=gh-1", host: "name=build3", "host-settings": "name=build3", "host-retire": "name=build3", venue: "name=local", trigger: "index=0", "trigger-tasks": "index=0", "trigger-edit": "index=0", "trigger-merging": "index=0", "trigger-history": "index=0", project: "id=web", "project-home": "id=web", ...Object.fromEntries(PROJECT_PAGES.map(([page]) => [page, "id=web"])), "project-council": "id=web&give=1" };

test("no page of the console draws a form that changes something over a deployment it could not read: every page of the page table, in every state", { timeout: 240_000 }, async () => {
  const found = new Map(), offered = new Set();
  let unreadPages = 0;
  for (const [name, make] of STATES) {
    for (const page of Object.keys(PAGES)) {
      const got = await drawn(page, QUERIES[page] ?? "", on(make()), "operator");
      const unread = deploymentUnread({ data: got.data });
      if (unread) unreadPages += 1;
      // The top line's search (issue #1356) is on every signed-in page, a GET to the runs page that changes nothing.
      for (const form of formsOf(withoutShellSearch(got.whole))) {
        if (!unread) offered.add(form);
        else if (!found.has(form)) found.set(form, `/${page} | ${name}`);
      }
    }
  }
  assert.ok(unreadPages >= 60, `${unreadPages} pages were drawn over a deployment that was not read`);
  assert.deepEqual([...found].filter(([form]) => !DRAWN_UNREAD.has(form)), [], "a form drawn over a deployment that was not read, and not on the list");
  // The walk sees the forms it must not find: where the deployment was read the same pages draw them.
  for (const form of ["automation-delete", "trigger-environment-edit", "automation-add", "project-edit", "project-delete", "model-role-edit", "task-create", FIND_SETTING, "data-trigger-check", "data-triggers-file-check"]) assert.ok(offered.has(form), `${form} is drawn where the deployment was read`);
  assert.deepEqual([...DRAWN_UNREAD.keys()], [WHICH_STARTER, RUNS_SEARCH, FIND_SETTING, ...SETTINGS_SEARCHES, TASKS_SEARCH, BEHIND_SEARCH, ADD_NAME, "data-trigger-check", "data-triggers-file-check", "data-new-task-from", "fleet-pause", "fleet-resume", "queue-pause", "queue-resume"]);
  for (const [form, why] of DRAWN_UNREAD) assert.ok(typeof why === "string" && why.length > 30, form);
});

test("the two pages the rule had missed: the answer rules' standing answer form, which stood only in the outage, and the budget split's forms", async () => {
  // The rules' page draws the Standing answers card beside its failure sentence, and a deployment with no answer rule draws
  // that card in no other state: its form, which writes the triggers file, stood there only while nothing was read.
  const parked = await drawn("answer-rules", "", on(DOWN()), "operator");
  assert.equal(deploymentUnread({ data: parked.data }), true);
  assert.ok(parked.words.includes("Your standing answers") && !formsOf(parked.whole).includes("standing-answer-add"), "the card, and no form");
  assert.equal(parked.words.split(noChangeText({ data: parked.data })).length - 1, 1, "said where the form would be");
  // Needs you (issue #1357) writes no file, so it says nothing of one, and draws no form but its search over what it could not read.
  const needs = await drawn("parked", "", on(DOWN()), "operator");
  assert.ok(!needs.words.includes("offers no change") && formsOf(withoutShellSearch(needs.whole)).every((form) => form === TASKS_SEARCH));
  // Where the deployment was read and an answer rule draws the card, its form is there.
  const ruled = { triggers: [TRIGGERS.triggers[0]], answerRules: [{ id: "web", projects: ["web"], categories: ["convention"], confidence: 0.9, mode: "classify", flow: "answer", model: "acme/large", decisionModel: "acme/small", maxCostUsd: "0.10" }] };
  const withRules = await drawn("answer-rules", "", consoleOn({ redis: healthy(HOST), records: [STARTED], triggers: ruled }), "operator");
  assert.ok(withRules.words.includes("Your standing answers") && formsOf(withRules.whole).includes("standing-answer-add") && !withRules.words.includes("offers no change"));
  // The budget split reads no snapshot: its own read says whether the queue answered.
  const SPLIT_FORMS = ["allocation-revert", "envelope-set", "priorities-set"];
  const read = await drawSpend("insights-budget-split");
  assert.deepEqual(SPLIT_FORMS.filter((form) => formsOf(read).includes(form)).length >= 2 && !wordsOf(read).includes("offers no change"), true, "a split that was read: its forms");
  const unread = await drawSpend("insights-budget-split", { payload: allocationUnread() });
  assert.deepEqual(SPLIT_FORMS.filter((form) => formsOf(unread).includes(form)), [], "no form under a split that could not be read");
  assert.ok(wordsOf(unread).includes("The split could not be read") && wordsOf(unread).includes("Valkey could not be read, so this page offers no change. What a change to the envelope file would meet is not known: the machines that read it, what runs and what waits. Reload to try again."));
  const viewer = await drawSpend("insights-budget-split", { role: "viewer", payload: allocationUnread() });
  assert.ok(!wordsOf(viewer).includes("offers no change") && SPLIT_FORMS.every((form) => !formsOf(viewer).includes(form)));
});

test("the sentence is true of its cause: a Valkey that did not answer, one that answered with an error, and a page whose deadline cut the read", async () => {
  assert.deepEqual(DEPLOYMENT_UNREAD_WORDS, { silent: "Valkey could not be read", error: "Valkey answered this page's read with an error", late: "This page could not read the deployment in time", fault: "This console failed while it read the deployment" });
  const says = (why, file = "triggers file") => `${DEPLOYMENT_UNREAD_WORDS[why]}, so ${why === "late" ? "it" : "this page"} offers no change. What a change to the ${file} would meet is not known: the machines that read it, what runs and what waits. Reload to try again.`;
  // Issue #1073: an error names its code and its class, and a code whose cause waiting does not end asks for no reload.
  const saysCode = (code, file = "triggers file") => `Valkey answered this page's read with ${code}, so this page offers no change. ${code} is a key of another type: the key holds another kind of value. Waiting does not change that: an operator has to remove or repair that key first. What a change to the ${file} would meet is not known: the machines that read it, what runs and what waits.`;
  // Nothing answered.
  const silent = await drawn("trigger-edit", "index=0", on(DOWN()), "operator");
  // Issue #1359 row 4: the Edit tab says it twice, where its fields' form and what its jobs get's form would be.
  assert.deepEqual([deploymentUnreadWhy({ data: silent.data }), silent.words.split(says("silent")).length - 1], ["silent", 1]);
  // Valkey answered, with an error (a key of another type): the same rule, and its own words.
  const error = await drawn("trigger-edit", "index=0", on({ redis: failingKey(healthy(HOST), /^budget:/) }), "operator");
  assert.deepEqual([error.data.snapshotFailure, deploymentUnreadWhy({ data: error.data }), error.words.split(saysCode("WRONGTYPE")).length - 1, error.words.includes("Valkey could not be read, so this page offers no change")], [{ kind: "error", code: "WRONGTYPE" }, "error", 1, false]);
  assert.ok(!error.words.includes(`${saysCode("WRONGTYPE")} Reload to try again.`), "no reload over a cause that waiting does not end");
  assert.deepEqual(actionsOf(error.whole), [], "no form either");
  // The page's deadline cut the read of a Valkey that answers late: it could not read the deployment IN TIME.
  // (The snapshot answers a quarter of a second on, whole; the page's deadline here is 40 ms.)
  const slow = on({ redis: healthy(HOST) });
  const late = (...args) => new Promise((resolve, reject) => { setTimeout(() => slow.fleet.snapshot(...args).then(resolve, reject), 250); });
  for (const [page, qs, file] of [["trigger", "index=0", "triggers file"], ["trigger-edit", "index=0", "triggers file"], ["automation", "", "triggers file"], ["project", "id=web", "projects file"], ...PROJECT_PAGES, ["models", "", "triggers file"], ["models-all", "", "triggers file"], ["model-pool", "new=1", "triggers file"], ["models-edit", "", "triggers file"]]) {
    const query = parsePageQuery(page, new URLSearchParams(qs)).query;
    const data = await loadPageData(page, query, { ...slow, fleet: { ...slow.fleet, snapshot: late, fileViews: slow.fleet.fileViews }, deadline: { ms: 40 } }, { role: "operator" });
    assert.deepEqual([data.snapshot, data.readFailed, data.snapshotFailure, deploymentUnreadWhy({ data })], [null, true, { kind: "late" }, "late"], page);
    const words = wordsOf(String((await renderPage(page, { query, session: { name: "ada", role: "operator" }, data, readOnly: false })).html));
    assert.ok(words.includes(says("late", file)), `${page}: ${words.match(/[^.]{0,60}offers no change[^.]{0,20}/)?.[0]}`);
    assert.ok(!words.includes("Valkey could not be read, so this page offers no change"), `${page}: not said of a Valkey that answered late`);
  }
  // A page that read the deployment has no cause to give.
  assert.equal(deploymentUnreadWhy({ data: (await drawn("trigger", "index=0", on({ redis: healthy(HOST) }), "operator")).data }), null);
});

