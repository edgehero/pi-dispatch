import assert from "node:assert/strict";
import { buildHookRun, buildNeedsRun } from "@edgehero/pi-dispatch/hook-runs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { test } from "node:test";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { TIMES_COOKIE, THEME_COOKIE_MAX_AGE_SEC } from "../src/console/theme.mjs";
import { parsePageQuery } from "../src/console/pages.mjs";
import { SETTING_ROWS, SETTINGS_WORDS } from "../src/console/panels/settings.mjs";
import { ENV_REGISTRY } from "@edgehero/pi-dispatch/env-registry";
import { BUILD3_SETTINGS, drawSettings, GLOBAL_FILES, OWN_SETTINGS, settingsSnapshot } from "./helpers/settings-goldens.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";

// Issue #1362: what Settings says of a machine, what it says where it does not know, and which controls it draws for whom.

/** The words of `el`, a space between two elements' texts. */
const words = (el) => {
  const out = [];
  const walk = (n) => { if (n.nodeType === 3) out.push(n.data); else if (n.nodeType === 1 && n.localName !== "svg") for (const c of n.childNodes) walk(c); };
  walk(el);
  return out.join(" ").replace(/\s+/g, " ").trim();
};
const panel = (html, id) => { const el = parseDocument(html).getElementById(id); assert.ok(el, `the page draws ${id}`); return el; };
const rowOf = (el, name) => { const row = el.querySelectorAll("tr").find((tr) => words(tr).startsWith(name)); assert.ok(row, `a row ${name}`); return row; };
const forms = (el) => el.querySelectorAll("form[data-action]").map((f) => f.getAttribute("data-action"));
const HIDDEN_PATHS = ["/srv/scripts/notify.sh", "/srv/work", "/opt/hooks/page.sh"];

test("Defaults: each setting names where its value comes from, a key it could not read is not known, and a secret says only that it is set", async () => {
  const list = panel(await drawSettings("settings-defaults"), "p-wdfc-xall");
  assert.match(words(rowOf(list, "Model")), /claude-sonnet-5-5 settings/);
  assert.match(words(rowOf(list, "Jobs at once")), /4 \.env/);
  assert.match(words(rowOf(list, "Tokens a run at most")), /default|not set|no limit/);
  assert.match(words(rowOf(list, "PI_JOB_MEMORY")), /not known/, "a key the file held and this console could not read");
  const secret = words(rowOf(list, "WEBHOOK_SECRET"));
  assert.match(secret, /\bset\b/);
  // Every key of .env has its row, whatever groups them; the fourteen a setting of its own names stand above by their own names.
  const all = words(list), named = new Set(Object.values(SETTING_ROWS).map(([, key]) => key));
  for (const key of Object.keys(ENV_REGISTRY)) if (!named.has(key)) assert.ok(all.includes(key), key);
  for (const [name] of Object.values(SETTING_ROWS)) assert.ok(all.includes(name), name);
});

test("Defaults and General: a viewer reads no path and gets no form, and a read-only console draws no change either", async () => {
  for (const [who, over] of [["viewer", { role: "viewer" }], ["read-only", { readOnly: true }]]) {
    const general = await drawSettings("config", "", over), html = await drawSettings("settings-defaults", "", over);
    for (const id of ["p-wse-general", "p-wdfc-job", "p-wdfc-day", "p-wdfc-quiet", "p-wdfc-own", "p-wdfc-xall", "p-wdfc-xwin", "p-wdfc-xlim"]) {
      const el = panel(id === "p-wse-general" ? general : html, id);
      assert.deepEqual(forms(el), [], `${who}: ${id}`);
      assert.ok(!el.querySelectorAll("a").some((a) => /[?&](?:change|window|limit)=/.test(a.getAttribute("href") ?? "")), `${who}: no Change in ${id}`);
    }
    if (who === "viewer") for (const path of HIDDEN_PATHS) assert.ok(!html.includes(path) && !general.includes(path), `${path} is not a viewer's`);
  }
  // Asked for by address, a form is not drawn for them either.
  for (const query of ["change=maxTurns", "window=1", "limit=add"]) assert.deepEqual(forms(panel(await drawSettings("settings-defaults", query, { role: "viewer" }), "p-wdfc-xchange")), [], query);
  assert.match(words(panel(await drawSettings("settings-defaults", "host=build3", { role: "viewer" }), "p-wdfc-xall")), new RegExp(SETTINGS_WORDS.operatorReads.replace(/[.']/g, "\\$&")));
});

test("another machine's settings are what it answered, or a button that asks it; never this machine's values", async () => {
  const before = panel(await drawSettings("settings-defaults", "host=build3"), "p-wdfc-xall");
  assert.deepEqual(forms(before), ["host-settings-read"]);
  assert.ok(!words(before).includes("claude-sonnet-5-5"), "this console's own values are not drawn for build3");
  const after = panel(await drawSettings("settings-defaults", "host=build3", { answers: { build3: BUILD3_SETTINGS } }), "p-wdfc-xall");
  assert.match(words(rowOf(after, "Jobs at once")), /8 \.env/);
  assert.match(words(after), /One change waits for a restart\. build3's worker still uses the old value/);
  assert.match(words(after), /build3 answered/);
});

test("Change opens the form of that one setting on that one machine; a secret's form never holds its value", async () => {
  const turns = panel(await drawSettings("settings-defaults", "change=maxTurns"), "p-wdfc-xchange");
  assert.ok(forms(turns).includes("setting-set"));
  assert.equal(turns.querySelector('form[data-action="setting-set"] [name="key"]').getAttribute("value"), "maxTurns");
  const roots = panel(await drawSettings("settings-defaults", "change=PI_DISPATCH_RUN_ROOTS&host=build3", { answers: { build3: BUILD3_SETTINGS } }), "p-wdfc-xchange");
  const set = roots.querySelector('form[data-action="host-env-set"]');
  assert.equal(set.querySelector('[name="host"]').getAttribute("value"), "build3");
  assert.equal(set.querySelector('[name="value"]').getAttribute("value"), "/srv/bench", "build3's own value, not this machine's");
  const secret = panel(await drawSettings("settings-defaults", "change=WEBHOOK_SECRET"), "p-wdfc-xchange");
  assert.equal(secret.querySelectorAll('input:not([type="hidden"])').filter((i) => (i.getAttribute("value") ?? "") !== "" && i.getAttribute("type") !== "checkbox" && i.getAttribute("type") !== "radio").length, 0, "no value stands in a secret's field");
  // A key no console may write, and a name that is no setting, draw no form.
  const never = Object.keys(ENV_REGISTRY).find((key) => ENV_REGISTRY[key].class === "never");
  for (const key of [never, "NOT_A_SETTING"]) assert.deepEqual(forms(panel(await drawSettings("settings-defaults", `change=${key}`), "p-wdfc-xchange")), [], key);
});

test("a file of windows or limits that could not be read says so, and says nothing of being empty; one that is not there is empty", async () => {
  const draw = async (over) => { const html = await drawSettings("settings-defaults", "", { snapshot: { ...settingsSnapshot(), ...over } }); return [words(panel(html, "p-wdfc-xwin")), words(panel(html, "p-wdfc-xlim"))]; };
  const [windows, limits] = await draw({ pauseWindows: { invalid: "x" }, scopedLimits: { unreadable: "EACCES" } });
  assert.match(windows, /The pause-windows file does not load/);
  assert.match(limits, /cannot be read \(EACCES\)/);
  assert.ok(!windows.includes("No pause window is set") && !limits.includes("No project"), "no claim of an empty list");
  const [none] = await draw({ pauseWindows: { missing: true }, scopedLimits: { missing: true } });
  assert.match(none, /No pause window is set, so work starts at any hour\./);
});

test("Connections: a machine's folders are said as not read where they were not, and as set where only that is known", async () => {
  const folders = async (more) => words(rowOf(panel(await drawSettings("connections", "", { answers: { build3: { ...BUILD3_SETTINGS, env: {}, set: [], unread: [], ...more } } }), "p-wcc-folders"), "build3"));
  assert.match(await folders({ unread: ["PI_DISPATCH_RUN_ROOTS"] }), /not read/);
  assert.match(await folders({ set: ["PI_DISPATCH_RUN_ROOTS"] }), /set, not shown/);
  assert.match(await folders({}), /none/);
});
/** A page's lines in one of its parts, each `{ said, row }`. */
const linesIn = (html, id) => [...panel(html, id).querySelectorAll("ul.cl > li")].map((row) => ({ said: words(row), row }));
const lineOf = (html, name, id = "p-wntf-work") => linesIn(html, id).find(({ said }) => said.includes(name));
const none = (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [] }); reads.needsRuns = () => ({ partial: false, more: 0, hosts: [] }); };
const runsOf = (failure, needs = {}) => (_, reads) => {
  const hosts = (by) => ({ partial: false, more: 0, hosts: Object.entries(by).map(([name, runs]) => ({ name, runs })) });
  reads.hookRuns = () => hosts(failure); reads.needsRuns = () => hosts(needs);
};
const failedJob = (jobId, code, ago) => buildHookRun({ jobId, outcome: "failed", reason: "infra", detail: "exit", code }, NOW - ago * 60_000);
const waited = (jobId, code, ago, more = {}) => buildNeedsRun({ jobId, event: "question", cue: "decision", priority: "high", detail: "exit", code, ...more }, NOW - ago * 60_000);

test("Notifications: another machine that answered shows its own script by its name, and a viewer reads no path, no file and no button", async () => {
  const at = (over) => drawSettings("settings-notifications", "", { change: none, ...over });
  const answered = await at({ answers: { build3: BUILD3_SETTINGS } });
  assert.match(lineOf(answered, "build3").said, /page\.sh ran for nothing in 7 days, only for a job that fails/);
  assert.match(lineOf(answered, "mini1").said, /notify\.sh ran for nothing in 7 days/);
  assert.match(lineOf(await at({}), "build3").said, /whether it has a script is not read/);
  assert.match(lineOf(await at({ change: runsOf({ build3: [failedJob("gh-1", 0, 5)] }) }), "build3").said, /its script ran last at/, "one ran there, so it has one");
  const viewer = await at({ role: "viewer", answers: { build3: BUILD3_SETTINGS }, change: runsOf({ mini1: [failedJob("gh-1", 0, 5)] }) });
  for (const path of [...HIDDEN_PATHS, "notify.sh", "page.sh"]) assert.ok(!viewer.includes(path), path);
  assert.deepEqual(forms(panel(viewer, "p-wntf-work")), []);
  assert.doesNotMatch(words(panel(viewer, "p-wntf-work")), /Change|Choose/);
  const form = panel(await at({ answers: { build3: BUILD3_SETTINGS } }).then(() => drawSettings("settings-notifications", "host=build3&change=PI_ON_FAILURE", { answers: { build3: BUILD3_SETTINGS } })), "p-wntf-pick");
  assert.match(words(form), /only from a folder that PI_SCRIPT_ROOTS names on build3/);
  assert.equal(form.querySelector('form[data-action="host-env-set"] [name="value"]').getAttribute("value"), "/opt/hooks/page.sh");
  assert.ok(forms(form).includes("host-env-unset"), "and Tell nobody");
  // Nothing opens for who may change nothing, or for a name that is no script.
  for (const over of [{ role: "viewer" }, { role: "agent" }, { readOnly: true }]) assert.equal(words(panel(await drawSettings("settings-notifications", "host=build3&change=PI_ON_FAILURE", over), "p-wntf-pick")), "", JSON.stringify(over));
  assert.match(words(panel(await drawSettings("settings-notifications", "change=PI_JOB_MEMORY"), "p-wntf-pick")), /There is no script by that name/);
});

test("Notifications: a script that did not end well stands first, with how it ended, and never that a message came or did not (#1326, #1792)", async () => {
  const at = (change, over = {}) => drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS }, change, ...over });
  const html = await at(runsOf({ mini1: [failedJob("gh-9", 0, 9)] }, { build3: [waited("0b19ab7c0b19ab7c", 7, 5, { event: "fault", cue: "provider", priority: null })] }));
  const [first, second] = linesIn(html, "p-wntf-work");
  assert.match(first.said, /^build3 ?its last script ended with error 7 at .*, so nobody may know what waits there/);
  assert.equal(first.row.querySelector("a.btn").getAttribute("href"), "/settings/notifications?said=build3#p-wntf-said");
  assert.match(second.said, /^mini1 ?notify\.sh ran last at .*, and ended well/);
  assert.doesNotMatch(words(panel(html, "p-wntf-work")) + words(panel(html, "p-wntf-last")), /deliver|sent|arrived|healthy/, "an exit says how the script ended, never that a message arrived");
  // One file for both: the newest run speaks for it. Two files, or files nobody read: one that went well says nothing of the other.
  const both = { mini1: [failedJob("gh-1", 7, 60)] }, later = { mini1: [waited("gh-2", 0, 1)] };
  const own = (env) => ({ ownSettings: { ...OWN_SETTINGS, env: { ...OWN_SETTINGS.env, ...env } } });
  const one = own({ PI_ON_FAILURE: "/srv/scripts/notify.sh", PI_ON_NEEDS_PERSON: "/srv/scripts/notify.sh" }), two = own({ PI_ON_FAILURE: "/srv/scripts/fail.sh", PI_ON_NEEDS_PERSON: "/srv/scripts/ask.sh" });
  assert.match(lineOf(await at(runsOf(both, later), one), "mini1").said, /notify\.sh ran last at .* ended well/);
  assert.match(lineOf(await at(runsOf(both, later), { role: "viewer" }), "mini1").said, /ended with error 7 .* what failed there/);
  const apart = linesIn(await at(runsOf(both, later), two), "p-wntf-work").filter(({ said }) => said.startsWith("mini1"));
  assert.deepEqual(apart.map(({ said }) => [said.startsWith("mini1, a job that fails"), /error 7/.test(said)]), [[true, true], [false, false]]);
  assert.match(apart[1].said, /^mini1, what waits for you ?ask\.sh ran last/);
  // No script anywhere is said once over the machines, each with its button.
  const { PI_ON_FAILURE: _f, PI_ON_NEEDS_PERSON: _n, ...bare } = OWN_SETTINGS.env;
  const nobody = await drawSettings("settings-notifications", "", { change: none, ownSettings: { ...OWN_SETTINGS, env: bare }, answers: { build3: { ...BUILD3_SETTINGS, env: {}, set: [], unread: [] } } });
  assert.match(linesIn(nobody, "p-wntf-work")[0].said, /^Nobody is told/);
  assert.match(lineOf(nobody, "mini1").said, /has no script, so it tells nobody ?Choose a script/);
});

test("Notifications: how a script ended opens by its machine, and the last ones say what each was for and where that is", async () => {
  const told = runsOf({}, { mini1: [waited("gh-4b10", 7, 0), waited("gh-2c77", 0, 1, { event: "approval", cue: "change", priority: null }), waited("issue-helper", 0, 2, { event: "resident-question", cue: "page", priority: null }), waited("0b19ab7c0b19ab7c", 0, 3, { event: "fault", cue: "provider", priority: null }), waited("gh-5", 0, 4)] });
  const html = await drawSettings("settings-notifications", "said=mini1", { answers: { build3: BUILD3_SETTINGS }, change: told });
  const said = panel(html, "p-wntf-said");
  assert.match(words(said), /How it ended on mini1 .*notify\.sh ended with error 7 ?For a question, high, /);
  assert.equal(said.querySelector('a.btn[href="/run?id=gh-4b10"]') !== null, true);
  const last = linesIn(html, "p-wntf-last");
  assert.equal(last.length, 4); assert.match(words(panel(html, "p-wntf-last")), /1 more/); assert.equal(linesIn(html, "p-wntf-all").length, 5);
  assert.match(last[1].said, /^A change to a protected file ?gh-2c77: the script ended well ?mini1/);
  const hrefs = last.map(({ row }) => row.querySelector("a").getAttribute("href"));
  assert.ok(hrefs[0] === "/run?id=gh-4b10" && hrefs[3] === "/parked/fault?id=0b19ab7c0b19ab7c" && /residents\/issue-helper/.test(hrefs[2]), String(hrefs));
  const agent = await drawSettings("settings-notifications", "said=mini1", { role: "agent", change: told });
  assert.ok(!/gh-4b10|issue-helper/.test(agent), "what ran is not in an agent's page");
  assert.match(words(panel(await drawSettings("settings-notifications", "said=nobody", { change: told }), "p-wntf-said")), /No script ran there in 7 days/);
});

test("Connections: one form at a time, on the machine that was asked; a global file that holds a secret is not shown", async () => {
  const forge = panel(await drawSettings("connections", "forge=forgejo&host=build3"), "p-wcc-gitlab");
  const connect = forge.querySelector("form[data-action]");
  assert.equal(connect.querySelector('[name="host"]').getAttribute("value") ?? connect.querySelector('[name="host"] option[selected]')?.getAttribute("value"), "build3");
  assert.equal(connect.querySelectorAll('input[type="password"]').every((i) => (i.getAttribute("value") ?? "") === ""), true);
  // This console's own machine says its folders as the one that answered does, and one that did neither is not read.
  const folders = panel(await drawSettings("connections"), "p-wcc-folders");
  assert.match(words(rowOf(folders, "mini1")), /\/srv\/work/);
  const endpoint = panel(await drawSettings("connections", "endpoint=model.ollama-mini2"), "p-wcc-endform");
  assert.ok(forms(endpoint).some((a) => /endpoint-set$/.test(a)), forms(endpoint).join(", "));
  const global = panel(await drawSettings("connections", "", { globalFiles: GLOBAL_FILES }), "p-wcc-global");
  assert.match(words(global), /release-notes/);
  const held = panel(await drawSettings("connections", "file=skill.release-notes", { globalFiles: GLOBAL_FILES }), "p-wcc-file");
  assert.equal(held.querySelector("textarea") === null || held.querySelector("textarea").textContent === "", true, "its text stays on the machine");
  for (const query of ["forge=forgejo", "endpoint=model.ollama-mini2", "file=skill.triage"]) {
    const html = await drawSettings("connections", query, { role: "viewer", globalFiles: GLOBAL_FILES });
    for (const id of ["p-wcc-gitlab", "p-wcc-endform", "p-wcc-file"]) { const el = parseDocument(html).getElementById(id); if (el) assert.deepEqual(forms(el), [], `${query}: ${id}`); }
  }
});

test("Secrets: trying a bundle names what it gives, never a value, and only an operator may try", async () => {
  const bundles = { "mini1 shop": { state: "ok", names: ["API_TOKEN", "DB_URL"], more: 0 }, "build3 shop": { state: "unreachable", names: [], more: 0 } };
  const tried = panel(await drawSettings("secrets", "", { answers: { bundles } }), "p-wse-try");
  assert.match(words(tried), /API_TOKEN.*DB_URL/);
  assert.ok(forms(tried).length > 0 && forms(tried).every((a) => a === "host-bundle-try"), forms(tried).join(", "));
  const viewer = panel(await drawSettings("secrets", "", { role: "viewer", answers: { bundles } }), "p-wse-try");
  assert.deepEqual(forms(viewer), []);
});

test("Access: who holds a token and what an agent may do; a file nobody could read is not an empty list", async () => {
  const html = await drawSettings("devices");
  const people = panel(html, "p-wacs-xwho");
  for (const [name, role] of [["ops", "operator"], ["le", "viewer"], ["ci-agent", "agent"]]) assert.match(words(rowOf(people, name)), new RegExp(role, "i"), name);
  const agents = panel(html, "p-wacs-xag");
  assert.match(words(agents), /\/srv\/work/);
  assert.match(words(agents), /\b6\b/);
  const unread = await drawSettings("devices", "", { people: { problem: "The tokens file could not be read." }, ownSettings: null });
  assert.match(words(panel(unread, "p-wacs-xwho")), /The tokens file could not be read\./);
  assert.ok(!words(panel(unread, "p-wacs-xwho")).includes("Nobody has a token yet"));
  assert.match(words(panel(unread, "p-wacs-xag")), /not known/);
  const viewer = await drawSettings("devices", "", { role: "viewer" });
  for (const path of HIDDEN_PATHS) assert.ok(!viewer.includes(path), `${path} is not a viewer's`);
});

test("each page of Settings takes only its own parameters, and refuses a value it does not know without repeating it", () => {
  const ask = (page, query) => parsePageQuery(page, new URLSearchParams(query));
  assert.deepEqual({ ...ask("settings-defaults", "host=build3&window=add").query }, { host: "build3", window: "add" });
  assert.deepEqual({ ...ask("connections", "forge=gitlab&host=build3").query }, { host: "build3", forge: "gitlab" });
  for (const [page, query] of [["config", "host=build3"], ["config", `q=${"x".repeat(201)}`], ["settings-defaults", "host=../x"], ["settings-defaults", "change=a-b"], ["settings-defaults", "window=0"], ["settings-defaults", "limit=all"], ["settings-notifications", "window=1"], ["settings-integrations", "add=../x"], ["connections", "forge=github.evil"], ["connections", "endpoint=model./etc"], ["connections", "file=skill.../x"], ["settings-backup", "host=mini1"]]) {
    const { refusal } = ask(page, query);
    assert.ok(refusal, `${page}?${query}`);
    assert.ok(!refusal.includes(query.split("=")[1]) || /^(?:1|0|all|mini1)$/.test(query.split("=")[1]), `${page}?${query}: ${refusal}`);
  }
});

test("Times: Exact is a choice of this browser alone, written once, never read by the script, and it changes the page at once", async () => {
  const html = await drawSettings("config");
  for (const id of ["p-wsec-gen", "p-wse-general"]) assert.equal(panel(html, id).querySelector("[data-times-choice]").hidden, true, "without the script the row is not there");
  // One of each beside the row: how long something waits stays a length, whatever is chosen.
  const waited = '<time id="long" datetime="2026-10-08T06:02:08.000Z" data-time="wait">9h 37m</time><time id="when" datetime="2026-10-08T06:02:08.000Z" data-time="ago">9h ago</time></main>';
  const w = runConsoleScript(CONSOLE_SCRIPT, html.replace("</main>", () => waited), { url: "/settings" });
  const row = w.document.querySelector("[data-times-choice]");
  assert.equal(row.hidden, false);
  const [ago, exact] = ["ago", "exact"].map((t) => row.querySelector(`[data-times="${t}"]`));
  assert.deepEqual([ago.getAttribute("aria-pressed"), exact.getAttribute("aria-pressed")], ["true", "false"]);
  exact.click();
  assert.deepEqual([ago.getAttribute("aria-pressed"), exact.getAttribute("aria-pressed")], ["false", "true"]);
  assert.match(w.document.querySelector("#when").textContent, /^2026-10-08 /);
  assert.doesNotMatch(w.document.querySelector("#long").textContent, /2026|:/);
  // The page draws the choice twice, on its card and behind "All of them": both say the same, and either one is a choice.
  const other = w.document.querySelectorAll("[data-times-choice]")[1];
  assert.equal(other.hidden, false); assert.equal(other.querySelector('[data-times="exact"]').getAttribute("aria-pressed"), "true");
  ago.click();
  assert.deepEqual(w.document.cookies, [`${TIMES_COOKIE}=exact; Path=/; Max-Age=${THEME_COOKIE_MAX_AGE_SEC}; SameSite=Lax`, `${TIMES_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`]);
});

test("an agent's and a viewer's copy of what was read draws every page of Settings, on this machine and on another, with no form on it", async () => {
  for (const role of ["agent", "viewer"]) for (const name of ["config", "settings-defaults", "settings-notifications", "settings-integrations", "settings-credentials", "connections", "connections-subscriptions", "connections-sign-in", "connections-mcp", "secrets", ...(role === "viewer" ? ["devices"] : []), "updates", "settings-backup"]) for (const query of ["settings-defaults", "connections"].includes(name) ? ["", "host=build3"] : [""]) {
    const html = await drawSettings(name, query, { role });
    const main = parseDocument(html).querySelector("main");
    assert.deepEqual(forms(main), [], `${role} ${name} ${query}`);
    assert.doesNotMatch(words(main), /\bundefined\b|\bNaN\b|\[object/, `${role} ${name} ${query}`);
    if (name === "settings-defaults" && query === "") assert.match(words(main), role === "agent" ? /not in an agent's read/ : /\d+ set, \d+ not known/, "what this reader has not read is not counted as not set");
  }
});

test("another machine's page shows no window and no limit of this one, and has no form that would change them here", async () => {
  for (const query of ["host=build3", "host=build3&window=add", "host=build3&window=1", "host=build3&limit=1"]) {
    const html = await drawSettings("settings-defaults", query, { answers: { build3: BUILD3_SETTINGS } });
    assert.deepEqual(forms(parseDocument(html)).filter((a) => /pause-window|limit-/.test(a)), [], query);
    for (const id of ["p-wdfc-xwin", "p-wdfc-xlim"]) assert.match(words(panel(html, id)), /build3 reads a file of its own/, `${query} ${id}`);
  }
  assert.ok(forms(parseDocument(await drawSettings("settings-defaults", "window=add"))).includes("pause-window-add"));
  // A console that does not know its own name still has its own file, on the page that asks for no machine.
  const html = await drawSettings("settings-defaults", "window=add", { snapshot: { ...settingsSnapshot(), doctorSelf: null }, selfHost: null });
  assert.ok(forms(parseDocument(html)).includes("pause-window-add"));
  assert.match(words(panel(html, "p-wdfc-xwin")), /the machine this console runs on, whose name it does not know/);
});

test("a value that stands in the .env has a way out from the setting's own form", async () => {
  const own = { ownSettings: { ...OWN_SETTINGS, env: { ...OWN_SETTINGS.env, PI_WEEKLY_COST_USD: "25" } } };
  const change = panel(await drawSettings("settings-defaults", "change=weeklyCostUsd", own), "p-wdfc-xchange");
  assert.ok(change.querySelectorAll("a").some((a) => /change=PI_WEEKLY_COST_USD/.test(a.getAttribute("href"))), words(change));
  assert.ok(forms(panel(await drawSettings("settings-defaults", "change=PI_WEEKLY_COST_USD", own), "p-wdfc-xchange")).includes("host-env-unset"));
});

test("a change waits for a restart only until its machine's worker started again", async () => {
  const at = (startedAt) => ({ answers: { build3: BUILD3_SETTINGS }, snapshot: { ...settingsSnapshot(), hostBudgets: settingsSnapshot().hostBudgets.map((h) => (h.name === "build3" ? { ...h, startedAt } : h)) } });
  const before = settingsSnapshot().hostBudgets.find((h) => h.name === "build3").startedAt;
  assert.match(words(panel(await drawSettings("settings-defaults", "host=build3", at(before)), "p-wdfc-xall")), /One change waits for a restart/);
  assert.doesNotMatch(words(panel(await drawSettings("settings-defaults", "host=build3", at(before + 86_400_000)), "p-wdfc-xall")), /waits for a restart/);
});

test("a switch whose key is not in the .env shows what the worker then does", async () => {
  const { PI_LIVE_TRANSCRIPTS: _l, PI_RUN_PROGRESS: _p, PI_UPDATES_LOOK: _u, ...env } = OWN_SETTINGS.env;
  const rows = panel(await drawSettings("config", "", { ownSettings: { ...OWN_SETTINGS, env } }), "p-wse-general").querySelectorAll("li").map(words);
  const { loadConfig } = await import("@edgehero/pi-dispatch/config");
  const unset = loadConfig({});
  for (const [title, on] of [["Live transcripts", unset.liveTranscripts], ["Run progress", unset.runProgress], ["Look for updates daily", unset.updatesLook]]) assert.match(rows.find((r) => r.startsWith(title)), new RegExp(`^${title} ${on ? "on" : "off"}\\b`), title);
});
