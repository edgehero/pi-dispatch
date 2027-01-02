import { buildMainCheckPrompt } from "./main-check.mjs";
import { managedForkPrompt } from "./fork-job.mjs";
/*
 * prepare-github.mjs — build the read-only /job inputs for a GitHub-triggered job by cloning the
 * serviced repo AT A PINNED SHA onto the host, then materialising its .pi/ and writing the prompt.
 *
 * This is the highest-risk host operation in the worker: it places attacker-influenced repository
 * bytes on the host filesystem before any container exists. Two properties make it safe, and both
 * are structural, not content filters:
 *
 *   1. THE CLONE RUNS NO REPO-SUPPLIED CODE. Every git invocation carries
 *      `-c core.hooksPath=/dev/null -c core.fsmonitor=false -c protocol.ext.allow=never
 *      -c credential.helper=` and `--no-pager`, and the fetch is `--no-recurse-submodules`. Hooks,
 *      the fsmonitor daemon, ext-protocol transports, credential helpers, and submodules are the
 *      paths by which a repo runs code during clone/checkout; all are disabled. `.pi/` is then read
 *      by object id via materializePiDir (`git cat-file`), never through the working tree, so no
 *      symlink/filter/hook runs there either. Per CONST-ISOLATION-CONTAINER-PER-JOB the agent runs
 *      in the container; the host only assembles the box's inputs and must not itself execute repo
 *      code.
 *
 *   2. THE TOKEN NEVER LANDS ANYWHERE THE AGENT OR THE REPO CAN READ IT. The per-job credential
 *      reaches git ONLY through a GIT_ASKPASS helper's env var (GIT_ASKPASS_TOKEN), never in argv, a
 *      remote URL, or the persisted `.git/config` (the remote is the tokenless
 *      `https://github.com/<owner>/<name>.git`, with no `x-access-token@` and no `url.*.insteadOf`).
 *      The askpass script itself holds no token — it prints the env var — and lives in a host temp
 *      dir OUTSIDE jobDir and workspace/, removed in a `finally`. jobDir is mounted `/job` :ro and IS
 *      agent-readable, so nothing token-bearing is written under it. See CONST-TOKEN-SCOPED-PER-JOB
 *      and no-token-in-agent-reachable-file.
 *
 * The /job inputs written here are exactly INT-CONTAINER-JOB-INPUTS: `prompt.md` (the user prompt,
 * issue text as DATA), `event.json` (the INT-WEBHOOK-PAYLOAD-SUBSET body fields only — never a
 * header, never the `X-Hub-Signature-256` signature, never the token; on issue_comment jobs the
 * named subset includes the invoking `comment` body fields, and the one non-webhook addition is
 * `matched` — the filter's decision record of which triggers.json entry fired, by raw file index,
 * harness-computed rather than taken from any payload), and `pi/` (materialised persona/skills).
 * Neither the token nor any issue text is logged.
 *
 * A determinate gone-SHA (the default branch advanced past the resolved tip before the fetch) is a
 * POLICY outcome, returned as `{ outcome: "policy", reason: "sha-gone" }` — NOT thrown, so the
 * processor does not retry a job that can never fetch that commit. Every other fetch failure
 * (DNS/connection/timeout/5xx/auth) throws InfraRetry and is retried. The discipline mirrors
 * github-host.mjs's 404-vs-other split: only the determinate class becomes policy.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { followUpOfJob } from "./follow-up.mjs";
import { buildGithubPrompt } from "./github-prompt.mjs";
import { materializePiDir } from "./materialize.mjs";
import { ForgeRetry, InfraRetry } from "./processor.mjs";
import { withFinishLine } from "./finish-line.mjs";
import { withCutOff } from "./prompt-fence.mjs";
import { settledForRun, withSettled } from "./settled.mjs";
import { givenForEvent, withGiven } from "./given-prompt.mjs";
import { picturesForEvent, withPictures } from "./task-pictures.mjs";
import { createAskpassHelper, defaultHostGit as defaultGit, hardenedCloneArgs as hardened, isCloneRefGone as isShaGone } from "./host-clone.mjs";

/**
 * Prepare a GITHUB job's read-only /job inputs. Clones `job.repo` at the caller-resolved default-
 * branch SHA into `jobDir/workspace`, materialises `.pi/` into `jobDir/pi`, and writes `prompt.md`
 * and `event.json`. Mirrors prepare-local's jobDir-in shape and return object.
 *
 * Collaborators are injected so tests run offline against fakes and never touch a real network/git:
 *   - `git(cwd, args, { env })`      transport for a single git invocation; default runs the real
 *                                     binary via execFile (no shell). Args arrive already hardened.
 *   - `resolveDefaultBranchSha(repo, token) => { sha }`  fresh default-branch tip (github-host).
 *   - `materialize({ gitDir, sha, destDir })`  the .pi/ materialiser (git cat-file). Returns
 *                                     `{ written, skipped }`, or `{ outcome: "policy", reason }`
 *                                     when the repo's .pi/ breaches a size cap (issue #60).
 *   - `writeFile` / `mkdir`          fs writes for the job inputs (default sync fs).
 *
 * On a determinate gone-SHA returns `{ outcome: "policy", reason: "sha-gone" }`, and likewise on a
 * materialiser cap breach (`pi-too-large` and friends). On success returns
 * `{ workspace, jobDir, sha, materialised }`.
 */
export async function prepareGithubWorkspace(
	job,
	token,
	{
		jobDir,
		git = defaultGit,
		resolveDefaultBranchSha,
		materialize = materializePiDir,
		writeFile = writeFileSync,
		mkdir = mkdirSync,
		// How this forge names a clone URL, and how it phrases the agent's envelope. Injected rather than
		// forked into a second copy of this function: everything else here -- the askpass helper, the
		// hardening flags, the gone-SHA markers, the pinned detached checkout, the :ro event.json -- is
		// git and this project, not GitHub, and a second copy is a second place to fix a clone bug.
		remoteUrlFor = (j) => `https://github.com/${String(j.repo).split("/")[0]}/${String(j.repo).split("/")[1]}.git`,
		buildPrompt = buildGithubPrompt,
		// REQ-RESUMABLE-SESSION. Both default to inert, so an unwired caller prepares what it always did.
		resolvePullRequestHead = null,
		resolveSession = () => null,
		piVersion = null,
		// Issue #645, durable runs: `{ sha, from }` for a RECOVERY job. `sha` is the crashed attempt's base commit, off its
		// validated checkpoint manifest, and `from` the checkpoint store's own `file://` URL (`baseSourceUrl`), which
		// holds exactly that commit. The clone then fetches from the store: no default-branch resolve (the branch may have
		// moved since, and the checkpoint is a diff against THIS commit, not the branch's tip), no network and no token.
		// Null for every other job, which clones exactly as before.
		pin = null,
		// Issue #1568: what is settled on this job's item, as settled.mjs keeps it, asked once the session is known, since a reply
		// that goes on with a saved conversation is itself an answer that settles: `{ settled, own }`, `own` the question this run
		// takes, which its prompt quotes already. Null for a job on no item; never throws.
		settledFor = null,
		// Issue #1568: the task's finish line, asked as the prompt is written: `{ lines, ask }`, `ask` whether pi writes it down in this run,
		// since neither a person nor the issue did. Null for a job on no item; never throws.
		finishFor = null,
		partsFor = null,
		// Issue #1697: the pictures that came with this job's task, `[{ n, type, says, gone }]`. Their files are written by the caller, for every kind of job.
		pictures = [],
		// Issue #1895: what a person gave the task since, `{ things, withheld }` (given-prompt.mjs), null for nothing. Its files are written by the caller too.
		given = null,
	} = {},
) {
	if (pin !== null && !validPin(pin)) throw new InfraRetry("prepare-github: the recovery pin is not a commit and a checkpoint store", { reason: "container-never-started" });
	// Fresh API resolve of the commit to clone at: never a webhook field, never the triggering branch. A recovery job's
	// commit is its checkpoint's base instead (above).
	// A test of main (issue #1581) is of one commit, which the worker chose at its pickup, and never of a later one.
	const { sha } = pin !== null ? { sha: pin.sha } : job.mainCheck !== undefined ? { sha: mainHeadOf(job) } : await resolveDefaultBranchSha(job, token);

	const workspace = join(jobDir, "workspace");
	mkdir(workspace, { recursive: true });

	// The remote URL is TOKENLESS; the credential comes from the askpass helper's env, never from here.
	const remoteUrl = remoteUrlFor(job);

	const askpass = createAskpassHelper();
	try {
		await git(workspace, hardened(["init"]));
		await git(workspace, hardened(["remote", "add", "origin", remoteUrl]));

		// The token reaches git ONLY here, via GIT_ASKPASS_TOKEN read by the helper — never argv/URL.
		const netEnv = {
			...process.env,
			GIT_TERMINAL_PROMPT: "0",
			GIT_ASKPASS: askpass.path,
			GIT_ASKPASS_TOKEN: token,
		};

		if (pin !== null) {
			// From the store, by sha (the store sets `uploadpack.allowAnySHA1InWant`). No `env`: the askpass variables are
			// never handed to a fetch that needs no credential, so the token cannot reach the file transport or its
			// error text. `protocol.file.allow=always` is scoped to this one command; `protocol.ext.allow=never` in the
			// hardening flags still holds. A store that cannot hand over its own base is infrastructure, never `sha-gone`:
			// the commit is gone from the STORE, not from the forge, and the forge's default branch is not consulted.
			try {
				await git(workspace, hardened(["-c", "protocol.file.allow=always", "fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", pin.from, sha]));
				await git(workspace, hardened(["checkout", "--detach", "FETCH_HEAD"]));
			} catch (error) {
				// `container-never-started`, literally true: the processor turns it into a recovery job's wait hold, since a
				// recovery has no second attempt to retry with.
				throw new ForgeRetry("prepare-github: the checkpoint store's base commit could not be fetched", { cause: error, reason: "container-never-started" });
			}
		} else try {
			await git(
				workspace,
				hardened(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "origin", sha]),
				{ env: netEnv },
			);
			await git(workspace, hardened(["checkout", "--detach", "FETCH_HEAD"]));
		} catch (error) {
			// Determinate gone-SHA => policy, no retry. Anything else (DNS/connection/timeout/5xx/auth)
			// => retryable infra. The cause carries git's output for debugging; it is token-free by
			// construction (tokenless remote URL + askpass), and BullMQ persists only message+stack.
			if (isShaGone(error)) {
				return { outcome: "policy", reason: "sha-gone" };
			}
			throw new ForgeRetry(`prepare-github: fetch failed for ${job.repo}`, { cause: error });
		}

		// .pi/ is read by object id from the pinned SHA — symlink/submodule/exec safe, no working tree.
		const pi = await materialize({ gitDir: workspace, sha, destDir: jobDir });
		// A repo whose .pi/ breaches a materialiser cap (issue #60) is a determinate refusal, returned
		// BEFORE the session resolve and before prompt.md/event.json are written, so a refused job leaves
		// no /job inputs behind at all. The processor's existing policy branch reserves no budget for it.
		if (pi?.outcome === "policy") return pi;
		const materialised = pi.written;

		// Which transcript, if any, this job continues. The head ref for a pull/merge-request target is
		// resolved from the FORGE, not the payload -- an issue_comment on a PR carries no head at all, and
		// head.repo.full_name in a webhook body is attacker-supplied. Both this lookup and the store itself
		// degrade to a cold start rather than failing the job: a cache miss must never cost a run.
		let resolved = {};
		if (job.resume === true && job.target?.type === "pull_request" && resolvePullRequestHead) {
			try {
				resolved = (await resolvePullRequestHead(job, token)) ?? {};
			} catch {
				resolved = {};
			}
		}
		// A recovery job resolves NO session from the store: its transcript is the checkpoint's, which the processor stages
		// after the restore (session-store.mjs `stageRecovered`). Resolving here would stage the canonical transcript, the
		// one from before the crashed run, under the same path. The PR head above is still resolved, and handed back as
		// `recoveryResolved`, so the staged checkpoint transcript gets the same key and is promoted on completion as a
		// resume job's would be.
		const session = job.resume === true && !job.fork && pin === null ? resolveSession(job, { jobDir, resolved, piVersion }) : null;

		// Issue text is DATA: it enters the USER prompt (buildGithubPrompt), never a system prompt.
		//
		// A command job (issue #189) skips the per-forge envelope entirely: the prompt is the slash
		// invocation `/${job.command}` and nothing else -- no data heading, no quoted issue text, and NO
		// trailing newline, because pi hands everything after the first space to the handler as its
		// argument string verbatim. CONST-ISSUE-TEXT-IS-DATA is preserved and arguably STRENGTHENED:
		// payload text reaches a command job only as event.json below, a file the handler chooses to
		// parse, never interpolated into prompt prose at all. The envelope's never-merge discipline is
		// not lost either -- that discipline addresses MODEL prose, and a command handler is
		// operator-staged code, the same trust tier extensions hold generally.
		// Issue #1309 part 3: what a follow-up is for, rebuilt from its closed fields once more and bounded (`followUpOfJob`): the
		// failed checks' names, links and notes came from the forge through the queue, and the prompt fences them as data.
		const { byPerson: _byPerson, ...followed } = (job.followUp === undefined ? null : followUpOfJob(job.followUp)) ?? {};
		const followUp = Object.keys(followed).length === 0 ? null : followed;
		const { settled, own } = settledFor === null ? { settled: [], own: null } : await settledFor(session);
		const { lines: doneMeans, ask: doneMeansAsked } = finishFor === null ? { lines: [], ask: false } : await finishFor();
		const parts = partsFor === null ? null : await partsFor();
		writeFile(
			join(jobDir, "prompt.md"),
			// `replica`/`replicas` (REQ-REPLICA-RUNS) are host-assigned integers off job.data, so they are safe
			// to interpolate, and they are what makes this job's branch differ from its sibling's. This is the
			// SHARED forge preparer, and since #187 all four builders READ the two keys rather than destructuring
			// them away: every forge mints `pi/issue-<n>-r<i>` through the same issueBranch.
			// `review` rides beside `comment` and IS still destructured away by the gitlab/forgejo/azure builders
			// -- harmless, and always undefined, because reviews remain github-only. That asymmetry is why both are
			// spelled out: one of these keys crossed the forge boundary and one did not, and a reader who assumes
			// they move together will widen the wrong one.
			job.mainCheck !== undefined ? buildMainCheckPrompt(job.kind, job.flow, { head: sha, task: job.task, parts: job.mainCheck.parts ?? [] }) : job.command
				? `/${job.command}`
				: withCutOff(withSettled(withFinishLine(withGiven(withPictures(managedForkPrompt(job, buildPrompt({ flow: job.flow, target: job.target, comment: job.trigger?.comment, resumed: session?.resume === true, replica: job.replica, replicas: job.replicas, review: job.trigger?.review, instructions: job.instructions, fork: job.fork, mayMerge: job.mayMerge === true, ...(job.questionInput ? { question: job.questionInput } : {}), ...(job.cron === true ? { schedule: { id: job.trigger?.id, task: job.task } } : {}), ...(followUp !== null ? { followUp } : {}) })), pictures), given), doneMeans), settled, { except: own }), job.faultAgain),
			{ mode: 0o444 },
		);
		// The processor revalidates the reviewed trigger before prepare. This separate input selects the
		// system floor too: a user prompt cannot override the image's unconditional default merge rule.
		if (job.mayMerge === true) writeFile(join(jobDir, "merge-policy.json"), `${JSON.stringify({ version: 1, mayMerge: true })}\n`, { mode: 0o444 });

		// The INT-WEBHOOK-PAYLOAD-SUBSET body fields ONLY — no header, no signature, no token. `matched`
		// is the single harness-computed addition: the filter's decision record, not a webhook field.
		//
		// `replica`/`replicas` are DELIBERATELY ABSENT, and that is a choice rather than an oversight. This
		// literal is the webhook's own body plus one decision record; an execution knob is not a fact about
		// the delivery. The agent already learns its index from the prompt and `PI_JOB_ID` already ends
		// `-r2`, so nothing here needs it -- and INT-CONTAINER-JOB-INPUTS and INT-WEBHOOK-PAYLOAD-SUBSET stay
		// untouched, which is worth more than the convenience.
		// Issue #834: a cron run on a repository has no delivery, issue, sender or match to describe, only its repository
		// and its schedule, from the reviewed file. Its task is in prompt.md already.
		const subset = job.mainCheck !== undefined ? { event: "after_merge", repository: { full_name: job.repo }, main: { id: job.trigger?.id, head: sha } } : job.cron === true ? { event: "schedule", repository: { full_name: job.repo }, schedule: { id: job.trigger?.id, pattern: job.trigger?.pattern } } : {
			event: job.trigger?.event,
			action: job.trigger?.action,
			delivery: job.trigger?.deliveryId,
			repository: { full_name: job.repo },
			...(job.target?.type === "pull_request" ? { pull_request: prEventBody(job.target) } : { issue: { number: job.target?.number, title: job.target?.title, body: job.target?.body } }),
			...(job.trigger?.comment ? { comment: { body: job.trigger.comment.body, author_association: job.trigger.comment.author_association } } : {}),
			// The invoking review, review-triggered jobs only (issue #66). Written as an explicit literal
			// rather than a spread, the same discipline as `comment` above: this object is the subset's
			// named fields, not whatever happened to reach the queue. Conditional for the same reason too --
			// a PR job without a review must stay byte-identical to the one this file wrote before #66.
			//
			// `action` above is `submitted` (GitHub's word) while `matched.action` below is
			// `review_submitted` (the triggers.json word). They differ on purpose; INT-CONTAINER-JOB-INPUTS
			// says which is which.
			...(job.trigger?.review ? { review: { id: job.trigger.review.id, body: job.trigger.review.body, state: job.trigger.review.state, author_association: job.trigger.review.author_association } } : {}),
			sender: { id: job.trigger?.sender?.id },
			...(job.trigger?.matched ? { matched: job.trigger.matched } : {}),
			// Issue #917: a continuation's question, `{ key, cue, options, text, decision?, choice?, askedRunId }`, set at pickup
			// from the question record (never from the queue). Written as an explicit literal like `comment` above, and
			// conditional, so every other job's event.json is byte-identical. The answer is `comment.body` above; on a choice
			// question (issue #1165) `choice` is the one taken, `{ key, label }`, the label model text like `text`. Issue #1470: a
			// To do's `todo` is what was asked with each step's tick, and `report` what the person said came of it. Issue #1241: `by`
			// is "council" where no person answered.
			...(job.questionInput ? { question: { key: job.questionInput.key, cue: job.questionInput.cue, options: job.questionInput.options, text: job.questionInput.text, ...(job.questionInput.decision ? { decision: job.questionInput.decision } : {}), ...(job.questionInput.choice ? { choice: { key: job.questionInput.choice.key, label: job.questionInput.choice.label } } : {}), ...(job.questionInput.by === "council" ? { by: "council" } : {}), ...(job.questionInput.todo ? { todo: job.questionInput.todo } : {}), ...(job.questionInput.report ? { report: job.questionInput.report } : {}), askedRunId: job.questionInput.askedRunId } } : {}),
			// Issue #1309 part 3: `{ cause, try, of, pullRequest, head, base?, checks: [{ name, conclusion, url?, summary? }] }`, the
			// worker's own record of why this run goes back to its pull request. The second addition that is no webhook field,
			// after `matched`.
			...(followUp !== null ? { followUp } : {}),
			// Issue #1568: what people settled on this item, `[{ question, answer, answered, key?, covers? }]`, the oldest first. The third
			// addition that is no webhook field; the runner's asking tool reads it too, and refuses what stands here.
			...(settled.length > 0 ? { settled: settledForRun(settled, job.flow) } : {}),
			// Issue #1568: the lines that are true once the task is done, `["...", ...]`. The fourth.
			...(doneMeans.length > 0 ? { doneMeans } : {}),
			// Issue #1319: the other issues of the change this one is a part of, `[{ ref, branch }]`, each with the branch its own run pushes to.
			// References and branch names alone, the host's own words. The fifth.
			...(parts !== null && parts.length > 0 ? { parts: parts.map(({ ref, branch }) => ({ ref, branch })) } : {}),
			// Issue #1697: the pictures a person added to the task, `[{ path, says? }]`, or `{ gone: true, says? }` for one that is not kept any more. The sixth.
			...(pictures.length > 0 ? { pictures: picturesForEvent(pictures) } : {}),
			// Issue #1895: what a person gave the task in pi-dispatch, `{ things: [{ by, at, from?, outside?, text?, textPath?, new?, files? }], withheld? }`. The seventh.
			...(given !== null ? { given: givenForEvent(given) } : {}),
		};
		writeFile(join(jobDir, "event.json"), JSON.stringify(subset, null, 2), { mode: 0o444 });

		return { workspace, jobDir, sha, materialised, ...(job.mainCheck !== undefined ? { mainCheck: sha, ...(job.mainCheck.parts?.length > 0 && { mainParts: job.mainCheck.parts }) } : {}), ...(doneMeansAsked === true ? { doneMeansAsked: true } : {}), ...(session ? { session } : {}), ...(pin !== null ? { recoveryResolved: resolved } : {}) };
	} finally {
		// The askpass machinery must not outlive the prepare, and must never be agent-reachable.
		rmSync(askpass.dir, { recursive: true, force: true });
	}
}

/** The commit a test of main is on. The runner is told it too, so nothing but a commit id passes. */
function mainHeadOf(job) {
	const head = job.mainCheck?.head;
	if (typeof head === "string" && /^[0-9a-f]{40}$/.test(head)) return head;
	throw Object.assign(new Error("a test of main names no commit"), { piDispatchConfig: true });
}

/** A recovery pin: a full commit id and the checkpoint store's `file://` URL, nothing else (never a forge URL). */
function validPin(pin) {
	return pin !== null && typeof pin === "object" && typeof pin.sha === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(pin.sha) && typeof pin.from === "string" && pin.from.startsWith("file://");
}

/**
 * The `pull_request` body for event.json, from the job's PR target. `head`/`base` are attacker-controlled
 * fork DATA carried for the flow's own `gh` use; they are surfaced here, never used as a clone ref. Absent
 * when the target lacks them (a comment-triggered PR job resolves them from the number via `gh`).
 */
function prEventBody(target) {
	const body = { number: target.number, title: target.title, body: target.body };
	if (target.head) body.head = target.head;
	if (target.base) body.base = target.base;
	return body;
}
