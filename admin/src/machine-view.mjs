/**
 * A machine's disk as its page draws it (issue #1422, `INT-HOST-DISK`, the WorkDiskCalm card): the worker's own record split into what other
 * files take, what pi-dispatch keeps, what it may remove and what is free, one part a disk. Pure, over `readDiskRecord`'s shape.
 *
 * ONE DISK OR SEVERAL. The record names a free space for each place the worker writes and for Docker, and not which of them are one
 * disk. Two of one size with as good as the same free space are one here; on a Mac Docker keeps its images on a disk of its own.
 *
 * WHAT WAS NOT READ IS NOT ZERO. A part whose use was not measured leaves the split of its disk unknown: only its free space is drawn.
 * One whose removable part is not known counts as kept, and the split says that more may go (`least`). The files of runs never say how
 * much of them may go: the daily sweep takes those whose time is over.
 */
import { diskMarks } from "@edgehero/pi-dispatch/disk-doctor";

const ENGINES = Object.freeze(["docker", "podman"]);
/** Where each use lies: in the container engine's store, or in a folder of ours. */
const IN_ENGINE = Object.freeze(["build-cache", "job-images", "valkey", "docker-other"]);
const FOLDERS = Object.freeze({ sandboxes: ["sandboxes"], "run-files": ["jobs", "logs", "artifacts", "checkpoints"] });

/** The record as a page holds it: its images counted and never named, null for a machine that published none. */
export function hostDiskOf(record) {
  if (record === null || record === undefined) return null;
  const { images, ...rest } = record;
  return { ...rest, images: images === null ? null : { remove: images.remove.length + images.more, kept: { ...images.kept } } };
}

const sameDisk = (a, b) => a.read && b.read && a.total !== null && a.total === b.total && Math.abs(a.free - b.free) <= a.total / 100;

/**
 * Whose free space a folder of ours counts with: the first of its own places the record names, for the record gives one number for all of
 * them; with none of them named (a machine that keeps no sandbox), the first of our folders, or the engine's disk.
 */
const placeOf = (record, use) => {
  const named = (id) => record.volumes.some((r) => r.id === id);
  return FOLDERS[use]?.find(named) ?? record.volumes.find((r) => !ENGINES.includes(r.id))?.id ?? record.volumes[0]?.id ?? null;
};

/**
 * The disks of a record, the container engine's first where there are two: `{ ids, read, unmeasured, free, total, marks, held, uses,
 * split }`, `marks` in bytes (`diskMarks`), `uses` the record's rows that lie on it, and `split` `{ other, keep, may, free, least }` in bytes,
 * or null where a use of it, or its free space, was not read.
 */
export function disksOf(record) {
  const groups = [];
  for (const v of record.volumes) {
    const same = groups.find((g) => sameDisk(g[0], v));
    if (same) same.push(v); else groups.push([v]);
  }
  const disks = groups.map((rows) => {
    const [v] = rows;
    const ids = rows.map((r) => r.id);
    const engine = ids.some((id) => ENGINES.includes(id));
    const holds = (use) => (IN_ENGINE.includes(use) ? ids.includes("docker") || (engine && !record.volumes.some((r) => r.id === "docker")) : ids.includes(placeOf(record, use)));
    const uses = record.usage === null ? null : record.usage.filter((r) => holds(r.id));
    const known = v.read && v.total !== null && uses !== null && uses.every((r) => r.bytes !== null);
    let split = null;
    if (known) {
      const mine = uses.filter((r) => r.id !== "docker-other");
      const all = mine.reduce((n, r) => n + r.bytes, 0), may = mine.reduce((n, r) => n + Math.min(r.removable ?? 0, r.bytes), 0);
      const used = Math.max(0, v.total - v.free);
      // Measured a moment apart, so ours can come out above what the disk says is used: the disk's own number stands.
      const ours = Math.min(all, used);
      split = { other: used - ours, keep: Math.max(0, ours - may), may: Math.min(may, ours), free: v.free, least: mine.some((r) => r.removable === null && r.id !== "run-files") };
    }
    return { ids, read: v.read, unmeasured: v.unmeasured === true, free: v.free, total: v.total, marks: v.total === null ? null : diskMarks(v.total, record.settings), held: ids.some((id) => record.hold?.volumes.includes(id) === true), uses, split };
  });
  return disks.sort((a, b) => Number(b.ids.includes("docker")) - Number(a.ids.includes("docker")));
}

/**
 * Whether what holds this machine's jobs back is an engine that has no image left to measure its disk with, and nothing else: then a
 * pull is what ends it, and no clean-up. The worker's own rule (`pullHeld`, `disk-guard.mjs`), which refuses a pull in every other
 * case: a disk that did not answer is `read: false` without it, and says nothing of an image.
 */
export function holdUnmeasured(record) {
  const held = (record?.volumes ?? []).filter((v) => record.hold?.volumes.includes(v.id));
  return held.length > 0 && held.every((v) => v.unmeasured === true);
}

/** The disk the marks are said of where a sentence needs one: the one that holds its jobs back, else the smallest that was read. */
export function markedDisk(record) {
  const read = disksOf(record).filter((d) => d.marks !== null);
  return read.find((d) => d.held) ?? read.sort((a, b) => a.total - b.total)[0] ?? null;
}
