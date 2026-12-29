/** Settings > What jobs hold (issue #1311), an automation's own prediction, and a machine's relay in Fleet and on its Settings. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { jobsHold, modelHeldOn } from "../src/console/held-by-jobs.mjs";
import { credentialsForge, credentialsLog, credentialsRelay, relayModeText, relayStateText } from "../src/console/panels/credentials.mjs";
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
  assert.match(first, /Model keys are in the jobs The model relay is not used on any machine, so a job with an API key holds the key itself/);
  assert.doesNotMatch(first, /The key stays on the machine/);
  assert.match(wordsOf(await CREDENTIAL_PAGE_GOLDENS["settings-credentials.operator"]()), /Model keys stay on the machines On a machine whose relay is set up,/, "one machine has none");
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
  const stay = /Model keys stay on the machines A job with an API key holds a token of its own/, some = /Model keys stay on the machines On a machine whose relay is set up/, none = /Model keys are in the jobs The model relay is not used on any machine/;
  assert.match(said([{}], [{}]), stay);
  assert.match(said([{}], [{ state: "not-set-up", due: false }]), some);
  assert.match(said([{ state: "down" }], [{ state: "other" }]), stay, "jobs wait for a relay that is away, and hold no key");
  for (const relay of [{ state: "down", due: false }, { state: "unasked", due: false }, { state: "off", due: false }, null]) assert.match(said([relay]), none, JSON.stringify(relay));
  const placed = said([{ state: "no-policy", due: false }, boxed]);
  assert.match(placed, /Model keys stay on the machines Every machine here runs its jobs on OpenShell/);
  assert.doesNotMatch(placed, /the key is in the job/);
  assert.match(said([{ state: "no-policy", due: false }, boxed], [{ state: "off", due: false }]), none);
  assert.match(said([{ state: "no-policy", due: false }, boxed], [{}]), some);
});

test("the relay's state and what it does, in words", () => {
  assert.deepEqual(["up", "down", "other", "off", "unasked"].map((state) => relayStateText(relayRow({ state, release: null }))), ["answers", "does not answer, so jobs wait", "something else answers on its port, so jobs wait", "off on this machine", "not asked yet"]);
  assert.equal(relayStateText(relayRow({ state: "down", due: false })), "does not answer, so its jobs hold the key");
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
});
