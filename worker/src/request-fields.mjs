/**
 * The worker's half of the request fields (issue #1238): the forge a job's request is judged against, the scrub every
 * text of a request goes through before it is stored, and the reader of the file a parked approval hands over.
 *
 * WHAT IS STORED. A request's fields are model text the agent wrote after reading issue text (CONST-ISSUE-TEXT-IS-DATA),
 * so every text is scrubbed with the job's own secret redactor (the one the live transcript and the question use,
 * `prepared.questionRedact`) and the answer scrub, then held to its bound again, and kept in the request's PRIVATE state
 * (the question record, the approval record), never in the run record, which gains only the priority and four counts.
 * A link the redactor changed no longer points where the agent meant, so it is held back rather than kept broken; what
 * was held back is counted (`held`) so the person who decides can be told (#1239).
 *
 * A detail's table (issue #1704) is cleaned cell by cell, and its plain lines are the detail's body.
 *
 * A detail's images (issue #1405) are names here: each caption is scrubbed as every text is, and a name the redactor
 * changes is no longer a file's, so that image is held back whole and counted. Which of the rest a person sees is judged
 * once the attempt's files are kept (request-images.mjs).
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { scrubAnswerText } from "./console-answer.mjs";
import { makeHostScrub } from "./egress-refusal-scrub.mjs";
import { folderTaskOfJob, parseLocalItem } from "./local-item.mjs";
import { askDigestOf, questionChoiceLabel } from "./question-contract.mjs";
import { REDACTED } from "./redact-secrets.mjs";
import { REQUEST_TRIED_DID_MAX, REQUEST_TRIED_ENDED_MAX, APPROVAL_FILE, APPROVAL_FILE_MAX_BYTES, REQUEST_CHANGED_MAX, REQUEST_CHOICE_LABEL_MAX, REQUEST_CHOICE_WHY_MAX, REQUEST_NOTE_MAX, REQUEST_QUESTION_LINE_MAX, REQUEST_QUESTION_NAME_MAX, REQUEST_QUESTION_TEXT_MAX, REQUEST_SET_DETAIL_BODY_MAX, REQUEST_UNDO_MAX, REQUEST_DETAIL_BODY_MAX, REQUEST_DETAIL_TITLE_MAX, REQUEST_EFFECT_MAX, REQUEST_IMAGE_CAPTION_MAX, REQUEST_LINK_LABEL_MAX, REQUEST_RECOMMENDATION_CHANGE_MAX, REQUEST_RECOMMENDATION_WHY_MAX, REQUEST_READ_FOUND_MAX, REQUEST_SUMMARY_MAX, REQUEST_TODO_COST_NOTE_MAX, REQUEST_TODO_FOR_MAX, REQUEST_TODO_REPORT_NAME_MAX, REQUEST_STEP_COMMAND_MAX, REQUEST_STEP_MESSAGE_MAX, REQUEST_STEP_NOTE_MAX, REQUEST_STEP_OPEN_LABEL_MAX, REQUEST_STEP_OVER_MAX, REQUEST_STEP_PART_MAX, REQUEST_STEP_SUBJECT_MAX, REQUEST_STEP_THEN_MAX, REQUEST_STEP_TO_MAX, REQUEST_STEP_VALUE_MAX, REQUEST_STEP_WHERE_MAX, REQUEST_TODO_STEP_MAX, REQUEST_WHY_MAX, forgeRefKind, parseApprovalFile, requestForge, REQUEST_TABLE_CELL_MAX, REQUEST_TABLE_COLUMN_MAX, REQUEST_TABLE_STATUS_MAX, requestTableText } from "./request-contract.mjs";
import { redactAsRead, withoutIdle, withoutUnseen } from "./unseen.mjs";

/** The web base of each forge's own pages: GitHub's is fixed, the others are the instance the operator configured. */
const GITHUB_BASE = "https://github.com";

/**
 * The forge a job's request fields are judged against, `{ kind, base, repo }`, or null where the job serves none or its instance
 * is not configured. A folder's task (issue #1474) is judged against its project, `{ kind: "local", base: null, repo }`; any other local job
 * asks nothing. `forgeHosts` is the worker's per-forge instance addresses
 * (`start.mjs`: GitLab's and Forgejo's `apiUrl`, Azure's `orgUrl`, each the instance's own web base too).
 */
export function requestForgeOf(job, forgeHosts = {}) {
	const kind = job?.kind;
	const task = folderTaskOfJob(job);
	if (task !== null) return requestForge({ kind: "local", base: null, repo: parseLocalItem(task.item).project });
	const base = kind === "github" ? GITHUB_BASE : forgeHosts?.[kind];
	if (typeof base !== "string" || typeof job?.repo !== "string") return null;
	return requestForge({ kind, base: base.trim(), repo: job.repo });
}

/** A text's reading: the answer scrub, then nothing that draws nothing. */
const asRead = (text) => withoutUnseen(scrubAnswerText(text));

/**
 * The one way a text a job's agent wrote for a person is cleaned: a request's fields, an approval's summary, a question and
 * its choices' labels. The redactor judges the text as a person reads it (`redactAsRead`), so a character nobody sees, or a
 * control character the answer scrub takes out, does not hide a secret it stands in. A text with no secret is kept as it was
 * written, less the controls and what is there for nothing (`withoutIdle`).
 */
export function scrubModelText(text, redact) {
	return withoutIdle(scrubAnswerText(redactAsRead(text, redact, asRead)));
}

const marks = (text) => (typeof text === "string" ? text.split(REDACTED).length - 1 : 0);

/** A text cut to `max` UTF-16 units, never in the middle of a surrogate pair. */
function cut(text, max) {
	if (text.length <= max) return text;
	const end = /[\ud800-\udbff]/.test(text[max - 1]) ? max - 1 : max;
	return text.slice(0, end);
}

/**
 * A set's questions as the worker stores them (issue #1566), each text through `clean` and held to its bound. A name, a
 * question or a label the scrub leaves empty shows its key, as a choice's label does (#1165): the key is what an answer names.
 */
function scrubQuestions(questions, { clean, details }) {
	const line = (text, max) => clean(text, max).replace(/\s+/g, " ").trim();
	return questions.map((q) => ({
		key: q.key,
		name: line(q.name, REQUEST_QUESTION_NAME_MAX) || q.key,
		question: line(q.question, REQUEST_QUESTION_LINE_MAX) || q.key,
		...(q.text !== undefined ? { text: clean(q.text, REQUEST_QUESTION_TEXT_MAX) } : {}),
		...(Array.isArray(q.details) ? { details: details(q.details, REQUEST_SET_DETAIL_BODY_MAX) } : {}),
		...(Array.isArray(q.choices)
			? {
					choices: q.choices.map((c) => ({
						key: c.key,
						label: questionChoiceLabel(clean(c.label, REQUEST_CHOICE_LABEL_MAX)) ?? c.key,
						...Object.fromEntries([["note", REQUEST_NOTE_MAX], ["why", REQUEST_CHOICE_WHY_MAX], ["effect", REQUEST_EFFECT_MAX], ["undo", REQUEST_UNDO_MAX]].filter(([field]) => c[field] !== undefined).map(([field, max]) => [field, clean(c[field], max)]).filter(([, text]) => text.trim() !== "")),
					})),
				}
			: {}),
		...(q.suggested !== undefined ? { suggested: q.suggested } : {}),
		// Issue #1568: what changed since its settled answer, one line; one the scrub leaves empty says nothing, so it goes.
		...(q.changed !== undefined && line(q.changed, REQUEST_CHANGED_MAX) !== "" ? { changed: line(q.changed, REQUEST_CHANGED_MAX) } : {}),
	}));
}

/** The most digits the stores' scripts write back as they are: a longer number is kept as its text. */
const WHOLE_MAX = 99_999_999_999_999;
/**
 * A table as the worker stores it (issue #1704), each of its texts cleaned. An item or a run whose name held a secret is that no more, so its
 * cell says only that something was taken out.
 */
function scrubTable({ columns, rows }, { clean, changed }) {
	const line = (text, max) => clean(text, max).replace(/\s+/g, " ").trim();
	const cellOf = (cell) => {
		if (typeof cell === "string") return line(cell, REQUEST_TABLE_CELL_MAX);
		if (typeof cell === "number") return Math.abs(cell) > WHOLE_MAX ? String(cell) : cell;
		if (cell.status !== undefined) {
			const text = cell.text === undefined ? "" : line(cell.text, REQUEST_TABLE_STATUS_MAX);
			return { status: cell.status, ...(text === "" ? {} : { text }) };
		}
		const name = cell.item ?? cell.job;
		return name !== undefined && (changed(name) || marks(name) > 0) ? REDACTED : { ...cell };
	};
	return { columns: columns.map((column) => line(column, REQUEST_TABLE_COLUMN_MAX) || "-"), rows: rows.map((row) => row.map(cellOf)) };
}

/**
 * One step of a To do as the worker stores it (issue #1743): a line as every text, "" where the scrub leaves nothing, and an object with
 * each of its texts cleaned. A command, a page or a message is a thing a person uses as it stands, so one that lost a part is no
 * longer it: `lost` names which ("command", "open" or "message"), and no reader offers to copy, open or send that one. What is left of a
 * command or a message stays to be read, with the mark where the secret was; an address goes whole.
 */
function scrubStep(step, { clean, changed }) {
	if (typeof step === "string") return clean(step, REQUEST_TODO_STEP_MAX);
	const line = (text, max) => clean(text, max).trim();
	const out = { do: line(step.do, REQUEST_TODO_STEP_MAX), where: { kind: step.where.kind, name: line(step.where.name, REQUEST_STEP_WHERE_MAX) || step.where.kind } };
	const whole = (text, max, what) => {
		const kept = clean(text, max);
		// Also where a secret was taken out before this: what holds the mark would not work either. A message that lost only a tab or a mark
		// nobody sees is the message a person reads and sends; a command that changed at all is not the command.
		if (marks(kept) > 0 || (what === "command" && kept !== text)) out.lost = what;
		return kept;
	};
	if (step.command !== undefined) out.command = whole(step.command, REQUEST_STEP_COMMAND_MAX, "command");
	if (step.open !== undefined) {
		if (changed(step.open.url) || marks(step.open.url) > 0) out.lost = "open";
		else out.open = { url: new URL(step.open.url).href, label: line(step.open.label, REQUEST_STEP_OPEN_LABEL_MAX) || new URL(step.open.url).host };
	}
	if (step.message !== undefined) {
		const files = (step.message.files ?? []).filter((file) => !changed(file) && marks(file) === 0);
		if (files.length !== (step.message.files ?? []).length) out.lost = "message";
		out.message = { to: whole(step.message.to, REQUEST_STEP_TO_MAX, "message"), ...(step.message.subject !== undefined ? { subject: whole(step.message.subject, REQUEST_STEP_SUBJECT_MAX, "message") } : {}), text: whole(step.message.text, REQUEST_STEP_MESSAGE_MAX, "message"), ...(files.length > 0 ? { files } : {}) };
	}
	if (step.parts !== undefined) {
		const parts = step.parts.map((part) => line(part, REQUEST_STEP_PART_MAX)).filter((part) => part !== "");
		if (parts.length > 0) out.parts = parts;
	}
	if (step.value !== undefined) out.value = { name: step.value.name, label: line(step.value.label, REQUEST_STEP_VALUE_MAX) || step.value.name };
	for (const [field, max] of [["over", REQUEST_STEP_OVER_MAX], ["deletes", REQUEST_STEP_NOTE_MAX], ["changes", REQUEST_STEP_NOTE_MAX], ["then", REQUEST_STEP_THEN_MAX]]) {
		const text = step[field] === undefined ? "" : line(step[field], max);
		if (text !== "") out[field] = text;
	}
	return out.do === "" ? "" : out;
}

/**
 * A request's fields as the worker stores them: every text scrubbed (`scrubModelText`) and held to its
 * bound, each block with the `kind` its ref names on `forge`, and `held`, what the scrub replaced or held back
 * (`secrets`, the redactor's marks it added; `links` and `blocks`, entries held back because the redactor changed the
 * address or the ref; `images`, by reason, one whose file name the redactor changed). `held` is present only when
 * something was. `kind` is "question" or "approval".
 */
export function scrubRequest(request, { redact = (text) => text, secrets: values = [], forge = null, kind = "question" } = {}) {
	if (request === null || typeof request !== "object" || Array.isArray(request)) return null;
	let secrets = 0;
	const clean = (text, max) => {
		const scrubbed = scrubModelText(text, redact);
		secrets += Math.max(0, marks(scrubbed) - marks(text));
		return cut(scrubbed, max);
	};
	// An address or a name is kept as it was written or not at all, so one the cleaning changes goes too.
	const changed = (text) => {
		const scrubbed = scrubModelText(text, redact);
		if (scrubbed === text) return false;
		secrets += Math.max(0, marks(scrubbed) - marks(text));
		return true;
	};
	const out = {};
	const held = { links: 0, blocks: 0, images: 0, hosts: 0 };
	/** A list of details, each text cleaned, an image whose name the cleaning changes held back. */
	const details = (list, bodyMax) => list.map((d) => {
		const images = [];
		for (const image of Array.isArray(d.images) ? d.images : []) {
			if (changed(image.file)) {
				held.images += 1;
				continue;
			}
			images.push({ file: image.file, caption: clean(image.caption, REQUEST_IMAGE_CAPTION_MAX) });
		}
		// Issue #1704: a table stands with its plain lines as the body, which every reader of a detail's text reads.
		const table = d.table === undefined ? null : scrubTable(d.table, { clean, changed });
		return { title: clean(d.title, REQUEST_DETAIL_TITLE_MAX), body: table === null ? clean(d.body, bodyMax) : requestTableText(table), ...(table === null ? {} : { table }), ...(images.length > 0 ? { images } : {}) };
	});
	// Issue #1356: a question's summary, scrubbed as every text is and held to the approval summary's bound; one the scrub
	// leaves empty is left out, as an approval's is (`scrubSummary`).
	if (kind !== "approval" && typeof request.summary === "string") {
		const summary = clean(request.summary, REQUEST_SUMMARY_MAX);
		if (summary.trim() !== "") out.summary = summary;
	}
	// Issue #1568: what changed since a settled answer, one line, on a question that asks again.
	if (kind !== "approval" && typeof request.changed === "string") {
		const said = clean(request.changed, REQUEST_CHANGED_MAX).replace(/\s+/g, " ").trim();
		if (said !== "") out.changed = said;
	}
	// Issue #1470: a To do's texts as every text, one the scrub leaves empty left out, since the record keeps no empty step; its
	// day, its cost and what pi wants back are closed shapes the contract judged.
	if (kind !== "approval" && request.todo !== null && typeof request.todo === "object") {
		const t = request.todo;
		const steps = (Array.isArray(t.steps) ? t.steps : []).map((step) => scrubStep(step, { clean, changed })).filter((step) => typeof step !== "string" || step.trim() !== "");
		const person = t.for === undefined ? "" : clean(t.for, REQUEST_TODO_FOR_MAX);
		const costNote = t.outsideCost?.note === undefined ? "" : clean(t.outsideCost.note, REQUEST_TODO_COST_NOTE_MAX).trim();
		// A part whose name the scrub leaves empty is still one pi needs, by its plain word.
		const report = Object.entries(t.report ?? {}).map(([part, wants]) => [part, wants === true ? true : clean(wants, REQUEST_TODO_REPORT_NAME_MAX).trim() || true]);
		const effects = Object.entries(t.effects ?? {}).map(([outcome, effect]) => [outcome, clean(effect, REQUEST_EFFECT_MAX).trim()]).filter(([, effect]) => effect !== "");
		// What it tried (issue #1745) is said of both halves or not at all: one that ended in nothing readable says nothing.
		const line = (text, max) => clean(text, max).replace(/\s+/g, " ").trim();
		const tried = (Array.isArray(t.tried) ? t.tried : []).map(({ did, ended }) => ({ did: line(did, REQUEST_TRIED_DID_MAX), ended: line(ended, REQUEST_TRIED_ENDED_MAX) })).filter((one) => one.did !== "" && one.ended !== "");
		const todo = {
			...(steps.length > 0 ? { steps } : {}),
			...(t.neededBy ? { neededBy: { date: t.neededBy.date, why: clean(t.neededBy.why, REQUEST_WHY_MAX) } } : {}),
			...(t.outsideCost ? { outsideCost: { amount: t.outsideCost.amount, currency: t.outsideCost.currency, ...(costNote !== "" ? { note: costNote } : {}), basis: t.outsideCost.basis } } : {}),
			...(report.length > 0 ? { report: Object.fromEntries(report) } : {}),
			...(person.trim() !== "" ? { for: person } : {}),
			...(effects.length > 0 ? { effects: Object.fromEntries(effects) } : {}),
			...(tried.length > 0 ? { tried } : {}),
		};
		if (Object.keys(todo).length > 0) out.todo = todo;
	}
	if (kind !== "approval" && Array.isArray(request.questions)) out.questions = scrubQuestions(request.questions, { clean, details });
	// Issue #1416: a host is kept as it was written or not at all, by the rule a refused one is kept by: a name can carry what the job holds.
	if (kind !== "approval" && Array.isArray(request.egressHosts)) {
		const hostScrub = makeHostScrub(values);
		const hosts = request.egressHosts.filter((host) => !changed(host) && !hostScrub(host).hidden);
		held.hosts = request.egressHosts.length - hosts.length;
		if (hosts.length > 0) out.egressHosts = hosts;
	}
	// Issue #1706: what it read. A path that held a secret names no file any more, so it goes whole; what was found there is cleaned as every text.
	if (kind !== "approval" && Array.isArray(request.read)) {
		const read = request.read.filter((file) => !changed(file.path)).map((file) => ({ path: file.path, found: clean(file.found, REQUEST_READ_FOUND_MAX).trim() })).filter((file) => file.found !== "");
		if (read.length > 0) out.read = read;
	}
	if (request.priority !== undefined) out.priority = request.priority;
	if (Array.isArray(request.blocks)) {
		const blocks = [];
		for (const block of request.blocks) {
			if (changed(block.ref)) {
				held.blocks += 1;
				continue;
			}
			blocks.push({ ref: block.ref, why: clean(block.why, REQUEST_WHY_MAX), kind: forgeRefKind(block.ref, forge) });
		}
		if (blocks.length > 0) out.blocks = blocks;
	}
	if (kind === "approval" && Array.isArray(request.choices)) {
		// A label the scrub leaves outside the label rule shows its key, as a question's does (#1165): the key is what binds.
		out.choices = request.choices.map((choice) => ({ key: choice.key, label: questionChoiceLabel(clean(choice.label, REQUEST_CHOICE_LABEL_MAX)) ?? choice.key, ...(choice.effect !== undefined ? { effect: clean(choice.effect, REQUEST_EFFECT_MAX) } : {}) }));
	}
	if (kind !== "approval" && request.effects && typeof request.effects === "object") out.effects = Object.fromEntries(Object.entries(request.effects).map(([key, effect]) => [key, clean(effect, REQUEST_EFFECT_MAX)]));
	if (request.recommendation) {
		const r = request.recommendation;
		out.recommendation = { choice: r.choice, sure: r.sure, why: clean(r.why, REQUEST_RECOMMENDATION_WHY_MAX), ...(r.change !== undefined ? { change: clean(r.change, REQUEST_RECOMMENDATION_CHANGE_MAX) } : {}) };
	}
	if (Array.isArray(request.details)) out.details = details(request.details, REQUEST_DETAIL_BODY_MAX);
	if (Array.isArray(request.links)) {
		const links = [];
		for (const link of request.links) {
			if (changed(link.url)) {
				held.links += 1;
				continue;
			}
			links.push({ label: clean(link.label, REQUEST_LINK_LABEL_MAX), url: new URL(link.url).href });
		}
		if (links.length > 0) out.links = links;
	}
	const anyHeld = secrets > 0 || held.links > 0 || held.blocks > 0 || held.images > 0 || held.hosts > 0;
	if (anyHeld) out.held = { secrets, links: held.links, ...(held.blocks > 0 ? { blocks: held.blocks } : {}), ...(held.images > 0 ? { images: { secret: held.images } } : {}), ...(held.hosts > 0 ? { hosts: held.hosts } : {}) };
	return out;
}

/** An approval's summary as the worker stores it: scrubbed, held to its bound, null when nothing is left. */
export function scrubSummary(summary, { redact = (text) => text } = {}) {
	if (typeof summary !== "string") return null;
	const scrubbed = cut(scrubModelText(summary, redact), REQUEST_SUMMARY_MAX);
	return scrubbed.trim() === "" ? null : scrubbed;
}

/**
 * The file a parked approval handed over (issue #1238), read only when its signed `approvalDigest` is in hand:
 * `{ summary, request? }` scrubbed, or `{ refused }` naming why nothing is handed over (no file, not a regular file, too
 * large, a digest that does not match, a file outside the contract, a file of another call). Opened `O_NOFOLLOW` and
 * held to what was checked, as the question file is (`readQuestionHandoff`).
 */
export function readApprovalHandoff({ dir, digest, approval, forge = null, redact = (text) => text, fs = nodeFs } = {}) {
	if (typeof dir !== "string" || !/^[a-f0-9]{64}$/.test(digest ?? "")) return { refused: "approval-file-unsigned" };
	const path = join(dir, APPROVAL_FILE);
	let fd;
	let bytes;
	try {
		const before = fs.lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.size > APPROVAL_FILE_MAX_BYTES) return { refused: "approval-file-invalid" };
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | (nodeFs.constants.O_NOFOLLOW ?? 0));
		const at = fs.fstatSync(fd);
		if (!at.isFile() || at.dev !== before.dev || at.ino !== before.ino || at.size > APPROVAL_FILE_MAX_BYTES) return { refused: "approval-file-invalid" };
		const buffer = Buffer.alloc(at.size + 1);
		const n = fs.readSync(fd, buffer, 0, buffer.length, 0);
		if (n > at.size) return { refused: "approval-file-invalid" };
		bytes = buffer.subarray(0, n);
	} catch (error) {
		return { refused: error?.code === "ENOENT" ? "approval-file-missing" : "approval-file-unreadable" };
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
	if (askDigestOf(bytes) !== digest) return { refused: "approval-file-mismatch" };
	const parsed = parseApprovalFile(bytes.toString("utf8"), { forge });
	if (parsed === null) return { refused: "approval-file-invalid" };
	// The file names the call it belongs to; one of another call (or another action) hands over nothing.
	if (parsed.action !== approval?.action || parsed.toolCallId !== approval?.toolCallId) return { refused: "approval-file-other-call" };
	const summary = scrubSummary(parsed.summary, { redact });
	const request = parsed.request ? scrubRequest(parsed.request, { redact, forge, kind: "approval" }) : null;
	// Issue #1571: a patch is handed over as it is. The worker refuses one that holds a secret, and never cuts one (protected-change.mjs).
	return { ...(summary !== null ? { summary } : {}), ...(request ? { request } : {}), ...(parsed.patch !== undefined ? { patch: parsed.patch } : {}) };
}
