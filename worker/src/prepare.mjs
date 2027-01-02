import { prepareQuestionGrouping } from "./question-group-runtime.mjs";
import { FOLDER_TASK_MOVED_REASON, folderTaskOfJob } from "./local-item.mjs";
import { prepareDispatcherDecision } from "./dispatcher-runtime.mjs";
import { prepareWorkflowStep } from "./dispatcher-workflow-runtime.mjs";
import { prepareModelPoolCheck } from "./model-pool-check-runtime.mjs";
import { stageAnswerDraft } from "./answerer-runtime.mjs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { resolveBackendName } from "./backend-registry.mjs";
import { configError, ensureJobsDir } from "./config.mjs";
import { FORGE_KINDS, LOCAL_EVENT_ID_RE } from "./triggers.mjs";
import { JOB_MCP_FILE } from "./mcp-config.mjs";
import { resolveJobImage } from "./image-preflight.mjs";
import { retainJobDir } from "./sandbox-store.mjs";
import { prepareGithubWorkspace } from "./prepare-github.mjs";
import { gitlabRemoteUrl } from "./gitlab-host.mjs";
import { forgejoRemoteUrl } from "./forgejo-host.mjs";
import { azureRemoteUrl } from "./azure-host.mjs";
import { buildGitLabPrompt } from "./gitlab-prompt.mjs";
import { buildForgejoPrompt } from "./forgejo-prompt.mjs";
import { buildAzurePrompt } from "./azure-prompt.mjs";
import { prepareLocalWorkspace } from "./prepare-local.mjs";
import { copySkillTree } from "./copy-tree.mjs";
import { recordedJobSize } from "./job-size.mjs";
import { scheduledForMillis } from "./bullmq-internals.mjs";
import { stageLiveFile } from "./live-transcript.mjs";
import { checkSecretFilesPlacement } from "./secret-files-placement.mjs";
import { withCutOff, withFolderQuestion } from "./prompt-fence.mjs";
import { GIVEN_JOB_DIR, givenForEvent, givenLayout, withGiven } from "./given-prompt.mjs";
import { picturesForEvent, taskPictureName, withPictures } from "./task-pictures.mjs";
import { todoPhotoName } from "./todo-photo.mjs";
import { settledForRun, withSettled } from "./settled.mjs";
import { InfraRetry } from "./processor.mjs";

/**
 * The subdirectory of the per-job dir a trigger's injected skills are copied into, so they reach the
 * container at `/job/trigger-skills` on the `/job:ro` bind that already exists.
 *
 * The runner spells the same last segment from its own side (TRIGGER_SKILLS_DIR in
 * image/runner/src/loader.mjs). It is not on this host and this file is not in that container, so the
 * duplication is forced. CHANGE BOTH, IN THE SAME COMMIT.
 */
export const TRIGGER_SKILLS_SUBDIR = "trigger-skills";

/**
 * The `prepareWorkspace` dispatcher the processor injects. Creates a per-job dir under `jobsDir`
 * (holding the read-only /job inputs) and routes by job kind: local jobs go to `prepareLocalWorkspace`,
 * forge-backed jobs to the preparer registered for their kind.
 *
 * The `flow` becomes a prompt hint; the actual skill is provided by the project's materialised
 * .pi/skills.
 *
 * `forgeFor(job)` yields the `{ auth, host }` pair for that job's forge (start.mjs owns the map). The
 * preparer is handed `host.resolveDefaultBranchSha` rather than the whole pair, so a preparer can only
 * resolve a SHA -- it gets no minting capability and no comment surface it has no business holding.
 *
 * `findPreviousRun` (run-history's `makeFindPreviousRun`) feeds the cron event context below; the
 * default returns null so an unwired dispatcher (tests, a bare construction) still writes a complete
 * event with `previousRunAt: null`.
 */
export function makePrepareWorkspace({
	jobsDir,
	globalPiDir = null,
	forgeFor,
	// #277. The deployment's default venue, for the sandbox stamp: a retained directory records the venue the
	// job resolved to through the SAME function the registry dispatches on, so the venue that ran and the
	// venue a sandbox later checks are one answer. Null (a DI seam) stamps no venue, and the sandbox refuses.
	defaultBackend = null,
	// REQ-RESURRECTABLE-SANDBOX. The DEPLOYMENT default image, resolved per job against the trigger's own
	// `run.image` through the SAME function the pre-spend preflight and run-container use -- so the tag that
	// was checked, the tag that ran and the tag a sandbox later re-opens are one answer by construction
	// rather than three call sites that happen to agree. Null leaves the stamp imageless, and
	// `resolveSandbox` then refuses rather than guessing.
	jobImage = null,
	findPreviousRun = () => null,
	// REQ-RESUMABLE-SESSION. The default returns null, so an unwired dispatcher -- tests, a bare
	// construction -- prepares exactly what it always did: no /session mount, nothing on disk.
	resolveSession = () => null,
	prepareLocal = prepareLocalWorkspace,
	// Issue #504 part B: where a local job's resolved folder may lie. `{ jobPaths, envelopeFile, authStoreDir }`: `jobPaths()` gives the
	// run roots and cron folders a folder named inside must stay inside, and `envelopeFile` the file whose folder no job
	// may mount. The host-only authStoreDir also protects the refresh store for every local job (#781), and `mcpAuthStore()`
	// the folder of the sign-ins to MCP servers, null while there is none (#1264). `scriptRoots` are the folders of this machine's scripts (#1362).
	// Null (a bare dispatcher) passes none, and prepareLocal then judges nothing but the folder itself.
	localPlacement = null,
	// Issue #505: `(job, { queueJobId }) => null | { body } | { outcome: "policy", reason }`, the portfolio snapshot builder
	// (portfolio-snapshot.mjs `makePortfolioSnapshot`). Asked only for a local job the processor confirmed as a portfolio
	// job (`portfolio: true` below); null (a bare dispatcher) writes no snapshot for any job. The queue's job id names the
	// job in the copy the console reads (issue #1318).
	portfolioSnapshot = null,
	// Issue #1254: `(job, project) => { body } | { outcome: "policy", reason }`, the roadmap snapshot builder
	// (roadmap-snapshot.mjs `makeRoadmapSnapshot`), asked only for a cron job the processor confirmed keeps a roadmap.
	roadmapSnapshot = null,
	// Keyed by `job.kind`, so a new forge is one entry rather than a new `if`. A kind with no entry falls
	// through to the throw below, which is what makes an unrouted job loud instead of a silent no-op.
	preparers = { github: prepareGithubWorkspace },
	// REQ-PER-TRIGGER-SKILLS. Injected so the copy is testable without a real host tree, and defaulted so
	// an unwired dispatcher behaves exactly as it did: a job with no `run.skillsDir` never calls it.
	injectSkills = copySkillTree,
	log = () => {},
	// Issue #464: creates the jobs dir and refuses one another account owns (config.mjs). Asked again before every job,
	// not only here: a temp cleaner (systemd-tmpfiles ages /tmp) can remove an idle jobs dir, and a name under the temp
	// dir that is gone is one any account can create next.
	ensureDir = (dir) => ensureJobsDir(dir),
	// Issue #524: how a thrown preparer's job dir is removed. A seam so the guard around it is testable.
	removeDir = (dir) => rmSync(dir, { recursive: true, force: true }),
	// Issue #643: stages the live transcript file of a job that has no resume transcript (live-transcript.mjs). A seam
	// so a test can refuse it; null stages nothing, and every job then runs as it did before the feature. start.mjs passes
	// null only when both readers of the file are off (PI_LIVE_TRANSCRIPTS=0 and PI_RUN_PROGRESS=0, issue #644).
	stageLive = stageLiveFile,
	// Issue #834: a merge grant's review prepares its own folder: the pull request's head, the base's `.pi/`, its input.
	// Null prepares none, and a review job is then refused before its container.
	mergeReview = null,
	// Issue #1240: a project's council prepares its own folder: no repository, only what its members read (council-runtime.mjs).
	councilRuntime = null,
	// Issue #1358: prepares a draft of a task (task-draft-runtime.mjs); unwired, such a job is refused free.
	taskDrafts = null,
	// Issue #1314: and a drafted fix (fix-draft-runtime.mjs).
	fixDrafts = null,
	// Issue #1358: gives a folder's task its words and its copy (folder-task-runtime.mjs); unwired, such a job is refused free.
	folderTasks = null,
}) {
	ensureDir(jobsDir);
	// `pin` (issue #645) is a recovery job's `{ sha, from }`: clone from the checkpoint store at the checkpoint's base
	// commit (prepare-github.mjs). Forge jobs only; a local job works on its folder in place and has no clone to pin.
	return async function prepareWorkspace(job, token, { queueJobId, piVersion = null, jobUser = null, podmanStore = null, portfolio = false, roadmap = null, size = null, mcp = null, pin = null, watchSecrets = null, localWorkspace = null, responseId = false, capabilities = [], settledFor = null, finishFor = null, partsFor = null, answerWords = null, photo = null, pictures = [], given = null } = {}) {
		ensureDir(jobsDir);
		const placement = checkSecretFilesPlacement(job, { jobsDir, globalPiDir });
		if (placement?.unavailable) throw new InfraRetry("the file secret placement boundary could not be read");
		if (placement) return placement;
		const jobDir = mkdtempSync(join(jobsDir, "job-"));
		const laid = given === null ? null : givenLayout(given.things);
		// Issue #524: a THROW out of anything below leaves `jobDir` to nobody. The processor tears down only what
		// it was handed, and a throw hands it nothing, so every config refusal raised in a preparer (a local folder
		// that does not exist, a forge kind with no preparer) and every infrastructure throw (a clone that failed)
		// left one empty `jobs/job-*` per attempt, forever. `discardOnPolicy` covers the RETURNED refusals; this
		// covers the thrown ones, in one place for every kind, rather than in each preparer that can throw.
		// A retry makes a fresh directory, so nothing is lost by removing this one.
		try {
			const prepared = await prepareInto(job, token, jobDir, { queueJobId, piVersion, jobUser, podmanStore, portfolio, roadmap, size, mcp, pin, watchSecrets, localWorkspace, responseId, capabilities, settledFor, finishFor, partsFor, answerWords, pictures, given: laid === null ? null : { things: laid.things, withheld: given.withheld } });
			// Issue #1475: the photo a person added to their report, beside the report that names it. The container reads /job and writes none of it.
			if (photo !== null && prepared?.jobDir && prepared.outcome !== "policy") writeFileSync(join(prepared.jobDir, todoPhotoName(photo.type)), photo.bytes, { mode: 0o444, flag: "wx" });
			// Issue #1697: and the pictures that came with the task, which its prompt names.
			if (prepared?.jobDir && prepared.outcome !== "policy") for (const p of pictures) if (!p.gone) writeFileSync(join(prepared.jobDir, taskPictureName(p.n, p.type)), p.bytes, { mode: 0o444, flag: "wx" });
			// Issue #1895: and the files a person gave the task since, in a folder of their own.
			if (prepared?.jobDir && prepared.outcome !== "policy" && laid !== null && laid.writes.length > 0) {
				mkdirSync(join(prepared.jobDir, GIVEN_JOB_DIR), { mode: 0o755 });
				for (const { name, bytes } of laid.writes) writeFileSync(join(prepared.jobDir, GIVEN_JOB_DIR, name), bytes, { mode: 0o444, flag: "wx" });
			}
			return prepared;
		} catch (error) {
			// GUARDED: a removal that fails (a busy mount, a permission flipped mid-job) must never replace the error
			// that is the job's actual outcome. The directory is then left, which is what happened before this catch.
			try {
				removeDir(jobDir);
			} catch {}
			throw error;
		}
	};

	// `responseId` (issue #1097, the #1094 leftover): the image declares `decisionResponseId`, so a grouping or answer draft
	// job may ask its runner for each classify answer's provider id (processor.mjs reads the label).
	// `settledFor` (issue #1568): `(session) => { settled, own }`, what is settled on the job's item once the session it goes on with is known.
	// `finishFor`: `() => { lines, ask }`, that item's finish line. `partsFor` (issue #1319): `() => [{ ref, branch }] | null`, the other parts of its set.
	// `pictures` (issue #1697): `[{ n, type, says, gone, bytes }]`, those that came with the task (task-pictures.mjs), none for most.
	// `given` (issue #1895): `{ things, withheld }` as given-prompt.mjs lays them out, null for a task that was given nothing.
	// `capabilities` (issue #1310): the job image's, which a review reads to ask for findings only of a runner that records them,
	// and a draft to give its pictures only to one that shows them.
	async function prepareInto(job, token, jobDir, { queueJobId, piVersion, jobUser, podmanStore, portfolio, roadmap, size, mcp, pin, watchSecrets, localWorkspace, responseId, capabilities, settledFor, finishFor, partsFor, answerWords, pictures, given }) {
		if (job.questionGrouping) return prepareQuestionGrouping(job, { jobDir, responseId });
		if (job.modelPoolCheck) return prepareModelPoolCheck(job, { jobDir });
		// Issue #1097: a dispatcher decision, an empty workspace and the watch decision gate.
		if (job.dispatcherDecision) return prepareDispatcherDecision(job, { jobDir });
		if (job.purpose === "merge-review") return mergeReview ? discardOnPolicy(await mergeReview.prepare(job, { jobDir, capabilities }), jobDir) : discardOnPolicy({ outcome: "policy", reason: "merge-review-invalid", budgetReserved: false }, jobDir);
		if (job.council) return councilRuntime ? discardOnPolicy(await councilRuntime.prepare(job, { jobDir }), jobDir) : discardOnPolicy({ outcome: "policy", reason: "council-unavailable", budgetReserved: false }, jobDir);
		// Issue #1358: a draft of a task, its repository's newest commit and the person's words (task-draft-runtime.mjs).
		if (job.fixDraft) return discardOnPolicy(fixDrafts ? fixDrafts.prepare(job, { jobDir }) : { outcome: "policy", reason: "fix-draft-invalid", budgetReserved: false }, jobDir);
		if (job.taskDraft) return discardOnPolicy(taskDrafts ? await taskDrafts.prepare(job, { jobDir, capabilities }) : { outcome: "policy", reason: "task-draft-invalid", budgetReserved: false }, jobDir);
		if (job.workflowStep) return prepareWorkflowStep(job, { jobDir });
		// The trigger's injected skills (REQ-PER-TRIGGER-SKILLS, issue #60), COPIED here rather than
		// mounted, and copied ONCE for every job kind because this is where local and forge converge.
		//
		// Copied, not bind-mounted, and that is the decision rather than the implementation. `:ro` bounds
		// the CONTAINER, not the host, and pi reads a skill's body on demand through the read tool, so a
		// live bind could change under a running agent -- the copy is what pins the instruction set for the
		// life of the job, exactly as materialising .pi/ at a fixed sha does for the repo's own. It also
		// answers symlinks once, on the side that can (copy-tree.mjs), instead of handing pi a tree whose
		// links it would follow. And it adds NO mount, so CONST-ISOLATION-CONTAINER-PER-JOB's enumeration
		// is untouched -- the same trade DES-OPERATOR-GLOBAL-OVERLAY made for staged packages.
		if (job.skillsDir) {
			const injected = injectSkills(job.skillsDir, join(jobDir, TRIGGER_SKILLS_SUBDIR));
			if (injected?.refused) {
				rmSync(jobDir, { recursive: true, force: true });
				return { outcome: "policy", reason: injected.refused };
			}
			// Counts only. `injected` carries no name and no path by construction, so this line cannot grow
			// a host path by a later edit (the same shape packages.mjs's `dropped` record has).
			log("trigger_skills_injected", { dirs: injected.dirs, files: injected.files, bytes: injected.bytes });
		}
		// The job's MCP servers (REQ-MCP-OPERATOR-SERVERS), as the processor's check passed them: written here, beside the
		// injected skills, for their reason (no new mount, and fixed for the life of the job). References only, never a
		// value (mcp-config.mjs `jobMcpDocument`), and read-only to the job like everything under /job.
		if (mcp) {
			writeFileSync(join(jobDir, JOB_MCP_FILE), `${JSON.stringify(mcp, null, 2)}\n`, { mode: 0o444 });
			log("mcp_config_written", { servers: Object.keys(mcp.servers).length, refs: Object.values(mcp.refs).reduce((n, list) => n + list.length, 0) });
		}
		// What `cleanup` needs to retain this run's directory, stamped here because this is the only place
		// that holds all of it at once. Applied to the RESULT rather than mutated in, so a preparer's
		// `{ outcome: "policy" }` refusal -- which carries no jobDir -- is passed through untouched.
		const sandbox = {
			jobId: queueJobId ?? null,
			kind: job.kind ?? null,
			image: resolveJobImage(job, jobImage),
			backend: resolveBackendName(job, defaultBackend),
			// Issue #341: WHO the job ran as, so a re-opened sandbox runs as the uid that owns these files. Only when the
			// processor decided it; a direct call stamps nothing, and the sandbox then decides from its own facts.
			...(jobUser ? { jobUser: { user: jobUser.user ?? null, home: jobUser.home ?? null } } : {}),
			// Issue #429: the podman store the run's container lived in, for a podman run only.
			...(typeof podmanStore === "string" && podmanStore !== "" ? { podmanStore } : {}),
			// Issue #596: the size the run's container had, so a re-opened sandbox gets the same memory and CPU weight.
			// Rebuilt (`recordedJobSize`), and only when the processor resolved one; a direct call stamps nothing.
			...(recordedJobSize(size) ? { size: recordedJobSize(size) } : {}),
		};
		if (job.kind === "local") {
			// Harness text above, operator DATA below: the fixed pointer line names /job/event.json so a
			// flow can discover the trigger context (mirroring the github prompt, which names the same
			// file); nothing in-container reads it otherwise. The pointer sits AFTER the flow hint and
			// BEFORE the operator's task, which stays verbatim (CONST-ISSUE-TEXT-IS-DATA).
			//
			// A command job (issue #189) bypasses ALL of that: the prompt is the slash invocation itself,
			// `/name args`, and nothing else -- no pointer line, no task, and critically NO trailing
			// newline, because pi hands everything after the first space to the handler as its argument
			// string verbatim, so a newline appended here would land inside the args. The pointer is
			// prose addressed to a MODEL reading instructions; a command handler is code, and its context
			// channel is /job/event.json itself, which prepare-local already writes for every local job.
			const pointer = "Context about this run -- its trigger and schedule -- is in /job/event.json.\n\n";
			// Issue #1358: a folder's task is read from the task itself, now: its job names it and holds no word of it.
			const ofTask = folderTaskOfJob(job) !== null;
			const asked = ofTask ? ((await folderTasks?.words(job)) ?? null) : job.task ?? "";
			if (asked === null) return discardOnPolicy({ outcome: "policy", reason: FOLDER_TASK_MOVED_REASON, budgetReserved: false }, jobDir);
			const task = job.command
				? `/${job.command}`
				: job.flow
					? `Use the "${job.flow}" skill for this task.\n\n${pointer}${asked}`
					: `${pointer}${asked}`;
			const event = localEventContext(job, queueJobId, findPreviousRun);
			// The snapshot only for a confirmed portfolio job, and never for a chained child or a manual run, whatever its data
			// says (the processor's gate already holds both; this keeps a direct caller to the same rule).
			// Issue #1568: what a person keeps for every run of the folder's project, as data. Not to a handler an event of a forge started, whose
			// input names no target on purpose, nor to a watch; a command reads it in its event file and its prompt stays its own.
			const settled = settledFor === null || job.localEvent !== undefined || job.watch ? [] : (await settledFor(null)).settled;
			// Issue #1474: what an earlier run of a folder's task asked, and the answer this one goes on with. Its prompt quotes no comment, so it holds the answer itself.
			const question = ofTask ? job.questionInput : undefined;
			const told = { ...event, ...(settled.length > 0 && { settled: settledForRun(settled, job.flow) }), ...(question && { question }), ...(pictures.length > 0 && { pictures: picturesForEvent(pictures) }), ...(given !== null && { given: givenForEvent(given) }) };
			const snapshot = portfolio === true && typeof portfolioSnapshot === "function" && event.source === "cron" ? { portfolio: () => portfolioSnapshot(job, { queueJobId }) } : typeof roadmap === "string" && typeof roadmapSnapshot === "function" && event.source === "cron" ? { roadmap: { project: roadmap, build: () => roadmapSnapshot(job, roadmap) } } : {};
			const onCopy = (prepared) => (ofTask && prepared?.outcome !== "policy" ? folderTasks.copy(prepared, job) : prepared);
			return withLiveFile(discardOnPolicy(stampSandbox(await onCopy(await prepareLocal({ folder: job.folder, task: job.command ? task : withCutOff(withSettled(withFolderQuestion(withGiven(withPictures(task, pictures), given), question, answerWords), settled), job.faultAgain, { folder: true }), jobDir, event: told, secretFilesJobsDir: jobsDir, ...(localWorkspace ? { localWorkspace } : {}), ...(job.watch ? { watch: job.watch, watchDecisionModel: job.watchDecisionModel, watchSecrets } : {}), ...(localPlacement ? { jobPaths: localPlacement.jobPaths, envelopeFile: localPlacement.envelopeFile ?? null, authStoreDir: localPlacement.authStoreDir ?? null, ...(typeof localPlacement.mcpAuthStore === "function" ? { mcpAuthStore: localPlacement.mcpAuthStore } : {}), ...(typeof localPlacement.agentAuthStore === "function" ? { agentAuthStore: localPlacement.agentAuthStore } : {}), ...(typeof localPlacement.modelRelayFolder === "function" ? { modelRelayFolder: localPlacement.modelRelayFolder } : {}), ...(Array.isArray(localPlacement.scriptRoots) ? { scriptRoots: localPlacement.scriptRoots } : {}), ...(typeof localPlacement.sandboxDir === "string" ? { sandboxDir: localPlacement.sandboxDir } : {}), ...(typeof localPlacement.residentDirectories === "function" ? { residentDirectories: localPlacement.residentDirectories } : {}) } : {}), ...snapshot })), sandbox), jobDir));
		}
		const prepare = preparers[job.kind];
		if (prepare) {
			const host = forgeFor?.(job)?.host;
			return withLiveFile(discardOnPolicy(stageAnswerDraft(job,
				stampSandbox(
					await prepare(job, token, {
						jobDir,
						resolveDefaultBranchSha: host?.resolveDefaultBranchSha,
						// The head ref a pull/merge-request job keys on comes from the FORGE API, never the webhook
						// payload: an issue_comment on a PR carries no head at all, and a payload-supplied head repo
						// is attacker-controlled data that must not decide which transcript a job is handed.
						resolvePullRequestHead: host?.resolvePullRequestHead,
						resolveSession,
						piVersion,
						// Only when set, so a preparer injected by a caller that predates it is called exactly as before.
						...(pin ? { pin } : {}),
						...(settledFor ? { settledFor } : {}),
						...(finishFor ? { finishFor } : {}),
						...(partsFor ? { partsFor } : {}),
						...(pictures.length > 0 ? { pictures } : {}),
						...(given !== null ? { given } : {}),
					}),
					sandbox,
				),
				{ responseId },
			), jobDir));
		}
		throw new Error(`unknown job kind: ${job.kind}`);
	}

	/**
	 * Issue #643: every job gets a live transcript file, so its run can be watched (live-transcript.mjs) and, since issue
	 * #644, its progress read (run-progress.mjs). A resume
	 * job's staged transcript IS that file, so it is left exactly as `resolveSession` made it; any other prepared job
	 * gets an empty one at the same place, with no store key and nothing to promote. A refusal (no `jobDir`) passes
	 * through. A file that could not be staged is said, and the job runs without one, as every job did before.
	 */
	function withLiveFile(prepared) {
		if (!prepared?.jobDir || prepared.outcome === "policy" || prepared.session || typeof stageLive !== "function") return prepared;
		const live = stageLive(prepared.jobDir);
		if (!live) {
			log("live_transcript_unstaged", { kind: prepared.sandbox?.kind ?? null });
			return prepared;
		}
		return { ...prepared, live };
	}
}

/**
 * The trigger context a local job's `/job/event.json` carries (INT-CONTAINER-JOB-INPUTS). Source is
 * derived from the job data alone: a chained child carries `parentJobId`/`chainDepth` (queue.mjs sets
 * them only on chains), a scheduled job carries the cron-only `trigger` field (schedules.mjs), and
 * everything else is the operator's own `pi-dispatch run` -- manual.
 *
 * For cron, the scheduled-for instant comes from BullMQ's deterministic `repeat:<id>:<millis>` jobId
 * (DES-CRON-VIA-BULLMQ-SCHEDULER) -- the wiring injects it as `queueJobId`. When the id is missing or
 * unparseable the lookup is SKIPPED: both `scheduledFor` and `previousRunAt` are null, never a guess.
 */
function localEventContext(job, queueJobId, findPreviousRun) {
	if (job.localEvent !== undefined) {
		const event = job.localEvent;
		if (typeof event?.id !== "string" || !LOCAL_EVENT_ID_RE.test(event.id) || !FORGE_KINDS.includes(event?.forge)) throw configError("the local event identity is invalid");
		// A coalesced run may represent many targets. The handler reads current state itself: even a
		// valid title, label, author or last target would be misleading and must not become command input.
		return { source: "forge", trigger: { id: event.id }, forge: event.forge };
	}
	if (job.watch) return { source: "watch", trigger: { id: job.watch.ruleId }, fingerprint: job.watch.finding.fingerprint, severity: job.watch.finding.severity, count: job.watch.finding.count, firstSeen: job.watch.finding.firstSeen, lastSeen: job.watch.finding.lastSeen };
	if (job.parentJobId !== undefined || job.chainDepth !== undefined) return { source: "chain" };
	if (job.trigger) {
		// A slot past a Date's last instant (8.64e15 ms; the id grammar takes 16 digits) is unparseable too: `toISOString`
		// throws on it, and a hand-written `repeat:<id>:9999999999999999` must not fail the prepare (run-history.mjs's
		// `queuedAtOf` guards its slot the same way).
		const slot = scheduledForMillis(queueJobId);
		const millis = Number.isSafeInteger(slot) && slot >= 0 && slot <= 8.64e15 ? slot : null;
		return {
			source: "cron",
			trigger: job.trigger,
			scheduledFor: millis === null ? null : new Date(millis).toISOString(),
			previousRunAt: millis === null ? null : (findPreviousRun({ schedulerId: job.trigger.id, beforeMillis: millis }) ?? null),
		};
	}
	return { source: "manual" };
}

/**
 * Attach the sandbox stamp to a successful prepare, and to nothing else.
 *
 * A preparer's determinate refusal (`{ outcome: "policy", reason: "sha-gone" }`) carries no `jobDir`, so
 * it is returned verbatim: there is no directory to retain and the processor's policy branch reads the
 * same object it always did.
 */
function stampSandbox(prepared, sandbox) {
	if (!prepared?.jobDir) return prepared;
	return { ...prepared, sandbox };
}

/**
 * Remove the mkdtemp'd job dir when the preparer REFUSED, because nothing downstream will.
 *
 * A determinate refusal carries no `jobDir` (see stampSandbox), and both teardown paths -- `cleanup`
 * and `makeCleanup`'s retention branch -- guard on `prepared?.jobDir`. So the directory this function
 * created two dozen lines up, which by then may hold a partial clone, was simply left on disk: one
 * per refusal, forever. That has been true of `sha-gone` since it shipped and was only ever invisible
 * because refusals are rare; issue #60 adds cap refusals that a misconfigured repo hits on EVERY
 * delivery, which turns a slow leak into a fast one.
 *
 * Deliberately not folded into stampSandbox: that function's job is to decide what a RESULT carries,
 * and a filesystem side effect hidden inside it would be the kind of thing the next reader has to
 * discover. Deliberately `rmSync` rather than the async `rm`, so the directory is gone before the
 * refusal is returned and no teardown ordering has to be reasoned about.
 */
function discardOnPolicy(prepared, jobDir) {
	if (prepared?.outcome !== "policy") return prepared;
	rmSync(jobDir, { recursive: true, force: true });
	return prepared;
}

/** Remove a per-job dir after the run. The workspace (the operator's folder) is never touched here. */
export async function cleanup(prepared) {
	if (prepared?.jobDir) await rm(prepared.jobDir, { recursive: true, force: true });
}

/**
 * The teardown the worker injects: retain this run's directory for a bounded window instead of deleting
 * it, so `pi-dispatch sandbox` can re-open it (REQ-RESURRECTABLE-SANDBOX).
 *
 * With the window at 0 -- the documented "off" -- this IS `cleanup`, by the same `rm` on the same path,
 * so a deployment that does not want retention keeps today's behaviour exactly rather than a
 * near-equivalent of it. `retainJobDir` owns the other branch entirely, including removing `jobDir` on
 * every failure path, which is why there is no `rm` here to pair with it.
 *
 * THE RETAINING BRANCH NEVER THROWS (`retainJobDir`): a retention fault must not be the thing that turns a
 * paid, completed run into a failure. The two branches that remove instead, the window at 0 and a run that
 * keeps none (below), are `cleanup`, and reject when its `rm` fails; the processor swallows that in its `finally`.
 *
 * `retains(job)` (issue #1023) is the worker's read of the job's own trigger when the run ends
 * (`makeCheckRetainSandbox`, triggers-file.mjs): `false` only for a local command run whose trigger says
 * `run.retainSandbox: false` right now. The run's directory then goes the way it goes with the window at 0, by that
 * same `rm`, on EVERY outcome of the run (it completed, it failed, it timed out, it was stopped): the flag says nothing
 * is kept, and an operator who wants to look at a failing command turns it off. One line says so,
 * `sandbox_not_kept { jobId }`, after the directory is gone, never before: when the removal fails the line is not
 * written and the directory stays in the jobs directory. Nothing removes it while this worker runs. Its next BOOT
 * does, with the other job directories left behind (`sweepOrphanJobDirs`), once the directory is older than that
 * sweep's bound and only if it can be removed then (`job_dir_sweep_failed` with the code otherwise, and it stays).
 * Anything else keeps the run: no reader (every caller but
 * the worker), a reader that throws, an answer that is not exactly `false`, and no job handed in. The run's record,
 * its log lines, its live transcript and its artifacts are not in this directory's keeping and stay as they were.
 */
export function makeCleanup({ sandboxDir, retentionHours = 0, log = () => {}, retains = () => true } = {}) {
	return async function cleanupWithRetention(prepared, { job = null, retrySandboxAttempt = null } = {}) {
		if (!prepared?.jobDir) return;
		if (!sandboxDir || retentionHours <= 0) {
			await cleanup(prepared);
			return;
		}
		let keep = true;
		try {
			keep = job === null || retains(job) !== false;
		} catch {
			keep = true;
		}
		if (!keep) {
			await cleanup(prepared);
			log("sandbox_not_kept", { jobId: prepared.sandbox?.jobId ?? null });
			return;
		}
		retainJobDir(prepared, { sandboxDir, retentionHours, log, retrySandboxAttempt });
	};
}

/**
 * The per-forge preparer map `makePrepareWorkspace` dispatches on.
 *
 * Every forge shares `prepareGithubWorkspace`: the askpass helper, the hardening flags, the gone-SHA
 * markers, the pinned detached checkout and the read-only event.json are facts about git and about this
 * project, not about GitHub. Only two things differ, and both are injected -- where the clone comes from,
 * and how the agent's envelope is phrased. A second copy of the clone path would be a second place to fix
 * a clone bug, and the copy that did not get fixed would be the one nobody was looking at.
 *
 * Exported so the wiring is assertable: a job cloning from the wrong forge is a silent failure -- the URL
 * simply would not exist, or worse, would.
 */
export function makeForgePreparers({ gitlabApiUrl = null, forgejoApiUrl = null, azureOrgUrl = null, prepareForge = prepareGithubWorkspace } = {}) {
	return {
		github: prepareForge,
		gitlab: (job, token, opts) =>
			prepareForge(job, token, {
				...opts,
				remoteUrlFor: (j) => gitlabRemoteUrl(gitlabApiUrl, j.repo),
				buildPrompt: buildGitLabPrompt,
			}),
		forgejo: (job, token, opts) =>
			prepareForge(job, token, {
				...opts,
				remoteUrlFor: (j) => forgejoRemoteUrl(forgejoApiUrl, j.repo),
				buildPrompt: buildForgejoPrompt,
			}),
		azure: (job, token, opts) =>
			prepareForge(job, token, {
				...opts,
				// Azure's clone URL is `<org>/<project>/_git/<repo>` -- built from the job's structured scope,
				// not from its `repo` label, because that label is `project/repo` and reassembling a URL from
				// a display string is how the wrong repository gets cloned.
				remoteUrlFor: (j) => azureRemoteUrl(azureOrgUrl, j),
				buildPrompt: buildAzurePrompt,
			}),
	};
}
