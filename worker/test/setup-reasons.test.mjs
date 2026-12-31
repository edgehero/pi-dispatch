import assert from "node:assert/strict";
import { test } from "node:test";
import { REASONS } from "../src/reason-catalog.mjs";
import { SETUP_FAILED_REASONS, SETUP_REASONS, SETUP_RERUN_REASONS } from "../src/setup-reasons.mjs";

// Issue #1357: which reasons put a task in Needs you because its run could not start for how pi-dispatch is set up. The
// list is written by hand, so it is held to the catalogue from both sides (AGENTS.md): every name in it is a reason a run
// can carry, and every reason of the catalogue is in it or in exactly one of the groups below, each of which says why its
// reasons ask nobody to change the setup. A new reason is in neither, and fails here until someone says which.
const LEFT_OUT = [
	["a budget or a cap: a new day, a window or a raise frees it", /^(?:over-budget|soft-hold|daily-token-cap|dollar-cap|allocation-cap|scope-cap|project-cap|subscription-quota|subscription-allowance|cost-cap)$/],
	["the run started and then stopped, or ended to wait", /^(?:worker-abort|idle|stalled|credential-expired|max-minutes|operator-cancel|agent-cancel|runner-policy|provider-stop-refusal|oom-killed|awaiting-input|awaiting-approval|protected-change-refused|container-never-started|container-detached|container-infra-exit|subscription-limit-after-tools|plan-credit-after-tools|container-exit-unknown|worker-error|openshell-bind-sandbox-lingering)$/],
	["a wait that ended, or a request another job carries or a person took back", /^(?:once-already-spent|automation-off|health-target-met|duplicate-request|wait-superseded|wait-refused|wait-expired|lock-wait-expired|deferred-start-.+|item-closed|task-already-started|task-not-started|sha-gone|not-parked)$/],
	["a question's or an approval's own state, read again when it is answered", /^(?:main-answered|question-(?:answered|already-answered|superseded|policy-changed|state-unavailable)|approval-(?:change-console|decision-invalid|author-missing|expired|expiry-invalid|host-mismatch|job-id-missing|park-invalid|pending|policy-changed|request-conflict|request-stale|request-unbound|target-pending|state-conflict|state-unavailable|store-unavailable|finish-unavailable|session-not-saved|session-unavailable))$/],
	["a saved choice or a reading of the moment, made again by the next run", /^(?:login-(?:automation-changed|pin-missing)|model-selection-(?:state-unavailable|continuation-unavailable)|auth-snapshot-too-short|subscription-stale-binding|subscription-observation-required)$/],
	["a run carried on after its worker was lost", /^recovery-.+$/],
	["a follow-up that stopped or had nothing left: its pull request's own state says whose it is (`followUp`)", /^follow-up-(?:cap|repeat|item-spend|head-taken|off|stale)$/],
	["no run on an issue or a pull request: pi-dispatch's own jobs", /^(?:login-project-unknown|(?:watch|decide|question-group|dispatcher|workflow|merge-review|main-check|model-pool-check|package-canary|answer-draft|task-draft|fix-draft|portfolio|roadmap|council)-.+)$/],
	["no run on an issue or a pull request: an image too old for one of those jobs", /^job-image-(?:merge-review|main-check|question-grouping|dispatcher-workflow|model-pool-check|package-canary|answer-draft|task-draft|fix-draft|parts-draft|plan-draft|steps-draft|goals-draft|watch|council|login-alone)-unsupported$/],
	["no run on an issue or a pull request: a folder on the host", /^(?:local-.+|folder-.+|resident-folder|venue-local-folders-unsupported)$/],
];

test("every reason of the catalogue asks a person to change the setup, or is in one group that says why it does not", () => {
	const listed = new Set(SETUP_REASONS);
	assert.equal(listed.size, SETUP_REASONS.length, "each once");
	for (const reason of SETUP_REASONS) assert.ok(Object.hasOwn(REASONS, reason), `${reason}: a reason a run can carry`);
	const sorted = Object.keys(REASONS).map((reason) => [reason, [...(listed.has(reason) ? ["setup"] : []), ...LEFT_OUT.filter(([, re]) => re.test(reason)).map(([why]) => why)]]);
	assert.deepEqual(sorted.filter(([, places]) => places.length !== 1), [], "in one place each");
	for (const [why, re] of LEFT_OUT) assert.ok(Object.keys(REASONS).some((reason) => re.test(reason)), `${why}: a group with no reason in it`);
});

test("each of them says what a person does next, and none says the job is tried again", () => {
	for (const reason of SETUP_REASONS) {
		assert.ok(typeof REASONS[reason].next === "string" && REASONS[reason].next !== "", reason);
		assert.doesNotMatch(REASONS[reason].sentence, /will be retried|is being retried/, reason);
	}
});

test("the ones that end failed once their retries are spent are said apart, held to the catalogue's own word for them", () => {
	assert.deepEqual([...SETUP_FAILED_REASONS].sort(), SETUP_REASONS.filter((reason) => /^Failed/.test(REASONS[reason].sentence)).sort());
});

test("the ones a new run is enough for say so in the catalogue, and the rest ask for a change first", () => {
	for (const reason of SETUP_RERUN_REASONS) {
		assert.ok(SETUP_REASONS.includes(reason), reason);
		assert.match(REASONS[reason].next, /run the job again|re-run the job|create a fresh run/i, reason);
	}
});
