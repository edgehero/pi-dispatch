/**
 * What a council's members read (issue #1240, `REQ-PROJECT-COUNCIL` "What it knows"): the request, the project, the issue and the
 * person, gathered by the worker and handed over as JSON. Pure, and bounded by bytes: the cost guard counts a byte as a token,
 * so the size of this value is what a vote can cost.
 *
 * The request goes in whole or no council is asked at all: a vote on half a request is worth less than none. The person's
 * notes go in whole too, and room for their earlier decisions is kept free whatever else there is, since a council without
 * them has too little to go on. What is around those is cut to its own share and to what is left, in the order below, and what
 * was cut says so IN the members' own data (`cut`, `commentsLeftOut`, `answersLeftOut`), so that a member can say it knows too little.
 *
 * WHOSE WORDS ARE WHOSE. `person` holds only what the person wrote. An earlier decision is an agent's question and an agent's
 * choices with the person's answer to them, so each row keeps the two apart (`agent`, `person`): an agent that once wrote "the
 * owner has ruled that..." is not the owner.
 *
 * WHOSE ISSUE IT IS. The agent asked about the issue its run was given, so that is the text the members read and the one that is
 * classed (`councilItem`): the copy that came with the run's own job, kept when it asked, and beside it the comments that were
 * there by then. What the forge shows now only says whether it is still the same. Where anything moved, or cannot be told, the
 * members are told so and the request has no class, which no mandate holds: a council then advises and settles nothing.
 */
import { COUNCIL_CLASS_MAX_BYTES, COUNCIL_CONTEXT_MAX_BYTES, COUNCIL_EARLIER_BYTES, COUNCIL_EARLIER_ROW_BYTES, COUNCIL_QUESTION_MAX, COUNCIL_REQUEST_MAX_BYTES, COUNCIL_SHARE, distinctDecisions } from "./council-bounds.mjs";
import { changesRules, inAnotherLanguage, itemInAnotherLanguage, itemPointsElsewhere, leansOnItem, pointsElsewhere, questionView } from "./council-request.mjs";
import { fingerprintWhole } from "./fingerprint.mjs";
import { isOwnComment } from "./own-comments.mjs";
import { residentItemFields } from "./resident-forge-read.mjs";

export { COUNCIL_CLASS_MAX_BYTES, COUNCIL_CONTEXT_MAX_BYTES, COUNCIL_EARLIER_BYTES, COUNCIL_EARLIER_ROW_BYTES, COUNCIL_QUESTION_MAX, COUNCIL_REQUEST_MAX_BYTES, distinctDecisions };

/** Room the issue leaves the project's files, so that a long one does not push them out: with none of them a council is not held. */
const FILES_KEPT = 1024;
/** How far two hosts' clocks may be apart: a comment written less than this before the request counts as written after it. */
export const COUNCIL_CLOCKS_MS = 5 * 60_000;
/** Room no text may take, so that what was cut or left out is always said, however long the request and the notes are. */
const MARKS = 256;

const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
/** `text` cut to `max` UTF-8 bytes as JSON writes them, on whole characters: `{ text, cut }`. */
export function cutTo(text, max) {
	if (bytes(text) <= max) return { text, cut: false };
	let used = 2;
	let end = 0;
	for (const char of text) {
		used += bytes(char) - 2;
		if (used > max) break;
		end += char.length;
	}
	return { text: text.slice(0, end), cut: true };
}

const detailRows = (details) => (details?.length ? { details: details.map((d) => ({ title: d.title, body: d.body })) } : {});
/** One question of a set as the members see it. `vote` is the worker's word: whether they are asked about it, or read it beside the ones they are. */
const setRow = (q) => ({
	key: q.key, name: q.name, question: q.ask, ...(q.text === undefined ? {} : { text: q.text }), ...(q.changed === undefined ? {} : { changed: q.changed }),
	choices: q.choices.map((c) => ({ ...c })), ...(q.suggested === undefined ? {} : { suggested: q.suggested }), ...detailRows(q.details), ...(q.images > 0 ? { imagesLeftOut: q.images } : {}), vote: q.vote,
});
/** The request as the members see it: the agent's words and its choices with their keys. Of a set (issue #1566) `questions`, and never the text that names them all again. */
export function requestForCouncil(view) {
	const { priority, summary, blocks, recommendation, details, links } = view.fields;
	if (view.questions) return {
		kind: view.kind, questions: view.questions.map(setRow), ...(summary ? { summary } : {}), ...(priority ? { priority } : {}),
		...(blocks?.length ? { blocks: blocks.map((b) => ({ ref: b.ref, why: b.why })) } : {}), ...(links?.length ? { links: links.map((l) => ({ label: l.label, url: l.url })) } : {}), ...(view.images > 0 ? { imagesLeftOut: view.images } : {}),
	};
	return {
		kind: view.kind, ...(view.gate ? { gate: view.gate } : {}), question: view.ask, ...(summary ? { summary } : {}),
		choices: view.choices.map((c) => ({ key: c.key, label: c.label, ...(c.effect ? { effect: c.effect } : {}) })),
		...(priority ? { priority } : {}), ...(recommendation ? { recommendation } : {}),
		...(blocks?.length ? { blocks: blocks.map((b) => ({ ref: b.ref, why: b.why })) } : {}),
		...detailRows(details), ...(links?.length ? { links: links.map((l) => ({ label: l.label, url: l.url })) } : {}),
		...(view.images > 0 ? { imagesLeftOut: view.images } : {}),
	};
}

/**
 * The request fields `requestForCouncil` hands over, each with the keys of its rows. A request that holds anything else holds
 * something its members cannot read, a field of a later release. A detail's pictures they cannot read either, and are told of
 * (`imagesLeftOut`): such a request is voted on as advice and has no class. A detail's table (issue #1704) they read as the plain lines its
 * `body` is stored with. A block's `kind` is the worker's own word for its ref.
 *
 * `changed` (issue #1568) stands here on purpose as nothing the members read: a question a person settled on the task and pi asks
 * again is that person's to change, so it goes to them and no council votes on it.
 */
const READABLE = Object.freeze({ priority: null, summary: null, blocks: ["ref", "why", "kind"], recommendation: ["choice", "sure", "why", "change"], details: ["title", "body", "images", "table"], links: ["label", "url"] });
/** The same of a row of a set's questions. Its choices are held to their own fields where the view is made (`oddChoices`), and its details to a request's. */
const READABLE_QUESTION = Object.freeze(["key", "name", "question", "text", "details", "choices", "suggested", "changed"]);
const readableSet = (questions) => questions.every((q) => only(q, READABLE_QUESTION) && (q.details ?? []).every((d) => only(d, READABLE.details)));
const only = (value, keys) => value !== null && typeof value === "object" && Object.keys(value).every((key) => keys.includes(key));
/** Whether the members can read the whole request, asked for free before any job is queued: its words are there, and they fit. */
export function requestReadable(view) {
	if (view.ask.trim() === "" || view.oddChoices) return false;
	const { questions, ...fields } = view.fields;
	if (view.questions ? !readableSet(questions) : questions !== undefined) return false;
	for (const [name, value] of Object.entries(fields)) {
		if (!Object.hasOwn(READABLE, name)) return false;
		const keys = READABLE[name];
		if (keys === null ? typeof value !== "string" : !(Array.isArray(value) ? value : [value]).every((row) => only(row, keys))) return false;
	}
	return bytes(requestForCouncil(view)) <= COUNCIL_REQUEST_MAX_BYTES;
}

/**
 * One earlier decision as the members read it, never above its share, or null for one that is no person's. Its class or its
 * gate, what the agent asked and the choice it had named, and beside them the person's own: the key they took and their words.
 */
export function earlierRow(d, set = null) {
	if (d?.by !== "person") return null;
	const label = cutTo(d.choice && d.label ? d.label : "", 90);
	const row = (asked, said, cut) => ({
		...(d.class ? { class: d.class } : {}), ...(d.gate ? { gate: d.gate } : {}), ...(set === null ? {} : { set }),
		agent: { asked, ...(label.text ? { choice: label.text } : {}) }, person: { chose: d.choice ?? null, ...(said ? { said } : {}) }, ...(cut ? { cut: true } : {}),
	});
	const room = COUNCIL_EARLIER_ROW_BYTES - bytes(row("", "x", true));
	// The person's words first, up to half the room, and the question in what they leave.
	const said = cutTo(d.said ?? "", Math.max(2, Math.floor(room / 2)));
	const asked = cutTo(d.ask, Math.max(2, room - (bytes(said.text) - 2)));
	return row(asked.text, said.text, said.cut || asked.cut || label.cut);
}

const ENTITY = Object.freeze({ nbsp: " ", lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" });
const entityOf = (whole, name) => { const code = /^#x/i.test(name) ? Number.parseInt(name.slice(2), 16) : name.startsWith("#") ? Number(name.slice(1)) : null; return code === null ? ENTITY[name.toLowerCase()] ?? whole : code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole; };
/**
 * One text of an item as it is compared, on a forge that hands the same one out in two ways. Azure DevOps keeps a work item as
 * HTML, and writes its tags and entities anew: its words are compared. GitLab writes a relative link to an uploaded image whole in what it
 * sends a webhook, on the project's own address (`base`), and leaves it relative in its API: both are compared by the path of the upload. Every
 * other text is compared as it is.
 */
function comparable(text, { kind = null, type = null, base = null } = {}) {
	if (kind === "azure" && type === "issue") return text.replace(/<[^<>]*>/g, " ").replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, entityOf);
	if (kind === "gitlab" && typeof base === "string") {
		const own = URL.canParse(base) ? new URL(base) : null;
		if (own) return text.replace(/(!\[[^\]]*\]\()(https?:\/\/[^\s)]+)/g, (whole, open, link) => {
			const url = URL.canParse(link) ? new URL(link) : null;
			const path = url?.origin === own.origin ? /^(.*?|\/-\/project\/\d+)(\/uploads\/[^/]+\/[^/]+)$/.exec(url.pathname) : null;
			return path && (path[1].toLowerCase() === own.pathname.replace(/\/+$/, "").toLowerCase() || /^\/-\/project\/\d+$/.test(path[1])) ? `${open}${path[2]}${url.search}` : whole;
		});
	}
	return text;
}
/** An item's title and body as one digest: the words, whatever the spaces between them. */
const itemDigest = (fields, on) => fingerprintWhole([fields.title, comparable(fields.body, on)].map((text) => text.replace(/\s+/g, " ").trim()));
/**
 * The comments of `councilItem`'s the members were handed, as one digest (issue #1241): a settle holds it beside what the forge shows then, so
 * one that went, or that reads otherwise on a forge that does not say when it was edited, is another item. `null` for no item.
 */
export const commentsDigest = (item) => (item === null ? null : fingerprintWhole(item.comments.map((c) => [c.author, c.body])));
/**
 * The issue as the asking run was given it, kept when it asks: `{ title, body, cut, digest }`, cleaned as every text from a forge
 * is, or null where the run's job holds no copy. `target` is the job's and `on` its forge (`comparable`). Azure DevOps leaves a
 * description out of an event that did not change it, so there none is no copy, where the other forges say that there is none.
 * The text is kept as far as a member could ever read it; the digest is of all of it.
 */
export function councilGiven(target, { redact = (text) => text, on = {} } = {}) {
	if (typeof target?.title !== "string" || (on.kind === "azure" && typeof target.body !== "string")) return null;
	const fields = residentItemFields({ title: target.title, body: typeof target.body === "string" ? target.body : "", comments: [], older: 0 }, { redact });
	const body = cutTo(fields.body, COUNCIL_SHARE.item);
	return { title: fields.title, body: body.text, cut: fields.cut || body.cut, digest: itemDigest(fields, on) };
}

/**
 * The issue or pull request for a council: `{ title, body, comments, commentsLeftOut, cut, since, changed, asOfNow, unread }`, or null where
 * there is nothing of it at all. `live` is the forge's answer now (`makeResidentForgeReader`) or null, `given` the run's own copy
 * (`councilGiven`) or null, `askedAt` when the agent asked and `selfId` this worker's account there or null.
 *
 * The run's copy is the text wherever there is one, and `changed` says that the forge's is another by now. With none it is the
 * forge's as it reads now (`asOfNow`). `comments` are those that were there when it asked. One written or changed after that is in
 * `since`, a count, and never handed on: it may be the person's own answer, and it may say what the issue does not. Only what
 * pi-dispatch writes by itself is not counted (`isOwnComment`), by its words and the worker's own account together; where that
 * account is not known every one counts. One the forge gives no time for could be either, so it is among those left out.
 */
export function councilItem({ live = null, given = null, askedAt, selfId = null, on = {}, redact = (text) => text }) {
	const readable = live !== null && typeof live === "object" && typeof live.title === "string" && typeof live.body === "string" && Array.isArray(live.comments);
	if (!readable) return given === null ? null : { title: given.title, body: given.body, comments: [], theirs: [], commentsLeftOut: null, cut: true, since: 0, changed: false, asOfNow: false, unread: true };
	const all = live.comments.filter((c) => c !== null && typeof c === "object");
	const timed = all.filter((c) => Number.isFinite(Date.parse(c.at ?? "")));
	// The comment's time is its forge's and the request's is a worker's: within a few minutes nobody knows which came first, so it counts as after.
	const later = (c) => Date.parse(c.at) > askedAt - COUNCIL_CLOCKS_MS || Date.parse(c.editedAt ?? "") > askedAt - COUNCIL_CLOCKS_MS;
	const ours = (c) => selfId !== null && String(c.by ?? "").toLowerCase() === String(selfId).toLowerCase() && isOwnComment(c.body);
	const before = timed.filter((c) => !later(c));
	const fields = residentItemFields({ ...live, comments: before }, { redact });
	const untimed = all.length - timed.length;
	return {
		title: given?.title ?? fields.title, body: given?.body ?? fields.body, comments: fields.comments,
		// What somebody wrote there, for the rules that read the item (council-request.mjs): not what pi-dispatch says of its own runs.
		theirs: residentItemFields({ ...live, comments: before.filter((c) => !ours(c)) }, { redact }).comments.map((c) => c.body),
		commentsLeftOut: fields.commentsLeftOut === null ? null : fields.commentsLeftOut + untimed, cut: fields.cut || untimed > 0 || given?.cut === true,
		since: timed.filter((c) => later(c) && !ours(c)).length, changed: given !== null && itemDigest(fields, on) !== given.digest, asOfNow: given === null, unread: false,
	};
}

/**
 * The members' data and what it holds: `{ data, earlier, asks, read }`, of a set (issue #1566) `asks` one row a question, null where that one has no
 * class, and `read.questions` why, question by question, null for one no member is asked about. `files` are `[{ name, text }]` at the run's base, or `[{ name,
 * missing }]` for one that is there and could not be read, `item` is `councilItem`'s or null, `standing` `[{ title, text }]`, and `decisions`
 * the project's earlier ones, newest first (`councilDecisionOf`), each a row of `earlier` for the runner to choose from.
 *
 * `asks` are the three texts the decision model classes, each in a call of its own (`COUNCIL_CLASSED`): the question with its choices
 * alone, every field of the request, and that with the whole of the issue, exactly as the members read them. The shorter two stand
 * alone as well because anybody may write in an issue, and the agent may write pages of details: a long text is what the whole
 * reads like. Null where any has no whole text to be classed by (council-record.mjs `COUNCIL_CLASSABLE`):
 * half a text has no class, and "Shall I do what the issue asks?" is harmless whatever the issue asks.
 */
export function councilData({ view, project, base = null, notes, files = [], item = null, standing = [], decisions = [] }) {
	const request = requestForCouncil(view);
	const data = { request, item: null, project: { id: project, files: [], answers: [] }, person: { notes: notes ?? null }, earlier: [] };
	// A set's rows carry its number here, so that the runner counts what was answered in one go once (`pickEarlier`). No member is shown it.
	const sets = [...new Set(decisions.flatMap((d) => (d?.set ? [d.set] : [])))];
	const earlier = distinctDecisions(decisions).map((d) => earlierRow(d, d.set ? sets.indexOf(d.set) + 1 : null)).filter(Boolean);
	const read = { base, files: [], standing: 0, decisions: 0, comments: 0, since: item?.since ?? 0, images: view.images, notes: typeof notes === "string", item: item === null || item.unread ? "unread" : "read", classed: "cut" };
	const left = () => COUNCIL_CONTEXT_MAX_BYTES - COUNCIL_EARLIER_BYTES - MARKS - bytes(data);
	// A roadmap's new goals are about no item, so there is none to have read (issue #1242): the request is all there is of them.
	const alone = view.kind === "roadmap" && view.item === null;
	let whole = alone;
	if (alone) read.item = "read";
	if (item) {
		const got = itemFor(item, Math.min(COUNCIL_SHARE.item, left() - (files.some((f) => f.text) ? FILES_KEPT : 0)));
		if (got) { data.item = got.item; read.comments = got.item.comments.length; whole = got.whole; }
		if (!item.unread) read.item = whole ? "read" : "cut";
	}
	const file = (name) => {
		const found = files.find((f) => f.name === name);
		if (!found) return;
		if (found.missing) {
			data.project.files.push({ name, missing: true });
			read.files.push({ name, bytes: found.bytes ?? 0, cut: false, missing: found.missing });
			return;
		}
		// With no room left it goes in empty and marked: a member told of a file it was not shown can say it knows too little.
		const part = cutTo(found.text, Math.max(2, Math.min(COUNCIL_SHARE[name], left() - 64)));
		if (!part.cut && part.text.trim() === "") return;
		data.project.files.push({ name, text: part.text, ...(part.cut ? { cut: true } : {}) });
		read.files.push({ name, bytes: Buffer.byteLength(found.text), cut: part.cut, missing: null });
	};
	file("AGENTS.md");
	let used = 0;
	for (const a of standing) {
		const row = { title: a.title, answer: a.text };
		const size = bytes(row) + 1;
		if (used + size > COUNCIL_SHARE.standing || size > left()) break;
		data.project.answers.push(row);
		used += size;
	}
	read.standing = data.project.answers.length;
	if (read.standing < standing.length) data.project.answersLeftOut = standing.length - read.standing;
	file("README.md");
	// The rules on an issue's own words come last, for one that is here whole: their time grows faster than their text, and anybody may write 64 KB of it. Once, for every question.
	let itemWord;
	const itemSays = () => (itemWord ??= itemPointsElsewhere(item, view.source) ? "item-elsewhere" : itemInAnotherLanguage(item) ? "item-language" : "whole");
	/** Whether one question can be classed, and the three texts it is classed by: `{ word, asks }`. `request` is it as the members read it. */
	const classable = (view, request) => {
		const asks = [JSON.stringify({ request: { question: view.ask, choices: view.choices.map((c) => ({ key: c.key, label: c.label, ...(c.effect ? { effect: c.effect } : {}) })) } }), JSON.stringify({ request }), JSON.stringify({ request, item: data.item })];
		const long = [view.ask, view.choices.map((c) => c.label + (c.effect ?? "")).join("")].some((text) => Array.from(text).length > COUNCIL_QUESTION_MAX);
		const word = pointsElsewhere(view) ? "elsewhere" : inAnotherLanguage(view) ? "language" : view.kind !== "roadmap" && leansOnItem(view) ? "leans" : changesRules(view, item) ? "rules" : long ? "long" : view.images > 0 ? "images" : alone ? (asks.every((ask) => Buffer.byteLength(ask) <= COUNCIL_CLASS_MAX_BYTES) ? "whole" : "cut") : item === null || item.unread ? "unread" : item.asOfNow ? "as-of-now" : item.changed ? "changed" : item.since > 0 ? "commented" : !whole || asks.some((ask) => Buffer.byteLength(ask) > COUNCIL_CLASS_MAX_BYTES) ? "cut" : itemSays();
		return { word, asks: word === "whole" ? asks : null };
	};
	if (view.questions) {
		// Each question by itself, with what the set says beside it: one that is harmless must not make the class of the one next to it.
		const { questions: _all, ...beside } = request;
		const rows = view.questions.map((q, i) => (q.vote ? classable(questionView(view, q), { ...beside, ...request.questions[i] }) : { word: null, asks: null }));
		read.questions = rows.map((row) => row.word);
		read.classed = rows.map((row) => row.word).find((word) => word !== null && word !== "whole") ?? "whole";
		return { data, earlier, asks: rows.map((row) => row.asks), read };
	}
	const { word, asks } = classable(view, request);
	read.classed = word;
	return { data, earlier, asks, read };
}
/** How many of the project's files the members were handed any text of: with none, they know nothing of the project but its name. */
export const filesShown = (data) => data.project.files.filter((file) => typeof file.text === "string" && file.text.trim() !== "").length;

/**
 * `councilItem`'s in `room` bytes: `{ item, whole }`, or null where not even its title fits. Whole or marked: the body first, then
 * the newest comments that fit, oldest of them first. What moved since the agent asked is marked however much of it fits.
 */
function itemFor(item, room) {
	const { title, body, commentsLeftOut: missing } = item;
	const moved = { ...(item.changed ? { changedSince: true } : {}), ...(item.asOfNow ? { asOfNow: true } : {}), ...(item.since > 0 ? { commentsSince: item.since } : {}) };
	const before = item.comments.map((c) => ({ author: c.author, body: c.body }));
	const all = { title, body, comments: before, ...moved };
	if (missing === 0 && !item.cut && bytes(all) <= room) return { item: all, whole: true };
	const shortTitle = cutTo(title, 600);
	const base = { title: shortTitle.text, body: "", comments: [], cut: true, commentsLeftOut: 100_000, ...moved };
	if (bytes(base) > room) return null;
	const part = cutTo(body, Math.max(2, Math.min(before.length > 0 ? Math.floor(room * 0.6) : room, room - bytes(base) + 2)));
	const out = { ...base, body: part.text };
	let left = room - bytes(out);
	const kept = [];
	for (const c of [...before].reverse()) {
		const text = cutTo(c.body, 1024);
		const row = { author: c.author, body: text.text, ...(text.cut ? { cut: true } : {}) };
		if (bytes(row) + 1 > left) break;
		kept.unshift(row);
		left -= bytes(row) + 1;
	}
	// A count the forge did not give is said as null: there are more, and nobody knows how many.
	out.comments = kept;
	out.commentsLeftOut = missing === null ? null : missing + before.length - kept.length;
	return { item: out, whole: false };
}
