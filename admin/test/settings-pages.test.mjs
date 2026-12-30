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
test("Notifications: another machine that answered shows its own script; one that did not is not read, and a viewer reads no path", async () => {
  const at = async (over) => panel(await drawSettings("settings-notifications", "", over), "p-wse-notify");
  const answered = await at({ answers: { build3: BUILD3_SETTINGS } });
  assert.match(words(rowOf(answered, "build3")), /\/opt\/hooks\/page\.sh/);
  assert.match(words(rowOf(answered, "mini1")), /\/srv\/scripts\/notify\.sh/);
  assert.match(words(rowOf(await at({}), "build3")), /not read|set, as its last runs show/);
  const viewer = words(await at({ role: "viewer", answers: { build3: BUILD3_SETTINGS } }));
  for (const path of HIDDEN_PATHS) assert.ok(!viewer.includes(path), path);
  const form = panel(await drawSettings("settings-notifications", "host=build3&change=PI_ON_FAILURE", { answers: { build3: BUILD3_SETTINGS } }), "p-wse-script");
  assert.match(words(form), /build3 takes a script from here only inside the folders its own PI_SCRIPT_ROOTS names/);
  assert.equal(form.querySelector('form[data-action="host-env-set"] [name="value"]').getAttribute("value"), "/opt/hooks/page.sh");
  assert.ok(forms(form).includes("host-env-unset"), "and Run no script");
});

test("Notifications: the script for what waits for you stands beside the failure script, each with its own Change and its own last results (#1326)", async () => {
  const told = (_, reads) => { reads.needsRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [["gh-4b10", "question", "decision", "high"], ["gh-2c77", "approval", "change", null], ["issue-helper", "resident-question", "page", null], ["0b19ab7c0b19ab7c", "fault", "provider", null]].map(([jobId, event, cue, priority], i) => buildNeedsRun({ jobId, event, cue, priority, detail: "exit", code: i === 0 ? 7 : 0 }, NOW - i * 60_000)) }] }); };
  const html = await drawSettings("settings-notifications", "", { answers: { build3: BUILD3_SETTINGS }, change: told });
  const list = panel(html, "p-wse-notify");
  assert.match(words(rowOf(list, "mini1")), /question, exit 7/);
  assert.match(words(rowOf(list, "build3")), /not set/);
  assert.match(words(list), /The last script on mini1 did not end well when a person was needed, so what waits there may have reached nobody\./);
  const links = [...rowOf(list, "mini1").querySelectorAll("a.btn")].map((a) => a.getAttribute("href"));
  assert.deepEqual(links, ["/settings/notifications?change=PI_ON_FAILURE#p-wse-script", "/settings/notifications?change=PI_ON_NEEDS_PERSON#p-wse-script"]);
  const about = [...list.querySelectorAll("details a.link")].map((a) => a.getAttribute("href"));
  for (const href of ["/run?id=gh-4b10", "/parked/fault?id=0b19ab7c0b19ab7c"]) assert.ok(about.includes(href), `${href} in ${about}`);
  assert.ok(about.some((href) => /residents\/issue-helper/.test(href)), String(about));
  assert.match(words(list), /change to a protected file, exit 0/);
  // The last result is the newest run of either script.
  for (const [failed, asked, says] of [[1, 5, /failed job, exit 0/], [5, 1, /question, exit 0/]]) {
    const both = (_, reads) => { reads.hookRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [buildHookRun({ jobId: "gh-1", outcome: "failed", reason: "infra", detail: "exit", code: 0 }, NOW - failed * 60_000)] }] }); reads.needsRuns = () => ({ partial: false, more: 0, hosts: [{ name: "mini1", runs: [buildNeedsRun({ jobId: "gh-2", event: "question", cue: "input", detail: "exit", code: 0 }, NOW - asked * 60_000)] }] }); };
    assert.match(words([...rowOf(panel(await drawSettings("settings-notifications", "", { change: both }), "p-wse-notify"), "mini1").querySelectorAll("td")].at(-1)), says);
  }
  const form = panel(await drawSettings("settings-notifications", "host=build3&change=PI_ON_NEEDS_PERSON", { answers: { build3: BUILD3_SETTINGS } }), "p-wse-script");
  assert.match(words(form), /once each time something on build3 starts to wait for a person/);
  assert.equal(form.querySelector('form[data-action="host-env-set"] [name="key"]').getAttribute("value"), "PI_ON_NEEDS_PERSON");
  const viewer = panel(await drawSettings("settings-notifications", "", { role: "viewer", change: told }), "p-wse-notify");
  assert.equal(viewer.querySelectorAll("a.btn").length, 0);
  assert.ok(!words(viewer).includes("/srv/scripts"), "a path is an operator's");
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
