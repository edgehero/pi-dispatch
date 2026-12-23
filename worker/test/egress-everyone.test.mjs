import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { editListText, makeEveryoneLists } from "../src/egress-everyone.mjs";
import { coveringEntry } from "../src/egress-names.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1416 (INT-HOST-REQUESTS `egress-lists`, REQ-EGRESS-ALLOWLIST): everyone's lists changed on one host.

const PROXY = "pi-dispatch-egress-proxy";
const add = (names, list = "allow") => ({ list, change: "add", names });
const remove = (names, list = "allow") => ({ list, change: "remove", names });

/** Whether squid takes a list: measured on 6.13, a name before the wider one that covers it, or a name beside itself with a dot, ends it. */
const squidTakes = (text) => {
	const entries = text.split("\n").map((l) => l.replace(/(^|\s)#.*$/, "").trim()).filter(Boolean);
	return entries.every((entry, i) => entries.every((other, k) => i === k || !(other.startsWith(".") && (entry === other.slice(1) || (i < k && entry !== other && entry.endsWith(other))))));
};

test("a change to a list never leaves two entries squid would end on, and keeps every comment and other line", () => {
	const text = "# models\napi.example.com   # ours\n\nwww.files.test\nfiles.test\n";
	const wider = editListText(text, add([".files.test", "a.files.test"]));
	assert.deepEqual(wider, { text: "# models\napi.example.com   # ours\n\n.files.test\n", changed: [".files.test"], covered: [{ name: "a.files.test", by: ".files.test" }], folded: ["www.files.test", "files.test"] });
	assert.equal(squidTakes(wider.text), true);
	assert.equal(squidTakes(`${text}.files.test\n`), false, "appended beside them it would end squid");
	// Two names of one request, the narrower first: the wider one takes its place, and it is not listed as an entry lost.
	const both = editListText("", add(["x.files.test", ".files.test"]));
	assert.deepEqual([both.text, both.folded], [".files.test\n", []]);
	assert.equal(editListText("a.test", add(["b.test"])).text, "a.test\nb.test\n", "a file without its last newline");
	assert.deepEqual(editListText(text, add(["api.example.com"])).changed, []);
	// A removal takes the entry itself, in any case, and says what still covers the name.
	assert.deepEqual(editListText("API.example.com\n.example.com\n", remove(["api.example.com", "gone.test"])), { text: ".example.com\n", changed: ["api.example.com"], covered: [{ name: "api.example.com", by: ".example.com" }], folded: [] });
	assert.equal(coveringEntry([".example.com"], ".a.example.com"), ".example.com");
	assert.equal(coveringEntry(["example.com"], ".example.com"), null);
});

/** A deployment folder and a runtime whose proxy sees `state.seen` (the folder's own file unless set) and answers as told. */
function host({ allow = "api.example.com\n", block = "# none\n", running = ["docker"], held = { held: true }, bins = ["docker"], ...rest } = {}) {
	const dir = tempDir("egress-everyone-");
	writeFileSync(join(dir, "egress-allowlist.conf"), allow);
	if (block !== null) writeFileSync(join(dir, "egress-blocklist.conf"), block);
	const calls = [];
	const logs = [];
	const locks = { taken: 0, released: 0 };
	const state = { running, held, parse: 0, reconfigure: 0, ps: 0, stale: false };
	const run = async (_s, bin, args) => {
		if (args[0] === "ps") return { code: state.ps, stdout: state.running.includes(bin) ? `other-${PROXY}\n${PROXY}\n` : `other-${PROXY}\n` };
		if (args.at(-1).endsWith("exec squid -k reconfigure")) {
			// Never before the second after the file's own time, which is what proves that squid read it.
			calls.push(`${bin} exec ${/while \[ "\$\(date \+%s\)" -le (\d+) \]/.exec(args.at(-1))[1]} reconfigure`);
			return { code: state.reconfigure, stdout: "" };
		}
		calls.push([bin, args[0], ...args.slice(-1)].join(" "));
		if (args[2] === "sh") {
			const file = args.at(-1).includes("blocklist") ? "egress-blocklist.conf" : "egress-allowlist.conf";
			return { code: 0, stdout: `${createHash("sha256").update(state.stale ? "old" : readFileSync(join(dir, file))).digest("hex")}  -\n` };
		}
		return { code: state[args.at(-1)], stdout: "" };
	};
	const ops = makeEveryoneLists({ host: "mini2", dir, armed: true, proxy: PROXY, bins, held: async () => state.held, run, log: (event, fields) => logs.push([event, fields]), lock: () => ((locks.taken += 1), { release: () => (locks.released += 1) }), ...rest });
	const text = (list) => readFileSync(join(dir, `egress-${list}list.conf`), "utf8");
	return { dir, ops, calls, logs, state, locks, text };
}
/** One Confirm: the plan, then the apply with its digest; each answer held to the contract's own shape. */
async function confirm(h, input) {
	const valid = (phase, answer) => assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "egress-lists", phase, ...answer }), true, JSON.stringify(answer));
	assert.deepEqual(hostInputOf("egress-lists", input), input);
	const plan = await h.ops.plan(input);
	valid("plan", plan);
	if (plan.state !== "planned") return { plan };
	const answer = await h.ops.apply(input, plan.digest);
	valid("apply", answer);
	return { plan, answer };
}

test("one Confirm writes every name, has squid take the rules first, and reads them once", async () => {
	const h = host({ running: ["docker", "podman"], bins: ["docker", "podman"] });
	const { plan, answer } = await confirm(h, add(["files.example.com", ".mirror.example"]));
	assert.deepEqual(plan.plan, { list: "allow", change: "add", names: ["files.example.com", ".mirror.example"], covered: [], folded: [], shut: [], proxies: ["docker", "podman"] });
	assert.deepEqual([answer.state, answer.effects], ["applied", ["write-egress-list", "reload-egress"]]);
	assert.equal(h.text("allow"), "api.example.com\nfiles.example.com\n.mirror.example\n");
	const own = h.calls.filter((c) => c.startsWith("docker exec")).map((c) => c.split(" ").at(-1));
	assert.deepEqual(own.slice(-2), ["parse", "reconfigure"]);
	assert.equal(own.filter((c) => c === "reconfigure").length, 1);
	assert.ok(h.calls.includes(`docker exec ${Math.floor(statSync(join(h.dir, "egress-allowlist.conf")).mtimeMs / 1000)} reconfigure`));
	assert.deepEqual(h.locks, { taken: 1, released: 1 });
	assert.deepEqual(h.logs, [["egress_lists_changed", { list: "allow", change: "add", names: 2, proxies: 2 }]], "counts and no host");
});

test("an unchanged list writes nothing, and a name everyone blocks is said to stay shut", async () => {
	const h = host({ allow: ".example.com\n", block: ".shut.example\n" });
	assert.deepEqual((await confirm(h, add(["a.example.com"]))).plan.plan.covered, [{ name: "a.example.com", by: ".example.com" }]);
	assert.equal((await h.ops.plan(add(["a.example.com"]))).state, "unchanged");
	assert.deepEqual((await h.ops.plan(add(["x.shut.example"]))).plan.shut, ["x.shut.example"]);
	assert.equal(h.text("allow"), ".example.com\n");
	assert.equal(host({ block: null }).ops.plan(add(["a.test"])).constructor, Promise, "a deployment from before the blocklist still takes an allow");
	assert.equal((await host({ block: null }).ops.plan(add(["a.test"]))).state, "planned");
});

test("a block is refused while a running proxy does not hold the blocklist, and an allow is not", async () => {
	const h = host({ held: { held: false, why: "rules" } });
	assert.deepEqual(await h.ops.plan(add(["ads.example"], "block")), { state: "refused", reason: "egress-lists-unheld" });
	assert.equal((await h.ops.plan(add(["a.test"]))).state, "planned");
	h.state.held = { unread: true };
	assert.equal((await h.ops.plan(add(["ads.example"], "block"))).reason, "unavailable");
	// A hand's edit squid has not read: the reload of this change reads it.
	h.state.held = { held: false, why: "stale" };
	assert.equal((await h.ops.plan(add(["ads.example"], "block"))).state, "planned");
	h.state.held = { held: true };
	assert.equal((await confirm(h, add(["ads.example"], "block"))).answer.state, "applied");
	assert.equal(h.text("block"), "# none\nads.example\n");
	assert.deepEqual(h.text("allow"), "api.example.com\n");
});

test("a file squid does not take, or the proxy does not see, is put back as it was and never read", async () => {
	for (const [set, reason] of [[{ parse: 1 }, "egress-rules-refused"], [{ stale: true }, "egress-mount-stale"], [{ parse: null }, "unavailable"]]) {
		const h = host();
		Object.assign(h.state, set);
		assert.equal((await confirm(h, add(["a.test"]))).answer.reason, reason);
		assert.equal(h.text("allow"), "api.example.com\n", reason);
		assert.equal(h.calls.some((c) => c.endsWith("reconfigure")), false, reason);
		assert.equal(h.locks.released, 1);
	}
});

test("a failed read of the new file, a failed write and a file that cannot be put back are each said as they are", async () => {
	const late = host();
	late.state.reconfigure = 1;
	const { answer } = await confirm(late, add(["a.test"]));
	assert.deepEqual([answer.state, answer.reason, answer.effects], ["partial", "egress-reload-failed", ["write-egress-list"]]);
	assert.equal(late.text("allow"), "api.example.com\na.test\n");
	const denied = host({ write: () => { throw Object.assign(new Error("no"), { code: "EACCES" }); } });
	assert.deepEqual((await confirm(denied, add(["a.test"]))).answer, { state: "refused", reason: "egress-file-unwritable" });
	const full = host({ write: () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); } });
	assert.deepEqual((await confirm(full, add(["a.test"]))).answer.state, "partial", "the file may be empty, so it is not called unchanged");
	assert.equal(full.logs[0][0], "egress_lists_file_broken");
});

test("nothing is written from an old preview, with the lock held, where no policy runs, or while a runtime does not answer", async () => {
	const h = host();
	const plan = await h.ops.plan(add(["a.test"]));
	writeFileSync(join(h.dir, "egress-allowlist.conf"), "someone.else.test\n");
	assert.equal((await h.ops.apply(add(["a.test"]), plan.digest)).reason, "plan-stale");
	assert.equal(h.text("allow"), "someone.else.test\n");
	const locked = host({ lock: () => ({ refusal: "setup-busy" }) });
	assert.equal((await confirm(locked, add(["a.test"]))).answer.reason, "setup-busy");
	assert.equal((await host({ armed: false }).ops.plan(add(["a.test"]))).reason, "egress-off");
	const down = host();
	down.state.ps = 1;
	assert.equal((await down.ops.plan(add(["a.test"]))).reason, "unavailable", "never written as though no proxy ran");
	const none = host({ running: [] });
	const { answer } = await confirm(none, add(["ads.example"], "block"));
	assert.deepEqual([answer.state, answer.effects], ["applied", ["write-egress-list"]], "a stopped proxy reads it when it starts");
});

test("the request holds names alone, and the host judges an added one by the lists' own rule", async () => {
	for (const bad of [{}, add([]), add(["a.test", "a.test"]), add(["A.test"]), add(["a.test\nb.test"]), add(["a.test/x"]), add(["a.test"], "everyone"), { ...add(["a.test"]), path: "/etc" }, { ...add(["a.test"]), change: "set" }, add(Array.from({ length: 33 }, (_, i) => `h${i}.test`)), add([["a.test"]])]) assert.equal(hostInputOf("egress-lists", bad), null, JSON.stringify(bad).slice(0, 60));
	const h = host({ allow: "10.0.0.7\n" });
	for (const name of ["10.0.0.7", "intranet", ".com", "host.docker.internal"]) assert.equal((await h.ops.plan(add([name]))).reason, "invalid-request", name);
	assert.equal((await h.ops.plan(remove(["10.0.0.7"]))).state, "planned", "what a file holds by hand can be taken out");
	const ops = makeHostOperations({ host: "mini2", everyoneLists: h.ops });
	assert.equal((await ops.plan("egress-lists", add(["a.test"]))).state, "planned");
	assert.equal((await makeHostOperations({ host: "mini2" }).plan("egress-lists", add(["a.test"]))).reason, "unsupported");
	assert.equal(existsSync(join(h.dir, "egress-allowlist.conf")), true);
});
