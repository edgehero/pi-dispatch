import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { EventEmitter } from "node:events";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";
import { planServiceSetup, runService } from "../src/service.mjs";

function service() {
	const home = fs.realpathSync(tempDir("setup-service-"));
	const cwd = join(home, "deployment");
	fs.mkdirSync(cwd);
	fs.writeFileSync(join(cwd, ".env"), "PI_BACKENDS=local\n", { mode: 0o600 });
	const calls = [];
	const deps = { platform: "linux", euid: process.getuid(), home, cwd, fs, env: { USER: "operator" }, out: () => {}, err: () => {}, moduleDir: dirname(fileURLToPath(new URL("../src/cli.mjs", import.meta.url))), spawn(cmd, args) {
		calls.push([cmd, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
		queueMicrotask(() => {
			const path = join(home, ".config", "systemd", "user", "pi-dispatch-worker.service");
			const present = fs.existsSync(path);
			child.stdout.emit("data", args.includes("show") ? present ? `LoadState=loaded\nActiveState=inactive\nFragmentPath=${path}\nDropInPaths=\nWorkingDirectory=${cwd}\nExecStart={ path=${process.execPath} ; argv[]=${process.execPath} ${deps.moduleDir}/cli.mjs worker ; ignore_errors=no ; }\n` : "LoadState=not-found\nActiveState=inactive\n" : "");
			child.emit("close", 0);
		});
		return child;
	} };
	return { deps, calls };
}

function queries(answer) {
	return (_cmd, args) => {
		const child = new EventEmitter();
		child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
		queueMicrotask(() => { const got = answer(args); child.stdout.emit("data", got.stdout ?? ""); child.emit("close", got.code ?? 0); });
		return child;
	};
}

test("host setup is an explicit console argument on both user managers and absent by default", async () => {
	for (const platform of ["linux", "darwin"]) {
		const { deps } = service();
		let granted = "", plain = "";
		assert.equal(await runService(["render", "--console", "--host-setup"], { ...deps, platform, euid: 501, resolveConsole: () => "/opt/admin/dist/console.mjs", out: (text) => { granted += text; } }), 0);
		assert.match(granted, /--host-setup/);
		assert.equal(await runService(["render", "--console"], { ...deps, platform, euid: 501, resolveConsole: () => "/opt/admin/dist/console.mjs", out: (text) => { plain += text; } }), 0);
		assert.equal(plain.includes("--host-setup"), false);
	}
});

test("host grant is refused for other services/scopes/verbs, Windows and cache-backed entries before changes", async () => {
	for (const argv of [["render", "--host-setup"], ["render", "--receiver", "--host-setup"], ["render", "--console", "--host-setup", "--system"], ["start", "--console", "--host-setup"]]) {
		const { deps, calls } = service();
		assert.notEqual(await runService(argv, { ...deps, resolveConsole: () => "/opt/admin/dist/console.mjs" }), 0);
		assert.deepEqual(calls, []);
	}
	for (const patch of [{ platform: "win32" }, { resolveConsole: () => "/home/user/.npm/_npx/a/admin/dist/console.mjs" }]) {
		const { deps, calls } = service();
		assert.notEqual(await runService(["install", "--console", "--host-setup"], { ...deps, resolveConsole: () => "/opt/admin/dist/console.mjs", ...patch }), 0);
		assert.deepEqual(calls, []);
	}
});

test("--host-setup names a worker npm left group-writable and what to run, not an npm cache (#1354)", async () => {
	const { deps, calls } = service();
	let said = "";
	const loose = { path: join(deps.cwd, "node_modules", "@edgehero", "pi-dispatch", "src", "cli.mjs"), mode: 0o775 };
	assert.equal(await runService(["install", "--console", "--host-setup"], { ...deps, resolveConsole: () => "/opt/admin/dist/console.mjs", setupEntry: () => ({ refusal: "unsafe-entry", loose }), err: (text) => { said += text; } }), 1);
	assert.deepEqual(calls, []);
	assert.equal(said, `error: --host-setup needs a worker entry only this account can change: ${loose.path} can be written by its group or others (mode 775), so another account could change what a service runs. npm installs that way under a umask of 002, which Debian and Ubuntu give a user with a group of their own. Run chmod -R go-w ${deps.cwd}, and umask 022 before any later npm install here, then run this again.\n`);
	// A refusal with no mode in it keeps the cache sentence.
	said = "";
	assert.equal(await runService(["install", "--console", "--host-setup"], { ...deps, resolveConsole: () => "/opt/admin/dist/console.mjs", setupEntry: () => ({ refusal: "unsafe-entry" }), err: (text) => { said += text; } }), 1);
	assert.match(said, /never npm execution-cache paths/);
});

test("service setup planner is a mutation-free real installer plan and checks exact unit identity", async () => {
	const { deps, calls } = service();
	const p = await planServiceSetup(["install"], deps);
	assert.equal(p.refusal, undefined);
	assert.equal(p.before, null);
	assert.deepEqual(p.effects, ["write-worker-unit", "start-worker"]);
	assert.equal(fs.existsSync(p.path), false);
	assert.equal(calls.every((argv) => argv[0] === "systemctl" && (argv.includes("show") || argv.includes("show-environment"))), true);
	fs.mkdirSync(dirname(p.path), { recursive: true });
	fs.writeFileSync(p.path, p.text);
	const start = await planServiceSetup(["start"], deps);
	assert.equal(start.refusal, undefined);
	assert.equal(start.active, false);
	assert.equal((await planServiceSetup(["install"], deps)).refusal, "service-exists");
	fs.appendFileSync(p.path, "\nExecStartPost=/arbitrary-program\n");
	assert.equal((await planServiceSetup(["start"], deps)).refusal, "foreign-service");
});

test("missing receiver is a determinate pre-write refusal", async () => {
	const { deps, calls } = service();
	assert.equal((await planServiceSetup(["install", "--receiver"], { ...deps, resolveReceiver: () => null })).refusal, "missing-receiver");
	assert.deepEqual(calls, []);
});

test("the existing-console bootstrap planner requires its exact granted render and effective systemd command", async () => {
	const { deps } = service();
	const consoleEntry = "/opt/admin/dist/console.mjs";
	const options = { ...deps, setupConsoleGrant: true, resolveConsole: () => consoleEntry };
	const install = await planServiceSetup(["install", "--console", "--host-setup"], options);
	assert.equal(install.refusal, undefined);
	const path = join(deps.home, ".config", "systemd", "user", "pi-dispatch-console.service");
	fs.mkdirSync(dirname(path), { recursive: true }); fs.writeFileSync(path, install.text);
	const base = { LoadState: "loaded", ActiveState: "active", FragmentPath: path, DropInPaths: "", WorkingDirectory: deps.cwd, ExecStart: `{ path=${process.execPath} ; argv[]=${process.execPath} ${consoleEntry} serve --deployment ${deps.cwd} --host-setup ; ignore_errors=no ; }` };
	const planWith = async (overrides = {}) => planServiceSetup(["start", "--console"], { ...options, spawn: queries(args => ({ stdout: args.includes("show") ? Object.entries({ ...base, ...overrides }).map(([key, value]) => `${key}=${value}`).join("\n") : "" })) });
	assert.equal((await planWith()).refusal, undefined);
	for (const overrides of [{ DropInPaths: "/other.conf" }, { WorkingDirectory: deps.home }, { FragmentPath: join(deps.home, "other.service") }, { ExecStart: base.ExecStart.replace("serve --deployment", "other-command --deployment") }]) assert.equal((await planWith(overrides)).refusal, "foreign-service");
	fs.appendFileSync(path, "\nExecStartPost=/other-command # --host-setup\n");
	assert.equal((await planWith()).refusal, "foreign-service", "preserving the entry and grant as substrings is insufficient");
});

test("launchd setup compares the loaded job with its plist and refuses cached foreign jobs even without a plist", async () => {
	const { deps } = service();
	const options = { ...deps, platform: "darwin" };
	const p = await planServiceSetup(["install"], { ...options, spawn: queries(args => ({ code: args[1]?.includes("/com.pi-dispatch.worker") ? 113 : 0 })) });
	assert.equal(p.refusal, undefined);
	fs.mkdirSync(dirname(p.path), { recursive: true }); fs.writeFileSync(p.path, p.text);
	const wrapper = join(deps.moduleDir, "..", "deploy", "worker-env-wrapper.sh");
	const argv = ["/bin/sh", wrapper, process.execPath, join(deps.moduleDir, "cli.mjs"), "worker"];
	const loaded = (extra = "") => `path = ${p.path}\nstate = running\nworking directory = ${deps.cwd}\narguments = {\n${argv.join("\n")}\n}\n${extra}`;
	const planWith = (text) => planServiceSetup(["start"], { ...options, spawn: queries(args => ({ stdout: args[1]?.includes("/com.pi-dispatch.worker") ? text : "" })) });
	assert.equal((await planWith(loaded())).refusal, undefined);
	assert.equal((await planWith(loaded().replace("\nworker\n", "\nforeign\n"))).refusal, "foreign-service");
	fs.unlinkSync(p.path);
	assert.equal((await planServiceSetup(["install"], { ...options, spawn: queries(args => ({ stdout: args[1]?.includes("/com.pi-dispatch.worker") ? loaded() : "" })) })).refusal, "foreign-service");
});

test("every rendered unit sets umask 022; a unit installed before it, or before the managed marker too, is still setup's own, and doctor's line names it (#1371)", async () => {
	const { PLIST_UMASK_ENTRY, UNIT_UMASK_LINES, WORKER_MANAGED_LINES, setupOwnRenders, unitSetsUmask, withoutManagedMarker, withoutUmask } = await import("../src/service.mjs");
	for (const [argv, extra] of [[["render"], {}], [["render", "--receiver"], { resolveReceiver: () => "/opt/receiver/src/start.mjs" }], [["render", "--console"], { resolveConsole: () => "/opt/admin/dist/console.mjs" }]]) {
		for (const platform of ["linux", "darwin"]) {
			const { deps } = service();
			let text = "";
			assert.equal(await runService(argv, { ...deps, ...extra, platform, euid: 501, out: (t) => { text += t; } }), 0, `${argv.join(" ")} ${platform}`);
			assert.ok(text.includes(platform === "linux" ? UNIT_UMASK_LINES : PLIST_UMASK_ENTRY), `${argv.join(" ")} on ${platform} sets the umask`);
			assert.equal(unitSetsUmask(text, platform), true);
			assert.equal(unitSetsUmask(withoutUmask(text), platform), false);
		}
	}
	assert.match(UNIT_UMASK_LINES, /\nUMask=0022\n$/);
	assert.match(PLIST_UMASK_ENTRY, /<key>Umask<\/key>\n\t<integer>18<\/integer>\n$/, "launchd reads the integer as decimal: 18 is 022");
	assert.equal(0o022, 18);
	assert.equal(unitSetsUmask("x", "win32"), null, "nssm has none");
	// The planner: today's render, the one before the umask, and the one before the marker too, are setup's own; a unit
	// holding the umask but not the marker never was a render, and is not.
	const { deps } = service();
	const p = await planServiceSetup(["install"], deps);
	assert.equal(p.refusal, undefined);
	assert.deepEqual(setupOwnRenders(p.text), [p.text, withoutUmask(p.text), withoutManagedMarker(withoutUmask(p.text))]);
	fs.mkdirSync(dirname(p.path), { recursive: true });
	for (const older of [p.text, withoutUmask(p.text), withoutManagedMarker(withoutUmask(p.text))]) {
		fs.writeFileSync(p.path, older);
		assert.equal((await planServiceSetup(["start"], deps)).refusal, undefined, "an older render is still setup's own");
	}
	fs.writeFileSync(p.path, p.text.replace(WORKER_MANAGED_LINES, ""));
	assert.equal((await planServiceSetup(["start"], deps)).refusal, "foreign-service", "the umask without the marker was never rendered");
	fs.writeFileSync(p.path, p.text.replace("UMask=0022", "UMask=0000"));
	assert.equal((await planServiceSetup(["start"], deps)).refusal, "foreign-service", "a umask edited by hand is not setup's");
});

test("#1365: a console's Uninstall removes one service and leaves the stack's own units beside it", async () => {
	const { deps, calls } = service();
	deps.env = { ...deps.env, XDG_RUNTIME_DIR: "/run/user/1000" };
	assert.equal((await planServiceSetup(["uninstall"], deps)).refusal, "missing-service");
	const install = await planServiceSetup(["install"], deps);
	const dir = dirname(install.path), quadlets = join(deps.home, ".config", "containers", "systemd");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(install.path, install.text);
	fs.mkdirSync(quadlets, { recursive: true });
	const stack = ["pi-dispatch-valkey.container", "pi-dispatch-egress-proxy.container"].map((name) => join(quadlets, name));
	for (const path of stack) fs.writeFileSync(path, "[Container]\n");
	const planned = await planServiceSetup(["uninstall"], deps);
	assert.equal(planned.refusal, undefined);
	assert.deepEqual(planned.effects, ["stop-worker", "remove-worker-unit"]);
	assert.equal(planned.text, install.text);
	assert.ok(fs.existsSync(install.path), "a plan removes nothing");
	calls.length = 0;
	let said = "";
	assert.equal(await runService(["uninstall"], { ...deps, keepStack: true, setupExpected: planned, err: (t) => { said += t; } }), 0, said);
	assert.equal(fs.existsSync(install.path), false);
	for (const path of stack) assert.ok(fs.existsSync(path), `${path} stays`);
	assert.ok(calls.some((argv) => argv.join(" ") === "systemctl --user disable --now pi-dispatch-worker.service"));
	assert.equal(calls.some((argv) => /valkey|proxy/.test(argv.join(" "))), false, "nothing of the stack is stopped");
	// A unit someone changed is not this tool's to take away.
	fs.writeFileSync(install.path, `${install.text}\nExecStartPost=/other\n`);
	assert.equal((await planServiceSetup(["uninstall"], deps)).refusal, "foreign-service");
	assert.notEqual(await runService(["uninstall"], { ...deps, keepStack: true, setupExpected: planned }), 0);
	assert.ok(fs.existsSync(install.path), "a plan that no longer holds removes nothing");
});
