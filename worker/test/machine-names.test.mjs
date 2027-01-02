import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { MACHINE_BOUND } from "../src/machine-contract.mjs";
import { NAME_FILES, NAME_KEYS, NAME_QUEUES, fleetUpgrading, hostChangingKey, markChanging, mergeBound } from "../src/machine-names.mjs";

// Issue #1361 (DES-MACHINE-LEAVES-NOTHING-UNREAD): every key that carries a machine's name is in the one table a rename and a
// retirement work from. This reads the source, so a key added elsewhere fails here until somebody says what becomes of it.

const NAMES = /^(?:host|hostName|name|worker|workerName|h|config\.workerName|row\.host|data\.host|request\.host|known\.host|claim\.host|record\.host|v\.host|deps\.host|entry\.host|ownerHost|q)$/;
/** The families whose keys are a machine's by their first word, whatever the code calls the name. */
const SPACES = /^(?:host|doctor|updates|skills|receiver|poller|hook|sandbox)$/;
/** A key by a name that is no machine's, or that only looks like a key. Each with why. */
const NOT_A_MACHINE = {
	"updates:canary": "a package's name and version, one row for the fleet",
	local: "a folder task's item", "resident:roadmap": "a resident's name", "resident:views": "a resident's name", "resident:notes": "a resident's name", resident: "who proposed a note, in the note", "skills:repo": "a repository's",
	"sandbox:end": "a session's own number", "sandbox:ended": "a session's own number",
};
const read = (dirs) => dirs.flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).filter((f) => f.endsWith(".mjs")).map((f) => [f, readFileSync(new URL(dir + f, import.meta.url), "utf8")]));
const src = read(["../src/", "../../receiver/src/"]);
/** Whoever writes to Valkey: the console and the gateway too. */
const everywhere = [...src, ...read(["../../admin/src/", "../../admin/src/console/", "../../gateway/src/"])];

/** Every template that starts as a key and continues with a value: `[family, value, file]`. */
function keysInSource(files = src) {
	const found = [];
	for (const [file, text] of files) for (const m of text.matchAll(/`([a-z][a-z-]*(?::[a-z][a-z-]*)*):\$\{([^}`]+)\}/g)) found.push([m[1], m[2].trim(), file]);
	return found;
}

/** What a machine is called where the name alone does not say it is one: by the word before the dot. */
const HOSTS = /^(?:host|hostName|worker|workerName|h|h\.name|host\.name|self|m\.host|p\.host|params\.host|query\.host|config\.workerName|row\.host|data\.host|request\.host|known\.host|claim\.host|record\.host|v\.host|deps\.host|entry\.host|ownerHost|journal\.(?:from|to|host))$/;
/**
 * The other ways a key can be built from a name: a constant before it in a template, a `+`, and a function that builds it. Each is
 * `[how, file]`, `how` with the constant's own text where the source says it.
 */
function builtOtherwise(files) {
	const texts = new Map();
	for (const [, text] of files) for (const m of text.matchAll(/const ([A-Z][A-Z0-9_]*) = ["'`]([a-z][a-z:-]*)["'`]/g)) texts.set(m[1], m[2]);
	const word = (name) => texts.get(name) ?? name;
	const found = [];
	for (const [file, text] of files) {
		for (const m of text.matchAll(/\$\{([A-Za-z_][\w.]*)\}([:@]?)\$\{([^}`]+)\}/g)) if (HOSTS.test(m[3].trim())) found.push([`${word(m[1])}${m[2]}<name>`, file]);
		for (const m of text.matchAll(/(?:["'`]([a-z][a-z:-]*:)["'`]|\b([A-Z][A-Z0-9_]{2,}))\s*\+\s*([A-Za-z_.]+)/g)) if (HOSTS.test(m[3])) found.push([`${m[1] ?? word(m[2])}<name>`, file]);
		for (const m of text.matchAll(/(?<!function )\b([a-z]\w*(?:Key|Channel|QueueName))\(\s*([A-Za-z_.]+)\s*[,)]/g)) if (HOSTS.test(m[2])) found.push([`${m[1]}()`, file]);
	}
	return found;
}
/** Each of those, by what it is: a builder of the table's, or why a rename has nothing to do with it. */
const BUILT = {
	...Object.fromEntries([...NAME_KEYS, ...NAME_QUEUES].filter((k) => k.of).map((k) => [`${k.of.name}()`, "the table's"])),
	"hostRetiredKey()": "host:retired", "hostRenamedKey()": "host:renamed", "residentAuditCopyKey()": "resident:audit", "hostLoginKey()": "host:login", "hostLoginNowKey()": "host:login-now", "hostRequestSlotKey()": "host:req:pending", "hostRequestResultKey()": "host:req:result",
	"sandboxPrepareSlotKey()": "sandbox:prepare:pending", "sandboxSessionKey()": "sandbox:shell", "sandboxNoticeKey()": "sandbox:notice", "consumerQueueName()": "the machine's own queue",
	"approvalDueKey()": "work bound to the machine: both are refused while it holds any",
	"pi-jobs@<name>": "the machine's own queue",
	"artifacts:request:<name>": "a channel: nothing is kept", "folder-change:request:<name>": "a channel: nothing is kept", "history:request:<name>": "a channel: nothing is kept",
	"id:<name>": "a field of a day of refused hosts, which goes with its day: what happened, under the name the machine had",
	"name@<name>": "a word on a page", "p.schedulerId@<name>": "a word on a page",
};

test("a key built from a machine's name any other way is one of the table's too, whoever writes it", () => {
	const strange = (files) => [...new Set(builtOtherwise(files).filter(([how]) => !(how in BUILT)).map(([how, file]) => `${how} in ${file}`))];
	assert.deepEqual(strange(everywhere), [], "say in machine-names.mjs what a rename and a retirement do with each");
	const there = new Set(builtOtherwise(everywhere).map(([how]) => how));
	assert.deepEqual(Object.entries(BUILT).filter(([how, why]) => why !== "the table's" && !there.has(how)).map(([how]) => how), [], "nothing is excused that is not there");
	// Each way, as somebody would write it next: caught in any of the folders.
	const next = "const NEW_PREFIX = \"host:new:\";\nredis.set(`${NEW_PREFIX}${host}`);";
	for (const text of [next, "const NEW_PREFIX = \"host:new:\";\nredis.set(NEW_PREFIX + host);", "redis.set(\"host:new:\" + h.name);", "redis.set(hostNewKey(config.workerName));", "queue(`${NEW}@${request.host}`);"]) assert.equal(strange([...everywhere, ["next.mjs", text]]).length, 1, text);
	assert.equal(keysInSource([["next.mjs", "redis.set(`host:new:${host}`)"]]).length, 1);
});

test("every key with a machine's name in it is in the table, with what becomes of it", () => {
	const known = new Set(NAME_KEYS.map((k) => k.family));
	const missing = keysInSource(everywhere).filter(([family, value, file]) => src.some(([f]) => f === file) || HOSTS.test(value)).filter(([family, value]) => (SPACES.test(family.split(":")[0]) || NAMES.test(value)) && !known.has(family) && !(family in NOT_A_MACHINE));
	assert.deepEqual([...new Set(missing.map(([family, value, file]) => `${family}:\${${value}} in ${file}`))], [], "say in machine-names.mjs what a rename and a retirement do with each");
});

test("and nothing is in the table that the code no longer writes", () => {
	const there = new Set(keysInSource().map(([family]) => family));
	const text = src.map(([, t]) => t).join("\n");
	for (const { family } of NAME_KEYS) assert.ok(there.has(family) || text.includes(`"${family}:`) || text.includes(`\`${family}:`), `${family} is written nowhere`);
	assert.equal(new Set(NAME_KEYS.map((k) => k.family)).size, NAME_KEYS.length);
	for (const { family, fate, of } of NAME_KEYS) {
		assert.ok(["moved", "removed", "expires", "holds", "kept", "shared"].includes(fate), family);
		if (["moved", "removed", "holds"].includes(fate)) assert.equal(of("worker-a"), `${family}:worker-a`, "its builder is the one the code uses");
	}
});

test("every queue of one machine is in the table", () => {
	const built = new Set();
	for (const [, text] of src) for (const m of text.matchAll(/`(\$\{[A-Z_]+\}|pi-[a-z-]+)@\$\{/g)) built.add(m[1] === "${QUEUE}" ? "pi-jobs" : m[1]);
	assert.equal(built.size, NAME_QUEUES.length, [...built].join(", "));
	assert.deepEqual(NAME_QUEUES.map((q) => q.of("worker-a")), ["pi-jobs@worker-a", "pi-sandbox-prepare@worker-a", "pi-host-requests@worker-a"]);
});

/** What a worker, a receiver or the command compares with this machine's own name: a file's field by its row in `NAME_FILES`, or what else it is. */
const COMPARED = {
	"auth-connections.json ownerHost": ["entry.ownerHost", "row.ownerHost", "one.ownerHost"], "mcp.json mcpServers.*.signIn.host": ["server.signIn.host", "signIn.host"],
	"triggers.json residents.*.worker": ["entry.worker", "e.worker"], "dollars/*.json host": ["t.host"], "triggers.json run.worker": ["run.worker", "t.run.worker", "entry.run.worker"], "backup manifests": ["manifest.host"], "plan-credit/*.json host": ["doc.host"],
	"a row, a request or a lease in Valkey, or a job's data": ["answer.holder.host", "ask.host", "draft.host", "file.host", "found.request.host", "input.owner", "h.name", "holder.host", "row.name", "source.host", "job.data.worker", "known.host", "m.host", "one.name", "opened.host", "pin.host", "prior.request.host", "q.host", "r.host", "read.request.host", "record.host", "record.worker", "request.host", "row.draft.host", "row.host", "status.host", "task.change.host", "task.host", "v.host"],
	"the journal of the change itself, or its Confirm": ["journal.from", "journal.host", "journal.to", "planned.before", "confirm.name"],
	"another host altogether: a proxy's list, or a site": ["b.allow", "b.block", "host.toLowerCase"], "the name itself": ["config.workerName"],
};
function comparedWithTheName(files) {
	const own = "(?:(?:config\\.workerName|workerName|hostName|host)(?![\\w.(])|workerName\\(env\\))";
	const found = new Map();
	for (const [file, text] of files) for (const re of [`([\\w.?)]+\\??\\.\\w+)\\s*[!=]==\\s*${own}`, `(?<![\\w.])${own}\\s*[!=]==\\s*([\\w.?]+\\.\\w+)`]) for (const m of text.matchAll(new RegExp(re, "g"))) {
		const field = m[1].replace(/[?)]/g, "").replace(/^\./, "");
		if (field.includes(".")) found.set(field, file);
	}
	return found;
}
test("every field of a file that a machine compares with its own name is in the table of files", () => {
	const known = new Set(Object.values(COMPARED).flat());
	const strange = (files) => [...comparedWithTheName(files)].filter(([field]) => !known.has(field)).map(([field, file]) => `${field} in ${file}`);
	assert.deepEqual(strange(src), [], "say in NAME_FILES what a rename and a retirement do with it, or here why it is no file's");
	const there = comparedWithTheName(src);
	assert.deepEqual([...known].filter((field) => !there.has(field)), [], "nothing is listed that is not there");
	for (const file of ["auth-connections.json ownerHost", "mcp.json mcpServers.*.signIn.host", "triggers.json residents.*.worker", "triggers.json run.worker", "backup manifests", "dollars/*.json host", "plan-credit/*.json host"]) assert.ok(Object.hasOwn(NAME_FILES, file), file);
	for (const text of ["if (server.keeper?.host !== config.workerName) return;", "rows.filter((x) => host === x.keptOn);", "entry.home === workerName(env)"]) assert.equal(strange([["next.mjs", text]]).length, 1, text);
});

test("whoever puts a job on one machine's queue is known here: a new one asks whether its work is bound to the machine", () => {
	const senders = src.filter(([file, text]) => !file.startsWith("machine-") && file !== "queue.mjs" && /hostQueueName\(|pi-jobs@\$\{/.test(text.replace(/^import .*$/gm, ""))).map(([file]) => file).sort();
	// login-runs.mjs sends nothing either: it asks whether a name has a queue at all, so whether anything still goes by it (issue #1605).
	// question-record.mjs sends nothing either: it asks whether the run that took an answer is over, wherever that went (issue #1857).
	// index.mjs sends nothing: it asks whether a job is on a machine's own queue, which bounds its next login (issue #1605).
	assert.deepEqual(senders, ["approval-state.mjs", "backup.mjs", "cli.mjs", "consumer-status.mjs", "index.mjs", "job-placement.mjs", "login-runs.mjs", "model-pool-check-cli.mjs", "question-record.mjs", "recovery-queue.mjs", "route.mjs", "service.mjs", "start.mjs"]);
});

test("what is bound in two places is said once, with the larger count, in the plan's order", () => {
	assert.deepEqual(mergeBound(MACHINE_BOUND, [{ what: "queued", count: 2, names: [] }, { what: "running", count: 1, names: ["a"] }], [{ what: "running", count: 3, names: ["a", "b"] }]), [{ what: "running", count: 3, names: ["a", "b"] }, { what: "queued", count: 2, names: [] }]);
});

test("a machine that changes and a fleet upgrade that begins: whichever comes second sees the other", async () => {
	const store = (upgrade) => { const m = new Map(upgrade === null ? [] : [["fleet:upgrade", upgrade]]); return { m, get: async (k) => m.get(k) ?? null, set: async (k, v) => m.set(k, v), del: async (k) => m.delete(k) }; };
	const said = (state) => JSON.stringify({ v: 1, state });
	for (const [raw, on] of [[null, false], [said("running"), true], [said("stopped"), true], [said("done"), false], [said("ended"), false], ["{", true], ["null", true]]) {
		const redis = store(raw);
		assert.equal(await fleetUpgrading(redis), on, String(raw));
		assert.equal(await markChanging(redis, "m1", "rename"), !on);
		assert.equal(redis.m.has(hostChangingKey("m1")), !on, "no mark stays where it did not begin");
	}
	// The upgrade that begins while the mark is being made is seen after it: the mark is there first.
	const redis = store(null);
	const order = [];
	redis.set = async (k) => { order.push(k); redis.m.set("fleet:upgrade", said("running")); };
	assert.equal(await markChanging(redis, "m1", "rename"), false);
	assert.deepEqual(order, ["host:changing:m1"]);
});
