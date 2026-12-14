import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeFs from "node:fs";
import { basename, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as runner from "../../image/runner/src/progress-steps.mjs";
import { DECLARED as SMOKE_DECLARED, DOCUMENT as SMOKE_DOCUMENT } from "../../image/runner/test/fixtures/progress-steps-smoke.mjs";
import { aiTriggerAllows, parseSkillSteps, SKILL_NAME_RE, STEP_FAULTS, STEP_ID_RE, STEP_NAME_MAX, STEPS_MAX } from "../src/flow-gate.mjs";
import { PROGRESS_STEPS_CAPABILITY, CAPABILITY_GATES, missingCapabilities } from "../src/image-preflight.mjs";
import { makeForgePreparers, makePrepareWorkspace } from "../src/prepare.mjs";
import { prepareGithubWorkspace } from "../src/prepare-github.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { loadedSkillName, READ_FILE_MS, READ_WALK_MS, readingTime, skillFileOf } from "../src/skill-file.mjs";
import { makeSkillSteps, PROGRESS_STEPS_FILE, progressStepsDocument } from "../src/skill-steps-read.mjs";
import { recordedSkillSteps, SKILL_STEPS_SOURCES, SKILL_STEPS_WHY } from "../src/skill-steps.mjs";
import { front, held, SLOW } from "./helpers/slow-skills.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1355: which file a run's flow is and the steps it declares, off the directory the REAL preparers write, for every
// source a flow can come from and every kind of job that has one.

const REPORTS = { image: "pi-job:x", capabilities: ["reportProgress", PROGRESS_STEPS_CAPABILITY] };
const skillMd = (...names) => ["---", "name: fix", "description: Fix a bug.", ...(names.length ? ["steps:", ...names.flatMap((n) => [`  - id: ${n}`, `    name: The ${n} step`])] : []), "---", "# Fix", ""].join("\n");
const stepsOf = (...names) => names.map((n) => ({ id: n, name: `The ${n} step` }));

function write(root, files) {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
}

function git(dir, ...args) {
	return execFileSync("git", ["-C", dir, ...args], { encoding: "utf8", env: { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" } }).trim();
}

/** A repository whose HEAD holds `files`. */
function repo(files) {
	const dir = tempDir("steps-repo-");
	git(dir, "init", "-q", "-b", "main");
	git(dir, "config", "core.autocrlf", "false");
	write(dir, files);
	git(dir, "add", "-A");
	git(dir, "commit", "-qm", "x");
	return { dir, sha: git(dir, "rev-parse", "HEAD") };
}

/** The wired dispatcher over the real preparers, each forge's clone taken from `origin` instead of the forge. */
function prepareWith({ origin = null, sha = null, ...opts } = {}) {
	const prepareForge = (job, token, o) => prepareGithubWorkspace(job, token, { ...o, remoteUrlFor: () => `file://${origin}` });
	return makePrepareWorkspace({ jobsDir: tempDir("steps-jobs-"), forgeFor: () => ({ host: { resolveDefaultBranchSha: async () => ({ sha }) } }), preparers: makeForgePreparers({ gitlabApiUrl: "https://gl.internal", forgejoApiUrl: "https://fj.internal", azureOrgUrl: "https://dev.azure.com/acme", prepareForge }), ...opts });
}

const FORGE_JOBS = {
	github: { kind: "github", repo: "acme/web", target: { type: "issue", number: 4 } },
	gitlab: { kind: "gitlab", repo: "acme/web", target: { type: "issue", number: 4 } },
	forgejo: { kind: "forgejo", repo: "acme/web", target: { type: "issue", number: 4 } },
	azure: { kind: "azure", repo: "proj/web", azure: { project: "proj", repository: "web" }, target: { type: "issue", number: 4 } },
};

test("a repository's steps are read at the commit the job pins, for each of the four forges, and never from the working tree or a later commit", async () => {
	const { dir, sha } = repo({ ".pi/skills/fix/SKILL.md": skillMd("read", "change") });
	write(dir, { ".pi/skills/fix/SKILL.md": skillMd("later") });
	git(dir, "commit", "-qam", "later");
	git(dir, "branch", "pinned", sha);
	for (const [kind, job] of Object.entries(FORGE_JOBS)) {
		const full = { ...job, flow: "fix", progress: true };
		const prepared = await prepareWith({ origin: dir, sha })(full, "tok", { queueJobId: "j" });
		writeFileSync(join(prepared.workspace, ".pi/skills/fix/SKILL.md"), skillMd("agent"));
		assert.deepEqual(await makeSkillSteps()(full, prepared, REPORTS), { skill: "fix", source: "repository", commit: sha, steps: stepsOf("read", "change"), reported: true }, kind);
	}
});

test("a folder's steps are its committed ones at HEAD, for a job started by hand, on a schedule or by another job", async () => {
	const { dir, sha } = repo({ ".pi/skills/fix/SKILL.md": skillMd("read", "change") });
	write(dir, { ".pi/skills/fix/SKILL.md": skillMd("uncommitted") });
	for (const over of [{}, { trigger: { id: "nightly", pattern: "0 3 * * *" } }, { parentJobId: "p", chainDepth: 1 }]) {
		const job = { kind: "local", folder: dir, flow: "fix", task: "t", progress: true, ...over };
		const prepared = await prepareWith()(job, null, { queueJobId: "j" });
		assert.deepEqual(await makeSkillSteps()(job, prepared, REPORTS), { skill: "fix", source: "repository", commit: sha, steps: stepsOf("read", "change"), reported: true });
	}
});

/** An overlay with a `fix` in its skills, and one in each of two staged packages. */
function overlayWith({ overlay = null, packages = {} } = {}) {
	const root = tempDir("steps-overlay-");
	if (overlay !== null) write(root, { "skills/fix/SKILL.md": overlay });
	const listed = Object.entries(packages).map(([name, p]) => {
		const dirName = name.replace(/^@/, "").replace("/", "__");
		write(join(root, "packages", dirName), { "package.json": JSON.stringify(p.manifest ?? { name, pi: { skills: ["./skills"] } }), ...(p.skill ? { "skills/fix/SKILL.md": p.skill } : {}) });
		return { name, version: "1.0.0", dir: dirName };
	});
	if (listed.length > 0) write(root, { "packages/packages.json": JSON.stringify({ stagedAt: "2026-12-01T00:00:00.000Z", packages: listed }) });
	return root;
}

test("each tier is read in the loader's order, and the first that holds the flow is the one read whether or not it declares steps", async () => {
	const bare = repo({ "README.md": "x" });
	const skillsDir = write(tempDir("steps-injected-"), { "fix/SKILL.md": skillMd("injected") });
	const globalPiDir = overlayWith({ overlay: skillMd("overlaid"), packages: { "@acme/skills": { skill: skillMd("packaged") } } });
	const packagesOnly = overlayWith({ packages: { "@acme/empty": {}, "@acme/skills": { skill: skillMd("packaged") }, "other-skills": { skill: skillMd("second") } } });
	const run = async (dir, over, overlay) => {
		const job = { kind: "local", folder: dir, flow: "fix", task: "t", progress: true, ...over };
		return await makeSkillSteps({ globalPiDir: overlay })(job, await prepareWith({ globalPiDir: overlay })(job, null, { queueJobId: "j" }), REPORTS);
	};
	const is = (source, name, extra = {}) => ({ skill: "fix", source, ...extra, steps: stepsOf(name), reported: true });
	assert.deepEqual(await run(bare.dir, { skillsDir }, globalPiDir), is("trigger", "injected"));
	assert.deepEqual(await run(bare.dir, {}, globalPiDir), is("overlay", "overlaid"));
	assert.deepEqual(await run(bare.dir, {}, packagesOnly), is("package", "packaged", { package: "@acme/skills" }));
	assert.deepEqual(await run(bare.dir, { excludeExtensions: ["@acme/skills"] }, packagesOnly), is("package", "second", { package: "other-skills" }), "a package the trigger leaves out brings no skill");
	assert.equal(await run(bare.dir, { packages: false }, packagesOnly), null, "and a trigger that withholds packages has none");
	assert.equal(await run(bare.dir, {}, null), null, "a flow in no tier");
	// The repository's own `fix` declares none, so the run has none: the overlay's are another file's.
	const none = repo({ ".pi/skills/fix/SKILL.md": skillMd() });
	assert.equal(await run(none.dir, { skillsDir }, globalPiDir), null);
	const own = repo({ ".pi/skills/fix/SKILL.md": skillMd("own") });
	assert.deepEqual(await run(own.dir, { skillsDir }, globalPiDir), is("repository", "own", { commit: own.sha }));
	assert.deepEqual(SKILL_STEPS_SOURCES, ["repository", "trigger", "overlay", "package"]);
});

test("a canary job's steps are its candidate's, not the staged copy's it replaces", async () => {
	const globalPiDir = overlayWith({ packages: { "@acme/skills": { skill: skillMd("staged") } } });
	const jobDir = tempDir("steps-canary-");
	write(join(jobDir, "canary", "acme__skills--1.1.0--ab"), { "package.json": JSON.stringify({ pi: { skills: ["./skills"] } }), "skills/fix/SKILL.md": skillMd("candidate") });
	const job = { flow: "fix", progress: true, packageCanary: { name: "@acme/skills", version: "1.1.0" } };
	const read = makeSkillSteps({ globalPiDir });
	assert.deepEqual((await read(job, { jobDir, packageCanary: { replaces: "acme__skills", tree: "acme__skills--1.1.0--ab" } }, REPORTS)).steps, stepsOf("candidate"));
	assert.deepEqual((await read({ ...job, packageCanary: undefined }, { jobDir: tempDir("steps-plain-") }, REPORTS)).steps, stepsOf("staged"));
});

test("a package that lists its skills by pattern may hold the flow: nothing is guessed, and a run that reports says so", async () => {
	const globalPiDir = overlayWith({ packages: { "@acme/globbed": { manifest: { name: "@acme/globbed", pi: { skills: ["./skills/*"] } }, skill: skillMd("hidden") } } });
	const said = [];
	const read = makeSkillSteps({ globalPiDir, log: (event, fields) => said.push([event, fields]) });
	assert.equal(await read({ flow: "fix", progress: true }, { jobDir: tempDir("steps-glob-") }, REPORTS), null);
	assert.deepEqual(said, [["skill_steps_not_known", { flow: "fix", source: "package", reason: "patterns" }]]);
	assert.equal(await read({ flow: "fix" }, { jobDir: tempDir("steps-glob-") }, REPORTS), null);
	assert.equal(said.length, 1, "and one that reports nothing does not");
});

test("a link is followed as the job's container follows it: a relative one inside the folder is read, one that leads out and every absolute one dangle there", async () => {
	const outside = write(tempDir("steps-outside-"), { "SKILL.md": skillMd("secret") });
	const globalPiDir = overlayWith({ packages: { "@acme/skills": { skill: skillMd("packaged") } } });
	write(globalPiDir, { "shared/SKILL.md": skillMd("shared") });
	mkdirSync(join(globalPiDir, "skills/fix"), { recursive: true });
	const link = join(globalPiDir, "skills/fix/SKILL.md");
	const read = async (target) => {
		symlinkSync(target, link);
		const got = await makeSkillSteps({ globalPiDir })({ flow: "fix" }, { jobDir: tempDir("steps-link-") }, REPORTS);
		nodeFs.rmSync(link);
		return got.steps;
	};
	assert.deepEqual(await read("../../shared/SKILL.md"), stepsOf("shared"));
	assert.deepEqual(await read(`../../../${basename(outside)}/SKILL.md`), stepsOf("packaged"), "out of the folder: the job finds nothing there and takes the package's");
	assert.deepEqual(await read("../../../shared/SKILL.md"), stepsOf("packaged"), "and not the folder's own file of that path");
	assert.deepEqual(await read(join(outside, "SKILL.md")), stepsOf("packaged"));
	assert.deepEqual(await read(join(globalPiDir, "shared/SKILL.md")), stepsOf("packaged"), "an absolute link back into the overlay names a path of this host, and the overlay is /opt/pi-global in there");
});

test("unreadable steps name the line and the fault, on the log and in what the record gets, and write the runner nothing", async () => {
	const jobDir = write(tempDir("steps-bad-"), { "pi/skills/fix/SKILL.md": "---\ndescription: d\nsteps:\n  - name: Read\n---\n" });
	const said = [];
	const read = makeSkillSteps({ log: (event, fields) => said.push([event, fields]) });
	const got = await read({ flow: "fix", progress: true }, { jobDir, sha: "a".repeat(40) }, REPORTS);
	assert.deepEqual(got, { skill: "fix", source: "repository", commit: "a".repeat(40), unreadable: { line: 4, fault: "no-id" } });
	assert.deepEqual(said, [["skill_steps_unreadable", { flow: "fix", source: "repository", line: 4, fault: "no-id" }]]);
	assert.equal(existsSync(join(jobDir, PROGRESS_STEPS_FILE)), false);
	assert.equal((await read({ flow: "fix" }, { jobDir }, REPORTS)).why, "progress-off", "a run that was to report nothing says that too");
	// A file that does not open, and one past the bound: no line to name, and never a throw or the next tier's.
	const denied = { ...nodeFs, readFileSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } };
	assert.deepEqual(await makeSkillSteps({ fs: denied })({ flow: "fix", progress: true }, { jobDir }, REPORTS), { skill: "fix", source: "repository", unreadable: { fault: "file" } });
	writeFileSync(join(jobDir, "pi/skills/fix/SKILL.md"), skillMd("a") + "x".repeat(1 << 20));
	assert.deepEqual((await read({ flow: "fix", progress: true }, { jobDir }, REPORTS)).unreadable, { fault: "file" });
});

test("only a job that reports progress, on an image that takes steps, is handed them; every other one says why and is never refused", async () => {
	const fresh = () => write(tempDir("steps-arm-"), { "pi/skills/fix/SKILL.md": skillMd("read") });
	const said = [];
	const read = makeSkillSteps({ log: (event, fields) => said.push([event, fields]) });
	const armed = fresh();
	assert.equal((await read({ flow: "fix", progress: true }, { jobDir: armed }, REPORTS)).reported, true);
	assert.equal(readFileSync(join(armed, PROGRESS_STEPS_FILE), "utf8"), progressStepsDocument({ skill: "fix", steps: stepsOf("read") }));
	assert.equal(statSync(join(armed, PROGRESS_STEPS_FILE)).mode & 0o777, 0o444);
	assert.deepEqual(said, []);

	const old = fresh();
	assert.deepEqual(await read({ flow: "fix", progress: true }, { jobDir: old }, { image: "pi-job:old", capabilities: ["reportProgress"] }), { skill: "fix", source: "repository", steps: stepsOf("read"), reported: false, why: "image" });
	assert.equal(existsSync(join(old, PROGRESS_STEPS_FILE)), false, "an older runner is sent nothing it would refuse");
	assert.deepEqual(said.splice(0), [["skill_steps_not_reported", { flow: "fix", reason: "image", image: "pi-job:old" }]]);

	const off = fresh();
	assert.deepEqual([(await read({ flow: "fix" }, { jobDir: off }, REPORTS)).why, existsSync(join(off, PROGRESS_STEPS_FILE))], ["progress-off", false], "declared steps do not turn progress on");
	assert.deepEqual(said, []);

	const full = { ...nodeFs, writeFileSync: () => { throw Object.assign(new Error("no"), { code: "ENOSPC" }); } };
	assert.equal((await makeSkillSteps({ fs: full })({ flow: "fix", progress: true }, { jobDir: fresh() }, REPORTS)).why, "not-written");
	assert.deepEqual(SKILL_STEPS_WHY, ["progress-off", "image", "not-written"]);
	assert.equal(CAPABILITY_GATES.some((gate) => gate.token === PROGRESS_STEPS_CAPABILITY), false, "no gate row: a gate refuses");
	assert.deepEqual(missingCapabilities({ kind: "github", flow: "fix", progress: true }, ["reportProgress"]), []);
});

test("a job with no flow, a flow that is no skill name and a prepare with no directory have no steps", async () => {
	const jobDir = write(tempDir("steps-none-"), { "pi/skills/fix/SKILL.md": skillMd("read") });
	const read = makeSkillSteps();
	for (const flow of [undefined, "", "../fix", "Fix", 3]) assert.equal(await read({ flow, progress: true }, { jobDir }, REPORTS), null);
	assert.equal(await read({ flow: "fix" }, undefined, REPORTS), null);
	assert.equal(await read({ flow: "fix" }, { outcome: "policy" }, REPORTS), null);
});

test("the file read is said where it is not the flow's own folder's: a short plain path under the tier, or that it is another one", async () => {
	const at = async (path, more = {}) => {
		const got = await makeSkillSteps()({ flow: "fix", progress: true, ...more }, { jobDir: write(tempDir("steps-file-"), { [path]: skillMd("a") }) }, REPORTS);
		return got.file;
	};
	assert.equal(await at("pi/skills/fix/SKILL.md"), undefined, "the expected one needs no word");
	assert.equal(await at("pi/skills/frontend/SKILL.md"), "frontend/SKILL.md");
	assert.equal(await at("pi/skills/web/deep/frontend/SKILL.md"), "web/deep/frontend/SKILL.md");
	assert.equal(await at("pi/skills/loose.md"), "loose.md");
	assert.equal(await at("trigger-skills/frontend/SKILL.md", { skillsDir: "/host" }), "frontend/SKILL.md", "and never the host's own path");
	for (const odd of ["pi/skills/a b/SKILL.md", "pi/skills/<b>/SKILL.md", "pi/skills/x\u202ey/SKILL.md", `pi/skills/${Array.from({ length: 5 }, () => "d".repeat(50)).join("/")}/SKILL.md`]) assert.equal(await at(odd), "?", JSON.stringify(odd));
	// A record and a key are rebuilt by the same rule, so a forged one says no more than that.
	const facts = { skill: "fix", source: "repository", unreadable: { line: 3, fault: "id" } };
	assert.deepEqual(recordedSkillSteps({ ...facts, file: "frontend/SKILL.md" }), { skill: "fix", source: "repository", file: "frontend/SKILL.md", unreadable: { line: 3, fault: "id" } });
	for (const forged of ["/etc/passwd", "../x/SKILL.md", "a/../b.md", "a//b.md", "x.txt", "<b>.md", 4, null, `${"a".repeat(200)}.md`]) assert.equal(recordedSkillSteps({ ...facts, file: forged }).file, "?", JSON.stringify(forged));
	assert.equal(Object.hasOwn(recordedSkillSteps(facts), "file"), false);
});

// ---- the file pi loads, held to pi's own loader ----------------------------------------------------------------------

let loader;
let pi;
let importError;
try {
	loader = await import("../../image/runner/src/loader.mjs");
	pi = await import("@earendil-works/pi-coding-agent");
} catch (error) {
	importError = error;
}
if (!pi && process.env.PI_DISPATCH_REQUIRE_LOADER_TESTS === "1") throw new Error(`the loader comparison is REQUIRED here but pi could not be imported.\n${importError}`);
const skip = pi ? false : `pi not installed (node ${process.version}); CI runs these`;

/** A SKILL.md that declares one step named after itself, so a run's steps say which file they came from. */
const marked = (id, head = ["name: fix", "description: d"], list = ["steps:", `  - id: ${id}`, "    name: Step"]) => ["---", ...head, ...list, "---", "body", ""].join("\n");
const REPO = "job/pi/skills";
const INJECTED = "job/trigger-skills";
const OVER = "global/skills";
const over = { [`${OVER}/fix/SKILL.md`]: marked("overlay") };
const pkg = (name, files, manifest = { name }) => ({ [`global/packages/${name}/package.json`]: JSON.stringify(manifest), ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`global/packages/${name}/${path}`, text])) });

/** Each case: its files, links (`[path, target]`), packages in stage order, and the file its run's steps must come from. */
const LOADS = {
	"the repository's own, over every other tier": [{ [`${REPO}/fix/SKILL.md`]: marked("repo"), [`${INJECTED}/fix/SKILL.md`]: marked("injected"), ...over }, "repo"],
	"a repository file with no description gives way": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", ["name: fix"]), ...over }, "overlay"],
	"an empty description too": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", ["name: fix", "description: \"  \""]), ...over }, "overlay"],
	"an empty frontmatter too": [{ [`${REPO}/fix/SKILL.md`]: "---\n---\nsteps:\n  - id: repo\n    name: S\n---\n", ...over }, "overlay"],
	"a step's name that is not valid YAML": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", undefined, ["steps:", "  - id: repo", "    name: Fix: the bug"]), ...over }, "overlay"],
	"a step's name that starts with an at sign": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", undefined, ["steps:", "  - id: repo", "    name: @sam checks"]), ...over }, "overlay"],
	"a tab in the list": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", undefined, ["steps:", "\t- id: repo"]), ...over }, "overlay"],
	"a field given twice": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", undefined, ["steps:", "  - id: repo", "    name: A", "    name: B"]), ...over }, "overlay"],
	"steps given twice": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", ["name: fix", "description: d", "steps: []"]), ...over }, "overlay"],
	"a file that names another skill": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", ["name: repair", "description: d"]), ...over }, "overlay"],
	"another folder's file that names this one": [{ [`${REPO}/aaa/SKILL.md`]: marked("aaa"), [`${REPO}/fix/SKILL.md`]: marked("repo"), ...over }, "aaa"],
	"no name is the folder's": [{ [`${REPO}/fix/SKILL.md`]: marked("repo", ["description: d"]), ...over }, "repo"],
	"a first line of four dashes, whose steps are unreadable and still this file's": [{ [`${REPO}/fix/SKILL.md`]: marked("repo").replace(/^---/, "----"), ...over }, "repo"],
	"a closing line after a lone carriage return": [{ [`${REPO}/fix/SKILL.md`]: marked("repo").replace("\n---\nbody", "\r---\rbody\nsteps:\n  - id: body\n    name: Body\n---\n"), ...over }, "repo"],
	// Issue #1427: pi ends the frontmatter at the first line that starts with dashes and loads the file, so its steps count,
	// and those of the body, up to a later `---`, do not.
	...Object.fromEntries([["a trailing space", "--- "], ["a trailing tab", "---\t"], ["four dashes", "----"], ["words after the dashes", "--- end"]].flatMap(([said, close]) => [
		[`a closing line with ${said}`, [{ [`${REPO}/fix/SKILL.md`]: marked("repo").replace("\n---\nbody", `\n${close}\nbody\nsteps:\n  - id: body\n    name: Body\n---\n`), ...over }, "repo"]],
		[`a frontmatter closed by ${said} with no description`, [{ [`${REPO}/fix/SKILL.md`]: `---\nname: fix\n${close}\ndescription: d\nsteps:\n  - id: body\n    name: Body\n---\n`, ...over }, "overlay"]],
	])),
	"an injected skill that does not load": [{ [`${INJECTED}/fix/SKILL.md`]: marked("injected", ["name: fix"]), ...over }, "overlay"],
	"a nested skill": [{ [`${OVER}/group/deep/fix/SKILL.md`]: marked("deep", ["description: d"]) }, "deep"],
	"a loose file at the top": [{ [`${OVER}/loose.md`]: marked("loose") }, "loose"],
	"a skill inside a skill is not one": [{ [`${OVER}/outer/SKILL.md`]: marked("outer", ["name: outer", "description: d"]), [`${OVER}/outer/fix/SKILL.md`]: marked("inner") }, null],
	"dot folders and node_modules are passed over": [{ [`${OVER}/.hid/fix/SKILL.md`]: marked("hid"), [`${OVER}/node_modules/fix/SKILL.md`]: marked("mod") }, null],
	"a relative link to a folder": [{ "global/shared/fix/SKILL.md": marked("shared") }, "shared", { links: [[`${OVER}/fix`, "../shared/fix"]] }],
	"an absolute link to a folder": [{ "global/shared/fix/SKILL.md": marked("shared"), ...pkg("p-one", { "skills/fix/SKILL.md": marked("one") }) }, "one", { links: [[`${OVER}/fix`, (root) => join(root, "global/shared/fix")]], packages: ["p-one"] }],
	"an ignore file that names something else": [{ [`${OVER}/.gitignore`]: "*.log\n/dist/\n# fix\n", ...over }, "overlay"],
	"packages in stage order, one that does not load passed over": [{ ...pkg("p-one", { "skills/fix/SKILL.md": marked("one", ["name: fix"]) }), ...pkg("p-two", { "skills/fix/SKILL.md": marked("two") }) }, "two", { packages: ["p-one", "p-two"] }],
	"a package's listed folder and file": [{ ...pkg("p-one", { "skills/fix/SKILL.md": marked("one"), "more/named.md": marked("more", ["name: fix", "description: d"]) }, { name: "p-one", pi: { skills: ["./more/named.md", "./skills"] } }) }, "more", { packages: ["p-one"] }],
	"the overlay over a package": [{ ...over, ...pkg("p-one", { "skills/fix/SKILL.md": marked("one") }) }, "overlay", { packages: ["p-one"] }],
	"in no tier": [{ [`${OVER}/other/SKILL.md`]: marked("other", ["name: other", "description: d"]) }, null],
};

for (const [title, [files, want, { links = [], packages = [] } = {}]] of Object.entries(LOADS)) {
	test(`the steps are those of the file pi's own loader loads: ${title}`, { skip }, async () => {
		const root = write(tempDir("steps-loads-"), { "HARD_RULES.md": "## Operating rules\n", "job/x": "", "workspace/x": "", ...files });
		for (const [path, target] of links) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			symlinkSync(typeof target === "function" ? target(root) : target, join(root, path));
		}
		if (packages.length > 0) write(root, { "global/packages/packages.json": JSON.stringify({ stagedAt: "2026-12-01T00:00:00.000Z", packages: packages.map((name) => ({ name, version: "1.0.0", dir: name })) }) });
		const said = [];
		const got = await makeSkillSteps({ globalPiDir: join(root, "global"), log: (event) => said.push(event) })({ flow: "fix", progress: true, skillsDir: files[`${INJECTED}/fix/SKILL.md`] ? "/host" : undefined }, { jobDir: join(root, "job") }, REPORTS);
		// The job gets the folders somewhere else, as a container does, so a link to a path of this host dangles there.
		const inside = join(tempDir("steps-inside-"), "mounts");
		renameSync(root, inside);
		const at = (path) => join(inside, path);
		const loaded = await loader.buildLoadedResourceLoader({ cwd: at("workspace"), jobPiDir: at("job/pi"), triggerSkillsDir: at("job/trigger-skills"), globalPiDir: at("global"), guardrailsPath: at("HARD_RULES.md"), outboxMount: at("none"), portfolioPath: at("none"), artifactsMount: at("none"), packagePaths: packages.map((name) => at(`global/packages/${name}`)), settingsManager: pi.SettingsManager.inMemory({}), log: () => {} });
		const skill = loaded.getSkills().skills.find((s) => s.name === "fix");
		// The step's id where the steps read; where they do not, the id is still in the text, and the file is the same one.
		const idIn = (bytes) => /id: (\w+)/.exec(bytes.toString("utf8"))[1];
		const bytes = skill ? readFileSync(skill.filePath) : null;
		assert.equal(bytes === null ? null : parseSkillSteps(bytes).steps?.[0].id ?? idIn(bytes), want, "what pi loads");
		if (got?.unreadable) assert.deepEqual([got.source, got.unreadable], ["repository", parseSkillSteps(bytes).unreadable]);
		else assert.equal(got?.steps?.[0].id ?? null, want, "what the worker read");
		// The file said is the one pi loaded: its path in the job, under its tier's folder.
		if (got) {
			const base = { repository: at("job/pi/skills"), trigger: at("job/trigger-skills"), overlay: at("global/skills"), package: at(`global/packages/${got.package}`) }[got.source];
			const said = got.file ?? (got.source === "package" ? "skills/fix/SKILL.md" : "fix/SKILL.md");
			assert.equal(readFileSync(join(base, said), "utf8"), bytes.toString("utf8"), "where it says it was read");
		}
		assert.deepEqual(said.filter((event) => event === "skill_steps_not_known"), []);
	});
}

test("over every file a small alphabet makes, a lone carriage return in it, the gate says yes and the parser has steps only for what pi's own reader takes for frontmatter (#1427)", { skip }, async () => {
	const { parseFrontmatter } = await import(new URL("../../node_modules/@earendil-works/pi-coding-agent/dist/utils/frontmatter.js", import.meta.url));
	const LINES = ["---", "----", "ai-trigger: allow", "name: x", "steps:\n  - id: a\n    name: A"];
	const ENDS = ["\n", "\r", "\r\n"];
	let files = 0;
	let yes = 0;
	let listed = 0;
	const check = (text) => {
		files += 1;
		const bytes = Buffer.from(text);
		let matter = null; // null: not valid YAML, so pi drops the file
		try {
			matter = parseFrontmatter(text).frontmatter;
		} catch {}
		const opened = aiTriggerAllows(bytes);
		const steps = parseSkillSteps(bytes);
		if (opened) yes += 1;
		if (steps.steps) listed += 1;
		if (matter === null) return;
		if (opened && matter["ai-trigger"] !== "allow") assert.fail(`the gate reads past pi's frontmatter: ${JSON.stringify(text)}`);
		if (steps.none !== true && matter.steps === undefined) assert.fail(`steps that are not in pi's frontmatter: ${JSON.stringify(text)}`);
		if (steps.none === true && matter.steps !== undefined) assert.fail(`steps of pi's frontmatter passed over: ${JSON.stringify(text)}`);
	};
	const grow = (text, left) => {
		for (const line of LINES) {
			check(text + line);
			if (left > 1) for (const end of ENDS) grow(text + line + end, left - 1);
		}
	};
	// What can open one, and four lines after it: a key, the end, the body's own words and a later `---`.
	for (const first of ["---", "----"]) for (const end of ENDS) grow(first + end, 4);
	assert.deepEqual([files > 100_000, yes > 500, listed > 500], [true, true, true], `${files} files, ${yes} opened, ${listed} with steps`);
});

test("where pi's answer cannot be told from here there is none: an ignore file that may name the skill, a package by pattern before the one that holds it, a file that does not open", async () => {
	const run = async (files, { packages = [], fs = nodeFs } = {}) => {
		const root = write(tempDir("steps-unknown-"), { "job/x": "", ...files, ...(packages.length ? { "global/packages/packages.json": JSON.stringify({ stagedAt: "2026-12-01T00:00:00.000Z", packages: packages.map((name) => ({ name, version: "1.0.0", dir: name })) }) } : {}) });
		const said = [];
		return [await makeSkillSteps({ globalPiDir: join(root, "global"), log: (event, fields) => said.push(fields.reason), fs })({ flow: "fix", progress: true }, { jobDir: join(root, "job") }, REPORTS), said];
	};
	for (const pattern of ["fix", "FIX/", "f*", "SKILL.md", "/skills/**", "[f]ix"]) assert.deepEqual(await run({ [`${OVER}/.ignore`]: `${pattern}\n`, ...over }), [null, ["ignore-file"]], pattern);
	assert.deepEqual(await run({ ...pkg("p-one", { "skills/fix/SKILL.md": marked("one") }, { name: "p-one", pi: { skills: ["./skills/*"] } }), ...pkg("p-two", { "skills/fix/SKILL.md": marked("two") }) }, { packages: ["p-one", "p-two"] }), [null, ["patterns"]]);
	const shut = { ...nodeFs, readFileSync: (path, ...rest) => { if (String(path).includes("/aaa/")) throw Object.assign(new Error("no"), { code: "EACCES" }); return nodeFs.readFileSync(path, ...rest); } };
	assert.deepEqual(await run({ [`${OVER}/aaa/SKILL.md`]: marked("aaa"), ...over }, { fs: shut }), [null, ["file"]], "it may be the one named fix");
});

test("a skill pi drops for its broken frontmatter, with no other to take its place, still names the line; one with steps that read has none to report", async () => {
	const at = async (text) => makeSkillSteps()({ flow: "fix", progress: true }, { jobDir: write(tempDir("steps-broken-"), { "pi/skills/fix/SKILL.md": text }) }, REPORTS);
	assert.deepEqual(await at(marked("a", undefined, ["steps:", "  - id: a", "    name: Fix: the bug"])), { skill: "fix", source: "repository", unreadable: { line: 6, fault: "value" } });
	assert.equal(await at(marked("a", ["name: fix"])), null, "the job loads no such skill, so nothing reports these");
});

test("what is mirrored of pi is pinned by its file, and read with pi's own YAML reader", () => {
	// A red hash is the prompt to read pi's new file and re-check `loadedSkillName` and `skillFilesUnder` against it.
	const dist = fileURLToPath(new URL("../../node_modules/@earendil-works/pi-coding-agent/", import.meta.url));
	for (const [file, sha256] of Object.entries({ "core/skills.js": "42f923888261e538f255f7205d570553054dee0d8fecba6a25b666cf4b5c1e2c", "utils/frontmatter.js": "3e1a0e99ecc419748d87202a342dd315160764cf8588551cefcf780208165da5" })) assert.equal(createHash("sha256").update(readFileSync(join(dist, "dist", file))).digest("hex"), sha256, file);
	const pinned = (path) => JSON.parse(readFileSync(path, "utf8")).dependencies.yaml;
	assert.equal(pinned(new URL("../package.json", import.meta.url)), pinned(join(dist, "package.json")));
	assert.equal(loadedSkillName(Buffer.from("---\ndescription: !odd d\n---\n"), "/s/fix/SKILL.md"), "fix", "a tag it does not know is a warning, as in pi");
});

// ---- one contract, two sides -------------------------------------------------------------------------------------------

test("the runner reads exactly what the worker writes, and holds its bounds at the worker's", () => {
	assert.deepEqual([runner.STEPS_MAX, runner.STEP_NAME_MAX, runner.STEP_ID_RE.source, runner.SKILL_NAME_RE.source], [STEPS_MAX, STEP_NAME_MAX, STEP_ID_RE.source, SKILL_NAME_RE.source]);
	assert.ok(runner.PROGRESS_STEPS_PATH.endsWith(`/${PROGRESS_STEPS_FILE}`));
	const full = { skill: "f".repeat(64), steps: Array.from({ length: STEPS_MAX }, (_, i) => ({ id: `${"s".repeat(30)}${i + 10}`, name: "\u{1F9EA}".repeat(STEP_NAME_MAX), uses: "u".repeat(64) })) };
	assert.deepEqual(runner.parseProgressSteps(progressStepsDocument(full)), full);
	assert.equal(SMOKE_DOCUMENT, progressStepsDocument(SMOKE_DECLARED), "what verify-image.sh hands the baked runner is what a worker writes");
});

test("the run record rebuilds the steps field by field: the bounds hold, and nothing a file or a forged transcript adds gets in", () => {
	const at = { skill: "fix", source: "repository", commit: "a".repeat(40) };
	const steps = stepsOf("read", "change", "check");
	const good = { ...at, steps, reported: true, reached: [0, 2], last: 2 };
	assert.deepEqual(recordedSkillSteps(good), good);
	assert.deepEqual(recordedSkillSteps({ ...good, reached: [2, 0, 2, 9, -1, "1", 1.5], last: 9, extra: "x" }), { ...at, steps, reported: true, reached: [0, 2] });
	assert.deepEqual(recordedSkillSteps({ ...good, reached: undefined, last: undefined }), { ...at, steps, reported: true }, "no reader ran");
	assert.deepEqual(recordedSkillSteps({ ...good, reported: false, why: "because" }), { ...at, steps, reported: false });
	assert.deepEqual(recordedSkillSteps({ ...good, commit: "HEAD", package: "p" }), { skill: "fix", source: "repository", steps, reported: true, reached: [0, 2], last: 2 });
	assert.deepEqual(recordedSkillSteps({ skill: "fix", source: "package", package: "@a/b", commit: "a".repeat(40), unreadable: { line: 3, fault: "id", text: "x" }, why: "image" }), { skill: "fix", source: "package", package: "@a/b", unreadable: { line: 3, fault: "id" } });
	assert.deepEqual(recordedSkillSteps({ ...at, unreadable: { line: 3, fault: "id" }, why: "progress-off" }), { ...at, unreadable: { line: 3, fault: "id" }, why: "progress-off" });
	for (const bad of [null, [], {}, { ...good, skill: "../x" }, { ...good, source: "other" }, { ...good, steps: [] }, { ...good, steps: [...steps, steps[0]] }, { ...good, steps: [{ id: "a", name: "x\u202ey" }] }, { ...good, steps: [{ id: "a", name: "x", uses: "../y" }] }, { ...at, unreadable: { line: 1, fault: "toString" } }]) assert.equal(recordedSkillSteps(bad), null, JSON.stringify(bad));
	const record = (result) => buildRecord({ job: { id: "gh-1", name: "github", data: { kind: "github", repo: "a/b", flow: "fix" }, attemptsMade: 0 }, result: { outcome: "completed", ...result } });
	assert.deepEqual(record({ skillSteps: good }).skillSteps, good);
	assert.equal(Object.keys(record({ skillSteps: good })).at(-2), "skillSteps", "the last key before v");
	assert.equal(JSON.stringify(record({ skillSteps: { junk: true } })), JSON.stringify(record({})), "a record of a run without steps is what it was");
});

// ---- what a file may cost ----------------------------------------------------------------------------------------------

const keys = (n) => front("name: fix", "description: d", ...Array.from({ length: n }, (_, i) => `k${i}: v`));

test("one file is read in its own time and a walk in one sum, whatever is done with the text, and what did not fit is said to be a busy machine's", () => {
	for (const [what, text] of Object.entries(SLOW)) {
		const from = performance.now();
		const file = skillFileOf("fix/SKILL.md", Buffer.from(text), { look: parseSkillSteps });
		assert.ok(performance.now() - from < 4 * READ_FILE_MS, `${what}: ${performance.now() - from} ms`);
		assert.equal(file.busy === true || file.bytes !== null, true, what);
	}
	assert.deepEqual(skillFileOf("fix/SKILL.md", Buffer.from(SLOW["- ? "])), { path: "fix/SKILL.md", bytes: null, name: null, busy: true });
	// Whatever a reader makes of the text has the same time: a loop that never ends is ended.
	const loop = performance.now();
	assert.equal(skillFileOf("fix/SKILL.md", Buffer.from(skillMd("a")), { look: () => { for (;;); } }).busy, true);
	assert.ok(performance.now() - loop < 4 * READ_FILE_MS);
	// The time of a walk is one sum: once it is gone nothing more is read. A fault of the reader's own is its own.
	const within = readingTime({ walkMs: 30 });
	assert.equal(within(() => { for (;;); }), null);
	assert.equal(within(() => assert.fail("begun")), null);
	// The timer that ended it may be ahead of the clock that counts it, and what that leaves over begins no file. A file that had its own
	// time alone leaves the walk the rest.
	const behind = (walkMs) => { const at = [0, 29.9, 29.9, 29.9]; return readingTime({ fileMs: 30, walkMs, now: () => at.shift() }); };
	for (const [walkMs, next] of [[30, null], [60, { value: 4 }]]) {
		const late = behind(walkMs);
		assert.equal(late(() => { for (;;); }), null);
		assert.deepEqual(late(() => 4), next, `${walkMs} ms`);
	}
	assert.deepEqual(readingTime()(() => 4), { value: 4 });
	assert.throws(() => readingTime()(() => { throw new TypeError("mine"); }), TypeError);
	// Past its length or its entries the frontmatter is not handed to YAML at all, and that is the file's: no word of the machine.
	for (const text of [keys(90_000), front(`description: ${"x".repeat(70_000)}`), `---x{${"k: v,".repeat(90_000)}}\n---\n`]) {
		const from = performance.now();
		assert.deepEqual(skillFileOf("fix/SKILL.md", Buffer.from(text)), { path: "fix/SKILL.md", bytes: null, name: null });
		assert.ok(performance.now() - from < READ_FILE_MS);
	}
	assert.equal(loadedSkillName(Buffer.from("no frontmatter"), "/s/fix/SKILL.md"), null);
	assert.equal(loadedSkillName(Buffer.from(keys(300)), "/s/fix/SKILL.md"), "fix");
});

test("128 of the slowest files keep neither a run's read nor the event loop, and the run says the machine was busy", async () => {
	for (const [what, text] of Object.entries(SLOW)) {
		const files = Object.fromEntries(Array.from({ length: 128 }, (_, i) => [`pi/skills/a${i}/SKILL.md`, text]));
		const jobDir = write(tempDir("steps-slow-"), { ...files, "pi/skills/fix/SKILL.md": skillMd("read") });
		const job = await held(() => makeSkillSteps()({ flow: "fix", progress: true }, { jobDir }, REPORTS));
		assert.ok(job.longest < 3 * READ_FILE_MS, `${what}: the event loop stood still for ${job.longest} ms`);
		assert.ok(job.ms < 4 * READ_WALK_MS, `${what}: ${job.ms} ms in all`);
		// The flow's own file is there and was not reached, or it was read: never another answer, and never that the file is at fault.
		assert.deepEqual(job.value, job.value.unreadable ? { skill: "fix", source: "repository", unreadable: { fault: "busy" } } : { skill: "fix", source: "repository", steps: stepsOf("read"), reported: true }, what);
	}
});

test("a run whose steps the machine had no time for says so and not that its file is at fault: in the log, in the record where the flow's own file is there, and nowhere that it is", async () => {
	const slow = { "pi/skills/a/SKILL.md": SLOW["- ? "] };
	const run = async (files, job = {}) => {
		const said = [];
		const facts = await makeSkillSteps({ log: (event, fields) => said.push([event, fields]) })({ flow: "fix", progress: true, ...job }, { jobDir: write(tempDir("steps-busy-"), files), sha: "a".repeat(40) }, REPORTS);
		return [facts, said];
	};
	const facts = { skill: "fix", source: "repository", commit: "a".repeat(40), unreadable: { fault: "busy" } };
	assert.deepEqual(await run({ ...slow, "pi/skills/fix/SKILL.md": skillMd("read") }), [facts, [["skill_steps_unreadable", { flow: "fix", source: "repository", line: null, fault: "busy" }]]]);
	assert.deepEqual(await run(slow), [null, [["skill_steps_not_known", { flow: "fix", source: "repository", reason: "busy" }]]]);
	assert.deepEqual(recordedSkillSteps(facts), facts, "and the record keeps the word");
	assert.equal(STEP_FAULTS.busy, "the machine was too busy to read them");
	// Past a bound it is the file's: the log's other word.
	assert.deepEqual(await run({ "pi/skills/a/SKILL.md": keys(90_000), "pi/skills/fix/SKILL.md": skillMd("read") }), [null, [["skill_steps_not_known", { flow: "fix", source: "repository", reason: "frontmatter" }]]]);
});
