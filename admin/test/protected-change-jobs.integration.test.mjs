import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { Redis } from "ioredis";
import { CHANGE_REFUSED, planChangeApprove, planChangeTakeBack, sendChangeStep } from "../src/protected-change-jobs.mjs";
import { changeShown, readChangesOn } from "../src/protected-change-view.mjs";
import { TAKE_BACK_TRY_MS } from "../../worker/src/protected-change-store.mjs";
import { bytesGit } from "../../worker/src/protected-patch.mjs";
import { protectedWorld } from "../../worker/test/helpers/protected-world.mjs";
import { WORKFLOW } from "../../worker/test/helpers/protected-site.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// A person's two steps on a change to a protected file (issue #1571), from the console's planners to the commit: the worker's own store,
// ledger, git and forge stand-in (worker/test/helpers/protected-world.mjs), and a queue that hands over the job the console wrote.

const url = process.env.VALKEY_TEST_URL;
const skip = url ? false : "VALKEY_TEST_URL not set; a proposed change needs a real Valkey";
let redis;
test.before(() => { if (!skip) redis = new Redis(url, { maxRetriesPerRequest: 1 }); });
test.after(() => redis?.disconnect());
const YML = ".github/workflows/test.yml";
const NEXT = WORKFLOW.replace("npm test", "npm run all");
const withWorld = (use, options) => async () => { const w = await protectedWorld(redis, options); try { await use(w); } finally { await w.close(); } };
/** A queue that keeps what is added, by its id as BullMQ does. */
const queueOf = (jobs, { fails = null } = {}) => (_connection, options) => ({ name: options?.name, waitUntilReady: async () => {}, client: Promise.resolve({ status: "ready" }), on: () => {}, off: () => {}, once: () => {}, close: async () => {}, disconnect: async () => {}, add: async (name, data, opts) => { if (fails) throw fails; if (!jobs.has(opts.jobId)) jobs.set(opts.jobId, { name, data, at: options?.name }); return { id: opts.jobId }; } });

test("Approve and apply sends what the person saw to the worker, which puts it on the branch; Take it back takes it off", { skip }, withWorld(async (w) => {
  const { requestId } = await w.park(w.site.patchOf({ [YML]: NEXT }));
  const shown = changeShown(await w.request(requestId));
  const ask = (over = {}) => planChangeApprove({ url, requestId, digest: shown.digest, now: () => w.clock.at, ...over });
  const { plan } = await ask();
  assert.deepEqual([plan.repo, plan.pr, plan.head, plan.added, plan.removed, plan.paths], [w.repo, 9, w.site.head, 1, 1, [YML]]);
  assert.equal(w.site.tip(), w.site.head, "a plan writes nothing");
  const jobs = new Map();
  const send = (p, by = "ops", opts = {}) => sendChangeStep(p, { url, by, queueFn: queueOf(jobs), ...opts });
  assert.equal((await send(plan)).ok, true);
  assert.equal((await send(plan)).ok, true);
  assert.equal(jobs.size, 1, "a Confirm that is sent twice is one step");
  const [job] = [...jobs.values()];
  assert.deepEqual([job.data.kind, job.data.dataVersion], ["protected-change", 28], "an older worker leaves it");
  const { step, ...reference } = job.data.protectedChange;
  assert.deepEqual([step, reference], ["apply", { requestId, by: "ops", digest: shown.digest }], "a reference and no line of it");
  const done = await w.changes.apply(reference);
  assert.deepEqual([done.step, w.site.show(YML)], ["applied", NEXT]);
  assert.equal((await ask()).refusal, CHANGE_REFUSED.gone, "and it is approved once");
  const item = { kind: "github", repo: w.repo, number: 7 };
  const { changes: [on] } = await readChangesOn(redis, item);
  assert.deepEqual([on.commit, on.by, on.state, on.paths, on.pr], [done.commit, "ops", "applied", [YML], 9]);
  assert.ok(!JSON.stringify(on).includes("npm run all"), "a commit, its files and who: no line");
  const undo = (over = {}) => planChangeTakeBack({ url, kind: on.kind, repo: on.repo, branch: on.branch, requestId, commit: on.commit, ...over });
  const back = (await undo()).plan;
  assert.equal((await undo({ commit: "0".repeat(40) })).refusal, CHANGE_REFUSED.notApplied);
  jobs.clear();
  assert.equal((await send(back, "sam")).ok, true);
  const taken = [...jobs.values()][0].data.protectedChange;
  assert.equal(taken.step, "take-back");
  const { step: _s, ...undoing } = taken;
  assert.equal((await w.changes.takeBack(undoing)).step, "taken-back");
  assert.equal(w.site.show(YML), WORKFLOW);
  assert.equal((await undo()).refusal, CHANGE_REFUSED.notApplied, "taken back once");
  assert.deepEqual((await readChangesOn(redis, item)).changes[0].undo.by, "sam");
}));

test("a take back that stopped halfway is planned again once its time is over, and a file that can be run is named in the plan", { skip }, withWorld(async (w) => {
  const HOOK = ".husky/pre-commit";
  const text = w.site.patchOf({ [HOOK]: "npm test\n" }).replace("new file mode 100644", "new file mode 100755");
  const { requestId } = await w.park(text);
  const { digest, files } = changeShown(await w.request(requestId));
  assert.deepEqual([files[0].after.mode, files[0].rows[0]], ["100755", { t: "@", from: 1, to: 1 }]);
  const { plan } = await planChangeApprove({ url, requestId, digest, now: () => w.clock.at });
  assert.deepEqual(plan.modes, [`${HOOK} can be run as a program`]);
  const { commit } = await w.changes.apply({ requestId, digest, by: "ops" });
  assert.match(w.site.git(w.site.bare, ["ls-tree", commit, HOOK]), /^100755 /);
  const undo = (at) => planChangeTakeBack({ url, ...w.at, requestId, commit, now: () => at });
  assert.equal((await undo(w.clock.at)).plan.again, false);
  w.git = async (cwd, args, options) => { if (args.includes("push")) throw Object.assign(new Error("away"), { code: 128 }); return bytesGit(cwd, args, options); };
  await assert.rejects(w.changes.takeBack({ ...w.at, requestId, commit, by: "sam" }), /away/);
  w.git = undefined;
  assert.equal((await undo(w.clock.at + TAKE_BACK_TRY_MS - 1)).refusal, CHANGE_REFUSED.underWay);
  const { plan: again } = await undo(w.clock.at + TAKE_BACK_TRY_MS);
  assert.equal(again.again, true);
  assert.equal((await w.changes.takeBack({ kind: again.forge, repo: again.repo, branch: again.branch, requestId, commit, by: "lee" })).step, "taken-back");
}));

test("a change is planned only as the page showed it, while it waits and while its automation still asks so", { skip }, withWorld(async (w) => {
  const { requestId } = await w.park(w.site.patchOf({ [YML]: NEXT }), { n: 1 });
  const { digest } = changeShown(await w.request(requestId));
  const ask = (over = {}) => planChangeApprove({ url, requestId, digest, now: () => w.clock.at, ...over });
  for (const [over, why] of [[{ digest: "0".repeat(64) }, "moved"], [{ digest: "x" }, "id"], [{ requestId: "no" }, "id"], [{ requestId: "0".repeat(64) }, "gone"], [{ now: () => w.clock.at + 400 * 86_400_000 }, "gone"]]) assert.equal((await ask(over)).refusal, CHANGE_REFUSED[why], JSON.stringify(over));
  // Its gate was switched off since: the worker would refuse it too, and this says so before anybody confirms.
  const triggersPath = join(tempDir("protected-change-"), "triggers.json");
  writeFileSync(triggersPath, JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "ship", resume: true, awaitInput: true } }] }));
  assert.equal((await ask({ triggersPath })).refusal, CHANGE_REFUSED.policy);
  assert.equal((await w.request(requestId)).state, "pending", "none of that changed it");
}, { gateTimeout: 24 }));

test("a step the queue did not take is never said to be done, and one it may have taken says that", { skip }, async () => {
  const plan = { kind: "change-approve", requestId: "a".repeat(64), digest: "b".repeat(64), queue: "pi-jobs", nonce: "0123456789abcdef01234567" };
  const send = (p, fails) => sendChangeStep(p, { url, by: "ops", queueFn: queueOf(new Map(), { fails }) });
  const lost = await send(plan, new Error("Connection is closed."));
  assert.deepEqual([lost.ok, lost.partial], [undefined, true]);
  assert.match(lost.invalid, /may or may not have been queued/);
  const refused = await send(plan, Object.assign(new Error("READONLY"), { name: "ReplyError" }));
  assert.match(refused.unreachable, /nothing was queued/);
  for (const bad of [null, {}, { ...plan, kind: "parked-answer" }, { ...plan, queue: "other" }]) assert.ok((await send(bad)).refusal, JSON.stringify(bad));
  assert.ok((await sendChangeStep(plan, { url, by: "Not A Name", queueFn: queueOf(new Map()) })).refusal, "a name the commit could not carry");
});
