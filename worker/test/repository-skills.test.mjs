import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { listedSkills } from "../src/skill-listing.mjs";
import { askXcrun, makeGitProgram } from "../src/git-program.mjs";
import { boundedGit, fetchFault, readRepositorySkills, REPOSITORY_SKILLS_LIMITS } from "../src/repository-skills.mjs";
import { REPOSITORY_SKILLS_WHY } from "../src/skill-asks.mjs";
import { serveGit } from "./helpers/git-http.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1355: the one read of a repository that no job makes. The real git, over http on loopback, against repositories
// whose authors mean harm: what it runs, what it fetches, what it writes, what it says, and where its credential goes.

const root = tempDir("rskills-root-");
const servers = [];
after(() => Promise.all(servers.map((server) => server.close())));
const serve = async (opts) => {
	const server = await serveGit(root, opts);
	servers.push(server);
	return server;
};

const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "sam", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "sam", GIT_COMMITTER_EMAIL: "t@t", GIT_AUTHOR_DATE: "2026-12-10T08:00:00Z", GIT_COMMITTER_DATE: "2026-12-10T08:00:00Z" } }).trim();

/** A served repository whose HEAD, on `branch`, holds `files`, with `also(dir)` run in its working tree before the commit. */
function repo(name, files, { branch = "main", also = () => {} } = {}) {
	const dir = join(root, name);
	mkdirSync(dir, { recursive: true });
	git(dir, "init", "-q", "-b", branch);
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(dir, path)), { recursive: true });
		writeFileSync(join(dir, path), text);
	}
	also(dir);
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", "x", "--allow-empty");
	return git(dir, "rev-parse", "HEAD");
}

const skillMd = (name, lines = [], body = "# It\n") => ["---", `name: ${name}`, "description: Does it.", ...lines, "---", body].join("\n");
const steps = (...ids) => ["steps:", ...ids.flatMap((id) => [`  - id: ${id}`, `    name: The ${id} step`])];

/** An hour after the commit the fixture repository holds: the one clock of the tests that name an instant. */
const AT = Date.parse("2026-12-10T09:00:00.000Z");

test("a repository's skills are read at its default branch's tip, with their steps, the branch and who made the commit", async () => {
	const server = await serve({ token: "s3cret" });
	const commit = repo("web", {
		".pi/skills/fix/SKILL.md": skillMd("fix", ["ai-trigger: allow", ...steps("read", "change")]),
		".pi/skills/notes/SKILL.md": skillMd("notes", [], "Then run fix.\n"),
		".pi/skills/fix/references/long.md": "x\n",
		"src/app.js": "x\n",
	}, { branch: "trunk" });
	const got = await readRepositorySkills({ remoteUrl: server.url("web"), token: "s3cret", now: () => AT });
	assert.deepEqual({ ...got, skills: got.skills.map(({ name, file, state, ai, steps: s, mentions }) => ({ name, file, state, ai, steps: s?.map((x) => x.id), mentions })) }, {
		state: "read", commit, branch: "trunk", author: "sam", committedAt: "2026-12-10T08:00:00.000Z", more: 0, unnamed: 0,
		skills: [{ name: "fix", file: "fix/SKILL.md", state: "loads", ai: true, steps: ["read", "change"], mentions: undefined }, { name: "notes", file: "notes/SKILL.md", state: "loads", ai: false, steps: undefined, mentions: ["fix"] }],
	});
	assert.deepEqual(listedSkills(JSON.parse(JSON.stringify(got))).skills, got.skills, "what it answers is what a key gives back");
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("web"), token: "s3cret", known: commit, now: () => AT }), { state: "same", commit, branch: "trunk" }, "a commit already read is not fetched again");
});

test("issue #1812: the limit on what git writes is on git alone, not on Apple's xcrun, which finds it and writes a list of its own", async () => {
	const home = tempDir("rskills-mac-");
	// From a home folder it has not seen, xcrun writes that list again, whole; one block is less than any list it has. Elsewhere this is plain git.
	const env = { PATH: "/usr/bin:/bin", HOME: home, GIT_CONFIG_NOSYSTEM: "1" };
	assert.match(await boundedGit(home, ["--version"], { env, timeout: 60_000, fileBytes: 512 }), /^git version /);
	await boundedGit(home, ["init", "-q", "--bare", "r.git"], { env, timeout: 60_000 });
	writeFileSync(join(home, "big"), randomBytes(4096));
	const over = await boundedGit(home, ["--git-dir=r.git", "hash-object", "-w", "big"], { env, timeout: 60_000, fileBytes: 512 }).then(() => null, fetchFault);
	assert.equal(over, "too-large", "and git itself is still held to it");
});

test("issue #1812: xcrun is asked once, where Apple's git would run, and never for another git or on another system", async () => {
	const [apple, own, xcode] = ["apple", "own", "xcode"].map((name) => tempDir(`rskills-${name}-`));
	for (const dir of [apple, own, xcode]) writeFileSync(join(dir, "git"), `#!/bin/sh\necho ${dir === xcode ? "real" : "wrapper"} "$1"\n`, { mode: 0o755 });
	const apples = join(apple, "git"), real = join(xcode, "git");
	let asked = 0, says = real;
	const find = (over = {}) => makeGitProgram({ platform: "darwin", apples, ask: async () => ((asked += 1), await new Promise(setImmediate), says), ...over });
	assert.equal(await find({ platform: "linux" })(apple), "git");
	assert.equal(await find({ platform: "win32" })(apple), "git");
	assert.equal(await find()(`${own}:${apple}`), "git", "a git of the operator's own comes first");
	assert.equal(asked, 0);
	const git = find();
	assert.deepEqual(new Set(await Promise.all(Array.from({ length: 24 }, () => git(`/nowhere:${apple}`)))), new Set([real]));
	assert.equal(await git(apple), real);
	assert.equal(asked, 1, "once, by all that start together and those after them");
	// What it said is what runs, with the limit and without.
	for (const fileBytes of [undefined, 512]) assert.equal(await boundedGit(own, ["--version"], { env: { PATH: `${apple}:/usr/bin:/bin` }, timeout: 60_000, fileBytes, program: git }), "real --version\n");
	// It is gone, as with an Xcode that moved: asked again, and again where there is no answer.
	rmSync(real);
	says = "";
	assert.deepEqual([await git(apple), await git(apple), asked], ["git", "git", 3]);
	for (says of [apples, "xcode/git", join(xcode, "gone")]) assert.equal(await git(apple), "git", says);
	says = join(own, "git");
	assert.deepEqual([await git(apple), await git(apple), asked], [says, says, 7]);
});

test("issue #1812: xcrun is asked from the worker's own home, and a stop while it is asked starts nothing", async () => {
	const calls = [];
	const run = (file, args, { env }, done) => (calls.push([file, args, env]), done(null, "/x/git\n"));
	assert.equal(await askXcrun({ run, home: "/Users/w" }), "/x/git");
	assert.deepEqual(calls, [["/usr/bin/xcrun", ["--find", "git"], { PATH: "/usr/bin:/bin", HOME: "/Users/w" }]]);
	assert.equal(await askXcrun({ run: (file, args, given, done) => done(new Error("none"), "") }), "");
	const cwd = tempDir("rskills-stop-"), stop = new AbortController();
	const never = boundedGit(cwd, ["init", "-q", "made"], { env: { PATH: process.env.PATH, HOME: cwd }, timeout: 60_000, signal: stop.signal, program: () => new Promise(() => {}) });
	stop.abort();
	await assert.rejects(never, { name: "AbortError" });
	let asked = 0;
	await assert.rejects(boundedGit(cwd, ["init", "-q", "made"], { env: { PATH: process.env.PATH, HOME: cwd }, timeout: 60_000, signal: stop.signal, program: async () => { asked += 1; throw new Error("nobody would hear this"); } }), { name: "AbortError" });
	assert.equal(asked, 0, "stopped before it began: not asked at all");
	const late = new AbortController();
	await assert.rejects(boundedGit(cwd, ["init", "-q", "made"], { env: { PATH: process.env.PATH, HOME: cwd }, timeout: 60_000, signal: late.signal, program: async () => (late.abort(), "git") }), { name: "AbortError" });
	assert.deepEqual(readdirSync(cwd), []);
});

test("only the skills' files are asked for, of a server that knows how and of one that does not", async () => {
	const big = randomBytes(3 << 20);
	const commit = repo("big", { ".pi/skills/fix/SKILL.md": skillMd("fix", steps("read")), ".pi/extensions/tool/index.js": big, "data.bin": big });
	const sizes = [];
	const spy = async (cwd, args, over) => {
		const out = await boundedGit(cwd, args, over);
		if (args.includes("fetch")) sizes.push(readdirSync(join(cwd, "objects/pack")).filter((f) => f.endsWith(".pack")).reduce((n, f) => n + readFileSync(join(cwd, "objects/pack", f)).length, 0));
		return out;
	};
	const partial = await serve();
	const read = await readRepositorySkills({ remoteUrl: partial.url("big"), git: spy });
	assert.equal(read.commit, commit);
	assert.equal(sizes.length, 2);
	assert.ok(sizes[1] < 20_000, `the whole read is ${sizes[1]} bytes`);
	sizes.length = 0;
	const whole = await serve({ filter: false });
	assert.deepEqual((await readRepositorySkills({ remoteUrl: whole.url("big"), git: spy })).skills, read.skills, "a server that sends everything gives the same list");
	assert.equal(sizes.length, 1, "and is not asked again");
	const held = await readRepositorySkills({ remoteUrl: whole.url("big"), limits: { ...REPOSITORY_SKILLS_LIMITS, treeBytes: 1 << 20 } });
	assert.deepEqual(held, { state: "unread", why: "too-large" }, "past the bound the kernel ends the write, whatever the server sends");
});

test("the token goes to the forge alone: in no argument, no file and no answer, and to no host a redirect names", async () => {
	const elsewhere = await serve();
	const moved = await serve({ answer: (req, res) => { res.writeHead(301, { location: elsewhere.url("web") + req.url.slice(4) }); res.end(); return true; } });
	const asked = await serve({ token: "s3cret" });
	const seen = [];
	const spy = async (cwd, args, over) => {
		seen.push({ args, env: over.env });
		return boundedGit(cwd, args, over);
	};
	assert.deepEqual(await readRepositorySkills({ remoteUrl: moved.url("web"), token: "s3cret", git: spy }), { state: "unread", why: "redirected" });
	assert.deepEqual(elsewhere.requests, [], "the redirect was not followed");
	await readRepositorySkills({ remoteUrl: asked.url("web"), token: "s3cret", git: spy });
	assert.ok(asked.requests.some((r) => r.password === "s3cret"));
	assert.equal(seen.some(({ args }) => args.join(" ").includes("s3cret")), false);
	for (const { args, env } of seen) {
		const net = args.includes("ls-remote") || args.includes("fetch");
		assert.equal(env.GIT_ASKPASS_TOKEN, net ? "s3cret" : undefined, args.join(" "));
		assert.deepEqual(Object.keys(env).filter((key) => !/^(?:PATH|HOME|XDG_CONFIG_HOME|LC_ALL|GIT_[A-Z_]+)$/.test(key)), [], "nothing else of the worker's environment");
	}
	const wrong = await readRepositorySkills({ remoteUrl: asked.url("web"), token: "other" });
	assert.deepEqual(wrong, { state: "unread", why: "refused" });
	assert.deepEqual(await readRepositorySkills({ remoteUrl: asked.url("web") }), { state: "unread", why: "refused" }, "and with none it asks no terminal");
	for (const bad of ["file:///etc", "https://u:p@example.com/x", "ext::sh -c id", "https://example.com/x?y=1", "x"]) assert.deepEqual(await readRepositorySkills({ remoteUrl: bad, git: () => assert.fail("nothing runs") }), { state: "unread", why: "failed" });
});

test("nothing a repository holds runs or is followed: a link, a submodule, an executable, an ignore file, a path that climbs", async () => {
	const server = await serve();
	const canary = join(tempDir("rskills-canary-"), "ran");
	repo("hostile", {
		".pi/skills/fix/SKILL.md": skillMd("fix", steps("read")),
		".gitattributes": "* filter=evil diff=evil\n",
		".gitconfig": `[core]\n\thooksPath = .\n\tfsmonitor = touch ${canary}\n[filter "evil"]\n\tsmudge = touch ${canary}\n`,
		"post-checkout": `#!/bin/sh\ntouch ${canary}\n`,
		".pi/skills/fix/.ignore": "SKILL.md\n",
		".pi/skills/runs/SKILL.md": skillMd("runs"),
	}, {
		also: (dir) => {
			mkdirSync(join(dir, ".pi/skills/linked"), { recursive: true });
			symlinkSync("/etc/hosts", join(dir, ".pi/skills/linked/SKILL.md"));
			symlinkSync("/etc", join(dir, ".pi/skills/folder"));
			execFileSync("chmod", ["+x", join(dir, "post-checkout"), join(dir, ".pi/skills/runs/SKILL.md")]);
		},
	});
	const got = await readRepositorySkills({ remoteUrl: server.url("hostile") });
	assert.deepEqual(got.skills.map((s) => [s.name, s.state]), [["fix", "loads"]], "what a job gets: regular files of plain names, its dot files left out");
	assert.equal(JSON.stringify(got).includes("localhost"), false);
	assert.throws(() => readFileSync(canary), { code: "ENOENT" });
	// A tree entry named `..`, which git itself would not write from a working tree.
	const dir = join(root, "climbs");
	repo("climbs", { "x": "x" });
	const blob = execFileSync("git", ["-C", dir, "hash-object", "-w", "--stdin"], { input: skillMd("up"), encoding: "utf8" }).trim();
	const tree = (entries) => execFileSync("git", ["-C", dir, "hash-object", "-t", "tree", "-w", "--stdin", "--literally"], { input: Buffer.concat(entries.map(([mode, name, oid]) => Buffer.concat([Buffer.from(`${mode} ${name}\0`), Buffer.from(oid, "hex")]))), encoding: "utf8" }).trim();
	const up = tree([["40000", "..", tree([["100644", "SKILL.md", blob]])]]);
	const top = tree([["40000", ".pi", tree([["40000", "skills", up]])]]);
	git(dir, "update-ref", "refs/heads/main", git(dir, "commit-tree", top, "-m", "x"));
	assert.deepEqual((await readRepositorySkills({ remoteUrl: server.url("climbs") })).skills, []);
});

test("a repository past what a job may be given is not listed: its jobs are refused, and the reason is the job's own", async () => {
	const server = await serve();
	const many = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`.pi/skills/s${i}/SKILL.md`, skillMd(`s${i}`)]));
	const over = repo("over", many(300));
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("over") }), { state: "over", commit: over, branch: "main", reason: "pi-too-many-files" });
	const asked = server.requests.length;
	const flood = repo("flood", many(1100));
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("flood") }), { state: "over", commit: flood, branch: "main", reason: "pi-too-many-files" });
	assert.ok(server.requests.length - asked <= 4, "and past the read's own count their files are not asked for");
	const large = repo("large", { ".pi/skills/fix/SKILL.md": skillMd("fix"), ".pi/skills/fix/data.md": "x".repeat((1 << 20) + 1) });
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("large") }), { state: "over", commit: large, branch: "main", reason: "pi-file-too-large" });
	const full = await readRepositorySkills({ remoteUrl: server.url("full"), ...(repo("full", many(256)), {}) });
	assert.deepEqual([full.skills.length, full.more], [128, 128], "as many as a job takes are listed up to the list's bound, and the rest are counted");
});

test("a small pack that unpacks into a large folder or file does not unpack into this host's memory", async () => {
	const server = await serve();
	const dir = join(root, "bomb");
	repo("bomb", { x: "x" });
	const blob = git(dir, "rev-parse", "HEAD:x");
	const entry = Buffer.concat([Buffer.from("100644 aaaaaaaa\0"), Buffer.from(blob, "hex")]);
	const tree = execFileSync("git", ["-C", dir, "hash-object", "-t", "tree", "-w", "--stdin", "--literally"], { input: Buffer.alloc(entry.length * 300_000, entry), encoding: "utf8", maxBuffer: 1 << 30 }).trim();
	git(dir, "update-ref", "refs/heads/main", git(dir, "commit-tree", tree, "-m", "x"));
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("bomb"), limits: { ...REPOSITORY_SKILLS_LIMITS, allocBytes: 4 << 20 } }), { state: "unread", why: "too-large" });
});

test("a server that says nothing, one that is not there, one with no such repository and an empty one are each said in one word", async () => {
	const silent = await serve({ answer: () => true });
	const at = Date.now();
	assert.deepEqual(await readRepositorySkills({ remoteUrl: silent.url("web"), limits: { ...REPOSITORY_SKILLS_LIMITS, totalMs: 400 } }), { state: "unread", why: "timeout" });
	assert.deepEqual(await readRepositorySkills({ remoteUrl: silent.url("web"), limits: { ...REPOSITORY_SKILLS_LIMITS, commandMs: 400 } }), { state: "unread", why: "timeout" });
	assert.ok(Date.now() - at < 10_000);
	const gone = await serve();
	const url = gone.url("web");
	await gone.close();
	assert.deepEqual(await readRepositorySkills({ remoteUrl: url }), { state: "unread", why: "no-answer" });
	const server = await serve();
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("nothing-here") }), { state: "unread", why: "not-found" });
	const broken = await serve({ answer: (req, res) => { res.writeHead(502); res.end(); return true; } });
	assert.deepEqual(await readRepositorySkills({ remoteUrl: broken.url("web") }), { state: "unread", why: "no-answer" });
	const dir = join(root, "empty");
	mkdirSync(dir);
	git(dir, "init", "-q", "-b", "main");
	assert.deepEqual(await readRepositorySkills({ remoteUrl: server.url("empty") }), { state: "empty" });
	for (const error of [{ killed: true }, { stderr: "x" }, {}, null, new Error("fatal: https://t0ken@x")]) assert.ok(REPOSITORY_SKILLS_WHY.includes(fetchFault(error)));
});

test("the scratch folder and the helper are gone after every answer", async () => {
	const server = await serve();
	for (const [name, over] of [["web", {}], ["nothing-here", {}], ["over", {}], ["big", { limits: { ...REPOSITORY_SKILLS_LIMITS, totalMs: 1 } }]]) {
		const tmp = tempDir("rskills-tmp-");
		await readRepositorySkills({ remoteUrl: server.url(name), tmp, ...over });
		assert.deepEqual(readdirSync(tmp), [], name);
	}
});

/** Every process whose command or environment names `mark`, by `ps`: what a read left running. macOS shows an environment for `-E`; procps
 *  has no such option, and shows one for the `e` of its BSD form. */
const PS_WITH_ENV = process.platform === "darwin" ? ["-axEww", "-o", "pid=,command="] : ["axeww", "-o", "pid=,args="];
const left = (mark) => execFileSync("ps", PS_WITH_ENV, { encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter((line) => line.includes(mark) && !/ ps (?:-axEww|axeww) /.test(line));

test("a read that is stopped leaves nothing running: not git, not its helper, whose environment has the token", { skip: process.platform === "win32" }, async () => {
	// One server says nothing, and one drips a byte now and then, which no time without an answer ends.
	const silent = await serve({ answer: () => true });
	const dripping = await serve({ answer: (req, res) => {
		res.writeHead(200, { "content-type": "application/x-git-upload-pack-advertisement" });
		const drip = setInterval(() => res.write("0"), 20);
		res.on("close", () => clearInterval(drip));
		return true;
	} });
	// All six at once, with time enough that each is seen at work on a busy machine too. Each in a folder of its own: a read sweeps what an old one left.
	const ms = 5_000;
	const reads = Object.entries({ silent, dripping }).flatMap(([what, server]) => Object.entries({ "its own time": () => ({ limits: { ...REPOSITORY_SKILLS_LIMITS, commandMs: ms } }), "the read's time": () => ({ limits: { ...REPOSITORY_SKILLS_LIMITS, totalMs: ms } }), "the worker's end": () => ({ signal: AbortSignal.timeout(ms) }) }).map(([by, stop]) => {
		const token = `t-${what}-${randomBytes(8).toString("hex")}`;
		return { name: `${what}, ${by}`, token, seen: false, reading: readRepositorySkills({ remoteUrl: server.url("web"), token, tmp: tempDir("rskills-stop-"), ...stop() }) };
	}));
	for (const until = performance.now() + ms - 100; reads.some((read) => !read.seen) && performance.now() < until; ) {
		await new Promise((resolve) => setTimeout(resolve, 20));
		const there = left("t-");
		for (const read of reads) read.seen ||= there.some((line) => line.includes(read.token));
	}
	assert.deepEqual(reads.filter((read) => !read.seen).map((read) => read.name), [], "each read is seen while it runs");
	for (const { name, token, reading } of reads) {
		assert.deepEqual(await reading, { state: "unread", why: "timeout" }, name);
		assert.deepEqual(left(token), [], name);
	}
	// And one that outlives its worker gives up by itself.
	const flags = [];
	await readRepositorySkills({ remoteUrl: silent.url("web"), git: async (cwd, args) => (flags.push(args.join(" ")), "") });
	assert.ok(flags.length > 0 && flags.every((line) => line.includes("http.lowSpeedLimit=1000") && line.includes("http.lowSpeedTime=20")));
});

test("what a killed worker left is removed by a read an hour later, and nothing else in the folder is", async () => {
	const server = await serve();
	const tmp = tempDir("rskills-sweep-");
	for (const name of ["pi-dispatch-skills-old", "pi-dispatch-skills-new", "pi-skills-other"]) mkdirSync(join(tmp, name));
	// The folder's own clock, so a run whose clock is set apart reads no new folder as old.
	const made = statSync(join(tmp, "pi-dispatch-skills-new")).mtimeMs;
	const old = new Date(made - 2 * 60 * 60_000);
	for (const name of ["pi-dispatch-skills-old", "pi-skills-other"]) utimesSync(join(tmp, name), old, old);
	symlinkSync(join(tmp, "pi-skills-other"), join(tmp, "pi-dispatch-skills-link"));
	await readRepositorySkills({ remoteUrl: server.url("web"), tmp, now: () => made + 60_000 });
	assert.deepEqual(readdirSync(tmp).sort(), ["pi-dispatch-skills-link", "pi-dispatch-skills-new", "pi-skills-other"]);
});
