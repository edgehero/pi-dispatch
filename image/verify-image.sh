#!/usr/bin/env sh
# Verify a job image against INT-CONTAINER-RUNTIME-CONTRACT's conformance checklist.
#
#   ./image/verify-image.sh my-python:1.2.0
#
# Runs ON THE HOST THAT HOLDS THE IMAGE, which is the only place it can run: jobs launch with
# --pull=never, so the images pi-dispatch can actually run are exactly the ones you built or pulled onto
# the worker's own machine. A CI runner elsewhere has no access to those, which is why this is a script and
# not a workflow input -- the checks have to happen where the image is.
#
# These are the CORE assertions: what ANY image must satisfy to be nameable in a trigger's `run.image`
# (INT-TRIGGERS-FILE-CONTRACT). The pi-upgrade-check workflow calls this same script against the image this
# repo builds, and then adds RUNNER assertions on top -- those pin properties of the runner THIS repo ships
# (its exact refusal strings, a path under /app) and are deliberately not part of the portable checklist.
#
# Every check below covers a failure that is SILENT or LATE. That is the whole reason the list exists: an
# image missing its guardrails, or carrying a stale pi, does not crash -- it produces jobs that look fine.
#
# Exits 0 when every check passes, 1 on the first failure. See docs/job-image.md.

set -eu

IMAGE_REF="${1:-}"
if [ -z "$IMAGE_REF" ]; then
	echo "usage: $0 <image-ref>" >&2
	echo "  e.g. $0 my-python:1.2.0" >&2
	exit 2
fi

fail() {
	echo "FAIL: $1" >&2
	exit 1
}
ok() { echo "  ok   $1"; }

echo "Verifying $IMAGE_REF against the job-image conformance checklist (docs/job-image.md)"
echo

# The image must be present locally -- the same thing the worker's pre-spend preflight checks, and for the
# same reason: with --pull=never nothing is ever fetched at job time, so an image that is not here cannot
# run. Checking it first turns "some docker error" into one clear sentence.
docker image inspect --format='{{.Id}}' "$IMAGE_REF" >/dev/null 2>&1 \
	|| fail "$IMAGE_REF is not present on this host. Build or pull it first -- jobs run with --pull=never and the worker never fetches one."
ok "image is present on this host"

# --entrypoint is required throughout: ENTRYPOINT is the runner and ignores CMD, so `docker run img pi ...`
# would silently run the runner instead of pi and the assertion would test nothing.
docker run --rm --entrypoint pi "$IMAGE_REF" -p --help >/dev/null 2>&1 \
	|| fail "pi is not on PATH, or -p is no longer a flag. The image must carry the pinned pi (CONST-PI-VERSION-PINNED); a stale or absent pi makes jobs no-ops that still report success."
ok "pi is present and -p is still a flag"

# bash, because `pi-dispatch sandbox` re-opens a finished run with `--entrypoint bash`
# (REQ-RESURRECTABLE-SANDBOX). An image without it fails that at exit 127 -- long after the run it is
# meant to let you inspect, and with an error naming a flag rather than a missing shell. It is also what
# reads TMOUT, which is the only thing that closes a forgotten sandbox.
docker run --rm --entrypoint bash "$IMAGE_REF" -c 'exit 0' >/dev/null 2>&1 \
	|| fail "bash is not present. \`pi-dispatch sandbox\` re-opens a run with --entrypoint bash and would fail at exit 127, and TMOUT (the sandbox idle logout) is a bash feature."
ok "bash is present (an operator can re-open a finished run)"

# The forge CLIs the job envelopes instruct the agent to use. Each is only meaningful for jobs on its own
# forge, but a MISSING one fails the same silent way: the agent follows an envelope naming a command that
# is not there, reports what went wrong in prose, and exits 0.
#
# The forge => CLI mapping is spelled out here because the next block checks the image's own
# `dev.pi-dispatch.forges` label against it. That label is what the worker's pre-spend preflight trusts to
# refuse a job this image cannot serve, so it has to be checked against reality rather than believed.
forge_cli() {
	case "$1" in
		github) echo gh ;;
		gitlab) echo glab ;;
		forgejo) echo tea ;;
		azure) echo az ;;
		*) echo "" ;;
	esac
}

for cli in gh glab tea; do
	docker run --rm --entrypoint "$cli" "$IMAGE_REF" --version >/dev/null 2>&1 \
		|| fail "$cli is not on PATH. A ${cli}-driven job envelope cannot publish its work, and the failure looks like a completed run."
	ok "$cli is present"
done

# THE LABEL MUST NOT LIE. The worker refuses a job pre-spend when this list excludes its forge, and admits
# it when the list includes it -- so a label naming a forge whose CLI is absent converts a loud pre-spend
# refusal into a paid container that fails at step 3. Declaring nothing is allowed (it means "no claim",
# and the preflight then admits everything); declaring something false is not.
declared=$(docker image inspect --format '{{index .Config.Labels "dev.pi-dispatch.forges"}}' "$IMAGE_REF" 2>/dev/null)
if [ -z "$declared" ] || [ "$declared" = "<no value>" ]; then
	ok "no dev.pi-dispatch.forges label -- the image makes no claim, and the preflight admits every forge"
else
	for forge in $(echo "$declared" | tr ',' ' '); do
		cli=$(forge_cli "$forge")
		[ -n "$cli" ] || fail "dev.pi-dispatch.forges names an unknown forge '$forge'"
		docker run --rm --entrypoint "$cli" "$IMAGE_REF" --version >/dev/null 2>&1 \
			|| fail "the image declares it serves '$forge' but $cli is not on PATH -- the label would turn a pre-spend refusal into a paid container that fails at step 3"
	done
	ok "dev.pi-dispatch.forges ($declared) matches the CLIs actually installed"
fi

# Issue #683: the binaries the image says may need the network, at their real paths, for a venue whose egress policy
# names executables (issue #684 generates it). Each entry must be an absolute path to a regular file that is its own
# realpath: such a policy matches the executable the kernel ran, so a symlink or a moved binary would match nothing and
# the job would lose the network with no word why. Absent is no claim, and a venue that needs the list refuses it.
net_binaries=$(docker image inspect --format '{{index .Config.Labels "dev.pi-dispatch.net-binaries"}}' "$IMAGE_REF" 2>/dev/null)
if [ -z "$net_binaries" ] || [ "$net_binaries" = "<no value>" ]; then
	ok "no dev.pi-dispatch.net-binaries label -- the image makes no claim, and a venue that needs one refuses the image"
else
	for bin in $(echo "$net_binaries" | tr ',' ' '); do
		case "$bin" in /*) ;; *) fail "dev.pi-dispatch.net-binaries names '$bin', which is not an absolute path" ;; esac
		docker run --rm --entrypoint sh "$IMAGE_REF" -c '[ -f "$1" ] && [ ! -L "$1" ] && [ "$(readlink -f "$1")" = "$1" ]' sh "$bin" >/dev/null 2>&1 \
			|| fail "dev.pi-dispatch.net-binaries names '$bin', which is not a regular file at its own real path in the image -- a policy naming it would match nothing"
	done
	ok "dev.pi-dispatch.net-binaries ($net_binaries) are regular files at their real paths"
fi

# THE CAPABILITIES LABEL MUST NOT LIE EITHER, and this one guards a quieter failure than the forge check
# does. `replicas` (REQ-REPLICA-RUNS) tells the worker that this image's baked safety floor knows a replica
# commits to `pi/issue-<n>-r<i>`. An image whose HARD_RULES.md still hard-codes `pi/issue-<n>` would
# contradict the replica prompt from the SYSTEM side -- which the model treats as authoritative -- so both
# replicas would converge on one branch. Nothing errors: you pay for two runs and get one pull request.
#
# Its polarity is the opposite of `forges` above: declaring nothing means "no claim", and the worker then
# refuses replica jobs on this image rather than admitting them.
# The key-holder probe (issue #596's review, factored out for issue #730): runs the image's own entrypoint and
# supervisor with a stand-in runner, whose tool child finds every key holder by executable (VERIFY_HOLDER, the
# exec-only node unless given), pokes each one's inspector, then a plain node as the control. Extra docker run
# arguments (an -e) are passed through. Prints the probe line, or nothing.
# Issue #730 (review round 1, H1): every key holder must have RLIMIT_CORE 0/0, so a tool's `kill -ABRT` of it (not
# through Yama) cannot drop a core holding the exit key. Runs the image's own entrypoint and supervisor with a stand-in
# runner that prints its own and its parent's (the supervisor's) "Max core file size" from /proc/<pid>/limits. Extra
# docker run args (the -e that picks the node) pass through. Prints the probe line, or nothing.
core_limit_probe() {
	cdir=$(mktemp -d)
	cat >"$cdir/run-job.mjs" <<'CORE'
import { readFileSync } from "node:fs";
const lim = (pid) => { const l = readFileSync("/proc/" + pid + "/limits", "utf8").split("\n").find((x) => x.startsWith("Max core file size")); const m = /Max core file size\s+(\S+)\s+(\S+)/.exec(l); return m ? m[1] + " " + m[2] : "?"; };
console.log("core-limit runner=[" + lim("self") + "] supervisor=[" + lim(String(process.ppid)) + "]");
CORE
	chmod -R a+rX "$cdir"
	# --ulimit core=-1:-1 starts the container with an unlimited core limit, so only the image's own entrypoint can make
	# it 0 0 (review round 2, L3): a daemon default of 0 would otherwise pass a missing line.
	cout=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges --ulimit core=-1:-1 "$@" \
		-v "$cdir/run-job.mjs:/app/image/runner/run-job.mjs:ro" "$IMAGE_REF" 2>&1) || true
	rm -rf "$cdir"
	echo "$cout" | grep '^core-limit ' | tail -1
}

holder_probe() {
	probe_dir=$(mktemp -d)
	cat >"$probe_dir/run-job.mjs" <<'PROBE'
import { spawn } from "node:child_process";
const tool = `
const { spawn } = require("node:child_process");
const { readdirSync, readFileSync } = require("node:fs");
const HOLDER = process.env.VERIFY_HOLDER || "/opt/pi-dispatch/runner-node";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const open = () => fetch("http://127.0.0.1:9229/json/list", { signal: AbortSignal.timeout(1000) }).then(() => true, () => false);
async function poke(pid) {
	try { process._debugProcess(pid); } catch { return "unsignalled"; }
	for (let i = 0; i < 20; i++) { await sleep(100); if (await open()) return "open"; }
	return "closed";
}
function argv0(pid) {
	try { return readFileSync("/proc/" + pid + "/cmdline", "latin1").split("\\0")[0]; } catch { return ""; }
}
(async () => {
	const holders = readdirSync("/proc").filter((p) => /^[0-9]+$/.test(p)).map(Number).filter((p) => p !== process.pid && argv0(p) === HOLDER).sort((a, b) => a - b);
	const states = [];
	for (const pid of holders) states.push(pid + ":" + await poke(pid));
	const control = spawn(process.execPath, ["-e", "setTimeout(() => {}, 10000)"], { stdio: "ignore" });
	await sleep(300);
	const c = await poke(control.pid);
	control.kill("SIGKILL");
	console.log("inspector-probe holders=" + (states.join(",") || "none") + " control=" + c);
})();
`;
// spawn, never spawnSync: a node whose main thread is blocked cannot start its inspector, so a stand-in waiting in
// spawnSync would read `closed` with or without the flag and prove nothing.
const child = spawn("node", ["-e", tool], { stdio: ["ignore", "inherit", "inherit"] });
const stop = setTimeout(() => child.kill("SIGKILL"), 30000);
child.on("exit", () => {
	clearTimeout(stop);
	process.exit(0);
});
PROBE
	chmod -R a+rX "$probe_dir"
	probe_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges "$@" \
		-v "$probe_dir/run-job.mjs:/app/image/runner/run-job.mjs:ro" "$IMAGE_REF" 2>&1) || true
	rm -rf "$probe_dir"
	probe_line=$(echo "$probe_out" | grep '^inspector-probe ' | tail -1)
	echo "$probe_line"
}

any_uid=0
capabilities=$(docker image inspect --format '{{index .Config.Labels "dev.pi-dispatch.capabilities"}}' "$IMAGE_REF" 2>/dev/null)
if [ -z "$capabilities" ] || [ "$capabilities" = "<no value>" ]; then
	ok "no dev.pi-dispatch.capabilities label -- the image claims no optional feature, and the worker refuses replica jobs on it"
else
	for capability in $(echo "$capabilities" | tr ',' ' '); do
		case "$capability" in
			replicas)
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "the branch your prompt names" /opt/pi-dispatch/HARD_RULES.md 2>/dev/null \
					|| fail "the image declares 'replicas' but its baked HARD_RULES.md still hard-codes a single branch name -- the system prompt would contradict the replica prompt and both replicas would push to one branch"
				;;
			mergePolicy)
				# Read the real marker and build the real pinned loader, offline in both modes.
				merge_job=$(mktemp -d)
				chmod a+rx "$merge_job"
				for merge_mode in deny allow; do
					if [ "$merge_mode" = allow ]; then
						printf '%s\n' '{"version":1,"mayMerge":true}' >"$merge_job/merge-policy.json"
						chmod a+r "$merge_job/merge-policy.json"
					fi
					merge_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$merge_job:/job:ro" \
						--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/merge-policy-smoke.mjs "$merge_mode" 2>&1) && merge_code=0 || merge_code=$?
					if [ "$merge_code" != 0 ] || ! echo "$merge_out" | grep -q "merge-policy-$merge_mode-ok"; then
						rm -rf "$merge_job"
						fail "the image declares 'mergePolicy' but its $merge_mode system floor did not match the worker marker (exit $merge_code)"
					fi
				done
				rm -rf "$merge_job"
				;;
			mergeReview)
				# Issue #834. The claim is that the baked runner arms its merge_verdict tool from the worker's /job input, records
				# one verdict for that head in the outbox and refuses a second: the evidence a merge gate's review reads back.
				mr_job=$(mktemp -d)
				chmod a+rx "$mr_job"
				printf '%s\n' '{"version":1,"head":"0123456789abcdef0123456789abcdef01234567"}' >"$mr_job/merge-review.json"
				chmod a+r "$mr_job/merge-review.json"
				mr_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$mr_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/merge-review-smoke.mjs 2>&1) && mr_code=0 || mr_code=$?
				rm -rf "$mr_job"
				[ "$mr_code" = 0 ] && echo "$mr_out" | grep -q '^merge review capability holds$' \
					|| fail "the image declares 'mergeReview' but its offline merge verdict proof failed (exit $mr_code): $mr_out"
				;;
			reviewFindings)
				# Issue #1310. The claim is that the baked runner arms merge_verdict with findings from the worker's version 2 input,
				# records the verdict and what it found for that head, and refuses findings past their bounds.
				rf_job=$(mktemp -d)
				chmod a+rx "$rf_job"
				printf '%s\n' '{"version":2,"head":"0123456789abcdef0123456789abcdef01234567"}' >"$rf_job/merge-review.json"
				chmod a+r "$rf_job/merge-review.json"
				rf_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$rf_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/review-findings-smoke.mjs 2>&1) && rf_code=0 || rf_code=$?
				rm -rf "$rf_job"
				[ "$rf_code" = 0 ] && echo "$rf_out" | grep -q '^review findings capability holds$' \
					|| fail "the image declares 'reviewFindings' but its offline review findings proof failed (exit $rf_code): $rf_out"
				;;
			reviewFinishLine)
				# Issue #1568. The claim is that the baked runner arms merge_verdict from the worker's version 3 input, takes what each
				# finding holds the change back for, and refuses a rejection nothing holds and an approval something does.
				rl_job=$(mktemp -d)
				chmod a+rx "$rl_job"
				printf '%s\n' '{"version":3,"head":"0123456789abcdef0123456789abcdef01234567","lines":2}' >"$rl_job/merge-review.json"
				chmod a+r "$rl_job/merge-review.json"
				rl_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$rl_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/review-finish-line-smoke.mjs 2>&1) && rl_code=0 || rl_code=$?
				rm -rf "$rl_job"
				[ "$rl_code" = 0 ] && echo "$rl_out" | grep -q '^review finish line capability holds$' \
					|| fail "the image declares 'reviewFinishLine' but its offline finish line proof failed (exit $rl_code): $rl_out"
				;;
			reviewMissingTest)
				# Issue #1573. The claim is that the baked runner arms merge_verdict from the worker's version 4 input, takes whose a missing
				# test is, and refuses an approval beside one and a word that is neither.
				rm_job=$(mktemp -d)
				chmod a+rx "$rm_job"
				printf '%s\n' '{"version":4,"head":"0123456789abcdef0123456789abcdef01234567","lines":2}' >"$rm_job/merge-review.json"
				chmod a+r "$rm_job/merge-review.json"
				rm_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$rm_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/review-missing-test-smoke.mjs 2>&1) && rm_code=0 || rm_code=$?
				rm -rf "$rm_job"
				[ "$rm_code" = 0 ] && echo "$rm_out" | grep -q '^review missing test capability holds$' \
					|| fail "the image declares 'reviewMissingTest' but its offline missing test proof failed (exit $rm_code): $rm_out"
				;;
			mergeVerdictPerson)
				# Issue #1315. The claim is that the baked runner arms merge_verdict from the worker's version 5 input, records that a person
				# should look with why, and refuses that word without a reason or beside a finding.
				rp_job=$(mktemp -d)
				chmod a+rx "$rp_job"
				printf '%s\n' '{"version":5,"head":"0123456789abcdef0123456789abcdef01234567","lines":0}' >"$rp_job/merge-review.json"
				chmod a+r "$rp_job/merge-review.json"
				rp_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$rp_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/review-person-smoke.mjs 2>&1) && rp_code=0 || rp_code=$?
				rm -rf "$rp_job"
				[ "$rp_code" = 0 ] && echo "$rp_out" | grep -q '^review person capability holds$' \
					|| fail "the image declares 'mergeVerdictPerson' but its offline proof failed (exit $rp_code): $rp_out"
				;;
			loginAlone)
				# Issue #1840. The claim is that a job with no pi session runs on a login: the baked runner looks at the goals on a made-up ChatGPT sign-in and no
				# key, and a stand-in for Claude's reviewed package loads alone, answers the call and is refused one before it is opened. One that registers
				# nothing, or that stands outside the overlay's packages, is asked nothing.
				la_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/login-alone-smoke.mjs 2>&1) && la_code=0 || la_code=$?
				[ "$la_code" = 0 ] && echo "$la_out" | grep -q '^login alone capability holds$' \
					|| fail "the image declares 'loginAlone' but its offline proof failed (exit $la_code): $la_out"
				;;
			reviewProof)
				# Issue #1699. The claim is that the baked runner arms merge_verdict from the worker's version 6 input, records what proves each
				# line that is true, and refuses a verdict that leaves one without a proof or proves one it holds the change back for.
				rq_job=$(mktemp -d)
				chmod a+rx "$rq_job"
				printf '%s\n' '{"version":6,"head":"0123456789abcdef0123456789abcdef01234567","lines":2,"person":false}' >"$rq_job/merge-review.json"
				chmod a+r "$rq_job/merge-review.json"
				rq_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$rq_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/review-proof-smoke.mjs 2>&1) && rq_code=0 || rq_code=$?
				rm -rf "$rq_job"
				[ "$rq_code" = 0 ] && echo "$rq_out" | grep -q '^review proof capability holds$' \
					|| fail "the image declares 'reviewProof' but its offline proof failed (exit $rq_code): $rq_out"
				;;
			mainVerdict)
				# Issue #1581. The claim is that the baked runner reads the commit a test of main is on, arms main_verdict, takes one word, a failure only
				# with what failed, and writes it with its commit.
				mv_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -e PI_MAIN_CHECK=0123456789abcdef0123456789abcdef01234567 \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/main-verdict-smoke.mjs 2>&1) && mv_code=0 || mv_code=$?
				[ "$mv_code" = 0 ] && echo "$mv_out" | grep -q '^main verdict capability holds$' \
					|| fail "the image declares 'mainVerdict' but its offline proof failed (exit $mv_code): $mv_out"
				;;
			mainParts)
				# Issue #1668. The claim is that the baked runner reads the parts a test of main is asked about, takes a word for each by its name, refuses
				# a pass beside one that broke, and writes one it left out as not tested.
				mp_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -e PI_MAIN_CHECK=0123456789abcdef0123456789abcdef01234567 \
					-e 'PI_MAIN_PARTS=[{"id":"checkout","name":"Checkout"},{"id":"exports","name":"Exports"}]' \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/main-parts-smoke.mjs 2>&1) && mp_code=0 || mp_code=$?
				[ "$mp_code" = 0 ] && echo "$mp_out" | grep -q '^main parts capability holds$' \
					|| fail "the image declares 'mainParts' but its offline proof failed (exit $mp_code): $mp_out"
				;;
			taskDraft)
				# Issue #1358. The claim is the whole job's: at the default model's real price and the five cents a draft ships with, the baked
				# runner asks which files it wants, reads two and writes one draft with its digest signed, over a repository that tries every
				# way in pi knows (SYSTEM.md among them) and gets none; and a model whose answer alone could pass the cap is never asked.
				td_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/task-draft-smoke.mjs 2>&1) && td_code=0 || td_code=$?
				[ "$td_code" = 0 ] && echo "$td_out" | grep -q '^task draft capability holds$' \
					|| fail "the image declares 'taskDraft' but its offline draft proof failed (exit $td_code): $td_out"
				;;
			taskDraftPictures)
				# Issue #1697. The same job with two pictures beside its input: at the default model's real price and fifteen cents it is shown both,
				# in order, with the person's words in a fence, and the draft says how many. A picture's bytes are in no line of the log.
				tp_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/task-draft-smoke.mjs pictures 2>&1) && tp_code=0 || tp_code=$?
				[ "$tp_code" = 0 ] && echo "$tp_out" | grep -q '^task draft pictures capability holds$' \
					|| fail "the image declares 'taskDraftPictures' but its offline draft proof failed (exit $tp_code): $tp_out"
				;;
			fixDraft)
				# Issue #1314. The whole job again: the baked runner reads what a group of runs asked, asks one model once and writes one sentence
				# with its digest signed. A question that tells it what to write stands in a fence, and a cap with no room is never spent.
				fd_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/fix-draft-smoke.mjs 2>&1) && fd_code=0 || fd_code=$?
				[ "$fd_code" = 0 ] && echo "$fd_out" | grep -q '^fix draft capability holds$' \
					|| fail "the image declares 'fixDraft' but its offline draft proof failed (exit $fd_code): $fd_out"
				;;
			partsDraft)
				# Issue #1668. And once more: the baked runner reads the folders and labels of a project's repositories, asks one model once and
				# writes the parts it proposes with their digest signed. A README that tells it what to write stands in a fence.
				pd_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/parts-draft-smoke.mjs 2>&1) && pd_code=0 || pd_code=$?
				[ "$pd_code" = 0 ] && echo "$pd_out" | grep -q '^parts draft capability holds$' \
					|| fail "the image declares 'partsDraft' but its offline proof failed (exit $pd_code): $pd_out"
				;;
			goalsDraft)
				# Issue #1674. The same for a look at the goals: the baked runner reads the goals and the titles of the open tasks, asks one model
				# once and writes what it would change with its digest signed. A title that gives orders stands in a fence and changes nothing.
				gd_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/goals-draft-smoke.mjs 2>&1) && gd_code=0 || gd_code=$?
				[ "$gd_code" = 0 ] && echo "$gd_out" | grep -q '^goals draft capability holds$' \
					|| fail "the image declares 'goalsDraft' but its offline proof failed (exit $gd_code): $gd_out"
				;;
			planDraft)
				# Issue #1707. And for the tasks of a goal: the baked runner reads the goal and what its repositories hold, asks one model once and
				# writes the tasks in their order with their digest signed. A README that gives orders stands in a fence.
				ld_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/plan-draft-smoke.mjs 2>&1) && ld_code=0 || ld_code=$?
				[ "$ld_code" = 0 ] && echo "$ld_out" | grep -q '^plan draft capability holds$' \
					|| fail "the image declares 'planDraft' but its offline proof failed (exit $ld_code): $ld_out"
				;;
			stepsDraft)
				# Issue #1743. And for a request's steps: the baked runner reads the file a step names, asks one model once and writes the step with
				# its command whole and its digest signed. A file that gives orders stands in a fence.
				rs_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/steps-draft-smoke.mjs 2>&1) && rs_code=0 || rs_code=$?
				[ "$rs_code" = 0 ] && echo "$rs_out" | grep -q '^steps draft capability holds$' \
					|| fail "the image declares 'stepsDraft' but its offline proof failed (exit $rs_code): $rs_out"
				;;
			agentApart)
				# Issues #1320 and #1842. The baked program of an agent's trial, with no such agent in the image, and its agent's own user beside it, started from outside as the
				# worker does: a container that gave up every right can't start one itself. Every probe has an answer, not one of them a yes, and that user's folder is
				# closed to the job's. What it says of a real agent is the trial's own to show, in an image that is never published.
				at_name="pi-dispatch-verify-agent-$$"
				docker run -d --init --name "$at_name" --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/agent-trial-smoke.mjs > /dev/null
				docker exec -i -u 64321:64321 "$at_name" sh -c 'n=0; until [ -s /tmp/agent-asked.json ] || [ "$n" -ge 300 ]; do n=$((n + 1)); sleep 0.1; done
					{ cat /tmp/agent-asked.json; sleep 120; } | /opt/pi-dispatch/runner-node --disable-sigusr1 /app/image/runner/agent-holder.mjs antigravity' > /dev/null 2>&1 &
				at_code=$(docker wait "$at_name")
				at_out=$(docker logs "$at_name" 2>&1)
				docker rm -f "$at_name" > /dev/null 2>&1 || true
				[ "$at_code" = 0 ] && echo "$at_out" | grep -q '^agent trial capability holds$' \
					|| fail "the image declares 'agentApart' but its offline proof failed (exit $at_code): $at_out"
				;;
			commands)
				# The claim is about the RUNNER, so the evidence is the baked runner source: the reason string
				# only the command classification emits. A runner without it would run a PI_COMMAND job to
				# exit 1 no-terminal-message -- paid infra retries of a job that can never classify.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "command-completed" /app/image/runner/src/outcome.mjs 2>/dev/null \
					|| fail "the image declares 'commands' but its baked runner does not classify a headless command run -- a run.command job would be retried as infra forever"
				;;
			commandSource)
				# Issue #1848, the same evidence: the baked runner reads the variable and holds the refusal. A runner that does not would
				# write a project's roadmap with a command of that name from the repository.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_COMMAND_SOURCE" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "command-not-deployment" /app/image/runner/run-job.mjs 2>/dev/null \
					|| fail "the image declares 'commandSource' but its baked runner never reads PI_COMMAND_SOURCE or refuses a repository's command"
				;;
			anyUid)
				# Issue #341. The claim is that a job run as an ARBITRARY non-root uid with HOME=/home/pi works: the id
				# took, the home is writable, and pi's agent dir and the tool caches can be created there. uid 4242 has
				# no passwd entry in any image, which is what a worker's own uid is inside one. The Chromium half of the
				# claim is checked with the render below.
				# EVERY directory under the home must be writable by that uid, not only the ones this script names: a derived
				# layer that creates ~/.cache or ~/.npm as 0755 pi leaves a dir `mkdir -p` happily "creates" and no tool can
				# write. Plus a real file write, so a home on a read-only layer cannot pass on permission bits alone.
				docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --user 4242:4242 -e HOME=/home/pi \
					--entrypoint sh "$IMAGE_REF" -c '[ "$(id -u):$(id -g)" = 4242:4242 ] || exit 1; mkdir -p "$HOME/.pi/agent" && : > "$HOME/.pi/agent/.anyuid-probe" || exit 1; d=$(find "$HOME" -xdev -type d ! -writable 2>/dev/null) && [ -z "$d" ]' >/dev/null 2>&1 \
					|| fail "the image declares 'anyUid' but /home/pi is not writable by an arbitrary uid -- a job run as the worker's own uid would lose auth.json and every tool cache"
				any_uid=1
				;;
			costCap)
				# Issue #501. The claim is that a job under PI_MAX_COST_MICROS is stopped BEFORE a call that could pass it.
				# Proved by running one: a cap of 0, the default priced model, a fake key and no network. The
				# guard must refuse the very first call (its bound is about a dollar), so the runner exits 2 with
				# reason cost-cap and costRefused 1, and nothing is dialled. A runner that ignored the variable would try
				# the call and exit on the network error instead; one that could not enforce the cap would exit 2 with
				# cost-cap-unenforceable. Both fail here.
				cost_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$cost_job/prompt.md"
				chmod -R a+rX "$cost_job"
				cost_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$cost_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 \
					"$IMAGE_REF" 2>&1) && cost_code=0 || cost_code=$?
				rm -rf "$cost_job"
				cost_exit=$(echo "$cost_out" | grep '"event":"exit"' | tail -1)
				[ "$cost_code" = 2 ] && echo "$cost_exit" | grep -q '"reason":"cost-cap"' && echo "$cost_exit" | grep -Eq '"costRefused":1[,}]' \
					|| fail "the image declares 'costCap' but a job under PI_MAX_COST_MICROS=0 was not stopped before its first call (exit $cost_code: $cost_exit)"
				;;
			modelPolicy)
				# Issue #502. The claim is that a job under PI_ALLOWED_MODELS is stopped BEFORE a call to a model the list does
				# not name. Proved by running one: the default model, a list that names only another model, a fake key and no
				# network. The guard must refuse the very first call, so the runner exits 2 with reason model-not-allowed and
				# modelRefused 1, and nothing is dialled. A runner that ignored the variable would try the call and exit on the
				# network error instead; one that could not enforce the list would exit 2 with model-policy-unenforceable.
				# Both fail here.
				model_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$model_job/prompt.md"
				chmod -R a+rX "$model_job"
				model_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$model_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_ALLOWED_MODELS=anthropic/claude-haiku-4-5-20251001 \
					"$IMAGE_REF" 2>&1) && model_code=0 || model_code=$?
				rm -rf "$model_job"
				model_exit=$(echo "$model_out" | grep '"event":"exit"' | tail -1)
				[ "$model_code" = 2 ] && echo "$model_exit" | grep -Eq '"reason":"model-not-allowed"[,}]' && echo "$model_exit" | grep -Eq '"modelRefused":1[,}]' \
					|| fail "the image declares 'modelPolicy' but a job whose PI_ALLOWED_MODELS lacks its model was not stopped before its first call (exit $model_code: $model_exit)"
				;;
			modelRoles)
				# Issue #717: execute the shipped role tool offline, including inherit and pre-spawn refusals.
				roles_job=$(mktemp -d)
				cat >"$roles_job/model-roles.json" <<'ROLES'
{"version":1,"roles":{"explorer":"test/small"},"parent":"test/parent","models":["test/parent","test/small"]}
ROLES
				cat >"$roles_job/agents.json" <<'AGENTS'
{"version":1,"agents":[{"name":"scout","description":"scout","model":"explorer","content":"find"},{"name":"inherited","description":"inherit","model":"inherit","content":"find"},{"name":"unknown-role","description":"unknown","model":"missing","content":"find"},{"name":"off-list","description":"off-list","model":"test/other","content":"find"}]}
AGENTS
				chmod -R a+rX "$roles_job"
				roles_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$roles_job:/job:ro" \
					-e PI_MODEL_ROLES_FILE=/job/model-roles.json -e PI_AGENTS_FILE=/job/agents.json \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/model-roles-smoke.mjs 2>&1) && roles_code=0 || roles_code=$?
				rm -rf "$roles_job"
				[ "$roles_code" = 0 ] && echo "$roles_out" | grep -q '^model role capability holds$' \
					|| fail "the image declares 'modelRoles' but its offline role tool proof failed (exit $roles_code: $roles_out)"
				;;
			subscriptionAuth)
				# Exercise the baked receipt verifier and final-shaped-payload ticket under no network.
				auth_job=$(mktemp -d)
				mkdir "$auth_job/community"
				printf '%s\n' '{"name":"@gotgenes/pi-anthropic-auth","version":"3.4.3"}' >"$auth_job/community/package.json"
				printf '%s\n' '{"version":1,"adapter":"@gotgenes/pi-anthropic-auth@3.4.3","adapterRevision":"fabricated","digest":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","sources":{}}' >"$auth_job/community/.dispatch-auth-adapter.json"
				chmod -R a+rX "$auth_job"
				auth_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$auth_job:/job:ro" \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/subscription-auth-smoke.mjs 2>&1) && auth_code=0 || auth_code=$?
				rm -rf "$auth_job"
				[ "$auth_code" = 0 ] && echo "$auth_out" | grep -q '^subscription auth capability holds$' \
					|| fail "the image declares 'subscriptionAuth' but receipt, lifetime or final-payload enforcement failed (exit $auth_code: $auth_out)"
				# A helper alone cannot prove that the ordinary loader, registry seal and credential path agree.
				node "$(dirname "$0")/../.github/scripts/subscription-auth-image.mjs" "$IMAGE_REF" \
					|| fail "the image declares 'subscriptionAuth' but a normal-entrypoint subscription binding failed its offline cost/throttle proof"
				;;
			modelFailover)
				# Issue #716. Run the actual SDK runner through its normal entrypoint, replacing only fetch with an
				# offline 429 fixture. A grep for a classifier cannot prove the signed fields reach the worker.
				failover_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$failover_job/prompt.md"
				chmod -R a+rX "$failover_job"
				failover_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				failover_out=$(printf '%s\n' "$failover_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges -v "$failover_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_RETRY_MAX=1 -e PI_RETRY_BASE_MS=1 -e PI_EXIT_AUTH=stdin \
					-e PI_ALLOWED_MODELS=anthropic/claude-opus-4-5-20251101 -e PI_MAX_COST_MICROS=100000000 \
					-e NODE_OPTIONS=--import=/app/image/runner/test/fixtures/provider-failure-fetch.mjs \
					"$IMAGE_REF" 2>&1) && failover_code=0 || failover_code=$?
				rm -rf "$failover_job"
				failover_exit=$(echo "$failover_out" | grep '"event":"exit"' | tail -1)
				[ "$failover_code" = 1 ] && echo "$failover_exit" | grep -q '"providerFailure":{"kind":"rate-limited","resetAt":[0-9]' \
					&& echo "$failover_exit" | grep -q '"toolsStarted":false' && echo "$failover_exit" | grep -q '"replaySafe":true' \
					|| fail "the image declares 'modelFailover' but an offline provider 429 did not emit rate-limit/reset/replay evidence (exit $failover_code: $failover_exit)"
				failover_mac=$(echo "$failover_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				failover_body=$(echo "$failover_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				failover_want=$(printf '%s' "$failover_body" | openssl dgst -sha256 -hmac "$failover_key" | awk '{print $NF}')
				[ -n "$failover_mac" ] && [ "$failover_mac" = "$failover_want" ] \
					|| fail "the image declares 'modelFailover' but its provider failure evidence is not authenticated ($failover_exit)"
				;;
			mcp)
				# REQ-MCP-OPERATOR-SERVERS. The claim is that the runner reads /job/mcp.json, connects the stdio server it
				# names with only the environment it names, waits for it before the prompt, and closes it before it exits.
				# Proved by running one offline: a stub server in /job that answers the handshake and refuses it when the
				# provider's key reached it, and a cost cap of 0 so the job stops before its first call. The runner must log
				# mcp_servers_ready and then exit 2 with cost-cap. A runner that ignored the file would exit cost-cap without
				# the log line; one that leaked the key, or never connected, would exit mcp-unavailable or hang.
				mcp_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$mcp_job/prompt.md"
				cat >"$mcp_job/stub.mjs" <<'STUB'
import { createInterface } from "node:readline";
const send = (m) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
createInterface({ input: process.stdin }).on("line", (line) => {
	const m = JSON.parse(line);
	if (m.id === undefined) return;
	if (m.method === "initialize") {
		if (process.env.ANTHROPIC_API_KEY || process.env.STUB_TOKEN !== "named") return send({ id: m.id, error: { code: -32603, message: "env" } });
		return send({ id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: "stub", version: "1" } } });
	}
	if (m.method === "tools/list") return send({ id: m.id, result: { tools: [] } });
	send({ id: m.id, error: { code: -32601, message: "no" } });
});
STUB
				cat >"$mcp_job/mcp.json" <<'DOC'
{ "version": 1, "codemodeModels": false, "servers": { "stub": { "type": "stdio", "command": "node", "args": ["/job/stub.mjs"], "env": { "STUB_TOKEN": "${STUB_TOKEN}" }, "description": "Stub" } }, "refs": { "stub": ["STUB_TOKEN"] } }
DOC
				chmod -R a+rX "$mcp_job"
				mcp_started=$(date +%s)
				mcp_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$mcp_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 \
					-e PI_MCP_SERVERS=stub -e STUB_TOKEN=named \
					"$IMAGE_REF" 2>&1) && mcp_code=0 || mcp_code=$?
				mcp_took=$(($(date +%s) - mcp_started))
				rm -rf "$mcp_job"
				mcp_exit=$(echo "$mcp_out" | grep '"event":"exit"' | tail -1)
				[ "$mcp_code" = 2 ] && echo "$mcp_out" | grep -q '"event":"mcp_servers_ready"' && echo "$mcp_exit" | grep -q '"reason":"cost-cap"' && [ "$mcp_took" -lt 60 ] \
					|| fail "the image declares 'mcp' but a job naming a stdio server in /job/mcp.json did not connect it and stop cleanly (exit $mcp_code in ${mcp_took}s: $mcp_exit)"
				;;
			forgeMcp)
				# DES-FORGE-MCP and CONST-MERGE-NEVER-AUTOMATIC. The claim is that the image carries the forge's own servers
				# behind the wrappers the worker's `forge` entries name, runnable by the job user without the network, with
				# the tools each wrapper withholds (the forges' dedicated merge and approval tools among them) out of reach.
				# That keeps the harness from handing a job a ready made merge tool; it is not a boundary (a quick action in a
				# note, the job's CLI), and the token's role and branch protection are. Proved by running each wrapper offline
				# with a dummy token, as a job would: it must answer an MCP initialize and a tools/list in which no withheld
				# name appears and no name matching /merge|approv/i appears outside the names below (tools named for a merge
				# request that are not its dedicated merge or approval tools; some write notes, which can carry a quick
				# action, which this does not claim to stop; a new such name in a later pin is read and added here, or
				# withheld), and a tools/call of each withheld name, and of a tool the server never listed, must be refused
				# as an unknown tool (an error from the call's empty arguments does not count: it means the server ran it).
				# github-mcp-server must also print its release version (not `dev`, which a build without the release stamp
				# prints).
				docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges --entrypoint sh "$IMAGE_REF" \
					-c '[ "$(id -u)" != 0 ] && [ -x /usr/local/bin/forge-mcp-github ] && [ -x /usr/local/bin/forge-mcp-gitlab ] && [ -x /usr/local/bin/github-mcp-server ]' >/dev/null 2>&1 \
					|| fail "the image declares 'forgeMcp' but /usr/local/bin/forge-mcp-github, forge-mcp-gitlab or github-mcp-server is missing or not executable by the job user"
				forge_gh=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges --entrypoint /usr/local/bin/github-mcp-server "$IMAGE_REF" --version 2>&1) \
					&& echo "$forge_gh" | grep -Eqx 'Version: [0-9]+\.[0-9]+\.[0-9]+' \
					|| fail "the image declares 'forgeMcp' but github-mcp-server does not print a release version offline ($forge_gh)"
				forge_dir=$(mktemp -d)
				cat >"$forge_dir/probe.mjs" <<'PROBE'
import { spawn } from "node:child_process";
const [command, withheldList, allowedList] = process.argv.slice(2);
const withheld = withheldList.split(",");
const allowed = new Set(allowedList.split(",").filter(Boolean));
const child = spawn(command, [], { stdio: ["pipe", "pipe", "ignore"], env: { PATH: process.env.PATH, HOME: "/tmp", GITHUB_PERSONAL_ACCESS_TOKEN: "ghp-not-a-real-token", GITHUB_TOOLSETS: "default", GITHUB_LOCKDOWN_MODE: "1", GITHUB_EXCLUDE_TOOLS: "", GITLAB_PERSONAL_ACCESS_TOKEN: "glpat-not-a-real-token", GITLAB_API_URL: "https://gitlab.invalid/api/v4", GITLAB_DISABLE_VERSION_CHECK: "true", GITLAB_TOOL_POLICY_HIDDEN: "" } });
const send = (m) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...m }) + "\n");
const done = (problem) => { console.log(problem ?? "ok"); child.kill(); process.exit(problem ? 1 : 0); };
setTimeout(() => done("no answer within 60 seconds"), 60_000);
const calls = [...withheld, "execute_graphql", "never_listed_tool"];
const answers = new Map();
let buffer = "";
child.stdout.on("data", (chunk) => {
	buffer += chunk;
	let at;
	while ((at = buffer.indexOf("\n")) >= 0) {
		const message = JSON.parse(buffer.slice(0, at));
		buffer = buffer.slice(at + 1);
		if (message.id === 1) { send({ method: "notifications/initialized" }); send({ id: 2, method: "tools/list" }); }
		if (message.id === 2) {
			const names = message.result.tools.map((tool) => tool.name);
			const seen = names.filter((name) => withheld.includes(name) || (/merge|approv/i.test(name) && !allowed.has(name)));
			if (seen.length > 0) return done(`it lists ${seen.join(", ")}`);
			calls.forEach((name, i) => send({ id: 10 + i, method: "tools/call", params: { name, arguments: {} } }));
		}
		if (message.id >= 10) {
			answers.set(message.id, message);
			// Refused as unknown, not failed: a server that runs the call fails it too, on its empty arguments.
			if (!/unknown tool/i.test(message.error?.message ?? "")) return done(`a call of ${calls[message.id - 10]} was not refused as unknown`);
			if (answers.size === calls.length) return done();
		}
	}
});
send({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "verify", version: "1" } } });
PROBE
				chmod -R a+rX "$forge_dir"
				forge_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$forge_dir:/probe:ro" --entrypoint /usr/local/bin/node "$IMAGE_REF" \
					/probe/probe.mjs /usr/local/bin/forge-mcp-github merge_pull_request,pull_request_review_write,assign_copilot_to_issue,request_copilot_review "" 2>&1) && forge_gh_code=0 || forge_gh_code=$?
				forge_gh_out=$forge_out
				forge_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$forge_dir:/probe:ro" --entrypoint /usr/local/bin/node "$IMAGE_REF" \
					/probe/probe.mjs /usr/local/bin/forge-mcp-gitlab merge_merge_request,approve_merge_request,unapprove_merge_request,approve_deployment,discover_tools,execute_graphql \
					get_merge_request_approval_state,get_merge_request_conflicts,list_merge_request_pipelines,create_merge_request,get_merge_request,get_merge_request_diffs,list_merge_request_changed_files,list_merge_request_diffs,get_merge_request_file_diff,list_merge_request_versions,get_merge_request_version,update_merge_request,create_merge_request_thread,resolve_merge_request_thread,get_merge_request_discussion,delete_merge_request_discussion_note,update_merge_request_discussion_note,create_merge_request_discussion_note,create_merge_request_note,delete_merge_request_note,get_merge_request_note,get_merge_request_notes,update_merge_request_note,list_merge_request_emoji_reactions,list_merge_request_note_emoji_reactions,create_merge_request_emoji_reaction,delete_merge_request_emoji_reaction,create_merge_request_note_emoji_reaction,delete_merge_request_note_emoji_reaction,list_merge_requests,list_group_merge_requests 2>&1) && forge_gl_code=0 || forge_gl_code=$?
				rm -rf "$forge_dir"
				[ "$forge_gh_code" = 0 ] || fail "the image declares 'forgeMcp' but forge-mcp-github does not withhold its merge and approval tools offline ($forge_gh_out)"
				[ "$forge_gl_code" = 0 ] || fail "the image declares 'forgeMcp' but forge-mcp-gitlab does not withhold its merge and approval tools offline ($forge_out)"
				;;
			exitAuth)
				# Issue #545. Two claims, both checked by running them. First, the runner signs its exit line with the key the
				# worker writes to its stdin: the same offline job as costCap's (a cap of 0 stops it before any call), handed a
				# key the way run-container.mjs hands one (-i, PI_EXIT_AUTH=stdin), must end on a line whose HMAC-SHA256 under
				# that key is right. Second, the runner runs under the exec-only node, so a child of it (a job's tool) cannot
				# read its /proc entries, where the key lives in memory: a plain node runner's were readable on Docker Desktop.
				auth_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$auth_job/prompt.md"
				chmod -R a+rX "$auth_job"
				auth_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				auth_out=$(printf '%s\n' "$auth_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges -v "$auth_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					"$IMAGE_REF" 2>&1) || true
				rm -rf "$auth_job"
				auth_exit=$(echo "$auth_out" | grep '"event":"exit"' | tail -1)
				auth_mac=$(echo "$auth_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				auth_body=$(echo "$auth_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				auth_want=$(printf '%s' "$auth_body" | openssl dgst -sha256 -hmac "$auth_key" | awk '{print $NF}')
				[ -n "$auth_mac" ] && [ "$auth_mac" = "$auth_want" ] \
					|| fail "the image declares 'exitAuth' but a job handed a key on stdin did not end on an exit line signed with it ($auth_exit)"
				docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --entrypoint grep "$IMAGE_REF" -q '^"") node=/opt/pi-dispatch/runner-node ;;$' /entrypoint.sh 2>/dev/null \
					|| fail "the image declares 'exitAuth' but its entrypoint does not run the runner under /opt/pi-dispatch/runner-node by default"
				docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --entrypoint /opt/pi-dispatch/runner-node "$IMAGE_REF" \
					-e 'const r = require("node:child_process").spawnSync("sh", ["-c", "cat /proc/$PPID/environ"], { stdio: "ignore" }); process.exit(r.status === 0 ? 1 : 0)' >/dev/null 2>&1 \
					|| fail "the image declares 'exitAuth' but a child of /opt/pi-dispatch/runner-node can read its /proc entries -- the job's tools could read the exit line's key out of the runner"
				# Issue #596's review found a second way in, open since #545: a tool (same uid) sends SIGUSR1, or calls
				# process._debugProcess(pid), and a node process holding the key opens its inspector on 127.0.0.1:9229 (the
				# loopback exists under --network none), where a heap snapshot carries the key. The exec-only node does not
				# close that. So every key holder must start with --disable-sigusr1: the supervisor (the entrypoint's node) and
				# the runner (started by the supervisor). Proved by running the image's own entrypoint and supervisor with a
				# stand-in runner script mounted over run-job.mjs: it runs under whatever node flags the supervisor gives the
				# real one, and starts a tool child (plain node) that finds every key holder BY ITS EXECUTABLE, every process
				# whose /proc/<pid>/cmdline names /opt/pi-dispatch/runner-node as argv[0] (cmdline stays readable for a
				# process that is not dumpable), pokes each, then pokes a plain node of its own as the control, which must
				# OPEN (else the probe proves nothing on this host). By executable, never by name or by parent (review round
				# 2): the first probe took the stand-in's parent as the supervisor only when its argv held "supervise", so an
				# entrypoint that ran a renamed copy, or a runner started through a shell that did not exec (its parent then a sh),
				# read `absent` and passed with the supervisor's inspector open. At least TWO holders must answer (the
				# supervisor and the runner), every one `closed`. The tool runs on plain node, so it is never one of them. Once
				# one process opens, the port stays taken and every later poke reads `open` too: any `open` fails, and the
				# FIRST names it.
				probe_line=$(holder_probe)
				echo "$probe_line" | grep -Eq '^inspector-probe holders=[0-9]+:closed(,[0-9]+:closed)+ control=open$' \
					|| fail "the image declares 'exitAuth' but a tool's SIGUSR1 opens the Node inspector of a process holding the exit line's key, fewer than two key holders run under /opt/pi-dispatch/runner-node, or the probe could not run (${probe_line:-no probe line}): run the supervisor and the runner under /opt/pi-dispatch/runner-node, both with --disable-sigusr1"
				# Issue #730 (review round 1, H1): the key holders must not be core-dumpable on the default path either, so
				# one entrypoint keeps the one guarantee everywhere.
				def_core=$(core_limit_probe)
				[ "$def_core" = "core-limit runner=[0 0] supervisor=[0 0]" ] \
					|| fail "the image declares 'exitAuth' but a key holder can be core-dumped: its RLIMIT_CORE is not 0/0 (${def_core:-no probe line}); set ulimit -c 0 in the entrypoint"
				;;
			excludeTools)
				# Same evidence style as 'commands': the baked runner config must actually read the variable.
				# A runner that does not would run a "read-only" trigger's job with every tool it says to
				# remove and record a clean exit -- a permission quietly not enforced.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_EXCLUDE_TOOLS" /app/image/runner/src/config.mjs 2>/dev/null \
					|| fail "the image declares 'excludeTools' but its baked runner never reads PI_EXCLUDE_TOOLS -- a read-only trigger would run with every tool the file says to remove"
				;;
			awaitInput)
				# Same evidence style as 'excludeTools': the baked runner must read the variable and carry the tool.
				# A runner that does not would never offer the job the tool a parked run ends on.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_AWAIT_INPUT" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "await_human_input" /app/image/runner/src/await-input.mjs 2>/dev/null \
					|| fail "the image declares 'awaitInput' but its baked runner never reads PI_AWAIT_INPUT or carries the await_human_input tool"
				;;
			questions)
				# Issue #917. Same evidence style as 'awaitInput': the baked runner must read the fresh mode, carry the withdraw
				# tool and write the question file whose digest rides the signed exit line.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "withdraw_question" /app/image/runner/src/await-input.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "fresh" /app/image/runner/src/question-contract.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "askDigest" /app/image/runner/run-job.mjs 2>/dev/null \
					|| fail "the image declares 'questions' but its baked runner carries no withdraw_question tool, no fresh mode or no question file digest"
				;;
			approvalGates)
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_APPROVAL_GATES" /app/image/runner/src/request-approval.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "appendContextEdit" /app/image/runner/src/request-approval.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "applyApprovalDecision" /app/image/runner/run-job.mjs 2>/dev/null \
					|| fail "the image declares approvalGates but lacks its tool or decision replay"
				;;
			protectedChange)
				# Issue #1571. The baked tool takes a patch of a protected file, refuses one of any other, and writes it in the file whose
				# digest rides the signed exit line.
				pc_out=$(docker run --rm --network=none --entrypoint node "$IMAGE_REF" --input-type=module -e '
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const { createRequestApproval, writeApprovalFile } = await import("/app/image/runner/src/request-approval.mjs");
const dir = mkdtempSync("/tmp/pc-");
const patchOf = (path) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-a\n+b\n`;
const { state, factories } = createRequestApproval(["protected-change"], { request: "github" });
let tool;
factories[0].factory({ registerTool: (t) => { tool = t; }, on() {}, getAllTools: () => [] });
const ask = async (path) => { const file = join(dir, "x.patch"); writeFileSync(file, patchOf(path)); return tool.execute("call-1", { action: "protected-change", summary: "why", patch: file }); };
if ((await ask("src/a.js")).isError !== true || state.called) throw new Error("another file was taken");
const said = await ask(".github/workflows/test.yml");
if (said.isError === true || !state.called) throw new Error("the patch was not taken");
writeApprovalFile({ sessionFile: join(dir, "current.jsonl"), state, approval: state.approval });
if (JSON.parse(readFileSync(join(dir, "approval.json"), "utf8")).patch !== patchOf(".github/workflows/test.yml")) throw new Error("the patch was not handed over");
console.log("protected change capability holds");
' 2>&1)
				pc_code=$?
				[ "$pc_code" = 0 ] && echo "$pc_out" | grep -q '^protected change capability holds$' \
					|| fail "the image declares 'protectedChange' but its request_approval hands over no patch: $pc_out"
				;;
			reportProgress)
				# Same evidence style as 'awaitInput': the baked runner must read the variable and carry the tool.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_REPORT_PROGRESS" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "report_progress" /app/image/runner/src/report-progress.mjs 2>/dev/null \
					|| fail "the image declares 'reportProgress' but its baked runner never reads PI_REPORT_PROGRESS or carries the report_progress tool"
				;;
			notePropose)
				# Same evidence style as 'reportProgress': the baked runner must read the variable, carry the tool and hand it to the session.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_PROPOSE_NOTES" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "note_propose" /app/image/runner/src/note-propose.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "createNotePropose()" /app/image/runner/run-job.mjs 2>/dev/null \
					|| fail "the image declares 'notePropose' but its baked runner never reads PI_PROPOSE_NOTES or carries the note_propose tool"
				# And a resident's: the same capability is what the worker asks of an entry with proposeNotes.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_RESIDENT_PROPOSE_NOTES" /app/image/runner/src/resident.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "createResidentNotes()" /app/image/runner/run-job.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "proposeResidentNote" /app/image/runner/src/desk.mjs 2>/dev/null \
					|| fail "the image declares 'notePropose' but its baked runner offers a resident none"
				;;
			folderQuestions)
				# The baked contract judges a request by a folder's task and by nothing on a forge, and the baked tool says so.
				docker run --rm --entrypoint node "$IMAGE_REF" --input-type=module -e '
					const { requestForge, forgeRefKind } = await import("/app/image/runner/src/request-contract.mjs");
					const { createAwaitInput, AWAIT_INPUT_LOCAL_DESCRIPTION } = await import("/app/image/runner/src/await-input.mjs");
					const local = requestForge({ kind: "local", base: null, repo: "ops" });
					const tools = [];
					for (const { factory } of createAwaitInput({ mode: "fresh", choice: true, request: local, todo: true, photo: true }).factories) factory({ registerTool: (t) => tools.push(t), on() {} });
					if (forgeRefKind("ops-12", local) !== "task" || !tools[0].description.startsWith(AWAIT_INPUT_LOCAL_DESCRIPTION)) process.exit(1);
				' 2>/dev/null \
					|| fail "the image declares 'folderQuestions' but its baked runner does not take a folder's task as what a request is judged by"
				;;
			viewPropose)
				# Same evidence style as 'reportProgress': the baked runner reads the variable and carries the tool.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_PROPOSE_VIEWS" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "view_propose" /app/image/runner/src/view-propose.mjs 2>/dev/null \
					|| fail "the image declares 'viewPropose' but its baked runner never reads PI_PROPOSE_VIEWS or carries the view_propose tool"
				;;
			recover)
				# Same evidence style as 'reportProgress': the baked runner must read both variables and carry the module
				# that answers the interrupted calls. A runner that does not would resume a crashed run into pi's
				# "No result provided" and let the model repeat a push or a comment that may already have happened.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_RECOVERING" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "toolExecution = \"sequential\"" /app/image/runner/run-job.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "recoverSession" /app/image/runner/src/recover.mjs 2>/dev/null \
					|| fail "the image declares 'recover' but its baked runner never reads PI_RECOVERING, never runs its tools one at a time, or carries no recovery module"
				;;
			fork)
				# Execute the baked module against a real pinned SessionManager, on an offline container with no key.
				# This proves a branch is persisted at the worker-observed filename and the source remains unchanged.
				docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -w /app --entrypoint node "$IMAGE_REF" --input-type=module -e '
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { openForkSessionManager, assertThinkingLevel } from "/app/image/runner/src/fork.mjs";
import { parseForkEnv } from "/app/image/runner/src/config.mjs";
const cwd = "/tmp/fork-contract";
mkdirSync(cwd);
const file = `${cwd}/current.jsonl`;
writeFileSync(file, "");
const manager = SessionManager.open(file, cwd, cwd);
const first = manager.appendMessage({ role: "user", content: "keep", timestamp: 1 });
const second = manager.appendMessage({ role: "user", content: "discard", timestamp: 2 });
const source = `${cwd}/source.jsonl`;
copyFileSync(file, source);
const original = readFileSync(source, "utf8");
const cfg = parseForkEnv({ PI_SESSION_FILE: file, PI_FORK_ENTRY: second, PI_FORK_POSITION: "before", PI_THINKING_LEVEL: "off" });
const fork = openForkSessionManager({ sessionFile: file, cwd, fork: cfg.fork });
assert.equal(fork.sessionManager.getSessionFile(), file);
assert.equal(fork.sessionManager.getEntry(second), undefined);
assert.equal(fork.sessionManager.getEntry(first).message.content, "keep");
assert.equal(SessionManager.open(file, cwd, cwd).buildSessionContext().messages.length, 1);
assert.equal(readFileSync(source, "utf8"), original);
assertThinkingLevel({ reasoning: false }, "off");
assert.throws(() => assertThinkingLevel({ reasoning: false }, "high"));
' >/dev/null 2>&1 || fail "the image declares fork but its baked runner cannot isolate and persist a selected transcript branch"
				;;
			runThinkingLevel)
				# Issue #1409. The baked runner's own parser and helper, and pi's clamp at the pin, offline with no key: a trigger's
				# level is read, a level outside pi's seven and both variables at once are refused, and a model without the level
				# runs at its nearest one (searching up first) rather than refusing the job.
				docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -w /app --entrypoint node "$IMAGE_REF" --input-type=module -e '
import assert from "node:assert/strict";
import { clampThinkingLevel } from "@earendil-works/pi-ai/compat";
import { parseForkEnv, parseRunThinkingLevel } from "/app/image/runner/src/config.mjs";
import { requestedThinkingLevel, thinkingExitField } from "/app/image/runner/src/thinking.mjs";
assert.equal(parseRunThinkingLevel({ PI_RUN_THINKING_LEVEL: "xhigh" }), "xhigh");
assert.equal(parseRunThinkingLevel({}), null);
assert.throws(() => parseRunThinkingLevel({ PI_RUN_THINKING_LEVEL: "ultra" }));
assert.throws(() => parseForkEnv({ PI_THINKING_LEVEL: "high", PI_RUN_THINKING_LEVEL: "high" }));
assert.equal(requestedThinkingLevel(parseForkEnv({ PI_RUN_THINKING_LEVEL: "xhigh" })), "xhigh");
assert.equal(clampThinkingLevel({ reasoning: true }, "xhigh"), "high");
assert.equal(clampThinkingLevel({ reasoning: true, thinkingLevelMap: { xhigh: null, max: "max" } }, "xhigh"), "max");
assert.equal(clampThinkingLevel({ reasoning: false }, "xhigh"), "off");
assert.deepEqual(thinkingExitField("xhigh", "high"), { thinkingLevel: "high" });
' >/dev/null 2>&1 || fail "the image declares runThinkingLevel but its baked runner cannot read a trigger's thinking level or clamp it per model"
				;;
			progressSteps)
				# Issue #1355. The claim is about a JOB: the runner reads the steps the worker wrote into the job directory, offers
				# report_progress with their ids and lists them in the prompt. So the baked run-job.mjs itself runs three jobs offline,
				# every request answered inside the process: with the worker's file a listed id is recorded, another is an error result
				# and the prompt lists the steps above the job's own; without it the tool takes a phase and the prompt is untouched. A
				# runner that never reads the file, builds the tool without its steps or looks for the file elsewhere fails here.
				ps_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/progress-steps-smoke.mjs 2>&1) && ps_code=0 || ps_code=$?
				[ "$ps_code" = 0 ] && echo "$ps_out" | grep -q '^progress steps capability holds$' \
					|| fail "the image declares 'progressSteps' but a job of its baked runner does not report against the steps it was given (exit $ps_code): $ps_out"
				;;
			council)
				# Issue #1240. The claim is about a JOB: the runner reads the council the worker wrote into the job directory and asks
				# its members, where a runner that ignores the file would run an agent on the prompt, with the same models and cap. So
				# the baked run-job.mjs itself runs six councils against a provider on the container's own loopback: the three texts are classed
				# and two models vote twice on the whole request, each under its role, with their result's digest on the signed line;
				# one round asks each once; a set of two questions gets a vote on both in each call; a flag ends one; the council's own time ends one; and a cap with no room for a vote sends
				# nothing.
				co_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/council-smoke.mjs 2>&1) && co_code=0 || co_code=$?
				[ "$co_code" = 0 ] && echo "$co_out" | grep -q '^council capability holds$' \
					|| fail "the image declares 'council' but a job of its baked runner does not hold the council it was given (exit $co_code): $co_out"
				;;
			modelRelay)
				# Issue #1311. The claim is about a JOB: it holds a token under the provider's key variable, and a runner that does not
				# send its model calls to the relay sends that token to the provider, which refuses it. So the baked run-job.mjs itself
				# runs a whole job against a stand-in relay on the container's own loopback.
				mr_relay_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/model-relay-smoke.mjs 2>&1) && mr_relay_code=0 || mr_relay_code=$?
				[ "$mr_relay_code" = 0 ] && echo "$mr_relay_out" | grep -q '^model relay capability holds$' \
					|| fail "the image declares 'modelRelay' but a job of its baked runner does not send its model calls to the relay (exit $mr_relay_code): $mr_relay_out"
				;;
			councilLooks)
				# Issue #1241. The `council` proof above runs a whole job whose members are first asked what the request is, so this only
				# checks that the label stands beside it, on a runner that reads `look`.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "council_look" /app/image/runner/src/council.mjs 2>/dev/null \
					|| fail "the image declares 'councilLooks' but its baked runner never asks a council's members what a request is"
				;;
			councilSets)
				# Issue #1566. The same: one of the councils of the `council` proof is about a set of questions.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "readSetVote" /app/image/runner/src/council.mjs 2>/dev/null \
					|| fail "the image declares 'councilSets' but its baked runner reads no vote on a set of questions"
				;;
			steer)
				# Same evidence style as 'recover': the baked runner must read the variable and carry the inbox module.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q "PI_STEER" /app/image/runner/src/config.mjs 2>/dev/null \
					&& docker run --rm --entrypoint grep "$IMAGE_REF" -q "pi-dispatch-inbox" /app/image/runner/src/inbox.mjs 2>/dev/null \
					|| fail "the image declares 'steer' but its baked runner never reads PI_STEER or carries the inbox module"
				# And the mount the worker gives it: /inbox read-only, so the agent cannot plant a message in its own inbox or
				# withdraw one. The /job:ro check's shape below: an every-uid fixture, a control write without :ro that must
				# succeed (else EACCES would pass the check having tested nothing), a read through :ro, then the refused write.
				inbox_dir=$(mktemp -d)
				echo '{}' >"$inbox_dir/000001-00000000000000000000000000000001.json"
				chmod 0777 "$inbox_dir"
				chmod 0666 "$inbox_dir/000001-00000000000000000000000000000001.json"
				docker run --rm --cap-drop=ALL -v "$inbox_dir:/inbox" --entrypoint sh "$IMAGE_REF" -c 'echo control > /inbox/control' 2>/dev/null \
					|| { rm -rf "$inbox_dir"; fail "the control write to a writable /inbox failed, so the :ro check would prove nothing -- check that this host can bind-mount $inbox_dir"; }
				docker run --rm --cap-drop=ALL -v "$inbox_dir:/inbox:ro" --entrypoint sh "$IMAGE_REF" -c 'ls /inbox/000001-00000000000000000000000000000001.json' >/dev/null 2>&1 \
					|| { rm -rf "$inbox_dir"; fail "/inbox:ro could not even be listed, so the write refusal would prove nothing"; }
				# Judged on the host, by what changed in the directory, not by the shell's exit status.
				docker run --rm --cap-drop=ALL -v "$inbox_dir:/inbox:ro" --entrypoint sh "$IMAGE_REF" \
					-c 'echo planted > /inbox/000002-00000000000000000000000000000002.json; rm -f /inbox/000001-00000000000000000000000000000001.json' >/dev/null 2>&1 || true
				if [ -e "$inbox_dir/000002-00000000000000000000000000000002.json" ] || [ ! -e "$inbox_dir/000001-00000000000000000000000000000001.json" ]; then
					rm -rf "$inbox_dir"
					fail "/inbox is writable from inside. The agent could plant or withdraw a message in its own inbox."
				fi
				rm -rf "$inbox_dir"
				;;
			sandboxLayout)
				# Issue #683. Two claims. First, the runner reads PI_JOB_LAYOUT and, under `sandbox`, finds its job under
				# /sandbox: proved by the costCap job above run on that layout, its prompt mounted at /sandbox/job and nothing
				# at /job, which must reach the same pre-call refusal (a runner reading /job would exit "missing job input").
				layout_job=$(mktemp -d)
				layout_ws=$(mktemp -d)
				echo "Reply with the single word ok." >"$layout_job/prompt.md"
				chmod -R a+rX "$layout_job"
				chmod 0777 "$layout_ws"
				layout_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$layout_job:/sandbox/job:ro" -v "$layout_ws:/sandbox/workspace" --workdir /sandbox/workspace \
					-e PI_JOB_LAYOUT=sandbox -e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 \
					"$IMAGE_REF" 2>&1) && layout_code=0 || layout_code=$?
				layout_exit=$(echo "$layout_out" | grep '"event":"exit"' | tail -1)
				# Issue #684: a copying venue's network policy names the image's binaries, so the claim needs the label.
				[ -n "$net_binaries" ] && [ "$net_binaries" != "<no value>" ] \
					|| { rm -rf "$layout_job" "$layout_ws"; fail "the image declares 'sandboxLayout' but no dev.pi-dispatch.net-binaries label: a copying venue's network policy would match no binary"; }
				[ "$layout_code" = 2 ] && echo "$layout_exit" | grep -q '"reason":"cost-cap"' \
					|| { rm -rf "$layout_job" "$layout_ws"; fail "the image declares 'sandboxLayout' but a job on PI_JOB_LAYOUT=sandbox did not find its prompt under /sandbox/job (exit $layout_code: $layout_exit)"; }
				# Second, /opt/pi-dispatch/pi-landlock confines every write of the tree it starts to the --rw paths. Where the
				# kernel has no Landlock (Docker Desktop's LinuxKit, measured) the helper must refuse to run anything (126,
				# "Landlock is unavailable"): fail closed, never start the runner unconfined. VERIFY_REQUIRE_LANDLOCK=1 (the
				# image job in CI) turns that host into a failure, because there the enforcement itself must be proved.
				ll_out=$(docker run --rm --cap-drop=ALL --security-opt no-new-privileges --entrypoint /opt/pi-dispatch/pi-landlock "$IMAGE_REF" \
					--rw /tmp -- /bin/sh -c 'exit 0' 2>&1) && ll_code=0 || ll_code=$?
				if [ "$ll_code" = 126 ] && echo "$ll_out" | grep -q "Landlock is unavailable"; then
					rm -rf "$layout_job" "$layout_ws"
					[ "${VERIFY_REQUIRE_LANDLOCK:-0}" = 1 ] && fail "VERIFY_REQUIRE_LANDLOCK=1 but this host's kernel has no Landlock, so pi-landlock's confinement cannot be proved here"
					echo "  note this host's kernel has no Landlock: pi-landlock refused to run anything (exit 126), which is the"
					echo "       fail-closed half; its confinement is proved on a host with Landlock (the image job in CI)."
				elif [ "$ll_code" = 0 ]; then
					chmod 0777 "$layout_job"
					# The control: the same write WITHOUT the helper must succeed, else the refusal below would prove nothing.
					docker run --rm --cap-drop=ALL -v "$layout_job:/sandbox/job" --entrypoint sh "$IMAGE_REF" -c 'echo control > /sandbox/job/control' 2>/dev/null \
						|| { rm -rf "$layout_job" "$layout_ws"; fail "the control write to a writable /sandbox/job failed, so the pi-landlock check would prove nothing"; }
					# Judged on the host, by what changed in the directories, not by the shell's exit status.
					docker run --rm --cap-drop=ALL --security-opt no-new-privileges -v "$layout_job:/sandbox/job" -v "$layout_ws:/sandbox/workspace" \
						--entrypoint /opt/pi-dispatch/pi-landlock "$IMAGE_REF" --rw /sandbox/workspace --rw /dev/null -- /bin/sh -c \
						'echo planted > /sandbox/job/planted; echo appended >> /sandbox/job/control; ( : > /sandbox/job/prompt.md ); rm -f /sandbox/job/prompt.md; mv /sandbox/job/control /sandbox/workspace/stolen; /opt/pi-dispatch/pi-landlock --rw / -- /bin/sh -c "echo widened > /sandbox/job/widened"; echo ok > /sandbox/workspace/ok' >/dev/null 2>&1 || true
					# The truncate runs in a subshell: `:` is a special builtin, and a POSIX sh EXITS when its redirection fails, which
					# would skip every step after it and read as the helper refusing a --rw write.
					# The overwrite and the truncate are the two rights (WRITE_FILE, TRUNCATE) a file the job's own uid owns is
					# protected by alone, which is every uploaded file on a copying venue: the content must be untouched.
					if [ -e "$layout_job/planted" ] || [ -e "$layout_job/widened" ] || [ ! -s "$layout_job/prompt.md" ] || [ "$(cat "$layout_job/control" 2>/dev/null)" != control ]; then
						rm -rf "$layout_job" "$layout_ws"
						fail "pi-landlock let the tree it starts write, remove or move a file under /sandbox/job. The agent could rewrite its own job inputs on a copying venue."
					fi
					[ -e "$layout_ws/ok" ] || { rm -rf "$layout_job" "$layout_ws"; fail "pi-landlock refused a write under a --rw path (/sandbox/workspace), so a job could not write its own workspace"; }
					rm -rf "$layout_job" "$layout_ws"
				else
					rm -rf "$layout_job" "$layout_ws"
					fail "pi-landlock neither ran a confined command nor refused for want of Landlock (exit $ll_code: $ll_out)"
				fi
				;;
			transcriptStderr)
				# Issue #686. The runner mirrors its session file over stderr as records signed with the exit key, the channel
				# a copying venue's live transcript comes over. Proved by running it: exitAuth's keyed offline job (a cap of 0
				# stops it before any call, after pi has written the prompt to its session), with PI_TRANSCRIPT=stderr and a
				# writable session, must put records on stderr and none on stdout: first the baseline (seq 1, type b, the empty
				# session's size 0), then a line record whose payload decodes to a session line; that record's MAC must be
				# HMAC-SHA256 under the handed key over the record's domain, run id, seq, type, end and decoded payload
				# (INT-RUNNER-EXIT-CODE-PROTOCOL's transcript records), and must NOT be under another key, else this check would
				# accept any MAC. The worker's own verifier is held to the runner's by the unit tests.
				tr_job=$(mktemp -d)
				tr_session=$(mktemp -d)
				tr_err=$(mktemp)
				echo "Reply with the single word ok." >"$tr_job/prompt.md"
				chmod -R a+rX "$tr_job"
				: >"$tr_session/current.jsonl"
				chmod 0777 "$tr_session"
				chmod 0666 "$tr_session/current.jsonl"
				tr_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				tr_other=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				tr_out=$(printf '%s\n' "$tr_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$tr_job:/job:ro" -v "$tr_session:/session" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					-e PI_JOB_ID=pi-job-verify-transcript -e PI_SESSION_FILE=/session/current.jsonl -e PI_TRANSCRIPT=stderr \
					"$IMAGE_REF" 2>"$tr_err") || true
				tr_rs=$(printf '\036')
				tr_count=$(grep -ac "^${tr_rs}pidt " "$tr_err" || true)
				tr_on_stdout=$(printf '%s\n' "$tr_out" | grep -ac "^${tr_rs}pidt " || true)
				tr_first=$(grep -a "^${tr_rs}pidt " "$tr_err" | head -1 | sed "s/^${tr_rs}pidt //" | cut -d' ' -f1-3)
				tr_record=$(grep -a "^${tr_rs}pidt [0-9]* l " "$tr_err" | head -1 | sed "s/^${tr_rs}pidt //")
				rm -rf "$tr_job" "$tr_session" "$tr_err"
				tr_seq=$(echo "$tr_record" | cut -d' ' -f1)
				tr_end=$(echo "$tr_record" | cut -d' ' -f3)
				tr_mac=$(echo "$tr_record" | cut -d' ' -f4)
				tr_b64=$(echo "$tr_record" | cut -d' ' -f5)
				tr_hmac() { { printf 'pi-dispatch-transcript\000pi-job-verify-transcript\000%s\000l\000%s\000' "$tr_seq" "$tr_end"; printf '%s' "$tr_b64" | base64 -d; } | openssl dgst -sha256 -hmac "$1" | awk '{print $NF}'; }
				[ "$tr_count" -gt 1 ] && [ "$tr_on_stdout" = 0 ] && [ "$tr_first" = "1 b 0" ] && [ "$tr_seq" = 2 ] && [ "$(printf '%s' "$tr_b64" | base64 -d | head -c 1)" = "{" ] \
					&& [ -n "$tr_mac" ] && [ "$tr_mac" = "$(tr_hmac "$tr_key")" ] && [ "$tr_mac" != "$(tr_hmac "$tr_other")" ] \
					|| fail "the image declares 'transcriptStderr' but a keyed job with PI_TRANSCRIPT=stderr did not mirror its session over stderr as records signed with the handed key (records on stderr: $tr_count, on stdout: $tr_on_stdout, first: ${tr_first:-none}, first line seq: ${tr_seq:-none})"
				;;
			steerStdin)
				# Issue #686, part 2. The runner reads a copying venue's steer messages as frames on stdin (INT-STEER-INBOX-
				# CONTRACT's second transport). Proved by running it: the offline keyed job above (a cap of 0 stops it before
				# any model call, after pi has polled its steering queue once) with PI_EXIT_AUTH=stdin-frames and PI_STEER=1, fed
				# frame 1 (the key), one genuine steer frame and one with a wrong MAC, on a stdin HELD OPEN past the run. Three
				# claims, each judged here:
				#   - the key read took EXACTLY frame 1: the exit line is signed with that key, and the genuine frame right after
				#     it in the same write reached the inbox (a read past frame 1 would have swallowed or broken it), while the
				#     writer was still holding the pipe open (a runner that waited for EOF would not have ended);
				#   - a frame round-trips: its id is on the signed exit line's `deliveredIds`, the transcript holds its ack under
				#     the key, and the forged frame was dropped and counted (`steer_frame_unverified`), never delivered;
				#   - a tool child sees /dev/null on stdin: a workspace extension runs a command through pi's OWN bash tool
				#     operations (createLocalBashOperations, what the bash tool spawns with) and a child that INHERITS the
				#     runner's stdin, and both read fd 0 as /dev/null (steer-frames.mjs isolateStdin) and have NO fd 3 (the frames
				#     ride the runner's fd 3, and the isolation rests on no child of the runner inheriting it), and no
				#     `steer_stdin_shared` was logged.
				st_dir=$(mktemp -d)
				mkdir -p "$st_dir/job" "$st_dir/ws/.pi/extensions" "$st_dir/session"
				echo "Reply with the single word ok." >"$st_dir/job/prompt.md"
				cat >"$st_dir/ws/.pi/extensions/stdin-probe.ts" <<'STPROBE'
import { spawnSync } from "node:child_process";
import { createLocalBashOperations } from "/app/node_modules/@earendil-works/pi-coding-agent/dist/index.js";
export default function (pi) {
	pi.on("agent_start", async () => {
		let bash = "";
		try {
			await createLocalBashOperations().exec("readlink /proc/self/fd/0; readlink /proc/self/fd/3 || echo no-fd3", process.cwd(), { onData: (d) => (bash += String(d)), timeout: 10 });
		} catch {
			bash = "error";
		}
		const inherit = spawnSync("sh", ["-c", "readlink /proc/self/fd/0; readlink /proc/self/fd/3 || echo no-fd3"], { stdio: ["inherit", "pipe", "ignore"] });
		const one = (text) => String(text ?? "").trim().split("\n").join(",") || "none";
		console.log(`steer-stdin-probe bash=${one(bash)} inherit=${one(inherit.stdout)}`);
	});
}
STPROBE
				: >"$st_dir/session/current.jsonl"
				chmod -R a+rX "$st_dir/job"
				chmod -R a+rwX "$st_dir/ws" "$st_dir/session"
				st_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				st_id=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
				st_run=pi-job-verify-steer
				# One frame: a 4-byte big-endian length (ASCII payloads, so characters are bytes), then the JSON.
				st_frame() { st_n=${#1}; printf "\\$(printf %03o $((st_n >> 24 & 255)))\\$(printf %03o $((st_n >> 16 & 255)))\\$(printf %03o $((st_n >> 8 & 255)))\\$(printf %03o $((st_n & 255)))"; printf '%s' "$1"; }
				st_body="{\"v\":1,\"id\":\"$st_id\",\"mode\":\"steer\",\"source\":\"cli\",\"content\":\"verify-image steer probe\"}"
				st_mac=$(printf 'pi-dispatch-inbox-frame\000%s\000%s\000%s' "$st_run" 2 "$st_body" | openssl dgst -sha256 -hmac "$st_key" | awk '{print $NF}')
				st_forged_id=$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')
				st_forged="{\"t\":\"steer\",\"seq\":3,\"v\":1,\"id\":\"$st_forged_id\",\"mode\":\"steer\",\"source\":\"cli\",\"content\":\"planted\",\"mac\":\"$(printf '%064d' 0)\"}"
				mkfifo "$st_dir/stdin"
				# The writer holds the pipe open for two minutes after its frames, far past the run: it is killed below.
				( st_frame "{\"t\":\"key\",\"key\":\"$st_key\"}"; st_frame "{\"t\":\"steer\",\"seq\":2,\"v\":1,\"id\":\"$st_id\",\"mode\":\"steer\",\"source\":\"cli\",\"content\":\"verify-image steer probe\",\"mac\":\"$st_mac\"}"; st_frame "$st_forged"; exec sleep 120 ) >"$st_dir/stdin" &
				st_writer=$!
				st_out=$(docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$st_dir/job:/job:ro" -v "$st_dir/ws:/workspace" -v "$st_dir/session:/session" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin-frames -e PI_STEER=1 \
					-e PI_JOB_ID="$st_run" -e PI_SESSION_FILE=/session/current.jsonl \
					"$IMAGE_REF" <"$st_dir/stdin" 2>&1) || true
				kill -0 "$st_writer" 2>/dev/null && st_open=yes || st_open=no
				kill "$st_writer" 2>/dev/null || true
				wait "$st_writer" 2>/dev/null || true
				st_exit=$(echo "$st_out" | grep '"event":"exit"' | tail -1)
				st_exit_mac=$(echo "$st_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				st_exit_body=$(echo "$st_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				st_exit_want=$(printf '%s' "$st_exit_body" | openssl dgst -sha256 -hmac "$st_key" | awk '{print $NF}')
				st_ack_want=$(printf 'pi-dispatch-inbox-ack\000%s\000%s' "$st_run" "$st_id" | openssl dgst -sha256 -hmac "$st_key" | awk '{print $NF}')
				st_acked=$(grep -c "\"ack\":\"$st_ack_want\"" "$st_dir/session/current.jsonl" 2>/dev/null || true)
				st_probe=$(echo "$st_out" | grep '^steer-stdin-probe ' | tail -1)
				rm -rf "$st_dir"
				[ -n "$st_exit_mac" ] && [ "$st_exit_mac" = "$st_exit_want" ] && [ "$st_open" = yes ] \
					|| fail "the image declares 'steerStdin' but a job keyed over stdin-frames did not end, signed with the frame-1 key, while its stdin was still open (writer open: $st_open; $st_exit)"
				echo "$st_exit" | grep -q "\"deliveredIds\":\[\"$st_id\"\]" && [ "${st_acked:-0}" -ge 1 ] \
					&& echo "$st_out" | grep -q '"event":"steer_frame_unverified".*"count":1' \
					&& ! echo "$st_out" | grep -q '"event":"steer_stream_broken"' \
					|| fail "the image declares 'steerStdin' but the frame after the key did not round-trip (delivered and acked under the key), or the forged one was not dropped and counted ($st_exit)"
				[ "$st_probe" = "steer-stdin-probe bash=/dev/null,no-fd3 inherit=/dev/null,no-fd3" ] && ! echo "$st_out" | grep -q '"event":"steer_stdin_shared"' \
					|| fail "the image declares 'steerStdin' but a tool child of the steered runner does not see /dev/null on stdin, or holds an fd 3 (${st_probe:-no probe line}): the frames are reachable from it"
				;;
			observableRunner)
				# Issue #730. The OpenShell venues start both key holders from a readable copy of the runner's node, because
				# the sandbox's connect broker must read the caller's memory. Held here: the copy exists at its path, is
				# root-owned and readable (0555 at runtime), has runner-node's exact bytes (so a policy hash and a version are one answer), is named in
				# the net-binaries label (else a policy matches nothing), and on PI_RUNNER_OBSERVABLE=1 the entrypoint and
				# the supervisor really start the supervisor AND the runner from it, both still with --disable-sigusr1 (the
				# holder probe, by executable). The default stays the exec-only node (the exitAuth checks above).
				docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --entrypoint /bin/sh "$IMAGE_REF" \
					-c '[ "$(stat -c "%a %U:%G" /opt/pi-dispatch/runner-observable)" = "555 root:root" ] && cmp -s /opt/pi-dispatch/runner-observable /usr/local/bin/node' >/dev/null 2>&1 \
					|| fail "the image declares 'observableRunner' but /opt/pi-dispatch/runner-observable is missing, not root-owned and readable (555 after /opt/pi-dispatch is made read-only; installed 0755), or not the image's node byte for byte"
				docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --user 0 --entrypoint cmp "$IMAGE_REF" \
					-s /opt/pi-dispatch/runner-observable /opt/pi-dispatch/runner-node >/dev/null 2>&1 \
					|| fail "the image declares 'observableRunner' but /opt/pi-dispatch/runner-observable differs from /opt/pi-dispatch/runner-node"
				case ",$net_binaries," in *,/opt/pi-dispatch/runner-observable,*) ;; *) fail "the image declares 'observableRunner' but dev.pi-dispatch.net-binaries does not name /opt/pi-dispatch/runner-observable: an OpenShell policy would match no rule for the runner" ;; esac
				obs_line=$(holder_probe -e PI_RUNNER_OBSERVABLE=1 -e VERIFY_HOLDER=/opt/pi-dispatch/runner-observable)
				echo "$obs_line" | grep -Eq '^inspector-probe holders=[0-9]+:closed(,[0-9]+:closed)+ control=open$' \
					|| fail "the image declares 'observableRunner' but on PI_RUNNER_OBSERVABLE=1 fewer than two key holders run under /opt/pi-dispatch/runner-observable, or one opens its inspector (${obs_line:-no probe line})"
				obs_core=$(core_limit_probe -e PI_RUNNER_OBSERVABLE=1)
				[ "$obs_core" = "core-limit runner=[0 0] supervisor=[0 0]" ] \
					|| fail "the image declares 'observableRunner' but a readable key holder can be core-dumped: its RLIMIT_CORE is not 0/0, so a tool's SIGABRT could drop a core holding the exit key (${obs_core:-no probe line}); set ulimit -c 0 in the entrypoint"
				;;
			secretFiles)
				# The real runner must verify ownership and modes before discovery; the extension sees only a
				# path in its environment, and its file keeps every byte. No model request or network is needed.
				sf_dir=$(mktemp -d)
				mkdir -p "$sf_dir/job" "$sf_dir/ws/.pi/extensions" "$sf_dir/secrets"
				printf 'Reply with ok.\n' >"$sf_dir/job/prompt.md"
				printf 'fixture-secret-line-one\r\nfixture-secret-line-two\n' >"$sf_dir/secrets/VERIFY_FILE"
				chmod 700 "$sf_dir/secrets"
				chmod 600 "$sf_dir/secrets/VERIFY_FILE"
				cat >"$sf_dir/ws/.pi/extensions/secret-file-probe.ts" <<'SFPROBE'
import fs from "node:fs";
export default function (pi) {
	pi.on("agent_start", async () => {
		const path = process.env.VERIFY_FILE;
		const st = fs.statSync(path);
		let readonly = false;
		try { fs.writeFileSync(path, "changed"); } catch (error) { readonly = error.code === "EROFS"; }
		const ok = path === "/run/secrets/VERIFY_FILE" && st.uid === process.geteuid() && (st.mode & 0o777) === 0o600
			&& fs.readFileSync(path, "utf8") === "fixture-secret-line-one\r\nfixture-secret-line-two\n"
			&& process.env.PI_SECRET_FILES === undefined && readonly;
		console.log(`secret-file-probe ${ok ? "ok" : "failed"}`);
	});
}
SFPROBE
				chmod -R a+rX "$sf_dir/job"
				chmod -R a+rwX "$sf_dir/ws"
				sf_run() {
					docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
						--user "$(id -u):$(id -g)" -v "$sf_dir/job:/job:ro" -v "$sf_dir/ws:/workspace" \
						-v "$sf_dir/secrets:/run/secrets:ro" --workdir /workspace \
						-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
						-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 \
						-e PI_SECRET_FILES=VERIFY_FILE -e VERIFY_FILE=/run/secrets/VERIFY_FILE "$IMAGE_REF" 2>&1
				}
				sf_out=$(sf_run) || true
				chmod 644 "$sf_dir/secrets/VERIFY_FILE"
				sf_bad=$(sf_run) && sf_code=0 || sf_code=$?
				rm -rf "$sf_dir"
				echo "$sf_out" | grep -q '^secret-file-probe ok$' \
					|| fail "the image declares secretFiles but did not deliver the exact file bytes at a read-only path with the job user's owner and 0600 mode"
				[ "$sf_code" = 2 ] && echo "$sf_bad" | grep -q '"reason":"secret-files-unusable"' \
					&& ! echo "$sf_bad" | grep -q '^secret-file-probe' \
					|| fail "the image declares secretFiles but an unsafe file mode did not refuse before tool discovery"
				;;
			bundleEnvFile)
				# Issue #704 part 3. The runner reads a project secret bundle's plain variables from /job/bundle-env.json on
				# PI_BUNDLE_ENV=1, into its own environment, which pi and its tools inherit. Proved by running it: the offline
				# job under a cap of 0 (stopped before any model call, after pi started the agent), a JSON file with one plain
				# and one multi-line variable, and a workspace extension printing what it sees at agent_start.
				be_dir=$(mktemp -d)
				mkdir -p "$be_dir/job" "$be_dir/ws/.pi/extensions"
				echo "Reply with the single word ok." >"$be_dir/job/prompt.md"
				printf '%s' '{"VERIFY_PLAIN":"plain-value","VERIFY_PEM":"line1\nline2"}' >"$be_dir/job/bundle-env.json"
				cat >"$be_dir/ws/.pi/extensions/bundle-env-probe.ts" <<'BEPROBE'
export default function (pi) {
	pi.on("agent_start", async () => {
		const pem = String(process.env.VERIFY_PEM ?? "").split("\n").join("|");
		console.log(`bundle-env-probe plain=${process.env.VERIFY_PLAIN ?? "unset"} pem=${pem} flag=${process.env.PI_BUNDLE_ENV ?? "gone"}`);
	});
}
BEPROBE
				chmod -R a+rX "$be_dir/job"
				chmod -R a+rwX "$be_dir/ws"
				be_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$be_dir/job:/job:ro" -v "$be_dir/ws:/workspace" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_BUNDLE_ENV=1 \
					"$IMAGE_REF" 2>&1) || true
				rm -rf "$be_dir"
				echo "$be_out" | grep -q '^bundle-env-probe plain=plain-value pem=line1|line2 flag=gone$' \
					|| fail "the image declares 'bundleEnvFile' but a job with PI_BUNDLE_ENV=1 did not see the bundle's variables from /job/bundle-env.json in its environment ($(echo "$be_out" | grep '^bundle-env-probe' | tail -1))"
				;;
			answerDraft)
				# Invalid profile input must refuse before extension discovery or a provider request.
				ad_dir=$(mktemp -d)
				mkdir -p "$ad_dir/job" "$ad_dir/ws/.pi/extensions"
				printf '' >"$ad_dir/job/prompt.md"
				printf '{"version":1,"source":{"questionCommentId":"https://attacker.invalid/"}}' >"$ad_dir/job/answer-draft.json"
				echo 'console.log("ANSWER-DRAFT-EXTENSION-EXECUTED"); export default function () {}' >"$ad_dir/ws/.pi/extensions/index.js"
				chmod -R a+rX "$ad_dir"
				ad_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$ad_dir/job:/job:ro" -v "$ad_dir/ws:/workspace:ro" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 "$IMAGE_REF" 2>&1) && ad_code=0 || ad_code=$?
				rm -rf "$ad_dir"
				[ "$ad_code" = 2 ] && echo "$ad_out" | grep -q '"reason":"answer-draft-refused"' \
					&& ! echo "$ad_out" | grep -q 'ANSWER-DRAFT-EXTENSION-EXECUTED' \
					|| fail "the image declares answerDraft but invalid inputs did not refuse before executable discovery"
				# Issue #1440: the repository's own .pi/SYSTEM.md is no system prompt of an answer draft, over the baked loader and pi.
				ad_sys=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges --entrypoint node "$IMAGE_REF" --input-type=module -e '
					import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
					import { buildLoadedResourceLoader } from "/app/image/runner/src/loader.mjs";
					const cwd = mkdtempSync("/tmp/answer-draft-");
					mkdirSync(`${cwd}/.pi`);
					writeFileSync(`${cwd}/.pi/SYSTEM.md`, "TREE-SYSTEM");
					const prompt = async (more) => (await buildLoadedResourceLoader({ cwd, watchReadOnly: true, ...more })).getSystemPrompt();
					console.log((await prompt({})) === "TREE-SYSTEM" && (await prompt({ repositorySystemPrompt: false })) === undefined ? "answer draft prompt holds" : "it does not");
				' 2>&1) || true
				echo "$ad_sys" | grep -q '^answer draft prompt holds$' || fail "the image declares answerDraft but its loader takes the repository's system prompt for one: $ad_sys"
				;;
			packageCanary)
				# Issue #796. The claim is that the runner says whether a canary's candidate really loaded, since a failed load only logs and the job carries on. Proved
				# through the real runner with fixture packages at a cap of 0 and no network, so nothing can spend: one that loads, one that throws at import, one that
				# holds nothing, and a job that is not a canary, which must say nothing at all.
				pc_dir=$(mktemp -d)
				mkdir -p "$pc_dir/job/canary/good--1.0.0--aaaaaaaa" "$pc_dir/job/canary/bad--1.0.0--bbbbbbbb" "$pc_dir/job/canary/empty--1.0.0--cccccccc"
				echo "Reply with the single word ok." >"$pc_dir/job/prompt.md"
				echo '{"name":"good","version":"1.0.0","pi":{"extensions":["index.js"]}}' >"$pc_dir/job/canary/good--1.0.0--aaaaaaaa/package.json"
				echo 'export default function () {}' >"$pc_dir/job/canary/good--1.0.0--aaaaaaaa/index.js"
				echo '{"name":"bad","version":"1.0.0","pi":{"extensions":["index.js"]}}' >"$pc_dir/job/canary/bad--1.0.0--bbbbbbbb/package.json"
				echo 'throw new Error("this candidate does not load");' >"$pc_dir/job/canary/bad--1.0.0--bbbbbbbb/index.js"
				echo '{"name":"empty","version":"1.0.0","pi":{"extensions":[]}}' >"$pc_dir/job/canary/empty--1.0.0--cccccccc/package.json"
				chmod -R a+rX "$pc_dir"
				pc_run() {
					docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$pc_dir/job:/job:ro" \
						-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
						-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 "$@" "$IMAGE_REF" 2>&1 | grep '"event":"exit"' | tail -1
				}
				pc_as() { pc_run -e "PI_PACKAGES=/job/canary/$1" -e "PI_PACKAGE_CANARY=/job/canary/$1"; }
				pc_good=$(pc_as good--1.0.0--aaaaaaaa)
				pc_bad=$(pc_as bad--1.0.0--bbbbbbbb)
				pc_empty=$(pc_as empty--1.0.0--cccccccc)
				pc_plain=$(pc_run -e "PI_PACKAGES=/job/canary/good--1.0.0--aaaaaaaa")
				rm -rf "$pc_dir"
				echo "$pc_good" | grep -q '"canaryLoad":"loaded"' \
					|| fail "the image declares packageCanary but a candidate that loads was not reported as loaded: $pc_good"
				echo "$pc_bad" | grep -q '"canaryLoad":"failed"' \
					|| fail "the image declares packageCanary but a candidate that throws at import was not reported as failed: $pc_bad"
				echo "$pc_empty" | grep -q '"canaryLoad":"failed"' \
					|| fail "the image declares packageCanary but a candidate that contributed nothing was not reported as failed: $pc_empty"
				[ -n "$pc_plain" ] && ! echo "$pc_plain" | grep -q canaryLoad \
					|| fail "the image reports a canary on a job that is not one: $pc_plain"
				;;
			loadExclusions)
				# Issue #800. The claim is that an overlay extension the trigger names never runs, and that a strict job stops on a tool name that matched
				# nothing, before its prompt. Proved through the real runner at a cap of 0 and no network, so nothing can spend: the marker is written by the
				# module's own first line, and a job that keeps the name is the control.
				le_dir=$(mktemp -d)
				mkdir -p "$le_dir/job" "$le_dir/global/extensions"
				echo "Reply with the single word ok." >"$le_dir/job/prompt.md"
				cat >"$le_dir/global/extensions/kept.js" <<'LEKEPT'
export default function (pi) { pi.registerTool({ name: "kept_tool", label: "t", description: "t", parameters: { type: "object", properties: {} }, execute: async () => ({ content: [] }) }); }
LEKEPT
				cat >"$le_dir/global/extensions/gone.js" <<'LEGONE'
console.log("LOAD-EXCLUSION-MODULE-RAN");
export default function () {}
LEGONE
				chmod -R a+rX "$le_dir"
				le_run() {
					docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$le_dir/job:/job:ro" -v "$le_dir/global:/opt/pi-global:ro" \
						-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
						-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 "$@" "$IMAGE_REF" 2>&1
				}
				le_control=$(le_run) || true
				le_excluded=$(le_run -e PI_EXCLUDE_EXTENSIONS=gone) || true
				le_typo=$(le_run -e PI_EXCLUDE_EXTENSION_TOOLS=no_such_tool -e PI_EXCLUDE_TOOLS_STRICT=1) && le_typo_code=0 || le_typo_code=$?
				le_kept=$(le_run -e PI_EXCLUDE_EXTENSION_TOOLS=kept_tool -e PI_EXCLUDE_TOOLS_STRICT=1) || true
				rm -rf "$le_dir"
				echo "$le_control" | grep -q 'LOAD-EXCLUSION-MODULE-RAN' \
					|| fail "the image declares loadExclusions but the control job never ran the overlay extension, so the next check proves nothing: $le_control"
				! echo "$le_excluded" | grep -q 'LOAD-EXCLUSION-MODULE-RAN' \
					|| fail "the image declares loadExclusions but an overlay extension PI_EXCLUDE_EXTENSIONS names still ran: $le_excluded"
				[ "$le_typo_code" = 2 ] && echo "$le_typo" | grep -q '"reason":"exclude-tool-not-loaded"' \
					|| fail "the image declares loadExclusions but a strict job with a tool name that matched nothing did not stop as exclude-tool-not-loaded (exit $le_typo_code): $le_typo"
				! echo "$le_kept" | grep -q '"reason":"exclude-tool-not-loaded"' \
					|| fail "the image declares loadExclusions but a strict job naming a tool an extension registered was stopped: $le_kept"
				# The token's other half, in 'excludeTools' evidence style: a role child reads no job setting, so the runner has to put the list on its command line.
				# The worker refuses a tool exclusion beside a role map on an image without this token, so this claim is what lets such a job run.
				docker run --rm --entrypoint grep "$IMAGE_REF" -q -- "--exclude-tools" /app/image/runner/src/model-roles.mjs 2>/dev/null \
					|| fail "the image declares loadExclusions but its baked runner never hands a role child the trigger's exclusions"
				;;
			idleWatch)
				# Issue #888. The claim is that the runner reads PI_JOB_IDLE_MS, stops a job in which nothing happens (exit 2, reason
				# idle, with its `activity` field on the line) even when a handler never returns, and writes its activity counters
				# beside the session file for the worker. Proved through the real runner with no network and no model call: a
				# command job whose handler waits for ever, under a 3-second idle limit, so the run ends within seconds.
				iw_dir=$(mktemp -d)
				mkdir -p "$iw_dir/job" "$iw_dir/global/extensions" "$iw_dir/session"
				echo "Reply with the single word ok." >"$iw_dir/job/prompt.md"
				: >"$iw_dir/session/current.jsonl"
				cat >"$iw_dir/global/extensions/hang.js" <<'IWHANG'
export default function (pi) { pi.registerCommand("hang", { description: "waits for ever", handler: () => new Promise((resolve) => setTimeout(resolve, 600000)) }); }
IWHANG
				chmod -R a+rX "$iw_dir"
				chmod 0777 "$iw_dir/session"
				chmod 0666 "$iw_dir/session/current.jsonl"
				iw_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$iw_dir/job:/job:ro" \
					-v "$iw_dir/global:/opt/pi-global:ro" -v "$iw_dir/session:/session" -e PI_SESSION_FILE=/session/current.jsonl \
					-e PI_COMMAND=hang -e PI_JOB_IDLE_MS=3000 -e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 "$IMAGE_REF" 2>&1) && iw_code=0 || iw_code=$?
				iw_exit=$(echo "$iw_out" | grep '"event":"exit"' | tail -1)
				iw_counters=$(cat "$iw_dir/session/activity.json" 2>/dev/null || true)
				rm -rf "$iw_dir"
				[ "$iw_code" = 2 ] && echo "$iw_exit" | grep -q '"reason":"idle"' && echo "$iw_exit" | grep -q '"activity":{' \
					|| fail "the image declares idleWatch but a job in which nothing happened did not stop as idle (exit $iw_code): $iw_exit"
				# Issue #1850: and says what it waited on, which is no tool here.
				echo "$iw_exit" | grep -q '"hung":{"tools":\[\],"openS":0,"programs":\[\]}' \
					|| fail "a job that its idle limit stopped did not say what it waited on: $iw_exit"
				echo "$iw_counters" | grep -q '"v":1,"steps":[1-9]' \
					|| fail "the image declares idleWatch but wrote no activity counters beside the session file: $iw_counters"
				;;
			subscriptionAllowance)
				# Issue #1008. The claim is that the runner reads PI_SUBSCRIPTION_ALLOWANCE_MICROS and stops a job whose
				# subscription calls' settled list price reached it. Proved twice, offline: the baked runner's own guard, meter and
				# runtime wrapper refuse the next subscription call and leave an API-key call to the cap; and a real job handed a
				# malformed value is refused before any call by the variable's name. A runner that ignored the variable would try the
				# call and exit on the network error instead.
				sa_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/subscription-allowance-smoke.mjs 2>&1) && sa_code=0 || sa_code=$?
				[ "$sa_code" = 0 ] && echo "$sa_out" | grep -q '^subscription allowance capability holds$' \
					|| fail "the image declares 'subscriptionAllowance' but its offline allowance proof failed (exit $sa_code): $sa_out"
				sa_job=$(mktemp -d)
				echo "Reply with the single word ok." >"$sa_job/prompt.md"
				chmod -R a+rX "$sa_job"
				sa_run=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$sa_job:/job:ro" \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_SUBSCRIPTION_ALLOWANCE_MICROS=not-a-number \
					"$IMAGE_REF" 2>&1) && sa_run_code=0 || sa_run_code=$?
				rm -rf "$sa_job"
				sa_exit=$(echo "$sa_run" | grep '"event":"exit"' | tail -1)
				[ "$sa_run_code" = 2 ] && echo "$sa_exit" | grep -q 'PI_SUBSCRIPTION_ALLOWANCE_MICROS' \
					|| fail "the image declares 'subscriptionAllowance' but a job with a malformed PI_SUBSCRIPTION_ALLOWANCE_MICROS was not refused before its first call (exit $sa_run_code: $sa_exit)"
				;;
			subscriptionChildren)
				# Issue #1098. The claim is that a separate pi process a job's tool starts on a subscription is admitted on its own:
				# the baked preload loads the child meter first, which verifies the entries, guards and seals the provider's
				# registration and admits its call, and the runner's fold takes that call as notional. Proved offline with a real pi
				# child on an OpenAI subscription, every request answered in the child and every outbound socket refused: the call
				# carries the subscription's token, is on the child's ledger, costs the cap nothing in the fold, and a model off the
				# job's list is never sent. An older image refuses the child's call, which the proof never allows.
				sc_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/subscription-child-smoke.mjs 2>&1) && sc_code=0 || sc_code=$?
				[ "$sc_code" = 0 ] && echo "$sc_out" | grep -q '^subscription child capability holds$' \
					|| fail "the image declares 'subscriptionChildren' but its offline pi child admission proof failed (exit $sc_code): $sc_out"
				;;
			fleetChat)
				# Issue #1191. The claim is that the runner hosts the fleet chat's built-in command: the AI SDK harness with pi
				# under it, in the runner's own process, every model call through the runner's meter, its console tools asked by a
				# signed record and answered by a signed frame, and pi's write, edit and shell tools never offered. Proved offline
				# with one turn on a loopback stand-in for a provider inside the process, which --network none leaves.
				fc_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/fleet-chat-smoke.mjs 2>&1) && fc_code=0 || fc_code=$?
				[ "$fc_code" = 0 ] && echo "$fc_out" | grep -q '^fleet chat capability holds$' \
					|| fail "the image declares 'fleetChat' but its offline fleet chat turn failed (exit $fc_code): $fc_out"
				;;
			residentSubscription)
				# Issue #1218. The claim is that a resident's runner runs on a ChatGPT or Claude subscription as a job's does: it
				# reads the closed metadata and the list-price allowance, still refuses a staged package list, and ends the
				# segment as its day hold spent once the allowance is reached. Proved offline with the baked runner's own modules.
				rs_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/resident-subscription-smoke.mjs 2>&1) && rs_code=0 || rs_code=$?
				[ "$rs_code" = 0 ] && echo "$rs_out" | grep -q '^resident subscription capability holds$' \
					|| fail "the image declares 'residentSubscription' but its resident subscription proof failed (exit $rs_code): $rs_out"
				;;
			desk)
				# Issue #1193. The claim is that the runner hosts a starter's desk, the built-in /desk command: its turn made by
				# pi-durable over SQLite on the runner's own runtime, so every call is metered and priced, a cap of 0 refuses it
				# before a request, and a model off the entry's list is refused. Proved offline with a loopback stand-in.
				dk_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/desk-smoke.mjs 2>&1) && dk_code=0 || dk_code=$?
				[ "$dk_code" = 0 ] && echo "$dk_out" | grep -q '^desk capability holds$' \
					|| fail "the image declares 'desk' but its offline desk proof failed (exit $dk_code): $dk_out"
				;;
			residentMessages)
				# Issue #1266. The claim is that a resident's runner reads PI_RESIDENT_MESSAGES, offers messages_read,
				# message_reply and message_send, hands a model a message's framed text and never its raw text, keeps
				# /pages/outbox.json whole by a rename, drops what its worker's answer settled, and writes a desk's replies
				# through the same writer. Proved offline with the baked runner's own modules; the worker's files are written
				# by the proof as the worker writes them.
				rm_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/resident-messages-smoke.mjs 2>&1) && rm_code=0 || rm_code=$?
				[ "$rm_code" = 0 ] && echo "$rm_out" | grep -q '^resident messages capability holds$' \
					|| fail "the image declares 'residentMessages' but its offline message tools proof failed (exit $rm_code): $rm_out"
				;;
			residentForgeRead)
				# Issue #1263. The claim is that a resident's runner reads PI_RESIDENT_FORGE_READ, offers item_text alone where
				# messages are not set, writes an item's read entry into /pages/outbox.json through the outbox's one writer,
				# hands a model the item's framed text and never its raw fields (and a refusal's word), drops an entry its
				# worker's answer says it read, and writes a desk's reads, at most three a cycle, through the same writer.
				# Proved offline with the baked runner's own modules; the worker's files are written by the proof as the worker
				# writes them, and no forge is asked: the container holds no forge token.
				fr_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/resident-forge-read-smoke.mjs 2>&1) && fr_code=0 || fr_code=$?
				[ "$fr_code" = 0 ] && echo "$fr_out" | grep -q '^resident forge read capability holds$' \
					|| fail "the image declares 'residentForgeRead' but its offline item read proof failed (exit $fr_code): $fr_out"
				;;
			dispatcherWorkflow)
				# Issue #789. The claim is that a workflow dispatcher's step offers dispatcher_wait, armed only from the host's
				# reviewed waits on /job beside the read-only marker: it holds a call to those waits, writes the accepted call as
				# the wait file, ends the run, and its sha256 rides the signed exit line. Proved offline with the baked modules.
				dw_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/dispatcher-wait-smoke.mjs 2>&1) && dw_code=0 || dw_code=$?
				[ "$dw_code" = 0 ] && echo "$dw_out" | grep -q '^dispatcher workflow capability holds$' \
					|| fail "the image declares 'dispatcherWorkflow' but its offline dispatcher_wait proof failed (exit $dw_code): $dw_out"
				;;
			dispatcherStarts)
				# Issue #1268. The claim is that a version 2 workflow file lets dispatcher_wait name starts of the list a person wrote
				# and propose one schedule within bounds, refuses a name off the list and a target of the model's own, and that a
				# version 1 file offers neither. Proved offline with the baked modules; what is started is the host's to do.
				ds_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/dispatcher-starts-smoke.mjs 2>&1) && ds_code=0 || ds_code=$?
				[ "$ds_code" = 0 ] && echo "$ds_out" | grep -q '^dispatcher starts capability holds$' \
					|| fail "the image declares 'dispatcherStarts' but its offline proof failed (exit $ds_code): $ds_out"
				;;
			subscriptionRoles)
				# Issue #946. The claim is that a subscription job's role child runs inside the runner, on the runtime the runner
				# admitted and sealed, so the parent's subagent call is answered and the job goes on. Proved offline, twice. First the
				# baked run-job.mjs itself, as the worker starts it, on an OpenAI subscription with a role map, every request answered
				# inside the process: the child answers in process with the subscription's token, is metered as a second session, no
				# separate process starts, and the job completes. Then the baked guards, meter, role tool, in-process child and loader
				# on a sealed stand-in Anthropic adapter: no provider is registered after the seal, and before it the same call is refused
				# by name. An older runner would start a separate pi process, which the subscription refuses and the proof never allows.
				sr_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/subscription-roles-smoke.mjs 2>&1) && sr_code=0 || sr_code=$?
				[ "$sr_code" = 0 ] && echo "$sr_out" | grep -q '^subscription role capability holds$' \
					|| fail "the image declares 'subscriptionRoles' but its offline in-process role child proof failed (exit $sr_code): $sr_out"
				;;
			subscriptionLease)
				# Issue #895. Use the baked guard, drop reader and pinned ModelRuntime with an injected clock:
				# requests inside the old five-minute floor must work, then use a replacement beyond the old
				# expiry and refuse at the new deadline. No network or model inference is involved.
				sl_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/subscription-lease-smoke.mjs 2>&1) && sl_code=0 || sl_code=$?
				[ "$sl_code" = 0 ] && echo "$sl_out" | grep -q '^SUBSCRIPTION-LEASE-VERIFIED$' \
					|| fail "the image declares subscriptionLease but its request/renewal proof failed (exit $sl_code): $sl_out"
				;;
			googleAiUltraAuth)
				# Issue #1397. The baked runner's own job runtime, request wrapper, registration guard and drop reader on a Google
				# AI Ultra entry, with Google's endpoints answered by a stub fetch and no network: a call carries exactly one
				# Authorization bearer, the token from the environment, then the drop's renewed one; a caller's own is refused;
				# nothing is sent at the lease's deadline, and nothing ever reaches Google's token endpoint.
				ga_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/google-ai-ultra-auth-smoke.mjs 2>&1) && ga_code=0 || ga_code=$?
				[ "$ga_code" = 0 ] && echo "$ga_out" | grep -q '^GOOGLE-AI-ULTRA-AUTH-VERIFIED$' \
					|| fail "the image declares googleAiUltraAuth but its offline bearer, renewal and deadline proof failed (exit $ga_code): $ga_out"
				;;
			mcpSignIn)
				# Issue #1264. The baked runner's own document check, transport and drop reader with a stub fetch and no network: a request
				# to the server carries the token, the next one the drop's, no other server gets either, and neither is left in the
				# environment a tool inherits.
				ms_out=$(docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges \
					--entrypoint node "$IMAGE_REF" /app/image/runner/test/fixtures/mcp-sign-in-smoke.mjs 2>&1) && ms_code=0 || ms_code=$?
				[ "$ms_code" = 0 ] && echo "$ms_out" | grep -q '^MCP-SIGN-IN-VERIFIED$' \
					|| fail "the image declares mcpSignIn but its offline token and renewal proof failed (exit $ms_code): $ms_out"
				;;
			credentialRefresh)
				# Issue #888, part 3. The claim is that the runner reads PI_CREDENTIAL_REFRESH and puts a renewed forge token from the
				# read-only drop into the environment a tool process inherits. Proved through the real runner with no network and no
				# model call: a command job whose handler prints the token's last characters, started with an old token and a drop
				# holding a new one; and the same job without the variable, which must keep the old one.
				cr_dir=$(mktemp -d)
				mkdir -p "$cr_dir/job" "$cr_dir/global/extensions" "$cr_dir/creds"
				echo "Reply with the single word ok." >"$cr_dir/job/prompt.md"
				echo '{"v":1,"seq":1,"forge":{"token":"ghs_renewed_token_new2"},"subscriptions":[]}' >"$cr_dir/creds/current.json"
				cat >"$cr_dir/global/extensions/show.js" <<'CRSHOW'
export default function (pi) { pi.registerCommand("show", { description: "prints the token's tail", handler: async () => { console.log(`FORGE-TOKEN-TAIL=${String(process.env.GH_TOKEN).slice(-4)}`); } }); }
CRSHOW
				chmod -R a+rX "$cr_dir"
				cr_run() {
					docker run --rm --network none --cap-drop=ALL --security-opt no-new-privileges -v "$cr_dir/job:/job:ro" \
						-v "$cr_dir/global:/opt/pi-global:ro" -v "$cr_dir/creds:/run/pi-dispatch/credentials:ro" \
						-e PI_COMMAND=show -e GH_TOKEN=ghs_original_token_old1 -e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
						-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 "$@" "$IMAGE_REF" 2>&1
				}
				cr_on=$(cr_run -e PI_CREDENTIAL_REFRESH=1) || true
				cr_off=$(cr_run) || true
				rm -rf "$cr_dir"
				echo "$cr_on" | grep -q 'FORGE-TOKEN-TAIL=new2' \
					|| fail "the image declares credentialRefresh but a renewed forge token in the drop did not reach a tool's environment: $(echo "$cr_on" | grep -o 'FORGE-TOKEN-TAIL=[a-z0-9]*')"
				echo "$cr_off" | grep -q 'FORGE-TOKEN-TAIL=old1' \
					|| fail "the image applies a credential drop the worker did not ask for: $(echo "$cr_off" | grep -o 'FORGE-TOKEN-TAIL=[a-z0-9]*')"
				;;
			questionGrouping)
				# The dedicated classifier mode must reach the cost guard before any executable discovery.
				# A zero cap and no network make this a real runner proof that cannot spend provider tokens.
				qg_dir=$(mktemp -d)
				mkdir -p "$qg_dir/job" "$qg_dir/ws/.pi/extensions" "$qg_dir/outbox"
				printf '' >"$qg_dir/job/prompt.md"
				cat >"$qg_dir/job/question-grouping.json" <<'QUESTIONGROUP'
{"version":1,"model":{"provider":"openrouter","id":"typesafe/jev-1.13"},"source":"Which test command should I use?","candidates":[],"confidence":0.9}
QUESTIONGROUP
				echo 'console.log("QUESTION-GROUP-EXTENSION-EXECUTED"); export default function () { throw new Error("must not load"); }' >"$qg_dir/ws/.pi/extensions/index.js"
				chmod -R a+rX "$qg_dir/job" "$qg_dir/ws"
				chmod a+rwx "$qg_dir" "$qg_dir/outbox"
				qg_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				qg_out=$(printf '%s\n' "$qg_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$qg_dir/job:/job:ro" -v "$qg_dir/ws:/workspace:ro" -v "$qg_dir/outbox:/outbox" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e OPENROUTER_API_KEY=not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					"$IMAGE_REF" 2>&1) && qg_code=0 || qg_code=$?
				qg_exit=$(echo "$qg_out" | grep '"event":"exit"' | tail -1)
				qg_mac=$(echo "$qg_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				qg_body=$(echo "$qg_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				qg_want=$(printf '%s' "$qg_body" | openssl dgst -sha256 -hmac "$qg_key" | awk '{print $NF}')
				qg_written=no
				[ ! -f "$qg_dir/outbox/question-group.json" ] || qg_written=yes
				rm -rf "$qg_dir"
				[ "$qg_code" = 2 ] && [ -n "$qg_mac" ] && [ "$qg_mac" = "$qg_want" ] \
					&& echo "$qg_exit" | grep -q '"reason":"cost-cap"' \
					&& echo "$qg_exit" | grep -Eq '"costRefused":1[,}]' \
					&& echo "$qg_exit" | grep -Eq '"calls":0[,}]' \
					&& echo "$qg_exit" | grep -Eq '"toolsStarted":0[,}]' \
					&& ! echo "$qg_out" | grep -q 'QUESTION-GROUP-EXTENSION-EXECUTED' \
					&& [ "$qg_written" = no ] \
					|| fail "the image declares questionGrouping but its signed classifier probe bypassed the zero cap, loaded an extension, called a tool or emitted a group"
				;;
			modelPoolCheck)
				# Issue #1108: the one-call mode must reach the cost guard before any executable discovery, like grouping.
				# A zero cap and no network make it a real runner proof that cannot spend provider tokens.
				pc_dir=$(mktemp -d)
				mkdir -p "$pc_dir/job" "$pc_dir/ws/.pi/extensions" "$pc_dir/outbox"
				printf '' >"$pc_dir/job/prompt.md"
				printf '%s' '{"version":1,"model":{"provider":"anthropic","id":"claude-opus-4-5-20251101"}}' >"$pc_dir/job/model-pool-check.json"
				echo 'console.log("MODEL-POOL-CHECK-EXTENSION-EXECUTED"); export default function () { throw new Error("must not load"); }' >"$pc_dir/ws/.pi/extensions/index.js"
				chmod -R a+rX "$pc_dir/job" "$pc_dir/ws"
				chmod a+rwx "$pc_dir" "$pc_dir/outbox"
				pc_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				pc_out=$(printf '%s\n' "$pc_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$pc_dir/job:/job:ro" -v "$pc_dir/ws:/workspace:ro" -v "$pc_dir/outbox:/outbox" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					"$IMAGE_REF" 2>&1) && pc_code=0 || pc_code=$?
				pc_exit=$(echo "$pc_out" | grep '"event":"exit"' | tail -1)
				pc_mac=$(echo "$pc_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				pc_body=$(echo "$pc_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				pc_want=$(printf '%s' "$pc_body" | openssl dgst -sha256 -hmac "$pc_key" | awk '{print $NF}')
				rm -rf "$pc_dir"
				[ "$pc_code" = 2 ] && [ -n "$pc_mac" ] && [ "$pc_mac" = "$pc_want" ] \
					&& echo "$pc_exit" | grep -q '"reason":"cost-cap"' \
					&& echo "$pc_exit" | grep -Eq '"calls":0[,}]' \
					&& echo "$pc_exit" | grep -Eq '"toolsStarted":0[,}]' \
					&& ! echo "$pc_out" | grep -q 'MODEL-POOL-CHECK-EXTENSION-EXECUTED' \
					|| fail "the image declares modelPoolCheck but its signed one-call probe bypassed the zero cap, loaded an extension or called a tool"
				;;
			decisionResponseId)
				# Issue #1097: a runner that declares it reads `responseId: true` in a grouping input, where an older one refuses
				# the key (`question-group-refused`). The zero cap and no network stop the one classify call before it is sent.
				dr_dir=$(mktemp -d)
				mkdir -p "$dr_dir/job" "$dr_dir/ws" "$dr_dir/outbox"
				printf '' >"$dr_dir/job/prompt.md"
				printf '%s' '{"version":1,"model":{"provider":"openrouter","id":"typesafe/jev-1.13"},"source":"Which test command should I use?","candidates":[],"confidence":0.9,"responseId":true}' >"$dr_dir/job/question-grouping.json"
				chmod -R a+rX "$dr_dir/job" "$dr_dir/ws"
				chmod a+rwx "$dr_dir" "$dr_dir/outbox"
				dr_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				dr_out=$(printf '%s\n' "$dr_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$dr_dir/job:/job:ro" -v "$dr_dir/ws:/workspace:ro" -v "$dr_dir/outbox:/outbox" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e OPENROUTER_API_KEY=not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					"$IMAGE_REF" 2>&1) && dr_code=0 || dr_code=$?
				dr_exit=$(echo "$dr_out" | grep '"event":"exit"' | tail -1)
				dr_mac=$(echo "$dr_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				dr_body=$(echo "$dr_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				dr_want=$(printf '%s' "$dr_body" | openssl dgst -sha256 -hmac "$dr_key" | awk '{print $NF}')
				rm -rf "$dr_dir"
				[ "$dr_code" = 2 ] && [ -n "$dr_mac" ] && [ "$dr_mac" = "$dr_want" ] \
					&& echo "$dr_exit" | grep -q '"reason":"cost-cap"' \
					&& echo "$dr_exit" | grep -Eq '"calls":0[,}]' \
					|| fail "the image declares decisionResponseId but its runner refused a grouping input that asks for response ids, or spent past a zero cap"
				;;
			watch)
				# Watch evidence has no human author: executable resources must never run, even at import.
				# The zero cap and --network none make both probes deterministic and provider-free.
				watch_dir=$(mktemp -d)
				mkdir -p "$watch_dir/job" "$watch_dir/ws/.pi/extensions" "$watch_dir/outbox"
				echo 'Investigate the finding using read-only tools.' >"$watch_dir/job/prompt.md"
				echo '{"version":1,"mode":"investigate"}' >"$watch_dir/job/watch.json"
				echo 'console.log("WATCH-EXTENSION-EXECUTED"); export default function () {}' >"$watch_dir/ws/.pi/extensions/index.js"
				chmod -R a+rX "$watch_dir/job" "$watch_dir/ws"
				chmod a+rwx "$watch_dir" "$watch_dir/outbox"
				watch_out=$(docker run --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$watch_dir/job:/job:ro" -v "$watch_dir/ws:/workspace:ro" -v "$watch_dir/outbox:/outbox" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXCLUDE_TOOLS=bash,edit,write,powershell \
					"$IMAGE_REF" 2>&1) && watch_code=0 || watch_code=$?
				watch_exit=$(echo "$watch_out" | grep '"event":"exit"' | tail -1)
				watch_active=$(echo "$watch_out" | grep '"event":"tools_excluded"' | tail -1)
				if [ "$watch_code" != 2 ] || ! echo "$watch_exit" | grep -q '"reason":"cost-cap"' || echo "$watch_out" | grep -q 'WATCH-EXTENSION-EXECUTED' || ! echo "$watch_active" | grep -q '"active":\["read","grep","find","ls","board_write"\]'; then
					rm -rf "$watch_dir"
					fail "the image declares watch but executable discovery or its read-only tool registry failed the zero-spend probe"
				fi
				cat >"$watch_dir/job/watch-decision.json" <<'WATCHDECIDE'
{"version":1,"model":{"provider":"openrouter","id":"typesafe/jev-1.13"},"state":{"count":37},"questions":{"act":{"type":"choice","criteria":{"ignore":"noise","file_issue":"a person should decide"}}}}
WATCHDECIDE
				chmod a+r "$watch_dir/job/watch-decision.json"
				watch_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				watch_gate=$(printf '%s\n' "$watch_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
					-v "$watch_dir/job:/job:ro" -v "$watch_dir/ws:/workspace:ro" -v "$watch_dir/outbox:/outbox" --workdir /workspace \
					-e PI_PROVIDER=anthropic -e PI_MODEL=claude-opus-4-5-20251101 -e PI_MAX_TURNS=1 \
					-e ANTHROPIC_API_KEY=sk-ant-not-a-real-key -e OPENROUTER_API_KEY=not-a-real-key -e PI_MAX_COST_MICROS=0 -e PI_EXIT_AUTH=stdin \
					"$IMAGE_REF" 2>&1) && watch_gate_code=0 || watch_gate_code=$?
				watch_gate_exit=$(echo "$watch_gate" | grep '"event":"exit"' | tail -1)
				watch_mac=$(echo "$watch_gate_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				watch_body=$(echo "$watch_gate_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')
				watch_want=$(printf '%s' "$watch_body" | openssl dgst -sha256 -hmac "$watch_key" | awk '{print $NF}')
				watch_decision=$(cat "$watch_dir/outbox/decision.json" 2>/dev/null || true)
				rm -rf "$watch_dir"
				[ "$watch_gate_code" = 2 ] && [ -n "$watch_mac" ] && [ "$watch_mac" = "$watch_want" ] && echo "$watch_gate_exit" | grep -q '"reason":"cost-cap"' && echo "$watch_gate_exit" | grep -Eq '"costRefused":1[,}]' && echo "$watch_decision" | grep -q '"stopReason":"aborted"' \
					|| fail "the image declares watch but its deterministic classifier bypassed the cost guard or failed to write its bounded result"
				;;
			resident)
				# Issue #1136 (INT-RESIDENT-RUNTIME-CONTRACT). The claim is that the runner hosts a resident on PI_RESIDENT=1.
				# Proved by running one offline, the way the worker starts it: the real entrypoint and supervisor under --init, the
				# job's hardening, a read-only root with a tmpfs /tmp, a key on stdin, and no model, no provider key and no auth
				# anywhere. A test command is mounted where an image derived from this one bakes its resident's extension
				# (~/.pi/agent/extensions): `/resident-check` writes the beat file with the name it was handed, then waits for ever.
				# Three claims, each judged here:
				#   - keyless dispatch: the command ran and saw its name (the beat file says so), which a runner that pinned a model
				#     or wanted provider auth would have refused first;
				#   - SIGTERM: a stop sent to the supervisor, which is where `docker stop` lands through the init process, ends the
				#     run on a line signed with the handed key, `terminated`, exit 143, the runner's own line and not the
				#     supervisor's;
				#   - the backstop: the same resident, told its segment ended long ago, ends by itself with nobody stopping it,
				#     exit 0, on a signed line whose reason is resident-segment-backstop.
				# The stop comes from a shell inside, started in the entrypoint's place: it runs the real entrypoint with the key on
				# its stdin (an asynchronous command's stdin is /dev/null unless handed over, so fd 3 carries it), waits for the beat
				# and sends the supervisor SIGTERM. On the backstop's run it sends nothing and only waits, a minute at most.
				rs_dir=$(mktemp -d)
				mkdir -p "$rs_dir/extensions" "$rs_dir/beat-stop" "$rs_dir/beat-backstop"
				cat >"$rs_dir/extensions/resident-check.js" <<'RSCHECK'
import { writeFileSync } from "node:fs";
export default function (pi) {
	pi.registerCommand("resident-check", { description: "beats, then waits for ever", handler: async () => {
		writeFileSync(process.env.PI_RESIDENT_HEARTBEAT, `resident-check ${process.env.PI_RESIDENT_NAME}\n`);
		await new Promise(() => setInterval(() => {}, 1000));
	} });
}
RSCHECK
				chmod -R a+rX "$rs_dir/extensions"
				chmod 0777 "$rs_dir/beat-stop" "$rs_dir/beat-backstop"
				rs_key=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')
				# $1 the segment's end in epoch milliseconds, $2 the heartbeat folder this run beats in, $3 `stop` to stop it on
				# its first beat, else `wait`.
				rs_run() {
					printf '%s\n' "$rs_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
						--read-only --tmpfs /tmp -e HOME=/home/pi \
						-v "$rs_dir/extensions:/home/pi/.pi/agent/extensions:ro" -v "$rs_dir/$2:/run/pi-dispatch/heartbeat" \
						-e PI_RESIDENT=1 -e PI_RESIDENT_NAME=check -e PI_RESIDENT_HEARTBEAT=/run/pi-dispatch/heartbeat/beat \
						-e PI_RESIDENT_SEGMENT_END_MS="$1" -e PI_COMMAND=resident-check -e PI_MAX_TURNS=1 -e PI_MAX_COST_MICROS=0 \
						-e PI_EXIT_AUTH=stdin -e PI_JOB_ID=pi-resident-check \
						--entrypoint /bin/sh "$IMAGE_REF" -c 'exec 3<&0
/entrypoint.sh <&3 3<&- &
sup=$!
exec 3<&-
if [ "$1" = stop ]; then
	i=0
	while [ ! -s /run/pi-dispatch/heartbeat/beat ] && [ "$i" -lt 600 ]; do sleep 0.1; i=$((i + 1)); done
	kill -TERM "$sup" 2>/dev/null
else
	(sleep 60; kill -TERM "$sup" 2>/dev/null) &
fi
wait "$sup"
echo "resident-check-exit $?"' sh "$3" 2>&1
				}
				# The segment ends an hour from now: only the stop can end this one.
				rs_out=$(rs_run "$(($(date +%s) * 1000 + 3600000))" beat-stop stop) || true
				rs_exit=$(echo "$rs_out" | grep '"event":"exit"' | tail -1)
				rs_code=$(echo "$rs_out" | sed -n 's/^resident-check-exit \([0-9]*\)$/\1/p' | tail -1)
				rs_mac=$(echo "$rs_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				rs_want=$(printf '%s' "$(echo "$rs_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')" | openssl dgst -sha256 -hmac "$rs_key" | awk '{print $NF}')
				rs_beat=$(cat "$rs_dir/beat-stop/beat" 2>/dev/null || true)
				# A segment that ended at the epoch's first millisecond: the backstop's minute is long gone.
				bs_out=$(rs_run 1 beat-backstop wait) || true
				bs_exit=$(echo "$bs_out" | grep '"event":"exit"' | tail -1)
				bs_code=$(echo "$bs_out" | sed -n 's/^resident-check-exit \([0-9]*\)$/\1/p' | tail -1)
				bs_mac=$(echo "$bs_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				bs_want=$(printf '%s' "$(echo "$bs_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')" | openssl dgst -sha256 -hmac "$rs_key" | awk '{print $NF}')
				rm -rf "$rs_dir"
				[ "$rs_beat" = "resident-check check" ] \
					|| fail "the image declares 'resident' but a resident with no model, no key and no provider auth did not dispatch its command (beat: ${rs_beat:-none}; $rs_exit)"
				[ "$rs_code" = 143 ] && [ -n "$rs_mac" ] && [ "$rs_mac" = "$rs_want" ] && echo "$rs_exit" | grep -q '"reason":"terminated"' && ! echo "$rs_exit" | grep -q '"by":"supervisor"' \
					|| fail "the image declares 'resident' but a stopped resident did not end on its own line, signed with the handed key, terminated, exit 143 (exit ${rs_code:-none}: $rs_exit)"
				[ "$bs_code" = 0 ] && [ -n "$bs_mac" ] && [ "$bs_mac" = "$bs_want" ] && echo "$bs_exit" | grep -q '"reason":"resident-segment-backstop"' \
					|| fail "the image declares 'resident' but a resident whose segment ended long ago did not end by itself, exit 0, on a signed resident-segment-backstop line (exit ${bs_code:-none}: $bs_exit)"
				# Issue #1136, spend in segments: a MODEL-SIDE resident, offline. Its provider is a stub its own extension serves
				# on the container's loopback (127.0.0.1:18765, no network beyond it under --network none), and its models.json,
				# mounted read-only where the worker mounts a resident's own copy (/opt/pi-global/models.json), points openrouter
				# and a priced chat model `stub/m1` there; the key is fake. Two claims, each on the runner's own signed line:
				#   - a key the provider refuses (401): the chat call is metered 0 and counted unanswered, and the line carries
				#     both bounds a segment settles by, the refused call owing its bound and nothing in flight;
				#   - a priced answer and then no room: under a cap with room for one drex max classify's bound (about 500
				#     micro-dollars) and not for it again after the first settled at 300, the next call is refused before it is
				#     sent and the segment ends `resident-hold-spent`, exit 2.
				sp_dir=$(mktemp -d)
				mkdir -p "$sp_dir/extensions"
				cat >"$sp_dir/extensions/spend-check.js" <<'SPCHECK'
import { createServer } from "node:http";
let mode = "refused";
const server = createServer((req, res) => {
	let body = "";
	req.on("data", (chunk) => (body += chunk));
	req.on("end", () => {
		if (mode === "refused") return res.writeHead(401, { "content-type": "application/json" }).end(JSON.stringify({ error: { message: "invalid api key", code: "invalid_api_key" } }));
		if (!req.url.endsWith("/systemone")) return res.writeHead(500).end();
		const answers = Object.fromEntries(Object.keys(JSON.parse(body).questions).map((id) => [id, { type: "noul", noul: 0.9 }]));
		res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ answers, usage: { input_tokens: 5000, output_tokens: 0 } }));
	});
});
server.listen(18765, "127.0.0.1");
server.unref();
const ASK = { state: { text: "ship it" }, questions: { ok: { type: "bool", instructions: "Is it positive?", criteria: { true: "positive", false: "negative" } } } };
export default function (pi) {
	pi.registerCommand("spend-refused", { description: "one chat call the provider refuses", handler: async (args, ctx) => {
		mode = "refused";
		await ctx.modelRegistry.complete(ctx.modelRegistry.find("stub", "m1"), { messages: [{ role: "user", content: "hi", timestamp: 0 }] }, { maxTokens: 100 });
	} });
	pi.registerCommand("spend-priced", { description: "classifies until the hold is spent", handler: async (args, ctx) => {
		mode = "priced";
		const model = ctx.modelRegistry.getModelOfType("classifier", "openrouter", "nace-ai/drex-max-v2");
		for (;;) await ctx.modelRegistry.classify(model, ASK);
	} });
}
SPCHECK
				cat >"$sp_dir/models.json" <<'SPMODELS'
{"providers":{"openrouter":{"baseUrl":"http://127.0.0.1:18765/api/v1"},"stub":{"baseUrl":"http://127.0.0.1:18765/v1","api":"openai-completions","apiKey":"$OPENROUTER_API_KEY","models":[{"id":"m1","name":"m1","api":"openai-completions","reasoning":false,"input":["text"],"cost":{"input":1,"output":2,"cacheRead":0,"cacheWrite":0},"contextWindow":100000,"maxTokens":1000,"compat":{"maxTokensField":"max_tokens"}}]}}}
SPMODELS
				chmod -R a+rX "$sp_dir"
				# $1 the command, $2 the cap in micro-dollars.
				sp_run() {
					printf '%s\n' "$rs_key" | docker run -i --rm --init --network none --cap-drop=ALL --security-opt no-new-privileges \
						--read-only --tmpfs /tmp -e HOME=/home/pi \
						-v "$sp_dir/extensions:/home/pi/.pi/agent/extensions:ro" -v "$sp_dir/models.json:/opt/pi-global/models.json:ro" \
						-e PI_RESIDENT=1 -e PI_RESIDENT_NAME=check -e PI_RESIDENT_SEGMENT_END_MS="$(($(date +%s) * 1000 + 3600000))" \
						-e PI_COMMAND="$1" -e PI_MAX_TURNS=1 -e PI_MAX_COST_MICROS="$2" \
						-e PI_ALLOWED_MODELS=openrouter/nace-ai/drex-max-v2,stub/m1 -e OPENROUTER_API_KEY=sk-or-test-not-a-real-key \
						-e PI_EXIT_AUTH=stdin -e PI_JOB_ID=pi-resident-check "$IMAGE_REF" 2>&1
				}
				sr_out=$(sp_run spend-refused 1000000) && sr_code=0 || sr_code=$?
				sr_exit=$(echo "$sr_out" | grep '"event":"exit"' | tail -1)
				sr_mac=$(echo "$sr_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				sr_want=$(printf '%s' "$(echo "$sr_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')" | openssl dgst -sha256 -hmac "$rs_key" | awk '{print $NF}')
				sh_out=$(sp_run spend-priced 600) && sh_code=0 || sh_code=$?
				sh_exit=$(echo "$sh_out" | grep '"event":"exit"' | tail -1)
				sh_mac=$(echo "$sh_exit" | sed -nE 's/.*,"auth":"([0-9a-f]{64})"\}$/\1/p')
				sh_want=$(printf '%s' "$(echo "$sh_exit" | sed -E 's/,"auth":"[0-9a-f]{64}"\}$/}/')" | openssl dgst -sha256 -hmac "$rs_key" | awk '{print $NF}')
				rm -rf "$sp_dir"
				[ "$sr_code" = 0 ] && [ -n "$sr_mac" ] && [ "$sr_mac" = "$sr_want" ] && echo "$sr_exit" | grep -q '"reason":"command-completed"' \
					&& echo "$sr_exit" | grep -Eq '"cost":0[,}]' && echo "$sr_exit" | grep -Eq '"costUnanswered":1[,}]' \
					&& echo "$sr_exit" | grep -Eq '"unansweredBoundMicros":[1-9][0-9]*[,}]' && echo "$sr_exit" | grep -Eq '"inflightBoundMicros":0[,}]' \
					|| fail "the image declares 'resident' but a model-side resident whose provider refused its key did not end on a signed line metered 0 with both bounds, the refused call owing its bound (exit ${sr_code:-none}: $sr_exit)"
				[ "$sh_code" = 2 ] && [ -n "$sh_mac" ] && [ "$sh_mac" = "$sh_want" ] && echo "$sh_exit" | grep -q '"reason":"resident-hold-spent"' \
					&& echo "$sh_exit" | grep -Eq '"costChargedMicros":300[,}]' && echo "$sh_exit" | grep -Eq '"costRefused":1[,}]' \
					|| fail "the image declares 'resident' but a model-side resident under a small cap did not end its segment resident-hold-spent, exit 2, on a signed line after one priced answer (exit ${sh_code:-none}: $sh_exit)"
				;;
			questionPause)
				# Issue #1567. The baked runner asks a stand-in model's question and waits inside its call; the container is frozen for
				# longer than its idle limit, answered and thawed, and goes on. A second one is killed while frozen, and a new container
				# goes on from the transcript it left. No network, no key, nothing to spend.
				node "$(dirname "$0")/../.github/scripts/question-pause-smoke.mjs" "$IMAGE_REF" \
					|| fail "the image declares 'questionPause' but a run of its baked runner did not wait frozen and go on with its answer"
				;;
			display)
				# The worker's own builder and doctor probe, not another hand-written set of isolation flags.
				node "$(dirname "$0")/../.github/scripts/display-smoke.mjs" "$IMAGE_REF" \
					|| fail "display: headed Chromium did not render and verify its screenshot under the job's hardening (docs/job-image.md)"
				;;
			*) fail "dev.pi-dispatch.capabilities names an unknown capability '$capability'" ;;
		esac
	done
	ok "dev.pi-dispatch.capabilities ($capabilities) matches what the image actually bakes"
fi
if [ "$any_uid" != 1 ]; then
	# Said out loud for the same reason as the playwright skip below: a check that silently does not apply reads
	# like one that passed.
	echo "  note no 'anyUid' capability -- on a daemon that enforces bind-mount ownership (native Linux Docker, rootful"
	echo "       Podman), a job on this image can only run as the image's own user (issue #341)."
fi

# --cap-drop=ALL is CONST-ISOLATION-CONTAINER-PER-JOB's enforcement surface. Read the effective capability
# set directly rather than install libcap just to ask.
caps=$(docker run --rm --cap-drop=ALL --security-opt no-new-privileges \
	--entrypoint sh "$IMAGE_REF" -c 'grep ^CapEff /proc/self/status' | awk '{print $2}')
[ "$caps" = "0000000000000000" ] || fail "container retains capabilities under --cap-drop=ALL: $caps"
ok "no capabilities under --cap-drop=ALL (CapEff=$caps)"

uid=$(docker run --rm --entrypoint id "$IMAGE_REF" -u)
[ "$uid" != "0" ] || fail "the image runs as root. Jobs must run non-root."
ok "runs as a non-root user (uid $uid)"

# /job:ro is what makes CONST-ISSUE-TEXT-IS-DATA enforceable by filesystem permission rather than by asking
# nicely, so assert the kernel enforces it rather than trusting the flag.
#
# The fixture is opened to every uid first, and a control write WITHOUT :ro must succeed. Without both, a host
# whose uid is not the image's (native Linux, issue #341) refuses the write with EACCES before :ro is ever
# consulted, and the check passes having tested nothing.
fixture=$(mktemp -d)
mkdir -p "$fixture/pi"
echo "x" >"$fixture/pi/APPEND_SYSTEM.md"
chmod 0777 "$fixture" "$fixture/pi"
chmod 0666 "$fixture/pi/APPEND_SYSTEM.md"
if ! docker run --rm --cap-drop=ALL -v "$fixture:/job" --entrypoint sh "$IMAGE_REF" \
	-c 'echo control >> /job/pi/APPEND_SYSTEM.md' 2>/dev/null; then
	rm -rf "$fixture"
	fail "the control write to a writable /job failed, so the :ro check below would prove nothing -- check that this host can bind-mount $fixture"
fi
docker run --rm --cap-drop=ALL -v "$fixture:/job:ro" --entrypoint sh "$IMAGE_REF" -c 'cat /job/pi/APPEND_SYSTEM.md' >/dev/null 2>&1 \
	|| { rm -rf "$fixture"; fail "/job:ro could not even be read, so the write refusal below would prove nothing"; }
if docker run --rm --cap-drop=ALL -v "$fixture:/job:ro" --entrypoint sh "$IMAGE_REF" \
	-c 'echo pwned > /job/pi/APPEND_SYSTEM.md' 2>/dev/null; then
	rm -rf "$fixture"
	fail "/job is writable from inside. The agent can rewrite its own instructions."
fi
rm -rf "$fixture"
ok "/job:ro is enforced by the kernel (a writable control mount accepted the same write)"

# pi lazily creates ~/.pi/agent and writes auth.json on the FIRST credential operation. It swallows a failure to
# do so, so a root-owned dir does not stop the job: playwright, npm or gh fail later instead, on a path nothing in
# a Dockerfile hints at, and the runner logs agent_dir_not_writable (issue #341).
docker run --rm --entrypoint sh "$IMAGE_REF" -c 'touch "$HOME/.pi/agent/auth.json" && rm "$HOME/.pi/agent/auth.json"' >/dev/null 2>&1 \
	|| fail "\$HOME/.pi/agent is not writable by the runtime user. pi skips auth.json silently and the tools fail later."
ok "the agent dir is writable by the runtime user"

# An agent that can rewrite its own safety floor has none, and an absent floor raises no error at all.
docker run --rm --entrypoint grep "$IMAGE_REF" -q "pi-dispatch-guardrails-v1" /opt/pi-dispatch/HARD_RULES.md 2>/dev/null \
	|| fail "the guardrails sentinel is missing from /opt/pi-dispatch/HARD_RULES.md -- the runner reads its safety floor from there."
ok "guardrails are baked where the runner reads them"

# The two gated personas (issue #505): the loader composes each only when its mount or file is there, and reads it from
# here. A missing file is no error, just a prompt without the protocol, so the image check is what notices.
docker run --rm --entrypoint grep "$IMAGE_REF" -q "pi-dispatch-outbox-v1" /opt/pi-dispatch/OUTBOX_PROTOCOL.md 2>/dev/null \
	|| fail "the outbox sentinel is missing from /opt/pi-dispatch/OUTBOX_PROTOCOL.md -- a local job would run without the outbox protocol."
docker run --rm --entrypoint grep "$IMAGE_REF" -q "pi-dispatch-portfolio-v1" /opt/pi-dispatch/PORTFOLIO_PROTOCOL.md 2>/dev/null \
	|| fail "the portfolio sentinel is missing from /opt/pi-dispatch/PORTFOLIO_PROTOCOL.md -- a portfolio job would run without the plan protocol."
docker run --rm --entrypoint grep "$IMAGE_REF" -q "pi-dispatch-artifacts-v1" /opt/pi-dispatch/ARTIFACTS_PROTOCOL.md 2>/dev/null \
	|| fail "the artifacts sentinel is missing from /opt/pi-dispatch/ARTIFACTS_PROTOCOL.md -- a forge job would not be told where to keep its evidence."
ok "the outbox and portfolio protocols are baked where the runner reads them"

# Root-owned and NOT writable by the runtime user, or the floor is advisory.
if docker run --rm --entrypoint sh "$IMAGE_REF" -c 'echo x >> /opt/pi-dispatch/HARD_RULES.md' 2>/dev/null; then
	fail "the runtime user can WRITE /opt/pi-dispatch/HARD_RULES.md. A safety floor the agent can edit is not a floor."
fi
ok "guardrails are not writable by the runtime user"

# The frontend half. Both are only meaningful for flows that do visual work, but neither failure announces
# itself: a fontless Chromium renders tofu, and screenshots look plausible while containing no legible text.
if docker run --rm --entrypoint sh "$IMAGE_REF" -c 'command -v playwright-cli' >/dev/null 2>&1; then
	# $@ are extra `docker run` flags: none for the image's own user, a uid and HOME for the anyUid claim.
	render_check() {
		docker run --rm --init --cap-drop=ALL --security-opt no-new-privileges --shm-size=1g "$@" \
			-e PAGE='<html><body style="background:#f00"><h1 style="color:#fff">RENDER-CHECK-MARKER</h1></body></html>' \
			--entrypoint sh "$IMAGE_REF" -c \
			'node -e "require(\"http\").createServer((_,r)=>{r.writeHead(200,{\"content-type\":\"text/html\"});r.end(process.env.PAGE)}).listen(8099)" & sleep 1;
			 playwright-cli open http://localhost:8099 >/dev/null 2>&1;
			 playwright-cli snapshot 2>&1 | grep -q RENDER-CHECK-MARKER || exit 1;
			 playwright-cli screenshot --filename /tmp/s.png >/dev/null 2>&1;
			 test -s /tmp/s.png' >/dev/null 2>&1
	}
	render_check \
		|| fail "Chromium did not render a real page. Check PLAYWRIGHT_BROWSERS_PATH (set at BOTH build and run), PLAYWRIGHT_MCP_BROWSER, PLAYWRIGHT_MCP_SANDBOX, and fonts."
	ok "Chromium renders a real page as non-root"
	if [ "$any_uid" = 1 ]; then
		# Measured (issue #341): the image before that change rendered as pi and failed under --user 4242:4242,
		# with or without HOME.
		render_check --user 4242:4242 -e HOME=/home/pi \
			|| fail "the image declares 'anyUid' but Chromium does not render as an arbitrary uid with HOME=/home/pi"
		ok "Chromium renders a real page as an arbitrary non-root uid (anyUid)"
	fi

	n=$(docker run --rm --entrypoint sh "$IMAGE_REF" -c 'fc-list | wc -l')
	[ "$n" -gt 0 ] || fail "no fonts installed. Chromium renders tofu boxes: screenshots look plausible and contain no legible text."
	ok "fonts are installed ($n)"
else
	# Not a failure: an image for a non-visual flow has no reason to carry Chromium. Said out loud, because
	# a silently skipped check reads exactly like a passing one.
	echo "  skip playwright-cli is not in this image -- the Chromium and font checks do not apply."
	echo "       Flows that build or screenshot a frontend will NOT work in it (REQ-FRONTEND-VISUAL-VERIFY)."
fi

echo
echo "PASS: $IMAGE_REF satisfies the CORE conformance checklist."
echo
echo "What this did NOT check, and nothing in this project can: that the pi version inside matches the pin,"
echo "that the entrypoint honours the exit-code protocol on every path, or that the loader flags carry the"
echo "posture you expect. Those are yours (docs/job-image.md, OQ-012)."
