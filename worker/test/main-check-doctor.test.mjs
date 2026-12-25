import assert from "node:assert/strict";
import { test } from "node:test";
import { mainCheckChecks, mainCheckNetworkChecks, mainChecksOf } from "../src/main-check-doctor.mjs";
import { parseTriggersDocument, TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

// Issue #1581: what doctor says of After a merge before anything fails.
const FIXER = { on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", provider: "openai", model: "gpt-x" } };
const MAIN = { on: { type: "after_merge", id: "works", paths: ["src/**"] }, run: { kind: "github", repository: "acme/web", flow: "smoke", task: "Test it.", main: { fix: "pi:fix", status: true } } };
const read = (triggers) => { const parsed = parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers }), "t").triggers; return { checks: mainChecksOf(parsed, (_t, i) => `automation ${i}`), entries: parsed }; };
const SHOP = [{ id: "shop", members: ["github:Acme/Web"] }];

test("whether what fixes main can start is said from the two files, and a projects file nobody could read is no verdict", () => {
	const said = (triggers, projects) => mainCheckChecks({ ...read(triggers), projects });
	const [fine] = said([MAIN, FIXER], SHOP);
	assert.deepEqual([fine.ok, fine.label], [true, "automation 0: when acme/web stops working, the automation for pi:fix fixes it"]);
	for (const [triggers, projects, words] of [[[MAIN, FIXER], [], /is in no project/], [[MAIN], SHOP, /no label automation of acme\/web starts on pi:fix/], [[MAIN, { ...FIXER, off: true }], SHOP, /pi:fix/]]) {
		const [line] = said(triggers, projects);
		assert.deepEqual([line.ok, line.warn], [false, true]);
		assert.match(line.label, words);
		assert.match(line.fix, /After a merge/);
	}
	assert.deepEqual(said([MAIN], null), []);
	assert.deepEqual(said([{ ...MAIN, run: { ...MAIN.run, main: {} } }], []), [], "nobody asked for a fix");
	assert.deepEqual(read([FIXER]).checks, []);
});

test("the App's right to write the word is read, once a repository, and only where an automation asks for it on an App", async () => {
	const app = { GITHUB_AUTH_SOURCE: "app", GITHUB_APP_ID: "1", GITHUB_APP_INSTALLATION_ID: "2", GITHUB_APP_PRIVATE_KEY_PATH: "/key.pem" };
	const asked = [];
	const run = (granted, { env = app, triggers = [MAIN, { ...MAIN, on: { ...MAIN.on, id: "two" } }], ...more } = {}) => mainCheckNetworkChecks({ env, checks: read(triggers).checks, fileExists: () => true, makeAuth: async () => ({ grantOn: async (repo) => { asked.push(repo); return typeof granted === "function" ? granted() : granted; } }), ...more });
	assert.deepEqual((await run({ statuses: "write" })).map((c) => c.ok), [true]);
	assert.deepEqual(asked, ["acme/web"]);
	const [lacks] = await run({ contents: "write" });
	assert.deepEqual([lacks.ok, lacks.warn], [false, true]);
	assert.match(lacks.label, /no Commit statuses permission on acme\/web/);
	assert.match((await run(() => { throw new Error("down"); }))[0].label, /is not known/);
	assert.match((await run(() => new Promise(() => {}), { deadlineMs: 5 }))[0].label, /is not known/);
	asked.length = 0;
	assert.deepEqual(await run(null, { env: { GITHUB_AUTH_SOURCE: "gh" } }), []);
	assert.deepEqual(await run(null, { triggers: [{ ...MAIN, run: { ...MAIN.run, main: { fix: "pi:fix" } } }] }), []);
	assert.deepEqual(asked, []);
	const many = Array.from({ length: 7 }, (_, i) => ({ ...MAIN, on: { ...MAIN.on, id: `m${i}` }, run: { ...MAIN.run, repository: `acme/r${i}` } }));
	const lines = await run({ statuses: "write" }, { triggers: many });
	assert.deepEqual([lines.length, lines.at(-1).label], [6, "after a merge: 2 more repositories not checked (doctor reads at most 5)"]);
});
