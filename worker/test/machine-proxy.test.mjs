import assert from "node:assert/strict";
import { test } from "node:test";
import * as fs from "node:fs";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SHIPPED_RULES, makeProxyOperations, rulesWithOwnLines } from "../src/machine-proxy.mjs";
import { validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361 (INT-HOST-REQUESTS, REQ-EGRESS-ALLOWLIST): the egress proxy's rules, read again or replaced.

const packaged = readFileSync(new URL("../../deploy/egress-proxy.conf", import.meta.url), "utf8");
const directives = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));

const shape = (since) => SHIPPED_RULES.find((r) => r.since === since);
/** The file as release `since` shipped it, by its rules and the comment it is known by. */
const from = (since) => [shape(since).says, ...shape(since).rules, ""].join("\n");
const merged = (text) => rulesWithOwnLines(text, packaged);

test("the rules this release ships are the last shape on the list, and every shape is told from the ones before it", () => {
	assert.deepEqual(directives(packaged), [...SHIPPED_RULES.at(-1).rules], "a changed directive is a new shape: SHIPPED_RULES");
	assert.ok(packaged.split("\n").includes(SHIPPED_RULES.at(-1).says));
	assert.equal(new Set(SHIPPED_RULES.map((r) => r.says)).size, SHIPPED_RULES.length);
	for (const r of SHIPPED_RULES) {
		const got = merged(from(r.since));
		assert.equal(got.text, packaged, `${r.since} as shipped becomes this release's`);
		assert.equal(got.own, 0);
	}
});

test("the shipped rules take the place of the old ones, and an operator's lines stay behind the rule they stood behind", () => {
	const lines = packaged.split("\n");
	const at = lines.findIndex((l) => l.trim() === "http_access deny blocked");
	const mine = [...lines.slice(0, at + 1), "# our own office", "acl office src 10.1.0.0/16", ...lines.slice(at + 1, at + 2), "http_access deny office", ...lines.slice(at + 2)].join("\n");
	assert.deepEqual(merged(mine), { text: mine, own: 2, fresh: [], gone: [] });
	const old = from("5.4.0").replace("http_access allow allowed\n", "http_access allow allowed\nacl night time 00:00-05:00\nhttp_access deny night\n");
	const got = merged(old);
	const now = directives(got.text);
	assert.deepEqual(now.slice(now.indexOf("http_access allow allowed"), now.indexOf("http_access allow allowed") + 4), ["http_access allow allowed", "acl night time 00:00-05:00", "http_access deny night", "http_access deny !job_host !job_any"]);
	assert.ok(got.fresh.includes("http_access allow CONNECT SSL_ports") && got.fresh.includes("http_access deny blocked"));
	assert.deepEqual(merged(from("1.1.0")).gone, ['acl allowed dstdomain "/etc/pi-dispatch/allowlist.conf"']);
	assert.deepEqual(merged(`acl first src 10.0.0.0/8\n${packaged}`), { unplaced: true }, "no place is guessed");
	assert.deepEqual(merged(from("5.4.0").replace("http_access deny all", "acl blocked dstdomain .x.com\nhttp_access deny all")), { unplaced: true }, "a name the new rules give something else");
});

test("a shipped rule an operator took out, narrowed or moved is theirs: named, and never put back", () => {
	const without = (text, line) => text.split("\n").filter((l) => l !== line).join("\n");
	for (const { since, rules } of SHIPPED_RULES) for (const line of rules) assert.deepEqual(merged(without(from(since), line)), { yours: [line] }, `${since}: ${line}`);
	assert.deepEqual(merged(from("5.9.0").replace("http_access allow CONNECT SSL_ports", "# http_access allow CONNECT SSL_ports").replace("http_access allow !CONNECT Safe_ports", "#http_access allow !CONNECT Safe_ports").replace("http_access allow CONNECT allowed", "http_access allow CONNECT allowed office")), { yours: ["http_access allow CONNECT allowed", "http_access allow CONNECT SSL_ports", "http_access allow !CONNECT Safe_ports"] });
	const moved = without(from("5.4.0"), "http_access deny CONNECT !SSL_ports").replace("http_access allow allowed\n", "http_access allow allowed\nhttp_access deny CONNECT !SSL_ports\n");
	assert.deepEqual(merged(moved), { yours: ["http_access deny CONNECT !SSL_ports"] });
	assert.deepEqual(merged(directives(from("5.4.0")).join("\n")), { unknown: true }, "nothing says which release it came from");
	assert.deepEqual(merged(from("5.4.0").replace("http_access allow allowed\n", "if 0\nhttp_access allow allowed\nendif\n")), { unknown: true }, "a part that never holds");
	assert.deepEqual(merged(from("5.4.0").replace("http_access allow allowed\n", "http_access deny allowed \\\nhttp_access allow allowed\n")), { unknown: true }, "a line that is the end of another");
});

test("no access rule of an operator's comes before the two blocks, wherever it stood (issue #1416)", () => {
	const got = directives(merged(from("5.4.0").replace("http_access deny allowed to_host_local", "acl office src 10.1.0.0/16\nhttp_access allow office\nhttp_access deny allowed to_host_local")).text);
	assert.ok(got.indexOf("acl office src 10.1.0.0/16") < got.indexOf("http_access allow office"));
	assert.equal(got.indexOf("http_access allow office"), got.indexOf("http_access deny !job_clear") + 1);
	assert.ok(got.indexOf("http_access deny blocked") < got.indexOf("http_access allow office"));
	for (const text of SHIPPED_RULES.map((r) => merged(from(r.since)).text)) assert.deepEqual(directives(text).filter((l) => l.startsWith("http_access")).slice(0, 2), ["http_access deny blocked", "http_access deny !job_clear"]);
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
	const w = world({ text: from("5.4.0"), jobs: ["gh-1"] });
	const plan = await w.ops["proxy-rules"].plan({});
	ok("proxy-rules", "plan", plan);
	assert.deepEqual([plan.plan.added, plan.plan.jobs.map((j) => j.id)], [26, ["gh-1"]]);
	assert.ok(plan.plan.fresh.includes("http_access allow CONNECT SSL_ports"), "each new rule in full");
	assert.equal(plan.plan.fresh.length, 17);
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

test("proxy-rules: a file whose shipped rules were narrowed is left, and each such rule is named", async () => {
	const mine = from("5.4.0").replace("http_access allow allowed\n", "");
	const w = world({ text: mine });
	const got = await w.ops["proxy-rules"].plan({});
	ok("proxy-rules", "plan", got);
	assert.deepEqual([got.state, got.reason, got.plan.yours], ["refused", "proxy-rules-yours", ["http_access allow allowed"]]);
	assert.equal((await w.ops["proxy-rules"].apply({}, "0".repeat(64))).reason, "proxy-rules-yours");
	assert.equal(readFileSync(w.path, "utf8"), mine);
	assert.ok(!w.calls.some((c) => /restart/.test(c.line)));
	assert.equal((await world({ text: "http_port 3128\n" }).ops["proxy-rules"].plan({})).reason, "proxy-rules-unknown");
});

test("proxy-rules: rules the running squid does not take are never written, and ones it dies on are put back", async () => {
	const old = from("5.4.0");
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
