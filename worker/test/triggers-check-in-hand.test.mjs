import assert from "node:assert/strict";
import { readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { judgeDeploymentTriggers, triggersNeverOf } from "../src/triggers-cli.mjs";
import * as doctor from "../src/doctor.mjs";
import { triggersPath } from "../src/triggers-path.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1359: the console's Check a whole triggers file judges a pasted file by `pi-dispatch triggers check`'s own judge, the
// text in hand. These hold what that adds: the text is judged and never read from disk, the file in use is still read for
// whether a watch collector runs on it, what never takes effect is said as data, and the judge reaches no doctor.

const NOW = Date.parse("2026-12-20T12:00:00Z");
const now = () => NOW;
const LABEL = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix" } };
const PULL = { verify: "hmac-sha256", secretEnv: "WATCH_SIGNING", maxPerDay: 10, pull: { kind: "journald", unit: "shop.service", fields: { service: "shop" } } };
const WATCH_RULE = { on: { type: "watch", id: "w1", source: "prod", fingerprint: ["service"], window: "10m", cooldown: "1h", maxPerDay: 2 }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/shop" } } };

function deployment(files) {
	const dir = realpathSync(tempDir("pd-1359-in-hand-"));
	for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), typeof content === "string" ? content : JSON.stringify(content));
	return dir;
}

/** The judge as the console calls it, every read recorded. */
async function judged(cwd, text, { env = {} } = {}) {
	const reads = [];
	const answer = await judgeDeploymentTriggers({ text, env: { HOME: cwd, ...env }, cwd, platform: "linux", now, readText: (p) => (reads.push(p), readFileSync(p, "utf8")), readEnv: (p) => (reads.push(p), readFileSync(p)) });
	return { answer, reads };
}

test("a file in hand is judged as it stands where the deployment's own file stands, and is never read from disk", async () => {
	const cwd = deployment({ "triggers.json": { triggers: [LABEL] }, ".env": "GITHUB_INGEST=poll\nPOLL_REPOS=o/r\n" });
	const text = JSON.stringify({ triggers: [LABEL, { ...LABEL, on: { type: "label", any: ["pi:other"] } }] });
	const { answer, reads } = await judged(cwd, text);
	assert.equal(answer.path, join(cwd, "triggers.json"), "judged at the file it would replace");
	assert.equal(answer.text, text);
	assert.equal(answer.result.ok, true);
	assert.equal(answer.result.counts.forge, 2, "the counts are the text's, not the file on disk's");
	// The file there now is read once, for its pull sources alone, and the .env once.
	assert.deepEqual(reads, [join(cwd, ".env"), join(cwd, "triggers.json")]);
	// A text that does not parse is the loader's refusal, every reader's, judged from the text alone.
	const broken = await judged(cwd, "{ \"triggers\": [");
	assert.equal(broken.answer.result.ok, false);
	assert.match(broken.answer.result.refusals[0].reason, /not valid JSON/);
});

test("the file in use is read for whether a watch collector runs on it, also where the text in hand stands at its place", async () => {
	const cwd = deployment({ "triggers.json": { watchSources: { prod: PULL }, triggers: [WATCH_RULE] }, ".env": "GITHUB_INGEST=poll\nPOLL_REPOS=o/r\nWATCH_SIGNING=set\n" });
	const { answer } = await judged(cwd, JSON.stringify({ triggers: [LABEL] }));
	assert.ok(answer.result.notes.some((n) => /watch collector here refuses to start on it/.test(n)), JSON.stringify(answer.result.notes));
	// Read from disk as before when no text is in hand: the same file is not "another" file, and nothing is said of it.
	const own = await judgeDeploymentTriggers({ env: { HOME: cwd }, cwd, platform: "linux", now });
	assert.ok(!own.result.notes.some((n) => /watch collector here refuses/.test(n)));
});

test("what never takes effect is said as data, in the words a caller names an automation by, and as the lines the command prints", async () => {
	const cwd = deployment({ "triggers.json": { triggers: [LABEL] }, ".env": "GITHUB_INGEST=poll\nPOLL_REPOS=o/r\n" });
	const text = JSON.stringify({ version: 21, triggers: [{ ...LABEL, name: "Fix api" }, LABEL] });
	const { answer } = await judged(cwd, text);
	const files = { env: { HOME: cwd }, cwd, readText: (p) => readFileSync(p, "utf8"), existsSync: () => false, now };
	const never = triggersNeverOf(answer, { ...files, ruleOf: (index, entry) => `row ${index + 1}${entry.name ? ` (${entry.name})` : ""}` });
	assert.deepEqual(never.notes.map(({ reason, index, title }) => ({ reason, index, title })), [{ reason: "earlier-rule", index: 1, title: "An earlier rule always takes it" }]);
	assert.match(never.notes[0].sentence, /^Row 2 never starts: row 1 \(Fix api\) is earlier/);
	// The command line's own label by default.
	assert.match(triggersNeverOf(answer, files).notes[0].sentence, /"Fix api" \(trigger #1\)/);
	// A text that does not load proves nothing.
	assert.equal(triggersNeverOf({ ...answer, text: "{" }, files), null);
});

test("the judge finds the triggers file by a leaf: doctor re-exports the same function, and the judge's module never loads doctor", () => {
	assert.equal(doctor.triggersPath, triggersPath, "one function, so the console and doctor find the same file");
	assert.equal(triggersPath({}, "/d"), "/d/triggers.json");
	assert.equal(triggersPath({ PI_TRIGGERS_FILE: "t.json" }, "/d"), "/d/t.json");
	assert.equal(triggersPath({ PI_TRIGGERS_FILE: "" }, "/d"), "");
	// Doctor's graph reaches the model providers' SDKs, which the console's bundle must never carry.
	const source = readFileSync(new URL("../src/triggers-cli.mjs", import.meta.url), "utf8");
	assert.doesNotMatch(source, /["']\.\/doctor\.mjs["']/);
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(pkg.exports["./triggers-cli"], "./src/triggers-cli.mjs");
});
