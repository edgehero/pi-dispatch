import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
	DATE_LABEL_MAX_LENGTH, DEFERRED_START_INVALID_COMMENT, DEFERRED_START_MAX_DEFAULT_MS, DEFERRED_START_SOURCES, DEFERRED_START_WAKE_SUFFIX,
	commentDeferredStart, dateLabelMs, datedStartOf, deferredInstantMs, deferredStartBeyondMaxComment, deferredStartKeyPart, deferredStartOf,
	deferredStartSourceText, deferredStartWakeData, hasDateLabel, isDateLabel, isDeferredStartWake, labelDeferredStart, withoutDeferredKeyPart,
} from "../src/deferred-start.mjs";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION, JOB_DATA_VERSION_FIELD, withJobDataVersion } from "../src/job-data-version.mjs";

const DEC1 = Date.UTC(2026, 11, 1);
const names = (...list) => list.map((name) => ({ name }));

test("the label grammar: a bare date is 00:00 UTC, an instant needs its zone, an impossible date is refused, never rolled", () => {
	assert.equal(dateLabelMs("pi:after:2026-12-01"), DEC1);
	assert.equal(dateLabelMs("pi:after:2026-12-01T08:00Z"), DEC1 + 8 * 3600_000);
	assert.equal(dateLabelMs("pi:after:2026-12-01T08:00:30.5+02:00"), DEC1 + 6 * 3600_000 + 30_500);
	for (const bad of ["pi:after:2026-02-31", "pi:after:2026-13-01", "pi:after:2026-12-01T08:00", "pi:after:2026-12-01T24:00Z", "pi:after:", "pi:after:tomorrow", "pi:after:2026-12-1"]) {
		assert.equal(dateLabelMs(bad), null, bad);
	}
	assert.equal(dateLabelMs(`pi:after:2026-12-01T08:00:00.${"0".repeat(DATE_LABEL_MAX_LENGTH)}Z`), null, "longer than the bound");
	assert.equal(deferredInstantMs("2026-12-01"), DEC1);
	assert.equal(deferredInstantMs(undefined), null);
});

test("detect broadly: every near miss of the prefix is a date label, so it is refused and never ignored", () => {
	for (const nearMiss of ["PI:After:2026-12-01", "pi-after-2026-12-01", "pi_after:2026-12-01", "pi : after:2026-12-01", " pi:after:2026-12-01", "pi:after 2026-12-01", "pi:afterwards"]) {
		assert.equal(isDateLabel(nearMiss), true, nearMiss);
		assert.deepEqual(datedStartOf(names(nearMiss, "pi-fix")), { invalid: true }, nearMiss);
	}
	for (const other of ["pi-fix", "pi", "after:2026-12-01", "api:after:2026-12-01", "pi-awaiting-input"]) assert.equal(isDateLabel(other), false, other);
});

test("datedStartOf: none, one, the latest of several, and one invalid label spoiling a valid one", () => {
	assert.equal(datedStartOf(names("pi-fix", "bug")), null);
	assert.equal(datedStartOf([]), null);
	assert.equal(datedStartOf(undefined), null);
	assert.deepEqual(datedStartOf(names("pi-fix", "pi:after:2026-12-01")), { at: DEC1, label: "pi:after:2026-12-01" });
	assert.deepEqual(datedStartOf(names("pi:after:2026-12-03", "pi:after:2026-12-01", "pi:after:2026-12-02")), { at: DEC1 + 2 * 86400_000, label: "pi:after:2026-12-03" });
	assert.deepEqual(datedStartOf(names("pi:after:2026-12-01", "pi:after:2026-02-31")), { invalid: true });
	assert.deepEqual(datedStartOf(["pi:after:2026-12-01"]), { at: DEC1, label: "pi:after:2026-12-01" }, "a list of names");
	assert.deepEqual(datedStartOf(new Set(["pi:after:2026-12-01"])), { at: DEC1, label: "pi:after:2026-12-01" }, "a set of names");
	assert.equal(hasDateLabel(names("x", "pi:after:2026-12-01")), true);
	assert.equal(hasDateLabel(["x"]), false);
	assert.deepEqual(labelDeferredStart(names("pi:after:2026-12-01")), { at: DEC1, source: "label", label: "pi:after:2026-12-01" });
	assert.deepEqual(labelDeferredStart(names("pi:after:x")), { invalid: true, source: "label" });
	assert.equal(labelDeferredStart(names("pi-fix")), undefined);
});

test("the comment grammar: `after` in any case before a word that starts with a digit, right after the phrase or a known flow", () => {
	const flows = new Set(["fix", "deploy"]);
	assert.deepEqual(commentDeferredStart("/pi after 2026-12-01", "/pi", flows), { at: DEC1, source: "comment" });
	assert.deepEqual(commentDeferredStart("please /pi fix after 2026-12-01T08:00Z thanks", "/pi", flows), { at: DEC1 + 8 * 3600_000, source: "comment" });
	assert.deepEqual(commentDeferredStart("/pi\tafter\t2026-12-01", "/pi", flows), { at: DEC1, source: "comment" });
	// Any case: `After` and `AFTER` before a date ask for one as much as `after` does.
	assert.deepEqual(commentDeferredStart("/pi After 2026-12-01", "/pi", flows), { at: DEC1, source: "comment" });
	assert.deepEqual(commentDeferredStart("/pi deploy AFTER 2026-12-01", "/pi", flows), { at: DEC1, source: "comment" });
	// A digit after `after` is a date request, and the instant is strict: a bad one is refused with the grammar.
	for (const bad of ["/pi after 2026-13-01", "/pi after 3pm", "/pi After 2026-12-01T08:00", "/pi fix after 2026-02-31", "/pi after 1"]) {
		assert.deepEqual(commentDeferredStart(bad, "/pi", flows), { invalid: true, source: "comment" }, bad);
	}
	// The flow form takes the same rule: a word that is no known flow before `after <digit...>` is refused, never run now.
	for (const unknown of ["/pi unknown after 2026-12-01", "/pi later after 2026-12-01", "/pi tidy after 12 noon"]) {
		assert.deepEqual(commentDeferredStart(unknown, "/pi", flows), { invalid: true, source: "comment" }, unknown);
	}
	// Any other `after` is prose, as before dated requests existed: it steers, or runs.
	for (const prose of ["/pi after this, update the changelog", "/pi After this, update the changelog", "@pi after", "/pi after next week", "/pi After you merge", "/pi fix after lunch", "/pi unknown after lunch", "/pi fix the bug after the release", "/pi\nafter 2026-12-01", "no phrase after 2026-12-01", "/pi", "/pi fix", "/pi after"]) {
		assert.equal(commentDeferredStart(prose, prose.startsWith("@pi") ? "@pi" : "/pi", flows), undefined, prose);
	}
	assert.equal(commentDeferredStart("/pi fix\nafter 2026-12-01", "/pi", flows), undefined, "the next line is prose");
	assert.equal(commentDeferredStart("first /pi then /pi after 2026-12-01", "/pi", flows), undefined, "the first occurrence only, steerModeOf's rule");
	assert.equal(commentDeferredStart(undefined, "/pi", flows), undefined);
	assert.equal(commentDeferredStart("/pi after 2026-12-01", "", flows), undefined);
});

test("the key part: dated and invalid requests get their own window key, undated ones keep theirs, and it strips back", () => {
	assert.equal(deferredStartKeyPart(undefined), "");
	assert.equal(deferredStartKeyPart({ at: DEC1, source: "label" }), `:after:${DEC1}`);
	assert.equal(deferredStartKeyPart({ invalid: true, source: "label" }), ":after:x");
	assert.equal(withoutDeferredKeyPart(`acme/web#7:fix:after:${DEC1}`), "acme/web#7:fix");
	assert.equal(withoutDeferredKeyPart(`acme/web#7:fix:after:${DEC1}:r2`), "acme/web#7:fix:r2");
	assert.equal(withoutDeferredKeyPart("acme/web#7:fix:after:x"), "acme/web#7:fix");
	assert.equal(withoutDeferredKeyPart("acme/web#7:fix"), "acme/web#7:fix");
	assert.equal(withoutDeferredKeyPart("acme/web#7:closed:cmd:after"), "acme/web#7:closed:cmd:after", "a slot that merely ends in a word is not a date part");
});

test("the job field as the worker reads it: a shape no producer writes is invalid, never absent", () => {
	assert.equal(deferredStartOf({}), null);
	assert.deepEqual(deferredStartOf({ deferredStart: { at: DEC1, source: "label", label: "pi:after:2026-12-01" } }), { at: DEC1, source: "label", label: "pi:after:2026-12-01" });
	assert.deepEqual(deferredStartOf({ deferredStart: { at: DEC1, source: "cli", read: DEC1 } }), { at: DEC1, source: "cli", read: DEC1 });
	assert.deepEqual(deferredStartOf({ deferredStart: { at: DEC1, source: "label", label: "pi:after:<b>" } }), { at: DEC1, source: "label" }, "an unquotable label is dropped, the date kept");
	for (const bad of [{ at: "2026-12-01", source: "label" }, { at: DEC1, source: "fax" }, { at: 1.5, source: "cli" }, "2026-12-01", [DEC1], { invalid: true, source: "comment" }]) {
		assert.equal(deferredStartOf({ deferredStart: bad }).invalid, true, JSON.stringify(bad));
	}
	assert.equal(deferredStartSourceText({ source: "label", label: "pi:after:2026-12-01" }), "label pi:after:2026-12-01");
	assert.equal(deferredStartSourceText({ source: "cli" }), "CLI");
	assert.equal(deferredStartSourceText({ source: "console" }), "console");
	assert.equal(deferredStartSourceText({ source: "fax" }), null);
	assert.deepEqual(DEFERRED_START_SOURCES, ["label", "comment", "console", "cli"]);
});

test("the horizon: sixty days by default, and the refusals' fixed words carry no label text", () => {
	assert.equal(DEFERRED_START_MAX_DEFAULT_MS, 60 * 24 * 3600 * 1000);
	assert.match(deferredStartBeyondMaxComment(DEFERRED_START_MAX_DEFAULT_MS), /more than 60 days from now/);
	assert.match(deferredStartBeyondMaxComment(36 * 3600 * 1000), /more than 1 days/);
	assert.match(DEFERRED_START_INVALID_COMMENT, /`pi:after:2026-12-01`/);
	assert.doesNotMatch(DEFERRED_START_INVALID_COMMENT, /[\u2013\u2014]/);
});

test("the wake notice: where the item is and which delivery said so, nothing else, and an older worker defers it", () => {
	const data = deferredStartWakeData({ kind: "azure", repo: "proj/repo", azure: { project: "proj", repository: "repo" }, target: { type: "issue", number: 9, title: "private", body: "private" }, flow: "fix", trigger: { event: "workitem.updated", action: "updated", deliveryId: "d-1", sender: { id: "g" }, matched: { index: 0 } } });
	assert.deepEqual(data, { kind: "azure", repo: "proj/repo", azure: { project: "proj", repository: "repo" }, target: { type: "issue", number: 9 }, deferredStartWake: { v: 1 }, trigger: { event: "workitem.updated", action: "updated", deliveryId: "d-1", sender: { id: "g" } } });
	assert.equal(isDeferredStartWake(data), true);
	assert.equal(isDeferredStartWake({ kind: "github" }), false);
	assert.equal(withJobDataVersion(data)[JOB_DATA_VERSION_FIELD], 14);
	assert.equal(withJobDataVersion({ kind: "github", deferredStart: { at: DEC1, source: "label" } })[JOB_DATA_VERSION_FIELD], 14);
	assert.equal(JOB_DATA_FIELD_VERSIONS.deferredStart, 14);
	assert.equal(JOB_DATA_VERSION, 40, "a run asked for with something a person gave its task at 40 (issue #1895), issue #1843's work that another agent began took 39, issue #1736's answer an agent's session sent for a person took 38, issue #1697's task that came with pictures took 37, issue #1778's pool that splits a model between its agents took 36, its only this login took 35, issue #1745's no to a To do took 34, issue #1743's ask for the steps of a To do took 33, issue #1707's draft of a goal's tasks took 32, issue #1674's look at the goals took 31, issue #1683's shared pool, by its name, took 30, issue #1569's follow-up without a session took 29, issue #1568's last round and more than three rounds and issue #1241's run of a council took 28, issue #1310's own review and its follow-up took 27, issue #1456's no limit and issue #1470's report of a To do took 26, issue #1358's task on a folder took 25, its draft of a task took 24, issue #1358's new task took 23, issue #1240's councils took 22, issue #1309's follow-ups 21, issue #1409's carried thinking level took 20, issue #1394's carried locks 19, issue #917's question fields took 15, issue #834's cron runs on a repository 16 and its merge gate steps 17, issue #1254's drive starts 18");
	assert.equal(DEFERRED_START_WAKE_SUFFIX, "-wake");
});

test("published as a subpath, so the receiver and the console read the one grammar", () => {
	const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
	assert.equal(pkg.exports["./deferred-start"], "./src/deferred-start.mjs");
});

test("the receiver's `requires` builder holds a rule to the loader's bounds: within them it is carried, beyond them refused", async () => {
	const { SELECTOR_NAME_MAX, SELECTOR_NAMES_MAX, deferredStartOf, labelDeferredStart } = await import("../src/deferred-start.mjs");
	const labels = ["pi-fix", "pi:after:2026-12-01"];
	const within = labelDeferredStart(labels, { any: ["pi-fix", "t".repeat(SELECTOR_NAME_MAX)], none: Array.from({ length: SELECTOR_NAMES_MAX }, (_, i) => `n${i}`) });
	assert.equal(within.requires.none.length, SELECTOR_NAMES_MAX);
	assert.equal(deferredStartOf({ deferredStart: within }).invalid, undefined, "what the receiver carries, the worker reads");
	for (const predicate of [{ any: ["t".repeat(SELECTOR_NAME_MAX + 1)] }, { any: Array.from({ length: SELECTOR_NAMES_MAX + 1 }, (_, i) => `n${i}`) }, { all: ["a\u0000"] }]) {
		assert.deepEqual(labelDeferredStart(labels, predicate), { invalid: true, source: "label" });
	}
});
