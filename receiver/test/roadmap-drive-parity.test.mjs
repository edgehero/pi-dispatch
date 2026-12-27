import assert from "node:assert/strict";
import { test } from "node:test";
import { DRIVE_RUN_FIELDS, driveJobFields } from "@edgehero/pi-dispatch/roadmap-drive-start";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { filter } from "../src/filter.mjs";
import { groupTriggers, withAskedLogins } from "../src/trigger-groups.mjs";

// Issue #1254, drive's real starts: drive queues "the job of the drive trigger, as that trigger's label applied to the
// issue would" (`CONST-TRIGGER-AUTHOR-GATE`, the roadmap drive exception). The worker builds it (roadmap-drive-start.mjs);
// this pins it to what this receiver builds for the same label, so the two cannot drift apart.

const RUN = {
	kind: "github", flow: "fix", packages: true, image: "pi-job:v1", provider: "openai", model: "gpt-x", maxTurns: 12,
	models: ["openai/gpt-x"], maxCostUsd: "1.50", idleTimeoutMinutes: 5, stallTimeoutMinutes: 9, maxMinutes: 40,
	instructions: "Keep it small.", resume: true, awaitInput: true, progress: true, statusComment: true, steer: true,
	roadmapDrive: { project: "web" },
};
const parsed = parseTriggers(JSON.stringify({ version: 17, triggers: [{ on: { type: "label", any: ["go"] }, run: RUN }] }), "/t.json");

test("every field the receiver's label rule carries is one drive carries, but those drive refuses or that are no job field", () => {
	const rule = groupTriggers(parsed).github.label[0];
	const notJobFields = new Set(["index", "predicate", "repository", "command", "replicas"]);
	const merging = groupTriggers(parseTriggers(JSON.stringify({ version: 17, triggers: [{ on: { type: "label", any: ["go"] }, run: { ...RUN, mayMerge: true } }] }), "/t.json")).github.label[0];
	assert.deepEqual(Object.keys(merging).filter((k) => !notJobFields.has(k) && !DRIVE_RUN_FIELDS.includes(k)), ["mayMerge", "mayMergePolicy"], "the merge permission, which drive adds as the receiver does (driveRunFields)");
	const ruleFields = Object.keys(rule).filter((k) => !notJobFields.has(k));
	assert.deepEqual(ruleFields.filter((k) => !DRIVE_RUN_FIELDS.includes(k) && k !== "mayMerge" && k !== "mayMergePolicy"), [], "a run field the receiver carries and drive does not");
});

test("the job drive queues for an issue is the job this receiver queues for that issue's label, but for its provenance", () => {
	const subset = { action: "labeled", sender: { id: 5 }, label: { name: "go" }, issue: { number: 2, title: "T", body: "B", labels: [{ name: "go" }] }, repository: { full_name: "acme/web" } };
	const got = filter("issues", subset, { triggers: groupTriggers(parsed) }, 999, "d-1", false);
	assert.equal(got.enqueue, true, JSON.stringify(got));
	const drive = driveJobFields({ trigger: parsed[0], index: 0, scope: { kind: "github", repo: "acme/web" }, number: 2, item: { title: "T", body: "B", labels: ["go"] }, project: "web", roadmapId: "0123456789abcdef", deliveryId: "roadmap-drive-web-2-1" });
	const { trigger: rTrigger, ...receiver } = withAskedLogins(groupTriggers(parsed), got.job);
	const { trigger: dTrigger, startedBy, roadmapDrive, ...driven } = drive;
	assert.deepEqual(driven, receiver);
	assert.deepEqual([rTrigger.event, rTrigger.matched.index, rTrigger.matched.type], [dTrigger.event, dTrigger.matched.index, dTrigger.matched.type]);
	assert.deepEqual([startedBy, roadmapDrive], ["roadmap-drive", { project: "web", roadmap: "0123456789abcdef" }]);
});

test("a drive trigger may permit merging: drive's job carries the same mayMerge and policy digest the receiver's label job does (the owner, 8 Dec)", () => {
	const merging = parseTriggers(JSON.stringify({ version: 17, triggers: [{ on: { type: "label", any: ["go"] }, run: { ...RUN, mayMerge: true } }] }), "/t.json");
	const subset = { action: "labeled", sender: { id: 5 }, label: { name: "go" }, issue: { number: 2, title: "T", body: "B", labels: [{ name: "go" }] }, repository: { full_name: "acme/web" } };
	const got = filter("issues", subset, { triggers: groupTriggers(merging) }, 999, "d-1", false);
	const drive = driveJobFields({ trigger: merging[0], index: 0, scope: { kind: "github", repo: "acme/web" }, number: 2, item: { title: "T", body: "B", labels: ["go"] }, project: "web", roadmapId: "0123456789abcdef", deliveryId: "roadmap-drive-web-2-1" });
	assert.deepEqual([drive.mayMerge, drive.mayMergePolicy], [got.job.mayMerge, got.job.mayMergePolicy]);
	assert.equal(drive.mayMerge, true);
});

test("mapped jobs from label delivery and roadmap carry one lock and no repository map", () => {
	const repositoryLock = { default: "shared", byRepo: { "github:Acme/Web": "front" } };
	const [trigger] = parseTriggers(JSON.stringify({ version: 23, triggers: [{ on: { type: "label", any: ["go"] }, run: { ...RUN, repositoryLock } }] }), "/t.json");
	const cfg = { triggers: groupTriggers([trigger]) };
	for (const [repo, name] of [["acme/WEB", "front"], ["acme/other", "shared"], [undefined, null], ["acme/../web", null]]) {
		const subset = { action: "labeled", sender: { id: 5 }, label: { name: "go" }, issue: { number: 2, title: "acme/web", labels: [{ name: "go" }] }, repository: { full_name: repo } };
		const got = filter("issues", subset, cfg, 999, "d-1", false);
		const drive = () => driveJobFields({ trigger, index: 0, scope: { kind: "github", repo }, number: 2, item: { title: "T", labels: ["go"] }, project: "web", roadmapId: "0123456789abcdef", deliveryId: "roadmap-drive-web-2-1" });
		if (name === null) {
			assert.equal(got.enqueue, false);
			assert.equal(got.reason, "no-repository");
			assert.throws(drive, /valid GitHub/);
		} else {
			for (const job of [got.job, drive()]) {
				assert.deepEqual(job.locks, [name]);
				assert.equal("repositoryLock" in job, false);
				assert.ok(!JSON.stringify(job).includes("byRepo"));
			}
		}
	}
});
