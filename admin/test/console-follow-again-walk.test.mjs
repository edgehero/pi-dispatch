import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { FOLLOW_AGAIN_DOUBTS } from "@edgehero/pi-dispatch/follow-up";
import { triggersFileText } from "@edgehero/pi-dispatch/triggers-file";
import { BOT, MIN, PERSON, redWorld } from "../../worker/test/helpers/follow-up-world.mjs";
import { actionNamed } from "../src/console/actions.mjs";
import * as rm from "../src/read-model.mjs";
import * as plans from "../src/write-plans.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1309: what Follow it again promises, held to what the worker then does. FREE is a promise: no follow-up of this task runs after
// the Confirm, whatever happens on the forge, until a person asks for something again. PAID is one too: some follow-up may run, or the
// preview says which thing it does not know. So from states a task can get into, through the real look, rules, engine, asks and action,
// the world moves on at random many times: a follow-up that runs after a free Confirm fails, and so does a paid one after which none
// ever runs, unless the preview named its doubt.

/** FOLLOW_WALKS many states from FOLLOW_WALKS_SEED, for a longer run by hand. */
const STATES = Number(process.env.FOLLOW_WALKS ?? 150);
const SEED = Number(process.env.FOLLOW_WALKS_SEED ?? 1);
const WALKS = 160;
const STEPS = 18;

/** The same numbers for the same seed, on every machine. */
function dice(seed) {
  let s = (seed * 2_654_435_761) >>> 0;
  const next = () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296; };
  return { next, of: (list) => list[Math.floor(next() * list.length)], chance: (p) => next() < p };
}

/** The whole world as data, and put back: its functions hold on to the objects, so what is in them is replaced. */
const PLAIN = ["at", "file", "fileText", "optedOut", "asks", "others", "paused", "enqueueFails", "comments", "logs", "schedules", "storeFails", "flight", "names"];
const MAPS = ["queue", "records"];
const save = (w) => ({ plain: structuredClone(Object.fromEntries(PLAIN.map((key) => [key, w[key]]))), forge: structuredClone(w.forge), queued: structuredClone(w.queued), ...Object.fromEntries(MAPS.map((key) => [key, structuredClone(w[key])])) });
function restore(w, kept) {
  const k = structuredClone(kept);
  Object.assign(w, k.plain);
  Object.assign(w.forge, k.forge);
  w.queued.splice(0, w.queued.length, ...k.queued);
  for (const key of MAPS) { w[key].clear(); for (const [id, value] of k[key]) w[key].set(id, value); }
}

/** The console's action over the world's own record, queue and files. */
let worlds = 0;
const FILES = tempDir("console-follow-walk-");
function consoleOn(w) {
  const dir = join(FILES, String(worlds += 1));
  fs.mkdirSync(dir);
  const paths = { triggersPath: join(dir, "triggers.json"), projectsFile: join(dir, "projects.json"), settingsFile: join(dir, "settings.json") };
  const sync = () => {
    fs.writeFileSync(paths.triggersPath, triggersFileText(w.file, { triggers: w.file }));
    fs.writeFileSync(paths.projectsFile, JSON.stringify({ version: w.optedOut ? 3 : 1, projects: [{ id: "web", members: ["forgejo:acme/web"], ...(w.optedOut ? { followUps: false } : {}) }] }));
  };
  // What the fleet reader reads off the queues: how the last follow-up sent stands there, and whether another job of the task waits or runs.
  const jobs = async (_item, record) => {
    const last = record.followUps?.sent?.at(-1) ?? null;
    const held = last === null ? undefined : w.queue.get(last.jobId);
    return { last: held === undefined ? "gone" : held.state === "active" ? "running" : held.state === "waiting" ? "waiting" : "done", others: w.others.length > 0 };
  };
  const ctx = { a: { rm, plans, paths, env: {}, fleet: { followUpAsks: { read: async (item) => w.store.read(item), jobs, ...w.asksOf }, snapshot: async () => ({ active: [] }) } }, fs, session: { role: "operator", name: "ops" }, deps: {}, now: () => w.at };
  const action = actionNamed("follow-up-resume");
  return { preview: async () => { sync(); return action.preview({ item: w.item }, ctx); }, confirm: async (out) => { sync(); return action.apply({ payload: out.payload, target: out.target }, ctx); } };
}

/** The last follow-up sent, where it waits or runs. */
const lastJob = (w, state) => { const job = w.queued.at(-1); return job !== undefined && w.queue.get(job.id)?.state === state ? job : null; };
const fresh = (w) => `check-${w.names += 1}`;

/** What happens by itself, or by others on the forge: nobody asks pi for anything. Each answers true where a follow-up ran. */
const MOVES = {
  "a new failure": (w) => { w.fail(fresh(w)); },
  "the first failure again": (w) => { w.fail("test"); },
  "green": (w) => { w.forge.failing = []; w.forge.pending = 0; },
  "checks run beside it": (w, d) => { w.forge.pending = d.of([0, 1]); },
  "a conflict": (w) => { if (w.forge.pr) w.forge.pr.mergeable = "conflict"; },
  "it merges cleanly": (w) => { if (w.forge.pr) w.forge.pr.mergeable = "clean"; },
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
  "nothing stands in its way": (w) => { Object.assign(w.forge, { checksOver: false, pending: 0 }); Object.assign(w.forge.issue, { authorWrites: true, labels: ["pi:fix"] }); if (w.forge.pr) Object.assign(w.forge.pr, { draft: false, head: null }); w.asks = new Set(); w.enqueueFails = null; },
  "time passes": (w, d) => { w.wait(d.of([MIN, 5 * MIN, 30 * MIN, 24 * 60 * MIN])); },
  "a look": async (w) => { w.wait(MIN); await w.look(); },
  "the waiting one is picked up": async (w) => {
    const job = lastJob(w, "waiting");
    if (job === null) return false;
    const got = await w.pickup(job).catch(() => ({ held: "unread" }));
    if (got.ok !== true) { if (got.held !== undefined) w.queue.get(job.id).state = "waiting"; return false; }
    await w.engine.noteStarted(job.data, { jobId: job.id });
    return true;
  },
  "the running one ends": async (w, d) => {
    const job = lastJob(w, "active");
    if (job === null) return false;
    await w.runFollowUp(job, { micros: d.of([0, 500_000]), pushes: d.chance(0.8) ? BOT : null, after: d.chance(0.7) ? () => w.fail(fresh(w)) : null });
    return true;
  },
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
/** How a follow-up that can run most plainly comes to: what the first walks from a state begin with, so that none that can run is missed. */
const RED = ["nothing stands in its way", "it merges cleanly", "a new failure", "a look", "a look", "the waiting one is picked up"];
const STUCK = ["nothing stands in its way", "green", "main moves", "a conflict", "a look", "a look", "the waiting one is picked up"];
const OPENINGS = [["nothing stands in its way", "the first failure again", "a look", "the waiting one is picked up"], ["the running one ends"], RED, STUCK, ...Array.from({ length: 12 }, (_, i) => ["another run of the task ends", ...(i % 2 === 0 ? RED : STUCK)]), ["the running one ends", ...RED], ["the waiting one is picked up", "the running one ends", ...RED]];

const LABEL_RUN = { kind: "forgejo", repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } };
const COMMENT_RUN = { ...LABEL_RUN, trigger: { matched: { index: 1, type: "comment", phrase: "@pi" } } };
/** What a person does, in pi-dispatch or on the forge: before the press alone, since each is an act of its own after it. */
const ACTS = {
  "a person asks for a run": (w, d) => { if (w.flight !== null) return; w.flight = d.of([LABEL_RUN, COMMENT_RUN]); w.others = [w.item]; },
  "Try once more": async (w) => { const { pr } = w.record(); if (pr) await w.asksOf.again({ item: w.item, pullRequest: pr.number, head: pr.head }); },
  "Stop following": async (w) => { await w.asksOf.stop({ item: w.item }); },
  "the issue closes": (w) => { w.forge.issue.state = "closed"; },
  // Seen by a look before the press: a page that says "its issue is closed" of one opened since is behind it, and says what follows then.
  "the issue opens": async (w) => { w.forge.issue.state = "open"; await w.look(); },
  "it merges": (w) => { if (w.forge.pr) Object.assign(w.forge.pr, { state: "merged", closedAt: w.at }); },
  "the pull request closes": (w) => { if (w.forge.pr) Object.assign(w.forge.pr, { state: "closed", closedAt: w.at }); },
  "other tries are allowed": (w, d) => { w.file = [{ ...w.file[0], run: { ...w.file[0].run, followUp: { mode: d.chance(0.85) ? "on" : d.of(["off", "shadow"]), on: d.of([["checks"], ["conflict"], ["checks", "conflict"]]), maxTries: d.of([1, 2, 3]), maxItemUsd: d.of(["2.40", "4.00", "20.00"]) } } }, ...w.file.slice(1)]; },
  "the project opts out": (w, d) => { w.optedOut = d.chance(0.3); },
  "the queue refuses jobs": (w) => { w.enqueueFails = Object.assign(new Error("down"), { code: "ECONNRESET" }); },
  "more checks than one read": (w) => { w.forge.checksOver = true; },
};
const BEFORE = [...AFTER, ...AFTER, ...Object.keys(ACTS)];
const move = (w, name, d) => (MOVES[name] ?? ACTS[name])(w, d);

const COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "forgejo", flow: "fix", resume: true, maxCostUsd: "2.00" } };
/** A state a task can be in with a person's Stop following on it, by a walk of its own from the first red pull request. */
async function state(d) {
  const w = await redWorld();
  Object.assign(w, { flight: null, names: 0, file: [...w.file, COMMENT] });
  const path = [];
  const step = async (name) => { path.push(name); await move(w, name, d); };
  for (let i = 0, n = Math.floor(d.next() * 22); i < n; i += 1) await step(d.of(BEFORE));
  await step("Stop following");
  for (let i = 0, n = Math.floor(d.next() * 5); i < n; i += 1) await step(d.of(BEFORE));
  if (w.followUps().off === null) await step("Stop following");
  // The page shows what the last look saw. Mostly that is how things are; where the forge moved on since, only the free promise is held.
  const seen = d.chance(0.75);
  if (seen) await step("a look");
  return { w, path, seen };
}

test(`Follow it again keeps its word over ${STATES} states: nothing runs after a free Confirm however the world moves, and after a paid one something can, or the preview named its doubt`, { timeout: 1_800_000 }, async (t) => {
  const seen = { free: 0, paid: 0, behind: 0, theirs: 0, doubts: {} };
  const broken = [];
  for (let n = 0; n < STATES && broken.length < 5; n += 1) {
    const seed = SEED * 1_000_003 + n;
    const d = dice(seed);
    const { w, path, seen: current } = await state(d);
    const c = consoleOn(w);
    const out = await c.preview();
    const done = await c.confirm(out);
    assert.equal(done.ok, true, `${seed}: ${JSON.stringify(done)}`);
    const doubt = out.payload.doubt ?? null;
    assert.ok(doubt === null || (FOLLOW_AGAIN_DOUBTS.includes(doubt) && !out.free), `${seed}: ${doubt}`);
    seen[out.free ? "free" : "paid"] += 1;
    const after = save(w);
    let ran = null;
    for (let i = 0; i < WALKS && ran === null; i += 1) {
      restore(w, after);
      const trail = [];
      const opening = OPENINGS[i] ?? [];
      for (let s = 0; s < opening.length + STEPS && ran === null; s += 1) {
        // Every second walk takes the moves that bring a follow-up on its way.
        const name = opening[s] ?? d.of(i % 2 === 0 ? AFTER : OFTEN);
        trail.push(name);
        if ((await move(w, name, d)) === true) ran = trail;
      }
    }
    if (out.free && ran !== null) broken.push(`FREE, and one ran. Seed ${seed}\n  before: ${path.join(", ")}\n  says: ${out.summary[1]}\n  after: ${ran.join(", ")}`);
    if (!current) seen.behind += 1;
    // Each doubt by its name: how often it was said, and how often a follow-up did run after it.
    if (doubt !== null) { const of = seen.doubts[doubt] ??= { said: 0, ran: 0 }; of.said += 1; of.ran += ran === null ? 0 : 1; }
    // Somebody else's push that the record cannot show: a run that pushed nothing notes the commit it found there, and a pull request may
    // be behind its branch. Only the forge knows whose the last push is, which is what "while the last push is pi's own" says.
    const theirs = doubt === null && after.forge.pushes["pi/issue-12"]?.by !== BOT;
    if (theirs && ran === null && !out.free) seen.theirs += 1;
    if (!out.free && ran === null && doubt === null && current && !theirs) broken.push(`PAID, and none ever ran. Seed ${seed}\n  before: ${path.join(", ")}\n  says: ${out.summary[1]}\n  record: ${JSON.stringify({ pr: after.records.get(w.item).pr, itemState: after.records.get(w.item).itemState, checks: after.records.get(w.item).checks?.state, followUps: after.records.get(w.item).followUps })}`);
  }
  t.diagnostic(JSON.stringify(seen));
  assert.deepEqual(broken, [], `\n${broken.join("\n")}`);
  if (STATES >= 60) assert.ok(seen.free >= 10 && seen.paid >= 10, JSON.stringify(seen));
});
