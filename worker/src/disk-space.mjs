import { stat, statfs } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { artifactsDirPath, defaultSandboxDir, jobsDirPath, logsDirPath, nonNegativeInt } from "./config.mjs";
import { DISK_CRITICAL_GB, DISK_CRITICAL_PERCENT, DISK_GB_MAX, DISK_LOW_GB, DISK_LOW_PERCENT, DISK_PERCENT_MAX, diskMarks, holdAsked, markWords } from "./disk-marks.mjs";

// bavail, not bfree: reserved blocks are not room this worker's account can use.
// BigInts keep large filesystems exact until the display rounds down to MiB. `device` is the disk's own number, null where
// it was not read: two folders of one disk are one disk.
export async function readDiskSpace(path, { statfsFn = statfs, statFn = stat } = {}) {
	const requested = resolve(path);
	let current = requested;
	for (;;) {
		let fs;
		try {
			fs = await statfsFn(current, { bigint: true });
		} catch (err) {
			// Setup may not have made a store yet. Only absence permits an ancestor
			// reading: permission or I/O errors must not become a healthy parent disk.
			const parent = dirname(current);
			if (err?.code !== "ENOENT" || parent === current) throw err;
			current = parent;
			continue;
		}
		if ([fs.bsize, fs.blocks, fs.bavail].some((n) => typeof n !== "bigint") || fs.bsize <= 0n || fs.blocks <= 0n || fs.bavail > fs.blocks) {
			throw new Error("unreadable filesystem capacity");
		}
		return {
			totalBytes: fs.blocks * fs.bsize,
			availableBytes: (fs.bavail > 0n ? fs.bavail : 0n) * fs.bsize,
			ancestor: current !== requested,
			device: await Promise.resolve(statFn(current)).then((s) => s.dev, () => null),
		};
	}
}

const MIB = 1024n * 1024n;

/** One of the two marks as the worker reads it; its default where the value is one the worker refuses to boot on. */
const markOf = (env, key, fallback, max) => {
	try { return nonNegativeInt(env, key, fallback, max); } catch { return fallback; }
};

/** Read-only advisory checks. The worker's own readings decide what it cleans and whether it starts a job (disk-guard.mjs). */
export async function diskSpaceChecks(env, { cwd = process.cwd(), read = readDiskSpace } = {}) {
	const stores = [
		["PI_JOBS_DIR", jobsDirPath(env)],
		["PI_SANDBOX_DIR", env.PI_SANDBOX_DIR || defaultSandboxDir(env)],
		["PI_LOGS_DIR", logsDirPath(env)],
		["PI_ARTIFACTS_DIR", artifactsDirPath(env)],
	];
	const settings = {
		low: markOf(env, "PI_DISK_LOW_PERCENT", DISK_LOW_PERCENT, DISK_PERCENT_MAX), lowGb: markOf(env, "PI_DISK_LOW_GB", DISK_LOW_GB, DISK_GB_MAX),
		critical: markOf(env, "PI_DISK_CRITICAL_PERCENT", DISK_CRITICAL_PERCENT, DISK_PERCENT_MAX), criticalGb: markOf(env, "PI_DISK_CRITICAL_GB", DISK_CRITICAL_GB, DISK_GB_MAX),
	};
	const worker = [settings.low > 0 ? `below ${markWords(settings.low, settings.lowGb)}, the worker removes what pi-dispatch may remove` : null, settings.critical > 0 ? `below ${markWords(settings.critical, settings.criticalGb)}, it starts no new job` : null].filter(Boolean).join("; ");
	// Said also where the worker never cleans: a disk that fills is a person's to know.
	const warn = settings.low > 0 ? settings : { ...settings, low: DISK_LOW_PERCENT, lowGb: DISK_LOW_GB };
	const checks = [];
	let lowered = null;
	for (const [key, path] of stores) {
		try {
			const { totalBytes, availableBytes, ancestor } = await read(resolve(cwd, path));
			if (typeof totalBytes !== "bigint" || typeof availableBytes !== "bigint" || totalBytes <= 0n || availableBytes < 0n || availableBytes > totalBytes) throw new Error("unreadable filesystem capacity");
			const asked = holdAsked(Number(totalBytes), settings);
			if (asked !== null) lowered ??= { asked, total: Number(totalBytes) };
			const low = Number(availableBytes) < diskMarks(Number(totalBytes), warn).clean;
			const tenths = availableBytes * 1000n / totalBytes;
			checks.push({
				ok: !low,
				...(low ? { warn: true, fix: `free space on this filesystem${worker ? `; ${worker}` : ""}` } : {}),
				label: `${key} filesystem: ${availableBytes / MIB} MiB available to this account of ${totalBytes / MIB} MiB (${tenths / 10n}.${tenths % 10n}% free)${ancestor ? "; directory absent, measured its nearest existing ancestor" : ""}${low ? `; below ${markWords(warn.low, warn.lowGb)}` : ""}`,
			});
		} catch {
			// No raw error: a filesystem error can carry a private path. Keep the
			// other stores readable even when this one cannot be measured.
			checks.push({ ok: false, warn: true, label: `${key} filesystem: free space could not be read`, fix: "run doctor as the worker account and check this directory's filesystem; free space is unknown, not zero" });
		}
	}
	if (lowered !== null) {
		const { asked, total } = lowered, { clean, hold } = diskMarks(total, settings), gb = (n) => `${Math.round(n / 1e8) / 10} GB`;
		checks.push({ ok: false, warn: true, label: `the settings ask for no new job below ${gb(asked)}, which is not under the clean-up mark of ${gb(clean)}: it starts none below ${gb(hold)}, on a disk of ${gb(total)}`, fix: "set PI_DISK_CRITICAL_PERCENT and PI_DISK_CRITICAL_GB so that they come out under PI_DISK_LOW_PERCENT and PI_DISK_LOW_GB" });
	}
	return checks;
}
