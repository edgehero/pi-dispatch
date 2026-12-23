import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SHIPPED_DIRECTIVES, makeProxyOperations, rulesWithOwnLines } from "../src/machine-proxy.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS, REQ-EGRESS-ALLOWLIST): the egress proxy's rules, read again or replaced.

const packaged = readFileSync(new URL("../../deploy/egress-proxy.conf", import.meta.url), "utf8");
const directives = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));

test("every directive this release ships is on the list of shipped ones: one that is not would be kept as an operator's", () => {
	for (const line of directives(packaged)) assert.ok(SHIPPED_DIRECTIVES.includes(line), `add to SHIPPED_DIRECTIVES: ${line}`);
});

test("the shipped rules take the place of the old ones, and an operator's lines stay behind the rule they stood behind", () => {
	const lines = packaged.split("\n");
	const at = lines.findIndex((l) => l.trim() === "http_access deny blocked");
	const mine = [...lines.slice(0, at + 1), "# our own office", "acl office src 10.1.0.0/16", "http_access deny office", ...lines.slice(at + 1)].join("\n");
	assert.deepEqual(rulesWithOwnLines(mine, packaged), { text: mine, own: 2 });
	assert.deepEqual(rulesWithOwnLines(packaged, packaged), { text: packaged, own: 0 });
	// A rule an older release shipped goes, and one of today's comes.
	const older = mine.replace("logfile_rotate 0", "").replace('acl allowed dstdomain -n "', 'acl allowed dstdomain "');
	assert.deepEqual(rulesWithOwnLines(older, packaged), { text: mine, own: 2 });
	assert.deepEqual(rulesWithOwnLines(`acl first src 10.0.0.0/8\n${packaged}`, packaged), { unplaced: true }, "no place is guessed");
});

function world({ text = packaged, code = () => 0, ps = "pi-dispatch-egress-proxy\n", jobs = [] } = {}) {
	const dir = tempDir("machine-proxy-");
	mkdirSync(join(dir, "deploy"));
	const path = join(dir, "deploy", "egress-proxy.conf");
	writeFileSync(path, text);
	const calls = [];
	const run = async (_s, bin, args, input) => { calls.push({ line: [bin, ...args].join(" "), input }); return { code: code([bin, ...args].join(" "), input), stdout: args[0] === "ps" ? ps : "" }; };
	const list = { rows: jobs.map((id) => ({ id, raw: id })), jobs: jobs.map((id) => ({ id, ageSec: 1 })), jobsMore: 0 };
	const ops = makeProxyOperations({ host: "worker-a", dir, home: dir, armed: true, proxy: "pi-dispatch-egress-proxy", bins: ["docker"], jobs: () => list, packaged: () => packaged, run, sleep: async () => {}, fs, now: () => 1_800_000_000_000 });
	return { ops, path, calls, list, dir };
}
const ok = (op, phase, got) => assert.equal(validHostResult({ version: 1, id: "a".repeat(32), op, phase, ...got }), true, JSON.stringify(got));

test("proxy-reload tells the running proxy once, after it says it can read its rules", async () => {
	const w = world();
	const plan = await w.ops["proxy-reload"].plan({});
	ok("proxy-reload", "plan", plan);
	const got = await w.ops["proxy-reload"].apply({}, plan.digest);
	ok("proxy-reload", "apply", got);
	assert.equal(w.calls.filter((c) => /reconfigure/.test(c.line)).length, 1);
	const bad = world({ code: (line) => (/-k parse/.test(line) ? 1 : 0) });
	assert.equal((await bad.ops["proxy-reload"].apply({}, plan.digest)).reason, "egress-rules-refused");
	assert.equal(bad.calls.filter((c) => /reconfigure/.test(c.line)).length, 0);
	assert.equal((await world({ ps: "" }).ops["proxy-reload"].plan({})).reason, "proxy-not-running");
	assert.equal((await world({ ps: "pi-dispatch-egress-proxy-2\n" }).ops["proxy-reload"].plan({})).reason, "proxy-not-running", "by its exact name");
});

test("proxy-rules names the jobs it cuts, keeps the old file and starts the proxy again; a job more since is a stale plan", async () => {
	const w = world({ text: packaged.replace("logfile_rotate 0", ""), jobs: ["gh-1"] });
	const plan = await w.ops["proxy-rules"].plan({});
	ok("proxy-rules", "plan", plan);
	assert.deepEqual([plan.plan.added, plan.plan.jobs.map((j) => j.id)], [1, ["gh-1"]]);
	w.list.rows.push({ id: "gh-2", raw: "gh-2" });
	assert.equal((await w.ops["proxy-rules"].apply({}, plan.digest)).reason, "plan-stale");
	w.list.rows.pop();
	const got = await w.ops["proxy-rules"].apply({}, plan.digest);
	ok("proxy-rules", "apply", got);
	assert.equal(got.state, "applied");
	assert.equal(readFileSync(w.path, "utf8"), packaged);
	assert.ok(readdirSync(join(w.dir, "deploy")).some((n) => n.includes(".bak")), "the old file is beside it");
	assert.ok(w.calls.some((c) => c.line === "docker restart --time 2 pi-dispatch-egress-proxy"));
	assert.equal((await w.ops["proxy-rules"].plan({})).state, "unchanged");
});

test("proxy-rules: rules the running squid does not take are never written, and ones it dies on are put back", async () => {
	const old = packaged.replace("logfile_rotate 0", "");
	const refusedRules = world({ text: old, code: (line) => (/squid -k parse/.test(line) ? 1 : 0) });
	assert.equal((await refusedRules.ops["proxy-rules"].plan({})).reason, "egress-rules-refused");
	assert.equal(readFileSync(refusedRules.path, "utf8"), old);
	let w;
	w = world({ text: old, code: (line) => (/-k check/.test(line) && readFileSync(w.path, "utf8") === packaged ? 1 : 0) });
	const got = await w.ops["proxy-rules"].apply({}, (await w.ops["proxy-rules"].plan({})).digest);
	ok("proxy-rules", "apply", got);
	assert.deepEqual([got.state, got.reason], ["partial", "egress-rules-refused"]);
	assert.equal(readFileSync(w.path, "utf8"), old, "it runs on what it ran on");
	assert.equal(w.calls.filter((c) => /docker restart/.test(c.line)).length, 2);
});
