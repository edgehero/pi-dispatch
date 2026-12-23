/**
 * The numbers and the closed words of a machine's own disk (issue #1422, `disk-guard.mjs`), alone here: the settings, the host
 * request contract and the console read them, and import nothing with them.
 */
export const DISK_LOW_PERCENT = 15;
export const DISK_CRITICAL_PERCENT = 5;
/** Half a disk kept free is already more than either mark can mean. */
export const DISK_PERCENT_MAX = 50;
export const BUILD_CACHE_KEEP_HOURS = 72;
export const BUILD_CACHE_KEEP_MAX_HOURS = 8760;
/** The disks, by what is on them; `docker` and `podman` are the runtimes' own. */
export const DISK_VOLUMES = Object.freeze(["jobs", "sandboxes", "logs", "artifacts", "docker", "podman"]);
export const DISK_USES = Object.freeze(["build-cache", "sandboxes", "job-images", "run-files", "valkey", "docker-other"]);
/** Why an image stays (`disk-plan.mjs`). */
export const IMAGE_KEPT_REASONS = Object.freeze(["not-marked", "other-name", "named", "in-use", "newer", "previous", "undated"]);
/** What names an image: the machine's own default, an automation, a resident, a kept sandbox, a job in line, an open question. */
export const IMAGE_NAMED_BY = Object.freeze(["default", "trigger", "resident", "sandbox", "queued", "question", "task"]);
