import assert from "node:assert/strict";
import { test } from "node:test";
import { followUpLine, followUpsStartingAgain } from "../src/backup-follow-ups.mjs";

// Issue #1309: a follow-up is a paid run nobody asks for, so a restore that turns them on again says so before anyone confirms it.

const label = (run = {}, on = {}) => ({ on: { type: "label", any: ["pi:fix"], ...on }, run: { kind: "github", flow: "fix", resume: true, maxCostUsd: "2.00", ...run } });
const triggers = (...entries) => JSON.stringify({ triggers: entries });
const projects = (...list) => JSON.stringify({ version: list.some((p) => p.followUps === false) ? 3 : 1, projects: list });
const WEB = { id: "web", members: ["github:acme/web"] };
const again = (now, then) => followUpsStartingAgain({ triggers: null, projects: null, ...now }, { triggers: null, projects: null, ...then }).map((r) => r.index);

test("named: follow-ups turned off, put in shadow or left none that fits since the backup, and a trigger gone since", () => {
	const on = triggers(label());
	for (const run of [{ followUp: { mode: "off" } }, { followUp: { mode: "shadow" } }, { followUp: { maxItemUsd: "1.00" } }, { resume: false }]) assert.deepEqual(again({ triggers: triggers(label(run)) }, { triggers: on }), [0], JSON.stringify(run));
	assert.deepEqual(again({ triggers: triggers() }, { triggers: on }), [0], "gone here, back with the backup");
	assert.deepEqual(again({ triggers: null }, { triggers: on }), [0]);
	assert.equal(followUpLine({ index: 0, flow: "fix", forge: "github" }), "trigger 1 (flow fix, github)");
});

test("named too: an opt-out newer than the backup, for each automation on a forge of its members; one that stays an opt-out is none", () => {
	const both = triggers(label(), label({ kind: "forgejo" }), label({ followUp: { mode: "off" }, flow: "other" }));
	const off = projects({ ...WEB, followUps: false });
	assert.deepEqual(again({ triggers: both, projects: off }, { triggers: both, projects: projects(WEB) }), [0]);
	assert.deepEqual(again({ triggers: both, projects: off }, { triggers: both, projects: null }), [0], "no projects file in the backup's time");
	assert.deepEqual(again({ triggers: both, projects: off }, { triggers: both, projects: off }), []);
	assert.deepEqual(again({ triggers: both, projects: projects(WEB) }, { triggers: both, projects: off }), [], "the backup opts out: fewer, never more");
});

test("none: what starts them now as well, a row that moved, what the backup has off, in shadow or on a forge that only records, and files that do not load", () => {
	const on = triggers(label());
	assert.deepEqual(again({ triggers: on }, { triggers: on }), []);
	assert.deepEqual(again({ triggers: triggers(label({ flow: "other" }), label()) }, { triggers: on }), [], "the same automation at another row");
	for (const run of [{ followUp: { mode: "off" } }, { followUp: { mode: "shadow" } }, { kind: "gitlab" }, { resume: false }, { followUp: { maxItemUsd: "1.00" } }]) assert.deepEqual(again({ triggers: triggers() }, { triggers: triggers(label(run)) }), [], JSON.stringify(run));
	assert.deepEqual(again({ triggers: triggers() }, { triggers: "{" }), []);
	assert.deepEqual(again({ triggers: "{" }, { triggers: on }), [0], "a file here that does not load starts nothing now");
});

test("issue #1310: an automation whose review has no cap is listed, since the deployment's cap it runs under is not read here", () => {
	const open = label({ maxCostUsd: undefined, review: { flow: "review" }, followUp: { maxCostUsd: "1.00", maxItemUsd: "3.00" } });
	assert.deepEqual(again({ triggers: triggers() }, { triggers: triggers(open) }), [0]);
});
