import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { parseSkillSteps, frontmatterOf, stepsLines, STEPS_MAX } from "../src/flow-gate.mjs";
import { listedFacts, listedSkill, listedSkills, listSkills, namedSkills, SKILL_LIST_LIMITS, SKILL_STATES } from "../src/skill-listing.mjs";
import { readHostSkills } from "../src/skill-ask-taker.mjs";
import { cutShort, freshFor, hostSkillsOf, repositorySkillsOf, SKILLS_FRESH_MS, SKILLS_UNREAD_FRESH_MS, skillsDirDigest } from "../src/skill-asks.mjs";
import { hostTiers, skillsIn } from "../src/skill-steps-read.mjs";
import { READ_FILE_MS, READ_WALK_MS, readingTime, skillFileOf } from "../src/skill-file.mjs";
import { held, LONG_RUNS, SLOW } from "./helpers/slow-skills.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1355: the list of a place's skills, from files whose authors are not this host's, and the same list read back from
// a key anyone with Valkey may write.

function write(root, files) {
	for (const [path, text] of Object.entries(files)) {
		mkdirSync(dirname(join(root, path)), { recursive: true });
		writeFileSync(join(root, path), text);
	}
	return root;
}
const md = (lines, body = "") => `---\n${lines.join("\n")}\n---\n${body}`;
const listOf = async (files, max) => {
	const dir = write(tempDir("listing-"), files);
	return listSkills(await skillsIn({ mount: dir, roots: [dir], base: dir }, { max: max ?? SKILL_LIST_LIMITS.skills, look: listedFacts }));
};
const brief = (list) => list.skills.map(({ name, file, state }) => [name, file, state]);

test("each file is listed under the name pi loads it by, and one pi drops, cannot open or already has is said to be that", async () => {
	const list = await listOf({
		"fix/SKILL.md": md(["name: fix", "description: d", "ai-trigger: allow", "steps:", "  - id: read", "    name: Read it"]),
		"front/SKILL.md": md(["name: fix", "description: second of the name"]),
		"moved/SKILL.md": md(["name: triage", "description: d", "steps:", "  - name: No id"]),
		"broken/SKILL.md": md(["description: d", "steps:", "  - id: a", "    name: Fix: it"]),
		"bare/SKILL.md": "# no frontmatter\n",
		"shout/SKILL.md": md(["name: SHOUT <b>", "description: d"]),
		"group/deep/SKILL.md": md(["description: d"]),
		"wide/SKILL.md": md(["description: d", ...Array.from({ length: 1200 }, (_, i) => `k${i}: v`)]),
	});
	assert.deepEqual(brief(list), [
		["bare", "bare/SKILL.md", "skipped"], ["broken", "broken/SKILL.md", "skipped"], ["deep", "group/deep/SKILL.md", "loads"], ["fix", "fix/SKILL.md", "loads"],
		["fix", "front/SKILL.md", "taken"], ["shout", "shout/SKILL.md", "odd"], ["triage", "moved/SKILL.md", "loads"], ["wide", "wide/SKILL.md", "shut"],
	]);
	const of = (file) => list.skills.find((s) => s.file === file);
	assert.deepEqual([of("fix/SKILL.md").steps, of("fix/SKILL.md").ai], [[{ id: "read", name: "Read it" }], true]);
	// The gate reads `.pi/skills/<flow>/SKILL.md` and no other file, so one that stands elsewhere can be started by no agent.
	const open = ["ai-trigger: allow", "description: d"];
	const gated = await listOf({ "deep/one/SKILL.md": md(open), "folder/SKILL.md": md(["name: named", ...open]), "plain/SKILL.md": md(open) });
	assert.deepEqual(gated.skills.map(({ name, ai }) => [name, ai]), [["named", false], ["one", false], ["plain", true]]);
	assert.deepEqual(of("moved/SKILL.md").unreadable, { line: 5, fault: "no-id" });
	assert.deepEqual(of("broken/SKILL.md").unreadable, { line: 5, fault: "value" }, "a file pi drops says its line too: it is, more often than not, why");
	assert.deepEqual(SKILL_STATES, ["loads", "skipped", "taken", "odd", "shut", "busy"]);
});

test("issue #1708: what a skill does is the first sentence of the description pi reads, on one line, cut and written out, and a file pi drops says none", async () => {
	const what = async (...lines) => (await listOf({ "x/SKILL.md": md(["name: x", ...lines]) })).skills[0].what;
	assert.equal(await what("description: Fix a frontend bug and open a pull request. Use it for issues with the label ui."), "Fix a frontend bug and open a pull request");
	assert.equal(await what("description: Runs Node 22.19 and reads SKILL.md, e.g. for a flag"), "Runs Node 22.19 and reads SKILL.md, e.g. for a flag");
	assert.equal(await what("description: Checks a service, e.g. Orders. Then reports"), "Checks a service, e.g. Orders");
	assert.equal(await what("description: >-", "  Write the", "  release notes.", ""), "Write the release notes", "as pi reads it, not as the lines stand");
	assert.equal(await what("description: \"\\u202Eevil\\u0007 <b>x</b>\""), "\\u{202E}evil\\u{0007} <b>x</b>", "markup stays text, which the page escapes");
	const long = await what(`description: ${"\u{1F600}".repeat(5000)}`);
	assert.ok([...long].length === SKILL_LIST_LIMITS.whatChars && long.endsWith("\u{1F600}…") && long.isWellFormed());
	assert.equal((await listOf({ "x/SKILL.md": md(["name: x"]) })).skills[0].what, undefined);
	for (const raw of ["One thing. Then another.", "a\u202Eb\nc", "y".repeat(5000)]) {
		const once = listedSkill({ name: "x", file: "x/SKILL.md", state: "loads", ai: false, what: raw }).what;
		assert.ok(!/[\n\u202E]/.test(once) && [...once].length <= SKILL_LIST_LIMITS.whatChars, "a key is whoever can write Valkey's");
		assert.equal(listedSkill({ name: "x", file: "x/SKILL.md", state: "loads", ai: false, what: once }).what, once);
	}
	for (const bad of [7, "", " \n", null, {}]) assert.equal("what" in listedSkill({ name: "x", file: "x/SKILL.md", state: "loads", ai: false, what: bad }), false, "a worker of an earlier release says none");
});

test("a frontmatter is kept as text with what would change how it reads written out, cut to its bounds, and the steps marked by the parser's own lines", async () => {
	const hostile = (await listOf({ "x/SKILL.md": md(["name: x", "description: ‮evil\u0007 <script>alert(1)</script>\t", "steps:", "  - id: a", "    name: A", "", "ai-trigger: allow"], "the body\n") })).skills[0];
	assert.equal(hostile.front.text, "name: x\ndescription: \\u{202E}evil\\u{0007} <script>alert(1)</script>\\u{0009}\nsteps:\n  - id: a\n    name: A\n\nai-trigger: allow", "markup stays text, which the page escapes");
	assert.deepEqual(hostile.front.steps, [2, 5], "without the blank line under the list");
	assert.equal(JSON.stringify(hostile).includes("the body"), false);
	const long = (await listOf({ "x/SKILL.md": md(["name: x", `description: ${"\u{1F600}".repeat(5000)}`, ...Array.from({ length: 300 }, (_, i) => `# ${i}`)]) })).skills[0];
	const lines = long.front.text.split("\n");
	assert.ok(lines.length <= SKILL_LIST_LIMITS.lines && long.front.text.length <= SKILL_LIST_LIMITS.frontChars + 1);
	assert.ok(lines[1].endsWith("\u{1F600}…") && lines[1].isWellFormed(), "a cut line ends in a whole character");
	assert.equal(long.front.more, 302 - lines.length);
	// The marked lines are the ones the parser reads: its fault's line is among them, and a list as long as one may be is whole.
	const most = ["steps:", ...Array.from({ length: STEPS_MAX }, (_, i) => [`  - id: s${i}`, "    name: N", "    uses: other"]).flat()];
	const full = (await listOf({ "x/SKILL.md": md(["name: x", "description: d", ...most, "license: MIT"]) })).skills[0];
	assert.equal(full.steps.length, STEPS_MAX);
	assert.deepEqual(full.front.steps, [2, 2 + most.length]);
	for (const text of ["steps: [a]\nname: x", "\"steps\":\n  - x", "a: 1\nsteps:\n- id: a\nb: 2"]) {
		const bytes = Buffer.from(`---\n${text}\n---\n`);
		const [from, to] = stepsLines(frontmatterOf(bytes).lines);
		const { line } = parseSkillSteps(bytes).unreadable;
		assert.ok(line - 2 >= from && line - 2 < to, text);
	}
	assert.equal(stepsLines(["name: x"]), null);
});

test("a skill with no steps that read names the others its text gives, in time that does not grow with their number", async () => {
	const list = await listOf({
		"answer/SKILL.md": md(["name: answer", "description: d"], "Use pr-note, never prefix-fix nor PR-NOTE2; answer itself."),
		"pr-note/SKILL.md": md(["name: pr-note", "description: d", "steps:", "  - id: a", "    name: A", "    uses: fix"], "Then answer."),
		"fix/SKILL.md": md(["description: d"], "x"),
	});
	assert.deepEqual(list.skills.map((s) => [s.name, s.mentions]), [["answer", ["pr-note"]], ["fix", undefined], ["pr-note", undefined]], "one that declares its steps has no need of a guess");
	const names = Array.from({ length: 128 }, (_, i) => `skill-${i}`);
	const at = performance.now();
	for (let i = 0; i < 128; i++) namedSkills("skill-x ".repeat(8192), names);
	assert.ok(performance.now() - at < 2000);
	assert.deepEqual(namedSkills(null, ["a"]), []);
});

test("a list is held to its skills and its bytes, and says how many it left out", async () => {
	const many = await listOf(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`s${i}/SKILL.md`, md(["description: d"])])), 4);
	assert.deepEqual([many.skills.length, many.more], [4, 5]);
	const files = Array.from({ length: 128 }, (_, i) => skillFileOf(`s${i}/SKILL.md`, Buffer.from(md([`description: ${"d".repeat(150)}`, ...Array.from({ length: 60 }, () => `# ${"x".repeat(150)}`)])), { look: listedFacts }));
	const big = await listSkills({ files });
	assert.ok(Buffer.byteLength(JSON.stringify(big)) <= SKILL_LIST_LIMITS.bytes);
	assert.deepEqual([big.skills.length, big.more], [128, 0], "the text goes before a skill does");
	// Made a text at a time: whatever else this process does has its turn after each.
	let turns = 0;
	const count = () => (turns++, (going = setImmediate(count)));
	let going = setImmediate(count);
	await listSkills({ files });
	clearImmediate(going);
	assert.ok(turns >= 120, `${turns} turns for 128 files`);
	assert.ok(big.skills[0].front && !big.skills[127].front);
	assert.deepEqual([await listSkills({ files: [skillFileOf("A B/SKILL.md", Buffer.from(md(["description: d"])), { look: listedFacts })] })].map(({ skills, unnamed }) => [skills.length, unnamed]), [[0, 1]]);
});

test("128 of the slowest files keep neither a walk and its list nor the event loop", async () => {
	for (const [what, text] of Object.entries(SLOW)) {
		const dir = write(tempDir("listing-slow-"), { ...Object.fromEntries(Array.from({ length: 127 }, (_, i) => [`a${i}/SKILL.md`, text])), "fix/SKILL.md": md(["description: d"]) });
		const { value: list, ms, longest } = await held(async () => {
			const within = readingTime();
			return listSkills(await skillsIn({ mount: dir, roots: [dir], base: dir }, { within, look: listedFacts }), { within });
		});
		assert.ok(longest < 3 * READ_FILE_MS, `${what}: the event loop stood still for ${longest} ms`);
		assert.ok(ms < 4 * READ_WALK_MS, `${what}: ${ms} ms in all`);
		assert.equal(list.skills.length, 128, what);
		assert.equal(list.unknown, list.skills.some(({ state }) => state === "busy") ? "busy" : undefined, what);
	}
});

test("nothing made of a file's text costs more than the text is long, whatever one character it repeats", () => {
	const names = Array.from({ length: 64 }, (_, i) => `${"a".repeat(62)}${i + 10}`);
	for (const [what, text] of LONG_RUNS) {
		const bytes = Buffer.from(text);
		const from = performance.now();
		listedFacts(bytes);
		namedSkills(text, names);
		assert.ok(performance.now() - from < 200, `${what}: ${performance.now() - from} ms`);
	}
});

test("a file the machine had no time for is said to be that, is no fault of its own, and is read again soon", async () => {
	const list = await listOf({ "a/SKILL.md": SLOW["- ? "], "fix/SKILL.md": md(["description: d"]) });
	assert.deepEqual([brief(list), list.unknown], [[["a", "a/SKILL.md", "busy"], ["fix", "fix/SKILL.md", "loads"]], "busy"]);
	assert.deepEqual(listedSkills(JSON.parse(JSON.stringify(list))), list);
	const at = "2026-12-13T10:00:00.000Z";
	const answer = repositorySkillsOf(JSON.stringify({ v: 1, member: "github:acme/web", at, state: "read", commit: "a".repeat(40), ...list }), "github:acme/web");
	const host = hostSkillsOf(JSON.stringify({ v: 1, at, host: "mini1", places: [{ source: "overlay", ...list }] }), "mini1");
	for (const one of [answer, host]) assert.deepEqual([cutShort(one), freshFor(one)], [true, SKILLS_UNREAD_FRESH_MS]);
	assert.deepEqual([cutShort({ ...answer, unknown: "ignore-file" }), freshFor({ ...answer, unknown: "ignore-file" })], [false, SKILLS_FRESH_MS]);
});

test("what a key holds is rebuilt: nothing that is not a skill's comes through, and what is not this shape is none", async () => {
	const list = await listOf({ "fix/SKILL.md": md(["name: fix", "description: ‮", "ai-trigger: allow", "steps:", "  - id: a", "    name: A", "    uses: other"]), "answer/SKILL.md": md(["description: d"], "fix") });
	assert.deepEqual(listedSkills(JSON.parse(JSON.stringify(list))), list);
	const good = list.skills.find((s) => s.name === "fix");
	for (const raw of [null, {}, { ...good, name: "<b>" }, { ...good, name: undefined }, { ...good, state: "fine" }]) assert.equal(listedSkill(raw), null);
	assert.equal(listedSkill({ ...good, file: "../../etc/passwd" }).file, "?");
	assert.equal(listedSkill({ ...good, steps: [{ id: "a", name: "A‮" }] }).steps, undefined);
	assert.equal(listedSkill({ ...good, steps: undefined, unreadable: { line: -1, fault: "constructor" } }).unreadable, undefined);
	assert.equal(listedSkill({ ...good, front: { text: "a‮\u001b[31m" } }).front.text, "a\\u{202E}\\u{001B}[31m");
	assert.equal(listedSkill({ ...good, front: { text: "x".repeat(1 << 20) } }).front, undefined);
	assert.equal(listedSkill({ ...good, front: { text: "a", steps: [5, 2] } }).front.steps, undefined);
	assert.deepEqual(listedSkill({ ...good, extra: 1, title: "secret" }), good, "an unknown field is not passed on");
	assert.deepEqual([listedSkills({ skills: [good, { name: "<b>" }], more: -4, unnamed: "x", unknown: "boom" })].map(({ skills, ...rest }) => [skills.length, rest]), [[1, { more: 1, unnamed: 0 }]]);
	for (const raw of [null, [], { skills: {} }]) assert.equal(listedSkills(raw), null);

	const at = "2026-12-13T10:00:00.000Z";
	const answer = { v: 1, member: "github:acme/web", at, host: "mini1", state: "read", commit: "a".repeat(40), branch: "main", author: "sam", committedAt: at, ...list };
	const back = (over) => repositorySkillsOf(JSON.stringify({ ...answer, ...over }), "github:acme/web");
	assert.equal(back({}).skills.length, 2);
	assert.equal(back({ author: "sam‮\n" }).author, "sam");
	for (const over of [{ v: 2 }, { member: "github:acme/api" }, { at: "x" }, { commit: "main" }, { state: "odd" }, { skills: 3 }]) assert.equal(back(over), null, JSON.stringify(over));
	assert.deepEqual(back({ branch: "a b", host: "a/b", lastTry: { at, why: "boom" } }).host, null);
	assert.equal(back({ branch: "a b" }).branch, undefined);
	assert.deepEqual([back({ state: "unread", why: "<b>" }).why, back({ state: "over", reason: "<b>" }).reason], ["failed", "pi-too-many-files"]);
	for (const text of [null, "", "{", "[]", "x".repeat(2 << 20)]) assert.equal(repositorySkillsOf(text, "github:acme/web"), null);
	const places = [{ source: "overlay", ...list }, { source: "package", package: "@acme/x", version: "1.0.0<b>", ...list }, { source: "package", package: "../x", ...list }, { source: "trigger", digest: "/srv/skills", ...list }, { source: "repository", ...list }];
	assert.deepEqual(hostSkillsOf(JSON.stringify({ v: 1, at, host: "mini1", places }), "mini1").places.map((p) => [p.source, p.version]), [["overlay", undefined], ["package", null]]);
	assert.equal(hostSkillsOf(JSON.stringify({ v: 1, at, host: "mini1", places }), "mini2"), null);
});

test("a host's own places are the tiers its jobs get, each package with its version and each skills folder by a digest of its path", async () => {
	const globalPiDir = write(tempDir("listing-overlay-"), {
		"skills/lint-fix/SKILL.md": md(["description: d"]),
		"packages/acme__skills/package.json": JSON.stringify({ name: "@acme/skills", pi: { skills: ["./skills"] } }),
		"packages/acme__skills/skills/house-review/SKILL.md": md(["description: d"]),
		"packages/globbed/package.json": JSON.stringify({ name: "globbed", pi: { skills: ["./skills/*"] } }),
		"packages/packages.json": JSON.stringify({ stagedAt: "2026-12-01T00:00:00.000Z", packages: [{ name: "@acme/skills", version: "1.4.2", dir: "acme__skills" }, { name: "globbed", version: "1.0.0", dir: "globbed" }] }),
	});
	const dir = write(tempDir("listing-dir-"), { "tidy/SKILL.md": md(["description: d"]) });
	const places = await readHostSkills({ globalPiDir, skillsDirs: [dir, dir, join(dir, "absent")] });
	assert.deepEqual(places.map(({ source, package: pkg, version, digest, skills, unknown }) => [source, pkg ?? digest, version, skills.map((s) => s.file), unknown]), [
		["overlay", undefined, undefined, ["lint-fix/SKILL.md"], undefined],
		["package", "@acme/skills", "1.4.2", ["skills/house-review/SKILL.md"], undefined],
		["package", "globbed", "1.0.0", [], "patterns"],
		["trigger", skillsDirDigest(dir), undefined, ["tidy/SKILL.md"], undefined],
		["trigger", skillsDirDigest(join(dir, "absent")), undefined, [], "folder"],
	]);
	assert.equal(JSON.stringify(places).includes(dir), false, "no path of this host");
	assert.deepEqual(hostTiers({ globalPiDir: null }), []);
	assert.deepEqual(await readHostSkills({}), []);
});
