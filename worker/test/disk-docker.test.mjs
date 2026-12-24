import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { makeCutShort, makeDiskDocker, makeDockerExec, sizeBytes, dropImageClaims } from "../src/disk-docker.mjs";

const id = (n) => `sha256:${String(n).padStart(64, "0")}`;
const ok = (stdout = "") => ({ code: 0, stdout, stderr: "", ended: "close" });
const no = (stderr, code = 1) => ({ code, stdout: "", stderr, ended: "close" });
const silent = { code: null, stdout: "", stderr: "", ended: "timeout" };
/** A daemon that answers by the first `[test, answer]` its argv meets; every call is kept. */
function docker(answers, over = {}) {
	const calls = [];
	const d = makeDiskDocker({ image: "pi-job:latest", helperName: "helper", ...over, exec: async (args, options) => {
		calls.push(args.join(" "));
		const row = answers.find(([test]) => (typeof test === "string" ? args.join(" ").startsWith(test) : test(args)));
		if (!row) throw new Error(`no answer for ${args.join(" ")}`);
		return typeof row[1] === "function" ? row[1](args, options) : row[1];
	} });
	return { d, calls };
}
const DF = "Filesystem     1024-blocks    Used Available Capacity Mounted on\noverlay             614400    4440    609960       1% /\n";

test("Docker's disk is read by a helper that has no network, no mount and pulls nothing", async () => {
	const { d, calls } = docker([["run", ok(DF)]]);
	assert.deepEqual(await d.free(), { totalBytes: 614400 * 1024, availableBytes: 609960 * 1024 });
	for (const part of ["--rm", "--pull=never", "--network none", "--read-only", "--cap-drop ALL", "--user 65534:65534", "--entrypoint df pi-job:latest -kP /"]) assert.ok(calls[0].includes(part), part);
	assert.ok(!/ -v | --mount/.test(calls[0]));
});

test("a daemon with no room says so; every other failure is not read", async () => {
	// The daemon's own words, from the lab (docker 27.5.1).
	assert.deepEqual(await docker([["run", no("docker: Error response from daemon: write /var/lib/docker/overlay2/6dd8-init/.tmp-link2933493178: no space left on device.\nSee 'docker run --help'.", 125)], ["rm", ok()]]).d.free(), { full: true });
	for (const answer of [no("Cannot connect to the Docker daemon", 1), silent, ok("nonsense"), ok(DF.replace("614400", "0"))]) assert.equal(await docker([["run", answer], ["rm", ok()]]).d.free(), null);
});

test("without the job image any other image that has a df measures the disk, and a daemon with none says so", async () => {
	const GONE = no("Unable to find image 'pi-job:latest' locally\ndocker: Error response from daemon: No such image: pi-job:latest.", 125);
	const NO_DF = no('docker: Error response from daemon: failed to create task: exec: "df": executable file not found in $PATH: unknown.', 127);
	const by = { "pi-job:latest": GONE, [id(1)]: NO_DF, [id(2)]: ok(DF) };
	const run = (args) => by[args[args.indexOf("--entrypoint") + 2]] ?? GONE;
	const { d, calls } = docker([["run", run], ["rm", ok()], ["image ls", () => ok(Object.keys(by).slice(1).join("\n"))]]);
	assert.deepEqual(await d.free(), { totalBytes: 614400 * 1024, availableBytes: 609960 * 1024 });
	const before = calls.length;
	await d.free();
	assert.equal(calls.slice(before).filter((c) => c.startsWith("run")).length, 2, "the one that measured is asked next");
	delete by[id(2)];
	assert.deepEqual(await d.free(), { unmeasured: true });
	delete by[id(1)];
	assert.deepEqual(await d.free(), { unmeasured: true });
	assert.equal(await docker([["run", GONE], ["rm", ok()], ["image ls", silent]]).d.free(), null, "a daemon that stopped answering is not read");
});

test("two looks at once are one reading: the helper has one name", async () => {
	const { d, calls } = docker([["run", ok(DF)]]);
	const [a, b] = await Promise.all([d.free(), d.free()]);
	assert.deepEqual([a, calls.length], [b, 1]);
});

/** Volumes as a daemon keeps them, for `exchange`. */
function volumes(over = {}) {
	const kept = new Map();
	const answer = async (args) => {
		const line = args.join(" ");
		for (const [start, got] of Object.entries(over)) if (line.startsWith(start) && got()) return got();
		if (line.startsWith("volume ls")) return ok([...kept].filter(([, l]) => l["dev.pi-dispatch.deployment"]).map(([n]) => n).join("\n"));
		if (line.startsWith("volume inspect")) return args.slice(4).every((n) => kept.has(n)) ? ok(args.slice(4).map((name) => JSON.stringify({ name, labels: kept.get(name) })).join("\n")) : no("Error response from daemon: get x: no such volume");
		if (line.startsWith("volume create")) { kept.set(args.at(-1), Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "--label" ? [[a.slice(0, a.indexOf("=")), a.slice(a.indexOf("=") + 1)]] : [])))); return ok(); }
		if (line.startsWith("volume rm")) { for (const n of args.slice(2)) kept.delete(n); return ok(); }
		throw new Error(line);
	};
	return { kept, as: (by, list = by) => { const d = makeDiskDocker({ image: "x", exec: answer }); return (named, recorded = []) => d.exchange({ by, list, named, recorded }); } };
}
test("deployments on one daemon say which images they name and pulled, and read each other's", async () => {
	const v = volumes(), a = v.as("aaaa"), b = v.as("bbbb"), sibling = v.as("cccc", "aaaa");
	assert.deepEqual([...(await a([id(1)], [id(1), id(2)]))], []);
	assert.deepEqual([...(await b([id(3)], [id(4)]))].sort(), [id(1), id(2)]);
	assert.deepEqual([...(await a([id(1)], [id(1), id(2)]))].sort(), [id(3), id(4)]);
	assert.equal(v.kept.size, 2);
	const names = [...v.kept.keys()];
	await b([id(3)], [id(4)]);
	assert.deepEqual([...v.kept.keys()], names, "nothing changed, nothing written");
	await b([id(5)], []);
	assert.deepEqual([[...(await a([id(1)], []))], v.kept.size], [[id(5)], 2], "one volume each");
	// Two workers of one folder have one image list: only what each names holds for the other.
	await a([id(1)], [id(1), id(2)]);
	assert.deepEqual([...(await sibling([id(6)], [id(2)]))].sort(), [id(1), id(5)]);
});
test("a name that is no more takes back what it said, and no other's", async () => {
	const v = volumes();
	await v.as("aaaa")([id(1)]);
	await v.as("bbbb")([id(3)]);
	const asked = [];
	const run = async (args) => { asked.push(args.join(" ")); return args[1] === "ls" ? ok([...v.kept].filter(([, l]) => args.at(-1) === `label=dev.pi-dispatch.deployment=${l["dev.pi-dispatch.deployment"]}`).map(([name]) => name).join("\n")) : (v.kept.delete(args[2]), ok()); };
	assert.equal(await dropImageClaims({ run, by: "aaaa" }), true);
	assert.deepEqual([...v.kept.values()].map((l) => l["dev.pi-dispatch.deployment"]), ["bbbb"]);
	assert.equal(await dropImageClaims({ run, by: "aaaa" }), true, "again is nothing more");
	assert.equal(asked.filter((a) => a.startsWith("volume rm")).length, 1);
	assert.equal(await dropImageClaims({ run: async () => no("down"), by: "aaaa" }), false, "a Docker that does not answer is asked again");
});
test("what another deployment says that does not read is not known, and a full disk still hears the others", async () => {
	const v = volumes(), a = v.as("aaaa");
	await v.as("bbbb")([id(3)]);
	const [[name, labels]] = v.kept;
	v.kept.set(name, { ...labels, "dev.pi-dispatch.images-named": "sha512:zz" });
	assert.equal(await a([id(1)]), null);
	v.kept.set(name, { "dev.pi-dispatch.deployment": "x" });
	assert.equal(await a([id(1)]), null, "one that says only that it is there");
	v.kept.set(name, labels);
	for (const [start, got] of [["volume ls", silent], ["volume inspect", no("no such volume")]]) {
		const w = volumes({ [start]: () => got });
		w.kept.set(name, labels);
		assert.equal(await w.as("aaaa")([id(1)]), null, start);
	}
	const full = volumes({ "volume create": () => no("no space left on device") });
	full.kept.set(name, labels);
	assert.deepEqual([...(await full.as("aaaa")([id(1)]))], [id(3)]);
});

test("a helper that may be left over is removed by its own name before the next one", async () => {
	const { d, calls } = docker([["run", silent], ["rm", ok()]]);
	await d.free();
	await d.free();
	assert.deepEqual(calls.map((c) => c.split(" ").slice(0, 3).join(" ")), ["run --rm --pull=never", "rm -f helper", "run --rm --pull=never"]);
});

test("the listing of images is whole or it is nothing; one that went meanwhile is left out", async () => {
	const row = (n, over = {}) => JSON.stringify({ id: id(n), tags: [`x:${n}`], created: "2026-12-01T00:00:00Z", size: 5, config: { Labels: { "dev.pi-dispatch.family": "pi-job", "org.opencontainers.image.version": "5.8.0" } }, ...over });
	const list = async (inspect, ls = ok(`${id(1)}\n${id(2)}\n${id(1)}\n`)) => docker([["image ls", ls], ["image inspect", inspect]]).d.images();
	assert.deepEqual(await list(ok(`${row(1)}\n${row(2, { tags: null, config: null })}\n`)), [
		{ id: id(1), tags: ["x:1"], created: Date.parse("2026-12-01T00:00:00Z"), size: 5, family: "pi-job", release: "5.8.0" },
		{ id: id(2), tags: [], created: Date.parse("2026-12-01T00:00:00Z"), size: 5, family: null, release: null },
	]);
	assert.equal((await list({ code: 1, stdout: `${row(1)}\n`, stderr: `Error response from daemon: No such image: ${id(2)}\n`, ended: "close" })).length, 1);
	for (const bad of [silent, no("Cannot connect to the Docker daemon"), ok("{"), ok(row(1, { id: "x" }))]) assert.equal(await list(bad), null);
	for (const bad of [silent, no("nope")]) assert.equal(await list(ok(), bad), null);
});

test("the images containers use, stopped ones included, or nothing where it is not whole", async () => {
	const used = async (inspect, ls = ok("c1\nc2\n")) => docker([["ps -aq", ls], ["container inspect", inspect]]).d.usedImages();
	assert.deepEqual([...(await used(ok(`{"image":"${id(1)}"}\n{"image":"${id(2)}"}\n`)))], [id(1), id(2)]);
	assert.deepEqual([...(await used({ code: 1, stdout: `{"image":"${id(1)}"}\n`, stderr: "Error response from daemon: No such container: c2\n", ended: "close" }))], [id(1)]);
	assert.deepEqual([...(await used(ok(), ok("")))], []);
	assert.equal(await used({ code: 1, stdout: `{"image":"${id(1)}"}\n`, stderr: "permission denied\n", ended: "close" }), null);
	assert.equal(await used(silent), null);
	assert.equal(await used(ok(), silent), null);
});

test("a name is an id, absent, or not read", async () => {
	const at = (answer) => docker([["image inspect", answer]]).d.resolve("x:1");
	assert.equal(await at(ok(`${id(1)}\n`)), id(1));
	assert.equal(await at(ok("1".repeat(64))), `sha256:${"1".repeat(64)}`);
	assert.deepEqual(await at(no("Error response from daemon: No such image: x:1")), { absent: true });
	for (const bad of [no("Cannot connect to the Docker daemon"), silent, ok("")]) assert.equal(await at(bad), null);
});

test("an image goes by its id, or name by name, and never with force", async () => {
	const one = docker([["image rm", ok("Deleted")]]);
	assert.equal(await one.d.remove({ id: id(1), tags: ["pi-job:1"] }), "removed");
	assert.deepEqual(one.calls, [`image rm ${id(1)}`]);
	const two = docker([["image inspect", ok(id(1))], ["image rm", ok("Untagged")]]);
	assert.equal(await two.d.remove({ id: id(1), tags: ["a:1", "b:1"] }), "removed");
	assert.deepEqual(two.calls.filter((c) => c.startsWith("image rm")), ["image rm a:1", "image rm b:1"]);
	for (const c of [...one.calls, ...two.calls]) assert.ok(!/ -f\b| --force/.test(c));
});

test("a name that moved to another image stays, and so does what Docker refuses", async () => {
	const moved = docker([["image inspect", ok(id(2))], ["image rm", ok()]]);
	assert.equal(await moved.d.remove({ id: id(1), tags: ["a:1", "b:1"] }), "refused");
	assert.ok(!moved.calls.some((c) => c.startsWith("image rm")));
	const outcome = (answer) => docker([["image rm", answer]]).d.remove({ id: id(1), tags: [] });
	assert.equal(await outcome(no("Error response from daemon: conflict: unable to delete 2106b0fd8043 (must be forced) - image is being used by stopped container 518d10227853")), "refused");
	assert.equal(await outcome(no("Error response from daemon: conflict: unable to delete 2106 (cannot be forced) - image has dependent child images")), "refused");
	assert.equal(await outcome(no("Error response from daemon: write /var/lib/docker/image/overlay2/.tmp-repositories.json1848252064: no space left on device")), "full");
	assert.equal(await outcome(no(`Error response from daemon: No such image: ${id(1)}`)), "gone");
	for (const bad of [no("Cannot connect to the Docker daemon"), silent]) assert.equal(await outcome(bad), "unread");
	assert.equal(await docker([["image inspect", silent]]).d.remove({ id: id(1), tags: ["a:1", "b:1"] }), "unread");
});

test("the split counts each image once and only build cache nobody used of late as removable", async () => {
	const now = Date.parse("2026-12-23T12:00:00Z");
	const df = { Images: [{ ID: id(1), UniqueSize: "1.5GB", SharedSize: "2GB" }, { ID: id(1), UniqueSize: "1.5GB", SharedSize: "2GB" }, { ID: id(2), UniqueSize: "500MB", SharedSize: "2GB" }], Containers: [{ Size: "5MB (virtual 1GB)" }], Volumes: [{ Name: "pi-dispatch-valkey-data", Size: "10MB" }, { Name: "x", Size: "N/A" }], BuildCache: [{ Size: "3GB", InUse: "false", LastUsedAt: "2026-12-19 12:00:00.1 +0000 UTC" }, { Size: "1GB", InUse: "false", LastUsedAt: "2026-12-23 11:00:00.1 +0000 UTC" }, { Size: "2GB", InUse: "true", LastUsedAt: "2026-12-01 11:00:00 +0000 UTC" }] };
	const read = await docker([["system df", ok(JSON.stringify(df))]], { now: () => now }).d.usage({ keepHours: 72, valkeyVolume: "pi-dispatch-valkey-data" });
	assert.deepEqual([read.images, read.unique[id(2)], read.containers, read.volumes, read.valkey, read.cache, read.cacheOld], [4e9, 5e8, 5e6, 1e7, 1e7, 6e9, 3e9]);
	for (const bad of [silent, no("x"), ok("{")]) assert.equal(await docker([["system df", bad]]).d.usage({ keepHours: 72 }), null);
	assert.deepEqual(["1.05MB", "12kB", "0B", "2TB", "N/A", undefined].map(sizeBytes), [1050000, 12000, 0, 2e12, null, null]);
});

test("the build cache prune names its age, and says what it freed", async () => {
	const { d, calls } = docker([["builder prune", ok("ID\nabc\nTotal reclaimed space: 1.5GB\n")]]);
	assert.deepEqual(await d.pruneCache(72), { freedBytes: 1.5e9 });
	assert.deepEqual(calls, ["builder prune --all --force --filter until=72h"]);
	assert.equal(await docker([["builder prune", silent]]).d.pruneCache(72), null);
});

test("a command that does not end is killed and says so", async () => {
	const killed = [];
	const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill: (signal) => killed.push(signal) });
	assert.equal((await makeDockerExec({ spawn: () => child })(["version"], { timeoutMs: 5 })).ended, "timeout");
	assert.deepEqual(killed, ["SIGKILL"]);
	assert.equal((await makeDockerExec({ spawn: () => { throw new Error("ENOENT"); } })(["version"])).ended, "error");
});

/** A runtime with `state` of the container (null: not listed), its exit code and the codes its events say it died with. */
const ending = (state, { exit = "0", died = "", gone = true, others = "" } = {}) => {
	const calls = [], removed = [];
	const cut = makeCutShort({
		now: () => 2_000_500,
		execOf: () => async (args) => { calls.push(args); return args[0] === "ps" ? ok(state === null ? "pi-job-ab\texited\n" : `pi-job-a\t${state}\n`) : args[0] === "inspect" ? ok(`${exit}\n`) : ok(died.replace(/^(?=.)/gm, "pi-job-a\t") + others); },
		containerGone: async (...asked) => { removed.push(asked); return gone; },
	});
	return { ask: (venue = "local") => cut("pi-job-a", venue, 1_000_900), calls, removed };
};
test("a container that is gone was cut short only where Docker says that a signal ended it", async () => {
	for (const [died, want] of [["137\n", true], ["143\n", true], ["0\n", false], ["1\n", false], ["", false], ["137\n0\n", false], ["0\n137\n", false], ["<no value>\n", false]]) assert.equal(await ending(null, { died }).ask(), want, JSON.stringify(died));
	const e = ending(null);
	await e.ask();
	assert.deepEqual(e.calls[1], ["events", "--since", "1000", "--until", "2000.500", "--filter", "container=pi-job-a", "--filter", "event=die", "--format", "{{.Actor.Attributes.name}}\t{{.Actor.Attributes.exitCode}}"], "of this attempt alone");
	assert.equal(await ending(null, { others: "pi-job-ab\t137\n" }).ask(), false, "Docker filters by the beginning of a name");
	assert.equal(await ending(null, { died: "137\n", others: "pi-job-ab\t0\n" }).ask(), true);
	assert.equal(await ending(null, { died: "137\n" }).ask("podman"), false, "Podman is asked of what it lists alone");
});
test("one that still runs is removed, and cut short by that unless it ended first", async () => {
	const e = ending("running", { died: "137\n" });
	assert.equal(await e.ask(), true);
	assert.deepEqual(e.removed, [["pi-job-a", "local", { force: true }]]);
	assert.equal(await ending("running", { died: "0\n" }).ask(), false, "it ended as it was asked after");
	assert.equal(await ending("running").ask(), true);
	assert.equal(await ending("running", { gone: null }).ask(), null);
	assert.equal(await ending("running").ask("podman"), true);
	assert.equal(await ending("created").ask(), true, "it never ran");
	assert.equal(await ending("exited", { exit: "137" }).ask(), true);
	assert.equal(await ending("exited", { exit: "0" }).ask(), false);
});
test("a runtime that does not say is asked again", async () => {
	for (const at of ["ps", "inspect", "events"]) {
		const cut = makeCutShort({ execOf: () => async (args) => (args[0] === at ? silent : ok(at === "inspect" ? "pi-job-a\texited\n" : "")), containerGone: async () => true });
		assert.equal(await cut("pi-job-a", "local", 0), null, at);
	}
});
