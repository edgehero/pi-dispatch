/**
 * The fleet upgrade's buttons (issue #1361, `REQ-OPERATOR-CONSOLE-ACTIONS`): begin it, stop it, go on, end it, put one machine
 * back, and run again what an older release refused meanwhile. Each is a person's alone (`action-policy.mjs`), previewed, confirmed and audited. The order, the steps and every rule of
 * them are `../fleet-upgrade.mjs`'s; the words are here.
 */
import { createHash } from "node:crypto";
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { compareVersions } from "@edgehero/pi-dispatch/updates";
import { ownPasswordsBefore } from "./own-passwords.mjs";
import { FLEET_UPGRADE_LIMITS, backProblem, goOn, leftImage, machinesFor, newFleetUpgrade, oldImages, pastConsole, pausesAgain, putBack } from "../fleet-upgrade.mjs";
import { plural } from "../words.mjs";
import { hostReasonWords } from "./host-actions.mjs";
import { machineReasonWords } from "./machine-actions.mjs";
import { pausedCloseLines } from "./paused-close.mjs";

const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const byOf = (ctx) => (/^[a-z0-9][a-z0-9._-]{0,31}$/.test(ctx.session?.name ?? "") ? ctx.session.name : "console");
const nowOf = (ctx) => Number(typeof ctx.now === "function" ? ctx.now() : Date.now());
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const refuse = (refusal, status = 409) => ({ refusal, status });
const audited = (name) => `Audited as ${name}, with your name.`;

export const FLEET_UPGRADE_ACTION_NAMES = Object.freeze(["fleet-upgrade-start", "fleet-upgrade-stop", "fleet-upgrade-go-on", "fleet-upgrade-end", "fleet-upgrade-back", "fleet-upgrade-rerun"]);

const STEP_WORDS = Object.freeze({ image: "its job image", worker: "its worker and receiver", "late-image": "its job image", "late-restart": "its worker's restart", units: "its Podman units", console: "the console", doctor: "its doctor run" });
/** Why an upgrade stands still, and what a person does about it. */
export function stoppedWords(record) {
  const m = record.machines.find((x) => x.state !== "done");
  const host = m?.name ?? "the machine";
  const own = {
    asked: "You stopped it. What the machine was asked goes on there.",
    "put-back": "One machine was put back, so the others wait for you.",
    "pause-failed": "Not every queue could be paused, so no machine was touched.",
    "resume-failed": "Every machine is done, and not every queue could be resumed.",
    "resumed-meanwhile": "Somebody resumed a queue before every job was done. Go on pauses everything again.",
    "units-by-hand": `${host} runs jobs on Podman. If its services are Quadlet units, run pi-dispatch service install --force there now, then go on.`,
    "console-by-hand": `The console on ${host} could not restart itself into ${record.to}. Restart it there, then go on.`,
    "doctor-failed": `Doctor on ${host} fails on something it did not fail on before: ${(m?.found ?? []).join("; ")}. Its page says what settles it; go on takes it as it is.`,
    "doctor-silent": `No doctor result came back from ${host}. Go on leaves it at that.`,
    "timed-out": `${host} did not finish ${STEP_WORDS[m?.step] ?? "its step"} in time. Look at its page.`,
    "install-broken": `npm did not finish on ${host}, so its packages are half there. Its worker still runs what it started with: do not restart it yet. On ${host}, in its deployment folder, remove node_modules/@edgehero and run npm install, then npx pi-dispatch service restart, and go on here.`,
    "not-started": `${host} took the request for ${STEP_WORDS[m?.step] ?? "its step"} and shows nothing of it. Go on asks it again.`,
    "nothing-to-put-back": `${host} has no upgrade to put back to ${m?.from}.`,
  };
  const op = { image: "image-pull", "late-image": "image-pull", worker: "upgrade", "late-restart": "worker-restart" }[m?.step] ?? "doctor";
  return own[record.reason] ?? (op === "image-pull" ? machineReasonWords : hostReasonWords)(record.reason ?? "unavailable", { host, op });
}

/** Why an upgrade that runs does not move, or null where it does: `got` is the service's `read()`. */
export function waitingWords({ record, stranded = false }) {
  if (record?.state !== "running") return null;
  if (stranded) return "No console goes on with it: the one that began it is gone, or never confirmed it. The queues it paused stay paused until you go on with it from here, or stop it and end it.";
  const about = record.waits?.about ?? [];
  const words = {
    unread: () => "Not every queue can be read, so whether a job still runs is not known. It goes on by itself once they can.",
    jobs: () => `It waits for the jobs that run on ${about.join(", ")}.`,
    gone: () => `A job still counts as running for ${about.join(", ")}, which ${about.length === 1 ? "is" : "are"} not there any more, so nothing ends it. Start that machine, and this goes on by itself. Or stop this upgrade and end it, and then retire that machine from its page.`,
  };
  return Object.hasOwn(words, record.waits?.why ?? "") ? words[record.waits.why]() : null;
}

/** What an upgrade that is over leaves to a person, a line each; empty where it leaves nothing. */
export function overWords(record) {
  const names = oldImages(record);
  if (names.length === 0) return [];
  const one = names.length === 1;
  return [`${names.join(", ")} still ${one ? "runs its jobs" : "run their jobs"} in the image ${one ? "it" : "they"} had: an image of your own, or one with no proof that it is the official one. A job there may be settled at its floor. On each: set PI_JOB_IMAGE to ghcr.io/edgehero/pi-job:${record.to}, or to your own image built on it, then restart its worker.`];
}

const LEAVE_WORDS = Object.freeze({ there: "runs it already", newer: "runs a newer release", "no-version": "does not say which release it runs", "left-out": "left out by you" });

const busyWords = (names) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"} being renamed or retired. Nothing was started: let that end first.`;

const start = {
  name: "fleet-upgrade-start", kind: "fleet-upgrade-start", paid: false, bulk: false, needs: ["fleetUpgrade"],
  async preview(body, ctx) {
    const svc = ctx.a.fleetUpgrade;
    const version = body.version;
    const list = body.hosts;
    if (typeof version !== "string" || !UPGRADE_VERSION_RE.test(version)) return refuse("the version is one exact release, such as 5.9.0; nothing was changed", 400);
    const only = list === undefined || list === "" ? null : String(list).split(",").map((n) => n.trim()).filter((n) => n !== "");
    if (only !== null && (only.length === 0 || only.length > FLEET_UPGRADE_LIMITS.machines || !only.every((n) => NAME_RE.test(n)))) return refuse("Tick at least one machine by its name. Nothing was changed.", 400);
    const got = await svc.read().catch(() => null);
    if (got === null) return refuse("Valkey did not answer, so nothing was started.", 503);
    if (got.unreadable) return refuse("A newer console keeps an upgrade of this fleet that this one cannot read. Use that console. Nothing was changed.");
    if (got.record && ["running", "stopped"].includes(got.record.state)) return refuse(`An upgrade to ${got.record.to} is open already. Go on with it or end it first. Nothing was changed.`);
    const [rows, queues, changing, resume] = await Promise.all([svc.rows(), svc.counts(), svc.changing().catch(() => null), ctx.a.killSwitchPlanFn?.({ paused: false }) ?? null]);
    if (changing?.length > 0) return refuse(busyWords(changing));
    if (rows === null || queues === null || changing === null) return refuse("Not every machine and queue could be read just now, so nothing was started. Try again.", 503);
    if (resume?.refused) return refuse(`The fleet could be paused and not resumed from here: ${resume.refused}. Nothing was changed.`);
    const self = svc.self();
    const { take, leave } = machinesFor(rows, version, { self, only });
    const missing = (only ?? []).filter((n) => !rows.some((h) => h.name === n));
    if (missing.length > 0) return refuse(`${missing.join(", ")} ${missing.length === 1 ? "is" : "are"} not running now. Nothing was changed.`);
    if (take.length === 0) return { unchanged: `No machine here runs a release older than ${version}.` };
    if (take.length > FLEET_UPGRADE_LIMITS.machines) return refuse(`More than ${FLEET_UPGRADE_LIMITS.machines} machines are more than one upgrade takes: name some of them. Nothing was changed.`);
    if (take.some((m) => m.own) && !svc.consoleManaged()) return refuse(`No service manager runs this console, so it could not start again on ${version}. Upgrade ${self} by itself and leave it out here. Nothing was changed.`);
    // Each machine is asked now whether it could, so one that cannot stops this before anything is paused.
    const answers = await Promise.all(take.map(async (m) => ({ m, got: await svc.planWithStores(m.name, version, byOf(ctx)).catch(() => null) })));
    const cannot = answers.filter(({ got: a }) => a?.state !== "planned" || a.plan?.undo === true);
    if (cannot.length > 0) return refuse(`${cannot.map(({ m, got: a }) => hostReasonWords(a?.reason ?? "unavailable", { host: m.name, version: a?.version ?? null, op: "upgrade" })).join(" ")} Nothing was started: settle that, or leave ${cannot.length === 1 ? "that machine" : "those machines"} out.`);
    // Whose image each one's jobs run: one from before that question answers nothing, and the end says it.
    const images = await Promise.all(take.map(async (m) => ({ m, got: await svc.planImage(m.name, version, byOf(ctx)).catch(() => null) })));
    const kept = images.filter(({ got: a }) => leftImage(a?.plan)).map(({ m, got: a }) => `${m.name} (${a.plan.setting.value})`);
    const untold = images.filter(({ got: a }) => !a?.plan).map(({ m }) => m.name);
    const record = newFleetUpgrade({ to: version, by: byOf(ctx), at: nowOf(ctx), pausedBefore: queues.filter((q) => q.paused).map((q) => q.queue), machines: answers.map(({ m, got: a }) => ({ ...m, console: a.plan.console === true, stores: a.plan.stores ?? null })) });
    const active = queues.reduce((n, q) => n + q.active, 0);
    const consoles = answers.filter(({ m, got: a }) => a.plan.console === true && !m.own).map(({ m }) => m.name);
    const receivers = answers.filter(({ got: a }) => a.plan.receiver === "not-ours").map(({ m }) => m.name);
    const podman = record.machines.filter((m) => m.podman).map((m) => m.name);
    const summary = [
      `Upgrade ${plural(take.length, "machine")} to ${version}`,
      `It pauses every queue first and waits for the ${active === 0 ? "running jobs, of which there are none now" : `${plural(active, "job")} that ${active === 1 ? "runs" : "run"} now`}. Webhooks still come in and wait.`,
      `Then one machine at a time: ${record.machines.map((m) => `${m.name} (${m.from})`).join(", ")}. Each gets its job image, its packages, a restart of its receiver and worker, and a doctor run.`,
      ...pausedCloseLines(take.map((m) => rows.find((h) => h.name === m.name) ?? null), "on them"),
      ...(record.machines.some((m) => m.own) ? [`${self} goes last, since this console runs there: it restarts itself and goes on where it was. Open pages reconnect.`] : [`This console stays on ${svc.version}: upgrade the machine it runs on too.`]),
      ...(kept.length > 0 ? [`Not the job image of ${kept.join(", ")}: ${kept.length === 1 ? "that is" : "those are"} your own, or nothing proves ${kept.length === 1 ? "it is" : "they are"} the official one. Jobs there go on in the image they have, and the end names what to do.`] : []),
      ...(untold.length > 0 ? [`Whether ${untold.join(", ")} ${untold.length === 1 ? "runs" : "run"} the official job image could not be told now; the end says it.`] : []),
      ...(podman.length > 0 ? [`It stops at ${podman.join(", ")} for a step only you can do there: pi-dispatch service install --force.`] : []),
      ...(consoles.length > 0 ? [`Restart the console on ${consoles.join(", ")} yourself afterwards.`] : []),
      ...(receivers.length > 0 ? [`The receiver on ${receivers.join(", ")} is not this deployment's service: upgrade it yourself.`] : []),
      ...(leave.length > 0 ? [`Not part of it: ${leave.map((l) => `${l.name} (${LEAVE_WORDS[l.why]})`).join(", ")}.`] : []),
      "It stops by itself when a step fails, and the queues stay paused until you go on or end it.",
      record.pausedBefore.length > 0 ? `At the end it resumes every queue but ${record.pausedBefore.join(", ")}, paused before it began. Jobs that waited then start and spend.` : "At the end it resumes every queue. Jobs that waited then start and spend.",
      "Back up first. A machine can be put back while nothing new was written that its old release cannot read.",
      audited("fleet-upgrade-start"),
    ];
    return { target: "fleet", payload: { record }, beforeDigest: sha(record.machines.map((m) => [m.name, m.from])), afterDigest: sha({ to: version }), summary, danger: true };
  },
  async apply(entry, ctx) {
    const { record } = entry.payload;
    const svc = ctx.a.fleetUpgrade;
    const rows = await svc.rows();
    if (rows === null || record.machines.some((m) => rows.find((h) => h.name === m.name)?.version !== m.from)) return { invalid: "The machines changed since the preview, so nothing was started. Preview it again." };
    let begun;
    try { begun = await svc.start({ ...record, at: nowOf(ctx) }); } catch { return { invalid: "The upgrade could not be written down, on this console's disk or in Valkey. Look at Fleet before you try again.", partial: true }; }
    if (begun.changing) return { invalid: busyWords(begun.changing) };
    return begun.begun ? { ok: true, state: "applied" } : { invalid: "Another upgrade was begun meanwhile, so this one was not. Look at Fleet." };
  },
};

/** An action on the open upgrade: `judge(record, body, ctx)` answers `{ refusal }` or `{ next(record), summary, ... }`. */
const change = (name, judge) => ({
  name, kind: name, paid: name === "fleet-upgrade-end", bulk: false, needs: ["fleetUpgrade"],
  async preview(body, ctx) {
    const host = name === "fleet-upgrade-back" ? body.host : undefined;
    const got = await ctx.a.fleetUpgrade.read().catch(() => null);
    if (got === null) return refuse("Valkey did not answer, so nothing was changed.", 503);
    if (got.record === null) return refuse(got.unreadable ? "A newer console keeps this upgrade, and this one cannot read it. Use that console." : "No upgrade of this fleet is known. Nothing was changed.", 404);
    const said = await judge(got.record, host, ctx, got);
    if (said.refusal) return refuse(said.refusal, said.status ?? 409);
    return { target: host ?? "fleet", payload: { id: got.record.id, rev: got.record.rev, ...(host === undefined ? {} : { host }) }, beforeDigest: sha([got.record.id, got.record.rev]), afterDigest: sha([got.record.id, name, host ?? null]), summary: [...said.summary, audited(name)], ...(said.danger === undefined ? {} : { danger: said.danger }) };
  },
  async apply(entry, ctx) {
    const p = entry.payload;
    const svc = ctx.a.fleetUpgrade;
    const stale = { invalid: "The upgrade moved on since the preview, so nothing was changed. Look again." };
    try {
      let got = await svc.read();
      // Stop is about the upgrade, whatever step it is at: one that moved a step is stopped all the same.
      for (let i = 0; i < 5; i += 1) {
        const { record } = got;
        if (record?.id !== p.id || (name !== "fleet-upgrade-stop" && record.rev !== p.rev)) return stale;
        const said = await judge(record, p.host, ctx, got);
        if (said.refusal) return { invalid: said.refusal };
        if (said.before && !(await said.before())) return { invalid: "Not every queue could be resumed, so the upgrade stays open. Try again.", partial: true };
        if ((await svc.change(record, said.next(record))) !== null) return { ok: true, state: "applied" };
        got = await svc.read();
      }
      return stale;
    } catch { return { invalid: "Valkey did not answer, so whether this was kept is not known. Look at Fleet.", partial: true }; }
  },
});

const stop = change("fleet-upgrade-stop", (r, _host, ctx, got) => (r.state !== "running" ? { refusal: "It does not run now. Nothing was changed." } : {
  next: (record) => ({ ...record, state: "stopped", reason: "asked", waits: null, stoppedAt: nowOf(ctx) }),
  summary: ["Stop the fleet upgrade", ...[waitingWords(got)].filter(Boolean), "No further step is asked. What a machine was asked already goes on there: an install is not cut off half way.", "Every queue stays paused until you go on or end it."],
}));
/** What Go on does next: a machine that goes back is finished alone, and else the rest goes to the new release. */
export function onWords(record) {
  const left = record.machines.filter((m) => m.state !== "done");
  if (left[0]?.back) return [`It goes on putting ${left[0].name} back to ${left[0].from}, from this console. Nothing else is touched meanwhile.`];
  return [`It goes on to ${record.to} with ${left.map((m) => m.name).join(", ") || "resuming the queues"}, from this console.`, "At the end the queues run again, and jobs that waited start and spend."];
}
/** The consoles that `self`'s console leaves to a person when it goes on with `record`: a console restarts only itself. */
const consolesLeft = (record, self) => {
  const left = record.machines.filter((m) => m.state !== "done");
  // One that is past its console step restarted, or has a note that says it did not; and Go on takes one that could not as restarted by hand.
  const over = (m) => (pastConsole(m) ? !m.notes.includes("console-by-hand") : m.step === "console" && record.reason === "console-by-hand");
  return (left[0]?.back ? [] : left).filter((m) => m.name !== self && (m.console || m.own) && !over(m)).map((m) => m.name);
};
/**
 * The machines whose worker this record still stops, as registry rows, null for one that was not read. A machine that runs the release
 * it goes to is not stopped again, but for the late restart after an image it could only take on the new release.
 */
function stillStops(record, rows) {
  const left = record.machines.filter((m) => m.state !== "done");
  return (left[0]?.back ? left.slice(0, 1) : left).flatMap((m) => {
    if (m.state !== "waiting" && !["image", "worker", "late-image", "late-restart"].includes(m.step)) return [];
    const row = rows?.find((h) => h.name === m.name) ?? null;
    const there = row !== null && row.version === (m.back ? m.from : record.to);
    return there && !(m.lateImage && !m.back) ? [] : [{ name: m.name, row }];
  });
}
const go = change("fleet-upgrade-go-on", async (r, _host, ctx, got) => {
  if (["done", "ended"].includes(r.state)) return { refusal: "It is over, so there is nothing to go on with. Start an upgrade again for the machines that are left. Nothing was changed." };
  if (r.state !== "stopped" && !got.stranded) return { refusal: "It does not stand still, so there is nothing to go on with. Nothing was changed." };
  const pauses = r.state === "stopped" && pausesAgain(r);
  const queues = pauses ? await ctx.a.fleetUpgrade.counts() : [];
  if (queues === null) return { refusal: "The queues could not be read just now, so nothing was changed. Try again.", status: 503 };
  const paused = queues.filter((q) => q.paused).map((q) => q.queue);
  const stops = stillStops(r, await ctx.a.fleetUpgrade.rows().catch(() => null));
  const consoles = consolesLeft(r, ctx.a.fleetUpgrade.self());
  return {
  next: (record) => (got.stranded ? record : goOn(record, { now: nowOf(ctx), ...(pauses ? { paused } : {}) })), danger: false,
  summary: ["Go on with the fleet upgrade", ...(got.stranded ? [waitingWords(got), `${r.by} began it. Go on only if you know of it: this console then does the rest.`] : [`Why it stands still: ${stoppedWords(r)}`]), ...(pauses ? [`It pauses every queue again first and waits for the jobs that run now${paused.length > 0 ? `; ${paused.join(", ")}, paused now, ${paused.length === 1 ? "stays" : "stay"} paused at the end` : ""}.`] : []), ...onWords(r), ...(consoles.length > 0 ? [`Restart the console on ${consoles.join(", ")} yourself afterwards.`] : []), ...pausedCloseLines(stops.map((s) => s.row), `on ${stops.map((s) => s.name).join(", ")}`)],
  };
});
const end = change("fleet-upgrade-end", async (r, _host, ctx) => {
  if (r.state !== "stopped") return { refusal: r.state === "running" ? "Stop it first. Nothing was changed." : "It is over already. Nothing was changed." };
  const svc = ctx.a.fleetUpgrade;
  const queues = await svc.counts();
  if (queues === null) return { refusal: "The queues could not be read just now, so nothing was changed. Try again.", status: 503 };
  // One that was over already holds no queue: what is paused now, a person paused.
  const back = r.resumedAt !== null ? [] : queues.filter((q) => q.paused && !r.pausedBefore.includes(q.queue)).map((q) => q.queue);
  const left = r.machines.filter((m) => m.state !== "done" || m.back).map((m) => m.name);
  return {
    before: async () => { for (const queue of back) if (!(await svc.resumeQueue(queue))) return false; return true; },
    next: (record) => ({ ...record, state: "ended", reason: null, resumedAt: record.resumedAt ?? nowOf(ctx), endedAt: nowOf(ctx) }),
    summary: ["End the fleet upgrade here and resume the queues", left.length > 0 ? `${left.join(", ")} may still run an older release. A machine that does leaves what only ${r.to} can read, and doctor says the releases differ.` : "Every machine was done.", back.length === 0 ? "It holds no queue paused." : `${plural(back.length, "queue")} ${back.length === 1 ? "runs" : "run"} again: jobs that waited start and spend.`, ...overWords(r)],
  };
});
const STORES = Object.freeze({ triggers: "the triggers file", settings: "the settings file", pauseWindows: "the pause windows file", projects: "the projects file" });
const back = change("fleet-upgrade-back", async (r, host, ctx) => {
  if (typeof host !== "string" || !NAME_RE.test(host)) return { refusal: "host must be a worker name; nothing was changed", status: 400 };
  const m = r.machines.find((x) => x.name === host);
  if (r.state === "running") return { refusal: "Stop the upgrade first. Nothing was changed." };
  if (!m) return { refusal: `${host} is not part of this upgrade. Nothing was changed.`, status: 404 };
  if (m.back) return { refusal: `${host} was put back already. Nothing was changed.` };
  if (m.state === "waiting" || (m.state === "going" && m.step === "image")) return { refusal: `${host} was not upgraded yet, so there is nothing to put back.` };
  // Told by that machine's own files, never by this console's. One that still runs the old release reads them as it is.
  const svc = ctx.a.fleetUpgrade;
  const row = (await svc.rows())?.find((h) => h.name === host) ?? null;
  if (row === null) return { refusal: `${host} does not report now, so whether ${m.from} can read what is on it cannot be told, and nothing can be asked of it. Start its worker first. Nothing was changed.` };
  const asked = row.version === m.from ? null : await svc.planWithStores(host, m.from, byOf(ctx)).catch(() => null);
  if (asked && asked.state !== "planned") return { refusal: `${hostReasonWords(asked.reason ?? "unavailable", { host, op: "upgrade" })} Nothing was changed.` };
  const cannot = row.version === m.from ? null : backProblem(m, asked?.plan?.stores ?? null);
  if (cannot) return { refusal: cannot.unread.length > 0 ? `Whether ${m.from} can read ${cannot.unread.map((s) => STORES[s]).join(" and ")} could not be told, so ${host} is not put back. Nothing was changed.` : `${host} cannot go back to ${m.from}: ${cannot.stores.map((s) => STORES[s]).join(" and ")} ${cannot.stores.length === 1 ? "was" : "were"} written with something ${m.from} does not read, and its worker would not start on it. Take that out first, or put the backup back. Nothing was changed.` };
  const own = ownPasswordsBefore({ joinLines: ctx.a.joinLines ?? null, host, to: m.from, rows: await svc.rows().catch(() => null) });
  if (own?.refusal) return own;
  const older = compareVersions(r.to, m.from) > 0 ? r.machines.filter((x) => x.name !== host && x.state === "done" && !x.back).map((x) => x.name) : [];
  return {
    next: (record) => putBack(record, host, { now: nowOf(ctx) }),
    summary: [
      `Put ${host} back to ${m.from}`,
      `It gets the job image of ${m.from} (an image of your own stays as it is), then exactly the packages the upgrade replaced, a restart, and a doctor run. Nothing else is touched meanwhile.`,
      ...(row.version === m.from ? [] : pausedCloseLines([row], "there")),
      ...(older.length > 0 ? [`${older.join(", ")} ${older.length === 1 ? "stays" : "stay"} on ${r.to}. A job queued there with something new waits until ${host} is upgraded again, or another machine takes it.`] : []),
      ...(m.own || m.console ? [`${svc.self() === host ? "This console runs there and" : `The console on ${host}`} goes on with its newer code until you restart it. End this upgrade first: the older console does not know it.`] : []),
      ...(own?.line ? [own.line] : []),
      r.resumedAt === null ? "The queues stay paused, and the upgrade stands still again after it." : "Jobs on the other machines go on.",
    ],
  };
});

export const FLEET_UPGRADE_ACTIONS = Object.freeze([start, stop, go, end, back]);

const CLAIMED = Object.freeze({ done: "it was run again already", asked: "it was asked to run again before, and how that ended is not known: look at its item, then run it again from its own page" });

/**
 * Run again, each once, the runs an older release refused since the upgrade began (`trigger-skew`). EACH ONE GOES THROUGH `rerun`, the
 * action its own page has: its preview makes the plan with the reserve and the authority, its apply plans anew and compares.
 * `doneSince(ctx, jobs)` the ids whose work a later run did, or null where that was not read.
 */
export const rerunAfterUpgrade = ({ rerun, doneSince, bulkReserve, reserveTail, max }) => ({
  name: "fleet-upgrade-rerun", kind: "fleet-upgrade-rerun", paid: true, bulk: true, needs: ["fleetUpgrade", "rm", "paths"],
  async preview(_body, ctx) {
    const svc = ctx.a.fleetUpgrade;
    let r, skewed, before;
    try {
      ({ record: r } = await svc.read());
      if (r === null) return refuse("No upgrade of this fleet is known. Nothing was changed.", 404);
      if (["running", "stopped"].includes(r.state)) return refuse("The upgrade is still open: let it finish, or end it, first. Nothing was changed.");
      skewed = await svc.skewed(r.at, r.endedAt ?? r.resumedAt ?? undefined);
      before = await svc.reruns(skewed.runs.map((run) => run.jobId));
    } catch { return refuse("Valkey did not answer, so nothing was changed.", 503); }
    if (skewed.runs.length === 0) return skewed.short ? refuse("The runs could not all be read, so which were refused is not known. Nothing was changed.", 503) : { unchanged: "No run that was in line during the upgrade was refused for want of a field." };
    const over = await doneSince(ctx, skewed.runs.map((run) => ({ jobId: run.jobId, finishedOn: Date.parse(run.endedAt) || 0 })));
    const targets = [];
    const runs = {};
    const left = [], holds = [];
    let more = 0;
    for (const { jobId } of skewed.runs) {
      if (Object.hasOwn(before, jobId)) { left.push(`${jobId}: ${CLAIMED[before[jobId]]}`); continue; }
      if (over?.has(jobId)) { left.push(`${jobId}: a later run did its work`); continue; }
      if (targets.length >= max) { more += 1; continue; }
      const got = await rerun().preview({ jobId }, ctx).catch(() => null);
      if (!got?.payload?.plan) left.push(`${jobId}: ${got?.refusal ?? "it could not be planned"}`);
      else if (got.already) left.push(`${jobId}: a run like it is queued or running`);
      else { targets.push({ jobId, reserve: got.reserve ?? null }); holds.push(...(got.holds ?? [])); runs[jobId] = { plan: got.payload.plan, expect: got.expect }; }
    }
    if (targets.length === 0) return refuse(`None of ${plural(skewed.runs.length, "run")} can run again from here. ${left.join(". ")}.`);
    const lines = targets.map((t) => `${t.jobId}, queue ${runs[t.jobId].plan.queue}${reserveTail(t.reserve)}`);
    const tail = [
      ...(left.length > 0 ? [`Left out: ${left.join("; ")}.`] : []),
      ...(more > 0 ? [`${more} more ${more === 1 ? "is" : "are"} not in this one: do it again after it.`] : []),
      ...(skewed.short ? ["Not every run could be read, so there may be more."] : []),
      ...(over === null ? ["Whether a later run did the work of any of these could not be read."] : []),
    ];
    return {
      target: "fleet", targets, payload: { runs }, reserve: bulkReserve(targets.map((t) => t.reserve)), holds,
      summary: [`Run again ${plural(targets.length, "run")} queued during the upgrade to ${r.to} or before it, and refused for want of a field`, ...lines, ...tail, "Each is planned again when you confirm, and one that fails leaves the others alone.", audited("fleet-upgrade-rerun")],
      barLines: [...lines, ...tail],
    };
  },
  async apply(entry, ctx) {
    const svc = ctx.a.fleetUpgrade;
    const results = [];
    for (const t of entry.targets) {
      const no = (reason, partial = false) => results.push({ jobId: t.jobId, ok: false, ...(partial ? { partial: true } : {}), reason });
      let mine;
      try { mine = await svc.claimRerun(t.jobId); } catch { no("Valkey could not be reached for this run"); continue; }
      if (!mine) { no(CLAIMED[(await svc.reruns([t.jobId]).catch(() => ({})))[t.jobId]] ?? CLAIMED.done); continue; }
      const got = await rerun().apply({ target: t.jobId, payload: { plan: entry.payload.runs[t.jobId].plan }, expect: entry.payload.runs[t.jobId].expect }, ctx).catch(() => ({ invalid: "how it ended is not known", partial: true }));
      // Where it may have been queued the claim stays, so nothing starts it twice. Where nothing was sent it can be tried again.
      if (got.partial !== true) await svc.settleRerun(t.jobId, got.ok === true).catch(() => {});
      if (got.ok) results.push({ jobId: t.jobId, ok: true, ...(got.queue ? { queue: got.queue } : {}) });
      else no(got.invalid ?? "Valkey could not be reached for this run", got.partial === true);
    }
    return { ok: true, results };
  },
});

const none = () => null;
const rule = (fields, danger, undo, confirmLabel, done, inverse = none) => ({ fields, danger, undo: () => undo, inverse, confirmLabel: () => confirmLabel, done });
export const FLEET_UPGRADE_WRITE_RULES = Object.freeze({
  "fleet-upgrade-start": rule(["version", "hosts"], true, "Stop it on Fleet, then put a machine back to the release it had", "Upgrade the fleet", (out) => `Started the fleet upgrade to ${out.payload?.record?.to ?? "that release"}; Fleet shows each step`),
  "fleet-upgrade-stop": rule([], false, "Go on with it", "Stop it", () => "Stopped the fleet upgrade. The queues are still paused", () => ({ action: "fleet-upgrade-go-on", body: {} })),
  "fleet-upgrade-go-on": rule([], false, "Stop it", "Go on", () => "The fleet upgrade goes on", () => ({ action: "fleet-upgrade-stop", body: {} })),
  "fleet-upgrade-end": rule([], false, "Pause everything again, then start the upgrade anew: machines that are done are left out.", "End it and resume", () => "Ended the fleet upgrade; the queues run again"),
  "fleet-upgrade-rerun": rule([], false, "Cancel a run on its own page before it starts", "Run them again", (_out, _body, { done, count }) => (done === count ? `Queued ${plural(count, "run")} again` : `Queued ${done} of ${count} runs again`)),
  "fleet-upgrade-back": rule(["host"], true, "Upgrade the machine again from its page.", "Put it back", (out) => `${out.target} is going back to the release it had; Fleet shows each step`),
});
