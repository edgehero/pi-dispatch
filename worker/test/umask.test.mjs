import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { applyChange, lookAtChange, putKeptBack } from "../src/folder-apply.mjs";
import { makeFolderApply } from "../src/folder-apply-operation.mjs";
import { makeReleaseLookup, wiredHostUpgrade } from "../src/host-upgrade.mjs";
import { knownUmask } from "../src/umask.mjs";
import { folderSite, put } from "./helpers/folder-site.mjs";

// Issue #1611: Node reads the file mask by setting it to 0 and putting it back, so a read in a running worker leaves what another of its
// threads makes at that moment open to everyone on the machine. The worker reads it once, as it starts.

const ITEM = "local:ops#15";
const src = new URL("../src/", import.meta.url);

test("two Applies at one moment never read this process's file mask, and what each makes has the mask it was handed", async (t) => {
	const asked = [];
	const real = process.umask;
	t.after(() => { process.umask = real; });
	const sites = [];
	for (const n of [1, 2]) {
		const site = folderSite();
		const run = await site.clone();
		for (let i = 0; i < 20; i++) put(run.at, `new-${n}/folder-${i}/page.html`, `${i}\n`);
		await site.keep(run);
		sites.push(site);
	}
	process.umask = (...args) => { asked.push(args); return args.length === 0 ? real.call(process) : real.call(process, ...args); };
	await Promise.all(sites.map(async (site, k) => {
		const look = await lookAtChange({ root: site.store, item: ITEM, folder: site.folder });
		const got = await applyChange({ root: site.store, item: ITEM, folder: site.folder, expected: look.digest, umask: k === 0 ? 0o022 : 0o027 });
		assert.equal(got.applied, true, JSON.stringify(got));
	}));
	assert.deepEqual(asked, [], "never read, and never set");
	const modes = (at) => new Set(readdirSync(at, { recursive: true }).map((path) => statSync(join(at, path))).filter((s) => s.isFile()).map((s) => (s.mode & 0o777).toString(8)));
	assert.deepEqual([...modes(join(sites[0].folder, "new-1"))], ["644"]);
	assert.deepEqual([...modes(join(sites[1].folder, "new-2"))], ["640"]);
	for (const [k, site] of sites.entries()) for (const path of readdirSync(join(site.folder, `new-${k + 1}`))) assert.equal(statSync(join(site.folder, `new-${k + 1}`, path)).mode & 0o002, 0, path);
});

test("whoever needs the mask and was handed none fails before it does anything, and never reads it itself", async () => {
	const missing = /file mask was not handed in/;
	for (const bad of [undefined, null, "022", -1, 0o1000, 1.5]) assert.throws(() => knownUmask(bad), missing, String(bad));
	for (const good of [0, 0o022, 0o777]) assert.equal(knownUmask(good), good);
	await assert.rejects(applyChange({ root: "/nowhere", item: ITEM, folder: "/nowhere", expected: "0".repeat(64) }), missing);
	await assert.rejects(putKeptBack({ root: "/nowhere", item: ITEM, id: "x", folder: "/nowhere", expected: "0".repeat(64) }), missing);
	assert.throws(() => makeFolderApply({ tasks: {}, changesDir: "/nowhere" }), missing);
	assert.throws(() => makeReleaseLookup({ deployDir: "/nowhere" }), missing);
	assert.throws(() => wiredHostUpgrade({}, { host: "mini1", deployDir: "/nowhere", env: {} }), missing);
});

test("the worker's code reads the mask in two places: as the worker starts, before anything else, and in the console's own install command", () => {
	const reads = [];
	for (const name of readdirSync(src, { recursive: true }).filter((f) => String(f).endsWith(".mjs"))) {
		const code = readFileSync(new URL(name, src), "utf8").split("\n").filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line)).join("\n");
		// A call with nothing between its brackets, the function handed on whole, and the two ways to have it under a name of its own.
		for (const found of code.matchAll(/\bprocess\s*(?:\?\.|\.)\s*umask\b(?!\s*\(\s*[^)\s])|\bprocess\s*\[\s*["'`]umask|[{,]\s*umask\b[^;\n=(]*\}\s*=\s*process\b|from\s*["'](?:node:)?process["']/g)) reads.push(`${name}: ${found[0].replace(/\s+/g, "")}`);
	}
	assert.deepEqual(reads.sort(), ["console-install.mjs: process.umask", "start.mjs: process.umask"]);
	const start = readFileSync(new URL("start.mjs", src), "utf8");
	const body = start.slice(start.indexOf(") {\n", start.indexOf("export async function startWorker(")) + 4);
	assert.match(body.split("\n").find((line) => !/^\s*\/\//.test(line)), /^\tconst umask = process\.umask\(\);$/, "the first thing it does");
	// And what it hands on is that mask, by its own name: a number in its place would make every new file with another mode, and nothing else says so.
	const named = start.split("\n").filter((line) => !/^\s*(?:\*|\/\/|\/\*)/.test(line)).flatMap((line) => [...line.matchAll(/\bumask\b(.?)/g)].map((m) => m[1]));
	assert.deepEqual(named, [" ", "(", ",", ",", ","], "its one read, then the Apply, the machine's operations and an upgrade");
	for (const at of [/makeFolderApply\(\{[^}]*?\bumask,/, /wireMachineFn\(\{[^}]*?\bumask,/, /wiredHostUpgrade\(shared, \{.*?\bumask,/]) assert.match(start, at);
});
