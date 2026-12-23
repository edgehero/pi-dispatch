import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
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
	assert.match(c.label, /^Egress lists hold in pi-dispatch-egress-proxy: .*what it refuses is recorded$/);
	assert.equal(c.asked[0].blocklist, "ads.example\n");
	assert.equal((await check({ held: false, why: "blocklist" }, { blocklist: null })).asked[0].blocklist, null);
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
