import { statfs } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { artifactsDirPath, defaultSandboxDir, jobsDirPath, logsDirPath } from "./config.mjs";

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

/** Read-only advisory checks. These never decide whether a worker may start a job. */
export async function diskSpaceChecks(env, { cwd = process.cwd(), read = readDiskSpace } = {}) {
	const stores = [
		["PI_JOBS_DIR", jobsDirPath(env)],
		["PI_SANDBOX_DIR", env.PI_SANDBOX_DIR || defaultSandboxDir(env)],
		["PI_LOGS_DIR", logsDirPath(env)],
		["PI_ARTIFACTS_DIR", artifactsDirPath(env)],
	];
	const checks = [];
	for (const [key, path] of stores) {
		try {
			const { totalBytes, availableBytes, ancestor } = await read(resolve(cwd, path));
			if (typeof totalBytes !== "bigint" || typeof availableBytes !== "bigint" || totalBytes <= 0n || availableBytes < 0n || availableBytes > totalBytes) throw new Error("unreadable filesystem capacity");
			const low = availableBytes * 100n < totalBytes * 15n;
			const tenths = availableBytes * 1000n / totalBytes;
			checks.push({
				ok: !low,
				...(low ? { warn: true, fix: "free space on this filesystem; this check does not clean up files or pause jobs" } : {}),
				label: `${key} filesystem: ${availableBytes / MIB} MiB available to this account of ${totalBytes / MIB} MiB (${tenths / 10n}.${tenths % 10n}% free)${ancestor ? "; directory absent, measured its nearest existing ancestor" : ""}${low ? "; below 15% free" : ""}`,
			});
		} catch {
			// No raw error: a filesystem error can carry a private path. Keep the
			// other stores readable even when this one cannot be measured.
			checks.push({ ok: false, warn: true, label: `${key} filesystem: free space could not be read`, fix: "run doctor as the worker account and check this directory's filesystem; free space is unknown, not zero" });
		}
	}
	return checks;
}
