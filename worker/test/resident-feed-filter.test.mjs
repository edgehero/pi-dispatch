import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { makeLifecycleFeed } from "../src/lifecycle-feed.mjs";
import { makeResidentFeedFilter, makeResidentFeedReaper, residentReadsLine } from "../src/resident-feed-filter.mjs";
import { validateResidents } from "../src/residents.mjs";

// A resident's copy of the job lifecycle feed (issue #1136, INT-JOB-LIFECYCLE-FEED "Residents"): only the lines its
// `reads` names, judged on the line alone, appended to its own day files beside a cursor into the host's feed, and
// reaped on the log retention.

const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const entry = (reads) => validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", ...(reads ? { reads } : {}) } }, "t.json").triage;
const READS = { triggers: ["nightly"], repos: ["github:acme/app"], folders: ["/srv/projects/app"] };

test("which lines a resident reads: its trigger ids, its forge-qualified repositories whatever the item's type, folders at or inside its own; nothing else (#1136)", () => {
	const reads = entry(READS).reads;
	assert.equal(residentReadsLine({ trigger: "nightly", target: null }, reads), true);
	assert.equal(residentReadsLine({ trigger: "weekly", target: null }, reads), false);
	assert.equal(residentReadsLine({ trigger: 3, target: { repo: "github:acme/app", type: "issue", number: 7 } }, reads), true);
	assert.equal(residentReadsLine({ trigger: 3, target: { repo: "github:acme/app", type: "pull_request", number: 8 } }, reads), true);
	assert.equal(residentReadsLine({ trigger: 3, target: { repo: "github:acme/other", type: "issue", number: 7 } }, reads), false);
	assert.equal(residentReadsLine({ trigger: 3, target: { repo: "gitlab:acme/app", type: "issue", number: 7 } }, reads), false, "the forge is part of the name");
	assert.equal(residentReadsLine({ trigger: "x", target: { folder: "/srv/projects/app" } }, reads), true);
	assert.equal(residentReadsLine({ trigger: "x", target: { folder: "/srv/projects/app/sub" } }, reads), true);
	assert.equal(residentReadsLine({ trigger: "x", target: { folder: "/srv/projects/application" } }, reads), false, "a path segment, not a prefix of letters");
	assert.equal(residentReadsLine({ trigger: 0, target: null }, { triggers: ["0"], repos: [], folders: [] }), false, "a forge trigger's position is no id");
});

test("sync copies the lines its reads name into its own day file, moves its cursor after them, and copies nothing twice on the next pass (#1136)", () => {
	const logsDir = tempDir("resident-feed-logs-");
	const residentsDir = tempDir("resident-feed-dirs-");
	let t = T0;
	const feed = makeLifecycleFeed({ logsDir, writer: "worker", host: "mini2", now: () => t });
	feed.write("admitted", { jobId: "1", kind: "cron", trigger: "nightly", target: null });
	feed.write("admitted", { jobId: "2", kind: "github", trigger: 0, target: { repo: "github:acme/other", type: "issue", number: 1 } });
	feed.write("ended", { jobId: "3", outcome: "completed", reason: null, trigger: 1, target: { repo: "github:acme/app", type: "issue", number: 9 } });
	const filter = makeResidentFeedFilter({ logsDir, residentsDir, now: () => t });
	const first = filter.sync(entry(READS));
	assert.equal(first.copied, 2);
	const day = join(residentsDir, "triage", "feed", "2026-11-29.jsonl");
	const lines = fs.readFileSync(day, "utf8").trim().split("\n").map((l) => JSON.parse(l));
	assert.deepEqual(lines.map((l) => l.jobId), ["1", "3"]);
	assert.equal(fs.statSync(day).mode & 0o777, 0o600);
	assert.equal(fs.statSync(join(residentsDir, "triage", "feed")).mode & 0o777, 0o700);
	assert.match(fs.readFileSync(join(residentsDir, "triage", "feed", ".cursor"), "utf8"), /^2026-11-29:\d+\n$/);
	assert.equal(filter.sync(entry(READS)).copied, 0, "nothing twice");
	t += 1_000;
	feed.write("started", { jobId: "1", venue: "local", attempt: 1, trigger: "nightly", target: null });
	assert.equal(filter.sync(entry(READS)).copied, 1);
	assert.equal(fs.readFileSync(day, "utf8").trim().split("\n").length, 3);
});

test("a resident with no reads has an empty copy and reads nothing; a host feed that cannot be read leaves the cursor where it was (#1136)", () => {
	const residentsDir = tempDir("resident-feed-dirs-");
	let read = 0;
	const filter = makeResidentFeedFilter({ logsDir: "/nowhere", residentsDir, read: () => (read++, { lines: [], next: null }) });
	assert.deepEqual(filter.sync(entry(null)), { copied: 0, cursor: null });
	assert.equal(read, 0);
	assert.equal(fs.existsSync(join(residentsDir, "triage")), false, "not even its folder");
	const broken = makeResidentFeedFilter({ logsDir: "/nowhere", residentsDir, now: () => T0, read: () => ({ unreadable: "EACCES" }) });
	assert.deepEqual(broken.sync(entry(READS)), { unreadable: "EACCES" });
	assert.equal(fs.existsSync(join(residentsDir, "triage", "feed", ".cursor")), false);
});

test("the copies are reaped on the log retention: old day files go, the cursor and anything else stay (#1136)", async () => {
	const residentsDir = tempDir("resident-feed-dirs-");
	const feedDir = join(residentsDir, "triage", "feed");
	fs.mkdirSync(feedDir, { recursive: true });
	for (const name of ["2026-10-01.jsonl", "2026-11-28.jsonl", ".cursor", "notes.txt"]) fs.writeFileSync(join(feedDir, name), "x\n");
	const old = new Date(T0 - 40 * 86_400_000);
	fs.utimesSync(join(feedDir, "2026-10-01.jsonl"), old, old);
	fs.utimesSync(join(feedDir, ".cursor"), old, old);
	fs.utimesSync(join(feedDir, "notes.txt"), old, old);
	const logged = [];
	await makeResidentFeedReaper({ residentsDir, retentionDays: 30, now: () => T0, log: (e, f) => logged.push([e, f]) })();
	assert.deepEqual(fs.readdirSync(feedDir).sort(), [".cursor", "2026-11-28.jsonl", "notes.txt"]);
	assert.deepEqual(logged, [["reaped_resident_feed", { name: "triage", file: "2026-10-01.jsonl" }]]);
	await makeResidentFeedReaper({ residentsDir, retentionDays: 0, now: () => T0 + 400 * 86_400_000 })();
	assert.equal(fs.readdirSync(feedDir).length, 3, "0 keeps everything");
});
