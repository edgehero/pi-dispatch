/**
 * A machine keeps its own disk free (issue #1422, REQ-DISK-KEEPS-ITSELF-FREE, DES-DISK-CLEANS-ONLY-ITS-OWN): it reads the free
 * space of every disk pi-dispatch writes to, cleans up below one mark, and below a second takes no new job until there is
 * room again.
 *
 *   PI_DISK_LOW_PERCENT       15  below this much free it cleans up at once, in the order `disk-plan.mjs` names; 0 never does
 *   PI_DISK_LOW_GB            30  the same in GB, where that is less; 0 is the percentage alone
 *   PI_DISK_CRITICAL_PERCENT   5  below this much free this worker alone takes no new job; 0 never holds one
 *   PI_DISK_CRITICAL_GB       10  the same in GB, where that is less; 0 is the percentage alone
 *   PI_BUILD_CACHE_KEEP_HOURS 72  build cache used within it stays
 *
 * Each disk has its own marks, in bytes (`diskMarks`), and each kind of thing goes only for the disk that holds it.
 *
 * THE LOW MARK WORKS AT `PI_SWEEP_INTERVAL_HOURS=0` TOO. That key says how often the retention sweeps run again while the
 * worker is up, by age; this answers a disk that fills, and has its own way off.
 *
 * NOT READ IS NOT FULL AND NOT EMPTY. A disk that does not answer changes nothing: it starts no cleaning, holds no job, and
 * ends no hold either. A hold ends when every disk that caused it was read with room again (`again`). One case ends it with
 * no reading: a Docker that answers and has no image left to measure with has just lost all its images, which is room.
 *
 * A HOLD OUTLIVES ITS WORKER (`host:disk-held:<host>`), or a restart between the two marks would start jobs on a disk that has
 * no room yet. The same row says when each disk was last told of: at most once a day, however often it comes and goes.
 *
 * THE HOLD is the worker's own (`consumer-supervision.mjs` `hold`), never `queue.pause()`, which is every machine's, and
 * never a person's pause. Its record, `host:disk:<host>`, names the cause and the scope in words a wider rule can take
 * over (issue #1580): `hold: { cause: "disk", scope: "host", since }`.
 */
import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";
import { DISK_USES, DISK_VOLUMES, diskMarks } from "./disk-marks.mjs";
import { DISK_STEPS, imageName } from "./disk-plan.mjs";
import { readDiskSpace } from "./disk-space.mjs";

export const DISK_TICK_MS = 5 * 60_000;
/** While a disk is low, or jobs are held. */
export const DISK_TICK_LOW_MS = 60_000;
/** The rest after every cleaning, before the disk's own next one: the disk is read every minute all the same. */
export const DISK_REST_MS = 15 * 60_000;
export const DISK_NOTICE_EVERY_MS = 24 * 3_600_000;
export const DISK_USAGE_EVERY_MS = 60 * 60_000;
export const DISK_TTL_S = 15 * 60;
export const DISK_HOLD = "disk";
export const DISK_HOLD_REASON = "disk-critical";
export const diskKey = (host) => `host:disk:${host}`;
/** The hold and the notices, which outlive the record above: a worker that is down for an hour comes back held. */
export const diskHeldKey = (host) => `host:disk-held:${host}`;
export const DISK_HELD_TTL_S = 2 * 86_400;
export const DISK_RECORD_VERSION = 1;
export const DISK_RECORD_MAX_BYTES = 16 * 1024;
export const DISK_STATES = Object.freeze(["ok", "low", "cleaning", "nothing-left", "not-read", "off"]);
/** The images a record names; the rest is a number. */
export const DISK_IMAGES_SAID = 32;
const PATH_READ_MS = 5_000;
const REST_MIN_MS = 1_000;
const REST_MAX_MS = 30_000;
const START_WAIT_MS = 20_000;
const SANDBOX_PASSES = 10;
const SANDBOX_PASS_REST_MS = 10_000;
const WALK_BUDGET_MS = 10_000;
const VALKEY_MS = 2_000;
/** A look goes on after this long though a cleaning still runs, or a folder that hangs would keep a hold for ever. */
const CLEAN_WAIT_MS = 10 * 60_000;
/** A runtime that never answered for this long starts no job, so its disk holds none of the other's back. */
const SILENT_MS = 86_400_000;
const RUNTIMES = Object.freeze(["docker", "podman"]);

const within = (promise, ms) => {
	let timer;
	return Promise.race([Promise.resolve(promise).catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, ms, null); })]).finally(() => clearTimeout(timer));
};

/**
 * A read that never comes back holds one of the process's few file threads, so a place whose last read is still out is not
 * asked again: it answers `null`, not read.
 */
function once() {
	const out = new Set();
	return (key, read, ms) => {
		if (out.has(key)) return Promise.resolve(null);
		out.add(key);
		const reading = Promise.resolve().then(read).finally(() => out.delete(key));
		return within(reading, ms);
	};
}
const readFolder = once(), readTree = once();

/** Whether `v` was read and has less than its `mark` free (`clean`, `hold` or `full`, `diskMarks`). */
export function below(v, mark, settings) {
	if (!v?.read) return false;
	// A daemon with no room does not say how large its disk is: below every mark that is on.
	if (v.total === null) return mark === "full" || settings[mark === "clean" ? "low" : "critical"] > 0;
	return v.free < diskMarks(v.total, settings)[mark];
}
/** Whether a disk that caused a hold has room again. */
const hasRoom = (v, settings) => v?.read === true && v.total !== null && v.free >= diskMarks(v.total, settings).again;

/** The bytes on disk of a folder's whole tree, links not followed, or null where it could not all be read by `until`. */
export const treeBytes = (path, { until = performance.now() + WALK_BUDGET_MS, clock = () => performance.now() } = {}) => readTree(path, () => walk(path, until, clock), Math.max(1, until - clock()) + 1_000);
async function walk(path, until, clock) {
	let bytes = 0;
	const todo = [path];
	while (todo.length > 0) {
		const at = todo.pop();
		if (clock() > until) return null;
		try {
			const st = await lstat(at);
			bytes += (st.blocks ?? 0) * 512;
			if (st.isDirectory()) for await (const entry of await opendir(at)) {
				if (clock() > until) return null;
				if (entry.isDirectory()) todo.push(join(at, entry.name));
				else bytes += ((await lstat(join(at, entry.name)).catch(() => null))?.blocks ?? 0) * 512;
			}
		} catch (error) {
			// Gone since it was listed is nothing; anything else is a tree not read.
			if (error?.code !== "ENOENT") return null;
		}
	}
	return bytes;
}

/**
 * Every disk's free space: `[{ id, read, free, total, device, unmeasured? }]`, `free` and `total` in bytes (`total` null for a
 * daemon with no room), `device` the disk's number on this machine, `unmeasured` a daemon with no image to measure with.
 */
export async function readVolumes({ paths, docker, readPath = readDiskSpace, pathReadMs = PATH_READ_MS }) {
	const none = { read: false, free: null, total: null, device: null };
	const one = async ({ id, path }) => {
		const got = await readFolder(path, () => readPath(path), pathReadMs);
		return got && typeof got.totalBytes === "bigint" ? { id, read: true, free: Number(got.availableBytes), total: Number(got.totalBytes), device: got.device ?? null } : { id, ...none };
	};
	const theirs = async () => {
		const got = await Promise.resolve().then(() => docker.free()).catch(() => null);
		if (got === null) return { id: "docker", ...none };
		if (got.unmeasured) return { id: "docker", ...none, unmeasured: true };
		return { id: "docker", read: true, free: got.full ? 0 : got.availableBytes, total: got.full ? null : got.totalBytes, device: null };
	};
	return Promise.all([...paths.map(one), ...(docker ? [theirs()] : [])]);
}

export function makeDiskGuard({
	settings,
	// `[{ id, path }]`: what this worker writes to on the machine itself.
	paths,
	// disk-docker.mjs, or null where no venue of this worker runs on Docker.
	docker = null,
	readPath = readDiskSpace,
	// `() => plan` (`readImagePlan`), or null with `docker`.
	readPlan = null,
	// `(ids) => {}`: drop record entries whose image is gone.
	forget = () => {},
	// `({ stopped, early }) => pass` (sandbox-store.mjs), and `({ stopped }) => {}` for the stores past their own days.
	reapSandboxes = async () => ({ more: false, reaped: 0 }),
	reapRunFiles = async () => {},
	// `async () => (name, manifest) => boolean`: whether a kept run must stay although its window may go; throws where unknown.
	sandboxHolds,
	// `() => usage split without the images`, asked once an hour and after a cleaning (`readUsage` in start.mjs).
	readUsage = async () => [],
	// `{ hold(reason), release(reason) }`, read late: the worker is made after the first look.
	supervisor = () => null,
	// Issue #1567: `() => {}`, close every sandbox that waits paused for an answer: each holds its files on this disk.
	closePaused = () => {},
	activity = null,
	publish = async () => {},
	// The row that outlives this worker: `{ since, volumes, noticed, silent }` or null where there is none; a throw is "not read yet".
	readHeld = async () => null,
	writeHeld = async () => {},
	// `({ since, volumes })`, one of the `volumes` a disk.
	notice = () => {},
	// After each look, with whether anything of Docker answered: the lost jobs wait for it (host-outage.mjs).
	afterLook = () => {},
	log = () => {},
	now = () => Date.now(),
	clock = () => performance.now(),
	sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
	setTimeoutFn = setTimeout,
	clearTimeoutFn = clearTimeout,
}) {
	const { low, critical, cacheHours } = settings;
	let volumes = [], state = "not-read", timer = null, stopped = false;
	let since = null;
	const heldBy = new Set();
	// When each disk was last told of; the previous worker's hold until the first look judged it; whether its row was read.
	const noticed = new Map();
	// Since when a runtime's disk was not read, by its id.
	const silent = new Map();
	const silentADay = (id) => now() - (silent.get(id) ?? Infinity) >= SILENT_MS;
	let before = null, recalled = false, unsaid = false;
	let cleaning = null, restUntil = 0, last = null, usage = null, usageAt = -Infinity, images = null, imagesUnread = null, ticking = null;

	const isLow = (...ids) => volumes.some((v) => (ids.length === 0 || ids.includes(v.id)) && below(v, "clean", settings));

	/** What the worker before this one left: its hold, and what a person was told. Asked again where Valkey did not say. */
	async function recall() {
		if (recalled) return;
		const got = await within(Promise.resolve().then(readHeld).then((row) => ({ row })), VALKEY_MS);
		if (got === null) return;
		recalled = true;
		for (const [id, at] of Object.entries(got.row?.noticed ?? {})) if (!(noticed.get(id) >= at)) noticed.set(id, at);
		for (const [id, at] of Object.entries(got.row?.silent ?? {})) silent.set(id, Math.min(at, silent.get(id) ?? at));
		if (got.row?.since && critical > 0) before = { since: got.row.since, volumes: got.row.volumes };
	}
	async function keepHeld() {
		// Written while it holds, so that the row stays, and once more after it ends.
		if (since === null && !unsaid) return;
		const said = await within(Promise.resolve().then(() => writeHeld({ since, volumes: [...heldBy], noticed: Object.fromEntries(noticed), silent: Object.fromEntries(silent) })).then(() => true), VALKEY_MS);
		if (said) unsaid = false;
	}
	// Docker's own disk has no number here; on a machine it shares, it has the very size of a folder's.
	let dockerTotal = null;
	const sizeOf = (v) => (v.id === "docker" ? v.total ?? dockerTotal : v.total);
	const sameDisk = (a, b) => a.id === b.id || (a.device !== null && a.device === b.device) || ((a.id === "docker") !== (b.id === "docker") && sizeOf(a) !== null && sizeOf(a) === sizeOf(b));
	/** One notice a disk a day: by the disk, whichever of its folders was read first. */
	function tellOf(full) {
		const at = now(), fresh = [];
		for (const v of full) {
			const all = volumes.filter((o) => sameDisk(v, o));
			const told = all.some((o) => at - (noticed.get(o.id) ?? -Infinity) < DISK_NOTICE_EVERY_MS);
			if (!told) fresh.push(v.id);
			if (!told) for (const o of all) noticed.set(o.id, at);
		}
		if (fresh.length > 0) try { notice({ since, volumes: fresh }); } catch { /* a notice never decides anything */ }
	}
	function begin(at, ids, told) {
		since = at;
		unsaid = true;
		supervisor()?.hold(DISK_HOLD);
		log("disk_hold", { reason: DISK_HOLD_REASON, volumes: ids, ...(told ? {} : { resumed: true }) });
	}

	/** Read every disk (`own`: the machine's own alone), and take or end the hold on what it says. */
	async function look({ own = false } = {}) {
		const read = await readVolumes({ paths, docker: own ? null : docker, readPath });
		volumes = own ? [...read, ...volumes.filter((v) => v.id === "docker")] : read;
		dockerTotal = volumes.find((v) => v.id === "docker")?.total ?? dockerTotal;
		if (stopped) return volumes;
		// One with no image to measure with does answer.
		if (!own) for (const v of volumes.filter((row) => RUNTIMES.includes(row.id))) {
			if (v.read || v.unmeasured) silent.delete(v.id);
			else if (!silent.has(v.id)) silent.set(v.id, now());
		}
		if (!own) try { afterLook({ volumes }); } catch { /* its own */ }
		if (before !== null && !own) {
			// Taken over until each disk that caused it has room: a restart ends no hold, and is no second notice.
			const still = volumes.filter((v) => before.volumes.includes(v.id) && !hasRoom(v, settings));
			for (const v of still) heldBy.add(v.id);
			if (still.length > 0 && since === null) begin(before.since, still.map((v) => v.id), false);
			else if (still.length > 0) since = Math.min(since, before.since);
			else unsaid = true;
			before = null;
		}
		const full = volumes.filter((v) => below(v, "hold", settings));
		// One that fills during a hold is told of as one that begins it.
		const fresh = full.filter((v) => !heldBy.has(v.id));
		for (const v of full) heldBy.add(v.id);
		if (full.length > 0) {
			if (since === null) begin(now(), full.map((v) => v.id), true);
			if (fresh.length > 0) tellOf(fresh);
		} else if (since !== null) {
			for (const id of [...heldBy]) {
				const v = volumes.find((row) => row.id === id);
				// Only a reading that shows room: that no image is left to measure with says nothing of it.
				if (hasRoom(v, settings) || silentADay(id)) heldBy.delete(id);
			}
			if (heldBy.size === 0) {
				log("disk_hold_ended", { ms: now() - since });
				since = null;
				unsaid = true;
				supervisor()?.release(DISK_HOLD);
			}
		}
		// At each look of a hold, not at its beginning alone: a job that runs on may ask, and wait, later.
		if (since !== null) try { closePaused(); } catch { /* its own */ }
		return volumes;
	}

	/** Wait while a job's container starts (issue #1023), at most `START_WAIT_MS`, then rest as long as the last step took. */
	async function pace(took) {
		for (let left = Math.min(REST_MAX_MS, Math.max(REST_MIN_MS, took)); left > 0 && !stopped; left -= 250) await sleep(Math.min(250, left));
		for (let left = START_WAIT_MS; left > 0 && !stopped && (activity?.starting?.() ?? 0) > 0; left -= 250) await sleep(250);
	}

	async function sandboxesStep({ enough, only, tally }) {
		for (let pass = 0; pass < SANDBOX_PASSES && !stopped && !(await enough("sandboxes")); pass++) {
			// Read for each pass: a question asked meanwhile holds its run.
			let holds;
			try { holds = await sandboxHolds(); } catch { log("disk_clean_skipped", { step: "sandboxes", reason: "open-questions-unread" }); return; }
			const got = await reapSandboxes({ stopped: () => stopped, early: { holds: (name, manifest) => holds(name, manifest) || (only !== null && !only.sandboxes.has(name)), enough: () => enough("sandboxes") } });
			tally.sandboxes += got?.reaped ?? 0;
			if (!got?.more && !got?.busy) return;
			await pace(SANDBOX_PASS_REST_MS);
		}
	}

	async function imagesStep({ enough, only, tally }) {
		const tried = new Set();
		for (;;) {
			if (stopped || (await enough("images"))) return;
			// PLANNED AGAIN before each: a name, a container or a tick that came since holds its image.
			const plan = await readPlan();
			if (plan.unread) { log("disk_clean_skipped", { step: "images", reason: `${plan.unread}-unread` }); return; }
			images = { remove: plan.remove, keep: plan.keep };
			imagesUnread = null;
			const gone = Object.keys(plan.marks).filter((id) => !plan.present.has(id));
			if (gone.length > 0) forget(gone);
			const row = plan.remove.find((r) => !tried.has(r.id) && (only === null || only.images.has(r.id)));
			if (row === undefined || stopped) return;
			tried.add(row.id);
			const from = clock();
			const outcome = await docker.remove(row);
			if (outcome === "removed") {
				tally.images += 1;
				images = { ...images, remove: images.remove.filter((r) => r.id !== row.id) };
			}
			log("disk_image", { image: row.id.slice(7, 19), family: row.family, release: row.release, outcome });
			if (outcome === "full" || outcome === "unread") return;
			await pace(clock() - from);
		}
	}

	/**
	 * One cleaning, in the issue's order, looking after each step whether there is room again (`enough`; never, for a
	 * person's own Clean up). `steps` limits it, `only` to exactly what a person's preview named.
	 */
	const roomAgain = async (step) => {
		// Only a full disk that holds the thing counts: taking it from another gives the full one nothing.
		const at = step === "sandboxes" ? ["sandboxes"] : step === "run-files" ? ["artifacts"] : ["docker"];
		await look({ own: !at.includes("docker") });
		return !isLow(...at);
	};
	const shownState = () => (low === 0 && critical === 0 ? "off" : isLow() ? (restUntil > now() ? "nothing-left" : "low") : volumes.every((v) => !v.read) ? "not-read" : "ok");
	function clean({ why, enough: asked = roomAgain, steps = DISK_STEPS, only = null }) {
		cleaning ??= (async () => {
			const enough = async (step) => {
				const done = await asked(step);
				await say();
				return done;
			};
			const tally = { sandboxes: 0, images: 0, cacheBytes: 0 };
			const at = now();
			state = "cleaning";
			await say();
			try {
				if (steps.includes("sandboxes")) await sandboxesStep({ enough, only, tally });
				if (steps.includes("run-files") && !stopped && !(await enough("run-files"))) await reapRunFiles({ stopped: () => stopped });
				if (docker && steps.includes("images")) await imagesStep({ enough, only, tally });
				if (docker && steps.includes("build-cache") && !stopped && !(await enough("build-cache"))) tally.cacheBytes = (await docker.pruneCache(cacheHours))?.freedBytes ?? 0;
			} catch (error) {
				log("disk_clean_failed", { code: typeof error?.code === "string" ? error.code : "error" });
			}
			const did = tally.sandboxes + tally.images + tally.cacheBytes > 0;
			if (did || why !== "low") last = { at, why, ...tally };
			if (did || why === "person") log("disk_cleaned", { why, ...tally });
			// A timed sweep that found nothing holds no cleaning back: it takes images alone, whatever the disk says.
			if (did || why !== "sweep") restUntil = now() + DISK_REST_MS;
			// `docker system df` reads for seconds: again only where something went.
			if (did) usageAt = -Infinity;
		})().finally(async () => {
			cleaning = null;
			state = shownState();
			await say();
		});
		return cleaning;
	}

	function record() {
		const hold = since === null ? null : { cause: DISK_HOLD, scope: "host", reason: DISK_HOLD_REASON, since, volumes: [...heldBy] };
		const kept = {};
		for (const row of images?.keep ?? []) {
			const why = row.by?.what ? `named-${row.by.what}` : row.reason;
			kept[why] = (kept[why] ?? 0) + 1;
		}
		const remove = (images?.remove ?? []).map((row) => ({ name: imageName(row), why: row.why }));
		return { v: DISK_RECORD_VERSION, at: now(), settings: { low, critical, lowGb: settings.lowGb, criticalGb: settings.criticalGb, cacheHours }, state, hold, volumes: volumes.map(({ id, read, free, total, unmeasured }) => ({ id, read, free, total, ...(unmeasured ? { unmeasured } : {}) })), usage, imagesUnread, images: images === null ? null : { remove: remove.slice(0, DISK_IMAGES_SAID), more: Math.max(0, remove.length - DISK_IMAGES_SAID), kept }, last };
	}
	async function say() {
		try { await publish(record()); } catch { /* shown, never decided on */ }
	}

	async function tickOnce() {
		await recall();
		await look();
		if (stopped) return;
		if (isLow() && cleaning === null && now() >= restUntil) {
			let wait;
			await Promise.race([clean({ why: "low" }), new Promise((resolve) => { wait = setTimeoutFn(resolve, CLEAN_WAIT_MS); wait?.unref?.(); })]);
			clearTimeoutFn(wait);
			if (stopped) return;
			// Read once more: what it says now is what is shown and what ends a hold.
			await look();
		}
		if (stopped) return;
		await keepHeld();
		if (cleaning === null) state = shownState();
		if (clock() - usageAt >= DISK_USAGE_EVERY_MS) {
			usageAt = clock();
			const plan = docker && readPlan ? await readPlan().catch(() => ({ unread: "docker" })) : null;
			images = plan === null || plan.unread ? null : { remove: plan.remove, keep: plan.keep };
			imagesUnread = plan?.unread ?? null;
			usage = await readUsage({ plan: images }).catch(() => null);
		}
		await say();
	}
	const tick = () => (ticking ??= tickOnce().catch((error) => log("disk_look_failed", { code: typeof error?.code === "string" ? error.code : "error" })).finally(() => { ticking = null; }));
	function arm() {
		if (stopped) return;
		timer = setTimeoutFn(() => void tick().finally(arm), isLow() || since !== null ? DISK_TICK_LOW_MS : DISK_TICK_MS);
		timer?.unref?.();
	}
	return {
		/** The first look, before the worker takes a job: a machine that starts full starts held. Never cleans, never throws. */
		async first() {
			try {
				await recall();
				await look();
				await keepHeld();
			} catch { /* the next look says it */ }
		},
		/** The worker exists: a hold the first look took is put on it. Synchronous, before its loop's first fetch. */
		attach() {
			if (since !== null) supervisor()?.hold(DISK_HOLD);
		},
		start() {
			void tick().finally(arm);
		},
		tick,
		/** The timed sweep's part: images whose time is over go above the low mark too. */
		sweep: async () => {
			if (docker && readPlan && cleaning === null) await clean({ why: "sweep", enough: async () => stopped, steps: ["images"] });
		},
		/** A person's Clean up, of exactly what their preview named; false where one runs already. */
		cleanNow(only) {
			if (cleaning !== null || stopped) return false;
			void clean({ why: "person", enough: async () => stopped, only }).then(() => tick());
			return true;
		},
		running: () => cleaning !== null,
		held: () => since !== null,
		/**
		 * Whether an image may not be pulled onto this machine: held for a disk that says how full it is, or does not answer. A Docker that
		 * only has no image left to measure its disk with is no such one: the pull is what lets the next look read it, and end the hold.
		 */
		pullHeld: () => since !== null && [...heldBy].some((id) => volumes.find((v) => v.id === id)?.unmeasured !== true),
		/** Whether a disk has no room at all, by the last look: less than 1% or 2 GB free, and never above the hold's mark. */
		full: () => volumes.some((v) => below(v, "full", settings)),
		record,
		async close() {
			stopped = true;
			clearTimeoutFn(timer);
			await Promise.race([Promise.all([cleaning, ticking]), new Promise((resolve) => setTimeout(resolve, 5_000).unref?.())]);
		},
	};
}

const count = (v) => Number.isSafeInteger(v) && v >= 0;
const IMAGE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._+/:@-]{0,254}$/;
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A machine's published disk record through its closed shape, or null: a reader shows nothing it does not know. */
export function parseDiskRecord(raw) {
	if (typeof raw !== "string" || raw.length > DISK_RECORD_MAX_BYTES) return null;
	let v;
	try { v = JSON.parse(raw); } catch { return null; }
	if (!object(v) || v.v !== DISK_RECORD_VERSION || !count(v.at) || !DISK_STATES.includes(v.state) || !object(v.settings) || !["low", "critical", "lowGb", "criticalGb", "cacheHours"].every((k) => count(v.settings[k]))) return null;
	const volumes = (Array.isArray(v.volumes) ? v.volumes : []).filter((r) => DISK_VOLUMES.includes(r?.id) && typeof r.read === "boolean" && (!r.read || (count(r.free) && (r.total === null || count(r.total))))).map((r) => ({ id: r.id, read: r.read, free: r.read ? r.free : null, total: r.read ? r.total : null, ...(!r.read && r.unmeasured === true ? { unmeasured: true } : {}) }));
	const usage = Array.isArray(v.usage) ? v.usage.filter((r) => DISK_USES.includes(r?.id) && (r.bytes === null || count(r.bytes)) && (r.removable === null || count(r.removable))).map((r) => ({ id: r.id, bytes: r.bytes, removable: r.removable })) : null;
	const hold = object(v.hold) && v.hold.cause === DISK_HOLD && v.hold.scope === "host" && count(v.hold.since) ? { cause: DISK_HOLD, scope: "host", reason: DISK_HOLD_REASON, since: v.hold.since, volumes: (Array.isArray(v.hold.volumes) ? v.hold.volumes : []).filter((id) => DISK_VOLUMES.includes(id)) } : null;
	const kept = {};
	for (const [k, n] of Object.entries(object(v.images?.kept) ? v.images.kept : {})) if (/^[a-z-]{1,32}$/.test(k) && count(n)) kept[k] = n;
	const last = object(v.last) && count(v.last.at) && ["low", "sweep", "person"].includes(v.last.why) && ["sandboxes", "images", "cacheBytes"].every((k) => count(v.last[k])) ? { at: v.last.at, why: v.last.why, sandboxes: v.last.sandboxes, images: v.last.images, cacheBytes: v.last.cacheBytes } : null;
	return { at: v.at, settings: { low: v.settings.low, critical: v.settings.critical, lowGb: v.settings.lowGb, criticalGb: v.settings.criticalGb, cacheHours: v.settings.cacheHours }, state: v.state, hold, volumes, usage, imagesUnread: /^[a-z-]{1,32}$/.test(v.imagesUnread ?? "") ? v.imagesUnread : null, images: object(v.images) && Array.isArray(v.images.remove) && count(v.images.more) ? { remove: v.images.remove.slice(0, DISK_IMAGES_SAID).filter((r) => IMAGE_NAME_RE.test(r?.name ?? "") && ["dangling", "superseded"].includes(r.why)).map((r) => ({ name: r.name, why: r.why })), more: v.images.more, kept } : null, last };
}

/** The row a hold outlives its worker by, through its closed shape, or null. */
export function parseDiskHeld(raw) {
	let v;
	try { v = JSON.parse(raw); } catch { return null; }
	if (!object(v) || !(v.since === null || count(v.since)) || !Array.isArray(v.volumes) || !object(v.noticed)) return null;
	const times = (row) => Object.fromEntries(Object.entries(object(row) ? row : {}).filter(([id, at]) => DISK_VOLUMES.includes(id) && count(at)));
	return { since: v.since, volumes: v.volumes.filter((id) => DISK_VOLUMES.includes(id)), noticed: times(v.noticed), silent: times(v.silent) };
}

const gb = (n) => (n >= 1e10 ? `${Math.round(n / 1e9)} GB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
/** A use's room in words, `not read` for one that was not. */
export const bytesWords = (n) => (n === null ? "not read" : gb(n));

/** `96 GB free of 460 GB (20%)`, in the units a person reads a disk in; `not read` for one that was not. */
export function volumeWords(v) {
	if (v.unmeasured) return "free space not known, since Docker has no image left to measure it with";
	if (!v.read) return "free space not read";
	return v.total === null ? "no space left" : `${gb(v.free)} free of ${gb(v.total)} (${Math.floor((v.free * 100) / v.total)}%)`;
}
