import assert from "node:assert/strict";
import { test } from "node:test";
import { OTHER_MODEL_REFUSALS, otherModelOf, otherModelsFor, providersOnPlans } from "../src/other-model.mjs";
import { waitsForLogin } from "./helpers/task-page-goldens.mjs";
import { makeOtherModelActions } from "../src/console/other-model-actions.mjs";
import { TASKS_NOW } from "./helpers/task-goldens.mjs";

// Issue #1734: a task that waits for a plan or a sign-in may start on another model, this one time (REQ-LOGIN-WAIT-IS-SAID).

const QWEN = "openrouter/qwen/qwen3-coder";
const onPlans = ["anthropic", "openai"];

test("another model changes which model the job runs on, and nothing else of it", () => {
  const job = { kind: "github", repo: "acme/web", title: "T", maxCostUsd: "2.00", maxTurns: 40, secrets: { A: "op://x" }, loginsAsked: { anthropic: "claude-team" } };
  const choice = { provider: "anthropic", model: "claude-sonnet-5-5", fallbackModels: ["anthropic/a"], modelSelection: { strategy: "random", pool: "strong" }, modelPool: { name: "strong" } };
  assert.deepEqual(otherModelOf({ ...job, ...choice }, QWEN, { onPlans }), { data: { ...job, provider: "openrouter", model: "qwen/qwen3-coder" } });
});

test("a model outside its automation's list, on a plan too, or for work bound to its first model is refused", () => {
  for (const [data, ref, refusal, more] of [
    [{}, "qwen", "model"], [{}, null, "model"], [{}, "anthropic/claude-haiku-5-5", "plan"],
    [{ models: ["anthropic/a", "openrouter/other"] }, QWEN, "ceiling"], [{}, QWEN, "ceiling", { allowed: ["anthropic/a"] }],
    [{ auxiliaryModels: ["openai/small"] }, QWEN, "helpers"],
    ...["recoveryOf", "parkedReply", "approvalRequestId", "command", "council", "mergeReview", "answerDraft"].map((key) => [{ [key]: "x" }, QWEN, "bound"]),
  ]) {
    assert.deepEqual(otherModelOf(data, ref, { onPlans, ...more }), { refusal }, JSON.stringify([data, ref]));
    assert.match(OTHER_MODEL_REFUSALS[refusal], /othing was changed/);
  }
  // The job's own list counts before the deployment's, as a pickup has it.
  assert.ok(otherModelOf({ models: [QWEN] }, QWEN, { onPlans, allowed: ["anthropic/a"] }).data);
});

test("the page offers what ran here to its end, newest first, and never a model that a plan pays", () => {
  const ran = (provider, model, hour, exitCode = 0) => ({ provider, model, exitCode, endedAt: `2026-12-01T0${hour}:00:00.000Z` });
  const auth = { connections: [{ provider: "anthropic" }, { provider: null }] };
  const runs = [ran("openrouter", "a/one", 1), ran("openrouter", "b/two", 3), ran("openrouter", "a/one", 2), ran("openrouter", "c/failed", 4, 1), ran("anthropic", "claude-x", 5), { provider: "openrouter", exitCode: 0 }];
  assert.deepEqual(providersOnPlans(auth, []), ["anthropic"]);
  assert.deepEqual(otherModelsFor({ runs, hosts: [], auth }), ["openrouter/b/two", "openrouter/a/one"]);
  assert.deepEqual(otherModelsFor({ runs, hosts: [], auth, trigger: { models: ["anthropic/claude-x", "openrouter/a/one"] } }), ["openrouter/a/one"]);
  assert.deepEqual(otherModelsFor({ runs, hosts: [], auth, trigger: { auxiliaryModels: ["anthropic/claude-x"] } }), [], "its helpers would wait again");
  assert.deepEqual(otherModelsFor(), []);
});

const said = (html) => String(html).replace(/<svg[^]*?<\/svg>/g, "").replace(/<option[^]*?<\/option>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1");
const ask = (page) => { const at = page.indexOf('<section id="p-wkc-ask"'); assert.ok(at > 0, "the panel stands on the page"); return page.slice(at, page.indexOf("</section>", at)); };

test("a task that waits for its plan says until when, what waits with it, and what another model is", async () => {
  const drawn = ask(await waitsForLogin());
  assert.match(said(drawn), /It waits for its plan.*It goes on by itself from \d\d:\d\d UTC In about 1 hour\. Claude, work is full until then\..*Waiting costs nothing, and its place in line stays\. 2 other tasks wait for the same\./);
  assert.match(drawn, /data-action="start-other-model"[^]*name="model" value="openrouter\/qwen\/qwen3-coder"[^]*Start it on qwen\/qwen3-coder/);
  assert.match(drawn, /data-action="cancel-queued"/);
  assert.match(drawn, /href="\/settings\/connections\/subscriptions"[^>]*>(?:<svg[^]*?<\/svg>)?Open Subscriptions/);
  const more = ask(await waitsForLogin({}, { ran: ["a/one", "b/two"] }));
  assert.match(more, /<select[^>]*name="model"[^]*a\/one[^]*b\/two[^]*Start it on this model/);
  // Nothing ran here on a key: no model is offered, and nothing is said of one.
  assert.doesNotMatch(ask(await waitsForLogin({}, { ran: [] })), /start-other-model|Another model/);
  // A login of that provider that no status tells of now, and machines that were not read: a plan might pay, so it is not offered.
  assert.match(ask(await waitsForLogin({}, { over: (s) => ({ hostBudgets: [{ ...s.hostBudgets?.[0], name: "mini1", caps: ["b:local"] }] }) })), /start-other-model/);
  assert.doesNotMatch(ask(await waitsForLogin({}, { over: (s) => ({ hostBudgets: [{ ...s.hostBudgets?.[0], name: "mini1", caps: ["b:local", "a:openrouter:team"] }] }) })), /start-other-model/);
  assert.doesNotMatch(ask(await waitsForLogin({}, { over: (s) => ({ queue: { ...s.queue, fleetDegraded: "timed out" } }) })), /start-other-model/);
  // A run held to its plan's credit waits for that.
  assert.doesNotMatch(await waitsForLogin({ payer: "credit", credit: "used-up" }), /start-other-model/);
});

test("a task that waits for a sign-in says when it ends, and that it goes on once somebody signed in", async () => {
  const wait = { why: "login-signed-out", resetAt: null, credit: undefined, giveUpAt: TASKS_NOW + 6 * 86_400_000 };
  assert.match(said(ask(await waitsForLogin(wait))), /It waits for a sign-in.*Claude, work is signed out It goes on by itself once somebody signed in, and waits for that until 14 Oct \d\d:\d\d UTC\. Waiting costs nothing\. 2 other tasks wait for the same\..*Sign in again/);
  assert.match(ask(await waitsForLogin(wait)), /href="\/settings\/connections\/subscriptions"[^>]*>(?:<svg[^]*?<\/svg>)?Sign in again/, "the page where a login is signed in");
});

test("the wait is told once: the steps under it say it in a line, with no reason and no button again", async () => {
  for (const over of [{}, { why: "login-signed-out", resetAt: null, credit: undefined, giveUpAt: TASKS_NOW + 6 * 86_400_000 }]) {
    const page = await waitsForLogin(over), steps = /<section id="p-wt-done"[^]*?<\/section>/.exec(page)?.[0] ?? page.slice(page.indexOf('class="tc-why"'), page.indexOf("What happened"));
    assert.match(steps, /class="tc-why"><b>[^]*Waits for/);
    assert.doesNotMatch(steps, /What you can do|cancel-queued/);
    assert.match(page.slice(page.indexOf("Waiting costs nothing"), page.indexOf('class="tc-why"')), /data-action="cancel-queued"/, "its own panel has the button");
  }
});

test("a viewer reads the wait by the login's id, with no button and no word of another model", async () => {
  for (const over of [{}, { why: "login-signed-out", resetAt: null, credit: undefined }]) {
    const drawn = ask(await waitsForLogin(over, { role: "viewer" }));
    assert.match(said(drawn), /claude-team/);
    assert.doesNotMatch(drawn, /data-action|Claude, work|Another model|Sign in again/);
  }
});

test("logins that could not all be read are never none: no model is offered, and none is started", async () => {
  const runs = [{ exitCode: 0, provider: "anthropic", model: "claude-haiku-5-5", endedAt: "2026-10-08T10:00:00Z" }];
  assert.deepEqual(otherModelsFor({ runs, hosts: [], auth: { state: "ready", partial: false, connections: [] } }), ["anthropic/claude-haiku-5-5"]);
  // A machine without a file of logins publishes nothing: that is no fault, and says that no plan pays there.
  assert.deepEqual(otherModelsFor({ runs, hosts: [], auth: { state: "partial", partial: true, missing: false, silent: true, connections: [{ provider: "openai" }] } }), ["anthropic/claude-haiku-5-5"]);
  for (const auth of [null, { state: "partial", partial: true, missing: true, connections: [] }, { state: "unknown", partial: false, connections: [] }, { state: "unavailable", connections: [] }]) {
    assert.equal(providersOnPlans(auth, []), null);
    assert.deepEqual(otherModelsFor({ runs, hosts: [], auth }), [], JSON.stringify(auth));
    const [action] = makeOtherModelActions({ jobIdOf: (b) => b.jobId, text: (b, key) => b[key], funnelResult: (r) => r, reserveInputsLive: async () => ({}) });
    const got = await action.preview({ jobId: "gh-1", model: "anthropic/claude-haiku-5-5" }, { a: { readSubscriptionStatus: async () => auth, env: {}, paths: {}, rm: { readHosts: async () => ({ hosts: [] }), planOtherModel: () => assert.fail("nothing is planned") } } });
    assert.match(got.refusal, /The logins of your plans could not be read, so what this would cost is not known\. Nothing was changed/);
  }
});

test("a login that a machine keeps and could not report just now is on a plan too, and machines that were not read are never none", async () => {
  const runs = [{ exitCode: 0, provider: "anthropic", model: "claude-haiku-5-5", endedAt: "2026-10-08T10:00:00Z" }];
  const auth = { state: "partial", partial: true, missing: false, silent: true, connections: [{ provider: "openai" }] };
  for (const caps of ["b:local,a:anthropic:claude-team", ["b:local", "a:anthropic:claude-team"]]) {
    assert.deepEqual(providersOnPlans(auth, [{ name: "mini1", caps }]), ["openai", "anthropic"]);
    assert.deepEqual(otherModelsFor({ runs, auth, hosts: [{ name: "mini1", caps }] }), []);
  }
  assert.deepEqual(otherModelsFor({ runs, auth, hosts: [{ name: "mini1", caps: ["b:local"] }] }), ["anthropic/claude-haiku-5-5"]);
  assert.deepEqual(otherModelsFor({ runs, auth, hosts: null }), []);
  const [action] = makeOtherModelActions({ jobIdOf: (b) => b.jobId, text: (b, key) => b[key], funnelResult: (r) => r, reserveInputsLive: async () => ({}) });
  const seen = [];
  const asked = async (hosts) => action.preview({ jobId: "gh-1", model: "anthropic/claude-haiku-5-5" }, { a: { readSubscriptionStatus: async () => auth, env: {}, paths: {}, rm: { readHosts: async () => hosts, planOtherModel: async ({ onPlans }) => (seen.push(onPlans), { refusal: "seen" }) } } });
  assert.equal((await asked({ hosts: [{ name: "mini1", caps: "a:anthropic:claude-team" }] })).refusal, "seen");
  assert.deepEqual(seen, [["openai", "anthropic"]]);
  for (const hosts of [{ unreachable: "timed out" }, { hosts: [], incomplete: "1 of 2 not read" }, null]) assert.match((await asked(hosts)).refusal, /could not be read/);
  assert.equal(seen.length, 1);
});
