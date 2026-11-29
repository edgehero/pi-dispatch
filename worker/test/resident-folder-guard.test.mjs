import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { RESIDENT_FOLDER, checkResidentFolders, makeResidentDirectories } from "../src/resident-folder-guard.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { InfraRetry } from "../src/processor.mjs";

// A resident's folder is no job's (issue #1136, REQ-SCOPED-LIMITS, `resident-folder`): a local job whose folder is,
// contains or lies inside a resident's folder or exchange directory is refused before any slot, and again at prepare
// on the folder as resolved.

let mod;
let importError;
try {
	mod = await import("../src/index.mjs");
} catch (error) {
	importError = error;
}
if (!mod && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error(`resident folder pickup tests are REQUIRED here but worker dependencies could not import.\n${importError}`);
const skip = mod ? false : `worker dependencies unavailable (node ${process.version}); CI requires these`;
const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const NOW = Date.UTC(2026, 10, 29, 12);

/** A root with a resident's folder and exchange directory, a job folder beside them, and a link into the resident's. */
function layout() {
	const root = fs.realpathSync(tempDir("resident-folder-"));
	const d = (...parts) => join(root, ...parts);
	for (const dir of ["srv/triage/state", "srv/ex/t2l", "srv/site", "srv/other"]) fs.mkdirSync(d(dir), { recursive: true });
	fs.symlinkSync(d("srv/triage"), d("srv/alias"));
	return { root, d, directories: [d("srv/triage"), d("srv/ex/t2l")] };
}

test("checkResidentFolders: the folder itself, one inside it, one around it and a link into it are refused; a neighbour is not (#1136)", () => {
	const { d, directories } = layout();
	const job = (folder) => ({ kind: "local", folder });
	for (const folder of [d("srv/triage"), d("srv/triage/state"), d("srv"), d("srv/alias"), d("srv/alias/state"), d("srv/ex/t2l"), d("srv/ex")]) {
		assert.deepEqual(checkResidentFolders(job(folder), { directories }), { outcome: "policy", reason: RESIDENT_FOLDER }, folder);
	}
	for (const folder of [d("srv/site"), d("srv/other"), d("srv/triage-two")]) assert.equal(checkResidentFolders(job(folder), { directories }), null, folder);
	assert.equal(RESIDENT_FOLDER, "resident-folder");
	assert.equal(checkResidentFolders({ kind: "github", repo: "acme/web" }, { directories }), null, "a forge job has no local folder");
	assert.equal(checkResidentFolders(job(d("srv/triage")), { directories: [] }), null, "no residents, nothing refused");
	assert.deepEqual(checkResidentFolders(job(d("srv/site")), { directories: null }), { unavailable: true }, "residents not known: retried, never run");
	const broken = { ...fs, realpathSync: Object.assign(() => { throw Object.assign(new Error("io"), { code: "EIO" }); }, { native: () => { throw Object.assign(new Error("io"), { code: "EIO" }); } }) };
	assert.deepEqual(checkResidentFolders(job(d("srv/site")), { directories, fs: broken }), { unavailable: true });
	// The resolved folder prepare judged stands in for the text the job named.
	assert.deepEqual(checkResidentFolders(job(d("srv/site")), { directories, resolvedFolder: d("srv/triage/state") }), { outcome: "policy", reason: RESIDENT_FOLDER });
});

test("makeResidentDirectories: every folder and exchange directory of the block, cached, the last good read kept, a missing file none (#1136)", () => {
	const dir = tempDir("resident-dirs-");
	const triggersPath = join(dir, "triggers.json");
	const lines = [];
	const read = makeResidentDirectories({ triggersPath, log: (event, fields) => lines.push([event, fields]) });
	assert.deepEqual(read(), [], "no file, no residents");
	const residents = {
		triage: { purpose: "x", image: IMAGE, command: "/t", folder: "/srv/triage", worker: "mini2", venue: "local", exchange: { with: "labeler", out: "/srv/ex/t2l" } },
		labeler: { purpose: "y", image: IMAGE, command: "/l", folder: "/srv/labeler", worker: "mini2", venue: "local", exchange: { with: "triage", in: "/srv/ex/t2l" } },
	};
	fs.writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [], residents }));
	assert.deepEqual(read().sort(), ["/srv/ex/t2l", "/srv/labeler", "/srv/triage"]);
	fs.writeFileSync(triggersPath, "{ broken");
	assert.deepEqual(read().sort(), ["/srv/ex/t2l", "/srv/labeler", "/srv/triage"], "a broken save keeps the last good read");
	read();
	assert.deepEqual(lines, [["resident_folders_last_good", { why: "invalid", kept: true }]], "said once per reason");
	fs.writeFileSync(triggersPath, JSON.stringify({ version: 99, triggers: [] }));
	read();
	assert.deepEqual(lines.at(-1), ["resident_folders_last_good", { why: "newer", kept: true }]);
	const fresh = makeResidentDirectories({ triggersPath });
	assert.equal(fresh(), null, "never a good read: unknown, which retries the job");
	fs.writeFileSync(triggersPath, JSON.stringify({ triggers: [] }));
	assert.deepEqual(read(), [], "a file without the block holds none");
	assert.deepEqual(makeResidentDirectories({ triggersPath: null })(), []);
});

test("the pickup refuses a job on a resident's folder before any host slot, settings, credential or container, and records it (#1136)", { skip }, async () => {
	const { d, directories } = layout();
	const forbidden = (name) => () => { throw new Error(`${name} must not run before the resident folder boundary`); };
	for (const hostBudget of [null, { enter: forbidden("host budget ticket") }]) {
		const records = [];
		const processor = mod.makeProcessor({
			redis: {},
			hostBudget,
			projects: () => [],
			getSettings: forbidden("settings read"),
			readModelRoles: forbidden("model roles"),
			recordRun: async (record) => { records.push(record); },
			now: () => NOW,
			deps: {
				checkSandboxWorkspace: () => null,
				checkResidentFolders: (data) => checkResidentFolders(data, { directories }),
				mintToken: forbidden("token mint"),
				prepareWorkspace: forbidden("workspace preparation"),
				runContainer: forbidden("container start"),
			},
		});
		const job = { id: "resident-boundary-job", name: "local", attemptsMade: 0, data: { kind: "local", folder: d("srv/alias/state"), flow: "review", task: "private operator text" } };
		const result = await processor(job, "queue-token", new AbortController().signal);
		assert.deepEqual(result, { outcome: "policy", reason: "resident-folder", budgetReserved: false });
		assert.equal(records.length, 1);
		assert.deepEqual(records[0].result, result);
	}
	// A boundary that cannot be read is an infrastructure retry, never a run and never a refusal.
	const processor = mod.makeProcessor({ redis: {}, hostBudget: null, projects: () => [], getSettings: forbidden("settings read"), readModelRoles: forbidden("model roles"), recordRun: forbidden("a record"), now: () => NOW, deps: { checkSandboxWorkspace: () => null, checkResidentFolders: () => ({ unavailable: true }), mintToken: forbidden("token mint"), prepareWorkspace: forbidden("workspace preparation"), runContainer: forbidden("container start") } });
	await assert.rejects(() => processor({ id: "j2", name: "local", attemptsMade: 0, data: { kind: "local", folder: d("srv/site"), flow: "review", task: "t" } }, "t", new AbortController().signal), (error) => error instanceof InfraRetry);
});

test("prepare judges the resolved folder again: a link that now points into a resident's folder is refused there (#1136)", async () => {
	const { d, directories } = layout();
	// A real repository inside the resident's folder, reached through a link the pickup saw pointing elsewhere.
	const repo = d("srv/triage/state");
	const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@t", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@t" };
	execFileSync("git", ["-C", repo, "init", "-q"], { env });
	execFileSync("git", ["-C", repo, "commit", "-q", "--allow-empty", "-m", "x"], { env });
	fs.symlinkSync(repo, d("srv/link"));
	const jobDir = tempDir("resident-folder-job-");
	assert.deepEqual(await prepareLocalWorkspace({ folder: d("srv/link"), task: "t", jobDir, residentDirectories: () => directories }), { outcome: "policy", reason: "resident-folder" });
	await assert.rejects(() => prepareLocalWorkspace({ folder: d("srv/link"), task: "t", jobDir, residentDirectories: () => null }), (error) => error instanceof InfraRetry);
	// Unwired, nothing is judged (a caller with no residents' reader), as before this check existed.
	const prepared = await prepareLocalWorkspace({ folder: d("srv/link"), task: "t", jobDir: tempDir("resident-folder-job2-") });
	assert.equal(prepared.workspace, repo);
});
