import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FOLLOW_AGAIN_NOW, followAgainNow, followUpPolicyOf, followUpsOf } from "@edgehero/pi-dispatch/follow-up";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { BOT, MIN, PERSON, redWorld } from "../../worker/test/helpers/follow-up-world.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import * as rm from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { lastFollowUpNow } from "@edgehero/pi-dispatch/follow-up-asks";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1309: the two sentences before a Follow it again is confirmed, held to what the worker then does, from states a task can get into
// through the real look, rules, engine, asks and action. What is said of NOW is so at the moment of the Confirm: with the forge as the
// last look saw it and the queue as it is, the worker does what the sentence says. And however the world moves on after it, at random and
// many times, no follow-up is queued to cost more than the second sentence says, nor do all of them together.

/** FOLLOW_WALKS many states from FOLLOW_WALKS_SEED, for a longer run by hand. */
const STATES = Number(process.env.FOLLOW_WALKS ?? 500);
const SEED = Number(process.env.FOLLOW_WALKS_SEED ?? 1);
const WALKS = 8;
const STEPS = 30;

/** The same numbers for the same seed, on every machine. */
function dice(seed) {
  let s = (seed * 2_654_435_761) >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
  return { next, of: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

/** The whole world as data, and put back: its functions hold on to the objects, so what is in them is replaced. */
const PLAIN = ["at", "file", "fileText", "optedOut", "asks", "others", "paused", "enqueueFails", "comments", "logs", "schedules", "storeFails", "flight", "names", "crashed", "full"];
const MAPS = ["queue", "records"];
const save = (w) => ({ plain: structuredClone(Object.fromEntries(PLAIN.map((key) => [key, w[key]]))), forge: structuredClone(w.forge), queued: structuredClone(w.queued), ...Object.fromEntries(MAPS.map((key) => [key, structuredClone(w[key])])) });
function restore(w, kept) {
  const k = structuredClone(kept);
  Object.assign(w, k.plain);
  Object.assign(w.forge, k.forge);
  w.queued.splice(0, w.queued.length, ...k.queued);
  for (const key of MAPS) { w[key].clear(); for (const [id, value] of k[key]) w[key].set(id, value); }
}

const queueOf = (w) => ({ getJob: async (id) => { const job = w.queue.get(id); return job === undefined ? null : { data: job.data, getState: async () => job.state }; } });
/** The console's action over the world's own record, queue and files. */
let worlds = 0;
const FILES = tempDir("console-follow-walk-");
function consoleOn(w) {
  const dir = join(FILES, String(worlds += 1));
  fs.mkdirSync(dir);
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json") };
  const sync = () => {
    fs.writeFileSync(paths.triggersPath, w.fileText ?? triggersFileText(w.file, { triggers: w.file }));
    fs.writeFileSync(paths.projectsFile, JSON.stringify({ version: w.optedOut ? 3 : 1, projects: [{ id: "web", members: ["forgejo:acme/web"], ...(w.optedOut ? { followUps: false } : {}) }] }));
  };
  // What the fleet reader asks of the queues, over the world's one.
  const last = (record) => lastFollowUpNow({ record, queues: [queueOf(w)] });
  const ctx = { a: { rm, plans, paths, env: {}, fleet: { followUpAsks: { read: async (item) => w.store.read(item), last, ...w.asksOf }, snapshot: async () => ({ active: [] }) } }, fs, session: { role: "operator", name: "ops" }, deps: {}, now: () => w.at };
  const action = actionNamed("follow-up-resume");
  return { preview: async () => { sync(); return action.preview({ item: w.item }, ctx); }, confirm: async (out) => { sync(); return action.apply({ payload: out.payload, target: out.target }, ctx); } };
}

const capOf = (job) => parseUsdMicros(job.data.maxCostUsd, "maxCostUsd");
/** The id the last follow-up sent goes on under: its own, or its newest recovery's. */
const goesUnder = (w, job) => [`${job.id}.r2`, `${job.id}.r1`, job.id].find((id) => w.queue.has(id));
/** The last follow-up sent, where it waits or runs. */
const lastJob = (w, state) => { const job = w.queued.at(-1); return job !== undefined && w.queue.get(goesUnder(w, job))?.state === state ? job : null; };
const fresh = (w) => `check-${w.names += 1}`;

/** What happens by itself, or by others on the forge: nobody asks pi for anything. Each answers true where a follow-up ran. */
const MOVES = {
  "a new failure": (w) => { w.fail(fresh(w)); },
  "the first failure again": (w) => { w.fail("test"); },
  "green": (w) => { w.forge.failing = []; w.forge.pending = 0; },
  "checks run beside it": (w, d) => { w.forge.pending = d.of([0, 1]); },
  "a conflict": (w) => { if (w.forge.pr) w.forge.pr.mergeable = "conflict"; },
  "it merges cleanly": (w) => { if (w.forge.pr) w.forge.pr.mergeable = "clean"; },
  "the forge is still working out whether it merges": (w) => { if (w.forge.pr) w.forge.pr.mergeable = "unknown"; },
  "its checks may be read, or not": (w, d) => { w.forge.checksUnread = d.chance(0.4); },
  "the base's commit may be read, or not": (w, d) => { w.forge.mainUnread = d.chance(0.4); },
  // Who the worker is on the forge, as it starts: without it nobody can say whose a new pull request is.
  "the worker's own account is known, or not": (w, d) => { w.forge.self = d.chance(0.7) ? BOT : null; },
  "as many tasks are followed as the bounds allow, or fewer": (w, d) => { w.full = d.chance(0.5); },
  // By itself, as a job that the roadmap's drive queued: nobody pressed anything.
  "the roadmap starts a run": (w) => { if (w.flight !== null) return; w.flight = { ...LABEL_RUN, startedBy: "roadmap-drive" }; w.others = [w.item]; },
  "main moves": (w) => { w.push(PERSON, "main"); },
  "somebody pushes": (w) => { w.push(PERSON); },
  "a draft, or ready": (w, d) => { if (w.forge.pr) w.forge.pr.draft = d.chance(0.3); },
  "the pull request catches up": (w) => { if (w.forge.pr) w.forge.pr.head = null; },
  "the pull request falls behind": (w) => { if (w.forge.pr && (w.forge.pr.head ?? null) === null) w.forge.pr.head = w.forge.tips["pi/issue-12"]; },
  "a question, or none": (w, d) => { w.asks = new Set(d.chance(0.3) ? ["q"] : []); },
  "the author may write, or not": (w, d) => { w.forge.issue.authorWrites = d.chance(0.8); },
  "the label goes, or comes": (w, d) => { w.forge.issue.labels = d.chance(0.8) ? ["pi:fix"] : []; },
  "fewer checks": (w) => { w.forge.checksOver = false; },
  "the queue takes jobs again": (w) => { w.enqueueFails = null; },
  // All of these the way a follow-up needs them, as they may well come to be one after another.
  "nothing stands in its way": (w) => { Object.assign(w.forge, { checksOver: false, checksUnread: false, mainUnread: false, self: BOT, pending: 0 }); if (w.forge.pr?.mergeable === "unknown") w.forge.pr.mergeable = "clean"; Object.assign(w.forge.issue, { authorWrites: true, labels: ["pi:fix"] }); if (w.forge.pr) Object.assign(w.forge.pr, { draft: false, head: null }); w.asks = new Set(); w.enqueueFails = null; w.fileText = null; },
  "time passes": (w, d) => { w.wait(d.of([MIN, 5 * MIN, 30 * MIN, 24 * 60 * MIN])); },
  "a look": async (w) => { w.wait(MIN); await w.look(); },
  "the waiting one is picked up": async (w) => {
    const job = lastJob(w, "waiting");
    if (job === null) return false;
    const got = await w.pickup(job, { attemptsMade: w.crashed === job.id ? 1 : 0 }).catch(() => ({ held: "unread" }));
    if (got.ok !== true) { if (got.held !== undefined) w.queue.get(job.id).state = "waiting"; return false; }
    await w.engine.noteStarted(job.data, { jobId: job.id });
    return true;
  },
  "the running one ends": async (w, d) => {
    const job = lastJob(w, "active");
    if (job === null) return false;
    // What it may cost at most, as often as less: only then do the limits of a task and of its tries meet.
    const under = goesUnder(w, job);
    await w.runFollowUp(job, { micros: d.of([0, 500_000, capOf(job)]), pushes: d.chance(0.8) ? BOT : null, after: d.chance(0.7) ? () => w.fail(fresh(w)) : null });
    Object.assign(w.queue.get(under), { state: "completed", finishedOn: w.at });
    return true;
  },
  "the worker of the running one dies": (w) => { const job = lastJob(w, "active"); if (job !== null && goesUnder(w, job) === job.id) { w.queue.get(job.id).state = "waiting"; w.crashed = job.id; } },
  "the worker of the running one dies and a recovery goes on": (w) => {
    const job = lastJob(w, "active");
    const n = job === null ? 3 : [job.id, `${job.id}.r1`, `${job.id}.r2`].indexOf(goesUnder(w, job)) + 1;
    if (n > 2) return;
    Object.assign(w.queue.get(goesUnder(w, job)), { state: "failed", finishedOn: w.at });
    w.queue.set(`${job.id}.r${n}`, { data: { ...job.data, recover: true, recoveryOf: job.id, recovery: n }, state: "active", finishedOn: null });
  },
  "an approval of the task reaches its deadline": async (w) => {
    const id = `${w.names += 1}`.padStart(64, "0");
    await w.endRun({ id: `approval-expiry-${id}`, data: { ...LABEL_RUN, approvalRequestId: id, trigger: { ...LABEL_RUN.trigger, deliveryId: `expiry-${id}`, comment: { body: "/decline" } } }, micros: 0, pushes: null });
  },
  "the triggers file loads": (w) => { w.fileText = null; },
  "another run of the task ends": async (w, d) => {
    if (w.flight === null) return;
    const data = w.flight;
    w.flight = null;
    w.others = [];
    const opens = d.chance(0.4);
    await w.endRun({ id: `other-${w.names += 1}`, data, micros: d.of([0, 500_000]), pushes: opens || d.chance(0.8) ? BOT : null });
    if (opens) w.openPr({ number: 100 + w.names });
    if (d.chance(0.6)) w.fail(fresh(w));
  },
};
/** The same more often than the rest: what brings a follow-up on its way. */
const OFTEN = ["nothing stands in its way", "a look", "a look", "a look", "the waiting one is picked up", "the waiting one is picked up", "a new failure", "a new failure", "the running one ends", "another run of the task ends", "the pull request catches up", "a question, or none", "time passes"];
const AFTER = [...Object.keys(MOVES), ...OFTEN];

const LABEL_RUN = { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } };
const COMMENT_RUN = { ...LABEL_RUN, trigger: { matched: { index: 1, type: "comment", phrase: "@pi" } } };
/** What a person does, in pi-dispatch or on the forge: before the press alone, since each is an act of its own after it. */
const ACTS = {
  "a person asks for a run": (w, d) => { if (w.flight !== null) return; w.flight = d.of([LABEL_RUN, COMMENT_RUN]); w.others = [w.item]; },
  "One last round": async (w, d) => { const { pr } = w.record(); if (pr) await w.asksOf.end({ item: w.item, choice: d.of(["last", "last", "smaller", "own"]), pullRequest: pr.number, head: pr.head }); },
  "Merge it now, or close it": async (w, d) => { const { pr } = w.record(); if (pr && d.chance(0.3)) await w.asksOf.end({ item: w.item, choice: d.of(["merge", "close"]), pullRequest: pr.number, head: pr.head }); },
  "Stop following": async (w) => { await w.asksOf.stop({ item: w.item }); },
  "the issue closes": (w) => { w.forge.issue.state = "closed"; },
  "the issue opens": (w) => { w.forge.issue.state = "open"; },
  "it merges": (w) => { if (w.forge.pr) Object.assign(w.forge.pr, { state: "merged", closedAt: w.at }); },
  "the pull request closes": (w) => { if (w.forge.pr) Object.assign(w.forge.pr, { state: "closed", closedAt: w.at }); },
  "the triggers file breaks": (w) => { w.fileText = "{"; },
  "other limits are set": (w, d) => { w.file = [{ ...w.file[0], run: { ...w.file[0].run, maxCostUsd: d.of(["1.00", "2.00", "3.00"]), followUp: { mode: d.chance(0.85) ? "on" : d.of(["off", "shadow"]), on: d.of([["checks"], ["conflict"], ["checks", "conflict"]]), maxTries: d.of([1, 2, 3, 5]), maxItemUsd: d.of(["1.50", "3.40", "5.00", "20.00"]) } } }, ...w.file.slice(1)]; },
  "the project opts out": (w, d) => { w.optedOut = d.chance(0.3); },
  "the queue refuses jobs": (w) => { w.enqueueFails = Object.assign(new Error("down"), { code: "ECONNRESET" }); },
  "more checks than one read": (w) => { w.forge.checksOver = true; },
};
const BEFORE = [...AFTER, ...AFTER, ...Object.keys(ACTS)];
/** The same where nothing but the work itself happens, which is how a task comes to its last round. */
const WORKED = [...OFTEN, ...OFTEN, "other limits are set"];
const move = (w, name, d) => (MOVES[name] ?? ACTS[name])(w, d);

const COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "forgejo", flow: "fix", resume: true, maxCostUsd: "2.00" } };
/** A state a task can be in with a person's Stop following on it, by a walk of its own from the first red pull request, and the forge as the last look saw it. */
async function state(d) {
  const w = await redWorld();
  Object.assign(w, { flight: null, names: 0, crashed: null, full: false, file: [...w.file, COMMENT] });
  const schedule = w.store.schedule;
  w.store.schedule = async (...args) => (w.full ? "capped" : schedule(...args));
  let seen = structuredClone(w.forge);
  const look = w.look;
  w.look = async (over) => { seen = structuredClone(w.forge); return look(over); };
  const path = [];
  const step = async (name) => { path.push(name); await move(w, name, d); };
  const way = d.chance(0.5) ? BEFORE : WORKED;
  for (let i = 0, n = Math.floor(d.next() * 40); i < n; i += 1) await step(d.of(way));
  // And how a task that came to its last round then ends (issue #1568): said at once, and sometimes with the work going on after it.
  if (way === WORKED && d.chance(0.7)) {
    await step(d.chance(0.8) ? "One last round" : "Merge it now, or close it");
    for (let i = 0, n = Math.floor(d.next() * 8); i < n; i += 1) await step(d.of(OFTEN));
  }
  await step("Stop following");
  for (let i = 0, n = Math.floor(d.next() * 6); i < n; i += 1) await step(d.of(BEFORE));
  if (w.followUps().off === null) await step("Stop following");
  if (d.chance(0.6)) await step("a look");
  return { w, path, seen: () => seen };
}

/**
 * Whether the worker does what was said of now, from the moment of the Confirm and with the forge as the last look saw it: null, or what it did
 * instead. Where a look is said to send one, or the next failure, everything a look reads again is let through and nothing else runs.
 */
async function wrongOf(w, now, seen) {
  const { word, why = null } = now;
  const sent = w.queued.length;
  const job = w.queued.at(-1);
  const on = job === undefined ? undefined : w.queue.get(goesUnder(w, job)).state;
  const { made, pushed } = followUpsOf(w.record());
  if (word === "running") return on === "active" ? null : `it is ${on}`;
  if (word === "waiting" || word === "other-waiting") return on !== "waiting" ? `it is ${on}` : (made === null || job.data.flow !== made.flow || job.data.trigger.matched.index !== made.matched.index) === (word === "other-waiting") ? null : "another automation's";
  if (word === "not-looked-at") return w.record().lookedAt < Math.max(pushed?.at ?? 0, ...w.record().runs.map((r) => r.endedAt)) ? null : "a look came since";
  const untold = [...(seen.checksUnread ? ["checks"] : []), ...(seen.pr?.mergeable === "unknown" ? ["conflict"] : []), ...(seen.pr?.mergeable === "conflict" && seen.mainUnread ? ["base"] : [])].filter((what) => now.on?.includes(what === "base" ? "conflict" : what));
  // Whose it is was asked as the pull request was new, and the record keeps that it is not known until a look knew.
  if (word === "unread" && now.unread.join() === "owner") return w.record().pr.ours === null ? null : "it is known whose it is";
  if (word === "unread") return now.unread.length > 0 && now.unread.join() === untold.join() ? null : `the look could not tell ${untold.join() || "nothing"}`;
  if (word === "next" && untold.length > 0) return `the look could not tell ${untold.join()}`;
  Object.assign(w.forge, structuredClone(seen));
  const looks = async (n) => { for (let i = 0; i < n; i += 1) { w.wait(MIN); await w.look(); } return w.queued.slice(sent); };
  if (word === "nothing" || word === "off") {
    const { number } = w.record().pr ?? {};
    const got = await looks(4);
    // What merged or closed may have left another one, which no look found yet: that is what is said.
    const own = got.filter((j) => !(["pull-request-merged", "pull-request-closed"].includes(why) && j.data.followUp.pullRequest !== number));
    if (own.length > 0) return `one was sent for ${own[0].data.followUp.cause}`;
    const card = w.followUps().state;
    // Whose push its branch holds only a look settles, and it writes that over a stop that holds as well.
    return now.stop && card?.word === "stopped" && ![now.stop.why, "follow-up-head-taken"].includes(card.why) ? `it stopped for another reason: ${card.why}` : null;
  }
  const theirs = w.forge.pushes["pi/issue-12"]?.by !== BOT;
  w.others = [];
  if (word === "sends-after-checks") w.forge.pending = 0;
  if (word === "next") {
    if ((await looks(3)).length > 0) return "one was sent while nothing was wrong";
    if (now.on[0] === "conflict") { w.push(PERSON, "main"); w.forge.pr.mergeable = "conflict"; w.forge.failing = []; } else { w.forge.pr.mergeable = "clean"; w.fail(fresh(w)); }
  }
  MOVES["nothing stands in its way"](w);
  const got = await looks(4);
  // Somebody else's push is what a look reads again, and "while the last push is pi's own" says it of the next failure.
  return got.length > 0 || theirs ? null : `none was sent; ${w.state()}`;
}

test(`Follow it again says what is so over ${STATES} states: the worker does at the Confirm what was said of now, and no follow-up after it costs more than was said`, { timeout: 1_800_000 }, async (t) => {
  const said = {};
  const broken = [];
  let ran = 0;
  for (let n = 0; n < STATES && broken.length < 5; n += 1) {
    const seed = SEED * 1_000_003 + n;
    const d = dice(seed);
    const { w, path, seen } = await state(d);
    const c = consoleOn(w);
    const out = await c.preview();
    const [, now] = out.summary;
    assert.ok(out.free === undefined && out.summary.length === 2 && typeof out.costNote === "string", `${seed}: two sentences, and never free`);
    const record = w.record();
    const done = await c.confirm(out);
    assert.equal(done.ok, true, `${seed}: ${JSON.stringify(done)}`);
    assert.equal(/no look comes for this one now/.test(done.says ?? ""), w.full, `${seed}: whether a look comes is said at the Confirm, which asks for it`);
    // The word behind the sentence, over the record the preview judged.
    let policy = null;
    try { const made = followUpsOf(record).made; policy = w.fileText === null && made !== null ? followUpPolicyOf(w.file[made.matched.index], { optedOut: w.optedOut }) : null; } catch { /* not known */ }
    const judged = { ...followAgainNow(record, policy, w.at, { last: await lastFollowUpNow({ record, queues: [queueOf(w)] }) }), on: policy?.on };
    assert.ok(FOLLOW_AGAIN_NOW.includes(judged.word));
    const key = [judged.word, judged.why ?? judged.stop?.why].filter(Boolean).join(" ");
    said[key] = (said[key] ?? 0) + 1;
    const after = save(w);
    // A file that does not load is said as that, and what is so under it nobody can say.
    const wrong = judged.word === "off" && w.fileText !== null && followUpsOf(record).made !== null ? (/is not known: the triggers file does not load/.test(now) ? null : "not said") : await wrongOf(w, judged, seen());
    if (wrong !== null) broken.push(`NOW is not so: ${wrong}. Seed ${seed}\n  before: ${path.join(", ")}\n  says: ${now}\n  record: ${JSON.stringify({ pr: record.pr, itemState: record.itemState, checks: record.checks, mergeable: record.mergeable, lookedAt: record.lookedAt, followUps: record.followUps })}`);
    const cost = /^Each follow-up may cost up to \$([0-9.]+) from now on, at most \$([0-9.]+) in all for one task\. A start lost to a crash may cost that again\.$/.exec(out.costNote);
    if (cost === null) { assert.match(out.costNote, /^What each follow-up may cost from now on is not known: (the triggers file does not load|no automation that sends follow-ups made its last change)/); continue; }
    const [each, most] = [cost[1], cost[2]].map((usd) => parseUsdMicros(usd, "said"));
    for (let i = 0; i < WALKS; i += 1) {
      restore(w, after);
      const trail = [];
      let spent = 0;
      const began = new Set();
      for (let s = 0; s < STEPS; s += 1) {
        // Every second walk takes the moves that bring a follow-up on its way.
        const name = d.of(i % 2 === 0 ? AFTER : OFTEN);
        trail.push(name);
        const job = lastJob(w, "active");
        const cost0 = w.record().spentMicros;
        await move(w, name, d);
        if (lastJob(w, "active") !== null) began.add(lastJob(w, "active"));
        if (name !== "the running one ends" || job === null) continue;
        ran += 1;
        spent += w.record().spentMicros - cost0;
      }
      for (const job of began) if (capOf(job) > each) broken.push(`ONE COSTS MORE than was said: ${job.data.maxCostUsd} over ${cost[1]}. Seed ${seed}\n  says: ${out.costNote}\n  after: ${trail.join(", ")}`);
      if (spent > most) broken.push(`ALL COST MORE than was said: ${spent} over ${most}. Seed ${seed}\n  before: ${path.join(", ")}\n  says: ${out.costNote}\n  after: ${trail.join(", ")}`);
    }
  }
  t.diagnostic(JSON.stringify({ ran, said }));
  assert.deepEqual(broken, [], `\n${broken.slice(0, 5).join("\n")}`);
  // Every word but the one only a queue that does not answer gives, and the one so rare that it has a test of its own.
  if (STATES >= 500) for (const word of FOLLOW_AGAIN_NOW.filter((w) => !["jobs-unread", "other-waiting"].includes(w))) assert.ok(Object.keys(said).some((key) => key.split(" ")[0] === word), `${word}: ${JSON.stringify(said)}`);
});
