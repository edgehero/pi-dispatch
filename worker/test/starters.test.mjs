import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { tempDir } from "./helpers/temp-dir.mjs";
import { BUILTIN_STARTERS_DIR, DESK_EVERY_MAX, DESK_EVERY_MIN, STARTER_LEDGER_FILE, STARTER_LIMITS, STARTER_RESIDENT_FIELDS, STARTER_TRIGGER_RUN_FIELDS, builtinStarters, deskCommandProblem, deskNameOf, fillPlaceholders, isDeskCommand, caseTwinsOf, readAppliedStarters, readStarterFolder, resolveStarter, starterFilesDigestOf, starterFromFiles, starterTextOf, validateStarter } from "../src/starter-format.mjs";
const { cpSync, mkdirSync, writeFileSync } = fs;
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";

const NINE = ["dev-light", "dev-team", "docs", "founder-weekly", "maintenance", "marketing", "research", "sales", "support"];
const ROLES = { strong: "anthropic/claude-sonnet-5-5", cheap: "openrouter/qwen/qwen3-coder" };
const MODEL_ROLES = { default: { strong: { model: ROLES.strong }, cheap: { model: ROLES.cheap }, explorer: { model: ROLES.cheap } } };
const IMAGE = `ghcr.io/edgehero/pi-job@sha256:${"e".repeat(64)}`;
const builtins = builtinStarters();

/** The document a starter becomes for these answers, with the fields the console's apply fills in for a desk. */
function applied(doc, answers) {
	const r = resolveStarter(doc, { skillsDir: `/srv/deploy/starters/${doc.name}/skills`, project: doc.name, roleModels: ROLES, include: doc.parts.map((p) => p.key), ...answers });
	const residents = Object.fromEntries(Object.entries(r.residents).map(([name, e]) => [name, { ...e, image: IMAGE, folder: `/srv/deploy.residents/${name}`, worker: "mini1", venue: "local", egress: ["api.anthropic.com", "openrouter.ai"] }]));
	// Version 17 but for a starter that measures (issue #1626): a schedule that waits for its target needs the version that reads one.
	const file = { modelRoles: MODEL_ROLES, triggers: r.triggers, residents, ...(Object.keys(r.sources).length > 0 ? { watchSources: r.sources } : {}) };
	return { r, doc: { version: Math.max(17, triggersFileVersionFor(file)), ...file } };
}

test("the nine built-in starters ship, each valid against the format and holding every flow and desk skill it names (#1193)", () => {
	assert.deepEqual(builtins.map((s) => s.name), NINE);
	for (const s of builtins) assert.equal(s.refused, undefined, `${s.name}: ${s.refused}`);
});

test("each starter resolves, for a repository with a clone and for a folder alone, into a file the loader takes, with ids no other starter uses (#1193)", () => {
	const ids = new Set();
	for (const { name, doc } of builtins) {
		for (const answers of [{ forge: "github", repo: "acme/web", folder: "/srv/web" }, { folder: "/srv/notes" }, { forge: "gitlab", repo: "acme/web" }]) {
			const { r, doc: file } = applied(doc, answers);
			const parsed = parseTriggersDocument(JSON.stringify(file), "/t.json");
			assert.equal(parsed.triggers.length, r.triggers.length, `${name} ${JSON.stringify(answers)}`);
			assert.ok(triggersFileVersionFor(file) <= (file.triggers.some((t) => t.run.onlyWhenOff) ? 26 : Object.keys(r.sources).length > 0 ? 24 : 17), name);
			for (const t of r.triggers) assert.equal(t.starter, name, "every entry carries its starter, which its Undo finds it by");
			for (const t of r.triggers.filter((t) => t.on.type === "cron")) {
				assert.ok(t.on.id.startsWith(`${name}_`), t.on.id);
				ids.add(t.on.id);
			}
			for (const [desk, e] of Object.entries(r.residents)) {
				assert.ok(desk.startsWith(`${name}-`));
				assert.equal(e.starter, name);
				assert.equal(e.project, name);
			}
			for (const left of r.leftOut) assert.ok(typeof left.why === "string" && left.why.length > 0);
		}
	}
	assert.ok(ids.size >= 15, "the cron ids of all nine together");
});

test("each starter's money: a typical day within its cap, each run's cap and each desk's hold within it, and a model always a role (#1193)", () => {
	for (const { name, doc } of builtins) {
		const cap = Number(doc.cap.dayUsd);
		assert.ok(Number(doc.typicalDayUsd) <= cap && cap <= 30, name);
		for (const part of doc.parts) {
			assert.ok(Number(part.trigger.run.maxCostUsd) <= Math.min(cap, 3), `${name}.${part.key}`);
			assert.match(part.trigger.run.model, /^role:(strong|cheap|explorer)$/);
			for (const key of Object.keys(part.trigger.run)) assert.ok(STARTER_TRIGGER_RUN_FIELDS.includes(key), `${name}.${part.key}: ${key}`);
		}
		for (const desk of Object.values(doc.residents ?? {})) {
			assert.ok(Number(desk.entry.dayHoldUsd) <= 0.5, name);
			for (const key of Object.keys(desk.entry)) assert.ok(STARTER_RESIDENT_FIELDS.includes(key), `${name}: ${key}`);
		}
	}
});

test("each starter's words: a README with its cost, its parts and a what to connect table, skills named as their folders, no dash, no token shape (#1193)", () => {
	for (const { name, files } of builtins) {
		const readme = files.find((f) => f.path === "README.md")?.text ?? "";
		for (const heading of ["## What it does", "## A typical day", "## What it needs from you", "## What it sets up", "## Its desk", "## What to connect", "## Undoing it"]) assert.ok(readme.includes(heading), `${name}: ${heading}`);
		assert.match(readme, /## What to connect\n\n[^\n]+\n[^\n]+\n[^\n]+\n\n\| Tool \| What it adds \| How \|/);
		for (const f of files) {
			assert.doesNotMatch(f.text, /[\u2013\u2014]/, `${name}/${f.path}`);
			assert.doesNotMatch(f.text, /pdc_|ghp_|sk-[A-Za-z0-9]{8}/, `${name}/${f.path}`);
			const skill = /^(skills|desk)\/([^/]+)\/SKILL\.md$/.exec(f.path);
			if (skill) {
				assert.match(f.text, new RegExp(`^---\\nname: ${skill[2]}\\ndescription: .{20,300}\\n---\\n`), `${name}/${f.path}`);
				assert.ok(f.text.length < 6000, `${name}/${f.path} stays short`);
			}
		}
	}
});

// The words test above reads a frontmatter by its lines, and passed while pi dropped three of these skills: a colon and a space in a plain
// YAML value is a second key. So the loader a job uses is asked, and a skill it leaves out is named with its reason.
test("every skill we ship, of a starter, a desk, an example or the console, is loaded by pi's own loader under its own name (#1778)", () => {
	const roots = builtins.flatMap(({ name }) => ["skills", "desk"].map((kind) => join(BUILTIN_STARTERS_DIR, name, kind)));
	const examples = new URL("../../examples/", import.meta.url).pathname;
	// The console's own skill ships in the admin package.
	roots.push(new URL("../../admin/skills/", import.meta.url).pathname, join(examples, ".pi", "skills"), ...fs.readdirSync(examples).map((name) => join(examples, name, ".pi", "skills")));
	const present = roots.filter((dir) => fs.existsSync(dir));
	const shipped = [], loaded = [];
	for (const dir of present) {
		shipped.push(...fs.readdirSync(dir).filter((name) => fs.existsSync(join(dir, name, "SKILL.md"))).map((name) => join(dir, name)));
		const got = loadSkillsFromDir({ dir, source: "test" });
		assert.deepEqual(got.diagnostics.map((d) => `${d.path}: ${d.message}`), []);
		loaded.push(...got.skills.map((skill) => join(dir, skill.name)));
	}
	assert.deepEqual(loaded.sort(), shipped.sort());
	assert.ok(shipped.length >= 47, `${shipped.length} skills found: a folder moved, and this looked past it`);
});

const minimal = (over = {}) => ({
	version: 1, name: "tiny", label: "Tiny", summary: "One label.", typicalDayUsd: "1", cap: { dayUsd: "2" }, roles: ["cheap"], where: ["repo"],
	parts: [{ key: "fix", where: "repo", trigger: { on: { type: "label", any: ["pi:fix"] }, run: { kind: "{{forge}}", flow: "fix", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "1" } } }],
	...over,
});
const withRun = (run) => minimal({ parts: [{ ...minimal().parts[0], trigger: { ...minimal().parts[0].trigger, run: { ...minimal().parts[0].trigger.run, ...run } } }] });

test("a starter carries instructions, roles and caps, never authority: a command, a merge, a secret, MCP, an image, a model or another skills folder is refused (#1193)", () => {
	assert.equal(validateStarter(minimal()).name, "tiny");
	for (const [run, why] of [[{ command: "rm -rf /" }, /run.command is not a field/], [{ mayMerge: true }, /run.mayMerge is not a field/], [{ github: true }, /run.github is not a field/], [{ secrets: { A: "op://x" } }, /run.secrets is not a field/], [{ mcp: ["x"] }, /run.mcp is not a field/], [{ image: "evil:latest" }, /run.image is not a field/], [{ privateEndpoints: ["nas"] }, /not a field/], [{ model: "anthropic/claude-opus-5-5" }, /a model is a role/], [{ skillsDir: "/etc" }, /run.skillsDir is \{\{skillsDir\}\}/], [{ flow: "../x" }, /run.flow names one of its skills/], [{ maxCostUsd: 5 }, /dollars as a string/]]) {
		assert.throws(() => validateStarter(withRun(run)), why, JSON.stringify(run));
	}
	assert.throws(() => validateStarter(minimal({ extra: 1 })), /unknown field extra/);
	assert.throws(() => validateStarter(minimal({ typicalDayUsd: "3" })), /costs more than the cap/);
	assert.throws(() => validateStarter(withRun({ task: "{{secret}}" })), /unknown placeholder/);
	assert.throws(() => validateStarter(withRun({ task: "a {{ b" })), /stray/);
	const cronPart = { key: "night", where: "folder", trigger: { on: { type: "cron", pattern: "0 3 * * *" }, run: { kind: "local", folder: "{{folder}}", flow: "fix", task: "A night pass.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "1" } } };
	assert.equal(validateStarter(minimal({ parts: [cronPart] })).parts[0].key, "night");
	assert.throws(() => validateStarter(minimal({ parts: [{ ...cronPart, trigger: { ...cronPart.trigger, on: { ...cronPart.trigger.on, id: "mine" } } }] })), /leaves on.id out/);
	assert.throws(() => validateStarter(minimal({ parts: [{ ...cronPart, trigger: { ...cronPart.trigger, run: { ...cronPart.trigger.run, task: undefined } } }] })), /says its task in run.task/);
	assert.throws(() => validateStarter(minimal({ parts: [{ ...cronPart, trigger: { ...cronPart.trigger, run: { ...cronPart.trigger.run, folder: "/srv/other" } } }] })), /runs on the folder/);
	const repoCron = { key: "weekly", where: "repo", forges: ["github"], trigger: { on: { type: "cron", pattern: "0 6 * * 1" }, run: { kind: "{{forge}}", repository: "{{repo}}", flow: "fix", task: "Weekly.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "1" } } };
	assert.equal(validateStarter(minimal({ parts: [repoCron] })).parts[0].key, "weekly");
	for (const bad of [{ ...repoCron, forges: ["gitlab"] }, { ...repoCron, forges: undefined }, { ...repoCron, trigger: { ...repoCron.trigger, run: { ...repoCron.trigger.run, repository: "evil/repo" } } }, { ...repoCron, trigger: { ...repoCron.trigger, run: { ...repoCron.trigger.run, github: true } } }]) assert.throws(() => validateStarter(minimal({ parts: [bad] })), /a schedule runs on the folder|forges|names that forge|run.github is not a field/, JSON.stringify(bad.forges));
	assert.throws(() => validateStarter(withRun({ repository: "{{repo}}" })), /run.repository is a schedule's/);
	const pr = { ...minimal().parts[0], trigger: { ...minimal().parts[0].trigger, on: { type: "pull_request", action: ["opened"] } } };
	assert.throws(() => validateStarter(minimal({ parts: [pr] })), /names that forge alone/);
	assert.equal(validateStarter(minimal({ parts: [{ ...pr, forges: ["github"] }] })).parts[0].forges[0], "github");
});

test("what a starter measures is a repository's and nothing more: never a probe, another repository or a schedule's wait for a target it does not have (#1626)", () => {
	const HEALTH = { where: "repo", forges: ["github", "gitlab"], intervalMinutes: 60, closeAfter: "6h", targets: [{ id: "main-green", measure: "ci-red-hours", repo: "{{forge}}:{{repo}}", max: 24 }] };
	const cron = (onlyWhenOff) => ({ key: "weekly", where: "repo", forges: ["github"], trigger: { on: { type: "cron", pattern: "0 6 * * 1" }, run: { kind: "{{forge}}", repository: "{{repo}}", flow: "fix", task: "Weekly.", skillsDir: "{{skillsDir}}", model: "role:cheap", maxCostUsd: "1", ...(onlyWhenOff ? { onlyWhenOff } : {}) } } });
	const withHealth = (over = {}, more = {}) => minimal({ parts: [cron({ target: "main-green" })], health: { ...HEALTH, ...over }, ...more });
	const target = (over) => ({ targets: [{ ...HEALTH.targets[0], ...over }] });
	assert.equal(validateStarter(withHealth()).health.targets.length, 1);
	for (const [doc, why] of [
		[withHealth({ route: "x" }), /health is \{ where, forges, intervalMinutes, closeAfter, targets \}/],
		[withHealth({ where: "folder" }), /where is repo/],
		[withHealth({ forges: ["azure"] }), /forges are github, gitlab, forgejo/],
		[withHealth({ targets: [{ id: "main-green", measure: "probe", probe: "db", max: 1 }] }), /a target measures ci-red-hours, open-items, oldest-open-days/],
		[withHealth(target({ repo: "github:evil/repo" })), /a target's repo is/],
		[withHealth(target({ id: "{{repo}}" })), /names no placeholder but its repo/],
		[withHealth(target({ min: 1 })), /exactly one of max and min/],
		[withHealth({ intervalMinutes: 1 }), /intervalMinutes must be a whole number from 15/],
		[withHealth({ closeAfter: "soon" }), /health: /],
		[minimal({ parts: [cron({ target: "main-green" })] }), /one of the starter's own health targets/],
		[minimal({ parts: [cron({ target: "other" })], health: HEALTH }), /one of the starter's own health targets/],
		[minimal({ parts: [cron({ source: "someone-else", target: "main-green" })], health: HEALTH }), /is \{ target \}/],
		[{ ...withRun({ onlyWhenOff: { target: "main-green" } }), health: HEALTH }, /run.onlyWhenOff is a schedule's/],
		[minimal({ parts: [{ ...minimal().parts[0], key: "health" }] }), /a part is not named health/],
	]) assert.throws(() => validateStarter(doc), why, String(why));
	const answers = { skillsDir: "/s", project: "web", roleModels: ROLES };
	const doc = withHealth();
	const on = resolveStarter(doc, { ...answers, forge: "github", repo: "acme/web" });
	assert.deepEqual([on.partKeys, Object.keys(on.sources), on.triggers[0].run.onlyWhenOff, on.everyDay], [["weekly", "health"], ["tiny-health"], { source: "tiny-health", target: "main-green" }, []]);
	for (const [over, why] of [[{ project: null }, /no projects file/], [{ leaveOut: ["health"] }, /you left it out/], [{ repo: "group/sub/web" }, /owner\/name/]]) {
		const off = resolveStarter(doc, { ...answers, forge: "github", repo: "acme/web", ...over });
		assert.deepEqual([off.partKeys, off.sources, off.triggers[0].run.onlyWhenOff, off.everyDay], [["weekly"], {}, undefined, ["weekly"]]);
		assert.match(off.leftOut.find((l) => l.key === "health").why, why);
	}
	assert.match(resolveStarter(doc, { ...answers, forge: "forgejo", repo: "acme/web" }).leftOut.find((l) => l.key === "health").why, /github, gitlab only/);
	assert.equal(resolveStarter(doc, { ...answers, forge: "gitlab", repo: "acme/web" }).sources["tiny-health"].health.targets[0].repo, "gitlab:acme/web");
	assert.equal(doc.parts[0].trigger.run.onlyWhenOff.source, undefined, "the starter's own copy is not written to");
});

test("a starter's desk is a desk: its command is /desk, its models roles, its hold within the cap, and it reads only its own schedules, repository and folder (#1193)", () => {
	const deskOf = (entry) => minimal({ residents: { board: { where: "repo", entry: { purpose: "p", command: "/desk board", models: ["role:cheap"], dayHoldUsd: "0.2", ...entry } } } });
	assert.equal(validateStarter(deskOf({ reads: { repos: ["{{forge}}:{{repo}}"] } })).residents.board.where, "repo");
	assert.throws(() => validateStarter(deskOf({ command: "/fleet-chat" })), /a desk's command is \/desk <skill>/);
	assert.throws(() => validateStarter(deskOf({ command: "/desk board every=5" })), /resident board: a desk's every is 10 to 1440 minutes, and every=5 is outside it/);
	assert.equal(validateStarter(deskOf({ command: "/desk board every=10" })).residents.board.entry.command, "/desk board every=10");
	assert.throws(() => validateStarter(deskOf({ models: ["openai/gpt-5.5"] })), /a model is a role/);
	assert.throws(() => validateStarter(deskOf({ dayHoldUsd: "5" })), /within the cap/);
	for (const field of ["image", "egress", "secrets", "folder", "worker", "venue", "console", "forge", "exchange", "privateEndpoints", "starter", "project"]) assert.throws(() => validateStarter(deskOf({ [field]: "x" })), /is not a field a starter may set/, field);
	assert.throws(() => validateStarter(deskOf({ reads: { folders: ["/etc"] } })), /reads.folders is \{\{folder\}\}/);
	assert.throws(() => validateStarter(deskOf({ reads: { repos: ["github:evil/repo"] } })), /reads.repos is/);
	assert.throws(() => validateStarter(deskOf({ reads: { triggers: ["someone-else.cron"] } })), /its own schedules/);
	assert.throws(() => validateStarter(minimal({ name: "a-very-long-starter-name", residents: { board: deskOf({}).residents.board } })), /must be a resident's name/);
	assert.equal(deskNameOf("dev-team", "triage"), "dev-team-triage");
});

test("resolving: what is left out says why, an optional part waits to be chosen, explorer takes cheap, a desk's reads follow what is set up (#1193)", () => {
	const doc = builtins.find((s) => s.name === "dev-team").doc;
	const answers = { skillsDir: "/s", roleModels: { strong: "a/strong", cheap: "a/cheap" } };
	const folderOnly = resolveStarter(doc, { ...answers, folder: "/srv/web" });
	assert.deepEqual(folderOnly.triggers.map((t) => t.on.id), ["dev-team_tidy"], "learn-rules runs on the repository; the forge parts need a forge");
	assert.match(folderOnly.leftOut.find((l) => l.key === "fix").why, /no forge was chosen/);
	assert.match(folderOnly.leftOut.find((l) => l.key === "learn-rules").why, /runs on a repository, and none was named/);
	const onRepo = resolveStarter(doc, { ...answers, forge: "github", repo: "acme/web" }).triggers.find((t) => t.on.id === "dev-team_learn-rules");
	assert.deepEqual([onRepo.run.kind, onRepo.run.repository, onRepo.run.folder], ["github", "acme/web", undefined], "a schedule on the GitHub repository needs no clone (#834)");
	assert.match(resolveStarter(doc, { ...answers, forge: "gitlab", repo: "acme/web" }).leftOut.find((l) => l.key === "learn-rules").why, /works on github only/);
	assert.match(folderOnly.leftOut.find((l) => l.key === "triage").why, /follows a repository/);
	const repoOnly = resolveStarter(doc, { ...answers, forge: "github", repo: "acme/web" });
	assert.match(repoOnly.leftOut.find((l) => l.key === "tidy").why, /needs a folder on this computer/);
	assert.deepEqual(repoOnly.residents["dev-team-triage"].reads, { repos: ["github:acme/web"], triggers: ["dev-team_learn-rules"] }, "it reads the schedules that were set up, by their ids");
	assert.deepEqual(repoOnly.residents["dev-team-triage"].models, ["a/cheap"]);
	const left = resolveStarter(doc, { ...answers, forge: "github", repo: "acme/web", folder: "/srv/web", leaveOut: ["comment", "triage"] });
	assert.equal(left.triggers.some((t) => t.on.type === "comment"), false);
	assert.deepEqual(Object.keys(left.residents), []);
	const docsDoc = builtins.find((s) => s.name === "docs").doc;
	assert.match(resolveStarter(docsDoc, { ...answers, forge: "github", repo: "a/b", folder: "/f" }).leftOut.find((l) => l.key === "docs-impact").why, /optional/);
	assert.equal(resolveStarter(docsDoc, { ...answers, forge: "github", repo: "a/b", folder: "/f", include: ["docs-impact"] }).triggers.length, 3);
	const marketing = builtins.find((s) => s.name === "marketing").doc;
	assert.equal(resolveStarter(marketing, { ...answers, folder: "/f", roleModels: { strong: "a/strong", cheap: "a/cheap" } }).residents["marketing-editor"].models[0], "a/cheap");
	assert.match(resolveStarter(marketing, { ...answers, folder: "/f", roleModels: { strong: "a/strong" } }).leftOut.find((l) => l.key === "editor").why, /not mapped/);
	assert.equal(fillPlaceholders({ a: ["{{repo}}"], b: 1 }, { repo: "x/y" }).a[0], "x/y");
});

test("an outside starter folder is read with an outside source's guards: regular text files only, in its four places, within its limits (#1193)", () => {
	const dir = tempDir("starter-folder-");
	const put = (rel, text) => {
		fs.mkdirSync(join(dir, rel, ".."), { recursive: true });
		fs.writeFileSync(join(dir, rel), text);
	};
	put("starter.json", JSON.stringify(minimal()));
	put("README.md", "# Tiny\n");
	put("skills/fix/SKILL.md", "---\nname: fix\ndescription: fix it well enough for the test to pass\n---\n");
	const read = readStarterFolder(dir);
	assert.deepEqual(read.files.map((f) => f.path), ["README.md", "skills/fix/SKILL.md", "starter.json"]);
	assert.equal(starterFromFiles(read.files).doc.name, "tiny");
	fs.rmSync(join(dir, "skills"), { recursive: true });
	assert.match(starterFromFiles(readStarterFolder(dir).files).refused, /names flow fix, which it does not hold/);
	put("skills/fix/SKILL.md", "ok");
	put("notes.txt", "x");
	assert.match(readStarterFolder(dir).refused, /notes.txt is outside/);
	fs.rmSync(join(dir, "notes.txt"));
	fs.symlinkSync("/etc/hosts", join(dir, "skills/fix/hosts"));
	assert.match(readStarterFolder(dir).refused, /is a link/);
	fs.rmSync(join(dir, "skills/fix/hosts"));
	put("skills/fix/blob.bin", Buffer.from([0, 1, 2]));
	assert.match(readStarterFolder(dir).refused, /is not UTF-8 text/);
	fs.rmSync(join(dir, "skills/fix/blob.bin"));
	put("skills/fix/big.md", "x".repeat(STARTER_LIMITS.fileBytes + 1));
	assert.match(readStarterFolder(dir).refused, /larger than/);
	fs.rmSync(join(dir, "skills/fix/big.md"));
	fs.writeFileSync(join(dir, "starter.json"), "{");
	assert.match(starterFromFiles(readStarterFolder(dir).files).refused, /not JSON/);
	assert.match(readStarterFolder(join(dir, "missing")).refused, /could not be read/);
});

test("a desk's command is judged by the runner's own rule: the worker's bound is the runner's, and the two take and refuse the same commands (the lab's /desk decisions every=5 crash-looped)", async () => {
	const { DESK_EVERY_MAX: RUNNER_MAX, DESK_EVERY_MIN: RUNNER_MIN, parseDeskArgs } = await import("../../image/runner/src/desk.mjs");
	assert.deepEqual([DESK_EVERY_MIN, DESK_EVERY_MAX], [RUNNER_MIN, RUNNER_MAX], "one bound: the worker cannot import the runner, so this test holds them equal");
	const runs = (command) => {
		try {
			parseDeskArgs(command.slice("/desk ".length));
			return true;
		} catch {
			return false;
		}
	};
	const commands = ["/desk decisions", "/desk decisions every=1", "/desk decisions every=5", "/desk decisions every=9", "/desk decisions every=10", "/desk decisions every=60", "/desk decisions every=1440", "/desk decisions every=1441", "/desk decisions every=9999", "/desk decisions every=0", "/desk decisions every=", "/desk Decisions", "/desk 9lives", "/desk ../etc", "/desk a every=30 x", `/desk ${"a".repeat(64)}`, `/desk ${"a".repeat(65)}`];
	for (const command of commands) assert.equal(deskCommandProblem(command) === null, runs(command), command);
	assert.equal(deskCommandProblem("/desk decisions every=5"), "a desk's every is 10 to 1440 minutes, and every=5 is outside it");
	assert.deepEqual(["/desk", "/desk x", "/desks x", "/triage", null].map(isDeskCommand), [true, true, false, false, false]);
});

test("an applied starter's copy is read without its ledger and .previous, and a starters folder that cannot be listed is not known (#1324)", () => {
	const dir = tempDir("starters-copy-");
	const copy = join(dir, "dev-light");
	cpSync(join(BUILTIN_STARTERS_DIR, "dev-light"), copy, { recursive: true });
	writeFileSync(join(copy, STARTER_LEDGER_FILE), "{\"version\":2,\"name\":\"dev-light\"}");
	writeFileSync(join(copy, `${STARTER_LEDGER_FILE}.4242.tmp`), "a ledger being written");
	mkdirSync(join(copy, ".previous"));
	writeFileSync(join(copy, ".previous", "starter.json"), "the copy before an upgrade");
	writeFileSync(join(dir, "notes.txt"), "not a starter");
	const builtin = readStarterFolder(join(BUILTIN_STARTERS_DIR, "dev-light")).files;
	assert.deepEqual(readAppliedStarters(dir), [{ name: "dev-light", filesDigest: starterFilesDigestOf(builtin), files: builtin.length, ledgerVersion: 2 }]);
	assert.match(readStarterFolder(copy).refused, /applied\.json is outside/, "a starter's own folder never holds a ledger");
	writeFileSync(join(copy, "skills", "fix", "notes.md"), "a file a person added");
	assert.notEqual(readAppliedStarters(dir)[0].filesDigest, starterFilesDigestOf(builtin), "a file added is a copy that differs");
	writeFileSync(join(copy, "stray.txt"), "outside the four places");
	assert.deepEqual(readAppliedStarters(dir).map((r) => [r.filesDigest, r.files]), [[null, null]]);
	assert.deepEqual(readAppliedStarters(join(dir, "nope")), []);
	assert.equal(readAppliedStarters(dir, { fs: { readdirSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } } }), null);
});

test("a starter's file is UTF-8 text, never a name with a leading dot, never one path twice or in two cases, and a writer's half file is no edit (#1324)", () => {
	assert.equal(starterTextOf(Buffer.from("hi")), "hi");
	assert.equal(starterTextOf(Buffer.from([0x68, 0x69, 0xff])), null, "bytes decoded loosely would read as another file's text");
	assert.equal(starterTextOf(Buffer.from([0x68, 0x69, 0xfe])), null);
	assert.equal(caseTwinsOf([{ path: "skills/night/SKILL.md" }, { path: "skills/night/Skill.md" }]), "skills/night/SKILL.md and skills/night/Skill.md differ only in case, which a file system that ignores case keeps as one file");
	assert.equal(caseTwinsOf([{ path: "README.md" }, { path: "README.md" }]), "README.md is there twice");
	assert.match(starterFromFiles([{ path: "starter.json", text: "{}" }, { path: "skills/a/x.md", text: "" }, { path: "skills/a/X.md", text: "" }]).refused, /differ only in case/);
	const dir = tempDir("starters-copy-");
	const copy = join(dir, "dev-light");
	cpSync(join(BUILTIN_STARTERS_DIR, "dev-light"), copy, { recursive: true });
	const before = readAppliedStarters(dir)[0].filesDigest;
	writeFileSync(join(copy, "skills", "fix", "SKILL.md.4242.tmp"), "half of a file an upgrade was writing when it was stopped");
	assert.equal(readAppliedStarters(dir)[0].filesDigest, before, "an applied copy's read passes over a writer's half file");
	assert.match(readStarterFolder(copy).refused, /^skills\/fix\/SKILL\.md\.4242\.tmp is named as a half-written file is/, "and a source's read refuses one: one name rule for every reader");
	assert.match(starterFromFiles([{ path: "starter.json", text: "{}" }, { path: "skills/night/steps.1.tmp", text: "x" }]).refused, /steps\.1\.tmp is named as a half-written file is/);
	writeFileSync(join(copy, "skills", "fix", ".gitkeep"), "");
	assert.equal(readAppliedStarters(dir)[0].filesDigest, before, "a dot name is no file of a starter's, here or published");
});
