/**
 * What a machine's disk record says, for `pi-dispatch doctor` and `pi-dispatch status` (issue #1422). The worker is the one
 * that reads the disk, plans and removes; these say its own last plan, so what a person reads is what it would do.
 */
import { bytesWords, diskKey, parseDiskRecord, volumeWords } from "./disk-guard.mjs";
import { keptWords } from "./disk-plan.mjs";

const USE_WORDS = Object.freeze({ "build-cache": "build cache", sandboxes: "kept sandboxes", "job-images": "job images", "run-files": "files of runs", valkey: "Valkey", "docker-other": "Docker's other images, volumes and containers" });
const VOLUME_WORDS = Object.freeze({ jobs: "the jobs folder", sandboxes: "the kept sandboxes", logs: "the logs", artifacts: "the artifacts", docker: "Docker's own disk", podman: "Podman's own store" });
const keptLine = ([why, n]) => `${n} because ${keptWords(why.startsWith("named-") ? { reason: "named", by: { what: why.slice(6) } } : { reason: why })}`;

export const readDiskRecord = async (client, host) => parseDiskRecord(await client.get(diskKey(host)));

/** Why this machine takes no new job, in one sentence. */
export const holdWords = (record) => {
	const full = record.volumes.filter((v) => record.hold.volumes.includes(v.id)).map((v) => `${VOLUME_WORDS[v.id]}: ${volumeWords(v)}`).join("; ");
	return `its disk is nearly full (${full || "not read since"}), since ${new Date(record.hold.since).toISOString()}. It cleans up by itself, and starts jobs again${record.settings.low > record.settings.critical ? ` above ${record.settings.low}% free` : ""}`;
};

/** The hosts one `status` asks about, as its consumer rows are bounded. */
const STATUS_HOSTS_MAX = 128;
/**
 * The machines that take no new job because of their own disk, for `status`: `[{ host, reason, since, volumes }]`, empty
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
			const hold = parseDiskRecord(raw[i])?.hold;
			return hold ? [{ host, reason: hold.reason, since: new Date(hold.since).toISOString(), volumes: hold.volumes }] : [];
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
	for (const v of record.volumes.filter((row) => row.id === "docker" || row.id === "podman")) lines.push({ ok: v.read, ...(v.read ? {} : { warn: true, fix: "check that it answers; its free space is unknown, not zero" }), label: `${VOLUME_WORDS[v.id]}: ${volumeWords(v)}` });
	if (record.usage) lines.push({ ok: true, label: `pi-dispatch's part of the disk, and what may go: ${record.usage.map((r) => `${USE_WORDS[r.id]} ${bytesWords(r.bytes)}${r.removable > 0 ? ` (${bytesWords(r.removable)} may go)` : ""}`).join(", ")}` });
	if (record.images) {
		const { remove, more, kept } = record.images;
		const stays = Object.entries(kept).map(keptLine).join(", ");
		lines.push({ ok: true, label: `job images it would remove: ${remove.length === 0 ? "none" : `${remove.map((r) => r.name).join(", ")}${more > 0 ? ` and ${more} more` : ""}`}${stays ? `; it keeps ${stays}` : ""}` });
	}
	return lines;
}
