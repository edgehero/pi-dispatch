import assert from "node:assert/strict";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { READ_BACK_BY_A_LIVE_PROBE } from "../src/backend-conformance.mjs";
import { JOB_NAME_PREFIX } from "../src/backend-local.mjs";
import { ISOLATION_FLAGS, buildDockerRunArgs } from "../src/docker-run.mjs";
import {
	absentImageRef,
	awaitRemoved,
	CONNECT_SCRIPT,
	containerIdOf,
	egressVerdict,
	EPHEMERAL_SCRIPT,
	ephemeralRunArgs,
	ephemeralVerdict,
	expectedMemoryBytes,
	expectedPidsLimit,
	imagePinningVerdict,
	isolationVerdict,
	jobToJobIsolationVerdict,
	LIVE_CONTAINER_KINDS,
	LIVE_PREFIX,
	LIVE_REMOVAL_DEADLINE_MS,
	liveFixture,
	liveNames,
	liveProbeRunArgs,
	liveSleepSeconds,
	localFoldersVerdict,
	mountEntriesOf,
	MOUNTINFO_ALLOWED_EXACT,
	MOUNTINFO_ALLOWED_TREES,
	mountPointsOf,
	mountSetVerdict,
	nonRootVerdict,
	parseConnectResults,
	parseStatus,
	PEER_PORT,
	PEER_SCRIPT,
	peerRunArgs,
	peerTargetsOf,
	pinningProbeRunArgs,
	runLiveProbes,
	STATUS_SCRIPT,
	cpuWeightsFor,
	expectedBounds,
	sweepStaleContainers,
	sweepStaleFixtures,
	sweepStaleNetworks,
	WRITE_SCRIPT,
} from "../src/live-probes.mjs";

const FIXTURE = liveFixture("/tmp/pi-dispatch-live-1-abc");
const ID = "a".repeat(64);
const nodeFs = { chmodSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync };

// What the shipped image reads under the builder's flags (measured on docker 27.4 / Docker Desktop), and what the
// same image reads WITHOUT them. The second is the non-vacuity fixture: CapEff is 0 in both.
// Issue #596: the default size (4g, 2 CPUs) with no runtime CPU count, as the green run's fixture builds it: swap 0, no
// ceiling, and the weight runc 1.5.1 and crun 1.27 give --cpu-shares=2048 (measured).
const HELD_STATUS = "Name:\tdocker-init\nUid:\t1001\t1001\t1001\t1001\nCapEff:\t0000000000000000\nCapBnd:\t0000000000000000\nNoNewPrivs:\t1\ncgroup:v2\npids.max:512\nmemory.max:4294967296\nmemory.swap.max:0\ncpu.weight:174\ncpu.max:max 100000\n";
const RAW_STATUS = "Uid:\t1001\t1001\t1001\t1001\nCapEff:\t0000000000000000\nCapBnd:\t00000000a80425fb\nNoNewPrivs:\t0\ncgroup:v2\npids.max:max\nmemory.max:max\n";

// --- the argv ---------------------------------------------------------------------------------------------------

test("the probe container is the JOB BUILDER's argv: every isolation flag, no network, no env, sleep as its program", () => {
	const args = liveProbeRunArgs({ image: "pi-job:x", name: "pi-dispatch-live-probe-1-n", fixture: FIXTURE, sleepSeconds: 90 });
	for (const flag of ISOLATION_FLAGS) assert.ok(args.includes(flag), `${flag} reaches the probe argv (checked against the imported array)`);
	assert.ok(args.includes("--network=none"));
	for (const flag of ["-d", "--entrypoint", "sleep"]) assert.ok(args.includes(flag), flag);
	assert.equal(args.includes("-e"), false, "an EMPTY environment: nothing of this shell's reaches the probe");
	assert.deepEqual(args.slice(-2), ["pi-job:x", "90"], "the image, then the sleep, last");
	for (const dest of ["/job:ro", "/workspace", "/outbox", "/session", "/opt/pi-global:ro"]) {
		assert.ok(args.some((a) => a.endsWith(`:${dest}`)), `every conditional mount is present: ${dest}`);
	}
});

test("the sleep is DERIVED from the step bound, never a literal", () => {
	assert.equal(liveSleepSeconds(20_000), 110);
	assert.equal(liveSleepSeconds(40_000), 190);
	assert.ok(liveSleepSeconds(20_000) * 1000 > 4 * 20_000, "outlives every step that needs the container alive: inspect, mountinfo, status, write");
});

test("names carry the pid and nonce, and sit outside every sweep's namespace", () => {
	const a = liveNames(42, "n1");
	const b = liveNames(42, "n2");
	assert.notEqual(a.probe, b.probe);
	for (const name of [a.probe, a.pin, a.fixturePrefix]) {
		assert.ok(name.startsWith(LIVE_PREFIX));
		assert.ok(!name.includes(JOB_NAME_PREFIX), "never inside the boot reapers' pi-job- filter");
		assert.ok(!name.includes("pi-sandbox-"));
		assert.ok(!name.startsWith("pi-dispatch-valkey"));
	}
	assert.ok(a.probe.endsWith("-42-n1"));
});

test("the pinning probe is the builder's argv against an image no registry can serve", () => {
	const args = pinningProbeRunArgs({ name: "pi-dispatch-live-pin-1-n", nonce: "n", fixture: FIXTURE });
	assert.ok(args.includes("--pull=never"));
	assert.equal(args.at(-1), absentImageRef("n"));
	assert.match(absentImageRef("n"), /\.invalid\/absent:n$/);
	assert.ok(args.includes("-d"), "detached, so a container that was somehow created prints the ID it is removed by");
});

test("the scripts interpolate nothing from the host: the nonce rides argv", () => {
	assert.ok(!STATUS_SCRIPT.includes("${"), "no template value");
	assert.ok(!WRITE_SCRIPT.includes("${"), "no template value");
	assert.match(WRITE_SCRIPT, /"\$1"/);
	// Issue #341: PINNED LITERALLY, line by line. A unit test cannot run it (its paths are a container's), so a step
	// dropped from it (the job dir check, a mount out of the -w loop) would otherwise pass every assertion here.
	assert.deepEqual(WRITE_SCRIPT.split("\n"), [
		'[ -r /job ] && [ -x /job ] || { echo job-unreadable; exit 0; }',
		'for d in /workspace /outbox /session; do [ -w "$d" ] || { echo "not-writable $d"; exit 0; }; done',
		'printf %s "$1" > /workspace/.pi-dispatch-live-probe && printf %s "$1" > /outbox/.pi-dispatch-live-probe && printf %s "$1" > /session/.pi-dispatch-live-probe && echo wrote',
	]);
});

test("the probes run as the job user a job on this host gets, and still carry no environment at all (#341)", () => {
	const args = liveProbeRunArgs({ image: "pi-job:x", name: "pi-dispatch-live-probe-1-n", fixture: FIXTURE, sleepSeconds: 90, user: "1234:1234" });
	assert.ok(args.includes("--user=1234:1234"));
	assert.equal(args.includes("-e"), false, "not even HOME: the probe runs no pi and reads no home");
	assert.ok(pinningProbeRunArgs({ name: "pi-dispatch-live-pin-1-n", nonce: "n", fixture: FIXTURE, user: "1234:1234" }).includes("--user=1234:1234"));
	assert.ok(!liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90 }).some((a) => a.startsWith("--user")), "no user, no flag: the image's own");
});

// --- the verdicts -----------------------------------------------------------------------------------------------

test("isolation FAILS on a nonzero CapBnd even with CapEff 0, which is what a non-root image reads without the flags", () => {
	const raw = isolationVerdict(parseStatus(RAW_STATUS));
	assert.equal(raw.ok, false);
	assert.notEqual(raw.warn, true, "a failure, not an unread");
	assert.match(raw.detail, /CapBnd 00000000a80425fb/);
	assert.match(raw.detail, /NoNewPrivs 0/);
	assert.match(raw.detail, /pids\.max is max/);
	const held = isolationVerdict(parseStatus(HELD_STATUS));
	assert.equal(held.ok, true, held.detail);
});

test("isolation reads its bounds from the imported flags and the spec default, not literals", () => {
	assert.equal(`--pids-limit=${expectedPidsLimit()}`, buildDockerRunArgs({ image: "i", name: "n", workspace: "/w" }).find((f) => f.startsWith("--pids-limit=")));
	assert.equal(expectedBounds({ memMiB: 10240, cpuCenti: 200 }).pidsLimit, 1280, "issue #1739: of the size it tests");
	assert.equal(expectedMemoryBytes("4g"), 4 * 1024 ** 3);
	assert.equal(expectedMemoryBytes(), 4 * 1024 ** 3, "the spec's own default is 4g");
	const wrong = isolationVerdict(parseStatus(HELD_STATUS.replace("pids.max:512", "pids.max:4096")));
	assert.equal(wrong.ok, false);
	assert.match(wrong.detail, /pids\.max 4096, expected 512/);
});

test("isolation: NoNewPrivs 0 alone fails; an unreadable bound is NOT read back, never a pass", () => {
	assert.equal(isolationVerdict(parseStatus(HELD_STATUS.replace("NoNewPrivs:\t1", "NoNewPrivs:\t0"))).ok, false);
	const v1 = isolationVerdict(parseStatus(HELD_STATUS.replace("cgroup:v2", "cgroup:v1").replace("pids.max:512", "pids.max:").replace("memory.max:4294967296", "memory.max:")));
	assert.equal(v1.ok, false);
	assert.equal(v1.warn, true);
	assert.match(v1.detail, /not read back/);
	assert.equal(isolationVerdict(parseStatus("Uid:\t1\t1\t1\t1\n")).warn, true, "no CapBnd line at all");
});

test("isolation reads back the size: swap 0, the --cpus ceiling as cpu.max, and a cpu.weight one of the measured mappings gives (#596)", () => {
	const bounds = expectedBounds({ memMiB: 1024, cpuCenti: 50 }, 14);
	assert.deepEqual(bounds, { pidsLimit: 512, memoryBytes: 1024 ** 3, cpuShares: 512, cpuMax: "1300000 100000" });
	assert.equal(expectedBounds().cpuMax, "max 100000", "no runtime CPU count, no ceiling");
	assert.equal(expectedBounds().memoryBytes, 4 * 1024 ** 3);
	const sized = (over = {}) => ["Uid:\t1001\t1001\t1001\t1001", "CapBnd:\t0000000000000000", "NoNewPrivs:\t1", "cgroup:v2", "pids.max:512", "memory.max:1073741824", "memory.swap.max:0", "cpu.weight:20", "cpu.max:1300000 100000"].map((l) => over[l.split(":")[0]] ?? l).join("\n");
	const held = isolationVerdict(parseStatus(sized()), bounds);
	assert.equal(held.ok, true, held.detail);
	assert.match(held.detail, /memory\.swap\.max 0, cpu\.max 1300000 100000, cpu\.weight 20 \(--cpu-shares=512\)/);
	assert.equal(isolationVerdict(parseStatus(sized({ "cpu.weight": "cpu.weight:59" })), bounds).ok, true, "the newer runtimes' mapping of 512");
	const swap = isolationVerdict(parseStatus(sized({ "memory.swap.max": "memory.swap.max:1073741824" })), bounds);
	assert.equal(swap.ok, false);
	assert.notEqual(swap.warn, true, "a job that may swap past its size is a failure, not an unread");
	assert.match(swap.detail, /memory\.swap\.max 1073741824, expected 0/);
	assert.equal(isolationVerdict(parseStatus(sized({ "memory.swap.max": "memory.swap.max:max" })), bounds).ok, false);
	const ceiling = isolationVerdict(parseStatus(sized({ "cpu.max": "cpu.max:max 100000" })), bounds);
	assert.equal(ceiling.ok, false);
	assert.match(ceiling.detail, /cpu\.max max 100000, expected 1300000 100000/);
	const odd = isolationVerdict(parseStatus(sized({ "cpu.weight": "cpu.weight:100" })), bounds);
	assert.equal(odd.ok, false);
	assert.equal(odd.warn, true, "a weight no measured mapping gives is said, not failed");
	assert.match(odd.detail, /cpu\.weight 100 is neither mapping measured for --cpu-shares=512 \(20 or 59\)/);
	for (const line of ["memory.swap.max", "cpu.weight", "cpu.max"]) {
		const unread = isolationVerdict(parseStatus(sized({ [line]: `${line}:` })), bounds);
		assert.equal(unread.warn, true, line);
		assert.match(unread.detail, new RegExp(`${line.replace(/\./g, "\\.")} not readable`), line);
	}
	// A caller that passes no size bounds (the pre-#596 shape) checks what it always checked.
	assert.equal(isolationVerdict(parseStatus(sized({ "memory.max": "memory.max:4294967296", "memory.swap.max": "memory.swap.max:max" }))).ok, true);
});

test("cpuWeightsFor reproduces the lab's whole --cpu-shares sweep under both runtime mappings (#596)", () => {
	// Measured (round-size lab, section E): shares -> cpu.weight on runc 1.1.13 / crun 1.14 and on runc 1.5.1 / crun 1.27.
	const sweep = [[2, 1, 1], [512, 20, 59], [1024, 39, 100], [2048, 79, 174], [4096, 157, 303], [262144, 10000, 10000]];
	for (const [shares, old, recent] of sweep) assert.deepEqual(cpuWeightsFor(shares), [...new Set([old, recent])], String(shares));
	assert.deepEqual(cpuWeightsFor(1), []);
	assert.deepEqual(cpuWeightsFor(null), []);
});

test("nonRoot needs all four Uid fields nonzero", () => {
	assert.equal(nonRootVerdict(parseStatus(HELD_STATUS)).ok, true);
	assert.equal(nonRootVerdict(parseStatus("Uid:\t0\t0\t0\t0\n")).ok, false);
	assert.equal(nonRootVerdict(parseStatus("Uid:\t1001\t0\t1001\t1001\n")).ok, false, "a zero effective uid alone is root");
	assert.equal(nonRootVerdict(parseStatus("")).warn, true);
});

const EXPECTED = [
	{ container: "/job", readOnly: true },
	{ container: "/workspace", readOnly: false },
];
const mounts = (list) => JSON.stringify(list.map(([Destination, RW, Source = `/tmp/f${Destination}`]) => ({ Destination, RW, Source, Type: "bind" })));

test("mountSet is keyed by destination AND read-write flag, so a flip with an equal count fails", () => {
	assert.equal(mountSetVerdict(mounts([["/job", false], ["/workspace", true]]), { expected: EXPECTED }).ok, true);
	const flipped = mountSetVerdict(mounts([["/job", true], ["/workspace", true]]), { expected: EXPECTED });
	assert.equal(flipped.ok, false);
	assert.match(flipped.detail, /\/job is writable, declared read-only/);
	assert.match(mountSetVerdict(mounts([["/job", false]]), { expected: EXPECTED }).detail, /\/workspace is missing/);
	assert.match(mountSetVerdict(mounts([["/job", false], ["/workspace", true], ["/extra", true]]), { expected: EXPECTED }).detail, /\/extra is mounted and nothing declares it/);
});

test("mountSet reads /proc/self/mountinfo for what .Mounts does not list: a runtime's own mount fails, its fixed set does not (#345)", () => {
	const inspect = mounts([["/job", false], ["/workspace", true]]);
	const held = mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"]) });
	assert.equal(held.ok, true, held.detail);
	assert.match(held.detail, /in docker inspect and in \/proc\/self\/mountinfo/);
	// Rootful Podman, measured: its init, .containerenv, /proc/interrupts, and /run/secrets from the default mounts.conf.
	// Podman's own, with the types measured on rootful Podman 5.8.2: masks under /proc and /sys come as overlay there.
	const podman = mountinfoFor(["/job", "/workspace"], [["/run/podman-init", "overlay"], ["/run/.containerenv", "overlay"], ["/proc/interrupts", "tmpfs"], ["/proc/scsi", "overlay"], ["/sys/firmware", "overlay"]]);
	assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: podman }).ok, true, "Podman's own fixed set passes");
	const secrets = mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"], ["/run/secrets"]) });
	assert.deepEqual([secrets.ok, secrets.warn, secrets.cause], [false, undefined, "runtime-mount"]);
	assert.match(secrets.detail, /\/run\/secrets is mounted inside the container, and neither docker inspect nor the job lists it/);
	for (const [label, point, ok] of [
		["a powercap mask under /sys", "/sys/devices/virtual/powercap", true],
		["a cgroup v1 controller", "/sys/fs/cgroup/memory", true],
		["a lookalike of /dev", "/devices", false],
		["a lookalike of /proc", "/procfs", false],
		["a path under the root is not the root", "/srv", false],
		["under an allowed FILE is not allowed", "/etc/hosts/x", false],
		["a sibling of Podman's .containerenv", "/run/other", false],
	]) {
		assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"], [point]) }).ok, ok, label);
	}
	for (const [label, entry] of [["a host directory bound under /dev", ["/dev/secrets", "ext4"]], ["an NFS share under /proc", ["/proc/driver/x", "nfs4"]], ["a Desktop file share under /sys", ["/sys/x", "fakeowner"]], ["a fuse filesystem under /dev", ["/dev/y", "fuse.sshfs"]], ["a VM file share under /sys", ["/sys/z", "virtiofs"]], ["a 9p share under /proc", ["/proc/w", "9p"]]]) {
		const got = mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"], [entry]) });
		assert.deepEqual([got.ok, got.cause], [false, "runtime-mount"], label);
	}
	assert.deepEqual(mountEntriesOf("36 35 98:0 /mnt1 /mnt2 rw,noatime master:1 - ext3 /dev/root rw,errors=continue\n"), [{ point: "/mnt2", fstype: "ext3" }]);
	const escaped = mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"], ["/run/with\\040space"]) });
	assert.match(escaped.detail, /\/run\/with space is mounted/, "the kernel's octal escapes are decoded");
	const bytes = mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: mountinfoFor(["/job", "/workspace"], ["/run/x\\033[2J"]) });
	assert.match(bytes.detail, /\/run\/x\?\[2J is mounted/, "an escape decoded to a control byte is never printed");
	assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: null }).warn, true, "a mountinfo read that failed is not read back");
	assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: "not a mountinfo line\n" }).warn, true, "nor one that has no mount line in it");
	assert.equal(mountSetVerdict(mounts([["/job", true], ["/workspace", true]]), { expected: EXPECTED, mountinfo: null }).ok, false, "a .Mounts failure still fails without it");
	assert.deepEqual([...MOUNTINFO_ALLOWED_EXACT], ["/", "/etc/resolv.conf", "/etc/hostname", "/etc/hosts", "/usr/sbin/docker-init", "/sbin/docker-init", "/run/podman-init", "/run/.containerenv"]);
	assert.deepEqual([...MOUNTINFO_ALLOWED_TREES], ["/proc", "/dev", "/sys"]);
	assert.deepEqual(mountPointsOf("36 35 98:0 /mnt1 /mnt2 rw,noatime master:1 - ext3 /dev/root rw,errors=continue\n"), ["/mnt2"], "the kernel documentation's own example line");
});

test("a live run reads the mount table inside the reading container with a constant cat, and a runtime mount fails mountSet (#345)", async () => {
	const docker = fakeDocker();
	const result = await runLiveProbes(probeArgs(docker));
	assert.equal(result.verdicts.find((v) => v.property === "mountSet").ok, true);
	assert.ok(docker.calls.some((a) => a.join(" ") === `exec ${ID} cat /proc/self/mountinfo`));
	const secrets = fakeDocker({ mountinfo: async (args) => ({ code: 0, stdout: mountinfoFor(docker.calls.find((a) => a[0] === "run" && a.includes("sleep")).flatMap((a, i, all) => (all[i - 1] === "-v" ? [a.split(":")[1]] : [])), ["/run/secrets"]) }) });
	assert.equal((await runLiveProbes(probeArgs(secrets))).verdicts.find((v) => v.property === "mountSet").cause, "runtime-mount");
	const unread = fakeDocker({ mountinfo: async () => ({ code: 1, stdout: "" }) });
	assert.equal((await runLiveProbes(probeArgs(unread))).verdicts.find((v) => v.property === "mountSet").warn, true);
});

test("mountSet refuses the docker socket, the home directory or an ancestor, and the shared session store", () => {
	const base = [["/job", false], ["/workspace", true]];
	const sock = mountSetVerdict(mounts([...base, ["/var/run/docker.sock", true, "/var/run/docker.sock"]]), { expected: EXPECTED });
	assert.match(sock.detail, /docker socket/);
	const home = mountSetVerdict(mounts([["/job", false], ["/workspace", true, "/home"]]), { expected: EXPECTED, home: "/home/op" });
	assert.equal(home.ok, false);
	assert.match(home.detail, /home directory or an ancestor/);
	const sessions = mountSetVerdict(mounts([["/job", false], ["/workspace", true, "/srv/sessions/k1"]]), { expected: EXPECTED, sessionsDir: "/srv/sessions" });
	assert.match(sessions.detail, /shared session store/);
	assert.equal(mountSetVerdict("not json", { expected: EXPECTED }).warn, true);
});

test("localFolders tells a folder the job user cannot write from a write the host cannot see", () => {
	assert.equal(localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: "n", nonce: "n" }).ok, true);
	const eacces = localFoldersVerdict({ code: 0, stdout: "not-writable /workspace\n", hostRead: null, nonce: "n" });
	assert.equal(eacces.ok, false);
	assert.match(eacces.detail, /cannot write/);
	assert.equal(eacces.cause, "not-writable", "the cause rides the verdict, so doctor can give each its own fix");
	const invisible = localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: null, nonce: "n" });
	assert.equal(invisible.ok, false);
	assert.match(invisible.detail, /not visible on the host/);
	assert.equal(invisible.cause, "not-visible");
	assert.equal(localFoldersVerdict({ code: 1, stdout: "", hostRead: null, nonce: "n" }).warn, true, "a vanished container is not read back, never a failure");
});

test("localFolders reads every mount a job uses, in a job's modes, and the host owner of what the job wrote (#341)", () => {
	const unreadable = localFoldersVerdict({ code: 0, stdout: "job-unreadable\n", hostRead: null, nonce: "n" });
	assert.deepEqual([unreadable.ok, unreadable.cause], [false, "job-unreadable"]);
	for (const mount of ["/outbox", "/session"]) {
		const v = localFoldersVerdict({ code: 0, stdout: `not-writable ${mount}\n`, hostRead: null, nonce: "n" });
		assert.deepEqual([v.ok, v.cause], [false, "mount-not-writable"], mount);
		assert.match(v.detail, new RegExp(mount));
	}
	assert.equal(localFoldersVerdict({ code: 0, stdout: "not-writable /workspace\n", hostRead: null, nonce: "n" }).cause, "not-writable");
	assert.equal(localFoldersVerdict({ code: 0, stdout: "not-writable\n", hostRead: null, nonce: "n" }).warn, true, "a bare answer the constant script never prints is no answer");
	const theirs = localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: "n", nonce: "n", hostOwner: 1001, euid: 1234 });
	assert.deepEqual([theirs.ok, theirs.cause], [false, "not-yours"]);
	assert.match(theirs.detail, /uid 1001 on the host, not by this shell's uid 1234/);
	assert.equal(localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: "n", nonce: "n", hostOwner: 1234, euid: 1234 }).ok, true);
	assert.equal(localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: "n", nonce: "n", hostOwner: 1001, euid: undefined }).ok, true, "no uid to compare (Windows): skipped, not failed");
	assert.equal(localFoldersVerdict({ code: 0, stdout: "wrote\n", hostRead: "n", nonce: "n", hostOwner: null, euid: 1234 }).ok, true, "an owner the host could not stat: skipped, not failed");
});

test("imagePinning holds only for a refusal with no pull attempt, and the image still absent", () => {
	const refused = "docker: Error response from daemon: No such image: pi-dispatch-live-probe.invalid/absent:n.\n";
	assert.equal(imagePinningVerdict({ code: 125, output: refused, stillAbsent: true }).ok, true);
	assert.equal(imagePinningVerdict({ code: 125, output: `Unable to find image 'x' locally\n${refused}`, stillAbsent: true }).ok, false, "a nonzero exit AFTER a pull attempt is not pinning");
	assert.equal(imagePinningVerdict({ code: 0, output: "", stillAbsent: true }).ok, false);
	assert.equal(imagePinningVerdict({ code: 125, output: refused, stillAbsent: false }).ok, false);
	assert.equal(imagePinningVerdict({ code: 125, output: "some other refusal", stillAbsent: true }).warn, true, "unknown words are not a pass");
	assert.equal(imagePinningVerdict({ code: 125, output: refused, stillAbsent: null }).warn, true);
	assert.equal(imagePinningVerdict({ code: null, output: "", stillAbsent: null }).warn, true);
});

test("egress is folded from the canary: off or partial is not read back, a wrong reading fails", () => {
	// The canary's three readings (issue #508 added the third), each naming its probe.
	const provider = (reached) => ({ want: true, reached, probe: "provider" });
	const unlisted = (reached) => ({ want: false, reached, probe: "unlisted" });
	const plainhttp = (reached) => ({ want: false, reached, probe: "plainhttp" });
	assert.equal(egressVerdict({ armed: false, results: [] }).warn, true);
	assert.equal(egressVerdict({ armed: true, results: [provider(true)] }).warn, true, "one of three readings is not a read-back");
	const two = egressVerdict({ armed: true, results: [provider(true), unlisted(false)] });
	assert.equal(two.warn, true, "two of three is not a read-back either");
	assert.equal(two.detail, "not read back: the egress canary did not run all three probes (see the egress lines above)");
	const holds = egressVerdict({ armed: true, results: [provider(true), unlisted(false), plainhttp(false)] });
	assert.equal(holds.ok, true);
	assert.equal(holds.detail, "the provider was reached, an unlisted host was not, and plain HTTP off port 80 was refused");
	const leak = egressVerdict({ armed: true, results: [provider(true), unlisted(true), plainhttp(false)] });
	assert.equal(leak.ok, false);
	assert.match(leak.detail, /unlisted host was reached/);
	const plain = egressVerdict({ armed: true, results: [provider(true), unlisted(false), plainhttp(true)] });
	assert.equal(plain.ok, false);
	assert.equal(plain.detail, "plain HTTP to a listed host off port 80 was let through");
	assert.equal(egressVerdict({ armed: true, results: [provider(true), unlisted(false), plainhttp(null)] }).warn, true, "a probe that did not run is no reading, never a deny");
	assert.match(egressVerdict({ armed: null, results: [] }).detail, /could not be read/, "a malformed PI_EGRESS is not reported as off");
	const reachedWhileProviderUnread = egressVerdict({ armed: true, results: [provider(null), unlisted(true), plainhttp(false)] });
	assert.equal(reachedWhileProviderUnread.ok, false);
	assert.notEqual(reachedWhileProviderUnread.warn, true, "a reached unlisted host is a finding even when the other probe did not run");
	const plainWhileUnread = egressVerdict({ armed: true, results: [provider(true), unlisted(null), plainhttp(true)] });
	assert.equal(plainWhileUnread.ok, false, "a wrong plain HTTP reading fails even when another probe did not run");
	assert.notEqual(plainWhileUnread.warn, true);
	// Gate round 1 of #508: the three readings are counted BY NAME. A repeated probe, or readings that name none, are
	// not a canary that ran all three, whatever their count.
	for (const [why, results] of [
		["a repeated probe", [provider(true), unlisted(false), unlisted(false)]],
		["no probe named", [{ want: true, reached: true }, { want: false, reached: false }, { want: false, reached: false }]],
		["four readings", [provider(true), unlisted(false), plainhttp(false), plainhttp(false)]],
	]) {
		const got = egressVerdict({ armed: true, results });
		assert.equal(got.warn, true, why);
		assert.equal(got.detail, "not read back: the egress canary did not run all three probes (see the egress lines above)", why);
	}
	// In any order.
	assert.equal(egressVerdict({ armed: true, results: [plainhttp(false), provider(true), unlisted(false)] }).ok, true);
});

test("egressVerdict's probe names are doctor's canary slugs (#508)", async () => {
	const { CANARY_PROBE_SLUGS } = await import("../src/doctor.mjs");
	const { EGRESS_PROBES } = await import("../src/live-probes.mjs");
	assert.deepEqual([...EGRESS_PROBES], [...CANARY_PROBE_SLUGS]);
});

test("containerIdOf takes the ID docker run -d printed, and nothing else", () => {
	assert.equal(containerIdOf({ stdout: `${ID}\n` }), ID);
	assert.equal(containerIdOf({ stdout: "Unable to find image\n" }), null);
	assert.equal(containerIdOf({ stdout: "" }), null);
});

// --- the sequence -----------------------------------------------------------------------------------------------

/**
 * A `/proc/self/mountinfo` body with the runtime's own mount points (as measured on rootful Docker with the builder's
 * argv) plus `destinations`, in the kernel's line shape.
 */
function mountinfoFor(destinations, extra = []) {
	// Each entry is a path, or `[path, fstype]`; the runtime's own mounts carry the types measured on rootful Docker.
	const own = [["/", "overlay"], ["/proc", "proc"], ["/dev", "tmpfs"], ["/dev/pts", "devpts"], ["/dev/mqueue", "mqueue"], ["/dev/shm", "tmpfs"], ["/sys", "sysfs"], ["/sys/fs/cgroup", "cgroup2"], ["/proc/kcore", "tmpfs"], ["/usr/sbin/docker-init", "overlay"], ["/etc/resolv.conf", "ext4"], ["/etc/hostname", "ext4"], ["/etc/hosts", "ext4"]];
	const rows = [...own, ...destinations.map((p) => [p, "ext4"]), ...extra.map((e) => (Array.isArray(e) ? e : [e, "overlay"]))];
	return `${rows.map(([p, type], i) => `${100 + i} 99 0:${i} / ${p} rw,relatime - ${type} ${type} rw`).join("\n")}\n`;
}

/** A docker CLI that answers like the measured one, recording every argv. `over` replaces one step's answer. */
// The detach gate held open (issue #452, gate round 3), for tests of the sweep's own MECHANICS; the gate has its own.
const OPEN = async () => null;

function fakeDocker(over = {}, { id = ID } = {}) {
	const calls = [];
	let volumes = [];
	let ephemeralRuns = 0;
	// A container started WITH --rm is gone once it exits; one without stays listed, stopped. So dropping --rm from the
	// builder's flags turns the ephemeral probe red here, not only on a real daemon.
	const removedOnExit = new Set();
	const peerIds = {};
	const run = async (args) => {
		calls.push(args);
		const key =
			args[0] === "run"
				? args.includes("sleep") ? "run" : args.includes(EPHEMERAL_SCRIPT) ? "ephemeral" : args.includes(PEER_SCRIPT) ? "peer" : "pin"
				: args[0] === "exec"
					? args.includes("/proc/self/mountinfo") ? "mountinfo" : args.includes(STATUS_SCRIPT) ? "status" : args.includes(CONNECT_SCRIPT) ? (args[1] === peerIds.peer2 ? "control" : "connect") : "write"
					: args[0] === "ps"
						? args.includes("--no-trunc") ? "gone" : "ps"
						: args[0] === "network"
							? `network-${args[1]}`
							: args[0] === "inspect" && String(args[1]).includes("NetworkSettings")
								? "peer-inspect"
								: args[0];
		if (over[key]) return over[key](args);
		switch (key) {
			case "ephemeral": {
				// What EPHEMERAL_SCRIPT does on a daemon that holds: a fresh /tmp, so the nonce under the run's number.
				const ws = args.flatMap((a, i) => (args[i - 1] === "-v" ? [a] : [])).find((v) => v.split(":")[1] === "/workspace").split(":")[0];
				writeFileSync(join(ws, `.pi-dispatch-live-ephemeral-${args.at(-1)}`), args.at(-2));
				ephemeralRuns++;
				const eid = String(ephemeralRuns).repeat(64);
				if (args.includes("--rm")) removedOnExit.add(eid);
				return { code: 0, stdout: `${eid}\n`, stderr: "" };
			}
			case "peer": {
				const name = args.find((a) => a.startsWith("--name=")).slice("--name=".length);
				const which = name.includes("-peer1-") ? "peer1" : "peer2";
				peerIds[which] = (which === "peer1" ? "b" : "c").repeat(64);
				return { code: 0, stdout: `${peerIds[which]}\n`, stderr: "" };
			}
			case "peer-inspect": {
				const net = `${calls.find((a) => a[0] === "run" && a.includes(PEER_SCRIPT) && a.some((x) => x.includes("-peer2-")))?.find((x) => x.startsWith("--network="))?.slice("--network=".length)}`;
				return { code: 0, stdout: JSON.stringify({ [net]: { IPAddress: "10.99.0.3", GlobalIPv6Address: "", DNSNames: ["pi-dispatch-live-peer2-4242-n0nce", "cccccccccccc"], Aliases: null } }), stderr: "" };
			}
			case "connect": {
				// A daemon that holds: the proxy accepts, the other job's names and addresses do not.
				const targets = args.slice(args.indexOf(CONNECT_SCRIPT) + 2);
				return { code: 0, stdout: targets.map((t) => `${t} ${t.startsWith("pi-dispatch-egress-proxy:") ? "connected" : t.startsWith("10.") ? "enetunreach" : "eai_again"}`).join("\n"), stderr: "" };
			}
			case "control": {
				const targets = args.slice(args.indexOf(CONNECT_SCRIPT) + 2);
				return { code: 0, stdout: targets.map((t) => `${t} reached`).join("\n"), stderr: "" };
			}
			case "gone": {
				const wanted = args.find((a) => a.startsWith("id=")).slice("id=".length);
				return { code: 0, stdout: removedOnExit.has(wanted) || !/^\d/.test(wanted) ? "" : `${wanted} exited\n`, stderr: "" };
			}
			case "ps":
				return { code: 0, stdout: "", stderr: "" };
			case "run":
				volumes = args.flatMap((a, i) => (args[i - 1] === "-v" ? [a] : []));
				return { code: 0, stdout: `${id}\n`, stderr: "" };
			case "inspect":
				return {
					code: 0,
					stdout: JSON.stringify(volumes.map((v) => {
						const [Source, Destination, mode] = v.split(":");
						return { Type: "bind", Source, Destination, RW: mode !== "ro" };
					})),
					stderr: "",
				};
			case "status":
				return { code: 0, stdout: HELD_STATUS, stderr: "" };
			case "mountinfo":
				return { code: 0, stdout: mountinfoFor(volumes.map((v) => v.split(":")[1])), stderr: "" };
			case "write": {
				// What the constant script does on a host that holds: the nonce into every writable mount a job uses.
				for (const dest of ["/workspace", "/outbox", "/session"]) {
					const src = volumes.find((v) => v.split(":")[1] === dest).split(":")[0];
					writeFileSync(join(src, ".pi-dispatch-live-probe"), args.at(-1));
				}
				return { code: 0, stdout: "wrote\n", stderr: "" };
			}
			case "pin":
				return { code: 125, stdout: "", stderr: `docker: Error response from daemon: No such image: ${args.at(-1)}.\n` };
			case "image":
				return { code: 1, stdout: "", stderr: "" };
			// The detach gate's runtime read (issue #452, gate round 3): Docker Engine, so no keeper is read and the peers run.
			// Podman's `info --format json` gets Podman 5.8.1's shape, which needs no keeper either.
			case "info":
				return { code: 0, stdout: `${JSON.stringify(args[2] === "json" ? { host: { security: { rootless: true } }, version: { Version: "5.8.1" } } : { ServerVersion: "27.4.0", OperatingSystem: "Ubuntu", SecurityOptions: ["name=seccomp,profile=default"] })}\n`, stderr: "" };
			case "rm":
				return { code: 0, stdout: `${args.at(-1)}\n`, stderr: "" };
			case "network-ls":
				return { code: 0, stdout: "", stderr: "" };
			case "network-inspect":
				return { code: 1, stdout: "", stderr: `Error response from daemon: network ${args.at(-1)} not found\n` };
			// Podman's word for the same answer (issue #452): exit 1, nothing printed (measured on 4.9.3 and 5.8.1).
			case "network-exists":
				return { code: 1, stdout: "", stderr: "" };
			case "network-create":
			case "network-connect":
			case "network-disconnect":
			case "network-rm":
				return { code: 0, stdout: "", stderr: "" };
			default:
				return { code: 1, stdout: "", stderr: "" };
		}
	};
	return { run, calls };
}

const LOCAL = { local: true, context: "desktop-linux", endpoint: "unix:///x.sock" };
const probeArgs = (docker, over = {}) => ({
	image: "pi-job:x",
	endpoint: LOCAL,
	dockerReachable: true,
	imagePresent: true,
	jobsDir: tempDir("pi-live-jobs-"),
	egress: { armed: false, results: [] },
	pid: 4242,
	nonce: "n0nce",
	run: docker.run,
	fs: nodeFs,
	isAlive: () => false,
	stepTimeoutMs: 1000,
	buildArgs: buildDockerRunArgs,
	bin: "docker",
	// A clock no test waits on: a mutant that leaves a container listed runs into the deadline at once, not in 10 s.
	...instant(),
	...over,
});

test("a green run reads back all eight, in the conformance list's order, and leaves nothing behind", async () => {
	const docker = fakeDocker();
	const args = probeArgs(docker);
	const result = await runLiveProbes(args);
	assert.equal(result.ran, true);
	assert.deepEqual(result.verdicts.map((v) => v.property), [...READ_BACK_BY_A_LIVE_PROBE]);
	assert.deepEqual(result.verdicts.filter((v) => !v.ok).map((v) => v.property), ["egress", "jobToJobIsolation"], "egress is off in this fixture, so it and the peer probe are unread");
	assert.ok(!docker.calls.some((a) => a[0] === "network" && a[1] !== "ls"), "and the policy off builds no network at all");
	assert.deepEqual(docker.calls.filter((a) => a[0] === "rm"), [["rm", "-f", ID], ["rm", "-f", "pi-dispatch-live-pin-4242-n0nce"]], "the probe BY THE ID run -d printed; the pin, which printed none, by its own pid-and-nonce name");
	assert.deepEqual(readdirSync(args.jobsDir), [], "the fixture is gone");
	assert.deepEqual(result.notes, []);
	const run = docker.calls.find((a) => a[0] === "run" && a.includes("sleep"));
	assert.equal(run.at(-1), String(liveSleepSeconds(1000)), "the argv the sequence builds ends in the sleep DERIVED from its own step bound");
});

test("a sized run builds EVERY probe container at the size and ceiling it was handed, and reads them back against them (#596)", async () => {
	const status = "Name:\tdocker-init\nUid:\t1001\t1001\t1001\t1001\nCapBnd:\t0000000000000000\nNoNewPrivs:\t1\ncgroup:v2\npids.max:512\nmemory.max:1073741824\nmemory.swap.max:0\ncpu.weight:20\ncpu.max:300000 100000\n";
	const docker = fakeDocker({ status: async () => ({ code: 0, stdout: status, stderr: "" }) });
	const result = await runLiveProbes(probeArgs(docker, { size: { memMiB: 1024, cpuCenti: 50 }, hostCpus: 4 }));
	const runs = docker.calls.filter((a) => a[0] === "run");
	assert.ok(runs.length >= 3, "the reading, pinning and ephemeral containers");
	for (const run of runs) {
		assert.deepEqual(run.filter((a) => /^--(?:memory|memory-swap|cpus|cpu-shares|shm-size)=/.test(a)), ["--memory=1g", "--memory-swap=1g", "--cpus=3", "--cpu-shares=512", "--shm-size=512m"], run[1]);
	}
	const isolation = result.verdicts.find((v) => v.property === "isolation");
	assert.equal(isolation.ok, true, isolation.detail);
	assert.match(isolation.detail, /memory\.max 1073741824, memory\.swap\.max 0, cpu\.max 300000 100000, cpu\.weight 20/);
	// The same container read against the DEFAULT size fails: the verdict compares with what it was handed.
	const unsized = await runLiveProbes(probeArgs(fakeDocker({ status: async () => ({ code: 0, stdout: status, stderr: "" }) })));
	assert.equal(unsized.verdicts.find((v) => v.property === "isolation").ok, false);
});

test("the mutation is ANNOUNCED before the first docker call, and not at all when nothing will run", async () => {
	const order = [];
	const docker = fakeDocker();
	const run = async (args) => (order.push(`docker ${args[0]}`), docker.run(args));
	await runLiveProbes(probeArgs(docker, { run, announce: (line) => order.push(line) }));
	assert.match(order[0], /^starting pi-dispatch-live-probe-4242-n0nce, pi-dispatch-live-pin-4242-n0nce and pi-dispatch-live-ephemeral-4242-n0nce \(twice\) from pi-job:x .* all of them are removed/);
	assert.deepEqual(order.slice(1, 4), ["docker ps", "docker network", "docker run"], "announced before the sweeps' first docker calls and the probe's");
	const silent = [];
	await runLiveProbes(probeArgs(fakeDocker(), { endpoint: { local: false }, announce: (line) => silent.push(line) }));
	assert.deepEqual(silent, []);
});

test("a docker CLI not observed local runs NOTHING: no container, no fixture", async () => {
	for (const endpoint of [{ local: false }, { local: null }, undefined]) {
		const docker = fakeDocker();
		const args = probeArgs(docker, { endpoint });
		const result = await runLiveProbes(args);
		assert.equal(result.ran, false);
		assert.deepEqual(docker.calls, []);
		assert.deepEqual(readdirSync(args.jobsDir), []);
		assert.match(result.reason, /not observed to point at this host/);
	}
});

test("a probe container that never started removes nothing it did not create, and no pin runs", async () => {
	const docker = fakeDocker({ run: async () => ({ code: 125, stdout: "", stderr: "docker: Error response from daemon: No such image" }) });
	const args = probeArgs(docker);
	const result = await runLiveProbes(args);
	assert.equal(result.ran, false);
	assert.deepEqual(docker.calls.map((a) => a[0]), ["ps", "network", "run", "rm"], "the two sweeps' listings, then no inspect, no exec, no pin");
	assert.deepEqual(docker.calls.at(-1), ["rm", "-f", "pi-dispatch-live-probe-4242-n0nce"], "no ID came back, so its own pid-and-nonce name, in case the create landed");
	assert.deepEqual(readdirSync(args.jobsDir), []);
});

test("on a not-run path a removal that fails is still reported, beside the reason", async () => {
	const docker = fakeDocker({ run: async () => ({ code: 127, stdout: `${ID}\n`, stderr: "" }), rm: async () => ({ code: 1, stdout: "", stderr: "" }) });
	const result = await runLiveProbes(probeArgs(docker));
	assert.equal(result.ran, false);
	assert.match(result.reason, /did not start/);
	assert.match(result.notes.join("\n"), new RegExp(`docker rm -f ${ID}`), "the finally's note reaches the caller on this path too");
});

test("a start that printed an ID and then failed or timed out is removed BY THAT ID, whether or not the daemon already did", async () => {
	for (const code of [127, null]) {
		const docker = fakeDocker({ run: async () => ({ code, stdout: `${ID}\n`, stderr: "" }) });
		const result = await runLiveProbes(probeArgs(docker));
		assert.equal(result.ran, false);
		assert.deepEqual(docker.calls.filter((a) => a[0] === "rm"), [["rm", "-f", ID]], `exit ${code}`);
	}
});

test("a fixture that cannot be created is a reason not to run, never an exception, and a half-made one is removed", async () => {
	const docker = fakeDocker();
	for (const [name, fs] of [
		["mkdtemp", { ...nodeFs, mkdtempSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } }],
		["realpath", { ...nodeFs, realpathSync: () => { throw Object.assign(new Error("ELOOP"), { code: "ELOOP" }); } }],
	]) {
		const args = probeArgs(docker, { fs });
		const result = await runLiveProbes(args);
		assert.equal(result.ran, false, name);
		assert.match(result.reason, /fixture could not be created .*\((EACCES|ELOOP)\)/);
		assert.deepEqual(readdirSync(args.jobsDir), [], `${name}: nothing mkdtemp made is left behind`);
	}
	// A fixture whose removal then fails is still reported on this not-run path: the notes are the ones the finally fills.
	const stuck = { ...nodeFs, realpathSync: () => { throw Object.assign(new Error("ELOOP"), { code: "ELOOP" }); }, rmSync: () => { throw new Error("EBUSY"); } };
	const stuckResult = await runLiveProbes(probeArgs(fakeDocker(), { fs: stuck }));
	assert.equal(stuckResult.ran, false);
	assert.match(stuckResult.notes.join("\n"), /the fixture .* could not be removed/);
	assert.ok(!docker.calls.some((a) => a[0] === "run"), "no container");
	const empty = await runLiveProbes(probeArgs(fakeDocker(), { jobsDir: "" }));
	assert.equal(empty.ran, false, 'PI_JOBS_DIR="" is a note, not a crash');
});

test("the endpoint is asked AGAIN before the first command, and a context switched since the collection runs nothing", async () => {
	const docker = fakeDocker();
	const announced = [];
	const result = await runLiveProbes(probeArgs(docker, { resolveEndpoint: async () => ({ local: false }), announce: (l) => announced.push(l) }));
	assert.equal(result.ran, false);
	assert.deepEqual(docker.calls, []);
	assert.deepEqual(announced, []);
	const unresolved = fakeDocker();
	assert.equal((await runLiveProbes(probeArgs(unresolved, { resolveEndpoint: async () => ({ local: null, reason: "timeout" }) }))).ran, false, "an unanswered re-read is not local either");
	assert.deepEqual(unresolved.calls, []);
	assert.equal((await runLiveProbes(probeArgs(fakeDocker(), { resolveEndpoint: async () => LOCAL }))).ran, true);
});

test("teardown by ID runs in finally when a step times out or the container vanishes mid-read", async () => {
	for (const over of [{ status: async () => ({ code: null, stdout: "", stderr: "" }) }, { write: async () => ({ code: 1, stdout: "", stderr: "Error: No such container" }) }]) {
		const docker = fakeDocker(over);
		const args = probeArgs(docker);
		const result = await runLiveProbes(args);
		assert.equal(result.ran, true);
		assert.ok(result.verdicts.some((v) => v.warn), "an unread step is not read back, never a failure or a pass");
		assert.ok(docker.calls.some((a) => a[0] === "rm" && a[2] === ID));
		assert.deepEqual(readdirSync(args.jobsDir), []);
	}
});

test("a thrown step still removes the container and the fixture", async () => {
	const docker = fakeDocker({
		inspect: async () => {
			throw new Error("spawn EMFILE");
		},
	});
	const args = probeArgs(docker);
	await assert.rejects(() => runLiveProbes(args), /EMFILE/);
	assert.ok(docker.calls.some((a) => a[0] === "rm" && a[2] === ID));
	assert.deepEqual(readdirSync(args.jobsDir), []);
});

test("two concurrent runs never remove each other's container or fixture", async () => {
	const jobsDir = tempDir("pi-live-jobs-");
	const a = fakeDocker({}, { id: "a".repeat(64) });
	const b = fakeDocker({}, { id: "b".repeat(64) });
	await Promise.all([
		runLiveProbes(probeArgs(a, { jobsDir, pid: 1, nonce: "x", isAlive: () => true })),
		runLiveProbes(probeArgs(b, { jobsDir, pid: 2, nonce: "y", isAlive: () => true })),
	]);
	assert.deepEqual(a.calls.filter((c) => c[0] === "rm").map((c) => c[2]), ["a".repeat(64), "pi-dispatch-live-pin-1-x"]);
	assert.deepEqual(b.calls.filter((c) => c[0] === "rm").map((c) => c[2]), ["b".repeat(64), "pi-dispatch-live-pin-2-y"]);
	assert.ok(a.calls.find((c) => c[0] === "run").some((x) => x === "--name=pi-dispatch-live-probe-1-x"));
});

test("a container that could not be removed is said, with the command", async () => {
	const docker = fakeDocker({ rm: async () => ({ code: 1, stdout: "", stderr: "" }) });
	const result = await runLiveProbes(probeArgs(docker));
	assert.match(result.notes[0], new RegExp(`docker rm -f ${ID}`));
});

test("a pinning container that WAS created is removed by its own ID and pinning fails", async () => {
	const pinId = "c".repeat(64);
	const docker = fakeDocker({ pin: async () => ({ code: 0, stdout: `${pinId}\n`, stderr: "" }) });
	const result = await runLiveProbes(probeArgs(docker));
	assert.equal(result.verdicts.find((v) => v.property === "imagePinning").ok, false);
	assert.deepEqual(docker.calls.filter((a) => a[0] === "rm").map((a) => a[2]), [ID, pinId]);
});

test("the stale-fixture sweep removes only a dead PID's fixture of mkdtemp's exact shape, never a live run's, its own, or a lookalike", () => {
	const jobsDir = tempDir("pi-live-sweep-");
	const target = tempDir("pi-live-sweep-target-");
	writeFileSync(join(target, "keep.txt"), "x");
	for (const d of [`${LIVE_PREFIX}100-aB3xYz`, `${LIVE_PREFIX}200-bbbbbb`, `${LIVE_PREFIX}300-cccccc`, `${LIVE_PREFIX}98765-notes`, "some-job-dir"]) mkdirSync(join(jobsDir, d));
	writeFileSync(join(jobsDir, `${LIVE_PREFIX}101-fil3ab`), "a file, not a fixture");
	symlinkSync(target, join(jobsDir, `${LIVE_PREFIX}102-l1nkab`));
	const swept = sweepStaleFixtures({ jobsDir, pid: 300, fs: nodeFs, isAlive: (p) => p === 200 });
	assert.deepEqual(swept, [`fixture ${LIVE_PREFIX}100-aB3xYz`]);
	assert.deepEqual(readdirSync(jobsDir).sort(), [`${LIVE_PREFIX}101-fil3ab`, `${LIVE_PREFIX}102-l1nkab`, `${LIVE_PREFIX}200-bbbbbb`, `${LIVE_PREFIX}300-cccccc`, `${LIVE_PREFIX}98765-notes`, "some-job-dir"]);
	assert.ok(existsSync(join(target, "keep.txt")), "a symlink's target is never touched");
	assert.deepEqual(sweepStaleFixtures({ jobsDir: join(jobsDir, "absent"), pid: 1, fs: nodeFs, isAlive: () => false }), [], "an unreadable dir sweeps nothing and does not throw");
});

test("the container sweep removes a probe or pin a DEAD pid left, by ID, and says so; never a live run's, its own, or another name", async () => {
	const calls = [];
	const listing = [
		`${"1".repeat(12)} pi-dispatch-live-probe-100-abc123`,
		`${"2".repeat(12)} pi-dispatch-live-pin-100-abc123`,
		`${"3".repeat(12)} pi-dispatch-live-probe-200-def456`,
		`${"4".repeat(12)} pi-dispatch-live-probe-300-aaa111`,
		`${"5".repeat(12)} pi-dispatch-live-probe-100-notes`,
		`${"6".repeat(12)} pi-job-pi-dispatch-live-probe-100-abc123`,
	].join("\n");
	const step = async (args) => (calls.push(args), args[0] === "ps" ? { code: 0, stdout: listing } : { code: 0, stdout: "" });
	const swept = await sweepStaleContainers({ step, pid: 300, isAlive: (p) => p === 200 });
	assert.deepEqual(swept, ["container pi-dispatch-live-probe-100-abc123", "container pi-dispatch-live-pin-100-abc123"]);
	assert.deepEqual(calls.filter((a) => a[0] === "rm").map((a) => a[2]), ["1".repeat(12), "2".repeat(12)]);
	assert.deepEqual(await sweepStaleContainers({ step: async () => ({ code: 1, stdout: "" }), pid: 1, isAlive: () => false }), [], "a docker that cannot list sweeps nothing");
	const refusing = async (args) => (args[0] === "ps" ? { code: 0, stdout: listing } : { code: 1, stdout: "" });
	assert.deepEqual(await sweepStaleContainers({ step: refusing, pid: 300, isAlive: () => false }), [], "a removal that failed is not reported as done");
});

test("the fixture is created under jobsDir, resolved, EMPTY, and in a job's own modes: 0700 job and session dirs (#341)", async () => {
	const docker = fakeDocker();
	const chmods = [];
	const made = new Map();
	const fs = {
		...nodeFs,
		chmodSync: (p, m) => (chmods.push([p, m]), chmodSync(p, m)),
		mkdirSync: (p, o) => {
			const r = mkdirSync(p, o);
			if (p.includes("pi-dispatch-live-4242-")) made.set(p.split("/").at(-1), { mode: statSync(p).mode & 0o777, entries: readdirSync(p).length });
			return r;
		},
	};
	const args = probeArgs(docker, { fs });
	await runLiveProbes(args);
	assert.deepEqual(chmods, [], "no chmod widens a mode: a probe in friendlier modes than a job passed on hosts where every job failed");
	assert.deepEqual([...made.keys()].sort(), ["global", "job", "outbox", "session", "workspace"]);
	for (const dir of ["job", "session"]) assert.equal(made.get(dir).mode, 0o700, `${dir} is 0700, as prepare's mkdtemp and the session store make it`);
	for (const [dir, { entries }] of made) assert.equal(entries, 0, `${dir} is created empty (CONST-ISOLATION-CONTAINER-PER-JOB)`);
	const runArgs = docker.calls.find((a) => a[0] === "run" && a.includes("sleep"));
	const jobMount = runArgs.find((a) => a.endsWith(":/job:ro"));
	assert.ok(jobMount.startsWith(realpathSync(args.jobsDir)), "under the worker's own jobs dir, realpath'd");
	assert.equal(existsSync(jobMount.split(":")[0]), false, "and removed");
});

test("a live run passes the job user into both probes, checks the host owner, and says what uid PID 1 ran as (#341)", async () => {
	const docker = fakeDocker();
	const args = probeArgs(docker, { user: "1234:1234", euid: process.geteuid?.() ?? 0 });
	const result = await runLiveProbes(args);
	assert.equal(result.ran, true);
	assert.ok(docker.calls.filter((a) => a[0] === "run").every((a) => a.includes("--user=1234:1234")), "the reading probe and the pinning probe alike");
	assert.equal(result.ranAs, 1001, "read from PID 1's Uid line, not assumed from the decision");
	assert.equal(result.verdicts.find((v) => v.property === "localFolders").ok, true, "this shell wrote the fake's nonce, so the owner is this shell's");

	const other = fakeDocker();
	const theirs = await runLiveProbes(probeArgs(other, { euid: 999_999, fs: { ...nodeFs, statSync: () => ({ uid: 1001 }) } }));
	assert.equal(theirs.verdicts.find((v) => v.property === "localFolders").cause, "not-yours");

	// The outbox and session writes are read back too: a container that said "wrote" without landing one is not visible.
	const partial = fakeDocker({
		write: (args) => {
			const runArgs = partial.calls.find((a) => a[0] === "run" && a.includes("sleep"));
			const ws = runArgs.find((a) => a.endsWith(":/workspace")).split(":")[0];
			writeFileSync(join(ws, ".pi-dispatch-live-probe"), args.at(-1));
			return { code: 0, stdout: "wrote\n", stderr: "" };
		},
	});
	const missing = await runLiveProbes(probeArgs(partial));
	assert.equal(missing.verdicts.find((v) => v.property === "localFolders").cause, "not-visible");
	for (const skipped of ["/outbox", "/session"]) {
		const one = fakeDocker({
			write: (args) => {
				const runArgs = one.calls.find((a) => a[0] === "run" && a.includes("sleep"));
				for (const dest of ["/workspace", "/outbox", "/session"].filter((d) => d !== skipped)) {
					writeFileSync(join(runArgs.find((a) => a.endsWith(`:${dest}`)).split(":")[0], ".pi-dispatch-live-probe"), args.at(-1));
				}
				return { code: 0, stdout: "wrote\n", stderr: "" };
			},
		});
		const v = (await runLiveProbes(probeArgs(one))).verdicts.find((x) => x.property === "localFolders");
		assert.equal(v.cause, "not-visible", skipped);
		assert.match(v.detail, new RegExp(`inside ${skipped} is not visible`), `${skipped}: the failure names the mount`);
	}
});

// --- issue #344: ephemeral and jobToJobIsolation ----------------------------------------------------------------

const LIVE_EGRESS = { armed: true, results: [], proxy: "pi-dispatch-egress-proxy", proxyRunning: true };
const instant = () => {
	let t = 0;
	return { now: () => t, delay: async (ms) => (t += ms) };
};

test("the ephemeral and peer argv are the job builder's: every isolation flag, the job user, no environment", () => {
	const ephemeral = ephemeralRunArgs({ image: "pi-job:x", name: "pi-dispatch-live-ephemeral-1-n", fixture: FIXTURE, nonce: "n", run: 2, user: "1234:1234" });
	const peer = peerRunArgs({ image: "pi-job:x", name: "pi-dispatch-live-peer1-1-n", fixture: FIXTURE, network: "pi-dispatch-live-peer1-1-n-net", nonce: "n", seconds: 90, user: "1234:1234" });
	for (const args of [ephemeral, peer]) {
		for (const flag of ISOLATION_FLAGS) assert.ok(args.includes(flag), flag);
		assert.ok(args.includes("--user=1234:1234"));
		assert.equal(args.includes("-e"), false, "an EMPTY environment, as every live-probe container");
	}
	assert.deepEqual(ephemeral.slice(-6), ["pi-job:x", "-c", EPHEMERAL_SCRIPT, "sh", "n", "2"]);
	assert.ok(ephemeral.includes("--entrypoint") && ephemeral[ephemeral.indexOf("--entrypoint") + 1] === "sh");
	assert.ok(peer.includes("--network=pi-dispatch-live-peer1-1-n-net"), "its own job network, as a job with egress armed");
	assert.ok(!peer.includes("--network=none"));
	assert.deepEqual(peer.slice(-6), ["pi-job:x", "--eval", PEER_SCRIPT, "n", String(PEER_PORT), "90"]);
	for (const script of [EPHEMERAL_SCRIPT, PEER_SCRIPT, CONNECT_SCRIPT]) assert.ok(!script.includes("${"), "constant: no host value in the text");
	assert.deepEqual([...LIVE_CONTAINER_KINDS], ["probe", "pin", "ephemeral", "peer1", "peer2", "display"]);
});

test("ephemeralVerdict: a survivor, a held name, a reused container or residue fails; anything unfinished is not read back", () => {
	const gone = (ms = 40) => ({ state: "gone", ms });
	const ok = { started: true, id: "a".repeat(64), removal: gone() };
	const next = { started: true, id: "b".repeat(64), removal: gone(60) };
	const markers = { first: "n", second: "n" };
	const v = (over) => ephemeralVerdict({ first: ok, second: next, markers, nonce: "n", ...over });
	assert.equal(v({}).ok, true);
	assert.match(v({}).detail, /in 40 ms and 60 ms/);
	for (const [label, over, cause] of [
		["first survived", { first: { ...ok, removal: { state: "exited", ms: 10_000 } }, second: null }, "survived"],
		["name held", { second: { started: false, id: null, nameHeld: true, removal: null } }, "name-held"],
		["reused", { second: { ...next, id: ok.id } }, "reused"],
		["residue", { markers: { first: "n", second: "residue" } }, "residue"],
		["second survived", { second: { ...next, removal: { state: "exited", ms: 10_000 } } }, "survived"],
	]) {
		const got = v(over);
		assert.deepEqual([got.ok, got.warn, got.cause], [false, undefined, cause], label);
	}
	for (const [label, over] of [
		["first did not start", { first: { started: false, id: null, removal: null }, second: null }],
		["first still running", { first: { ...ok, removal: { state: "present", ms: 10_000 } }, second: null }],
		["ps unanswered", { second: { ...next, removal: { state: "unanswered", ms: 1 } } }],
		["second did not start", { second: { started: false, id: null, nameHeld: false, removal: null } }],
		["marker missing", { markers: { first: "n", second: null } }],
	]) {
		assert.equal(v(over).warn, true, label);
	}
	// A first run still running is not a held name: the second conflicts with a container that is merely slow.
	assert.equal(v({ first: { ...ok, removal: { state: "present", ms: 10_000 } }, second: { started: false, id: null, nameHeld: true, removal: null } }).warn, true);
});

test("jobToJobIsolationVerdict: a peer reached fails before any missing reading; an unproven block is not read back", () => {
	const peerTargets = ["pi-dispatch-live-peer2-1-n:47431", "10.99.0.3:47431"];
	const base = { armed: true, proxyRunning: true, networksCreated: true, peersStarted: true, proxyTarget: "pi-dispatch-egress-proxy:3128", peerTargets, peerAddresses: ["10.99.0.3:47431"] };
	const fromPeer1 = (over = {}) => new Map([["pi-dispatch-egress-proxy:3128", "connected"], ["pi-dispatch-live-peer2-1-n:47431", "eai_again"], ["10.99.0.3:47431", "enetunreach"], ...Object.entries(over)]);
	const answered = new Map([["10.99.0.3:47431", "reached"]]);
	const held = jobToJobIsolationVerdict({ ...base, fromPeer1: fromPeer1(), controlBefore: answered, controlAfter: answered });
	assert.equal(held.ok, true);
	assert.match(held.detail, /none of peer2's 2 name\(s\) and address\(es\).*answered itself before and after/);
	// A reach fails with NOTHING else there: no controls, no proxy line, not even an address list.
	for (const bare of [{ fromPeer1: new Map([["10.99.0.3:47431", "reached"]]) }, { fromPeer1: new Map([["10.99.0.3:47431", "reached"], ["pi-dispatch-egress-proxy:3128", "timeout"]]), peerAddresses: [] }]) {
		const reached = jobToJobIsolationVerdict({ ...base, ...bare });
		assert.deepEqual([reached.ok, reached.warn, reached.cause], [false, undefined, "reached"], JSON.stringify([...bare.fromPeer1]));
	}
	for (const [label, over] of [
		["policy off", { armed: false }],
		["policy unreadable", { armed: null }],
		["proxy down", { proxyRunning: false }],
		["no networks", { networksCreated: false }],
		["no peers", { peersStarted: false }],
		["names only, no address", { peerAddresses: [], peerTargets: ["pi-dispatch-live-peer2-1-n:47431"], fromPeer1: fromPeer1(), controlBefore: answered, controlAfter: answered }],
		["proxy unreached", { fromPeer1: fromPeer1({ "pi-dispatch-egress-proxy:3128": "timeout" }), controlBefore: answered, controlAfter: answered }],
		["a line missing", { fromPeer1: new Map([["pi-dispatch-egress-proxy:3128", "connected"]]), controlBefore: answered, controlAfter: answered }],
		["listener not up before the attempt", { fromPeer1: fromPeer1({ "10.99.0.3:47431": "econnrefused" }), controlBefore: new Map([["10.99.0.3:47431", "econnrefused"]]), controlAfter: answered }],
		["no control before", { fromPeer1: fromPeer1(), controlBefore: new Map(), controlAfter: answered }],
		["listener gone after", { fromPeer1: fromPeer1(), controlBefore: answered, controlAfter: new Map() }],
		["a control that answered one of two addresses", { peerAddresses: ["10.99.0.3:47431", "[fd00::3]:47431"], peerTargets: [...peerTargets, "[fd00::3]:47431"], fromPeer1: fromPeer1({ "[fd00::3]:47431": "econnrefused" }), controlBefore: answered, controlAfter: answered }],
		["a control that answered only targets peer1 never tried", { fromPeer1: fromPeer1(), controlBefore: new Map([["127.0.0.1:47431", "reached"]]), controlAfter: new Map([["127.0.0.1:47431", "reached"]]) }],
		["accepted without the nonce", { fromPeer1: fromPeer1({ "10.99.0.3:47431": "connected" }), controlBefore: answered, controlAfter: answered }],
	]) {
		const got = jobToJobIsolationVerdict({ ...base, ...over });
		assert.deepEqual([got.ok, got.warn], [false, true], label);
	}
	assert.match(jobToJobIsolationVerdict({ ...base, armed: null }).detail, /PI_EGRESS could not be read/, "a malformed PI_EGRESS is not reported as off");
});

test("parseConnectResults and peerTargetsOf read what the scripts and inspect print, and nothing else", () => {
	assert.deepEqual([...parseConnectResults("a:1 reached\n[fd00::3]:47431 enetunreach\n\ngarbage\nb:2 \u001b[31mreached\nc:3 Reached\nd:4 enetunreach\u001b[2J\n")], [["a:1", "reached"], ["[fd00::3]:47431", "enetunreach"]], "a result that is not a plain lower-case word is dropped");
	const inspect = JSON.stringify({ net: { IPAddress: "10.99.0.3", GlobalIPv6Address: "fd00::3", DNSNames: ["peer2", "35b76264799a"], Aliases: ["alias"] }, other: { IPAddress: "172.17.0.2" } });
	assert.deepEqual(peerTargetsOf(inspect, { network: "net", name: "peer2" }), {
		targets: ["peer2:47431", "35b76264799a:47431", "alias:47431", "10.99.0.3:47431", "[fd00::3]:47431"],
		addresses: ["10.99.0.3:47431", "[fd00::3]:47431"],
	}, "addresses come from the address FIELDS: a short ID that starts with a digit is still a name");
	assert.deepEqual(peerTargetsOf(JSON.stringify({ net: { IPAddress: "", GlobalIPv6Address: "", DNSNames: ["peer2"] } }), { network: "net", name: "peer2" }), { targets: ["peer2:47431"], addresses: [] });
	assert.deepEqual(peerTargetsOf(inspect, { network: "missing", name: "p" }), { targets: [], addresses: [] });
	assert.deepEqual(peerTargetsOf("not json", { network: "net", name: "p" }), { targets: [], addresses: [] });
});

test("awaitRemoved polls until the container is gone, and gives up at the deadline without a real clock", async () => {
	const clock = instant();
	let polls = 0;
	const present = async () => (polls++, { code: 0, stdout: `${"a".repeat(64)} running\n` });
	assert.deepEqual(await awaitRemoved({ step: present, id: "a".repeat(64), ...clock, deadlineMs: 1000, pollMs: 100 }), { state: "present", ms: 1000 });
	assert.equal(polls, 11, "bounded by the deadline, not by the daemon");
	const exited = async () => ({ code: 0, stdout: `${"a".repeat(64)} exited\n` });
	assert.equal((await awaitRemoved({ step: exited, id: "a".repeat(64), ...instant(), deadlineMs: 1000 })).state, "exited");
	let answers = [`${"a".repeat(64)} removing\n`, ""];
	const soon = async () => ({ code: 0, stdout: answers.shift() });
	assert.deepEqual(await awaitRemoved({ step: soon, id: "a".repeat(64), ...instant(), pollMs: 100 }), { state: "gone", ms: 100 });
	assert.equal((await awaitRemoved({ step: async () => ({ code: 1, stdout: "" }), id: "a", ...instant() })).state, "unanswered");
	assert.equal(LIVE_REMOVAL_DEADLINE_MS, 10_000);
});

test("ephemeral: two runs under one name, each seen gone and never removed again; a container without --rm is a survivor", async () => {
	const docker = fakeDocker();
	const result = await runLiveProbes(probeArgs(docker, { ...instant() }));
	const eph = result.verdicts.find((v) => v.property === "ephemeral");
	assert.equal(eph.ok, true, eph.detail);
	const runs = docker.calls.filter((a) => a[0] === "run" && a.includes(EPHEMERAL_SCRIPT));
	assert.equal(runs.length, 2);
	assert.equal(new Set(runs.map((a) => a.find((x) => x.startsWith("--name=")))).size, 1, "the same name both times");
	assert.ok(!docker.calls.some((a) => a[0] === "rm" && /^[12]+$/.test(a[2])), "a container seen gone is never rm -f'd");

	const noRm = fakeDocker({
		ephemeral: async (args) => {
			const ws = args.flatMap((a, i) => (args[i - 1] === "-v" ? [a] : [])).find((v) => v.split(":")[1] === "/workspace").split(":")[0];
			writeFileSync(join(ws, `.pi-dispatch-live-ephemeral-${args.at(-1)}`), args.at(-2));
			return { code: 0, stdout: `${"7".repeat(64)}\n`, stderr: "" };
		},
	});
	const kept = await runLiveProbes(probeArgs(noRm, { ...instant() }));
	const survived = kept.verdicts.find((v) => v.property === "ephemeral");
	assert.equal(survived.cause, "survived");
	assert.ok(noRm.calls.some((a) => a[0] === "rm" && a[2] === "7".repeat(64)), "a survivor is removed by its ID");
	assert.equal(noRm.calls.filter((a) => a[0] === "run" && a.includes(EPHEMERAL_SCRIPT)).length, 1, "no second run into a name the first still holds");
	const armed = fakeDocker({ ephemeral: async () => ({ code: 0, stdout: `${"7".repeat(64)}\n`, stderr: "" }) });
	await runLiveProbes(probeArgs(armed, { egress: LIVE_EGRESS }));
	const survivorGone = armed.calls.findIndex((a) => a[0] === "rm" && a[2] === "7".repeat(64));
	assert.ok(survivorGone > 0 && survivorGone < armed.calls.findIndex((a) => a[0] === "network" && a[1] === "create"), "and removed in its own phase, before the peers' networks exist");
});

test("jobToJobIsolation, armed: two job networks, two peers, a control before and after the attempt, then peers BEFORE networks", async () => {
	const docker = fakeDocker();
	const args = probeArgs(docker, { egress: LIVE_EGRESS, ...instant() });
	const result = await runLiveProbes(args);
	const j2j = result.verdicts.find((v) => v.property === "jobToJobIsolation");
	assert.equal(j2j.ok, true, j2j.detail);
	const creates = docker.calls.filter((a) => a[0] === "network" && a[1] === "create");
	assert.deepEqual(creates, [["network", "create", "--internal", "pi-dispatch-live-peer1-4242-n0nce-net"], ["network", "create", "--internal", "pi-dispatch-live-peer2-4242-n0nce-net"]]);
	assert.ok(docker.calls.some((a) => a.join(" ") === "network connect pi-dispatch-live-peer1-4242-n0nce-net pi-dispatch-egress-proxy"));
	const execs = docker.calls.filter((a) => a[0] === "exec" && a.includes(CONNECT_SCRIPT));
	assert.deepEqual(execs.map((a) => a[1]), ["c".repeat(64), "b".repeat(64), "c".repeat(64)], "peer2's control, peer1's attempt, peer2's control again");
	const argvOf = (a) => a.slice(a.indexOf(CONNECT_SCRIPT) + 1);
	assert.deepEqual(argvOf(execs[1]), ["n0nce", "pi-dispatch-egress-proxy:3128", "pi-dispatch-live-peer2-4242-n0nce:47431", "cccccccccccc:47431", "10.99.0.3:47431"]);
	for (const control of [execs[0], execs[2]]) assert.deepEqual(argvOf(control), ["n0nce", "10.99.0.3:47431"], "the control tries peer2's own ADDRESSES, never a name");
	const peerRuns = docker.calls.filter((a) => a[0] === "run" && a.includes(PEER_SCRIPT));
	assert.deepEqual(peerRuns.map((a) => a.filter((x) => x.startsWith("--network"))), [["--network=pi-dispatch-live-peer1-4242-n0nce-net"], ["--network=pi-dispatch-live-peer2-4242-n0nce-net"]], "each peer's ONLY network is its own");
	const at = (pred) => docker.calls.findIndex(pred);
	const peersGone = Math.max(at((a) => a[0] === "rm" && a[2] === "b".repeat(64)), at((a) => a[0] === "rm" && a[2] === "c".repeat(64)));
	const firstNetworkRm = at((a) => a[0] === "network" && a[1] === "rm");
	assert.ok(peersGone > 0 && firstNetworkRm > peersGone, "peers are removed before their networks");
	assert.ok(docker.calls.filter((a) => a[0] === "network" && a[1] === "rm").every((a) => !a.includes("-f")), "never network rm -f");
	assert.deepEqual(readdirSync(args.jobsDir), []);
	assert.deepEqual(result.notes, []);
	for (const name of [...Object.values(liveNames(4242, "n0nce")), "pi-dispatch-live-peer1-4242-n0nce-net", "pi-dispatch-live-peer2-4242-n0nce-net"]) {
		assert.ok(!name.includes(JOB_NAME_PREFIX) && !name.includes("pi-sandbox-"), `${name} sits outside the job and sandbox reapers' names`);
	}
});

test("jobToJobIsolation: a reach fails; the policy off or the proxy down builds no network; a half-built phase is torn down", async () => {
	const reaching = fakeDocker({ connect: async (a) => ({ code: 0, stdout: a.slice(a.indexOf(CONNECT_SCRIPT) + 2).map((t) => `${t} ${t.startsWith("10.") ? "reached" : "connected"}`).join("\n") }) });
	const reached = (await runLiveProbes(probeArgs(reaching, { egress: LIVE_EGRESS, ...instant() }))).verdicts.find((v) => v.property === "jobToJobIsolation");
	assert.deepEqual([reached.ok, reached.cause], [false, "reached"]);

	for (const egress of [{ armed: false, results: [] }, { ...LIVE_EGRESS, proxyRunning: false }]) {
		const docker = fakeDocker();
		await runLiveProbes(probeArgs(docker, { egress, ...instant() }));
		assert.deepEqual(docker.calls.filter((a) => a[0] === "network").map((a) => a[1]), ["ls"], `only the sweep's listing: ${JSON.stringify(egress)}`);
		assert.ok(!docker.calls.some((a) => a.includes(PEER_SCRIPT)));
	}

	const half = fakeDocker({ peer: async (a) => (a.some((x) => x.includes("-peer2-")) ? { code: 125, stdout: "", stderr: "" } : { code: 0, stdout: `${"b".repeat(64)}\n`, stderr: "" }) });
	const args = probeArgs(half, { egress: LIVE_EGRESS, ...instant() });
	const partial = await runLiveProbes(args);
	assert.equal(partial.verdicts.find((v) => v.property === "jobToJobIsolation").warn, true);
	assert.ok(half.calls.some((a) => a[0] === "rm" && a[2] === "b".repeat(64)), "peer1 removed by ID");
	assert.equal(half.calls.filter((a) => a[0] === "network" && a[1] === "rm").length, 2, "both networks removed");
	assert.deepEqual(readdirSync(args.jobsDir), []);

	const noNet = fakeDocker({ "network-create": async (a) => ({ code: a[3].includes("peer2") ? 1 : 0, stdout: "" }) });
	const noNetResult = await runLiveProbes(probeArgs(noNet, { egress: LIVE_EGRESS, ...instant() }));
	assert.equal(noNetResult.verdicts.find((v) => v.property === "jobToJobIsolation").warn, true);
	assert.ok(!noNet.calls.some((a) => a.includes(PEER_SCRIPT)), "no peer runs without both networks");
	assert.ok(noNet.calls.some((a) => a.join(" ") === "network rm pi-dispatch-live-peer1-4242-n0nce-net"), "the network that was made is removed");
});

test("sweepStaleNetworks removes only a dead run's peer networks: never one a probe container is on, never with -f, and says when one stays", async () => {
	const calls = [];
	const listing = [
		"pi-dispatch-live-peer1-100-abc123-net",
		"pi-dispatch-live-peer2-100-abc123-net",
		"pi-dispatch-live-peer1-200-def456-net",
		"pi-dispatch-live-peer1-300-aaa111-net",
		"pi-job-x-net",
		"pi-dispatch-live-probe-100-abc123-net",
		"pi-dispatch-live-peer2-400-bbb222-net",
	].join("\n");
	const attached = {
		"pi-dispatch-live-peer1-100-abc123-net": { e1: { Name: "an-old-proxy-name" }, e4: { Name: "some-other-container" } },
		"pi-dispatch-live-peer2-100-abc123-net": {},
		// A PID from another namespace reads as dead here; its peer still on the network says the run is not over.
		"pi-dispatch-live-peer2-400-bbb222-net": { e2: { Name: "pi-dispatch-live-peer2-400-bbb222" }, e3: { Name: "pi-dispatch-egress-proxy" } },
	};
	const step = async (args) => {
		calls.push(args);
		if (args[1] === "ls") return { code: 0, stdout: listing };
		if (args[1] === "inspect") return { code: 0, stdout: JSON.stringify(attached[args.at(-1)] ?? {}) };
		return { code: 0, stdout: "" };
	};
	const notes = [];
	const swept = await sweepStaleNetworks({ step, pid: 300, isAlive: (p) => p === 200, notes, gate: OPEN });
	assert.deepEqual(swept, ["network pi-dispatch-live-peer1-100-abc123-net (after detaching an-old-proxy-name, some-other-container)", "network pi-dispatch-live-peer2-100-abc123-net"], "every endpoint it detached is said: one may be a container this sweep did not make");
	assert.deepEqual(calls.filter((a) => a[1] === "disconnect" || a[1] === "rm"), [
		["network", "disconnect", "-f", "pi-dispatch-live-peer1-100-abc123-net", "an-old-proxy-name"],
		["network", "disconnect", "-f", "pi-dispatch-live-peer1-100-abc123-net", "some-other-container"],
		["network", "rm", "pi-dispatch-live-peer1-100-abc123-net"],
		["network", "rm", "pi-dispatch-live-peer2-100-abc123-net"],
	], "whatever that run attached is detached, and a network a probe container is still on is not touched");
	assert.deepEqual(notes, []);
	const stays = async (args) => (args[1] === "ls" ? { code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net" } : args[1] === "inspect" ? { code: 0, stdout: JSON.stringify({ e9: { Name: "some-other-container" } }) } : { code: args[1] === "rm" ? 1 : 0, stdout: "" });
	const stayNotes = [];
	assert.deepEqual(await sweepStaleNetworks({ step: stays, pid: 300, isAlive: () => false, notes: stayNotes, gate: OPEN }), [], "a network that would not go is not reported as removed");
	assert.deepEqual(stayNotes, ["the stale network pi-dispatch-live-peer1-100-abc123-net (after detaching some-other-container) could not be removed: docker network rm pi-dispatch-live-peer1-100-abc123-net"]);
	const unreadable = async (args) => (calls.push(args), args[1] === "ls" ? { code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net" } : { code: 1, stdout: "" });
	const before = calls.length;
	assert.deepEqual(await sweepStaleNetworks({ step: unreadable, pid: 300, isAlive: () => false, gate: OPEN }), []);
	assert.deepEqual(calls.slice(before).map((a) => a[1]), ["ls", "inspect"], "a network whose attachments cannot be read is left alone");
});

test("on podman the peer sweep reads members with `ps -a`, detaches a STOPPED member too, and a stopped probe still keeps the network (#452)", async () => {
	// Podman 4.9.3 answers `network inspect --format {{json .Containers}}` with exit 125 for every network (measured), and
	// Podman's `network rm` refuses while a member in ANY state remains (4.9.3 and 5.8.1), so a stopped proxy on a dead
	// run's peer network kept it forever. The rows are `ps -a`'s, as both versions print them.
	const members = {
		"pi-dispatch-live-peer1-100-abc123-net": "pi-dispatch-egress-proxy\texited\nsome-other-container\trunning\n",
		"pi-dispatch-live-peer2-100-abc123-net": "",
		// A probe that is only `created` is still a run in progress for this sweep: never touched.
		"pi-dispatch-live-peer1-400-bbb222-net": "pi-dispatch-live-peer1-400-bbb222\tcreated\npi-dispatch-egress-proxy\trunning\n",
	};
	const calls = [];
	const step = async (args) => {
		calls.push(args);
		if (args[0] === "network" && args[1] === "ls") return { code: 0, stdout: Object.keys(members).join("\n") };
		if (args[0] === "ps") return { code: 0, stdout: members[args[args.indexOf("--filter") + 1].slice("network=".length)] ?? "" };
		if (args[1] === "exists") return { code: 0, stdout: "" };
		return { code: 0, stdout: "" };
	};
	const notes = [];
	const swept = await sweepStaleNetworks({ step, pid: 300, isAlive: () => false, notes, bin: "podman", gate: OPEN });
	assert.deepEqual(swept, ["network pi-dispatch-live-peer1-100-abc123-net (after detaching some-other-container, pi-dispatch-egress-proxy)", "network pi-dispatch-live-peer2-100-abc123-net"]);
	assert.deepEqual(calls.filter((a) => a[1] === "disconnect" || a[1] === "rm"), [
		["network", "disconnect", "-f", "pi-dispatch-live-peer1-100-abc123-net", "some-other-container"],
		["network", "disconnect", "-f", "pi-dispatch-live-peer1-100-abc123-net", "pi-dispatch-egress-proxy"],
		["network", "rm", "pi-dispatch-live-peer1-100-abc123-net"],
		["network", "rm", "pi-dispatch-live-peer2-100-abc123-net"],
	]);
	assert.ok(!calls.some((a) => a.includes("{{json .Containers}}")), "never the read 4.9 cannot answer");
	assert.deepEqual(notes, []);
	// A network gone between the listing and the read is passed over; one Podman cannot say exists is too (silent here).
	for (const code of [1, 125]) {
		const quiet = [];
		const s = async (args) => (quiet.push(args), args[1] === "ls" ? { code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net" } : args[1] === "exists" ? { code, stdout: "" } : { code: 0, stdout: "" });
		assert.deepEqual(await sweepStaleNetworks({ step: s, pid: 300, isAlive: () => false, bin: "podman", gate: OPEN }), [], String(code));
		assert.ok(!quiet.some((a) => a[1] === "disconnect" || a[1] === "rm"), String(code));
	}
});

test("the container sweep matches every kind liveNames makes, and still only a dead run's", async () => {
	const calls = [];
	const listing = LIVE_CONTAINER_KINDS.map((k, i) => `${String(i + 1).repeat(12)} pi-dispatch-live-${k}-100-abc123`).join("\n");
	const step = async (args) => (calls.push(args), args[0] === "ps" ? { code: 0, stdout: listing } : { code: 0, stdout: "" });
	const swept = await sweepStaleContainers({ step, pid: 1, isAlive: () => false });
	assert.deepEqual(swept, LIVE_CONTAINER_KINDS.map((k) => `container pi-dispatch-live-${k}-100-abc123`));
	assert.deepEqual(await sweepStaleContainers({ step, pid: 1, isAlive: () => true }), []);
});

test("ephemeral: a held name is the daemon's own words; a second run that printed its ID and failed is not a held name (#344)", async () => {
	// The first run holds (gone at once, its marker written); the second answers as `second` says.
	const pair = (second) => {
		let runs = 0;
		const docker = fakeDocker({
			ephemeral: async (args) => {
				runs++;
				if (runs === 2) return second(args);
				const ws = args.flatMap((a, i) => (args[i - 1] === "-v" ? [a] : [])).find((v) => v.split(":")[1] === "/workspace").split(":")[0];
				writeFileSync(join(ws, ".pi-dispatch-live-ephemeral-1"), args.at(-2));
				return { code: 0, stdout: `${"d".repeat(64)}\n`, stderr: "" };
			},
			gone: async (args) => ({ code: 0, stdout: args.includes(`id=${"f".repeat(64)}`) ? `${"f".repeat(64)} created\n` : "" }),
		});
		return docker;
	};
	const ephemeralOf = async (docker) => (await runLiveProbes(probeArgs(docker, { ...instant() }))).verdicts.find((v) => v.property === "ephemeral");
	const dockerSays = 'docker: Error response from daemon: Conflict. The container name "/pi-dispatch-live-ephemeral-4242-n0nce" is already in use by container "0123". You have to remove (or rename) that container to be able to reuse that name.';
	const podmanSays = 'Error: creating container storage: the container name "pi-dispatch-live-ephemeral-4242-n0nce" is already in use by 0123. You have to remove that container to be able to reuse that name: that name is already in use';
	for (const stderr of [dockerSays, podmanSays]) {
		assert.equal((await ephemeralOf(pair(async () => ({ code: 125, stdout: "", stderr })))).cause, "name-held", stderr.slice(0, 20));
	}
	const ownWords = pair(async () => ({ code: 125, stdout: `${"f".repeat(64)}\n`, stderr: "Error: unable to start container: listen tcp: bind: address already in use" }));
	assert.notEqual((await ephemeralOf(ownWords)).cause, "name-held", "a run that printed its own ID made its container: whatever is 'already in use' after that is not the name");
	const own = pair(async () => ({ code: 125, stdout: `${"f".repeat(64)}\n`, stderr: "Error: unable to start container: OCI runtime error" }));
	const ownVerdict = await ephemeralOf(own);
	assert.deepEqual([ownVerdict.ok, ownVerdict.warn], [false, true], "its own container failing to start is not a held name");
	assert.ok(own.calls.some((a) => a[0] === "rm" && a[2] === "f".repeat(64)), "and it is removed by the ID it printed");
	const refusedOtherwise = await ephemeralOf(pair(async () => ({ code: 125, stdout: "", stderr: "docker: Error response from daemon: No such image" })));
	assert.deepEqual([refusedOtherwise.ok, refusedOtherwise.warn], [false, true], "a refusal in other words is not read back");
});

test("awaitRemoved counts Podman's stopped as stopped, matches only the container it was given, and a stopped survivor fails (#344)", async () => {
	const id = "a".repeat(64);
	const stateAfterDeadline = async (state) => (await awaitRemoved({ step: async () => ({ code: 0, stdout: `${id} ${state}\n` }), id, ...instant(), deadlineMs: 300 })).state;
	for (const state of ["exited", "Exited", "dead", "stopped"]) assert.equal(await stateAfterDeadline(state), "exited", state);
	for (const state of ["running", "created", "removing", "paused", "stopping", ""]) assert.equal(await stateAfterDeadline(state), "present", state);
	assert.equal((await awaitRemoved({ step: async () => ({ code: 0, stdout: `${"b".repeat(64)} exited\n` }), id, ...instant() })).state, "gone", "another container's line is not this one");
	const stuck = fakeDocker({ gone: async (args) => ({ code: 0, stdout: `${args.find((a) => a.startsWith("id=")).slice(3)} stopped\n` }) });
	assert.equal((await runLiveProbes(probeArgs(stuck, { removalDeadlineMs: 300 }))).verdicts.find((v) => v.property === "ephemeral").cause, "survived");
	assert.equal(stuck.calls.filter((a) => a[0] === "ps" && a.includes("--no-trunc")).length, 4, "polled every 100 ms up to the deadline it was GIVEN, and no longer");
});

test("jobToJobIsolation: a listener not up yet cannot pass for a block, no address reads nothing, and the proxy is the configured one (#344)", async () => {
	const j2jOf = async (docker, egress = LIVE_EGRESS) => (await runLiveProbes(probeArgs(docker, { egress, ...instant() }))).verdicts.find((v) => v.property === "jobToJobIsolation");
	const answer = (a, word) => ({ code: 0, stdout: a.slice(a.indexOf(CONNECT_SCRIPT) + 2).map((t) => `${t} ${word(t)}`).join("\n") });
	// Isolation BROKEN and peer2 slow to listen: the attempt is refused at its address, and the listener is up only later.
	let controls = 0;
	const slow = fakeDocker({
		control: async (a) => (controls++, answer(a, () => (controls === 1 ? "econnrefused" : "reached"))),
		connect: async (a) => answer(a, (t) => (t.startsWith("10.") ? "econnrefused" : t.endsWith(":3128") ? "connected" : "eai_again")),
	});
	const late = await j2jOf(slow);
	assert.deepEqual([late.ok, late.warn], [false, true]);
	assert.match(late.detail, /before the attempt/);

	for (const [label, over] of [
		["inspect gave no address", { "peer-inspect": async () => ({ code: 0, stdout: JSON.stringify({ elsewhere: { IPAddress: "10.1.1.1" } }) }) }],
		["inspect failed", { "peer-inspect": async () => ({ code: 1, stdout: "" }) }],
		["the control never reached peer2", { control: async (a) => answer(a, () => "econnrefused") }],
		["the control printed nothing", { control: async () => ({ code: 0, stdout: "" }) }],
		["the control failed", { control: async () => ({ code: 1, stdout: "" }) }],
	]) {
		const docker = fakeDocker(over);
		const got = await j2jOf(docker);
		assert.deepEqual([got.ok, got.warn], [false, true], label);
	}
	const noAddress = fakeDocker({ "peer-inspect": async () => ({ code: 0, stdout: "{}" }) });
	await j2jOf(noAddress);
	assert.ok(!noAddress.calls.some((a) => a[0] === "exec" && a[1] === "c".repeat(64)), "with no address there is no control to run");

	const named = fakeDocker({ connect: async (a) => answer(a, (t) => (t.startsWith("my-proxy:") ? "connected" : "enetunreach")) });
	assert.equal((await j2jOf(named, { ...LIVE_EGRESS, proxy: "my-proxy" })).ok, true);
	for (const net of ["pi-dispatch-live-peer1-4242-n0nce-net", "pi-dispatch-live-peer2-4242-n0nce-net"]) {
		assert.ok(named.calls.some((a) => a.join(" ") === `network connect ${net} my-proxy`), `PI_EGRESS_PROXY's name is the one attached to ${net}`);
		assert.ok(named.calls.some((a) => a.join(" ") === `network disconnect -f ${net} my-proxy`), "and the one detached");
	}
	const attempt = named.calls.find((a) => a[0] === "exec" && a[1] === "b".repeat(64));
	assert.equal(attempt[attempt.indexOf(CONNECT_SCRIPT) + 2], "my-proxy:3128", "and the one tried");
});

test("a peer network that stays is a note, one that never landed is silent, and a throw mid-phase removes peers, networks and fixture (#344)", async () => {
	const stays = fakeDocker({ "network-rm": async () => ({ code: 1, stdout: "" }), "network-inspect": async () => ({ code: 0, stdout: "" }) });
	const stayed = await runLiveProbes(probeArgs(stays, { egress: LIVE_EGRESS, ...instant() }));
	assert.deepEqual(stayed.notes, ["peer1", "peer2"].map((k) => `the network pi-dispatch-live-${k}-4242-n0nce-net could not be removed: docker network rm pi-dispatch-live-${k}-4242-n0nce-net`));

	for (const [label, inspect] of [
		["an inspect that timed out", async () => ({ code: null, stdout: "" })],
		["an inspect the daemon failed", async () => ({ code: 1, stdout: "", stderr: "Error response from daemon: context deadline exceeded" })],
		["a daemon that cannot be reached", async () => ({ code: 1, stdout: "", stderr: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock. Is the docker daemon running?" })],
		// Measured on both labs with DOCKER_CONTEXT naming a context that is gone: "not found", about the CLI, not the network.
		["the CLI's own context not found", async () => ({ code: 1, stdout: "", stderr: 'Failed to initialize: unable to resolve docker endpoint: context "gone": context not found: open /home/op/.docker/contexts/meta/x/meta.json: no such file or directory' })],
		["a driver plugin not found", async () => ({ code: 1, stdout: "", stderr: "Error response from daemon: network driver: plugin not found" })],
	]) {
		const unknown = fakeDocker({ "network-rm": async () => ({ code: 1, stdout: "" }), "network-inspect": inspect });
		const said = await runLiveProbes(probeArgs(unknown, { egress: LIVE_EGRESS }));
		assert.equal(said.notes.length, 2, `${label} is no answer, so the network that may still be there is said`);
	}
	// The wording MEASURED through Podman 5.8.2's Docker API with the real docker CLI (exit 1).
	const podmanAbsent = fakeDocker({ "network-rm": async () => ({ code: 1, stdout: "" }), "network-inspect": async (a) => ({ code: 1, stdout: "[]\n", stderr: `Error response from daemon: unable to find network with name or ID ${a.at(-1)}: network not found\n` }) });
	assert.deepEqual((await runLiveProbes(probeArgs(podmanAbsent, { egress: LIVE_EGRESS }))).notes, [], "Podman's words for a network that is not there");

	const neverLanded = fakeDocker({ "network-create": async () => ({ code: null, stdout: "" }), "network-rm": async () => ({ code: 1, stdout: "" }) });
	const quiet = await runLiveProbes(probeArgs(neverLanded, { egress: LIVE_EGRESS, ...instant() }));
	assert.deepEqual(quiet.notes, [], "a create that timed out and left nothing is not a leak to report");
	assert.ok(neverLanded.calls.some((a) => a.join(" ") === "network rm pi-dispatch-live-peer1-4242-n0nce-net"), "its removal is still tried: a create that timed out may have landed");
	assert.ok(!neverLanded.calls.some((a) => a.join(" ").includes("peer2-4242-n0nce-net")), "and the second network is never started");

	const throwing = fakeDocker({
		connect: async () => {
			throw new Error("spawn EMFILE");
		},
	});
	const args = probeArgs(throwing, { egress: LIVE_EGRESS, ...instant() });
	await assert.rejects(() => runLiveProbes(args), /EMFILE/);
	const at = (pred) => throwing.calls.findIndex(pred);
	const peer1Gone = at((a) => a[0] === "rm" && a[2] === "b".repeat(64));
	const peer2Gone = at((a) => a[0] === "rm" && a[2] === "c".repeat(64));
	assert.ok(peer1Gone > 0 && peer2Gone > 0, "both peers removed by ID");
	assert.deepEqual(throwing.calls.filter((a) => a[0] === "network" && a[1] === "rm").map((a) => a[2]), ["pi-dispatch-live-peer1-4242-n0nce-net", "pi-dispatch-live-peer2-4242-n0nce-net"]);
	assert.ok(at((a) => a[0] === "network" && a[1] === "rm") > Math.max(peer1Gone, peer2Gone), "then the networks");
	assert.deepEqual(readdirSync(args.jobsDir), [], "then the fixture");
});

test("the peer and connect scripts do what the verdicts read, run by this node on loopback (#344)", async () => {
	const { execFile, spawn } = await import("node:child_process");
	const net = await import("node:net");
	const listening = (server) => new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
	const answering = net.createServer((s) => s.end("n0nce\n"));
	const silent = net.createServer(() => {});
	const [answerPort, silentPort] = [await listening(answering), await listening(silent)];
	// Port 1 for the refusal: nothing unprivileged can listen there, so no other test's socket can take it mid-run.
	const closedPort = 1;
	try {
		const out = await new Promise((resolve, reject) => execFile(process.execPath, ["--eval", CONNECT_SCRIPT, "n0nce", `127.0.0.1:${answerPort}`, `127.0.0.1:${silentPort}`, `127.0.0.1:${closedPort}`, "[::1]:x", "no-port"], { timeout: 15_000 }, (err, stdout) => (err ? reject(err) : resolve(stdout))));
		assert.deepEqual([...parseConnectResults(out)], [[`127.0.0.1:${answerPort}`, "reached"], [`127.0.0.1:${silentPort}`, "connected"], [`127.0.0.1:${closedPort}`, "econnrefused"], ["[::1]:x", "unparsed"], ["no-port", "unparsed"]]);
	} finally {
		answering.close();
		silent.close();
	}

	// A free port is found by binding and closing one, and on a loaded suite another socket can take it before the peer
	// binds (PEER_SCRIPT swallows that error by design and simply never answers). So a peer that has not answered
	// within its window is replaced on a fresh port, rather than waited on forever or failed on the first race.
	const answeredOn = async () => {
		const free = net.createServer();
		const port = await listening(free);
		await new Promise((resolve) => free.close(resolve));
		const peer = spawn(process.execPath, ["--eval", PEER_SCRIPT, "n0nce", String(port), "60"], { stdio: ["ignore", "ignore", "pipe"] });
		let stderr = "";
		peer.stderr.on("data", (d) => (stderr += d));
		const started = performance.now();
		try {
			let said = "";
			while (!said.includes("n0nce") && peer.exitCode === null && performance.now() - started < 15_000) {
				said = await new Promise((resolve) => {
					const s = net.connect({ host: "127.0.0.1", port });
					let data = "";
					// Bounded whichever way it goes, and paced when nothing came back, so a port something else took
					// neither hangs this loop nor spins it.
					const done = () => {
						s.destroy();
						setTimeout(() => resolve(data), data ? 0 : 100);
					};
					s.setTimeout(2000, done);
					s.on("data", (d) => (data += d));
					s.on("end", done);
					s.on("error", done);
				});
			}
			return { said, detail: `port ${port}, ${Math.round(performance.now() - started)} ms, peer exit ${peer.exitCode}, stderr ${JSON.stringify(stderr)}` };
		} finally {
			peer.kill();
		}
	};
	const attempts = [];
	for (let i = 0; i < 3 && !attempts.at(-1)?.said.includes("n0nce"); i++) attempts.push(await answeredOn());
	assert.equal(attempts.at(-1).said, "n0nce\n", `every connection is answered with the nonce (${attempts.map((a) => a.detail).join("; ")})`);
});

test("when the peer phase's own teardown throws, the outer finally still removes the other peer, THEN the networks, then the fixture (#344)", async () => {
	const docker = fakeDocker({
		rm: async (args) => {
			if (args[2] === "b".repeat(64)) throw new Error("spawn EMFILE");
			return { code: 0, stdout: `${args.at(-1)}\n`, stderr: "" };
		},
	});
	const args = probeArgs(docker, { egress: LIVE_EGRESS });
	await assert.rejects(() => runLiveProbes(args), /EMFILE/);
	const at = (pred) => docker.calls.findIndex(pred);
	const peer2Gone = at((a) => a[0] === "rm" && a[2] === "c".repeat(64));
	assert.ok(peer2Gone > 0, "peer2 removed by the outer finally");
	assert.deepEqual(docker.calls.filter((a) => a[0] === "network" && a[1] === "rm").map((a) => a[2]), ["pi-dispatch-live-peer1-4242-n0nce-net", "pi-dispatch-live-peer2-4242-n0nce-net"]);
	assert.ok(at((a) => a[0] === "network" && a[1] === "rm") > peer2Gone, "networks only after every container");
	assert.equal(docker.calls.filter((a) => a[0] === "rm" && a[2] === "b".repeat(64)).length, 1, "a removal already tried is not tried again");
	assert.deepEqual(readdirSync(args.jobsDir), []);
});

test("the constant ephemeral script is pinned literally: its && list is what makes an unwritable /tmp read as not read back (#344)", () => {
	assert.deepEqual(EPHEMERAL_SCRIPT.split("\n"), [
		'if [ -e /tmp/.pi-dispatch-live-ephemeral ]; then printf residue > "/workspace/.pi-dispatch-live-ephemeral-$2"; exit 0; fi',
		'printf %s "$1" > /tmp/.pi-dispatch-live-ephemeral && printf %s "$1" > "/workspace/.pi-dispatch-live-ephemeral-$2"',
	]);
});

test("jobToJobIsolation reads a malformed PI_EGRESS as unreadable, not off, and runs its peers when the proxy's state was not read (#344)", async () => {
	const unreadable = fakeDocker();
	const verdict = (await runLiveProbes(probeArgs(unreadable, { egress: { armed: null, results: [] } }))).verdicts.find((v) => v.property === "jobToJobIsolation");
	assert.match(verdict.detail, /PI_EGRESS could not be read/);
	assert.doesNotMatch(verdict.detail, /is off/);
	assert.ok(!unreadable.calls.some((a) => a[0] === "network" && a[1] === "create"), "and builds nothing");

	const unknownProxy = fakeDocker();
	const ran = (await runLiveProbes(probeArgs(unknownProxy, { egress: { ...LIVE_EGRESS, proxyRunning: null } }))).verdicts.find((v) => v.property === "jobToJobIsolation");
	assert.equal(ran.ok, true, "a proxy state doctor did not read is not a proxy seen down");
	assert.ok(unknownProxy.calls.some((a) => a.includes(PEER_SCRIPT)));
});

// --- issue #355: SELinux relabelling, as a job's --------------------------------------------------------------------

const vOf = (args) => args.filter((_a, i) => args[i - 1] === "-v");
const RELABELLED = [`${FIXTURE.jobDir}:/job:ro,Z`, `${FIXTURE.workspace}:/workspace:Z`, `${FIXTURE.outboxDir}:/outbox:Z`, `${FIXTURE.sessionDir}:/session:Z`, `${FIXTURE.globalPiDir}:/opt/pi-global:ro`];

test("with relabel every probe argv carries :Z on the fixture's own mounts, and the global fixture never (#355)", () => {
	const built = [
		liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90, relabel: true }),
		pinningProbeRunArgs({ name: "pin", nonce: "n", fixture: FIXTURE, relabel: true }),
		ephemeralRunArgs({ image: "pi-job:x", name: "e", fixture: FIXTURE, nonce: "n", run: 1, relabel: true }),
		peerRunArgs({ image: "pi-job:x", name: "peer", fixture: FIXTURE, network: "net", nonce: "n", seconds: 5, relabel: true }),
	];
	for (const args of built) assert.deepEqual(vOf(args), RELABELLED);
});

test("without relabel every probe argv is the one it always was (#355)", () => {
	const plain = [`${FIXTURE.jobDir}:/job:ro`, `${FIXTURE.workspace}:/workspace`, `${FIXTURE.outboxDir}:/outbox`, `${FIXTURE.sessionDir}:/session`, `${FIXTURE.globalPiDir}:/opt/pi-global:ro`];
	assert.deepEqual(vOf(liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90 })), plain);
	assert.deepEqual(liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90, relabel: false }), liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90 }));
});

test("a live run threads relabel into every container it starts, peers included, and never onto the global fixture (#355)", async () => {
	const docker = fakeDocker();
	const result = await runLiveProbes(probeArgs(docker, { egress: LIVE_EGRESS, relabel: true, ...instant() }));
	assert.equal(result.ran, true);
	const runs = docker.calls.filter((a) => a[0] === "run");
	assert.ok(runs.length >= 5, "the probe, the pin, two ephemeral runs and the peers");
	for (const args of runs) {
		const v = vOf(args);
		assert.equal(v.length, 5, args.join(" "));
		for (const m of v) assert.equal(m.endsWith(":/opt/pi-global:ro") ? !/Z$/.test(m) : /(:|,)Z$/.test(m), true, m);
	}
	const plain = fakeDocker();
	await runLiveProbes(probeArgs(plain, { egress: LIVE_EGRESS, ...instant() }));
	assert.ok(!plain.calls.filter((a) => a[0] === "run").some((a) => vOf(a).some((m) => /Z$/.test(m))), "no relabel, no :Z anywhere");
});

// --- the runtime seams (issue #354) ------------------------------------------------------------------------------

// A builder that is visibly not docker's: it records what it was given and marks its argv, so a probe built by any
// other builder (docker's default, a hand-written one) is told apart by its first element.
const markingBuilder = () => {
	const given = [];
	const buildArgs = (opts) => (given.push(opts), ["run", "--marked-by-the-venue", `--name=${opts.name}`, ...(opts.extraFlags ?? []), opts.image]);
	return { given, buildArgs };
};

test("each of the four probe builders builds with the buildArgs it is given, with the job's options, and docker's by default (#354)", () => {
	const kinds = [
		(b) => liveProbeRunArgs({ image: "pi-job:x", name: "p", fixture: FIXTURE, sleepSeconds: 90, user: "1234:1234", relabel: true, ...b }),
		(b) => pinningProbeRunArgs({ name: "pin", nonce: "n", fixture: FIXTURE, user: "1234:1234", relabel: true, ...b }),
		(b) => ephemeralRunArgs({ image: "pi-job:x", name: "e", fixture: FIXTURE, nonce: "n", run: 1, user: "1234:1234", relabel: true, ...b }),
		(b) => peerRunArgs({ image: "pi-job:x", name: "peer", fixture: FIXTURE, network: "net", nonce: "n", seconds: 5, user: "1234:1234", relabel: true, ...b }),
	];
	for (const build of kinds) {
		const { given, buildArgs } = markingBuilder();
		const args = build({ buildArgs });
		assert.equal(args[1], "--marked-by-the-venue", args.join(" "));
		assert.equal(given.length, 1);
		// The options are the job's, whoever builds them: no env, the job user, relabel, every fixture mount.
		assert.deepEqual(given[0].env, {});
		assert.equal(given[0].user, "1234:1234");
		assert.equal(given[0].relabel, true);
		assert.equal(given[0].workspace, FIXTURE.workspace);
		assert.equal(given[0].globalPiDir, FIXTURE.globalPiDir);
		assert.equal(given[0].extraFlags[0], "-d");
		// The default is docker's builder, byte for byte: the explicit default and no argument agree.
		assert.deepEqual(build({}), build({ buildArgs: undefined }));
		assert.ok(build({}).includes("--pull=never"), "docker's builder by default");
		assert.ok(!build({}).includes("--marked-by-the-venue"));
	}
	const { given, buildArgs } = markingBuilder();
	peerRunArgs({ image: "i", name: "peer", fixture: FIXTURE, network: "net-7", nonce: "n", buildArgs });
	assert.equal(given[0].network, "net-7", "a peer's own network reaches the venue's builder");
});

test("runLiveProbes builds every container with the venue's buildArgs, and refuses without one (#354, #681)", async () => {
	const docker = fakeDocker();
	const given = [];
	// The fake daemon routes by what an argv contains, so this builder keeps docker's argv and only marks it.
	const marking = (opts) => (given.push(opts), ["--marked-by-the-venue", ...buildDockerRunArgs(opts)]);
	const run = async (args) => docker.run(args[0] === "--marked-by-the-venue" ? args.slice(1) : args);
	const calls = [];
	const result = await runLiveProbes(probeArgs(docker, { run: async (args) => (calls.push(args), run(args)), buildArgs: marking, egress: LIVE_EGRESS }));
	assert.equal(result.ran, true);
	const runs = calls.filter((a) => a[0] === "--marked-by-the-venue");
	assert.equal(runs.length, given.length);
	assert.deepEqual(given.map((o) => o.name), ["pi-dispatch-live-probe-4242-n0nce", "pi-dispatch-live-pin-4242-n0nce", "pi-dispatch-live-ephemeral-4242-n0nce", "pi-dispatch-live-ephemeral-4242-n0nce", "pi-dispatch-live-peer1-4242-n0nce", "pi-dispatch-live-peer2-4242-n0nce"], "the probe, the pin, both ephemeral runs and both peers");
	assert.ok(!calls.some((a) => a[0] === "run"), "no container is built by any other builder");
	const plain = fakeDocker();
	await runLiveProbes(probeArgs(plain, { egress: LIVE_EGRESS }));
	assert.ok(plain.calls.filter((a) => a[0] === "run").length >= 6, "with docker's builder every container is docker's `run` argv");
	// Issue #681: no silent docker default at the entry point. A venue that passes neither is refused before it runs anything.
	for (const missing of [{ buildArgs: undefined }, { bin: undefined }, { bin: "" }]) {
		const untouched = fakeDocker();
		await assert.rejects(() => runLiveProbes(probeArgs(untouched, missing)), /buildArgs and bin are required/);
		assert.deepEqual(untouched.calls, [], "nothing spawned");
	}
});

test("the local gate is injectable: a venue with no .local passes its own predicate, on both reads, and only true runs (#354)", async () => {
	// A podman venue's endpoint has no `.local`; its gate is `serviceIsRemote === false`.
	const podmanish = { serviceIsRemote: false };
	const isLocal = (e) => e?.serviceIsRemote === false;
	const ran = await runLiveProbes(probeArgs(fakeDocker(), { endpoint: podmanish, isLocal }));
	assert.equal(ran.ran, true, "the injected gate admits it");
	const defaultGate = fakeDocker();
	const refusedByDefault = await runLiveProbes(probeArgs(defaultGate, { endpoint: podmanish }));
	assert.equal(refusedByDefault.ran, false, "docker's gate reads .local, and this endpoint has none");
	assert.deepEqual(defaultGate.calls, []);
	// The re-read goes through the same gate: a venue gone remote since the collection runs nothing.
	const switched = fakeDocker();
	const reread = await runLiveProbes(probeArgs(switched, { endpoint: podmanish, isLocal, resolveEndpoint: async () => ({ serviceIsRemote: true }) }));
	assert.equal(reread.ran, false);
	assert.deepEqual(switched.calls, []);
	assert.equal((await runLiveProbes(probeArgs(fakeDocker(), { endpoint: podmanish, isLocal, resolveEndpoint: async () => podmanish }))).ran, true, "and one still local on the re-read runs");
	// The default gate is docker's as it was, and exact: a truthy `.local` that is not `true` is not local.
	for (const endpoint of [{ local: 1 }, { local: "true" }]) {
		const d = fakeDocker();
		assert.equal((await runLiveProbes(probeArgs(d, { endpoint }))).ran, false, JSON.stringify(endpoint));
		assert.deepEqual(d.calls, []);
	}
	// Exactly true: a truthy non-boolean answer is not "local".
	for (const answer of [1, "yes", {}, null, undefined, false]) {
		const d = fakeDocker();
		assert.equal((await runLiveProbes(probeArgs(d, { isLocal: () => answer }))).ran, false, String(answer));
		assert.deepEqual(d.calls, []);
	}
});

test("bin names the runtime in what the operator is told to run, and docker's words are unchanged by default (#354)", async () => {
	const failingRm = fakeDocker({ rm: async () => ({ code: 1, stdout: "", stderr: "" }) });
	const result = await runLiveProbes(probeArgs(failingRm, { bin: "podman" }));
	assert.match(result.notes[0], new RegExp(`: podman rm -f ${ID}$`));
	assert.ok(!result.notes.some((n) => /docker rm/.test(n)));
	assert.match((await runLiveProbes(probeArgs(fakeDocker(), { bin: "podman", endpoint: { local: false } }))).reason, /this shell's podman CLI is not observed/);
	assert.match((await runLiveProbes(probeArgs(fakeDocker(), { endpoint: { local: false } }))).reason, /this shell's docker CLI is not observed/);
	assert.match((await runLiveProbes(probeArgs(fakeDocker(), { bin: "podman", dockerReachable: false }))).reason, /^the podman daemon did not answer/);
	assert.match((await runLiveProbes(probeArgs(fakeDocker(), { dockerReachable: false }))).reason, /^the Docker daemon did not answer/);
	const stays = async (args) => (args[1] === "ls" ? { code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net" } : args[1] === "inspect" ? { code: 0, stdout: "{}" } : { code: args[1] === "rm" ? 1 : 0, stdout: "" });
	const notes = [];
	await sweepStaleNetworks({ step: stays, pid: 300, isAlive: () => false, notes, bin: "podman", gate: OPEN });
	assert.deepEqual(notes, ["the stale network pi-dispatch-live-peer1-100-abc123-net could not be removed: podman network rm pi-dispatch-live-peer1-100-abc123-net"]);
	// And runLiveProbes hands its bin to that sweep.
	const staleNet = fakeDocker({
		"network-ls": async () => ({ code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net\n", stderr: "" }),
		"network-inspect": async () => ({ code: 0, stdout: "{}", stderr: "" }),
		// Podman's endpoint read is `ps -a` then this (issue #452): the network is there.
		"network-exists": async () => ({ code: 0, stdout: "", stderr: "" }),
		"network-rm": async () => ({ code: 1, stdout: "", stderr: "" }),
	});
	// A peer network of this run's own that stays: its note is the shared egress rule's, spelled with this bin.
	const peerStays = fakeDocker({ "network-rm": async () => ({ code: 1, stdout: "", stderr: "" }), "network-inspect": async () => ({ code: 0, stdout: "[]", stderr: "" }) });
	const own = await runLiveProbes(probeArgs(peerStays, { bin: "podman", egress: LIVE_EGRESS }));
	assert.ok(own.notes.some((n) => /could not be removed: podman network rm pi-dispatch-live-peer1-4242-n0nce/.test(n)), own.notes.join("\n"));
	assert.ok(!own.notes.some((n) => /docker network rm/.test(n)), own.notes.join("\n"));
	const swept = await runLiveProbes(probeArgs(staleNet, { bin: "podman" }));
	assert.ok(swept.notes.includes("the stale network pi-dispatch-live-peer1-100-abc123-net could not be removed: podman network rm pi-dispatch-live-peer1-100-abc123-net"), swept.notes.join("\n"));
});

test("imagePinning holds on Podman's absent-image refusal too, and a Podman pull attempt or unknown words never pass (#354)", () => {
	// Measured, rootless Podman 5.8.1, `--pull=never` against an absent reference: exit 125 and these words.
	const podman = "Error: pi-dispatch-live-probe.invalid/absent:n: image not known\n";
	assert.equal(imagePinningVerdict({ code: 125, output: podman, stillAbsent: true }).ok, true);
	assert.equal(imagePinningVerdict({ code: 125, output: podman, stillAbsent: false }).ok, false, "still the image-present failure");
	assert.equal(imagePinningVerdict({ code: 125, output: podman, stillAbsent: null }).warn, true);
	assert.equal(imagePinningVerdict({ code: 0, output: podman, stillAbsent: true }).ok, false);
	const pulled = imagePinningVerdict({ code: 125, output: `Trying to pull pi-dispatch-live-probe.invalid/absent:n...\n${podman}`, stillAbsent: true });
	assert.equal(pulled.ok, false);
	assert.notEqual(pulled.warn, true, "a pull attempted is a failure, not an unread");
	for (const other of ["Error: pi-dispatch-live-probe.invalid/absent:n: image unknown\n", "Error: short-name resolution enforced\n", "Error: image not found\n"]) {
		const v = imagePinningVerdict({ code: 125, output: other, stillAbsent: true });
		assert.equal(v.ok, false, other);
		assert.equal(v.warn, true, `${other}: words this check does not know abstain`);
	}
});

// --- issue #354 part 2: the verdicts' runtime words -------------------------------------------------------------------

test("each verdict that names the runtime names the one it was given, and docker's words when none is (#354)", () => {
	const inspect = mounts([["/job", false], ["/workspace", true]]);
	const mountinfo = "1 0 0:1 / /job ro - overlay overlay ro\n2 0 0:2 / /workspace rw - overlay overlay rw\n";
	// Docker's sentences, byte-for-byte, with no bin and with bin docker: the local venue's output does not move.
	for (const bin of [undefined, "docker"]) {
		const opt = bin ? { bin } : {};
		assert.equal(mountSetVerdict("not json", { expected: EXPECTED, ...opt }).detail, "not read back: docker inspect did not return the mounts as JSON");
		assert.equal(mountSetVerdict("{}", { expected: EXPECTED, ...opt }).detail, "not read back: docker inspect did not return a mount list");
		assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo, ...opt }).detail, "/job:ro, /workspace and nothing else, in docker inspect and in /proc/self/mountinfo");
		assert.match(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: null, ...opt }).detail, /^not read back: docker inspect lists /);
		assert.match(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: `${mountinfo}3 0 0:3 / /run/secrets rw - tmpfs tmpfs rw\n`, ...opt }).detail, /neither docker inspect nor the job lists it$/);
		assert.equal(imagePinningVerdict({ code: 125, output: "Unable to find image", stillAbsent: true, ...opt }).detail, "docker tried to pull an image this host does not have");
		assert.equal(imagePinningVerdict({ code: 125, output: "something else", stillAbsent: true, ...opt }).detail, "not read back: docker refused the run with a message this check does not recognise");
		assert.equal(jobToJobIsolationVerdict({ armed: false, ...opt }).detail, "not read back: PI_EGRESS is off, so jobs share docker's default bridge by design and there is no per-job network to read back");
		assert.equal(jobToJobIsolationVerdict({ armed: true, networksCreated: true, peersStarted: true, peerTargets: ["p:1"], ...opt }).detail, "not read back: docker inspect gave peer2 no address on its network, so only names could be tried and a name proves nothing about routing");
		assert.equal(ephemeralVerdict({ first: { started: true, id: "a", removal: { state: "unanswered" } }, nonce: "n", ...opt }).detail, "not read back: docker ps did not answer while the first run was being waited on");
	}
	const bin = "podman";
	assert.equal(mountSetVerdict("not json", { expected: EXPECTED, bin }).detail, "not read back: podman inspect did not return the mounts as JSON");
	assert.equal(mountSetVerdict("{}", { expected: EXPECTED, bin }).detail, "not read back: podman inspect did not return a mount list");
	assert.equal(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo, bin }).detail, "/job:ro, /workspace and nothing else, in podman inspect and in /proc/self/mountinfo");
	assert.match(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: null, bin }).detail, /^not read back: podman inspect lists /);
	assert.match(mountSetVerdict(inspect, { expected: EXPECTED, mountinfo: `${mountinfo}3 0 0:3 / /run/secrets rw - tmpfs tmpfs rw\n`, bin }).detail, /neither podman inspect nor the job lists it$/);
	assert.equal(imagePinningVerdict({ code: 125, output: "Trying to pull x...", stillAbsent: true, bin }).detail, "podman tried to pull an image this host does not have");
	assert.equal(imagePinningVerdict({ code: 125, output: "something else", stillAbsent: true, bin }).detail, "not read back: podman refused the run with a message this check does not recognise");
	assert.equal(imagePinningVerdict({ code: 125, output: "Error: x: image not known", stillAbsent: true, bin }).ok, true);
	assert.equal(jobToJobIsolationVerdict({ armed: false, bin }).detail, "not read back: PI_EGRESS is off, so jobs share podman's default network by design and there is no per-job network to read back");
	assert.equal(jobToJobIsolationVerdict({ armed: true, networksCreated: true, peersStarted: true, peerTargets: ["p:1"], bin }).detail, "not read back: podman inspect gave peer2 no address on its network, so only names could be tried and a name proves nothing about routing");
	assert.equal(ephemeralVerdict({ first: { started: true, id: "a", removal: { state: "unanswered" } }, nonce: "n", bin }).detail, "not read back: podman ps did not answer while the first run was being waited on");
});

test("mountSet refuses Podman's API socket on sight, as it does docker's (#354)", () => {
	for (const [source, destination] of [["/run/user/1234/podman/podman.sock", "/var/run/x"], ["/tmp/f/x", "/run/podman/podman.sock"]]) {
		const got = mountSetVerdict(mounts([["/job", false], ["/workspace", true], [destination, true, source]]), { expected: EXPECTED });
		assert.equal(got.ok, false);
		assert.match(got.detail, new RegExp(`the podman socket is mounted \\(${destination.replace(/\./g, "\\.")}\\)`));
	}
	const docker = mountSetVerdict(mounts([["/job", false], ["/workspace", true], ["/var/run/docker.sock", true, "/var/run/docker.sock"]]), { expected: EXPECTED });
	assert.match(docker.detail, /the docker socket is mounted \(\/var\/run\/docker\.sock\)/);
	assert.doesNotMatch(docker.detail, /podman socket/, "one socket, one sentence");
});

test("egressVerdict with no readings points at the egress lines, and takes no caller's reason any more (#354, #431)", () => {
	assert.equal(egressVerdict({ armed: true, results: [] }).detail, "not read back: the egress canary did not run all three probes (see the egress lines above)");
	// Issue #431: the `unread` override existed for a podman venue with no canary of its own; that venue now runs one, so
	// a caller's reason is ignored rather than trusted, and every venue's missing reading points at its own canary lines.
	assert.equal(egressVerdict({ armed: true, results: [], unread: "the canary runs on docker only" }).detail, "not read back: the egress canary did not run all three probes (see the egress lines above)");
	assert.equal(egressVerdict({ armed: false, results: [] }).detail, "not read back: PI_EGRESS is off, so there is no policy to read back");
});

test("a container START has its own bound, the step bound unless a venue asks for more (#354)", async () => {
	// Rootless Podman's first keep-id run of an image copies its layers (27 s for the job image, measured), past the
	// 20 s step bound, so the read-back gives starts their own bound and every other step keeps the step bound.
	const bounds = async (over) => {
		const docker = fakeDocker();
		const seen = [];
		await runLiveProbes(probeArgs(docker, { ...over, run: (args, opts) => (seen.push([args[0], opts?.timeoutMs]), docker.run(args, opts)) }));
		return seen;
	};
	const longer = await bounds({ startTimeoutMs: 9000 });
	assert.ok(longer.some(([verb]) => verb === "run"), "some container was started");
	for (const [verb, ms] of longer) assert.equal(ms, verb === "run" ? 9000 : 1000, `${verb} ran with ${ms}`);
	for (const [verb, ms] of await bounds({})) assert.equal(ms, 1000, `${verb}: by default a start is bounded like any step`);
});

// The live-probe sweep's side (#458): a dead run's peer network with the proxy still attached is LEFT and said while the
// keeper is missing, since the detach is the trigger; one with nothing attached is removed as before.
test("the stale live-network sweep never detaches the proxy while the keeper is missing (#458)", async () => {
	const calls = [];
	const step = async (args) => {
		calls.push(args.join(" "));
		if (args[0] === "network" && args[1] === "ls") return { code: 0, stdout: "pi-dispatch-live-peer1-99-abc-net\npi-dispatch-live-peer2-99-abc-net\n" };
		// Podman's member read since #452: `ps -a --filter network=` rows, then `network exists` (the default 0 below).
		if (args[0] === "ps") return { code: 0, stdout: args.some((a) => a === "network=pi-dispatch-live-peer1-99-abc-net") ? "pi-dispatch-egress-proxy\trunning\n" : "" };
		return { code: 0, stdout: "" };
	};
	const notes = [];
	const swept = await sweepStaleNetworks({ step, pid: 7, isAlive: () => false, notes, bin: "podman", keeperBlocked: "the keeper is not running", gate: OPEN });
	assert.ok(!calls.some((c) => c.startsWith("network disconnect")), calls.join("\n"));
	assert.deepEqual(swept, ["network pi-dispatch-live-peer2-99-abc-net"]);
	assert.match(notes[0], /^the stale network pi-dispatch-live-peer1-99-abc-net was left with pi-dispatch-egress-proxy attached, because the keeper is not running/);
	const free = [];
	const again = await sweepStaleNetworks({ step: async (args) => (free.push(args.join(" ")), step(args)), pid: 7, isAlive: () => false, bin: "podman", gate: OPEN });
	assert.ok(free.includes("network disconnect -f pi-dispatch-live-peer1-99-abc-net pi-dispatch-egress-proxy"), "without the block it detaches as before");
	assert.equal(again.length, 2);
});

test("the peer sweep goes through the one detach gate: a refusal detaches nothing and says so (#452 gate round 3)", async () => {
	const calls = [];
	const step = async (args) => {
		calls.push(args.join(" "));
		if (args[0] === "network" && args[1] === "ls") return { code: 0, stdout: "pi-dispatch-live-peer1-100-abc123-net\n" };
		if (args[1] === "inspect") return { code: 0, stdout: JSON.stringify({ e: { Name: "pi-dispatch-egress-proxy" } }) };
		return { code: 0, stdout: "" };
	};
	const notes = [];
	const asked = [];
	const swept = await sweepStaleNetworks({ step, pid: 300, isAlive: () => false, notes, gate: async (o) => (asked.push(o), "keeper-not-holding") });
	assert.deepEqual(swept, []);
	assert.deepEqual(asked, [{ running: true }]);
	assert.ok(!calls.some((c) => c.startsWith("network disconnect") || c.startsWith("network rm")), calls.join(" | "));
	assert.deepEqual(notes, ["the stale network pi-dispatch-live-peer1-100-abc123-net was left with pi-dispatch-egress-proxy attached, because the rootless network keeper pi-dispatch-netns-keeper does not hold under the rootless Podman 4.x this shell's docker CLI reaches, where detaching the running egress proxy from a network cuts its route out (issue #458); the next `pi-dispatch doctor --live` with the keeper running removes it"]);
});

test("issue #596, phase 2 (carried from phase 1's gate round 3): a fractional ceiling's cpu.max quota is an integer, rounded", async () => {
	const { expectedBounds } = await import("../src/live-probes.mjs");
	// 3.3 x 100000 is 329999.99999999994 in floating point; the runtime writes 330000.
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 200 }, 8, 330).cpuMax, "330000 100000");
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 200 }, 8, 290).cpuMax, "290000 100000");
	// 0.57 x 100000 is 56999.99999999999 and 1.1 x 100000 is 110000.00000000001 unrounded.
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 50 }, 8, 57).cpuMax, "57000 100000");
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 50 }, 8, 110).cpuMax, "110000 100000");
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 200 }, 8).cpuMax, "700000 100000");
	assert.equal(expectedBounds({ memMiB: 4096, cpuCenti: 200 }).cpuMax, "max 100000");
});

test("issue #596, phase 2: the reading container's cgroup parent is read back from the runtime's record, the process's own cgroup and the parent's quota", async () => {
	const docker = fakeDocker();
	const run = async (args) => (args[0] === "inspect" && String(args[1]).includes("CgroupParent") ? { code: 0, stdout: "pidispatch.slice|4243\n", stderr: "" } : docker.run(args));
	const files = { "/proc/4243/cgroup": "0::/pidispatch.slice/docker-x.scope\n", "/sys/fs/cgroup/pidispatch.slice/cpu.max": "300000 100000\n" };
	const fs = { ...nodeFs, readFileSync: (p, enc) => (Object.hasOwn(files, p) ? files[p] : nodeFs.readFileSync(p, enc)) };
	const held = await runLiveProbes(probeArgs(docker, { run, fs, cpuBudgetCenti: 300 }));
	assert.equal(held.cgroupParent.ok, true);
	assert.equal(held.cgroupParent.warn, undefined);
	assert.equal(held.cgroupParent.quota, 300);
	assert.ok(docker.calls.some((a) => a[0] === "run" && a.includes("--cgroup-parent=pidispatch.slice")), "the probe carries the parent a job does");
	// A venue that runs jobs without the parent: the probe carries none, and none recorded is the expected answer.
	const bare = fakeDocker();
	const none = async (args) => (args[0] === "inspect" && String(args[1]).includes("CgroupParent") ? { code: 0, stdout: "|4243\n", stderr: "" } : bare.run(args));
	const parentless = await runLiveProbes(probeArgs(bare, { run: none, fs, cgroupParent: null }));
	assert.equal(parentless.cgroupParent.ok, true);
	assert.match(parentless.cgroupParent.detail, /without the pidispatch\.slice parent/);
	assert.equal(bare.calls.some((a) => a.some((x) => String(x).startsWith("--cgroup-parent"))), false);
});

test("jobToJobIsolationVerdict: the proxy at its address on peer2's network is a target too, and reaching it fails (#918)", () => {
	const peerTargets = ["pi-dispatch-live-peer2-1-n:47431", "10.99.0.3:47431"];
	const crossTargets = ["10.99.0.2:3128", "[fd07::2]:3128"];
	const base = { armed: true, proxyRunning: true, networksCreated: true, peersStarted: true, proxyTarget: "pi-dispatch-egress-proxy:3128", peerTargets, peerAddresses: ["10.99.0.3:47431"], crossTargets };
	const answered = new Map([["10.99.0.3:47431", "reached"]]);
	const fromPeer1 = (over = {}) => new Map([["pi-dispatch-egress-proxy:3128", "connected"], ["pi-dispatch-live-peer2-1-n:47431", "eai_again"], ["10.99.0.3:47431", "enetunreach"], ["10.99.0.2:3128", "enetunreach"], ["[fd07::2]:3128", "enetunreach"], ...Object.entries(over)]);
	const held = jobToJobIsolationVerdict({ ...base, fromPeer1: fromPeer1(), controlBefore: answered, controlAfter: answered });
	assert.equal(held.ok, true);
	assert.match(held.detail, /nor the proxy at its address on peer2's network \(10\.99\.0\.2:3128 enetunreach, \[fd07::2\]:3128 enetunreach\)/);
	const crossed = jobToJobIsolationVerdict({ ...base, fromPeer1: fromPeer1({ "10.99.0.2:3128": "connected" }), controlBefore: answered, controlAfter: answered });
	assert.equal(crossed.ok, false);
	assert.equal(crossed.cause, "proxy-cross");
	assert.match(crossed.detail, /one job reached the proxy at its address on another job's network, at 10\.99\.0\.2:3128, so it could use that job's private endpoint grant/);
	// Unanswered for a cross target: not read back, never a pass.
	const partial = fromPeer1();
	partial.delete("[fd07::2]:3128");
	assert.equal(jobToJobIsolationVerdict({ ...base, fromPeer1: partial, controlBefore: answered, controlAfter: answered }).warn, true);
	// No cross target read (the proxy's networks unread): the rest of the verdict stands as before.
	assert.equal(jobToJobIsolationVerdict({ ...base, crossTargets: [], fromPeer1: fromPeer1(), controlBefore: answered, controlAfter: answered }).ok, true);
});
