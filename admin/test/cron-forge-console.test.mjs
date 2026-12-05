import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import { planTriggerFire } from "../src/trigger-fire.mjs";
import { rerunRefusalOf } from "../src/job-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #834: a cron trigger on a GitHub repository, as the console shows it. It names its forge and repository, its
// row says it opens a pull request there rather than editing a folder, and the console neither fires nor re-runs it.

const NOW = Date.parse("2026-12-05T12:00:00Z");
const ENTRY = { on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy-docs", task: "Fix broken links in docs/." } };

test("the display names its forge and repository, and a folder cron trigger names no forge", () => {
	const shown = normalizeTriggerForDisplay(ENTRY);
	assert.equal(shown.type, "cron");
	assert.equal(shown.forge, "github");
	assert.equal(shown.repository, "acme/web");
	assert.equal(shown.folder, null);
	const local = normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "local", folder: "/p", flow: "f", task: "t" } });
	assert.equal("forge" in local, false);
});

test("its row says it opens a pull request on its repository, never that it edits a local folder", () => {
	const listed = (t) => triggerListOf({ snapshot: { triggers: { triggers: [{ index: 0, ...t }], count: 1 }, schedulers: [], pauseWindows: { windows: [] } }, records: [], coverage: { complete: true }, now: NOW }).rows[0].chips.map((c) => c.text);
	const chips = listed(normalizeTriggerForDisplay(ENTRY));
	assert.ok(chips.includes("opens a pull request on acme/web"), JSON.stringify(chips));
	assert.equal(chips.includes("edits its local folder"), false);
	assert.ok(listed(normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "local", folder: "/p", flow: "f", task: "t" } })).includes("edits its local folder"));
});

test("Fire now refuses it before any queue read, naming the way a person fires it", async () => {
	const triggersPath = join(tempDir("cron-forge-console-"), "triggers.json");
	writeFileSync(triggersPath, JSON.stringify({ version: 17, triggers: [ENTRY] }));
	const got = await planTriggerFire({ index: 0, url: "redis://127.0.0.1:1", triggersPath, env: {}, grantsEnv: {}, now: () => NOW, queueFn: () => { throw new Error("no queue is read"); } });
	assert.match(got.refusal ?? "", /^A cron run on a repository is fired by its schedule, or by a person with pi-dispatch run --trigger on its worker host\. Nothing was queued\.$/);
});

test("Re-run refuses one of its runs, whether or not its data is still held", () => {
	for (const jobId of ["repeat:docs:1764900000000", "manual:docs:1764900000000"]) {
		for (const data of [undefined, { kind: "github", repo: "acme/web", cron: true, flow: "tidy-docs", task: "t", trigger: { id: "docs" } }]) {
			assert.match(rerunRefusalOf({ jobId, kind: "github", outcome: "completed", endedAt: new Date(NOW).toISOString() }, NOW, data) ?? "", /scheduled run on a repository: fire its trigger again with pi-dispatch run --trigger/, `${jobId} ${data ? "held" : "gone"}`);
		}
	}
	// A folder cron run keeps its console re-run.
	assert.equal(rerunRefusalOf({ jobId: "repeat:tidy:1764900000000", kind: "local", outcome: "completed" }, NOW, { kind: "local", folder: "/p", flow: "f", trigger: { id: "tidy" } }), null);
});
