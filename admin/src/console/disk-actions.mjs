/**
 * What a person asks of a machine about its own disk (issues #1422 and #1361, `REQ-OPERATOR-CONSOLE-ACTIONS`, `INT-HOST-REQUESTS`): three
 * entries of the one action table, a person's alone (`action-policy.mjs`), each done by that machine's own worker.
 *
 *   host-disk-clean    clean it up now: exactly the images and kept sandboxes the preview counted, planned again by the machine
 *   host-image-list    ask which images there a person may tick. A read, so its press asks no second time (`atOnce`); this console
 *                      keeps the answer ten minutes (`hostRequests.images`), as it does the end of a log
 *   host-image-adopt   the ticks a person changed on that list, in both directions
 *
 * THE TICKS ARE A CHANGE AND NOT A LIST. The form sends what was ticked as it was drawn (`was`) and what is ticked now (`ids`), so an
 * image another person ticked meanwhile, or one this page never showed, is left as it is.
 */
import { createHash } from "node:crypto";
import { bytesWords, keptImageWords, unreadDiskWords } from "@edgehero/pi-dispatch/disk-doctor";
import { DISK_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { hostReasonWords } from "./host-actions.mjs";
import { LOOK_AGAIN, askedBy } from "./machine-actions.mjs";
import { plural } from "../words.mjs";

const sha = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const IMAGE_ID_RE = /^sha256:[0-9a-f]{64}$/;
export const DISK_ACTION_NAMES = Object.freeze(["host-disk-clean", "host-image-list", "host-image-adopt"]);

/** What a person calls an image: its first name, or the start of its id. */
export const imageCalled = (row) => row.tags[0] ?? row.id.slice(7, 19);
const several = (names, more = 0) => `${names.slice(0, 8).join(", ")}${names.length + more > 8 ? ` and ${names.length + more - Math.min(8, names.length)} more` : ""}`;

const DISK_REASONS = Object.freeze({
  running: (h) => `A clean-up is going on ${h} already. Its page says how it went.`,
  "nothing-to-remove": (h) => `There is nothing on ${h} that pi-dispatch may remove now. Its page says why each part stays.`,
  "images-unread": (h) => `Docker on ${h}, or its list of images, did not answer, so nothing was changed. Try again.`,
  "image-gone": (h) => `One of these images is not on ${h} any more. Show its images again. Nothing was changed.`,
  "image-pulled": (h) => `pi-dispatch pulled one of these images on ${h} itself, so it needs no tick and loses none. Show its images again. Nothing was changed.`,
  "plan-stale": (h) => `What is on ${h} changed since the preview, so nothing was done. Preview it again.`,
});
export function diskReasonWords(reason, { host, version = null, op }) {
  if (Object.hasOwn(DISK_REASONS, reason)) return DISK_REASONS[reason](host);
  if (reason === "unsupported" || reason === "invalid-request") return `${host}'s worker${version ? ` (version ${version})` : ""} is from before a machine cleaned up its own disk: upgrade it first. Nothing was changed.`;
  return hostReasonWords(reason, { host, version, op });
}

/** What a clean-up does to the jobs there, by whether the machine starts none now for its disk (true), does (false) or did not say (null). */
const JOBS_MEANWHILE = Object.freeze({
  true: "No new job starts there now. Once there is room, the jobs that wait start by themselves, paid ones too.",
  false: "Jobs go on meanwhile.",
  null: "Jobs that run go on. Whether the machine starts new ones now could not be read: if its disk holds them back, they start by themselves once there is room, paid ones too.",
});
/** The preview of a clean-up: what goes, what stays and why, what it does to the jobs, and that it does not come back. */
export function cleanLines(host, plan, held = false) {
  const images = plan.images.length + plan.more;
  const noImages = plan.unread.filter((part) => part !== "questions" || plan.sandboxes !== null).map(unreadDiskWords);
  const cache = plan.usage?.find((r) => r.id === "build-cache")?.removable ?? null;
  return [
    `Clean up ${host}'s disk now`,
    images > 0 ? `${plural(images, "job image")} ${images === 1 ? "goes" : "go"}: ${several(plan.images.map(imageCalled), plan.more)}.` : noImages.length > 0 ? `No job image goes: ${noImages.join("; ")}.` : "No job image goes: each one is still named or in use, or is not pi-dispatch's to remove.",
    plan.sandboxes === null ? "No kept sandbox goes: whether a question is open on one could not be read." : plan.sandboxes === 0 ? "No kept sandbox goes." : `${plural(plan.sandboxes, "kept sandbox", "kept sandboxes")} ${plan.sandboxes === 1 ? "goes, also where its" : "go, also where their"} time is not over yet. Nobody can open ${plan.sandboxes === 1 ? "it" : "them"} after this. One that is pinned, or that a question is open on, stays.`,
    `Files of runs whose time is over go, and so does Docker's build cache that was not used for ${plural(plan.cacheHours, "hour")}${cache === null ? "" : ` (now ${bytesWords(cache)})`}.`,
    ...(plan.kept.length === 0 ? [] : [`Images that stay: ${plan.kept.map(keptImageWords).join(", ")}.`]),
    "It never touches Valkey, a job that runs, or anything of another program.",
    JOBS_MEANWHILE[String(held)],
    "What goes does not come back. It can take minutes; the machine's page says how it went.",
    "Audited as host-disk-clean, with your name.",
  ];
}

const refuse = (refusal, status = 409) => ({ refusal, status });
const planRefusal = (host, op, got) => refuse(diskReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op }), got?.reason === "host-did-not-answer" ? 504 : 409);
const hostOf = (body) => (typeof body.host === "string" && HOST_RE.test(body.host) ? body.host : null);
const NO_HOST = refuse("host must be a worker name; nothing was changed", 400);

const clean = {
  name: "host-disk-clean", kind: "host-disk-clean", paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const host = hostOf(body);
    if (host === null) return NO_HOST;
    const got = await ctx.a.hostRequests.askHost({ host, op: "disk-clean", phase: "plan", input: {}, by: askedBy(ctx) });
    if (got?.state === "unchanged") return { unchanged: diskReasonWords(got.reason, { host, op: "disk-clean" }) };
    if (got?.state !== "planned" || !got.plan || !got.digest) return planRefusal(host, "disk-clean", got);
    if (got.plan.running) return { unchanged: diskReasonWords("running", { host }) };
    return { target: host, payload: { host, digest: got.digest }, beforeDigest: got.digest, afterDigest: sha({ host, op: "disk-clean" }), summary: cleanLines(host, got.plan, (await ctx.a.hostRequests.diskHeld?.(host)) ?? null), danger: true };
  },
  async apply(entry, ctx) {
    const { host, digest } = entry.payload;
    const got = await ctx.a.hostRequests.askHost({ host, op: "disk-clean", phase: "apply", input: {}, expected: digest, by: askedBy(ctx) });
    if (got?.state === "applied") return { ok: true, state: "applied", host };
    if (got?.reason === "host-did-not-answer") return { invalid: got.withdrawn ? `${host}'s worker did not take the request, so it was taken back. Nothing was done.` : LOOK_AGAIN(host), ...(got.withdrawn ? {} : { partial: true }) };
    return { invalid: diskReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op: "disk-clean" }), ...(got?.state === "unknown" ? { partial: true } : {}) };
  },
};

const images = {
  name: "host-image-list", kind: "host-image-list", paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const host = hostOf(body);
    if (host === null) return NO_HOST;
    const got = await ctx.a.hostRequests.askHost({ host, op: "image-adopt", phase: "plan", input: { ids: [], adopted: true }, by: askedBy(ctx) });
    if (got?.state !== "unchanged" || !Array.isArray(got.plan?.candidates)) return planRefusal(host, "image-adopt", got);
    const count = got.plan.candidates.length + got.plan.more;
    return {
      target: host, payload: { host, count }, beforeDigest: sha({ host, images: got.plan.candidates }), afterDigest: sha({ host, op: "image-list" }), danger: false, extra: { atOnce: true },
      summary: [`Show the images on ${host} that a person may tick`, `Its worker says which images are there that pi-dispatch did not pull itself: ${count === 0 ? "none now" : count}. This console shows them for ten minutes and changes nothing.`, "Audited as host-image-list, with your name."],
    };
  },
  // The machine answered at the preview, and the console kept that answer: there is nothing more to ask it.
  async apply(entry) { return { ok: true, state: "applied", host: entry.payload.host }; },
};

const idsOf = (v) => (v === undefined || v === "" ? [] : Array.isArray(v) && v.every((id) => typeof id === "string" && IMAGE_ID_RE.test(id)) ? [...new Set(v)] : null);
const adoptLines = (host, changes) => [
  changes.length === 2 ? `Change which images on ${host} pi-dispatch may remove` : changes[0].adopted ? `Let pi-dispatch remove ${plural(changes[0].names.length, "image")} on ${host}` : `Keep ${plural(changes[0].names.length, "image")} on ${host}`,
  ...changes.map((c) => (c.adopted
    ? `Ticked: ${several(c.names)}. Nothing goes now. A later clean-up removes ${c.names.length === 1 ? "it" : "one"} once nothing names or uses it, by the same rules as pi-dispatch's own images.`
    : `No longer ticked: ${several(c.names)}. pi-dispatch leaves ${c.names.length === 1 ? "it" : "them"} alone from now on.`)),
  "Audited as host-image-adopt, with your name.",
];
const adopt = {
  name: "host-image-adopt", kind: "host-image-adopt", paid: false, bulk: false, needs: ["hostRequests"],
  async preview(body, ctx) {
    const host = hostOf(body);
    if (host === null) return NO_HOST;
    const ids = idsOf(body.ids), was = idsOf(body.was);
    if (ids === null || was === null) return refuse("ids and was are lists of whole image ids; nothing was changed", 400);
    const wanted = [[true, ids.filter((id) => !was.includes(id))], [false, was.filter((id) => !ids.includes(id))]].filter(([, list]) => list.length > 0);
    if (wanted.length === 0) return { unchanged: "No tick was changed." };
    if (wanted.some(([, list]) => list.length > DISK_LIMITS.idsMax)) return refuse(`Tick or untick at most ${DISK_LIMITS.idsMax} images at a time. Nothing was changed.`, 400);
    const changes = [];
    for (const [adopted, list] of wanted) {
      const got = await ctx.a.hostRequests.askHost({ host, op: "image-adopt", phase: "plan", input: { ids: list, adopted }, by: askedBy(ctx) });
      // Somebody else made this half of the change already.
      if (got?.state === "unchanged") continue;
      if (got?.state !== "planned" || !got.plan || !got.digest) return planRefusal(host, "image-adopt", got);
      changes.push({ adopted, ids: list, names: got.plan.images.map(imageCalled), digest: got.digest });
    }
    if (changes.length === 0) return { unchanged: `Each of these is that already on ${host}.` };
    return { target: host, payload: { host, changes }, beforeDigest: sha({ host, was }), afterDigest: sha({ host, ids }), summary: adoptLines(host, changes), danger: false };
  },
  async apply(entry, ctx) {
    const { host, changes } = entry.payload;
    let done = 0;
    for (const { adopted, ids, digest } of changes) {
      const got = await ctx.a.hostRequests.askHost({ host, op: "image-adopt", phase: "apply", input: { ids, adopted }, expected: digest, by: askedBy(ctx) });
      if (got?.state === "applied" || got?.state === "unchanged") { done += 1; continue; }
      const why = got?.reason !== "host-did-not-answer" ? diskReasonWords(got?.reason ?? "unavailable", { host, version: got?.version ?? null, op: "image-adopt" }) : got.withdrawn ? `${host}'s worker did not take the request, so it was taken back. Nothing was done.` : LOOK_AGAIN(host);
      if (done === 0) return { invalid: why, ...(got?.state === "unknown" ? { partial: true } : {}) };
      return { invalid: `The images you ticked are ticked now. The ones you unticked are not changed: ${why.replace(/ Nothing was (?:changed|done)\.$/, "")}`, partial: true };
    }
    return { ok: true, state: "applied", host };
  },
};

export const DISK_ACTIONS = Object.freeze([clean, images, adopt]);

const none = () => null;
const flip = (out) => {
  const ticked = out.payload?.changes?.find((c) => c.adopted)?.ids ?? [], unticked = out.payload?.changes?.find((c) => !c.adopted)?.ids ?? [];
  return { action: "host-image-adopt", body: { host: out.target, ids: unticked, was: ticked } };
};
export const DISK_WRITE_RULES = Object.freeze({
  "host-disk-clean": { fields: ["host"], danger: true, undo: () => "An image that is needed again is pulled again; a sandbox that went does not come back.", inverse: none, confirmLabel: () => "Clean it up", done: (out) => `${out.target} is cleaning up its disk; its page says how it went` },
  "host-image-list": { fields: ["host"], danger: false, undo: () => "A read changes nothing to take back.", inverse: none, confirmLabel: () => "Show them", done: (out) => (out.payload?.count === 0 ? `${out.target} has no image that needs a tick` : `Its page lists the images on ${out.target} for ten minutes`) },
  "host-image-adopt": { fields: ["host", "ids", "was"], danger: false, undo: () => "Put the ticks back as they were", inverse: flip, confirmLabel: () => "Save the ticks", done: (out) => `pi-dispatch on ${out.target} knows which images it may remove` },
});
