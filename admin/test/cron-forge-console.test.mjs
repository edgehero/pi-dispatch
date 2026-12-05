import { test } from "node:test";
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeTriggerForDisplay } from "../src/read-model.mjs";
import { triggerListOf } from "../src/trigger-list.mjs";
import { planTriggerFire } from "../src/trigger-fire.mjs";
import { rerunRefusalOf } from "../src/job-actions.mjs";
import { recordMatchesTrigger } from "../src/trigger-match.mjs";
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

test("its runs count as its trigger's runs, and a folder run of the same id does not", () => {
	const shown = { index: 0, ...normalizeTriggerForDisplay(ENTRY) };
	assert.equal(recordMatchesTrigger({ jobId: "repeat:docs:1764900000000", kind: "github", target: "acme/web" }, shown), true);
	assert.equal(recordMatchesTrigger({ jobId: "manual:docs:1764900000000", kind: "github", target: "acme/web" }, shown), true);
	assert.equal(recordMatchesTrigger({ jobId: "repeat:docs:1764900000000", kind: "local", target: "local:site" }, shown), false);
	const local = { index: 0, ...normalizeTriggerForDisplay({ on: ENTRY.on, run: { kind: "local", folder: "/p", flow: "f", task: "t" } }) };
	assert.equal(recordMatchesTrigger({ jobId: "repeat:docs:1764900000000", kind: "local", target: "local:p" }, local), true);
	assert.equal(recordMatchesTrigger({ jobId: "repeat:docs:1764900000000", kind: "github", target: "acme/web" }, local), false);
});

test("its project's secret bundle is the one its repository is in, as the worker finds it", async () => {
	const { secretBundlesView, triggerBundleOf } = await import("../src/read-model.mjs");
	const triggers = { triggers: [{ index: 0, ...normalizeTriggerForDisplay(ENTRY) }], secretBundles: [{ id: "web", project: "web", profile: "op-web", forkReviews: false, endpoints: [] }] };
	const projects = { projects: [{ id: "web", members: ["github:acme/web"] }] };
	const v = secretBundlesView({ triggers, settings: { overlay: { secretBundles: { "op-web": { path: "/opt/r/web.sh", format: "dotenv" } } } }, env: {}, projects, runs: [], fs: { realpathSync: (p) => p } });
	assert.deepEqual(triggerBundleOf({ index: 0 }, v), { id: "web", optedOut: false });
});

test("Updates never offers it as a canary: Fire now, which a canary goes through, refuses it", async () => {
	const { readUpdates } = await import("../src/updates-view.mjs");
	const redis = { get: async () => null, mget: async (...keys) => keys.map(() => null), hgetall: async () => ({}), smembers: async () => [], zrange: async () => [], scan: async () => ["0", []], keys: async () => [] };
	const local = { on: { type: "cron", id: "tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/p", flow: "f", task: "t" } };
	const read = await readUpdates({ redis, staged: { packages: [] }, triggersDocument: { triggers: [ENTRY, local] } });
	assert.deepEqual(read.triggers.map((t) => t.id), ["tidy"]);
});

test("a GitLab cron run on a repository says it opens a merge request, in GitLab's words", () => {
	const gitlab = { index: 0, ...normalizeTriggerForDisplay({ ...ENTRY, run: { ...ENTRY.run, kind: "gitlab", repository: "acme/platform/web" } }) };
	assert.equal(gitlab.forge, "gitlab");
	const chips = triggerListOf({ snapshot: { triggers: { triggers: [gitlab], count: 1 }, schedulers: [], pauseWindows: { windows: [] } }, records: [], coverage: { complete: true }, now: NOW }).rows[0].chips.map((c) => c.text);
	assert.ok(chips.includes("opens a merge request on acme/platform/web"), JSON.stringify(chips));
});
