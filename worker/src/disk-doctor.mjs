/**
 * What a machine's disk record says, for `pi-dispatch doctor` and `pi-dispatch status` (issue #1422). The worker is the one
 * that reads the disk, plans and removes; these say its own last plan, so what a person reads is what it would do.
 */
import { DISK_CRITICAL_GB, DISK_CRITICAL_PERCENT, DISK_LOW_GB, DISK_LOW_PERCENT, diskMarks, markWords } from "./disk-marks.mjs";
import { bytesWords, diskKey, parseDiskRecord, volumeWords } from "./disk-guard.mjs";
export { bytesWords, diskMarks, markWords, volumeWords };
import { keptWords } from "./disk-plan.mjs";

/** The disk's two marks as pi-dispatch ships them, for a page that says which of a machine's own are set by hand (#1715). */
export const DISK_MARKS_SHIPPED = Object.freeze({ clean: Object.freeze([DISK_LOW_PERCENT, DISK_LOW_GB]), hold: Object.freeze([DISK_CRITICAL_PERCENT, DISK_CRITICAL_GB]) });

const USE_WORDS = Object.freeze({ "build-cache": "build cache", sandboxes: "kept sandboxes", "job-images": "job images", "run-files": "files of runs", valkey: "Valkey", "docker-other": "Docker's other images, volumes and containers" });
const VOLUME_WORDS = Object.freeze({ jobs: "the jobs folder", sandboxes: "the kept sandboxes", logs: "the logs", artifacts: "the artifacts", checkpoints: "the checkpoints of durable runs", docker: "Docker's own disk", podman: "Podman's own store" });
/** What did not read, where no image goes for it (`readReferences`, `readImagePlan`). */
const UNREAD_WORDS = Object.freeze({
	triggers: "the triggers file is missing or does not read, so what its automations need is not known. If this machine has none, a file with an empty list says so",
	sandboxes: "the kept sandboxes were not all read", queue: "the jobs in line were not all read", questions: "the open questions were not read", tasks: "the tasks were not all read",
	"image-record": "the list of images it pulled does not read", docker: "Docker did not say what is there", deployments: "it is not known what the other deployments on this Docker use",
});
/** What did not read, in words; a part this build does not know is said as that. */
export const unreadDiskWords = (part) => (Object.hasOwn(UNREAD_WORDS, part) ? UNREAD_WORDS[part] : "what still needs them was not all read");
/** `2 because an automation names it`, for a counted row of a clean-up's plan. */
export const keptImageWords = ({ reason, by, count }) => `${count} because ${keptWords({ reason, by: by === null ? null : { what: by } })}`;
/** The same for one entry of a record's own count (`images.kept`, keys such as `named-trigger`). */
export const keptLine = ([why, n]) => `${n} because ${keptWords(why.startsWith("named-") ? { reason: "named", by: { what: why.slice(6) } } : { reason: why })}`;

export const readDiskRecord = async (client, host) => parseDiskRecord(await client.get(diskKey(host)));

/** Disks by what is on them, in words; an id this build does not know is left out. */
export const disksWords = (ids) => ids.map((id) => VOLUME_WORDS[id]).filter(Boolean).join(", ").replace(/, (?!.*, )/, " and ");

/** Why this machine takes no new job, in one sentence: each disk once, however many of our folders are on it. */
export const holdWords = (record) => {
	const disks = new Map();
	for (const v of record.volumes.filter((row) => record.hold.volumes.includes(row.id))) {
		const again = v.total === null ? null : diskMarks(v.total, record.settings).again;
		const say = `${volumeWords(v)}${again === null ? "" : `, and it needs ${bytesWords(Math.ceil(again))}`}`;
		disks.set(say, [...(disks.get(say) ?? []), v.id]);
	}
	const full = [...disks].map(([say, ids]) => `${disksWords(ids)}: ${say}`).join("; ");
	return `its disk is nearly full (${full || "not read since"}), since ${new Date(record.hold.since).toISOString()}. Jobs start again once a look at its disk finds room`;
};

/** `Docker's own disk has 3% free`, each amount once. */
function shortWords(record) {
	const disks = new Map();
	for (const v of record.volumes.filter((row) => record.hold.volumes.includes(row.id))) {
		const say = v.unmeasured ? "cannot be measured, since no image is left there" : !v.read ? "was not read since" : v.total === null ? "has no room left" : `has ${Math.floor((v.free * 100) / v.total)}% free`;
		disks.set(say, [...(disks.get(say) ?? []), v.id]);
	}
	return [...disks].map(([say, ids]) => `the disk with ${disksWords(ids)} ${say}`.replace("the disk with Docker's own disk", "Docker's own disk").replace("the disk with Podman's own store", "Podman's own store")).join("; ") || "its disk was not read since";
}

/** The hosts one `status` asks about, as its consumer rows are bounded. */
const STATUS_HOSTS_MAX = 128;
/**
 * The machines that take no new job because of their own disk, for `status` and the console: `[{ host, reason, since, volumes,
 * text }]`, `text` the disks and how much of each is free, in words any viewer may read; empty
 * where none does, and null where the records were not read within `timeoutMs` (never "none").
 */
export async function readDiskHolds(redis, hosts, { timeoutMs }) {
	const names = hosts.slice(0, STATUS_HOSTS_MAX).map((h) => h.name).filter((n) => typeof n === "string" && n !== "");
	if (names.length === 0) return [];
	let timer;
	try {
		const raw = await Promise.race([redis.mget(...names.map(diskKey)), new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); })]);
		if (!Array.isArray(raw)) return null;
		return names.flatMap((host, i) => {
			const record = parseDiskRecord(raw[i]), hold = record?.hold;
			return hold ? [{ host, reason: hold.reason, since: new Date(hold.since).toISOString(), volumes: hold.volumes, text: shortWords(record) }] : [];
		});
	} catch {
		return null;
	} finally {
		clearTimeout(timer);
	}
}

/** Doctor's lines; `record` null where the worker published none. */
export function diskKeepingChecks(record) {
	if (record === null) return [{ ok: true, label: "what this machine would clean up is not known: its worker has published no reading of its disk (it does while it runs)" }];
	const lines = [];
	if (record.hold) lines.push({ ok: false, warn: true, label: `This machine starts no new job: ${holdWords(record)}`, fix: "free space on that disk if it does not end by itself: other files on this machine may fill it" });
	for (const v of record.volumes.filter((row) => row.id === "docker" || row.id === "podman")) lines.push({ ok: v.read, ...(v.read ? {} : { warn: true, fix: v.unmeasured ? "pull the job image again, which `pi-dispatch doctor --fix` offers; until then nothing here says that there is room" : "check that it answers; its free space is unknown, not zero" }), label: `${VOLUME_WORDS[v.id]}: ${volumeWords(v)}` });
	if (record.usage) lines.push({ ok: true, label: `pi-dispatch's part of the disk, and what may go: ${record.usage.map((r) => `${USE_WORDS[r.id]} ${bytesWords(r.bytes)}${r.removable > 0 ? ` (${bytesWords(r.removable)} may go)` : ""}`).join(", ")}` });
	if (record.images) {
		const { remove, more, kept } = record.images;
		const stays = Object.entries(kept).map(keptLine).join(", ");
		lines.push({ ok: true, label: `job images it would remove: ${remove.length === 0 ? "none" : `${remove.map((r) => r.name).join(", ")}${more > 0 ? ` and ${more} more` : ""}`}${stays ? `; it keeps ${stays}` : ""}` });
	}
	else if (UNREAD_WORDS[record.imagesUnread]) lines.push({ ok: true, label: `it removes no job image: ${UNREAD_WORDS[record.imagesUnread]}` });
	return lines;
}
