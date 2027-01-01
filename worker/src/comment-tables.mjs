/**
 * The worker's fixed forge-comment sentences, one leaf module (issue #710, `INT-REASON-CATALOG`).
 *
 * WHY THEY LIVE HERE AND NOT BESIDE THEIR CALL SITES. Each table used to sit in the module that posts it (the processor,
 * the wiring in start.mjs, the pickup gate in index.mjs, the OpenShell adapter), and #710's reason catalog
 * (reason-catalog.mjs) is built FROM them, never from a copy, so it must import them. Importing those modules would pull
 * the whole job path into everything that explains a reason: the operator console and the `/dispatch` panel bundle the
 * catalog, and the processor alone drags in pi-ai's provider tables, index.mjs a BullMQ worker, start.mjs every forge
 * client. So the tables moved here, to a module that imports only reason constants from modules those surfaces already
 * load, and every module that posts one imports it from here and re-exports it under its old name, so no import changed.
 *
 * THE RULE FOR EVERY ENTRY, unchanged by the move: a FIXED sentence, path-free, naming no model, size, project, secret
 * name or anything a payload or a container wrote, because a forge comment's reader may be an issue author and a local
 * job's comment lands in a service log. A comment that must carry a runtime value (a wait profile, an image ref, a cap's
 * numbers) stays a template at its call site, and the catalog holds a general sentence for its reason instead.
 * ONE COMMENT IS NOT IN THIS TABLE AND NAMES WHAT A CONTAINER WROTE: a forge job's artifacts comment (issue #920,
 * `artifacts-comment.mjs`), which lists each kept file by name. It is a report on the run, not a refusal, and its names
 * are held to the artifacts charset (letters, digits, dot, dash, underscore, at most 64), set in backticks, and left out
 * when the text could spell the trigger's phrase.
 *
 * Moving a sentence here never changes its bytes: the comment tests compare what was posted against these exports, and
 * the catalog's own test holds each derived sentence identical (===) to the entry it came from.
 */

import { OPENSHELL_BIND_LINGERING } from "./backends.mjs";
import { EXIT_OOM_KILLED } from "./run-history.mjs";
import { QUESTION_TODO_OPTIONS } from "./question-contract.mjs";

// ── The processor's (worker/src/processor.mjs re-exports every name) ────────────────────────────────────────────────────

// The post-spend terminal comments (issue #288). Every FREE refusal above the container already comments;
// these are the paths where money was spent and the run still ended without the agent's own status step,
// which used to tell the issue nothing (REQ-JOB-STATUS-COMMENTS' acceptance -- "exactly one completion or
// failure comment" -- held only below the spend line). Keyed by the reason token so a new abort
// classification adds a ROW here, never a re-plumb; sentences are FIXED and path-free, because for a
// local job the adapter logs the full text into a persistent service log (the "this folder" discipline
// at the scope-cap refusal). The completed path stays silent on purpose: exit 0 is where the AGENT'S own
// status comment lives (the prompt contract instructs it, including for "I cannot fix this"), and exit 2
// by construction means the agent was cut off before that step.
// EXPORTED only so a test can hold every RUNNER_POLICY_REASONS member to a row here (issue #437 review).
/**
 * Issue #1409: a job without a fork that carries a thinking level outside pi's seven. The loader never writes one, so
 * the job was made by hand or read from a damaged store; it names the key and the list, never the value.
 */
export const THINKING_LEVEL_INVALID_COMMENT = "Refused: this job asks for a thinking level that is not one of off, minimal, low, medium, high, xhigh or max, so no container was started and nothing was spent. Check the trigger's `run.thinkingLevel` and re-run it. Not run.";
export const MODEL_AGENTS_INVALID_COMMENT = "Refused: the base commit's agent definitions are invalid. Fix their frontmatter and retry. Not run.";

/** An idle stop of a run whose runner never got as far as its session (issue #1864): there is no work that could be partial. */
export const IDLE_BEFORE_WORK_COMMENT = "Stopped: this run was still starting when its idle limit was reached, so it was ended. It had not begun to work, so there is no partial work. Not retried.";

export const TERMINAL_COMMENTS = {
	"model-pool-check-refused": "Stopped: the model pool check's model or input could not be used in the job image, before any call. Not retried.",
	// Issue #1240. Two refusals before any call, so each says that nothing was spent.
	"council-refused": "Stopped: the council's input or one of its members' models could not be used in the job image, before any call. The request waits for a person. Not retried.",
	"council-over-cap": "Stopped: what each member is asked first, beside one vote and reading what the request is about, could cost more than this council may, so no member was asked and nothing was spent. The request waits for a person. Not retried.",
	"question-group-refused": "Stopped: the reviewed grouping model or private input could not be used. Check Zero touch status. Not retried.",
	"question-group-unanswered": "Stopped: the classifier returned no confident grouping. Check Zero touch status. Not retried.",
	"model-roles-invalid": "Stopped: the job image could not read its reviewed model roles and agent definitions. Rebuild the image and check its job inputs. Not retried.",
	"model-roles-shadowed": "Stopped: another extension registered the reserved subagent tool, so reviewed model role resolution cannot be guaranteed. Remove the conflicting extension. Not retried.",
	"worker-abort": "Stopped: the worker ended this run before it finished (a worker shutdown). Partial work may exist. Not retried.",
	// Issue #888. Which limit ended the run, never its value: the limits are operator configuration.
	"idle": "Stopped: too little happened in this run for its idle limit (no AI reply, no tool output, and next to no work in the container), so it was ended. Partial work may exist. Not retried.",
	"stalled": "Stopped: the AI took no step in this run for its stall limit, although the container stayed busy (often a command that never ends), so it was ended. Partial work may exist. Not retried.",
	"max-minutes": "Stopped: this run reached its time limit. Partial work may exist. Not retried.",
	"credential-expired": "Stopped: a credential this run uses could not be renewed before it ran out, so its next calls would have failed. Partial work may exist. Not retried.",
	"operator-cancel": "Stopped: the operator cancelled this run. Partial work may exist. Not retried.",
	"agent-cancel": "Stopped by a delegated agent. Partial work may exist. Not retried.",
	// Issue #1358: no draft of a task is on an item, so this is never posted; the table has every reason a runner refuses with.
	"task-draft-invalid": "Stopped: the queued draft, of a task, of a goal's tasks or of a project's parts, or a look at the goals, was malformed, or this worker or its job image cannot read it. No call was made. Not retried.",
	"fix-draft-invalid": "Stopped: the queued draft of a fix was malformed, or this worker or its job image cannot read it. No call was made. Not retried.",
	"answer-draft-refused": "Stopped: the restricted draft job refused its configuration or inputs. No answer was sent. Not retried.",
	"secret-files-unusable": "Stopped: the job could not verify its secret files, their ownership or their private permissions. Check the container mounts and rebuild the image. No agent call was made. Not retried.",
	"runner-policy": "Stopped: the run ended inside the container before finishing (a turn or token budget, or an in-container configuration refusal). Partial work may exist. Not retried.",
	// Issue #437. Names the cause but never the provider's own message, which may echo a key fragment. "Or
	// access" because a 403 is as often a key that works but may not use this model or route as a bad key.
	"provider-auth-refused": "Stopped: the AI provider refused this worker's credentials or access (an authentication or permission error). The operator needs to check the provider key and what it is allowed to use. Not retried.",
	// Issue #950. Names the refusal and never its explanation: that is the provider's prose about what the job was asked,
	// which the runner keeps off the exit line, and the comment's reader may be anyone who can read the issue.
	"provider-stop-refusal": "Stopped: the AI model refused to continue this request, and its provider ended the reply with a refusal. The same request is likely to be refused again. Partial work may exist. Not retried.",
	// Issue #1311. The relay's own refusal of a call: said apart from the provider's, whose key is not the cause.
	"model-relay-refused": "Stopped: the model relay on the worker's machine refused one of this run's AI calls, so it was not made. The provider was not asked and its key is not the cause. Partial work may exist. Not retried.",
	// Issues #501, #502. The two stops name the policy, never the amount or the model: both are operator
	// configuration, and the comment's reader may be an issue author who can act on neither.
	"cost-cap": "Stopped: the next AI call could have taken this run past its cost limit, so it was not made. Partial work may exist. Not retried.",
	"model-not-allowed": "Stopped: the run tried to call an AI model this trigger does not allow, or to change an AI request in a way it does not allow, so the call was not made. Partial work may exist. Not retried.",
	// Issue #1008: the list-price allowance for subscription calls, named as such and never by its amount, for the same reason.
	"subscription-allowance": "Stopped: this run reached its allowance for subscription AI calls, counted at list price, or could no longer count against it because a subscription call's cost could not be read, so its next subscription call was not made. Partial work may exist. Not retried.",
	"cost-cap-unenforceable": "Stopped: this run has a cost limit, and the job image could not enforce it before each AI call, so nothing was sent to the AI provider. The operator needs to update the job image. Not retried.",
	"model-policy-unenforceable": "Stopped: this run is limited to certain AI models, and the job image could not enforce that before each AI call, so nothing was sent to the AI provider. The operator needs to update the job image. Not retried.",
	// The runner's refusals of the job's MCP servers, each before the prompt. Never the server's name, its host or a
	// variable: the exit line carries the name and the cause in its message, which the worker never parses (it reaches
	// the worker's log as the container's output). Each says what the operator can check; the issue's author can act on
	// none of it.
	"mcp-unavailable": "Stopped: an MCP server this trigger names could not be used (it did not start, failed its handshake or refused the connection, an authentication error among them), so the run ended before the agent started. The operator needs to check that server and the job image. Not retried.",
	"mcp-config-invalid": "Stopped: the list of MCP servers the worker wrote for this job is not one the job image accepts, so the run ended before the agent started. The operator needs to run a worker and a job image of the same release. Not retried.",
	"mcp-config-mismatch": "Stopped: the MCP servers the worker wrote for this job are not the ones it named for it, so the run ended before the agent started. The operator needs to run a worker and a job image of the same release. Not retried.",
	"mcp-secret-missing": "Stopped: a credential an MCP server this trigger names needs was not set inside the job, so the run ended before the agent started. The operator needs to check the secrets this trigger passes. Not retried.",
	"mcp-command-missing": "Stopped: the job image does not have the program an MCP server this trigger names runs, so the run ended before the agent started. The operator needs to install that server in the job image or the overlay. Not retried.",
	"mcp-shadowed": "Stopped: another extension in this job registers a tool or command that only the job's MCP servers may, so the run ended before the agent started. The operator needs to remove that extension or this trigger's MCP servers. Not retried.",
	// Issue #625. The runner's two refusals of a job armed with run.awaitInput, each before the prompt.
	"await-input-shadowed": "Stopped: another extension in this job registers the tool a run uses to stop and wait for an answer, so the run ended before the agent started. The operator needs to remove that extension or this trigger's run.awaitInput. Not retried.",
	"await-input-without-session": "Stopped: this run may stop to wait for an answer but had nowhere to keep its work, so it ended before the agent started. The operator needs to run a worker and a job image of the same release. Not retried.",
	// Issue #644. The runner's refusal of a job armed with run.progress, before the prompt.
	"report-progress-shadowed": "Stopped: another extension in this job registers the tool a run uses to report its progress, so the run ended before the agent started. The operator needs to remove that extension or this trigger's run.progress. Not retried.",
	"note-propose-shadowed": "Stopped: another extension in this job registers the tool a run uses to propose a note about its project, so the run ended before the agent started. The operator needs to remove that extension or this trigger's run.proposeNotes. Not retried.",
	// Issue #800. The runner's refusal of a name in run.excludeExtensionTools that no staged package or overlay extension brought, before the prompt. An extension may have made calls
	// while it loaded, so nothing here says nothing was spent, and the sentence names each cause a person can act on: no run of it can tell them apart.
	"exclude-tool-not-loaded": "Stopped: run.excludeExtensionTools names a tool no staged package or overlay extension in this job registered when it loaded, so the run ended before the agent started. That key names what those bring: a repository's own tool of that name does not count, though the key still removes it from the session. The name may be misspelled, the package that brings the tool may be missing on this host, or the extension may register it later. The operator needs to fix the name, stage the package, exclude that extension, or take off a tool only a repository registers. Not retried.",
	// Issue #1778. An agent that says it is done after a tool it asked for was refused.
	"agent-tool-refused": "Stopped: the AI said it was done, but a tool it asked for was refused, so the work may be missing a part. What it changed is kept. Not retried.",
	// Issue #1843. The other stops of a run with an agent that is not pi. None names the agent or its account: the reader may be anyone.
	"agent-did-nothing": "Stopped: the AI said it was done without using one tool, so nothing was read and nothing was changed. Not retried.",
	"agent-stopped": "Stopped: the agent did something of its own that pi-dispatch does not let it do, or something in the job spoke in its place. What was changed is kept. Not retried.",
	"agent-tools-lost": "Stopped: the agent lost the tools of this job while it worked, so it could not finish. What it changed is kept. Not retried.",
	"agent-signed-out": "Stopped: the agent this job runs with is not signed in on the machine that took it, or its provider takes that sign-in no more. pi did not take it over, since it would draw from another limit. The operator needs to sign it in. Not retried.",
	"agent-model-unknown": "Stopped: the agent this job runs with does not have its model. Nothing was changed. The operator needs to choose another model for it, or run it with pi. Not retried.",
	// Issue #646. The runner's two refusals of a job armed with run.steer, each before the prompt. Both are a worker and
	// image mismatch (the worker arms steering only with the inbox mount and an exit key), so both name that fix.
	"steer-inbox-missing": "Stopped: this run may receive messages while it works but could not read where they arrive, so it ended before the agent started. The operator needs to run a worker and a job image of the same release. Not retried.",
	"steer-no-exit-key": "Stopped: this run may receive messages while it works but had no key to confirm their delivery with, so it ended before the agent started. The operator needs to run a worker and a job image of the same release. Not retried.",
	// Issue #596. Never the size or the project: both are operator configuration, and the reader may be an issue author
	// who can act on neither. The worker log and the run record carry them.
	[EXIT_OOM_KILLED]: "Stopped: the job's container ran out of memory and was stopped. Partial work may exist. Not retried, because the same size would stop the same way. The operator can raise this job's memory size.",
};

// Issue #625: the one comment the COMPLETED path posts, on a run that ended awaiting-input. The agent posted its own
// question (the tool tells it to, before it ends); this says how the run continues. Fixed and path-free, the
// TERMINAL_COMMENTS rule, and it carries no model text: the question never crosses the exit line.
// On an issue any reply continues it (the receiver routes it on the marker); a pull request's reply keeps the phrase,
// since its session key needs a head branch that costs a token to read (parked.mjs).
export const PARKED_COMMENT = "This run stopped to wait for an answer to the question above. Reply here, and the next run continues from here.";
export const PARKED_COMMENT_PR = "This run stopped to wait for an answer to the question above. Reply in a comment that starts with this repository's pi-dispatch comment phrase, and the next run continues from here.";
/**
 * Issue #1566: what stands behind the comment of a run that asked several questions at once, in either mode: how one reply
 * answers them all, and where a person can take them one by one. Fixed and model-free as the comment before it.
 */
export const QUESTION_SET_COMMENT = "It asked more than one question: answer them all in one comment, each by its number with one of its choices or in your own words, or take them one by one in the operator console, which sends them together.";
/** The park comment of a run that keeps its conversation; `set` for one that asked several questions at once (issue #1566). */
export function parkedComment(target, { set = false } = {}) {
	const text = target?.type === "pull_request" ? PARKED_COMMENT_PR : PARKED_COMMENT;
	return set ? `${text} ${QUESTION_SET_COMMENT}` : text;
}

// Issue #917: the one comment a FRESH-mode question posts when its record opens (never on a re-ask of an open one, so a
// review that asks again on every push adds no comment). The agent posted its own question; this says how it is
// answered and what happens then. Fixed and model-free, PARKED_COMMENT's rule: the question never crosses the exit line.
// One per answer option, since an approve-decline question binds only a decision and any other comment runs as usual.
// Issue #1165: a choice question binds `/choose` and one of its keys, and since issue #1566 a person's own words. The comment names no key and no label: the
// agent's own question names its choices, and a label is model text.
export const QUESTION_OPEN_COMMENT = "This run asked the question above and ended. Answer it in a comment that starts with this repository's pi-dispatch comment phrase (the next such comment is taken as the answer), or from the operator console. A new run of the same flow then starts with the question and the answer.";
export const QUESTION_OPEN_DECISION_COMMENT = "This run asked for the decision above and ended. Reply with this repository's pi-dispatch comment phrase followed by /approve, or /decline and an optional reason, or decide from the operator console. A new run of the same flow then starts with the decision. Any other comment runs as usual.";
export const QUESTION_OPEN_CHOICE_COMMENT = "This run asked the question above and ended. Reply with this repository's pi-dispatch comment phrase followed by /choose and one of the keys the question names, or by your own words (the next such comment is taken as the answer), or answer from the operator console. A new run of the same flow then starts with the question and the answer.";
/**
 * Issue #1470: the one comment a To do posts when its record opens, in either mode. It says first that a reply here reports
 * nothing: a forge comment never settles a To do, so a person who answers on the item as they would a question would wait for
 * ever. Fixed and model-free as the others are: what is asked stands in the agent's own comment above.
 */
export const QUESTION_OPEN_TODO_COMMENT = "This run ended and left the To do above for a person. A reply here does not report it: an operator ticks its steps, says when an ordered thing arrives, and reports it as done or as something that cannot be done, in the operator console or with `pi-dispatch chat` and the address of this page. A new run then goes on with the report. Any other comment runs as usual.";
/** Issue #1743: where its steps are done, by the one place they share. The item's readers may be anyone, so it says no more of a step than that. */
export const TODO_WHERE_COMMENTS = Object.freeze({
	computer: "It is done on a computer.",
	page: "It is done on a web page.",
	message: "It is a message to send.",
	place: "It is work by hand, at the thing itself.",
	several: "Its steps are done in more than one place.",
});
/** Issue #1581: the question about main, whose words no run posted: they come first, then its choices and how to answer. */
export const mainAskComment = (record) => [record.text, "", ...(record.choices ?? []).map((c) => `- ${c.label}: \`/choose ${c.key}\``), "", "Reply with this repository's pi-dispatch comment phrase followed by /choose and one of the keys above, or answer in the operator console. To say something else, put your own words after the phrase: a new run then goes on with them."].join("\n");
/** Issue #1573: the same where the review of the run's change left it, for a test only a person can do. */
export const REVIEW_TODO_COMMENT = "The review of this change found nothing left for pi to do, and a test that only a person can do. It is a To do on this item, and a reply here does not report it: an operator ticks its steps and reports it as done or as something that cannot be done, in the operator console or with `pi-dispatch chat` and the address of this page. A new run then goes on with the report. No merge grant merges the change while it is open, and where the review rejected the change its merge stays a person's.";
/** What a person hears whose bare word on a request that a council had settled came too late for it (`council-word-late`, issue #1241): something else was asked there since, or what was settled is no longer kept. */
export const COUNCIL_LATE_COMMENT = "This reply was about a request that a council had settled. Before it was read something else was asked here, or that request was no longer kept, so it answers nothing and started nothing. Where something on this item waits for you now, reply to that.";
/**
 * Issue #1470: what stands behind the opening comment of a question whose run should have kept its conversation and could not (too
 * large, locked, a full disk): the run its answer starts knows the question and the answer, and none of what came before.
 */
export const QUESTION_UNSAVED_COMMENT = "This run's conversation could not be saved, so the new run starts without it.";
/**
 * Issue #1470: what the item hears where the run that took its answer, or a person's report, was refused before it started. The
 * refusal says why in its own comment; this says that nothing was lost and what to do, since the item read that an answer came.
 */
export const QUESTION_GIVEN_BACK_COMMENT = "The run that was to go on with this answer did not start, so the question is open again and can be answered again.";
/** Issue #1567: the same where the paused run that asked was going on with the answer as its worker was lost: whether it read it is not known. */
export const QUESTION_LOST_COMMENT = "The worker of the run that was to go on with this answer was lost as it did, so the question is open again and can be answered again. That run may have done a little work already, so look at the branch first.";
export const TODO_GIVEN_BACK_COMMENT = "The run that was to go on with this report did not start, so the To do is open again. An operator can send the same report again, in the operator console or with `pi-dispatch chat` and the address of this page.";
/**
 * Issue #1238: the park comment of an approval whose request offers named choices beside Approve and Decline. Like the
 * question's, it names no key and no label (model text): the request's own summary on the forge says them.
 */
export const APPROVAL_CHOICE_COMMENT = "Approval requested. Reply /approve, /decline followed by an optional reason, /choose and one of the keys the request names, or ask a question. A named choice continues the run with that choice and approves nothing. Only an authorized reply can continue the saved run.";
/** Issue #1567: `question-answered`, where the run that asked waits paused or has just gone on: which of the two it is is not known yet as this is posted. */
export const QUESTION_ANSWERED_PAUSED_COMMENT = "Answer received. The run that asked the question still waits in its sandbox and goes on with it, or, where it cannot, a new run of the same flow starts with it. This reply started no other work and spent nothing.";
/**
 * Issue #1567: what stands behind the opening comment of a question whose sandbox waits paused. The sentences before it speak of a new
 * run, which is what the answer starts where the wait is over, so this says when it does not.
 */
export const QUESTION_WAITS_COMMENT = "Its sandbox is paused and waits for a while: an answer that comes in time goes to this same run instead of a new one.";
/** The opening comment for an answer option (`free-text`, `approve-decline`, `choice` or `todo`); `unsaved` for a run whose conversation could not be kept, `set` for one that asked several questions at once (issue #1566), `where` the place a To do's steps share (issue #1743). */
export function questionOpenComment(options, { unsaved = false, waits = false, set = false, where } = {}) {
	const opening = options === QUESTION_TODO_OPTIONS ? QUESTION_OPEN_TODO_COMMENT : options === "approve-decline" ? QUESTION_OPEN_DECISION_COMMENT : options === "choice" ? QUESTION_OPEN_CHOICE_COMMENT : QUESTION_OPEN_COMMENT;
	const text = set && options === "free-text" ? `${opening} ${QUESTION_SET_COMMENT}` : options === QUESTION_TODO_OPTIONS && Object.hasOwn(TODO_WHERE_COMMENTS, where ?? "") ? `${opening} ${TODO_WHERE_COMMENTS[where]}` : opening;
	return unsaved ? `${text} ${QUESTION_UNSAVED_COMMENT}` : waits ? `${text.replace(" and ended.", " and waits.")} ${QUESTION_WAITS_COMMENT}` : text;
}

/**
 * Issue #917: the fixed sentences of the question reasons, keyed by reason, so the reason catalog reads them. No question
 * text, no answer text, no name: the reader may be anyone on the item.
 */
export const QUESTION_COMMENTS = Object.freeze({
	"question-answered": "Answer received. A new run of the flow that asked the question is in line to start with it. This reply started no other work and spent nothing.",
	"question-already-answered": "Refused: the question this reply answers was already answered, so it was not taken and nothing was started. Nothing was spent. Not run.",
	"question-superseded": "Refused: the question this belongs to was asked again, replaced, withdrawn or closed since, so this answer was not used and nothing was started. Nothing was spent. Not run.",
	"question-policy-changed": "Refused: the trigger that asked this question changed or is gone, so the question was withdrawn and nothing was started. Nothing was spent. Not run.",
	"question-state-unavailable": "The question could not be saved or read on this worker, so it is not shown and no answer can start a run. Ask the operator to check Valkey and the worker log.",
});
/** Issue #1241: what a run says that was to go on by a council's word where its worker knows no dollar cap for it: `open` the question is a person's again, `over` there is none to give back. */
export const COUNCIL_UNCAPPED_COMMENTS = Object.freeze({
	open: "Not run: the project's council settled this question, and the worker that took the run has no dollar cap for it. A run goes on by a council under a dollar cap alone, so the question is open again and waits for a person: answer it here or in the console. Nothing was spent.",
	over: "Not run: the project's council let this run go on, and the worker that took it has no dollar cap for it. A run goes on by a council under a dollar cap alone. Nothing more was spent. If the work is still wanted, ask for it on the item.",
});
/** The same where the run ended before its container started for any other reason, and nothing it did can be lost: the question is its person's. */
export const COUNCIL_GIVEN_BACK_COMMENT = "The project's council had settled this question, and the run that was to go on with it did not start. So the question is open again and waits for a person: answer it here or in the console.";
// Issue #638: the park's comment when a reply that arrived while the run was parking was taken as its answer (the
// held reply, held-settle.mjs), so the resumed run is already queued and "Reply here" would invite a second answer to
// a question that has one. One sentence for an issue and a pull request alike: it says how the run continues, never
// how to reply. Fixed words, no quote of the reply, no mention.
export const HELD_TAKEN_COMMENT = "The run had asked a question and took the reply above as the answer, so it continues from here.";

/** What a finished label job's receipt says under its marker (`terminalReceipt`). A run that asked in fresh mode has one too. */
export const TERMINAL_RECEIPT_SENTENCE = "pi-dispatch finished this job. This receipt records scheduling completion only; it does not verify the work.";

// Issue #502: the `model-unknown` refusal's comment. Names no model: the reader may be an issue author.
export const MODEL_UNKNOWN_COMMENT = "Refused: this job names an AI model that this deployment does not know (it is in neither pi's model catalog nor the overlay models.json), so no container was started and nothing was spent. Ask the operator to check the trigger's model settings. Not run.";

// The `model-unknown` refusal whose `why` is `overlay-*` (PR #558, the end-of-round check of #501 and #502): the deployment's overlay
// models.json is the problem, not the job's model, so the generic text above would send the author to the wrong
// place. Fixed text naming no path and no model; the operator finds which file and why in the worker log.
export const OVERLAY_REFUSED_COMMENT = "Refused before starting: the deployment's model settings file (models.json in the overlay) cannot be used for this job, so no container was started and nothing was spent. The operator needs to fix that file. Not run.";
/** Issue #1320: a job whose agent can't do what it needs (`misses`, rows with `can`), or is none this worker has (`misses` null, `agent` null where even its name is no name). */
export const agentRefusalComment = (agent, misses) => (misses === null
	? `Refused: this trigger's jobs run with ${agent === null ? "an agent" : `the agent "${agent}", which`} this worker does not have. Nothing was spent, and no other agent took its place. Not run.`
	: `Refused: this job needs an agent that can ${misses.map((miss) => miss.can).join("; and ")}. "${agent}" can't, or was never tried for it. Nothing was spent, and no other agent took its place. Not run.`);

/**
 * Which of the two a `model-unknown` refusal posts: the overlay's when its `why` names the overlay (`overlay-*`). One rule
 * for the processor and the reason catalog.
 */
export function modelUnknownComment(why) {
	return typeof why === "string" && why.startsWith("overlay-") ? OVERLAY_REFUSED_COMMENT : MODEL_UNKNOWN_COMMENT;
}

// Issue #341: the forge comments for a `job-user-unmappable` refusal, keyed by cause. Shorter than the operator
// texts in job-user.mjs on purpose: a comment's reader may be an issue author, who can act on none of it.
export const JOB_USER_COMMENTS = Object.freeze({
	default: "Refused: the worker host's container runtime cannot give this job a non-root user that can read and write its own files. Not run.",
	"runtime-unreadable": "Refused: the worker host's container runtime answered in a form the worker cannot read, so which user this job may run as is unknown. Not run.",
});

/**
 * The comments of the durable-run refusals. Fixed and path-free, the TERMINAL_COMMENTS rule: the reader may be an issue
 * author, and which file or which pi version is the operator's to read in the worker log.
 */
export const RECOVERY_COMMENTS = Object.freeze({
	"recover-store-unset": "Refused: this trigger set `run.recover`, but this worker has no checkpoint store (neither PI_CHECKPOINTS_DIR nor PI_SESSIONS_DIR is set), so a lost run could not be continued while the job would still report success. Set one of them, or drop `run.recover` from this trigger. Not run.",
	"recovery-unsafe-extensions": "Failed: this run was lost, and it is not continued from its checkpoint because the repository's `.pi/extensions/` could load code the agent wrote. Partial work may exist. Ask the operator to check the worker log.",
	"recovery-failed": "Failed: this run was lost, continued from its checkpoint, and the continuation was lost too, so it is not continued again. Partial work may exist. Ask the operator to check the worker log.",
	"recovery-cap": "Failed: this run was lost and continued from its checkpoint as many times as allowed, so it is not continued again. Partial work may exist. Ask the operator to check the worker log.",
	"recovery-checkpoint-absent": "Failed: this run was lost, and its checkpoint could not be used to continue it (absent, damaged, or taken on another host, pi version or venue). Partial work may exist. Ask the operator to check the worker log.",
});

/** Merge permission is checked at pickup; these refusals expose no configuration text or filesystem details. */
export const MERGE_POLICY_COMMENTS = Object.freeze({
	"merge-policy-invalid": "Refused: this job's merge permission is missing its trigger policy or is malformed. Re-run it from the current reviewed trigger. Not run.",
	"merge-policy-unavailable": "Refused: this worker cannot verify the reviewed trigger that permits this job to merge. Restore a valid triggers file on this worker and re-run the job. Not run.",
	"merge-policy-changed": "Refused: the trigger that permitted this job to merge changed or withdrew that permission after the job was queued. Review the current trigger and re-run the job. Not run.",
});

/**
 * The public comments of the private endpoint refusals (issue #918). Fixed text: no endpoint id, host or port, the bundle
 * comments' restraint, since the declared ids and where they point are the operator's network topology.
 */
export const PRIVATE_ENDPOINT_COMMENTS = Object.freeze({
	"private-endpoint-withdrawn": "Refused: the trigger that queued this job no longer grants it a private endpoint it was queued with. Review the current trigger and re-run the job. Not run.",
	"private-endpoint-unknown": "Refused: this job's trigger grants it a private endpoint that this worker host does not declare. Run `pi-dispatch doctor` on the worker to see which private endpoints it declares. Not run.",
	"private-endpoint-proxy-outdated": "Refused: this job's trigger grants it a private endpoint, and the egress proxy on this worker host was started before it could carry one. Run `pi-dispatch up` (on rootless Podman, `pi-dispatch service install --force`) on the worker, then re-run the job. Not run.",
	"private-endpoint-venue-unsupported": "Refused: this job's trigger grants it a private endpoint, and the venue it runs on cannot carry one yet. Run it on the local or podman venue. Not run.",
});

/**
 * The public comment of a job whose egress lists the proxy on its host does not hold (issue #1416): a host its project or everyone
 * blocks would be open there. Fixed text, no host: which hosts a deployment blocks is the operator's.
 */
export const EGRESS_LISTS_COMMENTS = Object.freeze({
	"egress-lists-unenforced": "Refused: hosts are allowed or blocked for this job, and the egress proxy on this worker host does not hold those lists, so a blocked host would be open to it. Run `pi-dispatch up` (on rootless Podman, `pi-dispatch service install --force`) on the worker. If `egress-blocklist.conf` was edited by hand there, reload the proxy instead: `pi-dispatch doctor` gives the command. Then re-run the job. Not run.",
	"egress-helper-outdated": "Refused: the egress proxy on this worker host runs this release's rules beside an older helper program, and refuses every request until the two match, so the job could not reach its model provider. Run `pi-dispatch up` (on rootless Podman, `pi-dispatch service install --force`) on the worker, which replaces the helper, then re-run the job. Not run.",
});

/** The public comments of the bundle refusals (issue #704). Fixed text: no bundle id, profile, variable or path. */
export const BUNDLE_COMMENTS = Object.freeze({
	"secret-bundle-trigger-changed": "Refused: this job's project has a secret bundle, and the trigger that queued this job is no longer in the triggers file as it was, so whether it opted out of the bundle is unknown. Re-run it from the current trigger. Not run.",
	"secret-bundle-resume": "Refused: this trigger sets `run.resume`, and the job's project has a secret bundle. A resumed job replays a transcript kept on host disk, and anything the agent echoed from the bundle would be prefilled into every later job on that key. Set `\"secretBundle\": false` on this trigger, or drop `run.resume`. Not run.",
	"secret-bundle-profile-unknown": "Refused: this job's project has a secret bundle, and the bundle resolver profile it names is not usable on this worker host. No profile of that name is declared, or its resolver is absent or not executable. Run `pi-dispatch doctor` on the worker to see which bundle profiles it has. Not run.",
	"secret-bundle-profile-ambiguous": "Refused: this job's project has a secret bundle, and the bundle resolver profile it names is declared twice on this worker host, once in the environment and once in the settings overlay. Neither wins, on purpose. Remove one of the two. Not run.",
	"secret-name-reserved": "Refused: this job's project has a secret bundle, and one of its variables uses a name this deployment already uses for the job's own credentials or configuration. Whichever value reached the container, one would be silently ignored. The worker's log names the variable (`refused_secret_bundle_name_reserved`); rename it in the secrets manager. A provider's API key that a tool in the job reads under its usual name can instead be bound in the trigger's own `run.secrets`, where it is that provider's declared key. Not run.",
});

/**
 * Issue #1394: the named locks' fixed refusal (`REQ-NAMED-LOCKS`), posted by the pickup's lock gate (index.mjs), before
 * anything is spent or reserved.
 */
export const LOCK_COMMENTS = Object.freeze({
	"lock-invalid": "Refused: this job carries a list of named locks this worker cannot read, so it cannot tell which jobs it must wait for. Re-run it from its trigger. Not run.",
});

/** A duration in words for a comment: whole hours where it is whole hours, else whole minutes, or seconds under a minute. */
function durationWords(ms) {
	if (ms < 60_000) {
		const seconds = Math.max(1, Math.round(ms / 1000));
		return seconds === 1 ? "1 second" : `${seconds} seconds`;
	}
	const minutes = Math.round(ms / 60_000);
	if (minutes % 60 === 0) return minutes === 60 ? "1 hour" : `${minutes / 60} hours`;
	return minutes === 1 ? "1 minute" : `${minutes} minutes`;
}

/**
 * Issue #1394: the comment of a job that gave up waiting for a named lock (`lock-wait-expired`). It carries runtime values
 * (the lock's name, a job id, the wait limit), so it is built here and the reason catalog holds a general sentence. A lock
 * name is `[a-z0-9-]` and a holder a job id, so neither can break the comment's code span; the holder's host is never
 * named.
 */
export function lockWaitExpiredComment({ lock, holder = null, maxMs }) {
	const who = typeof holder === "string" && holder !== "" ? `, held by \`${holder}\`` : ", with older jobs ahead of this one";
	return `Gave up waiting for the lock \`${lock}\`${who}, after ${durationWords(maxMs)} (PI_LOCK_WAIT_MAX_MS). Not run.`;
}

/**
 * Issue #1456: the comment of a job a dollar window applies to that has no per-job cap to hold against it, refused
 * `config-refused`. Its own words and not that reason's sentence, because the way out is one of two named settings: a
 * trigger that says `"none"`, or leaves the field out, on a deployment with no `PI_MAX_COST_USD`.
 */
export const DOLLAR_WINDOW_UNCAPPED_COMMENT = "Refused: a dollar budget applies to this job, and the job has no cost limit to hold against it, so no container was started and nothing was spent. The operator can set PI_MAX_COST_USD for the deployment, or give this trigger a run.maxCostUsd in dollars (\"none\" is no amount). Not run.";

/**
 * The reason a forge job is refused with when its token cannot read whether the default branch is protected (issue
 * #876): a determinate 403 on GitHub's read of the repository or its default branch. The host's error carries it (github-host.mjs) and the processor's
 * protection step returns it, so both read this one spelling.
 */
export const BRANCH_PROTECTION_UNREADABLE = "branch-protection-unreadable";

/**
 * Issue #710: the processor's single-sentence pre-start refusals, keyed by the reason the record carries. These were
 * inline literals at their call sites; they moved into named tables so the reason catalog can read them, and each call
 * site posts the table's entry, so the comment is byte-identical to what it posted before.
 *
 * `branch-protection-unreadable` (issue #876) names what the token must be able to do, in plain words, and no
 * mechanism: the same 403 reaches an App, a `gh` login and a PAT for different causes (docs/reasons.md lists them),
 * and a fixed sentence keeps the catalog's copy identical to what the issue was told.
 */
export const REFUSAL_COMMENTS = Object.freeze({
	// Issue #1359: a start an earlier release's receiver still made of an automation a person switched off, or a comment with its
	// phrase where nothing waits for one.
	"automation-off": "Refused: this automation was switched off when this request came in, so nothing was started and nothing was spent. Not run.",
	// Issue #1542: its automation was deleted while the job waited.
	"automation-gone": "Refused: the automation that asked for this was deleted from the triggers file while the job waited, so nothing was started and nothing was spent. Not run.",
	"auth-route-unbounded": "Refused: subscription routes require a finite model allowlist; auxiliary models also require an explicit positive cost cap and exact entries in that allowlist, and a random model pool that mixes subscription and API-key candidates requires the trigger's own positive cost cap, or its explicit \"none\". No container was started and nothing was spent.",
	"secret-files-placement-unsafe": "Refused: the jobs directory overlaps a local workspace, skills source or global pi overlay. Keep PI_JOBS_DIR disjoint from every job-visible source. Nothing was spent.",
	"secret-file-name-invalid": "Refused: a file secret has an unsafe or unsupported file name. Use a portable environment name of at most 128 characters, excluding reserved device names. Not run.",
	"secret-file-endpoint-conflict": "Refused: a secret cannot be delivered both as a file and as a bundle endpoint credential. Give them separate variable names in the triggers file. Not run.",
	"secret-file-name-conflict": "Refused: file secret names differ only by letter case, so they cannot be staged safely on every worker. Give them distinct names in the triggers file. Not run.",
	"sessions-dir-unset": "Refused: this trigger set `run.resume` but PI_SESSIONS_DIR is unset, so there is nowhere to persist the transcript -- the job would run with no session and still report success. Set PI_SESSIONS_DIR to a private directory outside every repo, or drop `run.resume` from this trigger. Not run.",
	"skills-dir-missing": "Refused: this trigger set `run.skillsDir`, and that path is absent or is not a directory on the worker host. The job would have run without the skills the flow was written against. Not run.",
	"secret-profile-unknown": "Refused: this trigger set `run.secrets`, and the resolver profile it names is not usable on this worker host. No profile of that name is declared, or its resolver is absent or not executable. The job would have started with those variables unset, and an agent that gets a 401 writes a plausible report and exits 0. Run `pi-dispatch doctor` on the worker to see which profiles it has. Not run.",
	"secret-profile-ambiguous": "Refused: this trigger set `run.secrets`, and the resolver profile it names is declared twice on this worker host, once in the environment and once in the settings overlay. Neither wins, on purpose: the job would otherwise run against whichever one happened to be picked. Remove one of the two. Not run.",
	"unprotected-branch": "Refused: the default branch is not protected. See SECURITY.md.",
	[BRANCH_PROTECTION_UNREADABLE]: "Refused: GitHub would not let this job's token read the repository's default branch, so the worker could not confirm that the branch is protected, which every job needs before it starts. Nothing was started or spent. Ask the operator to check that the deployment's GitHub token can read this repository's contents. Not run.",
	"local-folder-project-changed": "Refused: this job's folder now leads into another project's folder, so no container was started and nothing was spent. Not run.",
	"config-refused": "Refused: this deployment is misconfigured, so the job could not be started. Ask the operator to run `pi-dispatch doctor`. Not run.",
});

/**
 * `automation-off` where a To do is open on the item (issues #1359 and #1470). "Nothing was started" beside the To do's own comment
 * would read as if the To do ended with the automation: it waits on, held or not, and is reported where that comment says.
 */
export const AUTOMATION_OFF_TODO_COMMENT = `${REFUSAL_COMMENTS["automation-off"]} The To do on this item is still open, and a comment does not report it: an operator does, in the operator console or with \`pi-dispatch chat\` and the address of this page.`;

/**
 * The two `model-not-allowed` refusals before starting: the main model off the job's list, or a listed model's fallback
 * off it (the record's `why` is then `fallback-unlisted`).
 */
export const MODEL_NOT_ALLOWED_COMMENTS = Object.freeze({
	main: "Refused: the AI model this job would run on is not on the list of models it is allowed to use, so no container was started and nothing was spent. Ask the operator to check the trigger's model settings. Not run.",
	"fallback-unlisted": "Refused: a model this job is allowed to use declares fallback models that are not on the job's list, so no container was started and nothing was spent. Ask the operator to list those models too, or remove that model. Not run.",
});

/**
 * The `envelope-mismatch` refusal's two texts, since the fix differs: this host has no envelope while the fleet has a
 * split, or another envelope.
 */
export const ENVELOPE_MISMATCH_COMMENTS = Object.freeze({
	"no-envelope": "Refused: this worker has no budget envelope while the other workers share an applied budget split, so no container was started and nothing was spent. Ask the operator to install the envelope on this worker, or to turn delegated allocation off for every worker (`pi-dispatch doctor` says how). Not run.",
	mismatch: "Refused: this worker's budget envelope differs from the one the current budget split was made for, so no container was started and nothing was spent. Ask the operator to run `pi-dispatch doctor`. Not run.",
});

/**
 * The `podman-conf-widens-job` refusal's six texts: rootful Podman's service behind the local venue (`rootful-*`), the podman
 * venue's RUNNING rootless network (`live-*`) or its configuration files, each when a widening key was found (`*widens`)
 * or when the source could not be read whole (`*unread`), which is a different sentence.
 */
export const PODMAN_CONF_COMMENTS = Object.freeze({
	"rootful-widens": "Refused: the worker host's Podman configuration adds to every job's container what this venue does not allow (variables, the Podman service's groups, looser limits and filters, or the programs that run it), so the operator must change it before local jobs run. Not run.",
	"rootful-unread": "Refused: the worker host's Podman configuration could not be read in full, or is written in a form the worker does not decode, so whether it adds to a job's container what this venue does not allow is not known, and the operator must fix that before local jobs run. Not run.",
	"live-widens": "Refused: the worker host's running Podman network still lets a job's container reach the host's own services, with an option from a configuration since changed, so the operator must restart that network before podman jobs run. Not run.",
	"live-unread": "Refused: the worker host's running Podman network could not be read, so whether it lets a job's container reach more than this venue allows is not known, and the operator must fix that before podman jobs run. Not run.",
	widens: "Refused: the worker host's Podman configuration lets a job's container reach more than this venue allows (the host's own services, the worker account's groups, or looser limits and filters than the worker sets), so the operator must change it before podman jobs run. Not run.",
	unread: "Refused: the worker host's Podman configuration could not be read in full, or is written in a form the worker does not decode, so whether it lets a job's container reach more than this venue allows is not known, and the operator must fix that before podman jobs run. Not run.",
});

/** A venue's own refusal that came with no sentence of its own (`venueRefused` without a comment). */
export const VENUE_REFUSED_COMMENT = "Refused: this job's venue cannot run it on this host right now. Not run.";
/** The same, for a venue's refusal of the project's secret bundle. */
export const VENUE_BUNDLE_REFUSED_COMMENT = "Refused: this job's venue cannot hold its project's secret bundle as declared. Not run.";

/**
 * The reason a job retried for the podman venue's rootless network keeper carries (issue #458, PR #463 round 2): a
 * fixed token, as every run-record reason is, and the key the terminal comment is chosen by.
 */
export const NETNS_KEEPER_NOT_HOLDING = "netns-keeper-not-holding";
/** Issue #476: a job held on a young keeper that kept restarting, or stayed young past the hold's bound. */
export const NETNS_KEEPER_CRASH_LOOP = "netns-keeper-crash-loop";

// ── The OpenShell adapter's (worker/src/backend-openshell.mjs re-exports it) ────────────────────────────────────────────

/**
 * The fixed comments of this venue's own refusals, by reason. Fixed text, so nothing the gateway said reaches a forge
 * comment; the evidence goes to the operator's log.
 */
export const OPENSHELL_REFUSALS = Object.freeze({
	"openshell-gateway-not-local": "Refused: this job's venue is an OpenShell gateway that is not observed on this host, and the venue holds the job's credentials in that gateway, so it runs only on a gateway this deployment runs itself. Not run.",
	"openshell-global-policy": "Refused: the OpenShell gateway has a gateway-wide policy in force, which would replace the policy the worker generates for this job. Not run.",
	"openshell-landlock-missing": "Refused: this host's kernel does not offer Landlock, which the OpenShell venue needs to confine the job's sandbox and to keep its inputs read-only. Not run.",
	"openshell-recover-unsupported": "Refused: this trigger asks for runs that continue after a lost worker, which the OpenShell venue cannot checkpoint yet. Run it on another venue, or without run.recover. Not run.",
	"openshell-credential-reads-value": "Refused: this job's model provider reads its credential's value inside the job (to sign requests, pick an auth scheme or decode it), and on the OpenShell venue the job sees only a placeholder for it. Run it on another venue, or with a provider whose key is sent as it is. Not run.",
	"openshell-gateway-untested": "Refused: the OpenShell gateway runs another release than the one this venue was measured on. Not run.",
	// Issue #730: the key holders run readable here, so what keeps a job's tools from the key in their memory is three
	// things: OpenShell's workload seccomp (process_vm_readv, ptrace, pidfd_getfd), Yama for /proc/<pid>/mem, and the
	// entrypoint's ulimit -c 0 for a core. The setting goes to the operator's log.
	"openshell-ptrace-scope-unprotected": "Refused: this host's kernel does not stop a process from reading the memory of the process that started it (Yama ptrace_scope is 0, or cannot be read here), and on the OpenShell venue that is what keeps the job's own tools away from the key that signs its result. Set kernel.yama.ptrace_scope to 1 on this host. Not run.",
	// Issue #730: scope 2 or 3 also denies the broker its read of the workload (ATTACH is admin-only), so a job would reserve and then fail. The setting goes to the operator's log.
	"openshell-ptrace-scope-too-strict": "Refused: this host's kernel allows a process to read another's memory only for an administrator (Yama ptrace_scope is 2 or 3), which also stops the OpenShell sandbox from observing the job well enough to let it reach the network, so the job would start and then fail. Set kernel.yama.ptrace_scope to exactly 1 on this host. Not run.",
	"openshell-egress-untranslatable": "Refused: this deployment's egress settings hold an entry the OpenShell venue cannot turn into its network policy without widening it, so the operator must change it before jobs run there. Not run.",
	// Issue #686 part 3, review round 2 of #714: the bind venue's named result for a sandbox not confirmed gone (backends.mjs).
	[OPENSHELL_BIND_LINGERING.reason]: OPENSHELL_BIND_LINGERING.comment,
	// Issue #704 part 3: a project secret bundle this venue cannot hold as declared (`judgeBundle` says why for each), each
	// refused before the sandbox exists and before spend. The variable's name and the host go to the operator's log
	// (`refused_openshell_bundle`), never to a forge comment: a bundle's names are its manager's contents.
	"openshell-bundle-endpoint-not-allowed": "Refused: this job's project has a secret bundle whose endpoints name a host the job's network policy does not admit by that exact name, and a bundle may not widen what the job reaches. Add the host to egress-allowlist.conf (as itself, not under a wildcard entry), or remove it from the bundle's endpoints. Not run.",
	"openshell-bundle-endpoint-shared": "Refused: this job's project has a secret bundle whose endpoints name a host the job's own forge, model or MCP credentials are sent to, and on the OpenShell venue a host is bound to one credential provider, so the job's own would stop working there. Remove that host from the bundle's endpoints. Not run.",
	"openshell-bundle-endpoint-unknown": "Refused: this job's project has a secret bundle whose endpoints name a variable the bundle's resolver did not deliver, so a variable meant to be held as a placeholder could be missing or reach the agent as a value. Fix the name in the bundle's endpoints, or add the variable in the manager. Not run.",
	"openshell-bundle-name-taken": "Refused: this job's project has a secret bundle with a variable the OpenShell sandbox already sets itself, so one of the two would be silently lost. Rename the variable in the manager. Not run.",
	"openshell-bundle-unpassable": "Refused: this job's project has a secret bundle with a variable the OpenShell venue cannot hold as a placeholder (a value over 8 KiB, or more endpoint variables or hosts than a sandbox's providers hold). Run the project on another venue, or change the bundle's endpoints. Not run.",
	"openshell-bundle-image-too-old": "Refused: this job's project has a secret bundle whose variables reach the job as values, and on the OpenShell venue they reach it by a file only a newer job image reads, so this image would run the job without them. Rebuild the job image from a version that declares bundleEnvFile. Not run.",
	// Issue #686 part 3, bind mode only. The setting goes to the operator's log (`openshell_bind_mounts_disabled`).
	"openshell-bind-mounts-disabled": "Refused: this job's venue mounts its files into an OpenShell sandbox, and the OpenShell gateway is not configured to allow that (its gateway.toml must allow driver config and bind mounts, and turn resource admission off), so the operator must change it before jobs run there. Not run.",
});

// ── The wiring's terminal failures (worker/src/start.mjs; once locals of its wiring function) ───────────────────────────

/**
 * The reason a local job held for rootful Podman's service restart fails with once the hold runs out (gate round 2 of
 * PR #473). Defined here, beside the comment it keys, and re-exported by runtime-observations.mjs, which owns the hold;
 * an import the other way would pull that module (and the docker CLI wrapper under it) into the reason catalog.
 */
export const PODMAN_RESTART_HOLD_EXPIRED = "podman-service-restart-hold-expired";

/**
 * The reason a job ends with when its subscription's limit was reached after it had used its tools, and it could not go on
 * from a checkpoint (issue #1592). RETURNED by the processor, which posts the sentence itself.
 */
export const SUBSCRIPTION_LIMIT_AFTER_TOOLS = "subscription-limit-after-tools";

/**
 * The same for a job that ran on the credit that comes with a plan and failed in any way (issue #1606): what it did is paid for from an
 * amount that is counted, so it is not started again unless its image shows that no tool ran. RETURNED by the processor, or thrown at a
 * later pickup where the worker was gone.
 */
export const PLAN_CREDIT_AFTER_TOOLS = "plan-credit-after-tools";
/** The returned failures that end a job whose container ran, whatever attempts it has left. */
export const ENDED_AFTER_TOOLS = Object.freeze([SUBSCRIPTION_LIMIT_AFTER_TOOLS, PLAN_CREDIT_AFTER_TOOLS]);

/** The reason a job ends with when nobody signed in to its login for seven days of waiting (issue #1605, subscription-wait.mjs). */
export const LOGIN_SIGN_IN_EXPIRED = "login-sign-in-expired";

/** The reason a run ends with that started on the credit that comes with a plan and waited seven days for a person to open it again (issue #1606). */
export const PLAN_CREDIT_CLOSED = "plan-credit-closed";

/** The reason a job ends with when its subscription plan's usage could not be read for six hours (issue #1593). */
export const SUBSCRIPTION_USAGE_UNREAD = "subscription-usage-unread";

// The infra-terminal sentence (issue #288). FIXED, never err.message: the message classes that reach
// a failedReason carry host paths and library words (the #310 record), and for a local job this text
// lands verbatim in the service log through the adapter's stdout fallthrough. The worker log already
// holds the truncated reason on the job_failed line beside it.
export const FAILED_COMMENT = "Failed: an error stopped this job and it will not be retried further. Ask the operator to check the worker log.";
// Issue #1422: the machine's failure, not the task's (host-outage.mjs). No label, no retry and no operator is asked for: it
// goes again by itself, once, and a second failure is an ordinary one with its own comment.
export const HOST_FAULT_COMMENT = "Interrupted by the machine it ran on, not by this task: Docker did not answer there, or its disk had no room. When the machine is well again it runs once more by itself, if the machine did cut it short. If that cannot be shown, a comment here says so.";
// Issue #1580: one fault stopped this run and others, so it waits and goes again by itself (fault-hold.mjs). The second takes the place of the
// first, in the same comment, once it goes on. Which fault it is stands in the console: an issue's reader can do nothing about it.
export const FAULT_HELD_COMMENT = "Stopped by a fault that stopped other tasks too, and by nothing in this one. It waits in line and goes on by itself when the fault is over: nothing here has to be started again.";
export const FAULT_OVER_COMMENT = "The fault that stopped this task is over, and the task is in line again. It starts as soon as a machine has room.";
/** The same where nobody knows that it is over: a person let its tasks go on, or its machine is gone. */
export const FAULT_GOES_ON_COMMENT = "This task no longer waits for the fault that stopped it: it is in line again, and starts as soon as a machine has room.";
/** One that a fault stopped and that does not go again, since its work was started once more in the meantime. */
export const FAULT_LATER_RUN_COMMENT = "Stopped by a fault that stopped other tasks too. This run does not start again: the same work was started once more since, and that run does it.";
/** How a job that waited for its machine ended without another run, by the word for why (host-outage.mjs `HOST_WAIT_ENDS`). */
export const HOST_WAIT_COMMENTS = Object.freeze({
	"host-wait-expired": "Failed: the machine this job ran on was not well again within a day, so the job did not run once more. Run the work again when you want it.",
	"host-cut-unproven": "Failed: the machine this job ran on stopped answering while it worked, and nothing shows whether it finished first. It did not run once more, so that no work is done twice. Look at what it left, then run the work again if it is needed.",
	"operator-cancel": "Cancelled while it waited for its machine. It does not run once more.",
});
// Issue #458 (PR #463 round 2): a job that never started because the podman venue's rootless network keeper did not
// hold says so, since the generic line sends an operator to a log that only says the job failed. Fixed text keyed by
// the fixed reason token, never the error's own words: a forge comment carries nothing a host read produced.
export const FAILED_COMMENT_BY_REASON = Object.freeze({
	// Neutral on the cause (PR #463 round 3): a keeper that is not running and a proxy that must restart after it both land here.
	[NETNS_KEEPER_NOT_HOLDING]: "Failed before it started: this worker's rootless Podman egress proxy did not pass its pre-start check (its rootless network keeper, pi-dispatch-netns-keeper), so the job was retried and never run. Nothing was spent. Ask the operator to run `pi-dispatch doctor` on the worker for the exact fix.",
	// Issue #476: a job held on a young keeper that kept restarting while it waited.
	[NETNS_KEEPER_CRASH_LOOP]: "Failed before it started: this worker's rootless network keeper (pi-dispatch-netns-keeper), which its Podman egress proxy needs, kept restarting while the job waited for it, so the job was retried and never run. Nothing was spent. Ask the operator to run `pi-dispatch doctor` on the worker and read the keeper's log (`journalctl --user -u pi-dispatch-netns-keeper.service`).",
	// Issue #448 (gate round 2 of PR #473): the hold's own ending, so the comment names the cause and the fix.
	[PODMAN_RESTART_HOLD_EXPIRED]: "Failed before it started: rootful Podman's service on this worker kept running with a containers.conf older than its files (or a file's change time stayed ahead of the host's clock) for an hour, so the job was held and never run. Nothing was spent. Ask the operator to restart it while no local job runs (`sudo systemctl restart podman.service`), then run the job again.",
	[SUBSCRIPTION_LIMIT_AFTER_TOOLS]: "Failed: the subscription this job's AI model runs on refused it for a limit after the job had begun to work, so it is not started again from the beginning, which could do the same work twice. Partial work may exist. Look at what it left, then run the job again when the limit has reset.",
	[PLAN_CREDIT_AFTER_TOOLS]: "Failed: this job ran on the included API credit of a subscription and did not finish, after it may have begun to work. It is not started again from the beginning, which could do the same work twice and spend the credit twice. Partial work may exist. Look at what it left, then run the job again.",
	[LOGIN_SIGN_IN_EXPIRED]: "Failed: the login this job's AI model runs on was signed out, and nobody signed in to it for seven days, so the job was not started. Waiting for it cost nothing. If an earlier try of this job ran, look at what it left before you run the job again. Ask the operator to sign in to the login the run's record names, then run the job again.",
	[PLAN_CREDIT_CLOSED]: "Failed: this run started on the included API credit of a subscription, which is closed since then, and nobody opened it for seven days, so it was not started again. Waiting for it cost nothing. An earlier try of this job ran: look at what it left before you run the job again. Ask the operator to look at the credit of the login the run's record names, then run the job again.",
	[SUBSCRIPTION_USAGE_UNREAD]: "Failed: how much of the subscription this job's AI model runs on is used could not be read for six hours, so the job was not started. Waiting for it cost nothing. If an earlier try of this job ran, look at what it left before you run the job again. Ask the operator to run `pi-dispatch auth usage` on the worker that owns the connection, then run the job again.",
});

/**
 * Issue #960: a terminal `container-infra-exit` whose attempt the runner signed as a provider failure says which, so the
 * issue tells a used-up quota from a broken image. Keyed by the signed `providerFailure.kind` (a closed word the worker
 * validated, never the provider's text), so the record's reason stays `container-infra-exit`, the retryable exit 1 it is
 * (CONST-RETRY-INFRA-ONLY): failover rides that retry. Only `quota-exhausted` has a sentence of its own; every other kind
 * keeps FAILED_COMMENT, since an overload or a rate limit that outlasted the retries says nothing an operator acts on
 * differently from the log.
 */
export const FAILED_COMMENT_BY_PROVIDER_FAILURE = Object.freeze({
	"quota-exhausted": "Failed: the AI provider refused this job's model because the account's usage limit or quota is used up (for a subscription, its plan's usage limit), so the job stopped and will not be retried further. Partial work may exist. Ask the operator to wait for the limit to reset or add credit, or list a fallback model for the trigger.",
});

// Issue #645: a recovery that waited past its deadline for the host holding its run's checkpoint, taken back off the
// queue by the host-lost sweep. That host may be gone, or there and waiting for seven days (issue #1593): true of both. Fixed text, like every failure sentence here. It says what happened and what is lost
// (the work since the run's start is on that host, not gone), and sends the operator to the host, the one fix.
export const RECOVERY_HOST_LOST_COMMENT = "Failed: this run stopped, and the worker that holds its checkpoint did not continue it in time, so it will not be retried further. Ask the operator to check that worker, then run the job again.";

// ── The pickup gate's (worker/src/index.mjs re-exports both names) ──────────────────────────────────────────────────────

/**
 * The forge comments for the two never-fits refusals (issue #596, phase 2). GENERIC on purpose: never the size, the
 * budget or the project, which are operator configuration an issue author can act on none of. The worker log, the run
 * record and doctor name both sizes. There is no fleet refusal (gate round 1 of phase 2): a job on the shared
 * queue waits for a host it fits on.
 */
export const SIZE_REFUSAL_COMMENTS = Object.freeze({
	"job-size-exceeds-host": "Refused: this job's size is larger than the worker host's job budget, so it could never start there. No container was started and nothing was spent. Ask the operator to lower the job size, the project's or its automation's own, or raise the host budget. Not run.",
	"job-size-exceeds-share": "Refused: this job's size is larger than the share of the worker host's job budget its project may use, so it could never start there. No container was started and nothing was spent. Ask the operator to lower the job size, the project's or its automation's own, or raise the project's host share. Not run.",
});

/** The comment for a job the operator cancelled before it started, where it would have been held or retried (gate of PR #479). */
export const CANCELLED_BEFORE_START_COMMENT = "Stopped: the operator cancelled this run before it started. Nothing was spent. Not retried.";

/**
 * Issue #969: what the refusal net (refusal-net.mjs) posts for a refusal before spend whose reason the reason catalog has
 * no sentence for. Not expected (the catalog's keys are the record's reasons, both ways), and kept so the net never falls
 * back to saying nothing, which is the silence it exists to end. The worker log names the token beside it.
 */
export const REFUSED_UNEXPLAINED_COMMENT = "Refused: this job was stopped before it started, for a reason this worker has no explanation for yet. No container was started and nothing was spent. Ask the operator to check the worker log. Not run.";

// Issue #1571: a proposed change to protected files waits. Its lines are an operator's, so its item hears only that it does, and where.
export const PROTECTED_CHANGE_COMMENT = "A change to a protected file waits for a person. An operator reads its lines and approves it in the console. A reply here cannot approve it: reply to ask for something else, or /decline with an optional reason.";

// Issue #649: all approval sentences are fixed; human summaries and reasons stay in the private session/store.
export const APPROVAL_COMMENTS = {
	"awaiting-approval": "Approval requested. Reply /approve, /decline followed by an optional reason, or ask a question. Only an authorized reply can continue the saved run.",
	// Issue #1571: a proposed change to protected files that never came to a person, and a reply that tried to approve one.
	"protected-change-refused": "The run proposed a change to a protected file that could not be put to a person, several times in a row, so nothing was changed. Look at the run, and make the change yourself or ask again.",
	"approval-target-pending": "Another run on this item already waits for an approval, so the one this run asked for was not saved, and nothing it asked for was done. Decide the first one, then ask pi again.",
	"approval-change-console": "Refused: a change to a protected file is approved in the console, under its lines. Reply to ask for something else, or /decline. Not run.",
	"approval-config-invalid": "Stopped: the approval gate configuration is invalid. Check the trigger declarations and rebuild a matching worker and job image. Not retried.",
	"approval-without-session": "Stopped: approval gates need a persisted session. Check the session store and job image. Not retried.",
	"approval-shadowed": "Stopped: another extension registered the reserved approval tool. Remove the conflicting registration and run again. Not retried.",
	"approval-decision-invalid": "Stopped: the decision does not match the parked tool result. Check the retained session and request before starting another run. Not retried.",
	"approval-author-missing": "Refused: this approval reply has no authorized actor identifier. Reply through an authenticated operator surface or the forge. Not run.",
	"approval-expired": "Refused: this approval expired. Its durable decline is continued by the expiry job. Not run.",
	"approval-expiry-invalid": "Refused: the expiry job does not match a durable system decline. Check the approval store. Not run.",
	"approval-host-mismatch": "Refused: the saved approval session belongs to another worker host. Route the reply to that host. Not run.",
	"approval-job-id-missing": "Refused: the approval continuation has no queue identifier. Check the worker wiring. Not run.",
	"approval-park-invalid": "The approval request did not match a declared gate and saved session. No approval is armed. Check the runner and trigger declaration.",
	"approval-pending": "Refused: this run is waiting for an approval decision. Approve, decline, or ask a question before starting more work. Not run.",
	"approval-policy-changed": "Refused: the approval declaration changed. Start a new authorized run under the current trigger policy. Not run.",
	"approval-policy-unavailable": "Refused: the current approval declaration could not be read. Check the triggers file before trying again. Not run.",
	"approval-request-conflict": "The saved approval request conflicts with this conversation. No new approval is armed. Check the session and durable request.",
	"approval-request-stale": "Refused: this reply names an approval request that is no longer pending. Reload the current request before answering. Not run.",
	"approval-request-unbound": "Refused: this reply is not bound to the pending approval request. Reply again after the approval is published. Not run.",
	"approval-state-conflict": "Refused: the approval was already decided, consumed, or superseded. Check its recorded decision before starting another run. Not run.",
	"approval-state-unavailable": "The approval could not be saved durably. No approval is armed. Check the session store and Valkey before starting another run.",
	"approval-store-unavailable": "Refused: this worker has no durable approval store. Check the worker configuration. Not run.",
	"approval-finish-unavailable": "The approval continuation ended but its durable completion could not be saved. Check Valkey and the request before starting another run.",
	"approval-session-not-saved": "The approval conversation could not be saved. No approval is armed. Check the retained session before starting another run.",
	"approval-session-unavailable": "Refused: the approved session could not be resumed. No approval can be transferred to a new conversation. Check the retained session and its limits.",
	"job-image-approval-gates-unsupported": "Refused: the job image does not declare approval gates. Rebuild the job image with approval support. Not run.",
	"job-image-approval-auth-unsupported": "Refused: approval gates need an image with authenticated runner exits (exitAuth). Rebuild the job image. Not run."
};

for (const reason of ["approval-config-invalid", "approval-without-session", "approval-shadowed", "approval-decision-invalid"]) TERMINAL_COMMENTS[reason] = APPROVAL_COMMENTS[reason];

/**
 * A park the processor could not arm because the live triggers file was written by a newer pi-dispatch (issue #761): the
 * run is complete and paid for, and its record says `approval-policy-unavailable`. A string apart from
 * `APPROVAL_COMMENTS`, which is keyed by reason tokens: this is one more comment for an existing reason, never a reason
 * of its own, and the store comment that path posted before (`approval-state-unavailable`) sent the reader to Valkey.
 */
export const APPROVAL_PARK_NEWER_COMMENT = "No approval is armed: the triggers file was written by a newer pi-dispatch; upgrade this worker.";
