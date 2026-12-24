/**
 * A person's two requests about a machine's own disk (issue #1422, INT-HOST-REQUESTS): clean it up now, and say which images
 * pi-dispatch may remove. Each a plan, its digest, and an apply that reads everything again (`setup-contract.mjs` says each
 * plan's shape). Neither removes anything itself: a cleaning is the disk guard's, which plans once more at every step.
 */
import { createHash } from "node:crypto";
import { adoptImages, familyOfTag } from "./image-record.mjs";
import { DISK_LIMITS } from "./setup-contract.mjs";

const hash = (v) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
const shown = (row, family) => ({ id: row.id, tags: row.tags.slice(0, DISK_LIMITS.tagsListed), family });

/** `keeping` is `makeDiskKeeping`'s, `dir` the deployment folder that holds the image list. */
export function makeDiskOperations({ host, dir, keeping, cacheHours, now = Date.now }) {
	async function cleanPlan() {
		let seen;
		try { seen = await keeping.survey(); } catch { return refused("unavailable"); }
		if (seen.images === null && seen.sandboxes === null) return refused("images-unread");
		const all = seen.images ?? [];
		const images = all.slice(0, DISK_LIMITS.imagesListed);
		const counts = new Map();
		for (const row of seen.kept ?? []) {
			const by = row.by?.what ?? null, key = `${row.reason} ${by}`;
			counts.set(key, { reason: row.reason, by, count: (counts.get(key)?.count ?? 0) + 1 });
		}
		const plan = {
			running: keeping.guard.running(), images: images.map((r) => ({ ...shown(r, r.family), release: r.release ?? null })), more: all.length - images.length,
			sandboxes: seen.sandboxes?.length ?? null, kept: [...counts.values()].slice(0, DISK_LIMITS.keptListed), unread: seen.unread, usage: seen.usage, volumes: seen.volumes, cacheHours,
		};
		const cache = seen.usage?.find((r) => r.id === "build-cache")?.removable;
		if (images.length === 0 && !(plan.sandboxes > 0) && cache === 0 && seen.unread.length === 0) return { state: "unchanged", reason: "nothing-to-remove", plan };
		// What the apply hands the guard is no more than the person was shown.
		return { plan, ids: images.map((r) => r.id), sandboxes: seen.sandboxes ?? [], digest: hash({ op: "disk-clean", host, images: images.map((r) => [r.id, [...r.tags].sort()]), sandboxes: seen.sandboxes ?? [], cacheHours }) };
	}
	async function adoptPlan({ ids, adopted }) {
		let seen;
		try { seen = await keeping.imagesNow(); } catch { seen = null; }
		if (seen === null) return refused("images-unread");
		const rows = ids.map((id) => seen.images.find((r) => r.id === id));
		if (rows.some((r) => r === undefined)) return refused("image-gone");
		if (ids.some((id) => seen.marks[id]?.by === "pulled")) return refused("image-pulled");
		const said = (r) => shown(r, seen.marks[r.id]?.family ?? familyOfTag(r.tags[0]));
		// Ticked first, so one a person takes back is never past the end of the list.
		const free = seen.images.filter((r) => seen.marks[r.id]?.by !== "pulled").map((r) => ({ ...said(r), adopted: seen.marks[r.id] !== undefined })).sort((a, b) => Number(b.adopted) - Number(a.adopted));
		const plan = { adopted, images: rows.map(said), candidates: free.slice(0, DISK_LIMITS.imagesListed), more: Math.max(0, free.length - DISK_LIMITS.imagesListed) };
		if (rows.every((r) => (seen.marks[r.id] !== undefined) === adopted)) return { state: "unchanged", reason: "ready", plan };
		return { plan, rows, digest: hash({ op: "image-adopt", host, adopted, images: rows.map((r) => [r.id, [...r.tags].sort()]) }) };
	}
	const answer = (got) => (got.state ? got : { state: "planned", reason: "ready", digest: got.digest, plan: got.plan });
	return {
		"disk-clean": {
			plan: async () => answer(await cleanPlan()),
			async apply(_input, expected) {
				if (keeping.guard.running()) return { state: "unchanged", reason: "running" };
				const got = await cleanPlan();
				if (got.state) return got.state === "unchanged" ? { state: "unchanged", reason: got.reason } : got;
				if (got.digest !== expected) return refused("plan-stale");
				// Started, never awaited: it takes minutes, and the machine's own disk row says how it goes.
				return keeping.guard.cleanNow({ images: new Set(got.ids), sandboxes: new Set(got.sandboxes) }) ? { state: "applied", reason: "ready", effects: ["start-disk-clean"] } : { state: "unchanged", reason: "running" };
			},
		},
		"image-adopt": {
			plan: async (input) => answer(await adoptPlan(input)),
			async apply(input, expected) {
				const got = await adoptPlan(input);
				if (got.state) return got.state === "unchanged" ? { state: "unchanged", reason: got.reason } : got;
				if (got.digest !== expected) return refused("plan-stale");
				return adoptImages({ dir, rows: got.rows, adopted: input.adopted, now }).ok ? { state: "applied", reason: "ready", effects: ["write-image-list"] } : refused("unavailable");
			},
		},
	};
}
