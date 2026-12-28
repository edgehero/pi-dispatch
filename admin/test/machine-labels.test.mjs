import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { runFieldsLines } from "../src/console/actions.mjs";
import { hostDescriptionOf } from "../src/console/panels/common.mjs";
import { labelsHeld, machinesFor, triggerSandboxHosts } from "../src/console/trigger-sandbox.mjs";
import { createFileFormActions } from "../src/file-forms.mjs";
import { hostDescriptionsOf, modelRunRecord, normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { hostsForAgent } from "../src/tool-reads.mjs";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import { AUTOMATION_DRAW, HISTORY_DRAW } from "./helpers/automation-page-goldens.mjs";
import { FLEET_DRAW } from "./helpers/fleet-goldens.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1321: a machine's labels and description on the console. A trigger's `run.requires` is a person's to set; its pages say
// which live machines can run its jobs, or that none can; a run says what its job asked of a host; and what a person wrote about a
// machine reaches a person's page, escaped, and no agent, tool or model.

const wordsOf = (markup) => String(markup).replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const row = (name, caps, more = {}) => ({ name, caps, capsSeen: true, routes: true, staleMs: 1000, backends: { blessed: caps.filter((c) => c.startsWith("b:")).map((c) => c.slice(2)), default: "local" }, ...more });
const TWO = { hostBudgets: [row("build1", ["b:local", "l:arch:arm64"]), row("build2", ["b:local", "b:podman", "l:arch:amd64", "l:gpu"])] };
const LABEL = { type: "label", runKind: "github" };

test("which machines can run a trigger's jobs: the ones that hold it all, and nobody only where every one certainly lacks something", () => {
  const found = machinesFor({ ...LABEL, backend: "podman", requires: ["gpu"] }, TWO);
  assert.deepEqual([found.serving, found.lacking, found.unsure, found.nobody], [["build2"], ["build1"], [], false]);
  assert.deepEqual(found.lacks.build1.sort(), ["b:podman", "l:gpu"]);
  assert.equal(machinesFor({ ...LABEL, requires: ["tpu"] }, TWO).nobody, true);
  // A release that says no venue may run it, so a venue is not known there, while a label it does not publish it certainly lacks.
  const mixed = { hostBudgets: [TWO.hostBudgets[0], row("old", [], { backends: null })] };
  assert.deepEqual([machinesFor({ ...LABEL, backend: "podman" }, mixed).nobody, machinesFor({ ...LABEL, backend: "podman" }, mixed).unsure], [false, ["old"]]);
  assert.equal(machinesFor({ ...LABEL, requires: ["gpu"] }, mixed).nobody, true);
  // A schedule runs on the machine it names, whatever another one holds.
  assert.equal(machinesFor({ type: "cron", worker: "build1", requires: ["gpu"] }, TWO).nobody, true);
  assert.equal(machinesFor({ type: "cron", worker: "build2", requires: ["gpu"] }, TWO).nobody, false);
  // A machine whose row was not read may be the one, so nobody is said to be able: not of any, but a schedule's own that was read.
  const part = { queue: { fleetDegraded: "1 host row not read", registryReadInPart: true }, hostBudgets: [TWO.hostBudgets[0]] };
  assert.deepEqual([machinesFor({ ...LABEL, requires: ["gpu"] }, part).nobody, machinesFor({ ...LABEL, requires: ["gpu"] }, part).inPart], [false, true]);
  assert.equal(machinesFor({ type: "cron", worker: "build1", requires: ["gpu"] }, part).nobody, true);
  assert.equal(machinesFor({ type: "cron", worker: "build2", requires: ["gpu"] }, part).nobody, false);
  assert.equal(machinesFor(LABEL, TWO), null, "a trigger that asks for neither says nothing");
  assert.equal(machinesFor({ ...LABEL, requires: ["gpu"] }, {}), null, "nor where no machine was read");
});

test("the machines its jobs meet: one they are never sent to is left out, one that would refuse them on the shared queue is kept", () => {
  assert.deepEqual(triggerSandboxHosts({ ...LABEL, requires: ["gpu"] }, TWO).map((h) => h.name), ["build2"]);
  const loose = { hostBudgets: TWO.hostBudgets.map((h) => ({ ...h, routes: false })) };
  assert.deepEqual(triggerSandboxHosts({ ...LABEL, requires: ["gpu"] }, loose).map((h) => [h.name, h.lacksLabels ?? null]), [["build1", ["gpu"]], ["build2", null]]);
  assert.deepEqual(triggerSandboxHosts({ ...LABEL, requires: ["tpu"] }, TWO).map((h) => h.lacksLabels), [["tpu"], ["tpu"]], "nobody holds it: each would refuse it");
  assert.deepEqual(triggerSandboxHosts(LABEL, TWO).map((h) => Object.hasOwn(h, "lacksLabels")), [false, false]);
  // Of two that can, the one that keeps the sign-in to an MCP server its jobs name.
  const signed = { hostBudgets: [...TWO.hostBudgets, row("build3", ["b:local", "l:gpu"])].map((h) => ({ ...h, mcpSignIns: [{ server: "files", ownerHost: "build3", state: "connected" }] })) };
  const gpu = { ...LABEL, requires: ["gpu"] };
  assert.deepEqual([gpu, { ...gpu, mcp: ["files"] }].map((t) => triggerSandboxHosts(t, signed).map((h) => h.name)), [["build2", "build3"], ["build3"]]);
  // BY SHAPE, the two that need a file or a queue to be asked: a re-run, and what an event would meet.
  for (const [file, call] of [["job-actions.mjs", /routeForgeJob\(\{ hosts, needs, mcp: data\?\.mcp,/], ["applies-view.mjs", /hostsPlacedOn\(\{ [^\n]*mcp: run\.mcp, wishes: loginWishes\(/]]) assert.match(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), call, file);
  assert.deepEqual(labelsHeld(TWO), [{ label: "gpu", hosts: ["build2"] }, { label: "arch:amd64", hosts: ["build2"] }, { label: "arch:arm64", hosts: ["build1"] }], "a person's labels first");
});

test("a person sets and removes the labels in a form; one taken away is said as widening, and a label no machine could hold is refused", () => {
  const dir = tempDir("pd-1321-form-");
  const triggersPath = join(dir, "triggers.json");
  const entry = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build", requires: ["gpu", "arch:arm64"] } };
  writeFileSync(triggersPath, triggersFileText([entry], { triggers: [entry] }));
  const forms = createFileFormActions({ paths: { triggersPath, auditLogPath: join(dir, "audit.jsonl") }, now: () => NOW });
  const set = (value, role = "operator") => forms.preview("trigger-run-set", { index: 0, pageDigest: triggerEntryDigest(entry), key: "requires", value }, { surface: "console", role });
  const widens = (preview) => { assert.ok(Array.isArray(preview.summary), JSON.stringify(preview)); return preview.summary.filter((line) => line.startsWith("This widens")); };
  assert.deepEqual(widens(set(["arch:arm64"])), ["This widens what its jobs may do. Where it runs: new jobs may run on a machine without gpu."]);
  assert.deepEqual(widens(set(["gpu", "arch:arm64", "ssd"])), [], "one more label narrows");
  assert.match(widens(set([]))[0], /without gpu and arch:arm64/, "an empty box takes them all away");
  assert.match(set(["Not A Label"]).refusal ?? "", /run\.requires/);
  assert.match(set(["a", "b", "c", "d", "e"]).refusal ?? "", /run\.requires/);
  // On the page: the display row, the list's chip, and a re-run's preview.
  const shown = normalizeTriggerForDisplay(entry);
  assert.deepEqual(shown.requires, ["gpu", "arch:arm64"]);
  const list = triggerListOf({ snapshot: { readAt: NOW, triggers: { triggers: [{ index: 0, ...shown }] } }, now: NOW });
  assert.match(JSON.stringify(list), /"only on gpu, arch:arm64"/);
  assert.match(runFieldsLines({ flow: "build", model: null, models: null, maxCostUsd: null, requires: ["gpu"] }, "It runs as its trigger says now")[0], /; only on a machine labelled gpu/);
  assert.doesNotMatch(runFieldsLines({ flow: "build", model: null, models: null, maxCostUsd: null }, "It runs as its trigger says now")[0], /labelled/);
});

test("the automation's pages say which live machine can run its jobs, or that no live host can", async () => {
  const some = wordsOf(await HISTORY_DRAW["automation-history-labels.operator"]());
  assert.match(some, /mini2 can run its jobs, which ask for the label gpu; mini1 \(no gpu\)[^.]* cannot\./);
  const none = wordsOf(await HISTORY_DRAW["automation-history-labels-nobody.operator"]());
  assert.match(none, /No live host can run this Its jobs ask for the label arch:amd64, and none of mini1[^.]* has it\. A job is refused before it spends anything\./);
  assert.match(none, /would refuse its jobs as host-requirement-unmet/);
  assert.match(wordsOf(await AUTOMATION_DRAW["automation-labels-nobody.operator"]()), /arch:amd64: no live host can run this, since none holds it\. Refused before it spends anything/);
  assert.match(wordsOf(await AUTOMATION_DRAW["automation-new-labels.operator"]()), /Machine labels Its jobs run on any machine that runs its venue\.[^]* Held now: gpu \(mini2\), arch:arm64 \(mini1, mini2\)\./);
  const part = wordsOf(await HISTORY_DRAW["automation-history-labels-part.operator"]());
  assert.match(part, /Not known No live machine is known to run its jobs, which ask for the label arch:amd64; mini1[^.]* cannot; not every machine was read\./);
  assert.doesNotMatch(part, /No live host can run this/);
  assert.match(wordsOf(await AUTOMATION_DRAW["automation-labels-part.operator"]()), /arch:amd64; which machines hold it was not read/);
  assert.doesNotMatch(wordsOf(await HISTORY_DRAW["automation-history.operator"]()), /No live host can run this|can run its jobs, which ask/, "an automation that asks for neither says nothing new");
});

test("a run's record gives a model the needs it knows, and nothing else that stood there", () => {
  assert.deepEqual(modelRunRecord({ jobId: "gh-1", outcome: "completed", reason: "ok", needs: ["l:gpu", "b:podman", "x:odd", "free words"] }).needs, ["l:gpu", "b:podman"]);
  assert.deepEqual(modelRunRecord({ jobId: "gh-1", outcome: "policy", reason: "ok", lacks: ["l:gpu", "free words"] }).lacks, ["l:gpu"]);
  assert.equal(Object.hasOwn(modelRunRecord({ jobId: "gh-1", outcome: "completed", reason: "ok", needs: ["free words"] }), "needs"), false);
});

test("what a person wrote about a machine is on a person's page, escaped, and in no agent's page, read or tool", async () => {
  const said = "Mac mini in the hall";
  const descriptions = hostDescriptionsOf([{ name: "id", description: said }, { name: "build2", description: "two\nlines" }, { name: "build3" }]);
  assert.deepEqual(descriptions, { id: said }, "the worker's own rule again: one line, no control character");
  // A machine may be named as a field an agent reads, so the whole map is left out by its own key.
  assert.doesNotMatch(JSON.stringify(agentReadProjection({ hostBudgets: [row("id", ["l:gpu"])], hostDescriptions: { id: "hall" } })), /hall/);
  assert.doesNotMatch(JSON.stringify(hostsForAgent({ readAt: NOW, hostsReadAt: NOW, queue: {}, doctor: { hosts: [] }, ...TWO, hostBudgets: TWO.hostBudgets.map((h) => ({ ...h, description: said })), hostDescriptions: { build1: said } })), /Mac mini/);
  assert.equal(hostDescriptionOf({ role: "agent", data: { snapshot: { hostDescriptions: descriptions } } }, "id"), null);
  assert.equal(hostDescriptionOf({ role: "viewer", data: { snapshot: { hostDescriptions: descriptions } } }, "id"), said);
  const page = String(await FLEET_DRAW["host-labels.operator"]());
  assert.ok(page.includes("Mac mini in the hall, &lt;b&gt;not&lt;/b&gt; on the UPS"));
  assert.match(wordsOf(page), /Labels arch:arm64 gpu pi-dispatch [^]*Secret profiles prod : a job that asks for one comes here Wait profiles none/, "a venue and a label are not drawn as profiles");
});
