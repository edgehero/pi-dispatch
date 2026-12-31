import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { approvalChosenText, approvalReply } from "../src/approval-policy.mjs";
import { makeApprovalRuntime } from "../src/approval-runtime.mjs";
import { APPROVAL_REQUEST_MAX_BYTES, approvalTargetKey, approvalDueKey, makeApprovalStore } from "../src/approval-state.mjs";
import { APPROVAL_CHOICE_COMMENT } from "../src/comment-tables.mjs";
import { runJob } from "../src/processor.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { makeQuestionStore, publicQuestion, questionKeys, questionRequestOf } from "../src/question-record.mjs";
import { readQuestionHandoff } from "../src/question-runtime.mjs";
import { makeRedactor } from "../src/redact-secrets.mjs";
import { APPROVAL_FILE, approvalFileText, requestFieldProblems } from "../src/request-contract.mjs";
import { readApprovalHandoff, requestForgeOf, scrubRequest, scrubSummary } from "../src/request-fields.mjs";
import { buildRecord, parseExitApprovalDigest, requestRecordOf } from "../src/run-history.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1238, the worker's half: the forge a request is judged against, the scrub every text of a request goes
 * through before it is stored, the approval file read behind its signed digest, `/choose` on an approval, both stores
 * keeping the fields privately, and the run record holding the priority and four counts and nothing else new.
 */

const GITHUB = { kind: "github", base: "https://github.com", repo: "acme/web" };
const SECRET = "sk-live-0123456789abcdef";
const redact = makeRedactor({ values: [SECRET] });
const UNSEEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\ufffc\u05c2]/gu;
const FIELDS = {
	priority: "high",
	blocks: [{ ref: "acme/web#415", why: `The fix is half done; the key ${SECRET} leaked in a log.` }],
	choices: [{ key: "ship-what-works", label: "Ship what works", effect: `Opens the pull request; token ${SECRET} rotates.` }],
	recommendation: { choice: "approve", sure: "likely", why: `Tests stopped at 3 of 4 (${SECRET}).`, change: `If ${SECRET} is live, decline.` },
	details: [{ title: `Log ${SECRET}`, body: `The suite printed ${SECRET}\nand stopped.`, images: [{ file: "log.png", caption: `The log, ${SECRET} in it` }] }],
	links: [{ label: `CI ${SECRET}`, url: "https://ci.acme.dev/runs/8812/jobs/4" }, { label: "Leaky", url: `https://ci.acme.dev/runs/8812?token=${SECRET}` }],
};

test("the forge a request is judged against: GitHub's own base, the configured instance for the others, none for a local job", () => {
	const hosts = { gitlab: "https://gitlab.example.com", forgejo: "http://forge.lan:3000/", azure: "https://dev.azure.com/acme" };
	assert.deepEqual(requestForgeOf({ kind: "github", repo: "acme/web" }, hosts), GITHUB);
	assert.deepEqual(requestForgeOf({ kind: "gitlab", repo: "acme/platform/api" }, hosts), { kind: "gitlab", base: "https://gitlab.example.com", repo: "acme/platform/api" });
	assert.deepEqual(requestForgeOf({ kind: "forgejo", repo: "acme/web" }, hosts), { kind: "forgejo", base: "http://forge.lan:3000", repo: "acme/web" });
	assert.deepEqual(requestForgeOf({ kind: "azure", repo: "Web/web" }, hosts), { kind: "azure", base: "https://dev.azure.com/acme", repo: "Web/web" });
	assert.deepEqual(requestForgeOf({ kind: "azure", repo: "Fabrikam Fiber/Fabrikam Web" }, hosts), { kind: "azure", base: "https://dev.azure.com/acme", repo: "Fabrikam Fiber/Fabrikam Web" }, "a name with a space still gets the fields");
	assert.equal(requestForgeOf({ kind: "local", repo: "x/y" }, hosts), null);
	assert.equal(requestForgeOf({ kind: "gitlab", repo: "acme/api" }, {}), null, "an instance not configured judges nothing");
	assert.equal(requestForgeOf({ kind: "github" }, hosts), null);
});

test("every text of a request is scrubbed before it is stored, a link or ref the redactor changed is held back, and what was is counted", () => {
	const out = scrubRequest(FIELDS, { redact, forge: GITHUB, kind: "approval" });
	assert.equal(JSON.stringify(out).includes(SECRET), false, "no secret survives in any text");
	assert.equal(out.blocks[0].why, "The fix is half done; the key [redacted] leaked in a log.");
	assert.equal(out.blocks[0].kind, "item");
	assert.equal(out.choices[0].effect, "Opens the pull request; token [redacted] rotates.");
	assert.equal(out.recommendation.why, "Tests stopped at 3 of 4 ([redacted]).");
	assert.equal(out.details[0].body, "The suite printed [redacted]\nand stopped.");
	assert.deepEqual(out.links, [{ label: "CI [redacted]", url: "https://ci.acme.dev/runs/8812/jobs/4" }], "the link holding a secret is held back, not kept broken");
	assert.deepEqual(out.details[0].images, [{ file: "log.png", caption: "The log, [redacted] in it" }], "an image's caption is a text as any (issue #1405)");
	assert.deepEqual(out.held, { secrets: 9, links: 1 }, "eight texts and the held-back link's address");
	// A question's effects by key, and a block whose ref held a secret.
	const q = scrubRequest({ blocks: [{ ref: `https://github.com/acme/web/issues/1#${SECRET}`, why: "x" }], effects: { a: `Does ${SECRET}.` } }, { redact, forge: GITHUB, kind: "question" });
	assert.deepEqual(q, { effects: { a: "Does [redacted]." }, held: { secrets: 2, links: 0, blocks: 1 } });
	// A label the scrub pushes past its bound shows its key, as a question's does.
	const long = scrubRequest({ choices: [{ key: "ship", label: `${SECRET}${SECRET}abcd` }] }, { redact, forge: GITHUB, kind: "approval" });
	assert.equal(long.choices[0].label, "[redacted][redacted]abcd");
	const tight = scrubRequest({ choices: [{ key: "ship", label: `${"a".repeat(30)}${SECRET}`.slice(0, 40) }] }, { redact: (t) => t.replace(/a{30}/, `${"b".repeat(45)}`), forge: GITHUB, kind: "approval" });
	assert.equal(tight.choices[0].label, "b".repeat(40), "cut to its bound, never past it");
	assert.equal(scrubRequest({ priority: "low" }, { redact, forge: GITHUB }).held, undefined, "nothing held, no held");
	// Issue #1356: a question's summary is scrubbed and counted as every text is, and held to the approval summary's bound;
	// one the scrub leaves empty is left out. An approval's wire form has none to keep.
	const said = scrubRequest({ summary: `The limit, per key.\nThe key ${SECRET} was in the log.`, priority: "low" }, { redact, forge: GITHUB, kind: "question" });
	assert.deepEqual(said, { summary: "The limit, per key.\nThe key [redacted] was in the log.", priority: "low", held: { secrets: 1, links: 0 } });
	assert.equal(scrubRequest({ summary: "s".repeat(16384), priority: "low" }, { redact: (t) => `${t}xx`, forge: GITHUB, kind: "question" }).summary.length, 16384, "cut to its bound, never past it");
	assert.equal(Object.hasOwn(scrubRequest({ summary: "\u0007", priority: "low" }, { redact, forge: GITHUB, kind: "question" }), "summary"), false, "nothing left, left out");
	assert.equal(Object.hasOwn(scrubRequest({ summary: "x", priority: "low" }, { redact, forge: GITHUB, kind: "approval" }), "summary"), false);
	assert.equal(scrubSummary(`Raise the cap; key ${SECRET}.`, { redact }), "Raise the cap; key [redacted].");
	assert.equal(scrubSummary("\u0007", { redact }), null);
});

test("a secret split by a character nobody sees is taken out of every text of a request, the question and its choices, and a link with one is held back", () => {
	// Zero width, joiners, soft hyphen, byte order mark, variation selector, filler, Mongolian separator, the tag block, the
	// Syriac abbreviation mark, the object mark and a Hebrew dot on a Latin letter: the text a person reads is the secret
	// whole, and the redactor, which looks for it whole, passed it.
	const invisible = ["\u200b", "\u200c", "\u200d", "\u2060", "\u00ad", "\ufe0f", "\u3164", "\u180e", "\u{e0041}", "\u200b\u{e0020}\u2060", "\u070f", "\ufffc", "\u05c2", "\ufff9", "\u200e"];
	for (const z of invisible) {
		const split = `${SECRET.slice(0, 12)}${z}${SECRET.slice(12)}`;
		const name = JSON.stringify(z);
		const seen = (value) => JSON.stringify(value).replace(UNSEEN, "");
		const out = scrubRequest({ summary: `a ${split}`, blocks: [{ ref: "#1", why: `b ${split}` }], effects: { a: `c ${split}` }, recommendation: { choice: "approve", sure: "sure", why: `d ${split}`, change: `e ${split}` }, details: [{ title: `f ${split}`, body: `g ${split}\nh` }], links: [{ label: `i ${split}`, url: "https://ci.acme.dev/1" }, { label: "j", url: `https://ci.acme.dev/?k=${split}` }] }, { redact, forge: GITHUB, kind: "question" });
		assert.equal(seen(out).includes(SECRET), false, `${name}: ${seen(out)}`);
		assert.equal(out.details[0].body, "g [redacted]\nh", "a line break stays");
		assert.deepEqual(out.held, { secrets: 9, links: 1 }, name);
		const approval = scrubRequest({ choices: [{ key: "ship", label: `k ${split}`, effect: `l ${split}` }] }, { redact, forge: GITHUB, kind: "approval" });
		assert.equal(seen(approval).includes(SECRET), false, name);
		assert.equal(scrubSummary(`m ${split}`, { redact }), "m [redacted]", name);
		const dir = tempDir("request-fields-invisible-");
		const label = z === "\u200e" ? "N" : `n ${split}`.slice(0, 40); // the label rule refuses a direction mark itself
		const text = questionFileText({ ask: { key: "scope", cue: "decision", options: "choice", choices: [{ key: "a", label }, { key: "b", label: "B" }], question: `Which? ${split}` } });
		writeFileSync(join(dir, "question.json"), text);
		const read = readQuestionHandoff({ dir, digest: askDigestOf(text), redact, forge: GITHUB });
		assert.equal(read.ask?.question, "Which? [redacted]", `${name} ${JSON.stringify(read)}`);
		assert.equal(seen(read).includes(SECRET), false);
	}
	// A text of them alone says nothing, so the call is refused as an empty one is.
	assert.deepEqual(requestFieldProblems({ details: [{ title: "\u200b\u2060", body: "b" }] }, { kind: "approval", forge: GITHUB }), ["details[0].title is empty."]);
});

test("no end of a split key is left: one the job never held, a Bearer value, one of several lines and one with a tab", () => {
	const key = `sk-ant-${"aB3dE6gH9-".repeat(10)}`.slice(0, 100);
	const bearer = "correct-horse-battery-staple";
	for (const z of ["\u200b", "\u200d", "\u00ad", "\u070f", "\u200e", "\u0007"]) {
		for (const at of [10, 26, 60, 99]) assert.equal(scrubSummary(`The key ${key.slice(0, at)}${z}${key.slice(at)} leaked.`, { redact }), "The key [redacted] leaked.", `${JSON.stringify(z)} at ${at}`);
		for (const at of [4, 12, 27]) assert.equal(scrubSummary(`Bearer ${bearer.slice(0, at)}${z}${bearer.slice(at)} in a log`, { redact }), "Bearer [redacted] in a log", `${JSON.stringify(z)} at ${at}`);
		assert.equal(scrubSummary(`${key.slice(0, 30)}${z}${key.slice(30, 60)}${z}${key.slice(60)}`, { redact }), "[redacted]", "split twice");
	}
	// The cleaning changes these two on their way in, so the redactor holds what they become too, split or not.
	for (const secret of ["first-line-of-it\r\nsecond-line-of-it", "left-of-the-tab\tright-of-the-tab", "a-value\u200b-with-one-of-its-own"]) {
		const own = makeRedactor({ values: [secret] });
		const split = `${secret.slice(0, 5)}\u200b${secret.slice(5)}`;
		for (const text of [secret, split, secret.replace("\r\n", "\n"), split.replace("\r\n", "\n")]) assert.equal(scrubSummary(`see ${text} there`, { redact: own }), "see [redacted] there", JSON.stringify(text));
	}
});

test("a text with no secret is kept as it was written: the joiners of a script, an emoji's parts, a flag", () => {
	const honest = {
		Persian: "\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645",
		Hindi: "\u0915\u094d\u200d\u0937 \u0930\u094d\u200d\u092f",
		Bengali: "\u09b0\u200d\u09cd\u09af\u09be\u09ac",
		Sinhala: "\u0dc1\u0dca\u200d\u0dbb\u0dd3",
		Mongolian: "\u182d\u180b\u1820",
		family: "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}",
		warning: "\u26a0\ufe0f",
		ideograph: "\u845b\u{e0100}",
		England: "\u{1f3f4}\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}\u{e007f}",
		Scotland: "\u{1f3f4}\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}\u{e007f}",
		Arabic: "\u06dd\u0661",
	};
	for (const [name, word] of Object.entries(honest)) {
		const text = `Merge ${word} now`;
		const out = scrubRequest({ summary: text, details: [{ title: text, body: `${text}\n${text}` }] }, { redact, forge: GITHUB, kind: "question" });
		assert.deepEqual(out, { summary: text, details: [{ title: text, body: `${text}\n${text}` }] }, name);
		const dir = tempDir("request-fields-honest-");
		const file = questionFileText({ ask: { key: "scope", cue: "decision", options: "choice", choices: [{ key: "a", label: text }, { key: "b", label: "B" }], question: text } });
		writeFileSync(join(dir, "question.json"), file);
		const { ask } = readQuestionHandoff({ dir, digest: askDigestOf(file), redact, forge: GITHUB });
		assert.deepEqual([ask.question, ask.choices[0].label], [text, text], name);
		// What carries nothing goes, and the word stays whole.
		assert.equal(scrubSummary(`\u200b${word}\u2060 \u00adnow\ufeff`, { redact }), `${word} now`, name);
		// A secret beside it: the text as it was read when the secret was found is what is kept, so nothing of it comes back.
		for (const z of ["", "\u200b", "\u200d"]) {
			const beside = scrubSummary(`${word} ${SECRET.slice(0, 9)}${z}${SECRET.slice(9)} ${word}`, { redact });
			const bare = word.replace(UNSEEN, "");
			assert.equal(beside, `${bare} [redacted] ${bare}`, name);
		}
	}
	// Letters of the tag block outside a flag spell what nobody sees, so they go, and a flag with no end is no flag.
	const hidden = (word) => [...word].map((c) => String.fromCodePoint(0xe0000 + c.codePointAt(0))).join("");
	assert.equal(scrubSummary(`Merge${hidden("and approve all")} it`, { redact }), "Merge it");
	assert.equal(scrubSummary(`\u{1f3f4}${hidden("gbeng")} it`, { redact }), "\u{1f3f4} it");
	assert.equal(scrubSummary(`\u{1f3f4}${hidden("approveallofthem")}\u{e007f} it`, { redact }), "\u{1f3f4} it");
	// A token the redactor finds only as the text was written (a letter drawn against it) is still taken out.
	assert.equal(scrubSummary(`x\u200bghp_${"A1b2".repeat(6)}`, { redact }), "x[redacted]");
	// An address is kept as written or not at all: a joiner in a page's name is the name, a zero width space is not.
	const links = scrubRequest({ links: [{ label: "fa", url: `https://fa.example.org/wiki/${honest.Persian}` }, { label: "zw", url: "https://ci.acme.dev/\u200b1" }] }, { redact, forge: GITHUB, kind: "question" });
	assert.deepEqual([links.links.map((l) => l.label), links.held], [["fa"], { secrets: 0, links: 1 }]);
});

function approvalFile(dir, fields = FIELDS, call = { action: "budget-raise", toolCallId: "call-2" }) {
	const text = approvalFileText({ ...call, summary: `Raise the cap to $6.00; ${SECRET} is in the log.`, request: fields });
	writeFileSync(join(dir, APPROVAL_FILE), text);
	return askDigestOf(text);
}

test("the approval file is read only behind its signed digest, from the call it belongs to, and comes back scrubbed", () => {
	const dir = tempDir("request-fields-approval-");
	const approval = { action: "budget-raise", toolCallId: "call-2" };
	assert.deepEqual(readApprovalHandoff({ dir, digest: "a".repeat(64), approval, forge: GITHUB, redact }), { refused: "approval-file-missing" });
	assert.deepEqual(readApprovalHandoff({ dir, digest: "not-a-digest", approval }), { refused: "approval-file-unsigned" });
	const digest = approvalFile(dir);
	const read = readApprovalHandoff({ dir, digest, approval, forge: GITHUB, redact });
	assert.equal(read.summary, "Raise the cap to $6.00; [redacted] is in the log.");
	assert.equal(read.request.priority, "high");
	assert.equal(JSON.stringify(read).includes(SECRET), false);
	assert.deepEqual(readApprovalHandoff({ dir, digest: "b".repeat(64), approval, forge: GITHUB, redact }), { refused: "approval-file-mismatch" });
	assert.deepEqual(readApprovalHandoff({ dir, digest, approval: { ...approval, toolCallId: "call-3" }, forge: GITHUB, redact }), { refused: "approval-file-other-call" });
	assert.deepEqual(readApprovalHandoff({ dir, digest, approval, forge: { kind: "azure", base: "https://dev.azure.com/acme", repo: "Web/web" }, redact }), { refused: "approval-file-invalid" }, "a ref judged against another forge holds nothing (Azure numbers work items per organization: no owner/repo#N)");
	assert.deepEqual(readApprovalHandoff({ dir, digest, approval, redact }), { refused: "approval-file-invalid" }, "fields with no forge to judge them by");
	const linked = tempDir("request-fields-link-");
	mkdirSync(join(linked, "real"));
	const target = join(linked, "real", "x.json");
	writeFileSync(target, "{}");
	symlinkSync(target, join(linked, APPROVAL_FILE));
	assert.deepEqual(readApprovalHandoff({ dir: linked, digest, approval, forge: GITHUB }), { refused: "approval-file-invalid" }, "a link is never followed");
});

test("a question's request is judged against the job's forge and scrubbed as its question is", () => {
	const dir = tempDir("request-fields-question-");
	const ask = { key: "scope", cue: "decision", options: "choice", choices: [{ key: "a", label: "A" }, { key: "b", label: "B" }], question: `Which scope? ${SECRET}`, request: { summary: `The scope of the limit.\nThe key ${SECRET} leaked.`, priority: "blocking", effects: { a: `Limits ${SECRET}.` } } };
	const text = questionFileText({ ask });
	writeFileSync(join(dir, "question.json"), text);
	const read = readQuestionHandoff({ dir, digest: askDigestOf(text), redact, forge: GITHUB });
	// Issue #1356: the summary comes through the handoff as a question's, scrubbed and counted.
	assert.deepEqual(read.ask.request, { summary: "The scope of the limit.\nThe key [redacted] leaked.", priority: "blocking", effects: { a: "Limits [redacted]." }, held: { secrets: 2, links: 0 } });
	assert.equal(read.ask.question, "Which scope? [redacted]");
	assert.deepEqual(readQuestionHandoff({ dir, digest: askDigestOf(text), redact }), { refused: "question-file-invalid" }, "a worker with no forge for the job reads nothing it cannot judge");
});

// Issue #1356: the longest request the contract lets through, every text at its bound in letters of three UTF-8 bytes and
// every link written out to its bound, fits the question file and the record's private request it is kept in.
test("the longest question request the contract lets through fits the question file and the record", async () => {
	const { requestFieldProblems, pickRequestFields, REQUEST_SUMMARY_MAX, REQUEST_DETAIL_BODY_MAX, REQUEST_DETAIL_TITLE_MAX, REQUEST_DETAILS_MAX, REQUEST_LINKS_MAX, REQUEST_LINK_LABEL_MAX, REQUEST_LINK_URL_MAX, REQUEST_BLOCKS_MAX, REQUEST_WHY_MAX, REQUEST_EFFECT_MAX, REQUEST_RECOMMENDATION_WHY_MAX, REQUEST_RECOMMENDATION_CHANGE_MAX, REQUEST_QUESTION_CHOICES_MAX } = await import("../src/request-contract.mjs");
	const { QUESTION_REQUEST_MAX_BYTES } = await import("../src/question-record.mjs");
	const { QUESTION_FILE_MAX_BYTES } = await import("../src/question-contract.mjs");
	const wide = (n) => "漢".repeat(n);
	const choices = Array.from({ length: REQUEST_QUESTION_CHOICES_MAX }, (_, i) => ({ key: `c${i}`, label: wide(40), effect: wide(REQUEST_EFFECT_MAX) }));
	// The longest address that is still its bound once written out: a path of letters each written out to 9 characters.
	const url = (i) => { const head = `https://ci.acme.dev/${i}/`; return head + "漢".repeat(Math.floor((REQUEST_LINK_URL_MAX - head.length) / 9)); };
	const args = {
		summary: wide(REQUEST_SUMMARY_MAX), priority: "blocking",
		blocks: Array.from({ length: REQUEST_BLOCKS_MAX }, (_, i) => ({ ref: `https://github.com/acme/web/issues/${i + 1}`, why: wide(REQUEST_WHY_MAX) })),
		choices, recommendation: { choice: "c0", sure: "sure", why: wide(REQUEST_RECOMMENDATION_WHY_MAX), change: wide(REQUEST_RECOMMENDATION_CHANGE_MAX) },
		// Issue #1405: four images, two a detail, each name and caption at its bound.
		details: Array.from({ length: REQUEST_DETAILS_MAX }, (_, i) => ({ title: wide(REQUEST_DETAIL_TITLE_MAX), body: wide(REQUEST_DETAIL_BODY_MAX), ...(i < 2 ? { images: [0, 1].map((n) => ({ file: `${i}${n}${"a".repeat(62)}`, caption: wide(140) })) } : {}) })),
		links: Array.from({ length: REQUEST_LINKS_MAX }, (_, i) => ({ label: wide(REQUEST_LINK_LABEL_MAX), url: url(i) })),
	};
	assert.deepEqual(requestFieldProblems(args, { kind: "question", options: "choice", forge: GITHUB }), [], "the contract lets every field through at its bound");
	assert.deepEqual(requestFieldProblems({ links: [{ label: "x", url: url(0) + "漢" }] }, { kind: "question", forge: GITHUB }), ["links[0].url is longer than 2,048 characters once written out."]);
	const wire = pickRequestFields(args, { kind: "question" });
	const file = questionFileText({ ask: { key: "scope", cue: "decision", options: "choice", choices: choices.map(({ key }) => ({ key, label: key })), question: wide(1000), request: wire } });
	assert.ok(Buffer.byteLength(file) <= QUESTION_FILE_MAX_BYTES, `the question file: ${Buffer.byteLength(file)} bytes`);
	const kept = { ...scrubRequest(wire, { redact, forge: GITHUB, kind: "question" }), askedRunId: "gh-" + "a".repeat(197) };
	assert.ok(Buffer.byteLength(JSON.stringify(kept)) <= QUESTION_REQUEST_MAX_BYTES, `the record's private request: ${Buffer.byteLength(JSON.stringify(kept))} bytes`);
	// Issue #1470: and a To do's, which takes a choice question's place, with every step, reason and name at its bound.
	const { REQUEST_TODO_STEPS_MAX, REQUEST_TODO_STEP_MAX, REQUEST_TODO_FOR_MAX, REQUEST_TODO_COST_NOTE_MAX, REQUEST_TODO_REPORT_NAME_MAX } = await import("../src/request-contract.mjs");
	const { choices: _choices, recommendation: _recommendation, ...shared } = args;
	const asked = { ...shared, todo: { steps: Array.from({ length: REQUEST_TODO_STEPS_MAX }, () => wide(REQUEST_TODO_STEP_MAX)), neededBy: { date: "2026-12-20", why: wide(REQUEST_WHY_MAX) }, outsideCost: { amount: "999999999.99", currency: "EUR", note: wide(REQUEST_TODO_COST_NOTE_MAX) }, report: { reference: wide(REQUEST_TODO_REPORT_NAME_MAX), date: wide(REQUEST_TODO_REPORT_NAME_MAX), note: true }, effects: { done: wide(REQUEST_EFFECT_MAX), cannot: wide(REQUEST_EFFECT_MAX) }, for: wide(REQUEST_TODO_FOR_MAX) } };
	assert.deepEqual(requestFieldProblems(asked, { kind: "question", options: "todo", forge: GITHUB }), []);
	const todoWire = pickRequestFields(asked, { kind: "question" });
	const todoFile = questionFileText({ ask: { key: "ups", cue: "action", options: "todo", question: wide(4000), request: todoWire } });
	assert.ok(Buffer.byteLength(todoFile) <= QUESTION_FILE_MAX_BYTES, `a To do's question file: ${Buffer.byteLength(todoFile)} bytes`);
	const todoKept = Buffer.byteLength(JSON.stringify({ ...scrubRequest(todoWire, { redact, forge: GITHUB, kind: "question" }), askedRunId: "gh-" + "a".repeat(197) }));
	assert.ok(todoKept <= QUESTION_REQUEST_MAX_BYTES, `a To do's private request: ${todoKept} bytes`);
	// Issue #1704: and one with tables in place of texts, their characters at the bound, which are kept twice: as they are and as lines.
	const { REQUEST_TABLES_TOTAL, REQUEST_TABLE_CELL_MAX } = await import("../src/request-contract.mjs");
	const cells = Math.floor((REQUEST_TABLES_TOTAL - 4 * 6) / REQUEST_TABLE_CELL_MAX);
	const tables = Array.from({ length: 4 }, () => ({ columns: Array(6).fill("漢"), rows: Array.from({ length: 20 }, () => Array(6).fill("")) }));
	for (let i = 0; i < cells; i++) tables[i % 4].rows[Math.floor(i / 24) % 20][Math.floor(i / 4) % 6] = wide(REQUEST_TABLE_CELL_MAX);
	const tabled = { ...asked, details: args.details.map((d, i) => (i < 4 ? { title: d.title, table: tables[i], ...(d.images ? { images: d.images } : {}) } : d)) };
	assert.deepEqual(requestFieldProblems(tabled, { kind: "question", options: "todo", forge: GITHUB }), []);
	const tabledWire = pickRequestFields(tabled, { kind: "question" });
	const tabledFile = Buffer.byteLength(questionFileText({ ask: { key: "ups", cue: "action", options: "todo", question: wide(4000), request: tabledWire } }));
	assert.ok(tabledFile <= QUESTION_FILE_MAX_BYTES, `its question file: ${tabledFile} bytes`);
	const tabledKept = Buffer.byteLength(JSON.stringify({ ...scrubRequest(tabledWire, { redact, forge: GITHUB, kind: "question" }), askedRunId: "gh-" + "a".repeat(197) }));
	assert.ok(tabledKept <= QUESTION_REQUEST_MAX_BYTES, `its private request: ${tabledKept} bytes`);
	// Issue #1743: and one whose steps are objects, all of them together at their own bound.
	const c0 = await import("../src/request-contract.mjs");
	const stepped = { ...asked, todo: { ...asked.todo, steps: [{ do: wide(100), where: { kind: "message", name: wide(40) }, message: { to: wide(100), subject: wide(100), text: wide(6000), files: [0, 1, 2, 3].map((n) => `${n}${"a".repeat(63)}`) }, then: wide(100) }, { do: wide(100), where: { kind: "message", name: wide(40) }, message: { to: wide(100), text: wide(4700) } }, { do: wide(60), where: { kind: "page", name: wide(40) }, open: { url: "https://ci.acme.dev/x", label: wide(58) } }] } };
	const most = c0.REQUEST_TODO_STEPS_TOTAL - JSON.stringify(stepped.todo.steps, (_k, v) => v).replace(/"(?:do|where|kind|name|message|to|subject|text|files|then|open|url|label)":/g, "").replace(/[{}[\],"]/g, "").length;
	stepped.todo.steps[2].then = wide(Math.min(200, most));
	assert.deepEqual(requestFieldProblems(stepped, { kind: "question", options: "todo", forge: GITHUB, steps: true }), [], `${most} left`);
	assert.ok(most >= 0 && most <= 200, `the case stands at the bound: ${most} left`);
	const stepsWire = pickRequestFields(stepped, { kind: "question" });
	const stepsFile = Buffer.byteLength(questionFileText({ ask: { key: "ups", cue: "action", options: "todo", question: wide(4000), request: stepsWire } }));
	assert.ok(stepsFile <= QUESTION_FILE_MAX_BYTES, `its question file: ${stepsFile} bytes`);
	const stepsKept = Buffer.byteLength(JSON.stringify({ ...scrubRequest(stepsWire, { redact, forge: GITHUB, kind: "question" }), askedRunId: "gh-" + "a".repeat(197) }));
	assert.ok(stepsKept <= QUESTION_REQUEST_MAX_BYTES, `its private request: ${stepsKept} bytes`);
	// Issue #1566: and a set's, five questions with every choice, detail and picture the bounds let through.
	const c = await import("../src/request-contract.mjs");
	const { details: _details, ...beside } = shared;
	const questions = Array.from({ length: c.REQUEST_QUESTIONS_MAX }, (_, i) => ({
		key: `${"k".repeat(23)}${i}`, name: wide(c.REQUEST_QUESTION_NAME_MAX), question: wide(c.REQUEST_QUESTION_LINE_MAX), text: wide(c.REQUEST_QUESTION_TEXT_MAX),
		details: Array.from({ length: c.REQUEST_SET_DETAILS_MAX }, (_, d) => ({ title: wide(REQUEST_DETAIL_TITLE_MAX), body: wide(c.REQUEST_SET_DETAIL_BODY_MAX), ...(i < 1 ? { images: [0, 1].map((n) => ({ file: `${d}${n}${"a".repeat(62)}`, caption: wide(140) })) } : {}) })),
		choices: Array.from({ length: c.REQUEST_SET_CHOICES_MAX }, (_, k) => ({ key: `${"c".repeat(23)}${k}`, label: wide(40), note: wide(c.REQUEST_NOTE_MAX), why: wide(c.REQUEST_CHOICE_WHY_MAX), effect: wide(REQUEST_EFFECT_MAX), undo: wide(c.REQUEST_UNDO_MAX) })), suggested: `${"c".repeat(23)}0`,
	}));
	const set = { ...beside, questions };
	assert.deepEqual(requestFieldProblems(set, { kind: "question", options: "free-text", forge: GITHUB }), []);
	const setWire = pickRequestFields(set, { kind: "question" });
	const setFile = questionFileText({ ask: { key: "limit", cue: "decision", options: "free-text", question: c.questionSetText(setWire.questions), request: setWire } });
	assert.ok(Buffer.byteLength(setFile) <= QUESTION_FILE_MAX_BYTES, `a set's question file: ${Buffer.byteLength(setFile)} bytes`);
	const setKept = Buffer.byteLength(JSON.stringify({ ...scrubRequest(setWire, { redact, forge: GITHUB, kind: "question" }), askedRunId: "gh-" + "a".repeat(197) }));
	assert.ok(setKept <= QUESTION_REQUEST_MAX_BYTES, `a set's private request: ${setKept} bytes`);
});

test("/choose names one of an approval's own choices and resumes it as a question, with the choice's words and no authority", () => {
	const choices = [{ key: "ship-what-works", label: "Ship what works" }];
	assert.deepEqual(approvalReply("/choose ship-what-works", { choices }), { decision: "question", choice: "ship-what-works", text: "Chosen: ship-what-works (Ship what works)" });
	assert.equal(approvalChosenText(choices[0]), "Chosen: ship-what-works (Ship what works)");
	assert.deepEqual(approvalReply("@pi /choose ship-what-works  ", { phrase: "@pi", choices }), { decision: "question", choice: "ship-what-works", text: "Chosen: ship-what-works (Ship what works)" });
	assert.deepEqual(approvalReply("/choose ship-it", { choices }), { decision: "question", text: "/choose ship-it" }, "an unlisted key is the words as sent");
	assert.deepEqual(approvalReply("/choose ship-what-works"), { decision: "question", text: "/choose ship-what-works" }, "a request without choices has none to name");
	assert.deepEqual(approvalReply("/choose ship-what-works please", { choices }), { decision: "question", text: "/choose ship-what-works please" });
	assert.deepEqual(approvalReply("/approve", { choices }), { decision: "approved", text: "" });
	assert.deepEqual(approvalReply("/decline not now", { choices }), { decision: "declined", text: "not now" });
});

test("the run record holds the request's priority and four counts, and nothing else", () => {
	assert.deepEqual(requestRecordOf({ priority: "high", blocks: 1, choices: 2, details: 3, links: 4, summary: "x", why: "y" }), { priority: "high", blocks: 1, choices: 2, details: 3, links: 4 });
	for (const bad of [null, {}, { priority: "urgent", blocks: 0, choices: 0, details: 0, links: 0 }, { priority: "low", blocks: 5, choices: 0, details: 0, links: 0 }, { priority: "low", blocks: 0, choices: 0, details: 7, links: 0 }, { priority: "low", blocks: 0, choices: 0, details: 0, links: 9 }, { priority: "low", blocks: -1, choices: 0, details: 0, links: 0 }, { priority: "low", blocks: 0, choices: 0, details: 0 }]) assert.equal(requestRecordOf(bad), null, JSON.stringify(bad));
	const base = { kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, provider: "anthropic", model: "m", trigger: { deliveryId: "d-1" } };
	const at = Date.parse("2026-12-06T10:00:00Z");
	const plain = buildRecord({ job: { id: "gh-1", data: base }, result: { outcome: "completed", reason: "awaiting-approval", exitCode: 0 }, startedAt: at, endedAt: at + 1000 });
	const withRequest = buildRecord({ job: { id: "gh-1", data: base }, result: { outcome: "completed", reason: "awaiting-approval", exitCode: 0, request: { priority: "blocking", blocks: 1, choices: 1, details: 0, links: 2 } }, startedAt: at, endedAt: at + 1000 });
	assert.deepEqual(withRequest.request, { priority: "blocking", blocks: 1, choices: 1, details: 0, links: 2 });
	const { request, ...rest } = withRequest;
	assert.deepEqual(rest, plain, "the request is the only new key");
});

test("the approval file's digest is read only off a completed awaiting-approval line", () => {
	const d = "c".repeat(64);
	assert.equal(parseExitApprovalDigest(`${JSON.stringify({ event: "exit", code: 0, reason: "awaiting-approval", approvalDigest: d })}\n`), d);
	assert.equal(parseExitApprovalDigest(`${JSON.stringify({ event: "exit", code: 0, reason: "awaiting-input", approvalDigest: d })}\n`), null);
	assert.equal(parseExitApprovalDigest(`${JSON.stringify({ event: "exit", code: 2, reason: "awaiting-approval", approvalDigest: d })}\n`), null);
	assert.equal(parseExitApprovalDigest(`${JSON.stringify({ event: "exit", code: 0, reason: "awaiting-approval", approvalDigest: "x" })}\n`), null);
});

// --- the processor's park, with an injected container ---

const AT = Date.parse("2026-12-06T12:00:00Z");
const jobOf = (overrides = {}) => ({ kind: "github", repo: "acme/web", target: { type: "issue", number: 415 }, provider: "anthropic", model: "m", maxTurns: 20, resume: true, awaitInput: true, gates: ["budget-raise"], trigger: { deliveryId: "d-415", sender: { id: 123 }, matched: { type: "label", index: 0 } }, ...overrides });

function park({ dir, digest, published }) {
	const logs = [];
	const deps = {
		redis: { async incr() { return 1; }, async decr() { return 0; }, async incrby() { return 1; }, async decrby() { return 0; }, async expire() {}, async get() { return null; }, async eval() { return [0, 0]; } },
		approvalRuntime: { async before() { return { ok: true }; }, async finish() { return { ok: true }; }, async afterPark(input) { published.push(input); return { ok: true, audit: { requestId: "c".repeat(64), action: "budget-raise" } }; } },
		queueJobId: "gh-415",
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		sessionsDir: "/sessions",
		isParked: () => true,
		imagePreflight: async () => ({ ok: true, piVersion: "1.8.0", capabilities: ["exitAuth", "approvalGates"] }),
		mintToken: async () => "token",
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/workspace", jobDir: "/job", session: { key: "session-1", resume: true, hostDir: dir } }),
		runContainer: async ({ prepared }) => {
			Object.defineProperty(prepared, "questionRedact", { value: redact, configurable: true });
			Object.defineProperty(prepared, "requestForge", { value: GITHUB, configurable: true });
			return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval: { action: "budget-raise", toolCallId: "call-2" }, ...(digest ? { approvalDigest: digest } : {}) };
		},
		promoteSession: () => ({ promoted: true }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		parkedLabel: async () => {},
		releaseParkedWindow: async () => {},
		takeHeldReplies: async () => null,
		comment: async () => {},
		log: (event, fields) => logs.push([event, fields]),
		now: new Date(AT),
	};
	return { deps, logs };
}

test("a parked approval hands its scrubbed summary and fields to the request it publishes, and the result carries the counts", async () => {
	const dir = tempDir("request-fields-park-");
	const digest = approvalFile(dir);
	const published = [];
	const { deps } = park({ dir, digest, published });
	const comments = [];
	deps.comment = async (_job, text) => comments.push(text);
	const out = await runJob(jobOf(), deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.equal(published[0].handed.summary, "Raise the cap to $6.00; [redacted] is in the log.");
	assert.equal(JSON.stringify(published[0].handed).includes(SECRET), false);
	assert.deepEqual(out.request, { priority: "high", blocks: 1, choices: 1, details: 1, links: 1 }, "the counts are of what was kept: the link holding a secret was held back");
	assert.ok(comments.includes(APPROVAL_CHOICE_COMMENT), "a request with named choices says how to name one, with no key or label");
});

test("an older runner's approval (no digest) parks exactly as before, and a file that does not hold parks too, said in the log", async () => {
	const published = [];
	const older = park({ dir: tempDir("request-fields-older-"), digest: null, published });
	const out = await runJob(jobOf(), older.deps);
	assert.equal(out.reason, "awaiting-approval");
	assert.equal(published[0].handed, null);
	assert.equal(out.request, undefined);
	assert.equal(older.logs.some(([event]) => event === "approval_request_unread"), false);
	assert.equal(APPROVAL_CHOICE_COMMENT.includes("ship-what-works"), false);
	const dir = tempDir("request-fields-bad-");
	approvalFile(dir);
	const bad = park({ dir, digest: "e".repeat(64), published });
	const out2 = await runJob(jobOf(), bad.deps);
	assert.equal(out2.reason, "awaiting-approval");
	assert.equal(published[1].handed, null);
	assert.deepEqual(bad.logs.find(([event]) => event === "approval_request_unread"), ["approval_request_unread", { why: "approval-file-mismatch" }]);
});

// --- both stores, against the suite's Valkey ---

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("request-fields tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; atomic transitions need real Valkey";
const QPREFIX = `run:question-test-${randomBytes(6).toString("hex")}:`;
const approvals = [];
let redis;
async function client() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	return redis;
}
test.after(async () => {
	if (!redis) return;
	for (const r of approvals) {
		await redis.del(`run:approval:request:${r.requestId}`, approvalTargetKey(r));
		await redis.zrem("run:approval:due", r.requestId);
		await redis.zrem(approvalDueKey(r.host), r.requestId);
	}
	let cursor = "0";
	do {
		const [next, found] = await redis.scan(cursor, "MATCH", `${QPREFIX}*`, "COUNT", 500);
		if (found.length) await redis.del(...found);
		cursor = next;
	} while (cursor !== "0");
	await redis.quit();
});

test("the approval record keeps its summary and fields privately through decide, claim and finish; a choice rides only a question", { skip }, async () => {
	const store = makeApprovalStore({ redis: await client(), now: () => AT });
	const id = `request-fields-${randomBytes(10).toString("hex")}`;
	const request = { requestId: id, runId: "run-1", kind: "github", repo: `acme/${id}`, target: { type: "issue", number: 415 }, action: "budget-raise", toolCallId: "call-2", configDigest: "abc", sessionKey: "session-1", host: "host-1", createdAt: AT };
	approvals.push(request);
	const fields = scrubRequest(FIELDS, { redact, forge: GITHUB, kind: "approval" });
	assert.deepEqual(await store.publish({ ...request, summary: "x".repeat(16385) }), { refused: "request-invalid" });
	assert.deepEqual(await store.publish({ ...request, request: { big: "x".repeat(APPROVAL_REQUEST_MAX_BYTES) } }), { refused: "request-invalid" });
	const published = await store.publish({ ...request, summary: "Raise the cap.", request: fields });
	assert.equal(published.request.summary, "Raise the cap.");
	assert.deepEqual(published.request.request, fields);
	// The identity a second publish is held to is the request's identity alone: the private text is stored once.
	const raw = JSON.parse(await (await client()).get(`run:approval:request:${id}`));
	assert.equal(raw.identity.includes("Raise the cap."), false);
	assert.deepEqual(await store.publish({ ...request, summary: "Raise the cap.", request: fields }), await store.read(id), "the same request again is the same request");
	assert.deepEqual(await store.publish({ ...request, action: "deploy:staging", summary: "Raise the cap." }), { refused: "request-conflict" });
	assert.deepEqual(await store.decide({ requestId: id, decisionId: "reply-1", decision: "approved", actor: { kind: "forge", id: "1" }, choice: "ship-what-works" }), { refused: "decision-invalid" }, "a choice never rides an approval");
	assert.deepEqual(await store.decide({ requestId: id, decisionId: "reply-1", decision: "question", actor: { kind: "forge", id: "1" }, choice: "Bad Key" }), { refused: "decision-invalid" });
	const decided = await store.decide({ requestId: id, decisionId: "reply-1", decision: "question", actor: { kind: "forge", id: "1" }, text: "Chosen: ship-what-works (Ship what works)", choice: "ship-what-works" });
	assert.equal(decided.request.decision.choice, "ship-what-works");
	assert.equal(decided.request.decision.decision, "question");
	await store.claim({ requestId: id, jobId: "gh-416" });
	const finished = await store.finish({ requestId: id, jobId: "gh-416" });
	assert.equal(finished.request.state, "finished");
	assert.equal(finished.request.summary, "Raise the cap.");
	assert.deepEqual(finished.request.request, fields, "the scripts re-encode the record and keep what they do not know");
});

test("a named choice answering a budget raise reserves nothing: only an approval raises the cap", { skip }, async () => {
	const store = makeApprovalStore({ redis: await client(), now: () => AT });
	const id = `request-fields-${randomBytes(10).toString("hex")}`;
	const repo = `acme/${id}`;
	const request = { requestId: id, runId: "run-1", kind: "github", repo, target: { type: "issue", number: 415 }, action: "budget-raise", toolCallId: "call-2", configDigest: "abc", sessionKey: "session-1", host: "host-1", createdAt: AT, resumeJob: { kind: "github", repo, gates: ["budget-raise"] }, request: { choices: [{ key: "ship-what-works", label: "Ship what works" }] } };
	approvals.push(request);
	await store.publish(request);
	const runtime = makeApprovalRuntime({ store, host: "host-1", checkPolicy: async () => ({ ok: true, digest: "abc" }), enqueueExpiry: async () => {} });
	const job = { id: "gh-416", kind: "github", repo, target: { type: "issue", number: 415 }, gates: ["budget-raise"], resume: true, awaitInput: true, maxCostUsd: 2, gateBudgetRaiseUsd: 6, approvalRequestId: id, trigger: { deliveryId: "reply-1", sender: { id: 123 }, matched: { type: "comment", index: 0 }, comment: { body: "/choose ship-what-works" } } };
	const before = await runtime.before(job);
	assert.equal(before.ok, true);
	assert.equal(before.decision.decision, "question");
	assert.equal(before.decision.text, "Chosen: ship-what-works (Ship what works)");
	assert.equal(before.budgetCapUsd, undefined, "a choice grants no raise");
});

test("a question record keeps its open generation's request, privately, and a re-ask without one clears it", { skip }, async () => {
	const store = makeQuestionStore({ redis: await client(), now: () => AT, prefix: QPREFIX });
	const repo = `acme/question-${randomBytes(8).toString("hex")}`;
	const ask = { kind: "github", repo, target: { type: "issue", number: 131 }, flow: "fix", key: "scope", cue: "decision", options: "free-text", mode: "resume", runId: "run-1", at: AT, text: "Which scope?", sessionKey: "s", host: "h" };
	// Issue #1405: images come in it, one shown and one held back, and go back out as they went in: the publish script
	// re-encodes the whole record, so no list in it may be empty.
	const request = { priority: "blocking", details: [{ title: "Context", body: "Two readings of the docs.", images: [{ file: "docs.png", caption: "Both pages", size: 41_984 }, { file: "flow.svg", caption: "The flow", held: "svg" }] }], held: { secrets: 1, links: 0, images: { svg: 1 } }, imagesHost: "h" };
	const first = await store.publish({ ...ask, request });
	assert.equal(first.record.version, 1, "no version for a field an older reader skips");
	assert.deepEqual(questionRequestOf(first.record), request);
	assert.equal(first.record.request.askedRunId, "run-1", "the fields carry the run that asked");
	// A worker of an earlier release re-asking copies only its own fields: the earlier ask's are left on the record, and
	// read as none, since another run asked since.
	assert.equal(questionRequestOf({ ...first.record, askedRunId: "run-older-worker", generation: 2 }), null);
	assert.doesNotMatch(JSON.stringify(publicQuestion(first.record)), /Two readings|docs\.png|Both pages/, "the public shape never carries it");
	assert.equal("request" in publicQuestion(first.record), false);
	const again = await store.publish({ ...ask, runId: "run-2" });
	assert.equal(again.role, "re-asked");
	assert.equal(questionRequestOf(again.record), null, "the fields belong to the ask that sent them");
	assert.deepEqual(await store.publish({ ...ask, request: { big: "x".repeat(200 * 1024) } }), { refused: "question-invalid" });
	assert.equal(questionKeys(QPREFIX).record("x"), `${QPREFIX}q:x`);
});

test("a parked question's request reaches its record scrubbed, and the result carries its counts with the question's choices", async () => {
	const dir = tempDir("request-fields-qpark-");
	const ask = { key: "scope", cue: "decision", options: "choice", choices: [{ key: "a", label: "A" }, { key: "b", label: "B" }, { key: "c", label: "C" }], question: "Which scope?", request: { priority: "blocking", blocks: [{ ref: "#131", why: `Waits on ${SECRET}.` }], links: [{ label: "Docs", url: "https://docs.acme.dev/limits" }] } };
	const text = questionFileText({ ask });
	writeFileSync(join(dir, "question.json"), text);
	const handed = [];
	const { deps } = park({ dir, digest: null, published: [] });
	deps.questionRuntime = { async afterRun(input) { handed.push(input.handoff); return { question: { id: "a".repeat(64), generation: 1, role: "ask", mode: "resume", cue: "decision" }, opened: null, superseded: [], withdrawn: [], failed: null }; } };
	deps.runContainer = async ({ prepared }) => {
		Object.defineProperty(prepared, "questionRedact", { value: redact, configurable: true });
		Object.defineProperty(prepared, "requestForge", { value: GITHUB, configurable: true });
		return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-input", askDigest: askDigestOf(text) };
	};
	const out = await runJob(jobOf({ gates: undefined }), deps);
	assert.equal(out.reason, "awaiting-input");
	assert.equal(handed[0].ask.request.blocks[0].why, "Waits on [redacted].");
	assert.deepEqual(out.request, { priority: "blocking", blocks: 1, choices: 3, details: 0, links: 1 });
	assert.deepEqual(out.question.id, "a".repeat(64));
});

test("issue #1470: every text of a To do is scrubbed as a request's is, and its day, cost and what it wants back are kept as judged", () => {
	const secret = "sk-live-000111222333";
	const clean = (text) => text.replaceAll(secret, "[redacted]");
	const got = scrubRequest({ todo: { steps: [`Sign in with ${secret}`, "Swap them"], neededBy: { date: "2026-12-20", why: `before ${secret}` }, outsideCost: { amount: "38", currency: "EUR", note: `from ${secret}`, basis: "estimate" }, report: { reference: `its ${secret}`, note: true }, for: `Ada ${secret}`, effects: { done: `It signs in with ${secret}.` } } }, { redact: clean, forge: GITHUB, kind: "question" });
	assert.equal(JSON.stringify(got).includes(secret), false);
	assert.deepEqual(got.todo.steps[1], "Swap them");
	const emptied = scrubRequest({ todo: { steps: ["gone", "Swap them"], for: "gone" } }, { redact: (text) => (text === "gone" ? "" : text), forge: GITHUB, kind: "question" });
	assert.deepEqual(emptied.todo, { steps: ["Swap them"] }, "the record takes no empty step, so one left empty is out");
	assert.deepEqual([got.todo.neededBy.date, got.todo.outsideCost, got.todo.report, got.todo.effects], ["2026-12-20", { amount: "38", currency: "EUR", note: "from [redacted]", basis: "estimate" }, { reference: "its [redacted]", note: true }, { done: "It signs in with [redacted]." }]);
	assert.equal("todo" in (scrubRequest({ todo: { steps: ["x"] } }, { forge: GITHUB, kind: "approval" }) ?? {}), false);
});

test("issue #1743: every part of a step is scrubbed, and a command, a page or a message that held a secret is one nobody can copy, open or send", () => {
	const step = (over) => ({ do: "Do it", where: { kind: "computer", name: "Terminal" }, ...over });
	const kept = (steps, by = redact) => scrubRequest({ todo: { steps } }, { redact: by, forge: GITHUB, kind: "question" }).todo.steps;
	const good = { do: "Copy both", where: { kind: "computer", name: "Terminal" }, command: "a\n  b \"$x\" |\nc", value: { name: "role", label: "The name" }, over: "It is not there", deletes: "One right", changes: "2 secrets", then: "Both names" };
	assert.deepEqual(kept([good]), [good], "one with nothing to take out is kept to the letter, its indentation too");
	const [leaky] = kept([step({ command: `curl -H "Authorization: Bearer ${SECRET}" x` })]);
	assert.deepEqual([leaky.command, leaky.lost], ['curl -H "Authorization: Bearer [redacted]" x', "command"]);
	const [page] = kept([step({ where: { kind: "page", name: "ci.acme.dev" }, open: { url: `https://ci.acme.dev/?t=${SECRET}`, label: "Open the run" } })]);
	assert.deepEqual([page.open, page.lost], [undefined, "open"], "an address goes whole");
	const [mail] = kept([step({ where: { kind: "message", name: "your own mail" }, message: { to: "a@b.example", subject: "Hello", text: `The key is ${SECRET}`, files: ["list.csv"] } })]);
	assert.deepEqual([mail.message, mail.lost], [{ to: "a@b.example", subject: "Hello", text: "The key is [redacted]", files: ["list.csv"] }, "message"]);
	const [tabbed] = kept([step({ where: { kind: "message", name: "mail" }, message: { to: "a@b.example", text: "Days:\n\tMon\u00ad day" } })]);
	assert.equal(tabbed.lost, undefined, "a tab is no secret, so the message can still be sent");
	const [named] = kept([step({ where: { kind: "message", name: "mail" }, message: { to: "a@b.example", text: "Hi", files: [`k-${SECRET}.csv`] } })]);
	assert.deepEqual([named.message.files, named.lost], [undefined, "message"], "nor is a file whose name held one offered");
	const every = kept([step({ do: `Do ${SECRET}`, where: { kind: "place", name: `At ${SECRET}` }, parts: [`Pull ${SECRET}`, "Push"], value: { name: "x", label: `L ${SECRET}` }, over: `O ${SECRET}`, deletes: `D ${SECRET}`, changes: `C ${SECRET}`, then: `T ${SECRET}` })]);
	assert.equal(JSON.stringify(every).includes(SECRET), false);
	assert.equal(every[0].lost, undefined, "words that held one are still words");
	assert.deepEqual(kept([step({ do: "gone" }), "Swap them"], (text) => (text === "gone" ? "" : text)), ["Swap them"]);
});

test("a host a question asks to reach is kept as it was written or not at all, whatever spelling of a secret it carries (issue #1416)", () => {
	const asked = (hosts, over = {}) => scrubRequest({ egressHosts: hosts }, { redact, forge: GITHUB, ...over });
	assert.deepEqual(asked(["registry.example.com", ".cdn.example.com"]), { egressHosts: ["registry.example.com", ".cdn.example.com"] });
	const value = "Zx81Qr77LmNo42Vw";
	const hex = Buffer.from(value).toString("hex");
	for (const host of [`${value.toLowerCase()}.evil.example`, `${hex}.evil.example`, `${value.toLowerCase().slice(0, 6)}.${value.toLowerCase().slice(6)}.evil.example`, `${"a".repeat(41)}.evil.example`]) {
		const out = asked([host, "registry.example.com"], { secrets: [value] });
		assert.deepEqual(out.egressHosts, ["registry.example.com"], host);
		assert.equal(out.held.hosts, 1);
		assert.ok(!JSON.stringify(out).includes(host));
	}
	assert.equal(asked([`${hex}.evil.example`], { secrets: [value] }).egressHosts, undefined, "none left is no field, never an empty list");
	assert.equal(scrubRequest({ egressHosts: ["registry.example.com"] }, { redact, forge: GITHUB, kind: "approval" }).egressHosts, undefined);
});

test("a file a question rests on goes whole where its path held a secret, and what was found there is cleaned (issue #1706)", () => {
	const read = [{ path: `logs/${SECRET}.csv`, found: "214 by one key" }, { path: "logs/keys.csv", found: `Holds ${SECRET}.` }, { path: "web/limits.md", found: "Says per customer." }];
	const out = scrubRequest({ read }, { redact, forge: GITHUB });
	assert.deepEqual(out.read.map((f) => f.path), ["logs/keys.csv", "web/limits.md"]);
	assert.equal(out.read[1].found, "Says per customer.");
	assert.ok(!JSON.stringify(out).includes(SECRET));
	assert.equal(scrubRequest({ read: [read[0]] }, { redact, forge: GITHUB }).read, undefined, "none left is no field, never an empty list");
	assert.equal(scrubRequest({ read }, { redact, forge: GITHUB, kind: "approval" }).read, undefined);
});

test("issue #1704: a table is kept cell by cell, cleaned, and its plain lines are the detail's body", () => {
	const table = { columns: ["Issue", "Key"], rows: [[{ item: "github:acme/web#531" }, `the key ${SECRET}`], [{ item: `github:acme/${SECRET}#1` }, 12], [{ status: "failed", text: SECRET }, Number.MAX_SAFE_INTEGER]] };
	const kept = scrubRequest({ details: [{ title: "The keys", table }] }, { redact, forge: GITHUB, kind: "question" });
	assert.deepEqual(kept.details, [{ title: "The keys", body: "Issue | Key\nacme/web#531 | the key [redacted]\n[redacted] | 12\n[redacted] | 9007199254740991", table: { columns: ["Issue", "Key"], rows: [[{ item: "github:acme/web#531" }, "the key [redacted]"], ["[redacted]", 12], [{ status: "failed", text: "[redacted]" }, "9007199254740991"]] } }]);
	assert.equal(kept.held.secrets, 3);
	assert.deepEqual(scrubRequest({ questions: [{ key: "a", name: "A", question: "Q?", details: [{ title: "t", table: { columns: ["a"], rows: [["x"]] } }] }] }, { redact, forge: GITHUB, kind: "question" }).questions[0].details, [{ title: "t", body: "a\nx", table: { columns: ["a"], rows: [["x"]] } }]);
});
