import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { decideRetry, EXIT_COMPLETED, EXIT_INFRA, EXIT_POLICY, EXIT_WORKER_RESTART } from "../src/exit-code.mjs";

// INT-RUNNER-EXIT-CODE-PROTOCOL / CONST-RETRY-INFRA-ONLY. The whole point: only infra retries.

test("exit 0 (agent ran, incl. 'can't fix') is success, NOT retried", () => {
	assert.deepEqual(decideRetry(EXIT_COMPLETED), { retry: false, outcome: "completed" });
});

test("exit 2 (budget/policy) is determinate, NOT retried -- paying twice for a refusal is the bug", () => {
	assert.equal(decideRetry(EXIT_POLICY).retry, false);
});

test("exit 1 (infra) is the ONLY retryable class", () => {
	assert.equal(decideRetry(EXIT_INFRA).retry, true);
});

test("an unknown exit code is retried-then-visible, not silently accepted as done", () => {
	// A runner we can't reason about must not be recorded as a clean success.
	const d = decideRetry(137); // SIGKILL, e.g. OOM
	assert.equal(d.retry, true);
	assert.match(d.outcome, /unknown-exit-137/);
});

// ── The copies of EXIT_POLICY that live outside this module ──────────────────────────────────────
//
// Exit 2 means "never restart, never retry: paying twice for a determinate refusal is the bug". That
// meaning is enforced in three artifact families that CANNOT import this constant, so each retypes the
// literal `2` and each was pinned only by tests asserting the literal too -- so every one of them would
// have stayed green if `EXIT_POLICY` moved. These assert against the CONSTANT instead.
//
// Pins, never derives, and the reason differs per family: `image/runner` ships inside the container with a
// two-package dependency list and no path to the worker, and the deploy artifacts are systemd units, an
// nssm script and two shell wrappers. Only the ROOT `deploy/` is read here -- worker/test/publish.test.mjs
// already pins `worker/deploy/*` byte-identical to it, so covering root covers both.
const repoFile = (rel) => readFileSync(fileURLToPath(new URL(`../../${rel}`, import.meta.url)), "utf8");

test("the runner's retyped EXIT_POLICY is the same integer -- the container cannot import ours", () => {
	const src = repoFile("image/runner/src/outcome.mjs");
	const m = src.match(/export const EXIT_POLICY = (\d+);/);
	assert.ok(m, "image/runner/src/outcome.mjs no longer declares EXIT_POLICY in a form this pin can read");
	assert.equal(
		Number(m[1]),
		EXIT_POLICY,
		"image/runner/src/outcome.mjs must retype worker/src/exit-code.mjs's value because the runner ships in the container with no worker dependency. worker/src/exit-code.mjs is canonical -- change the runner to follow it.",
	);
});

test("every service unit refuses to restart EXIT_POLICY, by its own spelling of the number", () => {
	for (const unit of ["deploy/worker.service", "deploy/receiver.service"]) {
		// Anchored to the start of a line: unanchored, a COMMENTED-OUT directive satisfies the match, and
		// both of these files carry prose mentioning the setting a few lines above the setting itself.
		assert.match(repoFile(unit), new RegExp(`^RestartPreventExitStatus=${EXIT_POLICY}$`, "m"), `${unit} must not restart a determinate refusal`);
	}
	assert.match(repoFile("deploy/nssm-install.cmd"), new RegExp(`^nssm set %SERVICE% AppExit ${EXIT_POLICY} Exit$`, "m"), "nssm must not restart a determinate refusal");
});

test("both wrappers convert EXIT_POLICY to a clean exit, keyed on the constant's value", () => {
	// The wrappers are what a service manager WITHOUT an exit-code exclusion depends on, so these two are
	// the last line rather than a convenience.
	assert.match(repoFile("deploy/worker-env-wrapper.sh"), new RegExp(`\\[ "\\$rc" -eq ${EXIT_POLICY} \\]`), "the sh wrapper keys on EXIT_POLICY");
	assert.match(repoFile("deploy/worker-env-wrapper.cmd"), new RegExp(`if "%RC%"=="${EXIT_POLICY}"`), "the cmd wrapper keys on EXIT_POLICY");
});

// Issue #1293: the worker's own exit when a person asked it to restart. Every shipped unit must start it again, so it is
// none of the codes a unit or a wrapper keeps stopped, and the worker's unit says a manager runs it.
test("EXIT_WORKER_RESTART is restarted by every shipped unit: not 0, not EXIT_POLICY, never kept stopped by a unit or a wrapper", () => {
	assert.equal(EXIT_WORKER_RESTART, 75);
	assert.notEqual(EXIT_WORKER_RESTART, EXIT_POLICY);
	assert.notEqual(EXIT_WORKER_RESTART, EXIT_COMPLETED);
	const unit = repoFile("deploy/worker.service");
	assert.match(unit, /^Restart=on-failure$/m, "systemd restarts a non-zero exit");
	assert.doesNotMatch(unit, new RegExp(`^RestartPreventExitStatus=.*\\b${EXIT_WORKER_RESTART}\\b`, "m"));
	assert.match(unit, /^Environment=PI_SERVICE_MANAGED=1$/m, "the worker's unit says a manager runs it");
	assert.match(repoFile("deploy/com.pi-dispatch.worker.plist"), /<key>SuccessfulExit<\/key>\s*<false\/>/, "launchd relaunches any exit that is not clean");
	const nssm = repoFile("deploy/nssm-install.cmd");
	assert.match(nssm, /^nssm set %SERVICE% AppExit Default Restart$/m);
	assert.doesNotMatch(nssm, new RegExp(`AppExit ${EXIT_WORKER_RESTART} `));
	assert.match(nssm, /^nssm set %SERVICE% AppEnvironmentExtra PI_SERVICE_MANAGED=1$/m);
	// The wrappers turn exit 2 alone into a clean stop; 75 passes through to the manager.
	assert.doesNotMatch(repoFile("deploy/worker-env-wrapper.sh"), new RegExp(`-eq ${EXIT_WORKER_RESTART}\\b`));
	assert.doesNotMatch(repoFile("deploy/worker-env-wrapper.cmd"), new RegExp(`"${EXIT_WORKER_RESTART}"`));
	// A container exiting 75 is still an unknown code to the runner protocol, an infra retry: this is the process's own.
	assert.equal(decideRetry(EXIT_WORKER_RESTART).retry, true);
});
