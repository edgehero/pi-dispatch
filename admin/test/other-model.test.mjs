import assert from "node:assert/strict";
import { creditFixture } from "./helpers/logins-fixture.mjs";
import { test } from "node:test";
import { MODELS_MAX, OTHER_MODEL_REFUSALS, otherModelOf, otherModelsFor, providersOnPlans } from "../src/other-model.mjs";
import { fableFull } from "./helpers/logins-goldens.mjs";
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
const ask = (page) => { const at = page.indexOf('<section id="p-wkc-done"'); assert.ok(at > 0, "the panel stands on the page"); return page.slice(at, page.indexOf("</section>", at)); };
const own = (page) => { const at = page.indexOf('<section id="p-wkc-ask"'); return at < 0 ? "" : page.slice(page.indexOf(">", at) + 1, page.indexOf("</section>", at)).trim(); };
/** The login's credit as it stands once a person put it right, after the worker wrote down why it waited. */
const creditOpen = (s) => ({ subscriptionAuth: { ...s.subscriptionAuth, connections: s.subscriptionAuth.connections.map((c) => (c.id === "claude-team" ? { ...c, credit: creditFixture(TASKS_NOW, { usedBy: "every", spent: 1_000_000, reserved: 0, left: 99_000_000 }) } : c)) } });
const SIGNED_OUT = Object.freeze({ why: "login-signed-out", resetAt: null, credit: undefined, giveUpAt: TASKS_NOW + 6 * 86_400_000 });

test("a task that waits for its plan says until when in its line of steps, with one sentence, and what another model is in its preview", async () => {
  const page = await waitsForLogin(), drawn = ask(page);
  assert.match(said(drawn), /it waits for a plan Build waits: until \d\d:\d\d UTC Test .* Goes on by itself at \d\d:\d\d UTC Claude, work is full until then\. Start it on another model Open Subscriptions Take it out of line/);
  assert.match(said(drawn), /While it waits It costs nothing, and keeps its place in line\. 2 other tasks wait for the same\./, "behind the ?");
  assert.equal(own(page), "", "no part of its own");
  assert.match(drawn, /data-action="start-other-model"[^]*name="model" value="openrouter\/qwen\/qwen3-coder"[^]*Start it on another model/);
  assert.doesNotMatch(drawn, /name="others"/, "one model is no choice");
  assert.match(drawn, /data-action="cancel-queued"/);
  assert.match(drawn, /href="\/settings\/connections\/subscriptions"[^>]*>(?:<svg[^]*?<\/svg>)?Open Subscriptions/);
  const more = ask(await waitsForLogin({}, { ran: ["a/one", "b/two"] }));
  assert.match(more, /name="others" value="openrouter\/a\/one,openrouter\/b\/two"/);
  assert.doesNotMatch(more, /<select/, "the list stands in the preview");
  // Nothing ran here on a key: no model is offered, and nothing is said of one.
  assert.doesNotMatch(ask(await waitsForLogin({}, { ran: [] })), /start-other-model|nother model/);
  // A login of that provider that no status tells of now, and machines that were not read: a plan might pay, so it is not offered.
  assert.match(ask(await waitsForLogin({}, { over: (s) => ({ hostBudgets: [{ ...s.hostBudgets?.[0], name: "mini1", caps: ["b:local"] }] }) })), /start-other-model/);
  assert.doesNotMatch(ask(await waitsForLogin({}, { over: (s) => ({ hostBudgets: [{ ...s.hostBudgets?.[0], name: "mini1", caps: ["b:local", "a:openrouter:team"] }] }) })), /start-other-model/);
  assert.doesNotMatch(ask(await waitsForLogin({}, { over: (s) => ({ queue: { ...s.queue, fleetDegraded: "timed out" } }) })), /start-other-model/);
  // A run held to its plan's credit waits for that.
  const credit = ask(await waitsForLogin({ payer: "credit", credit: "used-up" }));
  assert.doesNotMatch(credit, /start-other-model/);
  assert.match(said(credit), /it waits for its credit .* Goes on by itself at \d\d:\d\d UTC It waits for the included credit of Claude, work\. See its credit/);
  assert.doesNotMatch(said(credit), /work is full/, "the plan may have room");
  assert.match(said(credit), /While it waits [^]*The included credit is used up until its next cycle/, "why stands behind the ?");
  // Put right since the worker looked: it goes on by itself, and the worker's old word on the credit is not said beside that.
  const open = said(ask(await waitsForLogin({ payer: "credit", credit: "key-missing", resetAt: null, giveUpAt: TASKS_NOW + 5 * 86_400_000 }, { over: creditOpen })));
  assert.match(open, /for its credit .*Goes on by itself once there is room/);
  assert.doesNotMatch(open, /for its plan|is not stored|nobody puts it right|Put its credit right/);
  assert.match(said(ask(await waitsForLogin({ payer: "credit", credit: "provider-closed", resetAt: null }))), /It needs a person to go on It waits for the included credit of Claude, work\. The provider says the included credit is used up/);
  // With only Fable full on its login it waits for the credit too, and for no limit of the plan.
  const held = ask(await waitsForLogin({ connection: "claude-own", host: "mini2", payer: "credit", credit: "used-up" }, { logins: fableFull }));
  assert.doesNotMatch(held, /start-other-model/);
  assert.match(said(held), /It waits for the included credit of Claude, own\./); assert.doesNotMatch(said(held), /for its plan|is full|limit for Fable/, "its plan may have room, and it does not wait for that");
  // No end is known: nothing stands before "until then".
  assert.match(said(ask(await waitsForLogin({ resetAt: null }, { logins: (_s, { row }) => { Object.assign(row("claude-team"), { quota: null }); } }))), /Goes on by itself once there is room Claude, work is full now\./);
});

test("#1751: a task that waits for its plan says which limit is full, and has the button that helps where the plan's credit does not", async () => {
  const own = { trigger: 0, connection: "claude-own", host: "mini2" }, drawn = ask(await waitsForLogin(own, { logins: fableFull }));
  assert.match(said(drawn), /On Claude, own the limit for Fable is full until then\./);
  const button = (html, label, href) => assert.match(html, new RegExp(`href="${href}"[^>]*>(?:<svg[^]*?</svg>)?${label}`), label);
  button(drawn, "Let it use the credit", "/automation/triggers/1/edit#p-waec-spend");
  button(drawn, "Open Subscriptions", "/settings/connections/subscriptions");
  button(ask(await waitsForLogin({ trigger: 0, credit: "no-limit" })), "Give its next jobs a dollar limit", "/automation/triggers/1/edit#p-waec-spend");
  // The credit itself stands on Subscriptions: one button leads there, not two.
  const key = ask(await waitsForLogin({ trigger: 0, credit: "key-missing" }));
  const little = ask(await waitsForLogin({ trigger: 0, credit: "too-little-left" }));
  button(little, "Lower its next jobs&#39; limit", "/automation/triggers/1/edit#p-waec-spend"); button(little, "See its credit", "/settings/connections/subscriptions#p-wlgc-credit"); assert.doesNotMatch(little, /Open Subscriptions/);
  button(key, "Put its credit right", "/settings/connections/subscriptions#p-wlgc-credit");
  assert.doesNotMatch(key, /Open Subscriptions/);
  const viewer = ask(await waitsForLogin(own, { role: "viewer", logins: fableFull }));
  assert.doesNotMatch(viewer, /p-waec-spend|p-wlgc-credit/, "who may not change it gets no button for it");
  // An agent is not told who pays, so it is told no more than that it waits for a login.
  for (const over of [{ payer: "credit", credit: "used-up", resetAt: null }, {}, { why: "subscription-reserve" }]) {
    const agent = said(ask(await waitsForLogin(over, { role: "agent" })));
    assert.match(agent, /it waits for its login .*It waits for its login\./); assert.doesNotMatch(agent, /is full|its plan|a plan|credit|work marked/i);
  }
});

test("a plan that stays full names its login and why its credit does not help, and does not say that it goes on by itself", async () => {
  const since = TASKS_NOW - 7 * 3_600_000;
  const full = (s) => ({ subscriptionAuth: { ...s.subscriptionAuth, connections: s.subscriptionAuth.connections.map((c) => (c.id === "claude-team" ? { ...c, quota: { ...c.quota, state: "exhausted", until: null, trialAvailable: false, trialClaimedAt: null, exhaustedSince: since } } : c)) } });
  for (const [credit, why] of [["not-marked", /The included credit is for automations that are marked for it, and this is none\./], [undefined, /Its page says what is wrong\./]]) {
    const drawn = said(ask(await waitsForLogin({ resetAt: null, credit }, { over: full })));
    assert.match(drawn, /It needs a person to go on Claude, work is full now\./);
    assert.match(drawn, why);
    assert.doesNotMatch(drawn, /Goes on by itself/);
  }
});

test("a task that waits for a sign-in says what goes on with it, and when it ends behind the ?", async () => {
  const drawn = ask(await waitsForLogin(SIGNED_OUT));
  assert.match(said(drawn), /it waits for a sign-in Build waits: for a sign-in Test .* Claude, work is signed out Sign in, and this and 2 other tasks go on\. Sign in again/);
  // The ones that wait for room on the same login do not go on with a sign-in.
  const room = (s) => ({ waiting: { ...s.waiting, rows: s.waiting.rows.map((r) => (r.jobId === "gh-lw163" ? r : { ...r, why: "subscription-quota" })) } });
  assert.match(said(ask(await waitsForLogin(SIGNED_OUT, { over: room }))), /Sign in, and it goes on\./);
  assert.match(said(drawn), /If nobody puts it right, it ends on 14 Oct \d\d:\d\d UTC, and says so\./);
  assert.match(drawn, /href="\/settings\/connections\/subscriptions"[^>]*>(?:<svg[^]*?<\/svg>)?Sign in again/, "the page where a login is signed in");
});

test("since when a login is signed out is said where its machine says it", async () => {
  const since = TASKS_NOW - 40 * 60_000;
  const drawn = ask(await waitsForLogin(SIGNED_OUT, { over: (s) => ({ subscriptionAuth: { ...s.subscriptionAuth, connections: s.subscriptionAuth.connections.map((c) => (c.id === "claude-team" ? { ...c, outSince: since } : c)) } }) }));
  assert.match(said(drawn), /Claude, work has been signed out since \d\d:\d\d UTC/);
});

test("the wait is told once: one headline, one sentence and each button once", async () => {
  for (const over of [{}, SIGNED_OUT]) {
    const page = await waitsForLogin(over), drawn = ask(page);
    assert.equal(drawn.match(/class="pg-say"/g).length, 1);
    assert.doesNotMatch(drawn, /class="tc-why"|What you can do/);
    assert.equal(drawn.match(/data-action="cancel-queued"/g).length, 1);
    assert.equal(drawn.match(/aria-current="step"/g).length, 1);
  }
});

test("a viewer reads the wait by the login's id, with no button and no word of another model", async () => {
  for (const over of [{}, SIGNED_OUT]) {
    const drawn = ask(await waitsForLogin(over, { role: "viewer" }));
    assert.match(said(drawn), /claude-team/);
    assert.doesNotMatch(drawn, /data-action|Claude, work|nother model|Sign in again/);
  }
});

test("the preview has the models to pick from, each planned anew, and none that a plan pays", async () => {
  const planned = [];
  const [action] = makeOtherModelActions({ jobIdOf: (b) => b.jobId, text: (b, key) => b[key], funnelResult: (r) => r, reserveInputsLive: async () => ({}) });
  const auth = { state: "ready", partial: false, connections: [{ provider: "anthropic" }] };
  const rm = { readHosts: async () => ({ hosts: [] }), estimateReserve: () => ({ unknown: true }), planOtherModel: async ({ ref }) => (planned.push(ref), { plan: { queue: "pi-jobs", digest: "d", target: "acme/web#12", data: { kind: "github" } } }) };
  const look = (body) => action.preview({ jobId: "gh-1", ...body }, { a: { readSubscriptionStatus: async () => auth, env: {}, paths: {}, rm } });
  const got = await look({ model: "b/two", others: "a/one,b/two,anthropic/claude-x,nonsense" });
  assert.deepEqual(got.choices, { name: "model", title: "Which model", picked: "b/two", rows: [{ value: "a/one", label: "one", small: "paid with the key of a" }, { value: "b/two", label: "two", small: "paid with the key of b" }] });
  assert.equal((await look({ model: "b/two" })).choices, null);
  assert.deepEqual(planned, ["a/one", "b/two", "anthropic/claude-x", "b/two"], "each that is offered is judged for this job");
  // The page knows the automation's models and not what this job may use: one it may not is in no list, and the next stands in the place of a first that may not.
  const only = (...ok) => { rm.planOtherModel = async ({ ref }) => (ok.includes(ref) ? { plan: { queue: "pi-jobs", digest: "d", target: "acme/web#12", data: { kind: "github" } } } : { refusal: "its automation does not allow that model. Nothing was changed", status: 409 }); };
  only("b/two");
  const next = await look({ model: "a/one", others: "a/one,b/two" });
  assert.deepEqual([next.payload.model, next.choices], ["b/two", null]);
  assert.match(next.summary[0], /on b\/two, this one time/, "and the preview names it");
  only("b/two", "c/three");
  assert.deepEqual((await look({ model: "a/one", others: "a/one,b/two,c/three" })).choices.rows.map((r) => r.value), ["b/two", "c/three"]);
  only();
  assert.match((await look({ model: "a/one", others: "a/one,b/two" })).refusal, /does not allow that model/);
  // As many as a page may offer are looked at, not the first few.
  const many = Array.from({ length: MODELS_MAX }, (_, i) => `p/m${i}`);
  only(many.at(-1));
  assert.equal((await look({ model: many[0], others: many.join(",") })).payload.model, many.at(-1));
  // Not read is not refused: no other model stands in for one that nobody knows of.
  const judged = rm.planOtherModel;
  rm.planOtherModel = async (req) => (req.ref === "a/one" ? { unreachable: "timed out" } : judged({ ...req, ref: many.at(-1) }));
  for (const model of ["a/one", "b/two"]) {
    const got = await look({ model, others: "a/one,b/two" });
    assert.deepEqual([got.status, got.payload], [503, undefined], model);
    assert.match(got.refusal, /could not be read/);
  }
  let asked = 0;
  rm.planOtherModel = async () => (asked += 1, { unreachable: "timed out" });
  assert.equal((await look({ model: many[0], others: many.join(",") })).status, 503);
  assert.equal(asked, 8, "and it is not waited for again");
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
