import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { accessSync, constants, mkdirSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { ownGit } from "../src/folder-change.mjs";
import { gitProgram } from "../src/git-program.mjs";
import { defaultHostGit, hostCloneEnvironment } from "../src/host-clone.mjs";
import { bytesGit } from "../src/protected-patch.mjs";
import { boundedGit } from "../src/repository-skills.mjs";
import { defaultSpawnGit } from "../src/workspace-checkpoint.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1823. On a Mac `/usr/bin/git` is Apple's `xcrun`, which keeps where git is in one file, with a line for every home folder it was asked from. Each git
// of a job has a home folder of its own, so each run made that file longer, and nobody ever makes it shorter.

const PATH = "/usr/bin:/bin";
const isThere = (path) => { try { accessSync(path, constants.X_OK); return true; } catch { return false; } };
const apples = process.platform === "darwin" && isThere("/usr/bin/git") && isThere("/usr/bin/xcrun");

test("issue #1823: every git with a home folder of its own is git itself, and on a Mac never Apple's, which would add a line to its list", async () => {
	// What git starts says which git it was: Apple's sets where its tools are (`SDKROOT`) for all it runs, and git itself does not. Its list is not read here:
	// it is one file for the whole machine, and Apple's own tool loses lines of it where several ask at once.
	const says = ["-c", "alias.says=!env", "says"];
	const ran = [];
	const at = async (name, run) => { const home = join(tempDir(`git-program-${name}-`), "home"); mkdirSync(home); ran.push([name, home, String(await run(home, hostCloneEnvironment({ home, path: PATH })))]); };
	await at("clone", (home, env) => defaultHostGit(home, says, { env, timeout: 60_000 }));
	await at("protected", (home, env) => bytesGit(home, says, { env }));
	await at("skills", (home, env) => boundedGit(home, says, { env, timeout: 60_000 }));
	await at("store", async (home, env) => {
		const child = defaultSpawnGit(says, { env, cwd: home, program: await gitProgram(PATH) });
		child.stdin.end();
		let out = "";
		for await (const chunk of child.stdout) out += chunk;
		return out;
	});
	// A folder's own repository takes its search path from this process.
	const folder = tempDir("git-program-folder-");
	ran.push(["folder", join(folder, "home"), String((await (await ownGit(folder))(says)).stdout)]);
	for (const [name, home, said] of ran) {
		assert.ok(said.split("\n").includes(`HOME=${home}`), `${name} ran, from its own home`);
		if (apples) assert.doesNotMatch(said, /^SDKROOT=/m, name);
	}
	if (apples) assert.match(String(execFileSync("/usr/bin/git", says, { env: { PATH, HOME: ran[0][1] } })), /^SDKROOT=/m, "Apple's own says it");
});
