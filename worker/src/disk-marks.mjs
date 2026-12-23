/**
 * The numbers and the closed words of a machine's own disk (issue #1422, `disk-guard.mjs`), alone here: the settings, the host
 * request contract and the console read them, and import nothing with them.
 */
export const DISK_LOW_PERCENT = 15;
export const DISK_CRITICAL_PERCENT = 5;
/** Half a disk kept free is already more than either mark can mean. */
export const DISK_PERCENT_MAX = 50;
/** The same marks in decimal GB, which stand where they are less than the share: 5% of a large disk is far more than a job needs. */
export const DISK_LOW_GB = 30;
export const DISK_CRITICAL_GB = 10;
export const DISK_GB_MAX = 100_000;
const GB = 1e9;
/** A hold ends a quarter above where it began, and at least this much above it. */
const AGAIN_OVER_BYTES = 2 * GB;
/** No room at all: what failed there failed by the disk. Under every hold, so a lost job never waits while others start. */
const FULL_BYTES = 2 * GB;
const markOf = (total, percent, gb) => Math.min((total * percent) / 100, gb > 0 ? gb * GB : Infinity);
const UNDER_CLEAN = 0.8;
/**
 * The marks of one disk of `total` bytes, in bytes: `clean` (below it the machine cleans up), `hold` (below it no new job),
 * `again` (a hold ends from it on) and `full`. A share of 0 switches its mark off, which is 0 here.
 *
 * `again` is never above `clean`: a cleaning stops there, so nothing would bring the disk further. On a disk under 20 GB
 * that is less than 2 GB above `hold` (15% of 10 GB is 1.5 GB, and the hold begins at 0.5). Where cleaning is off,
 * `again` is at most halfway from the hold's to the whole disk, so that it can be reached.
 *
 * `hold` IS UNDER `clean`, whichever setting says otherwise: a machine that holds its jobs above it would clean up nothing and
 * hold them for ever. One asked at or above it begins at four fifths of it, where a quarter more is the clean-up mark.
 */
export function diskMarks(total, { low, critical, lowGb = 0, criticalGb = 0 }) {
	const clean = markOf(total, low, lowGb), asked = markOf(total, critical, criticalGb);
	const hold = clean > 0 && asked >= clean ? clean * UNDER_CLEAN : asked;
	const most = clean > 0 ? clean : (hold + total) / 2;
	return { clean, hold, again: Math.min(Math.max(hold * 1.25, hold + AGAIN_OVER_BYTES), most), full: Math.min(total / 100, FULL_BYTES, ...(hold > 0 ? [hold] : [])) };
}
/** The bytes a hold was asked from on a disk of `total`, where the clean-up mark puts it lower; null where it does not. */
export const holdAsked = (total, settings) => {
	const asked = markOf(total, settings.critical, settings.criticalGb);
	return asked > diskMarks(total, settings).hold ? asked : null;
};
/**
 * What a durable run's checkpoint leaves free (`workspace-checkpoint.mjs`): half of what a new job needs, so that a run that
 * may start can also save. The default marks' own where the hold is off.
 */
export const checkpointFloor = (total, settings = {}) => {
	const on = { low: DISK_LOW_PERCENT, lowGb: DISK_LOW_GB, critical: DISK_CRITICAL_PERCENT, criticalGb: DISK_CRITICAL_GB, ...settings };
	return diskMarks(total, on.critical > 0 ? on : { ...on, critical: DISK_CRITICAL_PERCENT, criticalGb: DISK_CRITICAL_GB }).hold / 2;
};
/** A mark in words: `5% or 10 GB, whichever is less`. */
export const markWords = (percent, gb) => (gb > 0 ? `${percent}% or ${gb} GB, whichever is less` : `${percent}%`);
export const BUILD_CACHE_KEEP_HOURS = 72;
export const BUILD_CACHE_KEEP_MAX_HOURS = 8760;
/** The disks, by what is on them; `docker` and `podman` are the runtimes' own. */
export const DISK_VOLUMES = Object.freeze(["jobs", "sandboxes", "logs", "artifacts", "checkpoints", "docker", "podman"]);
export const DISK_USES = Object.freeze(["build-cache", "sandboxes", "job-images", "run-files", "valkey", "docker-other"]);
/** Why an image stays (`disk-plan.mjs`). */
export const IMAGE_KEPT_REASONS = Object.freeze(["not-marked", "other-name", "named", "in-use", "newer", "previous", "undated", "other-deployment"]);
/** What names an image: the machine's own default, an automation, a resident, a kept sandbox, a job in line, an open question. */
export const IMAGE_NAMED_BY = Object.freeze(["default", "trigger", "resident", "sandbox", "queued", "question", "task"]);
