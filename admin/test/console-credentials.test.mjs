/** Settings > What jobs hold (issue #1311), an automation's own prediction, and a machine's relay in Fleet and on its Settings. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jobsHold, jobsHoldShort, modelHeldOn } from "../src/console/held-by-jobs.mjs";
import { secretBundlesView } from "../src/read-model.mjs";
import { credentialsAutomations, credentialsForge, credentialsLog, credentialsRelay, relayModeText, relayStateText } from "../src/console/panels/credentials.mjs";
import { credentialsEnded, credentialsHold, credentialsKeys, credentialsLook, credentialsRest } from "../src/console/panels/credentials-front.mjs";
import { machineProblems } from "../src/console/panels/fleet.mjs";
import { holdBody } from "../src/console/panels/automation-page.mjs";
import { settingsMay } from "../src/console/panels/project-settings-home.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { CREDENTIAL_PAGE_GOLDENS, credentialsSnapshot, relayHosts } from "./helpers/credentials-goldens.mjs";
import { relayRow } from "./helpers/relay-row.mjs";
import { drawFleetPage, fleetSnapshot, machineRow } from "./helpers/fleet-goldens.mjs";

const wordsOf = (html) => html.replace(/<(?:script|style)[\s\S]*?<\/(?:script|style)>/g, "").replace(/<[^>]+>/g, " ").replaceAll("&#39;", "'").replace(/\s+/g, " ");

test("the page says each machine's relay, whose forge tokens ran and how they ended, and what ended in a day", async () => {
  const said = wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials.operator"]());
  for (const line of [
    /build3 answers, 5\.9\.0 counts; 12 of 50 jobs in a row agreed with pi's own count 1/, /mini1 answers, 5\.9\.0 counts, and keeps each job to its cap 2/, /mini2 does not answer, so jobs wait/, /mini4 not published: its worker is of an earlier release/,
    /gh-8d14 .*acme\/web#517 with the job, which runs/, /gh-4c2e .*acme\/web#516 the GitHub App's, for this repository revoked with the job 14m ago/, /What it does Jobs using it/, /acme\/infra#7 the machine's access token goes on: pi-dispatch cannot end it 2h ago/,
    /2 revoked with their job/, /1 could not be revoked .*: each stopped working by itself within the hour/, /1 goes on a token of the machine's own/, /12 calls through the model relay \$1\.01 in 2 runs\. Some came from another program in the job:/,
  ]) assert.match(said, line);
  assert.doesNotMatch(said, /PORTAL_TOKEN|undefined|null|\[object/);
});

test("a first machine, a viewer and a failed read each say so, and nothing is said as none that was not read", async () => {
  const first = wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials-first.operator"]());
  assert.match(first, /not set up: its jobs hold the key/);
  assert.match(first, /No automation yet/);
  assert.match(first, /0 revoked with their job/);
  assert.match(first, /Each relay No job here asks a model relay, so one with an API key holds the key itself/);
  assert.doesNotMatch(first, /The key stays on the machine/);
  assert.match(wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials.operator"]()), /Each relay Where a machine's relay passes the key on,/, "one machine has none");
  const unnamed = wordsOf(readFileSync(new URL("./fixtures/console/settings-credentials.operator.html", import.meta.url), "utf8"));
  assert.match(unnamed, /\(row 1\)/, "an automation with no name is named by its skill and row");
  const unread = wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials-unread.operator"]());
  assert.match(unread, /The machines could not be read/);
  assert.match(unread, /which tokens ended is not known/);
  assert.doesNotMatch(unread, /0 revoked|No machine is running/);
  const operator = wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials.operator"]()), viewer = wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials.viewer"]());
  for (const said of [operator, viewer]) assert.match(said, /Fix frontend issues .*2 secrets of its own, through web-e2e/);
});

test("a run is in one list row while it runs, a run whose counts were lost adds none, and only what came from outside pi is named so", () => {
  const snapshot = credentialsSnapshot(), [first, second] = snapshot.runs;
  const drawn = (part, runs, over = {}) => wordsOf(String(part({ role: "operator", readOnly: false, now: NOW, data: { snapshot: { ...snapshot, runs, recordDetails: new Map(runs.map((r) => [r.jobId, r])), ...over } } })));
  // A run that goes on after a wait has the record of its attempt before, and is still running.
  const again = drawn(credentialsForge, [{ ...first, jobId: "gh-8d14" }, second]);
  assert.equal(again.match(/gh-8d14/g).length, 1);
  assert.match(again, /gh-8d14 .*with the job, which runs/);
  const lost = { ...first, jobId: "gh-lost", relay: { mode: "count", providers: ["anthropic"], lost: true } };
  assert.match(drawn(credentialsLog, [first, lost]), /6 calls through the model relay \$0\.505 in 1 run $/);
  assert.doesNotMatch(drawn(credentialsLog, [first]), /another program/);
  assert.match(drawn(credentialsLog, [first, second]), /Some came from another program in the job: gh-7b21/);
  // With another machine's runs not read, or records that reach less far back than a day, a count is a floor and an empty list is not none.
  for (const over of [{ runMirror: "unreadable" }, { recordDetails: undefined }, { recordsWhole: false }]) assert.match(drawn(credentialsLog, [first], over), /at least 1 revoked with their job at least 0 could not be revoked at least 6 calls .*there may be more/, JSON.stringify(over));
  for (const part of [credentialsForge, credentialsLog]) for (const over of [{ runMirror: "unreadable" }, { recordDetails: undefined }]) assert.match(drawn(part, [], { active: [], ...over }), /which tokens ended is not known/);
  assert.doesNotMatch(drawn(credentialsLog, snapshot.runs, { recordsWhole: false }), /at least/, "the records go back past the day");
  assert.match(drawn(credentialsForge, [{ ...second, credentials: { forge: "gh" }, forgeTokenEnd: "not-revocable" }]), /the machine's gh login goes on: pi-dispatch cannot end it/);
});

test("what a job would hold for its model, by the machine it would run on", () => {
  const on = (relay, over = {}) => modelHeldOn({ modelRelay: relay === null ? null : relayRow(relay) }, { provider: "anthropic", backend: "local", ...over });
  for (const [words, relay, over] of [
    [/^a token of its own, for the model relay$/, {}], [/opted out of the model relay/, {}, { optedOut: true }], [/^nothing yet: jobs wait/, { state: "down" }], [/does not answer yet/, { state: "down", due: false }],
    [/^the key itself: the model relay is off there/, { state: "off", due: false }], [/^the key itself: its network policy is off/, { state: "no-policy", due: false }], [/^the key itself: the model relay is not set up there/, { state: "not-set-up", due: false }],
    [/^the key itself: the relay does not serve this provider yet/, {}, { provider: "groq" }], [/^no login for this provider here/, {}, { provider: "toString" }], [/^a subscription's access token/, { providers: { anthropic: "subscription" } }], [/^nothing: the endpoint takes no key/, { providers: { anthropic: "no-key" } }],
    [/^not published/, null], [/^a placeholder/, {}, { backend: "openshell" }], [/^a token of its own/, {}, { provider: null }],
  ]) assert.match(on(relay, over), words, JSON.stringify([relay, over]));
});

test("an automation's holdings follow its project, its machines and its forge", () => {
  const s = credentialsSnapshot();
  const [fix, triage, tidy] = s.triggers.triggers;
  assert.deepEqual(jobsHold(fix, s), { model: "a token of its own, for the model relay", forge: "a token of the GitHub App, for one repository, which ends with the job", secrets: "2 secrets of its own, through web-e2e" });
  const spread = jobsHold(triage, s);
  assert.match(spread.model, /^on build3 and mini1, a token of its own, for the model relay; on mini2, nothing yet: jobs wait .*; on mini4, not published/);
  assert.match(spread.forge, /on mini2, the machine's own gh login, which goes on after the job; on mini4, a GitHub token\. Whose it is, its worker does not say: it is of an earlier release$/);
  assert.deepEqual(jobsHold(tidy, s), { model: "the key itself: its project opted out of the model relay", forge: "none", secrets: "none" });
  const boxed = { ...s, hostBudgets: s.hostBudgets.filter((h) => h.name === "mini1").map((h) => ({ ...h, backends: { ...h.backends, blessed: ["openshell"], default: "openshell" } })) };
  assert.match(jobsHold(fix, boxed).forge, /^a placeholder its venue fills in outside the sandbox, for a token of the GitHub App/);
  assert.match(jobsHold({ ...tidy, github: true }, s).forge, /^a token of the GitHub App/);
  assert.match(jobsHold({ ...fix, forge: "gitlab" }, s).forge, /^the machine's GitLab access token, which goes on/);
  assert.deepEqual(jobsHold(fix, { ...s, hostBudgets: [] }), { model: null, forge: null, secrets: "2 secrets of its own, through web-e2e" });
  // With no provider named, the deployment's own; and a machine that does not take its venue says nothing of it.
  assert.match(jobsHold(fix, { ...s, settings: { overlay: { provider: "groq" } } }).model, /^the key itself: the relay does not serve this provider yet/);
  assert.deepEqual(jobsHold({ ...fix, backend: "podman" }, s), { model: null, forge: null, secrets: "2 secrets of its own, through web-e2e" });
  const bundled = { ...s, secretBundles: { byIndex: { 1: { id: "shop", optedOut: false }, 0: { id: "shop", optedOut: true } } } };
  assert.deepEqual([jobsHold(triage, bundled).secrets, jobsHold(fix, bundled).secrets], ["the bundle shop of its project", "2 secrets of its own, through web-e2e"]);
});

test("what the page says of the keys, by what the machines' relays do", () => {
  const snapshot = credentialsSnapshot(), [base] = snapshot.hostBudgets;
  const said = (...hosts) => wordsOf(String(credentialsRelay({ role: "operator", readOnly: false, now: NOW, data: { snapshot: { ...snapshot, hostBudgets: hosts.map(([relay, over = {}], i) => ({ ...base, name: `m${i}`, modelRelay: relay === null ? null : relayRow(relay), ...over })) } } })));
  const boxed = { backends: { ...base.backends, blessed: ["openshell"], default: "openshell" } };
  const stay = /Each relay A job with an API key holds a token of its own/, some = /Each relay Where a machine's relay passes the key on/, none = /Each relay No job here asks a model relay/;
  assert.match(said([{}], [{}]), stay);
  assert.match(said([{}], [{ state: "not-set-up", due: false }]), some);
  assert.match(said([{ state: "down" }], [{ state: "other" }]), stay, "jobs wait for a relay that is away, and hold no key");
  for (const relay of [{ state: "down", due: false }, { state: "unasked", due: false }, { state: "off", due: false }]) assert.match(said([relay]), none, JSON.stringify(relay));
  assert.match(said([null]), /Each relay Whether a job asks a model relay is not known/);
  assert.match(said([null], [{ state: "off", due: false }]), some, "one worker does not say");
  const placed = said([{ state: "no-policy", due: false }, boxed]);
  assert.match(placed, /Each relay Every machine here runs its jobs on OpenShell/);
  assert.doesNotMatch(placed, /the key is in the job/);
  assert.match(said([{ state: "no-policy", due: false }, boxed], [{ state: "off", due: false }]), none);
  assert.match(said([{ state: "no-policy", due: false }, boxed], [{}]), some);
});

test("the relay's state and what it does, in words", () => {
  assert.deepEqual(["up", "down", "other", "off", "unasked"].map((state) => relayStateText(relayRow({ state, release: null }))), ["answers", "does not answer, so jobs wait", "something else answers on its port, so jobs wait", "off on this machine", "not asked yet"]);
  assert.equal(relayStateText(relayRow({ state: "down", due: false })), "does not answer, so its jobs hold the key");
  // What a job would wait for is a key the relay passes on. A machine without one holds no job up.
  const only = (how, over) => relayStateText({ ...relayRow(over), providers: { anthropic: how } });
  assert.equal(only("subscription", { state: "down" }), "does not answer, and it has no key to give a job"); assert.equal(only("sign-in-token", { state: "down" }), "does not answer, so its jobs hold the key");
  assert.equal(only("subscription", { state: "not-set-up", due: false }), "not set up: it has no key to give a job"); assert.equal(only("relay", { state: "not-set-up", due: false }), "not set up: its jobs hold the key");
  assert.equal(relayModeText(relayRow({ setting: "count" })), "counts only");
  assert.equal(relayModeText(relayRow({ state: "off" })), "");
});

const problemsOf = (over, snap = {}, role = "operator") => {
  const h = machineRow(over);
  return machineProblems({ role, readOnly: false, now: NOW, data: { snapshot: fleetSnapshot({ hostBudgets: [h], ...snap }) } }, h).map((p) => [p.kind, p.mild === true]);
};
const github = { triggers: { triggers: [{ index: 0, type: "label", forge: "github" }] } };
test("Fleet names a relay that jobs wait for, one never set up, and a gh login only where a GitHub automation gets it", () => {
  const kinds = (...args) => problemsOf(...args).filter(([kind]) => /relay|gh-login/.test(kind));
  assert.deepEqual(kinds({ modelRelay: relayRow({ state: "down" }) }), [["relay", false]]);
  assert.deepEqual(kinds({ modelRelay: relayRow({ state: "other" }) }), [["relay", false]]);
  assert.deepEqual(kinds({ modelRelay: relayRow({ state: "down", due: false }) }), []);
  assert.deepEqual(kinds({ modelRelay: relayRow({ state: "not-set-up", due: false }) }), [["relay-setup", true]]);
  assert.deepEqual(kinds({ modelRelay: relayRow({ state: "not-set-up", due: false, providers: { groq: "not-served" } }) }), [], "no key here would go to it");
  for (const relay of [relayRow(), relayRow({ state: "off", due: false }), null]) assert.deepEqual(kinds({ modelRelay: relay }), []);
  assert.deepEqual(kinds({ githubLogin: "gh" }, github), [["gh-login", true]]);
  assert.deepEqual(kinds({ githubLogin: "gh" }, { triggers: { triggers: [{ index: 0, type: "cron", github: true }] } }), [["gh-login", true]]);
  assert.deepEqual(kinds({ githubLogin: "gh" }), []);
  for (const login of ["app", "pat", null]) assert.deepEqual(kinds({ githubLogin: login }, github), []);
});

test("a machine's Settings say what its relay does and why a key stays in the job, and change its setting", async () => {
  const page = async (relay, opts = {}) => drawFleetPage("host-settings", { snap: fleetSnapshot({ hostBudgets: [machineRow({ modelRelay: relay })] }), ...opts });
  const part = (markup) => markup.slice(markup.indexOf("Its model relay"), markup.indexOf("Extensions of its own"));
  const up = part(await page(relayRow()));
  assert.match(wordsOf(up), /answers, 5\.9\.0 Through the relay anthropic In the job itself groq: the relay does not serve this provider yet What it does counts; 12 of 50/);
  assert.match(up, /name="key" value="PI_MODEL_RELAY"|PI_MODEL_RELAY/);
  assert.deepEqual([...up.matchAll(/<option value="([a-z]+)"( selected)?/g)].map((m) => m[1] + (m[2] ?? "")), ["auto selected", "count", "enforce", "off"]);
  const absent = part(await page(relayRow({ state: "not-set-up", due: false, runs: 0, release: null })));
  assert.match(wordsOf(absent), /pi-dispatch service install --relay/);
  assert.deepEqual([...absent.matchAll(/<option value="([a-z]+)"/g)].map((m) => m[1]), ["auto", "off"]);
  assert.match(wordsOf(part(await page(relayRow({ state: "down" })))), /pi-dispatch service restart --relay/);
  const keyless = wordsOf(part(await page(relayRow({ state: "not-set-up", due: false, runs: 0, release: null, providers: { anthropic: "subscription", local: "no-key" } }))));
  assert.match(keyless, /Takes no key local/); assert.match(keyless, /It has no key to give a job now/); assert.doesNotMatch(keyless, /local: it needs no key|with the key/);
  assert.doesNotMatch(part(await page(relayRow(), { readOnly: true })), /<option/);
  assert.match(wordsOf(part(await page(null))), /Its worker is of an earlier release/);
});

test("a project's Settings switch its relay, on unless it opted out", () => {
  const draw = (optOut, role = "operator") => String(settingsMay({ role, readOnly: false, now: NOW, query: { id: "web" }, data: { projectView: { state: "ready", id: "web", members: [], ...(optOut && { optOut }) }, snapshot: {} } }) ?? "");
  const on = draw(null);
  assert.match(wordsOf(on), /The model relay a job holds no model key where its machine has the relay/);
  assert.doesNotMatch(on, /Comes with #1311/);
  if (!/project-model-relay/.test(on)) assert.fail(on.slice(0, 1500));
  assert.match(draw(["model-relay"]), /aria-label="The model relay[^"]*"/);
  assert.doesNotMatch(draw(null, "viewer"), /project-model-relay/);
  assert.equal(draw(null, "agent"), "");
});

test("an automation's card says what its jobs would hold and what its last run held, with no name of a secret", () => {
  const snapshot = credentialsSnapshot();
  const card = (history) => String(holdBody({ role: "operator", readOnly: false, now: NOW, page: "trigger", query: { index: 0 }, data: { snapshot, triggerDetail: { trigger: snapshot.triggers.triggers[0], history } } }, snapshot.triggers.triggers[0]).body);
  const said = wordsOf(card([{ jobId: "gh-old" }, ...snapshot.runs]));
  assert.match(said, /Model a token of its own, for the model relay Forge a token of the GitHub App.* Secrets 2 secrets of its own/);
  assert.match(said, /What its last run held a relay token; a forge token, the GitHub App's, for this repository; 1 secret, /);
  assert.doesNotMatch(said, /1311|1320|PORTAL_TOKEN/);
  assert.doesNotMatch(wordsOf(card([{ jobId: "gh-old" }])), /What its last run held/);
});

test("an agent reads each machine's relay in closed words", () => {
  const row = agentReadProjection({ hostBudgets: relayHosts() }).hostBudgets;
  assert.ok(Array.isArray(row));
  assert.doesNotMatch(JSON.stringify(row), /PORTAL|sk-/);
  // The copy says that the keys and the login were left out, and never which they are.
  assert.equal(row[1].modelRelay.keysHeld, true); assert.deepEqual(row[1].modelRelay.providers, {}); assert.equal(row[1].githubLoginHeld, true);
  assert.doesNotMatch(JSON.stringify(row), /anthropic|groq|"app"|"gh"|"pat"/);
  assert.deepEqual(agentReadProjection({ hostBudgets: row }).hostBudgets, row, "a copy of the copy says the same");
  const [old] = agentReadProjection({ hostBudgets: [{ name: "m", modelRelay: null, githubLogin: null }] }).hostBudgets;
  assert.equal(old.modelRelay ?? null, null); assert.ok(!("githubLoginHeld" in old), "a worker too old to say stays one");
});

test("an agent reads that an automation's secrets and forge token are not shown, and never that it has none", () => {
  const given = [{ index: 0, type: "label", flow: "fix", name: "One", forge: "gitlab", secrets: 3, project: "web" }, { index: 1, type: "label", flow: "fix", name: "Two", project: "web" }];
  const copy = agentReadProjection({ triggers: { triggers: given } });
  assert.deepEqual(copy.triggers.triggers.map((t) => t.credentialsHeld), [true, true], "with secrets or without, so the mark tells nothing");
  assert.doesNotMatch(JSON.stringify(copy), /gitlab|secrets/); assert.deepEqual(agentReadProjection(copy), copy);
  const snapshot = agentReadProjection({ ...credentialsSnapshot(), hostBudgets: [M1], triggers: { triggers: given } });
  for (const t of snapshot.triggers.triggers) {
    const { forge, secrets } = jobsHold(t, snapshot), short = jobsHoldShort(t, snapshot);
    assert.deepEqual([forge, secrets, short.forge.title, short.secrets.title], ["not in an agent's read", "not in an agent's read", "not shown", "not shown"]);
  }
  const rest = wordsOf(String(credentialsRest({ role: "agent", readOnly: false, now: NOW, data: { snapshot } })));
  assert.match(rest, /Secrets not in an agent's read/); assert.doesNotMatch(rest, /no automation asks for one/);
  // Nothing an operator reads changes with it.
  assert.equal(jobsHold(given[0], { ...credentialsSnapshot(), hostBudgets: [M1] }).secrets, "3 secrets of its own");
});

test("an agent reads what each relay does, and never that a machine has no key: which keys it has is not in its copy", () => {
  const drawn = (...relays) => {
    const snapshot = agentReadProjection({ ...credentialsSnapshot(), hostBudgets: relays.map((relay, i) => ({ ...M1, name: `m${i + 1}`, modelRelay: relay === null ? null : relayRow(relay) })) });
    const view = { role: "agent", readOnly: false, now: NOW, query: {}, data: { snapshot } };
    return [credentialsLook, credentialsHold, credentialsKeys, credentialsRelay, credentialsRest].map((draw) => wordsOf(String(draw(view)))).join(" ");
  };
  const untrue = /Nowhere|no key to give|No job here asks|None asks a relay|no login|undefined|too old|jobs hold the key/;
  for (const relay of [{}, { state: "down" }, { state: "other", due: false }, { state: "unasked" }, { state: "not-set-up", due: false }, { state: "off", due: false }]) assert.doesNotMatch(drawn(relay), untrue, JSON.stringify(relay));
  assert.match(drawn({}), /Which model keys a machine has is not in an agent's read\..* m1 answers/);
  assert.match(drawn({ state: "down" }), /The relay on m1 does not answer A job that asks it waits\./);
  assert.match(drawn({ state: "not-set-up", due: false }), /not set up: a job that needs a key holds it itself/);
  assert.match(drawn(null), /Not known: the workers are too old to say\./);
});

// ---- the calm front (issue #1717) ----------------------------------------------------------------------------------------
const frontOf = (over = {}, role = "operator") => {
  const view = { role, readOnly: false, now: NOW, data: { snapshot: { ...credentialsSnapshot(), ...over } } };
  return Object.fromEntries([["look", credentialsLook], ["hold", credentialsHold], ["keys", credentialsKeys], ["ended", credentialsEnded], ["rest", credentialsRest]].map(([name, draw]) => { const drawn = String(draw(view)); return [name, { html: drawn, words: wordsOf(drawn).trim() }]; }));
};
const [M1, M2] = relayHosts().slice(1, 3);
const onHosts = (...hosts) => ({ hostBudgets: hosts.map(([relay, over = {}], i) => ({ ...M1, name: `m${i + 1}`, modelRelay: relay === null ? null : relayRow(relay), ...over })) });
const shortOf = (trigger, over) => jobsHoldShort({ index: 0, type: "label", flow: "fix", ...trigger }, { ...credentialsSnapshot(), ...over });

test("what a job holds says in a mark whether it ends with the job, goes on, or is the key itself, and where", () => {
  const boxed = { backends: { ...M1.backends, blessed: ["openshell"], default: "openshell" } };
  for (const [hosts, tone, title, text] of [
    [[[{}]], "ends", "its own token", "for the relay"],
    [[[{ state: "down" }]], "on", "its own token", "its jobs wait for the relay"],
    [[[{}], [{ state: "down" }]], "on", "its own token", "on m2 its jobs wait"],
    [[[{ state: "off", due: false }]], "key", "the key itself", "the model relay is off there"],
    // One machine that puts the key in the job is what a person has to see, however many others do not.
    [[[{}], [{}], [{ state: "off", due: false }], [{ state: "down" }]], "key", "the key itself", "on m3: the model relay is off there"],
    [[[null]], "unknown", "not known", "its worker is too old to say"],
    [[[{ state: "off", due: false }, boxed]], "ends", "a placeholder", "filled in outside the sandbox"],
  ]) { const { model } = shortOf({}, onHosts(...hosts)); assert.deepEqual([model.tone, model.title, model.text], [tone, title, text]); }
  assert.equal(shortOf({}, onHosts([{}], [{ providers: { anthropic: "subscription" } }])).model.tone, "on", "a subscription's token is good for a while after the job");
  for (const [logins, over, tone, title, text] of [
    [["app"], {}, "ends", "one repository", "ends with the job"], [["app", "gh"], {}, "on", "m2's gh login", "goes on after the job. Elsewhere it ends"],
    [["pat", null], {}, "on", "m1's token", "goes on after the job"], [[null], {}, "unknown", "a GitHub token", "whose is not known: its worker is too old to say"],
    [["app"], { forge: "gitlab" }, "on", "a GitLab token", "goes on after the job"], [["app"], { runKind: "local" }, "none", "none", null],
  ]) { const { forge } = shortOf(over, onHosts(...logins.map((githubLogin) => [{}, { githubLogin }]))); assert.deepEqual([forge.tone, forge.title, forge.text], [tone, title, text]); }
  assert.deepEqual(shortOf({}, { hostBudgets: [] }).model.title, "not known", "no machine is not nothing held");
  // Both say the same of every automation: what the drawing calls the key itself, the sentence does too.
  for (const relay of [{}, { state: "down" }, { state: "off", due: false }, null]) {
    const over = onHosts([relay]), long = jobsHold({ index: 0, type: "label", flow: "fix" }, { ...credentialsSnapshot(), ...over }).model;
    assert.equal(/the key itself/.test(long), shortOf({}, over).model.tone === "key", long);
  }
});

test("what needs a look stands on top with its button, and one relay nobody uses is one line, not one for each automation", () => {
  const { look } = frontOf();
  assert.match(look.words, /^Needs a look The relay on mini2 does not answer Its jobs wait\. No key goes into a job instead\. Open mini2 Nightly tidy holds the key itself Its project opted out of the relay\. Open ops$/);
  assert.match(look.html, /href="\/projects\/ops\/settings"/);
  assert.equal(frontOf({ ...onHosts([{}]), projects: { projects: [] } }).look.words, "", "nothing where all is well");
  assert.match(frontOf(onHosts([{ state: "down", due: false }])).look.words, /The relay on m1 does not answer Its jobs hold the key itself\./);
  const none = frontOf(onHosts([{ state: "not-set-up", due: false }]));
  assert.match(none.look.words, /Every job with an API key holds the key itself No machine uses the model relay/);
  assert.equal(none.look.html.match(/<li>/g).length, 1);
  assert.match(none.keys.words, /In the jobs that need one\. None asks a relay\. m1 not set up its jobs hold the key/);
  const many = Array.from({ length: 9 }, (_, index) => ({ index, type: "cron", name: `Job ${index}`, project: "ops", worker: "m1", runKind: "local" }));
  const full = frontOf({ ...onHosts([{}]), triggers: { triggers: many } });
  assert.match(full.look.words, /Job 3 holds the key itself .* 5 more$/);
  assert.match(full.hold.words, /3 more$/);
});

test("an automation that is off starts no job, so it is in the table alone; one that holds a key stands first", () => {
  const { hold } = frontOf();
  assert.doesNotMatch(hold.words, /Try the new linter/);
  assert.ok(hold.words.indexOf("Nightly tidy") < hold.words.indexOf("Triage new api issues") && hold.words.indexOf("Triage new api issues") < hold.words.indexOf("Fix frontend issues"));
  assert.match(hold.words, /For the model\. The key itself: the key itself its project opted out of the relay/, "a mark has its words");
  assert.match(frontOf({ triggers: { triggers: [{ index: 0, type: "label", flow: "x", off: true }] } }).hold.words, /Every automation is off/);
  assert.match(frontOf({ triggers: { unreadable: true, triggers: [] } }).hold.words, /could not be read, so what a job holds is not known/);
});

test("the last day's tokens are counted from the runs, and what was not read is neither none nor ended", () => {
  const { ended, rest } = frontOf();
  assert.match(ended.words, /^Tokens of the last 24 hours Each token 2 ended with the job 1 within the hour 1 goes on The one that goes on a machine's own GitLab token, for acme\/infra\. Only you can end it, on GitLab$/);
  assert.match(rest.words, /Calls through the relay 12, for \$1\.01 .*Secrets 2 that automations ask for/);
  const snapshot = credentialsSnapshot(), [first] = snapshot.runs, only = (runs, over = {}) => frontOf({ runs, recordDetails: new Map(runs.map((r) => [r.jobId, r])), ...over });
  assert.match(only([{ ...first, forgeTokenEnd: undefined }]).ended.words, /1 not recorded$/, "a run that did not say how its token ended is not one that did");
  assert.match(only([first], { recordsWhole: false }).ended.words, /≥1 ended with the job Not every run/);
  assert.match(only([first], { recordsWhole: false }).rest.words, /at least 6, for/);
  assert.match(only([]).ended.words, /No run held a forge token/);
  const unread = only([], { runMirror: "unreadable" });
  assert.match(unread.ended.words, /which tokens ended is not known/);
  assert.match(unread.rest.words, /Calls through the relay could not be read/);
  const away = frontOf({ hostBudgets: [], queue: { fleetDegraded: "registry" }, hostsReadAt: null });
  for (const part of ["look", "keys"]) assert.match(away[part].words, /The machines could not be read/);
});

test("issue #1742: jobs that start on an event may get the bundle of their repository's project, and the pages name it", () => {
  const triggers = { triggers: [{ index: 0, type: "label", name: "Fix", flow: "fix" }, { index: 1, type: "label", name: "Out", flow: "fix", secretBundle: false }, { index: 2, type: "comment", name: "Two", flow: "fix", secrets: 2 }, { index: 3, type: "label", name: "Lab", flow: "fix", forge: "gitlab" }], secretBundles: [{ id: "vault", project: "web", profile: "op", forkReviews: false, endpoints: [] }] };
  const projects = { projects: [{ id: "web", members: ["github:acme/web"] }, { id: "ops", members: ["/srv/ops"] }] };
  const at = (list) => ({ ...credentialsSnapshot(), ...onHosts([{}]), projects, triggers: { ...triggers, secretBundles: list }, secretBundles: secretBundlesView({ triggers: { ...triggers, secretBundles: list }, projects }) });
  const one = at(triggers.secretBundles), says = (snapshot) => triggers.triggers.map((t) => jobsHold(t, snapshot).secrets);
  assert.deepEqual(says(one), ["the bundle vault, if the repository is in its project", "none", "2 secrets of its own and the bundle vault, if the repository is in its project", "none"]);
  assert.deepEqual(triggers.triggers.map((t) => jobsHoldShort(t, one).secrets.title), ["maybe a bundle", "none", "2, maybe more", "none"]);
  assert.deepEqual(says(at([])), ["none", "none", "2 secrets of its own", "none"], "no bundle anywhere is none");
  // Several are named up to three, and with the projects not read none is, since nobody knows whose they are.
  const many = (n) => { const list = Array.from({ length: n }, (_, i) => ({ id: `b${i + 1}`, project: `p${i + 1}`, profile: "op", forkReviews: false, endpoints: [] })), of = { projects: list.map((b) => ({ id: b.project, members: ["github:acme/web"] })) }; return { ...at(list), projects: of, secretBundles: secretBundlesView({ triggers: { ...triggers, secretBundles: list }, projects: of }) }; };
  assert.equal(says(many(2))[0], "the bundle of its repository's project, if it has one: b1 or b2");
  assert.equal(says(many(5))[0], "the bundle of its repository's project, if it has one: b1, b2, b3 or 2 others");
  const unread = { ...one, projects: { unreadable: "EACCES" } };
  assert.match(says(unread)[0], /not known|not read/); assert.doesNotMatch(says(unread)[0], /vault/);
  // Both pages draw it.
  const view = { page: "settings-credentials", role: "operator", now: Date.now(), query: { index: 0 }, data: { snapshot: one } };
  const words = (html) => String(html).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ");
  assert.match(words(credentialsAutomations(view)), /Fix .*the bundle vault, if the repository is in its project/);
  assert.match(words(holdBody(view, triggers.triggers[0]).body), /Secrets the bundle vault, if the repository is in its project/);
  assert.match(words(holdBody({ ...view, query: { index: 1 } }, triggers.triggers[1]).body), /Secrets none/);
});

test("with the projects file unread, an opt-out and a bundle are not known: never a token of its own, and never none", () => {
  const all = credentialsSnapshot(), triggers = { triggers: [{ index: 0, type: "cron", name: "Nightly", folder: "/srv/ops", runKind: "local" }, { index: 1, type: "cron", name: "Bare", folder: "/srv/x", runKind: "local", secretBundle: false }, { index: 2, type: "cron", name: "Two", folder: "/srv/y", runKind: "local", secrets: 2 }] };
  const over = { ...onHosts([{}]), triggers, secretBundles: { bundles: [{ id: "vault" }], byIndex: {} } };
  for (const projects of [{ unreadable: "EACCES" }, { invalid: "line 3" }, null]) {
    const snapshot = { ...all, ...over, projects }, held = triggers.triggers.map((t) => jobsHold(t, snapshot)), short = triggers.triggers.map((t) => jobsHoldShort(t, snapshot));
    assert.match(held[0].model, /not known: the projects file could not be read/); assert.deepEqual([short[0].model.tone, short[0].model.title], ["unknown", "not known"]);
    assert.match(held[0].secrets, /^not known: the projects file could not be read/); assert.equal(short[0].secrets.title, "not known");
    assert.equal(held[1].secrets, "none", "it takes no bundle, whatever its project has"); assert.match(held[2].secrets, /2 secrets of its own and maybe a bundle/); assert.equal(short[2].secrets.title, "2, maybe more");
    const { look, keys } = frontOf({ ...over, projects });
    assert.match(look.words, /Which projects opted out of the relay is not known The projects file could not be read\./); assert.doesNotMatch(keys.words, /never sees it/);
    assert.equal(jobsHold(triggers.triggers[0], { ...snapshot, secretBundles: null }).secrets, "none", "a deployment without bundles gives none");
    assert.match(jobsHold(triggers.triggers[0], { ...snapshot, ...onHosts([{ state: "not-set-up", due: false }]) }).model, /^the key itself/, "and without a relay the key is in the job whatever the project says");
  }
  for (const projects of [{ missing: true }, { unset: true }, { projects: [] }]) assert.equal(jobsHold(triggers.triggers[0], { ...all, ...over, projects }).model, "a token of its own, for the model relay");
});

test("where the machines were not read, that is why nobody is named for an automation", () => {
  const unread = { ...credentialsSnapshot(), hostBudgets: [], queue: { fleetDegraded: "registry" }, hostsReadAt: null }, [t] = unread.triggers.triggers;
  assert.equal(jobsHoldShort(t, unread).model.text, "the machines could not be read"); assert.equal(jobsHoldShort(t, { ...unread, queue: {} }).model.text, "no live machine would run it");
});

test("the warning about opt-outs stands only where an automation's key hangs on one", () => {
  const boxed = { backends: { ...M1.backends, blessed: ["local", "openshell"], default: "local" } }, one = (over) => ({ triggers: { triggers: [{ index: 0, type: "cron", name: "Nightly", folder: "/srv/ops", runKind: "local", ...over }] }, projects: { unreadable: "EACCES" } });
  assert.match(frontOf({ ...onHosts([{}]), ...one({}) }).look.words, /Which projects opted out/);
  for (const [over, hosts] of [[{ provider: "groq" }, onHosts([{}])], [{ provider: "openai" }, { hostBudgets: [{ ...M1, modelRelay: { ...relayRow({}), providers: { anthropic: "relay", openai: "subscription" } } }] }], [{ backend: "openshell" }, onHosts([{}, boxed])], [{ off: true }, onHosts([{}])]]) assert.doesNotMatch(frontOf({ ...hosts, ...one(over) }).look.words, /Which projects opted out/, JSON.stringify(over));
});

test("where some machines were not read, no sentence is about all of them, and a file that is not there holds no automation", () => {
  const over = { ...onHosts([{}]), queue: { registryReadInPart: true } }, part = frontOf(over);
  assert.match(part.keys.words, /That is of the machines that could be read, which is not all of them\./); assert.match(part.hold.words, /Not every machine could be read/);
  assert.doesNotMatch(frontOf(onHosts([{}])).keys.words + frontOf(onHosts([{}])).hold.words, /not all of them|Not every machine/);
  const pinned = { index: 0, type: "label", flow: "fix", worker: "away1" }, snapshot = { ...credentialsSnapshot(), ...over };
  assert.match(jobsHoldShort(pinned, snapshot).model.text, /not every machine could be read/); assert.match(jobsHoldShort(pinned, { ...snapshot, queue: {} }).model.text, /no live machine would run it/);
  for (const triggers of [{ missing: true }, { unset: true }]) assert.match(frontOf({ ...onHosts([{}]), triggers }).hold.words, /No automation yet/);
});

test("with some machines unread, that no relay is used is said of the ones that were read; with none read, nobody says that none runs", () => {
  const off = onHosts([{ state: "not-set-up", due: false }]), queue = { registryReadInPart: true };
  assert.match(frontOf(off).look.words, /Every job with an API key holds the key itself/);
  const part = frontOf({ ...off, queue }).look.words; assert.match(part, /No machine that could be read uses the model relay .*Not every machine could be read/); assert.doesNotMatch(part, /Every job with/);
  const mute = onHosts([{ state: "not-set-up", due: false }], [null]);
  assert.match(frontOf(mute).look.words, /No machine is known to use the model relay On the other machines a job with an API key holds the key itself\. m2 is too old to say\./); assert.match(frontOf({ ...mute, queue }).look.words, /m2 is too old to say, and not every machine could be read\./);
  const shell = { backends: { ...M1.backends, blessed: ["openshell"], default: "openshell" } }, mixed = frontOf(onHosts([{ state: "not-set-up", due: false }], [{ state: "no-policy", due: false }, shell]));
  assert.match(mixed.look.words, /Every job with an API key holds the key itself, but not on OpenShell/); assert.match(mixed.keys.words, /None asks a relay\. On OpenShell the key stays outside the sandbox\./);
  const both = frontOf(onHosts([{ state: "not-set-up", due: false }], [{ state: "not-set-up", due: false }, { backends: { ...M1.backends, blessed: ["openshell", "local"], default: "openshell" } }]));
  assert.match(both.look.words, /holds the key itself, but not on OpenShell/, "also where a machine has it beside another venue"); assert.match(both.keys.words, /On OpenShell the key stays outside the sandbox\./);
  assert.match(both.keys.words, /m1 not set up its jobs hold the key(?!,)/); assert.match(both.keys.words, /m2 not set up its jobs hold the key, but not on OpenShell/, "the tile of the machine that has it");
  // A job there starts with its placeholder, so it doesn't wait for a relay that is down either.
  const down = (due, plain = false) => frontOf(onHosts([{ state: "down", due }, ...(plain ? [] : [{ backends: { ...M1.backends, blessed: ["openshell", "local"], default: "openshell" } }])]));
  assert.match(down(true).look.words, /Its jobs wait, but not on OpenShell\. No key goes/); assert.match(down(true).keys.words, /jobs wait, but not on OpenShell/);
  assert.match(down(false).look.words, /Its jobs hold the key itself, but not on OpenShell\./); assert.match(down(false).keys.words, /its jobs hold the key, but not on OpenShell/);
  assert.match(down(true, true).look.words, /Its jobs wait\. No key/); assert.match(down(false, true).look.words, /Its jobs hold the key itself\./);
  assert.doesNotMatch(frontOf(off).look.words + frontOf(off).keys.words, /OpenShell/);
  const none = frontOf({ hostBudgets: [], queue }).keys.words; assert.match(none, /No machine could be read/); assert.doesNotMatch(none, /No machine is running/);
  assert.match(frontOf({ hostBudgets: [] }).keys.words, /No machine is running/);
});

test("with Valkey down the automations are the file's, and what they hold is not known because no machine was read", () => {
  const { triggers, projects } = credentialsSnapshot(), view = { role: "viewer", readOnly: false, now: NOW, data: { readFailed: true, snapshot: null, files: { triggers, projects } } };
  const hold = wordsOf(String(credentialsHold(view))), rest = wordsOf(String(credentialsRest(view)));
  assert.match(hold, /frontend-fix .*the machines could not be read/); assert.doesNotMatch(hold, /triggers file could not be read|no live machine/); assert.match(rest, /Secrets 2 that automations ask for/);
  const bound = { triggers: { ...triggers, secretBundles: [{ id: "vault", project: "ops" }] }, projects };
  assert.match(jobsHold(triggers.triggers[2], bound).secrets, /not known/, "nobody worked out whose the bundle is"); assert.equal(jobsHold(triggers.triggers[2], { triggers, projects }).secrets, "none");
});
