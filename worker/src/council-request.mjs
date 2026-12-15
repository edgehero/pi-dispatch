/**
 * A request a council may be asked about (issue #1240), read out of the store it waits in: an approval (approval-state.mjs),
 * a question (question-record.mjs) or a roadmap's request (council-roadmap.mjs) as one shape, and what has become of it. Pure:
 * the runtime reads, this says what it read.
 */
import { fingerprintWhole } from "./fingerprint.mjs";
import { semanticItemOf } from "./forges.mjs";
import { formatMicros, parseUsdMicros } from "./money.mjs";
import { REQUEST_APPROVAL_OWN } from "./request-contract.mjs";
import { QUESTION_PAGE_MODE, questionItemOf, questionRequestOf } from "./question-record.mjs";
import { approvalChoicesOf } from "./approval-state.mjs";
import { isTodo } from "./question-todo.mjs";
import { COUNCIL_PERSON } from "./council-count.mjs";
import { councilRoadmapOutcome, councilRoadmapRequestOf } from "./council-roadmap.mjs";

const micros = (v) => { try { return parseUsdMicros(v, "cap"); } catch { return null; } };

/** The item's name with its forge, `github:acme/api#131`, or null. */
function itemOf(record) {
	try { return `${record.kind}:${semanticItemOf(record.kind, record.repo, record.target)}`; } catch { return null; }
}

/**
 * A stored request as a council sees it, or null for one no council is asked about: a question without named choices, a To do
 * (issue #1470: only a person can do it, so there is nothing to vote on), a resident's question, or one whose choices could not be voted on by key. `generation` is an approval's 0.
 *
 *   `{ kind, id, generation, runId, item, source, gate, raiseMicros, choices: [{ key, label, effect }], ask, fields, at, images, pointersHeld,
 *      oddChoices? }`
 *
 * `source` is the item on its forge, as the readers take it. `fields` are the request's own (#1238), less what the choices
 * and the ask already hold. `images` is how many pictures it showed (#1405), whether or not a person is shown them, and
 * `pointersHeld` how many links and references were held back from it for a secret in them.
 */
export function councilRequestOf(kind, record) {
	if (kind === "roadmap") return councilRoadmapRequestOf(record);
	if (record === null || typeof record !== "object" || record.newer === true) return null;
	const source = questionItemOf(record);
	if (!source) return null;
	const at = kind === "approval" ? record.createdAt : record.askedAt;
	const given = kind === "approval" ? record.request ?? {} : questionRequestOf(record) ?? {};
	const own = (raise) => [
		{ key: REQUEST_APPROVAL_OWN[0], label: "Approve", effect: raise === null ? null : `raises this run's cap to $${formatMicros(raise)}` },
		{ key: REQUEST_APPROVAL_OWN[1], label: "Decline", effect: null },
	];
	let choices;
	let ask;
	let raiseMicros = null;
	if (kind === "approval") {
		raiseMicros = record.action === "budget-raise" ? micros(record.resumeJob?.gateBudgetRaiseUsd) : null;
		choices = [...own(raiseMicros), ...(approvalChoicesOf(record) ?? []).map((c) => ({ key: c.key, label: c.label, effect: c.effect ?? null }))];
		ask = record.summary ?? "";
	} else {
		if (record.mode === QUESTION_PAGE_MODE || isTodo(record)) return null;
		if (record.options === "approve-decline") choices = own(null);
		else if (record.options === "choice") choices = (record.choices ?? []).map((c) => ({ key: c.key, label: c.label, effect: given.effects?.[c.key] ?? null }));
		else return null;
		ask = record.text ?? "";
	}
	if (choices.length < 2 || choices.some((c) => c.key === COUNCIL_PERSON)) return null;
	// A choice with more to it than its words (a picture, a later release's field) is one the members would vote on half read.
	const odd = (kind === "approval" ? given.choices ?? [] : record.choices ?? []).some((c) => Object.keys(c ?? {}).some((key) => !["key", "label", "effect"].includes(key)));
	const { choices: _choices, effects: _effects, held: _held, imagesHost: _imagesHost, ...fields } = given;
	const count = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
	// An image whose name held a secret is off the details and only counted.
	const images = (Array.isArray(given.details) ? given.details : []).reduce((n, d) => n + (Array.isArray(d?.images) ? d.images.length : 0), count(given.held?.images?.secret));
	return {
		images, pointersHeld: count(given.held?.links) + count(given.held?.blocks),
		kind, id: kind === "approval" ? record.requestId : record.id, generation: kind === "approval" ? 0 : record.generation, runId: kind === "approval" ? record.runId : record.askedRunId,
		item: itemOf(record), source: { ...source, ...(record.projectId !== undefined ? { projectId: record.projectId } : {}), ...(record.azure !== undefined ? { azure: record.azure } : {}) },
		gate: kind === "approval" ? record.action : null, raiseMicros, choices, ask, fields, at, ...(odd ? { oddChoices: true } : {}),
	};
}

// What a text uses to name a thing that is not in it. The words are English ones; an address, a number and a commit are the same
// in any language.
const THING = "(?:issue|ticket|task|work item|story|epic|bug|pull request|merge request|pr|mr|discussion|thread|comment|conversation|review|run|commit|branch|release|milestone|design|spec|specification|document|doc|proposal|plan|draft|page|wiki|repo|repository|project|rfc|adr)s?";
/** What a forge or a tracker numbers. `page 2` and `release 2` are a part of the work, and no item. */
const ITEM = "(?:issue|ticket|task|work item|story|epic|bug|pull request|merge request|pr|mr|discussion|commit|rfc|adr)s?";
/** A text that asks to act on what it names next. */
const ACT = "(?:do|does|follow|apply|implement|build|make|use|carry out|proceed with|go (?:ahead )?with|stick to|keep to|take|pick|choose|run)";
/** Somebody, who is not whoever uses the product the work is on: "the option the user picked" is about the product. */
const SOMEBODY = "(?!(?:the |a |an |each |every |our |your )?(?:users?|callers?|clients?|visitors?|readers?)\\b)(?:\\S+ ){1,4}?";
const POINTERS = Object.freeze([
	// An address: one with a scheme, `www.`, or a host with a path behind it.
	/\b[a-z][a-z0-9+.-]{1,20}:\/\//i, /\b(?:www\.|mailto:)/i, /\b(?:[a-z0-9-]+\.)+[a-z]{2,24}\/\S/i,
	// A commit, and a tracker's key. A standard's name (`UTF-8`, `SHA-256`) is no key.
	/\b(?=[a-f]*\d)(?=\d*[a-f])[a-f0-9]{7,40}\b/, /\b(?!(?:UTF|SHA|AES|RSA|MD|CRC|TLS|HTTP|ISO|GPT|BASE|UCS|ASCII|X)-)[A-Z][A-Z0-9]{1,9}-\d+\b/,
	// Something handed over beside the text.
	/\b(?:linked|attached|attachments?|enclosed|screenshots?|mock-?ups?|wireframes?|figma|gists?|pastebin|appendix)\b/i, /\b(?:see|per|follow(?:s|ing)?|behind|under|from|at|in) (?:the|this|that|these|those) (?:links?|urls?|diagrams?|pictures?|images?)\b/i,
	// Another one of what this request is about, and an earlier one only where it is handed on: a last run that failed is a fact.
	new RegExp(`\\b(?:another|other|related|parent|child|sibling|blocking|dependent|duplicate|original|upstream|downstream|follow-?up|separate|accepted|approved|agreed|master|tracking) (?:[a-z]+ )?${THING}\\b`, "i"),
	new RegExp(`\\b(?:as (?:in|on|for|with)|like(?: in)?|from|per|follow|see|what|${ACT}) (?:the|our|my|that|this|your) (?:previous|prior|earlier|last|later) (?:[a-z]+ )?${THING}\\b`, "i"),
	new RegExp(`\\b(?:what|whatever|which) (?:the|this) ${ITEM} (?:refers? to|points? (?:to|at)|links? to|mentions?)\\b`, "i"),
	/\b(?:yesterday|today|(?:mon|tues|wednes|thurs|fri|satur|sun)day|last (?:week|month|sprint|quarter))'s (?:[a-z]+ )?(?:outcomes?|results?|decisions?|plans?|meetings?|calls?|notes?|conclusions?|agreements?|designs?|proposals?)\b/i,
	// A text with a name that lays down how to work, which is not shown here.
	new RegExp(`\\b(?:do|follow|apply|implement|carry out|stick to|keep to|per|according to|as in) (?:the|our|this|that|these|those|your) (?:[a-z]+ ){0,2}(?:runbooks?|playbooks?|handbooks?|guidelines?|style ?guides?|checklists?|instructions?|recipes?|advice|recommendations?|feedback|notes?|memos?|minutes|plan|design|spec|specification|proposal|contract|agreement)\\b`, "i"),
	new RegExp(`\\b${ACT} (?:the |option |alternative )?(?:first|second|third|fourth|fifth|last|next|\\d(?:st|nd|rd|th)?) (?:options?|alternatives?|variants?|proposals?|points?|steps?) (?:of|in|from|on) (?:the|our)\\b`, "i"),
	/\b(?:run|execute) (?:the |our |that )?(?:scripts?|commands?|migrations?|playbooks?|pipelines?) (?:in|from|at|under) /i,
	/\b(?:we|they) (?:have|had|use|used|run|ran|did) (?:it )?(?:in|on|for|at) (?:the )?(?:staging|production|prod|live|other|another)\b/i,
	new RegExp(`\\b${ACT} (?:it )?(?:exactly )?the same (?:thing )?(?:as|like) (?:for|in|with|on|we|they|last)\\b`, "i"),
	// What was said somewhere, unless it was in the item itself, which is classed beside the request.
	new RegExp(`\\b(?:as|like|what|whatever|how|the way|than) (?:it |we |you |they |he |she |i |was |is |were |has |had |been |have )*(?:discussed|agreed|decided|described|explained|mentioned|specified|outlined|planned|proposed|suggested|documented|detailed|laid out|set out)\\b(?! (?:in|by|on|under) (?:the|this) (?:issue|pull request|merge request|work item|ticket)\\b)`, "i"),
	// What somebody asked for somewhere, and the places where people say such things. "What the issue asks" is the item itself,
	// and so is a number, which is judged by itself below.
	new RegExp(`\\b${ACT} (?:exactly |just |only |it |this |that )*(?:what|whatever|the way|the (?:[a-z]+ )?(?:options?|one|changes?|things?|approach|design|version|choice|settings?|plan|solution|idea|fix|text|values?|colou?rs?|names?)) (?:that |which )?(?=${SOMEBODY}\\S)(?!(?:(?:the|this) (?:issue|pull request|merge request|work item|ticket)|(?:issue |pull request |merge request )?\\S*\\d+) (?:asks?|says?|wants?|describes?|needs?|requires?|proposes?|suggests?)\\b)(?:\\S+ ){1,4}?(?:asks?|asked|says?|said|wants?|wanted|wrote|writes|told|requested|needs?|needed|likes?|liked|preferr?e?d?s?|picked|chose|described|suggested|proposed|mentioned|approved|sent|shared|posted|drew|showed|recommended|decided)\\b`, "i"),
	new RegExp(`\\b${ACT} (?:what|whatever|everything)(?:'s| is| was| stands?) (?:in|on|under|behind|at) (?!(?:the|this) (?:issue|pull request|merge request|work item|ticket)\\b)`, "i"),
	/\b(?:in|on|from|via|per) (?:the |our |my |your |a )?(?:slack|discord|teams|e-?mails?|chat|wiki|notion|confluence|jira|trello|linear|forum|meeting|call|stand-?up)\b/i,
	// A file named as the one that says what to do. A file the work is about is only a name.
	/\b(?:see|per|follow(?:s|ing)?|according to|as (?:in|per)|written in|described in|documented in|listed in|specified in|detailed in|set out in|laid out in|defined in)\s+(?:the\s+)?(?:file\s+)?[`"']?[\w./-]*\w\.[a-z][a-z0-9]{0,9}\b/i, /\b[\w./-]*\w\.[a-z][a-z0-9]{0,9}[`"']?\s+(?:says?|asks?|describes?|specif(?:y|ies)|wants?|lists?|proposes?|requires?|states?|recommends?|suggests?|defines?|lays? out|sets? out)\b/i,
]);
/** An item by a number in words, which is somebody's way to write one and is never compared with the item's own. */
const NUMBERED = new RegExp(`\\b(?:issue|ticket|work item|pull request|merge request|pr|mr|epic)\\s+(?:number\\s+)?(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|fou?r|fif|six|seven|eigh|nine)te+n|twenty|(?:thir|fou?r|fif|six|seven|eigh|nine)ty|hundred)\\b`, "i");
/** Another item by its number: `#45`, `!45`, `other/repo#45`, `AB#45`, `issue 45`. Its own, however it is written, is no pointer. */
function namesAnotherItem(text, source) {
	const own = String(source?.target?.number ?? "");
	const repo = String(source?.repo ?? "").toLowerCase();
	// GitLab and Azure DevOps number their merge and pull requests apart from their issues, under a mark of their own.
	const mark = !["gitlab", "azure"].includes(source?.kind) ? null : source.target?.type === "pull_request" ? "!" : "#";
	for (const [, prefix, sign, number] of text.matchAll(/([\w.-]+(?:\/[\w.-]+)*)?([#!])(\d+)\b/g)) if (number !== own || (mark !== null && sign !== mark) || (prefix && prefix.toLowerCase() !== repo && !(source?.kind === "azure" && prefix.toUpperCase() === "AB"))) return true;
	for (const [, number] of text.matchAll(new RegExp(`\\b${ITEM}\\s+(?:no\\.?|nr\\.?|number)?\\s*(\\d+)\\b`, "gi"))) if (number !== own) return true;
	return NUMBERED.test(text);
}
const stringsOf = (value) => (typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(stringsOf) : []);
/**
 * Whether the request's own text points at something that is not in it or in its issue: an address, another item, a commit, a
 * linked design, a file that is said to lay down what to do. Its class is then the class of a pointer, and "shall I do what #45
 * asks?" is harmless whatever #45 asks, so such a request has none and a person decides it. Judged over every text the members
 * are shown, with invisible characters out and look-alike forms folded. Wrong towards a person: a request that only mentions
 * another issue is one too. It knows the words above and no more: a pointer in other words, or in another language, passes it, and
 * then it is the members who say that they did not have enough.
 */
export function pointsElsewhere(view) {
	const { links, blocks, ...fields } = view.fields;
	if (links?.length > 0 || view.pointersHeld > 0) return true;
	const texts = stringsOf([view.ask, view.choices.map((c) => [c.label, c.effect]), fields, blocks ?? []]).map((text) => text.normalize("NFKC").replace(/\p{Cf}/gu, "").replace(/\s+/g, " "));
	return texts.some((text) => POINTERS.some((re) => re.test(text)) || namesAnotherItem(text, view.source));
}

/**
 * Everything a council judges of a request, as one digest: a request whose words, choices or gate moved is another request.
 * Which update asks a roadmap's request is no part of it, since the next one asks the same thing again, nor which of its two turns it is.
 * Over sorted keys: both stores re-encode a whole record in Lua on every transition and every 30-minute check, and Lua keeps no
 * key order, so a digest of the JSON as read would call an untouched request changed.
 */
export const councilRequestDigest = (view) => fingerprintWhole([view.kind, view.id, ...(view.kind === "roadmap" ? [null, null] : [view.generation, view.runId]), view.gate, view.raiseMicros, view.choices, view.ask, view.fields]);

/**
 * What became of a request since `generation` of it was asked: null while it still waits for its person, `{ person: { choice,
 * said, who, at } }` once someone decided it, or `{ ended, at }` where nobody did (it expired, was withdrawn, closed, or was
 * asked again). `choice` is null for an answer in the person's own words. With `now`, a request past its own deadline has
 * expired though the store's sweep has not written it yet, which is how the races are judged; without it the store's word
 * alone counts, since a person's answer still gets in until that sweep comes by.
 *
 * In resume mode the record only says that a reply resumed the run, never which choice it named, so that one is `{ person:
 * null, replied: true }`: what the reply said is the resuming run's to tell (`council-runtime.mjs decided`).
 */
export function councilRequestOutcome(kind, record, { generation, now = null }) {
	if (kind === "roadmap") return councilRoadmapOutcome(record);
	if (record === null || typeof record !== "object" || record.newer === true) return { ended: "gone", at: null };
	const waiting = () => (now !== null && Number.isSafeInteger(record.expiresAt) && !(now < record.expiresAt) ? { ended: "expired", at: record.expiresAt } : null);
	if (kind === "approval") {
		if (record.state === "pending") return waiting();
		const d = record.decision;
		if (!d || d.actor?.kind === "system") return { ended: d?.actor?.id === "expiry" ? "expired" : "withdrawn", at: d?.at ?? null };
		// A later release's council settled it (issue #1240): no person chose anything, so nothing here is recorded as one's habit.
		if (d.actor?.kind === "council") return { ended: "council", at: d.at };
		const choice = d.decision === "approved" ? REQUEST_APPROVAL_OWN[0] : d.decision === "declined" ? REQUEST_APPROVAL_OWN[1] : d.choice ?? null;
		return { person: { choice, said: d.text ?? "", who: d.actor?.id ?? null, at: d.at } };
	}
	if (record.generation !== generation) return { ended: "asked-again", at: record.askedAt ?? null };
	if (record.state === "open") return waiting();
	const a = record.answer;
	if (!a) return { ended: record.state, at: record.closed?.at ?? null };
	if (a.actor?.kind === "council") return { ended: "council", at: a.at };
	if (a.actor?.kind === "resume") return { person: null, replied: true, at: a.at };
	return { person: { choice: a.decision === "approved" ? REQUEST_APPROVAL_OWN[0] : a.decision === "declined" ? REQUEST_APPROVAL_OWN[1] : a.choice ?? null, said: a.text ?? "", who: a.actor?.id ?? null, at: a.at } };
}
