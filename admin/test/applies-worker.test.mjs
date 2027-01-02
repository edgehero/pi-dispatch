import assert from "node:assert/strict";
import { test } from "node:test";
import { PICKUP_BOUNDS } from "@edgehero/pi-dispatch/pickup-bounds";
import { HOUR, NOW, deployment } from "./helpers/applies-world.mjs";

// Issue #1325 (REQ-WHAT-APPLIES): what the console says of a job, held to what the worker does with it. Each case is ONE
// state of a deployment, handed to the running pickup and to the view (helpers/applies-world.mjs), and the view may never say
// `clear` of a job the worker stops. A pool is run once for every order it can draw in: where those end apart, the view says
// what it depends on. The first version of the view judged plans, lists, roles and pools by rules of its own, and said
// "nothing would hold it or refuse it" in twelve of these states.

const L = (run = {}, on = {}) => ({ on: { type: "label", any: ["pi:x"], ...on }, run: { kind: "github", flow: "fix", maxCostUsd: "2.00", ...run } });
const PLAN = "anthropic/claude-sonnet-5-5", KEY = "openrouter/z-ai/glm-5", OTHER = "openrouter/qwen/qwen3-coder", AUX = "openrouter/z-ai/glm-4.6";
const on = (ref) => ({ provider: ref.slice(0, ref.indexOf("/")), model: ref.slice(ref.indexOf("/") + 1) });
const pool = (candidates, more = {}) => L({ models: candidates, modelSelection: { strategy: "random", candidates }, ...more });
const FULL = { deployment: { day: 25_000_000 } };
const window = (ref) => ({ scope: `model:${ref}`, dayUsd: "5.00" });
const used = (ref, micros = 5_000_000) => ({ [`model:${ref}`]: { day: micros } });
const SMALL = { PI_HOST_MEMORY_BUDGET: "16g", PI_HOST_CPU_BUDGET: "8" };
const BIG = { scope: "project:web", memory: "64g", cpus: "2" };
const SERVED = L({ ...on(KEY), secretsProfile: "vault", secrets: { TOKEN: "op://vault/ci/token" } });
// A job that runs and a larger one that waits for the room it leaves, both of no project.
const FULL_HOUSE = [1, 2].map((n) => ({ id: `gh-8${n}`, project: null, memMiB: 8192, cpuCenti: 200 }));
const NIGHTLY = { on: { type: "cron", id: "sweep", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "sweep", task: "Sweep", worker: "mini1", maxCostUsd: "2.00", ...on(KEY) } };
// Issue #1626: the same schedule, on days its health target is met, off or not known.
const WATCHED = { ...NIGHTLY, run: { ...NIGHTLY.run, onlyWhenOff: { source: "web-health", target: "main-green" } } };
const TARGETS = { "web-health": { project: "web", health: { intervalMinutes: 60, targets: [{ id: "main-green", measure: "ci-red-hours", repo: "github:acme/web", max: 24 }] } } };
const BUSY = { id: "gh-91", project: null, memMiB: 8192, cpuCenti: 200 }, WAITS = { id: "gh-92", project: null, memMiB: 12_288, cpuCenti: 200 };
const HELPED = (own = {}) => L({ ...on(KEY), models: [KEY, PLAN], auxiliaryModels: [PLAN], maxCostUsd: "2.00", ...own });
const ROLES = (worker) => ({ default: { worker } });

/**
 * What the worker does and why (`runs`, `holds` or `refuses`, with its own reason), or each of the ways it can end and what
 * that turns on: `["model"]` or `["machine"]`, which the view depends on, or a fact it could not read (`usage`, `room`), with
 * `truths` what the console cannot see and may be either way (what the provider answers when a plan's use is read again,
 * which of two machines has the schedule off in its file). A last word beside `runs` is such a fact too.
 */
const CASES = {
  "a key model with room": [{ triggers: L(on(KEY)) }, "runs"],
  "a key model, everyone's dollars spent": [{ triggers: L(on(KEY)), spent: FULL }, "refuses", "dollar-cap"],
  "a key model nobody holds a key for": [{ triggers: L(on(KEY)), keys: [] }, "refuses", "provider-unconfigured"],
  "a model no catalog knows": [{ triggers: L({ provider: "openrouter", model: "no-such-model" }) }, "refuses", "model-unknown"],
  "a model that is not on its list": [{ triggers: L({ models: [KEY] }) }, "refuses", "model-not-allowed"],
  "a plan model, everyone's dollars spent": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: {}, spent: FULL }, "runs"],
  "a plan model with no list of models": [{ triggers: L(on(PLAN)), plan: {} }, "refuses", "auth-route-unbounded"],
  "a plan model whose plan is used up": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { used: 100 } }, "holds", "subscription-quota"],
  "a plan model whose plan must be signed in to": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { state: "reauth-required" } }, "holds", "login-signed-out"],
  "a plan model whose sign-in's renewal is uncertain": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { state: "refresh-uncertain" } }, "holds", "login-signed-out"],
  "a plan model over what the deployment keeps back": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { used: 90, reserve: 80 } }, "holds", "subscription-reserve"],
  "the same, on a rule that may use it": [{ triggers: L({ ...on(PLAN), models: [PLAN], quotaReserve: true }), plan: { used: 90, reserve: 80 } }, "runs"],
  // Issue #1847: a helper of a key model whose plan has no room, for a job that needs it and for one that may go without.
  "a helper whose plan is used up": [{ triggers: HELPED(), plan: { used: 100 } }, "holds", "subscription-quota"],
  "the same, on a machine that goes without it": [{ triggers: HELPED(), env: { PI_OPTIONAL_MODELS: PLAN }, plan: { used: 100 } }, "runs"],
  "the same, on a rule that goes without it": [{ triggers: HELPED({ optionalModels: [PLAN] }), plan: { used: 100 } }, "runs"],
  "the same machine, on a rule that needs every helper": [{ triggers: HELPED({ optionalModels: [] }), env: { PI_OPTIONAL_MODELS: PLAN }, plan: { used: 100 } }, "holds", "subscription-quota"],
  "a helper it may go without, signed out": [{ triggers: HELPED({ optionalModels: [PLAN] }), plan: { state: "reauth-required" } }, "runs"],
  "a helper it may go without, over what the deployment keeps back": [{ triggers: HELPED({ optionalModels: [PLAN] }), plan: { used: 90, reserve: 80 } }, "runs"],
  "a plan with a credit below what a run may cost": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { creditMicros: 1_000_000 } }, "refuses", "auth-credit-cap-required"],
  "a plan model, and a key model on the deployment's list": [{ triggers: L(on(PLAN)), env: { PI_ALLOWED_MODELS: `${PLAN},${KEY}` }, plan: {} }, "refuses", "auth-mixed-billing"],
  "a key model, and a plan model on the deployment's list": [{ triggers: L(on(KEY)), env: { PI_ALLOWED_MODELS: `${PLAN},${KEY}` }, plan: {} }, "refuses", "auth-mixed-billing"],
  "a key model, a plan model on the list, and the plan used up": [{ triggers: L(on(KEY)), env: { PI_ALLOWED_MODELS: `${PLAN},${KEY}` }, plan: { used: 100 } }, "holds", "subscription-quota"],
  "a list, the key first, everyone's dollars spent": [{ triggers: L({ ...on(KEY), fallbackModels: [PLAN], models: [PLAN, KEY] }), plan: {}, spent: FULL }, "refuses", "dollar-cap"],
  "a list, its plan first and used up, a key after": [{ triggers: L({ ...on(PLAN), fallbackModels: [KEY], models: [PLAN, KEY] }), plan: { used: 100 } }, "holds", "subscription-quota"],
  "a list of two keys, the first cooling down": [{ triggers: L({ ...on(KEY), fallbackModels: [OTHER], models: [KEY, OTHER] }), cooling: { [KEY]: NOW + HOUR } }, "runs"],
  "a list of two keys, both cooling down": [{ triggers: L({ ...on(KEY), fallbackModels: [OTHER], models: [KEY, OTHER] }), cooling: { [KEY]: NOW + HOUR, [OTHER]: NOW + 2 * HOUR } }, "holds", "model-cooldown"],
  "a pool of two keys": [{ triggers: pool([KEY, OTHER]) }, "runs"],
  "a pool of two keys, everyone's dollars spent": [{ triggers: pool([KEY, OTHER]), spent: FULL }, "refuses", "dollar-cap"],
  "a pool of two keys, the window of one full": [{ triggers: pool([KEY, OTHER]), limits: [window(KEY)], spent: used(KEY) }, "runs"],
  "a pool of two keys, the window of each full": [{ triggers: pool([KEY, OTHER]), limits: [window(KEY), window(OTHER)], spent: { ...used(KEY), ...used(OTHER) } }, "holds", "model-window"],
  "a pool of two keys, its auxiliary model's window full": [{ triggers: pool([KEY, OTHER], { models: [KEY, OTHER, AUX], auxiliaryModels: [AUX] }), limits: [window(AUX)], spent: used(AUX) }, "refuses", "dollar-cap"],
  "a pool of a plan and a key, everyone's dollars spent": [{ triggers: pool([PLAN, KEY]), plan: {}, spent: FULL }, { runs: true, refuses: "dollar-cap" }],
  "the same, with the plan used up": [{ triggers: pool([PLAN, KEY]), plan: { used: 100 }, spent: FULL }, "refuses", "dollar-cap"],
  "a pool of a plan and a key with no limit of its own": [{ triggers: pool([PLAN, KEY], { maxCostUsd: undefined }), plan: {} }, "refuses", "auth-route-unbounded"],
  "a pool with a model off its list": [{ triggers: pool([KEY, OTHER], { models: [KEY] }) }, null],
  "a role of two, the first cooling down": [{ triggers: L({ model: "role:worker" }), modelRoles: ROLES({ candidates: [KEY, OTHER] }), cooling: { [KEY]: NOW + HOUR } }, "runs"],
  "a role of one that is cooling down": [{ triggers: L({ model: "role:worker" }), modelRoles: ROLES(KEY), cooling: { [KEY]: NOW + HOUR } }, "runs"],
  "a role of one whose window is full": [{ triggers: L({ model: "role:worker" }), modelRoles: ROLES(KEY), limits: [window(KEY)], spent: used(KEY) }, "refuses", "dollar-cap"],
  "a role nobody declared": [{ triggers: L({ model: "role:reviewer" }), modelRoles: ROLES(KEY) }, "refuses", "model-role-unknown"],
  "a role of one nobody holds a key for": [{ triggers: L({ model: "role:worker" }), modelRoles: ROLES({ candidates: [KEY, OTHER] }), keys: [] }, "refuses", "model-role-unheld"],
  "a key model whose own window is full": [{ triggers: L({ ...on(KEY), models: [KEY] }), limits: [window(KEY)], spent: used(KEY) }, "refuses", "dollar-cap"],
  "a model free to change, another's window full": [{ triggers: L(on(KEY)), limits: [window(OTHER)], spent: used(OTHER) }, "refuses", "dollar-cap"],
  "a window nobody gave a run's limit for": [{ triggers: L({ ...on(KEY), maxCostUsd: undefined }), env: { PI_MAX_COST_USD: "", PI_DAILY_COST_USD: "" }, limits: [{ scope: "acme/web", dayUsd: "20.00" }] }, "refuses", "config-refused"],
  "a repository whose jobs are used up": [{ triggers: L(on(KEY)), limits: [{ scope: "acme/web", day: 5 }], spent: { jobs: { "acme/web": 5 } } }, "refuses", "scope-cap"],
  "quiet hours over everything": [{ triggers: L(on(KEY)), windows: [{ scope: "*", from: "11:00", to: "13:00" }] }, "holds", "pause-window"],
  "a project at its share of the machine": [{ triggers: L(on(KEY)), limits: [{ scope: "project:web", hostShare: 50 }], budgetEnv: { PI_HOST_MEMORY_BUDGET: "16g", PI_HOST_CPU_BUDGET: "8" }, running: [1, 2].map((n) => ({ id: `gh-9${n}`, project: "web", memMiB: 4096, cpuCenti: 200 })) }, "holds", "host-budget"],
  "a project under its share": [{ triggers: L(on(KEY)), limits: [{ scope: "project:web", hostShare: 50 }], budgetEnv: { PI_HOST_MEMORY_BUDGET: "16g", PI_HOST_CPU_BUDGET: "8" }, running: [{ id: "gh-91", project: "web", memMiB: 4096, cpuCenti: 200 }] }, "runs"],
  // One machine must pass every check: the plan is mini1's alone, and mini2 hands its job back.
  "the plan's machine full, and room on another that has no plan": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: {}, named: true, budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, budgetEnv: SMALL, keys: [] }] }, { holds: ["host-budget", "subscription-owner"] }],
  "the same, with room on the plan's machine": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: {}, named: true, budgetEnv: SMALL, others: [{ name: "mini2", named: true, budgetEnv: SMALL, keys: [] }] }, { runs: true, holds: ["subscription-owner"] }, "handed back"],
  "two machines, one full": [{ triggers: L(on(KEY)), named: true, budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, budgetEnv: SMALL }] }, { runs: true, holds: ["host-budget"] }, "handed back"],
  "one machine full, and room on another without the key": [{ triggers: L(on(KEY)), named: true, budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, budgetEnv: SMALL, keys: [] }] }, { holds: ["host-budget"], refuses: ["provider-unconfigured"] }, ["machine"]],
  "one machine full, and room on another that cannot read the secrets": [{ triggers: SERVED, caps: ["s:vault"], budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", budgetEnv: SMALL }] }, { holds: ["host-budget"], refuses: ["secret-profile-unknown"] }, ["machine"]],
  "two machines that can serve it, each by its own queue, one full": [{ triggers: SERVED, named: true, caps: ["s:vault"], budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, caps: ["s:vault"], budgetEnv: SMALL }, { name: "mini3", named: true }] }, { runs: true, holds: ["host-budget"] }, ["machine"]],
  "the same, one of the two queues paused": [{ triggers: SERVED, named: true, caps: ["s:vault"], others: [{ name: "mini2", named: true, caps: ["s:vault"] }, { name: "mini3", named: true }], paused: ["pi-jobs@mini2"] }, { runs: true, holds: ["queue-pause"] }, ["machine"]],
  "a machine that runs it, and one without a name that its size never fits": [{ triggers: L(on(KEY)), limits: [{ scope: "project:web", memory: "8g", cpus: "2" }], budgetEnv: SMALL, others: [{ name: "mini2", budgetEnv: { PI_HOST_MEMORY_BUDGET: "6g", PI_HOST_CPU_BUDGET: "8" } }] }, { runs: true, refuses: ["job-size-exceeds-host"] }, ["machine"]],
  "every machine full, and everyone's dollars spent": [{ triggers: L(on(KEY)), named: true, budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, budgetEnv: SMALL, running: FULL_HOUSE.map((j) => ({ ...j, id: `${j.id}b` })) }], spent: FULL }, "holds", "host-budget"],
  "every machine holds it, each for a reason of its own, and a refusal waits behind": [{ triggers: L({ ...on(PLAN), models: [PLAN], secretsProfile: "vault", secrets: { TOKEN: "op://vault/ci/token" } }), plan: {}, budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", budgetEnv: SMALL, keys: [] }] }, { holds: ["host-budget", "subscription-owner"] }],
  "two machines by their own queues, one full and one without the key, and everyone's dollars spent": [{ triggers: SERVED, named: true, caps: ["s:vault"], budgetEnv: SMALL, running: FULL_HOUSE, others: [{ name: "mini2", named: true, caps: ["s:vault"], budgetEnv: SMALL, keys: [] }, { name: "mini3", named: true }], spent: FULL }, { holds: ["host-budget"], refuses: ["provider-unconfigured"] }, ["machine"]],
  // Only the older machine could draw the plan, which holds no dollars: what the other would hold says nothing of it.
  "a pool whose plan is an older machine's, dollars spent, its size too large for the other": [{ triggers: pool([PLAN, KEY], { maxTurns: "none" }), plan: {}, older: 20, limits: [{ scope: "project:web", memory: "8g", cpus: "2" }], budgetEnv: SMALL, others: [{ name: "mini2", budgetEnv: { PI_HOST_MEMORY_BUDGET: "6g", PI_HOST_CPU_BUDGET: "8" } }], spent: FULL }, { holds: ["newer-release"], refuses: ["job-size-exceeds-host"] }, ["machine", "model"]],
  "a plan to sign in to, on a full machine": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { state: "reauth-required" }, budgetEnv: SMALL, running: FULL_HOUSE }, "holds", "login-signed-out"],
  // #1359: a schedule runs by the file of the machine it runs on, and the machines' files may differ.
  "a schedule off in one of two machines' files": [{ triggers: NIGHTLY, named: true, others: [{ name: "mini2", named: true, fileOff: true }], truths: [{}, { fileOff: true, others: [{ name: "mini2", named: true }] }] }, { runs: true, refuses: ["automation-off"] }, ["machine"]],
  "a schedule on in both": [{ triggers: NIGHTLY, named: true, others: [{ name: "mini2", named: true }] }, "runs"],
  "a schedule whose health target is met": [{ triggers: WATCHED, named: true, watchSources: TARGETS, health: { "main-green": { red: false } }, spent: FULL }, "refuses", "health-target-met"],
  "a schedule whose health target is off": [{ triggers: WATCHED, named: true, watchSources: TARGETS, health: { "main-green": { red: true, since: NOW - 30 * HOUR } } }, "runs"],
  "a schedule whose health target nobody could read": [{ triggers: WATCHED, named: true, watchSources: TARGETS, health: { "main-green": { unknown: "forge-unreadable" } } }, "runs"],
  "a schedule whose health target was never measured": [{ triggers: WATCHED, named: true, watchSources: TARGETS }, "runs"],
  // #1359: one that is off starts nothing, and takes no event from the rule under it.
  "an automation that is off": [{ triggers: { ...L(on(KEY)), name: "Fix api issues", off: true }, oldReceiver: true }, "refuses", "automation-off"],
  "an automation that is off, with no key and no dollars left either": [{ triggers: { ...L(on(KEY)), off: true }, keys: [], spent: FULL, oldReceiver: true }, "refuses", "automation-off"],
  "a rule under one that is off for the same label": [{ triggers: [{ ...L(on(OTHER)), off: true }, L(on(KEY))] }, "runs"],
  // A plan's use is read again before a container starts where the last reading is old: what that says nobody knows here.
  "a plan whose use was read ten minutes ago": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { used: 20, ageMs: 600_000 }, truths: [{ plan: { used: 20, ageMs: 600_000, now: 20 } }, { plan: { used: 20, ageMs: 600_000, now: 100 } }] }, { runs: true, holds: "subscription-quota" }, "usage"],
  "a plan whose use was never read": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { unread: true }, truths: [{ plan: { unread: true, now: 20 } }, { plan: { unread: true, now: 100 } }] }, { runs: true, holds: "subscription-quota" }, "usage"],
  "a used-up plan whose reading is old, its reset still ahead": [{ triggers: L({ ...on(PLAN), models: [PLAN] }), plan: { used: 100, ageMs: 600_000 } }, "holds", "subscription-quota"],
  "an old reading, and a model that is not on its list": [{ triggers: L({ models: [PLAN] }), env: { PI_PROVIDER: "anthropic", PI_MODEL: "claude-opus-5-5" }, plan: { used: 20, ageMs: 600_000 } }, "refuses", "model-not-allowed"],
  // The machines. Each case runs on every one that could take the job.
  "one machine on an older release": [{ triggers: L({ ...on(KEY), maxTurns: "none" }), older: 20 }, "holds", "newer-release"],
  "two machines, one on an older release": [{ triggers: L({ ...on(KEY), maxTurns: "none" }), named: true, others: [{ name: "mini2", named: true, older: 20 }] }, { runs: true, holds: "newer-release" }, ["machine"]],
  "an older machine beside a file it reads": [{ triggers: L(on(KEY)), named: true, others: [{ name: "mini2", named: true, older: 20 }] }, "runs"],
  "two machines, one without the key": [{ triggers: L(on(KEY)), named: true, others: [{ name: "mini2", named: true, keys: [] }] }, { runs: true, refuses: "provider-unconfigured" }, ["machine"]],
  "a rule only one machine can serve, whose queue is paused": [{ triggers: SERVED, named: true, caps: ["s:vault"], others: [{ name: "mini2", named: true }], paused: ["pi-jobs@mini1"] }, "holds", "queue-pause"],
  "a rule only one machine can serve, the shared queue paused": [{ triggers: SERVED, named: true, caps: ["s:vault"], others: [{ name: "mini2", named: true }], paused: ["pi-jobs"] }, "runs"],
  // Issue #1321: a venue and a label place a job as a secret profile does, and a machine that lacks one refuses it before it spends.
  "a label one of two machines holds": [{ triggers: L({ ...on(KEY), requires: ["gpu"] }), named: true, caps: ["b:local", "l:gpu"], others: [{ name: "mini2", named: true, caps: ["b:local"] }] }, "runs"],
  "the same, on machines without a name": [{ triggers: L({ ...on(KEY), requires: ["gpu"] }), caps: ["b:local", "l:gpu"], others: [{ name: "mini2", caps: ["b:local"] }] }, { runs: true, refuses: "host-requirement-unmet" }, ["machine"]],
  "a label no machine holds": [{ triggers: L({ ...on(KEY), requires: ["gpu", "tpu"] }), named: true, caps: ["b:local", "l:gpu"], others: [{ name: "mini2", named: true, caps: ["b:local"] }] }, "refuses", "host-requirement-unmet"],
  "a venue one of two machines runs": [{ triggers: L({ ...on(KEY), backend: "podman" }), named: true, caps: ["b:local", "b:podman"], others: [{ name: "mini2", named: true, caps: ["b:local"] }] }, "runs"],
  "the same, beside a release that says no venue": [{ triggers: L({ ...on(KEY), backend: "podman" }), named: true, caps: ["b:local", "b:podman"], others: [{ name: "mini2", named: true, caps: [] }] }, { runs: true, refuses: "backend-unblessed" }, ["machine"]],
  "a label and a venue, each on another machine": [{ triggers: L({ ...on(KEY), backend: "podman", requires: ["gpu"] }), named: true, caps: ["b:local", "l:gpu"], others: [{ name: "mini2", named: true, caps: ["b:local", "b:podman"] }] }, { refuses: ["backend-unblessed", "host-requirement-unmet"] }],
  "a rule every machine serves, the shared queue paused": [{ triggers: L(on(KEY)), named: true, others: [{ name: "mini2", named: true }], paused: ["pi-jobs"] }, "holds", "queue-pause"],
  "a size that fits the one machine never, which has no name": [{ triggers: L(on(KEY)), limits: [BIG], budgetEnv: SMALL }, "refuses", "job-size-exceeds-host"],
  "the same, on a machine with a name": [{ triggers: L(on(KEY)), limits: [BIG], budgetEnv: SMALL, named: true }, "holds", "size-never-fits"],
  "a size that never fits the one machine that can serve it": [{ triggers: SERVED, limits: [BIG], budgetEnv: SMALL, named: true, caps: ["s:vault"], others: [{ name: "mini2", named: true }] }, "refuses", "job-size-exceeds-host"],
  "room that waiting jobs keep, and no places of its own": [{ triggers: L(on(KEY)), budgetEnv: SMALL, running: [BUSY], waiting: [WAITS] }, "holds", "host-budget"],
  "room that waiting jobs keep, and a project with a place of its own": [{ triggers: L(on(KEY)), limits: [{ scope: "project:web", minJobs: 1, memory: "4g", cpus: "2" }], budgetEnv: SMALL, running: [BUSY], waiting: [WAITS] }, "runs", "room"],
  // #1456: the word lifts the rule's own limit and never the deployment's.
  "a rule with no limit of its own, under the deployment's": [{ triggers: L({ ...on(KEY), maxCostUsd: "none", maxTurns: "none" }), spent: { deployment: { day: 18_000_000 } } }, "refuses", "dollar-cap"],
  "no limit anywhere and no window": [{ triggers: L({ ...on(KEY), maxCostUsd: "none", maxTurns: "none" }), env: { PI_MAX_COST_USD: "", PI_DAILY_COST_USD: "" } }, "runs"],
  "no limit anywhere beside a window": [{ triggers: L({ ...on(KEY), maxCostUsd: "none" }), env: { PI_MAX_COST_USD: "", PI_DAILY_COST_USD: "" }, limits: [{ scope: "acme/web", dayUsd: "20.00" }] }, "refuses", "config-refused"],
};

/** A shuffle's draws for its `n`th order, so a pool is run in every one. */
function drawsOf(size, n) {
  return () => { let rest = n; return (max) => { const draw = rest % max; rest = Math.floor(rest / max); return draw; }; };
}
const orders = (size) => Array.from({ length: size }, (_, i) => i + 1).reduce((a, b) => a * b, 1);

/** The bounds a fact nobody could read is said by. */
const OPEN_ROW = { usage: "drawn", room: "machines" };

for (const [name, [{ truths = [{}], ...state }, expected, third]] of Object.entries(CASES)) {
  test(`the view and the pickup on one state: ${name}`, async () => {
    if (expected === null) {
      // The loader refuses such a rule, so no job is ever made of it.
      await assert.rejects(deployment(state), /models|candidates|allowed/i);
      return;
    }
    const single = typeof expected === "string";
    const size = [state.triggers].flat()[0].run.modelSelection?.candidates.length ?? 1;
    const { machines } = await deployment(state);
    const ends = [];
    for (const truth of truths) for (const machine of machines) for (let n = 0; n < orders(size); n += 1) {
      const end = await (await deployment({ ...state, ...truth })).run({ draw: drawsOf(size, n)(), machine });
      if (end !== null) ends.push(end);
    }
    const seen = [...new Set(ends.map((end) => end.state))].sort();
    assert.deepEqual(seen, single ? [expected] : Object.keys(expected).sort(), `the worker: ${ends.map((end) => `${end.state} ${end.why}`).join(", ")}`);
    for (const end of ends) if (end.state !== "runs") assert.ok([single ? third : expected[end.state]].flat().includes(end.why), `${end.state} ${end.why}`);

    const view = await (await deployment(state)).view();
    const says = JSON.stringify({ verdict: view.verdict, first: view.first, bound: view.bound, unread: view.unread, depends: view.depends, rows: view.rows.filter((r) => r.state !== "clear" && r.state !== "later").map((r) => [r.key, r.state, r.says]) }, null, 1);
    const open = OPEN_ROW[third];
    if (open !== undefined) {
      assert.equal(view.verdict, "unknown", says);
      assert.ok(view.unread.includes(open), says);
      return;
    }
    // A machine that holds a job hands it back, so one that runs it is enough.
    if (third === "handed back") return assert.equal(view.verdict, "clear", says);
    if (seen.length > 1) {
      assert.deepEqual([view.verdict, view.unread, [...new Set(view.depends.flatMap((d) => d.on))].sort()], ["unknown", [], third ?? ["model"]], says);
      // Where the machines answer apart, no row a machine decides says how the job ends.
      for (const row of view.rows) if (["release", "drawn", "key", "machines", "venue", "labels", "egress", "secrets"].includes(row.key)) assert.ok(!["holds", "refuses"].includes(row.state), `${row.key}: ${says}`);
      return;
    }
    assert.equal(view.verdict, { runs: "clear", holds: "holds", refuses: "refuses" }[seen[0]], says);
    const models = [...new Set(ends.map((end) => end.model).filter((ref) => ref !== null))];
    if (seen[0] === "runs") {
      // And on which model: the one it names, or as many as can be drawn.
      if (view.pool !== null) assert.equal(view.pool.drawable, models.length, `${models}: ${says}`);
      else assert.ok(view.rows.find((r) => r.key === "drawn").says.startsWith(models[0]), `${models}: ${view.rows.find((r) => r.key === "drawn").says}`);
      return;
    }
    // A paused queue hands out no job, so it has no reason of its own to record.
    if (third === "queue-pause") return assert.equal(view.bound, "queue-pause", says);
    const bound = PICKUP_BOUNDS.find((b) => b.key === view.bound);
    assert.ok((seen[0] === "holds" ? bound.holds : bound.refuses).some((reason) => (single ? [third] : expected[seen[0]]).includes(reason)), `the worker says ${single ? third : expected[seen[0]]}, and the view names ${view.bound}: ${says}`);
    const ledger = ends[0].ledger;
    if (ledger !== undefined) assert.equal(view.bound, `dollars-${ledger}`, says);
    const { until } = view.rows.find((r) => r.key === view.first);
    if (single && seen[0] === "holds" && until !== undefined) assert.equal(until, ends[0].until, "and until when");
  });
}
