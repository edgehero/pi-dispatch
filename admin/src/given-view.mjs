/**
 * What a task was given as the console keeps, reads and names it (issue #1895, `DES-GIVEN-THINGS`). The rules and the keys are the worker's
 * (`@edgehero/pi-dispatch/given`); this holds the console's client, which machine takes a file, and the sentences.
 *
 * Operators alone give and see a thing. Every other reader gets a number.
 */
import { GIVEN_FILE_MAX_BYTES, GIVEN_FILES_MAX, GIVEN_THING_MAX_BYTES, givenBytes, makeGiven } from "@edgehero/pi-dispatch/given";
import { TODO_PHOTO_TYPES } from "@edgehero/pi-dispatch/todo-photo";
import { plural } from "./words.mjs";

/** Where a file goes to, and where its pieces do. */
export const GIVEN_PATH = "/api/given";
export const GIVEN_PIECE_PATH = "/api/given/piece";
export const GIVEN_DROP_PATH = "/api/given/drop";
/** Where an operator gets a file of a thing: shown where it is a picture, downloaded otherwise. */
export const givenFileHref = (file) => `/api/artifact?${new URLSearchParams({ given: file.id, name: file.name, host: file.host })}`;

/** A size in the words of a page. */
export const givenSize = (bytes) => (bytes >= 1024 ** 2 ? `${(bytes / 1024 ** 2).toFixed(1).replace(/\.0$/, "")} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
/** Whether a file was cleaned and is shown as a picture. Any other kind, a GIF too, is a file as it came. */
export const isGivenPicture = (file) => Object.hasOwn(TODO_PHOTO_TYPES, file.type);

/** Why a file is not kept, each with what a person does about it. */
export const GIVEN_REFUSALS = Object.freeze({
  size: `A file is ${givenSize(GIVEN_FILE_MAX_BYTES)} at most. The others stay.`,
  empty: "This file is empty.",
  many: `One thing takes ${GIVEN_FILES_MAX} files at most.`,
  together: `The files of one thing are ${givenSize(GIVEN_THING_MAX_BYTES)} together at most.`,
  "disk-full": "The disk of the machine that keeps files is almost full. Make room there, then add it again.",
  disk: "The machine that keeps files could not write it. Add it again.",
  interrupted: "It did not arrive whole. Add it again.",
  picture: "This picture could not be kept: it is damaged, moves, or is over 2 MB or 2048 pixels. Save it as a JPEG or a PNG and add it again.",
  secret: "It holds a password or a key, so it is not kept. Add that as a secret, and pi can use it without reading it.",
  off: "The machine that was to keep it keeps no files any more. Add it again.",
  gone: "It is not kept any more, since a file that no task has goes within the hour. Add it again.",
  waiting: "You added many files that no task has yet. Give those to a task or take them away, or wait an hour.",
});

const names = (list) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);

/**
 * The live machines' rows of a page's snapshot, or null where the list was not read whole: a machine that is left out of it, or stands in it by its last
 * row, can be one that would not read what is given.
 */
export const givenHostsOf = (snapshot) => (Array.isArray(snapshot?.hostBudgets) && !snapshot.queue?.fleetDegraded ? snapshot.hostBudgets : null);

/**
 * Which machine takes a file a person adds, by the live machines' own rows: `{ host }`, this console's own where it keeps files, or else the first that
 * does; `{ host: null, why }` where only words go; and `{ blocked }` where nothing may be given: a worker from before this would run a task
 * without what it was given and say nothing, so the sentence names it.
 */
export function givenPlaceOf(hosts, self = null) {
  if (!Array.isArray(hosts)) return { blocked: "Which machines run now could not be read, so nothing can be added. Try again in a moment.", unread: true };
  const old = hosts.filter((h) => !["keeps", "away", "reads"].includes(h.given)).map((h) => h.name).sort();
  if (old.length > 0) return { blocked: `${names(old)} ${old.length === 1 ? "runs" : "run"} an older worker, which would start without what you add. Update ${old.length === 1 ? "it" : "them"} first.`, old };
  const keeps = hosts.filter((h) => h.given === "keeps").map((h) => h.name).sort();
  if (keeps.length > 0) return { host: keeps.includes(self) ? self : keeps[0] };
  const away = hosts.filter((h) => h.given === "away").map((h) => h.name).sort();
  if (away.length > 0) return { host: null, why: `The disk of ${names(away)} for such files is not there now, so only words can be added. Is it mounted? Where it is gone for good, take away what stood on it: each task that has some says so.` };
  return { host: null, why: hosts.length === 0 ? "No machine runs now, so only words can be added." : "No machine here keeps files, so only words can be added. Set PI_ARTIFACTS_DIR on one to add files." };
}

/** What was left out of several texts together. */
export const givenLeftSum = (lefts) => lefts.reduce((sum, left) => Object.fromEntries(Object.keys(sum).map((key) => [key, sum[key] + (Number(left?.[key]) || 0)])), { headers: 0, answered: 0, addresses: 0, phones: 0 });

/** What was left out of a pasted text, in the order it stands there, or null for nothing. */
export function givenLeftSaid(left) {
  const parts = [
    left.headers > 0 ? "the lines on top of the mail" : null,
    left.answered > 0 ? "the mail it answers" : null,
    left.addresses > 0 ? plural(left.addresses, "mail address", "mail addresses") : null,
    left.phones > 0 ? plural(left.phones, "phone number") : null,
  ].filter((part) => part !== null);
  return parts.length === 0 ? null : names(parts);
}

/** What a thing holds: "A text, 2 pictures and a file". */
export function givenHolds(thing) {
  const pictures = thing.files.filter(isGivenPicture).length, files = thing.files.length - pictures;
  const parts = [thing.text === null ? null : "a text", pictures === 0 ? null : pictures === 1 ? "a picture" : `${pictures} pictures`, files === 0 ? null : files === 1 ? "a file" : `${files} files`].filter((part) => part !== null);
  const said = names(parts);
  return `${said[0].toUpperCase()}${said.slice(1)}`;
}

/** What a thing is called in a list: who wrote it, or the one file it is. */
export function givenTitle(thing) {
  if (thing.from !== null) return `From ${thing.from}`;
  if (thing.text === null && thing.files.length === 1) return `${thing.files[0].shown}, ${givenSize(thing.files[0].size)}`;
  return thing.text === null ? `${thing.files.length} files, ${givenSize(givenBytes(thing.files))}` : `Words of ${thing.by}`;
}

/** What `reads` runs read, in words. */
export const givenReads = (thing) => (thing.reads === 0 ? "No run read it yet" : thing.reads === 1 ? "1 run read it" : `${thing.reads} runs read it`);

/**
 * The store over the console's held client: `makeGiven`'s answers, each `{ error }` where Valkey gave none. `hosts()` the live machines' rows, or null
 * where they could not be read, `self()` this console's own machine.
 */
export function makeGivenService({ redis, aliasOf, hosts, self = () => null, within = (promise) => promise, given = makeGiven({ redis, ...(aliasOf && { aliasOf }) }) }) {
  const bounded = (fn) => (...args) => within(Promise.resolve().then(() => fn(...args)).catch(() => ({ error: "valkey" })));
  return {
    place: async () => givenPlaceOf(await Promise.resolve().then(hosts).catch(() => null), self()),
    ...Object.fromEntries(["begin", "piece", "fileState", "drop", "give", "listOf", "takeAway"].map((name) => [name, bounded((...args) => given[name](...args))])),
  };
}
