/**
 * A machine keeps its own disk free (issue #1422, REQ-DISK-KEEPS-ITSELF-FREE, DES-DISK-CLEANS-ONLY-ITS-OWN): it reads the free
 * space of every disk pi-dispatch writes to, cleans up below one mark, and below a second takes no new job until there is
 * room again.
 *
 *   PI_DISK_LOW_PERCENT       15  below this much free it cleans up at once, in the order `disk-plan.mjs` names; 0 never does
 *   PI_DISK_CRITICAL_PERCENT   5  below this much free this worker alone takes no new job; 0 never holds one
 *   PI_BUILD_CACHE_KEEP_HOURS 72  build cache used within it stays
 *
 * THE LOW MARK WORKS AT `PI_SWEEP_INTERVAL_HOURS=0` TOO. That key says how often the retention sweeps run again while the
 * worker is up, by age; this answers a disk that fills, and has its own way off.
 *
 * NOT READ IS NOT FULL AND NOT EMPTY. A disk that does not answer changes nothing: it starts no cleaning, holds no job, and
 * ends no hold either. A hold ends on every disk that caused it being read above the low mark.
 *
 * THE HOLD is the worker's own (`consumer-supervision.mjs` `hold`), never `queue.pause()`, which is every machine's, and
 * never a person's pause. Its record, `host:disk:<host>`, names the cause and the scope in words a wider rule can take
 * over (issue #1580): `hold: { cause: "disk", scope: "host", since }`.
 */
import { lstat, opendir } from "node:fs/promises";
import { join } from "node:path";
import { DISK_USES, DISK_VOLUMES } from "./disk-marks.mjs";
import { DISK_STEPS, imageName } from "./disk-plan.mjs";
import { readDiskSpace } from "./disk-space.mjs";

export const DISK_TICK_MS = 5 * 60_000;
/** While a disk is low, or jobs are held. */
export const DISK_TICK_LOW_MS = 60_000;
/** After a cleaning that found nothing to remove, the next one: the disk is read every minute all the same. */
export const DISK_IDLE_CLEAN_MS = 15 * 60_000;
export const DISK_USAGE_EVERY_MS = 60 * 60_000;
export const DISK_TTL_S = 15 * 60;
export const DISK_HOLD = "disk";
export const DISK_HOLD_REASON = "disk-critical";
export const diskKey = (host) => `host:disk:${host}`;
export const DISK_RECORD_VERSION = 1;
export const DISK_RECORD_MAX_BYTES = 16 * 1024;
export const DISK_STATES = Object.freeze(["ok", "low", "cleaning", "nothing-left", "not-read", "off"]);
/** The images a record names; the rest is a number. */
export const DISK_IMAGES_SAID = 32;
const PATH_READ_MS = 5_000;
const IMAGES_A_TURN = 3;
const REST_MIN_MS = 1_000;
const REST_MAX_MS = 30_000;
const START_WAIT_MS = 20_000;
const SANDBOX_PASSES = 10;
const SANDBOX_PASS_REST_MS = 10_000;
const WALK_BUDGET_MS = 10_000;

const within = (promise, ms) => {
	let timer;
	return Promise.race([Promise.resolve(promise).catch(() => null), new Promise((resolve) => { timer = setTimeout(resolve, ms, null); })]).finally(() => clearTimeout(timer));
};

/** Whether `v` was read and has less than `percent` free. */
export const below = (v, percent) => v.read && percent > 0 && (v.total === null || v.free * 100 < v.total * percent);
/** The free space at which a hold ends: the low mark, or a little above the critical one where there is no low mark. */
export const resumePercent = ({ low, critical }) => (low > critical ? low : Math.min(100, critical + 5));

/** The bytes on disk of a folder's whole tree, links not followed, or null where it could not all be read by `until`. */
export async function treeBytes(path, { until = performance.now() + WALK_BUDGET_MS, clock = () => performance.now() } = {}) {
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

/** Every disk's free space: `[{ id, read, free, total }]`, `free` and `total` in bytes (`total` null for a daemon with no room). */
export async function readVolumes({ paths, docker, readPath = readDiskSpace, pathReadMs = PATH_READ_MS }) {
	const one = async ({ id, path }) => {
		const got = await within(Promise.resolve().then(() => readPath(path)), pathReadMs);
		return got && typeof got.totalBytes === "bigint" ? { id, read: true, free: Number(got.availableBytes), total: Number(got.totalBytes) } : { id, read: false, free: null, total: null };
	};
	const theirs = async () => {
		const got = await Promise.resolve().then(() => docker.free()).catch(() => null);
		if (got === null) return { id: "docker", read: false, free: null, total: null };
		return got.full ? { id: "docker", read: true, free: 0, total: null } : { id: "docker", read: true, free: got.availableBytes, total: got.totalBytes };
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
	activity = null,
	publish = async () => {},
	readPrevious = async () => null,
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
	let since = null, noticed = false;
	const heldBy = new Set();
	let cleaning = null, idleUntil = 0, last = null, usage = null, usageAt = -Infinity, images = null, ticking = null;

	const isLow = () => volumes.some((v) => below(v, low));
	/** A disk of the machine itself: a kept sandbox or a run's files give no room to Docker's own disk where that is a VM's. */
	const machineLow = () => volumes.some((v) => v.id !== "docker" && below(v, low));

	/** Read every disk (`own`: the machine's own alone), and take or end the hold on what it says. */
	async function look({ own = false } = {}) {
		const read = await readVolumes({ paths, docker: own ? null : docker, readPath });
		volumes = own ? [...read, ...volumes.filter((v) => v.id === "docker")] : read;
		if (stopped) return volumes;
		if (!own) try { afterLook({ volumes }); } catch { /* its own */ }
		const full = volumes.filter((v) => below(v, critical));
		for (const v of full) heldBy.add(v.id);
		if (full.length > 0) {
			if (since === null) {
				since = now();
				supervisor()?.hold(DISK_HOLD);
				// Issue #1567: "closes sleeping sandboxes" belongs here, once such sandboxes exist: a hold begins at this one place.
				log("disk_hold", { reason: DISK_HOLD_REASON, volumes: full.map((v) => v.id) });
				if (!noticed) {
					noticed = true;
					try { notice({ since, volumes: full.map((v) => v.id) }); } catch { /* a notice never decides anything */ }
				}
			}
		} else if (since !== null) {
			for (const id of [...heldBy]) {
				const v = volumes.find((row) => row.id === id);
				if (v?.read && !below(v, resumePercent(settings))) heldBy.delete(id);
			}
			if (heldBy.size === 0) {
				log("disk_hold_ended", { ms: now() - since });
				since = null;
				noticed = false;
				supervisor()?.release(DISK_HOLD);
			}
		}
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
			// PLANNED AGAIN before every few: a name, a container or a tick that came since holds its image.
			const plan = await readPlan();
			if (plan.unread) { log("disk_clean_skipped", { step: "images", reason: `${plan.unread}-unread` }); return; }
			images = { remove: plan.remove, keep: plan.keep };
			const gone = Object.keys(plan.marks).filter((id) => !plan.present.has(id));
			if (gone.length > 0) forget(gone);
			const turn = plan.remove.filter((r) => !tried.has(r.id) && (only === null || only.images.has(r.id))).slice(0, IMAGES_A_TURN);
			if (turn.length === 0) return;
			for (const row of turn) {
				if (stopped) return;
				tried.add(row.id);
				const from = clock();
				const outcome = await docker.remove(row);
				if (outcome === "removed") tally.images += 1;
				log("disk_image", { image: row.id.slice(7, 19), family: row.family, release: row.release, outcome });
				if (outcome === "full" || outcome === "unread") return;
				await pace(clock() - from);
			}
		}
	}

	/**
	 * One cleaning, in the issue's order, looking after each step whether there is room again (`enough`; never, for a
	 * person's own Clean up). `steps` limits it, `only` to exactly what a person's preview named.
	 */
	const roomAgain = async (step) => {
		const own = step === "sandboxes" || step === "run-files";
		await look({ own });
		return own ? !machineLow() : !isLow();
	};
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
			idleUntil = did ? 0 : now() + DISK_IDLE_CLEAN_MS;
			usageAt = -Infinity;
		})().finally(() => { cleaning = null; });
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
		return { v: DISK_RECORD_VERSION, at: now(), settings: { low, critical, cacheHours }, state, hold, volumes, usage, images: images === null ? null : { remove: remove.slice(0, DISK_IMAGES_SAID), more: Math.max(0, remove.length - DISK_IMAGES_SAID), kept }, last };
	}
	async function say() {
		try { await publish(record()); } catch { /* shown, never decided on */ }
	}

	async function tickOnce() {
		await look();
		if (stopped) return;
		if (isLow() && cleaning === null && now() >= idleUntil) await clean({ why: "low" });
		if (stopped) return;
		// Read once more after a cleaning: what it says now is what is shown and what ends a hold.
		if (last !== null && usageAt === -Infinity) await look();
		if (cleaning === null) state = low === 0 && critical === 0 ? "off" : isLow() ? (idleUntil > now() ? "nothing-left" : "low") : volumes.every((v) => !v.read) ? "not-read" : "ok";
		if (clock() - usageAt >= DISK_USAGE_EVERY_MS) {
			usageAt = clock();
			const plan = docker && readPlan ? await readPlan().catch(() => ({ unread: "docker" })) : null;
			images = plan === null || plan.unread ? null : { remove: plan.remove, keep: plan.keep };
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
				const before = await within(readPrevious(), 2_000);
				if (before?.hold?.since) noticed = true;
				await look();
				// A restart is no second notice, and no new start of the hold.
				if (since !== null && before?.hold?.since) since = Math.min(since, before.hold.since);
				else if (since === null) noticed = false;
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
		/** Whether a disk has no room at all, by the last look: less than 1% free. */
		full: () => volumes.some((v) => below(v, 1)),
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
	if (!object(v) || v.v !== DISK_RECORD_VERSION || !count(v.at) || !DISK_STATES.includes(v.state) || !object(v.settings) || !["low", "critical", "cacheHours"].every((k) => count(v.settings[k]))) return null;
	const volumes = (Array.isArray(v.volumes) ? v.volumes : []).filter((r) => DISK_VOLUMES.includes(r?.id) && typeof r.read === "boolean" && (!r.read || (count(r.free) && (r.total === null || count(r.total))))).map((r) => ({ id: r.id, read: r.read, free: r.read ? r.free : null, total: r.read ? r.total : null }));
	const usage = Array.isArray(v.usage) ? v.usage.filter((r) => DISK_USES.includes(r?.id) && (r.bytes === null || count(r.bytes)) && (r.removable === null || count(r.removable))).map((r) => ({ id: r.id, bytes: r.bytes, removable: r.removable })) : null;
	const hold = object(v.hold) && v.hold.cause === DISK_HOLD && v.hold.scope === "host" && count(v.hold.since) ? { cause: DISK_HOLD, scope: "host", reason: DISK_HOLD_REASON, since: v.hold.since, volumes: (Array.isArray(v.hold.volumes) ? v.hold.volumes : []).filter((id) => DISK_VOLUMES.includes(id)) } : null;
	const kept = {};
	for (const [k, n] of Object.entries(object(v.images?.kept) ? v.images.kept : {})) if (/^[a-z-]{1,32}$/.test(k) && count(n)) kept[k] = n;
	const last = object(v.last) && count(v.last.at) && ["low", "sweep", "person"].includes(v.last.why) && ["sandboxes", "images", "cacheBytes"].every((k) => count(v.last[k])) ? { at: v.last.at, why: v.last.why, sandboxes: v.last.sandboxes, images: v.last.images, cacheBytes: v.last.cacheBytes } : null;
	return { at: v.at, settings: { low: v.settings.low, critical: v.settings.critical, cacheHours: v.settings.cacheHours }, state: v.state, hold, volumes, usage, images: object(v.images) && Array.isArray(v.images.remove) && count(v.images.more) ? { remove: v.images.remove.slice(0, DISK_IMAGES_SAID).filter((r) => IMAGE_NAME_RE.test(r?.name ?? "") && ["dangling", "superseded"].includes(r.why)).map((r) => ({ name: r.name, why: r.why })), more: v.images.more, kept } : null, last };
}

const gb = (n) => (n >= 1e10 ? `${Math.round(n / 1e9)} GB` : n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`);
/** A use's room in words, `not read` for one that was not. */
export const bytesWords = (n) => (n === null ? "not read" : gb(n));

/** `96 GB free of 460 GB (20%)`, in the units a person reads a disk in; `not read` for one that was not. */
export function volumeWords(v) {
	if (!v.read) return "free space not read";
	return v.total === null ? "no space left" : `${gb(v.free)} free of ${gb(v.total)} (${Math.floor((v.free * 100) / v.total)}%)`;
}
