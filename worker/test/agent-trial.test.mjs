import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import nodeFs, { readFileSync } from "node:fs";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { GUARANTEE_NAMES } from "../src/agents.mjs";
import { AGENT_TRIALS_MAX, TRIAL_AGENTS, TRIAL_FAULTS, TRIAL_PROBES, TRIAL_PROBE_NAMES, agentTrialKey, parseTrialRecord, parseTrialResult, publishTrial, readTrials, trialRow, trialSafety, triedAgents } from "../src/agent-trial-record.mjs";
import { AGENT_HOLDER, AGENT_UID, holderAsked } from "../src/agent-holder.mjs";
import { AGENT_TRIAL_CAPABILITY, TRIAL_IMAGE_LABEL, TRIAL_MS, TRIAL_SIGN_IN, agentTrialParts, makeAgentTry, runAgent, runTrial, starterSkills, trialDockerfile, trialReasonOf, trialText } from "../src/agent-trial.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { SETUP_EFFECTS, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1320: the trial of an agent that is not pi. What it does in the real program is image/runner's to test and the trial's own to say.

const at = 1_800_000_000_000, PIN = TRIAL_AGENTS.antigravity, ID = "ab".repeat(32);
/** A result with every probe a yes, but for `no` and `unknown`. */
const result = ({ no = [], unknown = [] } = {}) => ({ v: 1, agent: "antigravity", version: PIN.version, probes: Object.fromEntries(TRIAL_PROBE_NAMES.map((name) => [name, { ok: unknown.includes(name) ? null : !no.includes(name), saw: name === "skills" ? { given: 31, listed: 31 } : {} }])) });
const record = (over = {}, probes) => ({ ...result(probes), host: "mini", at, ms: 12_000, image: ID.slice(0, 12), ...over });

/** A `docker` that has `images` (ref -> labels) and plays `trial` as the container's lines. */
function docker({ images = { "pi-job:latest": { "dev.pi-dispatch.capabilities": `costCap,${AGENT_TRIAL_CAPABILITY}` } }, build = 0, run = 0, lines = [JSON.stringify({ trial: result() })], listed = "", left = "", created = "", said = "", absent = "Error: No such image: x", fails = [], names = ["pi-job:latest"], hangs = [], onVerb = () => {} } = {}) {
	const calls = [], files = [], given = [], held = [], have = { ...images };
	const spawnFn = (bin, args) => {
		calls.push([bin, ...args]);
		const proc = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), stdin: new PassThrough(), kill(signal) { calls.push(["kill", bin, args[0], signal]); proc.end(null); } });
		proc.end = (code) => { proc.stdout.end(); proc.stderr.end(); setImmediate(() => proc.emit("close", code)); };
		const [verb, second] = args;
		proc.stdin.on("data", (d) => (verb === "exec" ? held : given).push(String(d)));
		// The agent's own user stays as long as its stdin is open.
		if (verb === "exec") { proc.stdin.once("end", () => { held.push("closed"); proc.end(0); }); return proc; }
		onVerb(verb === "image" ? `image ${second}` : verb);
		if (hangs.includes(verb)) return proc;
		setImmediate(() => {
			let code = fails.includes(verb) ? 1 : 0;
			if (verb === "image" && second === "inspect") { const ref = args.at(-1); if (Object.hasOwn(have, ref)) proc.stdout.write(JSON.stringify({ Id: `sha256:${ID}`, RepoTags: names, Config: { Labels: have[ref] } })); else { code = 1; proc.stderr.write(absent); } }
			else if (verb === "image" && second === "ls") proc.stdout.write(listed);
			else if (verb === "ps") proc.stdout.write(args.includes("status=created") ? created : left);
			else if (verb === "build") { proc.stderr.write(said); files.push(readFileSync(args[args.indexOf("-f") + 1], "utf8")); code = build; if (code === 0) have[args[args.indexOf("-t") + 1]] = { [TRIAL_IMAGE_LABEL]: `antigravity@${PIN.version}` }; }
			else if (verb === "run") { for (const line of lines) proc.stdout.write(`${line}\n`); code = run; }
			proc.end(code);
		});
		return proc;
	};
	return { spawnFn, calls, files, given, held, verbs: () => calls.map((c) => (c[1] === "image" ? `image ${c[2]}` : c[1])) };
}
const tried = (d, over = {}) => runTrial({ agent: "antigravity", bin: "docker", image: "pi-job:latest", host: "mini", spawnFn: d.spawnFn, now: () => at, skills: [{ name: "tidy", files: { "SKILL.md": "x" } }], wait: async () => {}, ...over });

test("a trial builds its image from this machine's job image, runs it with nothing in reach, and says what it saw (issue #1320)", async () => {
	const d = docker();
	const said = [];
	const got = await tried(d, { say: (line) => said.push(line) });
	assert.deepEqual(got, record({ ms: 0 }));
	assert.deepEqual(d.verbs(), ["image inspect", "image inspect", "tag", "build", "image rm", "ps", "ps", "image ls", "run", "image ls"]);
	const run = d.calls.find((c) => c[1] === "run");
	assert.equal(run[run.indexOf("--network") + 1], "none");
	assert.equal(run[run.indexOf("--cap-drop") + 1], "ALL");
	assert.deepEqual([run[run.indexOf("--memory") + 1], run[run.indexOf("--pids-limit") + 1]], ["4g", "1024"]);
	assert.ok(run.includes("no-new-privileges") && run.includes("--pull=never") && run.includes("--rm"));
	assert.deepEqual(run.filter((_, i) => run[i - 1] === "-e").filter((one) => !/^(https?|ftp|no|all)_proxy=$/i.test(one)), [], "each proxy the client would copy is there and empty, and nothing else");
	assert.equal(run.filter((one) => one === "-e").length, 10);
	for (const flag of ["-v", "--volume", "--mount", "--env", "--env-file", "--privileged", "-p"]) assert.ok(!run.includes(flag), `${flag}: nothing of this machine goes in`);
	assert.equal(run.at(-2), "antigravity");
	assert.deepEqual(JSON.parse(d.given.join("")), [{ name: "tidy", files: { "SKILL.md": "x" } }]);
	assert.match(said.join(" "), /It costs nothing/);
	assert.match(d.files[0], /^FROM pi-dispatch-agent-trial-base:abababababab-[0-9a-z]{6,10}-[0-9a-f]{8}$/m);
	const again = docker({ images: { "pi-job:latest": { "dev.pi-dispatch.capabilities": AGENT_TRIAL_CAPABILITY }, [`pi-dispatch-agent-trial:antigravity-${PIN.version}-${ID.slice(0, 12)}`]: { [TRIAL_IMAGE_LABEL]: `antigravity@${PIN.version}` } } });
	await tried(again);
	assert.ok(!again.verbs().includes("build"), "an image that is there is not built again");
});

test("the image takes the program from its maker by exact address and checksum, and closes it to the job's user", () => {
	const file = trialDockerfile({ base: "x:y", agent: "antigravity", pin: PIN });
	for (const { url, sha512 } of Object.values(PIN.archives)) {
		assert.ok(file.includes(url) && file.includes(sha512));
		assert.match(sha512, /^[a-f0-9]{128}$/);
		assert.ok(url.startsWith("https://storage.googleapis.com/antigravity-public/") && url.includes(PIN.version));
	}
	assert.ok(file.indexOf("createHash") < file.indexOf("writeFileSync(to") && file.indexOf("writeFileSync(to") < file.indexOf("tar -x"), "nothing of it is written or opened before its checksum is right");
	assert.doesNotMatch(file, /curl|wget|apt/, "a job image has none of them");
	assert.match(file, new RegExp(`-o root -g ${AGENT_UID} -m 0710 "\\$work/antigravity" '${PIN.path}'`), "for the agent's own user to start, and closed to the job's");
	assert.equal(file.trim().split("\n").at(-1), "USER pi");
});

test("the agent gets a user of its own beside the job, started from outside, with a made-up sign-in on its stdin alone (issue #1842)", async () => {
	const key = "k".repeat(43), line = (agent) => JSON.stringify({ agent }), d = docker({ lines: [line({ port: 4001, key }), line({ port: 4002, key }), JSON.stringify({ trial: result() })] });
	await tried(d);
	const run = d.calls.find((c) => c[1] === "run"), name = run[run.indexOf("--name") + 1];
	assert.deepEqual(d.calls.filter((c) => c[1] === "exec"), [["docker", "exec", "-i", "-u", `${AGENT_UID}:${AGENT_UID}`, name, "/opt/pi-dispatch/runner-node", "--disable-sigusr1", AGENT_HOLDER, "antigravity"]], "once, whatever the container asks after that");
	assert.deepEqual([d.held.length, JSON.parse(d.held[0]), d.held[1]], [2, { port: 4001, key, signIn: TRIAL_SIGN_IN }, "closed"], "and it is gone once the trial is");
	assert.ok(!JSON.stringify(d.calls).includes(key) && !d.given.join("").includes("MADE-UP"), "neither is in an argument, nor with the job's side");
	for (const [said, asked] of [[{ agent: { port: 1, key } }, { port: 1, key }], [{ agent: { port: 1, key, more: "--privileged" } }, { port: 1, key }], [{ agent: { port: 0, key } }, null], [{ agent: { port: 70000, key } }, null], [{ agent: { port: "1", key } }, null], [{ agent: { port: 1, key: "short" } }, null], [{ agent: null }, null], [{ pause: true }, null], [null, null], ["x", null]]) assert.deepEqual(holderAsked(said), asked, JSON.stringify(said));
	// A user that could not be started leaves every probe without an answer, and that has a reason of its own.
	const none = docker({ lines: [JSON.stringify({ trial: result({ unknown: TRIAL_PROBE_NAMES }) })] });
	await assert.rejects(tried(none), (error) => error.reason === "agent-user");
	assert.equal(trialReasonOf(10 + Object.keys(TRIAL_FAULTS).indexOf("agent-user")), "agent-user");
	const theirs = (file) => readFileSync(new URL(`../../image/runner/src/${file}`, import.meta.url), "utf8");
	assert.match(theirs("agent-apart.mjs"), new RegExp(`^export const AGENT_UID = ${AGENT_UID};$`, "m"));
	assert.equal(JSON.parse(TRIAL_SIGN_IN).token.refresh_token, /^export const TRIAL_SIGN_IN_WORDS = "([^"]+)";$/m.exec(theirs("agent-trial.mjs"))[1], "the image looks for the very words this one hands over");
});

test("what stops a trial has a reason of its own, and leaves no container and no tag", async () => {
	const none = { images: {} }, older = { images: { "pi-job:latest": { "dev.pi-dispatch.capabilities": "costCap" } } };
	for (const [reason, how] of [["image-missing", none], ["image-older", older], ["build-failed", { build: 1 }], ["run-failed", { run: 1 }], ["no-result", { lines: ["{}", "no json"] }], ["no-result", { lines: [JSON.stringify({ trial: { ...result(), version: "9.9.9" } })] }]]) {
		const d = docker(how);
		await assert.rejects(tried(d), (error) => error.reason === reason && Object.hasOwn(TRIAL_FAULTS, reason), reason);
		if (reason === "build-failed") assert.equal(d.verbs().at(-1), "image rm");
		if (reason === "run-failed") { const run = d.calls.find((c) => c[1] === "run"); assert.deepEqual(d.calls.at(-1), ["docker", "rm", "-f", run[run.indexOf("--name") + 1]]); }
	}
});

test("a build that fails says what went wrong in it, on Podman too, and what the machine lacks has its own words", async () => {
	const why = async (how, over) => { const d = docker(how); let error; await assert.rejects(tried(d, over), (e) => { error = e; return true; }); return [error.reason, error.detail, d]; };
	const said = 'Error: its maker answered 404\nError: building at STEP "RUN set -eu; work=$(mktemp -d); node": exit status 1\n';
	assert.deepEqual((await why({ build: 1, said })).slice(0, 2), ["build-failed", "its maker answered 404"]);
	assert.equal((await why({ images: {}, absent: "Error: x: image not known" }))[0], "image-missing", "Podman's own words for it");
	assert.equal((await why({ images: {}, absent: "Cannot connect to the Docker daemon at unix:///var/run/docker.sock." }))[0], "runtime-away");
	const [reason, detail, d] = await why({}, { fs: { ...nodeFs, mkdtempSync: () => { throw Object.assign(new Error("x"), { code: "EROFS" }); } } });
	assert.deepEqual([reason, /temporary files/.test(detail), d.verbs().includes("tag")], ["build-failed", true, false]);
	const full = await why({}, { fs: { ...nodeFs, writeFileSync: () => { throw Object.assign(new Error("x"), { code: "ENOSPC" }); } } });
	assert.deepEqual([full[0], /temporary files/.test(full[1]), full[2].verbs().includes("build")], ["build-failed", true, false]);
	const folders = [];
	assert.equal((await why({ fails: ["tag"] }, { fs: { ...nodeFs, mkdtempSync: (...a) => { folders.push(nodeFs.mkdtempSync(...a)); return folders[0]; } } }))[0], "build-failed");
	assert.equal(nodeFs.existsSync(folders[0]), false, "and its folder is gone");
});

test("a stop is obeyed at every step, and leaves no container", async () => {
	for (const at of ["before", "image inspect", "tag", "build", "ps", "run"]) {
		const stop = new AbortController(), d = docker({ hangs: ["build", "run"].filter((verb) => verb === at), onVerb: (verb) => { if (verb === at) setImmediate(() => stop.abort()); } });
		if (at === "before") stop.abort();
		const child = tried(d, { signal: stop.signal });
		await assert.rejects(child, (error) => error.reason === "stopped", at);
		const verbs = d.verbs();
		if (at !== "run") assert.ok(!verbs.includes("run"), `${at}: nothing was started after it`);
		else { const run = d.calls.findIndex((c) => c[1] === "run"), name = d.calls[run][d.calls[run].indexOf("--name") + 1]; assert.deepEqual(d.calls.slice(run + 1).filter((c) => c[1] === "rm").map((c) => c.at(-1)), [name, name, name], "taken away at once, and again once nothing can start it any more");
			assert.ok(d.calls.some((c) => c[0] === "kill" && c[2] === "run" && c[3] === "SIGTERM"), "and what was starting it is ended"); }
		if (at === "tag" || at === "build") assert.ok(verbs.includes("image rm"), `${at}: its tag is gone`);
	}
});

test("a container that nobody ends any more is taken away by the next trial, and one at work never", async () => {
	const name = (ms, mark = "0a1b2c3d") => `pi-dispatch-agent-trial-${(at - ms).toString(36)}-${mark}`, old = name(3_600_000), young = name(60_000);
	const d = docker({ left: [old, young, "somebody-else", "pi-dispatch-agent-trial-x", ""].join("\n") });
	await tried(d);
	assert.deepEqual(d.calls.filter((c) => c[1] === "rm").map((c) => c.at(-1)), [old]);
	const asked = d.calls.filter((c) => c[1] === "ps");
	assert.deepEqual(asked.map((c) => [c.includes("label=pi.dispatch.helper=agent-trial"), c.includes("status=created")]), [[true, false], [true, true]]);
	// One that was made and never started is at no work, so a minute is enough.
	const late = name(61_000), next = docker({ created: [late, young].join("\n") });
	await tried(next);
	assert.deepEqual(next.calls.filter((c) => c[1] === "rm").map((c) => c.at(-1)), [late]);
});

test("a container's age is counted from its own start, and not from before the build of its image", async () => {
	let clock = at;
	const d = docker({ onVerb: (verb) => { if (verb === "build") clock += 14.5 * 60_000; } });
	await tried(d, { now: () => clock });
	const run = d.calls.find((c) => c[1] === "run"), name = run[run.indexOf("--name") + 1];
	assert.equal(Number.parseInt(name.split("-").at(-2), 36), clock);
	const next = docker({ left: name });
	await tried(next, { now: () => clock + 60_000 });
	assert.deepEqual(next.calls.filter((c) => c[1] === "rm"), [], "one that started a minute ago is at work");
});

test("the tag of a build that was killed is taken away later, never one of a build at work or one an image has for its only name", async () => {
	const tag = (ms) => `pi-dispatch-agent-trial-base:cdcdcdcdcdcd-${(at - ms).toString(36)}-0a1b2c3d`, old = tag(3_600_000);
	const d = docker({ listed: [old, `localhost/${old}`, tag(60_000), "pi-dispatch-agent-trial-base:kept-cdcdcdcdcdcd", "somebody/else:1", ""].join("\n") });
	await tried(d);
	assert.deepEqual(d.calls.filter((c) => c[1] === "image" && c[2] === "rm" && c.at(-1).includes("cdcdcdcdcdcd")).map((c) => c.at(-1)), [old, `localhost/${old}`]);
});

test("Podman's own names, and what it would hand a container by itself", async () => {
	const own = `localhost/pi-dispatch-agent-trial:antigravity-${PIN.version}-${ID.slice(0, 12)}`, old = "localhost/pi-dispatch-agent-trial:antigravity-1.6.4-cdcdcdcdcdcd";
	const d = docker({ listed: `${own}\n${old}\n` });
	await tried(d, { bin: "podman" });
	assert.ok(d.calls.every((c) => c[0] === "podman" || c[0] === "kill"));
	const run = d.calls.find((c) => c[1] === "run");
	for (const flag of ["--env-host=false", "--http-proxy=false", "--pid=private", "--memory", "--pids-limit"]) assert.ok(run.includes(flag), flag);
	assert.deepEqual(d.calls.filter((c) => c[1] === "image" && c[2] === "rm" && !c.at(-1).includes("-base:")).map((c) => c.at(-1)), [old], "the one just used stays");
	const parts = (backends) => agentTrialParts({ env: { PI_WORKER_NAME: "mini", PI_BACKENDS: backends, PI_JOB_IMAGE: "x:1" }, cwd: tempDir("trial-parts-") }).config();
	assert.deepEqual(["podman", "local,podman", "openshell"].map((one) => parts(one).bin), ["podman", "docker", null]);
});

test("an image without a name of its own keeps the one it got, or it would be gone with it", async () => {
	for (const [names, kept] of [[[], true], [["<none>:<none>"], true], [["pi-job:latest"], false]]) {
		const d = docker({ names });
		await tried(d);
		assert.equal(d.calls.some((c) => c[1] === "image" && c[2] === "rm"), !kept, JSON.stringify(names));
		assert.equal(d.calls.find((c) => c[1] === "tag").at(-1).includes("-base:kept-"), kept, "by a name that a later trial leaves alone");
	}
});

test("a trial that takes too long is ended, and says so", async () => {
	const d = docker({ hangs: ["run"] });
	const slow = tried(d, { runMs: 20 });
	await assert.rejects(slow, (error) => error.reason === "run-timeout");
	assert.equal(d.calls.at(-1)[1], "rm");
});

test("what is fetched is held to its checksum before a byte of it is written", async (t) => {
	const body = Buffer.from("the program"), good = createHash("sha512").update(body).digest("hex"), dir = tempDir("fetch-");
	const node = /-e '(.*?)' "\$work\/a\.tar\.gz"/.exec(trialDockerfile({ base: "x:y", agent: "antigravity", pin: PIN }))[1];
	const arch = process.arch === "x64" ? "amd64" : process.arch;
	const fetches = (sha, { url = "https://maker.example/a", status = 200, kind = arch } = {}) => {
		const to = join(dir, `${Math.random()}`), fake = `globalThis.fetch = async (u) => ({ ok: ${status === 200}, status: ${status}, url: u, arrayBuffer: async () => new TextEncoder().encode("the program") });`;
		const ran = spawnSync(process.execPath, ["--input-type=module", "-e", fake + node, to, kind, url, sha], { encoding: "utf8" });
		return [ran.status, nodeFs.existsSync(to), /Error: (.*)/.exec(ran.stderr)?.[1] ?? null];
	};
	assert.deepEqual(fetches(good), [0, true, null]);
	assert.deepEqual(fetches("0".repeat(128)), [1, false, "what came is not the version pi-dispatch knows: its checksum differs"]);
	assert.deepEqual(fetches(good, { status: 404 }).slice(0, 2), [1, false]);
	assert.deepEqual(fetches(good, { url: "http://maker.example/a" }).slice(0, 2), [1, false]);
	assert.deepEqual(fetches(good, { kind: "riscv" }).slice(0, 2), [1, false]);
});

test("issue #1867: what is fetched is asked for again where the line or the server fails, a few times, and once where the answer is no or another program came", () => {
	const good = createHash("sha512").update("the program").digest("hex"), dir = tempDir("fetch-again-"), arch = process.arch === "x64" ? "amd64" : process.arch;
	const node = /-e '(.*?)' "\$work\/a\.tar\.gz"/.exec(trialDockerfile({ base: "x:y", agent: "antigravity", pin: PIN }))[1];
	const asked = (answers, sha = good) => {
		const to = join(dir, `${Math.random()}`), fake = `let n = 0; const answers = ${JSON.stringify(answers)}; globalThis.setTimeout = (done) => { queueMicrotask(done); }; process.on("exit", () => console.log(n));
			globalThis.fetch = async (url) => { const a = answers[Math.min(n++, answers.length - 1)]; if (a === "line") throw new TypeError("fetch failed"); return { ok: a === 200 || a === "cut", status: a === "cut" ? 200 : a, url, arrayBuffer: async () => { if (a === "cut") throw new TypeError("terminated"); return new TextEncoder().encode("the program"); } }; };`;
		const ran = spawnSync(process.execPath, ["--input-type=module", "-e", fake + node, to, arch, "https://maker.example/a", sha], { encoding: "utf8" });
		return [ran.status, nodeFs.existsSync(to), Number(ran.stdout), /Error: (.*)/.exec(ran.stderr)?.[1] ?? null];
	};
	assert.deepEqual(asked([502, 503, 200]), [0, true, 3, null]);
	assert.deepEqual(asked(["line", "cut", 429, 200]), [0, true, 4, null]);
	assert.deepEqual(asked([502]), [1, false, 5, "its maker answered 502"]);
	assert.deepEqual(asked(["line"]), [1, false, 5, "fetch failed"]);
	assert.deepEqual([asked([404]), asked([200], "0".repeat(128))].map(([code, kept, times]) => [code, kept, times]), [[1, false, 1], [1, false, 1]]);
});

test("the container is made to stand still when the trial asks, and only an older image of the trial's own is removed", async () => {
	const own = `pi-dispatch-agent-trial:antigravity-${PIN.version}-${ID.slice(0, 12)}`, old = "pi-dispatch-agent-trial:antigravity-1.6.5-cdcdcdcdcdcd";
	const d = docker({ lines: ['{"pause":true}', JSON.stringify({ trial: result() })], listed: `${own}\n${old}\nsomebody/else:1\n<none>:<none>\n` });
	await tried(d);
	assert.ok(d.verbs().indexOf("pause") < d.verbs().indexOf("unpause"));
	assert.deepEqual(d.calls.filter((c) => c[1] === "image" && c[2] === "rm").map((c) => c.at(-1).replace(/(base:.*?)-[0-9a-z]+-[0-9a-f]{8}$/, "$1")), ["pi-dispatch-agent-trial-base:abababababab", old]);
});

test("a record is rebuilt on read: every probe has to be there, and nothing else gets through", () => {
	const kept = parseTrialRecord(JSON.stringify({ ...record(), extra: "x", probes: { ...result().probes, works: { ok: true, saw: { turns: 2, note: "<script>", more: 1 } }, made: { ok: true } } }));
	assert.deepEqual(kept.probes.works, { ok: true, saw: { turns: 2 } });
	assert.equal(kept.extra, undefined);
	assert.equal(kept.probes.made, undefined);
	const { works, ...fewer } = result().probes;
	assert.ok(works);
	for (const bad of ["x", null, { ...record(), probes: fewer }, { ...record(), agent: "constructor" }, { ...record(), host: "a b" }, { ...record(), at: 0 }, { ...record(), version: "1.6" }, { ...record(), version: `1.6.${"9".repeat(200)}` }, record({ probes: { ...result().probes, works: { ok: "yes" } } })]) assert.equal(parseTrialRecord(bad), null);
	assert.equal(parseTrialResult({ ...result(), v: 2 }), null);
});

test("each promise gets its word from the probes, money never a yes, and what nobody could tell stays not tried", () => {
	const row = trialRow(record());
	assert.deepEqual(Object.keys(row), GUARANTEE_NAMES);
	for (const { word } of Object.values(row)) assert.ok(["asserted", "absent", null].includes(word), "a trial makes nothing enforced");
	assert.deepEqual([row.costCapPerCall.word, row.childMetering.word, row.piExtensions.word], ["absent", "absent", "absent"]);
	assert.deepEqual([row.subscriptionAuth.word, row.mcpServers.word], ["asserted", null], "nobody tried a server of a person's");
	const measured = trialRow(record({}, { no: ["loaded", "steering"] }));
	assert.deepEqual(GUARANTEE_NAMES.filter((name) => measured[name].word === "asserted"), ["modelList", "tokenBudget", "excludeTools", "awaitInput", "recoverTranscript", "resumeTranscript", "liveTranscript", "subscriptionAuth", "personaInSystemPrompt", "skills", "mcpTools", "thinkingLevel"]);
	// A sign-in is kept only by both: that nothing it runs found it, and that it is another user than what it runs.
	// And it is worth a job only where it gets pi-dispatch's tools with it.
	for (const name of ["signIn", "apart", "account"]) assert.deepEqual([trialRow(record({}, { no: [name] })).subscriptionAuth.word, trialRow(record({}, { unknown: [name] })).subscriptionAuth.word], ["absent", null], name);
	// The talk it keeps can be changed by what it runs, as pi's can: said beside the word, and no reason to take it away.
	const kept = trialRow(record({}, { no: ["talk"] })).resumeTranscript;
	assert.deepEqual([kept.word, /A command can change that talk/.test(kept.words), /change/.test(row.resumeTranscript.words)], ["asserted", true, false]);
	assert.match(trialRow(record({}, { unknown: ["talk"] })).resumeTranscript.words, /Whether a command can change that talk is not known/);
	for (const [probe, name] of [["limit", "tokenBudget"], ["cost", "tokenBudget"], ["hidden", "tokenBudget"], ["exclusion", "excludeTools"], ["question", "awaitInput"], ["question", "resumeTranscript"], ["pause", "awaitInput"], ["recovery", "recoverTranscript"], ["transcript", "liveTranscript"], ["rules", "personaInSystemPrompt"], ["skills", "skills"], ["tools", "mcpTools"], ["thinking", "thinkingLevel"]]) {
		assert.equal(trialRow(record({}, { no: [probe] }))[name].word, "absent", `${probe} said no`);
		assert.equal(trialRow(record({}, { unknown: [probe] }))[name].word, null, `${probe} could not tell`);
	}
	assert.ok(Object.values(trialRow(record({}, { unknown: TRIAL_PROBE_NAMES }))).every(({ word }) => word !== "asserted"), "and nothing that nobody could tell is a yes");
	assert.match(trialRow(parseTrialRecord(record({ probes: { ...result().probes, skills: { ok: true, saw: { given: true } } } }))).skills.words, /every skill/, "a count that is no count is not shown");
	const safety = trialSafety(record({}, { no: ["signIn"] }));
	assert.deepEqual(safety.map((s) => s.ok), [false, true, true, true, true, true, true, true, true, true, null]);
	for (const name of ["cost", "account"]) assert.equal(trialSafety(record({}, { no: [name] })).filter((s) => s.ok === false).length, 1, `${name} alone keeps it out of every job`);
	for (const { words } of trialSafety(record({}, { unknown: TRIAL_PROBE_NAMES }))) assert.match(words, /^Whether /, "one that nobody could tell says what is not known");
	assert.match(trialText(record({}, { unknown: ["signIn"] })), /\?   Whether what it runs can read its sign-in is not known\./);
	assert.match(trialText(record()), /It passed.*in the console, on Connections, Subscriptions.*Models.*agent sign-in antigravity/);
	assert.match(trialText(record({}, { no: ["signIn"] })), /It did not pass, so no job on this machine runs with it\. Every automation goes on with pi\./);
});

test("an agent's row is its newest trial at the version this release takes, and an older version's trial is no trial of it", () => {
	const rows = triedAgents([record({ at: at - 5, host: "a" }), record({ at, host: "b" }), record({ at: at + 5, version: "1.6.4" })]);
	assert.equal(rows.antigravity.trial.host, "b");
	assert.equal(rows.antigravity.older, null);
	const old = triedAgents([record({ version: "1.6.4" })]).antigravity;
	assert.deepEqual([old.trial, old.older, old.declares], [null, "1.6.4", {}]);
	assert.deepEqual(triedAgents([]).antigravity.declares, {});
	// One that 5.9.1 kept has no `apart`. It is still told as a trial of that older version, and opens nothing. The same hole in this version's own is no trial at all.
	const without = (over) => { const one = record(over); delete one.probes.apart; return one; };
	const was = triedAgents([parseTrialRecord(JSON.stringify(without({ version: "1.6.5" })))]).antigravity;
	assert.deepEqual([was.trial, was.older, was.declares], [null, "1.6.5", {}]);
	assert.equal(parseTrialRecord(JSON.stringify(without({}))), null);
	assert.equal(parseTrialResult(without({ version: "1.6.5" })), null, "nor is what an image says now");
});

test("a trial opens no job to that agent: a trigger that names it is refused, as any agent but pi", () => {
	const doc = (agent) => JSON.stringify({ triggers: [{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix", agent } }] });
	assert.throws(() => parseTriggers(doc("antigravity")), /run\.agent must be "pi"/);
	assert.doesNotThrow(() => parseTriggers(doc("pi")));
});

test("Valkey holds one trial for each machine, and what does not read as one is left out", async () => {
	const hashes = new Map();
	const of = (key) => hashes.get(key) ?? hashes.set(key, new Map()).get(key);
	const redis = { hexists: async (k, f) => Number(of(k).has(f)), hlen: async (k) => of(k).size, hset: async (k, f, v) => of(k).set(f, v), hdel: async (k, f) => of(k).delete(f), del: async (k) => hashes.delete(k), hgetall: async (k) => Object.fromEntries(of(k)) };
	const key = agentTrialKey("antigravity");
	for (let i = 0; i < AGENT_TRIALS_MAX + 1; i += 1) await publishTrial(redis, record({ host: `m${i}`, at: at + i }));
	assert.equal(of(key).size, AGENT_TRIALS_MAX);
	assert.equal(of(key).has("m0"), false, "the oldest made room");
	await publishTrial(redis, record({ host: "m1", at: at + 500 }));
	of(key).set("m2", JSON.stringify(record({ host: "m3" })));
	const read = await readTrials(redis);
	assert.equal(read.find((r) => r.host === "m1").at, at + 500);
	assert.ok(!read.some((r) => r.host === "m2"), "a line that says another machine is nobody's");
	await assert.rejects(publishTrial(redis, { ...record(), probes: {} }), /not a trial's record/);
	await assert.rejects(readTrials({ hgetall: async () => { throw new Error("down"); } }), /down/, "not read is not the same as not tried");
});

test("pi-dispatch agent try: what it reads, what it keeps, and an exit code the worker can read a reason from", async () => {
	const out = [], err = [], kept = [];
	const redis = { hexists: async () => 0, hlen: async () => 0, hset: async (...a) => kept.push(a), quit: async () => {} };
	const heard = new Map(), signals = { on: (name, fn) => heard.set(name, fn), off: (name) => heard.delete(name) };
	for (const name of ["SIGTERM", "SIGINT", "SIGHUP"]) assert.equal(await runAgent(["try", "antigravity"], { config: () => ({ host: "mini", image: "x", bin: "docker" }), open: () => redis, write: () => {}, writeErr: () => {}, ...signals, trial: async ({ signal }) => { heard.get(name)(); assert.equal(signal.aborted, true, name); return record(); } }), 0, `${name} is heard`);
	assert.equal(heard.size, 0);
	kept.length = 0;
	const parts = { config: () => ({ host: "mini", image: "pi-job:latest", bin: "docker" }), open: () => redis, write: (s) => out.push(s), writeErr: (s) => err.push(s), on: () => {}, off: () => {} };
	assert.equal(await runAgent(["try", "antigravity"], { ...parts, trial: async (o) => { assert.equal(o.image, "pi-job:latest"); return record(); } }), 0);
	assert.equal(kept[0][1], "mini");
	assert.match(out.join(""), new RegExp(`Antigravity ${PIN.version.replaceAll(".", "\\.")}, tried on mini`));
	for (const args of [[], ["try"], ["try", "claude"], ["try", "antigravity", "now"], ["run", "antigravity"]]) assert.equal(await runAgent(args, parts), 2);
	for (const reason of Object.keys(TRIAL_FAULTS)) {
		const code = await runAgent(["try", "antigravity"], { ...parts, trial: async () => { throw Object.assign(new Error("x"), { reason }); } });
		assert.equal(trialReasonOf(code), reason);
	}
	assert.equal(await runAgent(["try", "antigravity"], { ...parts, config: () => ({ host: "mini", image: "x", bin: null }) }), 10, "no Docker and no Podman");
	assert.equal(await runAgent(["try", "antigravity"], { ...parts, trial: async () => record(), open: () => { throw new Error("secret-url"); } }), 1);
	assert.ok(!err.join("").includes("secret-url"));
	assert.deepEqual([trialReasonOf(0), trialReasonOf(1), trialReasonOf(null)], [null, null, null]);
});

test("asked of a machine: one at a time, as the worker's own child, and its end is in the next plan", async () => {
	let running = null;
	const spawner = { isRunning: () => running !== null, runOnce: async (r) => { running = r; } }, end = (e) => { const r = running; running = null; r.onEnd({ code: 0, closed: false, timedOut: false, ...e }); };
	const ok = (phase, got) => assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op: "agent-try", phase, ...got }), true, JSON.stringify(got));
	const op = makeAgentTry({ host: "mini", runtimes: ["docker"], cliPath: "/cli.mjs", spawner, now: () => at });
	const plan = await op.plan({ agent: "antigravity" });
	ok("plan", plan);
	assert.deepEqual(plan.plan, { agent: "antigravity", version: PIN.version, running: false, boundSec: TRIAL_MS / 1000, last: null });
	assert.equal((await op.apply({ agent: "antigravity" }, "other")).reason, "plan-stale");
	const got = await op.apply({ agent: "antigravity" }, plan.digest);
	ok("apply", got);
	for (const effect of got.effects) assert.ok(SETUP_EFFECTS.includes(effect));
	assert.deepEqual([running.argv, running.timeoutMs], [["/cli.mjs", "agent", "try", "antigravity"], TRIAL_MS]);
	assert.equal((await op.plan({ agent: "antigravity" })).state, "unchanged");
	for (const [ended, state, reason] of [[{ code: 12 }, "refused", "image-older"], [{ code: 0 }, "applied", null], [{ code: null, timedOut: true }, "refused", "run-timeout"], [{ code: null, closed: true }, "unknown", "worker-stopping"], [{ code: 1 }, "refused", "process-failed"]]) {
		if (running === null) await op.apply({ agent: "antigravity" }, plan.digest);
		end(ended);
		const next = await op.plan({ agent: "antigravity" });
		ok("plan", next);
		assert.deepEqual(next.plan.last, { at, agent: "antigravity", state, reason });
	}
	assert.equal((await makeAgentTry({ host: "mini", runtimes: [], cliPath: "x", spawner }).plan({ agent: "antigravity" })).reason, "venue-unknown");
});

test("the image and the worker hold the same probes, and this release's starters are what it offers", async () => {
	const theirs = readFileSync(new URL("../../image/runner/src/agent-trial.mjs", import.meta.url), "utf8");
	const listed = [...theirs.slice(theirs.indexOf("export const PROBES = ")).matchAll(/^\tasync (\w+)\(w/gm)].map((m) => m[1]);
	assert.deepEqual([...listed].sort(), [...TRIAL_PROBE_NAMES].sort());
	for (const [name, keys] of Object.entries(TRIAL_PROBES)) for (const key of keys) assert.ok(theirs.includes(key), `${name} says ${key}`);
	assert.ok(theirs.includes("AGENT_BINS.antigravity") && readFileSync(new URL("../../image/runner/src/agent-apart.mjs", import.meta.url), "utf8").includes(`antigravity: "${PIN.path}"`), "one place for the program");
	const skills = starterSkills();
	assert.ok(skills.length >= 30 && skills.some((s) => s.name === "deep-dive" && s.files["SKILL.md"].startsWith("---")));
	assert.equal(new Set(skills.map((s) => s.name)).size, skills.length);
});
