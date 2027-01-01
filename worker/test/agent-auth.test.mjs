import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as later } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { agentAuthDir, makeAgentAuth, signInShaped } from "../src/agent-auth.mjs";
import { guardedAgentAuth } from "../src/agent-wiring.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH } from "../src/private-store-boundary.mjs";
import { residentFolderRefusal } from "../src/residents.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const place = () => { const dir = join(tempDir("agent-auth-"), "agent-auth"); let at = 1000; return { dir, auth: makeAgentAuth({ dir, now: () => (at += 1) }) }; };
const mode = (path) => (statSync(path).mode & 0o777).toString(8);

test("a sign-in for jobs is kept for this account alone, and taken away whole (issue #1843)", () => {
	const { dir, auth } = place();
	assert.equal(auth.read("antigravity"), null);
	auth.keep("antigravity", '{"token":"A"}');
	assert.deepEqual(auth.read("antigravity"), { signIn: '{"token":"A"}', at: 1001, renewedAt: null });
	assert.deepEqual([mode(dir), mode(join(dir, "antigravity.json")), readdirSync(dir)], ["700", "600", ["antigravity.json"]]);
	assert.deepEqual([auth.drop("antigravity"), auth.drop("antigravity"), auth.read("antigravity")], [true, false, null]);
	for (const bad of ["", "x", "[]", "{}", "null", `{"a":"${"x".repeat(70_000)}"}`, undefined]) { assert.equal(signInShaped(bad), false); assert.throws(() => auth.keep("antigravity", bad), { code: "agent-auth-invalid" }); }
	assert.throws(() => auth.read("../x"));
});

test("a renewed sign-in takes the place of the one that was handed out, and never of one a person made since (issue #1843)", () => {
	const { auth } = place();
	auth.keep("antigravity", '{"token":"A"}');
	assert.equal(auth.renew("antigravity", '{"token":"A"}', '{"token":"B"}'), true);
	assert.deepEqual(auth.read("antigravity"), { signIn: '{"token":"B"}', at: 1001, renewedAt: 1002 });
	auth.keep("antigravity", '{"token":"PERSON"}');
	assert.equal(auth.renew("antigravity", '{"token":"B"}', '{"token":"C"}'), false);
	assert.equal(auth.read("antigravity").signIn, '{"token":"PERSON"}');
	auth.drop("antigravity");
	assert.deepEqual([auth.renew("antigravity", '{"token":"PERSON"}', '{"token":"D"}'), auth.read("antigravity")], [false, null], "one a person took away does not come back");
});

test("a renewal of the real program is kept, also where it leaves out the plan's name or the account's address (issue #1871)", () => {
	// Both as Antigravity 1.6.7 wrote them, with made-up values.
	const { auth } = place(), token = (access) => ({ access_token: access, token_type: "Bearer", refresh_token: "R", expiry: "2027-01-01T08:38:32Z" });
	const made = JSON.stringify({ token: token("A"), auth_method: "consumer", unified: true, id_token_email: "lab@example.com", tier_display_name: "Ultra" });
	auth.keep("antigravity", made);
	const first = JSON.stringify({ token: token("B"), auth_method: "consumer", unified: true, id_token_email: "lab@example.com" }), second = JSON.stringify({ token: token("C"), auth_method: "consumer", unified: true });
	assert.equal(auth.renew("antigravity", made, first), true);
	assert.equal(auth.renew("antigravity", first, second), true);
	assert.equal(auth.read("antigravity").signIn, second);
	for (const bad of [{ token: token("D"), auth_method: "consumer" }, { token: { ...token("D"), refresh_token: "" }, auth_method: "consumer", unified: true }, { auth_method: "consumer", unified: true }]) assert.equal(auth.renew("antigravity", second, JSON.stringify(bad)), false, JSON.stringify(bad));
});

test("what renews nothing leaves the one that is there: an error, or a file that was emptied (issue #1843)", () => {
	const { auth } = place(), was = '{"token":{"access_token":"A","expiry":"x"},"id":"me"}';
	auth.keep("antigravity", was);
	for (const bad of ['{"error":"invalid_grant"}', '{"token":null}', '{"token":{"access_token":"","expiry":""},"error":"no"}', '{"other":"field"}', '{"token":{"access_token":"","expiry":"y"},"id":"me"}', '{"token":{},"id":"me"}', '{"token":{"access_token":"B","expiry":"y"}}', '{"token":"B","id":"me"}']) assert.equal(auth.renew("antigravity", was, bad), false, bad);
	assert.equal(auth.read("antigravity").signIn, was);
	assert.equal(auth.renew("antigravity", was, '{"token":{"access_token":"B","expiry":"y","more":1},"id":"me"}'), true, "what it adds is its own business");
	const some = '{"token":{"access_token":"A","scope":"","flags":[],"n":0},"gone":null}';
	auth.keep("antigravity", some);
	assert.equal(auth.renew("antigravity", some, '{"token":{"access_token":"B","n":0}}'), true, "and what held nothing may go");
});

test("the folder is closed to others also where it was there, and another account's file is no sign-in (issue #1843)", () => {
	const { dir, auth } = place();
	mkdirSync(dir, { mode: 0o755 });
	auth.keep("antigravity", '{"token":"A"}');
	assert.equal(mode(dir), "700");
	assert.throws(() => makeAgentAuth({ dir, uid: process.getuid() + 1 }).read("antigravity"), { code: "agent-auth-invalid" });
});

test("a write that failed or was cut off leaves no sign-in behind, also not after a sign-out (issue #1843)", () => {
	const { dir, auth } = place();
	auth.keep("antigravity", '{"token":"A"}');
	const full = makeAgentAuth({ dir, fs: { ...fs, renameSync: () => { throw new Error("a full disk"); } } });
	assert.throws(() => full.keep("antigravity", '{"token":"B"}'), /a full disk/);
	assert.deepEqual(readdirSync(dir), ["antigravity.json"]);
	for (const end of [() => auth.keep("antigravity", '{"token":"C"}'), () => auth.drop("antigravity")]) {
		mkdirSync(dir, { recursive: true });
		writeFileSync(join(dir, ".antigravity.cut-off"), '{"v":1,"signIn":"B"}');
		end();
		assert.equal(existsSync(join(dir, ".antigravity.cut-off")), false);
	}
	assert.equal(existsSync(dir), false, "and with nothing in it the folder is gone, so a job may have one above it again");
	const letGo = auth.hold();
	assert.equal(mode(dir), "700");
	letGo();
	assert.equal(existsSync(dir), false);
});

test("the folder stays while somebody is signing in, whatever another one does, and not after a command that was killed (issue #1843)", () => {
	const { dir, auth } = place(), first = auth.hold(), second = auth.hold();
	// By this process's clock, which a run of these tests may have moved.
	for (const name of readdirSync(dir)) utimesSync(join(dir, name), new Date(), new Date());
	second();
	assert.equal(auth.drop("antigravity"), false);
	auth.keep("antigravity", '{"token":"A"}');
	assert.deepEqual([auth.renew("antigravity", '{"token":"B"}', '{"token":"C"}'), auth.drop("antigravity")], [false, true]);
	auth.leave();
	assert.equal(existsSync(dir), true, "no job starts above it while that person types");
	first();
	assert.equal(existsSync(dir), false);
	// One that was killed: its process is gone. And one of a process that only has the same number by now, or of another machine: it is too old.
	const dead = spawnSync(process.execPath, ["-e", ""]).pid, old = new Date(Date.now() - 41 * 60_000);
	for (const [by, at, stays] of [[{ host: hostname(), pid: dead }, new Date(), false], [{ host: hostname(), pid: process.pid }, old, false], [{ host: "another", pid: dead }, old, false], [{ host: "another", pid: dead }, new Date(), true]]) {
		mkdirSync(dir, { mode: 0o700 });
		writeFileSync(join(dir, ".hold.x"), JSON.stringify(by));
		utimesSync(join(dir, ".hold.x"), at, at);
		auth.leave();
		assert.equal(existsSync(dir), stays, JSON.stringify(by));
		rmSync(dir, { recursive: true, force: true });
	}
	// Nothing was in it, so it closes no folder to a job.
	mkdirSync(dir, { mode: 0o700 });
	assert.equal(guardedAgentAuth({ authStoreDir: join(dir, "..", "subscription-auth"), settingsFile: "/nowhere/settings.json" }), null);
	assert.equal(existsSync(dir), false);
	mkdirSync(dir, { mode: 0o700 });
	assert.equal(auth.renew("antigravity", '{"token":"B"}', '{"token":"C"}'), false);
	assert.equal(existsSync(dir), false, "and a renewal that met a sign-out leaves none");
	// Nor does a lock that a killed command left, or what a file browser writes. A sign-in, and a turn of somebody who is there, keep it.
	for (const [names, stays] of [[{ ".lock": JSON.stringify({ host: hostname(), pid: dead }), ".lock.x": JSON.stringify({ host: hostname(), pid: dead }), ".DS_Store": "x" }, null], [{ ".lock": JSON.stringify({ host: hostname(), pid: process.pid }), ".DS_Store": "x" }, [".DS_Store", ".lock"]], [{ "antigravity.json": "{}", ".DS_Store": "x" }, [".DS_Store", "antigravity.json"]]]) {
		mkdirSync(dir, { mode: 0o700 });
		for (const [name, text] of Object.entries(names)) { writeFileSync(join(dir, name), text); utimesSync(join(dir, name), new Date(), new Date()); }
		auth.leave();
		assert.deepEqual(existsSync(dir) ? readdirSync(dir).sort() : null, stays);
		rmSync(dir, { recursive: true, force: true });
	}
	// macOS has a second word for a folder that goes as a file is made in it.
	for (const code of ["ENOENT", "EINVAL"]) for (const act of ["hold", "keep"]) {
		let tries = 0;
		const at = makeAgentAuth({ dir, fs: { ...fs, writeFileSync: (...args) => { if ((tries += 1) === 1) { fs.rmdirSync(dir); throw Object.assign(new Error(code), { code }); } return fs.writeFileSync(...args); } } });
		if (act === "hold") at.hold()(); else { at.keep("antigravity", '{"token":"A"}'); assert.equal(at.drop("antigravity"), true); }
		assert.ok(tries > 1, `${code} ${act}`);
		assert.equal(existsSync(dir), false);
	}
});

test("a turn to write is taken from nobody who is there, and by one alone from one who is not (issue #1843)", () => {
	const { dir, auth } = place(), lock = join(dir, ".lock"), dead = spawnSync(process.execPath, ["-e", ""]).pid, name = (by) => JSON.stringify({ id: "x", ...by });
	auth.keep("antigravity", '{"token":"A"}');
	// It stood still for a while, and is there.
	writeFileSync(lock, name({ host: hostname(), pid: process.pid }));
	utimesSync(lock, new Date(Date.now() - 5000), new Date(Date.now() - 5000));
	assert.throws(() => auth.keep("antigravity", '{"token":"B"}'), { code: "EEXIST" });
	assert.equal(readFileSync(lock, "utf8"), name({ host: hostname(), pid: process.pid }));
	for (const [text, at] of [[name({ host: hostname(), pid: dead }), Date.now()], [name({ host: "another", pid: 1 }), Date.now() - 61_000], [name({ host: hostname(), pid: process.pid }), Date.now() + 3_600_000], ["", Date.now() + 3_600_000], ["{", Date.now() - 2000]]) {
		writeFileSync(lock, text);
		utimesSync(lock, new Date(at), new Date(at));
		auth.keep("antigravity", '{"token":"C"}');
		assert.deepEqual(readdirSync(dir), ["antigravity.json"], text);
	}
	// Two find the same old one: the second takes the first one's away by that name, sees that it is another, and puts it back.
	const theirs = name({ host: hostname(), pid: process.pid });
	let met = false, back = null;
	writeFileSync(lock, name({ host: hostname(), pid: dead }));
	const late = makeAgentAuth({ dir, fs: { ...fs, renameSync: (from, to) => { if (from === lock && !met) { met = true; fs.writeFileSync(lock, theirs); fs.renameSync(from, to); return; } fs.renameSync(from, to); }, linkSync: (from, to) => { fs.linkSync(from, to); back = readFileSync(lock, "utf8"); fs.rmSync(lock); } } });
	late.keep("antigravity", '{"token":"D"}');
	assert.deepEqual([met, back, auth.read("antigravity").signIn, readdirSync(dir)], [true, theirs, '{"token":"D"}', ["antigravity.json"]]);
	// Another one has its lock aside by mistake as its turn ends, and puts it back a moment later: it goes all the same, for its process lives and would hold everybody off.
	for (const puts of ["before", "between", "after"]) {
		let once = false;
		const moved = join(dir, ".lock.aside"), put = () => { if (existsSync(moved)) { fs.linkSync(moved, lock); fs.rmSync(moved); } };
		const ends = makeAgentAuth({ dir, fs: { ...fs, renameSync: (from, to) => { fs.renameSync(from, to); if (to.endsWith("antigravity.json") && !once) { once = true; fs.renameSync(lock, moved); } }, readdirSync: (at) => { const names = fs.readdirSync(at); if (once && puts === "before") put(); return names; }, readFileSync: (at, ...more) => { try { return fs.readFileSync(at, ...more); } finally { if (once && puts === "between" && at === lock) put(); } } } });
		ends.keep("antigravity", '{"token":"D"}');
		assert.deepEqual(readdirSync(dir), ["antigravity.json"], puts);
	}
	// Nor does it stay where that one takes it after the first look at the copies, and puts it back at the second look at either.
	for (const puts of ["copies", "lock"]) {
		let wrote = false, lists = 0, back = false;
		const late = join(dir, ".lock.late"), put = () => { if (!back) { back = true; try { fs.linkSync(late, lock); } catch { /* It is gone. */ } fs.rmSync(late, { force: true }); } };
		const ends = makeAgentAuth({ dir, fs: { ...fs, renameSync: (from, to) => { fs.renameSync(from, to); wrote = true; }, readdirSync: (at) => { const names = fs.readdirSync(at); if (wrote && (lists += 1) === 1) fs.renameSync(lock, late); if (lists === 2 && puts === "copies") put(); return names; }, readFileSync: (at, ...more) => { try { return fs.readFileSync(at, ...more); } finally { if (lists === 2 && puts === "lock" && at === lock) put(); } } } });
		ends.keep("antigravity", '{"token":"D"}');
		assert.deepEqual([lists, readdirSync(dir)], [2, ["antigravity.json"]], puts);
	}
	// One whose turn was taken just now has it once more.
	let taken = 0;
	const twice = makeAgentAuth({ dir, fs: { ...fs, writeFileSync: (at, ...more) => { fs.writeFileSync(at, ...more); if (at.includes(".antigravity.") && (taken += 1) === 1) fs.writeFileSync(lock, name({ host: hostname(), pid: dead })); } } });
	twice.keep("antigravity", '{"token":"D"}');
	assert.deepEqual([taken, auth.read("antigravity").signIn, readdirSync(dir)], [2, '{"token":"D"}', ["antigravity.json"]]);
	// Not where it stood still for longer: somebody may have signed in or out since, and that is the newer word.
	for (const act of ["keep", "drop"]) {
		let once = false;
		const stood = makeAgentAuth({ dir, fs: { ...fs, ...Object.fromEntries(["writeFileSync", "readdirSync"].map((call) => [call, (at, ...more) => { const got = fs[call](at, ...more); if (!once && (call === "readdirSync" ? act === "drop" : at.includes(".antigravity."))) { once = true; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1100); fs.rmSync(lock, { force: true }); auth.keep("antigravity", '{"token":"NEWER"}'); } return got; }])) } });
		assert.throws(() => (act === "keep" ? stood.keep("antigravity", '{"token":"OLDER"}') : stood.drop("antigravity")), { code: "agent-auth-busy" }, act);
		assert.deepEqual([auth.read("antigravity").signIn, readdirSync(dir)], ['{"token":"NEWER"}', ["antigravity.json"]], act);
	}
	auth.keep("antigravity", '{"token":"D"}');
	// And one whose turn was taken each time while it stood still writes nothing, and takes nothing away.
	const gone = name({ host: hostname(), pid: dead });
	const slow = makeAgentAuth({ dir, fs: { ...fs, writeFileSync: (at, ...more) => { fs.writeFileSync(at, ...more); if (at.includes(".antigravity.")) fs.writeFileSync(lock, gone); }, rmSync: (at, ...more) => { if (at === join(dir, "antigravity.json")) assert.fail("the sign-in stays"); return fs.rmSync(at, ...more); } } });
	assert.throws(() => slow.keep("antigravity", '{"token":"E"}'), { code: "agent-auth-busy" });
	assert.deepEqual([auth.read("antigravity").signIn, readFileSync(lock, "utf8"), readdirSync(dir)], ['{"token":"D"}', gone, [".lock", "antigravity.json"]]);
	rmSync(lock);
	const out = makeAgentAuth({ dir, fs: { ...fs, readdirSync: (at) => { fs.writeFileSync(lock, gone); return fs.readdirSync(at); }, rmSync: (at, ...more) => { if (at === join(dir, "antigravity.json")) assert.fail("the sign-in stays"); return fs.rmSync(at, ...more); } } });
	assert.throws(() => out.drop("antigravity"), { code: "agent-auth-busy" });
});

test("the worker and a person's command write one after the other (issue #1843)", async () => {
	const { dir, auth } = place(), lock = join(dir, ".lock"), had = [];
	auth.keep("antigravity", '{"token":"A"}');
	// A renewal reads, compares and writes while nobody else can.
	const watched = makeAgentAuth({ dir, fs: { ...fs, readFileSync: (...args) => { if (args[0] !== lock) had.push(existsSync(lock)); return fs.readFileSync(...args); }, renameSync: (...args) => { had.push(existsSync(lock)); return fs.renameSync(...args); } } });
	assert.equal(watched.renew("antigravity", '{"token":"A"}', '{"token":"B"}'), true);
	assert.deepEqual([had, existsSync(lock)], [[true, true], false]);
	// A person's command in another process waits until the other one is done.
	writeFileSync(lock, "");
	utimesSync(lock, new Date(), new Date());
	const child = spawn(process.execPath, ["--input-type=module", "-e", `const { makeAgentAuth } = await import(process.argv[1]); makeAgentAuth({ dir: process.argv[2] }).keep("antigravity", '{"token":"PERSON"}');`, fileURLToPath(new URL("../src/agent-auth.mjs", import.meta.url)), dir], { stdio: "ignore" }), ended = once(child, "close");
	for (let n = 0; n < 6; n += 1) { await later(50); utimesSync(lock, new Date(), new Date()); assert.equal(auth.read("antigravity").signIn, '{"token":"B"}'); }
	rmSync(lock);
	assert.deepEqual([(await ended)[0], auth.read("antigravity").signIn], [0, '{"token":"PERSON"}']);
	// One that died with it holds nobody off.
	writeFileSync(lock, "");
	utimesSync(lock, new Date(0), new Date(0));
	assert.equal(auth.drop("antigravity"), true);
});

test("a file that others can read, a link and a broken one are no sign-in (issue #1843)", () => {
	const { dir, auth } = place(), file = join(dir, "antigravity.json");
	auth.keep("antigravity", '{"token":"A"}');
	chmodSync(file, 0o644);
	assert.throws(() => auth.read("antigravity"), { code: "agent-auth-invalid" });
	chmodSync(file, 0o600);
	writeFileSync(file, "{");
	assert.throws(() => auth.read("antigravity"), { code: "agent-auth-invalid" });
	rmSync(file);
	writeFileSync(join(dir, "real"), '{"v":1,"at":1,"signIn":"{\\"a\\":1}"}', { mode: 0o600 });
	symlinkSync(join(dir, "real"), file);
	assert.throws(() => auth.read("antigravity"), { code: "agent-auth-invalid" });
	assert.equal(agentAuthDir({ settingsFile: "/d/settings.json" }), "/d/agent-auth");
	assert.equal(agentAuthDir({ authStoreDir: "/p/subscription-auth", settingsFile: "/d/settings.json" }), "/p/agent-auth");
	assert.ok(readFileSync(join(dir, "real"), "utf8"));
});

test("no folder of a job or a resident holds that sign-in, not even before it was made (issue #1843)", async () => {
	const root = realpathSync(tempDir("agent-auth-folder-")), config = { settingsFile: join(root, "state", "settings.json") }, dir = agentAuthDir(config);
	mkdirSync(join(root, "state")); mkdirSync(join(root, "elsewhere"));
	let chosen = false;
	const run = (folder) => prepareLocalWorkspace({ folder, task: "x", jobDir: join(root, "job"), git: async () => { throw new Error("past the check"); }, agentAuthStore: () => guardedAgentAuth(config, { chosen: () => chosen }) }).catch((error) => error);
	const refused = { outcome: "policy", reason: LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH };
	assert.notDeepEqual(await run(root), refused, "a machine that nobody gave such an agent goes on as before");
	chosen = true;
	assert.deepEqual(await run(root), refused, "somebody may sign in while the job runs");
	chosen = false;
	makeAgentAuth({ dir }).keep("antigravity", '{"token":"A"}');
	assert.deepEqual(await run(root), refused);
	assert.deepEqual(await run(dir), refused);
	assert.notDeepEqual(await run(join(root, "elsewhere")), refused);
	const resident = (folder) => residentFolderRefusal("triage", { triage: { folder } }, { agentAuthStore: guardedAgentAuth(config) });
	assert.deepEqual(resident(root), { reason: "folder-overlap", field: "folder", with: "auth-store" });
	assert.equal(resident(join(root, "elsewhere")), null);
});
