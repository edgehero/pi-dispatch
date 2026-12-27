import assert from "node:assert/strict";
import { test } from "node:test";
import { LEARNED_FOLDERS_MAX, LEARNED_MAX, changeFolders, folderOk, folderPattern, learnedAnswer, learnedOf } from "../src/learned.mjs";
import { classOfChange, validateMergeGrant } from "../src/merge-grant.mjs";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-20T12:00:00.000Z");
const at = (days) => new Date(NOW - days * DAY).toISOString();
/** A run whose pull request merged; `after` what followed, `days` ago. */
const run = (runId, pullRequest, after = "stable", days = 5, over = {}) => ({
	runId, repo: "github:acme/api", pullRequest, mergedAt: at(days + 1), endedAt: at(days + 2), after,
	revertedAt: after === "reverted" ? at(days) : null, afterChecks: after === "checks-failed" ? { state: "failed", at: at(days) } : null, ...over,
});
const learn = (outcomes, folders, over = {}) => learnedOf({ outcomes, folders: new Map(Object.entries(folders)), automationOf: () => "rule:2", nowMs: NOW, ...over });
const said = (list) => list.map((l) => [l.folder, l.pulls.map((p) => p.number), l.of]);

test("#1327 two pull requests of one automation that went wrong in one folder are a pattern, and one is not", () => {
	const outcomes = [run("a", 11, "reverted", 9), run("b", 12, "checks-failed", 3), run("c", 13)];
	const folders = { a: ["db/migrations", "src"], b: ["db/migrations", "docs"], c: ["src"] };
	const [one, ...more] = learn(outcomes, folders);
	assert.deepEqual([more, one.folder, one.automation, one.repo, one.of], [[], "db/migrations", "rule:2", "github:acme/api", 2]);
	assert.deepEqual(one.pulls, [{ number: 12, after: "checks-failed", at: NOW - 3 * DAY }, { number: 11, after: "reverted", at: NOW - 9 * DAY }]);
	assert.deepEqual(learn([outcomes[0], outcomes[2]], folders), [], "once is an accident");
	assert.deepEqual(learn([outcomes[0], run("b", 12, "watching")], folders), [], "one that is still watched did not go wrong");
	assert.deepEqual(learn([outcomes[0], run("b", 12, "unknown")], folders), [], "and one nobody could judge is not said to");
});

test("#1327 a pull request counts once, however many of its runs are kept", () => {
	const outcomes = [run("a", 11, "reverted"), run("a2", 11, "reverted"), run("a3", 11, "checks-failed")];
	assert.deepEqual(learn(outcomes, { a: ["db"], a2: ["db"], a3: ["db"] }), [], "three runs on one pull request");
	const [l] = learn([...outcomes, run("b", 12, "reverted", 2)], { a: ["db"], a2: ["src"], a3: ["db"], b: ["db"] });
	assert.deepEqual([l.folder, l.of, l.pulls.map((p) => [p.number, p.after])], ["db", 2, [[12, "reverted"], [11, "reverted"]]], "with every folder its runs touched, and taken back said before red");
});

test("#1327 two automations, two repositories, or two folders are no pattern together", () => {
	const two = [run("a", 11, "reverted"), run("b", 12, "reverted")];
	const folders = { a: ["db"], b: ["db"] };
	assert.equal(learn(two, folders).length, 1);
	assert.deepEqual(learn(two, folders, { automationOf: (id) => (id === "a" ? "rule:1" : "cron:nightly") }), []);
	assert.deepEqual(learn(two, folders, { automationOf: () => null }), [], "a run a person started is no automation's");
	assert.deepEqual(learn([two[0], run("b", 12, "reverted", 5, { repo: "github:acme/web" })], folders), []);
	assert.deepEqual(learn(two, { a: ["db"], b: ["src"] }), []);
	assert.deepEqual(learn(two, { a: ["db"] }), [], "a run whose folders nobody kept adds nothing");
});

test("#1327 only the last 30 days count, by when it went wrong", () => {
	const folders = { a: ["db"], b: ["db"] };
	assert.equal(learn([run("a", 11, "reverted", 29.9), run("b", 12, "reverted", 1)], folders).length, 1);
	assert.deepEqual(learn([run("a", 11, "reverted", 30.1), run("b", 12, "reverted", 1)], folders), []);
	assert.equal(learn([run("a", 11, "reverted", 1, { mergedAt: at(45) }), run("b", 12, "reverted", 1)], folders).length, 1, "merged before the window and taken back in it");
	assert.deepEqual(learn([run("a", 11, "reverted", -1), run("b", 12, "reverted", 1)], folders), [], "a time that is still to come is not one that was");
});

test("#1327 folders the same pull requests share are one pattern, the one that says most about where it is", () => {
	const wrong = [run("a", 11, "reverted"), run("b", 12, "reverted")];
	const both = { a: ["src", "db/migrations"], b: ["src", "db/migrations"], c: ["src"], d: ["src"] };
	assert.deepEqual(said(learn([...wrong, run("c", 13), run("d", 14)], both)), [["db/migrations", [11, 12], 2]], "src is touched by the ones that held too");
	assert.deepEqual(said(learn(wrong, both)), [["db/migrations", [11, 12], 2]], "and with nothing to tell them apart the narrower");
	const more = [...wrong, run("e", 15, "reverted", 1)];
	assert.deepEqual(said(learn(more, { ...both, e: ["src"] })), [["src", [15, 11, 12], 3], ["db/migrations", [11, 12], 2]], "one more in src alone makes it a pattern of its own");
});

test("#1327 at most three are said, the worst first", () => {
	const outcomes = []; const folders = {};
	for (let place = 0; place < 5; place += 1) for (let n = 0; n < 2 + (place === 3 ? 1 : 0); n += 1) { const id = `r${place}-${n}`; outcomes.push(run(id, place * 10 + n, "reverted", 10 - place)); folders[id] = [`f${place}`]; }
	const all = learn(outcomes, folders);
	assert.deepEqual([all.length, all.map((l) => l.folder)], [LEARNED_MAX, ["f3", "f4", "f2"]]);
	assert.deepEqual(learn(outcomes, folders, { max: Infinity }).map((l) => l.folder), ["f3", "f4", "f2", "f1", "f0"], "a reader that leaves some out asks for them all");
	assert.match(all[0].id, /^[0-9a-f]{16}$/);
	assert.equal(learn(outcomes, folders, { nowMs: NOW + DAY })[0].id, all[0].id, "its id is of the place, not of the pull requests: one more does not bring it back");
});

test("#1327 a folder is kept only where a merge grant can name it and a person does not have it already", () => {
	assert.deepEqual(changeFolders(["db/migrations/1.sql", "db/migrations/2.sql", "README.md", "src/a/b.mjs"]), ["db/migrations", "src/a"]);
	for (const path of [".github/workflows/ci.yml", ".pi/skills/x/SKILL.md", "a/../b/c", "/etc/x", "db\n/x", "<b>x</b>/y", "a*/b", "$(id)/x", "é/x"]) assert.deepEqual(changeFolders([path]), [], path);
	assert.deepEqual([changeFolders(null), changeFolders([7, null, ""])], [[], []]);
	assert.equal(changeFolders(Array.from({ length: 200 }, (_, i) => `d${i}/x`)).length, LEARNED_FOLDERS_MAX);
	assert.equal(folderOk("a".repeat(300)), false);
	const wrong = [run("a", 11, "reverted"), run("b", 12, "reverted")];
	assert.deepEqual(learn(wrong, { a: ["<img src=x>"], b: ["<img src=x>"] }), [], "nor is one a changed store holds ever said");
});

test("#1327 what can be proposed: the grant's own list, and nothing for an automation a person merges for", () => {
	const grant = (classes) => ({ on: { type: "label" }, run: { mergeGrant: { mode: "shadow", paths: ["**"], ...(classes && { classes }) } } });
	assert.equal(learnedAnswer("db/migrations", grant()), "propose");
	assert.equal(learnedAnswer("db/migrations", grant({ low: ["docs/**"] })), "propose");
	assert.equal(learnedAnswer("db/migrations", grant({ person: ["db/**"] })), "person", "a wider folder already covers it");
	assert.equal(learnedAnswer("db/migrations", grant(), ["db/**"]), "person", "and so does the deployment's floor");
	const covers = (paths) => learnedAnswer("db/migrations", { run: { mergeGrant: { mode: "shadow", paths } } });
	for (const paths of [["docs/**"], ["*.md"], ["db/*"], ["db/seed/**"]]) assert.equal(covers(paths), "person", `${paths}: the gate leaves it to a person already`);
	for (const paths of [["docs/**", "db/**"], ["db/migrations/*.sql"], ["db/**/*.sql"], ["db/migrations/**"]]) assert.equal(covers(paths), "propose", String(paths));
	assert.equal(learnedAnswer("db/migrations", { run: {} }), "no-grant");
	assert.equal(learnedAnswer("db/migrations", null), "gone");
	assert.equal(learnedAnswer("db/migrations", grant({ person: Array.from({ length: 32 }, (_, i) => `x${i}/**`) })), "full");
	const written = { kind: "github", repository: "acme/api", flow: "fix", mergeGrant: { mode: "shadow", from: ["cron"], paths: ["**"], maxFiles: 9, maxLines: 90, method: "squash", classes: { person: [folderPattern("db/migrations")] } } };
	const read = validateMergeGrant(written, "cron");
	assert.equal(classOfChange([{ path: "db/migrations/2026/1.sql" }], read).class, "person", "what is proposed is what the gate reads");
	assert.equal(classOfChange([{ path: "db/seed.sql" }], read).class, "normal");
});
