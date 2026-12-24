/**
 * A council's votes as its container left them (issue #1240, `INT-COUNCIL-JOB`): `/outbox/council.json`, read only where its
 * bytes are the ones the signed exit line named, and only in the one shape the runner writes. Anything else is no votes, and
 * the count then says the council failed: a file that is nearly right is not read as nearly right.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { ANSWER_CLASSIFICATIONS } from "./answerer.mjs";
import { COUNCIL_ACTS, COUNCIL_CLASSED, COUNCIL_PERSON, COUNCIL_REFERS_MAX, COUNCIL_SURE } from "./council-count.mjs";

/** The votes of ten calls with their reasons, each on five questions at most (issue #1566), every character at its longest. */
export const COUNCIL_OUTPUT_MAX_BYTES = 192 * 1024;
/** Why the runner says the votes ended early (image/runner/src/council.mjs); null is every vote in. */
export const COUNCIL_OUTPUT_STOPS = Object.freeze(["flagged", "unanswered", "time", "cost", "lost"]);
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => plain(v) && Object.keys(v).sort().join() === [...keys].sort().join();
const whole = (v) => v === null || (Number.isSafeInteger(v) && v >= 0);

function bytesOf(path, fs) {
	let fd;
	try {
		const before = fs.lstatSync(path);
		if (!before.isFile() || before.isSymbolicLink() || before.size > COUNCIL_OUTPUT_MAX_BYTES) return null;
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | (nodeFs.constants.O_NOFOLLOW ?? 0));
		const at = fs.fstatSync(fd);
		if (!at.isFile() || at.ino !== before.ino || at.dev !== before.dev || at.size > COUNCIL_OUTPUT_MAX_BYTES) return null;
		const buffer = Buffer.alloc(at.size + 1);
		const n = fs.readSync(fd, buffer, 0, buffer.length, 0);
		return n > at.size ? null : buffer.subarray(0, n);
	} catch {
		return null;
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
	}
}

/** The classes by text (`COUNCIL_CLASSED`), or undefined for anything that is not one for each of them (null is none). */
function classesOf(classed) {
	if (classed === null) return null;
	if (!only(classed, COUNCIL_CLASSED)) return undefined;
	const all = COUNCIL_CLASSED.map((text) => [text, classOf(classed[text])]);
	return all.some(([, c]) => c === undefined) ? undefined : Object.fromEntries(all);
}
/** One answer of the decision model, with a whole distribution behind it, or undefined for anything that is not one. */
function classOf(c) {
	if (!only(c, ["category", "confidence", "probabilities"]) || !ANSWER_CLASSIFICATIONS.includes(c.category) || !only(c.probabilities, ANSWER_CLASSIFICATIONS)) return undefined;
	const all = Object.values(c.probabilities);
	if (all.some((p) => typeof p !== "number" || !(p >= 0 && p <= 1)) || Math.abs(all.reduce((a, b) => a + b, 0) - 1) > 0.000001 || c.confidence !== c.probabilities[c.category] || all.some((p) => p > c.confidence)) return undefined;
	return { category: c.category, confidence: c.confidence, probabilities: { ...c.probabilities } };
}

/**
 * How many votes the runner has written so far, or null where nothing can be read. A number for whoever is looking while a
 * council votes: the file is still being written and nothing has signed it, so it decides nothing.
 */
export function votesSoFar({ dir, fs = nodeFs }) {
	const bytes = typeof dir === "string" ? bytesOf(join(dir, "council.json"), fs) : null;
	try {
		const votes = bytes === null ? null : JSON.parse(bytes.toString("utf8"))?.votes;
		return Array.isArray(votes) && votes.length <= 10 ? votes.length : null;
	} catch {
		return null;
	}
}

/**
 * What each member said the request is (`look`, issue #1241), in the one order it is asked, or undefined for anything that is not that. Only a
 * council that was asked may have any, and a vote stands only behind all of them: the runner asks every member before the first one votes.
 */
function looksOf(looks, { asked, members, votes }) {
	if (!Array.isArray(looks) || looks.length > members || (asked ? votes > 0 && looks.length !== members : looks.length > 0)) return undefined;
	const good = looks.every((l, i) => only(l, ["member", "act", "besides", "language", "refers", "found", "costMicros", "ms"]) && l.member === i && COUNCIL_ACTS.includes(l.act) && Array.isArray(l.besides) && l.besides.length < COUNCIL_ACTS.length && l.besides.every((act) => COUNCIL_ACTS.includes(act)) && typeof l.language === "string" && /^(?:[a-z]{2,3}|mixed)$/.test(l.language)
		&& Number.isSafeInteger(l.refers) && l.refers >= 0 && l.refers <= COUNCIL_REFERS_MAX && Number.isSafeInteger(l.found) && l.found >= 0 && l.found <= l.refers && whole(l.costMicros) && whole(l.ms));
	return good ? looks.map((l) => ({ ...l })) : undefined;
}

/** What one look or one vote says, without whose it is. */
const LOOK_KEYS = Object.freeze(["act", "besides", "language", "refers", "found"]);
const VOTE_KEYS = Object.freeze(["choice", "sure", "enough", "reason"]);
const pick = (v, keys) => Object.fromEntries(keys.map((key) => [key, v[key]]));
/** The rows of `list`, one for each of the asked questions in their order, each with exactly `keys` beside its question's key. */
const forEach = (list, asked, keys) => Array.isArray(list) && list.length === asked.length && list.every((row, i) => only(row, ["key", ...keys]) && row.key === asked[i].key);

/**
 * The same of a set (issue #1566), whose runner writes one row a call with an answer on every question it was asked about: `{ stop, earlier, votes, questions, reasons }`,
 * `questions` one row for each question of the record with what the count takes of it, and `votes` the calls, what each cost and whether it flagged the set. A flag is one
 * for the whole set, since a member reads all of it at once.
 */
function setOutput(out, record) {
	const { members, rounds } = record;
	const asked = record.questions.filter((q) => q.vote);
	if (!only(out, ["version", "stop", "classed", "looks", "earlier", "votes"]) || out.version !== 2 || !Array.isArray(out.classed) || out.classed.length !== asked.length || !Array.isArray(out.looks)) return null;
	const classes = out.classed.map(classesOf);
	if (classes.some((classed, i) => classed === undefined || (classed !== null && asked[i].asked !== true))) return null;
	const looks = [];
	for (const row of out.looks) {
		if (!only(row, ["member", "questions", "costMicros", "ms"]) || !forEach(row.questions, asked, LOOK_KEYS)) return null;
		looks.push(row);
	}
	const perQuestion = asked.map((_, i) => looksOf(looks.map((row) => ({ member: row.member, ...pick(row.questions[i], LOOK_KEYS), costMicros: row.costMicros, ms: row.ms })), { asked: record.look === true, members: members.length, votes: out.votes.length }));
	if (perQuestion.includes(undefined)) return null;
	const votes = asked.map(() => []);
	const reasons = [];
	for (const [i, v] of out.votes.entries()) {
		if (!only(v, ["member", "round", "flagged", "questions", "costMicros", "ms"]) || v.member !== i % members.length || v.round !== Math.floor(i / members.length) + 1 || typeof v.flagged !== "boolean" || !whole(v.costMicros) || !whole(v.ms) || !forEach(v.questions, asked, VOTE_KEYS)) return null;
		if (v.flagged && (i !== out.votes.length - 1 || !["flagged", "cost", "unanswered"].includes(out.stop))) return null;
		for (const [n, row] of v.questions.entries()) {
			if (!answered(row, asked[n].choices)) return null;
			votes[n].push({ member: v.member, round: v.round, ...pick(row, ["choice", "sure", "enough"]), flagged: v.flagged, costMicros: null, ms: null });
			reasons.push({ member: v.member, round: v.round, question: row.key, text: row.reason });
		}
	}
	const at = new Map(asked.map((q, i) => [q.key, { classed: classes[i], looks: perQuestion[i], votes: votes[i] }]));
	return {
		stop: out.stop, earlier: out.earlier, votes: out.votes.map((v) => ({ member: v.member, round: v.round, enough: v.questions.every((row) => row.enough), flagged: v.flagged, costMicros: v.costMicros, ms: v.ms })),
		questions: record.questions.map((q) => ({ ...q, ...(at.get(q.key) ?? {}) })), reasons,
	};
}
/** Whether `v` answers with one of `choices`, or leaves it to a person, as the runner's `readVote` writes one. */
const answered = (v, choices) => (choices.includes(v.choice) || v.choice === COUNCIL_PERSON) && COUNCIL_SURE.includes(v.sure) && typeof v.enough === "boolean" && typeof v.reason === "string" && Array.from(v.reason).length <= 600;

/** `{ stop, classed, looks, earlier, votes, reasons }` for `record`'s council, or null where nothing can be trusted; of a set `setOutput`'s. */
export function readCouncilOutput({ dir, digest, record, fs = nodeFs }) {
	if (typeof dir !== "string" || !/^[a-f0-9]{64}$/.test(digest ?? "")) return null;
	const bytes = bytesOf(join(dir, "council.json"), fs);
	if (bytes === null || createHash("sha256").update(bytes).digest("hex") !== digest) return null;
	let out;
	let text;
	try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); out = JSON.parse(text); } catch { return null; }
	// As the runner writes it, to the byte: a repeated key, or a number written another way, is not its hand.
	if (JSON.stringify(out) !== text) return null;
	if (!plain(out) || !Number.isSafeInteger(out.earlier) || out.earlier < 0 || (out.stop !== null && !COUNCIL_OUTPUT_STOPS.includes(out.stop)) || !Array.isArray(out.votes)) return null;
	const { members, rounds, request } = record;
	const all = members.length * rounds;
	if (out.votes.length > all || (out.stop === null && out.votes.length !== all)) return null;
	if (Array.isArray(record.questions)) return setOutput(out, record);
	if (!only(out, ["version", "stop", "classed", "looks", "earlier", "votes"]) || out.version !== 1) return null;
	for (const [i, v] of out.votes.entries()) {
		// In the one order the runner asks, so no member votes twice in a round and none is skipped.
		if (!only(v, ["member", "round", "choice", "sure", "enough", "flagged", "reason", "costMicros", "ms"]) || v.member !== i % members.length || v.round !== Math.floor(i / members.length) + 1) return null;
		if (!answered(v, request.choices) || typeof v.flagged !== "boolean" || !whole(v.costMicros) || !whole(v.ms)) return null;
		if (v.flagged && (i !== out.votes.length - 1 || !["flagged", "cost", "unanswered"].includes(out.stop))) return null;
	}
	const classed = classesOf(out.classed);
	// A class nobody asked for is not this job's: its input named no decision model and no text.
	if (classed === undefined || (classed !== null && record.asked !== true)) return null;
	const looks = looksOf(out.looks, { asked: record.look === true, members: members.length, votes: out.votes.length });
	if (looks === undefined) return null;
	return {
		stop: out.stop, classed, looks, earlier: out.earlier,
		votes: out.votes.map(({ reason: _reason, ...vote }) => vote),
		reasons: out.votes.map((v) => ({ member: v.member, round: v.round, text: v.reason })),
	};
}
