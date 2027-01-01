import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { SHIPPED_RULES } from "../src/machine-proxy.mjs";
import { heldArgs, judgeHeld, proxyHoldsLists } from "../src/egress-held.mjs";
import { hasLists, jobListsOf, listProjectIdOf, listProjectsOf, NO_LISTS, refusalReasonOf, sameLists, withoutRelayed, REFUSAL_REASONS } from "../src/egress-lists.mjs";
import { EGRESS_LIST_MAX, egressListed, egressNameProblem, isEgressNearMiss, parseEgressBlock, storedEgress } from "../src/egress-names.mjs";
import { GRANTS_TARGET } from "../src/egress-proxy-state.mjs";
import { makeEgressWiring } from "../src/egress-wiring.mjs";
import { makeEgressPreflight } from "../src/egress.mjs";
import { changeGrant, grantOnAttach, grantText, wantedGrant } from "../src/endpoint-grants.mjs";
import { refusalAutomation, refusalSuggestions } from "../src/egress-refusals.mjs";
import { heldField, parseHeldField, parseAnySiteField } from "../src/host-registry.mjs";
import { parseProjects, projectsFingerprint, projectsVersionFor } from "../src/projects.mjs";
import { automationMark, queuedByOf } from "../src/trigger-identity.mjs";
import { parseTriggers } from "../src/triggers.mjs";
import { makeTriggerEgress } from "../src/triggers-file.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1416 (REQ-EGRESS-ALLOWLIST, INT-EGRESS-POLICY-CONTRACT): the hosts a project and an automation add or block.

// ── names ────────────────────────────────────────────────────────────────────────────────────────────

test("a list takes a host name or a leading dot, and says why not without repeating what was sent", () => {
	for (const good of ["api.example.com", ".example.com", "API.Example.com", "a_b.example.com", "xn--bcher-kva.example", "1.example.com", "a-1.co"]) assert.equal(egressNameProblem(good), null, good);
	for (const [bad, why] of [
		["", /missing/],
		[undefined, /missing/],
		["https://api.example.com", /without a scheme or a path/],
		["api.example.com/v1", /without a scheme or a path/],
		["user@example.com", /without a scheme or a path/],
		["*.example.com", /leading dot instead of \*/],
		["api.example.com:443", /without a port/],
		["10.0.0.7", /an address is not a name/],
		["0x7f.1", /an address is not a name/],
		["2130706433", /an address is not a name/],
		["10.0.0.0x7", /an address is not a name/],
		["[::1]", /an address is not a name/],
		["fd00::2", /an address is not a name/],
		["b\u00fccher.example", /xn--/],
		["api.example.com ", /plain ASCII, without blanks/],
		["api.example.com\nblock .x", /plain ASCII/],
		["api..example.com", /not a host name/],
		["api.example.com.", /not a host name/],
		["-a.example.com", /not a host name/],
		["..example.com", /not a host name/],
		[`${"a".repeat(64)}.example.com`, /not a host name/],
		[`${"a.".repeat(127)}com`, /not a host name/],
		["intranet", /machine on your own network/],
		[".com", /whole top level/],
		["host.docker.internal", /this machine/],
		[".internal", /whole top level/],
		[".docker.internal", /this machine/],
		["x.localhost", /this machine/],
	]) {
		const said = egressNameProblem(bad);
		assert.match(String(said), why, String(bad));
		if (typeof bad === "string" && bad.length > 4 && bad !== ".example.com") assert.ok(!said.includes(bad), `${bad} is not repeated`);
	}
	// A block may take away what an allow may not give.
	for (const only of [".zip", "intranet", "host.docker.internal"]) assert.equal(egressNameProblem(only, { list: "block" }), null, only);
	assert.match(egressNameProblem("10.0.0.7", { list: "block" }), /an address is not a name/);
});

test("a block of lists: known lists only, 32 names each, none twice, never empty, lowercased", () => {
	const parse = (raw, opts) => parseEgressBlock(raw, "egress", "/p.json", opts);
	assert.deepEqual(parse({ allow: ["Files.Example.com"], block: [".ads.example"] }), { allow: ["files.example.com"], block: [".ads.example"] });
	const names = (n) => Array.from({ length: n }, (_, i) => `h${i}.example.com`);
	assert.equal(parse({ allow: names(32), block: names(32) }).allow.length, EGRESS_LIST_MAX);
	for (const [raw, why] of [
		[null, /must be an object/],
		[[], /must be an object/],
		[{}, /holds no host/],
		[{ allow: [] }, /is left out when there are none/],
		[{ allow: "x.example.com" }, /must be a list/],
		[{ allow: names(33) }, /holds 33 names, more than 32/],
		[{ block: names(33) }, /holds 33 names, more than 32/],
		[{ allow: ["a.example.com", "A.example.com"] }, /in the list twice/],
		[{ allow: ["a.example.com"], deny: ["x.example.com"] }, /"deny" is not one of its lists/],
		[{ allow: ["10.0.0.7"] }, /egress\.allow\[0\]: an address is not a name/],
	]) assert.throws(() => parse(raw), why, JSON.stringify(raw)?.slice(0, 80));
	assert.throws(() => parse({ block: ["x.example.com"] }, { lists: ["allow"] }), /an automation cannot block, its project can/);
	assert.deepEqual(storedEgress({ allow: ["a.example.com"], block: [] }), { allow: ["a.example.com"] });
	assert.equal(storedEgress({ allow: [], block: [] }), undefined);
});

test("matching is the proxy's: the name itself, or a leading dot for it and every name under it", () => {
	const list = [".example.com", "one.test"];
	for (const [host, entry] of [["example.com", ".example.com"], ["a.b.EXAMPLE.com", ".example.com"], ["notexample.com", null], ["one.test", "one.test"], ["x.one.test", null]]) assert.equal(egressListed(list, host), entry, host);
});

// ── the two files ─────────────────────────────────────────────────────────────────────────────────────

const project = (egress, extra = {}) => ({ id: "shop", members: ["github:Acme/Web", "/srv/shop"], ...(egress && { egress }), ...extra });
const projects = (rows, version = 5) => parseProjects(JSON.stringify({ version, projects: rows }), "/p.json");

test("projects.json: egress is read at version 5, refused under it and as a near miss, and moves the file's version only where it is", () => {
	const [read] = projects([project({ allow: ["files.example.com"], block: [".ads.example"] })]);
	assert.deepEqual(read.egress, { allow: ["files.example.com"], block: [".ads.example"] });
	assert.throws(() => projects([project({ allow: ["files.example.com"] })], 4), /egress needs "version": 5 in this file, so that an older release refuses the file/);
	for (const miss of ["Egress", "egres", "egressAllow", "egress_block", "egress-list"]) assert.throws(() => projects([project(null, { [miss]: { allow: ["a.example.com"] } })]), /did you mean "egress"/, miss);
	assert.equal(projectsVersionFor([project()]), 1);
	assert.equal(projectsVersionFor([project({ block: [".ads.example"] })]), 5);
	assert.equal("egress" in projects([project()], 1)[0], false, "a file without it reads as it did");
});

test("the projects' fingerprint tells two hosts' lists apart, holds no host, and is what it was without lists", () => {
	const of = (egress) => projectsFingerprint(projects([project(egress)]));
	assert.equal(of(null), projectsFingerprint([{ id: "shop", members: ["github:Acme/Web", "/srv/shop"] }]));
	assert.notEqual(of({ block: [".ads.example"] }), of(null));
	assert.notEqual(of({ block: ["x.example"] }), of({ allow: ["x.example"] }), "a block is not an allow");
	assert.equal(of({ allow: ["a.example", "b.example"] }), of({ allow: ["b.example", "a.example"] }), "the order says nothing");
});

const label = (run = {}) => ({ on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", packages: false, ...run } });
const triggers = (rows, version = 24) => parseTriggers(JSON.stringify({ version, triggers: rows }), "/t.json");

test("triggers.json: run.egress allows on every kind of trigger, never blocks, and needs version 24", () => {
	const kinds = [
		label({ egress: { allow: ["Files.example.com"] } }),
		{ on: { type: "comment", phrase: "/fix" }, run: { kind: "github", flow: "fix", packages: false, egress: { allow: ["files.example.com"] } } },
		{ on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "fix", packages: false, egress: { allow: ["files.example.com"] } } },
		{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/shop", flow: "tidy", task: "tidy", packages: false, egress: { allow: ["files.example.com"] } } },
	];
	for (const row of kinds) assert.deepEqual(triggers([row])[0].run.egress, { allow: ["files.example.com"] }, row.on.type);
	assert.throws(() => triggers([label({ egress: { block: ["a.example.com"] } })]), /an automation cannot block/);
	assert.throws(() => triggers([label({ egress: { allow: ["a.example.com"] } })], 23), /24/);
	assert.throws(() => triggers([label({ egres: { allow: ["a.example.com"] } })]), /run\.egres is not a field -- did you mean run\.egress/);
	assert.throws(() => triggers([{ ...label(), on: { type: "label", any: ["fix"], egress: { allow: ["a.example.com"] } } }]), /on\.egress is not a field/);
	assert.equal("egress" in triggers([label()])[0].run, false);
	assert.equal(isEgressNearMiss("egress"), false);
});

// ── a job's own ───────────────────────────────────────────────────────────────────────────────────────

test("a job's lists: its project's and its automation's allows together, its project's blocks, and nobody else's", () => {
	const all = [...projects([project({ allow: ["files.example.com"], block: [".ads.example"] })]), ...projects([{ id: "other", members: ["github:acme/other"], egress: { allow: ["other.example.com"], block: ["files.example.com"] } }])];
	assert.deepEqual(jobListsOf({ kind: "github", repo: "Acme/Web" }, { projects: all, triggerAllow: ["b.example.com"] }), { allow: ["b.example.com", "files.example.com"], block: [".ads.example"] });
	// A forge reads a repository without case: a block must not lapse over a spelling.
	assert.deepEqual(jobListsOf({ kind: "github", repo: "acme/web" }, { projects: all }), { allow: ["files.example.com"], block: [".ads.example"] });
	// The same repository on another forge is another project's, or none's.
	assert.equal(jobListsOf({ kind: "forgejo", repo: "acme/web" }, { projects: all }), NO_LISTS);
	// A folder in another case can be another folder: it is blocked and not allowed.
	assert.deepEqual(jobListsOf({ kind: "local", folder: "/srv/Shop" }, { projects: all }), { allow: [], block: [".ads.example"] });
	assert.deepEqual(jobListsOf({ kind: "local", folder: "/srv/shop/" }, { projects: all }), { allow: ["files.example.com"], block: [".ads.example"] });
	assert.equal(jobListsOf({}, { projects: all }), NO_LISTS);
	assert.equal(hasLists(NO_LISTS), false);
	assert.equal(sameLists({ allow: ["a"], block: [] }, { allow: [], block: ["a"] }), false);
});

test("the automation's hosts come from the live file by the trigger's identity, and a broken file says so", () => {
	const path = join(tempDir("egress-triggers-"), "triggers.json");
	const write = (rows) => writeFileSync(path, JSON.stringify({ version: 24, triggers: rows }));
	const read = makeTriggerEgress({ triggersPath: path });
	const egressOf = (of) => { const { mark: _m, ...rest } = read(of); return rest; };
	const job = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 1, type: "label", label: "fix" } } };
	assert.deepEqual(egressOf(job), { ok: false, allow: [] }, "no file");
	write([label({ flow: "x" }), label({ egress: { allow: ["Files.example.com"] } })]);
	assert.deepEqual(egressOf(job), { ok: true, allow: ["files.example.com"] });
	assert.deepEqual(egressOf({ ...job, trigger: { matched: { index: 0, type: "label", label: "fix" } } }), { ok: true, allow: [] }, "another automation gets none of it");
	assert.deepEqual(egressOf({ kind: "github", repo: "acme/web" }), { ok: true, allow: [] }, "a run of no automation");
	write([label({ egress: { allow: ["files.example.com", "more.example.com"] } })]);
	assert.deepEqual(egressOf(job), { ok: true, allow: [] }, "its row is gone");
	writeFileSync(path, "{ half");
	assert.deepEqual(egressOf(job), { ok: false, allow: [] });
});

test("a run that a review started has its automation and that one's hosts alone, by what the job says queued it (#1875)", () => {
	const path = join(tempDir("egress-queued-"), "triggers.json");
	const pr = (label, run = {}, name) => ({ ...(name ? { name } : {}), on: { type: "pull_request", action: ["review_submitted", "labeled"], reviewState: ["changes_requested"], any: [label] }, run: { kind: "github", flow: "deliver", packages: false, ...run } });
	const open = (host) => ({ egress: { allow: [host] } });
	const write = (rows) => { writeFileSync(path, JSON.stringify({ version: 24, triggers: rows })); return parseTriggers(readFileSync(path, "utf8"), path); };
	const jobOf = (rows, index) => ({ kind: "github", flow: "deliver", repo: "acme/api", target: { type: "pull_request", number: 7 }, trigger: { type: "pull_request", matched: { type: "pull_request", index, action: "review_submitted" } }, queuedBy: queuedByOf(rows[index]) });
	const read = (job) => makeTriggerEgress({ triggersPath: path })(job);
	for (const names of [["Repair api", "Repair docs"], [undefined, undefined]]) {
		const api = pr("pi:deliver", open("api.example"), names[0]), docs = pr("pi:docs", open("docs.example"), names[1]), other = pr("pi:x", { flow: "x" });
		const rows = write([api, docs]), job = jobOf(rows, 0), second = jobOf(rows, 1);
		assert.deepEqual(read(job), { ok: true, allow: ["api.example"], mark: automationMark(api) });
		assert.deepEqual(read(second), { ok: true, allow: ["docs.example"], mark: automationMark(docs) });
		const { queuedBy: _q, ...older } = job;
		// After three runs the site is proposed for it, as for any automation; of an older job it is not known whose list that would be.
		const missed = (of) => refusalSuggestions([{ host: "new.example", reason: "unlisted", project: "web", runs: 3, last: 1, automation: refusalAutomation(of, read(of).mark) }]).length;
		assert.deepEqual([missed(job), missed(older)], [1, 0]);
		assert.deepEqual(read(older), { ok: true, allow: ["api.example"], mark: null }, "an older job does not say, so nothing changes for it");
		write([other, docs, api]);
		assert.deepEqual(read(job), { ok: true, allow: ["api.example"], mark: automationMark(api) }, "its row moved");
		write([docs]);
		assert.deepEqual(read(job), { ok: true, allow: ["docs.example"], mark: null }, "gone, or changed into what stands on its row by now: that one's hosts, as ever, and never said to be it");
		// A host allowed while it runs changes the entry, and not which one it is.
		const wider = { ...api, run: { ...api.run, egress: { allow: ["api.example", "new.example"] } } };
		write([wider, docs]);
		assert.deepEqual(read(job), { ok: true, allow: ["api.example", "new.example"], mark: automationMark(wider) });
		write([{ ...wider, run: { ...wider.run, flow: "another" } }, docs]);
		const changed = read(job);
		assert.ok(!changed.allow.includes("new.example"), "what it runs by now is not this job's");
		assert.equal(changed.mark, null);
	}
	// Two that differ in nothing are one to the job, and their list is the same.
	const twin = pr("pi:deliver", open("api.example")), rows = write([twin, twin]);
	assert.deepEqual(read(jobOf(rows, 1)).allow, ["api.example"]);
});

test("a refusal keeps its automation's own mark, which a moved row, a cap and a list leave as it is, and none where two rows could be the job's (#1416)", () => {
	const path = join(tempDir("egress-marks-"), "triggers.json");
	const write = (rows) => writeFileSync(path, JSON.stringify({ version: 24, triggers: rows }));
	const read = makeTriggerEgress({ triggersPath: path });
	const markOf = (job) => read(job).mark;
	const one = { ...label({ flow: "fix" }), name: "Fix it" };
	const two = { ...one, name: "Fix the other", on: { ...one.on, any: ["other"] } };
	const job = (index, word) => ({ kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index, type: "label", label: word } } });
	write([one, two]);
	const [a, b] = [markOf(job(0, "fix")), markOf(job(1, "other"))];
	assert.match(a, /^[0-9a-f]{16}$/);
	assert.deepEqual([a, b], [automationMark(one), automationMark(two)]);
	assert.notEqual(a, b, "the same skill and the same kind of event, and not the same automation");
	write([two]);
	assert.equal(markOf(job(0, "other")), b, "the row above it is gone");
	write([{ ...one, run: { ...one.run, maxCostUsd: 2, egress: { allow: ["files.example.com"] } } }]);
	assert.equal(markOf(job(0, "fix")), a, "its settings do not make it another one");
	for (const other of [{ ...one, name: "Renamed" }, { ...one, on: { ...one.on, any: ["fix", "more"] } }]) { write([other]); assert.notEqual(markOf(job(0, "fix")), a, JSON.stringify(other)); }
	// The job says its place and its label: with two rows it fits, one that moved up could be either.
	write([one, { ...one, name: "Its twin" }]);
	assert.equal(markOf(job(0, "fix")), null);
	assert.equal(markOf(job(7, "fix")), null, "no row at its place");
	assert.equal(markOf({ kind: "github", repo: "acme/web" }), null);
	writeFileSync(path, "{ half");
	assert.equal(markOf(job(0, "fix")), null);
});

test("which projects' lists count for a job, a repository in any case and a folder's allow in its own alone (#1416)", () => {
	const projects = [{ id: "web", members: ["github:Acme/Web"], egress: { block: ["a.example"] } }, { id: "docs", members: ["/srv/Docs"], egress: { allow: ["b.example"], block: ["c.example"] } }, { id: "none", members: ["github:acme/none"] }];
	const of = (job) => listProjectsOf(job, projects).map(({ project, allows }) => [project.id, allows]);
	assert.deepEqual(of({ kind: "github", repo: "acme/web" }), [["web", true]]);
	assert.deepEqual(of({ kind: "gitlab", repo: "acme/web" }), []);
	assert.deepEqual(of({ kind: "local", folder: "/srv/docs" }), [["docs", false]]);
	assert.deepEqual([listProjectIdOf({ kind: "github", repo: "acme/web" }, projects), listProjectIdOf({ kind: "local", folder: "/srv/Docs" }, projects), listProjectIdOf({ kind: "local", folder: "/srv/docs" }, projects), listProjectIdOf({ kind: "github", repo: "acme/none" }, projects), listProjectIdOf({ kind: "github", repo: "else/where" }, projects)], ["web", "docs", null, "none", null], "a refusal is written down for the project whose Allow would open it");
	const both = [{ id: "loose", members: ["github:ACME/web"] }, { id: "exact", members: ["github:acme/web"] }];
	assert.equal(listProjectIdOf({ kind: "github", repo: "acme/web" }, both), "exact");
	assert.equal(listProjectIdOf({}, projects), null);
});

test("why a request was refused: a block of everyone's, of the project's, no list, a port, or the proxy itself", () => {
	const at = { everyone: { allow: [".open.example"], block: ["evil.open.example"] }, lists: { allow: ["own.example"], block: ["ads.open.example"] } };
	const of = (method, host, port) => refusalReasonOf({ method, host, port }, at);
	assert.equal(of("CONNECT", "evil.open.example", 443), "blocked-everyone");
	assert.equal(of("CONNECT", "ads.open.example", 443), "blocked-project");
	assert.equal(of("CONNECT", "new.example", 443), "unlisted");
	assert.equal(of("GET", "new.example", 80), "unlisted");
	for (const [method, port] of [["CONNECT", 80], ["CONNECT", 22], ["GET", 443], ["GET", 8080]]) assert.equal(of(method, "new.example", port), "port", `${method} ${port}: a list cannot open a port`);
	assert.equal(of("CONNECT", "own.example", 22), "port");
	assert.equal(of("CONNECT", "own.example", 443), "proxy", "listed, and refused all the same");
	const relayed = (host, port = 443) => refusalReasonOf({ method: "CONNECT", host, port }, { ...at, relayed: ["api.anthropic.com", "evil.open.example"] });
	assert.deepEqual([relayed("api.anthropic.com"), relayed("api.anthropic.com", 80), relayed("api.openai.com"), relayed("evil.open.example")], ["model-relay", "model-relay", "unlisted", "blocked-everyone"]);
});

// ── the grant ─────────────────────────────────────────────────────────────────────────────────────────

const NETWORK = "pi-job-j1-net";
const PROXY = "pi-dispatch-egress-proxy";
const LISTS = { allow: [".mirror.example", "files.example.com"], block: [".ads.example", "evil.example.com"] };
const HELPER = new URL("../../deploy/egress-endpoint-grant", import.meta.url);

/** A run of one command: `inspect` answers the address, the read back runs the shipped helper (or an older one's answers). */
function runner(dir, { address = "192.168.148.2", old = false, inspect = 0 } = {}) {
	const asked = [];
	const run = async (_spawn, _bin, args, input) => {
		asked.push([args[0], input]);
		if (args[0] === "inspect") return { code: inspect, stdout: JSON.stringify({ [NETWORK]: { IPAddress: address, IPPrefixLen: 24 } }) };
		if (old) return { code: 0, stdout: input.split("\n").filter(Boolean).map((line) => (line.split(" ").length === 2 ? "OK" : "ERR")).join("\n") + "\n" };
		const res = spawnSync("bash", ["-c", readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`)], { input, encoding: "utf8" });
		return { code: res.status, stdout: res.stdout };
	};
	return { run, asked };
}

test("a grant: the endpoints first, then the job's lists; a job with neither has no file and asks nothing", async () => {
	assert.equal(grantText(NETWORK, ["dev-board"]), `network ${NETWORK}\ndev-board\n`, "as before there were lists");
	assert.equal(grantText(NETWORK, ["dev-board"], LISTS), `network ${NETWORK}\ndev-board\njob lists\nhost .mirror.example\nhost files.example.com\nblock .ads.example\nblock evil.example.com\n`);
	assert.equal(wantedGrant(NETWORK, [], NO_LISTS), null);
	const dir = tempDir("egress-grant-");
	const { run, asked } = runner(dir);
	assert.deepEqual(await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: [], run }), { ok: true, addresses: [] });
	assert.deepEqual(asked, []);
});

test("a job's lists are written at its address and read back line by line, blocks included", async () => {
	const dir = tempDir("egress-grant-");
	const { run, asked } = runner(dir);
	assert.equal((await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: ["dev-board"], lists: LISTS, run })).ok, true);
	assert.equal(asked.at(-1)[1], ["dev-board", "mirror.example jobhost", "files.example.com jobhost", "ads.example pass", "evil.example.com pass"].map((q) => `192.168.148.2 ${q}\n`).join(""));
	// The most a job can have stays inside what the helper reads whole.
	const long = (n, at) => Array.from({ length: n }, (_, i) => `${at}${String(i).padStart(3, "0")}.${"a".repeat(60)}.${"b".repeat(60)}.${"c".repeat(60)}.${"d".repeat(60)}.com`);
	const most = { allow: long(64, "a"), block: long(32, "b") };
	assert.equal(egressNameProblem(most.allow[0]), null);
	assert.equal((await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: Array.from({ length: 8 }, (_, i) => `e${i}`), lists: most, run })).ok, true);
});

test("the helper lets everything through that no line blocks: an IPv6 address, any spelling where there is no block, and as before for a resident", () => {
	const dir = tempDir("egress-grant-");
	const ask = (grant, questions) => {
		writeFileSync(join(dir, "192.168.148.2"), grant);
		const res = spawnSync("bash", ["-c", readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`)], { input: questions.map((q) => `192.168.148.2 ${q}\n`).join(""), encoding: "utf8" });
		return res.stdout.trim().split("\n");
	};
	// As squid writes them (measured): brackets and other signs as %xx, a CONNECT's last dot taken off, a forward's kept.
	const odd = ["%5Bfd00::5%5D", "a.example.", "a~b.example".replace("~", "%7E"), "a(b).example", "a!b.example", "b%C3%BCcher.example", `${"a".repeat(300)}.example`];
	assert.deepEqual(ask(grantText(NETWORK, ["lab-db"]), odd.map((d) => `${d} pass`)), odd.map(() => "OK"), "an endpoint's grant alone holds nothing back");
	assert.deepEqual(ask(grantText(NETWORK, ["lab-db"], LISTS), odd.map((d) => `${d} pass`)), ["OK", ...odd.slice(1).map(() => "ERR")], "beside a block, a spelling no line could match is refused");
	for (const d of ["%5Bads.example%5D", "%5Bads:x.example%5D", "%5Bfd00::5", "fd00::5%5D", "%5B%5D", "%5Bfd00::5%5D.ads.example"]) assert.deepEqual(ask(grantText(NETWORK, ["lab-db"], LISTS), [`${d} pass`]), ["ERR"], d);
	const resident = "network n\nresident bob\nhost a.example\n";
	assert.deepEqual(ask(resident, ["a.example resident", "a.example. resident", "a.example host", "a.example. host", "%5Bfd00::5%5D resident", "a.example jobhost"]), ["OK", "OK", "OK", "ERR", "ERR", "ERR"]);
});

test("a helper from before the lists fails the read back, so a job is never started with a block that does not hold", async () => {
	const dir = tempDir("egress-grant-");
	const { run } = runner(dir, { old: true });
	assert.deepEqual(await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: [], lists: { allow: ["files.example.com"], block: [] }, run }), { ok: false, why: "grant-unreadable" });
	assert.equal((await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: ["dev-board"], run })).ok, true, "a job with endpoints alone runs behind it as before");
});

test("changing a running job's lists renames the new grant over the old one, and takes the file away with the last list", async () => {
	const dir = tempDir("egress-grant-");
	const { run } = runner(dir);
	const file = join(dir, "192.168.148.2");
	const change = (lists, ids = []) => changeGrant({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids, lists, run });
	assert.equal((await change(LISTS)).ok, true);
	assert.equal((await change({ allow: [], block: ["x.example.com"] }, ["dev-board"])).ok, true);
	assert.equal(readFileSync(file, "utf8"), grantText(NETWORK, ["dev-board"], { allow: [], block: ["x.example.com"] }));
	assert.equal((await change(NO_LISTS)).ok, true);
	assert.equal(existsSync(file), false);
	assert.deepEqual(await changeGrant({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: [], lists: LISTS, run: runner(dir, { inspect: 1 }).run }), { ok: false, why: "proxy-address-unread" });
});

// ── whether the proxy holds them ──────────────────────────────────────────────────────────────────────

const RULES = readFileSync(new URL("../../deploy/egress-proxy.conf", import.meta.url), "utf8");
const BLOCKED = "# everyone's\nevil.example.com\n";
const CHANGED = 1798000000250.5;
const answerOf = ({ rules = RULES, log = "log", helper = "OK", read = "0 1798000060000", blocklist = BLOCKED, any = "any" } = {}) => `${rules}== pi-dispatch lists ==\n${log}\nhelper ${helper}\nread ${read}\n${createHash("sha256").update(blocklist).digest("hex")}  -\n${any}\n`;

test("a proxy holds lists only with the shipped rules, read by the squid that runs, and this deployment's blocklist", async () => {
	assert.deepEqual(judgeHeld(answerOf(), { blocklist: BLOCKED, changedAt: CHANGED }), { held: true, anySite: true });
	assert.deepEqual(judgeHeld(answerOf({ log: "none" }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "not-loaded" }, "new rules in a file squid has not read");
	assert.deepEqual(judgeHeld(answerOf({ blocklist: "# old copy\n" }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "blocklist" }, "a save by rename leaves the mount on the old file");
	assert.deepEqual(judgeHeld(answerOf(), { blocklist: null, changedAt: CHANGED }), { held: false, why: "blocklist" });
	for (const helper of ["ERR", "", "OK2"]) assert.deepEqual(judgeHeld(answerOf({ helper }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "helper" }, "a helper from before the lists, or none that runs");
	// `<second of the last reconfigure> <when this squid began, ms>`: after the file's own time, or not proved.
	for (const [read, held] of [
		["1798000001 1797000000000", true],
		["1798000000 1797000000000", false],
		["1797999999 1797000000000", false],
		["0 1798000000251", true],
		["0 1798000000250", false],
		["0 ", false],
		["", false],
	]) assert.deepEqual(judgeHeld(answerOf({ read }), { blocklist: BLOCKED, changedAt: CHANGED }), held ? { held: true, anySite: true } : { held: false, why: "stale" }, read);
	assert.deepEqual(judgeHeld(answerOf(), { blocklist: BLOCKED, changedAt: null }), { held: false, why: "stale" }, "a time nobody could read");
	// Each deciding line gone, or two of them swapped, is not proved.
	const deciding = RULES.split("\n").filter((line) => /^(http_access|external_acl_type|logformat|access_log|logfile_rotate|acl (blocked|job_clear|job_host|to_host_local|refused))/.test(line));
	assert.ok(deciding.length > 10);
	for (const line of deciding) assert.deepEqual(judgeHeld(answerOf({ rules: RULES.replace(`${line}\n`, "") }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "rules" }, line);
	const swapped = RULES.replace("http_access deny blocked\n", "").replace("http_access allow allowed\n", "http_access allow allowed\nhttp_access deny blocked\n");
	assert.notEqual(swapped, RULES);
	assert.deepEqual(judgeHeld(answerOf({ rules: swapped }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "rules" }, "an allow before the block opens the blocked host");
	assert.deepEqual(judgeHeld(answerOf({ rules: `http_access allow all\n${RULES}` }), { blocklist: BLOCKED, changedAt: CHANGED }), { held: false, why: "rules" });
	// The command: bounded, read only, and no answer is retried rather than read as old.
	const seen = [];
	const held = (answer) => proxyHoldsLists({ proxy: PROXY, blocklist: BLOCKED, changedAt: CHANGED, run: async (_s, bin, args, _i, opts) => (seen.push([bin, args, opts]), answer) });
	assert.deepEqual(await held({ code: 0, stdout: answerOf() }), { held: true, anySite: true });
	assert.deepEqual(await held({ code: null, stdout: "" }), { unread: true });
	assert.deepEqual(await held({ code: 1, stdout: `${RULES}== pi-dispatch lists ==\nlog\nhelper OK\nread 0 1798000060000\n` }), { held: false, why: "blocklist" }, "no blocklist is mounted");
	assert.deepEqual(seen[0], ["docker", heldArgs(PROXY), { timeoutMs: 15_000 }]);
});

/** A spawn whose every command answers `running`. */
const running = (calls) => (_bin, args) => {
	calls.push(args[0]);
	const child = new EventEmitter();
	child.stdout = new EventEmitter();
	child.stdout.setEncoding = () => {};
	queueMicrotask(() => {
		child.stdout.emit("data", "running\n");
		child.emit("close", 0);
	});
	return child;
};

test("the preflight asks the proxy only when a list has to hold, and refuses, retries or admits by its answer", async () => {
	const asked = [];
	const of = (needed, answer) => makeEgressPreflight({ armed: true, spawnFn: running([]), listsNeeded: () => needed, held: async (o) => (asked.push(o), answer) })({ kind: "github" });
	assert.deepEqual(await of(false, { held: false, why: "rules" }), { ok: true, proxy: PROXY });
	assert.equal(asked.length, 0);
	assert.deepEqual(await of(true, { held: true }), { ok: true, proxy: PROXY });
	assert.deepEqual(await of(true, { held: false, why: "rules" }), { ok: true, proxy: PROXY, listsUnheld: "rules" });
	assert.deepEqual(await of(true, { unread: true }), { unavailable: PROXY, state: "unreported" });
});

test("a helper from before the lists beside the new rules refuses every job in the preflight, and only a folder that holds one is asked about", async () => {
	const asked = [];
	const of = ({ old, needed = false, answer }) => makeEgressPreflight({ armed: true, spawnFn: running([]), listsNeeded: () => needed, helperOld: () => old, held: async (o) => (asked.push(o), answer) })({ kind: "github" });
	const refused = { ok: true, proxy: PROXY, helperOutdated: true };
	assert.deepEqual(await of({ old: false, answer: { held: false, why: "helper" } }), { ok: true, proxy: PROXY });
	assert.equal(asked.length, 0);
	assert.deepEqual(await of({ old: true, answer: { held: false, why: "helper" } }), refused);
	assert.deepEqual(await of({ old: false, needed: true, answer: { held: false, why: "helper" } }), refused);
	// The proxy from before the lists, with its own helper: a job with no list runs as it did, and one that did not answer stops none.
	assert.deepEqual(await of({ old: true, answer: { held: false, why: "rules" } }), { ok: true, proxy: PROXY });
	assert.deepEqual(await of({ old: true, answer: { unread: true } }), { ok: true, proxy: PROXY });
	const dir = tempDir("egress-wiring-");
	const w = makeEgressWiring({ dir, armed: true, bins: ["docker"], projects: () => [], triggersPath: join(dir, "none.json") });
	assert.equal(w.jobEgress.helperOld(), false, "no helper here");
	mkdirSync(join(dir, "egress-private"));
	writeFileSync(join(dir, "egress-private/endpoint-grant"), readFileSync(HELPER));
	assert.equal(w.jobEgress.helperOld(), false);
	writeFileSync(join(dir, "egress-private/endpoint-grant"), "#!/bin/bash\nanswer=ERR\n");
	assert.equal(w.jobEgress.helperOld(), true);
});

test("everyone's blocklist that cannot be read stops no job without a list, is said, and never lets one with a list start", async () => {
	const dir = tempDir("egress-wiring-");
	writeFileSync(join(dir, "egress-allowlist.conf"), ".open.example\n");
	mkdirSync(join(dir, "egress-blocklist.conf"));
	const rows = projects([project({ block: ["ads.example"] })]);
	const logs = [];
	const of = (bins) => makeEgressWiring({ dir, armed: true, bins, projects: () => rows, triggersPath: join(dir, "none.json"), log: (event, fields) => logs.push([event, fields]), held: async (ask) => judgeHeld(answerOf(), ask) });
	const w = of(["docker"]);
	const [mine, plain] = [{ kind: "github", repo: "acme/web" }, { kind: "github", repo: "acme/none" }];
	assert.deepEqual([w.listsNeeded(plain), w.listsNeeded(mine)], [false, true]);
	assert.equal((await w.jobEgress.held({ bin: "docker" })).held, false);
	assert.equal(w.field(), "docker=unreadable");
	assert.deepEqual(logs, [["egress_lists_not_held", { proxy: PROXY, runtime: "docker", why: "unreadable" }]]);
	assert.deepEqual([w.allowlist(plain), w.blocklist(plain)], [[".open.example"], []]);
	for (const list of [w.allowlist, w.blocklist]) assert.throws(() => list(mine), /egress-blocklist\.conf cannot be read/);
	// A host that runs jobs on OpenShell alone has no proxy to ask, and still says that it holds them or cannot.
	assert.equal(of([]).field(), "openshell=unreadable");
	rmdirSync(join(dir, "egress-blocklist.conf"));
	assert.deepEqual(parseHeldField(of([]).field()), [{ runtime: "openshell", word: "held" }]);
});

// ── the wiring ────────────────────────────────────────────────────────────────────────────────────────

test("the wiring: everyone's blocks need a proxy that holds them for every job, and the venue that writes a policy gets every level", async () => {
	const dir = tempDir("egress-wiring-");
	const write = (name, text) => writeFileSync(join(dir, name), text);
	write("egress-allowlist.conf", ".open.example\nads.example\nx.shut.example\n.shut.example\n");
	const rows = projects([project({ allow: ["files.example.com"], block: ["ads.example"] })]);
	const logs = [];
	let answer = { held: false, why: "rules" };
	const w = makeEgressWiring({ dir, armed: true, bins: ["docker"], projects: () => rows, triggersPath: join(dir, "none.json"), log: (event, fields) => logs.push([event, fields]), held: async (o) => (assert.equal(o.blocklist, existsSync(join(dir, "egress-blocklist.conf")) ? readFileSync(join(dir, "egress-blocklist.conf"), "utf8") : null), assert.equal(o.changedAt, existsSync(join(dir, "egress-blocklist.conf")) ? statSync(join(dir, "egress-blocklist.conf")).mtimeMs : null), answer) });
	const mine = { kind: "github", repo: "acme/web" };
	const plain = { kind: "github", repo: "acme/none" };
	assert.equal(w.listsNeeded(mine), true);
	assert.equal(w.listsNeeded(plain), false, "nothing to hold: the job is judged as before");
	write("egress-blocklist.conf", "# none yet\n");
	assert.equal(w.listsNeeded(plain), false, "the file init writes blocks nothing");
	write("egress-blocklist.conf", ".shut.example\n");
	assert.equal(w.listsNeeded(plain), true);
	assert.deepEqual(w.allowlist(mine), [".open.example", "files.example.com"], "a blocked allow is left out");
	assert.deepEqual(w.blocklist(mine), [".shut.example", "ads.example"]);
	assert.equal(w.field(), "");
	await w.jobEgress.held({ bin: "docker" });
	await w.jobEgress.held({ bin: "docker" });
	assert.deepEqual(logs, [["egress_lists_not_held", { proxy: PROXY, runtime: "docker", why: "rules" }]], "said once");
	assert.equal(w.field(), "docker=rules");
	answer = { held: true };
	await w.jobEgress.held({ bin: "docker" });
	assert.equal(w.field(), "docker=held");
	assert.equal(heldField([], { armed: false }), "off");
	assert.deepEqual(parseHeldField("docker=held,podman=not-loaded"), [{ runtime: "docker", word: "held" }, { runtime: "podman", word: "not-loaded" }]);
	assert.deepEqual(parseHeldField("off"), []);
	for (const none of ["", undefined, "docker=yes", "x=held", "docker=held=held"]) assert.equal(parseHeldField(none), null, String(none));
});

test("any site counts for a job of that project on a proxy that said it can hold it, never on a venue with a policy of its own (issue #1876)", async () => {
	const dir = tempDir("egress-wiring-");
	writeFileSync(join(dir, "egress-allowlist.conf"), "open.example\n");
	writeFileSync(join(dir, "egress-blocklist.conf"), ".shut.example\n");
	const rows = projects([project({ block: ["ads.example"] }, { anySite: {} })], 10);
	let answer = { held: true };
	const w = makeEgressWiring({ dir, armed: true, bins: ["docker", "podman"], venueOf: (job) => job.backend ?? "local", projects: () => rows, triggersPath: join(dir, "none.json"), held: async ({ bin }) => (bin === "docker" ? answer : { held: true }) });
	const mine = { kind: "github", repo: "acme/web" }, other = { kind: "github", repo: "acme/none" };
	assert.equal(w.anySite(mine), false, "nothing was asked of the proxy yet");
	await w.jobEgress.held({ bin: "docker" });
	assert.equal(w.anySite(mine), false, "an older proxy keeps the job to the lists, so pi asks for a site as ever");
	answer = { held: true, anySite: true };
	await w.jobEgress.held({ bin: "docker" });
	await w.jobEgress.held({ bin: "podman" });
	assert.deepEqual([w.anySite(mine), w.jobEgress.anySite(mine), w.anySite(other)], [true, true, false]);
	for (const backend of ["podman", "openshell", "openshell-bind"]) assert.equal(w.anySite({ ...mine, backend }), false, backend);
	assert.equal(w.siteOpen(other), null);
	const open = w.siteOpen(mine);
	assert.deepEqual(["new.example", "shut.example", "a.shut.example", "ads.example", "10.0.0.7", "[fd00::1]", "localhost", "nas", "host.docker.internal"].map(open), [true, false, false, false, false, false, false, false, false]);
});

test("a job of a project with any site has its proxy asked again until it said it can give it, no other job has, and a proxy that does not answer stops nothing (issue #1876)", async () => {
	const dir = tempDir("egress-wiring-");
	writeFileSync(join(dir, "egress-allowlist.conf"), "open.example\n");
	const rows = projects([project({ block: ["ads.example"] }, { anySite: {} })], 10);
	const asked = [];
	let answer = { held: false, unread: true };
	const make = (armed) => makeEgressWiring({ dir, armed, bins: ["docker"], venueOf: (job) => job.backend ?? "local", projects: () => rows, triggersPath: join(dir, "none.json"), held: async ({ bin }) => { asked.push(bin); if (answer === null) throw new Error("no docker"); return answer; } });
	const w = make(true), mine = { kind: "github", repo: "acme/web" };
	for (const given of [answer, null]) {
		answer = given;
		assert.equal(await w.proveAnySite(mine), true, "it did not say, so a refusal after this is not final");
		assert.equal(w.siteOpen(mine), null);
		const asIf = w.siteOpen(mine, { proved: true });
		assert.deepEqual(["new.example", "ads.example", "10.0.0.7", "localhost"].map(asIf), [true, false, false, false]);
		assert.equal(w.siteOpen({ kind: "github", repo: "acme/none" }, { proved: true }), null);
	}
	await w.proveAnySite({ kind: "github", repo: "acme/none" });
	await w.proveAnySite({ ...mine, backend: "openshell" });
	assert.equal(await make(false).proveAnySite(mine), false);
	assert.deepEqual(asked, ["docker", "docker"]);
	for (const said of [{ held: true }, { held: false, why: "old" }]) {
		answer = said;
		assert.equal(await make(true).proveAnySite(mine), false, "it answered, and can't");
	}
	asked.length = 2;
	answer = { held: true, anySite: true };
	assert.equal(await w.proveAnySite(mine), false);
	assert.equal(w.siteOpen(mine)("new.example"), true);
	await w.proveAnySite(mine);
	assert.equal(asked.length, 3, "and not again once it said so");
});

test("start hands any site to the closed sites, the run, the checks before a job and the machine's row (issue #1876)", () => {
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	for (const line of [
		/\n\t\tanySite: \(item\) => \{ const \{ kind, repo \} = parseWorkItem\(item\); return egressLists\.anySite\?\.\(\{ kind, repo \}\) === true; \},\n/,
		/\n\t\tegressAnySite: \(\) => egressLists\.anySiteField\?\.\(\),\n/,
		/\n\t\t\tanySite: egressLists\.anySite,\n\t\t\tproveAnySite: egressLists\.proveAnySite,\n/,
		/\n\t\t\t\tallowlist: egressLists\.allowlist,\n\t\t\t\tsiteOpen: egressLists\.siteOpen,\n/,
		/if \(egress\) await egressLists\.proveAnySite\?\.\(job\);\n/,
	]) assert.match(start, line);
});

test("a triggers file caught mid-edit keeps what a running job had of it, and still takes a new block", () => {
	const dir = tempDir("egress-wiring-");
	const path = join(dir, "triggers.json");
	writeFileSync(path, JSON.stringify({ version: 24, triggers: [label({ egress: { allow: ["files.example.com"] } })] }));
	let rows = [];
	const w = makeEgressWiring({ dir, armed: true, projects: () => rows, triggersPath: path });
	const job = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 0, type: "label", label: "fix" } } };
	const before = w.jobEgress.listsOf(job);
	assert.deepEqual(before.allow, ["files.example.com"]);
	writeFileSync(path, "{ half");
	rows = projects([project({ block: [".ads.example"] })]);
	const during = w.jobEgress.listsOf(job, before);
	assert.deepEqual([during.allow, during.block], [["files.example.com"], [".ads.example"]]);
	assert.deepEqual(w.jobEgress.listsOf(job, during).allow, ["files.example.com"], "and stays so at the next look");
	assert.deepEqual(w.jobEgress.listsOf(job).allow, [], "a job that starts now has none of it");
});

test("a closed wiring says nothing more, though the proof it had asked for answers later", async () => {
	const dir = tempDir("egress-wiring-");
	const logs = [];
	let answer;
	const w = makeEgressWiring({ dir, armed: true, bins: ["docker"], projects: () => [], triggersPath: join(dir, "none.json"), log: (event) => logs.push(event), held: () => new Promise((resolve) => (answer = resolve)) });
	const started = w.start();
	await started.close();
	answer({ held: false, unread: true });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(logs, []);
});

test("the providers a job reaches through the relay are closed to it, but for one a person allowed by name", () => {
	const lists = { allow: ["api.openai.com", "files.example.com"], block: ["z.example"], triggerAllow: ["files.example.com"] };
	assert.deepEqual(withoutRelayed(lists, ["api.anthropic.com", "api.openai.com", "z.example"]), { ...lists, block: ["api.anthropic.com", "z.example"] });
	assert.equal(withoutRelayed(lists, ["api.openai.com"]), lists);
	assert.equal(withoutRelayed(lists, []), lists);
	assert.deepEqual(withoutRelayed({ allow: [".openrouter.ai"], block: [] }, ["openrouter.ai"]).block, [], "as the lists read a name with a dot before it");
});

// ── any site (issue #1876) ────────────────────────────────────────────────────────────────────────────

const ANY = Object.freeze({ allow: [], block: [], anySite: true });

test("any site is a job's only where its own project has it on, beside its lists and never by a near spelling of a folder (#1876)", () => {
	const rows = projects([{ id: "open", members: ["github:acme/web", "/srv/shop"], anySite: {} }, { id: "shut", members: ["github:acme/api"], egress: { allow: ["files.example.com"] } }], 10);
	const of = (job) => jobListsOf(job, { projects: rows });
	assert.deepEqual(of({ kind: "github", repo: "acme/web" }), ANY);
	assert.deepEqual(of({ kind: "github", repo: "acme/api" }), { allow: ["files.example.com"], block: [] });
	assert.equal(of({ kind: "github", repo: "acme/none" }), NO_LISTS);
	assert.deepEqual(of({ kind: "local", folder: "/srv/shop" }), ANY);
	assert.equal(of({ kind: "local", folder: "/srv/SHOP" }), NO_LISTS, "another folder where a case can tell two apart");
	assert.equal(sameLists(ANY, { allow: [], block: [] }), false);
	assert.equal(sameLists(ANY, { ...ANY }), true);
	assert.deepEqual(withoutRelayed(ANY, ["api.openai.com"]), { allow: [], block: ["api.openai.com"], anySite: true }, "a provider the relay serves stays shut");
});

test("the grant says any site in a line of its own, and the helper opens names with it, never an address in any spelling (#1876)", async () => {
	const dir = tempDir("egress-grant-");
	const { run, asked } = runner(dir);
	assert.equal(grantText(NETWORK, ["dev-board"], { ...LISTS, anySite: true }), `network ${NETWORK}\ndev-board\njob lists\nhost .mirror.example\nhost files.example.com\nblock .ads.example\nblock evil.example.com\nany site\n`);
	// Cut at the length it had without the switch, as Docker Desktop shows it for a moment, it is the grant from before: any site is never read without the blocks.
	const before = grantText(NETWORK, ["dev-board"], LISTS);
	assert.equal(grantText(NETWORK, ["dev-board"], { ...LISTS, anySite: true }).slice(0, before.length), before);
	assert.equal((await grantOnAttach({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: [], lists: ANY, run })).ok, true);
	assert.equal(asked.at(-1)[1], "192.168.148.2 pi-dispatch.invalid anysite\n");
	const ask = (...hosts) => spawnSync("bash", ["-c", readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`)], { input: hosts.map((h) => `192.168.148.2 ${h} anysite\n`).join(""), encoding: "utf8" }).stdout.trim().split("\n");
	const names = ["parcels.example.com", "PARCELS.example.com", "xn--bcher-kva.example", "a_b.example.com", "1.example"];
	assert.deepEqual(ask(...names), names.map(() => "OK"));
	const none = ["93.184.216.34", "10.0.0.1", "1572395042", "0x5db8d822", "0x7f.1", "127.1", "1.2.3.0x4", "%5B::1%5D", "%5Bfd00::5%5D", "::1", "localhost", "intranet", "a.example.", "a.example%2F", "a%2eexample", "a%2f.example", "user@a.example", "", "a..1", "x".repeat(254) + ".example"];
	assert.deepEqual(ask(...none), none.map(() => "ERR"));
	// Off: the same file with its other lines, or none, and the change is proved by what the helper then says.
	const change = (lists) => changeGrant({ bin: "docker", proxy: PROXY, network: NETWORK, dir, ids: [], lists, run });
	assert.equal((await change({ allow: ["files.example.com"], block: [] })).ok, true);
	assert.ok(asked.at(-1)[1].includes("pi-dispatch.invalid anysite"));
	assert.deepEqual(ask("parcels.example.com", "files.example.com"), ["ERR", "ERR"]);
	assert.equal((await change(ANY)).ok, true);
	assert.deepEqual(ask("parcels.example.com"), ["OK"]);
	assert.equal((await change(NO_LISTS)).ok, true);
	assert.deepEqual(ask("parcels.example.com"), ["ERR"]);
	// A line that only begins so, a project's blocked host and a resident open nothing.
	for (const grant of ["network n\njob lists\nany sites\n", "network n\njob lists\nhost any site\n", "network n\nresident bob\nhost a.example\n", "network n\nany site"]) {
		writeFileSync(join(dir, "192.168.148.2"), grant);
		assert.deepEqual(ask("parcels.example.com"), ["ERR"], grant);
	}
});

test("an older proxy goes on holding the lists and is not given any site: its rules, its helper and squid itself each have to know it (#1876)", () => {
	const older = SHIPPED_RULES.find((r) => r.since === "5.9.0").rules.join("\n");
	const judge = (answer) => judgeHeld(answerOf(answer), { blocklist: BLOCKED, changedAt: CHANGED });
	assert.deepEqual(judge({ rules: `${older}\n`, any: "listed" }), { held: true });
	assert.deepEqual(judge({ rules: `${older}\n` }), { held: true }, "a newer helper beside older rules");
	assert.deepEqual(judge({ any: "listed" }), { held: true }, "newer rules beside an older helper, or not read yet");
	assert.deepEqual(judge({ any: "" }), { held: true });
	const bound = RULES.split("\n").filter((line) => line.startsWith("tcp_outgoing_address "));
	assert.equal(bound.length, 4);
	for (const line of bound) assert.deepEqual(judge({ rules: RULES.replace(`${line}\n`, "") }), { held: true }, `${line}: without it a name that changes gets through`);
	assert.deepEqual(judge({ rules: `tcp_outgoing_address 192.0.2.7\n${RULES}` }), { held: true }, "an operator's own way out stands before the bound");
	assert.deepEqual(judge({ rules: `${older}\ntcp_outgoing_address 192.0.2.7\n` }), { held: true });
	const range = /^acl own_network dst 0.*$/m.exec(RULES)[0];
	assert.equal(judge({ rules: RULES.replace(range, range.replace(" 10.0.0.0/8", "")) }).held, false, "a range taken out is an edited rule");
});

test("a refused request of a job with any site says that the site is not public, so nobody is asked to allow it (#1876)", () => {
	const of = (host, o = {}) => refusalReasonOf({ method: "CONNECT", host, port: 443, ...o.line }, { everyone: { allow: [".open.example"], block: ["ads.example"] }, lists: { allow: ["nas.example"], block: ["shut.example"] }, anySite: true });
	assert.deepEqual([of("router.example"), of("10.0.0.1"), of("ads.example"), of("shut.example"), of("nas.example"), of("a.example", { line: { port: 22 } })], ["not-public", "not-public", "blocked-everyone", "blocked-project", "proxy", "port"]);
	assert.ok(REFUSAL_REASONS.includes("not-public"));
});

test("the wiring: any site is a venue's to give only once its own proxy proved it, and the machine's line says which can (#1876)", async () => {
	const dir = tempDir("egress-wiring-");
	writeFileSync(join(dir, "egress-allowlist.conf"), ".open.example\n");
	writeFileSync(join(dir, "egress-blocklist.conf"), BLOCKED);
	const rows = projects([{ id: "open", members: ["github:acme/web"], anySite: {} }], 10);
	let any = { docker: true, podman: false };
	const w = makeEgressWiring({ dir, armed: true, bins: ["docker", "podman"], venueOf: (job) => job.backend ?? "local", projects: () => rows, triggersPath: join(dir, "none.json"), held: async ({ bin }) => ({ held: true, ...(any[bin] && { anySite: true }) }) });
	const [mine, other] = [{ kind: "github", repo: "acme/web" }, { kind: "github", repo: "acme/none" }];
	assert.deepEqual([w.anySiteField(), w.anySite(mine)], ["", false], "nothing proved yet");
	for (const bin of ["docker", "podman"]) await w.jobEgress.held({ bin });
	assert.deepEqual([w.anySiteField(), w.anySite(mine), w.anySite({ ...mine, backend: "podman" })], ["docker=yes,podman=no", true, false]);
	assert.deepEqual(parseAnySiteField(w.anySiteField()), [{ runtime: "docker", able: true }, { runtime: "podman", able: false }]);
	any = { docker: true, podman: true };
	await w.jobEgress.held({ bin: "podman" });
	assert.deepEqual([w.anySite({ ...mine, backend: "podman" }), w.anySite(other)], [true, false]);
	assert.equal(w.listsNeeded({ kind: "github", repo: "acme/web" }), true, "everyone's block has to hold, as for every job");
	assert.deepEqual([["off"], [""], [undefined], ["docker=maybe"], ["docker=yes,docker=yes,podman=no"]].map(([text]) => parseAnySiteField(text)), [[], null, null, null, null]);
	writeFileSync(join(dir, "egress-blocklist.conf"), "");
	assert.equal(w.listsNeeded({ kind: "github", repo: "acme/web" }), false, "any site alone is no list: a proxy that cannot give it stops no job");
});
