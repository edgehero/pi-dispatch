import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import {
	RESIDENT_MODELS_MAX,
	RESIDENT_REFUSAL_REASONS,
	directoriesOverlap,
	isResidentsNearMiss,
	mountableHostPath,
	residentDirectories,
	residentEntryDigest,
	residentFolderRefusal,
	residentPaths,
	residentStartRefusal,
	RESIDENT_GRANT_ENTRIES_MAX,
	RESIDENT_MESSAGES_PEERS_MAX,
	residentsBlockVersion,
	validateResidents,
} from "../src/residents.mjs";

// The residents block (issue #1136, INT-RESIDENTS-BLOCK): one test per load rule, the stamp and the near miss, the
// digest, the start refusals and the folder overlap. The loader is pure, so each rule is driven through the shape alone,
// and the keys a resident declares through `parseTriggersDocument`, the one place they are judged.

const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const base = (over = {}) => ({ purpose: "Decides what to queue next", image: IMAGE, command: "/triage --since 1h", folder: "/srv/triage", worker: "mini2", venue: "local", ...over });
const block = (entries) => validateResidents(entries, "/t.json");
const one = (over) => block({ triage: base(over) }).triage;
const refuses = (entries, pattern, label) => assert.throws(() => block(entries), (error) => error.piDispatchConfig === true && pattern.test(error.message), label ?? String(pattern));
const refusesOne = (over, pattern) => refuses({ triage: base(over) }, pattern, JSON.stringify(over));
const doc = (residents, version = 14) => JSON.stringify({ version, triggers: [], residents });

test("a minimal entry normalizes with its defaults, frozen, on no side, and its runtime names follow the name (#1136)", () => {
	const entry = one();
	assert.equal(entry.name, "triage");
	assert.equal(entry.memory, "1g");
	assert.equal(entry.cpus, "0.5");
	assert.deepEqual([entry.memMiB, entry.cpuCenti], [1024, 50]);
	assert.deepEqual(entry.heartbeat, { missedAfterSeconds: 120 });
	assert.deepEqual(entry.restart, { maxRestarts: 5, withinMinutes: 10 });
	assert.deepEqual(entry.reads, { triggers: [], repos: [], folders: [] });
	assert.deepEqual([entry.egress, entry.privateEndpoints, entry.exchange, entry.models, entry.forge, entry.project], [[], [], null, null, null, null]);
	assert.equal(entry.side, "none");
	assert.ok(Object.isFrozen(entry) && Object.isFrozen(entry.reads) && Object.isFrozen(entry.reads.triggers) && Object.isFrozen(entry.egress));
	assert.ok(Object.isFrozen(block({ triage: base() })));
	assert.equal(validateResidents(undefined, "/t.json"), undefined, "no block, nothing returned");
	assert.deepEqual(block({}), {}, "an empty block is a block");
	// Sizes in the job size grammar, written back in the one spelling.
	const sized = one({ memory: "1536m", cpus: 1 });
	assert.deepEqual([sized.memory, sized.cpus, sized.memMiB, sized.cpuCenti], ["1536m", "1", 1536, 100]);
});

test("the block is stamped 14: a file holding it, even empty, needs version 14, and a file without it keeps its version (#1136)", () => {
	assert.equal(TRIGGERS_FILE_VERSION, 30, "issue #1848: run.roadmap beside run.command needs 30. issue #1778: the agent of a provider's models and a pool's agents need 29, and only this login needs 28. issue #1683: a shared model pool's name needs 27. issues #1626 and #1268: run.onlyWhenOff and what a dispatcher may start need 26. issue #1569: run.followUp without run.resume needs 25. issue #1568: run.followUp.maxTries at 4 or 5 needs 24, run.repositoryLock at 23. issue #1456: run.maxTurns or run.maxCostUsd at \"none\", and issue #1359: an automation switched off, need 21; issue #1409: run.thinkingLevel needs 20; issue #1394: run.locks needs 19; issue #1266 and #1263: an entry with messages or forgeRead needs 18; issue #834: a cron run on a repository, and issue #1193: a model role listing candidates, need 17; issue #1191: an entry with console needs 16; issue #1163: an entry listing more than four models needs 15");
	assert.equal(triggersFileVersionFor({ triggers: [], residents: {} }), 14);
	assert.equal(triggersFileVersionFor({ triggers: [] }), 1, "no existing file moves");
	assert.deepEqual(parseTriggersDocument(doc({}), "/t.json").residents, {});
	for (const version of [undefined, 1, 13]) {
		const text = JSON.stringify({ ...(version ? { version } : {}), triggers: [], residents: {} });
		assert.throws(() => parseTriggersDocument(text, "/t.json"), /top-level "residents" needs triggers file version 14, and the file declares/, String(version));
	}
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION + 1, triggers: [] }), "/t.json"), (error) => error.newer === true, "a newer file is newer, not broken");
	assert.equal(parseTriggersDocument(JSON.stringify({ triggers: [] }), "/t.json").residents, undefined, "no residents key when the file has none");
});

test("an entry listing more than four models stamps the file 15, which an earlier loader waits on rather than refusing as broken; four or fewer keep 14 (#1163)", () => {
	const pool = ["openrouter/nace-ai/drex-max-v2", "openrouter/typesafe/jev-1.14", "openrouter/perplexity/pplx-decider-v1.2", "openrouter/upstage/solar-decide", "openrouter/google/gemini-decision-1"];
	const entry = (models) => base({ models, dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://ci/openrouter" } });
	const four = { triage: entry(pool.slice(0, 4)) };
	const five = { triage: entry(pool) };
	assert.equal(triggersFileVersionFor({ triggers: [], residents: four }), 14, "four models move nothing");
	assert.equal(triggersFileVersionFor({ triggers: [], residents: five }), 15);
	assert.equal(triggersFileVersionFor({ triggers: [], residents: { triage: entry([...pool, "openrouter/anthropic/claude-sonnet-5.5"]), other: base() } }), 15, "one such entry stamps the whole file");
	assert.equal(residentsBlockVersion(five), 15);
	for (const odd of [null, [], "x", { triage: null }, { triage: { models: "a/1,a/2,a/3,a/4,a/5" } }]) assert.equal(residentsBlockVersion(odd), 1, JSON.stringify(odd));
	assert.equal(parseTriggersDocument(doc(five, 15), "/t.json").residents.triage.models.length, 5);
	assert.equal(parseTriggersDocument(doc(four, 14), "/t.json").residents.triage.models.length, 4);
	assert.throws(() => parseTriggersDocument(doc(five, 14), "/t.json"), (error) => error.newer === undefined && /top-level "residents" holds a value that needs triggers file version 15, and the file declares 14/.test(error.message));
	assert.throws(() => parseTriggersDocument(doc(five, 1), "/t.json"), /top-level "residents" needs triggers file version 15, and the file declares 1/, "the sentence names the larger of the two");
	// What a loader of issue #1136 meets: a file stamped 15 is newer, so it waits for an upgrade instead of refusing it.
	assert.throws(() => parseTriggersDocument(doc(five, 15), "/t.json", { supported: 14 }), (error) => error.newer === true);
});

test("pages: an optional { maxFiles?, maxFileMb? } in the store's ranges, present in the entry only when set, so an entry without it keeps its digest; with it the file needs 15 (#1162)", () => {
	assert.deepEqual(one({ pages: {} }).pages, { maxFiles: null, maxFileMb: null });
	assert.deepEqual(one({ pages: { maxFiles: 10, maxFileMb: 2 } }).pages, { maxFiles: 10, maxFileMb: 2 });
	assert.ok(Object.isFrozen(one({ pages: {} }).pages));
	assert.equal(Object.hasOwn(one(), "pages"), false, "absent, so the digest of every entry without it is what it was");
	// The digest of a minimal entry as issue #1136 computed it: an entry that never names pages restarts nobody at the upgrade.
	assert.equal(residentEntryDigest(one()), "7efa15751e9df577ff91c740574e96a67f133b50b021068019cb9ad10da2cfec");
	assert.notEqual(residentEntryDigest(one({ pages: {} })), residentEntryDigest(one()), "switching it on restarts the resident from the new entry");
	for (const [pages, pattern] of [[true, /pages must be \{ maxFiles\?, maxFileMb\?, questions\? \}/], [[], /pages must be/], [{ maxFiles: 0 }, /pages\.maxFiles must be a whole number from 1 to 200/], [{ maxFiles: 201 }, /from 1 to 200/], [{ maxFileMb: 1.5 }, /pages\.maxFileMb must be a whole number from 1 to 1024/], [{ maxFileMb: 1025 }, /from 1 to 1024/], [{ ask: true }, /pages\.ask is not a field \(pages holds maxFiles, maxFileMb and questions\)/]]) refusesOne({ pages }, pattern);
	assert.equal(residentsBlockVersion({ triage: base({ pages: {} }) }), 15);
	assert.equal(triggersFileVersionFor({ triggers: [], residents: { triage: base({ pages: {} }) } }), 15);
	assert.throws(() => parseTriggersDocument(doc({ triage: base({ pages: {} }) }, 14), "/t.json"), /top-level "residents" holds a value that needs triggers file version 15, and the file declares 14/);
	assert.deepEqual(parseTriggersDocument(doc({ triage: base({ pages: { maxFiles: 5 } }) }, 15), "/t.json").residents.triage.pages, { maxFiles: 5, maxFileMb: null });
	assert.equal(residentPaths("/r", "triage").pages, "/r/triage/pages");
});

test("pages.questions: true or false, kept only as true, so an entry that does not ask keeps its digest; the inbox and its counter beside the other folders (#1166)", () => {
	assert.deepEqual(one({ pages: { questions: true } }).pages, { maxFiles: null, maxFileMb: null, questions: true });
	assert.deepEqual(one({ pages: { questions: false, maxFiles: 3 } }).pages, { maxFiles: 3, maxFileMb: null });
	assert.equal(residentEntryDigest(one({ pages: { questions: false } })), residentEntryDigest(one({ pages: {} })), "false is no change, and restarts nobody");
	assert.notEqual(residentEntryDigest(one({ pages: { questions: true } })), residentEntryDigest(one({ pages: {} })), "switching questions on restarts the resident with its /inbox");
	for (const questions of ["true", 1, null, {}]) refusesOne({ pages: { questions } }, /pages\.questions must be true or false/);
	assert.equal(residentsBlockVersion({ triage: base({ pages: { questions: true } }) }), 15, "the pages key stamps 15 already");
	assert.equal(residentPaths("/r", "triage").inbox, "/r/triage/inbox");
	assert.equal(residentPaths("/r", "triage").inboxSeq, "/r/triage/inbox.seq", "beside the folder, never inside the mount");
});

test("a near miss of the block's name is refused at the top level, the exact name read, an unrelated key still ignored (#1136)", () => {
	for (const key of ["resident", "Residents", "RESIDENTS", "residentServices", "resident_services", "resident-service", "rеsidents"]) {
		assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 14, triggers: [], [key]: {} }), "/t.json"), /is not a key -- did you mean "residents"\?/, key);
		assert.equal(isResidentsNearMiss(key), true, key);
	}
	for (const key of ["residents", "presidents", "reside", "triggers"]) assert.equal(isResidentsNearMiss(key) && key !== "residents", false, key);
	assert.deepEqual(parseTriggersDocument(JSON.stringify({ triggers: [], presidents: {} }), "/t.json").triggers, [], "a key nowhere near stays ignored, as before");
});

test("the name rule at load: no pi- anywhere, no --, a letter first, 2 to 24 characters, and the key never echoed raw (#1136)", () => {
	for (const name of ["pi-x", "api-gw", "a--b", "Triage", "1abc", "a", "x".repeat(25), "tri_age", "abc-"]) refuses({ [name]: base() }, /triggers file: resident name "/, name);
	refuses({ "evil\nname": base() }, /resident name "evil\\nname"/, "a control byte is printed as JSON");
	assert.ok(block({ happi: base() }).happi, "pi without a dash is fine");
});

test("strict keys: an unknown field of an entry or of any nested object refuses the file (#1136)", () => {
	refusesOne({ worker_: "x" }, /"worker_" is not a field/);
	refusesOne({ reads: { triggers: ["a"], labels: ["b"] } }, /reads\.labels is not a field/);
	refusesOne({ heartbeat: { everySeconds: 30 } }, /heartbeat\.everySeconds is not a field/);
	refusesOne({ restart: { maxRestarts: 2, window: 5 } }, /restart\.window is not a field/);
	refusesOne({ exchange: { with: "labeler", out: "/x", via: "y" } }, /exchange\.via is not a field/);
	refusesOne({ forge: { profile: "app", host: "github.com", scope: "repo" } }, /forge\.scope is not a field/);
	refuses({ triage: "not an object" }, /resident "triage": must be an object/);
	refuses([], /residents must be an object mapping resident names/);
	refuses(null, /residents must be an object mapping resident names/);
});

test("every required field is required (#1136)", () => {
	for (const field of ["purpose", "image", "command", "folder", "worker", "venue"]) {
		const entry = base();
		delete entry[field];
		refuses({ triage: entry }, new RegExp(`resident "triage": ${field} is required`), field);
	}
});

test("purpose: a non-empty string of at most 200 characters, with no control character (#1136)", () => {
	refusesOne({ purpose: "  " }, /purpose must be a non-empty string/);
	refusesOne({ purpose: 7 }, /purpose must be a non-empty string/);
	refusesOne({ purpose: "x".repeat(201) }, /purpose must be at most 200 characters/);
	refusesOne({ purpose: "line\nbreak" }, /purpose must not hold a control character/);
	assert.equal(one({ purpose: "\u{1F600}".repeat(200) }).purpose.length, 400, "counted in characters, not UTF-16 units");
});

test("image: pinned by digest, <ref>@sha256:<64 lower-case hex>, held to the image rule (#1136)", () => {
	for (const image of ["ghcr.io/acme/triage:1.2", `ghcr.io/acme/triage@sha256:${"A".repeat(64)}`, `ghcr.io/acme/triage@sha256:${"a".repeat(63)}`, `@sha256:${"a".repeat(64)}`, `ghcr.io/acme/triage@sha512:${"a".repeat(64)}`]) refusesOne({ image }, /image must be pinned by its digest/);
	refusesOne({ image: `-x@sha256:${"a".repeat(64)}` }, /image must not start with "-"/);
	refusesOne({ image: "" }, /image must be a non-empty string/);
	assert.equal(one({ image: `localhost/triage:dev@sha256:${"0".repeat(64)}` }).image.endsWith("0".repeat(64)), true);
});

test("command: the pi extension command written /name args, the runner's charset (#1136)", () => {
	for (const command of ["triage", "//triage", "/ triage", "/", 7]) refusesOne({ command }, /command must be the resident's pi extension command/);
	refusesOne({ command: "/triage " }, /command must not have leading or trailing whitespace/);
	refusesOne({ command: "/triage\nrm" }, /command must not hold a control character/);
	refusesOne({ command: "/triage\u007f" }, /command must not hold a control character/);
	assert.equal(one({ command: "/triage" }).command, "/triage");
});

test("folder: an absolute path in its normal form, never the root (#1136)", () => {
	for (const folder of ["srv/triage", "./triage", ""]) refusesOne({ folder }, /folder must be an absolute path/);
	for (const folder of ["/srv/x/../triage", "/srv//triage", "/srv/triage/", "/srv/./triage"]) refusesOne({ folder }, /folder must be written in its normal form/);
	refusesOne({ folder: "/" }, /folder must not be the root folder/);
	refusesOne({ folder: "/srv/tri\u0000age" }, /folder must not hold a control character/);
	refusesOne({ folder: `/${"x".repeat(4096)}` }, /folder must be at most 4096 characters/);
	// What the run builder cannot mount never loads: one `-v` token carries no `:` or `,` in its host path.
	for (const folder of ["/srv/tri:age", "/srv/tri,age"]) refusesOne({ folder }, /folder must not hold a `:` or a `,`: a mount carries neither in its host path/);
	refusesOne({ exchange: { with: "labeler", out: "/srv/ex:a" } }, /exchange\.out must not hold a `:` or a `,`/);
	assert.equal(mountableHostPath("/srv/triage"), true);
	for (const path of ["/srv/a:b", "/srv/a,b", "srv/a", "/srv/a\nb", null]) assert.equal(mountableHostPath(path), false, String(path));
	// reads.folders are never mounted, so the mount rule is not theirs.
	assert.deepEqual(one({ reads: { folders: ["/srv/a:b"] } }).reads.folders, ["/srv/a:b"]);
});

test("worker: validateWorker's rule (#1136)", () => {
	for (const worker of ["", "-mini", "mini 2", "mini2.json", "mini2.LOG", 7]) refusesOne({ worker }, /worker must name one worker/);
});

test("venue: local or podman, required, OpenShell's refused by name (#1136)", () => {
	for (const venue of ["openshell", "openshell-bind"]) refusesOne({ venue }, /venue "openshell(-bind)?" is refused for residents: an OpenShell sandbox name holds 19 characters/);
	for (const venue of ["docker", "Local", ""]) refusesOne({ venue }, /venue must be local or podman/);
	assert.equal(one({ venue: "podman" }).venue, "podman");
});

test("memory and cpus: the job size grammar (#1136)", () => {
	refusesOne({ memory: "256m" }, /memory: a memory size must be at least 512m/);
	refusesOne({ memory: "1.5g" }, /memory: a memory size is a whole number/);
	refusesOne({ cpus: 0.1 }, /cpus: a CPU size must be at least 0\.25/);
	refusesOne({ cpus: "1.234" }, /cpus: a CPU size is a number above 0/);
});

test("egress: 1 to 8 distinct lower-case host names (#1136)", () => {
	refusesOne({ egress: [] }, /egress must be a non-empty array of host names when present/);
	refusesOne({ egress: Array.from({ length: 9 }, (_, i) => `h${i}.example.com`) }, /egress names 9, more than 8/);
	for (const host of ["API.github.com", "https://api.github.com", "api.github.com:443", "api.github.com/x", "-bad.example.com", ""]) refusesOne({ egress: [host] }, /egress\[0\] must be a lower-case host name/);
	refusesOne({ egress: ["api.github.com", "api.github.com"] }, /egress\[1\] repeats an earlier entry/);
	assert.deepEqual(one({ egress: ["api.github.com", "uploads.github.com"] }).egress, ["api.github.com", "uploads.github.com"]);
});

test("privateEndpoints: 1 to 4 distinct endpoint ids (#1136)", () => {
	refusesOne({ privateEndpoints: [] }, /privateEndpoints must be a non-empty array/);
	refusesOne({ privateEndpoints: ["a", "b", "c", "d", "e"] }, /privateEndpoints names 5, more than 4/);
	refusesOne({ privateEndpoints: ["Lab"] }, /privateEndpoints\[0\] must be the id of an endpoint/);
	refusesOne({ privateEndpoints: ["lab", "lab"] }, /privateEndpoints\[1\] repeats/);
});

test("reads: trigger ids, forge-qualified repositories and absolute folders, each list optional and never empty (#1136)", () => {
	refusesOne({ reads: {} }, /reads names nothing/);
	refusesOne({ reads: [] }, /reads must be an object/);
	refusesOne({ reads: { triggers: [] } }, /reads\.triggers must be a non-empty array/);
	refusesOne({ reads: { triggers: ["nightly:1"] } }, /reads\.triggers\[0\] must be a trigger id/);
	for (const repo of ["acme/web", "bitbucket:acme/web", "github:", "github:acme", "github: acme/web"]) refusesOne({ reads: { repos: [repo] } }, /reads\.repos\[0\] must be a forge-qualified repository/);
	refusesOne({ reads: { folders: ["relative/x"] } }, /reads\.folders\[0\] must be an absolute path/);
	const reads = one({ reads: { triggers: ["nightly"], repos: ["github:acme/web", "gitlab:group/sub/project"], folders: ["/srv/site"] } }).reads;
	assert.deepEqual(reads, { triggers: ["nightly"], repos: ["github:acme/web", "gitlab:group/sub/project"], folders: ["/srv/site"] });
});

test("heartbeat: { missedAfterSeconds } from 15 to 3600, the default 120, or false (#1136)", () => {
	assert.equal(one({ heartbeat: false }).heartbeat, false);
	assert.deepEqual(one({ heartbeat: {} }).heartbeat, { missedAfterSeconds: 120 });
	assert.deepEqual(one({ heartbeat: { missedAfterSeconds: 15 } }).heartbeat, { missedAfterSeconds: 15 });
	for (const seconds of [14, 3601, 30.5, "60"]) refusesOne({ heartbeat: { missedAfterSeconds: seconds } }, /heartbeat\.missedAfterSeconds must be a whole number of seconds from 15 to 3600/);
	refusesOne({ heartbeat: true }, /heartbeat must be \{ missedAfterSeconds \} or false/);
});

test("restart: maxRestarts 1 to 20 and withinMinutes 1 to 1440, the defaults 5 and 10 (#1136)", () => {
	assert.deepEqual(one({ restart: { maxRestarts: 20 } }).restart, { maxRestarts: 20, withinMinutes: 10 });
	for (const maxRestarts of [0, 21, 1.5]) refusesOne({ restart: { maxRestarts } }, /restart\.maxRestarts must be a whole number from 1 to 20/);
	for (const withinMinutes of [0, 1441]) refusesOne({ restart: { withinMinutes } }, /restart\.withinMinutes must be a whole number of minutes from 1 to 1440/);
});

test("exchange: symmetric between two residents of one worker, out and in swapped (#1136)", () => {
	const pair = (a, b, workerB = "mini2") => ({ triage: base({ exchange: a }), labeler: base({ folder: "/srv/labeler", worker: workerB, exchange: b }) });
	const ok = block(pair({ with: "labeler", out: "/srv/ex/t2l", in: "/srv/ex/l2t" }, { with: "triage", out: "/srv/ex/l2t", in: "/srv/ex/t2l" }));
	assert.deepEqual(ok.triage.exchange, { with: "labeler", out: "/srv/ex/t2l", in: "/srv/ex/l2t" });
	assert.deepEqual(block(pair({ with: "labeler", out: "/srv/ex/t2l" }, { with: "triage", in: "/srv/ex/t2l" })).labeler.exchange, { with: "triage", out: null, in: "/srv/ex/t2l" }, "one way only");
	refuses({ triage: base({ exchange: { with: "triage", out: "/srv/ex/a" } }) }, /exchange\.with names this resident itself/);
	refuses({ triage: base({ exchange: { with: "labeler", out: "/srv/ex/a" } }) }, /exchange\.with names "labeler", which no entry of the block is/);
	refuses(pair({ with: "labeler", out: "/srv/ex/t2l" }, { with: "triage", in: "/srv/ex/t2l" }, "mini3"), /which runs on another worker/);
	refuses(pair({ with: "labeler", out: "/srv/ex/t2l", in: "/srv/ex/l2t" }, { with: "triage", out: "/srv/ex/t2l", in: "/srv/ex/l2t" }), /exchange is not symmetric/, "not swapped");
	refuses({ triage: base({ exchange: { with: "labeler", out: "/srv/ex/a" } }), labeler: base({ folder: "/srv/labeler" }) }, /exchange is not symmetric/, "no exchange back");
	refusesOne({ exchange: { with: "labeler" } }, /exchange shares nothing/);
	refusesOne({ exchange: { with: "labeler", out: "/srv/ex/a", in: "/srv/ex/a" } }, /exchange\.out and exchange\.in name the same directory/);
	refusesOne({ exchange: { with: "labeler", out: "rel/a" } }, /exchange\.out must be an absolute path/);
	refusesOne({ exchange: { with: "pi-x", out: "/a" } }, /exchange\.with must name another resident/);
});

test("models: 1 to 6 provider/id references on at most 2 providers, with a day hold (#1136, #1163)", () => {
	const model = (models) => ({ models, dayHoldUsd: "4" });
	assert.equal(one(model(["openrouter/nace-ai/drex-max-v2", "openai/gpt-5.5"])).side, "model");
	assert.equal(RESIDENT_MODELS_MAX, 6);
	assert.deepEqual(one(model(["a/1", "a/2", "a/3", "a/4", "a/5", "b/6"])).models, ["a/1", "a/2", "a/3", "a/4", "a/5", "b/6"], "six, on two providers");
	refusesOne(model([]), /models must not be empty/);
	refusesOne(model(["a/1", "a/2", "a/3", "a/4", "a/5", "a/6", "a/7"]), /models names 7, more than 6/);
	refusesOne(model(["a/1", "b/2", "c/3"]), /models are on 3 providers, more than 2/);
	refusesOne(model(["a/1", "a/2", "a/3", "a/4", "b/5", "c/6"]), /models are on 3 providers, more than 2/);
	refusesOne(model(["openai/x", "OpenAI/X"]), /models entry 2 repeats an earlier entry/);
	refusesOne(model(["no-slash"]), /models entry 1 must be provider\/model/);
	refusesOne({ models: ["openai/x"], dayHoldUsd: 0 }, /dayHoldUsd must be a dollar amount above 0/);
	refusesOne({ models: ["openai/x"], dayHoldUsd: "1e3" }, /dayHoldUsd must be a dollar amount/);
	assert.equal(one(model(["openai/x"])).dayHoldMicros, 4_000_000);
});

test("the sides: one kind of credential or none, never both, each pairing refused at load (#1136)", () => {
	const forge = { profile: "acme-labeler-app", host: "github.com" };
	const model = { models: ["openai/x"], dayHoldUsd: "4" };
	refusesOne({ ...model, forge }, /models and forge cannot be combined/);
	refusesOne({ ...model, secretFiles: { DEPLOY_KEY: "op://k" } }, /models and secretFiles cannot be combined/);
	refusesOne({ forge, secrets: { OPENAI_API_KEY: "op://k" } }, /forge cannot be combined with secrets or secretsProfile/);
	refusesOne({ forge, secretsProfile: "vault" }, /forge cannot be combined with secrets or secretsProfile/);
	refusesOne({ secrets: { OPENAI_API_KEY: "op://k" } }, /secrets and secretsProfile declare the keys of a resident's models, and this entry lists no models/);
	refusesOne({ secretsProfile: "vault" }, /this entry lists no models/);
	refusesOne({ secretFiles: { DEPLOY_KEY: "op://k" } }, /secretFiles belongs to the writer side/);
	refusesOne({ dayHoldUsd: "4" }, /dayHoldUsd is the day hold of a resident's models/);
	refusesOne({ models: ["openai/x"] }, /dayHoldUsd is required with models/);
	assert.equal(one({ forge }).side, "writer");
	assert.equal(one({ forge, secretFiles: { DEPLOY_KEY: "op://k" } }).side, "writer");
});

test("a writer's egress may not name a builtin provider's host, templated ones included; a model-side resident's may (#1136)", () => {
	const forge = { profile: "acme-labeler-app", host: "github.com" };
	for (const host of ["api.anthropic.com", "openrouter.ai", "us-central1-aiplatform.googleapis.com"]) refusesOne({ forge, egress: ["api.github.com", host] }, /egress\[1\] names a host where a builtin provider's models are served, and a writer holds no model key/);
	assert.deepEqual(one({ forge, egress: ["api.github.com"] }).egress, ["api.github.com"]);
	assert.deepEqual(one({ models: ["anthropic/x"], dayHoldUsd: "1", egress: ["api.anthropic.com"] }).egress, ["api.anthropic.com"]);
	assert.deepEqual(one({ egress: ["api.anthropic.com"] }).egress, ["api.anthropic.com"], "a keyless resident holds neither half");
});

test("forge: a renewable profile name and github.com; project: a project id (#1136)", () => {
	refusesOne({ forge: { profile: "app", host: "gitlab.com" } }, /forge\.host must be github\.com/);
	refusesOne({ forge: { profile: "a b", host: "github.com" } }, /forge\.profile must name a renewable secret profile/);
	refusesOne({ forge: "app" }, /forge must be \{ profile, host \}/);
	refusesOne({ project: "Acme" }, /project must be a project id/);
	assert.equal(one({ project: "acme" }).project, "acme");
});

test("a resident's declared keys and file secrets are judged by run.secrets' own code, naming the resident (#1136)", () => {
	const model = { purpose: "x", image: IMAGE, command: "/t", folder: "/srv/t", worker: "mini2", venue: "local", models: ["openai/x"], dayHoldUsd: "4" };
	assert.deepEqual(parseTriggersDocument(doc({ triage: { ...model, secrets: { OPENAI_API_KEY: "op://ci/openai" } } }), "/t.json").residents.triage.secrets, { OPENAI_API_KEY: "op://ci/openai" });
	assert.throws(() => parseTriggersDocument(doc({ triage: { ...model, secrets: { DATABASE_URL: "op://x" } } }), "/t.json"), /resident "triage": secrets key "DATABASE_URL" is no provider's API-key variable/);
	assert.throws(() => parseTriggersDocument(doc({ triage: { ...model, secrets: { OPENAI_API_KEY: "-flag" } } }), "/t.json"), /resident "triage": secrets\.OPENAI_API_KEY must not start with "-"/);
	assert.throws(() => parseTriggersDocument(doc({ triage: { ...model, secretsProfile: "vault" } }), "/t.json"), /resident "triage": secretsProfile is set but secrets names nothing/);
	const writer = { ...model, models: undefined, dayHoldUsd: undefined, forge: { profile: "app", host: "github.com" } };
	assert.deepEqual(parseTriggersDocument(doc({ labeler: { ...writer, secretFiles: { DEPLOY_KEY: "op://k" } } }), "/t.json").residents.labeler.secretFiles, { DEPLOY_KEY: "op://k" });
	assert.throws(() => parseTriggersDocument(doc({ labeler: { ...writer, secretFiles: { GH_TOKEN: "op://k" } } }), "/t.json"), /resident "labeler": secretFiles key "GH_TOKEN" is reserved/);
	assert.throws(() => parseTriggersDocument(doc({ labeler: { ...writer, secretFiles: { CON: "op://k" } } }), "/t.json"), /resident "labeler": secretFiles names must be at most 128 characters and portable file names/);
});

test("the entry digest is stable over key order, changes with any field, and a default written out is the same entry (#1136)", () => {
	const a = one({ egress: ["api.github.com"], restart: { maxRestarts: 3, withinMinutes: 5 } });
	const reordered = block({ triage: Object.fromEntries(Object.entries({ ...base(), restart: { withinMinutes: 5, maxRestarts: 3 }, egress: ["api.github.com"] }).reverse()) }).triage;
	assert.match(residentEntryDigest(a), /^[0-9a-f]{64}$/);
	assert.equal(residentEntryDigest(a), residentEntryDigest(reordered));
	assert.equal(residentEntryDigest(one()), residentEntryDigest(one({ memory: "1g", cpus: "0.5", heartbeat: { missedAfterSeconds: 120 } })), "defaults written out");
	assert.notEqual(residentEntryDigest(one()), residentEntryDigest(one({ cpus: "1" })));
	assert.notEqual(residentEntryDigest(one()), residentEntryDigest(one({ command: "/triage --since 2h" })));
	assert.equal(residentEntryDigest({ b: 1, a: [1, { d: 2, c: 3 }] }), residentEntryDigest({ a: [1, { c: 3, d: 2 }], b: 1, z: undefined }));
});

test("residentStartRefusal: each pre-start refusal, in order, with its closed reason and field, and null when the entry fits (#1136)", () => {
	const facts = { allowlist: [".github.com", "api.anthropic.com"], providerHosts: ["llm.lab.internal"], privateEndpoints: ["lab"], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: ["acme"] };
	assert.equal(residentStartRefusal(one({ egress: ["api.github.com"], privateEndpoints: ["lab"], project: "acme" }), facts), null);
	for (const [over, field] of [[{ models: ["openai/x"], dayHoldUsd: "4" }, "models"], [{ forge: { profile: "app", host: "github.com" } }, "forge"]]) {
		assert.deepEqual(residentStartRefusal(one(over), facts), { reason: "credentials-not-built", field });
	}
	const built = { ...facts, credentialsBuilt: true };
	assert.deepEqual(residentStartRefusal(one({ egress: ["example.com"] }), facts), { reason: "egress-host-not-allowed", field: "egress" });
	assert.deepEqual(residentStartRefusal(one({ egress: ["github.com"] }), facts), null, "a leading-dot entry admits the name itself, the proxy's dstdomain reading");
	assert.deepEqual(residentStartRefusal(one({ forge: { profile: "app", host: "github.com" }, egress: ["llm.lab.internal"] }), { ...built, allowlist: ["llm.lab.internal"] }), { reason: "egress-provider-host", field: "egress" });
	assert.equal(residentStartRefusal(one({ egress: ["llm.lab.internal"] }), { ...built, allowlist: ["llm.lab.internal"] }), null, "only a writer is held to the overlay's provider hosts");
	assert.deepEqual(residentStartRefusal(one({ privateEndpoints: ["nas"] }), facts), { reason: "private-endpoint-unknown", field: "privateEndpoints" });
	assert.deepEqual(residentStartRefusal(one({ models: ["openai/x"], dayHoldUsd: "10.000001" }), built), { reason: "day-hold-above-cap", field: "dayHoldUsd" });
	assert.equal(residentStartRefusal(one({ models: ["openai/x"], dayHoldUsd: "10" }), built), null);
	assert.equal(residentStartRefusal(one({ models: ["openai/x"], dayHoldUsd: "999" }), { ...built, dayCapMicros: null }), null, "no day cap, no bound");
	assert.deepEqual(residentStartRefusal(one({ memory: "5g" }), facts), { reason: "size-above-max", field: "memory" });
	assert.deepEqual(residentStartRefusal(one({ cpus: "2.5" }), facts), { reason: "size-above-max", field: "cpus" });
	assert.deepEqual(residentStartRefusal(one({ project: "other" }), facts), { reason: "project-unknown", field: "project" });
	assert.deepEqual(residentStartRefusal(one({ project: "acme" }), { ...facts, projects: null }), { reason: "project-unknown", field: "project" });
	for (const reason of ["credentials-not-built", "egress-host-not-allowed", "egress-provider-host", "private-endpoint-unknown", "day-hold-above-cap", "size-above-max", "project-unknown", "folder-overlap", "folder-unreadable", "host-budget", "egress-not-ready", "image-capability"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
	assert.ok(Object.isFrozen(RESIDENT_REFUSAL_REASONS));
});

test("residentStartRefusal with the model side built: a model-side entry passes the first refusal, while a writer's forge and file secrets are still credentials-not-built (#1136)", () => {
	const facts = { allowlist: [".github.com"], providerHosts: [], privateEndpoints: [], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: [], modelSideBuilt: true };
	assert.equal(residentStartRefusal(one({ models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://x" }, secretsProfile: "vault" }), facts), null);
	assert.deepEqual(residentStartRefusal(one({ forge: { profile: "app", host: "github.com" } }), facts), { reason: "credentials-not-built", field: "forge" });
	assert.deepEqual(residentStartRefusal(one({ models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "11" }), facts), { reason: "day-hold-above-cap", field: "dayHoldUsd" }, "and is then held to the deployment's day cap");
	for (const reason of ["model-unknown", "model-unpriced", "model-fallback-unlisted", "model-overlay-unreadable", "secret-profile-unknown", "secret-profile-ambiguous", "secret-name-reserved", "secret-unresolved", "secret-resolver-unreachable", "provider-unconfigured", "dollar-cap", "budget-unreadable"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});

test("both sides built (#1136): a writer's forge and file secrets pass the first refusal, and the loader still refuses an entry naming both sides", () => {
	const facts = { allowlist: [".github.com"], providerHosts: [], privateEndpoints: [], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: [], modelSideBuilt: true, credentialsBuilt: true };
	const forge = { profile: "acme-labeler-app", host: "github.com" };
	assert.equal(residentStartRefusal(one({ forge }), facts), null);
	assert.equal(residentStartRefusal(one({ forge, secretFiles: { DEPLOY_KEY: "op://ci/deploy" } }), facts), null);
	assert.equal(residentStartRefusal(one({ models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4" }), facts), null);
	// Lifting the build refusal lifts nothing of the either/or rule: it is the loader's, on the declarations.
	refusesOne({ models: ["openai/x"], dayHoldUsd: "4", forge }, /models and forge cannot be combined/);
	refusesOne({ models: ["openai/x"], dayHoldUsd: "4", secretFiles: { DEPLOY_KEY: "op://k" } }, /models and secretFiles cannot be combined/);
	for (const reason of ["forge-profile-unknown", "forge-resolver-unreachable", "forge-token-refused", "credential-expired"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});

test("residentFolderRefusal: a folder or exchange directory that is, contains or lies inside a deployment directory or another resident's, on real paths (#1136)", () => {
	const root = fs.realpathSync(tempDir("resident-folders-"));
	const d = (...parts) => join(root, ...parts);
	for (const dir of ["deploy", "logs", "jobs", "srv/triage", "srv/labeler", "srv/ex/t2l", "srv/ex/l2t", "srv/site"]) fs.mkdirSync(d(dir), { recursive: true });
	fs.symlinkSync(d("logs"), d("srv/alias"));
	const dirs = { deployment: d("deploy"), logs: d("logs"), jobs: d("jobs"), sessions: null, residents: d("residents"), overlay: null, triggerFolders: [d("srv/site")] };
	const residents = block({
		triage: base({ folder: d("srv/triage"), exchange: { with: "labeler", out: d("srv/ex/t2l"), in: d("srv/ex/l2t") } }),
		labeler: base({ folder: d("srv/labeler"), exchange: { with: "triage", out: d("srv/ex/l2t"), in: d("srv/ex/t2l") } }),
	});
	assert.equal(residentFolderRefusal("triage", residents, dirs), null, "the partner's shared directories are its exchange's by design");
	assert.equal(residentFolderRefusal("labeler", residents, dirs), null);
	const judge = (over, extra = {}) => residentFolderRefusal("triage", block({ triage: base(over), ...extra }), dirs);
	assert.deepEqual(judge({ folder: d("logs", "triage") }), { reason: "folder-overlap", field: "folder", with: "logs" });
	assert.deepEqual(judge({ folder: root }), { reason: "folder-overlap", field: "folder", with: "deployment" }, "a folder above the deployment");
	assert.deepEqual(judge({ folder: d("srv/alias/x") }), { reason: "folder-overlap", field: "folder", with: "logs" }, "a link into the logs is judged by its real path");
	assert.deepEqual(judge({ folder: d("residents") }), { reason: "folder-overlap", field: "folder", with: "residents" }, "a directory that does not exist yet is judged by the path it will have");
	assert.deepEqual(judge({ folder: d("srv/site/state") }), { reason: "folder-overlap", field: "folder", with: "trigger-folder" });
	assert.deepEqual(judge({ folder: d("srv/triage"), exchange: { with: "labeler", out: d("srv/triage/out") } }, { labeler: base({ folder: d("srv/labeler"), exchange: { with: "triage", in: d("srv/triage/out") } }) }), { reason: "folder-overlap", field: "folder", with: "itself" });
	assert.deepEqual(judge({ folder: d("srv/labeler/inner") }, { labeler: base({ folder: d("srv/labeler") }) }), { reason: "folder-overlap", field: "folder", with: "resident", resident: "labeler" });
	// A partner's OTHER directory is not shared: my out inside its out is an overlap.
	const crossed = block({
		triage: base({ folder: d("srv/triage"), exchange: { with: "labeler", out: d("srv/ex/l2t/sub"), in: d("srv/ex/t2l") } }),
		labeler: base({ folder: d("srv/labeler"), exchange: { with: "triage", out: d("srv/ex/t2l"), in: d("srv/ex/l2t/sub") } }),
	});
	assert.equal(residentFolderRefusal("triage", crossed, dirs), null, "swapped exactly, nothing else shared");
	const sharedOut = block({
		triage: base({ folder: d("srv/triage"), exchange: { with: "labeler", out: d("srv/ex/both"), in: d("srv/ex/t2l") } }),
		labeler: base({ folder: d("srv/labeler"), exchange: { with: "triage", out: d("srv/ex/t2l"), in: d("srv/ex/both") } }),
		other: base({ folder: d("srv/ex/both/x") }),
	});
	assert.deepEqual(residentFolderRefusal("triage", sharedOut, dirs), { reason: "folder-overlap", field: "exchange.out", with: "resident", resident: "other" });
	// A path that cannot be read for a reason other than its absence refuses the start, never passes it.
	const broken = { ...fs, realpathSync: Object.assign(() => { throw Object.assign(new Error("io"), { code: "EIO" }); }, { native: () => { throw Object.assign(new Error("io"), { code: "EIO" }); } }) };
	assert.deepEqual(residentFolderRefusal("triage", residents, dirs, { fs: broken }), { reason: "folder-unreadable", field: "folder" });
	assert.equal(directoriesOverlap(d("srv/triage"), d("srv/labeler")), false);
	assert.equal(directoriesOverlap(d("srv"), d("srv/labeler")), true);
	// The stores a local job's folder is refused too, beside the artifacts store, the settings file's folder and every
	// trigger's skills: a resident's read-write /state is none of them, and holds none of them.
	for (const dir of ["auth", "sandboxes", "envelope", "artifacts", "settings", "skills"]) fs.mkdirSync(d("stores", dir), { recursive: true });
	const stores = { ...dirs, authStore: d("stores/auth"), sandboxes: d("stores/sandboxes"), envelope: d("stores/envelope"), artifacts: d("stores/artifacts"), settings: d("stores/settings"), skillsDirs: [d("stores/skills")] };
	const store = (folder) => residentFolderRefusal("triage", block({ triage: base({ folder }) }), stores);
	for (const [dir, kind] of [["auth", "auth-store"], ["sandboxes", "sandboxes"], ["envelope", "envelope"], ["artifacts", "artifacts"], ["settings", "settings"], ["skills", "skills"]]) {
		assert.deepEqual(store(d("stores", dir, "state")), { reason: "folder-overlap", field: "folder", with: kind }, `inside ${kind}`);
	}
	assert.deepEqual(store(d("stores")), { reason: "folder-overlap", field: "folder", with: "auth-store" }, "a folder holding a store");
	assert.equal(store(d("srv/triage")), null);
});

test("residentPaths and residentDirectories: the host layout from an admitted name only, and every directory a job may not use (#1136)", () => {
	const paths = residentPaths("/var/tmp/pi-dispatch-501/residents", "triage");
	assert.deepEqual({ ...paths }, { dir: "/var/tmp/pi-dispatch-501/residents/triage", heartbeat: "/var/tmp/pi-dispatch-501/residents/triage/heartbeat", beat: "/var/tmp/pi-dispatch-501/residents/triage/heartbeat/beat", feed: "/var/tmp/pi-dispatch-501/residents/triage/feed", credentials: "/var/tmp/pi-dispatch-501/residents/triage/credentials", secretFiles: "/var/tmp/pi-dispatch-501/residents/triage/secret-files", pages: "/var/tmp/pi-dispatch-501/residents/triage/pages", inbox: "/var/tmp/pi-dispatch-501/residents/triage/inbox", inboxSeq: "/var/tmp/pi-dispatch-501/residents/triage/inbox.seq", messages: "/var/tmp/pi-dispatch-501/residents/triage/inbox/messages", items: "/var/tmp/pi-dispatch-501/residents/triage/inbox/items", messagesSeq: "/var/tmp/pi-dispatch-501/residents/triage/messages.seq" });
	for (const name of ["../x", "pi-x", "", null]) assert.throws(() => residentPaths("/r", name), /not a resident name/, String(name));
	assert.throws(() => residentPaths("", "triage"), /residentsDir is required/);
	const residents = block({
		triage: base({ exchange: { with: "labeler", out: "/srv/ex/t2l" } }),
		labeler: base({ folder: "/srv/labeler", exchange: { with: "triage", in: "/srv/ex/t2l" } }),
	});
	assert.deepEqual(residentDirectories(residents).sort(), ["/srv/ex/t2l", "/srv/labeler", "/srv/triage"]);
	assert.deepEqual(residentDirectories(undefined), []);
});

test("console: true makes the entry the Assistant: a model side with /fleet-chat, no partner and no page, one per file, kept only when set, and the file needs 16 (#1191)", () => {
	const chat = (over = {}) => base({ command: "/fleet-chat", models: ["anthropic/claude-sonnet-5-5"], secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, dayHoldUsd: "3", console: true, ...over });
	const e = block({ chat: chat() }).chat;
	assert.deepEqual([e.console, e.side], [true, "model"], "its keys are a model side's; the console side is its worker's");
	assert.equal(Object.hasOwn(one({}), "console"), false, "an entry without it carries no member, so its digest does not move");
	refuses({ chat: chat({ console: false }) }, /console must be true, or left out/);
	refuses({ chat: chat({ models: undefined, secrets: undefined, dayHoldUsd: undefined }) }, /list its models and their dayHoldUsd/);
	refuses({ chat: chat({ command: "/triage" }) }, /whose command is \/fleet-chat/);
	refuses({ chat: chat({ forge: { profile: "acme", host: "github.com" }, models: undefined, secrets: undefined, dayHoldUsd: undefined }) }, /list its models|models and forge cannot be combined/);
	refuses({ chat: chat({ pages: {} }) }, /console cannot be combined with pages/);
	refuses({ chat: chat(), other: chat({ folder: "/srv/other" }) }, /both have console: true, and a deployment has one Assistant/);
	assert.equal(residentsBlockVersion({ chat: chat() }), 16);
	assert.equal(triggersFileVersionFor({ triggers: [], residents: { chat: chat() } }), 16);
	assert.throws(() => parseTriggersDocument(doc({ chat: chat() }, 15), "/t.json"), /16|newer/, "a file stamped 15 holding it is refused");
	assert.equal(parseTriggersDocument(doc({ chat: chat() }, 16), "/t.json").residents.chat.console, true);
});

test("residentStartRefusal: a model whose overlay baseUrl dials a port other than 443 needs a declared endpoint there, and the grant must fit the helper's 16 lines (#1219)", () => {
	const facts = { credentialsBuilt: true, allowlist: [".github.com", "api.anthropic.com"], privateEndpoints: ["lab"], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: ["acme"] };
	const local = (over = {}) => ({ ref: "ollama/qwen3:8b", host: "host.docker.internal", port: 11434, modelEndpoint: null, privateEndpoint: null, ...over });
	const e = one({ models: ["ollama/qwen3:8b"], dayHoldUsd: "1" });
	assert.deepEqual(residentStartRefusal(e, { ...facts, modelDials: [local()] }), { reason: "model-endpoint-undeclared", field: "models" });
	assert.equal(residentStartRefusal(e, { ...facts, modelDials: [local({ modelEndpoint: "ollama" })] }), null, "a declared model endpoint at that host and port");
	assert.equal(residentStartRefusal(e, { ...facts, modelDials: [local({ privateEndpoint: "lab" })] }), null, "a private endpoint the entry names there");
	assert.equal(residentStartRefusal(e, { ...facts, modelDials: [local({ port: 443, host: "llm.example.com" })] }), null, "443 is the entry's egress, judged as before");
	assert.equal(residentStartRefusal(e, { ...facts, modelDials: [] }), null, "no overlay baseUrl, nothing to judge");
	const hosts = ["a.github.com", "b.github.com", "c.github.com", "d.github.com", "e.github.com", "f.github.com", "g.github.com", "h.github.com"];
	const wide = one({ models: ["ollama/qwen3:8b"], dayHoldUsd: "1", egress: hosts, privateEndpoints: ["lab"] });
	const many = ["m1", "m2", "m3", "m4", "m5"].map((id) => local({ modelEndpoint: id, host: `${id}.lan` }));
	assert.equal(RESIDENT_GRANT_ENTRIES_MAX, 14);
	assert.equal(residentStartRefusal(wide, { ...facts, modelDials: many }), null, "8 hosts, 1 private and 5 model endpoints is 14");
	assert.deepEqual(residentStartRefusal(wide, { ...facts, modelDials: [...many, local({ modelEndpoint: "m6", host: "m6.lan" })] }), { reason: "egress-grant-too-long", field: "models" });
	for (const reason of ["model-endpoint-undeclared", "egress-grant-too-long"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});

test("starter makes the entry a starter's desk: only with a /desk command and models, kept only when set, refused to start without its desk/ folder, and the file needs 17 (#1193)", () => {
	const desk = (over = {}) => base({ command: "/desk triage-board", models: ["anthropic/claude-haiku-5-5"], secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, dayHoldUsd: "0.30", starter: "dev-team", ...over });
	const e = block({ desk: desk() }).desk;
	assert.deepEqual([e.starter, e.side], ["dev-team", "model"]);
	assert.equal(Object.hasOwn(one({}), "starter"), false, "an entry without it carries no member, so its digest does not move");
	refuses({ desk: desk({ starter: "Dev_Team" }) }, /starter must name an applied starter/);
	refuses({ desk: desk({ command: "/triage" }) }, /starter is read by a desk, whose command is \/desk <skill>/);
	refuses({ desk: desk({ starter: undefined }) }, /a \/desk command reads its skill from a starter's desk\/ folder: name the starter/);
	refuses({ desk: desk({ models: undefined, secrets: undefined, dayHoldUsd: undefined }) }, /a desk answers with a model/);
	refuses({ desk: desk({ command: "/desk ../etc" }) }, /a desk's command is \/desk <skill> \[every=<minutes>\]/);
	assert.equal(block({ desk: desk({ command: "/desk triage-board every=30" }) }).desk.command, "/desk triage-board every=30");
	// The runner's bound, not one of its own (the lab: every=5 loaded, then every container exited command-error).
	for (const every of [1, 5, 9, 1441, 9999]) refuses({ desk: desk({ command: `/desk triage-board every=${every}` }) }, new RegExp(`a desk's every is 10 to 1440 minutes, and every=${every} is outside it`));
	for (const every of [10, 1440]) assert.equal(block({ desk: desk({ command: `/desk triage-board every=${every}` }) }).desk.command, `/desk triage-board every=${every}`);
	refuses({ desk: desk({ command: "/desk", starter: "dev-team" }) }, /a desk's command is \/desk <skill>/);
	assert.equal(residentsBlockVersion({ desk: desk() }), 17);
	assert.equal(triggersFileVersionFor({ triggers: [], residents: { desk: desk() } }), 17);
	assert.throws(() => parseTriggersDocument(doc({ desk: desk() }, 16), "/t.json"), /17|newer/, "a file stamped 16 holding it is refused");
	const facts = { credentialsBuilt: true, allowlist: ["api.anthropic.com"], privateEndpoints: [], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: [] };
	assert.deepEqual(residentStartRefusal(e, facts), { reason: "starter-missing", field: "starter" }, "no answer about its folder is no folder");
	assert.deepEqual(residentStartRefusal(e, { ...facts, starterDesk: (name) => name !== "dev-team" }), { reason: "starter-missing", field: "starter" });
	assert.equal(residentStartRefusal(e, { ...facts, starterDesk: (name) => name === "dev-team" }), null);
	assert.ok(RESIDENT_REFUSAL_REASONS.includes("starter-missing"));
});

// Issues #1266 and #1263: who may message a resident, and an item's text its worker reads for it. Both load now and are
// refused at each start until their worker carries them.
const pair = (aOver = {}, bOver = {}) => ({
	triage: base({ pages: {}, messages: { to: ["labeler"] }, ...aOver }),
	labeler: base({ folder: "/srv/labeler", worker: "mini3", pages: {}, messages: { from: ["triage"] }, ...bOver }),
});

test("messages: strict keys, at least one of people, to and from, each list 1 to 8 distinct other residents, kept only where it grants something (#1266)", () => {
	assert.deepEqual(one({ pages: {}, messages: { people: true } }).messages, { people: true });
	assert.ok(Object.isFrozen(one({ pages: {}, messages: { people: true } }).messages));
	assert.equal(Object.hasOwn(one({ pages: {} }), "messages"), false, "absent, so an entry without it keeps its digest");
	// people: false says what absent says: dropped from the entry, and with nothing else the whole field goes.
	assert.equal(Object.hasOwn(one({ pages: {}, messages: { people: false } }), "messages"), false);
	assert.equal(residentEntryDigest(one({ pages: {}, messages: { people: false } })), residentEntryDigest(one({ pages: {} })), "people: false restarts nobody");
	assert.notEqual(residentEntryDigest(one({ pages: {}, messages: { people: true } })), residentEntryDigest(one({ pages: {} })), "switching it on restarts the resident from the new entry");
	const both = block(pair({ messages: { people: false, to: ["labeler"] } }));
	assert.deepEqual(both.triage.messages, { to: ["labeler"] }, "people: false is dropped beside a list too");
	assert.equal(residentEntryDigest(both.triage), residentEntryDigest(block(pair()).triage));
	for (const [messages, pattern] of [
		[true, /messages must be \{ people\?, to\?, from\? \}/],
		[[], /messages must be/],
		[{}, /messages names nothing; leave it out for none/],
		[{ peopel: true }, /messages\.peopel is not a field \(messages holds people, to and from\)/],
		[{ people: "yes" }, /messages\.people must be true or false/],
		[{ to: [] }, /messages\.to must be a non-empty array of resident names/],
		[{ to: "labeler" }, /messages\.to must be a non-empty array/],
		[{ from: ["Labeler"] }, /messages\.from\[0\] must name another resident of this block/],
		[{ to: ["triage"] }, /messages\.to\[0\] names this resident itself/],
		[{ to: ["a1", "a1"] }, /messages\.to\[1\] repeats an earlier entry/],
		[{ to: Array.from({ length: RESIDENT_MESSAGES_PEERS_MAX + 1 }, (_, i) => `peer${i}`) }, /messages\.to names 9, more than 8/],
	]) refusesOne({ pages: {}, messages }, pattern);
	assert.equal(RESIDENT_MESSAGES_PEERS_MAX, 8);
});

test("messages needs pages, and the Assistant takes none; a file holding it needs 18, even written false (#1266)", () => {
	refusesOne({ messages: { people: true } }, /messages needs pages: a message reaches a resident as a file under its \/inbox/);
	const chat = base({ command: "/fleet-chat", models: ["anthropic/claude-sonnet-5-5"], secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, dayHoldUsd: "3", console: true });
	refuses({ chat: { ...chat, messages: { people: true } } }, /console cannot be combined with messages/);
	assert.equal(residentsBlockVersion({ triage: base({ pages: {}, messages: { people: true } }) }), 18);
	assert.equal(residentsBlockVersion({ triage: base({ pages: {}, messages: { people: false } }) }), 18, "a loader of 17 refuses the key by name, whatever it holds");
	assert.equal(triggersFileVersionFor({ triggers: [], residents: pair() }), 18);
	assert.equal(TRIGGERS_FILE_VERSION, 30, "issue #1848: run.roadmap beside run.command needs 30. issue #1778: the agent of a provider's models and a pool's agents need 29, and only this login needs 28. issue #1683: a shared model pool's name needs 27. issues #1626 and #1268: run.onlyWhenOff and what a dispatcher may start need 26. issue #1569: run.followUp without run.resume needs 25. issue #1568: run.followUp.maxTries at 4 or 5 needs 24, run.repositoryLock at 23. issue #1456's no limit and issue #1359's off on an entry are the newest, both at 21");
	assert.throws(() => parseTriggersDocument(doc(pair(), 17), "/t.json"), /top-level "residents" holds a value that needs triggers file version 18, and the file declares 17/);
	assert.deepEqual(parseTriggersDocument(doc(pair(), 18), "/t.json").residents.labeler.messages, { from: ["triage"] });
	// What a loader of issue #1193 meets: a file stamped 18 is newer, so it waits for an upgrade instead of refusing it.
	assert.throws(() => parseTriggersDocument(doc(pair(), 18), "/t.json", { supported: 17 }), (error) => error.newer === true);
});

test("a message pair is declared by both entries: B in A's to exactly when A in B's from, over the whole block, the one-sided pair named (#1266)", () => {
	const ok = block(pair());
	assert.deepEqual([ok.triage.messages, ok.labeler.messages], [{ to: ["labeler"] }, { from: ["triage"] }]);
	assert.notEqual(ok.triage.worker, ok.labeler.worker, "the partner may run on another worker: messages go through Valkey");
	// One-sided, from either end: A's to without B's from, and B's from without A's to.
	refuses(pair({}, { messages: { people: true } }), /resident "triage": messages\.to names "labeler", whose messages\.from does not name "triage": a message pair is declared by both entries, "triage" to "labeler"/);
	refuses(pair({ messages: { people: true } }), /resident "labeler": messages\.from names "triage", whose messages\.to does not name "labeler": a message pair is declared by both entries, "triage" to "labeler"/);
	refuses(pair({}, { messages: undefined }), /messages\.to names "labeler", whose messages\.from does not name "triage"/, "a partner with no messages at all");
	refuses(pair({}, { messages: { to: ["triage"] } }), /messages\.to names "labeler", whose messages\.from does not name "triage"/, "the partner names the other direction only");
	refuses({ triage: base({ pages: {}, messages: { to: ["ghost"] } }) }, /messages\.to names "ghost", which no entry of the block is/);
	// Both directions, each declared by both.
	const twoWay = block(pair({ messages: { to: ["labeler"], from: ["labeler"] } }, { messages: { to: ["triage"], from: ["triage"] } }));
	assert.deepEqual(twoWay.labeler.messages, { to: ["triage"], from: ["triage"] });
});

test("forgeRead: true or left out, kept only as true; it needs pages and reads.repos, and a writer or the Assistant takes none; the file needs 18 (#1263)", () => {
	const reads = { repos: ["github:acme/app"] };
	assert.equal(one({ pages: {}, reads, forgeRead: true }).forgeRead, true);
	assert.equal(Object.hasOwn(one({ pages: {}, reads }), "forgeRead"), false);
	assert.equal(Object.hasOwn(one({ pages: {}, reads, forgeRead: false }), "forgeRead"), false);
	assert.equal(residentEntryDigest(one({ pages: {}, reads, forgeRead: false })), residentEntryDigest(one({ pages: {}, reads })), "false restarts nobody");
	for (const forgeRead of ["true", 1, null, {}]) refusesOne({ pages: {}, reads, forgeRead }, /forgeRead must be true, or left out/);
	refusesOne({ reads, forgeRead: true }, /forgeRead needs pages/);
	refusesOne({ pages: {}, forgeRead: true }, /forgeRead reads items of the repositories reads\.repos names, and this entry names none/);
	refusesOne({ pages: {}, reads: { triggers: ["nightly"] }, forgeRead: true }, /reads\.repos names, and this entry names none/);
	refusesOne({ pages: {}, reads, forgeRead: true, forge: { profile: "app", host: "github.com" } }, /forge cannot be combined with forgeRead: a writer reads its forge with its own token/);
	const chat = base({ command: "/fleet-chat", models: ["anthropic/claude-sonnet-5-5"], secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, dayHoldUsd: "3", console: true, reads, forgeRead: true });
	refuses({ chat }, /console cannot be combined with forgeRead/);
	// A model side may read: a desk asks its worker for an item's text.
	assert.equal(one({ pages: {}, reads, forgeRead: true, models: ["anthropic/claude-haiku-5-5"], dayHoldUsd: "1" }).forgeRead, true);
	assert.equal(residentsBlockVersion({ triage: base({ pages: {}, reads, forgeRead: true }) }), 18);
	assert.equal(residentsBlockVersion({ triage: base({ forgeRead: false }) }), 18);
	assert.throws(() => parseTriggersDocument(doc({ triage: base({ pages: {}, reads, forgeRead: true }) }, 17), "/t.json"), /needs triggers file version 18, and the file declares 17/);
});

test("proposeNotes: true or left out, kept only as true; it needs a project and pages, and the fleet chat takes none; the file needs 24 (#1317)", () => {
	const on = { pages: {}, project: "web", proposeNotes: true };
	assert.equal(one(on).proposeNotes, true);
	assert.equal(Object.hasOwn(one({ ...on, proposeNotes: false }), "proposeNotes"), false);
	assert.equal(residentEntryDigest(one({ ...on, proposeNotes: false })), residentEntryDigest(one({ pages: {}, project: "web" })), "false restarts nobody");
	for (const proposeNotes of ["true", 1, null, {}]) refusesOne({ ...on, proposeNotes }, /proposeNotes must be true, or left out/);
	refusesOne({ ...on, project: undefined }, /proposeNotes needs project/);
	refusesOne({ ...on, pages: undefined }, /proposeNotes needs pages/);
	const chat = base({ command: "/fleet-chat", models: ["anthropic/claude-sonnet-5-5"], secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, dayHoldUsd: "3", console: true, project: "web", proposeNotes: true });
	refuses({ chat }, /console cannot be combined with proposeNotes/);
	for (const proposeNotes of [true, false]) assert.equal(residentsBlockVersion({ triage: base({ ...on, proposeNotes }), other: base({ messages: { people: true } }) }), 24);
	assert.throws(() => parseTriggersDocument(doc({ triage: base(on) }, 23), "/t.json"), /needs triggers file version 24, and the file declares 23/);
});

test("residentStartRefusal: an entry with messages or forgeRead is refused messages-not-built or forge-read-not-built until its worker carries them (#1266, #1263)", () => {
	const facts = { credentialsBuilt: true, modelSideBuilt: true, allowlist: [".github.com"], providerHosts: [], privateEndpoints: [], dayCapMicros: 10_000_000, maxMemMiB: 4096, maxCpuCenti: 200, projects: [] };
	const messaged = block(pair()).triage;
	const reader = one({ pages: {}, reads: { repos: ["github:acme/app"] }, forgeRead: true });
	assert.deepEqual(residentStartRefusal(messaged, facts), { reason: "messages-not-built", field: "messages" });
	assert.deepEqual(residentStartRefusal(one({ pages: {}, messages: { people: true } }), facts), { reason: "messages-not-built", field: "messages" });
	assert.deepEqual(residentStartRefusal(reader, facts), { reason: "forge-read-not-built", field: "forgeRead" });
	assert.equal(residentStartRefusal(one({ pages: {}, messages: { people: false } }), facts), null, "people: false grants nothing, so nothing waits to be built");
	assert.equal(residentStartRefusal(messaged, { ...facts, messagesBuilt: true }), null);
	assert.equal(residentStartRefusal(reader, { ...facts, forgeReadBuilt: true }), null);
	assert.deepEqual(residentStartRefusal(block(pair({ reads: { repos: ["github:acme/app"] }, forgeRead: true })).triage, { ...facts, messagesBuilt: true }), { reason: "forge-read-not-built", field: "forgeRead" }, "each is lifted on its own");
	for (const reason of ["messages-not-built", "forge-read-not-built"]) assert.ok(RESIDENT_REFUSAL_REASONS.includes(reason), reason);
});
