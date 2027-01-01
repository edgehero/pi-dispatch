// Issue #1240: every comment pi-dispatch writes on an item by itself is one a council knows again (own-comments.mjs). The places that
// post one are read out of the source, so a new one fails here until its words are known, or until it is named as a person's.
import assert from "node:assert/strict";
import { joinedBody } from "../src/found-issues.mjs";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { approvalFirstComments } from "../src/approval-first.mjs";
import * as approvals from "../src/approval-runtime.mjs";
import { ARTIFACT_DROP_REASONS } from "../src/artifacts-record.mjs";
import { artifactsCommentText } from "../src/artifacts-comment.mjs";
import * as backends from "../src/backends.mjs";
import { answerTrailComment, PANEL_ANSWER_BY } from "../src/console-answer.mjs";
import * as tables from "../src/comment-tables.mjs";
import { COUNCIL_AFTER, councilAfterComment, councilSettledComment } from "../src/council-settle.mjs";
import { deferredStartJoinedComment } from "../src/deferred-gate.mjs";
import { DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT, deferredStartBeyondMaxComment } from "../src/deferred-start.mjs";
import { duplicateRequestComment } from "../src/duplicate-notice.mjs";
import { FOLLOW_UP_HELD } from "../src/follow-up.mjs";
import { conflictComment } from "../src/follow-up-start.mjs";
import { closeComment } from "../src/task-end.mjs";
import { takenOutWords, worksWords } from "../src/main-check-start.mjs";
import { HELD_EXTRA_REPLY, HELD_RESUME_FAILED_REPLY } from "../src/held-settle.mjs";
import { CAPABILITY_GATES, modelRelayImageComment } from "../src/image-preflight.mjs";
import { STEER_LATE_REPLY } from "../src/inbox-settle.mjs";
import { forgeDeliveryJobId } from "../src/job-id.mjs";
import { LIVE_OUTCOMES } from "../src/live-transcript.mjs";
import { MCP_REFUSAL_COMMENT, mcpRefusalComment } from "../src/mcp-preflight.mjs";
import { fitsShape, isOwnComment, OWN_SHAPES } from "../src/own-comments.mjs";
import { QUESTION_OPTIONS } from "../src/question-contract.mjs";

import { TODO_OUTCOMES, todoTrailComment } from "../src/question-todo.mjs";
import { REASONS } from "../src/reason-catalog.mjs";
import { refusalNetText } from "../src/refusal-net.mjs";
import { EXIT_OOM_KILLED } from "../src/run-history.mjs";
import { renderStatusText, STATUS_RETRYING } from "../src/status-comment.mjs";
import { endedReceipt, terminalReceipt } from "../src/terminal-receipt.mjs";

const SRC = new URL("../src/", import.meta.url);
/** Where the steps of a To do can be done, and a To do that says nothing of it (issue #1743). */
const TODO_PLACES = [undefined, ...Object.keys(tables.TODO_WHERE_COMMENTS)];
/** A module's text with its comments taken out, strings and templates left whole. */
const codeOf = (name) => {
	const text = readFileSync(new URL(name, SRC), "utf8");
	return text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, "");
};
/** Where the string, template, bracket or call that opens at `i` ends, the character after it. */
function past(text, i) {
	const open = text[i];
	if (open === '"' || open === "'") { for (i++; text[i] !== open; i++) if (text[i] === "\\") i++; return i + 1; }
	if (open === "`") { for (i++; text[i] !== "`"; i++) { if (text[i] === "\\") i++; else if (text[i] === "$" && text[i + 1] === "{") i = past(text, i + 1) - 1; } return i + 1; }
	for (i++; !")]}".includes(text[i]); ) i = "([{\"'`".includes(text[i]) ? past(text, i) : i + 1;
	return i + 1;
}
/** The top-level arguments of the call whose bracket opens at `at`. */
function argsAt(text, at) {
	const out = [];
	let from = at + 1;
	let i = from;
	while (text[i] !== ")") {
		if (text[i] === ",") { out.push(text.slice(from, i)); from = ++i; } else i = "([{\"'`".includes(text[i]) ? past(text, i) : i + 1;
	}
	if (text.slice(from, i).trim() !== "") out.push(text.slice(from, i));
	return out.map((arg) => arg.replace(/\s+/g, " ").trim());
}
/** A template literal's own words, with a name in each of its holes. */
const filled = (template) => { let out = ""; for (let i = 1; i < template.length - 1; ) { if (template[i] === "$" && template[i + 1] === "{") { out += "gh-2f6a"; i = past(template, i + 1); } else if (template[i] === "\\") { out += template[i + 1]; i += 2; } else out += template[i++]; } return out; };
/** Every template literal in `text`, filled, and none that stands in another's hole. */
const templatesIn = (text) => { const out = []; for (let i = 0; i < text.length; i++) if (text[i] === "`") { const end = past(text, i); out.push(filled(text.slice(i, end))); i = end; } return out; };
const constants = { ...tables, ...approvals, ...backends, EXIT_OOM_KILLED };
const stringsOf = (value) => (typeof value === "string" ? [value] : value && typeof value === "object" ? Object.values(value).flatMap(stringsOf) : []);

const jobId = "gh-2f6a";
const conflicts = [{ word: "send", try: 1, of: 3 }, { word: "held", try: 4, of: 3 }, { word: "stopped" }].flatMap((verdict) => [null, ...FOLLOW_UP_HELD].flatMap((waits) => [false, true].map((sent) => conflictComment({ tip: "3f2a91bc".repeat(5), verdict, waits, sent }))));
const gates = CAPABILITY_GATES.map((gate) => gate.comment("ghcr.io/acme/job:1", "declares: costCap, exitAuth"));
const reserved = filled(/reservedBindingComment = \(name\) => (`(?:[^`\\]|\\.)*`)/.exec(codeOf("processor.mjs"))[1]);
const PERSON = Symbol("a person's words");
/** A comment chosen between templates, by the words before the first of them: what else it may be. */
const CHOSEN = { "says ?? ": approvalFirstComments(), "resolved.atLoad ? ": [reserved], "byAllocation ? allocationText : capBelowJob ? ": templatesIn(/const allocationText = ([^;]+);/.exec(codeOf("processor.mjs"))[1]) };
/** What each place that hands its comment on by a variable or a call posts: every text of it, or `PERSON`. */
const NAMED = {
	"processor.mjs: required.comment(img.image ?? job.image ?? \"selected image\", \"lacks authenticated exit support\")": gates,
	"processor.mjs: gate.comment(image, img.declared.length > 0 ? `declares: ${img.declared.join(\", \")}` : \"is absent\")": gates,
	"processor.mjs: gate.comment(img.image ?? job.image ?? \"selected image\", \"lacks file secret support\")": gates,
	// Issue #1311: the relay's own question of the image, in the capability gates' words.
	"processor.mjs: modelRelayImageComment(image, (img.capabilities ?? []).length > 0 ? `declares: ${img.capabilities.join(\", \")}` : \"is absent\")": ["declares: mcp, watch", "is absent"].map((declared) => modelRelayImageComment("pi:1", declared)),
	// Issue #1320: an agent that lacks one thing, or two, and one this worker does not have.
	"processor.mjs: agentRefusalComment(agent, agentMisses)": [["made", [{ can: "take a message while it works" }]], ["made", [{ can: "a" }, { can: "b" }]], ["made", null], [null, null]].map(([agent, misses]) => tables.agentRefusalComment(agent, misses)),
	"processor.mjs: modelUnknownComment(why)": [tables.modelUnknownComment("overlay-unreadable"), tables.modelUnknownComment("x")],
	"processor.mjs: typeof text === \"string\" && text !== \"\" ? text : VENUE_REFUSED_COMMENT": [tables.VENUE_REFUSED_COMMENT, ...stringsOf(tables.OPENSHELL_REFUSALS)],
	"processor.mjs: typeof text === \"string\" && text !== \"\" ? text : VENUE_BUNDLE_REFUSED_COMMENT": [tables.VENUE_BUNDLE_REFUSED_COMMENT, ...stringsOf(tables.OPENSHELL_REFUSALS)],
	// Its sign-in (issue #1264): the same words, for the reasons only the sign-in has.
	"processor.mjs: mcpRefusalComment(reason, name)": Object.keys(MCP_REFUSAL_COMMENT).filter((reason) => reason.startsWith("mcp-sign-in-")).map((reason) => mcpRefusalComment(reason, "docs")),
	"processor.mjs: mcpRefusalComment(mcpChecked.refused, mcpChecked.name)": [...Object.keys(MCP_REFUSAL_COMMENT), "x"].flatMap((refused) => [mcpRefusalComment(refused, "docs"), mcpRefusalComment(refused)]),
	"processor.mjs: reservedBindingComment(declared)": [reserved],
	// A change to a protected file that goes before a run on its item (approval-first.mjs), and what the refusal says without one.
	"processor.mjs: asked.first ? replyFirstText(asked.first, \"answer\", { typed: job.console === undefined }) : asked.refused === \"council-uncapped\" ? COUNCIL_UNCAPPED_COMMENTS.open : QUESTION_COMMENTS[asked.refused] ?? QUESTION_COMMENTS[\"question-state-unavailable\"]": [...approvalFirstComments(), tables.COUNCIL_UNCAPPED_COMMENTS.open, ...stringsOf(tables.QUESTION_COMMENTS)],
	"processor.mjs: answerTrailComment(by, job.trigger?.comment?.body, job.console?.draftRunId, consoleForOf(job.console)?.for)": PERSON,
	"processor.mjs: questionOpenComment(questionFacts.opened.options, { where: todoPlaceOf(handoffRequest?.request)?.where })": QUESTION_OPTIONS.flatMap((options) => TODO_PLACES.map((where) => tables.questionOpenComment(options, { where }))),
	"processor.mjs: questionOpenComment(questionFacts.opened.options, { unsaved, set: askedSet, where: todoPlaceOf(handoffRequest?.request)?.where })": QUESTION_OPTIONS.flatMap((options) => [false, true].flatMap((unsaved) => [false, true].flatMap((set) => TODO_PLACES.map((where) => tables.questionOpenComment(options, { unsaved, set, where }))))),
	"processor.mjs: questionOpenComment(facted.opened.options, { waits: true, set: several, where: todoPlaceOf(handoff.ask.request)?.where })": QUESTION_OPTIONS.flatMap((options) => [false, true].flatMap((set) => TODO_PLACES.map((where) => tables.questionOpenComment(options, { waits: true, set, where })))),
	// Issue #1857: the word of a question that waited behind an answer, once it opens.
	"question-runtime.mjs: questionOpenComment(record.options, { unsaved: questionAskerOf(record)?.unsaved === true, set: (record.request?.questions?.length ?? 0) > 1, where: todoPlaceOf(record)?.where })": QUESTION_OPTIONS.flatMap((options) => [false, true].flatMap((unsaved) => [false, true].flatMap((set) => TODO_PLACES.map((where) => tables.questionOpenComment(options, { unsaved, set, where }))))),
	"index.mjs: given.say": [tables.TODO_GIVEN_BACK_COMMENT, tables.QUESTION_GIVEN_BACK_COMMENT, tables.COUNCIL_GIVEN_BACK_COMMENT],
	"question-runtime.mjs: given.say": [tables.TODO_GIVEN_BACK_COMMENT, tables.QUESTION_GIVEN_BACK_COMMENT, tables.COUNCIL_GIVEN_BACK_COMMENT],
	// The trail of a console's answer holds a person's words; a To do's report holds a name and fixed words, and is told apart from it.
	// Issue #1581: the question about main quotes the test that failed, and no council settles it.
	"question-runtime.mjs: mainAskComment(published.record)": PERSON,
	"processor.mjs: trail": TODO_OUTCOMES.flatMap((outcome) => [todoTrailComment("ops", outcome), todoTrailComment("mac", outcome, "ops")]),
	"processor.mjs: changeAsked === \"asked\" ? PROTECTED_CHANGE_COMMENT : approvalParked ? (approvalChoices ? APPROVAL_CHOICE_COMMENT : APPROVAL_COMMENTS[\"awaiting-approval\"]) : taken?.taken === \"here\" || taken?.taken === \"other\" || Number(taken?.resumed) > 0 ? HELD_TAKEN_COMMENT : parkedComment(job.target, { set: askedSet })": [tables.PROTECTED_CHANGE_COMMENT, tables.APPROVAL_CHOICE_COMMENT, tables.APPROVAL_COMMENTS["awaiting-approval"], tables.HELD_TAKEN_COMMENT, ...["issue", "pull_request"].flatMap((type) => [false, true].map((set) => tables.parkedComment({ type }, { set })))],
	"council-settle.mjs: request, councilSettledComment({ project: record.project, ...said, label, choices, kind: request.kind, way: wayTo(kind, request), no: councilNoWords(record.request.choices, record.would) })": ["approve", "decline", "per-key"].flatMap((choice) => ["steer", "reply", null].flatMap((way) => ["/decline", "/approve", "/choose"].map((no) => councilSettledComment({ kind: "forgejo", project: "billing", choice, label: choice === "per-key" ? "Per `API` key. Not run. (1 of 2)" : null, agreed: 3, of: 3, runId: "gh-council-0123456789ab", way, no })))).concat(["steer", "reply", null].map((way) => councilSettledComment({ kind: "forgejo", project: "billing", choices: [{ choice: "per-key", label: "Per `API` key. Not run." }, { choice: "gradual" }], agreed: 3, of: 3, runId: "gh-council-0123456789ab", way, no: "/decline" }))),
	"processor.mjs: after.text": COUNCIL_AFTER.map((how) => councilAfterComment({ project: "billing", choice: "per-key", how })),
	"follow-up-start.mjs: conflictComment({ tip: record.baseTip, verdict, waits, sent })": conflicts,
	"task-end.mjs: closeComment(number)": [closeComment(131)],
	// Issue #1581: what still fails is the test's own words, so neither is known.
	"main-check-forges.mjs: repo, number, body": [worksWords({ branch: "main", tested: { sha: "a".repeat(40) } }), ...[{ pullRequest: 90 }, { refused: "changed-since" }, { refused: "not-one-commit" }].map((done) => takenOutWords({ number: 12 }, done))],
	"held-settle.mjs: text": [HELD_EXTRA_REPLY, HELD_RESUME_FAILED_REPLY],
	"inbox-settle.mjs: STEER_LATE_REPLY": [STEER_LATE_REPLY],
	"index.mjs: sentence": [DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT, deferredStartBeyondMaxComment(9e9), deferredStartJoinedComment(jobId)],
	"index.mjs: lockWaitExpiredComment({ lock, holder, maxMs })": [null, "gh-1"].flatMap((holder) => [5000, 3_600_000, 7_500_000].map((maxMs) => tables.lockWaitExpiredComment({ lock: "release", holder, maxMs }))),
	"index.mjs: beforeStart && cancellationReason !== \"agent-cancel\" ? CANCELLED_BEFORE_START_COMMENT : TERMINAL_COMMENTS[cancellationReason]": [tables.CANCELLED_BEFORE_START_COMMENT, ...stringsOf(tables.TERMINAL_COMMENTS)],
	"index.mjs: text": [duplicateRequestComment({ duplicateOf: jobId }), duplicateRequestComment({ duplicateOf: jobId, windowEndsAt: 1_800_000_000_000 })],
	"index.mjs: net.text": [...Object.keys(REASONS), "nobody-knows"].map((reason) => refusalNetText({ data: { kind: "github", target: {} }, result: { outcome: "policy", reason, budgetReserved: false } })?.text).filter(Boolean),
	// The wrapper around the adapter (refusal-net.mjs), the approvals' and the two runtimes' way to it: what they are handed is above.
	"refusal-net.mjs: text": [], "start.mjs: item, text": [],
	"start.mjs: text": [...artifacts(), approvals.APPROVAL_EXPIRED_COMMENT],
	"start.mjs: receipt": receipts(),
	"start.mjs: ended": receipts(),
	"start.mjs: failedComment(err)": [tables.FAILED_COMMENT, ...stringsOf(tables.FAILED_COMMENT_BY_REASON), ...stringsOf(tables.FAILED_COMMENT_BY_PROVIDER_FAILURE)],
};
function artifacts() {
	const files = [{ name: "report.md", size: 2048, type: "text/plain" }, { name: "a.png", size: 10, type: "image/png" }];
	const manifest = (over) => ({ v: 1, jobId, files, dropped: {}, ...over });
	const dropped = Object.fromEntries(ARTIFACT_DROP_REASONS.map((reason, i) => [reason, i + 1]));
	return [["https://pi.example.com", "w1"], [null, null]].flatMap(([consoleUrl, host]) => [{ counts: { kept: 1, dropped: {}, bytes: 10 } }, { counts: { kept: 0, dropped: { secret: 1 }, bytes: 0 } }, { counts: { kept: 3, dropped, bytes: -1 } }, { manifest: manifest({}) }, { manifest: manifest({ dropped }) }, { manifest: manifest({ dropped }), withNames: false }, { manifest: manifest({ files: [{ ...files[1], requested: true }], dropped }) }].map((over) => artifactsCommentText({ jobId, counts: null, consoleUrl, host, ...over }))).filter(Boolean);
}
function receipts() {
	const job = { id: forgeDeliveryJobId("github", "poll-e42"), finishedOn: 5, data: { kind: "github", target: { type: "issue", number: 131 }, trigger: { event: "issues", action: "labeled", deliveryId: "poll-e42", matched: { type: "label" } } } };
	const all = [terminalReceipt({ job, result: { outcome: "completed", exitCode: 0 } }), endedReceipt({ job, result: { outcome: "policy", reason: "over-budget", budgetReserved: false } }), endedReceipt({ job, error: new Error("x") })];
	assert.ok(all.every((text) => /^<!-- pi-dispatch-(?:terminal|ended):v1 /.test(text)));
	return all;
}

/** Every text a writer was seen to post, for what the shapes are held to from the other side. */
const posted = [];

test("every place that posts a comment is known: its words are pi-dispatch's own, or it is named as a person's", () => {
	const found = new Set();
	const own = (where, texts) => { posted.push(...texts); for (const text of texts) assert.equal(isOwnComment(text), true, `${where} posts a comment a council would count as somebody's, so no request on that item has a class until own-comments.mjs knows it:\n${text}`); };
	for (const name of readdirSync(SRC).filter((file) => file.endsWith(".mjs"))) {
		const code = codeOf(name);
		// Issue #1522: start.mjs hands a receipt to its poster (`postReceipt(job, data, text, state)`), which posts it through
		// the adapter: its third argument is the text, read here as a comment's is.
		for (const match of code.matchAll(/(?<![\w$.'"`-])(?:said\.|deps\.)?(comment|note|postReceipt)(?:\?\.)?\(/g)) {
			const args = argsAt(code, match.index + match[0].length - 1);
			if (match[1] === "note" ? name !== "roadmap-drive-start.mjs" : match[1] === "postReceipt" ? args.length !== 4 : args.length < 2) continue;
			const text = match[1] === "postReceipt" ? args[2] : args.slice(match[1] === "note" ? 2 : 1).join(", ");
			const where = `${name}: ${text}`;
			if (text.startsWith("`") && past(text, 0) === text.length) { own(where, [filled(text)]); continue; }
			// One chosen between templates: each of them, and what stands beside them by the name of the choice.
			const choice = /^[A-Za-z .?:]+(?=`)/.exec(text)?.[0];
			if (choice) { assert.ok(CHOSEN[choice]?.length > 0, `${where}: name what it chooses between`); own(where, [...CHOSEN[choice], ...templatesIn(text)]); continue; }
			const names = [...text.matchAll(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g)].map((m) => m[0]);
			if (/^[A-Za-z_.[\]"'?: =!-]+$/.test(text) && names.length > 0 && names.every((constant) => constant in constants) && !Object.hasOwn(NAMED, where)) { own(where, names.flatMap((constant) => stringsOf(constants[constant])).filter((s) => s.includes(" "))); continue; }
			const key = where.replace("start.mjs: item, text", "start.mjs: text");
			assert.ok(Object.hasOwn(NAMED, key), `${where}: a new comment writer. Name it in this test, and let own-comments.mjs know its words unless they are a person's`);
			found.add(key);
			if (NAMED[key] !== PERSON) own(key, NAMED[key]);
		}
	}
	const unused = Object.keys(NAMED).filter((key) => !found.has(key) && key !== "start.mjs: item, text");
	assert.deepEqual(unused, [], "a writer named here is still one");
});

test("the texts that reach a comment through another function are known too: whatever says that a job was not run", () => {
	let seen = 0;
	for (const name of readdirSync(SRC).filter((file) => file.endsWith(".mjs"))) {
		const code = codeOf(name);
		for (const match of code.matchAll(/(?<=[(,:?=]\s*)[`"](?:Refused|Waiting on|Gave up|The check|The \\?`after|Another delivery|Over the|Soft-hold)/g)) {
			const literal = code.slice(match.index, past(code, match.index));
			const text = literal.startsWith("`") ? filled(literal) : JSON.parse(literal);
			if (!/ [Nn]ot run\.$/.test(text)) continue;
			seen++;
			posted.push(text);
			assert.equal(isOwnComment(text), true, `${name}: ${text}`);
		}
	}
	assert.ok(seen > 100, String(seen));
});

test("whoever writes a comment by `addComment` is known: what a review found is pi-dispatch's own, and the two that take a person's words are not (issue #1835)", () => {
	const writers = readdirSync(SRC).filter((file) => file.endsWith(".mjs") && /(?<![\w$.])addComment\(/.test(codeOf(file)));
	assert.deepEqual(writers.sort(), ["found-issues.mjs", "goal-plan-taker.mjs", "new-task-taker.mjs"], "a new writer: let own-comments.mjs know its words unless they are a person's");
	const texts = [null, "#131"].flatMap((task) => ["#140", "!7"].map((change) => joinedBody({ line: "The order is <b>not</b> printed & `id` is lost.", task, change })));
	posted.push(...texts);
	// Azure DevOps keeps a comment as HTML.
	for (const text of [...texts, ...texts.map((t) => `<div>${t.replace(/</g, "&lt;").replace(/\n/g, "<br>")}</div>`)]) assert.equal(isOwnComment(text), true, text);
	assert.equal(isOwnComment(`${texts[0]} I think so too.`), false, "what a person says below it is theirs");
});

test("each shape is a sentence the code still writes, and says enough of it to be nobody's else", () => {
	const words = posted.map((text) => text.replace(/\s+/g, " ").trim());
	const parts = (shape) => shape.split(/\{\}| \(\.\.\.\) /);
	for (const shape of OWN_SHAPES) {
		assert.ok(words.some((text) => fitsShape(parts(shape), text)), `no writer posts this any more: ${shape}`);
		assert.ok(parts(shape).join("").length >= 28, shape);
	}
	assert.equal(new Set(OWN_SHAPES).size, OWN_SHAPES.length);
	// The words between the names in their order, and the last of them after the rest.
	assert.deepEqual([fitsShape(["a ", " b ", " c"], "a x b y c"), fitsShape(["a ", " b ", " c"], "a x b c"), fitsShape(["a ", " b ", " c"], "a x c"), fitsShape(["a ", " c", " b"], "a x b y c b"), fitsShape(["ab", "ba"], "aba"), fitsShape(["a ", " b"], "no a x b"), fitsShape(["a ", " c ", " b ", " d"], "a x b y c z d")], [true, false, false, true, false, false, false]);
	// An agent works under the same account, so no text of its own may keep the worker busy here.
	const long = OWN_SHAPES.map((shape) => parts(shape)[0] + parts(shape).slice(1, -1).join("").repeat(200).slice(0, 60_000));
	const from = performance.now();
	for (const text of long) assert.equal(isOwnComment(`${text} STOP`), false);
	assert.ok(performance.now() - from < 5000);
	const listed = (n) => artifactsCommentText({ jobId, counts: null, manifest: { v: 1, jobId, dropped: {}, files: Array.from({ length: n }, (_, i) => ({ name: `file-${i}.txt`, size: 10, type: "text/plain" })) } });
	assert.deepEqual([isOwnComment(listed(1000)), isOwnComment(listed(4000))], [true, false], "past what a forge keeps of one, nothing is read");
});

test("a person who writes under the worker's account is not taken for it, whatever their sentence opens and ends with", () => {
	const people = [
		"Refused by me, it leaks keys. Not run.", "Refused: the owner says this leaks the signing key, do not settle it. Not run.", "Over the weekend Sam said no to this. Not run.", "Refused: this job leaks keys. Not run.", "Refused: this trigger is wrong. Not run.", "Refused: the job image \"x\" leaks keys. Not run.",
		"The check says no. Not run.", "The check `lint` is wrong. Not run.", "Waiting on Sam. Not run.", "Waiting on `sam` to say yes. Not run.", "Gave up waiting for you, so no. Not run.", "Another delivery for this target is wrong. Not run.", "The `after` label is wrong. Not run.", "Soft-hold: wait for me. Not run.", "Over the top, no. Not run.", "Stopped: no. Not retried.", "Failed: no.",
		"Reported done by rob, from the operator console. Do not merge yet.", "Reported done by Rob and me, from the operator console. What they reported with it goes to pi and is not shown here.", "Reported by rob as something that cannot be done.",
		"pi-dispatch did not start a job for this request: I stopped it.", "pi-dispatch's roadmap drive started a run on this issue: stop it.", "Fork of run `x`. Stop.", "This pull request no longer merges into the default branch at 3f2a91b. Do not merge it.", "No", "/decline it leaks",
	];
	for (const text of people) assert.equal(isOwnComment(text), false, text);
});

test("a comment goes to a forge through two adapters and no third: what posts one past them is named here", () => {
	const callers = readdirSync(SRC).filter((file) => file.endsWith(".mjs")).flatMap((name) => [...codeOf(name).matchAll(/\.(postStatusComment|editStatusComment)\(/g)].map((m) => `${name} ${m[1]}`));
	// The one between them writes a person's own words on an issue that is there (issue #1698, Add this to it), so a council counts them as theirs.
	assert.deepEqual(callers, ["new-task-taker.mjs postStatusComment", "start.mjs postStatusComment", "start.mjs editStatusComment", "start.mjs postStatusComment"]);
});

test("a run's status is known at every state it is edited through", () => {
	const snapshots = [{}, { turn: 1, steps: 1 }, { turn: 7, steps: 12, failed: 1 }, { turn: 7, steps: 12, interrupted: 2 }, { turn: 7, steps: 12, failed: 1, interrupted: 2 }, { turn: 2, steps: 3, phase: { index: 1, done: 3, total: 10 }, phases: ["a", "b", "c"] }, { turn: 2, steps: 3, phase: { index: 0, done: 3 } }, { turn: 2, steps: 3, phase: { index: 4 }, phases: [] }];
	for (const snapshot of snapshots) for (const outcome of [null, STATUS_RETRYING, ...LIVE_OUTCOMES, "nobody-knows"]) { const text = renderStatusText({ jobId, snapshot, outcome }); assert.equal(isOwnComment(text), true, text); }
});

test("as a forge hands it back, and only whole: nothing before, after or hidden in one", () => {
	for (const own of [tables.PARKED_COMMENT, tables.questionOpenComment("choice"), ...artifacts().slice(0, 4), ...receipts(), conflicts[0]]) {
		const marked = own.startsWith("<!--");
		assert.equal(isOwnComment(`<div>${(marked ? own : own.replaceAll("&", "&amp;")).replaceAll("'", "&#39;").replaceAll("\n", "<br>\n")}</div>\n`), true, own);
		for (const more of [`${own} STOP.`, `STOP. ${own}`, `${own}\n<!-- STOP -->`, `<!-- STOP -->${own}`, `<span title="STOP">${own}</span>`, `${own}${own}`]) assert.equal(isOwnComment(more), false, more.slice(-80));
	}
	for (const other of ["", null, undefined, "Approval requested.", "STOP, security", "Not run.", "Refused.", "pi-dispatch job `x`: running. STOP.", "pi-dispatch kept 1 file from job `x` for its reviewer: STOP"]) assert.equal(isOwnComment(other), false, String(other));
	// What an older release said of a choice question, before a person's own words answered one (issue #1566).
	const older = "This run asked the question above and ended. Reply with this repository's pi-dispatch comment phrase followed by /choose and one of the keys the question names, or choose from the operator console. A new run of the same flow then starts with the choice. Any other comment runs as usual.";
	assert.notEqual(older, tables.questionOpenComment("choice"));
	assert.deepEqual([older, `${older} ${tables.QUESTION_UNSAVED_COMMENT}`, `${older} STOP.`].map(isOwnComment), [true, true, false]);
	// An answer's trail holds what the person said.
	for (const by of ["rob", PANEL_ANSWER_BY]) assert.equal(isOwnComment(answerTrailComment(by, "Refused: no. Not run.", jobId)), false);
});
