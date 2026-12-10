/**
 * The `/desk <skill> [every=<minutes>]` resident command (issue #1193): a starter's desk.
 *
 * A desk keeps one living page about its starter's work. Each cycle it reads the new lines of its feed copy (`/feed`, the
 * runs of its starter's triggers) and the answers in its `/inbox`, asks its model once to turn them into a page, as its
 * starter's `desk/<skill>/SKILL.md` (mounted read-only at `/starter`) says, and replaces `/pages/page.json`. It then waits
 * `every` minutes, or less when an answer arrives. When the model's page does not read, the page is the feed's numbers
 * alone, so a desk always shows something true.
 *
 * Its messages (issue #1266, where its worker sets `PI_RESIDENT_MESSAGES=1`): each cycle it also reads the messages new
 * in `/inbox/messages`, the oldest unseen first and at most `DESK_MESSAGES_MAX`, and puts each one's `framed` text, its
 * worker's frame of it as data, in its prompt below its facts, never the raw text; only those are marked seen, and the
 * rest start the next cycle at its next poll. Its answer may carry `replies: [{ "to": <message id>, "text" }]`, at most `DESK_REPLIES_MAX` a
 * cycle, each to a message in its folder, which it writes into `/pages/outbox.json` through the message tools' one writer
 * (`appendOutbox`); its worker judges and sends them. A new message wakes it as a new answer does. It calls no tool: its
 * pi-durable registry is empty, so this is the only way its answers leave it.
 *
 * Its conversation is pi-durable's (the owner's 5 Dec decision): the model turn is committed to `/state/desk` before it is
 * shown, a restart mid-turn picks the same turn up (its `requestId` is the cycle's), and the context starts afresh after
 * each answer, so a desk's cost does not grow with its age. pi-durable reaches the model only through the `Models` it is
 * handed, and the desk hands it the runner's own runtime after checking it is metered (`assertMeteredRuntime`): every call
 * passes the cost cap, the model list and the token budget a job's would, and the hold is the resident's.
 *
 * Registered for a resident alone: a job naming `/desk` refuses `command-unregistered`.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { LAYOUTS } from "./layout.mjs";
import { configError } from "./outcome.mjs";
import { MESSAGE_ID_RE, appendOutbox, readMessages } from "./resident-messages.mjs";

export const DESK_COMMAND = "desk";
export const DESK_SKILL_ROOT = "/starter";
export const DESK_STATE_DIR = "/state/desk";
export const DESK_FEED_DIR = "/feed";
export const DESK_PAGES_DIR = "/pages";
export const DESK_INBOX_DIR = LAYOUTS.mounts.inbox;
export const DESK_SKILL_MAX_BYTES = 64 * 1024;
export const DESK_EVERY_MIN = 10;
export const DESK_EVERY_MAX = 1440;
export const DESK_EVERY_DEFAULT = 60;
export const DESK_BEAT_MS = 15_000;
export const DESK_POLL_MS = 15_000;
export const DESK_FEED_LINES_MAX = 400;
export const DESK_PROMPT_LINES_MAX = 120;
export const DESK_MAX_TURNS = 2;
export const DESK_PAGE_MAX_BYTES = 65536;
/** The most replies one cycle's answer may write (issue #1266); the rest are dropped, and said in the log. */
export const DESK_REPLIES_MAX = 3;
/**
 * The most new messages one cycle's prompt carries, the oldest unseen first; the rest wait for the next cycle, which a
 * message still unseen starts at the next poll, so a long-quiet desk's backlog never floods one turn and none is lost.
 */
export const DESK_MESSAGES_MAX = 10;
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
const INBOX_FILE_RE = /^\d{6}-[0-9a-f]{32}\.json$/;
const BLOCKS = new Set(["numbers", "table", "list", "text", "question"]);
const TONES = new Set(["ok", "attention", "failed", "idle"]);
const CAPS = Object.freeze({ summary: 200, blocks: 20, numbers: 6, label: 40, columns: 6, rows: 50, cell: 80, title: 80, list: 20, text: 2000, questions: 3 });

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const short = (v, n) => (typeof v === "string" ? v.slice(0, n) : "");

// The worker's `page.json` v1 rules (worker/src/resident-page.mjs `judgeResidentPage`, INT-RESIDENT-RUNTIME-CONTRACT),
// copied because the image cannot import the worker; a runner test runs the worker's own judge over what these build.
// A page that breaks one is refused whole (`page-invalid`) and the console keeps showing the last good one, so the desk
// holds what it writes to them rather than leave its page stale.
/** Every C0 and C1 control and DEL, which a line refuses; a text keeps its own line breaks. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/g;
const TEXT_CONTROL = /[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/g;
/** An item cell as the worker reads one: a forge it runs jobs on, a repository, an issue or pull request number. */
export const DESK_ITEM_RE = /^(github|gitlab|forgejo|azure):([A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+)#([1-9][0-9]{0,9})$/;
const QUESTION_KEY_RE = /^[a-z][a-z0-9-]{0,47}$/;
const CHOICE_KEY_RE = /^[a-z][a-z0-9-]{0,23}$/;
const CUES = new Set(["input", "decision", "owner-decision", "information"]);
/** One line of a page (a label, a title, a cell, the summary): no control character, at most `n`. */
const line = (v, n) => short(typeof v === "string" ? v.replace(CONTROL, " ") : "", n);
/** A text block's or a question's words: no control character but a line break, at most `n`. */
const prose = (v, n) => short(typeof v === "string" ? v.replace(TEXT_CONTROL, " ") : "", n);
/** A page's time as the worker takes it: an ISO UTC time to the second, its fraction cut; null for one that is none. */
export function pageTime(iso) {
	if (typeof iso !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(iso)) return null;
	const ms = Date.parse(iso);
	return Number.isNaN(ms) ? null : new Date(Math.floor(ms / 1000) * 1000).toISOString().replace(".000Z", "Z");
}

/** `<skill>[ every=<minutes>]`, as a desk's entry gives it. */
export function parseDeskArgs(args) {
	const m = /^([a-z][a-z0-9-]{0,63})(?: every=([1-9][0-9]{0,3}))?$/.exec(String(args ?? "").trim());
	if (!m) throw configError("a desk's command is /desk <skill> [every=<minutes>]", "desk-args");
	const every = m[2] === undefined ? DESK_EVERY_DEFAULT : Number(m[2]);
	if (every < DESK_EVERY_MIN || every > DESK_EVERY_MAX) throw configError(`a desk's every is ${DESK_EVERY_MIN} to ${DESK_EVERY_MAX} minutes`, "desk-args");
	return { skill: m[1], everyMin: every };
}

/** The desk's instructions: its starter's `desk/<skill>/SKILL.md`, a regular file within its bound, frontmatter dropped. */
export function readDeskSkill(skill, { root = DESK_SKILL_ROOT, fs = nodeFs } = {}) {
	const path = join(root, skill, "SKILL.md");
	let stat;
	try {
		stat = fs.lstatSync(path);
	} catch {
		throw configError(`the desk's skill ${skill} is not in its starter's desk/ folder`, "desk-skill-missing");
	}
	if (!stat.isFile() || stat.size > DESK_SKILL_MAX_BYTES) throw configError(`the desk's skill ${skill} is not a file of at most ${DESK_SKILL_MAX_BYTES} bytes`, "desk-skill-missing");
	return fs.readFileSync(path, "utf8").replace(/^---\n[\s\S]*?\n---\n/, "").trim();
}

/**
 * The feed lines after `cursor` (`{ file, offset }`), across its day files in order, at most `max`, each parsed (a line
 * that does not parse is skipped). Answers `{ lines, cursor }`, the cursor after the last line read.
 */
export function readFeedSince(dir, cursor, { fs = nodeFs, max = DESK_FEED_LINES_MAX } = {}) {
	let files = [];
	try {
		files = fs.readdirSync(dir).filter((f) => DAY_FILE_RE.test(f)).sort();
	} catch {
		return { lines: [], cursor };
	}
	const lines = [];
	let at = plain(cursor) && typeof cursor.file === "string" ? cursor : { file: "", offset: 0 };
	for (const file of files) {
		if (file < at.file) continue;
		let text;
		try {
			text = fs.readFileSync(join(dir, file), "utf8");
		} catch {
			continue;
		}
		const start = file === at.file ? Math.min(at.offset, text.length) : 0;
		const end = text.lastIndexOf("\n") + 1;
		if (end <= start) {
			at = { file, offset: start };
			continue;
		}
		let offset = start;
		for (const line of text.slice(start, end).split("\n")) {
			if (line === "") continue;
			if (lines.length >= max) return { lines, cursor: { file, offset } };
			offset += Buffer.byteLength(line) + 1;
			try {
				const parsed = JSON.parse(line);
				if (plain(parsed)) lines.push(parsed);
			} catch {
				// a line cut by a writer is skipped
			}
		}
		at = { file, offset: end };
	}
	return { lines, cursor: at };
}

/**
 * The messages in `/inbox/messages` not yet `seen` (file names), oldest first, at most `max`, each `{ id, from, replyTo,
 * framed }` as the message tools read them (`readMessages`: the worker's frame, never the raw text); how many more are
 * unseen (`waiting`), left for the next cycle; every id the folder holds now (`held`); the ids a reply may answer
 * (`answerable`), every one but an answer to the desk's own message; and `seen` with only the ones returned added, kept
 * to the files the folder still holds, so it is bounded by the folder.
 */
export function readInboxMessages(dir, seen = [], { fs = nodeFs, max = DESK_MESSAGES_MAX } = {}) {
	const all = readMessages(dir, { fs });
	const present = new Set(all.map((m) => m.file));
	const known = new Set(seen.filter((f) => present.has(f)));
	const unseen = all.filter((m) => !known.has(m.file));
	const messages = unseen.slice(0, max);
	for (const m of messages) known.add(m.file);
	return { messages, waiting: unseen.length - messages.length, held: new Set(all.map((m) => m.id)), answerable: new Set(all.filter((m) => !answersOwn(m)).map((m) => m.id)), seen: [...known] };
}

/**
 * Whether `m` is a resident's answer to one of this desk's own messages: a resident's message with `replyTo`. The store
 * takes a reply only to a message addressed to the replier, so the message it answers is always one this desk sent. A
 * desk ends such an exchange: it reads the answer and never answers it back, or two paired desks would answer each
 * other's answers until the pair's hourly cap stopped them. A person's message, and a resident's first one, stay
 * answerable.
 */
export const answersOwn = (m) => m?.from?.kind === "resident" && typeof m.replyTo === "string";

/**
 * The replies a cycle's answer asks (issue #1266): its first JSON object's `replies`, each `{ to, text }`, `to` a message
 * the desk's folder holds (`held`), `text` a non-empty string, at most `DESK_REPLIES_MAX` and one per message. Anything
 * else is dropped: the worker judges what is left again.
 */
export function repliesFromAnswer(text, held) {
	if (typeof text !== "string") return [];
	const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text);
	const candidate = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
	let doc;
	try {
		doc = JSON.parse(candidate);
	} catch {
		return [];
	}
	if (!plain(doc) || !Array.isArray(doc.replies)) return [];
	const out = [];
	for (const r of doc.replies) {
		if (out.length >= DESK_REPLIES_MAX) break;
		if (!plain(r) || typeof r.to !== "string" || !MESSAGE_ID_RE.test(r.to) || !held.has(r.to) || typeof r.text !== "string" || r.text.trim() === "" || out.some((o) => o.to === r.to)) continue;
		out.push({ to: r.to, text: r.text });
	}
	return out;
}

/** The answers in `/inbox` not yet `seen` (file names), each `{ key, answer }`. */
export function readInboxAnswers(dir, seen = [], { fs = nodeFs } = {}) {
	let files = [];
	try {
		files = fs.readdirSync(dir).filter((f) => INBOX_FILE_RE.test(f)).sort();
	} catch {
		return { answers: [], seen };
	}
	const known = new Set(seen);
	const answers = [];
	for (const file of files) {
		if (known.has(file)) continue;
		known.add(file);
		try {
			const doc = JSON.parse(fs.readFileSync(join(dir, file), "utf8"));
			if (doc?.mode === "answer" && typeof doc?.content?.key === "string") answers.push({ key: doc.content.key, answer: doc.content.answer ?? null });
		} catch {
			// a file that does not read is not an answer
		}
	}
	return { answers, seen: [...known].slice(-200) };
}

const itemOf = (target) => {
	if (!plain(target)) return null;
	if (typeof target.repo === "string" && Number.isSafeInteger(target.number)) return `${target.repo}#${target.number}`;
	if (typeof target.folder === "string") return target.folder.split("/").filter(Boolean).at(-1) ?? target.folder;
	return null;
};

/** The feed's facts for the page: today's counts and spend, what needs a look, and what finished well. */
export function summarizeFeed(lines, nowMs = Date.now()) {
	const today = new Date(nowMs).toISOString().slice(0, 10);
	const summary = { runs: 0, completed: 0, needsLook: 0, parked: 0, spentMicros: 0, look: [], done: [] };
	for (const line of lines) {
		if (typeof line.ts !== "string" || line.ts.slice(0, 10) !== today) continue;
		const item = itemOf(line.target);
		if (line.event === "started") summary.runs += 1;
		if (line.event === "parked") {
			summary.parked += 1;
			summary.look.push({ item, what: "waiting for an answer", at: line.ts });
		}
		if (line.event === "ended") {
			if (Number.isSafeInteger(line.settledMicros ?? line.costMicros)) summary.spentMicros += line.settledMicros ?? line.costMicros;
			if (line.outcome === "completed") {
				summary.completed += 1;
				summary.done.push({ item, at: line.ts });
			} else if (line.outcome === "failed" || line.outcome === "policy") {
				summary.needsLook += 1;
				summary.look.push({ item, what: `${line.outcome}${typeof line.reason === "string" ? `: ${line.reason}` : ""}`, at: line.ts });
			}
		}
	}
	summary.look = summary.look.slice(-10).reverse();
	summary.done = summary.done.slice(-10).reverse();
	return summary;
}

const dollars = (micros) => `$${(micros / 1_000_000).toFixed(2)}`;

/**
 * The page the feed alone gives: numbers, what needs a look and what finished, true whatever the model said. A numbers
 * item's value is a whole number (the contract's), so the day's spend, a money figure, is a line of text beside them.
 */
export function fallbackPage(summary, nowIso) {
	const blocks = [
		{ type: "numbers", items: [{ label: "Runs today", value: summary.runs }, { label: "Finished well", value: summary.completed }, { label: "Need a look", value: summary.needsLook + summary.parked, ...(summary.needsLook + summary.parked > 0 ? { tone: "attention" } : {}) }] },
		{ type: "text", text: `Spent today: ${dollars(summary.spentMicros)}.` },
	];
	if (summary.look.length > 0) blocks.push({ type: "table", title: "Needs a look", columns: ["Item", "What happened", "At"], rows: summary.look.map((r) => [cellOf(r.item ?? ""), line(r.what, CAPS.cell), cellOf({ time: r.at })]) });
	if (summary.done.length > 0) blocks.push({ type: "list", title: "Finished well today", items: summary.done.map((r) => line(r.item ?? r.at, CAPS.text)) });
	if (summary.runs === 0 && summary.look.length === 0) blocks.push({ type: "text", text: "Nothing has run today yet." });
	return { version: 1, updatedAt: pageTime(nowIso) ?? nowIso, tone: summary.needsLook + summary.parked > 0 ? "attention" : "ok", summary: summary.needsLook + summary.parked > 0 ? `${summary.needsLook + summary.parked} need a look today.` : "All quiet today.", blocks };
}

/**
 * A table cell as the worker takes one: a whole number, `{ time }` to the second, `{ item }` the worker can read, or a
 * line of text; anything else becomes the text it says, or nothing.
 */
function cellOf(c) {
	if (typeof c === "number") return Number.isSafeInteger(c) ? c : line(String(c), CAPS.cell);
	if (plain(c) && typeof c.time === "string") return pageTime(c.time) !== null ? { time: pageTime(c.time) } : line(c.time, CAPS.cell);
	if (plain(c) && typeof c.item === "string") return DESK_ITEM_RE.test(c.item) ? { item: c.item } : line(c.item, CAPS.cell);
	return typeof c === "string" ? line(c, CAPS.cell) : "";
}

/**
 * The blocks one block of the model's answer gives, held to the page's contract: none for one it cannot read. Words are
 * cut to their caps and cleaned of control characters; a table or a list always has its title (empty where it gave
 * none) and every row its columns. A numbers item whose value is no whole number is moved, `label: value`, into a list
 * beside it, never written as a number the worker refuses.
 */
function blocksOf(b, questions) {
	if (!plain(b) || !BLOCKS.has(b.type)) return [];
	switch (b.type) {
		case "numbers": {
			if (!Array.isArray(b.items) || b.items.length === 0) return [];
			const given = b.items.slice(0, CAPS.numbers).filter((i) => plain(i) && (typeof i.value === "number" || typeof i.value === "string"));
			const items = given.filter((i) => Number.isSafeInteger(i.value)).map((i) => ({ label: line(i.label, CAPS.label), value: i.value, ...(TONES.has(i.tone) ? { tone: i.tone } : {}) }));
			const moved = given.filter((i) => !Number.isSafeInteger(i.value)).map((i) => line(`${line(i.label, CAPS.label)}: ${line(String(i.value), CAPS.cell)}`, CAPS.text));
			return [...(items.length > 0 ? [{ type: "numbers", items }] : []), ...(moved.length > 0 ? [{ type: "list", title: "", items: moved }] : [])];
		}
		case "table": {
			if (!Array.isArray(b.columns) || !Array.isArray(b.rows) || b.columns.length === 0) return [];
			const columns = b.columns.slice(0, CAPS.columns).map((c) => line(String(c), CAPS.label));
			const rows = b.rows.slice(0, CAPS.rows).filter(Array.isArray).map((r) => columns.map((_, i) => cellOf(r[i] ?? "")));
			return [{ type: "table", title: line(b.title ?? "", CAPS.title), columns, rows }];
		}
		case "list": {
			if (!Array.isArray(b.items)) return [];
			return [{ type: "list", title: line(b.title ?? "", CAPS.title), items: b.items.slice(0, CAPS.list).map((i) => line(String(i), CAPS.cell * 2)) }];
		}
		case "text": {
			const text = prose(b.text, CAPS.text);
			return text.trim() !== "" ? [{ type: "text", text }] : [];
		}
		case "question": {
			const question = prose(b.question, 1000);
			if (!questions || typeof b.key !== "string" || !QUESTION_KEY_RE.test(b.key) || question.trim() === "") return [];
			const cue = CUES.has(b.cue) ? b.cue : "decision";
			if (b.options === "choice") {
				const choices = [];
				for (const c of Array.isArray(b.choices) ? b.choices : []) {
					const label = plain(c) ? line(c.label, 40).trim() : "";
					if (choices.length < 4 && plain(c) && CHOICE_KEY_RE.test(c.key ?? "") && label !== "" && !choices.some((k) => k.key === c.key)) choices.push({ key: c.key, label });
				}
				if (choices.length < 2) return [];
				return [{ type: "question", key: b.key, cue, options: "choice", question, choices }];
			}
			return [{ type: "question", key: b.key, cue, options: b.options === "approve-decline" ? "approve-decline" : "free-text", question }];
		}
		default:
			return [];
	}
}

/** The page the model's answer gives (its first JSON object, fenced or bare), held to the page's caps, or null. */
export function pageFromAnswer(text, { questions = false, nowIso }) {
	if (typeof text !== "string") return null;
	const fenced = /```(?:json)?\s*\n([\s\S]*?)\n```/.exec(text);
	const candidate = fenced ? fenced[1] : text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1);
	let doc;
	try {
		doc = JSON.parse(candidate);
	} catch {
		return null;
	}
	if (!plain(doc) || !Array.isArray(doc.blocks)) return null;
	const blocks = [];
	let asked = 0;
	for (const b of doc.blocks.slice(0, CAPS.blocks)) {
		for (const kept of blocksOf(b, questions && asked < CAPS.questions)) {
			// A moved numbers value adds a block: the page's 20 (its questions apart) still bound it.
			if (kept.type !== "question" && blocks.filter((k) => k.type !== "question").length >= CAPS.blocks) continue;
			if (kept.type === "question") asked += 1;
			blocks.push(kept);
		}
	}
	if (blocks.length === 0) return null;
	// The page's own fields as the contract has them: every one present, the tone one of its four, the time to the second.
	const page = { version: 1, updatedAt: pageTime(nowIso) ?? nowIso, tone: TONES.has(doc.tone) ? doc.tone : "ok", summary: line(doc.summary, CAPS.summary) || "Updated.", blocks };
	return Buffer.byteLength(JSON.stringify(page)) <= DESK_PAGE_MAX_BYTES ? page : null;
}

/**
 * One cycle's input for the model: what it may use, bounded, and the shape to answer in. `messages` (issue #1266), where
 * the desk takes messages (an array, else null), go below the facts as their worker framed them, each under a line with
 * its id, never as raw JSON, and the answer's shape gains `replies`.
 */
export function deskPrompt({ summary, lines, answers, questions, messages = null, waiting = 0 }) {
	const facts = lines.slice(-DESK_PROMPT_LINES_MAX).map((l) => JSON.stringify({ ts: l.ts, event: l.event, item: itemOf(l.target), outcome: l.outcome ?? null, reason: l.reason ?? null, costMicros: l.costMicros ?? null }));
	const shown = Array.isArray(messages) ? messages.slice(0, DESK_MESSAGES_MAX) : [];
	const more = (Array.isArray(messages) ? messages.length - shown.length : 0) + (Number.isSafeInteger(waiting) && waiting > 0 ? waiting : 0);
	return [
		"Write this cycle's page from the facts below, as your instructions say.",
		`Answer with one JSON object and nothing else: {"tone": "ok|attention|failed|idle", "summary": "one sentence", "blocks": [...]${Array.isArray(messages) ? ', "replies": [{"to": "<message id>", "text": "..."}]' : ""}}`,
		`Block types: numbers {items:[{label,value,tone?}]}, table {title,columns,rows}, list {title,items}, text {text}${questions ? ", question {key,cue,options,question,choices?}" : ""}.`,
		...(Array.isArray(messages) ? [`replies is optional: at most ${DESK_REPLIES_MAX}, one answer to each message you choose to answer, by its id; your worker sends each back to its sender, if its rules allow. An answer a resident sent to your own message needs no reply: read it, and never list it in replies.`] : []),
		`Today so far: ${JSON.stringify({ runs: summary.runs, finishedWell: summary.completed, needALook: summary.needsLook, waiting: summary.parked, spent: dollars(summary.spentMicros) })}`,
		`New feed lines (${facts.length}, oldest first):`,
		...facts,
		...(answers.length > 0 ? [`Answers a person gave since the last page: ${JSON.stringify(answers)}`] : []),
		...(shown.length > 0 ? [`Messages sent to you since the last page (${shown.length}, oldest first${more > 0 ? `; ${more} more wait for the next cycle` : ""}), each framed by your worker:`, ...shown.flatMap((m) => ["", answersOwn(m) ? `Message id ${m.id} (an answer to your message ${m.replyTo}; it needs no reply):` : `Message id ${m.id}:`, m.framed]), ""] : []),
		`Use only these facts${shown.length > 0 ? ", these answers and these messages" : " and these answers"}. You see an item's number and its run's outcome, never what the item says.`,
	].join("\n");
}

/** Replace `/pages/page.json` whole: a temporary name, then a rename. */
export function writePage(dir, page, { fs = nodeFs } = {}) {
	const tmp = join(dir, `.page.${process.pid}.tmp`);
	fs.writeFileSync(tmp, `${JSON.stringify(page)}\n`, { mode: 0o644 });
	fs.renameSync(tmp, join(dir, "page.json"));
}

/** The production conversation: pi-durable over SQLite in `/state/desk`, on the runner's metered runtime. */
export async function openPiDurable({ path, models, model, instructions }) {
	const [{ AssistantEntry, Harness, createRegistry }, { openNodeSqliteStorage }, { BACKGROUND_CONTEXT }] = await Promise.all([import("@earendil-works/pi-durable"), import("@earendil-works/pi-durable/storage/sqlite/node"), import("@earendil-works/chord/context")]);
	const ctx = BACKGROUND_CONTEXT;
	const slash = model.indexOf("/");
	// `attribution: null`: no app headers name pi to a provider, as the runner's own requests send none.
	const harness = await Harness.open(await openNodeSqliteStorage(path), { models, registry: createRegistry(), identity: { attribution: null } }, ctx);
	const root = await harness.root(ctx, { agent: { model: { provider: model.slice(0, slash), modelId: model.slice(slash + 1) }, instructions, maxTurns: DESK_MAX_TURNS } });
	harness.resume();
	return {
		/** One turn: submitted under the cycle's id (a restart rejoins it), read, then the context starts afresh. */
		async turn(content, requestId) {
			const submission = await root.submit({ type: "input", content, requestId }, ctx);
			const settled = await submission.wait(ctx);
			let text = null;
			if (settled.status === "done") {
				// Read inside a commit, as pi-durable reads an entry back (`tx.entry`); measured on 1.8.0.
				const entry = await root.commit((tx) => tx.entry(AssistantEntry, settled.answer), ctx);
				const message = entry?.model?.[0];
				text = Array.isArray(message?.content) ? message.content.filter((c) => c?.type === "text").map((c) => c.text).join("\n") : null;
			}
			await root.reset(undefined, ctx);
			return { text, status: settled.status };
		},
		close: () => harness.close(ctx),
	};
}

/**
 * The `/desk` command as a pi extension factory. `meter` is the runner's process meter (`covers(runtime)`), checked before
 * pi-durable opens: a desk whose runtime the meter does not cover exits 2, never a call outside the cap.
 */
export function createDeskCommand({ modelRuntime, meter, model, questions = false, messages = false, beatPath = null, log = () => {}, fs = nodeFs, now = () => Date.now(), openDurable = openPiDurable, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), stopped = () => false, dirs = {} }) {
	const { skillRoot = DESK_SKILL_ROOT, stateDir = DESK_STATE_DIR, feedDir = DESK_FEED_DIR, pagesDir = DESK_PAGES_DIR, inboxDir = DESK_INBOX_DIR } = dirs;
	const factory = (pi) => {
		pi.registerCommand(DESK_COMMAND, {
			description: "A starter's desk: keeps a living page about its starter's runs (pi-dispatch).",
			handler: async (args) => {
				const { skill, everyMin } = parseDeskArgs(args);
				assertMeteredRuntime(meter, modelRuntime);
				// No session model: the keyless rest of a spent day. The page is the feed's numbers until the hold comes back.
				const keyless = typeof model !== "string" || !model.includes("/");
				const instructions = readDeskSkill(skill, { root: skillRoot, fs });
				fs.mkdirSync(stateDir, { recursive: true });
				const statePath = join(stateDir, "desk.json");
				let state = { cycle: 0, cursor: null, seen: [], seenMessages: [] };
				try {
					const read = JSON.parse(fs.readFileSync(statePath, "utf8"));
					if (plain(read) && Number.isSafeInteger(read.cycle)) state = { cycle: read.cycle, cursor: read.cursor ?? null, seen: Array.isArray(read.seen) ? read.seen : [], seenMessages: Array.isArray(read.seenMessages) ? read.seenMessages : [] };
				} catch {
					// a first start, or a state that does not read: begin again
				}
				const beat = () => {
					if (beatPath === null) return;
					try {
						fs.writeFileSync(beatPath, `${DESK_COMMAND} ${new Date(now()).toISOString()}\n`);
					} catch (error) {
						log("desk_beat_failed", { code: typeof error?.code === "string" ? error.code : "error" });
					}
				};
				beat();
				const beating = setInterval(beat, DESK_BEAT_MS);
				beating.unref?.();
				const durable = keyless ? null : await openDurable({ path: join(stateDir, "durable.sqlite"), models: modelRuntime, model, instructions });
				log("desk_ready", { skill, everyMin, model: keyless ? null : model });
				// Issue #1266: the message files shown to a turn that did not finish (it failed, or none ran, keyless). They stay
				// unseen, so the next cycle shows them again, but they wake no cycle of their own: a turn that keeps failing is
				// asked again at its every minutes, not at every poll.
				let tried = new Set();
				try {
					while (!stopped()) {
						const feed = readFeedSince(feedDir, state.cursor, { fs });
						const inbox = readInboxAnswers(inboxDir, state.seen, { fs });
						// Issue #1266: the messages new since the last cycle, as their worker framed them.
						const mail = messages ? readInboxMessages(inboxDir, state.seenMessages, { fs }) : null;
						const summary = summarizeFeed(feed.lines, now());
						const nowIso = new Date(now()).toISOString();
						let page = null;
						// Whether this cycle's turn finished (its answer read): only then do the messages it was shown count as seen.
						let finished = false;
						if (durable !== null) try {
							const { text, status } = await durable.turn(deskPrompt({ summary, lines: feed.lines, answers: inbox.answers, questions, messages: mail ? mail.messages : null, waiting: mail?.waiting ?? 0 }), `cycle-${state.cycle}`);
							finished = status === "done";
							page = pageFromAnswer(text, { questions, nowIso });
							if (page === null) log("desk_page_fallback", { status });
							// Its replies into its outbox, through the tools' one writer, each under an id of this cycle's, so a cycle
							// a restart runs again lists none twice. The worker answers at most one reply per message anyway.
							if (mail !== null) {
								// Never to an answer to its own message (`answersOwn`): such an exchange ends with the answer.
								const replies = repliesFromAnswer(text, mail.answerable);
								let written = 0;
								for (const [i, reply] of replies.entries()) {
									const out = appendOutbox(pagesDir, inboxDir, { id: `desk-${state.cycle}-${i}`, reply: reply.to, text: reply.text }, { fs });
									if (out.error) log("desk_reply_unwritten", { why: "outbox" });
									else written += 1;
								}
								if (written > 0) log("desk_replies", { count: written });
							}
						} catch (error) {
							log("desk_turn_failed", { code: typeof error?.code === "string" ? error.code : "error" });
						}
						if (stopped()) break;
						try {
							writePage(pagesDir, page ?? fallbackPage(summary, nowIso), { fs });
						} catch (error) {
							log("desk_page_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
						}
						// A message shown to a turn that failed is not seen: it reaches the model at the next cycle, never lost to it.
						state = { cycle: state.cycle + 1, cursor: feed.cursor, seen: inbox.seen, seenMessages: mail && finished ? mail.seen : state.seenMessages };
						tried = finished ? new Set() : new Set([...tried, ...(mail?.messages ?? []).map((m) => m.file)]);
						// Said once a cycle, counts only: the messages this turn could not answer wait for the next one.
						if (!finished && (mail?.messages.length ?? 0) > 0) log("desk_turn_kept", { messages: mail.messages.length });
						try {
							fs.writeFileSync(statePath, `${JSON.stringify(state)}\n`, { mode: 0o600 });
						} catch (error) {
							log("desk_state_unwritten", { code: typeof error?.code === "string" ? error.code : "error" });
						}
						// Every minutes, or sooner when an answer or (issue #1266) a message arrives: a person who answered or wrote
						// sees the page move.
						const until = now() + everyMin * 60_000;
						while (!stopped() && now() < until) {
							await wait(Math.min(DESK_POLL_MS, Math.max(0, until - now())));
							if (readInboxAnswers(inboxDir, state.seen, { fs }).answers.length > 0) break;
							if (messages && readInboxMessages(inboxDir, [...state.seenMessages, ...tried], { fs }).messages.length > 0) break;
						}
					}
				} finally {
					clearInterval(beating);
					await durable?.close?.();
					log("desk_ended", { cycles: state.cycle });
				}
			},
		});
	};
	return { factories: [{ name: DESK_COMMAND, factory }] };
}

/** A desk reaches its model only through the runner's meter: the runtime it hands pi-durable must be the one it covers. */
export function assertMeteredRuntime(meter, runtime) {
	if (typeof meter?.covers !== "function" || meter.covers(runtime) !== true) throw configError("a desk's model calls go through the runner's meter, and this runtime is not one it covers", "desk-unmetered");
}
