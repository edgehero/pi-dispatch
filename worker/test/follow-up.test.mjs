import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { FOLLOW_AGAIN_NONE, FOLLOW_AGAIN_NOW, FOLLOW_UPS_KEPT, FOLLOW_UP_ACTS, FOLLOW_UP_CHECKS_WAIT_MS, FOLLOW_UP_HELD, FOLLOW_UP_STOPS, FOLLOW_UP_STOP_WORDS, FOLLOW_UP_SUMMARY_BYTES, FOLLOW_UP_TRIES_MAX, FOLLOW_UP_UNABLE, TASK_ENDS, TASK_END_REFUSALS, TASK_END_ROUNDS, TASK_END_STOPS, checksSignature, conflictSignature, cutBytes, followAgainNow, followUpChecksOf, followUpDeliveryId, followUpOfJob, followUpPolicyOf, followUpTries, isFixable, judgeFollowUp, mayEndTask, taskEndOf, taskEndsOffered, validateFollowUp } from "../src/follow-up.mjs";
import { DIED, runOfTries } from "./helpers/run-tries.mjs";
import { parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";
import { followUpsOptedOut, parseProjects, projectsFingerprint, projectsVersionFor } from "../src/projects.mjs";

// Issue #1309 part 3 (REQ-FOLLOW-UPS): the rules of a follow-up, apart from everything that acts on them.

const AT = Date.UTC(2026, 11, 13, 12);
const HEAD = "a".repeat(40);
const TIP = "b".repeat(40);
const load = (entry, version = undefined) => parseTriggers(JSON.stringify({ version, triggers: [entry] }), "/t.json")[0];
const LABEL = { type: "label", any: ["pi:fix"] };
const RUN = { kind: "forgejo", flow: "fix", resume: true };
const entry = (run = {}, on = LABEL) => ({ on, run: { ...RUN, ...run } });

test("run.followUp: every field has its range and its default, and the loader keeps exactly what was said", () => {
	assert.equal(load(entry()).run.followUp, undefined, "a trigger that says nothing normalizes as it did");
	assert.deepEqual(load(entry({ followUp: {} })).run.followUp, { mode: "on", on: ["conflict", "checks"], maxTries: 3 });
	assert.deepEqual(load(entry({ maxCostUsd: "2.00", followUp: { mode: "shadow", on: ["checks"], maxTries: 1, maxCostUsd: "1.50", maxItemUsd: 6 } })).run.followUp, { mode: "shadow", on: ["checks"], maxTries: 1, maxCostUsd: "1.50", maxItemUsd: "6" });
	for (const [followUp, says] of [
		["on", /must be an object/], [[], /must be an object/], [{ mode: "yes" }, /mode must be off, shadow, on/], [{ tries: 2 }, /followUp\.tries is not a field/],
		[{ on: [] }, /on must list/], [{ on: ["checks", "checks"] }, /on must list/], [{ on: ["review"] }, /on must list/], [{ on: "checks" }, /on must list/],
		[{ maxTries: 0 }, /maxTries must be an integer from 1 to 5/], [{ maxTries: 6 }, /maxTries/], [{ maxTries: 2.5 }, /maxTries/],
		[{ maxCostUsd: "0" }, /maxCostUsd/], [{ maxCostUsd: "2.01" }, /at most run\.maxCostUsd/], [{ maxItemUsd: "-1" }, /maxItemUsd/],
	]) assert.throws(() => load(entry({ maxCostUsd: "2.00", followUp })), says, JSON.stringify(followUp));
	// Issue #1568: a task's rounds, 1 to 5. A loader of a release before it knows 3 at most, and refuses the whole file: 4 and 5 move its version.
	const versionOf = (maxTries) => triggersFileVersionFor({ triggers: [entry({ followUp: { maxTries } })] });
	assert.deepEqual([1, 2, 3, 4, 5].map((n) => [load(entry({ followUp: { maxTries: n } }), versionOf(n)).run.followUp.maxTries, versionOf(n)]), [[1, 1], [2, 1], [3, 1], [4, 24], [5, 24]]);
	assert.throws(() => load(entry({ followUp: { maxItemUsd: "6" } })), /maxItemUsd needs run\.followUp\.maxCostUsd or run\.maxCostUsd/, "a limit nothing could ever be judged against");
});

test("run.followUp is refused where a follow-up cannot be: no resume and no mode, a command, replicas, and every trigger that is no label", () => {
	const on = (run, when = LABEL) => () => load({ on: when, run: { kind: "forgejo", flow: "fix", ...run } });
	for (const resume of [{}, { resume: false }]) assert.throws(on({ ...resume, followUp: { maxTries: 2 } }), /run\.followUp\.mode is required without run\.resume: true/, "without a session nothing is on until the file says so");
	assert.throws(() => load({ on: LABEL, run: { kind: "forgejo", command: "deploy", followUp: {} } }), /needs a flow, not run\.command/);
	assert.throws(on({ replicas: 2, followUp: {} }), /not accepted beside run\.replicas/);
	assert.throws(on({ resume: true, followUp: {} }, { type: "comment", phrase: "@pi" }), /only on a label trigger/);
	assert.throws(on({ resume: true, followUp: {} }, { type: "pull_request", action: ["opened"] }), /only on a label trigger/);
	// An issue trigger fires on a close, and a closed issue gets no follow-up: the field would be a silent nothing there.
	for (const followUp of [{}, { mode: "on" }, { mode: "shadow" }, { mode: "off" }]) assert.throws(on({ resume: true, followUp }, { type: "issue", action: ["closed"] }), /run\.followUp is not accepted on an issue trigger: it fires when an issue closes, and a closed issue gets no follow-up/);
	assert.equal(load({ on: { type: "issue", action: ["closed"] }, run: RUN }).run.followUp, undefined, "one that says nothing loads as it did");
	assert.throws(() => load({ on: { type: "cron", id: "n", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/x", flow: "fix", task: "t", followUp: {} } }), /only on a label trigger/);
	assert.throws(() => load({ on: { type: "watch", id: "w", source: "s" }, run: { kind: "local", followUp: {} } }), /only on a label trigger/, "a watch rule hears it by name");
	assert.throws(() => load({ on: { type: "label", any: ["x"], id: "e", forge: "github" }, run: { kind: "local", folder: "/srv/x", worker: "w1", command: "c", followUp: {} } }), /needs a flow, not run\.command/, "a local command on a forge event");
});

test("without run.resume, follow-ups are new runs, only where the mode is written, and such a file moves its version (#1569)", () => {
	const SECRET = { resume: undefined, secrets: { NPM_TOKEN: "npm" }, maxCostUsd: "2" };
	const policy = (run) => followUpPolicyOf(load({ on: LABEL, run: { kind: "forgejo", flow: "fix", ...SECRET, ...run } }, 25), { acts: { forgejo: true } });
	assert.equal(policy({}), null, "one that says nothing has none, as before: no deployment pays for it after an upgrade");
	assert.deepEqual(policy({ followUp: { mode: "on" } }), { mode: "on", why: null, on: ["conflict", "checks"], fresh: true, maxTries: 3, cap: "2", capMicros: 2_000_000, maxItemMicros: null });
	assert.deepEqual(["shadow", "off"].map((mode) => [policy({ followUp: { mode } }).mode, policy({ followUp: { mode } }).fresh]), [["shadow", true], ["off", true]]);
	assert.equal("fresh" in policy({ secrets: undefined, resume: true }), false, "one that keeps its session is what it was");
	assert.throws(() => policy({ maxCostUsd: "none", followUp: { mode: "on" } }), /maxCostUsd is required beside/, "a number of its own, here too");
	const versionOf = (run) => triggersFileVersionFor({ triggers: [{ on: LABEL, run: { kind: "forgejo", flow: "fix", ...run } }] });
	assert.deepEqual([versionOf({ followUp: { mode: "on" } }), versionOf({ resume: false, followUp: { mode: "off" } }), versionOf({ resume: true, followUp: { mode: "on" } }), versionOf({})], [25, 25, 1, 1]);
});

test("a near miss of run.followUp is refused by name on every trigger: dropped, the paid default would stay on under a file that turns it off", () => {
	for (const key of ["followup", "followUps", "follow_up", "follow-up", "FollowUp", "FOLLOWUPS"]) {
		assert.throws(() => load(entry({ [key]: { mode: "off" } })), (error) => error.message.includes(`run.${key} is not a field: did you mean run.followUp?`), key);
	}
	assert.throws(() => load({ on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix", followup: {} } }), /did you mean run\.followUp/);
	assert.equal(triggersFileVersionFor({ triggers: [entry({ followUp: { mode: "off" } })] }), 1, "no file version: an older worker has no follow-ups to turn off");
});

test("follow-ups are on by default for a resuming label trigger and off for an issue trigger, off for a project that opts out whatever the trigger says, and only recorded where a forge was not measured", () => {
	const acts = { github: true, forgejo: true, gitlab: false };
	const policy = (run, options = {}, on = LABEL) => followUpPolicyOf(load({ on, run: { kind: "forgejo", flow: "fix", ...run } }), { acts, ...options });
	assert.deepEqual(policy({ resume: true, maxCostUsd: "2" }), { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, cap: "2", capMicros: 2_000_000, maxItemMicros: null });
	assert.equal(policy({}), null, "a trigger that does not resume has no session to go back to");
	assert.equal(policy({ resume: true }, {}, { type: "comment", phrase: "@pi" }), null);
	assert.equal(policy({ resume: true }, {}, { type: "issue", action: ["closed"] }), null, "its issue is closed by the time a pull request could go red");
	assert.equal(policy({ resume: true, followUp: { mode: "shadow" } }).mode, "shadow");
	assert.deepEqual([policy({ resume: true, followUp: { mode: "on" } }, { optedOut: true }).mode, policy({ resume: true, followUp: { mode: "on" } }, { optedOut: true }).why], ["off", "project"], "the project's no beats the trigger's yes");
	const gitlab = followUpPolicyOf(load({ on: LABEL, run: { kind: "gitlab", flow: "fix", resume: true, followUp: { mode: "on" } } }), { acts });
	assert.deepEqual([gitlab.mode, gitlab.why], ["shadow", "forge-not-measured"]);
	assert.equal(policy({ resume: true, maxCostUsd: "2", followUp: { maxCostUsd: "0.5" } }).cap, "0.5");
	assert.equal(followUpPolicyOf({ on: { type: "label" }, run: { kind: "forgejo", command: "x", resume: true } }, { acts }), null);
});

// Where each forge's lab keeps the answers a start stands on, by the read that needs them.
const LAB_FIELDS = [
	["who pushed the head", (c) => (/\/activit(y|ies)/.test(c.path) || (/\/events\?action=pushed/.test(c.path) && JSON.stringify(c.answer).includes('"commit_to"'))) && c.status === 200],
	["a failed check with its conclusion", (c) => c.status === 200 && (/\/(check-runs|status)\b/.test(c.path) ? /"(conclusion|status)": ?"failure"/ : /\/jobs\?/.test(c.path) ? /"failure_reason": ?"script_failure"/ : /^$/).test(JSON.stringify(c.answer))],
	["a failed check's link, and its own note or that it has none", (c) => /\/(check-runs|status|statuses)\b/.test(c.path) && JSON.stringify(c.answer).match(/"(details_url|target_url)"/) && JSON.stringify(c.answer).match(/"(summary|description)"/)],
	["the tip of a branch", (c) => /\/branches\//.test(c.path) && c.status === 200 && /^GET$/.test(c.method)],
	["a conflict", (c) => (/\/pulls\/\d+$/.test(c.path) && c.answer?.mergeable === false) || (/\/merge_requests\/\d+$/.test(c.path) && c.answer?.merge_status === "cannot_be_merged" && c.answer.has_conflicts === true)],
	["an issue author's permission", (c) => /\/permission$|\/members\/all\/\d+$/.test(c.path) && c.status === 200],
];
test("a forge starts follow-ups only when its own lab file holds an answer of every field a start stands on", () => {
	const missing = (kind) => {
		let lab;
		try { lab = JSON.parse(readFileSync(new URL(`./fixtures/work-lab/${kind}.json`, import.meta.url), "utf8")); } catch { return ["the lab file"]; }
		return LAB_FIELDS.filter(([, holds]) => !lab.calls.some((c) => holds(c))).map(([what]) => what);
	};
	for (const [kind, acts] of Object.entries(FOLLOW_UP_ACTS)) if (acts) assert.deepEqual(missing(kind), [], `${kind} acts, so its lab must have measured everything`);
	assert.deepEqual(FOLLOW_UP_ACTS, { github: true, forgejo: true, gitlab: true, azure: false }, "Azure DevOps (#1660) waits for its lab");
});

test("docs/follow-ups.md says where they act as the code has it, and its field table and defaults are the loader's", () => {
	const doc = readFileSync(new URL("../../docs/follow-ups.md", import.meta.url), "utf8");
	const names = { github: "GitHub", forgejo: "Forgejo", gitlab: "GitLab", azure: "Azure DevOps" };
	for (const [kind, acts] of Object.entries(FOLLOW_UP_ACTS)) {
		const row = new RegExp(`^\\| ${names[kind]} \\| (.*) \\|$`, "m").exec(doc);
		assert.ok(row, `a row for ${names[kind]}`);
		assert.equal(/^sent/.test(row[1]), acts, `${names[kind]}: ${row[1]}`);
		if (!acts) assert.match(row[1], /^recorded, not sent/);
	}
	for (const [word, whys] of [["held", FOLLOW_UP_HELD], ["unable", FOLLOW_UP_UNABLE]]) {
		const table = doc.slice(doc.indexOf(`| \`${word}\` |`)).split("\n\n")[0];
		assert.deepEqual([...table.matchAll(/^\| `([a-z-]+)` \|/gm)].map((m) => m[1]), [word, ...whys], `every word of ${word}, and no other`);
	}
	assert.ok(doc.includes(`An item gets ${FOLLOW_UPS_KEPT} follow-ups in all`));
	// When a person takes over: one list of words, the guide's and every page's.
	assert.deepEqual(Object.keys(FOLLOW_UP_STOP_WORDS), [...FOLLOW_UP_STOPS]);
	const stops = doc.slice(doc.indexOf("| Reason | What happened |")).split("\n\n")[0];
	assert.deepEqual([...stops.matchAll(/^\| \[`([a-z-]+)`\]/gm)].map((m) => m[1]), [...FOLLOW_UP_STOPS]);
	for (const [why, { lead, rest, came }] of Object.entries(FOLLOW_UP_STOP_WORDS)) {
		assert.ok(stops.split("\n").some((row) => row.startsWith(`| [\`${why}\`]`) && row.includes(`| **${lead(3)}**${rest}`)), why);
		assert.match(came, /^(?:after|at) /, "how it came to a person");
	}
	assert.equal(FOLLOW_UP_STOP_WORDS["follow-up-cap"].lead(1), "After 1 round");
	const fields = doc.slice(doc.indexOf("| Field | Meaning | When absent |"), doc.indexOf("It is accepted on label"));
	assert.deepEqual([...fields.matchAll(/^\| `([A-Za-z]+)` \|/gm)].map((m) => m[1]), ["mode", "on", "maxTries", "maxCostUsd", "maxItemUsd"]);
	const example = JSON.parse(/```json\n([^]*?)```/.exec(doc)[1]);
	assert.deepEqual(load(example).run.followUp, { mode: "on", on: ["conflict", "checks"], maxTries: 3, maxCostUsd: "1.00", maxItemUsd: "6.00" }, "the example loads as it reads");
	const fresh = JSON.parse(/```json\n([^]*?)```/.exec(doc.slice(doc.indexOf("### Without a session")))[1]);
	const said = followUpPolicyOf(load(fresh, 25), { acts: FOLLOW_UP_ACTS });
	assert.deepEqual([said.mode, said.fresh, Object.keys(fresh.run.secrets)], ["on", true, ["NPM_TOKEN"]], "and so does the one that holds a secret (#1569)");
});

test("a signature is the failed pairs and nothing else: their order, a repeat, the head, the link and the note do not move it; a name or a conclusion does", () => {
	const one = [{ name: "test", conclusion: "failure", summary: "Failing after 3s" }, { name: "lint", conclusion: "error" }];
	const sig = checksSignature(one);
	assert.match(sig, /^[0-9a-f]{64}$/);
	assert.equal(checksSignature([one[1], { ...one[0], summary: "Failing after 9s", url: "/runs/2" }, one[1]]), sig);
	assert.notEqual(checksSignature([one[0]]), sig);
	assert.notEqual(checksSignature([{ ...one[0], conclusion: "timed_out" }, one[1]]), sig);
	// A matrix that stops at its first failure cancels another few of the rest each time: still the one failure.
	const matrix = (...rest) => [{ name: "test (2)", conclusion: "failure" }, ...rest.map(([name, conclusion]) => ({ name, conclusion }))];
	const signatures = [matrix(), matrix(["test (1)", "cancelled"]), matrix(["test (1)", "cancelled"], ["test (3)", "cancelled"]), matrix(["test (3)", "cancelled"], ["deploy", "action_required"])].map(checksSignature);
	assert.equal(new Set(signatures).size, 1);
	assert.notEqual(checksSignature(matrix(["test (1)", "failure"])), signatures[0], "another one that failed is another failure");
	// Two pairs never read as one name that holds the other's words.
	assert.notEqual(checksSignature([{ name: "a", conclusion: "failure" }, { name: "b", conclusion: "failure" }]), checksSignature([{ name: 'a","failure"],["b', conclusion: "failure" }]));
	assert.notEqual(conflictSignature(TIP), conflictSignature(HEAD), "main moved on: another conflict");
	assert.notEqual(conflictSignature(TIP), checksSignature([{ name: TIP, conclusion: "failure" }]));
});

test("only a check that says the change is broken starts anything: cancelled, waiting for approval, stale or a warning alone does not", () => {
	for (const word of ["failure", "error", "timed_out", "startup_failure"]) assert.equal(isFixable([{ conclusion: word }]), true, word);
	for (const word of ["cancelled", "action_required", "stale", "warning", "unknown"]) assert.equal(isFixable([{ conclusion: word }]), false, word);
	assert.equal(isFixable([{ conclusion: "cancelled" }, { conclusion: "failure" }]), true);
	assert.equal(isFixable([]), false);
});

const record = (over = {}) => ({
	item: "forgejo:acme/web#12", type: "issue", itemState: "open", spentMicros: 1_000_000, spentEarlierMicros: 0,
	pr: { number: 40, state: "open", draft: false, ours: true, head: HEAD, movedAt: AT - 600_000 },
	checks: { state: "failed", passed: 3, failed: 1, pending: 0, fixable: true, signature: checksSignature([{ name: "test", conclusion: "failure" }]) },
	mergeable: "clean", baseTip: null, runs: [{ runId: "r1", cause: "start", endedAt: AT - 600_000, final: true, outcome: "completed" }], ...over,
	followUps: { made: { repo: "acme/web", flow: "fix", matched: { index: 0, type: "label" } }, pushed: { head: HEAD, at: AT - 600_000 }, sent: [], ...over.followUps },
});
const ON = { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, cap: "2", capMicros: 2_000_000, maxItemMicros: null };
const says = (r, policy = ON, options = {}) => { const v = judgeFollowUp(r, policy, { at: AT, ...options }); return v === null ? null : `${v.word}${v.why === null ? "" : ` ${v.why}`}`; };
const SIG = checksSignature([{ name: "test", conclusion: "failure" }]);
const sent = (n, over = {}) => ({ sig: `old-${n}`, cause: "checks", pr: 40, head: HEAD, try: n, jobId: `j${n}`, at: AT - 500_000, queued: true, ...over });

test("a red pull request of the job's own is sent back once, and nothing is said of one that is not", () => {
	assert.equal(says(record()), "send");
	const pr = record().pr;
	for (const [what, over] of [
		["a person's pull request, or a fork's", { pr: { ...pr, ours: false } }],
		["one whose owner is not known yet", { pr: { ...pr, ours: null } }],
		["a merged one", { pr: { ...pr, state: "merged" } }],
		["a closed one", { pr: { ...pr, state: "closed" } }],
		["none at all", { pr: null }],
		["a pull request that is the item itself, not an issue's", { type: "pull_request" }],
		["an issue that closed", { itemState: "closed" }],
		["checks that passed", { checks: { state: "passed", passed: 4, failed: 0, pending: 0 } }],
		["checks that could not be read", { checks: { state: "unreadable" } }],
		["a set with nothing a job can fix", { checks: { ...record().checks, fixable: false } }],
		["failed checks an older worker wrote, which name none", { checks: { state: "failed", passed: 1, failed: 1, pending: 0 } }],
		["a change no following trigger made", { followUps: { made: null } }],
	]) assert.equal(says(record(over)), null, what);
	assert.equal(says(record(), { ...ON, mode: "off" }), null);
	assert.equal(says(record(), null), null);
	assert.equal(says(record(), { ...ON, on: ["conflict"] }), null, "checks are not its cause");
	assert.equal(says(record({ pr: { ...pr, draft: true } })), "unable draft");
	assert.equal(says(record({ followUps: { pushed: null } })), "unable push-unread", "what the last run pushed is not known");
	const over = { state: "unreadable", passed: 0, failed: 0, pending: 0, tooMany: true };
	assert.equal(says(record({ checks: over })), "unable too-many-checks", "more checks than one read holds: nobody knows whether one failed");
	assert.equal(says(record({ checks: over }), { ...ON, on: ["conflict"] }), null);
});

test("never past another's push: the head must be the commit the last run left", () => {
	assert.equal(says(record({ pr: { ...record().pr, head: TIP } })), "stopped follow-up-head-taken");
	// It is asked before anything that could otherwise send: a new failure, rounds left, one a person asked for at that head.
	assert.equal(says(record({ pr: { ...record().pr, head: TIP }, followUps: { again: { pr: 40, head: TIP, at: AT } } })), "stopped follow-up-head-taken");
});

test("a set still running is waited for, two hours at most, and only a whole set is judged", () => {
	const running = (moved) => record({ checks: { ...record().checks, pending: 2 }, pr: { ...record().pr, movedAt: moved }, followUps: { pushed: { head: HEAD, at: moved } } });
	assert.equal(says(running(AT - 60_000)), "held checks-pending");
	assert.equal(says(running(AT - FOLLOW_UP_CHECKS_WAIT_MS + 1)), "held checks-pending");
	assert.equal(says(running(AT - FOLLOW_UP_CHECKS_WAIT_MS)), "send", "a check that never ends does not hold the others for ever");
});

test("never the same failures twice, whatever the head, the pull request or the order", () => {
	assert.equal(says(record({ followUps: { sent: [sent(1, { sig: SIG })] } })), "stopped follow-up-repeat");
	assert.equal(says(record({ followUps: { sent: [sent(1, { sig: SIG, pr: 39 })] } })), "stopped follow-up-repeat", "sent for an earlier pull request of the item");
	assert.equal(says(record({ followUps: { sent: [sent(1, { sig: SIG }), sent(2)] } })), "stopped follow-up-repeat", "an older one too");
	assert.equal(says(record({ followUps: { sent: [sent(1)] } })), "send", "another failure is another signature");
	const flying = judgeFollowUp(record({ followUps: { sent: [sent(1, { sig: "other" })] } }), ON, { at: AT, inFlight: true });
	assert.deepEqual([flying.word, flying.why, flying.sig, flying.try], ["held", "in-flight", "other", 1], "one that still runs is not a repeat yet, and is what is under way");
});

test("at most three rounds a task, all causes together, the runs of a review trigger counted, and neither an answer nor a new pull request buys one", () => {
	const review = (n, over = {}) => ({ runId: `v${n}`, cause: "start", reviewOf: 40, endedAt: AT - 400_000, outcome: "completed", final: true, ...over });
	const base = record().runs;
	assert.equal(says(record({ followUps: { sent: [sent(1), sent(2, { cause: "conflict" }), sent(3)] } })), "stopped follow-up-cap");
	assert.equal(says(record({ runs: [...base, review(1), review(2)], followUps: { sent: [sent(1)] } })), "stopped follow-up-cap", "two reviews and one follow-up");
	assert.equal(says(record({ runs: [...base, review(1), review(2, { outcome: "policy" })], followUps: { sent: [sent(1)] } })), "send", "a review run refused before it started used no try");
	for (const reason of ["login-sign-in-expired", "plan-credit-closed"]) {
		assert.equal(says(record({ runs: [...base, review(1), review(2, runOfTries([{ outcome: "failed", reason, budgetReserved: false }], { runId: "v2", cause: "start", at: AT - 400_000 }))], followUps: { sent: [sent(1)] } })), "send", `${reason}: a review that waited for its login and never began used no try`);
		assert.equal(says(record({ runs: [...base, review(1), review(2, runOfTries([DIED, { outcome: "failed", reason, budgetReserved: false }], { runId: "v2", cause: "start", at: AT - 400_000 }))], followUps: { sent: [sent(1)] } })), "stopped follow-up-cap", `${reason}, after a try of it ran`);
	}
	assert.equal(says(record({ runs: [...base, review(1, { reviewOf: 39 }), review(2, { reviewOf: 39 })], followUps: { sent: [sent(1)] } })), "send", "reviews of another pull request");
	assert.equal(says(record({ followUps: { sent: [sent(1)] } }), { ...ON, maxTries: 1 }), "stopped follow-up-cap");
	assert.equal(says(record({ followUps: { sent: [sent(1), sent(2), sent(3)] } }), { ...ON, maxTries: FOLLOW_UP_TRIES_MAX }), "send", "as many as its automation says, five at most");
	assert.equal(says(record({ followUps: { sent: [1, 2, 3, 4, 5].map((n) => sent(n)) } }), { ...ON, maxTries: FOLLOW_UP_TRIES_MAX }), "stopped follow-up-cap");
	// The agent closes its pull request and opens another from the same branch after each round.
	const replaced = record({ pr: { ...record().pr, number: 43 }, followUps: { sent: [sent(1), sent(2, { pr: 41 }), sent(3, { pr: 42 })] } });
	assert.equal(followUpTries(replaced), 3);
	assert.equal(says(replaced), "stopped follow-up-cap");
	// Issue #1568: what a person says on the way goes on with the same task, and gives it no new rounds.
	const after = (cause, over = {}) => ({ ...replaced, ...over, runs: [...base, { runId: "r2", cause, endedAt: AT - 100, final: true, outcome: "completed" }] });
	for (const cause of ["answer", "comment"]) assert.equal(followUpTries(after(cause)), 3, cause);
	// Until someone starts the task anew: the next pull request then has its own three, and this one's stay used.
	for (const cause of ["start", "drive"]) {
		assert.equal(followUpTries(after(cause)), 0, cause);
		assert.equal(says(after(cause)), "send");
	}
	assert.equal(followUpTries({ ...record({ followUps: { sent: [sent(1), sent(2)] } }), runs: after("start").runs }), 2, "on the same pull request a label starts no new count");
	// A follow-up's own run and a merge review are no one's asking.
	assert.equal(followUpTries({ ...replaced, runs: [...base, { runId: "j3", cause: "follow-up", endedAt: AT - 100 }, { runId: "m", cause: "review", endedAt: AT - 50 }] }), 3);
});

test("a follow-up that ended at pickup without a run uses no try and is no repeat, and still counts to the twenty", () => {
	const unrun = (n, over = {}) => sent(n, { unrun: true, ...over });
	assert.equal(followUpTries(record({ followUps: { sent: [unrun(1), unrun(2), sent(3)] } })), 1);
	assert.equal(says(record({ followUps: { sent: [unrun(1, { sig: SIG })] } })), "send");
	assert.equal(followUpTries(record({ followUps: { sent: [unrun(1, { passed: true })] } })), 1, "one whose container started did run");
	assert.equal(followUpTries(record({ followUps: { sent: [sent(1, { passed: true, fault: true }), sent(2)] } })), 1, "one that a fault stopped goes again, and is counted when it does (#1580)");
	assert.equal(says(record({ followUps: { sent: [unrun(1, { sig: SIG, passed: true })] } })), "stopped follow-up-repeat");
	assert.equal(says(record({ followUps: { sent: Array.from({ length: FOLLOW_UPS_KEPT - 1 }, (_, i) => unrun(i)) } })), "send");
	assert.equal(says(record({ followUps: { sent: Array.from({ length: FOLLOW_UPS_KEPT }, (_, i) => unrun(i)) } })), "stopped follow-up-cap", "so a failure gone by each pickup and back after it ends there");
});

test("maxItemUsd counts what the item cost and the next job's whole cap, and stops a round a person asks for too", () => {
	const policy = { ...ON, maxItemMicros: 3_000_000 };
	assert.equal(says(record({ spentMicros: 1_000_000 }), policy), "send", "1 spent and 2 more is 3");
	assert.equal(says(record({ spentMicros: 1_000_001 }), policy), "stopped follow-up-item-spend");
	assert.equal(says(record({ spentMicros: 1_000_001, followUps: { again: { pr: 40, head: HEAD, at: AT } } }), policy), "stopped follow-up-item-spend");
	assert.equal(says(record({ spentMicros: 0 }), { ...policy, capMicros: null }), "stopped follow-up-item-spend", "a job with no cap could pass any limit");
	// A job in line carries the cap it was queued with: the larger of that and the trigger's is what it may cost.
	assert.equal(says(record({ spentMicros: 1_500_000 }), { ...policy, capMicros: 500_000 }, { jobCapMicros: 2_000_000 }), "stopped follow-up-item-spend");
	assert.equal(says(record({ spentMicros: 1_500_000 }), policy, { jobCapMicros: 500_000 }), "stopped follow-up-item-spend");
	assert.equal(says(record({ spentMicros: 1_000_000 }), policy, { jobCapMicros: 2_000_000 }), "send");
	assert.equal(says(record({ spentMicros: 0 }), policy, { jobCapMicros: null }), "stopped follow-up-item-spend");
	assert.equal(says(record({ spentMicros: 99_000_000 }), ON, { jobCapMicros: null }), "send", "no limit, nothing to pass");
});

test("a stop holds until a run someone asked for ended after it, though the checks fail another way by then", () => {
	const stopped = (over = {}) => record({ ...over, followUps: { sent: [sent(1)], stopped: { why: "follow-up-repeat", pr: 40, at: AT - 60_000 } } });
	assert.equal(says(stopped()), "stopped follow-up-repeat");
	assert.equal(says(stopped({ runs: [{ runId: "c", cause: "comment", endedAt: AT - 30_000, final: true }] })), "send");
	assert.equal(says(stopped({ runs: [{ runId: "c", cause: "comment", endedAt: AT - 30_000, final: true, outcome: "policy" }] })), "stopped follow-up-repeat", "one a limit refused did no work: it hands nothing back");
	assert.equal(says(stopped({ runs: [{ runId: "c", cause: "comment", endedAt: AT - 30_000, final: true, outcome: "failed", reason: "login-sign-in-expired", ran: false }] })), "stopped follow-up-repeat", "nor one whose login nobody signed in again");
	assert.equal(says(stopped({ runs: [{ runId: "v", cause: "start", reviewOf: 40, endedAt: AT - 30_000, final: true, outcome: "completed" }] })), "send", "a review asked for a run");
	assert.equal(says(stopped({ runs: [{ runId: "j1", cause: "follow-up", endedAt: AT - 30_000, final: true }] })), "stopped follow-up-repeat", "its own follow-up asks nothing");
	assert.equal(says(record({ followUps: { off: { at: AT } } })), "stopped person");
	assert.equal(says(record({ followUps: { off: { at: AT }, again: { pr: 40, head: HEAD, at: AT } } })), "stopped person", "Stop following beats a round someone asked for");
});

test("a round a person asks for goes past the rounds and a repeated failure, for that pull request at that head and no other", () => {
	const used = [sent(1, { sig: SIG }), sent(2), sent(3)];
	const again = { pr: 40, head: HEAD, at: AT };
	const verdict = judgeFollowUp(record({ followUps: { sent: used, stopped: { why: "follow-up-cap", pr: 40, at: AT - 1 }, again } }), ON, { at: AT });
	assert.deepEqual([verdict.word, verdict.again, verdict.try, verdict.of], ["send", true, 4, 3]);
	assert.equal(says(record({ followUps: { sent: used, again: { ...again, head: TIP } } })), "stopped follow-up-repeat");
	assert.equal(says(record({ followUps: { sent: used, again: { ...again, pr: 41 } } })), "stopped follow-up-repeat");
});

test("how a task ends is asked once, where its rounds ended, and offers what can still be done", () => {
	const used = [sent(1, { sig: SIG }), sent(2), sent(3)];
	const at = (state, over = {}, choice = null) => mayEndTask(record({ ...over, followUps: { sent: used, state, ...over.followUps } }), choice);
	const stopped = (why) => ({ word: "stopped", why });
	const cap = stopped("follow-up-cap");
	for (const why of TASK_END_STOPS) assert.deepEqual(at(stopped(why)), { ok: true }, why);
	const again = { pr: 40, head: HEAD, at: AT };
	for (const [what, got, why] of [
		["someone else pushed", at(stopped("follow-up-head-taken")), "follow-up-head-taken"],
		["nothing stopped", at({ word: "held", why: "in-flight" }), "not-stopped"],
		["a round asked for before this release", at(cap, { followUps: { again } }), "asked"],
		["its last round asked for", at(cap, { followUps: { again, end: { choice: "last", pr: 40, head: HEAD, at: AT } } }), "asked"],
		["Stop following", at(stopped("person"), { followUps: { off: { at: 1 } } }), "person"],
		["it closed", at(cap, { pr: { ...record().pr, state: "merged" } }), "not-open"],
	]) assert.deepEqual(got, { ok: false, why }, what);
	// What each stop leaves: no round past the task's limit or the twenty, no merge of what does not merge, and a close always.
	const twenty = { followUps: { sent: Array.from({ length: FOLLOW_UPS_KEPT }, (_, i) => sent(i, { unrun: true })) } };
	for (const [what, over, why, no] of [
		["the task's limit", {}, "follow-up-item-spend", Object.fromEntries(TASK_END_ROUNDS.map((c) => [c, "follow-up-item-spend"]))],
		["the twenty", twenty, "follow-up-cap", Object.fromEntries(TASK_END_ROUNDS.map((c) => [c, "item-limit"]))],
		["a conflict", { mergeable: "conflict" }, "follow-up-cap", { merge: "conflict" }],
		["three rounds", {}, "follow-up-cap", {}],
	]) for (const choice of TASK_ENDS) assert.deepEqual(at(stopped(why), over, choice), no[choice] === undefined ? { ok: true } : { ok: false, why: no[choice] }, `${what}: ${choice}`);
	// Once: after it nothing goes back, whatever fails, and only what ends it on the forge is left to say.
	const ended = (end, over = {}) => ({ ...over, followUps: { state: stopped("ended"), end: { pr: 40, head: HEAD, at: AT - 5, ...end } } });
	for (const choice of TASK_END_ROUNDS) {
		const over = ended({ choice, jobId: "j4" });
		assert.equal(says(record({ ...over, followUps: { ...over.followUps, sent: [sent(1)] } })), "stopped ended", choice);
		assert.deepEqual(["last", "smaller", "own", null].map((c) => at(stopped("ended"), over, c).why), ["ended", "ended", "ended", "ended"]);
		assert.deepEqual(["merge", "close"].map((c) => at(stopped("ended"), over, c).ok), [true, true], "what its last round left is theirs to merge or to close");
	}
	assert.deepEqual(TASK_ENDS.map((c) => at(stopped("ended"), ended({ choice: "merge", done: AT }), c).ok), [false, false, false, false, false]);
	assert.deepEqual(TASK_ENDS.map((c) => at(stopped("ended"), ended({ choice: "close", refused: 403 }), c).ok), [false, false, false, true, true], "one the forge refused may be asked again");
	// Until someone starts the task anew on another pull request: that is another task's work.
	const other = record({ pr: { ...record().pr, number: 43 }, runs: [...record().runs, { runId: "r9", cause: "start", endedAt: AT - 1, final: true, outcome: "completed" }], ...{ followUps: { end: { choice: "merge", pr: 40, head: HEAD, at: AT - 5 } } } });
	assert.equal(taskEndOf(other), null);
	assert.equal(says(other), "send");
	assert.match(TASK_END_REFUSALS["item-limit"], new RegExp(`\\b${FOLLOW_UPS_KEPT}\\b`));
	assert.deepEqual(Object.keys(TASK_END_REFUSALS).sort(), ["asked", "conflict", "ended", "follow-up-head-taken", "follow-up-item-spend", "item-limit", "not-open", "not-stopped", "person"], "a sentence for each word it answers");
	assert.deepEqual(TASK_END_STOPS.map((why) => taskEndsOffered({ why }).suggested), ["last", "smaller", null], "each round found something else, the last one found the same, none may be paid for");
});

test("an item never forgets what it was sent: past the entries its record keeps nothing goes, a person's ask included", () => {
	const many = Array.from({ length: FOLLOW_UPS_KEPT }, (_, i) => sent(i + 1, { pr: 1, at: 0 }));
	assert.equal(says(record({ followUps: { sent: many } })), "stopped follow-up-cap");
	assert.equal(says(record({ followUps: { sent: many, again: { pr: 40, head: HEAD, at: AT } } })), "stopped follow-up-cap");
	assert.equal(says(record({ spentEarlierMicros: 5 })), "stopped follow-up-cap", "runs already dropped from its list may have used tries");
});

test("shadow says what would go and what a person would get, by the same rules, and counts each failure once", () => {
	const shadow = { ...ON, mode: "shadow", why: "forge-not-measured" };
	assert.equal(says(record(), shadow), "would forge-not-measured");
	const seen = { sig: SIG, pr: 40, head: HEAD, try: 1, at: AT - 1 };
	assert.equal(says(record({ followUps: { shadow: [seen] } }), shadow), "would forge-not-measured", "the same failure at the same head is what it would send, not a repeat");
	assert.equal(says(record({ pr: { ...record().pr, head: TIP }, followUps: { pushed: { head: TIP, at: AT - 1 }, shadow: [seen] } }), shadow), "would-stop follow-up-repeat");
	const other = (n) => ({ ...seen, sig: `s${n}`, try: n });
	assert.equal(says(record({ followUps: { shadow: [other(1), other(2), other(3)] } }), shadow), "would-stop follow-up-cap");
	assert.equal(says(record({ followUps: { shadow: [other(1), other(2), other(3)] } })), "send", "what shadow would have sent uses no try once it is on");
});

test("a conflict is looked for before the checks, and needs the commit it does not merge into", () => {
	const conflict = record({ mergeable: "conflict", baseTip: TIP });
	assert.deepEqual([judgeFollowUp(conflict, ON, { at: AT }).cause, judgeFollowUp(conflict, ON, { at: AT }).sig], ["conflict", conflictSignature(TIP)]);
	assert.equal(judgeFollowUp(conflict, { ...ON, on: ["checks"] }, { at: AT }).cause, "checks");
	assert.equal(judgeFollowUp(record({ mergeable: "conflict", baseTip: null, checks: null }), ON, { at: AT }), null);
	assert.equal(says({ ...conflict, followUps: { ...conflict.followUps, sent: [sent(1, { cause: "conflict", sig: conflictSignature(TIP) })] } }), "stopped follow-up-repeat", "its job could not resolve it: the failed checks are not tried in its place");
});

test("a job's followUp is rebuilt from closed fields and bounded: nothing else rides along", () => {
	const good = { cause: "checks", try: 1, of: 3, pullRequest: 40, head: HEAD, checks: [{ name: "test", conclusion: "failure", url: "u", summary: "s", extra: "x" }], extra: "x" };
	assert.deepEqual(followUpOfJob(good), { cause: "checks", try: 1, of: 3, pullRequest: 40, head: HEAD, checks: [{ name: "test", conclusion: "failure", url: "u", summary: "s" }] });
	const conflict = { cause: "conflict", try: 4, of: 3, pullRequest: 40, head: HEAD, base: TIP, checks: [] };
	assert.deepEqual(followUpOfJob(conflict), conflict);
	for (const bad of [null, [], {}, { ...good, cause: "review" }, { ...good, try: 0 }, { ...good, of: 6 }, { ...good, end: "merge" }, { ...good, end: null }, { ...good, head: "main" }, { ...good, checks: [] }, { ...good, base: TIP }, { ...good, pullRequest: undefined }, { ...good, pullRequest: "40" }, { ...good, pullRequest: 0 }, { ...conflict, base: undefined }]) assert.equal(followUpOfJob(bad), null, JSON.stringify(bad));
	for (const end of TASK_END_ROUNDS) assert.deepEqual([followUpOfJob({ ...conflict, end }).end, followUpOfJob({ ...good, end }).end], [end, end], "how a person ended the task, where the round is its last");
	const mixed = [...Array.from({ length: 25 }, (_, i) => ({ name: `c${i}`, conclusion: "cancelled" })), { name: "test", conclusion: "failure" }];
	assert.deepEqual([followUpChecksOf(mixed)[0].name, followUpChecksOf(mixed).length], ["test", 20], "the one that broke is told first, never cut behind the cancelled ones");
	const many = followUpChecksOf(Array.from({ length: 40 }, (_, i) => ({ name: `n${i}`.repeat(200), conclusion: "<b>", summary: "é".repeat(5_000) })));
	assert.equal(many.length, 20);
	assert.equal(many[0].name.length, 200);
	assert.equal(many[0].conclusion, "unknown", "a conclusion that is no word of the shape is not passed on");
	assert.ok(Buffer.byteLength(many[0].summary) <= FOLLOW_UP_SUMMARY_BYTES);
	assert.equal(cutBytes("aé", 2), "a", "cut between characters, never inside one");
	assert.equal(followUpDeliveryId("i#1", 4, 1), followUpDeliveryId("i#1", 4, 1));
	assert.equal(new Set([followUpDeliveryId("i#1", 4, 1), followUpDeliveryId("i#1", 4, 2), followUpDeliveryId("i#1", 5, 1), followUpDeliveryId("i#2", 4, 1)]).size, 4);
	assert.deepEqual(FOLLOW_UP_STOPS, ["follow-up-cap", "follow-up-repeat", "follow-up-item-spend", "follow-up-head-taken"], "the four reasons of issue #1309");
});

test("a project opts out with followUps: false, read without case, in a file that says it needs version 3", () => {
	const file = (project, version = 3) => JSON.stringify({ version, projects: [{ id: "web", members: ["forgejo:Acme/Web"], ...project }] });
	const opted = parseProjects(file({ followUps: false }), "/p.json");
	assert.deepEqual(opted, [{ id: "web", name: null, members: ["forgejo:Acme/Web"], followUps: false }]);
	assert.equal(followUpsOptedOut({ kind: "forgejo", repo: "acme/web" }, opted), true, "spelled another way than the member");
	assert.equal(followUpsOptedOut({ kind: "github", repo: "acme/web" }, opted), false, "another forge's repository of that name");
	assert.equal(followUpsOptedOut({ kind: "forgejo", repo: "acme/api" }, opted), false);
	assert.equal(followUpsOptedOut({ kind: "forgejo", repo: "acme/web" }, []), false);
	assert.deepEqual(parseProjects(file({ followUps: true }), "/p.json"), [{ id: "web", name: null, members: ["forgejo:Acme/Web"] }], "on is the default, so it is not kept");
	assert.throws(() => parseProjects(file({ followUps: "false" }), "/p.json"), /followUps must be true or false/);
	for (const key of ["followups", "follow_ups", "followUp"]) assert.throws(() => parseProjects(file({ [key]: false }), "/p.json"), /did you mean "followUps"/, key);
	assert.throws(() => parseProjects(file({ followUps: false }, 2), "/p.json"), /followUps needs "version": 3/, "an older console would read such a file and drop the field");
	assert.equal(projectsVersionFor([{ id: "web", members: [], followUps: false }]), 3);
	assert.equal(projectsVersionFor([{ id: "web", members: [] }]), 1, "every other file keeps its version");
	const without = parseProjects(JSON.stringify({ version: 1, projects: [{ id: "web", members: ["forgejo:Acme/Web"] }] }), "/p.json");
	assert.notEqual(projectsFingerprint(opted), projectsFingerprint(without), "two hosts that disagree on it are told apart");
});

test("what stands once an item is followed again, over every combination of what its record can say: the next look's own answer, the next failure's where nothing is wrong, and for nothing always a reason", () => {
	const SIG = "c".repeat(64);
	const sentOf = (n, sig) => Array.from({ length: n }, (_, i) => ({ sig: i === 0 && sig ? SIG : `${i}`.padStart(64, "0").replace(/^0/, "d"), cause: "checks", pr: 40, try: i + 1, jobId: `j${i}`, at: AT - 1_000, passed: true, queued: true }));
	const CHECKS = {
		failed: { state: "failed", failed: 1, pending: 0, fixable: true, signature: SIG }, running: { state: "failed", failed: 1, pending: 1, fixable: true, signature: SIG },
		passed: { state: "passed", failed: 0, pending: 0 }, unfixable: { state: "failed", failed: 1, pending: 0, fixable: false, signature: SIG }, many: { state: "unreadable", tooMany: true }, unread: { state: "unreadable", failed: 0, pending: 0 }, unnamed: { state: "failed", failed: 1, pending: 0 }, never: null,
	};
	const DIMS = {
		type: ["issue", "pull_request"], itemState: ["open", "closed"], pr: ["open", "draft", "merged", "closed", "theirs", "whose"], pushed: [HEAD, "e".repeat(40), null], checks: Object.keys(CHECKS), conflict: ["clean", "conflict", "unknown", "baseless"],
		sent: [0, 1, 3], seen: [false, true], stopped: [null, "holds", "over"], spent: [0, 5_000_000], tries: [1, 3], on: [["checks"], ["conflict"], ["conflict", "checks"]],
	};
	const each = (dims, pick = {}) => { const [[key, values], ...rest] = Object.entries(dims); return values.flatMap((value) => (rest.length === 0 ? [{ ...pick, [key]: value }] : each(Object.fromEntries(rest), { ...pick, [key]: value }))); };
	const NEW = { checks: { mergeable: "clean", checks: { state: "failed", failed: 1, pending: 0, fixable: true, signature: "f".repeat(64) } }, conflict: { mergeable: "conflict", baseTip: "f".repeat(40) } };
	const met = { word: new Set(), why: new Set(), stop: new Set() };
	for (const c of each(DIMS)) {
		if (c.seen && c.sent === 0) continue;
		const record = {
			type: c.type, itemState: c.itemState, spentMicros: c.spent, spentEarlierMicros: 0, checks: CHECKS[c.checks], mergeable: c.conflict === "baseless" ? "conflict" : c.conflict, baseTip: c.conflict === "conflict" ? TIP : null, lookedAt: AT - 1,
			pr: { number: 40, head: HEAD, state: ["merged", "closed"].includes(c.pr) ? c.pr : "open", draft: c.pr === "draft", ours: c.pr === "whose" ? null : c.pr !== "theirs" },
			runs: c.stopped === "over" ? [{ runId: "r", cause: "comment", outcome: "completed", endedAt: AT - 10 }] : [],
			followUps: { made: { runId: "r", repo: "o/r", flow: "fix" }, pushed: c.pushed === null ? null : { head: c.pushed, at: AT - 1_000 }, sent: sentOf(c.sent, c.seen), off: { at: AT }, state: null, stopped: c.stopped === null ? null : { why: "follow-up-cap", pr: 40, at: AT - 100 } },
		};
		const policy = { mode: "on", why: null, on: c.on, maxTries: c.tries, capMicros: 2_000_000, maxItemMicros: 6_000_000 };
		const got = followAgainNow(record, policy, AT, { last: { state: "gone" } });
		met.word.add(got.word);
		const after = { ...record, followUps: { ...record.followUps, off: null } };
		const verdict = judgeFollowUp(after, policy, { at: AT });
		const ended = verdict?.why === "checks-pending" ? judgeFollowUp({ ...after, checks: CHECKS.failed }, policy, { at: AT }) : null;
		const next = verdict === null ? judgeFollowUp({ ...after, ...NEW[c.on[0]] }, policy, { at: AT }) : null;
		// What no look could tell is never called nothing wrong: which of the causes its automation goes back for is not known.
		const unread = [...(c.on.includes("checks") && ["unread", "unnamed", "never"].includes(c.checks) ? ["checks"] : []), ...(c.on.includes("conflict") && c.conflict === "unknown" ? ["conflict"] : []), ...(c.on.includes("conflict") && c.conflict === "baseless" ? ["base"] : [])];
		// Whose the pull request is comes before all that is said of it; an item that is no issue has none whoever opened it.
		if (c.pr === "whose" && c.type === "issue") { assert.deepEqual(got, { word: "unread", unread: ["owner"] }, JSON.stringify(c)); continue; }
		const word = verdict?.word === "send" ? "sends" : ended?.word === "send" ? "sends-after-checks" : next?.word === "send" ? (unread.length > 0 ? "unread" : "next") : "nothing";
		assert.equal(got.word, word, JSON.stringify(c));
		if (word === "unread") assert.deepEqual(got.unread, unread, JSON.stringify(c));
		if (word !== "nothing") continue;
		const holds = ended ?? next ?? verdict;
		assert.ok((got.why === null) !== (got.stop === null), `one reason, never none: ${JSON.stringify(c)}`);
		if (got.why !== null) { assert.ok([...FOLLOW_AGAIN_NONE, ...FOLLOW_UP_UNABLE].includes(got.why), got.why); met.why.add(got.why); continue; }
		met.stop.add(`${got.stop.why}${got.held ? " held" : ""}`);
		// Whose the commit on its branch is no look wrote down here, so the stop that is written down is what is said.
		assert.deepEqual([got.stop.why, got.held], [holds.why === "follow-up-head-taken" ? "follow-up-cap" : holds.why, c.stopped === "holds"], JSON.stringify(c));
	}
	assert.deepEqual([...met.word].sort(), ["next", "nothing", "sends", "sends-after-checks", "unread"]);
	assert.deepEqual([...met.why].sort(), [...FOLLOW_AGAIN_NONE, "draft", "push-unread", "too-many-checks"].sort());
	assert.deepEqual([...met.stop].sort(), ["follow-up-cap", "follow-up-cap held", "follow-up-item-spend", "follow-up-repeat"]);
});

test("what stands first is the follow-up under way, then what was not read: another automation's is said as that, one its record says ended is never asked of a queue, and a claim no queue took goes", () => {
	const SIG = "c".repeat(64);
	const entry = (over = {}) => ({ sig: SIG, cause: "checks", pr: 40, try: 1, jobId: "j", at: AT - 1_000, queued: true, ...over });
	const of = (over = {}, followUps = {}) => ({ type: "issue", itemState: "open", spentMicros: 0, spentEarlierMicros: 0, checks: { state: "failed", failed: 1, pending: 0, fixable: true, signature: SIG }, mergeable: "clean", lookedAt: AT, runs: [], pr: { number: 40, head: HEAD, state: "open", draft: false, ours: true }, ...over, followUps: { made: { runId: "r", repo: "o/r", flow: "fix" }, pushed: { head: HEAD, at: AT - 5_000 }, sent: [entry()], off: { at: AT }, state: null, stopped: null, ...followUps } });
	const on = { mode: "on", why: null, on: ["conflict", "checks"], maxTries: 3, capMicros: 2_000_000, maxItemMicros: null };
	const says = (record, policy, last) => followAgainNow(record, policy, AT, { last }).word;
	const said = new Set();
	const is = (word, ...args) => { assert.equal(says(...args), word); said.add(word); };
	for (const [record, policy] of [[of(), on], [of({ itemState: "closed" }), on], [of(), null], [of(), { ...on, mode: "off" }], [of({ lookedAt: AT - 9_000 }), on]]) {
		is("running", record, policy, { state: "running", other: true });
		is("waiting", record, policy, { state: "waiting", other: false });
		is("other-waiting", record, policy, { state: "waiting", other: true });
		for (const last of [null, undefined, { state: null }]) is("jobs-unread", record, policy, last);
		// Its record says that it ended: no queue is needed to know.
		for (const over of [{ followUps: { ...record.followUps, sent: [entry({ unrun: true })] } }, { runs: [{ runId: "j", final: true, endedAt: AT - 4_000 }] }]) assert.notEqual(says({ ...record, ...over }, policy, { state: "waiting" }), "waiting");
	}
	for (const policy of [null, { ...on, mode: "off" }, { ...on, mode: "shadow" }]) is("off", of(), policy, { state: "gone" });
	// A run ended since the last look, or no look ever came, or the last one's end is not on the record yet.
	for (const [record, state] of [[of({ lookedAt: AT - 6_000 }), "gone"], [of({ lookedAt: null }), "gone"], [of({ runs: [{ runId: "x", endedAt: AT + 1 }] }), "gone"], [of(), "done"]]) is("not-looked-at", record, on, { state });
	assert.deepEqual(followAgainNow(of(), on, AT, { last: { state: "gone" } }).stop.why, "follow-up-repeat", "one that was sent and is gone was sent all the same");
	is("sends", of({}, { sent: [entry({ queued: false })] }), on, { state: "gone" });
	// Past what one item gets, whatever its tries say.
	const most = followAgainNow(of({}, { sent: Array.from({ length: FOLLOW_UPS_KEPT }, (_, i) => entry({ sig: `${i}`, jobId: `j${i}`, unrun: true })) }), on, AT, { last: { state: "gone" } });
	assert.deepEqual([most.word, most.stop.why, most.held], ["nothing", "follow-up-cap", false]);
	const passed = { state: "passed", failed: 0, pending: 0 };
	is("next", of({ checks: passed }, { sent: [] }), on, undefined);
	// A look that could not read the pull request itself leaves what an earlier one saw on the record, and none of it is so by now.
	for (const over of [{ checks: passed }, {}, { itemState: "closed" }]) assert.deepEqual(followAgainNow(of({ unreadable: true, ...over }, { sent: [] }), on, AT), { word: "unread", unread: ["pull-request"] });
	is("unread", of({ checks: null }, { sent: [] }), on, undefined);
	is("sends-after-checks", of({ checks: { state: "failed", failed: 1, pending: 2, fixable: true, signature: SIG }, pr: { number: 40, head: HEAD, state: "open", draft: false, ours: true, movedAt: AT } }, { sent: [] }), on, undefined);
	is("nothing", of({ itemState: "closed" }, { sent: [] }), on, undefined);
	assert.deepEqual([...said].sort(), [...FOLLOW_AGAIN_NOW].sort());
});
