import { statfs } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { artifactsDirPath, defaultSandboxDir, jobsDirPath, logsDirPath, nonNegativeInt } from "./config.mjs";
import { DISK_CRITICAL_PERCENT, DISK_LOW_PERCENT, DISK_PERCENT_MAX } from "./disk-marks.mjs";

// bavail, not bfree: reserved blocks are not room this worker's account can use.
// BigInts keep large filesystems exact until the display rounds down to MiB.
export async function readDiskSpace(path, { statfsFn = statfs } = {}) {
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
		};
	}
}

const MIB = 1024n * 1024n;

/** One of the two marks as the worker reads it; its default where the value is one the worker refuses to boot on. */
const markOf = (env, key, fallback) => {
	try { return nonNegativeInt(env, key, fallback, DISK_PERCENT_MAX); } catch { return fallback; }
};

/** Read-only advisory checks. The worker's own readings decide what it cleans and whether it starts a job (disk-guard.mjs). */
export async function diskSpaceChecks(env, { cwd = process.cwd(), read = readDiskSpace } = {}) {
	const stores = [
		["PI_JOBS_DIR", jobsDirPath(env)],
		["PI_SANDBOX_DIR", env.PI_SANDBOX_DIR || defaultSandboxDir(env)],
		["PI_LOGS_DIR", logsDirPath(env)],
		["PI_ARTIFACTS_DIR", artifactsDirPath(env)],
	];
	const mark = markOf(env, "PI_DISK_LOW_PERCENT", DISK_LOW_PERCENT), critical = markOf(env, "PI_DISK_CRITICAL_PERCENT", DISK_CRITICAL_PERCENT);
	const worker = [mark > 0 ? `below ${mark}% the worker removes what pi-dispatch may remove` : null, critical > 0 ? `below ${critical}% it starts no new job` : null].filter(Boolean).join(", and ");
	const checks = [];
	for (const [key, path] of stores) {
		try {
			const { totalBytes, availableBytes, ancestor } = await read(resolve(cwd, path));
			if (typeof totalBytes !== "bigint" || typeof availableBytes !== "bigint" || totalBytes <= 0n || availableBytes < 0n || availableBytes > totalBytes) throw new Error("unreadable filesystem capacity");
			const low = availableBytes * 100n < totalBytes * BigInt(mark || DISK_LOW_PERCENT);
			const tenths = availableBytes * 1000n / totalBytes;
			checks.push({
				ok: !low,
				...(low ? { warn: true, fix: `free space on this filesystem${worker ? `; ${worker}` : ""}` } : {}),
				label: `${key} filesystem: ${availableBytes / MIB} MiB available to this account of ${totalBytes / MIB} MiB (${tenths / 10n}.${tenths % 10n}% free)${ancestor ? "; directory absent, measured its nearest existing ancestor" : ""}${low ? `; below ${mark || DISK_LOW_PERCENT}% free` : ""}`,
			});
		} catch {
			// No raw error: a filesystem error can carry a private path. Keep the
			// other stores readable even when this one cannot be measured.
			checks.push({ ok: false, warn: true, label: `${key} filesystem: free space could not be read`, fix: "run doctor as the worker account and check this directory's filesystem; free space is unknown, not zero" });
		}
	}
	return checks;
}
