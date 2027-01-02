import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { followUpsBackOn, mergeShadowKeptBy, EMPTY_PROJECTS_FINGERPRINT, escapeControls, PROJECTS_VERSION, PROJECT_ID_RE, isProjectId, loadProjects, parseProjects, projectOf, projectOptsOut, projectsFingerprint, projectsFingerprintInput, projectsVersionFor, roadmapTakesCommand, storedAnySite, storedRoadmap } from "../src/projects.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const wrap = (projects, version = 1) => JSON.stringify({ version, projects });
const parse = (projects, version) => parseProjects(wrap(projects, version), "projects.json");
const refused = (projects, re, version) => assert.throws(() => parse(projects, version), (e) => e.piDispatchConfig === true && re.test(e.message), String(re));

// ── the parser ──────────────────────────────────────────────────────────────────────────────────────────

test("parseProjects accepts the issue's example and normalizes each project to { id, name, members }", () => {
	const projects = parse([{ id: "shop", name: "Webshop", members: ["github:acme/web", "forgejo:acme/platform", "/srv/shop-tools"], note: "dropped" }]);
	assert.deepEqual(projects, [{ id: "shop", name: "Webshop", members: ["github:acme/web", "forgejo:acme/platform", "/srv/shop-tools"] }]);
	assert.deepEqual(parse([{ id: "a", members: ["gitlab:grp/sub/repo"] }]), [{ id: "a", name: null, members: ["gitlab:grp/sub/repo"] }], "name absent reads null");
	assert.deepEqual(parse([]), [], "an empty list is valid: no projects");
	assert.equal(PROJECTS_VERSION, 11, "issue #1848: the command that may write a roadmap; issue #1876: any site; issue #1778: only this login; issue #1668: the parts of a project; issue #1329: a project that shows no custom views; issue #1315: what a project keeps for a person; issue #1363: a project's goal and the words of a roadmap's alone; issue #1416: a project's egress lists; issue #1241: a council that decides; issue #1240: a project's council; its opt-out of follow-ups at 3 (issue #1309), its roadmap block at 2 (issue #1254)");
});

test("a local member is stored resolved, and a qualified member trimmed and NFC", () => {
	const [p] = parse([{ id: "a", members: ["  /srv//shop-tools/ ", " github:acme/we\u0301b "] }]);
	assert.deepEqual(p.members, [resolve("/srv/shop-tools"), "github:acme/w\u00e9b"]);
});

test("the version: required, an integer >= 1, and a newer one is refused", () => {
	assert.throws(() => parseProjects(JSON.stringify({ projects: [] }), "p.json"), /must have "version": 1 or higher/);
	assert.throws(() => parseProjects(JSON.stringify({ version: 0, projects: [] }), "p.json"), /must have "version": 1 or higher/);
	assert.throws(() => parseProjects(JSON.stringify({ version: "1", projects: [] }), "p.json"), /must have "version": 1 or higher/);
	// Issue #1254 raised the version to 2 (a project's roadmap block), issue #1309 part 3 to 3 (its opt-out of follow-ups), issue
	// #1240 to 4 (its council), issue #1241 to 5 (a council that decides), as issue #1363 (a goal, and three words of a roadmap's alone) and issue #1416 (egress lists), issue #1315 to 6 (`optOut`), issue #1329 to 7 (`custom-views` in it); issue #1668 to 8 (its parts), issue #1778 to 9 (`onlyLogins`), issue #1876 to 10 (`anySite`), issue #1848 to 11 (a roadmap's `command`); 12 is newer than this build.
	refused([], /written by a newer pi-dispatch \(version 12; this build understands 11\)/, 12);
});

test("the shape: an object with a projects array, each project an object", () => {
	assert.throws(() => parseProjects("[]", "p.json"), /must be an object/);
	assert.throws(() => parseProjects(JSON.stringify({ version: 1 }), "p.json"), /"projects" array/);
	refused(["shop"], /project at index 0: must be an object/);
});

test("version 5 holds a goal and egress lists: a file declaring 4 with either one is refused by its name", () => {
	const member = { id: "shop", members: ["github:acme/web"] };
	for (const [field, extra] of [["goal", { goal: { name: "Launch", date: "2027-01-15" } }], ["egress", { egress: { allow: ["api.example.com"] } }]]) {
		assert.equal(parse([{ ...member, ...extra }], 5).length, 1, field);
		refused([{ ...member, ...extra }], new RegExp(`${field}[^]*version|version[^]*${field}`), 4);
	}
});

test("optOut: version 6 names what a project keeps for a person, in a closed set, and which project keeps a grant's Back to shadow (#1315)", () => {
	const shop = { id: "shop", members: ["github:acme/web", "github:acme/api"], optOut: ["merge-shadow"] };
	assert.deepEqual(parse([shop], 6)[0].optOut, ["merge-shadow"]);
	assert.deepEqual(parse([{ ...shop, optOut: ["merge-shadow", "model-relay"] }], 7)[0].optOut, ["merge-shadow", "model-relay"]);
	const rows = parse([{ ...shop, optOut: ["model-relay"] }, { id: "ops", members: ["github:acme/ops"] }], 7);
	assert.throws(() => parse([{ ...shop, optOut: ["model-relay"] }], 6), /optOut needs "version": 7/, "an older build does not know the word");
	assert.deepEqual([["shop", "model-relay"], ["shop", "merge-shadow"], ["ops", "model-relay"], [null, "model-relay"], ["gone", "model-relay"]].map(([id, word]) => projectOptsOut(id, word, rows)), [true, false, false, false, false]);
	assert.equal(projectOptsOut("shop", "model-relay", null), false);
	assert.equal(Object.hasOwn(parse([{ id: "shop", members: ["github:acme/web"] }], 6)[0], "optOut"), false, "absent stays absent");
	refused([shop], /optOut[^]*version|version[^]*optOut/, 5);
	for (const optOut of ["merge-shadow", ["merge"], ["merge-shadow", "merge-shadow"], [7], null]) refused([{ ...shop, optOut }], /optOut/, 6);
	// Issue #1329: a word that came later needs the version that knows it, and an older file cannot hold it.
	assert.deepEqual(parse([{ ...shop, optOut: ["merge-shadow", "custom-views"] }], 7)[0].optOut, ["merge-shadow", "custom-views"]);
	refused([{ ...shop, optOut: ["custom-views"] }], /optOut needs "version": 7/, 6);
	assert.deepEqual([["merge-shadow"], ["custom-views"], ["custom-views", "merge-shadow"]].map((optOut) => projectsVersionFor([{ ...shop, optOut }])), [6, 7, 7]);
	for (const near of ["optout", "opt_out", "optOuts"]) refused([{ id: "shop", members: ["github:acme/web"], [near]: ["merge-shadow"] }], /optOut/, 6);
	const projects = parse([shop, { id: "docs", members: ["github:acme/docs"] }], 6);
	const cron = (repository) => ({ on: { type: "cron", id: "x" }, run: { kind: "github", repository } });
	assert.equal(mergeShadowKeptBy(cron("acme/web"), projects), "shop");
	assert.equal(mergeShadowKeptBy(cron("acme/docs"), projects), null);
	assert.equal(mergeShadowKeptBy(cron("acme/none"), projects), null, "a repository of no project");
	assert.equal(mergeShadowKeptBy({ on: { type: "label", any: ["pi:go"] }, run: { kind: "github" } }, projects), "shop", "one label row serves every repository of its forge, so one project that keeps it is enough");
	assert.equal(mergeShadowKeptBy({ on: { type: "label", any: ["pi:go"] }, run: { kind: "forgejo" } }, projects), null, "another forge's");
	assert.equal(projectsFingerprint(parse([shop], 6)), projectsFingerprint(parse([{ id: "shop", members: shop.members }], 6)), "it changes no scope, so no worker reads it as another list");
});

test("an id must match the charset: Shop, a:b, a 33-character id, a leading dash and a slash are refused", () => {
	for (const id of ["Shop", "a:b", "x".repeat(33), "-shop", "a/b", "a#b", "", " shop", 7, null]) {
		refused([{ id, members: ["github:acme/web"] }], /project at index 0: id must match/);
	}
	assert.deepEqual(parse([{ id: "x".repeat(32), members: ["github:acme/web"] }])[0].id, "x".repeat(32), "32 characters is the ceiling");
	assert.equal(parse([{ id: "0-shop-2", members: ["github:acme/web"] }])[0].id, "0-shop-2");
	assert.equal(PROJECT_ID_RE.source, "^[a-z0-9][a-z0-9-]{0,31}$", "the contract's pattern, as written in INT-PROJECTS-FILE-CONTRACT");
});

test("a duplicate id is refused, naming both indexes", () => {
	refused([{ id: "shop", members: ["github:acme/web"] }, { id: "shop", members: ["github:acme/api"] }], /project at index 1: duplicate id "shop" \(first at index 0\)/);
});

test("a scope claimed by two projects is refused, naming BOTH ids", () => {
	refused([{ id: "a", members: ["github:acme/web"] }, { id: "b", members: ["github:acme/web"] }], /"github:acme\/web" is claimed by both "a" and "b"/);
	// Two spellings of one folder are one scope.
	refused([{ id: "a", members: ["/srv/site"] }, { id: "b", members: ["/srv/site/"] }], /claimed by both "a" and "b"/);
	// One repo on two forges is two scopes, so it may sit in two projects.
	assert.equal(parse([{ id: "a", members: ["github:acme/web"] }, { id: "b", members: ["forgejo:acme/web"] }]).length, 2);
});

test("a member listed twice in one project is refused", () => {
	refused([{ id: "a", members: ["/srv/site", "/srv/site/."] }], /member 1: ".*site" is listed twice/);
});

test("members: empty, missing, or not an array is refused", () => {
	refused([{ id: "a", members: [] }], /members must be a non-empty array/);
	refused([{ id: "a" }], /members must be a non-empty array/);
	refused([{ id: "a", members: "github:acme/web" }], /members must be a non-empty array/);
	refused([{ id: "a", members: [""] }], /member 0: must be a non-empty string/);
	refused([{ id: "a", members: [7] }], /member 0: must be a non-empty string/);
});

test("a bare member is refused, naming the qualified spelling", () => {
	refused([{ id: "a", members: ["acme/web"] }], /"acme\/web" is a bare repo, which names that repo on every forge; write it with its forge, such as github:acme\/web/);
});

test("a relative folder, an unknown prefix, a malformed qualified repo and a glob are refused", () => {
	// A relative folder name reads as a bare scope, and is refused as one: it is not an absolute folder.
	refused([{ id: "a", members: ["shop-tools"] }], /is a bare repo/);
	refused([{ id: "a", members: ["./shop-tools"] }], /is a bare repo/);
	refused([{ id: "a", members: ["gitub:acme/web"] }], /unknown prefix "gitub:"/);
	refused([{ id: "a", members: ["project:shop"] }], /unknown prefix "project:"/);
	refused([{ id: "a", members: ["github:acme/web/"] }], /is not a forge repo/);
	refused([{ id: "a", members: ["github:acme/*"] }], /no globs/);
	refused([{ id: "a", members: ["*"] }], /no globs/);
});

test("a drive path on a POSIX host is refused rather than kept as a member no job can have", { skip: process.platform === "win32" ? "a drive path is absolute here" : false }, () => {
	refused([{ id: "a", members: ["C:\\srv\\site"] }], /is not an absolute path on this host/);
});

test("name: optional display text; a bad one is refused WITHOUT quoting it", () => {
	assert.equal(parse([{ id: "a", name: "  Web Shop  ", members: ["github:acme/web"] }])[0].name, "Web Shop");
	assert.equal(parse([{ id: "a", name: null, members: ["github:acme/web"] }])[0].name, null);
	for (const name of ["", "   ", 7, "Private\nName", "P".repeat(121)]) {
		assert.throws(
			() => parse([{ id: "a", name, members: ["github:acme/web"] }]),
			(e) => /project at index 0 \("a"\): name, when given, must be a string/.test(e.message) && (typeof name !== "string" || name.trim() === "" || !e.message.includes(name.trim())),
		);
	}
});

test("invalid JSON is refused without the parser's message, which quotes file text (a name stays out of every log)", () => {
	assert.throws(
		// An unquoted name: Node's own message here quotes the text around the fault ("Private Pe"), measured on Node 23.
		() => parseProjects('{ "version": 1, "projects": [ { "id": "a", "name": Private Person } ] }', "p.json"),
		(e) => e.piDispatchConfig === true && /^projects file is not valid JSON/.test(e.message) && !e.message.includes("Private"),
	);
});

test("isProjectId is the record's charset check", () => {
	assert.equal(isProjectId("shop"), true);
	for (const v of ["Shop", "", null, undefined, 3, "a b", "x".repeat(33), "Webshop Name"]) assert.equal(isProjectId(v), false, String(v));
});

// ── the loader ──────────────────────────────────────────────────────────────────────────────────────────

test("loadProjects: unset is [], an empty value or a missing file is refused, a file loads", () => {
	assert.deepEqual(loadProjects({ projectsFile: null }), []);
	assert.deepEqual(loadProjects({}), []);
	assert.throws(() => loadProjects({ projectsFile: "" }), /projects file does not exist: $/);
	const dir = tempDir("pi-projects-");
	const file = join(dir, "projects.json");
	assert.throws(() => loadProjects({ projectsFile: file }), /does not exist/);
	writeFileSync(file, wrap([{ id: "shop", members: ["github:acme/web"] }]));
	assert.deepEqual(loadProjects({ projectsFile: file }), [{ id: "shop", name: null, members: ["github:acme/web"] }]);
	// The injectable seams, the scoped-limits loader's shape.
	const seen = [];
	const io = { existsSync: () => true, readFileSync: (p) => (seen.push(p), wrap([])) };
	assert.deepEqual(loadProjects({ projectsFile: "/x/projects.json" }, io), []);
	assert.deepEqual(seen, ["/x/projects.json"]);
});

// ── projectOf ───────────────────────────────────────────────────────────────────────────────────────────

const PROJECTS = parse([
	{ id: "shop", name: "Webshop", members: ["github:acme/web", "forgejo:acme/platform", "/srv/shop-tools"] },
	{ id: "ops", members: ["gitlab:acme/web"] },
]);

test("projectOf matches a forge job by kind:repo, so one repo on two forges resolves to two projects", () => {
	assert.equal(projectOf({ kind: "github", repo: "acme/web" }, PROJECTS), "shop");
	assert.equal(projectOf({ kind: "forgejo", repo: "acme/platform" }, PROJECTS), "shop");
	assert.equal(projectOf({ kind: "gitlab", repo: "acme/web" }, PROJECTS), "ops");
	assert.equal(projectOf({ kind: "forgejo", repo: "acme/web" }, PROJECTS), null, "a forge whose acme/web is no member");
	assert.equal(projectOf({ kind: "github", repo: "acme/api" }, PROJECTS), null, "a non-member");
});

test("projectOf never resolves by bare repo: a member is only ever the qualified spelling", () => {
	// A job with no kind has no qualified scope, so it belongs to no project even though its repo is a member's.
	assert.equal(projectOf({ repo: "acme/web" }, PROJECTS), null);
	// And a hand-built list holding a bare spelling (the parser refuses one) still matches nothing.
	assert.equal(projectOf({ kind: "github", repo: "acme/web" }, [{ id: "bare", members: ["acme/web"] }]), null);
});

test("projectOf matches a local job by its resolved folder", () => {
	assert.equal(projectOf({ kind: "local", folder: "/srv/shop-tools" }, PROJECTS), "shop");
	assert.equal(projectOf({ kind: "local", folder: "/srv/shop-tools/" }, PROJECTS), "shop", "a trailing slash is one folder");
	assert.equal(projectOf({ kind: "local", folder: "/srv/x/../shop-tools" }, PROJECTS), "shop");
	assert.equal(projectOf({ kind: "local", folder: "/srv/other" }, PROJECTS), null);
});

test("projectOf is null with no projects, no job, or no scope", () => {
	assert.equal(projectOf({ kind: "github", repo: "acme/web" }, []), null);
	assert.equal(projectOf({ kind: "github", repo: "acme/web" }, null), null);
	assert.equal(projectOf(undefined, PROJECTS), null);
	assert.equal(projectOf({ kind: "github" }, PROJECTS), null);
	assert.equal(projectOf({ kind: "local" }, PROJECTS), null);
});

// ── the fleet fingerprint (issue #499 part C) ───────────────────────────────────────────────────────────

test("fpProjects hashes ids and member hashes only: never a name, never a member in clear", () => {
	const projects = parse([
		{ id: "shop", name: "Private Webshop Name", members: ["github:acme/web", "/srv/private-folder"] },
		{ id: "tools", name: "\u202eevil", members: ["forgejo:acme/tools"] },
	]);
	const input = projectsFingerprintInput(projects);
	const text = JSON.stringify(input);
	for (const secret of ["Private Webshop Name", "Webshop", "evil", "acme/web", "/srv/private-folder", "private-folder", "acme/tools"]) assert.ok(!text.includes(secret), `${secret} is not in the input`);
	assert.deepEqual(input.map((p) => p.id), ["shop", "tools"]);
	for (const p of input) for (const m of p.members) assert.match(m, /^[0-9a-f]{16}$/, "a member is its hash");
	assert.match(projectsFingerprint(projects), /^[0-9a-f]{16}$/);
});

test("fpProjects moves with an id and with membership, and not with a name or the order", () => {
	const base = parse([{ id: "shop", name: "A", members: ["github:acme/web", "/srv/a"] }, { id: "ops", members: ["/srv/b"] }]);
	const fp = projectsFingerprint(base);
	assert.equal(projectsFingerprint(parse([{ id: "ops", members: ["/srv/b"] }, { id: "shop", name: "B", members: ["/srv/a", "github:acme/web"] }])), fp, "a renamed name and a reordered file agree");
	assert.notEqual(projectsFingerprint(parse([{ id: "shop", members: ["github:acme/web"] }, { id: "ops", members: ["/srv/b", "/srv/a"] }])), fp, "a member moved to another project disagrees");
	assert.notEqual(projectsFingerprint(parse([{ id: "store", members: ["github:acme/web", "/srv/a"] }, { id: "ops", members: ["/srv/b"] }])), fp, "a renamed id disagrees");
	assert.notEqual(projectsFingerprint(parse([{ id: "shop", members: ["forgejo:acme/web", "/srv/a"] }, { id: "ops", members: ["/srv/b"] }])), fp, "the same repo on another forge disagrees");
	assert.equal(projectsFingerprint([]), EMPTY_PROJECTS_FINGERPRINT, "no projects is a fingerprint of its own, never an abstention");
	assert.notEqual(fp, EMPTY_PROJECTS_FINGERPRINT);
});

test("a refusal escapes C1, bidi and zero-width characters a folder member may hold (PR #569's review)", () => {
	const evil = "/srv/a\u202egnp\u009b\u200b";
	assert.throws(
		() => parse([{ id: "shop", members: [evil] }, { id: "ops", members: [evil] }]),
		(e) => /claimed by both/.test(e.message) && !/[\u202e\u009b\u200b]/.test(e.message) && e.message.includes("\\u{202E}") && e.message.includes("\\u{009B}"),
	);
	assert.equal(escapeControls("a\u2066b\u{e0041}c"), "a\\u{2066}b\\u{E0041}c");
	assert.equal(escapeControls("plain /srv/caf\u00e9 \u05d0"), "plain /srv/caf\u00e9 \u05d0", "letters of any script are kept");
});

test("followUpsBackOn: the members no project opts out any more, read without case as the opt-out itself is (issue #1309)", () => {
	const web = { id: "web", members: ["github:acme/web", "github:acme/api"], followUps: false };
	assert.deepEqual(followUpsBackOn([web], [web]), []);
	assert.deepEqual(followUpsBackOn([web], [{ ...web, members: ["github:Acme/Web"] }]), ["github:acme/api"]);
	assert.deepEqual(followUpsBackOn([{ ...web, members: ["github:Acme/Web"] }], [{ ...web, members: ["github:acme/web"] }]), []);
	assert.deepEqual(followUpsBackOn([web], [{ id: "web", members: web.members }]), web.members, "the switch itself");
	assert.deepEqual(followUpsBackOn([web], [{ ...web, members: ["github:acme/web"] }, { id: "ops", members: ["github:acme/api"] }]), ["github:acme/api"], "moved to one that has them");
	assert.deepEqual(followUpsBackOn([web], [{ ...web, members: ["github:acme/web"] }, { id: "ops", members: ["github:acme/api"], followUps: false }]), [], "moved to one that opted out too");
	assert.deepEqual(followUpsBackOn([{ id: "web", members: ["github:acme/web"] }], []), [], "a project that never opted out ends nothing");
	for (const nothing of [null, undefined, [{}], [{ followUps: false }]]) assert.deepEqual(followUpsBackOn(nothing, nothing), []);
});

test("taskKinds: a person's own rules on what the tasks are for, in their order, and every other shape refuses the file (#1572)", () => {
	const shop = (taskKinds, more = {}) => ({ id: "shop", members: ["github:acme/web"], taskKinds, ...more });
	assert.deepEqual(parse([shop([{ kind: "product", label: " Customer " }, { kind: "self", automation: "Repair main" }])], 7)[0].taskKinds, [{ kind: "product", label: "Customer" }, { kind: "self", automation: "Repair main" }]);
	assert.equal(Object.hasOwn(parse([{ id: "shop", members: ["github:acme/web"] }], 7)[0], "taskKinds"), false, "absent stays absent");
	refused([shop([{ kind: "product", label: "customer" }])], /taskKinds[^]*version|version[^]*taskKinds/, 6);
	for (const [rules, re] of [
		[{ product: ["customer"] }, /must be a list/], [[{ kind: "feature", label: "a" }], /kind must be product, upkeep, self/], [[{ kind: "none", label: "a" }], /kind must be/],
		[[{ kind: "product" }], /needs a label or an automation/], [[{ kind: "product", label: "a", automation: "b" }], /one of the two/], [[{ kind: "product", label: "a", title: "x" }], /nothing else/],
		[[{ kind: "product", label: "a" }, { kind: "upkeep", label: "A" }], /would never be used/], [[{ kind: "product", label: "a\u202eb" }], /its label/], [["product"], /must be an object/],
		[Array.from({ length: 51 }, (_, i) => ({ kind: "product", label: `l${i}` })), /at most 50/],
	]) refused([shop(rules)], re, 7);
	refused([{ id: "shop", members: ["github:acme/web"], taskkinds: [] }], /did you mean "taskKinds"/, 7);
});

test("anySite: version 10, on by being there, with when and by whom; no word in it is ever read as on or off (#1876)", () => {
	const shop = { id: "shop", members: ["github:acme/web"] };
	const said = { since: "2027-01-01T12:00:00Z", by: "sam" };
	assert.deepEqual(parse([{ ...shop, anySite: said }], 10)[0].anySite, said);
	assert.deepEqual(parse([{ ...shop, anySite: {} }], 10)[0].anySite, {}, "by hand, with nothing said");
	assert.equal(Object.hasOwn(parse([shop], 10)[0], "anySite"), false, "absent stays absent");
	refused([{ ...shop, anySite: said }], /anySite needs "version": 10/, 9);
	for (const anySite of [true, false, "on", null, [], { on: false }, { since: "yesterday" }, { since: "2027-13-01T12:00:00Z" }, { by: "" }, { by: "a\nb" }, { by: "x".repeat(129) }]) refused([{ ...shop, anySite }], /anySite/, 10);
	for (const key of ["anysite", "any_site", "anySites", "allSites"]) refused([{ ...shop, [key]: {} }], /did you mean "anySite"/, 10);
	assert.equal(projectsVersionFor([{ ...shop, anySite: {} }]), 10);
	assert.deepEqual([storedAnySite(undefined), storedAnySite({}), storedAnySite(said)], [undefined, {}, said]);
	// Two machines that differ in it open different sites to the same job; when and by whom opens nothing.
	const print = (extra) => projectsFingerprint(parse([{ ...shop, ...extra }], 10));
	assert.notEqual(print({}), print({ anySite: {} }));
	assert.equal(print({ anySite: said }), print({ anySite: {} }));
});

test("a roadmap's command (#1848): one name and nothing else, at version 11, written back as it is, and matched by the name of the line alone", () => {
	const row = (roadmap) => [{ id: "shop", members: ["github:acme/web"], roadmap: { mode: "keep", ...roadmap } }];
	const [read] = parse(row({ command: "plan" }), 11);
	assert.equal(read.roadmap.command, "plan");
	assert.equal(storedRoadmap(read.roadmap).command, "plan");
	assert.equal(projectsVersionFor([read]), 11);
	assert.ok(projectsVersionFor(parse(row({}), 2)) < 11, "a roadmap without one keeps its version");
	refused(row({ command: "plan" }), /command needs "version": 11/, 10);
	for (const command of ["", "/plan", "plan web", "plan:1", " plan", "plan\n", 5, null, "a".repeat(65)]) refused(row({ command }), /command must be the name of one command/, 11);
	assert.deepEqual(["plan", "plan web", "plan  x", "planner", "plan:1", "Plan", "", undefined].map((line) => roadmapTakesCommand({ command: "plan" }, line)), [true, true, true, false, false, false, false, false]);
	assert.equal(roadmapTakesCommand({}, "plan"), false);
	assert.equal(roadmapTakesCommand(null, undefined), false);
});
