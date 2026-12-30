/**
 * `install.sh` (issue #1762, INT-JOIN-CODE), run by a real `sh` over stand-ins for docker, npm and node's download: what it refuses before the code
 * is used, that nothing stays where it fails, and what a release puts into it. The same script is run in real containers by hand, not here: no
 * test of this suite may reach a registry.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { installScript } from "../../.github/scripts/install-script.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const skip = process.platform === "win32" ? "a script for Linux and a Mac" : false;
const CODE = "K7QX-9M2D-4TFA";
const { text } = installScript({ version: "9.8.7" });

/** A machine with a PATH of its own: `tools` are scripts by name, "real" for this machine's own. */
function machine(tools = {}) {
	const dir = tempDir("install-sh-"), bin = join(dir, "bin"), home = join(dir, "home");
	mkdirSync(bin);
	mkdirSync(home);
	const real = (name) => { const at = spawnSync("sh", ["-c", `command -v ${name}`], { encoding: "utf8" }).stdout.trim(); symlinkSync(at, join(bin, name)); };
	for (const name of ["sh", "rm", "mkdir", "dirname", "tail", "cat", "tar", "touch", "chmod"]) real(name);
	const all = {
		uname: 'case "$1" in -m) echo x86_64 ;; *) echo Linux ;; esac', id: "echo 1000", docker: "exit 0", node: "exit 0", curl: "exit 9",
		npm: `echo "$@" > "${dir}/npm.args"; mkdir -p node_modules/.bin; printf '#!/bin/sh\\necho "$@" > "${dir}/join.args"\\nexit \${JOIN_EXIT:-0}\\n' > node_modules/.bin/pi-dispatch; chmod +x node_modules/.bin/pi-dispatch`,
		...tools,
	};
	for (const [name, body] of Object.entries(all)) if (body !== null) { writeFileSync(join(bin, name), `#!/bin/sh\n${body}\n`); chmodSync(join(bin, name), 0o755); }
	const run = (args, env = {}) => {
		const got = spawnSync(join(bin, "sh"), ["-s", "--", ...args], { input: text, encoding: "utf8", cwd: dir, env: { PATH: bin, HOME: home, ...env } });
		return { code: got.status, out: got.stdout + got.stderr };
	};
	const read = (name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), "utf8").trim() : null);
	return { dir, home, run, read };
}

test("a machine that has what it needs installs the worker of this release alone and joins with the line's own words", { skip }, () => {
	const m = machine();
	const got = m.run(["10.0.0.5", CODE, "--name", "mini2"]);
	assert.equal(got.code, 0, got.out);
	const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.ok(m.read("npm.args").startsWith(`install --save-exact @edgehero/pi-dispatch@${version} --omit=dev`), "no console and no pi: a machine that joins gets neither");
	assert.match(m.read("npm.args"), /--ignore-scripts/);
	assert.equal(m.read("join.args"), `join 10.0.0.5 ${CODE} --name mini2`);
	assert.doesNotMatch(got.out, new RegExp(CODE), "the output never repeats the code");
	assert.deepEqual(readdirSync(m.home), ["pi-dispatch"]);
});

for (const [name, tools, args, env, says] of [
	["neither Docker nor Podman answers", { docker: "exit 1", podman: null }, ["10.0.0.5", CODE], {}, /Neither Docker nor Podman answers here/],
	["it is run as root", { id: "echo 0" }, ["10.0.0.5", CODE], {}, /without sudo/],
	["half of the line was pasted", {}, ["10.0.0.5"], {}, /Copy the whole line/],
	["the system is another one", { uname: "echo FreeBSD" }, ["10.0.0.5", CODE], {}, /Linux and on a Mac/],
	["the folder is not a whole path", {}, ["10.0.0.5", CODE], { PI_DISPATCH_HOME: "here" }, /not a whole path/],
]) test(`nothing is fetched and nothing made where ${name}`, { skip }, () => {
	const m = machine(tools), got = m.run(args, env);
	assert.equal(got.code, 1);
	assert.match(got.out, says);
	assert.equal(m.read("npm.args"), null);
	assert.deepEqual(readdirSync(m.home), []);
});

test("a folder that is there already is left as it is", { skip }, () => {
	const m = machine();
	mkdirSync(join(m.home, "pi-dispatch"));
	writeFileSync(join(m.home, "pi-dispatch", "mine.txt"), "mine");
	const got = m.run(["10.0.0.5", CODE]);
	assert.equal(got.code, 1);
	assert.match(got.out, /here already/);
	assert.equal(m.read("home/pi-dispatch/mine.txt"), "mine");
});

test("what it made goes where npm fails, where the join refuses, and where Node.js is not the one it knows", { skip }, () => {
	const npm = machine({ npm: 'echo "npm error 404"; exit 1' }), a = npm.run(["10.0.0.5", CODE]);
	assert.equal(a.code, 1);
	assert.match(a.out, /npm error 404[\s\S]*could not be fetched from npm[\s\S]*Nothing of it is left/);
	assert.deepEqual(readdirSync(npm.home), []);

	const refused = machine(), b = refused.run(["10.0.0.5", CODE], { JOIN_EXIT: "2" });
	assert.equal(b.code, 1);
	assert.match(b.out, /Nothing of it is left on this machine/);
	assert.deepEqual(readdirSync(refused.home), []);

	const other = machine({ node: "exit 1", curl: 'while [ $# -gt 0 ]; do [ "$1" = -o ] && echo other > "$2"; shift; done', sha256sum: 'echo "0000  $1"' }), c = other.run(["10.0.0.5", CODE]);
	assert.equal(c.code, 1);
	assert.match(c.out, /not the Node\.js this script knows/);
	assert.equal(other.read("npm.args"), null);
	assert.deepEqual(readdirSync(other.home), []);
});

test("a download that was cut off anywhere runs nothing", { skip }, () => {
	const m = machine();
	// Also inside its last line, where it could be a call without the words after it: the setup of a first machine.
	const last = text.trimEnd().length;
	for (const share of [0.3, 0.6, 0.9, 0.995, ...Array.from({ length: 14 }, (_, i) => (last - 1 - i) / text.length)]) {
		spawnSync("sh", ["-s", "--", "10.0.0.5", CODE], { input: text.slice(0, Math.round(text.length * share)), encoding: "utf8", cwd: m.dir, env: { PATH: join(m.dir, "bin"), HOME: m.home } });
		assert.deepEqual(readdirSync(m.home), [], `cut off at ${share}`);
		assert.equal(m.read("npm.args"), null);
	}
});

test("a release fills in its exact versions, and its notes carry the checksum of what it serves", () => {
	const got = installScript();
	assert.doesNotMatch(got.text, /@(?:VERSION|WORKER|CONSOLE|PI)@/);
	assert.equal(got.sha256, createHash("sha256").update(got.text).digest("hex"));
	for (const [path, name] of [["../package.json", "@edgehero/pi-dispatch"], ["../../admin/package.json", "@edgehero/pi-dispatch-admin"]]) assert.ok(got.text.includes(`"${name}@${JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8")).version}"`), name);
	assert.throws(() => installScript({ worker: 'x"; rm -rf ~; "' }), /WORKER cannot be/);
	const flow = readFileSync(new URL("../../.github/workflows/repo-release.yml", import.meta.url), "utf8");
	assert.match(flow, /install-script\.mjs \/tmp\)[\s\S]*SHA-256[\s\S]*\/tmp\/install\.sh/);
});

test("a join that was ended halfway is not said to have left nothing, and its folder stays to take it away with", { skip }, () => {
	for (const code of ["130", "137", "143"]) {
		const m = machine(), got = m.run(["10.0.0.5", CODE], { JOIN_EXIT: code });
		assert.equal(got.code, 1);
		assert.doesNotMatch(got.out, /Nothing of it is left/);
		assert.match(got.out, /ended before it could take its work away[\s\S]*service uninstall/);
		assert.deepEqual(readdirSync(m.home), ["pi-dispatch"]);
	}
	const own = machine(), got = own.run(["10.0.0.5", CODE], { JOIN_EXIT: "1" });
	assert.doesNotMatch(got.out, /Nothing of it is left/, "the command said itself what is left");
	assert.deepEqual(readdirSync(own.home), []);
});

test("an older Node.js is not used, one of its own is, and what it makes is this account's to write alone", { skip }, () => {
	// The version is asked of a real one, so the stand-in answers the question as a 22.18 would.
	const old = machine({ node: 'exit 1', curl: "exit 22" }), got = old.run(["10.0.0.5", CODE]);
	assert.equal(got.code, 1);
	assert.match(got.out, /Getting Node\.js [\s\S]*could not be fetched from nodejs\.org[\s\S]*Nothing of it is left/);
	assert.equal(old.read("npm.args"), null);
	const ask = /node -e '([^']+)'/.exec(text)[1];
	for (const [version, fits] of [["22.18.9", false], ["22.19.0", true], ["23.0.0", true], ["20.19.0", false]]) assert.equal(spawnSync(process.execPath, ["-e", `Object.defineProperty(process.versions, "node", { value: "${version}" }); ${ask}`]).status === 0, fits, version);
	const m = machine();
	assert.equal(spawnSync("sh", ["-c", `umask 000; exec "${join(m.dir, "bin", "sh")}" -s -- 10.0.0.5 ${CODE}`], { input: text, cwd: m.dir, env: { PATH: join(m.dir, "bin"), HOME: m.home } }).status, 0);
	assert.equal(statSync(join(m.home, "pi-dispatch")).mode & 0o022, 0);
});

test("stopped while it fetches, it takes its folder away", { skip }, () => {
	const m = machine({ npm: 'kill -TERM "$PPID"; exit 0' }), got = m.run(["10.0.0.5", CODE]);
	assert.equal(got.code, 1);
	assert.match(got.out, /It was stopped\.\nNothing of it is left/);
	assert.deepEqual(readdirSync(m.home), []);
});
