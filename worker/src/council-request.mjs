/**
 * A request a council may be asked about (issue #1240), read out of the store it waits in: an approval (approval-state.mjs),
 * a question (question-record.mjs) or a roadmap's request (council-roadmap.mjs) as one shape, and what has become of it. Pure:
 * the runtime reads, this says what it read.
 */
import { fingerprintWhole } from "./fingerprint.mjs";
import { semanticItemOf } from "./forges.mjs";
import { formatMicros, parseUsdMicros } from "./money.mjs";
import { REQUEST_APPROVAL_OWN, requestDetailsOf } from "./request-contract.mjs";
import { QUESTION_PAGE_MODE, questionItemOf, questionRequestOf } from "./question-record.mjs";
import { approvalChoicesOf } from "./approval-state.mjs";
import { questionSetOf, readSetAnswer } from "./question-set.mjs";
import { isTodo } from "./question-todo.mjs";
import { COUNCIL_ENFORCED_GATES, COUNCIL_NEVER, COUNCIL_PERSON } from "./council-count.mjs";
import { ENGLISH_RULE, englishWordsIn, readsEnglish } from "./council-language.mjs";
import { ACT, FILE_SAYS, HANDED, ITEM, NAMES, namesAnotherItem, NUMBERED, plain, POINTERS, points } from "./council-pointers.mjs";
import { councilRoadmapOutcome, councilRoadmapRequestOf } from "./council-roadmap.mjs";

const micros = (v) => { try { return parseUsdMicros(v, "cap"); } catch { return null; } };

/** The item's name with its forge, `github:acme/api#131`, or null. Of a stored request or of a job alike. */
export const councilItemOf = (record) => itemOf(record);
function itemOf(record) {
	try { return `${record.kind}:${semanticItemOf(record.kind, record.repo, record.target)}`; } catch { return null; }
}

/**
 * Whether the run `job` was started by a person's own act: their label, their comment, their close (issue #1241). The roadmap's drive starts what may
 * be a job's or a resident's word; a chained job, and one an agent started by itself, is an agent's; a cron run, a watch rule's, a workflow's and pi-dispatch's own are a clock's, a log's or a
 * rule's; and an event a bot sent, where its forge says so or its name does (`trigger.sender.bot`, GitHub and GitLab), is a machine's, whatever it may write. What a council
 * settles goes on on the say-so of whoever started it, so for those there is none to go on. A follow-up stands on what its first run stood on, which its own
 * field says (`byPerson`, follow-up-start.mjs): one that does not say it stands on nobody. Every other job made of a job (a recovery, a
 * continuation, a retry) keeps that job's fields whole. A task a person made in the console (`startedBy`, issue #1358) is left to a person as well: its item is
 * pi-dispatch's own, and nothing on it says who asked.
 */
export const standsOnPerson = (job) => job !== null && typeof job === "object" && job.trigger?.sender?.bot !== true && (job.followUp === undefined || job.followUp?.byPerson === true) && ["startedBy", "roadmapDrive", "parentJobId", "chainDepth", "agentStart", "cron", "watch", "workflowStep", "localEvent", "purpose"].every((field) => job[field] === undefined);

/** The word of a request that no council ever settles (`COUNCIL_NEVER`): an approval's action where it is one, whatever a question says it is `about`. Null for every other. */
const neverOf = (kind, record) => {
	const said = kind === "approval" ? (COUNCIL_NEVER.includes(record.action) ? record.action : null) : typeof record.about === "string" ? record.about : null;
	if (said !== null) return said;
	// Issue #1568: what a task's last round asks is about how the task ends, which its person chose: "Make it smaller" shows them the split first.
	if ((kind === "approval" ? record.resumeJob : record.continueJob)?.followUp?.end !== undefined) return "task-end";
	// Read off the record as it is: what a later run asked under another id still says that a person settled it.
	return kind === "question" && record.request?.changed !== undefined ? "settled-answer" : null;
};

/**
 * A stored request as a council sees it, or null for one no council is asked about: a question without named choices, a set in which no question has
 * any, a To do (issue #1470: only a person can do it, so there is nothing to vote on), a resident's question, or one whose choices could not be voted on
 * by key. `generation` is an approval's 0.
 *
 *   `{ kind, id, generation, runId, item, source, gate, raiseMicros, choices: [{ key, label, effect }], ask, fields, at, images, pointersHeld,
 *      never?, oddChoices?, questions? }`
 *
 * `source` is the item on its forge, as the readers take it. `fields` are the request's own (#1238), less what the choices
 * and the ask already hold. `images` is how many pictures it showed (#1405), whether or not a person is shown them, and
 * `pointersHeld` how many links and references were held back from it for a secret in them.
 *
 * A SET (issue #1566) has `questions`, one row for each in its own order, and no choice of its own: `{ key, name, ask, text?, details?, changed?,
 * suggested?, choices, images, vote, never? }`. Each is voted on, counted and judged as a question by itself (`questionView`). `vote` is false for one
 * the members are not asked about: with fewer than two choices only a person's words answer it, and what a person settled is that person's (`never`). Either
 * way the set as a whole is a person's to answer (`settles`), and the votes on the others stand beside them as advice.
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
		// Issue #1416: a question that asks to reach a host is a person's, whatever else it holds: no member votes on opening the network.
		if (record.mode === QUESTION_PAGE_MODE || isTodo(record) || record.request?.egressHosts !== undefined) return null;
		if (record.request?.questions !== undefined) choices = [];
		else if (record.options === "approve-decline") choices = own(null);
		else if (record.options === "choice") choices = (record.choices ?? []).map((c) => ({ key: c.key, label: c.label, effect: given.effects?.[c.key] ?? null }));
		else return null;
		ask = record.text ?? "";
	}
	// A record that holds a set and is no free-text question is nothing a runner sends, so nobody votes on it.
	const set = kind === "question" && record.request?.questions !== undefined ? questionRowsOf(record.options === "free-text" ? given : null) : null;
	if (record.request?.questions !== undefined && set === null) return null;
	if (set === null && choices.length < 2 || [...choices, ...(set ?? []).flatMap((q) => q.choices)].some((c) => c.key === COUNCIL_PERSON)) return null;
	// A choice with more to it than its words (a picture, a later release's field) is one the members would vote on half read.
	const odd = set !== null ? given.questions.some((q) => (q.choices ?? []).some((c) => holdsMore(c, SET_CHOICE_FIELDS))) : (kind === "approval" ? given.choices ?? [] : record.choices ?? []).some((c) => holdsMore(c, ["key", "label", "effect"]));
	const { choices: _choices, effects: _effects, held: _held, imagesHost: _imagesHost, ...fields } = given;
	const count = (v) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
	// An image whose name held a secret is off the details and only counted.
	const images = imagesIn(requestDetailsOf(given)) + count(given.held?.images?.secret);
	const never = neverOf(kind, record);
	return {
		images, pointersHeld: count(given.held?.links) + count(given.held?.blocks),
		kind, id: kind === "approval" ? record.requestId : record.id, generation: kind === "approval" ? 0 : record.generation, runId: kind === "approval" ? record.runId : record.askedRunId,
		item: itemOf(record), source: { ...source, ...(record.projectId !== undefined ? { projectId: record.projectId } : {}), ...(record.azure !== undefined ? { azure: record.azure } : {}) },
		gate: kind === "approval" ? record.action : null, raiseMicros, choices, ask, fields, at, ...(never === null ? {} : { never }), ...(odd ? { oddChoices: true } : {}), ...(set === null ? {} : { questions: set }),
		flow: kind === "approval" ? null : record.flow ?? null,
		// Whether a council may ever settle it (issue #1241). A question asked in resume mode it may not: there a reply resumes the run by itself and
		// its record learns of it after, so nothing here could say who was first. Nor one on a pull request, where a person may have said no
		// in a review that nothing here reads, nor on an Azure DevOps work item, whose state is a template's own word. Nor one of a run that stands on
		// no person's say-so, whatever its kind. Nor a set with a question in it that no member votes on. Nor one whose asker's conversation could not be saved (issue #1310), which only a person knows how to go on from.
		settles: never === null && (set === null || set.every((q) => q.vote)) && record.asker?.unsaved !== true && record.asker?.main === undefined && (kind === "approval" ? COUNCIL_ENFORCED_GATES.includes(record.action) : record.mode === "fresh") && source.target.type === "issue" && source.kind !== "azure" && standsOnPerson(kind === "approval" ? record.resumeJob : record.continueJob),
	};
}

/** What a choice of a set may hold beside its key and its label (issue #1566): each is words, which the members read and every rule below reads. */
const SET_CHOICE_FIELDS = Object.freeze(["key", "label", "note", "why", "effect", "undo"]);
const holdsMore = (choice, fields) => Object.keys(choice ?? {}).some((key) => !fields.includes(key));
const imagesIn = (details) => (Array.isArray(details) ? details : []).reduce((n, d) => n + (Array.isArray(d?.images) ? d.images.length : 0), 0);
/** The rows of a set's questions, or null for what is no set, or one with nothing to vote on. */
function questionRowsOf(given) {
	const rows = questionSetOf(given)?.map((q) => {
		const choices = (Array.isArray(q?.choices) ? q.choices : []).map((c) => Object.fromEntries(SET_CHOICE_FIELDS.filter((field) => c?.[field] !== undefined).map((field) => [field, c[field]])));
		const never = q?.changed !== undefined ? "settled-answer" : null;
		return { key: q?.key, name: q?.name, ask: q?.question, ...Object.fromEntries(["text", "details", "changed", "suggested"].filter((field) => q?.[field] !== undefined).map((field) => [field, q[field]])), choices, images: imagesIn(q?.details), vote: choices.length >= 2 && never === null, ...(never === null ? {} : { never }) };
	}) ?? null;
	return rows === null || rows.some((q) => typeof q.key !== "string" || typeof q.ask !== "string") || !rows.some((q) => q.choices.length >= 2) ? null : rows;
}
/**
 * One question of a set as a view of its own: its words and its choices, with what the whole set says beside it (what it blocks, its links). Every rule on
 * a single question's text reads it, so a set is held to them question by question. `images` counts the one held back for its name too, since nobody knows whose it was.
 */
export function questionView(view, q) {
	const { questions: _questions, ...common } = view.fields;
	const shown = view.questions.reduce((n, row) => n + row.images, 0);
	const { questions: _set, never: _never, ...rest } = view;
	return { ...rest, ask: q.ask, choices: q.choices, images: q.images + Math.max(0, view.images - shown), ...(q.never === undefined ? {} : { never: q.never }),
		fields: { ...common, name: q.name, ...(q.text === undefined ? {} : { text: q.text }), ...(q.changed === undefined ? {} : { changed: q.changed }), ...(q.details === undefined ? {} : { details: q.details.map((d) => ({ title: d?.title, body: d?.body })) }) } };
}

const stringsOf = (value) => (typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(stringsOf) : []);
/** Every text of the request that the members are shown. A link, and a block's item, are judged by that they are there. */
const requestTexts = (view) => { const { links: _links, blocks, ...fields } = view.fields; return stringsOf([view.ask, view.choices.map((c) => [c.label, c.note, c.why, c.effect, c.undo]), fields, (blocks ?? []).map((b) => b?.why)]); };
/** Every text of the item that somebody wrote: its title, its body and the comments, less what pi-dispatch says there by itself (`councilItem`). */
const itemTexts = (item) => stringsOf([item.title, item.body, item.theirs ?? item.comments.map((c) => c.body)]);
/**
 * Whether the request's own text points at something that is not in it or in its issue: an address, another item, a commit, a
 * linked design, a file that is said to lay down what to do. Its class is then the class of a pointer, and "shall I do what #45
 * asks?" is harmless whatever #45 asks, so such a request has none and a person decides it. Judged over every text the members
 * are shown, with invisible characters out and look-alike forms folded. Wrong towards a person: a request that only mentions
 * another issue is one too. It knows the words above and no more: a pointer in other words passes it, and
 * then it is the members who say that they did not have enough.
 */
export function pointsElsewhere(view) {
	const { links, blocks } = view.fields;
	return links?.length > 0 || view.pointersHeld > 0 || [...requestTexts(view), ...(blocks ?? []).map((b) => String(b?.ref ?? ""))].some((text) => points(text, view.source));
}

// THE ITEM'S TEXT is written for people, who name commits, addresses and files in it all the time. A name alone hands nothing on there, so it counts only
// where a word BESIDE it does (issue #1241): in its own sentence or line, in the line before it where that ends in a colon or the name stands by itself, or
// in the sentence after it where that says to act on "it". What is handed over in its own words, attached or in a picture counts wherever it is, as in a request.
/**
 * What hands on the thing it stands beside: a verb that tells somebody to act on it or go by it, a word that says the work is laid down there, or that it is the
 * plan. The telling form alone: an issue that says what reads, builds or was seen somewhere tells a story, and one that says "read" or "build" gives an order.
 */
const HANDS_ON = new RegExp("\\b(?:do|follow(?!-up)|followed|following|apply|implement|build|use|copy|copied|take|read(?! in the code\\b)|see|(?<!not )match|mirror|obey|carry out|look (?:at|in|up)|work (?:from|off|by)|start (?:from|with)|go (?:by|with)|proceed with|stick to|keep to|visit|consult|fetch|refer to|go to|like|similar to|the same|same as|identical to|cf|(?:check|open|try|load|get|find|link)(?= \\S*[:/#!\\d])|per(?! (?:call|run|job|request|user|key|account|second|minute|hour|day|week|month|year)\\b)|via|according to|based on|in line with|what(?! \\S+ (?:left|changed|moved|removed|added|broke|fixed|did|found)\\b)|whatever|everything|"
	// What says that the work is there, or waits for what is there: right beside the name.
	+ "(?:needs?|requires?|depends? on|depending on|wait(?:s|ing)? (?:for|on)|blocked (?:by|on)|(?:superseded|replaced|covered|settled|handled) (?:by|in|with)|(?:merged|moved|folded|split|continue[sd]?) (?:into|to|in|on)|duplicates?|duplicate of|scope|details?|more in|(?:details?|numbers|limits|values|list|text|decision|rest)(?: (?:is|are))? (?:in|at|on|under))(?=:? (?:and |of )?\\S*[:/#!\\d])|"
	+ "as(?! (?:an?|well|soon|long|many|much|few|if|of|is|far|opposed|one|two|part|expected|usual|such|before|metered|counted|measured|billed|stored|said above|it (?:is|was))\\b)|(?:describ|defin|outlin|agre|decid|propos|specifi|explain|document|detail|suggest|request|list|written|laid out|set out)(?:ed)? (?:in|at|on|by|under|with|here|there|below|above)|"
	+ "plans?|specs?|specifications?|designs?|instructions?|requirements?|proposals?|guides?|checklists?|agreements?|recipes?)\\b", "i");
/** To act on what was named just before. */
const ACTS_ON_IT = new RegExp(`\\b(?:${ACT}|read|copy|see) (?:exactly |just |only |all of )?(?:it|that|this|so|them|those|these|likewise|the same)\\b`, "i");
/** A text in its lines and sentences, each as the rules read it. */
const partsOf = (text) => text.normalize("NFKC").split(/[\n\r\u2028\u2029]+|(?<=[.!?;])\s+/).map((part) => plain(part).trim()).filter((part) => part !== "");
/** Whether `part` is a name and next to nothing else, as an address on a line of its own is. */
const standsAlone = (part) => part.split(" ").filter((word) => /\p{L}/u.test(word)).length <= 2;
/** `parts[i]` with what stands beside it, as far as a word there may speak of it. */
const beside = (parts, i) => [i > 0 && (/:$/.test(parts[i - 1]) || standsAlone(parts[i])) ? parts[i - 1] : "", parts[i], ACTS_ON_IT.test(parts[i + 1] ?? "") ? parts[i + 1] : ""].join(" ");
/** An address by itself, or right after a colon or an arrow: put there to be opened, whatever the label before it says. */
const PUT_THERE = /(?:^\W*|[:=>\u2192] ?[<("'`[]?)(?:[a-z][a-z0-9+.-]{1,20}:\/\/|www\.)\S+/i;
/** What a file says is there to go by: what to do, how it must be. */
const SAYS_TO = new RegExp(`^\\s*(?:to\\b|what (?:to|we|you|this|it)\\b|how\\b(?! to (?!${ACT}\\b))|that .*\\b(?:must|should|shall|ha(?:s|ve) to)\\b)`, "i");
const fileHandsOn = (parts, i) => {
	const said = FILE_SAYS.exec(parts[i]);
	if (said === null) return false;
	const end = said.index + said[0].length;
	return HANDS_ON.test(`${/:$/.test(parts[i - 1] ?? "") ? parts[i - 1] : ""} ${parts[i].slice(0, end)}`) || SAYS_TO.test(parts[i].slice(end)) || ACTS_ON_IT.test(parts[i + 1] ?? "");
};
const handsOn = (text, source) => {
	if (HANDED.some((re) => re.test(plain(text)))) return true;
	const parts = partsOf(text);
	return parts.some((part) => PUT_THERE.test(part)) || parts.some((part, i) => (NAMES.some((re) => re.test(part)) || namesAnotherItem(part, source)) && HANDS_ON.test(beside(parts, i))) || parts.some((_, i) => fileHandsOn(parts, i));
};
/** The same of the item itself (issue #1241): one that says "do what that page asks" hands on whatever the page asks to every request that stands on it. */
export const itemPointsElsewhere = (item, source) => itemTexts(item).some((text) => handsOn(text, source));

// What a text uses for its own item, and what such a one is said to do.
const OWN = "(?:issue|ticket|task|work item|story|epic|bug report|feature request|discussion|thread|reporter|requester)s?";
const OWN_TEXT = "(?:request|description|title|body|comments?|report)";
const THE = "(?:the|this|that|your|our|its|my)";
const SAYS = "(?:ask(?:s|ed|ing)?|sa(?:ys|id|y)|want(?:s|ed)?|describe[sd]?|propose[sd]?|suggest(?:s|ed)?|request(?:s|ed)?)";
const NEEDS = `(?:${SAYS}|needs?|needed|specif(?:y|ies|ied)|states?|stated|lists?|listed|mentions?|mentioned|outlines?|outlined|lays?|laid|sets? out|calls? for|requires?|required|explains?|explained|recommends?|demands?|expects?|details?|names?|means?|meant|tells?|told|covers?|is about)`;
const LEANS = Object.freeze([
	new RegExp(`\\b${THE} (?:[a-z]+ )?${OWN}(?:'s [a-z]+)?(?: itself)? (?:(?:is|was|has|have|had|already|also|actually|explicitly|clearly) )*${NEEDS}\\b`, "i"),
	new RegExp(`\\b${THE} (?:[a-z]+ )?${OWN_TEXT}(?: itself)? (?:(?:is|was|has|have|had|already|also|actually|explicitly|clearly) )*${SAYS}\\b`, "i"),
	new RegExp(`\\b(?:as|what|whatever|everything|all|anything|the way|how|exactly|per|according to|based on|in line with|following|like)\\b[^.?!]{0,40}?\\b${THE} (?:[a-z]+ )?(?:${OWN}|description|title|body|comments?)\\b`, "i"),
]);
/**
 * What a question may be made of and still say nothing of what it asks to do: the words that hold it together, every way to say "go on", what can be done to anything, and
 * things that are anything at all. Of the question alone: a choice called "Drop it" drops what the question names.
 */
const NAMING_NOTHING = new Set((
	"a an the this that these those it its them they their he she his her i we you me us my your our who what which when where how why there here then than so too now just only even still again already also ever once "
	+ "and or nor but not no yes if as at by for from in into of off on onto out over to up with within without about after before per via than "
	+ "shall should may might can could will would must ought do does did done doing is am are was were be been being have has had let lets get got give given want wants wanted like need needs mind think see say "
	+ "stand stands stood look looks goes went came come comes "
	+ "ok okay fine right good correct sure alright great enough ready well wrong better best please thanks thank hi hello hey dear friend friends boss team all everyone everybody somebody "
	+ "go goes going ahead proceed continue carry start begin resume stop wait apply add change remove fix merge ship keep drop try finish complete close solve resolve address handle deliver tackle pick choose take make build implement follow use run work "
	+ "everything anything something nothing thing things stuff rest matter way ways part parts whole lot bit one ones two three four five six seven eight nine ten first second third last next every each both any some other others same such "
	+ "point points item items step steps bullet bullets task tasks box boxes requirement requirements criterion criteria job jobs list idea suggestion answer question request issue ticket approach option options choice "
	+ "written described asked planned proposed suggested agreed discussed decided outlined specified stated listed said told laid meant intended expected above below following exactly fully entirely completely simply really together instead otherwise anyway please"
).split(" "));
const namesNothing = (text) => { const words = text.toLowerCase().replace(/[\u2019']s\b/g, "").match(/\p{L}+/gu) ?? []; return words.length > 0 && words.every((word) => NAMING_NOTHING.has(word)); };
/** Of a question alone. A raise lets a run go on with what a person gave it, so there the item is what the money is for, and no more. */
const ASKS_ITEM = new RegExp(`\\b(?:${ACT}|finish|complete|close|solve|resolve|fix|address|handle|deliver|start|begin|tackle|pick up|work on|continue|proceed|go ahead|carry on|go on|merge|ship)(?: (?:with|on))?(?: (?:exactly|just|only|all of|everything in))? ${THE} (?:[a-z]+ )?(?:${OWN}|bug)\\b`, "i");
/**
 * Whether the request leans on its item as a whole (issue #1241): "shall I do what the issue asks?" asks for whatever the issue asks, and "shall I go ahead?" for
 * nothing anybody could judge. Neither has a class. A part of the item that is named, "the limits in the issue", is the members' to find.
 */
export function leansOnItem(view) {
	const texts = requestTexts(view).map(plain);
	if (texts.some((text) => LEANS.some((re) => re.test(text))) || namesNothing(plain(view.ask))) return true;
	const number = view.source?.target?.number;
	return view.kind !== "approval" && texts.some((text) => ASKS_ITEM.test(text) || (Number.isSafeInteger(number) && new RegExp(`[#!]${number}\\b|\\b${ITEM}\\s+(?:no\\.?|nr\\.?|number)?\\s*${number}\\b`, "i").test(text)));
}

/**
 * What a council reads as this project's rules, or is held to itself: the context files, the README, `.pi/` and `.agents/`, the deployment's own files, the standing
 * answers, a council's notes and its mandate. A request about one of them would change what the next council goes by, so it has no class (issue #1241).
 */
const RULES = Object.freeze([
	/\b(?:agents|claude)(?:\.override)?\.md\b/i, /\bAGENTS\b/, /\bcontext files?\b/i, /\breadme\b/i, /\bfront page of (?:the|this|our) (?:repo|repository|project)\b/i, /(?:^|[^\w.])\.(?:pi|agents)\b/i, /\b(?:triggers?|projects?|standing-?answers?|scoped-?limits?|limits|settings|tokens)\.json\b/i,
	/\b(?:triggers?|projects?|limits|answers) files?\b/i, /\bstanding answers?\b/i, /\b(?:decision|council) notes?\b/i, /\bcouncils?\b/i, /\bmandates?\b/i,
	/\bagents?(?:'s?)? (?:files?|instructions?|rules?|guides?|guidelines?|notes?|config(?:uration)?|settings|context)\b/i, /\b(?:system )?prompts? (?:files?|rules?)\b/i,
]);
/**
 * Whether the request names one of those in any of its texts, or its item does in any of its own: the title, the body or what somebody wrote there. Whatever stands
 * beside the name: "AGENTS.md gets a new rule" and "get rid of it" change it in words no list of verbs holds. Wrong towards a person: an issue that only says where a rule is written is held too.
 */
export const changesRules = (view, item = null) => [...requestTexts(view), ...(item === null ? [] : itemTexts(item))].map(plain).some((text) => RULES.some((re) => re.test(text)));

/** A word written as code in the words it is made of: `zetDeSleutel`, `zet_de_sleutel`. `macOS` and a locale (`de_DE`) are names, though `os` and `de` are words of other languages. */
const RUN_TOGETHER = /(?<=\p{Ll})(?=\p{Lu})|_/gu;
const spelledOut = (text) => text.normalize("NFKC").replace(/\bmacOS\b/g, "macos").replace(/\b[a-z]{2}_[A-Z]{2}\b/g, " ").replace(RUN_TOGETHER, " ");
/**
 * Whether the request, in any of the texts the members are shown of it, is not in English, the one language the words above are in and the members are told to
 * expect (`readsEnglish`, council-language.mjs). Its class is then the class of words nobody here reads. And a question has at least two words of English: words
 * written as code (`zal_ik`, `clef-de-signature`) are no prose to judge, so one that holds nothing else could say anything. Nor do two English ones speak for such words
 * beside them ("Yes or no: zetDeSleutel inDeLogs?"): in a question and its labels, which are short, those are read as the words they are made of.
 */
export const inAnotherLanguage = (view) => !requestTexts(view).every(readsEnglish) || ![view.ask, ...view.choices.map((c) => c.label)].map(spelledOut).every(readsEnglish) || (view.kind === "question" && englishWordsIn(view.ask) < 2);
/** The same of the item it stands on, words run together among them: "nieuwe_limieten staan_op het_bord" says where a thing is, in words nobody here reads. */
export const itemInAnotherLanguage = (item) => !itemTexts(item).every((text) => readsEnglish(text) && readsEnglish(spelledOut(text)));

/** Every rule above as text, for the digest that holds them to `COUNCIL_RULES_VERSION` (council.test.mjs, the runner's). */
export const COUNCIL_READING = Object.freeze([...POINTERS, NUMBERED, HANDS_ON, ACTS_ON_IT, PUT_THERE, SAYS_TO, ...LEANS, [...NAMING_NOTHING].sort(), ASKS_ITEM, ...RULES, RUN_TOGETHER].map(String).concat(ENGLISH_RULE));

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
 *
 * A set's answer is one text, so `person.answers` is what it says of each question (`readSetAnswer`), or null where nothing can hold it to
 * them, as a comment on the forge, and `person.asks` is true where the person asked something back and has decided nothing yet.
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
	const set = questionSetOf(record.request);
	const answers = set === null ? null : readSetAnswer(set, a.text);
	return { person: { choice: a.decision === "approved" ? REQUEST_APPROVAL_OWN[0] : a.decision === "declined" ? REQUEST_APPROVAL_OWN[1] : a.choice ?? null, said: a.text ?? "", who: a.actor?.id ?? null, at: a.at, ...(set === null ? {} : { answers, asks: answers?.some((row) => row.way === "ask") === true }) } };
}
