import test from "node:test";
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { artifactsDirPath, defaultSandboxDir, jobsDirPath, logsDirPath } from "../src/config.mjs";
import { diskSpaceChecks, readDiskSpace } from "../src/disk-space.mjs";

const MIB = 1024n ** 2n;
const capacity = (available = 50n, total = 100n) => ({ totalBytes: total * MIB, availableBytes: available * MIB, ancestor: false });
const env = { PI_JOBS_DIR: "/srv/jobs", PI_SANDBOX_DIR: "/srv/sandboxes", PI_LOGS_DIR: "/srv/logs", PI_ARTIFACTS_DIR: "/srv/artifacts" };

test("filesystem capacity uses blocks available to this account and exact bigint arithmetic", async () => {
	const calls = [];
	const result = await readDiskSpace("/srv/jobs", { statFn: async () => ({ dev: 7 }), statfsFn: async (...args) => {
		calls.push(args);
		return { bsize: 4096n, blocks: 2n ** 60n, bavail: 2n ** 59n, bfree: 2n ** 60n };
	} });
	assert.deepEqual(calls, [[resolve("/srv/jobs"), { bigint: true }]]);
	assert.deepEqual(result, { totalBytes: 2n ** 72n, availableBytes: 2n ** 71n, ancestor: false, device: 7 });
});

test("an absent directory measures the nearest existing ancestor, with no writes", async () => {
	const calls = [];
	const result = await readDiskSpace("/srv/jobs/new", { statfsFn: async (path) => {
		calls.push(path);
		if (path !== resolve("/srv")) throw Object.assign(new Error("absent"), { code: "ENOENT" });
		return { bsize: 1n, blocks: 100n, bavail: 20n };
	} });
	assert.deepEqual(calls, ["/srv/jobs/new", "/srv/jobs", "/srv"].map((p) => resolve(p)));
	assert.equal(result.ancestor, true);
	assert.equal(result.availableBytes, 20n);
});

test("permission and I/O failures never fall back to another filesystem", async () => {
	for (const code of ["EACCES", "EIO", "ENOTDIR", "ENOSYS"]) {
		let calls = 0;
		await assert.rejects(readDiskSpace("/srv/jobs", { statfsFn: async () => {
			calls++;
			throw Object.assign(new Error("private path"), { code });
		} }), { code });
		assert.equal(calls, 1);
	}
	await assert.rejects(readDiskSpace(resolve("/"), { statfsFn: async () => { throw Object.assign(new Error("absent"), { code: "ENOENT" }); } }));
});

test("negative available blocks mean full; malformed and zero-size capacity is unknown", async () => {
	assert.equal((await readDiskSpace("/srv", { statfsFn: async () => ({ bsize: 1n, blocks: 100n, bavail: -1n }) })).availableBytes, 0n);
	for (const fs of [
		{ bsize: 0n, blocks: 100n, bavail: 1n },
		{ bsize: 1n, blocks: 0n, bavail: 0n },
		{ bsize: 1n, blocks: 100n, bavail: 101n },
		{ bsize: 1, blocks: 100, bavail: 10 },
	]) await assert.rejects(readDiskSpace("/srv", { statfsFn: async () => fs }));
});

test("doctor measures each configured store separately and warns strictly below 15 percent or 30 GB", async () => {
	const paths = [];
	const free = [15n, 14n, 0n, 50n];
	const checks = await diskSpaceChecks(env, { read: async (path) => { paths.push(path); return capacity(free[paths.length - 1]); } });
	assert.deepEqual(paths, Object.values(env).map((p) => resolve(p)));
	assert.deepEqual(checks.map((c) => c.ok), [true, false, false, true]);
	assert.equal(checks[1].warn, true);
	assert.match(checks[1].label, /14 MiB available to this account of 100 MiB \(14\.0% free\); below 15% or 30 GB, whichever is less/);
	assert.match(checks[1].fix, /below 15% or 30 GB, whichever is less, the worker removes what pi-dispatch may remove; below 5% or 10 GB, whichever is less, it starts no new job/);
	assert.equal(checks[0].fix, undefined);
	const large = (gb) => ({ totalBytes: 2_000_000_000_000n, availableBytes: gb * 1_000_000_000n, ancestor: false });
	assert.deepEqual((await diskSpaceChecks(env, { read: async () => large(30n) })).map((c) => c.ok), [true, true, true, true], "2% of a large disk is room enough");
	assert.equal((await diskSpaceChecks(env, { read: async () => large(29n) }))[0].ok, false);
	assert.equal((await diskSpaceChecks({ ...env, PI_DISK_LOW_GB: "0" }, { read: async () => large(299n) }))[0].ok, false, "the share alone");
	assert.equal(checks.some((c) => c.fixAction), false);
	// A hold asked at or above the clean-up mark begins under it, and that is said once.
	for (const [over, total, said] of [[{ PI_DISK_CRITICAL_GB: "0" }, 4_000n, /200 GB.*24 GB.*4000 GB/], [{ PI_DISK_LOW_PERCENT: "5", PI_DISK_CRITICAL_PERCENT: "5" }, 100n, /5 GB.*4 GB.*100 GB/]]) {
		const got = (await diskSpaceChecks({ ...env, ...over }, { read: async () => ({ totalBytes: total * 1_000_000_000n, availableBytes: total * 900_000_000n, ancestor: false }) })).slice(4);
		assert.equal(got.length, 1);
		assert.match(got[0].label, said);
		assert.deepEqual([got[0].ok, got[0].warn], [false, true]);
	}
});

test("unknown capacity stays a warning, does not leak errors and does not hide the other stores", async () => {
	let calls = 0;
	const checks = await diskSpaceChecks(env, { read: async () => {
		if (++calls === 2) throw new Error("private path and secret text");
		return capacity();
	} });
	assert.equal(calls, 4);
	assert.equal(checks[1].ok, false);
	assert.equal(checks[1].warn, true);
	assert.match(checks[1].label, /free space could not be read/);
	assert.doesNotMatch(JSON.stringify(checks), /private path|secret text/);
	assert.equal(checks.filter((c) => c.ok).length, 3);
	const malformed = await diskSpaceChecks(env, { read: async () => ({ totalBytes: 0n, availableBytes: 0n }) });
	assert.ok(malformed.every((c) => c.warn && /could not be read/.test(c.label)));
});

test("doctor uses config defaults, resolves relative paths against its cwd and says when an ancestor was read", async () => {
	const paths = [];
	await diskSpaceChecks({}, { cwd: "/srv/deployment", read: async (path) => { paths.push(path); return capacity(); } });
	assert.deepEqual(paths, [jobsDirPath({}), defaultSandboxDir({}), logsDirPath({}), artifactsDirPath({})].map((p) => resolve("/srv/deployment", p)));
	const checks = await diskSpaceChecks(Object.fromEntries(Object.keys(env).map((key) => [key, "store"])), {
		cwd: "/srv/deployment", read: async (path) => { assert.equal(path, resolve("/srv/deployment/store")); return { ...capacity(), ancestor: true }; },
	});
	assert.ok(checks.every((c) => /nearest existing ancestor/.test(c.label)));
	assert.doesNotMatch(checks[0].label, /Docker|VM/);
});

test("real statfs reads a missing store through its existing parent", async () => {
	const root = tempDir("disk-space-");
	const result = await readDiskSpace(join(root, "not-created", "jobs"));
	assert.equal(result.ancestor, true);
	assert.ok(result.totalBytes > 0n);
	assert.ok(result.availableBytes >= 0n && result.availableBytes <= result.totalBytes);
});
