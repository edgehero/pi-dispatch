import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { egressListsCheck } from "../src/egress-lists-doctor.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1416 (REQ-EGRESS-ALLOWLIST): what doctor says of the egress lists in the running proxy.

function check(answer, { blocklist = "# none\n", ...o } = {}) {
	const dir = tempDir("lists-doctor-");
	if (blocklist !== null) writeFileSync(join(dir, "egress-blocklist.conf"), blocklist);
	const asked = [];
	return egressListsCheck({ bin: "docker", proxy: "pi-dispatch-egress-proxy", dir, held: async (a) => (asked.push(a), answer), run: async () => ({ code: 0, stdout: "" }), ...o }).then((c) => ({ ...c, asked }));
}

test("a proxy that holds the lists is said to, with this folder's own blocklist asked for", async () => {
	const c = await check({ held: true }, { blocklist: "ads.example\n" });
	assert.equal(c.ok, true);
	assert.match(c.label, /^Egress lists hold in pi-dispatch-egress-proxy: .*what it refuses is recorded\. .*egress-allowlist\.conf.*not reloaded.*cannot be seen/);
	assert.equal(c.asked[0].blocklist, "ads.example\n");
	assert.equal((await check({ held: false, why: "blocklist" }, { blocklist: null })).asked[0].blocklist, null);
});

test("with Any site on, a proxy that can hold such a job says so, and an older one is a warning that says what those jobs reach (issue #1876)", async () => {
	const able = await check({ held: true, anySite: true }, { anySite: ["web"] });
	assert.equal(able.ok, true);
	assert.match(able.label, /\. Project web has Any site on, and this proxy holds its jobs to the public internet and to what nobody blocks$/);
	const older = await check({ held: true }, { anySite: ["web", "shop"] });
	assert.deepEqual([older.ok, older.warn], [false, true]);
	assert.match(older.label, /\. 2 projects have Any site on, .*so their jobs here reach only what the lists allow$/);
	assert.match(older.fix, /^`pi-dispatch up`/);
	assert.match((await check({ held: true }, { anySite: ["web"], custom: true })).fix, /your own proxy/);
	assert.doesNotMatch((await check({ held: true, anySite: true })).label, /Any site/, "nobody asked for it");
});

test("an older proxy is a warning that says not recorded and names up, and a failure once everyone's list blocks a host", async () => {
	const c = await check({ held: false, why: "rules" });
	assert.deepEqual([c.ok, c.warn], [false, true]);
	assert.match(c.label, /do not hold in pi-dispatch-egress-proxy: its rules are from before the lists, or were edited\. What it refuses is not recorded, and a job whose project or automation adds or blocks a host is refused/);
	assert.match(c.fix, /`pi-dispatch up` .* recreates the proxy once; that ends the connections of jobs that run now/);
	const blocked = await check({ held: false, why: "not-loaded" }, { blocklist: "ads.example\n", prefix: "podman: " });
	assert.equal(blocked.warn, undefined);
	assert.match(blocked.label, /^podman: .*every job here is refused \(egress-lists-unenforced\), since egress-blocklist\.conf blocks a host/);
	assert.doesNotMatch(blocked.label, /ads\.example/);
	assert.match((await check({ held: false, why: "rules" }, { custom: true })).fix, /your own proxy/);
	const unread = await check({ unread: true });
	assert.deepEqual([unread.ok, unread.warn], [false, true]);
});

test("everyone's list that cannot be read fails loudly and says that jobs run, before the proxy is asked", async () => {
	const dir = tempDir("lists-doctor-");
	mkdirSync(join(dir, "egress-blocklist.conf"));
	const c = await egressListsCheck({ bin: "docker", proxy: "p", dir, prefix: "podman: ", held: async () => assert.fail("asked"), run: async () => ({}) });
	assert.deepEqual([c.ok, c.warn], [false, undefined]);
	assert.match(c.label, /^podman: Everyone's blocked hosts cannot be read: egress-blocklist\.conf in this folder is a folder, not a file, so it blocks nothing\. Jobs run all the same/);
	assert.match(c.fix, /`rmdir egress-blocklist\.conf`.*`pi-dispatch init`.*`pi-dispatch up`/);
	const denied = await egressListsCheck({ bin: "docker", proxy: "p", dir, readFileSync: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } });
	assert.match(denied.label, /did not open \(EACCES\), so whether it holds is not known/);
});

test("a list changed by hand and not reloaded, and a helper from before the lists, are each said with what mends it", async () => {
	const stale = await check({ held: false, why: "stale" }, { blocklist: "ads.example\n" });
	assert.match(stale.label, /egress-blocklist\.conf was changed after squid last read it\. What was blocked since may still be open, and every job here is refused/);
	assert.match(stale.fix, /^reload it: `docker exec pi-dispatch-egress-proxy squid -k parse && docker exec pi-dispatch-egress-proxy squid -k reconfigure`/);
	const helper = await check({ held: false, why: "helper" });
	assert.deepEqual([helper.ok, helper.warn], [false, undefined], "no request passes, whatever the lists hold");
	assert.match(helper.label, /refuses every request.*Every job here is refused before it starts \(egress-helper-outdated\)/);
	assert.match(helper.fix, /pi-dispatch up/);
});
