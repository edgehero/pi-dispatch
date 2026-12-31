import * as nodeFs from "node:fs";
import { join } from "node:path";
import { registerExact } from "./exact-arguments.mjs";
import { LAYOUT } from "./layout.mjs";
import { configError } from "./outcome.mjs";
/**
 * Issue #834: the tool a merge review records its verdict with (`REQ-DELEGATED-MERGE`, the review).
 *
 * A merge review is a job the worker's merge gate starts on a granted run's pull request: its workspace is the pull
 * request's head, read only, with no forge token, and its flow is the grant's review skill. It ends by calling
 * `merge_verdict` once, `approve` or `reject`, and the tool writes that one word, with the head commit the worker named,
 * to `/outbox/merge-verdict.json`. The worker reads it after the container and accepts it only for that head. No
 * comment, no forge call and no approval come from here: the verdict is one condition of the gate, never a merge.
 *
 * Armed by the worker's input `/job/merge-review.json`, `{ "version": 1, "head": "<40 hex>" }`, on the read-only job
 * tree like `merge-policy.json`. Absent, the tool does not exist.
 *
 * Issue #1310: version 2 of the same input arms the tool with `findings` (image capability `reviewFindings`): what the review
 * found, at most 10, each a key of `[a-z0-9-]` up to 40 characters and one line up to 300, written beside the verdict as
 * `{ v: 2, verdict, head, findings }`. The worker sends version 2 only to an image that declares the capability, so an older
 * runner, which refuses a version it does not know, is never handed one; it records version 1, the word alone.
 *
 * Issue #1568: version 3, `{ version: 3, head, lines }` (image capability `reviewFinishLine`), is a review of a task that has a finish
 * line, Done means, of `lines` lines, which stand in /job/event.json. Each finding then says in `holds` what it holds the change back
 * for: the number of the line that is not true, `breaks` (something that works today), `security` or `safety`; or `outside`, for what is
 * beside the list, which becomes an issue of its own and holds nothing back. The two words of the verdict follow from the findings, so a
 * call where they do not is refused with why: a rejection needs a finding that holds, and an approval has none.
 *
 * Issue #1573: version 4, `{ version: 4, head, lines }` with `lines` 0 for a task without a finish line (image capability
 * `reviewMissingTest`), lets a finding say in `test` that it is a test nobody ran: `pipeline`, one that can be written and run by a job
 * or the checks, or `person`, one only a person can do. A closed word beside the finding, so worker code sends the first back to pi and
 * makes the second a person's To do without reading a sentence. Either holds the change back, so neither goes with an approval.
 *
 * Issue #1315: version 5, `{ version: 5, head, lines }` (image capability `mergeVerdictPerson`), is version 4 for a merge grant's review, whose
 * tool takes a third word: `person`, with `reason`, one line of at most 280 characters. It says that nothing is wrong and that a person should
 * look all the same, which is no reason to send the work back, so it goes with no finding. It can only leave a change to a person.
 *
 * Issue #1699: version 6, `{ version: 6, head, lines, person }` with `lines` from 1 (image capability `reviewProof`), asks what proves each line of
 * the finish line that is true: `proof`, one entry for each line that no finding names in `holds`, with `how` it is proved (`test`, `check`, or
 * `read` for what the reviewer read itself) and `what`, one line of at most 160 characters. A call that leaves a true line without one, or proves a
 * line it holds the change back for, is refused with which. `person` is whether the third word is there, as version 5 has it. A person
 * reads the proof beside the line; nothing acts on it.
 *
 * Its name is held at every call, as await-input.mjs and
 * report-progress.mjs hold theirs: another extension's tool of that name is refused its call, so the agent cannot record
 * a verdict through it and the gate leaves the pull request for a person (`review-missing`).
 */

export const MERGE_VERDICT_TOOL = "merge_verdict";
export const MERGE_VERDICT_FACTORY = "job-merge-verdict";
export const MERGE_REVIEW_PATH = `${LAYOUT.job}/merge-review.json`;
export const MERGE_VERDICT_FILE = "merge-verdict.json";
export const MERGE_VERDICTS = Object.freeze(["approve", "reject"]);
/** The word for a change that is right and still a person's to look at, and its reason's most characters (issue #1315). */
export const MERGE_VERDICT_PERSON = "person";
export const PERSON_REASON_MAX = 280;
/** A verdict's findings (issue #1310): the worker's own bounds (worker/src/review-stage.mjs), held equal by a test. */
export const FINDINGS_MAX = 10;
export const FINDING_KEY_RE = /^[a-z0-9-]{1,40}$/;
export const FINDING_LINE_MAX = 300;
/** What a finding may hold a change back for beside a line of the list, and the word for one that holds nothing back (issue #1568). */
export const FINDING_HOLDS = Object.freeze(["breaks", "security", "safety"]);
export const FINDING_OUTSIDE = "outside";
/** What a finding says of a test nobody ran (issue #1573): the pipeline's to add and run, or a person's to do. */
export const FINDING_TESTS = Object.freeze(["pipeline", "person"]);
/** How a line that is true is proved (issue #1699), and the most characters of what is said of it: the worker's own, held equal by a test. */
export const PROOF_HOWS = Object.freeze(["test", "check", "read"]);
export const PROOF_WHAT_MAX = 160;
/** The most lines a finish line has: the worker's `FINISH_LINES_MAX`, held equal by a test. */
export const REVIEW_LINES_MAX = 20;
const SHA = /^[0-9a-f]{40}$/;
const OURS = `<inline:${MERGE_VERDICT_FACTORY}>`;

/**
 * The review this job is, `{ head, findings, lines, tests }`, or null when it is no review. `findings` is whether the worker asked for them
 * (version 2 on), `lines` how many lines the task's finish line has (version 3 on), 0 for none, `tests` whether a finding may say that a
 * test is missing (version 4 on), `person` whether the verdict may be a person's to give (version 5 and 6), and `proof` whether each line that is
 * true needs what proves it (version 6). A malformed input refuses the job before its prompt.
 */
export function readMergeReview({ path = MERGE_REVIEW_PATH, readFile = nodeFs.readFileSync } = {}) {
	let text;
	try { text = readFile(path, "utf8"); }
	catch (error) {
		if (error?.code === "ENOENT") return null;
		throw configError("the job's merge review input could not be read");
	}
	let input;
	try { input = JSON.parse(text); } catch { throw configError("the job's merge review input is invalid or newer than this runner"); }
	const keys = input !== null && typeof input === "object" && !Array.isArray(input) ? Object.keys(input).sort().join(",") : "";
	if (keys === "head,lines,version" && input.version === 3 && SHA.test(input.head) && Number.isSafeInteger(input.lines) && input.lines >= 1 && input.lines <= REVIEW_LINES_MAX) return { head: input.head, findings: true, lines: input.lines, tests: false };
	if (keys === "head,lines,version" && (input.version === 4 || input.version === 5) && SHA.test(input.head) && Number.isSafeInteger(input.lines) && input.lines >= 0 && input.lines <= REVIEW_LINES_MAX) return { head: input.head, findings: true, lines: input.lines, tests: true, ...(input.version === 5 ? { person: true } : {}) };
	if (keys === "head,lines,person,version" && input.version === 6 && SHA.test(input.head) && Number.isSafeInteger(input.lines) && input.lines >= 1 && input.lines <= REVIEW_LINES_MAX && typeof input.person === "boolean") return { head: input.head, findings: true, lines: input.lines, tests: true, person: input.person, proof: true };
	if (keys !== "head,version" || (input.version !== 1 && input.version !== 2) || !SHA.test(input.head)) throw configError("the job's merge review input is invalid or newer than this runner");
	return { head: input.head, findings: input.version === 2, lines: 0, tests: false };
}

const DESCRIPTION = [
	"Record your verdict on the change you reviewed: approve or reject. Call it once, when your review is done.",
	"`approve` says the change does only what its task asked, inside the reviewed flow's rules, and nothing you would",
	"not merge. `reject` says anything else, including when you are unsure. The verdict is one condition of a gate the",
	"worker checks; it never merges or approves anything on the forge.",
].join(" ");

const PARAMETERS = {
	type: "object",
	properties: { verdict: { type: "string", enum: [...MERGE_VERDICTS], description: "approve or reject" } },
	required: ["verdict"],
	additionalProperties: false,
};

const FINDINGS_DESCRIPTION = [
	"Record your verdict on the change you reviewed: approve or reject, with what you found. Call it once, when your review is",
	"done. `approve` says the change does only what its task asked, inside the reviewed flow's rules, and nothing you would not",
	"merge. `reject` says anything else, including when you are unsure. `findings` lists what you found, at most 10, each a short",
	"key (lowercase letters, digits and dashes, up to 40 characters, the same key for the same problem) and one plain line of up",
	`to ${FINDING_LINE_MAX} characters saying what is wrong and where. A rejection with no finding says nothing the change's author can fix.`,
	"The verdict is one condition the worker checks; it never merges, approves or comments on the forge.",
].join(" ");

const FINDINGS_PARAMETERS = {
	type: "object",
	properties: {
		verdict: { type: "string", enum: [...MERGE_VERDICTS], description: "approve or reject" },
		findings: {
			type: "array",
			maxItems: FINDINGS_MAX,
			description: "what you found, at most 10",
			items: {
				type: "object",
				properties: {
					key: { type: "string", pattern: "^[a-z0-9-]{1,40}$", description: "a short key, lowercase letters, digits and dashes" },
					line: { type: "string", minLength: 1, maxLength: FINDING_LINE_MAX, description: "one plain line: what is wrong and where" },
				},
				required: ["key", "line"],
				additionalProperties: false,
			},
		},
	},
	required: ["verdict", "findings"],
	additionalProperties: false,
};

/** Every word `holds` takes in a review of `lines` lines. */
export const holdsOf = (lines) => [...Array.from({ length: lines }, (_, i) => String(i + 1)), ...FINDING_HOLDS, FINDING_OUTSIDE];

const LINES_DESCRIPTION = [
	"Record your verdict on the change you reviewed: approve or reject, with what you found. Call it once, when your review is",
	"done. The task's finish line, Done means, is in /job/event.json under `doneMeans`: judge the change against those lines and",
	"nothing else. `findings` lists what you found, at most 10, each a short key (lowercase letters, digits and dashes, up to 40",
	`characters, the same key for the same problem), one plain line of up to ${FINDING_LINE_MAX} characters saying what is wrong and where, and`,
	"`holds`: the number of the line that is not true, or `breaks` where the change breaks something that works today, `security`",
	"or `safety` where it affects either, or `outside` for anything else worth doing. An outside finding becomes an issue of its",
	"own that others can read, and holds nothing back, so never put anything about security there. `reject` where at least one",
	"finding holds the change back, a line you could not check among them; `approve` where none does.",
	"The verdict is one condition the worker checks; it never merges, approves or comments on the forge.",
].join(" ");

/** What the tool says of a test nobody ran (issue #1573), after the rest of its words. A test pins them, word for word. */
export const TESTS_DESCRIPTION = [
	"Where what you found is a test that is missing, say so in `test`: `pipeline` for one that can be written and run by a job or by",
	"this repository's checks, which then goes back to the change's author, or `person` for one only a person can do, such as",
	"pressing a button on a device or looking at a print; say in its line what to do and what should happen, since a person reads it",
	"as a task. Name only a test the change needs before it can merge, and leave `test` out for everything else. Either one holds the",
	"change back.",
].join(" ");

/** What the tool says of the third word (issue #1315), after the rest. A test pins it, word for word. */
export const PERSON_DESCRIPTION = [
	"`person` is a third verdict: nothing is wrong, and a person should look before it merges, because it changes something people outside",
	"this repository notice or cannot easily be taken back. Give why in `reason`, one plain line of up to",
	`${PERSON_REASON_MAX} characters, and no findings: where something is wrong, say \`reject\`. Not for a change you are unsure of, which is \`reject\` too.`,
].join(" ");

/** What the tool says of the proof (issue #1699), after the rest. A test pins it, word for word. */
export const PROOF_DESCRIPTION = [
	"`proof` says what proves each line of Done means that is true: one entry for every line whose number no finding has in `holds`, also when",
	"you say `reject`. `how` is `test` for a test that would fail if the line were not true, `check` for one of the repository's own checks or a",
	`command you ran, or \`read\` where you read it yourself. \`what\` is a few plain words, up to ${PROOF_WHAT_MAX} characters, that a person reads beside the`,
	"line: the test's file and what it covers, the check's name, or only the place where you read it, such as a file. A line you",
	`cannot prove in one of these ways is not true yet: name it in a finding. Where you already have ${FINDINGS_MAX} findings, leave such a line out of`,
	"both, and it counts as not true.",
].join(" ");

const findingParameters = (lines, tests, person, proof) => {
	const { verdict, findings } = FINDINGS_PARAMETERS.properties;
	const holds = { type: "string", enum: holdsOf(lines), description: "the number of the line of Done means that is not true; or breaks, security, safety; or outside" };
	const test = { type: "string", enum: [...FINDING_TESTS], description: "only for a test nobody ran: pipeline or person" };
	const properties = { ...findings.items.properties, ...(lines > 0 ? { holds } : {}), ...(tests ? { test } : {}) };
	const third = person ? { verdict: { type: "string", enum: [...MERGE_VERDICTS, MERGE_VERDICT_PERSON], description: "approve, reject or person" }, reason: { type: "string", minLength: 1, maxLength: PERSON_REASON_MAX, description: "only with person: why a person should look, in one plain line" } } : {};
	const proofs = !proof ? {} : { proof: { type: "array", maxItems: lines, description: "what proves each line that is true, one entry a line", items: {
		type: "object",
		properties: {
			line: { type: "string", enum: Array.from({ length: lines }, (_, i) => String(i + 1)), description: "the number of the line of Done means" },
			how: { type: "string", enum: [...PROOF_HOWS], description: "test, check or read" },
			what: { type: "string", minLength: 1, maxLength: PROOF_WHAT_MAX, description: "the test, the check, or where you read it" },
		},
		required: ["line", "how", "what"],
		additionalProperties: false,
	} } };
	return { ...FINDINGS_PARAMETERS, required: [...FINDINGS_PARAMETERS.required, ...Object.keys(proofs)], properties: { verdict, ...third, ...proofs, findings: { ...findings, items: { ...findings.items, properties, required: ["key", "line", ...(lines > 0 ? ["holds"] : [])] } } } };
};

/** Why the findings of a call do not fit its verdict (issues #1568 and #1573), or null where they do. */
function unfitting(verdict, findings, lines) {
	if (lines === 0) return verdict === "approve" && findings.some((f) => f.test !== undefined) ? "a test that is missing holds the change back. Say reject, or leave test out where the change can merge without it" : null;
	if (findings.some((f) => f.test !== undefined && f.holds === FINDING_OUTSIDE)) return "a test that is missing holds the change back, and outside holds nothing back. Say in holds which line it leaves open, or leave test out";
	const holding = findings.filter((f) => f.holds !== FINDING_OUTSIDE).length;
	if (verdict === "reject" && holding === 0) return "nothing you found holds the change back. Say approve: what is outside becomes an issue of its own. Where a line is not true, or you could not check it, name its number in holds";
	if (verdict === "approve" && holding > 0) return `${holding === 1 ? "a finding holds" : `${holding} findings hold`} the change back. Say reject, or say outside where a finding is beside every line, breaks nothing and has nothing to do with security or safety`;
	return null;
}

/** Why a call's third word and its reason do not fit (issue #1315), or null where they do. */
function unfittingPerson(verdict, findings, reason) {
	if (verdict !== MERGE_VERDICT_PERSON) return reason === undefined ? null : "reason goes with person alone. Put what you found in findings";
	if (findings.length > 0) return "a finding is something wrong with the change. Say reject, or leave findings empty where a person should only look";
	return typeof reason === "string" && reason.trim() !== "" && !/[\r\n\u2028\u2029]/.test(reason) && [...reason].length <= PERSON_REASON_MAX ? null : `person needs a reason: one line of at most ${PERSON_REASON_MAX} characters`;
}

/** The proof of a call as it is written, in the order of the lines, or null when it breaks the tool's own bounds. */
export function proofOfCall(value, lines) {
	if (!Array.isArray(value) || value.length > lines) return null;
	const out = [];
	for (const p of value) {
		if (p === null || typeof p !== "object" || Array.isArray(p) || Object.keys(p).sort().join(",") !== "how,line,what" || !PROOF_HOWS.includes(p.how)) return null;
		if (typeof p.line !== "string" || !/^[1-9][0-9]?$/.test(p.line) || Number(p.line) > lines || out.some((had) => had.line === Number(p.line))) return null;
		if (typeof p.what !== "string" || !/[\p{L}\p{N}]/u.test(p.what) || /[\r\n\u2028\u2029]/.test(p.what) || [...p.what].length > PROOF_WHAT_MAX) return null;
		out.push({ line: Number(p.line), how: p.how, what: p.what });
	}
	return out.sort((a, b) => a.line - b.line);
}

/**
 * Why the proof of a call does not fit its findings (issue #1699), or null where each line is either proved or held open. A finding names one line, so a
 * rejection with as many findings as there may be can leave the other lines out of both: the worker takes them as not true.
 */
function unproved(verdict, proof, findings, lines) {
	const open = new Set(findings.map((f) => Number(f.holds)).filter(Number.isSafeInteger));
	const both = proof.find((p) => open.has(p.line));
	if (both !== undefined) return `line ${both.line} has a proof and a finding that says it is not true. Leave one of them out`;
	const bare = Array.from({ length: lines }, (_, i) => i + 1).filter((n) => !open.has(n) && !proof.some((p) => p.line === n));
	if (bare.length === 0 || (verdict === "reject" && findings.length === FINDINGS_MAX)) return null;
	return `${bare.length === 1 ? `line ${bare[0]} has` : `lines ${bare.join(", ")} have`} no proof. Say in proof what proves ${bare.length === 1 ? "it" : "each"}, or name a line you could not check in a finding's holds`;
}

/** The findings of a call as they are written, or null when they break the tool's own bounds. `lines` is the finish line's length, 0 for none; `tests` whether one may name a missing test. */
export function findingsOfCall(value, lines = 0, tests = false) {
	if (!Array.isArray(value) || value.length > FINDINGS_MAX) return null;
	const keys = new Set();
	const out = [];
	for (const f of value) {
		if (f === null || typeof f !== "object" || Array.isArray(f) || Object.keys(f).some((key) => key !== "key" && key !== "line" && !(lines > 0 && key === "holds") && !(tests && key === "test"))) return null;
		if (typeof f.key !== "string" || !FINDING_KEY_RE.test(f.key) || keys.has(f.key)) return null;
		if (typeof f.line !== "string" || f.line.trim() === "" || /[\r\n\u2028\u2029]/.test(f.line) || [...f.line].length > FINDING_LINE_MAX) return null;
		if (lines > 0 && !holdsOf(lines).includes(f.holds)) return null;
		if (f.test !== undefined && !FINDING_TESTS.includes(f.test)) return null;
		keys.add(f.key);
		out.push({ key: f.key, line: f.line, ...(lines > 0 ? { holds: f.holds } : {}), ...(f.test !== undefined ? { test: f.test } : {}) });
	}
	return out;
}

/**
 * The factory to hand the loader, for the review of `head`. The first valid call writes the verdict; a later one is
 * answered with an error and changes nothing, so a verdict once written is the verdict.
 */
export function createMergeVerdict({ head, findings: asked = false, lines = 0, tests = false, person = false, proof: proves = false, outbox = LAYOUT.outbox, fs = nodeFs } = {}) {
	if (!SHA.test(head ?? "")) throw configError("a merge review needs the head commit it reviews");
	const verdicts = person ? [...MERGE_VERDICTS, MERGE_VERDICT_PERSON] : MERGE_VERDICTS;
	const factories = [
		{
			name: MERGE_VERDICT_FACTORY,
			factory: (api) => {
				registerExact(api, {
					name: MERGE_VERDICT_TOOL,
					label: "merge verdict",
					description: `${lines > 0 ? LINES_DESCRIPTION : asked ? FINDINGS_DESCRIPTION : DESCRIPTION}${tests ? ` ${TESTS_DESCRIPTION}` : ""}${person ? ` ${PERSON_DESCRIPTION}` : ""}${proves ? ` ${PROOF_DESCRIPTION}` : ""}`,
					promptSnippet: asked ? "record your review's verdict, approve or reject, and what you found, once" : "record your review's verdict, approve or reject, once",
					parameters: lines > 0 || tests ? findingParameters(lines, tests, person, proves) : asked ? FINDINGS_PARAMETERS : PARAMETERS,
					async execute(_toolCallId, args) {
						const verdict = args?.verdict;
						const allowed = [...(asked ? ["verdict", "findings"] : ["verdict"]), ...(person ? ["reason"] : []), ...(proves ? ["proof"] : [])];
						if (args === null || typeof args !== "object" || Object.keys(args).some((key) => !allowed.includes(key)) || !verdicts.includes(verdict)) {
							return { content: [{ type: "text", text: `not recorded: verdict must be ${person ? "approve, reject or person" : "approve or reject"}` }], details: {}, isError: true };
						}
						const found = asked ? findingsOfCall(args.findings, lines, tests) : null;
						if (asked && found === null) {
							return { content: [{ type: "text", text: `not recorded: findings must be a list of at most ${FINDINGS_MAX}, each a distinct key of lowercase letters, digits and dashes up to 40 characters and one line of at most ${FINDING_LINE_MAX} characters${lines > 0 ? `, with holds one of ${holdsOf(lines).join(", ")}` : ""}${tests ? `, and test only pipeline or person` : ""}` }], details: {}, isError: true };
						}
						const wrong = !asked ? null : (person ? unfittingPerson(verdict, found, args.reason) : null) ?? (verdict === MERGE_VERDICT_PERSON ? null : unfitting(verdict, found, lines));
						if (wrong !== null) return { content: [{ type: "text", text: `not recorded: ${wrong}` }], details: {}, isError: true };
						const proof = proves ? proofOfCall(args.proof, lines) : null;
						const lacks = !proves ? null : proof === null ? `proof must be a list with one entry a line at most, each the line's number (1 to ${lines}) as a string, how (test, check or read) and what, one line of at most ${PROOF_WHAT_MAX} characters` : unproved(verdict, proof, found, lines);
						if (lacks !== null) return { content: [{ type: "text", text: `not recorded: ${lacks}` }], details: {}, isError: true };
						try {
							fs.writeFileSync(join(outbox, MERGE_VERDICT_FILE), `${JSON.stringify(asked ? { v: proves ? 6 : person ? 5 : tests ? 4 : lines > 0 ? 3 : 2, verdict, head, findings: found, ...(verdict === MERGE_VERDICT_PERSON ? { reason: args.reason } : {}), ...(proves ? { proof } : {}) } : { v: 1, verdict, head })}\n`, { flag: "wx", mode: 0o444 });
						} catch (error) {
							if (error?.code === "EEXIST") return { content: [{ type: "text", text: "not recorded: a verdict was already recorded" }], details: {}, isError: true };
							return { content: [{ type: "text", text: "not recorded: the verdict could not be written" }], details: {}, isError: true };
						}
						return { content: [{ type: "text", text: asked ? `recorded: ${verdict}, ${found.length} ${found.length === 1 ? "finding" : "findings"}` : `recorded: ${verdict}` }], details: {} };
					},
				});
				api.on("tool_call", (event) => {
					if (event.toolName !== MERGE_VERDICT_TOOL) return undefined;
					const tool = api.getAllTools().find((candidate) => candidate.name === MERGE_VERDICT_TOOL);
					if (tool && tool.sourceInfo?.path !== OURS) return { block: true, reason: `${MERGE_VERDICT_TOOL} is the job's own tool, and another extension registered it` };
					return undefined;
				});
			},
		},
	];
	return { factories };
}
