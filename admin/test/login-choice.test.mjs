import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { STARTER_RESIDENT_FIELDS, STARTER_TRIGGER_RUN_FIELDS } from "@edgehero/pi-dispatch/starter-format";
import { LOGIN_MOVES_REASON, evaluateAgentAction } from "../src/action-policy.mjs";
import { RESIDENT_ENTRY_FIELDS, RESIDENT_PERSON_ONLY_FIELDS } from "../src/resident-plans.mjs";
import { readTriggers, writeProjects, writeTriggers } from "../src/read-model.mjs";
import { notionalBoundProviders } from "../src/subscription-auth-view.mjs";
import { rerunRefusalOf } from "../src/job-actions.mjs";
import { planTriggerLogin } from "../src/login-plans.mjs";
import { PERSON_GRANT_KEYS } from "../src/trigger-environment-plans.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { modelRunRecord } from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1605, REQ-WORK-LOGINS: every door but a person's, and every rewrite of a file that holds a choice.

const LOGINS = { openai: "chatgpt-two", anthropic: "claude-one" };
function deployment() {
  const dir = tempDir("pd-1605-doors-");
  const paths = { triggersPath: join(dir, "triggers.json"), settingsFile: join(dir, "settings.json"), pauseWindowsPath: join(dir, "p.json"), scopedLimitsPath: join(dir, "l.json"), projectsFile: join(dir, "projects.json"), envelopeFile: null, logsDir: join(dir, "logs"), valkeyUrl: "not-a-url" };
  writeFileSync(paths.projectsFile, JSON.stringify({ version: 5, projects: [{ id: "shop", members: ["github:acme/shop"], logins: LOGINS }, { id: "tools", members: ["github:acme/tools"] }] }));
  writeFileSync(paths.triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix", logins: LOGINS } }] }));
  const read = (path) => JSON.parse(readFileSync(path, "utf8"));
  return { paths, projects: () => read(paths.projectsFile), triggers: () => read(paths.triggersPath) };
}

test("every write of the projects file keeps a project's logins, at the version that has an older reader refuse it", () => {
  const { paths, projects } = deployment();
  const steps = [
    () => plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }),
    () => plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/tools", "github:acme/web"] }, paths, env: {} }),
    () => plans.planProjectAdd({ params: { id: "docs", members: ["github:acme/docs"] }, paths, env: {} }),
    () => plans.planRoadmapSettings({ params: { id: "shop", mode: "advise" }, paths, env: {} }),
    () => plans.planProjectFollowUps({ params: { id: "shop", on: false }, paths, env: {} }),
    () => plans.planProjectDelete({ id: "tools", paths, env: {} }),
  ];
  for (const [at, step] of steps.entries()) {
    const made = step();
    assert.ok(made.plan, `${at}: ${made.refusal}`);
    assert.ok(writeProjects({ ...made.plan.writeArgs, expect: null }).ok);
    assert.deepEqual(projects().projects.find((p) => p.id === "shop").logins, { anthropic: "claude-one", openai: "chatgpt-two" }, `step ${at}`);
    assert.equal(projects().version, 5);
  }
});

test("an edit of an automation keeps its logins, and no tool sets them, at any depth or by a near name", () => {
  const { paths, triggers } = deployment();
  const made = plans.planTriggerEdit({ params: { index: 0, flow: "other" }, paths, env: {} });
  assert.ok(made.plan, made.refusal);
  assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: made.plan.mutate }).ok);
  assert.deepEqual([triggers().triggers[0].run.flow, triggers().triggers[0].run.logins, triggers().version], ["other", LOGINS, 24]);
  for (const bad of [{ logins: LOGINS }, { login: LOGINS }, { run: { logins: LOGINS } }, { a: [{ logIns: {} }] }]) {
    for (const plan of [plans.planTriggerEdit({ params: { index: 0, flow: "x", ...bad }, paths, env: {} }), plans.planTriggerAdd({ params: { type: "label", labels: ["x"], flow: "x", ...bad }, paths, env: {} })]) assert.match(plan.refusal ?? "", /cannot set logins/, JSON.stringify(bad));
  }
});

test("a job size and a login on one automation: an edit of either keeps the other, at version 24 (#1610)", () => {
  const { paths, triggers } = deployment();
  const write = (made) => { assert.ok(made.plan, made.refusal); assert.ok(writeTriggers({ triggersPath: paths.triggersPath, mutate: made.plan.mutate }).ok); return triggers(); };
  const run = () => triggers().triggers[0].run;
  assert.equal(write(plans.planTriggerEdit({ params: { index: 0, memory: "2g", cpus: "1.5" }, paths, env: {} })).version, 24);
  assert.deepEqual([run().memory, run().cpus, run().logins], ["2g", 1.5, LOGINS]);
  write(planTriggerLogin({ params: { index: 0, provider: "openai", login: "chatgpt-one" }, paths }));
  assert.deepEqual([run().memory, run().cpus, run().logins], ["2g", 1.5, { anthropic: "claude-one", openai: "chatgpt-one" }]);
  for (const provider of ["openai", "anthropic"]) write(planTriggerLogin({ params: { index: 0, provider, login: null }, paths }));
  assert.deepEqual([run().memory, run().logins, triggers().version], ["2g", undefined, 24], "a size alone needs 24 too");
  assert.ok(PERSON_GRANT_KEYS.includes("logins"), "a pasted automation says both");
});

test("a change of the members of a project that chose logins is a person's, and says whose plan pays then", () => {
  const { paths } = deployment();
  const cases = [
    ["project-edit", plans.planProjectEdit({ params: { id: "shop", members: ["github:acme/shop", "github:acme/web"] }, paths, env: {} }), /github:acme\/web run on shop's logins: chatgpt-two for openai, claude-one for anthropic\./],
    ["project-edit", plans.planProjectEdit({ params: { id: "shop", members: ["github:acme/web"] }, paths, env: {} }), /github:acme\/shop no longer run on shop's logins/],
    ["project-delete", plans.planProjectDelete({ id: "shop", paths, env: {} }), /github:acme\/shop no longer run on shop's logins/],
  ];
  for (const [name, { plan }, words] of cases) {
    assert.match(plan.message, words);
    assert.deepEqual([evaluateAgentAction(name, { plan }).mode, evaluateAgentAction(name, { plan }).reason], ["person", LOGIN_MOVES_REASON]);
  }
  const renamed = plans.planProjectEdit({ params: { id: "shop", name: "Shop" }, paths, env: {} }).plan;
  assert.equal(renamed.loginMoves, undefined, "a name moves nobody's plan");
  assert.equal(plans.planProjectEdit({ params: { id: "tools", members: ["github:acme/web"] }, paths, env: {} }).plan.loginMoves, undefined, "nor does a project that chose none");
});

test("a pasted automation says them as a person's grant, a resident's are a person's field, and a starter has no such field", () => {
  assert.ok(PERSON_GRANT_KEYS.includes("logins"));
  assert.ok(RESIDENT_ENTRY_FIELDS.includes("logins") && RESIDENT_PERSON_ONLY_FIELDS.includes("logins"));
  for (const fields of [STARTER_TRIGGER_RUN_FIELDS, STARTER_RESIDENT_FIELDS]) assert.equal(fields.includes("logins"), false);
});

test("a provider's calls are said to count under no cap only where none of its logins may bill extra", () => {
  const row = (id, active, paid) => ({ extraUsageCreditMicros: paid ? 5_000_000 : null, id, provider: "anthropic", adapter: "pi-anthropic-oauth@0.3.11", active, ownerHost: "mini1", state: "connected", compatibility: "verified", quota: { state: "available", observedAt: 1_000, fresh: true, windows: [] } });
  const of = (rows, more) => [...notionalBoundProviders({ state: "ready", partial: false, connections: rows }, { now: 1_000, ...more })];
  assert.deepEqual(of([row("a", true, false), row("b", false, false)]), ["anthropic"]);
  assert.deepEqual(of([row("a", true, false), row("b", false, true)]), [], "a job may be on b");
  assert.deepEqual(of([row("a", false, false)]), [], "no default: a job that chose nothing is on a key");
  assert.deepEqual(of([row("a", true, true), row("b", false, false)], { any: true }), ["anthropic"], "for a reader that must not promise a cap counts");
});

test("a model and an agent read the ids a run and a project have, and nothing that is not one", () => {
  const logins = [{ provider: "openai", id: "chatgpt-two", why: "project" }];
  const record = { jobId: "gh-1", outcome: "completed", logins: [{ ...logins[0], name: "Someone's own plan" }] };
  assert.deepEqual([modelRunRecord(record).logins, agentReadProjection({ run: record }).run.logins], [logins, logins]);
  assert.deepEqual(agentReadProjection({ projects: [{ id: "shop", logins: LOGINS }] }).projects[0].logins, { anthropic: "claude-one", openai: "chatgpt-two" });
  for (const bad of [[{ ...logins[0], id: "<b>" }], "x", { openai: "a b" }, { other: "x" }]) {
    assert.equal(modelRunRecord({ ...record, logins: bad }).logins, undefined);
    assert.equal(agentReadProjection({ run: { logins: bad } }).run.logins, undefined);
  }
});

test("the trigger read says which logins an automation chose, and nothing for one that is not a choice", () => {
  const { paths } = deployment();
  const row = readTriggers({ triggersPath: paths.triggersPath }).triggers[0];
  assert.deepEqual(row.logins, { anthropic: "claude-one", openai: "chatgpt-two" });
  writeFileSync(paths.triggersPath, JSON.stringify({ version: 24, triggers: [{ on: { type: "label", any: ["bug"] }, run: { kind: "github", flow: "fix" } }] }));
  assert.equal(Object.hasOwn(readTriggers({ triggersPath: paths.triggersPath }).triggers[0], "logins"), false);
});

test("a folder run whose login was chosen for the work it came from is not started again without that choice", () => {
  const record = { jobId: "local-1", kind: "local", endedAt: "2026-12-24T09:00:00Z" };
  const now = Date.parse("2026-12-24T10:00:00Z");
  const data = { kind: "local", folder: "/work/shop", flow: "tidy", task: "tidy up" };
  assert.equal(rerunRefusalOf(record, now, data), null);
  assert.match(rerunRefusalOf(record, now, { ...data, parentJobId: "gh-1", loginsAsked: { openai: "chatgpt-two" } }), /ran on a login that was chosen for the work it came from[\s\S]*start it again where it began/);
  assert.equal(rerunRefusalOf({ ...record, jobId: "repeat:nightly:1" }, now, { ...data, loginsAsked: { openai: "chatgpt-two" } }), null, "a schedule is fired from its automation, which says it");
});
